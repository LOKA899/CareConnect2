/**
 * Central notification dispatcher.
 *
 * Single entry point for every transactional / system notification in the app.
 * Fans out one logical "event" to the user's enabled channels:
 *   in-app  →  user_notifications row (always available, free)
 *   email   →  Resend
 *   sms     →  Twilio
 *   whatsapp →  Twilio WhatsApp Business
 *   push    →  Web Push (VAPID)
 *
 * Each dispatch respects:
 *   - the user's notification_preferences row (master + per-event overrides)
 *   - quiet hours (skips non-urgent channels during quiet window)
 *   - localization (user.languagePreference / preferences.language)
 *   - delivery logging (notification_delivery_logs)
 */
import { db } from "../db";
import {
  notificationPreferences,
  notificationDeliveryLogs,
  pushSubscriptions,
  userNotifications,
  users,
  type User,
  type NotificationPreferences,
  type PushSubscription as DbPushSubscription,
} from "@shared/schema";
import {
  buildContentBurstKey,
  claimNotificationKey,
  claimNotificationKeySeconds,
  releaseNotificationKey,
} from "../lib/notification-dedup";
import { eq } from "drizzle-orm";
import { storage } from "../storage";
import { sendEmail } from "./channels/email";
import { sendSms } from "./channels/sms";
import { sendWhatsApp } from "./channels/whatsapp";
import { sendPush } from "./channels/push";
import { renderEvent, type DetailRow } from "./email/templates";
import { getEventRule, loadMessagingRules, resolveMessagingText } from "../utils/messaging-rules";
import type { MessagingRulesConfig } from "@shared/messaging-rules";
import {
  formatLocalizedDate,
  localizeEmailDetailLabel,
  localizeEmailDetailValue,
  t,
  normalizeLang,
  type Lang,
} from "./i18n";
import { localizeDisplayName } from "@shared/display-localization";
import { normalizePhoneNumber } from "@shared/phone";
import { localizeMedicalTermServer } from "./i18n-medical-catalog";

export type EventKey =
  | "appointment.booked"
  | "appointment.confirmed"
  | "appointment.rescheduled"
  | "appointment.cancelled"
  | "appointment.reminder.24h"
  | "appointment.reminder.1h"
  | "appointment.reminder.15m"
  | "appointment.postvisit"
  | "payment.received"
  | "payment.refunded"
  | "review.left"
  | "review.replied"
  | "payout.approved"
  | "payout.paid"
  | "payout.rejected"
  | "chat.new_message"
  | "ticket.replied"
  | "waitlist.slot_available"
  | "waitlist.joined"
  | "invoice.overdue"
  | "system.broadcast"
  | "package.expired"
  | "package.purchased"
  | "membership.purchased"
  | "membership.expired"
  | "membership.renewed"
  | "wallet.topup"
  | "wallet.refund"
  | "package.renewal_failed"
  | "bug.created"
  | "bug.status_changed"
  | "bug.comment_added"
  | "bug.assigned"
  | "bug.resolved"
  | "bug.closed"
  | "video.patient_waiting"
  | "video.session_started";

export interface DispatchOptions {
  userId: string;
  eventKey: EventKey;
  /** Short title — used for in-app + push */
  title: string;
  /** Plain-text body — used for SMS/WhatsApp/push and as fallback */
  body: string;
  /** Email-specific overrides */
  email?: {
    subject?: string;
    subjectKey?: string;
    headingKey?: string;
    heading?: string;
    introKey?: string;
    intro?: string;
    details?: DetailRow[];
    cta?: { label: string; url: string };
    ctaKey?: string;
    attachments?: Array<{ filename: string; content: string; contentType?: string }>;
  };
  /** Push CTA url + tag */
  push?: { url?: string; tag?: string };
  /** Arbitrary JSON to persist with the in-app notification */
  data?: Record<string, any>;
  /** If true, bypass quiet hours and per-event overrides for emergencies */
  urgent?: boolean;
  channelOverrides?: Partial<ChannelDecision>;
  /**
   * Optional persistent deduplication key stored in PostgreSQL `idempotency_keys`.
   * Guarantees the notification (across all channels) is sent at most once even
   * across server restarts, retries, or multiple instances.
   */
  dedupKey?: string;
  /** Retention period in days for `dedupKey`. Defaults to 30 days. */
  dedupTtlDays?: number;
  /** If true, preserve caller-supplied title/body instead of replacing with event template. */
  skipEventTemplate?: boolean;
}

function localizeIsoDateVar(value: unknown, lang: Lang): unknown {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value.trim())) {
    return formatLocalizedDate(value.trim(), lang);
  }
  return value;
}

function patientNotificationVars(data: Record<string, any>, lang: Lang): Record<string, unknown> {
  const rawMethod = data.method ? String(data.method).toLowerCase() : "";
  const methodKey = rawMethod.replace(/\s+/g, "_");
  const localizedMethod = t(`method.${methodKey}`, lang);
  const localizedDate = localizeIsoDateVar(data.date, lang);
  const localizedPreferredDate = localizeIsoDateVar(data.preferredDate, lang);
  const localizedExpiresAt = localizeIsoDateVar(data.expiresAt, lang);
  const localizedDueDate = localizeIsoDateVar(data.dueDate, lang);
  return {
    ...data,
    date: localizedDate,
    preferredDate: localizedPreferredDate,
    expiresAt: localizedExpiresAt,
    dueDate: localizedDueDate,
    providerName: data.providerName ? localizeDisplayName(String(data.providerName), lang) : data.providerName,
    provider: data.provider ? localizeDisplayName(String(data.provider), lang) : data.provider,
    memberName: data.memberName ? localizeDisplayName(String(data.memberName), lang) : data.memberName,
    patientName: data.patientName ? localizeDisplayName(String(data.patientName), lang) : data.patientName,
    senderName: data.senderName ? localizeDisplayName(String(data.senderName), lang) : data.senderName,
    serviceName: data.serviceName
      ? localizeMedicalTermServer(String(data.serviceName), lang)
      : data.serviceName,
    methodSuffix: data.method
      ? t("suffix.method", lang, { method: localizedMethod !== `method.${methodKey}` ? localizedMethod : data.method })
      : "",
    preferredDateSuffix: localizedPreferredDate ? t("suffix.preferred_date", lang, { date: localizedPreferredDate }) : "",
    dateSuffix: localizedDate ? t("suffix.date", lang, { date: localizedDate }) : "",
    sessionsSuffix: data.sessionsIncluded
      ? t("suffix.sessions", lang, { count: data.sessionsIncluded })
      : "",
    renewalSuffix: localizedExpiresAt ? t("suffix.renewal", lang, { date: localizedExpiresAt }) : "",
    validUntilSuffix: localizedExpiresAt ? t("suffix.valid_until", lang, { date: localizedExpiresAt }) : "",
    reasonSuffix: data.reason ? t("suffix.reason", lang, { reason: data.reason }) : "",
  };
}

function localizePatientDispatch(opts: DispatchOptions, user: User, lang: Lang): DispatchOptions {
  if (opts.skipEventTemplate) return opts;
  const data = (opts.data ?? {}) as Record<string, any>;
  if (user.role === "provider" && opts.eventKey === "appointment.booked") {
    const vars = {
      ...data,
      memberName: data.memberName ? localizeDisplayName(String(data.memberName), lang) : "",
      date: localizeIsoDateVar(data.date, lang) || "",
      time: data.time || "",
    };
    return {
      ...opts,
      title: t("provider.appt.booked.heading", lang, vars),
      body: t("provider.appt.booked.body", lang, vars),
      email: opts.email
        ? {
            ...opts.email,
            subject: t("provider.appt.booked.subject", lang, vars),
            headingKey: "provider.appt.booked.heading",
            introKey: "provider.appt.booked.intro",
            intro: undefined,
          }
        : opts.email,
    };
  }
  const vars = patientNotificationVars(data, lang);
  let title = opts.title;
  let body = opts.body;
  let subject = opts.email?.subject;
  let heading = opts.email?.heading;
  let intro = opts.email?.intro;

  const set = (
    titleKey: string,
    bodyKey: string,
    emailHeadingKey?: string,
    subjectKey?: string,
    introKey?: string,
    ctaKey?: string,
  ) => {
    title = t(titleKey, lang, vars);
    body = t(bodyKey, lang, vars);
    heading = t(emailHeadingKey || titleKey, lang, vars);
    subject = t(subjectKey || titleKey, lang, vars);
    intro = body;
    if (introKey) intro = t(introKey, lang, vars);
    if (opts.email && ctaKey) {
      opts = {
        ...opts,
        email: {
          ...opts.email,
          cta: opts.email.cta ? { ...opts.email.cta, label: t(ctaKey, lang, vars) } : undefined,
          ctaKey,
        },
      };
    }
  };

  switch (opts.eventKey) {
    case "appointment.booked":
      set("appt.confirm.heading", "appt.confirm.body", "appt.confirm.heading", "appt.confirm.subject");
      if (opts.email) intro = t("appt.confirm.intro", lang, vars);
      break;
    case "appointment.confirmed":
      set("appt.confirm.heading", "appt.confirmed.body", "appt.confirm.heading", "appt.confirm.subject");
      if (opts.email) intro = t("appt.confirm.intro", lang, vars);
      break;
    case "appointment.rescheduled":
      set("appt.reschedule.heading", "appt.reschedule.body", "appt.reschedule.heading", "appt.reschedule.subject");
      if (opts.email) intro = t("appt.reschedule.intro", lang, vars);
      break;
    case "appointment.cancelled":
      set("appt.cancel.heading", "appt.cancel.body", "appt.cancel.heading", "appt.cancel.subject");
      if (opts.email) intro = t("appt.cancel.intro", lang, vars);
      break;
    case "appointment.reminder.24h":
    case "appointment.reminder.1h":
    case "appointment.reminder.15m": {
      const tier = opts.eventKey.endsWith("24h") ? "24" : opts.eventKey.endsWith("1h") ? "1" : "15";
      set(`appt.reminder${tier}.heading`, "appt.reminder.body", `appt.reminder${tier}.heading`, `appt.reminder${tier}.subject`, "appt.reminder.body");
      break;
    }
    case "appointment.postvisit":
      set("appt.postvisit.heading", "appt.postvisit.body", "appt.postvisit.heading", "appt.postvisit.subject", "appt.postvisit.intro", "appt.postvisit.cta");
      if (opts.email) intro = t("appt.postvisit.intro", lang, vars);
      break;
    case "payment.received":
      set("appt.payment.heading", "appt.payment.body", "appt.payment.heading", "appt.payment.subject", "appt.payment.intro");
      break;
    case "payment.refunded":
      set("notify.refund.title", "notify.refund.body", "notify.refund.title", "notify.refund.subject", "notify.refund.intro");
      break;
    case "review.left":
      set("review.left.heading", "review.left.body", "review.left.heading", "review.left.subject", "review.left.intro");
      break;
    case "review.replied":
      set("notify.review_reply.title", "notify.review_reply.body", "notify.review_reply.heading", "notify.review_reply.subject", "notify.review_reply.body");
      break;
    case "ticket.replied":
      set("notify.ticket_reply.title", "notify.ticket_reply.body", "notify.ticket_reply.title", "notify.ticket_reply.title", "notify.ticket_reply.body");
      break;
    case "chat.new_message":
      title = t("notify.chat_message.title", lang, vars);
      if (opts.email) {
        subject = title;
        heading = title;
        intro = t("notify.chat_message.intro", lang, vars);
      }
      break;
    case "waitlist.joined":
      set("notify.waitlist_joined.title", "notify.waitlist_joined.body");
      break;
    case "waitlist.slot_available":
      set("notify.waitlist_available.title", "notify.waitlist_available.body", "notify.waitlist_available.title", "notify.waitlist_available.subject", "notify.waitlist_available.intro", "notify.waitlist_available.cta");
      break;
    case "package.expired":
      set("notify.package_expired.title", "notify.package_expired.body", "notify.package_expired.title", "notify.package_expired.subject", "notify.package_expired.body", "notify.package_expired.cta");
      break;
    case "package.purchased":
      set("notify.package_purchased.title", "notify.package_purchased.body", "notify.package_purchased.title", "notify.package_purchased.subject", "notify.package_purchased.body", "notify.package_purchased.cta");
      break;
    case "package.renewal_failed":
      set("notify.package_renewal_failed.title", "notify.package_renewal_failed.body", "notify.package_renewal_failed.title", "notify.package_renewal_failed.subject", "notify.package_renewal_failed.body", "notify.package_renewal_failed.cta");
      break;
    case "membership.purchased":
      set("notify.membership_purchased.title", "notify.membership_purchased.body", "notify.membership_purchased.title", "notify.membership_purchased.subject", "notify.membership_purchased.body", "notify.membership_purchased.cta");
      break;
    case "membership.expired":
      set("notify.membership_expired.title", "notify.membership_expired.body", "notify.membership_expired.title", "notify.membership_expired.subject", "notify.membership_expired.body", "notify.membership_expired.cta");
      break;
    case "membership.renewed":
      set("notify.membership_renewed.title", "notify.membership_renewed.body", "notify.membership_renewed.title", "notify.membership_renewed.subject", "notify.membership_renewed.body");
      break;
    case "wallet.topup":
      set("notify.wallet_topup.title", "notify.wallet_topup.body");
      break;
    case "wallet.refund":
      set("notify.wallet_refund.title", "notify.wallet_refund.body");
      break;
    case "invoice.overdue":
      set("notify.invoice_overdue.title", "notify.invoice_overdue.body", "notify.invoice_overdue.title", "notify.invoice_overdue.subject", "notify.invoice_overdue.intro", "notify.invoice_overdue.cta");
      break;
    case "payout.approved":
    case "payout.paid":
    case "payout.rejected": {
      const payoutStatus = opts.eventKey.split(".")[1];
      set(`notify.payout.${payoutStatus}.title`, `notify.payout.${payoutStatus}.body`, `notify.payout.${payoutStatus}.title`, `notify.payout.${payoutStatus}.subject`, `notify.payout.${payoutStatus}.body`);
      break;
    }
  }

  // Build an email envelope even when the caller only supplied in-app/SMS
  // content. Some event defaults include email, and leaving this undefined
  // would bypass the localized subject/heading/intro computed above.
  const email = {
    ...(opts.email || {}),
    subject: opts.email?.subjectKey ? t(opts.email.subjectKey, lang, vars) : subject,
    heading,
    intro,
    cta: opts.email?.ctaKey && opts.email.cta
      ? { ...opts.email.cta, label: t(opts.email.ctaKey, lang, vars) }
      : opts.email?.cta,
    details: opts.email?.details?.map((detail) => ({
      ...detail,
      label: localizeEmailDetailLabel(detail.label, detail.labelKey, lang),
      value: localizeEmailDetailValue(detail.label, detail.value, detail.labelKey, lang),
    })),
  };

  return { ...opts, title, body, email };
}

interface ChannelDecision {
  inApp: boolean;
  email: boolean;
  sms: boolean;
  whatsapp: boolean;
  push: boolean;
}

const DEFAULT_PER_EVENT: Record<EventKey, ChannelDecision> = {
  "appointment.booked":           { inApp: true,  email: true,  sms: true,  whatsapp: true,  push: true  },
  "appointment.confirmed":        { inApp: true,  email: true,  sms: true,  whatsapp: true,  push: true  },
  "appointment.rescheduled":      { inApp: true,  email: true,  sms: true,  whatsapp: true,  push: true  },
  "appointment.cancelled":        { inApp: true,  email: true,  sms: true,  whatsapp: true,  push: true  },
  "appointment.reminder.24h":     { inApp: true,  email: true,  sms: false, whatsapp: false, push: true  },
  "appointment.reminder.1h":      { inApp: true,  email: false, sms: true,  whatsapp: true,  push: true  },
  "appointment.reminder.15m":     { inApp: true,  email: false, sms: true,  whatsapp: true,  push: true  },
  "appointment.postvisit":        { inApp: true,  email: true,  sms: false, whatsapp: false, push: true  },
  "payment.received":             { inApp: true,  email: true,  sms: false, whatsapp: false, push: false },
  "review.replied":               { inApp: true,  email: true,  sms: false, whatsapp: false, push: true  },
  "chat.new_message":             { inApp: true,  email: false, sms: false, whatsapp: false, push: true  },
  "ticket.replied":               { inApp: true,  email: true,  sms: false, whatsapp: false, push: true  },
  "waitlist.slot_available":      { inApp: true,  email: true,  sms: true,  whatsapp: true,  push: true  },
  "waitlist.joined":              { inApp: true,  email: false, sms: false, whatsapp: false, push: false },
  "invoice.overdue":              { inApp: true,  email: true,  sms: false, whatsapp: false, push: false },
  "system.broadcast":             { inApp: true,  email: true,  sms: false, whatsapp: false, push: true  },
  "package.expired":              { inApp: true,  email: true,  sms: false, whatsapp: false, push: false },
  "bug.created":                  { inApp: true,  email: false, sms: false, whatsapp: false, push: false },
  "bug.status_changed":           { inApp: true,  email: false, sms: false, whatsapp: false, push: false },
  "bug.comment_added":            { inApp: true,  email: false, sms: false, whatsapp: false, push: false },
  "bug.assigned":                 { inApp: true,  email: false, sms: false, whatsapp: false, push: false },
  "bug.resolved":                 { inApp: true,  email: false, sms: false, whatsapp: false, push: false },
  "bug.closed":                   { inApp: true,  email: false, sms: false, whatsapp: false, push: false },
  "review.left":                  { inApp: true,  email: true,  sms: false, whatsapp: false, push: true  },
  "payout.approved":              { inApp: true,  email: true,  sms: false, whatsapp: false, push: true  },
  "payout.paid":                  { inApp: true,  email: true,  sms: false, whatsapp: false, push: true  },
  "payout.rejected":              { inApp: true,  email: true,  sms: false, whatsapp: false, push: true  },
  "payment.refunded":             { inApp: true,  email: true,  sms: false, whatsapp: false, push: false },
  "package.purchased":            { inApp: true,  email: true,  sms: false, whatsapp: false, push: false },
  "membership.purchased":         { inApp: true,  email: true,  sms: false, whatsapp: false, push: false },
  "membership.expired":           { inApp: true,  email: true,  sms: false, whatsapp: false, push: false },
  "membership.renewed":           { inApp: true,  email: true,  sms: false, whatsapp: false, push: false },
  "wallet.topup":                 { inApp: true,  email: false, sms: false, whatsapp: false, push: false },
  "wallet.refund":                { inApp: true,  email: false, sms: false, whatsapp: false, push: false },
  "package.renewal_failed":       { inApp: true,  email: true,  sms: false, whatsapp: false, push: false },
  "video.patient_waiting":        { inApp: true,  email: true,  sms: false, whatsapp: false, push: true  },
  "video.session_started":        { inApp: true,  email: true,  sms: false, whatsapp: false, push: true  },
};

async function getOrCreatePrefs(userId: string): Promise<NotificationPreferences> {
  const [existing] = await db.select().from(notificationPreferences).where(eq(notificationPreferences.userId, userId));
  if (existing) return existing;
  const [created] = await db.insert(notificationPreferences).values({ userId }).returning();
  return created;
}

function isInQuietHours(prefs: NotificationPreferences): boolean {
  const start = prefs.quietHoursStart;
  const end = prefs.quietHoursEnd;
  if (!start || !end) return false;
  const now = new Date();
  const cur = now.getHours() * 60 + now.getMinutes();
  const [sH, sM] = start.split(":").map(Number);
  const [eH, eM] = end.split(":").map(Number);
  if (Number.isNaN(sH) || Number.isNaN(eH)) return false;
  const s = sH * 60 + sM;
  const e = eH * 60 + eM;
  return s <= e ? cur >= s && cur < e : cur >= s || cur < e;
}

function decideChannels(
  prefs: NotificationPreferences,
  eventKey: EventKey,
  urgent: boolean,
  forcedOverrides: Partial<ChannelDecision> = {},
  adminRules?: MessagingRulesConfig,
): ChannelDecision {
  const def = DEFAULT_PER_EVENT[eventKey] || DEFAULT_PER_EVENT["system.broadcast"];
  let eventOverrides: Partial<ChannelDecision> = {};
  if (prefs.eventOverrides) {
    try {
      const parsed = JSON.parse(prefs.eventOverrides);
      const ev = parsed?.[eventKey];
      if (ev && typeof ev === "object") {
        eventOverrides = {
          inApp: typeof ev.inApp === "boolean" ? ev.inApp : undefined,
          email: typeof ev.email === "boolean" ? ev.email : undefined,
          sms: typeof ev.sms === "boolean" ? ev.sms : undefined,
          whatsapp: typeof ev.whatsapp === "boolean" ? ev.whatsapp : undefined,
          push: typeof ev.push === "boolean" ? ev.push : undefined,
        } as any;
      }
    } catch {}
  }

  const rule = adminRules ? getEventRule(adminRules, eventKey) : null;
  const adminSmsAllowed = adminRules ? (adminRules.smsEnabled && (rule?.smsEnabled ?? def.sms)) : true;
  const adminWaAllowed = adminRules ? (adminRules.whatsappEnabled && (rule?.whatsappEnabled ?? def.whatsapp)) : true;

  // When an admin has explicitly configured an event rule, turning it ON allows
  // opted-in users to receive it (unless the user muted that event individually),
  // and turning it OFF always blocks it globally.
  const smsDefault = rule ? rule.smsEnabled : def.sms;
  const waDefault = rule ? rule.whatsappEnabled : def.whatsapp;

  const merged: ChannelDecision = {
    inApp: forcedOverrides.inApp ?? eventOverrides.inApp ?? def.inApp,
    email: (forcedOverrides.email ?? eventOverrides.email ?? def.email) && prefs.emailEnabled,
    sms: adminSmsAllowed && (forcedOverrides.sms ?? eventOverrides.sms ?? smsDefault) && prefs.smsEnabled,
    whatsapp: adminWaAllowed && (forcedOverrides.whatsapp ?? eventOverrides.whatsapp ?? waDefault) && prefs.whatsappEnabled,
    push: (forcedOverrides.push ?? eventOverrides.push ?? def.push) && prefs.pushEnabled,
  };

  if (!urgent && isInQuietHours(prefs)) {
    // Suppress noisy channels but always keep in-app
    return { inApp: merged.inApp, email: merged.email, sms: false, whatsapp: false, push: false };
  }
  return merged;
}

async function logDelivery(
  userId: string,
  eventKey: string | null | undefined,
  channel: string,
  status: string,
  externalId?: string,
  errorMessage?: string,
  payload?: any,
) {
  try {
    await db.insert(notificationDeliveryLogs).values({
      userId,
      eventKey: eventKey ?? "admin_notify",
      channel,
      status,
      externalId,
      errorMessage,
      payload: payload ? JSON.stringify(payload).slice(0, 4000) : null,
    });
  } catch (e) {
    console.error("[notify] delivery log insert failed:", e);
  }
}

const BURST_DEDUP_EXEMPT_EVENTS = new Set<EventKey>([
  "chat.new_message",
  "ticket.replied",
  "bug.comment_added",
]);

export async function dispatchNotification(opts: DispatchOptions): Promise<void> {
  const { userId, eventKey } = opts;

  // Claim dedup key BEFORE loading prefs or fanning out to any channel so
  // duplicate calls, retried webhooks, or post-restart cron ticks cannot send
  // twice across in-app, email, SMS, WhatsApp, or push.
  let claimedKey: string | null = null;
  if (opts.dedupKey) {
    const ok = await claimNotificationKey(opts.dedupKey, opts.dedupTtlDays ?? 30, "notification");
    if (!ok) return;
    claimedKey = opts.dedupKey;
  } else if (!BURST_DEDUP_EXEMPT_EVENTS.has(eventKey)) {
    const burstKey = buildContentBurstKey(
      [userId, eventKey, opts.title, opts.body, opts.data?.appointmentId, opts.data?.invoiceId],
      120,
    );
    const ok = await claimNotificationKeySeconds(burstKey, 120, "notification");
    if (!ok) return;
    claimedKey = burstKey;
  }

  const user = await db.select().from(users).where(eq(users.id, userId)).limit(1).then(r => r[0]);
  if (!user) {
    console.warn("[notify] user not found:", userId);
    if (claimedKey) await releaseNotificationKey(claimedKey, "notification");
    return;
  }
  const prefs = await getOrCreatePrefs(userId);
  const lang: Lang = normalizeLang(user.languagePreference);
  opts = localizePatientDispatch(opts, user, lang);
  const adminRules = await loadMessagingRules();
  const decision = decideChannels(prefs, eventKey, !!opts.urgent, opts.channelOverrides, adminRules);

  let anySucceeded = false;

  // 1. In-app (direct insert — dedup was already claimed above)
  if (decision.inApp) {
    try {
      await db.insert(userNotifications).values({
        userId,
        type: eventKey.split(".")[0] || "system",
        title: opts.title,
        message: opts.body,
        // Keep the event key with the in-app row so the client can render
        // the title/body in the user's current language. Existing custom
        // data remains available to deep-link and template interpolation.
        data: JSON.stringify({ ...(opts.data ?? {}), _eventKey: eventKey }),
        isRead: false,
      } as any);
      anySucceeded = true;
      await logDelivery(userId, eventKey, "in_app", "sent");
      // Push a lightweight signal over the chat WebSocket so connected clients
      // invalidate their unread-count cache immediately (no DB round-trip).
      try {
        const { pushToUser } = await import("../chat/ws");
        pushToUser(userId, { type: "notification:count_changed" });
      } catch {}
    } catch (e: any) {
      await logDelivery(userId, eventKey, "in_app", "failed", undefined, e?.message);
    }
  }

  // 2. Email
  if (decision.email && user.email) {
    try {
      const renderVars = patientNotificationVars((opts.data ?? {}) as Record<string, any>, lang);
      const html = renderEvent({
        lang,
        headingKey: opts.email?.headingKey || `${eventKey.replace(/\./g, "_")}.heading`,
        heading: opts.email?.heading,
        introKey: opts.email?.introKey,
        intro: opts.email?.intro || opts.body,
        variables: renderVars,
        details: opts.email?.details,
        cta: opts.email?.cta?.label
          ? {
              ...opts.email.cta,
              label: opts.email.ctaKey
                ? t(opts.email.ctaKey, lang, renderVars)
                : opts.email.cta.label,
            }
          : undefined,
      });
      const subject = opts.email?.subject || opts.title;
      const r = await sendEmail({ to: user.email, subject, html, attachments: opts.email?.attachments });
      if (r.status === "sent") anySucceeded = true;
      await logDelivery(userId, eventKey, "email", r.status, r.externalId, r.error);
    } catch (e: any) {
      await logDelivery(userId, eventKey, "email", "failed", undefined, e?.message);
    }
  }

  const templateVars = {
    ...patientNotificationVars((opts.data ?? {}) as Record<string, any>, lang),
    title: opts.title,
    body: opts.body,
  };
  const defaultPlainText = `${opts.title}\n${opts.body}`;

  // 3. SMS
  if (decision.sms) {
    const rawPhone = user.mobileNumber || user.phone;
    const normalizedTo = rawPhone ? normalizePhoneNumber(rawPhone, (user as any).countryCode || "HU") : null;
    if (normalizedTo) {
      const smsBody = resolveMessagingText({
        config: adminRules,
        eventKey,
        channel: "sms",
        lang,
        vars: templateVars,
        fallbackText: defaultPlainText,
      });
      const r = await sendSms({ to: normalizedTo, body: smsBody });
      if (r.status === "sent") anySucceeded = true;
      await logDelivery(userId, eventKey, "sms", r.status, r.externalId, r.error);
    } else {
      await logDelivery(userId, eventKey, "sms", "skipped", undefined, rawPhone ? "invalid phone format" : "no phone");
    }
  }

  // 4. WhatsApp
  if (decision.whatsapp) {
    const rawPhone = user.mobileNumber || user.phone;
    const normalizedTo = rawPhone ? normalizePhoneNumber(rawPhone, (user as any).countryCode || "HU") : null;
    if (normalizedTo) {
      const waBody = resolveMessagingText({
        config: adminRules,
        eventKey,
        channel: "whatsapp",
        lang,
        vars: templateVars,
        fallbackText: defaultPlainText,
      });
      const r = await sendWhatsApp({ to: normalizedTo, body: waBody });
      if (r.status === "sent") anySucceeded = true;
      await logDelivery(userId, eventKey, "whatsapp", r.status, r.externalId, r.error);
    } else {
      await logDelivery(userId, eventKey, "whatsapp", "skipped", undefined, rawPhone ? "invalid phone format" : "no phone");
    }
  }

  // 5. Web push
  if (decision.push) {
    const subs = await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
    if (subs.length === 0) {
      await logDelivery(userId, eventKey, "push", "skipped", undefined, "no subscriptions");
    } else {
      for (const sub of subs as DbPushSubscription[]) {
        const r = await sendPush(sub, {
          title: opts.title,
          body: opts.body,
          url: opts.push?.url,
          tag: opts.push?.tag || eventKey,
        });
        await logDelivery(userId, eventKey, "push", r.status, undefined, r.error);
        if (r.status === "sent") anySucceeded = true;
        // 404 / 410 means the browser unregistered this subscription — delete it
        // immediately so future dispatches skip dead endpoints and don't rack up
        // repeated failed delivery attempts.
        if (r.expired) {
          try {
            await db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, sub.endpoint));
            await logDelivery(userId, eventKey, "push", "subscription_removed", undefined,
              `Expired push subscription removed (id: ${sub.id})`);
          } catch (cleanupErr: any) {
            console.error("[notify] failed to remove expired push subscription:", cleanupErr?.message);
          }
        }
      }
    }
  }

  // Release claim if every attempted channel failed so future retries can recover.
  if (!anySucceeded && claimedKey && (decision.inApp || decision.email || decision.sms || decision.whatsapp || decision.push)) {
    await releaseNotificationKey(claimedKey, "notification");
  }
}

/** Convenience wrappers used throughout the app */
export const notify = {
  appointmentBooked: (userId: string, opts: {
    providerName: string;
    date: string;
    time: string;
    service?: string;
    appointmentId: string;
    lang?: Lang;
    /** Pre-formatted amount string in the patient's preferred currency (e.g. "HUF 15,000") */
    formattedAmount?: string;
    sendEmail?: boolean;
  }) =>
    dispatchNotification({
      userId,
      eventKey: "appointment.booked",
      title: t("appt.confirm.heading", opts.lang || "en"),
      body: `Your appointment with ${opts.providerName} is on ${opts.date} at ${opts.time}.`,
      email: {
        subject: t("appt.confirm.subject", opts.lang || "en"),
        headingKey: "appt.confirm.heading",
        introKey: "appt.confirm.intro",
        details: [
          { label: "Date", value: opts.date },
          { label: "Time", value: opts.time },
          { label: "Provider", value: opts.providerName },
          ...(opts.service ? [{ label: "Service", value: opts.service }] : []),
          ...(opts.formattedAmount ? [{ label: "Amount", value: opts.formattedAmount }] : []),
        ],
      },
      data: { appointmentId: opts.appointmentId, providerName: opts.providerName, date: opts.date, time: opts.time },
      channelOverrides: opts.sendEmail === false ? { email: false } : undefined,
      push: { url: `/patient/appointments/${opts.appointmentId}` },
      dedupKey: `notif:appt:${opts.appointmentId}:booked:${userId}`,
      dedupTtlDays: 30,
    }),
  appointmentRescheduled: (userId: string, opts: { date: string; time: string; appointmentId: string; lang?: Lang; channelOverrides?: Partial<ChannelDecision> }) =>
    dispatchNotification({
      userId,
      eventKey: "appointment.rescheduled",
      title: t("appt.reschedule.heading", opts.lang || "en"),
      body: `New time: ${opts.date} at ${opts.time}.`,
      email: {
        subject: t("appt.reschedule.subject", opts.lang || "en"),
        headingKey: "appt.reschedule.heading",
        introKey: "appt.reschedule.intro",
        details: [
          { label: "Date", value: opts.date },
          { label: "Time", value: opts.time },
        ],
      },
      data: { appointmentId: opts.appointmentId, date: opts.date, time: opts.time },
      channelOverrides: opts.channelOverrides,
      dedupKey: `notif:appt:${opts.appointmentId}:rescheduled:${opts.date}:${opts.time}:${userId}`,
      dedupTtlDays: 14,
    }),
  appointmentCancelled: (userId: string, opts: { date: string; time: string; appointmentId: string; lang?: Lang; channelOverrides?: Partial<ChannelDecision> }) =>
    dispatchNotification({
      userId,
      eventKey: "appointment.cancelled",
      title: t("appt.cancel.heading", opts.lang || "en"),
      body: `Your appointment on ${opts.date} at ${opts.time} was cancelled.`,
      email: {
        subject: t("appt.cancel.subject", opts.lang || "en"),
        headingKey: "appt.cancel.heading",
        introKey: "appt.cancel.intro",
        details: [
          { label: "Date", value: opts.date },
          { label: "Time", value: opts.time },
        ],
      },
      data: { appointmentId: opts.appointmentId, date: opts.date, time: opts.time },
      channelOverrides: opts.channelOverrides,
      dedupKey: `notif:appt:${opts.appointmentId}:cancelled:${userId}`,
      dedupTtlDays: 30,
    }),
  paymentReceived: (userId: string, opts: { amount: string; currency: string; appointmentId: string; lang?: Lang; formattedAmount: string }) => {
    // formattedAmount is required — always pass a pre-formatted, localised amount string.
    const _pmtDisplay = opts.formattedAmount;
    return dispatchNotification({
      userId,
      eventKey: "payment.received",
      title: t("appt.payment.heading", opts.lang || "en"),
      body: `We received your payment of ${_pmtDisplay}.`,
      email: {
        subject: t("appt.payment.subject", opts.lang || "en"),
        headingKey: "appt.payment.heading",
        intro: `We received your payment of ${_pmtDisplay}.`,
        details: [
          { label: "Amount", value: _pmtDisplay },
        ],
      },
      data: { appointmentId: opts.appointmentId, formattedAmount: _pmtDisplay },
      dedupKey: `notif:appt:${opts.appointmentId}:payment_received:${userId}`,
      dedupTtlDays: 30,
    });
  },
  reviewLeft: (userId: string, opts: { patientName: string; rating: number; reviewId: string; lang?: Lang }) =>
    dispatchNotification({
      userId,
      eventKey: "review.left",
      title: `New ${opts.rating}-star review`,
      body: `${opts.patientName} left a ${opts.rating}-star review.`,
      email: {
        subject: `New ${opts.rating}-star review from ${opts.patientName}`,
        intro: `${opts.patientName} just left a ${opts.rating}-star review on your profile.`,
      },
      data: { reviewId: opts.reviewId, patientName: opts.patientName, rating: opts.rating },
      push: { url: `/provider-dashboard?tab=reviews` },
      dedupKey: `notif:review:${opts.reviewId}:left:${userId}`,
      dedupTtlDays: 30,
    }),
  reviewReplied: (userId: string, opts: { providerName: string; reviewId: string; lang?: Lang }) =>
    dispatchNotification({
      userId,
      eventKey: "review.replied",
      title: t("review.reply.heading", opts.lang || "en"),
      body: `${opts.providerName} replied to your review.`,
      email: {
        subject: t("review.reply.subject", opts.lang || "en"),
        headingKey: "review.reply.heading",
        intro: `${opts.providerName} replied to your review.`,
      },
      data: { reviewId: opts.reviewId, providerName: opts.providerName },
      dedupKey: `notif:review:${opts.reviewId}:replied:${userId}`,
      dedupTtlDays: 30,
    }),
  ticketReplied: (userId: string, opts: { ticketId: string; subject: string; lang?: Lang }) =>
    dispatchNotification({
      userId,
      eventKey: "ticket.replied",
      title: "New reply on your support ticket",
      body: `Support replied on "${opts.subject}".`,
      data: { ticketId: opts.ticketId, subject: opts.subject },
      push: { url: `/support/tickets/${opts.ticketId}` },
    }),
  chatMessage: (userId: string, opts: { senderName: string; preview: string; conversationId: string }) =>
    dispatchNotification({
      userId,
      eventKey: "chat.new_message",
      title: `New message from ${opts.senderName}`,
      body: opts.preview.slice(0, 140),
      data: { conversationId: opts.conversationId, senderName: opts.senderName, preview: opts.preview.slice(0, 140) },
      push: { url: `/chat/${opts.conversationId}`, tag: `chat:${opts.conversationId}` },
    }),
  reminder: (userId: string, tier: "24h" | "1h" | "15m", opts: { date: string; time: string; appointmentId: string; lang?: Lang }) => {
    const map: Record<string, EventKey> = {
      "24h": "appointment.reminder.24h",
      "1h": "appointment.reminder.1h",
      "15m": "appointment.reminder.15m",
    };
    const headingKey = `appt.reminder${tier === "24h" ? "24" : tier === "1h" ? "1" : "15"}.heading`;
    const subjectKey = `appt.reminder${tier === "24h" ? "24" : tier === "1h" ? "1" : "15"}.subject`;
    return dispatchNotification({
      userId,
      eventKey: map[tier],
      title: t(headingKey, opts.lang || "en"),
      body: `${opts.date} at ${opts.time}`,
      email: {
        subject: t(subjectKey, opts.lang || "en"),
        headingKey,
        intro: `Your appointment is on ${opts.date} at ${opts.time}.`,
      },
      data: { appointmentId: opts.appointmentId, tier, date: opts.date, time: opts.time },
      urgent: tier !== "24h",
      dedupKey: `notif:appt:${opts.appointmentId}:reminder:${tier}:${userId}`,
      dedupTtlDays: 30,
    });
  },
  postVisit: (userId: string, opts: { providerName: string; appointmentId: string; lang?: Lang }) =>
    dispatchNotification({
      userId,
      eventKey: "appointment.postvisit",
      title: t("appt.postvisit.heading", opts.lang || "en"),
      body: `How was your visit with ${opts.providerName}? Tap to leave a review.`,
      email: {
        subject: t("appt.postvisit.subject", opts.lang || "en"),
        headingKey: "appt.postvisit.heading",
        introKey: "appt.postvisit.intro",
        cta: { label: "Leave a review", url: `/patient/appointments/${opts.appointmentId}#review` },
      },
      data: { appointmentId: opts.appointmentId, providerName: opts.providerName },
      push: { url: `/patient/appointments/${opts.appointmentId}#review` },
      dedupKey: `notif:appt:${opts.appointmentId}:postvisit:${userId}`,
      dedupTtlDays: 30,
    }),
  broadcast: (userId: string, opts: { title: string; message: string; channels?: string[] }) =>
    dispatchNotification({
      userId,
      eventKey: "system.broadcast",
      title: opts.title,
      body: opts.message,
      email: { subject: opts.title, headingKey: "system.broadcast.heading", intro: opts.message },
    }),
  waitlistJoined: (userId: string, opts: { providerName: string; preferredDate?: string; lang?: Lang }) =>
    dispatchNotification({
      userId,
      eventKey: "waitlist.joined",
      title: "Added to waitlist",
      body: opts.preferredDate
        ? `You're on the waitlist for ${opts.providerName} on ${opts.preferredDate}. We'll notify you when a slot opens.`
        : `You're on the waitlist for ${opts.providerName}. We'll notify you when a slot opens.`,
      data: { providerName: opts.providerName, preferredDate: opts.preferredDate },
      push: { url: `/waitlist` },
    }),
  packageExpired: (userId: string, opts: { packageName: string; lang?: Lang; dedupKey?: string }) =>
    dispatchNotification({
      userId,
      eventKey: "package.expired",
      title: "Package expired",
      body: `Your "${opts.packageName}" package has expired. Visit the packages page to renew or purchase a new plan.`,
      email: {
        subject: `Your "${opts.packageName}" package has expired`,
        intro: `Your "${opts.packageName}" package has expired. Visit the packages page to renew or purchase a new plan.`,
      },
      data: { packageName: opts.packageName },
      push: { url: `/packages` },
      dedupKey: opts.dedupKey,
      dedupTtlDays: 30,
    }),

  appointmentConfirmed: (userId: string, opts: { providerName: string; date: string; time: string; appointmentId: string; lang?: Lang }) =>
    dispatchNotification({
      userId,
      eventKey: "appointment.confirmed",
      title: t("appt.confirm.heading", opts.lang || "en"),
      body: `Your appointment with ${opts.providerName} on ${opts.date} at ${opts.time} is confirmed.`,
      email: {
        subject: t("appt.confirm.subject", opts.lang || "en"),
        headingKey: "appt.confirm.heading",
        introKey: "appt.confirm.intro",
        details: [
          { label: "Date", value: opts.date },
          { label: "Time", value: opts.time },
          { label: "Provider", value: opts.providerName },
        ],
      },
      data: { appointmentId: opts.appointmentId, providerName: opts.providerName, date: opts.date, time: opts.time },
      push: { url: `/patient/appointments/${opts.appointmentId}` },
      dedupKey: `notif:appt:${opts.appointmentId}:confirmed:${userId}`,
      dedupTtlDays: 30,
    }),

  waitlistSlotAvailable: (userId: string, opts: { providerName: string; date?: string; lang?: Lang }) =>
    dispatchNotification({
      userId,
      eventKey: "waitlist.slot_available",
      title: "Slot available",
      body: opts.date
        ? `A slot with ${opts.providerName} is now available on ${opts.date}. Book before it fills up.`
        : `A slot with ${opts.providerName} is now available. Book before it fills up.`,
      email: {
        subject: `Slot available — ${opts.providerName}`,
        intro: opts.date
          ? `Good news! A slot with ${opts.providerName} opened up on ${opts.date}.`
          : `Good news! A slot with ${opts.providerName} is now available.`,
        cta: { label: "Book now", url: `/providers` },
      },
      data: { providerName: opts.providerName, date: opts.date },
      push: { url: `/providers`, tag: `waitlist:${opts.providerName}` },
      urgent: true,
    }),

  payoutStatusChanged: (userId: string, opts: { status: "approved" | "paid" | "rejected"; formattedAmount: string; notes?: string; lang?: Lang }) => {
    const eventKey: EventKey = opts.status === "approved" ? "payout.approved"
      : opts.status === "paid" ? "payout.paid"
      : "payout.rejected";
    const title = opts.status === "approved" ? "Payout request approved"
      : opts.status === "paid" ? "Payout sent"
      : "Payout request rejected";
    const body = opts.status === "approved"
      ? `Your payout request for ${opts.formattedAmount} has been approved and will be processed soon.`
      : opts.status === "paid"
      ? `Your payout of ${opts.formattedAmount} has been sent successfully.`
      : opts.notes ? `Your payout request was not approved: ${opts.notes}` : "Your payout request was not approved.";
    return dispatchNotification({
      userId,
      eventKey,
      title,
      body,
      email: { subject: title, intro: body },
      data: { status: opts.status, formattedAmount: opts.formattedAmount, notes: opts.notes, reason: opts.notes },
      push: { url: `/provider-dashboard?tab=earnings` },
    });
  },

  invoiceOverdue: (userId: string, opts: { invoiceNumber: string; dueDate: string; formattedAmount: string; lang?: Lang }) =>
    dispatchNotification({
      userId,
      eventKey: "invoice.overdue",
      title: "Invoice overdue",
      body: `Invoice ${opts.invoiceNumber} for ${opts.formattedAmount} was due on ${opts.dueDate}. Please complete payment.`,
      email: {
        subject: `Invoice ${opts.invoiceNumber} is overdue`,
        intro: `Invoice ${opts.invoiceNumber} for ${opts.formattedAmount} was due on ${opts.dueDate} and remains unpaid.`,
        cta: { label: "View invoice", url: `/patient/appointments` },
      },
      data: { invoiceNumber: opts.invoiceNumber, dueDate: opts.dueDate, formattedAmount: opts.formattedAmount },
      urgent: true,
    }),

  paymentRefunded: (userId: string, opts: { formattedAmount: string; appointmentId?: string; method?: string; lang?: Lang; dedupKey?: string }) =>
    dispatchNotification({
      userId,
      eventKey: "payment.refunded",
      title: "Refund processed",
      body: `Your refund of ${opts.formattedAmount} has been processed${opts.method ? ` to your ${opts.method}` : ""}.`,
      email: {
        subject: "Your refund has been processed",
        intro: `Your refund of ${opts.formattedAmount} has been processed${opts.method ? ` to your ${opts.method}` : ""}.`,
        details: [
          { label: "Amount", value: opts.formattedAmount },
          ...(opts.method ? [{ label: "Method", value: opts.method }] : []),
        ],
      },
      data: { appointmentId: opts.appointmentId, formattedAmount: opts.formattedAmount, method: opts.method },
      push: { url: opts.appointmentId ? `/patient/appointments/${opts.appointmentId}` : `/patient/appointments` },
      dedupKey: opts.dedupKey ?? (opts.appointmentId ? `notif:appt:${opts.appointmentId}:refunded:${userId}` : undefined),
      dedupTtlDays: 30,
    }),

  walletTopup: (userId: string, opts: { formattedAmount: string; newBalance: string; lang?: Lang; dedupKey?: string }) =>
    dispatchNotification({
      userId,
      eventKey: "wallet.topup",
      title: "Wallet topped up",
      body: `${opts.formattedAmount} has been added to your wallet. New balance: ${opts.newBalance}.`,
      data: { formattedAmount: opts.formattedAmount, newBalance: opts.newBalance },
      dedupKey: opts.dedupKey,
      dedupTtlDays: 90,
    }),

  walletRefund: (userId: string, opts: { formattedAmount: string; reason?: string; lang?: Lang }) =>
    dispatchNotification({
      userId,
      eventKey: "wallet.refund",
      title: "Wallet credited",
      body: `${opts.formattedAmount} has been credited to your wallet${opts.reason ? ` (${opts.reason})` : ""}.`,
      data: { formattedAmount: opts.formattedAmount, reason: opts.reason },
    }),

  membershipPurchased: (userId: string, opts: { packageName: string; formattedAmount: string; expiresAt?: string; lang?: Lang }) =>
    dispatchNotification({
      userId,
      eventKey: "membership.purchased",
      title: "Membership activated",
      body: `Your "${opts.packageName}" membership is now active.${opts.expiresAt ? ` Renews on ${opts.expiresAt}.` : ""}`,
      email: {
        subject: `"${opts.packageName}" membership activated`,
        intro: `Your "${opts.packageName}" membership is now active. You paid ${opts.formattedAmount}.`,
        details: [
          { label: "Plan", value: opts.packageName },
          { label: "Amount paid", value: opts.formattedAmount },
          ...(opts.expiresAt ? [{ label: "Renews", value: opts.expiresAt }] : []),
        ],
        cta: { label: "View membership", url: `/packages` },
      },
      data: { packageName: opts.packageName, expiresAt: opts.expiresAt },
      push: { url: `/packages` },
    }),

  membershipExpired: (userId: string, opts: { packageName: string; lang?: Lang }) =>
    dispatchNotification({
      userId,
      eventKey: "membership.expired",
      title: "Membership expired",
      body: `Your "${opts.packageName}" membership has expired. Renew to keep your benefits.`,
      email: {
        subject: `Your "${opts.packageName}" membership has expired`,
        intro: `Your "${opts.packageName}" membership has expired. Renew now to keep enjoying your benefits.`,
        cta: { label: "Renew membership", url: `/packages` },
      },
      data: { packageName: opts.packageName },
      push: { url: `/packages` },
    }),

  membershipRenewed: (userId: string, opts: { packageName: string; formattedAmount: string; expiresAt?: string; lang?: Lang; dedupKey?: string }) =>
    dispatchNotification({
      userId,
      eventKey: "membership.renewed",
      title: "Membership renewed",
      body: `Your "${opts.packageName}" membership has been renewed.${opts.expiresAt ? ` Valid until ${opts.expiresAt}.` : ""}`,
      email: {
        subject: `"${opts.packageName}" membership renewed`,
        intro: `Your "${opts.packageName}" membership has been renewed. You paid ${opts.formattedAmount}.`,
        details: [
          { label: "Plan", value: opts.packageName },
          { label: "Amount paid", value: opts.formattedAmount },
          ...(opts.expiresAt ? [{ label: "Valid until", value: opts.expiresAt }] : []),
        ],
      },
      data: { packageName: opts.packageName, expiresAt: opts.expiresAt },
      push: { url: `/packages` },
      dedupKey: opts.dedupKey,
      dedupTtlDays: 30,
    }),

  packageRenewalFailed: (userId: string, opts: { packageName: string; graceDays?: number; lang?: Lang; dedupKey?: string }) => {
    const grace = opts.graceDays ?? 3;
    return dispatchNotification({
      userId,
      eventKey: "package.renewal_failed",
      title: `Action required: "${opts.packageName}" renewal failed`,
      body: `We couldn't auto-renew your ${opts.packageName} package due to insufficient wallet balance. Top up your wallet within ${grace} day${grace !== 1 ? "s" : ""} to keep your membership active.`,
      email: {
        subject: `Action required — "${opts.packageName}" renewal failed`,
        intro: `We were unable to auto-renew your "${opts.packageName}" package because your wallet balance was insufficient. Please top up your wallet within ${grace} day${grace !== 1 ? "s" : ""} to keep your membership benefits active.`,
        cta: { label: "Top up wallet", url: `/wallet` },
      },
      data: { packageName: opts.packageName, graceDays: grace },
      push: { url: `/wallet` },
      dedupKey: opts.dedupKey,
      dedupTtlDays: 30,
    });
  },

  packagePurchased: (userId: string, opts: { packageName: string; formattedAmount: string; sessionsIncluded?: number; lang?: Lang; dedupKey?: string }) =>
    dispatchNotification({
      userId,
      eventKey: "package.purchased",
      title: "Package purchased",
      body: `Your "${opts.packageName}" package is active.${opts.sessionsIncluded ? ` ${opts.sessionsIncluded} sessions included.` : ""}`,
      email: {
        subject: `"${opts.packageName}" package purchased`,
        intro: `Your "${opts.packageName}" package is now active.`,
        details: [
          { label: "Package", value: opts.packageName },
          { label: "Amount paid", value: opts.formattedAmount },
          ...(opts.sessionsIncluded ? [{ label: "Sessions", value: String(opts.sessionsIncluded) }] : []),
        ],
        cta: { label: "View package", url: `/packages` },
      },
      data: { packageName: opts.packageName, sessionsIncluded: opts.sessionsIncluded },
      push: { url: `/packages` },
      dedupKey: opts.dedupKey,
      dedupTtlDays: 90,
    }),
};
