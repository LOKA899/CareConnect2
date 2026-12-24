/**
 * Telemedicine video session provider.
 *
 * Default: "webrtc" — built-in 1-on-1 GoldenLife WebRTC video room with:
 *   - ZERO external login walls (no meet.jit.si "waiting for moderator" lock!)
 *   - Host-controlled start/end (provider MUST start before member joins live)
 *   - Real waiting room with live notifications when member is waiting / provider starts
 *   - 100% free STUN servers (plus optional TURN env vars for strict NATs)
 *
 * Optional env vars:
 *   VIDEO_PROVIDER  = "webrtc" | "daily" | "jitsi"   (default: "webrtc")
 *   DAILY_API_KEY   = ...   (if VIDEO_PROVIDER=daily)
 *   DAILY_DOMAIN    = "yourdomain.daily.co"
 *   JITSI_DOMAIN    = "your-selfhosted-jitsi.example" (only if VIDEO_PROVIDER=jitsi)
 *   TURN_URL        = "turn:your-turn.example:3478"   (optional)
 *   TURN_USERNAME   = ...
 *   TURN_CREDENTIAL = ...
 */
import { randomBytes } from "crypto";
import { db } from "../db";
import { videoSessions, type VideoSession } from "@shared/schema";
import { eq } from "drizzle-orm";
import {
  getVideoRoomSnapshot,
  signVideoRoomToken,
  type VideoRoomStateSnapshot,
} from "../video/ws";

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

export function getIceServers(): IceServerConfig[] {
  const servers: IceServerConfig[] = [
    { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] },
    { urls: "stun:stun.cloudflare.com:3478" },
  ];
  const turnUrls = (process.env.TURN_URL || "")
    .split(",")
    .map((u) => u.trim())
    .filter((u) => u.startsWith("turn:") || u.startsWith("turns:"));
  const turnUsername = (process.env.TURN_USERNAME || "").trim();
  const turnCredential = (process.env.TURN_CREDENTIAL || "").trim();
  if (turnUrls.length > 0) {
    servers.push({
      urls: turnUrls.length === 1 ? turnUrls[0] : turnUrls,
      ...(turnUsername ? { username: turnUsername } : {}),
      ...(turnCredential ? { credential: turnCredential } : {}),
    });
  }
  return servers;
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
  displayName?: string;
  peerName?: string;
  wsToken?: string;
  iceServers?: IceServerConfig[];
  state: VideoRoomStateSnapshot;
}

export async function getVideoJoinPayload(opts: {
  appointmentId: string;
  userId: string;
  isHost: boolean;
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
      })
    : undefined;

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
    displayName: opts.displayName,
    peerName: opts.peerName,
    wsToken,
    iceServers: isWebRtc ? getIceServers() : undefined,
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
