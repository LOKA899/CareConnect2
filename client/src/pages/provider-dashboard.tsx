import { formatDate, formatWeekLabel, getTodayYmdInTz, localYmd } from "@/lib/datetime";
import { gregorianToIranian, getIranianWeekStart, isIranianLocale, toPersianDigits } from "@/lib/iranian-calendar";
import React, { useState, useEffect, useMemo, useCallback, Suspense, lazy } from "react";
import { useLocation, useSearch } from "wouter";
import { useQuery, useMutation } from "@tanstack/react-query";
import { QK } from "@/lib/query-keys";
import { useTranslation } from "react-i18next";
import { reportStatusLabel, reportVisitTypeLabel } from "@/lib/report-localization";
import { localizeMedicalTerm } from "@/lib/medical-localization";
import { localizePersonName } from "@shared/display-localization";
import { Link } from "wouter";
import { Header } from "@/components/header";
import { PageBreadcrumbs } from "@/components/page-breadcrumbs";
import { DashboardMobileNav, type DashboardNavGroup, type DashboardNavItem } from "@/components/dashboard-mobile-nav";
import { PanelErrorBoundary } from "@/components/global-error-boundary";
import { NewTicketDialog } from "@/components/new-ticket-dialog";
import { ReportBugDialog } from "@/components/report-bug-dialog";
import { AppointmentTimeContext } from "@/components/appointment/AppointmentTimeContext";
import { Footer } from "@/components/footer";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { AvatarSM } from "@/components/ui/provider-image";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/lib/auth";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useCurrency, formatInCurrency } from "@/lib/currency";
import {
  getFlaggedProviderDocs,
  getProviderDocLabel,
  getProviderDocActionStatusLabel,
} from "@/lib/provider-document-status";
import {
  Calendar as CalendarIcon,
  Clock,
  DollarSign,
  Star,
  Users,
  TrendingUp,
  FileText,
  Image as ImageIcon,
  Plus,
  Banknote,
  Wallet,
  Settings,
  Shield,
  Lock,
  Pencil,
  BarChart2,
  CalendarDays,
  Reply,
  AlertTriangle,
  Zap,
  ChevronRight,
  MessageSquare,
  Bug,
  Bell,
  UserRound,
  LayoutDashboard,
  Briefcase,
  MapPin,
  Stethoscope,
  FileCheck,
  Loader2,
  ClipboardCheck,
  SendHorizonal,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCcw,
  CheckCircle2,
} from "lucide-react";
import { ResponsiveContainer, AreaChart, Area, Tooltip } from "recharts";
import type { AppointmentWithDetails, ProviderWithServices, ReviewWithPatient } from "@shared/schema";
import { usePageTitle } from "@/hooks/use-page-title";
import { useDashboardSidebar } from "@/hooks/use-dashboard-sidebar";
import type { ProfileSection, ProfileSubSection } from "@/components/provider/dashboard/ProviderProfileTab";

// ── Lazy-loaded heavy dashboard panels ────────────────────────────────────────
const ProviderAppointmentsTabs = lazy(() => import("@/components/provider/dashboard/ProviderAppointmentsTabs").then((m) => ({ default: m.ProviderAppointmentsTabs })));
const ProviderServicesTab = lazy(() => import("@/components/provider/dashboard/ProviderServicesTab").then((m) => ({ default: m.ProviderServicesTab })));
const ProviderProfileTab = lazy(() => import("@/components/provider/dashboard/ProviderProfileTab").then((m) => ({ default: m.ProviderProfileTab })));
const ProviderReportingCenter = lazy(() => import("@/components/provider/dashboard/ProviderReportingCenter").then((m) => ({ default: m.ProviderReportingCenter })));
const ProviderTimeEngine = lazy(() => import("@/components/provider/dashboard/ProviderTimeEngine").then((m) => ({ default: m.ProviderTimeEngine })));
const ProviderInvoicesTab = lazy(() => import("@/components/provider/dashboard/ProviderInvoicesTab").then((m) => ({ default: m.ProviderInvoicesTab })));
const ProviderPayoutPanel = lazy(() => import("@/components/provider-payout-panel").then((m) => ({ default: m.ProviderPayoutPanel })));
const ProviderWalletPanel = lazy(() => import("@/components/provider-wallet-panel").then((m) => ({ default: m.ProviderWalletPanel })));
const GroupSessionsPanel = lazy(() => import("@/components/group-sessions-panel").then((m) => ({ default: m.GroupSessionsPanel })));
const SmartScheduler = lazy(() => import("@/components/provider/SmartScheduler").then((m) => ({ default: m.SmartScheduler })));
const PayoutSettings = lazy(() => import("@/components/provider/PayoutSettings").then((m) => ({ default: m.PayoutSettings })));

function PanelFallback() {
  return (
    <div className="space-y-4 py-2">
      <Skeleton className="h-24 w-full rounded-2xl" />
      <Skeleton className="h-56 w-full rounded-2xl" />
    </div>
  );
}

// ── Provider Insights data types ───────────────────────────────────────────────
interface InsightsData {
  weeklyRevenue: { week: string; revenue: number; count: number }[];
  heatmap: number[][];
  kpi: {
    cancellationRate: number;
    utilizationPct: number;
    bookingConversionRate: number;
    repeatPatientPct: number;
    lostBookings: number;
    totalCompleted: number;
    totalBookings: number;
  };
  popularServices: { name: string; count: number }[];
  repeatPatients: { patientId: string; name: string; visitCount: number; lastVisit: string }[];
  growthTips?: string[];
  growthTipKeys?: Array<{ key: string; count?: number }>;
}

// ── Profile completeness helpers ──────────────────────────────────────────────
const PROFILE_SECTIONS: { section: ProfileSection; labelKey: string; labelFallback: string; icon: string; checks: (p: any) => { label: string; done: boolean }[] }[] = [
  { section: "professional", labelKey: "provider_sweep.profile.professional_info", labelFallback: "Professional Info", icon: "👤", checks: (p: any) => [
    { label: "Specialization", done: !!p.specialization },
    { label: "Bio / About you", done: !!p.bio },
    { label: "Years of experience", done: p.yearsExperience != null && p.yearsExperience > 0 },
    { label: "Education", done: !!p.education },
  ]},
  { section: "verification", labelKey: "provider_sweep.profile.credentials_kyc", labelFallback: "Credentials & KYC", icon: "🪪", checks: (p: any) => [
    { label: "License number", done: !!p.licenseNumber },
    { label: "Licensing authority", done: !!p.licensingAuthority },
  ]},
  { section: "workplace", labelKey: "provider_sweep.profile.workplace", labelFallback: "Workplace", icon: "📍", checks: (p: any) => [
    { label: "Primary location", done: !!p.primaryServiceLocation || !!p.city },
    { label: "City", done: !!p.city },
  ]},
  { section: "services", labelKey: "provider_sweep.profile.service_delivery", labelFallback: "Service Delivery", icon: "🩺", checks: (p: any) => [
    { label: "At least one service mode", done: Array.isArray(p.serviceModes) && p.serviceModes.length > 0 },
  ]},
 ] as { section: ProfileSubSection; labelKey: string; labelFallback: string; icon: string; checks: (p: any) => { label: string; done: boolean }[] }[];

function ProfileCompletenessCard({
  provider,
  flaggedDocs = [],
  onProfileClick,
}: {
  provider: any;
  flaggedDocs?: any[];
  onProfileClick?: (section?: ProfileSubSection, docType?: string) => void;
}) {
  const { t } = useTranslation();
  const [dismissed, setDismissed] = useState(() => {
    try { return localStorage.getItem("profile_completeness_dismissed") === "1"; } catch { return false; }
  });

  if (!provider) return null;

  const hasFlagged = flaggedDocs.length > 0;
  const isActionRequired = hasFlagged || provider?.status === "action_required" || provider?.status === "rejected";

  const allChecks = [
    ...PROFILE_SECTIONS.flatMap((s) => s.checks(provider)),
    ...flaggedDocs.map((doc: any) => ({ label: getProviderDocLabel(doc.documentType, t), done: false })),
    ...(isActionRequired && !hasFlagged
      ? [{ label: t("provider_dashboard.requested_profile_updates", "Requested profile updates"), done: false }]
      : []),
  ];
  const totalFields = Math.max(1, allChecks.length);
  const filledFields = allChecks.filter((c) => c.done).length;
  const pct = Math.round((filledFields / totalFields) * 100);

  if (pct === 100 && !isActionRequired) return null;
  if (dismissed && !isActionRequired) return null;

  const incompleteSections = PROFILE_SECTIONS.filter((s) => s.checks(provider).some((c) => !c.done));

  const getColor = () => isActionRequired ? "text-rose-600 dark:text-rose-400" : pct >= 80 ? "text-emerald-600 dark:text-emerald-400" : pct >= 50 ? "text-amber-600 dark:text-amber-400" : "text-rose-600 dark:text-rose-400";

  return (
    <div className={`mb-6 rounded-2xl border shadow-sm overflow-hidden ${isActionRequired ? "border-rose-200 dark:border-rose-800 bg-rose-50/40 dark:bg-rose-950/20" : "border-border bg-gradient-to-br from-background to-muted/30"}`} data-testid="card-profile-completeness">
      <div className="p-4 sm:p-5">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 sm:gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="relative h-14 w-14 flex-shrink-0">
              <svg className="h-14 w-14 -rotate-90" viewBox="0 0 56 56">
                <circle cx="28" cy="28" r="24" fill="none" stroke="currentColor" strokeWidth="4" className="text-muted/30" />
                <circle cx="28" cy="28" r="24" fill="none" stroke="currentColor" strokeWidth="4"
                  strokeDasharray={`${(pct / 100) * 150.8} 150.8`} strokeLinecap="round" className={getColor()} />
              </svg>
              <span className={`absolute inset-0 flex items-center justify-center text-xs font-bold ${getColor()}`}>{pct}%</span>
            </div>
            <div className="min-w-0">
              <p className="font-semibold text-sm">
                {isActionRequired
                  ? t("provider_dashboard.action_required_resubmit", "Action Required — Resubmission Needed")
                  : t("provider_dashboard.profile_completeness", "Profile completeness")}
              </p>
              <p className="text-xs text-muted-foreground mt-0.5">
                {hasFlagged
                  ? t("provider_dashboard.flagged_docs_summary", "{{count}} document(s) require re-upload before review can continue.", { count: flaggedDocs.length })
                  : isActionRequired
                    ? t("provider_dashboard.action_required_desc", "Our team has requested changes to your profile. Update the flagged items, then resubmit.")
                    : pct < 50 ? t("provider_dashboard.profile_needs_info", "Your profile needs more info before members can find and book you.")
                      : pct < 80 ? t("provider_dashboard.profile_almost", "Almost there — a few more fields and you'll be discoverable.")
                        : t("provider_dashboard.profile_looking_good", "Looking good! Just a few optional items remaining.")}
              </p>
            </div>
          </div>
          {!isActionRequired && (
            <button
              className="text-xs text-muted-foreground hover:text-foreground transition-colors shrink-0 self-end sm:self-start min-h-[36px] px-2 -mx-2"
              onClick={() => { localStorage.setItem("profile_completeness_dismissed", "1"); setDismissed(true); }}
              data-testid="button-dismiss-profile-completeness"
            >
               {t("provider_dashboard.dismiss", "Dismiss")}
            </button>
          )}
        </div>
        <div className="mt-4">
          <Progress value={pct} className="h-1.5" />
        </div>
        {isActionRequired && (
          <div className="mt-4 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/25 p-3 space-y-2">
            {provider?.rejectionReason && (
              <p className="text-xs text-rose-800 dark:text-rose-300">
                <span className="font-semibold">{t("provider_dashboard.admin_feedback", "Admin feedback:")}</span> {provider.rejectionReason}
              </p>
            )}
            {hasFlagged ? (
              <>
                <p className="text-xs font-semibold text-rose-800 dark:text-rose-300">
                  {t("provider_dashboard.docs_to_resubmit", "Items to re-upload / resubmit:")}
                </p>
                <ul className="space-y-1.5">
                  {flaggedDocs.map((doc: any) => (
                    <li key={doc.documentType} className="text-xs text-rose-700 dark:text-rose-300 flex flex-col sm:flex-row sm:items-start justify-between gap-2 rounded-lg bg-background/80 border border-rose-200/70 dark:border-rose-800/70 px-2.5 py-2 sm:py-1.5">
                      <div className="min-w-0 flex-1">
                        <span className="font-medium">{getProviderDocLabel(doc.documentType, t)}</span>
                        <span className="ms-1.5 text-[10px] font-medium px-1.5 py-0.5 rounded bg-orange-100 text-orange-700 dark:bg-orange-900/40 dark:text-orange-300">
                          {getProviderDocActionStatusLabel(doc.verificationStatus, t, doc.expiryDate)}
                        </span>
                        {doc.adminNote && (
                          <span className="block mt-0.5 text-rose-600 dark:text-rose-400 italic">"{doc.adminNote}"</span>
                        )}
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        className="min-h-[36px] sm:h-6 px-3 sm:px-2 text-[11px] shrink-0 self-start sm:self-center border-rose-300 text-rose-700 hover:bg-rose-100 dark:border-rose-700 dark:text-rose-300"
                        onClick={() => onProfileClick?.("verification", doc.documentType)}
                      >
                        {t("provider_dashboard.reupload", "Re-upload")} <span className="inline-block ms-1 rtl:rotate-180">→</span>
                      </Button>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
                <p className="text-xs text-rose-700 dark:text-rose-400">
                  {t("provider_dashboard.review_documents_and_resubmit", "Please review your profile details and documents, update any flagged items, and resubmit.")}
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  className="w-full sm:w-auto min-h-[40px] sm:h-7 text-xs shrink-0 border-rose-300 text-rose-700 hover:bg-rose-100 dark:border-rose-700 dark:text-rose-300"
                  onClick={() => onProfileClick?.("verification")}
                >
                  {t("provider_dashboard.check_documents", "Check Documents")} <span className="inline-block ms-1 rtl:rotate-180">→</span>
                </Button>
              </div>
            )}
          </div>
        )}
        {incompleteSections.length > 0 && (
          <div className="flex flex-wrap gap-2 mt-4">
            {incompleteSections.map((section) => {
              const missing = section.checks(provider).filter((c) => !c.done);
              return (
                <button key={section.section}
                  onClick={() => onProfileClick?.(section.section as ProfileSubSection)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 sm:py-1.5 min-h-[40px] sm:min-h-0 rounded-xl border border-border bg-background hover:border-primary/50 hover:bg-primary/5 transition-all text-sm text-muted-foreground hover:text-foreground group text-start"
                  data-testid={`button-complete-section-${section.section}`}>
                  <span>{section.icon}</span>
                    <span className="font-medium">{t(section.labelKey, section.labelFallback)}</span>
                  <Badge variant="secondary" className="text-[10px] h-4 px-1.5">{missing.length}</Badge>
                  <ChevronRight className="h-3 w-3 opacity-0 group-hover:opacity-100 transition-opacity rtl:rotate-180" />
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

// ── Provider Insights Tab ─────────────────────────────────────────────────────
function ProviderInsightsTab({ data, fmtMoney }: { data: InsightsData; fmtMoney: (v: number) => string; }) {
  const { t } = useTranslation();
  const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
  const weeklyRevenue = data.weeklyRevenue.map((w) => ({ ...w, week: formatWeekLabel(w.week) }));
  const BUSINESS_HOURS = Array.from({ length: 14 }, (_, i) => i + 7);
  const heatMax = Math.max(1, ...(data.heatmap ?? []).flatMap((row) => row));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 sm:gap-3">
        <Card data-testid="kpi-completion-rate"><CardContent className="p-3.5 sm:pt-5 sm:pb-4 sm:px-6">
          <p className="text-xs text-muted-foreground">{t("provider_dashboard.insights_completion_rate", "Completion rate")}</p>
          <p className="text-xl sm:text-2xl font-bold mt-1">{data.kpi.utilizationPct}%</p>
          <p className="text-xs text-muted-foreground mt-1">{t("provider_dashboard.insights_bookings_count", "{{completed}} of {{total}} bookings", { completed: data.kpi.totalCompleted, total: data.kpi.totalBookings })}</p>
        </CardContent></Card>
        <Card data-testid="kpi-cancellation-rate"><CardContent className="p-3.5 sm:pt-5 sm:pb-4 sm:px-6">
          <p className="text-xs text-muted-foreground">{t("provider_dashboard.insights_cancellation_rate", "Cancellation rate")}</p>
          <p className="text-xl sm:text-2xl font-bold mt-1 text-rose-600 dark:text-rose-400">{data.kpi.cancellationRate}%</p>
          <p className="text-xs text-muted-foreground mt-1">{t("provider_dashboard.insights_lost_bookings", "Lost: {{count}} bookings", { count: data.kpi.lostBookings })}</p>
        </CardContent></Card>
        <Card data-testid="kpi-repeat-patients"><CardContent className="p-3.5 sm:pt-5 sm:pb-4 sm:px-6">
          <p className="text-xs text-muted-foreground">{t("provider_dashboard.insights_repeat_clients", "Repeat members")}</p>
          <p className="text-xl sm:text-2xl font-bold mt-1 text-emerald-600 dark:text-emerald-400">{data.kpi.repeatPatientPct}%</p>
          <p className="text-xs text-muted-foreground mt-1">{t("provider_dashboard.insights_loyal_clients", "{{count}} loyal members", { count: data.repeatPatients.length })}</p>
        </CardContent></Card>
        <Card data-testid="kpi-conversion-rate"><CardContent className="p-3.5 sm:pt-5 sm:pb-4 sm:px-6">
          <p className="text-xs text-muted-foreground">{t("provider_dashboard.insights_booking_conversion", "Booking conversion")}</p>
          <p className="text-xl sm:text-2xl font-bold mt-1">{data.kpi.bookingConversionRate}%</p>
          <p className="text-xs text-muted-foreground mt-1">{t("provider_dashboard.analytics_last_12_months", "Last 12 months")}</p>
        </CardContent></Card>
      </div>

      <Card>
        <CardHeader><CardTitle className="text-base flex items-center gap-2"><TrendingUp className="h-4 w-4" /> {t("provider_dashboard.insights_revenue_12_weeks", "Revenue · last 12 weeks")}</CardTitle></CardHeader>
        <CardContent style={{ height: 260 }}>
          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            <AreaChart data={weeklyRevenue}>
              <Tooltip formatter={(v: any) => fmtMoney(Number(v))} />
              <Area type="monotone" dataKey="revenue" stroke="hsl(var(--primary))" strokeWidth={2} fill="hsl(var(--primary) / 0.1)" />
            </AreaChart>
          </ResponsiveContainer>
        </CardContent>
      </Card>

      {data.repeatPatients.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-base flex items-center gap-2"><Users className="h-4 w-4" /> {t("provider_dashboard.insights_loyal_clients_title", "Loyal members")}</CardTitle></CardHeader>
          <CardContent>
            <div className="space-y-2">
              {data.repeatPatients.slice(0, 10).map((p) => (
                <div key={p.patientId} className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 py-2.5 border-b border-border/50 last:border-0" data-testid={`row-repeat-patient-${p.patientId}`}>
                  <div>
                    <span className="font-medium text-sm">{p.name}</span>
                    <span className="text-xs text-muted-foreground ml-2">· {t("provider_dashboard.insights_visits", "{{count}} visits", { count: p.visitCount })}</span>
                  </div>
                  <div className="sm:text-right text-xs text-muted-foreground">{t("provider_dashboard.insights_last_visit", "Last: {{date}}", { date: formatDate(p.lastVisit) || p.lastVisit })}</div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {(data.growthTips ?? []).length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <TrendingUp className="h-4 w-4 text-emerald-500" />
              {t("provider_dashboard.growth_recommendations", "Growth Recommendations")}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-2.5">
              {(data.growthTips ?? []).map((tip, i) => (
                <li key={i} className="flex items-start gap-2.5 text-sm" data-testid={`growth-tip-${i}`}>
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-400 text-xs font-bold">{i + 1}</span>
                  <span className="text-muted-foreground leading-relaxed">
                    {data.growthTipKeys?.[i]
                      ? t(`provider_dashboard.${data.growthTipKeys[i].key}`, tip, { count: data.growthTipKeys[i].count })
                      : tip}
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("provider_dashboard.insights_busy_periods", "Busy periods · last 6 months")}</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <div className="grid gap-0.5" style={{ gridTemplateColumns: `44px repeat(7, 1fr)`, minWidth: 340 }}>
              <div />
              {DAYS.map((d) => <div key={d} className="text-center text-[10px] font-medium text-muted-foreground pb-1">{t(`provider_dashboard.day_${d}_short`, d)}</div>)}
              {BUSINESS_HOURS.map((hour) => (
                <React.Fragment key={hour}>
                  <div className="text-[10px] text-muted-foreground flex items-center justify-end pr-1.5 h-6">{String(hour).padStart(2, "0")}:00</div>
                  {DAYS.map((_, dow) => {
                    const cnt = data.heatmap[dow]?.[hour] ?? 0;
                    const intensity = cnt === 0 ? 0 : Math.max(0.1, cnt / heatMax);
                    return (
                      <div key={`${dow}-${hour}`} title={cnt > 0 ? t("provider_dashboard.insights_appointments", "{{count}} appointments", { count: cnt }) : t("provider_dashboard.insights_no_appointments", "No appointments")}
                        className="h-6 rounded-sm border border-border/40" data-testid={`heatmap-cell-${dow}-${hour}`}
                        style={{ backgroundColor: cnt === 0 ? "hsl(var(--muted))" : `hsl(var(--primary) / ${Math.round(intensity * 100)}%)` }} />
                    );
                  })}
                </React.Fragment>
              ))}
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

// ── Main Dashboard ─────────────────────────────────────────────────────────────
export default function ProviderDashboard() {
  const { t, i18n } = useTranslation();
  usePageTitle(t("provider_dashboard.meta_title", "Provider Dashboard"));
  const { user } = useAuth();
  const { toast } = useToast();
  const [, setLocation] = useLocation();
  const searchString = useSearch();
  const { format: fmtMoney } = useCurrency();

  const [activeTab, setActiveTabState] = useState<string>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get("tab") || "overview";
  });
  const setActiveTab = useCallback((nextTab: string) => {
    setActiveTabState(nextTab);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      if (url.searchParams.get("tab") !== nextTab) {
        url.searchParams.set("tab", nextTab);
        if (nextTab !== "profile") {
          url.searchParams.delete("section");
        }
        window.history.replaceState({}, "", `${url.pathname}${url.search}`);
      }
    }
  }, []);
  const [highlightApptId, setHighlightApptId] = useState<string | null>(null);
  const [profileOpenSection, setProfileOpenSection] = useState<ProfileSection | undefined>(undefined);
  const [profileSection, setProfileSectionState] = useState<ProfileSubSection>(() => {
    const params = new URLSearchParams(window.location.search);
    const sec = params.get("section");
    if (sec === "personal" || sec === "professional" || sec === "workplace" || sec === "services" || sec === "verification" || sec === "settings" || sec === "overview") {
      return sec;
    }
    return "overview";
  });
  const setProfileSection = useCallback((nextSection: ProfileSubSection) => {
    setProfileSectionState(nextSection);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", "profile");
      if (nextSection && nextSection !== "overview") {
        url.searchParams.set("section", nextSection);
      } else {
        url.searchParams.delete("section");
      }
      window.history.replaceState({}, "", `${url.pathname}${url.search}`);
    }
  }, []);
  const [focusDocType, setFocusDocType] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get("doc") || null;
  });
  const { collapsed: sidebarCollapsed, toggle: toggleSidebar } = useDashboardSidebar("provider");
  const [newTicketOpen, setNewTicketOpen] = useState(false);
  const [reportBugOpen, setReportBugOpen] = useState(false);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [patientTimelineId, setPatientTimelineId] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(searchString || window.location.search);
    const tab = params.get("tab");
    const section = params.get("section");
    const docParam = params.get("doc");
    const topupStatus = params.get("topup");
    if (tab) {
      setActiveTabState(tab);
    }
    if (section === "personal" || section === "professional" || section === "workplace" || section === "services" || section === "verification" || section === "settings" || section === "overview") {
      setProfileSectionState(section);
    }
    if (docParam) {
      setFocusDocType(docParam);
    }
    if (topupStatus === "success") {
      const sessionId = params.get("session_id");
      if (sessionId) {
        apiRequest("GET", `/api/provider/wallet/topup/verify?sessionId=${encodeURIComponent(sessionId)}`)
          .then((response) => response.json())
          .then((result: { status?: string; credited?: boolean }) => {
            if (result.status === "paid") {
              toast({
                title: t("provider_dashboard_extra.wallet_topped_up", "Provider wallet topped up"),
                description: result.credited
                  ? t("provider_dashboard_extra.funds_added", "Your funds have been added to the wallet.")
                  : t("provider_dashboard_extra.top_up_already_added", "This top-up was already added to the wallet."),
              });
              queryClient.invalidateQueries({ queryKey: ["/api/provider/wallet"] });
              queryClient.invalidateQueries({ queryKey: ["/api/provider/wallet/ledger"] });
              queryClient.invalidateQueries({ queryKey: ["/api/provider/wallet/monthly"] });
              queryClient.invalidateQueries({ queryKey: ["/api/provider/wallet/breakdown"] });
            } else {
              toast({
                title: t("provider_dashboard_extra.payment_processing", "Payment is still processing"),
                description: t("provider_dashboard_extra.stripe_pending", "Stripe has not confirmed the top-up yet. Please refresh shortly."),
                variant: "default",
              });
            }
          })
          .catch(() => {
            toast({
              title: t("provider_dashboard_extra.top_up_verification_pending", "Top-up verification pending"),
              description: t("provider_dashboard_extra.confirmation_processing", "Payment succeeded, but confirmation is still processing. Please refresh shortly."),
            });
          });
      } else {
        toast({
          title: t("provider_dashboard_extra.top_up_verification_pending", "Top-up verification pending"),
          description: t("provider_dashboard_extra.no_checkout_session", "Payment succeeded, but no Checkout session was returned. Please refresh shortly."),
        });
      }
      window.history.replaceState({}, "", window.location.pathname);
    } else if (topupStatus === "cancelled") {
      toast({
        title: t("provider_dashboard_extra.top_up_cancelled", "Top-up cancelled"),
        description: t("provider_dashboard_extra.no_charge", "No charge was made."),
      });
      window.history.replaceState({}, "", window.location.pathname);
    }
  }, [searchString, toast]);

  // ── Queries ────────────────────────────────────────────────────────────────
  const {
    data: providerData,
    isLoading: isLoadingProvider,
    isError: isErrorProvider,
    error: providerError,
    refetch: refetchProvider,
  } = useQuery<ProviderWithServices>({
    queryKey: QK.providerMe(),
  });

  // Provider appointment APIs intentionally omit patient totals. Analytics use
  // the immutable provider settlement snapshot attached to each appointment.
  const providerNativeCurrency =
    providerData?.countryCode === "IR" ? "IRR" :
    providerData?.countryCode === "HU" ? "HUF" :
    "USD";
  const fmtEarnings = (n: number) => formatInCurrency(n, providerNativeCurrency);
  const providerNetForAppointment = (appointment: any) =>
    Number(appointment.providerFinancials?.providerNetEarningsDisplay
      ?? appointment.providerFinancials?.providerNetEarningsLocal
      ?? 0);

  const appointmentTabs = new Set(["upcoming", "active", "history", "calendar", "analytics"]);
  const {
    data: appointments,
    isLoading: isLoadingAppointments,
    isError: isErrorAppointments,
    refetch: refetchAppointments,
  } = useQuery<AppointmentWithDetails[]>({
    queryKey: QK.providerAppointments(),
    enabled: !!providerData?.id,
    refetchInterval: appointmentTabs.has(activeTab) ? 60_000 : false,
    staleTime: 30_000,
  });

  const { data: providerWithServices } = useQuery<ProviderWithServices>({
    queryKey: QK.provider(providerData?.id ?? ""),
    enabled: !!providerData?.id,
  });

  const { data: providerReviews } = useQuery<ReviewWithPatient[]>({
    queryKey: QK.providerReviews(providerData?.id ?? ""),
    enabled: !!providerData?.id,
    staleTime: 60_000,
  });

  const { data: insightsData, isLoading: insightsLoading } = useQuery<InsightsData>({
    queryKey: QK.providerInsights(),
    enabled: activeTab === "insights",
  });

  const { data: providerDocs = [] } = useQuery<any[]>({
    queryKey: ["/api/provider/documents"],
    staleTime: 30_000,
    enabled: !!providerData,
  });
  const flaggedProviderDocs = useMemo(() => getFlaggedProviderDocs(providerDocs), [providerDocs]);
  const rejectedDocCount = flaggedProviderDocs.length;

  const { data: providerNotifications = [] } = useQuery<any[]>({
    queryKey: QK.notifications(),
    enabled: !!providerData,
    staleTime: 60_000,
  });

  const providerStatusRaw = (providerData as any)?.status as string | undefined;
  const isProviderApprovedStatus = providerStatusRaw === "approved" || providerStatusRaw === "active";

  const { data: providerGroupSessions = [] } = useQuery<any[]>({
    queryKey: QK.providerGroupSessions(),
    enabled: !!providerData?.id && isProviderApprovedStatus,
    staleTime: 60_000,
  });

  const providerNotifCounts = useMemo(() => {
    const unread = (providerNotifications || []).filter((n: any) => !n.isRead);
    let finance = 0;
    let reviews = 0;
    let schedule = 0;
    let chat = 0;
    for (const n of unread) {
      const tp = String(n.type || "").toLowerCase();
      if (/payout|payment|wallet|invoice|refund/.test(tp)) finance++;
      else if (/review/.test(tp)) reviews++;
      else if (/appointment|reschedule|waitlist|slot/.test(tp)) schedule++;
      else if (/chat|message/.test(tp)) chat++;
    }
    return { total: unread.length, finance, reviews, schedule, chat };
  }, [providerNotifications]);

  // ── Mutations ──────────────────────────────────────────────────────────────
  const replyMutation = useMutation({
    mutationFn: async ({ id, reply }: { id: string; reply: string }) => {
      const res = await apiRequest("PATCH", `/api/reviews/${id}/reply`, { reply });
      return res.json();
    },
    onSuccess: (_, { id }) => {
      queryClient.invalidateQueries({ queryKey: QK.providerReviews(providerData?.id ?? "") });
      setReplyDrafts((d) => { const n = { ...d }; delete n[id]; return n; });
      toast({ title: t("provider_dashboard.toast_reply_sent", "Reply sent") });
    },
    onError: () => toast({ title: t("provider_dashboard.toast_reply_failed", "Failed to send reply"), variant: "destructive" }),
  });


  const BLOCKED_SUBMIT_STATUSES = ["submitted", "pending_approval", "approved", "active", "suspended", "deactivated"];

  // Consent dialog state — must accept both agreements before submitting
  const [consentDialogOpen, setConsentDialogOpen] = useState(false);
  const [agreedToProvider, setAgreedToProvider] = useState(false);
  const [agreedToData, setAgreedToData] = useState(false);
  const consentComplete = agreedToProvider && agreedToData;

  const submitReviewMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/provider/submit-review", {
        providerAgreementAccepted: true,
        dataProcessingAgreementAccepted: true,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw err;
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QK.providerMe() });
      queryClient.invalidateQueries({ queryKey: ["/api/provider/me"] });
      toast({ title: t("provider_dashboard_extra.submitted_for_review", "Submitted for review!"), description: t("provider_dashboard_extra.review_timing", "Our compliance team will review your profile within 1–3 business days.") });
    },
    onError: (e: any) => {
      const msg = e?.message || t("provider_dashboard.submission_failed", "Submission failed");
      toast({ title: t("provider_dashboard.submission_failed", "Submission failed"), description: msg, variant: "destructive" });
    },
  });

  // ── Stats derived from appointments ──────────────────────────────────────
  const allAppointments = appointments || [];
  const userTz = (user as any)?.timezone || (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return "UTC"; } })();
  const todayStr = getTodayYmdInTz(userTz);
  const actionableStatuses = ["pending", "approved", "confirmed", "rescheduled", "reschedule_requested", "reschedule_proposed"];
  const terminalStatuses = ["completed", "cancelled", "cancelled_by_patient", "cancelled_by_provider", "rejected", "expired", "no_show"];
  const todayAppointments = allAppointments.filter((a) => a.date === todayStr && !terminalStatuses.includes(a.status));
  const upcomingAppointments = allAppointments.filter((a) =>
    actionableStatuses.includes(a.status) && a.date > todayStr
  );
  const activeAppointments = allAppointments.filter((a) =>
    a.status === "in_progress" || (actionableStatuses.includes(a.status) && a.date === todayStr)
  );
  const historyAppointments = allAppointments.filter((a) =>
    terminalStatuses.includes(a.status) ||
    (actionableStatuses.includes(a.status) && a.date < todayStr)
  );
  const completedAppointments = allAppointments.filter((a) => a.status === "completed");
  const cancelledAppointments = allAppointments.filter((a) =>
    ["cancelled", "cancelled_by_patient", "cancelled_by_provider", "rejected", "expired", "no_show"].includes(a.status)
  );

  const uniquePatientCount = new Set(allAppointments.map((a) => a.patientId)).size;

  const uniqueClients = useMemo(() => {
    const map = new Map<string, { patientId: string; name: string; avatarUrl?: string | null; visitCount: number; lastVisit: string }>();
    for (const a of allAppointments) {
      const patient = (a as any).patient;
      const pid = a.patientId;
      if (!pid) continue;
      const existing = map.get(pid);
      if (existing) {
        existing.visitCount++;
        if (a.date > existing.lastVisit) existing.lastVisit = a.date;
      } else {
        map.set(pid, {
          patientId: pid,
          name: patient ? `${patient.firstName ?? ""} ${patient.lastName ?? ""}`.trim() : "",
          avatarUrl: patient?.avatarUrl,
          visitCount: 1,
          lastVisit: a.date,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => b.visitCount - a.visitCount);
  }, [allAppointments]);
  const pendingCount = allAppointments.filter((a) => a.status === "pending").length;
  const totalEarnings = completedAppointments.reduce((s, a) => s + providerNetForAppointment(a), 0);
  const now = new Date();
  const weekAgo = new Date(now); weekAgo.setDate(weekAgo.getDate() - 7);
  const monthAgo = new Date(now); monthAgo.setDate(monthAgo.getDate() - 30);
  const prevMonthAgo = new Date(now); prevMonthAgo.setDate(prevMonthAgo.getDate() - 60);
  const weekAgoStr = localYmd(weekAgo);
  const monthAgoStr = localYmd(monthAgo);
  const prevMonthAgoStr = localYmd(prevMonthAgo);
  const weeklyEarnings = completedAppointments.filter((a) => a.date >= weekAgoStr).reduce((s, a) => s + providerNetForAppointment(a), 0);
  const monthlyEarnings = completedAppointments.filter((a) => a.date >= monthAgoStr).reduce((s, a) => s + providerNetForAppointment(a), 0);
  const prevMonthEarnings = completedAppointments.filter((a) => a.date >= prevMonthAgoStr && a.date < monthAgoStr).reduce((s, a) => s + providerNetForAppointment(a), 0);
  const todayEarnings = completedAppointments.filter((a) => a.date === todayStr).reduce((s, a) => s + providerNetForAppointment(a), 0);
  const avgPerBooking = completedAppointments.length > 0 ? totalEarnings / completedAppointments.length : 0;
  const monthlyGrowthPct = prevMonthEarnings > 0 ? ((monthlyEarnings - prevMonthEarnings) / prevMonthEarnings) * 100 : 0;
  const completionRate = allAppointments.length > 0 ? Math.round((completedAppointments.length / allAppointments.length) * 100) : 0;
  const cancellationRate = allAppointments.length > 0
    ? Math.round((cancelledAppointments.length / allAppointments.length) * 100)
    : 0;
  const pendingCashCount = allAppointments.filter((a) => {
    const p = (a as any).payment;
    return p?.status === "pending" && p?.paymentMethod === "cash" && !["cancelled", "cancelled_by_patient", "cancelled_by_provider", "rejected", "no_show", "expired"].includes(a.status);
  }).length;

  const sparkData = (() => {
    const data: { v: number }[] = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(d.getDate() - i);
      const key = localYmd(d);
      data.push({ v: completedAppointments.filter((a) => a.date === key).reduce((s, a) => s + providerNetForAppointment(a), 0) });
    }
    return data;
  })();

  // ── Loading / error / onboarding gates ────────────────────────────────────
  const providerStatus = (providerData as any)?.status as string | undefined;
  const isApproved = providerStatus === "approved" || providerStatus === "active";
  const [lockedModalOpen, setLockedModalOpen] = useState(false);

  if (isLoadingProvider) {
    return (
      <div className="min-h-dvh flex flex-col dark:bg-[#0d0f1a]" data-testid="loading-provider-dashboard">
        <Header />
        <PageBreadcrumbs items={[{ label: t("provider_dashboard.provider_dashboard", "Provider Dashboard") }]} />
        <div className="flex flex-1 min-w-0">
          <aside className="hidden md:flex w-[260px] shrink-0 flex-col bg-[#121420] border-e border-[#1f2235] p-4 gap-3">
            <Skeleton className="h-20 w-full rounded-xl bg-white/10" />
            {Array.from({ length: 8 }).map((_, i) => (
              <Skeleton key={i} className="h-9 w-full rounded-lg bg-white/10" />
            ))}
          </aside>
          <main className="flex-1 min-w-0 py-6">
            <div className="container mx-auto px-3 sm:px-4 space-y-5">
              <Skeleton className="h-32 w-full rounded-2xl" />
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
                {Array.from({ length: 4 }).map((_, i) => (
                  <Skeleton key={i} className="h-28 w-full rounded-xl" />
                ))}
              </div>
              <Skeleton className="h-44 w-full rounded-2xl" />
            </div>
          </main>
        </div>
        <Footer />
      </div>
    );
  }

  if (isErrorProvider) {
    return (
      <div className="min-h-dvh flex flex-col dark:bg-[#0d0f1a]" data-testid="error-provider-dashboard">
        <Header />
        <PageBreadcrumbs items={[{ label: t("provider_dashboard.provider_dashboard", "Provider Dashboard") }]} />
        <main className="flex-1 flex items-center justify-center p-4">
          <Card className="max-w-md w-full border-destructive/30">
            <CardContent className="p-6 text-center space-y-4">
              <div className="mx-auto h-12 w-12 rounded-full bg-destructive/10 flex items-center justify-center text-destructive">
                <AlertTriangle className="h-6 w-6" />
              </div>
              <div className="space-y-1">
                <h1 className="text-lg font-semibold">
                  {t("provider_dashboard.load_failed_title", "Unable to load Provider Dashboard")}
                </h1>
                <p className="text-sm text-muted-foreground">
                  {(providerError as any)?.message || t("provider_dashboard.load_failed_desc", "Please check your connection and try again.")}
                </p>
              </div>
              <div className="flex flex-col sm:flex-row gap-2 justify-center">
                <Button onClick={() => refetchProvider()} className="min-h-[44px] gap-2" data-testid="button-retry-provider-dashboard">
                  <RotateCcw className="h-4 w-4" />
                  {t("common.retry", "Retry")}
                </Button>
                <Button variant="outline" className="min-h-[44px]" onClick={() => setLocation("/provider")}>
                  {t("provider_dashboard.back_to_overview", "Provider Home")}
                </Button>
              </div>
            </CardContent>
          </Card>
        </main>
        <Footer />
      </div>
    );
  }

  if (!isLoadingProvider && (!providerData || providerStatus === "draft") && activeTab !== "profile") {
    const onboardingSteps: Array<{
      key: ProfileSubSection;
      label: string;
      done: boolean;
      icon: React.ElementType;
    }> = [
      {
        key: "personal",
        label: t("provider_dashboard.nav_personal_info", "Personal Info"),
        done: Boolean(user?.firstName && user?.lastName && ((providerData as any)?.phone || (user as any)?.phone || (providerData as any)?.bio)),
        icon: UserRound,
      },
      {
        key: "professional",
        label: t("provider_dashboard.nav_professional", "Professional"),
        done: Boolean((providerData as any)?.specialization || (providerData as any)?.licenseNumber || (providerData as any)?.professionalTitle),
        icon: Briefcase,
      },
      {
        key: "workplace",
        label: t("provider_dashboard.nav_workplace", "Workplace"),
        done: Boolean((providerData as any)?.clinicName || (providerData as any)?.clinicFormattedAddress || (providerData as any)?.homeVisitEnabled),
        icon: MapPin,
      },
      {
        key: "services",
        label: t("provider_dashboard.services", "Services"),
        done: (providerWithServices?.services?.length ?? (providerData as any)?.servicesCount ?? 0) > 0,
        icon: Stethoscope,
      },
      {
        key: "verification",
        label: t("provider_dashboard.nav_documents", "Documents"),
        done: (providerDocs?.length ?? 0) > 0 && flaggedProviderDocs.length === 0,
        icon: FileCheck,
      },
    ];
    const completedCount = onboardingSteps.filter((s) => s.done).length;
    const onboardingPct = Math.round((completedCount / onboardingSteps.length) * 100);
    const nextPendingStep = onboardingSteps.find((s) => !s.done)?.key ?? "personal";

    return (
      <div className="min-h-dvh flex flex-col bg-background text-foreground">
        <Header />
        <main className="flex-1 flex items-center justify-center py-8 sm:py-12 px-4">
          <div className="w-full max-w-lg rounded-2xl border border-border/80 bg-card p-6 sm:p-8 shadow-sm">
            <div className="flex items-start gap-4 mb-5">
              <div className="h-12 w-12 rounded-2xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
                <ClipboardCheck className="h-6 w-6" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-muted-foreground tabular-nums">
                  {t("provider_dashboard.onboarding_progress", "{{done}} of {{total}} steps ready", { done: completedCount, total: onboardingSteps.length })} · {onboardingPct}%
                </p>
                <h1 className="text-xl sm:text-2xl font-bold text-foreground tracking-tight mt-0.5">
                  {t("provider_dashboard.complete_profile_title", "Complete Your Profile")}
                </h1>
                <p className="text-sm text-muted-foreground mt-1 leading-relaxed">
                  {t("provider_dashboard.complete_profile_desc", "To start managing appointments and services, you'll need to set up your professional profile first.")}
                </p>
              </div>
            </div>

            <Progress value={onboardingPct} className="h-2 mb-5" />

            <div className="space-y-2 mb-6" data-testid="provider-onboarding-checklist">
              {onboardingSteps.map((step) => {
                const StepIcon = step.icon;
                return (
                  <button
                    key={step.key}
                    type="button"
                    onClick={() => {
                      setProfileSection(step.key);
                      setActiveTab("profile");
                    }}
                    className="w-full flex items-center justify-between gap-3 rounded-xl border border-border/80 bg-muted/30 hover:bg-muted/60 hover:border-primary/40 px-3.5 py-2.5 min-h-[44px] text-start transition-colors"
                    data-testid={`button-onboarding-step-${step.key}`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className={`h-8 w-8 rounded-lg flex items-center justify-center shrink-0 ${step.done ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" : "bg-primary/10 text-primary"}`}>
                        {step.done ? <CheckCircle2 className="h-4 w-4" /> : <StepIcon className="h-4 w-4" />}
                      </div>
                      <span className={`text-sm font-medium break-words sm:truncate ${step.done ? "text-muted-foreground line-through decoration-muted-foreground/50" : "text-foreground"}`}>
                        {step.label}
                      </span>
                    </div>
                    <ChevronRight className="h-4 w-4 text-muted-foreground shrink-0 rtl:rotate-180" />
                  </button>
                );
              })}
            </div>

            <div className="flex flex-col gap-2.5">
              <Button
                size="lg"
                className="w-full min-h-[44px] font-semibold whitespace-nowrap"
                onClick={() => {
                  setProfileSection(nextPendingStep);
                  setActiveTab("profile");
                }}
                data-testid="button-setup-profile"
              >
                {t("provider_dashboard.setup_profile_btn", "Complete My Profile")}
              </Button>
              <Button
                size="lg"
                variant="outline"
                className="w-full min-h-[44px] gap-2 whitespace-nowrap"
                onClick={() => setConsentDialogOpen(true)}
                disabled={submitReviewMutation.isPending}
                data-testid="button-gate-submit-review"
              >
                {submitReviewMutation.isPending
                  ? <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                  : <SendHorizonal className="h-4 w-4 shrink-0" />}
                {t("provider_dashboard.submit_review", "Submit for Review")}
              </Button>
              <Button variant="ghost" size="sm" className="w-full min-h-[40px] text-muted-foreground" onClick={() => setLocation("/providers")}>
                {t("provider_dashboard.browse_others", "Browse Other Providers")}
              </Button>
            </div>
          </div>
        </main>
        <Footer />
      </div>
    );
  }

  // ── Pending Approval: calm compliance-review gate ──────────────────────
  if (!isLoadingProvider && (providerStatus === "submitted" || providerStatus === "pending_approval" || providerStatus === "pending" || providerStatus === "under_review" || providerStatus === "documents_verified") && activeTab !== "profile") {
    return (
      <div className="min-h-dvh flex flex-col bg-background text-foreground">
        <Header />
        <main className="flex-1 flex items-center justify-center py-10 sm:py-16 px-4">
          <div className="max-w-lg w-full mx-auto text-center">
            <div className="inline-flex h-16 w-16 items-center justify-center rounded-2xl bg-primary/10 text-primary mb-5">
              <Shield className="h-8 w-8" />
            </div>
            <h1 className="text-2xl font-bold mb-2.5 text-foreground tracking-tight">
              {t("provider_dashboard.compliance_review_title", "Under Compliance Review")}
            </h1>
            <p className="text-sm sm:text-base text-muted-foreground mb-6 leading-relaxed text-balance">
              {t("provider_dashboard.compliance_review_desc", "Your credentials and professional materials are currently undergoing active medical compliance verification by our licensed review team. This process typically takes")}{" "}
              <strong className="text-foreground">1–3 {t("provider_dashboard.business_days", "business days")}</strong>.
            </p>
            <div className="rounded-2xl border border-border/80 bg-card p-5 sm:p-6 text-start mb-6 shadow-sm">
              <h2 className="font-semibold text-sm text-foreground mb-4">{t("provider_dashboard.what_happens_next", "What happens next?")}</h2>
              <ul className="space-y-3">
                {[
                  t("provider_dashboard.compliance_step_1", "Our compliance team reviews your license, credentials, and bio."),
                  t("provider_dashboard.compliance_step_2", "You'll receive an email once approved (or with feedback if changes are needed)."),
                  t("provider_dashboard.compliance_step_3", "Once approved, your profile goes live and members can start booking you."),
                ].map((step, i) => (
                  <li key={i} className="flex items-start gap-3 text-sm text-muted-foreground">
                    <span className="mt-0.5 h-5 w-5 rounded-full bg-primary/10 text-primary text-[11px] flex items-center justify-center shrink-0 font-bold tabular-nums">{i + 1}</span>
                    <span>{step}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="flex flex-col gap-2.5">
              <Button variant="outline" className="min-h-[44px] whitespace-nowrap" onClick={() => setActiveTab("profile")} data-testid="button-edit-while-pending">
                <Pencil className="h-4 w-4 me-2 shrink-0" /> {t("provider_dashboard.edit_profile", "Edit Your Profile")}
              </Button>
              <Button variant="ghost" size="sm" className="min-h-[40px] text-muted-foreground" onClick={() => setLocation("/providers")}>
                {t("provider_dashboard.browse_others", "Browse Other Providers")}
              </Button>
            </div>
          </div>
        </main>
        <Footer />
      </div>
    );
  }

  type ProviderNavItem = DashboardNavItem & { profileSection?: ProfileSubSection };
  type ProviderNavGroup = { group: string; items: ProviderNavItem[] };

  const unrepliedReviewsCount = (providerReviews ?? []).filter((r: any) => !r.providerReply).length;
  const rescheduleRequestsCount = allAppointments.filter((a) =>
    a.status === "reschedule_requested" || a.status === "reschedule_proposed"
  ).length;
  const uninvoicedCompletedCount = completedAppointments.filter((a) => !(a as any).invoiceGenerated).length;
  const activeGroupSessionsCount = (providerGroupSessions || []).filter((g: any) =>
    g.status === "scheduled" || g.status === "active"
  ).length;
  const personalMissingCount = [
    user?.firstName,
    user?.lastName,
    (providerData as any)?.phone || (user as any)?.phone,
  ].filter((v) => !v).length;
  const professionalMissingCount = PROFILE_SECTIONS[0].checks(providerData).filter((c) => !c.done).length;
  const verificationMissingCount = rejectedDocCount + PROFILE_SECTIONS[1].checks(providerData).filter((c) => !c.done).length;
  const workplaceMissingCount = PROFILE_SECTIONS[2].checks(providerData).filter((c) => !c.done).length;
  const servicesMissingCount = PROFILE_SECTIONS[3].checks(providerData).filter((c) => !c.done).length;
  const settingsMissingCount = !(user as any)?.timezone ? 1 : 0;
  const totalProfileMissingCount =
    personalMissingCount +
    professionalMissingCount +
    verificationMissingCount +
    workplaceMissingCount +
    servicesMissingCount +
    settingsMissingCount;

  const providerNavGroups: ProviderNavGroup[] = [
    { group: t("provider_dashboard.group_overview", "OVERVIEW"), items: [
      { id: "overview", label: t("provider_dashboard.nav_practice_overview", "Practice Overview"), value: "overview", icon: <LayoutDashboard className="h-4 w-4" />, badge: pendingCount + providerNotifCounts.total },
      { id: "upcoming", label: t("provider_dashboard.tab_upcoming", "Upcoming"), value: "upcoming", icon: <CalendarIcon className="h-4 w-4" />, badge: upcomingAppointments.length },
      { id: "active", label: t("provider_dashboard.tab_active", "Active Today"), value: "active", icon: <Zap className="h-4 w-4" />, badge: activeAppointments.length },
      { id: "calendar", label: t("provider_dashboard.tab_calendar", "Calendar"), value: "calendar", icon: <CalendarDays className="h-4 w-4" />, badge: todayAppointments.length },
      { id: "history", label: t("provider_dashboard.tab_history", "History"), value: "history", icon: <Clock className="h-4 w-4" />, badge: historyAppointments.length },
    ]},
    { group: t("provider_dashboard.group_clients", "MEMBERS"), items: [
      { id: "clients", label: t("provider_dashboard.tab_clients", "Members"), value: "clients", icon: <Users className="h-4 w-4" />, badge: uniquePatientCount + providerNotifCounts.chat },
      { id: "reviews", label: t("provider_dashboard.tab_reviews", "Reviews"), value: "reviews", icon: <Star className="h-4 w-4" />, badge: Math.max(unrepliedReviewsCount, providerNotifCounts.reviews) },
    ]},
    { group: t("provider_dashboard.group_schedule", "SCHEDULE"), items: [
      { id: "availability", label: t("provider_dashboard.tab_availability", "Availability"), value: "availability", icon: <CalendarDays className="h-4 w-4" />, badge: providerNotifCounts.schedule, locked: !isApproved },
      { id: "time-engine", label: t("provider_dashboard.nav_time_engine", "Time Engine"), value: "time-engine", icon: <Zap className="h-4 w-4" />, badge: rescheduleRequestsCount, locked: !isApproved },
    ]},
    { group: t("provider_dashboard.group_analytics", "ANALYTICS"), items: [
      { id: "analytics", label: t("provider_dashboard.tab_analytics", "Analytics"), value: "analytics", icon: <TrendingUp className="h-4 w-4" />, badge: pendingCount },
      { id: "insights", label: t("provider_dashboard.tab_insights", "Insights"), value: "insights", icon: <BarChart2 className="h-4 w-4" />, badge: insightsData?.growthTipKeys?.length ?? 0 },
    ]},
    { group: t("provider_dashboard.group_finance", "FINANCE"), items: [
      { id: "payouts", label: t("provider_dashboard.nav_wallet_payouts", "Wallet & Payouts"), value: "payouts", icon: <Wallet className="h-4 w-4" />, badge: pendingCashCount + providerNotifCounts.finance },
      { id: "invoices", label: t("provider_dashboard.nav_my_invoices", "My Invoices"), value: "invoices", icon: <FileText className="h-4 w-4" />, badge: uninvoicedCompletedCount },
      { id: "nav-earnings", label: t("provider_dashboard.nav_earnings_reports", "Earnings & Reports"), value: "__nav__/provider/earnings", icon: <Banknote className="h-4 w-4" />, badge: pendingCashCount },
      { id: "nav-packages", label: t("provider_dashboard.nav_memberships_packages", "Memberships & Packages"), value: "__nav__/packages", icon: <TrendingUp className="h-4 w-4" />, badge: (providerWithServices as any)?.servicePackages?.length ?? 0 },
    ]},
    { group: t("provider_dashboard.group_services", "SERVICES"), items: [
      { id: "services", label: t("provider_dashboard.tab_services", "Service Catalog"), value: "services", icon: <FileText className="h-4 w-4" />, badge: (providerData?.services?.length ?? 0) === 0 ? 1 : 0, locked: !isApproved },
      { id: "group-sessions", label: t("provider_dashboard.tab_group_sessions", "Group Sessions"), value: "group-sessions", icon: <Users className="h-4 w-4" />, badge: activeGroupSessionsCount, locked: !isApproved },
    ]},
    { group: t("provider_dashboard.group_profile", "PROFILE"), items: [
      { id: "profile-overview", label: t("provider_dashboard.nav_overview", "Overview"), value: "profile", profileSection: "overview", icon: <LayoutDashboard className="h-4 w-4" />, badge: totalProfileMissingCount, alert: rejectedDocCount > 0 },
      { id: "profile-personal", label: t("provider_dashboard.nav_personal_info", "Personal Info"), value: "profile", profileSection: "personal", icon: <UserRound className="h-4 w-4" />, badge: personalMissingCount },
      { id: "profile-professional", label: t("provider_dashboard.nav_professional", "Professional"), value: "profile", profileSection: "professional", icon: <Briefcase className="h-4 w-4" />, badge: professionalMissingCount },
      { id: "profile-workplace", label: t("provider_dashboard.nav_workplace", "Workplace"), value: "profile", profileSection: "workplace", icon: <MapPin className="h-4 w-4" />, badge: workplaceMissingCount },
      { id: "profile-services", label: t("provider_dashboard.services", "Services"), value: "profile", profileSection: "services", icon: <Stethoscope className="h-4 w-4" />, badge: servicesMissingCount },
      { id: "profile-verification", label: t("provider_dashboard.nav_documents", "Documents"), value: "profile", profileSection: "verification", icon: <FileCheck className="h-4 w-4" />, badge: verificationMissingCount, alert: rejectedDocCount > 0 },
      { id: "profile-settings", label: t("provider_dashboard.nav_settings", "Settings"), value: "profile", profileSection: "settings", icon: <Settings className="h-4 w-4" />, badge: settingsMissingCount },
    ]},
  ];

  const handleSelectNavItem = (item: ProviderNavItem) => {
    if (item.locked) { setLockedModalOpen(true); return; }
    if (item.value.startsWith("__nav__")) { setLocation(item.value.replace("__nav__", "")); return; }
    if (item.profileSection) {
      setProfileSection(item.profileSection);
      setActiveTab("profile");
    } else {
      setActiveTab(item.value);
    }
  };

  const activeNavId = activeTab === "profile" ? `profile-${profileSection}` : activeTab;
  const activeNavEntry = (() => {
    for (const grp of providerNavGroups) {
      const match = grp.items.find((it) => it.id === activeNavId);
      if (match) return { group: grp.group, item: match };
    }
    return {
      group: providerNavGroups[0]?.group,
      item: providerNavGroups[0]?.items[0],
    };
  })();

  const renderStatusCard = (variant: "dark" | "sheet") => {
    if (!providerStatus) return null;
    const isActionRequired = providerStatus === "action_required";
    const isDraft = providerStatus === "draft";
    const isPending = providerStatus === "submitted" || providerStatus === "pending_approval" || providerStatus === "under_review";
    const isLive = providerStatus === "approved" || providerStatus === "active";
    const isRejected = providerStatus === "rejected";
    const borderCls = isActionRequired ? "border-rose-500/30 bg-rose-500/10"
      : isDraft ? "border-amber-500/30 bg-amber-500/10"
      : isPending ? "border-blue-500/30 bg-blue-500/10"
      : isLive ? "border-emerald-500/30 bg-emerald-500/10"
      : variant === "dark" ? "border-white/10 bg-white/5" : "border-border bg-muted/40";
    const pillCls = isActionRequired ? "bg-rose-500/20 text-rose-500 dark:text-rose-400"
      : isDraft ? "bg-amber-500/20 text-amber-600 dark:text-amber-400"
      : isPending ? "bg-blue-500/20 text-blue-600 dark:text-blue-400"
      : isLive ? "bg-emerald-500/20 text-emerald-600 dark:text-emerald-400"
      : variant === "dark" ? "bg-white/10 text-white/50" : "bg-muted text-muted-foreground";
    const labelMap: Record<string, string> = {
      draft: t("provider_dashboard.status_draft", "Draft"),
      action_required: t("provider_dashboard.status_action_required", "Action Required"),
      submitted: t("provider_dashboard.status_submitted", "Submitted"),
      pending_approval: t("provider_dashboard.status_under_review", "Under Review"),
      under_review: t("provider_dashboard.status_under_review", "Under Review"),
      approved: t("provider_dashboard.status_approved", "Approved"),
      active: t("provider_dashboard.status_active", "Active"),
      rejected: t("provider_dashboard.status_rejected", "Rejected"),
      suspended: t("provider_dashboard.status_suspended", "Suspended"),
      deactivated: t("provider_dashboard.status_deactivated", "Deactivated"),
    };
    return (
      <div className={`rounded-xl p-3 border ${variant === "dark" ? "mb-4" : ""} ${borderCls}`} data-testid={variant === "dark" ? "sidebar-status-card" : "mobile-status-card"}>
        <div className="flex items-center justify-between mb-1.5">
          <span className={`text-[10px] font-bold uppercase tracking-widest ${variant === "dark" ? "text-white/40" : "text-muted-foreground"}`}>
            {t("provider_dashboard.account_status", "Account Status")}
          </span>
          <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${pillCls}`}>
            {reportStatusLabel(t, providerStatus, labelMap[providerStatus])}
          </span>
        </div>
        {isActionRequired && rejectedDocCount > 0 && (
          <p className="text-[11px] text-rose-500 dark:text-rose-400 flex items-center gap-1 mb-2">
            <AlertTriangle className="h-3 w-3 shrink-0" />
            {t("provider_dashboard.documents_need_attention", "{{count}} document{{suffix}} need{{verb}} attention", {
              count: rejectedDocCount,
              suffix: rejectedDocCount !== 1 ? "s" : "",
              verb: rejectedDocCount === 1 ? "s" : "",
            })}
          </p>
        )}
        {isActionRequired && rejectedDocCount === 0 && (
          <p className="text-[11px] text-rose-500/90 dark:text-rose-400/80 mb-2">{t("provider_dashboard.update_then_resubmit", "Update your profile then resubmit.")}</p>
        )}
        {isDraft && (
          <p className="text-[11px] text-amber-600 dark:text-amber-400/80 mb-2">{t("provider_dashboard.complete_submit_review", "Complete your profile & submit for review.")}</p>
        )}
        {isPending && (
          <p className="text-[11px] text-blue-600 dark:text-blue-400/80">{t("provider_dashboard.compliance_review_days", "Compliance review · 1–3 business days")}</p>
        )}
        {isLive && (
          <p className="text-[11px] text-emerald-600 dark:text-emerald-400">{t("provider_dashboard.profile_live_accepting", "✓ Profile is live — accepting bookings")}</p>
        )}
        {isRejected && (
          <p className="text-[11px] text-rose-500 dark:text-rose-400/80 mb-2">{t("provider_dashboard.review_rejected_feedback", "Review rejected. See feedback above.")}</p>
        )}
        {(isDraft || isActionRequired) && (
          <button
            type="button"
            className={`w-full mt-1 text-[11px] font-semibold py-2 px-2 rounded-lg transition-colors text-center disabled:opacity-50 ${
              variant === "dark" ? "bg-white/10 hover:bg-white/20 text-white/80" : "min-h-[40px] bg-primary/10 hover:bg-primary/20 text-primary"
            }`}
            onClick={() => {
              if (rejectedDocCount > 0) {
                setFocusDocType(flaggedProviderDocs[0]?.documentType ?? null);
                setProfileSection("verification");
                setActiveTab("profile");
                return;
              }
              setConsentDialogOpen(true);
            }}
            disabled={submitReviewMutation.isPending}
            data-testid={variant === "dark" ? "button-sidebar-submit-review" : "button-mobile-submit-review"}
          >
            {submitReviewMutation.isPending
              ? t("provider_dashboard.submitting", "Submitting…")
              : rejectedDocCount > 0
                ? `${t("provider_dashboard.reupload_flagged_btn", "Re-upload Flagged Docs")} →`
                : isActionRequired
                  ? `${t("provider_dashboard.resubmit_review", "Resubmit for Review")} →`
                  : `${t("provider_dashboard.submit_review", "Submit for Review")} →`}
          </button>
        )}
      </div>
    );
  };

  const isRtl = i18n.language?.startsWith("fa") || (typeof document !== "undefined" && document.dir === "rtl");

  // ── Main render ────────────────────────────────────────────────────────────
  return (
    <div dir={isRtl ? "rtl" : "ltr"} className="min-h-dvh flex flex-col dark:bg-[#0d0f1a]">
      <Header />
      <PageBreadcrumbs items={[{ label: t("provider_dashboard.provider_dashboard", "Provider Dashboard") }]} />
      <div className="flex flex-1 min-w-0">
        {/* ── Left sidebar navigation ────────────────────────────────────────── */}
        <aside className={`hidden md:flex md:sticky md:top-16 md:h-[calc(100dvh-4rem)] shrink-0 flex-col bg-[#121420] border-e border-[#1f2235] overflow-y-auto overscroll-contain transition-[width,padding] duration-200 ${sidebarCollapsed ? "w-[76px] p-3" : "w-[260px] p-4"}`}>
          <div className={`flex items-center mb-3 ${sidebarCollapsed ? "justify-center" : "justify-end"}`}>
            <button
              type="button"
              onClick={toggleSidebar}
              className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-white/50 hover:bg-white/10 hover:text-white transition-colors"
              aria-label={sidebarCollapsed ? t("provider_dashboard.expand_sidebar", "Expand navigation") : t("provider_dashboard.collapse_sidebar", "Collapse navigation")}
              title={sidebarCollapsed ? t("provider_dashboard.expand_sidebar", "Expand navigation") : t("provider_dashboard.collapse_sidebar", "Collapse navigation")}
              data-testid="button-toggle-provider-sidebar"
            >
              {sidebarCollapsed ? <PanelLeftOpen className="h-4 w-4 rtl:rotate-180" /> : <PanelLeftClose className="h-4 w-4 rtl:rotate-180" />}
            </button>
          </div>

          {!sidebarCollapsed && renderStatusCard("dark")}

          {providerNavGroups.map(({ group, items }) => (
            <div key={group} className="mb-4">
              <p className={`text-[10px] font-semibold text-white/40 uppercase tracking-widest px-2 mb-1 mt-2 ${sidebarCollapsed ? "sr-only" : ""}`}>{group}</p>
              {items.map((item) => {
                const { label, value, icon, badge = 0, alert: itemAlert, locked, profileSection: itemSection } = item;
                const isActive = itemSection
                  ? activeTab === "profile" && profileSection === itemSection
                  : activeTab === value;
                return (
                  <button key={item.id}
                    type="button"
                    onClick={() => handleSelectNavItem(item)}
                    data-testid={`sidebar-nav-${itemSection ?? value}`}
                    title={sidebarCollapsed ? label : undefined}
                    className={`relative w-full flex items-center rounded-lg text-sm transition-colors text-start ${sidebarCollapsed ? "justify-center px-2 py-2" : "gap-2.5 px-3 py-2"} ${
                      locked
                        ? "text-white/30 cursor-default"
                        : isActive ? "bg-white/15 text-white font-medium" : "text-white/60 hover:bg-white/10 hover:text-white/90"
                    }`}>
                    <span className={`shrink-0 ${locked ? "text-white/20" : itemAlert ? "text-rose-400" : "text-white/50"}`}>{icon}</span>
                    {!sidebarCollapsed && <span className="flex-1 truncate">{label}</span>}
                    {locked
                      ? <Lock className={`h-3 w-3 text-white/25 shrink-0 ${sidebarCollapsed ? "absolute -top-1 -end-1" : ""}`} />
                      : badge > 0
                        ? <span className={`shrink-0 inline-flex items-center justify-center rounded-full h-4 min-w-[1rem] px-1 text-[10px] font-bold leading-none tabular-nums bg-red-500 text-white ${sidebarCollapsed ? "absolute -top-1 -end-1" : ""}`}>{badge > 99 ? "99+" : badge}</span>
                        : itemAlert ? <span className="shrink-0 h-2 w-2 rounded-full bg-red-500 animate-pulse" /> : null}
                  </button>
                );
              })}
            </div>
          ))}
        </aside>
        {/* ── Right content canvas ─────────────────────────────────────────── */}
        <main className="flex-1 min-w-0 w-full py-4 sm:py-8 pb-24 md:pb-8">
        <div className="container mx-auto px-3 sm:px-4 max-w-full">

          <DashboardMobileNav
            title={t("provider_dashboard.provider_dashboard", "Provider Dashboard")}
            activeLabel={activeNavEntry.item?.label ?? t("provider_dashboard.nav_practice_overview", "Practice Overview")}
            activeGroup={activeNavEntry.group}
            activeIcon={activeNavEntry.item?.icon}
            groups={providerNavGroups as DashboardNavGroup[]}
            activeId={activeNavId}
            onSelect={(item) => handleSelectNavItem(item as ProviderNavItem)}
            sheetHeaderSlot={renderStatusCard("sheet")}
            quickShortcuts={[
              {
                label: t("provider_dashboard.nav_earnings_reports", "Earnings & Reports"),
                icon: <Banknote className="h-4 w-4" />,
                onClick: () => setLocation("/provider/earnings"),
                testId: "provider-mobile-shortcut-earnings",
              },
              {
                label: t("provider_dashboard.nav_memberships_packages", "Memberships & Packages"),
                icon: <TrendingUp className="h-4 w-4" />,
                onClick: () => setLocation("/packages"),
                testId: "provider-mobile-shortcut-packages",
              },
            ]}
            dockItems={[
              {
                id: "overview",
                label: t("provider_dashboard.dock_overview", "Overview"),
                icon: <LayoutDashboard className="h-4 w-4" />,
                badge: pendingCount + providerNotifCounts.total,
                active: activeTab === "overview",
                onClick: () => setActiveTab("overview"),
              },
              {
                id: "active",
                label: t("provider_dashboard.tab_active_short", "Today"),
                icon: <Zap className="h-4 w-4" />,
                badge: activeAppointments.length,
                active: activeTab === "active",
                onClick: () => setActiveTab("active"),
              },
              {
                id: "calendar",
                label: t("provider_dashboard.tab_calendar", "Calendar"),
                icon: <CalendarDays className="h-4 w-4" />,
                badge: todayAppointments.length,
                active: activeTab === "calendar",
                onClick: () => setActiveTab("calendar"),
              },
              {
                id: "profile",
                label: t("provider_dashboard.my_profile_short", "Profile"),
                icon: <UserRound className="h-4 w-4" />,
                badge: totalProfileMissingCount,
                alert: rejectedDocCount > 0,
                active: activeTab === "profile",
                onClick: () => setActiveTab("profile"),
              },
            ]}
            testIdPrefix="provider-mobile-nav"
          />

          {/* ── Dashboard Hero header ───────────────────────────── */}
          <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-primary via-primary/90 to-indigo-600 text-white p-4 sm:p-6 mb-5 sm:mb-6 shadow-lg">
            <div className="absolute -right-16 -top-16 h-48 w-48 rounded-full bg-white/10 blur-3xl pointer-events-none" />
            <div className="absolute -bottom-12 -left-8 h-36 w-36 rounded-full bg-white/10 blur-3xl pointer-events-none" />
            <div className="relative flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex items-center gap-3 sm:gap-4 min-w-0">
                <div className="h-12 w-12 sm:h-14 sm:w-14 rounded-2xl bg-white/20 backdrop-blur-sm flex items-center justify-center flex-shrink-0">
                  <Shield className="h-6 w-6 sm:h-7 sm:w-7 text-white" />
                </div>
                <div className="min-w-0">
                  <p className="text-white/80 text-xs sm:text-sm font-medium uppercase tracking-wider break-words sm:truncate">
                    {(providerData as any)?.accountType === "clinic" ? t("provider_dashboard.clinic_dashboard", "Clinic Dashboard") : t("provider_dashboard.provider_dashboard", "Provider Dashboard")}
                  </p>
                   <h1 className="text-xl sm:text-2xl md:text-3xl font-bold text-white break-words sm:truncate" data-testid="text-dashboard-welcome">
                     {(providerData as any)?.accountType === "clinic" && (providerData as any)?.clinicName
                       ? (providerData as any).clinicName
                       : (user?.firstName
                         ? t("provider_dashboard.welcome_back_name", "Welcome back, {{name}}", { name: user.firstName })
                         : t("dashboard.provider_title"))}
                   </h1>
                  <p className="text-white/75 text-xs sm:text-sm mt-0.5 sm:line-clamp-2">
                    {(providerData as any)?.accountType === "clinic"
                       ? t("provider_dashboard.manage_clinic_desc", "Manage your practitioners and the services assigned to your clinic.")
                      : t("dashboard.provider_desc")}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" size="sm" className="min-h-[42px] sm:min-h-[40px] gap-2 bg-white/20 hover:bg-white/30 text-white border-white/30 border" onClick={() => { setProfileSection("overview"); setActiveTab("profile"); }} data-testid="button-dashboard-edit-profile">
                  <UserRound className="h-4 w-4" />{t("provider_dashboard.my_profile", "My Profile")}
                </Button>
                <Button variant="secondary" size="sm" className="min-h-[42px] sm:min-h-[40px] gap-2 bg-white/20 hover:bg-white/30 text-white border-white/30 border" onClick={() => { setProfileSection("settings"); setActiveTab("profile"); }} data-testid="button-dashboard-preferences">
                  <Settings className="h-4 w-4" />{t("provider_dashboard.settings_button", "Settings")}
                </Button>
                {(providerStatus === "draft" || providerStatus === "action_required") && !BLOCKED_SUBMIT_STATUSES.includes(providerStatus ?? "") && (
                  <Button
                    size="sm"
                    className="min-h-[42px] sm:min-h-[40px] gap-2 bg-white text-primary hover:bg-white/90 font-semibold border-0 shadow-sm"
                    onClick={() => {
                      if (flaggedProviderDocs.length > 0) {
                        setFocusDocType(flaggedProviderDocs[0]?.documentType ?? null);
                        setProfileSection("verification");
                        setActiveTab("profile");
                        return;
                      }
                      setConsentDialogOpen(true);
                    }}
                    disabled={submitReviewMutation.isPending}
                    data-testid="button-hero-submit-review"
                  >
                    {submitReviewMutation.isPending
                      ? <Loader2 className="h-4 w-4 animate-spin" />
                      : <SendHorizonal className="h-4 w-4" />}
                    {flaggedProviderDocs.length > 0
                      ? t("provider_dashboard.reupload_flagged_btn", "Re-upload Flagged Docs")
                      : providerStatus === "action_required"
                        ? t("provider_dashboard.resubmit_review", "Resubmit for Review")
                        : t("provider_dashboard.submit_review", "Submit for Review")}
                  </Button>
                )}
              </div>
            </div>
          </div>

          {/* ── Post-Approval Congratulations Banner ─────────────── */}
          {isApproved && (() => {
            const approvedAt = (providerData as any)?.approvedAt || (providerData as any)?.updatedAt;
            const isRecent = approvedAt && (Date.now() - new Date(approvedAt).getTime()) < 7 * 24 * 60 * 60 * 1000;
            if (!isRecent) return null;
            const hasServices = ((providerData as any)?.servicesCount ?? 0) > 0;
            const hasAvailability = ((providerData as any)?.hasAvailability ?? false);
            const hasPhoto = !!(providerData as any)?.profileImageUrl || !!(providerData as any)?.profileImage;
            const nextSteps = [
              { done: hasServices, label: t("provider_dashboard.add_services_pricing", "Add your services & pricing"), action: () => setActiveTab("services") },
              { done: hasAvailability, label: t("provider_dashboard.set_availability", "Set your availability"), action: () => setActiveTab("availability") },
              { done: hasPhoto, label: t("provider_dashboard.add_profile_photo", "Add a profile photo"), action: () => setActiveTab("gallery") },
            ].filter(s => !s.done);
            return (
              <div className="mb-6 rounded-2xl border border-emerald-200 dark:border-emerald-800 bg-gradient-to-r from-emerald-50 to-teal-50 dark:from-emerald-950/30 dark:to-teal-950/20 p-4 sm:p-5" data-testid="banner-approved">
                <div className="flex flex-col sm:flex-row items-start gap-3 sm:gap-4">
                  <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-xl bg-emerald-100 dark:bg-emerald-900/40 flex items-center justify-center flex-shrink-0">
                    <Shield className="w-6 h-6 text-emerald-600 dark:text-emerald-400" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="font-bold text-emerald-800 dark:text-emerald-300 text-base">{t("provider_dashboard.approved_congratulations", "🎉 Congratulations — you're approved!")}</p>
                    <p className="text-emerald-700 dark:text-emerald-400 text-sm mt-1">{t("provider_dashboard.approved_live_desc", "Your profile is now live and members can discover and book you.")}</p>
                    {nextSteps.length > 0 && (
                      <div className="mt-3">
                        <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 mb-2">{t("provider_dashboard.approved_next_steps", "Complete these steps to start getting bookings:")}</p>
                        <div className="flex flex-wrap gap-2">
                          {nextSteps.map(s => (
                            <button key={s.label} onClick={s.action} className="min-h-[38px] sm:min-h-0 text-xs px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-medium transition-colors text-start">
                              {s.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                    {nextSteps.length === 0 && (
                      <p className="text-emerald-600 dark:text-emerald-500 text-xs mt-2 font-medium">{t("provider_dashboard.approved_ready", "✓ Profile is fully set up — you're ready for members!")}</p>
                    )}
                  </div>
                </div>
              </div>
            );
          })()}

          {/* ── Submit for Review Banner (draft / action_required) ── */}
          {(providerStatus === "draft" || providerStatus === "action_required") && (
            <div className={`mb-6 rounded-2xl border p-4 sm:p-5 flex flex-col sm:flex-row sm:items-start gap-3 sm:gap-4 ${
              providerStatus === "action_required"
                ? "border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30"
                : "border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30"
            }`} data-testid="banner-submit-review">
              <div className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 ${
                providerStatus === "action_required"
                  ? "bg-rose-100 dark:bg-rose-900/40"
                  : "bg-amber-100 dark:bg-amber-900/40"
              }`}>
                <ClipboardCheck className={`w-5 h-5 ${
                  providerStatus === "action_required"
                    ? "text-rose-600 dark:text-rose-400"
                    : "text-amber-600 dark:text-amber-400"
                }`} />
              </div>
              <div className="flex-1">
                <p className={`font-semibold text-sm ${
                  providerStatus === "action_required"
                    ? "text-rose-800 dark:text-rose-300"
                    : "text-amber-800 dark:text-amber-300"
                }`}>
                  {providerStatus === "action_required"
                    ? t("provider_dashboard.action_required_update", "Action required — please update your profile and resubmit")
                    : t("provider_dashboard.ready_submit_review", "Ready to go live? Submit your profile for compliance review")}
                </p>
                <p className={`text-xs mt-1 leading-relaxed ${
                  providerStatus === "action_required"
                    ? "text-rose-700 dark:text-rose-400"
                    : "text-amber-700 dark:text-amber-400"
                }`}>
                   {providerStatus === "action_required"
                     ? t("provider_dashboard.action_required_desc", "Our team has requested changes to your profile. Update the flagged items below, then resubmit to continue the verification process.")
                     : t("provider_dashboard.ready_submit_desc", "Complete your profile details and upload your documents in My Profile, then click Submit for Review. Verification typically takes 1–3 business days.")}
                </p>
                {providerStatus === "action_required" && (providerData as any)?.rejectionReason && (
                  <p className="text-xs mt-2 text-rose-800 dark:text-rose-300 font-medium">
                    {t("provider_dashboard.admin_feedback", "Admin feedback:")} <span className="italic font-normal">"{(providerData as any).rejectionReason}"</span>
                  </p>
                )}
                {flaggedProviderDocs.length > 0 && (
                  <ul className="mt-2.5 space-y-2 rounded-xl border border-rose-200 dark:border-rose-800 bg-background/70 p-3">
                    {flaggedProviderDocs.map((doc: any) => (
                      <li key={doc.documentType} className="text-xs text-rose-800 dark:text-rose-300 flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-semibold">• {getProviderDocLabel(doc.documentType, t)}</span>
                            <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-orange-100 text-orange-700 dark:bg-orange-900/40 dark:text-orange-300">
                              {getProviderDocActionStatusLabel(doc.verificationStatus, t, doc.expiryDate)}
                            </span>
                          </div>
                          {doc.adminNote && (
                            <p className="pl-3 mt-0.5 text-rose-700 dark:text-rose-400 italic">"{doc.adminNote}"</p>
                          )}
                        </div>
                        <Button
                          size="sm"
                          variant="outline"
                          className="min-h-[36px] sm:h-6 px-3 sm:px-2 text-[11px] shrink-0 self-start sm:self-center border-rose-300 text-rose-700 hover:bg-rose-100 dark:border-rose-700 dark:text-rose-300"
                          onClick={() => {
                            setFocusDocType(doc.documentType);
                            setProfileSection("verification");
                            setActiveTab("profile");
                          }}
                        >
                          {t("provider_dashboard.reupload", "Re-upload")} →
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2 mt-3">
                  <Button
                    size="sm"
                    className={`w-full sm:w-auto min-h-[40px] sm:min-h-0 ${providerStatus === "action_required"
                      ? "bg-rose-600 hover:bg-rose-700 text-white gap-1.5"
                      : "bg-amber-600 hover:bg-amber-700 text-white gap-1.5"}`}
                    onClick={() => setConsentDialogOpen(true)}
                    disabled={submitReviewMutation.isPending || flaggedProviderDocs.length > 0}
                    data-testid="button-banner-submit-review"
                  >
                    {submitReviewMutation.isPending
                      ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      : <SendHorizonal className="h-3.5 w-3.5" />}
                    {providerStatus === "action_required" ? t("provider_dashboard.resubmit_review", "Resubmit for Review") : t("provider_dashboard.submit_review", "Submit for Review")}
                  </Button>
                  <Button size="sm" variant="outline" className="w-full sm:w-auto min-h-[40px] sm:min-h-0 gap-1.5" onClick={() => { setProfileSection("verification"); setActiveTab("profile"); }} data-testid="button-banner-go-to-docs">
                    <FileCheck className="h-3.5 w-3.5" /> {t("provider_dashboard.check_documents", "Check Documents")}
                  </Button>
                </div>
              </div>
            </div>
          )}

          {/* ── Rejected Banner ─────────────────────────────────── */}
          {providerStatus === "rejected" && (
            <div className="mb-6 rounded-2xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-start gap-3 sm:gap-4" data-testid="banner-rejected">
              <div className="w-10 h-10 rounded-xl bg-rose-100 dark:bg-rose-900/40 flex items-center justify-center flex-shrink-0">
                <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-semibold text-rose-800 dark:text-rose-300 text-sm">{t("provider_dashboard.profile_review_changes", "Profile review — changes required")}</p>
                {(providerData as any)?.rejectionReason && (
                  <p className="text-rose-700 dark:text-rose-400 text-xs mt-1 leading-relaxed italic">
                    "{(providerData as any).rejectionReason}"
                  </p>
                )}
                {flaggedProviderDocs.length > 0 && (
                  <ul className="mt-2 space-y-2">
                    {flaggedProviderDocs.map((doc: any) => (
                      <li key={doc.documentType} className="text-xs text-rose-700 dark:text-rose-300 flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <span className="font-semibold">• {getProviderDocLabel(doc.documentType, t)}</span>
                          <span className="ml-1.5 text-[10px] font-medium px-1.5 py-0.5 rounded bg-orange-100 text-orange-700 dark:bg-orange-900/40 dark:text-orange-300">
                            {getProviderDocActionStatusLabel(doc.verificationStatus, t, doc.expiryDate)}
                          </span>
                          {doc.adminNote && <span className="block pl-3 italic">"{doc.adminNote}"</span>}
                        </div>
                        <Button
                          size="sm"
                          variant="outline"
                          className="min-h-[36px] sm:h-6 px-3 sm:px-2 text-[11px] shrink-0 self-start sm:self-center border-rose-300 text-rose-700 hover:bg-rose-100 dark:border-rose-700 dark:text-rose-300"
                          onClick={() => {
                            setFocusDocType(doc.documentType);
                            setProfileSection("verification");
                            setActiveTab("profile");
                          }}
                        >
                          {t("provider_dashboard.reupload", "Re-upload")} <span className="inline-block ms-1 rtl:rotate-180">→</span>
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
                <p className="text-rose-600 dark:text-rose-500 text-xs mt-2">{t("provider_dashboard.profile_review_desc", "Please update your profile based on the feedback above, then resubmit for review.")}</p>
              </div>
              <Button size="sm" variant="outline" className="w-full sm:w-auto min-h-[40px] sm:min-h-0 border-rose-300 dark:border-rose-700 text-rose-700 dark:text-rose-400 shrink-0 self-start" onClick={() => { setFocusDocType(flaggedProviderDocs[0]?.documentType ?? null); setProfileSection("verification"); setActiveTab("profile"); }}>
                {t("provider_dashboard.update_resubmit", "Update & Resubmit")}
              </Button>
            </div>
          )}

          {/* ── Overview section (visible only on overview tab) ─── */}
          {activeTab === "overview" && (
          <>

          {isErrorAppointments && (
            <div className="mb-6 rounded-2xl border border-destructive/30 bg-destructive/5 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3" data-testid="error-provider-appointments">
              <div className="flex items-center gap-3">
                <AlertTriangle className="h-5 w-5 text-destructive shrink-0" />
                <div>
                  <p className="text-sm font-semibold text-destructive">{t("provider_dashboard.appointments_load_error", "Could not load appointment statistics")}</p>
                  <p className="text-xs text-muted-foreground">{t("provider_dashboard.appointments_load_error_desc", "Retry to refresh today's schedule and revenue figures.")}</p>
                </div>
              </div>
              <Button size="sm" variant="outline" className="min-h-[40px] shrink-0" onClick={() => refetchAppointments()}>
                <RotateCcw className="h-3.5 w-3.5 me-1.5" />
                {t("common.retry", "Retry")}
              </Button>
            </div>
          )}

          {/* ── Profile completeness widget ──────────────────────── */}
          <ProfileCompletenessCard
            provider={providerData}
            flaggedDocs={flaggedProviderDocs}
            onProfileClick={(section, docType) => {
              if (docType) setFocusDocType(docType);
              if (section) setProfileSection(section);
              setActiveTab("profile");
            }}
          />

          {/* ── Stats row (today / pending / upcoming / clients) ─── */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 sm:gap-4 mb-6">
            <Card
              className="stat-card stat-indigo cursor-pointer hover:opacity-90 transition-opacity"
              data-testid="card-stat-today"
              onClick={() => setActiveTab("active")}
            >
              <CardContent className="p-3.5 sm:p-5">
                <div className="flex items-center justify-between gap-1.5">
                  <p className="text-xs sm:text-sm text-muted-foreground">{t("provider_dashboard.stat_today", "Today")}</p>
                  <div className="stat-icon h-8 w-8 sm:h-9 sm:w-9 shrink-0"><CalendarIcon className="h-4 w-4" /></div>
                </div>
                <p className="text-2xl sm:text-3xl font-bold mt-1" data-testid="text-today-count">{todayAppointments.length}</p>
                <p className="text-[11px] sm:text-xs text-muted-foreground mt-1">{t("provider_dashboard.stat_today_desc", "appointments scheduled")}</p>
              </CardContent>
            </Card>
            <Card
              className="stat-card stat-orange cursor-pointer hover:opacity-90 transition-opacity"
              data-testid="card-stat-pending"
              onClick={() => setActiveTab("upcoming")}
            >
              <CardContent className="p-3.5 sm:p-5">
                <div className="flex items-center justify-between gap-1.5">
                  <p className="text-xs sm:text-sm text-muted-foreground">{t("provider_dashboard.stat_pending", "Needs Approval")}</p>
                  <div className="stat-icon h-8 w-8 sm:h-9 sm:w-9 shrink-0"><Clock className="h-4 w-4" /></div>
                </div>
                <p className="text-2xl sm:text-3xl font-bold mt-1 text-orange-600 dark:text-orange-400" data-testid="text-pending-count">{pendingCount}</p>
                <p className="text-[11px] sm:text-xs text-muted-foreground mt-1">{t("provider_dashboard.stat_pending_desc", "requests awaiting approval")}</p>
              </CardContent>
            </Card>
            <Card
              className="stat-card stat-sky cursor-pointer hover:opacity-90 transition-opacity"
              data-testid="card-stat-upcoming"
              onClick={() => setActiveTab("upcoming")}
            >
              <CardContent className="p-3.5 sm:p-5">
                <div className="flex items-center justify-between gap-1.5">
                  <p className="text-xs sm:text-sm text-muted-foreground">{t("provider_dashboard.stat_upcoming", "Upcoming")}</p>
                  <div className="stat-icon h-8 w-8 sm:h-9 sm:w-9 shrink-0"><TrendingUp className="h-4 w-4" /></div>
                </div>
                <p className="text-2xl sm:text-3xl font-bold mt-1" data-testid="text-upcoming-count">{upcomingAppointments.length}</p>
                <p className="text-[11px] sm:text-xs text-muted-foreground mt-1">{t("provider_dashboard.stat_upcoming_desc", "in your queue")}</p>
              </CardContent>
            </Card>
            <Card
              className="stat-card stat-violet cursor-pointer hover:opacity-90 transition-opacity"
              data-testid="card-stat-patients"
              onClick={() => setActiveTab("clients")}
            >
              <CardContent className="p-3.5 sm:p-5">
                <div className="flex items-center justify-between gap-1.5">
                   <p className="text-xs sm:text-sm text-muted-foreground">{t("provider_dashboard.stat_patients", "Members")}</p>
                  <div className="stat-icon h-8 w-8 sm:h-9 sm:w-9 shrink-0"><Users className="h-4 w-4" /></div>
                </div>
                <p className="text-2xl sm:text-3xl font-bold mt-1" data-testid="text-patients-count">{uniquePatientCount}</p>
                 <p className="text-[11px] sm:text-xs text-muted-foreground mt-1">{t("provider_dashboard.stat_patients_desc", "unique members — click to view")}</p>
              </CardContent>
            </Card>
          </div>

          {/* ── Pending tasks banner ─────────────────────────────── */}
          {pendingCount > 0 && (
            <div className="flex flex-col sm:flex-row sm:items-center gap-3 rounded-xl border border-orange-300/50 bg-orange-50 dark:bg-orange-900/10 px-4 sm:px-5 py-3.5 mb-2" data-testid="banner-pending-tasks">
              <div className="flex items-start sm:items-center gap-3 flex-1 min-w-0">
                <div className="h-8 w-8 rounded-full bg-orange-100 dark:bg-orange-900/30 flex items-center justify-center shrink-0">
                  <Bell className="h-4 w-4 text-orange-600 dark:text-orange-400" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-semibold text-sm text-orange-800 dark:text-orange-200">
                    {t("provider_dashboard.pending_appointments_banner", "You have {{count}} pending appointments waiting for review", {
                      count: pendingCount,
                      plural: pendingCount !== 1 ? "s" : "",
                    })}
                  </p>
                  <p className="text-xs text-orange-700/70 dark:text-orange-300/70">{t("provider_dashboard.pending_tasks_desc", "Approve or reject member requests to keep your queue up to date.")}</p>
                </div>
              </div>
              <Button size="sm" variant="outline" className="border-orange-400/60 text-orange-700 dark:text-orange-300 hover:bg-orange-100 shrink-0 self-start sm:self-center min-h-[40px]" data-testid="button-review-pending" onClick={() => setActiveTab("upcoming")}>
                  {t("provider_dashboard.review_pending", "Review")} <span className="inline-block ms-1 rtl:rotate-180">→</span>
                </Button>
            </div>
          )}

          {/* ── Appointment intelligence: next session context ─── */}
          {isApproved && (() => {
            const nextAppt = [...todayAppointments, ...upcomingAppointments]
              .filter(a => ["pending","confirmed","approved","in_progress"].includes(a.status))
              .sort((a, b) => {
                // in_progress appointments float to the top regardless of time
                if (a.status === "in_progress" && b.status !== "in_progress") return -1;
                if (b.status === "in_progress" && a.status !== "in_progress") return 1;
                const ta = `${a.date}T${a.startTime}`;
                const tb = `${b.date}T${b.startTime}`;
                return ta < tb ? -1 : 1;
              })[0];
            if (!nextAppt) return null;
             const patientName = `${nextAppt.patient?.firstName ?? ""} ${nextAppt.patient?.lastName ?? ""}`.trim() || "Member";
            return (
              <div className="flex flex-col sm:flex-row sm:items-center gap-3 rounded-xl border border-primary/20 bg-primary/5 dark:bg-primary/10 px-4 sm:px-5 py-3.5 mb-2" data-testid="banner-next-appointment">
                <div className="flex items-start sm:items-center gap-3 flex-1 min-w-0">
                  <div className="h-9 w-9 rounded-full bg-primary/10 dark:bg-primary/20 flex items-center justify-center shrink-0">
                    <CalendarIcon className="h-4 w-4 text-primary" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold text-sm break-words sm:truncate">
                      {t("provider_sweep.next", "Next")}: {(nextAppt as any).servicePackage?.name ?? (nextAppt as any).pricingBreakdown?.servicePackageName ?? nextAppt.service?.name ?? t("provider_sweep.appointment", "Appointment")} {t("provider_sweep.with", "with")} {patientName}
                    </p>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground mt-0.5">
                       <span>{formatDate(nextAppt.date) || nextAppt.date} {t("provider_dashboard.at", "at")} {nextAppt.startTime}</span>
                      <AppointmentTimeContext
                        date={nextAppt.date}
                        startTime={nextAppt.startTime}
                        startAtUtc={(nextAppt as any).startAt}
                        status={nextAppt.status}
                        className="font-medium text-primary"
                      />
                    </div>
                  </div>
                </div>
                <Button size="sm" variant="outline" className="shrink-0 self-start sm:self-center min-h-[40px] border-primary/30 text-primary hover:bg-primary/10" onClick={() => {
                  setHighlightApptId(nextAppt.id);
                  setActiveTab(nextAppt.date === todayStr ? "active" : "upcoming");
                  setTimeout(() => {
                    const el = document.querySelector(`[data-testid="row-appointment-${nextAppt.id}"]`);
                    el?.scrollIntoView({ behavior: "smooth", block: "center" });
                  }, 350);
                }} data-testid="button-jump-next-appt">
                  {t("provider_dashboard.jump_to", "Jump to")} →
                </Button>
              </div>
            );
          })()}

          {/* ── Quick links ──────────────────────────────────────── */}
          <div className="flex overflow-x-auto no-scrollbar sm:flex-wrap gap-2 pb-1 mb-3" data-testid="provider-quick-links">
            <Button size="sm" variant="outline" className="shrink-0 min-h-[40px]" data-testid="link-quick-schedule" onClick={() => setActiveTab("availability")}>
              <CalendarIcon className="h-3.5 w-3.5 me-1.5" />{t("provider_dashboard.quick_schedule", "My Schedule")}
            </Button>
            <Button size="sm" variant="outline" className="shrink-0 min-h-[40px]" data-testid="link-quick-patients" onClick={() => setActiveTab("clients")}>
               <Users className="h-3.5 w-3.5 me-1.5" />{t("provider_dashboard.quick_patients", "Members")}
            </Button>
            <Button size="sm" variant="outline" className="shrink-0 min-h-[40px]" asChild data-testid="link-quick-earnings">
              <Link href="/provider/earnings"><Banknote className="h-3.5 w-3.5 me-1.5" />{t("provider_dashboard.quick_earnings", "Earnings")}</Link>
            </Button>
          </div>

          {/* ── Revenue Hero with sparkline ─────────────────────── */}
          <div className="relative overflow-hidden rounded-2xl mb-6 p-4 sm:p-6 text-white shadow-xl bg-gradient-to-br from-emerald-500 via-teal-600 to-cyan-700" data-testid="card-revenue-hero">
            <div className="absolute -right-12 -top-12 h-48 w-48 rounded-full bg-white/10 blur-3xl" />
            <div className="absolute -bottom-16 -left-10 h-44 w-44 rounded-full bg-white/10 blur-3xl" />
            <div className="relative grid grid-cols-1 md:grid-cols-3 gap-6 items-center">
              <div className="md:col-span-1">
                <div className="flex items-center gap-2 text-white/80">
                  <Banknote className="h-4 w-4" />
                  <p className="text-xs font-medium uppercase tracking-wider">{t("provider_dashboard.stat_total", "Total Revenue")}</p>
                </div>
                <p className="text-3xl sm:text-4xl md:text-5xl font-bold mt-2 tracking-tight" data-testid="text-total-earnings">{fmtEarnings(totalEarnings)}</p>
                <div className="mt-3 flex items-center gap-2">
                  <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium ${monthlyGrowthPct >= 0 ? "bg-white/25" : "bg-black/25"} text-white`}>
                    {monthlyGrowthPct >= 0 ? "▲" : "▼"} {Math.abs(monthlyGrowthPct).toFixed(1)}%
                  </span>
                  <span className="text-xs text-white/80">{t("provider_dashboard.vs_prev_30", "vs previous 30 days")}</span>
                </div>
                <Link href="/provider/earnings" className="inline-flex items-center gap-1 mt-3 text-xs font-medium text-white/90 hover:text-white underline-offset-2 hover:underline" data-testid="link-view-payouts">
                  {t("provider_dashboard.view_payouts", "View earnings & payouts")} →
                </Link>
                <br />
                <Link href="/packages" className="inline-flex items-center gap-1 mt-2 text-xs font-medium text-white/80 hover:text-white underline-offset-2 hover:underline" data-testid="link-provider-packages">
                   🎁 {t("provider_dashboard.membership_packages", "Membership Packages")} →
                </Link>
              </div>
              <div className="md:col-span-2 min-w-0">
                <ResponsiveContainer width="100%" height={110} minWidth={0}>
                  <AreaChart data={sparkData}>
                    <defs>
                      <linearGradient id="providerSparkGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#ffffff" stopOpacity={0.5} />
                        <stop offset="100%" stopColor="#ffffff" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <Tooltip formatter={(v: any) => fmtEarnings(Number(v))} contentStyle={{ background: "rgba(0,0,0,0.7)", border: "none", borderRadius: 8, color: "white" }} />
                    <Area type="monotone" dataKey="v" stroke="#fff" strokeWidth={2} fill="url(#providerSparkGrad)" />
                  </AreaChart>
                </ResponsiveContainer>
                <p className="text-[11px] text-white/70 text-center mt-1">{t("provider_dashboard.last_14_days", "Revenue · last 14 days")}</p>
              </div>
            </div>
          </div>

          {/* ── Revenue breakdown row ─────────────────────────── */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 sm:gap-4 mb-6 sm:mb-8">
            {[
              { label: t("provider_dashboard.stat_today_revenue", "Today"), value: todayEarnings, desc: t("provider_dashboard.stat_today_revenue_desc", "earnings today"), colors: "from-amber-500 to-orange-600", testId: "card-stat-today-revenue", textId: "text-today-earnings" },
              { label: t("provider_dashboard.stat_weekly", "Weekly Revenue"), value: weeklyEarnings, desc: t("provider_dashboard.stat_weekly_desc", "last 7 days"), colors: "from-emerald-500 to-green-600", testId: "card-stat-weekly", textId: "text-weekly-earnings" },
              { label: t("provider_dashboard.stat_monthly", "Monthly Revenue"), value: monthlyEarnings, desc: t("provider_dashboard.stat_monthly_desc", "last 30 days"), colors: "from-teal-500 to-cyan-600", testId: "card-stat-monthly", textId: "text-monthly-earnings" },
              { label: t("provider_dashboard.stat_avg_booking", "Avg per Booking"), value: avgPerBooking, desc: t("provider_dashboard.stat_avg_booking_desc", "{{count}} completed", { count: completedAppointments.length }), colors: "from-violet-500 to-fuchsia-600", testId: "card-stat-avg-booking", textId: "text-avg-booking" },
            ].map((s) => (
              <div key={s.testId} className={`relative overflow-hidden rounded-xl p-3.5 sm:p-5 text-white shadow-md bg-gradient-to-br ${s.colors}`} data-testid={s.testId}>
                <div className="absolute -right-6 -top-6 h-20 w-20 rounded-full bg-white/10 blur-xl" />
                <div className="relative flex items-start sm:items-center justify-between gap-1.5 sm:gap-2">
                  <p className="text-[11px] sm:text-xs font-medium uppercase tracking-wider text-white/80 break-words sm:truncate">{s.label}</p>
                  <DollarSign className="h-4 w-4 text-white/80 shrink-0" />
                </div>
                <p className="text-lg sm:text-2xl font-bold mt-2 break-words sm:truncate" data-testid={s.textId}>{fmtEarnings(s.value)}</p>
                <p className="text-[11px] text-white/70 mt-1 break-words sm:truncate">{s.desc}</p>
              </div>
            ))}
          </div>

          {/* ── Pending cash banner ───────────────────────────── */}
          {pendingCashCount > 0 && (
            <div className="mb-6 rounded-2xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-start gap-3 sm:gap-4" data-testid="banner-provider-pending-cash">
              <div className="w-10 h-10 rounded-xl bg-amber-100 dark:bg-amber-900/40 flex items-center justify-center shrink-0">
                <Banknote className="w-5 h-5 text-amber-600 dark:text-amber-400" />
              </div>
              <div className="flex-1">
                <p className="font-semibold text-amber-800 dark:text-amber-300 text-sm">
                  {t(
                    pendingCashCount === 1
                      ? "provider_dashboard.cash_payment_title_one"
                      : "provider_dashboard.cash_payment_title_many",
                    pendingCashCount === 1
                      ? "1 appointment awaiting cash or bank-transfer payment"
                      : "{{count}} appointments awaiting cash or bank-transfer payment",
                    { count: pendingCashCount },
                  )}
                </p>
                <p className="text-amber-700 dark:text-amber-400 text-xs mt-1 leading-relaxed">
                   {t("provider_dashboard.find_appointment_payment", "Find the appointment in your list below and click \"Mark payment received\" once you've collected it.")}
                </p>
              </div>
              <Badge className="bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-700 shrink-0 text-sm font-bold px-3 py-1">
                {pendingCashCount}
              </Badge>
            </div>
          )}

          {/* ── No-services nudge banner ──────────────────────── */}
          {providerData && ["approved", "active", "verified"].includes(providerData.status ?? "") &&
            !(providerWithServices?.services ?? []).some((s: any) => s.isActive) && (
            <div className="mb-6 rounded-2xl border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/30 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-start gap-3 sm:gap-4" data-testid="banner-no-services">
              <div className="w-10 h-10 rounded-xl bg-blue-100 dark:bg-blue-900/40 flex items-center justify-center flex-shrink-0">
                <Zap className="w-5 h-5 text-blue-600 dark:text-blue-400" />
              </div>
              <div className="flex-1">
                <p className="font-semibold text-blue-800 dark:text-blue-300 text-sm">{t("provider_dashboard_extra.approved_setup_prompt", "You're approved — finish setting up to start accepting members")}</p>
                <p className="text-blue-700 dark:text-blue-400 text-xs mt-1 leading-relaxed">
                  {t("provider_dashboard_extra.approved_setup_desc", "Add at least one active service with pricing, then configure your availability. Members won't be able to book you until both are done.")}
                </p>
                <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2 mt-3">
                  <Button size="sm" variant="default" className="w-full sm:w-auto min-h-[40px] sm:min-h-0" onClick={() => setActiveTab("services")}><Plus className="h-3.5 w-3.5 mr-1" />{t("provider_dashboard.add_service", "Add a service")}</Button>
                  <Button size="sm" variant="outline" className="w-full sm:w-auto min-h-[40px] sm:min-h-0" onClick={() => setActiveTab("availability")}>{t("provider_dashboard.set_availability", "Set availability")}</Button>
                </div>
              </div>
            </div>
          )}

          {/* ── Performance Snapshot ──────────────────────────── */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4 mb-6" data-testid="performance-snapshot">
            <Card className="stat-card stat-amber">
              <CardContent className="p-4">
                <div className="flex items-center justify-between mb-1">
                  <p className="text-xs text-muted-foreground font-medium">{t("provider_dashboard.rating", "Rating")}</p>
                  <div className="stat-icon h-8 w-8"><Star className="h-3.5 w-3.5" /></div>
                </div>
                <p className="text-2xl font-bold" data-testid="text-rating">{Number(providerData?.rating || 0).toFixed(1)}<span className="text-sm font-normal text-muted-foreground"> / 5</span></p>
                 <p className="text-xs text-muted-foreground mt-0.5">{t("provider_dashboard.reviews_count", "{{count}} reviews", { count: providerData?.totalReviews || 0 })}</p>
              </CardContent>
            </Card>
            <Card className="stat-card stat-sky">
              <CardContent className="p-4">
                <div className="flex items-center justify-between mb-1">
                  <p className="text-xs text-muted-foreground font-medium">{t("provider_dashboard.completion", "Completion")}</p>
                  <div className="stat-icon h-8 w-8"><ClipboardCheck className="h-3.5 w-3.5" /></div>
                </div>
                <p className="text-2xl font-bold" data-testid="text-completion-rate">{completionRate}%</p>
                 <p className="text-xs text-muted-foreground mt-0.5">{t("provider_dashboard.completion_summary", "{{completed}} of {{total}} completed", { completed: completedAppointments.length, total: allAppointments.length })}</p>
              </CardContent>
            </Card>
            <Card className={`stat-card ${cancellationRate > 20 ? "stat-orange" : "stat-indigo"}`}>
              <CardContent className="p-4">
                <div className="flex items-center justify-between mb-1">
                  <p className="text-xs text-muted-foreground font-medium">{t("provider_dashboard.cancellation", "Cancellation")}</p>
                  <div className="stat-icon h-8 w-8"><Clock className="h-3.5 w-3.5" /></div>
                </div>
                <p className={`text-2xl font-bold ${cancellationRate > 20 ? "text-orange-600 dark:text-orange-400" : ""}`} data-testid="text-cancellation-rate">{cancellationRate}%</p>
                  <p className="text-xs text-muted-foreground mt-0.5">{cancelledAppointments.length} {t("provider_dashboard.cancelled", "cancelled")}</p>
              </CardContent>
            </Card>
          </div>

          {/* ── Today's Schedule ──────────────────────────────── */}
          {todayAppointments.length > 0 ? (
            <Card className="mb-6" data-testid="card-today-schedule-overview">
              <CardHeader className="pb-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="text-sm font-semibold flex items-center gap-2">
                    <CalendarIcon className="h-4 w-4 text-primary shrink-0" />
                    {t("provider_dashboard.todays_schedule", "Today's Schedule")}
                    <Badge variant="secondary" className="ms-1">{todayAppointments.length}</Badge>
                  </CardTitle>
                  <Button size="sm" variant="ghost" className="min-h-[36px] sm:h-7 text-xs text-primary hover:text-primary" onClick={() => setActiveTab("active")} data-testid="button-view-today-full">
                    {t("provider_dashboard.view_all", "View all →")}
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="pt-0 space-y-1">
                {[...todayAppointments].sort((a, b) => a.startTime.localeCompare(b.startTime)).map((a) => {
                   const rawPatientName = `${(a as any).patient?.firstName ?? ""} ${(a as any).patient?.lastName ?? ""}`.trim();
                   const patientName = rawPatientName ? localizePersonName(rawPatientName, i18n.language) : t("provider_dashboard.patient_label", "Member");
                  const rawPkgName = (a as any).servicePackage?.name ?? (a as any).pricingBreakdown?.servicePackageName ?? null;
                  const svcName = rawPkgName || ((a as any).service?.name ? localizeMedicalTerm((a as any).service.name, t, i18n.language) : "");
                  const statusColors: Record<string, string> = {
                    pending: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300",
                    approved: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300",
                    confirmed: "bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300",
                    in_progress: "bg-green-500 text-white",
                    rescheduled: "bg-violet-100 text-violet-800 dark:bg-violet-900/40 dark:text-violet-300",
                    reschedule_requested: "bg-violet-100 text-violet-800 dark:bg-violet-900/40 dark:text-violet-300",
                  };
                  const statusCls = statusColors[a.status] ?? "bg-muted text-muted-foreground";
                  return (
                    <div
                      key={a.id}
                      className="flex items-center gap-2.5 sm:gap-3 rounded-lg px-2.5 sm:px-3 py-2.5 hover:bg-muted/50 cursor-pointer transition-colors"
                      onClick={() => {
                        setHighlightApptId(a.id);
                        setActiveTab("active");
                        setTimeout(() => {
                          document.querySelector(`[data-testid="row-appointment-${a.id}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
                        }, 350);
                      }}
                      data-testid={`overview-today-row-${a.id}`}
                    >
                      <span className="text-xs font-mono text-muted-foreground w-11 shrink-0">{a.startTime}</span>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium break-words sm:truncate">{patientName}</p>
                        {svcName && <p className="text-xs text-muted-foreground break-words sm:truncate">{svcName}</p>}
                      </div>
                      <span className={`text-[11px] px-2 py-0.5 rounded-full font-medium whitespace-nowrap shrink-0 ${statusCls}`}>
                         {reportStatusLabel(t, a.status)}
                      </span>
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          ) : (
            <div className="flex items-center gap-3 rounded-xl border border-dashed px-5 py-4 mb-6 text-muted-foreground" data-testid="card-no-today-schedule">
              <CalendarIcon className="h-5 w-5 shrink-0 opacity-40" />
              <p className="text-sm">{t("provider_dashboard.no_appointments_today", "No appointments scheduled for today — your calendar is clear.")}</p>
            </div>
          )}

          {/* ── This Week at a Glance ─────────────────────────── */}
          <Card className="mb-8" data-testid="card-week-overview">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <CalendarDays className="h-4 w-4 text-primary" />
                {t("provider_dashboard.this_week_glance", "This Week at a Glance")}
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-0">
              {(() => {
                const now2 = new Date();
                const useIranian = isIranianLocale(i18n.language);
                const weekStart = (() => {
                  if (useIranian) return getIranianWeekStart(now2);
                  const dow = now2.getDay();
                  const monday = new Date(now2);
                  monday.setDate(now2.getDate() - (dow === 0 ? 6 : dow - 1));
                  return monday;
                })();
                const dayKeys = useIranian
                  ? ["day_sat_short", "day_sun_short", "day_mon_short", "day_tue_short", "day_wed_short", "day_thu_short", "day_fri_short"]
                  : ["day_mon_short", "day_tue_short", "day_wed_short", "day_thu_short", "day_fri_short", "day_sat_short", "day_sun_short"];
                const dayFallbacks = useIranian
                  ? ["Sat", "Sun", "Mon", "Tue", "Wed", "Thu", "Fri"]
                  : ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
                const weekDays = Array.from({ length: 7 }, (_, i) => {
                  const d = new Date(weekStart);
                  d.setDate(weekStart.getDate() + i);
                  const key = localYmd(d);
                  const count = allAppointments.filter(a => a.date === key && !terminalStatuses.includes(a.status)).length;
                  const dateLabel = useIranian ? toPersianDigits(gregorianToIranian(d).jd) : d.getDate();
                  return { key, label: t(`provider_dashboard.${dayKeys[i]}`, dayFallbacks[i]), date: dateLabel, count, isToday: key === todayStr };
                });
                const maxCount = Math.max(...weekDays.map(d => d.count), 1);
                return (
                  <div className="flex gap-1 sm:gap-2 items-end" style={{ height: "96px" }}>
                    {weekDays.map(day => (
                      <div
                        key={day.key}
                        className="flex-1 flex flex-col items-center gap-1 cursor-pointer group"
                        onClick={() => setActiveTab(day.key === todayStr ? "active" : day.key < todayStr ? "history" : "upcoming")}
                        data-testid={`week-day-col-${day.key}`}
                      >
                        <span className={`text-xs font-bold leading-none ${day.count > 0 ? "text-primary" : "text-transparent"}`}>{useIranian ? toPersianDigits(day.count) : day.count}</span>
                        <div className="w-full flex items-end" style={{ height: "52px" }}>
                          <div
                            className={`w-full rounded-t transition-all group-hover:opacity-80 ${
                              day.isToday ? "bg-primary" : day.count > 0 ? "bg-primary/35 dark:bg-primary/25" : "bg-muted/60"
                            }`}
                            style={{ height: `${Math.max((day.count / maxCount) * 52, day.count > 0 ? 8 : 3)}px` }}
                          />
                        </div>
                        <span className={`text-[10px] leading-none font-medium ${day.isToday ? "text-primary font-bold" : "text-muted-foreground"}`}>{day.label}</span>
                        <span className={`text-[10px] leading-none ${day.isToday ? "text-primary font-bold" : "text-muted-foreground"}`}>{day.date}</span>
                      </div>
                    ))}
                  </div>
                );
              })()}
            </CardContent>
          </Card>

          </>
          )}

          {/* ── Support / bug-report row ──────────────────────── */}
          <div className="flex justify-start sm:justify-end mb-4 gap-2 flex-wrap">
              <Button variant="outline" size="sm" className="gap-2 min-h-[40px]" data-testid="button-provider-report-bug" onClick={() => setReportBugOpen(true)}>
              <Bug className="h-4 w-4" />{t("provider_dashboard.report_problem", "Report a Problem")}
            </Button>
            <Button variant="default" size="sm" className="gap-2 min-h-[40px]" data-testid="button-provider-new-ticket" onClick={() => setNewTicketOpen(true)}>
              <Plus className="h-4 w-4" />{t("support.new_ticket", "New ticket")}
            </Button>
            <Button variant="outline" size="sm" className="gap-2 min-h-[40px]" data-testid="button-provider-contact-support"
              onClick={async () => { try { await fetch("/api/support/contact", { method: "POST", credentials: "include" }); window.dispatchEvent(new CustomEvent("open-chat")); } catch {} }}>
              <MessageSquare className="h-4 w-4" />{t("provider_dashboard.contact_support", "Contact admin support")}
            </Button>
          </div>

          <NewTicketDialog open={newTicketOpen} onOpenChange={setNewTicketOpen} />
          <ReportBugDialog open={reportBugOpen} onOpenChange={setReportBugOpen} />

          {/* ── Tabs ─────────────────────────────────────────── */}
          <Tabs dir={isRtl ? "rtl" : "ltr"} value={activeTab} onValueChange={setActiveTab} className="w-full">
            <div className="tabs-scroll-wrapper">
              <TabsList className="hidden">
                <TabsTrigger value="overview" data-testid="tab-overview">{t("provider_dashboard.nav_practice_overview", "Practice Overview")}</TabsTrigger>
                <TabsTrigger value="upcoming" data-testid="tab-upcoming">
                  {t("provider_dashboard.tab_upcoming", "Upcoming")}
                  {upcomingAppointments.length > 0 && <Badge variant="secondary" className="ms-2">{upcomingAppointments.length}</Badge>}
                </TabsTrigger>
                <TabsTrigger value="active" data-testid="tab-active">
                  {t("provider_dashboard.tab_active", "Active")}
                  {activeAppointments.length > 0 && <Badge variant="secondary" className="ms-2 bg-primary/20 text-primary">{activeAppointments.length}</Badge>}
                </TabsTrigger>
                <TabsTrigger value="history" data-testid="tab-history">
                  {t("provider_dashboard.tab_history", "History")}
                  {historyAppointments.length > 0 && <Badge variant="secondary" className="ms-2">{historyAppointments.length}</Badge>}
                </TabsTrigger>
                <TabsTrigger value="clients" data-testid="tab-clients">
                   <Users className="h-4 w-4 me-1" />{t("provider_dashboard.tab_clients", "Members")}
                  {uniquePatientCount > 0 && <Badge variant="secondary" className="ms-2">{uniquePatientCount}</Badge>}
                </TabsTrigger>
                <TabsTrigger value="calendar" data-testid="tab-calendar">
                  <CalendarDays className="h-4 w-4 me-1" />{t("provider_dashboard.tab_calendar", "Calendar")}
                </TabsTrigger>
                <TabsTrigger value="reviews" data-testid="tab-reviews">
                  <Star className="h-4 w-4 me-1" />{t("provider_dashboard.tab_reviews", "Reviews")}
                  {providerReviews && providerReviews.length > 0 && <Badge variant="secondary" className="ms-2">{providerReviews.length}</Badge>}
                </TabsTrigger>
                <TabsTrigger value="availability" data-testid="tab-availability">{t("provider_dashboard.tab_availability", "Availability")}</TabsTrigger>
                <TabsTrigger value="time-engine" data-testid="tab-time-engine">
                  <Zap className="h-4 w-4 me-1" />{t("provider_dashboard.nav_time_engine", "Time Engine")}
                </TabsTrigger>
                <TabsTrigger value="analytics" data-testid="tab-analytics">
                  <TrendingUp className="h-4 w-4 me-1" />{t("provider_dashboard.tab_analytics", "Analytics")}
                </TabsTrigger>
                <TabsTrigger value="insights" data-testid="tab-insights">
                  <BarChart2 className="h-4 w-4 me-1" />{t("provider_dashboard.tab_insights", "Insights")}
                </TabsTrigger>
                <TabsTrigger value="payouts" data-testid="tab-payouts-top">
                  <Wallet className="h-4 w-4 me-1" />{t("provider_dashboard.wallet_payouts", "Wallet & Payouts")}
                </TabsTrigger>
                <TabsTrigger value="invoices" data-testid="tab-invoices-top">
                  <FileText className="h-4 w-4 me-1" />{t("provider_dashboard.nav_my_invoices", "My Invoices")}
                </TabsTrigger>
                <TabsTrigger value="services" data-testid="tab-services">{t("provider_dashboard.tab_services", "Service Catalog")}</TabsTrigger>
                <TabsTrigger value="group-sessions" data-testid="tab-group-sessions">
                  {t("provider_dashboard.tab_group_sessions", "Group Sessions")}
                </TabsTrigger>
                <TabsTrigger value="profile" data-testid="tab-profile">
                  <UserRound className="h-4 w-4 me-1" />{t("provider_dashboard.my_profile", "My Profile")}
                </TabsTrigger>
              </TabsList>
            </div>

            {/* Appointment tabs — delegated */}
            <PanelErrorBoundary>
              <Suspense fallback={<PanelFallback />}>
                <ProviderAppointmentsTabs providerData={providerData} highlightApptId={highlightApptId} activeTab={activeTab} />
              </Suspense>
            </PanelErrorBoundary>

            {/* Clients tab */}
            <TabsContent value="clients" className="mt-2">
              {isLoadingAppointments ? (
                <div className="space-y-3">
                  {[0, 1, 2, 3, 4].map((i) => (
                    <Skeleton key={i} className="h-14 rounded-lg" />
                  ))}
                </div>
              ) : uniqueClients.length === 0 ? (
                <div className="text-center py-16 text-muted-foreground" data-testid="empty-clients">
                  <Users className="h-10 w-10 mx-auto mb-3 opacity-40" />
                   <p className="font-medium">{t("provider_dashboard.no_clients", "No members yet")}</p>
                   <p className="text-xs mt-1 text-muted-foreground">{t("provider_dashboard.clients_will_appear", "Members who have booked with you will appear here.")}</p>
                </div>
              ) : (
                <div className="space-y-3">
                  <p className="text-sm text-muted-foreground">
                     {t(
                       uniqueClients.length === 1
                         ? "provider_dashboard.unique_members_one"
                         : "provider_dashboard.unique_members_other",
                       uniqueClients.length === 1
                         ? "{{count}} unique member"
                         : "{{count}} unique members",
                       { count: uniqueClients.length },
                     )}
                  </p>
                  <div className="md:hidden space-y-2.5">
                    {uniqueClients.map((c) => (
                      <div
                        key={c.patientId}
                        className="rounded-xl border bg-card p-3.5 flex items-start justify-between gap-3"
                        data-testid={`row-client-mobile-${c.patientId}`}
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <AvatarSM src={c.avatarUrl ?? undefined} name={c.name || "?"} />
                          <div className="min-w-0 flex-1">
                            <p className="font-medium text-sm break-words">{c.name || t("provider_dashboard.unknown_member", "Unknown")}</p>
                            <div className="flex flex-wrap items-center gap-2 mt-1 text-xs text-muted-foreground">
                              <span>
                                {t("provider_dashboard.last_visit", "Last visit")}: {formatDate(c.lastVisit) || c.lastVisit}
                              </span>
                              <Badge variant="secondary" className="text-[11px] tabular-nums">
                                {c.visitCount} {t("provider_dashboard.visits", "Visits")}
                              </Badge>
                            </div>
                          </div>
                        </div>
                        <Button
                          variant="outline"
                          size="sm"
                          className="text-xs min-h-[40px] px-3 shrink-0"
                          data-testid={`button-view-timeline-mobile-${c.patientId}`}
                          onClick={() => setPatientTimelineId(c.patientId)}
                        >
                          {t("provider_dashboard.view", "View")}
                        </Button>
                      </div>
                    ))}
                  </div>
                  <div className="hidden md:block rounded-xl border overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="bg-muted/50">
                        <tr>
                           <th className="text-start px-3 sm:px-4 py-3 font-medium text-muted-foreground">{t("provider_dashboard.client", "Member")}</th>
                          <th className="text-end px-3 sm:px-4 py-3 font-medium text-muted-foreground">{t("provider_dashboard.visits", "Visits")}</th>
                          <th className="text-end px-4 py-3 font-medium text-muted-foreground">{t("provider_dashboard.last_visit", "Last visit")}</th>
                          <th className="text-end px-3 sm:px-4 py-3 font-medium text-muted-foreground"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {uniqueClients.map((c) => (
                          <tr key={c.patientId} className="hover:bg-muted/30 transition-colors" data-testid={`row-client-${c.patientId}`}>
                            <td className="px-3 sm:px-4 py-3">
                              <div className="flex items-center gap-3 min-w-0">
                                 <AvatarSM src={c.avatarUrl ?? undefined} name={c.name || "?"} />
                                 <div className="min-w-0">
                                   <span className="font-medium block truncate">{c.name || t("provider_dashboard.unknown_member", "Unknown")}</span>
                                 </div>
                              </div>
                            </td>
                            <td className="px-3 sm:px-4 py-3 text-end tabular-nums">
                              <Badge variant="secondary">{c.visitCount}</Badge>
                            </td>
                            <td className="px-4 py-3 text-end text-muted-foreground">
                              {formatDate(c.lastVisit) || c.lastVisit}
                            </td>
                            <td className="px-3 sm:px-4 py-3 text-end">
                              <Button
                                variant="ghost"
                                size="sm"
                                className="text-xs h-9 px-2.5"
                                data-testid={`button-view-timeline-${c.patientId}`}
                                onClick={() => setPatientTimelineId(c.patientId)}
                              >
                                 {t("provider_dashboard.view", "View")}
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </TabsContent>

            {/* Reviews tab */}
            <TabsContent value="reviews" className="mt-2 space-y-3">
              {/* Review Analytics Summary */}
              {providerReviews && providerReviews.length > 0 && (() => {
                const dist: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
                let ratingSum = 0;
                for (const r of providerReviews) {
                  const star = r.rating as number;
                  if (star >= 1 && star <= 5) { dist[star] = (dist[star] ?? 0) + 1; ratingSum += star; }
                }
                const avg = providerReviews.length > 0 ? ratingSum / providerReviews.length : 0;
                const replied = providerReviews.filter(r => !!(r as any).providerReply).length;
                return (
                  <Card className="shadow-sm" data-testid="review-analytics-summary">
                    <CardHeader className="pb-3">
                      <CardTitle className="text-base flex items-center gap-2">
                        <Star className="h-4 w-4 text-amber-500" />
                         {t("provider_dashboard.review_summary", "Review Summary")}
                      </CardTitle>
                       <CardDescription>{t("provider_dashboard.review_summary_desc", "{{reviews}} reviews · {{replied}} replied ({{rate}}% response rate)", { reviews: providerReviews.length, replied, rate: Math.round((replied / providerReviews.length) * 100) })}</CardDescription>
                    </CardHeader>
                    <CardContent>
                      <div className="flex flex-col md:flex-row gap-6 items-start">
                        <div className="flex flex-col items-center shrink-0">
                          <p className="text-5xl font-bold text-amber-500 tabular-nums" data-testid="reviews-avg-rating">{avg.toFixed(1)}</p>
                          <div className="flex gap-0.5 mt-1">
                            {[1,2,3,4,5].map(s => (
                              <Star key={s} className={`h-4 w-4 ${s <= Math.round(avg) ? "fill-amber-400 text-amber-400" : "text-muted-foreground/30"}`} />
                            ))}
                          </div>
                          <p className="text-xs text-muted-foreground mt-1">{t("provider_dashboard.out_of_five", "out of 5")}</p>
                        </div>
                        <div className="flex-1 space-y-2 w-full">
                          {[5,4,3,2,1].map(star => {
                            const cnt = dist[star] ?? 0;
                            const pct = Math.round((cnt / Math.max(providerReviews.length, 1)) * 100);
                            return (
                              <div key={star} className="flex items-center gap-2 text-sm" data-testid={`reviews-dist-${star}`}>
                                <span className="w-4 text-end text-muted-foreground">{star}</span>
                                <Star className="h-3.5 w-3.5 shrink-0 fill-amber-400 text-amber-400" />
                                <Progress value={pct} className="flex-1 h-2" />
                                <span className="w-6 text-end text-xs text-muted-foreground">{cnt}</span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                );
              })()}
              {!providerReviews?.length ? (
                <div className="text-center py-12 text-muted-foreground" data-testid="empty-reviews">
                  {t("provider_dashboard.empty_reviews", "No reviews yet")}
                </div>
              ) : (
                providerReviews.map((r) => (
                  <Card key={r.id} data-testid={`review-${r.id}`}>
                    <CardContent className="p-4 space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <AvatarSM
                            src={r.patient?.avatarUrl}
                            name={`${r.patient?.firstName ?? ""} ${r.patient?.lastName ?? ""}`.trim()}
                          />
                          <div className="min-w-0">
                            <p className="font-medium break-words sm:truncate">{r.patient?.firstName} {r.patient?.lastName}</p>
                            <p className="text-xs text-muted-foreground">
                              {r.createdAt ? formatDate(r.createdAt as any) : ""}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-1 text-amber-500 shrink-0">
                          {Array.from({ length: 5 }).map((_, i) => (
                            <Star key={i} className={`h-4 w-4 ${i < (r.rating || 0) ? "fill-current" : ""}`} />
                          ))}
                        </div>
                      </div>
                      {r.comment && <p className="text-sm">{r.comment}</p>}
                      {(r as any).providerReply ? (
                        <div className="ms-0 sm:ms-6 p-3 bg-muted/50 rounded-md border-s-2 border-primary">
                          <p className="text-xs font-semibold text-primary mb-1 flex items-center gap-1 flex-wrap">
                            <Reply className="h-3 w-3" />{t("provider_dashboard.your_reply", "Your reply")}
                            {(r as any).providerReplyAt && (
                              <span className="text-muted-foreground font-normal ms-1">
                                · {formatDate((r as any).providerReplyAt)}
                              </span>
                            )}
                          </p>
                          <p className="text-sm">{(r as any).providerReply}</p>
                        </div>
                      ) : (
                        <div className="flex flex-col sm:flex-row gap-2 pt-2">
                          <Input
                            placeholder={t("provider_dashboard.reply_placeholder", "Reply to this review...")}
                            value={replyDrafts[r.id] || ""}
                            onChange={(e) => setReplyDrafts({ ...replyDrafts, [r.id]: e.target.value })}
                            className="min-h-[40px] sm:min-h-0"
                            data-testid={`input-reply-${r.id}`}
                          />
                          <Button size="sm" className="min-h-[44px] sm:min-h-[40px] w-full sm:w-auto shrink-0"
                            disabled={!replyDrafts[r.id]?.trim() || replyMutation.isPending}
                            onClick={() => replyMutation.mutate({ id: r.id, reply: replyDrafts[r.id].trim() })}
                            data-testid={`button-reply-${r.id}`}>
                            <Reply className="h-3 w-3 me-1" />{t("provider_dashboard.reply_btn", "Reply")}
                          </Button>
                        </div>
                      )}
                    </CardContent>
                  </Card>
                ))
              )}
            </TabsContent>

            {/* Availability tab */}
            <TabsContent value="availability" className="mt-2">
              <PanelErrorBoundary>
                <Suspense fallback={<PanelFallback />}>
                  <SmartScheduler provider={providerData as any} />
                </Suspense>
              </PanelErrorBoundary>
            </TabsContent>

            {/* Time Engine tab */}
            <TabsContent value="time-engine" className="mt-2">
              <PanelErrorBoundary>
                <Suspense fallback={<PanelFallback />}>
                  <ProviderTimeEngine />
                </Suspense>
              </PanelErrorBoundary>
            </TabsContent>

            {/* Analytics + Insights tab — unified Reporting Center */}
            <TabsContent value="analytics" className="mt-2">
              <PanelErrorBoundary>
                <Suspense fallback={<PanelFallback />}>
                  <ProviderReportingCenter fmtMoney={fmtEarnings} defaultSection="overview" />
                </Suspense>
              </PanelErrorBoundary>
            </TabsContent>

            <TabsContent value="insights" className="mt-2">
              <PanelErrorBoundary>
                <Suspense fallback={<PanelFallback />}>
                  <ProviderReportingCenter fmtMoney={fmtEarnings} defaultSection="growth" />
                </Suspense>
              </PanelErrorBoundary>
            </TabsContent>

            {/* Payouts / wallet tab */}
            <TabsContent value="payouts" className="mt-2 space-y-6">
              <PanelErrorBoundary>
                <Suspense fallback={<PanelFallback />}>
                  <ProviderWalletPanel />
                  <PayoutSettings
                    providerData={providerData}
                    isUnderReview={(providerData as any)?.status === "pending_approval"}
                  />
                  <ProviderPayoutPanel />
                </Suspense>
              </PanelErrorBoundary>
            </TabsContent>

            {/* My Invoices tab (Service & B2B Commission invoices only) */}
            <TabsContent value="invoices" className="mt-2">
              <PanelErrorBoundary>
                <Suspense fallback={<PanelFallback />}>
                  <ProviderInvoicesTab />
                </Suspense>
              </PanelErrorBoundary>
            </TabsContent>

            {/* Services tab */}
            <TabsContent value="services" className="mt-2 space-y-4">
              <PanelErrorBoundary>
                <Suspense fallback={<PanelFallback />}>
                  <ProviderServicesTab
                    providerData={providerData}
                    providerWithServices={providerWithServices}
                    setActiveTab={setActiveTab}
                  />
                </Suspense>
              </PanelErrorBoundary>
            </TabsContent>

            {/* Group sessions tab */}
            <TabsContent value="group-sessions" className="mt-2">
              <PanelErrorBoundary>
                <Suspense fallback={<PanelFallback />}>
                  <GroupSessionsPanel />
                </Suspense>
              </PanelErrorBoundary>
            </TabsContent>

            {/* Profile tab — single source of truth for all provider-owned info */}
            <TabsContent value="profile" className="mt-2">
              <PanelErrorBoundary>
                <Suspense fallback={<PanelFallback />}>
                  <ProviderProfileTab
                    providerData={providerData}
                    isUnderReview={(providerData as any)?.status === "pending_approval"}
                    activeSection={profileSection}
                    onSectionChange={setProfileSection}
                    focusDocType={focusDocType}
                    onFocusDocHandled={() => setFocusDocType(null)}
                  />
                </Suspense>
              </PanelErrorBoundary>
            </TabsContent>

            {/* Legacy deep-link redirectors — silently redirect to the unified Profile tab */}
            <TabsContent value="preferences" className="mt-2">
              <div className="flex flex-col items-center gap-3 py-16 px-4 text-center text-muted-foreground">
                <Settings className="h-8 w-8 opacity-40" />
                <p className="text-sm">{t("provider_dashboard.preferences_moved", "Preferences have moved to")} <strong>{t("provider_dashboard.my_profile", "My Profile")}</strong>.</p>
                <Button size="sm" variant="outline" className="min-h-[44px] sm:min-h-0" onClick={() => { setProfileSection("settings"); setActiveTab("profile"); }}>
                  {t("provider_dashboard.open_profile_settings", "Open My Profile → Settings")}
                </Button>
              </div>
            </TabsContent>

            <TabsContent value="gallery" className="mt-2">
              <div className="flex flex-col items-center gap-3 py-16 px-4 text-center text-muted-foreground">
                <ImageIcon className="h-8 w-8 opacity-40" />
                <p className="text-sm">{t("provider_dashboard.gallery_moved", "Gallery has moved to")} <strong>{t("provider_dashboard.my_profile", "My Profile")}</strong>.</p>
                <Button size="sm" variant="outline" className="min-h-[44px] sm:min-h-0" onClick={() => { setProfileSection("professional"); setActiveTab("profile"); }}>
                  {t("provider_dashboard.open_profile_gallery", "Open My Profile → Gallery")}
                </Button>
              </div>
            </TabsContent>

            <TabsContent value="documents" className="mt-2">
              <div className="flex flex-col items-center gap-3 py-16 px-4 text-center text-muted-foreground">
                <Shield className="h-8 w-8 opacity-40" />
                <p className="text-sm">{t("provider_dashboard.documents_moved", "Documents have moved to")} <strong>{t("provider_dashboard.my_profile", "My Profile")}</strong>.</p>
                <Button size="sm" variant="outline" className="min-h-[44px] sm:min-h-0" onClick={() => { setProfileSection("verification"); setActiveTab("profile"); }}>
                  {t("provider_dashboard.open_profile_documents", "Open My Profile → Documents")}
                </Button>
              </div>
            </TabsContent>

            <TabsContent value="kyc" className="mt-2">
              <div className="flex flex-col items-center gap-3 py-16 px-4 text-center text-muted-foreground">
                <Shield className="h-8 w-8 opacity-40" />
                <p className="text-sm">{t("provider_dashboard.kyc_moved", "KYC verification has moved to")} <strong>{t("provider_dashboard.my_profile", "My Profile")}</strong>.</p>
                <Button size="sm" variant="outline" className="min-h-[44px] sm:min-h-0" onClick={() => { setProfileSection("verification"); setActiveTab("profile"); }}>
                  {t("provider_dashboard.open_profile_documents", "Open My Profile → Documents")}
                </Button>
              </div>
            </TabsContent>

          </Tabs>
        </div>
      <Footer />
        </main>
      </div>

      {/* ── Patient Timeline Modal ────────────────────────────────────────── */}
      {patientTimelineId && (() => {
        const timelineAppts = allAppointments
          .filter(a => a.patientId === patientTimelineId)
          .sort((a, b) => (b.date > a.date ? 1 : -1));
        const timelineClient = uniqueClients.find(c => c.patientId === patientTimelineId);
        const STATUS_COLORS: Record<string, string> = {
          completed: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300",
          cancelled: "bg-rose-100 text-rose-800 dark:bg-rose-900/30 dark:text-rose-300",
          cancelled_by_patient: "bg-rose-100 text-rose-800 dark:bg-rose-900/30 dark:text-rose-300",
          cancelled_by_provider: "bg-rose-100 text-rose-800 dark:bg-rose-900/30 dark:text-rose-300",
          no_show: "bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-300",
          pending: "bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-300",
          confirmed: "bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300",
          in_progress: "bg-indigo-100 text-indigo-800 dark:bg-indigo-900/30 dark:text-indigo-300",
        };
        return (
          <Dialog open onOpenChange={() => setPatientTimelineId(null)}>
            <DialogContent className="w-[calc(100%-1.5rem)] max-w-lg max-h-[90dvh] overflow-y-auto p-4 sm:p-6" data-testid="modal-patient-timeline">
              <DialogHeader>
                <DialogTitle className="flex items-center gap-3">
                   {timelineClient && <AvatarSM src={timelineClient.avatarUrl ?? undefined} name={timelineClient.name || "?"} />}
                  <div>
                     <span className="font-bold">{timelineClient?.name || t("provider_sweep.member", "Member")}</span>
                    <p className="text-xs font-normal text-muted-foreground mt-0.5">
                       {t(
                         timelineAppts.length === 1
                           ? "provider_dashboard.appointments_one"
                           : "provider_dashboard.appointments_other",
                         timelineAppts.length === 1 ? "{{count}} appointment" : "{{count}} appointments",
                         { count: timelineAppts.length },
                       )}
                    </p>
                  </div>
                </DialogTitle>
              </DialogHeader>
              <ScrollArea className="max-h-[60vh] pr-2">
                {timelineAppts.length === 0 ? (
                  <p className="text-center text-sm text-muted-foreground py-8">{t("provider_dashboard.no_appointments_found", "No appointments found.")}</p>
                ) : (
                  <div className="space-y-2 pb-2">
                    {timelineAppts.map(a => {
                      const statusColor = STATUS_COLORS[a.status] ?? "bg-muted text-muted-foreground";
                      const svcName = (a as any).servicePackage?.name ?? (a as any).pricingBreakdown?.servicePackageName ?? (a as any).service?.name ?? (a as any).serviceName ?? null;
                      return (
                        <div key={a.id} className="flex items-start gap-3 p-3 rounded-xl border border-border bg-card hover:bg-muted/30 transition-colors" data-testid={`timeline-appt-${a.id}`}>
                          <div className="shrink-0 w-1.5 h-full mt-1.5">
                            <div className={`w-1.5 h-1.5 rounded-full ${a.status === "completed" ? "bg-emerald-500" : a.status.startsWith("cancel") ? "bg-rose-500" : "bg-muted-foreground/40"}`} />
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <p className="text-xs font-medium text-muted-foreground">{formatDate(a.date) || a.date} · {a.startTime ?? ""}</p>
                              <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full shrink-0 ${statusColor}`}>
                                 {reportStatusLabel(t, a.status)}
                              </span>
                            </div>
                            {svcName && <p className="text-sm font-medium mt-0.5 break-words sm:truncate">{svcName}</p>}
                            {a.status === "completed" && providerNetForAppointment(a) > 0 && (
                              <p className="text-xs text-emerald-600 dark:text-emerald-400 font-medium mt-0.5">
                                {formatInCurrency(providerNetForAppointment(a), (a as any).providerFinancials?.currency ?? providerNativeCurrency)}
                              </p>
                            )}
                            {(a as any).visitType && (
                              <Badge variant="outline" className="text-[10px] mt-1 capitalize">
                                 {reportVisitTypeLabel(t, (a as any).visitType)}
                              </Badge>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </ScrollArea>
            </DialogContent>
          </Dialog>
        );
      })()}

      {/* ── Locked Section Modal ───────────────────────────────────────────── */}
      {/* ── Consent Dialog (shown before any Submit for Review action) ── */}
      <Dialog open={consentDialogOpen} onOpenChange={(open) => {
        setConsentDialogOpen(open);
        if (!open) { setAgreedToProvider(false); setAgreedToData(false); }
      }}>
        <DialogContent className="w-[calc(100%-1.5rem)] max-w-md max-h-[90dvh] overflow-y-auto p-4 sm:p-6" data-testid="modal-consent-submit">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Shield className="h-5 w-5 text-primary shrink-0" />
              {t("provider_dashboard.review_accept_agreements", "Review & Accept Agreements")}
            </DialogTitle>
            <DialogDescription>
              {t("provider_dashboard.agreements_desc", "Before submitting your profile for compliance review, please read and accept the following agreements.")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <label className="flex items-start gap-3 cursor-pointer select-none" data-testid="label-consent-provider-agreement">
              <Checkbox
                id="consent-provider"
                checked={agreedToProvider}
                onCheckedChange={(v) => setAgreedToProvider(!!v)}
                className="mt-0.5 shrink-0"
                data-testid="checkbox-provider-agreement"
              />
              <span className="text-sm leading-relaxed">
                {t("provider_dashboard.agreement_prefix", "I have read and agree to the")}{" "}
                <a href="/legal/provider-agreement" target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2 hover:text-primary/80 font-medium">
                  {t("provider_dashboard.provider_agreement", "Provider Agreement")}
                </a>
                {t("provider_dashboard.provider_agreement_suffix", ", including the terms of service, code of conduct, and obligations as a listed healthcare provider on this platform.")}
              </span>
            </label>
            <label className="flex items-start gap-3 cursor-pointer select-none" data-testid="label-consent-data-processing">
              <Checkbox
                id="consent-data"
                checked={agreedToData}
                onCheckedChange={(v) => setAgreedToData(!!v)}
                className="mt-0.5 shrink-0"
                data-testid="checkbox-data-processing-agreement"
              />
              <span className="text-sm leading-relaxed">
                {t("provider_dashboard.agreement_prefix", "I have read and agree to the")}{" "}
                <a href="/legal/data-processing-agreement" target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2 hover:text-primary/80 font-medium">
                  {t("provider_dashboard.data_processing_agreement", "Data Processing Agreement")}
                </a>
                {t("provider_dashboard.data_agreement_suffix", ", including how my personal and professional data is processed in accordance with applicable privacy regulations.")}
              </span>
            </label>
          </div>
          <DialogFooter className="flex-col-reverse sm:flex-row gap-2">
            <Button
              variant="outline"
              className="w-full sm:w-auto min-h-[44px] sm:min-h-0"
              onClick={() => { setConsentDialogOpen(false); setAgreedToProvider(false); setAgreedToData(false); }}
              data-testid="button-consent-cancel"
            >
              {t("common.cancel", "Cancel")}
            </Button>
            <Button
              className="w-full sm:w-auto min-h-[44px] sm:min-h-0 gap-2"
              disabled={!consentComplete || submitReviewMutation.isPending}
              onClick={() => {
                setConsentDialogOpen(false);
                submitReviewMutation.mutate();
              }}
              data-testid="button-consent-confirm-submit"
            >
              {submitReviewMutation.isPending
                ? <Loader2 className="h-4 w-4 animate-spin" />
                : <SendHorizonal className="h-4 w-4" />}
              {t("provider_dashboard.confirm_submit_review", "Confirm & Submit for Review")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {lockedModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-md p-4"
          onClick={() => setLockedModalOpen(false)}
          data-testid="modal-locked-section"
        >
          <div
            className="max-w-sm w-full bg-card rounded-3xl border border-border shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Gradient banner */}
            <div className="bg-gradient-to-br from-primary via-primary/90 to-indigo-600 px-6 pt-7 pb-6 text-center">
              <div className="mx-auto mb-3 inline-flex h-16 w-16 items-center justify-center rounded-2xl bg-white/20 backdrop-blur-sm shadow-inner">
                <Lock className="h-8 w-8 text-white" />
              </div>
              <h3 className="font-bold text-white text-lg leading-snug">{t("provider_dashboard.marketplace_locked", "Marketplace features locked")}</h3>
              <p className="text-white/75 text-xs mt-1.5">{t("provider_dashboard.unlocks_after_approval", "Unlocks after compliance approval")}</p>
            </div>

            <div className="px-6 pt-5 pb-6">
              <p className="text-sm text-muted-foreground leading-relaxed text-center mb-5">
                {t("provider_dashboard.marketplace_locked_desc", "These features unlock instantly once your clinical credentials pass our compliance review — typically")} <span className="font-semibold text-foreground">{t("provider_dashboard.business_days_1_3", "1–3 business days")}</span> {t("provider_dashboard.after_submission", "after you submit for review.")}
              </p>

              {/* What's locked checklist */}
              <div className="space-y-2 mb-5">
                {[
                  { key: "publish_services", fallback: "Add & publish services" },
                  { key: "availability", fallback: "Set availability & schedules" },
                  { key: "bookings", fallback: "Accept member bookings" },
                  { key: "group_sessions", fallback: "Host group sessions" },
                ].map(({ key, fallback }) => (
                  <div key={key} className="flex items-center gap-2.5 text-xs text-muted-foreground">
                    <div className="w-4 h-4 rounded-full bg-muted flex items-center justify-center flex-shrink-0">
                      <Lock className="h-2.5 w-2.5 text-muted-foreground/60" />
                    </div>
                    {t(`provider_sweep.locked.${key}`, fallback)}
                  </div>
                ))}
              </div>

              <div className="flex flex-col gap-2">
                <Button
                  className="w-full min-h-[44px] rounded-xl gap-2"
                  onClick={() => { setLockedModalOpen(false); setActiveTab("profile"); }}
                  data-testid="button-locked-go-to-setup"
                >
                  {t("provider_dashboard.complete_my_profile", "Complete My Profile")} →
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-full min-h-[40px] text-muted-foreground rounded-xl"
                  onClick={() => setLockedModalOpen(false)}
                  data-testid="button-locked-dismiss"
                >
                  {t("provider_dashboard.dismiss", "Dismiss")}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
