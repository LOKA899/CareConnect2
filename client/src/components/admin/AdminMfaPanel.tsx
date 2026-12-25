import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  ShieldCheck, ShieldAlert, KeyRound, Mail, Smartphone, Loader2,
  Copy, Download, CheckCircle, RefreshCw, RotateCcw, Lock, Info,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/lib/auth";
import { apiRequest } from "@/lib/queryClient";
import { toAsciiDigits } from "@shared/phone";

type AdminMfaMode = "off" | "optional" | "required";

interface MfaPolicy {
  mode: AdminMfaMode;
  allowTotp: boolean;
  allowEmailOtp: boolean;
  emailConfigured: boolean;
  updatedBy: string | null;
  updatedAt: string | null;
}

interface MfaStatusResponse {
  enabled: boolean;
  recoveryCodesRemaining: number;
  policy: {
    mode: AdminMfaMode;
    allowTotp: boolean;
    allowEmailOtp: boolean;
    emailConfigured: boolean;
  };
}

interface AdminComplianceRow {
  id: string;
  email: string;
  first_name: string | null;
  last_name: string | null;
  role: string;
  mfa_enabled: boolean | null;
  mfa_created_at: string | null;
  recovery_codes_remaining: number;
}

interface AdminComplianceResponse {
  summary: {
    total: number;
    enabled: number;
    disabled: number;
    complianceRate: number;
  };
  admins: AdminComplianceRow[];
}

export default function AdminMfaPanel() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { user } = useAuth();
  const isGlobalAdmin = user?.role === "global_admin";

  // ── Personal MFA status ───────────────────────────────────────────────────
  const {
    data: myStatus,
    refetch: refetchMyStatus,
    isLoading: loadingMyStatus,
  } = useQuery<MfaStatusResponse>({
    queryKey: ["/api/auth/mfa/status"],
    queryFn: async () => (await apiRequest("GET", "/api/auth/mfa/status")).json(),
  });

  // ── Global Admin Policy ───────────────────────────────────────────────────
  const {
    data: policyData,
    refetch: refetchPolicy,
  } = useQuery<MfaPolicy>({
    queryKey: ["/api/admin/mfa/policy"],
    queryFn: async () => (await apiRequest("GET", "/api/admin/mfa/policy")).json(),
    enabled: isGlobalAdmin,
  });

  const [draftMode, setDraftMode] = useState<AdminMfaMode>("optional");
  const [draftTotp, setDraftTotp] = useState(true);
  const [draftEmailOtp, setDraftEmailOtp] = useState(false);

  useEffect(() => {
    if (!policyData) return;
    setDraftMode(policyData.mode);
    setDraftTotp(policyData.allowTotp);
    setDraftEmailOtp(policyData.allowEmailOtp);
  }, [policyData]);

  const savePolicyMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("PATCH", "/api/admin/mfa/policy", {
        mode: draftMode,
        allowTotp: draftTotp,
        allowEmailOtp: draftEmailOtp,
      });
      return res.json();
    },
    onSuccess: async () => {
      await Promise.all([refetchPolicy(), refetchMyStatus()]);
      toast({
        title: t("admin_mfa.policy_saved", "MFA policy updated"),
        description: t("admin_mfa.policy_saved_desc", "Changes apply immediately on the next admin sign-in."),
      });
    },
    onError: (err: any) => {
      toast({
        title: t("admin_mfa.policy_save_failed", "Couldn't update policy"),
        description: err?.message,
        variant: "destructive",
      });
    },
  });

  // ── Admin Compliance Table (Global Admin) ─────────────────────────────────
  const {
    data: complianceData,
    refetch: refetchCompliance,
  } = useQuery<AdminComplianceResponse>({
    queryKey: ["/api/admin/mfa/status"],
    queryFn: async () => (await apiRequest("GET", "/api/admin/mfa/status")).json(),
    enabled: isGlobalAdmin,
  });

  const [resetTarget, setResetTarget] = useState<AdminComplianceRow | null>(null);
  const resetAdminMfaMutation = useMutation({
    mutationFn: async (targetUserId: string) => {
      const res = await apiRequest("POST", `/api/admin/mfa/reset/${targetUserId}`);
      return res.json();
    },
    onSuccess: async (data: any) => {
      setResetTarget(null);
      await refetchCompliance();
      toast({
        title: t("admin_mfa.reset_done", "Admin MFA reset"),
        description: data?.message,
      });
    },
    onError: (err: any) => {
      toast({
        title: t("admin_mfa.reset_failed", "Couldn't reset MFA"),
        description: err?.message,
        variant: "destructive",
      });
    },
  });

  // ── Google Authenticator Setup State ──────────────────────────────────────
  const [setupData, setSetupData] = useState<{ secret: string; qrCodeDataUrl: string } | null>(null);
  const [setupCode, setSetupCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);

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
      await Promise.all([refetchMyStatus(), isGlobalAdmin ? refetchCompliance() : Promise.resolve()]);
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

  // ── Regenerate Recovery Codes Dialog ──────────────────────────────────────
  const [regenOpen, setRegenOpen] = useState(false);
  const [regenCode, setRegenCode] = useState("");
  const regenMutation = useMutation({
    mutationFn: async (code: string) => {
      const res = await apiRequest("POST", "/api/auth/mfa/recovery-codes/regenerate", { code });
      return res.json();
    },
    onSuccess: async (data: { recoveryCodes?: string[] }) => {
      setRegenOpen(false);
      setRegenCode("");
      setRecoveryCodes(data.recoveryCodes || []);
      await Promise.all([refetchMyStatus(), isGlobalAdmin ? refetchCompliance() : Promise.resolve()]);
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

  // ── Disable MFA Dialog ────────────────────────────────────────────────────
  const [disableOpen, setDisableOpen] = useState(false);
  const [disablePassword, setDisablePassword] = useState("");
  const [disableCode, setDisableCode] = useState("");
  const disableMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/auth/mfa/disable", {
        password: disablePassword,
        code: toAsciiDigits(disableCode).trim(),
      });
      return res.json();
    },
    onSuccess: async () => {
      setDisableOpen(false);
      setDisablePassword("");
      setDisableCode("");
      setRecoveryCodes(null);
      await Promise.all([refetchMyStatus(), isGlobalAdmin ? refetchCompliance() : Promise.resolve()]);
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
    const content = `GoldenLife Admin Recovery Codes\nGenerated: ${new Date().toISOString()}\n\n${codes.join("\n")}\n\nEach code can only be used once. Keep this file safe.`;
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "goldenlife-recovery-codes.txt";
    a.click();
    URL.revokeObjectURL(url);
  };

  const policyDirty =
    policyData &&
    (draftMode !== policyData.mode ||
      draftTotp !== policyData.allowTotp ||
      draftEmailOtp !== policyData.allowEmailOtp);

  return (
    <div className="space-y-6" data-testid="panel-admin-mfa">
      <div className="flex items-start gap-3">
        <div className="rounded-xl bg-primary/10 p-2.5 text-primary shrink-0">
          <ShieldCheck className="h-5 w-5" />
        </div>
        <div>
          <h2 className="text-xl font-bold">{t("admin_mfa.title", "Security & MFA")}</h2>
          <p className="text-sm text-muted-foreground">
            {t(
              "admin_mfa.subtitle",
              "Configure admin multi-factor authentication policy, set up Google Authenticator, and monitor admin compliance.",
            )}
          </p>
        </div>
      </div>

      {/* ── Card 1: Global Admin MFA Policy ─────────────────────────────────── */}
      {isGlobalAdmin && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Lock className="h-4 w-4 text-primary" />
              {t("admin_mfa.policy_title", "Admin MFA Policy")}
            </CardTitle>
            <CardDescription>
              {t(
                "admin_mfa.policy_desc",
                "Applies to all admin, country admin, and global admin accounts at sign-in.",
              )}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid sm:grid-cols-2 gap-4 items-start">
              <div className="space-y-2">
                <Label htmlFor="admin-mfa-mode">{t("admin_mfa.enforcement_mode", "Enforcement Mode")}</Label>
                <Select value={draftMode} onValueChange={(v) => setDraftMode(v as AdminMfaMode)}>
                  <SelectTrigger id="admin-mfa-mode" data-testid="select-admin-mfa-mode">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="off">{t("admin_mfa.mode_off", "Off (disabled)")}</SelectItem>
                    <SelectItem value="optional">{t("admin_mfa.mode_optional", "Optional (recommended rollout)")}</SelectItem>
                    <SelectItem value="required">{t("admin_mfa.mode_required", "Required for all admins")}</SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  {draftMode === "required"
                    ? t("admin_mfa.mode_required_hint", "Unenrolled admins will be prompted to scan a Google Authenticator QR code before entering the dashboard.")
                    : draftMode === "optional"
                    ? t("admin_mfa.mode_optional_hint", "Admins who enable Google Authenticator will be prompted at every sign-in.")
                    : t("admin_mfa.mode_off_hint", "Admin MFA challenges are paused until turned back on.")}
                </p>
              </div>

              <div className="space-y-3 rounded-lg border bg-muted/20 p-3.5">
                <div className="flex items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <Label className="flex items-center gap-1.5 text-sm font-medium">
                      <Smartphone className="h-3.5 w-3.5 text-primary" />
                      {t("admin_mfa.method_totp", "Google Authenticator (TOTP)")}
                    </Label>
                    <p className="text-xs text-muted-foreground">
                      {t("admin_mfa.method_totp_desc", "Free, works offline, works with Google/Microsoft Authenticator & 1Password.")}
                    </p>
                  </div>
                  <Switch
                    checked={draftTotp}
                    onCheckedChange={setDraftTotp}
                    data-testid="switch-mfa-totp"
                  />
                </div>

                <div className="flex items-center justify-between gap-3 pt-2 border-t">
                  <div className="space-y-0.5">
                    <Label className="flex items-center gap-1.5 text-sm font-medium">
                      <Mail className="h-3.5 w-3.5 text-primary" />
                      {t("admin_mfa.method_email", "Email OTP Backup")}
                    </Label>
                    <p className="text-xs text-muted-foreground">
                      {policyData?.emailConfigured
                        ? t("admin_mfa.method_email_ready", "Free backup code sent via Resend.")
                        : t("admin_mfa.method_email_missing", "Requires RESEND_API_KEY on the server.")}
                    </p>
                  </div>
                  <Switch
                    checked={draftEmailOtp}
                    onCheckedChange={setDraftEmailOtp}
                    disabled={!policyData?.emailConfigured && !draftEmailOtp}
                    data-testid="switch-mfa-email"
                  />
                </div>
              </div>
            </div>

            {draftMode === "required" && !myStatus?.enabled && draftTotp && !draftEmailOtp && (
              <div className="flex items-start gap-2 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                <Info className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                <span>
                  {t(
                    "admin_mfa.enroll_self_first",
                    "Set up Google Authenticator on your own account below before switching enforcement to Required.",
                  )}
                </span>
              </div>
            )}

            <div className="flex justify-end">
              <Button
                onClick={() => savePolicyMutation.mutate()}
                disabled={savePolicyMutation.isPending || !policyDirty}
                data-testid="button-save-mfa-policy"
              >
                {savePolicyMutation.isPending && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
                {t("admin_mfa.save_policy", "Save Policy")}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* ── Card 2: My Google Authenticator Setup ───────────────────────────── */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base flex items-center gap-2">
                <Smartphone className="h-4 w-4 text-primary" />
                {t("admin_mfa.my_authenticator", "My Google Authenticator")}
              </CardTitle>
              <CardDescription>
                {t(
                  "admin_mfa.my_authenticator_desc",
                  "Protect your admin account with 6-digit codes from Google Authenticator or any TOTP app.",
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
              <Badge variant="outline" className="bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/30 dark:text-amber-300 gap-1">
                <ShieldAlert className="h-3 w-3" />
                {t("admin_mfa.not_enabled", "Not enabled")}
              </Badge>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {!myStatus?.enabled && !setupData && (
            <Button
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
                        onClick={() => { setSetupData(null); setSetupCode(""); }}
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
                  disabled={myStatus.policy.mode === "required"}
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
              <div className="flex items-start justify-between gap-2">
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

      {/* ── Card 3: Admin MFA Compliance Table (Global Admin) ───────────────── */}
      {isGlobalAdmin && complianceData && (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="text-base">{t("admin_mfa.compliance_title", "Admin MFA Compliance")}</CardTitle>
                <CardDescription>
                  {t(
                    "admin_mfa.compliance_desc",
                    "{{enabled}} of {{total}} admin accounts protected ({{rate}}%)",
                    {
                      enabled: complianceData.summary.enabled,
                      total: complianceData.summary.total,
                      rate: complianceData.summary.complianceRate,
                    },
                  )}
                </CardDescription>
              </div>
              <Badge variant="outline">
                {complianceData.summary.complianceRate}% {t("admin_mfa.protected", "protected")}
              </Badge>
            </div>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-start text-xs text-muted-foreground">
                    <th className="py-2 pe-3 font-medium text-start">{t("common.admin", "Admin")}</th>
                    <th className="py-2 px-3 font-medium text-start">{t("common.role", "Role")}</th>
                    <th className="py-2 px-3 font-medium text-start">{t("common.status", "Status")}</th>
                    <th className="py-2 px-3 font-medium text-start">{t("admin_mfa.codes_left", "Codes Left")}</th>
                    <th className="py-2 ps-3 font-medium text-end">{t("common.actions", "Actions")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {complianceData.admins.map((admin) => (
                    <tr key={admin.id}>
                      <td className="py-2.5 pe-3">
                        <div className="font-medium">
                          {[admin.first_name, admin.last_name].filter(Boolean).join(" ") || admin.email}
                        </div>
                        <div className="text-xs text-muted-foreground">{admin.email}</div>
                      </td>
                      <td className="py-2.5 px-3">
                        <Badge variant="secondary" className="text-xs">{admin.role}</Badge>
                      </td>
                      <td className="py-2.5 px-3">
                        {admin.mfa_enabled ? (
                          <Badge className="bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 text-xs">
                            {t("admin_mfa.enabled", "Enabled")}
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="text-amber-700 border-amber-200 text-xs">
                            {t("admin_mfa.not_enabled", "Not enabled")}
                          </Badge>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-muted-foreground">
                        {admin.mfa_enabled ? admin.recovery_codes_remaining : "—"}
                      </td>
                      <td className="py-2.5 ps-3 text-end">
                        {admin.mfa_enabled && admin.id !== user?.id ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setResetTarget(admin)}
                            data-testid={`button-reset-mfa-${admin.id}`}
                          >
                            <RotateCcw className="me-1 h-3 w-3" />
                            {t("admin_mfa.reset", "Reset")}
                          </Button>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* ── Dialog: Regenerate Recovery Codes ───────────────────────────────── */}
      <Dialog open={regenOpen} onOpenChange={setRegenOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("admin_mfa.regenerate_codes", "Regenerate Recovery Codes")}</DialogTitle>
            <DialogDescription>
              {t("admin_mfa.regen_desc", "Enter your current 6-digit Google Authenticator code. Previous unused codes will stop working.")}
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
            <Button variant="ghost" onClick={() => setRegenOpen(false)}>{t("common.cancel", "Cancel")}</Button>
            <Button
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
              {t("admin_mfa.disable_desc", "Confirm your account password and a current 6-digit authenticator code.")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>{t("common.password", "Password")}</Label>
              <Input
                type="password"
                value={disablePassword}
                onChange={(e) => setDisablePassword(e.target.value)}
              />
            </div>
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
            <Button variant="ghost" onClick={() => setDisableOpen(false)}>{t("common.cancel", "Cancel")}</Button>
            <Button
              variant="destructive"
              onClick={() => disableMutation.mutate()}
              disabled={disableMutation.isPending || !disablePassword || disableCode.length !== 6}
            >
              {disableMutation.isPending && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
              {t("admin_mfa.disable_confirm", "Disable MFA")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Dialog: Reset Another Admin's MFA ───────────────────────────────── */}
      <Dialog open={Boolean(resetTarget)} onOpenChange={(open) => !open && setResetTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("admin_mfa.reset_admin_title", "Reset Admin MFA")}</DialogTitle>
            <DialogDescription>
              {t(
                "admin_mfa.reset_admin_desc",
                "This clears Google Authenticator and revokes active sessions for {{email}}. They will need to set it up again on their next sign-in if policy requires MFA.",
                { email: resetTarget?.email ?? "" },
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setResetTarget(null)}>{t("common.cancel", "Cancel")}</Button>
            <Button
              variant="destructive"
              onClick={() => resetTarget && resetAdminMfaMutation.mutate(resetTarget.id)}
              disabled={resetAdminMfaMutation.isPending}
            >
              {resetAdminMfaMutation.isPending && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
              {t("admin_mfa.reset_confirm", "Reset MFA")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
