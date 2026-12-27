/**
 * Telemedicine video session provider.
 *
 * Default: "webrtc" — built-in 1-on-1 GoldenLife WebRTC video room with:
 *   - ZERO external login walls (no meet.jit.si "waiting for moderator" lock!)
 *   - Host-controlled start/end (provider MUST start before member joins live)
 *   - Real waiting room with live notifications when member is waiting / provider starts
 *   - 100% free STUN servers (plus managed TURN over TLS port 443 for strict NATs)
 *
 * Optional env vars:
 *   VIDEO_PROVIDER            = "webrtc" | "daily" | "jitsi"   (default: "webrtc")
 *   DAILY_API_KEY             = ...   (if VIDEO_PROVIDER=daily)
 *   DAILY_DOMAIN              = "yourdomain.daily.co"
 *   JITSI_DOMAIN              = "your-selfhosted-jitsi.example" (only if VIDEO_PROVIDER=jitsi)
 *   CLOUDFLARE_TURN_KEY_ID    = ...   (recommended: Cloudflare Realtime TURN Key ID)
 *   CLOUDFLARE_TURN_API_TOKEN = ...   (Cloudflare Realtime TURN API Token — server-only)
 *   TURN_TTL_SECONDS          = 3600  (ephemeral TURN credential TTL, 300..86400)
 *   METERED_APP_NAME          = "yourapp.metered.live" (alternative: Metered.ca TURN)
 *   METERED_API_KEY           = ...   (Metered.ca API key — server-only)
 *   TURN_URL                  = "turns:turn.example:443?transport=tcp,turn:turn.example:3478" (static fallback)
 *   TURN_USERNAME             = ...
 *   TURN_CREDENTIAL           = ...
 *   TURN_FORCE_RELAY          = "true" | "false" (optional, default "false")
 */
import { randomBytes, randomInt, scrypt as scryptCb, timingSafeEqual } from "crypto";
import { promisify } from "util";
import { db, pool } from "../db";
import { videoSessions, type VideoSession } from "@shared/schema";
import { eq } from "drizzle-orm";
import {
  getVideoRoomSnapshot,
  revokeGuestShareCode,
  signVideoRoomToken,
  type VideoRoomStateSnapshot,
} from "../video/ws";

const scryptAsync = promisify(scryptCb);

let guestSchemaPromise: Promise<void> | null = null;

/**
 * Ensures guest share columns exist on video_sessions even if startup migration
 * fingerprint caching skipped db.ts migrations. Safe & idempotent.
 */
export async function ensureVideoGuestSchema(): Promise<void> {
  if (!guestSchemaPromise) {
    guestSchemaPromise = (async () => {
      await pool.query(`
        ALTER TABLE video_sessions
          ADD COLUMN IF NOT EXISTS guest_share_code TEXT UNIQUE,
          ADD COLUMN IF NOT EXISTS guest_passcode_hash TEXT,
          ADD COLUMN IF NOT EXISTS guest_share_label TEXT,
          ADD COLUMN IF NOT EXISTS guest_share_created_by VARCHAR,
          ADD COLUMN IF NOT EXISTS guest_share_created_at TIMESTAMP,
          ADD COLUMN IF NOT EXISTS guest_share_expires_at TIMESTAMP,
          ADD COLUMN IF NOT EXISTS guest_share_revoked_at TIMESTAMP
      `);
    })().catch((err) => {
      guestSchemaPromise = null;
      throw err;
    });
  }
  return guestSchemaPromise;
}

const PASSCODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function generateReadablePasscode(): string {
  const part = (len: number) =>
    Array.from({ length: len }, () => PASSCODE_ALPHABET[randomInt(0, PASSCODE_ALPHABET.length)]).join("");
  return `GL-${part(4)}-${part(4)}`;
}

async function hashGuestPasscode(passcode: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const derived = (await scryptAsync(passcode, salt, 64)) as Buffer;
  return `scrypt:${salt}:${derived.toString("hex")}`;
}

async function verifyGuestPasscode(passcode: string, stored: string | null | undefined): Promise<boolean> {
  if (!stored || typeof stored !== "string") return false;
  const parts = stored.split(":");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, hex] = parts;
  if (!salt || !hex) return false;
  try {
    const expected = Buffer.from(hex, "hex");
    const derived = (await scryptAsync(passcode, salt, expected.length)) as Buffer;
    return expected.length === derived.length && timingSafeEqual(expected, derived);
  } catch {
    return false;
  }
}

const MAX_GUEST_FAILURES = 10;
const GUEST_LOCKOUT_MS = 10 * 60 * 1000;
const guestFailureTracker = new Map<string, { count: number; lockedUntil: number }>();

function checkGuestLockout(code: string): number {
  const entry = guestFailureTracker.get(code);
  if (!entry) return 0;
  if (entry.lockedUntil > Date.now()) {
    return Math.ceil((entry.lockedUntil - Date.now()) / 1000);
  }
  if (entry.lockedUntil && entry.lockedUntil <= Date.now()) {
    guestFailureTracker.delete(code);
  }
  return 0;
}

function recordGuestFailure(code: string): void {
  const now = Date.now();
  const entry = guestFailureTracker.get(code) ?? { count: 0, lockedUntil: 0 };
  entry.count += 1;
  if (entry.count >= MAX_GUEST_FAILURES) {
    entry.lockedUntil = now + GUEST_LOCKOUT_MS;
    entry.count = 0;
  }
  guestFailureTracker.set(code, entry);
}

function clearGuestFailures(code: string): void {
  guestFailureTracker.delete(code);
}

const DAILY_KEY = process.env.DAILY_API_KEY;
const DAILY_DOMAIN = process.env.DAILY_DOMAIN;

function resolveVideoProvider(): "webrtc" | "daily" | "jitsi" {
  const configured = (process.env.VIDEO_PROVIDER || "webrtc").trim().toLowerCase();
  if (configured === "daily" && DAILY_KEY && DAILY_DOMAIN) return "daily";
  if (configured === "jitsi") {
    const customDomain = (process.env.JITSI_DOMAIN || "").trim().toLowerCase();
    // Never default silently to public meet.jit.si because it forces external
    // moderator login walls for both providers and members.
    if (customDomain && customDomain !== "meet.jit.si") return "jitsi";
  }
  return "webrtc";
}

function sanitizeJitsiDomain(raw?: string): string {
  const cleaned = String(raw || "")
    .trim()
    .replace(/^https?:\/\//i, "")
    .split("/")[0]
    .split("?")[0]
    .split("#")[0];
  if (!/^[a-z0-9.-]+(?::\d+)?$/i.test(cleaned)) {
    return "";
  }
  return cleaned.toLowerCase();
}

export function isSafeHttpsUrl(raw: string | null | undefined): boolean {
  if (!raw || typeof raw !== "string") return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export interface IceServerConfig {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export type TurnProviderName = "cloudflare" | "metered" | "static" | "none";

export interface ResolvedIceConfig {
  iceServers: IceServerConfig[];
  turnConfigured: boolean;
  turnProvider: TurnProviderName;
  iceTransportPolicy: "all" | "relay";
}

const DEFAULT_STUN_SERVERS: IceServerConfig[] = [
  { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] },
  { urls: "stun:stun.cloudflare.com:3478" },
];

let turnCache: {
  provider: TurnProviderName;
  servers: IceServerConfig[];
  expiresAt: number;
} | null = null;

function sanitizeIceServerList(raw: unknown): IceServerConfig[] {
  if (!Array.isArray(raw)) return [];
  const out: IceServerConfig[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const entry = item as Record<string, unknown>;
    const rawUrls = Array.isArray(entry.urls)
      ? entry.urls
      : typeof entry.urls === "string"
        ? [entry.urls]
        : [];
    const urls = rawUrls
      .map((u) => (typeof u === "string" ? u.trim() : ""))
      .filter((u) => /^(stun|stuns|turn|turns):/i.test(u));
    if (urls.length === 0) continue;
    const server: IceServerConfig = {
      urls: urls.length === 1 ? urls[0] : urls,
    };
    if (typeof entry.username === "string" && entry.username.trim()) {
      server.username = entry.username.trim();
    }
    if (typeof entry.credential === "string" && entry.credential.trim()) {
      server.credential = entry.credential.trim();
    }
    out.push(server);
  }
  return out;
}

function getStaticTurnServers(): IceServerConfig[] {
  const turnUrls = (process.env.TURN_URL || "")
    .split(",")
    .map((u) => u.trim())
    .filter((u) => u.startsWith("turn:") || u.startsWith("turns:"));
  const turnUsername = (process.env.TURN_USERNAME || "").trim();
  const turnCredential = (process.env.TURN_CREDENTIAL || "").trim();
  if (turnUrls.length === 0) return [];
  return [
    {
      urls: turnUrls.length === 1 ? turnUrls[0] : turnUrls,
      ...(turnUsername ? { username: turnUsername } : {}),
      ...(turnCredential ? { credential: turnCredential } : {}),
    },
  ];
}

function hasTurnUrl(servers: IceServerConfig[]): boolean {
  return servers.some((s) => {
    const list = Array.isArray(s.urls) ? s.urls : [s.urls];
    return list.some((u) => /^turns?:/i.test(u));
  });
}

function getTurnTtlSeconds(): number {
  const parsed = Number(process.env.TURN_TTL_SECONDS || 3600);
  if (!Number.isFinite(parsed)) return 3600;
  return Math.max(300, Math.min(86400, Math.floor(parsed)));
}

async function fetchCloudflareTurnServers(): Promise<IceServerConfig[] | null> {
  const keyId = (process.env.CLOUDFLARE_TURN_KEY_ID || "").trim();
  const apiToken = (process.env.CLOUDFLARE_TURN_API_TOKEN || "").trim();
  if (!keyId || !apiToken) return null;

  const ttl = getTurnTtlSeconds();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const resp = await fetch(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ ttl }),
        signal: controller.signal,
      },
    );
    if (!resp.ok) {
      console.warn(`[video/turn] Cloudflare TURN returned HTTP ${resp.status}`);
      return null;
    }
    const data = (await resp.json()) as { iceServers?: unknown };
    const servers = sanitizeIceServerList(data?.iceServers);
    if (!hasTurnUrl(servers)) return null;
    const cacheMs = Math.max(60_000, (ttl - 300) * 1000);
    turnCache = {
      provider: "cloudflare",
      servers,
      expiresAt: Date.now() + cacheMs,
    };
    return servers;
  } catch (err: any) {
    console.warn("[video/turn] Cloudflare TURN fetch failed:", err?.message || err);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchMeteredTurnServers(): Promise<IceServerConfig[] | null> {
  const rawApp = (process.env.METERED_APP_NAME || "").trim().toLowerCase();
  const apiKey = (process.env.METERED_API_KEY || "").trim();
  if (!rawApp || !apiKey) return null;

  const cleanedHost = rawApp.replace(/^https?:\/\//, "").split("/")[0];
  const domain = cleanedHost.includes(".") ? cleanedHost : `${cleanedHost}.metered.live`;
  if (!/^[a-z0-9.-]+$/i.test(domain)) {
    console.warn("[video/turn] Invalid METERED_APP_NAME format");
    return null;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const url = `https://${domain}/api/v1/turn/credentials?apiKey=${encodeURIComponent(apiKey)}`;
    const resp = await fetch(url, { signal: controller.signal });
    if (!resp.ok) {
      console.warn(`[video/turn] Metered TURN returned HTTP ${resp.status}`);
      return null;
    }
    const data = await resp.json();
    const servers = sanitizeIceServerList(data);
    if (!hasTurnUrl(servers)) return null;
    turnCache = {
      provider: "metered",
      servers,
      expiresAt: Date.now() + 10 * 60 * 1000,
    };
    return servers;
  } catch (err: any) {
    console.warn("[video/turn] Metered TURN fetch failed:", err?.message || err);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function getIceServers(): IceServerConfig[] {
  return [...DEFAULT_STUN_SERVERS, ...getStaticTurnServers()];
}

export async function resolveIceServers(): Promise<ResolvedIceConfig> {
  const forceRelayEnv = (process.env.TURN_FORCE_RELAY || "").trim().toLowerCase() === "true";

  // Serve cached ephemeral TURN servers while valid.
  if (turnCache && turnCache.expiresAt > Date.now() && hasTurnUrl(turnCache.servers)) {
    const merged = [...DEFAULT_STUN_SERVERS, ...turnCache.servers];
    return {
      iceServers: merged,
      turnConfigured: true,
      turnProvider: turnCache.provider,
      iceTransportPolicy: forceRelayEnv ? "relay" : "all",
    };
  }

  // 1. Prefer Cloudflare Realtime TURN (global anycast, port 443 TLS, short-lived creds)
  const cfServers = await fetchCloudflareTurnServers();
  if (cfServers) {
    return {
      iceServers: [...DEFAULT_STUN_SERVERS, ...cfServers],
      turnConfigured: true,
      turnProvider: "cloudflare",
      iceTransportPolicy: forceRelayEnv ? "relay" : "all",
    };
  }

  // 2. Next try Metered.ca TURN (port 443 TLS, dynamic creds)
  const meteredServers = await fetchMeteredTurnServers();
  if (meteredServers) {
    return {
      iceServers: [...DEFAULT_STUN_SERVERS, ...meteredServers],
      turnConfigured: true,
      turnProvider: "metered",
      iceTransportPolicy: forceRelayEnv ? "relay" : "all",
    };
  }

  // 3. Fallback to static TURN_URL env vars if configured
  const staticTurn = getStaticTurnServers();
  if (staticTurn.length > 0) {
    return {
      iceServers: [...DEFAULT_STUN_SERVERS, ...staticTurn],
      turnConfigured: true,
      turnProvider: "static",
      iceTransportPolicy: forceRelayEnv ? "relay" : "all",
    };
  }

  // 4. STUN-only baseline (direct P2P)
  return {
    iceServers: [...DEFAULT_STUN_SERVERS],
    turnConfigured: false,
    turnProvider: "none",
    iceTransportPolicy: "all",
  };
}

function makeRoomName(): string {
  return `gl-${randomBytes(16).toString("hex")}`;
}

async function createDailyMeetingToken(
  roomName: string,
  exp: number,
  isOwner: boolean,
  userName?: string,
): Promise<string | null> {
  if (!DAILY_KEY) return null;
  try {
    const resp = await fetch("https://api.daily.co/v1/meeting-tokens", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${DAILY_KEY}`,
      },
      body: JSON.stringify({
        properties: {
          room_name: roomName,
          exp,
          is_owner: isOwner,
          ...(userName ? { user_name: userName.slice(0, 80) } : {}),
        },
      }),
    });
    if (!resp.ok) return null;
    const json: any = await resp.json();
    return typeof json?.token === "string" ? json.token : null;
  } catch {
    return null;
  }
}

export async function getOrCreateVideoSession(appointmentId: string): Promise<VideoSession> {
  await ensureVideoGuestSchema();
  const activeProvider = resolveVideoProvider();
  const [existing] = await db
    .select()
    .from(videoSessions)
    .where(eq(videoSessions.appointmentId, appointmentId));

  // Automatically upgrade legacy meet.jit.si / stub sessions to native WebRTC
  // so old booked appointments never hit the Jitsi moderator login wall again.
  const isLegacyMeetJitsi =
    existing?.provider === "jitsi" &&
    String(existing.roomUrl || "").toLowerCase().includes("meet.jit.si");
  const hasValidExisting =
    existing &&
    !isLegacyMeetJitsi &&
    existing.provider === activeProvider &&
    (!existing.expiresAt || existing.expiresAt.getTime() > Date.now());

  if (hasValidExisting) {
    return existing;
  }

  const roomName = existing?.roomName && !isLegacyMeetJitsi ? existing.roomName : makeRoomName();
  let provider: string = activeProvider;
  let roomUrl = `/appointments/${appointmentId}#video`;
  let expiresAt: Date | null = null;
  let patientToken: string | null = null;
  let providerToken: string | null = null;

  if (activeProvider === "jitsi") {
    const jitsiDomain = sanitizeJitsiDomain(process.env.JITSI_DOMAIN);
    if (jitsiDomain) {
      roomUrl = `https://${jitsiDomain}/${roomName}`;
    } else {
      provider = "webrtc";
    }
  } else if (activeProvider === "daily" && DAILY_KEY && DAILY_DOMAIN) {
    try {
      const exp = Math.floor(Date.now() / 1000) + 60 * 60 * 4; // 4h
      const resp = await fetch("https://api.daily.co/v1/rooms", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${DAILY_KEY}`,
        },
        body: JSON.stringify({
          name: roomName,
          privacy: "private",
          properties: {
            exp,
            enable_chat: true,
            enable_screenshare: true,
            enable_knocking: true,
          },
        }),
      });
      const json: any = await resp.json().catch(() => ({}));
      if (resp.ok && isSafeHttpsUrl(json?.url)) {
        provider = "daily";
        roomUrl = json.url;
        expiresAt = new Date(exp * 1000);
        const [pTok, provTok] = await Promise.all([
          createDailyMeetingToken(roomName, exp, false),
          createDailyMeetingToken(roomName, exp, true),
        ]);
        patientToken = pTok;
        providerToken = provTok;
      } else {
        console.warn("[video] Daily.co room create failed, using built-in WebRTC:", json);
        provider = "webrtc";
      }
    } catch (e) {
      console.warn("[video] Daily.co request failed, using built-in WebRTC:", e);
      provider = "webrtc";
    }
  }

  if (existing) {
    const [updated] = await db
      .update(videoSessions)
      .set({ provider, roomUrl, roomName, patientToken, providerToken, expiresAt })
      .where(eq(videoSessions.id, existing.id))
      .returning();
    return updated;
  }

  const [created] = await db
    .insert(videoSessions)
    .values({
      appointmentId,
      provider,
      roomUrl,
      roomName,
      patientToken,
      providerToken,
      expiresAt: expiresAt as any,
    })
    .returning();
  return created;
}

export interface VideoJoinPayload {
  id: string;
  appointmentId: string;
  provider: string;
  roomName: string | null;
  roomUrl: string;
  joinUrl: string;
  /** Backwards-compatible alias for older clients. */
  url: string;
  expiresAt: string | null;
  startedAt: string | null;
  endedAt: string | null;
  isHost: boolean;
  isGuest?: boolean;
  shareCode?: string;
  displayName?: string;
  peerName?: string;
  wsToken?: string;
  iceServers?: IceServerConfig[];
  iceTransportPolicy?: "all" | "relay";
  turnConfigured?: boolean;
  turnProvider?: TurnProviderName;
  state: VideoRoomStateSnapshot;
}

export async function getVideoJoinPayload(opts: {
  appointmentId: string;
  userId: string;
  isHost: boolean;
  isGuest?: boolean;
  shareCode?: string;
  displayName?: string;
  peerName?: string;
}): Promise<VideoJoinPayload> {
  const session = await getOrCreateVideoSession(opts.appointmentId);

  let joinUrl = session.roomUrl;
  if (session.provider === "daily") {
    const roleToken = opts.isHost ? session.providerToken : session.patientToken;
    if (roleToken && isSafeHttpsUrl(session.roomUrl)) {
      const u = new URL(session.roomUrl);
      u.searchParams.set("t", roleToken);
      joinUrl = u.toString();
    }
  }

  const state = getVideoRoomSnapshot(opts.appointmentId, {
    startedAt: session.startedAt ?? null,
    endedAt: session.endedAt ?? null,
  });

  const isWebRtc = session.provider === "webrtc";
  const wsToken = isWebRtc
    ? signVideoRoomToken({
        appointmentId: opts.appointmentId,
        userId: opts.userId,
        isHost: opts.isHost,
        displayName: opts.displayName,
        isGuest: opts.isGuest,
        shareCode: opts.shareCode,
      })
    : undefined;

  const iceConfig = isWebRtc ? await resolveIceServers() : null;

  return {
    id: session.id,
    appointmentId: session.appointmentId,
    provider: session.provider,
    roomName: session.roomName ?? null,
    roomUrl: session.roomUrl,
    joinUrl,
    url: joinUrl,
    expiresAt: session.expiresAt ? new Date(session.expiresAt).toISOString() : null,
    startedAt: state.startedAt,
    endedAt: state.endedAt,
    isHost: opts.isHost,
    ...(opts.isGuest ? { isGuest: true } : {}),
    ...(opts.shareCode ? { shareCode: opts.shareCode } : {}),
    displayName: opts.displayName,
    peerName: opts.peerName,
    wsToken,
    iceServers: iceConfig?.iceServers,
    iceTransportPolicy: iceConfig?.iceTransportPolicy,
    turnConfigured: iceConfig?.turnConfigured,
    turnProvider: iceConfig?.turnProvider,
    state,
  };
}

export async function persistVideoSessionStarted(appointmentId: string): Promise<Date> {
  const session = await getOrCreateVideoSession(appointmentId);
  const now = new Date();
  await db
    .update(videoSessions)
    .set({ startedAt: session.startedAt ?? now, endedAt: null as any })
    .where(eq(videoSessions.id, session.id))
    .catch(() => null);
  return session.startedAt ?? now;
}

export async function persistVideoSessionEnded(appointmentId: string): Promise<Date> {
  const session = await getOrCreateVideoSession(appointmentId);
  const now = new Date();
  await db
    .update(videoSessions)
    .set({ endedAt: now })
    .where(eq(videoSessions.id, session.id))
    .catch(() => null);
  return now;
}

export interface GuestShareMeta {
  active: boolean;
  shareCode: string | null;
  sharePath: string | null;
  label: string | null;
  createdAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
}

function toGuestShareMeta(session: VideoSession | undefined): GuestShareMeta {
  if (!session || !session.guestShareCode || !session.guestPasscodeHash) {
    return {
      active: false,
      shareCode: null,
      sharePath: null,
      label: null,
      createdAt: null,
      expiresAt: null,
      revokedAt: null,
    };
  }
  const now = Date.now();
  const expired = Boolean(session.guestShareExpiresAt && new Date(session.guestShareExpiresAt).getTime() <= now);
  const revoked = Boolean(session.guestShareRevokedAt);
  const active = !expired && !revoked;
  return {
    active,
    shareCode: active ? session.guestShareCode : null,
    sharePath: active ? `/join-video/${session.guestShareCode}` : null,
    label: session.guestShareLabel ?? null,
    createdAt: session.guestShareCreatedAt ? new Date(session.guestShareCreatedAt).toISOString() : null,
    expiresAt: session.guestShareExpiresAt ? new Date(session.guestShareExpiresAt).toISOString() : null,
    revokedAt: session.guestShareRevokedAt ? new Date(session.guestShareRevokedAt).toISOString() : null,
  };
}

export async function getGuestShareMeta(appointmentId: string): Promise<GuestShareMeta> {
  await ensureVideoGuestSchema();
  const [session] = await db
    .select()
    .from(videoSessions)
    .where(eq(videoSessions.appointmentId, appointmentId));
  return toGuestShareMeta(session);
}

export async function createOrRotateGuestShare(opts: {
  appointmentId: string;
  createdByUserId: string;
  customPassword?: string;
  label?: string;
  appointmentScheduledAt?: Date | string | null;
}): Promise<{ meta: GuestShareMeta; passcode: string }> {
  const session = await getOrCreateVideoSession(opts.appointmentId);

  // Immediately revoke any previously active guest share code so old links stop working.
  if (session.guestShareCode) {
    revokeGuestShareCode(opts.appointmentId, session.guestShareCode);
    clearGuestFailures(session.guestShareCode);
  }

  const rawCustom = String(opts.customPassword || "").trim();
  const passcode = rawCustom ? rawCustom : generateReadablePasscode();
  if (passcode.length < 6 || passcode.length > 64) {
    throw new Error("Password must be between 6 and 64 characters.");
  }

  const shareCode = randomBytes(16).toString("base64url");
  const passcodeHash = await hashGuestPasscode(passcode);
  const label = String(opts.label || "").trim().slice(0, 60) || null;
  const now = new Date();
  const scheduledMs = opts.appointmentScheduledAt ? new Date(opts.appointmentScheduledAt).getTime() : NaN;
  // Expire 24h after the appointment (or 48h from now if further ahead / missing), capped nicely.
  const baseExpiryMs = Number.isFinite(scheduledMs)
    ? Math.max(now.getTime() + 24 * 60 * 60 * 1000, scheduledMs + 24 * 60 * 60 * 1000)
    : now.getTime() + 48 * 60 * 60 * 1000;
  const expiresAt = new Date(baseExpiryMs);

  const [updated] = await db
    .update(videoSessions)
    .set({
      guestShareCode: shareCode,
      guestPasscodeHash: passcodeHash,
      guestShareLabel: label,
      guestShareCreatedBy: opts.createdByUserId,
      guestShareCreatedAt: now,
      guestShareExpiresAt: expiresAt,
      guestShareRevokedAt: null as any,
    })
    .where(eq(videoSessions.id, session.id))
    .returning();

  return {
    meta: toGuestShareMeta(updated),
    passcode,
  };
}

export async function revokeGuestShare(appointmentId: string): Promise<GuestShareMeta> {
  await ensureVideoGuestSchema();
  const [session] = await db
    .select()
    .from(videoSessions)
    .where(eq(videoSessions.appointmentId, appointmentId));
  if (!session) {
    return toGuestShareMeta(undefined);
  }
  if (session.guestShareCode) {
    revokeGuestShareCode(appointmentId, session.guestShareCode);
    clearGuestFailures(session.guestShareCode);
  }
  const [updated] = await db
    .update(videoSessions)
    .set({
      guestShareRevokedAt: new Date(),
    })
    .where(eq(videoSessions.id, session.id))
    .returning();
  return toGuestShareMeta(updated);
}

export async function findVideoSessionByGuestCode(code: string): Promise<VideoSession | null> {
  await ensureVideoGuestSchema();
  const cleaned = String(code || "").trim();
  if (!cleaned || cleaned.length < 16 || cleaned.length > 64) return null;
  const [session] = await db
    .select()
    .from(videoSessions)
    .where(eq(videoSessions.guestShareCode, cleaned));
  return session ?? null;
}

export function isGuestShareSessionActive(session: VideoSession | null): {
  active: boolean;
  reason?: "not_found" | "revoked" | "expired";
} {
  if (!session || !session.guestShareCode || !session.guestPasscodeHash) {
    return { active: false, reason: "not_found" };
  }
  if (session.guestShareRevokedAt) {
    return { active: false, reason: "revoked" };
  }
  if (session.guestShareExpiresAt && new Date(session.guestShareExpiresAt).getTime() <= Date.now()) {
    return { active: false, reason: "expired" };
  }
  return { active: true };
}

export async function verifyGuestPasscodeAndBuildPayload(opts: {
  session: VideoSession;
  password: string;
  displayName: string;
  providerName?: string;
}): Promise<{ ok: true; payload: VideoJoinPayload } | { ok: false; status: number; message: string }> {
  const code = opts.session.guestShareCode!;
  const lockedSec = checkGuestLockout(code);
  if (lockedSec > 0) {
    const mins = Math.ceil(lockedSec / 60);
    return {
      ok: false,
      status: 429,
      message: `Too many incorrect attempts. Please wait ${mins} minute${mins === 1 ? "" : "s"} and try again.`,
    };
  }

  const candidate = String(opts.password || "").trim();
  if (!candidate) {
    return { ok: false, status: 400, message: "Password is required." };
  }

  const match = await verifyGuestPasscode(candidate, opts.session.guestPasscodeHash);
  if (!match) {
    recordGuestFailure(code);
    return { ok: false, status: 401, message: "Incorrect password. Please double-check and try again." };
  }

  clearGuestFailures(code);
  const safeName = String(opts.displayName || "").trim().slice(0, 60) || "Guest";

  const payload = await getVideoJoinPayload({
    appointmentId: opts.session.appointmentId,
    userId: `guest:${code.slice(0, 12)}`,
    isHost: false,
    isGuest: true,
    shareCode: code,
    displayName: safeName,
    peerName: opts.providerName,
  });

  return { ok: true, payload };
}

