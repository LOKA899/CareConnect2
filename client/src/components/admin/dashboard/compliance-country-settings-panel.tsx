import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { apiRequest } from "@/lib/queryClient";
import { formatDateTime } from "@/lib/datetime";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import {
  Building2,
  Database,
  ExternalLink,
  Globe,
  RefreshCw,
  Save,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import type {
  ComplianceCountryCode,
  CookieConsentMode,
} from "@shared/legal-compliance";

interface ComplianceSettingsRow {
  country_code: ComplianceCountryCode;
  display_name: string;
  default_language: "hu" | "fa";
  regulatory_framework: string;
  legal_entity_name: string;
  legal_address: string | null;
  registration_number: string | null;
  dpo_name: string | null;
  privacy_email: string | null;
  support_email: string | null;
  contact_phone: string | null;
  supervisory_authority_name: string | null;
  supervisory_authority_url: string | null;
  data_residency_region: string | null;
  cross_border_transfer_note: string | null;
  minimum_legal_age: number;
  cookie_consent_mode: CookieConsentMode;
  cookie_banner_enabled: boolean;
  requires_explicit_health_consent: boolean;
  require_guardian_for_minors: boolean;
  deletion_request_sla_days: number;
  export_request_sla_days: number;
  retain_medical_records_years: number;
  retain_invoices_years: number;
  retain_appointments_years: number;
  retain_audit_logs_days: number;
  retain_notifications_days: number;
  retain_system_events_days: number;
  inactive_account_cleanup_days: number | null;
  deleted_account_grace_days: number;
  additional_notes: string | null;
  updated_at: string;
}

interface PrivacyRequestRow {
  id: string;
  request_type: string;
  status: string;
  notes?: string | null;
  admin_notes?: string | null;
  country_code?: string | null;
  user_email: string;
  first_name?: string;
  last_name?: string;
  role: string;
  created_at: string;
  completed_at?: string | null;
}

interface SettingsFormState {
  displayName: string;
  defaultLanguage: "hu" | "fa";
  regulatoryFramework: string;
  legalEntityName: string;
  legalAddress: string;
  registrationNumber: string;
  dpoName: string;
  privacyEmail: string;
  supportEmail: string;
  contactPhone: string;
  supervisoryAuthorityName: string;
  supervisoryAuthorityUrl: string;
  dataResidencyRegion: string;
  crossBorderTransferNote: string;
  minimumLegalAge: string;
  cookieConsentMode: CookieConsentMode;
  cookieBannerEnabled: boolean;
  requiresExplicitHealthConsent: boolean;
  requireGuardianForMinors: boolean;
  deletionRequestSlaDays: string;
  exportRequestSlaDays: string;
  retainMedicalRecordsYears: string;
  retainInvoicesYears: string;
  retainAppointmentsYears: string;
  retainAuditLogsDays: string;
  retainNotificationsDays: string;
  retainSystemEventsDays: string;
  inactiveAccountCleanupDays: string;
  deletedAccountGraceDays: string;
  additionalNotes: string;
}

function rowToForm(row: ComplianceSettingsRow): SettingsFormState {
  return {
    displayName: row.display_name ?? "",
    defaultLanguage: row.default_language === "fa" ? "fa" : "hu",
    regulatoryFramework: row.regulatory_framework ?? "",
    legalEntityName: row.legal_entity_name ?? "",
    legalAddress: row.legal_address ?? "",
    registrationNumber: row.registration_number ?? "",
    dpoName: row.dpo_name ?? "",
    privacyEmail: row.privacy_email ?? "",
    supportEmail: row.support_email ?? "",
    contactPhone: row.contact_phone ?? "",
    supervisoryAuthorityName: row.supervisory_authority_name ?? "",
    supervisoryAuthorityUrl: row.supervisory_authority_url ?? "",
    dataResidencyRegion: row.data_residency_region ?? "",
    crossBorderTransferNote: row.cross_border_transfer_note ?? "",
    minimumLegalAge: String(row.minimum_legal_age ?? 18),
    cookieConsentMode: row.cookie_consent_mode ?? "opt_in",
    cookieBannerEnabled: Boolean(row.cookie_banner_enabled),
    requiresExplicitHealthConsent: Boolean(row.requires_explicit_health_consent),
    requireGuardianForMinors: Boolean(row.require_guardian_for_minors),
    deletionRequestSlaDays: String(row.deletion_request_sla_days ?? 30),
    exportRequestSlaDays: String(row.export_request_sla_days ?? 30),
    retainMedicalRecordsYears: String(row.retain_medical_records_years ?? 10),
    retainInvoicesYears: String(row.retain_invoices_years ?? 8),
    retainAppointmentsYears: String(row.retain_appointments_years ?? 5),
    retainAuditLogsDays: String(row.retain_audit_logs_days ?? 365),
    retainNotificationsDays: String(row.retain_notifications_days ?? 90),
    retainSystemEventsDays: String(row.retain_system_events_days ?? 90),
    inactiveAccountCleanupDays:
      row.inactive_account_cleanup_days != null ? String(row.inactive_account_cleanup_days) : "",
    deletedAccountGraceDays: String(row.deleted_account_grace_days ?? 30),
    additionalNotes: row.additional_notes ?? "",
  };
}

function configText(t: any, key: string, fallback: string) {
  return String(t(`admin.config.${key}`, { defaultValue: fallback }));
}

export function ComplianceCountrySettingsPanel({
  selectedCountry,
  onSelectCountry,
}: {
  selectedCountry: ComplianceCountryCode;
  onSelectCountry: (cc: ComplianceCountryCode) => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { toast } = useToast();

  const { data: settingsRows = [], isLoading } = useQuery<ComplianceSettingsRow[]>({
    queryKey: ["/api/admin/compliance/settings"],
    queryFn: () => apiRequest("GET", "/api/admin/compliance/settings").then((r) => r.json()),
  });

  const activeRow =
    settingsRows.find((r) => r.country_code === selectedCountry) ?? settingsRows[0] ?? null;

  const [form, setForm] = useState<SettingsFormState | null>(null);
  const [requestStatusFilter, setRequestStatusFilter] = useState<string>("all");
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});

  useEffect(() => {
    if (activeRow) {
      setForm(rowToForm(activeRow));
    }
  }, [activeRow?.country_code, activeRow?.updated_at]);

  const availableCountries = settingsRows.map((r) => r.country_code);
  const effectiveCountry = activeRow?.country_code ?? selectedCountry;

  const { data: privacyData, isLoading: isLoadingRequests } = useQuery<{
    total: number;
    requests: PrivacyRequestRow[];
  }>({
    queryKey: ["/api/admin/privacy-requests", effectiveCountry, requestStatusFilter],
    queryFn: () => {
      const qs = new URLSearchParams({ country: effectiveCountry });
      if (requestStatusFilter !== "all") qs.set("status", requestStatusFilter);
      return apiRequest("GET", `/api/admin/privacy-requests?${qs.toString()}`).then((r) => r.json());
    },
  });

  const saveMut = useMutation({
    mutationFn: async () => {
      if (!form) throw new Error("Nothing to save");
      const payload = {
        displayName: form.displayName.trim(),
        defaultLanguage: form.defaultLanguage,
        regulatoryFramework: form.regulatoryFramework.trim(),
        legalEntityName: form.legalEntityName.trim(),
        legalAddress: form.legalAddress.trim() || null,
        registrationNumber: form.registrationNumber.trim() || null,
        dpoName: form.dpoName.trim() || null,
        privacyEmail: form.privacyEmail.trim() || null,
        supportEmail: form.supportEmail.trim() || null,
        contactPhone: form.contactPhone.trim() || null,
        supervisoryAuthorityName: form.supervisoryAuthorityName.trim() || null,
        supervisoryAuthorityUrl: form.supervisoryAuthorityUrl.trim() || null,
        dataResidencyRegion: form.dataResidencyRegion.trim() || null,
        crossBorderTransferNote: form.crossBorderTransferNote.trim() || null,
        minimumLegalAge: Number(form.minimumLegalAge) || 18,
        cookieConsentMode: form.cookieConsentMode,
        cookieBannerEnabled: form.cookieBannerEnabled,
        requiresExplicitHealthConsent: form.requiresExplicitHealthConsent,
        requireGuardianForMinors: form.requireGuardianForMinors,
        deletionRequestSlaDays: Number(form.deletionRequestSlaDays) || 30,
        exportRequestSlaDays: Number(form.exportRequestSlaDays) || 30,
        retainMedicalRecordsYears: Number(form.retainMedicalRecordsYears) || 10,
        retainInvoicesYears: Number(form.retainInvoicesYears) || 8,
        retainAppointmentsYears: Number(form.retainAppointmentsYears) || 5,
        retainAuditLogsDays: Number(form.retainAuditLogsDays) || 365,
        retainNotificationsDays: Number(form.retainNotificationsDays) || 90,
        retainSystemEventsDays: Number(form.retainSystemEventsDays) || 90,
        inactiveAccountCleanupDays: form.inactiveAccountCleanupDays.trim()
          ? Number(form.inactiveAccountCleanupDays)
          : null,
        deletedAccountGraceDays: Number(form.deletedAccountGraceDays) || 30,
        additionalNotes: form.additionalNotes.trim() || null,
      };
      const res = await apiRequest("PUT", `/api/admin/compliance/settings/${effectiveCountry}`, payload);
      return res.json();
    },
    onSuccess: () => {
      toast({
        title: configText(t, "compliance_saved", "Compliance settings saved"),
        description: t("legal_admin.compliance_updated_desc", {
          country: effectiveCountry === "HU" ? t("legal_admin.country_hu", "Hungary (HU)") : t("legal_admin.country_ir", "Iran (IR)"),
          defaultValue: "Updated legal & data management settings for {{country}}.",
        }),
      });
      qc.invalidateQueries({ queryKey: ["/api/admin/compliance/settings"] });
      qc.invalidateQueries({ queryKey: ["/api/admin/retention-policy"] });
      qc.invalidateQueries({ queryKey: ["/api/compliance/public", effectiveCountry] });
    },
    onError: (e: any) => {
      toast({
        title: configText(t, "error", "Error"),
        description: e?.message || "Failed to save compliance settings",
        variant: "destructive",
      });
    },
  });

  const updateRequestMut = useMutation({
    mutationFn: ({ id, status, adminNotes }: { id: string; status: string; adminNotes?: string }) =>
      apiRequest("PATCH", `/api/admin/privacy-requests/${id}`, { status, adminNotes }).then((r) => r.json()),
    onSuccess: () => {
      toast({ title: t("legal_admin.privacy_request_updated", "Privacy request updated") });
      qc.invalidateQueries({ queryKey: ["/api/admin/privacy-requests"] });
    },
    onError: (e: any) => {
      toast({ title: t("common.error", "Error"), description: e?.message || t("common.update_failed", "Update failed"), variant: "destructive" });
    },
  });

  if (isLoading || !form) {
    return (
      <div className="flex items-center justify-center py-12 text-muted-foreground">
        <RefreshCw className="h-5 w-5 animate-spin mr-2" />
        {configText(t, "loading", "Loading…")}
      </div>
    );
  }

  const update = <K extends keyof SettingsFormState>(key: K, val: SettingsFormState[K]) => {
    setForm((prev) => (prev ? { ...prev, [key]: val } : prev));
  };

  return (
    <div className="space-y-6">
      {/* Country switcher + quick live page preview links */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/30 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Globe className="h-4 w-4 text-primary" />
          <span className="text-sm font-semibold mr-2">Country Profile:</span>
          {(availableCountries.length > 0 ? availableCountries : (["HU", "IR"] as ComplianceCountryCode[])).map(
            (cc) => (
              <Button
                key={cc}
                type="button"
                size="sm"
                variant={effectiveCountry === cc ? "default" : "outline"}
                onClick={() => onSelectCountry(cc)}
                data-testid={`button-compliance-country-${cc}`}
              >
                {cc === "HU" ? "Hungary (HU)" : "Iran (IR)"}
              </Button>
            ),
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href={`/terms?country=${effectiveCountry}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
          >
            Terms <ExternalLink className="h-3 w-3" />
          </a>
          <span className="text-muted-foreground text-xs">·</span>
          <a
            href={`/privacy?country=${effectiveCountry}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
          >
            Privacy <ExternalLink className="h-3 w-3" />
          </a>
          <span className="text-muted-foreground text-xs">·</span>
          <a
            href={`/cookies?country=${effectiveCountry}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
          >
            Cookies <ExternalLink className="h-3 w-3" />
          </a>
          <span className="text-muted-foreground text-xs">·</span>
          <a
            href={`/consent`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
          >
            Consent <ExternalLink className="h-3 w-3" />
          </a>
          <Button
            type="button"
            size="sm"
            className="ml-2"
            disabled={saveMut.isPending}
            onClick={() => saveMut.mutate()}
            data-testid="button-save-compliance-settings"
          >
            <Save className="h-3.5 w-3.5 mr-1.5" />
            {saveMut.isPending ? "Saving…" : `Save ${effectiveCountry} Settings`}
          </Button>
        </div>
      </div>

      {/* Legal Entity & Contacts */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Building2 className="h-4 w-4 text-primary" />
            Legal Entity, Regulatory Framework & Supervisory Authority ({effectiveCountry})
          </CardTitle>
          <CardDescription className="text-xs">
            Shown dynamically on Terms, Privacy, Cookie Policy, and public legal pages when visitors select {effectiveCountry === "HU" ? "Hungary" : "Iran"}.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="space-y-1">
              <Label className="text-xs">Display Name</Label>
              <Input value={form.displayName} onChange={(e) => update("displayName", e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Legal Entity Name</Label>
              <Input value={form.legalEntityName} onChange={(e) => update("legalEntityName", e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Default Language</Label>
              <Select value={form.defaultLanguage} onValueChange={(v) => update("defaultLanguage", v as "hu" | "fa")}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="hu">Magyar (HU)</SelectItem>
                  <SelectItem value="fa">فارسی (FA)</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-1">
            <Label className="text-xs">Regulatory Framework</Label>
            <Input value={form.regulatoryFramework} onChange={(e) => update("regulatoryFramework", e.target.value)} />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1">
              <Label className="text-xs">Registered Legal Address</Label>
              <Input value={form.legalAddress} onChange={(e) => update("legalAddress", e.target.value)} placeholder={t("legal_admin.ph_legal_address", "Street, city, postal code, country")} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Company / Tax Registration No.</Label>
              <Input value={form.registrationNumber} onChange={(e) => update("registrationNumber", e.target.value)} placeholder={t("legal_admin.ph_optional", "Optional")} />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="space-y-1">
              <Label className="text-xs">DPO / Privacy Officer Name</Label>
              <Input value={form.dpoName} onChange={(e) => update("dpoName", e.target.value)} placeholder={t("legal_admin.ph_optional", "Optional")} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Privacy Contact Email</Label>
              <Input type="email" value={form.privacyEmail} onChange={(e) => update("privacyEmail", e.target.value)} placeholder="privacy@..." />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Support / Legal Email</Label>
              <Input type="email" value={form.supportEmail} onChange={(e) => update("supportEmail", e.target.value)} placeholder="admin@..." />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Contact Phone</Label>
              <Input value={form.contactPhone} onChange={(e) => update("contactPhone", e.target.value)} placeholder="+36..." />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="space-y-1 md:col-span-2">
              <Label className="text-xs">Supervisory Authority Name</Label>
              <Input value={form.supervisoryAuthorityName} onChange={(e) => update("supervisoryAuthorityName", e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Supervisory Authority URL (https://)</Label>
              <Input value={form.supervisoryAuthorityUrl} onChange={(e) => update("supervisoryAuthorityUrl", e.target.value)} placeholder="https://naih.hu" />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1">
              <Label className="text-xs">Data Residency Region</Label>
              <Input value={form.dataResidencyRegion} onChange={(e) => update("dataResidencyRegion", e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Cross-Border Data Transfer Note</Label>
              <Input value={form.crossBorderTransferNote} onChange={(e) => update("crossBorderTransferNote", e.target.value)} />
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Consent, Cookie & Age Rules */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-primary" />
            Consent, Cookie & Member Rules ({effectiveCountry})
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="space-y-1">
              <Label className="text-xs">Cookie Consent Mode</Label>
              <Select value={form.cookieConsentMode} onValueChange={(v) => update("cookieConsentMode", v as CookieConsentMode)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="opt_in">Strict Opt-In (GDPR default)</SelectItem>
                  <SelectItem value="notice_only">Notice Only</SelectItem>
                  <SelectItem value="essential_only">Essential Cookies Only</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Minimum Legal Age</Label>
              <Input type="number" min={13} max={25} value={form.minimumLegalAge} onChange={(e) => update("minimumLegalAge", e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Account Deletion Grace Window (days)</Label>
              <Input type="number" min={0} max={365} value={form.deletedAccountGraceDays} onChange={(e) => update("deletedAccountGraceDays", e.target.value)} />
            </div>
          </div>

          <div className="flex flex-wrap gap-6 pt-1">
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <Switch checked={form.cookieBannerEnabled} onCheckedChange={(v) => update("cookieBannerEnabled", v)} />
              Show cookie preference banner
            </label>
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <Switch checked={form.requiresExplicitHealthConsent} onCheckedChange={(v) => update("requiresExplicitHealthConsent", v)} />
              Require explicit health data consent
            </label>
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <Switch checked={form.requireGuardianForMinors} onCheckedChange={(v) => update("requireGuardianForMinors", v)} />
              Require guardian authorization for minors
            </label>
          </div>
        </CardContent>
      </Card>

      {/* Data Retention & SLAs */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Database className="h-4 w-4 text-primary" />
            Data Management, Retention Periods & Request SLAs ({effectiveCountry})
          </CardTitle>
          <CardDescription className="text-xs">
            Live database-backed retention settings. Financial ledgers, payments, and legal dispute trails remain protected from accidental deletion.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
            <div className="space-y-1">
              <Label className="text-xs">Medical / Clinical Records (years)</Label>
              <Input type="number" min={1} max={100} value={form.retainMedicalRecordsYears} onChange={(e) => update("retainMedicalRecordsYears", e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Invoices & Tax Documents (years)</Label>
              <Input type="number" min={1} max={30} value={form.retainInvoicesYears} onChange={(e) => update("retainInvoicesYears", e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Appointment Records (years)</Label>
              <Input type="number" min={1} max={50} value={form.retainAppointmentsYears} onChange={(e) => update("retainAppointmentsYears", e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Audit Logs (days)</Label>
              <Input type="number" min={30} max={3650} value={form.retainAuditLogsDays} onChange={(e) => update("retainAuditLogsDays", e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">User Notifications (days)</Label>
              <Input type="number" min={7} max={1825} value={form.retainNotificationsDays} onChange={(e) => update("retainNotificationsDays", e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">System Events (days)</Label>
              <Input type="number" min={7} max={1825} value={form.retainSystemEventsDays} onChange={(e) => update("retainSystemEventsDays", e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Deletion Request SLA (days)</Label>
              <Input type="number" min={1} max={180} value={form.deletionRequestSlaDays} onChange={(e) => update("deletionRequestSlaDays", e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Data Export Request SLA (days)</Label>
              <Input type="number" min={1} max={180} value={form.exportRequestSlaDays} onChange={(e) => update("exportRequestSlaDays", e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Inactive Account Cleanup (days, blank = never)</Label>
              <Input type="number" min={30} max={3650} value={form.inactiveAccountCleanupDays} onChange={(e) => update("inactiveAccountCleanupDays", e.target.value)} placeholder={t("legal_admin.ph_disabled", "Disabled")} />
            </div>
          </div>

          <div className="space-y-1">
            <Label className="text-xs">Internal Compliance Notes</Label>
            <Textarea rows={3} value={form.additionalNotes} onChange={(e) => update("additionalNotes", e.target.value)} />
          </div>

          <div className="flex items-center justify-between pt-2">
            <span className="text-xs text-muted-foreground">
              {activeRow?.updated_at ? `Last updated: ${formatDateTime(activeRow.updated_at)}` : ""}
            </span>
            <Button
              type="button"
              disabled={saveMut.isPending}
              onClick={() => saveMut.mutate()}
              data-testid="button-save-compliance-settings-bottom"
            >
              <Save className="h-4 w-4 mr-2" />
              {saveMut.isPending ? "Saving…" : `Save ${effectiveCountry} Compliance & Data Settings`}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Privacy Requests Queue (country-scoped) */}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <UserCheck className="h-4 w-4 text-primary" />
              Data Privacy & Deletion Requests ({effectiveCountry})
            </CardTitle>
            <CardDescription className="text-xs">
              Track and resolve member export or deletion requests scoped to {effectiveCountry === "HU" ? "Hungary" : "Iran"}.
            </CardDescription>
          </div>
          <Select value={requestStatusFilter} onValueChange={setRequestStatusFilter}>
            <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses</SelectItem>
              <SelectItem value="pending">Pending</SelectItem>
              <SelectItem value="processing">Processing</SelectItem>
              <SelectItem value="completed">Completed</SelectItem>
              <SelectItem value="rejected">Rejected</SelectItem>
            </SelectContent>
          </Select>
        </CardHeader>
        <CardContent>
          {isLoadingRequests ? (
            <div className="flex items-center gap-2 py-6 text-xs text-muted-foreground">
              <RefreshCw className="h-4 w-4 animate-spin" /> Loading requests…
            </div>
          ) : (privacyData?.requests?.length ?? 0) === 0 ? (
            <p className="text-xs text-muted-foreground py-6 text-center">
              No privacy requests found for {effectiveCountry}.
            </p>
          ) : (
            <div className="rounded-md border overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Member</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Requested</TableHead>
                    <TableHead>Admin Note & Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(privacyData?.requests ?? []).map((req) => (
                    <TableRow key={req.id}>
                      <TableCell>
                        <div className="text-sm font-medium">
                          {req.first_name} {req.last_name}
                        </div>
                        <div className="text-xs text-muted-foreground">{req.user_email}</div>
                      </TableCell>
                      <TableCell className="text-xs">
                        <Badge variant="outline">{req.request_type}</Badge>
                      </TableCell>
                      <TableCell className="text-xs">
                        <Badge variant="secondary">{req.status}</Badge>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {formatDateTime(req.created_at)}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap items-center gap-2">
                          <Input
                            className="h-8 text-xs w-44"
                            placeholder={t("legal_admin.ph_admin_note", "Admin note…")}
                            value={noteDrafts[req.id] ?? req.admin_notes ?? ""}
                            onChange={(e) =>
                              setNoteDrafts((prev) => ({ ...prev, [req.id]: e.target.value }))
                            }
                          />
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-8 text-xs"
                            disabled={updateRequestMut.isPending}
                            onClick={() =>
                              updateRequestMut.mutate({
                                id: req.id,
                                status: "processing",
                                adminNotes: noteDrafts[req.id] ?? req.admin_notes ?? undefined,
                              })
                            }
                          >
                            Process
                          </Button>
                          <Button
                            size="sm"
                            className="h-8 text-xs"
                            disabled={updateRequestMut.isPending}
                            onClick={() =>
                              updateRequestMut.mutate({
                                id: req.id,
                                status: "completed",
                                adminNotes: noteDrafts[req.id] ?? req.admin_notes ?? undefined,
                              })
                            }
                          >
                            Complete
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-8 text-xs text-destructive"
                            disabled={updateRequestMut.isPending}
                            onClick={() =>
                              updateRequestMut.mutate({
                                id: req.id,
                                status: "rejected",
                                adminNotes: noteDrafts[req.id] ?? req.admin_notes ?? undefined,
                              })
                            }
                          >
                            Reject
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
