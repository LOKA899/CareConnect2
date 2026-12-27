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
  SwitchCamera, Volume2, Wifi, WifiOff, Share2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { formatTime } from "@/lib/datetime";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { ShareVideoLinkDialog } from "./ShareVideoLinkDialog";

export interface VideoRoomState {
  appointmentId: string;
  status: "idle" | "waiting" | "live" | "ended";
  hostStarted: boolean;
  hostPresent: boolean;
  patientPresent: boolean;
  patientWaiting: boolean;
  patientWaitingAt: string | null;
  activeGuestName?: string | null;
  startedAt: string | null;
  endedAt: string | null;
  updatedAt: number;
}

export interface VideoSessionPayload {
  provider: string;
  roomName: string | null;
  roomUrl: string;
  joinUrl: string;
  displayName?: string;
  peerName?: string;
  isHost?: boolean;
  isGuest?: boolean;
  shareCode?: string;
  wsToken?: string;
  iceServers?: RTCIceServer[];
  iceTransportPolicy?: "all" | "relay";
  turnConfigured?: boolean;
  turnProvider?: "cloudflare" | "metered" | "static" | "none";
  state?: VideoRoomState;
}

type NetworkQuality = "unknown" | "good" | "fair" | "poor";
type VideoQualityTier = "high" | "medium" | "low";

const VIDEO_BITRATE_PROFILES: Record<
  VideoQualityTier,
  { maxBitrate: number; maxFramerate: number; scaleResolutionDownBy: number }
> = {
  high:   { maxBitrate: 1_200_000, maxFramerate: 24, scaleResolutionDownBy: 1 },
  medium: { maxBitrate:   550_000, maxFramerate: 20, scaleResolutionDownBy: 1.5 },
  low:    { maxBitrate:   200_000, maxFramerate: 15, scaleResolutionDownBy: 3 },
};

const TIER_ORDER: VideoQualityTier[] = ["high", "medium", "low"];

interface TelehealthRoomProps {
  appointmentId: string;
  providerName?: string;
  patientName?: string;
  scheduledAt?: string;
  guestContext?: {
    shareCode: string;
    session: VideoSessionPayload;
  };
  onLeave?: () => void;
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
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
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

function isMobileViewport(): boolean {
  if (typeof window === "undefined") return false;
  return window.innerWidth < 640;
}

export function TelehealthRoom({
  appointmentId,
  providerName,
  patientName,
  scheduledAt,
  guestContext,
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
  const [wsConnected, setWsConnected] = useState(false);
  const [remoteConnected, setRemoteConnected] = useState(false);
  const [remoteMedia, setRemoteMedia] = useState({ micOn: true, camOn: true });
  const [camOn, setCamOn] = useState(true);
  const [micOn, setMicOn] = useState(true);
  const [facingMode, setFacingMode] = useState<"user" | "environment">("user");
  const [hasMultipleCameras, setHasMultipleCameras] = useState(false);
  const [hasLocalMedia, setHasLocalMedia] = useState(false);
  const [screenSharing, setScreenSharing] = useState(false);
  const [canScreenShare, setCanScreenShare] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [mobileExpanded, setMobileExpanded] = useState(false);
  const [needsTapToPlay, setNeedsTapToPlay] = useState(false);
  const [slowConnectHint, setSlowConnectHint] = useState(false);
  const [copied, setCopied] = useState(false);
  const [shareDialogOpen, setShareDialogOpen] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [waitingNotified, setWaitingNotified] = useState(false);
  const [netQuality, setNetQuality] = useState<NetworkQuality>("unknown");
  const [qualityTier, setQualityTier] = useState<VideoQualityTier>(() =>
    isMobileViewport() ? "medium" : "high",
  );
  const [netStats, setNetStats] = useState<{
    rttMs: number | null;
    lossPct: number | null;
    relayed: boolean;
  }>({ rttMs: null, lossPct: null, relayed: false });
  const [weakNetworkPrompt, setWeakNetworkPrompt] = useState(false);
  const [autoAudioOnly, setAutoAudioOnly] = useState(false);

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
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef(0);
  const disconnectRecoveryTimerRef = useRef<number | null>(null);
  const wakeLockRef = useRef<any>(null);
  const makingOfferRef = useRef(false);
  const intentionalCloseRef = useRef(false);
  const mountedRef = useRef(true);
  const iceQueueRef = useRef<RTCIceCandidateInit[]>([]);
  const phaseRef = useRef<"lobby" | "waiting" | "live" | "ended">("lobby");
  const sessionRef = useRef<VideoSessionPayload | null>(null);
  const camOnRef = useRef(true);
  const micOnRef = useRef(true);
  const facingModeRef = useRef<"user" | "environment">("user");
  const chimePlayedRef = useRef(false);
  const statsTimerRef = useRef<number | null>(null);
  const prevPacketsRef = useRef<{ sent: number; lost: number; ts: number } | null>(null);
  const badStreakRef = useRef(0);
  const goodStreakRef = useRef(0);
  const qualityTierRef = useRef<VideoQualityTier>(isMobileViewport() ? "medium" : "high");
  const screenSharingRef = useRef(false);

  useEffect(() => { phaseRef.current = phase; }, [phase]);
  useEffect(() => { sessionRef.current = session; }, [session]);
  useEffect(() => { camOnRef.current = camOn; }, [camOn]);
  useEffect(() => { micOnRef.current = micOn; }, [micOn]);
  useEffect(() => { qualityTierRef.current = qualityTier; }, [qualityTier]);
  useEffect(() => { screenSharingRef.current = screenSharing; }, [screenSharing]);
  useEffect(() => { facingModeRef.current = facingMode; }, [facingMode]);

  // Detect screen-share capability & camera count (mobile vs desktop UX).
  useEffect(() => {
    const mobile = isMobileViewport();
    setCanScreenShare(
      !mobile &&
      typeof navigator !== "undefined" &&
      Boolean(navigator.mediaDevices?.getDisplayMedia),
    );
    if (typeof navigator !== "undefined" && navigator.mediaDevices?.enumerateDevices) {
      navigator.mediaDevices.enumerateDevices()
        .then((devices) => {
          if (!mountedRef.current) return;
          const cams = devices.filter((d) => d.kind === "videoinput");
          setHasMultipleCameras(cams.length > 1 || mobile);
        })
        .catch(() => {
          if (mountedRef.current && mobile) setHasMultipleCameras(true);
        });
    } else if (mobile) {
      setHasMultipleCameras(true);
    }
  }, []);

  // Re-attach local & remote video streams across layout/fullscreen/expand transitions.
  const attachLocalPreview = useCallback(() => {
    const stream = screenStreamRef.current || localStreamRef.current;
    if (previewVideoRef.current && previewVideoRef.current.srcObject !== stream) {
      previewVideoRef.current.srcObject = stream;
      previewVideoRef.current.play().catch(() => {});
    }
    if (localVideoRef.current && localVideoRef.current.srcObject !== stream) {
      localVideoRef.current.srcObject = stream;
      localVideoRef.current.play().catch(() => {});
    }
  }, []);

  const attachRemoteVideo = useCallback(() => {
    const stream = remoteStreamRef.current;
    const el = remoteVideoRef.current;
    if (!el || !stream) return;
    if (el.srcObject !== stream) {
      el.srcObject = stream;
    }
    const p = el.play();
    if (p && typeof p.then === "function") {
      p.then(() => {
        if (mountedRef.current) setNeedsTapToPlay(false);
      }).catch(() => {
        if (mountedRef.current) setNeedsTapToPlay(true);
      });
    }
  }, []);

  useEffect(() => {
    attachLocalPreview();
    attachRemoteVideo();
  }, [phase, camOn, remoteConnected, isFullscreen, mobileExpanded, attachLocalPreview, attachRemoteVideo]);

  useEffect(() => {
    const handler = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", handler);
    return () => document.removeEventListener("fullscreenchange", handler);
  }, []);

  // Lock body scroll while expanded full-screen overlay is active on mobile.
  useEffect(() => {
    if (!mobileExpanded || phase !== "live") return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [mobileExpanded, phase]);

  // Keep mobile screen awake during live consultation (Screen Wake Lock API).
  useEffect(() => {
    if (phase !== "live") {
      wakeLockRef.current?.release?.().catch(() => {});
      wakeLockRef.current = null;
      return;
    }
    let cancelled = false;
    const requestLock = async () => {
      try {
        const wl = (navigator as any).wakeLock;
        if (!wl?.request || cancelled) return;
        const sentinel = await wl.request("screen");
        if (cancelled) {
          sentinel?.release?.().catch(() => {});
          return;
        }
        wakeLockRef.current = sentinel;
      } catch {
        // Unsupported or blocked; safe to ignore.
      }
    };
    requestLock();
    const onVis = () => {
      if (document.visibilityState === "visible" && phaseRef.current === "live") {
        requestLock();
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVis);
      wakeLockRef.current?.release?.().catch(() => {});
      wakeLockRef.current = null;
    };
  }, [phase]);

  // Call duration timer while live
  useEffect(() => {
    if (phase !== "live") {
      setElapsedSec(0);
      return;
    }
    const id = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [phase]);

  // Show helpful cellular/NAT hint if connecting drags beyond 15 seconds.
  useEffect(() => {
    if (phase !== "live" || connState === "connected") {
      setSlowConnectHint(false);
      return;
    }
    const id = window.setTimeout(() => {
      if (phaseRef.current === "live") setSlowConnectHint(true);
    }, 15_000);
    return () => window.clearTimeout(id);
  }, [phase, connState]);

  const clearRecoveryTimers = useCallback(() => {
    if (disconnectRecoveryTimerRef.current) {
      window.clearTimeout(disconnectRecoveryTimerRef.current);
      disconnectRecoveryTimerRef.current = null;
    }
  }, []);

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
    screenSharingRef.current = false;
    attachLocalPreview();
    const pc = pcRef.current;
    if (pc && pc.connectionState !== "closed") {
      const profile = VIDEO_BITRATE_PROFILES[qualityTierRef.current];
      const videoSender = pc.getSenders().find((s) => s.track?.kind === "video");
      if (videoSender) {
        try {
          const params = videoSender.getParameters();
          if (params.encodings?.length) {
            params.encodings[0].maxBitrate = profile.maxBitrate;
            params.encodings[0].maxFramerate = profile.maxFramerate;
            params.encodings[0].scaleResolutionDownBy = profile.scaleResolutionDownBy;
            params.degradationPreference = "maintain-framerate";
            videoSender.setParameters(params).catch(() => {});
          }
        } catch {
          // Browser may reject encoding parameter updates mid-transition
        }
      }
    }
  }, [attachLocalPreview]);

  const closePeerConnection = useCallback(() => {
    clearRecoveryTimers();
    iceQueueRef.current = [];
    makingOfferRef.current = false;
    if (pcRef.current) {
      try {
        pcRef.current.onicecandidate = null;
        pcRef.current.ontrack = null;
        pcRef.current.onconnectionstatechange = null;
        pcRef.current.oniceconnectionstatechange = null;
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
    if (statsTimerRef.current) {
      window.clearInterval(statsTimerRef.current);
      statsTimerRef.current = null;
    }
    prevPacketsRef.current = null;
    badStreakRef.current = 0;
    goodStreakRef.current = 0;
    setNetQuality("unknown");
    setNetStats({ rttMs: null, lossPct: null, relayed: false });
    setWeakNetworkPrompt(false);
    setRemoteConnected(false);
    setNeedsTapToPlay(false);
  }, [clearRecoveryTimers]);

  const closeWebSocket = useCallback(() => {
    intentionalCloseRef.current = true;
    if (reconnectTimerRef.current) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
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
    setWsConnected(false);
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
    setHasLocalMedia(false);
  }, []);

  const sendSignal = useCallback((payload: unknown): boolean => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify(payload));
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }, []);

  // Apply adaptive encoding parameters (bitrate cap, framerate, downscale) to active senders.
  const applyAdaptiveEncoding = useCallback((tier: VideoQualityTier) => {
    const pc = pcRef.current;
    if (!pc || pc.connectionState === "closed") return;
    const isSharing = screenSharingRef.current;
    const profile = VIDEO_BITRATE_PROFILES[tier];
    for (const sender of pc.getSenders()) {
      if (!sender.track) continue;
      try {
        const params = sender.getParameters();
        if (!params.encodings || params.encodings.length === 0) {
          params.encodings = [{}];
        }
        if (sender.track.kind === "video") {
          if (isSharing) {
            params.encodings[0].maxBitrate = 1_500_000;
            params.encodings[0].maxFramerate = 15;
            params.encodings[0].scaleResolutionDownBy = 1;
            params.degradationPreference = "maintain-resolution";
          } else {
            params.encodings[0].maxBitrate = profile.maxBitrate;
            params.encodings[0].maxFramerate = profile.maxFramerate;
            params.encodings[0].scaleResolutionDownBy = profile.scaleResolutionDownBy;
            params.degradationPreference = "maintain-framerate";
          }
          sender.setParameters(params).catch(() => {});
        } else if (sender.track.kind === "audio") {
          params.encodings[0].maxBitrate = 48_000;
          sender.setParameters(params).catch(() => {});
        }
      } catch {
        // Older browsers / Safari may ignore unsupported encoding keys
      }
    }
  }, []);

  // Poll RTCPeerConnection.getStats() every 2.5s while live to monitor RTT, packet loss,
  // and relay path, and step video quality smoothly with hysteresis.
  useEffect(() => {
    if (phase !== "live" || !remoteConnected) {
      if (statsTimerRef.current) {
        window.clearInterval(statsTimerRef.current);
        statsTimerRef.current = null;
      }
      prevPacketsRef.current = null;
      return;
    }

    const sampleStats = async () => {
      const pc = pcRef.current;
      if (!pc || pc.connectionState === "closed") return;
      try {
        const report = await pc.getStats();
        let rttMs: number | null = null;
        let relayed = false;
        let totalSent = 0;
        let totalLost = 0;
        let selectedLocalId: string | null = null;

        report.forEach((stat: any) => {
          if (stat.type === "candidate-pair" && (stat.nominated || stat.state === "succeeded")) {
            if (typeof stat.currentRoundTripTime === "number") {
              rttMs = Math.round(stat.currentRoundTripTime * 1000);
            }
            if (typeof stat.localCandidateId === "string") {
              selectedLocalId = stat.localCandidateId;
            }
          }
          if (stat.type === "outbound-rtp" && stat.kind === "video") {
            if (typeof stat.packetsSent === "number") totalSent += stat.packetsSent;
          }
          if (stat.type === "remote-inbound-rtp" && stat.kind === "video") {
            if (typeof stat.packetsLost === "number") totalLost += Math.max(0, stat.packetsLost);
            if (rttMs === null && typeof stat.roundTripTime === "number") {
              rttMs = Math.round(stat.roundTripTime * 1000);
            }
          }
        });

        if (selectedLocalId) {
          const localCand: any = report.get(selectedLocalId);
          if (localCand?.candidateType === "relay") relayed = true;
        }

        const now = Date.now();
        let lossPct: number | null = null;
        if (prevPacketsRef.current && totalSent > prevPacketsRef.current.sent) {
          const dSent = totalSent - prevPacketsRef.current.sent;
          const dLost = Math.max(0, totalLost - prevPacketsRef.current.lost);
          const denom = dSent + dLost;
          lossPct = denom > 0 ? Math.min(100, Math.round((dLost / denom) * 1000) / 10) : 0;
        }
        prevPacketsRef.current = { sent: totalSent, lost: totalLost, ts: now };

        let quality: NetworkQuality = "good";
        if ((rttMs !== null && rttMs >= 320) || (lossPct !== null && lossPct >= 7)) {
          quality = "poor";
        } else if ((rttMs !== null && rttMs >= 160) || (lossPct !== null && lossPct >= 2.5)) {
          quality = "fair";
        }

        if (!mountedRef.current) return;
        setNetQuality(quality);
        setNetStats({ rttMs, lossPct, relayed });

        // Adaptive bitrate ladder (only when camera video is active and not screen sharing)
        if (!camOnRef.current || screenSharingRef.current) {
          badStreakRef.current = 0;
          goodStreakRef.current = 0;
          return;
        }

        const curIdx = TIER_ORDER.indexOf(qualityTierRef.current);
        if (quality === "poor") {
          badStreakRef.current += 1;
          goodStreakRef.current = 0;
          if (badStreakRef.current >= 2) {
            badStreakRef.current = 0;
            if (curIdx < TIER_ORDER.length - 1) {
              const nextTier = TIER_ORDER[curIdx + 1];
              qualityTierRef.current = nextTier;
              setQualityTier(nextTier);
              applyAdaptiveEncoding(nextTier);
            } else {
              // Already on lowest video tier and still poor — offer audio-only fallback
              setWeakNetworkPrompt(true);
            }
          }
        } else if (quality === "good") {
          goodStreakRef.current += 1;
          badStreakRef.current = 0;
          setWeakNetworkPrompt(false);
          if (goodStreakRef.current >= 4 && curIdx > 0) {
            goodStreakRef.current = 0;
            const nextTier = TIER_ORDER[curIdx - 1];
            qualityTierRef.current = nextTier;
            setQualityTier(nextTier);
            applyAdaptiveEncoding(nextTier);
          }
        } else {
          badStreakRef.current = 0;
          goodStreakRef.current = 0;
        }
      } catch {
        // Ignore transient getStats errors during ICE restart
      }
    };

    sampleStats();
    statsTimerRef.current = window.setInterval(sampleStats, 2500);
    return () => {
      if (statsTimerRef.current) {
        window.clearInterval(statsTimerRef.current);
        statsTimerRef.current = null;
      }
    };
  }, [phase, remoteConnected, applyAdaptiveEncoding]);

  // Hot-sync local tracks onto an existing RTCPeerConnection so granting
  // permissions late or flipping cameras updates the live call seamlessly.
  const syncTracksToPeerConnection = useCallback((stream: MediaStream) => {
    const pc = pcRef.current;
    if (!pc || pc.connectionState === "closed") return;
    const senders = pc.getSenders();
    for (const track of stream.getTracks()) {
      const existingSender = senders.find((s) => s.track?.kind === track.kind);
      if (existingSender) {
        if (existingSender.track !== track) {
          existingSender.replaceTrack(track).catch(() => {});
        }
      } else {
        try {
          pc.addTrack(track, stream);
        } catch {
          // Ignore duplicate track errors
        }
      }
    }
    applyAdaptiveEncoding(qualityTierRef.current);
  }, [applyAdaptiveEncoding]);

  const acquireLocalMedia = useCallback(async (
    wantVideo: boolean,
    wantAudio: boolean,
    desiredFacing?: "user" | "environment",
  ) => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setMediaError(t("telehealth.media_unsupported", "Your browser does not support camera/microphone access over this connection."));
      return null;
    }
    setMediaError(null);
    if (localStreamRef.current && !desiredFacing) {
      localStreamRef.current.getAudioTracks().forEach((tr) => { tr.enabled = wantAudio; });
      localStreamRef.current.getVideoTracks().forEach((tr) => { tr.enabled = wantVideo; });
      attachLocalPreview();
      syncTracksToPeerConnection(localStreamRef.current);
      setHasLocalMedia(true);
      return localStreamRef.current;
    }
    const targetFacing = desiredFacing ?? facingModeRef.current;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: wantVideo
          ? {
              width: { ideal: isMobileViewport() ? 640 : 1280, max: 1280 },
              height: { ideal: isMobileViewport() ? 480 : 720, max: 720 },
              frameRate: { ideal: 24, max: 30 },
              facingMode: targetFacing,
            }
          : false,
      });
      stream.getAudioTracks().forEach((tr) => { tr.enabled = wantAudio; });
      stream.getVideoTracks().forEach((tr) => { tr.enabled = wantVideo; });
      if (localStreamRef.current && desiredFacing) {
        localStreamRef.current.getTracks().forEach((tr) => tr.stop());
      }
      localStreamRef.current = stream;
      setHasLocalMedia(true);
      attachLocalPreview();
      syncTracksToPeerConnection(stream);
      return stream;
    } catch {
      if (desiredFacing) {
        toast({
          title: t("telehealth.switch_cam_failed", "Could not switch camera"),
          variant: "destructive",
        });
        return localStreamRef.current;
      }
      // Fallback: try audio-only if camera failed/denied or missing
      try {
        const audioOnly = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          video: false,
        });
        audioOnly.getAudioTracks().forEach((tr) => { tr.enabled = wantAudio; });
        localStreamRef.current = audioOnly;
        setCamOn(false);
        setHasLocalMedia(true);
        syncTracksToPeerConnection(audioOnly);
        setMediaError(t("telehealth.audio_only_fallback", "Camera unavailable — connected with microphone only."));
        return audioOnly;
      } catch {
        setMediaError(
          t(
            "telehealth.permission_denied",
            "Camera and microphone access is blocked. Please allow permissions in your browser settings and try again.",
          ),
        );
        return null;
      }
    }
  }, [attachLocalPreview, syncTracksToPeerConnection, t, toast]);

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

  const triggerOffer = useCallback(async (opts?: { iceRestart?: boolean; forceRecreate?: boolean }) => {
    if (!sessionRef.current?.isHost || phaseRef.current !== "live") return;
    if (makingOfferRef.current && !opts?.forceRecreate) return;

    if (opts?.forceRecreate) {
      closePeerConnection();
    }

    let pc = pcRef.current;
    if (!pc || pc.connectionState === "closed") {
      // Build inline inside helper via callback below — see ensurePeerConnectionRef
      pc = ensurePeerConnectionRef.current();
    }
    if (!pc) return;

    if (localStreamRef.current) {
      syncTracksToPeerConnection(localStreamRef.current);
    }

    try {
      makingOfferRef.current = true;
      setConnState(opts?.iceRestart ? "reconnecting" : "connecting");
      const offer = await pc.createOffer({
        offerToReceiveAudio: true,
        offerToReceiveVideo: true,
        iceRestart: Boolean(opts?.iceRestart),
      });
      await pc.setLocalDescription(offer);
      sendSignal({ type: "offer", sdp: offer });
      sendSignal({ type: "media-state", micOn: micOnRef.current, camOn: camOnRef.current });
    } catch (err) {
      console.warn("[video] offer error", err);
    } finally {
      makingOfferRef.current = false;
    }
  }, [closePeerConnection, sendSignal, syncTracksToPeerConnection]);

  const ensurePeerConnectionRef = useRef<() => RTCPeerConnection>(() => {
    throw new Error("RTCPeerConnection factory not initialized");
  });

  const handleLinkStateChange = useCallback((state: string) => {
    if (state === "connected" || state === "completed") {
      clearRecoveryTimers();
      setConnState("connected");
      setRemoteConnected(true);
      attachRemoteVideo();
      return;
    }
    if (state === "checking" || state === "connecting") {
      setConnState("connecting");
      return;
    }
    if (state === "disconnected") {
      setConnState("reconnecting");
      // Debounce transient Wi-Fi/cellular jitter before triggering ICE restart.
      if (!disconnectRecoveryTimerRef.current) {
        disconnectRecoveryTimerRef.current = window.setTimeout(() => {
          disconnectRecoveryTimerRef.current = null;
          if (phaseRef.current !== "live") return;
          if (sessionRef.current?.isHost) {
            triggerOffer({ iceRestart: true });
          } else {
            sendSignal({ type: "request-ice-restart" });
          }
        }, 3000);
      }
      return;
    }
    if (state === "failed") {
      clearRecoveryTimers();
      setConnState("reconnecting");
      if (sessionRef.current?.isHost) {
        triggerOffer({ iceRestart: true });
      } else {
        sendSignal({ type: "request-ice-restart", force: true });
      }
      return;
    }
    if (state === "closed") {
      clearRecoveryTimers();
      setRemoteConnected(false);
    }
  }, [attachRemoteVideo, clearRecoveryTimers, sendSignal, triggerOffer]);

  const ensurePeerConnection = useCallback(() => {
    if (pcRef.current && pcRef.current.connectionState !== "closed") {
      return pcRef.current;
    }
    const iceServers = sessionRef.current?.iceServers?.length
      ? sessionRef.current.iceServers
      : [{ urls: "stun:stun.l.google.com:19302" }, { urls: "stun:stun.cloudflare.com:3478" }];

    const pc = new RTCPeerConnection({
      iceServers,
      iceCandidatePoolSize: 4,
      iceTransportPolicy: sessionRef.current?.iceTransportPolicy ?? "all",
    });
    pcRef.current = pc;

    const local = screenStreamRef.current || localStreamRef.current;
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
      setRemoteConnected(true);
      setConnState("connected");
      clearRecoveryTimers();
      applyAdaptiveEncoding(qualityTierRef.current);
      attachRemoteVideo();
    };

    // Listen to BOTH connectionState and iceConnectionState (Safari iOS fires iceConnectionState reliably).
    pc.onconnectionstatechange = () => handleLinkStateChange(pc.connectionState);
    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === "connected" || pc.iceConnectionState === "completed" || pc.iceConnectionState === "disconnected" || pc.iceConnectionState === "failed") {
        handleLinkStateChange(pc.iceConnectionState);
      }
    };

    return pc;
  }, [applyAdaptiveEncoding, attachRemoteVideo, clearRecoveryTimers, handleLinkStateChange, sendSignal]);

  ensurePeerConnectionRef.current = ensurePeerConnection;

  const enterLiveCall = useCallback(async (sess: VideoSessionPayload) => {
    await acquireLocalMedia(camOnRef.current, micOnRef.current);
    setPhase("live");
    setConnState("waiting_peer");
    if (isMobileViewport()) {
      setMobileExpanded(true);
    }
    attachLocalPreview();
    if (!sess.isHost) {
      sendSignal({ type: "ready" });
    }
  }, [acquireLocalMedia, attachLocalPreview, sendSignal]);

  const connectSignalingRef = useRef<(sess: VideoSessionPayload, force?: boolean) => void>(() => {});

  const connectSignaling = useCallback((sess: VideoSessionPayload, force = false) => {
    if (!sess.wsToken || sess.provider !== "webrtc") return;
    if (
      !force &&
      wsRef.current &&
      (wsRef.current.readyState === WebSocket.OPEN || wsRef.current.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    intentionalCloseRef.current = false;
    if (reconnectTimerRef.current) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }

    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const url = `${proto}//${window.location.host}/ws/video?token=${encodeURIComponent(sess.wsToken)}`;
    const ws = new WebSocket(url);
    wsRef.current = ws;

    ws.onopen = () => {
      if (!mountedRef.current) return;
      reconnectAttemptRef.current = 0;
      setWsConnected(true);
      if (pingTimerRef.current) window.clearInterval(pingTimerRef.current);
      pingTimerRef.current = window.setInterval(() => {
        sendSignal({ type: "ping" });
      }, 20_000);
      if (phaseRef.current === "live") {
        sendSignal({ type: "media-state", micOn: micOnRef.current, camOn: camOnRef.current });
        if (sess.isHost) {
          const pc = pcRef.current;
          if (!pc || pc.connectionState === "failed" || pc.connectionState === "disconnected") {
            triggerOffer({ iceRestart: true });
          } else {
            sendSignal({ type: "ready" });
          }
        } else {
          sendSignal({ type: "ready" });
        }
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

        if (sess.isHost && nextState.patientWaiting && !chimePlayedRef.current) {
          chimePlayedRef.current = true;
          playSoftChime();
          toast({
            title: t("telehealth.member_waiting_title", "Client is waiting"),
            description: t("telehealth.member_waiting_desc", "Your client has entered the waiting room and is ready to begin."),
          });
        }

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
        const pc = pcRef.current;
        if (pc && pc.connectionState === "connected") {
          sendSignal({ type: "media-state", micOn: micOnRef.current, camOn: camOnRef.current });
          return;
        }
        await triggerOffer({ iceRestart: Boolean(pc && pc.remoteDescription) });
        return;
      }

      if (msg.type === "ice-restart-requested" && sess.isHost && phaseRef.current === "live") {
        await triggerOffer({ iceRestart: true, forceRecreate: Boolean(msg.force) });
        return;
      }

      if (msg.type === "offer" && !sess.isHost && phaseRef.current === "live" && msg.sdp) {
        setConnState("connecting");
        const pc = ensurePeerConnection();
        try {
          if (pc.signalingState === "have-local-offer") {
            await pc.setLocalDescription({ type: "rollback" } as RTCSessionDescriptionInit).catch(() => {});
          }
          await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
          await flushIceQueue(pc);
          if (localStreamRef.current) {
            syncTracksToPeerConnection(localStreamRef.current);
          }
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          sendSignal({ type: "answer", sdp: answer });
          sendSignal({ type: "media-state", micOn: micOnRef.current, camOn: camOnRef.current });
        } catch (err) {
          console.warn("[video] answer error, rebuilding connection", err);
          closePeerConnection();
          const retryPc = ensurePeerConnection();
          try {
            await retryPc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
            await flushIceQueue(retryPc);
            const answer = await retryPc.createAnswer();
            await retryPc.setLocalDescription(answer);
            sendSignal({ type: "answer", sdp: answer });
          } catch {
            // Will retry on next reconnect/ICE restart
          }
        }
        return;
      }

      if (msg.type === "answer" && sess.isHost && pcRef.current && msg.sdp) {
        try {
          if (pcRef.current.signalingState === "have-local-offer") {
            await pcRef.current.setRemoteDescription(new RTCSessionDescription(msg.sdp));
            await flushIceQueue(pcRef.current);
          }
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

      if (msg.type === "share-revoked") {
        closePeerConnection();
        closeWebSocket();
        stopLocalMedia();
        setMobileExpanded(false);
        setPhase("ended");
        setError(t("telehealth.share_revoked_live", "This guest invite link has been revoked by the host."));
        toast({
          title: t("telehealth.share_revoked", "Guest link revoked"),
          description: t("telehealth.share_revoked_live", "This guest invite link has been revoked by the host."),
          variant: "destructive",
        });
        return;
      }

      if (msg.type === "call-ended") {
        if (msg.state) setRoomState(msg.state);
        closePeerConnection();
        stopLocalMedia();
        setMobileExpanded(false);
        setPhase("ended");
        toast({
          title: t("telehealth.call_ended_title", "Consultation ended"),
          description: t("telehealth.call_ended_desc", "The video consultation has ended."),
        });
      }
    };

    ws.onclose = (ev) => {
      if (pingTimerRef.current) {
        window.clearInterval(pingTimerRef.current);
        pingTimerRef.current = null;
      }
      if (wsRef.current === ws) {
        wsRef.current = null;
      }
      setWsConnected(false);

      // Do not reconnect if we intentionally closed, were revoked, or a newer tab replaced this socket.
      if (
        intentionalCloseRef.current ||
        !mountedRef.current ||
        ev.code === 4000 ||
        ev.code === 4003 ||
        phaseRef.current === "ended"
      ) {
        return;
      }

      const delay = Math.min(1000 * Math.pow(2, reconnectAttemptRef.current), 10_000);
      reconnectAttemptRef.current += 1;
      if (phaseRef.current === "live") {
        setConnState("reconnecting");
      }
      reconnectTimerRef.current = window.setTimeout(() => {
        if (mountedRef.current && sessionRef.current && !intentionalCloseRef.current) {
          connectSignalingRef.current(sessionRef.current, true);
        }
      }, delay);
    };

    ws.onerror = () => {
      // onclose fires right after and handles backoff reconnect.
    };
  }, [closePeerConnection, enterLiveCall, ensurePeerConnection, flushIceQueue, sendSignal, stopLocalMedia, syncTracksToPeerConnection, t, toast, triggerOffer]);

  connectSignalingRef.current = connectSignaling;

  // Recover signaling & media immediately when returning from background or network switch on mobile.
  useEffect(() => {
    const handleOnlineOrVisible = () => {
      if (document.visibilityState === "hidden") return;
      const sess = sessionRef.current;
      if (!sess || sess.provider !== "webrtc" || phaseRef.current === "ended") return;
      if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
        reconnectAttemptRef.current = 0;
        connectSignalingRef.current(sess, true);
      } else if (phaseRef.current === "live") {
        const pc = pcRef.current;
        if (!pc || pc.connectionState === "failed" || pc.connectionState === "disconnected") {
          if (sess.isHost) {
            triggerOffer({ iceRestart: true });
          } else {
            sendSignal({ type: "request-ice-restart" });
          }
        }
      }
      attachRemoteVideo();
    };
    window.addEventListener("online", handleOnlineOrVisible);
    document.addEventListener("visibilitychange", handleOnlineOrVisible);
    return () => {
      window.removeEventListener("online", handleOnlineOrVisible);
      document.removeEventListener("visibilitychange", handleOnlineOrVisible);
    };
  }, [attachRemoteVideo, sendSignal, triggerOffer]);

  const loadRoom = useCallback(async () => {
    setInitializing(true);
    setError(null);
    if (guestContext?.session) {
      const data = guestContext.session;
      setSession(data);
      if (data.state) {
        setRoomState(data.state);
        if (data.state.patientWaiting) setWaitingNotified(true);
      }
      if (data.provider === "webrtc") {
        connectSignaling(data);
      }
      setInitializing(false);
      return;
    }
    try {
      const res = await apiRequest("GET", `/api/video/room/${encodeURIComponent(appointmentId)}`);
      const data = (await res.json()) as VideoSessionPayload;
      if (!mountedRef.current) return;
      setSession(data);
      if (data.state) {
        setRoomState(data.state);
        if (data.state.patientWaiting) setWaitingNotified(true);
      }
      if (data.provider === "webrtc") {
        connectSignaling(data);
      }
    } catch (e: any) {
      if (!mountedRef.current) return;
      setError(e?.message || t("telehealth.join_failed", "Could not load the video room."));
    } finally {
      if (mountedRef.current) setInitializing(false);
    }
  }, [appointmentId, connectSignaling, guestContext, t]);

  useEffect(() => {
    mountedRef.current = true;
    loadRoom();
    return () => {
      mountedRef.current = false;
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
        const res = guestContext?.shareCode && session.wsToken
          ? await fetch(`/api/video/guest/${encodeURIComponent(guestContext.shareCode)}/status`, {
              headers: { Authorization: `Bearer ${session.wsToken}` },
            })
          : await fetch(`/api/video/status/${encodeURIComponent(appointmentId)}`, {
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
  }, [appointmentId, enterLiveCall, guestContext, phase, session]);

  // Actions
  const handleEnablePreview = async () => {
    await acquireLocalMedia(camOn, micOn);
  };

  const handleManualReconnect = async () => {
    const sess = sessionRef.current;
    if (!sess) return;
    setSlowConnectHint(false);
    setConnState("reconnecting");
    reconnectAttemptRef.current = 0;
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
      connectSignaling(sess, true);
    }
    if (sess.isHost) {
      await triggerOffer({ iceRestart: true, forceRecreate: true });
    } else {
      sendSignal({ type: "request-ice-restart", force: true });
      sendSignal({ type: "ready" });
    }
    attachRemoteVideo();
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
      if (isMobileViewport()) setMobileExpanded(true);
      setConnState(data?.state?.patientPresent ? "connecting" : "waiting_peer");
      if (data?.notified) {
        toast({
          title: t("telehealth.member_notified_title", "Client notified"),
          description: t("telehealth.member_notified_desc", "Your client has been notified that the video consultation is live."),
        });
      }
      // Server emits `peer-ready` on /api/video/start when patientPresent is true;
      // only send an offer manually if no negotiation is already in flight.
      if (data?.state?.patientPresent && !pcRef.current && !makingOfferRef.current) {
        window.setTimeout(() => {
          if (phaseRef.current === "live" && (!pcRef.current || pcRef.current.connectionState !== "connected")) {
            triggerOffer();
          }
        }, 500);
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
      const res = guestContext?.shareCode && session.wsToken
        ? await fetch(`/api/video/guest/${encodeURIComponent(guestContext.shareCode)}/waiting`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${session.wsToken}`,
            },
            body: JSON.stringify({}),
          })
        : await apiRequest("POST", `/api/video/waiting/${encodeURIComponent(appointmentId)}`, {});
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody?.message || t("telehealth.waiting_failed", "Could not enter the waiting room."));
      }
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
    if (next) {
      setAutoAudioOnly(false);
      setWeakNetworkPrompt(false);
    }
    localStreamRef.current?.getVideoTracks().forEach((tr) => { tr.enabled = next; });
    sendSignal({ type: "media-state", micOn: micOnRef.current, camOn: next });
  };

  const handleSwitchToAudioOnly = () => {
    setCamOn(false);
    setAutoAudioOnly(true);
    setWeakNetworkPrompt(false);
    localStreamRef.current?.getVideoTracks().forEach((tr) => { tr.enabled = false; });
    sendSignal({ type: "media-state", micOn: micOnRef.current, camOn: false });
    toast({
      title: t("telehealth.audio_mode_enabled", "Audio-only mode enabled"),
      description: t("telehealth.audio_mode_enabled_desc", "Video paused to keep your audio clear on a weak connection."),
    });
  };

  const handleSwitchCamera = async () => {
    const nextFacing = facingModeRef.current === "user" ? "environment" : "user";
    setFacingMode(nextFacing);
    setCamOn(true);
    await acquireLocalMedia(true, micOnRef.current, nextFacing);
    sendSignal({ type: "media-state", micOn: micOnRef.current, camOn: true });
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
      screenSharingRef.current = true;
      applyAdaptiveEncoding(qualityTierRef.current);
      attachLocalPreview();
    } catch {
      // User cancelled picker
    }
  };

  const handleTapToPlay = () => {
    const el = remoteVideoRef.current;
    if (!el) return;
    el.play()
      .then(() => setNeedsTapToPlay(false))
      .catch(() => {});
  };

  const handleLeave = () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    setMobileExpanded(false);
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
    setMobileExpanded(false);
    closePeerConnection();
    stopLocalMedia();
    setPhase("ended");
    onLeave?.();
  };

  const toggleExpandOrFullscreen = () => {
    if (isMobileViewport()) {
      setMobileExpanded((prev) => !prev);
      return;
    }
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

  const isGuestMode = Boolean(guestContext || session?.isGuest);
  const rawOtherName = session?.isHost
    ? (roomState?.activeGuestName ? `${roomState.activeGuestName} (${t("telehealth.guest_tag", "Guest")})` : (session.peerName || patientName))
    : (session?.peerName || providerName);
  const otherPerson = rawOtherName ? localizePersonName(rawOtherName, activeLng) : t("telehealth.participant", "Participant");

  // Loading state
  if (initializing) {
    return (
      <Card className="border-primary/20">
        <CardContent className="p-6 sm:p-8 flex items-center justify-center gap-3 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin text-primary shrink-0" />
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
        <div className="bg-slate-900 text-white px-3 sm:px-4 py-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs min-w-0">
            <Video className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
            <span className="truncate font-medium">{otherPerson}</span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <Button variant="ghost" size="sm" className="h-8 text-xs text-slate-300 hover:text-white gap-1 px-2" asChild>
              <a href={targetUrl} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{t("telehealth.open_in_tab", "Open in tab")}</span>
              </a>
            </Button>
            <Button variant="ghost" size="icon" className="h-8 w-8 text-slate-300 hover:text-white" onClick={toggleExpandOrFullscreen}>
              {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </Button>
          </div>
        </div>
        <div className={cn("relative bg-slate-950", isFullscreen ? "h-[calc(100dvh-52px)]" : "h-[60svh] min-h-[320px] sm:h-auto sm:aspect-video")}>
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

  // Live WebRTC Consultation UI (immersive full-viewport overlay on mobile)
  if (phase === "live" && session) {
    const connLabel = connState === "connected"
      ? t("telehealth.connected", "Connected")
      : connState === "connecting"
        ? t("telehealth.connecting", "Connecting…")
        : connState === "reconnecting"
          ? t("telehealth.reconnecting", "Reconnecting…")
          : session.isHost
            ? t("telehealth.waiting_for_client", "Waiting for client…")
            : t("telehealth.waiting_for_provider", "Connecting to provider…");

    return (
      <div
        ref={containerRef}
        className={cn(
          "bg-slate-950 flex flex-col overflow-hidden",
          mobileExpanded
            ? "fixed inset-0 z-50 h-[100dvh] w-screen rounded-none border-0"
            : "rounded-xl border border-emerald-500/40 shadow-lg",
        )}
        data-testid="live-video-shell"
      >
        {/* Top bar */}
        <div
          className={cn(
            "bg-slate-900/95 backdrop-blur text-white px-3 sm:px-4 py-2.5 flex items-center justify-between gap-2 shrink-0",
            mobileExpanded && "pt-[max(0.625rem,env(safe-area-inset-top))]",
          )}
        >
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={cn(
                "h-2.5 w-2.5 rounded-full shrink-0",
                connState === "connected"
                  ? "bg-emerald-400 animate-pulse"
                  : connState === "reconnecting"
                    ? "bg-amber-400 animate-pulse"
                    : "bg-sky-400 animate-pulse",
              )}
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-semibold truncate">{otherPerson}</span>
                <Badge variant="outline" className="text-[10px] sm:text-[11px] border-slate-700 text-slate-200 font-mono px-1.5 py-0 h-5 shrink-0">
                  {formatDuration(elapsedSec)}
                </Badge>
              </div>
              <p className="text-[11px] text-slate-300 truncate sm:hidden">{connLabel}</p>
            </div>
            <span className="text-xs text-slate-300 hidden sm:inline shrink-0">· {connLabel}</span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {remoteConnected && netQuality !== "unknown" && (
              <Badge
                variant="outline"
                data-testid="badge-network-quality"
                title={[
                  netQuality === "good"
                    ? t("telehealth.quality_good", "Good")
                    : netQuality === "fair"
                      ? t("telehealth.quality_fair", "Fair")
                      : t("telehealth.quality_poor", "Poor"),
                  netStats.rttMs !== null ? `${netStats.rttMs}ms` : null,
                  netStats.lossPct !== null ? `${netStats.lossPct}% loss` : null,
                  netStats.relayed ? t("telehealth.quality_relay", "Relay") : null,
                  qualityTier !== "high" && camOn ? qualityTier.toUpperCase() : null,
                ].filter(Boolean).join(" · ")}
                className={cn(
                  "text-[10px] gap-1 px-1.5 h-6 shrink-0 tabular-nums",
                  netQuality === "good" && "border-emerald-500/40 text-emerald-300",
                  netQuality === "fair" && "border-amber-500/50 text-amber-300",
                  netQuality === "poor" && "border-rose-500/60 text-rose-300",
                )}
              >
                <Wifi className="h-3 w-3" />
                <span className="hidden md:inline">
                  {netQuality === "good"
                    ? t("telehealth.quality_good", "Good")
                    : netQuality === "fair"
                      ? t("telehealth.quality_fair", "Fair")
                      : t("telehealth.quality_poor", "Poor")}
                </span>
                {netStats.rttMs !== null && <span className="hidden sm:inline">{netStats.rttMs}ms</span>}
              </Badge>
            )}
            {!wsConnected && (
              <Badge variant="outline" className="border-amber-500/50 text-amber-300 text-[10px] gap-1 px-1.5 h-6">
                <WifiOff className="h-3 w-3" />
                <span className="hidden sm:inline">{t("telehealth.offline_retrying", "Retrying")}</span>
              </Badge>
            )}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-9 w-9 text-slate-200 hover:text-white hover:bg-slate-800"
              onClick={handleManualReconnect}
              title={t("telehealth.reconnect", "Reconnect")}
              aria-label={t("telehealth.reconnect", "Reconnect")}
              data-testid="button-reconnect-video"
            >
              <RefreshCw className={cn("h-4 w-4", connState === "reconnecting" && "animate-spin")} />
            </Button>
            {!isGuestMode && (
              <>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-9 w-9 text-slate-200 hover:text-white hover:bg-slate-800"
                  onClick={() => setShareDialogOpen(true)}
                  title={t("telehealth.share_with_password", "Share with password")}
                  aria-label={t("telehealth.share_with_password", "Share with password")}
                  data-testid="button-share-video-live"
                >
                  <Share2 className="h-4 w-4" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-9 w-9 text-slate-200 hover:text-white hover:bg-slate-800 hidden sm:inline-flex"
                  onClick={copyMeetingLink}
                  aria-label={t("telehealth.copy_link", "Copy link")}
                >
                  {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                </Button>
              </>
            )}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-9 w-9 text-slate-200 hover:text-white hover:bg-slate-800"
              onClick={toggleExpandOrFullscreen}
              aria-label={isFullscreen || mobileExpanded ? t("telehealth.minimize", "Minimize") : t("telehealth.fullscreen", "Full screen")}
            >
              {isFullscreen || mobileExpanded ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </Button>
          </div>
        </div>

        {/* Main video stage */}
        <div
          className={cn(
            "relative bg-slate-950 overflow-hidden",
            mobileExpanded
              ? "flex-1 min-h-0"
              : isFullscreen
                ? "h-[calc(100dvh-132px)]"
                : "h-[52svh] min-h-[300px] sm:h-auto sm:aspect-video sm:min-h-[380px]",
          )}
        >
          <video
            ref={remoteVideoRef}
            autoPlay
            playsInline
            className={cn(
              "w-full h-full object-cover",
              !remoteConnected || !remoteMedia.camOn ? "opacity-0" : "opacity-100",
            )}
          />

          {(!remoteConnected || !remoteMedia.camOn) && (
            <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-200 gap-3 px-6 text-center">
              <div className="h-20 w-20 sm:h-24 sm:w-24 rounded-full bg-slate-800 border border-slate-700 flex items-center justify-center text-2xl sm:text-3xl font-bold">
                {(otherPerson || "?").slice(0, 1).toUpperCase()}
              </div>
              <p className="font-semibold text-base sm:text-lg">{otherPerson}</p>
              <p className="text-xs sm:text-sm text-slate-400 max-w-sm">
                {!remoteConnected
                  ? session.isHost
                    ? t("telehealth.host_waiting_peer_hint", "Your client has been notified and can join now. Their video will appear here automatically.")
                    : t("telehealth.member_connecting_hint", "Connecting your encrypted video stream with your provider…")
                  : t("telehealth.peer_camera_off", "Camera is turned off")}
              </p>
              {!remoteConnected && (
                <Loader2 className="h-5 w-5 animate-spin text-emerald-400 mt-1" />
              )}
              {slowConnectHint && !remoteConnected && (
                <div className="mt-2 flex flex-col items-center gap-2">
                  <p className="text-xs text-amber-300/95 max-w-xs">
                    {t(
                      "telehealth.slow_connect_hint",
                      "Taking longer than usual. Try switching between Wi-Fi and mobile data, or tap Reconnect.",
                    )}
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    className="h-9 rounded-full gap-1.5"
                    onClick={handleManualReconnect}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    {t("telehealth.reconnect", "Reconnect")}
                  </Button>
                </div>
              )}
            </div>
          )}

          {needsTapToPlay && remoteConnected && (
            <div className="absolute inset-x-0 top-14 flex justify-center px-4 z-10">
              <Button
                type="button"
                size="sm"
                className="rounded-full bg-emerald-600 hover:bg-emerald-700 text-white shadow-lg gap-2 h-10 px-4"
                onClick={handleTapToPlay}
              >
                <Volume2 className="h-4 w-4" />
                {t("telehealth.tap_to_enable_audio", "Tap to enable audio & video")}
              </Button>
            </div>
          )}

          {remoteConnected && !remoteMedia.micOn && (
            <div className="absolute top-3 left-3 bg-slate-900/85 text-white text-xs px-2.5 py-1 rounded-full flex items-center gap-1.5">
              <MicOff className="h-3.5 w-3.5 text-rose-400" />
              {t("telehealth.muted", "Muted")}
            </div>
          )}

          {/* Local PiP preview — portrait-friendly on phones */}
          <div className="absolute bottom-3 right-3 w-24 sm:w-44 aspect-[3/4] sm:aspect-video rounded-xl overflow-hidden border border-white/25 bg-slate-900 shadow-2xl">
            <video
              ref={localVideoRef}
              autoPlay
              playsInline
              muted
              className={cn(
                "w-full h-full object-cover",
                !screenSharing && facingMode === "user" && "scale-x-[-1]",
                !camOn && "opacity-0",
              )}
            />
            {!camOn && (
              <div className="absolute inset-0 flex items-center justify-center text-slate-400 text-xs">
                <VideoOff className="h-4 w-4" />
              </div>
            )}
          </div>
        </div>

        {weakNetworkPrompt && camOn && (
          <div
            data-testid="banner-weak-network"
            className="px-3 sm:px-4 py-2 bg-amber-950/95 border-t border-amber-700/60 text-xs text-amber-100 flex items-center justify-between gap-2 shrink-0"
          >
            <div className="flex items-center gap-2 min-w-0">
              <WifiOff className="h-3.5 w-3.5 text-amber-300 shrink-0" />
              <span className="truncate">
                {t("telehealth.weak_network_hint", "Weak connection detected. Switch to audio-only for clearer sound.")}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                className="h-7 px-2.5 text-[11px] rounded-full"
                onClick={handleSwitchToAudioOnly}
                data-testid="button-audio-only-fallback"
              >
                {t("telehealth.switch_audio_only", "Audio only")}
              </Button>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="h-7 w-7 text-amber-200 hover:text-white hover:bg-amber-900/60"
                onClick={() => setWeakNetworkPrompt(false)}
                aria-label={t("common.dismiss", "Dismiss")}
              >
                ×
              </Button>
            </div>
          </div>
        )}

        {autoAudioOnly && !camOn && (
          <div className="px-3 sm:px-4 py-2 bg-slate-800/95 border-t border-slate-700 text-xs text-slate-200 flex items-center justify-between gap-2 shrink-0">
            <span className="truncate">
              {t("telehealth.audio_mode_active", "Audio-only mode is active to prevent disconnects.")}
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 px-2.5 text-[11px] rounded-full border-slate-500 text-white hover:bg-slate-700 shrink-0"
              onClick={handleToggleCam}
            >
              {t("telehealth.resume_video", "Resume video")}
            </Button>
          </div>
        )}

        {mediaError && (
          <div className="px-3 sm:px-4 py-2 bg-amber-950/90 border-t border-amber-800/60 text-xs text-amber-200 flex items-center gap-2 shrink-0">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            <span className="line-clamp-2">{mediaError}</span>
          </div>
        )}

        {/* Touch-friendly single-row bottom control bar */}
        <div
          className={cn(
            "bg-slate-900/95 backdrop-blur px-3 sm:px-4 py-3 flex items-center justify-center gap-2.5 sm:gap-3 shrink-0",
            mobileExpanded && "pb-[max(0.875rem,env(safe-area-inset-bottom))]",
          )}
        >
          <Button
            type="button"
            variant={micOn ? "secondary" : "destructive"}
            size="sm"
            className="rounded-full h-12 w-12 sm:h-10 sm:w-auto sm:px-4 p-0 gap-1.5 shrink-0"
            onClick={handleToggleMic}
            aria-label={micOn ? t("telehealth.mute", "Mute") : t("telehealth.unmute", "Unmute")}
            data-testid="button-toggle-mic"
          >
            {micOn ? <Mic className="h-5 w-5 sm:h-4 sm:w-4" /> : <MicOff className="h-5 w-5 sm:h-4 sm:w-4" />}
            <span className="hidden sm:inline">{micOn ? t("telehealth.mute", "Mute") : t("telehealth.unmute", "Unmute")}</span>
          </Button>

          <Button
            type="button"
            variant={camOn ? "secondary" : "destructive"}
            size="sm"
            className="rounded-full h-12 w-12 sm:h-10 sm:w-auto sm:px-4 p-0 gap-1.5 shrink-0"
            onClick={handleToggleCam}
            aria-label={camOn ? t("telehealth.stop_video", "Camera") : t("telehealth.start_video", "Camera off")}
            data-testid="button-toggle-cam"
          >
            {camOn ? <Video className="h-5 w-5 sm:h-4 sm:w-4" /> : <VideoOff className="h-5 w-5 sm:h-4 sm:w-4" />}
            <span className="hidden sm:inline">{camOn ? t("telehealth.stop_video", "Camera") : t("telehealth.start_video", "Camera off")}</span>
          </Button>

          {hasMultipleCameras && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="rounded-full h-12 w-12 sm:h-10 sm:w-auto sm:px-3.5 p-0 gap-1.5 shrink-0"
              onClick={handleSwitchCamera}
              aria-label={t("telehealth.flip_camera", "Flip camera")}
              data-testid="button-flip-camera"
            >
              <SwitchCamera className="h-5 w-5 sm:h-4 sm:w-4" />
              <span className="hidden sm:inline">{t("telehealth.flip_camera", "Flip")}</span>
            </Button>
          )}

          {canScreenShare && (
            <Button
              type="button"
              variant={screenSharing ? "default" : "secondary"}
              size="sm"
              className="rounded-full h-10 px-4 gap-1.5 shrink-0 hidden sm:inline-flex"
              onClick={handleToggleScreenShare}
              data-testid="button-toggle-screen"
            >
              {screenSharing ? <MonitorOff className="h-4 w-4" /> : <Monitor className="h-4 w-4" />}
              <span>{screenSharing ? t("telehealth.stop_share", "Stop share") : t("telehealth.share_screen", "Share")}</span>
            </Button>
          )}

          <Button
            type="button"
            variant="outline"
            size="sm"
            className="rounded-full h-12 px-4 sm:h-10 border-slate-600 text-white hover:bg-slate-800 shrink-0"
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
              className="rounded-full h-12 w-12 sm:h-10 sm:w-auto sm:px-4 p-0 gap-1.5 shrink-0"
              onClick={handleEndForAll}
              disabled={actionLoading}
              aria-label={t("telehealth.end_for_all", "End call")}
              data-testid="button-end-video"
            >
              <PhoneOff className="h-5 w-5 sm:h-4 sm:w-4" />
              <span className="hidden sm:inline">{t("telehealth.end_for_all", "End call")}</span>
            </Button>
          )}
        </div>
        {!isGuestMode && (
          <ShareVideoLinkDialog
            open={shareDialogOpen}
            onOpenChange={setShareDialogOpen}
            appointmentId={appointmentId}
            providerName={providerName || session.peerName}
          />
        )}
      </div>
    );
  }

  // Lobby / Waiting Room / Ended states
  const isHost = Boolean(session?.isHost);
  const hostStarted = Boolean(roomState?.hostStarted);
  const patientWaiting = Boolean(roomState?.patientWaiting || roomState?.patientPresent);

  return (
    <Card className="border-primary/20 overflow-hidden" ref={containerRef}>
      <CardHeader className="px-4 sm:px-6 pb-3">
        <div className="flex items-start sm:items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Video className="h-5 w-5 text-primary shrink-0" />
            <CardTitle className="text-base truncate">{t("telehealth.title", "Video Consultation")}</CardTitle>
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            {isHost && patientWaiting && !hostStarted && (
              <Badge className="bg-amber-500 hover:bg-amber-600 text-white gap-1 animate-pulse text-[11px]">
                <Bell className="h-3 w-3" />
                {t("telehealth.client_waiting_badge", "Client waiting")}
              </Badge>
            )}
            {hostStarted && phase !== "ended" && (
              <Badge className="bg-emerald-600 hover:bg-emerald-700 text-white gap-1 text-[11px]">
                <span className="h-1.5 w-1.5 rounded-full bg-white animate-pulse" />
                {t("telehealth.live_badge", "Live now")}
              </Badge>
            )}
            <Badge variant="outline" className="text-[11px] text-emerald-700 border-emerald-300 dark:text-emerald-400">
              <Shield className="h-3 w-3 mr-1" />
              {t("telehealth.encrypted", "Private & Encrypted")}
            </Badge>
          </div>
        </div>
      </CardHeader>

      <CardContent className="px-4 sm:px-6 space-y-4">
        {/* Local preview frame — comfortable height on phones */}
        <div className="relative rounded-xl bg-slate-900 overflow-hidden aspect-[4/3] sm:aspect-video max-h-72 flex items-center justify-center">
          <video
            ref={previewVideoRef}
            autoPlay
            playsInline
            muted
            className={cn(
              "w-full h-full object-cover",
              facingMode === "user" && "scale-x-[-1]",
              (!hasLocalMedia || !camOn) && "opacity-0",
            )}
          />
          {(!hasLocalMedia || !camOn) && (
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
              {!hasLocalMedia && phase !== "ended" && (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="mt-1 h-9 px-3.5 text-xs gap-1.5 rounded-full"
                  onClick={handleEnablePreview}
                >
                  <Video className="h-3.5 w-3.5" />
                  {t("telehealth.test_camera", "Test camera & mic")}
                </Button>
              )}
            </div>
          )}

          {phase !== "ended" && (
            <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex gap-3">
              <Button
                type="button"
                variant={micOn ? "secondary" : "destructive"}
                size="icon"
                className="rounded-full h-11 w-11 sm:h-9 sm:w-9 shadow-md"
                onClick={handleToggleMic}
                aria-label={micOn ? t("telehealth.mute", "Mute") : t("telehealth.unmute", "Unmute")}
              >
                {micOn ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
              </Button>
              <Button
                type="button"
                variant={camOn ? "secondary" : "destructive"}
                size="icon"
                className="rounded-full h-11 w-11 sm:h-9 sm:w-9 shadow-md"
                onClick={handleToggleCam}
                aria-label={camOn ? t("telehealth.stop_video", "Camera") : t("telehealth.start_video", "Camera off")}
              >
                {camOn ? <Video className="h-4 w-4" /> : <VideoOff className="h-4 w-4" />}
              </Button>
              {hasMultipleCameras && hasLocalMedia && (
                <Button
                  type="button"
                  variant="secondary"
                  size="icon"
                  className="rounded-full h-11 w-11 sm:h-9 sm:w-9 shadow-md"
                  onClick={handleSwitchCamera}
                  aria-label={t("telehealth.flip_camera", "Flip camera")}
                >
                  <SwitchCamera className="h-4 w-4" />
                </Button>
              )}
            </div>
          )}
        </div>

        {/* Status guidance banner */}
        {phase === "ended" && (
          <div className="rounded-lg border border-border bg-muted/40 p-3.5 text-sm text-center space-y-2.5">
            <p className="font-medium">{t("telehealth.session_ended_msg", "This video consultation has ended.")}</p>
            {isHost && (
              <Button size="sm" variant="outline" onClick={handleHostStart} disabled={actionLoading} className="gap-1.5 h-10 px-4">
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

        {/* Primary role-based CTA — full-width large touch targets on mobile */}
        {phase !== "ended" && (
          <div className="flex flex-col sm:flex-row gap-2.5">
            {isHost ? (
              <Button
                className="flex-1 gap-2 h-12 sm:h-11 text-sm sm:text-base"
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
                className="flex-1 gap-2 h-12 sm:h-11 text-sm sm:text-base bg-emerald-600 hover:bg-emerald-700 text-white"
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
                className="flex-1 gap-2 h-12 sm:h-11 text-sm sm:text-base"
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

            {!isGuestMode && (
              <div className="flex gap-2 sm:w-auto w-full">
                <Button
                  type="button"
                  variant="outline"
                  size="lg"
                  onClick={() => setShareDialogOpen(true)}
                  className="gap-1.5 h-11 flex-1 sm:flex-initial"
                  data-testid="button-share-video-link"
                >
                  <Share2 className="h-4 w-4" />
                  <span>{t("telehealth.share_guest_link", "Share link")}</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="lg"
                  onClick={copyMeetingLink}
                  className="gap-1.5 h-11 shrink-0"
                  data-testid="button-copy-video-link"
                  aria-label={t("telehealth.copy_link", "Copy link")}
                >
                  {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                  <span className="hidden sm:inline">{t("telehealth.copy_link", "Copy link")}</span>
                </Button>
              </div>
            )}
          </div>
        )}
      </CardContent>
      {!isGuestMode && (
        <ShareVideoLinkDialog
          open={shareDialogOpen}
          onOpenChange={setShareDialogOpen}
          appointmentId={appointmentId}
          providerName={providerName || session?.peerName}
        />
      )}
    </Card>
  );
}
