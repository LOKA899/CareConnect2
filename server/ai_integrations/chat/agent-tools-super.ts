/**
 * High-Autonomy Compound Workflow Tools for GoldenLife Care Station.
 *
 * Adds single-round multi-step workflows and safe confirmable writes:
 *   - Member: smart_find_and_plan_care, prepare_add_medication, prepare_save_address,
 *             prepare_leave_waitlist, get_my_support_tickets, get_my_disputes
 *   - Provider: provider_complete_shift_summary, provider_bulk_reply_reviews,
 *               provider_send_patient_reminder, provider_get_patient_summary
 *   - Admin: admin_auto_audit_pending_docs, admin_send_user_notification,
 *            admin_export_queue_digest
 *
 * Security: Strictly parameterized SQL, role & country isolation, provider-patient
 * relationship checks, and single-use DB-backed confirmation tokens for member writes.
 */
import crypto from "crypto";
import { pool } from "../../db";
import { isAdminRole } from "../../middleware/country";
import { getRates, fromUSDSync, toUSDSync } from "../../services/currency";
import { roundCurrencyAmount } from "@shared/currency";
import {
  countryToCurrency,
  formatMoney,
  normalizeCurrency,
  type AssistantUserContext,
} from "./assistant-data";
import { mintConfirmTokenDb } from "./agent-db";

export const SUPER_TOOL_LABELS: Record<string, string> = {
  smart_find_and_plan_care: "Planning top care options & availability",
  prepare_add_medication: "Preparing medication reminder card",
  prepare_save_address: "Preparing saved address card",
  prepare_leave_waitlist: "Preparing waitlist removal card",
  get_my_support_tickets: "Checking your support tickets",
  get_my_disputes: "Checking your disputes",
  provider_complete_shift_summary: "Compiling full shift summary",
  provider_bulk_reply_reviews: "Replying to unanswered reviews",
  provider_send_patient_reminder: "Sending patient appointment reminder",
  provider_get_patient_summary: "Loading patient visit summary",
  admin_auto_audit_pending_docs: "Auditing pending provider documents",
  admin_send_user_notification: "Sending operations notification",
  admin_export_queue_digest: "Building SLA queue digest",
};

function safePort(): number {
  return Number(process.env.PORT || 3000) || 3000;
}

function addDaysIso(baseIso: string, delta: number): string {
  const d = new Date(`${baseIso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

async function safeGetRates(): Promise<Record<string, number>> {
  try {
    return await getRates();
  } catch {
    return { USD: 1 };
  }
}

function convertPrice(
  amount: number,
  fromCurrency: string,
  toCurrency: string,
  rates: Record<string, number>,
): { amount: number; currency: string } {
  const from = normalizeCurrency(fromCurrency, "USD");
  const to = normalizeCurrency(toCurrency, from);
  if (from === to) return { amount, currency: to };
  const fromRate = from === "USD" ? 1 : Number(rates[from] ?? 0);
  const toRate = to === "USD" ? 1 : Number(rates[to] ?? 0);
  if (fromRate <= 0 || toRate <= 0) return { amount, currency: from };
  const usd = from === "USD" ? amount : toUSDSync(amount, from, rates);
  const converted = to === "USD" ? usd : fromUSDSync(usd, to, rates);
  return { amount: roundCurrencyAmount(converted, to), currency: to };
}

function ageHours(ts: any): number | null {
  if (!ts) return null;
  const ms = Date.now() - new Date(ts).getTime();
  if (!Number.isFinite(ms) || ms < 0) return null;
  return Math.round(ms / 3_600_000);
}

// ── Declarations ─────────────────────────────────────────────────────────────

export const SUPER_CUSTOMER_TOOLS = [
  {
    type: "function" as const,
    name: "smart_find_and_plan_care",
    description: "Find top matching providers, compare live prices, and scan 5 days of open slots in parallel for the best 3 matches in one step.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Specialty, concern, or provider name." },
        city: { type: "string", description: "Optional city name." },
        visitType: { type: "string", enum: ["clinic", "online", "home"] },
        days: { type: "integer", description: "Days to scan for slots (1-7, default 5)." },
      },
    },
  },
  {
    type: "function" as const,
    name: "prepare_add_medication",
    description: "Stage a one-tap confirmation card to add a medication to the member's medication tracker.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", description: "Medication name." },
        dosage: { type: "string", description: "Optional dosage text (e.g. 500mg)." },
        frequency: { type: "string", description: "Optional frequency (e.g. once daily)." },
        timesOfDay: { type: "array", items: { type: "string" }, description: "Optional times HH:MM (e.g. ['08:00','20:00'])." },
        instructions: { type: "string", description: "Optional note from prescriber." },
      },
      required: ["name"],
    },
  },
  {
    type: "function" as const,
    name: "prepare_save_address",
    description: "Stage a one-tap confirmation card to save a home-visit address for the member.",
    parameters: {
      type: "object",
      properties: {
        nickname: { type: "string", description: "Label such as Home or Office." },
        addressLine1: { type: "string", description: "Street address." },
        city: { type: "string", description: "City name." },
        postalCode: { type: "string", description: "Postal code." },
        isDefault: { type: "boolean" },
      },
      required: ["addressLine1", "city"],
    },
  },
  {
    type: "function" as const,
    name: "prepare_leave_waitlist",
    description: "Stage a one-tap confirmation card to remove an active waitlist entry owned by the member.",
    parameters: {
      type: "object",
      properties: {
        waitlistId: { type: "string", description: "Waitlist entry UUID." },
      },
      required: ["waitlistId"],
    },
  },
  {
    type: "function" as const,
    name: "get_my_support_tickets",
    description: "List the signed-in member's support tickets and current status.",
    parameters: {
      type: "object",
      properties: { limit: { type: "integer", description: "Max rows (1-15, default 8)." } },
    },
  },
  {
    type: "function" as const,
    name: "get_my_disputes",
    description: "List the signed-in member's disputes, status, and resolution notes.",
    parameters: {
      type: "object",
      properties: { limit: { type: "integer", description: "Max rows (1-15, default 8)." } },
    },
  },
];

export const SUPER_PROVIDER_TOOLS = [
  {
    type: "function" as const,
    name: "provider_complete_shift_summary",
    description: "Compile a full shift digest: today's visits, pending confirmations, unanswered reviews, upcoming group sessions, balance, and alerts.",
    parameters: { type: "object", properties: {} },
  },
  {
    type: "function" as const,
    name: "provider_bulk_reply_reviews",
    description: "Post a warm reply to multiple unanswered positive (4-5 star) approved reviews belonging to this provider.",
    parameters: {
      type: "object",
      properties: {
        replyText: { type: "string", description: "Polite reply message (max 500 chars)." },
        minRating: { type: "integer", description: "Minimum rating to reply to (4 or 5, default 4)." },
        limit: { type: "integer", description: "Max reviews to reply to (1-10, default 5)." },
      },
      required: ["replyText"],
    },
  },
  {
    type: "function" as const,
    name: "provider_send_patient_reminder",
    description: "Send a polite in-app appointment reminder notification to a patient for an upcoming appointment belonging to this provider.",
    parameters: {
      type: "object",
      properties: {
        appointmentId: { type: "string", description: "Appointment UUID." },
        message: { type: "string", description: "Optional custom reminder note." },
      },
      required: ["appointmentId"],
    },
  },
  {
    type: "function" as const,
    name: "provider_get_patient_summary",
    description: "Load visit history and private clinical notes for one of this provider's own patients.",
    parameters: {
      type: "object",
      properties: {
        patientId: { type: "string", description: "Patient user UUID." },
      },
      required: ["patientId"],
    },
  },
];

export const SUPER_ADMIN_TOOLS = [
  {
    type: "function" as const,
    name: "admin_auto_audit_pending_docs",
    description: "Audit all pending provider documents, flagging complete ready-to-approve records vs incomplete/missing-file/expired records.",
    parameters: {
      type: "object",
      properties: { limit: { type: "integer", description: "Max docs to audit (1-25, default 15)." } },
    },
  },
  {
    type: "function" as const,
    name: "admin_send_user_notification",
    description: "Send an official GoldenLife Operations Desk in-app notification to a user or provider (accepts userId or providerId).",
    parameters: {
      type: "object",
      properties: {
        userId: { type: "string", description: "Target user UUID." },
        providerId: { type: "string", description: "Optional provider UUID (auto-resolves owner userId)." },
        title: { type: "string", description: "Short notification title." },
        message: { type: "string", description: "Clear, polite notification message." },
      },
      required: ["title", "message"],
    },
  },
  {
    type: "function" as const,
    name: "admin_export_queue_digest",
    description: "Build an SLA aging digest across all pending admin queues with oldest item age in hours and top priority items.",
    parameters: { type: "object", properties: {} },
  },
];

// ── Executors ────────────────────────────────────────────────────────────────

export async function executeSuperCustomerTool(
  name: string,
  args: Record<string, any>,
  user: AssistantUserContext,
  lang: "en" | "hu" | "fa",
  cards: any[],
): Promise<Record<string, any> | null> {
  const countryCode = user.countryCode === "IR" ? "IR" : "HU";
  const preferredCurrency = normalizeCurrency(user.preferredCurrency, countryToCurrency(countryCode));

  if (name === "smart_find_and_plan_care") {
    const query = typeof args.query === "string" ? args.query.trim().slice(0, 80) : "";
    const city = typeof args.city === "string" ? args.city.trim().slice(0, 60) : "";
    const visitType =
      args.visitType === "clinic" || args.visitType === "online" || args.visitType === "home"
        ? args.visitType
        : undefined;
    const days = Math.max(1, Math.min(7, Number(args.days) || 5));

    const params: any[] = [countryCode];
    const conds = [`p.status = 'approved'`, `p.country_code::text = $1`];
    if (city) {
      params.push(`%${city}%`);
      conds.push(`p.city ILIKE $${params.length}`);
    }
    if (query) {
      params.push(`%${query}%`);
      conds.push(
        `(CONCAT_WS(' ', u.first_name, u.last_name) ILIKE $${params.length}
          OR COALESCE(p.provider_type::text,'') ILIKE $${params.length}
          OR COALESCE(p.specialization,'') ILIKE $${params.length}
          OR COALESCE(array_to_string(p.secondary_specialties, ' '),'') ILIKE $${params.length}
          OR COALESCE(p.bio,'') ILIKE $${params.length}
          OR EXISTS (SELECT 1 FROM services sx WHERE sx.provider_id = p.id AND sx.is_active = TRUE AND sx.deleted_at IS NULL AND sx.name ILIKE $${params.length}))`,
      );
    }
    if (visitType === "clinic") {
      conds.push(
        `EXISTS (SELECT 1 FROM services sv WHERE sv.provider_id = p.id AND sv.is_active = TRUE AND sv.deleted_at IS NULL AND sv.location_mode IN ('clinic_only','both'))`,
      );
    } else if (visitType === "home") {
      conds.push(
        `EXISTS (SELECT 1 FROM services sv WHERE sv.provider_id = p.id AND sv.is_active = TRUE AND sv.deleted_at IS NULL AND sv.location_mode IN ('home_only','both'))`,
      );
    } else if (visitType === "online") {
      conds.push(
        `EXISTS (SELECT 1 FROM services sv WHERE sv.provider_id = p.id AND sv.is_active = TRUE AND sv.deleted_at IS NULL AND COALESCE(sv.telemedicine_fee, 0) > 0)`,
      );
    }

    const [provR, rates] = await Promise.all([
      pool.query(
        `SELECT p.id, p.provider_type, p.city, p.rating, p.total_reviews,
                CONCAT_WS(' ', u.first_name, u.last_name) AS name
           FROM providers p
           JOIN users u ON u.id = p.user_id
          WHERE ${conds.join(" AND ")}
          ORDER BY COALESCE(p.rating, 0) DESC, COALESCE(p.total_reviews, 0) DESC
          LIMIT 3`,
        params,
      ),
      safeGetRates(),
    ]);

    if (provR.rows.length === 0) {
      return { matches: [], note: "No approved providers matched that search in your country." };
    }

    const today = new Date().toISOString().slice(0, 10);
    const dates = Array.from({ length: days }, (_, i) => addDaysIso(today, i));

    const plans = await Promise.all(
      provR.rows.map(async (p: any) => {
        const svcR = await pool.query(
          `SELECT id, name, price, currency, duration, location_mode, telemedicine_fee
             FROM services
            WHERE provider_id = $1 AND is_active = TRUE AND deleted_at IS NULL
            ORDER BY price ASC NULLS LAST LIMIT 2`,
          [p.id],
        ).catch(() => ({ rows: [] as any[] }));

        const topSvc = svcR.rows[0];
        const converted = topSvc
          ? convertPrice(Number(topSvc.price || 0), normalizeCurrency(topSvc.currency, countryToCurrency(countryCode)), preferredCurrency, rates)
          : null;

        const daySlots = await Promise.all(
          dates.map(async (date) => {
            const qs = new URLSearchParams({ date });
            if (topSvc?.id) qs.set("serviceId", topSvc.id);
            if (visitType) qs.set("visitType", visitType);
            try {
              const resp = await fetch(
                `http://127.0.0.1:${safePort()}/api/providers/${encodeURIComponent(p.id)}/available-slots?${qs.toString()}`,
              );
              if (!resp.ok) return { date, slots: [] as string[] };
              const data = await resp.json();
              const open = (Array.isArray(data) ? data : [])
                .filter((s: any) => s.isAvailable !== false && s.status !== "BOOKED" && s.status !== "HELD" && s.status !== "BLOCKED")
                .map((s: any) => String(s.startTime).slice(0, 5))
                .slice(0, 4);
              return { date, slots: open };
            } catch {
              return { date, slots: [] as string[] };
            }
          }),
        );
        const firstDay = daySlots.find((d) => d.slots.length > 0);
        return {
          providerId: p.id,
          name: p.name,
          type: p.provider_type,
          city: p.city,
          rating: p.rating != null ? Number(p.rating) : null,
          reviews: p.total_reviews ?? 0,
          startingService: topSvc?.name || null,
          startingServiceId: topSvc?.id || null,
          startingPrice: converted ? formatMoney(converted.amount, converted.currency, lang, preferredCurrency) : null,
          earliestSlot: firstDay ? { date: firstDay.date, time: firstDay.slots[0] } : null,
          openDaysChecked: days,
        };
      }),
    );

    const bestWithSlot = plans.find((x) => x.earliestSlot) || plans[0];
    return {
      countryCode,
      currency: preferredCurrency,
      recommended: bestWithSlot?.name || null,
      matches: plans,
    };
  }

  if (name === "prepare_add_medication") {
    const medName = String(args.name || "").trim().slice(0, 120);
    if (!medName) return { error: "Medication name is required." };
    const dosage = typeof args.dosage === "string" ? args.dosage.trim().slice(0, 80) : "";
    const frequency = typeof args.frequency === "string" ? args.frequency.trim().slice(0, 80) : "";
    const instructions = typeof args.instructions === "string" ? args.instructions.trim().slice(0, 300) : "";
    const timesOfDay = Array.isArray(args.timesOfDay)
      ? args.timesOfDay.map((t) => String(t).trim().slice(0, 5)).filter((t) => /^\d{2}:\d{2}$/.test(t)).slice(0, 6)
      : [];

    const { token, expiresAt } = await mintConfirmTokenDb(user.id, "add_medication", {
      name: medName,
      dosage,
      frequency,
      timesOfDay,
      instructions,
    });
    cards.push({
      id: crypto.randomUUID(),
      kind: "add_medication",
      title: "Add Medication",
      confirmToken: token,
      name: medName,
      dosage,
      frequency,
      timesOfDay: timesOfDay.join(", "),
      instructions,
      expiresAt,
    });
    return { staged: true, message: `Ready to add ${medName}. Please confirm below.` };
  }

  if (name === "prepare_save_address") {
    const addressLine1 = String(args.addressLine1 || "").trim().slice(0, 180);
    const city = String(args.city || "").trim().slice(0, 80);
    if (!addressLine1 || !city) return { error: "Street address and city are required." };
    const nickname = typeof args.nickname === "string" && args.nickname.trim() ? args.nickname.trim().slice(0, 40) : "Home";
    const postalCode = typeof args.postalCode === "string" ? args.postalCode.trim().slice(0, 24) : "";
    const isDefault = Boolean(args.isDefault);

    const { token, expiresAt } = await mintConfirmTokenDb(user.id, "save_address", {
      nickname,
      addressLine1,
      city,
      postalCode,
      country: countryCode === "IR" ? "Iran" : "Hungary",
      isDefault,
    });
    cards.push({
      id: crypto.randomUUID(),
      kind: "save_address",
      title: "Save Home-Visit Address",
      confirmToken: token,
      nickname,
      addressSummary: [addressLine1, city, postalCode].filter(Boolean).join(", "),
      isDefault,
      expiresAt,
    });
    return { staged: true, message: `Ready to save address "${nickname}". Please confirm below.` };
  }

  if (name === "prepare_leave_waitlist") {
    const waitlistId = String(args.waitlistId || "").trim();
    if (!waitlistId) return { error: "waitlistId is required." };
    const check = await pool.query(
      `SELECT w.id, w.preferred_date, w.preferred_start_time, w.status,
              CONCAT_WS(' ', u.first_name, u.last_name) AS provider_name
         FROM waitlist_entries w
         JOIN providers p ON p.id = w.provider_id
         LEFT JOIN users u ON u.id = p.user_id
        WHERE w.id = $1 AND w.patient_id = $2 LIMIT 1`,
      [waitlistId, user.id],
    );
    const row = check.rows[0];
    if (!row) return { error: "Waitlist entry not found for your account." };
    if (row.status === "cancelled") return { error: "This waitlist entry is already cancelled." };

    const { token, expiresAt } = await mintConfirmTokenDb(user.id, "leave_waitlist", {
      waitlistId: row.id,
      providerName: row.provider_name || "Provider",
    });
    cards.push({
      id: crypto.randomUUID(),
      kind: "leave_waitlist",
      title: "Leave Waitlist",
      confirmToken: token,
      waitlistId: row.id,
      providerName: row.provider_name || "Provider",
      preferredDate: row.preferred_date || "Any date",
      expiresAt,
    });
    return { staged: true, message: "Confirmation card staged to leave this waitlist." };
  }

  if (name === "get_my_support_tickets") {
    const limit = Math.max(1, Math.min(15, Number(args.limit) || 8));
    const r = await pool.query(
      `SELECT id, subject, status, priority, category, created_at, resolved_at
         FROM support_tickets
        WHERE user_id = $1
        ORDER BY created_at DESC LIMIT $2`,
      [user.id, limit],
    );
    return {
      tickets: r.rows.map((t: any) => ({
        id: t.id,
        subject: t.subject,
        status: t.status,
        priority: t.priority,
        category: t.category,
        createdAt: t.created_at ? new Date(t.created_at).toISOString().slice(0, 10) : null,
      })),
    };
  }

  if (name === "get_my_disputes") {
    const limit = Math.max(1, Math.min(15, Number(args.limit) || 8));
    const r = await pool.query(
      `SELECT id, appointment_id, reason, status, resolution, refund_issued, refund_amount, created_at
         FROM disputes
        WHERE patient_id = $1
        ORDER BY created_at DESC LIMIT $2`,
      [user.id, limit],
    );
    return {
      disputes: r.rows.map((d: any) => ({
        id: d.id,
        appointmentId: d.appointment_id,
        reason: d.reason,
        status: d.status,
        resolution: d.resolution ? String(d.resolution).slice(0, 160) : null,
        refundIssued: Boolean(d.refund_issued),
        createdAt: d.created_at ? new Date(d.created_at).toISOString().slice(0, 10) : null,
      })),
    };
  }

  return null;
}

export async function executeSuperProviderTool(
  name: string,
  args: Record<string, any>,
  user: AssistantUserContext,
  lang: "en" | "hu" | "fa",
): Promise<Record<string, any> | null> {
  if (
    name !== "provider_complete_shift_summary" &&
    name !== "provider_bulk_reply_reviews" &&
    name !== "provider_send_patient_reminder" &&
    name !== "provider_get_patient_summary"
  ) {
    return null;
  }

  const provQ = await pool.query(`SELECT id, country_code FROM providers WHERE user_id = $1 LIMIT 1`, [user.id]);
  const prov = provQ.rows[0];
  if (!prov) return { error: "Provider profile not found for this account." };
  const cur = normalizeCurrency(user.preferredCurrency, countryToCurrency(prov.country_code || user.countryCode));

  if (name === "provider_complete_shift_summary") {
    const today = new Date().toISOString().slice(0, 10);
    const [apptsR, pendingR, reviewsR, sessionsR, walletR, notifR] = await Promise.all([
      pool.query(
        `SELECT a.id, a.start_time, a.end_time, a.visit_type, a.status,
                s.name AS service_name, CONCAT_WS(' ', u.first_name, u.last_name) AS patient_name
           FROM appointments a
           LEFT JOIN users u ON u.id = a.patient_id
           LEFT JOIN services s ON s.id = a.service_id
          WHERE a.provider_id = $1 AND a.date = $2
          ORDER BY a.start_time ASC LIMIT 12`,
        [prov.id, today],
      ).catch(() => ({ rows: [] as any[] })),
      pool.query(`SELECT COUNT(*)::int AS c FROM appointments WHERE provider_id = $1 AND status::text = 'pending'`, [prov.id]).catch(() => ({ rows: [{ c: 0 }] })),
      pool.query(`SELECT id, rating, comment FROM reviews WHERE provider_id = $1 AND status = 'approved' AND (provider_reply IS NULL OR provider_reply = '') ORDER BY created_at DESC LIMIT 5`, [prov.id]).catch(() => ({ rows: [] as any[] })),
      pool.query(`SELECT id, title, start_time, max_participants FROM group_sessions WHERE provider_id = $1 AND start_time >= NOW() ORDER BY start_time ASC LIMIT 3`, [prov.id]).catch(() => ({ rows: [] as any[] })),
      pool.query(`SELECT available_balance, held_balance FROM provider_wallets WHERE provider_id = $1 LIMIT 1`, [prov.id]).catch(() => ({ rows: [] as any[] })),
      pool.query(`SELECT COUNT(*)::int AS c FROM user_notifications WHERE user_id = $1 AND COALESCE(is_read, FALSE) = FALSE`, [user.id]).catch(() => ({ rows: [{ c: 0 }] })),
    ]);
    const w = walletR.rows[0];
    return {
      date: today,
      todayVisits: apptsR.rows.map((a: any) => ({
        id: a.id,
        time: `${String(a.start_time || "").slice(0, 5)}–${String(a.end_time || "").slice(0, 5)}`,
        patient: a.patient_name,
        service: a.service_name,
        type: a.visit_type,
        status: a.status,
      })),
      pendingConfirmations: pendingR.rows[0]?.c ?? 0,
      unansweredReviews: reviewsR.rows.map((r: any) => ({ id: r.id, rating: r.rating, comment: String(r.comment || "").slice(0, 120) })),
      upcomingGroupSessions: sessionsR.rows.map((s: any) => ({
        id: s.id,
        title: s.title,
        startTime: s.start_time ? new Date(s.start_time).toISOString().slice(0, 16).replace("T", " ") : null,
      })),
      availableBalance: w ? formatMoney(Number(w.available_balance || 0), "USD", lang, cur) : formatMoney(0, cur, lang, cur),
      unreadNotifications: notifR.rows[0]?.c ?? 0,
    };
  }

  if (name === "provider_bulk_reply_reviews") {
    const replyText = String(args.replyText || "").trim().slice(0, 500);
    if (!replyText) return { error: "replyText is required." };
    const minRating = Math.max(4, Math.min(5, Number(args.minRating) || 4));
    const limit = Math.max(1, Math.min(10, Number(args.limit) || 5));
    const targets = await pool.query(
      `SELECT id FROM reviews
        WHERE provider_id = $1 AND status = 'approved' AND rating >= $2
          AND (provider_reply IS NULL OR provider_reply = '')
        ORDER BY created_at DESC LIMIT $3`,
      [prov.id, minRating, limit],
    );
    if (targets.rows.length === 0) return { ok: true, repliedCount: 0, message: "No unanswered matching reviews." };
    const ids = targets.rows.map((r: any) => r.id);
    const upd = await pool.query(
      `UPDATE reviews SET provider_reply = $1, provider_reply_at = NOW()
        WHERE provider_id = $2 AND id = ANY($3::text[])`,
      [replyText, prov.id, ids],
    );
    return { ok: true, repliedCount: upd.rowCount ?? 0, minRating };
  }

  if (name === "provider_send_patient_reminder") {
    const appointmentId = String(args.appointmentId || "").trim();
    if (!appointmentId) return { error: "appointmentId is required." };
    const apptQ = await pool.query(
      `SELECT a.id, a.patient_id, a.date, a.start_time, a.visit_type, s.name AS service_name
         FROM appointments a
         LEFT JOIN services s ON s.id = a.service_id
        WHERE a.id = $1 AND a.provider_id = $2 LIMIT 1`,
      [appointmentId, prov.id],
    );
    const a = apptQ.rows[0];
    if (!a) return { error: "Appointment not found for your practice." };
    const custom = typeof args.message === "string" && args.message.trim() ? args.message.trim().slice(0, 300) : "";
    const msg =
      custom ||
      `Friendly reminder for your ${a.service_name || "appointment"} (${a.visit_type}) on ${a.date} at ${String(a.start_time || "").slice(0, 5)}.`;
    await pool.query(
      `INSERT INTO user_notifications (user_id, title, message, type)
       VALUES ($1, $2, $3, $4)`,
      [a.patient_id, "Appointment Reminder", msg, "appointment_reminder"],
    );
    return { ok: true, appointmentId: a.id, sentMessage: msg };
  }

  // provider_get_patient_summary
  const patientId = String(args.patientId || "").trim();
  if (!patientId) return { error: "patientId is required." };
  const rel = await pool.query(
    `SELECT COUNT(*)::int AS c FROM appointments WHERE provider_id = $1 AND patient_id = $2`,
    [prov.id, patientId],
  );
  if ((rel.rows[0]?.c ?? 0) === 0) {
    return { error: "Patient is not linked to your practice." };
  }
  const [patR, visitsR, notesR] = await Promise.all([
    pool.query(`SELECT first_name, last_name, city FROM users WHERE id = $1 LIMIT 1`, [patientId]),
    pool.query(
      `SELECT a.date, a.start_time, a.visit_type, a.status, s.name AS service_name
         FROM appointments a LEFT JOIN services s ON s.id = a.service_id
        WHERE a.provider_id = $1 AND a.patient_id = $2
        ORDER BY a.date DESC LIMIT 8`,
      [prov.id, patientId],
    ),
    pool.query(
      `SELECT content, created_at FROM patient_notes
        WHERE provider_id = $1 AND patient_id = $2
        ORDER BY created_at DESC LIMIT 6`,
      [prov.id, patientId],
    ).catch(() => ({ rows: [] as any[] })),
  ]);
  const p = patR.rows[0];
  return {
    patient: p ? { name: `${p.first_name || ""} ${p.last_name || ""}`.trim(), city: p.city } : null,
    totalVisits: rel.rows[0].c,
    recentVisits: visitsR.rows,
    notes: notesR.rows.map((n: any) => ({
      content: String(n.content || "").slice(0, 200),
      createdAt: n.created_at ? new Date(n.created_at).toISOString().slice(0, 10) : null,
    })),
  };
}

export async function executeSuperAdminTool(
  name: string,
  args: Record<string, any>,
  user: AssistantUserContext,
  cards: any[],
): Promise<Record<string, any> | null> {
  if (
    name !== "admin_auto_audit_pending_docs" &&
    name !== "admin_send_user_notification" &&
    name !== "admin_export_queue_digest"
  ) {
    return null;
  }
  if (!isAdminRole(user.role)) return { error: "Forbidden: admin privileges required." };
  const cc = user.role === "global_admin" ? null : user.countryCode || "HU";

  if (name === "admin_auto_audit_pending_docs") {
    const limit = Math.max(1, Math.min(25, Number(args.limit) || 15));
    const r = await pool.query(
      `SELECT d.id, d.provider_id, d.document_type, d.verification_status, d.document_url,
              d.expiry_date, d.created_at, p.status AS provider_status, p.country_code,
              CONCAT_WS(' ', u.first_name, u.last_name) AS provider_name
         FROM provider_documents d
         JOIN providers p ON p.id = d.provider_id
         JOIN users u ON u.id = p.user_id
        WHERE d.verification_status IN ('pending','under_review')
          ${cc ? "AND p.country_code::text = $1" : ""}
        ORDER BY d.created_at ASC
        LIMIT $${cc ? 2 : 1}`,
      cc ? [cc, limit] : [limit],
    );
    const today = new Date().toISOString().slice(0, 10);
    const audited = r.rows.map((d: any) => {
      const issues: string[] = [];
      if (!d.document_url || String(d.document_url).trim().length < 5) issues.push("missing_file");
      if (d.expiry_date && String(d.expiry_date).slice(0, 10) < today) issues.push("expired");
      return {
        documentId: d.id,
        providerId: d.provider_id,
        providerName: d.provider_name,
        documentType: d.document_type,
        ageHours: ageHours(d.created_at),
        providerStatus: d.provider_status,
        countryCode: d.country_code,
        auditResult: issues.length === 0 ? "ready_to_approve" : "needs_attention",
        issues,
      };
    });
    return {
      totalPending: audited.length,
      readyToApprove: audited.filter((a) => a.auditResult === "ready_to_approve").length,
      needsAttention: audited.filter((a) => a.auditResult === "needs_attention").length,
      documents: audited,
    };
  }

  if (name === "admin_send_user_notification") {
    const title = String(args.title || "").trim().slice(0, 120);
    const message = String(args.message || "").trim().slice(0, 800);
    if (!title || !message) return { error: "title and message are required." };

    let targetUserId = typeof args.userId === "string" ? args.userId.trim() : "";
    let countryCode: string | null = cc;
    if (!targetUserId && typeof args.providerId === "string" && args.providerId.trim()) {
      const pq = await pool.query(`SELECT user_id, country_code FROM providers WHERE id = $1 LIMIT 1`, [args.providerId.trim()]);
      if (!pq.rows[0]) return { error: "Provider not found." };
      if (cc && pq.rows[0].country_code && pq.rows[0].country_code !== cc) {
        return { error: "Cross-country access denied." };
      }
      targetUserId = pq.rows[0].user_id;
      countryCode = pq.rows[0].country_code;
    } else if (targetUserId && cc) {
      const uq = await pool.query(`SELECT country_code FROM users WHERE id = $1 LIMIT 1`, [targetUserId]);
      if (!uq.rows[0]) return { error: "User not found." };
      if (uq.rows[0].country_code && uq.rows[0].country_code !== cc) {
        return { error: "Cross-country access denied." };
      }
      countryCode = uq.rows[0].country_code;
    }
    if (!targetUserId) return { error: "Provide either userId or providerId." };

    await pool.query(
      `INSERT INTO user_notifications (user_id, title, message, type) VALUES ($1, $2, $3, 'operations_update')`,
      [targetUserId, title, message],
    );
    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, country_code)
       VALUES ($1, 'create', 'user_notification', $2, $3, $4)`,
      [user.id, targetUserId, JSON.stringify({ title, via: "operations_desk" }), countryCode],
    ).catch(() => {});

    cards.push({
      id: crypto.randomUUID(),
      kind: "admin_action",
      title: "Notification Sent",
      action: "notify",
      targetId: targetUserId,
      summary: `"${title}" delivered to user.`,
      status: "completed",
    });
    return { ok: true, targetUserId, title };
  }

  // admin_export_queue_digest
  const safeQueue = (sql: string, params: any[]) =>
    pool.query(sql, params).catch(() => ({ rows: [{ c: 0, oldest: null }] }));
  const [docs, provs, svcs, payouts, disputes, tickets, reviews] = await Promise.all([
    safeQueue(`SELECT COUNT(*)::int AS c, MIN(d.created_at) AS oldest FROM provider_documents d JOIN providers p ON p.id = d.provider_id WHERE d.verification_status IN ('pending','under_review')${cc ? " AND p.country_code::text = $1" : ""}`, cc ? [cc] : []),
    safeQueue(`SELECT COUNT(*)::int AS c, MIN(created_at) AS oldest FROM providers WHERE status::text IN ('submitted','pending_approval','action_required')${cc ? " AND country_code::text = $1" : ""}`, cc ? [cc] : []),
    safeQueue(`SELECT COUNT(*)::int AS c, MIN(s.updated_at) AS oldest FROM services s JOIN providers p ON p.id = s.provider_id WHERE s.pending_change_status = 'pending'${cc ? " AND p.country_code::text = $1" : ""}`, cc ? [cc] : []),
    safeQueue(`SELECT COUNT(*)::int AS c, MIN(pr.created_at) AS oldest FROM payout_requests pr JOIN providers p ON p.id = pr.provider_id WHERE pr.status = 'pending'${cc ? " AND p.country_code::text = $1" : ""}`, cc ? [cc] : []),
    safeQueue(`SELECT COUNT(*)::int AS c, MIN(created_at) AS oldest FROM disputes WHERE status NOT IN ('resolved','closed')${cc ? " AND country_code::text = $1" : ""}`, cc ? [cc] : []),
    safeQueue(`SELECT COUNT(*)::int AS c, MIN(created_at) AS oldest FROM support_tickets WHERE status::text IN ('open','in_progress')`, []),
    safeQueue(`SELECT COUNT(*)::int AS c, MIN(r.created_at) AS oldest FROM reviews r JOIN providers p ON p.id = r.provider_id WHERE r.status = 'pending'${cc ? " AND p.country_code::text = $1" : ""}`, cc ? [cc] : []),
  ]);

  const queues = [
    { queue: "documents", count: docs.rows[0].c, oldestAgeHours: ageHours(docs.rows[0].oldest) },
    { queue: "providers", count: provs.rows[0].c, oldestAgeHours: ageHours(provs.rows[0].oldest) },
    { queue: "services", count: svcs.rows[0].c, oldestAgeHours: ageHours(svcs.rows[0].oldest) },
    { queue: "payouts", count: payouts.rows[0].c, oldestAgeHours: ageHours(payouts.rows[0].oldest) },
    { queue: "disputes", count: disputes.rows[0].c, oldestAgeHours: ageHours(disputes.rows[0].oldest) },
    { queue: "tickets", count: tickets.rows[0].c, oldestAgeHours: ageHours(tickets.rows[0].oldest) },
    { queue: "reviews", count: reviews.rows[0].c, oldestAgeHours: ageHours(reviews.rows[0].oldest) },
  ];
  const totalPending = queues.reduce((s, q) => s + Number(q.count || 0), 0);
  const highestPriority = [...queues]
    .filter((q) => q.count > 0)
    .sort((a, b) => (b.oldestAgeHours ?? 0) - (a.oldestAgeHours ?? 0))[0] || null;

  return {
    scope: cc || "ALL_COUNTRIES",
    totalPending,
    highestPriority: highestPriority?.queue || null,
    queues,
  };
}
