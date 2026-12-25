import { useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/lib/auth";
import { Header } from "@/components/header";
import { Footer } from "@/components/footer";
import { PageBreadcrumbs } from "@/components/page-breadcrumbs";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { formatDate } from "@/lib/datetime";
import { SafeLegalContent, type PublicLegalDocument } from "@/components/legal/LegalConsentModal";
import {
  localizeLegalDocTitle,
  normalizeComplianceCountry,
  sanitizeExternalUrl,
  type ComplianceCountryCode,
} from "@shared/legal-compliance";
import { Building2, ExternalLink, Globe, ShieldCheck } from "lucide-react";

interface PublicComplianceInfo {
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
  cookie_consent_mode: string;
  cookie_banner_enabled: boolean;
  deletion_request_sla_days: number;
  export_request_sla_days: number;
  retention_summary: {
    medical_records_years: number;
    invoices_years: number;
    appointments_years: number;
    audit_logs_days: number;
    notifications_days: number;
    system_events_days: number;
    deleted_account_grace_days: number;
  };
}

function resolveInitialCountry(userCountry?: string | null, lang?: string): ComplianceCountryCode {
  try {
    const params = new URLSearchParams(window.location.search);
    const qp = normalizeComplianceCountry(params.get("country") || params.get("countryCode"));
    if (qp) return qp;
  } catch {}
  const fromUser = normalizeComplianceCountry(userCountry);
  if (fromUser) return fromUser;
  const baseLang = (lang || "").toLowerCase();
  if (baseLang.startsWith("fa")) return "IR";
  return "HU";
}

function resolveLang(raw?: string): "en" | "hu" | "fa" {
  const base = (raw || "en").toLowerCase().split("-")[0];
  if (base === "hu" || base === "fa") return base;
  return "en";
}

export function LegalDocumentPage({
  slug,
  fallbackTitle,
  breadcrumbLabel,
  fallbackContent,
}: {
  slug: string;
  fallbackTitle: string;
  breadcrumbLabel: string;
  fallbackContent?: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const lang = resolveLang(i18n.resolvedLanguage || i18n.language);

  const [country, setCountry] = useState<ComplianceCountryCode>(() =>
    resolveInitialCountry((user as any)?.countryCode, i18n.language),
  );

  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const qp = normalizeComplianceCountry(params.get("country") || params.get("countryCode"));
      if (qp && qp !== country) {
        setCountry(qp);
      }
    } catch {}
  }, []);

  const handleCountrySwitch = (next: ComplianceCountryCode) => {
    setCountry(next);
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("country", next);
      window.history.replaceState({}, "", url.pathname + url.search);
    } catch {}
  };

  const { data: doc, isLoading: isLoadingDoc } = useQuery<
    (PublicLegalDocument & { is_fallback_global?: boolean; is_country_override?: boolean }) | null
  >({
    queryKey: ["/api/legal/documents", slug, country, lang],
    queryFn: async () => {
      const res = await fetch(
        `/api/legal/documents/${encodeURIComponent(slug)}?countryCode=${encodeURIComponent(country)}&lang=${encodeURIComponent(lang)}`,
      );
      if (res.status === 404) return null;
      if (!res.ok) return null;
      return res.json();
    },
    staleTime: 60_000,
  });

  const { data: compliance } = useQuery<PublicComplianceInfo | null>({
    queryKey: ["/api/compliance/public", country],
    queryFn: async () => {
      const res = await fetch(`/api/compliance/public/${encodeURIComponent(country)}`);
      if (!res.ok) return null;
      return res.json();
    },
    staleTime: 60_000,
  });

  const hasPublishedBody = Boolean(doc?.current_content && doc.current_content.trim().length > 0);
  const localizedDocTitle = doc ? localizeLegalDocTitle(doc, lang) : "";
  const pageTitle = localizedDocTitle || fallbackTitle;
  const safeAuthUrl = sanitizeExternalUrl(compliance?.supervisory_authority_url);

  const ui = lang === "fa"
    ? {
        effective: "تاریخ اجرا",
        countryVersion: (c: string) => `نسخه کشور (${c === "HU" ? "مجارستان" : "ایران"})`,
        globalVersion: "نسخه جهانی",
        hungary: "مجارستان (HU)",
        iran: "ایران (IR)",
        address: "نشانی",
        privacyEmail: "ایمیل حریم خصوصی",
        phone: "تلفن",
        dpo: "مسئول حریم خصوصی",
        authority: "نهاد نظارتی",
        medRetention: "نگهداری سوابق پزشکی",
        taxRetention: "نگهداری فاکتور و مالیات",
        sla: "مهلت حذف / دریافت داده‌ها",
        minAge: "حداقل سن قانونی",
        years: "سال",
        days: "روز",
        loading: "در حال بارگذاری سند حقوقی…",
        notPublished: "این سند هنوز منتشر نشده است",
        notPublishedDesc: (c: string) => `این سند حقوقی هنوز برای ${c === "HU" ? "مجارستان" : "ایران"} منتشر نشده است.`,
      }
    : lang === "hu"
      ? {
          effective: "Hatályos",
          countryVersion: (c: string) => `${c === "HU" ? "Magyarországi" : "Iráni"} verzió`,
          globalVersion: "Globális verzió",
          hungary: "Magyarország (HU)",
          iran: "Irán (IR)",
          address: "Cím",
          privacyEmail: "Adatvédelmi e-mail",
          phone: "Telefon",
          dpo: "Adatvédelmi tisztviselő",
          authority: "Felügyeleti hatóság",
          medRetention: "Egészségügyi dokumentáció megőrzése",
          taxRetention: "Számlák / adóügyi iratok megőrzése",
          sla: "Törlési / exportálási határidő",
          minAge: "Alsó korhatár",
          years: "év",
          days: "nap",
          loading: "Jogi dokumentum betöltése…",
          notPublished: "A dokumentum még nem jelent meg",
          notPublishedDesc: (c: string) => `Ez a jogi dokumentum még nem lett közzétéve ${c === "HU" ? "Magyarország" : "Irán"} számára.`,
        }
      : {
          effective: "Effective",
          countryVersion: (c: string) => `${c} Country Version`,
          globalVersion: "Global Version",
          hungary: "Hungary (HU)",
          iran: "Iran (IR)",
          address: "Address",
          privacyEmail: "Privacy Email",
          phone: "Phone",
          dpo: "Privacy Officer",
          authority: "Supervisory Authority",
          medRetention: "Medical records retention",
          taxRetention: "Tax / Invoice retention",
          sla: "Deletion / Export SLA",
          minAge: "Minimum legal age",
          years: "yrs",
          days: "days",
          loading: "Loading legal document…",
          notPublished: "Document Not Yet Published",
          notPublishedDesc: (c: string) => `This legal document has not been published yet for ${c === "HU" ? "Hungary" : "Iran"}.`,
        };

  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      <PageBreadcrumbs items={[{ label: localizedDocTitle || breadcrumbLabel }]} />
      <main className="flex-1 container mx-auto px-4 py-10 max-w-4xl space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-3xl md:text-4xl font-bold">{pageTitle}</h1>
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              {doc?.current_version && (
                <Badge variant="secondary" className="text-[11px]">
                  v{doc.current_version}
                </Badge>
              )}
              {doc?.effective_date && (
                <span>{ui.effective}: {formatDate(doc.effective_date)}</span>
              )}
              {doc?.is_country_override && (
                <Badge variant="outline" className="text-[11px] border-emerald-500/40 text-emerald-700 dark:text-emerald-300">
                  {ui.countryVersion(country)}
                </Badge>
              )}
              {doc?.is_fallback_global && (
                <Badge variant="outline" className="text-[11px]">
                  {ui.globalVersion}
                </Badge>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0" role="group" aria-label={t("legal_admin.jurisdiction", "Jurisdiction")}>
            <Globe className="h-4 w-4 text-muted-foreground me-1" />
            <Button
              type="button"
              size="sm"
              variant={country === "HU" ? "default" : "outline"}
              onClick={() => handleCountrySwitch("HU")}
              data-testid="button-legal-country-HU"
            >
              {ui.hungary}
            </Button>
            <Button
              type="button"
              size="sm"
              variant={country === "IR" ? "default" : "outline"}
              onClick={() => handleCountrySwitch("IR")}
              data-testid="button-legal-country-IR"
            >
              {ui.iran}
            </Button>
          </div>
        </div>

        {/* Live country-specific compliance & regulatory entity summary */}
        {compliance && (
          <Card className="bg-muted/25">
            <CardContent className="pt-5 pb-4 space-y-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold">
                  <Building2 className="h-4 w-4 text-primary" />
                  <span>{compliance.legal_entity_name}</span>
                  <Badge variant="outline" className="text-[11px]">{compliance.display_name} ({compliance.country_code})</Badge>
                </div>
                <span className="text-xs text-muted-foreground flex items-center gap-1">
                  <ShieldCheck className="h-3.5 w-3.5 text-primary" />
                  {compliance.regulatory_framework}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 text-xs text-muted-foreground">
                {compliance.legal_address && (
                  <div>
                    <strong className="text-foreground">{ui.address}:</strong> {compliance.legal_address}
                  </div>
                )}
                {compliance.privacy_email && (
                  <div>
                    <strong className="text-foreground">{ui.privacyEmail}:</strong>{" "}
                    <span dir="ltr">{compliance.privacy_email}</span>
                  </div>
                )}
                {compliance.contact_phone && (
                  <div>
                    <strong className="text-foreground">{ui.phone}:</strong>{" "}
                    <span dir="ltr">{compliance.contact_phone}</span>
                  </div>
                )}
                {compliance.dpo_name && (
                  <div>
                    <strong className="text-foreground">{ui.dpo}:</strong> {compliance.dpo_name}
                  </div>
                )}
                {compliance.supervisory_authority_name && (
                  <div className="sm:col-span-2">
                    <strong className="text-foreground">{ui.authority}:</strong>{" "}
                    {compliance.supervisory_authority_name}{" "}
                    {safeAuthUrl && (
                      <a
                        href={safeAuthUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-primary hover:underline inline-flex items-center gap-0.5 ms-1"
                        dir="ltr"
                      >
                        {safeAuthUrl} <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                )}
              </div>
              <Separator />
              <div className="flex flex-wrap gap-x-5 gap-y-1 text-[11px] text-muted-foreground">
                <span>{ui.medRetention}: {compliance.retention_summary.medical_records_years} {ui.years}</span>
                <span>{ui.taxRetention}: {compliance.retention_summary.invoices_years} {ui.years}</span>
                <span>{ui.sla}: {compliance.deletion_request_sla_days} {ui.days}</span>
                <span>{ui.minAge}: {compliance.minimum_legal_age}</span>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Document Body: live published doc takes precedence over static fallback */}
        {isLoadingDoc ? (
          <Card>
            <CardContent className="py-12 text-center text-sm text-muted-foreground">
              {ui.loading}
            </CardContent>
          </Card>
        ) : hasPublishedBody ? (
          <Card>
            <CardHeader>
              <CardTitle>{localizedDocTitle || doc!.title}</CardTitle>
              {doc?.description && !doc.description.toLowerCase().includes("placeholder — legal content") && (
                <p className="text-sm text-muted-foreground">{doc.description}</p>
              )}
            </CardHeader>
            <CardContent>
              <SafeLegalContent content={doc!.current_content!} />
            </CardContent>
          </Card>
        ) : fallbackContent ? (
          <>{fallbackContent}</>
        ) : (
          <Card>
            <CardContent className="py-12 text-center space-y-2">
              <p className="text-base font-medium">{ui.notPublished}</p>
              <p className="text-sm text-muted-foreground">
                {ui.notPublishedDesc(country)}
              </p>
            </CardContent>
          </Card>
        )}
      </main>
      <Footer />
    </div>
  );
}
