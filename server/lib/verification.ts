/**
 * verification.ts — single source of truth for provider document verification.
 *
 * Canonical document lifecycle:
 *   pending → under_review → approved | rejected | reupload_required | expired
 *
 * Exports:
 *   MANDATORY_DOC_TYPES       — four KYC docs required for approval
 *   CANONICAL_DOC_STATUSES    — only these values are stored in provider_documents
 *   normalizeDocStatus()      — maps legacy aliases to canonical form at boundaries
 *   recomputeProviderVerificationState() — atomic recompute of providers.status + is_verified
 */

import { pool } from "../db";
import { storage } from "../storage";

// ── Mandatory document types ───────────────────────────────────────────────────
export const MANDATORY_DOC_TYPES = [
  "id_card",
  "address_proof",
  "medical_license",
  "degree",
] as const;

export type MandatoryDocType = (typeof MANDATORY_DOC_TYPES)[number];

// ── Canonical document status set ─────────────────────────────────────────────
// All stored verification_status values MUST be one of these.
export const CANONICAL_DOC_STATUSES = [
  "pending",
  "under_review",
  "approved",
  "rejected",
  "reupload_required",
  "expired",
  "expiring_soon",
] as const;

export type CanonicalDocStatus = (typeof CANONICAL_DOC_STATUSES)[number];

// ── Status normalization ───────────────────────────────────────────────────────
// Maps legacy / alias values to their canonical form.
// Call this at every API boundary before writing to the DB.
// Never use legacy strings after this boundary — all downstream code uses canonical only.
const STATUS_ALIAS_MAP: Record<string, CanonicalDocStatus> = {
  // pending_review = waiting for admin review → canonical: under_review
  pending_review:      "under_review",
  verification_pending: "under_review",
  // reupload variants → canonical: reupload_required
  reupload_requested:  "reupload_required",
  // virtual state that should never be stored → treat as pending
  missing:             "pending",
};

export function normalizeDocStatus(status: string): CanonicalDocStatus {
  return (STATUS_ALIAS_MAP[status] ?? status) as CanonicalDocStatus;
}

// ── Provider state machine ────────────────────────────────────────────────────
// Provider statuses that can be automatically transitioned by document events.
// Terminal states (approved / rejected / suspended / deactivated) require a human admin.
const TRANSITIONABLE_PROVIDER_STATUSES = new Set([
  // Legacy aliases kept for backward-compat during migration window
  "pending",
  "pending_documents",
  "documents_pending",
  "pending_approval",
  "documents_verified",
  // Canonical names
  "submitted",
  "under_review",
  "action_required",
]);

/**
 * Atomically recomputes a provider's aggregate verification state after any
 * document status change.  This is the ONLY function that writes to
 * providers.status + providers.is_verified automatically.
 *
 * Transitions (only within TRANSITIONABLE_PROVIDER_STATUSES):
 *   ALL mandatory docs approved (unexpired) → under_review (is_verified stays false until finalize)
 *   ANY active doc rejected | reupload_required | expired → action_required (is_verified = false)
 */
export async function recomputeProviderVerificationState(
  providerId: string,
  performedByUserId: string,
  countryCode?: string | null,
): Promise<void> {
  // Fetch provider state + mandatory doc statuses in one round-trip
  const [providerRes, docsRes] = await Promise.all([
    pool.query<{ status: string; user_id: string; is_verified: boolean }>(
      `SELECT status, user_id, is_verified FROM providers WHERE id = $1`,
      [providerId],
    ),
    pool.query<{ document_type: string; verification_status: string; expiry_date: string | null }>(
      `SELECT document_type, verification_status, expiry_date
         FROM provider_documents
        WHERE provider_id = $1
          AND deleted_at IS NULL
        ORDER BY created_at DESC`,
      [providerId],
    ),
  ]);

  const provider = providerRes.rows[0];
  if (!provider) return;

  // Never auto-transition terminal states
  if (!TRANSITIONABLE_PROVIDER_STATUSES.has(provider.status)) return;

  // Keep only the newest active record per document_type so older rows never override fresh uploads
  const docMap = new Map<string, { status: string; expiryDate: string | null }>();
  for (const r of docsRes.rows) {
    if (!docMap.has(r.document_type)) {
      docMap.set(r.document_type, {
        status: normalizeDocStatus(r.verification_status),
        expiryDate: r.expiry_date ?? null,
      });
    }
  }

  const todayYmd = new Date().toISOString().slice(0, 10);
  const isDocExpired = (entry?: { status: string; expiryDate: string | null }): boolean => {
    if (!entry) return false;
    if (entry.status === "expired") return true;
    if (entry.status === "approved" && entry.expiryDate) {
      const m = String(entry.expiryDate).trim().match(/^(\d{4}-\d{2}-\d{2})/);
      if (m && m[1] < todayYmd) return true;
    }
    return false;
  };

  const allApproved = MANDATORY_DOC_TYPES.every((t) => {
    const entry = docMap.get(t);
    return entry?.status === "approved" && !isDocExpired(entry);
  });
  const anyActionRequired = Array.from(docMap.values()).some((entry) => {
    return entry.status === "rejected" || entry.status === "reupload_required" || isDocExpired(entry);
  });

  // Canonical target is "under_review" — also guard legacy value "documents_verified"
  if (allApproved && provider.status !== "under_review" && provider.status !== "documents_verified") {
    // Use a transaction so status + is_verified update atomically
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `UPDATE providers
            SET status = 'under_review',
                is_verified = false,   -- finalize-verification sets this to true
                updated_at = NOW()
          WHERE id = $1`,
        [providerId],
      );
      await client.query("COMMIT");
    } catch (txErr) {
      await client.query("ROLLBACK");
      throw txErr;
    } finally {
      client.release();
    }

    pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, country_code)
       VALUES ($1, 'provider_documents_verified', 'provider', $2, $3, $4)`,
      [
        performedByUserId,
        providerId,
        JSON.stringify({ trigger: "auto_all_mandatory_docs_approved" }),
        countryCode ?? null,
      ],
    ).catch(() => {});

    if (provider.user_id) {
      storage.createUserNotification({
        userId:  provider.user_id,
        title:   "Documents Verified ✓",
        message: "All required documents have been approved. Your profile is now under final compliance review.",
        type:    "document_status",
        data:    JSON.stringify({ providerId, autoAdvanced: true }),
      }).catch(() => {});
    }
    return;
  }

  if (anyActionRequired && provider.status !== "action_required") {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `UPDATE providers
            SET status = 'action_required',
                is_verified = false,
                updated_at = NOW()
          WHERE id = $1`,
        [providerId],
      );
      await client.query("COMMIT");
    } catch (txErr) {
      await client.query("ROLLBACK");
      throw txErr;
    } finally {
      client.release();
    }

    pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, country_code)
       VALUES ($1, 'provider_action_required', 'provider', $2, $3, $4)`,
      [
        performedByUserId,
        providerId,
        JSON.stringify({ trigger: "auto_mandatory_doc_needs_action" }),
        countryCode ?? null,
      ],
    ).catch(() => {});

    if (provider.user_id) {
      storage.createUserNotification({
        userId:  provider.user_id,
        title:   "Action Required",
        message: "One or more required documents need attention. Please re-upload the flagged documents.",
        type:    "document_status",
        data:    JSON.stringify({ providerId }),
      }).catch(() => {});
    }
  }
}

// ── Provider verification lifecycle notifications (in-app + email) ────────────
export type ProviderVerificationEvent =
  | "document_approved"
  | "document_rejected"
  | "document_reupload_required"
  | "provider_approved"
  | "provider_rejected"
  | "changes_requested"
  | "reverification_requested"
  | "verification_reset"
  | "documents_requested";

export interface ProviderVerificationNotifyOpts {
  providerId: string;
  userId?: string | null;
  event: ProviderVerificationEvent;
  documentId?: string | null;
  documentType?: string | null;
  documentTypes?: string[] | null;
  reason?: string | null;
}

function humanizeDocType(raw?: string | null): string {
  if (!raw) return "document";
  const labels: Record<string, string> = {
    id_card: "Government-Issued Photo ID",
    medical_license: "Medical / Professional Practising Licence",
    degree: "Primary Medical Degree / Qualification",
    address_proof: "Proof of Residential Address",
    insurance: "Professional Indemnity Insurance",
    specialization_certificate: "Specialisation / Board Certification",
    certificate_of_good_standing: "Certificate of Good Standing",
    facility_operating_license: "Facility Operating Licence",
    business_registration: "Business Registration Certificate",
    tax_identification: "Tax Identification Proof",
    police_clearance: "Police Clearance Certificate",
    professional_certificate: "Professional Certificate",
    education_certificate: "Education / Qualification Certificate",
    membership: "Professional Membership Certificate",
    other: "Additional Document",
  };
  return labels[raw] || raw.replace(/_/g, " ");
}

function getAppBaseUrl(): string {
  return (process.env.APP_URL || "").trim().replace(/\/+$/, "");
}

/**
 * Sends BOTH an in-app notification (with real-time WebSocket unread-count push)
 * and a transactional HTML email for provider document & verification events.
 * Never throws — safe to call inside route handlers without blocking responses.
 */
export async function notifyProviderVerificationEvent(
  opts: ProviderVerificationNotifyOpts,
): Promise<void> {
  try {
    const { db } = await import("../db");
    const { users, notificationDeliveryLogs } = await import("@shared/schema");
    const { eq } = await import("drizzle-orm");
    const { sendEmail } = await import("../services/channels/email");
    const { renderEvent } = await import("../services/email/templates");
    const { normalizeLang } = await import("../services/i18n");

    let targetUserId = opts.userId || null;
    if (!targetUserId) {
      const provRes = await pool.query<{ user_id: string }>(
        `SELECT user_id FROM providers WHERE id = $1 LIMIT 1`,
        [opts.providerId],
      );
      targetUserId = provRes.rows[0]?.user_id || null;
    }
    if (!targetUserId) return;

    const user = await db
      .select()
      .from(users)
      .where(eq(users.id, targetUserId))
      .limit(1)
      .then((r) => r[0]);
    if (!user) return;

    const docLabel = humanizeDocType(opts.documentType);
    const cleanReason = opts.reason?.trim() || null;
    const requestedList = Array.isArray(opts.documentTypes) && opts.documentTypes.length > 0
      ? opts.documentTypes.map((t) => humanizeDocType(t)).join(", ")
      : null;

    const baseUrl = getAppBaseUrl();
    const dashboardUrl = baseUrl ? `${baseUrl}/provider/dashboard` : "/provider/dashboard";
    const docsUrl = baseUrl
      ? `${baseUrl}/provider/dashboard?tab=profile&section=verification`
      : "/provider/dashboard?tab=profile&section=verification";

    let title: string;
    let message: string;
    let notifType: string;
    let subject: string;
    let ctaLabel: string;
    let ctaUrl: string;
    const details: Array<{ label: string; value: string }> = [];

    switch (opts.event) {
      case "document_approved":
        title = "Document Approved ✓";
        message = `Your ${docLabel} has been reviewed and approved.`;
        notifType = "document_status";
        subject = `Document Approved: ${docLabel}`;
        ctaLabel = "View Your Documents";
        ctaUrl = docsUrl;
        details.push({ label: "Document", value: docLabel });
        details.push({ label: "Status", value: "Approved" });
        if (cleanReason) details.push({ label: "Note", value: cleanReason });
        break;

      case "document_rejected":
        title = "Document Rejected";
        message = `Your ${docLabel} was rejected.${cleanReason ? ` Reason: ${cleanReason}` : " Please review and upload a valid copy."}`;
        notifType = "document_status";
        subject = `Action Required — Document Rejected: ${docLabel}`;
        ctaLabel = "Review & Upload Document";
        ctaUrl = docsUrl;
        details.push({ label: "Document", value: docLabel });
        details.push({ label: "Status", value: "Rejected" });
        if (cleanReason) details.push({ label: "Reason", value: cleanReason });
        break;

      case "document_reupload_required":
        title = "Document Re-upload Required";
        message = `Please re-upload your ${docLabel}.${cleanReason ? ` Instructions: ${cleanReason}` : ""}`;
        notifType = "document_status";
        subject = `Re-upload Required: ${docLabel}`;
        ctaLabel = "Upload Updated Document";
        ctaUrl = docsUrl;
        details.push({ label: "Document", value: docLabel });
        details.push({ label: "Status", value: "Re-upload Required" });
        if (cleanReason) details.push({ label: "Instructions", value: cleanReason });
        break;

      case "provider_approved":
        title = "Provider Application Approved ✓";
        message = "Congratulations! Your provider account has been approved. You can now publish services and accept member bookings.";
        notifType = "provider_approved";
        subject = "Congratulations! Your Provider Account Is Approved";
        ctaLabel = "Open Provider Dashboard";
        ctaUrl = dashboardUrl;
        details.push({ label: "Account Status", value: "Approved & Verified" });
        break;

      case "provider_rejected":
        title = "Provider Application Not Approved";
        message = `Your provider application was not approved.${cleanReason ? ` Reason: ${cleanReason}` : ""}`;
        notifType = "provider_rejected";
        subject = "Update on Your Provider Application";
        ctaLabel = "Review Your Profile";
        ctaUrl = docsUrl;
        details.push({ label: "Account Status", value: "Not Approved" });
        if (cleanReason) details.push({ label: "Reason", value: cleanReason });
        break;

      case "changes_requested":
        title = "Profile Changes Requested";
        message = cleanReason
          ? `An administrator has requested changes to your profile: ${cleanReason}`
          : "An administrator has requested changes to your profile. Please log in to review and update.";
        notifType = "document_status";
        subject = "Action Required — Profile Changes Requested";
        ctaLabel = "Update Your Profile";
        ctaUrl = docsUrl;
        details.push({ label: "Status", value: "Action Required" });
        if (cleanReason) details.push({ label: "Requested Changes", value: cleanReason });
        break;

      case "reverification_requested":
        title = "Re-verification Requested";
        message = cleanReason
          ? `Our compliance team has requested re-verification of your account: ${cleanReason}`
          : "Our compliance team has requested re-verification of your account and documents. Please review and update your submissions.";
        notifType = "document_status";
        subject = "Action Required — Account Re-verification Requested";
        ctaLabel = "Complete Re-verification";
        ctaUrl = docsUrl;
        details.push({ label: "Status", value: "Re-verification Required" });
        if (cleanReason) details.push({ label: "Reason / Instructions", value: cleanReason });
        break;

      case "verification_reset":
        title = "Verification Status Reset";
        message = cleanReason
          ? `Your verification has been reset. Reason: ${cleanReason} All documents will be reviewed again.`
          : "Your verification has been reset. All submitted documents have been returned to pending review.";
        notifType = "document_status";
        subject = "Your Provider Verification Has Been Reset";
        ctaLabel = "Check Verification Status";
        ctaUrl = docsUrl;
        details.push({ label: "Status", value: "Pending Review" });
        if (cleanReason) details.push({ label: "Note", value: cleanReason });
        break;

      case "documents_requested":
        title = "Documents Required";
        message = cleanReason
          ? `${cleanReason}${requestedList ? ` Please upload: ${requestedList}.` : ""}`
          : `Please upload the following documents to continue verification: ${requestedList || "additional documents"}.`;
        notifType = "document_status";
        subject = "Action Required — Additional Documents Requested";
        ctaLabel = "Upload Documents";
        ctaUrl = docsUrl;
        if (requestedList) details.push({ label: "Requested Documents", value: requestedList });
        if (cleanReason) details.push({ label: "Instructions", value: cleanReason });
        break;
    }

    const eventData = {
      providerId: opts.providerId,
      event: opts.event,
      docId: opts.documentId ?? null,
      documentType: opts.documentType ?? null,
      documentTypes: opts.documentTypes ?? null,
      reason: cleanReason,
      link: "/provider/dashboard?tab=profile&section=verification",
    };

    // 1. In-app notification + live WebSocket unread-count signal
    try {
      await storage.createUserNotification({
        userId: targetUserId,
        title,
        message,
        type: notifType,
        data: JSON.stringify(eventData),
      });
      await db.insert(notificationDeliveryLogs).values({
        userId: targetUserId,
        eventKey: opts.event,
        channel: "in_app",
        status: "sent",
      }).catch(() => {});
      try {
        const { pushToUser } = await import("../chat/ws");
        pushToUser(targetUserId, { type: "notification:count_changed" });
      } catch {}
    } catch (inAppErr: any) {
      await db.insert(notificationDeliveryLogs).values({
        userId: targetUserId,
        eventKey: opts.event,
        channel: "in_app",
        status: "failed",
        errorMessage: inAppErr?.message,
      }).catch(() => {});
    }

    // 2. Email notification (mandatory compliance message — ignores marketing toggles)
    if (user.email) {
      try {
        const lang = normalizeLang(user.languagePreference);
        const greetingName = [user.firstName, user.lastName].filter(Boolean).join(" ").trim();
        const intro = greetingName ? `Hello ${greetingName},\n\n${message}` : message;
        const html = renderEvent({
          lang,
          headingKey: opts.event,
          heading: title,
          intro,
          details,
          cta: { label: ctaLabel, url: ctaUrl },
        });
        const r = await sendEmail({ to: user.email, subject, html });
        await db.insert(notificationDeliveryLogs).values({
          userId: targetUserId,
          eventKey: opts.event,
          channel: "email",
          status: r.status,
          externalId: r.externalId,
          errorMessage: r.error,
        }).catch(() => {});
      } catch (emailErr: any) {
        await db.insert(notificationDeliveryLogs).values({
          userId: targetUserId,
          eventKey: opts.event,
          channel: "email",
          status: "failed",
          errorMessage: emailErr?.message,
        }).catch(() => {});
      }
    }
  } catch (err) {
    console.warn("[verification-notify] error (non-fatal):", (err as Error)?.message);
  }
}
