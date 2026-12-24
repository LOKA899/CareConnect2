/**
 * Telemedicine video session provider.
 *
 * Supports:
 *   - Jitsi Meet (default, 100% free, zero API keys required)
 *   - Daily.co (optional HIPAA-grade private rooms with meeting tokens)
 *
 * Optional env vars:
 *   VIDEO_PROVIDER = "jitsi" | "daily"   (default: "jitsi")
 *   JITSI_DOMAIN   = "meet.jit.si"       (hostname only; optional self-hosted Jitsi)
 *   DAILY_API_KEY  = ...                 (required if VIDEO_PROVIDER=daily)
 *   DAILY_DOMAIN   = "yourdomain.daily.co"
 */
import { randomBytes } from "crypto";
import { db } from "../db";
import { videoSessions, type VideoSession } from "@shared/schema";
import { eq } from "drizzle-orm";

const CONFIGURED_PROVIDER = (process.env.VIDEO_PROVIDER || "jitsi").toLowerCase();
const DAILY_KEY = process.env.DAILY_API_KEY;
const DAILY_DOMAIN = process.env.DAILY_DOMAIN;

function sanitizeJitsiDomain(raw?: string): string {
  const cleaned = String(raw || "meet.jit.si")
    .trim()
    .replace(/^https?:\/\//i, "")
    .split("/")[0]
    .split("?")[0]
    .split("#")[0];
  if (!/^[a-z0-9.-]+(?::\d+)?$/i.test(cleaned)) {
    return "meet.jit.si";
  }
  return cleaned.toLowerCase();
}

export function getJitsiDomain(): string {
  return sanitizeJitsiDomain(process.env.JITSI_DOMAIN);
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
  const [existing] = await db
    .select()
    .from(videoSessions)
    .where(eq(videoSessions.appointmentId, appointmentId));

  if (existing && isSafeHttpsUrl(existing.roomUrl) && (!existing.expiresAt || existing.expiresAt.getTime() > Date.now())) {
    return existing;
  }

  const roomName = makeRoomName();
  const jitsiDomain = getJitsiDomain();
  let provider = "jitsi";
  let roomUrl = `https://${jitsiDomain}/${roomName}`;
  let expiresAt: Date | null = null;
  let patientToken: string | null = null;
  let providerToken: string | null = null;

  if (CONFIGURED_PROVIDER === "daily" && DAILY_KEY && DAILY_DOMAIN) {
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
        console.warn("[video] Daily.co room create failed, falling back to Jitsi:", json);
      }
    } catch (e) {
      console.warn("[video] Daily.co request failed, falling back to Jitsi:", e);
    }
  } else if (CONFIGURED_PROVIDER === "daily") {
    console.warn("[video] VIDEO_PROVIDER=daily but DAILY_API_KEY/DAILY_DOMAIN missing — using free Jitsi");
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
  isHost: boolean;
  displayName?: string;
}

export async function getVideoJoinPayload(opts: {
  appointmentId: string;
  isHost: boolean;
  displayName?: string;
}): Promise<VideoJoinPayload> {
  const session = await getOrCreateVideoSession(opts.appointmentId);

  // Record first join timestamp without failing the response
  let startedAt = session.startedAt ?? null;
  if (!startedAt) {
    startedAt = new Date();
    db.update(videoSessions)
      .set({ startedAt })
      .where(eq(videoSessions.id, session.id))
      .catch(() => null);
  }

  let joinUrl = session.roomUrl;
  if (session.provider === "daily") {
    const roleToken = opts.isHost ? session.providerToken : session.patientToken;
    if (roleToken) {
      const u = new URL(session.roomUrl);
      u.searchParams.set("t", roleToken);
      joinUrl = u.toString();
    }
  }

  return {
    id: session.id,
    appointmentId: session.appointmentId,
    provider: session.provider,
    roomName: session.roomName ?? null,
    roomUrl: session.roomUrl,
    joinUrl,
    url: joinUrl,
    expiresAt: session.expiresAt ? new Date(session.expiresAt).toISOString() : null,
    startedAt: startedAt ? new Date(startedAt).toISOString() : null,
    isHost: opts.isHost,
    displayName: opts.displayName,
  };
}
