/**
 * Shared catalog & types for admin-configurable SMS and WhatsApp notification
 * rules and message templates.
 */

export type MessagingLang = "en" | "hu" | "fa";

export type MessagingEventKey =
  | "appointment.booked"
  | "appointment.confirmed"
  | "appointment.rescheduled"
  | "appointment.cancelled"
  | "appointment.reminder.24h"
  | "appointment.reminder.1h"
  | "appointment.reminder.15m"
  | "appointment.in_progress_code"
  | "appointment.postvisit"
  | "video.patient_waiting"
  | "video.session_started"
  | "waitlist.slot_available"
  | "waitlist.joined"
  | "payment.received"
  | "payment.refunded"
  | "invoice.overdue"
  | "payout.approved"
  | "payout.paid"
  | "payout.rejected"
  | "wallet.topup"
  | "wallet.refund"
  | "package.purchased"
  | "package.expired"
  | "package.renewal_failed"
  | "membership.purchased"
  | "membership.expired"
  | "membership.renewed"
  | "review.left"
  | "review.replied"
  | "chat.new_message"
  | "ticket.replied"
  | "system.broadcast";

export type MessagingCategory =
  | "Appointments"
  | "Telehealth"
  | "Waitlist"
  | "Payments & Billing"
  | "Reviews & Support";

export interface LocalizedMessagingTemplates {
  en?: string;
  hu?: string;
  fa?: string;
}

export interface EventMessagingRule {
  smsEnabled: boolean;
  whatsappEnabled: boolean;
  smsTemplates: LocalizedMessagingTemplates;
  whatsappTemplates: LocalizedMessagingTemplates;
}

export interface MessagingRulesConfig {
  smsEnabled: boolean;
  whatsappEnabled: boolean;
  events: Record<MessagingEventKey, EventMessagingRule>;
  updatedAt: string;
}

export interface MessagingEventCatalogItem {
  key: MessagingEventKey;
  label: string;
  category: MessagingCategory;
  description: string;
  defaultSms: boolean;
  defaultWhatsapp: boolean;
  variables: string[];
  sampleVars: Record<string, string>;
}

const COMMON_VARS = ["title", "body"];

export const MESSAGING_EVENT_CATALOG: MessagingEventCatalogItem[] = [
  // ── Appointments ──────────────────────────────────────────────────────────
  {
    key: "appointment.booked",
    label: "Appointment booked",
    category: "Appointments",
    description: "Sent when a new appointment request or booking is created.",
    defaultSms: true,
    defaultWhatsapp: true,
    variables: ["providerName", "memberName", "date", "time", ...COMMON_VARS],
    sampleVars: { providerName: "Dr. Sarah Kovacs", memberName: "Anna Nagy", date: "2026-05-12", time: "14:30", title: "Appointment booked", body: "Your appointment with Dr. Sarah Kovacs is booked for 2026-05-12 at 14:30." },
  },
  {
    key: "appointment.confirmed",
    label: "Appointment confirmed",
    category: "Appointments",
    description: "Sent when a provider confirms an appointment.",
    defaultSms: true,
    defaultWhatsapp: true,
    variables: ["providerName", "date", "time", ...COMMON_VARS],
    sampleVars: { providerName: "Dr. Sarah Kovacs", date: "2026-05-12", time: "14:30", title: "Appointment confirmed", body: "Confirmed with Dr. Sarah Kovacs on 2026-05-12 at 14:30." },
  },
  {
    key: "appointment.rescheduled",
    label: "Appointment rescheduled",
    category: "Appointments",
    description: "Sent when an appointment date or time changes.",
    defaultSms: true,
    defaultWhatsapp: true,
    variables: ["providerName", "date", "time", ...COMMON_VARS],
    sampleVars: { providerName: "Dr. Sarah Kovacs", date: "2026-05-15", time: "10:00", title: "Appointment rescheduled", body: "Moved to 2026-05-15 at 10:00." },
  },
  {
    key: "appointment.cancelled",
    label: "Appointment cancelled",
    category: "Appointments",
    description: "Sent when an appointment is cancelled.",
    defaultSms: true,
    defaultWhatsapp: true,
    variables: ["providerName", "date", "time", "reason", ...COMMON_VARS],
    sampleVars: { providerName: "Dr. Sarah Kovacs", date: "2026-05-12", time: "14:30", reason: "Schedule conflict", title: "Appointment cancelled", body: "Your appointment on 2026-05-12 at 14:30 was cancelled." },
  },
  {
    key: "appointment.reminder.24h",
    label: "Reminder (24h before)",
    category: "Appointments",
    description: "Sent 24 hours before the scheduled appointment.",
    defaultSms: false,
    defaultWhatsapp: false,
    variables: ["providerName", "date", "time", ...COMMON_VARS],
    sampleVars: { providerName: "Dr. Sarah Kovacs", date: "2026-05-12", time: "14:30", title: "Reminder: tomorrow", body: "Upcoming appointment with Dr. Sarah Kovacs tomorrow at 14:30." },
  },
  {
    key: "appointment.reminder.1h",
    label: "Reminder (1h before)",
    category: "Appointments",
    description: "Sent 1 hour before the scheduled appointment.",
    defaultSms: true,
    defaultWhatsapp: true,
    variables: ["providerName", "date", "time", ...COMMON_VARS],
    sampleVars: { providerName: "Dr. Sarah Kovacs", date: "2026-05-12", time: "14:30", title: "Reminder: in 1 hour", body: "Your appointment with Dr. Sarah Kovacs starts in 1 hour." },
  },
  {
    key: "appointment.reminder.15m",
    label: "Reminder (15m before)",
    category: "Appointments",
    description: "Sent 15 minutes before the scheduled appointment.",
    defaultSms: true,
    defaultWhatsapp: true,
    variables: ["providerName", "date", "time", ...COMMON_VARS],
    sampleVars: { providerName: "Dr. Sarah Kovacs", date: "2026-05-12", time: "14:30", title: "Reminder: in 15 minutes", body: "Your appointment starts in 15 minutes." },
  },
  {
    key: "appointment.in_progress_code",
    label: "Session sign-off code",
    category: "Appointments",
    description: "4-digit completion verification code sent to the member when the session starts.",
    defaultSms: true,
    defaultWhatsapp: true,
    variables: ["signOffCode", "appointmentRef"],
    sampleVars: { signOffCode: "4829", appointmentRef: "GL-2026-0042" },
  },
  {
    key: "appointment.postvisit",
    label: "Post-visit follow-up",
    category: "Appointments",
    description: "Sent after an appointment is completed (review / summary prompt).",
    defaultSms: false,
    defaultWhatsapp: false,
    variables: ["providerName", "date", ...COMMON_VARS],
    sampleVars: { providerName: "Dr. Sarah Kovacs", date: "2026-05-12", title: "Visit completed", body: "Thank you for your visit. Please leave a review!" },
  },

  // ── Telehealth ────────────────────────────────────────────────────────────
  {
    key: "video.patient_waiting",
    label: "Patient waiting in video room",
    category: "Telehealth",
    description: "Alerts the provider when a member joins the video consultation room.",
    defaultSms: false,
    defaultWhatsapp: false,
    variables: ["memberName", ...COMMON_VARS],
    sampleVars: { memberName: "Anna Nagy", title: "Patient waiting", body: "Anna Nagy has joined your video consultation room." },
  },
  {
    key: "video.session_started",
    label: "Video session started",
    category: "Telehealth",
    description: "Alerts the member when the provider starts the video consultation.",
    defaultSms: false,
    defaultWhatsapp: false,
    variables: ["providerName", ...COMMON_VARS],
    sampleVars: { providerName: "Dr. Sarah Kovacs", title: "Session started", body: "Dr. Sarah Kovacs has started your video consultation." },
  },

  // ── Waitlist ──────────────────────────────────────────────────────────────
  {
    key: "waitlist.slot_available",
    label: "Waitlist slot available",
    category: "Waitlist",
    description: "Sent when a waitlisted time slot opens up.",
    defaultSms: true,
    defaultWhatsapp: true,
    variables: ["providerName", "date", "time", ...COMMON_VARS],
    sampleVars: { providerName: "Dr. Sarah Kovacs", date: "2026-05-14", time: "11:00", title: "Slot available", body: "A slot opened up on 2026-05-14 at 11:00." },
  },
  {
    key: "waitlist.joined",
    label: "Waitlist joined",
    category: "Waitlist",
    description: "Confirms the member was added to the waitlist.",
    defaultSms: false,
    defaultWhatsapp: false,
    variables: ["providerName", ...COMMON_VARS],
    sampleVars: { providerName: "Dr. Sarah Kovacs", title: "Waitlist joined", body: "You are on the waitlist for Dr. Sarah Kovacs." },
  },

  // ── Payments & Billing ────────────────────────────────────────────────────
  {
    key: "payment.received",
    label: "Payment received",
    category: "Payments & Billing",
    description: "Sent when a payment is successfully received.",
    defaultSms: false,
    defaultWhatsapp: false,
    variables: ["amount", "date", ...COMMON_VARS],
    sampleVars: { amount: "15,000 Ft", date: "2026-05-12", title: "Payment received", body: "We received your payment of 15,000 Ft." },
  },
  {
    key: "payment.refunded",
    label: "Payment refunded",
    category: "Payments & Billing",
    description: "Sent when a payment refund is issued.",
    defaultSms: false,
    defaultWhatsapp: false,
    variables: ["amount", ...COMMON_VARS],
    sampleVars: { amount: "15,000 Ft", title: "Payment refunded", body: "Your refund of 15,000 Ft has been issued." },
  },
  {
    key: "invoice.overdue",
    label: "Invoice overdue",
    category: "Payments & Billing",
    description: "Reminder when an invoice passes its due date.",
    defaultSms: false,
    defaultWhatsapp: false,
    variables: ["amount", "dueDate", ...COMMON_VARS],
    sampleVars: { amount: "15,000 Ft", dueDate: "2026-05-10", title: "Invoice overdue", body: "Your invoice of 15,000 Ft is overdue." },
  },
  {
    key: "payout.approved",
    label: "Provider payout approved",
    category: "Payments & Billing",
    description: "Sent when an admin approves a provider payout.",
    defaultSms: false,
    defaultWhatsapp: false,
    variables: ["amount", ...COMMON_VARS],
    sampleVars: { amount: "120,000 Ft", title: "Payout approved", body: "Your payout request of 120,000 Ft has been approved." },
  },
  {
    key: "payout.paid",
    label: "Provider payout paid",
    category: "Payments & Billing",
    description: "Sent when a provider payout is transferred.",
    defaultSms: false,
    defaultWhatsapp: false,
    variables: ["amount", ...COMMON_VARS],
    sampleVars: { amount: "120,000 Ft", title: "Payout paid", body: "Your payout of 120,000 Ft has been sent." },
  },
  {
    key: "payout.rejected",
    label: "Provider payout rejected",
    category: "Payments & Billing",
    description: "Sent when a provider payout request is rejected.",
    defaultSms: false,
    defaultWhatsapp: false,
    variables: ["amount", "reason", ...COMMON_VARS],
    sampleVars: { amount: "120,000 Ft", reason: "Bank details mismatch", title: "Payout rejected", body: "Your payout request was rejected." },
  },
  {
    key: "wallet.topup",
    label: "Wallet top-up",
    category: "Payments & Billing",
    description: "Sent when funds are added to a user's wallet.",
    defaultSms: false,
    defaultWhatsapp: false,
    variables: ["amount", ...COMMON_VARS],
    sampleVars: { amount: "20,000 Ft", title: "Wallet topped up", body: "20,000 Ft has been added to your wallet." },
  },
  {
    key: "wallet.refund",
    label: "Wallet refund",
    category: "Payments & Billing",
    description: "Sent when a refund is credited to a user's wallet.",
    defaultSms: false,
    defaultWhatsapp: false,
    variables: ["amount", ...COMMON_VARS],
    sampleVars: { amount: "15,000 Ft", title: "Wallet refund", body: "15,000 Ft has been refunded to your wallet." },
  },
  {
    key: "package.purchased",
    label: "Package purchased",
    category: "Payments & Billing",
    description: "Sent when a service package is purchased.",
    defaultSms: false,
    defaultWhatsapp: false,
    variables: ["packageName", "sessionsIncluded", ...COMMON_VARS],
    sampleVars: { packageName: "5-Session Physiotherapy", sessionsIncluded: "5", title: "Package purchased", body: "Your 5-Session Physiotherapy package is active." },
  },
  {
    key: "package.expired",
    label: "Package expired",
    category: "Payments & Billing",
    description: "Sent when a service package expires.",
    defaultSms: false,
    defaultWhatsapp: false,
    variables: ["packageName", ...COMMON_VARS],
    sampleVars: { packageName: "5-Session Physiotherapy", title: "Package expired", body: "Your package has expired." },
  },
  {
    key: "package.renewal_failed",
    label: "Package renewal failed",
    category: "Payments & Billing",
    description: "Sent when automatic package renewal payment fails.",
    defaultSms: false,
    defaultWhatsapp: false,
    variables: ["packageName", ...COMMON_VARS],
    sampleVars: { packageName: "Monthly Wellness", title: "Renewal failed", body: "We could not renew your package." },
  },
  {
    key: "membership.purchased",
    label: "Membership purchased",
    category: "Payments & Billing",
    description: "Sent when a membership plan is activated.",
    defaultSms: false,
    defaultWhatsapp: false,
    variables: ["planName", "expiresAt", ...COMMON_VARS],
    sampleVars: { planName: "Golden Plus", expiresAt: "2027-05-12", title: "Membership active", body: "Welcome to Golden Plus!" },
  },
  {
    key: "membership.expired",
    label: "Membership expired",
    category: "Payments & Billing",
    description: "Sent when a membership plan expires.",
    defaultSms: false,
    defaultWhatsapp: false,
    variables: ["planName", ...COMMON_VARS],
    sampleVars: { planName: "Golden Plus", title: "Membership expired", body: "Your Golden Plus membership has expired." },
  },
  {
    key: "membership.renewed",
    label: "Membership renewed",
    category: "Payments & Billing",
    description: "Sent when a membership plan renews.",
    defaultSms: false,
    defaultWhatsapp: false,
    variables: ["planName", "expiresAt", ...COMMON_VARS],
    sampleVars: { planName: "Golden Plus", expiresAt: "2027-05-12", title: "Membership renewed", body: "Your membership has been renewed." },
  },

  // ── Reviews & Support ─────────────────────────────────────────────────────
  {
    key: "review.left",
    label: "New review received",
    category: "Reviews & Support",
    description: "Alerts the provider when a member submits a review.",
    defaultSms: false,
    defaultWhatsapp: false,
    variables: ["memberName", ...COMMON_VARS],
    sampleVars: { memberName: "Anna Nagy", title: "New review", body: "Anna Nagy left you a new review." },
  },
  {
    key: "review.replied",
    label: "Review reply",
    category: "Reviews & Support",
    description: "Alerts the member when a provider replies to their review.",
    defaultSms: false,
    defaultWhatsapp: false,
    variables: ["providerName", ...COMMON_VARS],
    sampleVars: { providerName: "Dr. Sarah Kovacs", title: "Review reply", body: "Dr. Sarah Kovacs replied to your review." },
  },
  {
    key: "chat.new_message",
    label: "New chat message",
    category: "Reviews & Support",
    description: "Sent when a new direct chat message arrives.",
    defaultSms: false,
    defaultWhatsapp: false,
    variables: ["senderName", ...COMMON_VARS],
    sampleVars: { senderName: "Dr. Sarah Kovacs", title: "New message", body: "You have a new message from Dr. Sarah Kovacs." },
  },
  {
    key: "ticket.replied",
    label: "Support ticket reply",
    category: "Reviews & Support",
    description: "Sent when support replies to a ticket.",
    defaultSms: false,
    defaultWhatsapp: false,
    variables: [...COMMON_VARS],
    sampleVars: { title: "Support reply", body: "Our team has replied to your support ticket." },
  },
  {
    key: "system.broadcast",
    label: "System broadcast",
    category: "Reviews & Support",
    description: "Admin-triggered broadcast announcements.",
    defaultSms: false,
    defaultWhatsapp: false,
    variables: [...COMMON_VARS],
    sampleVars: { title: "Announcement", body: "Golden Life platform announcement." },
  },
];

export const MESSAGING_EVENT_MAP: Record<MessagingEventKey, MessagingEventCatalogItem> =
  Object.fromEntries(MESSAGING_EVENT_CATALOG.map((item) => [item.key, item])) as Record<
    MessagingEventKey,
    MessagingEventCatalogItem
  >;

export function buildDefaultMessagingRules(): MessagingRulesConfig {
  const events = {} as Record<MessagingEventKey, EventMessagingRule>;
  for (const item of MESSAGING_EVENT_CATALOG) {
    events[item.key] = {
      smsEnabled: item.defaultSms,
      whatsappEnabled: item.defaultWhatsapp,
      smsTemplates: {},
      whatsappTemplates: {},
    };
  }
  return {
    smsEnabled: true,
    whatsappEnabled: true,
    events,
    updatedAt: "",
  };
}

/**
 * Safely interpolates `{{placeholder}}` tokens in an admin-supplied SMS/WhatsApp
 * message template. Unknown placeholders are replaced with empty string.
 */
export function renderMessagingTemplate(
  template: string,
  vars: Record<string, unknown>,
): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key) => {
    const val = vars[key];
    return val === undefined || val === null ? "" : String(val);
  }).trim();
}
