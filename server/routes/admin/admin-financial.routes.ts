/**
 * Admin Financial routes — extracted from server/routes.ts
 *
 * Covers: wallets, wallet-transactions, wallet-adjust, invoices,
 * financial-overview/detail/mark-paid/export/reconciliation,
 * provider-earnings/payout-requests/provider-wallets,
 * pricing-overrides, promo-codes, invoice-template, overdue-invoices,
 * invoices/send-reminder, refunds/refund-rules, CSV exports.
 */

import type { Express, Response } from "express";
import { storage } from "../../storage";
import { pool } from "../../db";
import { z } from "zod";
import {
  authenticateToken,
  requireAdmin,
  AuthRequest,
} from "../../middleware/auth";
import {
  requirePermission,
  PERMISSIONS,
  loadUserPermissions,
} from "../../middleware/rbac";
import {
  isAdminRole,
  isCountryCode,
  canAccessCountry,
  listingCountryFilter,
  type CountryCode,
} from "../../middleware/country";
import {
  PROVIDER_LEDGER_BALANCE_AFFECTING_TYPES,
  providerLedgerNetSql,
} from "../../lib/provider-ledger";
import {
  syncProviderBankSnapshot,
  maskAccountValue,
  type ProviderBankAccountRow,
} from "../../lib/provider-bank-account";
import { getRates, formatSync, formatLocal, convertUSDToLocal, toUSDSync } from "../../services/currency";
import { countryCurrency } from "../../middleware/country";
import { getStripe } from "../../stripe";
import { createInvoiceForAppointment } from "../../utils/invoice-helper";
import { transitionProviderPayout } from "../../lib/provider-payout-lifecycle";
import {
  refundAppointmentPayment,
  resolvePaymentRefundDestination,
  formatRefundDestinationLabel,
  type RefundBreakdown,
  type RefundDestination,
} from "../../services/payment.service";

import { round2, roundToCents, roundBookingAmount } from "../../lib/math";
import { currencyFractionDigits, DEFAULT_EXCHANGE_RATES } from "@shared/currency";
import { formatLocalizedDate, normalizeLang, t } from "../../services/i18n";

/**
 * Safe USD-per-local-unit multiplier for provider_earnings repair/reconciliation.
 * Guards against legacy IRR pe.exchange_rate_used truncated to 0.000000.
 */
const SAFE_PE_USD_PER_LOCAL_SQL = `COALESCE(
  NULLIF(pe.exchange_rate_used::numeric, 0),
  CASE WHEN a.final_total_usd IS NOT NULL AND a.final_total_usd::numeric > 0 AND a.total_amount IS NOT NULL AND a.total_amount::numeric > 0
    THEN a.final_total_usd::numeric / a.total_amount::numeric
    ELSE NULL END,
  CASE WHEN a.exchange_rate_used IS NOT NULL AND a.exchange_rate_used::numeric > 0
    THEN 1.0 / a.exchange_rate_used::numeric
    ELSE NULL END,
  CASE WHEN UPPER(COALESCE(a.booking_currency, a.display_currency, 'USD')) = 'USD' THEN 1 ELSE 0 END
)`;

/**
 * Safe USD-normalized appointment total SQL expression.
 * Never falls back to raw HUF/IRR total_amount when final_total_usd is NULL;
 * instead converts via locked exchange_rate_used, allows USD rows verbatim, or returns 0.
 */
function safeTotalUsdSql(alias = ""): string {
  const p = alias ? `${alias}.` : "";
  return `(CASE
    WHEN ${p}final_total_usd IS NOT NULL THEN ${p}final_total_usd::numeric
    WHEN UPPER(COALESCE(${p}booking_currency, ${p}display_currency, CASE WHEN ${p}country_code::text IN ('HU','IR') THEN '' ELSE 'USD' END)) = 'USD' THEN COALESCE(${p}total_amount, 0)::numeric
    WHEN ${p}exchange_rate_used IS NOT NULL AND ${p}exchange_rate_used::numeric > 0 THEN ROUND(COALESCE(${p}total_amount, 0)::numeric / (CASE WHEN UPPER(COALESCE(${p}booking_currency, ${p}display_currency, CASE WHEN ${p}country_code::text = 'IR' THEN 'IRR' WHEN ${p}country_code::text = 'HU' THEN 'HUF' ELSE '' END)) IN ('HUF','IRR','JPY','KRW') AND ${p}exchange_rate_used::numeric < 1 THEN 1.0 / ${p}exchange_rate_used::numeric ELSE ${p}exchange_rate_used::numeric END), 2)
    ELSE 0
  END)`;
}

function toCsv(rows: any[], cols: string[]): string {
  const header = cols.join(",");
  const lines = rows.map(r =>
    cols.map(c => {
      const v = r[c] ?? "";
      const s = String(v).replace(/"/g, '""');
      return s.includes(",") || s.includes("\n") || s.includes('"') ? `"${s}"` : s;
    }).join(",")
  );
  return [header, ...lines].join("\n");
}

export function registerAdminFinancialRoutes(app: Express): void {

  // ── Wallets ───────────────────────────────────────────────────────────────
  app.get("/api/admin/wallets", authenticateToken, requireAdmin, requirePermission(PERMISSIONS.PAYMENTS_VIEW), async (req: AuthRequest, res: Response) => {
    try {
      const search = (req.query.search as string | undefined)?.toLowerCase();
      const countryFilter = listingCountryFilter(req.user!, req.query as any);
      const allWallets = await storage.getAllWallets();
      const wallets = allWallets.filter(w => {
        if (countryFilter && (w as any).countryCode !== countryFilter && (w.user as any)?.countryCode !== countryFilter) return false;
        if (search) {
          return (w.user as any)?.email?.toLowerCase().includes(search) ||
                 (w.user as any)?.firstName?.toLowerCase().includes(search) ||
                 (w.user as any)?.lastName?.toLowerCase().includes(search);
        }
        return true;
      });
      res.json(wallets);
    } catch (error) {
      res.status(500).json({ message: "Failed to get wallets" });
    }
  });

  app.get("/api/admin/wallets/:userId/transactions", authenticateToken, requireAdmin, requirePermission(PERMISSIONS.PAYMENTS_VIEW), async (req: AuthRequest, res: Response) => {
    try {
      const wallet = await storage.getWalletByUserId(req.params.userId);
      if (!wallet) return res.status(404).json({ message: "Wallet not found" });
      if (!canAccessCountry(req.user!, (wallet as any).countryCode)) {
        return res.status(403).json({ message: "Cross-country access denied" });
      }
      const transactions = await storage.getWalletTransactions(req.params.userId);
      res.json(transactions);
    } catch (error) {
      res.status(500).json({ message: "Failed to get transactions" });
    }
  });

  app.post("/api/admin/wallets/:userId/adjust", authenticateToken, requireAdmin, requirePermission(PERMISSIONS.PAYMENTS_MANAGE), async (req: AuthRequest, res: Response) => {
    try {
      const { amount, description, type } = req.body;
      const parsedAmount = parseFloat(amount);
      if (isNaN(parsedAmount) || parsedAmount === 0) {
        return res.status(400).json({ message: "Valid non-zero amount required" });
      }
      if (!["credit", "debit", "adjustment", "admin_adjust"].includes(type || "adjustment")) {
        return res.status(400).json({ message: "Invalid adjustment type" });
      }

      const wallet = await storage.getWalletByUserId(req.params.userId);
      if (!wallet) return res.status(404).json({ message: "Wallet not found" });

      if (!canAccessCountry(req.user!, (wallet as any).countryCode)) {
        return res.status(403).json({ message: "Cross-country wallet adjustment denied" });
      }

      const currentBalance = round2(parseFloat(String(wallet.balance || "0")));
      const adjustmentAmountUSD = round2(parsedAmount);

      if (adjustmentAmountUSD < 0 && Math.abs(adjustmentAmountUSD) > currentBalance + 0.01) {
        return res.status(400).json({
          message: `Debit of ${Math.abs(adjustmentAmountUSD).toFixed(2)} USD exceeds balance of ${currentBalance.toFixed(2)} USD`,
        });
      }

      if (adjustmentAmountUSD > 0) {
        await storage.topUpWallet(req.params.userId, adjustmentAmountUSD, {
          description: description || "Admin adjustment",
          referenceType: type || "admin_adjust",
          createdById: req.user!.id,
        });
      } else {
        await storage.debitWallet(req.params.userId, Math.abs(adjustmentAmountUSD), {
          description: description || "Admin adjustment",
          referenceType: type || "admin_adjust",
        });
      }

      pool.query(
        `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, ip_address, country_code)
         VALUES ($1, 'wallet_adjust', 'wallet', $2, $3, $4, $5)`,
        [
          req.user!.id,
          req.params.userId,
          JSON.stringify({ amount: adjustmentAmountUSD, type: type || "admin_adjust", description, prevBalance: currentBalance }),
          req.ip ?? null,
          req.user!.countryCode ?? null,
        ]
      ).catch(() => {});

      res.json({ success: true, newBalance: round2(currentBalance + adjustmentAmountUSD) });
    } catch (error) {
      console.error("Wallet adjustment error:", error);
      res.status(500).json({ message: "Failed to adjust wallet" });
    }
  });

  // ── Invoices ──────────────────────────────────────────────────────────────
  app.get("/api/admin/invoices", authenticateToken, requireAdmin, requirePermission(PERMISSIONS.PAYMENTS_VIEW), async (req: AuthRequest, res: Response) => {
    try {
      const allInvoices = await storage.getAllInvoices();
      const countryFilter = listingCountryFilter(req.user!, req.query as any);
      const invoices = countryFilter
        ? allInvoices.filter((i: any) => i.countryCode === countryFilter)
        : allInvoices;
      res.json(invoices);
    } catch (error) {
      res.status(500).json({ message: "Failed to get invoices" });
    }
  });

  app.post("/api/admin/invoices/generate-pending", authenticateToken, requireAdmin, requirePermission(PERMISSIONS.PAYMENTS_MANAGE), async (req: AuthRequest, res: Response) => {
    try {
      const countryFilter = listingCountryFilter(req.user!, req.query as any);
      const pending = await storage.getPendingInvoiceAppointments();
      const scoped = countryFilter
        ? pending.filter((a: any) => (a.countryCode || a.country_code) === countryFilter)
        : pending;
      let generated = 0;
      let skipped = 0;
      let failed = 0;
      for (const appt of scoped.slice(0, 100)) {
        try {
          const result = await createInvoiceForAppointment(appt.id);
          if (result.created) generated++;
          else skipped++;
        } catch (err) {
          failed++;
          console.warn("[admin/invoices/generate-pending]", appt.id, (err as Error).message);
        }
      }
      res.json({ ok: true, total: scoped.length, generated, skipped, failed });
    } catch (error: any) {
      console.error("[admin/invoices/generate-pending] error:", error?.message || error);
      res.status(500).json({ message: "Failed to generate pending invoices" });
    }
  });

  app.patch("/api/admin/invoices/:id/status", authenticateToken, requireAdmin, requirePermission(PERMISSIONS.PAYMENTS_MANAGE), async (req: AuthRequest, res: Response) => {
    try {
      const inv = await storage.getInvoice(req.params.id);
      if (!inv) return res.status(404).json({ message: "Invoice not found" });
      if (!canAccessCountry(req.user!, (inv as any).countryCode)) {
        return res.status(403).json({ message: "Cross-country access denied" });
      }
      const schema = z.object({
        status: z.enum(["paid", "due", "overdue", "refunded", "cancelled", "void"]),
        reason: z.string().max(300).optional(),
      });
      const data = schema.parse(req.body);
      const { rows } = await pool.query(
        `UPDATE invoices
            SET status = $1,
                void_reason = COALESCE($2, void_reason),
                updated_at = NOW()
          WHERE id = $3
          RETURNING *`,
        [data.status, data.reason?.trim() || null, inv.id],
      );
      await pool.query(
        `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, country_code)
         VALUES ($1, 'update', 'invoice', $2, $3, $4)`,
        [
          req.user!.id,
          inv.id,
          JSON.stringify({ from: inv.status, to: data.status, reason: data.reason || null, invoiceNumber: inv.invoiceNumber }),
          (inv as any).countryCode || null,
        ],
      ).catch(() => {});
      res.json(rows[0] || inv);
    } catch (e: any) {
      if (e?.name === "ZodError") return res.status(400).json({ message: e.errors?.[0]?.message || "Invalid status" });
      res.status(500).json({ message: e.message || "Failed to update invoice status" });
    }
  });

  // ── Financial overview ────────────────────────────────────────────────────
  app.get("/api/admin/financial/providers-overview", authenticateToken, requireAdmin, requirePermission(PERMISSIONS.PAYMENTS_VIEW), async (req: AuthRequest, res: Response) => {
    try {
      const countryFilter = listingCountryFilter(req.user!, req.query as any);
      const cc = countryFilter ?? null;
      const page  = Math.max(1, parseInt((req.query.page  as string) || "1",  10));
      const limit = Math.min(200, Math.max(1, parseInt((req.query.limit as string) || "50", 10)));
      const offset = (page - 1) * limit;

      const [{ rows }, { rows: countRows }] = await Promise.all([
        pool.query(`
        SELECT
          p.id AS provider_id,
          COALESCE(NULLIF(TRIM(COALESCE(u.first_name,'') || ' ' || COALESCE(u.last_name,'')), ''), p.clinic_name, 'Unknown') AS provider_name,
          u.email AS provider_email,
          p.country_code AS country_code,
          p.provider_type AS provider_type,
          COALESCE((
            SELECT SUM(COALESCE(pe.total_amount, 0))
            FROM provider_earnings pe
            LEFT JOIN appointments ea ON ea.id = pe.appointment_id
            WHERE pe.provider_id = p.id
              AND (ea.payment_status IN ('completed', 'paid') OR ea.status = 'completed')
          ), 0) AS gross_revenue,
          COALESCE((
            SELECT SUM(COALESCE(pe.platform_fee, 0))
            FROM provider_earnings pe
            LEFT JOIN appointments ea ON ea.id = pe.appointment_id
            WHERE pe.provider_id = p.id
              AND (ea.payment_status IN ('completed', 'paid') OR ea.status = 'completed')
          ), 0) AS total_platform_fees,
          COALESCE(SUM(CASE WHEN pay.refunded_amount > 0 AND a.total_amount::numeric > 0 THEN ROUND(pay.refunded_amount::numeric, 4) ELSE 0 END), 0) AS total_refunds,
          0 AS total_promo_discount,
          COALESCE((
            SELECT SUM(COALESCE(pe.provider_net_earnings_amount_usd, 0))
            FROM provider_earnings pe
            LEFT JOIN appointments ea ON ea.id = pe.appointment_id
            WHERE pe.provider_id = p.id
              AND (ea.payment_status IN ('completed', 'paid') OR ea.status = 'completed')
          ), 0) AS net_earnings,
          COALESCE((SELECT SUM(COALESCE(pe.gross_provider_payout_usd, 0))
                    FROM provider_earnings pe
                    LEFT JOIN appointments ea ON ea.id = pe.appointment_id
                    WHERE pe.provider_id = p.id), 0) AS settlement_gross_provider_payout,
          COALESCE((SELECT SUM(COALESCE(pe.tax_pass_through_amount_usd, 0))
                    FROM provider_earnings pe
                    LEFT JOIN appointments ea ON ea.id = pe.appointment_id
                    WHERE pe.provider_id = p.id), 0) AS settlement_tax_pass_through,
          0 AS settlement_cash_platform_fee,
          COALESCE((SELECT SUM(COALESCE(pe.settlement_amount_usd, 0))
                    FROM provider_earnings pe
                    LEFT JOIN appointments ea ON ea.id = pe.appointment_id
                    WHERE pe.provider_id = p.id), 0) AS settlement_final_amount,
          COUNT(CASE WHEN a.status = 'completed' THEN 1 END) AS completed_appointments,
          COUNT(CASE WHEN a.status IN ('cancelled', 'no_show') THEN 1 END) AS cancelled_appointments,
          COUNT(a.id) AS total_appointments,
          MAX(a.date) AS last_appointment_date,
          COALESCE((
            SELECT SUM(COALESCE(pe.settlement_amount_usd, pe.provider_net_earnings_amount_usd, 0))
            FROM provider_earnings pe
            LEFT JOIN appointments ea ON ea.id = pe.appointment_id
            WHERE pe.provider_id = p.id
              AND pe.status = 'pending'
              AND (ea.payment_status IN ('completed', 'paid') OR ea.status = 'completed')
          ), 0) AS pending_payout,
          COALESCE((SELECT COALESCE(SUM(pr2.amount::numeric), 0) FROM payout_requests pr2 WHERE pr2.provider_id = p.id AND pr2.status = 'paid'), 0) AS paid_payout
        FROM providers p
        JOIN users u ON u.id = p.user_id
        LEFT JOIN appointments a ON a.provider_id = p.id
        LEFT JOIN payments pay ON pay.appointment_id = a.id
        LEFT JOIN provider_wallets pw ON pw.provider_id = p.id
        WHERE ($1::text IS NULL OR p.country_code::text = $1)
        GROUP BY p.id, u.first_name, u.last_name, u.email, p.clinic_name, p.country_code, p.provider_type, pw.available_balance
        ORDER BY gross_revenue DESC
        LIMIT $2 OFFSET $3
      `, [cc, limit, offset]),
        pool.query<{ total: string }>(
          `SELECT COUNT(DISTINCT p.id) AS total
           FROM providers p
           WHERE ($1::text IS NULL OR p.country_code::text = $1)`,
          [cc],
        ),
      ]);
      const total = Number(countRows[0]?.total ?? 0);
      const currency_note = "All monetary values are stored and returned in USD (canonical currency). Use /api/currency/rates to convert for display.";
      res.json({ providers: rows, total, page, limit, totalPages: Math.ceil(total / limit), currency_note });
    } catch (err) {
      console.error("financial-overview error:", err);
      res.status(500).json({ message: "Failed to fetch financial overview" });
    }
  });

  app.get("/api/admin/financial/providers/:providerId/detail", authenticateToken, requireAdmin, requirePermission(PERMISSIONS.PAYMENTS_VIEW), async (req: AuthRequest, res: Response) => {
    try {
      const { providerId } = req.params;

      const [providerRow, summaryRow, monthlyRows, visitTypeRows, earningRows, walletRow, paidPayoutRow] = await Promise.all([
        // Provider + user info via JOIN
        pool.query(`
          SELECT p.id, u.first_name, u.last_name, u.email, u.phone,
                 COALESCE(u.profile_image_url, u.avatar_url) AS avatar_url,
                 p.provider_type, p.country_code::text AS country_code,
                 p.status
          FROM providers p
          JOIN users u ON u.id = p.user_id
          WHERE p.id = $1
          LIMIT 1
        `, [providerId]),

        // Summary aggregates
        pool.query(`
          SELECT
            COUNT(CASE WHEN a.status = 'completed' THEN 1 END)::text AS completed_count,
            COUNT(CASE WHEN a.status IN ('cancelled','no_show') THEN 1 END)::text AS cancelled_count,
            COUNT(CASE WHEN a.status IN ('confirmed','pending','in_progress') THEN 1 END)::text AS active_count,
             COALESCE((
               SELECT SUM(COALESCE(pe.total_amount, 0))
               FROM provider_earnings pe
               LEFT JOIN appointments ea ON ea.id = pe.appointment_id
               WHERE pe.provider_id = $1
                 AND (ea.payment_status IN ('completed', 'paid') OR ea.status = 'completed')
             ), 0)::text AS gross_revenue,
             COALESCE((
               SELECT SUM(COALESCE(pe.platform_fee, 0))
               FROM provider_earnings pe
               LEFT JOIN appointments ea ON ea.id = pe.appointment_id
               WHERE pe.provider_id = $1
                 AND (ea.payment_status IN ('completed', 'paid') OR ea.status = 'completed')
             ), 0)::text AS platform_fees,
             COALESCE(SUM(CASE WHEN pay.status IN ('paid','partially_refunded','refunded','disputed') AND a.total_amount::numeric > 0 THEN ROUND(COALESCE(a.promo_discount::numeric,0) / a.total_amount::numeric * ${safeTotalUsdSql("a")}, 4) ELSE 0 END), 0)::text AS promo_discounts,
             COALESCE(SUM(CASE WHEN pay.status IN ('paid','partially_refunded','refunded','disputed') AND a.total_amount::numeric > 0 THEN ROUND(COALESCE(a.tax_amount::numeric,0) / a.total_amount::numeric * ${safeTotalUsdSql("a")}, 4) ELSE 0 END), 0)::text AS tax_collected,
             COALESCE(SUM(CASE WHEN pay.refunded_amount > 0 THEN pay.refunded_amount::numeric ELSE 0 END), 0)::text AS refunds_issued,
             COALESCE((
               SELECT SUM(COALESCE(pe.provider_net_earnings_amount_usd, 0))
               FROM provider_earnings pe
               LEFT JOIN appointments ea ON ea.id = pe.appointment_id
               WHERE pe.provider_id = $1
                 AND (ea.payment_status IN ('completed', 'paid') OR ea.status = 'completed')
             ), 0)::text AS net_earnings,
             COALESCE((
               SELECT COUNT(*)
               FROM provider_earnings pe
               LEFT JOIN appointments ea ON ea.id = pe.appointment_id
               WHERE pe.provider_id = $1
                 AND pe.status = 'pending'
                 AND (ea.payment_status IN ('completed', 'paid') OR ea.status = 'completed')
             ), 0)::text AS pending_records
          FROM appointments a
           LEFT JOIN payments pay ON pay.appointment_id = a.id
          WHERE a.provider_id = $1
        `, [providerId]),

        // Monthly breakdown (last 13 months)
        pool.query(`
          SELECT
            TO_CHAR(a.date::date, 'YYYY-MM') AS month,
            COUNT(CASE WHEN a.status = 'completed' THEN 1 END)::text AS completed,
            COUNT(CASE WHEN a.status IN ('cancelled','no_show') THEN 1 END)::text AS cancelled,
             COALESCE(SUM(CASE
               WHEN (a.payment_status IN ('completed', 'paid') OR a.status = 'completed')
               THEN COALESCE(pe.total_amount, 0)
               ELSE 0
             END), 0)::text AS gross_revenue,
             COALESCE(SUM(CASE
               WHEN (a.payment_status IN ('completed', 'paid') OR a.status = 'completed')
               THEN COALESCE(pe.platform_fee, 0)
               ELSE 0
             END), 0)::text AS platform_fees,
             COALESCE(SUM(CASE
               WHEN (a.payment_status IN ('completed', 'paid') OR a.status = 'completed')
               THEN COALESCE(pe.provider_net_earnings_amount_usd, 0)
               ELSE 0
             END), 0)::text AS net_earnings
          FROM appointments a
           LEFT JOIN provider_earnings pe ON pe.appointment_id = a.id
          WHERE a.provider_id = $1
            AND a.date::date >= (CURRENT_DATE - INTERVAL '13 months')
          GROUP BY TO_CHAR(a.date::date, 'YYYY-MM')
          ORDER BY month ASC
        `, [providerId]),

        // By visit type
        pool.query(`
          SELECT
            a.visit_type,
            COUNT(CASE WHEN a.status = 'completed' THEN 1 END)::text AS completed,
             COALESCE(SUM(CASE
               WHEN (a.payment_status IN ('completed', 'paid') OR a.status = 'completed')
               THEN COALESCE(pe.provider_net_earnings_amount_usd, 0)
               ELSE 0
             END), 0)::text AS net_earnings
          FROM appointments a
           LEFT JOIN provider_earnings pe ON pe.appointment_id = a.id
          WHERE a.provider_id = $1
          GROUP BY a.visit_type
           ORDER BY net_earnings DESC
        `, [providerId]),

        // Earnings records (completed appointments treated as earnings)
        // Use the actual provider_earnings.status / paid_at / payout_reference
        // so the UI shows Paid for earnings that have already been settled.
        pool.query(`
          SELECT
            a.id,
            COALESCE(pe.status, 'pending') AS status,
            pe.provider_net_earnings_amount_usd::text AS provider_net_earnings_usd,
            COALESCE(pe.platform_fee::text,
              CASE WHEN a.total_amount::numeric > 0 THEN ROUND(COALESCE(a.platform_fee_amount::numeric,0) / a.total_amount::numeric * ${safeTotalUsdSql("a")}, 4) ELSE 0 END::text
            ) AS platform_fee,
            COALESCE(pe.total_amount::text, ${safeTotalUsdSql("a")}::text) AS total_amount,
            COALESCE(a.booking_currency, a.display_currency, CASE COALESCE(a.country_code::text, pr.country_code::text) WHEN 'IR' THEN 'IRR' WHEN 'HU' THEN 'HUF' ELSE 'USD' END) AS booking_currency,
            a.total_amount::text AS booking_total_amount,
            a.final_total_usd::text AS booking_final_total_usd,
            a.exchange_rate_used::text AS booking_exchange_rate_used,
            a.created_at,
            pe.paid_at,
            pe.payout_reference,
            a.appointment_number,
            a.date AS appointment_date,
            COALESCE(a.visit_type, 'online') AS visit_type,
            s.name AS service_name,
            COALESCE(a.promo_discount, '0')::text AS promo_discount,
            COALESCE(a.tax_amount, '0')::text AS tax_amount
          FROM appointments a
          LEFT JOIN providers pr ON pr.id = a.provider_id
          LEFT JOIN services s ON s.id = a.service_id
          LEFT JOIN provider_earnings pe ON pe.appointment_id = a.id
          WHERE a.provider_id = $1
            AND (a.payment_status IN ('completed', 'paid') OR a.status = 'completed')
            AND pe.id IS NOT NULL
           ORDER BY a.date DESC
        `, [providerId]),

        // Wallet balance
        pool.query(`
           SELECT COALESCE(SUM(COALESCE(pe.settlement_amount_usd, pe.provider_net_earnings_amount_usd, 0)), 0)::text AS pending_payout
           FROM provider_earnings pe
           LEFT JOIN appointments a ON a.id = pe.appointment_id
           WHERE pe.provider_id = $1
             AND pe.status = 'pending'
             AND (a.payment_status IN ('completed', 'paid') OR a.status = 'completed')
        `, [providerId]),

        // Paid payouts total
        pool.query(`
          SELECT
            COALESCE(SUM(pr.amount::numeric), 0)::text AS paid_payout,
            COUNT(*)::text AS paid_records
          FROM payout_requests pr
          WHERE pr.provider_id = $1 AND pr.status = 'paid'
        `, [providerId]),
      ]);

      if (!providerRow.rows[0]) {
        return res.status(404).json({ message: "Provider not found" });
      }

      if (!canAccessCountry(req.user!, providerRow.rows[0].country_code)) {
        return res.status(404).json({ message: "Provider not found" });
      }

      const p = providerRow.rows[0];
      const s = summaryRow.rows[0] ?? {};
      const wallet = walletRow.rows[0];
      const paidPayout = paidPayoutRow.rows[0];

      res.json({
        provider: {
          id:            p.id,
          first_name:    p.first_name ?? "",
          last_name:     p.last_name ?? "",
          email:         p.email ?? "",
          phone:         p.phone ?? null,
          avatar_url:    p.avatar_url ?? null,
          provider_type: p.provider_type ?? "",
          country_code:  p.country_code ?? null,
          is_verified:   p.status === "approved" || p.status === "active",
        },
        summary: {
          completed_count:  s.completed_count  ?? "0",
          cancelled_count:  s.cancelled_count  ?? "0",
          active_count:     s.active_count     ?? "0",
          gross_revenue:    s.gross_revenue    ?? "0",
          platform_fees:    s.platform_fees    ?? "0",
          promo_discounts:  s.promo_discounts  ?? "0",
          tax_collected:    s.tax_collected    ?? "0",
          refunds_issued:   s.refunds_issued   ?? "0",
          net_earnings:     s.net_earnings     ?? "0",
          pending_payout:   wallet?.pending_payout  ?? "0",
          paid_payout:      paidPayout?.paid_payout ?? "0",
          pending_records:  s.pending_records  ?? "0",
          paid_records:     paidPayout?.paid_records ?? "0",
        },
        monthly:     monthlyRows.rows,
        byVisitType: visitTypeRows.rows,
        earnings:    earningRows.rows,
      });
    } catch (err) {
      console.error("financial-detail error:", err);
      res.status(500).json({ message: "Failed to fetch provider financial detail" });
    }
  });

  app.post("/api/admin/financial/providers/:providerId/mark-paid", authenticateToken, requireAdmin, requirePermission(PERMISSIONS.PAYMENTS_MANAGE), async (req: AuthRequest, res: Response) => {
    try {
      const { providerId } = req.params;
      const { payoutRequestId, paymentReference, payoutReference, notes, earningIds } = req.body || {};

      // If earningIds is provided (from Provider Financial Reports detail table)
      if (Array.isArray(earningIds) && earningIds.length > 0) {
        const ref = payoutReference || paymentReference || "Manual admin settlement";
        const result = await pool.query(
          `UPDATE provider_earnings
           SET status = 'paid', paid_at = NOW(), payout_reference = $1, paid_by_user_id = $2
           WHERE provider_id = $3 AND id = ANY($4::uuid[])
           RETURNING id`,
          [ref, req.user!.id, providerId, earningIds],
        );
        pool.query(
          `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, country_code)
           VALUES ($1, 'earnings_marked_paid', 'provider_earnings', $2, $3, $4)`,
          [req.user!.id, providerId, JSON.stringify({ earningIds, count: result.rowCount, reference: ref }), req.user!.countryCode ?? null]
        ).catch(() => {});
        return res.json({ ok: true, markedCount: result.rowCount });
      }

      if (!payoutRequestId) return res.status(400).json({ message: "payoutRequestId or earningIds required" });
      const { rows } = await pool.query(
        `SELECT pr.id, pr.provider_id, pr.status, p.country_code AS provider_country_code
         FROM payout_requests pr
         JOIN providers p ON p.id = pr.provider_id
         WHERE pr.id = $1 AND pr.provider_id = $2`,
        [payoutRequestId, providerId],
      );
      if (!rows[0]) return res.status(404).json({ message: "Payout request not found" });
      if (!canAccessCountry(req.user!, rows[0].provider_country_code)) {
        return res.status(404).json({ message: "Payout request not found" });
      }
      const client = await pool.connect();
      let transition: Awaited<ReturnType<typeof transitionProviderPayout>>;
      try {
        await client.query("BEGIN");
        transition = await transitionProviderPayout(
          client,
          payoutRequestId,
          "paid",
          req.user!.id,
          { paymentReference: paymentReference || payoutReference || null, adminNote: notes || null },
        );
        await client.query("COMMIT");
      } catch (transitionError) {
        await client.query("ROLLBACK").catch(() => {});
        throw transitionError;
      } finally {
        client.release();
      }
      pool.query(
        `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, country_code)
         VALUES ($1, 'payout_marked_paid', 'payout_request', $2, $3, $4)`,
        [req.user!.id, payoutRequestId, JSON.stringify({ providerId, amount: transition.amountUsd, paymentReference: paymentReference || payoutReference }), req.user!.countryCode ?? null]
      ).catch(() => {});
      res.json({ ok: true, payout: transition.row, changed: transition.changed });
    } catch (err: any) {
      console.error("mark-paid error:", err);
      res.status(500).json({ message: "Failed to mark paid" });
    }
  });

  app.get("/api/admin/financial/providers/:providerId/export-csv", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const { providerId } = req.params;
      const { rows } = await pool.query(`
        SELECT
          a.appointment_number,
          a.date AS appointment_date,
          COALESCE(a.visit_type, 'online') AS visit_type,
          s.name AS service_name,
          COALESCE(pe.total_amount::text, ${safeTotalUsdSql("a")}::text) AS gross_revenue_usd,
          COALESCE(pe.platform_fee::text, '0') AS platform_fee_usd,
          COALESCE(pe.provider_net_earnings_amount_usd::text, '0') AS net_earnings_usd,
          COALESCE(pe.status, 'pending') AS payout_status,
          pe.paid_at,
          pe.payout_reference
        FROM appointments a
        LEFT JOIN services s ON s.id = a.service_id
        LEFT JOIN provider_earnings pe ON pe.appointment_id = a.id
        WHERE a.provider_id = $1
          AND (a.payment_status IN ('completed', 'paid') OR a.status = 'completed')
          AND pe.id IS NOT NULL
        ORDER BY a.date DESC
      `, [providerId]);

      const csv = toCsv(rows, ["appointment_number", "appointment_date", "visit_type", "service_name", "gross_revenue_usd", "platform_fee_usd", "net_earnings_usd", "payout_status", "paid_at", "payout_reference"]);
      res.setHeader("Content-Type", "text/csv");
      res.setHeader("Content-Disposition", `attachment; filename=provider-${providerId}-earnings.csv`);
      res.send("# All amounts in USD (canonical currency)\n" + csv);
    } catch (err) {
      console.error("provider-export-csv error:", err);
      res.status(500).json({ message: "Failed to export provider CSV" });
    }
  });

  app.get("/api/admin/financial/export-csv", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const countryFilter = listingCountryFilter(req.user!, req.query as any);
      const cc = countryFilter ?? null;
      const { rows } = await pool.query(`
        SELECT
          p.id AS provider_id,
          COALESCE(NULLIF(TRIM(COALESCE(u.first_name,'') || ' ' || COALESCE(u.last_name,'')), ''), p.clinic_name, 'Unknown') AS provider_name,
          p.country_code,
          SUM(CASE WHEN (a.payment_status IN ('completed', 'paid') OR a.status = 'completed') THEN ${safeTotalUsdSql("a")} ELSE 0 END) AS gross_revenue,
          SUM(CASE WHEN (a.payment_status IN ('completed', 'paid') OR a.status = 'completed') AND a.total_amount::numeric > 0 THEN ROUND(COALESCE(a.platform_fee_amount::numeric, 0) / a.total_amount::numeric * ${safeTotalUsdSql("a")}, 4) ELSE 0 END) AS platform_fees,
          SUM(CASE WHEN (a.payment_status IN ('completed', 'paid') OR a.status = 'completed') AND a.total_amount::numeric > 0 THEN ROUND(COALESCE(a.refund_amount::numeric, 0) / a.total_amount::numeric * ${safeTotalUsdSql("a")}, 4) ELSE 0 END) AS total_refunds,
          COUNT(CASE WHEN a.status = 'completed' THEN 1 END) AS completed_appointments
        FROM providers p
        JOIN users u ON u.id = p.user_id
        LEFT JOIN appointments a ON a.provider_id = p.id
        WHERE ($1::text IS NULL OR p.country_code::text = $1)
        GROUP BY p.id, u.first_name, u.last_name, p.clinic_name, p.country_code
        ORDER BY gross_revenue DESC
      `, [cc]);

      const csv = toCsv(rows, ["provider_id","provider_name","country_code","gross_revenue","platform_fees","total_refunds","completed_appointments"]);
      res.setHeader("Content-Type", "text/csv");
      res.setHeader("Content-Disposition", "attachment; filename=financial-overview.csv");
      res.send("# All amounts in USD (canonical currency)\n" + csv);
    } catch (err) {
      console.error("export-csv error:", err);
      res.status(500).json({ message: "Failed to export" });
    }
  });

  app.get("/api/admin/financial/reconciliation", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const countryFilter = listingCountryFilter(req.user!, req.query as any);
      const cc = countryFilter ?? null;
      const [revRow, feeRow, refundRow, payoutRow, pendPayoutRow, walletRow] = await Promise.all([
        pool.query(`SELECT COALESCE(SUM(${safeTotalUsdSql()}), 0) AS v FROM appointments WHERE (payment_status='completed' OR status='completed') AND payment_status NOT IN ('refunded','failed') AND ($1::text IS NULL OR country_code::text=$1)`, [cc]),
        pool.query(`SELECT COALESCE(SUM(CASE WHEN total_amount::numeric > 0 THEN ROUND(COALESCE(platform_fee_amount::numeric,0) / total_amount::numeric * ${safeTotalUsdSql()}, 4) ELSE 0 END), 0) AS v FROM appointments WHERE (payment_status='completed' OR status='completed') AND payment_status NOT IN ('refunded','failed') AND ($1::text IS NULL OR country_code::text=$1)`, [cc]),
        pool.query(`SELECT COALESCE(SUM(CASE WHEN total_amount::numeric > 0 THEN ROUND(COALESCE(refund_amount::numeric,0) / total_amount::numeric * ${safeTotalUsdSql()}, 4) ELSE 0 END), 0) AS v FROM appointments WHERE payment_status='refunded' AND ($1::text IS NULL OR country_code::text=$1)`, [cc]),
        pool.query(`SELECT COALESCE(SUM(pr.amount::numeric), 0) AS v FROM payout_requests pr JOIN providers p ON p.id=pr.provider_id WHERE pr.status='paid' AND ($1::text IS NULL OR p.country_code::text=$1)`, [cc]),
        pool.query(`SELECT COALESCE(SUM(pr.amount::numeric), 0) AS v FROM payout_requests pr JOIN providers p ON p.id=pr.provider_id WHERE pr.status IN ('pending','approved') AND ($1::text IS NULL OR p.country_code::text=$1)`, [cc]),
        pool.query(`SELECT COALESCE(SUM(w.balance::numeric), 0) AS v FROM wallets w JOIN users u ON u.id=w.user_id WHERE u.role='patient' AND ($1::text IS NULL OR u.country_code::text=$1)`, [cc]),
      ]);
      const grossRevenue     = Number(revRow.rows[0].v);
      const platformFees     = Number(feeRow.rows[0].v);
      const totalRefunds     = Number(refundRow.rows[0].v);
      const paidPayouts      = Number(payoutRow.rows[0].v);
      const pendingPayouts   = Number(pendPayoutRow.rows[0].v);
      const patientWallets   = Number(walletRow.rows[0].v);

      res.json({
        grossRevenue:    round2(grossRevenue),
        platformFees:    round2(platformFees),
        netRevenue:      round2(grossRevenue - platformFees),
        totalRefunds:    round2(totalRefunds),
        netAfterRefunds: round2(grossRevenue - platformFees - totalRefunds),
        paidPayouts:     round2(paidPayouts),
        pendingPayouts:  round2(pendingPayouts),
        patientWallets:  round2(patientWallets),
        retainedRevenue: round2(platformFees - paidPayouts),
        currency_note:   "All values are in USD (canonical storage currency).",
      });
    } catch (err) {
      console.error("reconciliation error:", err);
      res.status(500).json({ message: "Failed to compute reconciliation" });
    }
  });

  // ── Provider earnings / payout requests ───────────────────────────────────
  app.get("/api/admin/earnings", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const countryFilter = listingCountryFilter(req.user!, req.query as any);
      const params: any[] = countryFilter ? [countryFilter] : [];
      const { rows } = await pool.query(`
        SELECT pe.*,
               pe.provider_net_earnings_amount_usd AS provider_net_earnings_usd,
               u.first_name, u.last_name, u.email,
               p.provider_type, p.country_code
               ,COALESCE((SELECT SUM(COALESCE(pe.gross_provider_payout_usd, 0))
                          FROM provider_earnings pe
                          LEFT JOIN appointments ea ON ea.id = pe.appointment_id
                          WHERE pe.provider_id = p.id
                            AND COALESCE(pe.payment_method, ea.payment_method, 'card')
                                  NOT IN ('cash', 'bank_transfer')), 0) AS gross_provider_payout_usd
               ,COALESCE((SELECT SUM(COALESCE(pe.tax_pass_through_amount_usd, 0))
                          FROM provider_earnings pe
                          LEFT JOIN appointments ea ON ea.id = pe.appointment_id
                          WHERE pe.provider_id = p.id
                            AND COALESCE(pe.payment_method, ea.payment_method, 'card')
                                  NOT IN ('cash', 'bank_transfer')), 0) AS tax_pass_through_usd
               ,0 AS cash_platform_fee_deductions_usd
               ,COALESCE((SELECT SUM(COALESCE(pe.settlement_amount_usd, 0))
                          FROM provider_earnings pe
                          LEFT JOIN appointments ea ON ea.id = pe.appointment_id
                          WHERE pe.provider_id = p.id
                            AND COALESCE(pe.payment_method, ea.payment_method, 'card')
                                  NOT IN ('cash', 'bank_transfer')), 0) AS settlement_amount_usd
        FROM provider_earnings pe
        JOIN providers p ON p.id = pe.provider_id
        JOIN users u ON u.id = p.user_id
        ${countryFilter ? "WHERE p.country_code::text = $1" : ""}
        ORDER BY pe.created_at DESC LIMIT 500
      `, params);
      res.json(rows);
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });

  app.get("/api/admin/payout-requests", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const status = req.query.status as string | undefined;
      const countryFilter = listingCountryFilter(req.user!, req.query as any);
      const canManagePayments =
        req.user!.role === "admin" ||
        req.user!.role === "global_admin" ||
        (await loadUserPermissions(req.user!.id)).perms.has(PERMISSIONS.PAYMENTS_MANAGE);
      const conds: string[] = [];
      const params: any[] = [];
      let pi = 1;
      if (status) { conds.push(`pr.status = $${pi++}`); params.push(status); }
      if (countryFilter) { conds.push(`p.country_code::text = $${pi++}`); params.push(countryFilter); }
      const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
      const { rows } = await pool.query(`
        SELECT pr.*,
               p.id AS provider_id,
               p.provider_type,
               p.country_code::text AS country_code,
               p.clinic_name,
               u.id AS provider_user_id,
               u.first_name,
               u.last_name,
               u.email AS provider_email,
               ru.first_name AS reviewed_by_first_name,
               ru.last_name AS reviewed_by_last_name,
               ru.email AS reviewed_by_email,
               pba.payment_rail AS bank_payment_rail,
               COALESCE(pba.payout_currency, CASE p.country_code::text WHEN 'IR' THEN 'IRR' WHEN 'HU' THEN 'HUF' ELSE 'USD' END) AS bank_payout_currency,
               pba.bank_name AS verified_bank_name,
               pba.account_holder AS verified_account_holder,
               pba.iban_number AS bank_iban_number,
               pba.swift_code AS bank_swift_code,
               pba.routing_number AS bank_routing_number,
               pba.account_number AS bank_account_number,
               COALESCE(pr.gross_amount_usd, pr.amount) AS gross_settlement_amount_usd,
               COALESCE(pr.tax_pass_through_amount_usd, 0) AS tax_pass_through_settlement_usd,
                GREATEST(
                  0,
                  COALESCE(pr.cash_platform_fee_deduction_usd, 0)
                  - COALESCE(pr.cash_platform_tax_deduction_usd, 0)
                  - COALESCE(pr.cash_commission_deduction_usd, 0)
                ) AS cash_platform_fee_settlement_usd,
                COALESCE(pr.cash_platform_tax_deduction_usd, 0) AS cash_platform_tax_settlement_usd,
                COALESCE(pr.cash_commission_deduction_usd, 0) AS cash_commission_settlement_usd,
                COALESCE(pr.cash_platform_fee_deduction_usd, 0) AS cash_total_deduction_usd,
               COALESCE(pr.settlement_amount_usd, pr.amount) AS final_settlement_amount_usd
        FROM payout_requests pr
        JOIN providers p ON p.id = pr.provider_id
        JOIN users u ON u.id = p.user_id
         LEFT JOIN users ru ON ru.id = pr.reviewed_by
         LEFT JOIN provider_bank_accounts pba
           ON pba.provider_id = pr.provider_id
          AND pba.status = 'active'
          AND pba.is_verified = TRUE
        ${where}
        ORDER BY pr.created_at DESC LIMIT 200
      `, params);
      res.json(rows.map((row) => ({
        ...row,
        bank_iban_number: canManagePayments
          ? row.bank_iban_number
          : (row.bank_iban_number ? maskAccountValue(row.bank_iban_number) : null),
        bank_swift_code: canManagePayments ? row.bank_swift_code : null,
        bank_routing_number: canManagePayments
          ? row.bank_routing_number
          : (row.bank_routing_number ? maskAccountValue(row.bank_routing_number) : null),
        bank_account_number: canManagePayments
          ? row.bank_account_number
          : (row.bank_account_number ? maskAccountValue(row.bank_account_number) : null),
        provider_name: [row.first_name, row.last_name].filter(Boolean).join(" ") || row.clinic_name || "Unknown provider",
        reviewed_by_name: [row.reviewed_by_first_name, row.reviewed_by_last_name].filter(Boolean).join(" ") || null,
        requested_amount_usd: row.amount,
        requested_amount_local: row.display_amount,
        requested_currency: row.display_currency || row.currency || "USD",
        request_exchange_rate: row.exchange_rate_used,
        service_earnings_usd: round2(Number(row.gross_settlement_amount_usd || 0) - Number(row.tax_pass_through_settlement_usd || 0)),
      })));
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });

  // Cash/bank-transfer platform-fee settlement report. Values come from the
  // immutable provider-earning snapshots, not recalculated appointments.
  app.get("/api/admin/cash-fee-settlements", authenticateToken, requireAdmin, requirePermission(PERMISSIONS.PAYMENTS_VIEW), async (req: AuthRequest, res: Response) => {
    try {
      const countryFilter = listingCountryFilter(req.user!, req.query as any);
      const params: any[] = [];
      const conditions = [`pe.payment_method IN ('cash', 'bank_transfer')`];
      let i = 1;
      if (countryFilter) { conditions.push(`p.country_code::text = $${i++}`); params.push(countryFilter); }
      if (req.query.dateFrom) { conditions.push(`COALESCE(a.date::text, pe.created_at::date::text) >= $${i++}`); params.push(String(req.query.dateFrom)); }
      if (req.query.dateTo) { conditions.push(`COALESCE(a.date::text, pe.created_at::date::text) <= $${i++}`); params.push(String(req.query.dateTo)); }
      if (req.query.paymentMethod && ["cash", "bank_transfer"].includes(String(req.query.paymentMethod))) {
        conditions.push(`pe.payment_method = $${i++}`); params.push(String(req.query.paymentMethod));
      }
       if (req.query.status === "pending") conditions.push(`COALESCE(pe.cash_wallet_debit_applied_usd, 0) < COALESCE(pe.cash_platform_fee_deduction_usd, 0) + COALESCE(pe.cash_platform_tax_deduction_usd, 0) + COALESCE(pe.cash_commission_deduction_usd, 0)`);
       if (req.query.status === "applied") conditions.push(`COALESCE(pe.cash_wallet_debit_applied_usd, 0) >= COALESCE(pe.cash_platform_fee_deduction_usd, 0) + COALESCE(pe.cash_platform_tax_deduction_usd, 0) + COALESCE(pe.cash_commission_deduction_usd, 0)`);
       if (req.query.status === "reversed") conditions.push(`COALESCE(pe.cash_wallet_debit_reversed_usd, 0) > 0`);
      const { rows } = await pool.query(`
        SELECT pe.id, pe.provider_id, pe.appointment_id,
               COALESCE(NULLIF(TRIM(COALESCE(u.first_name,'') || ' ' || COALESCE(u.last_name,'')), ''), p.clinic_name, 'Unknown') AS provider_name,
               p.country_code::text AS country_code,
               a.appointment_number, a.date AS appointment_date, a.start_time,
               pe.payment_method,
               COALESCE(pe.service_earnings_amount_usd, 0)::numeric AS service_earnings_usd,
               COALESCE(pe.tax_pass_through_amount_usd, 0)::numeric AS tax_pass_through_usd,
               COALESCE(pe.gross_provider_payout_usd, 0)::numeric AS gross_provider_payout_usd,
               COALESCE(pe.cash_platform_fee_deduction_usd, 0)::numeric AS cash_platform_fee_deduction_usd,
               COALESCE(pe.cash_platform_tax_deduction_usd, 0)::numeric AS cash_platform_tax_deduction_usd,
               COALESCE(pe.cash_commission_deduction_usd, 0)::numeric AS cash_commission_deduction_usd,
                COALESCE(pe.cash_platform_fee_reversed_usd, 0)::numeric AS cash_platform_fee_reversed_usd,
                COALESCE(pe.cash_platform_tax_reversed_usd, 0)::numeric AS cash_platform_tax_reversed_usd,
                COALESCE(pe.cash_commission_reversed_usd, 0)::numeric AS cash_commission_reversed_usd,
               COALESCE(pe.cash_wallet_debit_applied_usd, 0)::numeric AS cash_wallet_debit_applied_usd,
               COALESCE(pe.cash_platform_fee_applied_usd, 0)::numeric AS cash_platform_fee_applied_usd,
               COALESCE(pe.settlement_amount_usd, 0)::numeric AS final_settlement_usd,
                CASE WHEN COALESCE(pe.cash_wallet_debit_reversed_usd, 0) >= COALESCE(pe.cash_wallet_debit_applied_usd, 0) AND COALESCE(pe.cash_wallet_debit_applied_usd, 0) > 0 THEN 'reversed'
                     WHEN COALESCE(pe.cash_wallet_debit_applied_usd, 0) >= COALESCE(pe.cash_platform_fee_deduction_usd, 0) + COALESCE(pe.cash_platform_tax_deduction_usd, 0) + COALESCE(pe.cash_commission_deduction_usd, 0)
                    THEN 'applied' ELSE 'pending' END AS deduction_status,
               pe.cash_platform_fee_payout_request_id AS payout_request_id,
               pe.created_at
        FROM provider_earnings pe
        JOIN providers p ON p.id = pe.provider_id
        JOIN users u ON u.id = p.user_id
        LEFT JOIN appointments a ON a.id = pe.appointment_id
        WHERE ${conditions.join(" AND ")}
        ORDER BY pe.created_at DESC
        LIMIT 2000
      `, params);
      res.json(rows);
    } catch (err: any) {
      console.error("[GET /api/admin/cash-fee-settlements]", err);
      res.status(500).json({ message: "Failed to load cash-fee settlements" });
    }
  });

  app.get("/api/admin/cash-fee-settlements/export", authenticateToken, requireAdmin, requirePermission(PERMISSIONS.PAYMENTS_VIEW), async (req: AuthRequest, res: Response) => {
    try {
      const countryFilter = listingCountryFilter(req.user!, req.query as any);
      const params: any[] = [];
      const conditions = [`pe.payment_method IN ('cash', 'bank_transfer')`];
      let i = 1;
      if (countryFilter) { conditions.push(`p.country_code::text = $${i++}`); params.push(countryFilter); }
      if (req.query.dateFrom) { conditions.push(`COALESCE(a.date::text, pe.created_at::date::text) >= $${i++}`); params.push(String(req.query.dateFrom)); }
      if (req.query.dateTo) { conditions.push(`COALESCE(a.date::text, pe.created_at::date::text) <= $${i++}`); params.push(String(req.query.dateTo)); }
      if (req.query.paymentMethod && ["cash", "bank_transfer"].includes(String(req.query.paymentMethod))) {
        conditions.push(`pe.payment_method = $${i++}`); params.push(String(req.query.paymentMethod));
      }
       if (req.query.status === "pending") conditions.push(`COALESCE(pe.cash_wallet_debit_applied_usd, 0) < COALESCE(pe.cash_platform_fee_deduction_usd, 0) + COALESCE(pe.cash_platform_tax_deduction_usd, 0) + COALESCE(pe.cash_commission_deduction_usd, 0)`);
       if (req.query.status === "applied") conditions.push(`COALESCE(pe.cash_wallet_debit_applied_usd, 0) >= COALESCE(pe.cash_platform_fee_deduction_usd, 0) + COALESCE(pe.cash_platform_tax_deduction_usd, 0) + COALESCE(pe.cash_commission_deduction_usd, 0)`);
       if (req.query.status === "reversed") conditions.push(`COALESCE(pe.cash_wallet_debit_reversed_usd, 0) > 0`);
      const { rows } = await pool.query(`
        SELECT pe.provider_id, COALESCE(NULLIF(TRIM(COALESCE(u.first_name,'') || ' ' || COALESCE(u.last_name,'')), ''), p.clinic_name, 'Unknown') AS provider_name,
               p.country_code::text AS country_code, pe.appointment_id, a.appointment_number, a.date AS appointment_date,
               pe.payment_method, COALESCE(pe.service_earnings_amount_usd, 0) AS service_earnings_usd,
               COALESCE(pe.tax_pass_through_amount_usd, 0) AS tax_pass_through_usd,
               COALESCE(pe.gross_provider_payout_usd, 0) AS gross_provider_payout_usd,
               COALESCE(pe.cash_platform_fee_deduction_usd, 0) AS cash_platform_fee_deduction_usd,
               COALESCE(pe.cash_platform_tax_deduction_usd, 0) AS cash_platform_tax_deduction_usd,
               COALESCE(pe.cash_commission_deduction_usd, 0) AS cash_commission_deduction_usd,
                COALESCE(pe.cash_platform_fee_reversed_usd, 0) AS cash_platform_fee_reversed_usd,
                COALESCE(pe.cash_platform_tax_reversed_usd, 0) AS cash_platform_tax_reversed_usd,
                COALESCE(pe.cash_commission_reversed_usd, 0) AS cash_commission_reversed_usd,
               COALESCE(pe.cash_wallet_debit_applied_usd, 0) AS cash_wallet_debit_applied_usd,
               COALESCE(pe.cash_platform_fee_applied_usd, 0) AS cash_platform_fee_applied_usd,
               COALESCE(pe.settlement_amount_usd, 0) AS final_settlement_usd,
                CASE WHEN COALESCE(pe.cash_wallet_debit_reversed_usd, 0) >= COALESCE(pe.cash_wallet_debit_applied_usd, 0) AND COALESCE(pe.cash_wallet_debit_applied_usd, 0) > 0 THEN 'reversed'
                     WHEN COALESCE(pe.cash_wallet_debit_applied_usd, 0) >= COALESCE(pe.cash_platform_fee_deduction_usd, 0) + COALESCE(pe.cash_platform_tax_deduction_usd, 0) + COALESCE(pe.cash_commission_deduction_usd, 0) THEN 'applied' ELSE 'pending' END AS deduction_status,
               pe.created_at
        FROM provider_earnings pe
        JOIN providers p ON p.id = pe.provider_id
        JOIN users u ON u.id = p.user_id
        LEFT JOIN appointments a ON a.id = pe.appointment_id
        WHERE ${conditions.join(" AND ")}
        ORDER BY pe.created_at DESC LIMIT 10000
      `, params);
       const csv = toCsv(rows, ["provider_id", "provider_name", "country_code", "appointment_id", "appointment_number", "appointment_date", "payment_method", "service_earnings_usd", "tax_pass_through_usd", "gross_provider_payout_usd", "cash_platform_fee_deduction_usd", "cash_platform_tax_deduction_usd", "cash_commission_deduction_usd", "cash_wallet_debit_applied_usd", "cash_platform_fee_applied_usd", "final_settlement_usd", "deduction_status", "created_at"]);
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", "attachment; filename=cash-fee-settlements.csv");
      res.send(csv);
    } catch (err: any) {
      res.status(500).json({ message: "Failed to export cash-fee settlements" });
    }
  });

  app.patch("/api/admin/payout-requests/:id", authenticateToken, requireAdmin, requirePermission(PERMISSIONS.PAYMENTS_MANAGE), async (req: AuthRequest, res: Response) => {
    const { status, paymentReference, notes, adminNote } = req.body as { status: string; paymentReference?: string; notes?: string; adminNote?: string };
    const validStatuses = ["approved", "paid", "rejected"];
    if (!validStatuses.includes(status)) {
      return res.status(400).json({ message: "status must be one of: approved, paid, rejected" });
    }
    try {
      const { rows: previewRows } = await pool.query(
        `SELECT pr.id, pr.provider_id, pr.status, p.country_code AS provider_country_code
         FROM payout_requests pr
         JOIN providers p ON p.id = pr.provider_id
         WHERE pr.id = $1`,
        [req.params.id],
      );
      if (!previewRows[0]) return res.status(404).json({ message: "Payout request not found" });
      const preview = previewRows[0];
      if (!canAccessCountry(req.user!, preview.provider_country_code)) {
        return res.status(404).json({ message: "Payout request not found" });
      }

      const client = await pool.connect();
      let transition: Awaited<ReturnType<typeof transitionProviderPayout>>;
      try {
        await client.query("BEGIN");
        transition = await transitionProviderPayout(
          client,
          req.params.id,
          status as "approved" | "paid" | "rejected",
          req.user!.id,
          {
            paymentReference: paymentReference ?? null,
            adminNote: adminNote ?? notes ?? null,
          },
        );
        await client.query("COMMIT");
      } catch (transitionError) {
        await client.query("ROLLBACK").catch(() => {});
        throw transitionError;
      } finally {
        client.release();
      }
      const payout = transition.row;
      const previousStatus = transition.previousStatus;

      pool.query(
        `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, country_code)
         VALUES ($1, 'payout_status_update', 'payout_request', $2, $3, $4)`,
        [req.user!.id, req.params.id, JSON.stringify({ status, paymentReference, prevStatus: previousStatus }), payout.country_code ?? preview.provider_country_code]
      ).catch(() => {});

      // Notify the provider via all channels (in-app + email + push) when payout status changes.
      if (previousStatus !== status && ["approved", "paid", "rejected"].includes(status)) {
        const eventKey = status === "approved" ? "payout.approved"
          : status === "paid" ? "payout.paid"
          : "payout.rejected" as const;
        const notifTitle = status === "approved" ? "Payout request approved"
          : status === "paid" ? "Payout sent"
          : "Payout request rejected";
        // Format the payout amount using the locked native snapshot first so the
        // notification matches the exact amount requested by the provider.
        const _payoutCurr = (payout as any).display_currency
          || countryCurrency((payout.country_code ?? preview.provider_country_code) as any)
          || "USD";
        let _fmtPayoutAmt = String(payout.amount ?? "");
        try {
          if ((payout as any).display_amount != null && (payout as any).display_currency) {
            _fmtPayoutAmt = formatLocal(Number((payout as any).display_amount), _payoutCurr as any);
          } else {
            const _payoutRates = await getRates();
            _fmtPayoutAmt = formatSync(Number(payout.amount), _payoutCurr, _payoutRates);
          }
        } catch {}
        const notifMsg = status === "approved"
          ? `Your payout request for ${_fmtPayoutAmt} has been approved and will be processed soon.`
          : status === "paid"
          ? `Your payout of ${_fmtPayoutAmt} has been sent successfully.`
          : notes ? `Your payout request was not approved: ${notes}` : "Your payout request was not approved.";
        pool.query(`SELECT user_id FROM providers WHERE id = $1`, [payout.provider_id])
          .then(async ({ rows }) => {
            if (!rows[0]) return;
            const { dispatchNotification } = await import("../../services/notification-dispatcher");
            return dispatchNotification({
              userId: rows[0].user_id,
              eventKey,
              title: notifTitle,
              body: notifMsg,
            });
          })
          .catch((e: Error) => console.warn("[payout-notify] failed:", e.message));
      }

      res.json({ ...payout, changed: transition.changed });
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.get("/api/admin/provider-wallets", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const countryFilter = listingCountryFilter(req.user!, req.query as any);
      const search = (req.query.search as string || "").trim();
      const params: any[] = [];
      const conditions: string[] = [];
      if (countryFilter) {
        params.push(countryFilter);
        conditions.push(`p.country_code::text = $${params.length}`);
      }
      if (search) {
        params.push(`%${search}%`);
        conditions.push(`(u.first_name ILIKE $${params.length} OR u.last_name ILIKE $${params.length} OR u.email ILIKE $${params.length})`);
      }
      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
      const { rows } = await pool.query(`
        SELECT pw.*,
               CONCAT(u.first_name, ' ', u.last_name) AS provider_name,
               u.email AS provider_email,
               p.provider_type,
               COALESCE(p.country_code::text, u.country_code::text) AS country_code
        FROM provider_wallets pw
        JOIN providers p ON p.id = pw.provider_id
        JOIN users u ON u.id = p.user_id
        ${whereClause}
        ORDER BY pw.available_balance DESC
        LIMIT 100
      `, params);
      res.json({ wallets: rows, total: rows.length, currency_note: "All wallet balances are stored in USD." });
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  });

  // ── Provider wallet ledger history ───────────────────────────────────────
  app.get("/api/admin/provider-wallets/:providerId/ledger", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const { providerId } = req.params;
      const limit = Math.min(parseInt(String(req.query.limit ?? "50")), 200);
      const offset = parseInt(String(req.query.offset ?? "0")) || 0;

      // Country gate
      const { rows: provRows } = await pool.query(
        `SELECT country_code FROM providers WHERE id = $1`, [providerId],
      );
      if (!provRows.length) return res.status(404).json({ message: "Provider not found" });
      if (!canAccessCountry(req.user!, provRows[0].country_code)) {
        return res.status(403).json({ message: "Cross-country access denied" });
      }

      const { rows } = await pool.query(`
        SELECT
          pl.id, pl.entry_type, pl.amount, pl.description,
          pl.reference_id, pl.balance_after, pl.currency,
          pl.created_at,
          u.first_name AS actor_first_name,
          u.last_name  AS actor_last_name,
          u.role       AS actor_role
        FROM provider_ledger pl
        LEFT JOIN users u ON u.id = pl.actor_id
        WHERE pl.provider_id = $1
        ORDER BY pl.created_at DESC
        LIMIT $2 OFFSET $3
      `, [providerId, limit, offset]);

      const { rows: countRows } = await pool.query(
        `SELECT COUNT(*) AS total FROM provider_ledger WHERE provider_id = $1`, [providerId],
      );

      res.json({
        entries: rows.map(r => ({
          id:          r.id,
          entryType:   r.entry_type,
          amount:      r.amount,
          description: r.description,
          referenceId: r.reference_id,
          balanceAfter: r.balance_after,
          currency:    r.currency ?? "USD",
          createdAt:   r.created_at,
          actorName:   r.actor_first_name
            ? `${r.actor_first_name} ${r.actor_last_name}`.trim()
            : null,
          actorRole: r.actor_role ?? null,
        })),
        total:  parseInt(countRows[0]?.total ?? "0"),
        limit,
        offset,
      });
    } catch (err: any) {
      console.error("[GET /api/admin/provider-wallets/:providerId/ledger]", err);
      res.status(500).json({ message: err.message });
    }
  });

  // ── Provider wallet manual adjustment ────────────────────────────────────
  app.post("/api/admin/provider-wallets/:providerId/adjust", authenticateToken, requireAdmin, requirePermission(PERMISSIONS.PAYMENTS_MANAGE), async (req: AuthRequest, res: Response) => {
    try {
      const { providerId } = req.params;
      const { amount, description, entryType } = req.body as { amount: number; description: string; entryType?: string };

      const parsedAmount = parseFloat(String(amount));
      if (isNaN(parsedAmount) || parsedAmount === 0) {
        return res.status(400).json({ message: "Valid non-zero amount required" });
      }
      if (!description?.trim()) {
        return res.status(400).json({ message: "Description is required" });
      }

      const { rows: walletRows } = await pool.query(
        `SELECT pw.*, p.user_id, p.country_code FROM provider_wallets pw JOIN providers p ON p.id = pw.provider_id WHERE pw.provider_id = $1`,
        [providerId],
      );
      if (!walletRows.length) {
        return res.status(404).json({ message: "Provider wallet not found" });
      }
      const wallet = walletRows[0];

      if (!canAccessCountry(req.user!, wallet.country_code)) {
        return res.status(403).json({ message: "Cross-country wallet adjustment denied" });
      }

      const currentBalance = round2(parseFloat(String(wallet.available_balance || "0")));
      const adjustmentUSD = round2(parsedAmount);

      if (adjustmentUSD < 0 && Math.abs(adjustmentUSD) > currentBalance + 0.01) {
        return res.status(400).json({
          message: `Debit of ${Math.abs(adjustmentUSD).toFixed(2)} USD exceeds available balance of ${currentBalance.toFixed(2)} USD`,
        });
      }

      const newBalance = round2(currentBalance + adjustmentUSD);
      await pool.query(
        `UPDATE provider_wallets SET available_balance = $1, updated_at = NOW() WHERE provider_id = $2`,
        [String(newBalance), providerId],
      );

      const ledgerType = entryType ?? "manual_correction";
      if (!["manual_correction", "wallet_adjustment"].includes(ledgerType)) {
        return res.status(400).json({
          message: "entryType must be manual_correction or wallet_adjustment",
        });
      }
      await pool.query(
        `INSERT INTO provider_ledger
           (provider_id, entry_type, amount, amount_usd, currency, description,
            actor_id, balance_after, country_code)
         VALUES ($1, $2, $3, $3, 'USD', $4, $5, $6, $7)`,
        [
          providerId,
          ledgerType,
          String(adjustmentUSD),
          description.trim(),
          req.user!.id,
          String(newBalance),
          wallet.country_code,
        ],
      );

      pool.query(
        `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
         VALUES ($1, 'wallet_adjust', 'provider_wallet', $2, $3)`,
        [req.user!.id, providerId, JSON.stringify({ amount: adjustmentUSD, entryType: ledgerType, description, prevBalance: currentBalance, newBalance })],
      ).catch(() => {});

      res.json({ success: true, newBalance });
    } catch (err: any) {
      console.error("[POST /api/admin/provider-wallets/:providerId/adjust]", err);
      res.status(500).json({ message: err.message || "Failed to adjust provider wallet" });
    }
  });

  // ── Provider wallet freeze / unfreeze ────────────────────────────────────
  app.patch("/api/admin/provider-wallets/:providerId/freeze", authenticateToken, requireAdmin, requirePermission(PERMISSIONS.PAYMENTS_MANAGE), async (req: AuthRequest, res: Response) => {
    try {
      const { providerId } = req.params;
      const { frozen, reason } = req.body as { frozen: boolean; reason?: string };
      if (typeof frozen !== "boolean") {
        return res.status(400).json({ message: "'frozen' (boolean) is required." });
      }
      const updated = await storage.freezeProviderWallet(providerId, frozen, reason);
      if (!updated) return res.status(404).json({ message: "Provider wallet not found." });
      pool.query(
        `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
         VALUES ($1, $2, 'provider_wallet', $3, $4)`,
        [
          req.user!.id,
          frozen ? "wallet_frozen" : "wallet_unfrozen",
          providerId,
          JSON.stringify({ frozen, reason: reason ?? null }),
        ],
      ).catch(() => {});
      res.json({ success: true, wallet: updated });
    } catch (err: any) {
      console.error("[PATCH /api/admin/provider-wallets/:providerId/freeze]", err);
      res.status(500).json({ message: err.message });
    }
  });

  // ── Promo codes ───────────────────────────────────────────────────────────
  app.get("/api/admin/promo-codes", authenticateToken, requireAdmin, requirePermission(PERMISSIONS.SETTINGS_VIEW), async (req: AuthRequest, res: Response) => {
    try {
      const countryFilter = listingCountryFilter(req.user!, req.query as any);
      const allCodes = await storage.getAllPromoCodes();
      const codes = countryFilter ? allCodes.filter((c: any) => c.countryCode === countryFilter) : allCodes;
      res.json(codes);
    } catch (error) {
      res.status(500).json({ message: "Failed to get promo codes" });
    }
  });

  app.post("/api/admin/promo-codes", authenticateToken, requireAdmin, requirePermission(PERMISSIONS.SETTINGS_EDIT), async (req: AuthRequest, res: Response) => {
    try {
      const targetCountry = String(req.body.countryCode ?? req.user!.countryCode ?? "HU").toUpperCase();
      if (!canAccessCountry(req.user!, isCountryCode(targetCountry) ? targetCountry : null)) {
        return res.status(403).json({ message: "Cannot create promo codes for another country" });
      }
      const insertSchema = z.object({
        code: z.string().min(2).max(32).transform(s => s.toUpperCase()),
        discountType: z.enum(["percentage", "fixed"]),
        discountValue: z.coerce.number().min(0.01),
        baseCurrency: z.string().trim().min(3).max(8).optional(),
        maxUses: z.coerce.number().int().min(1).optional().nullable(),
        maxUsages: z.coerce.number().int().min(1).optional().nullable(),
        validFrom: z.string().optional().nullable(),
        validUntil: z.string().optional().nullable(),
        expiresAt: z.string().optional().nullable(),
        minAmount: z.coerce.number().min(0).optional().nullable(),
        minOrderAmount: z.coerce.number().min(0).optional().nullable(),
        description: z.string().optional().nullable(),
        applicableProviders: z.array(z.string()).optional().nullable(),
        applicableProviderIds: z.array(z.string()).optional().nullable(),
        applicableServiceIds: z.array(z.string()).optional().nullable(),
        singleUsePerUser: z.boolean().default(false),
        isActive: z.boolean().optional().default(true),
        countryCode: z.string().optional(),
      });
      const data = insertSchema.parse(req.body);
      const { nativeCurrencyForCountry } = await import("@shared/currency");
      const baseCurrency = data.baseCurrency
        ? data.baseCurrency.toUpperCase()
        : nativeCurrencyForCountry(targetCountry);
      const minVal = data.minAmount ?? data.minOrderAmount ?? null;
      const validFrom = data.validFrom ? new Date(data.validFrom) : new Date();
      const validUntil = data.validUntil
        ? new Date(data.validUntil)
        : data.expiresAt
          ? new Date(data.expiresAt)
          : new Date(Date.now() + 365 * 86_400_000);
      const code = await storage.createPromoCode({
        code: data.code,
        discountType: data.discountType,
        discountValue: String(data.discountValue),
        baseCurrency,
        countryCode: targetCountry,
        description: data.description ?? null,
        maxUses: data.maxUses ?? data.maxUsages ?? null,
        validFrom,
        validUntil,
        minAmount: minVal != null ? String(minVal) : null,
        applicableProviders: data.applicableProviders ?? data.applicableProviderIds ?? null,
        isActive: data.isActive ?? true,
      } as any);
      pool.query(
        `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, ip_address, country_code)
         VALUES ($1, 'create', 'promo_code', $2, $3, $4, $5)`,
        [req.user!.id, code.id, JSON.stringify({ code: data.code, discountType: data.discountType, discountValue: data.discountValue, baseCurrency, countryCode: targetCountry }), req.ip ?? null, targetCountry]
      ).catch(() => {});
      res.status(201).json(code);
    } catch (error: any) {
      if (error?.name === "ZodError") return res.status(400).json({ message: error.errors[0]?.message });
      res.status(500).json({ message: "Failed to create promo code" });
    }
  });

  app.patch("/api/admin/promo-codes/:id", authenticateToken, requireAdmin, requirePermission(PERMISSIONS.SETTINGS_EDIT), async (req: AuthRequest, res: Response) => {
    try {
      const b = req.body ?? {};
      const patch: Record<string, any> = {};
      if (b.code !== undefined) patch.code = String(b.code).trim().toUpperCase();
      if (b.discountType !== undefined) patch.discountType = b.discountType;
      if (b.discountValue !== undefined) patch.discountValue = String(b.discountValue);
      if (b.baseCurrency !== undefined) patch.baseCurrency = String(b.baseCurrency).trim().toUpperCase();
      if (b.countryCode !== undefined) {
        const cc = b.countryCode ? String(b.countryCode).trim().toUpperCase() : null;
        if (cc && !canAccessCountry(req.user!, isCountryCode(cc) ? cc : null)) {
          return res.status(403).json({ message: "Cannot move promo code to another country" });
        }
        patch.countryCode = cc;
      }
      if (b.maxUses !== undefined || b.maxUsages !== undefined) patch.maxUses = b.maxUses ?? b.maxUsages ?? null;
      if (b.validFrom !== undefined) patch.validFrom = b.validFrom ? new Date(b.validFrom) : new Date();
      if (b.validUntil !== undefined || b.expiresAt !== undefined) {
        const raw = b.validUntil ?? b.expiresAt;
        if (raw) patch.validUntil = new Date(raw);
      }
      if (b.minAmount !== undefined || b.minOrderAmount !== undefined) {
        const minVal = b.minAmount ?? b.minOrderAmount;
        patch.minAmount = minVal != null && minVal !== "" ? String(minVal) : null;
      }
      if (b.description !== undefined) patch.description = b.description || null;
      if (b.isActive !== undefined) patch.isActive = Boolean(b.isActive);
      if (b.applicableProviders !== undefined || b.applicableProviderIds !== undefined) {
        patch.applicableProviders = b.applicableProviders ?? b.applicableProviderIds ?? null;
      }
      if (!Object.keys(patch).length) return res.status(400).json({ message: "No valid fields to update" });
      const code = await storage.updatePromoCode(req.params.id, patch);
      if (!code) return res.status(404).json({ message: "Promo code not found" });
      res.json(code);
    } catch (error) {
      res.status(500).json({ message: "Failed to update promo code" });
    }
  });

  app.delete("/api/admin/promo-codes/:id", authenticateToken, requireAdmin, requirePermission(PERMISSIONS.SETTINGS_EDIT), async (req: AuthRequest, res: Response) => {
    try {
      await storage.deletePromoCode(req.params.id);
      res.status(204).end();
    } catch (error) {
      res.status(500).json({ message: "Failed to delete promo code" });
    }
  });

  // ── Invoice template (unified on platform_settings) ───────────────────────
  app.get("/api/admin/invoice-template", authenticateToken, requireAdmin, requirePermission(PERMISSIONS.PAYMENTS_VIEW), async (req: AuthRequest, res: Response) => {
    try {
      const countryCode = String(req.query.countryCode || req.user!.countryCode || "HU").toUpperCase();
      if (!isCountryCode(countryCode)) {
        return res.status(400).json({ message: "Invalid country code" });
      }
      if (!canAccessCountry(req.user!, countryCode)) {
        return res.status(403).json({ message: "Cross-country template access denied" });
      }
      const { loadInvoiceTemplate } = await import("../../utils/invoice-template");
      const tpl = await loadInvoiceTemplate(countryCode);
      res.json({ ...tpl, countryCode });
    } catch (e: any) {
      res.status(500).json({ message: e.message || "Failed to load invoice template" });
    }
  });

  app.put("/api/admin/invoice-template", authenticateToken, requireAdmin, requirePermission(PERMISSIONS.PAYMENTS_MANAGE), async (req: AuthRequest, res: Response) => {
    try {
      const targetCountry = String(req.body?.countryCode || req.user!.countryCode || "HU").toUpperCase();
      if (!isCountryCode(targetCountry)) {
        return res.status(400).json({ message: "Invalid country code" });
      }
      if (!canAccessCountry(req.user!, targetCountry)) {
        return res.status(403).json({ message: "Cross-country template modification denied" });
      }
      const hexRegex = /^#?[0-9a-fA-F]{6}$/;
      const schema = z.object({
        companyName: z.string().max(120).optional(),
        tagline: z.string().max(160).optional(),
        addressLine1: z.string().max(180).optional(),
        addressLine2: z.string().max(180).optional(),
        city: z.string().max(80).optional(),
        state: z.string().max(80).optional(),
        postalCode: z.string().max(32).optional(),
        country: z.string().max(80).optional(),
        email: z.string().max(120).optional(),
        phone: z.string().max(60).optional(),
        website: z.string().max(120).optional(),
        taxId: z.string().max(80).optional(),
        logoUrl: z.string().optional(),
        brandColorHex: z.string().regex(hexRegex, "Invalid brand hex color").optional(),
        accentColorHex: z.string().regex(hexRegex, "Invalid accent hex color").optional(),
        footerText: z.string().max(500).optional(),
        paymentInstructions: z.string().max(500).optional(),
        termsText: z.string().max(600).optional(),
        countryCode: z.string().optional(),
      });
      const data = schema.parse(req.body || {});
      const { validateBrandingAsset } = await import("../../utils/site-branding");
      if (data.logoUrl !== undefined && data.logoUrl.trim() !== "") {
        const checked = validateBrandingAsset(data.logoUrl, "invoiceLogo");
        if (!checked.ok) return res.status(400).json({ message: checked.message });
        data.logoUrl = checked.value;
      }
      const { countryCode: _omit, ...patch } = data;
      const { saveInvoiceTemplate } = await import("../../utils/invoice-template");
      const saved = await saveInvoiceTemplate(patch, targetCountry);
      res.json({ ...saved, countryCode: targetCountry });
    } catch (e: any) {
      if (e?.name === "ZodError") return res.status(400).json({ message: e.errors?.[0]?.message || "Invalid payload" });
      res.status(500).json({ message: e.message || "Failed to save invoice template" });
    }
  });

  // ── Invoice template preview (real PDF rendered with invoice-gen.ts) ──────
  app.post("/api/admin/invoice-template/preview", authenticateToken, requireAdmin, requirePermission(PERMISSIONS.PAYMENTS_VIEW), async (req: AuthRequest, res: Response) => {
    try {
      const { normalizeLang } = await import("../../services/i18n");
      const { generateInvoicePDF } = await import("../../utils/invoice-gen");
      const { loadInvoiceTemplate } = await import("../../utils/invoice-template");
      const { validateBrandingAsset } = await import("../../utils/site-branding");
      const body = req.body || {};
      const headerLang = String(req.headers["x-app-language"] || req.headers["accept-language"] || "").slice(0, 2);
      const lang = normalizeLang(body.lang || (req.query.lang as string) || headerLang || req.user?.languagePreference);
      const cc = String(body.countryCode || req.user?.countryCode || (lang === "fa" ? "IR" : "HU")).toUpperCase();
      const base = await loadInvoiceTemplate(cc);
      const curCode = cc === "IR" ? "IRR" : cc === "HU" ? "HUF" : "USD";
      const liveRates = await getRates();
      const mult = curCode === "USD" ? 1 : (liveRates[curCode] ?? DEFAULT_EXCHANGE_RATES[curCode] ?? 1);

      let safeLogoUrl = base.logoUrl;
      if (typeof body.logoUrl === "string") {
        if (body.logoUrl.trim() === "") safeLogoUrl = "";
        else {
          const check = validateBrandingAsset(body.logoUrl, "invoiceLogo");
          if (check.ok) safeLogoUrl = check.value;
        }
      }

      const mergedTpl = {
        ...base,
        companyName: typeof body.companyName === "string" ? body.companyName : base.companyName,
        tagline: typeof body.tagline === "string" ? body.tagline : base.tagline,
        addressLine1: typeof body.addressLine1 === "string" ? body.addressLine1 : base.addressLine1,
        addressLine2: typeof body.addressLine2 === "string" ? body.addressLine2 : base.addressLine2,
        city: typeof body.city === "string" ? body.city : base.city,
        state: typeof body.state === "string" ? body.state : base.state,
        postalCode: typeof body.postalCode === "string" ? body.postalCode : base.postalCode,
        country: typeof body.country === "string" ? body.country : base.country,
        email: typeof body.email === "string" ? body.email : base.email,
        phone: typeof body.phone === "string" ? body.phone : base.phone,
        website: typeof body.website === "string" ? body.website : base.website,
        taxId: typeof body.taxId === "string" ? body.taxId : base.taxId,
        logoUrl: safeLogoUrl,
        brandColorHex: typeof body.brandColorHex === "string" ? body.brandColorHex : base.brandColorHex,
        accentColorHex: typeof body.accentColorHex === "string" ? body.accentColorHex : base.accentColorHex,
        footerText: typeof body.footerText === "string" ? body.footerText : base.footerText,
        paymentInstructions: typeof body.paymentInstructions === "string" ? body.paymentInstructions : base.paymentInstructions,
        termsText: typeof body.termsText === "string" ? body.termsText : base.termsText,
      };

      const now = new Date();
      const due = new Date(Date.now() + 7 * 86_400_000);
      const pdfBuffer = await generateInvoicePDF(
        {
          invoiceNumber: `GL-PREVIEW-${now.getUTCFullYear()}-0001`,
          invoiceType: "platform_fee_invoice",
          issuerType: "platform",
          status: "due",
          currency: curCode,
          countryCode: cc,
          issueDate: now,
          dueDate: due,
          serviceDate: now.toISOString().slice(0, 10),
          paymentMethod: "card",
          subtotal: String(100 * mult),
          platformTaxRate: "27",
          platformTaxAmount: String(27 * mult),
          taxAmount: String(27 * mult),
          totalAmount: String(127 * mult),
          appointmentNumber: "APPT-SAMPLE",
          appointmentDate: now.toISOString().slice(0, 10),
          visitType: "clinic",
        },
        {
          firstName: "Sample",
          lastName: "Member",
          email: "member@example.com",
          address: "123 Sample Street",
          zipCode: "1051",
          city: cc === "IR" ? "Tehran" : "Budapest",
          languagePreference: lang,
        },
        {
          clinicName: "Golden Life Partner Clinic",
          email: "clinic@example.com",
          city: cc === "IR" ? "Tehran" : "Budapest",
          country: cc === "IR" ? "Iran" : "Hungary",
          taxId: cc === "IR" ? "IR-1234567890" : "HU12345678",
        },
        [
          {
            description: "Platform booking & coordination fee (APPT-SAMPLE)",
            quantity: 1,
            unitPrice: String(100 * mult),
            totalPrice: String(100 * mult),
          },
        ],
        { template: mergedTpl, lang, documentKind: "platform_fee_invoice" },
      );

      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", "inline; filename=invoice-preview.pdf");
      res.send(pdfBuffer);
    } catch (e: any) {
      res.status(500).json({ message: e.message || "Preview generation failed" });
    }
  });

  // ── Overdue invoices ──────────────────────────────────────────────────────
  app.get("/api/admin/overdue-invoices", authenticateToken, requireAdmin, requirePermission(PERMISSIONS.PAYMENTS_VIEW), async (req: AuthRequest, res: Response) => {
    try {
      const countryFilter = listingCountryFilter(req.user!, req.query as any);
      const dueDays = Math.max(0, Number(req.query.dueDays || 0));
      const params: any[] = [new Date(Date.now() - dueDays * 86_400_000)];
      let where = "WHERE i.status NOT IN ('paid','cancelled','canceled','void','refunded') AND COALESCE(i.invoice_type, 'service_invoice') <> 'commission_invoice' AND i.due_date < $1";
      if (countryFilter) { params.push(countryFilter); where += ` AND i.country_code = $${params.length}`; }
      const { rows } = await pool.query(`
        SELECT i.id, i.invoice_number, i.invoice_type, i.due_date, i.total_amount AS amount,
               COALESCE(NULLIF(i.currency, ''), NULLIF(a.display_currency, ''), CASE WHEN i.country_code = 'IR' THEN 'IRR' WHEN i.country_code = 'HU' THEN 'HUF' ELSE 'USD' END) AS currency,
               i.status, i.country_code, i.reminder_count, i.last_reminder_at, i.created_at,
               u.first_name, u.last_name, u.email
        FROM invoices i
        JOIN users u ON u.id = i.patient_id
        LEFT JOIN appointments a ON a.id = i.appointment_id
        ${where}
        ORDER BY i.due_date ASC LIMIT 200
      `, params);
      res.json(rows);
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.post("/api/admin/invoices/:id/send-reminder", authenticateToken, requireAdmin, requirePermission(PERMISSIONS.PAYMENTS_VIEW), async (req: AuthRequest, res: Response) => {
    try {
      const inv = await storage.getInvoice(req.params.id);
      if (!inv) return res.status(404).json({ message: "Invoice not found" });
      if ((inv as any).invoiceType === "commission_invoice") {
        return res.status(400).json({ message: "Payment reminders cannot be sent to patients for B2B commission invoices" });
      }
      if (!canAccessCountry(req.user!, (inv as any).countryCode)) {
        return res.status(403).json({ message: "Cross-country access denied" });
      }
      const reminderPatient = await storage.getUser((inv as any).patientId).catch(() => undefined);
      const reminderLang = normalizeLang(reminderPatient?.languagePreference);
      const reminderAmount = formatLocal(
        Number((inv as any).totalAmount ?? (inv as any).amount ?? 0),
        (inv as any).currency || countryCurrency((inv as any).countryCode) || "USD",
      );
      const formattedDueDate = (inv as any).dueDate
        ? formatLocalizedDate((inv as any).dueDate, reminderLang, {
            year: "numeric",
            month: "short",
            day: "numeric",
          })
        : "";
      const localizedSubject = t("notify.invoice_overdue.subject", reminderLang, {
        invoiceNumber: (inv as any).invoiceNumber,
      });
      const localizedBody = t("notify.invoice_overdue.body", reminderLang, {
        invoiceNumber: (inv as any).invoiceNumber,
        formattedAmount: reminderAmount,
        dueDate: formattedDueDate,
      });
      await storage.createNotification({
        userId: (inv as any).patientId,
        type: "payment_reminder",
        subject: localizedSubject,
        body: localizedBody,
      });
      const { dispatchNotification } = await import("../../services/notification-dispatcher");
      await dispatchNotification({
        userId: (inv as any).patientId,
        eventKey: "invoice.overdue",
        title: t("notify.invoice_overdue.title", reminderLang),
        body: localizedBody,
        data: {
          invoiceId: (inv as any).id,
          invoiceNumber: (inv as any).invoiceNumber,
          dueDate: formattedDueDate,
          formattedAmount: reminderAmount,
        },
        urgent: true,
      });
      await pool.query(
        `UPDATE invoices SET last_reminder_at = NOW(), reminder_count = COALESCE(reminder_count, 0) + 1 WHERE id = $1`,
        [req.params.id]
      );
      res.json({ ok: true, invoiceId: req.params.id });
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  // ── Refunds & refund rules ────────────────────────────────────────────────
  app.get("/api/admin/refunds", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    const { status = "pending", q, page = "1" } = req.query as Record<string, string>;
    const offset = (Math.max(1, parseInt(page)) - 1) * 50;
    try {
      // Country boundary: non-global admins are locked to their own country.
      // Global admins may pass ?country=HU|IR to opt into one country; omit for all.
      const countryFilter = listingCountryFilter(req.user!, req.query as any);
      // If the caller passed an explicit country param that violates their boundary, reject.
      const requestedCountry = (req.query.country as string | undefined)?.toUpperCase();
      if (requestedCountry && requestedCountry !== "ALL" && countryFilter && requestedCountry !== countryFilter) {
        return res.status(403).json({ message: "Cross-country access denied" });
      }

      const params: any[] = [];
      let pi = 1;
      const conds: string[] = [];
      if (status !== "all") { conds.push(`a.refund_status = $${pi++}`); params.push(status); }
      if (countryFilter) { conds.push(`a.country_code::text = $${pi++}`); params.push(countryFilter); }
      if (q?.trim()) {
        conds.push(`(a.appointment_number ILIKE $${pi} OR u.email ILIKE $${pi} OR CONCAT(u.first_name,' ',u.last_name) ILIKE $${pi} OR p.clinic_name ILIKE $${pi})`);
        params.push(`%${q.trim()}%`); pi++;
      }
      const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";

      const { rows } = await pool.query(`
        SELECT a.id, a.appointment_number, a.date, a.start_time, a.end_time,
          a.total_amount, a.refund_amount, a.refund_status, a.refund_notes,
          a.cancelled_by, a.cancelled_at, a.status AS appt_status,
          a.country_code, a.payment_status, a.visit_type,
          a.booking_currency, a.display_currency, a.final_total_usd, a.exchange_rate_used,
          COALESCE(NULLIF(pay.payment_method, ''), NULLIF(a.payment_method, ''), 'card') AS payment_method,
          pay.paid_amount_usd,
          pay.refunded_amount AS payment_refunded_amount,
          u.id AS patient_id, u.first_name AS patient_first, u.last_name AS patient_last, u.email AS patient_email,
          p.clinic_name AS provider_name, p.id AS provider_id,
          s.name AS service_name
        FROM appointments a
        LEFT JOIN payments pay ON pay.appointment_id = a.id
        LEFT JOIN users u ON u.id = a.patient_id
        LEFT JOIN providers p ON p.id = a.provider_id
        LEFT JOIN services s ON s.id = a.service_id
        ${where}
        ORDER BY a.cancelled_at DESC NULLS LAST, a.created_at DESC
        LIMIT 50 OFFSET $${pi}
      `, [...params, offset]);

      const countRes = await pool.query(
        `SELECT COUNT(*) FROM appointments a LEFT JOIN users u ON u.id = a.patient_id LEFT JOIN providers p ON p.id = a.provider_id ${where}`,
        params
      );
      res.json({ refunds: rows, total: parseInt(countRes.rows[0].count) });
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.post("/api/admin/refunds/:id/process", authenticateToken, requireAdmin, requirePermission(PERMISSIONS.PAYMENTS_REFUND), async (req: AuthRequest, res: Response) => {
    const { action, amount, note } = req.body as { action: string; amount?: number; note?: string };
    if (!["approve", "reject", "partial", "manual"].includes(action)) {
      return res.status(400).json({ message: "action must be approve|reject|partial|manual" });
    }
    try {
      const { rows } = await pool.query("SELECT * FROM appointments WHERE id = $1", [req.params.id]);
      if (!rows[0]) return res.status(404).json({ message: "Appointment not found" });
      const appt = rows[0];
      const paymentResult = await pool.query(
        `SELECT * FROM payments WHERE appointment_id = $1`,
        [appt.id],
      );
      const payment = paymentResult.rows[0];
      if (!payment) return res.status(409).json({ message: "Appointment has no canonical payment aggregate" });
      if (payment.status === "refunded") return res.status(409).json({ message: "Refund already processed" });

      const bookingCurrency = String(
        appt.booking_currency || appt.display_currency || payment.display_currency || "USD",
      ).toUpperCase();
      const paymentTotalUsd = Number(payment.amount ?? 0);
      const paymentDisplayAmt = Number(payment.display_amount ?? appt.total_amount ?? 0);
      const rawRate = Number(payment.exchange_rate_used || appt.exchange_rate_used || 1);
      // payments.exchange_rate_used is stored as USD per 1 local unit (e.g. 0.002740 for HUF).
      // Prefer the exact booking snapshot ratio (display_amount / amount) when available.
      const localPerUsd = (() => {
        if (bookingCurrency === "USD") return 1;
        if (Number.isFinite(paymentTotalUsd) && paymentTotalUsd > 0 && Number.isFinite(paymentDisplayAmt) && paymentDisplayAmt > 0) {
          return paymentDisplayAmt / paymentTotalUsd;
        }
        if (!Number.isFinite(rawRate) || rawRate <= 0) return 0;
        if ((bookingCurrency === "HUF" || bookingCurrency === "IRR" || bookingCurrency === "JPY" || bookingCurrency === "KRW") && rawRate < 1) {
          return 1 / rawRate;
        }
        return rawRate;
      })();
      if (bookingCurrency !== "USD" && (!Number.isFinite(localPerUsd) || localPerUsd <= 0)) {
        return res.status(503).json({
          message: `Missing exchange rate for ${bookingCurrency}; cannot safely process refund.`,
        });
      }
      const totalPaid = Math.max(
        0,
        round2(Number(payment.paid_amount_usd ?? 0) - Number(payment.refunded_amount ?? 0)),
      );
      let refundAmt = 0;
      if (action === "approve") {
        const requestedLocal = Number(appt.refund_amount);
        refundAmt = Number.isFinite(requestedLocal) && requestedLocal > 0
          ? (paymentTotalUsd > 0 && paymentDisplayAmt > 0 && Math.abs(requestedLocal - paymentDisplayAmt) <= 1
              ? totalPaid
              : round2(toUSDSync(requestedLocal, bookingCurrency, { [bookingCurrency]: localPerUsd, USD: 1 })))
          : totalPaid;
      }
      else if (action === "partial" || action === "manual") refundAmt = Math.min(Number(amount ?? 0), totalPaid);
      refundAmt = Math.min(refundAmt, totalPaid);
      const refundAmountLocal = paymentTotalUsd > 0 && paymentDisplayAmt > 0 && Math.abs(refundAmt - paymentTotalUsd) <= 0.01
        ? roundBookingAmount(paymentDisplayAmt, bookingCurrency)
        : roundBookingAmount(refundAmt * localPerUsd, bookingCurrency);

      const newStatus = action === "reject" ? "none" : (refundAmt > 0 ? "processed" : "none");

      let refundBreakdown: RefundBreakdown | null = null;
      if (refundAmt > 0) {
        try {
          const refundRes = await refundAppointmentPayment({
            paymentId: payment.id,
            amountUsd: refundAmt,
            reason: `Admin ${action} refund${note ? `: ${note}` : ""}`,
            idempotencyKey: `admin-refund:${appt.id}:${action}:${req.user!.id}`,
          });
          refundBreakdown = (refundRes as any)?.refundBreakdown ?? null;
        } catch (err: any) {
          return res.status(500).json({ message: `Canonical refund failed: ${err.message}` });
        }
      }

      const refundMethod: RefundDestination =
        refundBreakdown?.destination && refundBreakdown.destination !== "none"
          ? refundBreakdown.destination
          : (refundAmt > 0 ? resolvePaymentRefundDestination(payment.payment_method) : "none");
      const destNote =
        refundAmt > 0 && (refundMethod === "cash" || refundMethod === "bank_transfer")
          ? `[Refund method: ${refundMethod === "cash" ? "cash (returned by provider, no wallet credit)" : "bank transfer (no wallet credit)"}]`
          : "";
      const combinedNote = [note?.trim(), destNote].filter(Boolean).join(" ") || null;

      await pool.query(
        "UPDATE appointments SET refund_status = $1, refund_amount = $2, refund_notes = COALESCE($3, refund_notes), updated_at = NOW() WHERE id = $4",
        [newStatus, refundAmountLocal.toFixed(currencyFractionDigits(bookingCurrency)), combinedNote, appt.id]
      );

      if (appt.patient_id) {
        const apptLabel = appt.appointment_number || "#" + appt.id.slice(0, 8);
        const notifMsg = action === "reject"
          ? `Your refund request for appointment ${apptLabel} was reviewed and declined.`
          : refundMethod === "cash"
            ? `A cash refund of ${refundAmountLocal} ${bookingCurrency} has been recorded for appointment ${apptLabel} (to be returned directly by the provider — not credited to your wallet).`
            : refundMethod === "bank_transfer"
              ? `A bank transfer refund of ${refundAmountLocal} ${bookingCurrency} has been recorded for appointment ${apptLabel} (not credited to your wallet).`
              : `A refund of ${refundAmountLocal} ${bookingCurrency} has been issued to your ${formatRefundDestinationLabel(refundMethod)} for appointment ${apptLabel}.`;
        storage.createNotification({ userId: appt.patient_id, title: action === "reject" ? "Refund declined" : "Refund processed", message: notifMsg, type: "refund" } as any).catch(() => {});
      }

      res.json({
        ok: true,
        action,
        refundAmt,
        refundAmountLocal,
        currency: bookingCurrency,
        paymentMethod: String(payment.payment_method || appt.payment_method || "card").toLowerCase(),
        refundMethod,
        refundBreakdown,
        newStatus,
      });
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.get("/api/admin/refund-rules", authenticateToken, requireAdmin, async (_req: AuthRequest, res: Response) => {
    try {
      const { rows } = await pool.query("SELECT * FROM refund_rules ORDER BY scenario, country_code LIMIT 100");
      res.json(rows);
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.put("/api/admin/refund-rules/:id", authenticateToken, requireAdmin, requirePermission(PERMISSIONS.PAYMENTS_MANAGE), async (req: AuthRequest, res: Response) => {
    const { full_refund_hours, partial_refund_hours, partial_refund_percent, is_active, description } = req.body;
    try {
      const { rows } = await pool.query(
        `UPDATE refund_rules SET
          full_refund_hours      = COALESCE($1, full_refund_hours),
          partial_refund_hours   = COALESCE($2, partial_refund_hours),
          partial_refund_percent = COALESCE($3, partial_refund_percent),
          is_active              = COALESCE($4, is_active),
          description            = COALESCE($5, description),
          updated_by_id          = $6,
          updated_at             = NOW()
        WHERE id = $7 RETURNING *`,
        [full_refund_hours ?? null, partial_refund_hours ?? null, partial_refund_percent ?? null, is_active ?? null, description ?? null, req.user!.id, req.params.id]
      );
      if (!rows[0]) return res.status(404).json({ message: "Rule not found" });
      res.json(rows[0]);
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  // ── CSV bulk exports ──────────────────────────────────────────────────────
  app.get("/api/admin/export/appointments.csv", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const countryFilter = listingCountryFilter(req.user!, req.query as any);
      const params: any[] = [];
      let where = "WHERE 1=1";
      if (countryFilter) { params.push(countryFilter); where += ` AND a.country_code = $${params.length}`; }
      const result = await pool.query(
        `SELECT a.appointment_number, a.date, a.start_time, a.end_time, a.status, a.visit_type,
                a.total_amount, a.payment_status, a.country_code,
                u.email AS patient_email, u.first_name AS patient_first,
                pu.email AS provider_email, pu.first_name AS provider_first, pu.last_name AS provider_last,
                s.name AS service_name, a.created_at
         FROM appointments a
         LEFT JOIN users u ON u.id = a.patient_id
         LEFT JOIN providers p ON p.id = a.provider_id
         LEFT JOIN users pu ON pu.id = p.user_id
         LEFT JOIN services s ON s.id = a.service_id
         ${where} ORDER BY a.date DESC`, params,
      );
      res.setHeader("Content-Type", "text/csv");
      res.setHeader("Content-Disposition", "attachment; filename=appointments.csv");
      res.send(toCsv(result.rows, [
        "appointment_number","date","start_time","end_time","status","visit_type",
        "total_amount","payment_status","patient_email","patient_first",
        "provider_email","provider_first","provider_last","service_name","country_code","created_at",
      ]));
    } catch (e) { res.status(500).json({ message: "Failed" }); }
  });

  app.get("/api/admin/export/users.csv", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const countryFilter = listingCountryFilter(req.user!, req.query as any);
      const params: any[] = [];
      let where = "WHERE is_deleted = false";
      if (countryFilter) { params.push(countryFilter); where += ` AND country_code = $${params.length}`; }
      const result = await pool.query(
        `SELECT id, email, first_name, last_name, role, phone, country_code, is_email_verified, created_at
         FROM users ${where} ORDER BY created_at DESC`, params,
      );
      res.setHeader("Content-Type", "text/csv");
      res.setHeader("Content-Disposition", "attachment; filename=users.csv");
      res.send(toCsv(result.rows, ["id","email","first_name","last_name","role","phone","country_code","is_email_verified","created_at"]));
    } catch (e) { res.status(500).json({ message: "Failed" }); }
  });

  app.get("/api/admin/export/revenue.csv", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const countryFilter = listingCountryFilter(req.user!, req.query as any);
      const params: any[] = [];
      let where = "WHERE a.payment_status = 'completed'";
      if (countryFilter) { params.push(countryFilter); where += ` AND a.country_code = $${params.length}`; }
      const result = await pool.query(
         `SELECT a.date, a.appointment_number, a.total_amount, a.platform_fee_amount,
                 a.tax_amount, a.service_tax_rate, a.service_tax_amount,
                 a.platform_tax_rate, a.platform_tax_amount,
                 a.promo_discount, a.refund_amount, a.refund_status,
                a.country_code, a.visit_type,
                s.name AS service, u.email AS patient_email,
                pu.email AS provider_email,
                COALESCE(ts.tax_name, '') AS tax_name,
                COALESCE(ts.tax_rate, 0) AS tax_rate_percent
         FROM appointments a
         LEFT JOIN services s ON s.id = a.service_id
         LEFT JOIN users u ON u.id = a.patient_id
         LEFT JOIN providers p ON p.id = a.provider_id
         LEFT JOIN users pu ON pu.id = p.user_id
         LEFT JOIN tax_settings ts
           ON ts.country = a.country_code::text
           AND ts.year = EXTRACT(YEAR FROM a.date::date)::int
         ${where} ORDER BY a.date DESC`, params,
      );
      const currencyMeta = [["currency_note","All monetary amounts are in USD (canonical storage currency)."]];
      const dataRows = toCsv(result.rows, [
        "date","appointment_number","visit_type","service","total_amount","platform_fee_amount",
         "tax_amount","service_tax_rate","service_tax_amount",
         "platform_tax_rate","platform_tax_amount",
         "tax_rate_percent","tax_name","promo_discount",
        "refund_amount","refund_status","patient_email","provider_email","country_code",
      ]);
      res.setHeader("Content-Type", "text/csv");
      res.setHeader("Content-Disposition", "attachment; filename=revenue.csv");
      res.send(currencyMeta.map(r => r.join(",")).join("\n") + "\n" + dataRows);
    } catch (e) { res.status(500).json({ message: "Failed" }); }
  });

  app.get("/api/admin/export/payouts.csv", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const countryFilter = listingCountryFilter(req.user!, req.query as any);
      const params: any[] = [];
      let where = "WHERE 1=1";
      if (countryFilter) { params.push(countryFilter); where += ` AND p.country_code = $${params.length}`; }
      const result = await pool.query(
         `SELECT pr.id, pr.amount, pr.currency, pr.status, pr.created_at, pr.paid_at,
                 pr.method, pr.payment_reference, pr.notes,
                 COALESCE(pr.cash_platform_fee_deduction_usd, 0) AS cash_total_deduction_usd,
                 COALESCE(pr.cash_platform_tax_deduction_usd, 0) AS cash_platform_tax_deduction_usd,
                 COALESCE(pr.cash_commission_deduction_usd, 0) AS cash_commission_deduction_usd,
                u.email AS provider_email, u.first_name, u.last_name,
                p.provider_type, p.country_code
         FROM payout_requests pr
         JOIN providers p ON p.id = pr.provider_id
         JOIN users u ON u.id = p.user_id
         ${where} ORDER BY pr.created_at DESC`, params,
      );
      const currencyMeta = [["currency_note","All amounts are in USD (canonical storage currency)."]];
      const dataRows = toCsv(result.rows, [
        "id","provider_email","first_name","last_name","provider_type",
        "amount","currency","status","method","payment_reference",
         "notes","cash_total_deduction_usd","cash_platform_tax_deduction_usd",
         "cash_commission_deduction_usd","country_code","created_at","paid_at",
      ]);
      res.setHeader("Content-Type", "text/csv");
      res.setHeader("Content-Disposition", "attachment; filename=payouts.csv");
      res.send(currencyMeta.map(r => r.join(",")).join("\n") + "\n" + dataRows);
    } catch (e) { res.status(500).json({ message: "Failed" }); }
  });

  // ── Stripe config status ──────────────────────────────────────────────────
  app.get("/api/admin/stripe/status", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      if (!isAdminRole(req.user?.role)) {
        return res.status(403).json({ message: "Admin access required" });
      }
      const { isStripeConfigured, getStripeMode } = await import("../../stripe");
      res.json({
        configured: isStripeConfigured(),
        mode: getStripeMode(),
        webhookSecretConfigured: Boolean(process.env.STRIPE_WEBHOOK_SECRET),
        publishableKeyConfigured: Boolean(process.env.VITE_STRIPE_PUBLISHABLE_KEY),
      });
    } catch (error) {
      console.error("Stripe status error:", error);
      res.status(500).json({ message: "Failed to get Stripe status" });
    }
  });

  // ── Earnings data-repair endpoint ─────────────────────────────────────────
  // Repairs derived provider-earnings fields from the immutable appointment
  // provider-net snapshot. It never reconstructs provider economics from
  // patient totals or platform fees.
  // ──────────────────────────────────────────────────────────────────────────
  app.get("/api/admin/financial/repair-earnings/preview", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      if (!isAdminRole(req.user!.role)) {
        return res.status(403).json({ message: "Global admin required" });
      }
      const { rows } = await pool.query(`
        SELECT
          pe.id,
          pe.provider_id,
          pe.appointment_id,
           pe.provider_net_earnings_amount_usd::numeric AS stored_earning,
           a.provider_net_earnings_snapshot::numeric
             * ${SAFE_PE_USD_PER_LOCAL_SQL} AS correct_earning,
          ABS(
             pe.provider_net_earnings_amount_usd::numeric -
             a.provider_net_earnings_snapshot::numeric
               * ${SAFE_PE_USD_PER_LOCAL_SQL}
          )                                        AS delta,
          p.country_code::text                     AS country_code
        FROM provider_earnings pe
        JOIN appointments a  ON a.id  = pe.appointment_id
        JOIN providers p     ON p.id  = pe.provider_id
        WHERE a.payment_status = 'completed'
           AND ABS(
                 pe.provider_net_earnings_amount_usd::numeric -
                 a.provider_net_earnings_snapshot::numeric
                   * ${SAFE_PE_USD_PER_LOCAL_SQL}
               ) > 0.001
        ORDER BY delta DESC
        LIMIT 500
      `);
      res.json({
        affected_rows: rows.length,
        rows,
        note: "POST /api/admin/financial/repair-earnings/apply to apply corrections.",
      });
    } catch (err: any) {
      console.error("repair-earnings preview error:", err);
      res.status(500).json({ message: err.message });
    }
  });

  // ── Circuit Breaker (Global Platform Panic Switch) ────────────────────────

  app.get("/api/admin/system/circuit-breaker", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const { rows } = await pool.query(
        `SELECT value FROM platform_settings WHERE key = 'platform_circuit_breaker' LIMIT 1`
      );
      if (!rows.length) {
        return res.json({ frozen: false, reason: null, frozenAt: null, frozenBy: null, frozenByName: null });
      }
      let state: any = {};
      try { state = JSON.parse(rows[0].value); } catch {}
      return res.json({
        frozen: state.frozen === true,
        reason: state.reason ?? null,
        frozenAt: state.frozenAt ?? null,
        frozenBy: state.frozenBy ?? null,
        frozenByName: state.frozenByName ?? null,
      });
    } catch (err) {
      console.error("[circuit-breaker GET]", err);
      res.status(500).json({ message: "Failed to read circuit breaker state" });
    }
  });

  app.post("/api/admin/system/circuit-breaker", authenticateToken, requireAdmin, requirePermission(PERMISSIONS.SETTINGS_EDIT), async (req: AuthRequest, res: Response) => {
    try {
      const { frozen, reason } = req.body as { frozen: boolean; reason?: string };
      if (typeof frozen !== "boolean") {
        return res.status(400).json({ message: "frozen must be a boolean" });
      }
      if (frozen && !reason?.trim()) {
        return res.status(400).json({ message: "A reason is required to freeze the platform" });
      }

      const adminUser = req.user!;
      const adminName = `${(adminUser as any).firstName ?? ""} ${(adminUser as any).lastName ?? ""}`.trim() || adminUser.email;

      const state = {
        frozen,
        reason: reason?.trim() ?? null,
        frozenAt: frozen ? new Date().toISOString() : null,
        frozenBy: adminUser.id,
        frozenByName: frozen ? adminName : null,
      };

      await pool.query(
        `INSERT INTO platform_settings (key, value, category, description)
         VALUES ('platform_circuit_breaker', $1, 'system', 'Global platform circuit breaker state')
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
        [JSON.stringify(state)]
      );

      pool.query(
        `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, ip_address, country_code)
         VALUES ($1, 'circuit_breaker', 'platform_settings', 'platform_circuit_breaker', $2, $3, $4)`,
        [
          adminUser.id,
          JSON.stringify({ frozen, reason: reason?.trim() ?? null, adminName }),
          req.ip ?? null,
          adminUser.countryCode ?? null,
        ]
      ).catch(() => {});

      res.json({ success: true, frozen, message: frozen ? "Platform frozen" : "Platform restored" });
    } catch (err) {
      console.error("[circuit-breaker POST]", err);
      res.status(500).json({ message: "Failed to update circuit breaker" });
    }
  });

  // ── Escrow Pending (stuck payment appointments) ───────────────────────────

  app.get("/api/admin/financial/escrow-pending", authenticateToken, requireAdmin, requirePermission(PERMISSIONS.PAYMENTS_VIEW), async (req: AuthRequest, res: Response) => {
    try {
      const countryFilter = listingCountryFilter(req.user!, req.query as any);
      const { rows } = await pool.query(`
        SELECT
          a.id,
          a.appointment_number,
          COALESCE(NULLIF(TRIM(COALESCE(pu.first_name,'') || ' ' || COALESCE(pu.last_name,'')), ''), pu.email) AS patient_name,
          COALESCE(NULLIF(TRIM(COALESCE(vu.first_name,'') || ' ' || COALESCE(vu.last_name,'')), ''), p.clinic_name, 'Unknown') AS provider_name,
          a.date,
          ${safeTotalUsdSql("a")}::text AS total_amount,
          a.payment_status,
          a.visit_type,
          a.country_code::text,
          a.created_at
        FROM appointments a
        JOIN users pu ON pu.id = a.patient_id
        JOIN providers p ON p.id = a.provider_id
        JOIN users vu ON vu.id = p.user_id
        WHERE a.payment_status IN ('pending', 'failed')
          AND ($1::text IS NULL OR a.country_code::text = $1)
        ORDER BY a.created_at DESC
        LIMIT 200
      `, [countryFilter ?? null]);
      res.json(rows);
    } catch (err) {
      console.error("[escrow-pending]", err);
      res.status(500).json({ message: "Failed to fetch escrow-pending appointments" });
    }
  });

  // ── Ledger Override History ───────────────────────────────────────────────

  app.get("/api/admin/financial/ledger-overrides", authenticateToken, requireAdmin, requirePermission(PERMISSIONS.PAYMENTS_VIEW), async (req: AuthRequest, res: Response) => {
    try {
      const { rows } = await pool.query(`
        SELECT
          al.id,
          COALESCE(NULLIF(TRIM(COALESCE(u.first_name,'') || ' ' || COALESCE(u.last_name,'')), ''), u.email, 'Unknown') AS admin_name,
          al.action,
          al.entity_id AS appointment_id,
          COALESCE((al.details::jsonb->>'amount')::text, '0') AS amount,
          COALESCE(al.details::jsonb->>'reason', '') AS reason,
          al.created_at,
          al.country_code
        FROM audit_logs al
        LEFT JOIN users u ON u.id = al.user_id
        WHERE al.action = 'ledger_override'
        ORDER BY al.created_at DESC
        LIMIT 100
      `);
      res.json(rows);
    } catch (err) {
      console.error("[ledger-overrides GET]", err);
      res.status(500).json({ message: "Failed to fetch ledger overrides" });
    }
  });

  // ── Ledger Override Apply ─────────────────────────────────────────────────

  app.post("/api/admin/financial/ledger-override", authenticateToken, requireAdmin, requirePermission(PERMISSIONS.PAYMENTS_MANAGE), async (req: AuthRequest, res: Response) => {
    try {
      const { appointmentId, action, amount, reason } = req.body as {
        appointmentId: string;
        action: string;
        amount: number | null;
        reason: string;
      };

      if (!appointmentId) return res.status(400).json({ message: "appointmentId is required" });
      if (!reason?.trim()) return res.status(400).json({ message: "A reason is required for every ledger override" });

      const validActions = ["release_escrow", "refund_patient", "partial_refund", "fee_split_adjust", "void_charge"];
      if (!validActions.includes(action)) return res.status(400).json({ message: "Invalid override action" });

      const apptResult = await pool.query(
        `SELECT id, appointment_number, payment_status, total_amount, country_code FROM appointments WHERE id = $1 LIMIT 1`,
        [appointmentId]
      );
      if (!apptResult.rows.length) return res.status(404).json({ message: "Appointment not found" });
      const appt = apptResult.rows[0];

      if (!canAccessCountry(req.user!, appt.country_code)) {
        return res.status(403).json({ message: "Cross-country override denied" });
      }

      let newPaymentStatus: string | null = null;
      if (action === "release_escrow") newPaymentStatus = "completed";
      else if (action === "refund_patient" || action === "partial_refund") newPaymentStatus = "refunded";
      else if (action === "void_charge") newPaymentStatus = "voided";

      if (newPaymentStatus) {
        await pool.query(
          `UPDATE appointments SET payment_status = $1 WHERE id = $2`,
          [newPaymentStatus, appointmentId]
        );
      }

      pool.query(
        `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, ip_address, country_code)
         VALUES ($1, 'ledger_override', 'appointment', $2, $3, $4, $5)`,
        [
          req.user!.id,
          appointmentId,
          JSON.stringify({ action, amount: amount ?? null, reason: reason.trim(), appointmentNumber: appt.appointment_number, previousStatus: appt.payment_status }),
          req.ip ?? null,
          req.user!.countryCode ?? null,
        ]
      ).catch(() => {});

      res.json({ success: true, message: `Override '${action}' applied to appointment ${appt.appointment_number}` });
    } catch (err) {
      console.error("[ledger-override POST]", err);
      res.status(500).json({ message: "Failed to apply ledger override" });
    }
  });

  // ── Regional Revenue Summary ──────────────────────────────────────────────

  app.get("/api/admin/financial/regional-summary", authenticateToken, requireAdmin, requirePermission(PERMISSIONS.PAYMENTS_VIEW), async (_req: AuthRequest, res: Response) => {
    try {
      const rates = await getRates();
      const hufRate = rates["HUF"] ?? DEFAULT_EXCHANGE_RATES.HUF;
      const irrRate = rates["IRR"] ?? DEFAULT_EXCHANGE_RATES.IRR;

      const { rows } = await pool.query(`
        SELECT
          a.country_code::text                                              AS country_code,
          COUNT(CASE WHEN (a.payment_status IN ('completed', 'paid') OR a.status = 'completed') THEN 1 END)       AS completed_count,
          COUNT(a.id)                                                       AS total_count,
          COALESCE(SUM(CASE WHEN (a.payment_status IN ('completed', 'paid') OR a.status = 'completed') THEN ${safeTotalUsdSql("a")} ELSE 0 END), 0) AS gross_usd,
          COALESCE(SUM(CASE WHEN (a.payment_status IN ('completed', 'paid') OR a.status = 'completed') AND a.total_amount::numeric > 0
            THEN ROUND(COALESCE(a.platform_fee_amount::numeric, 0) / a.total_amount::numeric
              * ${safeTotalUsdSql("a")}, 4)
            ELSE 0 END), 0) AS fees_usd,
          COALESCE(SUM(CASE WHEN (a.payment_status IN ('completed', 'paid') OR a.status = 'completed') AND a.total_amount::numeric > 0
            THEN ROUND(COALESCE(a.refund_amount::numeric, 0) / a.total_amount::numeric
              * ${safeTotalUsdSql("a")}, 4)
            ELSE 0 END), 0) AS refunds_usd
        FROM appointments a
        GROUP BY a.country_code
        ORDER BY gross_usd DESC
      `);

      const enriched = rows.map((r: any) => {
        const grossUsd  = parseFloat(r.gross_usd);
        const feesUsd   = parseFloat(r.fees_usd);
        const refundsUsd = parseFloat(r.refunds_usd);
        const netUsd = grossUsd - feesUsd - refundsUsd;

        const cc = (r.country_code ?? "").toUpperCase();
        const localCurrency = cc === "HU" ? "HUF" : cc === "IR" ? "IRR" : "USD";

        return {
          country_code:     r.country_code,
          currency:         localCurrency,
          completed_count:  Number(r.completed_count),
          total_count:      Number(r.total_count),
          gross_usd:        grossUsd,
          fees_usd:         feesUsd,
          refunds_usd:      refundsUsd,
          net_usd:          netUsd,
          gross_local:      convertUSDToLocal(grossUsd, localCurrency, rates),
          fees_local:       convertUSDToLocal(feesUsd, localCurrency, rates),
          net_local:        convertUSDToLocal(netUsd, localCurrency, rates),
        };
      });

      res.json({ regions: enriched });
    } catch (err) {
      console.error("[regional-summary]", err);
      res.status(500).json({ message: "Failed to fetch regional summary" });
    }
  });

  app.post("/api/admin/financial/repair-earnings/apply", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      if (!isAdminRole(req.user!.role)) {
        return res.status(403).json({ message: "Global admin required" });
      }
      const client = await pool.connect();
      let earningsFixed = 0;
      let walletsFixed = 0;
      try {
        await client.query("BEGIN");

         // Step 1: Correct derived provider-earnings fields from the immutable
         // appointment provider-net snapshot.
        const earningsResult = await client.query(`
          UPDATE provider_earnings pe
          SET
             provider_net_earnings_amount_usd = ROUND(
               a.provider_net_earnings_snapshot::numeric
               * ${SAFE_PE_USD_PER_LOCAL_SQL}, 2
             ),
             provider_net_earnings_amount_local = a.provider_net_earnings_snapshot,
             service_tax_amount_usd = ROUND(
               COALESCE(a.service_tax_amount::numeric, 0)
               * ${SAFE_PE_USD_PER_LOCAL_SQL}, 2
             ),
             tax_pass_through_amount_usd = ROUND(
               COALESCE(a.service_tax_amount::numeric, 0)
               * ${SAFE_PE_USD_PER_LOCAL_SQL}, 2
             ),
             service_earnings_amount_usd = GREATEST(0, ROUND(
               (a.provider_net_earnings_snapshot::numeric
                - COALESCE(a.service_tax_amount::numeric, 0))
               * ${SAFE_PE_USD_PER_LOCAL_SQL}, 2
             )),
             gross_provider_payout_usd = ROUND(
               a.provider_net_earnings_snapshot::numeric
               * ${SAFE_PE_USD_PER_LOCAL_SQL}, 2
             ),
             settlement_amount_usd = CASE
               WHEN COALESCE(pe.payment_method, a.payment_method, 'card')
                    IN ('cash', 'bank_transfer') THEN 0
               ELSE ROUND(
                 a.provider_net_earnings_snapshot::numeric
                 * ${SAFE_PE_USD_PER_LOCAL_SQL}, 2
               )
             END,
            updated_at       = NOW()
          FROM appointments a
          WHERE a.id = pe.appointment_id
            AND a.payment_status = 'completed'
            AND ABS(
                   pe.provider_net_earnings_amount_usd::numeric -
                   a.provider_net_earnings_snapshot::numeric
                     * ${SAFE_PE_USD_PER_LOCAL_SQL}
                ) > 0.001
          RETURNING pe.id
        `);
        const offlineReset = await client.query(`
          UPDATE provider_earnings pe
           SET settlement_amount_usd = 0,
              updated_at = NOW()
          FROM appointments a
          WHERE a.id = pe.appointment_id
            AND COALESCE(pe.payment_method, a.payment_method, 'card')
                  IN ('cash', 'bank_transfer')
             AND COALESCE(pe.settlement_amount_usd::numeric, 0) <> 0
          RETURNING pe.id
        `);
        earningsFixed = (earningsResult.rowCount ?? 0) + (offlineReset.rowCount ?? 0);

         // Step 2: Rebuild wallet snapshots from the canonical provider ledger,
         // not by summing appointment earnings and subtracting payouts again.
        const walletsResult = await client.query(`
          UPDATE provider_wallets pw
          SET
            lifetime_earnings = COALESCE((
               SELECT SUM(pl.amount::numeric)
               FROM provider_ledger pl
               WHERE pl.provider_id = pw.provider_id
                 AND pl.entry_type = 'booking_income'
            ), 0),
            available_balance = COALESCE((
               SELECT SUM(${providerLedgerNetSql("pl", 1)})
               FROM provider_ledger pl
               WHERE pl.provider_id = pw.provider_id
            ), 0),
            updated_at = NOW()
          WHERE EXISTS (
             SELECT 1 FROM provider_ledger pl
             WHERE pl.provider_id = pw.provider_id
          )
          RETURNING pw.provider_id
        `, [...PROVIDER_LEDGER_BALANCE_AFFECTING_TYPES]);
        walletsFixed = walletsResult.rowCount ?? 0;

        await client.query("COMMIT");

        pool.query(
          `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, country_code)
           VALUES ($1, 'repair_earnings', 'provider_earnings', 'bulk', $2, 'HU')`,
          [req.user!.id, JSON.stringify({ earningsFixed, walletsFixed })]
        ).catch(() => {});

        res.json({
          success: true,
          earningsFixed,
          walletsFixed,
          message: `Corrected ${earningsFixed} earnings records and ${walletsFixed} wallet balances.`,
        });
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    } catch (err: any) {
      console.error("repair-earnings apply error:", err);
      res.status(500).json({ message: err.message });
    }
  });

  // ── GET /api/admin/financial/alerts ────────────────────────────────────────
  // Section F — financial anomaly alerts list
  app.get(
    "/api/admin/financial/alerts",
    authenticateToken, requireAdmin, requirePermission(PERMISSIONS.PAYMENTS_VIEW),
    async (req: AuthRequest, res: Response) => {
      try {
        const status      = req.query.status      as string | undefined;
        const severity    = req.query.severity    as string | undefined;
        const countryCode = listingCountryFilter(req.user!, req.query as any);
        const page        = Math.max(1, parseInt((req.query.page  as string) || "1",  10));
        const limit       = Math.min(100, parseInt((req.query.limit as string) || "50", 10));
        const offset      = (page - 1) * limit;

        const conditions: string[] = [];
        const params: unknown[] = [];
        let p = 1;

        if (status)      { conditions.push(`status = $${p++}`);       params.push(status); }
        if (severity)    { conditions.push(`severity = $${p++}`);     params.push(severity); }
        if (countryCode) { conditions.push(`country_code = $${p++}`); params.push(countryCode); }

        const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

        const [{ rows: alerts }, { rows: countRows }] = await Promise.all([
          pool.query(
            `SELECT id, check_type, severity, entity_type, entity_id, message, details,
                    country_code, status, source_reconciliation_id,
                    acknowledged_at, acknowledged_by, resolved_at, created_at
             FROM financial_alerts ${where}
             ORDER BY
               CASE severity WHEN 'critical' THEN 0 WHEN 'error' THEN 1 WHEN 'warning' THEN 2 ELSE 3 END,
               created_at DESC
             LIMIT $${p} OFFSET $${p + 1}`,
            [...params, limit, offset],
          ),
          pool.query(
            `SELECT COUNT(*) AS cnt FROM financial_alerts ${where}`,
            params,
          ),
        ]);

        res.json({
          alerts,
          total: parseInt(countRows[0]?.cnt ?? "0", 10),
          page,
          limit,
        });
      } catch (err: any) {
        console.error("financial-alerts list error:", err);
        res.status(500).json({ message: "Failed to load financial alerts" });
      }
    },
  );

  // ── PATCH /api/admin/financial/alerts/:id ──────────────────────────────────
  // Section F — acknowledge or resolve an alert
  app.patch(
    "/api/admin/financial/alerts/:id",
    authenticateToken, requireAdmin, requirePermission(PERMISSIONS.PAYMENTS_VIEW),
    async (req: AuthRequest, res: Response) => {
      try {
        const { id } = req.params;
        const { status } = req.body;

        if (!["acknowledged", "resolved"].includes(status)) {
          return res.status(400).json({ message: "status must be 'acknowledged' or 'resolved'" });
        }

        const now = new Date().toISOString();
        const updates: string[] = ["status = $1"];
        const params: unknown[] = [status];
        let p = 2;

        if (status === "acknowledged") {
          updates.push(`acknowledged_at = $${p++}`, `acknowledged_by = $${p++}`);
          params.push(now, req.user!.id);
        } else if (status === "resolved") {
          updates.push(`resolved_at = $${p++}`, `acknowledged_by = $${p++}`);
          params.push(now, req.user!.id);
        }

        params.push(id);
        const { rows } = await pool.query(
          `UPDATE financial_alerts SET ${updates.join(", ")} WHERE id = $${p} RETURNING *`,
          params,
        );

        if (!rows[0]) return res.status(404).json({ message: "Alert not found" });
        res.json({ alert: rows[0] });
      } catch (err: any) {
        console.error("financial-alerts update error:", err);
        res.status(500).json({ message: "Failed to update alert" });
      }
    },
  );

  // ── POST /api/admin/financial/alerts/generate ──────────────────────────────
  // Section F — manually trigger alert generation from reconciliation results
  app.post(
    "/api/admin/financial/alerts/generate",
    authenticateToken, requireAdmin, requirePermission(PERMISSIONS.PAYMENTS_VIEW),
    async (_req: AuthRequest, res: Response) => {
      try {
        const { generateFinancialAlerts } = await import("../../lib/financial-alerting");
        const count = await generateFinancialAlerts(pool);
        res.json({ generated: count, message: `${count} new financial alert(s) created` });
      } catch (err: any) {
        console.error("financial-alerts generate error:", err);
        res.status(500).json({ message: "Failed to generate alerts" });
      }
    },
  );

  // ── GET /api/admin/financial/revenue-trends ────────────────────────────────
  // Phase C — 12-month monthly revenue time-series with country breakdown
  app.get(
    "/api/admin/financial/revenue-trends",
    authenticateToken, requireAdmin, requirePermission(PERMISSIONS.ANALYTICS_VIEW),
    async (req: AuthRequest, res: Response) => {
      try {
        const months = Math.min(24, Math.max(1, parseInt(String(req.query.months ?? "12"), 10)));
        const countryCode = listingCountryFilter(req.user!, req.query as any);

        const countryFilter = countryCode ? `AND a.country_code::text = $2` : "";
        const params: unknown[] = [months];
        if (countryCode) params.push(countryCode);

        const { rows } = await pool.query(
          `SELECT
             TO_CHAR(DATE_TRUNC('month', a.created_at), 'YYYY-MM') AS month,
             a.country_code::text                                   AS country_code,
             COUNT(*)                                               AS total_appointments,
             COUNT(CASE WHEN (a.payment_status IN ('completed', 'paid') OR a.status = 'completed') THEN 1 END)  AS completed_count,
             COUNT(CASE WHEN a.status IN ('cancelled','no_show') THEN 1 END) AS cancelled_count,
             COALESCE(SUM(CASE WHEN (a.payment_status IN ('completed', 'paid') OR a.status = 'completed') THEN ${safeTotalUsdSql("a")} ELSE 0 END), 0) AS gross_usd,
             COALESCE(SUM(CASE WHEN (a.payment_status IN ('completed', 'paid') OR a.status = 'completed') AND a.total_amount::numeric > 0 THEN ROUND(COALESCE(a.platform_fee_amount::numeric, 0) / a.total_amount::numeric * ${safeTotalUsdSql("a")}, 4) ELSE 0 END), 0) AS fees_usd,
             COALESCE(SUM(CASE WHEN (a.payment_status IN ('completed', 'paid') OR a.status = 'completed') AND a.total_amount::numeric > 0 THEN ROUND(COALESCE(a.refund_amount::numeric, 0) / a.total_amount::numeric * ${safeTotalUsdSql("a")}, 4) ELSE 0 END), 0) AS refunds_usd
           FROM appointments a
           WHERE a.created_at >= DATE_TRUNC('month', NOW() - ($1::int || ' months')::interval)
             ${countryFilter}
           GROUP BY DATE_TRUNC('month', a.created_at), a.country_code
           ORDER BY month ASC`,
          params,
        );

        // Fill in any missing months so the chart always has a continuous series
        const filled: Record<string, any> = {};
        for (let i = months - 1; i >= 0; i--) {
          const d = new Date();
          d.setDate(1);
          d.setMonth(d.getMonth() - i);
          const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
          filled[key] = { month: key, total_appointments: 0, completed_count: 0, cancelled_count: 0, gross_usd: 0, fees_usd: 0, refunds_usd: 0, net_usd: 0 };
        }
        for (const r of rows) {
          const key = r.month as string;
          filled[key] = {
            ...filled[key],
            month: key,
            country_code: r.country_code,
            total_appointments: Number(r.total_appointments),
            completed_count: Number(r.completed_count),
            cancelled_count: Number(r.cancelled_count),
            gross_usd: parseFloat(r.gross_usd),
            fees_usd: parseFloat(r.fees_usd),
            refunds_usd: parseFloat(r.refunds_usd),
            net_usd: round2(parseFloat(r.gross_usd) - parseFloat(r.fees_usd) - parseFloat(r.refunds_usd)),
          };
        }

        res.json({ trends: Object.values(filled), months });
      } catch (err: any) {
        console.error("[revenue-trends]", err);
        res.status(500).json({ message: "Failed to load revenue trends" });
      }
    },
  );

  // ── GET /api/admin/analytics/commercial ───────────────────────────────────
  // Phase C — promo code effectiveness, package/membership conversion,
  //           referral conversion, gift card stats, waitlist conversion
  app.get(
    "/api/admin/analytics/commercial",
    authenticateToken, requireAdmin, requirePermission(PERMISSIONS.ANALYTICS_VIEW),
    async (req: AuthRequest, res: Response) => {
      try {
        const countryCode = listingCountryFilter(req.user!, req.query as any);
        const ccFilter = countryCode ? `AND country_code::text = $1` : "";
        const ccFilterNoAlias = countryCode ? `AND a.country_code::text = $1` : "";
        const params: unknown[] = countryCode ? [countryCode] : [];

        const client = await pool.connect();
        try {
          const [promoRows, packageRows, referralRows, waitlistRows, giftCardRows] = await Promise.all([
            // Promo code effectiveness
            client.query(
              `SELECT
                 pc.code,
                 pc.discount_type,
                 pc.discount_value,
                 COUNT(a.id)                                                         AS usage_count,
                 COALESCE(SUM(${safeTotalUsdSql("a")}), 0) AS gross_revenue_usd,
                 COALESCE(SUM(CASE WHEN a.total_amount::numeric > 0 THEN ROUND(COALESCE(a.promo_discount::numeric,0) / a.total_amount::numeric * ${safeTotalUsdSql("a")}, 4) ELSE 0 END), 0) AS total_discount_usd
               FROM promo_codes pc
               LEFT JOIN appointments a ON a.promo_code = pc.code
                 AND a.payment_status = 'completed'
                 ${countryCode ? "AND a.country_code::text = $1" : ""}
               GROUP BY pc.id, pc.code, pc.discount_type, pc.discount_value
               ORDER BY usage_count DESC
               LIMIT 20`,
              params,
            ),
            // Package conversion — revenue uses user_packages.price_paid (USD canonical)
            // not packages.price (native currency) to avoid cross-currency aggregation.
            client.query(
              `SELECT
                 mp.name                                                                          AS package_name,
                 COUNT(up.id)                                                                     AS purchases,
                 COUNT(CASE WHEN up.status = 'active' THEN 1 END)                               AS active_count,
                 COUNT(CASE WHEN up.status = 'expired' THEN 1 END)                              AS expired_count,
                 COALESCE(SUM(up.price_paid::numeric) FILTER (WHERE up.status != 'cancelled'), 0) AS total_revenue_usd
               FROM packages mp
               LEFT JOIN user_packages up ON up.package_id = mp.id
               GROUP BY mp.id, mp.name
               ORDER BY purchases DESC`,
              [],
            ),
            // Referral conversion
            client.query(
              `SELECT
                 COUNT(*) FILTER (WHERE status = 'pending')   AS pending,
                 COUNT(*) FILTER (WHERE status = 'qualified') AS qualified,
                 COUNT(*) FILTER (WHERE status = 'rewarded')  AS rewarded,
                 COUNT(*)                                      AS total,
                 CASE WHEN COUNT(*) > 0
                   THEN ROUND(COUNT(*) FILTER (WHERE status IN ('qualified','rewarded')) * 100.0 / COUNT(*), 1)
                   ELSE 0 END                                  AS conversion_rate_pct
               FROM referrals`,
              [],
            ),
            // Waitlist conversion
            client.query(
              `SELECT
                 COUNT(*) FILTER (WHERE status = 'active')    AS active,
                 COUNT(*) FILTER (WHERE status = 'fulfilled') AS fulfilled,
                 COUNT(*) FILTER (WHERE status = 'expired')   AS expired,
                 COUNT(*)                                      AS total,
                 CASE WHEN COUNT(*) > 0
                   THEN ROUND(COUNT(*) FILTER (WHERE status = 'fulfilled') * 100.0 / COUNT(*), 1)
                   ELSE 0 END                                  AS fulfillment_rate_pct
               FROM waitlist_entries`,
              [],
            ),
            // Gift card stats (uses is_active / redeemed_at / expires_at — no status enum)
            client.query(
              `SELECT
                 is_active,
                 redeemed_at,
                 expires_at,
                 initial_amount::numeric AS initial_amount,
                 UPPER(COALESCE(currency, 'USD')) AS currency
               FROM gift_cards`,
              [],
            ),
          ]);

          const gcRates = await getRates().catch(() => ({} as Record<string, number>));
          const nowGc = new Date();
          let gcActive = 0;
          let gcRedeemed = 0;
          let gcExpired = 0;
          let gcTotalValueUsd = 0;
          let gcRedeemedValueUsd = 0;
          for (const card of giftCardRows.rows) {
            const isRedeemed = card.redeemed_at != null;
            const isExpired = card.expires_at != null && new Date(card.expires_at) <= nowGc;
            if (isRedeemed) gcRedeemed++;
            else if (card.is_active && isExpired) gcExpired++;
            else if (card.is_active) gcActive++;
            const amtLocal = Number(card.initial_amount ?? 0);
            const cur = String(card.currency || "USD").toUpperCase();
            let amtUsd = amtLocal;
            if (cur !== "USD") {
              try {
                amtUsd = toUSDSync(amtLocal, cur, gcRates);
              } catch {
                amtUsd = 0;
              }
            }
            gcTotalValueUsd += amtUsd;
            if (isRedeemed) gcRedeemedValueUsd += amtUsd;
          }

          res.json({
            promoEffectiveness: promoRows.rows.map((r: any) => ({
              code: r.code,
              discountType: r.discount_type,
              discountValue: parseFloat(r.discount_value),
              usageCount: Number(r.usage_count),
              grossRevenueUsd: parseFloat(r.gross_revenue_usd),
              totalDiscountUsd: parseFloat(r.total_discount_usd),
            })),
            packageConversion: packageRows.rows.map((r: any) => ({
              packageName: r.package_name,
              purchases: Number(r.purchases),
              activeCount: Number(r.active_count),
              expiredCount: Number(r.expired_count),
              totalRevenueUsd: parseFloat(r.total_revenue_usd ?? "0"),
            })),
            referralConversion: referralRows.rows[0] ? {
              pending: Number(referralRows.rows[0].pending),
              qualified: Number(referralRows.rows[0].qualified),
              rewarded: Number(referralRows.rows[0].rewarded),
              total: Number(referralRows.rows[0].total),
              conversionRatePct: parseFloat(referralRows.rows[0].conversion_rate_pct),
            } : null,
            waitlistConversion: waitlistRows.rows[0] ? {
              active: Number(waitlistRows.rows[0].active),
              fulfilled: Number(waitlistRows.rows[0].fulfilled),
              expired: Number(waitlistRows.rows[0].expired),
              total: Number(waitlistRows.rows[0].total),
              fulfillmentRatePct: parseFloat(waitlistRows.rows[0].fulfillment_rate_pct),
            } : null,
            giftCards: {
              activeCards: gcActive,
              redeemedCards: gcRedeemed,
              expiredCards: gcExpired,
              totalIssued: giftCardRows.rows.length,
              totalValueUsd: Math.round(gcTotalValueUsd * 100) / 100,
              redeemedValueUsd: Math.round(gcRedeemedValueUsd * 100) / 100,
            },
          });
        } finally {
          client.release();
        }
      } catch (err: any) {
        console.error("[commercial-analytics]", err);
        res.status(500).json({ message: "Failed to load commercial analytics" });
      }
    },
  );

  // ─────────────────────────────────────────────────────────────────────────────
  // FINANCIAL MASTER REPORT — single source of truth for every booking/payment
  // ─────────────────────────────────────────────────────────────────────────────

  const mw = [authenticateToken, requireAdmin, requirePermission(PERMISSIONS.PAYMENTS_VIEW)];

  const EARNING_PAYMENT_STATUSES = "'paid','partially_refunded','refunded','disputed'";
  const platformUsdExpr = (column: string) =>
    `CASE WHEN COALESCE(a.total_amount::numeric, 0) > 0
      THEN ROUND(COALESCE(a.${column}::numeric, 0) / a.total_amount::numeric
        * ${safeTotalUsdSql("a")}, 2)
      ELSE 0 END`;
  const platformTaxOtherExpr = `GREATEST(
    COALESCE(a.tax_amount::numeric, 0)
      - COALESCE(a.service_tax_amount::numeric, 0)
      - COALESCE(a.platform_tax_amount::numeric, 0),
    0
  )`;
  // commission_amount is frozen by the revenue engine in the booking currency.
  // Convert it proportionally only for USD-normalized report totals/exports.
  const providerCommissionUsdExpr = `CASE
    WHEN COALESCE(a.total_amount::numeric, 0) > 0
    THEN ROUND(COALESCE(a.commission_amount::numeric, 0) / a.total_amount::numeric
      * ${safeTotalUsdSql("a")}, 4)
    ELSE 0
  END`;

  function buildPlatformRevenueWhere(q: Record<string, any>, countryFilter: string | null) {
    const conditions: string[] = ["1=1"];
    const params: any[] = [];
    let idx = 1;
    const add = (sql: string, value: unknown) => {
      conditions.push(sql.replaceAll("?", `$${idx++}`));
      params.push(value);
    };

    if (countryFilter) add("a.country_code::text = ?", countryFilter);
    if (q.dateFrom) add("a.created_at >= ?::timestamptz", q.dateFrom);
    if (q.dateTo) add("a.created_at < (?::date + INTERVAL '1 day')::timestamptz", q.dateTo);
    if (!q.dateFrom && !q.dateTo && q.month && /^\d{4}-\d{2}$/.test(String(q.month))) {
      add("a.created_at >= ?::date", `${q.month}-01`);
      conditions.push(`a.created_at < ($${idx - 1}::date + INTERVAL '1 month')`);
      // Reuse the month-start parameter; this avoids a second date parser path.
    }
    if (q.providerId) add("a.provider_id = ?", q.providerId);
    if (q.patientId) add("a.patient_id = ?", q.patientId);
    if (q.paymentStatus && q.paymentStatus !== "all") add("pay.status::text = ?", q.paymentStatus);
    if (q.providerSearch) {
      const value = `%${String(q.providerSearch).trim()}%`;
      conditions.push(`(
        pru.first_name ILIKE $${idx} OR pru.last_name ILIKE $${idx}
        OR pru.email ILIKE $${idx} OR prov.clinic_name ILIKE $${idx}
        OR CAST(a.provider_id AS text) ILIKE $${idx}
      )`);
      params.push(value);
      idx++;
    }
    if (q.clientSearch) {
      const value = `%${String(q.clientSearch).trim()}%`;
      conditions.push(`(
        pu.first_name ILIKE $${idx} OR pu.last_name ILIKE $${idx}
        OR pu.email ILIKE $${idx} OR CAST(a.patient_id AS text) ILIKE $${idx}
      )`);
      params.push(value);
      idx++;
    }
    return { where: conditions.join(" AND "), params, nextIdx: idx };
  }

  const PLATFORM_REVENUE_JOIN = `
    FROM appointments a
    JOIN users pu ON pu.id = a.patient_id
    JOIN providers prov ON prov.id = a.provider_id
    JOIN users pru ON pru.id = prov.user_id
    LEFT JOIN services svc ON svc.id = a.service_id
    LEFT JOIN LATERAL (
      SELECT p.status, p.payment_method
      FROM payments p
      WHERE p.appointment_id = a.id
      ORDER BY p.created_at DESC NULLS LAST, p.id DESC
      LIMIT 1
    ) pay ON true
  `;

  const PLATFORM_REVENUE_CSV_COLUMNS = [
    "Booking Ref", "Appointment ID", "Booking Date", "Appointment Status",
    "Payment Status", "Payment Method", "Country", "Booking Currency",
    "Booking Amount", "Exchange Rate Used", "Member ID", "Member Name", "Member Email",
    "Provider ID", "Provider Name", "Provider Email", "Service",
    "Platform Commission (USD)", "Platform Fee (USD)",
    "Payment Gateway Fee or Tax (USD)", "Service Tax (USD)",
    "Platform Tax (USD)", "Other Tax (USD)", "Admin Fee (USD)",
    "Gross Booking (USD)",
  ];

  app.get(
    "/api/admin/financial/platform-revenue/filters",
    ...mw,
    async (req: AuthRequest, res: Response) => {
      try {
        const countryFilter = listingCountryFilter(req.user!, req.query as any);
        const params: unknown[] = countryFilter ? [countryFilter] : [];
        const countryClause = countryFilter ? "WHERE a.country_code::text = $1" : "";
        const [providersResult, clientsResult] = await Promise.all([
          pool.query(`
            SELECT DISTINCT prov.id,
              CONCAT_WS(' ', pru.first_name, pru.last_name) AS name,
              pru.email
            FROM appointments a
            JOIN providers prov ON prov.id = a.provider_id
            JOIN users pru ON pru.id = prov.user_id
            ${countryClause}
            ORDER BY name NULLS LAST, pru.email NULLS LAST
            LIMIT 1000
          `, params),
          pool.query(`
            SELECT DISTINCT pu.id,
              CONCAT_WS(' ', pu.first_name, pu.last_name) AS name,
              pu.email
            FROM appointments a
            JOIN users pu ON pu.id = a.patient_id
            ${countryClause}
            ORDER BY name NULLS LAST, pu.email NULLS LAST
            LIMIT 1000
          `, params),
        ]);
        res.json({
          providers: providersResult.rows,
          clients: clientsResult.rows,
        });
      } catch (err: any) {
        console.error("[platform-revenue-report-filters]", err);
        res.status(500).json({ message: err.message || "Failed to load report filters" });
      }
    },
  );

  function platformRevenueSelect(earnedOnly: boolean) {
    const gate = earnedOnly ? `CASE WHEN pay.status IN (${EARNING_PAYMENT_STATUSES}) THEN ` : "";
    const close = earnedOnly ? " ELSE 0 END" : "";
    const commission = `${gate}${platformUsdExpr("commission_amount")}${close}`;
    const fee = `${gate}${platformUsdExpr("platform_fee_amount")}${close}`;
    const gateway = `${gate}${platformUsdExpr("payment_gateway_fee_amount")}${close}`;
    const serviceTax = `${gate}${platformUsdExpr("service_tax_amount")}${close}`;
    const platformTax = `${gate}${platformUsdExpr("platform_tax_amount")}${close}`;
    const otherTax = `${gate}${platformUsdExpr("tax_amount").replace(
      platformUsdExpr("tax_amount"),
      `CASE WHEN COALESCE(a.total_amount::numeric, 0) > 0
        THEN ROUND(${platformTaxOtherExpr} / a.total_amount::numeric
          * ${safeTotalUsdSql("a")}, 2)
        ELSE 0 END`,
    )}${close}`;
    const adminFee = `${gate}${platformUsdExpr("admin_fee_amount")}${close}`;
    return { commission, fee, gateway, serviceTax, platformTax, otherTax, adminFee };
  }

  // ── Platform commissions & tax report ─────────────────────────────────────
  app.get(
    "/api/admin/financial/platform-revenue",
    ...mw,
    async (req: AuthRequest, res: Response) => {
      try {
        const q = req.query as Record<string, any>;
        const countryFilter = listingCountryFilter(req.user!, q);
        const { where, params, nextIdx } = buildPlatformRevenueWhere(q, countryFilter);
        const page = Math.max(1, parseInt(q.page || "1", 10));
        const limit = Math.min(200, Math.max(1, parseInt(q.limit || "50", 10)));
        const offset = (page - 1) * limit;
        const values = platformRevenueSelect(true);
        const rowsSql = `
          SELECT
            a.id,
            a.appointment_number,
            a.created_at,
            a.status,
            pay.status AS payment_status,
            pay.payment_method,
            a.country_code::text AS country_code,
            COALESCE(a.booking_currency, a.display_currency, svc.currency, 'USD') AS booking_currency,
            a.total_amount AS booking_amount,
            pu.id AS patient_id,
            CONCAT_WS(' ', pu.first_name, pu.last_name) AS patient_name,
            pu.email AS patient_email,
            prov.id AS provider_id,
            CONCAT_WS(' ', pru.first_name, pru.last_name) AS provider_name,
            pru.email AS provider_email,
            svc.name AS service_name,
            ${values.commission} AS commission_usd,
            ${values.fee} AS platform_fee_usd,
            ${values.gateway} AS gateway_fee_tax_usd,
            ${values.serviceTax} AS service_tax_usd,
            ${values.platformTax} AS platform_tax_usd,
            ${values.otherTax} AS other_tax_usd,
            ${values.adminFee} AS admin_fee_usd,
            ${safeTotalUsdSql("a")} AS gross_amount_usd
          ${PLATFORM_REVENUE_JOIN}
          WHERE ${where}
          ORDER BY a.created_at DESC
          LIMIT $${nextIdx} OFFSET $${nextIdx + 1}
        `;
        const countSql = `SELECT COUNT(*) AS total ${PLATFORM_REVENUE_JOIN} WHERE ${where}`;
        const summarySql = `
          WITH report AS (
            SELECT
              pay.status AS payment_status,
              ${values.commission} AS commission_usd,
              ${values.fee} AS platform_fee_usd,
              ${values.gateway} AS gateway_fee_tax_usd,
              ${values.serviceTax} AS service_tax_usd,
              ${values.platformTax} AS platform_tax_usd,
              ${values.otherTax} AS other_tax_usd,
              ${values.adminFee} AS admin_fee_usd
            ${PLATFORM_REVENUE_JOIN}
            WHERE ${where}
          )
          SELECT
            COUNT(*) AS booking_count,
            COUNT(*) FILTER (WHERE payment_status IN (${EARNING_PAYMENT_STATUSES})) AS earned_booking_count,
            COALESCE(SUM(commission_usd), 0) AS commission_usd,
            COALESCE(SUM(platform_fee_usd), 0) AS platform_fee_usd,
            COALESCE(SUM(gateway_fee_tax_usd), 0) AS gateway_fee_tax_usd,
            COALESCE(SUM(service_tax_usd), 0) AS service_tax_usd,
            COALESCE(SUM(platform_tax_usd), 0) AS platform_tax_usd,
            COALESCE(SUM(other_tax_usd), 0) AS other_tax_usd,
            COALESCE(SUM(admin_fee_usd), 0) AS admin_fee_usd
          FROM report
        `;
        const currencyBreakdownSql = `
          WITH report AS (
            SELECT
              COALESCE(a.booking_currency, a.display_currency, svc.currency, CASE a.country_code::text WHEN 'IR' THEN 'IRR' WHEN 'HU' THEN 'HUF' ELSE 'USD' END) AS currency,
              pay.status AS payment_status,
              CASE WHEN pay.status IN (${EARNING_PAYMENT_STATUSES}) THEN COALESCE(a.total_amount::numeric, 0) ELSE 0 END AS booking_amount_local,
              (${values.commission} + ${values.fee} + ${values.gateway} + ${values.adminFee}) AS platform_earnings_usd,
              (${values.gateway} + ${values.serviceTax} + ${values.platformTax} + ${values.otherTax}) AS taxes_usd
            ${PLATFORM_REVENUE_JOIN}
            WHERE ${where}
          )
          SELECT
            currency,
            COUNT(*) FILTER (WHERE payment_status IN (${EARNING_PAYMENT_STATUSES})) AS booking_count,
            COALESCE(SUM(booking_amount_local), 0) AS booking_amount_local,
            COALESCE(SUM(platform_earnings_usd), 0) AS platform_earnings_usd,
            COALESCE(SUM(taxes_usd), 0) AS taxes_usd
          FROM report
          GROUP BY currency
          ORDER BY platform_earnings_usd DESC, booking_count DESC
        `;
        const [rowsResult, countResult, summaryResult, breakdownResult] = await Promise.all([
          pool.query(rowsSql, [...params, limit, offset]),
          pool.query(countSql, params),
          pool.query(summarySql, params),
          pool.query(currencyBreakdownSql, params),
        ]);
        const summaryRow = summaryResult.rows[0] ?? {};
        const summary = {
          bookingCount: Number(summaryRow.booking_count ?? 0),
          earnedBookingCount: Number(summaryRow.earned_booking_count ?? 0),
          commissionUsd: round2(Number(summaryRow.commission_usd ?? 0)),
          platformFeeUsd: round2(Number(summaryRow.platform_fee_usd ?? 0)),
          gatewayFeeTaxUsd: round2(Number(summaryRow.gateway_fee_tax_usd ?? 0)),
          serviceTaxUsd: round2(Number(summaryRow.service_tax_usd ?? 0)),
          platformTaxUsd: round2(Number(summaryRow.platform_tax_usd ?? 0)),
          otherTaxUsd: round2(Number(summaryRow.other_tax_usd ?? 0)),
          adminFeeUsd: round2(Number(summaryRow.admin_fee_usd ?? 0)),
          totalTaxesUsd: 0,
          totalPlatformEarningsUsd: 0,
          currencyBreakdown: breakdownResult.rows.map((b: any) => ({
            currency: b.currency || "USD",
            bookingCount: Number(b.booking_count ?? 0),
            bookingAmountLocal: roundBookingAmount(Number(b.booking_amount_local ?? 0), b.currency || "USD"),
            platformEarningsUsd: round2(Number(b.platform_earnings_usd ?? 0)),
            taxesUsd: round2(Number(b.taxes_usd ?? 0)),
          })),
        };
        summary.totalTaxesUsd = round2(
          summary.gatewayFeeTaxUsd + summary.serviceTaxUsd
            + summary.platformTaxUsd + summary.otherTaxUsd,
        );
        summary.totalPlatformEarningsUsd = round2(
          summary.commissionUsd + summary.platformFeeUsd
            + summary.gatewayFeeTaxUsd + summary.adminFeeUsd,
        );
        const total = Number(countResult.rows[0]?.total ?? 0);
        res.json({
          rows: rowsResult.rows,
          total,
          page,
          limit,
          totalPages: Math.ceil(total / limit),
          summary,
        });
      } catch (err: any) {
        console.error("[platform-revenue-report]", err);
        res.status(500).json({ message: err.message || "Failed to load platform revenue report" });
      }
    },
  );

  // ── Platform commissions & tax CSV export ─────────────────────────────────
  app.get(
    "/api/admin/financial/platform-revenue/export/csv",
    ...mw,
    async (req: AuthRequest, res: Response) => {
      try {
        const q = req.query as Record<string, any>;
        const countryFilter = listingCountryFilter(req.user!, q);
        const { where, params, nextIdx } = buildPlatformRevenueWhere(q, countryFilter);
        const values = platformRevenueSelect(true);
        const limit = Math.min(100000, Math.max(1, parseInt(q.limit || "100000", 10)));
        const sql = `
          SELECT
            a.appointment_number AS "Booking Ref",
            a.id AS "Appointment ID",
            TO_CHAR(a.created_at, 'YYYY-MM-DD HH24:MI') AS "Booking Date",
            a.status AS "Appointment Status",
            pay.status AS "Payment Status",
            pay.payment_method AS "Payment Method",
            a.country_code::text AS "Country",
            COALESCE(a.booking_currency, a.display_currency, svc.currency, CASE a.country_code::text WHEN 'IR' THEN 'IRR' WHEN 'HU' THEN 'HUF' ELSE 'USD' END) AS "Booking Currency",
            a.total_amount AS "Booking Amount",
            a.exchange_rate_used AS "Exchange Rate Used",
            pu.id AS "Member ID",
            CONCAT_WS(' ', pu.first_name, pu.last_name) AS "Member Name",
            pu.email AS "Member Email",
            prov.id AS "Provider ID",
            CONCAT_WS(' ', pru.first_name, pru.last_name) AS "Provider Name",
            pru.email AS "Provider Email",
            svc.name AS "Service",
            ${values.commission} AS "Platform Commission (USD)",
            ${values.fee} AS "Platform Fee (USD)",
            ${values.gateway} AS "Payment Gateway Fee or Tax (USD)",
            ${values.serviceTax} AS "Service Tax (USD)",
            ${values.platformTax} AS "Platform Tax (USD)",
            ${values.otherTax} AS "Other Tax (USD)",
            ${values.adminFee} AS "Admin Fee (USD)",
            ${safeTotalUsdSql("a")} AS "Gross Booking (USD)"
          ${PLATFORM_REVENUE_JOIN}
          WHERE ${where}
          ORDER BY a.created_at DESC
          LIMIT $${nextIdx}
        `;
        const result = await pool.query(sql, [...params, limit]);
        const csv = toCsv(result.rows, PLATFORM_REVENUE_CSV_COLUMNS);
        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader(
          "Content-Disposition",
          `attachment; filename="platform-revenue-report-${new Date().toISOString().slice(0, 10)}.csv"`,
        );
        res.send(csv);
      } catch (err: any) {
        console.error("[platform-revenue-report-csv]", err);
        res.status(500).json({ message: err.message || "Failed to export platform revenue report" });
      }
    },
  );

  // Shared query builder — returns { sql, params }
  function buildMasterWhere(q: Record<string, any>, countryFilter: string | null) {
    const conditions: string[] = ["1=1"];
    const params: any[] = [];
    let idx = 1;

    if (countryFilter) {
      conditions.push(`a.country_code::text = $${idx++}`);
      params.push(countryFilter);
    }
    if (q.dateFrom) {
      conditions.push(`a.created_at >= $${idx++}::timestamptz`);
      params.push(q.dateFrom);
    }
    if (q.dateTo) {
      conditions.push(`a.created_at < ($${idx++}::date + INTERVAL '1 day')::timestamptz`);
      params.push(q.dateTo);
    }
    if (q.status && q.status !== "all") {
      conditions.push(`a.status::text = $${idx++}`);
      params.push(q.status);
    }
    if (q.paymentStatus && q.paymentStatus !== "all") {
      conditions.push(`pay.status::text = $${idx++}`);
      params.push(q.paymentStatus);
    }
    if (q.visitType && q.visitType !== "all") {
      conditions.push(`a.visit_type::text = $${idx++}`);
      params.push(q.visitType);
    }
    if (q.refundStatus && q.refundStatus !== "all") {
      conditions.push(`a.refund_status = $${idx++}`);
      params.push(q.refundStatus);
    }
    if (q.search) {
      const s = `%${q.search}%`;
      conditions.push(`(
        a.appointment_number ILIKE $${idx} OR
        pu.first_name ILIKE $${idx} OR pu.last_name ILIKE $${idx} OR pu.email ILIKE $${idx} OR
        pru.first_name ILIKE $${idx} OR pru.last_name ILIKE $${idx} OR pru.email ILIKE $${idx} OR
        svc.name ILIKE $${idx} OR
        a.promo_code ILIKE $${idx} OR
        pay.stripe_payment_id ILIKE $${idx} OR
        CAST(a.id AS text) ILIKE $${idx}
      )`);
      params.push(s);
      idx++;
    }

    return { where: conditions.join(" AND "), params, nextIdx: idx };
  }

  const MASTER_JOIN = `
    FROM appointments a
    JOIN users pu  ON pu.id  = a.patient_id
    JOIN providers prov ON prov.id = a.provider_id
    JOIN users pru ON pru.id = prov.user_id
    LEFT JOIN services svc  ON svc.id  = a.service_id
    LEFT JOIN payments pay  ON pay.appointment_id = a.id
    LEFT JOIN provider_earnings pe ON pe.appointment_id = a.id
    LEFT JOIN invoices inv ON inv.appointment_id = a.id AND COALESCE(inv.invoice_type, 'service_invoice') = 'service_invoice'
  `;

  // GET /api/admin/financial/master-report — paginated rows
  app.get(
    "/api/admin/financial/master-report",
    ...mw,
    async (req: AuthRequest, res: Response) => {
      try {
        const q = req.query as Record<string, any>;
        const countryFilter = listingCountryFilter(req.user!, q);
        const page  = Math.max(1, parseInt(q.page  || "1", 10));
        const limit = Math.min(200, Math.max(1, parseInt(q.limit || "50", 10)));
        const offset = (page - 1) * limit;
        const sortBy  = ["created_at","total_amount","start_at","status"].includes(q.sortBy) ? q.sortBy : "created_at";
        const sortDir = q.sortDir === "asc" ? "ASC" : "DESC";

        const { where, params, nextIdx } = buildMasterWhere(q, countryFilter);

        const countSql = `SELECT COUNT(*) AS total ${MASTER_JOIN} WHERE ${where}`;
        const dataSql = `
          SELECT
            a.id,
            a.appointment_number,
            a.status,
            pay.status AS payment_status,
            a.visit_type,
            svc.location_mode,
            a.created_at,
            a.updated_at,
            a.start_at,
            a.end_at,
            a.provider_timezone,
            a.country_code,
             a.notes AS booking_note,
            a.total_amount,
            a.final_total_usd,
            COALESCE(a.booking_currency, a.display_currency, CASE a.country_code::text WHEN 'IR' THEN 'IRR' WHEN 'HU' THEN 'HUF' ELSE 'USD' END) AS booking_currency,
            a.display_currency,
            a.display_amount,
            a.exchange_rate_used,
            a.platform_fee_amount,
             a.commission_amount,
             ${providerCommissionUsdExpr} AS provider_commission_usd,
            a.promo_code,
            a.promo_discount,
            a.tax_amount,
             a.service_tax_rate,
             a.service_tax_amount,
             a.platform_tax_rate,
             a.platform_tax_amount,
            a.refund_amount,
            a.refund_status,
            a.service_price_snapshot,
            a.payment_method AS appt_payment_method,
            -- Patient
            pu.id          AS patient_id,
            pu.first_name  AS patient_first_name,
            pu.last_name   AS patient_last_name,
            pu.email       AS patient_email,
            pu.country_code::text AS patient_country,
            pu.city        AS patient_city,
            -- Provider
            prov.id        AS provider_id,
            pru.first_name AS provider_first_name,
            pru.last_name  AS provider_last_name,
            pru.email      AS provider_email,
            prov.provider_type::text AS provider_category,
            prov.country_code::text  AS provider_country,
            prov.city      AS provider_city,
            prov.clinic_name,
            -- Service
            svc.id         AS service_id,
            svc.name       AS service_name,
            svc.duration   AS service_duration,
            prov.provider_type::text AS service_category,
            -- Payment
            pay.id                    AS payment_id,
            pay.payment_method        AS payment_method,
            pay.stripe_payment_id     AS stripe_payment_id,
            pay.amount                AS payment_amount,
            pay.status                AS payment_record_status,
            pay.refund_status         AS payment_refund_status,
            pay.refunded_amount       AS payment_refunded_amount,
            -- Provider earnings
            pe.id               AS earning_id,
            pe.provider_net_earnings_amount_usd AS provider_net_earnings_usd,
            pe.platform_fee     AS earning_platform_fee,
            pe.total_amount     AS earning_total_amount,
            pe.status           AS earning_status,
            pe.payout_reference AS payout_reference,
            pe.paid_at          AS earning_paid_at,
            -- Invoice
            inv.id             AS invoice_id,
            inv.invoice_number AS invoice_number,
            inv.status         AS invoice_status
          ${MASTER_JOIN}
          WHERE ${where}
          ORDER BY a.${sortBy} ${sortDir}
          LIMIT $${nextIdx} OFFSET $${nextIdx + 1}
        `;

        const [countRes, dataRes] = await Promise.all([
          pool.query(countSql, params),
          pool.query(dataSql, [...params, limit, offset]),
        ]);

        const total = Number(countRes.rows[0].total);
        res.json({
          rows: dataRes.rows,
          total,
          page,
          limit,
          totalPages: Math.ceil(total / limit),
        });
      } catch (err: any) {
        console.error("[master-report]", err);
        res.status(500).json({ message: err.message });
      }
    },
  );

  // GET /api/admin/financial/master-report/summary — KPI cards
  app.get(
    "/api/admin/financial/master-report/summary",
    ...mw,
    async (req: AuthRequest, res: Response) => {
      try {
        const q = req.query as Record<string, any>;
        const countryFilter = listingCountryFilter(req.user!, q);
        const { where, params } = buildMasterWhere(q, countryFilter);

        // Use final_total_usd (USD-normalized) when available; fall back to total_amount
        // for rows created before the column was added. This gives correct USD platform totals
        // even when bookings were made in HUF or IRR.
        const sql = `
          SELECT
            COUNT(*)                                                      AS total_bookings,
            COUNT(*) FILTER (WHERE a.status = 'completed')               AS completed_count,
            COUNT(*) FILTER (WHERE a.status IN ('cancelled','no_show','cancelled_by_patient','cancelled_by_provider'))   AS cancelled_count,
            COUNT(*) FILTER (WHERE a.refund_status = 'processed')        AS refunded_count,
            COALESCE(SUM(CASE WHEN pay.status IN ('paid','partially_refunded','refunded','disputed') THEN ${safeTotalUsdSql("a")} ELSE 0 END), 0)        AS gross_revenue,
            COALESCE(SUM(CASE WHEN pay.status IN ('paid','partially_refunded','refunded','disputed') AND a.total_amount::numeric > 0 THEN ROUND(COALESCE(a.platform_fee_amount::numeric,0) / a.total_amount::numeric * ${safeTotalUsdSql("a")}, 4) ELSE 0 END), 0) AS platform_revenue,
             COALESCE(SUM(CASE WHEN pay.status IN ('paid','partially_refunded','refunded','disputed') THEN ${providerCommissionUsdExpr} ELSE 0 END), 0) AS provider_commission,
            COALESCE(SUM(CASE
              WHEN pay.status IN ('paid','partially_refunded','refunded','disputed')
               AND COALESCE(pay.payment_method, pe.payment_method, 'card')
                     NOT IN ('cash', 'bank_transfer')
              THEN pe.provider_net_earnings_amount_usd::numeric ELSE 0 END), 0)       AS provider_earnings,
            COALESCE(SUM(CASE WHEN pay.refunded_amount > 0 THEN pay.refunded_amount::numeric ELSE 0 END), 0) AS total_refunds,
            COALESCE(SUM(CASE WHEN pay.status IN ('paid','partially_refunded','refunded','disputed') AND a.total_amount::numeric > 0 THEN ROUND(COALESCE(a.tax_amount::numeric,0) / a.total_amount::numeric * ${safeTotalUsdSql("a")}, 4) ELSE 0 END), 0) AS taxes_collected,
            COALESCE(SUM(CASE WHEN pay.status IN ('paid','partially_refunded','refunded','disputed') AND a.total_amount::numeric > 0 THEN ROUND(COALESCE(a.promo_discount::numeric,0) / a.total_amount::numeric * ${safeTotalUsdSql("a")}, 4) ELSE 0 END), 0) AS promo_discounts,
            COALESCE(SUM(CASE
              WHEN pe.status = 'pending'
               AND COALESCE(pay.payment_method, pe.payment_method, a.payment_method, 'card')
                     NOT IN ('cash', 'bank_transfer')
              THEN pe.provider_net_earnings_amount_usd::numeric ELSE 0 END), 0)       AS pending_payouts
          ${MASTER_JOIN}
          WHERE ${where}
        `;
        const currencyBreakdownSql = `
          SELECT
            COALESCE(a.booking_currency, a.display_currency, svc.currency, CASE a.country_code::text WHEN 'IR' THEN 'IRR' WHEN 'HU' THEN 'HUF' ELSE 'USD' END) AS currency,
            COUNT(*) AS booking_count,
            COALESCE(SUM(CASE WHEN pay.status IN ('paid','partially_refunded','refunded','disputed') THEN COALESCE(a.total_amount::numeric, 0) ELSE 0 END), 0) AS gross_local,
            COALESCE(SUM(CASE WHEN pay.status IN ('paid','partially_refunded','refunded','disputed') THEN ${safeTotalUsdSql("a")} ELSE 0 END), 0) AS gross_usd
          ${MASTER_JOIN}
          WHERE ${where}
          GROUP BY 1
          ORDER BY gross_usd DESC, booking_count DESC
        `;
        const [result, breakdownRes] = await Promise.all([
          pool.query(sql, params),
          pool.query(currencyBreakdownSql, params),
        ]);
        const r = result.rows[0];
        res.json({
          totalBookings:    Number(r.total_bookings),
          completedCount:   Number(r.completed_count),
          cancelledCount:   Number(r.cancelled_count),
          refundedCount:    Number(r.refunded_count),
          grossRevenue:     parseFloat(r.gross_revenue),
          platformRevenue:  parseFloat(r.platform_revenue),
          providerCommission: parseFloat(r.provider_commission),
          providerEarnings: parseFloat(r.provider_earnings),
          totalRefunds:     parseFloat(r.total_refunds),
          taxesCollected:   parseFloat(r.taxes_collected),
          promoDiscounts:   parseFloat(r.promo_discounts),
          pendingPayouts:   parseFloat(r.pending_payouts),
          currencyBreakdown: breakdownRes.rows.map((b: any) => ({
            currency: b.currency || "USD",
            bookingCount: Number(b.booking_count ?? 0),
            grossLocal: roundBookingAmount(Number(b.gross_local ?? 0), b.currency || "USD"),
            grossUsd: round2(Number(b.gross_usd ?? 0)),
          })),
        });
      } catch (err: any) {
        console.error("[master-report-summary]", err);
        res.status(500).json({ message: err.message });
      }
    },
  );

  // GET /api/admin/financial/master-report/:id/events — lifecycle timeline
  app.get(
    "/api/admin/financial/master-report/:id/events",
    ...mw,
    async (req: AuthRequest, res: Response) => {
      try {
        const { id } = req.params;
        const result = await pool.query(`
          SELECT ae.*,
                 u.first_name AS actor_first_name,
                 u.last_name  AS actor_last_name,
                 u.email      AS actor_email
          FROM appointment_events ae
          LEFT JOIN users u ON u.id = ae.actor_user_id
          WHERE ae.appointment_id = $1
          ORDER BY ae.created_at ASC
        `, [id]);
        res.json(result.rows);
      } catch (err: any) {
        res.status(500).json({ message: err.message });
      }
    },
  );

  // GET /api/admin/financial/master-report/export/csv — streaming CSV
  app.get(
    "/api/admin/financial/master-report/export/csv",
    ...mw,
    async (req: AuthRequest, res: Response) => {
      try {
        const q = req.query as Record<string, any>;
        const countryFilter = listingCountryFilter(req.user!, q);
        const { where, params, nextIdx } = buildMasterWhere(q, countryFilter);

        const limit = Math.min(100000, parseInt(q.limit || "100000", 10));
        const sql = `
          SELECT
            -- Section A: Booking
            a.appointment_number                        AS "Booking Ref",
            a.id                                        AS "Appointment ID",
            a.status                                    AS "Appointment Status",
            a.payment_status                            AS "Payment Status",
            TO_CHAR(a.created_at,'YYYY-MM-DD HH24:MI') AS "Created At",
            TO_CHAR(a.start_at,'YYYY-MM-DD HH24:MI')   AS "Appointment Date",
            TO_CHAR(a.end_at,'YYYY-MM-DD HH24:MI')     AS "Completion Date",
            TO_CHAR(a.updated_at,'YYYY-MM-DD HH24:MI') AS "Last Updated",
            a.visit_type                                AS "Visit Type",
            COALESCE(svc.location_mode, a.visit_type)  AS "Location Type",
            a.country_code                              AS "Country",
            -- Section B: Patient
            pu.id                                       AS "Member ID",
            pu.first_name || ' ' || pu.last_name       AS "Member Name",
            pu.email                                    AS "Member Email",
            pu.city                                     AS "Member City",
            -- Section C: Provider
            prov.id                                     AS "Provider ID",
            pru.first_name || ' ' || pru.last_name     AS "Provider Name",
            pru.email                                   AS "Provider Email",
            prov.provider_type                          AS "Provider Category",
            prov.city                                   AS "Provider City",
            prov.clinic_name                            AS "Clinic Name",
            -- Section D: Service
            svc.id                                      AS "Service ID",
            svc.name                                    AS "Service Name",
            prov.provider_type::text                    AS "Service Category",
            svc.duration                                AS "Duration (min)",
            -- Section E: Financial
            COALESCE(a.booking_currency, a.display_currency, svc.currency, CASE a.country_code::text WHEN 'IR' THEN 'IRR' WHEN 'HU' THEN 'HUF' ELSE 'USD' END) AS "Booking Currency",
            a.total_amount                              AS "Booking Amount",
            a.exchange_rate_used                        AS "Exchange Rate Used",
            ${safeTotalUsdSql("a")}                     AS "Normalized USD Amount",
            a.platform_fee_amount                       AS "Platform Fee (Booking Currency)",
            ${platformUsdExpr("platform_fee_amount")}   AS "Platform Fee (USD)",
             a.commission_amount                         AS "Provider Commission",
             ${providerCommissionUsdExpr}                AS "Provider Commission (USD)",
            pe.provider_net_earnings_amount_usd        AS "Provider Net Earnings (USD)",
            a.promo_discount                            AS "Promo Discount",
            a.promo_code                                AS "Promo Code",
             a.service_tax_rate                          AS "Service Tax Rate",
             a.service_tax_amount                        AS "Service Tax",
             a.platform_tax_rate                         AS "Platform Tax Rate",
             a.platform_tax_amount                       AS "Platform Tax",
             a.tax_amount                                AS "Total Tax",
            a.refund_amount                             AS "Refund Amount",
            a.refund_status                             AS "Refund Status",
            -- Section F: Payment
            pay.payment_method                          AS "Payment Method",
            pay.status                                  AS "Payment Gateway Status",
            pay.stripe_payment_id                       AS "Stripe Payment Intent ID",
            -- Section G: Payout
            pe.status                                   AS "Provider Earnings Status",
            pe.payout_reference                         AS "Payout Reference",
            TO_CHAR(pe.paid_at,'YYYY-MM-DD')            AS "Payout Date",
            -- Section H: Audit
            inv.invoice_number                          AS "Invoice Number",
            inv.status                                  AS "Invoice Status",
            a.id                                        AS "Audit Reference"
          ${MASTER_JOIN}
          WHERE ${where}
          ORDER BY a.created_at DESC
          LIMIT $${nextIdx}
        `;
        const result = await pool.query(sql, [...params, limit]);
        const cols = Object.keys(result.rows[0] || {});
        const csv = toCsv(result.rows, cols);

        res.setHeader("Content-Type", "text/csv");
        res.setHeader("Content-Disposition", `attachment; filename="financial-master-report-${new Date().toISOString().slice(0,10)}.csv"`);
        res.send(csv);
      } catch (err: any) {
        console.error("[master-report-csv]", err);
        res.status(500).json({ message: err.message });
      }
    },
  );

  // ── GET /api/admin/analytics/memberships ─────────────────────────────────
  app.get(
    "/api/admin/analytics/memberships",
    authenticateToken,
    requireAdmin,
    async (req: AuthRequest, res: Response) => {
      const countryFilter = listingCountryFilter(req.user!, req.query as Record<string, any>);
      const client = await pool.connect();
      try {
        const countryClause = countryFilter ? `AND up.country_code::text = $1` : "";
        const params: any[] = countryFilter ? [countryFilter] : [];

        const summaryRes = await client.query(
          `SELECT
             COUNT(DISTINCT up.id)                                                          AS total_purchases,
             COUNT(DISTINCT up.id) FILTER (WHERE up.status = 'active')                     AS active_count,
             COUNT(DISTINCT up.id) FILTER (WHERE up.status IN ('expired','renewed'))        AS completed_count,
             COUNT(DISTINCT up.id) FILTER (WHERE up.status = 'cancelled')                   AS cancelled_count,
             COALESCE(SUM(up.price_paid) FILTER (WHERE up.status != 'cancelled'), 0)        AS total_revenue_usd,
             COUNT(DISTINCT up.user_id)                                                     AS unique_subscribers,
             COUNT(DISTINCT up.package_id)                                                  AS unique_packages
           FROM user_packages up
           WHERE 1=1 ${countryClause}`,
          params,
        );

        const idx = params.length + 1;
        const trendRes = await client.query(
          `SELECT
             TO_CHAR(DATE_TRUNC('month', up.created_at), 'Mon YYYY') AS month,
             DATE_TRUNC('month', up.created_at)                       AS month_ts,
             COUNT(*)                                                  AS purchases,
             COALESCE(SUM(up.price_paid), 0)                           AS revenue_usd
           FROM user_packages up
           WHERE up.created_at >= NOW() - INTERVAL '12 months'
             ${countryFilter ? `AND up.country_code::text = $1` : ""}
           GROUP BY DATE_TRUNC('month', up.created_at)
           ORDER BY month_ts`,
          params,
        );

        const packagesRes = await client.query(
          `SELECT
             p.name,
             p.currency,
             p.price,
             COUNT(up.id)                                              AS total_sales,
             COUNT(up.id) FILTER (WHERE up.status = 'active')         AS active_sales,
             COALESCE(SUM(up.price_paid) FILTER (WHERE up.status != 'cancelled'), 0) AS revenue_usd
           FROM packages p
           LEFT JOIN user_packages up ON up.package_id = p.id
             ${countryFilter ? `AND up.country_code::text = $1` : ""}
           WHERE p.is_active = true
             ${countryFilter ? `AND p.country_code::text = $1` : ""}
           GROUP BY p.id, p.name, p.currency, p.price
           ORDER BY total_sales DESC
           LIMIT 20`,
          params,
        );

        const summary = summaryRes.rows[0] || {};
        res.json({
          canonical_currency: "USD",
          summary: {
            totalPurchases: Number(summary.total_purchases ?? 0),
            activeCount: Number(summary.active_count ?? 0),
            completedCount: Number(summary.completed_count ?? 0),
            cancelledCount: Number(summary.cancelled_count ?? 0),
            totalRevenueUsd: Number(summary.total_revenue_usd ?? 0),
            uniqueSubscribers: Number(summary.unique_subscribers ?? 0),
            uniquePackages: Number(summary.unique_packages ?? 0),
          },
          trend: trendRes.rows.map((r: any) => ({
            month: r.month,
            purchases: Number(r.purchases),
            revenueUsd: Number(r.revenue_usd),
          })),
          packages: packagesRes.rows.map((r: any) => ({
            name: r.name,
            currency: r.currency,
            price: Number(r.price),
            totalSales: Number(r.total_sales),
            activeSales: Number(r.active_sales),
            revenueUsd: Number(r.revenue_usd),
          })),
        });
      } catch (err: any) {
        console.error("[memberships-analytics]", err);
        res.status(500).json({ message: "Failed to load membership analytics" });
      } finally {
        client.release();
      }
    },
  );

  // ── GET /api/admin/analytics/compliance ──────────────────────────────────
  app.get(
    "/api/admin/analytics/compliance",
    authenticateToken,
    requireAdmin,
    async (req: AuthRequest, res: Response) => {
      const countryFilter = listingCountryFilter(req.user!, req.query as Record<string, any>);
      const client = await pool.connect();
      try {
        const cc = countryFilter ? `AND country_code::text = $1` : "";
        const params: any[] = countryFilter ? [countryFilter] : [];

        const providerStatusRes = await client.query(
          `SELECT
             status::text,
             COUNT(*) AS cnt
           FROM providers
           WHERE 1=1 ${cc}
           GROUP BY status::text`,
          params,
        );

        const docStatusRes = await client.query(
          `SELECT
             pd.document_type,
             pd.verification_status::text,
             COUNT(*) AS cnt
           FROM provider_documents pd
           JOIN providers p ON p.id = pd.provider_id
           WHERE 1=1 ${countryFilter ? `AND p.country_code::text = $1` : ""}
           GROUP BY pd.document_type, pd.verification_status::text`,
          params,
        );

        const expiryRes = await client.query(
          `SELECT
             pd.document_type,
              COUNT(*) FILTER (WHERE NULLIF(pd.expiry_date, '')::date BETWEEN CURRENT_DATE AND CURRENT_DATE + 30) AS expiring_30d,
              COUNT(*) FILTER (WHERE NULLIF(pd.expiry_date, '')::date BETWEEN CURRENT_DATE AND CURRENT_DATE + 60) AS expiring_60d,
              COUNT(*) FILTER (WHERE NULLIF(pd.expiry_date, '')::date BETWEEN CURRENT_DATE AND CURRENT_DATE + 90) AS expiring_90d,
              COUNT(*) FILTER (WHERE NULLIF(pd.expiry_date, '')::date < CURRENT_DATE)                         AS already_expired
           FROM provider_documents pd
           JOIN providers p ON p.id = pd.provider_id
            WHERE NULLIF(pd.expiry_date, '') IS NOT NULL
             ${countryFilter ? `AND p.country_code::text = $1` : ""}
           GROUP BY pd.document_type`,
          params,
        );

        const pendingKycRes = await client.query(
          `SELECT COUNT(*) AS cnt FROM providers WHERE status IN ('pending_approval','submitted','under_review') ${cc}`,
          params,
        );

        const recentAuditRes = await client.query(
          `SELECT action::text, entity_type, COUNT(*) AS cnt, MAX(created_at) AS last_at
           FROM audit_logs
           WHERE created_at >= NOW() - INTERVAL '7 days'
           GROUP BY action::text, entity_type
           ORDER BY cnt DESC
           LIMIT 20`,
        );

        res.json({
          providerStatusBreakdown: providerStatusRes.rows.map((r: any) => ({
            status: r.status,
            count: Number(r.cnt),
          })),
          documentStatusBreakdown: docStatusRes.rows.map((r: any) => ({
            documentType: r.document_type,
            verificationStatus: r.verification_status,
            count: Number(r.cnt),
          })),
          documentExpiry: expiryRes.rows.map((r: any) => ({
            documentType: r.document_type,
            expiring30d: Number(r.expiring_30d),
            expiring60d: Number(r.expiring_60d),
            expiring90d: Number(r.expiring_90d),
            alreadyExpired: Number(r.already_expired),
          })),
          pendingKycCount: Number(pendingKycRes.rows[0]?.cnt ?? 0),
          recentAuditActivity: recentAuditRes.rows.map((r: any) => ({
            action: r.action,
            entityType: r.entity_type,
            count: Number(r.cnt),
            lastAt: r.last_at,
          })),
        });
      } catch (err: any) {
        console.error("[compliance-analytics]", err);
        res.status(500).json({ message: "Failed to load compliance analytics" });
      } finally {
        client.release();
      }
    },
  );

  // ── Provider Bank Account Verification & Management ───────────────────────
  app.get(
    "/api/admin/provider-bank-accounts",
    authenticateToken,
    requireAdmin,
    requirePermission(PERMISSIONS.PAYMENTS_VIEW),
    async (req: AuthRequest, res: Response) => {
      try {
        const country = listingCountryFilter(req.user!, req.query as Record<string, unknown>);
        const statusParam = String(req.query.status || "all").trim().toLowerCase();
        const searchRaw = String(req.query.search || "").trim().toLowerCase();

        const params: unknown[] = [];
        const conditions: string[] = [];
        if (country) {
          params.push(country);
          conditions.push(`COALESCE(p.country_code::text, pba.country_code) = $${params.length}`);
        }
        const whereBase = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

        const countsRes = await pool.query<{ status: string; cnt: string }>(
          `SELECT pba.status, COUNT(*)::text AS cnt
           FROM provider_bank_accounts pba
           LEFT JOIN providers p ON p.id = pba.provider_id
           ${whereBase}
           GROUP BY pba.status`,
          params,
        );
        const counts = { all: 0, pending: 0, active: 0, inactive: 0, rejected: 0 };
        for (const row of countsRes.rows) {
          const n = Number(row.cnt || 0);
          counts.all += n;
          if (row.status === "pending") counts.pending = n;
          else if (row.status === "active") counts.active = n;
          else if (row.status === "inactive") counts.inactive = n;
          else if (row.status === "rejected") counts.rejected = n;
        }

        const listParams = [...params];
        const listConds = [...conditions];
        if (["pending", "active", "inactive", "rejected"].includes(statusParam)) {
          listParams.push(statusParam);
          listConds.push(`pba.status = $${listParams.length}`);
        }
        if (searchRaw) {
          const words = searchRaw.split(/\s+/).filter(Boolean).slice(0, 6);
          for (const word of words) {
            listParams.push(`%${word}%`);
            const idx = listParams.length;
            listConds.push(`(
              LOWER(COALESCE(p.clinic_name, '')) LIKE $${idx}
              OR LOWER(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')) LIKE $${idx}
              OR LOWER(COALESCE(u.email, '')) LIKE $${idx}
              OR LOWER(COALESCE(pba.bank_name, '')) LIKE $${idx}
              OR LOWER(COALESCE(pba.account_holder, '')) LIKE $${idx}
              OR LOWER(COALESCE(pba.account_number, '')) LIKE $${idx}
              OR LOWER(COALESCE(pba.iban_number, '')) LIKE $${idx}
              OR LOWER(COALESCE(pba.swift_code, '')) LIKE $${idx}
            )`);
          }
        }
        const whereList = listConds.length > 0 ? `WHERE ${listConds.join(" AND ")}` : "";

        const listRes = await pool.query(
          `SELECT
             pba.id,
             pba.provider_id,
             pba.bank_name,
             pba.account_holder,
             pba.payment_rail,
             pba.routing_number,
             pba.iban_number,
             pba.swift_code,
             pba.account_number,
             pba.status,
             pba.is_verified,
             COALESCE(p.country_code::text, pba.country_code) AS country_code,
             pba.submitted_at,
             pba.reviewed_at,
             pba.review_note,
             pba.created_at,
             pba.updated_at,
             COALESCE(NULLIF(TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')), ''), p.clinic_name, 'Unknown') AS provider_name,
             p.clinic_name,
             p.status AS provider_status,
             u.email AS provider_email,
             CONCAT_WS(' ', rev.first_name, rev.last_name) AS reviewed_by_name
           FROM provider_bank_accounts pba
           LEFT JOIN providers p ON p.id = pba.provider_id
           LEFT JOIN users u ON u.id = p.user_id
           LEFT JOIN users rev ON rev.id = pba.reviewed_by_user_id
           ${whereList}
           ORDER BY
             CASE pba.status
               WHEN 'pending' THEN 0
               WHEN 'active' THEN 1
               WHEN 'inactive' THEN 2
               ELSE 3
             END,
             pba.updated_at DESC NULLS LAST,
             pba.created_at DESC NULLS LAST`,
          listParams,
        );

        res.json({
          accounts: listRes.rows,
          counts,
        });
      } catch (err: any) {
        console.error("[GET /api/admin/provider-bank-accounts]", err);
        res.status(500).json({ message: "Failed to load provider bank accounts" });
      }
    },
  );

  app.post(
    "/api/admin/provider-bank-accounts/:id/approve",
    authenticateToken,
    requireAdmin,
    requirePermission(PERMISSIONS.PAYMENTS_MANAGE),
    async (req: AuthRequest, res: Response) => {
      const note = typeof req.body?.note === "string" ? req.body.note.trim().slice(0, 500) : null;
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const targetRes = await client.query<ProviderBankAccountRow & { provider_user_id: string | null; provider_country: string | null }>(
          `SELECT pba.*, p.user_id AS provider_user_id, COALESCE(p.country_code::text, pba.country_code) AS provider_country
           FROM provider_bank_accounts pba
           LEFT JOIN providers p ON p.id = pba.provider_id
           WHERE pba.id = $1
           FOR UPDATE OF pba`,
          [req.params.id],
        );
        const row = targetRes.rows[0];
        if (!row) {
          await client.query("ROLLBACK");
          client.release();
          return res.status(404).json({ message: "Bank account record not found" });
        }
        const targetCountry = isCountryCode(row.provider_country) ? row.provider_country : null;
        if (!canAccessCountry(req.user!, targetCountry)) {
          await client.query("ROLLBACK");
          client.release();
          return res.status(403).json({ message: "Cross-country bank account access denied" });
        }
        if (row.status === "active") {
          await client.query("ROLLBACK");
          client.release();
          return res.json({ ok: true, status: "active", changed: false });
        }

        // Deactivate any previously active bank account for this provider
        await client.query(
          `UPDATE provider_bank_accounts
           SET status = 'inactive', updated_at = NOW()
           WHERE provider_id = $1 AND status = 'active' AND id <> $2`,
          [row.provider_id, row.id],
        );

        const updatedRes = await client.query<ProviderBankAccountRow>(
          `UPDATE provider_bank_accounts
           SET status = 'active',
               is_verified = TRUE,
               reviewed_by_user_id = $2,
               reviewed_at = NOW(),
               review_note = COALESCE($3, review_note),
               updated_at = NOW()
           WHERE id = $1
           RETURNING *`,
          [row.id, req.user!.id, note],
        );
        const updated = updatedRes.rows[0];
        await syncProviderBankSnapshot(client, row.provider_id, updated);

        await client.query(
          `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, country_code)
           VALUES ($1, 'approve', 'provider_bank_account', $2, $3, $4)`,
          [
            req.user!.id,
            row.id,
            JSON.stringify({
              providerId: row.provider_id,
              bankName: updated.bank_name,
              accountNumberMasked: maskAccountValue(updated.account_number),
              note,
            }),
            targetCountry ?? "HU",
          ],
        );

        await client.query("COMMIT");
        client.release();

        if (row.provider_user_id) {
          storage.createNotification({
            userId: row.provider_user_id,
            type: "bank_account_approved",
            subject: "Bank account verified & activated",
            body: `Your bank account ${updated.bank_name} (${maskAccountValue(updated.account_number)}) has been verified and activated. Withdrawals are now enabled.`,
          }).catch(() => {});
        }

        return res.json({ ok: true, account: updated, changed: true });
      } catch (err: any) {
        await client.query("ROLLBACK").catch(() => {});
        client.release();
        console.error("[POST /api/admin/provider-bank-accounts/:id/approve]", err);
        return res.status(500).json({ message: "Failed to approve bank account" });
      }
    },
  );

  app.post(
    "/api/admin/provider-bank-accounts/:id/reject",
    authenticateToken,
    requireAdmin,
    requirePermission(PERMISSIONS.PAYMENTS_MANAGE),
    async (req: AuthRequest, res: Response) => {
      const reason = typeof req.body?.reason === "string" ? req.body.reason.trim().slice(0, 500) : "";
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const targetRes = await client.query<ProviderBankAccountRow & { provider_user_id: string | null; provider_country: string | null }>(
          `SELECT pba.*, p.user_id AS provider_user_id, COALESCE(p.country_code::text, pba.country_code) AS provider_country
           FROM provider_bank_accounts pba
           LEFT JOIN providers p ON p.id = pba.provider_id
           WHERE pba.id = $1
           FOR UPDATE OF pba`,
          [req.params.id],
        );
        const row = targetRes.rows[0];
        if (!row) {
          await client.query("ROLLBACK");
          client.release();
          return res.status(404).json({ message: "Bank account record not found" });
        }
        const targetCountry = isCountryCode(row.provider_country) ? row.provider_country : null;
        if (!canAccessCountry(req.user!, targetCountry)) {
          await client.query("ROLLBACK");
          client.release();
          return res.status(403).json({ message: "Cross-country bank account access denied" });
        }
        if (row.status !== "pending") {
          await client.query("ROLLBACK");
          client.release();
          return res.status(400).json({ message: `Only pending bank accounts can be rejected (current status: ${row.status})` });
        }

        const updatedRes = await client.query<ProviderBankAccountRow>(
          `UPDATE provider_bank_accounts
           SET status = 'rejected',
               is_verified = FALSE,
               reviewed_by_user_id = $2,
               reviewed_at = NOW(),
               review_note = $3,
               updated_at = NOW()
           WHERE id = $1
           RETURNING *`,
          [row.id, req.user!.id, reason || "Rejected by admin"],
        );
        const updated = updatedRes.rows[0];

        await client.query(
          `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, country_code)
           VALUES ($1, 'reject', 'provider_bank_account', $2, $3, $4)`,
          [
            req.user!.id,
            row.id,
            JSON.stringify({
              providerId: row.provider_id,
              bankName: updated.bank_name,
              reason: reason || "Rejected by admin",
            }),
            targetCountry ?? "HU",
          ],
        );

        await client.query("COMMIT");
        client.release();

        if (row.provider_user_id) {
          storage.createNotification({
            userId: row.provider_user_id,
            type: "bank_account_rejected",
            subject: "Bank account verification rejected",
            body: `Your bank account submission (${updated.bank_name} ${maskAccountValue(updated.account_number)}) was rejected.${reason ? ` Reason: ${reason}` : ""} Please submit updated details for review.`,
          }).catch(() => {});
        }

        return res.json({ ok: true, account: updated });
      } catch (err: any) {
        await client.query("ROLLBACK").catch(() => {});
        client.release();
        console.error("[POST /api/admin/provider-bank-accounts/:id/reject]", err);
        return res.status(500).json({ message: "Failed to reject bank account" });
      }
    },
  );

  app.post(
    "/api/admin/provider-bank-accounts/:id/status",
    authenticateToken,
    requireAdmin,
    requirePermission(PERMISSIONS.PAYMENTS_MANAGE),
    async (req: AuthRequest, res: Response) => {
      const nextStatus = req.body?.status;
      const note = typeof req.body?.note === "string" ? req.body.note.trim().slice(0, 500) : null;
      if (nextStatus !== "active" && nextStatus !== "inactive") {
        return res.status(400).json({ message: "Status must be 'active' or 'inactive'" });
      }
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const targetRes = await client.query<ProviderBankAccountRow & { provider_user_id: string | null; provider_country: string | null }>(
          `SELECT pba.*, p.user_id AS provider_user_id, COALESCE(p.country_code::text, pba.country_code) AS provider_country
           FROM provider_bank_accounts pba
           LEFT JOIN providers p ON p.id = pba.provider_id
           WHERE pba.id = $1
           FOR UPDATE OF pba`,
          [req.params.id],
        );
        const row = targetRes.rows[0];
        if (!row) {
          await client.query("ROLLBACK");
          client.release();
          return res.status(404).json({ message: "Bank account record not found" });
        }
        const targetCountry = isCountryCode(row.provider_country) ? row.provider_country : null;
        if (!canAccessCountry(req.user!, targetCountry)) {
          await client.query("ROLLBACK");
          client.release();
          return res.status(403).json({ message: "Cross-country bank account access denied" });
        }
        if (row.status !== "active" && row.status !== "inactive") {
          await client.query("ROLLBACK");
          client.release();
          return res.status(400).json({ message: "Use approve or reject for pending bank account submissions." });
        }
        if (nextStatus === "active") {
          await client.query(
            `UPDATE provider_bank_accounts
             SET status = 'inactive', updated_at = NOW()
             WHERE provider_id = $1 AND status = 'active' AND id <> $2`,
            [row.provider_id, row.id],
          );
        }

        const updatedRes = await client.query<ProviderBankAccountRow>(
          `UPDATE provider_bank_accounts
           SET status = $2,
               is_verified = CASE WHEN $2 = 'active' THEN TRUE ELSE is_verified END,
               reviewed_by_user_id = $3,
               reviewed_at = NOW(),
               review_note = COALESCE($4, review_note),
               updated_at = NOW()
           WHERE id = $1
           RETURNING *`,
          [row.id, nextStatus, req.user!.id, note],
        );
        const updated = updatedRes.rows[0];
        if (nextStatus === "active") {
          await syncProviderBankSnapshot(client, row.provider_id, updated);
        } else if (row.status === "active") {
          await syncProviderBankSnapshot(client, row.provider_id, null);
        }

        await client.query(
          `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, country_code)
           VALUES ($1, 'update', 'provider_bank_account', $2, $3, $4)`,
          [
            req.user!.id,
            row.id,
            JSON.stringify({
              providerId: row.provider_id,
              status: nextStatus,
              bankName: updated.bank_name,
              note,
            }),
            targetCountry ?? "HU",
          ],
        );

        await client.query("COMMIT");
        client.release();

        if (row.provider_user_id) {
          storage.createNotification({
            userId: row.provider_user_id,
            type: nextStatus === "active" ? "bank_account_approved" : "bank_account_deactivated",
            subject: nextStatus === "active" ? "Bank account activated" : "Bank account deactivated",
            body: nextStatus === "active"
              ? `Your bank account ${updated.bank_name} (${maskAccountValue(updated.account_number)}) is now active for withdrawals.`
              : `Your bank account ${updated.bank_name} (${maskAccountValue(updated.account_number)}) has been set to inactive. Withdrawals are paused until an active bank account is verified.`,
          }).catch(() => {});
        }

        return res.json({ ok: true, account: updated });
      } catch (err: any) {
        await client.query("ROLLBACK").catch(() => {});
        client.release();
        console.error("[POST /api/admin/provider-bank-accounts/:id/status]", err);
        return res.status(500).json({ message: "Failed to update bank account status" });
      }
    },
  );
}
