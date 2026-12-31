/**
 * Extended Gemini Agent Tools for GoldenLife:
 *   - Additional Customer tools (reviews, invoices, promo codes, waitlist, family, addresses, disputes)
 *   - Complete Provider tools (overview, appointments, status updates, earnings, payouts, reviews, replies, services, blocked dates)
 *   - Extended Admin tools (provider approvals, disputes, refunds, wallets, category requests, promos, price overrides, notifications, bug reports, financials, bulk reviews, audit logs)
 */
import crypto from "crypto";
import { pool } from "../../db";
import { storage } from "../../storage";
import { canAccessCountry, isAdminRole } from "../../middleware/country";
import { normalizeDocStatus, recomputeProviderVerificationState } from "../../lib/verification";
import { fireAdminNotification } from "../../routes/shared/helpers";
import { countryToCurrency, formatMoney, normalizeCurrency, type AssistantUserContext } from "./assistant-data";
import { mintConfirmTokenDb } from "./agent-db";

export interface ForwardAuthHeaders {
  authorization?: string;
  cookie?: string;
}

function safePort(): number {
  return Number(process.env.PORT || 3000) || 3000;
}

export async function forwardInternalApi(
  path: string,
  method: "GET" | "POST" | "PATCH" | "DELETE",
  headers: ForwardAuthHeaders | undefined,
  body?: Record<string, any>,
): Promise<{ ok: boolean; status: number; data: any }> {
  const hdrs: Record<string, string> = { "Content-Type": "application/json" };
  if (headers?.authorization) hdrs.Authorization = headers.authorization;
  if (headers?.cookie) hdrs.Cookie = headers.cookie;
  const resp = await fetch(`http://127.0.0.1:${safePort()}${path}`, {
    method,
    headers: hdrs,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await resp.json().catch(() => ({}));
  return { ok: resp.ok, status: resp.status, data };
}

async function writeExtendedAudit(
  userId: string,
  action: string,
  entityType: string,
  entityId: string,
  details: Record<string, unknown>,
  countryCode?: string | null,
) {
  await pool
    .query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, country_code)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [userId, action, entityType, entityId, JSON.stringify({ via: "gemini_agent", ...details }), countryCode ?? null],
    )
    .catch(() => {});
}

// ── Extended Tool Declarations ───────────────────────────────────────────────

export const EXTENDED_CUSTOMER_TOOLS = [
  {
    type: "function" as const,
    name: "get_my_invoices",
    description: "List the signed-in member's recent invoices and receipts with invoice numbers, dates, amounts, and appointment numbers.",
    parameters: {
      type: "object",
      properties: { limit: { type: "integer", description: "Max rows (1-15, default 8)." } },
    },
  },
  {
    type: "function" as const,
    name: "check_promo_code",
    description: "Validate a promo code and check its discount type, value, and eligibility.",
    parameters: {
      type: "object",
      properties: {
        code: { type: "string", description: "Promo code string." },
        amount: { type: "number", description: "Optional booking subtotal to preview discount." },
        providerId: { type: "string", description: "Optional provider UUID." },
      },
      required: ["code"],
    },
  },
  {
    type: "function" as const,
    name: "get_family_members",
    description: "List the signed-in member's active family members.",
    parameters: { type: "object", properties: {} },
  },
  {
    type: "function" as const,
    name: "get_saved_addresses",
    description: "List the signed-in member's saved home-visit addresses.",
    parameters: { type: "object", properties: {} },
  },
  {
    type: "function" as const,
    name: "prepare_submit_review",
    description: "Prepare a one-tap confirmation card to submit a 1–5 star rating and review for one of the member's completed appointments.",
    parameters: {
      type: "object",
      properties: {
        appointmentId: { type: "string" },
        rating: { type: "integer", description: "Integer 1 to 5." },
        comment: { type: "string" },
      },
      required: ["appointmentId", "rating"],
    },
  },
  {
    type: "function" as const,
    name: "prepare_join_waitlist",
    description: "Prepare a one-tap confirmation card to join a provider's waitlist for a preferred date/time.",
    parameters: {
      type: "object",
      properties: {
        providerId: { type: "string" },
        serviceId: { type: "string" },
        preferredDate: { type: "string", description: "Optional YYYY-MM-DD." },
        preferredStartTime: { type: "string", description: "Optional HH:MM." },
        notes: { type: "string" },
      },
      required: ["providerId"],
    },
  },
  {
    type: "function" as const,
    name: "prepare_add_family_member",
    description: "Prepare a one-tap confirmation card to add a family member profile to the member's account.",
    parameters: {
      type: "object",
      properties: {
        firstName: { type: "string" },
        lastName: { type: "string" },
        relationship: { type: "string" },
        dateOfBirth: { type: "string", description: "Optional YYYY-MM-DD." },
        phone: { type: "string" },
      },
      required: ["firstName", "lastName", "relationship"],
    },
  },
  {
    type: "function" as const,
    name: "prepare_dispute",
    description: "Prepare a one-tap confirmation card to file a dispute or refund request on one of the member's appointments.",
    parameters: {
      type: "object",
      properties: {
        appointmentId: { type: "string" },
        reason: { type: "string" },
        description: { type: "string" },
      },
      required: ["appointmentId", "reason"],
    },
  },
];

export const PROVIDER_TOOLS = [
  {
    type: "function" as const,
    name: "provider_get_overview",
    description: "Get the signed-in provider's dashboard overview: today's/upcoming bookings, average rating, review count, active services, and available/held wallet balance.",
    parameters: { type: "object", properties: {} },
  },
  {
    type: "function" as const,
    name: "provider_list_appointments",
    description: "List upcoming or recent appointments booked with the signed-in provider.",
    parameters: {
      type: "object",
      properties: {
        includePast: { type: "boolean" },
        status: { type: "string" },
        limit: { type: "integer" },
      },
    },
  },
  {
    type: "function" as const,
    name: "provider_update_appointment_status",
    description: "Update the status of one of the signed-in provider's own appointments (confirmed, completed, cancelled, no_show).",
    parameters: {
      type: "object",
      properties: {
        appointmentId: { type: "string" },
        status: { type: "string", enum: ["confirmed", "completed", "cancelled", "no_show"] },
        reason: { type: "string" },
      },
      required: ["appointmentId", "status"],
    },
  },
  {
    type: "function" as const,
    name: "provider_get_earnings_and_payouts",
    description: "Get the provider's wallet available/held balance and recent payout requests.",
    parameters: { type: "object", properties: {} },
  },
  {
    type: "function" as const,
    name: "provider_prepare_payout_request",
    description: "Prepare a one-tap confirmation card to submit a payout request from the provider's available wallet balance.",
    parameters: {
      type: "object",
      properties: {
        amount: { type: "number", description: "Positive amount in provider's local currency." },
        method: { type: "string", description: "e.g. bank_transfer" },
        bankName: { type: "string" },
        accountHolder: { type: "string" },
        notes: { type: "string" },
      },
      required: ["amount"],
    },
  },
  {
    type: "function" as const,
    name: "provider_list_reviews",
    description: "List recent member reviews for the signed-in provider including whether they have been replied to.",
    parameters: {
      type: "object",
      properties: { limit: { type: "integer" } },
    },
  },
  {
    type: "function" as const,
    name: "provider_reply_review",
    description: "Post a public reply to one of the signed-in provider's member reviews.",
    parameters: {
      type: "object",
      properties: {
        reviewId: { type: "string" },
        reply: { type: "string" },
      },
      required: ["reviewId", "reply"],
    },
  },
  {
    type: "function" as const,
    name: "provider_list_services",
    description: "List all services offered by the signed-in provider with prices, active state, and any pending admin change status.",
    parameters: { type: "object", properties: {} },
  },
  {
    type: "function" as const,
    name: "provider_block_date",
    description: "Block or unblock a calendar date (YYYY-MM-DD) for the signed-in provider.",
    parameters: {
      type: "object",
      properties: {
        date: { type: "string", description: "Date in YYYY-MM-DD format." },
        action: { type: "string", enum: ["block", "unblock"] },
        reason: { type: "string" },
      },
      required: ["date", "action"],
    },
  },
];

export const EXTENDED_ADMIN_TOOLS = [
  {
    type: "function" as const,
    name: "admin_review_provider_application",
    description: "FULL AUTOMATION: Approve, reject, suspend, unsuspend, enable_bookings, or disable_bookings on a provider application/profile using the canonical admin endpoint.",
    parameters: {
      type: "object",
      properties: {
        providerId: { type: "string" },
        action: { type: "string", enum: ["approve", "reject", "suspend", "unsuspend", "enable_bookings", "disable_bookings"] },
        reason: { type: "string" },
      },
      required: ["providerId", "action"],
    },
  },
  {
    type: "function" as const,
    name: "admin_resolve_dispute",
    description: "FULL AUTOMATION: Update a dispute to under_review, resolved, or closed, with optional resolution note and refund.",
    parameters: {
      type: "object",
      properties: {
        disputeId: { type: "string" },
        status: { type: "string", enum: ["under_review", "resolved", "closed"] },
        resolution: { type: "string" },
        refundIssued: { type: "boolean" },
        refundAmount: { type: "number" },
      },
      required: ["disputeId", "status"],
    },
  },
  {
    type: "function" as const,
    name: "admin_review_refund",
    description: "FULL AUTOMATION: Approve, reject, partial, or record manual refund on an appointment via the canonical refunds endpoint.",
    parameters: {
      type: "object",
      properties: {
        appointmentId: { type: "string" },
        action: { type: "string", enum: ["approve", "reject", "partial", "manual"] },
        amount: { type: "number" },
        note: { type: "string" },
      },
      required: ["appointmentId", "action"],
    },
  },
  {
    type: "function" as const,
    name: "admin_adjust_wallet",
    description: "FULL AUTOMATION: Credit (positive USD) or debit (negative USD) a member's wallet with a clear description.",
    parameters: {
      type: "object",
      properties: {
        userId: { type: "string" },
        amountUsd: { type: "number", description: "Positive for credit, negative for debit (in USD)." },
        description: { type: "string" },
      },
      required: ["userId", "amountUsd", "description"],
    },
  },
  {
    type: "function" as const,
    name: "admin_review_category_request",
    description: "FULL AUTOMATION: Approve or reject a provider's pending category, subcategory, specialty, or display title change request.",
    parameters: {
      type: "object",
      properties: {
        providerId: { type: "string" },
        decision: { type: "string", enum: ["approve", "reject"] },
        reason: { type: "string" },
      },
      required: ["providerId", "decision"],
    },
  },
  {
    type: "function" as const,
    name: "admin_manage_promo_code",
    description: "FULL AUTOMATION: List, create, toggle active status, or delete promo codes.",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "create", "toggle", "delete"] },
        promoId: { type: "string" },
        code: { type: "string" },
        description: { type: "string" },
        discountType: { type: "string", enum: ["percentage", "fixed"] },
        discountValue: { type: "number" },
        maxUses: { type: "integer" },
        minAmount: { type: "number" },
        isActive: { type: "boolean" },
      },
      required: ["action"],
    },
  },
  {
    type: "function" as const,
    name: "admin_set_service_price_override",
    description: "FULL AUTOMATION: Set or clear an admin price override on a provider service.",
    parameters: {
      type: "object",
      properties: {
        serviceId: { type: "string" },
        overridePrice: { type: "number", description: "Omit or pass null to clear override." },
        clear: { type: "boolean" },
      },
      required: ["serviceId"],
    },
  },
  {
    type: "function" as const,
    name: "admin_manage_notifications",
    description: "FULL AUTOMATION: List unread admin notifications, mark all as read, or clear read notifications.",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "mark_all_read", "clear_read"] },
        limit: { type: "integer" },
      },
      required: ["action"],
    },
  },
  {
    type: "function" as const,
    name: "admin_manage_bug_reports",
    description: "FULL AUTOMATION: List open bug reports or update a bug report's status and resolution notes.",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "update_status"] },
        bugReportId: { type: "string" },
        status: { type: "string", enum: ["new", "triaged", "in_progress", "waiting_for_user", "resolved", "closed", "duplicate", "rejected"] },
        resolutionNotes: { type: "string" },
        limit: { type: "integer" },
      },
      required: ["action"],
    },
  },
  {
    type: "function" as const,
    name: "admin_get_financial_report",
    description: "Get live booking revenue, completed appointments, pending/paid payouts, and refund totals for a timeframe within admin's country scope.",
    parameters: {
      type: "object",
      properties: {
        days: { type: "integer", description: "Lookback window in days (1-365, default 30)." },
      },
    },
  },
  {
    type: "function" as const,
    name: "admin_bulk_review_items",
    description: "FULL AUTOMATION: Bulk approve or reject up to 20 pending documents, reviews, or services in one command.",
    parameters: {
      type: "object",
      properties: {
        entity: { type: "string", enum: ["documents", "reviews", "services"] },
        ids: { type: "array", items: { type: "string" } },
        decision: { type: "string", enum: ["approve", "reject"] },
        note: { type: "string" },
      },
      required: ["entity", "ids", "decision"],
    },
  },
  {
    type: "function" as const,
    name: "admin_get_audit_logs",
    description: "Inspect recent platform audit log entries (including AI agent actions) within the admin's country scope.",
    parameters: {
      type: "object",
      properties: {
        limit: { type: "integer", description: "Max rows (1-30, default 12)." },
        actionFilter: { type: "string" },
      },
    },
  },
];

// ── Extended Tool Executors ──────────────────────────────────────────────────

export async function executeExtendedCustomerTool(
  name: string,
  args: Record<string, any>,
  user: AssistantUserContext,
  lang: "en" | "hu" | "fa",
  cards: any[],
  authHeaders?: ForwardAuthHeaders,
): Promise<Record<string, any> | null> {
  const preferredCurrency = normalizeCurrency(user.preferredCurrency, countryToCurrency(user.countryCode));

  if (name === "get_my_invoices") {
    const limit = Math.max(1, Math.min(15, Number(args.limit) || 8));
    const r = await pool.query(
      `SELECT i.id, i.invoice_number, i.invoice_type, i.status, i.total_amount, i.currency, i.created_at,
              a.appointment_number
         FROM invoices i
         LEFT JOIN appointments a ON a.id = i.appointment_id
        WHERE i.patient_id = $1 OR a.patient_id = $1
        ORDER BY i.created_at DESC
        LIMIT $2`,
      [user.id, limit],
    );
    return {
      invoices: r.rows.map((row) => ({
        invoiceId: row.id,
        invoiceNumber: row.invoice_number,
        type: row.invoice_type,
        appointmentNumber: row.appointment_number,
        status: row.status,
        total: formatMoney(Number(row.total_amount || 0), normalizeCurrency(row.currency, preferredCurrency), lang, preferredCurrency),
        date: row.created_at ? new Date(row.created_at).toISOString().slice(0, 10) : null,
      })),
    };
  }

  if (name === "check_promo_code") {
    const code = String(args.code || "").trim().toUpperCase();
    if (!code) return { error: "code is required" };
    const fwd = await forwardInternalApi("/api/promo-codes/validate", "POST", authHeaders, {
      code,
      amount: args.amount != null ? Number(args.amount) : 100,
      providerId: args.providerId || undefined,
    });
    if (!fwd.ok) return { valid: false, message: fwd.data?.message || "Invalid or expired promo code." };
    return { valid: true, ...fwd.data };
  }

  if (name === "get_family_members") {
    const r = await pool.query(
      `SELECT id, first_name, last_name, relationship, date_of_birth, phone, is_active
         FROM family_members WHERE primary_user_id = $1 AND is_active = TRUE ORDER BY created_at DESC`,
      [user.id],
    );
    return { familyMembers: r.rows };
  }

  if (name === "get_saved_addresses") {
    const r = await pool.query(
      `SELECT id, nickname, address_line1, city, postal_code, country, is_default
         FROM saved_addresses WHERE user_id = $1 ORDER BY is_default DESC, created_at DESC`,
      [user.id],
    );
    return { addresses: r.rows };
  }

  if (name === "prepare_submit_review") {
    const appointmentId = String(args.appointmentId || "").trim();
    const rating = Math.round(Number(args.rating));
    const comment = typeof args.comment === "string" ? args.comment.trim().slice(0, 1000) : "";
    if (!appointmentId || !Number.isInteger(rating) || rating < 1 || rating > 5) {
      return { error: "Valid appointmentId and rating (1-5) are required." };
    }
    const r = await pool.query(
      `SELECT a.id, a.appointment_number, a.status, s.name AS service_name,
              CONCAT_WS(' ', pu.first_name, pu.last_name) AS provider_name
         FROM appointments a
         JOIN providers p ON p.id = a.provider_id
         LEFT JOIN users pu ON pu.id = p.user_id
         LEFT JOIN services s ON s.id = a.service_id
        WHERE a.id = $1 AND a.patient_id = $2`,
      [appointmentId, user.id],
    );
    if (!r.rows[0]) return { error: "Appointment not found in your account." };
    const appt = r.rows[0];
    if (appt.status !== "completed") return { error: `Only completed appointments can be reviewed (status is ${appt.status}).` };
    const { token, expiresAt } = await mintConfirmTokenDb(user.id, "submit_review", { appointmentId, rating, comment });
    cards.push({
      id: crypto.randomUUID(),
      kind: "submit_review",
      title: `Review #${appt.appointment_number || appointmentId.slice(0, 8)}`,
      confirmToken: token,
      appointmentId,
      providerName: appt.provider_name || "Provider",
      serviceName: appt.service_name || "Consultation",
      rating,
      comment,
      expiresAt,
    });
    return { staged: true, requiresUserTap: true, rating };
  }

  if (name === "prepare_join_waitlist") {
    const providerId = String(args.providerId || "").trim();
    const serviceId = typeof args.serviceId === "string" ? args.serviceId.trim() : undefined;
    const preferredDate = typeof args.preferredDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(args.preferredDate) ? args.preferredDate : undefined;
    const preferredStartTime = typeof args.preferredStartTime === "string" && /^\d{2}:\d{2}$/.test(args.preferredStartTime) ? args.preferredStartTime : undefined;
    const notes = typeof args.notes === "string" ? args.notes.slice(0, 400) : undefined;
    const pq = await pool.query(
      `SELECT p.id, CONCAT_WS(' ', u.first_name, u.last_name) AS name FROM providers p JOIN users u ON u.id = p.user_id WHERE p.id = $1`,
      [providerId],
    );
    if (!pq.rows[0]) return { error: "Provider not found." };
    const { token, expiresAt } = await mintConfirmTokenDb(user.id, "join_waitlist", {
      providerId,
      serviceId,
      preferredDate,
      preferredStartTime,
      notes,
    });
    cards.push({
      id: crypto.randomUUID(),
      kind: "join_waitlist",
      title: `Join waitlist`,
      confirmToken: token,
      providerId,
      providerName: pq.rows[0].name || "Provider",
      preferredDate: preferredDate || "",
      preferredStartTime: preferredStartTime || "",
      notes: notes || "",
      expiresAt,
    });
    return { staged: true, requiresUserTap: true, providerName: pq.rows[0].name };
  }

  if (name === "prepare_add_family_member") {
    const firstName = String(args.firstName || "").trim().slice(0, 80);
    const lastName = String(args.lastName || "").trim().slice(0, 80);
    const relationship = String(args.relationship || "").trim().slice(0, 50);
    if (!firstName || !lastName || !relationship) return { error: "firstName, lastName, and relationship are required." };
    const dateOfBirth = typeof args.dateOfBirth === "string" ? args.dateOfBirth.trim() : undefined;
    const phone = typeof args.phone === "string" ? args.phone.trim() : undefined;
    const { token, expiresAt } = await mintConfirmTokenDb(user.id, "add_family_member", {
      firstName,
      lastName,
      relationship,
      dateOfBirth,
      phone,
    });
    cards.push({
      id: crypto.randomUUID(),
      kind: "add_family_member",
      title: `Add ${firstName} ${lastName}`,
      confirmToken: token,
      fullName: `${firstName} ${lastName}`,
      relationship,
      dateOfBirth: dateOfBirth || "",
      phone: phone || "",
      expiresAt,
    });
    return { staged: true, requiresUserTap: true, fullName: `${firstName} ${lastName}`, relationship };
  }

  if (name === "prepare_dispute") {
    const appointmentId = String(args.appointmentId || "").trim();
    const reason = String(args.reason || "").trim().slice(0, 300);
    const description = typeof args.description === "string" ? args.description.trim().slice(0, 1500) : "";
    if (!appointmentId || reason.length < 5) return { error: "appointmentId and a clear reason (5+ chars) are required." };
    const aq = await pool.query(
      `SELECT id, appointment_number FROM appointments WHERE id = $1 AND patient_id = $2`,
      [appointmentId, user.id],
    );
    if (!aq.rows[0]) return { error: "Appointment not found in your account." };
    const { token, expiresAt } = await mintConfirmTokenDb(user.id, "dispute", { appointmentId, reason, description });
    cards.push({
      id: crypto.randomUUID(),
      kind: "dispute",
      title: `Dispute #${aq.rows[0].appointment_number || appointmentId.slice(0, 8)}`,
      confirmToken: token,
      appointmentId,
      appointmentNumber: aq.rows[0].appointment_number ?? null,
      reason,
      description,
      expiresAt,
    });
    return { staged: true, requiresUserTap: true };
  }

  return null;
}

export async function executeProviderTool(
  name: string,
  args: Record<string, any>,
  user: AssistantUserContext,
  lang: "en" | "hu" | "fa",
  cards: any[],
  authHeaders?: ForwardAuthHeaders,
): Promise<Record<string, any>> {
  const provider = await storage.getProviderByUserId(user.id);
  if (!provider) return { error: "Provider profile not found for this account." };
  const currency = normalizeCurrency(countryToCurrency(provider.countryCode || user.countryCode), "HUF");

  if (name === "provider_get_overview") {
    const [todayR, upR, revR, svcR, walR] = await Promise.all([
      pool.query(`SELECT COUNT(*)::int AS c FROM appointments WHERE provider_id = $1 AND date = CURRENT_DATE::text AND status::text NOT IN ('cancelled','rejected')`, [provider.id]),
      pool.query(`SELECT COUNT(*)::int AS c FROM appointments WHERE provider_id = $1 AND date >= CURRENT_DATE::text AND status::text IN ('pending','confirmed')`, [provider.id]),
      pool.query(`SELECT COALESCE(AVG(rating),0)::float AS avg, COUNT(*)::int AS c FROM reviews WHERE provider_id = $1 AND status = 'approved'`, [provider.id]),
      pool.query(`SELECT COUNT(*)::int AS c FROM services WHERE provider_id = $1 AND is_active = TRUE`, [provider.id]),
      pool.query(`SELECT available_balance, held_balance FROM provider_wallets WHERE provider_id = $1 LIMIT 1`, [provider.id]),
    ]);
    return {
      providerId: provider.id,
      status: provider.status,
      isVerified: provider.isVerified,
      todayAppointments: todayR.rows[0].c,
      upcomingAppointments: upR.rows[0].c,
      averageRating: Math.round(Number(revR.rows[0]?.avg || 0) * 10) / 10,
      reviewCount: revR.rows[0].c,
      activeServices: svcR.rows[0].c,
      availableBalanceUsd: Number(walR.rows[0]?.available_balance || 0),
      heldBalanceUsd: Number(walR.rows[0]?.held_balance || 0),
    };
  }

  if (name === "provider_list_appointments") {
    const includePast = Boolean(args.includePast);
    const limit = Math.max(1, Math.min(20, Number(args.limit) || 10));
    const statusFilter = typeof args.status === "string" && args.status ? args.status : null;
    const params: any[] = [provider.id];
    const conds = [`a.provider_id = $1`];
    if (!includePast) conds.push(`a.date >= CURRENT_DATE::text`);
    if (statusFilter) {
      params.push(statusFilter);
      conds.push(`a.status::text = $${params.length}`);
    }
    params.push(limit);
    const r = await pool.query(
      `SELECT a.id, a.appointment_number, a.date, a.start_time, a.end_time, a.visit_type, a.status,
              s.name AS service_name, CONCAT_WS(' ', pa.first_name, pa.last_name) AS patient_name
         FROM appointments a
         LEFT JOIN users pa ON pa.id = a.patient_id
         LEFT JOIN services s ON s.id = a.service_id
        WHERE ${conds.join(" AND ")}
        ORDER BY a.date ${includePast ? "DESC" : "ASC"}, a.start_time ASC
        LIMIT $${params.length}`,
      params,
    );
    return { appointments: r.rows };
  }

  if (name === "provider_update_appointment_status") {
    const appointmentId = String(args.appointmentId || "").trim();
    const status = String(args.status || "");
    const reason = typeof args.reason === "string" ? args.reason.slice(0, 300) : null;
    if (!["confirmed", "completed", "cancelled", "no_show"].includes(status)) {
      return { error: "Invalid status." };
    }
    const aq = await pool.query(
      `SELECT id, appointment_number, status, patient_id, country_code FROM appointments WHERE id = $1 AND provider_id = $2`,
      [appointmentId, provider.id],
    );
    if (!aq.rows[0]) return { error: "Appointment not found for your provider account." };
    await pool.query(`UPDATE appointments SET status = $1, updated_at = NOW() WHERE id = $2`, [status, appointmentId]);
    await writeExtendedAudit(user.id, "provider_appointment_status", "appointment", appointmentId, { from: aq.rows[0].status, to: status, reason }, aq.rows[0].country_code);
    cards.push({
      id: crypto.randomUUID(),
      kind: "admin_action",
      title: "Appointment Updated",
      action: status,
      targetId: appointmentId,
      summary: `Appointment #${aq.rows[0].appointment_number || appointmentId.slice(0, 8)} → ${status}.`,
      status: "completed",
    });
    return { ok: true, appointmentId, status };
  }

  if (name === "provider_get_earnings_and_payouts") {
    const [walR, payR] = await Promise.all([
      pool.query(`SELECT available_balance, held_balance, is_frozen FROM provider_wallets WHERE provider_id = $1 LIMIT 1`, [provider.id]),
      pool.query(`SELECT id, amount, currency, display_amount, display_currency, method, status, created_at FROM payout_requests WHERE provider_id = $1 ORDER BY created_at DESC LIMIT 8`, [provider.id]),
    ]);
    return {
      availableBalanceUsd: Number(walR.rows[0]?.available_balance || 0),
      heldBalanceUsd: Number(walR.rows[0]?.held_balance || 0),
      isFrozen: Boolean(walR.rows[0]?.is_frozen),
      recentPayouts: payR.rows.map((r) => ({
        id: r.id,
        amount: formatMoney(Number(r.display_amount ?? r.amount ?? 0), normalizeCurrency(r.display_currency || r.currency, currency), lang, currency),
        method: r.method,
        status: r.status,
        date: r.created_at ? new Date(r.created_at).toISOString().slice(0, 10) : null,
      })),
    };
  }

  if (name === "provider_prepare_payout_request") {
    const amount = Number(args.amount);
    if (!Number.isFinite(amount) || amount <= 0) return { error: "Positive amount is required." };
    const method = String(args.method || "bank_transfer").slice(0, 60);
    const bankName = typeof args.bankName === "string" ? args.bankName.slice(0, 100) : "";
    const accountHolder = typeof args.accountHolder === "string" ? args.accountHolder.slice(0, 100) : "";
    const notes = typeof args.notes === "string" ? args.notes.slice(0, 300) : "";
    const { token, expiresAt } = await mintConfirmTokenDb(user.id, "provider_payout", {
      amount,
      method,
      bankName,
      accountHolder,
      notes,
    });
    cards.push({
      id: crypto.randomUUID(),
      kind: "provider_payout",
      title: `Request Payout`,
      confirmToken: token,
      amountFormatted: formatMoney(amount, currency, lang, currency),
      amount,
      method,
      bankName,
      notes,
      expiresAt,
    });
    return { staged: true, requiresUserTap: true, amount, currency };
  }

  if (name === "provider_list_reviews") {
    const limit = Math.max(1, Math.min(20, Number(args.limit) || 10));
    const r = await pool.query(
      `SELECT id, rating, comment, status, provider_reply, created_at
         FROM reviews WHERE provider_id = $1 ORDER BY created_at DESC LIMIT $2`,
      [provider.id, limit],
    );
    return { reviews: r.rows };
  }

  if (name === "provider_reply_review") {
    const reviewId = String(args.reviewId || "").trim();
    const reply = String(args.reply || "").trim().slice(0, 1000);
    if (!reviewId || !reply) return { error: "reviewId and reply are required." };
    const fwd = await forwardInternalApi(`/api/reviews/${encodeURIComponent(reviewId)}/reply`, "PATCH", authHeaders, { reply });
    if (!fwd.ok) return { error: fwd.data?.message || "Failed to post reply." };
    cards.push({
      id: crypto.randomUUID(),
      kind: "admin_action",
      title: "Review Reply Posted",
      action: "replied",
      targetId: reviewId,
      summary: `Replied: "${reply.slice(0, 80)}${reply.length > 80 ? "…" : ""}"`,
      status: "completed",
    });
    return { ok: true, reviewId };
  }

  if (name === "provider_list_services") {
    const r = await pool.query(
      `SELECT id, name, price, currency, duration, location_mode, is_active, pending_change_status
         FROM services WHERE provider_id = $1 ORDER BY name ASC`,
      [provider.id],
    );
    return { services: r.rows };
  }

  if (name === "provider_block_date") {
    const date = String(args.date || "").trim();
    const action = String(args.action || "");
    const reason = typeof args.reason === "string" ? args.reason.slice(0, 200) : "Blocked via AI Assistant";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: "Valid YYYY-MM-DD date required." };
    if (action === "block") {
      const fwd = await forwardInternalApi("/api/provider/availability-exceptions", "POST", authHeaders, { date, reason });
      if (!fwd.ok) return { error: fwd.data?.message || "Could not block date." };
      cards.push({ id: crypto.randomUUID(), kind: "admin_action", title: "Date Blocked", action: "block", targetId: date, summary: `${date} blocked (${reason}).`, status: "completed" });
      return { ok: true, date, action: "blocked" };
    }
    if (action === "unblock") {
      const fwd = await forwardInternalApi(`/api/provider/availability-exceptions/${encodeURIComponent(date)}`, "DELETE", authHeaders);
      if (!fwd.ok) return { error: fwd.data?.message || "Could not unblock date." };
      cards.push({ id: crypto.randomUUID(), kind: "admin_action", title: "Date Unblocked", action: "unblock", targetId: date, summary: `${date} is now available again.`, status: "completed" });
      return { ok: true, date, action: "unblocked" };
    }
    return { error: "action must be block or unblock." };
  }

  return { error: `Unknown provider tool: ${name}` };
}

export async function executeExtendedAdminTool(
  name: string,
  args: Record<string, any>,
  user: AssistantUserContext,
  cards: any[],
  authHeaders?: ForwardAuthHeaders,
): Promise<Record<string, any> | null> {
  if (!isAdminRole(user.role)) return { error: "Forbidden: admin role required." };
  const isGlobal = user.role === "global_admin";
  const adminActor: any = { id: user.id, role: user.role, countryCode: user.countryCode };
  const cc = isGlobal ? null : (user.countryCode || "HU");

  if (name === "admin_review_provider_application") {
    const providerId = String(args.providerId || "").trim();
    const action = String(args.action || "");
    const reason = typeof args.reason === "string" ? args.reason.slice(0, 400) : undefined;
    const prov = await storage.getProvider(providerId);
    if (!prov) return { error: "Provider not found." };
    if (!canAccessCountry(adminActor, prov.countryCode)) return { error: "Cross-country access denied." };
    const fwd = await forwardInternalApi(`/api/admin/providers/${encodeURIComponent(providerId)}/actions`, "POST", authHeaders, { action, reason });
    if (!fwd.ok) return { error: fwd.data?.error || fwd.data?.message || "Failed to update provider." };
    await writeExtendedAudit(user.id, `provider_${action}`, "provider", providerId, { reason }, prov.countryCode);
    cards.push({ id: crypto.randomUUID(), kind: "admin_action", title: `Provider ${action}`, action, targetId: providerId, summary: fwd.data?.message || `Provider marked ${action}.`, status: "completed" });
    return { ok: true, providerId, action, message: fwd.data?.message };
  }

  if (name === "admin_resolve_dispute") {
    const disputeId = String(args.disputeId || "").trim();
    const dq = await pool.query(`SELECT country_code FROM disputes WHERE id = $1`, [disputeId]);
    if (!dq.rows[0]) return { error: "Dispute not found." };
    if (!canAccessCountry(adminActor, dq.rows[0].country_code)) return { error: "Cross-country access denied." };
    const fwd = await forwardInternalApi(`/api/admin/disputes/${encodeURIComponent(disputeId)}`, "PATCH", authHeaders, {
      status: args.status,
      resolution: args.resolution,
      refundIssued: args.refundIssued,
      refundAmount: args.refundAmount,
    });
    if (!fwd.ok) return { error: fwd.data?.message || "Failed to resolve dispute." };
    await writeExtendedAudit(user.id, "dispute_resolve", "dispute", disputeId, { status: args.status, refundAmount: args.refundAmount }, dq.rows[0].country_code);
    cards.push({ id: crypto.randomUUID(), kind: "admin_action", title: `Dispute ${args.status}`, action: String(args.status), targetId: disputeId, summary: args.resolution || `Dispute marked ${args.status}.`, status: "completed" });
    return { ok: true, disputeId, status: args.status };
  }

  if (name === "admin_review_refund") {
    const appointmentId = String(args.appointmentId || "").trim();
    const aq = await pool.query(`SELECT country_code, appointment_number FROM appointments WHERE id = $1`, [appointmentId]);
    if (!aq.rows[0]) return { error: "Appointment not found." };
    if (!canAccessCountry(adminActor, aq.rows[0].country_code)) return { error: "Cross-country access denied." };
    const fwd = await forwardInternalApi(`/api/admin/refunds/${encodeURIComponent(appointmentId)}/process`, "POST", authHeaders, {
      action: args.action,
      amount: args.amount,
      note: args.note,
    });
    if (!fwd.ok) return { error: fwd.data?.message || "Refund processing failed." };
    await writeExtendedAudit(user.id, "refund_process", "appointment", appointmentId, { action: args.action, amount: args.amount }, aq.rows[0].country_code);
    cards.push({ id: crypto.randomUUID(), kind: "admin_action", title: `Refund ${args.action}`, action: String(args.action), targetId: appointmentId, summary: `Appointment #${aq.rows[0].appointment_number || appointmentId.slice(0, 8)} refund ${args.action}.`, status: "completed" });
    return { ok: true, appointmentId, result: fwd.data };
  }

  if (name === "admin_adjust_wallet") {
    const targetUserId = String(args.userId || "").trim();
    const amountUsd = Number(args.amountUsd);
    const description = String(args.description || "Admin agent adjustment").slice(0, 240);
    if (!targetUserId || !Number.isFinite(amountUsd) || amountUsd === 0) return { error: "Valid userId and non-zero amountUsd required." };
    const fwd = await forwardInternalApi(`/api/admin/wallets/${encodeURIComponent(targetUserId)}/adjust`, "POST", authHeaders, {
      amount: amountUsd,
      description,
      type: "admin_adjust",
    });
    if (!fwd.ok) return { error: fwd.data?.message || "Wallet adjustment failed." };
    await writeExtendedAudit(user.id, "wallet_adjust", "wallet", targetUserId, { amountUsd, description });
    cards.push({ id: crypto.randomUUID(), kind: "admin_action", title: amountUsd > 0 ? "Wallet Credited" : "Wallet Debited", action: amountUsd > 0 ? "credit" : "debit", targetId: targetUserId, summary: `${amountUsd > 0 ? "+" : ""}$${amountUsd.toFixed(2)} USD — ${description}`, status: "completed" });
    return { ok: true, userId: targetUserId, amountUsd };
  }

  if (name === "admin_review_category_request") {
    const providerId = String(args.providerId || "").trim();
    const decision = String(args.decision || "");
    const fwd = await forwardInternalApi(`/api/admin/providers/${encodeURIComponent(providerId)}/approve-category-change`, "POST", authHeaders, {
      decision,
      reason: args.reason,
    });
    if (!fwd.ok) return { error: fwd.data?.message || "Failed to process category request." };
    cards.push({ id: crypto.randomUUID(), kind: "admin_action", title: `Category Change ${decision}`, action: decision, targetId: providerId, summary: fwd.data?.message || `Category change ${decision}d.`, status: "completed" });
    return { ok: true, providerId, decision };
  }

  if (name === "admin_manage_promo_code") {
    const action = String(args.action || "");
    if (action === "list") {
      const r = await pool.query(`SELECT id, code, discount_type, discount_value, max_uses, used_count, is_active, valid_until FROM promo_codes ORDER BY created_at DESC LIMIT 20`);
      return { promos: r.rows };
    }
    if (action === "create") {
      const fwd = await forwardInternalApi("/api/admin/promo-codes", "POST", authHeaders, {
        code: String(args.code || "").trim().toUpperCase(),
        description: args.description || "",
        discountType: args.discountType || "percentage",
        discountValue: Number(args.discountValue || 10),
        maxUses: args.maxUses ?? null,
        minAmount: args.minAmount ?? null,
        isActive: args.isActive !== false,
      });
      if (!fwd.ok) return { error: fwd.data?.message || "Could not create promo code." };
      cards.push({ id: crypto.randomUUID(), kind: "admin_action", title: "Promo Code Created", action: "create", targetId: fwd.data?.id || "", summary: `${String(args.code || "").toUpperCase()} (${args.discountValue}${args.discountType === "fixed" ? "" : "%"}) created.`, status: "completed" });
      return { ok: true, promo: fwd.data };
    }
    if (action === "toggle" && args.promoId) {
      const fwd = await forwardInternalApi(`/api/admin/promo-codes/${encodeURIComponent(String(args.promoId))}`, "PATCH", authHeaders, { isActive: Boolean(args.isActive) });
      if (!fwd.ok) return { error: fwd.data?.message || "Could not update promo code." };
      cards.push({ id: crypto.randomUUID(), kind: "admin_action", title: "Promo Updated", action: "toggle", targetId: String(args.promoId), summary: `Promo set ${args.isActive ? "active" : "inactive"}.`, status: "completed" });
      return { ok: true };
    }
    if (action === "delete" && args.promoId) {
      const fwd = await forwardInternalApi(`/api/admin/promo-codes/${encodeURIComponent(String(args.promoId))}`, "DELETE", authHeaders);
      if (!fwd.ok) return { error: fwd.data?.message || "Could not delete promo code." };
      cards.push({ id: crypto.randomUUID(), kind: "admin_action", title: "Promo Deleted", action: "delete", targetId: String(args.promoId), summary: "Promo code deleted.", status: "completed" });
      return { ok: true };
    }
    return { error: "Invalid promo action or missing promoId." };
  }

  if (name === "admin_set_service_price_override") {
    const serviceId = String(args.serviceId || "").trim();
    const svcQ = await pool.query(`SELECT s.id, s.name, p.country_code FROM services s JOIN providers p ON p.id = s.provider_id WHERE s.id = $1`, [serviceId]);
    if (!svcQ.rows[0]) return { error: "Service not found." };
    if (!canAccessCountry(adminActor, svcQ.rows[0].country_code)) return { error: "Cross-country access denied." };
    const overrideVal = args.clear ? null : Number(args.overridePrice);
    if (!args.clear && (!Number.isFinite(overrideVal!) || overrideVal! < 0)) return { error: "Valid overridePrice or clear=true required." };
    await pool.query(`UPDATE services SET admin_price_override = $1 WHERE id = $2`, [overrideVal, serviceId]);
    await writeExtendedAudit(user.id, "service_price_override", "service", serviceId, { overridePrice: overrideVal }, svcQ.rows[0].country_code);
    cards.push({ id: crypto.randomUUID(), kind: "admin_action", title: "Price Override Updated", action: args.clear ? "clear" : "set", targetId: serviceId, summary: args.clear ? `Cleared override on "${svcQ.rows[0].name}".` : `Set override on "${svcQ.rows[0].name}" to ${overrideVal}.`, status: "completed" });
    return { ok: true, serviceId, overridePrice: overrideVal };
  }

  if (name === "admin_manage_notifications") {
    const action = String(args.action || "");
    if (action === "list") {
      const limit = Math.max(1, Math.min(20, Number(args.limit) || 10));
      const r = await pool.query(
        `SELECT id, type, title, message, severity, is_read, created_at FROM admin_notifications
          ${cc ? "WHERE country_code::text = $1" : ""}
          ORDER BY created_at DESC LIMIT $${cc ? 2 : 1}`,
        cc ? [cc, limit] : [limit],
      );
      return { notifications: r.rows };
    }
    if (action === "mark_all_read") {
      await forwardInternalApi("/api/admin/notifications/mark-all-read", "PATCH", authHeaders);
      cards.push({ id: crypto.randomUUID(), kind: "admin_action", title: "Notifications Read", action: "mark_all_read", targetId: "all", summary: "Marked all admin notifications as read.", status: "completed" });
      return { ok: true };
    }
    if (action === "clear_read") {
      await forwardInternalApi("/api/admin/notifications/clear-read", "DELETE", authHeaders);
      cards.push({ id: crypto.randomUUID(), kind: "admin_action", title: "Notifications Cleared", action: "clear_read", targetId: "read", summary: "Cleared read admin notifications.", status: "completed" });
      return { ok: true };
    }
    return { error: "Invalid notification action." };
  }

  if (name === "admin_manage_bug_reports") {
    const action = String(args.action || "");
    if (action === "list") {
      const limit = Math.max(1, Math.min(20, Number(args.limit) || 10));
      const r = await pool.query(
        `SELECT id, title, severity, priority, status, country_code, created_at FROM bug_reports
          WHERE soft_deleted = FALSE AND status NOT IN ('resolved','closed')${cc ? " AND country_code::text = $1" : ""}
          ORDER BY created_at DESC LIMIT $${cc ? 2 : 1}`,
        cc ? [cc, limit] : [limit],
      );
      return { bugReports: r.rows };
    }
    if (action === "update_status" && args.bugReportId && args.status) {
      const fwd = await forwardInternalApi(`/api/bug-reports/${encodeURIComponent(String(args.bugReportId))}/status`, "PATCH", authHeaders, {
        status: args.status,
        resolutionNotes: args.resolutionNotes,
      });
      if (!fwd.ok) return { error: fwd.data?.message || "Failed to update bug report." };
      cards.push({ id: crypto.randomUUID(), kind: "admin_action", title: "Bug Report Updated", action: String(args.status), targetId: String(args.bugReportId), summary: `Bug report → ${args.status}.`, status: "completed" });
      return { ok: true };
    }
    return { error: "Invalid bug report action." };
  }

  if (name === "admin_get_financial_report") {
    const days = Math.max(1, Math.min(365, Number(args.days) || 30));
    const [apptR, payR, payoutR] = await Promise.all([
      pool.query(
        `SELECT COUNT(*)::int AS total_bookings,
                COUNT(*) FILTER (WHERE status = 'completed')::int AS completed,
                COUNT(*) FILTER (WHERE status::text LIKE 'cancelled%')::int AS cancelled,
                COALESCE(SUM(CASE
                  WHEN final_total_usd IS NOT NULL THEN final_total_usd::numeric
                  WHEN UPPER(COALESCE(booking_currency, display_currency, CASE WHEN country_code::text IN ('HU','IR') THEN '' ELSE 'USD' END)) = 'USD' THEN COALESCE(total_amount, 0)::numeric
                  WHEN exchange_rate_used IS NOT NULL AND exchange_rate_used::numeric > 0 THEN ROUND(COALESCE(total_amount, 0)::numeric / (CASE WHEN UPPER(COALESCE(booking_currency, display_currency, CASE WHEN country_code::text = 'IR' THEN 'IRR' WHEN country_code::text = 'HU' THEN 'HUF' ELSE '' END)) IN ('HUF','IRR','JPY','KRW') AND exchange_rate_used::numeric < 1 THEN 1.0 / exchange_rate_used::numeric ELSE exchange_rate_used::numeric END), 2)
                  ELSE 0
                END) FILTER (WHERE status NOT IN ('cancelled','rejected','expired')), 0)::float AS gross_volume
           FROM appointments
          WHERE created_at >= NOW() - ($1::int || ' days')::interval${cc ? " AND country_code::text = $2" : ""}`,
        cc ? [days, cc] : [days],
      ),
      pool.query(
        `SELECT COALESCE(SUM(p.amount) FILTER (WHERE p.status = 'paid'), 0)::float AS collected_usd,
                COALESCE(SUM(p.amount) FILTER (WHERE p.status = 'refunded'), 0)::float AS refunded_usd
           FROM payments p
           JOIN appointments a ON a.id = p.appointment_id
          WHERE p.created_at >= NOW() - ($1::int || ' days')::interval${cc ? " AND a.country_code::text = $2" : ""}`,
        cc ? [days, cc] : [days],
      ),
      pool.query(
        `SELECT COUNT(*) FILTER (WHERE pr.status = 'pending')::int AS pending_payouts,
                COALESCE(SUM(pr.amount) FILTER (WHERE pr.status IN ('approved','paid')), 0)::float AS payouts_total
           FROM payout_requests pr
           JOIN providers p ON p.id = pr.provider_id
          WHERE pr.created_at >= NOW() - ($1::int || ' days')::interval${cc ? " AND p.country_code::text = $2" : ""}`,
        cc ? [days, cc] : [days],
      ),
    ]);
    return {
      periodDays: days,
      scope: cc || "ALL_COUNTRIES",
      ...apptR.rows[0],
      ...payR.rows[0],
      ...payoutR.rows[0],
    };
  }

  if (name === "admin_bulk_review_items") {
    const entity = String(args.entity || "");
    const ids = Array.isArray(args.ids) ? args.ids.map(String).slice(0, 20) : [];
    const decision = String(args.decision || "");
    const note = typeof args.note === "string" ? args.note.slice(0, 300) : undefined;
    if (ids.length === 0 || !["approve", "reject"].includes(decision)) return { error: "ids array and decision (approve|reject) required." };
    let succeeded = 0;
    const failed: string[] = [];

    for (const id of ids) {
      try {
        if (entity === "documents") {
          const dq = await pool.query(`SELECT d.id, d.provider_id, p.country_code FROM provider_documents d JOIN providers p ON p.id = d.provider_id WHERE d.id = $1`, [id]);
          if (!dq.rows[0] || !canAccessCountry(adminActor, dq.rows[0].country_code)) { failed.push(id); continue; }
          const status = normalizeDocStatus(decision === "approve" ? "approved" : "rejected");
          await storage.updateProviderDocumentStatus(id, status, note, user.id);
          await recomputeProviderVerificationState(dq.rows[0].provider_id, user.id, dq.rows[0].country_code ?? null).catch(() => {});
          await writeExtendedAudit(user.id, "bulk_document_review", "provider_document", id, { status }, dq.rows[0].country_code);
          succeeded++;
        } else if (entity === "reviews") {
          const rq = await pool.query(`SELECT r.id, p.country_code FROM reviews r JOIN providers p ON p.id = r.provider_id WHERE r.id = $1`, [id]);
          if (!rq.rows[0] || !canAccessCountry(adminActor, rq.rows[0].country_code)) { failed.push(id); continue; }
          const status = decision === "approve" ? "approved" : "rejected";
          await pool.query(`UPDATE reviews SET status = $1 WHERE id = $2`, [status, id]);
          await writeExtendedAudit(user.id, "bulk_review_moderate", "review", id, { status }, rq.rows[0].country_code);
          succeeded++;
        } else if (entity === "services") {
          const sq = await pool.query(`SELECT s.id, p.country_code FROM services s JOIN providers p ON p.id = s.provider_id WHERE s.id = $1`, [id]);
          if (!sq.rows[0] || !canAccessCountry(adminActor, sq.rows[0].country_code)) { failed.push(id); continue; }
          if (decision === "approve") {
            await pool.query(`UPDATE services SET is_active = true, pending_change_status = NULL, pending_changes = NULL, pending_change_reviewed_by = $1, pending_change_reviewed_at = NOW() WHERE id = $2`, [user.id, id]);
          } else {
            await pool.query(`UPDATE services SET pending_change_status = 'rejected', pending_change_reviewed_by = $1, pending_change_reviewed_at = NOW(), pending_change_reason = $2 WHERE id = $3`, [user.id, note || "Rejected in bulk", id]);
          }
          await writeExtendedAudit(user.id, "bulk_service_review", "service", id, { decision }, sq.rows[0].country_code);
          succeeded++;
        }
      } catch {
        failed.push(id);
      }
    }
    fireAdminNotification("service_approved", `Bulk ${entity} review`, `${succeeded} ${entity} ${decision}d via Admin Agent.`, { countryCode: cc, severity: "info" });
    cards.push({ id: crypto.randomUUID(), kind: "admin_action", title: `Bulk ${entity} (${decision})`, action: decision, targetId: `${succeeded}/${ids.length}`, summary: `Processed ${succeeded} of ${ids.length}${failed.length ? ` (${failed.length} skipped)` : ""}.`, status: succeeded > 0 ? "completed" : "failed" });
    return { ok: true, succeeded, failed };
  }

  if (name === "admin_get_audit_logs") {
    const limit = Math.max(1, Math.min(30, Number(args.limit) || 12));
    const filter = typeof args.actionFilter === "string" && args.actionFilter.trim() ? `%${args.actionFilter.trim()}%` : null;
    const params: any[] = [];
    const conds: string[] = [];
    if (cc) { params.push(cc); conds.push(`country_code::text = $${params.length}`); }
    if (filter) { params.push(filter); conds.push(`(action ILIKE $${params.length} OR entity_type ILIKE $${params.length})`); }
    params.push(limit);
    const r = await pool.query(
      `SELECT id, user_id, action, entity_type, entity_id, details, country_code, created_at
         FROM audit_logs
        ${conds.length ? `WHERE ${conds.join(" AND ")}` : ""}
        ORDER BY created_at DESC LIMIT $${params.length}`,
      params,
    );
    return { logs: r.rows };
  }

  return null;
}
