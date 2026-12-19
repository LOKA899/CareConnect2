/**
 * Pure Arabic/Persian shaping + Unicode Bidirectional (UAX #9 subset) helper
 * for jsPDF rendering with Unicode TrueType fonts (e.g. DejaVuSans).
 *
 * Kept free of database imports so it can be unit-tested independently.
 */

const MIRROR_PAIRS: Record<string, string> = {
  "(": ")",
  ")": "(",
  "[": "]",
  "]": "[",
  "{": "}",
  "}": "{",
  "<": ">",
  ">": "<",
  "«": "»",
  "»": "«",
  "‹": "›",
  "›": "‹",
};

type BidiType = "L" | "R" | "AL" | "EN" | "AN" | "ES" | "ET" | "CS" | "BN" | "WS" | "ON";

function isRtlLetterOrMark(cp: number): boolean {
  return (
    (cp >= 0x0590 && cp <= 0x05ff) || // Hebrew
    (cp >= 0x0600 && cp <= 0x065f && cp !== 0x060c && cp !== 0x061b && cp !== 0x061f) ||
    (cp >= 0x066e && cp <= 0x06ef && cp !== 0x06d4) ||
    (cp >= 0x06fa && cp <= 0x08ff) ||
    (cp >= 0xfb1d && cp <= 0xfdff) ||
    (cp >= 0xfe70 && cp <= 0xfeff)
  );
}

function classifyBidi(ch: string): BidiType {
  const cp = ch.codePointAt(0) ?? 0;

  // Format/boundary neutrals (ZWNJ, ZWJ, etc.)
  if (cp === 0x200c || cp === 0x200d || cp === 0x200e || cp === 0x200f) {
    return cp === 0x200f ? "R" : cp === 0x200e ? "L" : "BN";
  }
  // Combining diacritics / marks
  if ((cp >= 0x064b && cp <= 0x065f) || cp === 0x0670 || (cp >= 0x0300 && cp <= 0x036f)) {
    return "BN";
  }

  // Digits
  if (cp >= 0x0030 && cp <= 0x0039) return "EN"; // ASCII 0-9
  if (cp >= 0x06f0 && cp <= 0x06f9) return "EN"; // Extended Arabic-Indic (Persian) digits
  if (cp >= 0x0660 && cp <= 0x0669) return "AN"; // Arabic-Indic digits

  // Separators / Terminators
  if (ch === "+" || ch === "-") return "ES";
  if (ch === "%" || ch === "\u066a" || ch === "$" || ch === "€" || ch === "£" || ch === "¥" || ch === "#") {
    return "ET";
  }
  if (
    ch === "," ||
    ch === "." ||
    ch === ":" ||
    ch === "/" ||
    ch === "\u060c" ||
    ch === "\u066b" ||
    ch === "\u066c"
  ) {
    return "CS";
  }

  // Whitespace
  if (ch === " " || ch === "\t" || ch === "\u00a0") return "WS";

  // Strong RTL (Arabic/Persian letters + Presentation Forms)
  if (cp >= 0x0590 && cp <= 0x05ff) return "R";
  if (isRtlLetterOrMark(cp)) return "AL";

  // Strong LTR (Latin, Extended Latin incl. Hungarian áéíóöőúüű, Greek, Cyrillic, etc.)
  if (
    (cp >= 0x0041 && cp <= 0x005a) ||
    (cp >= 0x0061 && cp <= 0x007a) ||
    (cp >= 0x00c0 && cp <= 0x024f) ||
    (cp >= 0x0370 && cp <= 0x052f)
  ) {
    return "L";
  }

  return "ON";
}

export function hasRtlCharacters(text: string): boolean {
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (isRtlLetterOrMark(cp)) return true;
  }
  return false;
}

/**
 * Convert a single logical-order line (already shaped into Arabic/Persian
 * Presentation Forms) into visual LTR character order using UAX #9 rules.
 */
export function logicalToVisualRtlLine(line: string, forcedBaseDir?: "ltr" | "rtl"): string {
  if (!line) return line;
  if (!hasRtlCharacters(line) && forcedBaseDir !== "rtl") return line;

  const chars = Array.from(line);
  const n = chars.length;
  if (n === 0) return line;

  const origTypes: BidiType[] = chars.map(classifyBidi);

  // P2 / P3: Determine base embedding level (0 = LTR, 1 = RTL)
  let baseDir: "ltr" | "rtl" = forcedBaseDir ?? "ltr";
  if (!forcedBaseDir) {
    for (const t of origTypes) {
      if (t === "R" || t === "AL") {
        baseDir = "rtl";
        break;
      }
      if (t === "L") {
        baseDir = "ltr";
        break;
      }
    }
    // Mixed lines that contain RTL letters alongside an LTR prefix (like "Golden Life · <Persian>")
    // should still follow RTL paragraph order when an explicit baseDir isn't passed.
    if (baseDir === "ltr" && hasRtlCharacters(line)) {
      baseDir = "rtl";
    }
  }
  const baseLevel = baseDir === "rtl" ? 1 : 0;
  const sos: BidiType = baseLevel === 1 ? "R" : "L";

  const types: BidiType[] = [...origTypes];

  // W1: Ignore BN for context in weak passes; convert non-spacing marks if needed
  // W2: Search backward from each EN to find last strong type; if AL -> AN
  // Note: for Persian PDFs, numbers like "10.00" or "INV-123" or "۲۷" after Persian
  // text still resolve to LTR (level 2) in UAX #9 whether EN or AN.
  // W3: Change all AL to R
  for (let i = 0; i < n; i++) {
    if (types[i] === "AL") types[i] = "R";
  }

  // Helper to get neighboring non-BN type
  const prevNonBn = (idx: number): BidiType => {
    for (let j = idx - 1; j >= 0; j--) {
      if (types[j] !== "BN") return types[j];
    }
    return sos;
  };
  const nextNonBn = (idx: number): BidiType => {
    for (let j = idx + 1; j < n; j++) {
      if (types[j] !== "BN") return types[j];
    }
    return sos;
  };

  // W4: ES between EN and EN -> EN; CS between EN/AN and EN/AN -> matching digit type
  for (let i = 0; i < n; i++) {
    if (types[i] === "ES") {
      const p = prevNonBn(i);
      const nx = nextNonBn(i);
      if (p === "EN" && nx === "EN") types[i] = "EN";
    } else if (types[i] === "CS") {
      const p = prevNonBn(i);
      const nx = nextNonBn(i);
      if (p === "EN" && nx === "EN") types[i] = "EN";
      else if (p === "AN" && nx === "AN") types[i] = "AN";
    }
  }

  // W5: Sequence of ET adjacent to EN -> EN
  for (let i = 0; i < n; i++) {
    if (types[i] !== "ET") continue;
    let start = i;
    let end = i;
    while (end + 1 < n && (types[end + 1] === "ET" || types[end + 1] === "BN")) end++;
    const p = prevNonBn(start);
    const nx = nextNonBn(end);
    if (p === "EN" || nx === "EN") {
      for (let k = start; k <= end; k++) {
        if (types[k] === "ET") types[k] = "EN";
      }
    }
    i = end;
  }

  // Also keep leading "#" / "-" immediately attached to an LTR identifier or number
  // (e.g. "#INV-123", "-USD 10.00") cohesive inside mixed lines.
  for (let i = 0; i < n; i++) {
    if ((chars[i] === "#" || chars[i] === "-" || chars[i] === "+") && (types[i] === "ET" || types[i] === "ES")) {
      const nx = nextNonBn(i);
      if (nx === "L" || nx === "EN") {
        types[i] = nx;
      }
    }
  }

  // W6: Remaining separators/terminators -> ON
  for (let i = 0; i < n; i++) {
    if (types[i] === "ES" || types[i] === "ET" || types[i] === "CS") {
      types[i] = "ON";
    }
  }

  // W7: EN preceded by L strong type -> L
  // Field separators (·, |, —) in RTL paragraphs isolate adjacent tokens
  // so an English reference like "GL-2026-001 · ۲۷ آذر" does not drag the
  // subsequent Persian date into the LTR run.
  let lastStrong: BidiType = sos;
  for (let i = 0; i < n; i++) {
    if (baseLevel === 1 && (chars[i] === "·" || chars[i] === "|" || chars[i] === "—")) {
      lastStrong = sos;
    } else if (types[i] === "L" || types[i] === "R") {
      lastStrong = types[i];
    } else if (types[i] === "EN" && lastStrong === "L") {
      types[i] = "L";
    }
  }

  // Treat WS and BN neutrally for N1/N2
  const isNeutral = (t: BidiType) => t === "ON" || t === "WS" || t === "BN";
  const effectiveStrong = (t: BidiType): "L" | "R" => (t === "L" ? "L" : "R"); // AN/EN act as R for N1

  // N1 / N2: Resolve neutral sequences
  for (let i = 0; i < n; i++) {
    if (!isNeutral(types[i])) continue;
    const start = i;
    let end = i;
    while (end + 1 < n && isNeutral(types[end + 1])) end++;

    let prevStrong: "L" | "R" = sos === "L" ? "L" : "R";
    for (let j = start - 1; j >= 0; j--) {
      if (!isNeutral(types[j])) {
        prevStrong = effectiveStrong(types[j]);
        break;
      }
    }
    let nextStrong: "L" | "R" = sos === "L" ? "L" : "R";
    for (let j = end + 1; j < n; j++) {
      if (!isNeutral(types[j])) {
        nextStrong = effectiveStrong(types[j]);
        break;
      }
    }

    const resolved: "L" | "R" = prevStrong === nextStrong ? prevStrong : baseLevel === 1 ? "R" : "L";
    for (let k = start; k <= end; k++) {
      types[k] = resolved;
    }
    i = end;
  }

  // I1 / I2: Resolve embedding levels
  const levels = new Array<number>(n).fill(baseLevel);
  for (let i = 0; i < n; i++) {
    if (baseLevel === 0) {
      if (types[i] === "R") levels[i] = 1;
      else if (types[i] === "AN" || types[i] === "EN") levels[i] = 2;
      else levels[i] = 0;
    } else {
      if (types[i] === "L" || types[i] === "EN" || types[i] === "AN") levels[i] = 2;
      else levels[i] = 1;
    }
  }

  // L4: Mirror paired characters on odd (RTL) levels
  const outChars = chars.map((ch, idx) =>
    levels[idx] % 2 === 1 && MIRROR_PAIRS[ch] ? MIRROR_PAIRS[ch] : ch,
  );

  // L2: Reverse contiguous runs from highest level down to 1
  const maxLevel = Math.max(...levels);
  for (let lvl = maxLevel; lvl >= 1; lvl--) {
    let i = 0;
    while (i < n) {
      if (levels[i] >= lvl) {
        const start = i;
        while (i + 1 < n && levels[i + 1] >= lvl) i++;
        let l = start;
        let r = i;
        while (l < r) {
          const tmp = outChars[l];
          outChars[l] = outChars[r];
          outChars[r] = tmp;
          l++;
          r--;
        }
      }
      i++;
    }
  }

  return outChars.join("");
}

/**
 * Shape Persian/Arabic text using the jsPDF instance's `processArabic`,
 * wrap to `maxWidth` if requested, and reorder each wrapped line into visual
 * LTR order so `doc.text(...)` renders mixed RTL/LTR lines cleanly without
 * needing global `doc.setR2L(true)`.
 */
export function shapePdfText(doc: any, text: string): string {
  const str = String(text ?? "");
  if (!str || !hasRtlCharacters(str)) return str;
  return typeof doc?.processArabic === "function" ? doc.processArabic(str) : str;
}

export function formatPdfLine(doc: any, text: string, forcedBaseDir?: "ltr" | "rtl"): string {
  const str = String(text ?? "");
  if (!str || !hasRtlCharacters(str)) return str;
  const shaped = shapePdfText(doc, str);
  return logicalToVisualRtlLine(shaped, forcedBaseDir);
}

export function wrapAndFormatPdfLines(
  doc: any,
  text: string,
  maxWidth: number,
  forcedBaseDir?: "ltr" | "rtl",
): string[] {
  const str = String(text ?? "");
  if (!str) return [];
  const shaped = shapePdfText(doc, str);
  const wrapped = doc.splitTextToSize(shaped, maxWidth) as string[];
  if (!hasRtlCharacters(shaped)) return wrapped;
  return wrapped.map((line) => logicalToVisualRtlLine(line, forcedBaseDir));
}
