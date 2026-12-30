/**
 * Communication routes — extracted from server/routes.ts (Sprint C5, Phase 1)
 *
 * Covers: chat conversations (rich), messaging, online-status,
 * unread counts, mute/pin, file uploads, video sessions.
 *
 * Sprint P13: Extended with appointment context, conversation locking,
 *             and a REST /api/chat/messages endpoint (fixes broken send in messages.tsx).
 */

import type { Express, Response } from "express";
import express from "express";
import path from "path";
import { z } from "zod";
import { storage } from "../storage";
import { isTerminalStatus } from "../lib/appointmentStatus";
import {
  authenticateToken,
  AuthRequest,
} from "../middleware/auth";
import { isAdminRole, canAccessCountry } from "../middleware/country";
import { authLimiter, publicApiLimiter } from "../middleware/rateLimiter";
import { saveChatUpload } from "../services/uploads";

const CHAT_UPLOADS_DIR = path.resolve(process.cwd(), "uploads", "chat");

function isSafeChatMediaUrl(raw: unknown): boolean {
  if (raw === undefined || raw === null || raw === "") return true;
  if (typeof raw !== "string" || raw.length > 2048) return false;
  if (/^\/uploads\/chat\/[a-zA-Z0-9._-]+$/.test(raw)) return true;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}
import {
  getVideoJoinPayload,
  getOrCreateVideoSession,
  persistVideoSessionStarted,
  persistVideoSessionEnded,
  getGuestShareMeta,
  createOrRotateGuestShare,
  revokeGuestShare,
  findVideoSessionByGuestCode,
  isGuestShareSessionActive,
  verifyGuestPasscodeAndBuildPayload,
} from "../services/video";
import {
  getVideoRoomSnapshot,
  markPatientWaiting,
  markHostStarted,
  markHostEnded,
  verifyVideoRoomToken,
  isShareCodeRevoked,
} from "../video/ws";
import { dispatchNotification } from "../services/notification-dispatcher";
import { canUseDirectPatientProviderChat } from "../services/chat-access";
import { isUserOnline, pushToUser } from "../chat/ws";
import { db, pool } from "../db";
import { realtimeConversations, realtimeMessages, messageEditHistory } from "@shared/schema";
import { eq, asc } from "drizzle-orm";

export function registerCommunicationRoutes(app: Express): void {

  app.get("/api/chat/messages/:conversationId", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const [conversation] = await db.select().from(realtimeConversations)
        .where(eq(realtimeConversations.id, req.params.conversationId));
      if (!conversation) return res.status(404).json({ message: "Conversation not found" });
      if (conversation.participant1Id !== req.user!.id && conversation.participant2Id !== req.user!.id) {
        return res.status(403).json({ message: "Not a participant in this conversation" });
      }
      const otherId = conversation.participant1Id === req.user!.id
        ? conversation.participant2Id
        : conversation.participant1Id;
      if (!await canUseDirectPatientProviderChat(req.user!.id, otherId)) {
        return res.status(403).json({
          message: "Direct chat is available only with an upcoming or ongoing appointment.",
          code: "CHAT_REQUIRES_ACTIVE_APPOINTMENT",
        });
      }
      const msgs = await storage.getRealtimeMessages(req.params.conversationId);
      res.json(msgs);
    } catch (error) {
      res.status(500).json({ message: "Failed to get messages" });
    }
  });

  // ── POST /api/chat/messages — REST send endpoint ──────────────────────────
  // Fixes critical bug: messages.tsx was calling this endpoint but it didn't
  // exist. WS is preferred for real-time; this REST endpoint is a reliable
  // fallback and also broadcasts the saved message to WS subscribers.
  app.post("/api/chat/messages", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const chatMsgSchema = z.object({
        conversationId: z.string().trim().min(1, "conversationId required").max(128),
        content: z.string().max(5000).optional(),
        attachmentUrl: z.string().trim().max(2048).nullable().optional(),
        attachmentType: z.string().trim().max(64).nullable().optional(),
        attachmentName: z.string().trim().max(255).nullable().optional(),
        voiceNoteUrl: z.string().trim().max(2048).nullable().optional(),
        voiceDurationSec: z.coerce.number().int().min(0).max(3600).nullable().optional(),
      });
      const parsed = chatMsgSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ message: parsed.error.errors[0]?.message || "Invalid message payload" });
      }
      const { conversationId, content, attachmentUrl, attachmentType, attachmentName, voiceNoteUrl, voiceDurationSec } = parsed.data;
      const trimmedContent = typeof content === "string" ? content.trim() : "";
      if (!trimmedContent && !attachmentUrl && !voiceNoteUrl) return res.status(400).json({ message: "content or attachment required" });

      // Verify user is a participant — direct query (avoids loading all conversations)
      const [conv] = await db.select().from(realtimeConversations).where(eq(realtimeConversations.id, conversationId));
      if (!conv) return res.status(404).json({ message: "Conversation not found" });
      if (conv.participant1Id !== req.user!.id && conv.participant2Id !== req.user!.id) {
        return res.status(403).json({ message: "Not a participant in this conversation" });
      }
      const chatOtherId = conv.participant1Id === req.user!.id ? conv.participant2Id : conv.participant1Id;
      if (!await canUseDirectPatientProviderChat(req.user!.id, chatOtherId)) {
        return res.status(403).json({
          message: "Direct chat is available only with an upcoming or ongoing appointment.",
          code: "CHAT_REQUIRES_ACTIVE_APPOINTMENT",
        });
      }

      // Check if conversation is locked
      const lockedAt: Date | null = (conv as any).lockedAt ?? null;
      if (lockedAt && lockedAt <= new Date()) {
        return res.status(423).json({ message: "This conversation has ended.", code: "CONVERSATION_LOCKED" });
      }

      if (!isSafeChatMediaUrl(attachmentUrl) || !isSafeChatMediaUrl(voiceNoteUrl)) {
        return res.status(400).json({ message: "Invalid attachment URL" });
      }

      const safeAttachmentName = attachmentName ? attachmentName.replace(/[\r\n\0\/\\]/g, "_") : null;
      const newMessage = await storage.createRealtimeMessage({
        conversationId,
        senderId: req.user!.id,
        content: trimmedContent || (voiceNoteUrl ? "[voice note]" : attachmentUrl ? "[attachment]" : ""),
        attachmentUrl: attachmentUrl || null,
        attachmentType: attachmentType || null,
        attachmentName: safeAttachmentName,
        voiceNoteUrl: voiceNoteUrl || null,
        voiceDurationSec: voiceDurationSec ?? null,
      } as any);

      // Broadcast to both participants via WS
      const otherId = conv.participant1Id === req.user!.id ? conv.participant2Id : conv.participant1Id;
      pushToUser(req.user!.id, { type: "message", data: newMessage });
      pushToUser(otherId, { type: "message", data: newMessage });

      res.json(newMessage);
    } catch (e: any) {
      console.error("POST /api/chat/messages error:", e);
      res.status(500).json({ message: "Failed to send message" });
    }
  });

  // ── PATCH /api/chat/messages/:id — edit a sent message ──────────────────
  app.patch("/api/chat/messages/:id", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const parsed = z.object({
        content: z.string().trim().min(1, "content required").max(5000),
      }).safeParse(req.body || {});
      if (!parsed.success) return res.status(400).json({ message: parsed.error.errors[0]?.message || "content required" });
      const cleanContent = parsed.data.content;

      // Verify message exists and caller is the original sender
      const [msg] = await db.select().from(realtimeMessages).where(eq(realtimeMessages.id, req.params.id));
      if (!msg) return res.status(404).json({ message: "Message not found" });
      if (msg.senderId !== req.user!.id) return res.status(403).json({ message: "You can only edit your own messages" });

      // Check conversation lock
      const [conv] = await db.select().from(realtimeConversations).where(eq(realtimeConversations.id, msg.conversationId));
      if (!conv) return res.status(404).json({ message: "Conversation not found" });
      if ((conv as any).lockedAt && new Date((conv as any).lockedAt) <= new Date()) {
        return res.status(423).json({ message: "This conversation has ended.", code: "CONVERSATION_LOCKED" });
      }

      // Persist audit trail + update message
      const updated = await storage.editRealtimeMessage(req.params.id, cleanContent, req.user!.id);

      // Broadcast edit to both participants via WS
      const editEvt = { type: "message_edited", data: updated };
      pushToUser(conv.participant1Id, editEvt);
      pushToUser(conv.participant2Id, editEvt);

      res.json(updated);
    } catch (e: any) {
      console.error("PATCH /api/chat/messages/:id error:", e);
      res.status(500).json({ message: "Failed to edit message" });
    }
  });

  // ── GET /api/chat/messages/:id/history — edit history for a message ───────
  app.get("/api/chat/messages/:id/history", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const [msg] = await db.select().from(realtimeMessages).where(eq(realtimeMessages.id, req.params.id));
      if (!msg) return res.status(404).json({ message: "Message not found" });

      // Only participants (or admins) can view edit history
      const [conv] = await db.select().from(realtimeConversations).where(eq(realtimeConversations.id, msg.conversationId));
      if (!conv || (conv.participant1Id !== req.user!.id && conv.participant2Id !== req.user!.id && !isAdminRole(req.user!.role))) {
        return res.status(403).json({ message: "Not a participant" });
      }

      const history = await storage.getMessageEditHistory(req.params.id);
      res.json(history);
    } catch (e: any) {
      res.status(500).json({ message: "Failed to get edit history" });
    }
  });

  app.post("/api/chat/conversations", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const parsed = z.object({
        participantId: z.string().trim().min(1).max(128),
      }).safeParse(req.body || {});
      if (!parsed.success) return res.status(400).json({ message: "participantId required" });
      const { participantId } = parsed.data;
      if (!await canUseDirectPatientProviderChat(req.user!.id, participantId)) {
        return res.status(403).json({
          message: "You need an upcoming or ongoing appointment with this provider to start a chat.",
          code: "CHAT_REQUIRES_ACTIVE_APPOINTMENT",
        });
      }
      const conv = await storage.getOrCreateConversation(req.user!.id, participantId);
      res.json(conv);
    } catch (error) {
      res.status(500).json({ message: "Failed to create conversation" });
    }
  });

  // ── Start a conversation (patient↔provider, *↔admin) ─────────────────────
  app.post("/api/chat/start", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const parsed = z.object({
        participantId: z.string().trim().min(1).max(128),
        appointmentId: z.string().trim().min(1).max(128).optional(),
      }).safeParse(req.body || {});
      if (!parsed.success) return res.status(400).json({ message: "participantId required" });
      const { participantId, appointmentId } = parsed.data;
      if (participantId === req.user!.id) return res.status(400).json({ message: "Cannot chat with yourself" });
      if (!await canUseDirectPatientProviderChat(req.user!.id, participantId)) {
        return res.status(403).json({
          message: "You need an upcoming or ongoing appointment with this provider to start a chat.",
          code: "CHAT_REQUIRES_ACTIVE_APPOINTMENT",
        });
      }
      const conv = await storage.getOrCreateRealtimeConversation(
        req.user!.id,
        participantId,
        appointmentId ? { appointmentId, contextType: "appointment" } : undefined,
      );
      res.json(conv);
    } catch (e) {
      console.error("chat/start error:", e);
      res.status(500).json({ message: "Failed to start conversation" });
    }
  });

  // ── GET conversation for a specific appointment ───────────────────────────
  // Gets or creates the linked conversation between the appointment's patient
  // and provider. Verifies caller is a participant first.
  app.get("/api/chat/conversation-for-appointment/:id", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const appt = await storage.getAppointment(req.params.id);
      if (!appt) return res.status(404).json({ message: "Appointment not found" });

      let providerUserId: string | null = null;
      const provWithUser = await storage.getProviderWithUser(appt.providerId);
      providerUserId = provWithUser?.userId ?? null;

      const isParticipant =
        appt.patientId === req.user!.id ||
        providerUserId === req.user!.id ||
        isAdminRole(req.user!.role);
      if (!isParticipant) return res.status(403).json({ message: "Not a participant in this appointment" });
      if (!providerUserId) return res.status(400).json({ message: "Provider user not found" });
      if (providerUserId === appt.patientId) return res.status(400).json({ message: "Invalid participants" });
      if (!await canUseDirectPatientProviderChat(appt.patientId, providerUserId)) {
        return res.status(403).json({
          message: "Direct chat is available only with an upcoming or ongoing appointment.",
          code: "CHAT_REQUIRES_ACTIVE_APPOINTMENT",
        });
      }

      const conv = await storage.getOrCreateRealtimeConversation(
        appt.patientId,
        providerUserId,
        { appointmentId: appt.id, contextType: "appointment" },
      );
      res.json(conv);
    } catch (e) {
      console.error("conversation-for-appointment error:", e);
      res.status(500).json({ message: "Failed to get/create conversation" });
    }
  });

  // ── Conversations enriched with participant + appointment context ──────────
  app.get("/api/chat/conversations-rich", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const me = req.user!.id;
      const convs = await storage.getRealtimeConversations(me);
      const counts = await storage.getUnreadChatCounts(me);
      const eligibleConvs = (await Promise.all(
        convs.map(async (conversation) => {
          const otherId = conversation.participant1Id === me
            ? conversation.participant2Id
            : conversation.participant1Id;
          return await canUseDirectPatientProviderChat(me, otherId) ? conversation : null;
        }),
      )).filter((conversation): conversation is typeof convs[number] => !!conversation);
      const otherIds = Array.from(new Set(eligibleConvs.map(c => c.participant1Id === me ? c.participant2Id : c.participant1Id)));
      const others = await Promise.all(otherIds.map(id => storage.getUser(id)));
      const map = new Map(others.filter(Boolean).map(u => [u!.id, u!]));

      // Batch-fetch appointment context for linked conversations
      const apptIds = eligibleConvs
        .filter(c => !!(c as any).appointmentId)
        .map(c => (c as any).appointmentId as string);
      const apptMap = new Map<string, any>();
      if (apptIds.length > 0) {
        const appts = await Promise.all(apptIds.map(id => storage.getAppointment(id)));
        await Promise.all(appts.map(async (appt) => {
          if (!appt) return;
          let serviceName: string | null = null;
          if (appt.serviceId) {
            try {
              const svcRow = await pool.query(
                `SELECT name FROM services WHERE id = $1 LIMIT 1`,
                [appt.serviceId],
              );
              serviceName = svcRow.rows[0]?.name ?? null;
            } catch {}
          }
          apptMap.set(appt.id, {
            id: appt.id,
            date: appt.date,
            startTime: appt.startTime,
            endTime: (appt as any).endTime ?? null,
            status: appt.status,
            visitType: appt.visitType,
            serviceName,
          });
        }));
      }

      const out = eligibleConvs.map(c => {
        const otherId = c.participant1Id === me ? c.participant2Id : c.participant1Id;
        const u = map.get(otherId);
        const apptId = (c as any).appointmentId as string | null;
        return {
          ...c,
          other: u ? {
            id: u.id,
            name: `${u.firstName ?? ""} ${u.lastName ?? ""}`.trim() || u.email,
            role: u.role,
            avatar: (u as any).avatarUrl ?? null,
          } : { id: otherId, name: "Unknown", role: "user", avatar: null },
          unread: counts[c.id] ?? 0,
          pinned: (c.pinnedBy ?? []).includes(me),
          muted: (c.mutedBy ?? []).includes(me),
          appointment: apptId ? (apptMap.get(apptId) ?? null) : null,
        };
      });
      out.sort((a, b) => Number(b.pinned) - Number(a.pinned)
        || new Date(b.lastMessageAt ?? 0).getTime() - new Date(a.lastMessageAt ?? 0).getTime());
      res.json(out);
    } catch (e) {
      console.error("conversations-rich error:", e);
      res.status(500).json([]);
    }
  });

  // ── Presence — which of the listed user ids have a live socket ────────────
  app.get("/api/chat/online-status", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const idsParam = (req.query.ids as string) || "";
      const ids = idsParam.split(",").map(s => s.trim()).filter(Boolean).slice(0, 100);
      const out: Record<string, boolean> = {};
      for (const id of ids) out[id] = isUserOnline(id);
      res.json(out);
    } catch {
      res.json({});
    }
  });

  // ── Unread counts (per-conversation badges + total dot) ───────────────────
  app.get("/api/chat/unread-counts", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const counts = await storage.getUnreadChatCounts(req.user!.id);
      const conversations = await storage.getRealtimeConversations(req.user!.id);
      const eligibleIds = new Set<string>();
      await Promise.all(conversations.map(async (conversation) => {
        const otherId = conversation.participant1Id === req.user!.id
          ? conversation.participant2Id
          : conversation.participant1Id;
        if (await canUseDirectPatientProviderChat(req.user!.id, otherId)) {
          eligibleIds.add(conversation.id);
        }
      }));
      const eligibleCounts = Object.fromEntries(
        Object.entries(counts).filter(([conversationId]) => eligibleIds.has(conversationId)),
      );
      const total = Object.values(eligibleCounts).reduce((a, b) => a + b, 0);
      res.json({ counts: eligibleCounts, total });
    } catch (e) {
      res.status(500).json({ counts: {}, total: 0 });
    }
  });

  // ── Mute / pin a conversation ─────────────────────────────────────────────
  app.post("/api/chat/conversations/:id/mute", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      await storage.toggleConversationFlag(req.params.id, req.user!.id, "mute", !!req.body?.muted);
      res.json({ ok: true });
    } catch { res.status(500).json({ message: "Failed" }); }
  });

  app.post("/api/chat/conversations/:id/pin", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      await storage.toggleConversationFlag(req.params.id, req.user!.id, "pin", !!req.body?.pinned);
      res.json({ ok: true });
    } catch { res.status(500).json({ message: "Failed" }); }
  });

  // ── Authenticated, participant-authorized chat attachment download ────────
  app.get("/uploads/chat/:filename", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const filename = String(req.params.filename || "");
      if (!/^[a-zA-Z0-9._-]+$/.test(filename) || filename.includes("..")) {
        return res.status(400).json({ message: "Invalid filename" });
      }
      const resolved = path.resolve(CHAT_UPLOADS_DIR, filename);
      if (!resolved.startsWith(CHAT_UPLOADS_DIR + path.sep)) {
        return res.status(400).json({ message: "Invalid file path" });
      }
      const relativeUrl = `/uploads/chat/${filename}`;
      const { rows } = await pool.query<{
        p1: string; p2: string; p1_country: string | null; p2_country: string | null;
      }>(
        `SELECT c.participant1_id AS p1, c.participant2_id AS p2,
                u1.country_code::text AS p1_country, u2.country_code::text AS p2_country
           FROM realtime_messages m
           JOIN realtime_conversations c ON c.id = m.conversation_id
           LEFT JOIN users u1 ON u1.id = c.participant1_id
           LEFT JOIN users u2 ON u2.id = c.participant2_id
          WHERE m.attachment_url = $1 OR m.voice_note_url = $1
          LIMIT 1`,
        [relativeUrl],
      );
      if (!rows[0]) {
        return res.status(404).json({ message: "Attachment not found" });
      }
      const { p1, p2, p1_country, p2_country } = rows[0];
      const isParticipant = req.user!.id === p1 || req.user!.id === p2;
      const isAuthorizedAdmin =
        isAdminRole(req.user!.role) &&
        (canAccessCountry(req.user!, p1_country as any) || canAccessCountry(req.user!, p2_country as any));
      if (!isParticipant && !isAuthorizedAdmin) {
        return res.status(403).json({ message: "Access denied" });
      }
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cache-Control", "private, no-store, no-cache, must-revalidate, max-age=0");
      return res.sendFile(resolved, (err) => {
        if (err && !res.headersSent) {
          res.status(404).json({ message: "Attachment not found" });
        }
      });
    } catch {
      return res.status(500).json({ message: "Failed to load attachment" });
    }
  });

  // ── File uploads (attachments + voice notes) ──────────────────────────────
  app.post(
    "/api/chat/upload",
    authenticateToken,
    express.raw({ type: "*/*", limit: "12mb" }),
    async (req: AuthRequest, res: Response) => {
      try {
        const buf: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body);
        if (!buf?.length) return res.status(400).json({ message: "Empty upload" });
        const mimetype = (req.headers["content-type"] as string) || "application/octet-stream";
        const filename = decodeURIComponent((req.headers["x-filename"] as string) || "upload");
        const saved = await saveChatUpload(buf, filename, mimetype.split(";")[0].trim());
        res.json(saved);
      } catch (e: any) {
        res.status(400).json({ message: e?.message || "Upload failed" });
      }
    },
  );

  async function resolveVideoParticipant(req: AuthRequest, rawAppointmentId: string) {
    const appointmentId = String(rawAppointmentId ?? "").trim();
    if (!appointmentId) return { error: { status: 400, message: "appointmentId is required" } };
    const appt = await storage.getAppointment(appointmentId);
    if (!appt) return { error: { status: 404, message: "Appointment not found" } };
    const provUser = await storage.getProviderWithUser(appt.providerId);
    const isProvider = Boolean(provUser && provUser.userId === req.user!.id);
    const isAdmin = isAdminRole(req.user!.role);
    const isPatient = appt.patientId === req.user!.id;
    if (!isPatient && !isProvider && !isAdmin) {
      return { error: { status: 403, message: "Not allowed" } };
    }
    if (appt.visitType !== "online") {
      return { error: { status: 400, message: "Video room only available for online visits" } };
    }
    if (isTerminalStatus(appt.status)) {
      return { error: { status: 409, message: `Video session unavailable — appointment is ${appt.status}.` } };
    }
    const [caller, patientUser] = await Promise.all([
      storage.getUser(req.user!.id).catch(() => undefined),
      storage.getUser(appt.patientId).catch(() => undefined),
    ]);
    const isHost = isProvider || isAdmin;
    const callerName = [caller?.firstName, caller?.lastName].filter(Boolean).join(" ").trim() || undefined;
    const providerDisplay = [provUser?.user?.firstName, provUser?.user?.lastName].filter(Boolean).join(" ").trim() || undefined;
    const patientDisplay = [patientUser?.firstName, patientUser?.lastName].filter(Boolean).join(" ").trim() || undefined;
    return {
      appt,
      provUser,
      isHost,
      isProvider,
      isPatient,
      displayName: callerName,
      peerName: isHost ? patientDisplay : providerDisplay,
      providerDisplay,
      patientDisplay,
    };
  }

  // ── GET /api/video/token — query-param alias for video room access ─────────
  app.get("/api/video/token", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const ctx = await resolveVideoParticipant(req, String(req.query.appointmentId ?? ""));
      if ("error" in ctx && ctx.error) {
        return res.status(ctx.error.status).json({ message: ctx.error.message });
      }
      const payload = await getVideoJoinPayload({
        appointmentId: ctx.appt!.id,
        userId: req.user!.id,
        isHost: Boolean(ctx.isHost),
        displayName: ctx.displayName,
        peerName: ctx.peerName,
      });
      res.json(payload);
    } catch {
      res.status(500).json({ message: "Failed to generate video token" });
    }
  });

  // ── GET /api/video/room/:appointmentId — room state + signed WS token ─────
  app.get("/api/video/room/:appointmentId", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const ctx = await resolveVideoParticipant(req, req.params.appointmentId);
      if ("error" in ctx && ctx.error) {
        return res.status(ctx.error.status).json({ message: ctx.error.message });
      }
      const payload = await getVideoJoinPayload({
        appointmentId: ctx.appt!.id,
        userId: req.user!.id,
        isHost: Boolean(ctx.isHost),
        displayName: ctx.displayName,
        peerName: ctx.peerName,
      });
      res.json(payload);
    } catch (e: any) {
      console.error("video room error", e);
      res.status(500).json({ message: "Failed to create video session" });
    }
  });

  // ── GET /api/video/status/:appointmentId — lightweight fallback polling ───
  app.get("/api/video/status/:appointmentId", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const ctx = await resolveVideoParticipant(req, req.params.appointmentId);
      if ("error" in ctx && ctx.error) {
        return res.status(ctx.error.status).json({ message: ctx.error.message });
      }
      const session = await getOrCreateVideoSession(ctx.appt!.id);
      const state = getVideoRoomSnapshot(ctx.appt!.id, {
        startedAt: session.startedAt ?? null,
        endedAt: session.endedAt ?? null,
      });
      res.json({ state, isHost: ctx.isHost, provider: session.provider });
    } catch {
      res.status(500).json({ message: "Failed to fetch video status" });
    }
  });

  // ── POST /api/video/waiting/:appointmentId — member enters waiting room ───
  app.post("/api/video/waiting/:appointmentId", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const ctx = await resolveVideoParticipant(req, req.params.appointmentId);
      if ("error" in ctx && ctx.error) {
        return res.status(ctx.error.status).json({ message: ctx.error.message });
      }
      const { state, shouldNotify } = markPatientWaiting(ctx.appt!.id);
      if (shouldNotify && ctx.provUser?.userId && !ctx.isHost) {
        const memberLabel = ctx.patientDisplay || "Your client";
        const link = `/appointments/${ctx.appt!.id}#video`;
        dispatchNotification({
          userId: ctx.provUser.userId,
          eventKey: "video.patient_waiting",
          title: `${memberLabel} is waiting for your video call`,
          body: `${memberLabel} has joined the waiting room and is ready to start the video consultation.`,
          push: { url: link, tag: `video-waiting-${ctx.appt!.id}` },
          data: { link, appointmentId: ctx.appt!.id, type: "video_patient_waiting" },
          email: {
            subject: `${memberLabel} is waiting for your video consultation`,
            heading: "Member waiting in video room",
            intro: `${memberLabel} is in the waiting room and ready for their online consultation.`,
            cta: { label: "Start video consultation", url: `${process.env.APP_URL || ""}${link}` },
          },
          urgent: true,
        }).catch((err) => console.warn("[video] waiting notification failed:", err?.message || err));
      }
      res.json({ ok: true, notified: shouldNotify && Boolean(ctx.provUser?.userId) && !ctx.isHost, state });
    } catch (e: any) {
      console.error("video waiting error", e);
      res.status(500).json({ message: "Failed to join waiting room" });
    }
  });

  // ── POST /api/video/start/:appointmentId — host starts the consultation ───
  app.post("/api/video/start/:appointmentId", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const ctx = await resolveVideoParticipant(req, req.params.appointmentId);
      if ("error" in ctx && ctx.error) {
        return res.status(ctx.error.status).json({ message: ctx.error.message });
      }
      if (!ctx.isHost) {
        return res.status(403).json({ message: "Only the provider can start the video consultation" });
      }
      const startedAt = await persistVideoSessionStarted(ctx.appt!.id);
      const { state, shouldNotify } = markHostStarted(ctx.appt!.id, startedAt);
      if (shouldNotify && ctx.appt!.patientId) {
        const providerLabel = ctx.providerDisplay || "Your provider";
        const link = `/appointments/${ctx.appt!.id}#video`;
        dispatchNotification({
          userId: ctx.appt!.patientId,
          eventKey: "video.session_started",
          title: `${providerLabel} started your video consultation`,
          body: `Your video consultation with ${providerLabel} is live now. Tap to join.`,
          push: { url: link, tag: `video-started-${ctx.appt!.id}` },
          data: { link, appointmentId: ctx.appt!.id, type: "video_session_started" },
          email: {
            subject: `${providerLabel} started your video consultation`,
            heading: "Your video consultation is live",
            intro: `${providerLabel} has started your online consultation and is waiting for you to join.`,
            cta: { label: "Join video consultation", url: `${process.env.APP_URL || ""}${link}` },
          },
          urgent: true,
        }).catch((err) => console.warn("[video] started notification failed:", err?.message || err));
      }
      res.json({ ok: true, notified: shouldNotify, state });
    } catch (e: any) {
      console.error("video start error", e);
      res.status(500).json({ message: "Failed to start video consultation" });
    }
  });

  // ── POST /api/video/end/:appointmentId — host ends consultation for all ───
  app.post("/api/video/end/:appointmentId", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const ctx = await resolveVideoParticipant(req, req.params.appointmentId);
      if ("error" in ctx && ctx.error) {
        return res.status(ctx.error.status).json({ message: ctx.error.message });
      }
      if (!ctx.isHost) {
        return res.status(403).json({ message: "Only the provider can end the video consultation" });
      }
      const endedAt = await persistVideoSessionEnded(ctx.appt!.id);
      const state = markHostEnded(ctx.appt!.id, endedAt);
      res.json({ ok: true, state });
    } catch (e: any) {
      console.error("video end error", e);
      res.status(500).json({ message: "Failed to end video consultation" });
    }
  });

  // ── Helper: parse appointment scheduled Date from date + startTime ────────
  function parseAppointmentScheduledDate(appt: { date?: string | null; startTime?: string | null }): Date | null {
    if (!appt.date) return null;
    const t = appt.startTime && /^\d{1,2}:\d{2}/.test(appt.startTime) ? appt.startTime.slice(0, 5) : "12:00";
    const parsed = new Date(`${appt.date}T${t}:00Z`);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  // ── Helper: verify guest Bearer wsToken matches route :code ───────────────
  function verifyGuestBearerToken(req: express.Request, expectedCode: string) {
    const authHeader = String(req.headers.authorization || "");
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    if (!token) return null;
    const claims = verifyVideoRoomToken(token);
    if (!claims || !claims.isGuest || !claims.shareCode) return null;
    if (claims.shareCode !== expectedCode || isShareCodeRevoked(claims.shareCode)) return null;
    return claims;
  }

  // ── GET /api/video/share/:appointmentId — read active share link metadata ──
  app.get("/api/video/share/:appointmentId", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const ctx = await resolveVideoParticipant(req, req.params.appointmentId);
      if ("error" in ctx && ctx.error) {
        return res.status(ctx.error.status).json({ message: ctx.error.message });
      }
      const meta = await getGuestShareMeta(ctx.appt!.id);
      res.json(meta);
    } catch (e: any) {
      console.error("video share get error", e);
      res.status(500).json({ message: "Failed to load guest share link" });
    }
  });

  // ── POST /api/video/share/:appointmentId — create/rotate password link ────
  app.post("/api/video/share/:appointmentId", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const ctx = await resolveVideoParticipant(req, req.params.appointmentId);
      if ("error" in ctx && ctx.error) {
        return res.status(ctx.error.status).json({ message: ctx.error.message });
      }
      const customPassword = typeof req.body?.password === "string" ? req.body.password : undefined;
      const label = typeof req.body?.label === "string" ? req.body.label : undefined;
      const { meta, passcode } = await createOrRotateGuestShare({
        appointmentId: ctx.appt!.id,
        createdByUserId: req.user!.id,
        customPassword,
        label,
        appointmentScheduledAt: parseAppointmentScheduledDate(ctx.appt!),
      });
      res.json({ ...meta, passcode });
    } catch (e: any) {
      const msg = e?.message || "Failed to create guest share link";
      const status = msg.includes("Password must be") ? 400 : 500;
      res.status(status).json({ message: msg });
    }
  });

  // ── DELETE /api/video/share/:appointmentId — revoke active guest link ─────
  app.delete("/api/video/share/:appointmentId", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const ctx = await resolveVideoParticipant(req, req.params.appointmentId);
      if ("error" in ctx && ctx.error) {
        return res.status(ctx.error.status).json({ message: ctx.error.message });
      }
      const meta = await revokeGuestShare(ctx.appt!.id);
      res.json(meta);
    } catch (e: any) {
      console.error("video share revoke error", e);
      res.status(500).json({ message: "Failed to revoke guest share link" });
    }
  });

  // ── GET /api/video/guest/:code — minimal public room preview (no PII) ─────
  app.get("/api/video/guest/:code", publicApiLimiter, async (req, res: Response) => {
    try {
      const session = await findVideoSessionByGuestCode(req.params.code);
      const check = isGuestShareSessionActive(session);
      if (!check.active || !session) {
        return res.status(check.reason === "not_found" ? 404 : 410).json({
          valid: false,
          reason: check.reason || "not_found",
          message:
            check.reason === "revoked"
              ? "This invite link has been revoked."
              : check.reason === "expired"
                ? "This invite link has expired."
                : "Invite link not found.",
        });
      }
      const appt = await storage.getAppointment(session.appointmentId);
      if (!appt || appt.visitType !== "online" || isTerminalStatus(appt.status)) {
        return res.status(410).json({
          valid: false,
          reason: "ended",
          message: "This video consultation is no longer active.",
        });
      }
      const provUser = await storage.getProviderWithUser(appt.providerId);
      const providerName =
        [provUser?.user?.firstName, provUser?.user?.lastName].filter(Boolean).join(" ").trim() ||
        "Healthcare Provider";
      const state = getVideoRoomSnapshot(appt.id, {
        startedAt: session.startedAt ?? null,
        endedAt: session.endedAt ?? null,
      });
      res.json({
        valid: true,
        providerName,
        date: appt.date,
        startTime: appt.startTime,
        endTime: appt.endTime,
        label: session.guestShareLabel ?? null,
        status: state.status,
        hostStarted: state.hostStarted,
        requiresPassword: true,
      });
    } catch (e: any) {
      console.error("video guest preview error", e);
      res.status(500).json({ message: "Failed to verify invite link" });
    }
  });

  // ── POST /api/video/guest/:code/join — verify passcode & issue room token ──
  app.post("/api/video/guest/:code/join", authLimiter, async (req, res: Response) => {
    try {
      const session = await findVideoSessionByGuestCode(req.params.code);
      const check = isGuestShareSessionActive(session);
      if (!check.active || !session) {
        return res.status(check.reason === "not_found" ? 404 : 410).json({
          message:
            check.reason === "revoked"
              ? "This invite link has been revoked."
              : check.reason === "expired"
                ? "This invite link has expired."
                : "Invite link not found.",
        });
      }
      const appt = await storage.getAppointment(session.appointmentId);
      if (!appt || appt.visitType !== "online" || isTerminalStatus(appt.status)) {
        return res.status(410).json({ message: "This video consultation is no longer active." });
      }
      const provUser = await storage.getProviderWithUser(appt.providerId);
      const providerName =
        [provUser?.user?.firstName, provUser?.user?.lastName].filter(Boolean).join(" ").trim() ||
        "Healthcare Provider";

      const guestJoinParsed = z.object({
        password: z.string().max(128).optional().default(""),
        displayName: z.string().trim().max(80).optional().default(""),
      }).safeParse(req.body ?? {});
      if (!guestJoinParsed.success) {
        return res.status(400).json({ message: guestJoinParsed.error.errors[0]?.message || "Invalid guest join payload" });
      }
      const result = await verifyGuestPasscodeAndBuildPayload({
        session,
        password: guestJoinParsed.data.password,
        displayName: guestJoinParsed.data.displayName,
        providerName,
      });
      if (!result.ok) {
        return res.status(result.status).json({ message: result.message });
      }
      res.json(result.payload);
    } catch (e: any) {
      console.error("video guest join error", e);
      res.status(500).json({ message: "Failed to join video consultation" });
    }
  });

  // ── GET /api/video/guest/:code/status — token-protected fallback poll ─────
  app.get("/api/video/guest/:code/status", publicApiLimiter, async (req, res: Response) => {
    try {
      const claims = verifyGuestBearerToken(req, req.params.code);
      if (!claims) {
        return res.status(401).json({ message: "Unauthorized" });
      }
      const session = await findVideoSessionByGuestCode(req.params.code);
      const check = isGuestShareSessionActive(session);
      if (!check.active || !session || session.appointmentId !== claims.appointmentId) {
        return res.status(410).json({ message: "This invite link is no longer active." });
      }
      const state = getVideoRoomSnapshot(session.appointmentId, {
        startedAt: session.startedAt ?? null,
        endedAt: session.endedAt ?? null,
      });
      res.json({ state, isHost: false, provider: session.provider });
    } catch {
      res.status(500).json({ message: "Failed to fetch video status" });
    }
  });

  // ── POST /api/video/guest/:code/waiting — guest enters waiting room ───────
  app.post("/api/video/guest/:code/waiting", publicApiLimiter, async (req, res: Response) => {
    try {
      const claims = verifyGuestBearerToken(req, req.params.code);
      if (!claims) {
        return res.status(401).json({ message: "Unauthorized" });
      }
      const session = await findVideoSessionByGuestCode(req.params.code);
      const check = isGuestShareSessionActive(session);
      if (!check.active || !session || session.appointmentId !== claims.appointmentId) {
        return res.status(410).json({ message: "This invite link is no longer active." });
      }
      const appt = await storage.getAppointment(session.appointmentId);
      if (!appt || appt.visitType !== "online" || isTerminalStatus(appt.status)) {
        return res.status(410).json({ message: "This video consultation is no longer active." });
      }
      const guestLabel = (claims.displayName || "Guest").trim().slice(0, 60);
      const { state, shouldNotify } = markPatientWaiting(appt.id, guestLabel);
      const provUser = await storage.getProviderWithUser(appt.providerId);
      if (shouldNotify && provUser?.userId) {
        const link = `/appointments/${appt.id}#video`;
        dispatchNotification({
          userId: provUser.userId,
          eventKey: "video.patient_waiting",
          title: `${guestLabel} (guest) is waiting for your video call`,
          body: `${guestLabel} joined via shared link and is ready in the waiting room.`,
          push: { url: link, tag: `video-waiting-${appt.id}` },
          data: { link, appointmentId: appt.id, type: "video_patient_waiting" },
          email: {
            subject: `${guestLabel} is waiting for your video consultation`,
            heading: "Guest waiting in video room",
            intro: `${guestLabel} joined using a shared invite link and is waiting to start the online consultation.`,
            cta: { label: "Start video consultation", url: `${process.env.APP_URL || ""}${link}` },
          },
          urgent: true,
        }).catch((err) => console.warn("[video] guest waiting notification failed:", err?.message || err));
      }
      res.json({ ok: true, notified: shouldNotify && Boolean(provUser?.userId), state });
    } catch (e: any) {
      console.error("video guest waiting error", e);
      res.status(500).json({ message: "Failed to join waiting room" });
    }
  });
}
