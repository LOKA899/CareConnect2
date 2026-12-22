import type { TFunction } from "i18next";
import i18nInstance from "@/lib/i18n";
import {
  MEDICAL_CATEGORY_FA,
  MEDICAL_DESCRIPTION_FA,
  MEDICAL_SERVICES_FA,
  MEDICAL_SPECIALIZATION_FA,
  MEDICAL_SUBCATEGORY_FA,
  MEDICAL_TITLE_FA,
} from "@/i18n/medical-catalog-data";
import { lookupSharedMedicalTerm } from "@shared/medical-catalog";

const CATEGORY_KEYS: Record<string, string> = {
  physician: "physician",
  medical_doctors_specialists: "physician",
  medical_doctors_and_specialists: "physician",
  mental_health: "mental_health",
  mental_health_behavioral_professionals: "mental_health",
  mental_health_and_behavioral_professionals: "mental_health",
  nutrition: "nutrition",
  nutrition_dietetics_metabolic_wellness: "nutrition",
  nutrition_dietetics_and_metabolic_wellness: "nutrition",
  clinical_and_medical_nutrition: "clinical_nutrition",
  rehabilitation: "rehabilitation",
  physical_therapy_rehabilitation: "rehabilitation",
  physical_therapy_and_rehabilitation: "rehabilitation",
  dental: "dental",
  dental_care_professionals: "dental",
  alternative_medicine: "alternative_medicine",
  alternative_holistic_integrative_medicine: "alternative_medicine",
  alternative_holistic_and_integrative_medicine: "alternative_medicine",
  nursing: "nursing",
  maternal_nursing_allied_health_support: "nursing",
  maternal_nursing_and_allied_health_support: "nursing",
};

const SERVICE_ALIASES: Record<string, string> = {
  women_s_health: "womens_health",
  women_s_preventive_health_screening: "womens_preventive_health_screening",
  preventive_men_s_health_screening: "preventive_mens_health_screening",
  parkinson_s_rehabilitation: "parkinsons_rehabilitation",
  plastic_and_reconstructive_surgery: "plastic_reconstructive_surgery",
};

function normalizeMedicalLabel(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[’']/g, "_")
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function getActiveLang(t?: TFunction): string {
  const fromInstance = (i18nInstance as any)?.language || (i18nInstance as any)?.resolvedLanguage || "";
  if (fromInstance) return String(fromInstance).split("-")[0].toLowerCase();
  const maybeI18n = (t as any)?.i18n?.language;
  if (maybeI18n) return String(maybeI18n).split("-")[0].toLowerCase();
  return "en";
}

function translateFromI18nOrFa(normalized: string, fallback: string, t: TFunction, isFa: boolean): string | null {
  const alias = SERVICE_ALIASES[normalized] ?? normalized;
  const catKey = CATEGORY_KEYS[normalized];

  if (isFa) {
    if (MEDICAL_CATEGORY_FA[normalized]) return MEDICAL_CATEGORY_FA[normalized];
    if (catKey && MEDICAL_CATEGORY_FA[catKey]) return MEDICAL_CATEGORY_FA[catKey];
    if (MEDICAL_SERVICES_FA[normalized]) return MEDICAL_SERVICES_FA[normalized];
    if (MEDICAL_SERVICES_FA[alias]) return MEDICAL_SERVICES_FA[alias];
    if (MEDICAL_TITLE_FA[normalized]) return MEDICAL_TITLE_FA[normalized];
    if (MEDICAL_SPECIALIZATION_FA[normalized]) return MEDICAL_SPECIALIZATION_FA[normalized];
    if (MEDICAL_SUBCATEGORY_FA[normalized]) return MEDICAL_SUBCATEGORY_FA[normalized];
    if (MEDICAL_DESCRIPTION_FA[normalized]) return MEDICAL_DESCRIPTION_FA[normalized];
  }

  if (catKey) {
    const key = `medical_catalog.categories.${catKey}`;
    const res = t(key, { defaultValue: "" });
    if (res && res !== key) return res;
  }

  const namespaces = ["services", "professions", "titles", "subcategories", "specializations"] as const;
  for (const ns of namespaces) {
    const candidate = ns === "services" ? alias : normalized;
    const key = `medical_catalog.${ns}.${candidate}`;
    const res = t(key, { defaultValue: "" });
    if (res && res !== key) return res;
  }

  const lang = getActiveLang(t);
  const sharedMatch = lookupSharedMedicalTerm(fallback, lang);
  if (sharedMatch && (lang === "en" || sharedMatch !== fallback)) return sharedMatch;

  return null;
}

/**
 * Translate common English service/category terms, provider display titles,
 * subcategories, specializations, and descriptions into the active locale.
 */
export function localizeMedicalTerm(value: unknown, t: TFunction): string {
  const fallback = String(value ?? "").trim();
  if (!fallback) return fallback;

  const isFa = getActiveLang(t) === "fa";
  const normalized = normalizeMedicalLabel(fallback);

  const direct = translateFromI18nOrFa(normalized, fallback, t, isFa);
  if (direct) return direct;

  // Try stripping trailing parenthetical note, e.g. "Cardiologist (Heart specialist)"
  const withoutParens = fallback.replace(/\s*\([^)]*\)\s*/g, " ").trim();
  if (withoutParens && withoutParens !== fallback) {
    const normNoParens = normalizeMedicalLabel(withoutParens);
    const match = translateFromI18nOrFa(normNoParens, fallback, t, isFa);
    if (match) return match;
  }

  // Try translating compound strings separated by " · " or " / "
  for (const sep of [" · ", " / "]) {
    if (fallback.includes(sep)) {
      const parts = fallback.split(sep).map((p) => p.trim()).filter(Boolean);
      const translated = parts.map((part) => {
        const partNorm = normalizeMedicalLabel(part);
        return translateFromI18nOrFa(partNorm, part, t, isFa) ?? part;
      });
      if (translated.some((val, i) => val !== parts[i])) {
        return translated.join(sep);
      }
    }
  }

  // Translate Persian fallback descriptions using known keywords if phrase-level lookup missed
  if (isFa) {
    const lower = fallback.toLowerCase();
    if (lower.startsWith("consultation for ")) {
      const topic = fallback.slice("consultation for ".length).trim();
      const topicFa = localizeMedicalTerm(topic, t);
      if (topicFa !== topic) return `مشاوره برای ${topicFa}`;
    }
    if (lower.startsWith("assessment for ")) {
      const topic = fallback.slice("assessment for ".length).trim();
      const topicFa = localizeMedicalTerm(topic, t);
      if (topicFa !== topic) return `ارزیابی برای ${topicFa}`;
    }
    if (lower.endsWith(" consultation")) {
      const topic = fallback.slice(0, -(" consultation".length)).trim();
      const topicFa = localizeMedicalTerm(topic, t);
      if (topicFa !== topic) return `مشاوره ${topicFa}`;
    }
    if (lower.endsWith(" assessment")) {
      const topic = fallback.slice(0, -(" assessment".length)).trim();
      const topicFa = localizeMedicalTerm(topic, t);
      if (topicFa !== topic) return `ارزیابی ${topicFa}`;
    }
    if (lower.endsWith(" management")) {
      const topic = fallback.slice(0, -(" management".length)).trim();
      const topicFa = localizeMedicalTerm(topic, t);
      if (topicFa !== topic) return `مدیریت ${topicFa}`;
    }
    if (lower.endsWith(" therapy")) {
      const topic = fallback.slice(0, -(" therapy".length)).trim();
      const topicFa = localizeMedicalTerm(topic, t);
      if (topicFa !== topic) return `درمان ${topicFa}`;
    }
    if (lower.endsWith(" follow-up") || lower.endsWith(" follow up")) {
      const topic = fallback.replace(/\s+follow[- ]up$/i, "").trim();
      const topicFa = localizeMedicalTerm(topic, t);
      if (topicFa !== topic) return `پیگیری ${topicFa}`;
    }
  }

  return fallback;
}