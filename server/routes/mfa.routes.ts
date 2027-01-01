/**
 * MFA Routes — Google Authenticator (TOTP) + Configurable Admin Policy + Email OTP Backup
 *
 * GET  /api/auth/mfa/status
 * POST /api/auth/mfa/setup
 * POST /api/auth/mfa/verify
 * POST /api/auth/mfa/challenge
 * POST /api/auth/mfa/email/send
 * POST /api/auth/mfa/email/verify
 * POST /api/auth/mfa/enroll/setup
 * POST /api/auth/mfa/enroll/verify
 * POST /api/auth/mfa/disable
 * POST /api/auth/mfa/recovery
 * POST /api/auth/mfa/recovery-codes/regenerate
 * GET  /api/auth/mfa/recovery-codes
 * GET  /api/admin/mfa/policy
 * PATCH /api/admin/mfa/policy
 * GET  /api/admin/mfa/status
 * POST /api/admin/mfa/reset/:userId
 */

import type { Express, Request, Response } from "express";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { pool } from "../db";
import { storage } from "../storage";
import { authenticateToken, invalidateAuthCache, JWT_SECRET, requireGlobalAdmin, type AuthRequest } from "../middleware/auth";
import { otpLimiter } from "../middleware/rateLimiter";
import { issueAuthTokens } from "../lib/auth-tokens";
import { toAsciiDigits } from "@shared/phone";
import {
  getMfaStatus,
  setupMfa,
  verifyAndEnableMfa,
  verifyMfaToken,
  disableMfa,
  useRecoveryCode,
  generateNewRecoveryCodes,
  getAdminMfaPolicy,
  updateAdminMfaPolicy,
  isAdminAccountRole,
  isMfaEnabled,
  sendMfaEmailOtp,
  verifyMfaEmailOtp,
  verifyMfaChallengeToken,
  verifyMfaSetupToken,
  type AdminMfaMode,
} from "../services/mfa.service";

const policySchema = z.object({
  mode: z.enum(["off", "optional", "required"]),
  allowTotp: z.boolean(),
  allowEmailOtp: z.boolean(),
});

function resolveLang(req: Request, fallback?: string | null): string {
  return (
    (typeof req.headers["x-app-language"] === "string" ? req.headers["x-app-language"] : "") ||
    (typeof req.headers["accept-language"] === "string" ? req.headers["accept-language"].split(",")[0] : "") ||
    fallback ||
    "en"
  );
}

async function writeMfaAudit(userId: string, action: "create" | "update" | "delete", event: string, details: Record<string, any>) {
  await pool
    .query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, country_code)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [userId, action, "mfa", userId, JSON.stringify({ event, ...details }), "GL"],
    )
    .catch(() => null);
}

async function issueFullTokens(
  res: Response,
  user: { id: string; email: string; role: string },
  extra: Record<string, any> = {},
): Promise<void> {
  await pool.query(`UPDATE users SET session_revoked_at = NULL WHERE id = $1`, [user.id]);
  const { accessToken } = await issueAuthTokens(res, user, { mfaVerified: true });
  invalidateAuthCache(user.id);
  pool.query(`UPDATE users SET last_login_at = NOW() WHERE id = $1`, [user.id]).catch(() => null);
  res.json({ user, accessToken, mfa_verified: true, ...extra });
}

export function registerMfaRoutes(app: Express): void {
  // ── GET /api/auth/mfa/status ────────────────────────────────────────────────
  app.get("/api/auth/mfa/status", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const isAdmin = isAdminAccountRole(req.user!.role);
      const [status, user, policy] = await Promise.all([
        getMfaStatus(req.user!.id),
        storage.getUser(req.user!.id),
        isAdmin ? getAdminMfaPolicy() : Promise.resolve(null),
      ]);
      const requiresPasswordToDisable = Boolean(
        user?.password && (user as any).authProvider !== "google",
      );
      res.json({
        ...status,
        requiresPasswordToDisable,
        policy: policy
          ? {
              mode: policy.mode,
              allowTotp: policy.allowTotp,
              allowEmailOtp: policy.allowEmailOtp,
              emailConfigured: policy.emailConfigured,
            }
          : null,
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // ── POST /api/auth/mfa/setup ────────────────────────────────────────────────
  app.post("/api/auth/mfa/setup", authenticateToken, otpLimiter, async (req: AuthRequest, res: Response) => {
    try {
      const result = await setupMfa(req.user!.id, req.user!.email);
      res.json({ secret: result.secret, qrCodeDataUrl: result.qrCodeDataUrl, otpauthUrl: result.otpauthUrl });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // ── POST /api/auth/mfa/verify ───────────────────────────────────────────────
  app.post("/api/auth/mfa/verify", authenticateToken, otpLimiter, async (req: AuthRequest, res: Response) => {
    try {
      const cleanCode = toAsciiDigits(String(req.body?.code ?? "")).trim();
      if (!/^\d{6}$/.test(cleanCode)) {
        return res.status(400).json({ error: "Enter the 6-digit code from your authenticator app." });
      }
      const result = await verifyAndEnableMfa(req.user!.id, cleanCode);
      if (!result.success) {
        return res.status(401).json({ error: "Invalid code — check your authenticator app" });
      }
      await writeMfaAudit(req.user!.id, "create", "mfa_enabled", { ip: req.ip });
      res.json({
        success: true,
        recoveryCodes: result.recoveryCodes,
        message: "Google Authenticator MFA enabled. Save these recovery codes securely.",
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // ── POST /api/auth/mfa/enroll/setup (forced login enrollment) ───────────────
  app.post("/api/auth/mfa/enroll/setup", otpLimiter, async (req: Request, res: Response) => {
    try {
      const { mfa_token } = req.body as { mfa_token?: string };
      if (!mfa_token) return res.status(400).json({ error: "mfa_token is required" });
      const payload = verifyMfaSetupToken(mfa_token);
      if (!payload) return res.status(401).json({ error: "Invalid or expired setup session. Please log in again." });

      const user = await storage.getUser(payload.userId);
      if (!user) return res.status(401).json({ error: "User not found" });
      const alreadyEnabled = await isMfaEnabled(user.id);
      if (alreadyEnabled) {
        return res.status(409).json({ error: "MFA is already enabled. Please sign in again." });
      }

      const result = await setupMfa(user.id, user.email);
      res.json({ secret: result.secret, qrCodeDataUrl: result.qrCodeDataUrl, otpauthUrl: result.otpauthUrl });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // ── POST /api/auth/mfa/enroll/verify (finish forced login enrollment) ───────
  app.post("/api/auth/mfa/enroll/verify", otpLimiter, async (req: Request, res: Response) => {
    try {
      const { mfa_token, code } = req.body as { mfa_token?: string; code?: string };
      if (!mfa_token || !code) return res.status(400).json({ error: "mfa_token and code are required" });

      const payload = verifyMfaSetupToken(mfa_token);
      if (!payload) return res.status(401).json({ error: "Invalid or expired setup session. Please log in again." });

      const cleanCode = toAsciiDigits(String(code)).trim();
      if (!/^\d{6}$/.test(cleanCode)) {
        return res.status(400).json({ error: "Enter the 6-digit code from your authenticator app." });
      }

      const user = await storage.getUser(payload.userId);
      if (!user) return res.status(401).json({ error: "User not found" });

      const alreadyEnabled = await isMfaEnabled(user.id);
      if (alreadyEnabled) {
        return res.status(409).json({ error: "MFA is already enabled. Please sign in again." });
      }

      const result = await verifyAndEnableMfa(user.id, cleanCode);
      if (!result.success) {
        return res.status(401).json({ error: "Invalid code — check your authenticator app" });
      }

      await writeMfaAudit(user.id, "create", "mfa_enrolled_at_login", { ip: req.ip });
      const { password: _, ...userWithoutPassword } = user;
      await issueFullTokens(res, userWithoutPassword as { id: string; email: string; role: string }, {
        recoveryCodes: result.recoveryCodes,
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // ── POST /api/auth/mfa/challenge (TOTP login check) ─────────────────────────
  app.post("/api/auth/mfa/challenge", otpLimiter, async (req: Request, res: Response) => {
    try {
      const { mfa_token, code } = req.body as { mfa_token?: string; code?: string };
      if (!mfa_token || !code) return res.status(400).json({ error: "mfa_token and code are required" });

      const payload = verifyMfaChallengeToken(mfa_token);
      if (!payload) return res.status(401).json({ error: "Invalid or expired MFA session. Please log in again." });

      const user = await storage.getUser(payload.userId);
      if (!user) return res.status(401).json({ error: "User not found" });

      const cleanCode = toAsciiDigits(String(code)).trim();
      const valid = await verifyMfaToken(user.id, cleanCode);
      if (!valid) {
        await writeMfaAudit(user.id, "update", "mfa_challenge_failed", { ip: req.ip, method: "totp" });
        return res.status(401).json({ error: "Invalid authenticator code" });
      }

      await writeMfaAudit(user.id, "create", "mfa_challenge_passed", { ip: req.ip, method: "totp" });
      const { password: _, ...userWithoutPassword } = user;
      await issueFullTokens(res, userWithoutPassword as { id: string; email: string; role: string });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // ── POST /api/auth/mfa/email/send (Email OTP backup) ────────────────────────
  app.post("/api/auth/mfa/email/send", otpLimiter, async (req: Request, res: Response) => {
    try {
      const { mfa_token } = req.body as { mfa_token?: string };
      if (!mfa_token) return res.status(400).json({ error: "mfa_token is required" });

      const payload = verifyMfaChallengeToken(mfa_token);
      if (!payload) return res.status(401).json({ error: "Invalid or expired MFA session. Please log in again." });

      const policy = await getAdminMfaPolicy();
      if (!policy.allowEmailOtp) {
        return res.status(403).json({ error: "Email OTP backup is disabled by the admin MFA policy." });
      }

      const user = await storage.getUser(payload.userId);
      if (!user) return res.status(401).json({ error: "User not found" });

      if (!isAdminAccountRole(user.role)) {
        return res.status(403).json({ error: "Email OTP backup is only available for admin accounts." });
      }

      const result = await sendMfaEmailOtp({
        userId: user.id,
        email: user.email,
        lang: resolveLang(req, (user as any).languagePreference),
      });
      return res.status(result.status).json(result);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // ── POST /api/auth/mfa/email/verify (Email OTP backup) ──────────────────────
  app.post("/api/auth/mfa/email/verify", otpLimiter, async (req: Request, res: Response) => {
    try {
      const { mfa_token, code } = req.body as { mfa_token?: string; code?: string };
      if (!mfa_token || !code) return res.status(400).json({ error: "mfa_token and code are required" });

      const payload = verifyMfaChallengeToken(mfa_token);
      if (!payload) return res.status(401).json({ error: "Invalid or expired MFA session. Please log in again." });

      const policy = await getAdminMfaPolicy();
      if (!policy.allowEmailOtp) {
        return res.status(403).json({ error: "Email OTP backup is disabled by the admin MFA policy." });
      }

      const user = await storage.getUser(payload.userId);
      if (!user) return res.status(401).json({ error: "User not found" });

      if (!isAdminAccountRole(user.role)) {
        return res.status(403).json({ error: "Email OTP backup is only available for admin accounts." });
      }

      const result = await verifyMfaEmailOtp({ userId: user.id, code });
      if (!result.ok) {
        await writeMfaAudit(user.id, "update", "mfa_challenge_failed", { ip: req.ip, method: "email" });
        return res.status(result.status).json({ error: result.message });
      }

      await writeMfaAudit(user.id, "create", "mfa_challenge_passed", { ip: req.ip, method: "email" });
      const { password: _, ...userWithoutPassword } = user;
      await issueFullTokens(res, userWithoutPassword as { id: string; email: string; role: string });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // ── POST /api/auth/mfa/recovery ─────────────────────────────────────────────
  app.post("/api/auth/mfa/recovery", otpLimiter, async (req: Request, res: Response) => {
    try {
      const { mfa_token, recovery_code } = req.body as { mfa_token?: string; recovery_code?: string };
      if (!mfa_token || !recovery_code) {
        return res.status(400).json({ error: "mfa_token and recovery_code are required" });
      }

      const payload = verifyMfaChallengeToken(mfa_token);
      if (!payload) return res.status(401).json({ error: "Invalid or expired MFA session" });

      const user = await storage.getUser(payload.userId);
      if (!user) return res.status(401).json({ error: "User not found" });

      const valid = await useRecoveryCode(user.id, recovery_code);
      if (!valid) {
        await writeMfaAudit(user.id, "update", "mfa_recovery_failed", { ip: req.ip });
        return res.status(401).json({ error: "Invalid or already-used recovery code" });
      }

      await writeMfaAudit(user.id, "create", "mfa_recovery_used", { ip: req.ip });
      const { password: _, ...userWithoutPassword } = user;
      await issueFullTokens(res, userWithoutPassword as { id: string; email: string; role: string });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // ── POST /api/auth/mfa/disable ──────────────────────────────────────────────
  app.post("/api/auth/mfa/disable", authenticateToken, otpLimiter, async (req: AuthRequest, res: Response) => {
    try {
      const { code, password } = req.body as { code?: string; password?: string };
      if (!code) {
        return res.status(400).json({ error: "Authenticator code is required" });
      }

      const user = await storage.getUser(req.user!.id);
      if (!user) return res.status(401).json({ error: "User not found" });

      const isAdmin = isAdminAccountRole(user.role);
      if (isAdmin) {
        const policy = await getAdminMfaPolicy();
        if (policy.mode === "required") {
          return res.status(403).json({
            error: "Admin MFA is required by policy. Switch the policy to Optional before disabling your authenticator.",
          });
        }
      }

      const isGoogleOnly = (user as any).authProvider === "google";
      if (!isGoogleOnly) {
        if (!password) {
          return res.status(400).json({ error: "Authenticator code and current password are required" });
        }
        if (!user.password) {
          return res.status(400).json({ error: "Password verification is required to disable MFA." });
        }
        const validPassword = await bcrypt.compare(password, user.password);
        if (!validPassword) return res.status(401).json({ error: "Incorrect password" });
      }

      const validCode = await verifyMfaToken(req.user!.id, toAsciiDigits(String(code)).trim());
      if (!validCode) return res.status(401).json({ error: "Invalid authenticator code" });

      await disableMfa(req.user!.id);
      await writeMfaAudit(req.user!.id, "delete", "mfa_disabled", {
        ip: req.ip,
        method: isGoogleOnly ? "totp_google_oauth" : "password_and_totp",
      });
      res.json({ success: true, message: "MFA has been disabled" });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // ── POST /api/auth/mfa/recovery-codes/regenerate ────────────────────────────
  app.post("/api/auth/mfa/recovery-codes/regenerate", authenticateToken, otpLimiter, async (req: AuthRequest, res: Response) => {
    try {
      const cleanCode = toAsciiDigits(String(req.body?.code ?? "")).trim();
      if (!/^\d{6}$/.test(cleanCode)) {
        return res.status(400).json({ error: "Enter your 6-digit authenticator code." });
      }
      const valid = await verifyMfaToken(req.user!.id, cleanCode);
      if (!valid) return res.status(401).json({ error: "Invalid authenticator code" });

      const newCodes = await generateNewRecoveryCodes(req.user!.id);
      await writeMfaAudit(req.user!.id, "update", "mfa_recovery_regenerated", { ip: req.ip });
      res.json({
        success: true,
        recoveryCodes: newCodes,
        message: "Recovery codes regenerated. Save them securely — they will not be shown again.",
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // ── GET /api/auth/mfa/recovery-codes ───────────────────────────────────────
  app.get("/api/auth/mfa/recovery-codes", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const status = await getMfaStatus(req.user!.id);
      res.json({ recoveryCodesRemaining: status.recoveryCodesRemaining });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // ── GET /api/admin/mfa/policy ───────────────────────────────────────────────
  app.get("/api/admin/mfa/policy", authenticateToken, requireGlobalAdmin, async (_req: AuthRequest, res: Response) => {
    try {
      const policy = await getAdminMfaPolicy();
      res.json(policy);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // ── PATCH /api/admin/mfa/policy ─────────────────────────────────────────────
  app.patch("/api/admin/mfa/policy", authenticateToken, requireGlobalAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const parsed = policySchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.errors[0]?.message || "Invalid MFA policy payload" });
      }
      const { mode, allowTotp, allowEmailOtp } = parsed.data as {
        mode: AdminMfaMode;
        allowTotp: boolean;
        allowEmailOtp: boolean;
      };

      let effectiveMode: AdminMfaMode = mode;
      if (effectiveMode === "required" && !allowTotp && !allowEmailOtp) {
        return res.status(400).json({
          error: "Enable at least one MFA method (Google Authenticator or Email OTP) when policy is Required.",
        });
      }
      if (effectiveMode === "optional" && !allowTotp && !allowEmailOtp) {
        effectiveMode = "off";
      }

      // Prevent self-lockout when switching policy to Required
      if (effectiveMode === "required") {
        const currentPolicy = await getAdminMfaPolicy();
        if (allowTotp && !allowEmailOtp) {
          const ownMfaEnabled = await isMfaEnabled(req.user!.id);
          if (!ownMfaEnabled) {
            return res.status(400).json({
              error: "Set up Google Authenticator on your own account first before requiring MFA for all admins.",
            });
          }
        }
        if (!allowTotp && allowEmailOtp && !currentPolicy.emailConfigured) {
          return res.status(400).json({
            error: "RESEND_API_KEY is not configured, so Email OTP cannot be the only required MFA method.",
          });
        }
      }

      const updated = await updateAdminMfaPolicy({
        mode: effectiveMode,
        allowTotp,
        allowEmailOtp,
        updatedBy: req.user!.id,
      });

      await writeMfaAudit(req.user!.id, "update", "admin_mfa_policy_updated", {
        mode: effectiveMode,
        allowTotp,
        allowEmailOtp,
      });
      res.json(updated);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // ── GET /api/admin/mfa/status ───────────────────────────────────────────────
  app.get("/api/admin/mfa/status", authenticateToken, requireGlobalAdmin, async (_req: AuthRequest, res: Response) => {
    try {
      const { rows } = await pool.query(`
        SELECT
          u.id, u.email, u.first_name, u.last_name, u.role,
          ms.enabled AS mfa_enabled,
          ms.created_at AS mfa_created_at,
          (SELECT COUNT(*) FROM mfa_recovery_codes rc WHERE rc.user_id = u.id AND rc.used = false)::int AS recovery_codes_remaining
        FROM users u
        LEFT JOIN mfa_secrets ms ON ms.user_id = u.id
        WHERE u.role::text IN ('admin','global_admin','country_admin')
        ORDER BY u.role, u.email
      `);
      const total = rows.length;
      const enabled = rows.filter((r) => r.mfa_enabled).length;
      res.json({
        summary: {
          total,
          enabled,
          disabled: total - enabled,
          complianceRate: total > 0 ? Math.round((enabled / total) * 100) : 0,
        },
        admins: rows,
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // ── POST /api/admin/mfa/reset/:userId ───────────────────────────────────────
  app.post("/api/admin/mfa/reset/:userId", authenticateToken, requireGlobalAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const targetUserId = String(req.params.userId || "").trim();
      if (!targetUserId) return res.status(400).json({ error: "Target user ID is required" });
      if (targetUserId === req.user!.id) {
        return res.status(400).json({ error: "Use Disable MFA on your own account instead of Reset." });
      }

      const target = await storage.getUser(targetUserId);
      if (!target) return res.status(404).json({ error: "Admin user not found" });
      if (!isAdminAccountRole(target.role)) {
        return res.status(400).json({ error: "Target user is not an admin account." });
      }

      await disableMfa(targetUserId);
      await pool.query(`UPDATE users SET session_revoked_at = NOW() WHERE id = $1`, [targetUserId]);
      invalidateAuthCache(targetUserId);

      await writeMfaAudit(req.user!.id, "delete", "admin_mfa_reset", {
        targetUserId,
        targetEmail: target.email,
      });

      res.json({ success: true, message: `MFA has been reset for ${target.email}.` });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });
}

// ── Middleware: require MFA verified when policy requires it ──────────────────
export async function requireMfaVerified(req: AuthRequest, res: Response, next: () => void): Promise<void> {
  const token =
    req.headers.authorization?.replace("Bearer ", "") ??
    (req as Request & { cookies?: Record<string, string> }).cookies?.accessToken;
  if (!token) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as { id?: string; mfa_verified?: boolean; role?: string };
    if (isAdminAccountRole(decoded.role) && decoded.mfa_verified !== true) {
      const policy = await getAdminMfaPolicy();
      if (policy.mode === "required") {
        res.status(403).json({
          error: "MFA verification is required for admin access.",
          code: "MFA_VERIFICATION_REQUIRED",
        });
        return;
      }
    }
    next();
  } catch {
    res.status(401).json({ error: "Invalid token" });
  }
}
