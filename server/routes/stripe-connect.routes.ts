/**
 * Stripe Connect Routes — Workstream 2 (P1 Launch Blockers)
 *
 * Provider onboarding and payout architecture via Stripe Express Connected Accounts.
 *
 * POST /api/provider/stripe-connect/onboard          — create account + get onboarding URL
 * GET  /api/provider/stripe-connect/status           — sync + return account status
 * GET  /api/provider/stripe-connect/dashboard-link   — get express dashboard URL
 * GET  /api/admin/stripe-connect/overview            — admin: all connected accounts
 * POST /api/admin/stripe-connect/:providerId/sync    — admin: force sync from Stripe
 * GET  /api/admin/stripe-connect/health              — payout health summary
 */

import type { Express, Response } from "express";
import { pool } from "../db";
import { authenticateToken, requireAdmin, type AuthRequest } from "../middleware/auth";
import { canAccessCountry, isCountryCode, listingCountryFilter } from "../middleware/country";
import {
  createConnectedAccount, syncAccountStatus, getDashboardLink,
  getConnectedAccountsOverview,
} from "../services/stripe-connect.service";

const PLATFORM_URL = process.env.PLATFORM_URL ?? `https://${process.env.REPL_SLUG ?? "goldenlife"}.${process.env.REPL_OWNER ?? "replit"}.app`;

export function registerStripeConnectRoutes(app: Express): void {

  // ── POST /api/provider/stripe-connect/onboard ─────────────────────────────
  app.post("/api/provider/stripe-connect/onboard", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      if (req.user?.role !== "provider") return res.status(403).json({ error: "Provider account required" });
      const userId = req.user!.id;
      const { rows: provRows } = await pool.query<{ id: string; country_code: string | null }>(
        `SELECT id, country_code FROM providers WHERE user_id = $1 LIMIT 1`, [userId]
      );
      if (!provRows[0]) return res.status(404).json({ error: "Provider profile not found. Complete onboarding first." });

      const returnUrl = `${PLATFORM_URL}/provider/dashboard?stripe_return=1`;
      const refreshUrl = `${PLATFORM_URL}/provider/dashboard?stripe_refresh=1`;

      const result = await createConnectedAccount(
        provRows[0].id,
        req.user!.email,
        provRows[0].country_code ?? "",
        returnUrl,
        refreshUrl
      );

      res.json({ accountId: result.accountId, onboardingUrl: result.onboardingUrl });
    } catch (err: any) {
      const status = typeof err?.statusCode === "number" ? err.statusCode : 500;
      res.status(status).json({ error: err?.message || "Failed to start Stripe Connect onboarding" });
    }
  });

  // ── GET /api/provider/stripe-connect/status ───────────────────────────────
  app.get("/api/provider/stripe-connect/status", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      if (req.user?.role !== "provider") return res.status(403).json({ error: "Provider account required" });
      const { rows } = await pool.query<{ id: string }>(
        `SELECT id FROM providers WHERE user_id = $1 LIMIT 1`, [req.user!.id]
      );
      if (!rows[0]) return res.status(404).json({ error: "Provider not found" });
      const status = await syncAccountStatus(rows[0].id);
      res.json(status);
    } catch (err) { res.status(500).json({ error: (err as Error).message }); }
  });

  // ── GET /api/provider/stripe-connect/dashboard-link ──────────────────────
  app.get("/api/provider/stripe-connect/dashboard-link", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      if (req.user?.role !== "provider") return res.status(403).json({ error: "Provider account required" });
      const { rows } = await pool.query<{ id: string }>(
        `SELECT id FROM providers WHERE user_id = $1 LIMIT 1`, [req.user!.id]
      );
      if (!rows[0]) return res.status(404).json({ error: "Provider not found" });
      const url = await getDashboardLink(rows[0].id);
      res.json({ url });
    } catch (err) { res.status(500).json({ error: (err as Error).message }); }
  });

  // ── GET /api/admin/stripe-connect/overview ────────────────────────────────
  app.get("/api/admin/stripe-connect/overview", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const country = listingCountryFilter(req.user, req.query as Record<string, unknown>);
      const overview = await getConnectedAccountsOverview(country);
      res.json(overview);
    } catch (err) { res.status(500).json({ error: (err as Error).message }); }
  });

  // ── POST /api/admin/stripe-connect/:providerId/sync ───────────────────────
  app.post("/api/admin/stripe-connect/:providerId/sync", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const { providerId } = req.params;
      const prov = await pool.query<{ country_code: string | null }>(
        `SELECT country_code FROM providers WHERE id = $1 LIMIT 1`,
        [providerId],
      );
      if (!prov.rows[0]) return res.status(404).json({ error: "Provider not found" });
      const targetCountry = isCountryCode(prov.rows[0].country_code) ? prov.rows[0].country_code : null;
      if (!canAccessCountry(req.user, targetCountry)) {
        return res.status(403).json({ error: "Cross-country access denied" });
      }
      const status = await syncAccountStatus(providerId);
      res.json(status);
    } catch (err) { res.status(500).json({ error: (err as Error).message }); }
  });

  // ── GET /api/admin/stripe-connect/health ──────────────────────────────────
  app.get("/api/admin/stripe-connect/health", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const country = listingCountryFilter(req.user, req.query as Record<string, unknown>);
      const params: unknown[] = [];
      const psaWhere = country ? (params.push(country), `WHERE p.country_code = $${params.length}`) : "";
      const provParams: unknown[] = [];
      const provWhere = country ? (provParams.push(country), `AND country_code = $${provParams.length}`) : "";
      const { rows } = await pool.query(`
        SELECT
          COUNT(*) FILTER (WHERE psa.onboarding_complete = true) AS complete,
          COUNT(*) FILTER (WHERE psa.charges_enabled = true) AS charges_enabled,
          COUNT(*) FILTER (WHERE psa.payouts_enabled = true) AS payouts_enabled,
          COUNT(*) FILTER (WHERE psa.requirements_due IS NOT NULL AND psa.requirements_due != '[]'::jsonb) AS needs_attention,
          COUNT(*) AS total
        FROM provider_stripe_accounts psa
        LEFT JOIN providers p ON p.id = psa.provider_id
        ${psaWhere}
      `, params);
      const { rows: provTotal } = await pool.query(`SELECT COUNT(*) AS total FROM providers WHERE status = 'active' ${provWhere}`, provParams);
      res.json({
        ...rows[0],
        totalActiveProviders: parseInt(provTotal[0].total, 10),
        notOnboarded: Math.max(0, parseInt(provTotal[0].total, 10) - parseInt(rows[0].total, 10)),
      });
    } catch (err) { res.status(500).json({ error: (err as Error).message }); }
  });
}
