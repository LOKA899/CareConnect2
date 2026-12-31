import { useState, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { QK } from "@/lib/query-keys";
import { useCurrency, formatInCurrency, resolveBookingCurrency } from "@/lib/currency";
import { CURRENCY_CONFIGS, SUPPORTED_CURRENCY_CODES } from "@shared/currency";
import { useTranslation } from "react-i18next";
import { reportPaymentMethodLabel } from "@/lib/report-localization";
import { Header } from "@/components/header";
import { Footer } from "@/components/footer";
import { PageBreadcrumbs } from "@/components/page-breadcrumbs";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Wallet, Clock, CheckCircle2, TrendingUp, Filter, X, Download,
  ChevronDown, ChevronUp, AlertTriangle, ReceiptText, Info,
} from "lucide-react";
import { formatDate as fmtDate } from "@/lib/datetime";
import {
  Tooltip, TooltipContent, TooltipProvider, TooltipTrigger,
} from "@/components/ui/tooltip";

interface RichEarning {
  id: string;
  providerId: string;
  appointmentId: string;
  status: string;
  paidAt: string | null;
  paidByUserId: string | null;
  payoutReference: string | null;
  bookingCurrency?: string | null;
  displayCurrency: string | null;
  exchangeRateUsed: string | null;
  createdAt: string;
  // appointment context
  appointmentDate: string | null;
  startTime: string | null;
  visitType: string | null;
  appointmentNumber: string | null;
  appointmentStatus: string | null;
  paymentStatus: string | null;
  refundStatus: string | null;
  cancelledBy: string | null;
  cancelledAt: string | null;
  countryCode: string | null;
  paymentMethod: string | null;
  providerGrossEarningsUsd: string | null;
  providerGrossEarningsLocal: string | null;
  providerGrossEarningsSnapshot: string | null;
  providerCommissionLocal: string | null;
  providerNetEarningsSnapshot: string | null;
  grossProviderPayoutUsd: string | null;
  settlementAmountUsd: string | null;
  providerNetEarningsUsd: string | null;
  providerNetEarningsLocal: string | null;
  cashPlatformFeeDeductionUsd: string | null;
  cashPlatformTaxDeductionUsd: string | null;
  cashCommissionDeductionUsd: string | null;
  cashPlatformFeeReversedUsd: string | null;
  cashPlatformTaxReversedUsd: string | null;
  cashCommissionReversedUsd: string | null;
  cashWalletDebitAppliedUsd: string | null;
  serviceName: string | null;
  patientFirstName: string | null;
  patientLastName: string | null;
}

interface EarningsPayload {
  earnings: RichEarning[];
  summary: {
    totalEarnings: string;
    pendingAmount: string;
    paidAmount: string;
    grossProviderPayout?: string;
    count: number;
  };
}

type ProviderTranslator = (key: string, fallback: string, options?: Record<string, unknown>) => string;

const CURRENCY_OPTIONS = [
  { value: "all", labelKey: "provider_sweep.earnings.all_currencies", fallback: "All currencies" },
  ...SUPPORTED_CURRENCY_CODES.map((code) => ({
    value: code,
    labelKey: `provider_sweep.earnings.${code.toLowerCase()}`,
    fallback: `${code} — ${CURRENCY_CONFIGS[code].name}`,
  })),
];

const STATUS_OPTIONS = [
  { value: "all", labelKey: "provider_sweep.earnings.all_payment_statuses", fallback: "All payment statuses" },
  { value: "completed", labelKey: "provider_sweep.earnings.payment_completed", fallback: "Payment completed" },
  { value: "pending", labelKey: "provider_sweep.earnings.payment_pending", fallback: "Payment pending" },
];

const VISIT_TYPE_LABELS: Record<string, string> = {
  clinic: "provider_sweep.earnings.clinic",
  clinic_visit: "provider_sweep.earnings.clinic",
  home_visit: "provider_sweep.earnings.home",
  online: "provider_sweep.earnings.online",
  telemedicine: "provider_sweep.earnings.video",
};

function formatDate(value: Date | string | null | undefined) {
  return fmtDate(value) || "—";
}

function patientName(e: RichEarning) {
  const name = [e.patientFirstName, e.patientLastName].filter(Boolean).join(" ");
  return name || "—";
}

function visitBadge(type: string | null, translate: ProviderTranslator) {
  if (!type) return null;
  const labelKey = VISIT_TYPE_LABELS[type];
  const label = labelKey ? translate(labelKey, type) : type;
  const colors: Record<string, string> = {
    clinic: "bg-blue-100 text-blue-700 border-blue-200",
    clinic_visit: "bg-blue-100 text-blue-700 border-blue-200",
    home_visit: "bg-purple-100 text-purple-700 border-purple-200",
    online: "bg-cyan-100 text-cyan-700 border-cyan-200",
    telemedicine: "bg-cyan-100 text-cyan-700 border-cyan-200",
  };
  return (
    <Badge className={`text-xs border ${colors[type] ?? "bg-muted text-muted-foreground border-border"}`}>
      {label}
    </Badge>
  );
}

type EarningDisplay = {
  providerGross: number;
  providerCommission: number;
  providerNet: number;
  offlineFee: number;
  settlement: number;
  fmtPay: (n: number) => string;
};

/** Resolve only provider-owned settlement values in one display currency. */
function resolveEarningDisplay(
  e: RichEarning,
  fmtUsd: (n: number) => string,
): EarningDisplay {
  const displayCurrency = resolveBookingCurrency(e);
  const localGross = Number(e.providerGrossEarningsLocal ?? e.providerGrossEarningsSnapshot ?? 0);
  const localNet = Number(e.providerNetEarningsLocal ?? e.providerNetEarningsSnapshot ?? 0);
  const hasLocal = displayCurrency !== "USD" && (localGross > 0 || localNet > 0);
  const rawRate = Number(e.exchangeRateUsed ?? 0);
  const isZeroDec = ["HUF", "IRR", "JPY", "KRW"].includes(displayCurrency);
  const usdToLocal = rawRate > 0
    ? (isZeroDec && rawRate < 1 ? 1 / rawRate : rawRate)
    : 0;
  const toDisplay = (usd: number) => (hasLocal && usdToLocal > 0) ? usd * usdToLocal : usd;
  const grossUsd = Number(e.providerGrossEarningsUsd ?? e.grossProviderPayoutUsd ?? 0);
  const netUsd = Number(e.providerNetEarningsUsd ?? e.grossProviderPayoutUsd ?? 0);
  const commissionUsd = Math.max(0, grossUsd - netUsd);
   const offlineFeeUsd =
      Math.max(0,
        Number(e.cashPlatformFeeDeductionUsd ?? 0)
        + Number(e.cashPlatformTaxDeductionUsd ?? 0)
        + Number(e.cashCommissionDeductionUsd ?? 0)
        - Number(e.cashPlatformFeeReversedUsd ?? 0)
        - Number(e.cashPlatformTaxReversedUsd ?? 0)
        - Number(e.cashCommissionReversedUsd ?? 0),
      );
  const settlementUsd = e.settlementAmountUsd == null ? netUsd : Number(e.settlementAmountUsd);
  const localCommission = Number(e.providerCommissionLocal ?? 0) > 0
    ? Number(e.providerCommissionLocal)
    : Math.max(0, localGross - localNet);

  return {
    providerGross: hasLocal && localGross > 0 ? localGross : toDisplay(grossUsd),
     providerCommission: hasLocal ? localCommission : toDisplay(commissionUsd),
    providerNet: hasLocal && localNet > 0 ? localNet : toDisplay(netUsd),
    offlineFee: toDisplay(offlineFeeUsd),
    settlement: toDisplay(settlementUsd),
    fmtPay: hasLocal ? (n: number) => formatInCurrency(n, displayCurrency) : fmtUsd,
  };
}

function EarningBreakdownContent({ e, fmt }: { e: RichEarning; fmt: (n: number) => string }) {
  const { t } = useTranslation();
  const {
    providerGross,
    providerCommission,
    providerNet,
    offlineFee,
    settlement,
    fmtPay,
  } = resolveEarningDisplay(e, fmt);

  return (
    <div className="md:ml-2 border-l-2 border-primary/20 pl-3 sm:pl-4 mt-1">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">

        {/* LEFT: Provider earnings waterfall */}
        <div>
          <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">
            {t("provider_dashboard.earnings_breakdown", "Earnings Breakdown")}
          </p>
          <div className="space-y-1 text-sm">
            <div className="flex justify-between gap-4">
              <span className="text-muted-foreground">{t("provider_dashboard.provider_gross", "Provider gross earnings")}</span>
              <span className="tabular-nums font-medium">{fmtPay(providerGross)}</span>
            </div>
            {providerCommission > 0 && (
              <div className="flex justify-between gap-4 pl-3">
                <span className="text-muted-foreground">{t("provider_dashboard.provider_commission", "Provider-side commission")}</span>
                <span className="tabular-nums font-medium text-orange-600">−{fmtPay(providerCommission)}</span>
              </div>
            )}
            <div className="flex justify-between gap-4 border-t pt-1 mt-1 font-bold text-emerald-700 dark:text-emerald-400">
              <span>{t("provider_dashboard.provider_net", "Provider net earnings")}</span>
              <span className="tabular-nums">{fmtPay(providerNet)}</span>
            </div>
            {offlineFee > 0 && (
              <div className="flex justify-between gap-4 text-orange-600">
                <span>{t("provider_dashboard.settlement_deduction", "Provider settlement deduction")}</span>
                <span className="tabular-nums font-medium">−{fmtPay(offlineFee)}</span>
              </div>
            )}
            <div className="flex justify-between gap-4 border-t pt-1 mt-1 font-bold text-emerald-700 dark:text-emerald-400">
              <span>{t("provider_dashboard.settlement", "Settlement")}</span>
              <span className="tabular-nums">{fmtPay(settlement)}</span>
            </div>
          </div>
        </div>

        {/* Appointment metadata */}
        <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs text-muted-foreground border-t pt-2">
          {e.appointmentNumber && (
            <div><span className="font-medium text-foreground">{t("provider_dashboard.ref", "Ref:")}</span> {e.appointmentNumber}</div>
          )}
          {e.paymentStatus && (
            <div><span className="font-medium text-foreground">{t("provider_dashboard.payment", "Payment:")}</span> {e.paymentStatus}</div>
          )}
          {e.appointmentStatus && (
            <div><span className="font-medium text-foreground">{t("provider_dashboard.appt_status", "Appt status:")}</span> {e.appointmentStatus}</div>
          )}
          {e.paymentMethod && (
            <div><span className="font-medium text-foreground">{t("provider_dashboard.method", "Method:")}</span> {reportPaymentMethodLabel(t, e.paymentMethod)}</div>
          )}
          {e.cancelledBy && (
            <div className="text-red-600">
              <span className="font-medium">{t("provider_dashboard.cancelled_by", "Cancelled by:")}</span> {e.cancelledBy}
              {e.cancelledAt && ` ${t("provider_dashboard.on", "on")} ${formatDate(e.cancelledAt)}`}
            </div>
          )}
          <div>
            <span className="font-medium text-foreground">{t("provider_dashboard.payout", "Payout:")}</span>{" "}
            {e.status === "paid" ? t("provider_dashboard.paid", "paid") : t("provider_dashboard.pending", "pending")}
            {e.payoutReference ? ` · ${e.payoutReference}` : ""}
          </div>
        </div>
      </div>
    </div>
  );
}

function EarningBreakdownRow({ e, fmt }: { e: RichEarning; fmt: (n: number) => string }) {
  return (
    <TableRow className="bg-muted/20 hover:bg-muted/30">
      <TableCell colSpan={8} className="pt-0 pb-3 px-4">
        <EarningBreakdownContent e={e} fmt={fmt} />
      </TableCell>
    </TableRow>
  );
}

export default function ProviderEarnings() {
  const { t, i18n } = useTranslation();
  const { format: fmtMoney } = useCurrency();
  const { data, isLoading } = useQuery<EarningsPayload>({
    queryKey: QK.providerEarnings(),
  });

  const [statusFilter, setStatusFilter] = useState("all");
  const [currencyFilter, setCurrencyFilter] = useState("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const allEarnings = data?.earnings ?? [];

  const filteredEarnings = useMemo(() => {
    let list = allEarnings;
    if (statusFilter !== "all") list = list.filter((e) => e.paymentStatus === statusFilter);
    if (currencyFilter !== "all") {
      list = list.filter((e) => {
        const cur = resolveBookingCurrency(e);
        return cur === currencyFilter;
      });
    }
    if (dateFrom) list = list.filter((e) => (e.appointmentDate ?? e.createdAt.slice(0, 10)) >= dateFrom);
    if (dateTo) list = list.filter((e) => (e.appointmentDate ?? e.createdAt.slice(0, 10)) <= dateTo);
    return list;
  }, [allEarnings, statusFilter, currencyFilter, dateFrom, dateTo]);

  // Earnings are canonical net economics; settlement amount is the separate
  // amount actually paid/withdrawable from the provider wallet.
  const netPayoutUsd = (e: RichEarning) => Number(e.providerNetEarningsUsd ?? 0);
  const netPayoutLocal = (e: RichEarning) =>
    e.providerNetEarningsLocal != null ? Number(e.providerNetEarningsLocal) : null;
  const uniqueCurrencies = useMemo(() => {
    const s = new Set<string>();
    for (const e of filteredEarnings) s.add(resolveBookingCurrency(e));
    return [...s];
  }, [filteredEarnings]);
  const singleLocalCurrency =
    uniqueCurrencies.length === 1 && uniqueCurrencies[0] !== "USD" ? uniqueCurrencies[0] : null;
  const allHaveLocal =
    singleLocalCurrency != null &&
    filteredEarnings.length > 0 &&
    filteredEarnings.every((e) => netPayoutLocal(e) != null);

  const filteredTotal = filteredEarnings.reduce((s, e) => s + netPayoutUsd(e), 0);
  const filteredPending = filteredEarnings.filter((e) => e.status !== "paid").reduce((s, e) => s + netPayoutUsd(e), 0);
  const filteredPaid = filteredEarnings.filter((e) => e.status === "paid").reduce((s, e) => s + netPayoutUsd(e), 0);

  const filteredTotalLocal = allHaveLocal ? filteredEarnings.reduce((s, e) => s + (netPayoutLocal(e) ?? 0), 0) : null;
  const filteredPendingLocal = allHaveLocal ? filteredEarnings.filter((e) => e.status !== "paid").reduce((s, e) => s + (netPayoutLocal(e) ?? 0), 0) : null;
  const filteredPaidLocal = allHaveLocal ? filteredEarnings.filter((e) => e.status === "paid").reduce((s, e) => s + (netPayoutLocal(e) ?? 0), 0) : null;

  const isFiltered = statusFilter !== "all" || currencyFilter !== "all" || !!dateFrom || !!dateTo;
  const clearFilters = () => { setStatusFilter("all"); setCurrencyFilter("all"); setDateFrom(""); setDateTo(""); };

  const summaryTotal = isFiltered ? filteredTotal : Number(data?.summary?.totalEarnings || 0);
  const summaryPending = isFiltered ? filteredPending : Number(data?.summary?.pendingAmount || 0);
  const summaryPaid = isFiltered ? filteredPaid : Number(data?.summary?.paidAmount || 0);
  const summaryCount = isFiltered ? filteredEarnings.length : (data?.summary?.count || 0);
  const renderSummaryAmt = (usdVal: number, localVal: number | null) => {
    if (singleLocalCurrency && localVal != null) {
      return (
        <>
          <span>{formatInCurrency(localVal, singleLocalCurrency)}</span>
          <span className="block text-xs font-normal text-muted-foreground mt-0.5">
            ≈ {formatInCurrency(usdVal, "USD")} USD
          </span>
        </>
      );
    }
    return fmtMoney(usdVal);
  };

  async function handleExport() {
    setExporting(true);
    try {
      const lang = (i18n.language || "en").split("-")[0];
      const res = await fetch(`/api/provider/earnings/export?lang=${encodeURIComponent(lang)}`, {
        credentials: "include",
        headers: { "X-App-Language": lang, "Accept-Language": lang },
      });
      if (!res.ok) throw new Error("Export failed");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const cd = res.headers.get("Content-Disposition") ?? "";
      const match = cd.match(/filename="(.+?)"/);
      a.download = match?.[1] ?? "earnings.csv";
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      /* ignore */
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <Header />
      <PageBreadcrumbs
        items={[{ label: t("provider_sweep.earnings.dashboard", "Provider Dashboard"), href: "/provider/dashboard" }, { label: t("provider_earnings.title", "Earnings") }]}
        fallback="/provider/dashboard"
      />
      <main className="flex-1 container mx-auto px-3 sm:px-4 py-6 sm:py-8 max-w-6xl">

        <div className="mb-6 flex flex-col sm:flex-row sm:items-start justify-between gap-3 sm:gap-4">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight" data-testid="heading-earnings">
              {t("provider_earnings.title", "Earnings & Payouts")}
            </h1>
            <p className="text-muted-foreground mt-1 text-sm">
               {t("provider_dashboard.earnings_desc", "Per-appointment earnings history with full deduction transparency.")}
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            className="w-full sm:w-auto min-h-[44px] sm:min-h-0"
            onClick={handleExport}
            disabled={exporting || allEarnings.length === 0}
            data-testid="button-export-earnings"
          >
            {exporting
              ? <><Clock className="h-3.5 w-3.5 mr-1.5 animate-spin" />{t("provider_earnings.exporting", "Exporting…")}</>
               : <><Download className="h-3.5 w-3.5 mr-1.5" />{t("provider_dashboard.export_csv", "Export CSV")}</>}
          </Button>
        </div>

        {/* ── Filter bar ── */}
        <Card className="mb-6" data-testid="card-earnings-filters">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-medium flex items-center flex-wrap gap-2">
              <Filter className="h-4 w-4" />
               {t("provider_dashboard.filter_earnings", "Filter earnings")}
              {isFiltered && (
                <button
                  onClick={clearFilters}
                  className="ml-auto flex items-center gap-1 min-h-[36px] px-2 text-xs text-muted-foreground hover:text-foreground"
                  data-testid="button-clear-earnings-filters"
                >
                   <X className="h-3 w-3" /> {t("provider_dashboard.clear_filters", "Clear filters")}
                </button>
              )}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="space-y-1">
                 <Label className="text-xs">{t("provider_dashboard.payment_status", "Payment status")}</Label>
                <Select value={statusFilter} onValueChange={setStatusFilter}>
                  <SelectTrigger className="min-h-[40px] sm:h-8 text-xs" data-testid="select-earnings-status-filter">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {STATUS_OPTIONS.map((o) => (
                      <SelectItem key={o.value} value={o.value}>{t(o.labelKey, o.fallback)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                 <Label className="text-xs">{t("provider_dashboard.currency", "Currency")}</Label>
                <Select value={currencyFilter} onValueChange={setCurrencyFilter}>
                  <SelectTrigger className="min-h-[40px] sm:h-8 text-xs" data-testid="select-currency-filter">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CURRENCY_OPTIONS.map((o) => (
                      <SelectItem key={o.value} value={o.value}>{t(o.labelKey, o.fallback)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                 <Label className="text-xs">{t("provider_dashboard.from_date", "From date")}</Label>
                <Input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="min-h-[40px] sm:h-8 text-xs"
                  data-testid="input-earnings-date-from"
                />
              </div>
              <div className="space-y-1">
                 <Label className="text-xs">{t("provider_dashboard.to_date", "To date")}</Label>
                <Input
                  type="date"
                  value={dateTo}
                  min={dateFrom}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="min-h-[40px] sm:h-8 text-xs"
                  data-testid="input-earnings-date-to"
                />
              </div>
            </div>
            {isFiltered && (
              <p className="mt-2 text-xs text-muted-foreground" data-testid="text-filter-results">
                 {t("provider_dashboard.showing_records", "Showing")} <span className="font-semibold text-foreground">{filteredEarnings.length}</span> {t("provider_dashboard.of_records", "of")} {allEarnings.length} {t("provider_dashboard.records", "records")}
              </p>
            )}
          </CardContent>
        </Card>

        {/* ── Summary cards ── */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-8">
          <Card data-testid="card-total-earnings">
            <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
              <CardTitle className="text-sm font-medium text-muted-foreground">
                 {t("provider_dashboard.total_net_payout", "Total net payout")}
                 {isFiltered && <span className="ml-1 text-[10px] text-primary">({t("provider_dashboard.filtered", "filtered")})</span>}
              </CardTitle>
              <TrendingUp className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              {isLoading ? <Skeleton className="h-8 w-32" /> : (
                <div className="text-2xl font-bold" data-testid="text-summary-total">
                  {renderSummaryAmt(summaryTotal, filteredTotalLocal)}
                </div>
              )}
              <p className="text-xs text-muted-foreground mt-1">
                 {t("provider_dashboard.from_completed_appointments", "From {{count}} completed appointment(s)", { count: summaryCount })}
              </p>
            </CardContent>
          </Card>

          <Card data-testid="card-pending-payouts">
            <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
              <CardTitle className="text-sm font-medium text-muted-foreground">
                 {t("provider_dashboard.pending_payouts", "Pending payouts")}
                 {isFiltered && <span className="ml-1 text-[10px] text-primary">({t("provider_dashboard.filtered", "filtered")})</span>}
              </CardTitle>
              <Clock className="h-4 w-4 text-amber-500" />
            </CardHeader>
            <CardContent>
              {isLoading ? <Skeleton className="h-8 w-32" /> : (
                <div className="text-2xl font-bold text-amber-600 dark:text-amber-400" data-testid="text-summary-pending">
                  {renderSummaryAmt(summaryPending, filteredPendingLocal)}
                </div>
              )}
               <p className="text-xs text-muted-foreground mt-1">{t("provider_dashboard.awaiting_payout_admin", "Awaiting payout from admin")}</p>
            </CardContent>
          </Card>

          <Card data-testid="card-paid-amount">
            <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
              <CardTitle className="text-sm font-medium text-muted-foreground">
                 {t("provider_dashboard.paid_out", "Paid out")}
                 {isFiltered && <span className="ml-1 text-[10px] text-primary">({t("provider_dashboard.filtered", "filtered")})</span>}
              </CardTitle>
              <CheckCircle2 className="h-4 w-4 text-green-500" />
            </CardHeader>
            <CardContent>
              {isLoading ? <Skeleton className="h-8 w-32" /> : (
                <div className="text-2xl font-bold text-green-600 dark:text-green-400" data-testid="text-summary-paid">
                  {renderSummaryAmt(summaryPaid, filteredPaidLocal)}
                </div>
              )}
               <p className="text-xs text-muted-foreground mt-1">{t("provider_dashboard.already_received", "Already received")}</p>
            </CardContent>
          </Card>
        </div>

        {/* ── Earnings table ── */}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <Wallet className="h-5 w-5" />
                   {t("provider_dashboard.earnings_history", "Earnings history")}
                </CardTitle>
                <CardDescription>
                   {t("provider_dashboard.earnings_history_desc", "Click any row to see the full deduction breakdown for that appointment.")}
                </CardDescription>
              </div>
              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button variant="ghost" size="icon" className="h-7 w-7">
                      <Info className="h-4 w-4 text-muted-foreground" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="left" className="max-w-xs text-xs">
                     <p className="font-semibold mb-1">{t("provider_dashboard.earnings_calculated", "How your earnings are calculated:")}</p>
                     <p>{t("provider_dashboard.earnings_formula", "Provider gross earnings − provider-side commission = provider net earnings.")}</p>
                     <p>{t("provider_dashboard.offline_deductions_desc", "Offline settlement deductions, when applicable, are shown separately before the final settlement amount.")}</p>
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            {isLoading ? (
              <div className="p-6 space-y-2">
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
              </div>
            ) : filteredEarnings.length === 0 ? (
              <div className="text-center py-12 text-muted-foreground" data-testid="text-no-earnings">
                {isFiltered
                   ? t("provider_dashboard.no_earnings_filtered", "No earnings match the current filters.")
                   : t("provider_dashboard.no_earnings_yet", "No earnings yet. Complete appointments to start earning.")}
              </div>
            ) : (
              <>
              <div className="md:hidden divide-y">
                {filteredEarnings.map((e) => {
                  const expanded = expandedId === e.id;
                  const hasRefund = e.refundStatus && e.refundStatus !== "none";
                  const { providerGross, providerCommission, settlement, fmtPay } =
                    resolveEarningDisplay(e, fmtMoney);
                  return (
                    <div
                      key={e.id}
                      className="p-4 space-y-3 cursor-pointer hover:bg-muted/20 transition-colors"
                      onClick={() => setExpandedId(expanded ? null : e.id)}
                      data-testid={`row-earning-mobile-${e.id}`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="text-sm font-semibold break-words">
                            {e.serviceName ?? "—"}
                          </div>
                          {e.appointmentNumber && (
                            <div className="text-[10px] text-muted-foreground font-mono">
                              {e.appointmentNumber}
                            </div>
                          )}
                          <div className="text-xs text-muted-foreground pt-0.5">
                            {formatDate(e.appointmentDate ?? e.createdAt)}
                            {e.startTime ? ` · ${e.startTime}` : ""}
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="text-base tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                            {fmtPay(settlement)}
                          </div>
                          <div className="text-[10px] text-muted-foreground">
                            {t("provider_dashboard.settlement", "Settlement")}
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-xs bg-muted/30 rounded-lg p-2.5">
                        <div>
                          <span className="text-muted-foreground block">{t("provider_dashboard.patient_label", "Member")}</span>
                          <span className="font-medium text-foreground break-words">{patientName(e)}</span>
                        </div>
                        <div>
                          <span className="text-muted-foreground block">{t("provider_dashboard.provider_gross_short", "Provider gross")}</span>
                          <span className="tabular-nums font-medium text-foreground">{fmtPay(providerGross)}</span>
                        </div>
                        <div>
                          <span className="text-muted-foreground block">{t("provider_dashboard.provider_deduction", "Provider deduction")}</span>
                          <span className="tabular-nums font-medium text-foreground">
                            {providerCommission > 0 ? `−${fmtPay(providerCommission)}` : "—"}
                          </span>
                        </div>
                        <div>
                          <span className="text-muted-foreground block">{t("provider_dashboard.type_label", "Type")}</span>
                          <div className="mt-0.5">
                            {visitBadge(e.visitType, (key, fallback, options) => String(t(key, fallback, options))) ?? "—"}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-0.5">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {["paid", "completed"].includes(e.paymentStatus ?? "") ? (
                            <Badge className="bg-green-500/10 text-green-700 dark:text-green-400 border border-green-500/20 text-xs">
                              {t("provider_dashboard.paid", "Paid")}
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/20 text-xs">
                              {e.paymentStatus ?? t("provider_dashboard.pending", "Pending")}
                            </Badge>
                          )}
                          {hasRefund && (
                            <Badge className="bg-red-500/10 text-red-700 border-red-500/20 text-xs">
                              <AlertTriangle className="h-2.5 w-2.5 mr-0.5" />
                              {t("provider_dashboard.refund", "Refund")}
                            </Badge>
                          )}
                        </div>
                        <button
                          type="button"
                          className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted/40"
                          onClick={(ev) => { ev.stopPropagation(); setExpandedId(expanded ? null : e.id); }}
                          aria-label={t("provider_dashboard.earnings_breakdown", "Earnings Breakdown")}
                        >
                          {expanded
                            ? <ChevronUp className="h-4 w-4" />
                            : <ChevronDown className="h-4 w-4" />}
                        </button>
                      </div>

                      {expanded && (
                        <div className="pt-2 border-t border-border/60" onClick={(ev) => ev.stopPropagation()}>
                          <EarningBreakdownContent e={e} fmt={fmtMoney} />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="hidden md:block overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/30">
                       <TableHead className="pl-4 w-[160px]">{t("provider_dashboard.appointment_date", "Appointment date")}</TableHead>
                       <TableHead>{t("provider_dashboard.service_label", "Service")}</TableHead>
                       <TableHead className="hidden md:table-cell">{t("provider_dashboard.patient_label", "Member")}</TableHead>
                       <TableHead className="hidden sm:table-cell">{t("provider_dashboard.type_label", "Type")}</TableHead>
                       <TableHead className="text-right">{t("provider_dashboard.provider_gross_short", "Provider gross")}</TableHead>
                       <TableHead className="text-right hidden sm:table-cell">{t("provider_dashboard.provider_deduction", "Provider deduction")}</TableHead>
                       <TableHead className="text-right">{t("provider_dashboard.settlement", "Settlement")}</TableHead>
                       <TableHead className="w-[130px]">{t("provider_dashboard.payment_status", "Payment status")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredEarnings.map((e) => {
                      const expanded = expandedId === e.id;
                      const hasRefund = e.refundStatus && e.refundStatus !== "none";
                      return (
                        <>
                          <TableRow
                            key={e.id}
                            className="cursor-pointer hover:bg-muted/30 transition-colors"
                            onClick={() => setExpandedId(expanded ? null : e.id)}
                            data-testid={`row-earning-${e.id}`}
                          >
                            <TableCell className="pl-4" data-testid={`text-earning-date-${e.id}`}>
                              <div className="text-sm">
                                {formatDate(e.appointmentDate ?? e.createdAt)}
                              </div>
                              {e.startTime && (
                                <div className="text-xs text-muted-foreground">{e.startTime}</div>
                              )}
                            </TableCell>
                            <TableCell>
                              <div className="text-sm font-medium max-w-[180px] truncate">
                                {e.serviceName ?? "—"}
                              </div>
                              {e.appointmentNumber && (
                                <div className="text-[10px] text-muted-foreground font-mono">
                                  {e.appointmentNumber}
                                </div>
                              )}
                            </TableCell>
                            <TableCell className="hidden md:table-cell text-sm text-muted-foreground">
                              {patientName(e)}
                            </TableCell>
                            <TableCell className="hidden sm:table-cell">
                              {visitBadge(e.visitType, (key, fallback, options) => String(t(key, fallback, options)))}
                            </TableCell>
                            {(() => {
                              const { providerGross, providerCommission, settlement, fmtPay } =
                                resolveEarningDisplay(e, fmtMoney);
                              return (
                                <>
                                  <TableCell className="text-right tabular-nums text-sm">
                                    {fmtPay(providerGross)}
                                  </TableCell>
                                  <TableCell className="text-right tabular-nums text-sm text-muted-foreground hidden sm:table-cell">
                                    {providerCommission > 0 ? `−${fmtPay(providerCommission)}` : "—"}
                                  </TableCell>
                                  <TableCell className="text-right tabular-nums font-semibold text-emerald-700 dark:text-emerald-400" data-testid={`text-earning-amount-${e.id}`}>
                                    {fmtPay(settlement)}
                                  </TableCell>
                                </>
                              );
                            })()}
                            <TableCell>
                              <div className="flex items-center gap-1 flex-wrap">
                                {["paid", "completed"].includes(e.paymentStatus ?? "") ? (
                                  <Badge className="bg-green-500/10 text-green-700 dark:text-green-400 border border-green-500/20 text-xs" data-testid={`badge-status-${e.id}`}>
                                     {t("provider_dashboard.paid", "Paid")}
                                  </Badge>
                                ) : (
                                  <Badge variant="outline" className="bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/20 text-xs" data-testid={`badge-status-${e.id}`}>
                                     {e.paymentStatus ?? t("provider_dashboard.pending", "Pending")}
                                  </Badge>
                                )}
                                {hasRefund && (
                                  <Badge className="bg-red-500/10 text-red-700 border-red-500/20 text-xs" data-testid={`badge-refund-${e.id}`}>
                                    <AlertTriangle className="h-2.5 w-2.5 mr-0.5" />
                                     {t("provider_dashboard.refund", "Refund")}
                                  </Badge>
                                )}
                                <button
                                  className="ml-1 text-muted-foreground hover:text-foreground"
                                  data-testid={`button-expand-${e.id}`}
                                  onClick={(ev) => { ev.stopPropagation(); setExpandedId(expanded ? null : e.id); }}
                                >
                                  {expanded
                                    ? <ChevronUp className="h-3.5 w-3.5" />
                                    : <ChevronDown className="h-3.5 w-3.5" />}
                                </button>
                              </div>
                            </TableCell>
                          </TableRow>
                          {expanded && (
                            <EarningBreakdownRow key={`${e.id}-detail`} e={e} fmt={fmtMoney} />
                          )}
                        </>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
              </>
            )}
          </CardContent>
        </Card>

        {/* ── Formula legend ── */}
        {!isLoading && allEarnings.length > 0 && (
          <Card className="mt-4 bg-muted/30">
            <CardContent className="pt-4 pb-3">
              <div className="flex items-start gap-2">
                <ReceiptText className="h-4 w-4 text-muted-foreground mt-0.5 shrink-0" />
                <div className="text-xs text-muted-foreground space-y-0.5">
                   <p className="font-medium text-foreground">{t("provider_dashboard.earnings_calculated", "How your earnings are calculated")}</p>
                   <p>{t("provider_dashboard.earnings_formula_full", "Provider gross earnings − provider-side deductions = provider net earnings and settlement.")}</p>
                   <p>{t("provider_dashboard.earnings_exclusions", "Member totals, platform fees, taxes, surcharges, and booking price lines are not included in provider earnings.")}</p>
                </div>
              </div>
            </CardContent>
          </Card>
        )}

      </main>
      <Footer />
    </div>
  );
}
