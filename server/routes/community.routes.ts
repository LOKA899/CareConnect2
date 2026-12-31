/**
 * Community / Engagement routes — extracted from server/routes.ts (Sprint C5, Phase 3)
 *
 * Covers: referrals (patient + admin), promo code validation,
 * referral leaderboard, referral code lookup.
 */

import type { Express, Request, Response } from "express";
import { z } from "zod";
import { SUPPORTED_CURRENCY_CODES } from "@shared/currency";
import { pool } from "../db";
import { storage } from "../storage";
import {
  authenticateToken,
  optionalAuth,
  requireAdmin,
  requireGlobalAdmin,
  AuthRequest,
} from "../middleware/auth";
import { fromUSDSync, getRates, toUSDSync, formatLocal } from "../services/currency";
import { roundBookingAmount } from "../lib/math";
import { getReferralConfig } from "./shared/helpers";
import { publicApiLimiter } from "../middleware/rateLimiter";
import { canAccessCountry, listingCountryFilter } from "../middleware/country";
import { getAppUrl } from "../lib/google-oauth";

export function registerCommunityRoutes(app: Express): void {

  // ── Promo code validation (used by booking page) ──────────────────────────
  app.post("/api/promo-codes/validate", publicApiLimiter, optionalAuth, async (req: AuthRequest, res: Response) => {
    try {
      const { code, amount, currency, providerId, countryCode } = req.body as {
        code?: string;
        amount?: number;
        currency?: string;
        providerId?: string;
        countryCode?: string;
      };
      if (!code) return res.status(400).json({ message: "Code required" });
      const promo = await storage.getPromoCodeByCode(String(code).trim().toUpperCase());
      if (!promo || !promo.isActive) {
        return res.status(404).json({ message: "Invalid promo code" });
      }
      const now = new Date();
      if (new Date(promo.validFrom) > now || new Date(promo.validUntil) < now) {
        return res.status(400).json({ message: "Promo code is not active" });
      }
      if (promo.maxUses != null && (promo.usedCount ?? 0) >= promo.maxUses) {
        return res.status(400).json({ message: "Promo code has reached its usage limit" });
      }
      let resolvedCountry = countryCode ? String(countryCode).trim().toUpperCase() : "";
      if (!resolvedCountry && providerId) {
        const prov = await storage.getProvider(providerId).catch(() => null);
        resolvedCountry = String((prov as any)?.countryCode ?? "").trim().toUpperCase();
      }
      const promoCountry = String((promo as any).countryCode ?? "").trim().toUpperCase();
      if (promoCountry && resolvedCountry && promoCountry !== resolvedCountry) {
        return res.status(400).json({ message: "Promo code is not valid in this country" });
      }
      if ((promo as any).singleUsePerUser && req.user?.id) {
        const usedByUser = await pool.query(
          `SELECT 1 FROM appointments
            WHERE patient_id = $1
              AND UPPER(promo_code) = $2
              AND status NOT IN ('cancelled', 'rejected')
            LIMIT 1`,
          [req.user.id, promo.code.toUpperCase()],
        );
        if (usedByUser.rows.length > 0) {
          return res.status(400).json({ message: "You have already used this promo code" });
        }
      }
      if (promo.applicableProviders && promo.applicableProviders.length > 0 && providerId && !promo.applicableProviders.includes(providerId)) {
        return res.status(400).json({ message: "Promo code not valid for this provider" });
      }
      const baseAmount = Number(amount ?? 0);
      const bookingCurrency = String(currency ?? "USD").toUpperCase();
      const promoCurrency = String(promo.baseCurrency ?? "USD").toUpperCase();
      const rates = await getRates();
       const minAmount = promo.minAmount == null
        ? 0
        : promoCurrency === bookingCurrency
           ? roundBookingAmount(Number(promo.minAmount), bookingCurrency)
          : fromUSDSync(
              toUSDSync(Number(promo.minAmount), promoCurrency, rates),
              bookingCurrency,
              rates,
            );
      if (promo.minAmount != null && baseAmount < minAmount) {
        return res.status(400).json({ message: `Minimum order amount is ${formatLocal(minAmount, bookingCurrency)}` });
      }
      let discount = 0;
      if (promo.discountType === "percentage") {
        discount = (baseAmount * Number(promo.discountValue)) / 100;
      } else {
        discount = promoCurrency === bookingCurrency
           ? roundBookingAmount(Number(promo.discountValue), bookingCurrency)
          : fromUSDSync(
              toUSDSync(Number(promo.discountValue), promoCurrency, rates),
              bookingCurrency,
              rates,
            );
      }
       if (discount > baseAmount) discount = baseAmount;
      res.json({
        code: promo.code,
        discountType: promo.discountType,
        discountValue: promo.discountValue,
         discount: roundBookingAmount(discount, bookingCurrency),
      });
    } catch (e) {
      console.error("Promo validate error:", e);
      res.status(500).json({ message: "Failed to validate promo code" });
    }
  });

  // ── Referral program ──────────────────────────────────────────────────────
  // Returns the signed-in user's referral code, the share link, configured
  // rewards, and the list of friends they've referred.
  app.get("/api/referrals/me", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const code = await storage.getOrCreateReferralCode(req.user!.id);
      const referrals = await storage.getReferralsByReferrer(req.user!.id);
      const referredIds = Array.from(new Set(referrals.map(r => r.referredUserId)));
      const referredUsers = referredIds.length
        ? await Promise.all(referredIds.map(id => storage.getUser(id)))
        : [];
      const byId = new Map(referredUsers.filter(Boolean).map(u => [u!.id, u!]));
      const totalEarned = referrals
        .filter(r => r.status === "qualified")
        .reduce((sum, r) => sum + Number(r.rewardAmount || 0), 0);
      const shareUrl = `${getAppUrl(req)}/register?ref=${encodeURIComponent(code)}`;
      const cfg = await getReferralConfig();
      res.json({
        code,
        shareUrl,
        enabled: cfg.enabled,
        rewards: {
          referrer: cfg.referrerReward,
          referred: cfg.referredReward,
          currency: cfg.rewardCurrency,
        },
        totalEarned,
        referrals: referrals.map(r => ({
          ...r,
          referredUser: byId.get(r.referredUserId)
            ? {
                firstName: byId.get(r.referredUserId)!.firstName,
                lastName: byId.get(r.referredUserId)!.lastName,
              }
            : null,
        })),
      });
    } catch (error) {
      console.error("[referrals/me] failed:", error);
      res.status(500).json({ message: "Failed to load referrals" });
    }
  });

  // ── Patient: referral leaderboard (authenticated, not admin-only) ────────
  // Must be registered BEFORE the /api/admin/... leaderboard route to avoid
  // Express matching "admin" as the :code param in the lookup route above.
  app.get("/api/referrals/leaderboard", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const limit = Math.min(Number(req.query.limit || 10), 25);
      const rows = await storage.getReferralLeaderboard(limit);
      // Anonymise: only expose first name + last initial, referral count, total earned
      const safe = rows.map((r: any, i: number) => ({
        rank: i + 1,
        name: r.firstName
          ? `${r.firstName} ${(r.lastName || "").charAt(0)}.`.trim()
          : `User #${i + 1}`,
        referralCount: Number(r.qualifiedCount ?? r.qualified_count ?? r.referral_count ?? r.referralCount ?? 0),
        totalEarned: Number(r.totalCredits ?? r.total_credits ?? r.total_earned ?? r.totalEarned ?? 0),
      }));
      res.json(safe);
    } catch (error) {
      console.error("[referrals/leaderboard] failed:", error);
      res.status(500).json({ message: "Failed to load leaderboard" });
    }
  });

  // ── Admin: referral leaderboard ───────────────────────────────────────────
  app.get("/api/admin/referrals/leaderboard", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const limit = Math.max(1, Math.min(Number(req.query.limit || 25) || 25, 100));
      const countryFilter = listingCountryFilter(req.user!, req.query as any);
      const params: unknown[] = [];
      let where = "";
      if (countryFilter) {
        params.push(countryFilter);
        where = `WHERE u.country_code = $${params.length}`;
      }
      params.push(limit);
      const q = await pool.query(`
        SELECT
          r.referrer_user_id AS user_id,
          u.first_name,
          u.last_name,
          u.email,
          u.referral_code,
          COUNT(*) FILTER (WHERE r.status = 'qualified')::int AS qualified_count,
          COUNT(*) FILTER (WHERE r.status = 'pending')::int   AS pending_count,
          COALESCE(SUM(CASE WHEN r.status = 'qualified' THEN r.reward_amount ELSE 0 END), 0)::float AS total_credits,
          COALESCE(MAX(r.reward_currency), 'USD') AS currency
        FROM referrals r
        JOIN users u ON u.id = r.referrer_user_id
        ${where}
        GROUP BY r.referrer_user_id, u.first_name, u.last_name, u.email, u.referral_code
        ORDER BY qualified_count DESC, total_credits DESC, pending_count DESC
        LIMIT $${params.length}
      `, params);
      res.json(q.rows.map((r: any) => ({
        userId: r.user_id,
        firstName: r.first_name,
        lastName: r.last_name,
        email: r.email,
        referralCode: r.referral_code,
        qualifiedCount: Number(r.qualified_count) || 0,
        pendingCount: Number(r.pending_count) || 0,
        totalCredits: Number(r.total_credits) || 0,
        currency: r.currency || "USD",
      })));
    } catch (error) {
      console.error("[admin/referrals/leaderboard] failed:", error);
      res.status(500).json({ message: "Failed to load leaderboard" });
    }
  });

  // ── Public referral code lookup (for registration page) ──────────────────
  app.get("/api/referrals/lookup/:code", publicApiLimiter, async (req: Request, res: Response) => {
    try {
      const user = await storage.getUserByReferralCode(req.params.code);
      if (!user) return res.status(404).json({ message: "Code not found" });
      res.json({
        valid: true,
        referrerName: `${user.firstName} ${(user.lastName || "").charAt(0)}.`.trim(),
      });
    } catch {
      res.status(500).json({ message: "Lookup failed" });
    }
  });

  // ── Admin: referral program statistics ────────────────────────────────────
  app.get("/api/admin/referrals/stats", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const countryFilter = listingCountryFilter(req.user!, req.query as any);
      const params: unknown[] = [];
      let where = "";
      if (countryFilter) {
        params.push(countryFilter);
        where = `WHERE u.country_code = $1`;
      }
      const statsQ = await pool.query(`
        SELECT
          COUNT(*)::int AS total_referrals,
          COUNT(*) FILTER (WHERE r.status = 'qualified')::int AS qualified_referrals,
          COUNT(*) FILTER (WHERE r.status = 'pending')::int AS pending_referrals,
          COALESCE(SUM(r.reward_amount) FILTER (WHERE r.status = 'qualified'), 0)::float AS total_rewards_paid,
          COUNT(DISTINCT r.referrer_user_id)::int AS active_referrers
        FROM referrals r
        LEFT JOIN users u ON u.id = r.referrer_user_id
        ${where}
      `, params);
      const row = statsQ.rows[0] || {};
      const total = row.total_referrals || 0;
      const qualified = row.qualified_referrals || 0;
      const conversionRate = total > 0 ? Math.round((qualified / total) * 100) : 0;
      res.json({
        totalReferrals: total,
        qualifiedReferrals: qualified,
        pendingReferrals: row.pending_referrals || 0,
        totalRewardsPaid: row.total_rewards_paid || 0,
        activeReferrers: row.active_referrers || 0,
        conversionRate,
      });
    } catch (e: any) {
      console.error("[admin/referrals/stats error]:", e);
      res.status(500).json({ message: "Failed to fetch referral stats" });
    }
  });

  // ── Admin: list all referrals with full details ───────────────────────────
  app.get("/api/admin/referrals", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const { status, q } = req.query as { status?: string; q?: string };
      const countryFilter = listingCountryFilter(req.user!, req.query as any);
      const params: any[] = [];
      let where = "WHERE 1=1";

      if (countryFilter) {
        params.push(countryFilter);
        where += ` AND (u1.country_code = $${params.length} OR u2.country_code = $${params.length})`;
      }

      if (status && status !== "all") {
        params.push(status);
        where += ` AND r.status = $${params.length}`;
      }

      if (q && q.trim()) {
        params.push(`%${q.trim()}%`);
        where += ` AND (
          u1.first_name ILIKE $${params.length} OR u1.last_name ILIKE $${params.length} OR u1.email ILIKE $${params.length} OR u1.referral_code ILIKE $${params.length} OR
          u2.first_name ILIKE $${params.length} OR u2.last_name ILIKE $${params.length} OR u2.email ILIKE $${params.length}
        )`;
      }

      const listQ = await pool.query(`
        SELECT
          r.id, r.referrer_user_id, r.referred_user_id, r.status, r.reward_amount, r.reward_currency,
          r.qualifying_appointment_id, r.qualified_at, r.created_at,
          u1.first_name AS referrer_first_name, u1.last_name AS referrer_last_name, u1.email AS referrer_email, u1.referral_code AS referrer_referral_code,
          u2.first_name AS referred_first_name, u2.last_name AS referred_last_name, u2.email AS referred_email, u2.created_at AS referred_created_at,
          a.appointment_number, a.date AS appointment_date, a.status AS appointment_status
        FROM referrals r
        LEFT JOIN users u1 ON u1.id = r.referrer_user_id
        LEFT JOIN users u2 ON u2.id = r.referred_user_id
        LEFT JOIN appointments a ON a.id = r.qualifying_appointment_id
        ${where}
        ORDER BY r.created_at DESC
        LIMIT 200
      `, params);

      res.json(listQ.rows);
    } catch (e: any) {
      console.error("[admin/referrals list error]:", e);
      res.status(500).json({ message: "Failed to fetch referrals" });
    }
  });

  // ── Admin: referral settings (get & patch) ────────────────────────────────
  app.get("/api/admin/referrals/settings", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const q = await pool.query(`
        SELECT key, value FROM platform_settings WHERE category = 'referrals'
      `);
      const map = new Map(q.rows.map(r => [r.key, r.value]));
      res.json({
        enabled: map.has("referral_program_enabled") ? map.get("referral_program_enabled") === "true" : true,
        referrerReward: Number(map.get("referral_referrer_reward") || process.env.REFERRAL_REFERRER_REWARD || 5),
        referredReward: Number(map.get("referral_referred_reward") || process.env.REFERRAL_REFERRED_REWARD || 5),
        rewardCurrency: map.get("referral_reward_currency") || process.env.REFERRAL_REWARD_CURRENCY || "USD",
        qualificationRule: "First completed appointment by referred member",
      });
    } catch (e: any) {
      res.status(500).json({ message: "Failed to fetch referral settings" });
    }
  });

  app.patch("/api/admin/referrals/settings", authenticateToken, requireGlobalAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const parsed = z.object({
        enabled: z.boolean().optional(),
        referrerReward: z.coerce.number().finite().min(0).max(1000).optional(),
        referredReward: z.coerce.number().finite().min(0).max(1000).optional(),
        rewardCurrency: z.enum(SUPPORTED_CURRENCY_CODES).optional(),
      }).safeParse(req.body ?? {});
      if (!parsed.success) {
        return res.status(400).json({ message: "Invalid referral settings", errors: parsed.error.errors });
      }
      const { enabled, referrerReward, referredReward, rewardCurrency } = parsed.data;
      const updates = [
        ...(enabled !== undefined ? [{ key: "referral_program_enabled", value: String(enabled) }] : []),
        ...(referrerReward !== undefined ? [{ key: "referral_referrer_reward", value: String(referrerReward) }] : []),
        ...(referredReward !== undefined ? [{ key: "referral_referred_reward", value: String(referredReward) }] : []),
        ...(rewardCurrency !== undefined ? [{ key: "referral_reward_currency", value: String(rewardCurrency) }] : []),
      ];
      if (!updates.length) {
        return res.status(400).json({ message: "No valid settings provided" });
      }

      for (const item of updates) {
        await pool.query(`
          INSERT INTO platform_settings (key, value, category, updated_at)
          VALUES ($1, $2, 'referrals', NOW())
          ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
        `, [item.key, item.value]);
      }

      res.json({ ok: true, message: "Referral settings updated successfully" });
    } catch (e: any) {
      console.error("[admin/referrals/settings patch error]:", e);
      res.status(500).json({ message: "Failed to update referral settings" });
    }
  });

  // ── Admin: manually qualify a pending referral ────────────────────────────
  app.post("/api/admin/referrals/:id/qualify", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const { id } = req.params;
      const refQ = await pool.query(
        `SELECT r.*, u1.country_code AS referrer_country
           FROM referrals r
           LEFT JOIN users u1 ON u1.id = r.referrer_user_id
          WHERE r.id = $1`,
        [id],
      );
      const referral = refQ.rows[0];
      if (!referral) return res.status(404).json({ message: "Referral record not found" });
      if (!canAccessCountry(req.user!, referral.referrer_country)) {
        return res.status(403).json({ message: "Cross-country access denied" });
      }
      if (referral.status === "qualified") return res.status(400).json({ message: "Referral is already qualified" });

      const settingsQ = await pool.query(`SELECT key, value FROM platform_settings WHERE category = 'referrals'`);
      const map = new Map(settingsQ.rows.map(r => [r.key, r.value]));
      const referrerReward = Number(map.get("referral_referrer_reward") || 5);
      const referredReward = Number(map.get("referral_referred_reward") || 5);
      const currency = map.get("referral_reward_currency") || "USD";

      if (referrerReward > 0) {
        await storage.topUpWallet(referral.referrer_user_id, referrerReward, {
          referenceType: "referral",
          referenceId: referral.id,
          idempotencyKey: `admin-referral-referrer:${referral.id}`,
        }).catch(e => console.error("[admin manual referral] referrer top-up failed:", e?.message));
      }

      if (referredReward > 0) {
        await storage.topUpWallet(referral.referred_user_id, referredReward, {
          referenceType: "referral",
          referenceId: referral.id,
          idempotencyKey: `admin-referral-referred:${referral.id}`,
        }).catch(e => console.error("[admin manual referral] referred top-up failed:", e?.message));
      }

      const updatedQ = await pool.query(`
        UPDATE referrals
        SET status = 'qualified', reward_amount = $1, reward_currency = $2, qualified_at = NOW()
        WHERE id = $3
        RETURNING *
      `, [referrerReward, currency, id]);

      res.json({ ok: true, referral: updatedQ.rows[0] });
    } catch (e: any) {
      console.error("[admin/referrals qualify error]:", e);
      res.status(500).json({ message: "Failed to qualify referral" });
    }
  });
}
