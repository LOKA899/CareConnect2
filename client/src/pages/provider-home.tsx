import { useMemo, useState, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { reportDocumentTypeLabel, reportStatusLabel, reportVisitTypeLabel } from "@/lib/report-localization";
import { localizeMedicalTerm } from "@/lib/medical-localization";
import { localizeClinicName, localizePersonName, localizeTitle } from "@shared/display-localization";
import { Link, useLocation } from "wouter";
import { useAuth } from "@/lib/auth";
import { useCurrency } from "@/lib/currency";
import { formatDate, formatTime } from "@/lib/datetime";
import { getIranianWeekStart, isIranianLocale } from "@/lib/iranian-calendar";
import {
  getFlaggedProviderDocs,
  getDaysUntilDate,
  normalizeProviderDocStatus,
  getProviderDocLabel,
  getLatestDocsByType,
} from "@/lib/provider-document-status";
import { Header } from "@/components/header";
import { Footer } from "@/components/footer";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Calendar, Clock, Star, Wallet, FileText, AlertTriangle,
  CheckCircle2, ChevronRight, Video, MapPin, User,
  Activity, Shield, Bell, Stethoscope, ClipboardList,
  TrendingUp, TrendingDown, MessageSquare, LayoutDashboard, Plus,
  RefreshCw, ArrowRight, Home, Settings, XCircle,
} from "lucide-react";

// ── Types ─────────────────────────────────────────────────────────────────────
interface Appointment {
  id: string;
  status: string;
  startAt: string;
  endAt?: string;
  visitType?: string;
  serviceName?: string;
  videoRoomUrl?: string;
  patient?: { firstName?: string; lastName?: string; avatarUrl?: string };
  patientName?: string;
}

interface ProviderProfile {
  id: string;
  professionalTitle?: string;
  specialization?: string;
  clinicName?: string;
  status?: string;
  isVerified?: boolean;
  providerType?: string;
  providerCategory?: string;
  providerSubcategory?: string;
  displayTitle?: string;
  clinicLatitude?: number;
  clinicLongitude?: number;
  homeVisitEnabled?: boolean;
  travelRadiusKm?: number;
  clinicFormattedAddress?: string;
}

interface Review {
  id: string;
  rating: number;
  comment?: string;
  reply?: string | null;
  createdAt: string;
  patientName?: string;
}

interface ProviderDoc {
  id: string;
  documentType: string;
  verificationStatus: string;
  expiryDate?: string | null;
}

interface PayoutSummary {
  availableBalance: number;
  pendingPayouts: number;
  lifetimePaidOut: number;
  lifetimePaidEarnings: number;
  currency: string;
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function isToday(dateStr: string) {
  const d = new Date(dateStr);
  const now = new Date();
  return d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
}

function isThisWeek(dateStr: string) {
  const d = new Date(dateStr);
  const now = new Date();
  if (isIranianLocale()) {
    return d >= getIranianWeekStart(now);
  }
  const weekStart = new Date(now);
  weekStart.setDate(now.getDate() - now.getDay());
  weekStart.setHours(0, 0, 0, 0);
  return d >= weekStart;
}

function localizeProviderSpecialty(value: string | undefined, t: ReturnType<typeof useTranslation>["t"]): string {
  const raw = String(value ?? "").trim();
  if (!raw) return "";

  // Taxonomy values can contain several English labels plus a parenthetical
  // qualifier, for example: "Physiotherapist / Physical Therapist (General)".
  // Localize each known medical term instead of displaying the stored English
  // taxonomy label in the provider dashboard.
  const compound = raw.match(/^(.*?)\s*\/\s*(.*?)\s*\(([^)]+)\)\s*$/);
  if (compound) {
    const [, first, second] = compound;
    return `${[first, second].map((part) => localizeMedicalTerm(part, t)).join(" / ")} (${t("provider_dashboard.general", "General")})`;
  }

  return localizeMedicalTerm(raw, t);
}

function fmtTime(dateStr: string) {
  return formatTime(dateStr, { hour: "2-digit", minute: "2-digit" });
}

type ProviderTranslator = (key: string, fallback: string, options?: Record<string, unknown>) => string;

function relativeLabel(dateStr: string, translate: ProviderTranslator) {
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 60) return translate("provider_sweep.minutes_ago", "{{count}}m ago", { count: mins });
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return translate("provider_sweep.hours_ago", "{{count}}h ago", { count: hrs });
  const days = Math.floor(hrs / 24);
  return days === 1
    ? translate("provider_sweep.yesterday", "Yesterday")
    : translate("provider_sweep.days_ago", "{{count}} days ago", { count: days });
}

function greetingWord(translate: ProviderTranslator) {
  const h = new Date().getHours();
  if (h < 12) return translate("provider_sweep.good_morning", "Good morning");
  if (h < 17) return translate("provider_sweep.good_afternoon", "Good afternoon");
  return translate("provider_sweep.good_evening", "Good evening");
}

function useRotating<T>(items: T[], intervalMs = 10000): T {
  const [idx, setIdx] = useState(0);
  useEffect(() => {
    if (items.length <= 1) return;
    const t = setInterval(() => setIdx((i) => (i + 1) % items.length), intervalMs);
    return () => clearInterval(t);
  }, [items.length, intervalMs]);
  return items[idx];
}

function patientName(appt: Appointment) {
  if (appt.patient?.firstName) return `${appt.patient.firstName} ${appt.patient.lastName ?? ""}`.trim();
  return appt.patientName || "Member";
}

const STATUS_COLOR: Record<string, string> = {
  confirmed:  "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300",
  pending:    "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300",
  completed:  "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300",
  cancelled:  "bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-300",
  in_progress:"bg-violet-100 text-violet-700 dark:bg-violet-900/30 dark:text-violet-300",
};

const VISIT_ICON: Record<string, React.ElementType> = {
  online: Video,
  home:   Home,
  clinic: MapPin,
};

// ── Sub-components ────────────────────────────────────────────────────────────
function StatCard({ icon: Icon, label, value, color, href }: {
  icon: React.ElementType; label: string; value: string | number;
  color: string; href?: string;
}) {
  const inner = (
    <div className={`rounded-2xl border border-border bg-card p-3.5 sm:p-4 flex items-center gap-2.5 sm:gap-3 ${href ? "hover:border-primary/40 hover:shadow-sm transition-all" : ""}`}>
      <div className={`w-9 h-9 sm:w-10 sm:h-10 rounded-xl flex items-center justify-center flex-shrink-0 ${color}`}>
        <Icon className="w-4 h-4 sm:w-5 sm:h-5" />
      </div>
      <div className="min-w-0">
        <p className="text-lg sm:text-xl font-bold text-foreground leading-none">{value}</p>
        <p className="text-xs text-muted-foreground mt-0.5 break-words">{label}</p>
      </div>
    </div>
  );
  return href ? <Link href={href}>{inner}</Link> : <div>{inner}</div>;
}

function AlertItem({ icon: Icon, color, label, desc, href }: {
  icon: React.ElementType; color: string; label: string; desc: string; href?: string;
}) {
  return (
    <div className={`flex items-start gap-3 p-3 rounded-xl border ${color} transition-all`}>
      <Icon className="w-4 h-4 flex-shrink-0 mt-0.5" />
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold">{label}</p>
        <p className="text-xs opacity-80 mt-0.5">{desc}</p>
      </div>
      {href && (
        <Link href={href}>
          <ChevronRight className="w-4 h-4 flex-shrink-0 mt-0.5 opacity-60 rtl:rotate-180" />
        </Link>
      )}
    </div>
  );
}

function AppointmentRow({ appt }: { appt: Appointment }) {
  const [, navigate] = useLocation();
  const { t, i18n } = useTranslation();
  const activeLng = (i18n.language || "en").split("-")[0];
  const VisitIcon = VISIT_ICON[appt.visitType ?? "clinic"] ?? MapPin;
  const statusCls = STATUS_COLOR[appt.status] ?? "bg-muted text-muted-foreground";
  const isVideo =
    appt.visitType === "online" &&
    ["confirmed", "approved", "rescheduled", "in_progress"].includes(appt.status);

  return (
    <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 sm:gap-3 p-3 rounded-xl bg-muted/30 border border-border hover:border-primary/30 hover:bg-muted/50 transition-all">
      <div className="flex items-start sm:items-center gap-3 flex-1 min-w-0">
        <div className="w-9 h-9 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0">
          <User className="w-4 h-4 text-primary" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-foreground break-words sm:truncate">{localizePersonName(patientName(appt), activeLng)}</p>
          <p className="text-xs text-muted-foreground break-words sm:truncate">{appt.serviceName ? localizeMedicalTerm(appt.serviceName, t) : t("provider_sweep.appointment", "Appointment")}</p>
        </div>
      </div>
      <div className="flex items-center justify-between sm:justify-end gap-2.5 pt-2 sm:pt-0 border-t sm:border-t-0 border-border/50 flex-shrink-0">
        <div className="flex sm:flex-col items-center sm:items-end gap-2 sm:gap-1 flex-wrap">
          <div className="flex items-center gap-1 text-xs text-muted-foreground">
            <Clock className="w-3 h-3" />
            {fmtTime(appt.startAt)}
          </div>
          <div className="flex items-center gap-1">
            <VisitIcon className="w-3 h-3 text-muted-foreground/60" />
            <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded-full ${statusCls}`}>
              {reportStatusLabel(t, appt.status)}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          {isVideo && (
            <Button size="sm" variant="outline" className="min-h-[38px] sm:h-7 px-3 sm:px-2 text-xs rounded-lg gap-1 border-violet-300 text-violet-700 hover:bg-violet-50 dark:border-violet-700 dark:text-violet-300" asChild data-testid={`button-join-video-${appt.id}`}>
              <Link href={`/appointments/${appt.id}#video`}>
                <Video className="w-3 h-3" /> {t("provider_dashboard.join", "Join")}
              </Link>
            </Button>
          )}
          <Button size="sm" variant="ghost" className="min-h-[38px] min-w-[38px] sm:h-7 sm:w-auto sm:min-w-0 px-2 text-xs rounded-lg" onClick={() => navigate(`/appointments/${appt.id}`)} data-testid={`button-open-appt-${appt.id}`}>
            <ChevronRight className="w-4 h-4 sm:w-3.5 sm:h-3.5 rtl:rotate-180" />
          </Button>
        </div>
      </div>
    </div>
  );
}

function QuickAction({ icon: Icon, label, href, color }: {
  icon: React.ElementType; label: string; href: string; color: string;
}) {
  return (
    <Link href={href}>
      <div className={`flex flex-col items-center gap-2 p-4 rounded-2xl border border-border bg-card hover:border-primary/40 hover:${color} hover:shadow-sm transition-all cursor-pointer`} data-testid={`quick-action-${label.toLowerCase().replace(/\s+/g, "-")}`}>
        <div className={`w-10 h-10 rounded-xl ${color} flex items-center justify-center`}>
          <Icon className="w-5 h-5" />
        </div>
        <p className="text-xs font-medium text-foreground text-center leading-tight">{label}</p>
      </div>
    </Link>
  );
}

// ── Main ──────────────────────────────────────────────────────────────────────
export default function ProviderHome() {
  const { user } = useAuth();
  const { t, i18n } = useTranslation();
  const activeLng = (i18n.language || "en").split("-")[0];
  const { format: formatAmount } = useCurrency();

  // ── Queries ──────────────────────────────────────────────────────────────
  const { data: providerProfile } = useQuery<ProviderProfile>({
    queryKey: ["/api/provider/me"],
    enabled: !!user,
  });

  const {
    data: appointments = [],
    isLoading: apptLoading,
    isError: apptError,
    error: apptErrObj,
    refetch: refetchAppts,
  } = useQuery<Appointment[]>({
    queryKey: ["/api/appointments/provider"],
    enabled: !!user,
  });

  const { data: payoutSummary } = useQuery<PayoutSummary>({
    queryKey: ["/api/provider/payout-summary"],
    enabled: !!user,
  });

  const { data: reviews = [] } = useQuery<Review[]>({
    queryKey: ["/api/reviews/provider/me"],
    enabled: !!user,
  });

  const { data: documents = [] } = useQuery<ProviderDoc[]>({
    queryKey: ["/api/provider/documents"],
    enabled: !!user,
  });

  const { data: unreadCount } = useQuery<{ count: number }>({
    queryKey: ["/api/notifications/unread-count"],
    enabled: !!user,
  });

  // ── Derived data ──────────────────────────────────────────────────────────
  const TERMINAL_STATUSES = ["cancelled", "cancelled_by_patient", "cancelled_by_provider", "rejected", "no_show", "expired"];
  const todayAppts = useMemo(
    () => appointments.filter(a => isToday(a.startAt) && !TERMINAL_STATUSES.includes(a.status)),
    [appointments]
  );
  const upcomingAppts = useMemo(() =>
    todayAppts.filter(a => ["confirmed", "pending"].includes(a.status))
      .sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime()),
    [todayAppts]
  );
  const completedToday = useMemo(() => todayAppts.filter(a => a.status === "completed"), [todayAppts]);
  const patientsThisWeek = useMemo(() => appointments.filter(a => isThisWeek(a.startAt) && a.status === "completed").length, [appointments]);
  const recentActivity = useMemo(() =>
    [...appointments].sort((a, b) => new Date(b.startAt).getTime() - new Date(a.startAt).getTime()).slice(0, 6),
    [appointments]
  );

  const avgRating = useMemo(() => {
    if (!reviews.length) return null;
    return (reviews.reduce((s, r) => s + r.rating, 0) / reviews.length).toFixed(1);
  }, [reviews]);
  const pendingReviewReplies = useMemo(() => reviews.filter(r => !r.reply).length, [reviews]);

  // 7-day cancellation trend (only over closed appointments, min 3 data points)
  const last7Stats = useMemo(() => {
    const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const recent = appointments.filter(a => new Date(a.startAt) >= cutoff);
    const closed = recent.filter(a =>
      ["completed", "cancelled", "cancelled_by_patient", "cancelled_by_provider", "rejected", "no_show", "expired"].includes(a.status)
    );
    const cancelledClosed = closed.filter(a =>
      ["cancelled", "cancelled_by_patient", "cancelled_by_provider", "rejected", "no_show", "expired"].includes(a.status)
    );
    const rate = closed.length >= 3 ? cancelledClosed.length / closed.length : 0;
    return { total: closed.length, cancelled: cancelledClosed.length, rate };
  }, [appointments]);

  // Today's cancelled/rejected count — to distinguish "no appts" vs "all cancelled"
  const cancelledTodayCount = useMemo(() =>
    appointments.filter(a =>
      isToday(a.startAt) &&
      ["cancelled", "cancelled_by_patient", "cancelled_by_provider", "rejected", "no_show", "expired"].includes(a.status)
    ).length,
    [appointments]
  );

  // Documents with issues
  const latestDocuments = getLatestDocsByType(documents);
  const flaggedDocs = getFlaggedProviderDocs(documents);
  const expiringSoon = latestDocuments.filter(d => {
    if (!d.expiryDate) return false;
    const diff = getDaysUntilDate(d.expiryDate);
    return diff !== null && diff >= 0 && diff <= 60 && normalizeProviderDocStatus(d.verificationStatus) === "approved";
  });
  const expiredDocs = flaggedDocs;
  const pendingDocs = latestDocuments.filter(d => ["pending", "under_review"].includes(normalizeProviderDocStatus(d.verificationStatus)));

  // Action required alerts
  const alerts: { icon: React.ElementType; color: string; label: string; desc: string; href?: string }[] = [];
  const nextOnlineAppt = upcomingAppts.find(
    (a) => a.visitType === "online" && ["confirmed", "approved", "rescheduled", "in_progress"].includes(a.status),
  );
  if (nextOnlineAppt) {
    alerts.push({ icon: Video, color: "border-violet-200 bg-violet-50 text-violet-800 dark:border-violet-800 dark:bg-violet-950/30 dark:text-violet-300", label: t("provider_dashboard.video_session_ready", "Video session ready"), desc: t("provider_dashboard.video_session_soon", "A video appointment is starting soon"), href: `/appointments/${nextOnlineAppt.id}#video` });
  }
  if ((unreadCount?.count ?? 0) > 0) {
    alerts.push({ icon: Bell, color: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300", label: t("provider_dashboard.unread_notifications", "{{count}} unread notification{{suffix}}", { count: unreadCount!.count, suffix: unreadCount!.count !== 1 ? "s" : "" }), desc: t("provider_dashboard.check_notifications", "Check your notification center"), href: "/notifications" });
  }
  if (pendingReviewReplies > 0) {
    alerts.push({ icon: MessageSquare, color: "border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-800 dark:bg-blue-950/30 dark:text-blue-300", label: t("provider_dashboard.reviews_waiting", "{{count}} review{{suffix}} awaiting reply", { count: pendingReviewReplies, suffix: pendingReviewReplies !== 1 ? "s" : "" }), desc: t("provider_dashboard.prompt_response", "Members appreciate a prompt response"), href: "/provider/dashboard?tab=reviews" });
  }
  if (flaggedDocs.length > 0) {
    const flaggedNames = flaggedDocs.map((d) => getProviderDocLabel(d.documentType, t)).join(", ");
    alerts.push({
      icon: AlertTriangle,
      color: "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-300",
      label: t("provider_dashboard.documents_need_attention", "{{count}} document{{suffix}} need{{verb}} attention", {
        count: flaggedDocs.length,
        suffix: flaggedDocs.length !== 1 ? "s" : "",
        verb: flaggedDocs.length === 1 ? "s" : "",
      }),
      desc: flaggedNames,
      href: `/provider/dashboard?tab=profile&section=verification&doc=${encodeURIComponent(flaggedDocs[0].documentType)}`,
    });
  }
  if (expiringSoon.length > 0) {
    alerts.push({ icon: Clock, color: "border-orange-200 bg-orange-50 text-orange-800 dark:border-orange-800 dark:bg-orange-950/30 dark:text-orange-300", label: t("provider_dashboard.documents_expiring", "{{count}} document{{suffix}} expiring soon", { count: expiringSoon.length, suffix: expiringSoon.length !== 1 ? "s" : "" }), desc: t("provider_dashboard.schedule_renewal", "Within 60 days — schedule renewal"), href: "/provider/dashboard?tab=profile&section=verification" });
  }
  if (pendingDocs.length > 0) {
    alerts.push({ icon: FileText, color: "border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-800 dark:bg-sky-950/30 dark:text-sky-300", label: t("provider_dashboard.documents_under_review", "{{count}} document{{suffix}} under review", { count: pendingDocs.length, suffix: pendingDocs.length !== 1 ? "s" : "" }), desc: t("provider_dashboard.admin_verifying", "Admin is verifying your credentials"), href: "/provider/dashboard?tab=profile&section=verification" });
  }
  if (last7Stats.rate >= 0.20 && last7Stats.total >= 3) {
    alerts.push({ icon: TrendingDown, color: "border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-700 dark:bg-rose-950/30 dark:text-rose-300", label: t("provider_dashboard.high_cancellation_rate", "High cancellation rate: {{rate}}% over the last 7 days", { rate: Math.round(last7Stats.rate * 100) }), desc: t("provider_dashboard.cancelled_recent_desc", "{{cancelled}} of {{total}} recent appointments were cancelled or not attended — consider reaching out to members", { cancelled: last7Stats.cancelled, total: last7Stats.total }), href: "/provider/dashboard?tab=analytics" });
  }

  // Rotating contextual messages
  const contextMessages = useMemo(() => {
    const msgs: string[] = [];
    if (todayAppts.length === 0 && cancelledTodayCount > 0)
      msgs.push(t("provider_dashboard.cancelled_today_context", "{{count}} appointment{{suffix}} today {{verb}} cancelled.", { count: cancelledTodayCount, suffix: cancelledTodayCount !== 1 ? "s" : "", verb: cancelledTodayCount === 1 ? "was" : "were" }));
    else if (todayAppts.length === 0) msgs.push(t("provider_dashboard.no_appointments_quiet", "No appointments scheduled today — enjoy the quiet."));
    else if (todayAppts.length === 1) msgs.push(t("provider_dashboard.one_appointment_today", "You have 1 appointment today."));
    else msgs.push(t("provider_dashboard.appointments_today_context", "You have {{count}} appointments today.", { count: todayAppts.length }));
    if (completedToday.length > 0) msgs.push(t("provider_dashboard.members_seen_today", "{{count}} member{{suffix}} seen today.", { count: completedToday.length, suffix: completedToday.length !== 1 ? "s" : "" }));
    if (patientsThisWeek > 0) msgs.push(t("provider_dashboard.members_seen_week", "{{count}} members seen this week.", { count: patientsThisWeek }));
    if (last7Stats.rate >= 0.20 && last7Stats.total >= 3) msgs.push(t("provider_dashboard.cancellation_rate_context", "Cancellation rate is {{rate}}% this week — consider reviewing your schedule.", { rate: Math.round(last7Stats.rate * 100) }));
    if (pendingReviewReplies > 0) msgs.push(t("provider_dashboard.reviews_waiting_context", "{{count}} review{{suffix}} waiting for your reply.", { count: pendingReviewReplies, suffix: pendingReviewReplies !== 1 ? "s" : "" }));
    if (expiredDocs.length > 0) msgs.push(t("provider_dashboard.expired_documents_context", "Expired documents require your attention."));
    if (alerts.length === 0) msgs.push(t("provider_dashboard.everything_good_today", "Everything looks good today."));
    return msgs.length ? msgs : [t("provider_dashboard.welcome_context", "Welcome back — your members are counting on you.")];
  }, [todayAppts, cancelledTodayCount, completedToday, patientsThisWeek, last7Stats, pendingReviewReplies, expiredDocs, alerts]);

  const currentMessage = useRotating(contextMessages, 8000);

  const providerDisplayName = user
    ? localizePersonName(`${user.firstName ?? ""} ${user.lastName ?? ""}`.trim(), activeLng)
    : t("provider_dashboard.doctor", "Doctor");

  const specialty = localizeProviderSpecialty(
    providerProfile?.specialization ?? providerProfile?.providerSubcategory ?? providerProfile?.providerCategory,
    t,
  ) || t("common.healthcare_provider", "Healthcare Provider");

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="min-h-screen flex flex-col bg-muted/20 dark:bg-[#0d0f1a]">
      <Header />
      <main className="flex-1 container mx-auto px-3 sm:px-4 py-4 sm:py-6 max-w-3xl space-y-4 sm:space-y-5 pb-12">

        {/* ── SECTION 1: Greeting Hero ── */}
        <div className="rounded-2xl bg-gradient-to-br from-primary to-indigo-600 text-primary-foreground p-4 sm:p-6 shadow-lg">
          <div className="flex items-start gap-3 sm:gap-4">
            <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-white/20 border border-white/30 flex items-center justify-center flex-shrink-0 text-lg sm:text-xl font-bold">
              {user?.firstName?.[0] ?? "P"}
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-lg sm:text-xl font-bold leading-snug" data-testid="text-provider-greeting">
                  {greetingWord((key, fallback, options) => String(t(key, fallback, options)))}, {providerProfile?.displayTitle?.endsWith(".") ? `${localizeTitle(localizeMedicalTerm(providerProfile.displayTitle, t), activeLng)} ` : ""}<bdi>{providerDisplayName}</bdi>
                </h1>
                {providerProfile?.isVerified && (
                  <Badge className="bg-white/20 text-white border-white/30 text-xs px-2 py-0.5" data-testid="badge-verified">
                    <Shield className="w-3 h-3 mr-1" /> {t("provider_dashboard.verified", "Verified")}
                  </Badge>
                )}
              </div>
              <p className="text-sm text-white/70 mt-0.5">{specialty}</p>
              {providerProfile?.clinicName && (
                <p className="text-xs text-white/60 mt-0.5 flex items-center gap-1">
                  <MapPin className="w-3 h-3" /> {localizeClinicName(providerProfile.clinicName, activeLng)}
                </p>
              )}
              <p className="text-sm text-white/90 mt-3 italic font-medium" data-testid="text-context-message">
                {currentMessage}
              </p>
            </div>
          </div>
          <div className="flex gap-2 mt-4 flex-wrap">
            <Badge className="bg-white/15 text-white border-white/20 text-xs">
              <Calendar className="w-3 h-3 mr-1" /> {t("provider_dashboard.today_count", "{{count}} today", { count: todayAppts.length })}
            </Badge>
            {avgRating && (
              <Badge className="bg-white/15 text-white border-white/20 text-xs">
                <Star className="w-3 h-3 mr-1" /> {t("provider_dashboard.rating_count", "{{rating}} rating", { rating: avgRating })}
              </Badge>
            )}
            {alerts.length > 0 && (
              <Badge className="bg-rose-400/30 text-white border-rose-300/30 text-xs">
                <AlertTriangle className="w-3 h-3 mr-1" /> {t("provider_dashboard.actions_required", "{{count}} action{{suffix}} required", { count: alerts.length, suffix: alerts.length !== 1 ? "s" : "" })}
              </Badge>
            )}
          </div>
        </div>

        {/* ── SECTION 2: Action Required ── */}
        {alerts.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center gap-2 px-1">
              <AlertTriangle className="w-4 h-4 text-amber-500" />
              <h2 className="text-sm font-bold text-foreground uppercase tracking-wide">{t("provider_dashboard.action_required", "Action Required")}</h2>
            </div>
            {alerts.map((a, i) => (
              <AlertItem key={i} {...a} />
            ))}
          </div>
        )}

        {/* ── SECTION 3: Today's Clinic ── */}
        <div className="rounded-2xl border-2 border-primary/20 bg-card shadow-sm overflow-hidden">
          <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-border bg-gradient-to-r from-primary/5 to-transparent flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center flex-shrink-0">
                <Stethoscope className="w-4 h-4 text-primary" />
              </div>
              <div className="min-w-0">
                <h2 className="text-base font-bold text-foreground">{t("provider_dashboard.todays_clinic", "Today's Clinic")}</h2>
                <p className="text-xs text-muted-foreground">
                  {formatDate(new Date(), { weekday: "long", day: "numeric", month: "long" })}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 flex-shrink-0">
              <span className="text-2xl font-bold text-primary">{todayAppts.length}</span>
               <span className="text-xs text-muted-foreground">{t("provider_dashboard.appointments_short", "appts")}</span>
            </div>
          </div>

          <div className="p-4">
            {apptLoading ? (
              <div className="space-y-2">
                {[1, 2, 3].map(i => <Skeleton key={i} className="h-16 rounded-xl" />)}
              </div>
            ) : apptError ? (
              <div className="py-8 text-center space-y-2" data-testid="error-provider-home-appointments">
                <AlertTriangle className="w-8 h-8 text-destructive/70 mx-auto" />
                <p className="text-sm font-medium text-destructive">
                  {t("dashboard.failed_load_appointments", "Failed to load appointments")}
                </p>
                {apptErrObj instanceof Error && apptErrObj.message && (
                  <p className="text-xs text-muted-foreground max-w-sm mx-auto">{apptErrObj.message}</p>
                )}
                <Button variant="outline" size="sm" onClick={() => refetchAppts()} className="mt-2 rounded-xl gap-1.5">
                  <RefreshCw className="w-3.5 h-3.5" /> {t("dashboard.retry", "Retry")}
                </Button>
              </div>
            ) : upcomingAppts.length === 0 && completedToday.length === 0 ? (
              <div className="py-8 text-center">
                {cancelledTodayCount > 0 ? (
                  <XCircle className="w-10 h-10 text-rose-400/60 mx-auto mb-2" />
                ) : (
                  <Calendar className="w-10 h-10 text-muted-foreground/30 mx-auto mb-2" />
                )}
                <p className="text-sm font-medium text-foreground">
                  {cancelledTodayCount > 0
                     ? t("provider_dashboard.cancelled_today", "{{count}} appointment{{suffix}} cancelled today", { count: cancelledTodayCount, suffix: cancelledTodayCount !== 1 ? "s" : "" })
                     : t("provider_dashboard.no_appointments_scheduled", "No appointments scheduled today")}
                </p>
                <p className="text-xs text-muted-foreground mt-1">
                  {cancelledTodayCount > 0
                     ? t("provider_dashboard.slots_open_rebook", "These slots are now open — members may rebook.")
                     : t("provider_dashboard.enjoy_day", "Enjoy the day or use this time for clinical work.")}
                </p>
                <Button className="mt-3 rounded-xl gap-2" size="sm" asChild>
                  <Link href="/provider/dashboard?tab=availability">
                     <Calendar className="w-3.5 h-3.5" /> {t("provider_dashboard.manage_schedule", "Manage Schedule")}
                  </Link>
                </Button>
              </div>
            ) : (
              <div className="space-y-4">
                {upcomingAppts.length > 0 && (
                  <div>
                    <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2 flex items-center gap-1">
                       <Clock className="w-3 h-3" /> {t("provider_dashboard.tab_upcoming", "Upcoming")} ({upcomingAppts.length})
                    </p>
                    <div className="space-y-2">
                      {upcomingAppts.map(a => <AppointmentRow key={a.id} appt={a} />)}
                    </div>
                  </div>
                )}
                {completedToday.length > 0 && (
                  <div>
                    <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2 flex items-center gap-1">
                       <CheckCircle2 className="w-3 h-3" /> {t("provider_dashboard.tab_completed", "Completed")} ({completedToday.length})
                    </p>
                    <div className="space-y-2">
                      {completedToday.slice(0, 3).map(a => <AppointmentRow key={a.id} appt={a} />)}
                    </div>
                  </div>
                )}
                <Button variant="outline" className="w-full rounded-xl gap-2 text-sm" asChild data-testid="button-view-all-appointments">
                  <Link href="/provider/dashboard?tab=upcoming">
                     {t("provider_dashboard.view_all_appointments", "View all appointments")} <ChevronRight className="w-4 h-4 rtl:rotate-180" />
                  </Link>
                </Button>
              </div>
            )}
          </div>
        </div>

        {/* ── SECTION 4: Health Snapshot ── */}
        <div>
          <h2 className="text-sm font-bold text-muted-foreground uppercase tracking-wide px-1 mb-3">
             {t("provider_dashboard.nav_practice_overview", "Practice Overview")}
          </h2>
          <div className="grid grid-cols-2 gap-3">
             <StatCard icon={Calendar} label={t("provider_dashboard.appointments_today", "Appointments today")} value={todayAppts.length} color="bg-primary/10 text-primary" />
             <StatCard icon={CheckCircle2} label={t("provider_dashboard.patients_this_week", "Members this week")} value={patientsThisWeek} color="bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400" />
             <StatCard icon={Star} label={t("provider_dashboard.average_rating", "Average rating")} value={avgRating ?? "—"} color="bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400" href="/provider/dashboard?tab=reviews" />
             <StatCard icon={MessageSquare} label={t("provider_dashboard.reviews_awaiting_reply", "Reviews awaiting reply")} value={pendingReviewReplies} color="bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400" href="/provider/dashboard?tab=reviews" />
          </div>
        </div>

        {/* ── SECTION 5: Reviews & Reputation ── */}
        {reviews.length > 0 && (
          <div className="rounded-2xl border border-border bg-card overflow-hidden">
            <div className="px-4 sm:px-5 py-3.5 border-b border-border flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-2">
                <Star className="w-4 h-4 text-amber-500 flex-shrink-0" />
                 <h2 className="text-base font-bold text-foreground">{t("provider_dashboard.reviews_reputation", "Reviews & Reputation")}</h2>
              </div>
              <div className="flex items-center gap-1.5">
                {avgRating && (
                  <span className="text-lg font-bold text-foreground">{avgRating}</span>
                )}
                <div className="flex">
                  {[1,2,3,4,5].map(n => (
                    <Star key={n} className={`w-3.5 h-3.5 ${Number(avgRating) >= n ? "text-amber-400 fill-amber-400" : "text-muted-foreground/30"}`} />
                  ))}
                </div>
                <span className="text-xs text-muted-foreground">({reviews.length})</span>
              </div>
            </div>
            <div className="p-4 space-y-3">
              {reviews.slice(0, 3).map(r => (
                <div key={r.id} className="flex items-start gap-3 p-3 rounded-xl bg-muted/30 border border-border">
                  <div className="w-8 h-8 rounded-full bg-amber-100 dark:bg-amber-900/30 flex items-center justify-center flex-shrink-0 text-amber-700 dark:text-amber-400 text-sm font-bold">
                    {r.rating}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-semibold text-foreground">{r.patientName ? localizePersonName(r.patientName, activeLng) : t("provider_sweep.member", "Member")}</p>
                    {r.comment && <p className="text-xs text-muted-foreground mt-0.5 break-words sm:line-clamp-2">{r.comment}</p>}
                    {!r.reply && (
                      <span className="inline-block mt-1 text-[10px] px-1.5 py-0.5 rounded-full bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-400 font-medium">
                         {t("provider_dashboard.awaiting_reply", "Awaiting reply")}
                      </span>
                    )}
                  </div>
                  <p className="text-[10px] text-muted-foreground/60 flex-shrink-0">{relativeLabel(r.createdAt, (key, fallback, options) => String(t(key, fallback, options)))}</p>
                </div>
              ))}
              <Button variant="outline" className="w-full rounded-xl gap-2 text-sm" asChild data-testid="button-view-reviews">
                <Link href="/provider/dashboard?tab=reviews">
                   {t("provider_dashboard.manage_reviews", "Manage reviews")} <ChevronRight className="w-4 h-4 rtl:rotate-180" />
                </Link>
              </Button>
            </div>
          </div>
        )}

        {/* ── SECTION 6: Wallet & Payouts ── */}
        <div className="rounded-2xl border border-border bg-card overflow-hidden">
          <div className="px-4 sm:px-5 py-3.5 border-b border-border flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <Wallet className="w-4 h-4 text-primary flex-shrink-0" />
               <h2 className="text-base font-bold text-foreground">{t("provider_dashboard.wallet_payouts", "Wallet & Payouts")}</h2>
            </div>
            <Button variant="ghost" size="sm" className="text-xs min-h-[36px] sm:h-7 rounded-xl gap-1" asChild>
              <Link href="/provider/earnings">
                 {t("provider_dashboard.view_earnings", "View earnings")} <ArrowRight className="w-3 h-3 rtl:rotate-180" />
              </Link>
            </Button>
          </div>
          <div className="p-4">
            {!payoutSummary ? (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {[1,2,3].map(i => <Skeleton key={i} className="h-16 rounded-xl" />)}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {[
                  { label: t("provider_dashboard.available", "Available"), value: formatAmount(payoutSummary.availableBalance), color: "text-emerald-600 dark:text-emerald-400" },
                  { label: t("provider_dashboard.pending_payouts", "Pending payouts"), value: formatAmount(payoutSummary.pendingPayouts), color: "text-amber-600 dark:text-amber-400" },
                  { label: t("provider_dashboard.reporting_lifetime_earned", "Lifetime earned"), value: formatAmount(payoutSummary.lifetimePaidEarnings), color: "text-primary" },
                ].map(({ label, value, color }) => (
                  <div key={label} className="rounded-xl bg-muted/40 p-3 text-center">
                    <p className={`text-base font-bold leading-none ${color}`}>{value}</p>
                    <p className="text-[10px] text-muted-foreground mt-1">{label}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* ── SECTION 7: Documents & Compliance ── */}
        {documents.length > 0 && (
          <div className="rounded-2xl border border-border bg-card overflow-hidden">
            <div className="px-4 sm:px-5 py-3.5 border-b border-border flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-2">
                <Shield className="w-4 h-4 text-primary flex-shrink-0" />
                 <h2 className="text-base font-bold text-foreground">{t("provider_dashboard.documents_compliance", "Documents & Compliance")}</h2>
              </div>
              {providerProfile?.isVerified && (
                <Badge className="bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800 text-xs">
                   <CheckCircle2 className="w-3 h-3 mr-1" /> {t("provider_dashboard.verified", "Verified")}
                </Badge>
              )}
            </div>
            <div className="p-4 space-y-2">
              {documents.slice(0, 4).map(doc => {
                const isExpiring = expiringSoon.some(e => e.id === doc.id);
                const documentLabel = reportDocumentTypeLabel(
                  t,
                  doc.documentType,
                  String(t(`provider_dashboard.doc_${doc.documentType}`, { defaultValue: "" }) || ""),
                );
                const documentStatus = reportStatusLabel(t, doc.verificationStatus);
                const statusColor = {
                  approved:          "text-emerald-700 dark:text-emerald-400",
                  expired:           "text-rose-700 dark:text-rose-400",
                  rejected:          "text-rose-700 dark:text-rose-400",
                  reupload_required: "text-orange-700 dark:text-orange-400",
                  pending:           "text-blue-700 dark:text-blue-400",
                  under_review:      "text-blue-700 dark:text-blue-400",
                }[doc.verificationStatus] ?? "text-muted-foreground";
                return (
                  <div key={doc.id} className="flex items-center justify-between gap-2 text-sm">
                     <span className="text-muted-foreground text-xs break-words sm:truncate">{documentLabel}</span>
                    <div className="flex items-center gap-1.5 flex-shrink-0">
                      {isExpiring && <AlertTriangle className="w-3 h-3 text-orange-500" />}
                       <span className={`text-xs font-medium capitalize ${statusColor}`}>{documentStatus}</span>
                    </div>
                  </div>
                );
              })}
              <Button variant="outline" className="w-full rounded-xl gap-2 text-sm mt-1" asChild data-testid="button-manage-docs">
                <Link href="/provider/dashboard?tab=profile&section=verification">
                   {t("provider_dashboard.manage_documents", "Manage documents")} <ChevronRight className="w-4 h-4 rtl:rotate-180" />
                </Link>
              </Button>
            </div>
          </div>
        )}

        {/* ── SECTION 8: Recent Activity ── */}
        {recentActivity.length > 0 && (
          <div className="rounded-2xl border border-border bg-card overflow-hidden">
            <div className="px-5 py-3.5 border-b border-border">
              <div className="flex items-center gap-2">
                <Activity className="w-4 h-4 text-primary" />
                 <h2 className="text-base font-bold text-foreground">{t("provider_dashboard.recent_activity", "Recent Activity")}</h2>
              </div>
            </div>
            <div className="p-4 space-y-3">
              {recentActivity.slice(0, 5).map((appt, i) => (
                <div key={appt.id} className="flex items-start gap-3">
                  <div className="flex flex-col items-center">
                    <div className={`w-2 h-2 rounded-full flex-shrink-0 mt-1 ${appt.status === "completed" ? "bg-emerald-500" : appt.status === "cancelled" ? "bg-rose-500" : "bg-primary"}`} />
                    {i < recentActivity.slice(0, 5).length - 1 && <div className="w-px flex-1 bg-border mt-1 min-h-[16px]" />}
                  </div>
                  <div className="flex-1 pb-1">
                    <p className="text-sm font-medium text-foreground">{localizePersonName(patientName(appt), activeLng)}</p>
                    <p className="text-xs text-muted-foreground">
                       {appt.serviceName ? localizeMedicalTerm(appt.serviceName, t) : t("provider_sweep.appointment", "Appointment")} · <span>{reportStatusLabel(t, appt.status)}</span>
                    </p>
                    <p className="text-[10px] text-muted-foreground/60 mt-0.5">{relativeLabel(appt.startAt, (key, fallback, options) => String(t(key, fallback, options)))}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ── SECTION 9: Quick Actions ── */}
        <div>
          <h2 className="text-sm font-bold text-muted-foreground uppercase tracking-wide px-1 mb-3">
             {t("provider_dashboard.quick_actions", "Quick Actions")}
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
             <QuickAction icon={Calendar} label={t("provider_dashboard.schedule", "Schedule")} href="/provider/dashboard?tab=calendar" color="bg-primary/10 text-primary" />
             <QuickAction icon={ClipboardList} label={t("provider_dashboard.clinical_workspace", "Clinical Workspace")} href="/provider/dashboard?tab=active" color="bg-violet-100 text-violet-700 dark:bg-violet-900/30 dark:text-violet-400" />
             <QuickAction icon={Wallet} label={t("wallet.title", "Wallet")} href="/provider/earnings" color="bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400" />
             <QuickAction icon={Star} label={t("provider_dashboard.tab_reviews", "Reviews")} href="/provider/dashboard?tab=reviews" color="bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400" />
             <QuickAction icon={FileText} label={t("provider_dashboard.nav_documents", "Documents")} href="/provider/dashboard?tab=profile&section=verification" color="bg-sky-100 text-sky-700 dark:bg-sky-900/30 dark:text-sky-400" />
             <QuickAction icon={TrendingUp} label={t("provider_dashboard.tab_analytics", "Analytics")} href="/provider/dashboard?tab=analytics" color="bg-indigo-100 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-400" />
             <QuickAction icon={Settings} label={t("provider_dashboard.set_availability", "Availability")} href="/provider/dashboard?tab=availability" color="bg-teal-100 text-teal-700 dark:bg-teal-900/30 dark:text-teal-400" />
             <QuickAction icon={User} label={t("provider_dashboard.my_profile", "Profile")} href="/provider/dashboard?tab=profile" color="bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-400" />
          </div>
        </div>

        {/* ── Full Workspace Link ── */}
        <div className="rounded-2xl border border-border bg-card p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center flex-shrink-0">
              <LayoutDashboard className="w-5 h-5 text-primary" />
            </div>
            <div>
               <p className="text-sm font-bold text-foreground">{t("provider_dashboard.full_provider_workspace", "Full Provider Workspace")}</p>
               <p className="text-xs text-muted-foreground">{t("provider_dashboard.workspace_desc", "Services, availability, earnings, analytics, KYC")}</p>
            </div>
          </div>
          <Button className="rounded-xl gap-2 flex-shrink-0 w-full sm:w-auto min-h-[44px] sm:min-h-0" asChild data-testid="button-open-full-workspace">
            <Link href="/provider/dashboard">
               {t("provider_dashboard.open", "Open")} <ArrowRight className="w-4 h-4 rtl:rotate-180" />
            </Link>
          </Button>
        </div>

      </main>
      <Footer />
    </div>
  );
}
