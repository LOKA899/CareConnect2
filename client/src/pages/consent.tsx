import { useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/lib/auth";
import { QK } from "@/lib/query-keys";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { formatDate, formatDateTime } from "@/lib/datetime";
import { changeAppLanguage } from "@/lib/i18n";
import { useToast } from "@/hooks/use-toast";
import { showErrorModal } from "@/components/error-modal";
import {
  LegalConsentModal,
  type PublicLegalDocument,
} from "@/components/legal/LegalConsentModal";
import {
  CONSENT_CONFIGS,
  getConsentTypeFallbackTitleKey,
  matchLegalDocument,
} from "@/lib/legal-consent-map";
import { localizeLegalDocTitle } from "@shared/legal-compliance";
import { Header } from "@/components/header";
import { Footer } from "@/components/footer";
import { PageBreadcrumbs } from "@/components/page-breadcrumbs";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  FileText,
  Globe,
  History,
  Loader2,
  Lock,
  ShieldCheck,
} from "lucide-react";

type SupportedLang = "en" | "hu" | "fa";
const SUPPORTED_LANGS: SupportedLang[] = ["en", "hu", "fa"];

function resolveConsentLang(lng: string): SupportedLang {
  const base = (lng || "en").split("-")[0] as SupportedLang;
  return SUPPORTED_LANGS.includes(base) ? base : "en";
}

interface LegalAcceptanceRecord {
  id: string;
  document_id: string;
  version_id: string;
  source: string;
  accepted_at: string;
  document_title: string;
  document_slug: string;
  doc_type: string;
  version_number: string;
}

interface PatientConsentRecord {
  id: string;
  userId?: string;
  consentType?: string;
  consent_type?: string;
  isAccepted?: boolean;
  is_accepted?: boolean;
  consentVersion?: string | null;
  consent_version?: string | null;
  consentTextVersion?: string | null;
  ipAddress?: string | null;
  ip_address?: string | null;
  acceptedAt?: string | null;
  accepted_at?: string | null;
  consentedAt?: string | null;
}

type ItemStatus = "accepted" | "update_required" | "pending";

interface ConsentCenterItem {
  key: string;
  consentType: string | null;
  title: string;
  summary: string;
  doc: PublicLegalDocument | null;
  fallbackRoute?: string;
  fallbackText?: string;
  isStandaloneDeclaration?: boolean;
  status: ItemStatus;
  acceptedAt: string | null;
  acceptedVersion: string | null;
  previousVersion: string | null;
  currentVersion: string | null;
}

interface DeduplicatedHistoryEntry {
  key: string;
  canonicalId: string;
  title: string;
  version: string;
  acceptedAt: string;
  source: string;
  ipAddress: string | null;
  isLegalAudit: boolean;
  duplicateCount: number;
  isCurrent: boolean;
}

function normalizeConsentTimestamp(c: PatientConsentRecord): string | null {
  return c.acceptedAt || c.accepted_at || c.consentedAt || null;
}

function normalizeConsentType(c: PatientConsentRecord): string {
  return (c.consentType || c.consent_type || "general").toLowerCase();
}

function normalizeConsentVersion(c: PatientConsentRecord): string {
  return c.consentVersion || c.consent_version || c.consentTextVersion || "1.0";
}

function normalizeConsentAccepted(c: PatientConsentRecord): boolean {
  return Boolean(c.isAccepted ?? c.is_accepted);
}

function normalizeConsentIp(c: PatientConsentRecord): string | null {
  return c.ipAddress || c.ip_address || null;
}

function formatDateSafe(value: string | null | undefined, includeTime = false): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return includeTime ? formatDateTime(value) : formatDate(value);
}

export default function ConsentPage() {
  const { user, isAuthenticated, isLoading: authLoading } = useAuth();
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const { t, i18n } = useTranslation();

  const [lang, setLang] = useState<SupportedLang>(() =>
    resolveConsentLang(i18n.resolvedLanguage || i18n.language)
  );
  const isRtl = lang === "fa";

  const [selectedKeys, setSelectedKeys] = useState<Record<string, boolean>>({});
  const [activeModalItem, setActiveModalItem] = useState<ConsentCenterItem | null>(null);
  const [showOlderHistory, setShowOlderHistory] = useState(false);

  useEffect(() => {
    const handler = (lng: string) => setLang(resolveConsentLang(lng));
    i18n.on("languageChanged", handler);
    return () => {
      i18n.off("languageChanged", handler);
    };
  }, [i18n]);

  // Auth guard
  useEffect(() => {
    if (!authLoading && !isAuthenticated) {
      setLocation("/login?redirect=/consent");
    }
  }, [authLoading, isAuthenticated, setLocation]);

  const userCountry = ((user as any)?.countryCode || "HU").toUpperCase();
  const userRole = user?.role === "provider" ? "provider" : "patient";

  const { data: legalDocs = [], isLoading: isLoadingDocs } = useQuery<PublicLegalDocument[]>({
    queryKey: ["/api/legal/documents", userRole, userCountry, lang],
    queryFn: async () => {
      const res = await fetch(
        `/api/legal/documents?role=${encodeURIComponent(userRole)}&countryCode=${encodeURIComponent(userCountry)}&lang=${encodeURIComponent(lang)}`,
        { credentials: "include" }
      );
      if (!res.ok) return [];
      const rows = await res.json();
      return Array.isArray(rows) ? rows : [];
    },
    enabled: isAuthenticated,
    staleTime: 30_000,
    refetchInterval: (query) => {
      const rows = (query.state.data as Array<any> | undefined) ?? [];
      return rows.some((d) => d?.translation_pending) ? 4000 : false;
    },
  });

  const { data: legalAcceptances = [], isLoading: isLoadingAcceptances } = useQuery<LegalAcceptanceRecord[]>({
    queryKey: ["/api/legal/my-acceptances", lang],
    queryFn: async () => {
      const res = await fetch(`/api/legal/my-acceptances?lang=${encodeURIComponent(lang)}`, {
        credentials: "include",
      });
      if (!res.ok) return [];
      const rows = await res.json();
      return Array.isArray(rows) ? rows : [];
    },
    enabled: isAuthenticated,
    staleTime: 30_000,
  });

  const { data: legacyConsents = [], isLoading: isLoadingLegacy } = useQuery<PatientConsentRecord[]>({
    queryKey: QK.consents(),
    enabled: isAuthenticated,
    staleTime: 30_000,
  });

  const isLoadingData = isLoadingDocs || isLoadingAcceptances || isLoadingLegacy;

  // Build unified list of member consent items linked to live Legal & Compliance docs
  const consentItems = useMemo<ConsentCenterItem[]>(() => {
    const usedDocIds = new Set<string>();
    const items: ConsentCenterItem[] = [];

    for (const cfg of CONSENT_CONFIGS) {
      const doc = matchLegalDocument(legalDocs, cfg, userCountry);
      if (doc?.id) usedDocIds.add(doc.id);

      const fallbackTitle = t(cfg.fallbackTitleKey);
      const fallbackBody = t(cfg.fallbackTextKey);
      const title = doc ? localizeLegalDocTitle(doc, i18n.language) || fallbackTitle : fallbackTitle;
      const isPlaceholderDesc = doc?.description?.toLowerCase().includes("placeholder — legal content");
      const summary = (doc?.description && !isPlaceholderDesc ? doc.description : t(`auth.consent_${cfg.consentType}`));

      const matchingLegacy = legacyConsents
        .filter((c) => normalizeConsentType(c) === cfg.consentType && normalizeConsentAccepted(c))
        .sort((a, b) => {
          const ta = new Date(normalizeConsentTimestamp(a) || 0).getTime();
          const tb = new Date(normalizeConsentTimestamp(b) || 0).getTime();
          return tb - ta;
        });
      const latestLegacy = matchingLegacy[0] ?? null;

      if (doc?.id && doc?.current_version_id) {
        const exactAcceptance = legalAcceptances.find(
          (la) => la.version_id === doc.current_version_id
        );
        const anyDocAcceptances = legalAcceptances
          .filter((la) => la.document_id === doc.id)
          .sort((a, b) => new Date(b.accepted_at).getTime() - new Date(a.accepted_at).getTime());
        const prevDocAcceptance = anyDocAcceptances[0] ?? null;

        if (exactAcceptance) {
          items.push({
            key: `core:${cfg.consentType}`,
            consentType: cfg.consentType,
            title,
            summary,
            doc,
            fallbackRoute: cfg.fallbackRoute,
            fallbackText: fallbackBody,
            isStandaloneDeclaration: cfg.isStandaloneDeclaration,
            status: "accepted",
            acceptedAt: exactAcceptance.accepted_at,
            acceptedVersion: doc.current_version || exactAcceptance.version_number || "1.0",
            previousVersion: null,
            currentVersion: doc.current_version,
          });
        } else if (prevDocAcceptance || latestLegacy) {
          items.push({
            key: `core:${cfg.consentType}`,
            consentType: cfg.consentType,
            title,
            summary,
            doc,
            fallbackRoute: cfg.fallbackRoute,
            fallbackText: fallbackBody,
            isStandaloneDeclaration: cfg.isStandaloneDeclaration,
            status: "update_required",
            acceptedAt: prevDocAcceptance?.accepted_at || normalizeConsentTimestamp(latestLegacy!),
            acceptedVersion: null,
            previousVersion: prevDocAcceptance?.version_number || (latestLegacy ? normalizeConsentVersion(latestLegacy) : null),
            currentVersion: doc.current_version,
          });
        } else {
          items.push({
            key: `core:${cfg.consentType}`,
            consentType: cfg.consentType,
            title,
            summary,
            doc,
            fallbackRoute: cfg.fallbackRoute,
            fallbackText: fallbackBody,
            isStandaloneDeclaration: cfg.isStandaloneDeclaration,
            status: "pending",
            acceptedAt: null,
            acceptedVersion: null,
            previousVersion: null,
            currentVersion: doc.current_version,
          });
        }
      } else {
        // Document not yet published in Admin → Legal & Compliance; rely on legacy record
        if (latestLegacy) {
          items.push({
            key: `core:${cfg.consentType}`,
            consentType: cfg.consentType,
            title,
            summary,
            doc: null,
            fallbackRoute: cfg.fallbackRoute,
            fallbackText: fallbackBody,
            isStandaloneDeclaration: cfg.isStandaloneDeclaration,
            status: "accepted",
            acceptedAt: normalizeConsentTimestamp(latestLegacy),
            acceptedVersion: normalizeConsentVersion(latestLegacy),
            previousVersion: null,
            currentVersion: null,
          });
        } else {
          items.push({
            key: `core:${cfg.consentType}`,
            consentType: cfg.consentType,
            title,
            summary,
            doc: null,
            fallbackRoute: cfg.fallbackRoute,
            fallbackText: fallbackBody,
            isStandaloneDeclaration: cfg.isStandaloneDeclaration,
            status: "pending",
            acceptedAt: null,
            acceptedVersion: null,
            previousVersion: null,
            currentVersion: null,
          });
        }
      }
    }

    // Include any additional required published documents from Admin → Legal & Compliance
    for (const doc of legalDocs) {
      if (!doc.id || !doc.current_version_id || usedDocIds.has(doc.id) || !doc.is_required) continue;
      const isPlaceholderDesc = doc.description?.toLowerCase().includes("placeholder — legal content");
      const exactAcceptance = legalAcceptances.find((la) => la.version_id === doc.current_version_id);
      const anyDocAcceptances = legalAcceptances
        .filter((la) => la.document_id === doc.id)
        .sort((a, b) => new Date(b.accepted_at).getTime() - new Date(a.accepted_at).getTime());
      const prevDocAcceptance = anyDocAcceptances[0] ?? null;

      items.push({
        key: `doc:${doc.id}`,
        consentType: null,
        title: localizeLegalDocTitle(doc, i18n.language),
        summary: doc.description && !isPlaceholderDesc ? doc.description : t("consent_center.additional_doc_summary"),
        doc,
        status: exactAcceptance ? "accepted" : prevDocAcceptance ? "update_required" : "pending",
        acceptedAt: exactAcceptance?.accepted_at || prevDocAcceptance?.accepted_at || null,
        acceptedVersion: exactAcceptance ? doc.current_version || exactAcceptance.version_number : null,
        previousVersion: !exactAcceptance && prevDocAcceptance ? prevDocAcceptance.version_number : null,
        currentVersion: doc.current_version,
      });
    }

    return items;
  }, [legalDocs, legalAcceptances, legacyConsents, userCountry, t, i18n.language]);

  const actionableItems = useMemo(
    () => consentItems.filter((item) => item.status !== "accepted"),
    [consentItems]
  );

  const acceptedCount = consentItems.length - actionableItems.length;
  const selectedActionableItems = useMemo(
    () => actionableItems.filter((item) => Boolean(selectedKeys[item.key])),
    [actionableItems, selectedKeys]
  );

  // Deduplicated history (collapses 100s of redundant legacy booking rows into clean records)
  const { currentHistory, olderHistory, consolidatedDuplicatesCount } = useMemo(() => {
    const map = new Map<string, DeduplicatedHistoryEntry>();
    let consolidated = 0;

    // 1. Authoritative legal_acceptances entries first
    for (const la of legalAcceptances) {
      const canonicalId = `doc:${la.document_id}`;
      const version = la.version_number || "1.0";
      const mapKey = `${canonicalId}@${version}`;
      const existing = map.get(mapKey);
      if (existing) {
        existing.duplicateCount += 1;
        consolidated += 1;
        if (new Date(la.accepted_at).getTime() < new Date(existing.acceptedAt).getTime()) {
          existing.acceptedAt = la.accepted_at;
        }
      } else {
        map.set(mapKey, {
          key: mapKey,
          canonicalId,
          title: localizeLegalDocTitle({ title: la.document_title || la.document_slug, slug: la.document_slug }, i18n.language),
          version,
          acceptedAt: la.accepted_at,
          source: la.source || "platform",
          ipAddress: null,
          isLegalAudit: true,
          duplicateCount: 1,
          isCurrent: false,
        });
      }
    }

    // 2. Legacy patient_consents entries (deduplicated & mapped to matching doc when available)
    const docByConsentType = new Map<string, PublicLegalDocument>();
    for (const cfg of CONSENT_CONFIGS) {
      const matched = matchLegalDocument(legalDocs, cfg, userCountry);
      if (matched) docByConsentType.set(cfg.consentType, matched);
    }

    for (const c of legacyConsents) {
      if (!normalizeConsentAccepted(c)) continue;
      const cType = normalizeConsentType(c);
      const version = normalizeConsentVersion(c);
      const matchedDoc = docByConsentType.get(cType);
      const canonicalId = matchedDoc ? `doc:${matchedDoc.id}` : `consent:${cType}`;
      const mapKey = `${canonicalId}@${version}`;
      const ts = normalizeConsentTimestamp(c) || "";
      const ip = normalizeConsentIp(c);
      const fallbackKey = getConsentTypeFallbackTitleKey(cType);
      const title = matchedDoc
        ? localizeLegalDocTitle(matchedDoc, i18n.language) || (fallbackKey ? t(fallbackKey) : cType)
        : (fallbackKey ? t(fallbackKey) : cType);

      const existing = map.get(mapKey);
      if (existing) {
        existing.duplicateCount += 1;
        consolidated += 1;
        if (!existing.ipAddress && ip) existing.ipAddress = ip;
        if (!existing.isLegalAudit && ts && (!existing.acceptedAt || new Date(ts).getTime() < new Date(existing.acceptedAt).getTime())) {
          existing.acceptedAt = ts;
        }
      } else {
        map.set(mapKey, {
          key: mapKey,
          canonicalId,
          title,
          version,
          acceptedAt: ts,
          source: "legacy",
          ipAddress: ip,
          isLegalAudit: false,
          duplicateCount: 1,
          isCurrent: false,
        });
      }
    }

    // Group by canonicalId to separate latest version vs earlier versions
    const byDoc = new Map<string, DeduplicatedHistoryEntry[]>();
    for (const entry of Array.from(map.values())) {
      const list = byDoc.get(entry.canonicalId) || [];
      list.push(entry);
      byDoc.set(entry.canonicalId, list);
    }

    const current: DeduplicatedHistoryEntry[] = [];
    const older: DeduplicatedHistoryEntry[] = [];

    for (const list of Array.from(byDoc.values())) {
      list.sort((a, b) => {
        const ta = new Date(a.acceptedAt || 0).getTime();
        const tb = new Date(b.acceptedAt || 0).getTime();
        return tb - ta;
      });
      list.forEach((entry, idx) => {
        entry.isCurrent = idx === 0;
        if (idx === 0) current.push(entry);
        else older.push(entry);
      });
    }

    current.sort((a, b) => a.title.localeCompare(b.title));
    older.sort((a, b) => new Date(b.acceptedAt || 0).getTime() - new Date(a.acceptedAt || 0).getTime());

    return {
      currentHistory: current,
      olderHistory: older,
      consolidatedDuplicatesCount: consolidated,
    };
  }, [legalAcceptances, legacyConsents, legalDocs, userCountry, t, i18n.language]);

  const submitMutation = useMutation({
    mutationFn: async (itemsToAccept: ConsentCenterItem[]) => {
      if (!user?.id) throw new Error(t("consent_page.toast_error_title"));
      let acceptedNewCount = 0;

      for (const item of itemsToAccept) {
        if (item.doc?.id && item.doc?.current_version_id) {
          const res = await apiRequest("POST", "/api/legal/accept", {
            documentId: item.doc.id,
            versionId: item.doc.current_version_id,
            source: "consent_settings",
            metadata: {
              consentType: item.consentType,
              language: lang,
              version: item.doc.current_version || "1.0",
            },
          });
          if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            throw new Error(errData?.error || errData?.message || "Failed to record legal acceptance");
          }
          const json = await res.json().catch(() => ({}));
          if (!json.alreadyAccepted) acceptedNewCount += 1;
        }

        if (item.consentType) {
          const version = item.doc?.current_version || "1.0";
          const res = await apiRequest("POST", "/api/consents", {
            userId: user.id,
            consentType: item.consentType,
            isAccepted: true,
            consentVersion: version,
          });
          if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            throw new Error(errData?.message || "Failed to save consent");
          }
          if (!item.doc?.id) {
            const json = await res.json().catch(() => ({}));
            if (!json.alreadyAccepted) acceptedNewCount += 1;
          }
        }
      }

      return acceptedNewCount || itemsToAccept.length;
    },
    onSuccess: (count) => {
      setSelectedKeys({});
      queryClient.invalidateQueries({ queryKey: QK.consents() });
      queryClient.invalidateQueries({ queryKey: ["/api/legal/my-acceptances"] });
      queryClient.invalidateQueries({ queryKey: ["/api/legal/documents"] });
      toast({
        title: t("consent_page.toast_submitted_title"),
        description: t("consent_center.toast_saved_count", { count }),
      });
    },
    onError: (error: Error) => {
      showErrorModal({
        title: t("consent_page.toast_error_title"),
        description: error.message,
        context: "consent.submit",
      });
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (actionableItems.length === 0) {
      toast({
        title: t("consent_center.all_up_to_date_title"),
        description: t("consent_center.all_up_to_date_desc"),
      });
      return;
    }
    if (selectedActionableItems.length === 0) {
      toast({
        title: t("consent_center.select_required_title"),
        description: t("consent_center.select_required_desc"),
        variant: "destructive",
      });
      return;
    }
    submitMutation.mutate(selectedActionableItems);
  };

  const handleAcceptAllPending = () => {
    const next: Record<string, boolean> = {};
    for (const item of actionableItems) {
      next[item.key] = true;
    }
    setSelectedKeys(next);
  };

  const downloadTextFile = (filename: string, content: string) => {
    const blob = new Blob(["\uFEFF" + content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadHistoryEntry = (entry: DeduplicatedHistoryEntry) => {
    const lines = [
      t("consent_center.page_title"),
      "----------------------------------------",
      `${t("consent_center.dl_document")}: ${entry.title}`,
      `${t("consent_center.dl_version")}: v${entry.version}`,
      `${t("consent_center.dl_status")}: ${t("legal_modal.accepted_badge")}`,
      `${t("consent_center.dl_accepted_at")}: ${formatDateSafe(entry.acceptedAt, true)}`,
      ...(entry.ipAddress ? [`${t("consent_center.dl_ip")}: ${entry.ipAddress}`] : []),
    ];
    const safeName = entry.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "consent";
    downloadTextFile(`consent-${safeName}-v${entry.version}.txt`, lines.join("\n"));
  };

  const downloadAllSummary = () => {
    const lines = [
      t("consent_center.page_title"),
      `${t("consent_center.dl_member")}: ${user?.email || ""}`,
      `${t("consent_center.dl_exported_at")}: ${formatDateSafe(new Date().toISOString(), true)}`,
      "========================================",
      "",
      ...currentHistory.flatMap((entry) => [
        `${entry.title} (v${entry.version})`,
        `  ${t("consent_center.dl_status")}: ${t("legal_modal.accepted_badge")}`,
        `  ${t("consent_center.dl_accepted_at")}: ${formatDateSafe(entry.acceptedAt, true)}`,
        ...(entry.ipAddress ? [`  ${t("consent_center.dl_ip")}: ${entry.ipAddress}`] : []),
        "",
      ]),
    ];
    downloadTextFile("member-consents-summary.txt", lines.join("\n"));
  };

  if (authLoading || (isAuthenticated && isLoadingData)) {
    return (
      <div className="min-h-screen flex flex-col">
        <Header />
        <main className="flex-1 container mx-auto px-4 py-8 max-w-4xl">
          <Skeleton className="h-8 w-64 mb-6" />
          <Skeleton className="h-[520px] w-full" />
        </main>
        <Footer />
      </div>
    );
  }

  if (!isAuthenticated) return null;

  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      <main className="flex-1">
        <div
          className="container mx-auto py-8 px-4 max-w-4xl space-y-6"
          dir={isRtl ? "rtl" : "ltr"}
        >
          <PageBreadcrumbs
            items={[
              { label: t("nav.home", "Home"), href: "/" },
              { label: t("nav.settings", "Settings"), href: "/settings" },
              { label: t("consent_page.breadcrumb", "Member Consent") },
            ]}
            fallback="/settings"
          />

          <Card>
            <CardHeader className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 border-b bg-muted/20">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-5 w-5 text-primary shrink-0" />
                  <CardTitle className="text-2xl font-bold">
                    {t("consent_center.page_title")}
                  </CardTitle>
                </div>
                <CardDescription className="text-sm">
                  {t("consent_center.page_subtitle")}
                </CardDescription>
                <div className="pt-1 flex flex-wrap items-center gap-2 text-xs">
                  <Badge variant="secondary">
                    {t("consent_center.progress_summary", {
                      accepted: acceptedCount,
                      total: consentItems.length,
                    })}
                  </Badge>
                  {actionableItems.length > 0 && (
                    <Badge
                      variant="outline"
                      className="border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                    >
                      <AlertCircle className="h-3 w-3 me-1" />
                      {t("consent_center.pending_count", { count: actionableItems.length })}
                    </Badge>
                  )}
                </div>
              </div>
              <Select
                value={lang}
                onValueChange={(v: SupportedLang) => {
                  setLang(v);
                  void changeAppLanguage(v);
                }}
              >
                <SelectTrigger className="w-[140px] shrink-0" data-testid="select-consent-language">
                  <Globe className="me-2 h-4 w-4" />
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="en">{t("language_english")}</SelectItem>
                  <SelectItem value="hu">Magyar</SelectItem>
                  <SelectItem value="fa">فارسی</SelectItem>
                </SelectContent>
              </Select>
            </CardHeader>

            <CardContent className="pt-6 space-y-5">
              {actionableItems.length === 0 ? (
                <div
                  className="flex items-start gap-3 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm text-emerald-800 dark:text-emerald-300"
                  data-testid="consent-all-current-banner"
                >
                  <CheckCircle2 className="h-5 w-5 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">{t("consent_center.all_up_to_date_title")}</p>
                    <p className="text-xs opacity-90 mt-0.5">{t("consent_center.all_up_to_date_desc")}</p>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-800 dark:text-amber-300">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                    <span>{t("consent_center.action_required_banner", { count: actionableItems.length })}</span>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleAcceptAllPending}
                    className="h-7 text-xs border-amber-500/40 bg-background/80 hover:bg-background"
                    data-testid="button-select-all-pending"
                  >
                    {t("consent_center.select_all_pending")}
                  </Button>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="space-y-3">
                  {consentItems.map((item) => {
                    const isAccepted = item.status === "accepted";
                    const isUpdate = item.status === "update_required";
                    const isChecked = isAccepted || Boolean(selectedKeys[item.key]);

                    return (
                      <div
                        key={item.key}
                        data-testid={`consent-item-${item.consentType || item.doc?.slug || item.key}`}
                        className={`rounded-lg border p-4 transition-colors ${
                          isAccepted
                            ? "bg-muted/20 border-border"
                            : isUpdate
                              ? "bg-amber-500/5 border-amber-500/35"
                              : "bg-card border-border hover:border-primary/40"
                        }`}
                      >
                        <div className="flex items-start gap-3">
                          <Checkbox
                            id={`consent-${item.key}`}
                            checked={isChecked}
                            disabled={isAccepted || submitMutation.isPending}
                            onCheckedChange={(checked) => {
                              if (isAccepted) return;
                              setSelectedKeys((prev) => ({
                                ...prev,
                                [item.key]: Boolean(checked),
                              }));
                            }}
                            className="mt-1 shrink-0"
                            data-testid={`checkbox-consent-${item.consentType || item.doc?.slug || item.key}`}
                          />

                          <div className="flex-1 min-w-0 space-y-2">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <label
                                htmlFor={`consent-${item.key}`}
                                className={`text-sm font-semibold leading-snug ${
                                  isAccepted ? "cursor-default" : "cursor-pointer"
                                }`}
                              >
                                {item.title}
                              </label>

                              <div className="flex flex-wrap items-center gap-1.5">
                                {item.currentVersion && (
                                  <Badge variant="outline" className="text-[11px] font-medium">
                                    v{item.currentVersion}
                                  </Badge>
                                )}
                                {isAccepted && (
                                  <Badge
                                    variant="outline"
                                    className="text-[11px] border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                                  >
                                    <Lock className="h-3 w-3 me-1" />
                                    {item.acceptedVersion
                                      ? t("consent_center.status_accepted_ver", { version: item.acceptedVersion })
                                      : t("legal_modal.accepted_badge")}
                                  </Badge>
                                )}
                                {isUpdate && (
                                  <Badge
                                    variant="outline"
                                    className="text-[11px] border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                                  >
                                    <AlertCircle className="h-3 w-3 me-1" />
                                    {t("consent_center.status_update_required")}
                                  </Badge>
                                )}
                                {!isAccepted && !isUpdate && (
                                  <Badge variant="secondary" className="text-[11px]">
                                    <Clock className="h-3 w-3 me-1" />
                                    {t("consent_center.status_pending")}
                                  </Badge>
                                )}
                              </div>
                            </div>

                            <p className="text-xs text-muted-foreground leading-relaxed">
                              {item.summary}
                            </p>

                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                              <button
                                type="button"
                                onClick={() => setActiveModalItem(item)}
                                className="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:text-primary/80 hover:underline underline-offset-2 transition-colors"
                                data-testid={`button-read-consent-${item.consentType || item.doc?.slug || item.key}`}
                              >
                                <FileText className="h-3.5 w-3.5 shrink-0" />
                                <span>{t("consent_center.read_document")}</span>
                              </button>

                              {isAccepted && item.acceptedAt && (
                                <span className="text-[11px] text-muted-foreground">
                                  {t("consent_center.accepted_on", {
                                    date: formatDateSafe(item.acceptedAt),
                                  })}
                                </span>
                              )}
                              {isUpdate && item.previousVersion && (
                                <span className="text-[11px] text-amber-700 dark:text-amber-300">
                                  {t("consent_center.previous_version_note", {
                                    prev: item.previousVersion,
                                    next: item.currentVersion || "",
                                  })}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="pt-2">
                  <Button
                    type="submit"
                    className="w-full font-semibold"
                    disabled={actionableItems.length === 0 || submitMutation.isPending}
                    data-testid="button-submit-consents"
                  >
                    {submitMutation.isPending ? (
                      <>
                        <Loader2 className="h-4 w-4 me-2 animate-spin" />
                        {t("consent_center.submitting")}
                      </>
                    ) : actionableItems.length === 0 ? (
                      <>
                        <CheckCircle2 className="h-4 w-4 me-2" />
                        {t("consent_center.all_accepted_button")}
                      </>
                    ) : selectedActionableItems.length > 0 ? (
                      t("consent_center.submit_selected_button", {
                        count: selectedActionableItems.length,
                      })
                    ) : (
                      t("consent_center.submit_button")
                    )}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>

          {/* Clean, deduplicated Consent History */}
          {currentHistory.length > 0 && (
            <Card>
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 pb-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <History className="h-4 w-4 text-primary" />
                    <CardTitle className="text-lg font-semibold">
                      {t("consent_center.history_title")}
                    </CardTitle>
                  </div>
                  <CardDescription className="text-xs">
                    {consolidatedDuplicatesCount > 0
                      ? t("consent_center.history_consolidated_desc", {
                          count: consolidatedDuplicatesCount,
                        })
                      : t("consent_center.history_desc")}
                  </CardDescription>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={downloadAllSummary}
                  className="text-xs"
                  data-testid="button-download-all-consents"
                >
                  <Download className="h-3.5 w-3.5 me-1.5" />
                  {t("consent_center.download_summary")}
                </Button>
              </CardHeader>

              <CardContent className="space-y-2">
                {currentHistory.map((entry) => (
                  <div
                    key={entry.key}
                    className="flex items-center justify-between gap-3 rounded-lg border bg-card px-3.5 py-2.5"
                    data-testid={`history-entry-${entry.key}`}
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-medium truncate">{entry.title}</p>
                        <Badge variant="secondary" className="text-[10px]">
                          v{entry.version}
                        </Badge>
                      </div>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        {formatDateSafe(entry.acceptedAt, true)}
                        {entry.ipAddress ? ` • ${entry.ipAddress}` : ""}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => downloadHistoryEntry(entry)}
                      title={t("consent_center.download_record")}
                      data-testid={`button-download-${entry.key}`}
                    >
                      <Download className="h-4 w-4" />
                    </Button>
                  </div>
                ))}

                {olderHistory.length > 0 && (
                  <div className="pt-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setShowOlderHistory((v) => !v)}
                      className="text-xs text-muted-foreground hover:text-foreground w-full justify-between"
                      data-testid="button-toggle-older-history"
                    >
                      <span>
                        {showOlderHistory
                          ? t("consent_center.hide_older_versions")
                          : t("consent_center.show_older_versions", { count: olderHistory.length })}
                      </span>
                      {showOlderHistory ? (
                        <ChevronUp className="h-4 w-4" />
                      ) : (
                        <ChevronDown className="h-4 w-4" />
                      )}
                    </Button>

                    {showOlderHistory && (
                      <div className="mt-2 space-y-2 border-t pt-2">
                        {olderHistory.map((entry) => (
                          <div
                            key={entry.key}
                            className="flex items-center justify-between gap-3 rounded-lg border border-dashed bg-muted/20 px-3.5 py-2"
                          >
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <p className="text-xs font-medium text-muted-foreground truncate">
                                  {entry.title}
                                </p>
                                <Badge variant="outline" className="text-[10px]">
                                  v{entry.version}
                                </Badge>
                              </div>
                              <p className="text-[11px] text-muted-foreground mt-0.5">
                                {formatDateSafe(entry.acceptedAt, true)}
                                {entry.ipAddress ? ` • ${entry.ipAddress}` : ""}
                              </p>
                            </div>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              onClick={() => downloadHistoryEntry(entry)}
                              title={t("consent_center.download_record")}
                            >
                              <Download className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      </main>
      <Footer />

      <LegalConsentModal
        open={Boolean(activeModalItem)}
        onOpenChange={(open) => {
          if (!open) setActiveModalItem(null);
        }}
        doc={activeModalItem?.doc ?? null}
        fallbackTitle={activeModalItem?.title || ""}
        fallbackText={activeModalItem?.fallbackText}
        fallbackRoute={
          activeModalItem?.doc?.resolved_public_path &&
          !activeModalItem.doc.resolved_public_path.startsWith("/consent")
            ? activeModalItem.doc.resolved_public_path
            : activeModalItem?.fallbackRoute && activeModalItem.fallbackRoute !== "/consent"
              ? `${activeModalItem.fallbackRoute}?country=${userCountry}`
              : undefined
        }
        isStandaloneDeclaration={activeModalItem?.isStandaloneDeclaration}
        accepted={activeModalItem?.status === "accepted"}
        onAccept={
          activeModalItem && activeModalItem.status !== "accepted"
            ? () => {
                setSelectedKeys((prev) => ({
                  ...prev,
                  [activeModalItem.key]: true,
                }));
              }
            : undefined
        }
      />
    </div>
  );
}
