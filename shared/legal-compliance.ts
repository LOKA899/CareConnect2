export type ComplianceCountryCode = "HU" | "IR";
export type LegalCountryScope = ComplianceCountryCode | null;
export type CookieConsentMode = "opt_in" | "notice_only" | "essential_only";

export const COMPLIANCE_COUNTRIES: ReadonlyArray<{
  code: ComplianceCountryCode;
  label: string;
  nativeLabel: string;
  defaultLang: "hu" | "fa";
  flag: string;
}> = [
  { code: "HU", label: "Hungary", nativeLabel: "Magyarország", defaultLang: "hu", flag: "HU" },
  { code: "IR", label: "Iran", nativeLabel: "ایران", defaultLang: "fa", flag: "IR" },
];

export const DEFAULT_PUBLIC_ROUTE_BY_DOC_TYPE: Record<string, string> = {
  platform_terms: "/terms",
  terms_of_service: "/terms",
  privacy_policy: "/privacy",
  cookie_consent: "/cookies",
  data_processing_consent: "/privacy",
  patient_agreement: "/consent",
  telehealth_consent: "/consent",
  telemedicine_consent: "/consent",
  clinical_data_consent: "/consent",
  patient_code_of_conduct: "/consent",
  home_visit_consent: "/legal/home_visit_consent",
  caregiver_consent: "/legal/caregiver_consent",
  prescription_consent: "/legal/prescription_consent",
  minor_consent: "/legal/minor_consent",
  guardian_consent: "/legal/guardian_consent",
  communication_consent: "/legal/communication_consent",
  medical_disclaimer: "/legal/medical_disclaimer",
  payment_authorization: "/legal/payment_authorization",
  refund_policy: "/legal/refund_policy",
  cancellation_policy: "/legal/cancellation_policy",
  provider_agreement: "/legal/provider_agreement",
  provider_code_of_conduct: "/legal/provider_code_of_conduct",
  membership_terms: "/legal/membership_terms",
  package_terms: "/legal/package_terms",
  gift_card_terms: "/legal/gift_card_terms",
};

export const PUBLIC_ROUTE_PRESETS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "/terms", label: "Terms of Service (/terms)" },
  { value: "/privacy", label: "Privacy Policy (/privacy)" },
  { value: "/cookies", label: "Cookie Policy (/cookies)" },
  { value: "/consent", label: "Consent Center (/consent)" },
];

export function normalizeCountryScope(value?: string | null): LegalCountryScope {
  const upper = (value ?? "").trim().toUpperCase();
  if (upper === "HU" || upper === "IR") return upper;
  return null;
}

export function normalizeComplianceCountry(value?: string | null): ComplianceCountryCode | null {
  const upper = (value ?? "").trim().toUpperCase();
  if (upper === "HU" || upper === "IR") return upper;
  return null;
}

export function countryLabel(code?: string | null): string {
  const upper = (code ?? "").trim().toUpperCase();
  if (upper === "HU") return "Hungary (HU)";
  if (upper === "IR") return "Iran (IR)";
  return "Global (All)";
}

/**
 * Ensures internal mapped routes strictly start with a single "/" and never
 * contain protocol schemes, double slashes, or whitespace injection.
 */
export function sanitizeInternalRoute(raw?: string | null): string | null {
  if (raw === undefined || raw === null) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return null;
  if (/[\s\\<>'"]/.test(trimmed)) return null;
  if (trimmed.includes("://")) return null;
  return trimmed.slice(0, 200);
}

/**
 * Validates external URLs (such as supervisory authority websites) strictly to http/https.
 */
export function sanitizeExternalUrl(raw?: string | null): string | null {
  if (raw === undefined || raw === null) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function resolveDefaultPublicRoute(docType?: string | null, slug?: string | null): string {
  if (docType && DEFAULT_PUBLIC_ROUTE_BY_DOC_TYPE[docType]) {
    return DEFAULT_PUBLIC_ROUTE_BY_DOC_TYPE[docType];
  }
  const safeSlug = (slug || "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
  if (safeSlug && DEFAULT_PUBLIC_ROUTE_BY_DOC_TYPE[safeSlug]) {
    return DEFAULT_PUBLIC_ROUTE_BY_DOC_TYPE[safeSlug];
  }
  return safeSlug ? `/legal/${safeSlug}` : "/terms";
}

export function resolveDocumentPublicPath(doc: {
  public_route?: string | null;
  publicRoute?: string | null;
  doc_type?: string | null;
  docType?: string | null;
  slug?: string | null;
  country_code?: string | null;
  countryCode?: string | null;
}, overrideCountry?: string | null): string {
  const custom = sanitizeInternalRoute(doc.public_route ?? doc.publicRoute);
  const base = custom || resolveDefaultPublicRoute(doc.doc_type ?? doc.docType, doc.slug);
  const country = normalizeComplianceCountry(overrideCountry ?? doc.country_code ?? doc.countryCode);
  if (!country) return base;
  const sep = base.includes("?") ? "&" : "?";
  return `${base}${sep}country=${country}`;
}
