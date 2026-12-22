/**
 * Legal Document Auto-Translation Service
 *
 * Automatically translates Admin → Legal & Compliance documents (title, description)
 * and version contents (content, changelog) into all platform languages ('en', 'hu', 'fa').
 *
 * Provider priority:
 *   1. OpenAI (AI_INTEGRATIONS_OPENAI_API_KEY or OPENAI_API_KEY) — highest legal accuracy
 *   2. Gemini REST API (GEMINI_API_KEY)
 *   3. MyMemory Neural MT (keyless fallback — preserves Markdown/numbered lines/bullets)
 *
 * Manual admin edits (is_auto = false) are preserved during automatic re-translations
 * unless overwriteManual is explicitly set to true.
 */
import OpenAI from "openai";
import { pool } from "../db";

export const LEGAL_LANGS = ["en", "hu", "fa"] as const;
export type LegalLang = (typeof LEGAL_LANGS)[number];

const LANG_NAMES: Record<LegalLang, string> = {
  en: "English",
  hu: "Hungarian",
  fa: "Persian (Farsi)",
};

let schemaReadyPromise: Promise<void> | null = null;
const inFlightBackfills = new Set<string>();

export function normalizeLegalLang(input?: string | null): LegalLang {
  const base = (input || "en").trim().toLowerCase().split(/[-_;,]/)[0];
  if (base === "hu") return "hu";
  if (base === "fa") return "fa";
  return "en";
}

export function detectTextLang(text: string): LegalLang {
  const sample = (text || "").trim();
  if (!sample) return "en";
  // Persian / Arabic script check
  const persianMatches = sample.match(/[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/g);
  if (persianMatches && persianMatches.length >= Math.min(5, sample.length * 0.2)) {
    return "fa";
  }
  // Hungarian-specific characters (ő, ű) or high density of Hungarian diacritics
  if (/[őűŐŰ]/.test(sample)) return "hu";
  const huDiacritics = sample.match(/[áéíóöúüÁÉÍÓÖÚÜ]/g);
  if (huDiacritics && huDiacritics.length >= 4 && huDiacritics.length / sample.length > 0.03) {
    return "hu";
  }
  return "en";
}

export function ensureLegalTranslationSchema(): Promise<void> {
  if (!schemaReadyPromise) {
    schemaReadyPromise = (async () => {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS legal_document_translations (
          id           VARCHAR PRIMARY KEY DEFAULT gen_random_uuid(),
          document_id  VARCHAR NOT NULL REFERENCES legal_documents(id) ON DELETE CASCADE,
          lang         TEXT NOT NULL,
          title        TEXT NOT NULL,
          description  TEXT,
          is_auto      BOOLEAN NOT NULL DEFAULT TRUE,
          provider     TEXT,
          updated_at   TIMESTAMPTZ DEFAULT NOW(),
          UNIQUE(document_id, lang)
        )
      `);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS legal_document_version_translations (
          id           VARCHAR PRIMARY KEY DEFAULT gen_random_uuid(),
          version_id   VARCHAR NOT NULL REFERENCES legal_document_versions(id) ON DELETE CASCADE,
          document_id  VARCHAR NOT NULL REFERENCES legal_documents(id) ON DELETE CASCADE,
          lang         TEXT NOT NULL,
          content      TEXT NOT NULL DEFAULT '',
          changelog    TEXT,
          is_auto      BOOLEAN NOT NULL DEFAULT TRUE,
          provider     TEXT,
          updated_at   TIMESTAMPTZ DEFAULT NOW(),
          UNIQUE(version_id, lang)
        )
      `);
      await pool.query(`
        CREATE INDEX IF NOT EXISTS idx_legal_doc_trans_doc_lang
          ON legal_document_translations(document_id, lang)
      `);
      await pool.query(`
        CREATE INDEX IF NOT EXISTS idx_legal_ver_trans_ver_lang
          ON legal_document_version_translations(version_id, lang)
      `);
    })().catch((err) => {
      schemaReadyPromise = null;
      console.error("[legal-translation] schema init error:", err.message);
      throw err;
    });
  }
  return schemaReadyPromise;
}

// ── Translation providers ────────────────────────────────────────────────────

function getOpenAIClient(): OpenAI | null {
  const apiKey = process.env.AI_INTEGRATIONS_OPENAI_API_KEY || process.env.OPENAI_API_KEY;
  if (!apiKey) return null;
  return new OpenAI({
    apiKey,
    baseURL: process.env.AI_INTEGRATIONS_OPENAI_BASE_URL || undefined,
  });
}

async function translateWithOpenAI(
  text: string,
  sourceLang: LegalLang,
  targetLang: LegalLang
): Promise<string | null> {
  const client = getOpenAIClient();
  if (!client) return null;
  try {
    const resp = await client.chat.completions.create({
      model: "gpt-4o-mini",
      temperature: 0.1,
      messages: [
        {
          role: "system",
          content:
            `You are a professional legal translator. Translate the following healthcare platform legal text from ${LANG_NAMES[sourceLang]} to ${LANG_NAMES[targetLang]}. ` +
            `Preserve all formatting exactly: Markdown headings (#, ##, ###), bullet symbols (•, -, *), numbering (1., 2.), line breaks, and bracketed placeholders like [Platform Name]. ` +
            `Return ONLY the translated text with no explanations or wrapping quotes.`,
        },
        { role: "user", content: text },
      ],
    });
    const out = resp.choices?.[0]?.message?.content?.trim();
    return out || null;
  } catch (err: any) {
    console.warn("[legal-translation] OpenAI failed:", err.message);
    return null;
  }
}

async function translateWithGemini(
  text: string,
  sourceLang: LegalLang,
  targetLang: LegalLang
): Promise<string | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
    const prompt =
      `Translate the following healthcare platform legal text from ${LANG_NAMES[sourceLang]} to ${LANG_NAMES[targetLang]}. ` +
      `Preserve all formatting exactly (Markdown headings, bullet symbols, numbering, line breaks, and placeholders like [Platform Name]). ` +
      `Output ONLY the translated text.\n\n${text}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.1 },
      }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) return null;
    const data: any = await res.json();
    const out = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    return out || null;
  } catch (err: any) {
    console.warn("[legal-translation] Gemini failed:", err.message);
    return null;
  }
}

function splitLongSegment(text: string, maxLen = 400): string[] {
  if (text.length <= maxLen) return [text];
  const sentences = text.match(/[^.!?؟۔]+[.!?؟۔]*\s*/g) || [text];
  const chunks: string[] = [];
  let buf = "";
  for (const s of sentences) {
    if ((buf + s).length <= maxLen) {
      buf += s;
    } else {
      if (buf.trim()) chunks.push(buf.trim());
      if (s.length <= maxLen) {
        buf = s;
      } else {
        // Hard split on word boundaries
        const words = s.split(/\s+/);
        let wbuf = "";
        for (const w of words) {
          if ((wbuf + " " + w).trim().length <= maxLen) {
            wbuf = (wbuf + " " + w).trim();
          } else {
            if (wbuf) chunks.push(wbuf);
            wbuf = w;
          }
        }
        buf = wbuf;
      }
    }
  }
  if (buf.trim()) chunks.push(buf.trim());
  return chunks;
}

async function myMemoryTranslateChunk(
  chunk: string,
  sourceLang: LegalLang,
  targetLang: LegalLang
): Promise<string | null> {
  const trimmed = chunk.trim();
  if (!trimmed) return "";

  // Temporarily protect bracket placeholders like [Platform Name]
  const placeholders: string[] = [];
  const protectedText = trimmed.replace(/\[[^\]]{1,40}\]/g, (m) => {
    const idx = placeholders.length;
    placeholders.push(m);
    return `__PLH_${idx}__`;
  });

  try {
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(protectedText)}&langpair=${sourceLang}|${targetLang}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(12_000) });
    if (!res.ok) return null;
    const json: any = await res.json();
    if (json?.quotaFinished) {
      console.warn("[legal-translation] MyMemory quota finished");
      return null;
    }
    let translated: string | undefined = json?.responseData?.translatedText;
    if (!translated || json?.responseStatus !== 200) return null;

    // Reject MyMemory error messages returned inside translatedText
    if (/MYMEMORY WARNING|INVALID LANGUAGE|QUERY LENGTH LIMIT/i.test(translated)) {
      return null;
    }

    // Restore placeholders cleanly
    translated = translated.replace(/__\s*PLH\s*_\s*(\d+)\s*__/gi, (_, i) => placeholders[Number(i)] ?? "");
    return translated;
  } catch (err: any) {
    console.warn("[legal-translation] MyMemory failed:", err.message);
    return null;
  }
}

async function translateLineWithMyMemory(
  rawLine: string,
  sourceLang: LegalLang,
  targetLang: LegalLang
): Promise<string | null> {
  if (!rawLine.trim()) return rawLine;

  // Preserve leading Markdown heading, bullet, or numbered prefix
  const match = rawLine.match(/^(\s*(?:#{1,6}\s+|[-*•]\s+|\d+[.)]\s+))([\s\S]*)$/);
  const prefix = match ? match[1] : "";
  const body = match ? match[2] : rawLine;

  // Handle bold label at start of bullet e.g. "Teleconsultation (Online): ..."
  const colonMatch = body.match(/^([^:\n]{2,60}):(\s+)([\s\S]+)$/);
  if (colonMatch && body.length > 380) {
    const labelTrans = await myMemoryTranslateChunk(colonMatch[1], sourceLang, targetLang);
    const restChunks = splitLongSegment(colonMatch[3], 380);
    const restResults: string[] = [];
    for (const chunk of restChunks) {
      const tr = await myMemoryTranslateChunk(chunk, sourceLang, targetLang);
      if (tr === null) return null;
      restResults.push(tr);
    }
    if (labelTrans === null) return null;
    return `${prefix}${labelTrans}:${colonMatch[2]}${restResults.join(" ")}`;
  }

  const chunks = splitLongSegment(body, 380);
  const translatedChunks: string[] = [];
  for (const chunk of chunks) {
    const tr = await myMemoryTranslateChunk(chunk, sourceLang, targetLang);
    if (tr === null) return null;
    translatedChunks.push(tr);
  }
  return `${prefix}${translatedChunks.join(" ")}`;
}

async function translateWithMyMemory(
  text: string,
  sourceLang: LegalLang,
  targetLang: LegalLang
): Promise<string | null> {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const outLines: string[] = new Array(lines.length);
  let failures = 0;

  // Small bounded concurrency (3) to stay fast yet respectful of rate limits
  const batchSize = 3;
  for (let i = 0; i < lines.length; i += batchSize) {
    const slice = lines.slice(i, i + batchSize);
    const results = await Promise.all(
      slice.map((line) => translateLineWithMyMemory(line, sourceLang, targetLang))
    );
    results.forEach((res, offset) => {
      if (res === null) {
        failures++;
        outLines[i + offset] = lines[i + offset];
      } else {
        outLines[i + offset] = res;
      }
    });
  }

  // If every single non-empty line failed, report failure so we don't save untranslated English as translated
  const nonEmptyCount = lines.filter((l) => l.trim().length > 0).length;
  if (nonEmptyCount > 0 && failures >= nonEmptyCount) {
    return null;
  }
  return outLines.join("\n");
}

export async function translateLegalText(
  text: string,
  sourceLang: LegalLang,
  targetLang: LegalLang
): Promise<{ text: string; provider: string } | null> {
  const trimmed = (text || "").trim();
  if (!trimmed) return { text: "", provider: "none" };
  if (sourceLang === targetLang) return { text: trimmed, provider: "source" };

  // 1. OpenAI (best quality if configured)
  const openaiRes = await translateWithOpenAI(trimmed, sourceLang, targetLang);
  if (openaiRes) return { text: openaiRes, provider: "openai" };

  // 2. Gemini REST (if GEMINI_API_KEY configured)
  const geminiRes = await translateWithGemini(trimmed, sourceLang, targetLang);
  if (geminiRes) return { text: geminiRes, provider: "gemini" };

  // 3. MyMemory Neural MT (keyless live fallback)
  const mmRes = await translateWithMyMemory(trimmed, sourceLang, targetLang);
  if (mmRes) return { text: mmRes, provider: "mymemory" };

  return null;
}

// ── DB persistence helpers ───────────────────────────────────────────────────

function isPlaceholderDescription(desc?: string | null): boolean {
  if (!desc) return true;
  return desc.toLowerCase().includes("placeholder — legal content");
}

export async function translateLegalDocumentMeta(
  documentId: string,
  input: { title: string; description?: string | null },
  options: { force?: boolean; overwriteManual?: boolean; targetLangs?: LegalLang[] } = {}
): Promise<Record<string, string>> {
  await ensureLegalTranslationSchema();
  const sourceLang = detectTextLang(input.title || input.description || "");
  const targets = options.targetLangs ?? LEGAL_LANGS.filter((l) => l !== sourceLang);
  const statuses: Record<string, string> = {};

  // Always save the source language row cleanly
  await pool.query(
    `INSERT INTO legal_document_translations (document_id, lang, title, description, is_auto, provider, updated_at)
     VALUES ($1, $2, $3, $4, FALSE, 'source', NOW())
     ON CONFLICT (document_id, lang) DO UPDATE
       SET title = EXCLUDED.title,
           description = EXCLUDED.description,
           updated_at = NOW()`,
    [documentId, sourceLang, input.title, input.description ?? null]
  );
  statuses[sourceLang] = "source";

  for (const lang of targets) {
    if (lang === sourceLang) continue;
    const existing = await pool.query(
      `SELECT id, is_auto FROM legal_document_translations WHERE document_id = $1 AND lang = $2 LIMIT 1`,
      [documentId, lang]
    );
    if (existing.rows.length > 0) {
      if (!options.force) {
        statuses[lang] = "exists";
        continue;
      }
      if (!existing.rows[0].is_auto && !options.overwriteManual) {
        statuses[lang] = "manual_preserved";
        continue;
      }
    }

    const titleRes = await translateLegalText(input.title, sourceLang, lang);
    let descText: string | null = input.description ?? null;
    if (input.description && !isPlaceholderDescription(input.description)) {
      const descRes = await translateLegalText(input.description, sourceLang, lang);
      if (descRes) descText = descRes.text;
    }

    if (titleRes) {
      await pool.query(
        `INSERT INTO legal_document_translations (document_id, lang, title, description, is_auto, provider, updated_at)
         VALUES ($1, $2, $3, $4, TRUE, $5, NOW())
         ON CONFLICT (document_id, lang) DO UPDATE
           SET title = EXCLUDED.title,
               description = EXCLUDED.description,
               is_auto = TRUE,
               provider = EXCLUDED.provider,
               updated_at = NOW()`,
        [documentId, lang, titleRes.text, descText, titleRes.provider]
      );
      statuses[lang] = `translated:${titleRes.provider}`;
    } else {
      statuses[lang] = "failed";
    }
  }

  return statuses;
}

export async function translateLegalVersion(
  versionId: string,
  documentId: string,
  input: { content: string; changelog?: string | null },
  options: { force?: boolean; overwriteManual?: boolean; targetLangs?: LegalLang[] } = {}
): Promise<Record<string, string>> {
  await ensureLegalTranslationSchema();
  const content = input.content || "";
  if (!content.trim() && !(input.changelog || "").trim()) {
    return {};
  }

  const sourceLang = detectTextLang(content || input.changelog || "");
  const targets = options.targetLangs ?? LEGAL_LANGS.filter((l) => l !== sourceLang);
  const statuses: Record<string, string> = {};

  // Always save the source language version row
  await pool.query(
    `INSERT INTO legal_document_version_translations (version_id, document_id, lang, content, changelog, is_auto, provider, updated_at)
     VALUES ($1, $2, $3, $4, $5, FALSE, 'source', NOW())
     ON CONFLICT (version_id, lang) DO UPDATE
       SET content = EXCLUDED.content,
           changelog = EXCLUDED.changelog,
           updated_at = NOW()`,
    [versionId, documentId, sourceLang, content, input.changelog ?? null]
  );
  statuses[sourceLang] = "source";

  for (const lang of targets) {
    if (lang === sourceLang) continue;
    const existing = await pool.query(
      `SELECT id, is_auto FROM legal_document_version_translations WHERE version_id = $1 AND lang = $2 LIMIT 1`,
      [versionId, lang]
    );
    if (existing.rows.length > 0) {
      if (!options.force) {
        statuses[lang] = "exists";
        continue;
      }
      if (!existing.rows[0].is_auto && !options.overwriteManual) {
        statuses[lang] = "manual_preserved";
        continue;
      }
    }

    const contentRes = content.trim()
      ? await translateLegalText(content, sourceLang, lang)
      : { text: "", provider: "none" };
    let changelogText: string | null = input.changelog ?? null;
    if (input.changelog && input.changelog.trim()) {
      const clRes = await translateLegalText(input.changelog, sourceLang, lang);
      if (clRes) changelogText = clRes.text;
    }

    if (contentRes) {
      await pool.query(
        `INSERT INTO legal_document_version_translations (version_id, document_id, lang, content, changelog, is_auto, provider, updated_at)
         VALUES ($1, $2, $3, $4, $5, TRUE, $6, NOW())
         ON CONFLICT (version_id, lang) DO UPDATE
           SET content = EXCLUDED.content,
               changelog = EXCLUDED.changelog,
               is_auto = TRUE,
               provider = EXCLUDED.provider,
               updated_at = NOW()`,
        [versionId, documentId, lang, contentRes.text, changelogText, contentRes.provider]
      );
      statuses[lang] = `translated:${contentRes.provider}`;
    } else {
      statuses[lang] = "failed";
    }
  }

  return statuses;
}

/**
 * Background backfill for already-published documents missing a translation for `lang`.
 * Deduplicates concurrent calls per document/version key so it never hammers providers.
 */
export function scheduleMissingPublishedTranslation(
  doc: { id: string; title: string; description?: string | null; current_version_id?: string | null; current_content?: string | null },
  lang: LegalLang
): void {
  const key = `${doc.id}:${doc.current_version_id || "none"}:${lang}`;
  if (inFlightBackfills.has(key)) return;
  inFlightBackfills.add(key);

  void (async () => {
    try {
      await translateLegalDocumentMeta(
        doc.id,
        { title: doc.title, description: doc.description },
        { targetLangs: [lang] }
      );
      if (doc.current_version_id && doc.current_content && doc.current_content.trim()) {
        await translateLegalVersion(
          doc.current_version_id,
          doc.id,
          { content: doc.current_content },
          { targetLangs: [lang] }
        );
      }
    } catch (err: any) {
      console.warn(`[legal-translation] backfill ${key} failed:`, err.message);
    } finally {
      inFlightBackfills.delete(key);
    }
  })();
}
