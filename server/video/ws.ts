/**
 * Authenticated WebRTC signaling + waiting-room state coordinator (/ws/video).
 *
 * Guarantees:
 *   - Only signed room tokens issued by GET /api/video/room/:appointmentId are accepted.
 *   - Providers/admins (isHost=true) control Start & End of the consultation.
 *   - Members wait in a real waiting room until the provider starts the consultation.
 *   - Deterministic SDP negotiation: the host ALWAYS creates the WebRTC offer when
 *     both sides are present and hostStarted=true (prevents offer glare).
 *   - No third-party login walls, zero API fees.
 */
import type { Server } from "http";
import { randomBytes } from "crypto";
import jwt from "jsonwebtoken";
import { WebSocketServer, WebSocket } from "ws";

const EPHEMERAL_VIDEO_SECRET = randomBytes(32).toString("hex");
function getVideoTokenSecret(): string {
  return process.env.SESSION_SECRET || EPHEMERAL_VIDEO_SECRET;
}

const MAX_SIGNAL_BYTES = 64 * 1024;
const ROOM_IDLE_TTL_MS = 6 * 60 * 60 * 1000;
const NOTIFY_COOLDOWN_MS = 2 * 60 * 1000;

export type VideoRoomStatus = "idle" | "waiting" | "live" | "ended";

export interface VideoRoomStateSnapshot {
  appointmentId: string;
  status: VideoRoomStatus;
  hostStarted: boolean;
  hostPresent: boolean;
  patientPresent: boolean;
  patientWaiting: boolean;
  patientWaitingAt: string | null;
  activeGuestName: string | null;
  startedAt: string | null;
  endedAt: string | null;
  updatedAt: number;
}

interface VideoRoomInternal {
  appointmentId: string;
  hostStarted: boolean;
  patientWaiting: boolean;
  patientWaitingAt: Date | null;
  activeGuestName: string | null;
  activeGuestShareCode: string | null;
  startedAt: Date | null;
  endedAt: Date | null;
  lastWaitingNotifiedAt: number;
  lastStartedNotifiedAt: number;
  updatedAt: number;
  hostSocket: WebSocket | null;
  patientSocket: WebSocket | null;
}

export interface VideoRoomTokenClaims {
  purpose: "video_room";
  appointmentId: string;
  userId: string;
  isHost: boolean;
  displayName?: string;
  isGuest?: boolean;
  shareCode?: string;
}

const rooms = new Map<string, VideoRoomInternal>();
const revokedShareCodes = new Map<string, number>();

function getOrCreateRoom(appointmentId: string): VideoRoomInternal {
  let room = rooms.get(appointmentId);
  if (!room) {
    room = {
      appointmentId,
      hostStarted: false,
      patientWaiting: false,
      patientWaitingAt: null,
      activeGuestName: null,
      activeGuestShareCode: null,
      startedAt: null,
      endedAt: null,
      lastWaitingNotifiedAt: 0,
      lastStartedNotifiedAt: 0,
      updatedAt: Date.now(),
      hostSocket: null,
      patientSocket: null,
    };
    rooms.set(appointmentId, room);
  }
  return room;
}

function resolveStatus(room: VideoRoomInternal): VideoRoomStatus {
  if (room.endedAt && !room.hostStarted) return "ended";
  if (room.hostStarted) return "live";
  if (room.patientWaiting) return "waiting";
  return "idle";
}

export function getVideoRoomSnapshot(
  appointmentId: string,
  dbFallback?: { startedAt?: Date | null; endedAt?: Date | null },
): VideoRoomStateSnapshot {
  const room = rooms.get(appointmentId);
  if (!room) {
    const dbStarted = dbFallback?.startedAt ?? null;
    const dbEnded = dbFallback?.endedAt ?? null;
    const status: VideoRoomStatus = dbEnded
      ? "ended"
      : dbStarted
        ? "live"
        : "idle";
    return {
      appointmentId,
      status,
      hostStarted: status === "live",
      hostPresent: false,
      patientPresent: false,
      patientWaiting: false,
      patientWaitingAt: null,
      activeGuestName: null,
      startedAt: dbStarted ? new Date(dbStarted).toISOString() : null,
      endedAt: dbEnded ? new Date(dbEnded).toISOString() : null,
      updatedAt: Date.now(),
    };
  }
  return {
    appointmentId,
    status: resolveStatus(room),
    hostStarted: room.hostStarted,
    hostPresent: Boolean(room.hostSocket && room.hostSocket.readyState === WebSocket.OPEN),
    patientPresent: Boolean(room.patientSocket && room.patientSocket.readyState === WebSocket.OPEN),
    patientWaiting: room.patientWaiting,
    patientWaitingAt: room.patientWaitingAt ? room.patientWaitingAt.toISOString() : null,
    activeGuestName: room.activeGuestName,
    startedAt: room.startedAt ? room.startedAt.toISOString() : null,
    endedAt: room.endedAt ? room.endedAt.toISOString() : null,
    updatedAt: room.updatedAt,
  };
}

function sendJson(ws: WebSocket | null, payload: unknown): void {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(JSON.stringify(payload));
  } catch {
    // Ignore broken pipe; close handler cleans up.
  }
}

function broadcastState(room: VideoRoomInternal): void {
  room.updatedAt = Date.now();
  const state = getVideoRoomSnapshot(room.appointmentId);
  sendJson(room.hostSocket, { type: "state", state });
  sendJson(room.patientSocket, { type: "state", state });
}

function maybeSignalReady(room: VideoRoomInternal): void {
  if (
    room.hostStarted &&
    room.hostSocket &&
    room.hostSocket.readyState === WebSocket.OPEN &&
    room.patientSocket &&
    room.patientSocket.readyState === WebSocket.OPEN
  ) {
    sendJson(room.hostSocket, { type: "peer-ready" });
  }
}

export function markPatientWaiting(appointmentId: string, guestName?: string): {
  state: VideoRoomStateSnapshot;
  shouldNotify: boolean;
} {
  const room = getOrCreateRoom(appointmentId);
  room.patientWaiting = true;
  if (!room.patientWaitingAt) room.patientWaitingAt = new Date();
  if (guestName && guestName.trim()) {
    room.activeGuestName = guestName.trim().slice(0, 60);
  }
  const now = Date.now();
  const shouldNotify = now - room.lastWaitingNotifiedAt >= NOTIFY_COOLDOWN_MS;
  if (shouldNotify) {
    room.lastWaitingNotifiedAt = now;
  }
  broadcastState(room);
  return { state: getVideoRoomSnapshot(appointmentId), shouldNotify };
}

export function markHostStarted(appointmentId: string, startedAt?: Date): {
  state: VideoRoomStateSnapshot;
  shouldNotify: boolean;
} {
  const room = getOrCreateRoom(appointmentId);
  const wasLive = room.hostStarted;
  room.hostStarted = true;
  room.endedAt = null;
  room.startedAt = startedAt ?? room.startedAt ?? new Date();
  const now = Date.now();
  const shouldNotify = !wasLive || now - room.lastStartedNotifiedAt >= NOTIFY_COOLDOWN_MS;
  if (shouldNotify) {
    room.lastStartedNotifiedAt = now;
  }
  broadcastState(room);
  maybeSignalReady(room);
  return { state: getVideoRoomSnapshot(appointmentId), shouldNotify };
}

export function markHostEnded(appointmentId: string, endedAt?: Date): VideoRoomStateSnapshot {
  const room = getOrCreateRoom(appointmentId);
  room.hostStarted = false;
  room.patientWaiting = false;
  room.patientWaitingAt = null;
  room.endedAt = endedAt ?? new Date();
  room.updatedAt = Date.now();
  const state = getVideoRoomSnapshot(appointmentId);
  sendJson(room.hostSocket, { type: "call-ended", state });
  sendJson(room.patientSocket, { type: "call-ended", state });
  return state;
}

export function isShareCodeRevoked(shareCode: string): boolean {
  return revokedShareCodes.has(shareCode);
}

export function revokeGuestShareCode(appointmentId: string, shareCode: string | null | undefined): void {
  if (shareCode) {
    revokedShareCodes.set(shareCode, Date.now());
  }
  const room = rooms.get(appointmentId);
  if (!room) return;
  if (shareCode && room.activeGuestShareCode === shareCode && room.patientSocket) {
    try {
      sendJson(room.patientSocket, { type: "share-revoked" });
      room.patientSocket.close(4003, "Guest share link revoked");
    } catch {
      // Ignore close errors
    }
    room.patientSocket = null;
    room.activeGuestShareCode = null;
    room.activeGuestName = null;
    broadcastState(room);
  }
}

export function signVideoRoomToken(claims: Omit<VideoRoomTokenClaims, "purpose">): string {
  const secret = getVideoTokenSecret();
  return jwt.sign(
    {
      purpose: "video_room",
      appointmentId: claims.appointmentId,
      userId: claims.userId,
      isHost: claims.isHost,
      ...(claims.displayName ? { displayName: claims.displayName.slice(0, 80) } : {}),
      ...(claims.isGuest ? { isGuest: true } : {}),
      ...(claims.shareCode ? { shareCode: claims.shareCode } : {}),
    },
    secret,
    { expiresIn: "3h" },
  );
}

export function verifyVideoRoomToken(token: string): VideoRoomTokenClaims | null {
  try {
    const decoded = jwt.verify(token, getVideoTokenSecret()) as Partial<VideoRoomTokenClaims>;
    if (
      decoded?.purpose !== "video_room" ||
      typeof decoded.appointmentId !== "string" ||
      !decoded.appointmentId ||
      typeof decoded.userId !== "string" ||
      !decoded.userId ||
      typeof decoded.isHost !== "boolean"
    ) {
      return null;
    }
    return decoded as VideoRoomTokenClaims;
  } catch {
    return null;
  }
}

export function setupVideoWS(server: Server): void {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_SIGNAL_BYTES });
  const aliveSockets = new WeakMap<WebSocket, boolean>();

  server.on("upgrade", (req, socket, head) => {
    const rawUrl = req.url ?? "";
    if (!rawUrl.startsWith("/ws/video")) return;

    let token = "";
    try {
      const parsed = new URL(rawUrl, "http://localhost");
      token = parsed.searchParams.get("token") ?? "";
    } catch {
      socket.write("HTTP/1.1 400 Bad Request\r\n\r\n");
      socket.destroy();
      return;
    }

    const claims = token ? verifyVideoRoomToken(token) : null;
    if (!claims || (claims.isGuest && (!claims.shareCode || isShareCodeRevoked(claims.shareCode)))) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket as any, head, (ws) => {
      wss.emit("connection", ws, claims);
    });
  });

  wss.on("connection", (ws: WebSocket, claims: VideoRoomTokenClaims) => {
    aliveSockets.set(ws, true);
    ws.on("pong", () => {
      aliveSockets.set(ws, true);
    });

    const room = getOrCreateRoom(claims.appointmentId);

    // Replace any stale tab socket for the same role cleanly.
    const existing = claims.isHost ? room.hostSocket : room.patientSocket;
    if (existing && existing !== ws && existing.readyState === WebSocket.OPEN) {
      try {
        existing.close(4000, "Replaced by newer connection");
      } catch {
        // Ignore close error
      }
    }

    if (claims.isHost) {
      room.hostSocket = ws;
    } else {
      room.patientSocket = ws;
      if (claims.isGuest) {
        room.activeGuestShareCode = claims.shareCode ?? null;
        room.activeGuestName = claims.displayName ? claims.displayName.slice(0, 60) : null;
      } else {
        room.activeGuestShareCode = null;
        room.activeGuestName = null;
      }
    }

    broadcastState(room);
    maybeSignalReady(room);

    ws.on("message", (raw) => {
      aliveSockets.set(ws, true);
      if (raw.toString().length > MAX_SIGNAL_BYTES) return;
      let msg: any;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      const type = String(msg?.type || "");

      if (type === "ping") {
        sendJson(ws, { type: "pong" });
        return;
      }

      if (type === "ready") {
        maybeSignalReady(room);
        return;
      }

      if (type === "request-ice-restart") {
        if (!claims.isHost && room.hostStarted) {
          sendJson(room.hostSocket, { type: "ice-restart-requested", force: Boolean(msg.force) });
        }
        return;
      }

      const target = claims.isHost ? room.patientSocket : room.hostSocket;

      if (type === "offer") {
        if (!claims.isHost || !room.hostStarted || !msg.sdp) return;
        sendJson(target, { type: "offer", sdp: msg.sdp });
        return;
      }

      if (type === "answer") {
        if (claims.isHost || !room.hostStarted || !msg.sdp) return;
        sendJson(target, { type: "answer", sdp: msg.sdp });
        return;
      }

      if (type === "ice-candidate") {
        if (!room.hostStarted || !msg.candidate) return;
        sendJson(target, { type: "ice-candidate", candidate: msg.candidate });
        return;
      }

      if (type === "media-state") {
        sendJson(target, {
          type: "media-state",
          micOn: Boolean(msg.micOn),
          camOn: Boolean(msg.camOn),
        });
      }
    });

    const cleanup = () => {
      if (claims.isHost && room.hostSocket === ws) {
        room.hostSocket = null;
        broadcastState(room);
      } else if (!claims.isHost && room.patientSocket === ws) {
        room.patientSocket = null;
        if (claims.isGuest) {
          room.activeGuestShareCode = null;
          room.activeGuestName = null;
        }
        broadcastState(room);
      }
    };

    ws.on("close", cleanup);
    ws.on("error", cleanup);
  });

  // Server-side WebSocket ping sweep to drop dead mobile sockets behind proxies.
  setInterval(() => {
    for (const client of wss.clients) {
      if (aliveSockets.get(client) === false) {
        try {
          client.terminate();
        } catch {
          // Ignore terminate error
        }
        continue;
      }
      aliveSockets.set(client, false);
      try {
        client.ping();
      } catch {
        // Ignore broken socket
      }
    }
  }, 25_000).unref();

  // Periodic cleanup of idle rooms with no sockets attached.
  setInterval(() => {
    const now = Date.now();
    for (const [key, room] of rooms) {
      const hasHost = room.hostSocket && room.hostSocket.readyState === WebSocket.OPEN;
      const hasPatient = room.patientSocket && room.patientSocket.readyState === WebSocket.OPEN;
      if (!hasHost && !hasPatient && now - room.updatedAt > ROOM_IDLE_TTL_MS) {
        rooms.delete(key);
      }
    }
    for (const [code, ts] of revokedShareCodes) {
      if (now - ts > 6 * 60 * 60 * 1000) revokedShareCodes.delete(code);
    }
  }, 15 * 60_000).unref();

  console.log("[video] /ws/video WebRTC signaling & waiting-room server ready");
}
