import { useState, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { localizePersonName } from "@shared/display-localization";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Video, VideoOff, Mic, MicOff, Phone,
  Maximize2, Minimize2, Shield, Loader2, ExternalLink, Copy, Check, AlertCircle,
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

interface VideoSessionPayload {
  provider: string;
  roomName: string | null;
  roomUrl: string;
  joinUrl: string;
  displayName?: string;
  isHost?: boolean;
}

function isSafeHttpsUrl(raw: string | null | undefined): boolean {
  if (!raw) return false;
  try {
    return new URL(raw).protocol === "https:";
  } catch {
    return false;
  }
}

function buildEmbedUrl(session: VideoSessionPayload, camOn: boolean, micOn: boolean): string {
  const base = session.joinUrl || session.roomUrl;
  if (session.provider !== "daily") {
    // Jitsi Meet config hash applies pre-flight audio/video & skips redundant prejoin screen
    const hashParams = [
      "config.prejoinPageEnabled=false",
      `config.startWithAudioMuted=${micOn ? "false" : "true"}`,
      `config.startWithVideoMuted=${camOn ? "false" : "true"}`,
      ...(session.displayName
        ? [`userInfo.displayName=${encodeURIComponent(session.displayName)}`]
        : []),
    ];
    return `${base.split("#")[0]}#${hashParams.join("&")}`;
  }
  return base;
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
  const [embedUrl, setEmbedUrl] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [camOn, setCamOn] = useState(true);
  const [micOn, setMicOn] = useState(true);
  const [copied, setCopied] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handler = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", handler);
    return () => document.removeEventListener("fullscreenchange", handler);
  }, []);

  const toggleFullscreen = () => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  };

  const handleJoin = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await apiRequest("GET", `/api/video/room/${encodeURIComponent(appointmentId)}`);
      const data = (await res.json()) as VideoSessionPayload;
      const targetUrl = data.joinUrl || data.roomUrl;
      if (!isSafeHttpsUrl(targetUrl)) {
        throw new Error(t("telehealth.invalid_room_url", "Could not start the video room — invalid meeting URL."));
      }
      setSession(data);
      setEmbedUrl(buildEmbedUrl(data, camOn, micOn));
    } catch (e: any) {
      setError(e?.message || t("telehealth.join_failed", "Could not connect to the video room. Please try again."));
    } finally {
      setIsLoading(false);
    }
  };

  const handleLeave = () => {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
    setEmbedUrl(null);
    setSession(null);
    onLeave?.();
  };

  const handleCopyLink = async () => {
    const link = session?.joinUrl || session?.roomUrl;
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
      toast({ title: t("telehealth.link_copied", "Meeting link copied") });
    } catch {
      toast({ title: t("appt_details.copy_failed", "Could not copy link"), variant: "destructive" });
    }
  };

  if (!embedUrl || !session) {
    return (
      <Card className="overflow-hidden" data-testid="telehealth-lobby">
        <CardHeader className="bg-gradient-to-br from-primary/10 via-background to-background pb-4">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <Video className="h-5 w-5 text-primary" />
              {t("telehealth.video_consultation")}
            </CardTitle>
            <Badge variant="outline" className="text-xs gap-1 border-emerald-300 text-emerald-700 dark:text-emerald-400">
              <Shield className="h-3 w-3" />
              {t("telehealth.encrypted")}
            </Badge>
          </div>
          {(providerName || patientName || scheduledAt) && (
            <p className="text-sm text-muted-foreground mt-1">
              {[providerName, patientName].filter(Boolean).join(" · ")}
              {scheduledAt && (
                <> · {formatTime(scheduledAt, { hour: "2-digit", minute: "2-digit" })}</>
              )}
            </p>
          )}
        </CardHeader>
        <CardContent className="p-6 space-y-5">
          <div className="rounded-xl bg-muted/40 border-2 border-dashed p-8 flex flex-col items-center gap-3 text-muted-foreground">
            <div className="relative">
              <div className="h-16 w-16 rounded-full bg-primary/10 flex items-center justify-center">
                <Video className="h-8 w-8 text-primary" />
              </div>
              <span className="absolute -top-0.5 -end-0.5 h-4 w-4 rounded-full bg-emerald-500 ring-2 ring-background" />
            </div>
            <div className="text-center">
              <p className="font-medium text-foreground text-sm">{t("telehealth.ready_to_connect")}</p>
              <p className="text-xs mt-0.5">{t("telehealth.session_waiting")}</p>
            </div>
          </div>

          <div className="flex gap-3 justify-center">
            <Button
              type="button"
              variant={camOn ? "default" : "outline"}
              size="sm"
              onClick={() => setCamOn((v) => !v)}
              className="gap-2"
              data-testid="button-preflight-cam"
            >
              {camOn ? <Video className="h-4 w-4" /> : <VideoOff className="h-4 w-4" />}
              {camOn ? t("telehealth.cam_on") : t("telehealth.cam_off")}
            </Button>
            <Button
              type="button"
              variant={micOn ? "default" : "outline"}
              size="sm"
              onClick={() => setMicOn((v) => !v)}
              className="gap-2"
              data-testid="button-preflight-mic"
            >
              {micOn ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
              {micOn ? t("telehealth.mic_on") : t("telehealth.mic_off")}
            </Button>
          </div>

          {error && (
            <div
              className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              data-testid="error-telehealth-join"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <Button
            type="button"
            className="w-full gap-2 h-11"
            onClick={handleJoin}
            disabled={isLoading}
            data-testid="button-join-room"
          >
            {isLoading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Video className="h-4 w-4" />
            )}
            {isLoading ? t("telehealth.connecting") : t("telehealth.join_room")}
          </Button>

          <p className="text-[11px] text-muted-foreground text-center">
            {t("telehealth.security_note")}
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div
      ref={containerRef}
      className={cn(
        "rounded-2xl overflow-hidden border bg-neutral-950 flex flex-col",
        isFullscreen ? "fixed inset-0 z-[100] rounded-none" : ""
      )}
      style={{ minHeight: isFullscreen ? "100vh" : 540 }}
      data-testid="telehealth-room-active"
    >
      {/* Top bar */}
      <div className="flex items-center justify-between gap-2 px-4 py-2.5 bg-black/80 backdrop-blur-sm shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="h-2 w-2 rounded-full bg-red-500 animate-pulse shrink-0" />
          <span className="text-white text-xs font-medium truncate">{t("telehealth.live_session")}</span>
          {providerName && (
            <span className="text-white/50 text-xs hidden sm:inline truncate">
              · {localizePersonName(providerName, activeLng)}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs text-white/75 hover:text-white hover:bg-white/10 gap-1"
            onClick={handleCopyLink}
            data-testid="button-copy-room-link"
          >
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">{t("common.copy", "Copy")}</span>
          </Button>
          <a
            href={session.joinUrl || session.roomUrl}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="link-open-room-tab"
          >
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs text-white/75 hover:text-white hover:bg-white/10 gap-1"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{t("telehealth.open_in_tab", "Open in tab")}</span>
            </Button>
          </a>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7 text-white/70 hover:text-white hover:bg-white/10"
            onClick={toggleFullscreen}
            data-testid="button-toggle-fullscreen"
          >
            {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </Button>
        </div>
      </div>

      {/* Real embedded video room (Jitsi Meet or Daily.co) */}
      <iframe
        src={embedUrl}
        className="flex-1 w-full border-0"
        style={{ minHeight: 440 }}
        allow="camera; microphone; display-capture; fullscreen; autoplay; clipboard-write"
        allowFullScreen
        title={t("telehealth.iframe_title")}
        data-testid="iframe-telehealth"
      />

      {/* Footer leave control — native audio/video/screenshare controls live inside the room */}
      <div className="flex items-center justify-between px-4 py-2.5 bg-black/80 backdrop-blur-sm shrink-0">
        <span className="text-[11px] text-white/60">
          {t("telehealth.use_room_controls", "Use the call controls inside the video window for camera, mic, and screen share.")}
        </span>
        <Button
          type="button"
          variant="destructive"
          size="sm"
          className="gap-1.5"
          onClick={handleLeave}
          data-testid="button-leave"
        >
          <Phone className="h-3.5 w-3.5 rotate-[135deg]" />
          {t("telehealth.leave_room")}
        </Button>
      </div>
    </div>
  );
}
