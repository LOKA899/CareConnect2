import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  ShieldCheck, Mail, Smartphone, Loader2,
  RotateCcw, Lock, Info,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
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
import { isGlobalAdmin as isGlobalAdminRole } from "@/lib/roles";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { MfaSecurityCard, type AdminMfaMode, type MfaStatusResponse } from "@/components/security/MfaSecurityCard";

interface MfaPolicy {
  mode: AdminMfaMode;
  allowTotp: boolean;
  allowEmailOtp: boolean;
  emailConfigured: boolean;
  updatedBy: string | null;
  updatedAt: string | null;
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
  const isGlobalAdmin = isGlobalAdminRole(user?.role);

  // ── Personal MFA status (used for policy self-lockout hint) ───────────────
  const {
    data: myStatus,
    refetch: refetchMyStatus,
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
    setDraftTotp(policyData.mode === "off" ? false : policyData.allowTotp);
    setDraftEmailOtp(policyData.mode === "off" ? false : policyData.allowEmailOtp);
  }, [policyData]);

  const handleModeChange = (nextMode: AdminMfaMode) => {
    setDraftMode(nextMode);
    if (nextMode === "off") {
      setDraftTotp(false);
      setDraftEmailOtp(false);
    } else if (!draftTotp && !draftEmailOtp) {
      setDraftTotp(true);
    }
  };

  const handleTotpToggle = (checked: boolean) => {
    setDraftTotp(checked);
    if (checked && draftMode === "off") {
      setDraftMode("optional");
    } else if (!checked && !draftEmailOtp && draftMode !== "required") {
      setDraftMode("off");
    }
  };

  const handleEmailOtpToggle = (checked: boolean) => {
    setDraftEmailOtp(checked);
    if (checked && draftMode === "off") {
      setDraftMode("optional");
    } else if (!checked && !draftTotp && draftMode !== "required") {
      setDraftMode("off");
    }
  };

  const savePolicyMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("PATCH", "/api/admin/mfa/policy", {
        mode: draftMode,
        allowTotp: draftMode === "off" ? false : draftTotp,
        allowEmailOtp: draftMode === "off" ? false : draftEmailOtp,
      });
      return res.json();
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["/api/admin/mfa/policy"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/auth/mfa/status"] }),
        refetchPolicy(),
        refetchMyStatus(),
      ]);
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

  const savedEffectiveTotp = policyData ? (policyData.mode === "off" ? false : policyData.allowTotp) : true;
  const savedEffectiveEmail = policyData ? (policyData.mode === "off" ? false : policyData.allowEmailOtp) : false;
  const draftEffectiveTotp = draftMode === "off" ? false : draftTotp;
  const draftEffectiveEmail = draftMode === "off" ? false : draftEmailOtp;

  const policyDirty =
    policyData &&
    (draftMode !== policyData.mode ||
      draftEffectiveTotp !== savedEffectiveTotp ||
      draftEffectiveEmail !== savedEffectiveEmail);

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
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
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
              </div>
              {policyData && (
                <Badge
                  variant={policyData.mode === "off" ? "outline" : "secondary"}
                  className={
                    policyData.mode === "off"
                      ? "text-muted-foreground"
                      : policyData.mode === "required"
                      ? "bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300"
                      : ""
                  }
                >
                  {policyData.mode === "off"
                    ? t("admin_mfa.mode_off", "Off (disabled)")
                    : policyData.mode === "required"
                    ? t("admin_mfa.mode_required", "Required for all admins")
                    : t("admin_mfa.mode_optional", "Optional (recommended rollout)")}
                </Badge>
              )}
            </div>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid sm:grid-cols-2 gap-4 items-start">
              <div className="space-y-2">
                <Label htmlFor="admin-mfa-mode">{t("admin_mfa.enforcement_mode", "Enforcement Mode")}</Label>
                <Select value={draftMode} onValueChange={(v) => handleModeChange(v as AdminMfaMode)}>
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
                    checked={draftEffectiveTotp}
                    onCheckedChange={handleTotpToggle}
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
                    checked={draftEffectiveEmail}
                    onCheckedChange={handleEmailOtpToggle}
                    disabled={!policyData?.emailConfigured && !draftEffectiveEmail}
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

            <div className="flex flex-wrap items-center justify-end gap-3">
              {policyDirty && (
                <span className="text-xs font-medium text-amber-600 dark:text-amber-400">
                  {t("admin_mfa.unsaved_policy_changes", "Unsaved policy changes — click Save Policy to apply.")}
                </span>
              )}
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
      <MfaSecurityCard
        isAdmin
        onStatusChange={async () => {
          if (isGlobalAdmin) await refetchCompliance();
        }}
      />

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
