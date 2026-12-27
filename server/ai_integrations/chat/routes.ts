import type { Express, Response } from "express";
import OpenAI from "openai";
import { chatStorage } from "./storage";
import { answerWithFreeAssistant } from "./free-assistant";
import {
  lookupProvidersAndPrices,
  lookupUserAppointments,
  lookupUserWallet,
  type AssistantUserContext,
} from "./assistant-data";
import { authenticateToken, type AuthRequest } from "../../middleware/auth";
import { isOpenAIConnectionError, resolveOpenAIConfig } from "../../lib/openai-config";
import { storage } from "../../storage";
import { countryToCurrency } from "./assistant-data";
import { CURRENCY_CONFIGS } from "@shared/currency";
import { fireAdminNotification } from "../../routes/shared/helpers";
import {
  consumeConfirmToken,
  isGeminiConfigured,
  runGeminiAgentTurn,
  type AgentActionCard,
} from "./gemini-agent";
import {
  getConfiguredCompatProviders,
  runCompatAgentTurn,
  type CompatProviderConfig,
} from "./openai-compat-agent";
import { forwardInternalApi } from "./agent-tools-extended";
import {
  executeAutonomousAdminTool,
  executeAutonomousCustomerTool,
  executeAutonomousProviderTool,
} from "./agent-tools-autonomous";
import { isAdminRole } from "../../middleware/country";
import { pool } from "../../db";

type AgentCandidate =
  | { kind: "compat"; cfg: CompatProviderConfig }
  | { kind: "gemini" };

function resolveAgentCandidates(): AgentCandidate[] {
  const preferred = (process.env.AI_PROVIDER || "auto").trim().toLowerCase();
  const compat = getConfiguredCompatProviders().map((cfg): AgentCandidate => ({ kind: "compat", cfg }));
  const gemini: AgentCandidate[] = isGeminiConfigured() ? [{ kind: "gemini" }] : [];

  if (preferred === "gemini") return [...gemini, ...compat];
  if (["groq", "openrouter", "mistral", "custom"].includes(preferred)) {
    const pinned = compat.filter((c) => c.kind === "compat" && c.cfg.id === preferred);
    const rest = compat.filter((c) => c.kind === "compat" && c.cfg.id !== preferred);
    return [...pinned, ...rest, ...gemini];
  }
  // Auto: prefer configured free-tier OpenAI-compatible providers first, then Gemini
  return [...compat, ...gemini];
}

function parseAgentError(err: any): {
  status: number;
  errorCode: string;
  detail: string;
  msg: string;
  isKeyError: boolean;
  isQuotaError: boolean;
  isRetryableOnAnotherProvider: boolean;
} {
  const status = Number(err?.status ?? err?.statusCode ?? 0);
  let detail = "";
  let errorCode = "";
  const rawBody = typeof err?.body === "string" ? err.body.trim() : "";
  if (rawBody) {
    try {
      const parsed = JSON.parse(rawBody);
      const errObj = Array.isArray(parsed) ? parsed[0]?.error : (parsed?.error ?? parsed);
      if (errObj?.message) detail = String(errObj.message);
      if (errObj?.status || errObj?.code) errorCode = String(errObj.status ?? errObj.code);
    } catch {
      detail = rawBody.slice(0, 300);
    }
  }
  if (!detail && err?.error?.message) {
    detail = String(err.error.message);
  }
  const msg = detail || String(err?.message || "AI agent request failed");
  const hay = `${errorCode} ${msg} ${rawBody}`;
  const isKeyError =
    status === 401 ||
    status === 403 ||
    /API_KEY_INVALID|API key not valid|PERMISSION_DENIED|Incorrect API key|invalid_api_key/i.test(hay);
  const isQuotaError =
    status === 429 ||
    /RESOURCE_EXHAUSTED|quota|rate limit|insufficient_quota/i.test(hay);
  const isRetryableOnAnotherProvider =
    isQuotaError ||
    status === 404 ||
    status >= 500 ||
    status === 408 ||
    /fetch failed|ECONNRESET|ETIMEDOUT|model_not_found|does not exist|decommissioned|deprecated/i.test(hay);
  return { status, errorCode, detail, msg, isKeyError, isQuotaError, isRetryableOnAnotherProvider };
}

const openAIConfig = resolveOpenAIConfig();
let openai: OpenAI | null = null;
let openAIBackoffUntil = 0;
const OPENAI_BACKOFF_MS = 10 * 60_000;

if (openAIConfig) {
  openai = new OpenAI({
    apiKey: openAIConfig.apiKey,
    baseURL: openAIConfig.baseURL,
  });
}

function isOpenAIReady(): boolean {
  return Boolean(openai && Date.now() >= openAIBackoffUntil);
}

const MAX_MESSAGE_CHARS = 2000;
const MAX_HISTORY_MESSAGES = 20;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_PER_WINDOW = 20;
const requestBuckets = new Map<string, number[]>();

function isRateLimited(bucketKey: string): boolean {
  const now = Date.now();
  const timestamps = (requestBuckets.get(bucketKey) ?? []).filter(
    (ts) => now - ts < RATE_LIMIT_WINDOW_MS,
  );
  if (timestamps.length >= RATE_LIMIT_MAX_PER_WINDOW) {
    requestBuckets.set(bucketKey, timestamps);
    return true;
  }
  timestamps.push(now);
  requestBuckets.set(bucketKey, timestamps);
  if (requestBuckets.size > 1000) {
    for (const [k, v] of requestBuckets) {
      if (v.every((ts) => now - ts >= RATE_LIMIT_WINDOW_MS)) {
        requestBuckets.delete(k);
      }
    }
  }
  return false;
}

function parsePositiveId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const n = Number.parseInt(raw, 10);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function streamSingleReply(
  res: Response,
  content: string,
  escalate: boolean,
  actions?: AgentActionCard[],
): void {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  if (content) {
    res.write(`data: ${JSON.stringify({ content })}\n\n`);
  }
  if (actions && actions.length > 0) {
    res.write(`data: ${JSON.stringify({ actions })}\n\n`);
  }
  res.write(`data: ${JSON.stringify({ done: true, escalate })}\n\n`);
  res.end();
}

async function resolveScopedLiveLookup(
  user: AssistantUserContext,
  content: string,
  lang?: string,
): Promise<{ content: string; escalate: boolean } | null> {
  const check = answerWithFreeAssistant(content, lang, true);
  if (check.intent === "my_appointments") {
    const text = await lookupUserAppointments(user, check.lang);
    return { content: text, escalate: false };
  }
  if (check.intent === "my_wallet") {
    const text = await lookupUserWallet(user, check.lang);
    return { content: text, escalate: false };
  }
  if (check.intent === "live_prices") {
    const text = await lookupProvidersAndPrices(user, content, check.lang, "prices");
    return { content: text, escalate: false };
  }
  if (check.intent === "live_providers") {
    const text = await lookupProvidersAndPrices(user, content, check.lang, "providers");
    return { content: text, escalate: false };
  }
  return null;
}

export function registerChatRoutes(app: Express): void {
  // Public status endpoint (intentionally exposes zero underlying vendor/model details)
  app.get("/api/ai/status", (_req, res) => {
    const candidates = resolveAgentCandidates();
    const hasAgent = candidates.length > 0;
    res.json({
      available: true,
      agentEnabled: hasAgent,
    });
  });

  // Zero-token live Care Station snapshot for the hospital/clinic hub dashboard.
  app.get("/api/ai/clinical-station", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const userId = req.user!.id;
      const role = String(req.user!.role || "patient");
      const langRaw = typeof req.query?.lang === "string" ? req.query.lang.split("-")[0] : "en";
      const lang = langRaw === "hu" || langRaw === "fa" ? langRaw : "en";
      const profile = await storage.getUser(userId).catch(() => undefined);
      const userCountry = req.user!.countryCode || profile?.countryCode || undefined;
      const rawReqCurrency = typeof req.query?.currency === "string" ? req.query.currency.trim().toUpperCase() : "";
      const preferredCurrency =
        (rawReqCurrency && rawReqCurrency in CURRENCY_CONFIGS ? rawReqCurrency : undefined) ||
        (profile?.preferredCurrency ? profile.preferredCurrency.toUpperCase() : undefined) ||
        countryToCurrency(userCountry);

      const userCtx: AssistantUserContext = {
        id: userId,
        role,
        countryCode: userCountry,
        preferredCurrency,
      };
      const displayName = [profile?.firstName, profile?.lastName].filter(Boolean).join(" ").trim() || "";

      if (isAdminRole(role)) {
        const triage = await executeAutonomousAdminTool("admin_get_full_triage_briefing", {}, userCtx);
        return res.json({ role: "admin", displayName, currency: preferredCurrency, data: triage });
      }
      if (role.toLowerCase() === "provider") {
        const brief = await executeAutonomousProviderTool("provider_get_daily_briefing", {}, userCtx, lang);
        return res.json({ role: "provider", displayName, currency: preferredCurrency, data: brief });
      }
      const [snapshot, medsR, videoR, waitR, savedR, annR] = await Promise.all([
        executeAutonomousCustomerTool("get_account_snapshot", {}, userCtx, lang),
        pool.query(
          `SELECT id, name, dosage, frequency FROM medications WHERE user_id = $1 AND is_active = TRUE ORDER BY created_at DESC LIMIT 4`,
          [userId],
        ).catch(() => ({ rows: [] })),
        pool.query(
          `SELECT a.id, a.date, a.start_time, CONCAT_WS(' ', pu.first_name, pu.last_name) AS provider_name
             FROM appointments a
             JOIN providers p ON p.id = a.provider_id
             LEFT JOIN users pu ON pu.id = p.user_id
            WHERE a.patient_id = $1 AND a.visit_type = 'online' AND a.date >= CURRENT_DATE::text
              AND a.status::text IN ('confirmed','in_progress','checked_in')
            ORDER BY a.date ASC, a.start_time ASC LIMIT 1`,
          [userId],
        ).catch(() => ({ rows: [] })),
        pool.query(
          `SELECT COUNT(*)::int AS c FROM waitlist_entries WHERE patient_id = $1 AND status IN ('active','notified')`,
          [userId],
        ).catch(() => ({ rows: [{ c: 0 }] })),
        pool.query(
          `SELECT COUNT(*)::int AS c FROM saved_providers WHERE patient_id = $1`,
          [userId],
        ).catch(() => ({ rows: [{ c: 0 }] })),
        pool.query(
          `SELECT title, message FROM announcements WHERE COALESCE(is_active, TRUE) = TRUE ORDER BY created_at DESC LIMIT 2`,
        ).catch(() => ({ rows: [] })),
      ]);
      const v = videoR.rows[0];
      return res.json({
        role: "patient",
        displayName,
        currency: preferredCurrency,
        data: {
          ...(snapshot || {}),
          activeMedications: medsR.rows.map((m: any) => ({
            id: m.id,
            name: m.name,
            dosage: m.dosage || "",
            frequency: m.frequency || "",
          })),
          upcomingVideoVisit: v
            ? {
                appointmentId: v.id,
                date: String(v.date).slice(0, 10),
                startTime: String(v.start_time || "").slice(0, 5),
                providerName: v.provider_name || "Provider",
                joinPath: `/join-video/${v.id}`,
              }
            : null,
          activeWaitlistCount: waitR.rows[0]?.c ?? 0,
          savedProvidersCount: savedR.rows[0]?.c ?? 0,
          announcements: annR.rows.map((a: any) => ({
            title: a.title,
            message: String(a.message || "").slice(0, 140),
          })),
        },
      });
    } catch (err: any) {
      console.error("[ai/clinical-station]", err?.message || err);
      return res.status(500).json({ message: "Could not load clinical station snapshot." });
    }
  });

  // One-tap confirmation endpoint for all action cards requiring user confirmation.
  // Uses atomic DB-backed single-use, 5-minute tokens bound to req.user.id.
  app.post("/api/ai/actions/confirm", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const token = typeof req.body?.confirmToken === "string" ? req.body.confirmToken.trim() : "";
      if (!token) {
        return res.status(400).json({ message: "Confirmation token is required." });
      }
      const consumed = await consumeConfirmToken(token, req.user!.id);
      if (!consumed.ok) {
        return res.status(400).json({ message: consumed.message });
      }

      const authHeaders = {
        authorization: typeof req.headers.authorization === "string" ? req.headers.authorization : undefined,
        cookie: typeof req.headers.cookie === "string" ? req.headers.cookie : undefined,
      };

      if (consumed.kind === "support_ticket") {
        const ticket = await storage.createSupportTicket({
          userId: req.user!.id,
          subject: String(consumed.payload.subject || "Support request").slice(0, 140),
          description: String(consumed.payload.description || "").slice(0, 2000),
          category: String(consumed.payload.category || "general").slice(0, 60),
          status: "open",
          priority: "medium",
        } as any);
        fireAdminNotification(
          "support_ticket",
          `New support ticket: ${ticket.subject}`,
          `${req.user?.email || "A member"} submitted a ticket via AI Assistant.`,
          {
            countryCode: req.user?.countryCode ?? null,
            severity: "info",
            actionType: "support_ticket",
            metadata: { ticketId: ticket.id, via: "gemini_agent" },
          },
        );
        return res.json({
          ok: true,
          kind: "support_ticket",
          message: "Support ticket submitted.",
          ticketId: ticket.id,
        });
      }

      if (consumed.kind === "submit_review") {
        const fwd = await forwardInternalApi("/api/reviews", "POST", authHeaders, {
          appointmentId: consumed.payload.appointmentId,
          rating: consumed.payload.rating,
          comment: consumed.payload.comment || undefined,
        });
        if (!fwd.ok) return res.status(fwd.status).json({ message: fwd.data?.message || "Could not submit review." });
        return res.json({ ok: true, kind: "submit_review", message: "Review submitted! Thank you for your feedback.", result: fwd.data });
      }

      if (consumed.kind === "join_waitlist") {
        const fwd = await forwardInternalApi("/api/waitlist", "POST", authHeaders, {
          providerId: consumed.payload.providerId,
          serviceId: consumed.payload.serviceId || undefined,
          preferredDate: consumed.payload.preferredDate || undefined,
          preferredStartTime: consumed.payload.preferredStartTime || undefined,
          notes: consumed.payload.notes || undefined,
        });
        if (!fwd.ok) return res.status(fwd.status).json({ message: fwd.data?.message || "Could not join waitlist." });
        return res.json({ ok: true, kind: "join_waitlist", message: "Added to the provider waitlist.", result: fwd.data });
      }

      if (consumed.kind === "add_family_member") {
        const fwd = await forwardInternalApi("/api/family-members", "POST", authHeaders, {
          firstName: consumed.payload.firstName,
          lastName: consumed.payload.lastName,
          relationship: consumed.payload.relationship,
          dateOfBirth: consumed.payload.dateOfBirth || undefined,
          phone: consumed.payload.phone || undefined,
        });
        if (!fwd.ok) return res.status(fwd.status).json({ message: fwd.data?.message || "Could not add family member." });
        return res.json({ ok: true, kind: "add_family_member", message: `${consumed.payload.firstName} ${consumed.payload.lastName} added to your family profiles.`, result: fwd.data });
      }

      if (consumed.kind === "dispute") {
        const fwd = await forwardInternalApi("/api/disputes", "POST", authHeaders, {
          appointmentId: consumed.payload.appointmentId,
          reason: consumed.payload.reason,
          description: consumed.payload.description || undefined,
        });
        if (!fwd.ok) return res.status(fwd.status).json({ message: fwd.data?.message || "Could not submit dispute." });
        return res.json({ ok: true, kind: "dispute", message: "Dispute submitted. Our team will review it shortly.", result: fwd.data });
      }

      if (consumed.kind === "provider_payout") {
        const fwd = await forwardInternalApi("/api/provider/payout-requests", "POST", authHeaders, {
          amount: consumed.payload.amount,
          method: consumed.payload.method || "bank_transfer",
          bankName: consumed.payload.bankName || undefined,
          accountHolder: consumed.payload.accountHolder || undefined,
          notes: consumed.payload.notes || undefined,
        });
        if (!fwd.ok) return res.status(fwd.status).json({ message: fwd.data?.message || "Could not submit payout request." });
        return res.json({ ok: true, kind: "provider_payout", message: "Payout request submitted for admin review.", result: fwd.data });
      }

      if (consumed.kind === "log_health_metric") {
        const metricBody: Record<string, any> = {};
        if (consumed.payload.systolic != null) metricBody.systolic = Number(consumed.payload.systolic);
        if (consumed.payload.diastolic != null) metricBody.diastolic = Number(consumed.payload.diastolic);
        if (consumed.payload.heartRate != null) metricBody.heartRate = Number(consumed.payload.heartRate);
        if (consumed.payload.weightKg != null) metricBody.weightKg = String(consumed.payload.weightKg);
        if (consumed.payload.bloodGlucose != null) metricBody.bloodGlucose = String(consumed.payload.bloodGlucose);
        if (consumed.payload.temperatureC != null) metricBody.temperatureC = String(consumed.payload.temperatureC);
        if (consumed.payload.oxygenSaturation != null) metricBody.oxygenSaturation = Number(consumed.payload.oxygenSaturation);
        if (consumed.payload.notes) metricBody.notes = consumed.payload.notes;
        const fwd = await forwardInternalApi("/api/health-metrics", "POST", authHeaders, metricBody);
        if (!fwd.ok) return res.status(fwd.status).json({ message: fwd.data?.message || "Could not log health vitals." });
        return res.json({ ok: true, kind: "log_health_metric", message: "Vitals logged to your health record.", result: fwd.data });
      }

      if (consumed.kind === "log_medication_dose") {
        const fwd = await forwardInternalApi("/api/medication-logs", "POST", authHeaders, {
          medicationId: consumed.payload.medicationId,
          scheduledDate: consumed.payload.scheduledDate,
          scheduledTime: consumed.payload.scheduledTime,
          status: consumed.payload.status === "skipped" ? "skipped" : "taken",
          notes: consumed.payload.notes || undefined,
        });
        if (!fwd.ok) return res.status(fwd.status).json({ message: fwd.data?.message || "Could not record medication dose." });
        return res.json({
          ok: true,
          kind: "log_medication_dose",
          message: `${consumed.payload.medicationName} marked as ${consumed.payload.status}.`,
          result: fwd.data,
        });
      }

      if (consumed.kind === "redeem_gift_card") {
        const fwd = await forwardInternalApi("/api/gift-cards/redeem", "POST", authHeaders, {
          code: consumed.payload.code,
        });
        if (!fwd.ok) return res.status(fwd.status).json({ message: fwd.data?.message || "Could not redeem gift card." });
        return res.json({
          ok: true,
          kind: "redeem_gift_card",
          message: `Gift card ${consumed.payload.code} redeemed to your wallet!`,
          result: fwd.data,
        });
      }

      if (consumed.kind === "add_medication") {
        const times = Array.isArray(consumed.payload.timesOfDay)
          ? consumed.payload.timesOfDay.map((t: any) => String(t).trim()).filter((t: string) => /^\d{2}:\d{2}$/.test(t))
          : [];
        const ins = await pool.query(
          `INSERT INTO medications (user_id, name, dosage, frequency, times_of_day, instructions, reminder_enabled, is_active)
           VALUES ($1, $2, $3, $4, $5::text[], $6, TRUE, TRUE)
           RETURNING id, name, dosage, frequency`,
          [
            req.user!.id,
            String(consumed.payload.name || "").trim().slice(0, 120),
            consumed.payload.dosage ? String(consumed.payload.dosage).trim().slice(0, 80) : null,
            consumed.payload.frequency ? String(consumed.payload.frequency).trim().slice(0, 80) : null,
            times,
            consumed.payload.instructions ? String(consumed.payload.instructions).trim().slice(0, 300) : null,
          ],
        );
        return res.json({
          ok: true,
          kind: "add_medication",
          message: `${consumed.payload.name} added to your medication tracker.`,
          result: ins.rows[0],
        });
      }

      if (consumed.kind === "save_address") {
        const isDefault = Boolean(consumed.payload.isDefault);
        if (isDefault) {
          await pool.query(`UPDATE saved_addresses SET is_default = FALSE WHERE user_id = $1`, [req.user!.id]);
        }
        const ins = await pool.query(
          `INSERT INTO saved_addresses (user_id, nickname, address_line1, city, postal_code, country, is_default)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING id, nickname, address_line1, city, postal_code, country, is_default`,
          [
            req.user!.id,
            String(consumed.payload.nickname || "Home").trim().slice(0, 40),
            String(consumed.payload.addressLine1 || "").trim().slice(0, 180),
            String(consumed.payload.city || "").trim().slice(0, 80),
            consumed.payload.postalCode ? String(consumed.payload.postalCode).trim().slice(0, 24) : null,
            consumed.payload.country ? String(consumed.payload.country).trim().slice(0, 60) : null,
            isDefault,
          ],
        );
        return res.json({
          ok: true,
          kind: "save_address",
          message: `Address "${consumed.payload.nickname || "Home"}" saved to your profile.`,
          result: ins.rows[0],
        });
      }

      if (consumed.kind === "leave_waitlist") {
        const upd = await pool.query(
          `UPDATE waitlist_entries SET status = 'cancelled'
            WHERE id = $1 AND patient_id = $2 AND status <> 'cancelled'
            RETURNING id, status`,
          [String(consumed.payload.waitlistId || ""), req.user!.id],
        );
        if (!upd.rows[0]) {
          return res.status(404).json({ message: "Waitlist entry not found or already cancelled." });
        }
        return res.json({
          ok: true,
          kind: "leave_waitlist",
          message: `Removed from ${consumed.payload.providerName || "the provider"}'s waitlist.`,
          result: upd.rows[0],
        });
      }

      // Forward cancel / reschedule to the canonical appointments action endpoint so
      // refund, wallet, Stripe, slot-validation, notification, and audit logic all run identically.
      const bodyPayload =
        consumed.kind === "cancel"
          ? { action: "cancel", reason: consumed.payload.reason }
          : {
              action: "reschedule",
              newDate: consumed.payload.newDate,
              newStartTime: consumed.payload.newStartTime,
              newEndTime: consumed.payload.newEndTime,
              reason: consumed.payload.reason,
            };

      const fwd = await forwardInternalApi(
        `/api/appointments/${encodeURIComponent(String(consumed.payload.appointmentId))}/action`,
        "POST",
        authHeaders,
        bodyPayload,
      );
      if (!fwd.ok) {
        return res.status(fwd.status).json({ message: fwd.data?.message || "Could not complete action." });
      }
      return res.json({
        ok: true,
        kind: consumed.kind,
        message:
          consumed.kind === "cancel"
            ? "Appointment cancelled."
            : `Appointment rescheduled to ${consumed.payload.newDate} ${consumed.payload.newStartTime}.`,
        result: fwd.data,
      });
    } catch (err: any) {
      console.error("[ai/actions/confirm]", err?.message || err);
      return res.status(500).json({ message: "Failed to execute confirmed action." });
    }
  });

  // Free public quick-reply endpoint for logged-out visitors (general platform info only)
  app.post("/api/ai/quick-reply", (req, res) => {
    const clientKey = `guest:${req.ip || "unknown"}`;
    if (isRateLimited(clientKey)) {
      return res.status(429).json({ error: "Too many messages. Please wait a moment." });
    }
    const rawContent = req.body?.content;
    const lang = typeof req.body?.lang === "string" ? req.body.lang : undefined;
    if (typeof rawContent !== "string" || !rawContent.trim() || rawContent.length > MAX_MESSAGE_CHARS) {
      return res.status(400).json({ error: "Invalid message content" });
    }
    const reply = answerWithFreeAssistant(rawContent.trim(), lang, false);
    res.json({ content: reply.content, escalate: reply.escalate });
  });

  // Get only the authenticated user's conversations
  app.get("/api/conversations", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const conversations = await chatStorage.getConversationsByUser(req.user!.id);
      res.json(conversations);
    } catch (error) {
      console.error("Error fetching conversations:", error);
      res.status(500).json({ error: "Failed to fetch conversations" });
    }
  });

  // Get single conversation with messages (owner only)
  app.get("/api/conversations/:id", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const id = parsePositiveId(req.params.id);
      if (!id) {
        return res.status(400).json({ error: "Invalid conversation ID" });
      }
      const conversation = await chatStorage.getConversation(id);
      if (!conversation || conversation.userId !== req.user!.id) {
        return res.status(404).json({ error: "Conversation not found" });
      }
      const messages = await chatStorage.getMessagesByConversation(id);
      res.json({ ...conversation, messages });
    } catch (error) {
      console.error("Error fetching conversation:", error);
      res.status(500).json({ error: "Failed to fetch conversation" });
    }
  });

  // Create new conversation bound strictly to the authenticated user
  app.post("/api/conversations", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const rawTitle = typeof req.body?.title === "string" ? req.body.title.trim() : "";
      const title = (rawTitle || "New Chat").slice(0, 120);
      const conversation = await chatStorage.createConversation(title, req.user!.id);
      res.status(201).json(conversation);
    } catch (error) {
      console.error("Error creating conversation:", error);
      res.status(500).json({ error: "Failed to create conversation" });
    }
  });

  // Rename conversation (owner only)
  app.patch("/api/conversations/:id", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const id = parsePositiveId(req.params.id);
      const rawTitle = typeof req.body?.title === "string" ? req.body.title.trim() : "";
      if (!id || !rawTitle) {
        return res.status(400).json({ error: "Valid ID and title are required" });
      }
      const title = rawTitle.slice(0, 120);
      const result = await pool.query(
        `UPDATE conversations SET title = $1 WHERE id = $2 AND user_id = $3 RETURNING id, title, created_at`,
        [title, id, req.user!.id],
      );
      if (!result.rows[0]) {
        return res.status(404).json({ error: "Conversation not found" });
      }
      return res.json(result.rows[0]);
    } catch (error) {
      console.error("Error renaming conversation:", error);
      return res.status(500).json({ error: "Failed to rename conversation" });
    }
  });

  // Delete conversation (owner only)
  app.delete("/api/conversations/:id", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const id = parsePositiveId(req.params.id);
      if (!id) {
        return res.status(400).json({ error: "Invalid conversation ID" });
      }
      const removed = await chatStorage.deleteConversation(id, req.user!.id);
      if (!removed) {
        return res.status(404).json({ error: "Conversation not found" });
      }
      res.status(204).send();
    } catch (error) {
      console.error("Error deleting conversation:", error);
      res.status(500).json({ error: "Failed to delete conversation" });
    }
  });

  // Send message and get reply (strictly platform-only + safe user-scoped live lookups)
  app.post("/api/conversations/:id/messages", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const userId = req.user!.id;
      if (isRateLimited(`user:${userId}`)) {
        return res.status(429).json({ error: "Too many messages. Please wait a moment." });
      }

      const conversationId = parsePositiveId(req.params.id);
      if (!conversationId) {
        return res.status(400).json({ error: "Invalid conversation ID" });
      }

      const rawContent = req.body?.content;
      const lang = typeof req.body?.lang === "string" ? req.body.lang : undefined;
      if (typeof rawContent !== "string" || !rawContent.trim()) {
        return res.status(400).json({ error: "Message content is required" });
      }
      const content = rawContent.trim();
      if (content.length > MAX_MESSAGE_CHARS) {
        return res.status(400).json({ error: "Message is too long" });
      }

      const conversation = await chatStorage.getConversation(conversationId);
      if (!conversation || conversation.userId !== userId) {
        return res.status(404).json({ error: "Conversation not found" });
      }

      await chatStorage.createMessage(conversationId, "user", content);

      const rawReqCurrency = typeof req.body?.currency === "string" ? req.body.currency.trim().toUpperCase() : "";
      const safeReqCurrency = rawReqCurrency && rawReqCurrency in CURRENCY_CONFIGS ? rawReqCurrency : undefined;
      const profile = await storage.getUser(userId).catch(() => undefined);
      const userCountry = req.user!.countryCode || profile?.countryCode || undefined;
      const preferredCurrency =
        safeReqCurrency ||
        (profile?.preferredCurrency ? profile.preferredCurrency.toUpperCase() : undefined) ||
        countryToCurrency(userCountry);

      const userCtx: AssistantUserContext = {
        id: userId,
        role: String(req.user!.role || "patient"),
        countryCode: userCountry,
        preferredCurrency,
      };

      // 0. Multi-provider Autonomous Tool-Calling Agent (Groq / OpenRouter / Mistral / Custom -> Gemini, with live SSE trace)
      const agentCandidates = resolveAgentCandidates();
      if (agentCandidates.length > 0) {
        const allMsgs = await chatStorage.getMessagesByConversation(conversationId);
        const history = allMsgs.slice(-12).map((m) => ({
          role: m.role as "user" | "assistant",
          content: m.content,
        }));
        const authHeaders = {
          authorization: typeof req.headers.authorization === "string" ? req.headers.authorization : undefined,
          cookie: typeof req.headers.cookie === "string" ? req.headers.cookie : undefined,
        };

        res.setHeader("Content-Type", "text/event-stream");
        res.setHeader("Cache-Control", "no-cache");
        res.setHeader("Connection", "keep-alive");
        res.setHeader("X-Accel-Buffering", "no");
        res.flushHeaders?.();

        let clientClosed = false;
        req.on("close", () => {
          clientClosed = true;
        });
        const emitSse = (payload: Record<string, any>) => {
          if (clientClosed || res.writableEnded) return;
          res.write(`data: ${JSON.stringify(payload)}\n\n`);
        };

        const streamedCards: AgentActionCard[] = [];
        const onEvent = (evt: any) => {
          if (evt?.type === "card" && evt.card) {
            streamedCards.push(evt.card);
            emitSse({ actions: [...streamedCards] });
          }
          // Intentionally do not emit internal tool traces, step counts, or timings to clients.
        };

        let lastErrInfo: ReturnType<typeof parseAgentError> | null = null;
        let lastProviderLabel = "AI";
        for (const candidate of agentCandidates) {
          if (clientClosed) break;
          const providerLabel = candidate.kind === "gemini" ? "Gemini" : candidate.cfg.label;
          lastProviderLabel = providerLabel;
          try {
            const agentReply =
              candidate.kind === "gemini"
                ? await runGeminiAgentTurn({
                    user: userCtx,
                    history,
                    userMessage: content,
                    lang,
                    authHeaders,
                    onEvent,
                  })
                : await runCompatAgentTurn(candidate.cfg, {
                    user: userCtx,
                    history,
                    userMessage: content,
                    lang,
                    authHeaders,
                    onEvent,
                  });
            await chatStorage.createMessage(conversationId, "assistant", agentReply.text, agentReply.cards);
            emitSse({ content: agentReply.text });
            if (agentReply.cards.length > 0) {
              emitSse({ actions: agentReply.cards });
            }
            if (agentReply.followUps && agentReply.followUps.length > 0) {
              emitSse({ followUps: agentReply.followUps });
            }
            emitSse({ done: true, escalate: agentReply.escalate });
            if (!res.writableEnded) res.end();
            return;
          } catch (agentErr: any) {
            const info = parseAgentError(agentErr);
            lastErrInfo = info;
            console.error(`[ai-agent:${providerLabel}] error:`, info.status || "", info.errorCode || "", info.msg);
            if (!info.isRetryableOnAnotherProvider && !info.isKeyError) {
              break;
            }
          }
        }

        if (clientClosed || res.writableEnded) return;

        // If every configured external agent failed due to quota/rate-limit, still fulfill live DB lookups
        // and general platform questions via the built-in zero-cost assistant instead of leaving users stuck.
        if (lastErrInfo?.isQuotaError) {
          const liveFallback = await resolveScopedLiveLookup(userCtx, content, lang);
          if (liveFallback) {
            await chatStorage.createMessage(conversationId, "assistant", liveFallback.content);
            emitSse({ content: liveFallback.content });
            emitSse({ done: true, escalate: liveFallback.escalate });
            res.end();
            return;
          }
          const freeFallback = answerWithFreeAssistant(content, lang, true);
          if (freeFallback.intent === "general" && freeFallback.content) {
            await chatStorage.createMessage(conversationId, "assistant", freeFallback.content);
            emitSse({ content: freeFallback.content });
            emitSse({ done: true, escalate: freeFallback.escalate });
            res.end();
            return;
          }
        }

        const clientMessage =
          lang?.startsWith("fa")
            ? "متأسفانه در حال حاضر نتوانستم این درخواست را تکمیل کنم. لطفاً لحظه‌ای دیگر دوباره تلاش کنید یا با تیم پشتیبانی ما در ارتباط باشید."
            : lang?.startsWith("hu")
              ? "Elnézést, jelenleg nem sikerült ezt a kérést teljesítenem. Kérlek, próbáld meg újra egy pillanat múlva, vagy fordulj ügyfélszolgálatunkhoz."
              : "I'm sorry, I wasn't able to complete that just now. Please try again in a moment, or I'd be happy to connect you with our support team.";
        emitSse({ error: clientMessage });
        res.end();
        return;
      }

      // 1. Live, read-only, strictly scoped DB lookups (appointments, wallet, providers, prices)
      const liveReply = await resolveScopedLiveLookup(userCtx, content, lang);
      if (liveReply) {
        await chatStorage.createMessage(conversationId, "assistant", liveReply.content);
        streamSingleReply(res, liveReply.content, liveReply.escalate);
        return;
      }

      // 2. Zero-billing mode or temporarily backed off after connection failure
      const freeReply = answerWithFreeAssistant(content, lang, true);
      if (!isOpenAIReady()) {
        await chatStorage.createMessage(conversationId, "assistant", freeReply.content);
        streamSingleReply(res, freeReply.content, freeReply.escalate);
        return;
      }

      // 3. Even when OpenAI is configured, enforce platform-only/safety guards immediately
      const lower = content.toLowerCase();
      const hitImmediateGuard =
        freeReply.escalate &&
        /human|agent|real person|support|complaint|refund my|report a|report bug|ügyfélszolgálat|panasz|پشتیبانی|اپراتور|شکایت/i.test(lower);
      if (hitImmediateGuard) {
        await chatStorage.createMessage(conversationId, "assistant", freeReply.content);
        streamSingleReply(res, freeReply.content, true);
        return;
      }

      const allMessages = await chatStorage.getMessagesByConversation(conversationId);
      const recentMessages = allMessages.slice(-MAX_HISTORY_MESSAGES);

      const systemPrompt = [
        "You are the GoldenLife Assistant for the GoldenLife healthcare marketplace.",
        "",
        "You ONLY answer general questions about the GoldenLife platform. Topics you CAN help with:",
        "• Booking, rescheduling, or cancelling appointments",
        "• Finding providers in a city or specialty",
        "• Visit types (clinic, video call, home visit), general pricing, payments, wallet, and invoices",
        "• Account, password, language, notifications, and privacy settings",
        "• Becoming a provider on GoldenLife",
        "",
        "STRICT RULES:",
        "1. NEVER answer off-topic or non-platform questions (weather, coding, recipes, sports, trivia, news, etc.). Politely state you only answer GoldenLife platform questions.",
        "2. NEVER give medical diagnoses, prescriptions, dosage advice, or emergency medical guidance — for emergencies tell the user to call local emergency services (112/115).",
        "3. NEVER invent or guess specific account data, appointments, prices, or refunds.",
        "4. If the user asks for a human/agent, asks about a SPECIFIC account issue, or you are not confident, respond with EXACTLY one line:",
        "   [REDIRECT_SUPPORT] <one short friendly sentence telling them you'll connect them with GoldenLife Support>",
        `5. The user's preferred currency is ${preferredCurrency}. Never assume USD ($) when referring to amounts.`,
        "6. Keep replies to 1–4 short sentences in the user's language (English, Hungarian, or Persian).",
      ].join("\n");

      const chatMessages: OpenAI.Chat.ChatCompletionMessageParam[] = [
        { role: "system", content: systemPrompt },
        ...recentMessages.map((m) => ({
          role: m.role as "user" | "assistant",
          content: m.content,
        })),
      ];

      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Connection", "keep-alive");

      const stream = await openai!.chat.completions.create({
        model: "gpt-4o-mini",
        messages: chatMessages,
        stream: true,
        max_completion_tokens: 512,
      });

      let fullResponse = "";
      for await (const chunk of stream) {
        const delta = chunk.choices[0]?.delta?.content || "";
        if (delta) {
          fullResponse += delta;
          res.write(`data: ${JSON.stringify({ content: delta })}\n\n`);
        }
      }

      if (fullResponse) {
        await chatStorage.createMessage(conversationId, "assistant", fullResponse);
      }

      res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
      res.end();
    } catch (error) {
      if (isOpenAIConnectionError(error)) {
        openAIBackoffUntil = Date.now() + OPENAI_BACKOFF_MS;
        console.warn("[ai-chat] OpenAI unreachable — switching to free built-in assistant for 10 minutes.");
      } else {
        console.error("[ai-chat] Error sending message:", error instanceof Error ? error.message : String(error));
      }
      if (!res.headersSent) {
        const content = typeof req.body?.content === "string" ? req.body.content.trim() : "";
        const lang = typeof req.body?.lang === "string" ? req.body.lang : undefined;
        const fallback = answerWithFreeAssistant(content, lang, true);
        streamSingleReply(res, fallback.content, fallback.escalate);
      } else {
        res.write(`data: ${JSON.stringify({ error: "Failed to send message" })}\n\n`);
        res.end();
      }
    }
  });
}
