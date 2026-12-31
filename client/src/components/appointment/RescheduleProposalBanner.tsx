import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CalendarDays, CheckCircle2, X, Clock, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useTranslation } from "react-i18next";
import { formatInCurrency } from "@/lib/currency";
import { formatDate } from "@/lib/datetime";

interface ProposedTime {
  date: string;
  startTime: string;
  endTime: string;
}

interface Props {
  appointmentId: string;
  appointmentNumber?: string;
  /** Keys to invalidate after accept/reject */
  invalidateKeys?: (string | string[])[];
  onSettled?: () => void;
}

function parseProposedTime(events: any[]): ProposedTime | null {
  if (!events?.length) return null;
  const proposeEvent = [...events].reverse().find((e: any) => e.action === "propose");
  if (!proposeEvent?.metadata) return null;
  try {
    const meta = JSON.parse(proposeEvent.metadata);
    if (meta.proposed?.date) return meta.proposed;
  } catch { /* ignore */ }
  return null;
}

export function RescheduleProposalBanner({ appointmentId, appointmentNumber, invalidateKeys = [], onSettled }: Props) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [reason, setReason] = useState("");
  const [showReason, setShowReason] = useState(false);

  const { data: events, isLoading: eventsLoading } = useQuery<any[]>({
    queryKey: ["/api/appointments", appointmentId, "events"],
    queryFn: async () => {
      const res = await fetch(`/api/appointments/${appointmentId}/events`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load events");
      return res.json();
    },
    staleTime: 0,
  });

  const proposedTime = events ? parseProposedTime(events) : null;

  const mutation = useMutation({
    mutationFn: async (accept: boolean) => {
      const res = await apiRequest("POST", `/api/appointments/${appointmentId}/reschedule-response`, {
        accept,
        reason: reason || undefined,
      });
      return res.json();
    },
    onSuccess: (data, accept) => {
      const refundStatus = data?.refund?.status;
      const refundAmount = Number(data?.refund?.amount ?? 0);
      const refundMethod = data?.refund?.method;
      const refundCurrency = data?.refund?.displayCurrency ?? data?.refund?.currency ?? "USD";
      const fmtRefund = formatInCurrency(refundAmount, refundCurrency);
      const declinedDesc = refundStatus === "failed"
        ? t("appt_action.refund_failed_desc", "The appointment was cancelled, but the automatic refund could not be processed. Please contact support.")
        : refundAmount > 0
          ? refundMethod === "cash"
            ? t("appt_action.refund_done_cash", "Cash refund of {{amount}} recorded (to be returned directly by the provider — not credited to wallet).", { amount: fmtRefund })
            : refundMethod === "bank_transfer"
              ? t("appt_action.refund_done_net_banking", "{{amount}} has been refunded to the original Net Banking account.", { amount: fmtRefund })
              : refundMethod === "card"
                ? t("appt_action.refund_done_card", "{{amount}} has been refunded to the original card.", { amount: fmtRefund })
                : refundMethod === "mixed"
                  ? t("appt_action.refund_done_mixed", "{{amount}} has been refunded to the original payment methods.", { amount: fmtRefund })
                  : t("appt_action.refund_credited_desc", "{{amount}} has been credited to the member's wallet.", { amount: fmtRefund })
          : t("member_reschedule.declined_no_refund_desc", "You declined the reschedule and the appointment has been cancelled.");
      toast({
        title: accept ? t("member_reschedule.accepted", "Reschedule accepted") : t("member_reschedule.cancelled", "Appointment cancelled"),
        description: accept
          ? t("member_reschedule.accepted_desc", "Your appointment has been rescheduled to {{date}} at {{time}}.", { date: formatDate(proposedTime?.date) || proposedTime?.date, time: proposedTime?.startTime })
          : declinedDesc,
      });
      for (const key of invalidateKeys) {
        queryClient.invalidateQueries({ queryKey: Array.isArray(key) ? key : [key] });
      }
      queryClient.invalidateQueries({ queryKey: ["/api/appointments", appointmentId, "events"] });
      onSettled?.();
    },
    onError: (err: any) => {
      toast({
        title: t("member_reschedule.action_failed", "Action failed"),
        description: err?.message || t("member_reschedule.try_again", "Please try again."),
        variant: "destructive",
      });
    },
  });

  if (eventsLoading) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/30 px-4 py-3 text-sm text-amber-700 dark:text-amber-400">
        <Loader2 className="h-4 w-4 animate-spin shrink-0" />
        {t("member_reschedule.loading", "Loading reschedule proposal…")}
      </div>
    );
  }

  const apptRef = appointmentNumber ? ` (${appointmentNumber})` : "";

  return (
    <div className="rounded-xl border border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-950/30 p-4 space-y-3"
      data-testid="banner-reschedule-proposal">
      <div className="flex items-start gap-3">
        <CalendarDays className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
        <div className="flex-1 min-w-0">
          <p className="font-semibold text-sm text-amber-900 dark:text-amber-200">
            {t("member_reschedule.title", "Your provider proposed a new appointment time{{reference}}", { reference: apptRef })}
          </p>
          {proposedTime ? (
            <div className="mt-1 flex items-center gap-2 text-sm text-amber-800 dark:text-amber-300">
              <Clock className="h-3.5 w-3.5 shrink-0" />
              <span>
                <strong>{formatDate(proposedTime.date) || proposedTime.date}</strong> · {proposedTime.startTime}
                {proposedTime.endTime ? ` – ${proposedTime.endTime}` : ""}
              </span>
            </div>
          ) : (
            <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
              {t("member_reschedule.check_details", "Check your appointment details for the proposed time.")}
            </p>
          )}
          <p className="mt-1.5 text-xs text-amber-700 dark:text-amber-400">
            {t("member_reschedule.instruction", "Accept to move to the new time, or decline to cancel the appointment with a full refund.")}
          </p>
        </div>
      </div>

      {showReason && (
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-amber-800 dark:text-amber-300">
            {t("member_reschedule.decline_reason", "Reason for declining (optional)")}
          </label>
          <Textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={t("member_reschedule.decline_placeholder", "Let your provider know why you can't make the new time…")}
            rows={2}
            maxLength={500}
            className="text-sm"
            data-testid="input-decline-reason"
          />
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          className="bg-emerald-600 hover:bg-emerald-700 text-white"
          onClick={() => mutation.mutate(true)}
          disabled={mutation.isPending}
          data-testid="button-accept-reschedule"
        >
          {mutation.isPending ? (
            <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
          ) : (
            <CheckCircle2 className="h-3.5 w-3.5 mr-1.5" />
          )}
          {t("member_reschedule.accept", "Accept new time")}
        </Button>
        {!showReason ? (
          <Button
            size="sm"
            variant="outline"
            className="border-amber-400 text-amber-800 hover:bg-amber-100 dark:text-amber-300 dark:border-amber-600 dark:hover:bg-amber-900/30"
            onClick={() => setShowReason(true)}
            disabled={mutation.isPending}
            data-testid="button-decline-reschedule"
          >
            <X className="h-3.5 w-3.5 mr-1.5" />
             {t("member_reschedule.decline", "Decline")}
          </Button>
        ) : (
          <Button
            size="sm"
            variant="outline"
            className="border-red-400 text-red-700 hover:bg-red-50 dark:text-red-400 dark:border-red-700 dark:hover:bg-red-950/30"
            onClick={() => mutation.mutate(false)}
            disabled={mutation.isPending}
            data-testid="button-confirm-decline-reschedule"
          >
            {mutation.isPending ? (
              <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
            ) : (
              <X className="h-3.5 w-3.5 mr-1.5" />
            )}
             {t("member_reschedule.confirm_decline", "Confirm decline")}
          </Button>
        )}
      </div>
    </div>
  );
}
