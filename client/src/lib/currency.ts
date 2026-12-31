import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/lib/auth";
import {
  formatCurrencyAmount,
  formatCurrencyMinorUnits,
  CURRENCY_CONFIGS,
  DEFAULT_EXCHANGE_RATES,
  getMarketDefaultsForRate,
  SUPPORTED_CURRENCY_CODES,
  nativeCurrencyForCountry,
  normalizeCurrencyCode,
  roundCurrencyAmount,
  type CurrencyCode,
  type MarketCurrencyDefaults,
} from "@shared/currency";

export type SupportedCurrency = CurrencyCode;

type CurrencyConfig = {
  code: SupportedCurrency;
  locale: string;
  symbol: string;
  rateFromUSD: number;
  fractionDigits: number;
};

const CURRENCY_BY_LANG: Record<string, CurrencyConfig> = {
  en: {
    code: "USD",
    locale: "en-US",
    symbol: "$",
    rateFromUSD: DEFAULT_EXCHANGE_RATES.USD,
    fractionDigits: 2,
  },
  hu: {
    code: "HUF",
    locale: "hu-HU",
    symbol: "Ft",
    rateFromUSD: DEFAULT_EXCHANGE_RATES.HUF,
    fractionDigits: 0,
  },
  fa: {
    code: "IRR",
    locale: "fa-IR",
    symbol: "﷼",
    rateFromUSD: DEFAULT_EXCHANGE_RATES.IRR,
    fractionDigits: 0,
  },
  gb: {
    code: "GBP",
    locale: "en-GB",
    symbol: "£",
    rateFromUSD: DEFAULT_EXCHANGE_RATES.GBP,
    fractionDigits: 2,
  },
  de: {
    code: "EUR",
    locale: "de-DE",
    symbol: "€",
    rateFromUSD: DEFAULT_EXCHANGE_RATES.EUR,
    fractionDigits: 2,
  },
  fr: {
    code: "EUR",
    locale: "fr-FR",
    symbol: "€",
    rateFromUSD: DEFAULT_EXCHANGE_RATES.EUR,
    fractionDigits: 2,
  },
};

// Country → currency mapping. The country a user belongs to is the strongest
// signal for which currency to display, regardless of UI language.
const CURRENCY_BY_COUNTRY: Record<"HU" | "IR", CurrencyConfig> = {
  HU: CURRENCY_BY_LANG.hu,
  IR: CURRENCY_BY_LANG.fa,
};

const DEFAULT_CURRENCY: CurrencyConfig = CURRENCY_BY_LANG.en;

// ── Live exchange-rate cache ──────────────────────────────────────────────────
// Updated by useLiveRates() on first render. Falls back to hardcoded rates.
let _liveRates: Record<string, number> | null = null;

export function setLiveRates(rates: Record<string, number>) {
  _liveRates = rates;
}

function getRateFromUSD(cfg: CurrencyConfig): number {
  if (_liveRates && _liveRates[cfg.code] && _liveRates[cfg.code] > 0) {
    return _liveRates[cfg.code];
  }
  return cfg.rateFromUSD;
}

export function getLiveRate(code: string | null | undefined): number {
  const normalized = normalizeCurrencyCode(code);
  if (_liveRates && _liveRates[normalized] && _liveRates[normalized] > 0) {
    return _liveRates[normalized];
  }
  return DEFAULT_EXCHANGE_RATES[normalized] ?? 1;
}

export function getDynamicMarketDefaults(code: string | null | undefined): MarketCurrencyDefaults {
  const normalized = normalizeCurrencyCode(code);
  return getMarketDefaultsForRate(normalized, getLiveRate(normalized));
}

// ── Currency preference change event bus ──────────────────────────────────────
const CURRENCY_CHANGE_EVENT = "goldenlife:currency-change";

export function notifyCurrencyChange() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(CURRENCY_CHANGE_EVENT));
  }
}

/** Fetch live rates from the server once per session and cache them. */
let _ratesFetchStarted = false;
export function useLiveRates() {
  useEffect(() => {
    if (_ratesFetchStarted) return;
    _ratesFetchStarted = true;
    fetch("/api/exchange-rates")
      .then(r => (r.ok ? r.json() : null))
      .then((data: { rates?: Record<string, number> } | null) => {
        if (data?.rates && data.rates["USD"] && data.rates["HUF"] && data.rates["IRR"]) {
          setLiveRates(data.rates);
          notifyCurrencyChange();
        }
      })
      .catch(() => {});
  }, []);
}

function resolveConfig(language: string | undefined): CurrencyConfig {
  if (!language) return DEFAULT_CURRENCY;
  const base = language.toLowerCase().split("-")[0];
  return CURRENCY_BY_LANG[base] ?? DEFAULT_CURRENCY;
}

function resolveByCode(code: SupportedCurrency | string | null | undefined): CurrencyConfig | null {
  if (!code) return null;
  const upper = String(code).toUpperCase();
  for (const cfg of Object.values(CURRENCY_BY_LANG)) {
    if (cfg.code === upper) return cfg;
  }
  const normalized = normalizeCurrencyCode(upper);
  if (normalized !== "USD" || upper === "USD") {
    const shared = CURRENCY_CONFIGS[normalized];
    return {
      code: normalized,
      locale: shared.locale,
      symbol: shared.symbol,
      rateFromUSD: DEFAULT_EXCHANGE_RATES[normalized],
      fractionDigits: shared.fractionDigits,
    };
  }
  return null;
}

function formatWith(cfg: CurrencyConfig, amountInUSD: number | string | null | undefined): string {
  const numeric = Number(amountInUSD ?? 0);
  const safe = Number.isFinite(numeric) ? numeric : 0;
  const rate = getRateFromUSD(cfg);
  const converted = safe * rate;
  return formatCurrencyAmount(converted, cfg.code);
}

/**
 * @deprecated Use formatCurrencyByLanguage() or the new formatCurrency(amountCents, currencyIso, countryCode).
 * Kept for internal use within this module.
 */
function formatCurrencyByLanguage(
  amountInUSD: number | string | null | undefined,
  language: string | undefined,
): string {
  return formatWith(resolveConfig(language), amountInUSD);
}

/**
 * Format a full-unit amount already denominated in the requested currency.
 * Use this for API/database monetary values such as 950 HUF or 12.34 USD.
 */
export function formatCurrencyFullUnits(
  amount: number | string | null | undefined,
  currencyIso: string,
): string {
  return formatCurrencyAmount(amount, currencyIso);
}

/**
 * Authoritative minor-unit display formatter.
 *
 * Converts an integer cent value (e.g. 500000 = 5 000 Ft) into the correct
 * display string for the given ISO-4217 currency + country context.
 *
 *  • HU / HUF → "5 000 Ft"     (integer, space-grouped, Ft suffix)
 *  • IR / IRR → "210 000 ﷼"    (integer, native locale)
 *  • fallback  → "$50.00"       (USD, 2 decimal places)
 *
 * @param amountCents  Integer amount in the smallest currency unit (cents / fillér / دینار)
 * @param currencyIso  ISO-4217 code, e.g. "HUF", "IRR", "USD"
 * @param countryCode  Two-letter country code, e.g. "HU", "IR"
 */
export function formatCurrencyMinorUnitsForCountry(
  amountMinorUnits: number,
  currencyIso: string,
  countryCode: string,
): string {
  const upper = (currencyIso ?? "").toUpperCase();
  const cc    = (countryCode ?? "").toUpperCase();

  // Resolve minor units using the canonical currency precision. USD/EUR/GBP
  // use 100 minor units; HUF/IRR/JPY/KRW are already whole-unit currencies.
  const amount = Number.isFinite(amountMinorUnits) ? amountMinorUnits : 0;

  // The ISO code is authoritative. Country is only a fallback for callers
  // that pass an unknown/empty code; it must not reinterpret USD cents as HUF
  // merely because the user is in Hungary.
  const cfg = resolveByCode(upper)
    ?? (cc === "HU" ? CURRENCY_BY_COUNTRY.HU
      : cc === "IR" ? CURRENCY_BY_COUNTRY.IR
      : DEFAULT_CURRENCY);
  return formatCurrencyMinorUnits(amount, cfg.code);
}

/** @deprecated Use formatCurrencyFullUnits() or formatCurrencyMinorUnitsForCountry(). */
export const formatCurrency = formatCurrencyMinorUnitsForCountry;

export function getCurrencyConfig(language: string | undefined): CurrencyConfig {
  return resolveConfig(language);
}

export function useCurrency() {
  const { i18n } = useTranslation();
  const lang = i18n.language;
  const [, setVersion] = useState(0);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onChange = () => setVersion((v) => v + 1);
    window.addEventListener(CURRENCY_CHANGE_EVENT, onChange);
    window.addEventListener("storage", onChange);
    return () => {
      window.removeEventListener(CURRENCY_CHANGE_EVENT, onChange);
      window.removeEventListener("storage", onChange);
    };
  }, []);

  let userPreferred: string | null = null;
  let userCountry: "HU" | "IR" | null = null;
  try {
    const { user } = useAuth();
    userPreferred = user?.preferredCurrency ?? null;
    const cc = (user as any)?.countryCode;
    if (cc === "HU" || cc === "IR") userCountry = cc;
  } catch {
    userPreferred = null;
  }
  let overrideCode: string | null = userPreferred;
  if (!overrideCode && typeof window !== "undefined") {
    try {
      overrideCode = window.localStorage.getItem("preferredCurrency");
    } catch {
      overrideCode = null;
    }
  }
  // Priority: explicit per-user override > user's country > system default (USD).
  // Language does NOT affect currency — they are independent settings.
  const config =
    resolveByCode(overrideCode) ??
    (userCountry ? CURRENCY_BY_COUNTRY[userCountry] : null) ??
    DEFAULT_CURRENCY;

  // Fetch and cache live rates once per session
  useLiveRates();

  const formatConverted = (
    amount: number | string | null | undefined,
    sourceCurrency: string | null | undefined,
  ): string => {
    const numeric = Number(amount ?? 0);
    const safe = Number.isFinite(numeric) ? numeric : 0;
    const src = normalizeCurrencyCode(sourceCurrency || "USD");
    const target = config.code;
    if (src === target) return formatCurrencyAmount(safe, target);
    const converted = convertBetweenCurrencies(safe, src, target);
    return formatCurrencyAmount(converted, target);
  };

  return {
    config,
    code: config.code,
    symbol: config.symbol,
    locale: config.locale,
    language: lang,
    rateFromUSD: getRateFromUSD(config),
    nativeCountryCurrency: nativeCurrencyForCountry(userCountry),
    hasExplicitPreference: Boolean(resolveByCode(overrideCode)),
    format: (amountInUSD: number | string | null | undefined) => formatWith(config, amountInUSD),
    formatNative: (amount: number | string | null | undefined, currencyCode: SupportedCurrency | string) =>
      formatInCurrency(amount, currencyCode),
    formatConverted,
    convert: (amountInUSD: number | string | null | undefined) => {
      const numeric = Number(amountInUSD ?? 0);
      const safe = Number.isFinite(numeric) ? numeric : 0;
      return safe * getRateFromUSD(config);
    },
    convertFrom: (amount: number | string | null | undefined, sourceCurrency: string | null | undefined) => {
      const numeric = Number(amount ?? 0);
      const safe = Number.isFinite(numeric) ? numeric : 0;
      const src = normalizeCurrencyCode(sourceCurrency || "USD");
      if (src === config.code) return safe;
      return convertBetweenCurrencies(safe, src, config.code);
    },
  };
}

export function getCurrencyConfigForCountry(countryCode: string | null | undefined): CurrencyConfig {
  if (countryCode === "HU" || countryCode === "IR") return CURRENCY_BY_COUNTRY[countryCode];
  return DEFAULT_CURRENCY;
}

/**
 * Format an amount that is already denominated in the target country's currency
 * (i.e. no USD→local conversion needed). Used for provider-own-currency display.
 */
export function formatCurrencyForCountry(
  amount: number | string | null | undefined,
  countryCode: string | null | undefined,
): string {
  const cfg = getCurrencyConfigForCountry(countryCode);
  const numeric = Number(amount ?? 0);
  const safe = Number.isFinite(numeric) ? numeric : 0;
  return formatCurrencyAmount(safe, cfg.code);
}

/**
 * Convert an amount from one currency to another using live rates (falls back
 * to hardcoded rates). Both codes are ISO-4217 strings (e.g. "HUF", "IRR").
 */
export function convertBetweenCurrencies(
  amount: number,
  fromCode: string,
  toCode: string,
): number {
  if (fromCode === toCode) return amount;
  const rates: Record<string, number> = _liveRates ?? DEFAULT_EXCHANGE_RATES;
  const fromRate = rates[fromCode] ?? 1;
  const toRate = rates[toCode] ?? 1;
  const inUSD = amount / fromRate;
  return roundCurrencyAmount(inUSD * toRate, toCode);
}

export const SUPPORTED_CURRENCIES: SupportedCurrency[] = [...SUPPORTED_CURRENCY_CODES];


/**
 * Admin-only currency hook. ALWAYS returns USD formatting regardless of the
 * logged-in admin's personal currency preference. This enforces Part 5 of the
 * multi-currency architecture: admin dashboards are strictly locked to USD so
 * that KPI cards, revenue totals, and ledger amounts are never mistakenly
 * displayed in HUF, IRR, or any other local currency.
 *
 * Use this in EVERY admin panel component instead of useCurrency().
 */
export function useAdminCurrency() {
  useLiveRates();
  const [, setVersion] = useState(0);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onChange = () => setVersion((v) => v + 1);
    window.addEventListener(CURRENCY_CHANGE_EVENT, onChange);
    return () => {
      window.removeEventListener(CURRENCY_CHANGE_EVENT, onChange);
    };
  }, []);
  const usdConfig = CURRENCY_BY_LANG.en;
  return {
    config: usdConfig,
    code: "USD" as SupportedCurrency,
    symbol: "$",
    locale: "en-US",
    format: (amountInUSD: number | string | null | undefined) => formatWith(usdConfig, amountInUSD),
    convert: (amountInUSD: number | string | null | undefined) => {
      const numeric = Number(amountInUSD ?? 0);
      return Number.isFinite(numeric) ? numeric : 0;
    },
  };
}

/** Get the display symbol for a given currency code. */
export function getCurrencySymbol(code: SupportedCurrency | string): string {
  return resolveByCode(code)?.symbol ?? code;
}

/**
 * Format an amount already denominated in the given currency (no USD→local
 * conversion). Use this when the value is already in the target currency.
 */
export function formatInCurrency(
  amount: number | string | null | undefined,
  code: SupportedCurrency | string,
): string {
  const cfg = resolveByCode(code);
  if (!cfg) return String(Number(amount ?? 0).toFixed(2));
  const numeric = Number(amount ?? 0);
  const safe = Number.isFinite(numeric) ? numeric : 0;
  return formatCurrencyAmount(safe, cfg.code);
}

export function resolveBookingCurrency(row: {
  booking_currency?: string | null;
  bookingCurrency?: string | null;
  display_currency?: string | null;
  displayCurrency?: string | null;
  currency?: string | null;
  country_code?: string | null;
  countryCode?: string | null;
  provider_country?: string | null;
} | null | undefined): CurrencyCode {
  const raw =
    row?.booking_currency ||
    row?.bookingCurrency ||
    row?.display_currency ||
    row?.displayCurrency ||
    row?.currency;
  if (raw) return normalizeCurrencyCode(raw);
  return nativeCurrencyForCountry(row?.country_code || row?.countryCode || row?.provider_country);
}

const ZERO_DECIMAL_FX_CURRENCIES = new Set(["HUF", "IRR", "JPY", "KRW"]);

export function normalizeLocalPerUsdRate(
  explicitRate: number | string | null | undefined,
  currency: string | null | undefined,
): number | null {
  const rateNum = Number(explicitRate ?? 0);
  if (!Number.isFinite(rateNum) || rateNum <= 0) return null;
  const ccy = normalizeCurrencyCode(currency || "USD");
  if (ccy === "USD") return 1;
  if (ZERO_DECIMAL_FX_CURRENCIES.has(ccy) && rateNum < 1) {
    return 1 / rateNum;
  }
  return rateNum;
}

export function convertUsdToCurrency(
  amountUsd: number | string | null | undefined,
  targetCurrency: string | null | undefined,
  explicitRate?: number | string | null,
): number {
  const usd = Number(amountUsd ?? 0);
  const safeUsd = Number.isFinite(usd) ? usd : 0;
  const target = normalizeCurrencyCode(targetCurrency || "USD");
  if (target === "USD") return roundCurrencyAmount(safeUsd, "USD");
  const normalizedRate = normalizeLocalPerUsdRate(explicitRate, target);
  if (normalizedRate !== null) {
    return roundCurrencyAmount(safeUsd * normalizedRate, target);
  }
  return convertBetweenCurrencies(safeUsd, "USD", target);
}

export function formatDualUsdWithNative(
  amountUsd: number | string | null | undefined,
  targetCurrency: string | null | undefined,
  explicitRate?: number | string | null,
): { usd: string; native: string | null; currency: CurrencyCode } {
  const usdStr = formatInCurrency(amountUsd ?? 0, "USD");
  const target = normalizeCurrencyCode(targetCurrency || "USD");
  if (target === "USD") return { usd: usdStr, native: null, currency: "USD" };
  const nativeAmt = convertUsdToCurrency(amountUsd, target, explicitRate);
  return { usd: usdStr, native: formatInCurrency(nativeAmt, target), currency: target };
}

export function formatNativeWithUsd(
  amountLocal: number | string | null | undefined,
  localCurrency: string | null | undefined,
  amountUsd?: number | string | null,
  explicitRate?: number | string | null,
): { primary: string; usd: string | null; rateLabel: string | null; currency: CurrencyCode } {
  const ccy = normalizeCurrencyCode(localCurrency || "USD");
  const localNum = Number(amountLocal ?? 0);
  const safeLocal = Number.isFinite(localNum) ? localNum : 0;
  const primary = formatInCurrency(safeLocal, ccy);
  if (ccy === "USD") {
    return { primary, usd: null, rateLabel: null, currency: "USD" };
  }
  const usdOverride = amountUsd != null && amountUsd !== "" ? Number(amountUsd) : NaN;
  const normalizedRate = normalizeLocalPerUsdRate(explicitRate, ccy);
  const usdVal = Number.isFinite(usdOverride)
    ? usdOverride
    : (normalizedRate !== null
      ? safeLocal / normalizedRate
      : convertBetweenCurrencies(safeLocal, ccy, "USD"));
  const rateLabel = normalizedRate !== null
    ? `@ ${normalizedRate.toLocaleString(undefined, { maximumFractionDigits: ZERO_DECIMAL_FX_CURRENCIES.has(ccy) ? 2 : 6 })}`
    : null;
  return {
    primary,
    usd: formatInCurrency(usdVal, "USD"),
    rateLabel,
    currency: ccy,
  };
}

export { nativeCurrencyForCountry, normalizeCurrencyCode };

/**
 * Internal helper: format a USD-stored amount in the provider's local display
 * currency. Uses formatWith (multiplies by the USD→local exchange rate) so
 * that amounts stored in USD (the system-wide storage format) are correctly
 * presented in local denomination (HUF, IRR, etc.).
 *
 * This is distinct from formatCurrencyForCountry(), which intentionally does
 * NOT multiply by rate and is reserved for amounts already in local currency.
 */
function formatFromUSD(amountUSD: number, countryCode: string | null | undefined): string {
  const cfg = getCurrencyConfigForCountry(countryCode);
  return formatWith(cfg, amountUSD);
}

/**
 * Canonical display-price result for a provider. All patient-facing UI must
 * derive its price display from this function.
 */
export type ProviderPriceDisplay =
  | { kind: "from"; text: string }
  | { kind: "free" }
  | { kind: "contact" };

// nativeCurrencyForCountry is imported from @shared/currency

/**
 * Derive the "Starting at" price for a provider detail/sidebar widget.
 *
 * Priority order (source of truth → fallback):
 *   1. Active services array — compute Math.min of active, non-pending prices.
 *      Services prices are stored in native currency (services.currency).
 *   2. consultationFee — legacy field, treated as USD for backward-compat.
 *   3. Neither present → { kind: "contact" }
 *
 * consultationFee is intentionally checked AFTER services so that a stale or
 * legacy fee value never overrides the prices patients will actually see when
 * booking a specific service.
 */
export function getProviderDisplayPrice(
  consultationFee: number | string | null | undefined,
  services: Array<{
    price?: number | string | null;
    currency?: string | null;
    isActive?: boolean | null;
    pendingChangeStatus?: string | null;
  }> | null | undefined,
  countryCode: string | null | undefined,
): ProviderPriceDisplay {
  // 1. Services are the primary source of truth.
  const bookable = (services ?? []).filter(
    (s) => s.isActive !== false && s.pendingChangeStatus !== "pending",
  );

  if (bookable.length > 0) {
    let minPrice = Number.POSITIVE_INFINITY;
    let minCurrency = nativeCurrencyForCountry(countryCode);
    for (const s of bookable) {
      const p = Number(s.price ?? 0);
      if (Number.isFinite(p) && p < minPrice) {
        minPrice = p;
        // Prefer the per-row currency if present; fall back to country-derived.
        minCurrency = s.currency
          ? normalizeCurrencyCode(s.currency)
          : nativeCurrencyForCountry(countryCode);
      }
    }

    if (!Number.isFinite(minPrice)) return { kind: "contact" };
    if (minPrice <= 0) return { kind: "free" };
    // PRICE-DRIFT-FIX: use formatInCurrency (no USD conversion) — price is already native.
    return { kind: "from", text: formatInCurrency(minPrice, minCurrency) };
  }

  // 2. Fall back to consultationFee only when no services are configured.
  // consultationFee is a legacy USD field — keep the old conversion here.
  const fee = Number(consultationFee ?? 0);
  if (Number.isFinite(fee) && fee > 0) {
    return { kind: "from", text: formatFromUSD(fee, countryCode) };
  }

  return { kind: "contact" };
}

/** Render a ProviderPriceDisplay as a plain string. */
export function providerPriceDisplayText(d: ProviderPriceDisplay): string {
  if (d.kind === "from") return d.text;
  if (d.kind === "free") return "Free";
  return "Contact for pricing";
}

/**
 * Price display for provider cards on the search/listing page.
 * Strictly based on minServicePrice — the server-side MIN of active service
 * prices (now in native currency after PRICE-DRIFT-FIX).
 *
 * - minServicePrice=null  → no active services → { kind: "contact" }
 * - minServicePrice=0     → free service exists → { kind: "free" }
 * - minServicePrice>0     → lowest active price → { kind: "from", text }
 *
 * consultationFee is intentionally NOT used here so cards always reflect
 * what patients will actually pay for a listed service.
 */
export function getProviderCardPrice(
  minServicePrice: number | string | null | undefined,
  countryCode: string | null | undefined,
): ProviderPriceDisplay {
  if (minServicePrice == null) return { kind: "contact" };
  const min = Number(minServicePrice);
  if (!Number.isFinite(min)) return { kind: "contact" };
  if (min <= 0) return { kind: "free" };
  // PRICE-DRIFT-FIX: minServicePrice is now in native currency — use formatInCurrency
  // (not formatFromUSD which would multiply by the exchange rate again).
  return { kind: "from", text: formatInCurrency(min, nativeCurrencyForCountry(countryCode)) };
}
