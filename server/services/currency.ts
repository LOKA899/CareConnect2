/**
 * CurrencyService — single server-side source of truth for all currency operations.
 *
 * Architecture (P-FINAL native-currency model):
 *   SERVICE PRICES  = stored in provider's native currency (services.currency)
 *   ALL CALCULATIONS = performed in bookingCurrency (= provider native currency)
 *   USD             = accounting / reporting currency ONLY (finalTotalUsd snapshots)
 *   DISPLAY         = native currency, never re-converted from USD
 *
 * fromUSDSync / toUSDSync / convertUSDToLocal / convertLocalToUSD are ACCOUNTING
 * helpers only — they must NOT be used to derive displayed service prices.
 *
 * Rate chain:
 *   1. In-process cache (55-minute TTL)
 *   2. currency_rates DB table (populated by syncRates hourly cron)
 *   3. Hardcoded fallback constants (server always starts)
 */

import { pool } from "../db";
import {
  CURRENCY_CONFIGS as SHARED_CURRENCY_CONFIGS,
  DEFAULT_EXCHANGE_RATES,
  SUPPORTED_CURRENCY_CODES,
  formatCurrencyAmount,
  normalizeCurrencyCode,
  roundCurrencyAmount,
  type CurrencyCode,
} from "@shared/currency";

export type SupportedCurrency = CurrencyCode;

export const SUPPORTED_CURRENCIES: SupportedCurrency[] = [...SUPPORTED_CURRENCY_CODES];

const FALLBACK_RATES: Record<string, number> = { ...DEFAULT_EXCHANGE_RATES };

const CURRENCY_CONFIGS = SHARED_CURRENCY_CONFIGS;

let _cache: { rates: Record<string, number>; fetchedAt: number } = {
  rates: { ...FALLBACK_RATES },
  fetchedAt: 0,
};
const CACHE_TTL_MS = 55 * 60 * 1000;

/**
 * Returns current exchange rates (USD base).
 * Priority: in-process cache → DB table → hardcoded fallback.
 */
export async function getRates(): Promise<Record<string, number>> {
  if (Date.now() - _cache.fetchedAt < CACHE_TTL_MS) return _cache.rates;
  try {
    const result = await pool.query(
      `SELECT currency_code, rate_from_usd FROM currency_rates`,
    );
    if (result.rows.length > 0) {
      const rates: Record<string, number> = { ...FALLBACK_RATES };
      for (const row of result.rows) {
        rates[row.currency_code] = Number(row.rate_from_usd);
      }
      _cache = { rates, fetchedAt: Date.now() };
      return rates;
    }
  } catch {
    // DB unavailable — fall through to cached/hardcoded rates
  }
  return _cache.rates;
}

/**
 * Fetches live rates from open.er-api.com and upserts into currency_rates table.
 * Called hourly by the cron. A failed fetch is silently swallowed so cron
 * keeps running with stale-but-valid rates.
 */
export async function syncRates(): Promise<void> {
  try {
    const resp = await fetch("https://open.er-api.com/v6/latest/USD");
    if (!resp.ok) return;
    const data = await resp.json() as { rates?: Record<string, number> };
    if (!data?.rates || Object.keys(data.rates).length < 10) return;

    const now = new Date();
    for (const currency of SUPPORTED_CURRENCIES) {
      const rate = data.rates[currency];
      if (!rate || !Number.isFinite(rate) || rate <= 0) continue;
      await pool.query(
        `INSERT INTO currency_rates (currency_code, rate_from_usd, fetched_at)
         VALUES ($1, $2, $3)
         ON CONFLICT (currency_code) DO UPDATE
           SET rate_from_usd = EXCLUDED.rate_from_usd,
               fetched_at    = EXCLUDED.fetched_at
         WHERE COALESCE(currency_rates.is_manual_override, false) = false`,
        [currency, rate, now],
      );
    }
    _cache.fetchedAt = 0;
  } catch {
    // Network failure — keep existing rates
  }
}

function resolveRateOrThrow(currency: string, rates: Record<string, number>): number {
  const code = String(currency || "USD").trim().toUpperCase();
  if (code === "USD") return 1;
  const rate = Number(rates?.[code]);
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new Error(`Missing or invalid exchange rate for currency ${code}`);
  }
  return rate;
}

/** Convert a USD amount to the target currency. */
export function fromUSDSync(amountUSD: number, toCurrency: string, rates: Record<string, number>): number {
  const rate = resolveRateOrThrow(toCurrency, rates);
  return amountUSD * rate;
}

/** Convert an amount in a given currency to USD. */
export function toUSDSync(amount: number, fromCurrency: string, rates: Record<string, number>): number {
  const rate = resolveRateOrThrow(fromCurrency, rates);
  return amount / rate;
}

/**
 * Named alias for fromUSDSync with integer-safe rounding.
 * Mirrors the client-side convertUSDToLocal() naming.
 * All amounts are in full units (not cents).
 */
export function convertUSDToLocal(amountUSD: number, targetCurrency: string, rates: Record<string, number>): number {
  const rate = resolveRateOrThrow(targetCurrency, rates);
  return roundCurrencyAmount(amountUSD * rate, targetCurrency);
}

/**
 * Named alias for toUSDSync with integer-safe rounding.
 * Mirrors the client-side convertLocalToUSD() naming.
 * All amounts are in full units (not cents).
 */
export function convertLocalToUSD(localAmount: number, sourceCurrency: string, rates: Record<string, number>): number {
  const rate = resolveRateOrThrow(sourceCurrency, rates);
  return roundCurrencyAmount(localAmount / rate, "USD");
}

/** Format a USD amount as display currency string. */
export function formatSync(
  amountUSD: number,
  toCurrency: string,
  rates: Record<string, number>,
): string {
  const converted = fromUSDSync(amountUSD, toCurrency, rates);
  return formatCurrencyAmount(converted, toCurrency);
}

/**
 * Format an amount that is already denominated in the target currency
 * (no USD conversion needed). Use this for displaying local-currency amounts
 * from legacy data or provider-side values that were never stored as USD.
 */
export function formatLocal(amount: number, currency: string): string {
  return formatCurrencyAmount(amount, currency);
}

const STRIPE_ZERO_DECIMAL_CURRENCIES = new Set(["JPY", "KRW"]);

/**
 * Convert an amount in full currency units to Stripe's integer unit_amount.
 * Stripe treats JPY and KRW as zero-decimal (×1).
 * Stripe treats HUF, USD, EUR, and GBP as two-decimal (×100).
 * (IRR is not supported by Stripe Checkout.)
 */
export function toStripeAmount(amount: number, currency: string): number {
  const normalized = normalizeCurrencyCode(currency);
  if (normalized === "IRR") {
    throw new Error("IRR is not supported by Stripe Checkout");
  }
  const rounded = roundCurrencyAmount(amount, normalized);
  return Math.round(rounded * (STRIPE_ZERO_DECIMAL_CURRENCIES.has(normalized) ? 1 : 100));
}

/**
 * Force-expire the in-process rate cache so the next getRates() call
 * re-reads from the DB. Call after an admin manual rate override.
 */
export function invalidateRateCache(): void {
  _cache.fetchedAt = 0;
}
