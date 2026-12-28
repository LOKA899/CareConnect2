import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

import enTranslation from '../i18n/locales/en/translation.json';
import huTranslation from '../i18n/locales/hu/translation.json';
import faTranslation from '../i18n/locales/fa/translation.json';
import {
  memberTerminologyPostProcessor,
  normalizeTranslationTree,
} from '../i18n/member-terminology';
import { memberSweepTranslations } from '../i18n/member-sweep';
import { providerSweepTranslations } from '../i18n/provider-sweep';
import { providerDashboardSweepTranslations } from '../i18n/provider-dashboard-sweep';
import { providerClinicalSweepTranslations } from '../i18n/provider-clinical-sweep';
import { adminProviderDetailsTranslations } from '../i18n/admin-provider-details';
import { adminProviderOperationsTranslations } from '../i18n/admin-provider-operations';
import { adminCatalogTranslations } from '../i18n/admin-catalog-translations';
import { adminSweepTranslations } from '../i18n/admin-sweep';
import { reportingSweepTranslations } from '../i18n/reporting-sweep';
import { sweepFixesTranslations } from '../i18n/sweep-fixes';

const SUPPORTED = ['en', 'hu', 'fa'] as const;
export type Lang = (typeof SUPPORTED)[number];

function mergeTranslationAdditions(
  base: Record<string, unknown>,
  additions: Record<string, unknown>,
): Record<string, unknown> {
  const output: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(additions)) {
    const current = output[key];
    if (
      current &&
      typeof current === 'object' &&
      !Array.isArray(current) &&
      value &&
      typeof value === 'object' &&
      !Array.isArray(value)
    ) {
      output[key] = mergeTranslationAdditions(
        current as Record<string, unknown>,
        value as Record<string, unknown>,
      );
    } else {
      output[key] = value;
    }
  }
  return output;
}

const BASE_TRANSLATIONS: Record<Lang, Record<string, unknown>> = {
  en: enTranslation as Record<string, unknown>,
  hu: huTranslation as Record<string, unknown>,
  fa: faTranslation as Record<string, unknown>,
};

function buildTranslation(code: Lang): Record<string, unknown> {
  let translation = BASE_TRANSLATIONS[code];
  const additions = [
    memberSweepTranslations,
    providerSweepTranslations,
    providerDashboardSweepTranslations,
    providerClinicalSweepTranslations,
    adminProviderDetailsTranslations,
    adminProviderOperationsTranslations,
    adminCatalogTranslations,
    adminSweepTranslations,
    reportingSweepTranslations,
    sweepFixesTranslations,
  ];

  for (const addition of additions) {
    translation = mergeTranslationAdditions(
      translation,
      addition[code] as unknown as Record<string, unknown>,
    );
  }

  return normalizeTranslationTree(translation, code);
}

const RESOURCES = {
  en: { translation: buildTranslation('en') },
  hu: { translation: buildTranslation('hu') },
  fa: { translation: buildTranslation('fa') },
};

const LANG_STORAGE_KEY = 'i18nextLng';
const LANG_SOURCE_KEY = 'i18nextLngSource';

function languageCode(value: string | null | undefined): Lang | null {
  const primary = value?.trim().toLowerCase().replace(/_/g, '-').split('-')[0];
  if (!primary) return null;
  if (primary === 'fa' || primary === 'pes' || primary === 'prs') return 'fa';
  if (primary === 'hu') return 'hu';
  if (primary === 'en') return 'en';
  return null;
}

export function normalizeLanguage(value: string | null | undefined): Lang {
  return languageCode(value) ?? 'en';
}

export function resolveBrowserLanguage(
  languages: ReadonlyArray<string | null | undefined>,
): Lang {
  const primary = languages.find(
    (item): item is string => typeof item === 'string' && item.trim().length > 0,
  );
  if (!primary) return 'en';
  const code = languageCode(primary);
  return code === 'fa' || code === 'hu' ? code : 'en';
}

export function detectBrowserLanguage(): Lang {
  if (typeof navigator === 'undefined') return 'en';
  const browserLanguages = [
    ...(Array.isArray(navigator.languages) ? navigator.languages : []),
    navigator.language,
  ];
  return resolveBrowserLanguage(browserLanguages);
}

let languageChangeRequest = 0;
let languageChangeQueue: Promise<void> = Promise.resolve();

export async function changeAppLanguage(
  value: string,
  options?: { persist?: boolean },
): Promise<Lang> {
  const code = normalizeLanguage(value);
  const persist = options?.persist !== false;
  const request = ++languageChangeRequest;

  if (typeof window !== 'undefined' && persist) {
    try {
      // Persist explicit user selections before async auth/profile work runs so
      // hydration cannot restore an older profile language over the user's choice.
      window.localStorage.setItem(LANG_STORAGE_KEY, code);
      window.localStorage.setItem(LANG_SOURCE_KEY, 'manual');
    } catch {
      // Continue with the in-memory language when storage is unavailable.
    }
  }

  const change = languageChangeQueue
    .catch(() => undefined)
    .then(async () => {
      // Skip stale queued clicks, but still allow the latest click to correct
      // a change that was already in progress when it was made.
      if (request !== languageChangeRequest) return;
      if (languageCode(i18n.language) !== code) {
        await i18n.changeLanguage(code);
      }
    });
  languageChangeQueue = change.catch(() => undefined);
  await change;
  return normalizeLanguage(i18n.language);
}

export function getPersistedLanguage(): Lang | null {
  if (typeof window === 'undefined') return null;
  try {
    const source = window.localStorage.getItem(LANG_SOURCE_KEY);
    if (source === 'manual') {
      return languageCode(window.localStorage.getItem(LANG_STORAGE_KEY));
    }
    if (source === 'auto') {
      return null;
    }

    // Backwards compatibility: before i18nextLngSource existed, i18next's
    // detector automatically cached "en" in localStorage/cookies on first load.
    // Preserve legacy explicit hu/fa values, but ignore unmarked "en" so users
    // on Persian or Hungarian browsers get auto-detected properly.
    const legacyLocal = languageCode(window.localStorage.getItem(LANG_STORAGE_KEY));
    if (legacyLocal === 'hu' || legacyLocal === 'fa') return legacyLocal;

    const cookie = document.cookie
      .split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith('i18next='));
    const legacyCookie = languageCode(cookie?.split('=')[1]);
    return legacyCookie === 'hu' || legacyCookie === 'fa' ? legacyCookie : null;
  } catch {
    return null;
  }
}

export function getActiveLanguage(): Lang {
  return normalizeLanguage(i18n.language || getPersistedLanguage() || detectBrowserLanguage());
}

function applyDocumentLanguage(lng: string | undefined) {
  if (typeof document === 'undefined') return;
  const code = normalizeLanguage(lng);
  document.dir = code === 'fa' ? 'rtl' : 'ltr';
  document.documentElement.lang = code;
  if (document.body) {
    document.body.style.fontFamily =
      code === 'fa' ? "'Vazirmatn', 'Inter', sans-serif" : "'Inter', sans-serif";
  }
}

const initialLanguage = getPersistedLanguage() ?? detectBrowserLanguage();

i18n
  .use(memberTerminologyPostProcessor)
  .use(initReactI18next)
  .init({
    resources: RESOURCES,
    lng: initialLanguage,
    postProcess: ['memberTerminology'],
    fallbackLng: 'en',
    supportedLngs: SUPPORTED as unknown as string[],
    nonExplicitSupportedLngs: true,
    load: 'languageOnly',
    initImmediate: false,
    interpolation: {
      escapeValue: false,
    },
  });

i18n.on('languageChanged', (lng) => {
  applyDocumentLanguage(lng);
});

applyDocumentLanguage(i18n.language || initialLanguage);

export default i18n;
