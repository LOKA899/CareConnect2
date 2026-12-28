/**
 * Operational Health Dashboard APIs — Section F
 *
 * Backend-only endpoints consumed by future admin dashboard panels.
 * No frontend UI built here.
 *
 * Routes:
 *   GET /api/admin/health/scheduler        — job registry + state
 *   GET /api/admin/health/rate-limiting    — active rate-limit counters
 *   GET /api/admin/health/security         — login lockout + failure trends
 *   GET /api/admin/health/financial        — recon summary + unresolved alerts
 */

import type { Express, Response } from "express";
import { pool } from "../../db";
import {
  authenticateToken,
  requireAdmin,
  AuthRequest,
} from "../../middleware/auth";
import {
  requirePermission,
  PERMISSIONS,
} from "../../middleware/rbac";
import { getJobStates, countFailingJobs } from "../../lib/cronState";
import { getMetricsSummary } from "../../lib/requestMetrics";

interface EnvVarSpec {
  key: string;
  altKeys?: string[];
  label: string;
  description: string;
  category:
    | "core"
    | "google_oauth"
    | "google_maps"
    | "payments"
    | "messaging_push"
    | "storage"
    | "video_turn"
    | "ai"
    | "tuning";
  requirement: "required" | "recommended" | "optional" | "conditional";
  scope: "server" | "client";
  groupNote?: string;
}

const PLACEHOLDER_RE = /^(MY_|YOUR_|PLACEHOLDER|REPLACE|CHANGEME|DUMMY|_DUMMY|TODO|<.*>)/i;

function evaluateEnvValue(raw: string | undefined): {
  isSet: boolean;
  isPlaceholder: boolean;
} {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return { isSet: false, isPlaceholder: false };
  if (PLACEHOLDER_RE.test(trimmed)) return { isSet: false, isPlaceholder: true };
  return { isSet: true, isPlaceholder: false };
}

const ENV_VAR_SPECS: EnvVarSpec[] = [
  // ── Core, Database & Auth ─────────────────────────────────────────────────
  {
    key: "SUPABASE_DATABASE_URL",
    altKeys: ["DATABASE_URL"],
    label: "PostgreSQL Database URL",
    description: "Primary Supabase / PostgreSQL connection string used for all app records.",
    category: "core",
    requirement: "required",
    scope: "server",
    groupNote: "Falls back to DATABASE_URL if SUPABASE_DATABASE_URL is not set.",
  },
  {
    key: "SESSION_SECRET",
    label: "Session & Auth Signing Secret",
    description: "Random 32+ character secret used to sign session tokens and cookies.",
    category: "core",
    requirement: "required",
    scope: "server",
    groupNote: "Must be at least 32 characters in production.",
  },
  {
    key: "JWT_SECRET",
    label: "JWT Secret (Optional Override)",
    description: "Optional separate JWT signing key. Defaults to SESSION_SECRET if unset.",
    category: "core",
    requirement: "optional",
    scope: "server",
  },
  {
    key: "APP_URL",
    altKeys: ["PLATFORM_URL"],
    label: "Public App URL",
    description: "Base HTTPS origin (e.g. https://goldenlife.health) for OAuth callbacks, email links, and invoices.",
    category: "core",
    requirement: "recommended",
    scope: "server",
    groupNote: "Google OAuth appends /api/auth/google/callback automatically. Falls back to PLATFORM_URL.",
  },
  {
    key: "NODE_ENV",
    label: "Runtime Mode",
    description: "Set to production on HidenCloud to enforce strict security checks and static asset serving.",
    category: "core",
    requirement: "required",
    scope: "server",
  },
  {
    key: "PORT",
    altKeys: ["DEFAULT_APP_PORT"],
    label: "Server Port",
    description: "Port the Express server listens on (defaults to 3000).",
    category: "core",
    requirement: "optional",
    scope: "server",
  },

  // ── Google OAuth ──────────────────────────────────────────────────────────
  {
    key: "GOOGLE_CLIENT_ID",
    label: "Google OAuth Client ID",
    description: "Enables Sign in with Google for members, providers, and admins.",
    category: "google_oauth",
    requirement: "recommended",
    scope: "server",
  },
  {
    key: "GOOGLE_CLIENT_SECRET",
    label: "Google OAuth Client Secret",
    description: "Paired server secret for Google OAuth code exchange.",
    category: "google_oauth",
    requirement: "recommended",
    scope: "server",
  },

  // ── Google Maps Platform ──────────────────────────────────────────────────
  {
    key: "GOOGLE_MAPS_API_KEY",
    label: "Google Maps Server API Key",
    description: "Used server-side for Geocoding API & Places API (New) lookups and geofence coordinates.",
    category: "google_maps",
    requirement: "recommended",
    scope: "server",
  },
  {
    key: "VITE_GOOGLE_MAPS_API_KEY",
    label: "Google Maps Browser API Key",
    description: "Used by frontend Maps JavaScript API, Places Autocomplete, and Maps Embed API.",
    category: "google_maps",
    requirement: "recommended",
    scope: "client",
    groupNote: "Baked in at Vite build time — rebuild after updating on HidenCloud.",
  },

  // ── Payments (Stripe) ─────────────────────────────────────────────────────
  {
    key: "STRIPE_SECRET_KEY",
    label: "Stripe Secret Key",
    description: "Server-side Stripe API key for card checkouts, wallet top-ups, and refunds.",
    category: "payments",
    requirement: "conditional",
    scope: "server",
  },
  {
    key: "STRIPE_WEBHOOK_SECRET",
    label: "Stripe Webhook Signing Secret",
    description: "Verifies authenticity of incoming Stripe webhook events.",
    category: "payments",
    requirement: "conditional",
    scope: "server",
  },
  {
    key: "VITE_STRIPE_PUBLISHABLE_KEY",
    label: "Stripe Publishable Key",
    description: "Client-side Stripe key used when rendering card payment forms.",
    category: "payments",
    requirement: "conditional",
    scope: "client",
    groupNote: "Baked in at Vite build time — rebuild after updating.",
  },

  // ── Messaging, Email & Push ───────────────────────────────────────────────
  {
    key: "RESEND_API_KEY",
    label: "Resend API Key",
    description: "Sends transactional emails (OTPs, booking confirmations, reminders, invoice links).",
    category: "messaging_push",
    requirement: "recommended",
    scope: "server",
  },
  {
    key: "GOLDENLIFE_FROM_EMAIL",
    label: "Sender Email Address",
    description: "Verified 'From' email address used for outbound Resend emails.",
    category: "messaging_push",
    requirement: "optional",
    scope: "server",
  },
  {
    key: "TWILIO_ACCOUNT_SID",
    label: "Twilio Account SID",
    description: "Account identifier for outbound SMS and WhatsApp notifications.",
    category: "messaging_push",
    requirement: "optional",
    scope: "server",
  },
  {
    key: "TWILIO_AUTH_TOKEN",
    label: "Twilio Auth Token",
    description: "Server secret for authenticating Twilio SMS/WhatsApp API requests.",
    category: "messaging_push",
    requirement: "optional",
    scope: "server",
  },
  {
    key: "TWILIO_FROM_NUMBER",
    label: "Twilio SMS Number",
    description: "Outbound phone number used to send SMS notifications and OTPs.",
    category: "messaging_push",
    requirement: "optional",
    scope: "server",
  },
  {
    key: "TWILIO_WHATSAPP_FROM",
    label: "Twilio WhatsApp Sender",
    description: "WhatsApp Business sender address (e.g. whatsapp:+14155238886).",
    category: "messaging_push",
    requirement: "optional",
    scope: "server",
  },
  {
    key: "VAPID_PUBLIC_KEY",
    label: "Web Push VAPID Public Key",
    description: "Public key used by browsers to subscribe to push notifications.",
    category: "messaging_push",
    requirement: "optional",
    scope: "server",
  },
  {
    key: "VAPID_PRIVATE_KEY",
    label: "Web Push VAPID Private Key",
    description: "Private key used by the server to sign outbound Web Push payloads.",
    category: "messaging_push",
    requirement: "optional",
    scope: "server",
  },
  {
    key: "VAPID_SUBJECT",
    label: "Web Push VAPID Subject",
    description: "Contact mailto: URI for Web Push (defaults to mailto:admin@goldenlife.health).",
    category: "messaging_push",
    requirement: "optional",
    scope: "server",
  },

  // ── Media Storage (Cloudinary) ────────────────────────────────────────────
  {
    key: "CLOUDINARY_CLOUD_NAME",
    label: "Cloudinary Cloud Name",
    description: "Cloud namespace for storing provider photos, documents, and attachments.",
    category: "storage",
    requirement: "recommended",
    scope: "server",
  },
  {
    key: "CLOUDINARY_API_KEY",
    label: "Cloudinary API Key",
    description: "API key for signed server-side media uploads.",
    category: "storage",
    requirement: "recommended",
    scope: "server",
  },
  {
    key: "CLOUDINARY_API_SECRET",
    label: "Cloudinary API Secret",
    description: "Secret key for authenticating Cloudinary uploads and deletions.",
    category: "storage",
    requirement: "recommended",
    scope: "server",
  },

  // ── Telehealth Video & TURN Relay ─────────────────────────────────────────
  {
    key: "VIDEO_PROVIDER",
    label: "Default Video Engine",
    description: "Selects telehealth backend: webrtc (default), daily, or jitsi.",
    category: "video_turn",
    requirement: "optional",
    scope: "server",
  },
  {
    key: "CLOUDFLARE_TURN_KEY_ID",
    label: "Cloudflare TURN Key ID",
    description: "Option A (recommended) for WebRTC relay over port 443 TLS.",
    category: "video_turn",
    requirement: "conditional",
    scope: "server",
  },
  {
    key: "CLOUDFLARE_TURN_API_TOKEN",
    label: "Cloudflare TURN API Token",
    description: "Token paired with CLOUDFLARE_TURN_KEY_ID to mint short-lived ICE credentials.",
    category: "video_turn",
    requirement: "conditional",
    scope: "server",
  },
  {
    key: "METERED_APP_NAME",
    label: "Metered.ca App Name",
    description: "Option B TURN relay provider app subdomain.",
    category: "video_turn",
    requirement: "conditional",
    scope: "server",
  },
  {
    key: "METERED_API_KEY",
    label: "Metered.ca API Key",
    description: "API key for Metered.ca temporary TURN credentials.",
    category: "video_turn",
    requirement: "conditional",
    scope: "server",
  },
  {
    key: "TURN_URL",
    label: "Custom TURN Server URL",
    description: "Option C static TURN URL (e.g. self-hosted coturn).",
    category: "video_turn",
    requirement: "conditional",
    scope: "server",
  },
  {
    key: "TURN_USERNAME",
    label: "Custom TURN Username",
    description: "Username for static custom TURN server.",
    category: "video_turn",
    requirement: "conditional",
    scope: "server",
  },
  {
    key: "TURN_CREDENTIAL",
    label: "Custom TURN Credential",
    description: "Password/credential for static custom TURN server.",
    category: "video_turn",
    requirement: "conditional",
    scope: "server",
  },
  {
    key: "TURN_TTL_SECONDS",
    label: "TURN Credential TTL (sec)",
    description: "Lifetime of issued WebRTC TURN credentials (default 3600).",
    category: "video_turn",
    requirement: "optional",
    scope: "server",
  },
  {
    key: "TURN_FORCE_RELAY",
    label: "Force TURN Relay Mode",
    description: "When true, routes all WebRTC video through TURN (for restricted networks).",
    category: "video_turn",
    requirement: "optional",
    scope: "server",
  },
  {
    key: "DAILY_API_KEY",
    label: "Daily.co API Key",
    description: "Used only when VIDEO_PROVIDER=daily for hosted Daily video rooms.",
    category: "video_turn",
    requirement: "conditional",
    scope: "server",
  },
  {
    key: "DAILY_DOMAIN",
    label: "Daily.co Domain",
    description: "Subdomain for Daily.co video rooms.",
    category: "video_turn",
    requirement: "conditional",
    scope: "server",
  },
  {
    key: "JITSI_DOMAIN",
    label: "Jitsi Domain",
    description: "Optional custom Jitsi Meet domain when VIDEO_PROVIDER=jitsi.",
    category: "video_turn",
    requirement: "optional",
    scope: "server",
  },

  // ── AI Assistant & Automation ─────────────────────────────────────────────
  {
    key: "AI_PROVIDER",
    label: "AI Provider Selection",
    description: "auto (default), groq, openrouter, mistral, custom, or gemini.",
    category: "ai",
    requirement: "optional",
    scope: "server",
  },
  {
    key: "GROQ_API_KEY",
    label: "Groq API Key",
    description: "Fast OpenAI-compatible AI backend (Priority 1 in auto mode).",
    category: "ai",
    requirement: "conditional",
    scope: "server",
  },
  {
    key: "GROQ_MODEL",
    label: "Groq Model Name",
    description: "Optional model override for Groq (default openai/gpt-oss-20b).",
    category: "ai",
    requirement: "optional",
    scope: "server",
  },
  {
    key: "OPENROUTER_API_KEY",
    label: "OpenRouter API Key",
    description: "OpenAI-compatible fallback AI gateway supporting free-tier models.",
    category: "ai",
    requirement: "conditional",
    scope: "server",
  },
  {
    key: "OPENROUTER_MODEL",
    label: "OpenRouter Model Name",
    description: "Optional model override for OpenRouter.",
    category: "ai",
    requirement: "optional",
    scope: "server",
  },
  {
    key: "MISTRAL_API_KEY",
    label: "Mistral API Key",
    description: "Optional Mistral API key for AI assistant tool-calling.",
    category: "ai",
    requirement: "conditional",
    scope: "server",
  },
  {
    key: "MISTRAL_MODEL",
    label: "Mistral Model Name",
    description: "Optional model override for Mistral (default mistral-small-latest).",
    category: "ai",
    requirement: "optional",
    scope: "server",
  },
  {
    key: "AI_API_KEY",
    label: "Custom AI API Key",
    description: "API key for any custom OpenAI-compatible endpoint.",
    category: "ai",
    requirement: "conditional",
    scope: "server",
  },
  {
    key: "AI_BASE_URL",
    label: "Custom AI Base URL",
    description: "HTTPS base URL for custom OpenAI-compatible endpoint.",
    category: "ai",
    requirement: "conditional",
    scope: "server",
  },
  {
    key: "AI_MODEL",
    label: "Custom AI Model Name",
    description: "Model ID used with AI_BASE_URL.",
    category: "ai",
    requirement: "conditional",
    scope: "server",
  },
  {
    key: "GEMINI_API_KEY",
    label: "Google Gemini API Key",
    description: "Direct server-side Gemini API key for AI agent features.",
    category: "ai",
    requirement: "conditional",
    scope: "server",
  },
  {
    key: "GEMINI_AGENT_MODEL",
    label: "Gemini Agent Model",
    description: "Optional Gemini model override.",
    category: "ai",
    requirement: "optional",
    scope: "server",
  },
  {
    key: "OPENAI_API_KEY",
    altKeys: ["AI_INTEGRATIONS_OPENAI_API_KEY"],
    label: "OpenAI API Key",
    description: "Used by optional OpenAI chat/image integrations.",
    category: "ai",
    requirement: "optional",
    scope: "server",
    groupNote: "Also accepts AI_INTEGRATIONS_OPENAI_API_KEY.",
  },
  {
    key: "AI_INTEGRATIONS_OPENAI_BASE_URL",
    label: "OpenAI Base URL Override",
    description: "Optional proxy/base URL for OpenAI integration routes.",
    category: "ai",
    requirement: "optional",
    scope: "server",
  },

  // ── Operational & Business Tuning ─────────────────────────────────────────
  {
    key: "MAX_ACTIVE_HOLDS_PER_USER",
    label: "Max Active Booking Holds / User",
    description: "Limits concurrent pending booking slot holds per member.",
    category: "tuning",
    requirement: "optional",
    scope: "server",
  },
  {
    key: "PENDING_APPT_EXPIRY_HOURS",
    label: "Pending Appointment Expiry (hrs)",
    description: "Hours before unpaid/unapproved pending bookings auto-expire.",
    category: "tuning",
    requirement: "optional",
    scope: "server",
  },
  {
    key: "PENDING_VERIFICATION_EXPIRY_DAYS",
    label: "Pending Verification Expiry (days)",
    description: "Days before unverified signup accounts expire.",
    category: "tuning",
    requirement: "optional",
    scope: "server",
  },
  {
    key: "INVOICE_REMINDER_COOLDOWN_DAYS",
    label: "Invoice Reminder Cooldown (days)",
    description: "Minimum days between automated overdue invoice reminders.",
    category: "tuning",
    requirement: "optional",
    scope: "server",
  },
  {
    key: "INVOICE_REMINDER_MAX_PER_INVOICE",
    label: "Max Reminders / Invoice",
    description: "Maximum number of automated reminder emails per invoice.",
    category: "tuning",
    requirement: "optional",
    scope: "server",
  },
  {
    key: "WAITLIST_NOTIFY_FANOUT",
    label: "Waitlist Notify Fanout",
    description: "How many waitlisted members are notified when a slot opens.",
    category: "tuning",
    requirement: "optional",
    scope: "server",
  },
  {
    key: "WAITLIST_OFFER_EXPIRY_HOURS",
    label: "Waitlist Offer Expiry (hrs)",
    description: "Hours a waitlisted member has to claim an offered slot.",
    category: "tuning",
    requirement: "optional",
    scope: "server",
  },
  {
    key: "REFERRAL_REFERRER_REWARD",
    label: "Referral Reward (Referrer)",
    description: "Default reward credited to the referring member.",
    category: "tuning",
    requirement: "optional",
    scope: "server",
  },
  {
    key: "REFERRAL_REFERRED_REWARD",
    label: "Referral Reward (Referred)",
    description: "Default reward credited to the newly referred member.",
    category: "tuning",
    requirement: "optional",
    scope: "server",
  },
  {
    key: "REFERRAL_REWARD_CURRENCY",
    label: "Referral Reward Currency",
    description: "Currency code for referral reward amounts.",
    category: "tuning",
    requirement: "optional",
    scope: "server",
  },
  {
    key: "RETAIN_AUDIT_LOGS_DAYS",
    label: "Retain Audit Logs (days)",
    description: "Retention period for automated audit log cleanup.",
    category: "tuning",
    requirement: "optional",
    scope: "server",
  },
  {
    key: "RETAIN_IDEMPOTENCY_DAYS",
    label: "Retain Idempotency Keys (days)",
    description: "Retention period for API idempotency records.",
    category: "tuning",
    requirement: "optional",
    scope: "server",
  },
  {
    key: "RETAIN_NOTIFICATIONS_DAYS",
    label: "Retain Notifications (days)",
    description: "Retention period for archived user notifications.",
    category: "tuning",
    requirement: "optional",
    scope: "server",
  },
  {
    key: "RETAIN_SYSTEM_EVENTS_DAYS",
    label: "Retain System Events (days)",
    description: "Retention period for operational system event logs.",
    category: "tuning",
    requirement: "optional",
    scope: "server",
  },
  {
    key: "FORCE_MIGRATIONS",
    label: "Force DB Migrations",
    description: "When set to true, forces schema migrations to rerun even if fingerprint matches.",
    category: "tuning",
    requirement: "optional",
    scope: "server",
  },
];

export function registerAdminHealthRoutes(app: Express): void {

  // ── GET /api/admin/health/database ──────────────────────────────────────────
  // Connection pool counters + pg_stat_activity + table bloat + cache hit rates.
  app.get(
    "/api/admin/health/database",
    authenticateToken, requireAdmin, requirePermission(PERMISSIONS.MONITORING_VIEW),
    async (_req: AuthRequest, res: Response) => {
      const client = await pool.connect();
      try {
        const [activeConns, tableStats, cacheHit] = await Promise.all([
          client.query<{ state: string | null; count: string; wait_event_type: string | null }>(
            `SELECT state, COUNT(*) AS count, wait_event_type
             FROM pg_stat_activity
             WHERE datname = current_database()
             GROUP BY state, wait_event_type
             ORDER BY count DESC`,
          ),
          client.query<{
            relname: string; n_live_tup: string; n_dead_tup: string;
            last_autovacuum: string | null; last_analyze: string | null;
          }>(
            `SELECT relname, n_live_tup, n_dead_tup, last_autovacuum, last_analyze
             FROM pg_stat_user_tables
             ORDER BY n_live_tup DESC LIMIT 20`,
          ),
          client.query<{ heap_hit_rate: string | null; idx_hit_rate: string | null }>(
            `SELECT
               ROUND(100.0 * SUM(heap_blks_hit)
                 / NULLIF(SUM(heap_blks_hit) + SUM(heap_blks_read), 0), 2) AS heap_hit_rate,
               ROUND(100.0 * SUM(idx_blks_hit)
                 / NULLIF(SUM(idx_blks_hit)  + SUM(idx_blks_read),  0), 2) AS idx_hit_rate
             FROM pg_statio_user_tables`,
          ),
        ]);

        res.json({
          pool: {
            total:   pool.totalCount,
            idle:    pool.idleCount,
            waiting: pool.waitingCount,
            max:     5,
          },
          connections: {
            byState: activeConns.rows.map((r) => ({
              state:         r.state ?? "unknown",
              count:         parseInt(r.count, 10),
              waitEventType: r.wait_event_type,
            })),
          },
          topTables: tableStats.rows.map((r) => ({
            table:          r.relname,
            liveRows:       parseInt(r.n_live_tup,  10),
            deadRows:       parseInt(r.n_dead_tup,  10),
            lastAutovacuum: r.last_autovacuum,
            lastAnalyze:    r.last_analyze,
          })),
          cacheHitRate: {
            heap:  parseFloat(cacheHit.rows[0]?.heap_hit_rate ?? "0"),
            index: parseFloat(cacheHit.rows[0]?.idx_hit_rate  ?? "0"),
          },
        });
      } catch (err: any) {
        console.error("[health/database]", err);
        res.status(500).json({ message: "Failed to load database health" });
      } finally {
        client.release();
      }
    },
  );

  // ── GET /api/admin/health/scheduler ─────────────────────────────────────────
  // Returns per-job health state (last run, consecutive failures, next approx run).
  app.get(
    "/api/admin/health/scheduler",
    authenticateToken, requireAdmin, requirePermission(PERMISSIONS.MONITORING_VIEW),
    async (_req: AuthRequest, res: Response) => {
      try {
        const jobs    = getJobStates();
        const failing = countFailingJobs();
        res.json({
          summary: {
            totalJobs:         jobs.length,
            failingJobs:       failing,
            healthyJobs:       jobs.filter((j) => j.status === "ok").length,
            idleJobs:          jobs.filter((j) => j.status === "idle").length,
          },
          jobs: jobs.map((j) => ({
            name:                 j.jobName,
            status:               j.status,
            lastRunAt:            j.lastRunAt,
            lastDurationMs:       j.lastDurationMs,
            consecutiveFailures:  j.consecutiveFailures,
            totalRuns:            j.totalRuns,
            totalFailures:        j.totalFailures,
            lastError:            j.lastError,
            lastItemCount:        j.lastItemCount,
          })),
        });
      } catch (err: any) {
        console.error("[health/scheduler]", err);
        res.status(500).json({ message: "Failed to load scheduler health" });
      }
    },
  );

  // ── GET /api/admin/health/rate-limiting ─────────────────────────────────────
  // Active rate-limit counters, blocked routes, top offenders.
  app.get(
    "/api/admin/health/rate-limiting",
    authenticateToken, requireAdmin, requirePermission(PERMISSIONS.MONITORING_VIEW),
    async (_req: AuthRequest, res: Response) => {
      try {
        const [activeRows, topRoutes, blockedRows] = await Promise.all([
          pool.query<{ cnt: string }>(
            `SELECT COUNT(*) AS cnt FROM rate_limit_hits WHERE reset_at > NOW()`,
          ),
          pool.query<{ key: string; hits: number; reset_at: string }>(
            `SELECT key, hits, reset_at
             FROM rate_limit_hits
             WHERE reset_at > NOW()
             ORDER BY hits DESC
             LIMIT 20`,
          ),
          pool.query<{ tier: string; blocked_count: string }>(
            `SELECT
               SPLIT_PART(key, ':', 1) AS tier,
               COUNT(*) AS blocked_count
             FROM rate_limit_hits
             WHERE reset_at > NOW() AND hits >= 5
             GROUP BY tier
             ORDER BY blocked_count DESC`,
          ),
        ]);

        res.json({
          activeCounters:     parseInt(activeRows.rows[0]?.cnt ?? "0", 10),
          topOffenders:       topRoutes.rows,
          blockedByTier:      blockedRows.rows,
          inProcessMetrics:   {
            uptime:    getMetricsSummary().uptimeMs,
            requests:  getMetricsSummary().totals.requests,
            errors5xx: getMetricsSummary().totals.errors5xx,
          },
        });
      } catch (err: any) {
        console.error("[health/rate-limiting]", err);
        res.status(500).json({ message: "Failed to load rate-limit health" });
      }
    },
  );

  // ── GET /api/admin/health/security ──────────────────────────────────────────
  // Login lockout status, failed-login trends, suspicious activity counts.
  app.get(
    "/api/admin/health/security",
    authenticateToken, requireAdmin, requirePermission(PERMISSIONS.MONITORING_VIEW),
    async (_req: AuthRequest, res: Response) => {
      const client = await pool.connect();
      try {
        const recentFailures = await client.query<{ cnt: string }>(
          `SELECT COUNT(*) AS cnt FROM login_attempts
           WHERE success = false AND created_at > NOW() - INTERVAL '1 hour'`,
        );
        const hardLockedEmails = await client.query<{ email: string; cnt: string }>(
          `SELECT email, COUNT(*) AS cnt
           FROM login_attempts
           WHERE success = false AND created_at > NOW() - INTERVAL '1 hour'
           GROUP BY email
           HAVING COUNT(*) >= 15
           ORDER BY cnt DESC
           LIMIT 10`,
        );
        const softLockedEmails = await client.query<{ email: string; cnt: string }>(
          `SELECT email, COUNT(*) AS cnt
           FROM login_attempts
           WHERE success = false AND created_at > NOW() - INTERVAL '15 minutes'
           GROUP BY email
           HAVING COUNT(*) >= 5
           ORDER BY cnt DESC
           LIMIT 10`,
        );
        const dailyTrend = await client.query<{ day: string; failures: string; successes: string }>(
          `SELECT
             DATE_TRUNC('day', created_at)::date AS day,
             COUNT(*) FILTER (WHERE success = false) AS failures,
             COUNT(*) FILTER (WHERE success = true)  AS successes
           FROM login_attempts
           WHERE created_at > NOW() - INTERVAL '7 days'
           GROUP BY day ORDER BY day DESC`,
        );
        const authEvents = await client.query<{ cnt: string }>(
          `SELECT COUNT(*) AS cnt FROM system_events
           WHERE event_type = 'auth_failure'
             AND created_at > NOW() - INTERVAL '24 hours'`,
        );

        res.json({
          summary: {
            failedLoginsLastHour:   parseInt(recentFailures.rows[0]?.cnt ?? "0", 10),
            hardLockedEmails:       hardLockedEmails.rows.length,
            softLockedEmails:       softLockedEmails.rows.length,
            authFailureEvents24h:   parseInt(authEvents.rows[0]?.cnt ?? "0", 10),
          },
          hardLocked:  hardLockedEmails.rows,
          softLocked:  softLockedEmails.rows,
          dailyTrend:  dailyTrend.rows,
        });
      } catch (err: any) {
        console.error("[health/security]", err);
        res.status(500).json({ message: "Failed to load security health" });
      } finally {
        client.release();
      }
    },
  );

  // ── GET /api/admin/health/financial ─────────────────────────────────────────
  // Reconciliation summary, unresolved financial alerts, ledger drift counts.
  app.get(
    "/api/admin/health/financial",
    authenticateToken, requireAdmin, requirePermission(PERMISSIONS.MONITORING_VIEW),
    async (_req: AuthRequest, res: Response) => {
      const client = await pool.connect();
      try {
        const reconSummary = await client.query<{ total: string; errors: string; criticals: string; last_run: string | null }>(
          `SELECT
             COUNT(*)                                                   AS total,
             COUNT(*) FILTER (WHERE severity = 'error')                AS errors,
             COUNT(*) FILTER (WHERE severity = 'critical')             AS criticals,
             MAX(run_at)                                                AS last_run
           FROM reconciliation_results
           WHERE run_at > NOW() - INTERVAL '24 hours'`,
        );
        const alertSummary = await client.query<{ status: string; cnt: string }>(
          `SELECT status, COUNT(*) AS cnt FROM financial_alerts GROUP BY status`,
        );
        const alertBySeverity = await client.query<{ severity: string; cnt: string }>(
          `SELECT severity, COUNT(*) AS cnt
           FROM financial_alerts
           WHERE status IN ('open', 'acknowledged')
           GROUP BY severity
           ORDER BY CASE severity WHEN 'critical' THEN 0 WHEN 'error' THEN 1 WHEN 'warning' THEN 2 ELSE 3 END`,
        );
        const ledgerDrift = await client.query<{ check_type: string; entity_id: string | null; message: string; run_at: string }>(
          `SELECT check_type, entity_id, message, run_at
           FROM reconciliation_results
           WHERE severity IN ('error', 'critical') AND resolved_at IS NULL
           ORDER BY run_at DESC LIMIT 10`,
        );
        const recentRecon = await client.query<{ check_type: string; severity: string; cnt: string }>(
          `SELECT check_type, severity, COUNT(*) AS cnt
           FROM reconciliation_results
           WHERE run_at > NOW() - INTERVAL '24 hours'
           GROUP BY check_type, severity
           ORDER BY CASE severity WHEN 'critical' THEN 0 WHEN 'error' THEN 1 ELSE 2 END`,
        );

        const alertStatusMap: Record<string, number> = {};
        for (const row of alertSummary.rows) {
          alertStatusMap[row.status] = parseInt(row.cnt, 10);
        }

        const r = reconSummary.rows[0];
        res.json({
          reconciliation: {
            last24hFindings:   parseInt(r?.total     ?? "0", 10),
            errorsLast24h:     parseInt(r?.errors    ?? "0", 10),
            criticalsLast24h:  parseInt(r?.criticals ?? "0", 10),
            lastRunAt:         r?.last_run ?? null,
            checkBreakdown:    recentRecon.rows,
            findingsByType:    recentRecon.rows,
          },
          alerts: {
            byStatus:    alertStatusMap,
            bySeverity:  alertBySeverity.rows.map((r) => ({
              severity: r.severity,
              count: parseInt(r.cnt, 10),
            })),
            unresolved:  (alertStatusMap["open"] ?? 0) + (alertStatusMap["acknowledged"] ?? 0),
          },
          ledgerDrift: ledgerDrift.rows,
        });
      } catch (err: any) {
        console.error("[health/financial]", err);
        res.status(500).json({ message: "Failed to load financial health" });
      } finally {
        client.release();
      }
    },
  );

  // ── GET /api/admin/integrations/env-status ──────────────────────────────────
  // SAFE READ-ONLY CHECKLIST: returns boolean presence/status metadata only.
  // Never returns secret values, prefixes, suffixes, hashes, or character counts.
  app.get(
    "/api/admin/integrations/env-status",
    authenticateToken,
    requireAdmin,
    async (_req: AuthRequest, res: Response) => {
      try {
        const items = ENV_VAR_SPECS.map((spec) => {
          const primary = evaluateEnvValue(process.env[spec.key]);
          let matchedAltKey: string | null = null;
          let altIsSet = false;
          let anyPlaceholder = primary.isPlaceholder;

          if (!primary.isSet && spec.altKeys?.length) {
            for (const alt of spec.altKeys) {
              const check = evaluateEnvValue(process.env[alt]);
              if (check.isSet) {
                altIsSet = true;
                matchedAltKey = alt;
                break;
              }
              if (check.isPlaceholder) anyPlaceholder = true;
            }
          }

          const isSet = primary.isSet || altIsSet;
          const isWeak =
            spec.key === "SESSION_SECRET" &&
            isSet &&
            ((process.env.SESSION_SECRET || "").trim().length < 32 ||
              (process.env.SESSION_SECRET || "").trim() === "careconnect-jwt-secret-key");

          return {
            key: spec.key,
            altKeys: spec.altKeys ?? [],
            matchedKey: primary.isSet ? spec.key : matchedAltKey,
            label: spec.label,
            description: spec.description,
            category: spec.category,
            requirement: spec.requirement,
            scope: spec.scope,
            groupNote: spec.groupNote ?? null,
            isSet,
            isPlaceholder: !isSet && anyPlaceholder,
            isWeak,
            source: primary.isSet ? "env" : altIsSet ? "fallback" : "none",
          };
        });

        const requiredItems = items.filter((i) => i.requirement === "required");
        const recommendedItems = items.filter((i) => i.requirement === "recommended");

        res.setHeader("Cache-Control", "no-store");
        res.json({
          checkedAt: new Date().toISOString(),
          runtimeEnv: process.env.NODE_ENV === "production" ? "production" : "development",
          summary: {
            total: items.length,
            setCount: items.filter((i) => i.isSet).length,
            missingCount: items.filter((i) => !i.isSet).length,
            requiredTotal: requiredItems.length,
            requiredSet: requiredItems.filter((i) => i.isSet && !i.isWeak).length,
            recommendedTotal: recommendedItems.length,
            recommendedSet: recommendedItems.filter((i) => i.isSet).length,
          },
          items,
        });
      } catch (err: any) {
        console.error("[integrations/env-status]", err);
        res.status(500).json({ message: "Failed to check environment status" });
      }
    },
  );
}
