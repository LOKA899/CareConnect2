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
import {
  formatLocalizedDate,
  localizeEmailDetailLabel,
  localizeEmailDetailValue,
  normalizeLang,
  t,
  type Lang,
} from "../../services/i18n";
import { localizeDisplayName } from "@shared/display-localization";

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
    const rawVars = opts.variables ?? {};
    const variables: Record<string, unknown> = {
      ...rawVars,
      ...(rawVars.providerName ? { providerName: localizeDisplayName(String(rawVars.providerName), lang) } : {}),
      ...(rawVars.provider ? { provider: localizeDisplayName(String(rawVars.provider), lang) } : {}),
      ...(rawVars.name ? { name: localizeDisplayName(String(rawVars.name), lang) } : {}),
      ...(typeof rawVars.date === "string" && /^\d{4}-\d{2}-\d{2}/.test(rawVars.date.trim())
        ? { date: formatLocalizedDate(rawVars.date.trim(), lang) }
        : {}),
      ...(typeof rawVars.dueDate === "string" && /^\d{4}-\d{2}-\d{2}/.test(rawVars.dueDate.trim())
        ? { dueDate: formatLocalizedDate(rawVars.dueDate.trim(), lang) }
        : {}),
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
        label: localizeEmailDetailLabel(detail.label, detail.labelKey, lang),
        value: localizeEmailDetailValue(detail.label, detail.value, detail.labelKey, lang),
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

export async function getReferralConfig(): Promise<{
  enabled: boolean;
  referrerReward: number;
  referredReward: number;
  rewardCurrency: string;
}> {
  try {
    const q = await pool.query(
      `SELECT key, value FROM platform_settings WHERE category = 'referrals'`
    );
    const map = new Map(q.rows.map((r: any) => [r.key, r.value]));
    return {
      enabled: map.has("referral_program_enabled")
        ? map.get("referral_program_enabled") === "true"
        : true,
      referrerReward: Number(
        map.get("referral_referrer_reward") ?? REFERRAL_REFERRER_REWARD
      ),
      referredReward: Number(
        map.get("referral_referred_reward") ?? REFERRAL_REFERRED_REWARD
      ),
      rewardCurrency:
        map.get("referral_reward_currency") || REFERRAL_REWARD_CURRENCY,
    };
  } catch {
    return {
      enabled: true,
      referrerReward: REFERRAL_REFERRER_REWARD,
      referredReward: REFERRAL_REFERRED_REWARD,
      rewardCurrency: REFERRAL_REWARD_CURRENCY,
    };
  }
}

/**
 * Promote a pending referral to "qualified" when the referred patient
 * finishes their first paid appointment, and credit both wallets.
 * Safe to call multiple times — guarded by status='pending' in the UPDATE.
 */
export async function maybeQualifyReferralForAppointment(
  appt: any
): Promise<void> {
  if (!appt?.patientId || !appt?.id) return;
  const cfg = await getReferralConfig();
  if (!cfg.enabled) return;

  const referral = await storage.getReferralByReferredUser(appt.patientId);
  if (!referral || referral.status !== "pending") return;

  const updated = await storage.qualifyReferral(appt.patientId, {
    appointmentId: appt.id,
    rewardAmount: cfg.referrerReward,
    rewardCurrency: cfg.rewardCurrency,
  });
  if (!updated || updated.status !== "qualified") return;

  const tasks: Promise<any>[] = [];
  if (cfg.referrerReward > 0) {
    tasks.push(
      storage
        .topUpWallet(referral.referrerUserId, cfg.referrerReward, {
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
          message: `Your friend just completed their first appointment! ${formatLocal(cfg.referrerReward, cfg.rewardCurrency)} has been credited to your wallet.`,
          data: JSON.stringify({
            _eventKey: "referral.reward_earned",
            formattedAmount: formatLocal(cfg.referrerReward, cfg.rewardCurrency),
          }),
          isRead: false,
        } as any)
        .catch(() => {})
    );
  }
  if (cfg.referredReward > 0) {
    tasks.push(
      storage
        .topUpWallet(appt.patientId, cfg.referredReward, {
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
          message: `Thanks for joining! ${formatLocal(cfg.referredReward, cfg.rewardCurrency)} has been credited to your wallet as a referral bonus.`,
          data: JSON.stringify({
            _eventKey: "referral.welcome_bonus",
            formattedAmount: formatLocal(cfg.referredReward, cfg.rewardCurrency),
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
      referrerReward: cfg.referrerReward,
      referredReward: cfg.referredReward,
      currency: cfg.rewardCurrency,
    },
  }).catch(() => {});

  fireAdminNotification(
    "referral_qualified",
    "Referral converted",
    `A referred patient completed their first appointment. Referrer credited ${cfg.rewardCurrency} ${cfg.referrerReward}, referred patient credited ${cfg.rewardCurrency} ${cfg.referredReward}.`,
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
    dedupKey?: string;
    dedupTtlDays?: number;
  } = {}
): Promise<void> {
  try {
    const safeType = String(type || "system").trim().slice(0, 80);
    const safeTitle = String(title || "Notification").trim().slice(0, 200);
    const safeMessage = String(message || "").trim().slice(0, 1000);
    const safeProviderName = opts.providerName ? String(opts.providerName).trim().slice(0, 160) : null;
    const safeCountry = opts.countryCode ? String(opts.countryCode).trim().toUpperCase().slice(0, 8) : null;
    const safeSeverity =
      opts.severity === "critical" || opts.severity === "warning" ? opts.severity : "info";
    const safeAction = String(opts.actionType ?? safeType).trim().slice(0, 80);

    const { buildContentBurstKey, claimNotificationKey, claimNotificationKeySeconds, releaseNotificationKey } =
      await import("../../lib/notification-dedup");
    const dedupKey = opts.dedupKey
      ? opts.dedupKey
      : buildContentBurstKey(
          [safeType, opts.providerId ?? "", safeCountry ?? "", safeTitle, safeMessage],
          120,
        );
    const claimed = opts.dedupKey
      ? await claimNotificationKey(dedupKey, opts.dedupTtlDays ?? 30, "admin_notification")
      : await claimNotificationKeySeconds(dedupKey, 120, "admin_notification");
    if (!claimed) return;

    let safeMeta: string | null = null;
    if (opts.metadata) {
      try {
        safeMeta = JSON.stringify(opts.metadata);
      } catch {
        safeMeta = null;
      }
    }
    try {
      await pool.query(
        `INSERT INTO admin_notifications
           (type, severity, title, message, provider_id, provider_name, country_code, action_type, metadata)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          safeType,
          safeSeverity,
          safeTitle,
          safeMessage,
          opts.providerId ?? null,
          safeProviderName,
          safeCountry,
          safeAction,
          safeMeta,
        ]
      );
    } catch (insertErr) {
      await releaseNotificationKey(dedupKey, "admin_notification");
      throw insertErr;
    }
  } catch (err: any) {
    console.warn("[admin-notif]", err.message);
  }
}
