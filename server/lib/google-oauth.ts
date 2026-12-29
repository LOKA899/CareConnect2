import crypto from "node:crypto";
import type { Request } from "express";

const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_PENDING_STATES = 1000;

export const GOOGLE_STATE_COOKIE_NAME = "google_oauth_state_nonce";

export interface PendingGoogleOAuthState {
  nonceHash: string;
  codeVerifier: string;
  oidcNonce: string;
  mode: "login" | "register";
  role: "patient" | "provider";
  countryCode: "HU" | "IR";
  referralCode?: string;
  consentsAccepted: boolean;
  redirectTo: string;
  expiresAt: number;
}

export interface GoogleUserProfile {
  sub: string;
  email: string;
  emailVerified: boolean;
  firstName: string;
  lastName: string;
  picture?: string;
}

interface JwksCacheEntry {
  keys: Record<string, any>[];
  expiresAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __googleOAuthPendingStates?: Map<string, PendingGoogleOAuthState>;
  __googleJwksCache?: JwksCacheEntry;
};

const pendingStates = (globalStore.__googleOAuthPendingStates ??= new Map());

export function getGoogleClientId(): string {
  return (process.env["GOOGLE_CLIENT_ID"] || "").trim();
}

export function getGoogleClientSecret(): string {
  return (process.env["GOOGLE_CLIENT_SECRET"] || "").trim();
}

export function isGoogleIdTokenConfigured(): boolean {
  return Boolean(getGoogleClientId());
}

export function isGoogleOAuthConfigured(): boolean {
  return Boolean(getGoogleClientId() && getGoogleClientSecret());
}

export function getAppUrl(req?: Request): string {
  const configured = (process.env["APP_URL"] || "").trim();
  if (configured) {
    return configured.replace(/\/+$/, "");
  }
  if (req) {
    const xfProto = req.headers["x-forwarded-proto"];
    const proto = (Array.isArray(xfProto) ? xfProto[0] : xfProto)?.split(",")[0]?.trim() || req.protocol || "http";
    const xfHost = req.headers["x-forwarded-host"];
    const host = (Array.isArray(xfHost) ? xfHost[0] : xfHost)?.split(",")[0]?.trim() || req.get("host");
    if (host) {
      return `${proto}://${host}`.replace(/\/+$/, "");
    }
  }
  return "http://localhost:3000";
}

export function getGoogleCallbackUrl(req?: Request): string {
  return `${getAppUrl(req)}/api/auth/google/callback`;
}

export function isHttpsRuntime(req?: Request): boolean {
  if (process.env["NODE_ENV"] === "production") return true;
  if ((process.env["APP_URL"] || "").trim().startsWith("https://")) return true;
  if (req) {
    const xfProto = req.headers["x-forwarded-proto"];
    const proto = (Array.isArray(xfProto) ? xfProto[0] : xfProto)?.split(",")[0]?.trim();
    if (proto === "https" || req.secure) return true;
  }
  return false;
}

export function getOAuthStateCookieOptions(req?: Request) {
  const secure = isHttpsRuntime(req);
  return {
    httpOnly: true,
    secure,
    sameSite: (secure ? "none" : "lax") as "none" | "lax",
    path: "/api/auth/google",
    maxAge: 10 * 60 * 1000,
  };
}

export function sanitizeInternalRedirect(raw?: string | null): string {
  if (!raw || typeof raw !== "string") return "/";
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.startsWith("/\\")) {
    return "/";
  }
  if (/^\/provider-dashboard(?:[/?#]|$)/.test(trimmed)) {
    return trimmed.replace(/^\/provider-dashboard/, "/provider/dashboard");
  }
  return trimmed;
}

export function isTrustedSameOriginRequest(req: Request): boolean {
  const originHeader = req.headers.origin;
  if (!originHeader) return true;
  try {
    const origin = new URL(originHeader).origin;
    const expectedFromAppUrl = process.env["APP_URL"]
      ? new URL(getAppUrl(req)).origin
      : null;
    if (expectedFromAppUrl && origin === expectedFromAppUrl) return true;
    const xfHost = req.headers["x-forwarded-host"];
    const host = (Array.isArray(xfHost) ? xfHost[0] : xfHost)?.split(",")[0]?.trim() || req.get("host");
    if (host) {
      if (origin === `https://${host}` || origin === `http://${host}`) return true;
    }
    return false;
  } catch {
    return false;
  }
}

function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

export function createGoogleOAuthState(options: {
  mode: "login" | "register";
  role: "patient" | "provider";
  countryCode: "HU" | "IR";
  referralCode?: string;
  consentsAccepted: boolean;
  redirectTo: string;
}): { state: string; nonce: string; oidcNonce: string; codeChallenge: string } {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingStates.keys().next().value;
    if (!oldestKey) break;
    pendingStates.delete(oldestKey);
  }

  const state = crypto.randomBytes(32).toString("hex");
  const nonce = crypto.randomBytes(32).toString("hex");
  const oidcNonce = crypto.randomBytes(24).toString("hex");
  const codeVerifier = crypto.randomBytes(32).toString("base64url");
  const codeChallenge = crypto.createHash("sha256").update(codeVerifier).digest("base64url");

  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    codeVerifier,
    oidcNonce,
    mode: options.mode,
    role: options.role,
    countryCode: options.countryCode,
    referralCode: options.referralCode,
    consentsAccepted: options.consentsAccepted,
    redirectTo: sanitizeInternalRedirect(options.redirectTo),
    expiresAt: now + STATE_TTL_MS,
  });

  return { state, nonce, oidcNonce, codeChallenge };
}

export function consumeGoogleOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined,
): PendingGoogleOAuthState | null {
  if (!incomingState || !cookieNonce) return null;
  const entry = pendingStates.get(incomingState);
  if (!entry) return null;
  pendingStates.delete(incomingState); // Single-use
  if (entry.expiresAt <= Date.now()) return null;

  const expectedBuf = Buffer.from(entry.nonceHash, "utf8");
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), "utf8");
  if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
    return null;
  }
  return entry;
}

export function buildGoogleAuthorizationUrl(params: {
  redirectUri: string;
  state: string;
  codeChallenge: string;
  oidcNonce: string;
}): string {
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", getGoogleClientId());
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "openid email profile");
  url.searchParams.set("state", params.state);
  url.searchParams.set("code_challenge", params.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("nonce", params.oidcNonce);
  url.searchParams.set("prompt", "select_account");
  return url.toString();
}

async function fetchGoogleJwks(forceRefresh = false): Promise<Record<string, any>[]> {
  const cached = globalStore.__googleJwksCache;
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.keys;
  }
  const resp = await fetch("https://www.googleapis.com/oauth2/v3/certs", {
    signal: AbortSignal.timeout(10_000),
  });
  if (!resp.ok) {
    throw new Error(`Failed to fetch Google public keys (${resp.status})`);
  }
  const body = (await resp.json()) as { keys?: Record<string, any>[] };
  const keys = Array.isArray(body?.keys) ? body.keys : [];
  const cacheControl = resp.headers.get("cache-control") || "";
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const ttlMs = maxAgeMatch ? Math.min(Number(maxAgeMatch[1]) * 1000, 6 * 60 * 60 * 1000) : 3600 * 1000;
  globalStore.__googleJwksCache = {
    keys,
    expiresAt: Date.now() + ttlMs,
  };
  return keys;
}

function splitNameFallback(fullName?: string, email?: string): { firstName: string; lastName: string } {
  const trimmed = (fullName || "").trim();
  if (trimmed) {
    const parts = trimmed.split(/\s+/);
    const firstName = parts[0] || "User";
    const lastName = parts.slice(1).join(" ") || firstName;
    return {
      firstName: firstName.length >= 2 ? firstName : `${firstName}_`,
      lastName: lastName.length >= 2 ? lastName : `${lastName}_`,
    };
  }
  const localPart = (email || "user").split("@")[0] || "User";
  const safe = localPart.length >= 2 ? localPart : `${localPart}_`;
  return { firstName: safe, lastName: "Member" };
}

export async function verifyGoogleIdToken(
  idToken: string,
  options?: { expectedNonce?: string },
): Promise<GoogleUserProfile> {
  const clientId = getGoogleClientId();
  if (!clientId) {
    throw new Error("GOOGLE_CLIENT_ID is not configured");
  }

  const parts = idToken.split(".");
  if (parts.length !== 3) {
    throw new Error("Invalid Google ID token format");
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  let header: { alg?: string; kid?: string };
  let payload: Record<string, any>;
  try {
    header = JSON.parse(Buffer.from(headerB64, "base64url").toString("utf8"));
    payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
  } catch {
    throw new Error("Malformed Google ID token");
  }

  if (header.alg !== "RS256" || !header.kid) {
    throw new Error("Unsupported Google ID token algorithm");
  }

  let keys = await fetchGoogleJwks(false);
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    keys = await fetchGoogleJwks(true);
    jwk = keys.find((k) => k.kid === header.kid);
  }
  if (!jwk) {
    throw new Error("Google signing key not found");
  }

  const publicKey = crypto.createPublicKey({ key: jwk, format: "jwk" });
  const verified = crypto.verify(
    "RSA-SHA256",
    Buffer.from(`${headerB64}.${payloadB64}`, "utf8"),
    publicKey,
    Buffer.from(signatureB64, "base64url"),
  );
  if (!verified) {
    throw new Error("Invalid Google ID token signature");
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== "number" || payload.exp < nowSec - 30) {
    throw new Error("Google ID token has expired");
  }
  if (payload.iss !== "https://accounts.google.com" && payload.iss !== "accounts.google.com") {
    throw new Error("Invalid Google token issuer");
  }
  if (payload.aud !== clientId) {
    throw new Error("Google token audience mismatch");
  }
  if (options?.expectedNonce && payload.nonce !== options.expectedNonce) {
    throw new Error("Google token nonce mismatch");
  }

  const email = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
  const emailVerified = payload.email_verified === true || payload.email_verified === "true";
  if (!email || !emailVerified) {
    throw new Error("Google account email must be verified");
  }
  if (typeof payload.sub !== "string" || !payload.sub) {
    throw new Error("Google account identifier missing");
  }

  const fallback = splitNameFallback(payload.name, email);
  const given = typeof payload.given_name === "string" ? payload.given_name.trim() : "";
  const family = typeof payload.family_name === "string" ? payload.family_name.trim() : "";

  return {
    sub: payload.sub,
    email,
    emailVerified: true,
    firstName: given.length >= 2 ? given : fallback.firstName,
    lastName: family.length >= 2 ? family : fallback.lastName,
    picture: typeof payload.picture === "string" ? payload.picture : undefined,
  };
}

export async function exchangeGoogleCodeForProfile(params: {
  code: string;
  codeVerifier: string;
  redirectUri: string;
  expectedOidcNonce: string;
}): Promise<GoogleUserProfile> {
  const clientId = getGoogleClientId();
  const clientSecret = getGoogleClientSecret();
  if (!clientId || !clientSecret) {
    throw new Error("Google OAuth credentials are not configured");
  }

  const body = new URLSearchParams({
    code: params.code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: params.redirectUri,
    grant_type: "authorization_code",
    code_verifier: params.codeVerifier,
  });

  const tokenResp = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    signal: AbortSignal.timeout(10_000),
  });

  const tokenText = await tokenResp.text();
  let tokenJson: Record<string, any> = {};
  try {
    tokenJson = JSON.parse(tokenText);
  } catch {
    throw new Error("Unexpected response from Google token endpoint");
  }

  if (!tokenResp.ok) {
    throw new Error(tokenJson.error_description || tokenJson.error || "Failed to exchange Google authorization code");
  }

  if (typeof tokenJson.id_token === "string" && tokenJson.id_token) {
    return verifyGoogleIdToken(tokenJson.id_token, { expectedNonce: params.expectedOidcNonce });
  }

  if (typeof tokenJson.access_token === "string" && tokenJson.access_token) {
    const userResp = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: `Bearer ${tokenJson.access_token}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!userResp.ok) {
      throw new Error("Failed to fetch Google user profile");
    }
    const u = (await userResp.json()) as Record<string, any>;
    const email = typeof u.email === "string" ? u.email.trim().toLowerCase() : "";
    if (!email || u.email_verified !== true || typeof u.sub !== "string" || !u.sub) {
      throw new Error("Google account email must be verified");
    }
    const fallback = splitNameFallback(u.name, email);
    return {
      sub: u.sub,
      email,
      emailVerified: true,
      firstName: typeof u.given_name === "string" && u.given_name.trim().length >= 2 ? u.given_name.trim() : fallback.firstName,
      lastName: typeof u.family_name === "string" && u.family_name.trim().length >= 2 ? u.family_name.trim() : fallback.lastName,
      picture: typeof u.picture === "string" ? u.picture : undefined,
    };
  }

  throw new Error("Google token response did not include identity information");
}

export type GooglePopupResultPayload =
  | {
      type: "OAUTH_AUTH_SUCCESS";
      mfaRequired?: boolean;
      mfaToken?: string;
      mfaMethods?: Array<"totp" | "email">;
      mfaSetupRequired?: boolean;
      redirectTo: string;
      isNewUser?: boolean;
    }
  | {
      type: "OAUTH_AUTH_ERROR";
      error: string;
      code?: string;
      reason?: string | null;
    };

export function renderGoogleOAuthPopupHtml(
  payload: GooglePopupResultPayload,
  fallbackRedirect = "/",
  lang: string = "en",
): string {
  const safeJson = JSON.stringify(payload).replace(/</g, "\\u003c");
  const safeRedirect = JSON.stringify(sanitizeInternalRedirect(fallbackRedirect)).replace(/</g, "\\u003c");
  const l = String(lang || "en").toLowerCase().slice(0, 2);
  const isRtl = l === "fa";
  const isSuccess = payload.type === "OAUTH_AUTH_SUCCESS";
  const message =
    l === "fa"
      ? isSuccess
        ? "ورود با گوگل با موفقیت انجام شد. این پنجره به‌طور خودکار بسته می‌شود."
        : "ورود با گوگل انجام نشد. می‌توانید این پنجره را ببندید."
      : l === "hu"
      ? isSuccess
        ? "A Google-bejelentkezés sikeres. Ez az ablak automatikusan bezáródik."
        : "A Google-bejelentkezés nem sikerült. Bezárhatja ezt az ablakot."
      : isSuccess
      ? "Google sign-in complete. This window will close automatically."
      : "Google sign-in could not be completed. You may close this window.";
  const title = l === "fa" ? "ورود با گوگل" : l === "hu" ? "Google-bejelentkezés" : "Google Sign-In";

  return `<!doctype html>
<html lang="${l === "fa" || l === "hu" ? l : "en"}" dir="${isRtl ? "rtl" : "ltr"}">
  <head>
    <meta charset="utf-8" />
    <title>${title}</title>
  </head>
  <body style="font-family: ${isRtl ? "Tahoma, Vazirmatn, Arial, sans-serif" : "system-ui, -apple-system, sans-serif"}; direction:${isRtl ? "rtl" : "ltr"}; text-align:center; display:flex; align-items:center; justify-content:center; min-height:100vh; margin:0; padding:24px; background:#09090b; color:#e4e4e7;">
    <p>${message}</p>
    <script>
      (function () {
        var payload = ${safeJson};
        var redirectTarget = ${safeRedirect};
        if (window.opener && !window.opener.closed) {
          try {
            window.opener.postMessage(payload, window.location.origin);
          } catch (e) {}
          window.close();
        } else {
          window.location.replace(redirectTarget);
        }
      })();
    </script>
  </body>
</html>`;
}
