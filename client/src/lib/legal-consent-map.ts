import type { PublicLegalDocument } from "@/components/legal/LegalConsentModal";

export type ConsentFieldName =
  | "treatmentConsent"
  | "privacyConsent"
  | "telemedicineConsent"
  | "termsConsent"
  | "declarationConsent";

export interface ConsentConfig {
  field: ConsentFieldName;
  consentType: string;
  docTypes: string[];
  slugHints: string[];
  fallbackTitleKey: string;
  fallbackTextKey: string;
  fallbackRoute?: string;
  isStandaloneDeclaration?: boolean;
}

export const CONSENT_CONFIGS: ConsentConfig[] = [
  {
    field: "treatmentConsent",
    consentType: "treatment",
    docTypes: ["patient_agreement", "treatment_consent", "medical_disclaimer", "clinical_data_consent"],
    slugHints: ["patient_agreement", "treatment", "medical_disclaimer", "clinical_data"],
    fallbackTitleKey: "legal_modal.fallback_treatment_title",
    fallbackTextKey: "legal_modal.fallback_treatment_body",
    fallbackRoute: "/consent",
  },
  {
    field: "privacyConsent",
    consentType: "privacy",
    docTypes: ["privacy_policy", "data_processing_consent"],
    slugHints: ["privacy", "data_processing"],
    fallbackTitleKey: "legal_modal.fallback_privacy_title",
    fallbackTextKey: "legal_modal.fallback_privacy_body",
    fallbackRoute: "/privacy",
  },
  {
    field: "telemedicineConsent",
    consentType: "telemedicine",
    docTypes: ["telehealth_consent", "telemedicine_consent"],
    slugHints: ["telehealth", "telemedicine"],
    fallbackTitleKey: "legal_modal.fallback_telemedicine_title",
    fallbackTextKey: "legal_modal.fallback_telemedicine_body",
    fallbackRoute: "/consent",
  },
  {
    field: "termsConsent",
    consentType: "terms",
    docTypes: ["platform_terms", "terms_of_service"],
    slugHints: ["platform_terms", "terms"],
    fallbackTitleKey: "legal_modal.fallback_terms_title",
    fallbackTextKey: "legal_modal.fallback_terms_body",
    fallbackRoute: "/terms",
  },
  {
    field: "declarationConsent",
    consentType: "declaration",
    docTypes: ["patient_code_of_conduct"],
    slugHints: ["patient_code_of_conduct", "declaration"],
    fallbackTitleKey: "legal_modal.fallback_declaration_title",
    fallbackTextKey: "legal_modal.fallback_declaration_body",
    isStandaloneDeclaration: true,
  },
];

export function matchLegalDocument(
  docs: PublicLegalDocument[],
  config: ConsentConfig,
  countryCode: string
): PublicLegalDocument | null {
  const upperCountry = (countryCode || "HU").toUpperCase();
  const isCountryMatch = (d: PublicLegalDocument) =>
    Boolean(d.country_code && d.country_code.toUpperCase() === upperCountry);

  // 1. Prefer exact doc_type match in priority order (country-specific first, then global)
  for (const dt of config.docTypes) {
    const countrySpecific = docs.find((d) => d.doc_type === dt && isCountryMatch(d));
    if (countrySpecific) return countrySpecific;
    const globalMatch = docs.find((d) => d.doc_type === dt && !d.country_code);
    if (globalMatch) return globalMatch;
    const anyMatch = docs.find((d) => d.doc_type === dt);
    if (anyMatch) return anyMatch;
  }

  // 2. Fallback to slug substring hint
  for (const hint of config.slugHints) {
    const countrySpecific = docs.find(
      (d) => d.slug.toLowerCase().includes(hint) && isCountryMatch(d)
    );
    if (countrySpecific) return countrySpecific;
    const globalMatch = docs.find(
      (d) => d.slug.toLowerCase().includes(hint) && !d.country_code
    );
    if (globalMatch) return globalMatch;
  }

  return null;
}

export function getConsentTypeFallbackTitleKey(consentType: string): string | null {
  const match = CONSENT_CONFIGS.find((c) => c.consentType === consentType);
  return match ? match.fallbackTitleKey : null;
}
