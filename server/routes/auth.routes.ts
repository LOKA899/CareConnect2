/**
 * Authentication routes
 * Routes: 12 | Owner: auth | Auth: mixed (see each route) | Country isolation: N/A
 * Financial impact: no
 *
 * POST  /api/auth/register
 * POST  /api/auth/login
 * POST  /api/auth/logout
 * POST  /api/auth/refresh
 * GET   /api/auth/me
 * POST  /api/auth/verify-email
 * POST  /api/auth/lookup-pending
 * POST  /api/auth/resend-email-otp
 * POST  /api/auth/reset-password
 * POST  /api/auth/forgot-password
 * POST  /api/auth/complete-reset-password
 * PATCH /api/auth/profile
 * GET   /api/auth/verify-mobile/status
 * POST  /api/auth/verify-mobile/send
 * POST  /api/auth/verify-mobile/confirm
 * GET   /api/auth/google/config
 * GET   /api/auth/google/url
 * GET   /api/auth/google/callback
 * POST  /api/auth/google
 */

import type { Express, Request, Response } from "express";
import { randomInt } from "node:crypto";
import { randomBytes } from "crypto";
import { z } from "zod";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { storage } from "../storage";
import { pool } from "../db";
import { SUPPORTED_CURRENCY_CODES } from "@shared/currency";
import { authLimiter, otpLimiter } from "../middleware/rateLimiter";
import { validatePasswordStrength } from "../lib/password-policy";
import {
  recordLoginAttempt,
  checkLoginLockout,
  clearLoginAttempts,
  getFailedAttemptCount,
} from "../lib/login-protection";
import {
  type CountryCode,
  isCountryCode,
  isAdminRole,
} from "../middleware/country";
import {
  authenticateToken,
  optionalAuth,
  invalidateAuthCache,
  getCachedUser,
  JWT_SECRET,
  JWT_EXPIRES_IN,
  ACCESS_TOKEN_COOKIE_MAX_AGE,
  REFRESH_TOKEN_EXPIRES_IN,
  type AuthRequest,
} from "../middleware/auth";
import { clearAuthCookies, hashRefreshToken, issueAuthTokens } from "../lib/auth-tokens";
import {
  GOOGLE_STATE_COOKIE_NAME,
  buildGoogleAuthorizationUrl,
  consumeGoogleOAuthState,
  createGoogleOAuthState,
  exchangeGoogleCodeForProfile,
  getGoogleCallbackUrl,
  getGoogleClientId,
  getOAuthStateCookieOptions,
  isGoogleIdTokenConfigured,
  isGoogleOAuthConfigured,
  isTrustedSameOriginRequest,
  renderGoogleOAuthPopupHtml,
  sanitizeInternalRedirect,
  verifyGoogleIdToken,
  type GoogleUserProfile,
} from "../lib/google-oauth";
import {
  resend,
  FROM_EMAIL,
  hashOtp,
  generateOtp,
  OTP_COOLDOWN,
  fireAdminNotification,
} from "./shared/helpers";
import {
  evaluateLoginMfa,
  issueMfaChallengeToken,
  issueMfaSetupToken,
  type MfaMethod,
} from "../services/mfa.service";
import { normalizeLang, t, type Lang } from "../services/i18n";
import { renderEvent } from "../services/email/templates";
import { normalizePhoneNumber, samePhoneNumber } from "@shared/phone";
import {
  clearPendingMobileOtp,
  confirmMobileOtp,
  getMobileVerificationStatus,
  sendMobileOtp,
  type MobileOtpChannel,
} from "../services/mobile-otp.service";

function resolveAuthEmailLang(req: Request, userLang?: string | null): Lang {
  const headerLang =
    (typeof req.body?.language === "string" ? req.body.language : "") ||
    (typeof req.headers["x-app-language"] === "string" ? req.headers["x-app-language"] : "") ||
    (typeof req.headers["accept-language"] === "string" ? req.headers["accept-language"].split(",")[0] : "") ||
    userLang ||
    "en";
  return normalizeLang(headerLang);
}

function buildAuthEmail(kind: "verify" | "reset" | "verified", lang: Lang, code?: string, minutes?: number) {
  const subject = t(`auth.${kind}.subject`, lang);
  const text = t(`auth.${kind}.text`, lang, code ? { code, minutes } : undefined);
  const html = renderEvent({
    lang,
    headingKey: `auth.${kind}.heading`,
    introKey: `auth.${kind}.intro`,
    details: code
      ? [{ label: t("auth.code_label", lang), value: code }]
      : undefined,
    notes: minutes
      ? [t("auth.expires_note", lang, { minutes })]
      : undefined,
  });
  return { subject, text, html };
}

// ── Zod schema for registration — backend-enforced minimum ────────────────
const registerSchema = z.object({
  firstName: z.string().trim().min(2, "First name must be at least 2 characters").max(100),
  lastName: z.string().trim().min(2, "Last name must be at least 2 characters").max(100),
  email: z.string().trim().email("Invalid email address").max(254),
  password: z.string().min(6, "Password must be at least 6 characters").max(128),
  role: z.enum(["patient", "provider"]).optional().default("patient"),
  countryCode: z.enum(["HU", "IR"]).optional(),
  phone: z.string().trim().max(40).optional(),
  referralCode: z.string().trim().max(32).optional(),
  language: z.string().trim().max(10).optional(),
  legalAcceptances: z
    .array(
      z.object({
        documentId: z.string().min(1).max(128),
        versionId: z.string().min(1).max(128),
        consentType: z.string().max(64).optional(),
      })
    )
    .max(30)
    .optional(),
}).strip();

export function registerAuthRoutes(app: Express): void {

  // ── POST /api/auth/register ─────────────────────────────────────────────
  app.post("/api/auth/register", authLimiter, async (req: Request, res: Response) => {
    try {
      const parsed = registerSchema.safeParse(req.body);
      if (!parsed.success) {
        const firstError = parsed.error.errors[0];
        return res.status(400).json({ message: firstError?.message || "Invalid input" });
      }
      const { email: rawEmail, password, firstName, lastName, phone, role, referralCode, countryCode, language, legalAcceptances } = parsed.data;
      const email = rawEmail.trim().toLowerCase();

      // Section C — password policy enforcement
      const pwCheck = validatePasswordStrength(password);
      if (!pwCheck.valid) {
        return res.status(400).json({ message: pwCheck.errors[0], passwordErrors: pwCheck.errors });
      }

      const resolvedCountry: CountryCode = (countryCode as CountryCode) || "HU";

      let normalizedRegisterPhone: string | undefined = undefined;
      if (typeof phone === "string" && phone.trim().length > 0) {
        const parsedPhone = normalizePhoneNumber(phone, resolvedCountry);
        if (!parsedPhone) {
          return res.status(400).json({
            message: "Enter a valid phone number including country code (e.g. +36201234567 or +989123456789).",
          });
        }
        normalizedRegisterPhone = parsedPhone;
      }

      const existingUser = await storage.getUserByEmail(email);
      if (existingUser) {
        if (existingUser.isEmailVerified) {
          return res.status(400).json({
            code: "EMAIL_ALREADY_REGISTERED",
            message: "An account with this email already exists. Please sign in or use Forgot Password to set a password.",
          });
        }
        // Unverified account: regenerate OTP and redirect to verification.
        const otp = generateOtp();
        const otpHash = hashOtp(otp);
        const expiresAt = new Date(Date.now() + 5 * 60 * 1000);
        await storage.updateUserOtp(existingUser.id, {
          emailOtpHash: otpHash,
          emailOtpExpiresAt: expiresAt,
          otpAttempts: 0,
          lastOtpSentAt: new Date(),
        });
        if (resend) {
          try {
            const lang = resolveAuthEmailLang(req, existingUser.languagePreference);
            const mail = buildAuthEmail("verify", lang, otp, 5);
            await resend.emails.send({
              from: FROM_EMAIL,
              to: existingUser.email,
              subject: mail.subject,
              html: mail.html,
              text: mail.text,
            });
          } catch (emailError) {
            console.error("Failed to resend verification email (case B):", emailError);
          }
        }
        return res.status(202).json({
          verification_required: true,
          userId: existingUser.id,
          email: existingUser.email,
          accountStatus: "pending_verification",
          message: "A new verification code has been sent. Please check your email.",
        });
      }

      const hashedPassword = await bcrypt.hash(password, 10);

      let referrerUser: any = null;
      if (referralCode && typeof referralCode === "string" && referralCode.trim()) {
        try {
          referrerUser = await storage.getUserByReferralCode(referralCode);
        } catch {
          referrerUser = null;
        }
      }

      const safeRole = role === "provider" ? "provider" : "patient";
      const user = await storage.createUser({
        email,
        password: hashedPassword,
        firstName,
        lastName,
        phone: normalizedRegisterPhone,
        role: safeRole,
        countryCode: resolvedCountry,
        isEmailVerified: false,
        referredByUserId: referrerUser ? referrerUser.id : null,
      } as any);

      {
        const fullName = `${user.firstName ?? ""} ${user.lastName ?? ""}`.trim() || "New user";
        const isProviderSignup = safeRole === "provider";
        fireAdminNotification(
          isProviderSignup ? "provider_registered" : "user_registered",
          isProviderSignup ? "New provider signed up" : "New member signed up",
          `${fullName} registered as a ${isProviderSignup ? "provider" : "member"} via email.`,
          {
            providerName: isProviderSignup ? fullName : null,
            countryCode: resolvedCountry,
            severity: isProviderSignup ? "warning" : "info",
            actionType: isProviderSignup ? "provider_registered" : "user_registered",
            metadata: { userId: user.id, role: safeRole, method: "email", countryCode: resolvedCountry },
          },
        );
      }

      if (referrerUser && referrerUser.id !== user.id) {
        try {
          await storage.createReferral({
            referrerUserId: referrerUser.id,
            referredUserId: user.id,
          } as any);
        } catch (e) {
          console.warn("[referral] could not create referral row:", (e as Error).message);
        }
      }

      if (legalAcceptances && legalAcceptances.length > 0) {
        const ipAddress = (req.ip ?? req.headers["x-forwarded-for"]?.toString() ?? null);
        const userAgent = req.headers["user-agent"] ?? null;
        const langSnapshot = normalizeLang(language || user.languagePreference);
        for (const item of legalAcceptances) {
          try {
            const valid = await pool.query(
              `SELECT d.id AS document_id, v.id AS version_id, v.version
                 FROM legal_documents d
                 JOIN legal_document_versions v ON v.id = $2 AND v.document_id = d.id
                WHERE d.id = $1
                  AND d.status = 'published'
                  AND v.status = 'published'
                LIMIT 1`,
              [item.documentId, item.versionId]
            );
            if (!valid.rows.length) continue;
            await pool.query(
              `INSERT INTO legal_acceptances
                 (user_id, document_id, version_id, role_snapshot, ip_address, user_agent, source, metadata)
               VALUES ($1, $2, $3, $4, $5, $6, 'registration', $7)
               ON CONFLICT (user_id, version_id) DO NOTHING`,
              [
                user.id,
                valid.rows[0].document_id,
                valid.rows[0].version_id,
                safeRole,
                ipAddress,
                userAgent,
                JSON.stringify({
                  consentType: item.consentType || null,
                  language: langSnapshot,
                  version: valid.rows[0].version,
                }),
              ]
            );
          } catch (legalErr) {
            console.warn("[register] could not record legal acceptance:", (legalErr as Error).message);
          }
        }
      }

      const otp = generateOtp();
      const otpHash = hashOtp(otp);
      const expiresAt = new Date(Date.now() + 5 * 60 * 1000);

      await storage.updateUserOtp(user.id, {
        emailOtpHash: otpHash,
        emailOtpExpiresAt: expiresAt,
        otpAttempts: 0,
        lastOtpSentAt: new Date(),
      });

      if (resend) {
        try {
          const lang = resolveAuthEmailLang(req, user.languagePreference);
          const mail = buildAuthEmail("verify", lang, otp, 5);
          await resend.emails.send({
            from: FROM_EMAIL,
            to: user.email,
            subject: mail.subject,
            html: mail.html,
            text: mail.text,
          });
        } catch (emailError) {
          console.error("Failed to send verification email:", emailError);
        }
      }

      const { password: _, ...userWithoutPassword } = user;
      res.status(201).json({ user: userWithoutPassword, accountStatus: "pending_verification" });
    } catch (error: any) {
      if (error?.code === "23505") {
        return res.status(400).json({
          code: "EMAIL_ALREADY_REGISTERED",
          message: "An account with this email already exists. Please sign in or use Forgot Password to set a password.",
        });
      }
      console.error("Registration error:", error);
      res.status(500).json({ message: "Registration failed" });
    }
  });

  // ── POST /api/auth/login ────────────────────────────────────────────────
  app.post("/api/auth/login", authLimiter, async (req: Request, res: Response) => {
    try {
      const loginBody = z.object({
        email: z.string().trim().email("Valid email is required").max(254),
        password: z.string().min(1, "Password is required").max(128),
      }).safeParse(req.body ?? {});
      if (!loginBody.success) {
        return res.status(400).json({ message: "Email and password are required" });
      }
      const email = loginBody.data.email.toLowerCase();
      const password = loginBody.data.password;
      const clientIp = (req.ip ?? req.socket?.remoteAddress ?? "unknown").replace(/^::ffff:/, "");

      // Section B — brute-force lockout check (before any DB user lookup)
      const lockout = await checkLoginLockout(email, clientIp, pool);
      if (lockout.locked) {
        return res.status(429).json({
          code: "ACCOUNT_LOCKED",
          message: lockout.reason ?? "Too many failed attempts. Try again later.",
          retryAfterMs: lockout.retryAfterMs,
        });
      }

      const user = await storage.getUserByEmail(email);
      if (!user) {
        // Record failed attempt even for unknown email (prevents user enumeration via timing)
        await recordLoginAttempt(email, clientIp, false, pool);
        return res.status(401).json({ message: "Invalid email or password" });
      }

      const validPassword =
        typeof user.password === "string" && user.password.length > 0
          ? await bcrypt.compare(password, user.password)
          : false;
      if (!validPassword) {
        await recordLoginAttempt(email, clientIp, false, pool);
        const failCount = await getFailedAttemptCount(email, pool);
        const remaining = Math.max(0, 5 - failCount);
        return res.status(401).json({
          message: "Invalid email or password",
          attemptsRemaining: remaining > 0 ? remaining : undefined,
          willLockAfter: remaining === 0 ? "Account will be temporarily locked" : undefined,
        });
      }

      if (user.isSuspended) {
        await recordLoginAttempt(email, clientIp, false, pool);
        return res.status(403).json({
          code: "ACCOUNT_SUSPENDED",
          status: "suspended",
          reason: user.suspensionReason || null,
          message: `Your account has been suspended. Reason: ${user.suspensionReason || "No reason provided"}`,
        });
      }

      if (!user.isEmailVerified) {
        return res.status(403).json({
          message: "Please verify your email before logging in",
          isEmailVerified: false,
          userId: user.id,
        });
      }

      if (user.role === "provider") {
        const provider = await storage.getProviderByUserId(user.id);
        if (provider && provider.status === "suspended") {
          return res.status(403).json({
            code: "PROVIDER_SUSPENDED",
            status: "suspended",
            reason: (provider as any).suspensionReason || null,
            message: "Your provider account has been suspended.",
          });
        }
      }

      // Successful login — clear failure window and record success
      await clearLoginAttempts(email, pool);
      await recordLoginAttempt(email, clientIp, true, pool);

      // ── MFA challenge / forced enrollment intercept ───────────────────────
      const mfaDecision = await evaluateLoginMfa(user.id, user.role);
      if (mfaDecision.action === "setup_required") {
        const mfaToken = issueMfaSetupToken(user.id);
        return res.json({
          mfa_required: true,
          mfa_setup_required: true,
          mfa_token: mfaToken,
          mfa_methods: mfaDecision.methods,
        });
      }
      if (mfaDecision.action === "challenge") {
        const mfaToken = issueMfaChallengeToken(user.id);
        return res.json({
          mfa_required: true,
          mfa_setup_required: false,
          mfa_token: mfaToken,
          mfa_methods: mfaDecision.methods,
        });
      }
      // ─────────────────────────────────────────────────────────────────────

      await pool.query(`UPDATE users SET session_revoked_at = NULL WHERE id = $1`, [user.id]);
      const { accessToken } = await issueAuthTokens(res, user);

      invalidateAuthCache(user.id);
      pool.query(`UPDATE users SET last_login_at = NOW() WHERE id = $1`, [user.id]).catch(() => null);

      const { password: _, ...userWithoutPassword } = user;
      res.json({ user: userWithoutPassword, accessToken });
    } catch (error: any) {
      console.error("Login error:", error);
      res.status(500).json({ message: "Login failed" });
    }
  });

  // ── POST /api/auth/logout ───────────────────────────────────────────────
  app.post("/api/auth/logout", async (req: Request, res: Response) => {
    try {
      if (!isTrustedSameOriginRequest(req)) {
        return res.status(403).json({ message: "Forbidden cross-origin request" });
      }
      const refreshToken = req.cookies?.refreshToken;
      let userId: string | null = null;
      if (refreshToken) {
        const { rows } = await pool.query(
          `SELECT user_id FROM refresh_tokens WHERE token_hash = $1 LIMIT 1`,
          [hashRefreshToken(refreshToken)],
        );
        userId = rows[0]?.user_id ?? null;
      }
      try {
        const accessToken = req.cookies?.accessToken;
        if (accessToken) {
          const decoded = jwt.verify(accessToken, JWT_SECRET) as { id: string };
          if (decoded?.id) userId = decoded.id;
        }
      } catch {
        // ignore — token may be expired/invalid
      }
      if (refreshToken) {
        await storage.deleteRefreshTokenByHash(hashRefreshToken(refreshToken));
      }
      // Access tokens are stateless, so revoke the session timestamp as well
      // as deleting the refresh token. This makes logout effective immediately
      // for every access token issued before the logout.
      if (userId) {
        await pool.query(`UPDATE users SET session_revoked_at = NOW() WHERE id = $1`, [userId]);
        invalidateAuthCache(userId);
      }
      clearAuthCookies(res);
      res.json({ message: "Logged out successfully" });
    } catch {
      res.status(500).json({ message: "Logout failed" });
    }
  });

  // ── POST /api/auth/refresh ──────────────────────────────────────────────
  app.post("/api/auth/refresh", async (req: Request, res: Response) => {
    try {
      const refreshToken = req.cookies?.refreshToken || req.body.refreshToken;
      if (!refreshToken) {
        return res.status(401).json({ message: "Refresh token required" });
      }

       const tokenHash = hashRefreshToken(refreshToken);
       // Consume the token in the same statement that validates expiry. This
       // makes two concurrent refresh requests unable to both rotate it.
       const consumed = await pool.query(
         `DELETE FROM refresh_tokens
          WHERE token_hash = $1 AND expires_at > NOW()
          RETURNING user_id, expires_at, created_at`,
         [tokenHash],
       );
       const storedToken = consumed.rows[0];
       if (!storedToken) {
        return res.status(401).json({ message: "Invalid or expired refresh token" });
      }

       const user = await storage.getUser(storedToken.user_id);
      if (!user) {
        return res.status(401).json({ message: "User not found" });
      }
       if (
         (user as any).sessionRevokedAt &&
         new Date((user as any).sessionRevokedAt) >= new Date(storedToken.created_at)
       ) {
         return res.status(401).json({ message: "Session revoked" });
       }
       if (user.isSuspended || !user.isEmailVerified) {
         return res.status(403).json({ message: "Account is not eligible for authentication" });
       }

       await pool.query(`UPDATE users SET session_revoked_at = NULL WHERE id = $1`, [user.id]);
       const { accessToken } = await issueAuthTokens(res, user, { mfaVerified: true });

      res.json({ accessToken });
    } catch {
      res.status(500).json({ message: "Token refresh failed" });
    }
  });

  // ── GET /api/auth/me ────────────────────────────────────────────────────
  app.get("/api/auth/me", optionalAuth, async (req: AuthRequest, res: Response) => {
    try {
      // This endpoint is also the session probe used by the public app shell.
      // Anonymous visitors are a valid state, not an authorization failure.
      if (!req.user) return res.json({ user: null });
      const cached = getCachedUser(req.user!.id);
      if (cached) return res.json({ user: cached });
      const user = await storage.getUser(req.user!.id);
      if (!user) return res.status(404).json({ message: "User not found" });
      const { password: _, ...userWithoutPassword } = user;
      res.json({ user: userWithoutPassword });
    } catch {
      res.status(500).json({ message: "Failed to get user" });
    }
  });

  // ── POST /api/auth/verify-email ─────────────────────────────────────────
  app.post("/api/auth/verify-email", otpLimiter, async (req: Request, res: Response) => {
    try {
      const verifyParsed = z.object({
        userId: z.string().trim().min(1).max(128),
        otp: z.string().trim().min(1).max(32),
      }).safeParse(req.body ?? {});
      if (!verifyParsed.success) return res.status(400).json({ message: "Missing data" });
      const { userId, otp } = verifyParsed.data;

      const user = await storage.getUser(userId);
      if (!user) return res.status(404).json({ message: "User not found" });
      if (user.isEmailVerified) return res.status(400).json({ message: "Email already verified" });

      if (!user.emailOtpExpiresAt || new Date(user.emailOtpExpiresAt) < new Date()) {
        return res.status(400).json({ message: "OTP expired" });
      }
      if (user.otpAttempts >= 5) {
        return res.status(400).json({ message: "Too many attempts. Please resend." });
      }

      if (user.emailOtpHash !== hashOtp(otp)) {
        await storage.updateUserOtp(userId, {
          emailOtpHash: user.emailOtpHash,
          emailOtpExpiresAt: user.emailOtpExpiresAt,
          otpAttempts: user.otpAttempts + 1,
        });
        return res.status(400).json({ message: "Invalid OTP" });
      }

      await storage.verifyUserEmail(userId);

      // Auto-seed a draft provider row so new providers land on the dashboard
      // immediately after verification instead of getting a 403 on /api/provider/me.
      if (user.role === "provider") {
        const existingProv = await storage.getProviderByUserId(userId);
        if (!existingProv) {
          try {
            await storage.createProvider({
              userId,
              status: "draft",
              isVerified: false,
              isActive: true,
              countryCode: user.countryCode || "HU",
            } as any);
          } catch (e) {
            console.warn("[verify-email] Failed to auto-seed provider draft row:", (e as Error).message);
          }
        }
      }

      invalidateAuthCache(userId);

      if (resend) {
        try {
          const lang = resolveAuthEmailLang(req, user.languagePreference);
          const mail = buildAuthEmail("verified", lang);
          await resend.emails.send({
            from: FROM_EMAIL,
            to: user.email,
            subject: mail.subject,
            html: mail.html,
            text: mail.text,
          });
        } catch (e) { console.error("Verify confirmation email error", e); }
      }

      res.json({ message: "Email verified successfully", accountStatus: "active" });
    } catch {
      res.status(500).json({ message: "Verification failed" });
    }
  });

  // ── POST /api/auth/lookup-pending ───────────────────────────────────────
  app.post("/api/auth/lookup-pending", otpLimiter, async (req: Request, res: Response) => {
    try {
      const lookupParsed = z.object({
        email: z.string().trim().email().max(254),
      }).safeParse(req.body ?? {});
      if (!lookupParsed.success) {
        return res.status(400).json({ message: "Email required" });
      }
      const user = await storage.getUserByEmail(lookupParsed.data.email.toLowerCase());
      if (!user || user.isEmailVerified) {
        return res.status(404).json({ message: "No pending verification found for this email." });
      }
      return res.json({ userId: user.id, email: user.email });
    } catch {
      res.status(500).json({ message: "Lookup failed" });
    }
  });

  // ── POST /api/auth/resend-email-otp ────────────────────────────────────
  app.post("/api/auth/resend-email-otp", otpLimiter, async (req: Request, res: Response) => {
    try {
      const resendParsed = z.object({
        userId: z.string().trim().min(1).max(128),
      }).safeParse(req.body ?? {});
      if (!resendParsed.success) return res.status(400).json({ message: "User ID required" });
      const { userId } = resendParsed.data;

      const user = await storage.getUser(userId);
      if (!user) return res.status(404).json({ message: "User not found" });
      if (user.isEmailVerified) return res.status(400).json({ message: "Email already verified" });

      const lastSent = user.lastOtpSentAt ? new Date(user.lastOtpSentAt).getTime() : 0;
      if (Date.now() - lastSent < OTP_COOLDOWN) {
        return res.status(429).json({ message: "Please wait 60s before resending" });
      }

      const otp = generateOtp();
      await storage.updateUserOtp(userId, {
        emailOtpHash: hashOtp(otp),
        emailOtpExpiresAt: new Date(Date.now() + 5 * 60 * 1000),
        otpAttempts: 0,
        lastOtpSentAt: new Date(),
      });

      if (resend) {
        const lang = resolveAuthEmailLang(req, user.languagePreference);
        const mail = buildAuthEmail("verify", lang, otp, 5);
        await resend.emails.send({
          from: FROM_EMAIL,
          to: user.email,
          subject: mail.subject,
          html: mail.html,
          text: mail.text,
        });
      }

      res.json({ message: "OTP sent successfully" });
    } catch {
      res.status(500).json({ message: "Failed to resend OTP" });
    }
  });

  // ── POST /api/auth/reset-password (Change password or set first password for Google users) ──
  app.post("/api/auth/reset-password", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const { currentPassword, newPassword } = req.body ?? {};
      if (typeof newPassword !== "string" || !newPassword || newPassword.length > 128) {
        return res.status(400).json({ message: "New password is required" });
      }

      const pwCheck = validatePasswordStrength(newPassword);
      if (!pwCheck.valid) {
        return res.status(400).json({ message: pwCheck.errors[0], passwordErrors: pwCheck.errors });
      }

      const user = await storage.getUser(req.user!.id);
      if (!user) return res.status(404).json({ message: "User not found" });

      const isGoogleOnly = (user as any).authProvider === "google";
      if (!isGoogleOnly) {
        if (typeof currentPassword !== "string" || !currentPassword) {
          return res.status(400).json({ message: "Current password is required" });
        }
        const validPassword = await bcrypt.compare(currentPassword, user.password);
        if (!validPassword) {
          return res.status(400).json({ message: "Incorrect current password" });
        }
      }

      const hashedPassword = await bcrypt.hash(newPassword, 10);
      const nextAuthProvider = isGoogleOnly ? "both" : (user as any).authProvider || "local";
      const updatedUser = await storage.updateUser(user.id, {
        password: hashedPassword,
        authProvider: nextAuthProvider,
      } as any);

      if (!isGoogleOnly) {
        // Password changes invalidate every access and refresh token issued
        // before the change, including sessions on other devices.
        await pool.query(`UPDATE users SET session_revoked_at = NOW() WHERE id = $1`, [user.id]);
        await storage.deleteRefreshTokensByUser(user.id);
      }

      invalidateAuthCache(user.id);
      const safeUser = updatedUser ? (() => { const { password: _, ...rest } = updatedUser; return rest; })() : undefined;
      res.json({
        message: isGoogleOnly
          ? "Password set successfully. You can now sign in with Google or your email and password."
          : "Password updated successfully",
        authProvider: nextAuthProvider,
        user: safeUser,
      });
    } catch {
      res.status(500).json({ message: "Failed to update password" });
    }
  });

  // ── POST /api/auth/forgot-password ─────────────────────────────────────
  app.post("/api/auth/forgot-password", authLimiter, async (req: Request, res: Response) => {
    try {
      const rawEmail = req.body?.email;
      const email = typeof rawEmail === "string" && rawEmail.trim().length <= 254 ? rawEmail.trim().toLowerCase() : "";
      if (!email) {
        return res.json({ message: "If an account exists with this email, you will receive a reset link." });
      }
      const user = await storage.getUserByEmail(email);

      if (!user) {
        return res.json({ message: "If an account exists with this email, you will receive a reset link." });
      }

      const resetCode = randomInt(100000, 1000000).toString();
      const resetHash = hashOtp(resetCode);
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000); // 15 minutes

      await storage.updateUserOtp(user.id, {
        emailOtpHash: resetHash,
        emailOtpExpiresAt: expiresAt,
        otpAttempts: 0,
        lastOtpSentAt: new Date(),
      });

      if (resend) {
        try {
          const lang = resolveAuthEmailLang(req, user.languagePreference);
          const mail = buildAuthEmail("reset", lang, resetCode, 15);
          await resend.emails.send({
            from: FROM_EMAIL,
            to: user.email,
            subject: mail.subject,
            html: mail.html,
            text: mail.text,
          });
        } catch (emailError) {
          console.error("Failed to send reset email:", emailError);
        }
      } else {
        // RESEND_API_KEY not configured — log a non-PII warning only (never log the code or email)
        console.warn("[auth] RESEND_API_KEY not set — password reset code not delivered via email");
      }

      res.json({ message: "If an account exists with this email, you will receive a reset link." });
    } catch {
      res.status(500).json({ message: "Failed to process forgot password request" });
    }
  });

  // ── POST /api/auth/complete-reset-password ──────────────────────────────
  app.post("/api/auth/complete-reset-password", otpLimiter, async (req: Request, res: Response) => {
    try {
      const resetParsed = z.object({
        email: z.string().trim().email().max(254),
        code: z.string().trim().min(1).max(32),
        newPassword: z.string().min(1).max(128),
      }).safeParse(req.body ?? {});
      if (!resetParsed.success) {
        return res.status(400).json({ message: "Missing required fields" });
      }
      const { email: rawEmail, code, newPassword } = resetParsed.data;

      const pwCheck = validatePasswordStrength(newPassword);
      if (!pwCheck.valid) {
        return res.status(400).json({ message: pwCheck.errors[0], passwordErrors: pwCheck.errors });
      }

      const email = rawEmail.trim().toLowerCase();
      const user = await storage.getUserByEmail(email);
      if (!user) return res.status(400).json({ message: "Invalid or expired reset code" });

      if (!user.emailOtpExpiresAt || new Date(user.emailOtpExpiresAt) < new Date()) {
        return res.status(400).json({ message: "Reset code expired" });
      }
      if (user.otpAttempts >= 5) {
        return res.status(400).json({ message: "Too many attempts. Please request a new code." });
      }

      if (!user.emailOtpHash || user.emailOtpHash !== hashOtp(code.trim())) {
        await storage.updateUserOtp(user.id, {
          emailOtpHash: user.emailOtpHash,
          emailOtpExpiresAt: user.emailOtpExpiresAt,
          otpAttempts: user.otpAttempts + 1,
        });
        return res.status(400).json({ message: "Invalid reset code" });
      }

      const hashedPassword = await bcrypt.hash(newPassword, 10);
      const nextAuthProvider = (user as any).authProvider === "google" ? "both" : ((user as any).authProvider || "local");
      await storage.updateUser(user.id, {
        password: hashedPassword,
        authProvider: nextAuthProvider,
        emailOtpHash: null,
        emailOtpExpiresAt: null,
        otpAttempts: 0,
      } as any);
      // A password reset is a credential compromise boundary: revoke all
      // existing sessions before allowing the user to sign in again.
      await pool.query(`UPDATE users SET session_revoked_at = NOW() WHERE id = $1`, [user.id]);
      await storage.deleteRefreshTokensByUser(user.id);
      invalidateAuthCache(user.id);

      res.json({
        message: "Password reset successfully. You can now login with your new password.",
        authProvider: nextAuthProvider,
      });
    } catch (error) {
      console.error("Complete password reset error:", error);
      res.status(500).json({ message: "Failed to reset password" });
    }
  });

  // ── PATCH /api/auth/profile ─────────────────────────────────────────────
  app.patch("/api/auth/profile", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const optShortStr = (max = 200) => z.string().trim().max(max).nullable().optional();
      const optCoord = z.preprocess((v) => (v === "" ? null : v), z.coerce.number().finite().min(-180).max(180).nullable().optional());
      const profileSchema = z.object({
        firstName: z.string().trim().min(1).max(100).optional(),
        lastName: z.string().trim().min(1).max(100).optional(),
        phone: optShortStr(40),
        mobileNumber: optShortStr(40),
        address: optShortStr(300),
        addressLine2: optShortStr(300),
        city: optShortStr(120),
        state: optShortStr(120),
        zipCode: optShortStr(40),
        country: optShortStr(120),
        placeId: optShortStr(255),
        formattedAddress: optShortStr(500),
        savedLatitude: optCoord,
        savedLongitude: optCoord,
        avatarUrl: z.string().max(500000).nullable().optional(),
        gallery: z.array(z.string().max(500000)).max(20).optional(),
        gender: optShortStr(40),
        dateOfBirth: z.union([z.string().max(64), z.date(), z.null()]).optional(),
        preferredPronouns: optShortStr(60),
        occupation: optShortStr(120),
        maritalStatus: optShortStr(40),
        socialNumber: optShortStr(64),
        emergencyContactName: optShortStr(120),
        emergencyContactPhone: optShortStr(40),
        emergencyContactRelation: optShortStr(80),
        bloodGroup: optShortStr(16),
        heightCm: z.union([z.null(), z.literal(""), z.coerce.number().finite().min(20).max(300)]).optional(),
        weightKg: z.union([z.null(), z.literal(""), z.string().trim().max(16), z.coerce.number().finite().min(1).max(500)]).optional(),
        knownAllergies: z.string().max(2000).nullable().optional(),
        medicalConditions: z.string().max(2000).nullable().optional(),
        currentMedications: z.string().max(2000).nullable().optional(),
        pastSurgeries: z.string().max(2000).nullable().optional(),
        insuranceProvider: optShortStr(200),
        insurancePolicyNumber: optShortStr(120),
        primaryCarePhysician: optShortStr(160),
        languagePreference: z.enum(["en", "hu", "fa", ""]).nullable().optional(),
        preferredCurrency: z.string().trim().max(10).nullable().optional(),
        timezone: optShortStr(100),
        countryCode: z.string().trim().max(10).optional(),
      }).strip();

      const profileParsed = profileSchema.safeParse(req.body ?? {});
      if (!profileParsed.success) {
        return res.status(400).json({ message: profileParsed.error.errors[0]?.message || "Invalid profile fields" });
      }
      const parsedBody = profileParsed.data;

      let currentUser: any = undefined;
      const needsCurrentUser =
        parsedBody.countryCode !== undefined ||
        parsedBody.phone !== undefined ||
        parsedBody.mobileNumber !== undefined;
      if (needsCurrentUser) {
        currentUser = await storage.getUser(req.user!.id);
      }

      if (parsedBody.countryCode !== undefined) {
        if (isAdminRole(req.user!.role)) {
          return res.status(403).json({ message: "Admins cannot change their own country" });
        }
        if (!isCountryCode(parsedBody.countryCode)) {
          return res.status(400).json({ message: "Invalid country" });
        }
        const currentCountry = (currentUser as any)?.countryCode as CountryCode | undefined;
        if (currentCountry && parsedBody.countryCode !== currentCountry) {
          const [appts, invs, prov] = await Promise.all([
            storage.getAppointmentsByPatient(req.user!.id).catch(() => []),
            storage.getInvoicesByPatient(req.user!.id).catch(() => []),
            storage.getProviderByUserId(req.user!.id).catch(() => undefined),
          ]);
          if ((appts && appts.length > 0) || (invs && invs.length > 0) || prov) {
            return res.status(409).json({
              message:
                "Your country cannot be changed because your account already has appointments, invoices, or a provider profile. Please contact support.",
              code: "COUNTRY_CHANGE_BLOCKED",
            });
          }
        }
      }

      const isSafeProfileImageUrl = (raw: unknown): boolean => {
        if (raw === null || raw === "") return true;
        if (typeof raw !== "string") return false;
        if (/^\/uploads\/avatars\/[a-zA-Z0-9._-]+$/.test(raw)) return true;
        if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(raw)) return true;
        try {
          const u = new URL(raw);
          return u.protocol === "https:";
        } catch {
          return false;
        }
      };

      const updateData: any = { ...parsedBody };
      if (updateData.avatarUrl !== undefined && !isSafeProfileImageUrl(updateData.avatarUrl)) {
        return res.status(400).json({ message: "Invalid avatar URL" });
      }
      if (updateData.gallery !== undefined) {
        if (!Array.isArray(updateData.gallery) || updateData.gallery.some((u: unknown) => !isSafeProfileImageUrl(u))) {
          return res.status(400).json({ message: "Invalid gallery image URL" });
        }
      }

      const effectiveCountry: CountryCode =
        (parsedBody.countryCode as CountryCode) ||
        (currentUser?.countryCode as CountryCode) ||
        (req.user!.countryCode as CountryCode) ||
        "HU";

      if (updateData.phone !== undefined) {
        const rawPhone = updateData.phone === null ? "" : String(updateData.phone).trim();
        if (!rawPhone) {
          updateData.phone = null;
        } else {
          const normalized = normalizePhoneNumber(rawPhone, effectiveCountry);
          if (!normalized) {
            return res.status(400).json({
              message: "Enter a valid phone number including country code (e.g. +36201234567 or +989123456789).",
              field: "phone",
            });
          }
          updateData.phone = normalized;
        }
      }

      let mobileChanged = false;
      let mobileVerificationReset = false;
      if (updateData.mobileNumber !== undefined) {
        const rawMobile = updateData.mobileNumber === null ? "" : String(updateData.mobileNumber).trim();
        if (!rawMobile) {
          updateData.mobileNumber = null;
        } else {
          const normalized = normalizePhoneNumber(rawMobile, effectiveCountry);
          if (!normalized) {
            return res.status(400).json({
              message: "Enter a valid mobile number including country code (e.g. +36201234567 or +989123456789).",
              field: "mobileNumber",
            });
          }
          updateData.mobileNumber = normalized;
        }

        const prevMobile = (currentUser as any)?.mobileNumber ?? null;
        const nextMobile = updateData.mobileNumber ?? null;
        if (!samePhoneNumber(prevMobile, nextMobile, effectiveCountry)) {
          mobileChanged = true;
          updateData.mobileVerified = false;
          updateData.mobileVerifiedAt = null;
          mobileVerificationReset = Boolean((currentUser as any)?.mobileVerified);
        }
      }

      if (typeof updateData.dateOfBirth === "string" && updateData.dateOfBirth) {
        const dob = new Date(updateData.dateOfBirth);
        if (Number.isNaN(dob.getTime())) {
          return res.status(400).json({ message: "Invalid date of birth" });
        }
        updateData.dateOfBirth = dob;
      } else if (updateData.dateOfBirth === "") {
        updateData.dateOfBirth = null;
      }
      if (updateData.heightCm !== undefined && updateData.heightCm !== null && updateData.heightCm !== "") {
        const n = Number(updateData.heightCm);
        updateData.heightCm = Number.isFinite(n) ? Math.round(n) : null;
      } else if (updateData.heightCm === "") {
        updateData.heightCm = null;
      }
      if (updateData.weightKg === "") {
        updateData.weightKg = null;
      } else if (typeof updateData.weightKg === "number") {
        updateData.weightKg = String(updateData.weightKg);
      }
      if (updateData.languagePreference === "") {
        updateData.languagePreference = "en";
      }

      const ALLOWED_CURRENCIES = SUPPORTED_CURRENCY_CODES;
      if (typeof updateData.preferredCurrency === "string" && updateData.preferredCurrency.trim() !== "") {
        updateData.preferredCurrency = updateData.preferredCurrency.trim().toUpperCase();
      }
      if (
        updateData.preferredCurrency !== undefined &&
        updateData.preferredCurrency !== null &&
        updateData.preferredCurrency !== "" &&
        !ALLOWED_CURRENCIES.includes(updateData.preferredCurrency)
      ) {
        return res.status(400).json({
          message: `Invalid currency "${updateData.preferredCurrency}". Allowed values: ${ALLOWED_CURRENCIES.join(", ")}`,
          allowedValues: ALLOWED_CURRENCIES,
        });
      }
      // Normalise empty string → null (no preference set)
      if (updateData.preferredCurrency === "") updateData.preferredCurrency = null;

      if (Object.keys(updateData).length === 0) {
        const user = await storage.getUser(req.user!.id);
        if (!user) return res.status(404).json({ message: "User not found" });
        const { password: _, ...userWithoutPassword } = user;
        return res.json({ user: userWithoutPassword, mobileVerificationReset: false });
      }

      const geoFieldsTouched =
        updateData.address !== undefined ||
        updateData.city !== undefined ||
        updateData.state !== undefined ||
        updateData.zipCode !== undefined ||
        updateData.country !== undefined;
      const missingUserCoords =
        updateData.savedLatitude == null || updateData.savedLongitude == null;
      if (geoFieldsTouched && missingUserCoords) {
        const queryText = [
          updateData.address,
          updateData.city,
          updateData.state,
          updateData.zipCode,
          updateData.country,
        ]
          .map((v) => (typeof v === "string" ? v.trim() : ""))
          .filter(Boolean)
          .join(", ");
        if (queryText.length >= 4) {
          try {
            const { geocodeAddressCached } = await import("../services/location.service");
            const geo = await geocodeAddressCached(queryText);
            if (geo) {
              updateData.savedLatitude = geo.latitude;
              updateData.savedLongitude = geo.longitude;
              if (!updateData.placeId && geo.placeId) updateData.placeId = geo.placeId;
              if (!updateData.formattedAddress && geo.formattedAddress) {
                updateData.formattedAddress = geo.formattedAddress;
              }
            }
          } catch {
            // Non-fatal: save address text even if geocoding is unavailable.
          }
        }
      }

      const user = await storage.updateUser(req.user!.id, updateData);
      if (!user) return res.status(404).json({ message: "User not found" });

      if (mobileChanged) {
        await clearPendingMobileOtp(req.user!.id).catch((err) => {
          console.warn("[mobile-otp] failed to clear pending OTP:", err?.message || err);
        });
      }

      invalidateAuthCache(req.user!.id);
      const { password: _, ...userWithoutPassword } = user;
      res.json({ user: userWithoutPassword, mobileVerificationReset });
    } catch (error) {
      console.error("Profile update error:", error);
      res.status(500).json({ message: "Failed to update profile" });
    }
  });

  // ── GET /api/auth/verify-mobile/status ──────────────────────────────────
  app.get("/api/auth/verify-mobile/status", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const status = await getMobileVerificationStatus(req.user!.id);
      res.json(status);
    } catch (error) {
      console.error("[GET /api/auth/verify-mobile/status] error:", error);
      res.status(500).json({ message: "Failed to fetch mobile verification status" });
    }
  });

  // ── POST /api/auth/verify-mobile/send ───────────────────────────────────
  app.post("/api/auth/verify-mobile/send", authenticateToken, otpLimiter, async (req: AuthRequest, res: Response) => {
    try {
      const rawChannel = req.body?.channel;
      if (rawChannel !== undefined && rawChannel !== "sms" && rawChannel !== "whatsapp") {
        return res.status(400).json({ message: "Invalid channel. Use 'sms' or 'whatsapp'." });
      }
      const lang = resolveAuthEmailLang(req, (req.user as any)?.languagePreference);
      const result = await sendMobileOtp({
        userId: req.user!.id,
        rawMobileNumber: req.body?.mobileNumber,
        channel: rawChannel as MobileOtpChannel | undefined,
        countryHint: req.user?.countryCode,
        lang,
      });
      if (result.ok) {
        invalidateAuthCache(req.user!.id);
      }
      return res.status(result.status).json({
        ...result,
        smsConfigured: result.channels.sms,
        whatsappConfigured: result.channels.whatsapp,
      });
    } catch (error) {
      console.error("[POST /api/auth/verify-mobile/send] error:", error);
      res.status(500).json({ message: "Failed to send verification code" });
    }
  });

  // ── POST /api/auth/verify-mobile/confirm ────────────────────────────────
  app.post("/api/auth/verify-mobile/confirm", authenticateToken, otpLimiter, async (req: AuthRequest, res: Response) => {
    try {
      const result = await confirmMobileOtp({
        userId: req.user!.id,
        code: req.body?.code,
      });
      if (result.ok) {
        invalidateAuthCache(req.user!.id);
      }
      return res.status(result.status).json(result);
    } catch (error) {
      console.error("[POST /api/auth/verify-mobile/confirm] error:", error);
      res.status(500).json({ message: "Failed to confirm verification code" });
    }
  });

  // ── DEV-ONLY: get token without rate limit (requires explicit opt-in in local dev) ──
  const devAuthRoutesEnabled =
    process.env.NODE_ENV === "development" &&
    process.env.ENABLE_DEV_AUTH_ROUTES === "true";

  if (devAuthRoutesEnabled) {
    app.post("/api/dev/get-token", async (req: Request, res: Response) => {
      const { email, password } = req.body;
      if (!email || !password) return res.status(400).json({ message: "email + password required" });
      try {
        const user = await storage.getUserByEmail(email);
        if (!user) return res.status(404).json({ message: "User not found" });
        const valid = await bcrypt.compare(password, user.password!);
        if (!valid) return res.status(401).json({ message: "Wrong password" });
        if (!user.isEmailVerified) return res.status(403).json({ message: "Email not verified" });
        const accessToken = jwt.sign(
          { id: user.id, email: user.email, role: user.role },
          JWT_SECRET,
          { expiresIn: JWT_EXPIRES_IN }
        );
        const { password: _, ...userWithoutPassword } = user;
        res.json({ user: userWithoutPassword, accessToken });
      } catch (e: any) {
        res.status(500).json({ message: e.message });
      }
    });
  }

  // ── DEV-ONLY: insert provider document by URL (requires explicit opt-in in local dev) ─
  if (devAuthRoutesEnabled) {
    app.post("/api/dev/insert-document", async (req: Request, res: Response) => {
      const { userId, documentType, documentUrl, fileName } = req.body;
      if (!userId || !documentType || !documentUrl)
        return res.status(400).json({ message: "userId, documentType, documentUrl required" });
      try {
        const prov = await storage.getProviderByUserId(userId);
        if (!prov) return res.status(404).json({ message: "Provider not found for userId" });
        // Upsert: if same type exists, update; otherwise insert
        const { rows: existing } = await pool.query(
          `SELECT id FROM provider_documents WHERE provider_id = $1 AND document_type = $2 LIMIT 1`,
          [prov.id, documentType]
        );
        let doc;
        if (existing.length > 0) {
          const { rows } = await pool.query(
            `UPDATE provider_documents SET document_url=$1, file_name=$2, verification_status='pending', updated_at=NOW()
             WHERE id=$3 RETURNING *`,
            [documentUrl, fileName || null, existing[0].id]
          );
          doc = rows[0];
        } else {
          const { rows } = await pool.query(
            `INSERT INTO provider_documents (id, provider_id, document_type, document_url, file_name,
               verification_status, document_criticality, expiry_required, reminder_days_before, created_at)
             VALUES (gen_random_uuid()::text, $1, $2, $3, $4, 'pending', 'mandatory', true, 30, NOW())
             RETURNING *`,
            [prov.id, documentType, documentUrl, fileName || null]
          );
          doc = rows[0];
        }
        res.json({ ok: true, doc });
      } catch (e: any) {
        res.status(500).json({ message: e.message });
      }
    });
  }

  // ── DEV-ONLY: force verify email (requires explicit opt-in in local dev) ────────────
  if (devAuthRoutesEnabled) {
    app.post("/api/dev/force-verify", async (req: Request, res: Response) => {
      const { userId } = req.body;
      if (!userId) return res.status(400).json({ message: "userId required" });
      try {
        const user = await storage.getUser(userId);
        if (!user) return res.status(404).json({ message: "User not found" });
        await storage.verifyUserEmail(userId);
        // Auto-seed provider draft row if needed
        if (user.role === "provider") {
          const existingProv = await storage.getProviderByUserId(userId);
          if (!existingProv) {
            try {
              await storage.createProvider({
                userId,
                status: "draft",
                isVerified: false,
                isActive: true,
                countryCode: user.countryCode || "HU",
              } as any);
            } catch (e) {
              console.warn("[dev/force-verify] provider draft seed:", (e as Error).message);
            }
          }
        }
        invalidateAuthCache(userId);
        res.json({ ok: true, userId, role: user.role });
      } catch (e: any) {
        res.status(500).json({ message: e.message });
      }
    });
  }

  // ── Google OAuth 2.0 / OpenID Connect (Login & Registration) ─────────────
  async function completeGoogleAuthentication(
    req: Request,
    res: Response,
    profile: GoogleUserProfile,
    opts: {
      mode: "login" | "register";
      role: "patient" | "provider";
      countryCode: "HU" | "IR";
      referralCode?: string;
      consentsAccepted: boolean;
      redirectTo: string;
      retried?: boolean;
    },
  ): Promise<
    | {
        ok: true;
        mfaRequired: true;
        mfaToken: string;
        mfaMethods: MfaMethod[];
        mfaSetupRequired: boolean;
        redirectTo: string;
      }
    | {
        ok: true;
        mfaRequired: false;
        user: any;
        accessToken: string;
        isNewUser: boolean;
        redirectTo: string;
      }
    | {
        ok: false;
        status: number;
        code?: string;
        reason?: string | null;
        message: string;
      }
  > {
    const email = profile.email.trim().toLowerCase();
    let user = await storage.getUserByGoogleId(profile.sub);
    if (!user) {
      user = await storage.getUserByEmail(email);
    }

    const safeRedirect = sanitizeInternalRedirect(opts.redirectTo);
    const resolveRoleRedirect = (role: string, isNewUser: boolean): string => {
      if (role === "provider") {
        if (isNewUser && (safeRedirect === "/" || safeRedirect === "/provider/dashboard")) {
          return "/provider/dashboard?tab=profile";
        }
        if (safeRedirect === "/") {
          return "/provider/home";
        }
        return safeRedirect;
      }
      if (role === "patient" && safeRedirect.startsWith("/provider")) {
        return "/dashboard";
      }
      return safeRedirect;
    };

    if (user) {
      if (user.isSuspended) {
        return {
          ok: false,
          status: 403,
          code: "ACCOUNT_SUSPENDED",
          reason: user.suspensionReason || null,
          message: `Your account has been suspended. Reason: ${user.suspensionReason || "No reason provided"}`,
        };
      }

      if (user.role === "provider") {
        const provider = await storage.getProviderByUserId(user.id);
        if (provider && provider.status === "suspended") {
          return {
            ok: false,
            status: 403,
            code: "PROVIDER_SUSPENDED",
            reason: (provider as any).suspensionReason || null,
            message: "Your provider account has been suspended.",
          };
        }
        if (!provider) {
          try {
            await storage.createProvider({
              userId: user.id,
              status: "draft",
              isVerified: false,
              isActive: true,
              countryCode: user.countryCode || "HU",
            } as any);
          } catch (e) {
            console.warn("[google-auth] provider draft seed:", (e as Error).message);
          }
        }
      }

      const existingGoogleId = (user as any).googleId as string | null | undefined;
      if (existingGoogleId && existingGoogleId !== profile.sub) {
        return {
          ok: false,
          status: 409,
          code: "GOOGLE_ACCOUNT_MISMATCH",
          message: "This email address is already linked to a different Google account.",
        };
      }

      const updates: Record<string, any> = {};
      if (user.email !== email) updates.email = email;
      if (!existingGoogleId) updates.googleId = profile.sub;
      if (!user.avatarUrl && profile.picture) updates.avatarUrl = profile.picture;

      if (!user.isEmailVerified) {
        // Security: if someone pre-registered this email without verifying it,
        // replace the unverified password and clear pending OTPs when the real
        // Google account owner claims the email.
        updates.password = await bcrypt.hash(randomBytes(32).toString("hex"), 10);
        updates.authProvider = "google";
        updates.isEmailVerified = true;
        updates.emailOtpHash = null;
        updates.emailOtpExpiresAt = null;
        updates.otpAttempts = 0;
      } else if ((user as any).authProvider === "local") {
        updates.authProvider = "both";
      }

      if (Object.keys(updates).length > 0) {
        const updated = await storage.updateUser(user.id, updates);
        if (updated) user = updated;
      }

      const existingRedirect = resolveRoleRedirect(user.role, false);
      const mfaDecision = await evaluateLoginMfa(user.id, user.role);
      if (mfaDecision.action === "setup_required") {
        return {
          ok: true,
          mfaRequired: true,
          mfaSetupRequired: true,
          mfaToken: issueMfaSetupToken(user.id),
          mfaMethods: mfaDecision.methods,
          redirectTo: existingRedirect,
        };
      }
      if (mfaDecision.action === "challenge") {
        return {
          ok: true,
          mfaRequired: true,
          mfaSetupRequired: false,
          mfaToken: issueMfaChallengeToken(user.id),
          mfaMethods: mfaDecision.methods,
          redirectTo: existingRedirect,
        };
      }

      await pool.query(`UPDATE users SET session_revoked_at = NULL WHERE id = $1`, [user.id]);
      const { accessToken } = await issueAuthTokens(res, user);
      invalidateAuthCache(user.id);
      pool.query(`UPDATE users SET last_login_at = NOW() WHERE id = $1`, [user.id]).catch(() => null);

      const { password: _, ...userWithoutPassword } = user;
      return {
        ok: true,
        mfaRequired: false,
        user: userWithoutPassword,
        accessToken,
        isNewUser: false,
        redirectTo: existingRedirect,
      };
    }

    // Create a brand-new user authenticated by Google
    const safeRole: "patient" | "provider" = opts.role === "provider" ? "provider" : "patient";
    const resolvedCountry: CountryCode = isCountryCode(opts.countryCode) ? opts.countryCode : "HU";

    let referrerUser: any = null;
    if (opts.referralCode && opts.referralCode.trim()) {
      try {
        referrerUser = await storage.getUserByReferralCode(opts.referralCode.trim());
      } catch {
        referrerUser = null;
      }
    }

    const randomPasswordHash = await bcrypt.hash(randomBytes(32).toString("hex"), 10);
    let createdUser: any;
    try {
      createdUser = await storage.createUser({
        email,
        password: randomPasswordHash,
        firstName: profile.firstName,
        lastName: profile.lastName,
        role: safeRole,
        countryCode: resolvedCountry,
        isEmailVerified: true,
        googleId: profile.sub,
        authProvider: "google",
        avatarUrl: profile.picture || null,
        referredByUserId: referrerUser ? referrerUser.id : null,
      } as any);
    } catch (err: any) {
      if (err?.code === "23505" && !opts.retried) {
        // Concurrent signup race for the same email/Google ID: retry once cleanly.
        const raced =
          (await storage.getUserByGoogleId(profile.sub)) ||
          (await storage.getUserByEmail(email));
        if (raced) {
          return completeGoogleAuthentication(req, res, profile, { ...opts, retried: true });
        }
      }
      throw err;
    }

    if (referrerUser && referrerUser.id !== createdUser.id) {
      try {
        await storage.createReferral({
          referrerUserId: referrerUser.id,
          referredUserId: createdUser.id,
        } as any);
      } catch (e) {
        console.warn("[google-auth] referral error:", (e as Error).message);
      }
    }

    if (safeRole === "provider") {
      try {
        const existingProv = await storage.getProviderByUserId(createdUser.id);
        if (!existingProv) {
          await storage.createProvider({
            userId: createdUser.id,
            status: "draft",
            isVerified: false,
            isActive: true,
            countryCode: resolvedCountry,
          } as any);
        }
      } catch (e) {
        console.warn("[google-auth] provider draft seed:", (e as Error).message);
      }
    } else if (opts.consentsAccepted) {
      const consentTypes = ["treatment", "privacy", "telemedicine", "terms", "declaration"];
      await Promise.all(
        consentTypes.map((consentType) =>
          storage
            .createPatientConsent({
              userId: createdUser.id,
              consentType,
              isAccepted: true,
              consentVersion: "1.0",
              ipAddress: String(req.ip || req.headers["x-forwarded-for"] || req.socket.remoteAddress || ""),
              userAgent: String(req.headers["user-agent"] || ""),
            } as any)
            .catch(() => null),
        ),
      );
    }

    await pool.query(`UPDATE users SET session_revoked_at = NULL WHERE id = $1`, [createdUser.id]);
    const { accessToken } = await issueAuthTokens(res, createdUser);
    invalidateAuthCache(createdUser.id);
    pool.query(`UPDATE users SET last_login_at = NOW() WHERE id = $1`, [createdUser.id]).catch(() => null);

    {
      const fullName = `${createdUser.firstName ?? ""} ${createdUser.lastName ?? ""}`.trim() || "New user";
      const isProviderSignup = createdUser.role === "provider";
      fireAdminNotification(
        isProviderSignup ? "provider_registered" : "user_registered",
        isProviderSignup ? "New provider signed up" : "New member signed up",
        `${fullName} registered as a ${isProviderSignup ? "provider" : "member"} via Google.`,
        {
          providerName: isProviderSignup ? fullName : null,
          countryCode: (createdUser as any).countryCode ?? null,
          severity: isProviderSignup ? "warning" : "info",
          actionType: isProviderSignup ? "provider_registered" : "user_registered",
          metadata: {
            userId: createdUser.id,
            role: createdUser.role,
            method: "google",
            countryCode: (createdUser as any).countryCode ?? null,
          },
        },
      );
    }

    const { password: _, ...userWithoutPassword } = createdUser;
    return {
      ok: true,
      mfaRequired: false,
      user: userWithoutPassword,
      accessToken,
      isNewUser: true,
      redirectTo: resolveRoleRedirect(createdUser.role, true),
    };
  }

  // ── GET /api/auth/google/config ─────────────────────────────────────────
  app.get("/api/auth/google/config", (req: Request, res: Response) => {
    res.json({
      configured: isGoogleOAuthConfigured(),
      idTokenConfigured: isGoogleIdTokenConfigured(),
      clientId: getGoogleClientId() || "",
      callbackUrl: getGoogleCallbackUrl(req),
    });
  });

  // ── GET /api/auth/google/url ────────────────────────────────────────────
  app.get("/api/auth/google/url", (req: Request, res: Response) => {
    if (!isGoogleOAuthConfigured()) {
      return res.status(400).json({
        code: "GOOGLE_NOT_CONFIGURED",
        message: "Google Sign-In is not configured yet. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to enable it.",
      });
    }

    const mode = req.query.mode === "register" ? "register" : "login";
    const role = req.query.role === "provider" ? "provider" : "patient";
    const countryCodeRaw = typeof req.query.countryCode === "string" ? req.query.countryCode.toUpperCase() : "HU";
    const countryCode: "HU" | "IR" = countryCodeRaw === "IR" ? "IR" : "HU";
    const referralCode = typeof req.query.referralCode === "string" ? req.query.referralCode.trim() : undefined;
    const consentsAccepted = req.query.consentsAccepted === "true";
    const redirectTo = sanitizeInternalRedirect(
      typeof req.query.redirect === "string" ? req.query.redirect : "/",
    );

    const { state, nonce, oidcNonce, codeChallenge } = createGoogleOAuthState({
      mode,
      role,
      countryCode,
      referralCode,
      consentsAccepted,
      redirectTo,
    });

    const redirectUri = getGoogleCallbackUrl(req);
    const url = buildGoogleAuthorizationUrl({
      redirectUri,
      state,
      codeChallenge,
      oidcNonce,
    });

    res.cookie(GOOGLE_STATE_COOKIE_NAME, nonce, getOAuthStateCookieOptions(req));
    res.json({ url, callbackUrl: redirectUri });
  });

  // ── GET /api/auth/google/callback (+ trailing slash variant) ───────────
  const handleGoogleCallback = async (req: Request, res: Response) => {
    const cookieOpts = getOAuthStateCookieOptions(req);
    res.clearCookie(GOOGLE_STATE_COOKIE_NAME, {
      httpOnly: cookieOpts.httpOnly,
      secure: cookieOpts.secure,
      sameSite: cookieOpts.sameSite,
      path: cookieOpts.path,
    });

    const providerError = typeof req.query.error === "string" ? req.query.error : "";
    if (providerError) {
      const desc =
        typeof req.query.error_description === "string" && req.query.error_description
          ? req.query.error_description
          : providerError === "access_denied"
            ? "Google sign-in was cancelled."
            : `Google sign-in failed (${providerError}).`;
      return res.status(400).type("html").send(
        renderGoogleOAuthPopupHtml({ type: "OAUTH_AUTH_ERROR", error: desc }),
      );
    }

    const code = typeof req.query.code === "string" ? req.query.code : "";
    const incomingState = typeof req.query.state === "string" ? req.query.state : "";
    const cookieNonce = req.cookies?.[GOOGLE_STATE_COOKIE_NAME];

    const stateEntry = consumeGoogleOAuthState(incomingState, cookieNonce);
    if (!stateEntry || !code) {
      return res.status(400).type("html").send(
        renderGoogleOAuthPopupHtml({
          type: "OAUTH_AUTH_ERROR",
          error: "Invalid or expired Google sign-in session. Please try again.",
        }),
      );
    }

    try {
      const redirectUri = getGoogleCallbackUrl(req);
      const profile = await exchangeGoogleCodeForProfile({
        code,
        codeVerifier: stateEntry.codeVerifier,
        redirectUri,
        expectedOidcNonce: stateEntry.oidcNonce,
      });

      const result = await completeGoogleAuthentication(req, res, profile, {
        mode: stateEntry.mode,
        role: stateEntry.role,
        countryCode: stateEntry.countryCode,
        referralCode: stateEntry.referralCode,
        consentsAccepted: stateEntry.consentsAccepted,
        redirectTo: stateEntry.redirectTo,
      });

      if (!result.ok) {
        return res.status(result.status).type("html").send(
          renderGoogleOAuthPopupHtml({
            type: "OAUTH_AUTH_ERROR",
            code: result.code,
            reason: result.reason ?? null,
            error: result.message,
          }),
        );
      }

      if (result.mfaRequired) {
        return res.status(200).type("html").send(
          renderGoogleOAuthPopupHtml({
            type: "OAUTH_AUTH_SUCCESS",
            mfaRequired: true,
            mfaToken: result.mfaToken,
            mfaMethods: result.mfaMethods,
            mfaSetupRequired: result.mfaSetupRequired,
            redirectTo: result.redirectTo,
          }, result.redirectTo),
        );
      }

      return res.status(200).type("html").send(
        renderGoogleOAuthPopupHtml({
          type: "OAUTH_AUTH_SUCCESS",
          redirectTo: result.redirectTo,
          isNewUser: result.isNewUser,
        }, result.redirectTo),
      );
    } catch (err: any) {
      console.error("[google-auth] callback error:", err?.message || err);
      return res.status(400).type("html").send(
        renderGoogleOAuthPopupHtml({
          type: "OAUTH_AUTH_ERROR",
          error: err?.message || "Google authentication failed.",
        }),
      );
    }
  };

  app.get("/api/auth/google/callback", handleGoogleCallback);
  app.get("/api/auth/google/callback/", handleGoogleCallback);

  // ── POST /api/auth/google (Direct Google ID Token sign-in / sign-up) ─────
  const googleTokenSchema = z.object({
    credential: z.string().min(10, "Google credential token is required"),
    mode: z.enum(["login", "register"]).optional().default("login"),
    role: z.enum(["patient", "provider"]).optional().default("patient"),
    countryCode: z.enum(["HU", "IR"]).optional().default("HU"),
    referralCode: z.string().optional(),
    consentsAccepted: z.boolean().optional().default(false),
    redirectTo: z.string().optional().default("/"),
  });

  app.post("/api/auth/google", authLimiter, async (req: Request, res: Response) => {
    try {
      if (!isTrustedSameOriginRequest(req)) {
        return res.status(403).json({ message: "Forbidden cross-origin request" });
      }
      if (!isGoogleIdTokenConfigured()) {
        return res.status(400).json({
          code: "GOOGLE_NOT_CONFIGURED",
          message: "Google Sign-In is not configured yet. Add GOOGLE_CLIENT_ID to enable it.",
        });
      }

      const parsed = googleTokenSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: parsed.error.errors[0]?.message || "Invalid request" });
      }

      const profile = await verifyGoogleIdToken(parsed.data.credential);
      const result = await completeGoogleAuthentication(req, res, profile, {
        mode: parsed.data.mode,
        role: parsed.data.role,
        countryCode: parsed.data.countryCode,
        referralCode: parsed.data.referralCode,
        consentsAccepted: parsed.data.consentsAccepted,
        redirectTo: parsed.data.redirectTo,
      });

      if (!result.ok) {
        return res.status(result.status).json({
          code: result.code,
          reason: result.reason ?? null,
          message: result.message,
        });
      }

      if (result.mfaRequired) {
        return res.json({
          mfa_required: true,
          mfa_setup_required: result.mfaSetupRequired,
          mfa_token: result.mfaToken,
          mfa_methods: result.mfaMethods,
        });
      }

      res.json({
        user: result.user,
        accessToken: result.accessToken,
        isNewUser: result.isNewUser,
        redirectTo: result.redirectTo,
      });
    } catch (err: any) {
      console.error("[google-auth] ID token auth error:", err?.message || err);
      res.status(401).json({ message: err?.message || "Google authentication failed" });
    }
  });
}
