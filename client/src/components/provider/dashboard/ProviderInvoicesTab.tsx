import { useState, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { FileText, Search, Download, Loader2, Receipt } from "lucide-react";
import { QK } from "@/lib/query-keys";
import { formatDate } from "@/lib/datetime";
import { formatInCurrency } from "@/lib/currency";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

type ProviderInvoiceRow = {
  id: string;
  appointmentId?: string | null;
  invoiceNumber: string;
  invoiceType?: string | null;
  issuerType?: string | null;
  sellerName?: string | null;
  issueDate?: string | null;
  dueDate?: string | null;
  serviceDate?: string | null;
  totalAmount?: string | number | null;
  currency?: string | null;
  countryCode?: string | null;
  status?: string | null;
};

function resolveCurrency(inv: ProviderInvoiceRow): string {
  if (inv.currency && inv.currency.trim()) return inv.currency.trim().toUpperCase();
  const cc = (inv.countryCode || "").toUpperCase();
  if (cc === "IR") return "IRR";
  if (cc === "HU") return "HUF";
  return "USD";
}

function statusDotClass(status?: string | null): string {
  switch ((status || "").toLowerCase()) {
    case "paid":
      return "bg-emerald-600 dark:bg-emerald-400";
    case "overdue":
      return "bg-red-600 dark:bg-red-400";
    case "due":
    case "pending":
      return "bg-amber-500 dark:bg-amber-400";
    case "refunded":
      return "bg-sky-600 dark:bg-sky-400";
    default:
      return "bg-slate-400 dark:bg-slate-500";
  }
}

function statusTextClass(status?: string | null): string {
  switch ((status || "").toLowerCase()) {
    case "paid":
      return "text-emerald-700 dark:text-emerald-400";
    case "overdue":
      return "text-red-700 dark:text-red-400";
    case "due":
    case "pending":
      return "text-amber-700 dark:text-amber-400";
    case "refunded":
      return "text-sky-700 dark:text-sky-400";
    default:
      return "text-slate-600 dark:text-slate-400";
  }
}

function escapeCsvCell(value: unknown): string {
  const s = String(value ?? "");
  const escaped = s.replace(/"/g, '""');
  return /[",\n\r]/.test(escaped) ? `"${escaped}"` : escaped;
}

export function ProviderInvoicesTab() {
  const { t, i18n } = useTranslation();
  const lng = (i18n.language || "en").split("-")[0];

  const { data: invoices = [], isLoading } = useQuery<ProviderInvoiceRow[]>({
    queryKey: QK.myInvoices(),
  });

  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");

  // Extra client-side guard matching server policy: providers only browse
  // their Service Invoices and B2B Commission Invoices.
  const providerInvoices = useMemo(
    () =>
      invoices.filter(
        (inv) => (inv.invoiceType || "service_invoice") !== "platform_fee_invoice",
      ),
    [invoices],
  );

  const summary = useMemo(() => {
    let serviceCount = 0;
    let commissionCount = 0;
    for (const inv of providerInvoices) {
      if ((inv.invoiceType || "service_invoice") === "commission_invoice") {
        commissionCount++;
      } else {
        serviceCount++;
      }
    }
    return {
      total: providerInvoices.length,
      serviceCount,
      commissionCount,
    };
  }, [providerInvoices]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return providerInvoices.filter((inv) => {
      const invType = inv.invoiceType || "service_invoice";
      if (typeFilter !== "all" && invType !== typeFilter) return false;
      if (statusFilter !== "all" && (inv.status || "").toLowerCase() !== statusFilter) {
        return false;
      }
      if (q) {
        const hay = `${inv.invoiceNumber || ""} ${inv.sellerName || ""} ${inv.status || ""} ${invType}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [providerInvoices, search, typeFilter, statusFilter]);

  const typeLabel = (kind?: string | null) => {
    if ((kind || "") === "commission_invoice") {
      return t("split_invoice.type_commission", "Commission Invoice");
    }
    return t("split_invoice.type_service", "Service Invoice");
  };

  const directionLabel = (kind?: string | null) => {
    if ((kind || "") === "commission_invoice") {
      return t("provider_dashboard.invoice_dir_commission", "GoldenLife → You");
    }
    return t("provider_dashboard.invoice_dir_service", "You → Patient");
  };

  const handleExportCsv = () => {
    const headers = [
      "Invoice Number",
      "Type",
      "Direction",
      "Issue Date",
      "Due Date",
      "Service Date",
      "Amount",
      "Currency",
      "Status",
    ];
    const rows = filtered.map((inv) => [
      inv.invoiceNumber,
      inv.invoiceType || "service_invoice",
      directionLabel(inv.invoiceType),
      inv.issueDate ? formatDate(inv.issueDate) : "",
      inv.dueDate ? formatDate(inv.dueDate) : "",
      inv.serviceDate || "",
      inv.totalAmount ?? 0,
      resolveCurrency(inv),
      inv.status || "",
    ]);
    const csv = [headers, ...rows].map((r) => r.map(escapeCsvCell).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `my-invoices-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  if (isLoading) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h3 className="text-lg font-semibold tracking-tight text-foreground">
            {t("provider_dashboard.my_invoices_title", "My Invoices")}
          </h3>
          <p className="text-sm text-muted-foreground">
            {t(
              "provider_dashboard.my_invoices_desc",
              "Download your patient Service Invoices and GoldenLife B2B Commission Invoices.",
            )}
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="w-full sm:w-auto min-h-[44px] sm:min-h-0"
          onClick={handleExportCsv}
          disabled={filtered.length === 0}
          data-testid="button-provider-export-invoices-csv"
        >
          <Download className="h-4 w-4 me-1.5" />
          {t("admin_extra.invoice.export_csv", { defaultValue: "Export CSV" })}
        </Button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-md border border-border bg-card px-4 py-3">
          <div className="text-xs text-muted-foreground">
            {t("provider_dashboard.invoices_kpi_total", "Total Invoices")}
          </div>
          <div className="mt-1 text-2xl font-semibold tabular-nums text-foreground">
            {summary.total}
          </div>
        </div>
        <div className="rounded-md border border-border bg-card px-4 py-3">
          <div className="text-xs text-muted-foreground">
            {t("provider_dashboard.invoices_kpi_service", "Service Invoices")}
          </div>
          <div className="mt-1 text-2xl font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
            {summary.serviceCount}
          </div>
        </div>
        <div className="rounded-md border border-border bg-card px-4 py-3">
          <div className="text-xs text-muted-foreground">
            {t("provider_dashboard.invoices_kpi_commission", "Commission Invoices")}
          </div>
          <div className="mt-1 text-2xl font-semibold tabular-nums text-foreground">
            {summary.commissionCount}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-2.5">
        <div className="relative w-full sm:flex-1 sm:min-w-[200px] sm:max-w-sm">
          <Search className="h-4 w-4 absolute start-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("provider_dashboard.invoices_search_ph", "Search invoice # or status…")}
            className="ps-9 min-h-[40px] sm:min-h-0"
            data-testid="input-provider-search-invoices"
          />
        </div>
        <Select value={typeFilter} onValueChange={setTypeFilter}>
          <SelectTrigger className="w-full sm:w-[185px] min-h-[40px] sm:min-h-0" data-testid="select-provider-invoice-type">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("split_invoice.filter_all", "All types")}</SelectItem>
            <SelectItem value="service_invoice">{t("split_invoice.type_service", "Service Invoice")}</SelectItem>
            <SelectItem value="commission_invoice">{t("split_invoice.type_commission", "Commission Invoice")}</SelectItem>
          </SelectContent>
        </Select>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-full sm:w-[145px] min-h-[40px] sm:min-h-0" data-testid="select-provider-invoice-status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("admin_extra.invoice.all_statuses", { defaultValue: "All statuses" })}</SelectItem>
            <SelectItem value="paid">{String(t("admin_extra.invoice.status_paid", { defaultValue: "Paid" }))}</SelectItem>
            <SelectItem value="due">{String(t("admin_extra.invoice.status_due", { defaultValue: "Due" }))}</SelectItem>
            <SelectItem value="overdue">{String(t("admin_extra.invoice.status_overdue", { defaultValue: "Overdue" }))}</SelectItem>
            <SelectItem value="refunded">{String(t("admin_extra.invoice.status_refunded", { defaultValue: "Refunded" }))}</SelectItem>
            <SelectItem value="void">{String(t("admin_extra.invoice.status_void", { defaultValue: "Void" }))}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <Card className="border-border shadow-none overflow-hidden">
        <CardContent className="p-0">
          {/* Mobile stacked invoice cards */}
          <div className="md:hidden divide-y divide-border">
            {filtered.length === 0 ? (
              <div className="py-12 px-4 text-center">
                <FileText className="h-8 w-8 mx-auto mb-2.5 text-muted-foreground/60" />
                <p className="text-sm font-medium text-foreground">
                  {t("provider_dashboard.no_invoices_title", "No invoices yet")}
                </p>
                <p className="text-xs text-muted-foreground mt-1">
                  {t(
                    "provider_dashboard.no_invoices_desc",
                    "Service and commission invoices appear automatically after appointments are completed.",
                  )}
                </p>
              </div>
            ) : (
              filtered.map((inv) => {
                const isService = (inv.invoiceType || "service_invoice") === "service_invoice";
                return (
                  <div
                    key={inv.id}
                    className="p-4 space-y-2.5"
                    data-testid={`row-provider-invoice-mobile-${inv.id}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-medium font-mono text-xs tabular-nums text-foreground break-all">
                          {inv.invoiceNumber}
                        </p>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          {typeLabel(inv.invoiceType)} · {directionLabel(inv.invoiceType)}
                        </p>
                      </div>
                      <span
                        className={`inline-flex items-center gap-1.5 text-xs font-medium capitalize shrink-0 ${statusTextClass(inv.status)}`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${statusDotClass(inv.status)}`}
                        />
                        {String(
                          t(`admin_extra.invoice.status_${inv.status}`, {
                            defaultValue: inv.status || "—",
                          }),
                        )}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-sm pt-1">
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {inv.issueDate ? formatDate(inv.issueDate) : "—"}
                      </span>
                      <span className="font-semibold text-foreground tabular-nums">
                        {formatInCurrency(Number(inv.totalAmount || 0), resolveCurrency(inv))}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 pt-1">
                      <Button
                        variant="outline"
                        size="sm"
                        className="flex-1 min-h-[40px]"
                        asChild
                        data-testid={`button-provider-download-invoice-mobile-${inv.id}`}
                      >
                        <a
                          href={`/api/invoices/${inv.id}/download?lang=${encodeURIComponent(lng)}`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          <FileText className="h-3.5 w-3.5 me-1" />
                          {t("admin_extra.invoice.pdf", { defaultValue: "PDF" })}
                        </a>
                      </Button>
                      {isService && inv.appointmentId && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="flex-1 min-h-[40px]"
                          asChild
                          data-testid={`button-provider-download-receipt-mobile-${inv.id}`}
                        >
                          <a
                            href={`/api/invoices/by-appointment/${inv.appointmentId}/download?type=payment_receipt&lang=${encodeURIComponent(lng)}`}
                            target="_blank"
                            rel="noreferrer"
                          >
                            <Receipt className="h-3.5 w-3.5 me-1" />
                            {t("split_invoice.payment_receipt", "Receipt")}
                          </a>
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-sm min-w-[720px]">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
                  <th className="h-10 px-4 text-start font-medium">
                    {t("admin_dashboard.invoice_number", "Invoice #")}
                  </th>
                  <th className="h-10 px-4 text-start font-medium">
                    {t("split_invoice.col_type", "Type")}
                  </th>
                  <th className="h-10 px-4 text-start font-medium">
                    {t("provider_dashboard.col_parties", "Parties")}
                  </th>
                  <th className="h-10 px-4 text-start font-medium">
                    {t("admin_dashboard.date", "Date")}
                  </th>
                  <th className="h-10 px-4 text-end font-medium">
                    {t("admin_dashboard.amount", "Amount")}
                  </th>
                  <th className="h-10 px-4 text-start font-medium">
                    {t("admin_dashboard.status", "Status")}
                  </th>
                  <th className="h-10 px-4 text-end font-medium">
                    {t("admin_dashboard.actions", "Actions")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-14 text-center">
                      <FileText className="h-8 w-8 mx-auto mb-2.5 text-muted-foreground/60" />
                      <p className="text-sm font-medium text-foreground">
                        {t("provider_dashboard.no_invoices_title", "No invoices yet")}
                      </p>
                      <p className="text-xs text-muted-foreground mt-1">
                        {t(
                          "provider_dashboard.no_invoices_desc",
                          "Service and commission invoices appear automatically after appointments are completed.",
                        )}
                      </p>
                    </td>
                  </tr>
                ) : (
                  filtered.map((inv) => {
                    const isService = (inv.invoiceType || "service_invoice") === "service_invoice";
                    return (
                      <tr
                        key={inv.id}
                        className="hover:bg-muted/20 transition-colors"
                        data-testid={`row-provider-invoice-${inv.id}`}
                      >
                        <td className="px-4 py-3 font-medium font-mono text-xs tabular-nums text-foreground">
                          {inv.invoiceNumber}
                        </td>
                        <td className="px-4 py-3 text-xs text-muted-foreground whitespace-nowrap">
                          {typeLabel(inv.invoiceType)}
                        </td>
                        <td className="px-4 py-3 text-xs text-muted-foreground whitespace-nowrap">
                          {directionLabel(inv.invoiceType)}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap text-muted-foreground tabular-nums">
                          {inv.issueDate ? formatDate(inv.issueDate) : "—"}
                        </td>
                        <td className="px-4 py-3 text-end whitespace-nowrap font-medium text-foreground tabular-nums">
                          {formatInCurrency(Number(inv.totalAmount || 0), resolveCurrency(inv))}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1.5 text-xs font-medium capitalize ${statusTextClass(inv.status)}`}
                          >
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${statusDotClass(inv.status)}`}
                            />
                            {String(
                              t(`admin_extra.invoice.status_${inv.status}`, {
                                defaultValue: inv.status || "—",
                              }),
                            )}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-end whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <Button
                              variant="outline"
                              size="sm"
                              asChild
                              data-testid={`button-provider-download-invoice-${inv.id}`}
                            >
                              <a
                                href={`/api/invoices/${inv.id}/download?lang=${encodeURIComponent(lng)}`}
                                target="_blank"
                                rel="noreferrer"
                              >
                                <FileText className="h-3.5 w-3.5 me-1" />
                                {t("admin_extra.invoice.pdf", { defaultValue: "PDF" })}
                              </a>
                            </Button>
                            {isService && inv.appointmentId && (
                              <Button
                                variant="ghost"
                                size="sm"
                                asChild
                                data-testid={`button-provider-download-receipt-${inv.id}`}
                              >
                                <a
                                  href={`/api/invoices/by-appointment/${inv.appointmentId}/download?type=payment_receipt&lang=${encodeURIComponent(lng)}`}
                                  target="_blank"
                                  rel="noreferrer"
                                >
                                  <Receipt className="h-3.5 w-3.5 me-1" />
                                  {t("split_invoice.payment_receipt", "Receipt")}
                                </a>
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
