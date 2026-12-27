/**
 * GoldenLife Gemini Tool-Calling Agent (Customer + Full-Automation Admin).
 *
 * Uses @google/genai Interactions API (`ai.interactions.create`) server-side with
 * `store: false` and stateless step replay so zero end-user prompts are retained
 * on upstream servers and cross-user state cannot leak.
 *
 * Security model:
 *   - Customer read tools are strictly scoped to `user.id` and `user.countryCode`.
 *   - Customer write tools NEVER execute silently; they return an Action Card backed
 *     by a single-use, 5-minute server-side confirmation token bound to `user.id`.
 *   - Admin tools require `isAdminRole(user.role)` AND enforce `canAccessCountry(...)`
 *     on every target record, write `audit_logs`, and return an `admin_action` card.
 */
import crypto from "crypto";
import { GoogleGenAI } from "@google/genai";
import { pool } from "../../db";
import { storage } from "../../storage";
import { getRates, fromUSDSync, toUSDSync } from "../../services/currency";
import { isAdminRole, canAccessCountry } from "../../middleware/country";
import { normalizeDocStatus, recomputeProviderVerificationState } from "../../lib/verification";
import { fireAdminNotification } from "../../routes/shared/helpers";
import {
  countryToCurrency,
  formatMoney,
  normalizeCurrency,
  resolveAppointmentAmountAndCurrency,
  type AssistantUserContext,
} from "./assistant-data";
import { roundCurrencyAmount } from "@shared/currency";
import { consumeConfirmTokenDb, mintConfirmTokenDb, type ConfirmTokenKind } from "./agent-db";
import {
  EXTENDED_ADMIN_TOOLS,
  EXTENDED_CUSTOMER_TOOLS,
  PROVIDER_TOOLS,
  executeExtendedAdminTool,
  executeExtendedCustomerTool,
  executeProviderTool,
  type ForwardAuthHeaders,
} from "./agent-tools-extended";
import {
  AUTONOMOUS_ADMIN_TOOLS,
  AUTONOMOUS_CUSTOMER_TOOLS,
  AUTONOMOUS_PROVIDER_TOOLS,
  buildFollowUpSuggestions,
  describeToolCall,
  executeAutonomousAdminTool,
  executeAutonomousCustomerTool,
  executeAutonomousProviderTool,
  summarizeToolResult,
  type AgentTraceEvent,
} from "./agent-tools-autonomous";
import {
  POWERPACK_ADMIN_TOOLS,
  POWERPACK_CUSTOMER_TOOLS,
  POWERPACK_PROVIDER_TOOLS,
  executePowerpackAdminTool,
  executePowerpackCustomerTool,
  executePowerpackProviderTool,
} from "./agent-tools-powerpack";
import {
  SUPER_ADMIN_TOOLS,
  SUPER_CUSTOMER_TOOLS,
  SUPER_PROVIDER_TOOLS,
  executeSuperAdminTool,
  executeSuperCustomerTool,
  executeSuperProviderTool,
} from "./agent-tools-super";

export type AgentActionCard =
  | {
      id: string;
      kind: "booking";
      title: string;
      providerId: string;
      providerName: string;
      serviceId: string;
      serviceName: string;
      visitType: "clinic" | "online" | "home";
      date: string;
      time?: string;
      priceFormatted: string;
      checkoutUrl: string;
    }
  | {
      id: string;
      kind: "cancel";
      title: string;
      confirmToken: string;
      appointmentId: string;
      appointmentNumber: string | null;
      providerName: string;
      serviceName: string;
      date: string;
      startTime: string;
      reason: string;
      expiresAt: number;
    }
  | {
      id: string;
      kind: "reschedule";
      title: string;
      confirmToken: string;
      appointmentId: string;
      appointmentNumber: string | null;
      providerName: string;
      serviceName: string;
      oldDate: string;
      oldStartTime: string;
      newDate: string;
      newStartTime: string;
      newEndTime: string;
      reason: string;
      expiresAt: number;
    }
  | {
      id: string;
      kind: "support_ticket";
      title: string;
      confirmToken: string;
      subject: string;
      description: string;
      category: string;
      expiresAt: number;
    }
  | {
      id: string;
      kind: "submit_review";
      title: string;
      confirmToken: string;
      appointmentId: string;
      providerName: string;
      serviceName: string;
      rating: number;
      comment: string;
      expiresAt: number;
    }
  | {
      id: string;
      kind: "join_waitlist";
      title: string;
      confirmToken: string;
      providerId: string;
      providerName: string;
      preferredDate: string;
      preferredStartTime: string;
      notes: string;
      expiresAt: number;
    }
  | {
      id: string;
      kind: "add_family_member";
      title: string;
      confirmToken: string;
      fullName: string;
      relationship: string;
      dateOfBirth: string;
      phone: string;
      expiresAt: number;
    }
  | {
      id: string;
      kind: "dispute";
      title: string;
      confirmToken: string;
      appointmentId: string;
      appointmentNumber: string | null;
      reason: string;
      description: string;
      expiresAt: number;
    }
  | {
      id: string;
      kind: "provider_payout";
      title: string;
      confirmToken: string;
      amountFormatted: string;
      amount: number;
      method: string;
      bankName: string;
      notes: string;
      expiresAt: number;
    }
  | {
      id: string;
      kind: "log_health_metric";
      title: string;
      confirmToken: string;
      summary: string;
      notes: string;
      expiresAt: number;
    }
  | {
      id: string;
      kind: "log_medication_dose";
      title: string;
      confirmToken: string;
      medicationName: string;
      dosage: string;
      status: "taken" | "skipped";
      scheduledTime: string;
      expiresAt: number;
    }
  | {
      id: string;
      kind: "redeem_gift_card";
      title: string;
      confirmToken: string;
      code: string;
      amountFormatted: string;
      expiresAt: number;
    }
  | {
      id: string;
      kind: "add_medication";
      title: string;
      confirmToken: string;
      name: string;
      dosage: string;
      frequency: string;
      timesOfDay: string;
      instructions: string;
      expiresAt: number;
    }
  | {
      id: string;
      kind: "save_address";
      title: string;
      confirmToken: string;
      nickname: string;
      addressSummary: string;
      isDefault: boolean;
      expiresAt: number;
    }
  | {
      id: string;
      kind: "leave_waitlist";
      title: string;
      confirmToken: string;
      waitlistId: string;
      providerName: string;
      preferredDate: string;
      expiresAt: number;
    }
  | {
      id: string;
      kind: "admin_action";
      title: string;
      action: string;
      targetId: string;
      summary: string;
      status: "completed" | "failed";
    };

async function mintConfirmToken(
  userId: string,
  kind: ConfirmTokenKind,
  payload: Record<string, any>,
): Promise<{ token: string; expiresAt: number }> {
  return mintConfirmTokenDb(userId, kind, payload);
}

export async function consumeConfirmToken(
  token: string,
  userId: string,
): Promise<{ ok: true; kind: ConfirmTokenKind; payload: Record<string, any> } | { ok: false; message: string }> {
  return consumeConfirmTokenDb(token, userId);
}

function readGeminiApiKey(): string {
  const raw = (process.env.GEMINI_API_KEY || "").trim();
  if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))) {
    return raw.slice(1, -1).trim();
  }
  return raw;
}

export function isGeminiConfigured(): boolean {
  return Boolean(readGeminiApiKey());
}

const DEFAULT_GEMINI_MODEL = "gemini-helium";
let cachedClient: { key: string; client: GoogleGenAI } | null = null;

function getGeminiClient(): GoogleGenAI | null {
  const key = readGeminiApiKey();
  if (!key) return null;
  if (!cachedClient || cachedClient.key !== key) {
    cachedClient = {
      key,
      client: new GoogleGenAI({
        apiKey: key,
        httpOptions: { headers: { "User-Agent": "aistudio-build" } },
      }),
    };
  }
  return cachedClient.client;
}

function resolveModel(): string {
  const raw = (process.env.GEMINI_AGENT_MODEL || "").trim();
  if (
    raw &&
    /^gemini-[a-z0-9.\-]+$/i.test(raw) &&
    !/gemini-1\.5|gemini-2\.0|gemini-pro$/i.test(raw)
  ) {
    return raw;
  }
  return DEFAULT_GEMINI_MODEL;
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

function getLang(raw?: string): "en" | "hu" | "fa" {
  const base = String(raw || "en").split("-")[0].toLowerCase();
  if (base === "hu" || base === "fa") return base;
  return "en";
}

function safePort(): number {
  return Number(process.env.PORT || 3000) || 3000;
}

async function fetchLocalAvailableSlots(
  providerId: string,
  date: string,
  serviceId?: string,
  visitType?: string,
): Promise<any[]> {
  const qs = new URLSearchParams({ date });
  if (serviceId) qs.set("serviceId", serviceId);
  if (visitType) qs.set("visitType", visitType);
  const resp = await fetch(
    `http://127.0.0.1:${safePort()}/api/providers/${encodeURIComponent(providerId)}/available-slots?${qs.toString()}`,
  );
  if (!resp.ok) return [];
  const data = await resp.json();
  return Array.isArray(data) ? data : [];
}

function computeEndTime(startTime: string, durationMin: number): string {
  const [h, m] = startTime.slice(0, 5).split(":").map(Number);
  const total = (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0) + Math.max(15, durationMin || 30);
  const eh = Math.floor(total / 60) % 24;
  const em = total % 60;
  return `${String(eh).padStart(2, "0")}:${String(em).padStart(2, "0")}`;
}

async function writeAudit(
  userId: string,
  action: string,
  entityType: string,
  entityId: string,
  details: Record<string, unknown>,
  countryCode?: string | null,
) {
  await pool.query(
    `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, country_code)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [userId, action, entityType, entityId, JSON.stringify({ via: "gemini_admin_agent", ...details }), countryCode ?? null],
  ).catch(() => {});
}

// ── Tool Declarations (Interactions API lowercase JSON Schema) ───────────────

const CUSTOMER_TOOLS = [
  {
    type: "function" as const,
    name: "search_providers",
    description: "Search approved healthcare providers in the member's country by name, specialty, city, visit type, or minimum rating.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Optional keyword (name, specialty, city, or service)." },
        visitType: { type: "string", enum: ["clinic", "online", "home"], description: "Optional visit mode filter." },
        minRating: { type: "number", description: "Optional minimum average rating (1 to 5)." },
        limit: { type: "integer", description: "Max results (1-10, default 6)." },
      },
    },
  },
  {
    type: "function" as const,
    name: "get_provider_details_and_reviews",
    description: "Fetch a provider's services with exact prices, average rating, total review count, and latest approved member reviews.",
    parameters: {
      type: "object",
      properties: {
        providerId: { type: "string", description: "Provider UUID from search_providers." },
      },
      required: ["providerId"],
    },
  },
  {
    type: "function" as const,
    name: "check_service_prices",
    description: "Search active public services and prices in the member's preferred currency.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Service or specialty keyword." },
        providerId: { type: "string", description: "Optional provider UUID." },
      },
    },
  },
  {
    type: "function" as const,
    name: "check_available_slots",
    description: "Check live open appointment slots for a provider on a specific YYYY-MM-DD date.",
    parameters: {
      type: "object",
      properties: {
        providerId: { type: "string", description: "Provider UUID." },
        date: { type: "string", description: "Date in YYYY-MM-DD format." },
        serviceId: { type: "string", description: "Optional service UUID." },
        visitType: { type: "string", enum: ["clinic", "online", "home"] },
      },
      required: ["providerId", "date"],
    },
  },
  {
    type: "function" as const,
    name: "get_my_appointments",
    description: "List the signed-in member's upcoming or recent appointments including IDs, provider, service, date, time, status, and price.",
    parameters: {
      type: "object",
      properties: {
        includePast: { type: "boolean", description: "If true, include recent past/cancelled appointments." },
      },
    },
  },
  {
    type: "function" as const,
    name: "get_my_wallet",
    description: "Check the signed-in member's wallet balance in their preferred currency.",
    parameters: {
      type: "object",
      properties: {},
    },
  },
  {
    type: "function" as const,
    name: "prepare_booking_card",
    description: "Create an interactive Booking Card in chat with verified server pricing and a direct pre-filled checkout button. Never charges automatically.",
    parameters: {
      type: "object",
      properties: {
        providerId: { type: "string" },
        serviceId: { type: "string" },
        visitType: { type: "string", enum: ["clinic", "online", "home"] },
        date: { type: "string", description: "Optional preferred date YYYY-MM-DD." },
        time: { type: "string", description: "Optional preferred start time HH:MM." },
      },
      required: ["providerId", "serviceId", "visitType"],
    },
  },
  {
    type: "function" as const,
    name: "prepare_cancel_appointment",
    description: "Prepare a one-tap Cancel Confirmation Card for one of the member's own appointments.",
    parameters: {
      type: "object",
      properties: {
        appointmentId: { type: "string", description: "Appointment UUID from get_my_appointments." },
        reason: { type: "string", description: "Optional cancellation reason." },
      },
      required: ["appointmentId"],
    },
  },
  {
    type: "function" as const,
    name: "prepare_reschedule_appointment",
    description: "Validate an open slot and prepare a one-tap Reschedule Confirmation Card for one of the member's own appointments.",
    parameters: {
      type: "object",
      properties: {
        appointmentId: { type: "string" },
        newDate: { type: "string", description: "New date YYYY-MM-DD." },
        newStartTime: { type: "string", description: "New start time HH:MM." },
        reason: { type: "string" },
      },
      required: ["appointmentId", "newDate", "newStartTime"],
    },
  },
  {
    type: "function" as const,
    name: "prepare_support_ticket",
    description: "Prepare a one-tap Support Ticket card summarizing the member's issue.",
    parameters: {
      type: "object",
      properties: {
        subject: { type: "string" },
        description: { type: "string" },
        category: { type: "string" },
      },
      required: ["subject", "description"],
    },
  },
];

const ADMIN_TOOLS = [
  {
    type: "function" as const,
    name: "admin_get_overview_stats",
    description: "Get live admin KPI counts (users, pending providers, pending documents, pending service requests, pending payouts, open disputes, open tickets, pending reviews, today's bookings).",
    parameters: { type: "object", properties: {} },
  },
  {
    type: "function" as const,
    name: "admin_list_pending_queue",
    description: "List pending items awaiting admin action in the specified queue.",
    parameters: {
      type: "object",
      properties: {
        queue: {
          type: "string",
          enum: ["documents", "providers", "services", "payouts", "disputes", "tickets", "reviews"],
        },
        limit: { type: "integer", description: "Max rows (1-20, default 10)." },
      },
      required: ["queue"],
    },
  },
  {
    type: "function" as const,
    name: "admin_search_records",
    description: "Search users, providers, or appointments by name, email, number, or ID within the admin's country scope.",
    parameters: {
      type: "object",
      properties: {
        entity: { type: "string", enum: ["users", "providers", "appointments"] },
        query: { type: "string" },
        limit: { type: "integer" },
      },
      required: ["entity", "query"],
    },
  },
  {
    type: "function" as const,
    name: "admin_review_document",
    description: "FULL AUTOMATION: Approve, reject, or request re-upload on a provider verification document, notify the provider, and recompute provider verification status.",
    parameters: {
      type: "object",
      properties: {
        documentId: { type: "string" },
        status: { type: "string", enum: ["approved", "rejected", "reupload_required"] },
        adminNote: { type: "string" },
      },
      required: ["documentId", "status"],
    },
  },
  {
    type: "function" as const,
    name: "admin_review_service_request",
    description: "FULL AUTOMATION: Approve or reject a pending new service or pending service edit request.",
    parameters: {
      type: "object",
      properties: {
        serviceId: { type: "string" },
        decision: { type: "string", enum: ["approve", "reject"] },
        reason: { type: "string" },
      },
      required: ["serviceId", "decision"],
    },
  },
  {
    type: "function" as const,
    name: "admin_moderate_review",
    description: "FULL AUTOMATION: Approve or reject a pending member review.",
    parameters: {
      type: "object",
      properties: {
        reviewId: { type: "string" },
        decision: { type: "string", enum: ["approved", "rejected"] },
      },
      required: ["reviewId", "decision"],
    },
  },
  {
    type: "function" as const,
    name: "admin_update_ticket",
    description: "FULL AUTOMATION: Update a support ticket status/priority and optionally post an admin reply.",
    parameters: {
      type: "object",
      properties: {
        ticketId: { type: "string" },
        status: { type: "string", enum: ["open", "in_progress", "resolved", "closed"] },
        priority: { type: "string", enum: ["low", "medium", "high", "urgent"] },
        replyMessage: { type: "string" },
      },
      required: ["ticketId"],
    },
  },
  {
    type: "function" as const,
    name: "admin_review_payout",
    description: "FULL AUTOMATION: Approve or reject a pending provider payout request (cannot double-process already paid/rejected payouts).",
    parameters: {
      type: "object",
      properties: {
        payoutId: { type: "string" },
        decision: { type: "string", enum: ["approved", "rejected"] },
        adminNote: { type: "string" },
      },
      required: ["payoutId", "decision"],
    },
  },
  {
    type: "function" as const,
    name: "admin_toggle_user_suspension",
    description: "FULL AUTOMATION: Suspend or unsuspend a non-global-admin user account.",
    parameters: {
      type: "object",
      properties: {
        userId: { type: "string" },
        suspended: { type: "boolean" },
        reason: { type: "string" },
      },
      required: ["userId", "suspended"],
    },
  },
  {
    type: "function" as const,
    name: "admin_update_appointment_status",
    description: "FULL AUTOMATION: Update an appointment status (confirmed, completed, cancelled, no_show) within admin's country scope.",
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
];

// ── Tool Executors ───────────────────────────────────────────────────────────

async function executeCustomerTool(
  name: string,
  args: Record<string, any>,
  user: AssistantUserContext,
  lang: "en" | "hu" | "fa",
  cards: AgentActionCard[],
): Promise<Record<string, any>> {
  const countryCode = user.countryCode === "IR" ? "IR" : "HU";
  const preferredCurrency = normalizeCurrency(user.preferredCurrency, countryToCurrency(countryCode));
  const rates = await safeGetRates();

  if (name === "search_providers") {
    const query = typeof args.query === "string" ? args.query.trim().slice(0, 80) : "";
    const visitType = args.visitType as string | undefined;
    const minRating = Number.isFinite(Number(args.minRating)) ? Math.max(0, Math.min(5, Number(args.minRating))) : 0;
    const limit = Math.max(1, Math.min(10, Number(args.limit) || 6));

    const params: any[] = [countryCode];
    const conds: string[] = [
      `p.country_code::text = $1`,
      `p.is_active = TRUE`,
      `p.status IN ('approved', 'active')`,
    ];
    if (query) {
      params.push(`%${query}%`);
      const idx = params.length;
      conds.push(`(
        COALESCE(p.city, '') ILIKE $${idx}
        OR COALESCE(p.provider_type, '') ILIKE $${idx}
        OR COALESCE(p.specialization, '') ILIKE $${idx}
        OR COALESCE(s.name, '') ILIKE $${idx}
        OR CONCAT_WS(' ', u.first_name, u.last_name) ILIKE $${idx}
      )`);
    }
    if (visitType === "home") conds.push(`(COALESCE(p.home_visit_enabled, FALSE) = TRUE OR 'home_visit' = ANY(COALESCE(p.service_modes, ARRAY[]::text[])))`);
    if (visitType === "online") conds.push(`'telemedicine' = ANY(COALESCE(p.service_modes, ARRAY[]::text[]))`);
    if (visitType === "clinic") conds.push(`'clinic_visit' = ANY(COALESCE(p.service_modes, ARRAY[]::text[]))`);
    params.push(limit);

    const res = await pool.query(
      `SELECT
         p.id,
         CONCAT_WS(' ', u.first_name, u.last_name) AS name,
         p.provider_type,
         p.specialization,
         p.city,
         p.country_code,
         COALESCE(AVG(r.rating) FILTER (WHERE r.status = 'approved'), 0)::float AS avg_rating,
         COUNT(DISTINCT r.id) FILTER (WHERE r.status = 'approved')::int AS review_count,
         MIN(CASE WHEN s.is_active = TRUE AND s.hide_price = FALSE THEN COALESCE(s.admin_price_override, s.price) END) AS min_price,
         (SELECT s2.currency FROM services s2 WHERE s2.provider_id = p.id AND s2.is_active = TRUE AND s2.hide_price = FALSE ORDER BY COALESCE(s2.admin_price_override, s2.price) ASC LIMIT 1) AS min_currency
       FROM providers p
       JOIN users u ON u.id = p.user_id
       LEFT JOIN services s ON s.provider_id = p.id
       LEFT JOIN reviews r ON r.provider_id = p.id
       WHERE ${conds.join(" AND ")}
       GROUP BY p.id, u.first_name, u.last_name, p.provider_type, p.specialization, p.city, p.country_code
       ${minRating > 0 ? `HAVING COALESCE(AVG(r.rating) FILTER (WHERE r.status = 'approved'), 0) >= ${minRating}` : ""}
       ORDER BY avg_rating DESC, review_count DESC, min_price ASC NULLS LAST
       LIMIT $${params.length}`,
      params,
    );

    return {
      currency: preferredCurrency,
      count: res.rows.length,
      providers: res.rows.map((r) => {
        const nativeCur = normalizeCurrency(r.min_currency, countryToCurrency(r.country_code || countryCode));
        const conv = r.min_price != null ? convertPrice(Number(r.min_price), nativeCur, preferredCurrency, rates) : null;
        return {
          providerId: r.id,
          name: r.name,
          specialty: r.specialization || r.provider_type,
          city: r.city,
          rating: Math.round(Number(r.avg_rating || 0) * 10) / 10,
          reviewCount: r.review_count || 0,
          startingPrice: conv ? formatMoney(conv.amount, conv.currency, lang, preferredCurrency) : null,
        };
      }),
    };
  }

  if (name === "get_provider_details_and_reviews") {
    const providerId = String(args.providerId || "").trim();
    if (!providerId) return { error: "providerId is required" };
    const [provR, svcR, revR] = await Promise.all([
      pool.query(
        `SELECT p.id, CONCAT_WS(' ', u.first_name, u.last_name) AS name,
                p.provider_type, p.specialization, p.city, p.bio, p.country_code
         FROM providers p JOIN users u ON u.id = p.user_id
         WHERE p.id = $1 AND p.country_code::text = $2 AND p.is_active = TRUE AND p.status IN ('approved', 'active')`,
        [providerId, countryCode],
      ),
      pool.query(
        `SELECT id, name, duration, COALESCE(admin_price_override, price) AS price, currency, location_mode
         FROM services
         WHERE provider_id = $1 AND is_active = TRUE AND hide_price = FALSE
           AND (pending_change_status IS NULL OR pending_change_status != 'pending')
         ORDER BY price ASC LIMIT 20`,
        [providerId],
      ),
      pool.query(
        `SELECT rating, comment, created_at FROM reviews
         WHERE provider_id = $1 AND status = 'approved'
         ORDER BY created_at DESC LIMIT 5`,
        [providerId],
      ),
    ]);
    if (!provR.rows[0]) return { error: "Provider not found in your country." };
    const p = provR.rows[0];
    const avgRatingR = await pool.query(
      `SELECT COALESCE(AVG(rating),0)::float AS avg_rating, COUNT(*)::int AS count FROM reviews WHERE provider_id = $1 AND status = 'approved'`,
      [providerId],
    );
    return {
      providerId: p.id,
      name: p.name,
      specialty: p.specialization || p.provider_type,
      city: p.city,
      bio: (p.bio || "").slice(0, 300),
      rating: Math.round(Number(avgRatingR.rows[0]?.avg_rating || 0) * 10) / 10,
      reviewCount: avgRatingR.rows[0]?.count || 0,
      services: svcR.rows.map((s) => {
        const nativeCur = normalizeCurrency(s.currency, countryToCurrency(p.country_code || countryCode));
        const conv = convertPrice(Number(s.price), nativeCur, preferredCurrency, rates);
        return {
          serviceId: s.id,
          name: s.name,
          durationMin: s.duration,
          locationMode: s.location_mode,
          price: formatMoney(conv.amount, conv.currency, lang, preferredCurrency),
        };
      }),
      recentReviews: revR.rows.map((r) => ({
        rating: r.rating,
        comment: (r.comment || "").slice(0, 200),
        date: r.created_at ? new Date(r.created_at).toISOString().slice(0, 10) : null,
      })),
    };
  }

  if (name === "check_service_prices") {
    const query = typeof args.query === "string" ? args.query.trim().slice(0, 80) : "";
    const providerId = typeof args.providerId === "string" ? args.providerId.trim() : "";
    const params: any[] = [countryCode];
    const conds = [
      `p.country_code::text = $1`,
      `p.is_active = TRUE`,
      `p.status IN ('approved', 'active')`,
      `s.is_active = TRUE`,
      `s.hide_price = FALSE`,
      `(s.pending_change_status IS NULL OR s.pending_change_status != 'pending')`,
    ];
    if (providerId) {
      params.push(providerId);
      conds.push(`p.id = $${params.length}`);
    }
    if (query) {
      params.push(`%${query}%`);
      const idx = params.length;
      conds.push(`(s.name ILIKE $${idx} OR COALESCE(p.specialization,'') ILIKE $${idx} OR COALESCE(p.provider_type,'') ILIKE $${idx} OR CONCAT_WS(' ', u.first_name, u.last_name) ILIKE $${idx})`);
    }
    const res = await pool.query(
      `SELECT s.id AS service_id, s.name AS service_name, s.duration, s.currency,
              COALESCE(s.admin_price_override, s.price) AS price,
              p.id AS provider_id, p.country_code, p.city,
              CONCAT_WS(' ', u.first_name, u.last_name) AS provider_name
       FROM services s
       JOIN providers p ON p.id = s.provider_id
       JOIN users u ON u.id = p.user_id
       WHERE ${conds.join(" AND ")}
       ORDER BY COALESCE(s.admin_price_override, s.price) ASC LIMIT 10`,
      params,
    );
    return {
      currency: preferredCurrency,
      services: res.rows.map((r) => {
        const nativeCur = normalizeCurrency(r.currency, countryToCurrency(r.country_code || countryCode));
        const conv = convertPrice(Number(r.price), nativeCur, preferredCurrency, rates);
        return {
          serviceId: r.service_id,
          serviceName: r.service_name,
          providerId: r.provider_id,
          providerName: r.provider_name,
          city: r.city,
          durationMin: r.duration,
          price: formatMoney(conv.amount, conv.currency, lang, preferredCurrency),
        };
      }),
    };
  }

  if (name === "check_available_slots") {
    const providerId = String(args.providerId || "").trim();
    const date = String(args.date || "").trim();
    if (!providerId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return { error: "Valid providerId and date (YYYY-MM-DD) are required." };
    }
    const slots = await fetchLocalAvailableSlots(
      providerId,
      date,
      typeof args.serviceId === "string" ? args.serviceId : undefined,
      typeof args.visitType === "string" ? args.visitType : undefined,
    );
    const open = slots
      .filter((s: any) => s.isAvailable !== false && s.status !== "BOOKED" && s.status !== "HELD" && s.status !== "BLOCKED")
      .map((s: any) => ({ startTime: String(s.startTime).slice(0, 5), endTime: String(s.endTime || "").slice(0, 5) }))
      .slice(0, 16);
    return { providerId, date, openCount: open.length, slots: open };
  }

  if (name === "get_my_appointments") {
    const includePast = Boolean(args.includePast);
    const today = new Date().toISOString().slice(0, 10);
    const res = await pool.query(
      `SELECT a.id, a.appointment_number, a.date, a.start_time, a.end_time, a.visit_type, a.status,
              a.display_amount, a.display_currency, a.total_amount, a.country_code,
              a.pricing_breakdown, s.name AS service_name, s.currency AS service_currency,
              p.id AS provider_id, CONCAT_WS(' ', pu.first_name, pu.last_name) AS provider_name
       FROM appointments a
       JOIN providers p ON p.id = a.provider_id
       LEFT JOIN users pu ON pu.id = p.user_id
       LEFT JOIN services s ON s.id = a.service_id
       WHERE a.patient_id = $1
         ${includePast ? "" : `AND a.date >= $2 AND a.status::text NOT IN ('completed','cancelled','cancelled_by_patient','cancelled_by_provider','rejected','no_show','expired')`}
       ORDER BY a.date ${includePast ? "DESC" : "ASC"}, a.start_time ASC
       LIMIT 10`,
      includePast ? [user.id] : [user.id, today],
    );
    return {
      appointments: res.rows.map((r) => {
        const amt = resolveAppointmentAmountAndCurrency(r, preferredCurrency, user.countryCode);
        return {
          appointmentId: r.id,
          appointmentNumber: r.appointment_number,
          providerId: r.provider_id,
          providerName: r.provider_name,
          serviceName: r.service_name,
          date: String(r.date).slice(0, 10),
          startTime: String(r.start_time || "").slice(0, 5),
          visitType: r.visit_type,
          status: r.status,
          total: formatMoney(amt.amount, amt.currency, lang, preferredCurrency),
        };
      }),
    };
  }

  if (name === "get_my_wallet") {
    const res = await pool.query(
      `SELECT balance, currency, is_frozen FROM wallets WHERE user_id = $1 LIMIT 1`,
      [user.id],
    );
    if (!res.rows[0]) {
      return { balance: formatMoney(0, preferredCurrency, lang, preferredCurrency), isFrozen: false };
    }
    const conv = convertPrice(Number(res.rows[0].balance ?? 0), normalizeCurrency(res.rows[0].currency, "USD"), preferredCurrency, rates);
    return {
      balance: formatMoney(conv.amount, conv.currency, lang, preferredCurrency),
      isFrozen: Boolean(res.rows[0].is_frozen),
    };
  }

  if (name === "prepare_booking_card") {
    const providerId = String(args.providerId || "").trim();
    const serviceId = String(args.serviceId || "").trim();
    const visitType = (["clinic", "online", "home"].includes(args.visitType) ? args.visitType : "clinic") as "clinic" | "online" | "home";
    const date = typeof args.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(args.date) ? args.date : "";
    const time = typeof args.time === "string" && /^\d{2}:\d{2}$/.test(args.time) ? args.time : undefined;

    const svcQ = await pool.query(
      `SELECT s.id, s.name, s.currency, COALESCE(s.admin_price_override, s.price) AS price,
              p.id AS provider_id, p.country_code, CONCAT_WS(' ', u.first_name, u.last_name) AS provider_name
       FROM services s
       JOIN providers p ON p.id = s.provider_id
       JOIN users u ON u.id = p.user_id
       WHERE s.id = $1 AND p.id = $2 AND p.country_code::text = $3
         AND p.is_active = TRUE AND p.status IN ('approved','active') AND s.is_active = TRUE`,
      [serviceId, providerId, countryCode],
    );
    if (!svcQ.rows[0]) return { error: "Selected provider or service is unavailable in your country." };
    const row = svcQ.rows[0];
    const nativeCur = normalizeCurrency(row.currency, countryToCurrency(row.country_code || countryCode));
    const conv = convertPrice(Number(row.price), nativeCur, preferredCurrency, rates);
    const priceFormatted = formatMoney(conv.amount, conv.currency, lang, preferredCurrency);
    const qs = new URLSearchParams({ providerId: row.provider_id, serviceId: row.id, visitType });
    if (date) qs.set("date", date);
    if (time) qs.set("time", time);

    cards.push({
      id: crypto.randomUUID(),
      kind: "booking",
      title: row.name,
      providerId: row.provider_id,
      providerName: row.provider_name || "Provider",
      serviceId: row.id,
      serviceName: row.name,
      visitType,
      date: date || "",
      time,
      priceFormatted,
      checkoutUrl: `/book?${qs.toString()}`,
    });
    return { staged: true, providerName: row.provider_name, serviceName: row.name, price: priceFormatted, checkoutUrl: `/book?${qs.toString()}` };
  }

  if (name === "prepare_cancel_appointment") {
    const appointmentId = String(args.appointmentId || "").trim();
    const reason = String(args.reason || "Cancelled via GoldenLife Assistant").slice(0, 400);
    const res = await pool.query(
      `SELECT a.id, a.appointment_number, a.date, a.start_time, a.status,
              s.name AS service_name, CONCAT_WS(' ', pu.first_name, pu.last_name) AS provider_name
       FROM appointments a
       JOIN providers p ON p.id = a.provider_id
       LEFT JOIN users pu ON pu.id = p.user_id
       LEFT JOIN services s ON s.id = a.service_id
       WHERE a.id = $1 AND a.patient_id = $2`,
      [appointmentId, user.id],
    );
    if (!res.rows[0]) return { error: "Appointment not found in your account." };
    const appt = res.rows[0];
    if (["cancelled", "cancelled_by_patient", "cancelled_by_provider", "completed"].includes(String(appt.status))) {
      return { error: `This appointment cannot be cancelled because it is already ${appt.status}.` };
    }
    const { token, expiresAt } = await mintConfirmToken(user.id, "cancel", { appointmentId: appt.id, reason });
    cards.push({
      id: crypto.randomUUID(),
      kind: "cancel",
      title: `Cancel #${appt.appointment_number || appt.id.slice(0, 8)}`,
      confirmToken: token,
      appointmentId: appt.id,
      appointmentNumber: appt.appointment_number ?? null,
      providerName: appt.provider_name || "Provider",
      serviceName: appt.service_name || "Consultation",
      date: String(appt.date).slice(0, 10),
      startTime: String(appt.start_time || "").slice(0, 5),
      reason,
      expiresAt,
    });
    return { staged: true, requiresUserTap: true, appointmentNumber: appt.appointment_number, date: String(appt.date).slice(0, 10) };
  }

  if (name === "prepare_reschedule_appointment") {
    const appointmentId = String(args.appointmentId || "").trim();
    const newDate = String(args.newDate || "").trim();
    const newStartTime = String(args.newStartTime || "").trim().slice(0, 5);
    const reason = String(args.reason || "Rescheduled via GoldenLife Assistant").slice(0, 400);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(newDate) || !/^\d{2}:\d{2}$/.test(newStartTime)) {
      return { error: "Valid newDate (YYYY-MM-DD) and newStartTime (HH:MM) are required." };
    }
    const res = await pool.query(
      `SELECT a.id, a.appointment_number, a.date, a.start_time, a.visit_type, a.provider_id, a.service_id, a.status,
              s.name AS service_name, s.duration, CONCAT_WS(' ', pu.first_name, pu.last_name) AS provider_name
       FROM appointments a
       JOIN providers p ON p.id = a.provider_id
       LEFT JOIN users pu ON pu.id = p.user_id
       LEFT JOIN services s ON s.id = a.service_id
       WHERE a.id = $1 AND a.patient_id = $2`,
      [appointmentId, user.id],
    );
    if (!res.rows[0]) return { error: "Appointment not found in your account." };
    const appt = res.rows[0];
    const newEndTime = computeEndTime(newStartTime, Number(appt.duration || 30));
    const slots = await fetchLocalAvailableSlots(appt.provider_id, newDate, appt.service_id ?? undefined, appt.visit_type ?? undefined);
    const match = slots.find(
      (s: any) =>
        String(s.startTime).slice(0, 5) === newStartTime &&
        s.isAvailable !== false &&
        s.status !== "BOOKED" &&
        s.status !== "HELD" &&
        s.status !== "BLOCKED",
    );
    if (!match) {
      return { error: `The slot ${newDate} ${newStartTime} is not available. Call check_available_slots to find open times.` };
    }
    const { token, expiresAt } = await mintConfirmToken(user.id, "reschedule", {
      appointmentId: appt.id,
      newDate,
      newStartTime,
      newEndTime: String(match.endTime || newEndTime).slice(0, 5),
      reason,
    });
    cards.push({
      id: crypto.randomUUID(),
      kind: "reschedule",
      title: `Reschedule #${appt.appointment_number || appt.id.slice(0, 8)}`,
      confirmToken: token,
      appointmentId: appt.id,
      appointmentNumber: appt.appointment_number ?? null,
      providerName: appt.provider_name || "Provider",
      serviceName: appt.service_name || "Consultation",
      oldDate: String(appt.date).slice(0, 10),
      oldStartTime: String(appt.start_time || "").slice(0, 5),
      newDate,
      newStartTime,
      newEndTime: String(match.endTime || newEndTime).slice(0, 5),
      reason,
      expiresAt,
    });
    return { staged: true, requiresUserTap: true, newDate, newStartTime };
  }

  if (name === "prepare_support_ticket") {
    const subject = String(args.subject || "Support request").trim().slice(0, 140);
    const description = String(args.description || "").trim().slice(0, 2000);
    const category = String(args.category || "general").trim().slice(0, 60);
    if (!description) return { error: "description is required" };
    const { token, expiresAt } = await mintConfirmToken(user.id, "support_ticket", { subject, description, category });
    cards.push({
      id: crypto.randomUUID(),
      kind: "support_ticket",
      title: subject,
      confirmToken: token,
      subject,
      description,
      category,
      expiresAt,
    });
    return { staged: true, requiresUserTap: true, subject };
  }

  return { error: `Unknown tool: ${name}` };
}

async function executeAdminTool(
  name: string,
  args: Record<string, any>,
  user: AssistantUserContext,
  cards: AgentActionCard[],
): Promise<Record<string, any>> {
  if (!isAdminRole(user.role)) {
    return { error: "Forbidden: admin privileges required." };
  }
  const isGlobal = user.role === "global_admin";
  const adminActor: any = { id: user.id, role: user.role, countryCode: user.countryCode };
  const countryFilter = isGlobal ? null : (user.countryCode || "HU");

  if (name === "admin_get_overview_stats") {
    const cc = countryFilter;
    const [usersR, pendProvR, pendDocsR, pendSvcR, pendPayR, openDispR, openTktR, pendRevR, todayApptR] =
      await Promise.all([
        pool.query(`SELECT COUNT(*)::int AS c FROM users${cc ? " WHERE country_code::text = $1" : ""}`, cc ? [cc] : []),
        pool.query(`SELECT COUNT(*)::int AS c FROM providers WHERE status IN ('submitted','pending_approval','action_required')${cc ? " AND country_code::text = $1" : ""}`, cc ? [cc] : []),
        pool.query(
          `SELECT COUNT(*)::int AS c FROM provider_documents d JOIN providers p ON p.id = d.provider_id
           WHERE d.verification_status IN ('pending','under_review')${cc ? " AND p.country_code::text = $1" : ""}`,
          cc ? [cc] : [],
        ),
        pool.query(
          `SELECT COUNT(*)::int AS c FROM services s JOIN providers p ON p.id = s.provider_id
           WHERE s.pending_change_status = 'pending'${cc ? " AND p.country_code::text = $1" : ""}`,
          cc ? [cc] : [],
        ),
        pool.query(
          `SELECT COUNT(*)::int AS c FROM payout_requests pr JOIN providers p ON p.id = pr.provider_id
           WHERE pr.status = 'pending'${cc ? " AND p.country_code::text = $1" : ""}`,
          cc ? [cc] : [],
        ),
        pool.query(
          `SELECT COUNT(*)::int AS c FROM disputes WHERE status NOT IN ('resolved','closed')${cc ? " AND country_code::text = $1" : ""}`,
          cc ? [cc] : [],
        ),
        pool.query(`SELECT COUNT(*)::int AS c FROM support_tickets WHERE status IN ('open','in_progress')`),
        pool.query(
          `SELECT COUNT(*)::int AS c FROM reviews r JOIN providers p ON p.id = r.provider_id
           WHERE r.status = 'pending'${cc ? " AND p.country_code::text = $1" : ""}`,
          cc ? [cc] : [],
        ),
        pool.query(
          `SELECT COUNT(*)::int AS c FROM appointments WHERE date = CURRENT_DATE::text${cc ? " AND country_code::text = $1" : ""}`,
          cc ? [cc] : [],
        ),
      ]);
    return {
      scope: cc || "ALL_COUNTRIES",
      users: usersR.rows[0].c,
      pendingProviders: pendProvR.rows[0].c,
      pendingDocuments: pendDocsR.rows[0].c,
      pendingServiceRequests: pendSvcR.rows[0].c,
      pendingPayouts: pendPayR.rows[0].c,
      openDisputes: openDispR.rows[0].c,
      openTickets: openTktR.rows[0].c,
      pendingReviews: pendRevR.rows[0].c,
      todayAppointments: todayApptR.rows[0].c,
    };
  }

  if (name === "admin_list_pending_queue") {
    const queue = String(args.queue || "");
    const limit = Math.max(1, Math.min(20, Number(args.limit) || 10));
    const cc = countryFilter;

    if (queue === "documents") {
      const r = await pool.query(
        `SELECT d.id, d.document_type, d.verification_status, d.file_name, d.created_at,
                p.id AS provider_id, p.country_code, CONCAT_WS(' ', u.first_name, u.last_name) AS provider_name
         FROM provider_documents d JOIN providers p ON p.id = d.provider_id JOIN users u ON u.id = p.user_id
         WHERE d.verification_status IN ('pending','under_review')${cc ? " AND p.country_code::text = $1" : ""}
         ORDER BY d.created_at ASC LIMIT $${cc ? 2 : 1}`,
        cc ? [cc, limit] : [limit],
      );
      return { queue, items: r.rows };
    }
    if (queue === "providers") {
      const r = await pool.query(
        `SELECT p.id, p.provider_type, p.status, p.country_code, p.city, p.created_at,
                CONCAT_WS(' ', u.first_name, u.last_name) AS name, u.email
         FROM providers p JOIN users u ON u.id = p.user_id
         WHERE p.status IN ('submitted','pending_approval','action_required')${cc ? " AND p.country_code::text = $1" : ""}
         ORDER BY p.created_at ASC LIMIT $${cc ? 2 : 1}`,
        cc ? [cc, limit] : [limit],
      );
      return { queue, items: r.rows };
    }
    if (queue === "services") {
      const r = await pool.query(
        `SELECT s.id, s.name, s.price, s.currency, s.pending_change_status, s.pending_changes, s.pending_change_reason,
                p.country_code, CONCAT_WS(' ', u.first_name, u.last_name) AS provider_name
         FROM services s JOIN providers p ON p.id = s.provider_id JOIN users u ON u.id = p.user_id
         WHERE s.pending_change_status = 'pending'${cc ? " AND p.country_code::text = $1" : ""}
         ORDER BY s.pending_change_submitted_at ASC NULLS LAST LIMIT $${cc ? 2 : 1}`,
        cc ? [cc, limit] : [limit],
      );
      return { queue, items: r.rows };
    }
    if (queue === "payouts") {
      const r = await pool.query(
        `SELECT pr.id, pr.amount, pr.currency, pr.display_amount, pr.display_currency, pr.method, pr.status, pr.created_at,
                p.country_code, CONCAT_WS(' ', u.first_name, u.last_name) AS provider_name
         FROM payout_requests pr JOIN providers p ON p.id = pr.provider_id JOIN users u ON u.id = p.user_id
         WHERE pr.status = 'pending'${cc ? " AND p.country_code::text = $1" : ""}
         ORDER BY pr.created_at ASC LIMIT $${cc ? 2 : 1}`,
        cc ? [cc, limit] : [limit],
      );
      return { queue, items: r.rows };
    }
    if (queue === "disputes") {
      const r = await pool.query(
        `SELECT d.id, d.appointment_id, d.reason, d.status, d.country_code, d.created_at
         FROM disputes d
         WHERE d.status NOT IN ('resolved','closed')${cc ? " AND d.country_code::text = $1" : ""}
         ORDER BY d.created_at ASC LIMIT $${cc ? 2 : 1}`,
        cc ? [cc, limit] : [limit],
      );
      return { queue, items: r.rows };
    }
    if (queue === "tickets") {
      const r = await pool.query(
        `SELECT id, subject, status, priority, category, name, created_at
         FROM support_tickets
         WHERE status IN ('open','in_progress')
         ORDER BY created_at ASC LIMIT $1`,
        [limit],
      );
      return { queue, items: r.rows };
    }
    if (queue === "reviews") {
      const r = await pool.query(
        `SELECT r.id, r.rating, r.comment, r.status, r.created_at,
                p.country_code, CONCAT_WS(' ', pu.first_name, pu.last_name) AS provider_name
         FROM reviews r JOIN providers p ON p.id = r.provider_id JOIN users pu ON pu.id = p.user_id
         WHERE r.status = 'pending'${cc ? " AND p.country_code::text = $1" : ""}
         ORDER BY r.created_at ASC LIMIT $${cc ? 2 : 1}`,
        cc ? [cc, limit] : [limit],
      );
      return { queue, items: r.rows };
    }
    return { error: `Unknown queue: ${queue}` };
  }

  if (name === "admin_search_records") {
    const entity = String(args.entity || "");
    const q = `%${String(args.query || "").trim().slice(0, 80)}%`;
    const limit = Math.max(1, Math.min(15, Number(args.limit) || 8));
    const cc = countryFilter;
    if (entity === "users") {
      const r = await pool.query(
        `SELECT id, first_name, last_name, email, role, country_code, is_suspended
         FROM users
         WHERE (email ILIKE $1 OR CONCAT_WS(' ', first_name, last_name) ILIKE $1 OR id = $2)${cc ? " AND country_code::text = $3" : ""}
         LIMIT $${cc ? 4 : 3}`,
        cc ? [q, String(args.query || "").trim(), cc, limit] : [q, String(args.query || "").trim(), limit],
      );
      return { entity, items: r.rows };
    }
    if (entity === "providers") {
      const r = await pool.query(
        `SELECT p.id, CONCAT_WS(' ', u.first_name, u.last_name) AS name, u.email, p.provider_type, p.status, p.is_verified, p.country_code
         FROM providers p JOIN users u ON u.id = p.user_id
         WHERE (u.email ILIKE $1 OR CONCAT_WS(' ', u.first_name, u.last_name) ILIKE $1 OR p.id = $2)${cc ? " AND p.country_code::text = $3" : ""}
         LIMIT $${cc ? 4 : 3}`,
        cc ? [q, String(args.query || "").trim(), cc, limit] : [q, String(args.query || "").trim(), limit],
      );
      return { entity, items: r.rows };
    }
    if (entity === "appointments") {
      const r = await pool.query(
        `SELECT a.id, a.appointment_number, a.date, a.start_time, a.status, a.country_code,
                CONCAT_WS(' ', pa.first_name, pa.last_name) AS patient_name,
                CONCAT_WS(' ', pu.first_name, pu.last_name) AS provider_name
         FROM appointments a
         LEFT JOIN users pa ON pa.id = a.patient_id
         LEFT JOIN providers p ON p.id = a.provider_id
         LEFT JOIN users pu ON pu.id = p.user_id
         WHERE (a.appointment_number::text ILIKE $1 OR a.id = $2 OR CONCAT_WS(' ', pa.first_name, pa.last_name) ILIKE $1)${cc ? " AND a.country_code::text = $3" : ""}
         ORDER BY a.created_at DESC LIMIT $${cc ? 4 : 3}`,
        cc ? [q, String(args.query || "").trim(), cc, limit] : [q, String(args.query || "").trim(), limit],
      );
      return { entity, items: r.rows };
    }
    return { error: `Unknown entity: ${entity}` };
  }

  if (name === "admin_review_document") {
    const documentId = String(args.documentId || "").trim();
    const status = normalizeDocStatus(String(args.status || ""));
    const adminNote = typeof args.adminNote === "string" ? args.adminNote.slice(0, 500) : undefined;
    if (!["approved", "rejected", "reupload_required"].includes(status)) {
      return { error: "status must be approved, rejected, or reupload_required" };
    }
    const existingQ = await pool.query(
      `SELECT d.id, d.provider_id, d.document_type, p.country_code, p.user_id AS provider_user_id
       FROM provider_documents d JOIN providers p ON p.id = d.provider_id WHERE d.id = $1`,
      [documentId],
    );
    const existing = existingQ.rows[0];
    if (!existing) return { error: "Document not found" };
    if (!canAccessCountry(adminActor, existing.country_code)) return { error: "Cross-country access denied" };

    await storage.updateProviderDocumentStatus(documentId, status, adminNote, user.id);
    await recomputeProviderVerificationState(existing.provider_id, user.id, existing.country_code ?? null).catch(() => {});
    storage.createUserNotification({
      userId: existing.provider_user_id,
      title: status === "approved" ? "Document Approved ✓" : status === "rejected" ? "Document Rejected" : "Re-upload Required",
      message: `Your ${String(existing.document_type || "document").replace(/_/g, " ")} was marked ${status.replace(/_/g, " ")}.${adminNote ? ` Note: ${adminNote}` : ""}`,
      type: "document_status",
    }).catch(() => {});
    await writeAudit(user.id, "document_verify", "provider_document", documentId, { status, adminNote: adminNote ?? null }, existing.country_code);
    fireAdminNotification(
      status === "approved" ? "document_approved" : status === "rejected" ? "document_rejected" : "document_reupload_required",
      `Document ${status.replace(/_/g, " ")} (Operations Desk)`,
      `${String(existing.document_type || "document").replace(/_/g, " ")} marked ${status.replace(/_/g, " ")} via Operations Desk.`,
      { providerId: existing.provider_id, countryCode: existing.country_code, severity: status === "rejected" ? "warning" : "info" },
    );
    const summary = `Document (${existing.document_type}) marked ${status.replace(/_/g, " ")}. Provider verification recomputed.`;
    cards.push({ id: crypto.randomUUID(), kind: "admin_action", title: "Document Reviewed", action: status, targetId: documentId, summary, status: "completed" });
    return { ok: true, documentId, status, summary };
  }

  if (name === "admin_review_service_request") {
    const serviceId = String(args.serviceId || "").trim();
    const decision = String(args.decision || "");
    const reason = typeof args.reason === "string" ? args.reason.slice(0, 500) : null;
    const svcQ = await pool.query(
      `SELECT s.*, p.country_code, p.user_id AS owner_user_id
       FROM services s JOIN providers p ON p.id = s.provider_id WHERE s.id = $1`,
      [serviceId],
    );
    const svc = svcQ.rows[0];
    if (!svc) return { error: "Service not found" };
    if (!canAccessCountry(adminActor, svc.country_code)) return { error: "Cross-country access denied" };

    if (decision === "approve") {
      if (svc.pending_changes && typeof svc.pending_changes === "object") {
        await storage.updateService(serviceId, svc.pending_changes, { changedBy: user.id });
      }
      await pool.query(
        `UPDATE services SET is_active = true, pending_changes = NULL, pending_change_status = NULL,
           pending_change_reviewed_by = $1, pending_change_reviewed_at = NOW(), pending_change_reason = NULL
         WHERE id = $2`,
        [user.id, serviceId],
      );
      storage.createNotification({ userId: svc.owner_user_id, type: "service_approved", subject: "Service approved", body: `Your service "${svc.name}" has been approved.` }).catch(() => {});
      await writeAudit(user.id, "service_approve", "service", serviceId, { name: svc.name }, svc.country_code);
      fireAdminNotification("service_approved", `Service approved: ${svc.name}`, `Approved via Operations Desk.`, { providerId: svc.provider_id, countryCode: svc.country_code, severity: "info" });
      cards.push({ id: crypto.randomUUID(), kind: "admin_action", title: "Service Approved", action: "approve", targetId: serviceId, summary: `Approved "${svc.name}".`, status: "completed" });
      return { ok: true, serviceId, decision: "approve", serviceName: svc.name };
    }
    if (decision === "reject") {
      await pool.query(
        `UPDATE services SET pending_change_status = 'rejected', pending_change_reviewed_by = $1,
           pending_change_reviewed_at = NOW(), pending_change_reason = $2
         WHERE id = $3`,
        [user.id, reason || "Rejected by admin", serviceId],
      );
      storage.createNotification({ userId: svc.owner_user_id, type: "service_rejected", subject: "Service request rejected", body: `Your request for "${svc.name}" was rejected.${reason ? ` Reason: ${reason}` : ""}` }).catch(() => {});
      await writeAudit(user.id, "service_reject", "service", serviceId, { name: svc.name, reason }, svc.country_code);
      cards.push({ id: crypto.randomUUID(), kind: "admin_action", title: "Service Rejected", action: "reject", targetId: serviceId, summary: `Rejected "${svc.name}".`, status: "completed" });
      return { ok: true, serviceId, decision: "reject", serviceName: svc.name };
    }
    return { error: "decision must be approve or reject" };
  }

  if (name === "admin_moderate_review") {
    const reviewId = String(args.reviewId || "").trim();
    const decision = String(args.decision || "");
    if (!["approved", "rejected"].includes(decision)) return { error: "decision must be approved or rejected" };
    const revQ = await pool.query(
      `SELECT r.id, r.provider_id, p.country_code FROM reviews r JOIN providers p ON p.id = r.provider_id WHERE r.id = $1`,
      [reviewId],
    );
    if (!revQ.rows[0]) return { error: "Review not found" };
    if (!canAccessCountry(adminActor, revQ.rows[0].country_code)) return { error: "Cross-country access denied" };
    await pool.query(`UPDATE reviews SET status = $1 WHERE id = $2`, [decision, reviewId]);
    await writeAudit(user.id, "review_moderate", "review", reviewId, { decision }, revQ.rows[0].country_code);
    cards.push({ id: crypto.randomUUID(), kind: "admin_action", title: "Review Moderated", action: decision, targetId: reviewId, summary: `Review marked ${decision}.`, status: "completed" });
    return { ok: true, reviewId, decision };
  }

  if (name === "admin_update_ticket") {
    const ticketId = String(args.ticketId || "").trim();
    const status = args.status as string | undefined;
    const priority = args.priority as string | undefined;
    const replyMessage = typeof args.replyMessage === "string" ? args.replyMessage.trim().slice(0, 2000) : "";
    const tkt = await storage.getSupportTicket(ticketId);
    if (!tkt) return { error: "Support ticket not found" };

    const sets: string[] = [`updated_at = NOW()`];
    const params: any[] = [];
    if (status && ["open", "in_progress", "resolved", "closed"].includes(status)) {
      params.push(status);
      sets.push(`status = $${params.length}`);
      if (status === "resolved" || status === "closed") sets.push(`resolved_at = NOW()`);
    }
    if (priority && ["low", "medium", "high", "urgent"].includes(priority)) {
      params.push(priority);
      sets.push(`priority = $${params.length}`);
    }
    params.push(ticketId);
    await pool.query(`UPDATE support_tickets SET ${sets.join(", ")} WHERE id = $${params.length}`, params);
    if (replyMessage) {
      await pool.query(
        `INSERT INTO ticket_messages (ticket_id, user_id, message, is_internal) VALUES ($1, $2, $3, FALSE)`,
        [ticketId, user.id, replyMessage],
      );
    }
    await writeAudit(user.id, "ticket_update", "support_ticket", ticketId, { status, priority, replied: Boolean(replyMessage) });
    cards.push({ id: crypto.randomUUID(), kind: "admin_action", title: "Ticket Updated", action: status || "updated", targetId: ticketId, summary: `Ticket "${tkt.subject}" updated${status ? ` → ${status}` : ""}${replyMessage ? " with reply" : ""}.`, status: "completed" });
    return { ok: true, ticketId, status: status ?? tkt.status, priority: priority ?? tkt.priority };
  }

  if (name === "admin_review_payout") {
    const payoutId = String(args.payoutId || "").trim();
    const decision = String(args.decision || "");
    const adminNote = typeof args.adminNote === "string" ? args.adminNote.slice(0, 500) : null;
    if (!["approved", "rejected"].includes(decision)) return { error: "decision must be approved or rejected" };
    const pq = await pool.query(
      `SELECT pr.id, pr.status, pr.provider_id, pr.amount, p.country_code
       FROM payout_requests pr JOIN providers p ON p.id = pr.provider_id WHERE pr.id = $1`,
      [payoutId],
    );
    const pr = pq.rows[0];
    if (!pr) return { error: "Payout request not found" };
    if (!canAccessCountry(adminActor, pr.country_code)) return { error: "Cross-country access denied" };
    if (pr.status !== "pending") return { error: `Payout is already ${pr.status}.` };

    await pool.query(
      `UPDATE payout_requests SET status = $1, admin_note = $2, reviewed_by = $3, reviewed_at = NOW(), updated_at = NOW() WHERE id = $4`,
      [decision, adminNote, user.id, payoutId],
    );
    await writeAudit(user.id, "payout_review", "payout_request", payoutId, { decision, adminNote }, pr.country_code);
    cards.push({ id: crypto.randomUUID(), kind: "admin_action", title: `Payout ${decision}`, action: decision, targetId: payoutId, summary: `Payout request marked ${decision}.`, status: "completed" });
    return { ok: true, payoutId, decision };
  }

  if (name === "admin_toggle_user_suspension") {
    const targetUserId = String(args.userId || "").trim();
    const suspended = Boolean(args.suspended);
    const reason = typeof args.reason === "string" ? args.reason.slice(0, 300) : null;
    const uq = await pool.query(`SELECT id, email, role, country_code FROM users WHERE id = $1`, [targetUserId]);
    const target = uq.rows[0];
    if (!target) return { error: "User not found" };
    if (target.role === "global_admin") return { error: "Cannot suspend a global_admin account." };
    if (!canAccessCountry(adminActor, target.country_code)) return { error: "Cross-country access denied" };
    await pool.query(`UPDATE users SET is_suspended = $1 WHERE id = $2`, [suspended, targetUserId]);
    await writeAudit(user.id, suspended ? "user_suspend" : "user_unsuspend", "user", targetUserId, { reason }, target.country_code);
    cards.push({ id: crypto.randomUUID(), kind: "admin_action", title: suspended ? "User Suspended" : "User Restored", action: suspended ? "suspend" : "restore", targetId: targetUserId, summary: `${target.email} ${suspended ? "suspended" : "unsuspended"}.`, status: "completed" });
    return { ok: true, userId: targetUserId, suspended };
  }

  if (name === "admin_update_appointment_status") {
    const appointmentId = String(args.appointmentId || "").trim();
    const status = String(args.status || "");
    const reason = typeof args.reason === "string" ? args.reason.slice(0, 400) : null;
    if (!["confirmed", "completed", "cancelled", "no_show"].includes(status)) {
      return { error: "Invalid status" };
    }
    const aq = await pool.query(`SELECT id, appointment_number, country_code, status FROM appointments WHERE id = $1`, [appointmentId]);
    const appt = aq.rows[0];
    if (!appt) return { error: "Appointment not found" };
    if (!canAccessCountry(adminActor, appt.country_code)) return { error: "Cross-country access denied" };
    await pool.query(`UPDATE appointments SET status = $1, updated_at = NOW() WHERE id = $2`, [status, appointmentId]);
    await writeAudit(user.id, "appointment_status_update", "appointment", appointmentId, { from: appt.status, to: status, reason }, appt.country_code);
    cards.push({ id: crypto.randomUUID(), kind: "admin_action", title: "Appointment Updated", action: status, targetId: appointmentId, summary: `Appointment #${appt.appointment_number || appointmentId.slice(0, 8)} → ${status}.`, status: "completed" });
    return { ok: true, appointmentId, status };
  }

  return { error: `Unknown admin tool: ${name}` };
}

// ── Main Gemini Agent Turn Runner ────────────────────────────────────────────

export interface GeminiAgentResult {
  text: string;
  cards: AgentActionCard[];
  escalate: boolean;
  model?: string;
  stepsCount?: number;
  durationMs?: number;
  followUps?: string[];
}

export type AgentEventCallback = (
  evt: AgentTraceEvent | { type: "card"; card: AgentActionCard },
) => void;

export function getToolsForRole(role?: string) {
  const roleLower = String(role || "patient").toLowerCase();
  const isAdmin = isAdminRole(roleLower);
  const isProvider = !isAdmin && roleLower === "provider";
  return isAdmin
    ? [...SUPER_ADMIN_TOOLS, ...AUTONOMOUS_ADMIN_TOOLS, ...POWERPACK_ADMIN_TOOLS, ...ADMIN_TOOLS, ...EXTENDED_ADMIN_TOOLS]
    : isProvider
      ? [...SUPER_PROVIDER_TOOLS, ...AUTONOMOUS_PROVIDER_TOOLS, ...POWERPACK_PROVIDER_TOOLS, ...PROVIDER_TOOLS]
      : [...SUPER_CUSTOMER_TOOLS, ...AUTONOMOUS_CUSTOMER_TOOLS, ...POWERPACK_CUSTOMER_TOOLS, ...CUSTOMER_TOOLS, ...EXTENDED_CUSTOMER_TOOLS];
}

export function getSystemInstructionForRole(user: AssistantUserContext): string {
  const roleLower = String(user.role || "patient").toLowerCase();
  const isAdmin = isAdminRole(roleLower);
  const isProvider = !isAdmin && roleLower === "provider";
  const preferredCurrency = normalizeCurrency(user.preferredCurrency, countryToCurrency(user.countryCode));
  const todayIso = new Date().toISOString().slice(0, 10);

  const privacyRule =
    "COMMUNICATION STYLE: Be warm, humble, thoughtful, and deeply helpful. NEVER mention internal tools, functions, APIs, databases, AI models, vendors/providers (e.g. Groq, Gemini, OpenRouter), or step counts. NEVER say 'I don't have a tool to...'. If a request truly cannot be completed, apologize gracefully and offer the closest helpful option or support handoff. End concisely with 1–2 practical next-step suggestions.";

  if (isAdmin) {
    return [
      `You are the GoldenLife Operations Coordinator (today is ${todayIso}).`,
      `Role: ${user.role}. Scope: ${user.role === "global_admin" ? "GLOBAL (all countries)" : `Country ${user.countryCode || "HU"} only`}.`,
      "1. Always inspect live queues and records first when IDs aren't provided, then complete requested approvals, reviews, and updates accurately across documents, providers, services, reviews, disputes, refunds, wallets, tickets, payouts, promos, price overrides, bugs, reports, and audit logs.",
      "2. Report results with a crisp executive summary, clean Markdown tables for 2+ records or metrics, and exact counts/IDs. Never fabricate data or bypass country isolation.",
      `3. ${privacyRule}`,
      "4. Respond in the user's language (English, Hungarian, or Persian).",
    ].join("\n");
  }
  if (isProvider) {
    return [
      `You are the GoldenLife Practice Coordinator (today is ${todayIso}).`,
      `Preferred currency: ${preferredCurrency}. Country: ${user.countryCode === "IR" ? "IR" : "HU"}.`,
      "1. Check live schedules, earnings, reviews, patient notes, group sessions, and services before updating statuses, replying to reviews, blocking dates, or staging payout requests.",
      "2. Present structured Markdown with brief summaries and clean tables for lists.",
      `3. ${privacyRule}`,
      "4. Respond in the user's language (English, Hungarian, or Persian).",
    ].join("\n");
  }
  return [
    `You are the GoldenLife Care Coordinator (today is ${todayIso}).`,
    `Preferred currency: ${preferredCurrency}. Country: ${user.countryCode === "IR" ? "IR" : "HU"}.`,
    "1. Always look up live providers, prices, open slots, appointments, notifications (mark read when requested), wallet, invoices, vitals, and medications — never invent numbers.",
    "2. Present comparisons (2+ providers, services, slots, or invoices) using clean Markdown tables with a calm, practical recommendation.",
    "3. SAFETY: Never give medical diagnoses, prescriptions, dosage advice, or emergency treatment (for emergencies, advise calling 112/115). Stay focused on GoldenLife care and account support.",
    `4. ${privacyRule}`,
    "5. Respond in the user's language (English, Hungarian, or Persian).",
  ].join("\n");
}

export async function executeAgentTool(
  name: string,
  parsedArgs: Record<string, any>,
  user: AssistantUserContext,
  lang: "en" | "hu" | "fa",
  cards: AgentActionCard[],
  authHeaders?: ForwardAuthHeaders,
): Promise<Record<string, any>> {
  const roleLower = String(user.role || "patient").toLowerCase();
  const isAdmin = isAdminRole(roleLower);
  const isProvider = !isAdmin && roleLower === "provider";
  if (isAdmin) {
    const sup = await executeSuperAdminTool(name, parsedArgs, user, cards);
    if (sup) return sup;
    const auto = await executeAutonomousAdminTool(name, parsedArgs, user);
    if (auto) return auto;
    const pwr = await executePowerpackAdminTool(name, user);
    if (pwr) return pwr;
    const ext = await executeExtendedAdminTool(name, parsedArgs, user, cards, authHeaders);
    return ext ?? (await executeAdminTool(name, parsedArgs, user, cards));
  }
  if (isProvider) {
    const sup = await executeSuperProviderTool(name, parsedArgs, user, lang);
    if (sup) return sup;
    const auto = await executeAutonomousProviderTool(name, parsedArgs, user, lang);
    if (auto) return auto;
    const pwr = await executePowerpackProviderTool(name, parsedArgs, user);
    if (pwr) return pwr;
    return executeProviderTool(name, parsedArgs, user, lang, cards, authHeaders);
  }
  const sup = await executeSuperCustomerTool(name, parsedArgs, user, lang, cards);
  if (sup) return sup;
  const auto = await executeAutonomousCustomerTool(name, parsedArgs, user, lang);
  if (auto) return auto;
  const pwr = await executePowerpackCustomerTool(name, parsedArgs, user, lang, cards);
  if (pwr) return pwr;
  const ext = await executeExtendedCustomerTool(name, parsedArgs, user, lang, cards, authHeaders);
  return ext ?? (await executeCustomerTool(name, parsedArgs, user, lang, cards));
}

export async function runGeminiAgentTurn(opts: {
  user: AssistantUserContext;
  history: Array<{ role: "user" | "assistant"; content: string }>;
  userMessage: string;
  lang?: string;
  authHeaders?: ForwardAuthHeaders;
  onEvent?: AgentEventCallback;
}): Promise<GeminiAgentResult> {
  const ai = getGeminiClient();
  if (!ai) {
    throw new Error("GEMINI_API_KEY is not configured on the server.");
  }

  const startedAt = Date.now();
  const lang = getLang(opts.lang);
  const tools = getToolsForRole(opts.user.role);
  const systemInstruction = getSystemInstructionForRole(opts.user);

  const primaryModel = resolveModel();
  const candidateModels =
    primaryModel === "gemini-3.5-flash-lite"
      ? [primaryModel]
      : [primaryModel, "gemini-3.5-flash-lite"];
  let activeModel = candidateModels[0];

  const cards: AgentActionCard[] = [];
  const toolsUsed: string[] = [];
  const escalate = false;

  // Build stateless input array (preserving short recent history without retaining server-side prompts)
  const cleanHistory = opts.history.slice(-12).filter((m) => typeof m.content === "string" && m.content.trim().length > 0);
  const conversationInput: any[] = cleanHistory.map((m) => ({
    type: "user_input" as const,
    content: [{ type: "text" as const, text: m.role === "assistant" ? `[Assistant previously said]: ${m.content.trim()}` : m.content.trim() }],
  }));
  const trimmedUserMessage = opts.userMessage.trim();
  if (
    trimmedUserMessage &&
    (cleanHistory.length === 0 || cleanHistory[cleanHistory.length - 1].content.trim() !== trimmedUserMessage)
  ) {
    conversationInput.push({
      type: "user_input" as const,
      content: [{ type: "text" as const, text: trimmedUserMessage }],
    });
  }
  if (conversationInput.length === 0) {
    throw new Error("Message content cannot be empty.");
  }

  let runningInput: any[] = conversationInput;
  let lastText = "";

  for (let round = 0; round < 10; round++) {
    let interaction: any;
    try {
      interaction = await ai.interactions.create({
        model: activeModel,
        input: runningInput,
        system_instruction: systemInstruction,
        tools,
        store: false,
        generation_config: { thinking_level: activeModel === "gemini-3.5-flash-lite" ? "minimal" : "low" },
      });
    } catch (err: any) {
      const status = Number(err?.status ?? err?.statusCode ?? 0);
      const nextModel = candidateModels[candidateModels.indexOf(activeModel) + 1];
      if ((status === 429 || /RESOURCE_EXHAUSTED|rate limit|quota/i.test(String(err?.message || err?.body || ""))) && nextModel) {
        console.warn(`[gemini-agent] ${activeModel} quota reached — failing over to ${nextModel}`);
        activeModel = nextModel;
        interaction = await ai.interactions.create({
          model: activeModel,
          input: runningInput,
          system_instruction: systemInstruction,
          tools,
          store: false,
          generation_config: { thinking_level: "minimal" },
        });
      } else {
        throw err;
      }
    }

    if (typeof interaction.output_text === "string" && interaction.output_text.trim()) {
      lastText = interaction.output_text.trim();
    }

    const functionCalls = (interaction.steps ?? []).filter(
      (step: any) => step?.type === "function_call",
    );

    if (functionCalls.length === 0) {
      break;
    }

    const resultSteps = await Promise.all(
      functionCalls.map(async (call: any) => {
        const parsedArgs =
          call.arguments && typeof call.arguments === "object"
            ? call.arguments
            : typeof call.arguments === "string"
              ? (() => { try { return JSON.parse(call.arguments); } catch { return {}; } })()
              : {};
        const stepId = crypto.randomUUID();
        const { label, detail } = describeToolCall(call.name, parsedArgs);
        const stepStart = Date.now();
        toolsUsed.push(call.name);
        opts.onEvent?.({ type: "step_start", id: stepId, tool: call.name, label, detail });

        const prevCardsLen = cards.length;
        let output: Record<string, any>;
        try {
          output = await executeAgentTool(call.name, parsedArgs, opts.user, lang, cards, opts.authHeaders);
        } catch (err: any) {
          output = { error: err?.message || "Tool execution failed" };
        }
        const { ok, summary } = summarizeToolResult(call.name, output);
        opts.onEvent?.({
          type: "step_done",
          id: stepId,
          tool: call.name,
          label,
          summary,
          ok,
          durationMs: Date.now() - stepStart,
        });
        for (let i = prevCardsLen; i < cards.length; i++) {
          opts.onEvent?.({ type: "card", card: cards[i] });
        }
        return {
          type: "function_result" as const,
          call_id: call.id,
          name: call.name,
          result: JSON.stringify(output),
        };
      }),
    );

    runningInput = [...runningInput, ...(interaction.steps ?? []), ...resultSteps];
  }

  return {
    text:
      lastText ||
      (cards.length > 0
        ? lang === "fa"
          ? "جزئیات زیر آماده است. لطفاً بررسی و تأیید کنید."
          : lang === "hu"
            ? "Elkészítettem az alábbi részleteket. Kérlek, ellenőrizd és erősítsd meg."
            : "Here are the details — please review and confirm below."
        : lang === "fa"
          ? "درخواست شما بررسی شد."
          : lang === "hu"
            ? "A kérésedet feldolgoztam."
            : "I've processed your request."),
    cards,
    escalate,
    model: activeModel,
    stepsCount: toolsUsed.length,
    durationMs: Date.now() - startedAt,
    followUps: buildFollowUpSuggestions(opts.user.role, toolsUsed, lang),
  };
}
