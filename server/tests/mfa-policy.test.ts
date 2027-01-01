import assert from "node:assert/strict";
import { pool } from "../db";
import {
  evaluateLoginMfa,
  isAdminAccountRole,
  resolveLoginMfaDecision,
} from "../services/mfa.service";

async function runTests() {
  // 1. Role normalization
  assert.equal(isAdminAccountRole("admin"), true);
  assert.equal(isAdminAccountRole("global_admin"), true);
  assert.equal(isAdminAccountRole("country_admin"), true);
  assert.equal(isAdminAccountRole(" global_admin "), true);
  assert.equal(isAdminAccountRole("patient"), false);
  assert.equal(isAdminAccountRole("provider"), false);
  assert.equal(isAdminAccountRole(null), false);

  // 2. Policy mode === "off" never prompts admins regardless of enrollment or toggles
  for (const totpEnrolled of [false, true]) {
    for (const allowTotp of [false, true]) {
      for (const allowEmailOtp of [false, true]) {
        assert.deepEqual(
          resolveLoginMfaDecision({
            policy: { mode: "off", allowTotp, allowEmailOtp, emailConfigured: true },
            isAdmin: true,
            totpEnrolled,
          }),
          { action: "none" },
        );
      }
    }
  }

  // 3. Policy mode === "optional" strictly respects allowTotp = false
  assert.deepEqual(
    resolveLoginMfaDecision({
      policy: { mode: "optional", allowTotp: false, allowEmailOtp: false, emailConfigured: true },
      isAdmin: true,
      totpEnrolled: true,
    }),
    { action: "none" },
  );

  assert.deepEqual(
    resolveLoginMfaDecision({
      policy: { mode: "optional", allowTotp: false, allowEmailOtp: true, emailConfigured: true },
      isAdmin: true,
      totpEnrolled: true,
    }),
    { action: "challenge", methods: ["email"] },
  );

  assert.deepEqual(
    resolveLoginMfaDecision({
      policy: { mode: "optional", allowTotp: false, allowEmailOtp: true, emailConfigured: false },
      isAdmin: true,
      totpEnrolled: true,
    }),
    { action: "none" },
  );

  assert.deepEqual(
    resolveLoginMfaDecision({
      policy: { mode: "optional", allowTotp: true, allowEmailOtp: false, emailConfigured: false },
      isAdmin: true,
      totpEnrolled: true,
    }),
    { action: "challenge", methods: ["totp"] },
  );

  assert.deepEqual(
    resolveLoginMfaDecision({
      policy: { mode: "optional", allowTotp: true, allowEmailOtp: true, emailConfigured: true },
      isAdmin: true,
      totpEnrolled: false,
    }),
    { action: "none" },
  );

  // 4. Policy mode === "required" strictly respects allowTotp = false
  assert.deepEqual(
    resolveLoginMfaDecision({
      policy: { mode: "required", allowTotp: false, allowEmailOtp: false, emailConfigured: false },
      isAdmin: true,
      totpEnrolled: true,
    }),
    { action: "none" },
  );

  assert.deepEqual(
    resolveLoginMfaDecision({
      policy: { mode: "required", allowTotp: false, allowEmailOtp: true, emailConfigured: true },
      isAdmin: true,
      totpEnrolled: true,
    }),
    { action: "challenge", methods: ["email"] },
  );

  assert.deepEqual(
    resolveLoginMfaDecision({
      policy: { mode: "required", allowTotp: true, allowEmailOtp: false, emailConfigured: false },
      isAdmin: true,
      totpEnrolled: false,
    }),
    { action: "setup_required", methods: ["totp"] },
  );

  // 5. Non-admin users still honor their personal TOTP setting even when admin policy is off
  assert.deepEqual(
    resolveLoginMfaDecision({
      policy: { mode: "off", allowTotp: false, allowEmailOtp: false, emailConfigured: false },
      isAdmin: false,
      totpEnrolled: true,
    }),
    { action: "challenge", methods: ["totp"] },
  );

  // 6. DB-backed evaluateLoginMfa respects admin_mfa_policy rows
  const originalQuery = pool.query.bind(pool);
  let dbPolicy = { mode: "optional", allow_totp: false, allow_email_otp: false };
  let dbTotpEnrolled = true;

  (pool as any).query = async (sql: string) => {
    if (sql.includes("FROM admin_mfa_policy")) {
      return {
        rows: [
          {
            mode: dbPolicy.mode,
            allow_totp: dbPolicy.allow_totp,
            allow_email_otp: dbPolicy.allow_email_otp,
            updated_by: "admin-1",
            updated_at: new Date().toISOString(),
          },
        ],
      };
    }
    if (sql.includes("FROM mfa_secrets")) {
      return { rows: dbTotpEnrolled ? [{ enabled: true }] : [] };
    }
    return { rows: [] };
  };

  try {
    // Optional mode with allow_totp = false skips TOTP challenge even if enrolled
    assert.deepEqual(await evaluateLoginMfa("admin-1", "global_admin"), { action: "none" });

    // Mode = off skips TOTP challenge even if allow_totp = true and enrolled
    dbPolicy = { mode: "off", allow_totp: true, allow_email_otp: false };
    assert.deepEqual(await evaluateLoginMfa("admin-1", "admin"), { action: "none" });

    // Optional mode with allow_totp = true and enrolled triggers TOTP challenge
    dbPolicy = { mode: "optional", allow_totp: true, allow_email_otp: false };
    assert.deepEqual(await evaluateLoginMfa("admin-1", "country_admin"), {
      action: "challenge",
      methods: ["totp"],
    });
  } finally {
    (pool as any).query = originalQuery;
  }

  console.log("All MFA policy tests passed.");
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
