// Web push subscription helper
import { apiRequest } from "./queryClient";

function urlBase64ToUint8Array(base64String: string) {
  // Trim whitespace/newlines that can sneak in from env var handling
  const cleaned = base64String.trim().replace(/\s+/g, "");
  const padding = "=".repeat((4 - (cleaned.length % 4)) % 4);
  const base64 = (cleaned + padding).replace(/-/g, "+").replace(/_/g, "/");
  try {
    const raw = atob(base64);
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; ++i) out[i] = raw.charCodeAt(i);
    return out;
  } catch (e) {
    throw new Error(`Invalid VAPID public key format — check VAPID_PUBLIC_KEY env var: ${e}`);
  }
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
  if (!cap.supported) return { ok: false, reason: "Push not supported in this browser" };
  if (!cap.configured || !cap.vapid) return { ok: false, reason: "Server not configured for push" };
  const perm = await Notification.requestPermission();
  if (perm !== "granted") return { ok: false, reason: "Permission denied" };
  const reg = await ensureServiceWorker();
  if (!reg) return { ok: false, reason: "Service worker unavailable" };

  const applicationServerKey = urlBase64ToUint8Array(cap.vapid);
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
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey,
    });
  }

  const json = sub.toJSON() as any;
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
