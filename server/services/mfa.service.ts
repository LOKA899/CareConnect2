/**
 * MFA Service — Google Authenticator (TOTP) + Optional Email OTP Backup
 *
 * Configurable Admin MFA policy persisted in PostgreSQL (`admin_mfa_policy`).
 * Recovery codes and Email OTPs are SHA-256 hashed and compared in constant time.
 */

import { generateSecret, generateURI, verifySync } from "otplib";
import QRCode from "qrcode";
import jwt from "jsonwebtoken";
import { createHash, randomBytes, randomInt, timingSafeEqual } from "crypto";
import { pool } from "../db";
import { toAsciiDigits } from "@shared/phone";
import { resend, FROM_EMAIL } from "../routes/shared/helpers";
import { normalizeLang, t, type Lang } from "./i18n";
import { renderEvent } from "./email/templates";

export type AdminMfaMode = "off" | "optional" | "required";
export type MfaMethod = "totp" | "email";

export interface AdminMfaPolicy {
  mode: AdminMfaMode;
  allowTotp: boolean;
  allowEmailOtp: boolean;
  emailConfigured: boolean;
  updatedBy: string | null;
  updatedAt: string | null;
}

const ADMIN_ROLE_SET = new Set(["admin", "global_admin", "country_admin"]);

export function isAdminAccountRole(role: string | null | undefined): boolean {
  const normalized = typeof role === "string" ? role.trim().toLowerCase() : "";
  return Boolean(normalized && ADMIN_ROLE_SET.has(normalized));
}

// Ephemeral CSPRNG fallback avoids any hardcoded literal signing secret
const EPHEMERAL_MFA_SECRET = randomBytes(32).toString("hex");
function getMfaTokenSecret(): string {
  return process.env.SESSION_SECRET || process.env.JWT_SECRET || EPHEMERAL_MFA_SECRET;
}

export function issueMfaChallengeToken(userId: string): string {
  return jwt.sign({ mfa_challenge: true, userId }, getMfaTokenSecret(), { expiresIn: "15m" });
}

export function issueMfaSetupToken(userId: string): string {
  return jwt.sign({ mfa_setup_required: true, userId }, getMfaTokenSecret(), { expiresIn: "15m" });
}

export function verifyMfaChallengeToken(token: string): { userId: string } | null {
  try {
    const decoded = jwt.verify(token, getMfaTokenSecret()) as { mfa_challenge?: boolean; userId?: string };
    if (!decoded.mfa_challenge || !decoded.userId) return null;
    return { userId: decoded.userId };
  } catch {
    return null;
  }
}

export function verifyMfaSetupToken(token: string): { userId: string } | null {
  try {
    const decoded = jwt.verify(token, getMfaTokenSecret()) as { mfa_setup_required?: boolean; userId?: string };
    if (!decoded.mfa_setup_required || !decoded.userId) return null;
    return { userId: decoded.userId };
  } catch {
    return null;
  }
}

const EMAIL_OTP_TTL_MS = 5 * 60 * 1000;
const EMAIL_OTP_COOLDOWN_MS = 60 * 1000;
const EMAIL_OTP_MAX_ATTEMPTS = 5;

let tablesEnsured = false;

async function ensureMfaPolicyTables(): Promise<void> {
  if (tablesEnsured) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS admin_mfa_policy (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      mode TEXT NOT NULL DEFAULT 'optional' CHECK (mode IN ('off', 'optional', 'required')),
      allow_totp BOOLEAN NOT NULL DEFAULT TRUE,
      allow_email_otp BOOLEAN NOT NULL DEFAULT FALSE,
      updated_by VARCHAR REFERENCES users(id) ON DELETE SET NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    INSERT INTO admin_mfa_policy (id, mode, allow_totp, allow_email_otp)
    VALUES (1, 'optional', TRUE, FALSE)
    ON CONFLICT (id) DO NOTHING
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS mfa_email_otps (
      user_id VARCHAR PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      otp_hash TEXT NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      last_sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  tablesEnsured = true;
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function timingSafeHexEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

// ── Admin MFA Policy ──────────────────────────────────────────────────────────

export async function getAdminMfaPolicy(): Promise<AdminMfaPolicy> {
  await ensureMfaPolicyTables();
  const { rows } = await pool.query(
    `SELECT mode, allow_totp, allow_email_otp, updated_by, updated_at
       FROM admin_mfa_policy
      WHERE id = 1
      LIMIT 1`,
  );
  const row = rows[0];
  const rawMode = String(row?.mode ?? "optional").trim().toLowerCase();
  const mode: AdminMfaMode =
    rawMode === "off" || rawMode === "required" || rawMode === "optional" ? rawMode : "optional";
  return {
    mode,
    allowTotp: row?.allow_totp !== false,
    allowEmailOtp: Boolean(row?.allow_email_otp),
    emailConfigured: Boolean(resend),
    updatedBy: row?.updated_by ?? null,
    updatedAt: row?.updated_at ? new Date(row.updated_at).toISOString() : null,
  };
}

export async function updateAdminMfaPolicy(input: {
  mode: AdminMfaMode;
  allowTotp: boolean;
  allowEmailOtp: boolean;
  updatedBy: string;
}): Promise<AdminMfaPolicy> {
  await ensureMfaPolicyTables();
  await pool.query(
    `INSERT INTO admin_mfa_policy (id, mode, allow_totp, allow_email_otp, updated_by, updated_at)
     VALUES (1, $1, $2, $3, $4, NOW())
     ON CONFLICT (id) DO UPDATE SET
       mode = EXCLUDED.mode,
       allow_totp = EXCLUDED.allow_totp,
       allow_email_otp = EXCLUDED.allow_email_otp,
       updated_by = EXCLUDED.updated_by,
       updated_at = NOW()`,
    [input.mode, input.allowTotp, input.allowEmailOtp, input.updatedBy],
  );
  return getAdminMfaPolicy();
}

// ── TOTP helpers ───────────────────────────────────────────────────────────────

export function newTotpSecret(): string {
  return generateSecret();
}

export function checkTotpToken(secret: string, token: string): boolean {
  try {
    const clean = toAsciiDigits(String(token ?? "")).replace(/\s+/g, "");
    if (!/^\d{6}$/.test(clean)) return false;
    const result = verifySync({
      secret,
      token: clean,
      strategy: "totp",
      period: 30,
      digits: 6,
      algorithm: "sha1",
      epochTolerance: 30,
    });
    return typeof result === "boolean" ? result : Boolean(result?.valid);
  } catch {
    return false;
  }
}

export function buildOtpUri(secret: string, email: string, issuer = "GoldenLife"): string {
  return generateURI({ label: email, issuer, secret, strategy: "totp", digits: 6, period: 30, algorithm: "sha1" });
}

export async function buildQrCode(uri: string): Promise<string> {
  return QRCode.toDataURL(uri, { width: 220, margin: 1 });
}

// ── Recovery codes ─────────────────────────────────────────────────────────────

function normalizeRecoveryCode(code: string): string {
  return toAsciiDigits(String(code ?? "")).trim().toUpperCase().replace(/\s+/g, "");
}

function generateRecoveryCodes(n = 10): string[] {
  const codes: string[] = [];
  for (let i = 0; i < n; i++) {
    const code = randomBytes(5).toString("hex").toUpperCase();
    codes.push(`${code.slice(0, 5)}-${code.slice(5)}`);
  }
  return codes;
}

async function replaceRecoveryCodes(userId: string): Promise<string[]> {
  const plainCodes = generateRecoveryCodes(10);
  await pool.query(`DELETE FROM mfa_recovery_codes WHERE user_id = $1`, [userId]);
  for (const code of plainCodes) {
    await pool.query(
      `INSERT INTO mfa_recovery_codes (user_id, code_hash) VALUES ($1, $2)`,
      [userId, sha256Hex(code)],
    );
  }
  return plainCodes;
}

// ── DB operations ──────────────────────────────────────────────────────────────

export async function isMfaEnabled(userId: string): Promise<boolean> {
  const { rows } = await pool.query(
    `SELECT enabled FROM mfa_secrets WHERE user_id = $1 AND enabled = true LIMIT 1`,
    [userId],
  );
  return rows.length > 0;
}

export const isMfaRequired = isMfaEnabled;

export async function getStoredSecret(userId: string): Promise<string | null> {
  const { rows } = await pool.query(
    `SELECT secret FROM mfa_secrets WHERE user_id = $1 LIMIT 1`,
    [userId],
  );
  return rows[0]?.secret ?? null;
}

export type LoginMfaDecision =
  | { action: "none" }
  | { action: "challenge"; methods: MfaMethod[] }
  | { action: "setup_required"; methods: MfaMethod[] };

/**
 * Pure decision helper for login MFA enforcement so all policy x enrollment combinations
 * can be reasoned about and unit-tested deterministically.
 */
export function resolveLoginMfaDecision(input: {
  policy: Pick<AdminMfaPolicy, "mode" | "allowTotp" | "allowEmailOtp" | "emailConfigured">;
  isAdmin: boolean;
  totpEnrolled: boolean;
}): LoginMfaDecision {
  const { policy, isAdmin, totpEnrolled } = input;

  if (isAdmin) {
    const rawMode = String(policy.mode ?? "optional").trim().toLowerCase();
    const mode: AdminMfaMode =
      rawMode === "off" || rawMode === "required" || rawMode === "optional" ? rawMode : "optional";

    if (mode === "off") {
      return { action: "none" };
    }

    const emailAvailable = Boolean(policy.allowEmailOtp && policy.emailConfigured);
    const allowTotp = policy.allowTotp !== false;

    if (!allowTotp && !emailAvailable) {
      return { action: "none" };
    }

    if (mode === "required") {
      if (totpEnrolled) {
        const methods: MfaMethod[] = [];
        if (allowTotp) methods.push("totp");
        if (emailAvailable) methods.push("email");
        if (methods.length === 0) return { action: "none" };
        return { action: "challenge", methods };
      }
      if (allowTotp) {
        return { action: "setup_required", methods: emailAvailable ? ["totp", "email"] : ["totp"] };
      }
      if (emailAvailable) {
        return { action: "challenge", methods: ["email"] };
      }
      return { action: "none" };
    }

    // mode === "optional"
    if (totpEnrolled) {
      const methods: MfaMethod[] = [];
      if (allowTotp) methods.push("totp");
      if (emailAvailable) methods.push("email");
      if (methods.length === 0) return { action: "none" };
      return { action: "challenge", methods };
    }
    return { action: "none" };
  }

  // Non-admin users: only challenge if they personally enabled TOTP
  if (totpEnrolled) {
    return { action: "challenge", methods: ["totp"] };
  }
  return { action: "none" };
}

/**
 * Decides what MFA step is required when a user finishes primary auth.
 */
export async function evaluateLoginMfa(
  userId: string,
  role: string | null | undefined,
): Promise<LoginMfaDecision> {
  const [policy, totpEnrolled] = await Promise.all([
    getAdminMfaPolicy(),
    isMfaEnabled(userId),
  ]);
  return resolveLoginMfaDecision({
    policy,
    isAdmin: isAdminAccountRole(role),
    totpEnrolled,
  });
}

/**
 * Begin Google Authenticator / TOTP setup.
 * Note: Fresh plaintext recovery codes are issued when setup is verified in `verifyAndEnableMfa`.
 */
export async function beginMfaSetup(userId: string, email: string): Promise<{
  secret: string;
  qrCodeDataUrl: string;
  recoveryCodes: string[];
}> {
  const secret = newTotpSecret();
  const uri = buildOtpUri(secret, email);
  const qrCodeDataUrl = await buildQrCode(uri);

  await pool.query(
    `INSERT INTO mfa_secrets (user_id, secret, enabled)
     VALUES ($1, $2, false)
     ON CONFLICT (user_id) DO UPDATE SET secret = $2, enabled = false`,
    [userId, secret],
  );

  return { secret, qrCodeDataUrl, recoveryCodes: [] };
}

export async function confirmMfaSetup(userId: string, token: string): Promise<boolean> {
  const secret = await getStoredSecret(userId);
  if (!secret) return false;
  const valid = checkTotpToken(secret, token);
  if (!valid) return false;

  await pool.query(`UPDATE mfa_secrets SET enabled = true WHERE user_id = $1`, [userId]);
  return true;
}

export async function verifyMfaToken(userId: string, token: string): Promise<boolean> {
  const secret = await getStoredSecret(userId);
  if (!secret) return false;
  return checkTotpToken(secret, token);
}

export async function useRecoveryCode(userId: string, code: string): Promise<boolean> {
  const normalized = normalizeRecoveryCode(code);
  if (!normalized) return false;
  const targetHash = sha256Hex(normalized);
  const { rows } = await pool.query(
    `SELECT id, code_hash FROM mfa_recovery_codes
      WHERE user_id = $1 AND used = false`,
    [userId],
  );
  const matched = rows.find((r) => timingSafeHexEqual(targetHash, String(r.code_hash)));
  if (!matched) return false;

  await pool.query(
    `UPDATE mfa_recovery_codes SET used = true, used_at = NOW() WHERE id = $1`,
    [matched.id],
  );
  return true;
}

export async function disableMfa(userId: string): Promise<void> {
  await ensureMfaPolicyTables();
  await pool.query(`UPDATE mfa_secrets SET enabled = false WHERE user_id = $1`, [userId]);
  await pool.query(`DELETE FROM mfa_recovery_codes WHERE user_id = $1`, [userId]);
  await pool.query(`DELETE FROM mfa_email_otps WHERE user_id = $1`, [userId]);
  await pool
    .query(`UPDATE users SET two_factor_enabled = false, two_factor_secret = NULL WHERE id = $1`, [userId])
    .catch(() => null);
}

// ── Email OTP Backup (free via existing Resend setup) ─────────────────────────

export async function sendMfaEmailOtp(opts: {
  userId: string;
  email: string;
  lang?: string | null;
}): Promise<{ ok: boolean; status: number; message: string; retryAfterSeconds?: number }> {
  await ensureMfaPolicyTables();
  if (!resend) {
    return {
      ok: false,
      status: 503,
      message: "Email OTP backup is not configured on this server yet (RESEND_API_KEY missing).",
    };
  }

  const existing = await pool.query(
    `SELECT last_sent_at FROM mfa_email_otps WHERE user_id = $1 LIMIT 1`,
    [opts.userId],
  );
  if (existing.rows.length) {
    const elapsed = Date.now() - new Date(existing.rows[0].last_sent_at).getTime();
    if (elapsed < EMAIL_OTP_COOLDOWN_MS) {
      const retryAfterSeconds = Math.ceil((EMAIL_OTP_COOLDOWN_MS - elapsed) / 1000);
      return {
        ok: false,
        status: 429,
        retryAfterSeconds,
        message: `Please wait ${retryAfterSeconds}s before requesting another email code.`,
      };
    }
  }

  const code = String(randomInt(100000, 1000000));
  const codeHash = sha256Hex(code);
  const expiresAt = new Date(Date.now() + EMAIL_OTP_TTL_MS);

  const lang: Lang = normalizeLang(opts.lang || "en");
  const minutes = 5;
  const subject = t("auth.verify.subject", lang);
  const text = t("auth.verify.text", lang, { code, minutes });
  const html = renderEvent({
    lang,
    headingKey: "auth.verify.heading",
    introKey: "auth.verify.intro",
    details: [{ label: t("auth.code_label", lang), value: code }],
    notes: [t("auth.expires_note", lang, { minutes })],
  });

  await resend.emails.send({
    from: FROM_EMAIL,
    to: opts.email,
    subject: `${subject} (Admin Sign-In)`,
    html,
    text,
  });

  await pool.query(
    `INSERT INTO mfa_email_otps (user_id, otp_hash, expires_at, attempts, last_sent_at, created_at)
     VALUES ($1, $2, $3, 0, NOW(), NOW())
     ON CONFLICT (user_id) DO UPDATE SET
       otp_hash = EXCLUDED.otp_hash,
       expires_at = EXCLUDED.expires_at,
       attempts = 0,
       last_sent_at = NOW()`,
    [opts.userId, codeHash, expiresAt],
  );

  return { ok: true, status: 200, message: "Verification code sent to your email." };
}

export async function verifyMfaEmailOtp(opts: {
  userId: string;
  code: string;
}): Promise<{ ok: boolean; status: number; message: string }> {
  await ensureMfaPolicyTables();
  const clean = toAsciiDigits(String(opts.code ?? "")).trim();
  if (!/^\d{6}$/.test(clean)) {
    return { ok: false, status: 400, message: "Enter the 6-digit verification code." };
  }

  const { rows } = await pool.query(
    `SELECT otp_hash, expires_at, attempts FROM mfa_email_otps WHERE user_id = $1 LIMIT 1`,
    [opts.userId],
  );
  if (!rows.length) {
    return { ok: false, status: 400, message: "No active email code found. Please request a new code." };
  }

  const row = rows[0];
  if (new Date(row.expires_at).getTime() < Date.now()) {
    await pool.query(`DELETE FROM mfa_email_otps WHERE user_id = $1`, [opts.userId]);
    return { ok: false, status: 400, message: "Email verification code expired. Request a new code." };
  }
  if (Number(row.attempts) >= EMAIL_OTP_MAX_ATTEMPTS) {
    await pool.query(`DELETE FROM mfa_email_otps WHERE user_id = $1`, [opts.userId]);
    return { ok: false, status: 429, message: "Too many incorrect attempts. Request a new code." };
  }

  if (!timingSafeHexEqual(sha256Hex(clean), String(row.otp_hash))) {
    await pool.query(`UPDATE mfa_email_otps SET attempts = attempts + 1 WHERE user_id = $1`, [opts.userId]);
    const remaining = Math.max(0, EMAIL_OTP_MAX_ATTEMPTS - (Number(row.attempts) + 1));
    return {
      ok: false,
      status: 401,
      message: remaining > 0 ? `Invalid code. ${remaining} attempt(s) remaining.` : "Too many incorrect attempts.",
    };
  }

  await pool.query(`DELETE FROM mfa_email_otps WHERE user_id = $1`, [opts.userId]);
  return { ok: true, status: 200, message: "Email code verified." };
}

// ── Status & aliases ──────────────────────────────────────────────────────────

export async function getMfaStatus(userId: string): Promise<{
  enabled: boolean;
  recoveryCodesRemaining: number;
}> {
  const [enabledRow, codeRow] = await Promise.all([
    pool.query<{ enabled: boolean }>(
      `SELECT enabled FROM mfa_secrets WHERE user_id = $1 LIMIT 1`,
      [userId],
    ),
    pool.query<{ count: string }>(
      `SELECT COUNT(*) FROM mfa_recovery_codes WHERE user_id = $1 AND used = false`,
      [userId],
    ),
  ]);
  return {
    enabled: enabledRow.rows[0]?.enabled ?? false,
    recoveryCodesRemaining: parseInt(codeRow.rows[0]?.count ?? "0", 10),
  };
}

export async function setupMfa(
  userId: string,
  email: string,
): Promise<{ secret: string; qrCodeDataUrl: string; otpauthUrl: string }> {
  const result = await beginMfaSetup(userId, email);
  const otpauthUrl = buildOtpUri(result.secret, email);
  return { secret: result.secret, qrCodeDataUrl: result.qrCodeDataUrl, otpauthUrl };
}

export async function verifyAndEnableMfa(
  userId: string,
  code: string,
): Promise<{ success: boolean; recoveryCodes: string[] }> {
  const success = await confirmMfaSetup(userId, code);
  if (!success) return { success: false, recoveryCodes: [] };
  const recoveryCodes = await replaceRecoveryCodes(userId);
  return { success: true, recoveryCodes };
}

export async function generateNewRecoveryCodes(userId: string): Promise<string[]> {
  return replaceRecoveryCodes(userId);
}

export async function getMfaAdoptionStats(): Promise<{
  totalUsers: number;
  mfaEnabled: number;
  adminMfaEnabled: number;
  adoptionRate: number;
}> {
  const [totals, enabled, adminEnabled] = await Promise.all([
    pool.query<{ count: string }>(`SELECT COUNT(*) FROM users`),
    pool.query<{ count: string }>(`SELECT COUNT(*) FROM mfa_secrets WHERE enabled = true`),
    pool.query<{ count: string }>(
      `SELECT COUNT(*) FROM mfa_secrets ms
       JOIN users u ON u.id = ms.user_id
       WHERE ms.enabled = true AND u.role IN ('admin','global_admin','country_admin')`,
    ),
  ]);

  const totalUsers = parseInt(totals.rows[0].count, 10);
  const mfaEnabledCount = parseInt(enabled.rows[0].count, 10);
  const adminMfaEnabledCount = parseInt(adminEnabled.rows[0].count, 10);

  return {
    totalUsers,
    mfaEnabled: mfaEnabledCount,
    adminMfaEnabled: adminMfaEnabledCount,
    adoptionRate: totalUsers > 0 ? Math.round((mfaEnabledCount / totalUsers) * 100) : 0,
  };
}
