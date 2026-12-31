/**
 * Support & Bug-report routes
 * Routes: 16 | Owner: support | Auth: mixed | Country isolation: admin endpoints
 * Financial impact: no
 *
 * POST  /api/support/tickets
 * GET   /api/support/tickets
 * GET   /api/support/tickets/:id
 * POST  /api/support/tickets/:id/messages
 * POST  /api/support/contact
 * POST  /api/support/classify
 * POST  /api/admin/support/auto-categorize
 * POST  /api/bug-reports
 * GET   /api/bug-reports/my
 * GET   /api/bug-reports/:id
 * POST  /api/bug-reports/:id/comments
 * PATCH /api/bug-reports/:id/status
 * PATCH /api/bug-reports/:id/assign
 * PATCH /api/bug-reports/:id/priority
 * GET   /api/admin/bug-reports
 * GET   /api/admin/bug-reports/:id
 */

import type { Express, Request, Response } from "express";
import fs from "fs/promises";
import path from "path";
import crypto from "crypto";
import multer from "multer";
import { z } from "zod";
import { storage } from "../storage";
import { pool } from "../db";
import { insertSupportTicketSchema } from "@shared/schema";
import { isAdminRole, isGlobalAdmin, canAccessCountry, listingCountryFilter } from "../middleware/country";
import { classifyTicket, recommendFaqs, autoCategorizePendingTickets } from "../services/ticketAutomation";
import { uploadDocumentFile, isCloudinaryConfigured } from "../services/cloudinary";
import { dispatchNotification, notify } from "../services/notification-dispatcher";
import { requireAdmin, requireGlobalAdmin, authenticateToken, optionalAuth, type AuthRequest } from "../middleware/auth";
import { fireAdminNotification } from "./shared/helpers";
import { publicApiLimiter } from "../middleware/rateLimiter";

const BUG_UPLOAD_ROOT = path.resolve(process.cwd(), "uploads", "bug-reports");
const BUG_MIME_TO_EXT: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/webp": ".webp",
  "application/pdf": ".pdf",
};
const BUG_CATEGORIES = [
  "bug",
  "feature_request",
  "payment_issue",
  "booking_issue",
  "account_issue",
  "service_issue",
  "ui_issue",
  "performance_issue",
  "other",
] as const;

// Helper to read canonical fields regardless of snake_case/camelCase shape
function getReportOwnerId(report: any): string | null {
  return report?.reported_by_user_id ?? report?.reportedByUserId ?? null;
}
function getReportCountry(report: any): any {
  return report?.country_code ?? report?.countryCode ?? null;
}
function getReportAssigneeId(report: any): string | null {
  return report?.assigned_to ?? report?.assignedTo ?? null;
}

async function saveBugScreenshotLocal(buffer: Buffer, mimetype: string): Promise<{ url: string; publicId: string }> {
  const normalizedMime = String(mimetype || "").split(";")[0].trim().toLowerCase();
  const ext = BUG_MIME_TO_EXT[normalizedMime];
  if (!ext) throw new Error("Unsupported screenshot file type");
  await fs.mkdir(BUG_UPLOAD_ROOT, { recursive: true });
  const filename = `${Date.now()}-${crypto.randomBytes(12).toString("hex")}${ext}`;
  const fullPath = path.resolve(BUG_UPLOAD_ROOT, filename);
  if (!fullPath.startsWith(BUG_UPLOAD_ROOT + path.sep)) {
    throw new Error("Invalid screenshot path");
  }
  await fs.writeFile(fullPath, buffer);
  return { url: `local:${filename}`, publicId: `local:${filename}` };
}

async function findBugAdmins(countryCode: string | null | undefined, excludeUserId?: string): Promise<Array<{ id: string }>> {
  const params: any[] = [countryCode ?? "HU"];
  let sql = `
    SELECT id FROM users
    WHERE is_suspended = false
      AND (role = 'global_admin' OR (role IN ('admin', 'country_admin') AND country_code::text = $1))
  `;
  if (excludeUserId) {
    params.push(excludeUserId);
    sql += ` AND id <> $2`;
  }
  sql += ` LIMIT 25`;
  const { rows } = await pool.query<{ id: string }>(sql, params);
  return rows;
}

// Screenshot multer — memory-only, 5 MB cap, image + PDF
const bugScreenshotUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = Object.keys(BUG_MIME_TO_EXT);
    if (!allowed.includes(file.mimetype)) {
      return cb(new Error("Only PNG, JPEG, WebP images or PDF files are allowed"));
    }
    cb(null, true);
  },
});

export function registerSupportRoutes(app: Express): void {

  // ── POST /api/support/tickets ───────────────────────────────────────────
  // Guest or logged-in users can submit a ticket.
  app.post("/api/support/tickets", publicApiLimiter, optionalAuth, async (req: AuthRequest, res: Response) => {
    try {
      const result = insertSupportTicketSchema.safeParse(req.body);
      if (!result.success) {
        return res.status(400).json({ message: "Invalid ticket data", errors: result.error.errors });
      }
      const ticket = await storage.createSupportTicket({
        ...result.data,
        userId: req.user?.id || null,
        status: "open",
      });
      fireAdminNotification(
        "support_ticket",
        `New support ticket: ${ticket.subject || "Inquiry"}`,
        `${ticket.name || req.user?.email || "A visitor"} opened a support ticket${ticket.subject ? ` — "${ticket.subject}"` : ""}.`,
        {
          countryCode: req.user?.countryCode ?? null,
          severity: "info",
          actionType: "support_ticket",
          metadata: { ticketId: ticket.id, category: (ticket as any).category ?? null, guest: !req.user },
        },
      );
      res.status(201).json(ticket);
    } catch (error) {
      console.error("Create ticket error:", error);
      res.status(500).json({ message: "Failed to create support ticket" });
    }
  });

  // ── GET /api/support/tickets ────────────────────────────────────────────
  app.get("/api/support/tickets", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const all = await storage.getAllSupportTickets();
      let mine: typeof all;
      if (isAdminRole(req.user!.role)) {
        const countryFilter = listingCountryFilter(req.user!, req.query as any);
        if (!countryFilter) {
          mine = all;
        } else {
          const userIds = Array.from(new Set(all.map(t => t.userId).filter(Boolean))) as string[];
          const owners = userIds.length ? await storage.getUsersByIds(userIds) : [];
          const countryByUserId = new Map(owners.map((u: any) => [u.id, u.countryCode]));
          mine = all.filter((t: any) => {
            const ticketCountry = t.countryCode || (t.userId ? countryByUserId.get(t.userId) : null);
            return ticketCountry === countryFilter;
          });
        }
      } else {
        mine = all.filter(t => t.userId === req.user!.id);
      }

      // Batch-fetch all messages in one query instead of N individual queries
      const ticketIds = mine.map(t => t.id);
      let allMsgsMap = new Map<string, any[]>();
      if (ticketIds.length > 0) {
        const { rows: msgRows } = await pool.query(
          `SELECT * FROM support_ticket_messages WHERE ticket_id = ANY($1) ORDER BY created_at ASC`,
          [ticketIds],
        );
        for (const m of msgRows) {
          if (!allMsgsMap.has(m.ticket_id)) allMsgsMap.set(m.ticket_id, []);
          allMsgsMap.get(m.ticket_id)!.push(m);
        }
      }

      const enriched = mine.map(t => {
        const msgs = allMsgsMap.get(t.id) ?? [];
        const visible = msgs.filter((m: any) => !m.is_internal);
        const last = visible[visible.length - 1];
        return {
          ...t,
          replyCount: visible.length,
          lastMessageAt: last ? last.created_at : t.createdAt,
          lastMessagePreview: last ? last.message.slice(0, 80) : null,
          hasAdminReply: visible.some((m: any) => m.user_id !== t.userId),
        };
      });
      res.json(enriched);
    } catch {
      res.status(500).json({ message: "Failed" });
    }
  });

  // ── GET /api/support/tickets/:id ────────────────────────────────────────
  app.get("/api/support/tickets/:id", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const t = await storage.getSupportTicket(req.params.id);
      if (!t) return res.status(404).json({ message: "Not found" });
      const isAdmin = isAdminRole(req.user!.role);
      if (!isAdmin && t.userId !== req.user!.id) return res.status(403).json({ message: "Forbidden" });
      if (isAdmin && !isGlobalAdmin(req.user!.role)) {
        const owner = t.userId ? await storage.getUser(t.userId) : undefined;
        const ticketCountry = (t as any).countryCode || owner?.countryCode || null;
        if (!canAccessCountry(req.user!, ticketCountry as any)) {
          return res.status(403).json({ message: "Cross-country access denied" });
        }
      }
      const allMessages = await storage.getTicketMessages(req.params.id);
      const messages = isAdmin ? allMessages : allMessages.filter(m => !m.isInternal);
      const msgSenderIds = [...new Set(messages.map((m: any) => m.userId).filter(Boolean))] as string[];
      const msgSenders = await storage.getUsersByIds(msgSenderIds);
      const userMap = new Map(msgSenders.map((u: any) => [u.id, u]));
      const withSenders = messages.map(m => {
        const u = userMap.get(m.userId);
        return {
          ...m,
          sender: u ? { id: u.id, firstName: u.firstName, lastName: u.lastName, role: u.role } : null,
        };
      });
      res.json({ ticket: t, messages: withSenders });
    } catch {
      res.status(500).json({ message: "Failed" });
    }
  });

  // ── POST /api/support/tickets/:id/messages ──────────────────────────────
  app.post("/api/support/tickets/:id/messages", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const t = await storage.getSupportTicket(req.params.id);
      if (!t) return res.status(404).json({ message: "Not found" });
      const isAdmin = isAdminRole(req.user!.role);
      if (!isAdmin && t.userId !== req.user!.id) return res.status(403).json({ message: "Forbidden" });
      if (isAdmin && !isGlobalAdmin(req.user!.role)) {
        const owner = t.userId ? await storage.getUser(t.userId) : undefined;
        const ticketCountry = (t as any).countryCode || owner?.countryCode || null;
        if (!canAccessCountry(req.user!, ticketCountry as any)) {
          return res.status(403).json({ message: "Cross-country access denied" });
        }
      }
      const parsed = z.object({
        message: z.string().trim().min(1, "Message required").max(5000),
        isInternal: z.boolean().optional(),
      }).safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "Message required" });
      const m = await storage.createTicketMessage({
        ticketId: req.params.id,
        userId: req.user!.id,
        message: parsed.data.message,
        isInternal: Boolean(parsed.data.isInternal && isAdmin),
      } as any);
      const otherUserId = isAdmin ? t.userId : (t.assignedTo || null);
      if (otherUserId && !m.isInternal) {
        notify.ticketReplied(otherUserId, { ticketId: t.id, subject: t.subject }).catch(() => {});
      }
      res.json(m);
    } catch (e) {
      console.error(e);
      res.status(500).json({ message: "Failed" });
    }
  });

  // ── POST /api/support/contact ───────────────────────────────────────────
  // Creates/finds a realtime conversation between the patient and a support admin.
  app.post("/api/support/contact", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      // Use a targeted query instead of getAllUsers() (which caps at 500) so we
      // always find a support admin regardless of total user count.
      const supportEmails = ["support@goldenlife.com", "support@goldenlife.health", "help@goldenlife.com", "admin@goldenlife.com"];
      const { rows: adminRows } = await pool.query<{ id: string; email: string; role: string; first_name: string; last_name: string }>(
        `SELECT id, email, role, first_name, last_name FROM users
         WHERE is_deleted = false
           AND role IN ('admin','global_admin','country_admin')
         ORDER BY
           CASE WHEN email = ANY($1) THEN 0
                WHEN email ILIKE '%goldenlife%' THEN 1
                ELSE 2 END,
           created_at ASC
         LIMIT 10`,
        [supportEmails],
      );
      let admin = adminRows[0]
        ? { id: adminRows[0].id, email: adminRows[0].email, role: adminRows[0].role, firstName: adminRows[0].first_name, lastName: adminRows[0].last_name } as any
        : null;
      if (!admin) return res.status(503).json({ message: "No support agent available right now." });

      try {
        if (admin.firstName !== "GoldenLife" || admin.lastName !== "Support") {
          await storage.updateUser(admin.id, { firstName: "GoldenLife", lastName: "Support" } as any);
          admin = { ...admin, firstName: "GoldenLife", lastName: "Support" };
        }
      } catch (renameErr) {
        console.warn("[support] could not normalize support display name:", renameErr);
      }

      const conv = await storage.getOrCreateRealtimeConversation(req.user!.id, admin.id);
      res.json({ conversation: conv, adminId: admin.id });
    } catch (e) {
      console.error("support/contact error:", e);
      res.status(500).json({ message: "Failed to contact support" });
    }
  });

  // ── POST /api/support/classify ──────────────────────────────────────────
  // AI-assisted ticket classification (no auth required).
  app.post("/api/support/classify", publicApiLimiter, async (req: Request, res: Response) => {
    try {
      const { subject, description } = z.object({
        subject: z.string().min(1).max(300),
        description: z.string().min(1).max(5000),
      }).parse(req.body);

      const classification = classifyTicket(subject, description);
      const faqs = await recommendFaqs(subject, description, 5);
      res.json({ classification, suggestedFaqs: faqs });
    } catch (error: any) {
      if (error?.issues) return res.status(400).json({ message: "Invalid input", issues: error.issues });
      res.status(500).json({ message: "Classification failed" });
    }
  });

  // ── POST /api/admin/support/auto-categorize ─────────────────────────────
  app.post("/api/admin/support/auto-categorize", authenticateToken, requireGlobalAdmin, async (_req: AuthRequest, res: Response) => {
    try {
      const updated = await autoCategorizePendingTickets();
      res.json({ updated, message: `Auto-categorized ${updated} ticket(s)` });
    } catch (error) {
      console.error("[admin/support/auto-categorize]", error);
      res.status(500).json({ message: "Auto-categorization failed" });
    }
  });

  // ── POST /api/bug-reports ───────────────────────────────────────────────
  app.post(
    "/api/bug-reports",
    authenticateToken,
    (req: AuthRequest, res: Response, next) => {
      bugScreenshotUpload.single("screenshot")(req, res, (err: any) => {
        if (err) {
          return res.status(400).json({ message: err.message || "Invalid screenshot upload" });
        }
        next();
      });
    },
    async (req: AuthRequest, res: Response) => {
      try {
        const user = req.user!;
        let rawBody: unknown = req.body;
        if (typeof req.body === "string") {
          try {
            rawBody = JSON.parse(req.body);
          } catch {
            return res.status(400).json({ message: "Invalid JSON payload" });
          }
        }
        const bugParsed = z.object({
          title: z.string().trim().min(5, "Title must be at least 5 characters").max(200),
          description: z.string().trim().min(10, "Description must be at least 10 characters").max(5000),
          stepsToReproduce: z.string().trim().max(5000).optional().nullable(),
          category: z.enum(BUG_CATEGORIES).optional(),
          severity: z.enum(["low", "medium", "high", "critical"]).optional(),
          priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
          pageUrl: z.string().trim().max(500).optional().nullable(),
          browserInfo: z.string().trim().max(500).optional().nullable(),
          deviceInfo: z.string().trim().max(500).optional().nullable(),
          correlationId: z.string().trim().max(128).optional().nullable(),
          includeDiagnostics: z.union([z.boolean(), z.enum(["true", "false"])]).optional(),
        }).strip().safeParse(rawBody);
        if (!bugParsed.success) {
          return res.status(400).json({
            message: bugParsed.error.issues[0]?.message || "Invalid bug report details",
            issues: bugParsed.error.issues,
          });
        }
        const body = bugParsed.data;
        const includeDiagnostics = body.includeDiagnostics === true || body.includeDiagnostics === "true";

        let screenshotUrl: string | null = null;
        let screenshotPublicId: string | null = null;
        if (req.file) {
          if (isCloudinaryConfigured()) {
            const uploaded = await uploadDocumentFile(req.file.buffer, req.file.mimetype);
            screenshotUrl = uploaded.secureUrl;
            screenshotPublicId = uploaded.publicId;
          } else {
            const saved = await saveBugScreenshotLocal(req.file.buffer, req.file.mimetype);
            screenshotUrl = saved.url;
            screenshotPublicId = saved.publicId;
          }
        }

        let priority = body.priority ?? (body.severity === "high" ? "high" : "medium");
        if (body.severity === "critical") priority = "urgent";

        const report = await storage.createBugReport({
          countryCode: user.countryCode ?? "HU",
          reportedByUserId: user.id,
          reporterRole: user.role,
          title: body.title,
          description: body.description,
          stepsToReproduce: body.stepsToReproduce ?? null,
          category: body.category ?? "bug",
          severity: body.severity ?? "medium",
          priority,
          pageUrl: includeDiagnostics ? (body.pageUrl ?? null) : null,
          browserInfo: includeDiagnostics ? (body.browserInfo ?? null) : null,
          deviceInfo: includeDiagnostics ? (body.deviceInfo ?? null) : null,
          correlationId: includeDiagnostics ? (body.correlationId ?? (req as any).correlationId ?? null) : null,
          screenshotUrl,
          screenshotPublicId,
          includeDiagnostics,
        } as any);

        const reporterName = `${(user as any).firstName ?? ""} ${(user as any).lastName ?? ""}`.trim() || user.email || "A user";
        const shortId = report.id.slice(0, 8).toUpperCase();
        const adminUrl = `/admin/bug-reports/${report.id}`;

        await storage.createAuditLog({
          userId: user.id,
          action: "create",
          entityType: "bug_report",
          entityId: report.id,
          details: JSON.stringify({ title: report.title, severity: report.severity, category: report.category }),
          ipAddress: req.ip ?? null,
          countryCode: user.countryCode ?? null,
        } as any);

        const severityLabel = String(report.severity || "medium").toUpperCase();
        const categoryLabel = String(report.category || "bug").replace(/_/g, " ");

        fireAdminNotification(
          "bug_report",
          `[${severityLabel}] Bug report #${shortId}: ${report.title}`,
          `${reporterName} (${user.role}, ${user.countryCode ?? "HU"}) submitted a ${categoryLabel} report: "${report.title}".`,
          {
            countryCode: user.countryCode ?? "HU",
            severity: report.severity === "critical" ? "critical" : report.severity === "high" ? "warning" : "info",
            actionType: "bug_report",
            metadata: { bugReportId: report.id, actionUrl: adminUrl, severity: report.severity, category: report.category },
          },
        );

        findBugAdmins(user.countryCode ?? "HU", user.id)
          .then((admins) => {
            for (const admin of admins) {
              dispatchNotification({
                userId: admin.id,
                eventKey: "bug.created",
                title: `[${severityLabel}] New bug report #${shortId}`,
                body: `${reporterName} (${user.role}) reported "${report.title}" — ${categoryLabel}.`,
                data: { bugReportId: report.id, actionUrl: adminUrl, severity: report.severity, category: report.category },
                push: { url: adminUrl },
              }).catch(() => {});
            }
          })
          .catch(() => {});

        return res.status(201).json({ report });
      } catch (err: any) {
        console.error("[bug-reports] POST error:", err.message);
        return res.status(500).json({ message: "Failed to create report" });
      }
    }
  );

  // ── GET /api/bug-reports/my ─────────────────────────────────────────────
  app.get("/api/bug-reports/my", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const rawLimit = parseInt(String(req.query.limit ?? "20"), 10);
      const rawOffset = parseInt(String(req.query.offset ?? "0"), 10);
      const limit = Math.max(1, Math.min(Number.isFinite(rawLimit) ? rawLimit : 20, 100));
      const offset = Math.max(0, Number.isFinite(rawOffset) ? rawOffset : 0);
      const { reports, total } = await storage.getBugReportsByUser(req.user!.id, { limit, offset });
      return res.json({ reports, total, page: Math.floor(offset / limit) + 1, limit, totalPages: Math.ceil(total / limit) });
    } catch {
      return res.status(500).json({ message: "Failed to fetch reports" });
    }
  });

  // ── GET /api/bug-reports/:id/screenshot ─────────────────────────────────
  // Authenticated screenshot viewer for owner or scoped admin (handles local fallback).
  app.get("/api/bug-reports/:id/screenshot", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const report = await storage.getBugReport(req.params.id);
      if (!report) return res.status(404).json({ message: "Report not found" });
      const user = req.user!;
      const isAdmin = isAdminRole(user.role);
      const isOwner = getReportOwnerId(report) === user.id;
      if (!isOwner && !isAdmin) return res.status(403).json({ message: "Access denied" });
      if (isAdmin && !isOwner && !canAccessCountry(user, getReportCountry(report))) {
        return res.status(403).json({ message: "Cross-country access denied" });
      }
      const rawUrl = String((report as any).screenshot_url ?? (report as any).screenshotUrl ?? "");
      if (!rawUrl) return res.status(404).json({ message: "No screenshot attached" });
      if (rawUrl.startsWith("local:")) {
        const filename = path.basename(rawUrl.slice("local:".length));
        const fullPath = path.resolve(BUG_UPLOAD_ROOT, filename);
        if (!fullPath.startsWith(BUG_UPLOAD_ROOT + path.sep)) {
          return res.status(400).json({ message: "Invalid screenshot path" });
        }
        return res.sendFile(fullPath, (err) => {
          if (err && !res.headersSent) res.status(404).json({ message: "Screenshot file not found" });
        });
      }
      if (rawUrl.startsWith("https://")) {
        return res.redirect(302, rawUrl);
      }
      return res.status(404).json({ message: "Screenshot unavailable" });
    } catch {
      return res.status(500).json({ message: "Failed to load screenshot" });
    }
  });

  // ── GET /api/bug-reports/:id ────────────────────────────────────────────
  app.get("/api/bug-reports/:id", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const report = await storage.getBugReport(req.params.id);
      if (!report) return res.status(404).json({ message: "Report not found" });
      const user = req.user!;
      const isAdmin = isAdminRole(user.role);
      const isOwner = getReportOwnerId(report) === user.id;
      if (!isOwner && !isAdmin) return res.status(403).json({ message: "Access denied" });
      if (isAdmin && !isOwner && !canAccessCountry(user, getReportCountry(report))) {
        return res.status(403).json({ message: "Cross-country access denied" });
      }
      const comments = await storage.getBugReportComments(req.params.id);
      // Never leak internal admin_notes to non-admin reporters
      const safeReport = isAdmin ? report : { ...(report as any), admin_notes: undefined, adminNotes: undefined };
      return res.json({ report: safeReport, comments });
    } catch {
      return res.status(500).json({ message: "Failed to fetch report" });
    }
  });

  // ── POST /api/bug-reports/:id/comments ─────────────────────────────────
  app.post("/api/bug-reports/:id/comments", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const parsed = z.object({
        message: z.string().trim().min(1, "message is required").max(5000),
        attachmentUrl: z.string().trim().max(1000).optional().nullable(),
      }).safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "message is required" });
      const { message, attachmentUrl } = parsed.data;
      const report = await storage.getBugReport(req.params.id);
      if (!report) return res.status(404).json({ message: "Report not found" });
      const user = req.user!;
      const isAdmin = isAdminRole(user.role);
      const isOwner = getReportOwnerId(report) === user.id;
      if (!isOwner && !isAdmin) return res.status(403).json({ message: "Access denied" });
      if (isAdmin && !isOwner && !canAccessCountry(user, getReportCountry(report))) {
        return res.status(403).json({ message: "Cross-country access denied" });
      }
      let safeAttachmentUrl: string | null = null;
      if (attachmentUrl) {
        if (attachmentUrl.startsWith("https://") || attachmentUrl.startsWith("/uploads/")) {
          safeAttachmentUrl = attachmentUrl;
        } else {
          return res.status(400).json({ message: "Invalid attachmentUrl scheme" });
        }
      }

      const comment = await storage.createBugReportComment({
        bugReportId: report.id,
        userId: user.id,
        role: user.role,
        message,
        attachmentUrl: safeAttachmentUrl,
      } as any);

      // When an admin replies to a brand-new report, move it to in_progress automatically.
      // When a reporter replies on waiting_for_user, move it back to in_progress so admins see action is needed.
      if (isAdmin && report.status === "new") {
        await storage.updateBugReport(report.id, { status: "in_progress" } as any);
      } else if (!isAdmin && report.status === "waiting_for_user") {
        await storage.updateBugReport(report.id, { status: "in_progress" } as any);
      }

      await storage.createAuditLog({
        userId: user.id,
        action: "create",
        entityType: "bug_report_comment",
        entityId: report.id,
        details: JSON.stringify({ commentId: comment.id }),
        ipAddress: req.ip ?? null,
        countryCode: user.countryCode ?? null,
      } as any);

      const authorName = `${(user as any).firstName ?? ""} ${(user as any).lastName ?? ""}`.trim() || user.email || "Someone";
      const shortId = report.id.slice(0, 8).toUpperCase();
      const preview = message.length > 140 ? `${message.slice(0, 140)}…` : message;
      const reportOwnerId = getReportOwnerId(report);
      const reportCountry = getReportCountry(report);
      const reportAssigneeId = getReportAssigneeId(report);

      if (isAdmin) {
        if (reportOwnerId && reportOwnerId !== user.id) {
          const userUrl = `/my-reports/${report.id}`;
          dispatchNotification({
            userId: reportOwnerId,
            eventKey: "bug.comment_added",
            title: `Reply on bug report #${shortId}`,
            body: `${authorName} (Support) replied on "${report.title}": ${preview}`,
            data: { bugReportId: report.id, actionUrl: userUrl },
            push: { url: userUrl },
          }).catch(() => {});
        }
      } else {
        const adminUrl = `/admin/bug-reports/${report.id}`;
        fireAdminNotification(
          "bug_report",
          `New reply on bug report #${shortId}: ${report.title}`,
          `${authorName} replied: ${preview}`,
          {
            countryCode: reportCountry ?? "HU",
            severity: "info",
            actionType: "bug_report",
            metadata: { bugReportId: report.id, actionUrl: adminUrl },
          },
        );
        const notifyAdminIds = reportAssigneeId
          ? [reportAssigneeId]
          : (await findBugAdmins(reportCountry, user.id)).map((a) => a.id);
        for (const adminId of notifyAdminIds) {
          if (adminId === user.id) continue;
          dispatchNotification({
            userId: adminId,
            eventKey: "bug.comment_added",
            title: `Reporter replied on #${shortId}`,
            body: `${authorName} replied on "${report.title}": ${preview}`,
            data: { bugReportId: report.id, actionUrl: adminUrl },
            push: { url: adminUrl },
          }).catch(() => {});
        }
      }

      return res.status(201).json({ comment });
    } catch {
      return res.status(500).json({ message: "Failed to add comment" });
    }
  });

  // ── PATCH /api/bug-reports/:id/status ──────────────────────────────────
  app.patch("/api/bug-reports/:id/status", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const user = req.user!;
      if (!isAdminRole(user.role)) return res.status(403).json({ message: "Admin only" });
      const validStatuses = ["new", "triaged", "in_progress", "waiting_for_user", "resolved", "closed", "duplicate", "rejected"] as const;
      const parsed = z.object({
        status: z.enum(validStatuses),
        resolutionNotes: z.string().trim().max(4000).optional().nullable(),
        adminNotes: z.string().trim().max(4000).optional().nullable(),
      }).safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "Invalid status" });
      const { status, resolutionNotes, adminNotes } = parsed.data;

      const report = await storage.getBugReport(req.params.id);
      if (!report) return res.status(404).json({ message: "Report not found" });
      if (!canAccessCountry(user, getReportCountry(report))) return res.status(403).json({ message: "Cross-country access denied" });

      const updateData: any = { status };
      if (resolutionNotes !== undefined) updateData.resolutionNotes = resolutionNotes;
      if (adminNotes !== undefined) updateData.adminNotes = adminNotes;
      if (status === "resolved") {
        updateData.resolvedAt = new Date();
      } else if (status === "closed") {
        updateData.closedAt = new Date();
      } else if (["new", "triaged", "in_progress", "waiting_for_user"].includes(status)) {
        // Reopening clears terminal timestamps
        updateData.resolvedAt = null;
        updateData.closedAt = null;
      }

      const updated = await storage.updateBugReport(req.params.id, updateData);

      await storage.createAuditLog({
        userId: user.id, action: "update", entityType: "bug_report", entityId: report.id,
        details: JSON.stringify({ fromStatus: report.status, toStatus: status }),
        ipAddress: req.ip ?? null, countryCode: user.countryCode ?? null,
      } as any);

      const reportOwnerId = getReportOwnerId(report);
      if (reportOwnerId) {
        const shortId = report.id.slice(0, 8).toUpperCase();
        const userUrl = `/my-reports/${report.id}`;
        const statusLabel = status.replace(/_/g, " ");
        const eventKey: any = status === "resolved" ? "bug.resolved" : status === "closed" ? "bug.closed" : "bug.status_changed";
        dispatchNotification({
          userId: reportOwnerId,
          eventKey,
          title: status === "resolved"
            ? `Bug report #${shortId} resolved`
            : status === "closed"
              ? `Bug report #${shortId} closed`
              : `Bug report #${shortId} updated: ${statusLabel}`,
          body: resolutionNotes?.trim()
            ? `${report.title} — ${resolutionNotes.trim()}`
            : `Your bug report "${report.title}" status changed to ${statusLabel}.`,
          data: { bugReportId: report.id, actionUrl: userUrl, status },
          push: { url: userUrl },
        }).catch(() => {});
      }

      return res.json({ report: updated });
    } catch {
      return res.status(500).json({ message: "Failed to update status" });
    }
  });

  // ── PATCH /api/bug-reports/:id/notes ───────────────────────────────────
  app.patch("/api/bug-reports/:id/notes", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const user = req.user!;
      if (!isAdminRole(user.role)) return res.status(403).json({ message: "Admin only" });
      const parsed = z.object({
        resolutionNotes: z.string().trim().max(4000).optional().nullable(),
        adminNotes: z.string().trim().max(4000).optional().nullable(),
      }).safeParse(req.body ?? {});
      if (!parsed.success) return res.status(400).json({ message: "Invalid notes payload" });

      const report = await storage.getBugReport(req.params.id);
      if (!report) return res.status(404).json({ message: "Report not found" });
      if (!canAccessCountry(user, getReportCountry(report))) return res.status(403).json({ message: "Cross-country access denied" });

      const updateData: any = {};
      if (parsed.data.resolutionNotes !== undefined) updateData.resolutionNotes = parsed.data.resolutionNotes;
      if (parsed.data.adminNotes !== undefined) updateData.adminNotes = parsed.data.adminNotes;
      const updated = await storage.updateBugReport(req.params.id, updateData);

      await storage.createAuditLog({
        userId: user.id, action: "update", entityType: "bug_report", entityId: report.id,
        details: JSON.stringify({ updatedNotes: Object.keys(updateData) }),
        ipAddress: req.ip ?? null, countryCode: user.countryCode ?? null,
      } as any);

      return res.json({ report: updated });
    } catch {
      return res.status(500).json({ message: "Failed to save notes" });
    }
  });

  // ── PATCH /api/bug-reports/:id/assign ──────────────────────────────────
  app.patch("/api/bug-reports/:id/assign", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const user = req.user!;
      if (!isAdminRole(user.role)) return res.status(403).json({ message: "Admin only" });
      const report = await storage.getBugReport(req.params.id);
      if (!report) return res.status(404).json({ message: "Report not found" });
      if (!canAccessCountry(user, getReportCountry(report))) return res.status(403).json({ message: "Cross-country access denied" });

      const assignParsed = z.object({
        assignedTo: z.string().trim().min(1).max(128).nullable().optional(),
      }).safeParse(req.body ?? {});
      if (!assignParsed.success) return res.status(400).json({ message: "Invalid assignedTo" });
      const assignedTo = assignParsed.data.assignedTo === undefined ? user.id : assignParsed.data.assignedTo;
      if (assignedTo !== null) {
        const assigneeRes = await pool.query<{ id: string; role: string; country_code: string | null }>(
          `SELECT id, role, country_code::text AS country_code FROM users WHERE id = $1 AND is_suspended = false LIMIT 1`,
          [assignedTo],
        );
        const assignee = assigneeRes.rows[0];
        if (!assignee || !isAdminRole(assignee.role)) {
          return res.status(400).json({ message: "Assignee must be an active admin user" });
        }
      }
      const updated = await storage.updateBugReport(req.params.id, { assignedTo } as any);

      await storage.createAuditLog({
        userId: user.id, action: "update", entityType: "bug_report", entityId: report.id,
        details: JSON.stringify({ assignedTo }),
        ipAddress: req.ip ?? null, countryCode: user.countryCode ?? null,
      } as any);

      const reportOwnerId = getReportOwnerId(report);
      const shortId = report.id.slice(0, 8).toUpperCase();
      if (assignedTo && reportOwnerId) {
        const userUrl = `/my-reports/${report.id}`;
        dispatchNotification({
          userId: reportOwnerId,
          eventKey: "bug.assigned",
          title: `Bug report #${shortId} assigned`,
          body: `Your bug report "${report.title}" has been assigned to a team member.`,
          data: { bugReportId: report.id, actionUrl: userUrl },
          push: { url: userUrl },
        }).catch(() => {});
      }
      if (assignedTo && assignedTo !== user.id) {
        const adminUrl = `/admin/bug-reports/${report.id}`;
        dispatchNotification({
          userId: assignedTo,
          eventKey: "bug.assigned",
          title: `Assigned bug report #${shortId}`,
          body: `You were assigned "${report.title}".`,
          data: { bugReportId: report.id, actionUrl: adminUrl },
          push: { url: adminUrl },
        }).catch(() => {});
      }

      return res.json({ report: updated });
    } catch {
      return res.status(500).json({ message: "Failed to assign report" });
    }
  });

  // ── PATCH /api/bug-reports/:id/priority ────────────────────────────────
  app.patch("/api/bug-reports/:id/priority", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const user = req.user!;
      if (!isAdminRole(user.role)) return res.status(403).json({ message: "Admin only" });
      const prioParsed = z.object({
        priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
        severity: z.enum(["low", "medium", "high", "critical"]).optional(),
      }).refine((d) => d.priority !== undefined || d.severity !== undefined, {
        message: "Provide priority or severity",
      }).safeParse(req.body);
      if (!prioParsed.success) return res.status(400).json({ message: "Invalid priority or severity" });
      const report = await storage.getBugReport(req.params.id);
      if (!report) return res.status(404).json({ message: "Report not found" });
      if (!canAccessCountry(user, getReportCountry(report))) return res.status(403).json({ message: "Cross-country access denied" });
      const patch: any = {};
      if (prioParsed.data.priority !== undefined) patch.priority = prioParsed.data.priority;
      if (prioParsed.data.severity !== undefined) patch.severity = prioParsed.data.severity;
      const updated = await storage.updateBugReport(req.params.id, patch);
      await storage.createAuditLog({
        userId: user.id, action: "update", entityType: "bug_report", entityId: report.id,
        details: JSON.stringify(patch),
        ipAddress: req.ip ?? null, countryCode: user.countryCode ?? null,
      } as any);
      return res.json({ report: updated });
    } catch {
      return res.status(500).json({ message: "Failed to update priority" });
    }
  });

  // ── GET /api/admin/bug-reports/assignees ────────────────────────────────
  app.get("/api/admin/bug-reports/assignees", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const user = req.user!;
      if (!isAdminRole(user.role)) return res.status(403).json({ message: "Admin only" });
      const params: any[] = [];
      let sql = `
        SELECT id,
               TRIM(COALESCE(first_name, '') || ' ' || COALESCE(last_name, '')) AS name,
               role,
               country_code::text AS "countryCode"
        FROM users
        WHERE is_suspended = false
          AND role IN ('admin', 'global_admin', 'country_admin')
      `;
      if (!isGlobalAdmin(user.role) && user.countryCode) {
        params.push(user.countryCode);
        sql += ` AND (role = 'global_admin' OR country_code::text = $1)`;
      }
      sql += ` ORDER BY name ASC LIMIT 100`;
      const { rows } = await pool.query(sql, params);
      return res.json({ assignees: rows });
    } catch {
      return res.status(500).json({ message: "Failed to load assignees" });
    }
  });

  // ── GET /api/admin/bug-reports ──────────────────────────────────────────
  app.get("/api/admin/bug-reports", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const user = req.user!;
      if (!isAdminRole(user.role)) return res.status(403).json({ message: "Admin only" });
      const countryFilter = listingCountryFilter(user, req.query);
      const rawLimit = parseInt(String(req.query.limit ?? "20"), 10);
      const rawOffset = parseInt(String(req.query.offset ?? "0"), 10);
      const limit = Math.max(1, Math.min(Number.isFinite(rawLimit) ? rawLimit : 20, 100));
      const offset = Math.max(0, Number.isFinite(rawOffset) ? rawOffset : 0);
      const { reports, total } = await storage.getAdminBugReports({
        countryCode: countryFilter,
        status: req.query.status as string,
        severity: req.query.severity as string,
        priority: req.query.priority as string,
        category: req.query.category as string,
        assignedTo: req.query.assignedTo as string,
        search: req.query.search as string,
        dateFrom: req.query.dateFrom as string,
        dateTo: req.query.dateTo as string,
        sortBy: req.query.sortBy as string,
        limit,
        offset,
      });
      return res.json({ reports, total, page: Math.floor(offset / limit) + 1, limit, totalPages: Math.ceil(total / limit) });
    } catch {
      return res.status(500).json({ message: "Failed to fetch bug reports" });
    }
  });

  // ── GET /api/admin/bug-reports/:id ─────────────────────────────────────
  app.get("/api/admin/bug-reports/:id", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const user = req.user!;
      if (!isAdminRole(user.role)) return res.status(403).json({ message: "Admin only" });
      const report = await storage.getBugReport(req.params.id);
      if (!report) return res.status(404).json({ message: "Report not found" });
      if (!canAccessCountry(user, getReportCountry(report))) return res.status(403).json({ message: "Cross-country access denied" });
      const comments = await storage.getBugReportComments(req.params.id);
      return res.json({ report, comments });
    } catch {
      return res.status(500).json({ message: "Failed to fetch report" });
    }
  });
}
