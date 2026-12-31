/**
 * Canonical currency policy shared by server calculations and client displays.
 *
 * Amounts passed to these helpers are full currency units, never minor units.
 * USD/EUR/GBP use two fractional digits. HUF/IRR/JPY/KRW are zero-decimal
 * currencies and use half-up rounding (256.5 -> 257).
 */

export type CurrencyCode = "USD" | "HUF" | "IRR" | "GBP" | "EUR" | "JPY" | "KRW";

export const SUPPORTED_CURRENCY_CODES = [
  "USD",
  "HUF",
  "IRR",
  "GBP",
  "EUR",
  "JPY",
  "KRW",
] as const satisfies readonly CurrencyCode[];

export const ZERO_DECIMAL_CURRENCIES = new Set<CurrencyCode>(["HUF", "IRR", "JPY", "KRW"]);

export const CURRENCY_CONFIGS: Record<CurrencyCode, {
  locale: string;
  symbol: string;
  fractionDigits: number;
  name: string;
  flag: string;
}> = {
  USD: { locale: "en-US", symbol: "$", fractionDigits: 2, name: "US Dollar", flag: "🇺🇸" },
  HUF: { locale: "hu-HU", symbol: "Ft", fractionDigits: 0, name: "Hungarian Forint", flag: "🇭🇺" },
  IRR: { locale: "fa-IR", symbol: "﷼", fractionDigits: 0, name: "Iranian Rial", flag: "🇮🇷" },
  GBP: { locale: "en-GB", symbol: "£", fractionDigits: 2, name: "British Pound", flag: "🇬🇧" },
  EUR: { locale: "de-DE", symbol: "€", fractionDigits: 2, name: "Euro", flag: "🇪🇺" },
  JPY: { locale: "ja-JP", symbol: "¥", fractionDigits: 0, name: "Japanese Yen", flag: "🇯🇵" },
  KRW: { locale: "ko-KR", symbol: "₩", fractionDigits: 0, name: "South Korean Won", flag: "🇰🇷" },
};

export interface MarketCurrencyDefaults {
  currency: CurrencyCode;
  priceFilterMax: number;
  priceFilterStep: number;
  walletPresets: readonly number[];
}

export const MARKET_DEFAULTS_BY_CURRENCY: Record<CurrencyCode, MarketCurrencyDefaults> = {
  USD: { currency: "USD", priceFilterMax: 500, priceFilterStep: 10, walletPresets: [5, 10, 25, 50] },
  HUF: { currency: "HUF", priceFilterMax: 150_000, priceFilterStep: 2_500, walletPresets: [2_000, 5_000, 10_000, 25_000] },
  IRR: { currency: "IRR", priceFilterMax: 25_000_000, priceFilterStep: 500_000, walletPresets: [500_000, 1_000_000, 2_500_000, 5_000_000] },
  GBP: { currency: "GBP", priceFilterMax: 400, priceFilterStep: 10, walletPresets: [5, 10, 25, 50] },
  EUR: { currency: "EUR", priceFilterMax: 500, priceFilterStep: 10, walletPresets: [5, 10, 25, 50] },
  JPY: { currency: "JPY", priceFilterMax: 75_000, priceFilterStep: 1_000, walletPresets: [1_000, 2_000, 5_000, 10_000] },
  KRW: { currency: "KRW", priceFilterMax: 700_000, priceFilterStep: 10_000, walletPresets: [10_000, 25_000, 50_000, 100_000] },
};

export function nativeCurrencyForCountry(countryCode: string | null | undefined): CurrencyCode {
  const c = String(countryCode ?? "").trim().toUpperCase();
  if (c === "HU") return "HUF";
  if (c === "IR") return "IRR";
  if (c === "GB" || c === "UK") return "GBP";
  if (c === "JP") return "JPY";
  if (c === "KR") return "KRW";
  if (["DE", "FR", "ES", "IT", "NL", "AT", "BE", "FI", "IE", "PT", "GR", "SK", "SI", "LV", "LT", "EE", "CY", "MT", "LU", "HR"].includes(c)) {
    return "EUR";
  }
  return "USD";
}

function niceRoundCurrencyValue(raw: number): number {
  if (!Number.isFinite(raw) || raw <= 0) return 1;
  const exp = Math.floor(Math.log10(raw));
  const mag = 10 ** exp;
  const frac = raw / mag;
  const nice = frac <= 1.2 ? 1 : frac <= 2.4 ? 2 : frac <= 3.5 ? 2.5 : frac <= 7.5 ? 5 : 10;
  return nice * mag;
}

export function getMarketDefaults(currencyCode: string | null | undefined): MarketCurrencyDefaults {
  return MARKET_DEFAULTS_BY_CURRENCY[normalizeCurrencyCode(currencyCode)];
}

/**
 * Compute human-rounded price filter bounds and wallet top-up presets anchored
 * to USD baselines ($500 slider max, ~$10 step, [$5, $10, $25, $50] presets)
 * using the active live exchange rate. Prevents stale static presets from
 * becoming unusable when a currency moves significantly (e.g. IRR).
 */
export function getMarketDefaultsForRate(
  currencyCode: string | null | undefined,
  rateFromUSD: number | null | undefined,
): MarketCurrencyDefaults {
  const code = normalizeCurrencyCode(currencyCode);
  const base = MARKET_DEFAULTS_BY_CURRENCY[code];
  const rate = Number(rateFromUSD ?? 0);
  if (!Number.isFinite(rate) || rate <= 0) return base;
  if (code === "USD" || code === "EUR" || code === "GBP") return base;

  const priceFilterMax = niceRoundCurrencyValue(500 * rate);
  const priceFilterStep = Math.max(1, niceRoundCurrencyValue(priceFilterMax / 50));
  const rawPresets = [5, 10, 25, 50].map((usd) => niceRoundCurrencyValue(usd * rate));
  // Ensure strictly increasing presets
  const walletPresets: number[] = [];
  for (const p of rawPresets) {
    if (walletPresets.length === 0 || p > walletPresets[walletPresets.length - 1]) {
      walletPresets.push(p);
    } else {
      walletPresets.push(niceRoundCurrencyValue(walletPresets[walletPresets.length - 1] * 2));
    }
  }
  return {
    currency: code,
    priceFilterMax,
    priceFilterStep,
    walletPresets,
  };
}

/** Development/fallback rates used only when live rates are unavailable. */
export const DEFAULT_EXCHANGE_RATES: Record<CurrencyCode, number> = {
  USD: 1,
  HUF: 365,
  IRR: 42000,
  GBP: 0.79,
  EUR: 0.92,
  JPY: 155,
  KRW: 1380,
};

/** Number of minor units represented by one full currency unit. */
export function currencyMinorUnitFactor(code: string | null | undefined): number {
  return 10 ** currencyFractionDigits(code);
}

export function normalizeCurrencyCode(code: string | null | undefined): CurrencyCode {
  const normalized = String(code ?? "USD").trim().toUpperCase() as CurrencyCode;
  return normalized in CURRENCY_CONFIGS ? normalized : "USD";
}

export function currencyFractionDigits(code: string | null | undefined): number {
  return CURRENCY_CONFIGS[normalizeCurrencyCode(code)].fractionDigits;
}

/** Half-up rounding for positive and negative monetary values. */
export function roundCurrencyAmount(value: number | string | null | undefined, code: string | null | undefined): number {
  const numeric = Number(value ?? 0);
  if (!Number.isFinite(numeric)) return 0;
  const digits = currencyFractionDigits(code);
  const factor = currencyMinorUnitFactor(code);
  const sign = numeric < 0 ? -1 : 1;
  const absolute = Math.abs(numeric);
  const scaled = absolute * factor;
  // Add a magnitude-aware epsilon so values such as 1.005 do not become
  // 1.00 because of the binary representation immediately below the tie.
  return sign * (Math.round(scaled + Number.EPSILON * Math.max(1, scaled)) / factor);
}

/**
 * Round components while preserving a separately rounded aggregate.
 *
 * The residual is assigned in deterministic largest-remainder order so tax,
 * settlement, and payment allocations remain auditable and sum exactly.
 */
export function allocateRoundedCurrencyAmounts(
  values: readonly (number | string | null | undefined)[],
  code: string | null | undefined,
  target?: number | string | null,
): number[] {
  if (values.length === 0) return [];
  const normalized = values.map((value) => {
    const numeric = Number(value ?? 0);
    return Number.isFinite(numeric) ? numeric : 0;
  });
  const rounded = normalized.map((value) => roundCurrencyAmount(value, code));
  const targetAmount = roundCurrencyAmount(
    target ?? normalized.reduce((sum, value) => sum + value, 0),
    code,
  );
  const unit = 1 / currencyMinorUnitFactor(code);
  let residualUnits = Math.round(
    (targetAmount - rounded.reduce((sum, value) => sum + value, 0)) / unit,
  );
  if (residualUnits === 0) return rounded;

  const order = normalized
    .map((value, index) => ({
      index,
      remainder: Math.abs(value * currencyMinorUnitFactor(code) -
        Math.round(value * currencyMinorUnitFactor(code))),
    }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  const step = residualUnits > 0 ? unit : -unit;
  let cursor = 0;
  while (residualUnits !== 0) {
    rounded[order[cursor % order.length].index] += step;
    residualUnits -= step > 0 ? 1 : -1;
    cursor += 1;
  }
  return rounded;
}

export function formatCurrencyAmount(
  value: number | string | null | undefined,
  code: string | null | undefined,
): string {
  const normalized = normalizeCurrencyCode(code);
  const config = CURRENCY_CONFIGS[normalized];
  const rounded = roundCurrencyAmount(value, normalized);
  try {
    return new Intl.NumberFormat(config.locale, {
      style: "currency",
      currency: normalized,
      minimumFractionDigits: config.fractionDigits,
      maximumFractionDigits: config.fractionDigits,
    }).format(rounded);
  } catch {
    return `${config.symbol}${rounded.toFixed(config.fractionDigits)}`;
  }
}

/** Format an integer amount in the currency's smallest unit. */
export function formatCurrencyMinorUnits(
  minorUnits: number | string | null | undefined,
  code: string | null | undefined,
): string {
  const normalized = normalizeCurrencyCode(code);
  const factor = currencyMinorUnitFactor(normalized);
  return formatCurrencyAmount(Number(minorUnits ?? 0) / factor, normalized);
}