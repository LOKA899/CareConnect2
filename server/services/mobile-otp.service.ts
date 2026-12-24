/**
 * Mobile OTP Verification Service (SMS + WhatsApp).
 *
 * Uses existing Twilio SMS (server/services/channels/sms.ts) and Twilio
 * WhatsApp (server/services/channels/whatsapp.ts) adapters.
 * Stores only SHA-256 OTP hashes in PostgreSQL with expiration, cooldown,
 * and max-attempt enforcement.
 */

import { randomInt, timingSafeEqual } from "crypto";
import { pool } from "../db";
import { hashOtp } from "../routes/shared/helpers";
import { isSmsConfigured, sendSms } from "./channels/sms";
import { isWhatsAppConfigured, sendWhatsApp } from "./channels/whatsapp";
import { normalizePhoneNumber, toAsciiDigits, type PhoneCountryHint } from "@shared/phone";
import { normalizeLang, type Lang } from "./i18n";

export type MobileOtpChannel = "sms" | "whatsapp";

const OTP_TTL_MS = 5 * 60 * 1000; // 5 minutes
const OTP_COOLDOWN_MS = 60 * 1000; // 60 seconds
const OTP_MAX_ATTEMPTS = 5;

let tableEnsured = false;

async function ensureOtpTable(): Promise<void> {
  if (tableEnsured) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS mobile_verification_otps (
      user_id VARCHAR PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      mobile_number TEXT NOT NULL,
      otp_hash TEXT NOT NULL,
      channel TEXT NOT NULL DEFAULT 'sms',
      expires_at TIMESTAMPTZ NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      last_sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  tableEnsured = true;
}

export function getMobileVerificationChannels() {
  return {
    sms: isSmsConfigured(),
    whatsapp: isWhatsAppConfigured(),
  };
}

function generateSixDigitCode(): string {
  return String(randomInt(100000, 1000000));
}

function timingSafeHexEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function formatOtpMessage(code: string, lang: Lang): string {
  if (lang === "fa") {
    return `کد تأیید GoldenLife شما: ${code}\nاین کد تا ۵ دقیقه معتبر است.`;
  }
  if (lang === "hu") {
    return `A GoldenLife ellenőrző kódod: ${code}. A kód 5 percig érvényes.`;
  }
  return `Your GoldenLife verification code is ${code}. It expires in 5 minutes.`;
}

export async function clearPendingMobileOtp(userId: string): Promise<void> {
  await ensureOtpTable();
  await pool.query(`DELETE FROM mobile_verification_otps WHERE user_id = $1`, [userId]);
}

export async function getMobileVerificationStatus(userId: string) {
  const res = await pool.query(
    `SELECT mobile_number, mobile_verified, mobile_verified_at FROM users WHERE id = $1 LIMIT 1`,
    [userId],
  );
  const row = res.rows[0];
  return {
    mobileNumber: row?.mobile_number ?? null,
    mobileVerified: Boolean(row?.mobile_verified),
    mobileVerifiedAt: row?.mobile_verified_at ?? null,
    channels: getMobileVerificationChannels(),
  };
}

export interface SendMobileOtpResult {
  ok: boolean;
  status: number;
  message: string;
  configured: boolean;
  channel?: MobileOtpChannel;
  mobileNumber?: string;
  expiresInSeconds?: number;
  retryAfterSeconds?: number;
  channels: { sms: boolean; whatsapp: boolean };
}

export async function sendMobileOtp(opts: {
  userId: string;
  rawMobileNumber?: string;
  channel?: MobileOtpChannel;
  countryHint?: PhoneCountryHint;
  lang?: string | null;
}): Promise<SendMobileOtpResult> {
  const channels = getMobileVerificationChannels();
  const userRes = await pool.query(
    `SELECT mobile_number, country_code, language_preference FROM users WHERE id = $1 LIMIT 1`,
    [opts.userId],
  );
  const userRow = userRes.rows[0];
  if (!userRow) {
    return { ok: false, status: 404, message: "User not found", configured: true, channels };
  }

  const countryHint = opts.countryHint ?? userRow.country_code;
  const targetRaw = opts.rawMobileNumber ?? userRow.mobile_number;
  const normalized = normalizePhoneNumber(targetRaw, countryHint);
  if (!normalized) {
    return {
      ok: false,
      status: 400,
      message: "Enter a valid mobile number including country code (e.g. +36201234567 or +989123456789).",
      configured: channels.sms || channels.whatsapp,
      channels,
    };
  }

  // Pick requested channel or auto-select the configured one
  let chosenChannel: MobileOtpChannel = opts.channel === "whatsapp" ? "whatsapp" : "sms";
  if (chosenChannel === "sms" && !channels.sms && channels.whatsapp && !opts.channel) {
    chosenChannel = "whatsapp";
  }

  const channelReady = chosenChannel === "whatsapp" ? channels.whatsapp : channels.sms;
  if (!channelReady) {
    const label = chosenChannel === "whatsapp" ? "WhatsApp" : "SMS";
    return {
      ok: false,
      status: 503,
      configured: false,
      channel: chosenChannel,
      mobileNumber: normalized,
      channels,
      message: `${label} verification is not configured on this server yet. Your number has been saved and can be verified once ${label} credentials are added.`,
    };
  }

  await ensureOtpTable();

  // Enforce resend cooldown
  const existingRes = await pool.query(
    `SELECT last_sent_at FROM mobile_verification_otps WHERE user_id = $1 LIMIT 1`,
    [opts.userId],
  );
  if (existingRes.rows.length) {
    const elapsed = Date.now() - new Date(existingRes.rows[0].last_sent_at).getTime();
    if (elapsed < OTP_COOLDOWN_MS) {
      const retryAfterSeconds = Math.ceil((OTP_COOLDOWN_MS - elapsed) / 1000);
      return {
        ok: false,
        status: 429,
        configured: true,
        channel: chosenChannel,
        retryAfterSeconds,
        channels,
        message: `Please wait ${retryAfterSeconds}s before requesting another code.`,
      };
    }
  }

  const code = generateSixDigitCode();
  const otpHash = hashOtp(code);
  const expiresAt = new Date(Date.now() + OTP_TTL_MS);
  const lang = normalizeLang(opts.lang || userRow.language_preference || "en");
  const body = formatOtpMessage(code, lang);

  // Dispatch through the chosen channel adapter
  const sendRes =
    chosenChannel === "whatsapp"
      ? await sendWhatsApp({ to: normalized, body })
      : await sendSms({ to: normalized, body });

  if (sendRes.status !== "sent") {
    return {
      ok: false,
      status: sendRes.status === "skipped" ? 503 : 502,
      configured: sendRes.status !== "skipped",
      channel: chosenChannel,
      channels,
      message: sendRes.error || `Failed to send verification code via ${chosenChannel.toUpperCase()}.`,
    };
  }

  // Persist normalized number (resetting mobile_verified if changed) and OTP hash
  const existingNormalized = normalizePhoneNumber(userRow.mobile_number, countryHint);
  if (existingNormalized !== normalized) {
    await pool.query(
      `UPDATE users SET mobile_number = $1, mobile_verified = FALSE, mobile_verified_at = NULL WHERE id = $2`,
      [normalized, opts.userId],
    );
  }

  await pool.query(
    `INSERT INTO mobile_verification_otps (user_id, mobile_number, otp_hash, channel, expires_at, attempts, last_sent_at, created_at)
     VALUES ($1, $2, $3, $4, $5, 0, NOW(), NOW())
     ON CONFLICT (user_id) DO UPDATE SET
       mobile_number = EXCLUDED.mobile_number,
       otp_hash = EXCLUDED.otp_hash,
       channel = EXCLUDED.channel,
       expires_at = EXCLUDED.expires_at,
       attempts = 0,
       last_sent_at = NOW()`,
    [opts.userId, normalized, otpHash, chosenChannel, expiresAt],
  );

  return {
    ok: true,
    status: 200,
    configured: true,
    channel: chosenChannel,
    mobileNumber: normalized,
    expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
    channels,
    message: `Verification code sent via ${chosenChannel === "whatsapp" ? "WhatsApp" : "SMS"}.`,
  };
}

export interface ConfirmMobileOtpResult {
  ok: boolean;
  status: number;
  message: string;
  mobileNumber?: string;
  mobileVerified?: boolean;
  mobileVerifiedAt?: string;
}

export async function confirmMobileOtp(opts: {
  userId: string;
  code: string;
}): Promise<ConfirmMobileOtpResult> {
  const cleanCode = toAsciiDigits(String(opts.code ?? "")).trim();
  if (!/^\d{6}$/.test(cleanCode)) {
    return { ok: false, status: 400, message: "Enter the 6-digit verification code." };
  }

  await ensureOtpTable();

  const otpRes = await pool.query(
    `SELECT mobile_number, otp_hash, expires_at, attempts FROM mobile_verification_otps WHERE user_id = $1 LIMIT 1`,
    [opts.userId],
  );
  if (!otpRes.rows.length) {
    return {
      ok: false,
      status: 400,
      message: "No active verification code found. Please request a new code.",
    };
  }

  const row = otpRes.rows[0];
  if (new Date(row.expires_at).getTime() < Date.now()) {
    await clearPendingMobileOtp(opts.userId);
    return {
      ok: false,
      status: 400,
      message: "Verification code expired. Please request a new code.",
    };
  }

  if (Number(row.attempts) >= OTP_MAX_ATTEMPTS) {
    await clearPendingMobileOtp(opts.userId);
    return {
      ok: false,
      status: 429,
      message: "Too many incorrect attempts. Please request a new code.",
    };
  }

  const submittedHash = hashOtp(cleanCode);
  if (!timingSafeHexEqual(submittedHash, String(row.otp_hash))) {
    await pool.query(
      `UPDATE mobile_verification_otps SET attempts = attempts + 1 WHERE user_id = $1`,
      [opts.userId],
    );
    const remaining = Math.max(0, OTP_MAX_ATTEMPTS - (Number(row.attempts) + 1));
    return {
      ok: false,
      status: 400,
      message:
        remaining > 0
          ? `Invalid verification code. ${remaining} attempt(s) remaining.`
          : "Too many incorrect attempts. Please request a new code.",
    };
  }

  // Ensure the number still matches and mark verified atomically
  const updated = await pool.query(
    `UPDATE users
        SET mobile_number = $1,
            mobile_verified = TRUE,
            mobile_verified_at = NOW()
      WHERE id = $2
      RETURNING mobile_number, mobile_verified, mobile_verified_at`,
    [row.mobile_number, opts.userId],
  );

  await clearPendingMobileOtp(opts.userId);

  const u = updated.rows[0];
  return {
    ok: true,
    status: 200,
    message: "Mobile number verified successfully.",
    mobileNumber: u?.mobile_number,
    mobileVerified: Boolean(u?.mobile_verified),
    mobileVerifiedAt: u?.mobile_verified_at ? new Date(u.mobile_verified_at).toISOString() : undefined,
  };
}
