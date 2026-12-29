export type CanonicalProviderDocStatus =
  | "pending"
  | "under_review"
  | "approved"
  | "rejected"
  | "reupload_required"
  | "expired"
  | "expiring_soon"
  | "missing";

export const MANDATORY_PROVIDER_DOC_TYPES = [
  "medical_license",
  "degree",
  "id_card",
  "address_proof",
] as const;

export const PROVIDER_DOC_LABELS: Record<string, string> = {
  medical_license: "Medical / Professional Practising Licence",
  degree: "Primary Medical Degree / Professional Qualification",
  specialization_certificate: "Specialisation / Board Certification",
  certificate_of_good_standing: "Certificate of Good Standing",
  insurance: "Professional Indemnity / Malpractice Insurance",
  id_card: "Government-Issued Photo Identification",
  address_proof: "Proof of Residential Address",
  facility_operating_license: "Healthcare Facility Operating Licence",
  business_registration: "Business Registration Certificate / Trade Licence",
  tax_identification: "Tax Identification Number (TIN) Proof",
};

export function normalizeProviderDocStatus(raw?: string | null): CanonicalProviderDocStatus {
  const s = String(raw ?? "").trim().toLowerCase();
  if (!s || s === "missing") return "missing";
  if (s === "pending_review" || s === "verification_pending") return "under_review";
  if (s === "reupload_requested" || s === "needs_reupload" || s === "reupload_required") {
    return "reupload_required";
  }
  if (s === "approved" || s === "rejected" || s === "expired" || s === "expiring_soon" || s === "under_review" || s === "pending") {
    return s;
  }
  return "pending";
}

/**
 * Parses a date value (YYYY-MM-DD, YYYY/MM/DD, YYYY-M-D, ISO timestamp, or Date)
 * into a validated YYYY-MM-DD string without local timezone day-shift bugs.
 */
export function normalizeDateYmd(raw?: string | Date | null): string {
  if (!raw) return "";
  const isValidCalendarDate = (y: number, m: number, d: number): string => {
    if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1 || d > 31) return "";
    const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== m || dt.getUTCDate() !== d) {
      return "";
    }
    return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  };

  if (raw instanceof Date) {
    if (Number.isNaN(raw.getTime())) return "";
    return isValidCalendarDate(raw.getUTCFullYear(), raw.getUTCMonth() + 1, raw.getUTCDate());
  }

  const str = String(raw).trim();
  if (!str) return "";

  // Match strict YYYY-MM-DD prefix (covers bare dates and ISO timestamps like 2027-05-01T00:00:00.000Z)
  const ymdPrefix = str.match(/^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/);
  if (ymdPrefix) {
    return isValidCalendarDate(Number(ymdPrefix[1]), Number(ymdPrefix[2]), Number(ymdPrefix[3]));
  }

  // Match flexible YYYY/M/D or YYYY-M-D or YYYY.M.D
  const flexYmd = str.match(/^(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})$/);
  if (flexYmd) {
    return isValidCalendarDate(Number(flexYmd[1]), Number(flexYmd[2]), Number(flexYmd[3]));
  }

  const parsed = new Date(str);
  if (Number.isNaN(parsed.getTime())) return "";
  // Use local calendar parts when the string had no explicit timezone offset
  // so positive-offset zones (e.g. UTC+2 / UTC+3:30) don't shift backward 1 day.
  const hasExplicitTz = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(str);
  if (hasExplicitTz) {
    return isValidCalendarDate(parsed.getUTCFullYear(), parsed.getUTCMonth() + 1, parsed.getUTCDate());
  }
  return isValidCalendarDate(parsed.getFullYear(), parsed.getMonth() + 1, parsed.getDate());
}

/**
 * Normalizes a date value (YYYY-MM-DD, ISO timestamp, or Date) to YYYY-MM-DD
 * for safe binding to `<input type="date" />` and equality comparisons.
 */
export function toDateInputValue(raw?: string | Date | null): string {
  return normalizeDateYmd(raw);
}

export function getDaysUntilDate(raw?: string | Date | null): number | null {
  const ymd = normalizeDateYmd(raw);
  if (!ymd) return null;
  const [y, m, d] = ymd.split("-").map(Number);
  const target = Date.UTC(y, m - 1, d);
  const now = new Date();
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.ceil((target - today) / (1000 * 60 * 60 * 24));
}

/**
 * Deduplicates provider documents keeping the newest record per documentType
 * so legacy duplicate rows never mask a fresh upload or trigger stale alerts.
 */
export function getLatestDocsByType<T extends { documentType?: string; createdAt?: string | Date | null }>(
  docs: T[] = [],
): T[] {
  const map = new Map<string, T>();
  for (const doc of docs) {
    const type = doc?.documentType;
    if (!type) continue;
    const prev = map.get(type);
    if (!prev) {
      map.set(type, doc);
      continue;
    }
    const prevTime = prev.createdAt ? new Date(prev.createdAt).getTime() : 0;
    const nextTime = doc.createdAt ? new Date(doc.createdAt).getTime() : 0;
    if (nextTime > prevTime) {
      map.set(type, doc);
    }
  }
  return Array.from(map.values());
}

export function isDocActionRequired(doc?: { verificationStatus?: string | null; expiryDate?: string | Date | null } | null): boolean {
  if (!doc) return false;
  const s = normalizeProviderDocStatus(doc.verificationStatus);
  if (s === "reupload_required" || s === "rejected" || s === "expired") return true;
  if (s === "approved") {
    const days = getDaysUntilDate(doc.expiryDate);
    if (days !== null && days < 0) return true;
  }
  return false;
}

export function isDocCompleteForProfile(
  docs: Array<{ documentType?: string; verificationStatus?: string | null; expiryDate?: string | Date | null; createdAt?: string | Date | null }>,
  docType: string,
): boolean {
  const latest = getLatestDocsByType(docs).find((d) => d.documentType === docType);
  if (!latest) return false;
  const s = normalizeProviderDocStatus(latest.verificationStatus);
  if (s === "missing" || s === "rejected" || s === "reupload_required" || s === "expired") return false;
  if (s === "approved") {
    const days = getDaysUntilDate(latest.expiryDate);
    if (days !== null && days < 0) return false;
  }
  return true;
}

export function getProviderDocLabel(
  documentType: string,
  t?: (key: string, fallback: string) => string,
): string {
  const fallback = PROVIDER_DOC_LABELS[documentType] ?? documentType.replace(/_/g, " ");
  return t ? t(`provider_dashboard.doc_${documentType}`, fallback) : fallback;
}

export function getProviderDocActionStatusLabel(
  rawStatus?: string | null,
  t?: (key: string, fallback: string) => string,
  expiryDate?: string | Date | null,
): string {
  const s = normalizeProviderDocStatus(rawStatus);
  if (s === "reupload_required") return t ? t("provider_dashboard.reupload_needed", "Re-upload needed") : "Re-upload needed";
  if (s === "rejected") return t ? t("provider_dashboard.rejected", "Rejected") : "Rejected";
  const days = getDaysUntilDate(expiryDate);
  if (s === "expired" || (s === "approved" && days !== null && days < 0)) {
    return t ? t("provider_dashboard.expired", "Expired") : "Expired";
  }
  if (s === "expiring_soon") return t ? t("provider_dashboard.expiring_soon", "Expiring soon") : "Expiring soon";
  return t ? t("provider_dashboard.status_action_needed", "Action needed") : "Action needed";
}

export function getFlaggedProviderDocs<
  T extends { documentType: string; verificationStatus?: string | null; adminNote?: string | null; expiryDate?: string | Date | null; createdAt?: string | Date | null }
>(docs: T[] = []): T[] {
  return getLatestDocsByType(docs).filter((d) => isDocActionRequired(d));
}
