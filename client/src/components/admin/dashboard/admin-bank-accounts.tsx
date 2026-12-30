import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { formatDateTime } from "@/lib/datetime";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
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
import {
  Building2,
  CheckCircle2,
  XCircle,
  Clock,
  Lock,
  Search,
  Copy,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";

interface AdminBankAccount {
  id: string;
  provider_id: string;
  provider_name: string;
  clinic_name: string | null;
  provider_email: string | null;
  provider_status: string | null;
  country_code: string;
  bank_name: string;
  account_holder: string;
  payment_rail: string;
  payout_currency?: string | null;
  routing_number: string | null;
  iban_number: string | null;
  swift_code: string | null;
  account_number: string;
  status: "pending" | "active" | "inactive" | "rejected";
  is_verified: boolean;
  submitted_at: string | null;
  reviewed_at: string | null;
  reviewed_by_name: string | null;
  review_note: string | null;
}

interface AdminBankAccountsResponse {
  accounts: AdminBankAccount[];
  counts: {
    all: number;
    pending: number;
    active: number;
    inactive: number;
    rejected: number;
  };
}

type StatusFilter = "all" | "pending" | "active" | "inactive" | "rejected";

function statusBadge(status: string, isVerified: boolean) {
  switch (status) {
    case "pending":
      return (
        <Badge className="bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800">
          <Clock className="h-3 w-3 mr-1" /> Pending Approval
        </Badge>
      );
    case "active":
      return (
        <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800">
          <ShieldCheck className="h-3 w-3 mr-1" /> Active{isVerified ? " · Verified" : ""}
        </Badge>
      );
    case "inactive":
      return (
        <Badge className="bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-900 dark:text-slate-300 dark:border-slate-700">
          <Lock className="h-3 w-3 mr-1" /> Inactive
        </Badge>
      );
    case "rejected":
      return (
        <Badge className="bg-red-100 text-red-800 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-800">
          <XCircle className="h-3 w-3 mr-1" /> Rejected
        </Badge>
      );
    default:
      return <Badge variant="outline">{status}</Badge>;
  }
}

export function AdminBankAccountsPanel() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [search, setSearch] = useState("");
  const [actionDialog, setActionDialog] = useState<{
    type: "approve" | "reject" | "deactivate" | "activate";
    account: AdminBankAccount;
  } | null>(null);
  const [note, setNote] = useState("");

  const { data, isLoading, refetch, isFetching } = useQuery<AdminBankAccountsResponse>({
    queryKey: ["/api/admin/provider-bank-accounts", statusFilter, search.trim()],
    queryFn: async () => {
      const qs = new URLSearchParams();
      if (statusFilter !== "all") qs.set("status", statusFilter);
      if (search.trim()) qs.set("search", search.trim());
      const res = await fetch(`/api/admin/provider-bank-accounts?${qs.toString()}`, {
        credentials: "include",
      });
      if (!res.ok) throw new Error(await res.text().catch(() => "Failed to load bank accounts"));
      return res.json();
    },
  });

  const actionMutation = useMutation({
    mutationFn: async ({
      type,
      id,
      noteText,
    }: {
      type: "approve" | "reject" | "deactivate" | "activate";
      id: string;
      noteText: string;
    }) => {
      if (type === "approve") {
        const res = await apiRequest("POST", `/api/admin/provider-bank-accounts/${id}/approve`, {
          note: noteText || undefined,
        });
        return res.json();
      }
      if (type === "reject") {
        const res = await apiRequest("POST", `/api/admin/provider-bank-accounts/${id}/reject`, {
          reason: noteText || undefined,
        });
        return res.json();
      }
      const res = await apiRequest("POST", `/api/admin/provider-bank-accounts/${id}/status`, {
        status: type === "activate" ? "active" : "inactive",
        note: noteText || undefined,
      });
      return res.json();
    },
    onSuccess: (_, vars) => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/provider-bank-accounts"] });
      setActionDialog(null);
      setNote("");
      const titles = {
        approve: t("admin.bank_approved", "Bank account verified & activated"),
        reject: t("admin.bank_rejected", "Bank account request rejected"),
        deactivate: t("admin.bank_deactivated", "Bank account marked inactive"),
        activate: t("admin.bank_activated", "Bank account marked active"),
      };
      toast({ title: titles[vars.type] });
    },
    onError: (e: any) => {
      toast({
        title: t("common.error", "Action failed"),
        description: e?.message || "Please try again.",
        variant: "destructive",
      });
    },
  });

  function copyValue(label: string, val: string | null) {
    if (!val) return;
    navigator.clipboard?.writeText(val).then(
      () => toast({ title: `${label} copied` }),
      () => {},
    );
  }

  const accounts = data?.accounts ?? [];
  const counts = data?.counts ?? { all: 0, pending: 0, active: 0, inactive: 0, rejected: 0 };

  return (
    <div className="space-y-4">
      {/* Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {(
          [
            { key: "all", label: "Total", count: counts.all, color: "text-foreground" },
            { key: "pending", label: "Pending Approval", count: counts.pending, color: "text-amber-600" },
            { key: "active", label: "Active", count: counts.active, color: "text-emerald-600" },
            { key: "inactive", label: "Inactive", count: counts.inactive, color: "text-slate-600" },
            { key: "rejected", label: "Rejected", count: counts.rejected, color: "text-red-600" },
          ] as const
        ).map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => setStatusFilter(item.key)}
            className={`text-left rounded-lg border p-3 transition-colors ${
              statusFilter === item.key ? "border-primary bg-primary/5" : "bg-card hover:bg-accent/40"
            }`}
            data-testid={`stat-bank-${item.key}`}
          >
            <p className="text-xs text-muted-foreground">{item.label}</p>
            <p className={`text-2xl font-bold mt-1 ${item.color}`}>{item.count}</p>
          </button>
        ))}
      </div>

      <Card>
        <CardHeader>
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Building2 className="h-5 w-5 text-primary" />
                {t("admin.provider_bank_accounts", "Provider Bank Accounts")}
              </CardTitle>
              <CardDescription>
                {t(
                  "admin.provider_bank_accounts_desc",
                  "Review, verify, approve, or deactivate provider settlement bank accounts. Providers cannot change bank details or withdraw without an active admin-verified account.",
                )}
              </CardDescription>
            </div>
            <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
              <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${isFetching ? "animate-spin" : ""}`} />
              {t("common.refresh", "Refresh")}
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-2">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="h-4 w-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t("admin.search_bank_accounts", "Search provider, bank, holder, IBAN, account #…")}
                className="pl-8 h-9"
                data-testid="input-search-bank-accounts"
              />
            </div>
            <div className="flex gap-1.5 flex-wrap">
              {(["all", "pending", "active", "inactive", "rejected"] as const).map((s) => (
                <Button
                  key={s}
                  size="sm"
                  variant={statusFilter === s ? "default" : "outline"}
                  onClick={() => setStatusFilter(s)}
                  className="capitalize text-xs h-8 px-2.5"
                  data-testid={`filter-bank-${s}`}
                >
                  {s}
                </Button>
              ))}
            </div>
          </div>
        </CardHeader>

        <CardContent>
          {isLoading ? (
            <div className="space-y-3">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="h-24 rounded-lg bg-muted animate-pulse" />
              ))}
            </div>
          ) : accounts.length === 0 ? (
            <div className="text-center py-12 text-muted-foreground">
              <Building2 className="h-10 w-10 mx-auto mb-3 opacity-25" />
              <p className="text-sm">{t("admin.no_bank_accounts", "No provider bank accounts match your filter.")}</p>
            </div>
          ) : (
            <div className="space-y-3">
              {accounts.map((acc) => (
                <div
                  key={acc.id}
                  className="rounded-lg border p-4 bg-card space-y-3"
                  data-testid={`card-bank-account-${acc.id}`}
                >
                  <div className="flex items-start justify-between gap-3 flex-wrap">
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-sm">{acc.provider_name}</span>
                        {acc.country_code && (
                          <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                            {acc.country_code}
                          </Badge>
                        )}
                        {acc.payout_currency && (
                          <Badge variant="secondary" className="text-[10px] px-1.5 py-0 font-mono">
                            {acc.payout_currency}
                          </Badge>
                        )}
                        {statusBadge(acc.status, acc.is_verified)}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {acc.provider_email || "—"}
                        {acc.clinic_name && acc.clinic_name !== acc.provider_name ? ` · ${acc.clinic_name}` : ""}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      {acc.status === "pending" && (
                        <>
                          <Button
                            size="sm"
                            className="bg-emerald-600 hover:bg-emerald-700 text-white h-8"
                            onClick={() => {
                              setNote("");
                              setActionDialog({ type: "approve", account: acc });
                            }}
                            data-testid={`btn-approve-bank-${acc.id}`}
                          >
                            <CheckCircle2 className="h-3.5 w-3.5 mr-1.5" />
                            Approve & Activate
                          </Button>
                          <Button
                            size="sm"
                            variant="destructive"
                            className="h-8"
                            onClick={() => {
                              setNote("");
                              setActionDialog({ type: "reject", account: acc });
                            }}
                            data-testid={`btn-reject-bank-${acc.id}`}
                          >
                            <XCircle className="h-3.5 w-3.5 mr-1.5" />
                            Reject
                          </Button>
                        </>
                      )}
                      {acc.status === "active" && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 text-amber-700 border-amber-300 hover:bg-amber-50"
                          onClick={() => {
                            setNote("");
                            setActionDialog({ type: "deactivate", account: acc });
                          }}
                          data-testid={`btn-deactivate-bank-${acc.id}`}
                        >
                          <Lock className="h-3.5 w-3.5 mr-1.5" />
                          Set Inactive
                        </Button>
                      )}
                      {acc.status === "inactive" && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 text-emerald-700 border-emerald-300 hover:bg-emerald-50"
                          onClick={() => {
                            setNote("");
                            setActionDialog({ type: "activate", account: acc });
                          }}
                          data-testid={`btn-activate-bank-${acc.id}`}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5 mr-1.5" />
                          Set Active
                        </Button>
                      )}
                    </div>
                  </div>

                  {/* Full Bank Details Grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs bg-muted/40 rounded-md p-3">
                    <div>
                      <p className="text-muted-foreground">Bank Name</p>
                      <p className="font-medium break-words">{acc.bank_name}</p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Account Holder</p>
                      <p className="font-medium break-words">{acc.account_holder}</p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Account Number ({acc.payment_rail.toUpperCase()})</p>
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono font-medium break-all">{acc.account_number}</span>
                        <button
                          type="button"
                          onClick={() => copyValue("Account number", acc.account_number)}
                          className="text-muted-foreground hover:text-foreground shrink-0"
                          title="Copy account number"
                        >
                          <Copy className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                    {(acc.iban_number || acc.swift_code || acc.routing_number) && (
                      <div>
                        <p className="text-muted-foreground">
                          {acc.iban_number ? "IBAN" : acc.swift_code ? "SWIFT / BIC" : "Routing #"}
                        </p>
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-medium break-all">
                            {acc.iban_number || acc.swift_code || acc.routing_number}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              copyValue(
                                acc.iban_number ? "IBAN" : acc.swift_code ? "SWIFT" : "Routing number",
                                acc.iban_number || acc.swift_code || acc.routing_number,
                              )
                            }
                            className="text-muted-foreground hover:text-foreground shrink-0"
                            title="Copy"
                          >
                            <Copy className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                    <span>
                      Submitted: {acc.submitted_at ? formatDateTime(acc.submitted_at) : "—"}
                      {acc.reviewed_at
                        ? ` · Reviewed: ${formatDateTime(acc.reviewed_at)}${acc.reviewed_by_name?.trim() ? ` by ${acc.reviewed_by_name.trim()}` : ""}`
                        : ""}
                    </span>
                    {acc.review_note && (
                      <span className="italic text-foreground/80">Note: {acc.review_note}</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Confirmation / Note Dialog */}
      <Dialog open={Boolean(actionDialog)} onOpenChange={(o) => !o && setActionDialog(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {actionDialog?.type === "approve" && "Approve & Activate Bank Account"}
              {actionDialog?.type === "reject" && "Reject Bank Account Request"}
              {actionDialog?.type === "deactivate" && "Set Bank Account Inactive"}
              {actionDialog?.type === "activate" && "Activate Bank Account"}
            </DialogTitle>
            <DialogDescription>
              {actionDialog?.account.provider_name} — {actionDialog?.account.bank_name} ({actionDialog?.account.account_number})
              {actionDialog?.type === "approve" &&
                " · Any previously active account for this provider will be marked inactive."}
              {actionDialog?.type === "deactivate" &&
                " · Withdrawals will be blocked for this provider until another account is active and verified."}
              {actionDialog?.type === "activate" &&
                " · Any other active account for this provider will be set to inactive."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Label htmlFor="bank-action-note">
              {actionDialog?.type === "reject" ? "Rejection reason (recommended)" : "Admin note (optional)"}
            </Label>
            <Textarea
              id="bank-action-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={3}
              placeholder={
                actionDialog?.type === "reject"
                  ? "Explain what the provider needs to fix…"
                  : "Optional verification note…"
              }
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setActionDialog(null)} disabled={actionMutation.isPending}>
              Cancel
            </Button>
            <Button
              variant={actionDialog?.type === "reject" ? "destructive" : "default"}
              className={
                actionDialog?.type === "approve" || actionDialog?.type === "activate"
                  ? "bg-emerald-600 hover:bg-emerald-700 text-white"
                  : ""
              }
              disabled={actionMutation.isPending}
              onClick={() => {
                if (!actionDialog) return;
                actionMutation.mutate({
                  type: actionDialog.type,
                  id: actionDialog.account.id,
                  noteText: note.trim(),
                });
              }}
            >
              {actionMutation.isPending ? "Saving…" : "Confirm"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
