import { useState, useEffect, useRef, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { localizePersonName } from "@shared/display-localization";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Video, VideoOff, Mic, MicOff, PhoneOff,
  Maximize2, Minimize2, Shield, Loader2, ExternalLink, Copy, Check,
  AlertCircle, Monitor, MonitorOff, Bell, Clock, Users, RefreshCw,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { formatTime } from "@/lib/datetime";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";

interface TelehealthRoomProps {
  appointmentId: string;
  providerName?: string;
  patientName?: string;
  scheduledAt?: string;
  onLeave?: () => void;
}

interface VideoRoomState {
  appointmentId: string;
  status: "idle" | "waiting" | "live" | "ended";
  hostStarted: boolean;
  hostPresent: boolean;
  patientPresent: boolean;
  patientWaiting: boolean;
  patientWaitingAt: string | null;
  startedAt: string | null;
  endedAt: string | null;
  updatedAt: number;
}

interface VideoSessionPayload {
  provider: string;
  roomName: string | null;
  roomUrl: string;
  joinUrl: string;
  displayName?: string;
  peerName?: string;
  isHost?: boolean;
  wsToken?: string;
  iceServers?: RTCIceServer[];
  state?: VideoRoomState;
}

function isSafeHttpsUrl(raw: string | null | undefined): boolean {
  if (!raw) return false;
  try {
    return new URL(raw).protocol === "https:";
  } catch {
    return false;
  }
}

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function playSoftChime() {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(587.33, ctx.currentTime);
    osc.frequency.setValueAtTime(880, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.45);
    osc.onended = () => ctx.close().catch(() => {});
  } catch {
    // Autoplay policy may block chime; safe to ignore.
  }
}

export function TelehealthRoom({
  appointmentId,
  providerName,
  patientName,
  scheduledAt,
  onLeave,
}: TelehealthRoomProps) {
  const { t, i18n } = useTranslation();
  const { toast } = useToast();
  const activeLng = (i18n.language || "en").split("-")[0];

  const [session, setSession] = useState<VideoSessionPayload | null>(null);
  const [roomState, setRoomState] = useState<VideoRoomState | null>(null);
  const [initializing, setInitializing] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mediaError, setMediaError] = useState<string | null>(null);

  const [phase, setPhase] = useState<"lobby" | "waiting" | "live" | "ended">("lobby");
  const [connState, setConnState] = useState<"waiting_peer" | "connecting" | "connected" | "reconnecting">("waiting_peer");
  const [remoteConnected, setRemoteConnected] = useState(false);
  const [remoteMedia, setRemoteMedia] = useState({ micOn: true, camOn: true });
  const [camOn, setCamOn] = useState(true);
  const [micOn, setMicOn] = useState(true);
  const [screenSharing, setScreenSharing] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [waitingNotified, setWaitingNotified] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const localVideoRef = useRef<HTMLVideoElement>(null);
  const previewVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);

  const localStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const pingTimerRef = useRef<number | null>(null);
  const iceQueueRef = useRef<RTCIceCandidateInit[]>([]);
  const phaseRef = useRef<"lobby" | "waiting" | "live" | "ended">("lobby");
  const sessionRef = useRef<VideoSessionPayload | null>(null);
  const camOnRef = useRef(true);
  const micOnRef = useRef(true);
  const chimePlayedRef = useRef(false);

  useEffect(() => { phaseRef.current = phase; }, [phase]);
  useEffect(() => { sessionRef.current = session; }, [session]);
  useEffect(() => { camOnRef.current = camOn; }, [camOn]);
  useEffect(() => { micOnRef.current = micOn; }, [micOn]);

  const attachLocalPreview = useCallback(() => {
    const stream = localStreamRef.current;
    if (previewVideoRef.current && previewVideoRef.current.srcObject !== stream) {
      previewVideoRef.current.srcObject = stream;
    }
    if (localVideoRef.current && localVideoRef.current.srcObject !== stream) {
      localVideoRef.current.srcObject = stream;
    }
  }, []);

  useEffect(() => {
    attachLocalPreview();
  }, [phase, camOn, attachLocalPreview]);

  useEffect(() => {
    const handler = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", handler);
    return () => document.removeEventListener("fullscreenchange", handler);
  }, []);

  // Call duration timer while live & connected
  useEffect(() => {
    if (phase !== "live") {
      setElapsedSec(0);
      return;
    }
    const id = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [phase]);

  const stopScreenShare = useCallback(async () => {
    const screen = screenStreamRef.current;
    if (screen) {
      screen.getTracks().forEach((tr) => tr.stop());
      screenStreamRef.current = null;
    }
    const camTrack = localStreamRef.current?.getVideoTracks()[0] ?? null;
    const sender = pcRef.current?.getSenders().find((s) => s.track?.kind === "video");
    if (sender && camTrack) {
      await sender.replaceTrack(camTrack).catch(() => {});
    }
    setScreenSharing(false);
  }, []);

  const closePeerConnection = useCallback(() => {
    iceQueueRef.current = [];
    if (pcRef.current) {
      try {
        pcRef.current.onicecandidate = null;
        pcRef.current.ontrack = null;
        pcRef.current.onconnectionstatechange = null;
        pcRef.current.close();
      } catch {
        // Ignore close error
      }
      pcRef.current = null;
    }
    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = null;
    }
    remoteStreamRef.current = null;
    setRemoteConnected(false);
  }, []);

  const closeWebSocket = useCallback(() => {
    if (pingTimerRef.current) {
      window.clearInterval(pingTimerRef.current);
      pingTimerRef.current = null;
    }
    if (wsRef.current) {
      try {
        wsRef.current.onopen = null;
        wsRef.current.onmessage = null;
        wsRef.current.onclose = null;
        wsRef.current.onerror = null;
        wsRef.current.close();
      } catch {
        // Ignore close error
      }
      wsRef.current = null;
    }
  }, []);

  const stopLocalMedia = useCallback(() => {
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((tr) => tr.stop());
      screenStreamRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((tr) => tr.stop());
      localStreamRef.current = null;
    }
    if (previewVideoRef.current) previewVideoRef.current.srcObject = null;
    if (localVideoRef.current) localVideoRef.current.srcObject = null;
    setScreenSharing(false);
  }, []);

  const sendSignal = useCallback((payload: unknown) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify(payload));
      } catch {
        // Ignore broken pipe
      }
    }
  }, []);

  const acquireLocalMedia = useCallback(async (wantVideo: boolean, wantAudio: boolean) => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setMediaError(t("telehealth.media_unsupported", "Your browser does not support camera/microphone access over this connection."));
      return null;
    }
    setMediaError(null);
    if (localStreamRef.current) {
      localStreamRef.current.getAudioTracks().forEach((tr) => { tr.enabled = wantAudio; });
      localStreamRef.current.getVideoTracks().forEach((tr) => { tr.enabled = wantVideo; });
      attachLocalPreview();
      return localStreamRef.current;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
        video: wantVideo ? { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" } : false,
      });
      stream.getAudioTracks().forEach((tr) => { tr.enabled = wantAudio; });
      stream.getVideoTracks().forEach((tr) => { tr.enabled = wantVideo; });
      localStreamRef.current = stream;
      attachLocalPreview();
      return stream;
    } catch {
      // Fallback: try audio-only if camera failed/denied or missing
      try {
        const audioOnly = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        audioOnly.getAudioTracks().forEach((tr) => { tr.enabled = wantAudio; });
        localStreamRef.current = audioOnly;
        setCamOn(false);
        setMediaError(t("telehealth.audio_only_fallback", "Camera unavailable — connected with microphone only."));
        return audioOnly;
      } catch {
        setMediaError(
          t(
            "telehealth.permission_denied",
            "Camera and microphone access is blocked. Please allow permissions in your browser address bar and try again.",
          ),
        );
        return null;
      }
    }
  }, [attachLocalPreview, t]);

  const flushIceQueue = useCallback(async (pc: RTCPeerConnection) => {
    while (iceQueueRef.current.length > 0) {
      const candidate = iceQueueRef.current.shift()!;
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {
        // Ignore stale ICE candidate errors
      }
    }
  }, []);

  const ensurePeerConnection = useCallback(() => {
    if (pcRef.current) return pcRef.current;
    const iceServers = sessionRef.current?.iceServers?.length
      ? sessionRef.current.iceServers
      : [{ urls: "stun:stun.l.google.com:19302" }, { urls: "stun:stun.cloudflare.com:3478" }];

    const pc = new RTCPeerConnection({ iceServers });
    pcRef.current = pc;

    const local = localStreamRef.current;
    if (local) {
      local.getTracks().forEach((track) => {
        pc.addTrack(track, local);
      });
    }

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        sendSignal({ type: "ice-candidate", candidate: ev.candidate.toJSON() });
      }
    };

    pc.ontrack = (ev) => {
      const stream = ev.streams[0] || (() => {
        if (!remoteStreamRef.current) remoteStreamRef.current = new MediaStream();
        remoteStreamRef.current.addTrack(ev.track);
        return remoteStreamRef.current;
      })();
      remoteStreamRef.current = stream;
      if (remoteVideoRef.current) {
        remoteVideoRef.current.srcObject = stream;
        remoteVideoRef.current.play().catch(() => {});
      }
      setRemoteConnected(true);
      setConnState("connected");
    };

    pc.onconnectionstatechange = () => {
      const s = pc.connectionState;
      if (s === "connected") {
        setConnState("connected");
        setRemoteConnected(true);
      } else if (s === "connecting") {
        setConnState("connecting");
      } else if (s === "disconnected" || s === "failed") {
        setConnState("reconnecting");
        if (s === "failed" && sessionRef.current?.isHost) {
          pc.createOffer({ iceRestart: true })
            .then(async (offer) => {
              await pc.setLocalDescription(offer);
              sendSignal({ type: "offer", sdp: offer });
            })
            .catch(() => {});
        }
      } else if (s === "closed") {
        setRemoteConnected(false);
      }
    };

    return pc;
  }, [sendSignal]);

  const startOffer = useCallback(async () => {
    if (!sessionRef.current?.isHost) return;
    setConnState("connecting");
    closePeerConnection();
    const pc = ensurePeerConnection();
    try {
      const offer = await pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: true });
      await pc.setLocalDescription(offer);
      sendSignal({ type: "offer", sdp: offer });
      sendSignal({ type: "media-state", micOn: micOnRef.current, camOn: camOnRef.current });
    } catch (err) {
      console.warn("[video] offer error", err);
    }
  }, [closePeerConnection, ensurePeerConnection, sendSignal]);

  const enterLiveCall = useCallback(async (sess: VideoSessionPayload) => {
    await acquireLocalMedia(camOnRef.current, micOnRef.current);
    setPhase("live");
    setConnState("waiting_peer");
    attachLocalPreview();
    if (!sess.isHost) {
      sendSignal({ type: "ready" });
    }
  }, [acquireLocalMedia, attachLocalPreview, sendSignal]);

  const connectSignaling = useCallback((sess: VideoSessionPayload) => {
    if (!sess.wsToken || sess.provider !== "webrtc") return;
    if (wsRef.current && (wsRef.current.readyState === WebSocket.OPEN || wsRef.current.readyState === WebSocket.CONNECTING)) {
      return;
    }
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const url = `${proto}//${window.location.host}/ws/video?token=${encodeURIComponent(sess.wsToken)}`;
    const ws = new WebSocket(url);
    wsRef.current = ws;

    ws.onopen = () => {
      if (pingTimerRef.current) window.clearInterval(pingTimerRef.current);
      pingTimerRef.current = window.setInterval(() => {
        sendSignal({ type: "ping" });
      }, 25_000);
      if (phaseRef.current === "live") {
        sendSignal({ type: "ready" });
      }
    };

    ws.onmessage = async (ev) => {
      let msg: any;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }

      if (msg.type === "state" && msg.state) {
        const nextState = msg.state as VideoRoomState;
        setRoomState(nextState);

        // Notify host visually if member just entered the waiting room
        if (sess.isHost && nextState.patientWaiting && !chimePlayedRef.current) {
          chimePlayedRef.current = true;
          playSoftChime();
          toast({
            title: t("telehealth.member_waiting_title", "Client is waiting"),
            description: t("telehealth.member_waiting_desc", "Your client has entered the waiting room and is ready to begin."),
          });
        }

        // Auto-admit waiting member the exact moment provider starts
        if (!sess.isHost && nextState.hostStarted && phaseRef.current === "waiting") {
          playSoftChime();
          toast({
            title: t("telehealth.call_started_title", "Consultation started"),
            description: t("telehealth.call_started_desc", "Connecting you to your provider now."),
          });
          enterLiveCall(sess);
        }
        return;
      }

      if (msg.type === "peer-ready" && sess.isHost && phaseRef.current === "live") {
        await startOffer();
        return;
      }

      if (msg.type === "offer" && !sess.isHost && phaseRef.current === "live" && msg.sdp) {
        setConnState("connecting");
        closePeerConnection();
        const pc = ensurePeerConnection();
        try {
          await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
          await flushIceQueue(pc);
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          sendSignal({ type: "answer", sdp: answer });
          sendSignal({ type: "media-state", micOn: micOnRef.current, camOn: camOnRef.current });
        } catch (err) {
          console.warn("[video] answer error", err);
        }
        return;
      }

      if (msg.type === "answer" && sess.isHost && pcRef.current && msg.sdp) {
        try {
          await pcRef.current.setRemoteDescription(new RTCSessionDescription(msg.sdp));
          await flushIceQueue(pcRef.current);
        } catch (err) {
          console.warn("[video] setRemoteDescription(answer) error", err);
        }
        return;
      }

      if (msg.type === "ice-candidate" && msg.candidate) {
        const pc = pcRef.current;
        if (pc && pc.remoteDescription) {
          try {
            await pc.addIceCandidate(new RTCIceCandidate(msg.candidate));
          } catch {
            // Ignore stale candidate
          }
        } else {
          iceQueueRef.current.push(msg.candidate);
        }
        return;
      }

      if (msg.type === "media-state") {
        setRemoteMedia({ micOn: Boolean(msg.micOn), camOn: Boolean(msg.camOn) });
        return;
      }

      if (msg.type === "call-ended") {
        if (msg.state) setRoomState(msg.state);
        closePeerConnection();
        stopLocalMedia();
        setPhase("ended");
        toast({
          title: t("telehealth.call_ended_title", "Consultation ended"),
          description: t("telehealth.call_ended_desc", "The video consultation has ended."),
        });
      }
    };

    ws.onclose = () => {
      if (pingTimerRef.current) {
        window.clearInterval(pingTimerRef.current);
        pingTimerRef.current = null;
      }
      wsRef.current = null;
    };
  }, [closePeerConnection, enterLiveCall, ensurePeerConnection, flushIceQueue, sendSignal, startOffer, stopLocalMedia, t, toast]);

  const loadRoom = useCallback(async () => {
    setInitializing(true);
    setError(null);
    try {
      const res = await apiRequest("GET", `/api/video/room/${encodeURIComponent(appointmentId)}`);
      const data = (await res.json()) as VideoSessionPayload;
      setSession(data);
      if (data.state) {
        setRoomState(data.state);
        if (data.state.patientWaiting) setWaitingNotified(true);
      }
      if (data.provider === "webrtc") {
        connectSignaling(data);
      }
    } catch (e: any) {
      setError(e?.message || t("telehealth.join_failed", "Could not load the video room."));
    } finally {
      setInitializing(false);
    }
  }, [appointmentId, connectSignaling, t]);

  useEffect(() => {
    loadRoom();
    return () => {
      closePeerConnection();
      closeWebSocket();
      stopLocalMedia();
    };
  }, [loadRoom, closePeerConnection, closeWebSocket, stopLocalMedia]);

  // Fallback HTTP status poll every 4s while in lobby/waiting (covers proxies dropping WS)
  useEffect(() => {
    if (!session || session.provider !== "webrtc" || phase === "live" || phase === "ended") return;
    const id = window.setInterval(async () => {
      try {
        const res = await fetch(`/api/video/status/${encodeURIComponent(appointmentId)}`, {
          credentials: "include",
        });
        if (!res.ok) return;
        const j = await res.json();
        const next = j?.state as VideoRoomState | undefined;
        if (!next) return;
        setRoomState(next);
        if (!session.isHost && next.hostStarted && phaseRef.current === "waiting") {
          playSoftChime();
          enterLiveCall(session);
        }
      } catch {
        // Ignore transient poll errors
      }
    }, 4000);
    return () => window.clearInterval(id);
  }, [appointmentId, enterLiveCall, phase, session]);

  // Actions
  const handleEnablePreview = async () => {
    await acquireLocalMedia(camOn, micOn);
  };

  const handleHostStart = async () => {
    if (!session) return;
    setActionLoading(true);
    setError(null);
    try {
      await acquireLocalMedia(camOn, micOn);
      const res = await apiRequest("POST", `/api/video/start/${encodeURIComponent(appointmentId)}`, {});
      const data = await res.json();
      if (data?.state) setRoomState(data.state);
      connectSignaling(session);
      setPhase("live");
      setConnState(data?.state?.patientPresent ? "connecting" : "waiting_peer");
      if (data?.notified) {
        toast({
          title: t("telehealth.member_notified_title", "Client notified"),
          description: t("telehealth.member_notified_desc", "Your client has been notified that the video consultation is live."),
        });
      }
      if (data?.state?.patientPresent) {
        window.setTimeout(() => { startOffer(); }, 350);
      }
    } catch (e: any) {
      setError(e?.message || t("telehealth.start_failed", "Could not start the video consultation."));
    } finally {
      setActionLoading(false);
    }
  };

  const handleMemberJoinWaiting = async () => {
    if (!session) return;
    setActionLoading(true);
    setError(null);
    try {
      await acquireLocalMedia(camOn, micOn);
      connectSignaling(session);
      const res = await apiRequest("POST", `/api/video/waiting/${encodeURIComponent(appointmentId)}`, {});
      const data = await res.json();
      if (data?.state) setRoomState(data.state);
      setWaitingNotified(true);
      if (data?.state?.hostStarted) {
        await enterLiveCall(session);
      } else {
        setPhase("waiting");
        if (data?.notified) {
          toast({
            title: t("telehealth.provider_notified_title", "Provider notified"),
            description: t("telehealth.provider_notified_desc", "We let your provider know you're ready in the waiting room."),
          });
        }
      }
    } catch (e: any) {
      setError(e?.message || t("telehealth.waiting_failed", "Could not enter the waiting room."));
    } finally {
      setActionLoading(false);
    }
  };

  const handleMemberJoinLive = async () => {
    if (!session) return;
    setActionLoading(true);
    try {
      connectSignaling(session);
      await enterLiveCall(session);
    } finally {
      setActionLoading(false);
    }
  };

  const handleToggleMic = () => {
    const next = !micOn;
    setMicOn(next);
    localStreamRef.current?.getAudioTracks().forEach((tr) => { tr.enabled = next; });
    sendSignal({ type: "media-state", micOn: next, camOn: camOnRef.current });
  };

  const handleToggleCam = () => {
    const next = !camOn;
    setCamOn(next);
    localStreamRef.current?.getVideoTracks().forEach((tr) => { tr.enabled = next; });
    sendSignal({ type: "media-state", micOn: micOnRef.current, camOn: next });
  };

  const handleToggleScreenShare = async () => {
    if (screenSharing) {
      await stopScreenShare();
      return;
    }
    if (!navigator.mediaDevices?.getDisplayMedia) {
      toast({ title: t("telehealth.screenshare_unsupported", "Screen sharing is not supported in this browser."), variant: "destructive" });
      return;
    }
    try {
      const screen = await navigator.mediaDevices.getDisplayMedia({ video: true });
      const screenTrack = screen.getVideoTracks()[0];
      screenStreamRef.current = screen;
      const sender = pcRef.current?.getSenders().find((s) => s.track?.kind === "video");
      if (sender) {
        await sender.replaceTrack(screenTrack);
      }
      screenTrack.onended = () => { stopScreenShare(); };
      setScreenSharing(true);
    } catch {
      // User cancelled picker
    }
  };

  const handleLeave = () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    closePeerConnection();
    stopLocalMedia();
    setPhase("lobby");
    onLeave?.();
  };

  const handleEndForAll = async () => {
    setActionLoading(true);
    try {
      await apiRequest("POST", `/api/video/end/${encodeURIComponent(appointmentId)}`, {});
    } catch {
      // Continue cleanup cleanly
    } finally {
      setActionLoading(false);
    }
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    closePeerConnection();
    stopLocalMedia();
    setPhase("ended");
    onLeave?.();
  };

  const toggleFullscreen = () => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  };

  const copyMeetingLink = async () => {
    const link = `${window.location.origin}/appointments/${appointmentId}#video`;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      toast({ title: t("telehealth.link_copied", "Consultation link copied") });
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast({ title: t("telehealth.copy_failed", "Could not copy link"), variant: "destructive" });
    }
  };

  const rawOtherName = session?.isHost
    ? (session.peerName || patientName)
    : (session?.peerName || providerName);
  const otherPerson = rawOtherName ? localizePersonName(rawOtherName, activeLng) : t("telehealth.participant", "Participant");

  // Loading state
  if (initializing) {
    return (
      <Card className="border-primary/20">
        <CardContent className="p-8 flex items-center justify-center gap-3 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin text-primary" />
          <span className="text-sm">{t("telehealth.loading_room", "Preparing video consultation room…")}</span>
        </CardContent>
      </Card>
    );
  }

  // Optional external provider mode (Daily.co or custom self-hosted Jitsi)
  if (session && session.provider !== "webrtc" && isSafeHttpsUrl(session.joinUrl || session.roomUrl)) {
    const targetUrl = session.joinUrl || session.roomUrl;
    return (
      <Card className="overflow-hidden border-primary/30" ref={containerRef}>
        <div className="bg-slate-900 text-white px-4 py-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs min-w-0">
            <Video className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
            <span className="truncate font-medium">{otherPerson}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <Button variant="ghost" size="sm" className="h-7 text-xs text-slate-300 hover:text-white gap-1" asChild>
              <a href={targetUrl} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="h-3.5 w-3.5" />
                {t("telehealth.open_in_tab", "Open in tab")}
              </a>
            </Button>
            <Button variant="ghost" size="icon" className="h-7 w-7 text-slate-300 hover:text-white" onClick={toggleFullscreen}>
              {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            </Button>
          </div>
        </div>
        <div className={cn("relative bg-slate-950", isFullscreen ? "h-[calc(100vh-52px)]" : "aspect-video")}>
          <iframe
            src={targetUrl}
            title={t("telehealth.title", "Video Consultation")}
            allow="camera; microphone; fullscreen; display-capture; autoplay"
            className="w-full h-full border-0"
          />
        </div>
      </Card>
    );
  }

  // Live WebRTC Consultation UI
  if (phase === "live" && session) {
    return (
      <Card className="overflow-hidden border-emerald-500/40 shadow-lg" ref={containerRef}>
        <div className="bg-slate-900 text-white px-4 py-2.5 flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-400 animate-pulse shrink-0" />
            <span className="text-sm font-medium truncate">{otherPerson}</span>
            <Badge variant="outline" className="text-[11px] border-slate-700 text-slate-200 font-mono">
              {formatDuration(elapsedSec)}
            </Badge>
            <span className="text-xs text-slate-400 hidden sm:inline">
              {connState === "connected"
                ? t("telehealth.connected", "Connected")
                : connState === "connecting"
                  ? t("telehealth.connecting", "Connecting…")
                  : connState === "reconnecting"
                    ? t("telehealth.reconnecting", "Reconnecting…")
                    : session.isHost
                      ? t("telehealth.waiting_for_client", "Waiting for client to join…")
                      : t("telehealth.waiting_for_provider", "Connecting to provider…")}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <Button variant="ghost" size="sm" className="h-7 px-2 text-xs text-slate-300 hover:text-white gap-1" onClick={copyMeetingLink}>
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">{t("telehealth.copy_link", "Copy")}</span>
            </Button>
            <Button variant="ghost" size="icon" className="h-7 w-7 text-slate-300 hover:text-white" onClick={toggleFullscreen}>
              {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            </Button>
          </div>
        </div>

        <div className={cn("relative bg-slate-950 overflow-hidden", isFullscreen ? "h-[calc(100vh-116px)]" : "aspect-video min-h-[320px]")}>
          <video
            ref={remoteVideoRef}
            autoPlay
            playsInline
            className={cn("w-full h-full object-cover", !remoteConnected || !remoteMedia.camOn ? "opacity-0" : "opacity-100")}
          />

          {(!remoteConnected || !remoteMedia.camOn) && (
            <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-200 gap-3 px-6 text-center">
              <div className="h-20 w-20 rounded-full bg-slate-800 border border-slate-700 flex items-center justify-center text-2xl font-bold">
                {(otherPerson || "?").slice(0, 1).toUpperCase()}
              </div>
              <p className="font-medium text-base">{otherPerson}</p>
              <p className="text-xs text-slate-400 max-w-sm">
                {!remoteConnected
                  ? session.isHost
                    ? t("telehealth.host_waiting_peer_hint", "Your client has been notified and can join now. Their video will appear here automatically.")
                    : t("telehealth.member_connecting_hint", "Connecting your encrypted video stream with your provider…")
                  : t("telehealth.peer_camera_off", "Camera is turned off")}
              </p>
              {!remoteConnected && (
                <Loader2 className="h-5 w-5 animate-spin text-emerald-400 mt-1" />
              )}
            </div>
          )}

          {remoteConnected && !remoteMedia.micOn && (
            <div className="absolute top-3 left-3 bg-slate-900/80 text-white text-xs px-2.5 py-1 rounded-full flex items-center gap-1.5">
              <MicOff className="h-3 w-3 text-rose-400" />
              {t("telehealth.muted", "Muted")}
            </div>
          )}

          {/* Local PiP preview */}
          <div className="absolute bottom-3 right-3 w-32 sm:w-44 aspect-video rounded-xl overflow-hidden border border-white/20 bg-slate-900 shadow-xl">
            <video
              ref={localVideoRef}
              autoPlay
              playsInline
              muted
              className={cn("w-full h-full object-cover", !screenSharing && "scale-x-[-1]", !camOn && "opacity-0")}
            />
            {!camOn && (
              <div className="absolute inset-0 flex items-center justify-center text-slate-400 text-xs gap-1">
                <VideoOff className="h-4 w-4" />
              </div>
            )}
          </div>
        </div>

        {mediaError && (
          <div className="px-4 py-2 bg-amber-50 dark:bg-amber-950/30 border-t border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-200 flex items-center gap-2">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            <span>{mediaError}</span>
          </div>
        )}

        <div className="bg-slate-900 px-4 py-3 flex items-center justify-center gap-2.5 flex-wrap">
          <Button
            type="button"
            variant={micOn ? "secondary" : "destructive"}
            size="sm"
            className="rounded-full h-10 px-4 gap-1.5"
            onClick={handleToggleMic}
            data-testid="button-toggle-mic"
          >
            {micOn ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
            <span className="hidden sm:inline">{micOn ? t("telehealth.mute", "Mute") : t("telehealth.unmute", "Unmute")}</span>
          </Button>
          <Button
            type="button"
            variant={camOn ? "secondary" : "destructive"}
            size="sm"
            className="rounded-full h-10 px-4 gap-1.5"
            onClick={handleToggleCam}
            data-testid="button-toggle-cam"
          >
            {camOn ? <Video className="h-4 w-4" /> : <VideoOff className="h-4 w-4" />}
            <span className="hidden sm:inline">{camOn ? t("telehealth.stop_video", "Camera") : t("telehealth.start_video", "Camera off")}</span>
          </Button>
          <Button
            type="button"
            variant={screenSharing ? "default" : "secondary"}
            size="sm"
            className="rounded-full h-10 px-4 gap-1.5"
            onClick={handleToggleScreenShare}
            data-testid="button-toggle-screen"
          >
            {screenSharing ? <MonitorOff className="h-4 w-4" /> : <Monitor className="h-4 w-4" />}
            <span className="hidden sm:inline">{screenSharing ? t("telehealth.stop_share", "Stop share") : t("telehealth.share_screen", "Share")}</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="rounded-full h-10 px-4 border-slate-600 text-white hover:bg-slate-800"
            onClick={handleLeave}
            data-testid="button-leave-video"
          >
            {t("telehealth.leave", "Leave")}
          </Button>
          {session.isHost && (
            <Button
              type="button"
              variant="destructive"
              size="sm"
              className="rounded-full h-10 px-4 gap-1.5"
              onClick={handleEndForAll}
              disabled={actionLoading}
              data-testid="button-end-video"
            >
              <PhoneOff className="h-4 w-4" />
              {t("telehealth.end_for_all", "End call")}
            </Button>
          )}
        </div>
      </Card>
    );
  }

  // Lobby / Waiting Room / Ended states
  const isHost = Boolean(session?.isHost);
  const hostStarted = Boolean(roomState?.hostStarted);
  const patientWaiting = Boolean(roomState?.patientWaiting || roomState?.patientPresent);

  return (
    <Card className="border-primary/20 overflow-hidden" ref={containerRef}>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <Video className="h-5 w-5 text-primary" />
            <CardTitle className="text-base">{t("telehealth.title", "Video Consultation")}</CardTitle>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {isHost && patientWaiting && !hostStarted && (
              <Badge className="bg-amber-500 hover:bg-amber-600 text-white gap-1 animate-pulse">
                <Bell className="h-3 w-3" />
                {t("telehealth.client_waiting_badge", "Client waiting")}
              </Badge>
            )}
            {hostStarted && phase !== "ended" && (
              <Badge className="bg-emerald-600 hover:bg-emerald-700 text-white gap-1">
                <span className="h-1.5 w-1.5 rounded-full bg-white animate-pulse" />
                {t("telehealth.live_badge", "Live now")}
              </Badge>
            )}
            <Badge variant="outline" className="text-xs text-emerald-700 border-emerald-300 dark:text-emerald-400">
              <Shield className="h-3 w-3 mr-1" />
              {t("telehealth.encrypted", "Private & Encrypted")}
            </Badge>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {/* Local preview frame */}
        <div className="relative rounded-xl bg-slate-900 overflow-hidden aspect-video max-h-64 flex items-center justify-center">
          <video
            ref={previewVideoRef}
            autoPlay
            playsInline
            muted
            className={cn("w-full h-full object-cover scale-x-[-1]", (!localStreamRef.current || !camOn) && "opacity-0")}
          />
          {(!localStreamRef.current || !camOn) && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-slate-300 px-4 text-center">
              <div className="h-14 w-14 rounded-full bg-slate-800 border border-slate-700 flex items-center justify-center">
                {phase === "waiting" ? (
                  <Clock className="h-7 w-7 text-amber-400" />
                ) : hostStarted ? (
                  <Video className="h-7 w-7 text-emerald-400" />
                ) : (
                  <Users className="h-7 w-7 text-slate-400" />
                )}
              </div>
              <p className="text-sm font-medium">{otherPerson}</p>
              {scheduledAt && (
                <p className="text-xs text-slate-400">
                  {t("telehealth.scheduled_at", "Scheduled")}: {formatTime(scheduledAt)}
                </p>
              )}
              {!localStreamRef.current && phase !== "ended" && (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="mt-1 h-7 text-xs gap-1"
                  onClick={handleEnablePreview}
                >
                  <Video className="h-3 w-3" />
                  {t("telehealth.test_camera", "Test camera & mic")}
                </Button>
              )}
            </div>
          )}

          {phase !== "ended" && (
            <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex gap-2">
              <Button
                type="button"
                variant={micOn ? "secondary" : "destructive"}
                size="icon"
                className="rounded-full h-9 w-9 shadow-md"
                onClick={handleToggleMic}
                aria-label={micOn ? t("telehealth.mute", "Mute") : t("telehealth.unmute", "Unmute")}
              >
                {micOn ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
              </Button>
              <Button
                type="button"
                variant={camOn ? "secondary" : "destructive"}
                size="icon"
                className="rounded-full h-9 w-9 shadow-md"
                onClick={handleToggleCam}
                aria-label={camOn ? t("telehealth.stop_video", "Camera") : t("telehealth.start_video", "Camera off")}
              >
                {camOn ? <Video className="h-4 w-4" /> : <VideoOff className="h-4 w-4" />}
              </Button>
            </div>
          )}
        </div>

        {/* Status guidance banner */}
        {phase === "ended" && (
          <div className="rounded-lg border border-border bg-muted/40 p-3 text-sm text-center space-y-2">
            <p className="font-medium">{t("telehealth.session_ended_msg", "This video consultation has ended.")}</p>
            {isHost && (
              <Button size="sm" variant="outline" onClick={handleHostStart} disabled={actionLoading} className="gap-1.5">
                <RefreshCw className="h-3.5 w-3.5" />
                {t("telehealth.restart_call", "Restart consultation")}
              </Button>
            )}
          </div>
        )}

        {phase === "waiting" && !isHost && (
          <div className="rounded-lg border border-amber-300/70 bg-amber-50 dark:bg-amber-950/30 p-3.5 flex items-start gap-3">
            <Loader2 className="h-5 w-5 animate-spin text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="text-sm space-y-1">
              <p className="font-semibold text-amber-900 dark:text-amber-200">
                {t("telehealth.in_waiting_room", "You're in the waiting room")}
              </p>
              <p className="text-xs text-amber-800/90 dark:text-amber-300/90">
                {t(
                  "telehealth.waiting_auto_connect",
                  "Your provider has been notified that you're ready. You will be connected automatically as soon as they start the consultation.",
                )}
              </p>
            </div>
          </div>
        )}

        {isHost && patientWaiting && !hostStarted && phase !== "ended" && (
          <div className="rounded-lg border border-emerald-300/80 bg-emerald-50 dark:bg-emerald-950/30 p-3 text-sm flex items-center gap-2.5 text-emerald-900 dark:text-emerald-200">
            <Bell className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>
              <strong>{otherPerson}</strong>{" "}
              {t("telehealth.host_patient_waiting_msg", "is waiting in the room and ready to start.")}
            </span>
          </div>
        )}

        {!isHost && !hostStarted && phase === "lobby" && (
          <p className="text-xs text-muted-foreground text-center">
            {t(
              "telehealth.member_wait_info",
              "Your provider must start the consultation first. Click below to join the waiting room and notify them you're ready.",
            )}
          </p>
        )}

        {mediaError && (
          <div className="rounded-md bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 px-3 py-2 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{mediaError}</span>
          </div>
        )}

        {error && (
          <div className="rounded-md bg-destructive/10 border border-destructive/20 px-3 py-2 text-xs text-destructive flex items-start gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {/* Primary role-based CTA */}
        {phase !== "ended" && (
          <div className="flex flex-col sm:flex-row gap-2">
            {isHost ? (
              <Button
                className="flex-1 gap-2"
                size="lg"
                onClick={handleHostStart}
                disabled={actionLoading}
                data-testid="button-start-video"
              >
                {actionLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Video className="h-4 w-4" />}
                {hostStarted
                  ? t("telehealth.rejoin_live", "Rejoin live consultation")
                  : t("telehealth.start_consultation", "Start consultation")}
              </Button>
            ) : hostStarted ? (
              <Button
                className="flex-1 gap-2 bg-emerald-600 hover:bg-emerald-700 text-white"
                size="lg"
                onClick={handleMemberJoinLive}
                disabled={actionLoading}
                data-testid="button-join-video"
              >
                {actionLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Video className="h-4 w-4" />}
                {t("telehealth.join_live_now", "Join live consultation")}
              </Button>
            ) : (
              <Button
                className="flex-1 gap-2"
                size="lg"
                variant={phase === "waiting" ? "outline" : "default"}
                onClick={handleMemberJoinWaiting}
                disabled={actionLoading}
                data-testid="button-join-waiting"
              >
                {actionLoading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Bell className="h-4 w-4" />
                )}
                {waitingNotified && phase === "waiting"
                  ? t("telehealth.notify_provider_again", "Notify provider again")
                  : t("telehealth.im_ready_notify", "I'm ready — Join waiting room")}
              </Button>
            )}

            <Button
              type="button"
              variant="outline"
              size="lg"
              onClick={copyMeetingLink}
              className="gap-1.5"
              data-testid="button-copy-video-link"
            >
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              <span className="hidden sm:inline">{t("telehealth.copy_link", "Copy link")}</span>
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
