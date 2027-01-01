import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  ShieldCheck,
  ShieldAlert,
  KeyRound,
  Smartphone,
  Loader2,
  Copy,
  Download,
  CheckCircle,
  RefreshCw,
  Info,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { toAsciiDigits } from "@shared/phone";

export type AdminMfaMode = "off" | "optional" | "required";

export interface MfaStatusResponse {
  enabled: boolean;
  recoveryCodesRemaining: number;
  requiresPasswordToDisable?: boolean;
  policy: {
    mode: AdminMfaMode;
    allowTotp: boolean;
    allowEmailOtp: boolean;
    emailConfigured: boolean;
  } | null;
}

interface MfaSecurityCardProps {
  /** When true, enforces admin policy lock on the Disable button and uses admin-scoped wording. */
  isAdmin?: boolean;
  /** Optional callback invoked after MFA is enabled, disabled, or recovery codes regenerated. */
  onStatusChange?: () => void | Promise<void>;
  /** Optional wrapper test id. */
  testId?: string;
}

export function MfaSecurityCard({
  isAdmin = false,
  onStatusChange,
  testId = "card-mfa-security",
}: MfaSecurityCardProps) {
  const { t } = useTranslation();
  const { toast } = useToast();

  const {
    data: myStatus,
    refetch: refetchMyStatus,
    isLoading: loadingMyStatus,
  } = useQuery<MfaStatusResponse>({
    queryKey: ["/api/auth/mfa/status"],
    queryFn: async () => (await apiRequest("GET", "/api/auth/mfa/status")).json(),
  });

  const [setupData, setSetupData] = useState<{ secret: string; qrCodeDataUrl: string } | null>(null);
  const [setupCode, setSetupCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);

  const [regenOpen, setRegenOpen] = useState(false);
  const [regenCode, setRegenCode] = useState("");

  const [disableOpen, setDisableOpen] = useState(false);
  const [disablePassword, setDisablePassword] = useState("");
  const [disableCode, setDisableCode] = useState("");

  const requiresPasswordToDisable = myStatus?.requiresPasswordToDisable !== false;
  const disableBlockedByPolicy = Boolean(isAdmin && myStatus?.policy?.mode === "required");

  const startSetupMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/auth/mfa/setup");
      return res.json();
    },
    onSuccess: (data: { secret: string; qrCodeDataUrl: string }) => {
      setSetupData(data);
      setSetupCode("");
      setRecoveryCodes(null);
    },
    onError: (err: any) => {
      toast({
        title: t("admin_mfa.setup_failed", "Couldn't start MFA setup"),
        description: err?.message,
        variant: "destructive",
      });
    },
  });

  const confirmSetupMutation = useMutation({
    mutationFn: async (code: string) => {
      const res = await apiRequest("POST", "/api/auth/mfa/verify", { code });
      return res.json();
    },
    onSuccess: async (data: { recoveryCodes?: string[] }) => {
      setSetupData(null);
      setSetupCode("");
      setRecoveryCodes(data.recoveryCodes || []);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["/api/auth/mfa/status"] }),
        refetchMyStatus(),
        onStatusChange?.(),
      ]);
      toast({
        title: t("admin_mfa.enabled_title", "Google Authenticator enabled"),
        description: t("admin_mfa.enabled_desc", "Save your recovery codes somewhere safe."),
      });
    },
    onError: (err: any) => {
      toast({
        title: t("admin_mfa.verify_failed", "Verification failed"),
        description: err?.message,
        variant: "destructive",
      });
    },
  });

  const regenMutation = useMutation({
    mutationFn: async (code: string) => {
      const res = await apiRequest("POST", "/api/auth/mfa/recovery-codes/regenerate", { code });
      return res.json();
    },
    onSuccess: async (data: { recoveryCodes?: string[] }) => {
      setRegenOpen(false);
      setRegenCode("");
      setRecoveryCodes(data.recoveryCodes || []);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["/api/auth/mfa/status"] }),
        refetchMyStatus(),
        onStatusChange?.(),
      ]);
      toast({ title: t("admin_mfa.codes_regenerated", "New recovery codes generated") });
    },
    onError: (err: any) => {
      toast({
        title: t("admin_mfa.regen_failed", "Couldn't regenerate codes"),
        description: err?.message,
        variant: "destructive",
      });
    },
  });

  const disableMutation = useMutation({
    mutationFn: async () => {
      const payload: { code: string; password?: string } = {
        code: toAsciiDigits(disableCode).trim(),
      };
      if (requiresPasswordToDisable) {
        payload.password = disablePassword;
      }
      const res = await apiRequest("POST", "/api/auth/mfa/disable", payload);
      return res.json();
    },
    onSuccess: async () => {
      setDisableOpen(false);
      setDisablePassword("");
      setDisableCode("");
      setRecoveryCodes(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["/api/auth/mfa/status"] }),
        refetchMyStatus(),
        onStatusChange?.(),
      ]);
      toast({ title: t("admin_mfa.disabled_title", "MFA disabled") });
    },
    onError: (err: any) => {
      toast({
        title: t("admin_mfa.disable_failed", "Couldn't disable MFA"),
        description: err?.message,
        variant: "destructive",
      });
    },
  });

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast({ title: `${label} copied` });
    } catch {
      toast({ title: t("admin_mfa.copy_failed", "Copy failed"), variant: "destructive" });
    }
  };

  const downloadRecoveryCodes = (codes: string[]) => {
    const header = isAdmin ? "GoldenLife Admin Recovery Codes" : "GoldenLife Recovery Codes";
    const content = `${header}\nGenerated: ${new Date().toISOString()}\n\n${codes.join("\n")}\n\nEach code can only be used once. Keep this file safe.`;
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "goldenlife-recovery-codes.txt";
    a.click();
    URL.revokeObjectURL(url);
  };

  const disableSubmitDisabled =
    disableMutation.isPending ||
    disableCode.length !== 6 ||
    (requiresPasswordToDisable && !disablePassword);

  return (
    <>
      <Card data-testid={testId}>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base flex items-center gap-2">
                <Smartphone className="h-4 w-4 text-primary" />
                {isAdmin
                  ? t("admin_mfa.my_authenticator", "My Google Authenticator")
                  : t("mfa_security.title", "Two-Factor Authentication (MFA)")}
              </CardTitle>
              <CardDescription>
                {isAdmin
                  ? t(
                      "admin_mfa.my_authenticator_desc",
                      "Protect your admin account with 6-digit codes from Google Authenticator or any TOTP app.",
                    )
                  : t(
                      "mfa_security.desc",
                      "Protect your account with 6-digit codes from Google Authenticator, Microsoft Authenticator, or any TOTP app.",
                    )}
              </CardDescription>
            </div>
            {loadingMyStatus ? (
              <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
            ) : myStatus?.enabled ? (
              <Badge className="bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 gap-1">
                <CheckCircle className="h-3 w-3" />
                {t("admin_mfa.enabled", "Enabled")}
              </Badge>
            ) : (
              <Badge
                variant="outline"
                className="bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/30 dark:text-amber-300 gap-1"
              >
                <ShieldAlert className="h-3 w-3" />
                {t("admin_mfa.not_enabled", "Not enabled")}
              </Badge>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {isAdmin && myStatus?.policy?.mode === "off" && (
            <div className="flex items-start gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
              <Info className="h-3.5 w-3.5 shrink-0 mt-0.5" />
              <span>
                {t(
                  "admin_mfa.policy_paused_notice",
                  "Admin MFA policy is currently Off — authenticator prompts are disabled for all admin sign-ins.",
                )}
              </span>
            </div>
          )}
          {isAdmin && myStatus?.policy && myStatus.policy.mode !== "off" && !myStatus.policy.allowTotp && (
            <div className="flex items-start gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
              <Info className="h-3.5 w-3.5 shrink-0 mt-0.5" />
              <span>
                {t(
                  "admin_mfa.totp_disabled_by_policy_notice",
                  "Google Authenticator (TOTP) is currently turned off in Admin MFA Policy.",
                )}
              </span>
            </div>
          )}
          {!myStatus?.enabled && !setupData && (
            <Button
              type="button"
              onClick={() => startSetupMutation.mutate()}
              disabled={startSetupMutation.isPending}
              data-testid="button-start-mfa-setup"
            >
              {startSetupMutation.isPending ? (
                <Loader2 className="me-2 h-4 w-4 animate-spin" />
              ) : (
                <ShieldCheck className="me-2 h-4 w-4" />
              )}
              {t("admin_mfa.setup_button", "Set up Google Authenticator")}
            </Button>
          )}

          {setupData && (
            <div className="rounded-xl border bg-muted/20 p-4 space-y-4">
              <div className="flex flex-col sm:flex-row gap-5 items-center sm:items-start">
                <div className="rounded-lg bg-white p-2 border shrink-0">
                  <img
                    src={setupData.qrCodeDataUrl}
                    alt="Google Authenticator QR code"
                    className="h-44 w-44"
                    data-testid="img-mfa-qr"
                  />
                </div>
                <div className="space-y-3 flex-1 min-w-0">
                  <p className="text-sm font-medium">
                    {t("admin_mfa.scan_step", "1. Open Google Authenticator and scan this QR code.")}
                  </p>
                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground">
                      {t("admin_mfa.manual_key", "Or enter this setup key manually:")}
                    </Label>
                    <div className="flex items-center gap-2">
                      <code
                        className="rounded border bg-background px-2.5 py-1.5 text-xs font-mono break-all select-all"
                        dir="ltr"
                      >
                        {setupData.secret}
                      </code>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => copyText(setupData.secret, "Setup key")}
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>

                  <div className="space-y-1.5 pt-1">
                    <Label htmlFor="mfa-setup-code" className="text-sm font-medium">
                      {t("admin_mfa.enter_code_step", "2. Enter the 6-digit code shown in the app:")}
                    </Label>
                    <div className="flex flex-wrap gap-2">
                      <Input
                        id="mfa-setup-code"
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={6}
                        dir="ltr"
                        value={setupCode}
                        onChange={(e) => setSetupCode(toAsciiDigits(e.target.value).replace(/\D/g, "").slice(0, 6))}
                        placeholder="000000"
                        className="w-36 text-center tracking-widest font-mono"
                        data-testid="input-mfa-setup-code"
                      />
                      <Button
                        type="button"
                        onClick={() => confirmSetupMutation.mutate(setupCode)}
                        disabled={confirmSetupMutation.isPending || setupCode.length !== 6}
                        data-testid="button-confirm-mfa-setup"
                      >
                        {confirmSetupMutation.isPending && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
                        {t("admin_mfa.verify_enable", "Verify & Enable")}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => {
                          setSetupData(null);
                          setSetupCode("");
                        }}
                      >
                        {t("common.cancel", "Cancel")}
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {myStatus?.enabled && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/20 p-3.5">
              <div className="flex items-center gap-2 text-sm">
                <KeyRound className="h-4 w-4 text-primary" />
                <span>
                  {t("admin_mfa.recovery_remaining", "{{count}} recovery code(s) remaining", {
                    count: myStatus.recoveryCodesRemaining,
                  })}
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setRegenOpen(true)}
                  data-testid="button-open-regen-codes"
                >
                  <RefreshCw className="me-1.5 h-3.5 w-3.5" />
                  {t("admin_mfa.regenerate_codes", "Regenerate Codes")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="text-destructive hover:text-destructive"
                  onClick={() => setDisableOpen(true)}
                  disabled={disableBlockedByPolicy}
                  data-testid="button-open-disable-mfa"
                >
                  {t("admin_mfa.disable_button", "Disable MFA")}
                </Button>
              </div>
            </div>
          )}

          {recoveryCodes && recoveryCodes.length > 0 && (
            <div
              className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 p-4 space-y-3"
              data-testid="box-recovery-codes"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold text-amber-900 dark:text-amber-200">
                    {t("admin_mfa.save_recovery_title", "Save your recovery codes now")}
                  </p>
                  <p className="text-xs text-amber-800 dark:text-amber-300">
                    {t(
                      "admin_mfa.save_recovery_desc",
                      "Each code works once if you lose access to Google Authenticator. They will not be shown again.",
                    )}
                  </p>
                </div>
                <div className="flex gap-1.5 shrink-0">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => copyText(recoveryCodes.join("\n"), "Recovery codes")}
                  >
                    <Copy className="me-1 h-3.5 w-3.5" />
                    {t("common.copy", "Copy")}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => downloadRecoveryCodes(recoveryCodes)}
                  >
                    <Download className="me-1 h-3.5 w-3.5" />
                    {t("common.download", "Download")}
                  </Button>
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2" dir="ltr">
                {recoveryCodes.map((c) => (
                  <code
                    key={c}
                    className="rounded border bg-background px-2 py-1 text-center text-xs font-mono"
                  >
                    {c}
                  </code>
                ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── Dialog: Regenerate Recovery Codes ───────────────────────────────── */}
      <Dialog open={regenOpen} onOpenChange={setRegenOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("admin_mfa.regenerate_codes", "Regenerate Recovery Codes")}</DialogTitle>
            <DialogDescription>
              {t(
                "admin_mfa.regen_desc",
                "Enter your current 6-digit Google Authenticator code. Previous unused codes will stop working.",
              )}
            </DialogDescription>
          </DialogHeader>
          <Input
            type="text"
            inputMode="numeric"
            maxLength={6}
            dir="ltr"
            value={regenCode}
            onChange={(e) => setRegenCode(toAsciiDigits(e.target.value).replace(/\D/g, "").slice(0, 6))}
            placeholder="000000"
            className="text-center tracking-widest font-mono"
          />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setRegenOpen(false)}>
              {t("common.cancel", "Cancel")}
            </Button>
            <Button
              type="button"
              onClick={() => regenMutation.mutate(regenCode)}
              disabled={regenMutation.isPending || regenCode.length !== 6}
            >
              {regenMutation.isPending && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
              {t("admin_mfa.regenerate", "Regenerate")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Dialog: Disable MFA ─────────────────────────────────────────────── */}
      <Dialog open={disableOpen} onOpenChange={setDisableOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("admin_mfa.disable_button", "Disable MFA")}</DialogTitle>
            <DialogDescription>
              {requiresPasswordToDisable
                ? t(
                    "admin_mfa.disable_desc",
                    "Confirm your account password and a current 6-digit authenticator code.",
                  )
                : t(
                    "mfa_security.disable_desc_oauth",
                    "Enter a current 6-digit code from your authenticator app to disable MFA.",
                  )}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {requiresPasswordToDisable && (
              <div className="space-y-1.5">
                <Label>{t("common.password", "Password")}</Label>
                <Input
                  type="password"
                  value={disablePassword}
                  onChange={(e) => setDisablePassword(e.target.value)}
                />
              </div>
            )}
            <div className="space-y-1.5">
              <Label>{t("admin_mfa.auth_code", "Authenticator code")}</Label>
              <Input
                type="text"
                inputMode="numeric"
                maxLength={6}
                dir="ltr"
                value={disableCode}
                onChange={(e) => setDisableCode(toAsciiDigits(e.target.value).replace(/\D/g, "").slice(0, 6))}
                placeholder="000000"
                className="text-center tracking-widest font-mono"
              />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setDisableOpen(false)}>
              {t("common.cancel", "Cancel")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => disableMutation.mutate()}
              disabled={disableSubmitDisabled}
            >
              {disableMutation.isPending && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
              {t("admin_mfa.disable_confirm", "Disable MFA")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export default MfaSecurityCard;
