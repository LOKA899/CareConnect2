/**
 * server/routes/admin/revenue-billing.routes.ts
 *
 * Revenue & Billing Center — admin CRUD APIs for all rule tables plus
 * the Revenue Simulator endpoint.
 */

import type { Express, Request, Response } from "express";
import { z } from "zod";
import { pool } from "../../db";
import { authenticateToken, requireAdmin } from "../../middleware/auth";
import { loadRevenueRules, runRevenueEngineSync, invalidateRevenueRulesCache, type RevenueEngineInput } from "../../lib/revenue-engine";
import {
  calculateTaxBreakdown,
  calculateResolvedTax,
  loadTaxRules,
  type TaxRuleSet,
} from "../../lib/tax-engine";
import { getRates } from "../../services/currency";
import { SUPPORTED_CURRENCY_CODES, nativeCurrencyForCountry } from "@shared/currency";

const mw = [authenticateToken, requireAdmin];
const optCurrency = z.enum(SUPPORTED_CURRENCY_CODES).optional();
const deriveCurrency = (currency?: string | null, countryCode?: string | null): string =>
  currency ? currency.toUpperCase() : nativeCurrencyForCountry(countryCode);

const optStr = (max = 200) => z.string().trim().max(max).nullable().optional();
const optIsoTs = z.string().trim().max(64).refine((v) => !v || !Number.isNaN(Date.parse(v)), "Invalid timestamp").nullable().optional();
const finiteNum = (min = -1_000_000_000, max = 1_000_000_000) => z.coerce.number().finite().min(min).max(max);

const platformFeeRuleCreateSchema = z.object({
  name: z.string().trim().min(1, "name is required").max(160),
  description: optStr(1000),
  enabled: z.boolean().optional().default(true),
  priority: finiteNum(0, 100000).optional().default(100),
  feeType: z.enum(["percent", "fixed", "flat", "hybrid"]).optional().default("percent"),
  percentValue: finiteNum(0, 100).optional().default(0),
  fixedAmount: finiteNum(0, 100000000).optional().default(0),
  minFee: finiteNum(0, 100000000).nullable().optional(),
  maxFee: finiteNum(0, 100000000).nullable().optional(),
  targetScope: z.enum(["global", "country", "provider_type", "category", "modality"]).optional().default("country"),
  countryCode: optStr(10),
  currency: optCurrency,
  providerType: optStr(80),
  serviceCategory: optStr(120),
  modality: optStr(40),
  effectiveFrom: optIsoTs,
  effectiveTo: optIsoTs,
});
const platformFeeRulePatchSchema = platformFeeRuleCreateSchema.partial();

const commissionRuleCreateSchema = z.object({
  name: z.string().trim().min(1, "name is required").max(160),
  description: optStr(1000),
  enabled: z.boolean().optional().default(true),
  priority: finiteNum(0, 100000).optional().default(100),
  commissionType: z.enum(["global", "provider", "provider_specific", "provider_type", "category", "category_specific", "promotional", "tier", "country"]).optional().default("tier"),
  commissionPercent: finiteNum(0, 100).optional().default(10),
  fixedAmount: finiteNum(0, 100000000).optional().default(0),
  providerId: optStr(128),
  providerType: optStr(80),
  serviceCategory: optStr(120),
  tier: optStr(60),
  countryCode: optStr(10),
  currency: optCurrency,
  effectiveFrom: optIsoTs,
  effectiveTo: optIsoTs,
});
const commissionRulePatchSchema = commissionRuleCreateSchema.partial();

const paymentMethodRuleCreateSchema = z.object({
  paymentMethod: z.string().trim().min(1, "paymentMethod is required").max(40),
  label: z.string().trim().min(1, "label is required").max(120),
  enabled: z.boolean().optional().default(true),
  maintenanceMode: z.boolean().optional().default(false),
  surchargeType: z.enum(["none", "percent", "fixed", "flat"]).optional().default("none"),
  surchargeValue: finiteNum(0, 100000000).optional().default(0),
  discountType: z.enum(["none", "percent", "fixed", "flat"]).optional().default("none"),
  discountValue: finiteNum(0, 100000000).optional().default(0),
  allowedCountries: z.array(z.string().trim().max(10)).max(50).nullable().optional(),
  allowedCurrencies: z.array(z.string().trim().max(10)).max(50).nullable().optional(),
  currency: optCurrency,
  priority: finiteNum(0, 100000).optional().default(100),
  notes: optStr(1000),
});
const paymentMethodRulePatchSchema = paymentMethodRuleCreateSchema.omit({ paymentMethod: true }).partial();

const travelFeeRuleCreateSchema = z.object({
  name: z.string().trim().min(1, "name is required").max(160),
  description: optStr(1000),
  enabled: z.boolean().optional().default(true),
  priority: finiteNum(0, 100000).optional().default(100),
  feeType: z.enum([
    "flat",
    "distance",
    "radius",
    "per_km",
    "tiered",
    "zone",
    "provider_defined",
    "platform_defined",
  ]).optional().default("flat"),
  flatAmount: finiteNum(0, 100000000).optional().default(0),
  perKmRate: finiteNum(0, 100000000).optional().default(0),
  minDistanceKm: finiteNum(0, 10000).nullable().optional(),
  maxDistanceKm: finiteNum(0, 10000).nullable().optional(),
  radiusKm: finiteNum(0, 10000).nullable().optional(),
  zoneDefinition: z.record(z.unknown()).nullable().optional(),
  countryCode: optStr(10),
  currency: optCurrency,
  providerType: optStr(80),
  effectiveFrom: optIsoTs,
  effectiveTo: optIsoTs,
});
const travelFeeRulePatchSchema = travelFeeRuleCreateSchema.partial();

const payoutConfigCreateSchema = z.object({
  name: z.string().trim().min(1, "name is required").max(160),
  description: optStr(1000),
  enabled: z.boolean().optional().default(true),
  schedule: z.enum(["instant", "daily", "weekly", "biweekly", "monthly", "manual"]).optional().default("weekly"),
  reservePercent: finiteNum(0, 100).optional().default(0),
  holdbackPercent: finiteNum(0, 100).optional().default(0),
  refundProtectionPercent: finiteNum(0, 100).optional().default(5),
  minPayoutAmount: finiteNum(0, 100000000).optional().default(10),
  maxPayoutAmount: finiteNum(0, 100000000).nullable().optional(),
  countryCode: optStr(10),
  currency: optCurrency,
  providerType: optStr(80),
});
const payoutConfigPatchSchema = payoutConfigCreateSchema.partial();

const shareRuleCreateSchema = z.object({
  name: z.string().trim().min(1, "name is required").max(160),
  description: optStr(1000),
  enabled: z.boolean().optional().default(true),
  priority: finiteNum(0, 100000).optional().default(100),
  participantType: z.enum(["platform", "provider", "clinic", "franchise", "referrer", "referral_partner", "partner"]).optional().default("platform"),
  sharePercent: finiteNum(0, 100).optional().default(0),
  fixedAmount: finiteNum(0, 100000000).optional().default(0),
  countryCode: optStr(10),
  currency: optCurrency,
  providerType: optStr(80),
  serviceCategory: optStr(120),
  effectiveFrom: optIsoTs,
  effectiveTo: optIsoTs,
});
const shareRulePatchSchema = shareRuleCreateSchema.partial();

const walletRuleCreateSchema = z.object({
  creditType: z.string().trim().min(1, "creditType is required").max(60),
  label: z.string().trim().min(1, "label is required").max(160),
  enabled: z.boolean().optional().default(true),
  maxBalanceUsd: finiteNum(0, 100000000).nullable().optional(),
  expiryDays: z.coerce.number().int().min(1).max(36500).nullable().optional(),
  canCombineWithPromo: z.boolean().optional().default(true),
  canCombineWithMembership: z.boolean().optional().default(true),
  minTransactionAmount: finiteNum(0, 100000000).optional().default(0),
  countryCode: optStr(10),
  currency: optCurrency,
  notes: optStr(1000),
});
const walletRulePatchSchema = walletRuleCreateSchema.omit({ creditType: true }).partial();

const serviceTaxRuleCreateSchema = z.object({
  subServiceId: z.string().trim().min(1).max(128),
  countryCode: z.string().trim().regex(/^[A-Za-z]{2}$/, "countryCode must be a 2-letter code"),
  taxRate: finiteNum(0, 100).optional().default(0),
  effectiveFrom: optIsoTs,
  effectiveTo: optIsoTs,
  isActive: z.boolean().optional().default(true),
});
const serviceTaxRulePatchSchema = serviceTaxRuleCreateSchema.omit({ subServiceId: true }).partial();

const platformTaxRuleCreateSchema = z.object({
  country: optStr(10),
  countryCode: optStr(10),
  taxName: z.string().trim().min(1).max(80).optional().default("VAT"),
  taxRate: finiteNum(0, 100).optional().default(0),
  effectiveFrom: optIsoTs,
  effectiveTo: optIsoTs,
  isActive: z.boolean().optional().default(true),
  year: z.coerce.number().int().min(2000).max(2100).nullable().optional(),
});
const platformTaxRulePatchSchema = platformTaxRuleCreateSchema.partial();

const taxPreviewSchema = z.object({
  serviceSubtotal: finiteNum(0, 100000000).optional().default(0),
  platformSubtotal: finiteNum(0, 100000000).optional().default(0),
  discount: finiteNum(0, 100000000).optional().default(0),
  serviceTaxRatePercent: finiteNum(0, 100).optional().default(0),
  platformTaxRatePercent: finiteNum(0, 100).optional().default(0),
});

const revenueSimulateSchema = z.object({
  basePrice: finiteNum(0, 100000000).optional().default(100),
  visitType: z.enum(["online", "home", "clinic"]).optional().default("clinic"),
  sessions: z.coerce.number().int().min(1).max(100).optional().default(1),
  paymentMethod: z.string().trim().max(40).optional().default("cash"),
  countryCode: optStr(10),
  subServiceId: optStr(80),
  providerType: optStr(80),
  serviceCategory: optStr(120),
  travelDistanceKm: finiteNum(0, 10000).nullable().optional(),
  promoDiscountType: z.enum(["percent", "percentage", "fixed", "flat"]).nullable().optional(),
  promoDiscountValue: finiteNum(0, 100000000).nullable().optional(),
  promoCode: optStr(64),
  membershipServiceDiscountPct: finiteNum(0, 100).optional().default(0),
  membershipPlatformFeeDiscountPct: finiteNum(0, 100).optional().default(0),
  membershipReducedCommissionPct: finiteNum(0, 100).optional().default(0),
  isEmergency: z.boolean().optional().default(false),
  surgeMultiplier: finiteNum(0.1, 20).optional().default(1),
  bookingCurrency: z.string().trim().min(3).max(8).optional().default("USD"),
  rates: z.record(z.coerce.number().finite().positive()).nullable().optional(),
  homeVisitFee: finiteNum(0, 100000000).optional().default(0),
  clinicFee: finiteNum(0, 100000000).optional().default(0),
  telemedicineFee: finiteNum(0, 100000000).optional().default(0),
  emergencyFee: finiteNum(0, 100000000).optional().default(0),
  platformFeeOverride: finiteNum(0, 100000000).nullable().optional(),
});

/**
 * Convert a snake_case DB row to camelCase so the frontend can read
 * fields like `feeType`, `percentValue`, `targetScope` etc.
 * All admin GET endpoints use pool.query which returns snake_case —
 * without this helper the edit forms silently reset to wrong defaults.
 */
function camelize(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    const camel = k.replace(/_([a-z])/g, (_: string, c: string) => c.toUpperCase());
    out[camel] = v;
  }
  return out;
}

export function registerRevenueBillingRoutes(app: Express): void {

  // ══════════════════════════════════════════════════════════════════════════
  // PLATFORM FEE RULES
  // ══════════════════════════════════════════════════════════════════════════

  app.get("/api/admin/revenue/platform-fee-rules", ...mw, async (_req: Request, res: Response) => {
    try {
      const { rows } = await pool.query(
        `SELECT * FROM platform_fee_rules ORDER BY priority ASC, created_at DESC`
      );
      res.json(rows.map(camelize));
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.post("/api/admin/revenue/platform-fee-rules", ...mw, async (req: Request, res: Response) => {
    try {
      const parsed = platformFeeRuleCreateSchema.safeParse(req.body || {});
      if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0]?.message || "Invalid fee rule" });
      const {
        name, description, enabled, priority,
        feeType, percentValue, fixedAmount,
        minFee, maxFee, targetScope,
        countryCode, currency, providerType, serviceCategory, modality,
        effectiveFrom, effectiveTo,
      } = parsed.data;
      const resolvedCurrency = deriveCurrency(currency, countryCode);
      const { rows } = await pool.query(
        `INSERT INTO platform_fee_rules
           (name, description, enabled, priority, fee_type, percent_value, fixed_amount,
            min_fee, max_fee, target_scope, country_code, currency, provider_type, service_category,
            modality, effective_from, effective_to, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,NOW(),NOW())
         RETURNING *`,
        [name, description ?? null, enabled, priority, feeType, percentValue, fixedAmount,
         (minFee != null && minFee > 0) ? minFee : null,
         (maxFee != null && maxFee > 0) ? maxFee : null,
         targetScope,
         countryCode ?? null, resolvedCurrency, providerType ?? null, serviceCategory ?? null, modality ?? null,
         effectiveFrom ?? null, effectiveTo ?? null]
      );
      invalidateRevenueRulesCache();
      res.status(201).json(camelize(rows[0]));
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.patch("/api/admin/revenue/platform-fee-rules/:id", ...mw, async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const parsed = platformFeeRulePatchSchema.safeParse(req.body || {});
      if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0]?.message || "Invalid fee rule update" });
      const fields = parsed.data as Record<string, unknown>;
      const colMap: Record<string, string> = {
        name: "name", description: "description", enabled: "enabled", priority: "priority",
        feeType: "fee_type", percentValue: "percent_value", fixedAmount: "fixed_amount",
        minFee: "min_fee", maxFee: "max_fee", targetScope: "target_scope",
        countryCode: "country_code", currency: "currency", providerType: "provider_type",
        serviceCategory: "service_category", modality: "modality",
        effectiveFrom: "effective_from", effectiveTo: "effective_to",
      };
      const setClauses: string[] = []; const values: unknown[] = []; let idx = 1;
      for (const [key, col] of Object.entries(colMap)) {
        if (key in fields && fields[key] !== undefined) {
          let val = fields[key];
          if ((key === "minFee" || key === "maxFee") && (val == null || Number(val) <= 0)) val = null;
          setClauses.push(`${col} = $${idx++}`);
          values.push(val);
        }
      }
      if (!setClauses.length) return res.status(400).json({ error: "No editable fields supplied" });
      setClauses.push(`updated_at = NOW()`); values.push(id);
      const { rows } = await pool.query(
        `UPDATE platform_fee_rules SET ${setClauses.join(", ")} WHERE id = $${idx} RETURNING *`, values
      );
      if (!rows.length) return res.status(404).json({ error: "Not found" });
      invalidateRevenueRulesCache();
      res.json(rows[0]);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.delete("/api/admin/revenue/platform-fee-rules/:id", ...mw, async (req: Request, res: Response) => {
    try {
      await pool.query(`DELETE FROM platform_fee_rules WHERE id = $1`, [req.params.id]);
      invalidateRevenueRulesCache();
      res.json({ ok: true });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ══════════════════════════════════════════════════════════════════════════
  // COMMISSION RULES
  // ══════════════════════════════════════════════════════════════════════════

  app.get("/api/admin/revenue/commission-rules", ...mw, async (_req: Request, res: Response) => {
    try {
      const { rows } = await pool.query(
        `SELECT * FROM commission_rules ORDER BY priority ASC, created_at DESC`
      );
      res.json(rows.map(camelize));
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.post("/api/admin/revenue/commission-rules", ...mw, async (req: Request, res: Response) => {
    try {
      const parsed = commissionRuleCreateSchema.safeParse(req.body || {});
      if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0]?.message || "Invalid commission rule" });
      const {
        name, description, enabled, priority,
        commissionType, commissionPercent, fixedAmount,
        providerId, providerType, serviceCategory, tier, countryCode, currency,
        effectiveFrom, effectiveTo,
      } = parsed.data;
      const resolvedCurrency = deriveCurrency(currency, countryCode);
      const { rows } = await pool.query(
        `INSERT INTO commission_rules
           (name, description, enabled, priority, commission_type, commission_percent,
            fixed_amount, provider_id, provider_type, service_category, tier,
            country_code, currency, effective_from, effective_to, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,NOW(),NOW())
         RETURNING *`,
        [name, description ?? null, enabled, priority, commissionType, commissionPercent,
         fixedAmount, providerId ?? null, providerType ?? null, serviceCategory ?? null,
         tier ?? null, countryCode ?? null, resolvedCurrency, effectiveFrom ?? null, effectiveTo ?? null]
      );
      invalidateRevenueRulesCache();
      res.status(201).json(camelize(rows[0]));
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.patch("/api/admin/revenue/commission-rules/:id", ...mw, async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const parsed = commissionRulePatchSchema.safeParse(req.body || {});
      if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0]?.message || "Invalid commission rule update" });
      const fields = parsed.data as Record<string, unknown>;
      const colMap: Record<string, string> = {
        name: "name", description: "description", enabled: "enabled", priority: "priority",
        commissionType: "commission_type", commissionPercent: "commission_percent",
        fixedAmount: "fixed_amount", providerId: "provider_id", providerType: "provider_type",
        serviceCategory: "service_category", tier: "tier", countryCode: "country_code",
        currency: "currency", effectiveFrom: "effective_from", effectiveTo: "effective_to",
      };
      const setClauses: string[] = []; const values: unknown[] = []; let idx = 1;
      for (const [key, col] of Object.entries(colMap)) {
        if (key in fields && fields[key] !== undefined) { setClauses.push(`${col} = $${idx++}`); values.push(fields[key]); }
      }
      if (!setClauses.length) return res.status(400).json({ error: "No editable fields supplied" });
      setClauses.push(`updated_at = NOW()`); values.push(id);
      const { rows } = await pool.query(
        `UPDATE commission_rules SET ${setClauses.join(", ")} WHERE id = $${idx} RETURNING *`, values
      );
      if (!rows.length) return res.status(404).json({ error: "Not found" });
      invalidateRevenueRulesCache();
      res.json(rows[0]);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.delete("/api/admin/revenue/commission-rules/:id", ...mw, async (req: Request, res: Response) => {
    try {
      await pool.query(`DELETE FROM commission_rules WHERE id = $1`, [req.params.id]);
      invalidateRevenueRulesCache();
      res.json({ ok: true });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ══════════════════════════════════════════════════════════════════════════
  // PAYMENT METHOD RULES
  // ══════════════════════════════════════════════════════════════════════════

  app.get("/api/admin/revenue/payment-method-rules", ...mw, async (_req: Request, res: Response) => {
    try {
      const { rows } = await pool.query(`SELECT * FROM payment_method_rules ORDER BY priority ASC`);
      res.json(rows.map(camelize));
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.post("/api/admin/revenue/payment-method-rules", ...mw, async (req: Request, res: Response) => {
    try {
      const parsed = paymentMethodRuleCreateSchema.safeParse(req.body || {});
      if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0]?.message || "Invalid payment method rule" });
      const {
        paymentMethod, label, enabled, maintenanceMode,
        surchargeType, surchargeValue,
        discountType, discountValue,
        allowedCountries, allowedCurrencies, currency, priority, notes,
      } = parsed.data;
      const resolvedCurrency = currency
        ? currency.toUpperCase()
        : (allowedCurrencies?.[0] ? String(allowedCurrencies[0]).toUpperCase() : nativeCurrencyForCountry(allowedCountries?.[0]));
      const { rows } = await pool.query(
        `INSERT INTO payment_method_rules
           (payment_method, label, enabled, maintenance_mode,
            surcharge_type, surcharge_value, discount_type, discount_value,
            allowed_countries, allowed_currencies, currency, priority, notes, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,NOW(),NOW())
         ON CONFLICT (payment_method) DO UPDATE SET
           label=EXCLUDED.label, enabled=EXCLUDED.enabled,
           maintenance_mode=EXCLUDED.maintenance_mode,
           surcharge_type=EXCLUDED.surcharge_type, surcharge_value=EXCLUDED.surcharge_value,
           discount_type=EXCLUDED.discount_type, discount_value=EXCLUDED.discount_value,
           allowed_countries=EXCLUDED.allowed_countries, allowed_currencies=EXCLUDED.allowed_currencies,
           currency=EXCLUDED.currency, priority=EXCLUDED.priority, notes=EXCLUDED.notes, updated_at=NOW()
         RETURNING *`,
        [paymentMethod, label, enabled, maintenanceMode,
         surchargeType, surchargeValue, discountType, discountValue,
         allowedCountries ?? null, allowedCurrencies ?? null, resolvedCurrency, priority, notes ?? null]
      );
      invalidateRevenueRulesCache();
      res.status(201).json(camelize(rows[0]));
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.patch("/api/admin/revenue/payment-method-rules/:id", ...mw, async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const parsed = paymentMethodRulePatchSchema.safeParse(req.body || {});
      if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0]?.message || "Invalid payment method rule update" });
      const fields = parsed.data as Record<string, unknown>;
      const colMap: Record<string, string> = {
        label: "label", enabled: "enabled", maintenanceMode: "maintenance_mode",
        surchargeType: "surcharge_type", surchargeValue: "surcharge_value",
        discountType: "discount_type", discountValue: "discount_value",
        allowedCountries: "allowed_countries", allowedCurrencies: "allowed_currencies",
        currency: "currency", priority: "priority", notes: "notes",
      };
      const setClauses: string[] = []; const values: unknown[] = []; let idx = 1;
      for (const [key, col] of Object.entries(colMap)) {
        if (key in fields && fields[key] !== undefined) { setClauses.push(`${col} = $${idx++}`); values.push(fields[key]); }
      }
      if (!setClauses.length) return res.status(400).json({ error: "No editable fields supplied" });
      setClauses.push(`updated_at = NOW()`); values.push(id);
      const { rows } = await pool.query(
        `UPDATE payment_method_rules SET ${setClauses.join(", ")} WHERE id = $${idx} RETURNING *`, values
      );
      if (!rows.length) return res.status(404).json({ error: "Not found" });
      invalidateRevenueRulesCache();
      res.json(rows[0]);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.delete("/api/admin/revenue/payment-method-rules/:id", ...mw, async (req: Request, res: Response) => {
    try {
      await pool.query(`DELETE FROM payment_method_rules WHERE id = $1`, [req.params.id]);
      invalidateRevenueRulesCache();
      res.json({ ok: true });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ══════════════════════════════════════════════════════════════════════════
  // TRAVEL FEE RULES
  // ══════════════════════════════════════════════════════════════════════════

  app.get("/api/admin/revenue/travel-fee-rules", ...mw, async (_req: Request, res: Response) => {
    try {
      const { rows } = await pool.query(
        `SELECT * FROM travel_fee_rules ORDER BY priority ASC, created_at DESC`
      );
      res.json(rows.map(camelize));
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.post("/api/admin/revenue/travel-fee-rules", ...mw, async (req: Request, res: Response) => {
    try {
      const parsed = travelFeeRuleCreateSchema.safeParse(req.body || {});
      if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0]?.message || "Invalid travel fee rule" });
      const {
        name, description, enabled, priority,
        feeType, flatAmount, perKmRate,
        minDistanceKm, maxDistanceKm, radiusKm, zoneDefinition,
        countryCode, currency, providerType, effectiveFrom, effectiveTo,
      } = parsed.data;
      const resolvedCurrency = deriveCurrency(currency, countryCode);
      const { rows } = await pool.query(
        `INSERT INTO travel_fee_rules
           (name, description, enabled, priority, fee_type, flat_amount, per_km_rate,
            min_distance_km, max_distance_km, radius_km, zone_definition,
            country_code, currency, provider_type, effective_from, effective_to, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,NOW(),NOW())
         RETURNING *`,
        [name, description ?? null, enabled, priority, feeType, flatAmount, perKmRate,
         minDistanceKm ?? null, maxDistanceKm ?? null, radiusKm ?? null,
         zoneDefinition ? JSON.stringify(zoneDefinition) : null,
         countryCode ?? null, resolvedCurrency, providerType ?? null,
         effectiveFrom ?? null, effectiveTo ?? null]
      );
      invalidateRevenueRulesCache();
      res.status(201).json(camelize(rows[0]));
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.patch("/api/admin/revenue/travel-fee-rules/:id", ...mw, async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const parsed = travelFeeRulePatchSchema.safeParse(req.body || {});
      if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0]?.message || "Invalid travel fee rule update" });
      const fields = parsed.data as Record<string, unknown>;
      const colMap: Record<string, string> = {
        name: "name", description: "description", enabled: "enabled", priority: "priority",
        feeType: "fee_type", flatAmount: "flat_amount", perKmRate: "per_km_rate",
        minDistanceKm: "min_distance_km", maxDistanceKm: "max_distance_km", radiusKm: "radius_km",
        zoneDefinition: "zone_definition",
        countryCode: "country_code", currency: "currency", providerType: "provider_type",
        effectiveFrom: "effective_from", effectiveTo: "effective_to",
      };
      const setClauses: string[] = []; const values: unknown[] = []; let idx = 1;
      for (const [key, col] of Object.entries(colMap)) {
        if (key in fields && fields[key] !== undefined) {
          setClauses.push(`${col} = $${idx++}`);
          values.push(key === "zoneDefinition" && fields[key] !== null ? JSON.stringify(fields[key]) : fields[key]);
        }
      }
      if (!setClauses.length) return res.status(400).json({ error: "No editable fields supplied" });
      setClauses.push(`updated_at = NOW()`); values.push(id);
      const { rows } = await pool.query(
        `UPDATE travel_fee_rules SET ${setClauses.join(", ")} WHERE id = $${idx} RETURNING *`, values
      );
      if (!rows.length) return res.status(404).json({ error: "Not found" });
      invalidateRevenueRulesCache();
      res.json(rows[0]);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.delete("/api/admin/revenue/travel-fee-rules/:id", ...mw, async (req: Request, res: Response) => {
    try {
      await pool.query(`DELETE FROM travel_fee_rules WHERE id = $1`, [req.params.id]);
      invalidateRevenueRulesCache();
      res.json({ ok: true });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ══════════════════════════════════════════════════════════════════════════
  // PAYOUT CONFIG
  // ══════════════════════════════════════════════════════════════════════════

  app.get("/api/admin/revenue/payout-config", ...mw, async (_req: Request, res: Response) => {
    try {
      const { rows } = await pool.query(`SELECT * FROM payout_config ORDER BY created_at DESC`);
      res.json(rows.map(camelize));
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.post("/api/admin/revenue/payout-config", ...mw, async (req: Request, res: Response) => {
    try {
      const parsed = payoutConfigCreateSchema.safeParse(req.body || {});
      if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0]?.message || "Invalid payout config" });
      const {
        name, description, enabled, schedule,
        reservePercent, holdbackPercent, refundProtectionPercent,
        minPayoutAmount, maxPayoutAmount, countryCode, currency, providerType,
      } = parsed.data;
      const resolvedCurrency = deriveCurrency(currency, countryCode);
      const { rows } = await pool.query(
        `INSERT INTO payout_config
           (name, description, enabled, schedule, reserve_percent, holdback_percent,
            refund_protection_percent, min_payout_amount, max_payout_amount,
            country_code, currency, provider_type, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,NOW(),NOW())
         RETURNING *`,
        [name, description ?? null, enabled, schedule, reservePercent, holdbackPercent,
         refundProtectionPercent, minPayoutAmount, maxPayoutAmount ?? null,
         countryCode ?? null, resolvedCurrency, providerType ?? null]
      );
      res.status(201).json(camelize(rows[0]));
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.patch("/api/admin/revenue/payout-config/:id", ...mw, async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const parsed = payoutConfigPatchSchema.safeParse(req.body || {});
      if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0]?.message || "Invalid payout config update" });
      const fields = parsed.data as Record<string, unknown>;
      const colMap: Record<string, string> = {
        name: "name", description: "description", enabled: "enabled", schedule: "schedule",
        reservePercent: "reserve_percent", holdbackPercent: "holdback_percent",
        refundProtectionPercent: "refund_protection_percent",
        minPayoutAmount: "min_payout_amount", maxPayoutAmount: "max_payout_amount",
        countryCode: "country_code", currency: "currency", providerType: "provider_type",
      };
      const setClauses: string[] = []; const values: unknown[] = []; let idx = 1;
      for (const [key, col] of Object.entries(colMap)) {
        if (key in fields && fields[key] !== undefined) { setClauses.push(`${col} = $${idx++}`); values.push(fields[key]); }
      }
      if (!setClauses.length) return res.status(400).json({ error: "No editable fields supplied" });
      setClauses.push(`updated_at = NOW()`); values.push(id);
      const { rows } = await pool.query(
        `UPDATE payout_config SET ${setClauses.join(", ")} WHERE id = $${idx} RETURNING *`, values
      );
      if (!rows.length) return res.status(404).json({ error: "Not found" });
      res.json(rows[0]);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.delete("/api/admin/revenue/payout-config/:id", ...mw, async (req: Request, res: Response) => {
    try {
      await pool.query(`DELETE FROM payout_config WHERE id = $1`, [req.params.id]);
      res.json({ ok: true });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ══════════════════════════════════════════════════════════════════════════
  // REVENUE SHARE RULES
  // ══════════════════════════════════════════════════════════════════════════

  app.get("/api/admin/revenue/share-rules", ...mw, async (_req: Request, res: Response) => {
    try {
      const { rows } = await pool.query(
        `SELECT * FROM revenue_share_rules ORDER BY priority ASC, created_at DESC`
      );
      res.json(rows.map(camelize));
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.post("/api/admin/revenue/share-rules", ...mw, async (req: Request, res: Response) => {
    try {
      const parsed = shareRuleCreateSchema.safeParse(req.body || {});
      if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0]?.message || "Invalid share rule" });
      const {
        name, description, enabled, priority,
        participantType, sharePercent, fixedAmount,
        countryCode, currency, providerType, serviceCategory, effectiveFrom, effectiveTo,
      } = parsed.data;
      const resolvedCurrency = deriveCurrency(currency, countryCode);
      const { rows } = await pool.query(
        `INSERT INTO revenue_share_rules
           (name, description, enabled, priority, participant_type, share_percent, fixed_amount,
            country_code, currency, provider_type, service_category, effective_from, effective_to,
            created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,NOW(),NOW())
         RETURNING *`,
        [name, description ?? null, enabled, priority, participantType, sharePercent, fixedAmount,
         countryCode ?? null, resolvedCurrency, providerType ?? null, serviceCategory ?? null,
         effectiveFrom ?? null, effectiveTo ?? null]
      );
      invalidateRevenueRulesCache();
      res.status(201).json(camelize(rows[0]));
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.patch("/api/admin/revenue/share-rules/:id", ...mw, async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const parsed = shareRulePatchSchema.safeParse(req.body || {});
      if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0]?.message || "Invalid share rule update" });
      const fields = parsed.data as Record<string, unknown>;
      const colMap: Record<string, string> = {
        name: "name", description: "description", enabled: "enabled", priority: "priority",
        participantType: "participant_type", sharePercent: "share_percent",
        fixedAmount: "fixed_amount", countryCode: "country_code", currency: "currency",
        providerType: "provider_type", serviceCategory: "service_category",
        effectiveFrom: "effective_from", effectiveTo: "effective_to",
      };
      const setClauses: string[] = []; const values: unknown[] = []; let idx = 1;
      for (const [key, col] of Object.entries(colMap)) {
        if (key in fields && fields[key] !== undefined) { setClauses.push(`${col} = $${idx++}`); values.push(fields[key]); }
      }
      if (!setClauses.length) return res.status(400).json({ error: "No editable fields supplied" });
      setClauses.push(`updated_at = NOW()`); values.push(id);
      const { rows } = await pool.query(
        `UPDATE revenue_share_rules SET ${setClauses.join(", ")} WHERE id = $${idx} RETURNING *`, values
      );
      if (!rows.length) return res.status(404).json({ error: "Not found" });
      invalidateRevenueRulesCache();
      res.json(rows[0]);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.delete("/api/admin/revenue/share-rules/:id", ...mw, async (req: Request, res: Response) => {
    try {
      await pool.query(`DELETE FROM revenue_share_rules WHERE id = $1`, [req.params.id]);
      invalidateRevenueRulesCache();
      res.json({ ok: true });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ══════════════════════════════════════════════════════════════════════════
  // WALLET RULES
  // ══════════════════════════════════════════════════════════════════════════

  app.get("/api/admin/revenue/wallet-rules", ...mw, async (_req: Request, res: Response) => {
    try {
      const { rows } = await pool.query(`SELECT * FROM wallet_rules ORDER BY credit_type ASC`);
      res.json(rows.map(camelize));
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.post("/api/admin/revenue/wallet-rules", ...mw, async (req: Request, res: Response) => {
    try {
      const parsed = walletRuleCreateSchema.safeParse(req.body || {});
      if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0]?.message || "Invalid wallet rule" });
      const {
        creditType, label, enabled, maxBalanceUsd, expiryDays,
        canCombineWithPromo, canCombineWithMembership,
        minTransactionAmount, countryCode, currency, notes,
      } = parsed.data;
      const resolvedCurrency = deriveCurrency(currency, countryCode);
      const { rows } = await pool.query(
        `INSERT INTO wallet_rules
           (credit_type, label, enabled, max_balance_usd, expiry_days,
            can_combine_with_promo, can_combine_with_membership,
            min_transaction_amount, country_code, currency, notes, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NOW(),NOW())
         ON CONFLICT (credit_type) DO UPDATE SET
           label=EXCLUDED.label, enabled=EXCLUDED.enabled,
           max_balance_usd=EXCLUDED.max_balance_usd, expiry_days=EXCLUDED.expiry_days,
           can_combine_with_promo=EXCLUDED.can_combine_with_promo,
           can_combine_with_membership=EXCLUDED.can_combine_with_membership,
           min_transaction_amount=EXCLUDED.min_transaction_amount,
           country_code=EXCLUDED.country_code, currency=EXCLUDED.currency, notes=EXCLUDED.notes, updated_at=NOW()
         RETURNING *`,
        [creditType, label, enabled, maxBalanceUsd ?? null, expiryDays ?? null,
         canCombineWithPromo, canCombineWithMembership, minTransactionAmount,
         countryCode ?? null, resolvedCurrency, notes ?? null]
      );
      res.status(201).json(camelize(rows[0]));
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.patch("/api/admin/revenue/wallet-rules/:id", ...mw, async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const parsed = walletRulePatchSchema.safeParse(req.body || {});
      if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0]?.message || "Invalid wallet rule update" });
      const fields = parsed.data as Record<string, unknown>;
      const colMap: Record<string, string> = {
        label: "label", enabled: "enabled", maxBalanceUsd: "max_balance_usd",
        expiryDays: "expiry_days", canCombineWithPromo: "can_combine_with_promo",
        canCombineWithMembership: "can_combine_with_membership",
        minTransactionAmount: "min_transaction_amount",
        countryCode: "country_code", currency: "currency", notes: "notes",
      };
      const setClauses: string[] = []; const values: unknown[] = []; let idx = 1;
      for (const [key, col] of Object.entries(colMap)) {
        if (key in fields && fields[key] !== undefined) { setClauses.push(`${col} = $${idx++}`); values.push(fields[key]); }
      }
      if (!setClauses.length) return res.status(400).json({ error: "No editable fields supplied" });
      setClauses.push(`updated_at = NOW()`); values.push(id);
      const { rows } = await pool.query(
        `UPDATE wallet_rules SET ${setClauses.join(", ")} WHERE id = $${idx} RETURNING *`, values
      );
      if (!rows.length) return res.status(404).json({ error: "Not found" });
      res.json(rows[0]);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.delete("/api/admin/revenue/wallet-rules/:id", ...mw, async (req: Request, res: Response) => {
    try {
      await pool.query(`DELETE FROM wallet_rules WHERE id = $1`, [req.params.id]);
      res.json({ ok: true });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ══════════════════════════════════════════════════════════════════════════
  // REVENUE SIMULATOR
  // ══════════════════════════════════════════════════════════════════════════

  // Live summary of all rules (for the simulator sidebar — always fresh from DB)
  app.get("/api/admin/revenue/rules-summary", ...mw, async (_req: Request, res: Response) => {
    try {
      const [cr, pfr, pmr, tfr, rsr] = await Promise.all([
        pool.query(
          `SELECT id, name, commission_type, commission_percent, fixed_amount,
                  provider_type, service_category, country_code, currency, tier, priority, enabled
           FROM commission_rules ORDER BY priority ASC, created_at DESC`
        ),
        pool.query(
          `SELECT id, name, fee_type, percent_value, fixed_amount, min_fee, max_fee, target_scope,
                  country_code, currency, provider_type, service_category, modality, priority, enabled
           FROM platform_fee_rules ORDER BY priority ASC, created_at DESC`
        ),
        pool.query(
          `SELECT id, payment_method, label, enabled, surcharge_type, surcharge_value,
                  discount_type, discount_value, currency, allowed_countries, allowed_currencies, maintenance_mode, priority
           FROM payment_method_rules ORDER BY priority ASC`
        ),
        pool.query(
          `SELECT id, name, fee_type, flat_amount, per_km_rate, min_distance_km, max_distance_km,
                  radius_km, country_code, currency, provider_type, priority, enabled
           FROM travel_fee_rules ORDER BY priority ASC`
        ),
        pool.query(
          `SELECT id, name, participant_type, share_percent, fixed_amount, country_code, currency, priority, enabled
           FROM revenue_share_rules ORDER BY priority ASC`
        ),
      ]);
      res.json({
        commissionRules:    cr.rows.map(camelize),
        platformFeeRules:   pfr.rows.map(camelize),
        paymentMethodRules: pmr.rows.map(camelize),
        travelFeeRules:     tfr.rows.map(camelize),
        revenueShareRules:  rsr.rows.map(camelize),
      });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ══════════════════════════════════════════════════════════════════════════
  // PHASE 3.1 — CANONICAL TAX RULE MANAGEMENT
  // ══════════════════════════════════════════════════════════════════════════
  app.get("/api/admin/tax-rules", ...mw, async (req: Request, res: Response) => {
    try {
      const params: unknown[] = [];
      const conditions: string[] = [];
      if (req.query.subServiceId) {
        params.push(String(req.query.subServiceId));
        conditions.push(`r.sub_service_id = $${params.length}`);
      }
      if (req.query.countryCode) {
        params.push(String(req.query.countryCode).toUpperCase());
        conditions.push(`r.country_code = $${params.length}`);
      }
      const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
      const [serviceRules, platformRules] = await Promise.all([
        pool.query(
          `SELECT r.*, s.name AS sub_service_name
           FROM sub_service_tax_rules r
           JOIN sub_services s ON s.id = r.sub_service_id
           ${where}
           ORDER BY r.country_code, s.name, r.effective_from DESC`,
          params,
        ),
        pool.query(
          `SELECT * FROM tax_settings
           ORDER BY country, effective_from DESC NULLS LAST, year DESC NULLS LAST, id DESC`,
        ),
      ]);
      res.json({
        serviceRules: serviceRules.rows.map(camelize),
        platformRules: platformRules.rows.map(camelize),
      });
    } catch (err: any) {
      res.status(500).json({ message: "Failed to load tax rules", error: err.message });
    }
  });

  app.post("/api/admin/tax-rules/service", ...mw, async (req: Request, res: Response) => {
    try {
      const parsed = serviceTaxRuleCreateSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return res.status(400).json({ message: parsed.error.errors[0]?.message || "Invalid service tax rule" });
      }
      const {
        subServiceId,
        countryCode,
        taxRate,
        effectiveFrom,
        effectiveTo,
        isActive,
      } = parsed.data;
      const result = await pool.query(
        `INSERT INTO sub_service_tax_rules
          (sub_service_id, country_code, tax_rate, effective_from, effective_to, is_active)
         VALUES ($1, $2, $3, COALESCE($4::timestamptz, NOW()), $5::timestamptz, $6)
         RETURNING *`,
        [
          subServiceId,
          countryCode.toUpperCase(),
          String(taxRate),
          effectiveFrom || null,
          effectiveTo || null,
          isActive,
        ],
      );
      res.status(201).json(camelize(result.rows[0]));
    } catch (err: any) {
      res.status(400).json({ message: "Invalid service tax rule", error: err.message });
    }
  });

  app.patch("/api/admin/tax-rules/service/:id", ...mw, async (req: Request, res: Response) => {
    try {
      const parsed = serviceTaxRulePatchSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return res.status(400).json({ message: parsed.error.errors[0]?.message || "Invalid service tax rule" });
      }
      const fields = parsed.data as Record<string, unknown>;
      const allowed: Record<string, string> = {
        countryCode: "country_code",
        taxRate: "tax_rate",
        effectiveFrom: "effective_from",
        effectiveTo: "effective_to",
        isActive: "is_active",
      };
      const set: string[] = [];
      const values: unknown[] = [];
      for (const [key, column] of Object.entries(allowed)) {
        if (!(key in fields) || fields[key] === undefined) continue;
        values.push(key === "countryCode"
          ? String(fields[key]).toUpperCase()
          : key === "isActive" ? Boolean(fields[key]) : (fields[key] ?? null));
        set.push(`${column} = $${values.length}${column.includes("effective") ? "::timestamptz" : ""}`);
      }
      if (!set.length) return res.status(400).json({ message: "No editable fields supplied" });
      values.push(req.params.id);
      const result = await pool.query(
        `UPDATE sub_service_tax_rules SET ${set.join(", ")}, updated_at = NOW()
         WHERE id = $${values.length} RETURNING *`,
        values,
      );
      if (!result.rows.length) return res.status(404).json({ message: "Service tax rule not found" });
      res.json(camelize(result.rows[0]));
    } catch (err: any) {
      res.status(400).json({ message: "Invalid service tax rule", error: err.message });
    }
  });

  app.delete("/api/admin/tax-rules/service/:id", ...mw, async (req: Request, res: Response) => {
    try {
      const result = await pool.query(`DELETE FROM sub_service_tax_rules WHERE id = $1 RETURNING id`, [req.params.id]);
      if (!result.rows.length) return res.status(404).json({ message: "Service tax rule not found" });
      res.status(204).end();
    } catch (err: any) {
      res.status(500).json({ message: "Failed to delete service tax rule", error: err.message });
    }
  });

  app.post("/api/admin/tax-rules/platform", ...mw, async (req: Request, res: Response) => {
    try {
      const parsed = platformTaxRuleCreateSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return res.status(400).json({ message: parsed.error.errors[0]?.message || "Invalid platform tax rule" });
      }
      const {
        country,
        countryCode,
        taxName,
        taxRate,
        effectiveFrom,
        effectiveTo,
        isActive,
        year,
      } = parsed.data;
      const resolvedCountry = String(countryCode ?? country ?? "").toUpperCase();
      if (!/^[A-Z]{2}$/.test(resolvedCountry)) return res.status(400).json({ message: "countryCode must be a 2-letter code" });
      const result = await pool.query(
        `INSERT INTO tax_settings
          (country, tax_name, tax_rate, is_active, year, effective_from, effective_to, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6::timestamptz, $7::timestamptz, NOW())
         RETURNING *`,
        [
          resolvedCountry,
          taxName,
          String(taxRate),
          isActive,
          year == null ? new Date().getFullYear() : year,
          effectiveFrom || null,
          effectiveTo || null,
        ],
      );
      res.status(201).json(camelize(result.rows[0]));
    } catch (err: any) {
      res.status(400).json({ message: "Invalid platform tax rule", error: err.message });
    }
  });

  app.patch("/api/admin/tax-rules/platform/:id", ...mw, async (req: Request, res: Response) => {
    try {
      const parsed = platformTaxRulePatchSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return res.status(400).json({ message: parsed.error.errors[0]?.message || "Invalid platform tax rule" });
      }
      const fields = parsed.data as Record<string, unknown>;
      const allowed: Record<string, string> = {
        country: "country",
        countryCode: "country",
        taxName: "tax_name",
        taxRate: "tax_rate",
        isActive: "is_active",
        year: "year",
        effectiveFrom: "effective_from",
        effectiveTo: "effective_to",
      };
      const set: string[] = [];
      const values: unknown[] = [];
      for (const [key, column] of Object.entries(allowed)) {
        if (!(key in fields) || fields[key] === undefined) continue;
        values.push(key === "country" || key === "countryCode"
          ? String(fields[key]).toUpperCase()
          : key === "isActive" ? Boolean(fields[key]) : (fields[key] ?? null));
        set.push(`${column} = $${values.length}${column.startsWith("effective_") ? "::timestamptz" : ""}`);
      }
      if (!set.length) return res.status(400).json({ message: "No editable fields supplied" });
      values.push(req.params.id);
      const result = await pool.query(
        `UPDATE tax_settings SET ${set.join(", ")}, updated_at = NOW()
         WHERE id = $${values.length} RETURNING *`,
        values,
      );
      if (!result.rows.length) return res.status(404).json({ message: "Platform tax rule not found" });
      res.json(camelize(result.rows[0]));
    } catch (err: any) {
      res.status(400).json({ message: "Invalid platform tax rule", error: err.message });
    }
  });

  app.delete("/api/admin/tax-rules/platform/:id", ...mw, async (req: Request, res: Response) => {
    try {
      const result = await pool.query(`DELETE FROM tax_settings WHERE id = $1 RETURNING id`, [req.params.id]);
      if (!result.rows.length) return res.status(404).json({ message: "Platform tax rule not found" });
      res.status(204).end();
    } catch (err: any) {
      res.status(500).json({ message: "Failed to delete platform tax rule", error: err.message });
    }
  });

  app.post("/api/admin/tax-rules/preview", ...mw, async (req: Request, res: Response) => {
    try {
      const parsed = taxPreviewSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return res.status(400).json({ message: parsed.error.errors[0]?.message || "Invalid tax preview" });
      }
      const result = calculateTaxBreakdown(parsed.data);
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ message: "Invalid tax preview", error: err.message });
    }
  });

  // Full revenue simulation — uses live admin-configured rules, no hardcoded defaults
  app.post("/api/admin/revenue/simulate", ...mw, async (req: Request, res: Response) => {
    try {
      const parsed = revenueSimulateSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.errors[0]?.message || "Invalid simulation parameters" });
      }
      const {
        basePrice,
        visitType,
        sessions,
        paymentMethod,
        countryCode,
        subServiceId,
        providerType,
        serviceCategory,
        travelDistanceKm,
        promoDiscountType,
        promoDiscountValue,
        promoCode,
        membershipServiceDiscountPct,
        membershipPlatformFeeDiscountPct,
        membershipReducedCommissionPct,
        isEmergency,
        surgeMultiplier,
        bookingCurrency,
        rates,
        homeVisitFee,
        clinicFee,
        telemedicineFee,
        emergencyFee,
        platformFeeOverride,
      } = parsed.data;

      const rules = await loadRevenueRules();
      const effectiveRates =
        rates && Object.keys(rates).length > 0 ? rates : await getRates().catch(() => null);

      const input: RevenueEngineInput & { _preloaded: typeof rules } = {
        visitType,
        sessions,
        paymentMethod,
        countryCode: countryCode ?? null,
        subServiceId: subServiceId ?? null,
        providerType: providerType ?? null,
        serviceCategory: serviceCategory ?? null,
        travelDistanceKm: travelDistanceKm ?? null,
        isEmergency,
        surgeMultiplier: surgeMultiplier ?? 1,
        bookingCurrency: bookingCurrency ?? "USD",
        providerCurrency: bookingCurrency ?? "USD",
        rates: effectiveRates ?? null,
        membershipReducedCommissionPercent: membershipReducedCommissionPct,
        service: {
          price: String(basePrice),
          duration: 60,
          platformFeeOverride: platformFeeOverride != null ? String(platformFeeOverride) : null,
          homeVisitFee: String(homeVisitFee ?? 0),
          clinicFee: String(clinicFee ?? 0),
          telemedicineFee: String(telemedicineFee ?? 0),
          emergencyFee: String(emergencyFee ?? 0),
        } as any,
        discount: promoDiscountType && promoDiscountValue
          ? { type: promoDiscountType as any, value: promoDiscountValue, code: promoCode ?? undefined }
          : null,
        membershipDiscount:
          membershipServiceDiscountPct > 0 || membershipPlatformFeeDiscountPct > 0
            ? {
                serviceDiscountPercent: membershipServiceDiscountPct,
                platformFeeDiscount: membershipPlatformFeeDiscountPct,
                label: "Membership",
                userPackageId: "sim",
              }
            : null,
        _taxRules: await loadTaxRules(subServiceId ?? null, countryCode ?? null),
        _preloaded: rules,
      };

      const result = runRevenueEngineSync(input);
      res.json(result);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ══════════════════════════════════════════════════════════════════════════
  // OVERVIEW — aggregate stats for the billing center dashboard
  // ══════════════════════════════════════════════════════════════════════════

  app.get("/api/admin/revenue/overview", ...mw, async (_req: Request, res: Response) => {
    try {
      const [pfr, cr, pmr, tfr, pc, rsr, wr] = await Promise.all([
        pool.query(`SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE enabled) AS active FROM platform_fee_rules`),
        pool.query(`SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE enabled) AS active FROM commission_rules`),
        pool.query(`SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE enabled) AS active FROM payment_method_rules`),
        pool.query(`SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE enabled) AS active FROM travel_fee_rules`),
        pool.query(`SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE enabled) AS active FROM payout_config`),
        pool.query(`SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE enabled) AS active FROM revenue_share_rules`),
        pool.query(`SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE enabled) AS active FROM wallet_rules`),
      ]);

      const [revenue, bookings] = await Promise.all([
        pool.query(`SELECT COALESCE(SUM(amount), 0)::numeric AS total_revenue, COUNT(*) AS total_payments FROM payments WHERE status = 'paid'`),
        pool.query(`SELECT COUNT(*) AS total FROM appointments`),
      ]);

      res.json({
        rules: {
          platformFee:   { total: Number(pfr.rows[0].total), active: Number(pfr.rows[0].active) },
          commission:    { total: Number(cr.rows[0].total),  active: Number(cr.rows[0].active) },
          paymentMethod: { total: Number(pmr.rows[0].total), active: Number(pmr.rows[0].active) },
          travelFee:     { total: Number(tfr.rows[0].total), active: Number(tfr.rows[0].active) },
          payoutConfig:  { total: Number(pc.rows[0].total),  active: Number(pc.rows[0].active) },
          revenueShare:  { total: Number(rsr.rows[0].total), active: Number(rsr.rows[0].active) },
          walletRules:   { total: Number(wr.rows[0].total),  active: Number(wr.rows[0].active) },
        },
        metrics: {
          totalRevenue:   Number(revenue.rows[0].total_revenue  ?? 0),
          totalPayments:  Number(revenue.rows[0].total_payments ?? 0),
          totalBookings:  Number(bookings.rows[0].total ?? 0),
        },
      });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });
}
