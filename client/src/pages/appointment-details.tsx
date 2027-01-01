import { useEffect, useMemo, useState } from "react";
import { Link, useParams, useLocation } from "wouter";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { localizeMedicalTerm } from "@/lib/medical-localization";
import { localizePersonName, localizePlace } from "@shared/display-localization";
import {
  reportLifecycleActionLabel,
  reportPaymentMethodLabel,
  reportRoleLabel,
  reportStatusLabel,
} from "@/lib/report-localization";
import { Header } from "@/components/header";
import { Footer } from "@/components/footer";
import { PageBreadcrumbs } from "@/components/page-breadcrumbs";
import { TelehealthRoom } from "@/components/video/TelehealthRoom";
import { AppointmentTimingCard } from "@/components/appointment/AppointmentTimingCard";
import { GoogleMapEmbed } from "@/components/location/GoogleMapEmbed";
import { getAppointmentDirectionsUrl } from "@/lib/directions";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Calendar as CalendarIcon,
  Clock,
  MapPin,
  Navigation,
  Video,
  Building2,
  User as UserIcon,
  AlertCircle,
  Download,
  RefreshCw,
  X,
  ExternalLink,
  Copy,
  Check,
  MessageSquare,
  History,
  CheckCircle2,
  XCircle,
  CalendarClock,
  PlayCircle,
  UserX,
  ThumbsUp,
  ThumbsDown,
  PlusCircle,
  Star,
  BookOpen,
  ShieldAlert,
  Repeat,
  StickyNote,
  Trash2,
  Pencil,
  Stethoscope,
  CalendarDays,
  CalendarPlus,
  KeyRound,
  Phone,
} from "lucide-react";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useAuth } from "@/lib/auth";
import { buildLoginRedirectUrl, getRoleHomePath } from "@/lib/navigation";
import { useToast } from "@/hooks/use-toast";
import { useCurrency, formatInCurrency, resolveBookingCurrency } from "@/lib/currency";
import { isAdminRole } from "@/lib/roles";
import { formatDate, formatDateTime } from "@/lib/datetime";
import { QK } from "@/lib/query-keys";
import {
  AppointmentActionDialog,
  type AppointmentAction,
} from "@/components/appointment/AppointmentActionDialog";
import { RescheduleProposalBanner } from "@/components/appointment/RescheduleProposalBanner";
import { PreparationPanel } from "@/components/appointment/PreparationPanel";
import { PostAppointmentSummary } from "@/components/appointment/PostAppointmentSummary";
import { HomeVisitCoverage } from "@/components/appointment/HomeVisitCoverage";
import { AppointmentTimeContext } from "@/components/appointment/AppointmentTimeContext";
import { StatusBadge } from "@/components/ui/status-badge";

/* ── ICS / Calendar helpers ────────────────────────────────────────── */
function buildGoogleCalendarUrl(appt: any): string {
  const title = encodeURIComponent(`Appointment${appt?.provider ? ` with ${appt.provider.firstName} ${appt.provider.lastName}` : ""}`);
  const start = new Date(appt?.scheduledAt ?? "");
  const durationMs = (appt?.durationMinutes ?? 60) * 60000;
  const end = new Date(start.getTime() + durationMs);
  const fmt = (d: Date) => d.toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
  const location = encodeURIComponent(
    appt?.visitType === "online" ? "Online/Video" :
    appt?.visitType === "home"   ? "Home Visit" :
    appt?.clinicAddress ?? appt?.provider?.clinicAddress ?? "Clinic"
  );
  const details = encodeURIComponent(`Golden Life appointment · ${appt?.visitType ?? ""} visit`);
  return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${title}&dates=${fmt(start)}/${fmt(end)}&details=${details}&location=${location}`;
}

function buildIcsContent(appt: any): string {
  const title = `Appointment${appt?.provider ? ` with ${appt.provider.firstName} ${appt.provider.lastName}` : ""}`;
  const start = new Date(appt?.scheduledAt ?? "");
  const durationMs = (appt?.durationMinutes ?? 60) * 60000;
  const end = new Date(start.getTime() + durationMs);
  const fmt = (d: Date) => d.toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
  const location =
    appt?.visitType === "online" ? "Online/Video" :
    appt?.visitType === "home"   ? "Home Visit" :
    appt?.clinicAddress ?? appt?.provider?.clinicAddress ?? "Clinic";
  return [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//GoldenLife//EN",
    "BEGIN:VEVENT",
    `DTSTART:${fmt(start)}`,
    `DTEND:${fmt(end)}`,
    `SUMMARY:${title}`,
    `LOCATION:${location}`,
    `DESCRIPTION:Golden Life ${appt?.visitType ?? ""} appointment`,
    `UID:${appt?.id ?? Date.now()}@goldenlife.health`,
    "END:VEVENT", "END:VCALENDAR",
  ].join("\r\n");
}

function downloadIcs(appt: any): void {
  const blob = new Blob([buildIcsContent(appt)], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `goldenlife-appointment-${appt?.id ?? "event"}.ics`;
  a.click();
  URL.revokeObjectURL(url);
}

type Appt = any;

const STATUS_VARIANT: Record<string, "default" | "secondary" | "destructive" | "outline"> = {
  pending: "secondary",
  approved: "default",
  confirmed: "default",
  in_progress: "default",
  completed: "outline",
  cancelled: "destructive",
  cancelled_by_patient: "destructive",
  cancelled_by_provider: "destructive",
  rejected: "destructive",
  rescheduled: "secondary",
  reschedule_requested: "secondary",
  reschedule_proposed: "secondary",
  no_show: "destructive",
  expired: "destructive",
};

function formatStatus(s: string) {
  return s.replace(/_/g, " ");
}

export default function AppointmentDetails() {
  const params = useParams<{ id: string }>();
  const appointmentId = params?.id ?? null;
  const [, navigate] = useLocation();
  const { t, i18n } = useTranslation();
  const activeLng = (i18n.language || "en").split("-")[0];
  const localize = (value: unknown) => localizeMedicalTerm(value, t);
  const { isAuthenticated, isLoading: authLoading, user } = useAuth();
  const { toast } = useToast();
  const { format: fmtMoney, formatConverted } = useCurrency();
  const [actionTarget, setActionTarget] = useState<AppointmentAction | null>(null);
  const [cancelDefaultSessionIds, setCancelDefaultSessionIds] = useState<string[] | undefined>(undefined);
  const openCancelDialog = (ids?: string[]) => {
    setCancelDefaultSessionIds(ids);
    setActionTarget("cancel");
  };
  const [copied, setCopied] = useState(false);
  const [disputeOpen, setDisputeOpen] = useState(false);
  const [disputeReason, setDisputeReason] = useState("");
  const [disputeDesc, setDisputeDesc] = useState("");
  const [noteContent, setNoteContent] = useState("");
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editNoteContent, setEditNoteContent] = useState("");

  // Redirect unauthenticated users — guarded by useEffect to avoid setState
  // during render (otherwise wouter's setLocation triggers a parent update).
  useEffect(() => {
    if (!authLoading && !isAuthenticated) {
      navigate(buildLoginRedirectUrl(), { replace: true });
    }
  }, [authLoading, isAuthenticated, navigate]);

  const {
    data: appt,
    isLoading,
    isError,
    error,
  } = useQuery<Appt>({
    queryKey: QK.appointment(appointmentId),
    enabled: !!appointmentId && isAuthenticated,
    retry: (failureCount, err: any) => {
      // Don't retry on 404/403
      const msg = String(err?.message ?? "");
      if (/^(404|403)/.test(msg)) return false;
      return failureCount < 2;
    },
  });

  // Audit timeline — every state-changing action on this appointment
  const { data: events, isLoading: eventsLoading } = useQuery<AppointmentEventRow[]>({
    queryKey: QK.appointmentEvents(appointmentId),
    enabled: !!appointmentId && isAuthenticated && !!appt,
  });

  const { data: invoiceBundle } = useQuery<{ documents?: Array<{ invoiceType?: string | null }> } | null>({
    queryKey: ["/api/invoices/appointment", appointmentId],
    queryFn: async () => {
      const res = await fetch(`/api/invoices/appointment/${encodeURIComponent(appointmentId!)}`, {
        credentials: "include",
      });
      if (!res.ok) return null;
      return res.json();
    },
    enabled: !!appointmentId && isAuthenticated && user?.role !== "provider" && appt?.status === "completed",
    staleTime: 60_000,
  });
  const hasPlatformFeeInvoice =
    user?.role !== "provider" &&
    Boolean(invoiceBundle?.documents?.some((d) => (d.invoiceType || "service_invoice") === "platform_fee_invoice"));

  /* ── Derived values ─────────────────────────────────────────────── */

  const providerName = useMemo(() => {
    if (!appt?.provider?.user) return t("appt_details.practitioner", "Practitioner");
    const u = appt.provider.user;
    const raw = `${u.firstName ?? ""} ${u.lastName ?? ""}`.trim();
    return raw ? localizePersonName(raw, activeLng) : (u.email || t("appt_details.practitioner", "Practitioner"));
  }, [appt, t, activeLng]);

  const serviceName =
    (appt as any)?.servicePackage?.name ||
    (appt as any)?.pricingBreakdown?.servicePackageName ||
    localize(appt?.service?.name) ||
    t("appt_details.consultation", "Consultation");

  const visitTypeLabel = (() => {
    switch (appt?.visitType) {
      case "online":
        return t("appt_details.visit_online", "Online consultation");
      case "home":
        return t("appt_details.visit_home", "Home visit");
      case "clinic":
        return t("appt_details.visit_clinic", "In-clinic visit");
      default:
        return appt?.visitType || "";
    }
  })();

  const VisitIcon =
    appt?.visitType === "online" ? Video : appt?.visitType === "home" ? MapPin : Building2;

  const prettyDate = useMemo(() => {
    if (!appt?.date) return "";
    return formatDate(`${appt.date}T12:00:00`, {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
    }) || appt.date;
  }, [appt]);

  const locationLine = useMemo(() => {
    if (!appt) return null;
    if (appt.visitType === "home") return appt.patientAddress ? localizePlace(appt.patientAddress, activeLng) : null;
    if (appt.visitType === "clinic") {
      const raw = appt.provider?.primaryServiceLocation || appt.provider?.city || null;
      return raw ? localizePlace(raw, activeLng) : null;
    }
    return null;
  }, [appt, activeLng]);

  const meetingLink = useMemo(() => {
    if (appt?.visitType !== "online" || !appointmentId) return null;
    if (typeof window === "undefined") return `/appointments/${appointmentId}`;
    return `${window.location.origin}/appointments/${appointmentId}`;
  }, [appt, appointmentId]);

  useEffect(() => {
    if (!appt || typeof window === "undefined") return;
    if (window.location.hash === "#video") {
      const el = document.getElementById("video");
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }
  }, [appt]);

  /* ── Pricing breakdown (mirrors booking-confirmation logic) ────── */
  const total = Number(appt?.totalAmount ?? 0) || 0;
  const platformFee = Number(appt?.platformFeeAmount ?? 0) || 0;
  const promoDiscount = Number(appt?.promoDiscount ?? 0) || 0;
  const packageDiscountAmount = Number(appt?.packageDiscountAmount ?? 0) || 0;
  const totalSavings = promoDiscount + packageDiscountAmount;
  const taxAmount = Number(appt?.taxAmount ?? 0) || 0;
  const serviceTaxAmount = Number(appt?.serviceTaxAmount ?? 0) || 0;
  const platformTaxAmount = Number(appt?.platformTaxAmount ?? 0) || 0;
  const serviceTaxRate = Number(appt?.serviceTaxRate ?? 0) || 0;
  const platformTaxRate = Number(appt?.platformTaxRate ?? 0) || 0;
  // All amounts on appointments are in booking currency (HUF/IRR/USD), NOT USD.
  // Admins (including Global Admin) always inspect bookings in their native currency;
  // regular viewers see their chosen display currency via formatConverted.
  const isAdminViewer = isAdminRole(user?.role);
  const bookingCurrency = resolveBookingCurrency({
    ...(appt || {}),
    displayCurrency: appt?.displayCurrency ?? (appt as any)?.payment?.displayCurrency,
  });
  const fmtAmt = (n: number) =>
    isAdminViewer ? formatInCurrency(n, bookingCurrency) : formatConverted(n, bookingCurrency);
  const lockedUsdTotal = appt?.finalTotalUsd != null ? Number(appt.finalTotalUsd) : null;
  const lockedFxRate = appt?.exchangeRateUsed != null ? Number(appt.exchangeRateUsed) : null;
  const visitFee = (() => {
    const s = appt?.service;
    if (!s) return 0;
    switch (appt?.visitType) {
      case "online":
        return Number(s.telemedicineFee ?? 0) || 0;
      case "home":
        return Number(s.homeVisitFee ?? 0) || 0;
      case "clinic":
        return Number(s.clinicFee ?? 0) || 0;
      default:
        return 0;
    }
  })();
  const baseAmount = appt?.servicePriceSnapshot != null
    ? Number(appt.servicePriceSnapshot)
    : Math.max(0, total - taxAmount - platformFee - visitFee + promoDiscount);

function disputeReasonLabel(reason: string, t: any): string {
  switch (reason) {
    case "no_show":
      return t("patient_sweep.appointment_no_show", "Provider did not show up");
    case "wrong_service":
      return t("patient_sweep.appointment_wrong_service", "Wrong or incomplete service");
    case "refund_requested":
      return t("patient_sweep.appointment_refund_requested", "Refund requested");
    case "technical_issue":
      return t("patient_sweep.appointment_technical_issue", "Technical issue (video call)");
    case "other":
      return t("patient_sweep.appointment_other", "Other");
    default:
      return reason;
  }
}

  // Dispute status for this appointment
  const { data: apptDisputeData } = useQuery<{ dispute: any | null }>({
    queryKey: ["/api/disputes/appointment", appointmentId],
    queryFn: () => apiRequest("GET", `/api/disputes/appointment/${appointmentId}`).then((r) => r.json()),
    enabled: !!appointmentId && !!user,
  });
  const activeDispute = apptDisputeData?.dispute ?? null;
  const hasActiveDispute = !!activeDispute;
  const isDisputePending = activeDispute && ["open", "under_review"].includes(activeDispute.status);

  const CANCELLABLE_STATUSES = [
    "pending",
    "approved",
    "confirmed",
    "rescheduled",
    "reschedule_proposed",
  ];
  const seriesAppointments: any[] = Array.isArray((appt as any)?.seriesAppointments)
    ? (appt as any).seriesAppointments
    : [];
  const isMultiSession = seriesAppointments.length > 1;
  const cancellableSeriesSessions = seriesAppointments.filter((s) =>
    CANCELLABLE_STATUSES.includes(String(s.status)),
  );
  const canCancel = appt && CANCELLABLE_STATUSES.includes(appt.status);
  const canCancelAny = isMultiSession ? cancellableSeriesSessions.length > 0 : Boolean(canCancel);
  const canReschedule =
    appt && ["pending", "approved", "confirmed", "rescheduled"].includes(appt.status);
  const canRebook = appt && ["completed", "cancelled", "cancelled_by_patient", "cancelled_by_provider", "expired"].includes(appt.status);
  const canDispute =
    appt &&
    (user?.role === "patient" || ["admin", "global_admin"].includes(user?.role as string)) &&
    ["completed", "cancelled", "cancelled_by_provider"].includes(appt.status) &&
    !hasActiveDispute;
  const isProvider = user?.role === "provider";

  // Patient notes (only visible to provider)
  const { data: patientNotes = [] } = useQuery<any[]>({
    queryKey: QK.patientNotes(appt?.patientId),
    enabled: isProvider && !!appt?.patientId,
  });

  // Patient's prescriptions for this appointment (Section C — shown to patient on completed appts)
  const { data: patientRxList = [] } = useQuery<any[]>({
    queryKey: ["/api/prescriptions/patient", appt?.patientId],
    queryFn: () =>
      apiRequest("GET", `/api/prescriptions/patient/${appt?.patientId}`).then((r) => r.json()),
    enabled: !isProvider && !!appt?.patientId && appt?.status === "completed",
  });
  const appointmentRx = patientRxList.filter((rx: any) => rx.appointment_id === appointmentId);

  const disputeMut = useMutation({
    mutationFn: (payload: any) => apiRequest("POST", "/api/disputes", payload),
    onSuccess: () => {
      toast({
        title: t("appt_details.dispute_filed", { defaultValue: "Dispute filed" }),
        description: t("appt_details.dispute_filed_desc", { defaultValue: "We will review it and get back to you." }),
      });
      setDisputeOpen(false);
      setDisputeReason("");
      setDisputeDesc("");
      queryClient.invalidateQueries({ queryKey: ["/api/disputes/appointment", appointmentId] });
      queryClient.invalidateQueries({ queryKey: ["/api/admin/disputes"] });
    },
    onError: (e: any) => toast({
      title: t("appt_details.dispute_failed", { defaultValue: "Failed to file dispute" }),
      description: e?.message,
      variant: "destructive",
    }),
  });

  const addNoteMut = useMutation({
    mutationFn: (payload: any) => apiRequest("POST", "/api/provider/patient-notes", payload),
    onSuccess: () => {
      toast({ title: t("appt_details.note_saved", { defaultValue: "Note saved" }) });
      setNoteContent("");
      queryClient.invalidateQueries({ queryKey: QK.patientNotes(appt?.patientId) });
    },
    onError: () => toast({ title: t("appt_details.note_save_failed", { defaultValue: "Failed to save note" }), variant: "destructive" }),
  });

  const editNoteMut = useMutation({
    mutationFn: ({ id, content }: { id: string; content: string }) =>
      apiRequest("PATCH", `/api/provider/patient-notes/${id}`, { content }),
    onSuccess: () => {
      toast({ title: t("appt_details.note_updated", { defaultValue: "Note updated" }) });
      setEditingNoteId(null);
      queryClient.invalidateQueries({ queryKey: QK.patientNotes(appt?.patientId) });
    },
  });

  const deleteNoteMut = useMutation({
    mutationFn: (id: string) => apiRequest("DELETE", `/api/provider/patient-notes/${id}`),
    onSuccess: () => {
      toast({ title: t("appt_details.note_deleted", { defaultValue: "Note deleted" }) });
      queryClient.invalidateQueries({ queryKey: QK.patientNotes(appt?.patientId) });
    },
  });

  /* ── Render guards ──────────────────────────────────────────────── */

  if (!appointmentId) {
    return (
      <DetailsShell>
        <ErrorState
          title={t("appt_details.invalid_id", "Invalid appointment")}
          description={t("appt_details.invalid_id_desc", "No appointment id was provided.")}
        />
      </DetailsShell>
    );
  }

  if (authLoading || isLoading) {
    return (
      <DetailsShell>
        <Card>
          <CardHeader>
            <Skeleton className="h-6 w-2/3" />
            <Skeleton className="h-4 w-1/3 mt-2" />
          </CardHeader>
          <CardContent className="space-y-3">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-5/6" />
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-4 w-2/3" />
          </CardContent>
        </Card>
      </DetailsShell>
    );
  }

  if (!isAuthenticated) {
    return null;
  }

  if (isError || !appt) {
    const msg = String((error as any)?.message ?? "");
    const notFound = /^404/.test(msg);
    return (
      <DetailsShell>
        <ErrorState
          title={
            notFound
              ? t("appt_details.not_found", "Appointment not found")
              : t("appt_details.load_failed", "Could not load appointment")
          }
          description={
            notFound
              ? t(
                  "appt_details.not_found_desc",
                  "We couldn't find this appointment. It may have been removed or you may not have access to it.",
                )
              : msg || t("appt_details.load_failed_desc", "Please try again in a moment.")
          }
        />
      </DetailsShell>
    );
  }

  /* ── Main render ───────────────────────────────────────────────── */

  const hasActiveVideoCall =
    (Boolean(meetingLink) || appt.visitType === "online") &&
    ["confirmed", "approved", "rescheduled", "in_progress"].includes(appt.status);

  return (
    <DetailsShell>
      <Card className="rounded-2xl border border-border/80 bg-card shadow-sm" data-testid="card-appointment-details">
        <CardHeader>
          <div className="flex items-start justify-between gap-4 flex-wrap">
            <div className="space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <CardTitle className="text-2xl" data-testid="text-service-name">
                  {serviceName}
                </CardTitle>
                {appt.appointmentNumber && (
                  <span
                    className="text-xs font-mono font-semibold text-primary bg-primary/10 px-2 py-1 rounded"
                    data-testid="text-appointment-number"
                  >
                    {appt.appointmentNumber}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <UserIcon className="h-4 w-4" />
                <span data-testid="text-provider-name">{providerName}</span>
              </div>
            </div>
            <div className="flex flex-col items-end gap-1">
              <Badge
                variant={STATUS_VARIANT[appt.status] || "secondary"}
                className="capitalize"
                data-testid="badge-status"
              >
                {reportStatusLabel(t, appt.status, formatStatus(appt.status))}
              </Badge>
              <AppointmentTimeContext
                date={appt.date}
                startTime={appt.startTime}
                startAtUtc={(appt as any).startAt}
                status={appt.status}
                className="text-xs text-muted-foreground"
              />
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {/* ── Reschedule proposal banner (patient-only, shown when provider proposed a new time) ── */}
          {appt.status === "reschedule_proposed" && user?.role === "patient" && (
            <RescheduleProposalBanner
              appointmentId={appointmentId!}
              appointmentNumber={appt.appointmentNumber}
              invalidateKeys={[[...QK.appointment(appointmentId)]]}
              onSettled={() => queryClient.invalidateQueries({ queryKey: QK.appointment(appointmentId) })}
            />
          )}

          {/* ── Dispute status banner (shown whenever a dispute exists for this appointment) ── */}
          {activeDispute && (
            <div
              className={`rounded-lg border p-4 space-y-2.5 transition-all ${
                ["resolved", "closed"].includes(activeDispute.status)
                  ? "border-emerald-200 bg-emerald-50/70 dark:border-emerald-850 dark:bg-emerald-950/25"
                  : "border-amber-300 bg-amber-50/80 dark:border-amber-700 dark:bg-amber-950/30"
              }`}
              data-testid="banner-dispute-status"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ShieldAlert
                    className={`h-5 w-5 ${
                      ["resolved", "closed"].includes(activeDispute.status)
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-amber-600 dark:text-amber-400"
                    }`}
                  />
                  <span className="font-semibold text-sm">
                    {["resolved", "closed"].includes(activeDispute.status)
                      ? t("appt_details.dispute_resolved_title", "Dispute Resolved")
                      : t("appt_details.dispute_in_review_title", "Dispute Filed & Under Review")}
                  </span>
                </div>
                <Badge
                  variant="outline"
                  className={
                    activeDispute.status === "open"
                      ? "border-amber-400 bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300 font-medium"
                      : activeDispute.status === "under_review"
                      ? "border-blue-400 bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-300 font-medium"
                      : "border-emerald-400 bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300 font-medium"
                  }
                  data-testid="badge-dispute-current-status"
                >
                  {activeDispute.status === "open"
                    ? t("appt_details.dispute_status_open", "Open / Pending")
                    : activeDispute.status === "under_review"
                    ? t("appt_details.dispute_status_under_review", "Under Review")
                    : t("appt_details.dispute_status_resolved", "Resolved")}
                </Badge>
              </div>

              <div className="text-xs space-y-1.5 text-muted-foreground">
                <div className="flex items-center gap-1.5">
                  <span className="font-medium text-foreground">{t("patient_sweep.appointment_reason", "Reason")}:</span>
                  <span className="text-foreground">{disputeReasonLabel(activeDispute.reason, t)}</span>
                </div>
                {activeDispute.description && (
                  <div>
                    <span className="font-medium text-foreground">{t("appt_details.details", "Details")}: </span>
                    <span className="italic text-foreground/90">"{activeDispute.description}"</span>
                  </div>
                )}
                {(activeDispute.createdAt || activeDispute.created_at) && (
                  <div>
                    <span className="font-medium text-foreground">{t("appt_details.filed_on", "Filed on")}: </span>
                    <span>{formatDateTime(activeDispute.createdAt || activeDispute.created_at)}</span>
                  </div>
                )}
                {activeDispute.resolution && (
                  <div className="pt-2 border-t border-border/50 text-foreground">
                    <span className="font-semibold text-emerald-700 dark:text-emerald-400">{t("appt_details.admin_resolution", "Admin Resolution")}: </span>
                    <span>{activeDispute.resolution}</span>
                  </div>
                )}
                {(activeDispute.refund_issued || Number(activeDispute.refund_amount || 0) > 0) && (
                  <div className="pt-1 text-emerald-700 dark:text-emerald-400 font-medium flex items-center gap-1.5">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>
                      {t("appt_details.refund_processed", "Refund processed")}: ${Number(activeDispute.refund_amount || 0).toFixed(2)} USD
                      {activeDispute.refund_destination ? ` via ${activeDispute.refund_destination}` : ""}
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ── Sign-off code banner (patient-only, shown when session is in progress) ── */}
          {appt.status === "in_progress" && user?.role === "patient" && (appt as any).signOffCode && (
            <div
              className="flex items-start gap-3 rounded-lg border-2 border-amber-400 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-600 p-4"
              data-testid="banner-sign-off-code"
            >
              <KeyRound className="h-5 w-5 text-amber-600 dark:text-amber-400 mt-0.5 shrink-0" />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-amber-800 dark:text-amber-200">
                  {t("appt_details.sign_off_title", "Your session sign-off code")}
                </p>
                <p
                  className="text-3xl font-mono font-bold tracking-[0.3em] text-amber-700 dark:text-amber-300"
                  data-testid="text-sign-off-code"
                >
                  {(appt as any).signOffCode}
                </p>
                <p className="text-xs text-amber-700 dark:text-amber-400">
                  {t("appt_details.sign_off_hint", "Share this code with your provider at the end of the session so they can mark it as complete.")}
                </p>
              </div>
            </div>
          )}

          {/* ── Preparation checklist (patient only, confirmed/pending within 48h) ── */}
          {!isProvider && ["pending", "confirmed"].includes(appt.status) && (
            <PreparationPanel
              visitType={appt.visitType ?? "online"}
              appointmentDate={appt.date}
              startTime={appt.startTime}
              startAtUtc={(appt as any).startAt}
              providerName={providerName}
              patientAddress={(appt as any).patientAddress}
              meetingLink={meetingLink ?? null}
              paymentStatus={(appt as any).payment?.status ?? null}
              hasNotes={!!appt.notes}
            />
          )}

          {/* ── Schedule ── */}
          <div className="grid sm:grid-cols-2 gap-3">
            <DetailRow
              icon={CalendarIcon}
              label={t("appt_details.date", "Date")}
              value={prettyDate}
              testId="row-date"
            />
            <DetailRow
              icon={Clock}
              label={t("appt_details.time", "Time")}
              value={`${appt.startTime} – ${appt.endTime}${(appt as any).providerTimezone ? ` (${(appt as any).providerTimezone.split("/").pop()?.replace(/_/g, " ") ?? (appt as any).providerTimezone})` : ""}`}
              testId="row-time"
            />
            <DetailRow
              icon={VisitIcon}
              label={t("appt_details.visit_type", "Visit type")}
              value={visitTypeLabel}
              testId="row-visit-type"
            />
            {appt.notes && (
              <DetailRow
                icon={MessageSquare}
                label={t("appt_details.notes", "Notes")}
                value={appt.notes}
                testId="row-notes"
              />
            )}
          </div>

          {/* ── Appointment Timing Card ── */}
          <AppointmentTimingCard
            date={appt.date}
            startTime={appt.startTime}
            endTime={appt.endTime}
            startAtUtc={(appt as any).startAt}
            status={appt.status}
          />

          <Separator />

          {/* ── Location / meeting link ── */}
          {locationLine && (
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <DetailRow
                  icon={MapPin}
                  label={t("appt_details.address", "Address")}
                  value={locationLine}
                  testId="row-address"
                />
              </div>
              {(() => {
                const directionsUrl = getAppointmentDirectionsUrl(appt);
                if (!directionsUrl) return null;
                return (
                  <Button
                    size="sm"
                    variant="outline"
                    className="gap-1.5 shrink-0 self-center"
                    asChild
                    data-testid="button-directions-details"
                  >
                    <a href={directionsUrl} target="_blank" rel="noopener noreferrer">
                      <Navigation className="h-3.5 w-3.5" />
                      {t("provider.get_directions", "Get Directions")}
                    </a>
                  </Button>
                );
              })()}
            </div>
          )}
          {/* ── Home visit coverage info ── */}
          {appt.visitType === "home" && (
            <HomeVisitCoverage
              patientAddress={(appt as any).patientAddress}
              providerCity={(appt as any).provider?.city}
              homeVisitRadiusKm={(appt as any).provider?.homeVisitRadiusKm}
              distanceKm={(appt as any).distanceKm}
            />
          )}
          {/* ── Embedded Google Map for home & clinic visits ── */}
          {(appt.visitType === "home" || appt.visitType === "clinic") && (
            <GoogleMapEmbed
              latitude={
                appt.visitType === "home"
                  ? (appt as any).patientLatitude
                  : (appt as any).provider?.latitude
              }
              longitude={
                appt.visitType === "home"
                  ? (appt as any).patientLongitude
                  : (appt as any).provider?.longitude
              }
              address={
                appt.visitType === "home"
                  ? (appt as any).patientAddress
                  : (appt as any).provider?.primaryServiceLocation || (appt as any).provider?.city
              }
              title={
                appt.visitType === "clinic"
                  ? t("appt_details.clinic_location", "Clinic location")
                  : t("appt_details.visit_location", "Visit location")
              }
              height={220}
              showFallbackAddress={false}
              showDirections={false}
              data-testid="appointment-details-map"
            />
          )}

          {(meetingLink || appt.visitType === "online") && appt && ["confirmed", "approved", "rescheduled", "in_progress"].includes(appt.status) && (
            <div id="video" className="py-2 -mx-2 sm:mx-0 scroll-mt-20" data-testid="section-telehealth-room">
              <TelehealthRoom
                appointmentId={appointmentId!}
                providerName={providerName || undefined}
                patientName={
                  [(appt as any).patient?.firstName, (appt as any).patient?.lastName]
                    .filter(Boolean)
                    .join(" ")
                    .trim() || undefined
                }
                scheduledAt={(appt as any).scheduledAt ?? (appt as any).startTime ?? undefined}
              />
            </div>
          )}
          {meetingLink && appt && !["confirmed", "approved", "rescheduled", "in_progress"].includes(appt.status) && (
            <DetailRow
              icon={Video}
              label={t("appt_details.meeting_link", "Video consultation")}
              testId="row-meeting-link"
              value={
                <span className="text-sm text-muted-foreground">
                  {["completed", "cancelled", "rejected", "expired", "no_show"].includes(appt.status)
                    ? t("telehealth.session_ended", "Video session is no longer active for this appointment.")
                    : t("telehealth.available_when_confirmed", "Video room will open here once the appointment is confirmed.")}
                </span>
              }
            />
          )}

          {(locationLine || meetingLink) && <Separator />}

          {/* ── Pricing ── */}
          {total > 0 && (
            <div className="space-y-2" data-testid="section-pricing">
              <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">
                {t("appt_details.pricing", "Pricing")}
              </h3>
              <PriceRow label={t("appt_details.base_amount", "Base price")} value={fmtAmt(baseAmount)} />
              {visitFee > 0 && (
                <PriceRow
                  label={t("appt_details.visit_fee", "Visit fee")}
                  value={fmtAmt(visitFee)}
                />
              )}
              {platformFee > 0 && (
                <PriceRow
                  label={t("appt_details.platform_fee", "Platform fee")}
                  value={fmtAmt(platformFee)}
                />
              )}
              {promoDiscount > 0 && (
                <PriceRow
                  label={appt?.promoCode ? t("appt_details.promo_code_label", { code: appt.promoCode, defaultValue: "Promo ({{code}})" }) : t("appt_details.promo_discount", "Promo discount")}
                  value={`− ${fmtAmt(promoDiscount)}`}
                  className="text-emerald-600 dark:text-emerald-400 font-medium"
                />
              )}
              {packageDiscountAmount > 0 && (
                <PriceRow
                  label={t("appt_details.member_discount", "Member discount")}
                  value={`− ${fmtAmt(packageDiscountAmount)}`}
                  className="text-emerald-600 dark:text-emerald-400 font-medium"
                />
              )}
              <PriceRow
                label={t("appt_details.service_tax_rate", "Service tax ({{rate}}%)", { rate: serviceTaxRate })}
                value={fmtAmt(serviceTaxAmount)}
              />
              <PriceRow
                label={t("appt_details.platform_tax_rate", "Platform tax ({{rate}}%)", { rate: platformTaxRate })}
                value={fmtAmt(platformTaxAmount)}
              />
              <PriceRow label={t("appt_details.total_tax", "Total tax")} value={fmtAmt(taxAmount)} />
              <Separator className="my-1" />
              <PriceRow
                label={t("appt_details.total", "Total")}
                value={fmtAmt(total)}
                bold
                testId="row-total"
              />
              {bookingCurrency !== "USD" && lockedUsdTotal != null && Number.isFinite(lockedUsdTotal) && (
                <div className="flex items-center justify-between text-xs text-muted-foreground pt-0.5" data-testid="row-locked-usd-snapshot">
                  <span>{t("appt_details.locked_usd_snapshot", "USD snapshot")}</span>
                  <span className="tabular-nums">
                    ≈ {formatInCurrency(lockedUsdTotal, "USD")}
                    {lockedFxRate && lockedFxRate > 0 ? ` (@ ${lockedFxRate})` : ""}
                  </span>
                </div>
              )}
              {totalSavings > 0 && (
                <div className="flex items-center justify-between bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 rounded-xl px-3.5 py-2.5 mt-3" data-testid="banner-total-savings">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span className="text-emerald-800 dark:text-emerald-300 font-semibold text-sm">{t("patient_sweep.appointment_saved", "You saved on this booking")}</span>
                  </div>
                  <span className="text-emerald-700 dark:text-emerald-300 font-bold text-sm tabular-nums">{fmtAmt(totalSavings)}</span>
                </div>
              )}
            </div>
          )}

          {/* ── Actions ── */}
          <div id="actions" className="flex flex-wrap gap-2 pt-2 scroll-mt-20">
            {canReschedule && (
              <Button
                variant="outline"
                className="min-h-[40px] whitespace-nowrap"
                onClick={() => setActionTarget("reschedule")}
                data-testid="button-reschedule"
              >
                <RefreshCw className="h-4 w-4 me-2 shrink-0" />
                {t("appt_details.reschedule", "Reschedule")}
              </Button>
            )}
            {canCancelAny && (
              <Button
                variant="ghost"
                className="min-h-[40px] text-destructive hover:text-destructive whitespace-nowrap"
                onClick={() => openCancelDialog(isMultiSession ? (canCancel ? [appt.id] : cancellableSeriesSessions.map((s) => s.id)) : [appt.id])}
                data-testid="button-cancel"
              >
                <X className="h-4 w-4 me-2 shrink-0" />
                {isMultiSession
                  ? t("appt_details.cancel_sessions", "Cancel session(s)")
                  : t("appt_details.cancel", "Cancel")}
              </Button>
            )}
            {appt.status === "completed" && !appt.hasReview && (
              <Button
                variant="outline"
                className="min-h-[40px] whitespace-nowrap"
                asChild
                data-testid="button-leave-review"
              >
                <Link href={`/review/${appt.id}`}>
                  <Star className="h-4 w-4 me-2 fill-yellow-400 text-yellow-400 shrink-0" />
                  {t("appt_details.leave_review", "Leave review")}
                </Link>
              </Button>
            )}
            {appt.status === "completed" && appt.hasReview && (
              <Button
                variant="outline"
                className="min-h-[40px] whitespace-nowrap"
                disabled
                data-testid="button-already-reviewed"
              >
                <Star className="h-4 w-4 me-2 fill-yellow-400 text-yellow-400 shrink-0" />
                {t("appt_details.review_submitted", "Review submitted")}
              </Button>
            )}
            {appt.status === "completed" && (
              <Button
                variant="outline"
                data-testid="button-download-invoice"
                onClick={async () => {
                  try {
                    const url = `/api/invoices/by-appointment/${encodeURIComponent(appt.id)}/download?type=service_invoice&lang=${encodeURIComponent(activeLng)}`;
                    const res = await fetch(url, { credentials: "include" });
                    if (!res.ok) {
                      const err = await res.json().catch(() => ({}));
                      throw new Error(err?.message || "Failed to download invoice");
                    }
                    const blob = await res.blob();
                    const cd = res.headers.get("content-disposition") || "";
                    const match = cd.match(/filename=([^;\s]+)/i);
                    const filename = match ? match[1].replace(/["']/g, "") : `invoice-${appt.id.slice(0, 8)}.pdf`;
                    const blobUrl = URL.createObjectURL(blob);
                    const link = document.createElement("a");
                    link.href = blobUrl;
                    link.download = filename;
                    document.body.appendChild(link);
                    link.click();
                    link.remove();
                    URL.revokeObjectURL(blobUrl);
                  } catch (e: any) {
                    toast({
                      title: t("booking_confirmation.download_failed", "Download failed"),
                      description: e?.message || t("common.try_again", "Please try again."),
                      variant: "destructive",
                    });
                  }
                }}
              >
                <Download className="h-4 w-4 me-2" />
                {t("appt_details.download_invoice", "Download invoice")}
              </Button>
            )}
            {appt.status === "completed" && hasPlatformFeeInvoice && (
              <Button
                variant="outline"
                data-testid="button-download-platform-invoice"
                onClick={async () => {
                  try {
                    const url = `/api/invoices/by-appointment/${encodeURIComponent(appt.id)}/download?type=platform_fee_invoice&lang=${encodeURIComponent(activeLng)}`;
                    const res = await fetch(url, { credentials: "include" });
                    if (!res.ok) {
                      const err = await res.json().catch(() => ({}));
                      throw new Error(err?.message || "Failed to download platform fee invoice");
                    }
                    const blob = await res.blob();
                    const cd = res.headers.get("content-disposition") || "";
                    const match = cd.match(/filename=([^;\s]+)/i);
                    const filename = match ? match[1].replace(/["']/g, "") : `platform-fee-invoice-${appt.id.slice(0, 8)}.pdf`;
                    const blobUrl = URL.createObjectURL(blob);
                    const link = document.createElement("a");
                    link.href = blobUrl;
                    link.download = filename;
                    document.body.appendChild(link);
                    link.click();
                    link.remove();
                    URL.revokeObjectURL(blobUrl);
                  } catch (e: any) {
                    toast({
                      title: t("booking_confirmation.download_failed", "Download failed"),
                      description: e?.message || t("common.try_again", "Please try again."),
                      variant: "destructive",
                    });
                  }
                }}
              >
                <Download className="h-4 w-4 me-2" />
                {t("split_invoice.type_platform_fee", "Platform Fee Invoice")}
              </Button>
            )}
            {canRebook && appt.providerId && appt.serviceId && (
              <Button
                variant="outline"
                asChild
                data-testid="button-rebook"
              >
                <Link href={`/book?providerId=${appt.providerId}&serviceId=${appt.serviceId}`}>
                  <Repeat className="h-4 w-4 me-2" />
                  {t("appt_details.book_again", { defaultValue: "Book again" })}
                </Link>
              </Button>
            )}
            {canDispute && (
              <Button
                variant="ghost"
                className="text-amber-600 hover:text-amber-700"
                onClick={() => setDisputeOpen(true)}
                data-testid="button-file-dispute"
              >
                <ShieldAlert className="h-4 w-4 me-2" />
                {t("patient_sweep.appointment_file_dispute", { defaultValue: "File a dispute" })}
              </Button>
            )}
            {hasActiveDispute && (
              <Badge
                variant="outline"
                className={`py-1.5 px-3 flex items-center gap-1.5 text-xs font-medium ${
                  ["resolved", "closed"].includes(activeDispute.status)
                    ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
                    : "border-amber-300 bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                }`}
                data-testid="badge-dispute-status-indicator"
              >
                <ShieldAlert className="h-3.5 w-3.5" />
                {["resolved", "closed"].includes(activeDispute.status)
                  ? t("appt_details.dispute_resolved", "Dispute resolved")
                  : t("appt_details.dispute_in_progress", "Dispute in progress")}
              </Badge>
            )}
            {/* ── Calendar export (upcoming/confirmed/approved appts) ── */}
            {appt?.scheduledAt && ["approved","confirmed","pending"].includes(appt.status) && (
              <>
                <a
                  href={buildGoogleCalendarUrl(appt)}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => {
                    apiRequest("POST", "/api/analytics/track", {
                      event: "calendar_exported",
                      properties: { method: "google", appointmentId: appt.id },
                    }).catch(() => {});
                  }}
                >
                  <Button variant="outline" size="sm" data-testid="button-add-google-cal">
                    <CalendarPlus className="h-4 w-4 me-2" />
                    {t("appt_details.google_calendar", { defaultValue: "Google Calendar" })}
                  </Button>
                </a>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    downloadIcs(appt);
                    apiRequest("POST", "/api/analytics/track", {
                      event: "calendar_exported",
                      properties: { method: "ics", appointmentId: appt.id },
                    }).catch(() => {});
                  }}
                  data-testid="button-download-ics"
                >
                  <Download className="h-4 w-4 me-2" />
                  {t("appt_details.download_ics", { defaultValue: "Download .ics" })}
                </Button>
              </>
            )}
          </div>
        </CardContent>
      </Card>

      {/* ── Multi-session series list ── */}
      {isMultiSession && (
        <Card className="mt-6 rounded-2xl border border-border/80 bg-card shadow-sm" data-testid="card-series-sessions">
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <CardTitle className="text-base flex items-center gap-2">
                  <CalendarDays className="h-4 w-4 text-primary shrink-0" />
                  {t("appt_details.booked_sessions_series", "Booked sessions ({{count}})", {
                    count: seriesAppointments.length,
                  })}
                </CardTitle>
                {!isProvider && (appt as any)?.seriesSummary && Number((appt as any).seriesSummary.alreadyRefundedLocal || 0) > 0 && (
                  <p className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">
                    {t("appt_details.series_refunded_summary", "Total refunded across series: {{amount}}", {
                      amount: fmtAmt(Number((appt as any).seriesSummary.alreadyRefundedLocal)),
                    })}
                  </p>
                )}
              </div>
              {cancellableSeriesSessions.length > 1 && (
                <Button
                  size="sm"
                  variant="outline"
                  className="text-destructive border-destructive/30 hover:bg-destructive/10"
                  onClick={() => openCancelDialog(cancellableSeriesSessions.map((s) => s.id))}
                  data-testid="button-cancel-multiple-sessions"
                >
                  <X className="h-3.5 w-3.5 me-1.5" />
                  {t("appt_details.cancel_multiple_all", "Cancel multiple / all")}
                </Button>
              )}
            </div>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {seriesAppointments.map((sess: any) => {
              const sessPrettyDate =
                formatDate(`${sess.date}T12:00:00`, {
                  weekday: "short",
                  year: "numeric",
                  month: "short",
                  day: "numeric",
                }) || sess.date;
              const sessCancellable = CANCELLABLE_STATUSES.includes(String(sess.status));
              const sessRefundedAmt = Number(sess.refundAmount ?? 0);
              return (
                <div
                  key={sess.id}
                  className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border p-3 ${
                    sess.isCurrent
                      ? "border-primary/40 bg-primary/5"
                      : "border-border/80 bg-muted/20"
                  }`}
                  data-testid={`series-session-item-${sess.sessionIndex}`}
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-sm">
                        {t("appt_action.session_n", "Session {{number}}", { number: sess.sessionIndex })}
                      </span>
                      {sess.isCurrent && (
                        <Badge variant="outline" className="text-[10px] h-5 border-primary/40 text-primary">
                          {t("appt_action.current_badge", "Current")}
                        </Badge>
                      )}
                      {sess.appointmentNumber && (
                        <span className="text-xs font-mono text-muted-foreground bg-muted px-1.5 py-0.5 rounded">
                          {sess.appointmentNumber}
                        </span>
                      )}
                      <Badge
                        variant={STATUS_VARIANT[sess.status] || "secondary"}
                        className="capitalize text-[11px]"
                      >
                        {reportStatusLabel(t, sess.status, formatStatus(String(sess.status)))}
                      </Badge>
                      <StatusBadge
                        status={sess.paymentStatus || (appt as any)?.payment?.status || "pending"}
                        domain="payment"
                        className="text-[11px]"
                        data-testid={`series-session-payment-badge-${sess.sessionIndex}`}
                      />
                      {(sess.paymentMethod || (appt as any)?.payment?.paymentMethod) && (
                        <span className="text-xs text-muted-foreground capitalize">
                          {reportPaymentMethodLabel(
                            t,
                            String(sess.paymentMethod || (appt as any)?.payment?.paymentMethod),
                          )}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs sm:text-sm text-muted-foreground">
                      <span className="inline-flex items-center gap-1.5">
                        <CalendarIcon className="h-3.5 w-3.5 shrink-0" />
                        {sessPrettyDate}
                      </span>
                      <span className="inline-flex items-center gap-1.5 tabular-nums">
                        <Clock className="h-3.5 w-3.5 shrink-0" />
                        {sess.startTime}{sess.endTime ? ` – ${sess.endTime}` : ""}
                      </span>
                      {!isProvider && typeof sess.shareLocal === "number" && sess.shareLocal > 0 && (
                        <span className="tabular-nums font-medium text-foreground">
                          {fmtAmt(sess.shareLocal)}
                        </span>
                      )}
                    </div>
                    {!isProvider && sess.refundStatus === "processed" && sessRefundedAmt > 0 && (
                      <div className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">
                        {t("appt_details.session_refunded", "Refunded: {{amount}}", {
                          amount: fmtAmt(sessRefundedAmt),
                        })}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {!sess.isCurrent && (
                      <Button asChild size="sm" variant="outline" className="h-8 px-2.5 text-xs">
                        <Link href={`/appointments/${sess.id}`}>
                          {t("appt_details.view_session", "Open")}
                        </Link>
                      </Button>
                    )}
                    {sessCancellable && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-8 px-2.5 text-xs text-destructive hover:text-destructive hover:bg-destructive/10"
                        onClick={() => openCancelDialog([sess.id])}
                        data-testid={`button-cancel-series-session-${sess.sessionIndex}`}
                      >
                        <X className="h-3.5 w-3.5 me-1" />
                        {t("appt_details.cancel", "Cancel")}
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}

      {/* ── Post-appointment summary (patient-only, completed) ── */}
      {!isProvider && appt?.status === "completed" && (
        <PostAppointmentSummary
          appointmentId={appointmentId!}
          serviceId={appt.serviceId}
          providerId={appt.providerId}
          visitType={appt.visitType ?? undefined}
          providerName={providerName}
          hasReview={!!(appt as any).hasReview}
          invoiceGenerated={!!(appt as any).invoiceGenerated}
          hasPlatformFeeInvoice={hasPlatformFeeInvoice}
          prescriptionsCount={(appt as any).prescriptionsCount ?? 0}
          totalAmount={appt?.servicePriceSnapshot != null
            ? baseAmount + visitFee + platformFee + taxAmount - promoDiscount - packageDiscountAmount
            : Number(appt?.totalAmount ?? 0)}
          currency={bookingCurrency}
        />
      )}

      {/* Provider Summary — shown to patient after appointment completed */}
      {!isProvider && appt?.status === "completed" && (appt.outcomeNote || appt.followUpRecommended || appt.referralNeeded) && (
        <Card data-testid="card-provider-summary">
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Stethoscope className="h-4 w-4 text-primary" />
              {t("appt_details.provider_summary_title", "Provider Summary")}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {appt.outcomeNote && (
              <div data-testid="section-outcome-note">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1">
                  {t("appt_details.outcome_label", "Session summary")}
                </p>
                <p className="text-sm whitespace-pre-wrap">{appt.outcomeNote}</p>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              {appt.followUpRecommended && (
                <div className="flex items-center gap-1.5 rounded-md bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 px-3 py-1.5 text-sm text-blue-800 dark:text-blue-300" data-testid="badge-followup-recommended">
                  <CalendarDays className="h-4 w-4 shrink-0" />
                  {t("appt_details.follow_up_recommended", "Follow-up appointment recommended")}
                  {appt.followUpRecommendedAt && (
                    <span className="text-xs text-muted-foreground ml-1">
                      · {formatDate(appt.followUpRecommendedAt)}
                    </span>
                  )}
                </div>
              )}
              {/* Section G: Follow-up booking CTA */}
              {appt.followUpRecommended && appt.providerId && (
                <Button
                  size="sm"
                  variant="outline"
                  asChild
                  className="w-full sm:w-auto"
                  data-testid="button-book-followup"
                >
                  <Link href={`/book?providerId=${appt.providerId}${appt.serviceId ? `&serviceId=${appt.serviceId}` : ""}&followUp=true`}>
                    <CalendarDays className="h-4 w-4 mr-2" />
                    {t("appt_details.book_followup", "Book follow-up appointment")}
                  </Link>
                </Button>
              )}
              {appt.referralNeeded && (
                <div className="flex items-center gap-1.5 rounded-md bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 px-3 py-1.5 text-sm text-amber-800 dark:text-amber-300" data-testid="badge-referral-needed">
                  <ShieldAlert className="h-4 w-4 shrink-0" />
                  {t("appt_details.referral_needed", "Referral to specialist recommended")}
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Section C: Prescriptions — shown to patient on completed appointments */}
      {!isProvider && appt?.status === "completed" && appointmentRx.length > 0 && (
        <Card data-testid="card-patient-prescriptions">
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-primary" />
              {t("appt_details.prescriptions_title", "Prescriptions")}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {appointmentRx.map((rx: any) => (
              <div key={rx.id} className="rounded-lg border p-3 space-y-1" data-testid={`card-rx-${rx.id}`}>
                <div className="flex items-center justify-between gap-2">
                  <p className="font-medium text-sm">{rx.medication_name}</p>
                  <Badge
                    variant={rx.is_active ? "default" : "secondary"}
                    className="text-xs shrink-0"
                  >
                    {rx.is_active
                      ? t("appt_details.rx_active", "Active")
                      : t("appt_details.rx_inactive", "Inactive")}
                  </Badge>
                </div>
                <p className="text-xs text-muted-foreground">
                  {rx.dosage} · {rx.frequency} · {rx.duration}
                </p>
                {rx.instructions && (
                  <p className="text-xs text-muted-foreground italic">{rx.instructions}</p>
                )}
                <p className="text-xs text-muted-foreground">{formatDate(rx.issued_at)}</p>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Patient contact info — only shown to provider */}
      {isProvider && appt && (appt as any).patientContact && (
        <Card data-testid="card-patient-contact">
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Phone className="h-4 w-4" />
              {t("appt_details.member_contact_info", { defaultValue: "Member Contact Information" })}
            </CardTitle>
            <CardDescription>{t("patient_sweep.appointment_contact_desc", "Contact details shared by the member for this appointment.")}</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid sm:grid-cols-2 gap-4 text-sm">
              {(appt as any).patientContact.mobileNumber && (
                <div className="space-y-1">
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">{t("patient_sweep.appointment_mobile", "Mobile number")}</p>
                  <p className="font-medium" data-testid="text-patient-mobile">{(appt as any).patientContact.mobileNumber}</p>
                </div>
              )}
              {(appt as any).patientContact.phone && (
                <div className="space-y-1">
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">{t("patient_sweep.appointment_phone", "Phone")}</p>
                  <p className="font-medium" data-testid="text-patient-phone">{(appt as any).patientContact.phone}</p>
                </div>
              )}
              {(appt as any).patientContact.emergencyContactName && (
                <div className="space-y-1">
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">{t("patient_sweep.appointment_emergency_contact", "Emergency contact")}</p>
                  <p className="font-medium" data-testid="text-patient-emergency-name">
                    {(appt as any).patientContact.emergencyContactName}
                    {(appt as any).patientContact.emergencyContactRelation && (
                      <span className="text-muted-foreground font-normal"> ({(appt as any).patientContact.emergencyContactRelation})</span>
                    )}
                  </p>
                </div>
              )}
              {(appt as any).patientContact.emergencyContactPhone && (
                <div className="space-y-1">
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">{t("patient_sweep.appointment_emergency_phone", "Emergency phone")}</p>
                  <p className="font-medium" data-testid="text-patient-emergency-phone">{(appt as any).patientContact.emergencyContactPhone}</p>
                </div>
              )}
            </div>
            {!(appt as any).patientContact.mobileNumber && !(appt as any).patientContact.emergencyContactName && (
              <p className="text-sm text-muted-foreground">{t("patient_sweep.appointment_no_contact", "The member has not added contact details yet.")}</p>
            )}
          </CardContent>
        </Card>
      )}

      {/* Patient notes — only shown to provider */}
      {isProvider && appt && (
        <Card data-testid="card-patient-notes">
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <StickyNote className="h-4 w-4" />
              {t("appt_details.private_notes_title", { defaultValue: "Private notes about this client" })}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              {(patientNotes as any[]).map((note: any) => (
                <div key={note.id} className="p-3 rounded-lg border bg-muted/30 space-y-1" data-testid={`card-note-${note.id}`}>
                  {editingNoteId === note.id ? (
                    <div className="space-y-2">
                      <Textarea
                        value={editNoteContent}
                        onChange={e => setEditNoteContent(e.target.value)}
                        className="text-sm"
                        data-testid="textarea-edit-note"
                      />
                      <div className="flex gap-2">
                        <Button size="sm" onClick={() => editNoteMut.mutate({ id: note.id, content: editNoteContent })} disabled={editNoteMut.isPending} data-testid="button-save-note-edit">{t("patient_sweep.appointment_save", "Save")}</Button>
                        <Button size="sm" variant="ghost" onClick={() => setEditingNoteId(null)}>{t("patient_sweep.appointment_cancel", "Cancel")}</Button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <p className="text-sm whitespace-pre-wrap">{note.content}</p>
                      <div className="flex items-center gap-2 mt-1">
                        <span className="text-xs text-muted-foreground">{formatDate(note.created_at)}</span>
                        <Button size="sm" variant="ghost" className="h-6 px-2" onClick={() => { setEditingNoteId(note.id); setEditNoteContent(note.content); }} data-testid={`button-edit-note-${note.id}`}><Pencil className="h-3 w-3" /></Button>
                        <Button size="sm" variant="ghost" className="h-6 px-2 text-destructive hover:text-destructive" onClick={() => deleteNoteMut.mutate(note.id)} data-testid={`button-delete-note-${note.id}`}><Trash2 className="h-3 w-3" /></Button>
                      </div>
                    </>
                  )}
                </div>
              ))}
            </div>
            <div className="space-y-2">
              <Label className="text-sm">{t("patient_sweep.appointment_add_note", "Add a note")}</Label>
              <Textarea
                placeholder={t("appt_details.private_note_ph", { defaultValue: "Write a private note about this member or appointment..." })}
                value={noteContent}
                onChange={e => setNoteContent(e.target.value)}
                className="text-sm"
                data-testid="textarea-new-note"
              />
              <Button
                size="sm"
                disabled={!noteContent.trim() || addNoteMut.isPending}
                onClick={() => addNoteMut.mutate({ patientId: appt.patientId, content: noteContent, appointmentId: appt.id })}
                data-testid="button-add-note"
              >
                {t("appt_details.save_note", { defaultValue: "Save note" })}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Reschedule history — only shown when the appointment has been rescheduled */}
      {(appt.isRescheduled || appt.originalDate) && (
        <RescheduleHistory appt={appt} events={events} loading={eventsLoading} />
      )}

      <EventsTimeline events={events} loading={eventsLoading} currency={bookingCurrency} />

      {/* Dispute dialog */}
      <Dialog open={disputeOpen} onOpenChange={setDisputeOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("patient_sweep.appointment_file_dispute", "File a dispute")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>{t("patient_sweep.appointment_reason", "Reason")}</Label>
              <Select value={disputeReason} onValueChange={setDisputeReason}>
                <SelectTrigger data-testid="select-dispute-reason">
                  <SelectValue placeholder={t("patient_sweep.appointment_reason_placeholder", "Select a reason")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="no_show">{t("patient_sweep.appointment_no_show", "Provider did not show up")}</SelectItem>
                  <SelectItem value="wrong_service">{t("patient_sweep.appointment_wrong_service", "Wrong or incomplete service")}</SelectItem>
                  <SelectItem value="refund_requested">{t("patient_sweep.appointment_refund_requested", "Refund requested")}</SelectItem>
                  <SelectItem value="technical_issue">{t("patient_sweep.appointment_technical_issue", "Technical issue (video call)")}</SelectItem>
                  <SelectItem value="other">{t("patient_sweep.appointment_other", "Other")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>{t("patient_sweep.appointment_additional_details", "Additional details")}</Label>
              <Textarea
                placeholder={t("appt_details.describe_issue_ph", { defaultValue: "Please describe the issue..." })}
                value={disputeDesc}
                onChange={e => setDisputeDesc(e.target.value)}
                data-testid="textarea-dispute-description"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDisputeOpen(false)}>{t("patient_sweep.appointment_cancel", "Cancel")}</Button>
            <Button
              disabled={!disputeReason || disputeMut.isPending}
              onClick={() => disputeMut.mutate({ appointmentId: appt?.id, reason: disputeReason, description: disputeDesc })}
              data-testid="button-submit-dispute"
            >
              {t("appt_details.submit_dispute", { defaultValue: "Submit dispute" })}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AppointmentActionDialog
        appointmentId={appointmentId}
        action={actionTarget ?? "cancel"}
        open={!!actionTarget}
        onOpenChange={(open) => {
          if (!open) {
            setActionTarget(null);
            setCancelDefaultSessionIds(undefined);
          }
        }}
        defaultSelectedSessionIds={cancelDefaultSessionIds}
        invalidateKeys={[
          ["/api/appointments", appointmentId],
          ["/api/appointments", appointmentId, "events"],
          ["/api/appointments/patient"],
          ["/api/appointments/provider"],
        ]}
      />

      {/* Compact mobile sticky quick-action bar */}
      <div
        className="lg:hidden fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card/95 backdrop-blur-md px-4 py-2.5 shadow-lg"
        data-testid="mobile-appt-action-bar"
      >
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-muted-foreground truncate">
              {visitTypeLabel} · {appt.startTime}
            </p>
            <p className="text-sm font-bold text-foreground tabular-nums truncate">
              {total > 0 ? fmtAmt(total) : reportStatusLabel(t, appt.status, formatStatus(appt.status))}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              size="sm"
              variant="outline"
              className="min-h-[40px] whitespace-nowrap"
              onClick={() => document.getElementById("actions")?.scrollIntoView({ behavior: "smooth", block: "center" })}
            >
              {t("appt_details.actions", "Actions")}
            </Button>
            {hasActiveVideoCall ? (
              <Button
                size="sm"
                className="min-h-[40px] whitespace-nowrap"
                onClick={() => document.getElementById("video")?.scrollIntoView({ behavior: "smooth", block: "center" })}
              >
                <Video className="h-4 w-4 me-1.5 shrink-0" />
                {t("appt_details.join_video", "Join Video")}
              </Button>
            ) : canRebook && appt.providerId && appt.serviceId ? (
              <Button size="sm" className="min-h-[40px] whitespace-nowrap" asChild>
                <Link href={`/book?providerId=${appt.providerId}&serviceId=${appt.serviceId}`}>
                  <Repeat className="h-4 w-4 me-1.5 shrink-0" />
                  {t("appt_details.book_again", { defaultValue: "Book again" })}
                </Link>
              </Button>
            ) : canReschedule ? (
              <Button
                size="sm"
                className="min-h-[40px] whitespace-nowrap"
                onClick={() => setActionTarget("reschedule")}
              >
                <RefreshCw className="h-4 w-4 me-1.5 shrink-0" />
                {t("appt_details.reschedule", "Reschedule")}
              </Button>
            ) : null}
          </div>
        </div>
      </div>
    </DetailsShell>
  );
}

/* ── Reschedule history ──────────────────────────────────────────── */

function RescheduleHistory({
  appt,
  events,
  loading,
}: {
  appt: Appt;
  events: AppointmentEventRow[] | undefined;
  loading: boolean;
}) {
  const { t } = useTranslation();
  const rescheduleEvents = useMemo(
    () => (events ?? []).filter((e) => e.action === "reschedule"),
    [events],
  );

  const original = appt.originalDate
    ? { date: appt.originalDate, start: appt.originalStartTime, end: appt.originalEndTime }
    : null;

  const steps: Array<{ date: string; start: string; end: string; label: string; ts?: string }> = [];

  if (original) {
    steps.push({
      date: original.date,
      start: original.start ?? "",
      end: original.end ?? "",
      label: t("appt_details.original_booking", { defaultValue: "Original booking" }),
    });
  }

  rescheduleEvents.forEach((ev, i) => {
    try {
      const m = ev.metadata ? JSON.parse(ev.metadata) : null;
      if (m?.to?.date) {
        steps.push({
          date: m.to.date,
          start: m.to.startTime ?? "",
          end: m.to.endTime ?? "",
          label: i === rescheduleEvents.length - 1
            ? t("appt_details.current_slot", { defaultValue: "Current slot" })
            : t("appt_details.reschedule_n", { count: i + 1, defaultValue: "Reschedule {{count}}" }),
          ts: ev.createdAt,
        });
      }
    } catch { /* non-fatal */ }
  });

  return (
    <Card className="mt-4" data-testid="card-reschedule-history">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <CalendarClock className="h-4 w-4" />
          {t("appt_details.reschedule_history", { defaultValue: "Reschedule history" })}
        </CardTitle>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="space-y-2">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : steps.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("appt_details.reschedule_no_details", { defaultValue: "This appointment has been rescheduled but no slot detail was recorded." })}
          </p>
        ) : (
          <ol className="space-y-2" data-testid="list-reschedule-steps">
            {steps.map((step, idx) => (
              <li
                key={idx}
                className={`flex items-start gap-3 p-3 rounded-lg border ${
                  idx === steps.length - 1
                    ? "bg-primary/5 border-primary/20"
                    : "bg-muted/30 border-border"
                }`}
                data-testid={`reschedule-step-${idx}`}
              >
                <div className="mt-0.5 shrink-0">
                  {idx === steps.length - 1 ? (
                    <CheckCircle2 className="h-4 w-4 text-primary" />
                  ) : (
                    <CalendarIcon className="h-4 w-4 text-muted-foreground" />
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    {step.label}
                  </div>
                  <div className="text-sm font-semibold mt-0.5" data-testid={`reschedule-date-${idx}`}>
                    {formatDate(step.date) || step.date}
                    {step.start && (
                      <span className="font-normal text-muted-foreground ms-2">
                        {step.start}{step.end ? ` – ${step.end}` : ""}
                      </span>
                    )}
                  </div>
                  {step.ts && (
                    <div className="text-xs text-muted-foreground mt-0.5">
                      {t("appt_details.rescheduled_on", { date: formatTimestamp(step.ts), defaultValue: "Rescheduled on {{date}}" })}
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}

/* ── Audit timeline ──────────────────────────────────────────────── */

type AppointmentEventRow = {
  id: string;
  appointmentId: string;
  action:
    | "book"
    | "cancel"
    | "reschedule"
    | "no_show"
    | "approve"
    | "confirm"
    | "start"
    | "complete"
    | "reject";
  actorUserId: string | null;
  actorRole: "patient" | "provider" | "admin" | null;
  fromStatus: string | null;
  toStatus: string | null;
  reason: string | null;
  reasonCode: string | null;
  refundAmount: string | null;
  metadata: string | null;
  createdAt: string;
  actorName: string | null;
};

function localizeTimelineReason(reason: string, t: any): string {
  const normalized = reason.trim().toLowerCase();
  if (normalized === "paid in full via wallet") {
    return t("appt_details.paid_in_full_wallet", "Paid in full via wallet");
  }
  return reason;
}

const ACTION_META: Record<
  AppointmentEventRow["action"],
  { label: string; icon: React.ComponentType<{ className?: string }>; tone: string }
> = {
  book: { label: "Booked", icon: PlusCircle, tone: "text-blue-600 dark:text-blue-400" },
  approve: { label: "Approved", icon: ThumbsUp, tone: "text-emerald-600 dark:text-emerald-400" },
  confirm: { label: "Confirmed", icon: CheckCircle2, tone: "text-emerald-600 dark:text-emerald-400" },
  start: { label: "Started", icon: PlayCircle, tone: "text-amber-600 dark:text-amber-400" },
  complete: { label: "Completed", icon: CheckCircle2, tone: "text-emerald-700 dark:text-emerald-300" },
  reject: { label: "Rejected", icon: ThumbsDown, tone: "text-red-600 dark:text-red-400" },
  cancel: { label: "Cancelled", icon: XCircle, tone: "text-red-600 dark:text-red-400" },
  reschedule: { label: "Rescheduled", icon: CalendarClock, tone: "text-amber-600 dark:text-amber-400" },
  no_show: { label: "No-show", icon: UserX, tone: "text-red-600 dark:text-red-400" },
};

function actorDisplay(ev: AppointmentEventRow, t: any): string {
  if (!ev.actorRole && !ev.actorUserId) return t("appt_details.system_actor", "System");
  const role = ev.actorRole
    ? reportRoleLabel(t, ev.actorRole, formatStatus(ev.actorRole))
    : t("reporting.unknown", "Unknown");
  return ev.actorName ? `${ev.actorName} (${role})` : role;
}

function formatTimestamp(iso: string): string {
  return formatDateTime(iso) || iso;
}

function parseRescheduleMeta(metadata: string | null): string | null {
  if (!metadata) return null;
  try {
    const m = JSON.parse(metadata);
    if (m?.from?.date && m?.to?.date) {
      return `${formatDate(m.from.date) || m.from.date} ${m.from.startTime ?? ""} → ${formatDate(m.to.date) || m.to.date} ${m.to.startTime ?? ""}`;
    }
  } catch {}
  return null;
}

function EventsTimeline({
  events,
  loading,
  currency,
}: {
  events: AppointmentEventRow[] | undefined;
  loading: boolean;
  currency: string;
}) {
  const { t } = useTranslation();
  return (
    <Card className="mt-6" data-testid="card-appointment-timeline">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg">
          <History className="h-5 w-5" />
          {t("appt_details.activity_timeline", "Activity timeline")}
        </CardTitle>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="space-y-3">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        ) : !events || events.length === 0 ? (
          <p
            className="text-sm text-muted-foreground py-4"
            data-testid="text-timeline-empty"
          >
            {t("appt_details.timeline_empty", "No events recorded for this appointment yet.")}
          </p>
        ) : (
          <ol className="relative border-l border-muted ml-3 space-y-5">
            {events.map((ev) => {
              const meta = ACTION_META[ev.action] ?? {
                label: ev.action,
                icon: AlertCircle,
                tone: "text-muted-foreground",
              };
              const Icon = meta.icon;
              const reschedMeta = parseRescheduleMeta(ev.metadata);
              const refund = Number(ev.refundAmount ?? 0);
              return (
                <li
                  key={ev.id}
                  className="ml-6"
                  data-testid={`timeline-event-${ev.id}`}
                >
                  <span className="absolute -left-[11px] flex h-5 w-5 items-center justify-center rounded-full bg-background ring-4 ring-background">
                    <Icon className={`h-5 w-5 ${meta.tone}`} />
                  </span>
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                    <span
                      className={`font-medium ${meta.tone}`}
                      data-testid={`timeline-action-${ev.id}`}
                    >
                      {reportLifecycleActionLabel(t, ev.action, meta.label)}
                    </span>
                    {ev.fromStatus && ev.toStatus && (
                      <span className="text-xs text-muted-foreground">
                        {reportStatusLabel(t, ev.fromStatus, formatStatus(ev.fromStatus))} →{" "}
                        {reportStatusLabel(t, ev.toStatus, formatStatus(ev.toStatus))}
                      </span>
                    )}
                  </div>
                  <div
                    className="text-xs text-muted-foreground mt-0.5"
                    data-testid={`timeline-actor-${ev.id}`}
                  >
                    {t("appt_details.timeline_actor", "by {{actor}}", { actor: actorDisplay(ev, t) })} ·{" "}
                    <span data-testid={`timeline-time-${ev.id}`}>
                      {formatTimestamp(ev.createdAt)}
                    </span>
                  </div>
                  {ev.reason && (
                    <div
                      className="text-sm mt-1.5 text-foreground/80"
                      data-testid={`timeline-reason-${ev.id}`}
                    >
                      “{localizeTimelineReason(ev.reason, t)}”
                    </div>
                  )}
                  {reschedMeta && (
                    <div className="text-xs mt-1 text-muted-foreground">
                      {reschedMeta}
                    </div>
                  )}
                  {refund > 0 && (
                    <div
                      className="text-xs mt-1 text-emerald-700 dark:text-emerald-400"
                      data-testid={`timeline-refund-${ev.id}`}
                    >
                      {t("appt_details.refund_issued", "Refund issued")}: {formatInCurrency(refund, currency)}
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}

/* ── Layout / presentational helpers ─────────────────────────────── */

function DetailsShell({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const roleHome = getRoleHomePath(user?.role);
  const listHref = user?.role === "provider" ? "/provider/dashboard?tab=upcoming" : "/appointments";
  return (
    <div className="min-h-screen flex flex-col bg-background text-foreground">
      <Header />
      <main className="flex-1 container mx-auto px-4 py-6 sm:py-8 max-w-3xl pb-24 lg:pb-8">
        <PageBreadcrumbs
          items={[
            { label: t("common.home", "Home"), href: roleHome },
            { label: t("appointments.my_appointments", "My Appointments"), href: listHref },
            { label: t("appt_details.title", "Appointment Details") },
          ]}
          fallback={listHref}
        />
        {children}
      </main>
      <Footer />
    </div>
  );
}

function ErrorState({ title, description }: { title: string; description: string }) {
  return (
    <Card className="rounded-2xl border border-border/80 bg-card shadow-sm" data-testid="card-error">
      <CardContent className="py-12 text-center">
        <AlertCircle className="h-12 w-12 mx-auto text-destructive mb-4" />
        <h3 className="text-lg font-semibold mb-2" data-testid="text-error-title">{title}</h3>
        <p className="text-sm text-muted-foreground" data-testid="text-error-desc">{description}</p>
      </CardContent>
    </Card>
  );
}

function DetailRow({
  icon: Icon,
  label,
  value,
  testId,
}: {
  icon: any;
  label: string;
  value: React.ReactNode;
  testId?: string;
}) {
  return (
    <div className="flex items-start gap-3" data-testid={testId}>
      <div className="mt-0.5 h-8 w-8 rounded-lg bg-muted flex items-center justify-center shrink-0">
        <Icon className="h-4 w-4 text-muted-foreground" />
      </div>
      <div className="flex-1 min-w-0">
        <div className="text-xs uppercase tracking-wide text-muted-foreground">{label}</div>
        <div className="text-sm font-medium break-words">{value}</div>
      </div>
    </div>
  );
}

function PriceRow({
  label,
  value,
  bold,
  className,
  testId,
}: {
  label: string;
  value: React.ReactNode;
  bold?: boolean;
  className?: string;
  testId?: string;
}) {
  return (
    <div
      className={`flex items-center justify-between text-sm ${bold ? "font-semibold text-base" : ""} ${className ?? ""}`}
      data-testid={testId}
    >
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}
