import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { ArrowDownToLine, Banknote, CheckCircle, Copy, Landmark, XCircle } from "lucide-react";
import { apiRequest, queryClient } from "@/lib/queryClient";
import {
  formatInCurrency,
  formatNativeWithUsd,
  formatDualUsdWithNative,
  nativeCurrencyForCountry,
  normalizeCurrencyCode,
  useAdminCurrency,
} from "@/lib/currency";
import { formatDateTime } from "@/lib/datetime";
import { useTranslation } from "react-i18next";

export function AdminPayoutsPanel() {
  const { t: translate } = useTranslation();
  const t = (key: string, options?: any): string =>
    String(translate(/^admin\.(review_moderation|category_requests|calendar\.|payouts|provider_wallets|provider_financials)/.test(key)
      ? key.replace(/^admin\./, "admin_dashboard.")
      : key, options));
  const { toast } = useToast();
  const { format: fmtCurrency } = useAdminCurrency();
  const [statusFilter, setStatusFilter] = useState("pending");
  const [actionId, setActionId] = useState<string | null>(null);
  const [actionType, setActionType] = useState<"approved" | "rejected" | "paid">("approved");
  const [adminNote, setAdminNote] = useState("");
  const [paymentRef, setPaymentRef] = useState("");

  const {
    data: requests = [],
    isLoading,
    refetch,
  } = useQuery<any[]>({
    queryKey: ["/api/admin/payout-requests", statusFilter],
    queryFn: () =>
      fetch(`/api/admin/payout-requests?status=${statusFilter}`, {
        credentials: "include",
      }).then((r) => r.json()),
  });

  const updateMutation = useMutation({
    mutationFn: ({
      id,
      status,
      adminNote: note,
      paymentReference,
    }: {
      id: string;
      status: string;
      adminNote?: string;
      paymentReference?: string;
    }) =>
      apiRequest("PATCH", `/api/admin/payout-requests/${id}`, {
        status,
        adminNote: note,
        paymentReference,
      }),
    onSuccess: () => {
      toast({ title: t("admin.payouts.updated") });
      refetch();
      queryClient.invalidateQueries({ queryKey: ["/api/admin/payout-requests"] });
      setActionId(null);
      setAdminNote("");
      setPaymentRef("");
    },
    onError: (e: any) =>
      toast({
        title: t("admin.payouts.update_failed"),
        description: e.message,
        variant: "destructive",
      }),
  });

  function openAction(
    id: string,
    type: "approved" | "rejected" | "paid",
  ) {
    setActionId(id);
    setActionType(type);
    setAdminNote("");
    setPaymentRef("");
  }

  function submitAction() {
    if (!actionId) return;
    updateMutation.mutate({
      id: actionId,
      status: actionType,
      adminNote: adminNote || undefined,
      paymentReference: paymentRef || undefined,
    });
  }

  function copyValue(label: string, val: string) {
    if (!val || typeof navigator === "undefined" || !navigator.clipboard) return;
    navigator.clipboard.writeText(val).then(() => {
      toast({ title: `${label} copied`, description: val });
    }).catch(() => {});
  }

  function statusBadge(s: string) {
    if (s === "pending")
      return <Badge className="bg-amber-100 text-amber-800">{t("admin.payouts.pending", "Pending")}</Badge>;
    if (s === "on_hold")
      return <Badge className="bg-orange-100 text-orange-800">{t("admin.payouts.on_hold", "On hold")}</Badge>;
    if (s === "approved")
      return <Badge className="bg-blue-100 text-blue-800">{t("admin.payouts.approved", "Approved")}</Badge>;
    if (s === "paid")
      return <Badge className="bg-emerald-100 text-emerald-800">{t("admin.payouts.paid", "Paid")}</Badge>;
    if (s === "rejected")
      return <Badge className="bg-red-100 text-red-800">{t("admin.payouts.rejected", "Rejected")}</Badge>;
    if (s === "cancelled")
      return <Badge className="bg-slate-100 text-slate-700">{t("admin.payouts.cancelled", "Cancelled")}</Badge>;
    return <Badge variant="outline">{s}</Badge>;
  }

  function getDualRequestDisplay(r: any) {
    const reqCcy = normalizeCurrencyCode(
      r.requested_currency || r.display_currency || nativeCurrencyForCountry(r.country_code),
    );
    if (r.requested_amount_local != null && r.requested_amount_local !== "") {
      return formatNativeWithUsd(
        r.requested_amount_local,
        reqCcy,
        r.requested_amount_usd ?? r.amount,
        r.request_exchange_rate,
      );
    }
    const usdStr = fmtCurrency(r.requested_amount_usd ?? r.amount);
    return {
      primary: usdStr,
      usd: null as string | null,
      rateLabel: null as string | null,
      currency: "USD",
    };
  }

  function formatBreakdownPill(amountUsd: number | string | null | undefined, r: any): string {
    const ccy = normalizeCurrencyCode(
      r.requested_currency || r.display_currency || nativeCurrencyForCountry(r.country_code),
    );
    const rate = Number(r.request_exchange_rate ?? 0);
    if (ccy !== "USD" && Number.isFinite(rate) && rate > 0) {
      const dual = formatDualUsdWithNative(amountUsd, ccy, rate);
      return `${dual.native} (${dual.usd})`;
    }
    return fmtCurrency(amountUsd ?? 0);
  }

  const totalAmount = requests.reduce(
    (sum: number, r: any) => sum + Number(r.amount || 0),
    0,
  );

  // Per-currency queue totals for Layer 2 rollup transparency
  const queueTotalsByCurrency = requests.reduce<Record<string, { local: number; usd: number; count: number }>>((acc, r: any) => {
    const ccy = normalizeCurrencyCode(
      r.requested_currency || r.display_currency || nativeCurrencyForCountry(r.country_code),
    );
    if (!acc[ccy]) acc[ccy] = { local: 0, usd: 0, count: 0 };
    const localVal = r.requested_amount_local != null && r.requested_amount_local !== ""
      ? Number(r.requested_amount_local)
      : Number(r.amount || 0);
    acc[ccy].local += Number.isFinite(localVal) ? localVal : 0;
    acc[ccy].usd += Number(r.amount || 0);
    acc[ccy].count += 1;
    return acc;
  }, {});

  const actionRow = actionId ? requests.find((r: any) => r.id === actionId) : null;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between flex-wrap gap-3">
            <div>
              <CardTitle className="flex items-center gap-2">
                <ArrowDownToLine className="h-5 w-5 text-emerald-600" />
                {t("admin.payouts.title")}
              </CardTitle>
              <CardDescription>
                {t("admin.payouts.description")}
              </CardDescription>
            </div>
            <div className="flex gap-1.5 flex-wrap">
              {(["pending", "on_hold", "approved", "paid", "rejected", "cancelled"] as const).map(
                (s) => (
                  <Button
                    key={s}
                    size="sm"
                    variant={statusFilter === s ? "default" : "outline"}
                    onClick={() => setStatusFilter(s)}
                    className="capitalize text-xs h-7 px-2"
                    data-testid={`button-payout-filter-${s}`}
                  >
                    {t(`admin.payouts.${s}`, s.replace("_", " "))}
                  </Button>
                ),
              )}
            </div>
          </div>
          {requests.length > 0 && (
            <div className="mt-2 space-y-1.5">
              <p className="text-sm text-muted-foreground">
                {t(requests.length === 1 ? "admin.payouts.request_count" : "admin.payouts.request_count_plural", { count: requests.length })} ·{" "}
                {t("admin.payouts.total")}: <strong>{fmtCurrency(totalAmount)} USD</strong>
              </p>
              <div className="flex flex-wrap gap-1.5">
                {Object.entries(queueTotalsByCurrency).map(([ccy, grp]) => (
                  <Badge key={ccy} variant="outline" className="text-xs font-normal gap-1.5 bg-muted/40">
                    <span className="font-semibold">{ccy}</span>
                    <span>{formatInCurrency(grp.local, ccy)}</span>
                    {ccy !== "USD" && (
                      <span className="text-muted-foreground">(≈ {fmtCurrency(grp.usd)})</span>
                    )}
                    <span className="text-muted-foreground">· {grp.count}</span>
                  </Badge>
                ))}
              </div>
            </div>
          )}
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="space-y-3">
              {Array.from({ length: 3 }).map((_, i) => (
                <div
                  key={i}
                  className="h-16 rounded-lg bg-muted animate-pulse"
                />
              ))}
            </div>
          ) : requests.length === 0 ? (
            <div className="text-center py-10 text-muted-foreground">
              <Banknote className="h-10 w-10 mx-auto mb-3 opacity-20" />
              <p className="text-sm">{t("admin.payouts.no_requests", { status: t(`admin.payouts.${statusFilter}`) })}</p>
            </div>
          ) : (
            <div className="space-y-3">
              {requests.map((r: any) => {
                const dualReq = getDualRequestDisplay(r);
                const payoutCurrency = r.bank_payout_currency || r.requested_currency || nativeCurrencyForCountry(r.country_code);
                const transferFields = [
                  { label: "Rail", value: r.bank_payment_rail ? String(r.bank_payment_rail).toUpperCase() : null, copyable: false },
                  { label: "Currency", value: payoutCurrency, copyable: false },
                  { label: "IBAN", value: r.bank_iban_number, copyable: true },
                  { label: "SWIFT / BIC", value: r.bank_swift_code, copyable: true },
                  { label: "Routing #", value: r.bank_routing_number, copyable: true },
                  { label: "Account #", value: r.bank_account_number || r.account_number_masked, copyable: !!r.bank_account_number },
                ].filter((f) => !!f.value);

                return (
                  <div
                    key={r.id}
                    className="rounded-lg border p-4 space-y-3 bg-card"
                    data-testid={`card-payout-${r.id}`}
                  >
                    <div className="flex items-start justify-between gap-3 flex-wrap">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-base font-bold text-foreground">
                            {dualReq.primary}
                          </span>
                          {dualReq.usd && (
                            <span className="text-xs text-muted-foreground font-medium">
                              (≈ {dualReq.usd} USD{dualReq.rateLabel ? ` ${dualReq.rateLabel}` : ""})
                            </span>
                          )}
                          {statusBadge(r.status)}
                          <Badge
                            variant="outline"
                            className="capitalize text-xs"
                          >
                            {r.method?.replace("_", " ")}
                          </Badge>
                          {r.country_code && (
                            <Badge variant="secondary" className="text-xs">
                              {r.country_code}
                            </Badge>
                          )}
                          {payoutCurrency && (
                            <Badge variant="outline" className="text-xs font-mono">
                              Pay in {payoutCurrency}
                            </Badge>
                          )}
                        </div>
                        <p className="text-sm text-muted-foreground mt-1">
                          <strong>{r.provider_name}</strong> · {r.provider_email}
                        </p>
                        <div className="mt-3 rounded-md border bg-muted/30 p-3">
                          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">
                            {t("admin.payouts.request_details")}
                          </p>
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-2 text-xs">
                            <div>
                              <span className="text-muted-foreground">{t("admin.payouts.requested_by")}</span>
                              <p className="font-medium">{r.provider_name}</p>
                              <p className="text-muted-foreground">{r.provider_email || t("admin.payouts.email_unavailable")}</p>
                            </div>
                            <div>
                              <span className="text-muted-foreground">{t("admin.payouts.request_id")}</span>
                              <p className="font-mono break-all">{r.id}</p>
                              <p className="text-muted-foreground">{t("admin.payouts.provider_id")}: {r.provider_id}</p>
                            </div>
                            <div>
                              <span className="text-muted-foreground">{t("admin.payouts.requested_at")}</span>
                              <p className="font-medium">{formatDateTime(r.created_at) || t("admin.payouts.unavailable")}</p>
                              <p className="text-muted-foreground">{t("admin.payouts.country")}: {r.country_code || "—"} · {t("admin.payouts.type")}: {r.provider_type || "—"}</p>
                            </div>
                            <div>
                              <span className="text-muted-foreground">{t("admin.payouts.provider_currency_amount")}</span>
                              <p className="font-semibold text-sm">{dualReq.primary}</p>
                              <p className="text-muted-foreground">
                                {t("admin.payouts.rate")}: {r.request_exchange_rate ? `1 USD = ${r.request_exchange_rate} ${r.requested_currency}` : t("admin.payouts.not_captured")}
                              </p>
                            </div>
                            <div>
                              <span className="text-muted-foreground">{t("admin.payouts.system_currency_amount")}</span>
                              <p className="font-semibold">{fmtCurrency(r.requested_amount_usd ?? r.amount)} USD</p>
                            </div>
                            <div>
                              <span className="text-muted-foreground">{t("admin.payouts.method_destination")}</span>
                              <p className="font-medium capitalize">{(r.method || r.payment_method || "—").replaceAll("_", " ")}</p>
                              <p className="text-muted-foreground">
                                {r.verified_bank_name || r.bank_name || t("admin.payouts.bank_not_provided")}
                                {(r.verified_account_holder || r.account_holder) ? ` · ${r.verified_account_holder || r.account_holder}` : ""}
                              </p>
                            </div>
                          </div>

                          {transferFields.length > 0 && (
                            <div className="mt-3 pt-2.5 border-t border-border/60">
                              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground mb-1.5">
                                <Landmark className="h-3.5 w-3.5" />
                                <span>Bank Transfer Instructions</span>
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
                                {transferFields.map((tf) => (
                                  <div
                                    key={tf.label}
                                    className="flex items-center justify-between gap-2 rounded border bg-background px-2.5 py-1.5"
                                  >
                                    <div className="min-w-0">
                                      <span className="text-[10px] text-muted-foreground block">{tf.label}</span>
                                      <span className="font-mono font-medium truncate block">{tf.value}</span>
                                    </div>
                                    {tf.copyable && tf.value && (
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="ghost"
                                        className="h-6 w-6 p-0 shrink-0"
                                        onClick={() => copyValue(tf.label, String(tf.value))}
                                        title={`Copy ${tf.label}`}
                                      >
                                        <Copy className="h-3 w-3" />
                                      </Button>
                                    )}
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                        {r.notes && (
                          <p className="text-xs text-muted-foreground italic mt-2">
                            "{r.notes}"
                          </p>
                        )}
                        {r.admin_note && (
                          <p className="text-xs bg-amber-50 border border-amber-100 text-amber-800 rounded px-2 py-1 mt-1">
                            {r.admin_note}
                          </p>
                        )}
                        {r.payment_reference && (
                          <p className="text-xs text-emerald-700 mt-1">
                            {t("admin.payouts.ref_label", { defaultValue: "Ref:" })} {r.payment_reference}
                          </p>
                        )}
                        <div className="mt-2 rounded-md border p-3">
                          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">
                            {t("admin.payouts.what_includes")}
                          </p>
                          <p className="text-xs text-muted-foreground mb-2">
                            {t("admin.payouts.settlement_snapshot")}
                          </p>
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs">
                            <span className="rounded bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-200 px-2 py-1">{t("admin.payouts.provider_service_earnings")}: <strong>{formatBreakdownPill(r.service_earnings_usd ?? 0, r)}</strong></span>
                            <span className="rounded bg-muted px-2 py-1">{t("admin.payouts.gross_provider_payout")}: <strong>{formatBreakdownPill(r.gross_settlement_amount_usd ?? r.amount, r)}</strong></span>
                            <span className="rounded bg-emerald-50 text-emerald-800 px-2 py-1">{t("admin.payouts.patient_tax_passed")}: <strong>{formatBreakdownPill(r.tax_pass_through_settlement_usd ?? 0, r)}</strong></span>
                            <span className="rounded bg-amber-50 text-amber-800 px-2 py-1">{t("admin.payouts.cash_platform_fee")}: <strong>{formatBreakdownPill(r.cash_platform_fee_settlement_usd ?? 0, r)}</strong></span>
                            <span className="rounded bg-orange-50 text-orange-800 px-2 py-1">{t("admin.payouts.cash_platform_tax")}: <strong>{formatBreakdownPill(r.cash_platform_tax_settlement_usd ?? 0, r)}</strong></span>
                            <span className="rounded bg-rose-50 text-rose-800 px-2 py-1">{t("admin.payouts.cash_commission")}: <strong>{formatBreakdownPill(r.cash_commission_settlement_usd ?? 0, r)}</strong></span>
                            <span className="rounded bg-red-50 text-red-800 px-2 py-1">{t("admin.payouts.total_cash_deductions")}: <strong>{formatBreakdownPill(r.cash_total_deduction_usd ?? 0, r)}</strong></span>
                            <span className="rounded bg-blue-50 text-blue-800 px-2 py-1">{t("admin.payouts.final_settlement")}: <strong>{formatBreakdownPill(r.final_settlement_amount_usd ?? r.amount, r)}</strong></span>
                          </div>
                        </div>
                        <p className="text-xs text-muted-foreground mt-1">
                          {t("admin.payouts.requested_label", { defaultValue: "Requested" })} {formatDateTime(r.created_at)}
                          {r.reviewed_by_name
                            ? ` · ${t("admin.payouts.reviewed_by")} ${r.reviewed_by_name}${r.reviewed_by_email ? ` (${r.reviewed_by_email})` : ""}`
                            : ""}
                          {r.reviewed_at
                            ? ` ${t("admin.payouts.on")} ${formatDateTime(r.reviewed_at)}`
                            : ""}
                          {r.paid_at
                            ? ` · ${t("admin.payouts.paid_label")} ${formatDateTime(r.paid_at)}`
                            : ""}
                        </p>
                      </div>
                      <div className="flex gap-1.5 flex-wrap">
                        {r.status === "pending" && (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-8 text-xs text-blue-700 border-blue-200"
                              onClick={() => openAction(r.id, "approved")}
                              data-testid={`button-approve-payout-${r.id}`}
                            >
                              <CheckCircle className="h-3.5 w-3.5 mr-1" />{" "}
                              {t("admin.payouts.approve")}
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-8 text-xs text-red-600 border-red-200"
                              onClick={() => openAction(r.id, "rejected")}
                              data-testid={`button-reject-payout-${r.id}`}
                            >
                              <XCircle className="h-3.5 w-3.5 mr-1" /> {t("admin.payouts.reject")}
                            </Button>
                          </>
                        )}
                        {r.status === "approved" && (
                          <Button
                            size="sm"
                            className="h-8 text-xs bg-emerald-600 hover:bg-emerald-700 text-white"
                            onClick={() => openAction(r.id, "paid")}
                            data-testid={`button-mark-paid-payout-${r.id}`}
                          >
                            <Banknote className="h-3.5 w-3.5 mr-1" /> {t("admin.payouts.mark_paid")}
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog
        open={!!actionId}
        onOpenChange={(o) => {
          if (!o) setActionId(null);
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {actionType === "approved"
                ? t("admin.payouts.approve_title")
                : actionType === "rejected"
                ? t("admin.payouts.reject_title")
                : t("admin.payouts.paid_title")}
            </DialogTitle>
            <DialogDescription>
              {actionType === "paid"
                ? t("admin.payouts.paid_description")
                : actionType === "rejected"
                ? t("admin.payouts.reject_description")
                : t("admin.payouts.approve_description")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            {actionRow && (() => {
              const dual = getDualRequestDisplay(actionRow);
              return (
                <div className="rounded-md border bg-muted/40 p-3 text-xs space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Amount to send:</span>
                    <span className="font-bold text-sm">
                      {dual.primary}
                      {dual.usd ? ` (≈ ${dual.usd} USD)` : ""}
                    </span>
                  </div>
                  {(actionRow.verified_bank_name || actionRow.bank_name) && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted-foreground">Bank:</span>
                      <span className="font-medium text-right">
                        {actionRow.verified_bank_name || actionRow.bank_name}
                        {(actionRow.verified_account_holder || actionRow.account_holder)
                          ? ` (${actionRow.verified_account_holder || actionRow.account_holder})`
                          : ""}
                      </span>
                    </div>
                  )}
                  {actionRow.bank_iban_number && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted-foreground">IBAN:</span>
                      <div className="flex items-center gap-1">
                        <span className="font-mono">{actionRow.bank_iban_number}</span>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-5 w-5 p-0"
                          onClick={() => copyValue("IBAN", actionRow.bank_iban_number)}
                        >
                          <Copy className="h-3 w-3" />
                        </Button>
                      </div>
                    </div>
                  )}
                  {actionRow.bank_swift_code && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted-foreground">SWIFT / BIC:</span>
                      <span className="font-mono">{actionRow.bank_swift_code}</span>
                    </div>
                  )}
                  {actionRow.bank_routing_number && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted-foreground">Routing #:</span>
                      <span className="font-mono">{actionRow.bank_routing_number}</span>
                    </div>
                  )}
                  {(actionRow.bank_account_number || actionRow.account_number_masked) && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted-foreground">Account #:</span>
                      <div className="flex items-center gap-1">
                        <span className="font-mono">{actionRow.bank_account_number || actionRow.account_number_masked}</span>
                        {actionRow.bank_account_number && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-5 w-5 p-0"
                            onClick={() => copyValue("Account #", actionRow.bank_account_number)}
                          >
                            <Copy className="h-3 w-3" />
                          </Button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}
            {actionType === "paid" && (
              <div className="space-y-1.5">
                <Label htmlFor="payout-ref">
                  {t("admin.payouts.payment_reference")}
                </Label>
                <Input
                  id="payout-ref"
                  value={paymentRef}
                  onChange={(e) => setPaymentRef(e.target.value)}
                  placeholder={t("admin.payouts.reference_placeholder")}
                  data-testid="input-payout-reference"
                />
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="payout-note">
                {t("admin.payouts.admin_note")}{" "}
                {actionType === "rejected" ? `(${t("admin.payouts.recommended")})` : `(${t("admin.payouts.optional")})`}
              </Label>
              <Textarea
                id="payout-note"
                value={adminNote}
                onChange={(e) => setAdminNote(e.target.value)}
                placeholder={
                  actionType === "rejected"
                    ? t("admin.payouts.rejection_reason_placeholder")
                    : t("admin.payouts.internal_note_placeholder")
                }
                rows={2}
                data-testid="input-payout-admin-note"
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setActionId(null)}
              disabled={updateMutation.isPending}
            >
              {t("admin.payouts.cancel")}
            </Button>
            <Button
              onClick={submitAction}
              disabled={updateMutation.isPending}
              className={
                actionType === "rejected"
                  ? "bg-red-600 hover:bg-red-700 text-white"
                  : actionType === "paid"
                  ? "bg-emerald-600 hover:bg-emerald-700 text-white"
                  : ""
              }
              data-testid="button-confirm-payout-action"
            >
              {updateMutation.isPending
                ? t("admin.payouts.processing")
                : actionType === "approved"
                ? t("admin.payouts.approve")
                : actionType === "rejected"
                ? t("admin.payouts.reject")
                : t("admin.payouts.mark_paid")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

