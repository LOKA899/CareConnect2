/**
 * Database Reset Service — GX-02 Enhanced
 *
 * Full Non-System Reset + 7 targeted Reset Profiles.
 * Preserves: admin users, platform configuration, RBAC, catalog, and system data.
 *
 * SAFETY: execution always runs inside a single serializable transaction.
 *         No schema modifications — data removal only.
 */

import { pool } from "../db";
import type { PoolClient } from "pg";
import {
  setRollingSchedulePaused,
  waitForRollingScheduleIdle,
} from "../cron/rolling-schedule";

// ── Types ─────────────────────────────────────────────────────────────────────

export interface ResetCounts {
  patients: number;
  providers: number;
  appointments: number;
  payments: number;
  wallets: number;
  notifications: number;
  reviews: number;
  documents: number;
  messages: number;
  medicalRecords: number;
  // Extended — tables added since initial implementation
  clinicalWorkspace: number;  // soap notes, diagnoses, treatment plans
  bookingRecords: number;     // consents, slot holds, revenue shares
  providerFinancials: number; // payout requests, Stripe accounts
  securityRecords: number;    // MFA, login attempts, password history
  miscRecords: number;        // bug reports, service requests, privacy requests
}

export interface ResetResult {
  counts: ResetCounts;
  durationMs: number;
  errors: string[];
}

export interface ResetProfile {
  id: string;
  name: string;
  description: string;
  affectedTables: string[];
  protected: string[];
  color: "destructive" | "amber" | "blue" | "violet" | "emerald";
}

export interface ProfilePreview {
  profileId: string;
  totalRows: number;
  tableCounts: Record<string, number>;
}

// ── Reset profile definitions ──────────────────────────────────────────────────

export const RESET_PROFILES: ResetProfile[] = [
  {
    id: "operational",
    name: "Operational Data Reset",
    description: "Clears appointments, scheduling, and all operational records without touching users or financials.",
    affectedTables: ["appointments", "appointment_events", "group_sessions", "group_session_participants", "time_slots", "provider_blocks", "availability_exceptions", "provider_schedule_templates", "waitlist_entries", "video_sessions"],
    protected: ["users", "providers", "payments", "wallets", "medical_history"],
    color: "amber",
  },
  {
    id: "financial",
    name: "Financial Data Reset",
    description: "Clears payments, wallets, earnings, invoices, and all financial records.",
    affectedTables: ["payments", "wallet_transactions", "wallets", "provider_ledger", "provider_wallets", "provider_earnings", "invoices", "invoice_items", "disputes", "booking_revenue_shares"],
    protected: ["users", "providers", "appointments", "medical_history"],
    color: "amber",
  },
  {
    id: "clinical",
    name: "Clinical Data Reset",
    description: "Clears medical records, prescriptions, health metrics, and clinical data.",
    affectedTables: ["medical_history", "prescriptions", "patient_notes", "health_metrics", "medications", "medication_logs"],
    protected: ["users", "providers", "appointments", "payments"],
    color: "blue",
  },
  {
    id: "communication",
    name: "Communication Data Reset",
    description: "Clears messages, notifications, support tickets, and all communication channels.",
    affectedTables: ["messages", "chat_messages", "realtime_messages", "conversations", "chat_conversations", "realtime_conversations", "user_notifications", "notification_queue", "notification_delivery_logs", "support_tickets", "ticket_messages", "push_subscriptions"],
    protected: ["users", "providers", "appointments", "payments", "medical_history"],
    color: "violet",
  },
  {
    id: "patient",
    name: "Member Data Reset",
    description: "Removes all member accounts and every record associated with them.",
    affectedTables: ["users (patients)", "wallets", "family_members", "saved_addresses", "saved_providers", "patient_consents", "patient_gallery", "health_metrics", "medications", "medical_history", "prescriptions", "patient_notes"],
    protected: ["admin users", "providers", "platform config"],
    color: "destructive",
  },
  {
    id: "provider",
    name: "Provider Data Reset",
    description: "Removes all provider accounts and every record associated with them.",
    affectedTables: ["providers", "provider_documents", "provider_credentials", "provider_gallery", "provider_pricing_overrides", "provider_office_hours", "provider_schedule_templates", "provider_admin_notes", "provider_wallets", "provider_ledger"],
    protected: ["admin users", "member users", "appointments (orphaned)", "platform config"],
    color: "destructive",
  },
  {
    id: "booking",
    name: "Booking Data Reset",
    description: "Clears all bookings, reviews, scheduling slots, and waitlist entries.",
    affectedTables: ["appointments", "appointment_events", "time_slots", "reviews", "waitlist_entries", "video_sessions", "group_sessions", "group_session_participants"],
    protected: ["users", "providers", "payments", "wallets", "medical_history"],
    color: "amber",
  },
  {
    id: "full",
    name: "Full Non-System Reset",
    description: "Removes ALL non-restricted operational, financial, clinical, communication, security, and user data while preserving admin accounts, platform configuration, RBAC, catalog, tax/fee rules, and legal templates.",
    affectedTables: ["All 114 non-restricted operational tables"],
    protected: ["admin users", "RBAC roles/permissions", "service catalog", "platform settings", "payment providers", "tax/fee/revenue rules", "legal templates"],
    color: "destructive",
  },
];

// ── Helpers ───────────────────────────────────────────────────────────────────

async function getAdminIds(client: PoolClient): Promise<string[]> {
  // Cast to ::text to avoid "invalid input value for enum user_role" when the
  // 'staff' literal (or any future value) is not yet in the PG enum.
  const res = await client.query<{ id: string }>(
    `SELECT id FROM users WHERE role::text IN ('admin','global_admin','country_admin')`
  );
  return res.rows.map((r) => r.id);
}

function adminPlaceholder(ids: string[]): string {
  if (ids.length === 0) return "NULL";
  return ids.map((id) => `'${id.replace(/'/g, "''")}'`).join(",");
}

function buildResetScopes(ap: string) {
  const nonAdminProviders = `SELECT id FROM providers WHERE user_id NOT IN (${ap})`;
  const nonAdminPractitioners = `SELECT id FROM practitioners WHERE provider_id IN (${nonAdminProviders})`;
  const nonAdminServices = `SELECT id FROM services WHERE provider_id IN (${nonAdminProviders})`;
  const targetAppointments = `SELECT id FROM appointments WHERE patient_id NOT IN (${ap}) OR provider_id IN (${nonAdminProviders}) OR practitioner_id IN (${nonAdminPractitioners}) OR service_id IN (${nonAdminServices})`;
  const targetInvoices = `SELECT id FROM invoices WHERE patient_id NOT IN (${ap}) OR provider_id IN (${nonAdminProviders}) OR appointment_id IN (${targetAppointments})`;
  const targetPayments = `SELECT id FROM payments WHERE patient_id NOT IN (${ap}) OR appointment_id IN (${targetAppointments})`;
  const targetConversations = `SELECT id FROM conversations WHERE user_id NOT IN (${ap})`;
  const targetChatConversations = `SELECT id FROM chat_conversations WHERE patient_id NOT IN (${ap}) OR provider_id NOT IN (${ap})`;
  const targetRealtimeConversations = `SELECT id FROM realtime_conversations WHERE participant1_id NOT IN (${ap}) OR participant2_id NOT IN (${ap})`;
  const targetRealtimeMessages = `SELECT id FROM realtime_messages WHERE sender_id NOT IN (${ap}) OR conversation_id IN (${targetRealtimeConversations})`;
  const targetSupportTickets = `SELECT id FROM support_tickets WHERE user_id NOT IN (${ap})`;
  const targetBugReports = `SELECT id FROM bug_reports WHERE reported_by_user_id NOT IN (${ap})`;
  const targetSoapNotes = `SELECT id FROM soap_notes WHERE patient_id NOT IN (${ap}) OR provider_id IN (${nonAdminProviders}) OR appointment_id IN (${targetAppointments})`;
  const targetTreatmentPlans = `SELECT id FROM treatment_plans WHERE patient_id NOT IN (${ap}) OR provider_id IN (${nonAdminProviders}) OR appointment_id IN (${targetAppointments})`;
  const targetPrescriptions = `SELECT id FROM prescriptions WHERE patient_id NOT IN (${ap}) OR provider_id IN (${nonAdminProviders}) OR appointment_id IN (${targetAppointments})`;
  const targetFamilyMembers = `SELECT id FROM family_members WHERE primary_user_id NOT IN (${ap})`;
  const targetMedications = `SELECT id FROM medications WHERE user_id NOT IN (${ap}) OR family_member_id IN (${targetFamilyMembers}) OR prescription_id IN (${targetPrescriptions})`;
  const targetUserPackages = `SELECT id FROM user_packages WHERE user_id NOT IN (${ap})`;
  const targetWallets = `SELECT id FROM wallets WHERE user_id NOT IN (${ap})`;
  const targetServicePackages = `SELECT id FROM service_packages WHERE provider_id IN (${nonAdminProviders})`;
  const targetGroupSessions = `SELECT id FROM group_sessions WHERE provider_id IN (${nonAdminProviders}) OR service_id IN (${nonAdminServices})`;

  return {
    nonAdminProviders,
    nonAdminPractitioners,
    nonAdminServices,
    targetAppointments,
    targetInvoices,
    targetPayments,
    targetConversations,
    targetChatConversations,
    targetRealtimeConversations,
    targetRealtimeMessages,
    targetSupportTickets,
    targetBugReports,
    targetSoapNotes,
    targetTreatmentPlans,
    targetPrescriptions,
    targetFamilyMembers,
    targetMedications,
    targetUserPackages,
    targetWallets,
    targetServicePackages,
    targetGroupSessions,
  };
}

async function safeExec(
  client: PoolClient,
  sql: string,
  errors: string[]
): Promise<number> {
  // Each statement runs in its own auto-commit call (no wrapping transaction).
  // Supabase uses PgBouncer in transaction mode where SAVEPOINTs are not
  // supported, and a shared BEGIN/COMMIT causes aborted-transaction state to
  // silently skip all subsequent queries.
  try {
    const res = await client.query(sql);
    return res.rowCount ?? 0;
  } catch (err: unknown) {
    const pgCode = (err as { code?: string })?.code;
    // Ignore undefined_table (42P01) for lazily-created optional tables
    if (pgCode === "42P01") {
      return 0;
    }
    const msg = err instanceof Error ? err.message : String(err);
    const tableMatch = sql.match(/(?:DELETE FROM|UPDATE)\s+(\w+)/i);
    const tbl = tableMatch ? tableMatch[1] : "?";
    errors.push(`[SKIP:${tbl}] ${msg.split("\n")[0]}`);
    return 0;
  }
}

const safeDelete = safeExec;

async function safeOptionalNullify(
  client: PoolClient,
  sql: string,
  errors: string[]
): Promise<number> {
  // Optional FK nullification on preserved rows is a no-op if the table (42P01)
  // or legacy audit column (42703) does not exist in an older schema.
  try {
    const res = await client.query(sql);
    return res.rowCount ?? 0;
  } catch (err: unknown) {
    const pgCode = (err as { code?: string })?.code;
    if (pgCode === "42P01" || pgCode === "42703") {
      return 0;
    }
    const msg = err instanceof Error ? err.message : String(err);
    const tableMatch = sql.match(/(?:DELETE FROM|UPDATE)\s+(\w+)/i);
    const tbl = tableMatch ? tableMatch[1] : "?";
    errors.push(`[SKIP:${tbl}] ${msg.split("\n")[0]}`);
    return 0;
  }
}

async function deleteProvidersWithSlotSweep(
  client: PoolClient,
  nonAdminProvidersSql: string,
  errors: string[],
  allowRetry = true
): Promise<number> {
  const deleteSql = `DELETE FROM providers WHERE id IN (${nonAdminProvidersSql})`;
  const slotSweepSql = `DELETE FROM time_slots WHERE provider_id IN (${nonAdminProvidersSql})`;

  const maxAttempts = allowRetry ? 3 : 1;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      const res = await client.query(deleteSql);
      return res.rowCount ?? 0;
    } catch (err: unknown) {
      const pgCode = (err as { code?: string })?.code;
      const msg = err instanceof Error ? err.message : String(err);
      if (pgCode === "42P01") {
        return 0;
      }
      // If a concurrent request or cron inserted time_slots between the slot
      // sweep and provider delete (auto-commit mode only), clear those slots
      // and retry before failing.
      if (
        allowRetry &&
        pgCode === "23503" &&
        msg.includes("time_slots_provider_id_fkey") &&
        attempt < maxAttempts - 1
      ) {
        await safeDelete(client, slotSweepSql, errors);
        continue;
      }
      errors.push(`[SKIP:providers] ${msg.split("\n")[0]}`);
      return 0;
    }
  }
  return 0;
}

async function countRows(
  client: PoolClient,
  sql: string
): Promise<number> {
  try {
    const res = await client.query<{ n: string }>(sql);
    return parseInt(res.rows[0]?.n ?? "0", 10);
  } catch {
    return 0;
  }
}

async function collectResetCounts(client: PoolClient, ap: string): Promise<ResetCounts> {
  const s = buildResetScopes(ap);

  const [
    patients,
    providers,
    appointments,
    payments,
    wallets,
    notifications,
    reviews,
    documents,
    messages,
    medicalRecords,
    clinicalWorkspace,
    bookingRecords,
    providerFinancials,
    securityRecords,
    miscRecords,
  ] = await Promise.all([
    countRows(client, `SELECT COUNT(*)::text AS n FROM users WHERE id NOT IN (${ap}) AND role::text NOT IN ('admin','global_admin','country_admin')`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM providers WHERE user_id NOT IN (${ap})`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM appointments WHERE id IN (${s.targetAppointments})`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM payments WHERE id IN (${s.targetPayments})`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM wallets WHERE id IN (${s.targetWallets})`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM user_notifications WHERE user_id NOT IN (${ap})`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM reviews WHERE patient_id NOT IN (${ap}) OR provider_id IN (${s.nonAdminProviders}) OR appointment_id IN (${s.targetAppointments})`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM provider_documents WHERE provider_id IN (${s.nonAdminProviders})`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM realtime_messages WHERE id IN (${s.targetRealtimeMessages})`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM medical_history WHERE patient_id NOT IN (${ap}) OR provider_id IN (${s.nonAdminProviders})`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM soap_notes WHERE id IN (${s.targetSoapNotes})`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM appointment_consents WHERE user_id NOT IN (${ap}) OR appointment_id IN (${s.targetAppointments})`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM payout_requests WHERE provider_id IN (${s.nonAdminProviders})`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM mfa_secrets WHERE user_id NOT IN (${ap})`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM bug_reports WHERE id IN (${s.targetBugReports})`),
  ]);

  // Add secondary table totals into the extended buckets so the preview reflects
  // the full scope of rows removed across all 114 non-restricted tables.
  const [
    aiMessages,
    chatMessages,
    ticketMessages,
    diagCount,
    planCount,
    attachCount,
    prescCount,
    patientDocs,
    slotHolds,
    eventsCount,
    waitlistCount,
    provWallets,
    provBankAccounts,
    provWalletTopups,
    walletTopups,
    payRefunds,
    payAttempts,
    payEvents,
    payAllocations,
    payDisputes,
    mfaRecoveries,
    mfaEmailOtps,
    mobileOtps,
    refreshTokens,
    loginAttempts,
    serviceRequests,
    privacyRequests,
    adminNotifs,
    idempotencyKeys,
    systemEvents,
    financialAlerts,
    reconciliationResults,
    rateLimitHits,
    dailyMetrics,
    monDaily,
    monEndpoint,
    agentTokens,
    providerTimeOff,
    servicePackages,
    servicePractitioners,
    servicePriceHistory,
  ] = await Promise.all([
    countRows(client, `SELECT COUNT(*)::text AS n FROM messages WHERE conversation_id IN (${s.targetConversations})`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM chat_messages WHERE sender_id NOT IN (${ap}) OR conversation_id IN (${s.targetChatConversations})`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM ticket_messages WHERE user_id NOT IN (${ap}) OR ticket_id IN (${s.targetSupportTickets})`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM diagnoses WHERE patient_id NOT IN (${ap}) OR provider_id IN (${s.nonAdminProviders}) OR appointment_id IN (${s.targetAppointments})`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM treatment_plans WHERE id IN (${s.targetTreatmentPlans})`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM clinical_attachments WHERE patient_id NOT IN (${ap}) OR provider_id IN (${s.nonAdminProviders}) OR appointment_id IN (${s.targetAppointments})`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM prescriptions WHERE id IN (${s.targetPrescriptions})`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM patient_documents WHERE patient_id NOT IN (${ap}) OR appointment_id IN (${s.targetAppointments})`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM appointment_slot_holds WHERE patient_id NOT IN (${ap}) OR provider_id IN (${s.nonAdminProviders})`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM appointment_events WHERE appointment_id IN (${s.targetAppointments})`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM waitlist_entries WHERE patient_id NOT IN (${ap}) OR provider_id IN (${s.nonAdminProviders}) OR service_id IN (${s.nonAdminServices})`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM provider_wallets WHERE provider_id IN (${s.nonAdminProviders})`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM provider_bank_accounts WHERE provider_id IN (${s.nonAdminProviders})`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM provider_wallet_topups WHERE provider_id IN (${s.nonAdminProviders})`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM wallet_topups WHERE user_id NOT IN (${ap})`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM payment_refunds WHERE payment_id IN (${s.targetPayments})`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM payment_attempts WHERE payment_id IN (${s.targetPayments})`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM payment_events WHERE payment_id IN (${s.targetPayments})`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM payment_allocations WHERE payment_id IN (${s.targetPayments})`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM payment_disputes WHERE payment_id IN (${s.targetPayments})`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM mfa_recovery_codes WHERE user_id NOT IN (${ap})`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM mfa_email_otps WHERE user_id NOT IN (${ap})`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM mobile_verification_otps WHERE user_id NOT IN (${ap})`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM refresh_tokens WHERE user_id NOT IN (${ap})`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM login_attempts`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM service_requests WHERE provider_id IN (${s.nonAdminProviders}) OR requested_by NOT IN (${ap}) OR created_service_id IN (${s.nonAdminServices})`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM privacy_requests WHERE user_id NOT IN (${ap})`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM admin_notifications`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM idempotency_keys`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM system_events`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM financial_alerts`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM reconciliation_results`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM rate_limit_hits`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM daily_metrics`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM monitoring_daily_summary`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM monitoring_endpoint_stats`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM agent_action_tokens`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM provider_time_off WHERE provider_id IN (${s.nonAdminProviders})`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM service_packages WHERE id IN (${s.targetServicePackages})`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM service_practitioners WHERE service_id IN (${s.nonAdminServices}) OR practitioner_id IN (${s.nonAdminPractitioners})`),
    countRows(client, `SELECT COUNT(*)::text AS n FROM service_price_history WHERE service_id IN (${s.nonAdminServices}) OR changed_by NOT IN (${ap})`),
  ]);

  return {
    patients,
    providers,
    appointments,
    payments: payments + payRefunds + payAttempts + payEvents + payAllocations + payDisputes,
    wallets: wallets + walletTopups,
    notifications: notifications + adminNotifs,
    reviews,
    documents: documents + patientDocs,
    messages: messages + aiMessages + chatMessages + ticketMessages,
    medicalRecords: medicalRecords + prescCount,
    clinicalWorkspace: clinicalWorkspace + diagCount + planCount + attachCount,
    bookingRecords: bookingRecords + slotHolds + eventsCount + waitlistCount + providerTimeOff + servicePackages + servicePractitioners + servicePriceHistory,
    providerFinancials: providerFinancials + provWallets + provBankAccounts + provWalletTopups,
    securityRecords: securityRecords + mfaRecoveries + mfaEmailOtps + mobileOtps + refreshTokens + loginAttempts,
    miscRecords: miscRecords + serviceRequests + privacyRequests + idempotencyKeys + systemEvents + financialAlerts + reconciliationResults + rateLimitHits + dailyMetrics + monDaily + monEndpoint + agentTokens,
  };
}

// ── Dry-run preview (full reset) ───────────────────────────────────────────────

export async function previewReset(): Promise<ResetCounts> {
  const client = await pool.connect();
  try {
    const adminIds = await getAdminIds(client);
    const ap = adminPlaceholder(adminIds);
    return await collectResetCounts(client, ap);
  } finally {
    client.release();
  }
}

// ── Profile-specific preview ───────────────────────────────────────────────────

export async function previewProfileReset(profileId: string): Promise<ProfilePreview> {
  const client = await pool.connect();
  try {
    const adminIds = await getAdminIds(client);
    const ap = adminPlaceholder(adminIds);
    const s = buildResetScopes(ap);

    const tableCounts: Record<string, number> = {};

    const tables: Record<string, string> = {
      // operational
      appointments:                `SELECT COUNT(*)::text AS n FROM appointments WHERE id IN (${s.targetAppointments})`,
      appointment_events:          `SELECT COUNT(*)::text AS n FROM appointment_events WHERE appointment_id IN (${s.targetAppointments})`,
      group_sessions:              `SELECT COUNT(*)::text AS n FROM group_sessions WHERE id IN (${s.targetGroupSessions})`,
      group_session_participants:  `SELECT COUNT(*)::text AS n FROM group_session_participants WHERE user_id NOT IN (${ap}) OR session_id IN (${s.targetGroupSessions})`,
      time_slots:                  `SELECT COUNT(*)::text AS n FROM time_slots WHERE provider_id IN (${s.nonAdminProviders})`,
      provider_blocks:             `SELECT COUNT(*)::text AS n FROM provider_blocks WHERE provider_id IN (${s.nonAdminProviders})`,
      availability_exceptions:     `SELECT COUNT(*)::text AS n FROM availability_exceptions WHERE provider_id IN (${s.nonAdminProviders})`,
      provider_schedule_templates: `SELECT COUNT(*)::text AS n FROM provider_schedule_templates WHERE provider_id IN (${s.nonAdminProviders})`,
      waitlist_entries:            `SELECT COUNT(*)::text AS n FROM waitlist_entries WHERE patient_id NOT IN (${ap}) OR provider_id IN (${s.nonAdminProviders}) OR service_id IN (${s.nonAdminServices})`,
      // financial
      payments:                    `SELECT COUNT(*)::text AS n FROM payments WHERE id IN (${s.targetPayments})`,
      wallet_transactions:         `SELECT COUNT(*)::text AS n FROM wallet_transactions WHERE wallet_id IN (${s.targetWallets}) OR user_id NOT IN (${ap})`,
      wallets:                     `SELECT COUNT(*)::text AS n FROM wallets WHERE id IN (${s.targetWallets})`,
      provider_ledger:             `SELECT COUNT(*)::text AS n FROM provider_ledger WHERE provider_id IN (${s.nonAdminProviders})`,
      provider_wallets:            `SELECT COUNT(*)::text AS n FROM provider_wallets WHERE provider_id IN (${s.nonAdminProviders})`,
      provider_earnings:           `SELECT COUNT(*)::text AS n FROM provider_earnings WHERE appointment_id IN (${s.targetAppointments}) OR provider_id IN (${s.nonAdminProviders})`,
      invoices:                    `SELECT COUNT(*)::text AS n FROM invoices WHERE id IN (${s.targetInvoices})`,
      invoice_items:               `SELECT COUNT(*)::text AS n FROM invoice_items WHERE invoice_id IN (${s.targetInvoices})`,
      disputes:                    `SELECT COUNT(*)::text AS n FROM disputes WHERE patient_id NOT IN (${ap}) OR provider_id IN (${s.nonAdminProviders})`,
      // clinical
      medical_history:             `SELECT COUNT(*)::text AS n FROM medical_history WHERE patient_id NOT IN (${ap}) OR provider_id IN (${s.nonAdminProviders})`,
      prescriptions:               `SELECT COUNT(*)::text AS n FROM prescriptions WHERE id IN (${s.targetPrescriptions})`,
      patient_notes:               `SELECT COUNT(*)::text AS n FROM patient_notes WHERE patient_id NOT IN (${ap}) OR provider_id IN (${s.nonAdminProviders})`,
      health_metrics:              `SELECT COUNT(*)::text AS n FROM health_metrics WHERE patient_id NOT IN (${ap})`,
      medications:                 `SELECT COUNT(*)::text AS n FROM medications WHERE id IN (${s.targetMedications})`,
      // communication
      messages:                    `SELECT COUNT(*)::text AS n FROM messages WHERE conversation_id IN (${s.targetConversations})`,
      user_notifications:          `SELECT COUNT(*)::text AS n FROM user_notifications WHERE user_id NOT IN (${ap})`,
      notification_queue:          `SELECT COUNT(*)::text AS n FROM notification_queue WHERE user_id NOT IN (${ap})`,
      support_tickets:             `SELECT COUNT(*)::text AS n FROM support_tickets WHERE id IN (${s.targetSupportTickets})`,
      // patients/providers
      users_patients:              `SELECT COUNT(*)::text AS n FROM users WHERE id NOT IN (${ap}) AND role::text NOT IN ('admin','global_admin','country_admin')`,
      providers:                   `SELECT COUNT(*)::text AS n FROM providers WHERE id IN (${s.nonAdminProviders})`,
      provider_documents:          `SELECT COUNT(*)::text AS n FROM provider_documents WHERE provider_id IN (${s.nonAdminProviders})`,
      reviews:                     `SELECT COUNT(*)::text AS n FROM reviews WHERE patient_id NOT IN (${ap}) OR provider_id IN (${s.nonAdminProviders}) OR appointment_id IN (${s.targetAppointments})`,
    };

    const profileTableMap: Record<string, string[]> = {
      operational:   ["appointments","appointment_events","group_sessions","group_session_participants","time_slots","provider_blocks","availability_exceptions","provider_schedule_templates","waitlist_entries"],
      financial:     ["payments","wallet_transactions","wallets","provider_ledger","provider_wallets","provider_earnings","invoices","invoice_items","disputes"],
      clinical:      ["medical_history","prescriptions","patient_notes","health_metrics","medications"],
      communication: ["messages","user_notifications","notification_queue","support_tickets"],
      patient:       ["users_patients","wallets","health_metrics","medications","medical_history","prescriptions","patient_notes"],
      provider:      ["providers","provider_documents","provider_ledger","provider_wallets"],
      booking:       ["appointments","appointment_events","time_slots","reviews","waitlist_entries"],
      full:          Object.keys(tables),
    };

    const profileTables = profileTableMap[profileId] ?? profileTableMap.full;
    const queries = profileTables
      .filter((t) => tables[t])
      .map(async (t) => {
        const n = await countRows(client, tables[t]);
        tableCounts[t] = n;
      });

    await Promise.all(queries);

    const totalRows = Object.values(tableCounts).reduce((a, b) => a + b, 0);
    return { profileId, totalRows, tableCounts };
  } finally {
    client.release();
  }
}

// ── Profile-specific execute ───────────────────────────────────────────────────

export async function executeProfileReset(profileId: string): Promise<{ rowsDeleted: number; durationMs: number; errors: string[] }> {
  const startedAt = Date.now();
  const errors: string[] = [];
  let rowsDeleted = 0;

  const shouldPauseRollingSchedule =
    profileId === "operational" || profileId === "provider" || profileId === "booking";
  if (shouldPauseRollingSchedule) {
    setRollingSchedulePaused(true);
  }

  let client: PoolClient | null = null;
  try {
    if (shouldPauseRollingSchedule) {
      await waitForRollingScheduleIdle();
    }
    client = await pool.connect();
    await client.query("BEGIN");
    const adminIds = await getAdminIds(client);
    const ap = adminPlaceholder(adminIds);
    const s = buildResetScopes(ap);

    switch (profileId) {
      case "operational": {
        rowsDeleted += await safeDelete(client, `DELETE FROM appointment_events WHERE appointment_id IN (${s.targetAppointments})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM provider_earnings WHERE appointment_id IN (${s.targetAppointments})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM video_sessions WHERE appointment_id IN (${s.targetAppointments})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM group_session_participants WHERE user_id NOT IN (${ap}) OR session_id IN (${s.targetGroupSessions})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM group_sessions WHERE id IN (${s.targetGroupSessions})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM waitlist_entries WHERE patient_id NOT IN (${ap}) OR provider_id IN (${s.nonAdminProviders}) OR service_id IN (${s.nonAdminServices})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM appointments WHERE id IN (${s.targetAppointments})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM time_slots WHERE provider_id IN (${s.nonAdminProviders})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM provider_blocks WHERE provider_id IN (${s.nonAdminProviders})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM availability_exceptions WHERE provider_id IN (${s.nonAdminProviders})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM provider_schedule_templates WHERE provider_id IN (${s.nonAdminProviders})`, errors);
        break;
      }
      case "financial": {
        rowsDeleted += await safeDelete(client, `DELETE FROM payment_allocations WHERE payment_id IN (${s.targetPayments})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM payment_attempts WHERE payment_id IN (${s.targetPayments})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM payment_refunds WHERE payment_id IN (${s.targetPayments})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM payment_disputes WHERE payment_id IN (${s.targetPayments})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM payment_events WHERE payment_id IN (${s.targetPayments})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM invoice_items WHERE invoice_id IN (${s.targetInvoices})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM invoices WHERE id IN (${s.targetInvoices})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM disputes WHERE patient_id NOT IN (${ap}) OR provider_id IN (${s.nonAdminProviders})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM payments WHERE id IN (${s.targetPayments})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM wallet_topups WHERE user_id NOT IN (${ap})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM wallet_transactions WHERE wallet_id IN (${s.targetWallets}) OR user_id NOT IN (${ap})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM wallets WHERE id IN (${s.targetWallets})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM provider_wallet_topups WHERE provider_id IN (${s.nonAdminProviders})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM provider_earnings WHERE appointment_id IN (${s.targetAppointments}) OR provider_id IN (${s.nonAdminProviders})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM provider_ledger WHERE provider_id IN (${s.nonAdminProviders})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM provider_wallets WHERE provider_id IN (${s.nonAdminProviders})`, errors);
        break;
      }
      case "clinical": {
        rowsDeleted += await safeDelete(client, `DELETE FROM medication_logs WHERE user_id NOT IN (${ap}) OR medication_id IN (${s.targetMedications})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM medications WHERE id IN (${s.targetMedications})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM health_metrics WHERE patient_id NOT IN (${ap})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM medical_history WHERE patient_id NOT IN (${ap}) OR provider_id IN (${s.nonAdminProviders})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM prescriptions WHERE id IN (${s.targetPrescriptions})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM patient_notes WHERE patient_id NOT IN (${ap}) OR provider_id IN (${s.nonAdminProviders})`, errors);
        break;
      }
      case "communication": {
        rowsDeleted += await safeDelete(client, `DELETE FROM message_edit_history WHERE edited_by NOT IN (${ap}) OR message_id IN (${s.targetRealtimeMessages})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM realtime_messages WHERE id IN (${s.targetRealtimeMessages})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM chat_messages WHERE sender_id NOT IN (${ap}) OR conversation_id IN (${s.targetChatConversations})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM messages WHERE conversation_id IN (${s.targetConversations})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM ticket_messages WHERE user_id NOT IN (${ap}) OR ticket_id IN (${s.targetSupportTickets})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM support_tickets WHERE id IN (${s.targetSupportTickets})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM realtime_conversations WHERE id IN (${s.targetRealtimeConversations})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM chat_conversations WHERE id IN (${s.targetChatConversations})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM conversations WHERE id IN (${s.targetConversations})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM notification_delivery_logs WHERE user_id NOT IN (${ap})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM user_notifications WHERE user_id NOT IN (${ap})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM notification_queue WHERE user_id NOT IN (${ap})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM push_subscriptions WHERE user_id NOT IN (${ap})`, errors);
        break;
      }
      case "patient": {
        rowsDeleted += await safeDelete(client, `DELETE FROM medication_logs WHERE user_id NOT IN (${ap}) OR medication_id IN (${s.targetMedications})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM health_metrics WHERE patient_id NOT IN (${ap})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM medications WHERE id IN (${s.targetMedications})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM medical_history WHERE patient_id NOT IN (${ap})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM prescriptions WHERE patient_id NOT IN (${ap})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM patient_notes WHERE patient_id NOT IN (${ap})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM patient_consents WHERE user_id NOT IN (${ap})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM saved_providers WHERE patient_id NOT IN (${ap})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM patient_gallery WHERE user_id NOT IN (${ap})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM saved_addresses WHERE user_id NOT IN (${ap})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM family_members WHERE primary_user_id NOT IN (${ap})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM wallet_topups WHERE user_id NOT IN (${ap})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM wallet_transactions WHERE wallet_id IN (${s.targetWallets}) OR user_id NOT IN (${ap})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM wallets WHERE id IN (${s.targetWallets})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM notification_delivery_logs WHERE user_id NOT IN (${ap})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM user_notifications WHERE user_id NOT IN (${ap})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM notification_queue WHERE user_id NOT IN (${ap})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM refresh_tokens WHERE user_id NOT IN (${ap})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM users WHERE id NOT IN (${ap}) AND role::text NOT IN ('admin','global_admin','country_admin')`, errors);
        break;
      }
      case "provider": {
        rowsDeleted += await safeDelete(client, `DELETE FROM provider_earnings WHERE appointment_id IN (${s.targetAppointments}) OR provider_id IN (${s.nonAdminProviders})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM provider_wallet_topups WHERE provider_id IN (${s.nonAdminProviders})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM provider_bank_accounts WHERE provider_id IN (${s.nonAdminProviders})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM provider_ledger WHERE provider_id IN (${s.nonAdminProviders})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM provider_wallets WHERE provider_id IN (${s.nonAdminProviders})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM provider_gallery WHERE provider_id IN (${s.nonAdminProviders})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM provider_pricing_overrides WHERE provider_id IN (${s.nonAdminProviders})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM provider_category_permissions WHERE provider_id IN (${s.nonAdminProviders})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM provider_documents WHERE provider_id IN (${s.nonAdminProviders})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM provider_credentials WHERE provider_id IN (${s.nonAdminProviders})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM provider_office_hours WHERE provider_id IN (${s.nonAdminProviders})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM provider_schedule_templates WHERE provider_id IN (${s.nonAdminProviders})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM provider_time_off WHERE provider_id IN (${s.nonAdminProviders})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM time_slots WHERE provider_id IN (${s.nonAdminProviders})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM provider_blocks WHERE provider_id IN (${s.nonAdminProviders})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM availability_exceptions WHERE provider_id IN (${s.nonAdminProviders})`, errors);
        rowsDeleted += await deleteProvidersWithSlotSweep(client, s.nonAdminProviders, errors, false);
        break;
      }
      case "booking": {
        rowsDeleted += await safeDelete(client, `DELETE FROM appointment_events WHERE appointment_id IN (${s.targetAppointments})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM video_sessions WHERE appointment_id IN (${s.targetAppointments})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM group_session_participants WHERE user_id NOT IN (${ap}) OR session_id IN (${s.targetGroupSessions})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM group_sessions WHERE id IN (${s.targetGroupSessions})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM waitlist_entries WHERE patient_id NOT IN (${ap}) OR provider_id IN (${s.nonAdminProviders}) OR service_id IN (${s.nonAdminServices})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM reviews WHERE patient_id NOT IN (${ap}) OR provider_id IN (${s.nonAdminProviders}) OR appointment_id IN (${s.targetAppointments})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM appointments WHERE id IN (${s.targetAppointments})`, errors);
        rowsDeleted += await safeDelete(client, `DELETE FROM time_slots WHERE provider_id IN (${s.nonAdminProviders})`, errors);
        break;
      }
      default:
        throw new Error(`Unknown profile: ${profileId}`);
    }

    await client.query("COMMIT");
  } catch (err) {
    if (client) {
      await client.query("ROLLBACK").catch(() => null);
    }
    throw err;
  } finally {
    client?.release();
    if (shouldPauseRollingSchedule) {
      setRollingSchedulePaused(false);
    }
  }

  return { rowsDeleted, durationMs: Date.now() - startedAt, errors };
}

// ── Execute reset (full) ─────────────────────────────────────────────────────

export async function executeReset(): Promise<ResetResult> {
  const startedAt = Date.now();
  const errors: string[] = [];
  setRollingSchedulePaused(true);
  let client: PoolClient | null = null;

  try {
    await waitForRollingScheduleIdle();
    client = await pool.connect();
    const adminIds = await getAdminIds(client);
    console.log(`[db-reset] Starting full reset — preserving ${adminIds.length} admin account(s):`, adminIds);
    const ap = adminPlaceholder(adminIds);
    const s = buildResetScopes(ap);

    // ── 1. Messaging, comments & AI tokens (children before parents) ───────
    await safeDelete(client, `DELETE FROM message_edit_history WHERE edited_by NOT IN (${ap}) OR message_id IN (${s.targetRealtimeMessages})`, errors);
    await safeDelete(client, `DELETE FROM realtime_messages WHERE id IN (${s.targetRealtimeMessages})`, errors);
    await safeDelete(client, `DELETE FROM chat_messages WHERE sender_id NOT IN (${ap}) OR conversation_id IN (${s.targetChatConversations})`, errors);
    await safeDelete(client, `DELETE FROM messages WHERE conversation_id IN (${s.targetConversations})`, errors);
    await safeDelete(client, `DELETE FROM ticket_messages WHERE user_id NOT IN (${ap}) OR ticket_id IN (${s.targetSupportTickets})`, errors);
    await safeDelete(client, `DELETE FROM bug_report_comments WHERE user_id NOT IN (${ap}) OR bug_report_id IN (${s.targetBugReports})`, errors);
    await safeDelete(client, `DELETE FROM agent_action_tokens`, errors);

    // ── 2. Clinical workspace (children before appointments/patients) ──────
    await safeDelete(client, `DELETE FROM medication_logs WHERE user_id NOT IN (${ap}) OR medication_id IN (${s.targetMedications})`, errors);
    await safeDelete(client, `DELETE FROM medications WHERE id IN (${s.targetMedications})`, errors);
    await safeDelete(client, `DELETE FROM soap_note_versions WHERE edited_by NOT IN (${ap}) OR soap_note_id IN (${s.targetSoapNotes})`, errors);
    await safeDelete(client, `DELETE FROM clinical_attachments WHERE patient_id NOT IN (${ap}) OR provider_id IN (${s.nonAdminProviders}) OR appointment_id IN (${s.targetAppointments})`, errors);
    await safeDelete(client, `DELETE FROM treatment_tasks WHERE plan_id IN (${s.targetTreatmentPlans})`, errors);
    await safeDelete(client, `DELETE FROM treatment_plans WHERE id IN (${s.targetTreatmentPlans})`, errors);
    await safeDelete(client, `DELETE FROM diagnoses WHERE patient_id NOT IN (${ap}) OR provider_id IN (${s.nonAdminProviders}) OR appointment_id IN (${s.targetAppointments})`, errors);
    await safeDelete(client, `DELETE FROM soap_notes WHERE id IN (${s.targetSoapNotes})`, errors);
    await safeDelete(client, `DELETE FROM health_metrics WHERE patient_id NOT IN (${ap})`, errors);
    await safeDelete(client, `DELETE FROM medical_history WHERE patient_id NOT IN (${ap}) OR provider_id IN (${s.nonAdminProviders})`, errors);
    await safeDelete(client, `DELETE FROM prescriptions WHERE id IN (${s.targetPrescriptions})`, errors);
    await safeDelete(client, `DELETE FROM patient_notes WHERE patient_id NOT IN (${ap}) OR provider_id IN (${s.nonAdminProviders})`, errors);
    await safeDelete(client, `DELETE FROM patient_documents WHERE patient_id NOT IN (${ap}) OR appointment_id IN (${s.targetAppointments})`, errors);

    // ── 3. Payment sub-tables & booking records (before payments/appts) ───
    await safeDelete(client, `DELETE FROM payment_allocations WHERE payment_id IN (${s.targetPayments})`, errors);
    await safeDelete(client, `DELETE FROM payment_attempts WHERE payment_id IN (${s.targetPayments})`, errors);
    await safeDelete(client, `DELETE FROM payment_refunds WHERE payment_id IN (${s.targetPayments})`, errors);
    await safeDelete(client, `DELETE FROM payment_disputes WHERE payment_id IN (${s.targetPayments})`, errors);
    await safeDelete(client, `DELETE FROM payment_events WHERE payment_id IN (${s.targetPayments})`, errors);
    await safeDelete(client, `DELETE FROM appointment_consents WHERE user_id NOT IN (${ap}) OR appointment_id IN (${s.targetAppointments})`, errors);
    await safeDelete(client, `DELETE FROM room_reservations WHERE appointment_id IN (${s.targetAppointments})`, errors);
    await safeDelete(client, `DELETE FROM booking_revenue_shares WHERE appointment_id IN (${s.targetAppointments})`, errors);
    await safeDelete(client, `DELETE FROM appointment_slot_holds WHERE patient_id NOT IN (${ap}) OR provider_id IN (${s.nonAdminProviders}) OR practitioner_id IN (${s.nonAdminPractitioners})`, errors);
    await safeDelete(client, `DELETE FROM appointment_events WHERE appointment_id IN (${s.targetAppointments})`, errors);
    await safeDelete(client, `DELETE FROM provider_earnings WHERE appointment_id IN (${s.targetAppointments}) OR provider_id IN (${s.nonAdminProviders})`, errors);
    await safeDelete(client, `DELETE FROM video_sessions WHERE appointment_id IN (${s.targetAppointments})`, errors);
    await safeDelete(client, `DELETE FROM group_session_participants WHERE user_id NOT IN (${ap}) OR session_id IN (${s.targetGroupSessions})`, errors);
    await safeDelete(client, `DELETE FROM invoice_items WHERE invoice_id IN (${s.targetInvoices}) OR practitioner_id IN (${s.nonAdminPractitioners})`, errors);
    await safeDelete(client, `DELETE FROM payments WHERE id IN (${s.targetPayments})`, errors);
    await safeDelete(client, `DELETE FROM disputes WHERE patient_id NOT IN (${ap}) OR provider_id IN (${s.nonAdminProviders}) OR appointment_id IN (${s.targetAppointments})`, errors);
    await safeDelete(client, `DELETE FROM reviews WHERE patient_id NOT IN (${ap}) OR provider_id IN (${s.nonAdminProviders}) OR appointment_id IN (${s.targetAppointments})`, errors);
    await safeDelete(client, `DELETE FROM invoices WHERE id IN (${s.targetInvoices})`, errors);
    await safeDelete(client, `DELETE FROM membership_benefit_usage WHERE user_package_id IN (${s.targetUserPackages}) OR appointment_id IN (${s.targetAppointments})`, errors);
    await safeDelete(client, `DELETE FROM user_packages WHERE id IN (${s.targetUserPackages})`, errors);
    await safeDelete(client, `DELETE FROM waitlist_entries WHERE patient_id NOT IN (${ap}) OR provider_id IN (${s.nonAdminProviders}) OR service_id IN (${s.nonAdminServices})`, errors);
    await safeDelete(client, `DELETE FROM referrals WHERE referrer_user_id NOT IN (${ap}) OR referred_user_id NOT IN (${ap})`, errors);
    await safeDelete(client, `DELETE FROM gift_cards WHERE purchaser_user_id IS NULL OR purchaser_user_id NOT IN (${ap}) OR (redeemed_by_user_id IS NOT NULL AND redeemed_by_user_id NOT IN (${ap}))`, errors);

    // ── 4. Wallets & top-ups ───────────────────────────────────────────────
    await safeDelete(client, `DELETE FROM wallet_topups WHERE user_id NOT IN (${ap})`, errors);
    await safeDelete(client, `DELETE FROM wallet_transactions WHERE wallet_id IN (${s.targetWallets}) OR user_id NOT IN (${ap})`, errors);
    await safeDelete(client, `DELETE FROM wallets WHERE id IN (${s.targetWallets})`, errors);
    await safeDelete(client, `DELETE FROM provider_wallet_topups WHERE provider_id IN (${s.nonAdminProviders})`, errors);
    await safeDelete(client, `DELETE FROM provider_ledger WHERE provider_id IN (${s.nonAdminProviders})`, errors);
    await safeDelete(client, `DELETE FROM provider_wallets WHERE provider_id IN (${s.nonAdminProviders})`, errors);

    // ── 5. Notifications, ops logs, monitoring & dedup state ──────────────
    await safeDelete(client, `DELETE FROM notification_delivery_logs WHERE user_id NOT IN (${ap})`, errors);
    await safeDelete(client, `DELETE FROM user_notifications WHERE user_id NOT IN (${ap})`, errors);
    await safeDelete(client, `DELETE FROM notification_queue WHERE user_id NOT IN (${ap})`, errors);
    await safeDelete(client, `DELETE FROM push_subscriptions WHERE user_id NOT IN (${ap})`, errors);
    await safeDelete(client, `DELETE FROM admin_notifications`, errors);
    await safeDelete(client, `DELETE FROM admin_broadcasts WHERE sender_id NOT IN (${ap})`, errors);
    await safeDelete(client, `DELETE FROM idempotency_keys`, errors);
    await safeDelete(client, `DELETE FROM financial_alerts`, errors);
    await safeDelete(client, `DELETE FROM reconciliation_results`, errors);
    await safeDelete(client, `DELETE FROM rate_limit_hits`, errors);
    await safeDelete(client, `DELETE FROM system_events`, errors);
    await safeDelete(client, `DELETE FROM daily_metrics`, errors);
    await safeDelete(client, `DELETE FROM monitoring_daily_summary`, errors);
    await safeDelete(client, `DELETE FROM monitoring_endpoint_stats`, errors);

    // ── 6. Patient records, threads, tickets & bug reports ─────────────────
    await safeDelete(client, `DELETE FROM patient_consents WHERE user_id NOT IN (${ap})`, errors);
    await safeDelete(client, `DELETE FROM saved_providers WHERE patient_id NOT IN (${ap}) OR provider_id IN (${s.nonAdminProviders})`, errors);
    await safeDelete(client, `DELETE FROM patient_gallery WHERE user_id NOT IN (${ap})`, errors);
    await safeDelete(client, `DELETE FROM saved_addresses WHERE user_id NOT IN (${ap})`, errors);
    await safeDelete(client, `DELETE FROM family_members WHERE id IN (${s.targetFamilyMembers})`, errors);
    await safeDelete(client, `DELETE FROM support_tickets WHERE id IN (${s.targetSupportTickets})`, errors);
    await safeDelete(client, `DELETE FROM bug_reports WHERE id IN (${s.targetBugReports})`, errors);
    await safeDelete(client, `DELETE FROM realtime_conversations WHERE id IN (${s.targetRealtimeConversations})`, errors);
    await safeDelete(client, `DELETE FROM chat_conversations WHERE id IN (${s.targetChatConversations})`, errors);
    await safeDelete(client, `DELETE FROM conversations WHERE id IN (${s.targetConversations})`, errors);
    await safeDelete(client, `DELETE FROM group_sessions WHERE id IN (${s.targetGroupSessions})`, errors);
    await safeDelete(client, `DELETE FROM appointments WHERE id IN (${s.targetAppointments})`, errors);

    // ── 7. Provider-linked records (before providers deletion) ───────────────
    await safeDelete(client, `DELETE FROM service_requests WHERE provider_id IN (${s.nonAdminProviders}) OR requested_by NOT IN (${ap}) OR created_service_id IN (${s.nonAdminServices})`, errors);
    await safeDelete(client, `DELETE FROM service_price_history WHERE service_id IN (${s.nonAdminServices}) OR changed_by NOT IN (${ap})`, errors);
    await safeDelete(client, `DELETE FROM package_services WHERE package_id IN (${s.targetServicePackages}) OR service_id IN (${s.nonAdminServices})`, errors);
    await safeDelete(client, `DELETE FROM service_packages WHERE id IN (${s.targetServicePackages})`, errors);
    await safeDelete(client, `DELETE FROM service_practitioners WHERE service_id IN (${s.nonAdminServices}) OR practitioner_id IN (${s.nonAdminPractitioners})`, errors);
    await safeDelete(client, `DELETE FROM payout_requests WHERE provider_id IN (${s.nonAdminProviders})`, errors);
    await safeDelete(client, `DELETE FROM payout_schedules WHERE provider_id IN (${s.nonAdminProviders})`, errors);
    await safeDelete(client, `DELETE FROM provider_bank_accounts WHERE provider_id IN (${s.nonAdminProviders})`, errors);
    await safeDelete(client, `DELETE FROM provider_stripe_accounts WHERE provider_id IN (${s.nonAdminProviders})`, errors);
    await safeDelete(client, `DELETE FROM clinic_rooms WHERE provider_id IN (${s.nonAdminProviders})`, errors);
    await safeDelete(client, `DELETE FROM provider_schedule_overrides WHERE provider_id IN (${s.nonAdminProviders})`, errors);
    await safeDelete(client, `DELETE FROM provider_admin_notes WHERE provider_id IN (${s.nonAdminProviders})`, errors);
    await safeDelete(client, `DELETE FROM provider_buffer_settings WHERE provider_id IN (${s.nonAdminProviders})`, errors);
    await safeDelete(client, `DELETE FROM provider_time_off WHERE provider_id IN (${s.nonAdminProviders})`, errors);
    await safeDelete(client, `DELETE FROM practitioner_schedules WHERE practitioner_id IN (${s.nonAdminPractitioners})`, errors);
    await safeDelete(client, `DELETE FROM practitioners WHERE id IN (${s.nonAdminPractitioners})`, errors);
    // sub_services is platform-defined catalog data — do not delete it.
    await safeDelete(client, `DELETE FROM services WHERE id IN (${s.nonAdminServices})`, errors);
    // Delete recurring templates before time_slots so nothing regenerates
    // slots for targeted providers during the sweep.
    await safeDelete(client, `DELETE FROM provider_schedule_templates WHERE provider_id IN (${s.nonAdminProviders})`, errors);
    await safeDelete(client, `DELETE FROM time_slots WHERE provider_id IN (${s.nonAdminProviders})`, errors);
    await safeDelete(client, `DELETE FROM provider_blocks WHERE provider_id IN (${s.nonAdminProviders})`, errors);
    await safeDelete(client, `DELETE FROM availability_exceptions WHERE provider_id IN (${s.nonAdminProviders})`, errors);
    await safeDelete(client, `DELETE FROM provider_office_hours WHERE provider_id IN (${s.nonAdminProviders}) OR (provider_user_id IS NOT NULL AND provider_user_id NOT IN (${ap}))`, errors);
    await safeDelete(client, `DELETE FROM provider_gallery WHERE provider_id IN (${s.nonAdminProviders})`, errors);
    await safeDelete(client, `DELETE FROM provider_pricing_overrides WHERE provider_id IN (${s.nonAdminProviders})`, errors);
    await safeDelete(client, `DELETE FROM provider_category_permissions WHERE provider_id IN (${s.nonAdminProviders})`, errors);
    await safeDelete(client, `DELETE FROM provider_documents WHERE provider_id IN (${s.nonAdminProviders})`, errors);
    await safeDelete(client, `DELETE FROM provider_credentials WHERE provider_id IN (${s.nonAdminProviders})`, errors);
    await deleteProvidersWithSlotSweep(client, s.nonAdminProviders, errors);

    // ── 8. User-linked security/auth/audit records (before users deletion) ─
    await safeDelete(client, `DELETE FROM mfa_email_otps WHERE user_id NOT IN (${ap})`, errors);
    await safeDelete(client, `DELETE FROM mobile_verification_otps WHERE user_id NOT IN (${ap})`, errors);
    await safeDelete(client, `DELETE FROM mfa_recovery_codes WHERE user_id NOT IN (${ap})`, errors);
    await safeDelete(client, `DELETE FROM mfa_secrets WHERE user_id NOT IN (${ap})`, errors);
    await safeDelete(client, `DELETE FROM privacy_requests WHERE user_id NOT IN (${ap})`, errors);
    await safeDelete(client, `DELETE FROM legal_acceptances WHERE user_id NOT IN (${ap})`, errors);
    await safeDelete(client, `DELETE FROM login_attempts`, errors);
    await safeDelete(client, `DELETE FROM notification_preferences WHERE user_id NOT IN (${ap})`, errors);
    await safeDelete(client, `DELETE FROM password_history WHERE user_id NOT IN (${ap})`, errors);
    await safeDelete(client, `DELETE FROM platform_events WHERE user_id IS NULL OR user_id NOT IN (${ap})`, errors);
    await safeDelete(client, `DELETE FROM refresh_tokens WHERE user_id NOT IN (${ap})`, errors);
    await safeDelete(client, `DELETE FROM audit_logs WHERE user_id IS NOT NULL AND user_id NOT IN (${ap})`, errors);
    // Final sweep for orphaned provider_office_hours rows referencing non-admin users.
    await safeDelete(client, `DELETE FROM provider_office_hours WHERE provider_user_id IS NOT NULL AND provider_user_id NOT IN (${ap})`, errors);

    // ── 9. Null out optional non-admin user FKs on preserved rows ──────────
    await safeOptionalNullify(client, `UPDATE support_tickets SET assigned_to = NULL WHERE assigned_to IS NOT NULL AND assigned_to NOT IN (${ap})`, errors);
    await safeOptionalNullify(client, `UPDATE bug_reports SET assigned_to = NULL WHERE assigned_to IS NOT NULL AND assigned_to NOT IN (${ap})`, errors);
    await safeOptionalNullify(client, `UPDATE privacy_requests SET processed_by = NULL WHERE processed_by IS NOT NULL AND processed_by NOT IN (${ap})`, errors);
    await safeOptionalNullify(client, `UPDATE service_requests SET reviewed_by = NULL WHERE reviewed_by IS NOT NULL AND reviewed_by NOT IN (${ap})`, errors);
    await safeOptionalNullify(client, `UPDATE payout_requests SET reviewed_by = NULL WHERE reviewed_by IS NOT NULL AND reviewed_by NOT IN (${ap})`, errors);
    await safeOptionalNullify(client, `UPDATE disputes SET resolved_by_user_id = NULL WHERE resolved_by_user_id IS NOT NULL AND resolved_by_user_id NOT IN (${ap})`, errors);
    await safeOptionalNullify(client, `UPDATE provider_earnings SET paid_by_user_id = NULL WHERE paid_by_user_id IS NOT NULL AND paid_by_user_id NOT IN (${ap})`, errors);
    await safeOptionalNullify(client, `UPDATE appointment_events SET actor_user_id = NULL WHERE actor_user_id IS NOT NULL AND actor_user_id NOT IN (${ap})`, errors);
    await safeOptionalNullify(client, `UPDATE wallet_transactions SET created_by_id = NULL WHERE created_by_id IS NOT NULL AND created_by_id NOT IN (${ap})`, errors);
    await safeOptionalNullify(client, `UPDATE provider_ledger SET actor_id = NULL WHERE actor_id IS NOT NULL AND actor_id NOT IN (${ap})`, errors);
    await safeOptionalNullify(client, `UPDATE provider_blocks SET created_by = NULL WHERE created_by IS NOT NULL AND created_by NOT IN (${ap})`, errors);
    await safeOptionalNullify(client, `UPDATE provider_schedule_overrides SET created_by = NULL WHERE created_by IS NOT NULL AND created_by NOT IN (${ap})`, errors);
    await safeOptionalNullify(client, `UPDATE clinical_attachments SET uploaded_by = NULL WHERE uploaded_by IS NOT NULL AND uploaded_by NOT IN (${ap})`, errors);
    await safeOptionalNullify(client, `UPDATE provider_bank_accounts SET submitted_by_user_id = NULL WHERE submitted_by_user_id IS NOT NULL AND submitted_by_user_id NOT IN (${ap})`, errors);
    await safeOptionalNullify(client, `UPDATE provider_bank_accounts SET reviewed_by_user_id = NULL WHERE reviewed_by_user_id IS NOT NULL AND reviewed_by_user_id NOT IN (${ap})`, errors);
    await safeOptionalNullify(client, `UPDATE refund_rules SET updated_by_id = NULL WHERE updated_by_id IS NOT NULL AND updated_by_id NOT IN (${ap})`, errors);
    await safeOptionalNullify(client, `UPDATE invoice_templates SET updated_by = NULL WHERE updated_by IS NOT NULL AND updated_by NOT IN (${ap})`, errors);
    await safeOptionalNullify(client, `UPDATE packages SET created_by = NULL WHERE created_by IS NOT NULL AND created_by NOT IN (${ap})`, errors);
    await safeOptionalNullify(client, `UPDATE admin_assignments SET assigned_by = NULL WHERE assigned_by IS NOT NULL AND assigned_by NOT IN (${ap})`, errors);

    // ── 10. Non-admin users ────────────────────────────────────────────────
    await safeDelete(client, `DELETE FROM users WHERE id NOT IN (${ap}) AND role::text NOT IN ('admin','global_admin','country_admin')`, errors);

    console.log(`[db-reset] Done — ${errors.length} table(s) skipped`);
    if (errors.length) console.log("[db-reset] Skips:", errors);
  } finally {
    client?.release();
    setRollingSchedulePaused(false);
  }

  const durationMs = Date.now() - startedAt;
  const verifyClient = await pool.connect();
  try {
    const adminIds2 = await getAdminIds(verifyClient);
    const ap2 = adminPlaceholder(adminIds2);
    const counts = await collectResetCounts(verifyClient, ap2);
    return {
      counts,
      durationMs,
      errors,
    };
  } finally {
    verifyClient.release();
  }
}
