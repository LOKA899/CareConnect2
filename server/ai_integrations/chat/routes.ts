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

function streamSingleReply(res: Response, content: string, escalate: boolean): void {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.write(`data: ${JSON.stringify({ content })}\n\n`);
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
  // Public status endpoint so the widget knows whether full LLM or free assistant is active
  app.get("/api/ai/status", (_req, res) => {
    res.json({
      available: true,
      mode: isOpenAIReady() ? "ai" : "assistant",
    });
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
