/**
 * Payment/Gift-card routes — extracted from server/routes.ts
 *
 * Covers: gift card purchase, balance check, redeem, own cards listing.
 */

import type { Express, Request, Response } from "express";
import { storage } from "../storage";
import { pool } from "../db";
import { z } from "zod";
import { randomInt } from "crypto";
import {
  authenticateToken,
  AuthRequest,
  requireAdmin,
  requireGlobalAdmin,
} from "../middleware/auth";
import { giftCardLimiter } from "../middleware/rateLimiter";
import { sendAppointmentEmail } from "./shared/helpers";
import { formatLocal, getRates, convertLocalToUSD } from "../services/currency";
import { round2 } from "../lib/math";
import { SUPPORTED_CURRENCY_CODES, roundCurrencyAmount } from "@shared/currency";
import { localizeInvoiceMedicalTerm, normalizeLang, t } from "../services/i18n";
import { canAccessCountry, isAdminRole, isCountryCode, listingCountryFilter } from "../middleware/country";
import { requirePermission, PERMISSIONS } from "../middleware/rbac";
import { rejectIfPlatformFrozen } from "../lib/circuit-breaker";

function generateGiftCardCode(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from({ length: 16 }, (_, i) =>
    (i > 0 && i % 4 === 0 ? "-" : "") + chars[randomInt(0, chars.length)]
  ).join("");
}

export function registerPaymentRoutes(app: Express): void {

  // ── Gift Cards ────────────────────────────────────────────────────────────
  app.post("/api/gift-cards/purchase", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      if (await rejectIfPlatformFrozen(res)) return;
      const schema = z.object({
        amount: z.number().positive().max(100000000),
        recipientEmail: z.string().trim().email().max(254).optional(),
        currency: z.enum(SUPPORTED_CURRENCY_CODES).default("USD"),
      });
      const { amount, recipientEmail, currency } = schema.parse(req.body);
      const rates = currency === "USD" ? null : await getRates();
      const walletDebitUsd = currency === "USD"
        ? round2(amount)
        : convertLocalToUSD(amount, currency, rates!);
      if (!Number.isFinite(walletDebitUsd) || walletDebitUsd <= 0 || walletDebitUsd > 1000) {
        return res.status(400).json({ message: "Gift card amount must be between $0.01 and $1,000 USD equivalent" });
      }
      const cardAmount = roundCurrencyAmount(amount, currency);
      const code = generateGiftCardCode();
      const expiresAt = new Date();
      expiresAt.setFullYear(expiresAt.getFullYear() + 1);
      // Gift cards are purchased with the internal USD wallet. The card
      // creation and wallet debit must commit or roll back together.
      const client = await pool.connect();
      let result;
      try {
        await client.query("BEGIN");
        await client.query(
          `INSERT INTO wallets (user_id, balance, currency)
           VALUES ($1, '0.00', 'USD')
           ON CONFLICT (user_id) DO NOTHING`,
          [req.user!.id],
        );
        const walletResult = await client.query(
          `SELECT id, balance, currency FROM wallets WHERE user_id = $1 FOR UPDATE`,
          [req.user!.id],
        );
        const wallet = walletResult.rows[0];
        if (!wallet || wallet.currency !== "USD" || Number(wallet.balance) < walletDebitUsd) {
          throw Object.assign(new Error("Insufficient wallet balance"), { statusCode: 400 });
        }
        const nextBalance = round2(Number(wallet.balance) - walletDebitUsd).toFixed(2);
        await client.query(
          `UPDATE wallets SET balance = $1, updated_at = NOW() WHERE id = $2`,
          [nextBalance, wallet.id],
        );
        await client.query(
          `INSERT INTO wallet_transactions
             (wallet_id, user_id, type, status, amount, balance_after, currency,
              description, reference_type, reference_id, idempotency_key)
           VALUES ($1, $2, 'debit', 'completed', $3, $4, 'USD', $5, 'gift_card', $6, $7)`,
          [
            wallet.id, req.user!.id, (-walletDebitUsd).toFixed(2), nextBalance,
            `Gift card purchase — ${code}`, code, `gift-card:${code}:purchase`,
          ],
        );
        result = await client.query(
          `INSERT INTO gift_cards (code, purchaser_user_id, recipient_email, initial_amount, balance, currency, expires_at)
           VALUES ($1, $2, $3, $4, $4, $5, $6) RETURNING *`,
          [code, req.user!.id, recipientEmail || null, cardAmount, currency, expiresAt],
        );
        await client.query("COMMIT");
      } catch (txErr) {
        await client.query("ROLLBACK").catch(() => {});
        throw txErr;
      } finally {
        client.release();
      }
      const card = result.rows[0];
      if (recipientEmail) {
        await sendAppointmentEmail({
          to: recipientEmail,
          subject: "",
          heading: "",
          intro: "",
          subjectKey: "email.gift_card.subject",
          headingKey: "email.gift_card.heading",
          introKey: "email.gift_card.intro",
          details: [
            { label: "", labelKey: "email.gift_card.code", value: card.code },
            { label: "", labelKey: "email.gift_card.value", value: formatLocal(cardAmount, currency) },
            { label: "", labelKey: "email.gift_card.valid_until", value: expiresAt.toISOString().slice(0, 10) },
          ],
          cta: "",
          ctaKey: "email.gift_card.cta",
        });
      }
      res.status(201).json(card);
    } catch (e: any) {
      if (e?.name === "ZodError") return res.status(400).json({ message: "Invalid input" });
      if (e?.statusCode === 400) return res.status(400).json({ message: e.message });
      res.status(500).json({ message: "Failed to purchase gift card" });
    }
  });

  app.get("/api/gift-cards/mine", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const result = await pool.query(
        `SELECT * FROM gift_cards WHERE purchaser_user_id = $1 ORDER BY created_at DESC`,
        [req.user!.id],
      );
      res.json(result.rows);
    } catch (e) { res.status(500).json({ message: "Failed" }); }
  });

  app.get("/api/gift-cards/:code", authenticateToken, giftCardLimiter, async (req: AuthRequest, res: Response) => {
    try {
      const result = await pool.query(
        `SELECT code, balance, currency, is_active, expires_at, redeemed_at FROM gift_cards WHERE code = $1`,
        [req.params.code.toUpperCase()],
      );
      if (!result.rows[0]) return res.status(404).json({ message: "Gift card not found" });
      res.json(result.rows[0]);
    } catch (e) { res.status(500).json({ message: "Failed" }); }
  });

  app.post("/api/gift-cards/redeem", authenticateToken, async (req: AuthRequest, res: Response) => {
    const parsed = z.object({
      code: z.string().trim().min(1, "code is required").max(64),
    }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "code is required" });
    const { code } = parsed.data;

    const client = await pool.connect();
    try {

      await client.query("BEGIN");
      const result = await client.query(
        `SELECT * FROM gift_cards WHERE code = $1 FOR UPDATE`,
        [code.toUpperCase()],
      );
      const card = result.rows[0];
      if (!card) {
        throw Object.assign(new Error("Gift card not found"), { statusCode: 404 });
      }
      const idempotencyKey = `gift-card:${card.id}:redeem`;
      const existingTx = await client.query(
        `SELECT balance_after, amount FROM wallet_transactions WHERE idempotency_key = $1 LIMIT 1`,
        [idempotencyKey],
      );
      if (existingTx.rows[0]) {
        await client.query("COMMIT");
        return res.json({
          ok: true,
          amount: Math.abs(Number(existingTx.rows[0].amount)),
          newWalletBalance: Number(existingTx.rows[0].balance_after),
        });
      }
      if (!card.is_active) {
        throw Object.assign(new Error("This gift card has already been used"), { statusCode: 400 });
      }
      if (Number(card.balance) <= 0) {
        throw Object.assign(new Error("Gift card has no remaining balance"), { statusCode: 400 });
      }
      if (card.expires_at && new Date(card.expires_at) < new Date()) {
        throw Object.assign(new Error("This gift card has expired"), { statusCode: 400 });
      }

      const rawCardBalance = Number(card.balance);
      const cardCurrency = String(card.currency || "USD").toUpperCase();
      const amount = cardCurrency === "USD"
        ? round2(rawCardBalance)
        : convertLocalToUSD(rawCardBalance, cardCurrency, await getRates());
      if (!Number.isFinite(amount) || amount <= 0) {
        throw Object.assign(new Error("Gift card balance could not be converted"), { statusCode: 400 });
      }
      await client.query(
        `INSERT INTO wallets (user_id, balance, currency)
         VALUES ($1, '0.00', 'USD')
         ON CONFLICT (user_id) DO NOTHING`,
        [req.user!.id],
      );
      const walletResult = await client.query(
        `SELECT id, balance, currency FROM wallets WHERE user_id = $1 FOR UPDATE`,
        [req.user!.id],
      );
      const wallet = walletResult.rows[0];
      if (!wallet || wallet.currency !== "USD") {
        throw Object.assign(new Error("Wallet credit could not be applied"), { statusCode: 400 });
      }
      const nextBalance = round2(Number(wallet.balance) + amount).toFixed(2);
      await client.query(
        `UPDATE wallets SET balance = $1, updated_at = NOW() WHERE id = $2`,
        [nextBalance, wallet.id],
      );
      await client.query(
        `INSERT INTO wallet_transactions
           (wallet_id, user_id, type, status, amount, balance_after, currency,
            description, reference_type, reference_id, idempotency_key)
         VALUES ($1, $2, 'topup', 'completed', $3, $4, 'USD', $5, 'gift_card', $6, $7)`,
        [
          wallet.id, req.user!.id, round2(amount).toFixed(2), nextBalance,
          `Gift card redeemed — ${card.code}`, card.id, idempotencyKey,
        ],
      );
      const redeemed = await client.query(
        `UPDATE gift_cards
            SET balance = 0, is_active = false, redeemed_by_user_id = $1, redeemed_at = NOW()
          WHERE id = $2 AND is_active = true`,
        [req.user!.id, card.id],
      );
      if (redeemed.rowCount !== 1) {
        throw Object.assign(new Error("This gift card has already been used"), { statusCode: 400 });
      }
      await client.query("COMMIT");
      res.json({
        ok: true,
        amount,
        originalAmount: rawCardBalance,
        originalCurrency: cardCurrency,
        newWalletBalance: Number(nextBalance),
      });
    } catch (e: any) {
      await client.query("ROLLBACK").catch(() => {});
      console.error("[gift-card/redeem]", e?.message);
      res.status(e?.statusCode ?? 500).json({ message: e?.statusCode ? e.message : "Failed to redeem gift card" });
    } finally {
      client.release();
    }
  });

  // ── Admin: Gift Card Management ───────────────────────────────────────────
  app.get(
    "/api/admin/gift-cards",
    authenticateToken,
    requireAdmin,
    requirePermission(PERMISSIONS.PAYMENTS_VIEW),
    async (req: AuthRequest, res: Response) => {
      try {
        const countryFilter = listingCountryFilter(req.user!, req.query as any);
        const params: unknown[] = [];
        const where = countryFilter ? (params.push(countryFilter), "WHERE u.country_code = $1") : "";
        const { rows } = await pool.query(
          `SELECT gc.*, u.email AS purchaser_email, r.email AS redeemer_email
             FROM gift_cards gc
             LEFT JOIN users u ON u.id = gc.purchaser_user_id
             LEFT JOIN users r ON r.id = gc.redeemed_by_user_id
            ${where}
            ORDER BY gc.created_at DESC
            LIMIT 200`,
          params,
        );
        res.json(rows);
      } catch (e: any) { res.status(500).json({ message: e.message }); }
    },
  );

  app.post(
    "/api/admin/gift-cards/:id/deactivate",
    authenticateToken,
    requireAdmin,
    requirePermission(PERMISSIONS.PAYMENTS_MANAGE),
    async (req: AuthRequest, res: Response) => {
      try {
        const checkQ = await pool.query(
          `SELECT gc.id, u.country_code
             FROM gift_cards gc
             LEFT JOIN users u ON u.id = gc.purchaser_user_id
            WHERE gc.id = $1 LIMIT 1`,
          [req.params.id],
        );
        if (!checkQ.rows[0]) return res.status(404).json({ message: "Gift card not found" });
        if (!canAccessCountry(req.user!, checkQ.rows[0].country_code)) {
          return res.status(403).json({ message: "Cross-country access denied" });
        }
        const { rows } = await pool.query(
          `UPDATE gift_cards SET is_active = false WHERE id = $1 RETURNING *`,
          [req.params.id],
        );
        res.json(rows[0]);
      } catch (e: any) { res.status(500).json({ message: e.message }); }
    },
  );

  app.post(
    "/api/admin/gift-cards/:id/extend",
    authenticateToken,
    requireAdmin,
    requirePermission(PERMISSIONS.PAYMENTS_MANAGE),
    async (req: AuthRequest, res: Response) => {
      try {
        const checkQ = await pool.query(
          `SELECT gc.id, u.country_code
             FROM gift_cards gc
             LEFT JOIN users u ON u.id = gc.purchaser_user_id
            WHERE gc.id = $1 LIMIT 1`,
          [req.params.id],
        );
        if (!checkQ.rows[0]) return res.status(404).json({ message: "Gift card not found" });
        if (!canAccessCountry(req.user!, checkQ.rows[0].country_code)) {
          return res.status(403).json({ message: "Cross-country access denied" });
        }
        const parsed = z.object({
          days: z.coerce.number().int().min(1).max(730).optional().default(30),
        }).safeParse(req.body ?? {});
        if (!parsed.success) return res.status(400).json({ message: "Invalid extension days" });
        const extendDays = parsed.data.days;
        const { rows } = await pool.query(
          `UPDATE gift_cards
              SET expires_at = COALESCE(expires_at, NOW()) + ($1 || ' days')::interval,
                  is_active   = true
            WHERE id = $2 RETURNING *`,
          [extendDays, req.params.id],
        );
        res.json(rows[0]);
      } catch (e: any) { res.status(500).json({ message: e.message }); }
    },
  );

  app.post(
    "/api/admin/gift-cards/issue",
    authenticateToken,
    requireGlobalAdmin,
    requirePermission(PERMISSIONS.PAYMENTS_MANAGE),
    async (req: AuthRequest, res: Response) => {
      try {
        const defaultCcy = (req.user?.countryCode === "HU" ? "HUF" : req.user?.countryCode === "IR" ? "IRR" : "USD") as (typeof SUPPORTED_CURRENCY_CODES)[number];
        const parsed = z.object({
          amount: z.coerce.number().positive().max(100_000_000),
          recipientEmail: z.string().email().optional().or(z.literal("")),
          currency: z.enum(SUPPORTED_CURRENCY_CODES).optional().default(defaultCcy),
          daysValid: z.coerce.number().int().min(1).max(730).optional().default(365),
        }).safeParse(req.body ?? {});
        if (!parsed.success) {
          return res.status(400).json({ message: "Invalid gift card payload", errors: parsed.error.errors });
        }
        const { amount, recipientEmail, currency, daysValid } = parsed.data;
        const code = generateGiftCardCode();
        const expiresAt = new Date();
        expiresAt.setDate(expiresAt.getDate() + daysValid);
        const { roundCurrencyAmount } = await import("@shared/currency");
        const roundedAmount = roundCurrencyAmount(amount, currency);
        const { rows } = await pool.query(
          `INSERT INTO gift_cards (code, purchaser_user_id, recipient_email, initial_amount, balance, currency, expires_at)
           VALUES ($1, $2, $3, $4, $4, $5, $6) RETURNING *`,
          [code, req.user!.id, recipientEmail || null, roundedAmount, currency, expiresAt],
        );
        res.status(201).json(rows[0]);
      } catch (e: any) { res.status(500).json({ message: e.message }); }
    },
  );

  // ── Invoices ──────────────────────────────────────────────────────────────
  app.get("/api/invoices/me", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      if (!req.user) return res.status(401).json({ message: "Unauthorized" });
      if (req.user.role === "patient") {
        const invoices = await storage.getInvoicesByPatient(req.user.id);
        return res.json(invoices);
      }
      if (req.user.role === "provider") {
        const provider = await storage.getProviderByUserId(req.user.id);
        if (!provider) return res.json([]);
        const invoices = await storage.getInvoicesByProvider(provider.id);
        return res.json(invoices);
      }
      return res.json([]);
    } catch (error) {
      console.error("Get my invoices error:", error);
      res.status(500).json({ message: "Failed to fetch invoices" });
    }
  });

  function normalizeInvoiceDocType(raw?: string | null): string {
    const t = String(raw || "service_invoice").trim().toLowerCase();
    return t || "service_invoice";
  }

  function canRoleViewInvoiceType(role: string | undefined, invoiceType?: string | null): boolean {
    const docType = normalizeInvoiceDocType(invoiceType);
    if (isAdminRole(role)) return true;
    if (role === "patient") return docType !== "commission_invoice";
    if (role === "provider") return docType !== "platform_fee_invoice";
    return false;
  }

  async function checkInvoicePartyAccess(
    req: AuthRequest,
    target: {
      patientId?: string | null;
      providerId?: string | null;
      countryCode?: string | null;
      invoiceType?: string | null;
    },
  ): Promise<{ ok: true } | { ok: false; status: number; message: string }> {
    const role = req.user?.role;
    if (!req.user) return { ok: false, status: 401, message: "Unauthorized" };
    if (role === "patient") {
      if (!target.patientId || target.patientId !== req.user.id) {
        return { ok: false, status: 403, message: "Access denied" };
      }
      if (!canRoleViewInvoiceType(role, target.invoiceType)) {
        return { ok: false, status: 403, message: "Access denied" };
      }
      return { ok: true };
    }
    if (role === "provider") {
      const provider = await storage.getProviderByUserId(req.user.id);
      if (!provider || !target.providerId || target.providerId !== provider.id) {
        return { ok: false, status: 403, message: "Access denied" };
      }
      if (!canRoleViewInvoiceType(role, target.invoiceType)) {
        return { ok: false, status: 403, message: "Access denied" };
      }
      return { ok: true };
    }
    if (isAdminRole(role)) {
      const targetCountry = isCountryCode(target.countryCode) ? target.countryCode : null;
      if (!canAccessCountry(req.user, targetCountry)) {
        return { ok: false, status: 403, message: "Cross-country access denied" };
      }
      return { ok: true };
    }
    return { ok: false, status: 403, message: "Access denied" };
  }

  app.get("/api/invoices/appointment/:appointmentId", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const appointment = await storage.getAppointmentWithDetails(req.params.appointmentId);
      if (!appointment) return res.status(404).json({ message: "Invoice not found" });
      const access = await checkInvoicePartyAccess(req, {
        patientId: appointment.patientId,
        providerId: appointment.providerId,
        countryCode: (appointment as any).countryCode || (appointment as any).provider?.countryCode,
        invoiceType: "service_invoice",
      });
      if (!access.ok) return res.status(access.status).json({ message: access.message });

      const allDocs = await storage.getInvoicesByAppointment(req.params.appointmentId);
      const visibleDocs = allDocs.filter((d: any) =>
        canRoleViewInvoiceType(req.user?.role, (d as any).invoiceType),
      );
      const invoice =
        visibleDocs.find((d: any) => normalizeInvoiceDocType(d.invoiceType) === "service_invoice")
        || visibleDocs[0];
      if (!invoice) return res.status(404).json({ message: "Invoice not found" });
      res.json({ ...invoice, documents: visibleDocs });
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch invoice" });
    }
  });

  async function streamAppointmentInvoicePdf(opts: {
    req: AuthRequest;
    res: Response;
    appointment: any;
    invoice: any;
    documentKind?: "service_invoice" | "platform_fee_invoice" | "commission_invoice" | "payment_receipt";
    linkedServiceInvoiceNumber?: string | null;
    linkedPlatformInvoiceNumber?: string | null;
  }) {
    const {
      req,
      res,
      appointment,
      invoice,
      documentKind,
      linkedServiceInvoiceNumber,
      linkedPlatformInvoiceNumber,
    } = opts;
    const resolvedKind =
      documentKind
      || (invoice as any).invoiceType
      || (invoice as any).invoice_type
      || "service_invoice";
    const filenamePrefix =
      resolvedKind === "payment_receipt"
        ? "receipt"
        : resolvedKind === "platform_fee_invoice"
          ? "platform-fee-invoice"
          : resolvedKind === "commission_invoice"
            ? "commission-invoice"
            : "service-invoice";
    const rawHeaderLang = String(req.headers["x-app-language"] || req.headers["accept-language"] || "").toLowerCase();
    const headerLang = ["en", "hu", "fa"].find((l) => rawHeaderLang.startsWith(l)) ?? null;
    const requestedLang =
      typeof req.query.lang === "string" && ["en", "hu", "fa"].includes(req.query.lang.toLowerCase().slice(0, 2))
        ? req.query.lang
        : null;
    const patientProfile = await storage.getUser(invoice.patientId).catch(() => undefined);
    const lang = normalizeLang(
      requestedLang
        || headerLang
        || patientProfile?.languagePreference
        || (appointment as any).patient?.languagePreference
        || (appointment as any).patient?.language_preference,
    );
    const { resolveLocalizedServiceDescription } = await import("../utils/invoice-helper");
    const localizedServiceName = await resolveLocalizedServiceDescription(
      (appointment as any).service,
      lang,
    );
    const rawExtras = await pool
      .query<{
        appointment_number: string | null;
        booking_currency: string | null;
        payment_surcharge_amount: string | null;
        package_id_used: string | null;
        package_discount_amount: string | null;
      }>(
        `SELECT appointment_number, booking_currency, payment_surcharge_amount, package_id_used, package_discount_amount
           FROM appointments
          WHERE id = $1
          LIMIT 1`,
        [appointment.id],
      )
      .then((r) => r.rows[0] ?? null)
      .catch(() => null);
    const pricingSnapshot = ((appointment as any).pricingBreakdown || (appointment as any).pricing_breakdown || {}) as Record<string, any>;
    const resolvedAppointmentNumber =
      (appointment as any).appointmentNumber
      ?? (appointment as any).appointment_number
      ?? rawExtras?.appointment_number
      ?? null;
    const resolvedPackageIdUsed =
      (appointment as any).packageIdUsed
      ?? (appointment as any).package_id_used
      ?? rawExtras?.package_id_used
      ?? null;
    const resolvedPaymentSurcharge = Number(
      rawExtras?.payment_surcharge_amount
        ?? (appointment as any).paymentSurchargeAmount
        ?? (appointment as any).payment_surcharge_amount
        ?? pricingSnapshot.paymentSurcharge
        ?? 0,
    );
    const resolvedPackageDiscount = Number(
      rawExtras?.package_discount_amount
        ?? (appointment as any).packageDiscountAmount
        ?? (appointment as any).package_discount_amount
        ?? pricingSnapshot.membershipDiscount
        ?? 0,
    );
    const _ccFallback = String(
      (invoice as any).countryCode
        || (appointment as any).countryCode
        || (appointment as any).provider?.countryCode
        || "",
    ).toUpperCase();
    const invoiceCurrency =
      (invoice as any).currency
      || rawExtras?.booking_currency
      || (appointment as any).bookingCurrency
      || (appointment as any).booking_currency
      || pricingSnapshot.bookingCurrency
      || pricingSnapshot.currency
      || (appointment as any).displayCurrency
      || (appointment as any).display_currency
      || (appointment as any).provider?.currency
      || (_ccFallback === "IR" ? "IRR" : _ccFallback === "HU" ? "HUF" : "USD");
    const rawServiceSub = Number((appointment as any).serviceSubtotal ?? (appointment as any).service_subtotal ?? 0);
    const receiptCoreLineAmount =
      resolvedKind === "payment_receipt" && rawServiceSub > 0
        ? String(roundCurrencyAmount(
            Math.max(0, rawServiceSub + resolvedPackageDiscount - Math.max(0, resolvedPaymentSurcharge)),
            invoiceCurrency,
          ))
        : ((appointment as any).serviceSubtotal ?? appointment.totalAmount);
    const dbItems = invoice.id && resolvedKind !== "payment_receipt"
      ? await storage.getInvoiceItems(invoice.id)
      : [];
    const items = dbItems.length
      ? dbItems.map((i: any) => {
          const rawDesc = String(i.description || "").trim();
          const shouldLocalizeMedical = resolvedKind === "service_invoice" || resolvedKind === "payment_receipt";
          const translatedDesc = rawDesc && shouldLocalizeMedical ? localizeInvoiceMedicalTerm(rawDesc, lang) : rawDesc;
          const description =
            shouldLocalizeMedical && dbItems.length === 1 && (appointment as any).service?.subServiceId && localizedServiceName && translatedDesc === rawDesc
              ? localizedServiceName
              : translatedDesc || localizedServiceName;
          return {
            description,
            quantity: i.quantity ?? 1,
            unitPrice: i.unitPrice,
            totalPrice: i.totalPrice,
          };
        })
      : [{
          description: localizedServiceName || t("invoice.healthcare_service", lang),
          quantity: 1,
          unitPrice: receiptCoreLineAmount,
          totalPrice: receiptCoreLineAmount,
        }];
    const membershipLabel = resolvedPackageIdUsed
      ? t("invoice.member_discount", lang)
      : null;
    const _snapshotRate = (appointment as any).exchangeRateUsed || (appointment as any).exchange_rate_used;
    const _exchangeRate = _snapshotRate ? Number(_snapshotRate) : 1;
    const _rawWalletUSD = Number((appointment as any).walletAmountUsed ?? 0);
    const _walletDisplay =
      _rawWalletUSD > 0
        ? String(roundCurrencyAmount(_rawWalletUSD * _exchangeRate, invoiceCurrency))
        : String(roundCurrencyAmount(0, invoiceCurrency));
    const enrichedInvoice = {
      ...invoice,
      documentKind: resolvedKind,
      currency: invoiceCurrency,
      languagePreference: lang,
      serviceSubtotal: (appointment as any).serviceSubtotal ?? (appointment as any).service_subtotal ?? null,
      platformFee: (appointment as any).platformFeeAmount ?? pricingSnapshot.platformFee ?? "0.00",
      paymentSurcharge: String(roundCurrencyAmount(resolvedPaymentSurcharge, invoiceCurrency)),
      serviceTaxRate: (appointment as any).serviceTaxRate ?? "0.00",
      serviceTaxAmount: (appointment as any).serviceTaxAmount ?? "0.00",
      platformTaxRate: (appointment as any).platformTaxRate ?? "0.00",
      platformTaxAmount: (appointment as any).platformTaxAmount ?? "0.00",
      promoDiscount: (appointment as any).promoDiscount ?? "0.00",
      promoCode: (appointment as any).promoCode ?? null,
      packageDiscountAmount: String(roundCurrencyAmount(resolvedPackageDiscount, invoiceCurrency)),
      membershipLabel,
      walletAmountUsed: _walletDisplay,
      appointmentNumber: resolvedAppointmentNumber,
      appointmentDate: appointment.date ?? null,
      serviceDate: (invoice as any).serviceDate ?? (invoice as any).service_date ?? appointment.date ?? null,
      paymentMethod: (invoice as any).paymentMethod ?? (invoice as any).payment_method ?? (appointment as any).paymentMethod ?? null,
      visitType: appointment.visitType ?? null,
      linkedServiceInvoiceNumber: linkedServiceInvoiceNumber ?? null,
      linkedPlatformInvoiceNumber: linkedPlatformInvoiceNumber ?? null,
    };
    const { loadInvoiceTemplate } = await import("../utils/invoice-template");
    const template = await loadInvoiceTemplate(_ccFallback || undefined);
    const { generateInvoicePDF } = await import("../utils/invoice-gen");
    const pdfBuffer = await generateInvoicePDF(
      enrichedInvoice,
      (appointment as any).patient,
      (appointment as any).provider,
      items,
      { template, lang, documentKind: resolvedKind },
    );
    const safeFilename = `${filenamePrefix}-${String(invoice.invoiceNumber || appointment.id).replace(/[^a-zA-Z0-9._-]/g, "")}.pdf`;
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename=${safeFilename}`);
    res.send(pdfBuffer);
  }

  app.get("/api/invoices/:id/download", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const invoice = await storage.getInvoice(req.params.id);
      if (!invoice) return res.status(404).json({ message: "Invoice not found" });
      const appointment = await storage.getAppointmentWithDetails(invoice.appointmentId);
      if (!appointment) return res.status(404).json({ message: "Appointment not found" });
      const access = await checkInvoicePartyAccess(req, {
        patientId: invoice.patientId,
        providerId: invoice.providerId,
        countryCode: (invoice as any).countryCode || (appointment as any).countryCode || (appointment as any).provider?.countryCode,
        invoiceType: (invoice as any).invoiceType,
      });
      if (!access.ok) return res.status(access.status).json({ message: access.message });
      await streamAppointmentInvoicePdf({ req, res, appointment, invoice });
    } catch (error) {
      console.error("Invoice download error:", error);
      res.status(500).json({ message: "Failed to generate invoice PDF" });
    }
  });

  app.post("/api/invoices/generate/:appointmentId", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const appointment = await storage.getAppointmentWithDetails(req.params.appointmentId);
      if (!appointment) return res.status(404).json({ message: "Appointment not found" });
      const isAdmin = (await import("../middleware/country")).isAdminRole(req.user?.role);
      const isPatient = req.user?.role === "patient" && appointment.patientId === req.user?.id;
      let isOwningProvider = false;
      if (req.user?.role === "provider") {
        const prov = await storage.getProviderByUserId(req.user.id);
        isOwningProvider = !!prov && prov.id === appointment.providerId;
      }
      if (!isAdmin && !isPatient && !isOwningProvider) {
        return res.status(403).json({ message: "Access denied" });
      }
      if (isAdmin && !canAccessCountry(req.user!, (appointment as any).countryCode || (appointment as any).provider?.countryCode)) {
        return res.status(403).json({ message: "Cross-country access denied" });
      }
      if (appointment.status !== "completed") {
        return res.status(400).json({ message: "Invoice can only be generated for completed appointments" });
      }
      const existing = await storage.getInvoiceByAppointmentAndType(appointment.id, "service_invoice")
        || await storage.getInvoiceByAppointment(appointment.id);
      if (existing) {
        return res.json({ created: false, invoice: existing });
      }
      const { createInvoiceForAppointment } = await import("../utils/invoice-helper");
      const result = await createInvoiceForAppointment(appointment.id);
      const invoice = await storage.getInvoiceByAppointmentAndType(appointment.id, "service_invoice")
        || await storage.getInvoiceByAppointment(appointment.id);
      return res.json({ ...result, invoice });
    } catch (err) {
      console.error("Manual invoice generation error:", err);
      res.status(500).json({ message: "Failed to generate invoice" });
    }
  });

  app.get("/api/invoices/by-appointment/:appointmentId/download", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const appointment = await storage.getAppointmentWithDetails(req.params.appointmentId);
      if (!appointment) return res.status(404).json({ message: "Appointment not found" });
      const requestedType = typeof req.query.type === "string" ? req.query.type.trim().toLowerCase() : "";
      const access = await checkInvoicePartyAccess(req, {
        patientId: appointment.patientId,
        providerId: appointment.providerId,
        countryCode: (appointment as any).countryCode || (appointment as any).provider?.countryCode,
        invoiceType: requestedType || "service_invoice",
      });
      if (!access.ok) return res.status(access.status).json({ message: access.message });

      const allDocs = await storage.getInvoicesByAppointment(appointment.id);
      const serviceInv = allDocs.find((d: any) => normalizeInvoiceDocType(d.invoiceType) === "service_invoice") || null;
      const platformFeeInv = allDocs.find((d: any) => normalizeInvoiceDocType(d.invoiceType) === "platform_fee_invoice") || null;
      const commissionInv = allDocs.find((d: any) => normalizeInvoiceDocType(d.invoiceType) === "commission_invoice") || null;

      if (requestedType === "platform_fee_invoice") {
        if (!platformFeeInv) {
          return res.status(404).json({ message: "No platform fee invoice is available for this appointment." });
        }
        await streamAppointmentInvoicePdf({ req, res, appointment, invoice: platformFeeInv, documentKind: "platform_fee_invoice" });
        return;
      }

      if (requestedType === "commission_invoice") {
        if (!commissionInv) {
          return res.status(404).json({ message: "No commission invoice is available for this appointment." });
        }
        await streamAppointmentInvoicePdf({ req, res, appointment, invoice: commissionInv, documentKind: "commission_invoice" });
        return;
      }

      if (requestedType !== "payment_receipt" && serviceInv) {
        await streamAppointmentInvoicePdf({ req, res, appointment, invoice: serviceInv, documentKind: "service_invoice" });
        return;
      }

      // Unified non-tax Payment Receipt / Booking Summary (with linked invoice numbers when issued)
      if (["cancelled", "rejected", "expired"].includes(String(appointment.status)) && !serviceInv) {
        return res.status(404).json({ message: "No invoice is available for this appointment." });
      }

      const receiptExtras = await pool
        .query<{ appointment_number: string | null; booking_currency: string | null }>(
          `SELECT appointment_number, booking_currency FROM appointments WHERE id = $1 LIMIT 1`,
          [appointment.id],
        )
        .then((r) => r.rows[0] ?? null)
        .catch(() => null);
      const payment = await storage.getPaymentByAppointment(appointment.id).catch(() => undefined);
      const paymentPaid = ["paid", "partially_refunded", "refunded", "disputed"].includes(String(payment?.status));
      const refNum = String(
        (appointment as any).appointmentNumber
          || receiptExtras?.appointment_number
          || appointment.id.slice(0, 8),
      ).toUpperCase();
      const receiptCurrency =
        receiptExtras?.booking_currency
        || (appointment as any).bookingCurrency
        || (appointment as any).booking_currency
        || (appointment as any).displayCurrency
        || (appointment as any).display_currency
        || (payment as any)?.displayCurrency
        || (payment as any)?.currency
        || (appointment as any).provider?.currency;

      const receiptPayload = {
        id: null,
        invoiceType: "payment_receipt",
        invoiceNumber: `REC-${refNum}`,
        appointmentId: appointment.id,
        patientId: appointment.patientId,
        providerId: appointment.providerId,
        countryCode: (appointment as any).countryCode ?? (appointment as any).provider?.countryCode ?? null,
        currency: receiptCurrency,
        status: paymentPaid ? "paid" : "due",
        subtotal: (appointment as any).serviceSubtotal ?? appointment.totalAmount ?? "0.00",
        taxAmount: (appointment as any).taxAmount ?? "0.00",
        totalAmount: (appointment as any).displayAmount ?? appointment.totalAmount ?? "0.00",
        issueDate: (appointment as any).createdAt ?? new Date(),
        dueDate: (appointment as any).createdAt ?? new Date(),
        createdAt: (appointment as any).createdAt ?? new Date(),
      };

      await streamAppointmentInvoicePdf({
        req,
        res,
        appointment,
        invoice: receiptPayload,
        documentKind: "payment_receipt",
        linkedServiceInvoiceNumber: serviceInv?.invoiceNumber ?? null,
        linkedPlatformInvoiceNumber: req.user?.role === "provider" ? null : (platformFeeInv?.invoiceNumber ?? null),
      });
    } catch (err) {
      console.error("Invoice by-appointment download error:", err);
      res.status(500).json({ message: "Failed to download invoice" });
    }
  });
}
