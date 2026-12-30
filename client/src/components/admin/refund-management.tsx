import { formatDate } from "@/lib/datetime";
import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { localizeMedicalTerm } from "@/lib/medical-localization";
import { localizePersonName, localizeDisplayName } from "@shared/display-localization";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import {
  useAdminCurrency,
  formatInCurrency,
  resolveBookingCurrency,
  formatNativeWithUsd,
} from "@/lib/currency";
import { currencyFractionDigits } from "@shared/currency";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Loader2, CheckCircle, XCircle, RotateCcw, DollarSign, Search,
  AlertCircle, Clock, ChevronLeft, ChevronRight, Settings2,
} from "lucide-react";

// ─── Types ────────────────────────────────────────────────────────────────────

interface RefundRow {
  id: string;
  appointment_number: string | null;
  date: string;
  start_time: string;
  total_amount: string;
  refund_amount: string;
  refund_status: string | null;
  refund_notes: string | null;
  cancelled_by: string | null;
  cancelled_at: string | null;
  appt_status: string;
  country_code: string;
  booking_currency?: string | null;
  display_currency: string | null;
  final_total_usd?: string | number | null;
  exchange_rate_used?: string | number | null;
  payment_status: string | null;
  payment_method?: string | null;
  visit_type: string | null;
  patient_id: string;
  patient_first: string | null;
  patient_last: string | null;
  patient_email: string | null;
  provider_name: string | null;
  service_name: string | null;
}

function formatPaymentMethodLabel(method: string | null | undefined): string {
  const m = String(method || "card").toLowerCase();
  if (m === "cash") return "Cash";
  if (m === "bank_transfer") return "Bank transfer";
  if (m === "wallet") return "Wallet";
  return "Card";
}

interface RefundRule {
  id: string;
  scenario: string;
  country_code: string;
  full_refund_hours: number;
  partial_refund_hours: number;
  partial_refund_percent: number;
  is_active: boolean;
  description: string | null;
}

// ─── Refund status badge ──────────────────────────────────────────────────────

function RefundStatusBadge({ status }: { status: string | null }) {
  const { t } = useTranslation();
  if (status === "processed")
    return <Badge className="bg-emerald-100 text-emerald-700 border-emerald-200 text-xs">{t("admin_refunds.processed")}</Badge>;
  if (status === "pending")
    return <Badge className="bg-amber-100 text-amber-700 border-amber-200 text-xs">{t("admin_refunds.pending")}</Badge>;
  if (status === "none")
    return <Badge className="bg-muted text-muted-foreground border-border text-xs">{t("admin_refunds.none")}</Badge>;
  return <Badge variant="secondary" className="text-xs">{status ?? "—"}</Badge>;
}

// ─── Process Refund Dialog ────────────────────────────────────────────────────

function ProcessRefundDialog({
  refund,
  open,
  onOpenChange,
}: {
  refund: RefundRow;
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const { toast } = useToast();
  const { t } = useTranslation();
  const { format: fmtMoney } = useAdminCurrency();
  const [action, setAction] = useState<"approve" | "reject" | "partial" | "manual">("approve");
  const [amount, setAmount] = useState(refund.refund_amount || "0");
  const [note, setNote] = useState("");

  const mut = useMutation({
    mutationFn: () =>
      apiRequest("POST", `/api/admin/refunds/${refund.id}/process`, {
        action,
        amount: Number(amount),
        note: note.trim() || undefined,
      }).then(r => r.json()),
    onSuccess: (data) => {
      const m = String(data?.refundMethod || refund.payment_method || "").toLowerCase();
      const amtStr = data?.currency && data?.refundAmountLocal != null
        ? formatInCurrency(Number(data.refundAmountLocal), String(data.currency))
        : fmtMoney(data.refundAmt);
      toast({
        title: action === "reject" ? t("admin_refunds.refund_declined") : t("admin_refunds.refund_processed"),
        description: action === "reject"
          ? t("admin_refunds.no_funds_moved")
          : m === "cash"
            ? t("admin_refunds.recorded_cash", "Cash refund of {{amount}} recorded (no wallet credit).", { amount: amtStr })
            : m === "bank_transfer"
              ? t("admin_refunds.recorded_bank", "Bank transfer refund of {{amount}} recorded (no wallet credit).", { amount: amtStr })
              : m === "card"
                ? t("admin_refunds.issued_to_card", "{{amount}} refunded to original card.", { amount: amtStr })
                : m === "mixed"
                  ? t("admin_refunds.issued_to_original", "{{amount}} refunded to original payment methods.", { amount: amtStr })
                  : t("admin_refunds.issued_to_wallet", { amount: amtStr }),
      });
      queryClient.invalidateQueries({ queryKey: ["/api/admin/refunds"] });
      onOpenChange(false);
    },
    onError: (e: any) => toast({ title: t("common.failed"), description: e?.message, variant: "destructive" }),
  });

  const totalPaid = Number(refund.total_amount || 0);
  const suggestedRefund = Number(refund.refund_amount || 0);
  const refundCurrency = resolveBookingCurrency(refund);
  const totalDual = formatNativeWithUsd(totalPaid, refundCurrency, refund.final_total_usd, refund.exchange_rate_used);
  const suggestedDual = formatNativeWithUsd(suggestedRefund, refundCurrency, null, refund.exchange_rate_used);
  const patientName = [refund.patient_first, refund.patient_last].filter(Boolean).join(" ") || refund.patient_email || t("admin_refunds.unknown_member");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md" data-testid={`dialog-process-refund-${refund.id}`}>
        <DialogHeader>
          <DialogTitle>{t("admin_refunds.process_title")}</DialogTitle>
          <DialogDescription>
            {t("admin_refunds.appointment")} {refund.appointment_number ?? "#" + refund.id.slice(0, 8)} · {patientName}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          {/* Summary */}
          <div className="grid grid-cols-2 gap-2 text-sm rounded-lg bg-muted/50 p-3">
            <span className="text-muted-foreground">{t("admin_refunds.paid")}</span>
            <span className="font-medium text-right">
              {totalDual.primary}
              {totalDual.usd && <span className="block text-[11px] font-normal text-muted-foreground">≈ {totalDual.usd} USD</span>}
            </span>
            <span className="text-muted-foreground">{t("admin_refunds.policy_refund")}</span>
            <span className="font-medium text-right">
              {suggestedDual.primary}
              {suggestedDual.usd && <span className="block text-[11px] font-normal text-muted-foreground">≈ {suggestedDual.usd} USD</span>}
            </span>
            <span className="text-muted-foreground">{t("admin_refunds.payment_mode", "Payment mode")}</span>
            <span className="font-medium text-right">{formatPaymentMethodLabel(refund.payment_method)}</span>
            <span className="text-muted-foreground">{t("admin_refunds.cancelled_by")}</span>
            <span className="font-medium text-right capitalize">{refund.cancelled_by ?? "—"}</span>
          </div>

          {["cash", "bank_transfer"].includes(String(refund.payment_method || "").toLowerCase()) && action !== "reject" && (
            <div className="flex items-start gap-2 p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 text-xs border border-amber-200 dark:border-amber-800">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>
                {String(refund.payment_method).toLowerCase() === "cash"
                  ? t("admin_refunds.cash_no_wallet_notice", "Cash booking: confirming will record the refund and reverse offline fees without crediting the member's wallet. The provider should return cash directly.")
                  : t("admin_refunds.bank_no_wallet_notice", "Bank transfer booking: confirming will record the refund and reverse offline fees without crediting the member's wallet.")}
              </span>
            </div>
          )}

          {/* Action picker */}
          <div className="space-y-2">
            <Label>{t("admin_refunds.action")}</Label>
            <div className="grid grid-cols-2 gap-2">
              {(["approve", "partial", "manual", "reject"] as const).map(a => (
                <button
                  key={a}
                  type="button"
                  onClick={() => { setAction(a); if (a === "approve") setAmount(String(suggestedRefund)); }}
                  data-testid={`refund-action-${a}`}
                  className={`text-sm py-2 px-3 rounded-lg border-2 transition-all capitalize ${action === a ? "border-primary bg-primary/5 font-medium" : "border-border hover:border-primary/40"}`}
                >
                  {a === "approve" && `✓ ${t("admin_refunds.approve")}`}
                  {a === "partial" && `½ ${t("admin_refunds.partial")}`}
                  {a === "manual" && `✎ ${t("admin_refunds.manual")}`}
                  {a === "reject" && `✕ ${t("admin_refunds.reject")}`}
                </button>
              ))}
            </div>
          </div>

          {/* Amount override (partial / manual) */}
          {(action === "partial" || action === "manual") && (
            <div className="space-y-1.5">
              <Label>{t("admin_refunds.refund_amount")} ({refundCurrency})</Label>
              <div className="relative">
                <span className="absolute left-3 top-2.5 text-xs font-medium text-muted-foreground">{refundCurrency}</span>
                <Input
                  type="number"
                  min={0}
                  max={totalPaid}
                  step={currencyFractionDigits(refundCurrency) > 0 ? 0.01 : 1}
                  value={amount}
                  onChange={e => setAmount(e.target.value)}
                  className="pl-12"
                  data-testid="input-refund-amount-override"
                />
              </div>
              <p className="text-xs text-muted-foreground">
                {t("admin_refunds.maximum", { amount: totalDual.primary })}
                {totalDual.usd ? ` (≈ ${totalDual.usd} USD)` : ""}
              </p>
            </div>
          )}

          {/* Note */}
          <div className="space-y-1.5">
            <Label>{t("admin_refunds.admin_note")} <span className="text-muted-foreground">({t("admin_refunds.optional")})</span></Label>
            <Textarea
              rows={2}
              placeholder={t("admin_refunds.reason_placeholder")}
              value={note}
              onChange={e => setNote(e.target.value)}
              data-testid="textarea-refund-note"
            />
          </div>

          {action === "reject" && (
            <div className="flex items-start gap-2 p-2 rounded-lg bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300 text-xs border border-amber-200 dark:border-amber-800">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{t("admin_refunds.reject_notice")}</span>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>{t("common.cancel")}</Button>
          <Button
            disabled={mut.isPending}
            variant={action === "reject" ? "destructive" : "default"}
            onClick={() => mut.mutate()}
            data-testid="button-confirm-refund-process"
          >
            {mut.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}
            {action === "approve" && (
              String(refund.payment_method || "").toLowerCase() === "wallet"
                ? t("admin_refunds.approve_send_wallet")
                : t("admin_refunds.approve_process", "Approve & record refund")
            )}
            {action === "partial" && t("admin_refunds.partial_send")}
            {action === "manual" && t("admin_refunds.manual_send")}
            {action === "reject" && t("admin_refunds.decline")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Refund Management Panel ──────────────────────────────────────────────────

export function RefundManagementPanel() {
  const { t, i18n } = useTranslation();
  const { format: fmtMoney } = useAdminCurrency();
  const [statusFilter, setStatusFilter] = useState("pending");
  const [countryFilter, setCountryFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<RefundRow | null>(null);

  const { data, isLoading } = useQuery<{ refunds: RefundRow[]; total: number }>({
    queryKey: ["/api/admin/refunds", statusFilter, countryFilter, search, page],
    queryFn: () => {
      const p = new URLSearchParams({ status: statusFilter, page: String(page) });
      if (countryFilter !== "all") p.set("country", countryFilter);
      if (search.trim()) p.set("q", search.trim());
      return fetch(`/api/admin/refunds?${p}`, { credentials: "include" }).then(r => r.json());
    },
  });

  const refunds = data?.refunds ?? [];
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / 50));

  const STATUS_OPTS = ["pending", "processed", "none", "all"];

  return (
    <div className="space-y-4">
      {/* Filters */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-lg">
            <RotateCcw className="h-5 w-5 text-primary" />
            {t("admin_refunds.operations_title")}
          </CardTitle>
          <CardDescription>{t("admin_refunds.operations_desc")}</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap gap-3 items-end">
            {/* Status filter pills */}
            <div className="flex flex-wrap gap-1.5">
              {STATUS_OPTS.map(s => (
                <button
                  key={s}
                  type="button"
                  onClick={() => { setStatusFilter(s); setPage(1); }}
                  data-testid={`filter-refund-${s}`}
                  className={`px-3 py-1 rounded-full text-xs font-medium border capitalize transition-all ${statusFilter === s ? "bg-primary text-primary-foreground border-primary" : "border-border hover:bg-muted"}`}
                >
                  {t(`admin_refunds.status.${s}`)}
                </button>
              ))}
            </div>

            {/* Country filter */}
            <Select value={countryFilter} onValueChange={v => { setCountryFilter(v); setPage(1); }}>
              <SelectTrigger className="w-32 h-8 text-xs" data-testid="select-refund-country">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("admin_refunds.all_countries")}</SelectItem>
                <SelectItem value="HU">{t("admin_refunds.hungary")}</SelectItem>
                <SelectItem value="IR">{t("admin_refunds.iran")}</SelectItem>
              </SelectContent>
            </Select>

            {/* Search */}
            <div className="relative flex-1 min-w-[200px]">
              <Search className="absolute left-3 top-2 h-4 w-4 text-muted-foreground" />
              <Input
                value={search}
                onChange={e => { setSearch(e.target.value); setPage(1); }}
                placeholder={t("admin_refunds.search_placeholder")}
                className="pl-9 h-8 text-xs"
                data-testid="input-refund-search"
              />
            </div>

            <span className="text-xs text-muted-foreground ml-auto">
              {t(total === 1 ? "admin_refunds.result_one" : "admin_refunds.result_many", { count: total })}
            </span>
          </div>
        </CardContent>
      </Card>

      {/* Table */}
      <Card>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="flex justify-center py-12">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          ) : refunds.length === 0 ? (
            <div className="text-center py-12 text-muted-foreground">
              <CheckCircle className="h-10 w-10 mx-auto mb-2 opacity-20" />
              <p className="text-sm">{t("admin_refunds.no_match")}</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/40 text-xs text-muted-foreground uppercase tracking-wide">
                  <tr>
                    <th className="text-left px-4 py-3">{t("admin_refunds.appt_number")}</th>
                    <th className="text-left px-4 py-3">{t("admin_refunds.member")}</th>
                    <th className="text-left px-4 py-3">{t("admin_refunds.provider")}</th>
                    <th className="text-left px-4 py-3">{t("admin_refunds.service")}</th>
                    <th className="text-right px-4 py-3">{t("admin_refunds.paid")}</th>
                    <th className="text-right px-4 py-3">{t("admin_refunds.refund")}</th>
                    <th className="text-center px-4 py-3">{t("admin_refunds.status_label")}</th>
                    <th className="text-center px-4 py-3">{t("admin_refunds.by")}</th>
                    <th className="text-center px-4 py-3">{t("admin_refunds.country")}</th>
                    <th className="text-center px-4 py-3">{t("admin_refunds.date")}</th>
                    <th className="px-4 py-3"></th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {refunds.map(r => {
                    const rawPatientName = [r.patient_first, r.patient_last].filter(Boolean).join(" ") || r.patient_email || "—";
                    const patientName = rawPatientName === r.patient_email || rawPatientName === "—" ? rawPatientName : localizePersonName(rawPatientName, i18n.language);
                    const cancelDate = r.cancelled_at ? formatDate(r.cancelled_at, { month: "short", day: "numeric" }) : "—";
                    return (
                      <tr key={r.id} className="hover:bg-muted/20" data-testid={`row-refund-${r.id}`}>
                        <td className="px-4 py-3 font-mono text-xs">{r.appointment_number ?? r.id.slice(0, 8)}</td>
                        <td className="px-4 py-3">
                          <div className="font-medium truncate max-w-[140px]" title={patientName}>{patientName}</div>
                          <div className="text-xs text-muted-foreground">{r.patient_email}</div>
                        </td>
                        <td className="px-4 py-3 text-xs truncate max-w-[120px]">{r.provider_name ? localizeDisplayName(r.provider_name, i18n.language) : "—"}</td>
                        <td className="px-4 py-3 text-xs truncate max-w-[120px]">{r.service_name ? localizeMedicalTerm(r.service_name, t, i18n.language) : "—"}</td>
                        {(() => {
                          const rowCur = resolveBookingCurrency(r);
                          const paidDual = formatNativeWithUsd(Number(r.total_amount), rowCur, r.final_total_usd, r.exchange_rate_used);
                          const hasRefund = r.refund_amount && Number(r.refund_amount) > 0;
                          const refDual = hasRefund
                            ? formatNativeWithUsd(Number(r.refund_amount), rowCur, null, r.exchange_rate_used)
                            : null;
                          return (
                            <>
                              <td className="px-4 py-3 text-right font-mono">
                                <div>{paidDual.primary}</div>
                                {paidDual.usd && <div className="text-[10px] text-muted-foreground">≈ {paidDual.usd} USD</div>}
                              </td>
                              <td className="px-4 py-3 text-right font-mono">
                                {refDual ? (
                                  <>
                                    <div>{refDual.primary}</div>
                                    {refDual.usd && <div className="text-[10px] text-muted-foreground">≈ {refDual.usd} USD</div>}
                                  </>
                                ) : "—"}
                              </td>
                            </>
                          );
                        })()}
                        <td className="px-4 py-3 text-center">
                          <div className="flex flex-col items-center gap-1">
                            <RefundStatusBadge status={r.refund_status} />
                            {r.payment_method && (
                              <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                                {formatPaymentMethodLabel(r.payment_method)}
                              </Badge>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-center text-xs capitalize">{r.cancelled_by ?? "—"}</td>
                        <td className="px-4 py-3 text-center">
                          <Badge variant="outline" className="text-xs">{r.country_code}</Badge>
                        </td>
                        <td className="px-4 py-3 text-center text-xs text-muted-foreground">{cancelDate}</td>
                        <td className="px-4 py-3">
                          {r.refund_status === "pending" && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 text-xs rounded-lg"
                              onClick={() => setSelected(r)}
                              data-testid={`button-process-refund-${r.id}`}
                            >
                              {t("admin_refunds.review")}
                            </Button>
                          )}
                          {r.refund_status === "processed" && (
                            <span className="text-xs text-emerald-600 flex items-center gap-1">
                              <CheckCircle className="h-3.5 w-3.5" />
                              {t("admin_refunds.done")}
                            </span>
                          )}
                          {r.refund_notes && (
                            <p className="text-xs text-muted-foreground italic mt-0.5 max-w-[120px] truncate" title={r.refund_notes}>{r.refund_notes}</p>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex items-center justify-center gap-3 py-4 border-t">
              <Button size="sm" variant="ghost" onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}>
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <span className="text-xs text-muted-foreground">{t("admin_refunds.page_of", { page, total: totalPages })}</span>
              <Button size="sm" variant="ghost" onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages}>
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Process dialog */}
      {selected && (
        <ProcessRefundDialog
          refund={selected}
          open={!!selected}
          onOpenChange={v => { if (!v) setSelected(null); }}
        />
      )}
    </div>
  );
}

// ─── Refund Rules Panel ───────────────────────────────────────────────────────

function RuleRow({ rule, onSave }: { rule: RefundRule; onSave: (id: string, patch: Partial<RefundRule>) => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({ ...rule });
  const [saving, setSaving] = useState(false);
  const { toast } = useToast();
  const { t } = useTranslation();

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave(rule.id, {
        full_refund_hours: Number(draft.full_refund_hours),
        partial_refund_hours: Number(draft.partial_refund_hours),
        partial_refund_percent: Number(draft.partial_refund_percent),
        is_active: draft.is_active,
        description: draft.description,
      } as any);
      setEditing(false);
    } catch { toast({ title: t("admin_refunds.save_failed"), variant: "destructive" }); }
    finally { setSaving(false); }
  };

  const scenarioLabel = t(`admin_refunds.scenarios.${rule.scenario}`, { defaultValue: rule.scenario });

  return (
    <tr className={`border-b text-sm ${!rule.is_active ? "opacity-50" : ""}`} data-testid={`row-rule-${rule.id}`}>
      <td className="px-4 py-3 font-medium">{scenarioLabel}</td>
      <td className="px-4 py-3">
        <Badge variant="outline" className="text-xs">{rule.country_code}</Badge>
      </td>
      {editing ? (
        <>
          <td className="px-4 py-3">
            <Input type="number" className="h-7 w-20 text-xs" value={draft.full_refund_hours} onChange={e => setDraft(d => ({ ...d, full_refund_hours: Number(e.target.value) }))} data-testid={`input-rule-full-${rule.id}`} />
          </td>
          <td className="px-4 py-3">
            <Input type="number" className="h-7 w-20 text-xs" value={draft.partial_refund_hours} onChange={e => setDraft(d => ({ ...d, partial_refund_hours: Number(e.target.value) }))} />
          </td>
          <td className="px-4 py-3">
            <Input type="number" min={0} max={100} className="h-7 w-20 text-xs" value={draft.partial_refund_percent} onChange={e => setDraft(d => ({ ...d, partial_refund_percent: Number(e.target.value) }))} />
          </td>
          <td className="px-4 py-3">
            <Switch checked={draft.is_active} onCheckedChange={v => setDraft(d => ({ ...d, is_active: v }))} className="scale-75" />
          </td>
          <td className="px-4 py-3">
            <Input className="h-7 text-xs w-40" value={draft.description ?? ""} onChange={e => setDraft(d => ({ ...d, description: e.target.value }))} />
          </td>
          <td className="px-4 py-3 flex gap-1">
            <Button size="sm" className="h-7 text-xs" onClick={handleSave} disabled={saving}>
              {saving ? <Loader2 className="h-3 w-3 animate-spin" /> : t("admin_refunds.save")}
            </Button>
            <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => { setDraft({ ...rule }); setEditing(false); }}>{t("common.cancel")}</Button>
          </td>
        </>
      ) : (
        <>
          <td className="px-4 py-3">{rule.full_refund_hours}h</td>
          <td className="px-4 py-3">{rule.partial_refund_hours}h</td>
          <td className="px-4 py-3">{rule.partial_refund_percent}%</td>
          <td className="px-4 py-3">
            {rule.is_active ? <Badge className="bg-emerald-100 text-emerald-700 text-xs">{t("admin_refunds.active")}</Badge> : <Badge variant="secondary" className="text-xs">{t("admin_refunds.off")}</Badge>}
          </td>
          <td className="px-4 py-3 text-xs text-muted-foreground max-w-[200px] truncate">{rule.description ?? "—"}</td>
          <td className="px-4 py-3">
            <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setEditing(true)} data-testid={`button-edit-rule-${rule.id}`}>{t("admin_refunds.edit")}</Button>
          </td>
        </>
      )}
    </tr>
  );
}

export function RefundRulesPanel() {
  const { toast } = useToast();
  const { t } = useTranslation();
  const { data: rules = [], isLoading } = useQuery<RefundRule[]>({
    queryKey: ["/api/admin/refund-rules"],
  });

  const saveMut = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Partial<RefundRule> }) =>
      apiRequest("PUT", `/api/admin/refund-rules/${id}`, patch).then(r => r.json()),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/refund-rules"] });
      toast({ title: t("admin_refunds.rule_saved") });
    },
    onError: () => toast({ title: t("admin_refunds.save_failed"), variant: "destructive" }),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg">
          <Settings2 className="h-5 w-5 text-primary" />
          {t("admin_refunds.policy_title")}
        </CardTitle>
        <CardDescription>
          {t("admin_refunds.policy_desc")}
        </CardDescription>
      </CardHeader>
      <CardContent className="p-0">
        {isLoading ? (
          <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-xs text-muted-foreground uppercase tracking-wide">
                <tr>
                  <th className="text-left px-4 py-3">{t("admin_refunds.scenario")}</th>
                  <th className="text-left px-4 py-3">{t("admin_refunds.country")}</th>
                  <th className="text-left px-4 py-3">{t("admin_refunds.full_refund_if")}</th>
                  <th className="text-left px-4 py-3">{t("admin_refunds.partial_refund_if")}</th>
                  <th className="text-left px-4 py-3">{t("admin_refunds.partial_percent")}</th>
                  <th className="text-left px-4 py-3">{t("admin_refunds.status_label")}</th>
                  <th className="text-left px-4 py-3">{t("admin_refunds.description")}</th>
                  <th className="px-4 py-3"></th>
                </tr>
              </thead>
              <tbody>
                {rules.map(rule => (
                  <RuleRow
                    key={rule.id}
                    rule={rule}
                    onSave={(id, patch) => saveMut.mutateAsync({ id, patch })}
                  />
                ))}
                {rules.length === 0 && (
                  <tr><td colSpan={8} className="text-center py-8 text-muted-foreground text-sm">{t("admin_refunds.no_rules")}</td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
