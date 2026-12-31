import {
  ArrowRight,
  CalendarCheck,
  CalendarClock,
  XCircle,
  LifeBuoy,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Star,
  Clock,
  UserPlus,
  ShieldAlert,
  Banknote,
  HeartPulse,
  Pill,
  Gift,
  MapPin,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/datetime";

export type AgentActionCard =
  | {
      id: string;
      kind: "booking";
      title: string;
      providerId: string;
      providerName: string;
      serviceId: string;
      serviceName: string;
      visitType: "clinic" | "online" | "home";
      date: string;
      time?: string;
      priceFormatted: string;
      checkoutUrl: string;
    }
  | {
      id: string;
      kind: "cancel";
      title: string;
      confirmToken: string;
      appointmentId: string;
      appointmentNumber: string | null;
      providerName: string;
      serviceName: string;
      date: string;
      startTime: string;
      reason: string;
      expiresAt: number;
    }
  | {
      id: string;
      kind: "reschedule";
      title: string;
      confirmToken: string;
      appointmentId: string;
      appointmentNumber: string | null;
      providerName: string;
      serviceName: string;
      oldDate: string;
      oldStartTime: string;
      newDate: string;
      newStartTime: string;
      newEndTime: string;
      reason: string;
      expiresAt: number;
    }
  | {
      id: string;
      kind: "support_ticket";
      title: string;
      confirmToken: string;
      subject: string;
      description: string;
      category: string;
      expiresAt: number;
    }
  | {
      id: string;
      kind: "submit_review";
      title: string;
      confirmToken: string;
      appointmentId: string;
      providerName: string;
      serviceName: string;
      rating: number;
      comment: string;
      expiresAt: number;
    }
  | {
      id: string;
      kind: "join_waitlist";
      title: string;
      confirmToken: string;
      providerId: string;
      providerName: string;
      preferredDate: string;
      preferredStartTime: string;
      notes: string;
      expiresAt: number;
    }
  | {
      id: string;
      kind: "add_family_member";
      title: string;
      confirmToken: string;
      fullName: string;
      relationship: string;
      dateOfBirth: string;
      phone: string;
      expiresAt: number;
    }
  | {
      id: string;
      kind: "dispute";
      title: string;
      confirmToken: string;
      appointmentId: string;
      appointmentNumber: string | null;
      reason: string;
      description: string;
      expiresAt: number;
    }
  | {
      id: string;
      kind: "provider_payout";
      title: string;
      confirmToken: string;
      amountFormatted: string;
      amount: number;
      method: string;
      bankName: string;
      notes: string;
      expiresAt: number;
    }
  | {
      id: string;
      kind: "log_health_metric";
      title: string;
      confirmToken: string;
      summary: string;
      notes: string;
      expiresAt: number;
    }
  | {
      id: string;
      kind: "log_medication_dose";
      title: string;
      confirmToken: string;
      medicationName: string;
      dosage: string;
      status: "taken" | "skipped";
      scheduledTime: string;
      expiresAt: number;
    }
  | {
      id: string;
      kind: "redeem_gift_card";
      title: string;
      confirmToken: string;
      code: string;
      amountFormatted: string;
      expiresAt: number;
    }
  | {
      id: string;
      kind: "add_medication";
      title: string;
      confirmToken: string;
      name: string;
      dosage: string;
      frequency: string;
      timesOfDay: string;
      instructions: string;
      expiresAt: number;
    }
  | {
      id: string;
      kind: "save_address";
      title: string;
      confirmToken: string;
      nickname: string;
      addressSummary: string;
      isDefault: boolean;
      expiresAt: number;
    }
  | {
      id: string;
      kind: "leave_waitlist";
      title: string;
      confirmToken: string;
      waitlistId: string;
      providerName: string;
      preferredDate: string;
      expiresAt: number;
    }
  | {
      id: string;
      kind: "admin_action";
      title: string;
      action: string;
      targetId: string;
      summary: string;
      status: "completed" | "failed";
    };

export type ConfirmableAgentCard = Extract<AgentActionCard, { confirmToken: string }>;

export type CardStatus = {
  status: "pending" | "submitting" | "done" | "dismissed" | "error";
  message?: string;
};

export function AgentActionCardView({
  card,
  state,
  isRtl,
  t,
  onCheckout,
  onConfirm,
  onDismiss,
}: {
  card: AgentActionCard;
  state?: CardStatus;
  isRtl: boolean;
  t: (k: string, fallback: string) => string;
  onCheckout: (url: string) => void;
  onConfirm: (card: ConfirmableAgentCard) => void;
  onDismiss: (cardId: string) => void;
}) {
  const status = state?.status || "pending";

  if (card.kind === "admin_action") {
    const ok = card.status === "completed";
    return (
      <div
        className={`rounded-lg border px-3 py-2.5 text-xs ${
          ok
            ? "border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/50 dark:bg-emerald-950/30 text-slate-900 dark:text-slate-100"
            : "border-amber-200 dark:border-amber-900/70 bg-amber-50/50 dark:bg-amber-950/30 text-slate-900 dark:text-slate-100"
        }`}
        data-testid={`agent-card-admin-${card.id}`}
      >
        <div className="flex items-center justify-between gap-2 font-semibold">
          <span className="flex items-center gap-1.5 min-w-0 truncate">
            {ok ? (
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <AlertCircle className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
            )}
            <span className="truncate">{card.title}</span>
          </span>
          <span className="shrink-0 text-[11px] font-medium text-slate-500 dark:text-slate-400">
            {ok ? t("ai_chat.agent_admin_done", "Completed") : t("ai_chat.agent_admin_failed", "Failed")}
          </span>
        </div>
        <div className="mt-1 text-slate-600 dark:text-slate-300 leading-snug">{card.summary}</div>
      </div>
    );
  }

  if (status === "dismissed") {
    return (
      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 px-3 py-2 text-[11px] text-slate-500 dark:text-slate-400">
        {card.title} · {t("ai_chat.agent_dismissed", "Action dismissed")}
      </div>
    );
  }

  if (card.kind === "booking") {
    const visitLabel =
      card.visitType === "online"
        ? t("ai_chat.agent_visit_online", "Online video")
        : card.visitType === "home"
        ? t("ai_chat.agent_visit_home", "Home visit")
        : t("ai_chat.agent_visit_clinic", "Clinic visit");
    return (
      <div
        className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-2.5"
        data-testid={`agent-card-booking-${card.id}`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold text-xs text-slate-900 dark:text-slate-100 min-w-0">
            <CalendarCheck className="h-4 w-4 text-teal-700 dark:text-teal-400 shrink-0" />
            <span className="truncate">{card.title}</span>
          </div>
          <span className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 tabular-nums shrink-0">
            {card.priceFormatted}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-slate-500 dark:text-slate-400">
          <span className="font-medium text-slate-800 dark:text-slate-200">{card.providerName}</span>
          <span aria-hidden="true">·</span>
          <span>{visitLabel}</span>
          {(card.date || card.time) && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                {[card.date ? (formatDate(card.date) || card.date) : null, card.time].filter(Boolean).join(" ")}
              </span>
            </>
          )}
        </div>
        <Button
          size="sm"
          onClick={() => onCheckout(card.checkoutUrl)}
          className="w-full justify-between bg-teal-700 hover:bg-teal-800 text-white h-8 text-xs font-medium rounded-lg"
          data-testid={`button-agent-checkout-${card.id}`}
        >
          <span>{t("ai_chat.agent_go_checkout", "Go to Checkout")}</span>
          <ArrowRight className={`h-3.5 w-3.5 ${isRtl ? "rotate-180" : ""}`} />
        </Button>
      </div>
    );
  }

  const isExpired = card.expiresAt > 0 && card.expiresAt <= Date.now() && status === "pending";

  let Icon = LifeBuoy;
  let accent = "border-slate-200 dark:border-slate-800";
  let iconColor = "text-slate-700 dark:text-slate-300";
  let confirmBtnClass = "bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 rounded-md";
  let confirmLabel = t("ai_chat.agent_confirm", "Confirm");

  if (card.kind === "cancel") {
    Icon = XCircle;
    accent = "border-rose-500/30";
    iconColor = "text-rose-600";
    confirmBtnClass = "bg-rose-600 hover:bg-rose-700 text-white";
    confirmLabel = t("ai_chat.agent_confirm_cancel", "Confirm Cancel");
  } else if (card.kind === "reschedule") {
    Icon = CalendarClock;
    accent = "border-amber-500/30";
    iconColor = "text-amber-600";
    confirmBtnClass = "bg-amber-600 hover:bg-amber-700 text-white";
    confirmLabel = t("ai_chat.agent_confirm_reschedule", "Confirm Reschedule");
  } else if (card.kind === "support_ticket") {
    confirmLabel = t("ai_chat.agent_submit_ticket", "Submit Ticket");
  } else if (card.kind === "submit_review") {
    Icon = Star;
    accent = "border-yellow-500/35";
    iconColor = "text-yellow-500";
    confirmBtnClass = "bg-amber-500 hover:bg-amber-600 text-white";
    confirmLabel = t("ai_chat.agent_submit_review", "Submit Review");
  } else if (card.kind === "join_waitlist") {
    Icon = Clock;
    accent = "border-cyan-500/30";
    iconColor = "text-cyan-600";
    confirmBtnClass = "bg-cyan-600 hover:bg-cyan-700 text-white";
    confirmLabel = t("ai_chat.agent_join_waitlist", "Join Waitlist");
  } else if (card.kind === "add_family_member") {
    Icon = UserPlus;
    accent = "border-emerald-500/30";
    iconColor = "text-emerald-600";
    confirmBtnClass = "bg-emerald-600 hover:bg-emerald-700 text-white";
    confirmLabel = t("ai_chat.agent_add_family", "Add Member");
  } else if (card.kind === "dispute") {
    Icon = ShieldAlert;
    accent = "border-rose-500/35";
    iconColor = "text-rose-600";
    confirmBtnClass = "bg-rose-600 hover:bg-rose-700 text-white";
    confirmLabel = t("ai_chat.agent_submit_dispute", "Submit Dispute");
  } else if (card.kind === "provider_payout") {
    Icon = Banknote;
    accent = "border-emerald-500/35";
    iconColor = "text-emerald-600";
    confirmBtnClass = "bg-emerald-600 hover:bg-emerald-700 text-white";
    confirmLabel = t("ai_chat.agent_request_payout", "Request Payout");
  } else if (card.kind === "log_health_metric") {
    Icon = HeartPulse;
    accent = "border-teal-500/40";
    iconColor = "text-teal-700 dark:text-teal-400";
    confirmBtnClass = "bg-teal-700 hover:bg-teal-800 text-white rounded-lg";
    confirmLabel = "Save Vitals";
  } else if (card.kind === "log_medication_dose") {
    Icon = Pill;
    accent = "border-teal-500/40";
    iconColor = "text-teal-700 dark:text-teal-400";
    confirmBtnClass = "bg-teal-700 hover:bg-teal-800 text-white rounded-lg";
    confirmLabel = card.status === "taken" ? "Confirm Taken" : "Confirm Skipped";
  } else if (card.kind === "redeem_gift_card") {
    Icon = Gift;
    accent = "border-teal-500/40";
    iconColor = "text-teal-700 dark:text-teal-400";
    confirmBtnClass = "bg-teal-700 hover:bg-teal-800 text-white rounded-lg";
    confirmLabel = "Redeem to Wallet";
  } else if (card.kind === "add_medication") {
    Icon = Pill;
    accent = "border-teal-500/40";
    iconColor = "text-teal-700 dark:text-teal-400";
    confirmBtnClass = "bg-teal-700 hover:bg-teal-800 text-white rounded-lg";
    confirmLabel = t("ai_chat.agent_add_medication", "Add Medication");
  } else if (card.kind === "save_address") {
    Icon = MapPin;
    accent = "border-teal-500/40";
    iconColor = "text-teal-700 dark:text-teal-400";
    confirmBtnClass = "bg-teal-700 hover:bg-teal-800 text-white rounded-lg";
    confirmLabel = t("ai_chat.agent_save_address", "Save Address");
  } else if (card.kind === "leave_waitlist") {
    Icon = Clock;
    accent = "border-amber-500/30";
    iconColor = "text-amber-600 dark:text-amber-400";
    confirmBtnClass = "bg-amber-600 hover:bg-amber-700 text-white rounded-lg";
    confirmLabel = t("ai_chat.agent_leave_waitlist", "Leave Waitlist");
  }

  return (
    <div
      className={`rounded-lg border ${accent} bg-white dark:bg-slate-900 p-3.5 space-y-2.5`}
      data-testid={`agent-card-${card.kind}-${card.id}`}
    >
      <div className="flex items-center gap-2 font-semibold text-xs text-foreground">
        <Icon className={`h-4 w-4 ${iconColor} shrink-0`} />
        <span className="truncate">{card.title}</span>
      </div>

      <div className="grid grid-cols-[auto,1fr] gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
        {(card.kind === "cancel" || card.kind === "reschedule" || card.kind === "submit_review") && (
          <>
            <span>{t("ai_chat.agent_label_provider", "Provider")}:</span>
            <span className="font-medium text-foreground truncate">{card.providerName}</span>
            <span>{t("ai_chat.agent_label_service", "Service")}:</span>
            <span className="font-medium text-foreground truncate">{card.serviceName}</span>
          </>
        )}
        {card.kind === "cancel" && (
          <>
            <span>{t("ai_chat.agent_label_when", "When")}:</span>
            <span className="font-medium text-foreground">{formatDate(card.date) || card.date} · {card.startTime}</span>
            {card.reason && (
              <>
                <span>{t("ai_chat.agent_label_reason", "Reason")}:</span>
                <span className="text-foreground line-clamp-2">{card.reason}</span>
              </>
            )}
          </>
        )}
        {card.kind === "reschedule" && (
          <>
            <span>{t("ai_chat.agent_label_when", "When")}:</span>
            <span className="font-medium text-foreground">
              <span className="line-through opacity-60">{formatDate(card.oldDate) || card.oldDate} {card.oldStartTime}</span>
              <span className="mx-1.5">→</span>
              <span className="text-emerald-700 dark:text-emerald-400">{formatDate(card.newDate) || card.newDate} {card.newStartTime}</span>
            </span>
          </>
        )}
        {card.kind === "support_ticket" && (
          <>
            <span>{t("ai_chat.agent_label_category", "Category")}:</span>
            <span className="font-medium text-foreground capitalize">{card.category}</span>
            <span className="col-span-2 text-foreground/90 leading-snug line-clamp-3 pt-0.5">{card.description}</span>
          </>
        )}
        {card.kind === "submit_review" && (
          <>
            <span>{t("ai_chat.agent_label_rating", "Rating")}:</span>
            <span className="font-semibold text-amber-600">{"★".repeat(card.rating)}{"☆".repeat(Math.max(0, 5 - card.rating))} ({card.rating}/5)</span>
            {card.comment && <span className="col-span-2 text-foreground/90 leading-snug line-clamp-3">{card.comment}</span>}
          </>
        )}
        {card.kind === "join_waitlist" && (
          <>
            <span>{t("ai_chat.agent_label_provider", "Provider")}:</span>
            <span className="font-medium text-foreground truncate">{card.providerName}</span>
            {(card.preferredDate || card.preferredStartTime) && (
              <>
                <span>{t("ai_chat.agent_label_when", "When")}:</span>
                <span className="font-medium text-foreground">{[card.preferredDate ? (formatDate(card.preferredDate) || card.preferredDate) : null, card.preferredStartTime].filter(Boolean).join(" · ")}</span>
              </>
            )}
          </>
        )}
        {card.kind === "add_family_member" && (
          <>
            <span>{t("ai_chat.agent_label_name", "Name")}:</span>
            <span className="font-medium text-foreground">{card.fullName}</span>
            <span>{t("ai_chat.agent_label_relation", "Relation")}:</span>
            <span className="font-medium text-foreground capitalize">{card.relationship}</span>
          </>
        )}
        {card.kind === "dispute" && (
          <>
            <span>{t("ai_chat.agent_label_reason", "Reason")}:</span>
            <span className="font-medium text-foreground">{card.reason}</span>
            {card.description && <span className="col-span-2 text-foreground/90 line-clamp-3">{card.description}</span>}
          </>
        )}
        {card.kind === "provider_payout" && (
          <>
            <span>{t("ai_chat.agent_label_amount", "Amount")}:</span>
            <span className="font-semibold text-emerald-700 dark:text-emerald-400">{card.amountFormatted}</span>
            <span>{t("ai_chat.agent_label_method", "Method")}:</span>
            <span className="font-medium text-foreground capitalize">{card.method.replace(/_/g, " ")}</span>
          </>
        )}
        {card.kind === "log_health_metric" && (
          <>
            <span>Readings:</span>
            <span className="font-mono font-semibold tabular-nums text-foreground">{card.summary}</span>
            {card.notes && (
              <>
                <span>Note:</span>
                <span className="text-foreground/90">{card.notes}</span>
              </>
            )}
          </>
        )}
        {card.kind === "log_medication_dose" && (
          <>
            <span>Medication:</span>
            <span className="font-medium text-foreground">
              {card.medicationName} {card.dosage ? `(${card.dosage})` : ""}
            </span>
            <span>Status:</span>
            <span className="font-medium capitalize text-teal-700 dark:text-teal-300">
              {card.status} · <span className="font-mono tabular-nums text-muted-foreground">{card.scheduledTime}</span>
            </span>
          </>
        )}
        {card.kind === "redeem_gift_card" && (
          <>
            <span>Code:</span>
            <span className="font-mono font-semibold text-foreground">{card.code}</span>
            <span>Value:</span>
            <span className="font-mono font-semibold tabular-nums text-teal-700 dark:text-teal-300">{card.amountFormatted}</span>
          </>
        )}
        {card.kind === "add_medication" && (
          <>
            <span>{t("ai_chat.agent_label_medication", "Medication")}:</span>
            <span className="font-medium text-foreground">
              {card.name}
              {card.dosage ? ` · ${card.dosage}` : ""}
            </span>
            {(card.frequency || card.timesOfDay) && (
              <>
                <span>{t("ai_chat.agent_label_schedule", "Schedule")}:</span>
                <span className="font-medium text-foreground tabular-nums">
                  {[card.frequency, card.timesOfDay].filter(Boolean).join(" · ")}
                </span>
              </>
            )}
            {card.instructions && (
              <>
                <span>{t("ai_chat.agent_label_notes", "Notes")}:</span>
                <span className="text-foreground/90 line-clamp-2">{card.instructions}</span>
              </>
            )}
          </>
        )}
        {card.kind === "save_address" && (
          <>
            <span>{t("ai_chat.agent_label_label", "Label")}:</span>
            <span className="font-medium text-foreground">
              {card.nickname}
              {card.isDefault ? " (Default)" : ""}
            </span>
            <span>{t("ai_chat.agent_label_address", "Address")}:</span>
            <span className="text-foreground/90 leading-snug">{card.addressSummary}</span>
          </>
        )}
        {card.kind === "leave_waitlist" && (
          <>
            <span>{t("ai_chat.agent_label_provider", "Provider")}:</span>
            <span className="font-medium text-foreground truncate">{card.providerName}</span>
            <span>{t("ai_chat.agent_label_when", "When")}:</span>
            <span className="font-medium text-foreground tabular-nums">{card.preferredDate}</span>
          </>
        )}
      </div>

      {status === "done" ? (
        <div className="flex items-center gap-1.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 rounded-lg px-2.5 py-1.5">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          <span>{state?.message || t("ai_chat.agent_action_done", "Action completed")}</span>
        </div>
      ) : isExpired ? (
        <div className="text-[11px] text-muted-foreground bg-muted/60 rounded-lg px-2.5 py-1.5">
          {t("ai_chat.agent_expired", "This confirmation expired. Please ask again.")}
        </div>
      ) : (
        <>
          {status === "error" && state?.message && (
            <div className="flex items-start gap-1.5 text-[11px] text-destructive bg-destructive/10 rounded-lg px-2.5 py-1.5">
              <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
              <span>{state.message}</span>
            </div>
          )}
          <div className="flex items-center gap-2 pt-0.5">
            <Button
              size="sm"
              disabled={status === "submitting"}
              onClick={() => onConfirm(card)}
              className={`flex-1 h-8 text-xs ${confirmBtnClass}`}
              data-testid={`button-agent-confirm-${card.id}`}
            >
              {status === "submitting" ? (
                <span className="inline-flex items-center gap-1.5">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  {t("ai_chat.agent_working", "Working…")}
                </span>
              ) : (
                confirmLabel
              )}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={status === "submitting"}
              onClick={() => onDismiss(card.id)}
              className="h-8 text-xs px-2.5"
              data-testid={`button-agent-dismiss-${card.id}`}
            >
              {t("ai_chat.agent_dismiss", "Dismiss")}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
