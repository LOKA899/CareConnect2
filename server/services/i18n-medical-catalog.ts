import type { Lang } from "./i18n";
import { localizeSharedMedicalTerm } from "@shared/medical-catalog";

export function localizeMedicalTermServer(value: unknown, lang: Lang): string {
  return localizeSharedMedicalTerm(value, lang);
}
