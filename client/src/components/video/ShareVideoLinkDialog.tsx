import { useState, useEffect, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { formatDateTime } from "@/lib/datetime";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Check,
  Copy,
  KeyRound,
  Link2,
  Loader2,
  RefreshCw,
  Share2,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";

interface GuestShareMeta {
  active: boolean;
  shareCode: string | null;
  sharePath: string | null;
  label: string | null;
  createdAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
}

interface ShareVideoLinkDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  appointmentId: string;
  providerName?: string;
}

export function ShareVideoLinkDialog({
  open,
  onOpenChange,
  appointmentId,
  providerName,
}: ShareVideoLinkDialogProps) {
  const { t } = useTranslation();
  const { toast } = useToast();

  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [meta, setMeta] = useState<GuestShareMeta | null>(null);
  const [revealedPasscode, setRevealedPasscode] = useState<string | null>(null);
  const [customPassword, setCustomPassword] = useState("");
  const [label, setLabel] = useState("");
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<"link" | "password" | "invite" | null>(null);

  const loadMeta = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest("GET", `/api/video/share/${encodeURIComponent(appointmentId)}`);
      const data = (await res.json()) as GuestShareMeta;
      setMeta(data);
      setLabel(data.label || "");
      setShowCreateForm(!data.active);
    } catch (e: any) {
      setError(e?.message || t("telehealth.share_load_failed", "Could not load share link settings."));
    } finally {
      setLoading(false);
    }
  }, [appointmentId, t]);

  useEffect(() => {
    if (open) {
      setRevealedPasscode(null);
      setCustomPassword("");
      setCopiedField(null);
      loadMeta();
    }
  }, [open, loadMeta]);

  const fullShareUrl =
    meta?.active && meta.sharePath ? `${window.location.origin}${meta.sharePath}` : "";

  const copyText = async (text: string, field: "link" | "password" | "invite", okMsg: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      toast({ title: okMsg });
      window.setTimeout(() => setCopiedField(null), 2000);
    } catch {
      toast({
        title: t("telehealth.copy_failed", "Could not copy to clipboard"),
        variant: "destructive",
      });
    }
  };

  const buildInviteMessage = () => {
    const providerText = providerName ? ` with ${providerName}` : "";
    const lines = [
      t("telehealth.invite_line_1", `Join this GoldenLife video consultation${providerText}:`),
      `${t("telehealth.invite_link_label", "Link")}: ${fullShareUrl}`,
    ];
    if (revealedPasscode) {
      lines.push(`${t("telehealth.invite_password_label", "Password")}: ${revealedPasscode}`);
    }
    lines.push(
      t(
        "telehealth.invite_line_footer",
        "No account needed. Enter your name and the password to join the waiting room.",
      ),
    );
    return lines.join("\n");
  };

  const handleNativeShare = async () => {
    if (!fullShareUrl || typeof navigator === "undefined" || !navigator.share) return;
    try {
      await navigator.share({
        title: t("telehealth.share_title", "Video Consultation Invite"),
        text: buildInviteMessage(),
      });
    } catch {
      // User dismissed share sheet
    }
  };

  const handleCreateOrRotate = async () => {
    const trimmedPassword = customPassword.trim();
    if (trimmedPassword && trimmedPassword.length < 6) {
      setError(t("telehealth.password_too_short", "Password must be at least 6 characters (or leave blank to auto-generate)."));
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiRequest("POST", `/api/video/share/${encodeURIComponent(appointmentId)}`, {
        ...(trimmedPassword ? { password: trimmedPassword } : {}),
        ...(label.trim() ? { label: label.trim() } : {}),
      });
      const data = (await res.json()) as GuestShareMeta & { passcode: string };
      setMeta({
        active: data.active,
        shareCode: data.shareCode,
        sharePath: data.sharePath,
        label: data.label,
        createdAt: data.createdAt,
        expiresAt: data.expiresAt,
        revokedAt: data.revokedAt,
      });
      setRevealedPasscode(data.passcode);
      setCustomPassword("");
      setShowCreateForm(false);
      toast({
        title: t("telehealth.share_created", "Guest invite link ready"),
        description: t("telehealth.share_created_desc", "Copy the link and password now to send to your family member or guest."),
      });
    } catch (e: any) {
      setError(e?.message || t("telehealth.share_create_failed", "Could not create guest link."));
    } finally {
      setSubmitting(false);
    }
  };

  const handleRevoke = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiRequest("DELETE", `/api/video/share/${encodeURIComponent(appointmentId)}`);
      const data = (await res.json()) as GuestShareMeta;
      setMeta(data);
      setRevealedPasscode(null);
      setShowCreateForm(true);
      toast({
        title: t("telehealth.share_revoked", "Guest link revoked"),
        description: t("telehealth.share_revoked_desc", "The previous link and password can no longer be used."),
      });
    } catch (e: any) {
      setError(e?.message || t("telehealth.share_revoke_failed", "Could not revoke link."));
    } finally {
      setSubmitting(false);
    }
  };

  const canNativeShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100vw-2rem)] max-w-md rounded-xl p-5 sm:p-6">
        <DialogHeader className="text-left space-y-1.5">
          <DialogTitle className="flex items-center gap-2 text-base sm:text-lg">
            <Share2 className="h-5 w-5 text-primary shrink-0" />
            {t("telehealth.share_dialog_title", "Share video link with password")}
          </DialogTitle>
          <DialogDescription className="text-xs sm:text-sm">
            {t(
              "telehealth.share_dialog_desc",
              "Send a private guest link and password so a family member or caregiver can join this consultation without signing in.",
            )}
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="py-8 flex items-center justify-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin text-primary" />
            {t("common.loading", "Loading…")}
          </div>
        ) : (
          <div className="space-y-4 pt-1">
            {error && (
              <div className="rounded-md bg-destructive/10 border border-destructive/20 px-3 py-2 text-xs text-destructive">
                {error}
              </div>
            )}

            {/* Active guest link panel */}
            {meta?.active && !showCreateForm && (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <Badge className="bg-emerald-600 hover:bg-emerald-600 text-white gap-1 text-[11px]">
                    <ShieldCheck className="h-3 w-3" />
                    {t("telehealth.guest_link_active", "Active guest link")}
                  </Badge>
                  {meta.expiresAt && (
                    <span className="text-[11px] text-muted-foreground">
                      {t("telehealth.expires", "Expires")}:{" "}
                      {formatDateTime(meta.expiresAt, {
                        month: "short",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs text-muted-foreground flex items-center gap-1.5">
                    <Link2 className="h-3.5 w-3.5" />
                    {t("telehealth.guest_link_label", "Guest join link")}
                  </Label>
                  <div className="flex gap-2">
                    <Input value={fullShareUrl} readOnly className="text-xs font-mono h-10" />
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      className="h-10 w-10 shrink-0"
                      onClick={() =>
                        copyText(fullShareUrl, "link", t("telehealth.link_copied", "Invite link copied"))
                      }
                      aria-label={t("telehealth.copy_link", "Copy link")}
                    >
                      {copiedField === "link" ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
                    </Button>
                  </div>
                </div>

                {revealedPasscode ? (
                  <div className="space-y-1.5 rounded-lg border border-amber-300/80 bg-amber-50 dark:bg-amber-950/30 p-3">
                    <Label className="text-xs font-medium text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                      <KeyRound className="h-3.5 w-3.5" />
                      {t("telehealth.password_shown_once", "Password (save or send now — shown once)")}
                    </Label>
                    <div className="flex gap-2">
                      <Input
                        value={revealedPasscode}
                        readOnly
                        className="text-sm font-mono font-semibold tracking-wider bg-background h-10"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        className="h-10 w-10 shrink-0"
                        onClick={() =>
                          copyText(
                            revealedPasscode,
                            "password",
                            t("telehealth.password_copied", "Password copied"),
                          )
                        }
                        aria-label={t("telehealth.copy_password", "Copy password")}
                      >
                        {copiedField === "password" ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground rounded-md bg-muted/50 px-3 py-2">
                    {t(
                      "telehealth.password_hidden_note",
                      "For security, the existing password is hidden. Generate a new link & password if you need to resend it.",
                    )}
                  </p>
                )}

                <div className="flex flex-col gap-2 pt-1">
                  <Button
                    type="button"
                    className="w-full h-11 gap-2"
                    onClick={() =>
                      copyText(
                        buildInviteMessage(),
                        "invite",
                        t("telehealth.invite_copied", "Full invite message copied"),
                      )
                    }
                    data-testid="button-copy-invite-message"
                  >
                    {copiedField === "invite" ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                    {revealedPasscode
                      ? t("telehealth.copy_invite_with_pw", "Copy link & password message")
                      : t("telehealth.copy_invite_link", "Copy invite message")}
                  </Button>

                  {canNativeShare && (
                    <Button
                      type="button"
                      variant="secondary"
                      className="w-full h-10 gap-2"
                      onClick={handleNativeShare}
                    >
                      <Share2 className="h-4 w-4" />
                      {t("telehealth.send_via_share", "Send via WhatsApp, SMS or Email")}
                    </Button>
                  )}

                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-10 gap-1.5 text-xs"
                      onClick={() => setShowCreateForm(true)}
                      disabled={submitting}
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      {t("telehealth.new_password", "New password")}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-10 gap-1.5 text-xs text-destructive hover:text-destructive"
                      onClick={handleRevoke}
                      disabled={submitting}
                      data-testid="button-revoke-guest-link"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      {t("telehealth.revoke_link", "Revoke link")}
                    </Button>
                  </div>
                </div>
              </div>
            )}

            {/* Create / regenerate form */}
            {showCreateForm && (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="guest-share-label" className="text-xs">
                    {t("telehealth.guest_label_optional", "Note / who is joining (optional)")}
                  </Label>
                  <Input
                    id="guest-share-label"
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                    placeholder={t("telehealth.guest_label_placeholder", "e.g. Mom, Dad, Caregiver")}
                    maxLength={60}
                    className="h-10 text-sm"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="guest-share-password" className="text-xs">
                    {t("telehealth.guest_password_optional", "Custom password (optional)")}
                  </Label>
                  <Input
                    id="guest-share-password"
                    type="text"
                    value={customPassword}
                    onChange={(e) => setCustomPassword(e.target.value)}
                    placeholder={t("telehealth.guest_password_placeholder", "Leave blank to auto-generate")}
                    maxLength={64}
                    className="h-10 text-sm font-mono"
                    autoComplete="off"
                  />
                  <p className="text-[11px] text-muted-foreground">
                    {t("telehealth.guest_password_hint", "At least 6 characters. If blank, we'll create a strong easy-to-read password.")}
                  </p>
                </div>

                {meta?.active && (
                  <p className="text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 rounded-md px-2.5 py-2">
                    {t("telehealth.rotate_warning", "Creating a new link & password will immediately disable the previous link.")}
                  </p>
                )}

                <div className="flex gap-2 pt-1">
                  {meta?.active && (
                    <Button
                      type="button"
                      variant="outline"
                      className="h-11"
                      onClick={() => {
                        setShowCreateForm(false);
                        setError(null);
                      }}
                      disabled={submitting}
                    >
                      {t("common.cancel", "Cancel")}
                    </Button>
                  )}
                  <Button
                    type="button"
                    className="flex-1 h-11 gap-2"
                    onClick={handleCreateOrRotate}
                    disabled={submitting}
                    data-testid="button-generate-guest-link"
                  >
                    {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
                    {meta?.active
                      ? t("telehealth.regenerate_link", "Generate new link & password")
                      : t("telehealth.create_guest_link", "Create link & password")}
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
