/**
 * Provider Wallet & Payouts — earnings, payout requests, wallet ledger
 * Extracted from provider.routes.ts
 */

import type { Express, Request, Response } from "express";
import { storage } from "../storage";
import { db, pool } from "../db";
import { z } from "zod";
import { eq, and, desc, or, inArray, gte, lte, asc } from "drizzle-orm";
import {
  insertServiceSchema,
  updateServiceSchema,
  insertPractitionerSchema,
  insertServicePractitionerSchema,
  insertGroupSessionSchema,
  insertProviderTimeOffSchema,
  insertServicePackageSchema,
  services,
  practitioners,
  servicePractitioners,
  reviews,
  providers,
  users,
  providerDocuments,
} from "@shared/schema";
import { normalizeLang } from "../services/i18n";
import { localizeSharedMedicalTerm } from "@shared/medical-catalog";
import { localizePersonName } from "@shared/display-localization";
import {
  authenticateToken,
  optionalAuth,
  requireAdmin,
  requireGlobalAdmin,
  type AuthRequest,
  invalidateAuthCache,
} from "../middleware/auth";
import {
  type CountryCode,
  SUPPORTED_COUNTRIES,
  isCountryCode,
  isAdminRole,
  isGlobalAdmin,
  adminScopeFor,
  canAccessCountry,
  listingCountryFilter,
  countryCurrency,
} from "../middleware/country";
import { dispatchNotification } from "../services/notification-dispatcher";
import { trackEvent } from "../services/analyticsTracker";
import { getRates, fromUSDSync, toUSDSync, formatSync } from "../services/currency";
import { getStripe, isStripeConfigured, createCheckoutSession } from "../stripe";
import { round2, roundBookingAmount } from "../lib/math";
import { currencyFractionDigits, nativeCurrencyForCountry } from "@shared/currency";
import { paymentLimiter } from "../middleware/rateLimiter";
import { rejectIfPlatformFrozen } from "../lib/circuit-breaker";
import {
  uploadAvatarImage,
  uploadGalleryImage,
  deleteCloudinaryImage,
  deleteCloudinaryFile,
  isCloudinaryConfigured,
  uploadDocumentFile,
  uploadCredentialFile,
  generateSignedDocumentUrl,
} from "../services/cloudinary";
import {
  scoreProvider,
  rankProviders,
  type PatientContext,
  type ProviderCandidate,
} from "../services/providerMatcher";
import { providerListCache, providerSearchCache } from "../lib/cache";
import {
  sanitizeUser,
  sanitizeProviderWithUser,
  sanitizeProviderListItem,
} from "../utils/sanitize";
import { logPayment, slog } from "../lib/logger";
import { requirePermission, PERMISSIONS } from "../middleware/rbac";
import {
  fireAdminNotification,
  sendAppointmentEmail,
} from "./shared/helpers";
import { checkConflict, getBufferSettings, BLOCKING_STATUSES } from "../conflictEngine";
import multer from "multer";
import { notify } from "../services/notification-dispatcher";
import { applyPendingCashFeeDeductions, linkCashFeeDeductionsToPayout } from "../lib/provider-settlement";
import { transitionProviderPayout } from "../lib/provider-payout-lifecycle";
import { creditProviderWalletTopup } from "../services/provider-wallet-topup.service";
import { getAppUrl, sanitizeInternalRedirect } from "../lib/google-oauth";
import {
  bankAccountInputSchema,
  normalizeBankInput,
  maskAccountValue,
  getActiveVerifiedBankAccount,
  getProviderBankAccountState,
} from "../lib/provider-bank-account";

export function registerProviderWalletPayoutsRoutes(app: Express): void {
  app.get("/api/provider/earnings", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      if (req.user?.role !== "provider") {
        return res.status(403).json({ message: "Provider account required" });
      }
      const provider = await storage.getProviderByUserId(req.user.id);
      if (!provider) return res.status(404).json({ message: "Provider not found" });

      // Completion can be written by an admin/import/recovery path without
      // going through the normal status handler. Reconcile those rows before
      // reading the tab so a completed, paid appointment cannot silently
      // disappear from the provider's earnings history. recordProviderEarning
      // is idempotent and protects the wallet credit with the appointment
      // uniqueness constraint, so this is safe on every refresh.
      const missingEarnings = await pool.query<{ id: string }>(`
        SELECT a.id
        FROM appointments a
        LEFT JOIN provider_earnings pe ON pe.appointment_id = a.id
        LEFT JOIN LATERAL (
          SELECT p.status
          FROM payments p
          WHERE p.appointment_id = a.id
          ORDER BY p.created_at DESC
          LIMIT 1
        ) pay ON true
        WHERE a.provider_id = $1
          AND a.status = 'completed'
          AND pay.status IN ('paid', 'partially_refunded', 'refunded', 'disputed')
          AND pe.id IS NULL
        ORDER BY a.updated_at DESC
        LIMIT 100
      `, [provider.id]);

      for (const row of missingEarnings.rows) {
        try {
          await storage.recordProviderEarning(row.id);
        } catch (reconcileError) {
          // Do not hide an otherwise valid earnings history because one
          // legacy/malformed appointment could not be reconciled.
          console.warn("[GET /api/provider/earnings] reconciliation skipped:", {
            appointmentId: row.id,
            error: reconcileError instanceof Error ? reconcileError.message : String(reconcileError),
          });
        }
      }

      const [richResult, summary] = await Promise.all([
        pool.query(`
          SELECT
            pe.id,
            pe.provider_id                                        AS "providerId",
            pe.appointment_id                                     AS "appointmentId",
            pe.status,
            pe.paid_at                                            AS "paidAt",
            pe.paid_by_user_id                                    AS "paidByUserId",
            pe.payout_reference                                   AS "payoutReference",
            pe.display_currency                                   AS "displayCurrency",
            pe.exchange_rate_used                                 AS "exchangeRateUsed",
            COALESCE(pe.provider_gross_earnings_amount_usd, pe.gross_provider_payout_usd) AS "providerGrossEarningsUsd",
            COALESCE(pe.provider_gross_earnings_amount_local, pe.display_amount) AS "providerGrossEarningsLocal",
            pe.provider_net_earnings_amount_usd                    AS "providerNetEarningsUsd",
            pe.provider_net_earnings_amount_local                 AS "providerNetEarningsLocal",
            pe.gross_provider_payout_usd                          AS "grossProviderPayoutUsd",
            pe.settlement_amount_usd                               AS "settlementAmountUsd",
           pe.cash_platform_fee_deduction_usd                     AS "cashPlatformFeeDeductionUsd",
           pe.cash_platform_tax_deduction_usd                     AS "cashPlatformTaxDeductionUsd",
           pe.cash_commission_deduction_usd                        AS "cashCommissionDeductionUsd",
            pe.cash_platform_fee_reversed_usd                       AS "cashPlatformFeeReversedUsd",
            pe.cash_platform_tax_reversed_usd                       AS "cashPlatformTaxReversedUsd",
            pe.cash_commission_reversed_usd                          AS "cashCommissionReversedUsd",
           pe.cash_wallet_debit_applied_usd                        AS "cashWalletDebitAppliedUsd",
             COALESCE(pay.payment_method, pe.payment_method, a.payment_method, 'card')
                                                                      AS "paymentMethod",
            pe.created_at                                         AS "createdAt",
            -- appointment context
            a.date                                                AS "appointmentDate",
            a.start_time                                          AS "startTime",
            a.visit_type                                          AS "visitType",
            a.appointment_number                                  AS "appointmentNumber",
            a.status                                              AS "appointmentStatus",
            pay.status                                             AS "paymentStatus",
            a.refund_status                                       AS "refundStatus",
            a.cancelled_by                                        AS "cancelledBy",
            a.cancelled_at                                        AS "cancelledAt",
            a.country_code                                        AS "countryCode",
            a.provider_gross_earnings_snapshot                    AS "providerGrossEarningsSnapshot",
            a.commission_amount                                   AS "providerCommissionLocal",
            a.provider_net_earnings_snapshot                      AS "providerNetEarningsSnapshot",
            -- service info
            s.name                                                AS "serviceName",
            -- patient info (first name only for privacy)
            u.first_name                                          AS "patientFirstName",
            u.last_name                                           AS "patientLastName"
          FROM provider_earnings pe
          LEFT JOIN appointments a  ON a.id  = pe.appointment_id
          LEFT JOIN LATERAL (
            SELECT p.status, p.payment_method
            FROM payments p
            WHERE p.appointment_id = a.id
            ORDER BY p.created_at DESC
            LIMIT 1
          ) pay ON true
          LEFT JOIN services     s  ON s.id  = a.service_id
          LEFT JOIN users        u  ON u.id  = a.patient_id
          WHERE pe.provider_id = $1
          ORDER BY pe.created_at DESC
        `, [provider.id]),
        storage.getEarningsSummary(provider.id).then(({
          platformRevenue: _platformRevenue,
          patientPlatformFees: _patientPlatformFees,
          totalPlatformRevenue: _totalPlatformRevenue,
          ...providerSummary
        }) => providerSummary),
      ]);

      res.json({ earnings: richResult.rows, summary });
    } catch (error) {
      console.error("[GET /api/provider/earnings] error:", error);
      res.status(500).json({ message: "Failed to fetch earnings" });
    }
  });

  // ── GET /api/provider/earnings/export  — CSV download ───────────────────
  app.get("/api/provider/earnings/export", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      if (req.user?.role !== "provider") return res.status(403).json({ message: "Provider account required" });
      const provider = await storage.getProviderByUserId(req.user.id);
      if (!provider) return res.status(404).json({ message: "Provider not found" });

      const result = await pool.query(`
        SELECT
          pe.created_at,
          a.appointment_number,
          a.date                    AS appointment_date,
          a.start_time,
          a.visit_type,
          s.name                    AS service_name,
          CONCAT(u.first_name, ' ', u.last_name) AS patient_name,
          COALESCE(pe.provider_gross_earnings_amount_local, pe.display_amount) AS provider_gross_earnings_local,
          a.commission_amount AS provider_commission_local,
          pe.provider_net_earnings_amount_local AS provider_net_earnings_local,
          COALESCE(pe.provider_net_earnings_amount_usd, 0) AS provider_net_earnings_usd,
           COALESCE(pe.cash_platform_fee_deduction_usd, 0)
             + COALESCE(pe.cash_platform_tax_deduction_usd, 0)
             + COALESCE(pe.cash_commission_deduction_usd, 0) AS provider_settlement_deduction_usd,
           COALESCE(pe.cash_platform_fee_reversed_usd, 0)
             + COALESCE(pe.cash_platform_tax_reversed_usd, 0)
             + COALESCE(pe.cash_commission_reversed_usd, 0) AS provider_settlement_reversal_usd,
           GREATEST(0,
             COALESCE(pe.cash_platform_fee_deduction_usd, 0)
             + COALESCE(pe.cash_platform_tax_deduction_usd, 0)
             + COALESCE(pe.cash_commission_deduction_usd, 0)
             - COALESCE(pe.cash_platform_fee_reversed_usd, 0)
             - COALESCE(pe.cash_platform_tax_reversed_usd, 0)
             - COALESCE(pe.cash_commission_reversed_usd, 0)) AS provider_net_settlement_deduction_usd,
          pe.settlement_amount_usd AS settlement_amount_usd,
           COALESCE(pay.payment_method, pe.payment_method, a.payment_method, 'card') AS payment_method,
          COALESCE(a.booking_currency, pe.display_currency, a.display_currency, CASE COALESCE(a.country_code::text, '') WHEN 'IR' THEN 'IRR' WHEN 'HU' THEN 'HUF' ELSE 'USD' END) AS currency,
          CASE
            WHEN pe.exchange_rate_used IS NOT NULL AND pe.exchange_rate_used::numeric > 0
              THEN ROUND(1.0 / pe.exchange_rate_used::numeric, 6)
            WHEN a.exchange_rate_used IS NOT NULL AND a.exchange_rate_used::numeric > 0
              THEN ROUND(a.exchange_rate_used::numeric, 6)
            WHEN a.final_total_usd IS NOT NULL AND a.final_total_usd::numeric > 0 AND a.total_amount IS NOT NULL AND a.total_amount::numeric > 0
              THEN ROUND(a.total_amount::numeric / a.final_total_usd::numeric, 6)
            ELSE NULL
          END AS exchange_rate_used,
          pe.status,
          pe.paid_at,
          a.refund_status,
            pay.status AS payment_status
        FROM provider_earnings pe
        LEFT JOIN appointments a ON a.id  = pe.appointment_id
         LEFT JOIN LATERAL (
              SELECT p.status, p.payment_method
             FROM payments p
              WHERE p.appointment_id = a.id
             ORDER BY p.created_at DESC
             LIMIT 1
         ) pay ON true
        LEFT JOIN services     s ON s.id  = a.service_id
        LEFT JOIN users        u ON u.id  = a.patient_id
        WHERE pe.provider_id = $1
        ORDER BY pe.created_at DESC
      `, [provider.id]);

      const lang = normalizeLang(
        (req.query.lang as string | undefined) ||
          (req.headers["x-app-language"] as string | undefined) ||
          (req.headers["accept-language"] as string | undefined) ||
          (req.user as any)?.languagePreference ||
          "en"
      );

      const headerMap: Record<"en" | "hu" | "fa", string[]> = {
        en: [
          "Date","Appointment #","Appointment Date","Time","Visit Type","Service",
          "Member","Provider Gross Earnings (Local)","Provider Commission (Local)","Provider Net Earnings (Local)",
          "Currency","Locked FX Rate","Provider Net Earnings (USD)",
          "Provider Settlement Deduction (USD)","Settlement Amount (USD)","Payment Method","Status","Paid On",
          "Refund Status","Payment Status",
        ],
        hu: [
          "Dátum","Időpont #","Időpont dátuma","Idő","Látogatás típusa","Szolgáltatás",
          "Tag","Szolgáltató bruttó bevétele (Helyi)","Szolgáltatói jutalék (Helyi)","Szolgáltató nettó bevétele (Helyi)",
          "Pénznem","Rögzített árfolyam","Szolgáltató nettó bevétele (USD)",
          "Elszámolási levonás (USD)","Elszámolt összeg (USD)","Fizetési mód","Állapot","Kifizetve",
          "Visszatérítés állapota","Fizetés állapota",
        ],
        fa: [
          "تاریخ","شماره نوبت","تاریخ نوبت","ساعت","نوع ویزیت","خدمت",
          "عضو","درآمد ناخالص ارائه‌دهنده (محلی)","کمیسیون ارائه‌دهنده (محلی)","درآمد خالص ارائه‌دهنده (محلی)",
          "واحد پول","نرخ ارز ثبت‌شده","درآمد خالص ارائه‌دهنده (USD)",
          "کسر تسویه ارائه‌دهنده (USD)","مبلغ تسویه (USD)","روش پرداخت","وضعیت","تاریخ پرداخت",
          "وضعیت بازپرداخت","وضعیت پرداخت",
        ],
      };

      const statusLabels: Record<string, { hu: string; fa: string }> = {
        pending: { hu: "Függőben", fa: "در انتظار" },
        paid: { hu: "Kifizetve", fa: "پرداخت‌شده" },
        completed: { hu: "Befejezve", fa: "تکمیل‌شده" },
        approved: { hu: "Jóváhagyva", fa: "تأییدشده" },
        rejected: { hu: "Elutasítva", fa: "ردشده" },
        refunded: { hu: "Visszatérítve", fa: "بازپرداخت‌شده" },
        partially_refunded: { hu: "Részben visszatérítve", fa: "بازپرداخت جزئی" },
        failed: { hu: "Sikertelen", fa: "ناموفق" },
        cancelled: { hu: "Lemondva", fa: "لغوشده" },
        none: { hu: "Nincs", fa: "ندارد" },
        processing: { hu: "Feldolgozás alatt", fa: "در حال پردازش" },
      };
      const visitTypeLabels: Record<string, { hu: string; fa: string }> = {
        clinic: { hu: "Rendelői látogatás", fa: "ویزیت حضوری در کلینیک" },
        home: { hu: "Házi látogatás", fa: "ویزیت در منزل" },
        online: { hu: "Online konzultáció", fa: "مشاوره آنلاین" },
        telemedicine: { hu: "Online konzultáció", fa: "مشاوره آنلاین" },
      };
      const locVal = (val: unknown, dict: Record<string, { hu: string; fa: string }>) => {
        const s = String(val ?? "").trim();
        if (!s || lang === "en") return s;
        return dict[s.toLowerCase()]?.[lang] ?? s;
      };

      const headers = headerMap[lang] ?? headerMap.en;

      const rows = result.rows.map((r: any) => [
        r.created_at ? new Date(r.created_at).toISOString().slice(0,10) : "",
        r.appointment_number ?? "",
        r.appointment_date ?? "",
        r.start_time ?? "",
        locVal(r.visit_type, visitTypeLabels),
        r.service_name ? (localizeSharedMedicalTerm(r.service_name, lang) ?? r.service_name) : "",
        r.patient_name?.trim() ? localizePersonName(r.patient_name.trim(), lang) : "",
        r.provider_gross_earnings_local ?? "",
        r.provider_commission_local ?? "",
        r.provider_net_earnings_local ?? "",
        r.currency ?? "USD",
        r.exchange_rate_used ?? "",
        r.provider_net_earnings_usd ?? "0",
        r.provider_settlement_deduction_usd ?? "0",
        r.settlement_amount_usd ?? "0",
        r.payment_method ?? "",
        locVal(r.status, statusLabels),
        r.paid_at ? new Date(r.paid_at).toISOString().slice(0,10) : "",
        locVal(r.refund_status, statusLabels),
        locVal(r.payment_status, statusLabels),
      ]);

      const escape = (v: unknown) => {
        const s = String(v ?? "");
        return s.includes(",") || s.includes('"') || s.includes("\n")
          ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const csv = "\uFEFF" + [headers, ...rows].map((row) => row.map(escape).join(",")).join("\n");

      const filename = `earnings_${provider.id.slice(0,8)}_${new Date().toISOString().slice(0,10)}.csv`;
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      res.send(csv);
    } catch (error) {
      console.error("[GET /api/provider/earnings/export] error:", error);
      res.status(500).json({ message: "Failed to export earnings" });
    }
  });

  app.get("/api/provider/payout-summary", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      if (req.user?.role !== "provider") return res.status(403).json({ message: "Provider account required" });
      const provider = await storage.getProviderByUserId(req.user.id);
      if (!provider) return res.status(404).json({ message: "Provider not found" });

      const result = await pool.query(`
        SELECT
          COALESCE(pw.available_balance, 0) AS wallet_balance,
          COALESCE((
            SELECT SUM(pr.amount) FROM payout_requests pr
            WHERE pr.provider_id = $1 AND pr.status IN ('pending','approved','on_hold')
          ), 0) AS in_flight_amount,
          COALESCE((
            SELECT SUM(pr.amount) FROM payout_requests pr
            WHERE pr.provider_id = $1 AND pr.status = 'paid'
          ), 0) AS lifetime_paid_out,
           COALESCE((
             SELECT SUM(GREATEST(0,
                COALESCE(pe.provider_net_earnings_amount_usd, 0)
               - COALESCE(pe.cash_platform_fee_deduction_usd, 0)))
             FROM provider_earnings pe
             LEFT JOIN appointments ea ON ea.id = pe.appointment_id
            WHERE pe.provider_id = $1 AND pe.status = 'paid'
              AND COALESCE(pe.payment_method, ea.payment_method, 'card') <> 'cash'
          ), 0) AS total_paid_earnings
           ,COALESCE((
             SELECT SUM(GREATEST(0,
               CASE WHEN COALESCE(pe.cash_wallet_debit_applied_usd, 0) > 0
                    THEN 0
                    ELSE COALESCE(pe.cash_platform_fee_deduction_usd, 0)
                       + COALESCE(pe.cash_platform_tax_deduction_usd, 0)
                       + COALESCE(pe.cash_commission_deduction_usd, 0)
                       - COALESCE(pe.cash_platform_fee_applied_usd, 0)
               END))
             FROM provider_earnings pe
             LEFT JOIN appointments ea ON ea.id = pe.appointment_id
             WHERE pe.provider_id = $1 AND pe.status = 'pending'
                AND COALESCE(NULLIF(pe.payment_method, ''), ea.payment_method, 'card') = 'cash'
            ), 0) AS pending_settlement_deduction
          ,COALESCE((SELECT COUNT(*) FROM provider_earnings pe
                     WHERE pe.provider_id = $1
                       AND pe.payment_method = 'cash'), 0) AS cash_booking_count
        FROM provider_wallets pw
        WHERE pw.provider_id = $1
      `, [provider.id]);

      const row = result.rows[0] || {};
      const walletBalance = Number(row.wallet_balance || 0);
      const inFlight      = Number(row.in_flight_amount || 0);
       const pendingSettlementDeduction = Number(row.pending_settlement_deduction || 0);
      const availableBalance = Math.max(0, walletBalance - pendingSettlementDeduction);
      const outstandingWalletDebt = Math.max(0, -walletBalance);
      const localCurrency = countryCurrency(provider.countryCode as CountryCode | undefined);
      const bankState = await getProviderBankAccountState(pool, provider.id);
      res.json({
        availableBalance,
         grossAvailableBalance: walletBalance,
         outstandingWalletDebt,
         pendingSettlementDeduction,
        finalAvailableBalance: availableBalance,
        cashBookingCount: Number(row.cash_booking_count || 0),
        pendingPayouts:  inFlight,
        lifetimePaidOut: Number(row.lifetime_paid_out   || 0),
        lifetimePaidEarnings: Number(row.total_paid_earnings || 0),
        currency: localCurrency,
        bankVerification: {
          hasActiveBankAccount: Boolean(bankState.activeAccount),
          isVerified: bankState.canWithdraw,
          status: bankState.verificationStatus,
          activeAccount: bankState.activeAccount,
          pendingAccount: bankState.pendingAccount,
          latestRejected: bankState.latestRejected,
        },
      });
    } catch (e: any) {
      console.error("[GET /api/provider/payout-summary]", e);
      res.status(500).json({ message: "Failed to load payout summary" });
    }
  });

  // ── Provider Bank Accounts (approval-gated) ───────────────────────────────
  app.get("/api/provider/bank-accounts", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      if (req.user?.role !== "provider") return res.status(403).json({ message: "Provider account required" });
      const provider = await storage.getProviderByUserId(req.user.id);
      if (!provider) return res.status(404).json({ message: "Provider not found" });
      const state = await getProviderBankAccountState(pool, provider.id);
      res.json(state);
    } catch (e: any) {
      console.error("[GET /api/provider/bank-accounts]", e);
      res.status(500).json({ message: "Failed to load bank accounts" });
    }
  });

  app.post("/api/provider/bank-accounts", authenticateToken, async (req: AuthRequest, res: Response) => {
    if (req.user?.role !== "provider") return res.status(403).json({ message: "Provider account required" });
    const provider = await storage.getProviderByUserId(req.user.id);
    if (!provider) return res.status(404).json({ message: "Provider not found" });

    const parsed = bankAccountInputSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        message: parsed.error.errors[0]?.message || "Invalid bank account details",
      });
    }
    const clean = normalizeBankInput(parsed.data);

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(`SELECT id FROM providers WHERE id = $1 FOR UPDATE`, [provider.id]);

      const pendingCheck = await client.query<{ id: string }>(
        `SELECT id FROM provider_bank_accounts WHERE provider_id = $1 AND status = 'pending' LIMIT 1`,
        [provider.id],
      );
      if (pendingCheck.rows.length > 0) {
        await client.query("ROLLBACK");
        client.release();
        return res.status(400).json({
          message: "You already have a bank account awaiting admin approval. Please wait for it to be reviewed.",
          code: "BANK_ACCOUNT_PENDING",
        });
      }

      const activeCheck = await client.query<{ id: string }>(
        `SELECT id FROM provider_bank_accounts WHERE provider_id = $1 AND status = 'active' LIMIT 1`,
        [provider.id],
      );
      const isChangeRequest = activeCheck.rows.length > 0;
      const countryCode = provider.countryCode || req.user.countryCode || "HU";
      const resolvedPayoutCurrency = clean.payoutCurrency || countryCurrency(countryCode as CountryCode | undefined);

      const insertRes = await client.query(
        `INSERT INTO provider_bank_accounts (
           provider_id, bank_name, account_holder, payment_rail, payout_currency,
           routing_number, iban_number, swift_code, account_number,
           status, is_verified, country_code, submitted_by_user_id, submitted_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'pending', FALSE, $10, $11, NOW())
         RETURNING id, bank_name, account_holder, payment_rail, payout_currency, routing_number,
                   iban_number, swift_code, account_number, status, is_verified,
                   country_code, submitted_at, created_at`,
        [
          provider.id,
          clean.bankName,
          clean.accountHolder,
          clean.paymentRail,
          resolvedPayoutCurrency,
          clean.routingNumber,
          clean.ibanNumber,
          clean.swiftCode,
          clean.accountNumber,
          countryCode,
          req.user.id,
        ],
      );
      const created = insertRes.rows[0];

      await client.query(
        `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, country_code)
         VALUES ($1, 'create', 'provider_bank_account', $2, $3, $4)`,
        [
          req.user.id,
          created.id,
          JSON.stringify({
            providerId: provider.id,
            isChangeRequest,
            bankName: clean.bankName,
            accountNumberMasked: maskAccountValue(clean.accountNumber),
            paymentRail: clean.paymentRail,
          }),
          countryCode,
        ],
      );

      await client.query("COMMIT");
      client.release();

      // Best-effort admin notification
      storage.getUser(req.user.id).then((u) => {
        const provName = u ? `${u.firstName} ${u.lastName}`.trim() : null;
        fireAdminNotification(
          "bank_account_pending",
          isChangeRequest
            ? "Bank account change pending approval"
            : "New bank account pending verification",
          `${provName || "A provider"} submitted ${clean.bankName} (${maskAccountValue(clean.accountNumber)}) for admin verification.`,
          {
            providerId: provider.id,
            providerName: provName,
            countryCode,
            severity: "warning",
            actionType: "bank_account_pending",
            metadata: {
              bankAccountId: created.id,
              isChangeRequest,
              bankName: clean.bankName,
              accountNumberMasked: maskAccountValue(clean.accountNumber),
            },
          },
        );
      }).catch(() => {});

      const state = await getProviderBankAccountState(pool, provider.id);
      return res.status(201).json({
        message: isChangeRequest
          ? "Bank account change request submitted for admin approval. Your existing active account remains unchanged until approved."
          : "Bank account submitted for admin verification. Withdrawals will be enabled once approved.",
        accountId: created.id,
        ...state,
      });
    } catch (e: any) {
      await client.query("ROLLBACK").catch(() => {});
      client.release();
      console.error("[POST /api/provider/bank-accounts]", e);
      return res.status(500).json({ message: "Failed to submit bank account details" });
    }
  });

  // Create a payout request — wrapped in a serialisable transaction with a
  // FOR UPDATE lock on provider_wallets to prevent concurrent double-spend.
  app.post("/api/provider/payout-requests", authenticateToken, async (req: AuthRequest, res: Response) => {
    if (await rejectIfPlatformFrozen(res)) return;
    if (req.user?.role !== "provider") return res.status(403).json({ message: "Provider account required" });
    const provider = await storage.getProviderByUserId(req.user!.id);
    if (!provider) return res.status(404).json({ message: "Provider not found" });

    const { amount, currency: requestedCurrency, method, bankName, accountHolder, accountNumberMasked, notes } = req.body;
    const rawAmount = Number(amount);
    if (!Number.isFinite(rawAmount) || rawAmount <= 0) {
      return res.status(400).json({ message: "A positive amount is required" });
    }

    // Convert to USD before entering the transaction — getRates() is a cache lookup,
    // not a DB write, so it is safe to call outside the serialised block.
    const _prRates = await getRates();
    const _prActiveBank = await getActiveVerifiedBankAccount(pool, provider.id);
    const _prLocalCurrency = _prActiveBank?.payout_currency || countryCurrency(provider.countryCode as CountryCode | undefined);
    const _prCountryCurrency = countryCurrency(provider.countryCode as CountryCode | undefined);
    const _prInputCurrency = typeof requestedCurrency === "string" && requestedCurrency.trim()
      ? requestedCurrency.trim().toUpperCase()
      : _prLocalCurrency;
    const _prAllowedCurrencies = new Set(["USD", _prLocalCurrency, _prCountryCurrency]);
    if (!_prAllowedCurrencies.has(_prInputCurrency)) {
      return res.status(400).json({ message: `Unsupported payout currency. Use ${_prLocalCurrency} or USD.` });
    }
    const _prDisplayCurrency = _prInputCurrency === "USD" ? _prLocalCurrency : _prInputCurrency;
    const _prLocalAmount = _prInputCurrency === "USD"
      ? roundBookingAmount(fromUSDSync(rawAmount, _prDisplayCurrency, _prRates), _prDisplayCurrency)
      : roundBookingAmount(rawAmount, _prDisplayCurrency);
    const _prAmtUSD = _prInputCurrency === "USD"
      ? round2(rawAmount)
      : round2(toUSDSync(_prLocalAmount, _prDisplayCurrency, _prRates));
    if (!Number.isFinite(_prAmtUSD) || _prAmtUSD <= 0) {
      return res.status(400).json({ message: "Requested amount is too small after currency conversion." });
    }
    const _prRateRaw = Number(_prRates[_prDisplayCurrency]);
    if (_prDisplayCurrency !== "USD" && (!Number.isFinite(_prRateRaw) || _prRateRaw <= 0)) {
      return res.status(503).json({ message: `Exchange rate unavailable for ${_prDisplayCurrency}. Please try again shortly.` });
    }
    const _prRate = _prDisplayCurrency === "USD" ? 1 : _prRateRaw;

    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      // ── Row-level lock — prevents two concurrent payout requests from both
      // passing the balance check before either inserts its payout_request row.
      // INSERT … ON CONFLICT DO NOTHING ensures a wallet row always exists.
      await client.query(`
        INSERT INTO provider_wallets (provider_id, available_balance, held_balance, country_code)
        VALUES ($1, 0, 0, $2) ON CONFLICT (provider_id) DO NOTHING
      `, [provider.id, provider.countryCode || "HU"]);
      const walletLock = await client.query(
        `SELECT is_frozen, frozen_reason, available_balance FROM provider_wallets WHERE provider_id = $1 FOR UPDATE`,
        [provider.id],
      );

      const walletRow = walletLock.rows[0];
      if (walletRow?.is_frozen) {
        await client.query("ROLLBACK");
        client.release();
        return res.status(403).json({ message: "Withdrawals are restricted while your wallet is under review." });
      }

       // Gate: provider MUST have an active, admin-verified bank account before withdrawing.
       const verifiedBank = await getActiveVerifiedBankAccount(client, provider.id);
       if (!verifiedBank) {
         await client.query("ROLLBACK");
         client.release();
         return res.status(403).json({
           message: "Your bank account details must be verified and approved by an admin before you can request a withdrawal.",
           code: "BANK_ACCOUNT_NOT_VERIFIED",
         });
       }

       // Do not charge a fee if a duplicate open request will be rejected.
       const openReq = await client.query(`
         SELECT id FROM payout_requests WHERE provider_id = $1 AND status IN ('pending','approved','on_hold') LIMIT 1
       `, [provider.id]);
       if (openReq.rows.length > 0) {
         await client.query("ROLLBACK");
         client.release();
         return res.status(400).json({ message: "You already have an open payout request. Please wait for it to be processed." });
       }

       // Enforce active admin payout_config min/max limits for the provider's country
       const cfgRes = await client.query(`
         SELECT min_payout_amount, max_payout_amount, currency, country_code
         FROM payout_config
         WHERE enabled = true
           AND (country_code IS NULL OR UPPER(country_code) = UPPER($1))
         ORDER BY CASE WHEN country_code IS NOT NULL AND UPPER(country_code) = UPPER($1) THEN 0 ELSE 1 END,
                  updated_at DESC NULLS LAST
         LIMIT 1
       `, [provider.countryCode || "HU"]);
       const pCfg = cfgRes.rows[0];
       if (pCfg) {
         const cfgCurrency = String(pCfg.currency || (pCfg.country_code ? nativeCurrencyForCountry(pCfg.country_code) : "USD")).trim().toUpperCase();
         const toDisplay = (val: number) => {
           if (cfgCurrency === _prDisplayCurrency) return roundBookingAmount(val, _prDisplayCurrency);
           const usdVal = cfgCurrency === "USD" ? val : toUSDSync(val, cfgCurrency, _prRates);
           return roundBookingAmount(fromUSDSync(usdVal, _prDisplayCurrency, _prRates), _prDisplayCurrency);
         };
         if (pCfg.min_payout_amount != null) {
           const minDisplay = toDisplay(Number(pCfg.min_payout_amount));
           if (_prLocalAmount < minDisplay) {
             await client.query("ROLLBACK");
             client.release();
             return res.status(400).json({
               message: `Minimum payout amount is ${minDisplay.toLocaleString()} ${_prDisplayCurrency}.`,
             });
           }
         }
         if (pCfg.max_payout_amount != null && Number(pCfg.max_payout_amount) > 0) {
           const maxDisplay = toDisplay(Number(pCfg.max_payout_amount));
           if (_prLocalAmount > maxDisplay) {
             await client.query("ROLLBACK");
             client.release();
             return res.status(400).json({
               message: `Maximum payout amount is ${maxDisplay.toLocaleString()} ${_prDisplayCurrency}.`,
             });
           }
         }
       }

       const grossAvailableBeforeFee = Number(walletRow?.available_balance || 0);
       const cashFeeApplication = await applyPendingCashFeeDeductions(client, provider.id, req.user!.id);
       const summaryRes = await client.query(`
         SELECT COALESCE(available_balance, 0) AS available_after_fee
         FROM provider_wallets
         WHERE provider_id = $1
       `, [provider.id]);
       const available = Math.max(0, Number(summaryRes.rows[0]?.available_after_fee || 0));
      if (_prAmtUSD > available + 0.001) {
        await client.query("ROLLBACK");
        client.release();
        return res.status(400).json({ message: `Requested amount exceeds available balance (${formatSync(available, _prLocalCurrency, _prRates)})` });
      }
      const _prHoldUSD = round2(Math.min(_prAmtUSD, available));
      if (_prHoldUSD <= 0) {
        await client.query("ROLLBACK");
        client.release();
        return res.status(400).json({ message: "Requested amount is too small after rounding." });
      }

      // Snapshot the admin-verified bank account from DB (never trust client-submitted bank fields)
      const payoutBankName = method === "manual" ? (bankName || verifiedBank.bank_name) : verifiedBank.bank_name;
      const payoutAccountHolder = method === "manual" ? (accountHolder || verifiedBank.account_holder) : verifiedBank.account_holder;
      const payoutAccountMasked = method === "manual"
        ? (accountNumberMasked || maskAccountValue(verifiedBank.account_number))
        : maskAccountValue(verifiedBank.account_number);

      // ── Insert payout request ──────────────────────────────────────────────
      const result = await client.query(`
        INSERT INTO payout_requests
          (provider_id, amount, currency, display_currency, display_amount, exchange_rate_used,
            method, bank_name, account_holder, account_number_masked, notes,
             gross_amount_usd, tax_pass_through_amount_usd,
             cash_platform_fee_deduction_usd, cash_platform_tax_deduction_usd,
             cash_commission_deduction_usd, settlement_amount_usd)
         VALUES ($1, $2, $8, $9, $10, $11, $3, $4, $5, $6, $7, $12, $13, $14, $15, $16, $17)
        RETURNING *
      `, [
        provider.id,
        _prHoldUSD.toFixed(2),
        method || "bank_transfer",
        payoutBankName || null,
        payoutAccountHolder || null,
        payoutAccountMasked || null,
        notes || null,
        "USD",
        _prDisplayCurrency,
         _prLocalAmount.toFixed(currencyFractionDigits(_prDisplayCurrency)),
        _prRate.toFixed(12),
         (_prHoldUSD + cashFeeApplication.totalAppliedUsd).toFixed(2),
         cashFeeApplication.taxPassThroughUsd.toFixed(2),
         cashFeeApplication.totalAppliedUsd.toFixed(2),
          cashFeeApplication.platformTaxUsd.toFixed(2),
          cashFeeApplication.commissionUsd.toFixed(2),
         _prHoldUSD.toFixed(2),
      ]);

      const newRequest = result.rows[0];
      if (!newRequest) throw new Error("Payout request INSERT returned no row");
      await linkCashFeeDeductionsToPayout(client, cashFeeApplication.earningIds, newRequest.id);

      // ── Wallet: move requested amount from available → held (inside lock) ──
      await client.query(`
        UPDATE provider_wallets
        SET available_balance = available_balance - $2::numeric,
            held_balance = held_balance + $2::numeric,
            updated_at = NOW()
        WHERE provider_id = $1
      `, [provider.id, _prHoldUSD]);

      const walletAfter = await client.query(
        `SELECT available_balance FROM provider_wallets WHERE provider_id = $1`,
        [provider.id],
      );
      const balAfter = Number(walletAfter.rows[0]?.available_balance ?? 0);

      await client.query(`
        INSERT INTO provider_ledger
          (provider_id, amount, entry_type, reference_id, description, actor_id, balance_after, country_code)
        VALUES ($1, $2, 'payout_held', $3, $4, $5, $6, $7)
      `, [
        provider.id, -_prHoldUSD, newRequest.id,
        `Payout request created — ${_prHoldUSD.toFixed(2)} USD held`,
        req.user!.id, balAfter, provider.countryCode || "HU",
      ]);

      await client.query("COMMIT");
      client.release();

      // ── Notify admins (best-effort, outside transaction) ──────────────────
      storage.getUser(req.user!.id).then((u) => {
        const provName = u ? `${u.firstName} ${u.lastName}`.trim() : null;
        const formattedAmount = formatSync(_prHoldUSD, _prLocalCurrency, _prRates);
        fireAdminNotification(
          "payout_requested",
          "New payout request",
          `${provName || "A provider"} requested a payout of ${formattedAmount}.`,
          {
            providerId: provider.id,
            providerName: provName,
            countryCode: provider.countryCode || "HU",
            severity: "warning",
            actionType: "payout_requested",
            metadata: {
              payoutRequestId: newRequest.id,
              amountUsd: Number(_prHoldUSD.toFixed(2)),
              currency: _prLocalCurrency,
              method: method || "bank_transfer",
            },
          },
        );
      }).catch((notifyErr: any) => {
        console.error("[PAYOUT_ERROR] Admin payout notification failed:", notifyErr);
      });

       res.status(201).json({
         ...newRequest,
         grossAvailableBeforeFee: grossAvailableBeforeFee.toFixed(2),
         cashPlatformFeeDeduction: cashFeeApplication.totalAppliedUsd.toFixed(2),
         finalSettlementAmount: _prHoldUSD.toFixed(2),
       });
    } catch (e: any) {
      await client.query("ROLLBACK").catch(() => {});
      client.release();
      console.error("[POST /api/provider/payout-requests]", e);
       if (String(e?.message || "").includes("exceeds available wallet balance")) {
         res.status(400).json({ message: e.message });
       } else {
         res.status(500).json({ message: "Failed to create payout request" });
       }
    }
  });

  // Provider: list own payout requests
  app.get("/api/provider/payout-requests", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      if (req.user?.role !== "provider") return res.status(403).json({ message: "Provider account required" });
      const provider = await storage.getProviderByUserId(req.user.id);
      if (!provider) return res.status(404).json({ message: "Provider not found" });

      const result = await pool.query(`
        SELECT pr.*,
               u.first_name || ' ' || u.last_name AS reviewed_by_name
        FROM payout_requests pr
        LEFT JOIN users u ON u.id = pr.reviewed_by
        WHERE pr.provider_id = $1
        ORDER BY pr.created_at DESC
      `, [provider.id]);
      res.json(result.rows);
    } catch (e: any) {
      res.status(500).json({ message: "Failed to load payout requests" });
    }
  });

  // Provider wallet top-up — starts Stripe Checkout. The webhook credits the
  // provider wallet only after Stripe confirms payment.
  app.post("/api/provider/wallet/topup", authenticateToken, paymentLimiter, async (req: AuthRequest, res: Response) => {
    try {
      if (await rejectIfPlatformFrozen(res)) return;
      if (req.user?.role !== "provider") {
        return res.status(403).json({ message: "Provider account required" });
      }
      const amount = Number(req.body?.amount);
      if (!Number.isFinite(amount) || amount <= 0) {
        return res.status(400).json({ message: "Amount must be a positive number" });
      }
      if (amount > 1_000_000) {
        return res.status(400).json({ message: "Amount exceeds maximum allowed top-up" });
      }
      if (!isStripeConfigured()) {
        return res.status(503).json({ message: "Online top-up is not available right now. Please contact support." });
      }

      const provider = await storage.getProviderByUserId(req.user.id);
      if (!provider) return res.status(404).json({ message: "Provider not found" });
      const user = await storage.getUser(req.user.id);
      if (!user) return res.status(404).json({ message: "User not found" });
      const wallet = await storage.getOrCreateProviderWallet(provider.id);

      const origin = getAppUrl(req);
      const returnPath = sanitizeInternalRedirect(
        typeof req.body?.returnPath === "string" ? req.body.returnPath : "/provider/dashboard?tab=payouts",
      );
      const cleanReturnPath = returnPath.replace(/[?&]topup=[^&]*/g, "").replace(/\?$/, "") || "/provider/dashboard";
      const separator = cleanReturnPath.includes("?") ? "&" : "?";

      const session = await createCheckoutSession({
        appointmentId: `provider-wallet:${wallet.id}`,
        amount: round2(amount),
        currency: "usd",
        description: `Provider wallet top-up (${round2(amount)} USD)`,
        customerEmail: user.email,
       successUrl: `${origin}${cleanReturnPath}${separator}topup=success&session_id={CHECKOUT_SESSION_ID}`,
        cancelUrl: `${origin}${cleanReturnPath}${separator}topup=cancelled`,
        metadata: {
          type: "provider_wallet_topup",
          providerId: provider.id,
          providerUserId: req.user.id,
          providerWalletId: wallet.id,
          amount: String(round2(amount)),
        },
      });

      res.json({ url: session.url, sessionId: session.sessionId });
    } catch (error: any) {
      console.error("[POST /api/provider/wallet/topup]", error);
      res.status(500).json({ message: error?.message || "Failed to start provider wallet top-up" });
    }
  });

  // Stripe webhooks are the primary settlement path. This endpoint is an
  // idempotent fallback for the Checkout success return, so a delayed/missing
  // webhook cannot leave a successfully paid top-up invisible in the wallet.
  app.get("/api/provider/wallet/topup/verify", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      if (req.user?.role !== "provider") {
        return res.status(403).json({ message: "Provider account required" });
      }
      const sessionId = String(req.query.sessionId ?? "");
      if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId)) {
        return res.status(400).json({ message: "Invalid Stripe Checkout session" });
      }

      const stripe = getStripe();
      if (!stripe) {
        return res.status(503).json({ message: "Stripe is not configured" });
      }

      const provider = await storage.getProviderByUserId(req.user.id);
      if (!provider) return res.status(404).json({ message: "Provider not found" });

      const session = await stripe.checkout.sessions.retrieve(sessionId);
      const metadata = session.metadata ?? {};
      if (
        metadata.type !== "provider_wallet_topup"
        || metadata.providerId !== provider.id
        || metadata.providerUserId !== req.user.id
      ) {
        return res.status(403).json({ message: "Checkout session does not belong to this provider" });
      }

      if (session.payment_status !== "paid") {
        return res.json({ status: session.payment_status ?? "pending", credited: false });
      }

      const paymentIntentId = typeof session.payment_intent === "string"
        ? session.payment_intent
        : session.payment_intent?.id ?? null;
      const amountFromStripe = typeof session.amount_total === "number"
        ? session.amount_total / 100
        : Number(metadata.amount);
      if (!(amountFromStripe > 0) || !Number.isFinite(amountFromStripe)) {
        return res.status(400).json({ message: "Stripe session has no valid top-up amount" });
      }

      const result = await creditProviderWalletTopup({
        providerId: provider.id,
        providerUserId: req.user.id,
        providerSessionId: session.id,
        providerPaymentId: paymentIntentId,
        amountUsd: round2(amountFromStripe),
      });

      if (result.credited) {
        logPayment({ event: "wallet_delta", userId: req.user.id, amountUsd: amountFromStripe });
        notify.walletTopup(req.user.id, {
          formattedAmount: formatSync(amountFromStripe, "USD", await getRates()),
          newBalance: formatSync(result.balanceAfter, "USD", await getRates()),
          dedupKey: `notif:wallet-topup:${session.id}`,
        }).catch(() => {});
      }

      return res.json({
        status: "paid",
        credited: result.credited,
        balanceAfter: result.balanceAfter,
      });
    } catch (error: any) {
      console.error("[GET /api/provider/wallet/topup/verify]", error);
      return res.status(500).json({ message: error?.message || "Failed to verify wallet top-up" });
    }
  });

  app.get("/api/provider/wallet", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      if (req.user?.role !== "provider") return res.status(403).json({ message: "Provider account required" });
      const provider = await storage.getProviderByUserId(req.user.id);
      if (!provider) return res.status(404).json({ message: "Provider not found" });
      const wallet = await storage.getOrCreateProviderWallet(provider.id);
      res.json(wallet);
    } catch (e: any) {
      console.error("[GET /api/provider/wallet]", e);
      res.status(500).json({ message: "Failed to load wallet" });
    }
  });

  // Provider: get own ledger
  app.get("/api/provider/wallet/ledger", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      if (req.user?.role !== "provider") return res.status(403).json({ message: "Provider account required" });
      const provider = await storage.getProviderByUserId(req.user.id);
      if (!provider) return res.status(404).json({ message: "Provider not found" });
      const limit = Math.min(Number(req.query.limit) || 50, 200);
      const offset = Number(req.query.offset) || 0;
      const entries = await storage.getProviderLedger(provider.id, limit, offset);
      res.json(entries);
    } catch (e: any) {
      res.status(500).json({ message: "Failed to load ledger" });
    }
  });

  // Provider: monthly earnings for chart (last 12 months)
  app.get("/api/provider/wallet/monthly", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      if (req.user?.role !== "provider") return res.status(403).json({ message: "Provider account required" });
      const provider = await storage.getProviderByUserId(req.user.id);
      if (!provider) return res.status(404).json({ message: "Provider not found" });

      const result = await pool.query(`
        SELECT
          TO_CHAR(DATE_TRUNC('month', created_at), 'YYYY-MM') AS month,
          SUM(CASE WHEN amount > 0 AND entry_type = 'booking_income' THEN amount ELSE 0 END) AS gross_income,
           SUM(CASE WHEN amount > 0 AND entry_type = 'provider_wallet_topup' THEN amount ELSE 0 END) AS topups,
           SUM(CASE WHEN amount < 0 AND entry_type = 'payout_deduction' THEN ABS(amount) ELSE 0 END) AS payouts,
          COUNT(*) FILTER (
            WHERE pl.entry_type = 'booking_income'
              AND NOT EXISTS (
                SELECT 1 FROM appointments a
                WHERE a.id = pl.reference_id
                  AND COALESCE(a.payment_method, 'card') = 'cash'
              )
          ) AS booking_count
        FROM provider_ledger pl
        WHERE pl.provider_id = $1
          AND created_at >= NOW() - INTERVAL '12 months'
        GROUP BY DATE_TRUNC('month', created_at)
        ORDER BY DATE_TRUNC('month', created_at) ASC
      `, [provider.id]);
      res.json(result.rows);
    } catch (e: any) {
      res.status(500).json({ message: "Failed to load monthly earnings" });
    }
  });

  // Provider: settlement breakdown for current period. Patient/platform
  // pricing components are intentionally not returned to provider clients.
  app.get("/api/provider/wallet/breakdown", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      if (req.user?.role !== "provider") return res.status(403).json({ message: "Provider account required" });
      const provider = await storage.getProviderByUserId(req.user.id);
      if (!provider) return res.status(404).json({ message: "Provider not found" });

      const result = await pool.query(`
        SELECT
          SUM(CASE WHEN pl.entry_type = 'booking_income'
                    AND NOT EXISTS (
                      SELECT 1 FROM appointments a
                      WHERE a.id = pl.reference_id
                        AND COALESCE(a.payment_method, 'card') = 'cash'
                    )
                   THEN pl.amount ELSE 0 END) AS net_income,
          ABS(SUM(CASE WHEN pl.entry_type = 'cash_platform_fee_deduction' THEN pl.amount ELSE 0 END)) AS cash_settlement_deductions,
          ABS(SUM(CASE WHEN pl.entry_type = 'commission_deduction' THEN pl.amount ELSE 0 END)) AS commission,
          COUNT(*) FILTER (
            WHERE pl.entry_type = 'booking_income'
              AND NOT EXISTS (
                SELECT 1 FROM appointments a
                WHERE a.id = pl.reference_id
                  AND COALESCE(a.payment_method, 'card') = 'cash'
              )
          ) AS total_bookings
        FROM provider_ledger pl
        WHERE pl.provider_id = $1
          AND created_at >= DATE_TRUNC('month', NOW())
      `, [provider.id]);
       res.json(result.rows[0] || {});
    } catch (e: any) {
      res.status(500).json({ message: "Failed to load breakdown" });
    }
  });

  // Provider: cancel a pending payout request — fully atomic
  app.delete("/api/provider/payout-requests/:id", authenticateToken, async (req: AuthRequest, res: Response) => {
    if (req.user?.role !== "provider") return res.status(403).json({ message: "Provider account required" });
    const provider = await storage.getProviderByUserId(req.user.id);
    if (!provider) return res.status(404).json({ message: "Provider not found" });

    const { id } = req.params;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      // Lock the payout request row so concurrent cancels can't race
      const existing = await client.query(
        `SELECT * FROM payout_requests WHERE id = $1 AND provider_id = $2 FOR UPDATE`,
        [id, provider.id],
      );
      if (!existing.rows[0]) {
        await client.query("ROLLBACK");
        client.release();
        return res.status(404).json({ message: "Payout request not found" });
      }
      if (existing.rows[0].status !== "pending") {
        await client.query("ROLLBACK");
        client.release();
        return res.status(400).json({ message: "Only pending requests can be cancelled" });
      }

      const transition = await transitionProviderPayout(
        client,
        id,
        "cancelled",
        req.user!.id,
        { adminNote: "Cancelled by provider" },
      );

      await client.query("COMMIT");
      client.release();

      res.json({ message: "Payout request cancelled", payout: transition.row, changed: transition.changed });
    } catch (e: any) {
      await client.query("ROLLBACK").catch(() => {});
      client.release();
      console.error("[DELETE /api/provider/payout-requests/:id]", e);
      res.status(500).json({ message: "Failed to cancel payout request" });
    }
  });

  // ── Admin Wallet Routes ───────────────────────────────────────────────────────

  // Admin: list all provider wallets

}
