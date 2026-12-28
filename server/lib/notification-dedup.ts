/**
 * Persistent notification deduplication backed by PostgreSQL `idempotency_keys`.
 *
 * Why this exists:
 * - In-memory Sets/date strings reset on every server restart, causing cron
 *   reminders, summaries, and expiry alerts to resend as brand-new unread
 *   notifications after deployments/restarts.
 * - Multi-instance deployments and retried requests/webhooks need atomic,
 *   cross-process claims so each logical notification fires exactly once.
 *
 * Uses the existing `idempotency_keys` table (PRIMARY KEY (key, scope),
 * automatically pruned by `pruneOldData()` when `expires_at < NOW()`).
 * Every key is prefixed with its domain so it is also collision-free on older
 * schemas where `key` alone may be unique.
 *
 * Degrades gracefully to a bounded in-process Set when running against the
 * offline dev DB stub.
 */

import { createHash } from "crypto";
import { isOfflineFallbackActive, pool } from "../db";

const DEFAULT_SCOPE = "notification";
const MAX_FALLBACK_KEYS = 5_000;
const fallbackSeen = new Map<string, number>(); // key -> expiresAtMs

function pruneFallback(now: number): void {
  if (fallbackSeen.size < MAX_FALLBACK_KEYS) return;
  for (const [k, exp] of fallbackSeen) {
    if (exp <= now) fallbackSeen.delete(k);
  }
  if (fallbackSeen.size >= MAX_FALLBACK_KEYS) {
    const firstKey = fallbackSeen.keys().next().value;
    if (firstKey) fallbackSeen.delete(firstKey);
  }
}

function claimFallback(fullKey: string, ttlSeconds: number): boolean {
  const now = Date.now();
  const existingExp = fallbackSeen.get(fullKey);
  if (existingExp && existingExp > now) return false;
  pruneFallback(now);
  fallbackSeen.set(fullKey, now + ttlSeconds * 1000);
  return true;
}

function releaseFallback(fullKey: string): void {
  fallbackSeen.delete(fullKey);
}

/**
 * Normalize a raw dedup key so it stays compact and deterministic.
 * Keys longer than 200 chars are SHA-256 hashed.
 */
function normalizeKey(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length <= 200) return trimmed;
  return "h:" + createHash("sha256").update(trimmed).digest("hex");
}

/**
 * Atomically claim a persistent notification key for `ttlDays` days.
 * Returns `true` if this caller won the claim and should send the notification.
 * Returns `false` if this key was already claimed (duplicate / post-restart).
 */
export async function claimNotificationKey(
  rawKey: string,
  ttlDays: number = 30,
  scope: string = DEFAULT_SCOPE,
): Promise<boolean> {
  const ttlSeconds = Math.max(60, Math.round(ttlDays * 24 * 60 * 60));
  return claimNotificationKeySeconds(rawKey, ttlSeconds, scope);
}

/**
 * Atomically claim a persistent notification key for `ttlSeconds` seconds.
 */
export async function claimNotificationKeySeconds(
  rawKey: string,
  ttlSeconds: number,
  scope: string = DEFAULT_SCOPE,
): Promise<boolean> {
  const key = normalizeKey(rawKey);
  const fullKey = `${scope}:${key}`;
  const safeTtl = Math.max(30, Math.round(ttlSeconds));

  if (isOfflineFallbackActive()) {
    return claimFallback(fullKey, safeTtl);
  }

  try {
    // Clean up an expired entry for this exact key first so a legitimately
    // expired key can be re-claimed even before the hourly retention sweep runs.
    await pool.query(
      `DELETE FROM idempotency_keys
        WHERE key = $1 AND scope = $2 AND expires_at < NOW()`,
      [key, scope],
    );

    const res = await pool.query(
      `INSERT INTO idempotency_keys (key, scope, expires_at)
       VALUES ($1, $2, NOW() + make_interval(secs => $3))
       ON CONFLICT DO NOTHING`,
      [key, scope, safeTtl],
    );
    const claimed = (res.rowCount ?? 0) > 0;
    if (claimed) {
      fallbackSeen.set(fullKey, Date.now() + safeTtl * 1000);
    }
    return claimed;
  } catch (err: any) {
    // Offline DB stub or transient DB error — fall back to bounded in-process Set
    if (process.env.SUPABASE_DATABASE_URL || process.env.DATABASE_URL) {
      console.warn("[notification-dedup] DB claim failed, using in-process fallback:", err?.message);
    }
    return claimFallback(fullKey, safeTtl);
  }
}

/**
 * Release a previously claimed key (e.g. when delivery threw an error so the
 * next retry can legitimately attempt to send again).
 */
export async function releaseNotificationKey(
  rawKey: string,
  scope: string = DEFAULT_SCOPE,
): Promise<void> {
  const key = normalizeKey(rawKey);
  releaseFallback(`${scope}:${key}`);
  if (isOfflineFallbackActive()) return;
  try {
    await pool.query(
      `DELETE FROM idempotency_keys WHERE key = $1 AND scope = $2`,
      [key, scope],
    );
  } catch {
    // Best-effort cleanup
  }
}

/**
 * Build a short-window content-based dedup key to stop accidental double-fires
 * (e.g. double-clicks, retried webhooks, overlapping code paths) while still
 * allowing genuinely new notifications later.
 */
export function buildContentBurstKey(
  parts: Array<string | number | null | undefined>,
  windowSeconds: number = 120,
): string {
  const safeWindow = Math.max(15, Math.round(windowSeconds));
  const bucket = Math.floor(Date.now() / (safeWindow * 1000));
  const raw = parts.map((p) => String(p ?? "").trim().toLowerCase()).join("\x1f");
  const digest = createHash("sha256").update(raw).digest("hex").slice(0, 32);
  return `burst:${safeWindow}s:${bucket}:${digest}`;
}

/**
 * ISO week identifier (e.g. "2026-W52") in UTC for weekly persistent dedup keys.
 */
export function getIsoWeekKey(date: Date = new Date()): string {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}

/**
 * Backwards-compatibility guard for rows written *before* persistent dedup was
 * deployed: checks if an equivalent `user_notifications` row already exists in
 * PostgreSQL within the last `lookbackHours`.
 */
export async function hasRecentUserNotification(opts: {
  userId: string;
  titleEquals?: string;
  dataContains?: string;
  dataContainsAll?: string[];
  lookbackHours?: number;
}): Promise<boolean> {
  if (isOfflineFallbackActive()) return false;
  try {
    const conds: string[] = [`user_id = $1`];
    const params: any[] = [opts.userId];
    if (opts.lookbackHours && opts.lookbackHours > 0) {
      params.push(Math.round(opts.lookbackHours * 3600));
      conds.push(`created_at >= NOW() - make_interval(secs => $${params.length})`);
    }
    if (opts.titleEquals) {
      params.push(opts.titleEquals);
      conds.push(`title = $${params.length}`);
    }
    if (opts.dataContains) {
      params.push(`%${opts.dataContains}%`);
      conds.push(`COALESCE(data, '') ILIKE $${params.length}`);
    }
    if (opts.dataContainsAll?.length) {
      for (const needle of opts.dataContainsAll) {
        params.push(`%${needle}%`);
        conds.push(`COALESCE(data, '') ILIKE $${params.length}`);
      }
    }
    if (conds.length === 1) return false;
    const { rows } = await pool.query(
      `SELECT 1 FROM user_notifications WHERE ${conds.join(" AND ")} LIMIT 1`,
      params,
    );
    return rows.length > 0;
  } catch {
    return false;
  }
}
