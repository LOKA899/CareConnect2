// Web push subscription helper
import { apiRequest } from "./queryClient";

function urlBase64ToUint8Array(base64String: string) {
  // Trim quotes/whitespace/newlines that can sneak in from env var handling
  const cleaned = base64String.trim().replace(/^["']|["']$/g, "").replace(/\s+/g, "").replace(/=+$/g, "");
  const padding = "=".repeat((4 - (cleaned.length % 4)) % 4);
  const base64 = (cleaned + padding).replace(/-/g, "+").replace(/_/g, "/");
  try {
    const raw = atob(base64);
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; ++i) out[i] = raw.charCodeAt(i);
    if (out.byteLength !== 65 || out[0] !== 0x04) {
      throw new Error(`Unexpected key length (${out.byteLength} bytes)`);
    }
    return out;
  } catch (e) {
    throw new Error(`Invalid VAPID public key format — check VAPID_PUBLIC_KEY env var: ${e}`);
  }
}

async function isBraveBrowser(): Promise<boolean> {
  try {
    const brave = (navigator as any).brave;
    if (brave && typeof brave.isBrave === "function") {
      return Boolean(await brave.isBrave());
    }
  } catch {
    // Ignore detection errors
  }
  return false;
}

function isPushServiceError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { name?: string; message?: string };
  const text = `${e.name || ""} ${e.message || ""}`;
  return /push service error|Registration failed|AbortError/i.test(text);
}

async function formatPushSubscribeError(err: unknown): Promise<string> {
  if (isPushServiceError(err)) {
    if (await isBraveBrowser()) {
      return "Brave blocks browser push notifications by default. Open Brave Settings → Privacy and security, turn on \"Use Google services for push messaging\", restart Brave, and try again. Email and in-app notifications still work.";
    }
    return "Your browser couldn't connect to the push notification service. This commonly happens in Incognito/private mode, when a VPN, firewall, or ad-blocker blocks browser push services, or when browser push messaging is turned off. Email and in-app notifications still work.";
  }
  if (err instanceof Error && err.message) return err.message;
  return "Could not enable browser push notifications on this device.";
}

function keysMatch(a: ArrayBuffer | null, b: Uint8Array): boolean {
  if (!a) return false;
  const view = new Uint8Array(a);
  if (view.length !== b.length) return false;
  for (let i = 0; i < view.length; i++) {
    if (view[i] !== b[i]) return false;
  }
  return true;
}

export async function getPushCapability(): Promise<{ supported: boolean; configured: boolean; vapid: string | null }> {
  if (typeof window === "undefined") return { supported: false, configured: false, vapid: null };
  const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  if (!supported) return { supported, configured: false, vapid: null };
  try {
    const r = await fetch("/api/push/vapid-public-key", { credentials: "include" });
    if (!r.ok) return { supported, configured: false, vapid: null };
    const j = await r.json();
    return { supported, configured: !!j.configured, vapid: j.key || null };
  } catch {
    return { supported, configured: false, vapid: null };
  }
}

export async function ensureServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!("serviceWorker" in navigator)) return null;
  try {
    await navigator.serviceWorker.register("/sw.js", { scope: "/" });
    // Wait until the service worker is active so pushManager.subscribe() won't fail on first load
    return await navigator.serviceWorker.ready;
  } catch (e) {
    console.warn("[push] sw register failed", e);
    return null;
  }
}

export async function getCurrentPushSubscription(): Promise<PushSubscription | null> {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return null;
  try {
    const reg = await navigator.serviceWorker.getRegistration("/");
    if (!reg) return null;
    return await reg.pushManager.getSubscription();
  } catch {
    return null;
  }
}

export async function subscribeToPush(): Promise<{ ok: boolean; reason?: string }> {
  const cap = await getPushCapability();
  if (!cap.supported) return { ok: false, reason: "Push notifications are not supported in this browser." };
  if (!cap.configured || !cap.vapid) {
    return { ok: false, reason: "Browser push notifications are not configured on the server yet." };
  }

  let applicationServerKey: Uint8Array;
  try {
    applicationServerKey = urlBase64ToUint8Array(cap.vapid);
  } catch {
    return { ok: false, reason: "Push notification key on the server is invalid. Please contact support." };
  }

  const perm = await Notification.requestPermission();
  if (perm !== "granted") {
    return {
      ok: false,
      reason: "Notification permission was denied. Allow notifications for this site in your browser settings and try again.",
    };
  }

  const reg = await ensureServiceWorker();
  if (!reg) return { ok: false, reason: "Service worker is unavailable in this browser window (e.g. private/incognito mode)." };

  let sub = await reg.pushManager.getSubscription();

  // If subscribed with a different VAPID key (e.g. rotated keys), replace the subscription
  if (sub && !keysMatch(sub.options?.applicationServerKey ?? null, applicationServerKey)) {
    try {
      await apiRequest("POST", "/api/push/unsubscribe", { endpoint: sub.endpoint });
    } catch {
      // Ignore cleanup failures for stale endpoints
    }
    await sub.unsubscribe().catch(() => {});
    sub = null;
  }

  if (!sub) {
    try {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey,
      });
    } catch (firstErr) {
      // Recover once from stale/corrupted push registrations by unsubscribing, updating SW, and retrying.
      if (isPushServiceError(firstErr)) {
        try {
          const existing = await reg.pushManager.getSubscription().catch(() => null);
          if (existing) await existing.unsubscribe().catch(() => {});
          await reg.update().catch(() => {});
          await new Promise((r) => setTimeout(r, 250));
          sub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey,
          });
        } catch (retryErr) {
          return { ok: false, reason: await formatPushSubscribeError(retryErr) };
        }
      } else {
        return { ok: false, reason: await formatPushSubscribeError(firstErr) };
      }
    }
  }

  const json = sub.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
  if (!json?.endpoint || !json?.keys?.p256dh || !json?.keys?.auth) {
    return { ok: false, reason: "Browser returned an incomplete push subscription. Please try again." };
  }

  await apiRequest("POST", "/api/push/subscribe", {
    endpoint: json.endpoint,
    keys: json.keys,
    userAgent: navigator.userAgent,
  });
  return { ok: true };
}

export async function unsubscribeFromPush(): Promise<void> {
  const sub = await getCurrentPushSubscription();
  if (!sub) return;
  try {
    await apiRequest("POST", "/api/push/unsubscribe", { endpoint: sub.endpoint });
  } finally {
    await sub.unsubscribe().catch(() => {});
  }
}
