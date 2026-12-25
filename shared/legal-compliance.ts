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

export const LEGAL_DOC_TITLE_LABELS: Record<string, { en: string; hu: string; fa: string }> = {
  platform_terms: {
    en: "Platform Terms of Service",
    hu: "Platform felhasználási feltételek",
    fa: "شرایط استفاده از پلتفرم",
  },
  terms_of_service: {
    en: "Terms of Service",
    hu: "Felhasználási feltételek",
    fa: "شرایط استفاده از خدمات",
  },
  privacy_policy: {
    en: "Privacy Policy",
    hu: "Adatvédelmi szabályzat",
    fa: "سیاست حریم خصوصی",
  },
  patient_agreement: {
    en: "Member Agreement",
    hu: "Tagi megállapodás",
    fa: "توافق‌نامه عضو",
  },
  treatment_consent: {
    en: "Treatment Consent",
    hu: "Kezelési hozzájárulás",
    fa: "رضایت‌نامه درمان",
  },
  provider_agreement: {
    en: "Provider Service Agreement",
    hu: "Szolgáltatói megállapodás",
    fa: "توافق‌نامه خدمات ارائه‌دهنده",
  },
  medical_disclaimer: {
    en: "Medical Disclaimer",
    hu: "Orvosi felelősségkizárás",
    fa: "سلب مسئولیت پزشکی",
  },
  payment_authorization: {
    en: "Payment Authorization",
    hu: "Fizetési felhatalmazás",
    fa: "مجوز پرداخت",
  },
  refund_policy: {
    en: "Refund Policy",
    hu: "Visszatérítési szabályzat",
    fa: "سیاست بازپرداخت وجه",
  },
  cancellation_policy: {
    en: "Cancellation Policy",
    hu: "Lemondási szabályzat",
    fa: "سیاست لغو نوبت",
  },
  telehealth_consent: {
    en: "Telehealth Consent",
    hu: "Telemedicinás hozzájárulás",
    fa: "رضایت‌نامه مشاوره آنلاین",
  },
  telemedicine_consent: {
    en: "Telemedicine Consent",
    hu: "Telemedicinás hozzájárulás",
    fa: "رضایت‌نامه پزشکی از راه دور",
  },
  home_visit_consent: {
    en: "Home Visit Consent",
    hu: "Otthoni vizithez való hozzájárulás",
    fa: "رضایت‌نامه ویزیت در منزل",
  },
  caregiver_consent: {
    en: "Caregiver Services Consent",
    hu: "Gondozói szolgáltatási hozzájárulás",
    fa: "رضایت‌نامه خدمات مراقبتی",
  },
  prescription_consent: {
    en: "Prescription Acknowledgement",
    hu: "Receptfelírási tudomásulvétel",
    fa: "تأییدیه نسخه پزشکی",
  },
  minor_consent: {
    en: "Minor Treatment Consent",
    hu: "Kiskorú kezeléséhez való hozzájárulás",
    fa: "رضایت‌نامه درمان فرد زیر سن قانونی",
  },
  guardian_consent: {
    en: "Guardian Authorization",
    hu: "Gondviselői felhatalmazás",
    fa: "مجوز سرپرست قانونی",
  },
  communication_consent: {
    en: "Communication Consent",
    hu: "Kommunikációs hozzájárulás",
    fa: "رضایت‌نامه ارتباطات",
  },
  cookie_consent: {
    en: "Cookie Consent",
    hu: "Süti-hozzájárulás",
    fa: "رضایت‌نامه استفاده از کوکی‌ها",
  },
  data_processing_consent: {
    en: "Data Processing Agreement (GDPR)",
    hu: "Adatfeldolgozási megállapodás (GDPR)",
    fa: "توافق‌نامه پردازش داده‌ها (GDPR)",
  },
  clinical_data_consent: {
    en: "Clinical Data Consent",
    hu: "Klinikai adatok kezeléséhez való hozzájárulás",
    fa: "رضایت‌نامه داده‌های بالینی",
  },
  membership_terms: {
    en: "Membership Terms & Conditions",
    hu: "Tagsági feltételek és kikötések",
    fa: "شرایط و ضوابط عضویت",
  },
  package_terms: {
    en: "Package Terms & Conditions",
    hu: "Csomagfeltételek és kikötések",
    fa: "شرایط و ضوابط بسته‌های خدماتی",
  },
  gift_card_terms: {
    en: "Gift Card Terms & Conditions",
    hu: "Ajándékkártya feltételek és kikötések",
    fa: "شرایط و ضوابط کارت هدیه",
  },
  provider_code_of_conduct: {
    en: "Provider Code of Conduct",
    hu: "Szolgáltatói magatartási kódex",
    fa: "منشور رفتاری ارائه‌دهنده",
  },
  patient_code_of_conduct: {
    en: "Member Code of Conduct",
    hu: "Tagi magatartási kódex",
    fa: "منشور رفتاری عضو",
  },
};

const KNOWN_ENGLISH_TITLES_TO_KEY: Record<string, string> = {
  ...Object.fromEntries(
    Object.entries(LEGAL_DOC_TITLE_LABELS).map(([key, labels]) => [labels.en.toLowerCase(), key])
  ),
  "platform terms": "platform_terms",
  "patient agreement": "patient_agreement",
  "provider agreement": "provider_agreement",
  "caregiver consent": "caregiver_consent",
  "prescription consent": "prescription_consent",
  "minor consent": "minor_consent",
  "guardian consent": "guardian_consent",
  "data processing consent": "data_processing_consent",
  "data processing agreement": "data_processing_consent",
  "membership terms": "membership_terms",
  "package terms": "package_terms",
  "gift card terms": "gift_card_terms",
  "patient code of conduct": "patient_code_of_conduct",
  "cookie policy": "cookie_consent",
};

function hasPersianScript(text: string): boolean {
  return /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(text);
}

/**
 * Localizes canonical legal/consent document titles into English, Hungarian, or Persian.
 * Preserves custom admin-authored or already-translated titles untouched.
 */
export function localizeLegalDocTitle(
  doc: {
    title?: string | null;
    doc_type?: string | null;
    docType?: string | null;
    slug?: string | null;
  } | null | undefined,
  lang?: string | null,
): string {
  const rawTitle = (doc?.title ?? "").trim();
  const baseLang = String(lang ?? "en").toLowerCase().slice(0, 2);
  const resolvedLang: "en" | "hu" | "fa" = baseLang === "hu" || baseLang === "fa" ? baseLang : "en";

  const rawDocType = (doc?.doc_type ?? doc?.docType ?? "").trim().toLowerCase();
  const rawSlug = (doc?.slug ?? "").trim().toLowerCase();

  // Strip optional "(HU)" / "(IR)" suffix for matching and re-append localized suffix
  const suffixMatch = rawTitle.match(/\s*\((HU|IR)\)\s*$/i);
  const baseTitle = suffixMatch ? rawTitle.slice(0, suffixMatch.index).trim() : rawTitle;
  const suffixCode = suffixMatch ? suffixMatch[1].toUpperCase() : null;
  const localizedSuffix = suffixCode
    ? resolvedLang === "fa"
      ? ` (${suffixCode === "HU" ? "مجارستان" : "ایران"})`
      : resolvedLang === "hu"
        ? ` (${suffixCode === "HU" ? "Magyarország" : "Irán"})`
        : ` (${suffixCode})`
    : "";

  if (resolvedLang === "en") {
    if (rawTitle) return rawTitle;
    const key = (rawDocType && LEGAL_DOC_TITLE_LABELS[rawDocType] ? rawDocType : "")
      || (rawSlug && LEGAL_DOC_TITLE_LABELS[rawSlug] ? rawSlug : "");
    return key ? LEGAL_DOC_TITLE_LABELS[key].en : "";
  }

  // If DB translation is already in Persian script, keep it as-is
  if (resolvedLang === "fa" && baseTitle && hasPersianScript(baseTitle)) {
    return rawTitle;
  }

  const normalizedBase = baseTitle.toLowerCase();
  const matchedByTitle = normalizedBase ? KNOWN_ENGLISH_TITLES_TO_KEY[normalizedBase] : undefined;

  // If the admin wrote a custom non-canonical title (already localized or bespoke), keep it
  if (baseTitle && !matchedByTitle && baseTitle !== rawSlug && baseTitle !== rawDocType) {
    return rawTitle;
  }

  const key = matchedByTitle
    || (rawDocType && LEGAL_DOC_TITLE_LABELS[rawDocType] ? rawDocType : undefined)
    || (rawSlug && LEGAL_DOC_TITLE_LABELS[rawSlug] ? rawSlug : undefined);

  if (key && LEGAL_DOC_TITLE_LABELS[key]) {
    return `${LEGAL_DOC_TITLE_LABELS[key][resolvedLang]}${localizedSuffix}`;
  }

  return rawTitle;
}
