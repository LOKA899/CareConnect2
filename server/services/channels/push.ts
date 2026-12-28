/**
 * Web Push channel adapter (VAPID).
 *
 * Required env vars:
 *   VAPID_PUBLIC_KEY   — base64url-encoded public key
 *   VAPID_PRIVATE_KEY  — base64url-encoded private key
 *   VAPID_SUBJECT      — e.g. "mailto:admin@goldenlife.health"
 *
 * Generate keys once with:
 *   npx web-push generate-vapid-keys
 */
import webpush from "web-push";
import { loadSiteBranding, toPublicSiteBranding } from "../../utils/site-branding";
import type { PushSubscription } from "@shared/schema";

function cleanVapidKey(raw: string | undefined): string {
  return String(raw || "")
    .trim()
    .replace(/^["']|["']$/g, "")
    .replace(/\s+/g, "")
    .replace(/=+$/g, "");
}

function cleanVapidSubject(raw: string | undefined): string {
  const cleaned = String(raw || "").trim().replace(/^["']|["']$/g, "");
  if (!cleaned) return "mailto:admin@goldenlife.health";
  if (cleaned.startsWith("mailto:") || cleaned.startsWith("https://")) return cleaned;
  if (cleaned.includes("@")) return `mailto:${cleaned}`;
  return "mailto:admin@goldenlife.health";
}

function isValidVapidPublicKey(key: string): boolean {
  if (!key) return false;
  try {
    const buf = Buffer.from(key, "base64url");
    return buf.length === 65 && buf[0] === 0x04;
  } catch {
    return false;
  }
}

function isValidVapidPrivateKey(key: string): boolean {
  if (!key) return false;
  try {
    const buf = Buffer.from(key, "base64url");
    return buf.length === 32;
  } catch {
    return false;
  }
}

export const VAPID_PUBLIC_KEY = cleanVapidKey(process.env.VAPID_PUBLIC_KEY);
const VAPID_PRIVATE_KEY = cleanVapidKey(process.env.VAPID_PRIVATE_KEY);
const VAPID_SUBJECT = cleanVapidSubject(process.env.VAPID_SUBJECT);

export interface PushPayload {
  title: string;
  body: string;
  url?: string;
  icon?: string;
  tag?: string;
}

export interface PushResult {
  status: "sent" | "skipped" | "failed";
  error?: string;
  expired?: boolean;
}

let vapidInitialized = false;
let vapidInvalid = false;

function ensureVapidInit(): boolean {
  if (vapidInitialized) return true;
  if (vapidInvalid) return false;
  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) return false;
  if (!isValidVapidPublicKey(VAPID_PUBLIC_KEY) || !isValidVapidPrivateKey(VAPID_PRIVATE_KEY)) {
    vapidInvalid = true;
    console.error(
      "[push] Invalid VAPID_PUBLIC_KEY or VAPID_PRIVATE_KEY format (expected 65-byte uncompressed P-256 public key and 32-byte private key in base64url). Regenerate with: npx web-push generate-vapid-keys",
    );
    return false;
  }
  try {
    webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
    vapidInitialized = true;
    return true;
  } catch (err: any) {
    vapidInvalid = true;
    console.error("[push] Failed to initialize VAPID details:", err?.message || err);
    return false;
  }
}

export function isPushConfigured() {
  return ensureVapidInit();
}

// Attempt to initialize on module load if keys are present.
ensureVapidInit();

export async function sendPush(sub: PushSubscription, payload: PushPayload): Promise<PushResult> {
  if (!isPushConfigured()) {
    return { status: "skipped", error: "VAPID keys not configured" };
  }

  ensureVapidInit();

  const subscription = {
    endpoint: sub.endpoint,
    keys: {
      p256dh: sub.p256dh,
      auth: sub.authKey,
    },
  };

  let dynamicIcon = "/api/branding/icon/192.png";
  try {
    const branding = await loadSiteBranding();
    dynamicIcon = toPublicSiteBranding(branding).icon192Url;
  } catch {
    // keep default dynamic icon endpoint
  }

  const body = JSON.stringify({
    title: payload.title,
    body: payload.body,
    url: payload.url ?? "/",
    icon: payload.icon ?? dynamicIcon,
    badge: dynamicIcon,
    tag: payload.tag ?? "goldenlife",
  });

  try {
    await webpush.sendNotification(subscription, body, {
      TTL: 3600,
      urgency: "normal",
    });
    return { status: "sent" };
  } catch (err: any) {
    // 404 / 410 = subscription expired / unregistered → caller should clean up
    const isExpired = err?.statusCode === 404 || err?.statusCode === 410;
    if (isExpired) {
      return { status: "failed", error: "Subscription expired", expired: true };
    }
    return { status: "failed", error: err?.message ?? String(err) };
  }
}
