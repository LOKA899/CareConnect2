/**
 * Shared mobile/phone normalization & validation helpers (E.164).
 * Converts Persian/Arabic-Indic digits and handles common local HU (+36) / IR (+98) formats.
 */

export type PhoneCountryHint = "HU" | "IR" | string | null | undefined;

const E164_RE = /^\+[1-9]\d{6,14}$/;

/** Convert Persian (۰-۹) and Arabic-Indic (٠-٩) digits to ASCII 0-9. */
export function toAsciiDigits(input: string): string {
  return input
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660));
}

/**
 * Normalize a phone number to strict E.164 format (e.g. +36201234567, +989123456789).
 * Returns null if the number is not a valid phone number.
 */
export function normalizePhoneNumber(
  raw: string | null | undefined,
  defaultCountry?: PhoneCountryHint,
): string | null {
  if (typeof raw !== "string") return null;
  const ascii = toAsciiDigits(raw).trim();
  if (!ascii) return null;

  // Allow only digits, leading +, and common separators
  if (/[^\d+\s().-]/.test(ascii)) return null;

  const hasPlus = ascii.startsWith("+");
  const digitsOnly = ascii.replace(/\D/g, "");
  if (!digitsOnly) return null;

  let candidate: string;
  if (hasPlus) {
    candidate = `+${digitsOnly}`;
  } else if (digitsOnly.startsWith("00")) {
    candidate = `+${digitsOnly.slice(2)}`;
  } else if (defaultCountry === "IR" && /^09\d{9}$/.test(digitsOnly)) {
    candidate = `+98${digitsOnly.slice(1)}`;
  } else if (defaultCountry === "IR" && /^9\d{9}$/.test(digitsOnly)) {
    candidate = `+98${digitsOnly}`;
  } else if (defaultCountry === "HU" && /^06\d{8,9}$/.test(digitsOnly)) {
    candidate = `+36${digitsOnly.slice(2)}`;
  } else if (defaultCountry === "HU" && /^(20|30|31|50|70)\d{7}$/.test(digitsOnly)) {
    candidate = `+36${digitsOnly}`;
  } else if (digitsOnly.length >= 8 && digitsOnly.length <= 15 && !digitsOnly.startsWith("0")) {
    candidate = `+${digitsOnly}`;
  } else {
    return null;
  }

  return E164_RE.test(candidate) ? candidate : null;
}

export function isValidPhoneNumber(
  raw: string | null | undefined,
  defaultCountry?: PhoneCountryHint,
): boolean {
  return normalizePhoneNumber(raw, defaultCountry) !== null;
}

export function samePhoneNumber(
  a: string | null | undefined,
  b: string | null | undefined,
  defaultCountry?: PhoneCountryHint,
): boolean {
  const na = normalizePhoneNumber(a, defaultCountry);
  const nb = normalizePhoneNumber(b, defaultCountry);
  if (na && nb) return na === nb;
  return String(a ?? "").trim() === String(b ?? "").trim();
}
