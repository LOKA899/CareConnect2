/**
 * Shared route helpers — extracted from server/routes.ts
 *
 * Contains:
 *  - Email (resend + sendAppointmentEmail)
 *  - Crypto (hashOtp, hashToken, generateOtp, OTP_COOLDOWN)
 *  - Referral program (REFERRAL_* constants + maybeQualifyReferralForAppointment)
 *  - Waitlist fan-out (WAITLIST_NOTIFY_FANOUT + notifyWaitlistForFreedSlot)
 *  - Admin notifications (fireAdminNotification)
 */

import { createHash } from "crypto";
import { Resend } from "resend";
import { storage } from "../../storage";
import { pool } from "../../db";
import { dispatchNotification } from "../../services/notification-dispatcher";
import { trackEvent } from "../../services/analyticsTracker";
import { formatLocal } from "../../services/currency";
import { renderEvent } from "../../services/email/templates";
import { normalizeLang, t, type Lang } from "../../services/i18n";
import { localizeDisplayName, localizePlace } from "@shared/display-localization";
import { localizeMedicalTermServer } from "../../services/i18n-medical-catalog";

// ── Email ──────────────────────────────────────────────────────────────────
export const resend = process.env.RESEND_API_KEY
  ? new Resend(process.env.RESEND_API_KEY)
  : null;
export const FROM_EMAIL = "GoldenLife <no-reply@goldenlife.health>";

export async function sendAppointmentEmail(opts: {
  to: string;
  subject: string;
  heading: string;
  intro: string;
    details: { label: string; value: string; labelKey?: string }[];
  cta?: string;
  lang?: Lang | string | null;
  subjectKey?: string;
  headingKey?: string;
  introKey?: string;
  variables?: Record<string, unknown>;
  ctaKey?: string;
  notes?: string[];
  attachments?: Array<{ filename: string; content: any; contentType?: string }>;
}) {
  if (!resend) return;
  try {
    const recipient = await storage.getUserByEmail(opts.to).catch(() => undefined);
    const lang = normalizeLang(recipient?.languagePreference || opts.lang);
    const variables = opts.variables ?? {};
    const detailLabelKeys: Record<string, string> = {
      Date: "label.date",
      Time: "label.time",
      Provider: "label.provider",
      Service: "label.service",
      Amount: "label.amount",
      Method: "label.method",
      "Cancelled by": "label.cancelled_by",
      Refund: "label.refund",
      Invoice: "label.invoice",
      "Reference #": "label.reference",
      "Visit Type": "label.visit_type",
      "Visit Address": "label.visit_address",
      "Clinic Address": "label.clinic_address",
      "Member Name": "label.member_name",
      "Member Phone": "label.member_phone",
      "Member Address": "label.member_address",
      Address: "label.address",
      "Payment Method": "label.payment_method",
      "Payment Status": "label.payment_status",
      "Provider Gross Earnings": "label.provider_gross",
      "Provider-side Commission": "label.provider_commission",
      "Provider Net Earnings": "label.provider_net",
      "Platform fee": "invoice.platform_fee",
      "Promo discount": "invoice.promo_discount",
      "Membership discount": "invoice.member_discount",
      "Wallet credits": "invoice.wallet_credits",
      "Service tax": "label.service_tax",
      "Platform tax": "label.platform_tax",
      "Total tax": "invoice.total_tax",
      Duration: "label.duration",
      Price: "label.price",
      Reason: "label.reason",
    };
    const localizedLabel = (label: string): string => {
      const requested = label.match(/^Requested\s+(.+)$/i);
      if (requested) {
        return `${t("label.requested", lang)} ${localizedLabel(requested[1])}`;
      }
      const fieldLabels: Record<string, string> = {
        Category: "label.category",
        "Sub-Category": "label.subcategory",
        Specialization: "label.specialization",
        "Display Title": "label.display_title",
        Name: "label.name",
        Description: "label.description",
        "First Name": "label.first_name",
        "Last Name": "label.last_name",
        Phone: "label.phone",
        Email: "label.email",
        City: "label.city",
        Country: "label.country",
        "Clinic Name": "label.clinic_name",
        Bio: "label.bio",
        Timezone: "label.timezone",
        Currency: "label.currency",
        "Sub Service Id": "label.subservice_id",
        "Home Visit Fee": "label.home_visit_fee",
        "Clinic Fee": "label.clinic_fee",
        "Telemedicine Fee": "label.telemedicine_fee",
        "Emergency Fee": "label.emergency_fee",
        "Deposit Amount": "label.deposit_amount",
        "Enable Deposit": "label.enable_deposit",
        "Location Mode": "label.location_mode",
        "Buffer Before": "label.buffer_before",
        "Buffer After": "label.buffer_after",
        "Availability Hours": "label.availability_hours",
        "Time Slot Length": "label.time_slot_length",
        "Hide Price": "label.hide_price",
        "Hide Duration": "label.hide_duration",
      };
      return detailLabelKeys[label]
        ? t(detailLabelKeys[label], lang)
        : fieldLabels[label]
        ? t(fieldLabels[label], lang)
        : label;
    };
    const localizedValue = (label: string, value: string): string => {
      const raw = String(value);
      const normalized = raw.toLowerCase().replace(/[_-]+/g, " ").trim();
      if (label === "Visit Type") {
        if (normalized.includes("home")) return t("label.home_visit", lang);
        if (normalized.includes("clinic")) return t("label.clinic_visit", lang);
        if (normalized.includes("online")) return t("label.online_consultation", lang);
      }
      if (label === "Payment Method" || label === "Method") {
        const methodKey = `method.${normalized.replace(/\s+/g, "_")}`;
        const tr = t(methodKey, lang);
        return tr !== methodKey ? tr : raw;
      }
      if (label === "Payment Status" || label === "Status") {
        const statusKey = `status.${normalized.replace(/\s+/g, "_")}`;
        const tr = t(statusKey, lang);
        return tr !== statusKey ? tr : raw;
      }
      if (label === "Provider" || label === "Member Name" || label === "Name") {
        return localizeDisplayName(raw, lang);
      }
      if (
        label === "Service" ||
        label === "Category" ||
        label === "Sub-Category" ||
        label === "Specialization" ||
        label === "Display Title"
      ) {
        const term = localizeMedicalTermServer(raw, lang);
        return term !== raw ? term : (lang === "fa" ? localizeDisplayName(raw, lang) : raw);
      }
      if (label === "Clinic Name") {
        return localizeDisplayName(raw, lang);
      }
      if (label === "Clinic Address" || label === "Visit Address" || label === "Member Address" || label === "Address" || label === "City" || label === "Country") {
        return localizePlace(raw, lang);
      }
      if (label === "Location Mode") {
        if (normalized.includes("home")) return t("label.home_visit", lang);
        if (normalized.includes("clinic")) return t("label.clinic_visit", lang);
        if (normalized.includes("online") || normalized.includes("telemedicine")) {
          return t("label.online_consultation", lang);
        }
      }
      if (normalized === "true" || normalized === "false") {
        return t(`value.${normalized}`, lang);
      }
      if (/^\d+\s+min(?:ute)?s?$/i.test(raw)) {
        return t("label.minutes", lang, { count: raw.match(/^\d+/)?.[0] });
      }
      if (raw === "Online (link will be shared)") return t("value.online_link", lang);
      if (raw === "Member will provide address") return t("value.member_address_pending", lang);
      return raw;
    };
    const html = renderEvent({
      lang,
      headingKey: opts.headingKey || "appt.confirm.heading",
      heading: opts.headingKey ? undefined : opts.heading,
      introKey: opts.introKey,
      intro: opts.introKey ? undefined : opts.intro,
      variables,
      details: opts.details.map((detail) => ({
        ...detail,
        label: detail.labelKey ? t(detail.labelKey, lang) : localizedLabel(detail.label),
        value: localizedValue(detail.label, detail.value),
      })),
      cta: opts.cta || opts.ctaKey
        ? { label: opts.ctaKey ? t(opts.ctaKey, lang, variables) : opts.cta! }
        : undefined,
      notes: opts.notes,
    });
    const result = await import("../../services/channels/email").then(({ sendEmail }) =>
      sendEmail({
      to: opts.to,
        subject: opts.subjectKey ? t(opts.subjectKey, lang, variables) : opts.subject,
        html,
        attachments: opts.attachments as any,
      }),
    );
    if (result.status === "failed") {
      console.error(`Failed to send "${opts.subject}" email:`, result.error);
    }
  } catch (err) {
    console.error(`Failed to send "${opts.subject}" email:`, err);
  }
}

// ── Crypto helpers ─────────────────────────────────────────────────────────
export const hashOtp   = (otp: string) => createHash("sha256").update(otp).digest("hex");
export const hashToken = (raw: string) => createHash("sha256").update(raw).digest("hex");
export const generateOtp = () =>
  Math.floor(100000 + Math.random() * 900000).toString();

export const OTP_COOLDOWN = 60 * 1000; // 60 s — also enforced DB-side

// ── Referral program ───────────────────────────────────────────────────────
export const REFERRAL_REFERRER_REWARD = Number(
  process.env.REFERRAL_REFERRER_REWARD || 5
);
export const REFERRAL_REFERRED_REWARD = Number(
  process.env.REFERRAL_REFERRED_REWARD || 5
);
export const REFERRAL_REWARD_CURRENCY =
  process.env.REFERRAL_REWARD_CURRENCY || "USD";

/**
 * Promote a pending referral to "qualified" when the referred patient
 * finishes their first paid appointment, and credit both wallets.
 * Safe to call multiple times — guarded by status='pending' in the UPDATE.
 */
export async function maybeQualifyReferralForAppointment(
  appt: any
): Promise<void> {
  if (!appt?.patientId || !appt?.id) return;
  const referral = await storage.getReferralByReferredUser(appt.patientId);
  if (!referral || referral.status !== "pending") return;

  const updated = await storage.qualifyReferral(appt.patientId, {
    appointmentId: appt.id,
    rewardAmount: REFERRAL_REFERRER_REWARD,
    rewardCurrency: REFERRAL_REWARD_CURRENCY,
  });
  if (!updated || updated.status !== "qualified") return;

  const tasks: Promise<any>[] = [];
  if (REFERRAL_REFERRER_REWARD > 0) {
    tasks.push(
      storage
        .topUpWallet(referral.referrerUserId, REFERRAL_REFERRER_REWARD, {
          description: "Referral reward — friend completed first appointment",
          referenceType: "referral",
          referenceId: referral.id,
          idempotencyKey: `referral-referrer:${referral.id}`,
        })
        .catch((e) =>
          console.error("[referral] referrer credit failed:", e?.message)
        )
    );
    tasks.push(
      storage
        .createUserNotification({
          userId: referral.referrerUserId,
          type: "wallet",
          title: "Referral reward earned",
          message: `Your friend just completed their first appointment! ${formatLocal(REFERRAL_REFERRER_REWARD, REFERRAL_REWARD_CURRENCY)} has been credited to your wallet.`,
          data: JSON.stringify({
            _eventKey: "referral.reward_earned",
            formattedAmount: formatLocal(REFERRAL_REFERRER_REWARD, REFERRAL_REWARD_CURRENCY),
          }),
          isRead: false,
        } as any)
        .catch(() => {})
    );
  }
  if (REFERRAL_REFERRED_REWARD > 0) {
    tasks.push(
      storage
        .topUpWallet(appt.patientId, REFERRAL_REFERRED_REWARD, {
          description: "Welcome bonus — referred by a friend",
          referenceType: "referral",
          referenceId: referral.id,
          idempotencyKey: `referral-referred:${referral.id}`,
        })
        .catch((e) =>
          console.error("[referral] referred credit failed:", e?.message)
        )
    );
    tasks.push(
      storage
        .createUserNotification({
          userId: appt.patientId,
          type: "wallet",
          title: "Welcome bonus credited",
          message: `Thanks for joining! ${formatLocal(REFERRAL_REFERRED_REWARD, REFERRAL_REWARD_CURRENCY)} has been credited to your wallet as a referral bonus.`,
          data: JSON.stringify({
            _eventKey: "referral.welcome_bonus",
            formattedAmount: formatLocal(REFERRAL_REFERRED_REWARD, REFERRAL_REWARD_CURRENCY),
          }),
          isRead: false,
        } as any)
        .catch(() => {})
    );
  }
  await Promise.all(tasks);

  // Analytics + admin notification (fire-and-forget, never block the caller)
  trackEvent({
    eventType: "referral_converted",
    userId: appt.patientId,
    metadata: {
      referralId: referral.id,
      referrerUserId: referral.referrerUserId,
      appointmentId: appt.id,
      referrerReward: REFERRAL_REFERRER_REWARD,
      referredReward: REFERRAL_REFERRED_REWARD,
      currency: REFERRAL_REWARD_CURRENCY,
    },
  }).catch(() => {});

  fireAdminNotification(
    "referral_qualified",
    "Referral converted",
    `A referred patient completed their first appointment. Referrer credited ${REFERRAL_REWARD_CURRENCY} ${REFERRAL_REFERRER_REWARD}, referred patient credited ${REFERRAL_REWARD_CURRENCY} ${REFERRAL_REFERRED_REWARD}.`,
    {
      severity: "info",
      metadata: {
        referralId: referral.id,
        referrerUserId: referral.referrerUserId,
        referredUserId: appt.patientId,
        appointmentId: appt.id,
      },
    }
  ).catch(() => {});
}

// ── Waitlist fan-out ───────────────────────────────────────────────────────
export const WAITLIST_NOTIFY_FANOUT = Number(
  process.env.WAITLIST_NOTIFY_FANOUT || 3
);

/**
 * Notify up to WAITLIST_NOTIFY_FANOUT patients when a slot is freed.
 * Each notified entry is marked status='notified' to prevent duplicate pings.
 */
export async function notifyWaitlistForFreedSlot(opts: {
  providerId: string;
  date: string;
  startTime: string;
  endTime: string;
}): Promise<number> {
  try {
    const off = await storage.isProviderOnTimeOff(opts.providerId, opts.date);
    if (off) return 0;
  } catch {
    /* non-fatal */
  }

  const matches = await storage.getActiveWaitlistEntries({
    providerId: opts.providerId,
    date: opts.date,
    slotStartTime: opts.startTime,
    limit: WAITLIST_NOTIFY_FANOUT,
  });
  if (!matches.length) return 0;

  const providerRow = await storage.getProvider(opts.providerId).catch(() => null);
  const providerName =
    (providerRow as any)?.businessName || "your preferred provider";

  let sent = 0;
  for (const entry of matches) {
    try {
      await dispatchNotification({
        userId: entry.patientId,
        eventKey: "waitlist.slot_available",
        title: `A slot just opened with ${providerName}`,
        body: `Good news — a slot you were waiting for is now available on ${opts.date} at ${opts.startTime}. Tap to book before someone else grabs it.`,
        data: {
          providerId: opts.providerId,
          date: opts.date,
          startTime: opts.startTime,
          endTime: opts.endTime,
          waitlistEntryId: entry.id,
        },
      });
      await storage.updateWaitlistEntry(entry.id, {
        status: "notified",
        notifiedAt: new Date(),
      } as any);
      sent++;
    } catch (e) {
      console.error("[waitlist] notify failed for entry", entry.id, e);
    }
  }

  if (sent > 0) {
    trackEvent({
      eventType: "waitlist_fulfilled",
      providerId: opts.providerId,
      metadata: { notified: sent, date: opts.date, startTime: opts.startTime },
    }).catch(() => {});
  }

  return sent;
}

// ── Admin notification helper ──────────────────────────────────────────────
// Fire-and-forget: inserts a row into admin_notifications without blocking
// the request. Wrapped in try/catch so transient DB issues never surface.
export async function fireAdminNotification(
  type: string,
  title: string,
  message: string,
  opts: {
    providerId?: string | null;
    providerName?: string | null;
    countryCode?: string | null;
    severity?: "info" | "warning" | "critical";
    actionType?: string;
    metadata?: Record<string, unknown>;
  } = {}
): Promise<void> {
  try {
    await pool.query(
      `INSERT INTO admin_notifications
         (type, severity, title, message, provider_id, provider_name, country_code, action_type, metadata)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        type,
        opts.severity ?? "info",
        title,
        message,
        opts.providerId ?? null,
        opts.providerName ?? null,
        opts.countryCode ?? null,
        opts.actionType ?? type,
        opts.metadata ? JSON.stringify(opts.metadata) : null,
      ]
    );
  } catch (err: any) {
    console.warn("[admin-notif]", err.message);
  }
}
