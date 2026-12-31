/**
 * server/lib/revenue-engine.ts
 *
 * THE single source of truth for all appointment financial calculations.
 *
 * All amounts are in USD. The engine:
 *   1. Loads active rules from the DB (platform_fee_rules, commission_rules,
 *      payment_method_rules, travel_fee_rules, revenue_share_rules)
 *   2. Applies them in priority order
 *   3. Returns a comprehensive breakdown covering every money flow:
 *      patient payable, provider earnings, platform revenue, tax, surcharges
 *
 * Legacy computeFinalPrice() is still used as the base calculation kernel.
 * The engine augments it with rule-driven overrides for platform fees,
 * commissions, payment surcharges, and travel fees.
 */

import { computeFinalPrice, type PricingInput, type PricingBreakdown } from "./pricing";
import { round2, roundBookingAmount } from "./math";
import { nativeCurrencyForCountry } from "@shared/currency";
import {
  TAX_ENGINE_VERSION,
  calculateResolvedTax,
  loadTaxRules,
  assertTaxConfiguration,
  type TaxBreakdown,
  type TaxRuleSet,
} from "./tax-engine";
import type {
  PlatformFeeRule,
  CommissionRule,
  PaymentMethodRule,
  TravelFeeRule,
  RevenueShareRule,
} from "@shared/schema";

// ── Input / Output types ─────────────────────────────────────────────────────

export interface RevenueEngineInput extends PricingInput {
  paymentMethod?: string | null;
  countryCode?: string | null;
  providerId?: string | null;
  providerType?: string | null;
  serviceCategory?: string | null;
  travelDistanceKm?: number | null;
  /**
   * RX-02: Membership `reduced_commission` benefit.
   * Number of percentage POINTS to subtract from the matched commission rule rate.
   * E.g. if commission rule = 10% and membershipReducedCommissionPercent = 3,
   * effective commission = max(0, 10 - 3) = 7%.
   */
  membershipReducedCommissionPercent?: number | null;
  /** Pre-loaded rules (used by simulator to avoid extra DB round-trips) */
  _preloaded?: RevenueRuleSet;
  /**
   * Local-currency-first booking currency (ISO code, e.g. "HUF", "IRR", "USD").
   * Service prices, local rules, and all returned amounts are in this currency.
   * Amounts configured in another explicit currency convert via `rates`;
   * USD is retained only in `finalTotalUsd` for admin overview/settlement.
   */
  bookingCurrency?: string | null;
  /**
   * P-FINAL Rule 1: Provider's native currency — mirrors bookingCurrency
   * for domestic bookings; stored as a snapshot on the appointment.
   */
  providerCurrency?: string | null;
  /**
   * P-FINAL Rule 7: Current exchange rates (USD base, e.g. { HUF: 365, IRR: 42000 }).
   * Supplied so the engine can compute finalTotalUsd without a DB round-trip.
   */
  rates?: Record<string, number> | null;
  /** Selected catalog sub-service used for country-specific tax resolution. */
  subServiceId?: string | null;
  /** Pre-resolved tax rules for simulations/tests. */
  _taxRules?: TaxRuleSet;
}

export interface RevenueShare {
  participantType: string;
  label: string;
  amount: number;
  percent: number;
}

export interface AppliedRule {
  ruleType: string;
  ruleName: string;
  impact: string;
}

export interface RevenueEngineResult extends PricingBreakdown {
  taxBreakdown: TaxBreakdown;
  /** Gross service-related subtotal before promo/payment discounts. */
  serviceGrossSubtotal: number;
  /** Additional charges applied by payment method rule */
  paymentSurcharge: number;
  /** Platform-level travel fee applied (home visits) */
  engineTravelFee: number;
  /** Final amount the patient pays (in bookingCurrency) */
  patientPayable: number;
  /** Gross platform revenue (fees + commission, in bookingCurrency) */
  platformRevenue: number;
  /** Provider gross earnings before provider-borne deductions (in bookingCurrency). */
  providerGrossEarnings: number;
  /** Canonical provider net earnings after provider-borne deductions (in bookingCurrency). */
  providerEarnings: number;
  /** Effective commission rate % applied */
  commissionRate: number;
  /** Commission amount deducted from provider (in bookingCurrency) */
  commissionAmount: number;
  /** Revenue split participants */
  revenueShares: RevenueShare[];
  /** Audit trail of which rules were applied */
  appliedRules: AppliedRule[];
  /** P-FINAL Rule 2: ISO currency code all amounts above are denominated in */
  bookingCurrency: string;
  /** P-FINAL Rule 1: Provider's native currency (snapshot) */
  providerCurrency: string;
  /** P-FINAL Rule 7: patientPayable expressed in USD at booking-time rates — for reporting only */
  finalTotalUsd: number;
  /** Immutable booking-contract metadata written with the appointment. */
  pricingEngineVersion: string;
  taxEngineVersion: string;
  pricingCalculatedAt: string;
}

export const PRICING_ENGINE_VERSION = "pricing-v3";

/** Used by quote and promo validation paths without creating a second kernel. */
export async function calculatePrePromoSubtotal(
  input: RevenueEngineInput,
): Promise<number> {
  const result = await runRevenueEngine({ ...input, discount: null });
  return result.taxableSubtotal;
}

export interface RevenueRuleSet {
  platformFeeRules: PlatformFeeRule[];
  commissionRules: CommissionRule[];
  paymentMethodRules: PaymentMethodRule[];
  travelFeeRules: TravelFeeRule[];
  revenueShareRules: RevenueShareRule[];
}

// ── Rule cache ────────────────────────────────────────────────────────────────
// Rules change infrequently (admin UI only). Cache for 30 s to eliminate
// 5 DB round-trips per booking without sacrificing responsiveness.
let _rulesCache: { data: RevenueRuleSet; expiresAt: number } | null = null;
const RULES_CACHE_TTL_MS = 30_000;

/**
 * Bust the in-memory rule cache immediately.
 * Call this whenever admin creates/updates/deletes any rule table row
 * so the next booking picks up the change within one request cycle.
 */
export function invalidateRevenueRulesCache(): void {
  _rulesCache = null;
}

// ── Rule loader ──────────────────────────────────────────────────────────────

export async function loadRevenueRules(): Promise<RevenueRuleSet> {
  if (_rulesCache && Date.now() < _rulesCache.expiresAt) return _rulesCache.data;

  // Use raw SQL (not Drizzle) to avoid timestamp vs timestamptz cast issues
  // on Supabase. Pool returns snake_case — we manually map to camelCase below.
  const { pool } = await import("../db") as any;

  const [pfr, cr, pmr, tfr, rsr] = await Promise.all([
    pool.query(`
      SELECT * FROM platform_fee_rules
      WHERE enabled = true
        AND (effective_from IS NULL OR effective_from <= NOW())
        AND (effective_to   IS NULL OR effective_to   >= NOW())
      ORDER BY priority ASC
    `),
    pool.query(`
      SELECT * FROM commission_rules
      WHERE enabled = true
        AND (effective_from IS NULL OR effective_from <= NOW())
        AND (effective_to   IS NULL OR effective_to   >= NOW())
      ORDER BY priority ASC
    `),
    pool.query(`
      SELECT * FROM payment_method_rules
      WHERE enabled = true AND maintenance_mode = false
      ORDER BY priority ASC
    `),
    pool.query(`
      SELECT * FROM travel_fee_rules
      WHERE enabled = true
        AND (effective_from IS NULL OR effective_from <= NOW())
        AND (effective_to   IS NULL OR effective_to   >= NOW())
      ORDER BY priority ASC
    `),
    pool.query(`
      SELECT * FROM revenue_share_rules
      WHERE enabled = true
        AND (effective_from IS NULL OR effective_from <= NOW())
        AND (effective_to   IS NULL OR effective_to   >= NOW())
      ORDER BY priority ASC
    `),
  ]);

  // Camelize snake_case column names from raw SQL results
  const cam = (row: Record<string, unknown>) => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(row)) {
      const camel = k.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
      out[camel] = v;
    }
    return out;
  };

  const data: RevenueRuleSet = {
    platformFeeRules:   pfr.rows.map(cam)  as PlatformFeeRule[],
    commissionRules:    cr.rows.map(cam)   as CommissionRule[],
    paymentMethodRules: pmr.rows.map(cam)  as PaymentMethodRule[],
    travelFeeRules:     tfr.rows.map(cam)  as TravelFeeRule[],
    revenueShareRules:  rsr.rows.map(cam)  as RevenueShareRule[],
  };

  console.log(
    `[revenue-engine] rules loaded — pf:${data.platformFeeRules.length}` +
    ` comm:${data.commissionRules.length}` +
    ` pm:${data.paymentMethodRules.length}` +
    ` tf:${data.travelFeeRules.length}` +
    ` rs:${data.revenueShareRules.length}`
  );

  _rulesCache = { data, expiresAt: Date.now() + RULES_CACHE_TTL_MS };
  return data;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

const n = (v: unknown, fb = 0): number => {
  if (v === null || v === undefined || v === "") return fb;
  const x = typeof v === "number" ? v : Number(v);
  return Number.isFinite(x) ? x : fb;
};

function resolveRuleCurrency(
  rule: { currency?: string | null; countryCode?: string | null } | null | undefined,
  fallbackCurrency: string,
): string {
  const explicit = rule?.currency ? String(rule.currency).trim().toUpperCase() : "";
  if (explicit) return explicit;
  if (rule?.countryCode) return nativeCurrencyForCountry(rule.countryCode);
  return String(fallbackCurrency || "USD").trim().toUpperCase();
}

/**
 * Convert a rule or catalog amount from its configured currency into bookingCurrency.
 * When sourceCurrency === bookingCurrency (the normal local-currency setup),
 * the amount is returned directly with zero FX conversion.
 */
function toBookingCurrency(
  amount: number,
  sourceCurrency?: string | null,
  bookingCurrency?: string | null,
  rates?: Record<string, number> | null,
  contextLabel?: string,
): number {
  const val = n(amount, 0);
  if (val === 0) return 0;
  const dst = String(bookingCurrency || "USD").trim().toUpperCase();
  const src = String(sourceCurrency || dst).trim().toUpperCase();
  if (src === dst) return val;
  const srcRate = src === "USD" ? 1 : (rates ? n(rates[src], 0) : 0);
  const dstRate = dst === "USD" ? 1 : (rates ? n(rates[dst], 0) : 0);
  if (srcRate > 0 && dstRate > 0) {
    return (val / srcRate) * dstRate;
  }
  throw new Error(
    `Missing FX rate for ${src}→${dst} when converting ${val}` +
      (contextLabel ? ` (${contextLabel})` : ""),
  );
}

function normalizeSubServiceForCurrency(
  input: RevenueEngineInput,
  bookingCurrency: string,
): RevenueEngineInput["subService"] {
  const sub = input.subService;
  if (!sub) return sub;
  const subCurrency = String((sub as any).currency || "").trim().toUpperCase();
  if (!subCurrency || subCurrency === bookingCurrency.toUpperCase()) return sub;
  return {
    ...sub,
    basePrice: String(
      toBookingCurrency(n(sub.basePrice, 0), subCurrency, bookingCurrency, input.rates, "subService:basePrice"),
    ),
    platformFee: String(
      toBookingCurrency(n(sub.platformFee, 0), subCurrency, bookingCurrency, input.rates, "subService:platformFee"),
    ),
  };
}

function matchesScope(
  rule: Pick<PlatformFeeRule, "targetScope" | "countryCode" | "providerType" | "serviceCategory" | "modality">,
  ctx: { countryCode?: string | null; providerType?: string | null; serviceCategory?: string | null; modality?: string | null }
): boolean {
  const normCountry = (v?: string | null) => String(v ?? "").trim().toUpperCase();
  const ruleCountry = normCountry(rule.countryCode);
  const ctxCountry = normCountry(ctx.countryCode);
  if (ruleCountry && ruleCountry !== ctxCountry) return false;
  if (rule.providerType && rule.providerType !== ctx.providerType) return false;
  if (rule.serviceCategory && rule.serviceCategory !== ctx.serviceCategory) return false;
  if (rule.modality && rule.modality !== ctx.modality) return false;
  if (rule.targetScope === "global" || rule.targetScope === "country" || rule.targetScope === "provider_type" || rule.targetScope === "category" || rule.targetScope === "modality") {
    return true;
  }
  return false;
}

function selectPlatformFeeRule(
  rules: PlatformFeeRule[],
  ctx: { countryCode?: string | null; providerType?: string | null; serviceCategory?: string | null; modality?: string | null },
): PlatformFeeRule | undefined {
  const matched = rules.filter(r => matchesScope(r, ctx));
  if (!matched.length) return undefined;
  const ctxCountry = String(ctx.countryCode ?? "").trim().toUpperCase();
  matched.sort((a, b) => {
    const aExact = ctxCountry && String(a.countryCode ?? "").trim().toUpperCase() === ctxCountry ? 0 : 1;
    const bExact = ctxCountry && String(b.countryCode ?? "").trim().toUpperCase() === ctxCountry ? 0 : 1;
    if (aExact !== bExact) return aExact - bExact;
    return n(a.priority, 100) - n(b.priority, 100);
  });
  return matched[0];
}

function applyFeeRule(
  rule: PlatformFeeRule,
  base: number,
  bookingCurrency?: string,
  rates?: Record<string, number> | null,
): number {
  const ccy = bookingCurrency || "USD";
  const ruleCurrency = resolveRuleCurrency(rule as any, ccy);
  const pct   = n(rule.percentValue, 0);
  const fixedLocal = toBookingCurrency(
    n(rule.fixedAmount, 0),
    ruleCurrency,
    ccy,
    rates,
    `platformFee:${rule.name}:fixedAmount`,
  );
  let fee = 0;
  // Historical rows use both "percent"/"percentage" and "fixed"/"flat".
  if (rule.feeType === "percent" || rule.feeType === "percentage") {
    fee = base * (pct / 100);
  } else if (rule.feeType === "fixed" || rule.feeType === "flat") {
    fee = fixedLocal;
  } else if (rule.feeType === "hybrid") {
    fee = base * (pct / 100) + fixedLocal;
  }
  const minFeeParsed = n(rule.minFee, 0);
  const maxFeeParsed = n(rule.maxFee, 0);
  if (minFeeParsed > 0) {
    const minLocal = toBookingCurrency(minFeeParsed, ruleCurrency, ccy, rates, `platformFee:${rule.name}:minFee`);
    if (minLocal > 0) fee = Math.max(fee, minLocal);
  }
  if (maxFeeParsed > 0) {
    const maxLocal = toBookingCurrency(maxFeeParsed, ruleCurrency, ccy, rates, `platformFee:${rule.name}:maxFee`);
    if (maxLocal > 0) fee = Math.min(fee, maxLocal);
  }
  return roundBookingAmount(fee, ccy);
}

function selectCommissionRule(
  rules: CommissionRule[],
  ctx: { providerId?: string | null; providerType?: string | null; serviceCategory?: string | null; countryCode?: string | null }
): CommissionRule | null {
  // Most specific first: provider(_specific) > category(_specific) > promotional > provider_type/tier > country > global
  const specificity: Record<string, number> = {
    provider_specific: 0,
    provider:          0,
    category_specific: 1,
    category:          1,
    promotional:       2,
    provider_type:     3,
    tier:              3,
    country:           4,
    global:            5,
  };
  const ctxCountry = String(ctx.countryCode ?? "").trim().toUpperCase();
  const active = rules.filter(r => {
    const ruleCountry = String(r.countryCode ?? "").trim().toUpperCase();
    if (ruleCountry && ruleCountry !== ctxCountry) return false;
    if (r.providerId && r.providerId !== ctx.providerId) return false;
    if (r.serviceCategory && r.serviceCategory !== ctx.serviceCategory) return false;
    if (r.providerType && r.providerType !== ctx.providerType) return false;
    if (r.commissionType === "provider_specific" || r.commissionType === "provider") {
      return Boolean(r.providerId) && r.providerId === ctx.providerId;
    }
    if (r.commissionType === "category_specific" || r.commissionType === "category") {
      return !r.serviceCategory || r.serviceCategory === ctx.serviceCategory;
    }
    if (r.commissionType === "provider_type" || r.commissionType === "tier") {
      return !r.providerType || r.providerType === ctx.providerType;
    }
    if (r.commissionType === "country") {
      return !ruleCountry || ruleCountry === ctxCountry;
    }
    return true;
  });
  active.sort((a, b) => {
    const aExact = ctxCountry && String(a.countryCode ?? "").trim().toUpperCase() === ctxCountry ? 0 : 1;
    const bExact = ctxCountry && String(b.countryCode ?? "").trim().toUpperCase() === ctxCountry ? 0 : 1;
    if (aExact !== bExact) return aExact - bExact;
    const specDiff = (specificity[a.commissionType] ?? 9) - (specificity[b.commissionType] ?? 9);
    if (specDiff !== 0) return specDiff;
    return n(a.priority, 100) - n(b.priority, 100);
  });
  return active[0] ?? null;
}

function selectPaymentMethodRule(
  rules: PaymentMethodRule[],
  paymentMethod: string | null | undefined,
  countryCode: string | null | undefined,
  bookingCurrency: string,
): PaymentMethodRule | undefined {
  const pm = paymentMethod ?? "cash";
  const ctxCountry = String(countryCode ?? "").trim().toUpperCase();
  const ccy = String(bookingCurrency || "USD").trim().toUpperCase();
  const matched = rules.filter(r => {
    if (r.paymentMethod !== pm) return false;
    const ruleCountry = String((r as any).countryCode ?? "").trim().toUpperCase();
    if (ruleCountry && ruleCountry !== ctxCountry) return false;
    if (r.allowedCountries?.length && !r.allowedCountries.map(c => String(c).toUpperCase()).includes(ctxCountry)) {
      return false;
    }
    if (r.allowedCurrencies?.length && !r.allowedCurrencies.map(c => String(c).toUpperCase()).includes(ccy)) {
      return false;
    }
    return true;
  });
  if (!matched.length) return undefined;
  matched.sort((a, b) => {
    const aCountry = String((a as any).countryCode ?? "").trim().toUpperCase();
    const bCountry = String((b as any).countryCode ?? "").trim().toUpperCase();
    const aExact = ctxCountry && (aCountry === ctxCountry || a.allowedCountries?.some(c => String(c).toUpperCase() === ctxCountry)) ? 0 : 1;
    const bExact = ctxCountry && (bCountry === ctxCountry || b.allowedCountries?.some(c => String(c).toUpperCase() === ctxCountry)) ? 0 : 1;
    if (aExact !== bExact) return aExact - bExact;
    return n(a.priority, 100) - n(b.priority, 100);
  });
  return matched[0];
}

function paymentAdjustmentParts(
  rule: PaymentMethodRule | undefined,
  subtotal: number,
  bookingCurrency?: string,
  rates?: Record<string, number> | null,
): { surcharge: number; discount: number } {
  if (!rule) return { surcharge: 0, discount: 0 };
  const ccy = bookingCurrency || "USD";
  const ruleCurrency = resolveRuleCurrency(rule as any, ccy);
  const val = n(rule.surchargeValue, 0);
  const disc = n(rule.discountValue, 0);
  let surcharge = 0;
  let discount = 0;
  if (rule.surchargeType === "percent") surcharge += subtotal * (val / 100);
  if (rule.surchargeType === "fixed" || rule.surchargeType === "flat") {
    surcharge += toBookingCurrency(val, ruleCurrency, ccy, rates, `paymentMethod:${rule.paymentMethod}:surcharge`);
  }
  if (rule.discountType === "percent") discount += subtotal * (disc / 100);
  if (rule.discountType === "fixed" || rule.discountType === "flat") {
    discount += toBookingCurrency(disc, ruleCurrency, ccy, rates, `paymentMethod:${rule.paymentMethod}:discount`);
  }
  return {
    surcharge: roundBookingAmount(surcharge, ccy),
    discount: roundBookingAmount(discount, ccy),
  };
}

function replaceTaxLines(
  lines: PricingBreakdown["lines"],
  tax: TaxBreakdown,
): PricingBreakdown["lines"] {
  return [
    ...lines.filter(line => !/^tax\b/i.test(line.label)),
    { label: `Service tax (${tax.serviceTaxRate}%)`, amount: tax.serviceTax },
    { label: `Platform tax (${tax.platformTaxRate}%)`, amount: tax.platformTax },
    { label: "Total tax", amount: tax.totalTax },
  ];
}

function resolveTravelFee(
  rules: TravelFeeRule[],
  visitType: string,
  distanceKm: number | null | undefined,
  ctx: { countryCode?: string | null; providerType?: string | null },
  bookingCurrency?: string,
  rates?: Record<string, number> | null,
  providerHasTravelFee = false,
): { amount: number; rule: TravelFeeRule | null } {
  if (visitType !== "home" || providerHasTravelFee) {
    return { amount: 0, rule: null };
  }
  const ctxCountry = String(ctx.countryCode ?? "").trim().toUpperCase();
  const applicable = rules.filter(r => {
    const ruleCountry = String(r.countryCode ?? "").trim().toUpperCase();
    return (!ruleCountry || ruleCountry === ctxCountry) &&
      (!r.providerType || r.providerType === ctx.providerType);
  });
  if (!applicable.length) return { amount: 0, rule: null };
  applicable.sort((a, b) => {
    const aExact = ctxCountry && String(a.countryCode ?? "").trim().toUpperCase() === ctxCountry ? 0 : 1;
    const bExact = ctxCountry && String(b.countryCode ?? "").trim().toUpperCase() === ctxCountry ? 0 : 1;
    if (aExact !== bExact) return aExact - bExact;
    return n(a.priority, 100) - n(b.priority, 100);
  });
  const rule = applicable[0];
  const dist = Math.max(0, n(distanceKm, 0));
  const ccy = bookingCurrency || "USD";
  const ruleCurrency = resolveRuleCurrency(rule as any, ccy);
  let amountInRuleCurrency = 0;
  if (rule.feeType === "provider_defined") {
    return { amount: 0, rule };
  } else if (rule.feeType === "distance" || rule.feeType === "per_km") {
    amountInRuleCurrency = dist * n(rule.perKmRate, 0);
  } else if (rule.feeType === "radius") {
    const radius = Math.max(0, n(rule.radiusKm, 0));
    amountInRuleCurrency = dist <= radius ? 0 : (dist - radius) * n(rule.perKmRate, 0);
  } else {
    // "flat", "platform_defined", "zone", "tiered"
    amountInRuleCurrency = n(rule.flatAmount, 0);
  }
  const localAmount = toBookingCurrency(amountInRuleCurrency, ruleCurrency, ccy, rates, `travelFee:${rule.name}`);
  return {
    amount: roundBookingAmount(localAmount, ccy),
    rule,
  };
}

// ── Main engine ──────────────────────────────────────────────────────────────

export async function runRevenueEngine(input: RevenueEngineInput): Promise<RevenueEngineResult> {
  const rules = input._preloaded ?? await loadRevenueRules();
  const taxRules = input._taxRules ?? await loadTaxRules(input.subServiceId, input.countryCode);
  if (!input._taxRules) {
    assertTaxConfiguration(taxRules, {
      countryCode: input.countryCode,
      subServiceId: input.subServiceId,
      requireServiceRule: Boolean(input.subServiceId),
    });
  }

  // P-FINAL: Resolve booking and provider currencies (Rules 1 & 2).
  // All amounts calculated below are in bookingCurrency.
  const bookingCurrency  = input.bookingCurrency  || input.currency || "USD";
  const providerCurrency = input.providerCurrency || bookingCurrency;
  const roundAmount = (value: number) => roundBookingAmount(value, bookingCurrency);

  // 1. Base pricing via legacy kernel (handles membership, promo, surge, tax)
  const normalizedSub = normalizeSubServiceForCurrency(input, bookingCurrency);
  const base: PricingBreakdown = computeFinalPrice({
    ...input,
    subService: normalizedSub,
    currency: bookingCurrency,
    deferTax: true,
  });
  const appliedRules: AppliedRule[] = [];

  const ctx = {
    countryCode:     input.countryCode    ?? null,
    providerType:    input.providerType   ?? null,
    serviceCategory: input.serviceCategory ?? null,
    modality:        input.visitType,
  };

  // 2. Platform fee override from rules engine (replaces hardcoded fee if rule found)
  let enginePlatformFee = base.platformFee;
  const pfRule = selectPlatformFeeRule(rules.platformFeeRules, ctx);
  const usePackage = typeof input.packagePrice === "number" && input.packagePrice > 0;
  if (pfRule) {
    enginePlatformFee = applyFeeRule(pfRule, base.base, bookingCurrency, input.rates);
    if (input.membershipDiscount && !usePackage) {
      const pfDiscPct = Math.min(100, Math.max(0, n(input.membershipDiscount.platformFeeDiscount, 0)));
      if (pfDiscPct > 0) {
        enginePlatformFee = roundAmount(enginePlatformFee * (1 - pfDiscPct / 100));
      }
    }
    console.log(`[revenue-engine] platform fee rule matched: "${pfRule.name}" → ${enginePlatformFee} ${bookingCurrency} (base=${base.base})`);
    appliedRules.push({
      ruleType: "platform_fee",
      ruleName: pfRule.name,
      impact: `Fee overridden to ${enginePlatformFee} ${bookingCurrency}`,
    });
  } else {
    console.log(`[revenue-engine] no platform fee rule matched (${rules.platformFeeRules.length} total rules, ctx scope=${ctx.countryCode ?? "any"}/${ctx.providerType ?? "any"})`);
  }

  // 3. Commission rule
  const commRule = selectCommissionRule(rules.commissionRules, {
    providerId: input.providerId,
    providerType: input.providerType,
    serviceCategory: input.serviceCategory,
    countryCode: input.countryCode,
  });
  // When no commission rule is configured by the admin, commission is 0 —
  // the engine never silently applies a hardcoded default rate.
  const baseCommissionRate = commRule ? n(commRule.commissionPercent, 0) : 0;
  // RX-02: apply membership reduced_commission benefit (subtracts percentage points)
  const membershipReduction = Math.max(0, input.membershipReducedCommissionPercent ?? 0);
  const commissionRate   = Math.max(0, baseCommissionRate - membershipReduction);
  const commFixedLocal = commRule
    ? toBookingCurrency(
        n(commRule.fixedAmount, 0),
        resolveRuleCurrency(commRule as any, bookingCurrency),
        bookingCurrency,
        input.rates,
        `commission:${commRule.name}`,
      )
    : 0;
  const commissionAmount = roundAmount(base.base * (commissionRate / 100) + commFixedLocal);
  if (commRule) {
    appliedRules.push({
      ruleType: "commission",
      ruleName: commRule.name,
      impact: membershipReduction > 0
        ? `${baseCommissionRate}% − ${membershipReduction}% member reduction = ${commissionRate}% → ${commissionAmount} ${bookingCurrency}`
        : `${commissionRate}% commission${commFixedLocal > 0 ? ` + ${roundAmount(commFixedLocal)}` : ""} = ${commissionAmount} ${bookingCurrency}`,
    });
  }

  // 4. Travel fee
  // Provider-defined service homeVisitFee takes precedence over admin rules.
  // Admin travel fee rules use their own configured currency (converted only
  // if different from bookingCurrency).
  const providerHasTravelFee = input.visitType === "home" && base.visitTypeFee > 0;
  const travelResult = resolveTravelFee(
    rules.travelFeeRules,
    input.visitType,
    input.travelDistanceKm,
    ctx,
    bookingCurrency,
    input.rates,
    providerHasTravelFee,
  );
  const engineTravelFee = travelResult.amount;
  if (engineTravelFee > 0) {
    appliedRules.push({
      ruleType: "travel_fee",
      ruleName: travelResult.rule?.name ?? "Travel fee",
      impact: `Travel fee ${engineTravelFee} ${bookingCurrency}`,
    });
  }

  // 5. Payment surcharge/discount
  // Policy: payment discounts reduce the taxable base; surcharges increase the
  // platform taxable bucket. Calculate against the final pre-payment subtotal
  // so quote and booking cannot diverge when travel/platform fees are present.
  const pmRule = selectPaymentMethodRule(
    rules.paymentMethodRules,
    input.paymentMethod,
    input.countryCode,
    bookingCurrency,
  );
  const effectivePreDiscount = roundAmount(
    Math.max(0, base.base - base.membershipDiscount + enginePlatformFee + base.visitTypeFee + base.surge + base.emergencyFee + engineTravelFee),
  );
  let effectiveDiscount = base.discount;
  if (input.discount?.type === "percent") {
    const pct = Math.min(100, Math.max(0, n(input.discount.value, 0)));
    effectiveDiscount = roundAmount(Math.min(effectivePreDiscount, effectivePreDiscount * (pct / 100)));
  } else if (input.discount?.type === "fixed") {
    effectiveDiscount = roundAmount(Math.min(effectivePreDiscount, Math.max(0, n(input.discount.value, 0))));
  }
  const paymentBase = roundAmount(Math.max(0, effectivePreDiscount - effectiveDiscount));
  const paymentParts = paymentAdjustmentParts(pmRule, paymentBase, bookingCurrency, input.rates);
  const paymentSurcharge = roundAmount(paymentParts.surcharge - paymentParts.discount);
  if (pmRule && paymentSurcharge !== 0) {
    appliedRules.push({
      ruleType: "payment_method",
      ruleName: pmRule.label,
      impact: `Surcharge/discount ${paymentSurcharge} ${bookingCurrency}`,
    });
  }

  // 6. Final patient payable (in bookingCurrency)
  // Surcharges are fixed by and paid directly to the service provider, so they
  // belong in the provider's taxable service subtotal — never the platform fee.
  const serviceGrossSubtotal = roundAmount(Math.max(
    0,
    base.base - base.membershipDiscount + base.visitTypeFee + base.surge + base.emergencyFee + engineTravelFee + paymentParts.surcharge,
  ));
  const taxBreakdown = calculateResolvedTax({
    serviceSubtotal: serviceGrossSubtotal,
    platformSubtotal: Math.max(0, enginePlatformFee),
    currency: bookingCurrency,
    discount: effectiveDiscount,
    paymentDiscount: paymentParts.discount,
    // Rates are supplied only by calculateResolvedTax() from canonical rules.
    serviceTaxRatePercent: 0,
    platformTaxRatePercent: 0,
  }, taxRules);
  const taxableSubtotal = roundAmount(Math.max(0, paymentBase + paymentSurcharge));
  const total = roundAmount(taxableSubtotal + taxBreakdown.totalTax);
  const patientPayable = total;

  // 7. Provider economics are independent from the patient total. Service
  // charges, provider surcharges, and service tax belong to the provider;
  // platform fee and platform tax do not.
  const providerGrossEarnings = roundAmount(
    taxBreakdown.serviceTaxableSubtotal + taxBreakdown.serviceTax,
  );
  const providerEarnings = roundAmount(Math.max(0, providerGrossEarnings - commissionAmount));

  // 8. Platform revenue = platform fee + commission (in bookingCurrency)
  const platformRevenue = roundAmount(enginePlatformFee + commissionAmount);

  // 9. Revenue shares
  const revenueShares: RevenueShare[] = rules.revenueShareRules
    .filter(r =>
      (!r.countryCode    || r.countryCode    === input.countryCode) &&
      (!r.providerType   || r.providerType   === input.providerType) &&
      (!r.serviceCategory|| r.serviceCategory=== input.serviceCategory)
    )
    .map(r => {
      const pct = n(r.sharePercent, 0);
      const fixedLocal = toBookingCurrency(
        n(r.fixedAmount, 0),
        resolveRuleCurrency(r as any, bookingCurrency),
        bookingCurrency,
        input.rates,
        `revenueShare:${r.name}`,
      );
      const amount = roundAmount(platformRevenue * (pct / 100) + fixedLocal);
      return {
        participantType: r.participantType,
        label: r.name,
        amount,
        percent: pct,
      };
    });

  // P-FINAL Rule 7: Compute USD equivalent of patientPayable for reporting only.
  // Exchange rates are caller-supplied to avoid an extra DB round-trip.
  let finalTotalUsd = patientPayable;
  if (bookingCurrency !== "USD" && input.rates) {
    const rate = n(input.rates[bookingCurrency], 0);
    if (rate <= 0) {
      throw new Error(`Missing FX rate for ${bookingCurrency}→USD when computing finalTotalUsd`);
    }
    finalTotalUsd = round2(patientPayable / rate);
  }

  // 10. Update the lines array to reflect engine overrides.
  // computeFinalPrice() uses base.platformFee in its lines; the engine may have
  // overridden this via a rule. We must update the line so the stored
  // pricingBreakdown.lines accurately matches the actual amounts charged to the patient.
  let updatedLines = base.lines.map(l => {
    if (/platform\s*fee/i.test(l.label)) {
      return { ...l, amount: roundAmount(enginePlatformFee) };
    }
    if (/^discount\b/i.test(l.label) && effectiveDiscount !== base.discount) {
      return { ...l, amount: -roundAmount(effectiveDiscount) };
    }
    return l;
  });
  if (engineTravelFee > 0) {
    const taxIdx = updatedLines.findIndex(l => /^tax\b/i.test(l.label));
    const travelLine = { label: "Travel fee", amount: engineTravelFee };
    if (taxIdx >= 0) updatedLines.splice(taxIdx, 0, travelLine);
    else updatedLines.push(travelLine);
  }
  updatedLines = replaceTaxLines(updatedLines, taxBreakdown);
  // Inject payment surcharge / method discount line before Tax when non-zero.
  if (paymentSurcharge !== 0) {
    const taxIdx = updatedLines.findIndex(l => /^service tax|^platform tax|^total tax/i.test(l.label));
    const pmLabel = paymentSurcharge > 0 ? "Payment surcharge" : "Payment discount";
    const pmLine = { label: pmLabel, amount: paymentSurcharge };
    if (taxIdx >= 0) {
      updatedLines.splice(taxIdx, 0, pmLine);
    } else {
      updatedLines.push(pmLine);
    }
  }

  return {
    ...base,
    discount: effectiveDiscount,
    serviceGrossSubtotal,
    lines: updatedLines,
    taxableSubtotal,
    tax: taxBreakdown.totalTax,
    total,
     perSession: roundAmount(total / base.sessions),
    taxBreakdown,
    platformFee: roundAmount(enginePlatformFee),
    paymentSurcharge,
    engineTravelFee,
    patientPayable,
    platformRevenue,
    providerGrossEarnings,
    providerEarnings,
    commissionRate,
    commissionAmount,
    revenueShares,
    appliedRules,
    bookingCurrency,
    providerCurrency,
    finalTotalUsd,
    pricingEngineVersion: PRICING_ENGINE_VERSION,
    taxEngineVersion: TAX_ENGINE_VERSION,
    pricingCalculatedAt: new Date().toISOString(),
  };
}

/**
 * Lightweight sync version using pre-loaded rules (no DB access).
 * Used by the revenue simulator for instant feedback.
 */
export function runRevenueEngineSync(
  input: RevenueEngineInput & { _preloaded: RevenueRuleSet }
): RevenueEngineResult {
  const rules = input._preloaded;
  // The synchronous path is used by admin simulation and tests. When callers
  // explicitly provide resolved tax rules, enforce the same distinction as the
  // async quote/booking path: an absent rule is not a valid 0% configuration.
  // Callers that intentionally exercise only the pre-tax pricing kernel omit
  // _taxRules and therefore remain usable without database tax configuration.
  if (input._taxRules) {
    assertTaxConfiguration(input._taxRules, {
      countryCode: input.countryCode,
      subServiceId: input.subServiceId,
      requireServiceRule: Boolean(input.subServiceId),
    });
  }

  // P-FINAL: Resolve currencies (Rules 1 & 2)
  const bookingCurrency  = input.bookingCurrency  || input.currency || "USD";
  const providerCurrency = input.providerCurrency || bookingCurrency;
  const roundAmount = (value: number) => roundBookingAmount(value, bookingCurrency);

  const normalizedSubSy = normalizeSubServiceForCurrency(input, bookingCurrency);
  const base = computeFinalPrice({
    ...input,
    subService: normalizedSubSy,
    currency: bookingCurrency,
    deferTax: true,
  });
  const appliedRules: AppliedRule[] = [];

  const ctx = {
    countryCode:     input.countryCode    ?? null,
    providerType:    input.providerType   ?? null,
    serviceCategory: input.serviceCategory ?? null,
    modality:        input.visitType,
  };

  let enginePlatformFee = base.platformFee;
  const pfRule = selectPlatformFeeRule(rules.platformFeeRules, ctx);
  const usePackageSy = typeof input.packagePrice === "number" && input.packagePrice > 0;
  if (pfRule) {
    enginePlatformFee = applyFeeRule(pfRule, base.base, bookingCurrency, input.rates);
    if (input.membershipDiscount && !usePackageSy) {
      const pfDiscPct = Math.min(100, Math.max(0, n(input.membershipDiscount.platformFeeDiscount, 0)));
      if (pfDiscPct > 0) {
        enginePlatformFee = roundAmount(enginePlatformFee * (1 - pfDiscPct / 100));
      }
    }
    appliedRules.push({ ruleType: "platform_fee", ruleName: pfRule.name, impact: `${enginePlatformFee} ${bookingCurrency}` });
  }

  const commRule = selectCommissionRule(rules.commissionRules, {
    providerId: input.providerId, providerType: input.providerType,
    serviceCategory: input.serviceCategory, countryCode: input.countryCode,
  });
  // No commission rule configured → 0% (never silently apply a hardcoded rate).
  const baseCommissionRateSy = commRule ? n(commRule.commissionPercent, 0) : 0;
  const membershipReductionSy = Math.max(0, input.membershipReducedCommissionPercent ?? 0);
  const commissionRate   = Math.max(0, baseCommissionRateSy - membershipReductionSy);
  const commFixedLocalSy = commRule
    ? toBookingCurrency(
        n(commRule.fixedAmount, 0),
        resolveRuleCurrency(commRule as any, bookingCurrency),
        bookingCurrency,
        input.rates,
        `commission:${commRule.name}`,
      )
    : 0;
  const commissionAmount = roundAmount(base.base * (commissionRate / 100) + commFixedLocalSy);
  if (commRule) appliedRules.push({ ruleType: "commission", ruleName: commRule.name, impact: `${commissionRate}%` });

  const providerHasTravelFee = input.visitType === "home" && base.visitTypeFee > 0;
  const travelResult = resolveTravelFee(
    rules.travelFeeRules,
    input.visitType,
    input.travelDistanceKm,
    ctx,
    bookingCurrency,
    input.rates,
    providerHasTravelFee,
  );
  const engineTravelFee = travelResult.amount;
  if (engineTravelFee > 0) {
    appliedRules.push({
      ruleType: "travel_fee",
      ruleName: travelResult.rule?.name ?? "Travel fee",
      impact: `Travel fee ${engineTravelFee} ${bookingCurrency}`,
    });
  }

  const pmRule = selectPaymentMethodRule(
    rules.paymentMethodRules,
    input.paymentMethod,
    input.countryCode,
    bookingCurrency,
  );
  const effectivePreDiscountSy = roundAmount(
    Math.max(0, base.base - base.membershipDiscount + enginePlatformFee + base.visitTypeFee + base.surge + base.emergencyFee + engineTravelFee),
  );
  let effectiveDiscountSy = base.discount;
  if (input.discount?.type === "percent") {
    const pct = Math.min(100, Math.max(0, n(input.discount.value, 0)));
    effectiveDiscountSy = roundAmount(Math.min(effectivePreDiscountSy, effectivePreDiscountSy * (pct / 100)));
  } else if (input.discount?.type === "fixed") {
    effectiveDiscountSy = roundAmount(Math.min(effectivePreDiscountSy, Math.max(0, n(input.discount.value, 0))));
  }
  const paymentBase = roundAmount(Math.max(0, effectivePreDiscountSy - effectiveDiscountSy));
  const paymentParts = paymentAdjustmentParts(pmRule, paymentBase, bookingCurrency, input.rates);
  const paymentSurcharge = roundAmount(paymentParts.surcharge - paymentParts.discount);

  // Surcharges are fixed by and paid directly to the service provider.
  const serviceGrossSubtotal = roundAmount(Math.max(
    0,
    base.base - base.membershipDiscount + base.visitTypeFee + base.surge + base.emergencyFee + engineTravelFee + paymentParts.surcharge,
  ));
  const taxBreakdown = calculateResolvedTax({
    serviceSubtotal: serviceGrossSubtotal,
    platformSubtotal: Math.max(0, enginePlatformFee),
    currency: bookingCurrency,
    discount: effectiveDiscountSy,
    paymentDiscount: paymentParts.discount,
    // Rates are supplied only by calculateResolvedTax() from canonical rules.
    serviceTaxRatePercent: 0,
    platformTaxRatePercent: 0,
  }, input._taxRules ?? {});
  const taxableSubtotal = roundAmount(Math.max(0, paymentBase + paymentSurcharge));
  const total = roundAmount(taxableSubtotal + taxBreakdown.totalTax);
  const patientPayable  = total;
  const providerGrossEarnings = roundAmount(
    taxBreakdown.serviceTaxableSubtotal + taxBreakdown.serviceTax,
  );
  const providerEarnings = roundAmount(Math.max(0, providerGrossEarnings - commissionAmount));
  const platformRevenue = roundAmount(enginePlatformFee + commissionAmount);

  const revenueShares: RevenueShare[] = rules.revenueShareRules
    .filter(r =>
      (!r.countryCode     || r.countryCode     === input.countryCode) &&
      (!r.providerType    || r.providerType    === input.providerType) &&
      (!r.serviceCategory || r.serviceCategory === input.serviceCategory)
    )
    .map(r => {
      const fixedLocal = toBookingCurrency(
        n(r.fixedAmount, 0),
        resolveRuleCurrency(r as any, bookingCurrency),
        bookingCurrency,
        input.rates,
        `revenueShare:${r.name}`,
      );
      return {
        participantType: r.participantType,
        label: r.name,
        amount: roundAmount(platformRevenue * (n(r.sharePercent, 0) / 100) + fixedLocal),
        percent: n(r.sharePercent, 0),
      };
    });

  // P-FINAL Rule 7: finalTotalUsd for reporting (use caller-supplied rates if available)
  let finalTotalUsd = patientPayable;
  if (bookingCurrency !== "USD" && input.rates) {
    const rate = n(input.rates[bookingCurrency], 0);
    if (rate <= 0) {
      throw new Error(`Missing FX rate for ${bookingCurrency}→USD when computing finalTotalUsd`);
    }
    finalTotalUsd = round2(patientPayable / rate);
  }

  // Update lines to reflect engine overrides (same as async version above).
  let updatedLinesSy = base.lines.map(l => {
    if (/platform\s*fee/i.test(l.label)) {
      return { ...l, amount: roundAmount(enginePlatformFee) };
    }
    if (/^discount\b/i.test(l.label) && effectiveDiscountSy !== base.discount) {
      return { ...l, amount: -roundAmount(effectiveDiscountSy) };
    }
    return l;
  });
  if (engineTravelFee > 0) {
    const taxIdx = updatedLinesSy.findIndex(l => /^tax\b/i.test(l.label));
    const travelLine = { label: "Travel fee", amount: engineTravelFee };
    if (taxIdx >= 0) updatedLinesSy.splice(taxIdx, 0, travelLine);
    else updatedLinesSy.push(travelLine);
  }
  updatedLinesSy = replaceTaxLines(updatedLinesSy, taxBreakdown);
  if (paymentSurcharge !== 0) {
    const taxIdx = updatedLinesSy.findIndex(l => /^service tax|^platform tax|^total tax/i.test(l.label));
    const pmLabel = paymentSurcharge > 0 ? "Payment surcharge" : "Payment discount";
    const pmLine = { label: pmLabel, amount: paymentSurcharge };
    if (taxIdx >= 0) {
      updatedLinesSy.splice(taxIdx, 0, pmLine);
    } else {
      updatedLinesSy.push(pmLine);
    }
  }

  return {
    ...base,
    discount: effectiveDiscountSy,
    serviceGrossSubtotal,
    lines: updatedLinesSy,
    taxableSubtotal,
    tax: taxBreakdown.totalTax,
    total,
     perSession: roundAmount(total / base.sessions),
    taxBreakdown,
    platformFee: roundAmount(enginePlatformFee),
    paymentSurcharge,
    engineTravelFee,
    patientPayable,
    platformRevenue,
    providerGrossEarnings,
    providerEarnings,
    commissionRate,
    commissionAmount,
    revenueShares,
    appliedRules,
    bookingCurrency,
    providerCurrency,
    finalTotalUsd,
    pricingEngineVersion: PRICING_ENGINE_VERSION,
    taxEngineVersion: TAX_ENGINE_VERSION,
    pricingCalculatedAt: new Date().toISOString(),
  };
}
