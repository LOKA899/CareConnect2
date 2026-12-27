/**
 * Power-Pack Agentic Tools for GoldenLife Care Station.
 *
 * Unlocks the remaining high-value platform capabilities across all roles:
 *   - Patient: medical history (allergies/conditions/records), wallet ledger,
 *     waitlist status, saved providers (read + toggle), referrals, gift card
 *     redemption (confirm card), upcoming video visit readiness, FAQ/announcements
 *     search, and one-tap confirmable logging for vitals and medication doses.
 *   - Provider: private patient notes (read + write), scoped to provider.id.
 *   - Admin: 7-day vs prior 7-day growth/retention snapshot.
 *
 * Security: Every query is strictly parameterized and scoped to user.id / provider.id / admin role.
 * Write actions that change health logs or wallets ALWAYS stage a DB-backed single-use confirmation card.
 */
import crypto from "crypto";
import { pool } from "../../db";
import { isAdminRole } from "../../middleware/country";
import {
  countryToCurrency,
  formatMoney,
  normalizeCurrency,
  type AssistantUserContext,
} from "./assistant-data";
import { mintConfirmTokenDb } from "./agent-db";

export const POWERPACK_TOOL_LABELS: Record<string, string> = {
  get_my_medical_history: "Reading medical history & allergies",
  get_wallet_transactions: "Loading wallet transaction ledger",
  get_my_waitlist: "Checking active waitlist entries",
  get_saved_providers: "Loading saved care providers",
  toggle_saved_provider: "Updating saved provider bookmark",
  get_my_referrals: "Checking referral code & rewards",
  get_upcoming_video_visit: "Checking video visit readiness",
  search_faqs_and_announcements: "Searching FAQs & clinic notices",
  prepare_log_health_metric: "Staging vitals log confirmation card",
  prepare_log_medication_dose: "Staging medication dose check-off card",
  prepare_redeem_gift_card: "Verifying gift card & staging redemption",
  provider_get_patient_notes: "Reading provider patient notes",
  provider_add_patient_note: "Saving provider patient note",
  admin_get_growth_snapshot: "Computing 7-day growth & retention",
};

export function summarizePowerpackResult(name: string, output: Record<string, any>): { ok: boolean; summary: string } | null {
  if (output?.error) return { ok: false, summary: String(output.error).slice(0, 90) };
  if (name === "get_my_medical_history" && Array.isArray(output.records)) {
    return { ok: true, summary: `${output.records.length} history record${output.records.length === 1 ? "" : "s"}` };
  }
  if (name === "get_wallet_transactions" && Array.isArray(output.transactions)) {
    return { ok: true, summary: `${output.transactions.length} ledger entr${output.transactions.length === 1 ? "y" : "ies"}` };
  }
  if (name === "get_my_waitlist" && Array.isArray(output.entries)) {
    return { ok: true, summary: `${output.entries.length} waitlist entr${output.entries.length === 1 ? "y" : "ies"}` };
  }
  if (name === "get_saved_providers" && Array.isArray(output.providers)) {
    return { ok: true, summary: `${output.providers.length} saved provider${output.providers.length === 1 ? "" : "s"}` };
  }
  if (name === "toggle_saved_provider") {
    return { ok: true, summary: output.saved ? "Saved to favorites" : "Removed from favorites" };
  }
  if (name === "get_my_referrals") {
    return { ok: true, summary: `${output.totalReferrals ?? 0} referrals` };
  }
  if (name === "get_upcoming_video_visit") {
    return { ok: true, summary: output.visit ? "Upcoming video visit found" : "No video visits scheduled" };
  }
  if (name === "search_faqs_and_announcements") {
    const f = Array.isArray(output.faqs) ? output.faqs.length : 0;
    const a = Array.isArray(output.announcements) ? output.announcements.length : 0;
    return { ok: true, summary: `${f} FAQs · ${a} notices` };
  }
  if (name === "prepare_log_health_metric" || name === "prepare_log_medication_dose" || name === "prepare_redeem_gift_card") {
    return { ok: true, summary: "Confirmation card staged" };
  }
  if (name === "provider_get_patient_notes" && Array.isArray(output.notes)) {
    return { ok: true, summary: `${output.notes.length} note${output.notes.length === 1 ? "" : "s"}` };
  }
  if (name === "provider_add_patient_note") {
    return { ok: true, summary: "Clinical note saved" };
  }
  if (name === "admin_get_growth_snapshot") {
    return { ok: true, summary: `${output.last7Days?.appointments ?? 0} appts (7d)` };
  }
  return null;
}

// ── Declarations ─────────────────────────────────────────────────────────────

export const POWERPACK_CUSTOMER_TOOLS = [
  {
    type: "function" as const,
    name: "get_my_medical_history",
    description: "Read the member's recorded medical history (allergies, chronic conditions, surgeries, lab entries — factual display only, never diagnose).",
    parameters: {
      type: "object",
      properties: { limit: { type: "integer", description: "Max rows (1-20, default 10)." } },
    },
  },
  {
    type: "function" as const,
    name: "get_wallet_transactions",
    description: "Read the member's recent wallet transaction ledger (top-ups, refunds, payments, adjustments).",
    parameters: {
      type: "object",
      properties: { limit: { type: "integer", description: "Max rows (1-20, default 10)." } },
    },
  },
  {
    type: "function" as const,
    name: "get_my_waitlist",
    description: "Check the member's active or notified waitlist entries for providers.",
    parameters: { type: "object", properties: {} },
  },
  {
    type: "function" as const,
    name: "get_saved_providers",
    description: "List providers the member bookmarked as favorites.",
    parameters: { type: "object", properties: {} },
  },
  {
    type: "function" as const,
    name: "toggle_saved_provider",
    description: "Save or unsave a provider in the member's favorites list.",
    parameters: {
      type: "object",
      properties: {
        providerId: { type: "string", description: "Provider UUID." },
        save: { type: "boolean", description: "true to bookmark, false to remove." },
      },
      required: ["providerId", "save"],
    },
  },
  {
    type: "function" as const,
    name: "get_my_referrals",
    description: "Check the member's referral code, pending/qualified referrals, and earned rewards.",
    parameters: { type: "object", properties: {} },
  },
  {
    type: "function" as const,
    name: "get_upcoming_video_visit",
    description: "Find the member's next online video consultation and check if the join room is ready.",
    parameters: { type: "object", properties: {} },
  },
  {
    type: "function" as const,
    name: "search_faqs_and_announcements",
    description: "Search GoldenLife official FAQs and active platform announcements/clinic notices.",
    parameters: {
      type: "object",
      properties: { query: { type: "string", description: "Optional search keyword." } },
    },
  },
  {
    type: "function" as const,
    name: "prepare_log_health_metric",
    description: "Stage a confirmation card to log a new vital reading (BP systolic/diastolic, heart rate, weight kg, glucose, temperature C, or SpO2). NEVER write without confirmation card.",
    parameters: {
      type: "object",
      properties: {
        systolic: { type: "integer", description: "Systolic BP mmHg (e.g. 120)." },
        diastolic: { type: "integer", description: "Diastolic BP mmHg (e.g. 80)." },
        heartRate: { type: "integer", description: "Heart rate bpm (e.g. 72)." },
        weightKg: { type: "number", description: "Weight in kg (e.g. 74.5)." },
        bloodGlucose: { type: "number", description: "Blood glucose value." },
        temperatureC: { type: "number", description: "Body temp in Celsius (e.g. 36.6)." },
        oxygenSaturation: { type: "integer", description: "SpO2 percentage (e.g. 98)." },
        notes: { type: "string", description: "Optional short note." },
      },
    },
  },
  {
    type: "function" as const,
    name: "prepare_log_medication_dose",
    description: "Stage a confirmation card to record a dose taken/skipped for one of the member's active medications.",
    parameters: {
      type: "object",
      properties: {
        medicationId: { type: "string", description: "Optional medication UUID if known." },
        medicationName: { type: "string", description: "Medication name to match against active medications." },
        status: { type: "string", enum: ["taken", "skipped"], description: "Dose status (default taken)." },
        notes: { type: "string", description: "Optional short note." },
      },
      required: ["status"],
    },
  },
  {
    type: "function" as const,
    name: "prepare_redeem_gift_card",
    description: "Verify a gift card code and stage a one-tap confirmation card to redeem its balance into the member's wallet.",
    parameters: {
      type: "object",
      properties: { code: { type: "string", description: "Gift card code." } },
      required: ["code"],
    },
  },
];

export const POWERPACK_PROVIDER_TOOLS = [
  {
    type: "function" as const,
    name: "provider_get_patient_notes",
    description: "Read the provider's own private notes for a specific patient or their most recent notes.",
    parameters: {
      type: "object",
      properties: {
        patientId: { type: "string", description: "Optional patient UUID to filter." },
        limit: { type: "integer", description: "Max notes (1-15, default 8)." },
      },
    },
  },
  {
    type: "function" as const,
    name: "provider_add_patient_note",
    description: "Save a private clinical/follow-up note on a patient who has an appointment with this provider.",
    parameters: {
      type: "object",
      properties: {
        patientId: { type: "string", description: "Patient UUID." },
        appointmentId: { type: "string", description: "Optional appointment UUID." },
        content: { type: "string", description: "Note content (max 1500 chars)." },
      },
      required: ["patientId", "content"],
    },
  },
];

export const POWERPACK_ADMIN_TOOLS = [
  {
    type: "function" as const,
    name: "admin_get_growth_snapshot",
    description: "Compare the last 7 days vs the prior 7 days for new users, bookings, completed visits, and new provider applications.",
    parameters: { type: "object", properties: {} },
  },
];

// ── Executors ────────────────────────────────────────────────────────────────

export async function executePowerpackCustomerTool(
  name: string,
  args: Record<string, any>,
  user: AssistantUserContext,
  lang: "en" | "hu" | "fa",
  cards: any[],
): Promise<Record<string, any> | null> {
  const countryCode = user.countryCode === "IR" ? "IR" : "HU";
  const preferredCurrency = normalizeCurrency(user.preferredCurrency, countryToCurrency(countryCode));

  if (name === "get_my_medical_history") {
    const limit = Math.max(1, Math.min(20, Number(args.limit) || 10));
    const r = await pool.query(
      `SELECT mh.id, mh.type, mh.title, mh.description, mh.date,
              CONCAT_WS(' ', pu.first_name, pu.last_name) AS provider_name
         FROM medical_history mh
         LEFT JOIN providers p ON p.id = mh.provider_id
         LEFT JOIN users pu ON pu.id = p.user_id
        WHERE mh.patient_id = $1
        ORDER BY mh.date DESC LIMIT $2`,
      [user.id, limit],
    ).catch(() => ({ rows: [] }));
    return {
      records: r.rows.map((row: any) => ({
        id: row.id,
        type: row.type,
        title: row.title,
        description: row.description ? String(row.description).slice(0, 220) : null,
        date: row.date ? new Date(row.date).toISOString().slice(0, 10) : null,
        providerName: row.provider_name || null,
      })),
    };
  }

  if (name === "get_wallet_transactions") {
    const limit = Math.max(1, Math.min(20, Number(args.limit) || 10));
    const r = await pool.query(
      `SELECT id, type, status, amount, balance_after, currency, description, reference_type, created_at
         FROM wallet_transactions
        WHERE user_id = $1
        ORDER BY created_at DESC LIMIT $2`,
      [user.id, limit],
    ).catch(() => ({ rows: [] }));
    return {
      transactions: r.rows.map((t: any) => ({
        id: t.id,
        type: t.type,
        status: t.status,
        amount: formatMoney(Number(t.amount ?? 0), normalizeCurrency(t.currency, "USD"), lang, preferredCurrency),
        balanceAfter: formatMoney(Number(t.balance_after ?? 0), normalizeCurrency(t.currency, "USD"), lang, preferredCurrency),
        description: t.description ? String(t.description).slice(0, 140) : null,
        createdAt: t.created_at ? new Date(t.created_at).toISOString().slice(0, 16).replace("T", " ") : null,
      })),
    };
  }

  if (name === "get_my_waitlist") {
    const r = await pool.query(
      `SELECT w.id, w.preferred_date, w.preferred_start_time, w.status, w.created_at,
              CONCAT_WS(' ', pu.first_name, pu.last_name) AS provider_name,
              s.name AS service_name
         FROM waitlist_entries w
         JOIN providers p ON p.id = w.provider_id
         LEFT JOIN users pu ON pu.id = p.user_id
         LEFT JOIN services s ON s.id = w.service_id
        WHERE w.patient_id = $1 AND w.status IN ('active','notified')
        ORDER BY w.created_at DESC LIMIT 12`,
      [user.id],
    ).catch(() => ({ rows: [] }));
    return {
      entries: r.rows.map((w: any) => ({
        id: w.id,
        providerName: w.provider_name || "Provider",
        serviceName: w.service_name || null,
        preferredDate: w.preferred_date || null,
        preferredStartTime: w.preferred_start_time || null,
        status: w.status,
      })),
    };
  }

  if (name === "get_saved_providers") {
    const r = await pool.query(
      `SELECT sp.provider_id, p.provider_type, p.city, p.average_rating, p.total_reviews,
              CONCAT_WS(' ', pu.first_name, pu.last_name) AS name
         FROM saved_providers sp
         JOIN providers p ON p.id = sp.provider_id
         LEFT JOIN users pu ON pu.id = p.user_id
        WHERE sp.patient_id = $1
        ORDER BY sp.created_at DESC LIMIT 15`,
      [user.id],
    ).catch(() => ({ rows: [] }));
    return {
      providers: r.rows.map((p: any) => ({
        providerId: p.provider_id,
        name: p.name || "Provider",
        specialty: p.provider_type,
        city: p.city || null,
        rating: p.average_rating != null ? Number(p.average_rating) : null,
        reviews: p.total_reviews ?? 0,
      })),
    };
  }

  if (name === "toggle_saved_provider") {
    const providerId = String(args.providerId || "").trim();
    const save = Boolean(args.save);
    if (!providerId) return { error: "providerId is required" };
    if (save) {
      const check = await pool.query(`SELECT id FROM providers WHERE id = $1 LIMIT 1`, [providerId]);
      if (!check.rows[0]) return { error: "Provider not found." };
      await pool.query(
        `INSERT INTO saved_providers (patient_id, provider_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
        [user.id, providerId],
      );
      return { ok: true, saved: true, providerId };
    }
    await pool.query(`DELETE FROM saved_providers WHERE patient_id = $1 AND provider_id = $2`, [user.id, providerId]);
    return { ok: true, saved: false, providerId };
  }

  if (name === "get_my_referrals") {
    const [uR, refR] = await Promise.all([
      pool.query(`SELECT referral_code FROM users WHERE id = $1 LIMIT 1`, [user.id]).catch(() => ({ rows: [] })),
      pool.query(
        `SELECT status, reward_amount, reward_currency, created_at
           FROM referrals WHERE referrer_user_id = $1 ORDER BY created_at DESC LIMIT 15`,
        [user.id],
      ).catch(() => ({ rows: [] })),
    ]);
    const qualified = refR.rows.filter((x: any) => x.status === "qualified").length;
    const totalEarned = refR.rows
      .filter((x: any) => x.status === "qualified")
      .reduce((acc: number, x: any) => acc + Number(x.reward_amount || 0), 0);
    return {
      referralCode: uR.rows[0]?.referral_code || null,
      totalReferrals: refR.rows.length,
      qualifiedCount: qualified,
      pendingCount: refR.rows.length - qualified,
      totalEarned: formatMoney(totalEarned, "USD", lang, preferredCurrency),
    };
  }

  if (name === "get_upcoming_video_visit") {
    const today = new Date().toISOString().slice(0, 10);
    const r = await pool.query(
      `SELECT a.id, a.appointment_number, a.date, a.start_time, a.end_time, a.status,
              s.name AS service_name, CONCAT_WS(' ', pu.first_name, pu.last_name) AS provider_name
         FROM appointments a
         JOIN providers p ON p.id = a.provider_id
         LEFT JOIN users pu ON pu.id = p.user_id
         LEFT JOIN services s ON s.id = a.service_id
        WHERE a.patient_id = $1 AND a.visit_type = 'online' AND a.date >= $2
          AND a.status::text IN ('confirmed','pending','in_progress','checked_in')
        ORDER BY a.date ASC, a.start_time ASC LIMIT 1`,
      [user.id, today],
    ).catch(() => ({ rows: [] }));
    const v = r.rows[0];
    if (!v) return { visit: null, message: "No upcoming online video consultations found." };
    return {
      visit: {
        appointmentId: v.id,
        number: v.appointment_number,
        providerName: v.provider_name,
        serviceName: v.service_name,
        date: String(v.date).slice(0, 10),
        startTime: String(v.start_time || "").slice(0, 5),
        status: v.status,
        joinPath: `/join-video/${v.id}`,
      },
    };
  }

  if (name === "search_faqs_and_announcements") {
    const q = typeof args.query === "string" ? args.query.trim().slice(0, 80) : "";
    const [faqR, annR] = await Promise.all([
      q
        ? pool.query(
            `SELECT question, answer, category FROM faqs
              WHERE COALESCE(is_active, TRUE) = TRUE
                AND (question ILIKE $1 OR answer ILIKE $1 OR COALESCE(category,'') ILIKE $1)
              LIMIT 5`,
            [`%${q}%`],
          ).catch(() => ({ rows: [] }))
        : pool.query(
            `SELECT question, answer, category FROM faqs WHERE COALESCE(is_active, TRUE) = TRUE LIMIT 5`,
          ).catch(() => ({ rows: [] })),
      pool.query(
        `SELECT title, message, created_at FROM announcements
          WHERE COALESCE(is_active, TRUE) = TRUE
          ORDER BY created_at DESC LIMIT 3`,
      ).catch(() => ({ rows: [] })),
    ]);
    return {
      faqs: faqR.rows.map((f: any) => ({
        question: f.question,
        answer: String(f.answer || "").slice(0, 220),
        category: f.category || null,
      })),
      announcements: annR.rows.map((a: any) => ({
        title: a.title,
        message: String(a.message || "").slice(0, 180),
        createdAt: a.created_at ? new Date(a.created_at).toISOString().slice(0, 10) : null,
      })),
    };
  }

  if (name === "prepare_log_health_metric") {
    const payload: Record<string, any> = {};
    if (args.systolic != null) payload.systolic = Math.round(Number(args.systolic));
    if (args.diastolic != null) payload.diastolic = Math.round(Number(args.diastolic));
    if (args.heartRate != null) payload.heartRate = Math.round(Number(args.heartRate));
    if (args.weightKg != null) payload.weightKg = Number(args.weightKg);
    if (args.bloodGlucose != null) payload.bloodGlucose = Number(args.bloodGlucose);
    if (args.temperatureC != null) payload.temperatureC = Number(args.temperatureC);
    if (args.oxygenSaturation != null) payload.oxygenSaturation = Math.round(Number(args.oxygenSaturation));
    if (typeof args.notes === "string" && args.notes.trim()) payload.notes = args.notes.trim().slice(0, 200);

    const summaryParts: string[] = [];
    if (payload.systolic && payload.diastolic) summaryParts.push(`BP ${payload.systolic}/${payload.diastolic}`);
    if (payload.heartRate != null) summaryParts.push(`HR ${payload.heartRate} bpm`);
    if (payload.weightKg != null) summaryParts.push(`${payload.weightKg} kg`);
    if (payload.oxygenSaturation != null) summaryParts.push(`SpO₂ ${payload.oxygenSaturation}%`);
    if (payload.bloodGlucose != null) summaryParts.push(`Glucose ${payload.bloodGlucose}`);
    if (payload.temperatureC != null) summaryParts.push(`${payload.temperatureC}°C`);
    if (summaryParts.length === 0) {
      return { error: "Please provide at least one vital measurement (e.g., BP, heart rate, weight, SpO2, glucose, or temperature)." };
    }

    const { token, expiresAt } = await mintConfirmTokenDb(user.id, "log_health_metric", payload);
    const card = {
      id: `vital-${crypto.randomBytes(4).toString("hex")}`,
      kind: "log_health_metric",
      title: "Log Health Vitals",
      confirmToken: token,
      summary: summaryParts.join(" · "),
      notes: payload.notes || "",
      expiresAt,
    };
    cards.push(card);
    return { staged: true, cardId: card.id, summary: card.summary };
  }

  if (name === "prepare_log_medication_dose") {
    const status = args.status === "skipped" ? "skipped" : "taken";
    const medIdArg = typeof args.medicationId === "string" ? args.medicationId.trim() : "";
    const medNameArg = typeof args.medicationName === "string" ? args.medicationName.trim() : "";
    let medRow: any = null;
    if (medIdArg) {
      const r = await pool.query(
        `SELECT id, name, dosage FROM medications WHERE id = $1 AND user_id = $2 AND is_active = TRUE LIMIT 1`,
        [medIdArg, user.id],
      );
      medRow = r.rows[0];
    } else if (medNameArg) {
      const r = await pool.query(
        `SELECT id, name, dosage FROM medications WHERE user_id = $1 AND is_active = TRUE AND name ILIKE $2 LIMIT 1`,
        [user.id, `%${medNameArg}%`],
      );
      medRow = r.rows[0];
    }
    if (!medRow) {
      return { error: "No matching active medication found. Check active medications first." };
    }
    const now = new Date();
    const scheduledDate = now.toISOString().slice(0, 10);
    const scheduledTime = now.toISOString().slice(11, 16);
    const payload = {
      medicationId: medRow.id,
      medicationName: medRow.name,
      dosage: medRow.dosage || "",
      scheduledDate,
      scheduledTime,
      status,
      notes: typeof args.notes === "string" ? args.notes.trim().slice(0, 160) : "",
    };
    const { token, expiresAt } = await mintConfirmTokenDb(user.id, "log_medication_dose", payload);
    const card = {
      id: `medlog-${crypto.randomBytes(4).toString("hex")}`,
      kind: "log_medication_dose",
      title: status === "taken" ? "Mark Dose Taken" : "Mark Dose Skipped",
      confirmToken: token,
      medicationName: medRow.name,
      dosage: medRow.dosage || "",
      status,
      scheduledTime: `${scheduledDate} ${scheduledTime}`,
      expiresAt,
    };
    cards.push(card);
    return { staged: true, cardId: card.id, medicationName: medRow.name, status };
  }

  if (name === "prepare_redeem_gift_card") {
    const code = String(args.code || "").trim().toUpperCase();
    if (!code) return { error: "Gift card code is required." };
    const r = await pool.query(
      `SELECT id, code, balance, currency, is_active, expires_at FROM gift_cards WHERE code = $1 LIMIT 1`,
      [code],
    ).catch(() => ({ rows: [] }));
    const gc = r.rows[0];
    if (!gc) return { error: "Gift card code not found." };
    if (!gc.is_active || Number(gc.balance) <= 0) return { error: "This gift card has already been used or has no balance." };
    if (gc.expires_at && new Date(gc.expires_at) < new Date()) return { error: "This gift card has expired." };
    const amountFormatted = formatMoney(Number(gc.balance), normalizeCurrency(gc.currency, "USD"), lang, preferredCurrency);
    const { token, expiresAt } = await mintConfirmTokenDb(user.id, "redeem_gift_card", { code: gc.code });
    const card = {
      id: `gc-${crypto.randomBytes(4).toString("hex")}`,
      kind: "redeem_gift_card",
      title: "Redeem Gift Card",
      confirmToken: token,
      code: gc.code,
      amountFormatted,
      expiresAt,
    };
    cards.push(card);
    return { staged: true, cardId: card.id, code: gc.code, amountFormatted };
  }

  return null;
}

export async function executePowerpackProviderTool(
  name: string,
  args: Record<string, any>,
  user: AssistantUserContext,
): Promise<Record<string, any> | null> {
  if (name !== "provider_get_patient_notes" && name !== "provider_add_patient_note") return null;
  const provQ = await pool.query(`SELECT id FROM providers WHERE user_id = $1 LIMIT 1`, [user.id]);
  const prov = provQ.rows[0];
  if (!prov) return { error: "Provider profile not found." };

  if (name === "provider_get_patient_notes") {
    const patientId = typeof args.patientId === "string" && args.patientId.trim() ? args.patientId.trim() : null;
    const limit = Math.max(1, Math.min(15, Number(args.limit) || 8));
    const params: any[] = [prov.id];
    let filter = "";
    if (patientId) {
      params.push(patientId);
      filter = `AND n.patient_id = $2`;
    }
    params.push(limit);
    const r = await pool.query(
      `SELECT n.id, n.patient_id, n.content, n.updated_at,
              CONCAT_WS(' ', u.first_name, u.last_name) AS patient_name
         FROM patient_notes n
         LEFT JOIN users u ON u.id = n.patient_id
        WHERE n.provider_id = $1 ${filter}
        ORDER BY n.updated_at DESC LIMIT $${params.length}`,
      params,
    ).catch(() => ({ rows: [] }));
    return {
      notes: r.rows.map((n: any) => ({
        id: n.id,
        patientId: n.patient_id,
        patientName: n.patient_name || "Patient",
        content: String(n.content || "").slice(0, 220),
        updatedAt: n.updated_at ? new Date(n.updated_at).toISOString().slice(0, 10) : null,
      })),
    };
  }

  // provider_add_patient_note — verify provider actually has an appointment with this patient
  const patientId = String(args.patientId || "").trim();
  const content = String(args.content || "").trim().slice(0, 1500);
  if (!patientId || !content) return { error: "patientId and content are required." };
  const rel = await pool.query(
    `SELECT id FROM appointments WHERE provider_id = $1 AND patient_id = $2 LIMIT 1`,
    [prov.id, patientId],
  );
  if (!rel.rows[0]) {
    return { error: "Cannot add note: no appointment found between you and this patient." };
  }
  const apptId = typeof args.appointmentId === "string" && args.appointmentId.trim() ? args.appointmentId.trim() : null;
  const ins = await pool.query(
    `INSERT INTO patient_notes (provider_id, patient_id, appointment_id, content)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [prov.id, patientId, apptId, content],
  );
  return { ok: true, noteId: ins.rows[0]?.id, patientId };
}

export async function executePowerpackAdminTool(
  name: string,
  user: AssistantUserContext,
): Promise<Record<string, any> | null> {
  if (name !== "admin_get_growth_snapshot") return null;
  if (!isAdminRole(user.role)) return { error: "Forbidden: admin privileges required." };
  const cc = user.role === "global_admin" ? null : (user.countryCode || "HU");

  const [uCur, uPrev, aCur, aPrev, cCur, pCur] = await Promise.all([
    pool.query(`SELECT COUNT(*)::int AS c FROM users WHERE created_at >= NOW() - INTERVAL '7 days'`),
    pool.query(`SELECT COUNT(*)::int AS c FROM users WHERE created_at >= NOW() - INTERVAL '14 days' AND created_at < NOW() - INTERVAL '7 days'`),
    pool.query(`SELECT COUNT(*)::int AS c FROM appointments WHERE created_at >= NOW() - INTERVAL '7 days'${cc ? " AND country_code::text = $1" : ""}`, cc ? [cc] : []),
    pool.query(`SELECT COUNT(*)::int AS c FROM appointments WHERE created_at >= NOW() - INTERVAL '14 days' AND created_at < NOW() - INTERVAL '7 days'${cc ? " AND country_code::text = $1" : ""}`, cc ? [cc] : []),
    pool.query(`SELECT COUNT(*)::int AS c FROM appointments WHERE status = 'completed' AND created_at >= NOW() - INTERVAL '7 days'${cc ? " AND country_code::text = $1" : ""}`, cc ? [cc] : []),
    pool.query(`SELECT COUNT(*)::int AS c FROM providers WHERE created_at >= NOW() - INTERVAL '7 days'${cc ? " AND country_code::text = $1" : ""}`, cc ? [cc] : []),
  ]);

  return {
    scope: cc || "ALL_COUNTRIES",
    last7Days: {
      newUsers: uCur.rows[0].c,
      appointments: aCur.rows[0].c,
      completedVisits: cCur.rows[0].c,
      newProviders: pCur.rows[0].c,
    },
    prior7Days: {
      newUsers: uPrev.rows[0].c,
      appointments: aPrev.rows[0].c,
    },
  };
}
