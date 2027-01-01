import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { formatInCurrency } from "@/lib/currency";
import { formatDate } from "@/lib/datetime";
import { reportStatusLabel } from "@/lib/report-localization";
import { Loader2, AlertTriangle, RefreshCw, X, UserX, Wallet, Clock, CheckCircle2, CalendarDays } from "lucide-react";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { localizeErrorMessage } from "@shared/error-localization";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";

export type AppointmentAction = "cancel" | "reschedule" | "no_show" | "propose";

interface SeriesQuoteSession {
  id: string;
  sessionIndex: number;
  appointmentNumber?: string | null;
  date: string;
  startTime: string;
  endTime?: string | null;
  status: string;
  refundStatus?: string | null;
  refundAmount?: string | null;
  isParent?: boolean;
  isCurrent?: boolean;
  canCancel: boolean;
  cannotCancelReason?: string;
  hoursBeforeStart: number | null;
  shareLocal?: number;
  quoteRefundLocal?: number;
  quotePolicy?: string;
}

interface QuoteResponse {
  canPerform: boolean;
  reason?: string;
  toStatus?: string;
  hoursBeforeStart: number | null;
  refund: {
    amount: number;
    policy: string;
    reason: string;
    hoursBeforeStart: number | null;
  };
  reasonCodes: string[];
  /** ISO-4217 currency that refund.amount is denominated in (e.g. "HUF", "IRR", "USD"). */
  displayCurrency?: string;
  paymentMethod?: string;
  refundDestination?: "wallet" | "card" | "cash" | "bank_transfer" | "mixed" | "none";
  seriesSessions?: SeriesQuoteSession[];
  selectedSessionIds?: string[];
}

function getRefundPreviewNotice(destination: string | undefined, t: any): string {
  switch (destination) {
    case "cash":
      return t("appt_action.refund_notice_cash", "No wallet credit. The provider should return the cash refund directly to the member.");
    case "bank_transfer":
      return t("appt_action.refund_notice_net_banking", "Refund will be returned to the original Net Banking account (typically 5–10 business days).");
    case "card":
      return t("appt_action.refund_notice_card", "Refund will be returned to the original card (typically 5–10 business days).");
    case "mixed":
      return t("appt_action.refund_notice_mixed", "Wallet portion returns to the wallet; card portion returns to the original card.");
    default:
      return t("provider_sweep.action.refund_notice", "Refund will be credited to the member's wallet immediately after cancellation.");
  }
}

function getRefundDoneMessage(method: string | undefined, formattedAmount: string, t: any): string {
  switch (method) {
    case "cash":
      return t("appt_action.refund_done_cash", "Cash refund of {{amount}} recorded (to be returned directly by the provider — not credited to wallet).", { amount: formattedAmount });
    case "bank_transfer":
      return t("appt_action.refund_done_net_banking", "{{amount}} has been refunded to the original Net Banking account.", { amount: formattedAmount });
    case "card":
      return t("appt_action.refund_done_card", "{{amount}} has been refunded to the original card.", { amount: formattedAmount });
    case "mixed":
      return t("appt_action.refund_done_mixed", "{{amount}} has been refunded to the original payment methods.", { amount: formattedAmount });
    default:
      return t("appt_action.refund_credited_desc", "{{amount}} has been credited to the member's wallet.", { amount: formattedAmount });
  }
}

interface AppointmentContext {
  providerId?: string;
  serviceId?: string | null;
  practitionerId?: string | null;
  visitType?: string | null;
  patientLatitude?: number | null;
  patientLongitude?: number | null;
}

interface AvailableSlot {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  startAtUtc?: string;
}

interface Props {
  appointmentId: string | null;
  action: AppointmentAction;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Optional pre-selected session IDs when cancelling part of a multi-session booking. */
  defaultSelectedSessionIds?: string[];
  /** Query keys to invalidate on success. */
  invalidateKeys?: (string | (string | number)[])[];
  /** Called after a successful action with the server response. */
  onSuccess?: (data: any) => void;
}

const REASON_LABELS: Record<string, string> = {
  // Patient cancel reasons
  schedule_conflict: "Schedule conflict",
  feeling_better: "Feeling better, no longer need it",
  found_alternative: "Found alternative care",
  financial: "Financial reason",
  personal: "Personal reason",
  transport_issue: "Transport / location issue",
  // Provider cancel reasons
  provider_sick: "Provider unavailable (illness)",
  emergency: "Emergency or urgent situation",
  overbooked: "Scheduling error / overbooked",
  patient_unresponsive: "Unable to reach member",
  // Provider no-show reasons
  patient_did_not_arrive: "Member did not arrive",
  patient_unreachable: "Member was unreachable",
  other: "Other",
};

const ACTION_META: Record<AppointmentAction, { titleKey: string; title: string; icon: any; confirmKey: string; confirmLabel: string; tone: "destructive" | "default" }> = {
  cancel: {
    titleKey: "appt_action.cancel_title",
    title: "Cancel appointment",
    icon: X,
    confirmKey: "provider_sweep.action.confirm_cancel",
    confirmLabel: "Confirm cancellation",
    tone: "destructive",
  },
  reschedule: {
    titleKey: "appt_action.reschedule_title",
    title: "Reschedule appointment",
    icon: RefreshCw,
    confirmKey: "provider_sweep.action.confirm_reschedule",
    confirmLabel: "Confirm reschedule",
    tone: "default",
  },
  no_show: {
    titleKey: "appt_action.no_show_title",
    title: "Mark as no-show",
    icon: UserX,
    confirmKey: "provider_sweep.action.mark_no_show",
    confirmLabel: "Mark no-show",
    tone: "destructive",
  },
  propose: {
    titleKey: "appt_action.propose_title",
    title: "Propose new time",
    icon: CalendarDays,
    confirmKey: "provider_sweep.action.send_proposal",
    confirmLabel: "Send proposal",
    tone: "default",
  },
};

export function AppointmentActionDialog({
  appointmentId,
  action,
  open,
  onOpenChange,
  defaultSelectedSessionIds,
  invalidateKeys = [],
  onSuccess,
}: Props) {
  const { t, i18n } = useTranslation();
  const activeLang = (i18n.language || "en").split("-")[0];
  const { toast } = useToast();
  const meta = ACTION_META[action];
  const Icon = meta.icon;

  const [reasonCode, setReasonCode] = useState<string>("");
  const [reason, setReason] = useState("");
  const [newDate, setNewDate] = useState("");
  const [newStartTime, setNewStartTime] = useState("");
  const [newEndTime, setNewEndTime] = useState("");
  const [selectedSessionIds, setSelectedSessionIds] = useState<string[]>([]);

  const defaultSelectionKey = defaultSelectedSessionIds?.join(",") ?? "";

  // Reset form when dialog opens. Times are selected from the provider's
  // availability response; arbitrary typed times are intentionally unsupported.
  useEffect(() => {
    if (open) {
      setReasonCode("");
      setReason("");
      const today = new Date();
      const yyyy = today.getFullYear();
      const mm = String(today.getMonth() + 1).padStart(2, "0");
      const dd = String(today.getDate()).padStart(2, "0");
      setNewDate(`${yyyy}-${mm}-${dd}`);
      setNewStartTime("");
      setNewEndTime("");
      if (action === "cancel") {
        const initialIds = defaultSelectionKey ? defaultSelectionKey.split(",").filter(Boolean) : [];
        if (initialIds.length > 0) {
          setSelectedSessionIds(Array.from(new Set(initialIds)));
        } else if (appointmentId) {
          setSelectedSessionIds([appointmentId]);
        } else {
          setSelectedSessionIds([]);
        }
      } else {
        setSelectedSessionIds([]);
      }
    }
  }, [open, appointmentId, action, defaultSelectionKey]);

  const { data: appointment } = useQuery<AppointmentContext>({
    queryKey: ["/api/appointments", appointmentId],
    enabled: open && !!appointmentId && (action === "reschedule" || action === "propose"),
    staleTime: 0,
  });

  const sessionIdsParam =
    action === "cancel" && selectedSessionIds.length > 0
      ? selectedSessionIds.join(",")
      : "";

  const { data: quote, isLoading: quoteLoading } = useQuery<QuoteResponse>({
    queryKey: ["/api/appointments", appointmentId, "action-quote", action, sessionIdsParam],
    queryFn: async () => {
      const params = new URLSearchParams({ action });
      if (sessionIdsParam) params.set("sessionIds", sessionIdsParam);
      const res = await fetch(
        `/api/appointments/${appointmentId}/action-quote?${params.toString()}`,
        {
          credentials: "include",
          headers: { "X-App-Language": activeLang, "Accept-Language": activeLang },
        },
      );
      if (!res.ok) throw new Error(localizeErrorMessage("Failed to load quote", activeLang));
      return res.json();
    },
    enabled: open && !!appointmentId,
    staleTime: 0,
    placeholderData: (prev) => prev,
  });

  const seriesSessions = quote?.seriesSessions ?? [];
  const isMultiSessionCancel = action === "cancel" && seriesSessions.length > 1;
  const cancellableSessionIds = useMemo(
    () => seriesSessions.filter((s) => s.canCancel).map((s) => s.id),
    [seriesSessions],
  );

  useEffect(() => {
    if (!open || !isMultiSessionCancel || cancellableSessionIds.length === 0) return;
    const hasCancellableSelection = selectedSessionIds.some((id) =>
      cancellableSessionIds.includes(id),
    );
    if (!hasCancellableSelection && selectedSessionIds.length > 0) {
      setSelectedSessionIds([cancellableSessionIds[0]]);
    }
  }, [open, isMultiSessionCancel, cancellableSessionIds, selectedSessionIds]);

  const reasonCodes = quote?.reasonCodes ?? [];

  const availabilityQuery = useQuery<AvailableSlot[]>({
    queryKey: [
      "/api/providers",
      appointment?.providerId,
      "available-slots",
      newDate,
      appointment?.serviceId ?? "",
      appointment?.visitType ?? "clinic",
      appointment?.practitionerId ?? "",
      appointment?.patientLatitude ?? "",
      appointment?.patientLongitude ?? "",
    ],
    queryFn: async () => {
      const params = new URLSearchParams({
        date: newDate,
        visitType: appointment?.visitType ?? "clinic",
      });
      if (appointment?.serviceId) params.set("serviceId", appointment.serviceId);
      if (appointment?.practitionerId) params.set("practitionerId", appointment.practitionerId);
      if (appointment?.patientLatitude != null) params.set("patientLatitude", String(appointment.patientLatitude));
      if (appointment?.patientLongitude != null) params.set("patientLongitude", String(appointment.patientLongitude));
      const res = await fetch(
        `/api/providers/${appointment!.providerId}/available-slots?${params.toString()}`,
        {
          credentials: "include",
          headers: { "X-App-Language": activeLang, "Accept-Language": activeLang },
        },
      );
      if (!res.ok) throw new Error(localizeErrorMessage("Failed to load available slots", activeLang));
      return res.json();
    },
    enabled: open
      && (action === "reschedule" || action === "propose")
      && !!appointment?.providerId
      && !!newDate,
    staleTime: 0,
  });

  const availableSlots = availabilityQuery.data ?? [];
  useEffect(() => {
    if (availableSlots.length > 0 && !newStartTime && !newEndTime) {
      setNewStartTime(availableSlots[0].startTime);
      setNewEndTime(availableSlots[0].endTime);
    }
  }, [availableSlots, newStartTime, newEndTime]);

  const mutation = useMutation({
    mutationFn: async () => {
      const body: Record<string, any> = { action };
      if (reason) body.reason = reason;
      if (reasonCode) body.reasonCode = reasonCode;
      if (action === "cancel" && selectedSessionIds.length > 0) {
        body.sessionIds = selectedSessionIds;
      }
      if (action === "reschedule" || action === "propose") {
        body.newDate = newDate;
        body.newStartTime = newStartTime;
        body.newEndTime = newEndTime;
      }
      const res = await apiRequest("POST", `/api/appointments/${appointmentId}/action`, body);
      return res.json();
    },
    onSuccess: (data) => {
      const cancelledCount = Array.isArray(data?.cancelledIds) ? data.cancelledIds.length : 1;
      const titleByAction: Record<AppointmentAction, string> = {
        cancel:
          cancelledCount > 1
            ? t("appt_action.cancelled_multi_toast", "{{count}} sessions cancelled", { count: cancelledCount })
            : t("appt_action.cancelled_toast", "Appointment cancelled"),
        reschedule: t("appt_action.rescheduled_toast", "Appointment rescheduled"),
        no_show: t("appt_action.no_show_toast", "Marked as no-show"),
        propose: t("appt_action.proposed_toast", "New time proposed — waiting for member response"),
      };
      const refundStatus = data?.refund?.status;
      const refundAmount = typeof data?.refund?.amount === "number"
        ? data.refund.amount
        : (quote?.refund?.amount ?? 0);
      const refundCurrency =
        data?.refund?.displayCurrency ?? data?.refund?.currency ?? quote?.displayCurrency ?? "USD";
      const refundMethod = data?.refund?.method ?? quote?.refundDestination;
      toast({
        title: titleByAction[action],
        description: action === "cancel" && refundStatus === "failed"
          ? t(
              "appt_action.refund_failed_desc",
              "The appointment was cancelled, but the automatic refund could not be processed. Please contact support.",
            )
          : action === "cancel" && refundAmount > 0
          ? getRefundDoneMessage(refundMethod, formatInCurrency(refundAmount, refundCurrency), t)
          : action === "cancel"
          ? t("appt_action.no_refund_policy_desc", "No refund applies based on the cancellation policy.")
          : undefined,
      });
      queryClient.invalidateQueries({ queryKey: ["/api/appointments"] });
      for (const key of invalidateKeys) {
        queryClient.invalidateQueries({ queryKey: Array.isArray(key) ? key : [key] });
      }
      queryClient.invalidateQueries({ queryKey: ["/api/appointments", appointmentId, "events"] });
      onSuccess?.(data);
      onOpenChange(false);
    },
    onError: (err: any) => {
      toast({
        title: t("appt_action.failed_toast", "Action failed"),
        description: err?.message
          ? localizeErrorMessage(err.message, activeLang)
          : t("common.try_again", "Please try again."),
        variant: "destructive",
      });
    },
  });

  const canSubmit = (() => {
    if (mutation.isPending) return false;
    if (isMultiSessionCancel && selectedSessionIds.length === 0) return false;
    if (!quote?.canPerform) return false;
    if (action === "reschedule" || action === "propose") {
      return !!newDate && !!newStartTime && !!newEndTime;
    }
    return true;
  })();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent dir={i18n.dir()} className="max-w-md" data-testid={`dialog-appt-action-${action}`}>
        <DialogHeader className="text-start">
          <DialogTitle className="flex items-center gap-2">
            <Icon className="h-5 w-5" />
            {t(meta.titleKey, meta.title)}
          </DialogTitle>
          <DialogDescription>
            {action === "cancel" && t("appt_action.cancel_desc", "Tell us why and review the refund before confirming.")}
            {action === "reschedule" && t("appt_action.reschedule_desc", "Pick a new time for this appointment.")}
            {action === "no_show" && t("appt_action.no_show_desc", "Record that the member did not attend.")}
            {action === "propose" && t("appt_action.propose_desc", "Suggest a new date and time. The member will need to accept or reject your proposal.")}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {quoteLoading && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              {t("appt_action.checking_rules", "Checking rules…")}
            </div>
          )}

          {quote && !quote.canPerform && (
            <Alert variant="destructive" data-testid="alert-cannot-perform">
              <AlertTriangle className="h-4 w-4" />
              <AlertTitle>{t("appt_action.not_allowed", "Not allowed")}</AlertTitle>
              <AlertDescription>{quote.reason ? localizeErrorMessage(quote.reason, activeLang) : ""}</AlertDescription>
            </Alert>
          )}

          {isMultiSessionCancel && (
            <div className="rounded-xl border bg-card p-3.5 space-y-2.5" data-testid="multi-session-cancel-selector">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {t("appt_action.select_sessions_to_cancel", "Select sessions to cancel")}
                </span>
                {cancellableSessionIds.length > 0 && (
                  <div className="flex items-center gap-1.5">
                    {appointmentId && cancellableSessionIds.includes(appointmentId) && (
                      <Button
                        type="button"
                        variant={selectedSessionIds.length === 1 && selectedSessionIds[0] === appointmentId ? "secondary" : "ghost"}
                        size="sm"
                        className="h-7 px-2 text-xs"
                        onClick={() => setSelectedSessionIds([appointmentId])}
                        data-testid="button-select-this-session"
                      >
                        {t("appt_action.this_session_only", "This session")}
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant={selectedSessionIds.length === cancellableSessionIds.length ? "secondary" : "ghost"}
                      size="sm"
                      className="h-7 px-2 text-xs"
                      onClick={() => setSelectedSessionIds(cancellableSessionIds)}
                      data-testid="button-select-all-sessions"
                    >
                      {t("appt_action.all_remaining_sessions", "All remaining ({{count}})", { count: cancellableSessionIds.length })}
                    </Button>
                  </div>
                )}
              </div>

              <div className="max-h-52 overflow-y-auto space-y-1.5 pe-1">
                {seriesSessions.map((sess) => {
                  const checked = selectedSessionIds.includes(sess.id);
                  const toggle = () => {
                    if (!sess.canCancel) return;
                    setSelectedSessionIds((prev) =>
                      prev.includes(sess.id)
                        ? prev.filter((id) => id !== sess.id)
                        : [...prev, sess.id],
                    );
                  };
                  return (
                    <label
                      key={sess.id}
                      className={`flex items-start gap-2.5 rounded-lg border p-2.5 text-xs transition-colors ${
                        !sess.canCancel
                          ? "opacity-55 cursor-not-allowed bg-muted/40"
                          : checked
                            ? "border-primary/50 bg-primary/5 cursor-pointer"
                            : "border-border hover:bg-muted/30 cursor-pointer"
                      }`}
                      data-testid={`cancel-session-option-${sess.id}`}
                    >
                      <Checkbox
                        checked={checked}
                        disabled={!sess.canCancel}
                        onCheckedChange={() => toggle()}
                        className="mt-0.5"
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-foreground">
                            {t("appt_action.session_n", "Session {{number}}", { number: sess.sessionIndex })}
                            {sess.isCurrent && (
                              <span className="ms-1.5 text-[10px] font-normal text-primary">
                                ({t("appt_action.current_badge", "Current")})
                              </span>
                            )}
                          </span>
                          <Badge variant="outline" className="text-[10px] h-5 capitalize">
                            {reportStatusLabel(t, sess.status, sess.status.replace(/_/g, " "))}
                          </Badge>
                        </div>
                        <div className="text-muted-foreground mt-0.5 flex flex-wrap items-center justify-between gap-1">
                          <span>
                            {formatDate(`${sess.date}T12:00:00`, { weekday: "short", month: "short", day: "numeric" }) || sess.date} · {sess.startTime}
                            {sess.endTime ? ` – ${sess.endTime}` : ""}
                          </span>
                          {sess.canCancel && typeof sess.quoteRefundLocal === "number" && (
                            <span className="font-medium text-foreground tabular-nums">
                              {sess.quoteRefundLocal > 0
                                ? formatInCurrency(sess.quoteRefundLocal, quote?.displayCurrency ?? "USD")
                                : t("provider_sweep.action.no_refund", "No refund")}
                            </span>
                          )}
                        </div>
                        {!sess.canCancel && sess.cannotCancelReason && (
                          <div className="text-[11px] text-destructive mt-0.5">
                            {localizeErrorMessage(sess.cannotCancelReason, activeLang)}
                          </div>
                        )}
                      </div>
                    </label>
                  );
                })}
              </div>

              {selectedSessionIds.length === 0 && (
                <p className="text-xs text-destructive">
                  {t("appt_action.select_at_least_one", "Select at least one session to cancel.")}
                </p>
              )}
            </div>
          )}

          {quote?.canPerform && action === "cancel" && (!isMultiSessionCancel || selectedSessionIds.length > 0) && (
            <div className="rounded-xl border bg-muted/30 p-4 space-y-3" data-testid="alert-refund-preview">
              <div className="flex items-center gap-2">
                <Wallet className="h-4 w-4 text-primary shrink-0" />
                <span className="font-semibold text-sm">{t("appt_action.refund_preview", "Refund preview")}</span>
                  <Badge
                  variant={quote.refund.amount > 0 ? "default" : "secondary"}
                  className="ms-auto text-[10px] h-5"
                  data-testid="badge-refund-policy"
                >
                  {quote.refund.policy === "full" || quote.refund.policy === "provider_full"
                    ? t("provider_sweep.action.full_refund", "Full refund")
                    : quote.refund.policy === "partial"
                    ? t("provider_sweep.action.half_refund", "50% refund")
                    : t("provider_sweep.action.no_refund", "No refund")}
                </Badge>
              </div>

              <div className="grid grid-cols-2 gap-3 text-sm">
                <div>
                  <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{t("provider_sweep.action.refund_amount", "Refund amount")}</p>
                  <p className="font-bold text-base" data-testid="text-refund-amount">
                    {quote.refund.amount > 0 ? formatInCurrency(quote.refund.amount, quote.displayCurrency ?? "USD") : "—"}
                  </p>
                </div>
                {quote.hoursBeforeStart !== null && (
                  <div>
                    <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{t("provider_sweep.action.time_to_appointment", "Time to appointment")}</p>
                    <p className="font-medium flex items-center gap-1">
                      <Clock className="h-3 w-3 text-muted-foreground" />
                      {quote.hoursBeforeStart >= 24
                        ? `${Math.round(quote.hoursBeforeStart / 24)}d ${Math.round(quote.hoursBeforeStart % 24)}h`
                        : `${Math.round(quote.hoursBeforeStart)}h`}
                    </p>
                  </div>
                )}
              </div>

              <p className="text-xs text-muted-foreground border-t pt-2">
                {quote.refund.reason ? localizeErrorMessage(quote.refund.reason, activeLang) : ""}
              </p>

              {quote.refund.amount > 0 && (
                <div className="flex items-start gap-2 text-xs text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/30 rounded-lg px-3 py-2">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                  <span>{getRefundPreviewNotice(quote.refundDestination, t)}</span>
                </div>
              )}
            </div>
          )}

          {quote?.canPerform && reasonCodes.length > 0 && (
            <div className="space-y-2">
              <Label htmlFor="reason-code">{t("appt_action.reason_label", "Reason")}</Label>
              <Select value={reasonCode} onValueChange={setReasonCode}>
                <SelectTrigger data-testid="select-reason-code">
                  <SelectValue placeholder={t("appt_action.select_reason", "Select a reason")} />
                </SelectTrigger>
                <SelectContent>
                  {reasonCodes.map((code) => (
                    <SelectItem key={code} value={code} data-testid={`option-reason-${code}`}>
                      {t(`provider_sweep.action.${code}`, REASON_LABELS[code] ?? code)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {quote?.canPerform && (
            <div className="space-y-2">
              <Label htmlFor="reason-text">{t("appt_action.notes_label", "Notes (optional)")}</Label>
              <Textarea
                id="reason-text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={t("appt_action.notes_placeholder", "Add any details that may help the other party...")}
                data-testid="input-reason-text"
                maxLength={2000}
                rows={3}
              />
            </div>
          )}

          {quote?.canPerform && (action === "reschedule" || action === "propose") && (
            <div className="space-y-3">
              <div className="space-y-2">
                <Label htmlFor="new-date">{t("appt_action.new_date", "New date")}</Label>
                <Input
                  id="new-date"
                  type="date"
                  value={newDate}
                  min={new Date().toISOString().split("T")[0]}
                  onChange={(e) => {
                    setNewDate(e.target.value);
                    setNewStartTime("");
                    setNewEndTime("");
                  }}
                  data-testid="input-new-date"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="new-slot">{t("appt_action.available_slot", "Available time slot")}</Label>
                <Select
                  value={newStartTime && newEndTime ? `${newStartTime}|${newEndTime}` : undefined}
                  onValueChange={(value) => {
                    const [start, end] = value.split("|");
                    setNewStartTime(start);
                    setNewEndTime(end);
                  }}
                  disabled={availabilityQuery.isLoading || availableSlots.length === 0}
                >
                  <SelectTrigger id="new-slot" data-testid="select-new-slot">
                    <SelectValue
                      placeholder={
                        availabilityQuery.isLoading
                          ? t("appt_action.loading_slots", "Loading available slots…")
                          : t("appt_action.select_slot", "Select an available slot")
                      }
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {availableSlots.map((slot) => (
                      <SelectItem
                        key={`${slot.startTime}|${slot.endTime}`}
                        value={`${slot.startTime}|${slot.endTime}`}
                        data-testid={`option-slot-${slot.startTime}`}
                      >
                        {slot.startTime} – {slot.endTime}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {availabilityQuery.isLoading && (
                  <p className="text-xs text-muted-foreground flex items-center gap-1">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    {t("appt_action.loading_slots", "Loading available slots…")}
                  </p>
                )}
                {!availabilityQuery.isLoading && !availabilityQuery.isError && availableSlots.length === 0 && (
                  <p className="text-xs text-muted-foreground">
                    {t("appt_action.no_slots", "No available slots on this date. Choose another date.")}
                  </p>
                )}
                {availabilityQuery.isError && (
                  <p className="text-xs text-destructive">
                    {t("appt_action.slots_error", "Could not load available slots. Please choose another date.")}
                  </p>
                )}
              </div>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={mutation.isPending}
            data-testid="button-action-back"
          >
            {t("common.back", "Back")}
          </Button>
          <Button
            variant={meta.tone === "destructive" ? "destructive" : "default"}
            onClick={() => mutation.mutate()}
            disabled={!canSubmit}
            data-testid="button-action-confirm"
          >
            {mutation.isPending && <Loader2 className="h-4 w-4 me-2 animate-spin" />}
            {t(meta.confirmKey, meta.confirmLabel)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
