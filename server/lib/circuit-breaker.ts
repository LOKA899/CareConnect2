/**
 * Circuit-Breaker / Fail-Fast Utilities
 *
 * `withTimeout<T>(promise, ms, fallback)` — resolves to the promise result if
 * it settles within `ms` milliseconds, or to `fallback` if it times out.
 * The original promise is still allowed to resolve silently; the timeout only
 * affects which value the *caller* receives.
 *
 * `getLoyaltyPointsSafe(userId)` — wraps the loyalty-points storage lookup in
 * a 1-second timeout so a slow Supabase round-trip never blocks the
 * appointment booking flow.  Returns 0 on timeout or DB error.
 *
 * Extend this file with additional circuit-breaker wrappers as needed.
 */

import type { NextFunction, Request, Response } from "express";
import { pool } from "../db";
import { roundToCents } from "./math";

export interface PlatformCircuitBreakerState {
  frozen: boolean;
  reason: string | null;
  frozenAt: string | null;
  frozenBy: string | null;
  frozenByName: string | null;
}

export const PLATFORM_FROZEN_MESSAGE =
  "Bookings and financial transactions are temporarily paused while platform maintenance is underway. Please try again shortly.";

const DEFAULT_BREAKER_STATE: PlatformCircuitBreakerState = {
  frozen: false,
  reason: null,
  frozenAt: null,
  frozenBy: null,
  frozenByName: null,
};

const BREAKER_CACHE_TTL_MS = 3_000;
let cachedBreakerState: PlatformCircuitBreakerState | null = null;
let cachedBreakerExpiresAt = 0;

export function parseCircuitBreakerState(rawValue: unknown): PlatformCircuitBreakerState {
  if (typeof rawValue !== "string" || !rawValue.trim()) {
    return { ...DEFAULT_BREAKER_STATE };
  }
  try {
    const parsed = JSON.parse(rawValue);
    if (!parsed || typeof parsed !== "object") return { ...DEFAULT_BREAKER_STATE };
    return {
      frozen: parsed.frozen === true,
      reason: typeof parsed.reason === "string" ? parsed.reason : null,
      frozenAt: typeof parsed.frozenAt === "string" ? parsed.frozenAt : null,
      frozenBy: typeof parsed.frozenBy === "string" ? parsed.frozenBy : null,
      frozenByName: typeof parsed.frozenByName === "string" ? parsed.frozenByName : null,
    };
  } catch {
    return { ...DEFAULT_BREAKER_STATE };
  }
}

export function invalidatePlatformCircuitBreakerCache(): void {
  cachedBreakerState = null;
  cachedBreakerExpiresAt = 0;
}

export async function getPlatformCircuitBreakerState(
  forceRefresh = false,
): Promise<PlatformCircuitBreakerState> {
  const now = Date.now();
  if (!forceRefresh && cachedBreakerState && now < cachedBreakerExpiresAt) {
    return cachedBreakerState;
  }
  try {
    const { rows } = await pool.query<{ value: string }>(
      `SELECT value FROM platform_settings WHERE key = 'platform_circuit_breaker' LIMIT 1`,
    );
    const state = rows.length
      ? parseCircuitBreakerState(rows[0].value)
      : { ...DEFAULT_BREAKER_STATE };
    cachedBreakerState = state;
    cachedBreakerExpiresAt = Date.now() + BREAKER_CACHE_TTL_MS;
    return state;
  } catch (err) {
    console.warn("[circuit-breaker] failed to read platform_circuit_breaker:", (err as Error)?.message ?? err);
    return cachedBreakerState ?? { ...DEFAULT_BREAKER_STATE };
  }
}

export async function isPlatformFrozen(forceRefresh = false): Promise<boolean> {
  const state = await getPlatformCircuitBreakerState(forceRefresh);
  return state.frozen === true;
}

export async function rejectIfPlatformFrozen(
  res: Response,
  message: string = PLATFORM_FROZEN_MESSAGE,
): Promise<boolean> {
  const state = await getPlatformCircuitBreakerState();
  if (!state.frozen) return false;
  res.status(503).json({
    message,
    code: "PLATFORM_FROZEN",
    frozen: true,
    frozenAt: state.frozenAt,
  });
  return true;
}

export function requirePlatformNotFrozen(message: string = PLATFORM_FROZEN_MESSAGE) {
  return async (_req: Request, res: Response, next: NextFunction) => {
    if (await rejectIfPlatformFrozen(res, message)) return;
    next();
  };
}

export function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  fallback: T,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const race = Promise.race<T>([
    promise,
    new Promise<T>((resolve) => {
      timer = setTimeout(() => resolve(fallback), ms);
    }),
  ]);
  race.finally(() => clearTimeout(timer)).catch(() => {});
  return race;
}

/**
 * Fetch the loyalty point balance for a user.
 *
 * Loyalty points are stored as `balance` on the `wallets` table (1 pt = $0.01
 * USD; floor to whole points).  If the query exceeds 1 second or fails for any
 * reason the function returns 0 so the booking flow is never blocked.
 */
export async function getLoyaltyPointsSafe(userId: string): Promise<number> {
  const query = pool
    .query<{ balance: string }>(
      "SELECT balance FROM wallets WHERE user_id = $1 LIMIT 1",
      [userId],
    )
    .then((result) =>
      result.rows[0] ? roundToCents(parseFloat(result.rows[0].balance)) : 0,
    )
    .catch(() => 0);

  return withTimeout(query, 1000, 0);
}
