/**
 * Appointment routes
 * Routes: 16 | Owner: appointments | Auth: required (mostly) | Country isolation: enforced inline
 *
 * GET  /api/appointments/patient
 * GET  /api/appointments/provider
 * GET  /api/appointments/:id
 * PATCH /api/appointments/:id
 * POST /api/appointments
 * PATCH /api/appointments/:id/status
 * PATCH /api/appointments/:id/payment-status
 * POST /api/appointments/cleanup
 * POST /api/appointments/:id/action
 * GET  /api/appointments/:id/events
 * GET  /api/appointments/:id/action-quote
 * POST /api/waitlist
 * GET  /api/waitlist/me
 * DELETE /api/waitlist/:id
 * POST /api/slot-holds
 * DELETE /api/slot-holds/:holdId
 * POST /api/appointments/check-conflict
 */

import type { Express, Request, Response } from "express";
import { storage } from "../storage";
import { db, pool } from "../db";
import { z } from "zod";
import { eq, and, inArray, asc, or } from "drizzle-orm";
import { randomInt, createHash } from "crypto";
import {
  reviews,
  appointments,
  walletTransactions,
  notificationDeliveryLogs,
} from "@shared/schema";
import { isSmsConfigured, sendSms } from "../services/channels/sms";
import { isWhatsAppConfigured, sendWhatsApp } from "../services/channels/whatsapp";
import { normalizePhoneNumber } from "@shared/phone";
import { getEventRule, loadMessagingRules, resolveMessagingText } from "../utils/messaging-rules";
import {
  authenticateToken,
  type AuthRequest,
  invalidateAuthCache,
} from "../middleware/auth";
import { bookingLimiter, slotLimiter } from "../middleware/rateLimiter";
import {
  type CountryCode,
  isAdminRole,
  isGlobalAdmin,
  isCountryCode,
  canAccessCountry,
  countryCurrency,
} from "../middleware/country";
import {
  checkConflict,
  getBufferSettings,
  BLOCKING_STATUSES,
} from "../conflictEngine";
import { validateRescheduleSlot } from "../lib/rescheduleAvailability";
import { dispatchNotification, notify } from "../services/notification-dispatcher";
import { trackEvent } from "../services/analyticsTracker";
import {
  runRevenueEngine,
  calculatePrePromoSubtotal,
  type RevenueEngineResult,
} from "../lib/revenue-engine";
import {
  validateServicePackageForBooking,
  computePackagePriceInBookingCurrency,
  type ResolvedServicePackage,
} from "../lib/service-package-pricing";
import { broadcastSlotMutation } from "../lib/slotEvents";
import {
  getStripe,
  isStripeConfigured,
  createCheckoutSession,
} from "../stripe";
import { getAppUrl } from "../lib/google-oauth";
import { rejectIfPlatformFrozen } from "../lib/circuit-breaker";
import {
  canTransition,
  isTerminalStatus,
  nextStatusesFor,
} from "../lib/appointmentStatus";
import {
  APPOINTMENT_ACTIONS,
  REASON_CODES,
  PATIENT_CANCEL_REASON_CODES,
  PROVIDER_CANCEL_REASON_CODES,
  PARTIAL_REFUND_PERCENT,
  type AppointmentAction,
  type ActorRole,
  type RefundRule,
  hoursUntilStart,
  quoteRefundWithRule,
  checkAction,
} from "../lib/appointmentActions";
import {
  computeSeriesSessionShares,
  planMultiSessionCancellationRefund,
  resolveSessionPaymentStatus,
} from "../lib/multi-session";
import { icsAttachment } from "../utils/ics";
import { generateInvoicePDF } from "../utils/invoice-gen";
import { createInvoiceForAppointment } from "../utils/invoice-helper";
import { sanitizeUser } from "../utils/sanitize";
import { getRates, fromUSDSync, toUSDSync, formatSync, formatLocal } from "../services/currency";
import { round2, roundBookingAmount } from "../lib/math";
import { currencyFractionDigits } from "@shared/currency";
import {
  checkHomeVisitCoverage,
  geocodeAddressCached,
  haversineDistance,
  isValidCoordinates,
  parseCoordinate,
  resolveProviderCoordinates,
} from "../services/location.service";
import { getOrCreateVideoSession } from "../services/video";
import { slog } from "../lib/logger";
import { pushToUser, isUserOnline } from "../chat/ws";
import {
  sendAppointmentEmail,
  maybeQualifyReferralForAppointment,
  notifyWaitlistForFreedSlot,
  REFERRAL_REFERRER_REWARD,
  REFERRAL_REFERRED_REWARD,
  REFERRAL_REWARD_CURRENCY,
  WAITLIST_NOTIFY_FANOUT,
  fireAdminNotification,
} from "./shared/helpers";
import { logSystemEvent } from "../middleware/monitoring";
import { localToUTC, getProviderTimezone } from "../lib/tzUtils";
import { getReadiness } from "../lib/readiness";
import { normalizeLang, t } from "../services/i18n";

function formatSignOffCodeSms(code: string, apptRef: string, lang: "en" | "hu" | "fa"): string {
  const ref = apptRef ? ` (${apptRef})` : "";
  if (lang === "fa") {
    return `Golden Life: نوبت شما${ref} اکنون در حال انجام است. کد پایان جلسه شما: ${code}\nاین کد را در پایان جلسه برای تکمیل نوبت به ارائه‌دهنده اعلام کنید.`;
  }
  if (lang === "hu") {
    return `Golden Life: Az időpontja${ref} folyamatban van. A lezáró kódja: ${code}\nA munkamenet végén adja meg ezt a kódot a szolgáltatónak a teljesítés megerősítéséhez.`;
  }
  return `Golden Life: Your appointment${ref} is now in progress. Your sign-off code is: ${code}. Share this code with your provider at the end of the session to complete it.`;
}

async function sendSignOffCodeSms(opts: {
  patientId: string;
  appointmentNumber?: string | null;
  countryCode?: string | null;
  signOffCode: string;
}): Promise<void> {
  const eventKey = "appointment.in_progress_code";
  const adminRules = await loadMessagingRules();
  const rule = getEventRule(adminRules, eventKey);
  const wantSms = adminRules.smsEnabled && (rule?.smsEnabled ?? true);
  const wantWa = adminRules.whatsappEnabled && (rule?.whatsappEnabled ?? true);

  if (!wantSms && !wantWa) return;

  try {
    const patient = await storage.getUser(opts.patientId);
    const rawPhone = (patient as any)?.mobileNumber || (patient as any)?.phone || "";
    const countryHint = opts.countryCode || (patient as any)?.countryCode || "HU";
    const normalizedPhone = normalizePhoneNumber(rawPhone, countryHint);
    const lang = normalizeLang((patient as any)?.languagePreference || "en") as "en" | "hu" | "fa";
    const fallbackText = formatSignOffCodeSms(opts.signOffCode, opts.appointmentNumber ?? "", lang);
    const vars = {
      signOffCode: opts.signOffCode,
      appointmentRef: opts.appointmentNumber ?? "",
    };

    if (wantSms) {
      if (!isSmsConfigured()) {
        await db.insert(notificationDeliveryLogs).values({
          userId: opts.patientId,
          eventKey,
          channel: "sms",
          status: "skipped",
          errorMessage: "TWILIO_* env vars missing",
        }).catch(() => {});
      } else if (!normalizedPhone) {
        await db.insert(notificationDeliveryLogs).values({
          userId: opts.patientId,
          eventKey,
          channel: "sms",
          status: "skipped",
          errorMessage: rawPhone ? "invalid phone format" : "no phone",
        }).catch(() => {});
      } else {
        const smsBody = resolveMessagingText({
          config: adminRules,
          eventKey,
          channel: "sms",
          lang,
          vars,
          fallbackText,
        });
        const smsResult = await sendSms({ to: normalizedPhone, body: smsBody });
        await db.insert(notificationDeliveryLogs).values({
          userId: opts.patientId,
          eventKey,
          channel: "sms",
          status: smsResult.status,
          externalId: smsResult.externalId,
          errorMessage: smsResult.error,
        }).catch(() => {});
      }
    }

    if (wantWa) {
      if (!isWhatsAppConfigured()) {
        await db.insert(notificationDeliveryLogs).values({
          userId: opts.patientId,
          eventKey,
          channel: "whatsapp",
          status: "skipped",
          errorMessage: "TWILIO_WHATSAPP_FROM (or SID/TOKEN) missing",
        }).catch(() => {});
      } else if (!normalizedPhone) {
        await db.insert(notificationDeliveryLogs).values({
          userId: opts.patientId,
          eventKey,
          channel: "whatsapp",
          status: "skipped",
          errorMessage: rawPhone ? "invalid phone format" : "no phone",
        }).catch(() => {});
      } else {
        const waBody = resolveMessagingText({
          config: adminRules,
          eventKey,
          channel: "whatsapp",
          lang,
          vars,
          fallbackText,
        });
        const waResult = await sendWhatsApp({ to: normalizedPhone, body: waBody });
        await db.insert(notificationDeliveryLogs).values({
          userId: opts.patientId,
          eventKey,
          channel: "whatsapp",
          status: waResult.status,
          externalId: waResult.externalId,
          errorMessage: waResult.error,
        }).catch(() => {});
      }
    }
  } catch (err: any) {
    console.error("[appt] sign-off code SMS/WhatsApp failed (non-fatal):", err?.message || err);
  }
}

const PROVIDER_HIDDEN_FINANCIAL_FIELDS = [
  "totalAmount",
  "finalTotalUsd",
  "platformFeeAmount",
  "servicePriceSnapshot",
  "promoDiscount",
  "promoCode",
  "packageDiscountAmount",
  "taxAmount",
  "serviceTaxAmount",
  "serviceSubtotal",
  "platformTaxAmount",
  "platformTaxableSubtotal",
  "serviceTaxRate",
  "platformTaxRate",
  "paymentGatewayFeeAmount",
  "adminFeeAmount",
  "pricingBreakdown",
  "paymentSurcharge",
  "paymentSurchargeAmount",
  "travelFeeSnapshot",
  "platformRevenueSnapshot",
  "commissionRate",
  "commissionAmount",
  "providerGrossEarningsSnapshot",
  "providerNetEarningsSnapshot",
  "bookingCurrency",
  "providerCurrency",
  "patientCurrency",
  "reAppliedRules",
  "pricingEngineVersion",
  "taxEngineVersion",
  "pricingCalculatedAt",
  "displayAmount",
  "refundAmount",
] as const;

function formatBookingMoneyForStorage(
  value: number | string | null | undefined,
  currency: string,
): string {
  return roundBookingAmount(Number(value ?? 0), currency)
    .toFixed(currencyFractionDigits(currency));
}

async function loadActiveRefundRule(countryCode: string | null | undefined): Promise<RefundRule | null> {
  if (!countryCode) return null;
  try {
    const { rows: ruleRows } = await pool.query(
      `SELECT * FROM refund_rules
        WHERE is_active = true
          AND (country_code = $1 OR country_code = 'all')
        ORDER BY CASE WHEN country_code = $1 THEN 0 ELSE 1 END
        LIMIT 1`,
      [countryCode],
    );
    return ruleRows[0] ?? null;
  } catch (ruleErr) {
    console.warn("[action] refund rule load failed (using defaults):", (ruleErr as Error).message);
    return null;
  }
}

function resolveAppointmentRefundContext(existing: any, payment: any) {
  const bookingCurrency = String(
    existing?.bookingCurrency ?? existing?.displayCurrency ?? payment?.displayCurrency ?? "USD",
  ).toUpperCase();
  const rawTotal = Number(existing?.totalAmount ?? 0) > 0
    ? Number(existing.totalAmount)
    : Number(payment?.displayAmount ?? 0);
  const bookingTotal = roundBookingAmount(rawTotal, bookingCurrency);
  const paymentTotalUsd = Math.max(0, Number(payment?.amount ?? 0));
  const paidAmountUsd = Math.max(0, Number(payment?.paidAmountUsd ?? 0));
  const alreadyRefundedUsd = Math.max(0, Number(payment?.refundedAmount ?? 0));
  const refundableUsd = Math.max(0, round2(paidAmountUsd - alreadyRefundedUsd));

  const usdToLocal = (usd: number): number => {
    const safeUsd = Math.max(0, round2(usd));
    if (safeUsd <= 0) return 0;
    if (bookingCurrency === "USD") return safeUsd;
    if (paymentTotalUsd > 0 && Math.abs(safeUsd - paymentTotalUsd) <= 0.01) {
      return bookingTotal;
    }
    if (paymentTotalUsd > 0 && bookingTotal > 0) {
      return roundBookingAmount(bookingTotal * (safeUsd / paymentTotalUsd), bookingCurrency);
    }
    const finalTotalUsd = Number(existing?.finalTotalUsd ?? 0);
    if (finalTotalUsd > 0 && bookingTotal > 0) {
      if (Math.abs(safeUsd - finalTotalUsd) <= 0.01) return bookingTotal;
      return roundBookingAmount(bookingTotal * (safeUsd / finalTotalUsd), bookingCurrency);
    }
    return safeUsd;
  };

  const refundableLocal = payment ? usdToLocal(refundableUsd) : 0;
  const paymentMethod = String(payment?.paymentMethod ?? existing?.paymentMethod ?? "card").toLowerCase();
  const refundDestination = resolvePaymentRefundDestination(paymentMethod);

  return {
    bookingCurrency,
    bookingTotal,
    paymentTotalUsd,
    paidAmountUsd,
    alreadyRefundedUsd,
    refundableUsd,
    refundableLocal,
    paymentMethod,
    refundDestination,
    usdToLocal,
  };
}

async function loadAppointmentSeries(appointmentId: string): Promise<{
  existing: any;
  root: any;
  sessions: any[];
  payment: any | null;
} | null> {
  const existing = await storage.getAppointment(appointmentId);
  if (!existing) return null;
  const rootId = (existing as any).parentAppointmentId || existing.id;
  const rows = await db
    .select()
    .from(appointments)
    .where(or(eq(appointments.id, rootId), eq(appointments.parentAppointmentId, rootId)))
    .orderBy(asc(appointments.date), asc(appointments.startTime), asc(appointments.createdAt));
  const sessions = rows.length > 0 ? rows : [existing];
  const root =
    sessions.find((r) => !(r as any).parentAppointmentId) ??
    sessions.find((r) => r.id === rootId) ??
    existing;
  const payment = (await storage.getPaymentByAppointment(root.id)) ?? null;
  return { existing, root, sessions, payment };
}

const PROVIDER_HIDDEN_SERVICE_PRICE_FIELDS = [
  "price",
  "adminPriceOverride",
  "depositAmount",
  "platformFee",
  "platformFeeOverride",
  "homeVisitFee",
  "clinicFee",
  "telemedicineFee",
  "emergencyFee",
] as const;

async function getProviderFinancialSnapshots(
  appointmentIds: string[],
): Promise<Map<string, Record<string, unknown>>> {
  const snapshots = new Map<string, Record<string, unknown>>();
  if (appointmentIds.length === 0) return snapshots;

  let result;
  try {
    result = await pool.query(`
      SELECT
        a.id,
        a.country_code,
        a.provider_gross_earnings_snapshot,
        a.provider_net_earnings_snapshot,
        a.commission_amount,
        pe.display_currency,
        pe.status AS earning_status,
        pe.gross_provider_payout_usd,
        pe.settlement_amount_usd,
        pe.provider_net_earnings_amount_usd,
        pe.provider_net_earnings_amount_local
      FROM appointments a
      LEFT JOIN provider_earnings pe ON pe.appointment_id = a.id
      WHERE a.id::text = ANY($1::text[])
    `, [appointmentIds]);
  } catch (err: any) {
    console.warn("[appointments] getProviderFinancialSnapshots fallback:", err?.message || err);
    return snapshots;
  }

  for (const row of result.rows) {
    const currency = row.display_currency || countryCurrency(row.country_code as CountryCode);
    snapshots.set(String(row.id), {
      currency,
      providerGrossPayoutLocal: row.provider_gross_earnings_snapshot == null
        ? null
        : Number(row.provider_gross_earnings_snapshot),
      providerCommissionLocal: row.commission_amount == null
        ? null
        : Number(row.commission_amount),
      providerNetEarningsLocal: row.provider_net_earnings_snapshot == null
        ? null
        : Number(row.provider_net_earnings_snapshot),
      grossPayoutUsd: row.gross_provider_payout_usd == null ? null : Number(row.gross_provider_payout_usd),
      settlementUsd: row.settlement_amount_usd == null ? null : Number(row.settlement_amount_usd),
      providerNetEarningsUsd: row.provider_net_earnings_amount_usd == null
        ? null
        : Number(row.provider_net_earnings_amount_usd),
      providerNetEarningsDisplay: row.provider_net_earnings_amount_local == null
        ? (row.provider_net_earnings_snapshot == null ? null : Number(row.provider_net_earnings_snapshot))
        : Number(row.provider_net_earnings_amount_local),
      earningStatus: row.earning_status ?? null,
    });
  }
  return snapshots;
}

function toProviderAppointmentView(
  appointment: Record<string, any>,
  providerFinancials?: Record<string, unknown>,
): Record<string, any> {
  const safe = { ...appointment };
  for (const field of PROVIDER_HIDDEN_FINANCIAL_FIELDS) delete safe[field];

  if (safe.payment) {
    const payment = safe.payment;
    safe.payment = {
      id: payment.id,
      status: payment.status,
      seriesPaymentStatus: payment.seriesPaymentStatus ?? payment.status,
      paymentMethod: payment.paymentMethod,
      paidAt: payment.paidAt ?? null,
      isInheritedFromParent: Boolean(payment.isInheritedFromParent),
    };
  }

  if (safe.service) {
    const service = { ...safe.service };
    for (const field of PROVIDER_HIDDEN_SERVICE_PRICE_FIELDS) delete service[field];
    safe.service = service;
  }

  safe.providerFinancials = providerFinancials ?? null;
  return safe;
}

// Appointment idempotency TTL: 10 minutes. Keys are stored in the DB
// (idempotency_keys table) so they survive restarts and work across instances.
import { registerAppointmentWaitlistRoutes } from "./appointment-waitlist.routes";
import { registerAppointmentResourcesRoutes } from "./appointment-resources.routes";
import { isProviderApproved } from "../lib/provider-visibility";
import { resolvePaymentMethod } from "../lib/payment-method";
import {
  createAppointmentPayment,
  createPaymentAttempt,
  attachStripeAttempt,
  completeStripeAttempt,
  applyWalletAllocation,
  transitionPayment,
  recordOfflineReceipt,
  refundAppointmentPayment,
  resolvePaymentRefundDestination,
  formatRefundDestinationLabel,
  type RefundBreakdown,
  type RefundDestination,
} from "../services/payment.service";
const APPT_IDEMPOTENCY_TTL_MS = 10 * 60 * 1000;

export function registerAppointmentRoutes(app: Express): void {
  app.get("/api/appointments/patient", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const appointments = await storage.getAppointmentsByPatient(req.user!.id);

      // Batch-load review existence in a single query to avoid N+1 / pool exhaustion.
      const aptIds = appointments.map(a => a.id);
      const reviewedSet = new Set<string>();
      if (aptIds.length > 0) {
        const reviewed = await db
          .select({ appointmentId: reviews.appointmentId })
          .from(reviews)
          .where(inArray(reviews.appointmentId, aptIds));
        for (const r of reviewed) {
          if (r.appointmentId) reviewedSet.add(r.appointmentId);
        }
      }
      const appointmentsWithReviewStatus = appointments.map(apt => ({
        ...apt,
        hasReview: reviewedSet.has(apt.id),
      }));

      res.json(appointmentsWithReviewStatus);
    } catch (error) {
      console.error("Get patient appointments error:", error);
      res.status(500).json({ message: "Failed to get appointments" });
    }
  });

  // Get provider appointments
  app.get("/api/appointments/provider", authenticateToken, async (req: AuthRequest, res: Response) => {
    const t0 = Date.now();
    try {
      const provider = await storage.getProviderByUserId(req.user!.id);
      const t1 = Date.now();
      if (!provider) return res.status(404).json({ message: "Provider not found" });
      const appointments = await storage.getAppointmentsByProvider(provider.id);
      const financials = await getProviderFinancialSnapshots(appointments.map((appointment) => appointment.id));
      const t2 = Date.now();
      res.json(appointments.map((appointment) =>
        toProviderAppointmentView(appointment as any, financials.get(appointment.id)),
      ));
      const t3 = Date.now();
      if (t3 - t0 > 1000) {
        console.warn(
          `[slow] /api/appointments/provider total=${t3 - t0}ms ` +
          `getProvider=${t1 - t0}ms getAppointments=${t2 - t1}ms ` +
          `serialize=${t3 - t2}ms rows=${appointments.length}`
        );
      }
    } catch (error) {
      console.error("Get provider appointments error:", error);
      res.status(500).json({ message: "Failed to get appointments" });
    }
  });

  // Get a single appointment with full details (patient owner / provider / admin only)
  app.get("/api/appointments/:id", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const appointment = await storage.getAppointmentWithDetails(req.params.id);
      if (!appointment) {
        return res.status(404).json({ message: "Appointment not found" });
      }

      const role = req.user?.role;
      // Tenancy + ownership: admins must be able to access the appointment's
      // country, patients must own it, providers must be the assigned one.
      // Cross-country / cross-tenant lookups return 404 (not 403) so we never
      // leak the existence of another tenant's appointment.
      if (isAdminRole(role)) {
        if (!canAccessCountry(req.user, (appointment as any).countryCode)) {
          return res.status(404).json({ message: "Appointment not found" });
        }
      } else if (role === "patient") {
        if (appointment.patientId !== req.user!.id) {
          return res.status(404).json({ message: "Appointment not found" });
        }
      } else if (role === "provider") {
        const prov = await storage.getProviderByUserId(req.user!.id);
        if (!prov || prov.id !== appointment.providerId) {
          return res.status(404).json({ message: "Appointment not found" });
        }
      } else {
        return res.status(404).json({ message: "Appointment not found" });
      }

      // Attach existing invoice id (if any) so the client can offer a download link
      let invoiceId: string | null = null;
      try {
        const inv = await storage.getInvoiceByAppointment(appointment.id);
        invoiceId = inv?.id ?? null;
      } catch {}

      // Has the patient already left a review? Lets the UI hide "Leave Review".
      let hasReview = false;
      try {
        const ex = await storage.getReviewByAppointment(appointment.id);
        hasReview = !!ex;
      } catch {}

      // Attach the sign-off code for in_progress appointments ONLY for the member
      // (and admins). Never expose it to the provider — the provider must obtain
      // it from the member to prove the session took place.
      let signOffCode: string | null = null;
      if (appointment.status === "in_progress" && role !== "provider") {
        try {
          const codeRow = await pool.query(
            `SELECT sign_off_code FROM appointments WHERE id = $1 LIMIT 1`,
            [appointment.id],
          );
          signOffCode = codeRow.rows[0]?.sign_off_code ?? null;
          if (!signOffCode) {
            const candidate = String(randomInt(1000, 10000));
            const upd = await pool.query(
              `UPDATE appointments SET sign_off_code = $1 WHERE id = $2 AND sign_off_code IS NULL RETURNING sign_off_code`,
              [candidate, appointment.id],
            );
            if (upd.rows[0]?.sign_off_code) {
              const generated = String(upd.rows[0].sign_off_code);
              signOffCode = generated;
              void sendSignOffCodeSms({
                patientId: appointment.patientId,
                appointmentNumber: (appointment as any).appointmentNumber ?? null,
                countryCode: (appointment as any).countryCode ?? null,
                signOffCode: generated,
              });
            } else {
              const reread = await pool.query(
                `SELECT sign_off_code FROM appointments WHERE id = $1 LIMIT 1`,
                [appointment.id],
              );
              signOffCode = reread.rows[0]?.sign_off_code ?? null;
            }
          }
        } catch { /* non-fatal */ }
      }

      // For providers: attach sanitised patient contact info so they can reach
      // the patient without exposing the full user record.
      let patientContact: Record<string, string | null> | null = null;
      if (role === "provider" || isAdminRole(role)) {
        const pat = (appointment as any).patient;
        if (pat) {
          patientContact = {
            firstName: pat.firstName ?? null,
            lastName: pat.lastName ?? null,
            mobileNumber: pat.mobileNumber ?? null,
            phone: pat.phone ?? null,
            emergencyContactName: pat.emergencyContactName ?? null,
            emergencyContactPhone: pat.emergencyContactPhone ?? null,
            emergencyContactRelation: pat.emergencyContactRelation ?? null,
          };
        }
      }

      // Load sibling/child sessions if this appointment is part of a multi-session booking
      const seriesData = await loadAppointmentSeries(appointment.id);
      const seriesSessionsRaw = seriesData?.sessions ?? [appointment];
      const rootAppt = seriesData?.root ?? appointment;
      const rootPayment = seriesData?.payment ?? (appointment as any).payment ?? null;
      const seriesShares = computeSeriesSessionShares({
        sessions: seriesSessionsRaw,
        root: rootAppt,
        payment: rootPayment,
      });

      const resolvedCurrentPaymentStatus = resolveSessionPaymentStatus({
        session: appointment,
        rootPayment,
      });
      const effectiveAppointmentPayload: any = rootPayment
        ? {
            ...appointment,
            payment: {
              ...rootPayment,
              status: resolvedCurrentPaymentStatus,
              seriesPaymentStatus: rootPayment.status ?? "pending",
              paymentMethod: rootPayment.paymentMethod ?? null,
              isInheritedFromParent: !(appointment as any).payment?.id || Boolean((appointment as any).parentAppointmentId),
            },
          }
        : appointment;

      const responseAppointment = role === "provider"
        ? toProviderAppointmentView(
            effectiveAppointmentPayload,
            (await getProviderFinancialSnapshots([appointment.id])).get(appointment.id),
          )
        : effectiveAppointmentPayload;

      const seriesAppointments = seriesSessionsRaw.map((s: any, idx: number) => {
        const share = seriesShares.perSession.get(s.id);
        const sessionPaymentStatus = resolveSessionPaymentStatus({
          session: s,
          rootPayment,
        });
        const baseSession = {
          id: s.id,
          appointmentNumber: s.appointmentNumber ?? null,
          parentAppointmentId: s.parentAppointmentId ?? null,
          date: s.date,
          startTime: s.startTime,
          endTime: s.endTime ?? null,
          startAt: s.startAt ?? null,
          endAt: s.endAt ?? null,
          visitType: s.visitType ?? null,
          status: s.status,
          paymentStatus: sessionPaymentStatus,
          paymentMethod: rootPayment?.paymentMethod ?? null,
          refundStatus: s.refundStatus ?? null,
          refundAmount: role === "provider" ? undefined : (s.refundAmount ?? null),
          shareLocal: role === "provider" ? undefined : (share?.shareLocal ?? 0),
          sessionIndex: idx + 1,
          isParent: !s.parentAppointmentId,
          isCurrent: s.id === appointment.id,
        };
        return baseSession;
      });

      res.json({
        ...responseAppointment,
        rootAppointmentId: rootAppt.id,
        totalSessions: seriesSessionsRaw.length,
        seriesAppointments,
        ...(role !== "provider"
          ? {
              seriesSummary: {
                rootAppointmentId: rootAppt.id,
                totalSessions: seriesSessionsRaw.length,
                bookingCurrency: seriesShares.bookingCurrency,
                bookingTotal: seriesShares.bookingTotal,
                paidAmountUsd: seriesShares.paidAmountUsd,
                alreadyRefundedUsd: seriesShares.alreadyRefundedUsd,
                alreadyRefundedLocal: seriesShares.usdToLocal(seriesShares.alreadyRefundedUsd),
                remainingRefundableLocal: seriesShares.remainingRefundableLocal,
              },
            }
          : {}),
        invoiceId,
        hasReview,
        ...(signOffCode ? { signOffCode } : {}),
        ...(patientContact ? { patientContact } : {}),
      });
    } catch (error) {
      console.error("Get appointment by id error:", error);
      res.status(500).json({ message: "Failed to get appointment" });
    }
  });
  app.patch("/api/appointments/:id", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const existing = await storage.getAppointment(req.params.id);
      if (!existing) return res.status(404).json({ message: "Appointment not found" });

      // Authorisation: admin OR provider owning the appointment
      if (!isAdminRole(req.user?.role)) {
        if (req.user?.role !== "provider") return res.status(403).json({ message: "Forbidden" });
        const provider = await storage.getProviderByUserId(req.user.id);
        if (!provider || provider.id !== existing.providerId) {
          return res.status(403).json({ message: "Forbidden" });
        }
      }

      const { date, startTime, endTime, status, privateNote, notes } = req.body as any;
      if (date || startTime || endTime) {
        return res.status(400).json({
          message: "Date/time changes must use POST /api/appointments/:id/action with action=reschedule.",
        });
      }
      if (status) {
        return res.status(400).json({
          message: "Status changes must use PATCH /api/appointments/:id/status or POST /api/appointments/:id/action.",
        });
      }

      const allowed: any = {};
      if (typeof privateNote === "string") allowed.privateNote = privateNote;
      if (typeof notes === "string") allowed.notes = notes;

      if (Object.keys(allowed).length === 0) {
        return res.status(400).json({ message: "No editable fields supplied." });
      }

      const updated = await storage.updateAppointment(req.params.id, allowed);
      res.json(updated);
    } catch (error) {
      console.error("[PATCH /api/appointments/:id] error:", error);
      res.status(500).json({ message: "Failed to update appointment" });
    }
  });

  // Setup provider profile
  app.post("/api/appointments", authenticateToken, bookingLimiter, slotLimiter, async (req: AuthRequest, res: Response) => {
    const readiness = getReadiness();
    if (readiness.status !== "ready") {
      return res.status(503).json({
        message: readiness.status === "failed"
          ? "Booking is temporarily unavailable while the database starts. Please try again shortly."
          : "Booking is temporarily unavailable while the database finishes starting. Please try again shortly.",
        code: "DATABASE_NOT_READY",
      });
    }
    if (await rejectIfPlatformFrozen(res)) return;
    const _bookingStart = Date.now(); // cold-start / slow-path timing
    try {
      const { providerId, serviceId, servicePackageId, practitionerId, date, startTime, endTime, visitType, paymentMethod, notes, patientAddress, patientLatitude, patientLongitude, totalAmount, promoCode, giftCardCode, contactMobile, familyMemberId, intakeResponses, consentTerms, consentData } = req.body;
      // Multi-session bookings carry an array of additional slots; each one
      // becomes a child appointment that shares the parent's payment.
      const additionalSlotsRaw = Array.isArray((req.body as any).additionalSlots)
        ? (req.body as any).additionalSlots
        : [];
      const additionalSlots: Array<{ date: string; startTime: string; endTime: string }> = additionalSlotsRaw
        .map((s: any) => ({
          date: typeof s?.date === "string" ? s.date : "",
          startTime: typeof s?.startTime === "string" ? s.startTime : "",
          endTime: typeof s?.endTime === "string" ? s.endTime : "",
        }))
        .filter((s: any) => s.date && s.startTime && s.endTime);
      const userId = req.user?.id;

      // Idempotency: if the client retries with the same Idempotency-Key within
      // the TTL window, return the stored response instead of creating a duplicate.
      // DB-backed so it works across multiple server instances.
      const idemKey = req.header("Idempotency-Key") || req.header("idempotency-key");
      const idemCacheKey = idemKey && userId ? `${userId}:${idemKey}` : null;
      if (idemCacheKey) {
        const cached = await storage.checkIdempotencyKey(idemCacheKey, "appointment");
        if (cached) return res.status(cached.status).json(cached.body);
      }

      // Validate family member ownership if provided
      let validatedFamilyMemberId: string | null = null;
      if (familyMemberId) {
        const member = await storage.getFamilyMember(familyMemberId);
        if (!member || member.primaryUserId !== userId) {
          return res.status(403).json({ message: "Family member not found or not yours." });
        }
        validatedFamilyMemberId = member.id;
      }

      // Log appointment request for debugging but keep it concise to avoid large base64 strings
      console.log(`Received appointment request for provider ${providerId} on ${date}`);

      if (!userId) {
        console.log("Booking failed: User not authenticated");
        return res.status(401).json({ message: "User not authenticated" });
      }

      const user = await storage.getUser(userId);
      if (!user?.isEmailVerified) {
        console.log("Booking failed: Email not verified for user", userId);
        return res.status(403).json({ message: "Email verification required to book" });
      }

      // Server-side consent guard: patient must have accepted terms & privacy policy.
      // If the booking request carries consentTerms/consentData=true (checked in the
      // booking canvas), persist those records now so the check below passes.
      if (user.role === "patient") {
        let consents = await storage.getPatientConsents(userId);
        let accepted = consents.filter(c => c.isAccepted).map(c => c.consentType);

        if ((consentTerms === true || consentTerms === "true") && !accepted.includes("terms")) {
          const termVerRes = await pool.query(
            `SELECT v.version FROM legal_documents d
             LEFT JOIN legal_document_versions v ON v.id = d.current_version_id
              WHERE d.doc_type = 'platform_terms' AND d.status = 'published'
              LIMIT 1`
          ).catch(() => ({ rows: [] as any[] }));
          await storage.createPatientConsent({
            userId,
            consentType: "terms",
            isAccepted: true,
            consentVersion: termVerRes.rows[0]?.version || "1.0",
            ipAddress: req.ip ?? null,
            userAgent: req.headers["user-agent"] ?? null,
          } as any).catch(() => {});
          accepted.push("terms");
        }
        if ((consentData === true || consentData === "true") && !accepted.includes("privacy")) {
          const privVerRes = await pool.query(
            `SELECT v.version FROM legal_documents d
             LEFT JOIN legal_document_versions v ON v.id = d.current_version_id
              WHERE d.doc_type = 'privacy_policy' AND d.status = 'published'
              LIMIT 1`
          ).catch(() => ({ rows: [] as any[] }));
          await storage.createPatientConsent({
            userId,
            consentType: "privacy",
            isAccepted: true,
            consentVersion: privVerRes.rows[0]?.version || "1.0",
            ipAddress: req.ip ?? null,
            userAgent: req.headers["user-agent"] ?? null,
          } as any).catch(() => {});
          accepted.push("privacy");
        }

        const missingTerms = !accepted.includes("terms");
        const missingPrivacy = !accepted.includes("privacy");
        if (missingTerms || missingPrivacy) {
          return res.status(403).json({
            message: "You must accept the Terms of Service and Privacy Policy before booking.",
            missingConsents: [...(missingTerms ? ["terms"] : []), ...(missingPrivacy ? ["privacy"] : [])],
          });
        }
      }

      // Mandatory contact mobile number validation
      const reqMobile = typeof contactMobile === "string" ? contactMobile.trim() : "";
      const existingMobile = (user.mobileNumber || user.phone || "").trim();
      const effectiveMobile = reqMobile || existingMobile;
      if (!effectiveMobile) {
        return res.status(400).json({
          message: "A contact mobile number is required to book an appointment.",
        });
      }
      const validatedMobile = reqMobile
        ? (normalizePhoneNumber(reqMobile) || normalizePhoneNumber(reqMobile, "HU") || normalizePhoneNumber(reqMobile, "IR"))
        : effectiveMobile;
      if (reqMobile && !validatedMobile) {
        return res.status(400).json({
          message: "Please provide a valid contact mobile number.",
        });
      }

      // Reject malformed date/time (format-only validation — TZ-aware past check
      // runs below after the provider is loaded so we know their timezone).
      try {
        const slotDate = new Date(`${date}T${startTime || "00:00"}:00Z`);
        if (isNaN(slotDate.getTime())) {
          return res.status(400).json({ message: "Invalid date or time." });
        }
      } catch {
        return res.status(400).json({ message: "Invalid date or time." });
      }

      // Get provider to calculate fee if not provided
      const provider = await storage.getProvider(providerId);
      if (!provider) {
        console.log("Booking failed: Provider not found", providerId);
        return res.status(404).json({ message: "Provider not found" });
      }

      // TZ-aware past-slot guard: now that we have the provider we can convert
      // the requested slot wall-clock time to UTC for an authoritative comparison.
      try {
        const provTzEarly = await getProviderTimezone(providerId, (provider as any).userId);
        const slotUtcEarly = localToUTC(date, startTime || "00:00", provTzEarly);
        if (!isNaN(slotUtcEarly.getTime()) && slotUtcEarly.getTime() < Date.now() - 60_000) {
          return res.status(400).json({ message: "You cannot book an appointment in the past." });
        }
      } catch { /* non-fatal: format already validated above */ }

      // Country isolation: a patient can only book providers in their own
      // country. We deliberately use the same 404 message as "not found" to
      // avoid leaking the existence of cross-country providers.
      const providerCountry = (provider as any).countryCode as CountryCode | undefined;
      const patientCountry = req.user!.countryCode;
      if (!providerCountry || !patientCountry || providerCountry !== patientCountry) {
        console.log(`Booking refused: country mismatch patient=${patientCountry} provider=${providerCountry}`);
        return res.status(404).json({ message: "Provider not found" });
      }
      const selectedPaymentMethod = resolvePaymentMethod(paymentMethod);
      if (String(visitType || "").toLowerCase() === "online" && selectedPaymentMethod === "cash") {
        return res.status(400).json({
          message: "Cash payment is not available for online consultations. Please choose card, wallet, or bank transfer.",
        });
      }

      // Approval gate: only fully approved providers may receive new bookings.
      const providerStatus = (provider as any).status;
      if (providerStatus !== "approved" && providerStatus !== "active") {
        return res.status(400).json({ message: "This provider is not currently accepting appointments." });
      }

      // ── Payment method availability gate ──────────────────────────────────
      // Only cash is an offline payment method (settled by provider receipt).
      // Card, wallet, and Net Banking (bank_transfer) are collected online
      // directly by the platform.
      const FIRST_PARTY_METHODS = ["card", "wallet", "cash", "bank_transfer"];
      if (!FIRST_PARTY_METHODS.includes(selectedPaymentMethod)) {
        try {
          const pmRes = await pool.query<{ is_enabled: boolean; country_codes: string[] | null }>(
            `SELECT is_enabled, country_codes FROM payment_providers WHERE provider_key = $1 LIMIT 1`,
            [selectedPaymentMethod],
          );
          const pm = pmRes.rows[0];
          if (!pm) {
            return res.status(400).json({
              message: `Payment method "${paymentMethod}" is not recognised. Please select a different payment method.`,
            });
          }
          if (!pm.is_enabled) {
            return res.status(400).json({
              message: `Payment method "${paymentMethod}" is currently disabled on this platform. Please select a different payment method.`,
            });
          }
          if (
            Array.isArray(pm.country_codes) &&
            pm.country_codes.length > 0 &&
            !pm.country_codes.includes(String(providerCountry))
          ) {
            return res.status(400).json({
              message: `Payment method "${paymentMethod}" is not available in this region. Please select a different payment method.`,
            });
          }
        } catch (pmErr: any) {
          console.warn("[booking] payment-method availability check failed:", pmErr?.message);
          // Non-fatal: allow booking to proceed; method will remain pending.
        }
      }

      // Vacation mode: refuse if the provider has an active time-off range
      // covering the requested date OR any of the additional session dates.
      try {
        const datesToCheck = [date, ...additionalSlots.map(s => s.date)];
        for (const d of datesToCheck) {
          const off = await storage.isProviderOnTimeOff(providerId, d);
          if (off) {
            const sameDay = off.startDate === off.endDate;
            const range = sameDay ? off.startDate : `${off.startDate} – ${off.endDate}`;
            return res.status(400).json({
              message: `This provider is unavailable on ${d} (time off ${range})${off.reason ? `: ${off.reason}` : ""}. Please pick another date.`,
            });
          }
        }
      } catch (offErr) {
        console.error("Time-off check failed (continuing):", offErr);
      }

      // Validate bundled servicePackageId (if provided) before running conflict & pricing checks
      let resolvedPackage: ResolvedServicePackage | null = null;
      if (servicePackageId) {
        const rawPkg = await storage.getServicePackage(String(servicePackageId));
        const pkgValidation = validateServicePackageForBooking(rawPkg, {
          providerId,
          visitType: (visitType || "clinic") as "clinic" | "home" | "online",
          patientCountry,
        });
        if (!pkgValidation.ok) {
          return res.status(pkgValidation.status).json({ message: pkgValidation.message });
        }
        resolvedPackage = pkgValidation.resolved;
      }
      const effectiveServiceId: string | undefined = resolvedPackage
        ? resolvedPackage.anchorService.id
        : (serviceId || undefined);

      // Full conflict check: buffers + manual blocks + slot holds
      try {
        // Pull per-service (or bundled package) buffers so the conflict window respects them.
        let svcBufBefore = resolvedPackage ? resolvedPackage.bufferBefore : 0;
        let svcBufAfter = resolvedPackage ? resolvedPackage.bufferAfter : 0;
        if (!resolvedPackage && effectiveServiceId) {
          try {
            const svc = await storage.getService(effectiveServiceId);
            svcBufBefore = svc?.bufferBefore ?? 0;
            svcBufAfter = svc?.bufferAfter ?? 0;
          } catch { /* non-fatal */ }
        }
        const parsedConflictLat = parseCoordinate(patientLatitude);
        const parsedConflictLng = parseCoordinate(patientLongitude);
        const conflictReport = await checkConflict({
          providerId,
          practitionerId: practitionerId ?? null,
          date,
          startTime,
          endTime,
          visitType: visitType as "clinic" | "home" | "online",
          patientLatitude:
            parsedConflictLat !== null && parsedConflictLng !== null && isValidCoordinates(parsedConflictLat, parsedConflictLng)
              ? parsedConflictLat
              : null,
          patientLongitude:
            parsedConflictLat !== null && parsedConflictLng !== null && isValidCoordinates(parsedConflictLat, parsedConflictLng)
              ? parsedConflictLng
              : null,
          serviceBufferBefore: svcBufBefore,
          serviceBufferAfter: svcBufAfter,
          // A patient's own slot-hold must NEVER block their own booking.
          // The hold exists to prevent OTHER patients from taking the slot
          // while this patient is in checkout — not to block the holder.
          excludePatientId: userId,
        });
        if (conflictReport.result.hasConflict) {
          return res.status(409).json({
            message: conflictReport.result.message,
            conflictType: conflictReport.result.conflictType,
            effectiveStart: conflictReport.result.effectiveStart,
            effectiveEnd: conflictReport.result.effectiveEnd,
          });
        }
      } catch (conflictErr) {
        console.error("Conflict check failed (fail-closed):", conflictErr);
        return res.status(503).json({
          error: "Scheduling system conflict engine is temporarily busy. Please retry in a few moments.",
        });
      }

      // Prevent the same patient from booking themselves twice into the same slot.
      // Use a whitelist of ACTIVE statuses — cancelled/rejected/completed/no_show
      // appointments must NOT block re-booking the same slot.
      try {
        const patientAppointments = await storage.getAppointmentsByPatient(userId);
        const ACTIVE_STATUSES = new Set(["pending", "approved", "confirmed", "in_progress"]);
        const dup = patientAppointments.find(a =>
          a.providerId === providerId &&
          a.date === date &&
          a.startTime === startTime &&
          ACTIVE_STATUSES.has(a.status)
        );
        if (dup) {
          return res.status(409).json({ message: "You already have an appointment at this time." });
        }
      } catch (dupErr) {
        console.error("Duplicate check failed (continuing):", dupErr);
      }

      // Phase 8 — Daily booking limit.
      // If the provider has set max_daily_appointments, count active bookings for
      // this date and reject if the cap is already reached.
      try {
        const maxDaily = (provider as any).maxPatientsPerDay;
        if (maxDaily && maxDaily > 0) {
          const { rows: limitRows } = await pool.query(
            `SELECT COUNT(*) AS cnt FROM appointments
             WHERE provider_id = $1 AND date = $2
               AND status::text = ANY(ARRAY['pending','approved','confirmed','in_progress'])`,
            [providerId, date],
          );
          const todayCount = parseInt(limitRows[0]?.cnt ?? "0", 10);
          if (todayCount >= maxDaily) {
            return res.status(409).json({
              message: `This provider can only accept ${maxDaily} appointment${maxDaily === 1 ? "" : "s"} per day and is fully booked on ${date}. Please choose a different date.`,
              errorCode: "DAILY_LIMIT_REACHED",
              maxPatientsPerDay: maxDaily,
              date,
            });
          }
        }
      } catch (limitErr) {
        console.error("Daily limit check failed (continuing):", limitErr);
      }

      // Phase 8 — Minimum gap between appointments (burnout protection).
      // If the provider has set min_gap_minutes > 0, ensure no existing appointment
      // ends within min_gap_minutes before this slot starts, or starts within
      // min_gap_minutes after this slot ends.
      try {
        const minGap = (provider as any).minGapMinutes ?? 0;
        if (minGap > 0 && startTime && endTime) {
          const toMinsLocal = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
          const reqStart = toMinsLocal(startTime);
          const reqEnd = toMinsLocal(endTime);
          const { rows: gapRows } = await pool.query(
            `SELECT start_time, end_time FROM appointments
             WHERE provider_id = $1 AND date = $2
               AND status::text = ANY(ARRAY['pending','approved','confirmed','in_progress'])`,
            [providerId, date],
          );
          for (const r of gapRows) {
            const s = toMinsLocal(r.start_time);
            const e = toMinsLocal(r.end_time);
            const gapViolation =
              (reqStart >= e && reqStart - e < minGap) ||
              (s >= reqEnd && s - reqEnd < minGap);
            if (gapViolation) {
              return res.status(409).json({
                message: `This provider requires a minimum ${minGap}-minute gap between appointments. Please choose a different time.`,
                errorCode: "MIN_GAP_VIOLATION",
              });
            }
          }
        }
      } catch (gapErr) {
        console.error("Min-gap check failed (continuing):", gapErr);
      }

      // ── Pricing: use centralised computeFinalPrice() ──
      let svcRecord: any = null;
      let subRecord: any = null;
      let practitionerFee: number | null = null;
      let appliedPromoCode: string | null = null;
      // H-10: defer promo usedCount increment until AFTER appointment is saved
      let pendingPromoIncrement: { id: string; newCount: number } | null = null;
      const _providerType = (provider as any).providerType ?? null;

      // Practitioner is required when the service has at least one assigned
      // active AND approved practitioner. If none are assigned the booking
      // continues with no practitioner (legacy services that haven't onboarded
      // staff yet). Only admin-approved practitioners are bookable.
      if (effectiveServiceId) {
        const sps = await storage.getServicePractitioners(effectiveServiceId);
        const activeSps = sps.filter(p => p.isActive !== false && isProviderApproved((p.practitioner as any).status));
        if (activeSps.length > 0) {
          if (!practitionerId) {
            return res.status(400).json({ message: "Please choose a practitioner for this service." });
          }
          const sp = activeSps.find(p => p.practitionerId === practitionerId);
          if (!sp) {
            return res.status(400).json({ message: "Practitioner not assigned to this service" });
          }
          if (sp.fee) practitionerFee = Number(sp.fee);
        } else if (practitionerId) {
          return res.status(400).json({ message: "This service has no assigned practitioners" });
        }
      }

      // Fetch service + sub-service for full pricing data, AND enforce that
      // the service is one the admin has assigned to this provider and is
      // currently active. Booking is only allowed against assigned + active
      // services — never against another provider's row, an inactive row, or
      // an archived/soft-deleted row.
      try {
        if (resolvedPackage) {
          svcRecord = resolvedPackage.anchorService;
          if (svcRecord.subServiceId) {
            subRecord = await storage.getSubService(svcRecord.subServiceId);
          }
        } else if (effectiveServiceId) {
          svcRecord = await storage.getService(effectiveServiceId);
          if (!svcRecord) {
            return res.status(404).json({ message: "Service not found" });
          }
          if (svcRecord.providerId !== providerId) {
            return res.status(400).json({ message: "Selected service does not belong to this provider." });
          }
          // Defense-in-depth: explicit country tenancy check on the service
          // row. Provider tenancy was already validated above; this guards
          // against any future drift between provider.country_code and
          // services.country_code.
          if ((svcRecord as any).countryCode && (svcRecord as any).countryCode !== patientCountry) {
            return res.status(404).json({ message: "Service not found" });
          }
          if (svcRecord.deletedAt) {
            return res.status(400).json({ message: "This service is no longer offered." });
          }
          if (!svcRecord.isActive) {
            return res.status(400).json({ message: "This service is currently paused. Please pick a different one." });
          }
          // Provider has staged edits awaiting admin review — service is locked
          // for booking until the changes are approved or rejected. Without this
          // guard a patient could book at the old price right before the new
          // price is applied.
          if ((svcRecord as any).pendingChangeStatus === "pending") {
            return res.status(400).json({
              message: "This service is being updated by the provider and is temporarily unavailable. Please try again shortly.",
            });
          }
          if (svcRecord.subServiceId) {
            subRecord = await storage.getSubService(svcRecord.subServiceId);
          }

          // Enforce service.locationMode against the requested visit type.
          const svcLocMode = (svcRecord as any).locationMode || "both";
          const _clinicModes = new Set(["clinic_only", "clinic_online", "both", "all"]);
          const _homeModes   = new Set(["home_only",   "home_online",   "both", "all"]);
          const _onlineModes = new Set(["online_only", "clinic_online", "home_online", "all"]);
          if (visitType === "clinic" && !_clinicModes.has(svcLocMode)) {
            return res.status(400).json({ message: "This service is not available at the clinic." });
          }
          if (visitType === "home" && !_homeModes.has(svcLocMode)) {
            return res.status(400).json({ message: "This service is not available as a home visit." });
          }
          if (visitType === "online" && !_onlineModes.has(svcLocMode)) {
            return res.status(400).json({ message: "This service is not available online." });
          }
        }
      } catch (e) {
        console.error("[booking] service/sub lookup failed:", e);
      }

      // Mandatory clinic address: an in-clinic visit cannot be booked unless
      // the provider has set their primary clinic location. Surface a clear
      // message so the patient knows to pick a different visit type.
      if (visitType === "clinic" && !((provider as any).primaryServiceLocation || "").trim()) {
        return res.status(400).json({
          message: "This provider has not set a clinic address yet. Please choose a home or online visit, or pick another provider.",
        });
      }

      // Resolve numeric coordinates once so coverage checks, travel fees, and
      // persisted appointment rows all stay consistent (including string inputs
      // and fallback geocoding when a provider or member address lacks coords).
      let resolvedPatientLat = parseCoordinate(patientLatitude);
      let resolvedPatientLng = parseCoordinate(patientLongitude);
      if (resolvedPatientLat === null || resolvedPatientLng === null || !isValidCoordinates(resolvedPatientLat, resolvedPatientLng)) {
        resolvedPatientLat = null;
        resolvedPatientLng = null;
      }

      // Home visit coverage guard — enforce radius if provider has one set.
      // Only runs when: visit is home-type AND provider has a non-zero radius AND
      // both provider and patient coordinates are available.
      if (visitType === "home") {
        if ((resolvedPatientLat === null || resolvedPatientLng === null) && typeof patientAddress === "string" && patientAddress.trim().length >= 3) {
          const geo = await geocodeAddressCached(patientAddress.trim());
          if (geo && geo.latitude !== undefined && geo.longitude !== undefined && isValidCoordinates(geo.latitude, geo.longitude)) {
            resolvedPatientLat = geo.latitude;
            resolvedPatientLng = geo.longitude;
          }
        }

        const provRadiusKm =
          parseInt(String((provider as any).maxTravelDistanceKm ?? "0"), 10) ||
          parseInt(String((provider as any).serviceRadiusKm ?? "0"), 10) ||
          0;
        const { coords: provCoords } = await resolveProviderCoordinates(provider as any);
        const hasTravelCoordinates =
          provCoords !== null &&
          resolvedPatientLat !== null &&
          resolvedPatientLng !== null &&
          isValidCoordinates(resolvedPatientLat, resolvedPatientLng);
        const travelDistanceKm = hasTravelCoordinates
          ? haversineDistance(
              { latitude: resolvedPatientLat!, longitude: resolvedPatientLng! },
              provCoords!,
            )
          : null;

        if (provRadiusKm > 0 && hasTravelCoordinates) {
          const coverage = checkHomeVisitCoverage(
            { latitude: resolvedPatientLat!, longitude: resolvedPatientLng! },
            provCoords!,
            provRadiusKm,
          );
          if (!coverage.isEligible) {
            return res.status(400).json({
              message: `Your address is outside this provider's home visit service area (${coverage.distanceKm?.toFixed(1) ?? "?"}km away, max ${coverage.providerRadiusKm}km). Please choose a provider closer to you or select a different visit type.`,
              errorCode: "COVERAGE_CHECK_FAILED",
              distanceKm: coverage.distanceKm,
              providerRadiusKm: coverage.providerRadiusKm,
            });
          }
        }
        (req as any)._travelDistanceKm = travelDistanceKm;
      }

      let promoDiscountInput: { type: "percent" | "fixed"; value: number; code: string } | null = null;
      // ── Membership package discount + RX-02 benefits ─────────────────────────
      let membershipDiscountInput: {
        serviceDiscountPercent: number;
        platformFeeDiscount: number;
        label: string;
        userPackageId: string;
      } | null = null;
      let appliedUserPackageId: string | null = null;
      // RX-02: reduced_commission benefit — passed to RE to lower commission rate
      let membershipReducedCommission = 0;
      // RX-02: wallet_bonus benefit — credited to patient wallet after booking (converted from package currency to USD)
      let pendingWalletBonus = 0;
      let pendingWalletBonusCurrency = countryCurrency(providerCountry as CountryCode);

      try {
        const activePackage = await storage.getActiveUserPackage(userId, providerCountry as string);
        if (activePackage) {
          const svcDiscBenefit     = activePackage.benefits.find(b => b.benefitKey === "service_discount_percent");
          const pfDiscBenefit      = activePackage.benefits.find(b => b.benefitKey === "platform_fee_discount");
          const reducedCommBenefit = activePackage.benefits.find(b => b.benefitKey === "reduced_commission");
          const walletBonusBenefit = activePackage.benefits.find(b => b.benefitKey === "wallet_bonus");

          const svcDiscPct = svcDiscBenefit ? Number(svcDiscBenefit.benefitValue) : 0;
          const pfDiscPct  = pfDiscBenefit  ? Number(pfDiscBenefit.benefitValue)  : 0;
          if (svcDiscPct > 0 || pfDiscPct > 0) {
            membershipDiscountInput = {
              serviceDiscountPercent: svcDiscPct,
              platformFeeDiscount: pfDiscPct,
              label: "Member discount",
              userPackageId: activePackage.id,
            };
            appliedUserPackageId = activePackage.id;
          }
          // RX-02: store extra benefit values for post-RE use
          if (reducedCommBenefit) membershipReducedCommission = Math.max(0, Number(reducedCommBenefit.benefitValue));
          if (walletBonusBenefit) {
            pendingWalletBonus = Math.max(0, Number(walletBonusBenefit.benefitValue));
            pendingWalletBonusCurrency = String((activePackage as any).currency || countryCurrency(providerCountry as CountryCode)).toUpperCase();
          }
        }
      } catch (pkgErr) {
        console.error("[booking] package discount lookup failed:", pkgErr);
      }

      // Build effective service record: if practitioner has a custom fee, override service price
      const effectiveSvc = svcRecord
        ? { ...svcRecord, ...(practitionerFee !== null ? { price: practitionerFee.toFixed(2) } : {}) }
        : null;

      // Resolve promo discount only after all pre-promo pricing inputs are known.
      // The minimum-order comparison must match the quote/validation path:
      // pre-promo taxable subtotal, including practitioner, visit, platform, and
      // membership adjustments, but excluding payment-method adjustments.
      if (promoCode && typeof promoCode === "string" && promoCode.trim()) {
        try {
          const promo = await storage.getPromoCodeByCode(promoCode.trim().toUpperCase());
          if (promo && promo.isActive) {
            const now = new Date();
            const okWindow = new Date(promo.validFrom) <= now && new Date(promo.validUntil) >= now;
            const okUses = promo.maxUses == null || (promo.usedCount ?? 0) < promo.maxUses;
            const okProvider = !promo.applicableProviders || promo.applicableProviders.length === 0 || promo.applicableProviders.includes(providerId);
            const promoCountry = String((promo as any).countryCode ?? "").trim().toUpperCase();
            const okCountry = !promoCountry || promoCountry === String(providerCountry ?? "").trim().toUpperCase();
            let okSingleUse = true;
            if ((promo as any).singleUsePerUser) {
              const prevUse = await pool.query(
                `SELECT 1 FROM appointments
                  WHERE patient_id = $1
                    AND UPPER(promo_code) = $2
                    AND status NOT IN ('cancelled', 'rejected')
                  LIMIT 1`,
                [userId, promo.code.toUpperCase()],
              );
              okSingleUse = prevUse.rows.length === 0;
            }
            const promoBaseCurrency = String((promo as any).baseCurrency ?? "USD").toUpperCase();
            const bookingCurrency = countryCurrency(providerCountry as CountryCode);
            const promoRates = await getRates();
            const promoPackagePrice = resolvedPackage
              ? computePackagePriceInBookingCurrency(resolvedPackage.pkg.price, bookingCurrency, promoRates)
              : null;
            const minimumAmount = promo.minAmount == null
              ? 0
              : promoBaseCurrency === bookingCurrency
                ? roundBookingAmount(Number(promo.minAmount), bookingCurrency)
                : fromUSDSync(
                    toUSDSync(Number(promo.minAmount), promoBaseCurrency, promoRates),
                    bookingCurrency,
                    promoRates,
                  );
            const prePromoSubtotal = await calculatePrePromoSubtotal({
              service: effectiveSvc,
              subService: subRecord ? {
                basePrice: subRecord.basePrice,
                platformFee: subRecord.platformFee,
                pricingType: subRecord.pricingType,
                durationMinutes: subRecord.durationMinutes,
                currency: (subRecord as any).currency,
              } as any : null,
              subServiceId: subRecord?.id ?? null,
              visitType: (visitType || "clinic") as "online" | "home" | "clinic",
              sessions: Math.max(1, 1 + additionalSlots.length),
              packagePrice: promoPackagePrice,
              membershipDiscount: membershipDiscountInput,
              discount: null,
              currency: bookingCurrency,
              paymentMethod: selectedPaymentMethod,
              countryCode: providerCountry,
              providerId,
              providerType: _providerType,
              serviceCategory: (subRecord as any)?.category ?? _providerType ?? null,
              travelDistanceKm: (req as any)._travelDistanceKm ?? null,
              isEmergency: Boolean((req.body as any)?.isEmergency),
              surgeMultiplier: Number((req.body as any)?.surgeMultiplier ?? 1) || 1,
              bookingCurrency,
              providerCurrency: bookingCurrency,
              rates: promoRates,
            });

            if (okWindow && okUses && okProvider && okCountry && okSingleUse && prePromoSubtotal >= minimumAmount) {
              let promoValue = Number(promo.discountValue);
              const promoType: "percent" | "fixed" = promo.discountType === "percentage" ? "percent" : "fixed";
              // Fixed discounts are normalized to bookingCurrency before the
              // Revenue Engine applies them.
              if (promoType === "fixed" && promoBaseCurrency !== bookingCurrency) {
                const inUSD = toUSDSync(promoValue, promoBaseCurrency, promoRates);
                promoValue = fromUSDSync(inUSD, bookingCurrency, promoRates);
              }
              if (promoType === "fixed") {
                promoValue = roundBookingAmount(promoValue, bookingCurrency);
              }
              promoDiscountInput = { type: promoType, value: promoValue, code: promo.code };
              appliedPromoCode = promo.code;
              // H-10: increment only after the appointment is saved.
              pendingPromoIncrement = { id: promo.id, newCount: (promo.usedCount ?? 0) + 1 };
            }
          }
        } catch (promoErr) {
          console.error("[booking] promo apply failed:", promoErr);
        }
      }

      // Fallback price when no service record exists (e.g. direct provider booking).
      // Provider-level fee columns are deprecated — use 0 so the revenue engine
      // still runs and applies platform commission, promo codes, and tax correctly.
      const fallbackBase = 0;

      let fee: any;
      let platformFee = 0;
      let promoDiscount = 0;
      let taxAmountNum = 0;
      let pricingBreakdownSnapshot: RevenueEngineResult | null = null;
      let revenueEngineResult: RevenueEngineResult | null = null;

      // ── Pricing: RevenueEngine is the single source of truth ─────────────────
      // All booking paths (service, sub-service, and provider-level fallback)
      // MUST run through runRevenueEngine(). No legacy computeFinalPrice() calls
      // allowed at appointment creation time. Sprint RX-01.
      // serviceCategory: sub-services carry an explicit category slug (e.g. "physician").
      // Fall back to _providerType so category-specific commission rules still fire
      // for regular services that have no sub-service record attached.
      const _serviceCategory = (subRecord as any)?.category ?? _providerType ?? null;

      // P-FINAL Rules 1 & 2: Fetch exchange rates once for the entire booking flow.
      // bookingCurrency = provider's native currency (all amounts calculated in this currency).
      // _reRate = how many local units = 1 USD (e.g., 365 for HUF).
      const _reRates = await getRates();
      const _bookingCurrency = countryCurrency(providerCountry as CountryCode);
      const _reRateRaw = Number(_reRates[_bookingCurrency]);
      if (_bookingCurrency !== "USD" && (!Number.isFinite(_reRateRaw) || _reRateRaw <= 0)) {
        return res.status(503).json({
          message: `Exchange rate unavailable for ${_bookingCurrency}. Please try again shortly.`,
        });
      }
      const _reRate = _bookingCurrency === "USD" ? 1 : _reRateRaw;
      const resolvedPackagePrice = resolvedPackage
        ? computePackagePriceInBookingCurrency(resolvedPackage.pkg.price, _bookingCurrency, _reRates)
        : null;
      let _feeUSD = 0; // patientPayable expressed in USD — computed from engine.finalTotalUsd

      if (effectiveSvc || subRecord) {
        const reResult = await runRevenueEngine({
          subService: subRecord ? {
            basePrice: subRecord.basePrice,
            platformFee: subRecord.platformFee,
            pricingType: subRecord.pricingType,
            durationMinutes: subRecord.durationMinutes,
            currency: (subRecord as any).currency,
          } as any : null,
          service: effectiveSvc ? {
            price: effectiveSvc.price,
            duration: effectiveSvc.duration,
            platformFeeOverride: effectiveSvc.platformFeeOverride,
            homeVisitFee: effectiveSvc.homeVisitFee,
            clinicFee: effectiveSvc.clinicFee,
            telemedicineFee: effectiveSvc.telemedicineFee,
            emergencyFee: effectiveSvc.emergencyFee,
          } : null,
          visitType: (visitType || "clinic") as "online" | "home" | "clinic",
          sessions: Math.max(1, 1 + additionalSlots.length),
          packagePrice: resolvedPackagePrice,
          discount: promoDiscountInput,
          membershipDiscount: membershipDiscountInput,
           // Tax is resolved exclusively by the canonical tax engine.
           subServiceId: subRecord?.id ?? null,
          paymentMethod: selectedPaymentMethod,
          countryCode: providerCountry ?? null,
          providerId,
          providerType: _providerType,
          serviceCategory: _serviceCategory,
          membershipReducedCommissionPercent: membershipReducedCommission > 0 ? membershipReducedCommission : undefined,
          // P-FINAL Rules 1, 2, 7: Supply currency context and rates
          bookingCurrency: _bookingCurrency,
          providerCurrency: (svcRecord as any)?.currency || _bookingCurrency,
          rates: _reRates,
           travelDistanceKm: (req as any)._travelDistanceKm ?? null,
        });
        fee = reResult.patientPayable;
        _feeUSD = reResult.finalTotalUsd;
        platformFee = reResult.platformFee;
        promoDiscount = reResult.discount;
        taxAmountNum = reResult.tax;
        pricingBreakdownSnapshot = resolvedPackage
          ? {
              ...reResult,
              servicePackageId: resolvedPackage.pkg.id,
              servicePackageName: resolvedPackage.pkg.name,
              servicePackageDuration: resolvedPackage.durationMinutes,
              includedServices: resolvedPackage.pkg.services.map((s) => ({
                id: s.id,
                name: s.name,
                duration: s.duration,
              })),
            } as any
          : reResult;
        revenueEngineResult = reResult;
      } else {
        // No service record: provider-level fallback, still run through RE
        const reResult = await runRevenueEngine({
          service: null,
          subService: null,
          visitType: (visitType || "clinic") as "online" | "home" | "clinic",
          sessions: Math.max(1, 1 + additionalSlots.length),
          packagePrice: fallbackBase,
          discount: promoDiscountInput,
          paymentMethod: selectedPaymentMethod,
          countryCode: providerCountry ?? null,
          providerId,
          providerType: _providerType,
          serviceCategory: _serviceCategory,
          membershipReducedCommissionPercent: membershipReducedCommission > 0 ? membershipReducedCommission : undefined,
          // P-FINAL Rules 1, 2, 7
          bookingCurrency: _bookingCurrency,
          providerCurrency: _bookingCurrency,
          rates: _reRates,
           travelDistanceKm: (req as any)._travelDistanceKm ?? null,
        });
        fee = reResult.patientPayable;
        _feeUSD = reResult.finalTotalUsd;
        platformFee = reResult.platformFee;
        promoDiscount = reResult.discount;
        taxAmountNum = reResult.tax;
        pricingBreakdownSnapshot = reResult;
        revenueEngineResult = reResult;
      }

      // Create appointment
      console.log("Creating appointment with data:", {
        patientId: userId,
        providerId,
        serviceId,
        practitionerId,
        date,
        startTime,
        endTime,
        visitType,
        totalAmount: fee.toString()
      });

      // Reserve the time slot atomically (find-or-create then mark booked).
      // If another patient already reserved this exact slot we abort with 409.
      let reservedSlotId: string | null = null;
      try {
        const reserved = await storage.reserveTimeSlot(providerId, date, startTime, endTime, visitType);
        reservedSlotId = reserved.id;
      } catch (slotErr: any) {
        console.warn("Slot reservation failed:", slotErr?.message);
        return res.status(409).json({ message: slotErr?.message || "This time slot is no longer available." });
      }

      // Atomic: insert appointment row + first audit event ("book") in one tx
      // so we can never have a booking without its provenance record.
      const bookingResult = await storage.createAppointmentWithEvent(
        {
          patientId: userId,
          familyMemberId: validatedFamilyMemberId,
          providerId,
          serviceId: effectiveServiceId || null,
          servicePackageId: resolvedPackage?.pkg.id ?? null,
          practitionerId: practitionerId || null,
          timeSlotId: reservedSlotId,
          date,
          startTime,
          endTime,
          visitType: visitType || "online",
          status: "pending",
          notes: notes || null,
          patientAddress: patientAddress || null,
          patientLatitude: resolvedPatientLat,
          patientLongitude: resolvedPatientLng,
          totalAmount: formatBookingMoneyForStorage(fee, _bookingCurrency),
          platformFeeAmount: formatBookingMoneyForStorage(platformFee, _bookingCurrency),
          // Lock the base service (or package) price at booking time — never changes after creation.
          servicePriceSnapshot: resolvedPackagePrice !== null
            ? formatBookingMoneyForStorage(resolvedPackagePrice, _bookingCurrency)
            : effectiveSvc
              ? formatBookingMoneyForStorage(effectiveSvc.price, _bookingCurrency)
              : null,
          promoCode: appliedPromoCode,
          promoDiscount: formatBookingMoneyForStorage(promoDiscount, _bookingCurrency),
          taxAmount: formatBookingMoneyForStorage(taxAmountNum, _bookingCurrency),
          serviceSubtotal: formatBookingMoneyForStorage(
            revenueEngineResult?.serviceGrossSubtotal,
            _bookingCurrency,
          ),
          serviceTaxRate: Number(revenueEngineResult?.taxBreakdown.serviceTaxRate ?? 0).toFixed(2),
          serviceTaxAmount: formatBookingMoneyForStorage(
            revenueEngineResult?.taxBreakdown.serviceTax,
            _bookingCurrency,
          ),
          platformTaxableSubtotal: formatBookingMoneyForStorage(
            revenueEngineResult?.taxBreakdown.platformTaxableSubtotal,
            _bookingCurrency,
          ),
          platformTaxRate: Number(revenueEngineResult?.taxBreakdown.platformTaxRate ?? 0).toFixed(2),
          platformTaxAmount: formatBookingMoneyForStorage(
            revenueEngineResult?.taxBreakdown.platformTax,
            _bookingCurrency,
          ),
          // Full breakdown snapshot so the confirmation page shows exact figures
          // without reconstructing from (potentially stale) live service data.
          pricingBreakdown: pricingBreakdownSnapshot,
          countryCode: providerCountry,
          packageIdUsed: resolvedPackage ? null : (appliedUserPackageId ?? null),
          packageDiscountAmount: (!resolvedPackage && pricingBreakdownSnapshot?.membershipDiscount)
            ? formatBookingMoneyForStorage(
                pricingBreakdownSnapshot.membershipDiscount,
                _bookingCurrency,
              )
            : formatBookingMoneyForStorage(0, _bookingCurrency),
          displayCurrency: _bookingCurrency,
        } as any,
        {
          action: "book" as any,
          actorUserId: userId,
          actorRole: "patient" as any,
          fromStatus: null,
          toStatus: "pending" as any,
          reason: null,
          metadata: JSON.stringify({
            visitType: visitType || "online",
            serviceId: effectiveServiceId || null,
            servicePackageId: resolvedPackage?.pkg.id ?? null,
            paymentMethod: selectedPaymentMethod,
          }),
        },
      );
      let appointment = bookingResult.appointment;

      // Keep the primary patient's profile in sync when a self-booking uses
      // a newly entered mobile number. Family-member bookings must not
      // overwrite the account holder's number.
      const bookingContactMobile =
        validatedMobile || (typeof contactMobile === "string" ? contactMobile.trim() : "");
      if (!validatedFamilyMemberId && bookingContactMobile) {
        try {
          if ((user.mobileNumber || "").trim() !== bookingContactMobile) {
            await storage.updateUser(userId, { mobileNumber: bookingContactMobile });
          }
        } catch (profileError) {
          // The appointment is already created; profile sync is non-fatal.
          console.warn("[booking] mobile profile sync failed:", profileError);
        }
      }

      // TZ Sprint — populate authoritative UTC scheduling timestamps (fire-and-forget).
      // Executed asynchronously so it never delays the booking response.
      (async () => {
        try {
          const provTz = await getProviderTimezone(providerId, (provider as any).userId);
          const startAtUtc = localToUTC(date, startTime, provTz);
          const endAtUtc   = localToUTC(date, endTime || startTime, provTz);
          if (!isNaN(startAtUtc.getTime())) {
            await pool.query(
              `UPDATE appointments SET provider_timezone = $1, start_at = $2, end_at = $3 WHERE id = $4`,
              [provTz, startAtUtc.toISOString(), endAtUtc.toISOString(), appointment.id],
            );
          }
        } catch (tzErr: any) {
          console.warn("[booking] TZ fields write failed (non-fatal):", tzErr?.message);
        }
      })();

      // C21.0 — Persist intake responses (JSONB column, not in Drizzle schema yet)
      if (intakeResponses && typeof intakeResponses === "object" && Object.keys(intakeResponses).length > 0) {
        try {
          await pool.query(
            `UPDATE appointments SET intake_responses = $1::jsonb WHERE id = $2`,
            [JSON.stringify(intakeResponses), appointment.id],
          );
        } catch (intakeErr: any) {
          console.warn("[booking] intake_responses write failed (non-fatal):", intakeErr?.message);
        }
      }

      if (revenueEngineResult) {
        // These columns are intentionally raw-SQL-only: they are created by
        // startup migration and are not included in the Drizzle insert schema.
        // The timestamp is initialized exactly once, immediately after the
        // appointment insert; the DB trigger rejects later financial changes.
        try {
          await pool.query(
            `UPDATE appointments SET
               commission_rate             = $1,
               commission_amount           = $2,
               provider_gross_earnings_snapshot = $3,
               provider_net_earnings_snapshot   = $4,
               payment_surcharge_amount    = $5,
               travel_fee_snapshot         = $6,
               platform_revenue_snapshot   = $7,
               re_applied_rules            = $8::jsonb,
               booking_currency            = $9,
               provider_currency           = $10,
               patient_currency            = $11,
               final_total_usd             = $12,
               pricing_engine_version      = $13,
               tax_engine_version          = $14,
               pricing_calculated_at       = $15
             WHERE id = $16`,
            [
              revenueEngineResult.commissionRate,
              revenueEngineResult.commissionAmount.toFixed(2),
              revenueEngineResult.providerGrossEarnings.toFixed(2),
              revenueEngineResult.providerEarnings.toFixed(2),
              revenueEngineResult.paymentSurcharge.toFixed(2),
              revenueEngineResult.engineTravelFee.toFixed(2),
              revenueEngineResult.platformRevenue.toFixed(2),
              JSON.stringify(revenueEngineResult.appliedRules),
              revenueEngineResult.bookingCurrency,
              revenueEngineResult.providerCurrency,
              revenueEngineResult.bookingCurrency,
              revenueEngineResult.finalTotalUsd.toFixed(2),
              revenueEngineResult.pricingEngineVersion,
              revenueEngineResult.taxEngineVersion,
              revenueEngineResult.pricingCalculatedAt,
              appointment.id,
            ],
          );
        } catch (snapshotErr: any) {
          console.error("[booking] required pricing snapshot write failed:", snapshotErr?.message);
          throw snapshotErr;
        }

        // Persist revenue shares to booking_revenue_shares table (fire-and-forget)
        if (revenueEngineResult.revenueShares.length > 0) {
          Promise.all(
            revenueEngineResult.revenueShares.map(share =>
              pool.query(
                `INSERT INTO booking_revenue_shares (appointment_id, participant_type, label, amount, percent)
                 VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
                [appointment.id, share.participantType, share.label, share.amount.toFixed(2), share.percent],
              ),
            ),
          ).catch((e: any) => console.warn("[booking] revenue share persist failed (non-fatal):", e?.message));
        }

        // RX-02: wallet_bonus membership benefit — convert from package currency to USD before crediting patient wallet
        let creditedWalletBonusUsd = 0;
        if (pendingWalletBonus > 0) {
          creditedWalletBonusUsd = pendingWalletBonusCurrency === "USD"
            ? round2(pendingWalletBonus)
            : round2(toUSDSync(pendingWalletBonus, pendingWalletBonusCurrency, _reRates));
          if (creditedWalletBonusUsd > 0) {
            storage.topUpWallet(userId, creditedWalletBonusUsd, {
              description: pendingWalletBonusCurrency === "USD"
                ? "Membership wallet bonus"
                : `Membership wallet bonus (${pendingWalletBonus} ${pendingWalletBonusCurrency})`,
              referenceType: "appointment",
              referenceId: appointment.id,
              idempotencyKey: `appt:${appointment.id}:wallet_bonus`,
            }).catch((e: any) => console.warn("[booking] wallet_bonus credit failed (non-fatal):", e?.message));
          }
        }

        // W1/W2: Log membership benefit usage for audit trail (fire-and-forget)
        if (appliedUserPackageId) {
          const benefitsToLog: Array<{ key: string; value: string; description: string }> = [];
          if (membershipDiscountInput && membershipDiscountInput.serviceDiscountPercent > 0) {
            benefitsToLog.push({ key: "service_discount_percent", value: String(membershipDiscountInput.serviceDiscountPercent), description: `${membershipDiscountInput.serviceDiscountPercent}% service discount applied` });
          }
          if (membershipDiscountInput && membershipDiscountInput.platformFeeDiscount > 0) {
            benefitsToLog.push({ key: "platform_fee_discount", value: String(membershipDiscountInput.platformFeeDiscount), description: `${membershipDiscountInput.platformFeeDiscount}% platform fee discount applied` });
          }
          if (membershipReducedCommission > 0) {
            benefitsToLog.push({ key: "reduced_commission", value: String(membershipReducedCommission), description: `Commission reduced by ${membershipReducedCommission}%` });
          }
          if (pendingWalletBonus > 0 && creditedWalletBonusUsd > 0) {
            benefitsToLog.push({
              key: "wallet_bonus",
              value: creditedWalletBonusUsd.toFixed(2),
              description: pendingWalletBonusCurrency === "USD"
                ? `${creditedWalletBonusUsd.toFixed(2)} USD wallet bonus credited`
                : `${pendingWalletBonus} ${pendingWalletBonusCurrency} (${creditedWalletBonusUsd.toFixed(2)} USD) wallet bonus credited`,
            });
          }
          for (const b of benefitsToLog) {
            storage.recordBenefitUsage({
              userPackageId: appliedUserPackageId,
              appointmentId: appointment.id,
              benefitKey: b.key as any,
              amountUsed: b.value,
              notes: b.description,
            } as any).catch((e: any) => console.warn("[booking] benefit usage log failed (non-fatal):", e?.message));
          }
        }
      }

      // Cold-start / slow-path timing checkpoint: DB round-trips complete
      const _bookingDbMs = Date.now() - _bookingStart;
      if (_bookingDbMs > 3000) {
        // Surface slow bookings so ops can correlate with cold-pool events
        slog("warn", "booking", "POST /api/appointments", `slow booking creation: ${_bookingDbMs}ms`, {
          durationMs: _bookingDbMs,
          metadata: { appointmentId: appointment.id, providerId, patientId: userId },
        });
      }

      // M-08 (Sprint 6): Cancel patient's active waitlist entries for this provider.
      // The patient just booked — they no longer need to wait. Best-effort / fire-and-forget.
      storage.cancelPatientActiveWaitlistEntries(userId, providerId)
        .catch((e: any) => console.warn("[booking] waitlist cleanup failed (non-fatal):", e?.message));

      // H-10: increment promo usedCount AFTER appointment is saved (atomic correctness)
      if (pendingPromoIncrement) {
        storage.updatePromoCode(pendingPromoIncrement.id, { usedCount: pendingPromoIncrement.newCount } as any)
          .catch((e: any) => console.warn("[booking] promo increment failed (non-fatal):", e?.message));
      }

      // ── Multi-session: create child appointments tied to this parent ──
      // Each child shares the same payment (totalAmount=0, paymentMethod
      // "bundled") and follows the parent's status. Children are created
      // BEFORE payment so an idempotent retry sees the full picture, but
      // any conflict on a child causes the whole booking to fail.
      const childAppointments: any[] = [];
      if (additionalSlots.length > 0) {
        try {
          const provTzMulti = await getProviderTimezone(providerId, (provider as any).userId);
          for (const extra of additionalSlots) {
            // Re-validate each extra slot is in the future using the provider's timezone
            const t = localToUTC(extra.date, extra.startTime, provTzMulti);
            if (isNaN(t.getTime()) || t.getTime() < Date.now() - 60_000) {
              throw new Error(`Session date/time is invalid or in the past: ${extra.date} ${extra.startTime}`);
            }
            // Full conflict check (appointments + manual blocks + slot holds)
            // using the same engine as the parent booking.  This closes the
            // TOCTOU window that the old getAppointmentsByProvider array scan
            // left open for concurrent multi-session bookings.
            const extraConflict = await checkConflict({
              providerId,
              practitionerId: (practitionerId as string | null) ?? null,
              date: extra.date,
              startTime: extra.startTime,
              endTime: extra.endTime,
              visitType: (visitType || "clinic") as "clinic" | "home" | "online",
              serviceBufferBefore: resolvedPackage ? resolvedPackage.bufferBefore : Number(svcRecord?.bufferBefore ?? 0),
              serviceBufferAfter: resolvedPackage ? resolvedPackage.bufferAfter : Number(svcRecord?.bufferAfter ?? 0),
              patientLatitude: resolvedPatientLat,
              patientLongitude: resolvedPatientLng,
              excludePatientId: userId,
            });
            if (extraConflict.result.hasConflict) {
              throw new Error(
                `Time slot ${extra.date} ${extra.startTime} is no longer available` +
                (extraConflict.result.message ? `: ${extraConflict.result.message}` : "."),
              );
            }
            const reservedExtra = await storage.reserveTimeSlot(providerId, extra.date, extra.startTime, extra.endTime, visitType);
            const childEndAtUtc = localToUTC(extra.date, extra.endTime || extra.startTime, provTzMulti);
            const childRes = await storage.createAppointmentWithEvent(
              {
                patientId: userId,
                familyMemberId: validatedFamilyMemberId,
                providerId,
                serviceId: effectiveServiceId || null,
                servicePackageId: resolvedPackage?.pkg.id ?? null,
                practitionerId: practitionerId || null,
                timeSlotId: reservedExtra.id,
                date: extra.date,
                startTime: extra.startTime,
                endTime: extra.endTime,
                visitType: visitType || "online",
                status: "pending",
                notes: notes || null,
                patientAddress: patientAddress || null,
                patientLatitude: resolvedPatientLat,
                patientLongitude: resolvedPatientLng,
                contactPerson: (req.body as any).contactPerson || null,
                contactMobile: bookingContactMobile || null,
                totalAmount: "0.00",
                platformFeeAmount: "0.00",
                promoCode: null,
                promoDiscount: "0.00",
                parentAppointmentId: appointment.id,
                countryCode: providerCountry,
                bookingCurrency: _bookingCurrency,
                displayCurrency: _bookingCurrency,
                providerTimezone: provTzMulti,
                startAt: !isNaN(t.getTime()) ? t : undefined,
                endAt: !isNaN(childEndAtUtc.getTime()) ? childEndAtUtc : undefined,
              } as any,
              {
                action: "book" as any,
                actorUserId: userId,
                actorRole: "patient" as any,
                fromStatus: null,
                toStatus: "pending" as any,
                reason: null,
                metadata: JSON.stringify({
                  visitType: visitType || "online",
                  parent: appointment.id,
                  paymentMethod: "bundled",
                }),
              },
            );
            childAppointments.push(childRes.appointment);
          }
        } catch (multiErr: any) {
          // Roll back: cancel the parent + any successful children and
          // release their reserved slots so the patient is not left with a
          // partial booking.
          console.error("Multi-session booking failed, rolling back:", multiErr);
          try {
            for (const c of childAppointments) {
              await storage.transitionAppointment(
                c.id,
                { status: "cancelled" } as any,
                {
                  action: "cancel" as any,
                  actorUserId: null,
                  actorRole: null,
                  reason: multiErr?.message || "Multi-session booking rollback",
                  reasonCode: "multi_session_rollback",
                },
                { allowNoop: true },
              );
            }
            await storage.transitionAppointment(
              appointment.id,
              { status: "cancelled" } as any,
              {
                action: "cancel" as any,
                actorUserId: null,
                actorRole: null,
                reason: multiErr?.message || "Multi-session booking rollback",
                reasonCode: "multi_session_rollback",
              },
              { allowNoop: true },
            );
          } catch (rbErr) {
            console.error("Rollback failed:", rbErr);
          }
          return res.status(409).json({ message: multiErr?.message || "Could not book all the sessions you picked." });
        }
      }

      // Optionally save the address to the patient's profile for next time.
      if (req.body.saveAddressToProfile === true && patientAddress) {
        try {
          await storage.updateUser(userId, {
            address: patientAddress,
            ...(resolvedPatientLat !== null ? { savedLatitude: resolvedPatientLat } : {}),
            ...(resolvedPatientLng !== null ? { savedLongitude: resolvedPatientLng } : {}),
          } as any);
        } catch (saveErr) {
          console.error("Failed to save address to profile:", saveErr);
        }
      }

      console.log("Appointment created:", appointment.id);

      // P-FINAL: Exchange rates were already fetched before the RE call (_reRates).
      // Reuse them here for payment record creation and Stripe checkout.
      const _bookingRates = _reRates;
      const _bookingSrcCurrency = _bookingCurrency;
      const _bookingRateVal = _reRate;
      // P-FINAL Rule 2: fee is in bookingCurrency (e.g., HUF); _feeUSD is its USD
      // equivalent computed by the engine for payment processing (Stripe, wallet).
      const _bookingFeeUSD = _feeUSD;
      // Canonical exchange_rate_used convention: local units per 1 USD (e.g. 365 for HUF, 42000 for IRR).
      const _bookingExchangeRate = parseFloat(_bookingRateVal.toFixed(12));
      const isOfflinePaymentMethod = selectedPaymentMethod === "cash";

      // Create the one canonical payment aggregate. Funding sources are
      // recorded later as allocations, so mixed wallet + Stripe payments are
      // never inferred from a single payment_method field.
      const payment = await createAppointmentPayment({
        appointmentId: appointment.id,
        patientId: userId,
        totalAmountUsd: _bookingFeeUSD,
        initialMethod: selectedPaymentMethod as "card" | "wallet" | "cash" | "bank_transfer",
        countryCode: providerCountry,
        displayCurrency: _bookingSrcCurrency,
        displayAmount: Number(fee),
        exchangeRateUsed: _bookingExchangeRate,
        idempotencyKey: `appointment:${appointment.id}:payment`,
      });

      console.log("Payment record created:", payment.id);

      // ── W5/W9: Gift card partial payment (atomic, wallet-path only) ──────────
      // Only redeem a gift card when paymentMethod === "wallet" so card/cash
      // payers never have their gift card drained while still being charged full price.
      let gcAppliedUSD = 0;
      if (giftCardCode && typeof giftCardCode === "string" && selectedPaymentMethod === "wallet") {
        const gcClient = await pool.connect();
        try {
          await gcClient.query("BEGIN");
          const gcRes = await gcClient.query(
            `SELECT * FROM gift_cards WHERE code = $1 FOR UPDATE`,
            [giftCardCode.toUpperCase().trim()],
          );
          const gc = gcRes.rows[0];
          if (gc && gc.is_active && Number(gc.balance) > 0 && (!gc.expires_at || new Date(gc.expires_at) > new Date())) {
            const gcCurrency = String(gc.currency || "USD").toUpperCase();
            const gcBalanceUsd = gcCurrency === "USD"
              ? Number(gc.balance)
              : toUSDSync(Number(gc.balance), gcCurrency, _bookingRates);
            const gcAmountUSD = round2(Math.min(gcBalanceUsd, Number(_feeUSD || 0)));
            if (gcAmountUSD > 0) {
              const idempKey = `gc:${gc.id}:appt:${appointment.id}`;
              const dupTx = await gcClient.query(
                `SELECT 1 FROM wallet_transactions WHERE idempotency_key = $1 LIMIT 1`,
                [idempKey],
              );
              if (dupTx.rows.length === 0) {
                await gcClient.query(
                  `INSERT INTO wallets (user_id, balance, currency) VALUES ($1, '0.00', 'USD') ON CONFLICT (user_id) DO NOTHING`,
                  [userId],
                );
                const wRes = await gcClient.query(
                  `SELECT id, balance FROM wallets WHERE user_id = $1 FOR UPDATE`,
                  [userId],
                );
                const wRow = wRes.rows[0];
                const nextBal = round2(Number(wRow.balance) + gcAmountUSD).toFixed(2);
                await gcClient.query(
                  `UPDATE wallets SET balance = $1, updated_at = NOW() WHERE id = $2`,
                  [nextBal, wRow.id],
                );
                await gcClient.query(
                  `INSERT INTO wallet_transactions
                     (wallet_id, user_id, type, status, amount, balance_after, currency,
                      description, reference_type, reference_id, idempotency_key)
                   VALUES ($1, $2, 'credit', 'completed', $3, $4, 'USD', $5, 'gift_card', $6, $7)`,
                  [
                    wRow.id, userId, gcAmountUSD.toFixed(2), nextBal,
                    `Gift card applied — ${gc.code}`, gc.id, idempKey,
                  ],
                );
                const deductInGcCurrency = gcCurrency === "USD"
                  ? gcAmountUSD
                  : fromUSDSync(gcAmountUSD, gcCurrency, _bookingRates);
                const frac = currencyFractionDigits(gcCurrency);
                const rawNewBalance = Math.max(0, Number(gc.balance) - deductInGcCurrency);
                const roundedNewBalance = roundBookingAmount(rawNewBalance, gcCurrency);
                const isStillActive = roundedNewBalance > (frac === 0 ? 0 : 0.009);
                await gcClient.query(
                  `UPDATE gift_cards SET balance = $1, is_active = $2, redeemed_by_user_id = COALESCE(redeemed_by_user_id, $3), redeemed_at = COALESCE(redeemed_at, NOW()) WHERE id = $4`,
                  [roundedNewBalance.toFixed(frac), isStillActive, userId, gc.id],
                );
                gcAppliedUSD = gcAmountUSD;
              }
            }
          }
          await gcClient.query("COMMIT");
        } catch (gcErr: any) {
          await gcClient.query("ROLLBACK").catch(() => {});
          console.warn("[booking] gift card apply failed (non-fatal):", gcErr?.message);
        } finally {
          gcClient.release();
        }
      }

      // ── Wallet usage (partial or full) ────────────────────────────────
      // The client can pre-apply any portion of the wallet balance:
      //   • paymentMethod === "wallet"        → full wallet when no amount is
      //     supplied; a supplied local amount enables wallet + card remainder
      //   • walletAmountUsed > 0              → apply that exact amount
      //   • walletAmountUsed >= fee           → effectively full wallet
      //   • walletAmountUsed < fee            → remainder charged via the
      //     selected method (card / bank_transfer → Stripe checkout for the
      //     diff; cash → collected later, payment stays pending).
      // P-FINAL: feeNum = booking-currency amount (HUF/IRR/USD); _bookingFeeUSD = USD equivalent.
      // requestedWallet arrives from the frontend in LOCAL currency (Ft / IRR) and must
      // be converted to USD before being compared against _bookingFeeUSD.
      const feeNum = Number(fee); // booking currency (HUF/IRR/USD) — for display
      const requestedWalletLocal = Number(req.body.walletAmountUsed); // LOCAL currency from frontend
      let walletAppliedUSD = 0;
      // P-FINAL: wallet balance is held in USD; convert booking-currency amounts before debiting.
      if (selectedPaymentMethod === "wallet" && Number.isFinite(requestedWalletLocal) && requestedWalletLocal > 0) {
        // Frontend sends walletAmountUsed in LOCAL currency; convert to USD, add any GC credit, cap at fee.
        const requestedWalletAmount = roundBookingAmount(requestedWalletLocal, _bookingCurrency);
        const requestedWalletUSD = _bookingCurrency === "USD"
          ? requestedWalletAmount
          : round2(requestedWalletAmount / _bookingRateVal);
        walletAppliedUSD = Math.min(round2(requestedWalletUSD + gcAppliedUSD), round2(_bookingFeeUSD));
      } else if (selectedPaymentMethod === "wallet") {
        walletAppliedUSD = _bookingFeeUSD; // full fee in USD
      }
      const walletApplied = walletAppliedUSD; // USD
      const remainderDue = Math.max(0, round2(_bookingFeeUSD - walletAppliedUSD)); // USD
      const remainderDueLocal = remainderDue;

      let walletPaid = false;
      if (walletApplied > 0) {
        try {
          await applyWalletAllocation({
            paymentId: payment.id,
            userId,
            amountUsd: walletAppliedUSD,
            idempotencyKey: `appointment:${appointment.id}:wallet`,
            description: remainderDueLocal === 0
              ? "Appointment payment"
              : `Appointment payment (partial — wallet ${walletAppliedUSD.toFixed(2)} USD of ${_bookingFeeUSD.toFixed(2)} USD total)`,
          });
          if (remainderDue === 0 && !isOfflinePaymentMethod) {
            // Fully paid via wallet. Payment state is already canonical `paid`;
            // appointment lifecycle remains independent.
            const confirmRes = await storage.transitionAppointment(
              appointment.id,
              { status: "confirmed" } as any,
              {
                action: "confirm" as any,
                actorUserId: userId,
                actorRole: "patient" as any,
                fromStatus: appointment.status as any,
                toStatus: "confirmed" as any,
                reason: "Paid in full via wallet",
              },
            );
            if (!confirmRes.ok || !confirmRes.appointment) {
              throw new Error(confirmRes.message || "Unable to confirm wallet-paid appointment");
            }
            appointment = confirmRes.appointment;
            walletPaid = true;
            for (const c of childAppointments) {
              await storage.transitionAppointment(
                c.id,
                { status: "confirmed" } as any,
                {
                  action: "confirm" as any,
                  actorUserId: userId,
                  actorRole: "patient" as any,
                  fromStatus: c.status as any,
                  toStatus: "confirmed" as any,
                  reason: "Paid in full via wallet",
                },
                { allowNoop: true },
              ).catch(() => {});
            }
          }
          // Else: partial — payment row stays pending; remainder handled below.
        } catch (walletErr: any) {
          // Roll back: cancel appointment, free slot, mark payment failed so
          // the patient can retry with a different payment combination.
          try {
            await storage.transitionAppointment(
              appointment.id,
              { status: "cancelled" } as any,
              {
                action: "cancel" as any,
                actorUserId: null,
                actorRole: null,
                fromStatus: appointment.status as any,
                toStatus: "cancelled" as any,
                reason: walletErr?.message || "Wallet payment failed during booking",
                reasonCode: "wallet_payment_failed",
              },
            );
            if (reservedSlotId) await storage.updateTimeSlot(reservedSlotId, { isBooked: false });
            for (const c of childAppointments) {
              await storage.transitionAppointment(
                c.id,
                { status: "cancelled" } as any,
                {
                  action: "cancel" as any,
                  actorUserId: null,
                  actorRole: null,
                  fromStatus: c.status as any,
                  toStatus: "cancelled" as any,
                  reason: walletErr?.message || "Wallet payment failed during booking",
                  reasonCode: "wallet_payment_failed",
                },
                { allowNoop: true },
              ).catch(() => {});
              if (c.timeSlotId) await storage.updateTimeSlot(c.timeSlotId, { isBooked: false }).catch(() => {});
            }
            await transitionPayment(payment.id, "failed", {
              idempotencyKey: `appointment:${appointment.id}:wallet-failed`,
              metadata: { source: "wallet", error: walletErr?.message },
            }).catch(() => {});
          } catch {}
          logSystemEvent(
            "payment_failure",
            "error",
            "POST /api/appointments",
            `Wallet payment failed during booking: ${walletErr?.message || "unknown error"}`,
            { appointmentId: appointment?.id, patientId: req.user?.id, error: walletErr?.message },
            req.user?.countryCode ?? null,
          ).catch(() => {});
          const msg = walletErr?.message || "Wallet payment failed";
          return res.status(msg.toLowerCase().includes("insufficient") ? 402 : 400).json({ message: msg });
        }
      }

      // If paying by card or Net Banking (bank_transfer) AND Stripe is configured,
      // create a platform-collected Checkout Session for the remaining amount.
      let checkoutUrl: string | null = null;
      const isNetBanking = selectedPaymentMethod === "bank_transfer";
      const wantsOnlineCheckout =
        selectedPaymentMethod === "card" ||
        isNetBanking ||
        (selectedPaymentMethod === "wallet" && walletApplied > 0 && remainderDue > 0);
      if (!walletPaid && remainderDue > 0 && wantsOnlineCheckout && !isStripeConfigured()) {
        if (reservedSlotId) {
          await storage.updateTimeSlot(reservedSlotId, { isBooked: false }).catch(() => {});
        }
        await storage.transitionAppointment(
          appointment.id,
          { status: "cancelled" } as any,
          {
            action: "cancel" as any,
            actorUserId: null,
            actorRole: null,
            reason: "Stripe is not configured",
            reasonCode: "stripe_unavailable",
          },
          { allowNoop: true },
        ).catch(() => {});
        for (const c of childAppointments) {
          if (c.timeSlotId) await storage.updateTimeSlot(c.timeSlotId, { isBooked: false }).catch(() => {});
          await storage.transitionAppointment(
            c.id,
            { status: "cancelled" } as any,
            {
              action: "cancel" as any,
              actorUserId: null,
              actorRole: null,
              reason: "Stripe is not configured",
              reasonCode: "stripe_unavailable",
            },
            { allowNoop: true },
          ).catch(() => {});
        }
        await transitionPayment(payment.id, "failed", {
          idempotencyKey: `appointment:${appointment.id}:stripe-unavailable`,
          metadata: { source: "stripe", error: "Stripe is not configured" },
        }).catch(() => {});
        return res.status(503).json({
          message: isNetBanking
            ? "Net Banking payments are temporarily unavailable. Please choose another payment method."
            : "Card payments are temporarily unavailable. Please choose another payment method.",
        });
      }
      if (!walletPaid && remainderDue > 0 && wantsOnlineCheckout && isStripeConfigured()) {
        try {
          const origin = getAppUrl(req);
          const providerWithUser = await storage.getProviderWithUser(providerId);
          const providerName = providerWithUser
            ? `${providerWithUser.user.firstName} ${providerWithUser.user.lastName}`
            : "Provider";
          // remainderDue is already in USD (revenue engine output) — no conversion needed.
          const _amountUSD = remainderDue;
           const paymentAttempt = await createPaymentAttempt({
             paymentId: payment.id,
             source: "stripe",
             amountUsd: _amountUSD,
             idempotencyKey: `appointment:${appointment.id}:stripe-attempt`,
           });
          const session = await createCheckoutSession({
            appointmentId: appointment.id,
            amount: _amountUSD,
            currency: "usd",
            paymentFlow: isNetBanking ? "bank_transfer" : "card",
            description: walletApplied > 0
              ? `Appointment with ${providerName} on ${date} at ${startTime} (wallet credit ${walletApplied.toFixed(2)} USD applied)`
              : `Appointment with ${providerName} on ${date} at ${startTime}`,
            customerEmail: user.email,
             successUrl: `${origin}/booking/confirmation/${appointment.id}?stripe=success&session_id={CHECKOUT_SESSION_ID}`,
            cancelUrl: `${origin}/booking?stripe=cancelled&appointment=${appointment.id}`,
            metadata: {
              appointmentId: appointment.id,
               paymentId: payment.id,
               paymentAttemptId: paymentAttempt.id,
              patientId: userId,
              providerId,
              paymentMethod: selectedPaymentMethod,
              walletApplied: walletApplied.toFixed(2),
            },
          });
          checkoutUrl = session.url;
           await attachStripeAttempt(paymentAttempt.id, session.sessionId);
          console.log("Stripe checkout session created:", session.sessionId);
        } catch (stripeErr) {
          console.error("Stripe checkout creation failed:", stripeErr);
          await pool.query(
            `UPDATE payment_attempts
                SET status = 'failed',
                    failure_code = 'checkout_creation_failed',
                    failure_message = $1,
                    updated_at = NOW()
              WHERE payment_id = $2 AND status = 'processing'`,
            [stripeErr instanceof Error ? stripeErr.message : "Stripe checkout creation failed", payment.id],
          ).catch((attemptErr: any) =>
            console.warn("[stripe-fail] payment attempt cleanup failed:", attemptErr?.message),
          );

          const currentPayment = await storage.getPayment(payment.id).catch(() => undefined);
          if (currentPayment?.status === "partially_paid") {
            await refundAppointmentPayment({
              paymentId: payment.id,
              reason: "Stripe checkout session creation failed",
              idempotencyKey: `appointment:${appointment.id}:stripe-checkout-failed:wallet-refund`,
            }).catch((refundErr: any) =>
              console.error("[stripe-fail] wallet allocation refund failed:", refundErr?.message),
            );
          } else if (currentPayment && ["pending", "processing"].includes(currentPayment.status)) {
            await transitionPayment(payment.id, "failed", {
              idempotencyKey: `appointment:${appointment.id}:stripe-checkout-failed`,
              metadata: { source: "stripe", error: stripeErr instanceof Error ? stripeErr.message : String(stripeErr) },
            }).catch((paymentErr: any) =>
              console.warn("[stripe-fail] payment aggregate cleanup failed:", paymentErr?.message),
            );
          }

          // Free the reserved slot immediately so other patients aren't blocked
          // waiting for the hourly cron to clean up.
          if (reservedSlotId) {
            await storage.updateTimeSlot(reservedSlotId, { isBooked: false }).catch((slotErr: any) =>
              console.warn("[stripe-fail] slot free failed:", slotErr?.message),
            );
          }
          await storage.transitionAppointment(
            appointment.id,
            { status: "cancelled" } as any,
            {
              action: "cancel" as any,
              actorUserId: null,
              actorRole: null,
              reason: "Stripe checkout session creation failed",
              reasonCode: "stripe_checkout_failed",
            },
            { allowNoop: true },
          ).catch(() => {});
          for (const c of childAppointments) {
            if (c.timeSlotId) {
              await storage.updateTimeSlot(c.timeSlotId, { isBooked: false }).catch(() => {});
            }
            await storage.transitionAppointment(
              c.id,
              { status: "cancelled" } as any,
              {
                action: "cancel" as any,
                actorUserId: null,
                actorRole: null,
                reason: "Stripe checkout session creation failed",
                reasonCode: "stripe_checkout_failed",
              },
              { allowNoop: true },
            ).catch(() => {});
          }
          return res.status(502).json({
            message: "Payment session could not be created. Your slot has been released — please try booking again.",
          });
        }
      }

      // Cash payments are collected offline by the provider. Leave the payment
      // row as pending so the provider can use "Mark payment received";
      // wallet, card, and Net Banking (bank_transfer) are collected online by
      // the platform and confirmed automatically through their online hooks.

      // Auto-create a chat conversation between patient and provider so they can message immediately
      try {
        const pwu = await storage.getProviderWithUser(providerId);
        if (pwu?.userId && pwu.userId !== userId) {
          await storage.getOrCreateRealtimeConversation(userId, pwu.userId);
        }
      } catch (chatErr) {
        console.error("[chat] auto-create conversation failed:", chatErr);
      }

      // Multi-channel dispatch (email/SMS/WhatsApp/push) for both parties
      try {
        const providerWithUser = await storage.getProviderWithUser(providerId);
        const service = serviceId ? await storage.getService(serviceId) : null;
        const provName = providerWithUser ? `${providerWithUser.user.firstName} ${providerWithUser.user.lastName}` : "your provider";
        // The confirmation page renders appointment.totalAmount in the booking currency.
        // Use that exact stored value for the patient email notification too; converting
        // the USD accounting snapshot can introduce rounding/currency mismatches.
        const _bookingDisplayTotal = Number(appointment.totalAmount ?? fee);
        const _fmtPatientNotifAmt = _bookingDisplayTotal > 0
          ? formatLocal(_bookingDisplayTotal, _bookingSrcCurrency)
          : undefined;
        notify.appointmentBooked(userId, {
          providerName: provName,
          date, time: startTime, service: service?.name,
          appointmentId: appointment.id,
          formattedAmount: _fmtPatientNotifAmt,
          sendEmail: false,
        }).catch(err => console.error("[notify] appointmentBooked patient", err));
        // Provider notifications must never contain the patient's price
        // breakdown. If financial context is useful, use only the immutable
        // provider settlement snapshot produced by the revenue engine.
        const _provNotifCurr = providerWithUser?.user?.preferredCurrency || _bookingSrcCurrency;
        const _fmtProviderAmount = (amountInBookingCurrency: number) => {
          if (_provNotifCurr === _bookingSrcCurrency) {
            return formatLocal(amountInBookingCurrency, _bookingSrcCurrency);
          }
          const usd = _bookingSrcCurrency === "USD"
            ? amountInBookingCurrency
            : amountInBookingCurrency / _bookingRateVal;
          return formatSync(usd, _provNotifCurr, _bookingRates);
        };
        if (providerWithUser?.userId) {
          dispatchNotification({
            userId: providerWithUser.userId,
            eventKey: "appointment.booked",
            dedupKey: `notif:appt:${appointment.id}:booked:${providerWithUser.userId}`,
            dedupTtlDays: 30,
            title: "New booking received",
            body: `${user.firstName} ${user.lastName} booked ${date} at ${startTime}.`,
            email: {
              subject: "",
              headingKey: "provider.appt.booked.heading",
              introKey: "provider.appt.booked.intro",
              details: [
                { label: "Date", value: date },
                { label: "Time", value: `${startTime} - ${endTime}` },
                ...(childAppointments.length > 0
                  ? childAppointments.map((c: any, idx: number) => ({
                      label: `Session ${idx + 2}`,
                      value: `${c.date} · ${c.startTime} - ${c.endTime}`,
                    }))
                  : []),
                ...(service ? [{ label: "Service", value: service.name }] : []),
                { label: "Visit Type", value: visitType === "home" ? "Home Visit" : visitType === "clinic" ? "Clinic Visit" : "Online Consultation" },
                { label: "Member Name", value: `${user.firstName} ${user.lastName}` },
                ...(contactMobile ? [{ label: "Member Phone", value: contactMobile }] : (user.mobileNumber || user.phone) ? [{ label: "Member Phone", value: (user.mobileNumber || user.phone)! }] : []),
                ...(visitType === "home"
                  ? [{ label: "Member Address", value: patientAddress || user.address || "Member will provide address" }]
                  : visitType === "clinic"
                  ? [{ label: "Clinic Address", value: provider.primaryServiceLocation || provider.city || "Clinic" }]
                  : [{ label: "Address", value: "Online (link will be shared)" }]),
                { label: "Payment Method", value: selectedPaymentMethod.replace("_", " ") },
                { label: "Payment Status", value: String(appointment.paymentStatus || "pending") },
                ...(revenueEngineResult
                  ? [
                      { label: "Provider Gross Earnings", value: _fmtProviderAmount(revenueEngineResult.providerGrossEarnings) },
                      ...(revenueEngineResult.commissionAmount > 0
                        ? [{ label: "Provider-side Commission", value: `-${_fmtProviderAmount(revenueEngineResult.commissionAmount)}` }]
                        : []),
                      { label: "Provider Net Earnings", value: _fmtProviderAmount(revenueEngineResult.providerEarnings) },
                    ]
                  : []),
              ],
            },
            data: {
              appointmentId: appointment.id,
              memberName: `${user.firstName} ${user.lastName}`,
              date,
              time: startTime,
            },
            push: { url: `/provider/appointments/${appointment.id}` },
          }).catch(err => console.error("[notify] appointmentBooked provider", err));
        }
      } catch (e) {
        console.error("[notify] booking dispatch failed:", e);
      }

      // The patient booking email is sent by this single path. The dispatcher
      // still handles the other channels, but does not send a second email.
      try {
        const providerWithUser = await storage.getProviderWithUser(providerId);
        const service = serviceId ? await storage.getService(serviceId) : null;
        const ics = icsAttachment(`appointment-${appointment.id}.ics`, {
          uid: appointment.id,
          title: `GoldenLife appointment with ${providerWithUser?.user.firstName} ${providerWithUser?.user.lastName}`,
          description: `${service ? service.name + " — " : ""}${visitType === "home" ? "Home visit" : "Online consultation"}`,
          location: visitType === "home" ? (patientAddress || "Member address") : "Online",
          date,
          startTime,
          endTime,
          organizerName: "GoldenLife",
          organizerEmail: "no-reply@goldenlife.health",
        });
        const providerAddressLine = provider.primaryServiceLocation || provider.city || "";
        const patientAddressLine = patientAddress || user.address || "";
        const emailPricingLines = Array.isArray((appointment as any).pricingBreakdown?.lines)
          ? (appointment as any).pricingBreakdown.lines.filter((line: any) => line?.label?.trim())
          : [
              ...(platformFee > 0 ? [{ label: "Platform fee", amount: platformFee }] : []),
              ...(promoDiscount > 0 ? [{ label: "Promo discount", amount: -promoDiscount }] : []),
              ...(revenueEngineResult?.taxBreakdown?.serviceTax
                ? [{ label: "Service tax", amount: revenueEngineResult.taxBreakdown.serviceTax }]
                : []),
              ...(revenueEngineResult?.taxBreakdown?.platformTax
                ? [{ label: "Platform tax", amount: revenueEngineResult.taxBreakdown.platformTax }]
                : []),
            ];
        const fmtEmailAmt = (amountInBookingCurrency: number) =>
          formatLocal(amountInBookingCurrency, _bookingSrcCurrency);
        const providerName = `${providerWithUser?.user.firstName ?? ""} ${providerWithUser?.user.lastName ?? ""}`.trim();
        const visitTypeKey = visitType === "home"
          ? "label.home_visit"
          : visitType === "clinic"
            ? "label.clinic_visit"
            : "label.online_consultation";
        await sendAppointmentEmail({
          to: user.email,
          subject: "",
          heading: "",
          intro: "",
          subjectKey: "appt.confirm.subject",
          headingKey: "appt.confirm.heading",
          introKey: "appt.confirm.intro",
          variables: { providerName, date, time: startTime },
          details: [
            ...(appointment.appointmentNumber
              ? [{ label: "Reference #", labelKey: "label.reference", value: appointment.appointmentNumber }]
              : []),
            { label: "Date", labelKey: "label.date", value: date },
            { label: "Time", labelKey: "label.time", value: `${startTime} - ${endTime}` },
            ...(childAppointments.length > 0
              ? childAppointments.map((c: any, idx: number) => ({
                  label: `Session ${idx + 2}`,
                  value: `${c.date} · ${c.startTime} - ${c.endTime}`,
                }))
              : []),
            ...(service ? [{ label: "Service", labelKey: "label.service", value: service.name }] : []),
            { label: "Visit Type", labelKey: "label.visit_type", value: visitType },
            ...(visitType === "home" && patientAddressLine
              ? [{ label: "Visit Address", labelKey: "label.visit_address", value: patientAddressLine }]
              : []),
            ...(visitType === "clinic" && providerAddressLine
              ? [{ label: "Clinic Address", labelKey: "label.clinic_address", value: providerAddressLine }]
              : []),
            ...emailPricingLines.map((line: any) => ({
              label: line.label,
              value: `${Number(line.amount ?? 0) < 0 ? "-" : ""}${fmtEmailAmt(Math.abs(Number(line.amount ?? 0)))}`,
            })),
            {
              label: "Total amount",
              labelKey: "label.total_amount",
              value: fmtEmailAmt(Number(appointment.totalAmount ?? fee)),
            },
          ],
          notes: [
            t("email.calendar_invite", normalizeLang(user.languagePreference)),
            t("email.dashboard", normalizeLang(user.languagePreference)),
          ],
          attachments: [ics as any],
        });
      } catch (emailError) {
        console.error("Failed to send booking confirmation email:", emailError);
      }

      // Sprint C19.0 — Immutable consent audit footprint.
      // Both consent checkboxes are enforced by the frontend canAdvance() gate, so reaching
      // this point implies the user actively agreed. Capture IP + User-Agent as the
      // cryptographic binding evidence. Fire-and-forget; never blocks the booking response.
      if (appointment?.id && userId) {
        const consentIp =
          (req.headers["x-forwarded-for"] as string | undefined)?.split(",")[0]?.trim() ??
          req.ip ??
          "unknown";
        const consentUa = (req.headers["user-agent"] as string | undefined) ?? "unknown";
        pool.query(
          `INSERT INTO appointment_consents
             (appointment_id, user_id, consent_type, ip_address, user_agent, signed_at)
           VALUES ($1, $2, $3, $4, $5, NOW())`,
          [appointment.id, userId, "booking_terms_and_data_consent", consentIp, consentUa],
        ).catch((e: any) =>
          console.warn("[consent] audit log failed (non-fatal):", e?.message),
        );
      }

      const responseBody = {
        ...appointment,
        childAppointments,
        totalSessions: 1 + childAppointments.length,
        checkoutUrl,
      };
      if (idemCacheKey && userId) {
        storage.setIdempotencyKey(idemCacheKey, "appointment", userId, 201, responseBody, Date.now() + APPT_IDEMPOTENCY_TTL_MS)
          .catch((e) => console.warn("[idem] failed to persist idempotency key:", e?.message));
      }
      res.status(201).json(responseBody);
    } catch (error: any) {
      console.error("Create appointment error:", error);
      if (error?.code === "TAX_CONFIGURATION_MISSING") {
        return res.status(422).json({
          code: error.code,
          message: error.message,
          missingDomains: error.missingDomains,
        });
      }
      res.status(500).json({ message: "Failed to create appointment" });
    }
  });

  // Stripe may redirect the patient before the webhook has arrived. Verify the
  // checkout session directly and reconcile the canonical payment aggregate.
  // This is idempotent with the webhook path through completeStripeAttempt().
  app.post("/api/appointments/:id/stripe-confirm", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const appointment = await storage.getAppointment(req.params.id);
      if (!appointment) return res.status(404).json({ message: "Appointment not found" });

      const role = req.user?.role;
      const ownsAppointment =
        (role === "patient" && appointment.patientId === req.user!.id) ||
        isAdminRole(role);
      if (!ownsAppointment) {
        if (role === "provider") {
          const provider = await storage.getProviderByUserId(req.user!.id);
          if (!provider || provider.id !== appointment.providerId) {
            return res.status(404).json({ message: "Appointment not found" });
          }
        } else {
          return res.status(404).json({ message: "Appointment not found" });
        }
      }

      const sessionId = String(req.body?.sessionId || "").trim();
      if (!sessionId) return res.status(400).json({ message: "Stripe session ID is required" });

      const stripe = getStripe();
      if (!stripe) return res.status(503).json({ message: "Stripe is not configured" });

      const session = await stripe.checkout.sessions.retrieve(sessionId);
      if (session.metadata?.appointmentId !== appointment.id) {
        return res.status(403).json({ message: "Stripe session does not belong to this appointment" });
      }
      if (session.status !== "complete" || session.payment_status !== "paid") {
        return res.status(409).json({ message: "Stripe payment has not completed" });
      }

      const paymentIntentId =
        typeof session.payment_intent === "string"
          ? session.payment_intent
          : session.payment_intent?.id;
      const payment = await completeStripeAttempt({
        providerSessionId: session.id,
        providerPaymentId: paymentIntentId || null,
        idempotencyKey: `stripe:success:${session.id}`,
      });
      const transition = await storage.transitionAppointment(
        appointment.id,
        { status: "confirmed" } as any,
        {
          action: "confirm" as any,
          actorUserId: null,
          actorRole: null,
          reason: `Stripe payment ${payment.status}`,
          reasonCode: "stripe_payment_completed",
        },
        { allowNoop: true },
      );
      if (!transition.ok) {
        return res.status(409).json({ message: transition.message || "Unable to confirm appointment" });
      }
      try {
        const childRows = await pool.query(
          `SELECT id, status FROM appointments WHERE parent_appointment_id = $1 AND status = 'pending'`,
          [appointment.id],
        );
        for (const child of childRows.rows) {
          await storage.transitionAppointment(
            child.id,
            { status: "confirmed" } as any,
            {
              action: "confirm" as any,
              actorUserId: null,
              actorRole: null,
              fromStatus: child.status as any,
              toStatus: "confirmed" as any,
              reason: `Stripe payment ${payment.status}`,
              reasonCode: "stripe_payment_completed",
            },
            { allowNoop: true },
          ).catch(() => {});
        }
      } catch {}

      return res.json({ payment, appointment: transition.appointment });
    } catch (error: any) {
      console.error("[POST /api/appointments/:id/stripe-confirm] error:", error);
      return res.status(500).json({ message: "Unable to confirm Stripe payment" });
    }
  });

  app.patch("/api/appointments/:id/status", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const { status } = req.body as { status: string };
      const lifecycleStatuses = [
        "pending", "approved", "confirmed", "in_progress", "completed", "rejected",
      ];
      const actionOnlyStatuses = [
        "cancelled", "cancelled_by_patient", "cancelled_by_provider",
        "no_show", "rescheduled", "reschedule_requested", "reschedule_proposed",
        "expired",
      ];
      if (actionOnlyStatuses.includes(status)) {
        return res.status(400).json({
          message: `Status '${status}' must be set through POST /api/appointments/:id/action.`,
        });
      }
      if (!lifecycleStatuses.includes(status)) {
        return res.status(400).json({ message: "Invalid status" });
      }

      const existing = await storage.getAppointment(req.params.id);
      if (!existing) {
        return res.status(404).json({ message: "Appointment not found" });
      }

       // Enforce state-machine: cannot move out of a terminal state, and the
       // requested transition must be a legal one. Admin may force lifecycle
       // transitions, but payment invariants still apply below.
      if (!isAdminRole(req.user?.role)) {
        if (isTerminalStatus(existing.status)) {
          return res.status(409).json({
            message: `Appointment is already ${existing.status} and cannot be changed.`,
          });
        }
        if (!canTransition(existing.status, status)) {
          return res.status(409).json({
            message: `Cannot move appointment from ${existing.status} to ${status}.`,
            allowed: nextStatusesFor(existing.status),
          });
        }

        // Chronological guard: cannot mark an appointment completed before its scheduled start time.
        // Prefer the authoritative UTC start_at column; fall back to text parse (legacy rows).
        if (status === "completed") {
          const startAtCol = (existing as any).startAt;
          const apptStartMs = startAtCol
            ? new Date(startAtCol).getTime()
            : new Date(`${existing.date}T${existing.startTime}:00`).getTime();
          if (Date.now() < apptStartMs) {
            return res.status(409).json({
              message: "Appointment cannot be marked complete before its scheduled start time.",
            });
          }
        }
      }

      // Authorisation: admin OR the provider who owns the appointment OR the patient (cancel-only)
      if (!isAdminRole(req.user?.role)) {
        if (req.user?.role === "provider") {
          const provider = await storage.getProviderByUserId(req.user!.id);
          if (!provider || provider.id !== existing.providerId) {
            return res.status(403).json({ message: "Access denied" });
          }
        } else if (req.user?.role === "patient") {
          // Patients cannot change appointment status directly. All patient-initiated
          // transitions (cancel, reschedule) must go through POST /api/appointments/:id/action.
          return res.status(403).json({
            message: "Members cannot change appointment status directly. Use POST /api/appointments/:id/action.",
          });
        } else {
          return res.status(403).json({ message: "Access denied" });
        }
      }

      // Block completion until the canonical payment aggregate is paid. Payment
      // confirmation never happens implicitly from appointment completion.
      if (status === "completed") {
        const paymentLookupId = (existing as any).parentAppointmentId || req.params.id;
        const existingPayment = await storage.getPaymentByAppointment(paymentLookupId);
        if (!existingPayment) {
          return res.status(400).json({
             message: "Payment must be marked as paid before this appointment can be closed.",
          });
        }
         if (existingPayment.status !== "paid") {
           return res.status(400).json({
             message: "Payment must be marked as paid before this appointment can be closed.",
           });
        }
      }

      // ── Sign-off code validation (provider completing a session) ────────────
      // Providers must supply the patient's 4-digit sign-off code to mark an
      // appointment completed. Admins bypass this requirement.
      if (status === "completed" && req.user?.role === "provider") {
        const submittedCode = String(req.body?.signOffCode || "").trim();
        if (!submittedCode) {
          return res.status(400).json({ message: "Sign-off code is required to complete this session." });
        }
        // Fetch the stored code — use raw SQL to avoid Drizzle schema lag
        const codeRow = await pool.query(
          `SELECT sign_off_code FROM appointments WHERE id = $1 LIMIT 1`,
          [req.params.id],
        );
        const storedCode = codeRow.rows[0]?.sign_off_code ?? null;
        if (!storedCode) {
          return res.status(409).json({
            message: "This session has no active sign-off code. Please ask the member to refresh their appointment page to generate one.",
          });
        }
        if (submittedCode !== String(storedCode)) {
          return res.status(422).json({ message: "Incorrect sign-off code. Please ask the member to check their appointment page." });
        }
      }

      // Map lifecycle status → audit-log action verb
      const statusToAction: Record<string, string> = {
        approved: "approve",
        confirmed: "confirm",
        in_progress: "start",
        completed: "complete",
        rejected: "reject",
      };
      const actionVerb = statusToAction[status] || "confirm";
       const updateRes = await storage.transitionAppointment(
        req.params.id,
        { status: status as any },
        {
          action: actionVerb as any,
          actorUserId: req.user?.id ?? null,
          actorRole: (req.user?.role ?? null) as any,
          fromStatus: existing.status as any,
          toStatus: status as any,
          reason: typeof req.body?.reason === "string" ? req.body.reason : null,
        },
         { allowAdminOverride: isAdminRole(req.user?.role) },
      );
       if (!updateRes.ok || !updateRes.appointment) {
         return res.status(updateRes.status).json({
           message: updateRes.message || "Failed to update appointment",
           ...(updateRes.allowed ? { allowed: updateRes.allowed } : {}),
         });
      }
       const appointment = updateRes.appointment;
      if (!(existing as any).parentAppointmentId && ["approved", "confirmed", "rejected"].includes(status)) {
        try {
          const childRows = await pool.query(
            `SELECT id, status, time_slot_id FROM appointments WHERE parent_appointment_id = $1 AND status = 'pending'`,
            [existing.id],
          );
          for (const child of childRows.rows) {
            await storage.transitionAppointment(
              child.id,
              { status: status as any },
              {
                action: actionVerb as any,
                actorUserId: req.user?.id ?? null,
                actorRole: (req.user?.role ?? null) as any,
                fromStatus: child.status as any,
                toStatus: status as any,
                reason: typeof req.body?.reason === "string" ? req.body.reason : null,
              },
              { allowAdminOverride: isAdminRole(req.user?.role), allowNoop: true },
            ).catch(() => {});
            if (status === "rejected" && child.time_slot_id) {
              await storage.updateTimeSlot(child.time_slot_id, { isBooked: false }).catch(() => {});
            }
          }
        } catch {}
      }

      // ── Sign-off code generation (session starting) ──────────────────────────
      // Generate a random 4-digit code when the session moves to in_progress.
      // Store it on the appointment and send it to the patient immediately so
      // they have it ready to share with the provider at the end of the session.
      let generatedSignOffCode: string | null = null;
      if (status === "in_progress") {
        try {
          generatedSignOffCode = String(randomInt(1000, 10000));
          await pool.query(
            `UPDATE appointments SET sign_off_code = $1 WHERE id = $2`,
            [generatedSignOffCode, req.params.id],
          );
          // Notify the patient with the code — they must share it with the provider
          // at the end of the visit to confirm the session actually happened.
          const apptRef = appointment.appointmentNumber ? ` (${appointment.appointmentNumber})` : "";
          await storage.createUserNotification({
            userId: appointment.patientId,
            type: "appointment",
            title: `Your session sign-off code${apptRef}`,
            message: `Your appointment is now in progress. Your sign-off code is: ${generatedSignOffCode}. You will need to share this with your provider at the end of the session to formally confirm it was completed.`,
             data: JSON.stringify({
               _eventKey: "appointment.in_progress_code",
               appointmentRef: appointment.appointmentNumber ?? null,
               signOffCode: generatedSignOffCode,
             }),
            isRead: false,
          } as any);
          // Also send the sign-off code via SMS when Twilio SMS is configured.
          void sendSignOffCodeSms({
            patientId: appointment.patientId,
            appointmentNumber: appointment.appointmentNumber ?? null,
            countryCode: (appointment as any).countryCode ?? null,
            signOffCode: generatedSignOffCode,
          });
          console.log(`[appt] sign-off code generated for appointment ${req.params.id}`);
        } catch (codeErr) {
          console.error("[appt] sign-off code generation failed (non-fatal):", codeErr);
        }
      }

      // Free the reserved time slot whenever the appointment enters a terminal
      // state that no longer holds the slot (cancellations / rejection / expiry / no-show).
      const slotReleaseStatuses = new Set([
        "cancelled", "cancelled_by_patient", "cancelled_by_provider",
        "rejected", "expired", "no_show",
      ]);
      if (slotReleaseStatuses.has(status)) {
        try {
          if (appointment.timeSlotId) {
            await storage.updateTimeSlot(appointment.timeSlotId, { isBooked: false });
          } else if (appointment.providerId && appointment.date && appointment.startTime) {
            await pool.query(
              `UPDATE time_slots SET is_booked = false, version = version + 1
               WHERE provider_id = $1 AND date::date = $2::date AND start_time = $3 AND is_booked = true`,
              [appointment.providerId, appointment.date, appointment.startTime],
            );
          }
        } catch (e) {
          console.error("Failed to free time slot on terminal status:", e);
        }
      }

      // Auto-lock the linked care chat conversation on terminal appointment status
      if (isTerminalStatus(status)) {
        try {
          const linked = await storage.getConversationForAppointment(req.params.id);
          if (linked) {
             // A completed appointment is no longer an active care channel.
             // Lock immediately; cancellation/support states retain a brief
             // window for practical follow-up.
             const lockAt = status === "completed"
               ? new Date()
               : new Date(Date.now() + 2 * 60 * 60 * 1000);
             await storage.lockConversation(linked.id, lockAt);
          }
        } catch (lockErr) {
          console.warn("[appt] conversation auto-lock (non-fatal):", lockErr);
        }
      }

      // Auto-generate split invoices when an appointment is completed (provider/admin path).
      // Record provider earning FIRST so the B2B commission invoice reads the exact platform_fee.
      let invoiceResult: { created: boolean; invoiceNumber?: string } | undefined;
      if (status === "completed") {
        // Record provider earning (idempotent — unique on appointmentId)
        try {
          await storage.recordProviderEarning(req.params.id);
        } catch (earnErr) {
          console.error("[routes] earnings record failed:", earnErr);
          logSystemEvent("failed_job", "error", "provider-earnings",
            `Provider earnings record failed for appointment ${req.params.id}`,
            { appointmentId: req.params.id, error: (earnErr as Error).message },
          ).catch(() => {});
        }
        try {
          invoiceResult = await createInvoiceForAppointment(req.params.id);
        } catch (invErr) {
          console.error("[routes] auto invoice generation failed:", invErr);
          logSystemEvent("failed_job", "error", "invoice-generation",
            `Invoice generation failed for appointment ${req.params.id}`,
            { appointmentId: req.params.id, error: (invErr as Error).message, status: "completed" },
          ).catch(() => {});
        }
        // Qualify referral (idempotent — guarded by status='pending' in storage).
        // Credits both wallets when this is the patient's first completed
        // appointment AND they signed up via someone's referral code.
        try {
          await maybeQualifyReferralForAppointment(appointment);
        } catch (refErr) {
          console.error("[routes] referral qualification failed:", refErr);
        }
      }

      // Create notification for patient about status change
      try {
        const patientId = appointment.patientId;
        const apptRef = appointment.appointmentNumber ? ` (${appointment.appointmentNumber})` : "";
        const statusMessages: Record<string, string> = {
          confirmed: `Great news! Your appointment${apptRef} has been approved and confirmed by the provider.`,
          approved: `Your appointment${apptRef} has been approved and is awaiting final confirmation.`,
          rejected: `Your appointment request${apptRef} has been declined by the provider. You may rebook with another provider.`,
          cancelled: `Your appointment${apptRef} has been cancelled.`,
          cancelled_by_provider: `Your appointment${apptRef} has been cancelled by the provider.`,
          cancelled_by_patient: `Your appointment${apptRef} has been cancelled.`,
          completed: invoiceResult?.created
            ? `Your appointment${apptRef} has been completed. Invoice ${invoiceResult.invoiceNumber} is now available in your dashboard.`
            : `Your appointment${apptRef} has been marked as completed. Please leave a review!`,
          rescheduled: `Your appointment${apptRef} has been rescheduled.`,
          reschedule_requested: `A reschedule has been requested for appointment${apptRef}.`,
          reschedule_proposed: `A new time has been proposed for appointment${apptRef}.`,
          no_show: `Appointment${apptRef} was marked as a no-show.`,
          in_progress: `Your appointment${apptRef} is now in progress.`,
        };

        // "confirmed" is dispatched below via notify.appointmentConfirmed (which
        // creates the single in-app row plus email/SMS/push).
        // "in_progress" already sends the session sign-off code notification above
        // containing the in-progress status — skip creating a second duplicate row.
        const alreadySentInApp =
          status === "confirmed" || (status === "in_progress" && Boolean(generatedSignOffCode));

        if (!alreadySentInApp && statusMessages[status]) {
          await storage.createUserNotification({
            userId: patientId,
            type: "appointment",
            title: `Appointment ${status.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())}`,
            message: statusMessages[status],
             data: JSON.stringify({
               _eventKey: `appointment.${status}`,
               appointmentId: appointment.id,
               appointmentRef: appointment.appointmentNumber ?? null,
               date: appointment.date,
               time: appointment.startTime,
               ...(invoiceResult?.invoiceNumber ? { invoiceNumber: invoiceResult.invoiceNumber } : {}),
             }),
            isRead: false,
          });
        }

        // Single multi-channel dispatch for "confirmed" status (in-app + email/SMS/push).
        if (status === "confirmed") {
          try {
            const providerWithUser = await storage.getProviderWithUser(appointment.providerId);
            const provName = providerWithUser
              ? `${providerWithUser.user.firstName} ${providerWithUser.user.lastName}`
              : "your provider";
            const patient = await storage.getUser(patientId);
            const lang = ((patient as any)?.languagePreference || "en") as "en" | "hu" | "fa";
            notify.appointmentConfirmed(patientId, {
              providerName: provName,
              date: appointment.date,
              time: appointment.startTime,
              appointmentId: appointment.id,
              lang,
            }).catch(err => console.error("[notify] appointmentConfirmed", err));
          } catch (confErr) {
            console.error("[notify] appointmentConfirmed setup failed:", confErr);
          }
        }

        // Email the patient when their appointment is completed (review request)
        if (status === "completed") {
          const patient = await storage.getUser(patientId);
          const providerWithUser = await storage.getProviderWithUser(appointment.providerId);
          if (patient) {
            await sendAppointmentEmail({
              to: patient.email,
              subject: "",
              heading: "",
              intro: "",
              subjectKey: "appt.postvisit.subject",
              headingKey: "appt.postvisit.heading",
              introKey: "appt.completed.intro",
              ctaKey: "appt.postvisit.cta",
              variables: {
                name: patient.firstName,
                provider: `${providerWithUser?.user.firstName ?? ""} ${providerWithUser?.user.lastName ?? ""}`.trim(),
                date: appointment.date,
                time: appointment.startTime,
              },
              details: [
                ...(appointment.appointmentNumber ? [{ label: "Reference #", value: appointment.appointmentNumber }] : []),
                { label: "Date", value: appointment.date },
                { label: "Time", value: `${appointment.startTime} - ${appointment.endTime}` },
                ...(invoiceResult?.invoiceNumber ? [{ label: "Invoice", value: invoiceResult.invoiceNumber }] : []),
              ],
              cta: "",
            });
          }
        }
      } catch (notifyError) {
        console.error("Failed to create status update notification:", notifyError);
      }

      // Live push to the patient's open browser tab(s) for status changes they
      // care about. Fire-and-forget — never blocks the response.
      const tickerStatuses = ["approved", "confirmed", "in_progress", "completed", "rejected", "cancelled_by_provider"];
      if (tickerStatuses.includes(status)) {
        import("../chat/ws").then(({ pushToUser }) => {
          storage.getProviderWithUser(appointment.providerId).then((pwu) => {
            const provName = pwu ? `${pwu.user.firstName} ${pwu.user.lastName}` : "Your provider";
            pushToUser(appointment.patientId, {
              type: "appointment_status_update",
              data: {
                appointmentId: appointment.id,
                appointmentNumber: (appointment as any).appointmentNumber ?? null,
                status,
                providerName: provName,
                date: appointment.date,
                startTime: appointment.startTime,
              },
            });
          }).catch(() => {});
        }).catch(() => {});
      }

      res.json({
        ...appointment,
        invoice: invoiceResult,
        ...(generatedSignOffCode && req.user?.role !== "provider"
          ? { signOffCode: generatedSignOffCode }
          : {}),
      });
    } catch (error: any) {
      const cause = (error as any)?.cause;
      console.error(
        "[PATCH /api/appointments/:id/status] error:",
        error?.message ?? error,
        cause ? `| cause: ${cause?.message ?? cause}` : "",
        error?.stack ?? "",
      );
      res.status(500).json({ message: cause?.message || error?.message || "Failed to update appointment status" });
    }
  });

  // Mark a cash/bank-transfer payment as received (provider or admin only)
  app.patch("/api/appointments/:id/payment-status", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
       const { status } = req.body as { status: "paid" | "pending" | "failed" };
       if (!["paid", "pending", "failed"].includes(status)) {
        return res.status(400).json({ message: "Invalid payment status" });
      }

      const appointment = await storage.getAppointment(req.params.id);
      if (!appointment) return res.status(404).json({ message: "Appointment not found" });

      // Authorisation: admin OR the provider who owns the appointment
      if (!isAdminRole(req.user?.role)) {
        const provider = await storage.getProviderByUserId(req.user!.id);
        if (!provider || provider.id !== appointment.providerId) {
          return res.status(403).json({ message: "Access denied" });
        }
      }

      const paymentLookupId = (appointment as any).parentAppointmentId || req.params.id;
      const payment = await storage.getPaymentByAppointment(paymentLookupId);
      if (!payment) return res.status(404).json({ message: "Payment record not found" });

       // Stripe/card, Net Banking, and wallet payments are completed online by
       // their payment flow (Stripe webhook or wallet debit). Only cash
       // collections may be manually marked as received by a provider or admin.
        const effectivePaymentMethod = String(payment.paymentMethod || "").toLowerCase();
       if (effectivePaymentMethod !== "cash") {
         return res.status(409).json({
           message: "Online payments (card, wallet, and net banking) are marked paid automatically; manual updates are only for cash.",
         });
       }

        if (status === "paid") {
          await recordOfflineReceipt({
            paymentId: payment.id,
            source: "cash",
            idempotencyKey: `appointment:${appointment.id}:offline-receipt`,
          });
        } else if (status === "failed") {
          await transitionPayment(payment.id, "failed", {
            idempotencyKey: `appointment:${appointment.id}:offline-failed`,
            metadata: { source: effectivePaymentMethod },
          });
        }
        const updated = await storage.getPayment(payment.id);

      // Payment now successful & appointment completed → record provider earning FIRST (idempotent)
      // so split invoice generation can also issue the B2B commission invoice.
       if (status === "paid" && appointment.status === "completed") {
        try {
          await storage.recordProviderEarning(appointment.id);
        } catch (earnErr) {
          console.error("[routes] earnings record failed (payment update):", earnErr);
          logSystemEvent("failed_job", "error", "provider-earnings",
            `Provider earnings record failed (payment update) for appointment ${appointment.id}`,
            { appointmentId: appointment.id, error: (earnErr as Error).message, trigger: "payment_update" },
          ).catch(() => {});
        }
      }

      // If we just marked it paid AND the appointment is already completed, generate split invoices.
       if (status === "paid" && appointment.status === "completed" && !appointment.invoiceGenerated) {
        try {
          await createInvoiceForAppointment(appointment.id);
        } catch (invErr) {
          console.error("[routes] invoice generation after payment update failed:", invErr);
          logSystemEvent("failed_job", "error", "invoice-generation",
            `Invoice generation failed (payment update) for appointment ${appointment.id}`,
            { appointmentId: appointment.id, error: (invErr as Error).message, trigger: "payment_update" },
          ).catch(() => {});
        }
      }

      // Notify patient that payment was recorded
       if (status === "paid") {
        // Email payment receipt to the patient
        try {
          const patient = await storage.getUser(appointment.patientId);
          const providerWithUser = await storage.getProviderWithUser(appointment.providerId);
          const _receiptRates = await getRates();
          const _receiptCurr = (patient as any)?.preferredCurrency || countryCurrency((appointment as any).countryCode);
          const _fmtReceipt = (usdAmt: number) => formatSync(usdAmt, _receiptCurr, _receiptRates);
          if (patient) {
            await sendAppointmentEmail({
              to: patient.email,
              subject: "",
              heading: "",
              intro: "",
              subjectKey: "appt.payment.subject",
              headingKey: "appt.payment.heading",
              introKey: "appt.payment.intro",
              ctaKey: "appt.payment.cta",
              variables: {
                name: patient.firstName,
                provider: `${providerWithUser?.user.firstName ?? ""} ${providerWithUser?.user.lastName ?? ""}`.trim(),
              },
              details: [
                ...(appointment.appointmentNumber ? [{ label: "Reference #", value: appointment.appointmentNumber }] : []),
                { label: "Date", value: appointment.date },
                { label: "Time", value: `${appointment.startTime} - ${appointment.endTime}` },
                { label: "Amount", value: _fmtReceipt(Number(payment.amount)) },
                { label: "Method", value: payment.paymentMethod || "card" },
              ],
              cta: "",
            });
          }
          notify.paymentReceived(appointment.patientId, {
            amount: Number(payment.amount).toFixed(0),
            currency: _receiptCurr,
            formattedAmount: _fmtReceipt(Number(payment.amount)),
            appointmentId: appointment.id,
          }).catch(err => console.error("[notify] paymentReceived", err));
        } catch (e) {
          console.error("Payment receipt email failed:", e);
        }
      }

      res.json(updated);
    } catch (error) {
      console.error("Update payment status error:", error);
      res.status(500).json({ message: "Failed to update payment status" });
    }
  });

  // Auto-cancel past appointments
  // ============ MEDICAL RECORDS ROUTES ============

  // Get prescriptions for a patient
  app.post("/api/appointments/cleanup", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const appointments = await storage.getAppointmentsByPatient(req.user!.id);
      const now = new Date();
      let cancelledCount = 0;

      // Anything still 'pending' past its start time → cancelled (no-show / never confirmed)
      // Anything 'approved'/'confirmed'/'rescheduled' that is more than 24h past end time
      // and never marked completed → silently cancelled so it doesn't clutter dashboards.
      for (const apt of appointments) {
        const [hh, mm] = apt.startTime.split(':');
        const aptStart = new Date(apt.date);
        aptStart.setHours(parseInt(hh), parseInt(mm), 0, 0);

        const [eh, em] = (apt.endTime || apt.startTime).split(':');
        const aptEnd = new Date(apt.date);
        aptEnd.setHours(parseInt(eh), parseInt(em), 0, 0);
        const dayAfterEnd = new Date(aptEnd.getTime() + 24 * 60 * 60 * 1000);

        if (apt.status === 'pending' && aptStart < now) {
          await storage.transitionAppointment(
            apt.id,
            { status: 'cancelled' } as any,
            {
              action: 'cancel' as any,
              actorUserId: null,
              actorRole: null,
              fromStatus: apt.status as any,
              toStatus: 'cancelled' as any,
              reason: '[AUTO] Pending appointment expired (start time passed without confirmation)',
              reasonCode: 'auto_expired_pending',
            },
          );
          cancelledCount++;
        } else if (
          ['approved', 'confirmed', 'rescheduled', 'reschedule_proposed'].includes(apt.status) &&
          dayAfterEnd < now
        ) {
          await storage.transitionAppointment(
            apt.id,
            { status: 'cancelled' } as any,
            {
              action: 'cancel' as any,
              actorUserId: null,
              actorRole: null,
              fromStatus: apt.status as any,
              toStatus: 'cancelled' as any,
              reason: '[AUTO] Past-due appointment auto-cancelled (>24h after end, never completed)',
              reasonCode: 'auto_cancelled_stale',
            },
          );
          cancelledCount++;

          // Refund through the canonical payment aggregate. The operation is
          // idempotent and allocates wallet/Stripe/mixed funding correctly.
          (async () => {
            try {
              const payment = await storage.getPaymentByAppointment(apt.id);
              if (!payment) return;
              const refundable = round2(Number(payment.paidAmountUsd ?? 0) - Number(payment.refundedAmount ?? 0));
              if (refundable <= 0) return;
              await refundAppointmentPayment({
                paymentId: payment.id,
                amountUsd: refundable,
                reason: "Automatic stale appointment cancellation",
                idempotencyKey: `appointment:${apt.id}:cleanup-refund`,
              });
              await pool.query(
                `UPDATE appointments SET refund_status = 'processed' WHERE id = $1`,
                [apt.id],
              ).catch(() => {});
            } catch (refundErr) {
              console.error(`[cleanup] canonical refund failed for appt ${apt.id}:`, refundErr);
            }
          })();
        }
      }
      res.json({ message: "Past appointments cleaned up", cancelledCount });
    } catch (error) {
      console.error("Cleanup error:", error);
      res.status(500).json({ message: "Failed to cleanup appointments" });
    }
  });

  // ============================================================
  // Unified appointment action endpoint — single source of truth
  // for CANCEL / RESCHEDULE / NO_SHOW. Replaces the old per-action
  // endpoints. Validates time rules, status transitions, refunds,
  // and writes an appointment_events audit row for every action.
  // ============================================================
  app.post("/api/appointments/:id/action", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const actionSchema = z.object({
        action: z.enum(["cancel", "reschedule", "no_show", "propose"]),
        reason: z.string().max(2000).optional(),
        reasonCode: z.string().max(64).optional(),
        sessionIds: z.array(z.string().min(1)).max(20).optional(),
        // Reschedule-only:
        newDate: z.string().optional(),
        newStartTime: z.string().optional(),
        newEndTime: z.string().optional(),
      });
      const parsed = actionSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: "Invalid request", errors: parsed.error.errors });
      }
      const { action, reason, reasonCode, sessionIds, newDate, newStartTime, newEndTime } = parsed.data;

      const existing = await storage.getAppointment(req.params.id);
      if (!existing) {
        return res.status(404).json({ message: "Appointment not found" });
      }

      const role = (req.user?.role ?? "patient") as ActorRole;

      // Resolve provider record once if actor is a provider
      const actingProvider = role === "provider"
        ? await storage.getProviderByUserId(req.user!.id)
        : null;

      const checkOwnership = (apptRow: any): boolean => {
        if (isAdminRole(role)) return true;
        if (role === "patient") return apptRow.patientId === req.user!.id;
        if (role === "provider") return !!actingProvider && actingProvider.id === apptRow.providerId;
        return false;
      };

      // ============================================================
      // Multi-session aware CANCEL flow (1 / many / all sessions)
      // ============================================================
      if (action === "cancel") {
        const seriesData = await loadAppointmentSeries(existing.id);
        if (!seriesData) {
          return res.status(404).json({ message: "Appointment not found" });
        }

        const requestedIds = sessionIds && sessionIds.length > 0
          ? Array.from(new Set(sessionIds))
          : [existing.id];

        const sessionById = new Map(seriesData.sessions.map((s: any) => [s.id, s]));
        const targetSessions = requestedIds
          .map((id) => sessionById.get(id))
          .filter(Boolean) as any[];
        if (targetSessions.length !== requestedIds.length || targetSessions.length === 0) {
          return res.status(400).json({ message: "One or more selected sessions do not belong to this booking." });
        }

        // Sort chronologically for deterministic audit logs and emails
        targetSessions.sort((a, b) => {
          const da = `${a.date} ${a.startTime}`;
          const dbKey = `${b.date} ${b.startTime}`;
          return da.localeCompare(dbKey);
        });

        // W1: Check remaining free_cancellations membership benefit
        let patientPkgId: string | null = null;
        let remainingFreeCancels = 0;
        if (role === "patient") {
          try {
            const patientPkg = await storage.getActiveUserPackage(req.user!.id);
            if (patientPkg) {
              const fcBenefit = patientPkg.benefits.find((b) => b.benefitKey === "free_cancellations");
              if (fcBenefit && Number(fcBenefit.benefitValue) > 0) {
                const { rows: usedRows } = await pool.query(
                  `SELECT COUNT(*) AS cnt FROM membership_benefit_usage
                    WHERE user_package_id = $1 AND benefit_key = 'free_cancellations'`,
                  [patientPkg.id],
                );
                const usedCount = Number(usedRows[0]?.cnt ?? 0);
                remainingFreeCancels = Math.max(0, Number(fcBenefit.benefitValue) - usedCount);
                if (remainingFreeCancels > 0) patientPkgId = patientPkg.id;
              }
            }
          } catch (fcErr) {
            console.warn("[action] free_cancellations check failed (non-fatal):", (fcErr as Error).message);
          }
        }

        const hoursBySessionId: Record<string, number | null> = {};
        const permitBySessionId: Record<string, ReturnType<typeof checkAction>> = {};
        const waivedSessionIds: string[] = [];

        // Pre-validate every target session BEFORE mutating any database rows
        for (const sess of targetSessions) {
          const sHours = hoursUntilStart(sess.date, sess.startTime, new Date(), (sess as any).startAt);
          hoursBySessionId[sess.id] = sHours;
          const owns = checkOwnership(sess);
          let permit = checkAction({
            action: "cancel",
            actorRole: role,
            currentStatus: sess.status,
            hoursBeforeStart: sHours,
            ownsAppointment: owns,
            bypassPatientCancelHours: false,
          });
          if (!permit.ok && owns && role === "patient" && remainingFreeCancels > 0) {
            const withWaiver = checkAction({
              action: "cancel",
              actorRole: role,
              currentStatus: sess.status,
              hoursBeforeStart: sHours,
              ownsAppointment: owns,
              bypassPatientCancelHours: true,
            });
            if (withWaiver.ok) {
              permit = withWaiver;
              remainingFreeCancels -= 1;
              waivedSessionIds.push(sess.id);
            }
          }
          if (!permit.ok) {
            return res.status(permit.status).json({ message: permit.message });
          }
          permitBySessionId[sess.id] = permit;
        }

        // Record free_cancellations benefit usage once pre-validation passes
        if (patientPkgId && waivedSessionIds.length > 0) {
          for (const waivedId of waivedSessionIds) {
            storage.recordBenefitUsage({
              userPackageId: patientPkgId,
              appointmentId: waivedId,
              benefitKey: "free_cancellations" as any,
              amountUsed: "1",
              notes: "Late cancellation waived by free_cancellations benefit",
            } as any).catch(() => {});
          }
        }

        const seriesShares = computeSeriesSessionShares({
          sessions: seriesData.sessions,
          root: seriesData.root,
          payment: seriesData.payment,
        });
        const activeRefundRule = await loadActiveRefundRule(
          (seriesData.root as any).countryCode ?? (existing as any).countryCode ?? null,
        );
        const hasPaidPayment = !!seriesData.payment && seriesShares.paidAmountUsd > 0;
        const refundPlan = planMultiSessionCancellationRefund({
          shares: seriesShares,
          targetSessions,
          actorRole: role,
          refundRule: activeRefundRule,
          hoursBySessionId,
          hasPayment: hasPaidPayment,
        });
        const planBySessionId = new Map(refundPlan.perSession.map((p) => [p.sessionId, p]));

        const updatedAppointments: any[] = [];
        let primaryEvent: any = null;

        for (const sess of targetSessions) {
          const permit = permitBySessionId[sess.id];
          const planned = planBySessionId.get(sess.id);
          const plannedLocal = planned?.refundLocal ?? 0;
          const formattedPlannedLocal = formatBookingMoneyForStorage(plannedLocal, seriesShares.bookingCurrency);

          const txRes = await storage.transitionAppointment(
            sess.id,
            {
              status: permit.toStatus as any,
              cancelledBy: role,
              cancelledAt: new Date(),
              refundAmount: formattedPlannedLocal,
              refundStatus: plannedLocal > 0 ? "pending" : "none",
            } as any,
            {
              action: "cancel" as any,
              actorUserId: req.user?.id ?? null,
              actorRole: role as any,
              fromStatus: sess.status as any,
              toStatus: permit.toStatus as any,
              reason: reason || null,
              reasonCode: reasonCode || null,
              refundAmount: formattedPlannedLocal as any,
              metadata: targetSessions.length > 1 || seriesData.sessions.length > 1
                ? JSON.stringify({
                    seriesCancellation: true,
                    rootAppointmentId: seriesData.root.id,
                    sessionIds: targetSessions.map((t) => t.id),
                  })
                : null,
            },
          );
          if (!txRes.ok || !txRes.appointment) {
            return res.status(txRes.status).json({
              message: txRes.message || "Failed to update appointment",
              ...(txRes.allowed ? { allowed: txRes.allowed } : {}),
            });
          }
          const transitioned = txRes.appointment;
          updatedAppointments.push(transitioned);
          if (!primaryEvent || transitioned.id === existing.id) {
            primaryEvent = txRes.event;
          }

          // Free time slot & notify waitlist for each cancelled session
          try {
            if (transitioned.timeSlotId) {
              await storage.updateTimeSlot(transitioned.timeSlotId, { isBooked: false });
            } else if (transitioned.providerId && transitioned.date && transitioned.startTime) {
              await pool.query(
                `UPDATE time_slots SET is_booked = false, version = version + 1
                 WHERE provider_id = $1 AND date::date = $2::date AND start_time = $3 AND is_booked = true`,
                [transitioned.providerId, transitioned.date, transitioned.startTime],
              );
            }
          } catch (e) {
            console.error("[action] failed to free slot:", e);
          }
          notifyWaitlistForFreedSlot({
            providerId: transitioned.providerId,
            date: transitioned.date,
            startTime: transitioned.startTime,
            endTime: transitioned.endTime,
          }).catch((e) => console.error("[action] waitlist notify failed:", e));
        }

        const primaryUpdated = updatedAppointments.find((a) => a.id === existing.id) ?? updatedAppointments[0];
        const cancelledIds = updatedAppointments.map((a) => a.id);

        let refundedAmountUsd = 0;
        let refundedLocalAmount = 0;
        let refundBreakdown: RefundBreakdown | null = null;
        let effectiveRefundStatus: string = (primaryUpdated as any)?.refundStatus ?? "none";

        const isRefundEligiblePolicy =
          refundPlan.combinedPolicy === "full" ||
          refundPlan.combinedPolicy === "provider_full" ||
          refundPlan.combinedPolicy === "partial";
        const alreadyProcessed = updatedAppointments.every(
          (a: any) => (a.refundStatus ?? "none") === "processed",
        );

        if (isRefundEligiblePolicy && !alreadyProcessed) {
          try {
            if (seriesData.payment && refundPlan.totalRefundUsd > 0) {
              const isSingleStandalone =
                seriesData.sessions.length === 1 && cancelledIds.length === 1;
              const sortedHash = createHash("sha256")
                .update([...cancelledIds].sort().join(","))
                .digest("hex")
                .slice(0, 24);
              const cancelIdempotencyKey = isSingleStandalone
                ? `appointment:${primaryUpdated.id}:cancel-refund`
                : `appointment:${seriesData.root.id}:cancel-refund:${sortedHash}`;

              const refundRes = await refundAppointmentPayment({
                paymentId: seriesData.payment.id,
                amountUsd: refundPlan.totalRefundUsd,
                reason:
                  cancelledIds.length > 1
                    ? `Multi-session cancellation (${cancelledIds.length} sessions, ${refundPlan.combinedPolicy})`
                    : `Appointment cancellation (${refundPlan.combinedPolicy})`,
                idempotencyKey: cancelIdempotencyKey,
              });
              refundBreakdown = (refundRes as any)?.refundBreakdown ?? null;
              refundedAmountUsd = refundPlan.totalRefundUsd;
              refundedLocalAmount = refundPlan.totalRefundLocal;
              effectiveRefundStatus = "processed";

              for (const cancelledAppt of updatedAppointments) {
                const perLocal = planBySessionId.get(cancelledAppt.id)?.refundLocal ?? 0;
                const storedAmt = formatBookingMoneyForStorage(perLocal, seriesShares.bookingCurrency);
                await db
                  .update(appointments)
                  .set({
                    refundStatus: "processed",
                    refundAmount: storedAmt,
                  } as any)
                  .where(eq(appointments.id, cancelledAppt.id));
                (cancelledAppt as any).refundStatus = "processed";
                (cancelledAppt as any).refundAmount = storedAmt;
              }
            } else {
              effectiveRefundStatus = "none";
              const zeroAmt = formatBookingMoneyForStorage(0, seriesShares.bookingCurrency);
              await db
                .update(appointments)
                .set({
                  refundStatus: "none",
                  refundAmount: zeroAmt,
                } as any)
                .where(inArray(appointments.id, cancelledIds));
              for (const cancelledAppt of updatedAppointments) {
                (cancelledAppt as any).refundStatus = "none";
                (cancelledAppt as any).refundAmount = zeroAmt;
              }
            }
          } catch (refundErr) {
            console.error("[action] canonical refund failed:", refundErr);
            effectiveRefundStatus = "failed";
            await db
              .update(appointments)
              .set({ refundStatus: "failed" } as any)
              .where(inArray(appointments.id, cancelledIds))
              .catch(() => {});
            for (const cancelledAppt of updatedAppointments) {
              (cancelledAppt as any).refundStatus = "failed";
            }
          }
        } else if (!isRefundEligiblePolicy) {
          effectiveRefundStatus = "none";
          const zeroAmt = formatBookingMoneyForStorage(0, seriesShares.bookingCurrency);
          await db
            .update(appointments)
            .set({ refundStatus: "none", refundAmount: zeroAmt } as any)
            .where(inArray(appointments.id, cancelledIds))
            .catch(() => {});
          for (const cancelledAppt of updatedAppointments) {
            (cancelledAppt as any).refundStatus = "none";
            (cancelledAppt as any).refundAmount = zeroAmt;
          }
        }

        // Notify counter-party + dispatch
        try {
          const providerWithUser = await storage.getProviderWithUser(primaryUpdated.providerId);
          const patient = await storage.getUser(primaryUpdated.patientId);
          const actorLabel = role === "patient" ? "patient" : role === "provider" ? "provider" : "admin";

          if (patient) {
            const _cancelRates = await getRates();
            const _cancelCurr = String(
              (patient as any).preferredCurrency || countryCurrency((seriesData.root as any).countryCode ?? (existing as any).countryCode),
            ).toUpperCase();
            const _formattedRefund = refundedAmountUsd > 0
              ? (_cancelCurr === seriesShares.bookingCurrency
                  ? formatLocal(refundedLocalAmount, seriesShares.bookingCurrency)
                  : formatSync(refundedAmountUsd, _cancelCurr, _cancelRates))
              : "";

            const sessionDetailRows =
              updatedAppointments.length === 1
                ? [
                    { label: "Date", value: updatedAppointments[0].date },
                    { label: "Time", value: `${updatedAppointments[0].startTime} - ${updatedAppointments[0].endTime}` },
                  ]
                : [
                    { label: "Sessions cancelled", value: `${updatedAppointments.length} of ${seriesData.sessions.length}` },
                    ...updatedAppointments.map((s: any, idx: number) => ({
                      label: `Session ${idx + 1}`,
                      value: `${s.date} (${s.startTime} - ${s.endTime})`,
                    })),
                  ];

            await sendAppointmentEmail({
              to: patient.email,
              subject: "",
              heading: "",
              intro: "",
              subjectKey: "appt.cancel.subject",
              headingKey: "appt.cancel.heading",
              introKey: "appt.cancel.detail_intro",
              ...(actorLabel !== "patient" ? { ctaKey: "appt.cancel.rebook_cta" } : {}),
              variables: {
                name: patient.firstName,
                provider: `${providerWithUser?.user.firstName ?? ""} ${providerWithUser?.user.lastName ?? ""}`.trim(),
              },
              details: [
                ...sessionDetailRows,
                { label: "Cancelled by", value: actorLabel },
                ...(refundedAmountUsd > 0 ? [{ label: "Refund", value: _formattedRefund }] : []),
              ],
              cta: actorLabel === "patient" ? undefined : "",
            });

            if (refundedAmountUsd > 0) {
              const refundCtxFallback = resolveAppointmentRefundContext(seriesData.root, seriesData.payment);
              const actualDestination: RefundDestination =
                refundBreakdown?.destination && refundBreakdown.destination !== "none"
                  ? refundBreakdown.destination
                  : refundCtxFallback.refundDestination;
              const destinationLabel = formatRefundDestinationLabel(actualDestination);
              const refundMsg =
                actualDestination === "cash"
                  ? `Your booking paid in cash has been cancelled. Refund amount: ${_formattedRefund} (to be returned directly by the provider — not credited to your wallet).`
                  : `Your refund of ${_formattedRefund} has been processed to your ${destinationLabel}.`;
              storage.createUserNotification({
                userId: primaryUpdated.patientId,
                type: "payment",
                title: actualDestination === "cash" ? "Refund recorded" : "Refund processed",
                message: refundMsg,
                data: JSON.stringify({
                  _eventKey: "payment.refunded",
                  formattedAmount: _formattedRefund,
                  method: actualDestination,
                  breakdown: refundBreakdown,
                  cancelledSessionCount: updatedAppointments.length,
                }),
                isRead: false,
              } as any).catch(() => {});
            }
          }

          notify.appointmentCancelled(primaryUpdated.patientId, {
            date: primaryUpdated.date,
            time: primaryUpdated.startTime,
            appointmentId: primaryUpdated.id,
            channelOverrides: patient ? { email: false } : undefined,
          }).catch((err) => console.error("[notify] cancel patient", err));
          if (providerWithUser?.userId) {
            notify.appointmentCancelled(providerWithUser.userId, {
              date: primaryUpdated.date,
              time: primaryUpdated.startTime,
              appointmentId: primaryUpdated.id,
            }).catch((err) => console.error("[notify] cancel provider", err));
          }
        } catch (e) {
          console.error("[action] notification dispatch failed:", e);
        }

        const refundCtxFallback = resolveAppointmentRefundContext(seriesData.root, seriesData.payment);
        const actionRefundDestination: RefundDestination =
          refundBreakdown?.destination && refundBreakdown.destination !== "none"
            ? refundBreakdown.destination
            : (refundedAmountUsd > 0 ? refundCtxFallback.refundDestination : "none");

        const validHours = Object.values(hoursBySessionId).filter((v): v is number => v !== null);
        return res.json({
          appointment: primaryUpdated,
          cancelledAppointments: updatedAppointments,
          cancelledIds,
          event: primaryEvent,
          refund: {
            amount: refundedLocalAmount,
            amountUsd: refundedAmountUsd,
            currency: seriesShares.bookingCurrency,
            displayCurrency: seriesShares.bookingCurrency,
            status: effectiveRefundStatus,
            method: actionRefundDestination,
            paymentMethod: seriesShares.paymentMethod,
            breakdown: refundBreakdown,
            quote: {
              amount: refundPlan.totalRefundLocal,
              policy: refundPlan.combinedPolicy,
              reason: refundPlan.combinedReason,
              hoursBeforeStart: validHours.length > 0 ? Math.min(...validHours) : null,
            },
          },
        });
      }

      // ============================================================
      // Single-appointment RESCHEDULE / PROPOSE / NO_SHOW flow
      // ============================================================
      const ownsAppointment = checkOwnership(existing);
      const hours = hoursUntilStart(existing.date, existing.startTime, new Date(), (existing as any).startAt);

      const permit = checkAction({
        action: action as AppointmentAction,
        actorRole: role,
        currentStatus: existing.status,
        hoursBeforeStart: hours,
        ownsAppointment,
      });
      if (!permit.ok) {
        return res.status(permit.status).json({ message: permit.message });
      }

      // Reschedule/propose must come with new date/time
      const updates: Partial<typeof existing> = { status: permit.toStatus as any };
      if (action === "reschedule" || action === "propose") {
        if (!newDate || !newStartTime || !newEndTime) {
          return res.status(400).json({ message: `${action === "propose" ? "Propose" : "Reschedule"} requires newDate, newStartTime, newEndTime.` });
        }
        const slotValidation = await validateRescheduleSlot({
          providerId: existing.providerId,
          serviceId: (existing as any).serviceId,
          practitionerId: (existing as any).practitionerId,
          patientId: existing.patientId,
          excludeAppointmentId: existing.id,
          date: newDate,
          startTime: newStartTime,
          endTime: newEndTime,
          visitType: (existing as any).visitType,
          patientLatitude: (existing as any).patientLatitude,
          patientLongitude: (existing as any).patientLongitude,
        });
        if (!slotValidation.ok) {
          return res.status(slotValidation.status).json({ message: slotValidation.message });
        }
        if (action === "reschedule") {
          updates.date = newDate as any;
          updates.startTime = newStartTime as any;
          updates.endTime = newEndTime as any;
          updates.isRescheduled = true as any;
          if (!(existing as any).isRescheduled) {
            (updates as any).originalDate = existing.date;
            (updates as any).originalStartTime = existing.startTime;
            (updates as any).originalEndTime = existing.endTime;
          }
        }

        // Minimum-gap enforcement — mirrors the original booking constraint.
        try {
          const provRow = await storage.getProvider(existing.providerId);
          const minGap = Number((provRow as any)?.minGapMinutes ?? 0);
          if (minGap > 0) {
            const toMinsR = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
            const reqStart = toMinsR(newStartTime);
            const reqEnd   = toMinsR(newEndTime);
            const { rows: gapRows } = await pool.query(
              `SELECT start_time, end_time FROM appointments
               WHERE provider_id = $1 AND date = $2
                 AND status = ANY(ARRAY['pending','approved','confirmed','in_progress']::appointment_status[])
                 AND id != $3`,
              [existing.providerId, newDate, existing.id],
            );
            for (const r of gapRows) {
              const s = toMinsR(r.start_time);
              const e = toMinsR(r.end_time);
              if (Math.abs(reqStart - e) < minGap || Math.abs(s - reqEnd) < minGap) {
                return res.status(409).json({
                  message: `Provider requires a minimum ${minGap}-minute gap between appointments.`,
                  errorCode: "MIN_GAP_VIOLATION",
                });
              }
            }
          }
        } catch (gapErr) {
          console.error("[reschedule] min-gap check failed (continuing):", gapErr);
        }
      }

      const refundCtx = resolveAppointmentRefundContext(existing, null);
      const quote = quoteRefundWithRule({
        action: action as AppointmentAction,
        actorRole: role,
        totalPaid: refundCtx.refundableLocal,
        currency: refundCtx.bookingCurrency,
        hoursBeforeStart: hours,
      }, null);

      const txRes = await storage.transitionAppointment(
        existing.id,
        updates as any,
        {
          action: action as any,
          actorUserId: req.user?.id ?? null,
          actorRole: role as any,
          fromStatus: existing.status as any,
          toStatus: permit.toStatus as any,
          reason: reason || null,
          reasonCode: reasonCode || null,
          refundAmount: formatBookingMoneyForStorage(quote.amount, refundCtx.bookingCurrency) as any,
          metadata: action === "reschedule"
            ? JSON.stringify({ from: { date: existing.date, startTime: existing.startTime, endTime: existing.endTime }, to: { date: newDate, startTime: newStartTime, endTime: newEndTime } })
            : action === "propose"
            ? JSON.stringify({ proposed: { date: newDate, startTime: newStartTime, endTime: newEndTime }, original: { date: existing.date, startTime: existing.startTime, endTime: existing.endTime } })
            : null,
        },
      );
      if (!txRes.ok || !txRes.appointment) {
        return res.status(txRes.status).json({
          message: txRes.message || "Failed to update appointment",
          ...(txRes.allowed ? { allowed: txRes.allowed } : {}),
        });
      }
      const updated = txRes.appointment;

      if (action === "reschedule" && newDate && newStartTime) {
        try {
          const prov = await storage.getProvider(existing.providerId);
          if (prov) {
            const provTz = await getProviderTimezone(existing.providerId, (prov as any).userId);
            const newStartUtc = localToUTC(newDate, newStartTime, provTz);
            const newEndUtc   = localToUTC(newDate, newEndTime || newStartTime, provTz);
            if (!isNaN(newStartUtc.getTime())) {
              await pool.query(
                `UPDATE appointments SET provider_timezone=$1, start_at=$2, end_at=$3 WHERE id=$4`,
                [provTz, newStartUtc.toISOString(), newEndUtc.toISOString(), updated.id],
              );
            }
          }
        } catch (e: any) { console.warn("[reschedule] TZ update failed (non-fatal):", e?.message); }
      }

      if (permit.toStatus === "no_show") {
        try {
          if (updated.timeSlotId) {
            await storage.updateTimeSlot(updated.timeSlotId, { isBooked: false });
          } else if (updated.providerId && updated.date && updated.startTime) {
            await pool.query(
              `UPDATE time_slots SET is_booked = false, version = version + 1
               WHERE provider_id = $1 AND date::date = $2::date AND start_time = $3 AND is_booked = true`,
              [updated.providerId, updated.date, updated.startTime],
            );
          }
        } catch (e) {
          console.error("[action] failed to free slot:", e);
        }
        notifyWaitlistForFreedSlot({
          providerId: updated.providerId,
          date: updated.date,
          startTime: updated.startTime,
          endTime: updated.endTime,
        }).catch((e) => console.error("[action] waitlist notify failed:", e));
      }

      try {
        const providerWithUser = await storage.getProviderWithUser(updated.providerId);
        const apptRef = updated.appointmentNumber ? ` (${updated.appointmentNumber})` : "";

        if (action === "no_show") {
          const recipientUserIds: string[] = [];
          if (role === "patient") {
            if (providerWithUser?.userId) recipientUserIds.push(providerWithUser.userId);
          } else if (role === "provider") {
            recipientUserIds.push(updated.patientId);
          } else {
            recipientUserIds.push(updated.patientId);
            if (providerWithUser?.userId) recipientUserIds.push(providerWithUser.userId);
          }
          for (const uid of recipientUserIds) {
            await storage.createUserNotification({
              userId: uid,
              type: "appointment",
              title: "No-show recorded",
              message: `Appointment${apptRef} on ${updated.date} was marked as a no-show.`,
              data: JSON.stringify({
                _eventKey: "appointment.no_show",
                appointmentRef: updated.appointmentNumber ?? null,
                date: updated.date,
                time: updated.startTime,
              }),
              isRead: false,
            });
          }
        }

        if (action === "reschedule") {
          notify.appointmentRescheduled(updated.patientId, {
            date: updated.date, time: updated.startTime, appointmentId: updated.id,
          }).catch((err) => console.error("[notify] reschedule patient", err));
          if (providerWithUser?.userId) {
            notify.appointmentRescheduled(providerWithUser.userId, {
              date: updated.date, time: updated.startTime, appointmentId: updated.id,
            }).catch((err) => console.error("[notify] reschedule provider", err));
          }
        }
        if (action === "propose") {
          notify.appointmentRescheduled(updated.patientId, {
            date: newDate!, time: newStartTime!, appointmentId: updated.id,
          }).catch((err) => console.error("[notify] propose patient", err));
        }
      } catch (e) {
        console.error("[action] notification dispatch failed:", e);
      }

      res.json({
        appointment: updated,
        event: txRes.event,
        refund: {
          amount: 0,
          amountUsd: 0,
          currency: refundCtx.bookingCurrency,
          displayCurrency: refundCtx.bookingCurrency,
          status: "none",
          method: "none",
          paymentMethod: refundCtx.paymentMethod,
          breakdown: null,
          quote,
        },
      });
    } catch (error) {
      console.error("[POST /api/appointments/:id/action] error:", error);
      res.status(500).json({ message: "Failed to process appointment action" });
    }
  });

  // Read-only audit trail of every action taken on an appointment.
  app.get("/api/appointments/:id/events", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const existing = await storage.getAppointment(req.params.id);
      if (!existing) return res.status(404).json({ message: "Appointment not found" });
      if (!isAdminRole(req.user?.role)) {
        let allowed = false;
        if (req.user?.role === "patient") allowed = existing.patientId === req.user.id;
        if (req.user?.role === "provider") {
          const provider = await storage.getProviderByUserId(req.user.id);
          allowed = !!provider && provider.id === existing.providerId;
        }
        if (!allowed) return res.status(403).json({ message: "Access denied" });
      }
      const events = await storage.getAppointmentEvents(existing.id);
      res.json(events);
    } catch (error) {
      console.error("[GET /api/appointments/:id/events] error:", error);
      res.status(500).json({ message: "Failed to fetch events" });
    }
  });

  // Quote endpoint: returns refund preview without performing the action.
  // Used by the action dialog to show the patient/provider what will happen.
  app.get("/api/appointments/:id/action-quote", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const action = String(req.query.action || "") as AppointmentAction;
      if (!APPOINTMENT_ACTIONS.includes(action)) {
        return res.status(400).json({ message: "Unknown action" });
      }
      const existing = await storage.getAppointment(req.params.id);
      if (!existing) return res.status(404).json({ message: "Appointment not found" });

      const role = (req.user?.role ?? "patient") as ActorRole;
      const actingProvider = role === "provider"
        ? await storage.getProviderByUserId(req.user!.id)
        : null;
      const checkOwnership = (apptRow: any): boolean => {
        if (isAdminRole(role)) return true;
        if (role === "patient") return apptRow.patientId === req.user!.id;
        if (role === "provider") return !!actingProvider && actingProvider.id === apptRow.providerId;
        return false;
      };
      const ownsAppointment = checkOwnership(existing);

      const reasonCodes = (() => {
        if (action === "cancel") {
          if (role === "provider" || role === "admin") return PROVIDER_CANCEL_REASON_CODES;
          return PATIENT_CANCEL_REASON_CODES;
        }
        return REASON_CODES[action];
      })();

      if (action === "cancel") {
        const seriesData = await loadAppointmentSeries(existing.id);
        const sessions = seriesData?.sessions ?? [existing];
        const root = seriesData?.root ?? existing;
        const payment = seriesData?.payment ?? null;

        const rawSessionParam = req.query.sessionIds;
        const rawIds: string[] = Array.isArray(rawSessionParam)
          ? rawSessionParam.flatMap((v) => String(v).split(","))
          : typeof rawSessionParam === "string"
            ? rawSessionParam.split(",")
            : [];
        const cleanedIds = Array.from(new Set(rawIds.map((s) => s.trim()).filter(Boolean)));
        const requestedIds = cleanedIds.length > 0 ? cleanedIds : [existing.id];

        const sessionById = new Map(sessions.map((s: any) => [s.id, s]));
        const targetSessions = requestedIds
          .map((id) => sessionById.get(id))
          .filter(Boolean) as any[];
        if (targetSessions.length !== requestedIds.length || targetSessions.length === 0) {
          return res.status(400).json({ message: "One or more selected sessions do not belong to this booking." });
        }

        // Check remaining free_cancellations benefit (read-only)
        let remainingFreeCancels = 0;
        if (role === "patient") {
          try {
            const patientPkg = await storage.getActiveUserPackage(req.user!.id);
            if (patientPkg) {
              const fcBenefit = patientPkg.benefits.find((b) => b.benefitKey === "free_cancellations");
              if (fcBenefit && Number(fcBenefit.benefitValue) > 0) {
                const { rows: usedRows } = await pool.query(
                  `SELECT COUNT(*) AS cnt FROM membership_benefit_usage
                    WHERE user_package_id = $1 AND benefit_key = 'free_cancellations'`,
                  [patientPkg.id],
                );
                remainingFreeCancels = Math.max(0, Number(fcBenefit.benefitValue) - Number(usedRows[0]?.cnt ?? 0));
              }
            }
          } catch { /* non-fatal */ }
        }

        const seriesShares = computeSeriesSessionShares({
          sessions,
          root,
          payment,
        });
        const activeRefundRule = await loadActiveRefundRule(
          (root as any).countryCode ?? (existing as any).countryCode ?? null,
        );
        const hasPaidPayment = !!payment && seriesShares.paidAmountUsd > 0;
        const refundCtx = resolveAppointmentRefundContext(root, payment);

        const sessionMetaMap = new Map<string, {
          hours: number | null;
          permit: ReturnType<typeof checkAction>;
          standaloneQuote: ReturnType<typeof quoteRefundWithRule>;
        }>();
        let availableFreeWaivers = remainingFreeCancels;

        for (const sess of sessions) {
          const sHours = hoursUntilStart(sess.date, sess.startTime, new Date(), (sess as any).startAt);
          const ownsSess = checkOwnership(sess);
          const permit = checkAction({
            action: "cancel",
            actorRole: role,
            currentStatus: sess.status,
            hoursBeforeStart: sHours,
            ownsAppointment: ownsSess,
            bypassPatientCancelHours: role === "patient" && availableFreeWaivers > 0,
          });
          const share = seriesShares.perSession.get(sess.id);
          const standaloneQuote = quoteRefundWithRule(
            {
              action: "cancel",
              actorRole: role,
              totalPaid: hasPaidPayment ? (share?.paidShareLocal ?? 0) : 0,
              currency: seriesShares.bookingCurrency,
              hoursBeforeStart: sHours,
            },
            activeRefundRule,
          );
          sessionMetaMap.set(sess.id, { hours: sHours, permit, standaloneQuote });
        }

        // Validate the currently selected subset cleanly (consuming waivers only across selected)
        let targetPermitOk = true;
        let targetPermitReason: string | undefined;
        let targetToStatus: string | undefined;
        let waiversLeftForSelection = remainingFreeCancels;
        const hoursBySessionId: Record<string, number | null> = {};

        for (const sess of targetSessions) {
          const sHours = sessionMetaMap.get(sess.id)!.hours;
          hoursBySessionId[sess.id] = sHours;
          const ownsSess = checkOwnership(sess);
          let sPermit = checkAction({
            action: "cancel",
            actorRole: role,
            currentStatus: sess.status,
            hoursBeforeStart: sHours,
            ownsAppointment: ownsSess,
            bypassPatientCancelHours: false,
          });
          if (!sPermit.ok && ownsSess && role === "patient" && waiversLeftForSelection > 0) {
            const waivedPermit = checkAction({
              action: "cancel",
              actorRole: role,
              currentStatus: sess.status,
              hoursBeforeStart: sHours,
              ownsAppointment: ownsSess,
              bypassPatientCancelHours: true,
            });
            if (waivedPermit.ok) {
              sPermit = waivedPermit;
              waiversLeftForSelection -= 1;
            }
          }
          if (!sPermit.ok && targetPermitOk) {
            targetPermitOk = false;
            targetPermitReason = sPermit.message;
          }
          if (!targetToStatus && sPermit.toStatus) {
            targetToStatus = sPermit.toStatus;
          }
        }

        const refundPlan = planMultiSessionCancellationRefund({
          shares: seriesShares,
          targetSessions,
          actorRole: role,
          refundRule: activeRefundRule,
          hoursBySessionId,
          hasPayment: hasPaidPayment,
        });
        const plannedById = new Map(refundPlan.perSession.map((p) => [p.sessionId, p]));
        const targetHoursList = Object.values(hoursBySessionId).filter((v): v is number => v !== null);
        const minTargetHours = targetHoursList.length > 0 ? Math.min(...targetHoursList) : null;

        const seriesSessions = sessions.map((s: any, idx: number) => {
          const meta = sessionMetaMap.get(s.id)!;
          const share = seriesShares.perSession.get(s.id);
          const planned = plannedById.get(s.id);
          return {
            id: s.id,
            sessionIndex: idx + 1,
            appointmentNumber: s.appointmentNumber ?? null,
            date: s.date,
            startTime: s.startTime,
            endTime: s.endTime ?? null,
            status: s.status,
            refundStatus: s.refundStatus ?? null,
            refundAmount: s.refundAmount ?? null,
            isParent: !s.parentAppointmentId,
            isCurrent: s.id === existing.id,
            canCancel: meta.permit.ok,
            cannotCancelReason: meta.permit.ok ? undefined : meta.permit.message,
            hoursBeforeStart: meta.hours,
            shareLocal: share?.shareLocal ?? 0,
            quoteRefundLocal: planned?.refundLocal ?? meta.standaloneQuote.amount,
            quotePolicy: planned?.policy ?? meta.standaloneQuote.policy,
          };
        });

        return res.json({
          canPerform: targetPermitOk,
          reason: targetPermitOk ? undefined : targetPermitReason,
          toStatus: targetToStatus,
          hoursBeforeStart: minTargetHours,
          refund: {
            amount: refundPlan.totalRefundLocal,
            policy: refundPlan.combinedPolicy,
            reason: refundPlan.combinedReason,
            hoursBeforeStart: minTargetHours,
          },
          reasonCodes,
          displayCurrency: seriesShares.bookingCurrency,
          paidAmountUsd: seriesShares.paidAmountUsd,
          refundableUsd: seriesShares.remainingRefundableUsd,
          paymentMethod: refundCtx.paymentMethod,
          refundDestination: refundCtx.refundDestination,
          seriesSessions,
          selectedSessionIds: requestedIds,
        });
      }

      const hours = hoursUntilStart(existing.date, existing.startTime, new Date(), (existing as any).startAt);
      const permit = checkAction({
        action,
        actorRole: role,
        currentStatus: existing.status,
        hoursBeforeStart: hours,
        ownsAppointment,
      });
      const refundCtx = resolveAppointmentRefundContext(existing, null);
      const quote = quoteRefundWithRule({
        action,
        actorRole: role,
        totalPaid: refundCtx.refundableLocal,
        currency: refundCtx.bookingCurrency,
        hoursBeforeStart: hours,
      }, null);

      res.json({
        canPerform: permit.ok,
        reason: permit.ok ? undefined : permit.message,
        toStatus: permit.toStatus,
        hoursBeforeStart: hours,
        refund: quote,
        reasonCodes,
        displayCurrency: refundCtx.bookingCurrency,
        paidAmountUsd: refundCtx.paidAmountUsd,
        refundableUsd: refundCtx.refundableUsd,
        paymentMethod: refundCtx.paymentMethod,
        refundDestination: refundCtx.refundDestination,
      });
    } catch (error) {
      console.error("[GET /api/appointments/:id/action-quote] error:", error);
      res.status(500).json({ message: "Failed to compute quote" });
    }
  });

  // ── Follow-up recommendation (provider → patient) ────────────────────────────
  // Provider can flag a completed appointment as "follow-up recommended", which
  // sends the patient a notification with a rebook CTA. Idempotent: a second
  // call on the same appointment just returns 200 without re-notifying.
  app.post("/api/appointments/:id/recommend-followup", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const appt = await storage.getAppointment(req.params.id);
      if (!appt) return res.status(404).json({ message: "Appointment not found" });

      // Only the owning provider or an admin can recommend follow-ups
      if (!isAdminRole(req.user?.role)) {
        if (req.user?.role !== "provider") {
          return res.status(403).json({ message: "Only providers can recommend follow-ups" });
        }
        const provider = await storage.getProviderByUserId(req.user!.id);
        if (!provider || provider.id !== appt.providerId) {
          return res.status(403).json({ message: "Access denied" });
        }
      }

      if (appt.status !== "completed") {
        return res.status(400).json({ message: "Follow-ups can only be recommended for completed appointments" });
      }

      const { note } = req.body as { note?: string };
      const apptRef = appt.appointmentNumber ? ` (${appt.appointmentNumber})` : "";
      const message = note
        ? `Your provider recommends a follow-up after your appointment${apptRef}: "${note}". Book your next visit when you're ready.`
        : `Your provider recommends scheduling a follow-up visit after your appointment${apptRef}. Click to book at your convenience.`;

      // Record the timestamp and flag on the appointment
      const pool2 = (await import("../db")).pool;
      await pool2.query(
        `UPDATE appointments SET follow_up_recommended_at = NOW(), follow_up_recommended = TRUE, updated_at = NOW() WHERE id = $1`,
        [appt.id],
      ).catch(() => {});

      await storage.createUserNotification({
        userId: appt.patientId,
        type: "appointment",
        title: "Follow-up recommended by your provider",
        message,
        data: JSON.stringify({
          _eventKey: "appointment.follow_up",
          note: note ?? null,
          appointmentRef: appt.appointmentNumber ?? null,
        }),
        isRead: false,
      } as any);

      // Track analytics (fire-and-forget)
      const { trackEvent } = await import("../services/analyticsTracker");
      trackEvent({
        eventType: "followup_scheduled",
        userId: appt.patientId,
        providerId: appt.providerId,
        metadata: { appointmentId: appt.id, triggeredBy: "provider", hasNote: !!note },
      }).catch(() => {});

          return res.json({ success: true, message: "Follow-up recommendation sent to member", followUpRecommendedAt: new Date().toISOString() });
    } catch (err: any) {
      console.error("[recommend-followup] error:", err?.message);
      return res.status(500).json({ message: err?.message || "Failed to send follow-up recommendation" });
    }
  });

  // ── Patient: Accept or reject a provider's reschedule proposal ──────────────
  // Provider uses action=propose → reschedule_proposed status, proposed time in event metadata.
  // Patient calls this endpoint to accept (→ rescheduled) or reject (→ confirmed).
  app.post("/api/appointments/:id/reschedule-response", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const bodySchema = z.object({
        accept: z.boolean(),
        reason: z.string().max(2000).optional(),
      });
      const parsed = bodySchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: "Invalid request", errors: parsed.error.errors });
      }
      const { accept, reason } = parsed.data;

      const existing = await storage.getAppointment(req.params.id);
      if (!existing) return res.status(404).json({ message: "Appointment not found" });

      // Only patient or admin can respond to a proposal
      const role = (req.user?.role ?? "patient") as string;
      let allowed = isAdminRole(role);
      if (!allowed && role === "patient") allowed = existing.patientId === req.user!.id;
      if (!allowed) return res.status(403).json({ message: "Only the member or admin can respond to a reschedule proposal." });

      if (existing.status !== "reschedule_proposed") {
        return res.status(409).json({ message: "This appointment does not have a pending reschedule proposal." });
      }

      // Find the latest "propose" event to get the proposed time from its metadata
      const events = await storage.getAppointmentEvents(existing.id);
      const proposeEvent = [...events].reverse().find((e: any) => e.action === "propose");

      let proposedTime: { date: string; startTime: string; endTime: string } | null = null;
      if (proposeEvent?.metadata) {
        try {
          const meta = JSON.parse(proposeEvent.metadata as string);
          if (meta.proposed?.date) proposedTime = meta.proposed;
        } catch { /* malformed metadata */ }
      }

      const updatesAppt: Record<string, any> = {};
      let toStatus: string;

      let paymentForResponse: Awaited<ReturnType<typeof storage.getPaymentByAppointment>> | null = null;
      let responseRefundCtx = resolveAppointmentRefundContext(existing, null);

      if (accept) {
        if (!proposedTime) {
          return res.status(422).json({ message: "Proposed time not found in appointment history. Please contact support." });
        }
        const slotValidation = await validateRescheduleSlot({
          providerId: existing.providerId,
          serviceId: (existing as any).serviceId,
          practitionerId: (existing as any).practitionerId,
          patientId: existing.patientId,
          excludeAppointmentId: existing.id,
          date: proposedTime.date,
          startTime: proposedTime.startTime,
          endTime: proposedTime.endTime,
          visitType: (existing as any).visitType,
          patientLatitude: (existing as any).patientLatitude,
          patientLongitude: (existing as any).patientLongitude,
        });
        if (!slotValidation.ok) {
          return res.status(slotValidation.status).json({ message: slotValidation.message });
        }
        toStatus = "rescheduled";
        updatesAppt.date = proposedTime.date;
        updatesAppt.startTime = proposedTime.startTime;
        updatesAppt.endTime = proposedTime.endTime;
        updatesAppt.isRescheduled = true;
        // Preserve the original date/time on the first-ever reschedule
        if (!(existing as any).isRescheduled) {
          updatesAppt.originalDate = existing.date;
          updatesAppt.originalStartTime = existing.startTime;
          updatesAppt.originalEndTime = existing.endTime;
        }
      } else {
        const seriesForResponse = await loadAppointmentSeries(existing.id);
        const seriesSessions = seriesForResponse?.sessions ?? [existing];
        const seriesRoot = seriesForResponse?.root ?? existing;
        paymentForResponse = seriesForResponse?.payment ?? (await storage.getPaymentByAppointment(existing.id));
        const seriesShares = computeSeriesSessionShares({
          sessions: seriesSessions,
          root: seriesRoot,
          payment: paymentForResponse,
        });
        const thisShare = seriesShares.perSession.get(existing.id);
        responseRefundCtx = resolveAppointmentRefundContext(seriesRoot, paymentForResponse);
        const perSessionRefundUsd = paymentForResponse
          ? Math.min(seriesShares.remainingRefundableUsd, thisShare?.paidShareUsd ?? responseRefundCtx.refundableUsd)
          : 0;
        const perSessionRefundLocal = paymentForResponse
          ? seriesShares.usdToLocal(perSessionRefundUsd)
          : 0;
        // Patient rejected the proposal → auto-cancel with full refund for this session.
        // Provider initiated the disruption so the cancel is attributed to them.
        toStatus = "cancelled_by_provider";
        updatesAppt.cancelledBy = "provider";
        updatesAppt.cancelledAt = new Date();
        updatesAppt.refundStatus = perSessionRefundLocal > 0 ? "pending" : "none";
        updatesAppt.refundAmount = formatBookingMoneyForStorage(
          perSessionRefundLocal,
          responseRefundCtx.bookingCurrency,
        );
      }

      updatesAppt.status = toStatus;

      const txRes = await storage.transitionAppointment(
        existing.id,
        updatesAppt as any,
        {
          action: "reschedule_response" as any,
          actorUserId: req.user?.id ?? null,
          actorRole: role as any,
          fromStatus: "reschedule_proposed" as any,
          toStatus: toStatus as any,
          reason: reason || (accept ? "Member accepted reschedule proposal." : "Member rejected reschedule proposal — appointment auto-cancelled with full refund."),
          reasonCode: accept ? "accepted" : "rejected",
          refundAmount: accept
            ? formatBookingMoneyForStorage(0, responseRefundCtx.bookingCurrency)
            : updatesAppt.refundAmount,
          metadata: accept && proposedTime
            ? JSON.stringify({ accepted: true, appliedTime: proposedTime })
            : JSON.stringify({ accepted: false, autoCancel: true }),
        },
      );

      if (!txRes.ok || !txRes.appointment) {
        return res.status(txRes.status).json({
          message: txRes.message || "Failed to update appointment",
          ...(txRes.allowed ? { allowed: txRes.allowed } : {}),
        });
      }

      const updated = txRes.appointment;

      // TZ Sprint — when accept applies the proposed time, update UTC timestamps (fire-and-forget).
      if (accept && proposedTime) {
        try {
          const propDate  = proposedTime.date;
          const propStart = proposedTime.startTime;
          const propEnd   = proposedTime.endTime;
          if (propDate && propStart) {
            const prov = await storage.getProvider(existing.providerId);
            if (prov) {
              const provTz = await getProviderTimezone(existing.providerId, (prov as any).userId);
              const newStartUtc = localToUTC(propDate, propStart, provTz);
              const newEndUtc   = localToUTC(propDate, propEnd || propStart, provTz);
              if (!isNaN(newStartUtc.getTime())) {
                await pool.query(
                  `UPDATE appointments SET provider_timezone=$1, start_at=$2, end_at=$3 WHERE id=$4`,
                  [provTz, newStartUtc.toISOString(), newEndUtc.toISOString(), updated.id],
                );
              }
            }
          }
        } catch (e: any) { console.warn("[reschedule-response] TZ update failed (non-fatal):", e?.message); }
      }

      const providerWithUser = await storage.getProviderWithUser(existing.providerId).catch(() => null);

      // When rejected: issue a full allocation-aware refund for this session.
      let refundedAmountUsd = 0;
      let refundedLocalAmount = 0;
      let responseRefundBreakdown: RefundBreakdown | null = null;
      let responseRefundStatus: string = (updated as any).refundStatus ?? "none";
      if (!accept) {
        try {
          if (paymentForResponse) {
            const seriesForRefund = await loadAppointmentSeries(existing.id);
            const seriesSessions = seriesForRefund?.sessions ?? [existing];
            const seriesRoot = seriesForRefund?.root ?? existing;
            const seriesShares = computeSeriesSessionShares({
              sessions: seriesSessions,
              root: seriesRoot,
              payment: paymentForResponse,
            });
            const thisShare = seriesShares.perSession.get(existing.id);
            const toRefundUsd = Math.min(
              seriesShares.remainingRefundableUsd,
              thisShare?.paidShareUsd ?? responseRefundCtx.refundableUsd,
            );
            if (toRefundUsd > 0) {
              const refundRes = await refundAppointmentPayment({
                paymentId: paymentForResponse.id,
                amountUsd: toRefundUsd,
                reason: "Reschedule proposal rejected",
                idempotencyKey: `appointment:${existing.id}:reject-reschedule-refund`,
              });
              responseRefundBreakdown = (refundRes as any)?.refundBreakdown ?? null;
              refundedAmountUsd = toRefundUsd;
              refundedLocalAmount = seriesShares.usdToLocal(toRefundUsd);
              responseRefundStatus = "processed";
              await db
                .update(appointments)
                .set({
                  refundStatus: "processed",
                  refundAmount: formatBookingMoneyForStorage(refundedLocalAmount, responseRefundCtx.bookingCurrency),
                } as any)
                .where(eq(appointments.id, existing.id));
            } else {
              responseRefundStatus = "none";
              await db
                .update(appointments)
                .set({
                  refundStatus: "none",
                  refundAmount: formatBookingMoneyForStorage(0, responseRefundCtx.bookingCurrency),
                } as any)
                .where(eq(appointments.id, existing.id));
            }
          }
          // Free the time slot — try by ID first, fall back to coordinates.
          if (updated.timeSlotId) {
            storage.updateTimeSlot(updated.timeSlotId, { isBooked: false }).catch((e: any) =>
              console.error("[reschedule-response] slot free by id failed:", e?.message),
            );
          } else if (updated.providerId && updated.date && updated.startTime) {
            pool.query(
              `UPDATE time_slots SET is_booked = false, version = version + 1
               WHERE provider_id = $1 AND date::date = $2::date AND start_time = $3 AND is_booked = true`,
              [updated.providerId, updated.date, updated.startTime],
            ).catch((e: any) =>
              console.error("[reschedule-response] slot free by coords failed:", e?.message),
            );
          }
          notifyWaitlistForFreedSlot({
            providerId: updated.providerId,
            date: updated.date,
            startTime: updated.startTime,
            endTime: updated.endTime,
          }).catch((e: any) => console.error("[reschedule-response] waitlist notify failed:", e));
        } catch (refundErr) {
          console.error("[reschedule-response] refund processing failed:", refundErr);
          responseRefundStatus = "failed";
          await db
            .update(appointments)
            .set({ refundStatus: "failed" } as any)
            .where(eq(appointments.id, existing.id))
            .catch(() => {});
        }
      }

      // Multi-channel dispatch — notify.appointmentRescheduled/Cancelled already creates
      // the in-app notification via dispatchNotification. Direct createUserNotification
      // calls here would duplicate the in-app entry for both parties.
      if (accept && proposedTime) {
        notify.appointmentRescheduled(updated.patientId, {
          date: proposedTime.date, time: proposedTime.startTime, appointmentId: updated.id,
        }).catch(err => console.error("[notify] reschedule-accepted patient", err));
        if (providerWithUser?.userId) {
          notify.appointmentRescheduled(providerWithUser.userId, {
            date: proposedTime.date, time: proposedTime.startTime, appointmentId: updated.id,
          }).catch(err => console.error("[notify] reschedule-accepted provider", err));
        }
      } else if (!accept) {
        notify.appointmentCancelled(existing.patientId, {
          date: existing.date, time: existing.startTime ?? "", appointmentId: existing.id,
        }).catch(err => console.error("[notify] reschedule-rejected cancel patient", err));
        if (providerWithUser?.userId) {
          notify.appointmentCancelled(providerWithUser.userId, {
            date: existing.date, time: existing.startTime ?? "", appointmentId: existing.id,
          }).catch(err => console.error("[notify] reschedule-rejected cancel provider", err));
        }
        // Notify patient about refund if one was issued (appointment.cancelled email doesn't mention refund)
        if (refundedAmountUsd > 0) {
          const patient = await storage.getUser(existing.patientId).catch(() => undefined);
          const _rrRates = await getRates();
          const _rrCurr = String(
            (patient as any)?.preferredCurrency || countryCurrency((existing as any).countryCode),
          ).toUpperCase();
          const _rrFormatted = _rrCurr === responseRefundCtx.bookingCurrency
            ? formatLocal(refundedLocalAmount, responseRefundCtx.bookingCurrency)
            : formatSync(refundedAmountUsd, _rrCurr, _rrRates);
          const actualDest: RefundDestination =
            responseRefundBreakdown?.destination && responseRefundBreakdown.destination !== "none"
              ? responseRefundBreakdown.destination
              : responseRefundCtx.refundDestination;
          notify.paymentRefunded(existing.patientId, {
            formattedAmount: _rrFormatted,
            appointmentId: existing.id,
            method: formatRefundDestinationLabel(actualDest),
          }).catch(err => console.error("[notify] reschedule-rejected refund", err));
        }
      }

      if (!accept) {
        (updated as any).refundStatus = responseRefundStatus;
        if (responseRefundStatus === "processed") {
          (updated as any).refundAmount = formatBookingMoneyForStorage(refundedLocalAmount, responseRefundCtx.bookingCurrency);
        } else if (responseRefundStatus === "none") {
          (updated as any).refundAmount = formatBookingMoneyForStorage(0, responseRefundCtx.bookingCurrency);
        }
      }

      const rrDestination: RefundDestination =
        responseRefundBreakdown?.destination && responseRefundBreakdown.destination !== "none"
          ? responseRefundBreakdown.destination
          : (refundedAmountUsd > 0 ? responseRefundCtx.refundDestination : "none");

      return res.json({
        appointment: updated,
        event: txRes.event,
        accepted: accept,
        refund: {
          amount: refundedLocalAmount,
          amountUsd: refundedAmountUsd,
          currency: responseRefundCtx.bookingCurrency,
          displayCurrency: responseRefundCtx.bookingCurrency,
          status: responseRefundStatus,
          method: rrDestination,
          paymentMethod: responseRefundCtx.paymentMethod,
          breakdown: responseRefundBreakdown,
        },
      });
    } catch (err: any) {
      console.error("[POST /api/appointments/:id/reschedule-response] error:", err);
      return res.status(500).json({ message: "Failed to process reschedule response" });
    }
  });

  // ── Admin: Retry failed invoice + earnings for a completed appointment ───────
  // Idempotent — both operations are guarded against double-execution.
  app.post("/api/admin/appointments/:id/retry-completion", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      if (!isAdminRole(req.user?.role)) {
        return res.status(403).json({ message: "Admin access required" });
      }
      const appt = await storage.getAppointment(req.params.id);
      if (!appt) return res.status(404).json({ message: "Appointment not found" });
      if (appt.status !== "completed") {
        return res.status(400).json({ message: "Only completed appointments can have invoice/earnings retried." });
      }
      const results: { invoice: string; earnings: string } = { invoice: "", earnings: "" };
      try {
        const inv = await createInvoiceForAppointment(req.params.id);
        results.invoice = inv.created ? `Created ${inv.invoiceNumber}` : "Already exists";
      } catch (invErr: any) {
        results.invoice = `Failed: ${invErr.message}`;
      }
      try {
        await storage.recordProviderEarning(req.params.id);
        results.earnings = "Recorded (idempotent)";
      } catch (earnErr: any) {
        results.earnings = `Failed: ${earnErr.message}`;
      }
      return res.json({ success: true, appointmentId: req.params.id, results });
    } catch (err: any) {
      console.error("[POST /api/admin/appointments/:id/retry-completion] error:", err);
      return res.status(500).json({ message: "Failed to retry completion" });
    }
  });

  // ============ WALLET ROUTES ============

  // Admin: list all wallets with the owning user.
  // Country admins only see wallets whose owner belongs to their country.
  registerAppointmentWaitlistRoutes(app);
  registerAppointmentResourcesRoutes(app);
}
