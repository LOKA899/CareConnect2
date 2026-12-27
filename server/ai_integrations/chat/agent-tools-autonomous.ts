/**
 * Autonomous Multi-Task Tools & Human-Readable Trace Metadata for GoldenLife Agent.
 *
 * Adds high-leverage parallel briefing tools, multi-day slot scanning, health/medication/
 * prescription factual readers, group session discovery, notifications management,
 * provider daily briefing, and full admin cross-queue triage + system health events.
 *
 * Every query is strictly parameterized and scoped to user.id / countryCode / admin role.
 */
import { pool } from "../../db";
import { isAdminRole } from "../../middleware/country";
import {
  countryToCurrency,
  formatMoney,
  normalizeCurrency,
  resolveAppointmentAmountAndCurrency,
  type AssistantUserContext,
} from "./assistant-data";
import { POWERPACK_TOOL_LABELS, summarizePowerpackResult } from "./agent-tools-powerpack";

export interface AgentTraceEvent {
  type: "step_start" | "step_done";
  id: string;
  tool: string;
  label: string;
  detail?: string;
  summary?: string;
  ok?: boolean;
  durationMs?: number;
}

export interface AgentMetaEvent {
  provider: string;
  model: string;
  stepsCount: number;
  durationMs: number;
}

const TOOL_LABELS: Record<string, string> = {
  search_providers: "Searching approved providers",
  get_provider_details_and_reviews: "Reading provider profile & reviews",
  check_service_prices: "Comparing live service prices",
  check_available_slots: "Checking open appointment slots",
  find_best_available_slots: "Scanning open slots (multi-day)",
  get_my_appointments: "Fetching appointments",
  get_my_wallet: "Checking wallet balance",
  get_my_invoices: "Loading invoices & receipts",
  check_promo_code: "Validating promo code",
  get_family_members: "Reading family profiles",
  get_saved_addresses: "Loading saved addresses",
  get_my_notifications: "Checking account notifications",
  mark_notifications_read: "Marking notifications as read",
  get_my_medications: "Reading active medications",
  get_my_health_metrics: "Reading latest health metrics",
  get_my_prescriptions: "Loading issued prescriptions",
  search_group_sessions: "Searching upcoming group sessions",
  get_account_snapshot: "Compiling full account briefing",
  prepare_booking_card: "Staging booking checkout card",
  prepare_cancel_appointment: "Preparing cancellation card",
  prepare_reschedule_appointment: "Verifying slot & reschedule card",
  prepare_support_ticket: "Drafting support ticket card",
  prepare_submit_review: "Drafting review submission card",
  prepare_join_waitlist: "Preparing waitlist card",
  prepare_add_family_member: "Preparing family profile card",
  prepare_dispute: "Drafting dispute card",
  provider_get_overview: "Fetching provider KPIs",
  provider_get_daily_briefing: "Compiling daily shift briefing",
  provider_list_group_sessions: "Loading hosted group sessions",
  provider_list_appointments: "Fetching provider appointments",
  provider_update_appointment_status: "Updating appointment status",
  provider_get_earnings: "Checking earnings & payouts",
  provider_prepare_payout_request: "Preparing payout request card",
  provider_list_reviews: "Loading member reviews",
  provider_reply_review: "Posting review reply",
  provider_list_services: "Listing provider services",
  provider_manage_blocked_date: "Updating blocked calendar dates",
  admin_get_overview_stats: "Pulling live platform KPIs",
  admin_get_full_triage_briefing: "Running cross-queue triage sweep",
  admin_get_system_health_events: "Inspecting system events",
  admin_list_pending_queue: "Fetching pending queue",
  admin_search_records: "Searching platform records",
  admin_review_document: "Reviewing provider document",
  admin_review_service_request: "Reviewing service request",
  admin_moderate_review: "Moderating member review",
  admin_update_ticket: "Updating support ticket",
  admin_review_payout: "Processing payout decision",
  admin_toggle_user_suspension: "Updating user suspension status",
  admin_update_appointment_status: "Updating appointment status",
  admin_review_provider: "Reviewing provider application",
  admin_resolve_dispute: "Resolving dispute",
  admin_refund_appointment: "Processing refund",
  admin_adjust_wallet: "Adjusting user wallet",
  admin_list_promos: "Loading promo codes",
  admin_create_promo: "Creating promo code",
  admin_set_price_override: "Updating service price override",
  admin_list_bug_reports: "Fetching bug reports",
  admin_financial_report: "Generating financial report",
  admin_list_audit_logs: "Reading audit trail",
};

export function describeToolCall(name: string, args: Record<string, any>): { label: string; detail?: string } {
  const label = TOOL_LABELS[name] || POWERPACK_TOOL_LABELS[name] || name.replace(/_/g, " ");
  let detail: string | undefined;
  if (typeof args.query === "string" && args.query.trim()) detail = `"${args.query.trim().slice(0, 32)}"`;
  else if (typeof args.queue === "string" && args.queue) detail = args.queue;
  else if (typeof args.date === "string" && args.date) detail = args.date;
  else if (typeof args.code === "string" && args.code) detail = args.code.toUpperCase();
  else if (typeof args.entity === "string" && args.entity) detail = args.entity;
  else if (typeof args.startDate === "string" && args.startDate) detail = `from ${args.startDate}`;
  else if (typeof args.decision === "string" && args.decision) detail = args.decision;
  else if (typeof args.status === "string" && args.status) detail = args.status;
  return { label, detail };
}

export function summarizeToolResult(name: string, output: Record<string, any>): { ok: boolean; summary: string } {
  if (output?.error) {
    return { ok: false, summary: String(output.error).slice(0, 90) };
  }
  const power = summarizePowerpackResult(name, output);
  if (power) return power;
  if (name === "search_providers" && Array.isArray(output.providers)) {
    return { ok: true, summary: `${output.providers.length} provider${output.providers.length === 1 ? "" : "s"} found` };
  }
  if (name === "check_service_prices" && Array.isArray(output.services)) {
    return { ok: true, summary: `${output.services.length} service${output.services.length === 1 ? "" : "s"} priced` };
  }
  if (name === "check_available_slots") {
    return { ok: true, summary: `${output.openCount ?? 0} open slot${output.openCount === 1 ? "" : "s"}` };
  }
  if (name === "find_best_available_slots") {
    return { ok: true, summary: `${output.totalOpenSlots ?? 0} slots across ${output.daysChecked ?? 0} days` };
  }
  if (name === "get_my_appointments" && Array.isArray(output.appointments)) {
    return { ok: true, summary: `${output.appointments.length} appointment${output.appointments.length === 1 ? "" : "s"}` };
  }
  if (name === "get_my_wallet" && output.balance) {
    return { ok: true, summary: `Balance ${output.balance}` };
  }
  if (name === "get_my_invoices" && Array.isArray(output.invoices)) {
    return { ok: true, summary: `${output.invoices.length} invoice${output.invoices.length === 1 ? "" : "s"}` };
  }
  if (name === "get_my_notifications" && Array.isArray(output.notifications)) {
    return { ok: true, summary: `${output.unreadCount ?? 0} unread · ${output.notifications.length} shown` };
  }
  if (name === "mark_notifications_read") {
    return { ok: true, summary: output.updated === 1 ? "Marked 1 notification as read" : `Marked ${output.updated ?? 0} notifications as read` };
  }
  if (name === "get_my_medications" && Array.isArray(output.medications)) {
    return { ok: true, summary: `${output.medications.length} active medication${output.medications.length === 1 ? "" : "s"}` };
  }
  if (name === "get_my_health_metrics" && Array.isArray(output.metrics)) {
    return { ok: true, summary: `${output.metrics.length} reading${output.metrics.length === 1 ? "" : "s"}` };
  }
  if (name === "get_my_prescriptions" && Array.isArray(output.prescriptions)) {
    return { ok: true, summary: `${output.prescriptions.length} prescription${output.prescriptions.length === 1 ? "" : "s"}` };
  }
  if (name === "search_group_sessions" && Array.isArray(output.sessions)) {
    return { ok: true, summary: `${output.sessions.length} upcoming session${output.sessions.length === 1 ? "" : "s"}` };
  }
  if (name === "get_account_snapshot") {
    return {
      ok: true,
      summary: `${output.upcomingCount ?? 0} appts · ${output.unreadNotifications ?? 0} alerts · ${output.walletBalance ?? ""}`.trim(),
    };
  }
  if (name === "admin_get_full_triage_briefing" && output.counts) {
    const c = output.counts;
    const total =
      Number(c.pendingDocuments || 0) +
      Number(c.pendingProviders || 0) +
      Number(c.pendingServiceRequests || 0) +
      Number(c.pendingPayouts || 0) +
      Number(c.openDisputes || 0) +
      Number(c.openTickets || 0) +
      Number(c.pendingReviews || 0);
    return { ok: true, summary: `${total} total pending items` };
  }
  if (name === "admin_list_pending_queue" && Array.isArray(output.items)) {
    return { ok: true, summary: `${output.items.length} pending item${output.items.length === 1 ? "" : "s"}` };
  }
  if (output.staged) {
    return { ok: true, summary: "Action card staged for confirmation" };
  }
  if (output.ok) {
    return { ok: true, summary: "Completed" };
  }
  if (Array.isArray(output.items)) {
    return { ok: true, summary: `${output.items.length} record${output.items.length === 1 ? "" : "s"}` };
  }
  return { ok: true, summary: "Done" };
}

export function buildFollowUpSuggestions(
  role: string,
  toolsUsed: string[],
  lang: "en" | "hu" | "fa",
): string[] {
  const isAdmin = isAdminRole(role);
  const isProvider = !isAdmin && String(role).toLowerCase() === "provider";
  const used = new Set(toolsUsed);

  if (lang === "hu") {
    if (isAdmin) return ["Függő dokumentumok listázása", "30 napos bevételi jelentés", "Nyitott viták áttekintése"];
    if (isProvider) return ["Közelgő időpontjaim", "Kifizethető egyenleg ellenőrzése", "Vélemények válaszra várva"];
    return ["Legkorábbi szabad időpontok", "Pénztárca és számlák", "Csoportos foglalkozások"];
  }
  if (lang === "fa") {
    if (isAdmin) return ["فهرست مدارک در انتظار تأیید", "گزارش مالی ۳۰ روزه", "بررسی اختلافات باز"];
    if (isProvider) return ["نوبت‌های پیش‌رو", "موجودی قابل برداشت", "نظرات بدون پاسخ"];
    return ["زودترین زمان‌های خالی", "کیف پول و فاکتورها", "جلسات گروهی پیش‌رو"];
  }

  if (isAdmin) {
    const list: string[] = [];
    if (used.has("admin_review_document")) {
      list.push("Show remaining pending documents", "Review pending provider applications", "Run full triage briefing");
    } else if (used.has("admin_review_provider")) {
      list.push("Check pending provider documents", "List pending service requests", "Run full triage briefing");
    } else if (used.has("admin_review_payout") || used.has("admin_resolve_dispute")) {
      list.push("Generate 30-day financial report", "Check open support tickets", "Run full triage briefing");
    } else if (used.has("admin_get_full_triage_briefing") || used.has("admin_get_overview_stats")) {
      list.push("List pending documents for review", "Open disputes & support tickets", "Generate 30-day financial report");
    } else if (used.has("admin_list_pending_queue")) {
      list.push("Approve the oldest pending item", "Show full triage briefing", "Check recent system events");
    } else {
      list.push("Run full triage briefing", "List pending documents for review", "Generate 30-day financial report");
    }
    return list.slice(0, 3);
  }
  if (isProvider) {
    const list: string[] = [];
    if (used.has("provider_get_daily_briefing")) {
      list.push("Show unanswered reviews", "Check my wallet & payout balance", "List my active services");
    } else if (used.has("provider_list_reviews")) {
      list.push("Run my daily shift briefing", "Show upcoming appointments", "Check available payout balance");
    } else {
      list.push("Run my daily shift briefing", "Show upcoming appointments", "Check available payout balance");
    }
    return list.slice(0, 3);
  }
  const list: string[] = [];
  if (used.has("get_my_notifications") || used.has("mark_notifications_read")) {
    list.push("Mark all unread notifications as read", "Check my upcoming appointments", "Show my account summary");
  } else if (used.has("search_providers") || used.has("get_provider_details_and_reviews")) {
    list.push("Scan earliest open slots for the top match", "Compare their services & prices", "Check upcoming group sessions");
  } else if (used.has("get_my_health_metrics") || used.has("get_my_medications")) {
    list.push("Log a new health reading", "Check my upcoming appointments", "Show my issued prescriptions");
  } else if (used.has("get_account_snapshot") || used.has("get_my_appointments")) {
    list.push("Find a top-rated specialist", "Show my latest health metrics", "Check my unread notifications");
  } else {
    list.push("Run a full account summary", "Find & compare top providers", "Check my active medications");
  }
  return list.slice(0, 3);
}

// ── Autonomous Tool Declarations ─────────────────────────────────────────────

export const AUTONOMOUS_CUSTOMER_TOOLS = [
  {
    type: "function" as const,
    name: "get_account_snapshot",
    description: "AUTONOMOUS BRIEFING: Fetch a unified parallel snapshot of the member's upcoming appointments, wallet balance, recent invoices, unread notifications count, family member count, active medication count, and latest health metric.",
    parameters: { type: "object", properties: {} },
  },
  {
    type: "function" as const,
    name: "find_best_available_slots",
    description: "Scan up to 7 consecutive days in parallel for a provider's real open appointment slots and return the earliest available options across days.",
    parameters: {
      type: "object",
      properties: {
        providerId: { type: "string", description: "Provider UUID." },
        startDate: { type: "string", description: "Optional starting date YYYY-MM-DD (defaults to today)." },
        days: { type: "integer", description: "Number of consecutive days to scan (1-7, default 5)." },
        serviceId: { type: "string", description: "Optional service UUID." },
        visitType: { type: "string", enum: ["clinic", "online", "home"] },
      },
      required: ["providerId"],
    },
  },
  {
    type: "function" as const,
    name: "get_my_notifications",
    description: "List the signed-in member's recent account notifications and unread count.",
    parameters: {
      type: "object",
      properties: {
        unreadOnly: { type: "boolean", description: "If true, return only unread notifications." },
        limit: { type: "integer", description: "Max rows (1-20, default 10)." },
      },
    },
  },
  {
    type: "function" as const,
    name: "mark_notifications_read",
    description: "Mark one notification (by notificationId) or all unread notifications as read for the signed-in user.",
    parameters: {
      type: "object",
      properties: {
        notificationId: {
          type: "string",
          description: "Optional notification UUID to mark only one notification as read. Omit to mark all unread as read.",
        },
      },
    },
  },
  {
    type: "function" as const,
    name: "get_my_medications",
    description: "List the signed-in member's active medications and schedules (factual display only — never give dosage/medical advice).",
    parameters: { type: "object", properties: {} },
  },
  {
    type: "function" as const,
    name: "get_my_health_metrics",
    description: "List the signed-in member's most recent recorded health metrics (weight, BP, heart rate, glucose, temperature, SpO2 — factual measurements only, never diagnose).",
    parameters: {
      type: "object",
      properties: { limit: { type: "integer", description: "Max readings (1-15, default 5)." } },
    },
  },
  {
    type: "function" as const,
    name: "get_my_prescriptions",
    description: "List the signed-in member's issued prescriptions (factual list only).",
    parameters: {
      type: "object",
      properties: { limit: { type: "integer", description: "Max rows (1-15, default 8)." } },
    },
  },
  {
    type: "function" as const,
    name: "search_group_sessions",
    description: "Search upcoming scheduled group sessions in the member's country with remaining seats and converted prices.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Optional keyword to match title, description, or provider." },
        limit: { type: "integer", description: "Max rows (1-12, default 6)." },
      },
    },
  },
];

export const AUTONOMOUS_PROVIDER_TOOLS = [
  {
    type: "function" as const,
    name: "provider_get_daily_briefing",
    description: "AUTONOMOUS BRIEFING: Fetch today's appointments, pending booking count, wallet balance, unread notifications, and recent unanswered reviews in one parallel sweep.",
    parameters: { type: "object", properties: {} },
  },
  {
    type: "function" as const,
    name: "provider_list_group_sessions",
    description: "List upcoming group sessions hosted by the signed-in provider with participant counts.",
    parameters: { type: "object", properties: {} },
  },
];

export const AUTONOMOUS_ADMIN_TOOLS = [
  {
    type: "function" as const,
    name: "admin_get_full_triage_briefing",
    description: "AUTONOMOUS TRIAGE: Run a full parallel cross-queue sweep returning exact pending counts across documents, providers, services, payouts, disputes, tickets, reviews, plus the top oldest items and recent warning/error system events.",
    parameters: { type: "object", properties: {} },
  },
  {
    type: "function" as const,
    name: "admin_get_system_health_events",
    description: "List recent warning/error entries from system_events (slow endpoints, failures, alerts).",
    parameters: {
      type: "object",
      properties: { limit: { type: "integer", description: "Max rows (1-25, default 12)." } },
    },
  },
];

function safePort(): number {
  return Number(process.env.PORT || 3000) || 3000;
}

function addDaysIso(baseIso: string, delta: number): string {
  const d = new Date(`${baseIso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

// ── Executors ────────────────────────────────────────────────────────────────

export async function executeAutonomousCustomerTool(
  name: string,
  args: Record<string, any>,
  user: AssistantUserContext,
  lang: "en" | "hu" | "fa",
): Promise<Record<string, any> | null> {
  const countryCode = user.countryCode === "IR" ? "IR" : "HU";
  const preferredCurrency = normalizeCurrency(user.preferredCurrency, countryToCurrency(countryCode));

  if (name === "get_account_snapshot") {
    const today = new Date().toISOString().slice(0, 10);
    const [apptsR, walletR, invR, notifR, famR, medR, metricR] = await Promise.all([
      pool.query(
        `SELECT a.id, a.appointment_number, a.date, a.start_time, a.visit_type, a.status,
                a.display_amount, a.display_currency, a.total_amount, a.country_code,
                a.pricing_breakdown, s.name AS service_name, s.currency AS service_currency,
                CONCAT_WS(' ', pu.first_name, pu.last_name) AS provider_name
         FROM appointments a
         JOIN providers p ON p.id = a.provider_id
         LEFT JOIN users pu ON pu.id = p.user_id
         LEFT JOIN services s ON s.id = a.service_id
         WHERE a.patient_id = $1 AND a.date >= $2
           AND a.status::text NOT IN ('completed','cancelled','cancelled_by_patient','cancelled_by_provider','rejected','no_show','expired')
         ORDER BY a.date ASC, a.start_time ASC LIMIT 5`,
        [user.id, today],
      ).catch((err) => {
        console.error("[care-station:appts]", err?.message || err);
        return { rows: [] as any[] };
      }),
      pool.query(`SELECT balance, currency, is_frozen FROM wallets WHERE user_id = $1 LIMIT 1`, [user.id]).catch((err) => {
        console.error("[care-station:wallet]", err?.message || err);
        return { rows: [] as any[] };
      }),
      pool.query(
        `SELECT invoice_number, total_amount, currency, status, issue_date
         FROM invoices WHERE patient_id = $1 ORDER BY issue_date DESC NULLS LAST LIMIT 3`,
        [user.id],
      ).catch(() => ({ rows: [] as any[] })),
      pool.query(
        `SELECT COUNT(*)::int AS unread FROM user_notifications WHERE user_id = $1 AND COALESCE(is_read, FALSE) = FALSE`,
        [user.id],
      ).catch(() => ({ rows: [{ unread: 0 }] })),
      pool.query(
        `SELECT COUNT(*)::int AS c FROM family_members WHERE primary_user_id = $1 AND is_active = TRUE`,
        [user.id],
      ).catch(() => ({ rows: [{ c: 0 }] })),
      pool.query(
        `SELECT COUNT(*)::int AS c FROM medications WHERE user_id = $1 AND is_active = TRUE`,
        [user.id],
      ).catch(() => ({ rows: [{ c: 0 }] })),
      pool.query(
        `SELECT measured_at, weight_kg, systolic, diastolic, heart_rate, blood_glucose, oxygen_saturation
         FROM health_metrics WHERE patient_id = $1 ORDER BY measured_at DESC LIMIT 1`,
        [user.id],
      ).catch(() => ({ rows: [] })),
    ]);

    const walletRow = walletR.rows[0];
    const walletBalance = walletRow
      ? formatMoney(Number(walletRow.balance ?? 0), normalizeCurrency(walletRow.currency, "USD"), lang, preferredCurrency)
      : formatMoney(0, preferredCurrency, lang, preferredCurrency);

    return {
      today,
      currency: preferredCurrency,
      upcomingCount: apptsR.rows.length,
      upcomingAppointments: apptsR.rows.map((r) => {
        const amt = resolveAppointmentAmountAndCurrency(r, preferredCurrency, user.countryCode);
        return {
          appointmentId: r.id,
          appointmentNumber: r.appointment_number,
          providerName: r.provider_name,
          serviceName: r.service_name,
          date: String(r.date).slice(0, 10),
          startTime: String(r.start_time || "").slice(0, 5),
          visitType: r.visit_type,
          status: r.status,
          total: formatMoney(amt.amount, amt.currency, lang, preferredCurrency),
        };
      }),
      walletBalance,
      walletFrozen: Boolean(walletRow?.is_frozen),
      recentInvoices: invR.rows.map((i: any) => ({
        invoiceNumber: i.invoice_number,
        total: formatMoney(Number(i.total_amount ?? 0), normalizeCurrency(i.currency, preferredCurrency), lang, preferredCurrency),
        status: i.status,
        issuedAt: i.issue_date ? new Date(i.issue_date).toISOString().slice(0, 10) : null,
      })),
      unreadNotifications: notifR.rows[0]?.unread ?? 0,
      familyMembersCount: famR.rows[0]?.c ?? 0,
      activeMedicationsCount: medR.rows[0]?.c ?? 0,
      latestHealthMetric: metricR.rows[0]
        ? {
            measuredAt: metricR.rows[0].measured_at ? new Date(metricR.rows[0].measured_at).toISOString().slice(0, 10) : null,
            weightKg: metricR.rows[0].weight_kg != null ? Number(metricR.rows[0].weight_kg) : null,
            bloodPressure:
              metricR.rows[0].systolic && metricR.rows[0].diastolic
                ? `${metricR.rows[0].systolic}/${metricR.rows[0].diastolic}`
                : null,
            heartRate: metricR.rows[0].heart_rate ?? null,
            bloodGlucose: metricR.rows[0].blood_glucose != null ? Number(metricR.rows[0].blood_glucose) : null,
            oxygenSaturation: metricR.rows[0].oxygen_saturation ?? null,
          }
        : null,
    };
  }

  if (name === "find_best_available_slots") {
    const providerId = String(args.providerId || "").trim();
    if (!providerId) return { error: "providerId is required" };
    const baseDate =
      typeof args.startDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(args.startDate)
        ? args.startDate
        : new Date().toISOString().slice(0, 10);
    const days = Math.max(1, Math.min(7, Number(args.days) || 5));
    const serviceId = typeof args.serviceId === "string" && args.serviceId.trim() ? args.serviceId.trim() : undefined;
    const visitType = typeof args.visitType === "string" && args.visitType.trim() ? args.visitType.trim() : undefined;

    const dates = Array.from({ length: days }, (_, i) => addDaysIso(baseDate, i));
    const dayResults = await Promise.all(
      dates.map(async (date) => {
        const qs = new URLSearchParams({ date });
        if (serviceId) qs.set("serviceId", serviceId);
        if (visitType) qs.set("visitType", visitType);
        try {
          const resp = await fetch(
            `http://127.0.0.1:${safePort()}/api/providers/${encodeURIComponent(providerId)}/available-slots?${qs.toString()}`,
          );
          if (!resp.ok) return { date, openCount: 0, slots: [] as string[] };
          const data = await resp.json();
          const open = (Array.isArray(data) ? data : [])
            .filter((s: any) => s.isAvailable !== false && s.status !== "BOOKED" && s.status !== "HELD" && s.status !== "BLOCKED")
            .map((s: any) => String(s.startTime).slice(0, 5))
            .slice(0, 6);
          return { date, openCount: open.length, slots: open };
        } catch {
          return { date, openCount: 0, slots: [] as string[] };
        }
      }),
    );
    const withSlots = dayResults.filter((d) => d.openCount > 0);
    const totalOpenSlots = dayResults.reduce((acc, d) => acc + d.openCount, 0);
    return {
      providerId,
      daysChecked: days,
      totalOpenSlots,
      earliestSlot: withSlots[0] ? { date: withSlots[0].date, time: withSlots[0].slots[0] } : null,
      availability: withSlots,
    };
  }

  if (name === "get_my_notifications") {
    const unreadOnly = Boolean(args.unreadOnly);
    const limit = Math.max(1, Math.min(20, Number(args.limit) || 10));
    const [rowsR, unreadR] = await Promise.all([
      pool.query(
        `SELECT id, title, message, type, is_read, created_at
         FROM user_notifications
         WHERE user_id = $1 ${unreadOnly ? "AND COALESCE(is_read, FALSE) = FALSE" : ""}
         ORDER BY created_at DESC LIMIT $2`,
        [user.id, limit],
      ),
      pool.query(
        `SELECT COUNT(*)::int AS c FROM user_notifications WHERE user_id = $1 AND COALESCE(is_read, FALSE) = FALSE`,
        [user.id],
      ),
    ]);
    return {
      unreadCount: unreadR.rows[0]?.c ?? 0,
      notifications: rowsR.rows.map((r) => ({
        id: r.id,
        title: r.title,
        message: (r.message || "").slice(0, 220),
        type: r.type,
        isRead: Boolean(r.is_read),
        createdAt: r.created_at ? new Date(r.created_at).toISOString().slice(0, 16).replace("T", " ") : null,
      })),
    };
  }

  if (name === "mark_notifications_read") {
    const notificationId =
      typeof args.notificationId === "string" && args.notificationId.trim()
        ? args.notificationId.trim()
        : null;
    if (notificationId) {
      const r = await pool.query(
        `UPDATE user_notifications SET is_read = TRUE WHERE user_id = $1 AND id = $2`,
        [user.id, notificationId],
      );
      const unreadR = await pool.query(
        `SELECT COUNT(*)::int AS c FROM user_notifications WHERE user_id = $1 AND COALESCE(is_read, FALSE) = FALSE`,
        [user.id],
      );
      return { ok: true, updated: r.rowCount ?? 0, notificationId, unreadRemaining: unreadR.rows[0]?.c ?? 0 };
    }
    const r = await pool.query(
      `UPDATE user_notifications SET is_read = TRUE WHERE user_id = $1 AND COALESCE(is_read, FALSE) = FALSE`,
      [user.id],
    );
    return { ok: true, updated: r.rowCount ?? 0, unreadRemaining: 0 };
  }

  if (name === "get_my_medications") {
    const r = await pool.query(
      `SELECT id, name, dosage, frequency, times_of_day, start_date, end_date, instructions, reminder_enabled
       FROM medications
       WHERE user_id = $1 AND is_active = TRUE
       ORDER BY created_at DESC LIMIT 20`,
      [user.id],
    );
    return {
      medications: r.rows.map((m) => ({
        id: m.id,
        name: m.name,
        dosage: m.dosage,
        frequency: m.frequency,
        timesOfDay: m.times_of_day || [],
        startDate: m.start_date,
        endDate: m.end_date,
        instructions: m.instructions,
        reminderEnabled: Boolean(m.reminder_enabled),
      })),
    };
  }

  if (name === "get_my_health_metrics") {
    const limit = Math.max(1, Math.min(15, Number(args.limit) || 5));
    const r = await pool.query(
      `SELECT measured_at, weight_kg, height_cm, systolic, diastolic, heart_rate,
              blood_glucose, temperature_c, oxygen_saturation, notes
       FROM health_metrics
       WHERE patient_id = $1
       ORDER BY measured_at DESC LIMIT $2`,
      [user.id, limit],
    );
    return {
      metrics: r.rows.map((m) => ({
        measuredAt: m.measured_at ? new Date(m.measured_at).toISOString().slice(0, 16).replace("T", " ") : null,
        weightKg: m.weight_kg != null ? Number(m.weight_kg) : null,
        heightCm: m.height_cm ?? null,
        bloodPressure: m.systolic && m.diastolic ? `${m.systolic}/${m.diastolic}` : null,
        heartRate: m.heart_rate ?? null,
        bloodGlucose: m.blood_glucose != null ? Number(m.blood_glucose) : null,
        temperatureC: m.temperature_c != null ? Number(m.temperature_c) : null,
        oxygenSaturation: m.oxygen_saturation ?? null,
        notes: m.notes ? String(m.notes).slice(0, 140) : null,
      })),
    };
  }

  if (name === "get_my_prescriptions") {
    const limit = Math.max(1, Math.min(15, Number(args.limit) || 8));
    const r = await pool.query(
      `SELECT pr.id, pr.medication_name, pr.dosage, pr.frequency, pr.duration, pr.instructions,
              pr.issued_at, pr.expires_at, pr.is_active,
              CONCAT_WS(' ', pu.first_name, pu.last_name) AS provider_name
       FROM prescriptions pr
       LEFT JOIN providers p ON p.id = pr.provider_id
       LEFT JOIN users pu ON pu.id = p.user_id
       WHERE pr.patient_id = $1
       ORDER BY pr.issued_at DESC NULLS LAST LIMIT $2`,
      [user.id, limit],
    );
    return {
      prescriptions: r.rows.map((p) => ({
        id: p.id,
        medicationName: p.medication_name,
        dosage: p.dosage,
        frequency: p.frequency,
        duration: p.duration,
        providerName: p.provider_name || null,
        issuedAt: p.issued_at ? new Date(p.issued_at).toISOString().slice(0, 10) : null,
        expiresAt: p.expires_at ? new Date(p.expires_at).toISOString().slice(0, 10) : null,
        isActive: Boolean(p.is_active),
      })),
    };
  }

  if (name === "search_group_sessions") {
    const query = typeof args.query === "string" ? args.query.trim().slice(0, 80) : "";
    const limit = Math.max(1, Math.min(12, Number(args.limit) || 6));
    const params: any[] = [countryCode];
    let filterSql = "";
    if (query) {
      params.push(`%${query}%`);
      filterSql = `AND (gs.title ILIKE $2 OR COALESCE(gs.description,'') ILIKE $2 OR CONCAT_WS(' ', u.first_name, u.last_name) ILIKE $2)`;
    }
    params.push(limit);
    const r = await pool.query(
      `SELECT gs.id, gs.title, gs.description, gs.start_time, gs.end_time,
              gs.max_participants, gs.price_per_user, gs.status, gs.country_code,
              CONCAT_WS(' ', u.first_name, u.last_name) AS provider_name,
              COUNT(gsp.id) FILTER (WHERE gsp.payment_status IN ('paid','completed'))::int AS booked_count
       FROM group_sessions gs
       JOIN providers p ON p.id = gs.provider_id
       JOIN users u ON u.id = p.user_id
       LEFT JOIN group_session_participants gsp ON gsp.session_id = gs.id
       WHERE gs.country_code::text = $1 AND gs.status = 'scheduled' AND gs.start_time >= NOW()
         ${filterSql}
       GROUP BY gs.id, u.first_name, u.last_name
       ORDER BY gs.start_time ASC
       LIMIT $${params.length}`,
      params,
    );
    return {
      sessions: r.rows.map((s) => ({
        sessionId: s.id,
        title: s.title,
        providerName: s.provider_name,
        startTime: s.start_time ? new Date(s.start_time).toISOString().slice(0, 16).replace("T", " ") : null,
        seatsRemaining: Math.max(0, Number(s.max_participants || 0) - Number(s.booked_count || 0)),
        maxParticipants: Number(s.max_participants || 0),
        price: formatMoney(Number(s.price_per_user || 0), countryToCurrency(s.country_code || countryCode), lang, preferredCurrency),
      })),
    };
  }

  return null;
}

export async function executeAutonomousProviderTool(
  name: string,
  _args: Record<string, any>,
  user: AssistantUserContext,
  lang: "en" | "hu" | "fa",
): Promise<Record<string, any> | null> {
  if (name !== "provider_get_daily_briefing" && name !== "provider_list_group_sessions") return null;

  const provQ = await pool.query(`SELECT id, country_code FROM providers WHERE user_id = $1 LIMIT 1`, [user.id]);
  const prov = provQ.rows[0];
  if (!prov) return { error: "Provider profile not found for this account." };
  const preferredCurrency = normalizeCurrency(user.preferredCurrency, countryToCurrency(prov.country_code || user.countryCode));

  if (name === "provider_get_daily_briefing") {
    const today = new Date().toISOString().slice(0, 10);
    const [todayApptsR, pendingR, walletR, revR, notifR] = await Promise.all([
      pool.query(
        `SELECT a.id, a.appointment_number, a.start_time, a.end_time, a.visit_type, a.status,
                s.name AS service_name, CONCAT_WS(' ', u.first_name, u.last_name) AS patient_name
         FROM appointments a
         LEFT JOIN users u ON u.id = a.patient_id
         LEFT JOIN services s ON s.id = a.service_id
         WHERE a.provider_id = $1 AND a.date = $2
         ORDER BY a.start_time ASC LIMIT 12`,
        [prov.id, today],
      ).catch((err) => {
        console.error("[care-station:prov-appts]", err?.message || err);
        return { rows: [] as any[] };
      }),
      pool.query(
        `SELECT COUNT(*)::int AS c FROM appointments WHERE provider_id = $1 AND status::text = 'pending'`,
        [prov.id],
      ).catch(() => ({ rows: [{ c: 0 }] })),
      pool.query(`SELECT balance, currency FROM wallets WHERE user_id = $1 LIMIT 1`, [user.id]).catch(() => ({ rows: [] as any[] })),
      pool.query(
        `SELECT id, rating, comment, created_at FROM reviews
         WHERE provider_id = $1 AND status = 'approved' AND (provider_reply IS NULL OR provider_reply = '')
         ORDER BY created_at DESC LIMIT 5`,
        [prov.id],
      ).catch(() => ({ rows: [] })),
      pool.query(
        `SELECT COUNT(*)::int AS c FROM user_notifications WHERE user_id = $1 AND COALESCE(is_read, FALSE) = FALSE`,
        [user.id],
      ).catch(() => ({ rows: [{ c: 0 }] })),
    ]);
    const w = walletR.rows[0];
    return {
      today,
      todayCount: todayApptsR.rows.length,
      todayAppointments: todayApptsR.rows.map((a) => ({
        appointmentId: a.id,
        number: a.appointment_number,
        patientName: a.patient_name,
        serviceName: a.service_name,
        time: `${String(a.start_time || "").slice(0, 5)}–${String(a.end_time || "").slice(0, 5)}`,
        visitType: a.visit_type,
        status: a.status,
      })),
      pendingConfirmations: pendingR.rows[0]?.c ?? 0,
      walletBalance: w
        ? formatMoney(Number(w.balance ?? 0), normalizeCurrency(w.currency, "USD"), lang, preferredCurrency)
        : formatMoney(0, preferredCurrency, lang, preferredCurrency),
      unansweredReviews: revR.rows.map((r: any) => ({
        reviewId: r.id,
        rating: r.rating,
        comment: (r.comment || "").slice(0, 140),
      })),
      unreadNotifications: notifR.rows[0]?.c ?? 0,
    };
  }

  if (name === "provider_list_group_sessions") {
    const r = await pool.query(
      `SELECT gs.id, gs.title, gs.start_time, gs.max_participants, gs.price_per_user, gs.status,
              COUNT(gsp.id) FILTER (WHERE gsp.payment_status IN ('paid','completed'))::int AS booked_count
       FROM group_sessions gs
       LEFT JOIN group_session_participants gsp ON gsp.session_id = gs.id
       WHERE gs.provider_id = $1 AND gs.start_time >= NOW() - INTERVAL '1 day'
       GROUP BY gs.id ORDER BY gs.start_time ASC LIMIT 12`,
      [prov.id],
    );
    return {
      sessions: r.rows.map((s) => ({
        sessionId: s.id,
        title: s.title,
        startTime: s.start_time ? new Date(s.start_time).toISOString().slice(0, 16).replace("T", " ") : null,
        booked: s.booked_count,
        capacity: s.max_participants,
        status: s.status,
      })),
    };
  }

  return null;
}

export async function executeAutonomousAdminTool(
  name: string,
  args: Record<string, any>,
  user: AssistantUserContext,
): Promise<Record<string, any> | null> {
  if (name !== "admin_get_full_triage_briefing" && name !== "admin_get_system_health_events") return null;
  if (!isAdminRole(user.role)) return { error: "Forbidden: admin privileges required." };

  const cc = user.role === "global_admin" ? null : (user.countryCode || "HU");

  if (name === "admin_get_system_health_events") {
    const limit = Math.max(1, Math.min(25, Number(args.limit) || 12));
    const r = await pool.query(
      `SELECT id, event_type, severity, source, message, created_at
       FROM system_events
       WHERE severity IN ('warning', 'error', 'critical')
       ORDER BY created_at DESC LIMIT $1`,
      [limit],
    ).catch(() => ({ rows: [] }));
    return {
      events: r.rows.map((e: any) => ({
        id: e.id,
        type: e.event_type,
        severity: e.severity,
        source: e.source,
        message: String(e.message || "").slice(0, 180),
        createdAt: e.created_at ? new Date(e.created_at).toISOString().slice(0, 16).replace("T", " ") : null,
      })),
    };
  }

  const safeCount = (sql: string, params: any[], label: string) =>
    pool.query(sql, params).catch((err) => {
      console.error(`[care-station:admin:${label}]`, err?.message || err);
      return { rows: [{ c: 0 }] };
    });
  const safeRows = (sql: string, params: any[], label: string) =>
    pool.query(sql, params).catch((err) => {
      console.error(`[care-station:admin:${label}]`, err?.message || err);
      return { rows: [] as any[] };
    });

  // admin_get_full_triage_briefing
  const [counts, docsTop, provsTop, payoutsTop, disputesTop, ticketsTop, sysEvents] = await Promise.all([
    Promise.all([
      safeCount(`SELECT COUNT(*)::int AS c FROM provider_documents d JOIN providers p ON p.id = d.provider_id WHERE d.verification_status IN ('pending','under_review')${cc ? " AND p.country_code::text = $1" : ""}`, cc ? [cc] : [], "docs"),
      safeCount(`SELECT COUNT(*)::int AS c FROM providers WHERE status::text IN ('submitted','pending_approval','action_required')${cc ? " AND country_code::text = $1" : ""}`, cc ? [cc] : [], "providers"),
      safeCount(`SELECT COUNT(*)::int AS c FROM services s JOIN providers p ON p.id = s.provider_id WHERE s.pending_change_status = 'pending'${cc ? " AND p.country_code::text = $1" : ""}`, cc ? [cc] : [], "services"),
      safeCount(`SELECT COUNT(*)::int AS c FROM payout_requests pr JOIN providers p ON p.id = pr.provider_id WHERE pr.status = 'pending'${cc ? " AND p.country_code::text = $1" : ""}`, cc ? [cc] : [], "payouts"),
      safeCount(`SELECT COUNT(*)::int AS c FROM disputes WHERE status NOT IN ('resolved','closed')${cc ? " AND country_code::text = $1" : ""}`, cc ? [cc] : [], "disputes"),
      safeCount(`SELECT COUNT(*)::int AS c FROM support_tickets WHERE status::text IN ('open','in_progress')`, [], "tickets"),
      safeCount(`SELECT COUNT(*)::int AS c FROM reviews r JOIN providers p ON p.id = r.provider_id WHERE r.status = 'pending'${cc ? " AND p.country_code::text = $1" : ""}`, cc ? [cc] : [], "reviews"),
      safeCount(`SELECT COUNT(*)::int AS c FROM appointments WHERE date = CURRENT_DATE::text${cc ? " AND country_code::text = $1" : ""}`, cc ? [cc] : [], "todayAppts"),
    ]),
    safeRows(
      `SELECT d.id, d.document_type, CONCAT_WS(' ', u.first_name, u.last_name) AS provider_name, d.created_at
       FROM provider_documents d JOIN providers p ON p.id = d.provider_id JOIN users u ON u.id = p.user_id
       WHERE d.verification_status IN ('pending','under_review')${cc ? " AND p.country_code::text = $1" : ""}
       ORDER BY d.created_at ASC LIMIT 3`,
      cc ? [cc] : [],
      "docsTop",
    ),
    safeRows(
      `SELECT p.id, p.provider_type, p.city, CONCAT_WS(' ', u.first_name, u.last_name) AS name
       FROM providers p JOIN users u ON u.id = p.user_id
       WHERE p.status::text IN ('submitted','pending_approval','action_required')${cc ? " AND p.country_code::text = $1" : ""}
       ORDER BY p.created_at ASC LIMIT 3`,
      cc ? [cc] : [],
      "provsTop",
    ),
    safeRows(
      `SELECT pr.id, pr.amount, pr.currency, CONCAT_WS(' ', u.first_name, u.last_name) AS provider_name
       FROM payout_requests pr JOIN providers p ON p.id = pr.provider_id JOIN users u ON u.id = p.user_id
       WHERE pr.status = 'pending'${cc ? " AND p.country_code::text = $1" : ""}
       ORDER BY pr.created_at ASC LIMIT 3`,
      cc ? [cc] : [],
      "payoutsTop",
    ),
    safeRows(
      `SELECT id, reason, status, created_at FROM disputes
       WHERE status NOT IN ('resolved','closed')${cc ? " AND country_code::text = $1" : ""}
       ORDER BY created_at ASC LIMIT 3`,
      cc ? [cc] : [],
      "disputesTop",
    ),
    safeRows(
      `SELECT id, subject, priority, status FROM support_tickets
       WHERE status::text IN ('open','in_progress') ORDER BY created_at ASC LIMIT 3`,
      [],
      "ticketsTop",
    ),
    safeRows(
      `SELECT event_type, severity, source, message, created_at FROM system_events
       WHERE severity IN ('error','critical') ORDER BY created_at DESC LIMIT 3`,
      [],
      "sysEvents",
    ),
  ]);

  return {
    scope: cc || "ALL_COUNTRIES",
    counts: {
      pendingDocuments: counts[0].rows[0].c,
      pendingProviders: counts[1].rows[0].c,
      pendingServiceRequests: counts[2].rows[0].c,
      pendingPayouts: counts[3].rows[0].c,
      openDisputes: counts[4].rows[0].c,
      openTickets: counts[5].rows[0].c,
      pendingReviews: counts[6].rows[0].c,
      todayAppointments: counts[7].rows[0].c,
    },
    urgentSamples: {
      documents: docsTop.rows,
      providers: provsTop.rows,
      payouts: payoutsTop.rows,
      disputes: disputesTop.rows,
      tickets: ticketsTop.rows,
    },
    recentErrors: sysEvents.rows.map((e: any) => ({
      severity: e.severity,
      source: e.source,
      message: String(e.message || "").slice(0, 140),
    })),
  };
}
