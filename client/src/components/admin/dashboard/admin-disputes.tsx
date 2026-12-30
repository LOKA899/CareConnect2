import { useState, useMemo } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Link } from "wouter";
import {
  Scale,
  RefreshCw,
  Search,
  CheckCircle2,
  Clock,
  AlertCircle,
  XCircle,
  ExternalLink,
  DollarSign,
  ShieldAlert,
  ArrowUpDown,
  Filter,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { formatDateTime } from "@/lib/datetime";
import { useTranslation } from "react-i18next";
import {
  useAdminCurrency,
  resolveBookingCurrency,
  formatNativeWithUsd,
} from "@/lib/currency";

export interface DisputeRow {
  id: string;
  appointment_id: string;
  patient_id: string;
  provider_id: string;
  reason: string;
  description: string | null;
  status: "open" | "under_review" | "resolved" | "closed";
  resolution: string | null;
  refund_issued: boolean;
  refund_amount: string | number | null;
  refund_destination: string | null;
  country_code: string;
  created_at: string;
  resolved_at: string | null;
  appointment_number: string | null;
  total_amount: string | number | null;
  booking_currency?: string | null;
  display_currency?: string | null;
  final_total_usd?: string | number | null;
  exchange_rate_used?: string | number | null;
  appointment_country_code?: string | null;
  paid_amount_usd?: string | number | null;
  payment_refunded_amount?: string | number | null;
  appointment_status: string | null;
  appointment_date: string | null;
  service_name: string | null;
  patient_first_name: string | null;
  patient_last_name: string | null;
  patient_email: string | null;
  provider_first_name: string | null;
  provider_last_name: string | null;
  clinic_name: string | null;
  resolved_by_first_name: string | null;
  resolved_by_last_name: string | null;
}

function getReasonBadge(reason: string, t: any) {
  switch (reason) {
    case "no_show":
      return <Badge variant="outline" className="border-red-300 bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300">{t("patient_sweep.appointment_no_show", "No-show")}</Badge>;
    case "wrong_service":
      return <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300">{t("patient_sweep.appointment_wrong_service", "Wrong service")}</Badge>;
    case "refund_requested":
      return <Badge variant="outline" className="border-purple-300 bg-purple-50 text-purple-700 dark:bg-purple-950/40 dark:text-purple-300">{t("patient_sweep.appointment_refund_requested", "Refund requested")}</Badge>;
    case "technical_issue":
      return <Badge variant="outline" className="border-blue-300 bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300">{t("patient_sweep.appointment_technical_issue", "Technical issue")}</Badge>;
    default:
      return <Badge variant="outline" className="border-slate-300 bg-slate-50 text-slate-700 dark:bg-slate-900/40 dark:text-slate-300">{reason || t("patient_sweep.appointment_other", "Other")}</Badge>;
  }
}

function getStatusBadge(status: DisputeRow["status"], t: any) {
  switch (status) {
    case "open":
      return (
        <Badge variant="outline" className="border-amber-400 bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300 flex items-center gap-1 font-medium">
          <Clock className="h-3 w-3" />
          {t("admin.dispute_status_open", "Open")}
        </Badge>
      );
    case "under_review":
      return (
        <Badge variant="outline" className="border-blue-400 bg-blue-50 text-blue-800 dark:bg-blue-950/50 dark:text-blue-300 flex items-center gap-1 font-medium">
          <AlertCircle className="h-3 w-3" />
          {t("admin.dispute_status_under_review", "Under Review")}
        </Badge>
      );
    case "resolved":
      return (
        <Badge variant="outline" className="border-emerald-400 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300 flex items-center gap-1 font-medium">
          <CheckCircle2 className="h-3 w-3" />
          {t("admin.dispute_status_resolved", "Resolved")}
        </Badge>
      );
    case "closed":
      return (
        <Badge variant="outline" className="border-slate-300 bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 flex items-center gap-1 font-medium">
          <XCircle className="h-3 w-3" />
          {t("admin.dispute_status_closed", "Closed")}
        </Badge>
      );
    default:
      return <Badge variant="outline">{status}</Badge>;
  }
}

export function AdminDisputesPanel() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { format: fmtUsd } = useAdminCurrency();

  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedDispute, setSelectedDispute] = useState<DisputeRow | null>(null);

  // Resolution form state
  const [resolveStatus, setResolveStatus] = useState<"under_review" | "resolved" | "closed">("resolved");
  const [resolutionText, setResolutionText] = useState("");
  const [issueRefund, setIssueRefund] = useState(false);
  const [refundAmount, setRefundAmount] = useState<string>("");

  const {
    data: disputes = [],
    isLoading,
    isRefetching,
    refetch,
  } = useQuery<DisputeRow[]>({
    queryKey: ["/api/admin/disputes"],
    queryFn: () => apiRequest("GET", "/api/admin/disputes").then((r) => r.json()),
    refetchInterval: 60_000,
  });

  // Calculate KPIs
  const kpis = useMemo(() => {
    const total = disputes.length;
    const openCount = disputes.filter((d) => d.status === "open").length;
    const underReviewCount = disputes.filter((d) => d.status === "under_review").length;
    const resolvedCount = disputes.filter((d) => d.status === "resolved").length;
    const totalRefunds = disputes.reduce((acc, d) => acc + (Number(d.refund_amount) || 0), 0);
    return { total, openCount, underReviewCount, resolvedCount, totalRefunds };
  }, [disputes]);

  // Filtered disputes
  const filteredDisputes = useMemo(() => {
    return disputes.filter((d) => {
      if (statusFilter !== "all" && d.status !== statusFilter) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const apptNum = (d.appointment_number || "").toLowerCase();
        const pName = `${d.patient_first_name || ""} ${d.patient_last_name || ""}`.toLowerCase();
        const pEmail = (d.patient_email || "").toLowerCase();
        const provName = `${d.provider_first_name || ""} ${d.provider_last_name || ""}`.toLowerCase();
        const clinic = (d.clinic_name || "").toLowerCase();
        const reason = (d.reason || "").toLowerCase();
        const desc = (d.description || "").toLowerCase();
        return (
          apptNum.includes(q) ||
          pName.includes(q) ||
          pEmail.includes(q) ||
          provName.includes(q) ||
          clinic.includes(q) ||
          reason.includes(q) ||
          desc.includes(q)
        );
      }
      return true;
    });
  }, [disputes, statusFilter, searchQuery]);

  // Open resolution dialog
  const handleOpenResolve = (dispute: DisputeRow) => {
    setSelectedDispute(dispute);
    setResolveStatus(dispute.status === "open" ? "under_review" : dispute.status === "under_review" ? "resolved" : dispute.status);
    setResolutionText(dispute.resolution || "");
    setIssueRefund(dispute.refund_issued || false);
    const maxUsd =
      dispute.paid_amount_usd != null
        ? Math.max(0, Number(dispute.paid_amount_usd) - Number(dispute.payment_refunded_amount || 0))
        : dispute.final_total_usd != null
        ? Number(dispute.final_total_usd)
        : resolveBookingCurrency(dispute) === "USD" && dispute.total_amount != null
        ? Number(dispute.total_amount)
        : null;
    setRefundAmount(
      dispute.refund_amount != null
        ? String(dispute.refund_amount)
        : maxUsd != null
        ? String(Number(maxUsd.toFixed(2)))
        : ""
    );
  };

  const resolveMut = useMutation({
    mutationFn: async (payload: {
      id: string;
      status: "under_review" | "resolved" | "closed";
      resolution?: string;
      refundIssued?: boolean;
      refundAmount?: number;
    }) => {
      const res = await apiRequest("PATCH", `/api/admin/disputes/${payload.id}`, {
        status: payload.status,
        resolution: payload.resolution,
        refundIssued: payload.refundIssued,
        refundAmount: payload.refundAmount,
      });
      return res.json();
    },
    onSuccess: (_, vars) => {
      toast({
        title: t("admin.dispute_updated_success", "Dispute updated successfully"),
        description: t("admin.dispute_status_changed_to", {
          status: vars.status,
          defaultValue: `Dispute marked as ${vars.status}.`,
        }),
      });
      setSelectedDispute(null);
      queryClient.invalidateQueries({ queryKey: ["/api/admin/disputes"] });
      if (selectedDispute) {
        queryClient.invalidateQueries({
          queryKey: ["/api/disputes/appointment", selectedDispute.appointment_id],
        });
      }
    },
    onError: (err: any) => {
      toast({
        title: t("admin.dispute_update_failed", "Failed to update dispute"),
        description: err?.message || t("common.try_again", "Please try again."),
        variant: "destructive",
      });
    },
  });

  const handleSubmitResolution = () => {
    if (!selectedDispute) return;
    const amt = issueRefund && refundAmount ? parseFloat(refundAmount) : 0;
    resolveMut.mutate({
      id: selectedDispute.id,
      status: resolveStatus,
      resolution: resolutionText.trim() || undefined,
      refundIssued: issueRefund,
      refundAmount: issueRefund ? amt : undefined,
    });
  };

  return (
    <div className="space-y-6" data-testid="panel-admin-disputes">
      {/* ── Header ── */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold tracking-tight flex items-center gap-2">
            <Scale className="h-6 w-6 text-primary" />
            {t("admin.disputes_title", "Dispute Resolution Center")}
          </h2>
          <p className="text-sm text-muted-foreground mt-1">
            {t(
              "admin.disputes_subtitle",
              "Review, investigate, and resolve patient disputes for bookings, services, and refund requests."
            )}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Button
            variant="outline"
            size="sm"
            onClick={() => refetch()}
            disabled={isLoading || isRefetching}
            className="gap-1.5"
            data-testid="button-refresh-disputes"
          >
            <RefreshCw className={`h-4 w-4 ${isRefetching ? "animate-spin" : ""}`} />
            {t("admin.refresh", "Refresh")}
          </Button>
        </div>
      </div>

      {/* ── KPI Summary Cards ── */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3 sm:gap-4">
        <Card className="p-4" data-testid="kpi-total-disputes">
          <div className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
            {t("admin.total_disputes", "Total Disputes")}
          </div>
          <div className="text-2xl font-bold mt-1">{kpis.total}</div>
        </Card>

        <Card
          className="p-4 border-amber-300/80 bg-amber-50/30 dark:bg-amber-950/10"
          data-testid="kpi-open-disputes"
        >
          <div className="text-xs font-medium text-amber-700 dark:text-amber-400 uppercase tracking-wide flex items-center gap-1">
            <Clock className="h-3.5 w-3.5" />
            {t("admin.open_disputes", "Open / Pending")}
          </div>
          <div className="text-2xl font-bold text-amber-900 dark:text-amber-300 mt-1">
            {kpis.openCount}
          </div>
        </Card>

        <Card
          className="p-4 border-blue-300/80 bg-blue-50/30 dark:bg-blue-950/10"
          data-testid="kpi-under-review-disputes"
        >
          <div className="text-xs font-medium text-blue-700 dark:text-blue-400 uppercase tracking-wide flex items-center gap-1">
            <AlertCircle className="h-3.5 w-3.5" />
            {t("admin.under_review_disputes", "Under Review")}
          </div>
          <div className="text-2xl font-bold text-blue-900 dark:text-blue-300 mt-1">
            {kpis.underReviewCount}
          </div>
        </Card>

        <Card
          className="p-4 border-emerald-300/80 bg-emerald-50/30 dark:bg-emerald-950/10"
          data-testid="kpi-resolved-disputes"
        >
          <div className="text-xs font-medium text-emerald-700 dark:text-emerald-400 uppercase tracking-wide flex items-center gap-1">
            <CheckCircle2 className="h-3.5 w-3.5" />
            {t("admin.resolved_disputes", "Resolved")}
          </div>
          <div className="text-2xl font-bold text-emerald-900 dark:text-emerald-300 mt-1">
            {kpis.resolvedCount}
          </div>
        </Card>

        <Card
          className="p-4 col-span-2 md:col-span-1 border-purple-300/80 bg-purple-50/30 dark:bg-purple-950/10"
          data-testid="kpi-refunds-issued"
        >
          <div className="text-xs font-medium text-purple-700 dark:text-purple-400 uppercase tracking-wide flex items-center gap-1">
            <DollarSign className="h-3.5 w-3.5" />
            {t("admin.refunds_issued", "Total Refunded")}
          </div>
          <div className="text-2xl font-bold text-purple-900 dark:text-purple-300 mt-1">
            {fmtUsd(kpis.totalRefunds)}
          </div>
          <div className="text-[11px] text-muted-foreground mt-0.5">USD</div>
        </Card>
      </div>

      {/* ── Search & Filters ── */}
      <Card>
        <CardContent className="p-4">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder={t(
                  "admin.search_disputes_ph",
                  "Search by appointment #, member, provider, or reason..."
                )}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-9"
                data-testid="input-search-disputes"
              />
            </div>

            <div className="flex items-center gap-2">
              <Filter className="h-4 w-4 text-muted-foreground" />
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="w-[170px]" data-testid="select-status-filter">
                  <SelectValue placeholder={t("admin.filter_by_status", "Filter status")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t("admin.all_statuses", "All Statuses")}</SelectItem>
                  <SelectItem value="open">{t("admin.dispute_status_open", "Open / Pending")}</SelectItem>
                  <SelectItem value="under_review">{t("admin.dispute_status_under_review", "Under Review")}</SelectItem>
                  <SelectItem value="resolved">{t("admin.dispute_status_resolved", "Resolved")}</SelectItem>
                  <SelectItem value="closed">{t("admin.dispute_status_closed", "Closed")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* ── Disputes Table ── */}
      <Card data-testid="card-disputes-table">
        <CardContent className="p-0">
          {isLoading ? (
            <div className="p-12 text-center text-muted-foreground">
              <RefreshCw className="h-6 w-6 animate-spin mx-auto mb-2 text-primary" />
              <p>{t("admin.loading_disputes", "Loading disputes...")}</p>
            </div>
          ) : filteredDisputes.length === 0 ? (
            <div className="p-12 text-center text-muted-foreground">
              <ShieldAlert className="h-10 w-10 mx-auto mb-3 opacity-30" />
              <p className="font-medium text-foreground">
                {statusFilter === "all" && !searchQuery
                  ? t("admin.no_disputes_yet", "No disputes filed yet")
                  : t("admin.no_disputes_matching", "No disputes match your filters")}
              </p>
              <p className="text-xs text-muted-foreground mt-1">
                {t(
                  "admin.no_disputes_desc",
                  "When members encounter issues with their completed bookings, filed disputes will appear here."
                )}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[120px]">{t("admin.appointment", "Appointment")}</TableHead>
                    <TableHead>{t("admin.member", "Member")}</TableHead>
                    <TableHead>{t("admin.provider", "Provider")}</TableHead>
                    <TableHead>{t("admin.reason", "Reason & Details")}</TableHead>
                    <TableHead>{t("admin.status", "Status")}</TableHead>
                    <TableHead>{t("admin.refund", "Refund")}</TableHead>
                    <TableHead>{t("admin.filed_date", "Filed")}</TableHead>
                    <TableHead className="text-right">{t("admin.actions", "Actions")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredDisputes.map((dispute) => {
                    const patientName = [dispute.patient_first_name, dispute.patient_last_name]
                      .filter(Boolean)
                      .join(" ") || "Member";
                    const providerName = [dispute.provider_first_name, dispute.provider_last_name]
                      .filter(Boolean)
                      .join(" ") || dispute.clinic_name || "Provider";

                    return (
                      <TableRow key={dispute.id} data-testid={`dispute-row-${dispute.id}`}>
                        <TableCell className="font-mono text-xs">
                          <Link
                            href={`/appointments/${dispute.appointment_id}`}
                            className="text-primary hover:underline font-semibold flex items-center gap-1"
                            data-testid={`link-appointment-${dispute.id}`}
                          >
                            #{dispute.appointment_number || dispute.appointment_id.slice(0, 8)}
                            <ExternalLink className="h-3 w-3 inline" />
                          </Link>
                          {dispute.service_name && (
                            <div className="text-[11px] text-muted-foreground truncate max-w-[140px]">
                              {dispute.service_name}
                            </div>
                          )}
                        </TableCell>

                        <TableCell>
                          <div className="text-sm font-medium">{patientName}</div>
                          {dispute.patient_email && (
                            <div className="text-xs text-muted-foreground truncate max-w-[150px]">
                              {dispute.patient_email}
                            </div>
                          )}
                        </TableCell>

                        <TableCell>
                          <div className="text-sm font-medium">{providerName}</div>
                          {dispute.clinic_name && dispute.clinic_name !== providerName && (
                            <div className="text-xs text-muted-foreground truncate max-w-[140px]">
                              {dispute.clinic_name}
                            </div>
                          )}
                        </TableCell>

                        <TableCell className="max-w-xs">
                          <div className="mb-1">{getReasonBadge(dispute.reason, t)}</div>
                          {dispute.description && (
                            <p className="text-xs text-muted-foreground line-clamp-2 italic">
                              "{dispute.description}"
                            </p>
                          )}
                        </TableCell>

                        <TableCell>{getStatusBadge(dispute.status, t)}</TableCell>

                        <TableCell>
                          {dispute.refund_issued || Number(dispute.refund_amount) > 0 ? (
                            <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                              {fmtUsd(Number(dispute.refund_amount || 0))} USD
                            </span>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </TableCell>

                        <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                          {formatDateTime(dispute.created_at)}
                        </TableCell>

                        <TableCell className="text-right">
                          <Button
                            size="sm"
                            variant={["open", "under_review"].includes(dispute.status) ? "default" : "outline"}
                            onClick={() => handleOpenResolve(dispute)}
                            className="gap-1 text-xs"
                            data-testid={`button-resolve-dispute-${dispute.id}`}
                          >
                            <Scale className="h-3.5 w-3.5" />
                            {["open", "under_review"].includes(dispute.status)
                              ? t("admin.investigate_resolve", "Review & Resolve")
                              : t("admin.view_edit", "View & Edit")}
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── Dispute Resolution Dialog ── */}
      <Dialog open={!!selectedDispute} onOpenChange={(open) => !open && setSelectedDispute(null)}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Scale className="h-5 w-5 text-primary" />
              {t("admin.review_dispute_title", "Review & Resolve Dispute")}
            </DialogTitle>
            <DialogDescription>
              {t(
                "admin.review_dispute_desc",
                "Update investigation status, document findings, and optionally issue a member refund."
              )}
            </DialogDescription>
          </DialogHeader>

          {selectedDispute && (
            <div className="space-y-4 py-2">
              {/* Summary Dossier */}
              <div className="bg-muted/40 rounded-lg p-3.5 space-y-2 border text-xs">
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <span className="text-muted-foreground font-medium">{t("admin.appointment", "Appointment")}: </span>
                    <Link
                      href={`/appointments/${selectedDispute.appointment_id}`}
                      className="font-semibold text-primary hover:underline inline-flex items-center gap-1"
                    >
                      #{selectedDispute.appointment_number || selectedDispute.appointment_id.slice(0, 8)}
                      <ExternalLink className="h-3 w-3" />
                    </Link>
                  </div>
                  <div>
                    <span className="text-muted-foreground font-medium">{t("admin.booking_total", "Booking Total")}: </span>
                    {(() => {
                      const cur = resolveBookingCurrency(selectedDispute);
                      const dual = formatNativeWithUsd(
                        selectedDispute.total_amount ?? 0,
                        cur,
                        selectedDispute.final_total_usd,
                        selectedDispute.exchange_rate_used,
                      );
                      return (
                        <span className="font-semibold">
                          {dual.primary}
                          {dual.usd && (
                            <span className="text-muted-foreground font-normal ms-1">
                              (≈ {dual.usd} USD{dual.rateLabel ? ` ${dual.rateLabel}` : ""})
                            </span>
                          )}
                        </span>
                      );
                    })()}
                  </div>
                  <div>
                    <span className="text-muted-foreground font-medium">{t("admin.member", "Member")}: </span>
                    <span className="font-semibold">
                      {[selectedDispute.patient_first_name, selectedDispute.patient_last_name].filter(Boolean).join(" ") || "Member"}
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground font-medium">{t("admin.provider", "Provider")}: </span>
                    <span className="font-semibold">
                      {[selectedDispute.provider_first_name, selectedDispute.provider_last_name].filter(Boolean).join(" ") || selectedDispute.clinic_name || "Provider"}
                    </span>
                  </div>
                </div>

                <div className="pt-2 border-t border-border/60">
                  <div className="font-medium text-muted-foreground mb-1">
                    {t("admin.member_claim", "Member Statement & Claim")}:
                  </div>
                  <div className="mb-1">{getReasonBadge(selectedDispute.reason, t)}</div>
                  {selectedDispute.description ? (
                    <div className="bg-background/80 p-2.5 rounded border italic text-foreground">
                      "{selectedDispute.description}"
                    </div>
                  ) : (
                    <p className="text-muted-foreground italic">
                      {t("admin.no_additional_details", "No additional details provided.")}
                    </p>
                  )}
                </div>
              </div>

              {/* Status Selector */}
              <div className="space-y-2">
                <Label>{t("admin.dispute_status", "Investigation Status")}</Label>
                <Select
                  value={resolveStatus}
                  onValueChange={(val: any) => setResolveStatus(val)}
                >
                  <SelectTrigger data-testid="select-resolve-status">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="under_review">
                      {t("admin.dispute_status_under_review", "Under Review (investigating)")}
                    </SelectItem>
                    <SelectItem value="resolved">
                      {t("admin.dispute_status_resolved", "Resolved (claim settled)")}
                    </SelectItem>
                    <SelectItem value="closed">
                      {t("admin.dispute_status_closed", "Closed (dismissed / finalized)")}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* Resolution Notes */}
              <div className="space-y-2">
                <Label>{t("admin.resolution_notes", "Resolution Notes / Findings")}</Label>
                <Textarea
                  placeholder={t(
                    "admin.resolution_notes_ph",
                    "Document outcome, provider contact, and steps taken..."
                  )}
                  value={resolutionText}
                  onChange={(e) => setResolutionText(e.target.value)}
                  className="min-h-[90px]"
                  data-testid="textarea-resolution-notes"
                />
              </div>

              {/* Refund Section */}
              <div className="rounded-lg border p-3.5 space-y-3 bg-muted/20">
                <div className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <Label className="text-sm font-semibold flex items-center gap-1.5">
                      <DollarSign className="h-4 w-4 text-emerald-600" />
                      {t("admin.issue_dispute_refund", "Issue Refund to Member")}
                    </Label>
                    <p className="text-xs text-muted-foreground">
                      {t(
                        "admin.refund_explanation",
                        "Processes a direct refund back to the member's original payment method or wallet."
                      )}
                    </p>
                  </div>
                  <Switch
                    checked={issueRefund}
                    onCheckedChange={setIssueRefund}
                    data-testid="switch-issue-refund"
                  />
                </div>

                {issueRefund && (() => {
                  const cur = resolveBookingCurrency(selectedDispute);
                  const dual = formatNativeWithUsd(
                    selectedDispute.total_amount ?? 0,
                    cur,
                    selectedDispute.final_total_usd,
                    selectedDispute.exchange_rate_used,
                  );
                  const maxRefundUsd =
                    selectedDispute.paid_amount_usd != null
                      ? Math.max(0, Number(selectedDispute.paid_amount_usd) - Number(selectedDispute.payment_refunded_amount || 0))
                      : selectedDispute.final_total_usd != null
                      ? Number(selectedDispute.final_total_usd)
                      : cur === "USD"
                      ? Number(selectedDispute.total_amount || 0)
                      : undefined;
                  return (
                    <div className="pt-2 border-t space-y-2">
                      <Label htmlFor="refund-amount">
                        {t("admin.refund_amount_usd", "Refund Amount (USD)")}
                      </Label>
                      <div className="relative">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground text-sm">
                          $
                        </span>
                        <Input
                          id="refund-amount"
                          type="number"
                          step="0.01"
                          min="0"
                          max={maxRefundUsd != null ? Number(maxRefundUsd.toFixed(2)) : undefined}
                          placeholder="0.00"
                          value={refundAmount}
                          onChange={(e) => setRefundAmount(e.target.value)}
                          className="pl-7"
                          data-testid="input-refund-amount"
                        />
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        {maxRefundUsd != null
                          ? `${t("admin.max_refundable_label", "Max refundable")}: ${fmtUsd(maxRefundUsd)} USD · ${t("admin.booking_total", "Booking Total")}: ${dual.primary}`
                          : `${t("admin.booking_total", "Booking Total")}: ${dual.primary}${dual.usd ? ` (≈ ${dual.usd} USD)` : ""}`}
                      </p>
                    </div>
                  );
                })()}
              </div>
            </div>
          )}

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setSelectedDispute(null)}
              disabled={resolveMut.isPending}
            >
              {t("common.cancel", "Cancel")}
            </Button>
            <Button
              onClick={handleSubmitResolution}
              disabled={resolveMut.isPending}
              data-testid="button-save-resolution"
            >
              {resolveMut.isPending ? (
                <>
                  <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                  {t("admin.saving", "Saving...")}
                </>
              ) : (
                t("admin.save_resolution", "Save Resolution")
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
export default AdminDisputesPanel;
