import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Progress } from "@/components/ui/progress";
import {
  CheckCircle2, XCircle, ShieldCheck, Star, Info,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  getLatestDocsByType,
  getFlaggedProviderDocs,
  isDocCompleteForProfile,
  isDocActionRequired,
  normalizeProviderDocStatus,
  getProviderDocLabel,
  getProviderDocActionStatusLabel,
  getDaysUntilDate,
} from "@/lib/provider-document-status";

interface KycDoc {
  documentType: string;
  documentUrl: string | null;
  verificationStatus: string;
  adminNote?: string | null;
  expiryDate?: string | null;
  createdAt?: string | null;
}

interface ProviderData {
  status?: string;
  rejectionReason?: string | null;
  bio?: string | null;
  description?: string | null;
  specialty?: string | null;
  specialization?: string | null;
  providerSubcategory?: string | null;
  practitionerType?: string | null;
  clinicName?: string | null;
  location?: string | null;
  [key: string]: unknown;
}

// Mandatory document types aligned with the unified panel
const MANDATORY_DOCS = ["medical_license", "degree", "id_card", "address_proof"] as const;

const MANDATORY_LABELS: Record<string, string> = {
  medical_license: "Medical / Professional Practising Licence",
  degree:          "Primary Medical Degree",
  id_card:         "Government-Issued Photo ID",
  address_proof:   "Proof of Residential Address",
};

function computeReadinessScore(provider: ProviderData | undefined, docs: KycDoc[], translate: (key: string, fallback: string) => string) {
  const latestDocs = getLatestDocsByType(docs);
  const flaggedDocs = getFlaggedProviderDocs(docs);
  const flaggedOptionalDocs = flaggedDocs.filter(
    (d) => !(MANDATORY_DOCS as readonly string[]).includes(d.documentType),
  );
  const approved = new Set(
    latestDocs
      .filter((d) => {
        const days = getDaysUntilDate(d.expiryDate);
        return normalizeProviderDocStatus(d.verificationStatus) === "approved" && (days === null || days >= 0);
      })
      .map((d) => d.documentType),
  );
  const providerActionRequired = provider?.status === "action_required" || provider?.status === "rejected";

  const checks = [
    { label: translate("provider_dashboard.readiness_license_uploaded", "Medical / Professional Licence uploaded"), done: isDocCompleteForProfile(latestDocs, "medical_license") },
    { label: translate("provider_dashboard.readiness_degree_uploaded", "Primary Medical Degree uploaded"), done: isDocCompleteForProfile(latestDocs, "degree") },
    { label: translate("provider_dashboard.readiness_id_uploaded", "Government-Issued Photo ID uploaded"), done: isDocCompleteForProfile(latestDocs, "id_card") },
    { label: translate("provider_dashboard.readiness_address_uploaded", "Proof of Residential Address uploaded"), done: isDocCompleteForProfile(latestDocs, "address_proof") },
    ...flaggedOptionalDocs.map((d) => ({
      label: `${getProviderDocLabel(d.documentType, translate)} (${getProviderDocActionStatusLabel(d.verificationStatus, translate, d.expiryDate)})`,
      done: false,
    })),
    ...(providerActionRequired && flaggedDocs.length === 0
      ? [{ label: translate("provider_dashboard.requested_profile_updates", "Requested profile updates"), done: false }]
      : []),
    { label: translate("provider_dashboard.readiness_bio_added", "Bio / description added"), done: !!(provider?.bio || provider?.description) },
    { label: translate("provider_dashboard.readiness_specialization_set", "Specialization set"), done: !!(provider?.specialization || provider?.providerSubcategory || provider?.specialty || provider?.practitionerType) },
    { label: translate("provider_dashboard.readiness_clinic_set", "Clinic / location set"), done: !!(provider?.clinicName || provider?.location) },
  ];
  const done = checks.filter(c => c.done).length;
  return { checks, score: Math.round((done / checks.length) * 100), done, total: checks.length, approved, flaggedOptionalDocs };
}

interface BannerCfg {
  titleKey: string;
  titleDefault: string;
  bodyKey: string;
  bodyDefault: string;
  variant: "info" | "warning" | "success" | "error";
}
const BANNERS: Record<string, BannerCfg> = {
  draft:              { titleKey: "kyc_complete_verification", titleDefault: "Complete Your Verification", bodyKey: "kyc_upload_submit", bodyDefault: "Upload the required documents in the Documents section above and submit for review to activate your account.", variant: "info" },
  submitted:          { titleKey: "kyc_application_review", titleDefault: "Application Under Review", bodyKey: "kyc_compliance_review", bodyDefault: "Our compliance team is reviewing your documents. You'll be notified within 1–3 business days.", variant: "info" },
  under_review:       { titleKey: "kyc_application_review", titleDefault: "Application Under Review", bodyKey: "kyc_compliance_review", bodyDefault: "Our compliance team is reviewing your documents. You'll be notified within 1–3 business days.", variant: "info" },
  pending_approval:   { titleKey: "kyc_application_review", titleDefault: "Application Under Review", bodyKey: "kyc_compliance_review", bodyDefault: "Our compliance team is reviewing your documents. You'll be notified within 1–3 business days.", variant: "info" },
  action_required:    { titleKey: "action_required", titleDefault: "Action Required", bodyKey: "kyc_action_required", bodyDefault: "One or more documents were rejected or need attention. Re-upload the flagged documents in the section below.", variant: "warning" },
  documents_verified: { titleKey: "kyc_documents_verified", titleDefault: "Documents Verified ✓", bodyKey: "kyc_awaiting_signoff", bodyDefault: "Your documents are approved. Awaiting final compliance sign-off.", variant: "success" },
  approved:           { titleKey: "kyc_approved", titleDefault: "Approved ✓", bodyKey: "kyc_account_approved", bodyDefault: "Your provider account is fully approved.", variant: "success" },
  rejected:           { titleKey: "kyc_not_approved", titleDefault: "Application Not Approved", bodyKey: "kyc_application_not_approved", bodyDefault: "Your application was not approved. See the rejection reason below.", variant: "error" },
};

const BANNER_CLASSES: Record<string, string> = {
  info:    "border-blue-200 bg-blue-50 text-blue-800",
  warning: "border-orange-300 bg-orange-50 text-orange-800",
  success: "border-green-200 bg-green-50 text-green-800",
  error:   "border-red-200 bg-red-50 text-red-800",
};

export function ProviderKYC() {
  const { t } = useTranslation();
  const { data: provider } = useQuery<ProviderData>({ queryKey: ["/api/provider/me"] });
  const { data: docs = [] } = useQuery<KycDoc[]>({ queryKey: ["/api/provider/documents"] });

  const status = provider?.status ?? "draft";
  const flaggedDocs = getFlaggedProviderDocs(docs);
  const banner = (flaggedDocs.length > 0 && status !== "rejected")
    ? BANNERS.action_required
    : (BANNERS[status] ?? BANNERS.draft);
  const readiness = computeReadinessScore(provider, docs, t);

  const latestDocs = getLatestDocsByType(docs);
  const mandatoryStatuses = MANDATORY_DOCS.map(type => {
    const doc = latestDocs.find(d => d.documentType === type);
    return {
      type,
      label: t(`provider_dashboard.doc_${type}`, MANDATORY_LABELS[type]),
      status: doc?.verificationStatus ?? "missing",
      expiryDate: doc?.expiryDate ?? null,
      adminNote: doc?.adminNote,
      doc,
    };
  });

  return (
    <div className="space-y-4" data-testid="provider-kyc-panel">
      {/* Status banner */}
      <Alert className={cn("border", BANNER_CLASSES[banner.variant])}>
        <ShieldCheck className="h-4 w-4" />
        <AlertTitle>{t(`provider_dashboard.${banner.titleKey}`, banner.titleDefault)}</AlertTitle>
        <AlertDescription>{t(`provider_dashboard.${banner.bodyKey}`, banner.bodyDefault)}</AlertDescription>
        {(status === "rejected" || status === "action_required") && provider?.rejectionReason && (
          <p className="mt-1 text-sm font-medium">{t("provider_dashboard.reason", "Reason")}: {provider.rejectionReason}</p>
        )}
        {flaggedDocs.length > 0 && (
          <ul className="mt-2 space-y-1">
            {flaggedDocs.map((d) => (
              <li key={d.documentType} className="text-xs">
                <span className="font-semibold">• {getProviderDocLabel(d.documentType, t)}</span>
                <span className="ml-1.5 font-medium">({getProviderDocActionStatusLabel(d.verificationStatus, t, d.expiryDate)})</span>
                {d.adminNote && <span className="block pl-3 italic">"{d.adminNote}"</span>}
              </li>
            ))}
          </ul>
        )}
      </Alert>

      {(status === "pending_approval" || status === "submitted" || status === "under_review") && flaggedDocs.length === 0 && (
        <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-700 flex items-start gap-2">
          <Info className="h-4 w-4 mt-0.5 shrink-0" />
          <span>{t("provider_dashboard.kyc_under_review_latest", "Your application is under review. You can still upload or replace documents — the compliance team will see your latest files.")}</span>
        </div>
      )}

      {/* Readiness score */}
      <Card className="border-border/60">
        <CardContent className="pt-4 pb-4">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2">
              <Star className="h-4 w-4 text-amber-500" />
              <span className="text-sm font-semibold">{t("provider_dashboard.profile_readiness", "Profile Readiness")}</span>
            </div>
            <span className={cn(
              "text-sm font-bold tabular-nums",
              readiness.score >= 80 ? "text-emerald-600 dark:text-emerald-400"
              : readiness.score >= 50 ? "text-amber-600 dark:text-amber-400"
              : "text-rose-600 dark:text-rose-400",
            )}>{readiness.score}%</span>
          </div>
          <Progress value={readiness.score} className="h-2 mb-3" />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5">
            {readiness.checks.map(c => (
              <div key={c.label} className="flex items-center gap-1.5 text-xs">
                {c.done
                  ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                  : <XCircle className="h-3.5 w-3.5 text-slate-300 dark:text-slate-600 shrink-0" />}
                <span className={c.done ? "text-foreground" : "text-muted-foreground"}>{c.label}</span>
              </div>
            ))}
          </div>
          {readiness.score < 100 && (
            <p className="text-xs text-muted-foreground mt-3">
              {t("provider_dashboard.complete_all_items", "Complete all items to maximise your profile visibility and booking rate.")}
            </p>
          )}
        </CardContent>
      </Card>

      {/* Required document status snapshot */}
      <Card>
        <CardContent className="pt-4 pb-4">
           <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-3">{t("provider_dashboard.required_document_status", "Required Document Status")}</p>
          <div className="space-y-2">
            {mandatoryStatuses.map(({ type, label, status: ds, expiryDate, adminNote, doc }) => {
              const norm = normalizeProviderDocStatus(ds);
              const flagged = isDocActionRequired(doc);
              const approved = norm === "approved" && !flagged;
              const pending  = norm === "under_review" || norm === "pending";
              const missing  = norm === "missing";
              return (
                <div key={type} className="space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-foreground min-w-0 break-words">{label}</span>
                    <Badge className={cn(
                      "text-[10px] gap-1 shrink-0",
                      approved ? "bg-emerald-100 text-emerald-700 border-emerald-200"
                      : flagged ? "bg-orange-100 text-orange-700 border-orange-200"
                      : pending  ? "bg-blue-100 text-blue-700 border-blue-200"
                      : "bg-red-100 text-red-700 border-red-200",
                    )}>
                      {approved ? <CheckCircle2 className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
                      {approved
                        ? t("provider_dashboard.status_approved", "Approved")
                        : flagged
                          ? getProviderDocActionStatusLabel(ds, t, expiryDate)
                          : pending
                            ? t("provider_dashboard.status_under_review", "Under review")
                            : missing
                              ? t("provider_dashboard.status_not_uploaded", "Not uploaded")
                              : t("provider_dashboard.status_pending", "Pending")}
                    </Badge>
                  </div>
                  {flagged && adminNote && (
                    <p className="text-[11px] text-orange-700 dark:text-orange-400 bg-orange-50 dark:bg-orange-950/30 border border-orange-200 dark:border-orange-800 rounded px-2 py-1">
                       <span className="font-semibold">{t("provider_dashboard.admin_note", "Admin note:")}</span> {adminNote}
                    </p>
                  )}
                </div>
              );
            })}
            {readiness.flaggedOptionalDocs.map((d) => (
              <div key={d.documentType} className="space-y-1 pt-1 border-t border-border/50">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-foreground min-w-0 break-words">{getProviderDocLabel(d.documentType, t)}</span>
                  <Badge className="text-[10px] gap-1 shrink-0 bg-orange-100 text-orange-700 border-orange-200">
                    <XCircle className="h-3 w-3" />
                    {getProviderDocActionStatusLabel(d.verificationStatus, t, d.expiryDate)}
                  </Badge>
                </div>
                {d.adminNote && (
                  <p className="text-[11px] text-orange-700 dark:text-orange-400 bg-orange-50 dark:bg-orange-950/30 border border-orange-200 dark:border-orange-800 rounded px-2 py-1">
                    <span className="font-semibold">{t("provider_dashboard.admin_note", "Admin note:")}</span> {d.adminNote}
                  </p>
                )}
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground px-1">
         {t("provider_dashboard.documents_review_desc", "Documents are reviewed by our compliance team within 1–3 business days. You will be notified by email and in-app when the review is complete.")}
      </p>
    </div>
  );
}
