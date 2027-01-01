/**
 * Public & authenticated legal routes for patients/providers.
 * These supplement the admin-only routes in admin/legal.routes.ts.
 */
import { Express, Request, Response } from "express";
import { pool } from "../db";
import { authenticateToken } from "../middleware/auth";
import { z } from "zod";
import {
  ensureLegalTranslationSchema,
  normalizeLegalLang,
  scheduleMissingPublishedTranslation,
  type LegalLang,
} from "../services/legal-translation.service";
import { ensureLegalAndComplianceSchema } from "../services/compliance-settings.service";
import {
  localizeLegalDocTitle,
  normalizeComplianceCountry,
  resolveDocumentPublicPath,
} from "../../shared/legal-compliance";
import { getPlatformCircuitBreakerState } from "../lib/circuit-breaker";

const acceptSchema = z.object({
  documentId: z.string().min(1),
  versionId:  z.string().min(1),
  source:     z.string().default("unknown"),
  metadata:   z.record(z.unknown()).optional(),
});

function resolveReqLang(req: Request): LegalLang {
  if (typeof req.query.lang === "string" && req.query.lang.trim()) {
    return normalizeLegalLang(req.query.lang);
  }
  const acceptLang = req.headers["accept-language"];
  if (typeof acceptLang === "string" && acceptLang.trim()) {
    return normalizeLegalLang(acceptLang);
  }
  return "en";
}

export function registerLegalPublicRoutes(app: Express): void {

  // ── GET /api/system/circuit-breaker ──────────────────────────────────────
  // Public read-only status check so booking & payout UIs can show a freeze
  // notice without exposing internal admin freeze reasons or actor details.
  app.get("/api/system/circuit-breaker", async (_req: Request, res: Response) => {
    try {
      const state = await getPlatformCircuitBreakerState();
      res.setHeader("Cache-Control", "no-store");
      res.json({ frozen: state.frozen, frozenAt: state.frozenAt });
    } catch {
      res.json({ frozen: false, frozenAt: null });
    }
  });

  // ── GET /api/legal/documents ─────────────────────────────────────────────
  // Returns all published documents applicable to the current user's role
  // (or all published if unauthenticated — e.g. registration flow), localized
  // to ?lang=en|hu|fa (or Accept-Language header).
  app.get("/api/legal/documents", async (req: Request, res: Response) => {
    try {
      await Promise.all([ensureLegalTranslationSchema(), ensureLegalAndComplianceSchema()]);
      const lang = resolveReqLang(req);
      const user = (req as any).user;
      const rawRole = typeof req.query.role === "string" ? req.query.role.trim().toLowerCase() : "";
      const queryRole = rawRole === "patient" || rawRole === "provider" ? rawRole : null;
      const role = user?.role ?? queryRole;
      const slug = typeof req.query.slug === "string" ? req.query.slug.trim() : undefined;
      const rawCountry = typeof req.query.countryCode === "string" ? req.query.countryCode.trim().toUpperCase() : "";
      const countryCode = /^[A-Z]{2}$/.test(rawCountry) ? rawCountry : null;

      const params: any[] = [lang];
      const clauses: string[] = ["d.status = 'published'"];
      let p = 2;

      if (role) {
        clauses.push(`(d.target_roles = '{}' OR $${p} = ANY(d.target_roles))`);
        params.push(role); p++;
      }

      if (slug) {
        clauses.push(`d.slug = $${p++}`);
        params.push(slug);
      }

      let countryOrderSql = "";
      if (countryCode) {
        clauses.push(`(d.country_code IS NULL OR d.country_code = '' OR UPPER(d.country_code) = $${p})`);
        countryOrderSql = `CASE WHEN UPPER(d.country_code) = $${p} THEN 0 ELSE 1 END, `;
        params.push(countryCode); p++;
      }

      const where = "WHERE " + clauses.join(" AND ");

      const { rows } = await pool.query(`
        SELECT d.id, d.slug,
               COALESCE(NULLIF(dt.title, ''), d.title) AS title,
               COALESCE(NULLIF(dt.description, ''), d.description) AS description,
               d.title AS original_title,
               d.description AS original_description,
               d.doc_type,
               d.target_roles, d.country_code, d.public_route, d.is_required, d.requires_reacceptance,
               d.status, d.current_version_id,
               v.version AS current_version,
               COALESCE(NULLIF(vt.content, ''), v.content) AS current_content,
               v.content AS original_content,
               v.effective_date, v.published_at,
               (dt.id IS NOT NULL AND (v.id IS NULL OR vt.id IS NOT NULL)) AS has_translation
          FROM legal_documents d
     LEFT JOIN legal_document_versions v ON v.id = d.current_version_id
     LEFT JOIN legal_document_translations dt ON dt.document_id = d.id AND dt.lang = $1
     LEFT JOIN legal_document_version_translations vt ON vt.version_id = d.current_version_id AND vt.lang = $1
          ${where}
      ORDER BY ${countryOrderSql}d.doc_type, d.title
      `, params);

      // Schedule background auto-translation for any already-published docs missing `lang`
      const cleaned = rows.map((row: any) => {
        const translationMissing = !row.has_translation;
        if (translationMissing && lang !== "en") {
          scheduleMissingPublishedTranslation(
            {
              id: row.id,
              title: row.original_title,
              description: row.original_description,
              current_version_id: row.current_version_id,
              current_content: row.original_content,
            },
            lang
          );
        }
        const { original_title, original_description, original_content, ...pub } = row;
        return {
          ...pub,
          title: localizeLegalDocTitle(pub, lang),
          resolved_public_path: resolveDocumentPublicPath(row, countryCode),
          lang,
          translation_pending: translationMissing && lang !== "en",
        };
      });

      res.json(cleaned);
    } catch (err: any) {
      console.error("[legal-public] list:", err.message);
      res.status(500).json({ error: "Failed to fetch legal documents" });
    }
  });

  // ── GET /api/legal/documents/:slugOrId ───────────────────────────────────
  app.get("/api/legal/documents/:slugOrId", async (req: Request, res: Response) => {
    try {
      await Promise.all([ensureLegalTranslationSchema(), ensureLegalAndComplianceSchema()]);
      const lang = resolveReqLang(req);
      const { slugOrId } = req.params;
      const user = (req as any).user;
      const requestedCountry = normalizeComplianceCountry(
        typeof req.query.countryCode === "string"
          ? req.query.countryCode
          : typeof req.query.country === "string"
            ? req.query.country
            : user?.countryCode
      );

      const params: any[] = [slugOrId, lang];
      let countryWhere = "";
      let countryOrder = "CASE WHEN NULLIF(d.country_code, '') IS NULL THEN 0 ELSE 1 END, d.updated_at DESC";
      if (requestedCountry) {
        params.push(requestedCountry);
        countryWhere = `AND (d.id = $1 OR d.country_code IS NULL OR d.country_code = '' OR UPPER(d.country_code) = $3)`;
        countryOrder = `CASE WHEN d.id = $1 THEN 0 WHEN UPPER(d.country_code) = $3 THEN 1 ELSE 2 END, d.updated_at DESC`;
      }

      const { rows } = await pool.query(`
        SELECT d.*,
               COALESCE(NULLIF(dt.title, ''), d.title) AS title,
               COALESCE(NULLIF(dt.description, ''), d.description) AS description,
               d.title AS original_title,
               d.description AS original_description,
               v.version AS current_version,
               COALESCE(NULLIF(vt.content, ''), v.content) AS current_content,
               v.content AS original_content,
               v.effective_date, v.published_at,
               COALESCE(NULLIF(vt.changelog, ''), v.changelog) AS changelog,
               (dt.id IS NOT NULL AND (v.id IS NULL OR vt.id IS NOT NULL)) AS has_translation
          FROM legal_documents d
     LEFT JOIN legal_document_versions v ON v.id = d.current_version_id
     LEFT JOIN legal_document_translations dt ON dt.document_id = d.id AND dt.lang = $2
     LEFT JOIN legal_document_version_translations vt ON vt.version_id = d.current_version_id AND vt.lang = $2
         WHERE d.status = 'published'
           AND (d.id = $1 OR d.slug = $1 OR (d.doc_type = $1 AND d.public_route IS NOT NULL))
           ${countryWhere}
      ORDER BY ${countryOrder}
         LIMIT 1
      `, params);

      if (!rows.length) return res.status(404).json({ error: "Document not found or not published" });
      const row: any = rows[0];
      if (!row.has_translation && lang !== "en") {
        scheduleMissingPublishedTranslation(
          {
            id: row.id,
            title: row.original_title,
            description: row.original_description,
            current_version_id: row.current_version_id,
            current_content: row.original_content,
          },
          lang
        );
      }
      const { original_title, original_description, original_content, ...pub } = row;
      const docCountry = normalizeComplianceCountry(row.country_code);
      res.json({
        ...pub,
        title: localizeLegalDocTitle(pub, lang),
        resolved_public_path: resolveDocumentPublicPath(row, requestedCountry ?? docCountry),
        is_country_override: Boolean(requestedCountry && docCountry === requestedCountry),
        is_fallback_global: Boolean(requestedCountry && !docCountry),
        lang,
        translation_pending: !row.has_translation && lang !== "en",
      });
    } catch (err: any) {
      res.status(500).json({ error: "Failed to fetch document" });
    }
  });

  // ── POST /api/legal/accept ───────────────────────────────────────────────
  // Record a user's acceptance of a specific document version (idempotent)
  app.post("/api/legal/accept", authenticateToken, async (req: Request, res: Response) => {
    try {
      const data = acceptSchema.parse(req.body);
      const user = (req as any).user;
      const ipAddress = req.ip ?? req.headers["x-forwarded-for"]?.toString();
      const userAgent = req.headers["user-agent"];

      // Verify the document & version exist
      const doc = await pool.query(
        "SELECT id, status FROM legal_documents WHERE id = $1",
        [data.documentId]
      );
      if (!doc.rows.length) return res.status(404).json({ error: "Document not found" });
      if (doc.rows[0].status !== "published") return res.status(400).json({ error: "Document is not published" });

      const ver = await pool.query(
        "SELECT id, status FROM legal_document_versions WHERE id = $1 AND document_id = $2",
        [data.versionId, data.documentId]
      );
      if (!ver.rows.length) return res.status(404).json({ error: "Version not found" });
      if (ver.rows[0].status !== "published") return res.status(400).json({ error: "Version is not the current published version" });

      // Immutable audit trail: if this exact document version was already accepted,
      // preserve the original accepted_at/IP/source instead of overwriting it.
      const inserted = await pool.query(`
        INSERT INTO legal_acceptances
          (user_id, document_id, version_id, role_snapshot, ip_address, user_agent, source, metadata)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
        ON CONFLICT (user_id, version_id) DO NOTHING
        RETURNING id, accepted_at
      `, [
        user.id, data.documentId, data.versionId,
        user.role ?? "unknown", ipAddress ?? null, userAgent ?? null,
        data.source, data.metadata ? JSON.stringify(data.metadata) : null,
      ]);

      if (!inserted.rows.length) {
        const existing = await pool.query(
          `SELECT id, accepted_at FROM legal_acceptances WHERE user_id = $1 AND version_id = $2 LIMIT 1`,
          [user.id, data.versionId]
        );
        return res.status(200).json({
          message: "Already accepted",
          id: existing.rows[0]?.id ?? null,
          acceptedAt: existing.rows[0]?.accepted_at ?? null,
          alreadyAccepted: true,
        });
      }

      res.status(201).json({
        message: "Acceptance recorded",
        id: inserted.rows[0].id,
        acceptedAt: inserted.rows[0].accepted_at,
        alreadyAccepted: false,
      });
    } catch (err: any) {
      if (err.name === "ZodError") return res.status(400).json({ error: "Validation failed", details: err.errors });
      console.error("[legal-public] accept:", err.message);
      res.status(500).json({ error: "Failed to record acceptance" });
    }
  });

  // ── GET /api/legal/pending ───────────────────────────────────────────────
  // Returns published required documents the current user hasn't accepted yet
  app.get("/api/legal/pending", authenticateToken, async (req: Request, res: Response) => {
    try {
      await Promise.all([ensureLegalTranslationSchema(), ensureLegalAndComplianceSchema()]);
      const lang = resolveReqLang(req);
      const user = (req as any).user;
      const userCountry = normalizeComplianceCountry(user?.countryCode);

      const { rows } = await pool.query(`
        SELECT d.id, d.slug,
               COALESCE(NULLIF(dt.title, ''), d.title) AS title,
               COALESCE(NULLIF(dt.description, ''), d.description) AS description,
               d.doc_type, d.country_code, d.public_route,
               d.is_required, d.requires_reacceptance,
               d.current_version_id,
               v.version AS current_version,
               COALESCE(NULLIF(vt.content, ''), v.content) AS current_content,
               v.effective_date
          FROM legal_documents d
          JOIN legal_document_versions v ON v.id = d.current_version_id
     LEFT JOIN legal_document_translations dt ON dt.document_id = d.id AND dt.lang = $3
     LEFT JOIN legal_document_version_translations vt ON vt.version_id = d.current_version_id AND vt.lang = $3
         WHERE d.status = 'published'
           AND d.is_required = TRUE
           AND (d.target_roles = '{}' OR $1 = ANY(d.target_roles))
           AND (d.country_code IS NULL OR d.country_code = '' OR ($4::text IS NOT NULL AND UPPER(d.country_code) = $4::text))
           AND NOT EXISTS (
             SELECT 1 FROM legal_acceptances la
              WHERE la.document_id = d.id
                AND la.version_id  = d.current_version_id
                AND la.user_id     = $2
           )
      ORDER BY CASE WHEN UPPER(d.country_code) = $4::text THEN 0 ELSE 1 END, d.doc_type
      `, [user.role, user.id, lang, userCountry]);

      res.json(rows.map((r: any) => ({
        ...r,
        title: localizeLegalDocTitle(r, lang),
        resolved_public_path: resolveDocumentPublicPath(r, userCountry),
      })));
    } catch (err: any) {
      console.error("[legal-public] pending:", err.message);
      res.status(500).json({ error: "Failed to fetch pending documents" });
    }
  });

  // ── GET /api/legal/my-acceptances ────────────────────────────────────────
  // Current user's full acceptance history (with localized document titles)
  app.get("/api/legal/my-acceptances", authenticateToken, async (req: Request, res: Response) => {
    try {
      await ensureLegalTranslationSchema();
      const lang = resolveReqLang(req);
      const user = (req as any).user;

      const { rows } = await pool.query(`
        SELECT la.id, la.document_id, la.version_id, la.source, la.accepted_at,
               COALESCE(NULLIF(dt.title, ''), d.title) AS document_title,
               d.slug AS document_slug, d.doc_type,
               v.version AS version_number
          FROM legal_acceptances la
          JOIN legal_documents d      ON d.id = la.document_id
          JOIN legal_document_versions v ON v.id = la.version_id
     LEFT JOIN legal_document_translations dt ON dt.document_id = d.id AND dt.lang = $2
         WHERE la.user_id = $1
      ORDER BY la.accepted_at DESC
      `, [user.id, lang]);

      res.json(rows.map((r: any) => ({
        ...r,
        document_title: localizeLegalDocTitle({
          title: r.document_title,
          doc_type: r.doc_type,
          slug: r.document_slug,
        }, lang),
      })));
    } catch (err: any) {
      res.status(500).json({ error: "Failed to fetch acceptance history" });
    }
  });
}
