/**
 * Admin Compliance routes — extracted from server/routes.ts
 *
 * Covers: admin messages/broadcasts/notification-logs/notifications,
 * disputes (patient + admin), patient-documents (admin), slot-holds cleanup,
 * storage orphan scan, admin privacy-requests, retention-policy.
 */

import type { Express, Response } from "express";
import { formatLocal } from "../../services/currency";
import { storage } from "../../storage";
import { pool } from "../../db";
import { z } from "zod";
import {
  authenticateToken,
  requireAdmin,
  AuthRequest,
} from "../../middleware/auth";
import {
  isAdminRole,
  canAccessCountry,
  listingCountryFilter,
} from "../../middleware/country";
import { dispatchNotification, notify } from "../../services/notification-dispatcher";
import { pushToUser } from "../../chat/ws";
import { round2 } from "../../lib/math";
import {
  refundAppointmentPayment,
  formatRefundDestinationLabel,
  type RefundDestination,
} from "../../services/payment.service";
import { isCloudinaryConfigured, deleteCloudinaryFile, cloudinary } from "../../services/cloudinary";
import { fireAdminNotification } from "../shared/helpers";

export function registerAdminComplianceRoutes(app: Express): void {

  // ── Admin → user direct message ───────────────────────────────────────────
  app.post("/api/admin/messages", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const { recipientId, message } = req.body || {};
      if (!recipientId || !message) return res.status(400).json({ message: "recipientId and message required" });
      const conv = await storage.getOrCreateRealtimeConversation(req.user!.id, recipientId);
      const m = await storage.createRealtimeMessage({
        conversationId: conv.id,
        senderId: req.user!.id,
        content: message,
      } as any);
      pushToUser(recipientId, { type: "message", data: m });
      const sender = await storage.getUser(req.user!.id);
      notify.chatMessage(recipientId, {
        senderName: sender ? `${sender.firstName} ${sender.lastName} (Admin)` : "GoldenLife Admin",
        preview: message,
        conversationId: conv.id,
      }).catch(() => {});
      res.json({ conversation: conv, message: m });
    } catch (e) {
      res.status(500).json({ message: "Failed to send admin message" });
    }
  });

  // ── Broadcasts ────────────────────────────────────────────────────────────
  app.post("/api/admin/broadcasts", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const {
        title, message, audience = "all",
        channels = ["in_app", "email"],
        scheduledAt, expiresAt,
        targetCountries, targetVerifiedOnly = false,
      } = req.body || {};
      if (!title || !message) return res.status(400).json({ message: "title and message required" });

      const isScheduled = scheduledAt && new Date(scheduledAt) > new Date();
      const status = isScheduled ? "scheduled" : "sent";

      // Build SQL conditions to avoid getAllUsers() 500-row cap — query recipients directly.
      const conds: string[] = ["is_deleted = false"];
      const qParams: any[] = [];
      let qi = 1;
      if (audience === "patients") { conds.push(`role = $${qi++}`); qParams.push("patient"); }
      else if (audience === "providers") { conds.push(`role = $${qi++}`); qParams.push("provider"); }
      else if (audience === "admins") { conds.push(`role = ANY($${qi++})`); qParams.push(["admin","global_admin"]); }
      else if (audience?.startsWith?.("role:")) { conds.push(`role = $${qi++}`); qParams.push(audience.slice(5)); }
      if (targetVerifiedOnly) conds.push("(is_email_verified = true OR is_verified = true)");
      if (Array.isArray(targetCountries) && targetCountries.length) {
        conds.push(`country_code::text = ANY($${qi++})`);
        qParams.push(targetCountries);
      }
      const whereClause = conds.join(" AND ");
      const { rows: recipientRows } = await pool.query(
        `SELECT id FROM users WHERE ${whereClause} ORDER BY created_at ASC`,
        qParams,
      );
      const recipients = recipientRows as { id: string }[];

      const broadcast = await storage.createAdminBroadcast({
        senderId: req.user!.id,
        title, message, audience, channels,
        recipientCount: recipients.length,
        scheduledAt: scheduledAt ? new Date(scheduledAt) : undefined,
        expiresAt: expiresAt ? new Date(expiresAt) : undefined,
        status, targetCountries: targetCountries ?? null,
        targetVerifiedOnly,
      } as any);

      if (!isScheduled) {
        (async () => {
          for (const u of recipients) {
            await dispatchNotification({
              userId: u.id, eventKey: "system.broadcast",
              title, body: message,
              email: { subject: title, headingKey: "system.broadcast.heading", intro: message },
            }).catch(err => console.error("[broadcast] dispatch failed for", u.id, err));
          }
        })();
      }

      pool.query(
        `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, ip_address, country_code)
         VALUES ($1, 'create', 'broadcast', $2, $3, $4, $5)`,
        [req.user!.id, broadcast.id, JSON.stringify({ title, audience, channels, status, recipientCount: recipients.length, targetCountries: targetCountries ?? null }), req.ip ?? null, req.user!.countryCode ?? null]
      ).catch(() => {});
      res.json({ broadcast, recipientCount: recipients.length, status });
    } catch (e) {
      console.error("broadcast error", e);
      res.status(500).json({ message: "Failed to broadcast" });
    }
  });

  app.get("/api/admin/broadcasts", authenticateToken, requireAdmin, async (_req: AuthRequest, res: Response) => {
    try {
      res.json(await storage.getRecentAdminBroadcasts(50));
    } catch { res.status(500).json({ message: "Failed" }); }
  });

  app.post("/api/admin/broadcasts/:id/send", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const { rows } = await pool.query("SELECT * FROM admin_broadcasts WHERE id = $1", [req.params.id]);
      if (!rows[0]) return res.status(404).json({ message: "Broadcast not found" });
      const b = rows[0];
      if (b.status === "sent") return res.status(409).json({ message: "Already sent" });
      if (b.status === "cancelled") return res.status(409).json({ message: "Broadcast was cancelled" });

      // Build SQL conditions to avoid getAllUsers() 500-row cap — query recipients directly.
      const bConds: string[] = ["is_deleted = false"];
      const bParams: any[] = [];
      let bqi = 1;
      if (b.audience === "patients") { bConds.push(`role = $${bqi++}`); bParams.push("patient"); }
      else if (b.audience === "providers") { bConds.push(`role = $${bqi++}`); bParams.push("provider"); }
      else if (b.audience === "admins") { bConds.push(`role = ANY($${bqi++})`); bParams.push(["admin","global_admin"]); }
      else if (b.audience?.startsWith?.("role:")) { bConds.push(`role = $${bqi++}`); bParams.push(b.audience.slice(5)); }
      if (b.target_verified_only) bConds.push("(is_email_verified = true OR is_verified = true)");
      if (b.target_countries?.length) { bConds.push(`country_code::text = ANY($${bqi++})`); bParams.push(b.target_countries); }
      const { rows: recipients } = await pool.query<{ id: string }>(
        `SELECT id FROM users WHERE ${bConds.join(" AND ")} ORDER BY created_at ASC`,
        bParams,
      );

      await pool.query("UPDATE admin_broadcasts SET status = 'sent', recipient_count = $1 WHERE id = $2", [recipients.length, b.id]);
      (async () => {
        for (const u of recipients) {
          await dispatchNotification({ userId: u.id, eventKey: "system.broadcast", title: b.title, body: b.message, email: { subject: b.title, headingKey: "system.broadcast.heading", intro: b.message } }).catch(() => {});
        }
      })();
      res.json({ ok: true, recipientCount: recipients.length });
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.patch("/api/admin/broadcasts/:id/cancel", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const { rows } = await pool.query("UPDATE admin_broadcasts SET status = 'cancelled' WHERE id = $1 AND status = 'scheduled' RETURNING id", [req.params.id]);
      if (!rows[0]) return res.status(404).json({ message: "Not found or not in scheduled state" });
      res.json({ ok: true });
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  // ── Notification delivery logs ────────────────────────────────────────────
  app.get("/api/admin/notification-logs", authenticateToken, requireAdmin, async (_req: AuthRequest, res: Response) => {
    try {
      res.json(await storage.getRecentDeliveryLogs(200));
    } catch { res.status(500).json({ message: "Failed" }); }
  });

  // ── Admin activity notifications ──────────────────────────────────────────
  const ADMIN_NOTIF_CATEGORIES: Record<string, string[]> = {
    users: ["user_registered", "provider_registered", "provider_signup", "referral_qualified"],
    providers: [
      "provider_registered", "provider_signup", "kyc_submitted", "kyc_resubmitted",
      "provider_suspended", "provider_deactivated", "category_change_request",
      "title_request", "type_change_request",
    ],
    documents: [
      "document_uploaded", "document_deleted", "document_approved", "document_rejected",
      "document_reupload_required", "document_expiring_soon",
      "credential_uploaded", "credential_updated", "credential_deleted",
      "credential_verified", "credential_unverified",
      "kyc_submitted", "kyc_resubmitted",
    ],
    services: [
      "service_added", "service_request", "service_edit_submitted",
      "service_approved", "service_edit_approved",
      "category_change_request", "title_request", "type_change_request",
    ],
    finance: ["payout_requested", "payout_overdue", "refund_requested", "referral_qualified"],
    support: ["support_ticket", "bug_report", "dispute_opened"],
  };

  app.get("/api/admin/notifications", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const isGlobal = req.user?.role === "global_admin";
      const countryCode = isGlobal ? (req.query.country as string | undefined)?.trim().toUpperCase() : req.user?.countryCode;
      const unreadOnly = req.query.unread === "true";
      const severity   = (req.query.severity as string | undefined)?.trim();
      const category   = (req.query.category as string | undefined)?.trim().toLowerCase();
      const notifType  = (req.query.type as string | undefined)?.trim();
      const searchQ    = (req.query.q as string | undefined)?.trim();
      const page  = Math.max(1, Number(req.query.page)  || 1);
      const limit = Math.min(100, Number(req.query.limit) || 30);
      const offset = (page - 1) * limit;

      const conds: string[] = [];
      const params: any[] = [];
      let i = 1;
      if (countryCode) { conds.push(`an.country_code = $${i++}`); params.push(countryCode); }
      if (unreadOnly) conds.push(`an.is_read = false`);
      if (severity && ["info", "warning", "critical"].includes(severity)) {
        conds.push(`an.severity = $${i++}`); params.push(severity);
      }
      if (notifType) {
        conds.push(`an.type = $${i++}`); params.push(notifType);
      } else if (category && category !== "all" && category !== "unread" && ADMIN_NOTIF_CATEGORIES[category]) {
        conds.push(`an.type = ANY($${i++}::text[])`); params.push(ADMIN_NOTIF_CATEGORIES[category]);
      }
      if (category === "unread") {
        conds.push(`an.is_read = false`);
      }
      if (searchQ) {
        conds.push(`(an.title ILIKE $${i} OR an.message ILIKE $${i} OR COALESCE(an.provider_name,'') ILIKE $${i})`);
        params.push(`%${searchQ}%`);
        i++;
      }
      const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";

      const [totalR, unreadR, dataR] = await Promise.all([
        pool.query(`SELECT COUNT(*) FROM admin_notifications an ${where}`, params),
        pool.query(
          `SELECT COUNT(*) FROM admin_notifications an WHERE an.is_read = false${countryCode ? " AND an.country_code = $1" : ""}`,
          countryCode ? [countryCode] : []
        ),
        pool.query(
          `SELECT an.*, u.first_name, u.last_name, u.avatar_url, p.provider_type, p.is_verified
           FROM admin_notifications an
           LEFT JOIN providers p ON p.id = an.provider_id
           LEFT JOIN users u ON u.id = p.user_id
           ${where}
           ORDER BY an.created_at DESC
           LIMIT $${i++} OFFSET $${i++}`,
          [...params, limit, offset]
        ),
      ]);

      res.json({
        notifications: dataR.rows,
        total: Number(totalR.rows[0].count),
        unreadCount: Number(unreadR.rows[0].count),
        page, limit,
      });
    } catch (err: any) {
      console.error("[admin/notifications]", err);
      res.status(500).json({ message: "Failed to fetch notifications" });
    }
  });

  app.get("/api/admin/nav-badges", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const isGlobal = req.user?.role === "global_admin";
      const countryCode = isGlobal
        ? (req.query.country as string | undefined)?.trim().toUpperCase() || undefined
        : req.user?.countryCode || undefined;

      const safeCount = async (query: string, params: any[] = []): Promise<number> => {
        try {
          const { rows } = await pool.query(query, params);
          return Number(rows[0]?.cnt ?? rows[0]?.count ?? 0) || 0;
        } catch {
          return 0;
        }
      };

      const notifUnreadByType = async (): Promise<Record<string, number>> => {
        try {
          const { rows } = await pool.query(
            `SELECT type, COUNT(*)::int AS cnt
             FROM admin_notifications
             WHERE is_read = false${countryCode ? " AND country_code::text = $1" : ""}
             GROUP BY type`,
            countryCode ? [countryCode] : [],
          );
          const map: Record<string, number> = {};
          for (const r of rows) {
            map[String(r.type)] = Number(r.cnt) || 0;
          }
          return map;
        } catch {
          return {};
        }
      };

      const ccParams = countryCode ? [countryCode] : [];

      const [
        notifMap,
        pendingProviders,
        pendingReviewProviders,
        pendingDocs,
        expiringDocs,
        pendingReviews,
        categoryRequests,
        pendingBookings,
        todayBookings,
        openSupport,
        openDisputes,
        pendingReferrals,
        openFinancialAlerts,
        frozenWallets,
        pendingPayouts,
        pendingBankAccounts,
        overdueInvoices,
        pendingCashSettlements,
        pendingRefunds,
        pendingServiceRequests,
        openBugReports,
      ] = await Promise.all([
        notifUnreadByType(),
        safeCount(
          `SELECT COUNT(*)::int AS cnt FROM providers WHERE status IN ('pending', 'pending_approval', 'submitted', 'under_review', 'documents_verified', 'action_required')${countryCode ? " AND country_code::text = $1" : ""}`,
          ccParams,
        ),
        safeCount(
          `SELECT COUNT(*)::int AS cnt FROM providers WHERE status IN ('draft', 'submitted', 'under_review', 'action_required', 'pending_approval', 'documents_verified')${countryCode ? " AND country_code::text = $1" : ""}`,
          ccParams,
        ),
        safeCount(
          `SELECT COUNT(*)::int AS cnt FROM provider_documents pd
           JOIN providers p ON p.id = pd.provider_id
           WHERE pd.verification_status IN ('pending', 'reupload_requested')${countryCode ? " AND p.country_code::text = $1" : ""}`,
          ccParams,
        ),
        safeCount(
          `SELECT COUNT(*)::int AS cnt FROM provider_documents pd
           JOIN providers p ON p.id = pd.provider_id
           WHERE pd.expiry_date IS NOT NULL
             AND TRIM(pd.expiry_date) ~ '^\\d{4}-\\d{2}-\\d{2}'
             AND SUBSTRING(TRIM(pd.expiry_date) FROM 1 FOR 10)::date <= CURRENT_DATE + INTERVAL '30 days'${countryCode ? " AND p.country_code::text = $1" : ""}`,
          ccParams,
        ),
        safeCount(
          `SELECT COUNT(*)::int AS cnt FROM reviews r
           JOIN providers p ON p.id = r.provider_id
           WHERE r.status = 'pending'${countryCode ? " AND p.country_code::text = $1" : ""}`,
          ccParams,
        ),
        safeCount(
          `SELECT COUNT(*)::int AS cnt FROM providers
           WHERE (pending_provider_category IS NOT NULL OR pending_provider_subcategory IS NOT NULL OR pending_specialization IS NOT NULL OR pending_display_title IS NOT NULL)${countryCode ? " AND country_code::text = $1" : ""}`,
          ccParams,
        ),
        safeCount(
          `SELECT COUNT(*)::int AS cnt FROM appointments WHERE status = 'pending'${countryCode ? " AND country_code::text = $1" : ""}`,
          ccParams,
        ),
        safeCount(
          `SELECT COUNT(*)::int AS cnt FROM appointments WHERE date = CURRENT_DATE::text AND status IN ('pending', 'confirmed', 'in_progress')${countryCode ? " AND country_code::text = $1" : ""}`,
          ccParams,
        ),
        safeCount(`SELECT COUNT(*)::int AS cnt FROM support_tickets WHERE status IN ('open', 'in_progress')`),
        safeCount(
          `SELECT COUNT(*)::int AS cnt FROM disputes WHERE status IN ('open', 'under_review')${countryCode ? " AND country_code::text = $1" : ""}`,
          ccParams,
        ),
        safeCount(`SELECT COUNT(*)::int AS cnt FROM referrals WHERE status = 'pending'`),
        safeCount(
          `SELECT COUNT(*)::int AS cnt FROM financial_alerts WHERE status = 'open'${countryCode ? " AND country_code::text = $1" : ""}`,
          ccParams,
        ),
        safeCount(`SELECT COUNT(*)::int AS cnt FROM wallets WHERE is_frozen = true`),
        safeCount(
          `SELECT COUNT(*)::int AS cnt FROM payout_requests pr
           JOIN providers p ON p.id = pr.provider_id
           WHERE pr.status = 'pending'${countryCode ? " AND p.country_code::text = $1" : ""}`,
          ccParams,
        ),
        safeCount(
          `SELECT COUNT(*)::int AS cnt FROM provider_bank_accounts WHERE status = 'pending'${countryCode ? " AND country_code::text = $1" : ""}`,
          ccParams,
        ),
        safeCount(
          `SELECT COUNT(*)::int AS cnt FROM invoices WHERE status IN ('due', 'overdue')${countryCode ? " AND country_code::text = $1" : ""}`,
          ccParams,
        ),
        safeCount(
          `SELECT COUNT(*)::int AS cnt FROM provider_earnings pe
           JOIN providers p ON p.id = pe.provider_id
           WHERE pe.payment_method = 'cash'
             AND COALESCE(pe.cash_wallet_debit_applied_usd, 0) < COALESCE(pe.cash_platform_fee_deduction_usd, 0) + COALESCE(pe.cash_platform_tax_deduction_usd, 0) + COALESCE(pe.cash_commission_deduction_usd, 0)${countryCode ? " AND p.country_code::text = $1" : ""}`,
          ccParams,
        ),
        safeCount(
          `SELECT COUNT(*)::int AS cnt FROM payment_refunds pr
           JOIN payments pay ON pay.id = pr.payment_id
           WHERE pr.status IN ('pending', 'processing')${countryCode ? " AND pay.country_code::text = $1" : ""}`,
          ccParams,
        ),
        safeCount(
          `SELECT COUNT(*)::int AS cnt FROM service_requests WHERE status IN ('pending', 'pending_review')${countryCode ? " AND country_code::text = $1" : ""}`,
          ccParams,
        ),
        safeCount(
          `SELECT COUNT(*)::int AS cnt FROM bug_reports WHERE status IN ('new', 'open', 'in_progress') AND COALESCE(soft_deleted, false) = false${countryCode ? " AND country_code::text = $1" : ""}`,
          ccParams,
        ),
      ]);

      const sumNotif = (...types: string[]) =>
        types.reduce((acc, tp) => acc + (notifMap[tp] || 0), 0);

      const notifDocs = sumNotif(
        "document_uploaded",
        "document_reupload_required",
        "credential_uploaded",
        "credential_updated",
        "kyc_submitted",
        "kyc_resubmitted",
      );
      const notifProviders = sumNotif(
        "provider_registered",
        "profile_updated",
        "provider_resubmitted",
      );
      const notifUsers = sumNotif(
        "patient_registered",
        "privacy_request",
        "account_deletion_request",
        "user_flagged",
      );
      const notifCategories = sumNotif("category_change_request", "title_request", "type_change_request");
      const notifServices = sumNotif("service_request", "service_added", "service_edit_submitted");
      const notifPayouts = sumNotif("payout_requested", "payout_overdue");
      const notifRefunds = sumNotif("refund_requested");
      const notifSupport = sumNotif("support_ticket");
      const notifDisputes = sumNotif("dispute_opened");
      const notifReferrals = sumNotif("referral_qualified");
      const notifBugs = sumNotif("bug_report");
      const notifExpiring = sumNotif("document_expiring_soon");

      const badges: Record<string, number> = {
        monitoring: Math.max(openBugReports, notifBugs),
        providers: Math.max(pendingProviders, notifProviders),
        "doc-expiry": Math.max(expiringDocs, notifExpiring),
        "verification-queue": Math.max(pendingReviewProviders + pendingDocs, notifDocs),
        "review-moderation": pendingReviews,
        users: notifUsers,
        "category-requests": Math.max(categoryRequests, notifCategories),
        bookings: pendingBookings,
        calendar: todayBookings,
        support: Math.max(openSupport, notifSupport),
        disputes: Math.max(openDisputes, notifDisputes),
        referrals: Math.max(pendingReferrals, notifReferrals),
        "financial-alerts": openFinancialAlerts,
        wallets: frozenWallets,
        payouts: Math.max(pendingPayouts, notifPayouts),
        "bank-accounts": pendingBankAccounts,
        "provider-wallets": pendingCashSettlements,
        invoices: overdueInvoices,
        "cash-fee-settlements": pendingCashSettlements,
        refunds: Math.max(pendingRefunds, notifRefunds),
        "revenue-billing": Math.max(pendingPayouts, notifPayouts) + overdueInvoices,
        "service-requests": Math.max(pendingServiceRequests, notifServices),
      };

      res.json({ badges });
    } catch (err: any) {
      console.error("[admin/nav-badges]", err);
      res.status(500).json({ message: "Failed to load navigation badges" });
    }
  });

  app.patch("/api/admin/notifications/mark-all-read", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const isGlobal = req.user?.role === "global_admin";
      const countryCode = isGlobal ? undefined : req.user?.countryCode;
      await pool.query(
        `UPDATE admin_notifications SET is_read=true, read_by=$1, read_at=NOW()
         WHERE is_read=false${countryCode ? " AND country_code=$2" : ""}`,
        countryCode ? [req.user!.id, countryCode] : [req.user!.id]
      );
      res.json({ ok: true });
    } catch (err: any) { res.status(500).json({ message: "Failed" }); }
  });

  app.delete("/api/admin/notifications/clear-read", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const isGlobal = req.user?.role === "global_admin";
      const countryCode = isGlobal ? undefined : req.user?.countryCode;
      const result = await pool.query(
        `DELETE FROM admin_notifications
         WHERE is_read=true${countryCode ? " AND country_code=$1" : ""}`,
        countryCode ? [countryCode] : []
      );
      res.json({ ok: true, deleted: result.rowCount ?? 0 });
    } catch (err: any) { res.status(500).json({ message: "Failed to clear read notifications" }); }
  });

  app.patch("/api/admin/notifications/:id/read", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const isGlobal = req.user?.role === "global_admin";
      const countryCode = isGlobal ? undefined : req.user?.countryCode;
      const { rows } = await pool.query(
        `UPDATE admin_notifications SET is_read=true, read_by=$1, read_at=NOW()
         WHERE id=$2${countryCode ? " AND country_code=$3" : ""}
         RETURNING *`,
        countryCode ? [req.user!.id, req.params.id, countryCode] : [req.user!.id, req.params.id]
      );
      if (!rows[0]) return res.status(404).json({ message: "Notification not found" });
      res.json(rows[0]);
    } catch (err: any) { res.status(500).json({ message: "Failed" }); }
  });

  app.delete("/api/admin/notifications/:id", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const isGlobal = req.user?.role === "global_admin";
      const countryCode = isGlobal ? undefined : req.user?.countryCode;
      const { rows } = await pool.query(
        `DELETE FROM admin_notifications
         WHERE id=$1${countryCode ? " AND country_code=$2" : ""}
         RETURNING id`,
        countryCode ? [req.params.id, countryCode] : [req.params.id]
      );
      if (!rows[0]) return res.status(404).json({ message: "Notification not found" });
      res.json({ ok: true });
    } catch (err: any) { res.status(500).json({ message: "Failed to delete notification" }); }
  });

  // ── Disputes ──────────────────────────────────────────────────────────────
  app.post("/api/disputes", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      if (req.user?.role !== "patient" && !isAdminRole(req.user?.role)) {
        return res.status(403).json({ message: "Members or admins only" });
      }
      const schema = z.object({
        appointmentId: z.string(),
        reason: z.string().min(2),
        description: z.string().optional(),
      });
      const { appointmentId, reason, description } = schema.parse(req.body);
      const isAdmin = isAdminRole(req.user?.role);
      const apptQ = await pool.query(
        `SELECT * FROM appointments WHERE id = $1 AND (patient_id = $2 OR $3 = true)`,
        [appointmentId, req.user!.id, isAdmin],
      );
      if (!apptQ.rows[0]) return res.status(404).json({ message: "Appointment not found or not owned by you." });
      const appt = apptQ.rows[0];
      const existQ = await pool.query(
        `SELECT id FROM disputes WHERE appointment_id = $1 AND status NOT IN ('resolved','closed')`,
        [appointmentId],
      );
      if (existQ.rows.length > 0) return res.status(409).json({ message: "A dispute is already open for this appointment." });
      const patientId = appt.patient_id || req.user!.id;
      const result = await pool.query(
        `INSERT INTO disputes (appointment_id, patient_id, provider_id, reason, description, country_code)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [appointmentId, patientId, appt.provider_id, reason, description || null, appt.country_code || "HU"],
      );
      fireAdminNotification(
        "dispute_opened",
        "New dispute filed",
        `A member filed a dispute for appointment #${appt.appointment_number || appointmentId}: ${reason}`,
        {
          providerId: appt.provider_id ?? null,
          countryCode: appt.country_code || "HU",
          severity: "critical",
          actionType: "dispute_opened",
          metadata: { disputeId: result.rows[0]?.id, appointmentId, appointmentNumber: appt.appointment_number ?? null },
        },
      );
      res.status(201).json(result.rows[0]);
    } catch (e: any) {
      if (e?.name === "ZodError") return res.status(400).json({ message: "Invalid input" });
      console.error("[post /api/disputes error]:", e);
      res.status(500).json({ message: e?.message || "Failed to file dispute" });
    }
  });

  app.get("/api/disputes/appointment/:appointmentId", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const { appointmentId } = req.params;
      const isAdmin = isAdminRole(req.user?.role);
      const q = await pool.query(
        `SELECT d.*, a.appointment_number,
                u.first_name AS resolved_by_first_name, u.last_name AS resolved_by_last_name
         FROM disputes d
         LEFT JOIN appointments a ON a.id = d.appointment_id
         LEFT JOIN users u ON u.id = d.resolved_by_user_id
         WHERE d.appointment_id = $1
           AND (d.patient_id = $2 OR $3 = true OR d.provider_id IN (SELECT id FROM providers WHERE user_id = $2))
         ORDER BY d.created_at DESC LIMIT 1`,
        [appointmentId, req.user!.id, isAdmin]
      );
      res.json({ dispute: q.rows[0] ?? null });
    } catch (err: any) {
      console.error("[disputes/appointment error]:", err);
      res.status(500).json({ message: "Failed to fetch appointment dispute" });
    }
  });

  app.get("/api/disputes/mine", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const result = await pool.query(
        `SELECT d.*, a.appointment_number FROM disputes d
         LEFT JOIN appointments a ON a.id = d.appointment_id
         WHERE d.patient_id = $1 ORDER BY d.created_at DESC`,
        [req.user!.id],
      );
      res.json(result.rows);
    } catch (e) { res.status(500).json({ message: "Failed" }); }
  });

  app.get("/api/admin/disputes", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const countryFilter = listingCountryFilter(req.user!, req.query as any);
      const params: any[] = [];
      let where = "WHERE 1=1";
      if (countryFilter) { params.push(countryFilter); where += ` AND d.country_code = $${params.length}`; }
      const statusQ = req.query.status as string;
      if (statusQ) { params.push(statusQ); where += ` AND d.status = $${params.length}`; }
      const result = await pool.query(
        `SELECT d.*, a.appointment_number, a.total_amount,
                a.booking_currency, a.display_currency, a.final_total_usd, a.exchange_rate_used,
                a.country_code AS appointment_country_code,
                a.status AS appointment_status, a.date AS appointment_date,
                pay.paid_amount_usd, pay.refunded_amount AS payment_refunded_amount,
                s.name AS service_name,
                u.first_name AS patient_first_name, u.last_name AS patient_last_name, u.email AS patient_email,
                pu.first_name AS provider_first_name, pu.last_name AS provider_last_name, p.clinic_name,
                ru.first_name AS resolved_by_first_name, ru.last_name AS resolved_by_last_name
         FROM disputes d
         LEFT JOIN appointments a ON a.id = d.appointment_id
         LEFT JOIN LATERAL (
           SELECT p.paid_amount_usd, p.refunded_amount
           FROM payments p
           WHERE p.appointment_id = a.id
           ORDER BY p.created_at DESC NULLS LAST, p.id DESC
           LIMIT 1
         ) pay ON true
         LEFT JOIN services s ON s.id = a.service_id
         LEFT JOIN users u ON u.id = d.patient_id
         LEFT JOIN providers p ON p.id = d.provider_id
         LEFT JOIN users pu ON pu.id = p.user_id
         LEFT JOIN users ru ON ru.id = d.resolved_by_user_id
         ${where} ORDER BY d.created_at DESC`,
        params,
      );
      res.json(result.rows);
    } catch (e) { res.status(500).json({ message: "Failed" }); }
  });

  app.patch("/api/admin/disputes/:id", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const schema = z.object({
        status: z.enum(["under_review", "resolved", "closed"]),
        resolution: z.string().optional(),
        refundIssued: z.boolean().optional(),
        refundAmount: z.number().min(0).optional(),
      });
      const { status, resolution, refundIssued, refundAmount } = schema.parse(req.body);
      const disputeQ = await pool.query(`SELECT * FROM disputes WHERE id = $1`, [req.params.id]);
      const dispute = disputeQ.rows[0];
      if (!dispute) return res.status(404).json({ message: "Dispute not found" });

      if (refundAmount && refundAmount > 0) {
        const paidQ = await pool.query(
          `SELECT COALESCE(SUM(COALESCE(p.paid_amount_usd, CASE WHEN UPPER(COALESCE(a.booking_currency, a.display_currency, 'USD')) = 'USD' THEN p.amount ELSE 0 END)), 0) AS paid_usd,
                  COALESCE(SUM(COALESCE(p.refunded_amount, 0)), 0) AS refunded_usd,
                  CASE
                    WHEN a.final_total_usd IS NOT NULL THEN a.final_total_usd::numeric
                    WHEN UPPER(COALESCE(a.booking_currency, a.display_currency, CASE WHEN a.country_code::text IN ('HU','IR') THEN '' ELSE 'USD' END)) = 'USD' THEN COALESCE(a.total_amount, 0)::numeric
                    WHEN a.exchange_rate_used IS NOT NULL AND a.exchange_rate_used::numeric > 0 THEN ROUND(COALESCE(a.total_amount, 0)::numeric / (CASE WHEN UPPER(COALESCE(a.booking_currency, a.display_currency, CASE WHEN a.country_code::text = 'IR' THEN 'IRR' WHEN a.country_code::text = 'HU' THEN 'HUF' ELSE '' END)) IN ('HUF','IRR','JPY','KRW') AND a.exchange_rate_used::numeric < 1 THEN 1.0 / a.exchange_rate_used::numeric ELSE a.exchange_rate_used::numeric END), 2)
                    ELSE 0
                  END AS appt_total_usd
           FROM payments p
           JOIN appointments a ON a.id = p.appointment_id
           WHERE p.appointment_id = $1 AND p.status IN ('paid', 'completed', 'partially_refunded')
           GROUP BY a.final_total_usd, a.booking_currency, a.display_currency, a.country_code, a.total_amount, a.exchange_rate_used`,
          [dispute.appointment_id],
        );
        const totalPaidUsd = Number(paidQ.rows[0]?.paid_usd || 0);
        const alreadyRefundedUsd = Number(paidQ.rows[0]?.refunded_usd || dispute.refund_amount || 0);
        const apptTotalUsd = Number(paidQ.rows[0]?.appt_total_usd || 0);
        // Primary guard: never refund more than what was paid in USD minus already refunded
        const maxAllowedUsd = Math.max(0, round2(totalPaidUsd - alreadyRefundedUsd));
        if (refundAmount > maxAllowedUsd + 0.01) {
          return res.status(400).json({
            message: `Refund amount USD ${refundAmount.toFixed(2)} exceeds the available refundable amount USD ${maxAllowedUsd.toFixed(2)}`,
          });
        }
        // Secondary guard: total refunds must never exceed original appointment USD amount
        if (apptTotalUsd > 0 && refundAmount + alreadyRefundedUsd > apptTotalUsd + 0.01) {
          return res.status(400).json({
            message: `Refund amount would exceed the original booking total of USD ${apptTotalUsd.toFixed(2)}`,
          });
        }
      }

      const isResolution = ["resolved", "closed"].includes(status);
      const shouldRefund = isResolution && (refundIssued || (refundAmount && refundAmount > 0)) && !dispute.refund_issued;
      let financialRefundProcessed = false;

      let refundDestination: RefundDestination = "none";
      if (shouldRefund && refundAmount && refundAmount > 0) {
        try {
          const paymentQ = await pool.query(
            `SELECT * FROM payments WHERE appointment_id = $1 ORDER BY created_at DESC LIMIT 1`,
            [dispute.appointment_id],
          );
          const payment = paymentQ.rows[0];
          if (!payment) {
            return res.status(409).json({ message: "Dispute appointment has no canonical payment record to refund." });
          }
          const refundableUsd = Math.max(
            0,
            round2(Number(payment.paid_amount_usd ?? 0) - Number(payment.refunded_amount ?? 0)),
          );
          const clampedRefundUsd = round2(Math.min(Number(refundAmount), refundableUsd));
          if (clampedRefundUsd <= 0) {
            return res.status(409).json({ message: "No refundable paid balance remains for this appointment." });
          }
          const refundRes = await refundAppointmentPayment({
            paymentId: payment.id,
            amountUsd: clampedRefundUsd,
            reason: `Dispute refund — ${dispute.reason}`,
            idempotencyKey: `dispute:${dispute.id}:refund`,
          });
          refundDestination = (refundRes as any)?.refundBreakdown?.destination ?? "none";
          financialRefundProcessed = true;
        } catch (refundErr: any) {
          console.error("[dispute] financial refund failed:", refundErr?.message);
          return res.status(500).json({ message: `Dispute metadata updated but refund failed: ${refundErr?.message}` });
        }
      }

      await pool.query(
        `UPDATE disputes SET status = $1, resolution = $2,
         refund_issued = $3, refund_amount = $4,
         resolved_by_user_id = $5,
         resolved_at = CASE WHEN $1 IN ('resolved','closed') THEN NOW() ELSE NULL END,
         updated_at = NOW() WHERE id = $6`,
        [
          status, resolution || null,
          shouldRefund ? true : (refundIssued || false),
          refundAmount || dispute.refund_amount || 0,
          req.user!.id, req.params.id,
        ],
      );

      const refundNote = financialRefundProcessed && refundAmount
        ? refundDestination === "cash"
          ? ` A cash refund of ${formatLocal(refundAmount, "USD")} has been recorded (to be returned directly by the provider — not credited to your wallet).`
          : ` A refund of ${formatLocal(refundAmount, "USD")} has been issued to your ${formatRefundDestinationLabel(refundDestination)}.`
        : "";
      await storage.createNotification({
        userId: dispute.patient_id,
        type: "dispute_update",
        subject: "Your dispute has been updated",
        body: `Your dispute status is now: ${status}.${resolution ? ` Admin note: ${resolution}` : ""}${refundNote}`,
      });

      const updated = await pool.query(`SELECT * FROM disputes WHERE id = $1`, [req.params.id]);
      res.json({ ...updated.rows[0], financialRefundProcessed });
    } catch (e: any) {
      if (e?.name === "ZodError") return res.status(400).json({ message: "Invalid input" });
      console.error("[dispute patch]", e?.message);
      res.status(500).json({ message: "Failed to update dispute" });
    }
  });

  // ── Admin patient documents ───────────────────────────────────────────────
  app.get("/api/admin/patient-documents", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const countryCode = typeof req.query.country === "string" ? req.query.country : undefined;
      const limit = Math.min(Number(req.query.limit || 50), 200);
      const offset = Number(req.query.offset || 0);
      const docs = await storage.getAllPatientDocuments({ countryCode, limit, offset });
      res.json(docs.map((d: any) => ({
        id: d.id, patientId: d.patientId, appointmentId: d.appointmentId,
        documentType: d.documentType, title: d.title, mimeType: d.mimeType,
        fileSizeBytes: d.fileSizeBytes, visibility: d.visibility,
        countryCode: d.countryCode, createdAt: d.createdAt,
      })));
    } catch (err) {
      console.error("[admin/patient-documents]", err);
      res.status(500).json({ message: "Failed to load documents" });
    }
  });

  app.delete("/api/admin/patient-documents/:id", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const doc = await storage.getPatientDocument(req.params.id);
      if (!doc) return res.status(404).json({ message: "Document not found" });
      if ((doc as any).cloudinaryPublicId) {
        try { await deleteCloudinaryFile((doc as any).cloudinaryPublicId); } catch {}
      }
      await storage.deletePatientDocument(doc.id);
      res.json({ ok: true });
    } catch (err) {
      console.error("[admin/patient-documents/delete]", err);
      res.status(500).json({ message: "Failed to delete document" });
    }
  });

  // ── Slot holds cleanup ────────────────────────────────────────────────────
  app.post("/api/admin/slot-holds/cleanup", authenticateToken, requireAdmin, async (_req: AuthRequest, res: Response) => {
    try {
      const deleted = await storage.deleteExpiredSlotHolds();
      return res.json({ deleted });
    } catch (e: any) {
      return res.status(500).json({ message: e.message });
    }
  });

  // ── Cloudinary orphan scan ────────────────────────────────────────────────
  app.post("/api/admin/storage/scan-orphans", authenticateToken, async (req: AuthRequest, res: Response) => {
    if (!isAdminRole(req.user?.role)) return res.status(403).json({ message: "Admin access required" });
    const doDelete = req.body?.delete === true;
    try {
      const [galleryRows, docRows, credRows, patientDocRows] = await Promise.all([
        pool.query(`SELECT id, public_id AS pid, 'provider_gallery' AS tbl FROM provider_gallery WHERE public_id IS NOT NULL AND public_id <> ''`),
        pool.query(`SELECT id, cloudinary_public_id AS pid, 'provider_documents' AS tbl FROM provider_documents WHERE cloudinary_public_id IS NOT NULL AND cloudinary_public_id <> ''`),
        pool.query(`SELECT id, cloudinary_public_id AS pid, 'provider_credentials' AS tbl FROM provider_credentials WHERE cloudinary_public_id IS NOT NULL AND cloudinary_public_id <> ''`),
        pool.query(`SELECT id, cloudinary_public_id AS pid, 'patient_documents' AS tbl FROM patient_documents WHERE cloudinary_public_id IS NOT NULL AND cloudinary_public_id <> ''`),
      ]);

      const allEntries: Array<{ id: string; pid: string; tbl: string }> = [
        ...galleryRows.rows, ...docRows.rows, ...credRows.rows, ...patientDocRows.rows,
      ];

      if (!isCloudinaryConfigured()) {
        return res.json({
          scannedAt: new Date().toISOString(),
          cloudinaryConfigured: false,
          note: "Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET to enable live orphan detection.",
          dbEntriesWithPublicId: allEntries.length,
          orphans: [], deleted: 0,
        });
      }

      const CONCURRENCY = 10;
      const orphans: Array<{ id: string; publicId: string; table: string }> = [];
      for (let i = 0; i < allEntries.length; i += CONCURRENCY) {
        const batch = allEntries.slice(i, i + CONCURRENCY);
        await Promise.all(batch.map(async (entry) => {
          try {
            await (cloudinary as any).v2.api.resource(entry.pid);
          } catch (e: any) {
            if (e?.http_code === 404 || e?.error?.http_code === 404 || String(e?.message).includes("not found")) {
              orphans.push({ id: entry.id, publicId: entry.pid, table: entry.tbl });
            }
          }
        }));
      }

      let deletedCount = 0;
      if (doDelete && orphans.length > 0) {
        const byTable = orphans.reduce<Record<string, string[]>>((acc, o) => {
          (acc[o.table] = acc[o.table] ?? []).push(o.id);
          return acc;
        }, {});
        const colMap: Record<string, string> = {
          provider_gallery: "public_id",
          provider_documents: "cloudinary_public_id",
          provider_credentials: "cloudinary_public_id",
          patient_documents: "cloudinary_public_id",
        };
        for (const [tbl, ids] of Object.entries(byTable)) {
          if (!colMap[tbl]) continue;
          const r = await pool.query(`DELETE FROM ${tbl} WHERE id = ANY($1) RETURNING id`, [ids]);
          deletedCount += r.rowCount ?? 0;
        }
      }

      res.json({
        scannedAt: new Date().toISOString(),
        cloudinaryConfigured: true,
        dbEntriesWithPublicId: allEntries.length,
        orphanCount: orphans.length,
        orphans, deleted: deletedCount,
      });
    } catch (err: any) {
      console.error("[storage/scan-orphans]", err);
      res.status(500).json({ message: err?.message || "Scan failed" });
    }
  });

  // ── Admin privacy requests ────────────────────────────────────────────────
  app.get("/api/admin/privacy-requests", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const countryFilter = listingCountryFilter(req.user!, req.query as any);
      const params: any[] = [];
      let where = "WHERE 1=1";
      if (countryFilter) { params.push(countryFilter); where += ` AND pr.country_code = $${params.length}`; }
      const { status, requestType } = req.query as any;
      if (status) { params.push(status); where += ` AND pr.status = $${params.length}`; }
      if (requestType) { params.push(requestType); where += ` AND pr.request_type = $${params.length}`; }

      const result = await pool.query(
        `SELECT pr.id, pr.request_type, pr.status, pr.notes, pr.admin_notes,
                pr.country_code, pr.completed_at, pr.created_at, pr.updated_at,
                u.email AS user_email, u.first_name, u.last_name, u.role,
                au.email AS processed_by_email
         FROM privacy_requests pr
         JOIN users u ON u.id = pr.user_id
         LEFT JOIN users au ON au.id = pr.processed_by
         ${where}
         ORDER BY pr.created_at DESC LIMIT 200`,
        params,
      );
      return res.json({ total: result.rows.length, requests: result.rows });
    } catch (err: any) {
      return res.status(500).json({ message: "Failed to fetch privacy requests" });
    }
  });

  app.patch("/api/admin/privacy-requests/:id", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    const { id } = req.params;
    const adminId = req.user!.id;
    const { status, adminNotes } = req.body as { status: string; adminNotes?: string };
    const validStatuses = ["processing", "completed", "rejected"];
    if (!validStatuses.includes(status)) {
      return res.status(400).json({ message: "status must be one of: processing, completed, rejected" });
    }

    try {
      const existing = await pool.query(
        `SELECT pr.*, u.country_code AS user_country FROM privacy_requests pr
         JOIN users u ON u.id = pr.user_id WHERE pr.id = $1`,
        [id],
      );
      if (!existing.rows[0]) return res.status(404).json({ message: "Privacy request not found" });
      const request = existing.rows[0];
      if (!canAccessCountry(req.user!, request.country_code)) {
        return res.status(403).json({ message: "Access denied: cross-country privacy request" });
      }
      const completedAt = status === "completed" ? new Date() : null;
      const updated = await pool.query(
        `UPDATE privacy_requests
         SET status = $1, admin_notes = COALESCE($2, admin_notes), processed_by = $3,
             completed_at = COALESCE($4, completed_at), updated_at = NOW()
         WHERE id = $5 RETURNING *`,
        [status, adminNotes ?? null, adminId, completedAt, id],
      );
      await pool.query(
        `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, country_code)
         VALUES ($1, 'privacy_request_updated', 'privacy_request', $2, $3, $4)`,
        [adminId, id, JSON.stringify({ status, requestType: request.request_type, targetUserId: request.user_id }), request.country_code],
      );
      return res.json({ message: "Privacy request updated", request: updated.rows[0] });
    } catch (err: any) {
      return res.status(500).json({ message: "Failed to update privacy request" });
    }
  });

  // ── Compliance & Data Management Settings (per country: HU / IR) ──────────
  const complianceSettingsSchema = z.object({
    displayName: z.string().min(1).max(80).optional(),
    defaultLanguage: z.enum(["hu", "fa"]).optional(),
    regulatoryFramework: z.string().min(1).max(500).optional(),
    legalEntityName: z.string().min(1).max(200).optional(),
    legalAddress: z.string().max(400).nullable().optional(),
    registrationNumber: z.string().max(120).nullable().optional(),
    dpoName: z.string().max(160).nullable().optional(),
    privacyEmail: z.string().email().max(200).nullable().or(z.literal("")).optional(),
    supportEmail: z.string().email().max(200).nullable().or(z.literal("")).optional(),
    contactPhone: z.string().max(60).nullable().optional(),
    supervisoryAuthorityName: z.string().max(260).nullable().optional(),
    supervisoryAuthorityUrl: z.string().max(300).nullable().optional(),
    dataResidencyRegion: z.string().max(160).nullable().optional(),
    crossBorderTransferNote: z.string().max(1000).nullable().optional(),
    minimumLegalAge: z.coerce.number().int().min(13).max(25).optional(),
    cookieConsentMode: z.enum(["opt_in", "notice_only", "essential_only"]).optional(),
    cookieBannerEnabled: z.boolean().optional(),
    requiresExplicitHealthConsent: z.boolean().optional(),
    requireGuardianForMinors: z.boolean().optional(),
    deletionRequestSlaDays: z.coerce.number().int().min(1).max(180).optional(),
    exportRequestSlaDays: z.coerce.number().int().min(1).max(180).optional(),
    retainMedicalRecordsYears: z.coerce.number().int().min(1).max(100).optional(),
    retainInvoicesYears: z.coerce.number().int().min(1).max(30).optional(),
    retainAppointmentsYears: z.coerce.number().int().min(1).max(50).optional(),
    retainAuditLogsDays: z.coerce.number().int().min(30).max(3650).optional(),
    retainNotificationsDays: z.coerce.number().int().min(7).max(1825).optional(),
    retainSystemEventsDays: z.coerce.number().int().min(7).max(1825).optional(),
    inactiveAccountCleanupDays: z.coerce.number().int().min(30).max(3650).nullable().optional(),
    deletedAccountGraceDays: z.coerce.number().int().min(0).max(365).optional(),
    additionalNotes: z.string().max(2000).nullable().optional(),
  });

  app.get("/api/compliance/public/:countryCode", async (req, res: Response) => {
    try {
      const { normalizeComplianceCountry } = await import("../../../shared/legal-compliance");
      const { getComplianceCountrySettings, toPublicCompliancePayload } = await import("../../services/compliance-settings.service");
      const cc = normalizeComplianceCountry(req.params.countryCode) ?? "HU";
      const settings = await getComplianceCountrySettings(cc);
      res.json(toPublicCompliancePayload(settings));
    } catch (err: any) {
      console.error("[compliance/public]", err?.message);
      res.status(500).json({ message: "Failed to load compliance info" });
    }
  });

  app.get("/api/admin/compliance/settings", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const { normalizeComplianceCountry } = await import("../../../shared/legal-compliance");
      const { getAllComplianceCountrySettings } = await import("../../services/compliance-settings.service");
      const isGlobal = req.user?.role === "global_admin";
      const requested = normalizeComplianceCountry(typeof req.query.countryCode === "string" ? req.query.countryCode : undefined);
      const filterCountry = isGlobal ? requested : (normalizeComplianceCountry(req.user?.countryCode) ?? requested);
      const rows = await getAllComplianceCountrySettings(filterCountry);
      res.json(rows);
    } catch (err: any) {
      console.error("[admin/compliance/settings GET]", err?.message);
      res.status(500).json({ message: "Failed to load compliance settings" });
    }
  });

  app.put("/api/admin/compliance/settings/:countryCode", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const { normalizeComplianceCountry, sanitizeExternalUrl } = await import("../../../shared/legal-compliance");
      const { ensureLegalAndComplianceSchema } = await import("../../services/compliance-settings.service");
      const cc = normalizeComplianceCountry(req.params.countryCode);
      if (!cc) return res.status(400).json({ message: "countryCode must be HU or IR" });
      if (!canAccessCountry(req.user!, cc)) {
        return res.status(403).json({ message: "Access denied for this country" });
      }
      const data = complianceSettingsSchema.parse(req.body);
      await ensureLegalAndComplianceSchema();

      const sanitizedAuthUrl =
        data.supervisoryAuthorityUrl === undefined
          ? undefined
          : data.supervisoryAuthorityUrl === null || data.supervisoryAuthorityUrl.trim() === ""
            ? null
            : sanitizeExternalUrl(data.supervisoryAuthorityUrl);
      if (data.supervisoryAuthorityUrl && data.supervisoryAuthorityUrl.trim() !== "" && !sanitizedAuthUrl) {
        return res.status(400).json({ message: "Supervisory authority URL must start with https:// or http://" });
      }

      const map: Array<[keyof typeof data, string, any]> = [
        ["displayName", "display_name", data.displayName],
        ["defaultLanguage", "default_language", data.defaultLanguage],
        ["regulatoryFramework", "regulatory_framework", data.regulatoryFramework],
        ["legalEntityName", "legal_entity_name", data.legalEntityName],
        ["legalAddress", "legal_address", data.legalAddress === "" ? null : data.legalAddress],
        ["registrationNumber", "registration_number", data.registrationNumber === "" ? null : data.registrationNumber],
        ["dpoName", "dpo_name", data.dpoName === "" ? null : data.dpoName],
        ["privacyEmail", "privacy_email", data.privacyEmail === "" ? null : data.privacyEmail],
        ["supportEmail", "support_email", data.supportEmail === "" ? null : data.supportEmail],
        ["contactPhone", "contact_phone", data.contactPhone === "" ? null : data.contactPhone],
        ["supervisoryAuthorityName", "supervisory_authority_name", data.supervisoryAuthorityName === "" ? null : data.supervisoryAuthorityName],
        ["supervisoryAuthorityUrl", "supervisory_authority_url", sanitizedAuthUrl],
        ["dataResidencyRegion", "data_residency_region", data.dataResidencyRegion === "" ? null : data.dataResidencyRegion],
        ["crossBorderTransferNote", "cross_border_transfer_note", data.crossBorderTransferNote === "" ? null : data.crossBorderTransferNote],
        ["minimumLegalAge", "minimum_legal_age", data.minimumLegalAge],
        ["cookieConsentMode", "cookie_consent_mode", data.cookieConsentMode],
        ["cookieBannerEnabled", "cookie_banner_enabled", data.cookieBannerEnabled],
        ["requiresExplicitHealthConsent", "requires_explicit_health_consent", data.requiresExplicitHealthConsent],
        ["requireGuardianForMinors", "require_guardian_for_minors", data.requireGuardianForMinors],
        ["deletionRequestSlaDays", "deletion_request_sla_days", data.deletionRequestSlaDays],
        ["exportRequestSlaDays", "export_request_sla_days", data.exportRequestSlaDays],
        ["retainMedicalRecordsYears", "retain_medical_records_years", data.retainMedicalRecordsYears],
        ["retainInvoicesYears", "retain_invoices_years", data.retainInvoicesYears],
        ["retainAppointmentsYears", "retain_appointments_years", data.retainAppointmentsYears],
        ["retainAuditLogsDays", "retain_audit_logs_days", data.retainAuditLogsDays],
        ["retainNotificationsDays", "retain_notifications_days", data.retainNotificationsDays],
        ["retainSystemEventsDays", "retain_system_events_days", data.retainSystemEventsDays],
        ["inactiveAccountCleanupDays", "inactive_account_cleanup_days", data.inactiveAccountCleanupDays],
        ["deletedAccountGraceDays", "deleted_account_grace_days", data.deletedAccountGraceDays],
        ["additionalNotes", "additional_notes", data.additionalNotes === "" ? null : data.additionalNotes],
      ];

      const sets: string[] = [];
      const params: any[] = [];
      let p = 1;
      for (const [, col, val] of map) {
        if (val !== undefined) {
          sets.push(`${col} = $${p++}`);
          params.push(val);
        }
      }
      if (!sets.length) return res.status(400).json({ message: "No fields to update" });
      sets.push(`updated_by = $${p++}`);
      params.push(req.user!.id);
      sets.push(`updated_at = NOW()`);
      params.push(cc);

      const { rows } = await pool.query(
        `UPDATE compliance_country_settings SET ${sets.join(", ")} WHERE country_code = $${p} RETURNING *`,
        params,
      );
      if (!rows[0]) return res.status(404).json({ message: "Country settings not found" });

      pool.query(
        `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, ip_address, country_code)
         VALUES ($1, 'update', 'compliance_settings', $2, $3, $4, $5)`,
        [req.user!.id, cc, JSON.stringify({ updatedFields: Object.keys(data) }), req.ip ?? null, cc],
      ).catch(() => {});

      res.json(rows[0]);
    } catch (err: any) {
      if (err?.name === "ZodError") {
        return res.status(400).json({ message: "Validation failed", details: err.errors });
      }
      console.error("[admin/compliance/settings PUT]", err?.message);
      res.status(500).json({ message: "Failed to save compliance settings" });
    }
  });

  // ── Retention policy (live DB-backed per country) ─────────────────────────
  app.get("/api/admin/retention-policy", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const { normalizeComplianceCountry } = await import("../../../shared/legal-compliance");
      const { getAllComplianceCountrySettings } = await import("../../services/compliance-settings.service");
      const requested = normalizeComplianceCountry(typeof req.query.countryCode === "string" ? req.query.countryCode : undefined);
      const rows = await getAllComplianceCountrySettings(null);
      const byCountry: Record<string, any> = {};
      for (const r of rows) byCountry[r.country_code] = r;
      const active = (requested && byCountry[requested]) || byCountry.HU || rows[0];

      return res.json({
        canonical_currency: "USD",
        policy_version: "2.0",
        active_country: active?.country_code ?? "HU",
        last_reviewed: active?.updated_at ?? new Date().toISOString(),
        retention_windows: {
          medical_records:        { years: active?.retain_medical_records_years ?? 30, configurable_via: "Admin → Legal & Compliance → Country Compliance & Data" },
          invoices:               { years: active?.retain_invoices_years ?? 8, configurable_via: "Admin → Legal & Compliance → Country Compliance & Data" },
          appointments:           { years: active?.retain_appointments_years ?? 5, configurable_via: "Admin → Legal & Compliance → Country Compliance & Data" },
          user_notifications:     { days: active?.retain_notifications_days ?? Number(process.env.RETAIN_NOTIFICATIONS_DAYS || 90), configurable_via: "Admin → Legal & Compliance → Country Compliance & Data" },
          system_events:          { days: active?.retain_system_events_days ?? Number(process.env.RETAIN_SYSTEM_EVENTS_DAYS || 90), configurable_via: "Admin → Legal & Compliance → Country Compliance & Data" },
          audit_logs:             { days: active?.retain_audit_logs_days ?? Number(process.env.RETAIN_AUDIT_LOGS_DAYS || 365), configurable_via: "Admin → Legal & Compliance → Country Compliance & Data" },
          deleted_account_grace:  { days: active?.deleted_account_grace_days ?? 30, configurable_via: "Admin → Legal & Compliance → Country Compliance & Data" },
          inactive_account_cleanup: { days: active?.inactive_account_cleanup_days ?? null, configurable_via: "Admin → Legal & Compliance → Country Compliance & Data" },
          idempotency_keys:       { policy: "deleted when expires_at < NOW()", configurable_via: "not configurable — expiry set at creation time" },
          appointment_slot_holds: { policy: "deleted when expires_at < NOW()", configurable_via: "not configurable" },
        },
        countries: byCountry,
        cannot_be_deleted: [
          { table: "payments",            reason: "Financial records — required for accounting, tax compliance, and dispute resolution" },
          { table: "invoices",            reason: `Legal tax documents — ${byCountry.HU?.retain_invoices_years ?? 8}-year retention (HU) / ${byCountry.IR?.retain_invoices_years ?? 10}-year retention (IR)` },
          { table: "wallet_transactions", reason: "Financial ledger — needed for balance reconciliation and audit" },
          { table: "provider_earnings",   reason: "Payroll records — required for provider payout verification" },
          { table: "payout_requests",     reason: "Financial records — required for accounting" },
          { table: "appointment_events",  reason: "Medical safety audit trail — status transition log" },
          { table: "disputes",            reason: "Legal dispute record — needed for chargebacks and compliance" },
        ],
        soft_delete_behavior: {
          users: "PII anonymized (email → deleted+{id}@deleted.local, name/phone/address cleared). Row kept for foreign key integrity. isDeleted=true prevents login.",
          providers: "is_active=false on parent provider row. Future time slots removed. Past appointments preserved.",
          services: "is_active=false. Hidden from search. Historical appointment references preserved.",
        },
        deletion_request_sla_days: active?.deletion_request_sla_days ?? 30,
        export_request_sla_days: active?.export_request_sla_days ?? 30,
        note: "Member self-service export available at GET /api/patient/me/data-export. Deletion requests processed via /api/privacy/requests.",
      });
    } catch (err: any) {
      console.error("[admin/retention-policy]", err?.message);
      return res.status(500).json({ message: "Failed to load retention policy" });
    }
  });
}
