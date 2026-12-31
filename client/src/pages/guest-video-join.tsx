import { useEffect, useState, FormEvent } from "react";
import { useParams } from "wouter";
import { useTranslation } from "react-i18next";
import { formatDate } from "@/lib/datetime";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  AlertCircle,
  Calendar,
  Clock,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Shield,
  User,
  Video,
} from "lucide-react";
import {
  TelehealthRoom,
  type VideoSessionPayload,
} from "@/components/video/TelehealthRoom";

interface GuestPreview {
  valid: boolean;
  providerName?: string;
  date?: string;
  startTime?: string;
  endTime?: string;
  label?: string | null;
  status?: "idle" | "waiting" | "live" | "ended";
  hostStarted?: boolean;
  reason?: string;
  message?: string;
}

export default function GuestVideoJoinPage() {
  const { code } = useParams<{ code: string }>();
  const { t } = useTranslation();

  const [loading, setLoading] = useState(true);
  const [preview, setPreview] = useState<GuestPreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);

  // Kept strictly in React memory (never persisted to localStorage/sessionStorage).
  const [verifiedSession, setVerifiedSession] = useState<VideoSessionPayload | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      if (!code) {
        setPreviewError(t("telehealth.invalid_invite", "Invalid invite link."));
        setLoading(false);
        return;
      }
      setLoading(true);
      setPreviewError(null);
      try {
        const res = await fetch(`/api/video/guest/${encodeURIComponent(code)}`);
        const data = (await res.json().catch(() => ({}))) as GuestPreview;
        if (!active) return;
        if (!res.ok || !data.valid) {
          setPreviewError(data.message || t("telehealth.invalid_invite", "This invite link is invalid or has expired."));
          setPreview(data);
        } else {
          setPreview(data);
          if (data.label && !displayName) {
            setDisplayName(data.label);
          }
        }
      } catch {
        if (!active) return;
        setPreviewError(t("telehealth.invite_check_failed", "Could not verify the invite link. Please check your internet connection."));
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [code, t]);

  const handleJoin = async (e: FormEvent) => {
    e.preventDefault();
    if (!code) return;
    const trimmedName = displayName.trim();
    const trimmedPassword = password.trim();
    if (!trimmedName) {
      setJoinError(t("telehealth.enter_your_name", "Please enter your name so the provider knows who joined."));
      return;
    }
    if (!trimmedPassword) {
      setJoinError(t("telehealth.enter_password", "Please enter the meeting password."));
      return;
    }

    setJoining(true);
    setJoinError(null);
    try {
      const res = await fetch(`/api/video/guest/${encodeURIComponent(code)}/join`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          displayName: trimmedName,
          password: trimmedPassword,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setJoinError(data?.message || t("telehealth.join_failed", "Could not join the video consultation."));
        return;
      }
      setPassword("");
      setVerifiedSession(data as VideoSessionPayload);
    } catch {
      setJoinError(t("telehealth.network_error", "Connection error. Please try again."));
    } finally {
      setJoining(false);
    }
  };

  if (verifiedSession && code) {
    return (
      <div className="min-h-[100dvh] bg-background flex flex-col">
        <header className="border-b px-4 py-3 flex items-center justify-between gap-2 bg-card/80 backdrop-blur">
          <div className="flex items-center gap-2 min-w-0">
            <Video className="h-5 w-5 text-primary shrink-0" />
            <span className="font-semibold text-sm sm:text-base truncate">
              {t("telehealth.guest_header", "GoldenLife Video Consultation")}
            </span>
          </div>
          <Badge variant="outline" className="text-[11px] shrink-0 gap-1 text-emerald-700 border-emerald-300 dark:text-emerald-400">
            <Shield className="h-3 w-3" />
            {t("telehealth.guest_badge", "Guest access")}
          </Badge>
        </header>
        <main className="flex-1 w-full max-w-3xl mx-auto p-3 sm:p-6">
          <TelehealthRoom
            appointmentId={(verifiedSession as any).appointmentId || code}
            providerName={preview?.providerName || verifiedSession.peerName}
            guestContext={{ shareCode: code, session: verifiedSession }}
            onLeave={() => setVerifiedSession(null)}
          />
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-[100dvh] bg-muted/30 flex items-center justify-center p-4">
      <Card className="w-full max-w-md border-primary/20 shadow-md">
        <CardHeader className="text-center space-y-2 pb-4">
          <div className="mx-auto h-12 w-12 rounded-full bg-primary/10 text-primary flex items-center justify-center">
            <Video className="h-6 w-6" />
          </div>
          <CardTitle className="text-xl">
            {t("telehealth.guest_join_title", "Join Video Consultation")}
          </CardTitle>
          <CardDescription className="text-sm">
            {t("telehealth.guest_join_subtitle", "No account needed. Enter your name and the password shared with you.")}
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          {loading ? (
            <div className="py-8 flex flex-col items-center justify-center gap-2 text-muted-foreground">
              <Loader2 className="h-6 w-6 animate-spin text-primary" />
              <span className="text-sm">{t("telehealth.verifying_invite", "Verifying invite link…")}</span>
            </div>
          ) : previewError ? (
            <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-center space-y-2">
              <AlertCircle className="h-6 w-6 text-destructive mx-auto" />
              <p className="text-sm font-medium text-destructive">{previewError}</p>
              <p className="text-xs text-muted-foreground">
                {t("telehealth.ask_for_new_link", "Please ask the person who invited you to send a new link.")}
              </p>
            </div>
          ) : (
            <>
              <div className="rounded-lg border bg-muted/40 p-3.5 space-y-1.5 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold truncate">{preview?.providerName}</span>
                  {preview?.hostStarted && (
                    <Badge className="bg-emerald-600 text-white text-[10px] shrink-0 gap-1">
                      <span className="h-1.5 w-1.5 rounded-full bg-white animate-pulse" />
                      {t("telehealth.live_badge", "Live now")}
                    </Badge>
                  )}
                </div>
                {(preview?.date || preview?.startTime) && (
                  <div className="flex items-center gap-3 text-xs text-muted-foreground flex-wrap">
                    {preview.date && (
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="h-3.5 w-3.5" />
                        {formatDate(preview.date) || preview.date}
                      </span>
                    )}
                    {preview.startTime && (
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5" />
                        {preview.startTime}
                        {preview.endTime ? ` – ${preview.endTime}` : ""}
                      </span>
                    )}
                  </div>
                )}
              </div>

              <form onSubmit={handleJoin} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="guest-name" className="text-sm flex items-center gap-1.5">
                    <User className="h-3.5 w-3.5 text-muted-foreground" />
                    {t("telehealth.your_name", "Your name")}
                  </Label>
                  <Input
                    id="guest-name"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder={t("telehealth.your_name_placeholder", "Enter your name")}
                    maxLength={60}
                    className="h-12 text-base"
                    autoComplete="name"
                    required
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="guest-password" className="text-sm flex items-center gap-1.5">
                    <KeyRound className="h-3.5 w-3.5 text-muted-foreground" />
                    {t("telehealth.meeting_password", "Meeting password")}
                  </Label>
                  <div className="relative">
                    <Input
                      id="guest-password"
                      type={showPassword ? "text" : "password"}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={t("telehealth.meeting_password_placeholder", "Enter password")}
                      maxLength={64}
                      className="h-12 text-base pr-11 font-mono"
                      autoComplete="off"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-0 top-0 h-12 w-11 flex items-center justify-center text-muted-foreground hover:text-foreground"
                      aria-label={showPassword ? "Hide password" : "Show password"}
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                {joinError && (
                  <div className="rounded-md bg-destructive/10 border border-destructive/20 px-3 py-2 text-xs text-destructive flex items-start gap-2">
                    <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                    <span>{joinError}</span>
                  </div>
                )}

                <Button
                  type="submit"
                  className="w-full h-12 text-base gap-2"
                  disabled={joining}
                  data-testid="button-guest-join-submit"
                >
                  {joining ? <Loader2 className="h-4 w-4 animate-spin" /> : <Video className="h-4 w-4" />}
                  {t("telehealth.continue_to_call", "Continue to video room")}
                </Button>
              </form>

              <p className="text-[11px] text-center text-muted-foreground flex items-center justify-center gap-1.5 pt-1">
                <Shield className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                {t("telehealth.guest_privacy_note", "Private & encrypted. Only grants access to this consultation.")}
              </p>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
