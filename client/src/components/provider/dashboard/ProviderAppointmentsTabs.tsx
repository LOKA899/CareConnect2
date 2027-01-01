import { formatDate, getTodayYmdInTz, localYmd, parseAppointmentDateTime } from "@/lib/datetime";
import { useState, useEffect, useRef, lazy, Suspense } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link } from "wouter";
import { enUS, faIR, hu } from "date-fns/locale";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { QK } from "@/lib/query-keys";
import { useCurrency, formatInCurrency } from "@/lib/currency";
import { useAuth } from "@/lib/auth";
import type { AppointmentWithDetails } from "@shared/schema";
import { AppointmentActionDialog, type AppointmentAction } from "@/components/appointment/AppointmentActionDialog";
import { AvatarSM } from "@/components/ui/provider-image";
import { StatusBadge } from "@/components/ui/status-badge";
import { reportPaymentMethodLabel, reportStatusLabel, reportVisitTypeLabel } from "@/lib/report-localization";
import { AppointmentTimeContext } from "@/components/appointment/AppointmentTimeContext";
import { SmartEmptyState } from "@/components/appointment/SmartEmptyState";
import { PanelErrorBoundary } from "@/components/global-error-boundary";
import { TabsContent } from "@/components/ui/tabs";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import {
  Clock, Home, Video, Building2, CreditCard, Banknote, Bitcoin, FileText, CheckCircle, CheckCircle2,
  Download, Navigation, MapPin, Loader2, X, Star, CalendarDays, CalendarClock, MessageSquare,
  CalendarIcon, ChevronLeft, ChevronRight, Stethoscope, AlertCircle,
} from "lucide-react";
import { localizePersonName, localizePlace } from "@shared/display-localization";
import { localizeMedicalTerm } from "@/lib/medical-localization";
import {
  IRANIAN_WEEKDAYS_SHORT,
  addIranianMonths,
  formatIranianMonthYear,
  getIranianMonthGrid,
  getIranianWeekStart,
  gregorianToIranian,
  isIranianLocale,
  toPersianDigits,
} from "@/lib/iranian-calendar";

const AppointmentTimeline = lazy(() => import("@/components/appointment/AppointmentTimeline").then((m) => ({ default: m.AppointmentTimeline })));
const Calendar = lazy(() => import("@/components/ui/calendar").then((m) => ({ default: m.Calendar })));
const ClinicalWorkspacePanel = lazy(() => import("@/components/provider/ClinicalWorkspacePanel").then((m) => ({ default: m.ClinicalWorkspacePanel })));

function AppointmentsListSkeleton() {
  return (
    <div className="space-y-3">
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="h-24 rounded-lg" />
      ))}
    </div>
  );
}

function CopyApptNumber({ apptNumber, apptId }: { apptNumber: string; apptId: string }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const handleCopy = (e: React.MouseEvent) => {
    e.stopPropagation();
    navigator.clipboard.writeText(apptNumber).catch(() => {});
    toast({ title: t("provider_dashboard.copied", "Copied"), description: apptNumber, duration: 1500 });
  };
  return (
    <button
      type="button"
      onClick={handleCopy}
      className="inline-flex items-center gap-1 text-xs font-mono bg-muted text-muted-foreground px-1.5 py-0.5 rounded hover:bg-muted/80 transition-colors"
      data-testid={`copy-appt-number-${apptId}`}
    >
      {apptNumber}
    </button>
  );
}

export function ProviderAppointmentsTabs({ providerData, highlightApptId, activeTab }: { providerData: any; highlightApptId?: string | null; activeTab?: string }) {
  const { t, i18n } = useTranslation();
  const activeLng = (i18n.language || "en").split("-")[0];
  const { toast } = useToast();
  const { format: fmtMoney } = useCurrency();
  const { user } = useAuth();

  const {
    data: appointments,
    isLoading: isLoadingAppointments,
    isError: isErrorAppointments,
    error: appointmentsError,
    refetch: refetchAppointments,
  } = useQuery<AppointmentWithDetails[]>({
    queryKey: ["/api/appointments/provider"],
    enabled: !!providerData?.id,
    staleTime: 30_000,
  });

  const renderAppointmentsError = (testId: string) => (
    <Card data-testid={testId}>
      <CardContent className="py-8 text-center flex flex-col items-center gap-2">
        <AlertCircle className="h-8 w-8 text-destructive opacity-70" />
        <p className="text-sm font-medium text-destructive">
          {t("dashboard.failed_load_appointments", "Failed to load appointments")}
        </p>
        {appointmentsError instanceof Error && appointmentsError.message && (
          <p className="text-xs text-muted-foreground max-w-md">{appointmentsError.message}</p>
        )}
        <Button size="sm" variant="outline" onClick={() => refetchAppointments()}>
          {t("dashboard.retry", "Retry")}
        </Button>
      </CardContent>
    </Card>
  );

  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [visitTypeFilter, setVisitTypeFilter] = useState<string>("all");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [selectedAppt, setSelectedAppt] = useState<AppointmentWithDetails | null>(null);
  const [privateNoteDraft, setPrivateNoteDraft] = useState("");
  const [clinicalWorkspaceAppt, setClinicalWorkspaceAppt] = useState<AppointmentWithDetails | null>(null);
  const [noteIsDirty, setNoteIsDirty] = useState(false);
  const [actionTarget, setActionTarget] = useState<{ id: string; action: AppointmentAction } | null>(null);

  // PIN gate for "completed" status
  const [pinDialogOpen, setPinDialogOpen] = useState(false);
  const [pendingCompleteId, setPendingCompleteId] = useState<string | null>(null);
  const [pinValue, setPinValue] = useState("");
  const [pinError, setPinError] = useState("");
  const [selectedCalendarDate, setSelectedCalendarDate] = useState<string>(() => localYmd());
  const [calendarView, setCalendarView] = useState<"day" | "week" | "month">("day");
  const calendarLocale = i18n.language.startsWith("hu")
    ? hu
    : i18n.language.startsWith("fa")
      ? faIR
      : enUS;

  const { data: selectedApptEvents } = useQuery<any[]>({
    queryKey: ["/api/appointments", selectedAppt?.id ?? "", "events"],
    enabled: !!(selectedAppt?.id),
  });

  // ── Private note auto-save ────────────────────────────────────────────────
  const LS_KEY = (id: string) => `gl_private_note_${id}`;

  const openApptDetails = (a: AppointmentWithDetails) => {
    setSelectedAppt(a);
    const cached = (() => { try { return localStorage.getItem(LS_KEY(a.id)); } catch { return null; } })();
    setPrivateNoteDraft(cached !== null ? cached : ((a as any).privateNote || ""));
    setNoteIsDirty(false);
  };

  // Persist draft on every keystroke
  useEffect(() => {
    if (!selectedAppt) return;
    try { localStorage.setItem(LS_KEY(selectedAppt.id), privateNoteDraft); } catch { }
  }, [privateNoteDraft, selectedAppt?.id]);

  // Scroll to and briefly pulse a highlighted appointment (from Overview jump)
  useEffect(() => {
    if (!highlightApptId) return;
    const timer = setTimeout(() => {
      const el = document.querySelector(`[data-testid="row-appointment-${highlightApptId}"]`);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        el.classList.add("ring-2", "ring-primary", "ring-offset-2", "rounded-lg");
        setTimeout(() => el.classList.remove("ring-2", "ring-primary", "ring-offset-2", "rounded-lg"), 2500);
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [highlightApptId]);

  // beforeunload guard when there is an uncommitted draft
  const noteIsDirtyRef = useRef(false);
  noteIsDirtyRef.current = noteIsDirty;
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (noteIsDirtyRef.current) {
        e.preventDefault();
         e.returnValue = t("provider_dashboard.unsaved_clinical_notes", "You have unsaved clinical notes. Leave anyway?");
      }
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, []);

  const toggleSelected = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const clearSelected = () => setSelectedIds(new Set());

  const updateStatusMutation = useMutation({
    mutationFn: async ({ id, status, signOffCode }: { id: string; status: string; signOffCode?: string }) => {
      const body: Record<string, unknown> = { status };
      if (signOffCode) body.signOffCode = signOffCode;
      const response = await apiRequest("PATCH", `/api/appointments/${id}/status`, body);
      return response.json();
    },
    onSuccess: (data: any, variables) => {
      queryClient.invalidateQueries({ queryKey: ["/api/appointments/provider"] });
      if (variables.status === "completed" && data?.invoice?.created) {
        toast({
          title: t("provider_dashboard.toast_appt_completed", "Appointment completed"),
          description: t("provider_dashboard.toast_appt_completed_desc", "Invoice {{invoiceNumber}} was generated and emailed to the member.", { invoiceNumber: data.invoice.invoiceNumber }),
        });
      } else {
        toast({ title: t("provider_dashboard.toast_appt_updated", "Appointment updated") });
      }
    },
    onError: (error: any) => {
      toast({
        title: t("provider_dashboard.toast_failed_update_appt", "Failed to update appointment"),
        description: error?.message || t("provider_dashboard.unexpected_error", "An unexpected error occurred. Please try again."),
        variant: "destructive",
      });
    },
  });

  const markPaymentMutation = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: "paid" }) => {
      const response = await apiRequest("PATCH", `/api/appointments/${id}/payment-status`, { status });
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/appointments/provider"] });
      queryClient.invalidateQueries({ queryKey: QK.providerEarnings() });
      toast({ title: t("provider_dashboard.toast_payment_marked", "Payment marked as received") });
    },
    onError: (error: any) => {
      toast({
        title: t("provider_dashboard.toast_failed_payment", "Failed to update payment"),
        description: error?.message || t("provider_dashboard.unexpected_error", "An unexpected error occurred. Please try again."),
        variant: "destructive",
      });
    },
  });

  const generateInvoiceMutation = useMutation({
    mutationFn: async (appointmentId: string) => {
      const res = await apiRequest("POST", `/api/invoices/generate/${appointmentId}`, {});
      return res.json();
    },
    onSuccess: (data: any, appointmentId) => {
      queryClient.invalidateQueries({ queryKey: ["/api/appointments/provider"] });
      toast({ title: t("provider_dashboard.invoice_ready_title", "Invoice ready"), description: t("provider_dashboard.invoice_ready_desc", "The invoice has been generated.") });
      const url = data?.invoice?.id
        ? `/api/invoices/${data.invoice.id}/download?lang=${encodeURIComponent(activeLng)}`
        : `/api/invoices/by-appointment/${appointmentId}/download?lang=${encodeURIComponent(activeLng)}`;
      window.open(url, "_blank", "noopener");
    },
    onError: (e: any) => {
      toast({ title: t("provider_dashboard.invoice_failed_title", "Could not generate invoice"), description: e?.message || t("provider_dashboard.invoice_failed_desc", "Please try again later."), variant: "destructive" });
    },
  });

  const bulkStatusMutation = useMutation({
    mutationFn: async ({ ids, status }: { ids: string[]; status: "confirmed" | "rejected" | "cancelled" }) => {
      const results = await Promise.allSettled(ids.map((id) => apiRequest("PATCH", `/api/appointments/${id}/status`, { status })));
      const failed = results.filter((r) => r.status === "rejected").length;
      return { total: ids.length, failed };
    },
    onSuccess: ({ total, failed }) => {
      queryClient.invalidateQueries({ queryKey: ["/api/appointments/provider"] });
      clearSelected();
      const ok = total - failed;
      if (failed === 0) {
        toast({ title: t("provider_dashboard.toast_bulk_done", "{{count}} appointments updated", { count: ok }) });
      } else {
        toast({ title: t("provider_dashboard.toast_bulk_partial", "Updated {{ok}} of {{total}}", { ok, total }), description: t("provider_dashboard.toast_bulk_some_failed", "Some updates failed. Please retry."), variant: "destructive" });
      }
    },
    onError: () => { toast({ title: t("provider_dashboard.toast_bulk_failed", "Bulk update failed"), variant: "destructive" }); },
  });

  const savePrivateNoteMutation = useMutation({
    mutationFn: async ({ id, privateNote }: { id: string; privateNote: string }) => {
      const res = await apiRequest("PATCH", `/api/appointments/${id}`, { privateNote });
      return res.json();
    },
    onSuccess: (_, vars) => {
      queryClient.invalidateQueries({ queryKey: ["/api/appointments/provider"] });
      toast({ title: t("provider_dashboard.toast_note_saved", "Note saved") });
      setNoteIsDirty(false);
      try { localStorage.removeItem(LS_KEY(vars.id)); } catch { }
    },
  });

  const allAppts = appointments || [];
  const userTz = (user as any)?.timezone || (() => {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return "UTC"; }
  })();
  const todayStr = getTodayYmdInTz(userTz);

  const actionableStatuses = new Set(["pending", "approved", "confirmed", "rescheduled", "reschedule_requested", "reschedule_proposed"]);
  const terminalStatuses = new Set(["completed", "cancelled", "cancelled_by_patient", "cancelled_by_provider", "rejected", "expired", "no_show"]);

  const upcomingAppointments = allAppts.filter(a => actionableStatuses.has(a.status) && a.date > todayStr);
  const activeAppointments = allAppts.filter(a =>
    a.status === "in_progress" || (actionableStatuses.has(a.status) && a.date === todayStr)
  );
  const historyAppointments = allAppts.filter(a =>
    terminalStatuses.has(a.status) ||
    (actionableStatuses.has(a.status) && a.date < todayStr)
  );

  const sortByDateAsc = (list: AppointmentWithDetails[]) =>
    [...list].sort((a, b) => (a.date + a.startTime).localeCompare(b.date + b.startTime));
  const sortByDateDesc = (list: AppointmentWithDetails[]) =>
    [...list].sort((a, b) => (b.date + b.startTime).localeCompare(a.date + a.startTime));

  const filterAppointments = (list: AppointmentWithDetails[]) => {
    let result = list;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      result = result.filter(a => {
        const name = `${a.patient?.firstName ?? ""} ${a.patient?.lastName ?? ""}`.toLowerCase();
        const svc = ((a as any).servicePackage?.name ?? (a as any).pricingBreakdown?.servicePackageName ?? (a as any).service?.name ?? "").toLowerCase();
        const num = ((a as any).appointmentNumber ?? "").toLowerCase();
        return name.includes(q) || svc.includes(q) || num.includes(q);
      });
    }
    if (statusFilter !== "all") result = result.filter(a => a.status === statusFilter);
    if (visitTypeFilter !== "all") result = result.filter(a => a.visitType === visitTypeFilter);
    return result;
  };

  const exportAppointmentsCSV = (list: AppointmentWithDetails[]) => {
    const headers = [
      t("provider_dashboard.csv_id", "ID"),
      t("provider_dashboard.date", "Date"),
      t("provider_dashboard.csv_start_time", "Start Time"),
      t("provider_dashboard.csv_end_time", "End Time"),
      t("provider_dashboard.patient_label", "Member"),
      t("provider_dashboard.service", "Service"),
      t("provider_dashboard.visit_type", "Visit Type"),
      t("provider_dashboard.status", "Status"),
      t("provider_dashboard.csv_gross_earnings", "Provider Gross Earnings"),
      t("provider_dashboard.csv_commission", "Provider Commission"),
      t("provider_dashboard.csv_net_earnings", "Provider Net Earnings"),
      t("provider_dashboard.payment_status", "Payment Status"),
      t("provider_dashboard.payment_method", "Payment Method"),
    ];
    const escape = (v: any) => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const rows = list.map((a: any) => {
      const f = a.providerFinancials ?? {};
      const rawPatient = `${a.patient?.firstName || ""} ${a.patient?.lastName || ""}`.trim();
      return [
        a.id, a.date, a.startTime, a.endTime || "",
        rawPatient ? localizePersonName(rawPatient, i18n.language) : "",
        (a as any).servicePackage?.name ?? (a as any).pricingBreakdown?.servicePackageName ?? (a.service?.name ? localizeMedicalTerm(a.service.name, t, i18n.language) : ""),
        a.visitType ? reportVisitTypeLabel(t, a.visitType) : "",
        a.status ? reportStatusLabel(t, a.status) : "",
        f.providerGrossPayoutLocal ?? "", f.providerCommissionLocal ?? "",
        f.providerNetEarningsLocal ?? f.providerNetEarningsDisplay ?? "",
        a.payment?.status ? reportStatusLabel(t, a.payment.status) : "",
        a.payment?.paymentMethod ? reportPaymentMethodLabel(t, a.payment.paymentMethod) : "",
      ];
    });
    const csv = "\uFEFF" + [headers, ...rows].map((r) => r.map(escape).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `appointments-${localYmd()}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    toast({ title: t("provider_dashboard.toast_exported", "Exported {{count}} appointments", { count: list.length }) });
  };

  const AppointmentRow = ({ appointment }: { appointment: AppointmentWithDetails }) => {
    const a: any = appointment;
    const rawLat = a.patientLatitude;
    const rawLng = a.patientLongitude;
    const lat = rawLat != null ? Number(rawLat) : NaN;
    const lng = rawLng != null ? Number(rawLng) : NaN;
    const hasCoords =
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      lat >= -90 &&
      lat <= 90 &&
      lng >= -180 &&
      lng <= 180 &&
      !(lat === 0 && lng === 0);
    const directionsUrl = hasCoords
      ? `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`
      : a.patientAddress
      ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(a.patientAddress)}`
      : null;
    const isHomeVisit = appointment.visitType === "home";
    const payment = (appointment as any).payment;
    const paymentMethod = String(payment?.paymentMethod || "").toLowerCase() as string | undefined;
    const paymentStatus = payment?.status as string | undefined;
    const PaymentIcon = paymentMethod === "card" ? CreditCard : paymentMethod === "bank_transfer" ? Building2 : paymentMethod === "crypto" ? Bitcoin : Banknote;
    const isFinal = ["completed", "cancelled", "cancelled_by_patient", "cancelled_by_provider", "rejected", "no_show", "expired"].includes(appointment.status);
    const isPending = appointment.status === "pending";
    const isApproved = appointment.status === "approved";
    const isConfirmed = appointment.status === "confirmed" || appointment.status === "rescheduled";
    const isInProgress = appointment.status === "in_progress";
    // Row left-border accent: communicates status + urgency at a glance
    const rowAccentClass = isInProgress
      ? "border-s-[3px] border-s-blue-400 dark:border-s-blue-500"
      : appointment.status === "completed"
        ? "border-s-[3px] border-s-muted-foreground/30"
        : isFinal
          ? "border-s-[3px] border-s-destructive/50"
          : (() => {
              try {
                const dt = parseAppointmentDateTime(appointment.date, appointment.startTime);
                const ms = dt ? dt.getTime() - Date.now() : Infinity;
                const m  = ms / 60_000;
                if (m <= 0)  return "border-s-[3px] border-s-orange-500 dark:border-s-orange-400";
                if (m <= 10) return "border-s-[3px] border-s-orange-400 dark:border-s-orange-500";
                if (m <= 30) return "border-s-[3px] border-s-amber-400 dark:border-s-amber-500";
                return "border-s-[3px] border-s-emerald-400 dark:border-s-emerald-500";
              } catch { return "border-s-[3px] border-s-emerald-400"; }
            })();
    const canMarkPaid =
      paymentStatus === "pending" &&
      paymentMethod === "cash" &&
      !["cancelled", "cancelled_by_patient", "cancelled_by_provider", "rejected", "no_show", "expired"].includes(appointment.status);
    const isUpdating = updateStatusMutation.isPending && updateStatusMutation.variables?.id === appointment.id;
    const isMarkingPaid = markPaymentMutation.isPending && markPaymentMutation.variables?.id === appointment.id;

    const PROVIDER_STATUS_TRANSITIONS: Record<string, { value: string; label: string }[]> = {
      pending: [{ value: "approved", label: t("status.approved", "Approve") }, { value: "confirmed", label: t("status.confirmed", "Confirm") }, { value: "rejected", label: t("status.rejected", "Reject") }],
      approved: [{ value: "confirmed", label: t("status.confirmed", "Confirm") }, { value: "in_progress", label: t("status.in_progress", "Start") }, { value: "rejected", label: t("status.rejected", "Reject") }],
      confirmed: [{ value: "in_progress", label: t("status.in_progress", "Start") }, { value: "completed", label: t("status.completed", "Complete") }],
      in_progress: [{ value: "completed", label: t("status.completed", "Complete") }],
      rescheduled: [{ value: "confirmed", label: t("status.confirmed", "Confirm") }, { value: "in_progress", label: t("status.in_progress", "Start") }],
      reschedule_requested: [{ value: "confirmed", label: t("status.confirmed", "Confirm") }],
      reschedule_proposed: [],
    };
    const statusOptions = PROVIDER_STATUS_TRANSITIONS[appointment.status] ?? [];

    return (
      <div
        className={`flex flex-col gap-3 p-4 border rounded-lg hover-elevate cursor-pointer ${rowAccentClass}`}
        data-testid={`row-appointment-${appointment.id}`}
        onClick={() => openApptDetails(appointment)}
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
          <div className="flex items-center gap-3 sm:gap-4 min-w-0">
            <AvatarSM
              src={appointment.patient?.avatarUrl}
              name={`${appointment.patient?.firstName ?? ""} ${appointment.patient?.lastName ?? ""}`.trim()}
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <p className="font-medium break-words sm:truncate">{localizePersonName(`${appointment.patient?.firstName ?? ""} ${appointment.patient?.lastName ?? ""}`.trim(), activeLng)}</p>
                {a.appointmentNumber && <CopyApptNumber apptNumber={a.appointmentNumber} apptId={appointment.id} />}
                {Number(a.totalSessions ?? 0) > 1 && Number(a.sessionIndex ?? 0) > 0 && (
                  <Badge variant="outline" className="text-[10px] h-5 px-1.5 font-medium" data-testid={`badge-series-${appointment.id}`}>
                    {t("provider_dashboard.session_progress", "Session {{current}}/{{total}}", {
                      current: a.sessionIndex,
                      total: a.totalSessions,
                    })}
                  </Badge>
                )}
              </div>
              <div className="flex items-center gap-x-3 gap-y-1 text-sm text-muted-foreground flex-wrap">
                <span className="flex items-center gap-1"><Clock className="h-3 w-3" /> {appointment.startTime}</span>
                <span className="flex items-center gap-1 capitalize">
                  {isHomeVisit ? <Home className="h-3 w-3" /> : <Video className="h-3 w-3" />}
                   {t(`provider_dashboard.type_${appointment.visitType}`, appointment.visitType)}
                </span>
                {(() => {
                  const resolvedStatus =
                    paymentStatus ||
                    (a.paymentStatus === "completed" ? "paid" : a.paymentStatus) ||
                    undefined;
                  if (!payment && !resolvedStatus) return null;
                  return (
                    <span className="flex items-center gap-1" data-testid={`payment-info-${appointment.id}`}>
                      <PaymentIcon className="h-3 w-3" />
                      {paymentMethod && (
                        <>
                          <span className="capitalize">
                            {t(
                              `provider_dashboard.payment_${paymentMethod}`,
                              reportPaymentMethodLabel(t, paymentMethod),
                            )}
                          </span>
                          <span>•</span>
                        </>
                      )}
                      <StatusBadge
                        status={resolvedStatus || "pending"}
                        domain="payment"
                        className="text-[10px] py-0 h-4"
                        data-testid={`badge-payment-status-${appointment.id}`}
                      />
                    </span>
                  );
                })()}
              </div>
            </div>
          </div>
          <div className="flex flex-col items-start sm:items-end gap-1.5 w-full sm:w-auto shrink-0" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-2">
              <StatusBadge status={appointment.status} data-testid={`badge-status-${appointment.id}`} />
            </div>
            <AppointmentTimeContext
              date={appointment.date}
              startTime={appointment.startTime}
              startAtUtc={(appointment as any).startAt}
              status={appointment.status}
              className="text-muted-foreground"
              showIcon={true}
            />
            {statusOptions.length > 0 && (
              <Select value="" onValueChange={(v) => updateStatusMutation.mutate({ id: appointment.id, status: v })} disabled={isUpdating}>
                <SelectTrigger className="min-h-[40px] sm:h-9 w-full sm:w-[150px]" data-testid={`select-status-${appointment.id}`}>
                  <SelectValue placeholder={t("provider_dashboard.change_status", "Change status")} />
                </SelectTrigger>
                <SelectContent>
                  {statusOptions.map(opt => (
                    <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
        </div>

        {(a.patientAddress || hasCoords) && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 ps-0 sm:ps-14 text-sm">
            <div className="flex items-start gap-2 text-muted-foreground min-w-0">
              <MapPin className="h-4 w-4 mt-0.5 shrink-0" />
              <span className="break-words sm:truncate" data-testid={`text-address-${appointment.id}`}>
                {a.patientAddress ? localizePlace(a.patientAddress, activeLng) : `${lat?.toFixed(5)}, ${lng?.toFixed(5)}`}
              </span>
            </div>
            {directionsUrl && (
              <a href={directionsUrl} target="_blank" rel="noopener noreferrer" data-testid={`button-directions-${appointment.id}`} className="self-start sm:self-auto">
                <Button size="sm" variant="outline" className="min-h-[40px] sm:min-h-[36px]">
                  <Navigation className="h-3 w-3 me-1" />{t("provider.get_directions", "Get Directions")}
                </Button>
              </a>
            )}
          </div>
        )}

        {!isFinal && (
          <div className="flex flex-wrap items-center gap-2 ps-0 sm:ps-14 pt-1" onClick={(e) => e.stopPropagation()}>
            {isPending && (
              <>
                <Button size="sm" className="min-h-[40px] sm:min-h-8 bg-green-600 hover:bg-green-700 text-white" disabled={isUpdating}
                  onClick={() => updateStatusMutation.mutate({ id: appointment.id, status: "confirmed" })}
                  data-testid={`button-approve-${appointment.id}`}>
                  {isUpdating && updateStatusMutation.variables?.status === "confirmed" ? <Loader2 className="h-3 w-3 mr-1 animate-spin" /> : <CheckCircle className="h-3 w-3 mr-1" />}
                  {t("dashboard.approve", "Approve")}
                </Button>
                <Button size="sm" variant="destructive" className="min-h-[40px] sm:min-h-8" disabled={isUpdating}
                  onClick={() => updateStatusMutation.mutate({ id: appointment.id, status: "rejected" })}
                  data-testid={`button-reject-${appointment.id}`}>
                  {isUpdating && updateStatusMutation.variables?.status === "rejected" ? <Loader2 className="h-3 w-3 mr-1 animate-spin" /> : <X className="h-3 w-3 mr-1" />}
                  {t("dashboard.reject", "Reject")}
                </Button>
              </>
            )}
            {appointment.visitType === "online" &&
              ["confirmed", "approved", "rescheduled", "in_progress"].includes(appointment.status) && (
                <Button
                  size="sm"
                  className="min-h-[40px] sm:min-h-8 bg-cyan-600 hover:bg-cyan-700 text-white"
                  asChild
                  data-testid={`button-join-video-${appointment.id}`}
                >
                  <Link href={`/appointments/${appointment.id}#video`}>
                    <Video className="h-3 w-3 me-1" />
                    {t("telehealth.start_consultation", "Start Video Call")}
                  </Link>
                </Button>
              )}
            {isConfirmed && (
              <Button size="sm" className="min-h-[40px] sm:min-h-8" disabled={isUpdating}
                onClick={() => updateStatusMutation.mutate({ id: appointment.id, status: "in_progress" })}
                data-testid={`button-start-${appointment.id}`}>
                {isUpdating && updateStatusMutation.variables?.status === "in_progress" ? <Loader2 className="h-3 w-3 mr-1 animate-spin" /> : <Clock className="h-3 w-3 mr-1" />}
                {t("dashboard.start_visit", "Start Visit")}
              </Button>
            )}
            {isInProgress && (
              <Button size="sm" className="min-h-[40px] sm:min-h-8" disabled={isUpdating}
                onClick={() => { setPendingCompleteId(appointment.id); setPinValue(""); setPinError(""); setPinDialogOpen(true); }}
                data-testid={`button-complete-${appointment.id}`}>
                {isUpdating && updateStatusMutation.variables?.status === "completed" ? <Loader2 className="h-3 w-3 mr-1 animate-spin" /> : <CheckCircle className="h-3 w-3 mr-1" />}
                {t("dashboard.mark_completed", "Mark Completed")}
              </Button>
            )}
            {(isApproved || isConfirmed) && (
              <>
                <Button size="sm" variant="outline" className="min-h-[40px] sm:min-h-8"
                  onClick={() => setActionTarget({ id: appointment.id, action: "propose" })}
                  data-testid={`button-propose-${appointment.id}`}>
                  <CalendarDays className="h-3 w-3 mr-1" />{t("provider_dashboard.propose_time_btn", "Propose New Time")}
                </Button>
                <Button size="sm" variant="outline" className="min-h-[40px] sm:min-h-8"
                  onClick={() => setActionTarget({ id: appointment.id, action: "no_show" })}
                  data-testid={`button-no-show-${appointment.id}`}>
                  <X className="h-3 w-3 mr-1" />{t("dashboard.no_show", "No Show")}
                </Button>
                <Button size="sm" variant="outline" className="min-h-[40px] sm:min-h-8"
                  onClick={() => setActionTarget({ id: appointment.id, action: "cancel" })}
                  data-testid={`button-cancel-${appointment.id}`}>
                  <X className="h-3 w-3 mr-1" />{t("dashboard.cancel", "Cancel")}
                </Button>
              </>
            )}
          </div>
        )}

        {(canMarkPaid || appointment.status === "completed") && (
          <div className="flex flex-wrap items-center gap-2 ps-0 sm:ps-14 pt-1" onClick={(e) => e.stopPropagation()}>
            {canMarkPaid && (
              <Button size="sm" variant="secondary" className="min-h-[40px] sm:min-h-8" disabled={isMarkingPaid}
                 onClick={() => markPaymentMutation.mutate({ id: appointment.id, status: "paid" })}
                data-testid={`button-mark-paid-${appointment.id}`}>
                {isMarkingPaid ? <Loader2 className="h-3 w-3 mr-1 animate-spin" /> : <Banknote className="h-3 w-3 mr-1" />}
                {t("dashboard.mark_payment_received", "Mark payment received")}
              </Button>
            )}
            {appointment.status === "completed" && (
              (appointment as any).invoiceGenerated ? (
                <>
                  <Button size="sm" variant="outline" className="min-h-[40px] sm:min-h-8" asChild data-testid={`button-download-invoice-${appointment.id}`}>
                    <a href={`/api/invoices/by-appointment/${appointment.id}/download?type=service_invoice&lang=${encodeURIComponent(activeLng)}`} target="_blank" rel="noreferrer">
                      <FileText className="h-3 w-3 mr-1" />{t("split_invoice.type_service", "Service Invoice")}
                    </a>
                  </Button>
                  <Button size="sm" variant="ghost" className="min-h-[40px] sm:min-h-8" asChild data-testid={`button-download-receipt-${appointment.id}`}>
                    <a href={`/api/invoices/by-appointment/${appointment.id}/download?type=payment_receipt&lang=${encodeURIComponent(activeLng)}`} target="_blank" rel="noreferrer">
                      <FileText className="h-3 w-3 mr-1" />{t("split_invoice.payment_receipt", "Receipt")}
                    </a>
                  </Button>
                </>
              ) : (
                <Button size="sm" variant="outline" className="min-h-[40px] sm:min-h-8"
                  disabled={generateInvoiceMutation.isPending && generateInvoiceMutation.variables === appointment.id}
                  onClick={() => generateInvoiceMutation.mutate(appointment.id)}
                  data-testid={`button-generate-invoice-${appointment.id}`}>
                  {generateInvoiceMutation.isPending && generateInvoiceMutation.variables === appointment.id ? <Loader2 className="h-3 w-3 mr-1 animate-spin" /> : <FileText className="h-3 w-3 mr-1" />}
                  {t("provider_dashboard.generate_invoice", "Generate invoice")}
                </Button>
              )
            )}
          </div>
        )}
      </div>
    );
  };

  const todayAppointments = allAppts.filter(a => a.date === todayStr && !terminalStatuses.has(a.status));

  const appointmentTabs = new Set(["upcoming", "active", "history"]);
  const showFilterBar = !activeTab || appointmentTabs.has(activeTab);

  return (
    <>
      {/* Filter bar — only shown on appointment tabs */}
      {showFilterBar && (
        <>
          <div className="mt-4 sm:mt-6 mb-4 flex flex-col sm:flex-row gap-2.5 sm:gap-3">
            <Input
              placeholder={t("provider_dashboard.search_placeholder", "Search by member name, service, or ID...")}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="flex-1 min-h-[40px] sm:min-h-0"
              data-testid="input-search-appointments"
            />
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-full sm:w-[180px] min-h-[40px] sm:min-h-0" data-testid="select-status-filter">
                <SelectValue placeholder={t("provider_dashboard.status", "Status")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("provider_dashboard.all_statuses", "All Statuses")}</SelectItem>
                <SelectItem value="pending">{t("provider_dashboard.status_pending", "Pending")}</SelectItem>
                <SelectItem value="approved">{t("provider_dashboard.status_approved", "Approved")}</SelectItem>
                <SelectItem value="confirmed">{t("provider_dashboard.status_confirmed", "Confirmed")}</SelectItem>
                <SelectItem value="rescheduled">{t("provider_dashboard.status_rescheduled", "Rescheduled")}</SelectItem>
                <SelectItem value="completed">{t("provider_dashboard.status_completed", "Completed")}</SelectItem>
                <SelectItem value="cancelled">{t("provider_dashboard.status_cancelled", "Cancelled")}</SelectItem>
                <SelectItem value="rejected">{t("provider_dashboard.status_rejected", "Rejected")}</SelectItem>
              </SelectContent>
            </Select>
            <Select value={visitTypeFilter} onValueChange={setVisitTypeFilter}>
              <SelectTrigger className="w-full sm:w-[160px] min-h-[40px] sm:min-h-0" data-testid="select-visit-filter">
                <SelectValue placeholder={t("provider_dashboard.visit_type", "Visit Type")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("provider_dashboard.all_types", "All Types")}</SelectItem>
                <SelectItem value="online">{t("provider_dashboard.type_online", "Online")}</SelectItem>
                <SelectItem value="home">{t("provider_dashboard.type_home", "Home Visit")}</SelectItem>
                <SelectItem value="clinic">{t("provider_dashboard.type_clinic", "Clinic")}</SelectItem>
              </SelectContent>
            </Select>
            <Button variant="outline" className="min-h-[40px] sm:min-h-0 w-full sm:w-auto" onClick={() => exportAppointmentsCSV(filterAppointments(allAppts))} data-testid="button-export-csv">
              <Download className="h-4 w-4 me-2" /> {t("provider_dashboard.export_csv", "Export CSV")}
            </Button>
          </div>
          {(searchQuery.trim() || statusFilter !== "all" || visitTypeFilter !== "all") && (
            <p className="text-xs text-muted-foreground mb-3" data-testid="text-filter-count">
               {t("provider_dashboard.showing_count_of", "Showing {{shown}} of {{total}} appointments", { shown: filterAppointments(allAppts).length, total: allAppts.length })}
               {searchQuery.trim() && <> {t("provider_dashboard.matching", "matching")} "<span className="font-semibold text-foreground">{searchQuery.trim()}</span>"</>}
            </p>
          )}
        </>
      )}

      <TabsContent value="upcoming" className="mt-2 space-y-3">
        {/* Today's Schedule — only shown in the Upcoming tab */}
        {todayAppointments.length > 0 && (
          <Card className="mb-4 border-primary/30 bg-primary/5" data-testid="card-today-section">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <CalendarIcon className="h-5 w-5 text-primary" />
                {t("provider_dashboard.todays_schedule", "Today's Schedule")}
                <Badge variant="secondary" className="ml-auto">{todayAppointments.length}</Badge>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {sortByDateAsc(todayAppointments).map((a) => (
                <AppointmentRow key={a.id} appointment={a} />
              ))}
            </CardContent>
          </Card>
        )}
        {(() => {
          const list = sortByDateAsc(filterAppointments(upcomingAppointments));
          const pendingList = list.filter((a) => a.status === "pending");
          const allPendingSelected = pendingList.length > 0 && pendingList.every((a) => selectedIds.has(a.id));
          const selectedPendingIds = pendingList.filter((a) => selectedIds.has(a.id)).map((a) => a.id);
          const isBulking = bulkStatusMutation.isPending;
          return list.length > 0 ? (
            <>
              {pendingList.length > 0 && (
                <div className="rounded-xl border-2 border-amber-400 dark:border-amber-600 bg-amber-50 dark:bg-amber-950/30 p-4 mb-1" data-testid="action-required-inbox">
                  <div className="flex items-center gap-2 mb-3">
                    <div className="h-7 w-7 rounded-full bg-amber-500 flex items-center justify-center shrink-0">
                      <Clock className="h-4 w-4 text-white" />
                    </div>
                    <div>
                      <p className="font-semibold text-amber-800 dark:text-amber-300 text-sm">
                        {t("provider_dashboard.action_required_title", "Action Required — {{count}} appointment request{{s}} awaiting your approval", { count: pendingList.length, s: pendingList.length !== 1 ? "s" : "" })}
                      </p>
                      <p className="text-xs text-amber-700 dark:text-amber-400">
                        {t("provider_dashboard.action_required_desc", "Members are waiting. Approve or reject each request below.")}
                      </p>
                    </div>
                  </div>
                  <div className="space-y-2">
                    {pendingList.map((a) => {
                      const rawPatientName = `${a.patient?.firstName ?? ""} ${a.patient?.lastName ?? ""}`.trim();
                      const patientName = rawPatientName ? localizePersonName(rawPatientName, activeLng) : t("clinical.patient", "Member");
                      const svcName = (a as any).servicePackage?.name ?? (a as any).pricingBreakdown?.servicePackageName ?? ((a as any).service?.name ? localizeMedicalTerm((a as any).service.name, t) : (a.serviceId || ""));
                      const isUpdatingThis = updateStatusMutation.isPending && (updateStatusMutation.variables as any)?.id === a.id;
                      return (
                        <div key={a.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg bg-white dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700 px-3 py-2" data-testid={`inbox-row-${a.id}`}>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-medium text-sm">{patientName}</span>
                              {(a as any).appointmentNumber && (
                                <span className="text-xs font-mono bg-amber-100 dark:bg-amber-900 text-amber-800 dark:text-amber-300 px-1.5 py-0.5 rounded">
                                  {(a as any).appointmentNumber}
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-muted-foreground">{formatDate(a.date) || a.date} · {a.startTime}{svcName ? ` · ${svcName}` : ""}</p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto">
                            <Button size="sm" className="flex-1 sm:flex-initial min-h-[40px] sm:h-8 bg-green-600 hover:bg-green-700 text-white px-3 text-xs" disabled={isUpdatingThis}
                              onClick={() => updateStatusMutation.mutate({ id: a.id, status: "confirmed" })}
                              data-testid={`inbox-approve-${a.id}`}>
                              {isUpdatingThis && (updateStatusMutation.variables as any)?.status === "confirmed" ? <Loader2 className="h-3 w-3 mr-1 animate-spin" /> : <CheckCircle className="h-3 w-3 mr-1" />}
                              {t("dashboard.approve", "Approve")}
                            </Button>
                            <Button size="sm" variant="destructive" className="flex-1 sm:flex-initial min-h-[40px] sm:h-8 px-3 text-xs" disabled={isUpdatingThis}
                              onClick={() => updateStatusMutation.mutate({ id: a.id, status: "rejected" })}
                              data-testid={`inbox-reject-${a.id}`}>
                              {isUpdatingThis && (updateStatusMutation.variables as any)?.status === "rejected" ? <Loader2 className="h-3 w-3 mr-1 animate-spin" /> : <X className="h-3 w-3 mr-1" />}
                              {t("dashboard.reject", "Reject")}
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  {pendingList.length >= 2 && (
                    <div className="flex items-center gap-2 pt-3 mt-3 border-t border-amber-200 dark:border-amber-700/50 flex-wrap">
                      <div className="flex items-center gap-1.5 min-h-[36px] sm:min-h-0">
                        <Checkbox
                          checked={allPendingSelected}
                          onCheckedChange={(v) => {
                            if (v) pendingList.forEach(a => setSelectedIds(s => { const n = new Set(s); n.add(a.id); return n; }));
                            else clearSelected();
                          }}
                          data-testid="checkbox-select-all-pending"
                        />
                        <span className="text-xs text-amber-700 dark:text-amber-400">{t("provider_sweep.select_all_pending", "Select all pending")} ({pendingList.length})</span>
                      </div>
                      {selectedPendingIds.length > 0 && (
                        <>
                          <Badge variant="secondary" className="text-xs">{selectedPendingIds.length} {t("provider_sweep.selected", "selected")}</Badge>
                          <Button size="sm" className="min-h-[38px] sm:h-7 text-xs bg-green-600 hover:bg-green-700 text-white" disabled={isBulking}
                            onClick={() => bulkStatusMutation.mutate({ ids: selectedPendingIds, status: "confirmed" })}
                            data-testid="button-bulk-approve">
                            {isBulking && bulkStatusMutation.variables?.status === "confirmed" ? <Loader2 className="h-3 w-3 mr-1 animate-spin" /> : <CheckCircle className="h-3 w-3 mr-1" />}
                            {t("provider_dashboard.bulk_approve", "Approve selected")}
                          </Button>
                          <Button size="sm" variant="destructive" className="min-h-[38px] sm:h-7 text-xs" disabled={isBulking}
                            onClick={() => bulkStatusMutation.mutate({ ids: selectedPendingIds, status: "rejected" })}
                            data-testid="button-bulk-reject">
                            {isBulking && bulkStatusMutation.variables?.status === "rejected" ? <Loader2 className="h-3 w-3 mr-1 animate-spin" /> : <X className="h-3 w-3 mr-1" />}
                            {t("provider_dashboard.bulk_reject", "Reject selected")}
                          </Button>
                          <Button size="sm" variant="ghost" className="min-h-[38px] sm:h-7 text-xs" disabled={isBulking} onClick={clearSelected} data-testid="button-bulk-clear">
                            {t("provider_dashboard.bulk_clear", "Clear")}
                          </Button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}
              {list.map((a) => (
                <div key={a.id} className="flex items-start gap-2 sm:gap-3">
                  {a.status === "pending" ? (
                    <div className="pt-5 sm:pt-6">
                      <Checkbox checked={selectedIds.has(a.id)} onCheckedChange={() => toggleSelected(a.id)} data-testid={`checkbox-select-${a.id}`} />
                    </div>
                  ) : <div className="hidden sm:block w-4" />}
                  <div className="flex-1 min-w-0"><AppointmentRow appointment={a} /></div>
                </div>
              ))}
            </>
          ) : isLoadingAppointments ? (
            <AppointmentsListSkeleton />
          ) : isErrorAppointments ? (
            renderAppointmentsError("error-provider-appointments-upcoming")
          ) : (
            <SmartEmptyState
              context="provider_pending"
              hasFilter={!!(searchQuery.trim() || statusFilter !== "all" || visitTypeFilter !== "all")}
            />
          );
        })()}
      </TabsContent>

      <TabsContent value="active" className="mt-2 space-y-3">
        {(() => {
          const inProgressList = sortByDateAsc(filterAppointments(activeAppointments.filter(a => a.status === "in_progress")));
          const todayActionable = sortByDateAsc(filterAppointments(activeAppointments.filter(a => a.status !== "in_progress")));
          const pendingTodayList = todayActionable.filter(a => a.status === "pending");
          const allPendingSelected = pendingTodayList.length > 0 && pendingTodayList.every(a => selectedIds.has(a.id));
          const selectedPendingIds = pendingTodayList.filter(a => selectedIds.has(a.id)).map(a => a.id);
          const isBulking = bulkStatusMutation.isPending;
          const isEmpty = inProgressList.length === 0 && todayActionable.length === 0;
          if (isEmpty) {
            return isLoadingAppointments ? <AppointmentsListSkeleton /> : isErrorAppointments ? renderAppointmentsError("error-provider-appointments-active") : (
              <SmartEmptyState
                context="provider_today"
                hasFilter={!!(searchQuery.trim() || visitTypeFilter !== "all")}
              />
            );
          }
          return (
            <>
              {inProgressList.length > 0 && (
                <div className="rounded-xl border-2 border-green-400 dark:border-green-600 bg-green-50 dark:bg-green-950/30 p-4 mb-1" data-testid="in-progress-section">
                  <div className="flex items-center gap-2 mb-3">
                    <div className="h-7 w-7 rounded-full bg-green-500 flex items-center justify-center shrink-0 animate-pulse">
                      <span className="h-3 w-3 rounded-full bg-white" />
                    </div>
                    <p className="font-semibold text-green-800 dark:text-green-300 text-sm">
                      {t("provider_dashboard.in_progress_title", "In Progress — {{count}} active session{{s}}", { count: inProgressList.length, s: inProgressList.length !== 1 ? "s" : "" })}
                    </p>
                  </div>
                  <div className="space-y-2">
                    {inProgressList.map(a => <AppointmentRow key={a.id} appointment={a} />)}
                  </div>
                </div>
              )}
              {pendingTodayList.length > 0 && (
                <div className="rounded-xl border-2 border-amber-400 dark:border-amber-600 bg-amber-50 dark:bg-amber-950/30 p-4 mb-1" data-testid="action-required-today-inbox">
                  <div className="flex items-center gap-2 mb-3">
                    <div className="h-7 w-7 rounded-full bg-amber-500 flex items-center justify-center shrink-0">
                      <Clock className="h-4 w-4 text-white" />
                    </div>
                    <div>
                      <p className="font-semibold text-amber-800 dark:text-amber-300 text-sm">
                        {t("provider_dashboard.action_required_today_title", "Action Required — {{count}} today's request{{s}} awaiting approval", { count: pendingTodayList.length, s: pendingTodayList.length !== 1 ? "s" : "" })}
                      </p>
                      <p className="text-xs text-amber-700 dark:text-amber-400">
                        {t("provider_dashboard.action_required_today_desc", "These members have bookings today and need your confirmation.")}
                      </p>
                    </div>
                  </div>
                  <div className="space-y-2">
                    {pendingTodayList.map(a => {
                      const patientName = `${a.patient?.firstName ?? ""} ${a.patient?.lastName ?? ""}`.trim() || "Member";
                      const svcName = (a as any).servicePackage?.name ?? (a as any).pricingBreakdown?.servicePackageName ?? (a as any).service?.name ?? a.serviceId ?? "";
                      const isUpdatingThis = updateStatusMutation.isPending && (updateStatusMutation.variables as any)?.id === a.id;
                      return (
                        <div key={a.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg bg-white dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700 px-3 py-2" data-testid={`inbox-today-row-${a.id}`}>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-medium text-sm">{patientName}</span>
                              {(a as any).appointmentNumber && (
                                <span className="text-xs font-mono bg-amber-100 dark:bg-amber-900 text-amber-800 dark:text-amber-300 px-1.5 py-0.5 rounded">{(a as any).appointmentNumber}</span>
                              )}
                            </div>
                            <p className="text-xs text-muted-foreground">{formatDate(a.date) || a.date} · {a.startTime}{svcName ? ` · ${svcName}` : ""}</p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto">
                            <Button size="sm" className="flex-1 sm:flex-initial min-h-[40px] sm:h-8 bg-green-600 hover:bg-green-700 text-white px-3 text-xs" disabled={isUpdatingThis}
                              onClick={() => updateStatusMutation.mutate({ id: a.id, status: "confirmed" })}
                              data-testid={`inbox-today-approve-${a.id}`}>
                              {isUpdatingThis && (updateStatusMutation.variables as any)?.status === "confirmed" ? <Loader2 className="h-3 w-3 mr-1 animate-spin" /> : <CheckCircle className="h-3 w-3 mr-1" />}
                              {t("dashboard.approve", "Approve")}
                            </Button>
                            <Button size="sm" variant="destructive" className="flex-1 sm:flex-initial min-h-[40px] sm:h-8 px-3 text-xs" disabled={isUpdatingThis}
                              onClick={() => updateStatusMutation.mutate({ id: a.id, status: "rejected" })}
                              data-testid={`inbox-today-reject-${a.id}`}>
                              {isUpdatingThis && (updateStatusMutation.variables as any)?.status === "rejected" ? <Loader2 className="h-3 w-3 mr-1 animate-spin" /> : <X className="h-3 w-3 mr-1" />}
                              {t("dashboard.reject", "Reject")}
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  {pendingTodayList.length >= 2 && (
                    <div className="flex items-center gap-2 pt-3 mt-3 border-t border-amber-200 dark:border-amber-700/50 flex-wrap">
                      <div className="flex items-center gap-1.5 min-h-[36px] sm:min-h-0">
                        <Checkbox checked={allPendingSelected}
                          onCheckedChange={(v) => {
                            if (v) pendingTodayList.forEach(a => setSelectedIds(s => { const n = new Set(s); n.add(a.id); return n; }));
                            else clearSelected();
                          }}
                          data-testid="checkbox-select-all-today-pending" />
                        <span className="text-xs text-amber-700 dark:text-amber-400">{t("provider_sweep.select_all", "Select all")} ({pendingTodayList.length})</span>
                      </div>
                      {selectedPendingIds.length > 0 && (
                        <>
                          <Badge variant="secondary" className="text-xs">{selectedPendingIds.length} {t("provider_sweep.selected", "selected")}</Badge>
                          <Button size="sm" className="min-h-[38px] sm:h-7 text-xs bg-green-600 hover:bg-green-700 text-white" disabled={isBulking}
                            onClick={() => bulkStatusMutation.mutate({ ids: selectedPendingIds, status: "confirmed" })}
                            data-testid="button-bulk-today-approve">
                            {isBulking ? <Loader2 className="h-3 w-3 mr-1 animate-spin" /> : <CheckCircle className="h-3 w-3 mr-1" />}
                            {t("provider_dashboard.bulk_approve", "Approve selected")}
                          </Button>
                          <Button size="sm" variant="destructive" className="min-h-[38px] sm:h-7 text-xs" disabled={isBulking}
                            onClick={() => bulkStatusMutation.mutate({ ids: selectedPendingIds, status: "rejected" })}
                            data-testid="button-bulk-today-reject">
                            {isBulking ? <Loader2 className="h-3 w-3 mr-1 animate-spin" /> : <X className="h-3 w-3 mr-1" />}
                            {t("provider_dashboard.bulk_reject", "Reject selected")}
                          </Button>
                          <Button size="sm" variant="ghost" className="min-h-[38px] sm:h-7 text-xs" disabled={isBulking} onClick={clearSelected}>
                            {t("provider_dashboard.bulk_clear", "Clear")}
                          </Button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}
              {todayActionable.filter(a => a.status !== "pending").map(a => <AppointmentRow key={a.id} appointment={a} />)}
            </>
          );
        })()}
      </TabsContent>

      <TabsContent value="history" className="mt-2 space-y-3">
        {(() => {
          const list = sortByDateDesc(filterAppointments(historyAppointments));
          return list.length > 0 ? list.map((a) => <AppointmentRow key={a.id} appointment={a} />) : isLoadingAppointments ? <AppointmentsListSkeleton /> : isErrorAppointments ? renderAppointmentsError("error-provider-appointments-history") : (
            <SmartEmptyState
              context="provider_history"
              hasFilter={!!(searchQuery.trim() || statusFilter !== "all" || visitTypeFilter !== "all")}
            />
          );
        })()}
      </TabsContent>

      <TabsContent value="calendar" className="mt-2">
        {(() => {
          const counts: Record<string, number> = {};
          allAppts.forEach((a) => { counts[a.date] = (counts[a.date] || 0) + 1; });
          const toLocalIso = (d: Date) => localYmd(d);
          const todayStr = getTodayYmdInTz(userTz);
          const parseD = (s: string) => parseAppointmentDateTime(s) ?? new Date();
          const selectedDate = parseD(selectedCalendarDate);

          const useIranian = isIranianLocale(activeLng);

          // Week helpers (Saturday start for Iranian calendar, Monday otherwise)
          const getWeekStart = (d: Date) => {
            if (useIranian) return getIranianWeekStart(d);
            const r = new Date(d); const day = r.getDay();
            r.setDate(r.getDate() - (day === 0 ? 6 : day - 1)); r.setHours(0, 0, 0, 0); return r;
          };
          const weekStart = getWeekStart(selectedDate);
          const weekDays = Array.from({ length: 7 }, (_, i) => {
            const d = new Date(weekStart); d.setDate(d.getDate() + i); return d;
          });

          // Month helpers
          const iranianSel = useIranian ? gregorianToIranian(selectedDate) : null;
          const monthYear = selectedDate.getFullYear();
          const monthIdx = selectedDate.getMonth();
          const monthStart = new Date(monthYear, monthIdx, 1);
          const monthEnd = new Date(monthYear, monthIdx + 1, 0);
          const firstDow = monthStart.getDay() === 0 ? 6 : monthStart.getDay() - 1;
          const totalCells = Math.ceil((firstDow + monthEnd.getDate()) / 7) * 7;
          const monthCells: Array<Date | null> = useIranian && iranianSel
            ? getIranianMonthGrid(iranianSel.jy, iranianSel.jm).map((c) => (c.inMonth ? c.date : null))
            : Array.from({ length: totalCells }, (_, i) => {
                const dayNum = i - firstDow + 1;
                return dayNum >= 1 && dayNum <= monthEnd.getDate()
                  ? new Date(monthYear, monthIdx, dayNum) : null;
              });

          const formatDayNum = (d: Date) =>
            useIranian ? toPersianDigits(gregorianToIranian(d).jd) : String(d.getDate());

          const navigate = (dir: number) => {
            const d = parseD(selectedCalendarDate);
            if (calendarView === "week") d.setDate(d.getDate() + dir * 7);
            else if (calendarView === "month") {
              if (useIranian) {
                setSelectedCalendarDate(toLocalIso(addIranianMonths(d, dir)));
                return;
              }
              d.setMonth(d.getMonth() + dir);
            } else d.setDate(d.getDate() + dir);
            setSelectedCalendarDate(toLocalIso(d));
          };

          const periodLabel = calendarView === "day"
            ? formatDate(selectedDate, { weekday: "long", month: "long", day: "numeric", year: "numeric" })
            : calendarView === "week"
            ? `${formatDate(weekStart, { month: "short", day: "numeric" })} – ${formatDate(weekDays[6], { month: "short", day: "numeric", year: "numeric" })}`
            : useIranian && iranianSel
            ? formatIranianMonthYear(iranianSel.jy, iranianSel.jm)
            : formatDate(selectedDate, { month: "long", year: "numeric" });

          const dayAppointments = sortByDateAsc(allAppts.filter((a) => a.date === selectedCalendarDate));

          return (
            <div className="space-y-4">
              {/* View toggle + navigation */}
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                <div className="flex gap-1 p-1 bg-muted rounded-lg w-full sm:w-auto">
                  {(["day", "week", "month"] as const).map((v) => (
                    <button key={v} onClick={() => setCalendarView(v)}
                      className={`flex-1 sm:flex-initial min-h-[38px] sm:min-h-0 px-3 py-1.5 text-sm rounded-md font-medium transition-all ${calendarView === v ? "bg-background shadow text-foreground" : "text-muted-foreground hover:text-foreground"}`}
                      data-testid={`btn-calendar-${v}`}>
                      {v === "day" ? t("provider_dashboard.cal_day", "Day") : v === "week" ? t("provider_dashboard.cal_week", "Week") : t("provider_dashboard.cal_month", "Month")}
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                  <Button variant="outline" size="sm" className="min-h-[40px] sm:min-h-[36px]" onClick={() => navigate(-1)} data-testid="btn-calendar-prev">
                    <ChevronLeft className="h-4 w-4 rtl:rotate-180" />
                  </Button>
                  <span className="text-sm font-medium min-w-0 sm:min-w-[180px] text-center flex-1 sm:flex-initial break-words">{periodLabel}</span>
                  <Button variant="outline" size="sm" className="min-h-[40px] sm:min-h-[36px]" onClick={() => navigate(1)} data-testid="btn-calendar-next">
                    <ChevronRight className="h-4 w-4 rtl:rotate-180" />
                  </Button>
                  <Button variant="outline" size="sm" className="min-h-[40px] sm:min-h-[36px]" onClick={() => setSelectedCalendarDate(todayStr)} data-testid="btn-calendar-today">
                    {t("provider_dashboard.cal_today", "Today")}
                  </Button>
                </div>
              </div>

              {/* Day view */}
              {calendarView === "day" && (
                <div className="grid grid-cols-1 lg:grid-cols-[auto_1fr] gap-6">
                  <Card>
                    <CardContent className="p-2.5 sm:p-3 flex flex-col items-center">
                      <PanelErrorBoundary>
                        <Suspense fallback={<Skeleton className="h-[300px] w-[280px] rounded-md" />}>
                          <Calendar
                            mode="single"
                            locale={calendarLocale}
                            selected={selectedDate}
                            onSelect={(d) => d && setSelectedCalendarDate(toLocalIso(d))}
                            modifiers={{ hasAppt: (d: Date) => !!counts[toLocalIso(d)] }}
                            modifiersClassNames={{ hasAppt: "bg-primary/15 font-bold rounded-md" }}
                            data-testid="calendar-view"
                          />
                        </Suspense>
                      </PanelErrorBoundary>
                      <p className="text-xs text-muted-foreground mt-2 text-center">
                        {t("provider_dashboard.highlighted_dates", "Highlighted dates have appointments")}
                      </p>
                    </CardContent>
                  </Card>
                  <div className="space-y-3">
                    <h3 className="font-semibold text-lg" data-testid="text-selected-date">
                      {formatDate(selectedDate, { weekday: "long", month: "long", day: "numeric", year: "numeric" })}
                      <Badge variant="secondary" className="ml-2">{dayAppointments.length}</Badge>
                    </h3>
                    {dayAppointments.length > 0
                      ? dayAppointments.map((a) => <AppointmentRow key={a.id} appointment={a} />)
                      : <div className="text-center py-8 text-muted-foreground" data-testid="empty-calendar-day">{t("provider_dashboard.empty_calendar_day", "No appointments on this day")}</div>
                    }
                  </div>
                </div>
              )}

              {/* Week view */}
              {calendarView === "week" && (
                <>
                  <div className="md:hidden space-y-2.5" data-testid="calendar-week-view-mobile">
                    {weekDays.map((d, i) => {
                      const iso = toLocalIso(d);
                      const isToday = iso === todayStr;
                      const isSelected = iso === selectedCalendarDate;
                      const appts = sortByDateAsc(allAppts.filter((a) => a.date === iso));
                      return (
                        <div
                          key={i}
                          className={`rounded-xl border bg-card overflow-hidden ${isSelected ? "border-primary" : ""}`}
                        >
                          <button
                            type="button"
                            onClick={() => setSelectedCalendarDate(iso)}
                            className={`w-full flex items-center justify-between px-3.5 py-2.5 border-b text-start transition-colors min-h-[44px] ${isSelected ? "bg-primary/10" : "bg-muted/30"}`}
                            data-testid={`week-day-mobile-${i}`}
                          >
                            <div className="flex items-center gap-2.5">
                              <span className={`text-sm font-semibold w-7 h-7 flex items-center justify-center rounded-full shrink-0 ${isToday ? "bg-primary text-primary-foreground" : isSelected ? "bg-primary/20 text-primary" : "bg-background border"}`}>
                                {formatDayNum(d)}
                              </span>
                              <span className="text-sm font-medium">{formatDate(d, { weekday: "long" })}</span>
                            </div>
                            <Badge variant="secondary" className="text-xs tabular-nums">{appts.length}</Badge>
                          </button>
                          {appts.length > 0 && (
                            <div className="p-2.5 space-y-2">
                              {appts.map((a) => (
                                <button
                                  key={a.id}
                                  type="button"
                                  onClick={() => openApptDetails(a)}
                                  className="w-full text-start text-xs p-2.5 rounded-lg bg-primary/10 hover:bg-primary/20 border border-primary/20 transition-colors space-y-1 min-h-[44px]"
                                  data-testid={`week-appt-mobile-${a.id}`}
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-semibold">{a.startTime}</span>
                                    <StatusBadge status={a.status} className="text-[10px]" />
                                  </div>
                                  <p className="font-medium text-foreground break-words">
                                    {(a as any).servicePackage?.name ?? (a as any).pricingBreakdown?.servicePackageName ?? ((a as any).service?.name ? localizeMedicalTerm((a as any).service.name, t) : t("provider_dashboard.appointment", "Appointment"))}
                                  </p>
                                  <p className="text-muted-foreground break-words">
                                    {localizePersonName(`${a.patient?.firstName ?? ""} ${a.patient?.lastName ?? ""}`.trim(), activeLng)}
                                  </p>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  <div className="hidden md:block border rounded-lg overflow-x-auto" data-testid="calendar-week-view">
                    <div className="grid grid-cols-7 divide-x min-w-[640px]">
                      {weekDays.map((d, i) => {
                        const iso = toLocalIso(d);
                        const isToday = iso === todayStr;
                        const isSelected = iso === selectedCalendarDate;
                        const appts = sortByDateAsc(allAppts.filter((a) => a.date === iso));
                        return (
                          <div key={i} className="flex flex-col min-w-0">
                            <button
                              onClick={() => setSelectedCalendarDate(iso)}
                              className={`p-2 text-center border-b hover:bg-muted/50 transition-colors ${isSelected ? "bg-primary/10" : ""}`}
                              data-testid={`week-day-${i}`}>
                              <div className="text-xs text-muted-foreground">{formatDate(d, { weekday: "short" })}</div>
                              <div className={`text-sm font-semibold mx-auto w-7 h-7 flex items-center justify-center rounded-full ${isToday ? "bg-primary text-primary-foreground" : isSelected ? "bg-primary/20 text-primary" : ""}`}>
                                {formatDayNum(d)}
                              </div>
                            </button>
                            <div className="flex-1 p-1 space-y-1 min-h-[160px] overflow-y-auto bg-background">
                              {appts.map((a) => (
                                <button
                                  key={a.id}
                                  onClick={() => openApptDetails(a)}
                                  className="w-full text-left text-xs p-1.5 rounded bg-primary/10 hover:bg-primary/20 border border-primary/20 transition-colors"
                                  data-testid={`week-appt-${a.id}`}>
                                  <div className="font-medium truncate">{a.startTime}</div>
                                  <div className="truncate text-muted-foreground">{(a as any).servicePackage?.name ?? (a as any).pricingBreakdown?.servicePackageName ?? ((a as any).service?.name ? localizeMedicalTerm((a as any).service.name, t) : t("provider_dashboard.appointment", "Appointment"))}</div>
                                </button>
                              ))}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </>
              )}

              {/* Month view */}
              {calendarView === "month" && (
                <div data-testid="calendar-month-view">
                  <div className="grid grid-cols-7 mb-1">
                    {useIranian
                      ? IRANIAN_WEEKDAYS_SHORT.map((wd) => (
                          <div key={wd} className="text-xs text-center font-medium text-muted-foreground py-2">
                            {wd}
                          </div>
                        ))
                      : [
                          ["mon_short", "Mon"], ["tue_short", "Tue"], ["wed_short", "Wed"],
                          ["thu_short", "Thu"], ["fri_short", "Fri"], ["sat_short", "Sat"], ["sun_short", "Sun"],
                        ].map(([key, fallback]) => (
                          <div key={key} className="text-xs text-center font-medium text-muted-foreground py-2">
                            {t(`provider_sweep.days.${key}`, fallback)}
                          </div>
                        ))}
                  </div>
                  <div className="grid grid-cols-7 gap-0.5 sm:gap-1">
                    {monthCells.map((d, i) => {
                      if (!d) return <div key={i} />;
                      const iso = toLocalIso(d);
                      const count = counts[iso] || 0;
                      const isToday = iso === todayStr;
                      const isSelected = iso === selectedCalendarDate;
                      return (
                        <button
                          key={i}
                          onClick={() => { setSelectedCalendarDate(iso); setCalendarView("day"); }}
                          className={`aspect-square min-h-[44px] flex flex-col items-center justify-center rounded-lg border transition-colors hover:bg-muted/60 p-0.5 sm:p-1 ${isSelected ? "border-primary bg-primary/10" : "border-transparent"}`}
                          data-testid={`month-day-${iso}`}>
                          <span className={`text-sm w-7 h-7 flex items-center justify-center rounded-full ${isToday ? "bg-primary text-primary-foreground" : ""} ${count > 0 ? "font-semibold" : ""}`}>
                            {formatDayNum(d)}
                          </span>
                          {count > 0 && (
                            <span className="mt-0.5 text-[10px] text-primary font-medium">
                              {useIranian ? toPersianDigits(count) : count}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          );
        })()}
      </TabsContent>

      {/* Appointment details modal */}
      <Dialog open={!!selectedAppt && !actionTarget} onOpenChange={(open) => { if (!open) setSelectedAppt(null); }}>
        <DialogContent className="w-[calc(100%-1.5rem)] max-w-lg max-h-[90dvh] overflow-y-auto p-4 sm:p-6" data-testid="dialog-appointment-details">
          <DialogHeader>
            <DialogTitle>{t("provider_dashboard.appointment_details", "Appointment details")}</DialogTitle>
          </DialogHeader>
          {selectedAppt && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                <div>
                  <p className="text-muted-foreground">{t("provider_dashboard.patient_label", "Member")}</p>
                  <p className="font-medium">{localizePersonName(`${selectedAppt.patient?.firstName ?? ""} ${selectedAppt.patient?.lastName ?? ""}`.trim(), activeLng)}</p>
                </div>
                <div>
                  <p className="text-muted-foreground">{t("provider_dashboard.status_label", "Status")}</p>
                  <div className="space-y-0.5">
                    <StatusBadge status={selectedAppt.status} />
                    <AppointmentTimeContext
                      date={selectedAppt.date}
                      startTime={selectedAppt.startTime}
                      startAtUtc={(selectedAppt as any).startAt}
                      status={selectedAppt.status}
                      className="text-muted-foreground"
                    />
                  </div>
                </div>
                <div>
                  <p className="text-muted-foreground">{t("provider_dashboard.date_time_label", "Date & time")}</p>
                  <p className="font-medium">
                    {formatDate(selectedAppt.date) || selectedAppt.date} · {selectedAppt.startTime}
                    {(selectedAppt as any).endTime && ` - ${(selectedAppt as any).endTime}`}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground">{t("provider_dashboard.visit_type_label", "Visit type")}</p>
                  <p className="font-medium capitalize">{t(`provider_dashboard.type_${selectedAppt.visitType}`, selectedAppt.visitType)}</p>
                </div>
                <div>
                  <p className="text-muted-foreground">{t("provider_dashboard.service_label", "Service")}</p>
                  <p className="font-medium">{(selectedAppt as any).servicePackage?.name ?? (selectedAppt as any).pricingBreakdown?.servicePackageName ?? ((selectedAppt as any).service?.name ? localizeMedicalTerm((selectedAppt as any).service.name, t) : "—")}</p>
                </div>
                {(() => {
                  const selPay = (selectedAppt as any).payment;
                  const selPayStatus =
                    selPay?.status ||
                    ((selectedAppt as any).paymentStatus === "completed" ? "paid" : (selectedAppt as any).paymentStatus) ||
                    "pending";
                  const selPayMethod = selPay?.paymentMethod ? String(selPay.paymentMethod).toLowerCase() : "";
                  return (
                    <div>
                      <p className="text-muted-foreground">{t("provider_dashboard.payment_status", "Payment Status")}</p>
                      <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                        {selPayMethod && (
                          <span className="font-medium capitalize text-xs">
                            {t(
                              `provider_dashboard.payment_${selPayMethod}`,
                              reportPaymentMethodLabel(t, selPayMethod),
                            )}
                          </span>
                        )}
                        <StatusBadge status={selPayStatus} domain="payment" data-testid="modal-payment-status-badge" />
                      </div>
                    </div>
                  );
                })()}
                {(selectedAppt as any).providerFinancials && (
                  <div>
                    <p className="text-muted-foreground">{t("provider_dashboard.provider_earnings_label", "Provider earnings")}</p>
                    <p className="font-medium">
                      {formatInCurrency(
                        Number((selectedAppt as any).providerFinancials.providerNetEarningsLocal ?? 0),
                        (selectedAppt as any).providerFinancials.currency ?? "USD",
                      )}
                    </p>
                  </div>
                )}
              </div>
              {(() => {
                const selectedRootId =
                  (selectedAppt as any).rootAppointmentId ||
                  (selectedAppt as any).parentAppointmentId ||
                  selectedAppt.id;
                const seriesSiblings = allAppts
                  .filter((x: any) => (x.rootAppointmentId || x.parentAppointmentId || x.id) === selectedRootId)
                  .sort((a: any, b: any) => `${a.date} ${a.startTime}`.localeCompare(`${b.date} ${b.startTime}`));
                if (seriesSiblings.length <= 1) return null;
                return (
                  <div className="rounded-lg border bg-muted/30 p-3 space-y-2" data-testid="modal-series-sessions">
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground flex items-center gap-1.5">
                      <CalendarDays className="h-3.5 w-3.5" />
                      {t("appt_details.booked_sessions_series", "Booked sessions ({{count}})", {
                        count: seriesSiblings.length,
                      })}
                    </p>
                    <div className="space-y-1.5">
                      {seriesSiblings.map((sess: any, idx: number) => {
                        const sPay = sess.payment;
                        const sPayStatus =
                          sPay?.status ||
                          (sess.paymentStatus === "completed" ? "paid" : sess.paymentStatus) ||
                          "pending";
                        const sPayMethod = sPay?.paymentMethod ? String(sPay.paymentMethod).toLowerCase() : "";
                        return (
                          <div
                            key={sess.id}
                            className={`flex flex-wrap items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-xs ${
                              sess.id === selectedAppt.id ? "border-primary/40 bg-primary/5" : "bg-background/70"
                            }`}
                            data-testid={`modal-series-session-${idx + 1}`}
                          >
                            <div className="flex flex-wrap items-center gap-2 min-w-0">
                              <span className="font-semibold">
                                {t("appt_action.session_n", "Session {{number}}", {
                                  number: sess.sessionIndex ?? idx + 1,
                                })}
                              </span>
                              <span className="text-muted-foreground tabular-nums">
                                {formatDate(sess.date) || sess.date} · {sess.startTime}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                              <StatusBadge status={sess.status} className="text-[10px] py-0 h-4" />
                              <StatusBadge
                                status={sPayStatus}
                                domain="payment"
                                className="text-[10px] py-0 h-4"
                                data-testid={`modal-series-session-payment-${idx + 1}`}
                              />
                              {sPayMethod && (
                                <span className="text-[10px] text-muted-foreground capitalize">
                                  {reportPaymentMethodLabel(t, sPayMethod)}
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}
              {(selectedAppt as any).providerFinancials && (
                <div className="rounded-lg border bg-muted/30 p-3 space-y-1 text-sm">
                  <p className="font-semibold">{t("provider_dashboard.provider_settlement", "Provider settlement")}</p>
                  <div className="flex justify-between gap-4">
                    <span className="text-muted-foreground">{t("provider_dashboard.gross_earnings", "Gross earnings")}</span>
                    <span>{formatInCurrency(Number((selectedAppt as any).providerFinancials.providerGrossPayoutLocal ?? 0), (selectedAppt as any).providerFinancials.currency ?? "USD")}</span>
                  </div>
                  {Number((selectedAppt as any).providerFinancials.providerCommissionLocal ?? 0) > 0 && (
                    <div className="flex justify-between gap-4">
                      <span className="text-muted-foreground">{t("provider_dashboard.provider_side_commission", "Provider-side commission")}</span>
                      <span>−{formatInCurrency(Number((selectedAppt as any).providerFinancials.providerCommissionLocal), (selectedAppt as any).providerFinancials.currency ?? "USD")}</span>
                    </div>
                  )}
                  <div className="flex justify-between gap-4 font-semibold border-t pt-1">
                      <span>{t("provider_dashboard.net_earnings", "Net earnings")}</span>
                    <span>{formatInCurrency(Number((selectedAppt as any).providerFinancials.providerNetEarningsLocal ?? 0), (selectedAppt as any).providerFinancials.currency ?? "USD")}</span>
                  </div>
                </div>
              )}
              {(selectedAppt as any).patientAddress && (
                <div>
                  <p className="text-muted-foreground text-sm">{t("provider_dashboard.address_label", "Address")}</p>
                  <p className="text-sm">{localizePlace((selectedAppt as any).patientAddress, activeLng)}</p>
                </div>
              )}
              {(selectedAppt as any).appointmentNumber && (
                <div>
                  <p className="text-muted-foreground text-xs">{t("provider_dashboard.ref_label", "Reference")}</p>
                  <span className="font-mono text-xs bg-muted px-1.5 py-0.5 rounded">{(selectedAppt as any).appointmentNumber}</span>
                </div>
              )}
              {selectedAppt.notes && (
                <div>
                   <p className="text-muted-foreground text-sm">{t("provider_dashboard.patient_notes", "Member notes")}</p>
                  <p className="text-sm">{selectedAppt.notes}</p>
                </div>
              )}
              {(selectedAppt as any).isRescheduled && (
                <div className="rounded-lg border bg-muted/30 p-3 space-y-2" data-testid="section-reschedule-history">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground flex items-center gap-1.5">
                    <CalendarClock className="h-3.5 w-3.5" />{t("provider_dashboard.reschedule_history", "Reschedule history")}
                  </p>
                  {(() => {
                    const reschedules = (selectedApptEvents ?? []).filter((e: any) => e.action === "reschedule");
                    const original = (selectedAppt as any).originalDate;
                    const steps: Array<{ date: string; start: string; end: string; label: string; current?: boolean }> = [];
                    if (original) steps.push({ date: original, start: (selectedAppt as any).originalStartTime ?? "", end: (selectedAppt as any).originalEndTime ?? "", label: t("provider_dashboard.original", "Original") });
                    reschedules.forEach((ev: any, i: number) => {
                      try {
                        const m = ev.metadata ? JSON.parse(ev.metadata) : null;
                        if (m?.to?.date) steps.push({ date: m.to.date, start: m.to.startTime ?? "", end: m.to.endTime ?? "", label: i === reschedules.length - 1 ? "Current" : `Move ${i + 1}`, current: i === reschedules.length - 1 });
                      } catch { }
                    });
                    if (steps.length === 0) return <p className="text-xs text-muted-foreground" data-testid="text-reschedule-history-empty">{t("provider_dashboard.rescheduled_details_hint", "This appointment has been rescheduled. Open the full details page for more information.")}</p>;
                    return (
                      <ol className="space-y-1.5" data-testid="list-reschedule-steps-modal">
                        {steps.map((step, idx) => (
                          <li key={idx} className={`flex items-center gap-2 text-xs rounded px-2 py-1.5 ${step.current ? "bg-primary/10 text-primary font-medium" : "text-muted-foreground"}`} data-testid={`reschedule-step-modal-${idx}`}>
                            {step.current ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> : <CalendarIcon className="h-3.5 w-3.5 shrink-0" />}
                            <span className="font-medium w-14 shrink-0">{step.label}</span>
                            <span>{formatDate(step.date) || step.date}{step.start ? ` · ${step.start}${step.end ? `–${step.end}` : ""}` : ""}</span>
                          </li>
                        ))}
                      </ol>
                    );
                  })()}
                </div>
              )}
              <div className="space-y-2">
                <p className="text-sm font-medium flex items-center gap-1">
                  <MessageSquare className="h-4 w-4" /> {t("provider_dashboard.private_note_label", "Private note (only you)")}
                </p>
                <Textarea
                  value={privateNoteDraft}
                  onChange={(e) => { setPrivateNoteDraft(e.target.value); setNoteIsDirty(true); }}
                  rows={3}
                  placeholder={t("provider_dashboard.private_note_placeholder", "Internal notes about this appointment...")}
                  data-testid="textarea-private-note"
                />
                <Button size="sm" className="w-full sm:w-auto min-h-[40px] sm:min-h-0"
                  onClick={() => savePrivateNoteMutation.mutate({ id: selectedAppt.id, privateNote: privateNoteDraft })}
                  disabled={savePrivateNoteMutation.isPending}
                  data-testid="button-save-private-note">
                  {savePrivateNoteMutation.isPending && <Loader2 className="h-3 w-3 mr-1 animate-spin" />}
                  {t("provider_dashboard.save_note_btn", "Save note")}
                </Button>
              </div>
              {selectedApptEvents && selectedApptEvents.length > 0 && (
                <div className="space-y-2" data-testid="section-appointment-timeline-modal">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    {t("provider_dashboard.timeline_label", "Activity timeline")}
                  </p>
                  <PanelErrorBoundary>
                    <Suspense fallback={<Skeleton className="h-24 w-full rounded-md" />}>
                      <AppointmentTimeline events={selectedApptEvents} />
                    </Suspense>
                  </PanelErrorBoundary>
                </div>
              )}
            </div>
          )}
          <DialogFooter className="flex-col-reverse sm:flex-row gap-2">
            {selectedAppt && (
              <Button
                variant="outline"
                className="w-full sm:w-auto min-h-[44px] sm:min-h-0"
                onClick={() => { setClinicalWorkspaceAppt(selectedAppt); setSelectedAppt(null); }}
                data-testid="button-open-clinical-workspace"
              >
                <Stethoscope className="h-4 w-4 mr-2" />
                {t("provider_dashboard.clinical_workspace_btn", "Clinical Workspace")}
              </Button>
            )}
            {selectedAppt && ["approved", "confirmed", "rescheduled"].includes(selectedAppt.status) && (
              <Button variant="outline" className="w-full sm:w-auto min-h-[44px] sm:min-h-0" onClick={() => setActionTarget({ id: selectedAppt.id, action: "reschedule" })} data-testid="button-open-reschedule">
                <CalendarDays className="h-4 w-4 mr-2" /> {t("provider_dashboard.reschedule_btn", "Reschedule")}
              </Button>
            )}
            <Button variant="ghost" className="w-full sm:w-auto min-h-[44px] sm:min-h-0" onClick={() => setSelectedAppt(null)}>{t("provider_dashboard.close_btn", "Close")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Clinical Workspace Panel */}
      {clinicalWorkspaceAppt && (
        <PanelErrorBoundary>
          <Suspense fallback={null}>
            <ClinicalWorkspacePanel
              open={!!clinicalWorkspaceAppt}
              onClose={() => setClinicalWorkspaceAppt(null)}
              appointment={{
                id: clinicalWorkspaceAppt.id,
                status: clinicalWorkspaceAppt.status,
                patientId: clinicalWorkspaceAppt.patientId,
                date: clinicalWorkspaceAppt.date,
                startTime: clinicalWorkspaceAppt.startTime,
                notes: clinicalWorkspaceAppt.notes,
                privateNote: (clinicalWorkspaceAppt as any).privateNote,
                serviceId: (clinicalWorkspaceAppt as any).serviceId ?? null,
                outcomeNote: (clinicalWorkspaceAppt as any).outcomeNote,
                followUpRecommended: (clinicalWorkspaceAppt as any).followUpRecommended,
                referralNeeded: (clinicalWorkspaceAppt as any).referralNeeded,
                followUpRecommendedAt: (clinicalWorkspaceAppt as any).followUpRecommendedAt,
                intakeResponses: (clinicalWorkspaceAppt as any).intakeResponses,
                appointmentNumber: (clinicalWorkspaceAppt as any).appointmentNumber,
                service: (clinicalWorkspaceAppt as any).service,
                patient: clinicalWorkspaceAppt.patient,
              }}
            />
          </Suspense>
        </PanelErrorBoundary>
      )}

      <AppointmentActionDialog
        appointmentId={actionTarget?.id ?? null}
        action={actionTarget?.action ?? "cancel"}
        open={!!actionTarget}
        onOpenChange={(open) => !open && setActionTarget(null)}
        invalidateKeys={[["/api/appointments/provider"]]}
      />

      {/* ── Patient Sign-off PIN Gate ─────────────────────────────────────────── */}
      <Dialog open={pinDialogOpen} onOpenChange={(o) => { if (!o) { setPinDialogOpen(false); setPendingCompleteId(null); setPinValue(""); setPinError(""); } }}>
        <DialogContent className="w-[calc(100%-1.5rem)] max-w-sm max-h-[90dvh] overflow-y-auto p-4 sm:p-6" data-testid="dialog-pin-gate">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CheckCircle2 className="h-5 w-5 text-green-600 dark:text-green-400" />
               {t("provider_dashboard.patient_signoff_required", "Member Sign-off Required")}
            </DialogTitle>
            <DialogFooter className="hidden" />
          </DialogHeader>
          <div className="space-y-4 py-2">
            <p className="text-sm text-muted-foreground leading-relaxed">
              {t("provider_dashboard.signoff_code_help", "Ask the member for their 4-digit sign-off code and enter it below to formally close this session. This creates an immutable completion record.")}
            </p>

            {/* 4-digit PIN input boxes */}
            <div className="flex items-center justify-center gap-3">
              {[0, 1, 2, 3].map((i) => (
                <input
                  key={i}
                  type="text"
                  inputMode="numeric"
                  maxLength={1}
                  value={pinValue[i] || ""}
                  onChange={(e) => {
                    const val = e.target.value.replace(/\D/g, "");
                    const arr = pinValue.split("");
                    arr[i] = val;
                    const next = arr.join("").slice(0, 4);
                    setPinValue(next);
                    setPinError("");
                    if (val && i < 3) {
                      const sibling = e.currentTarget.parentElement?.children[i + 1] as HTMLInputElement;
                      sibling?.focus();
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Backspace" && !pinValue[i] && i > 0) {
                      const sibling = (e.currentTarget.parentElement?.children[i - 1]) as HTMLInputElement;
                      sibling?.focus();
                    }
                  }}
                  className={`w-12 h-12 sm:w-14 sm:h-14 text-2xl font-bold text-center rounded-xl border-2 bg-background outline-none transition-colors focus:border-primary ${pinError ? "border-destructive" : "border-border"}`}
                  data-testid={`input-pin-digit-${i}`}
                />
              ))}
            </div>

            {pinError && (
              <p className="text-sm text-destructive text-center" data-testid="text-pin-error">{pinError}</p>
            )}
          </div>

          <DialogFooter className="flex-col-reverse sm:flex-row gap-2">
            <Button variant="outline" className="w-full sm:w-auto min-h-[44px] sm:min-h-0" onClick={() => { setPinDialogOpen(false); setPendingCompleteId(null); setPinValue(""); setPinError(""); }} data-testid="button-pin-cancel">
              {t("common.cancel", "Cancel")}
            </Button>
            <Button
              className="w-full sm:w-auto min-h-[44px] sm:min-h-0 bg-green-600 hover:bg-green-700 text-white"
              disabled={updateStatusMutation.isPending}
              onClick={() => {
                if (pinValue.length !== 4) { setPinError(t("provider_dashboard.signoff_code_required", "Please enter the full 4-digit code.")); return; }
                if (pendingCompleteId) {
                  updateStatusMutation.mutate({ id: pendingCompleteId, status: "completed", signOffCode: pinValue });
                  setPinDialogOpen(false);
                  setPendingCompleteId(null);
                  setPinValue("");
                  setPinError("");
                }
              }}
              data-testid="button-pin-confirm"
            >
              {updateStatusMutation.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <CheckCircle className="h-4 w-4 mr-2" />}
              {t("provider_dashboard.confirm_session_complete", "Confirm session complete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
