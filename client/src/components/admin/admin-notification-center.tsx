import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Bell,
  BellRing,
  Check,
  CheckCheck,
  AlertCircle,
  Info,
  AlertTriangle,
  X,
  ExternalLink,
  Trash2,
} from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { getDateFnsLocale } from "@/lib/datetime";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { useTranslation } from "react-i18next";
import { useLocation } from "wouter";

interface AdminNotification {
  id: string;
  type: string;
  severity: "info" | "warning" | "critical";
  title: string;
  message: string;
  provider_id: string | null;
  provider_name: string | null;
  country_code: string | null;
  action_type: string | null;
  is_read: boolean;
  created_at: string;
  first_name: string | null;
  last_name: string | null;
  avatar_url: string | null;
  provider_type: string | null;
  metadata?: {
    bugReportId?: string;
    actionUrl?: string;
    severity?: string;
    category?: string;
  } | null;
}

type CategoryKey = "all" | "unread" | "users" | "documents" | "services" | "finance" | "support";

const CATEGORY_CHIPS: Array<{ key: CategoryKey; labelKey: string; fallback: string }> = [
  { key: "all",       labelKey: "filter_all",       fallback: "All" },
  { key: "unread",    labelKey: "filter_unread",    fallback: "Unread" },
  { key: "users",     labelKey: "filter_users",     fallback: "Users" },
  { key: "documents", labelKey: "filter_documents", fallback: "Docs" },
  { key: "services",  labelKey: "filter_services",  fallback: "Services" },
  { key: "finance",   labelKey: "filter_finance",   fallback: "Finance" },
  { key: "support",   labelKey: "filter_support",   fallback: "Support" },
];

const SEV_CFG = {
  info:     { icon: Info,          dot: "bg-blue-400",  ring: "bg-blue-50 dark:bg-blue-950/20",   txt: "text-blue-600"  },
  warning:  { icon: AlertTriangle, dot: "bg-amber-400", ring: "bg-amber-50 dark:bg-amber-950/20", txt: "text-amber-600" },
  critical: { icon: AlertCircle,   dot: "bg-red-500",   ring: "bg-red-50 dark:bg-red-950/20",     txt: "text-red-600"   },
} as const;

// Translation keys for real admin dashboard tabs
const TAB_LABELS: Record<string, { key: string; fallback: string }> = {
  "users":              { key: "destination_users",              fallback: "Users" },
  "service-requests":   { key: "destination_service_requests",   fallback: "Service Requests" },
  "category-requests":  { key: "destination_category_requests",  fallback: "Category Requests" },
  "doc-expiry":         { key: "destination_doc_expiry",         fallback: "Doc Expiry" },
  "verification-queue": { key: "destination_verification_queue", fallback: "Verification Queue" },
  "wallets":            { key: "destination_wallets",            fallback: "Wallets" },
  "payouts":            { key: "destination_payouts",            fallback: "Payouts" },
  "refunds":            { key: "destination_refunds",            fallback: "Refunds" },
  "support":            { key: "destination_support",            fallback: "Support" },
  "bug-reports":        { key: "destination_bug_reports",        fallback: "Bug Queue" },
  "providers":          { key: "destination_providers",          fallback: "Providers" },
};

// Maps notification type → real admin dashboard activeTab.
const NOTIF_TAB_MAP: Record<string, { tab: string; useProvider?: boolean }> = {
  // Users & Signups
  user_registered:            { tab: "users" },
  provider_registered:        { tab: "verification-queue", useProvider: true },
  provider_signup:            { tab: "verification-queue", useProvider: true },
  // Services
  service_added:              { tab: "service-requests" },
  service_request:            { tab: "service-requests" },
  service_edit_submitted:     { tab: "service-requests" },
  service_approved:           { tab: "service-requests" },
  service_edit_approved:      { tab: "service-requests" },
  // Documents / Credentials / KYC
  document_uploaded:          { tab: "verification-queue", useProvider: true },
  document_deleted:           { tab: "verification-queue", useProvider: true },
  document_approved:          { tab: "verification-queue", useProvider: true },
  document_rejected:          { tab: "verification-queue", useProvider: true },
  document_reupload_required: { tab: "verification-queue", useProvider: true },
  document_expiring_soon:     { tab: "doc-expiry", useProvider: true },
  credential_uploaded:        { tab: "verification-queue", useProvider: true },
  credential_updated:         { tab: "verification-queue", useProvider: true },
  credential_deleted:         { tab: "verification-queue", useProvider: true },
  credential_verified:        { tab: "verification-queue", useProvider: true },
  credential_unverified:      { tab: "verification-queue", useProvider: true },
  kyc_submitted:              { tab: "verification-queue", useProvider: true },
  kyc_resubmitted:            { tab: "verification-queue", useProvider: true },
  // Finance & Growth
  referral_qualified:         { tab: "referrals" },
  payout_requested:           { tab: "payouts" },
  payout_overdue:             { tab: "payouts" },
  bank_account_pending:       { tab: "bank-accounts", useProvider: true },
  refund_requested:           { tab: "refunds" },
  // Support / Disputes
  support_ticket:             { tab: "support" },
  bug_report:                 { tab: "support" },
  dispute_opened:             { tab: "disputes" },
  // Providers & Category Requests
  provider_suspended:         { tab: "providers", useProvider: true },
  provider_deactivated:       { tab: "providers", useProvider: true },
  category_change_request:    { tab: "category-requests", useProvider: true },
  title_request:              { tab: "category-requests", useProvider: true },
  type_change_request:        { tab: "category-requests", useProvider: true },
};

const NOTIFICATION_TITLE_KEYS: Record<string, string> = {
  user_registered: "user_registered",
  provider_registered: "provider_registered",
  provider_signup: "provider_registered",
  service_added: "service_request",
  service_request: "service_request",
  service_edit_submitted: "service_edit_submitted",
  service_approved: "service_approved",
  service_edit_approved: "service_edit_approved",
  document_uploaded: "document_uploaded",
  document_deleted: "document_deleted",
  document_approved: "document_approved",
  document_rejected: "document_rejected",
  document_reupload_required: "document_reupload_required",
  document_expiring_soon: "document_expiring",
  credential_uploaded: "credential_uploaded",
  credential_updated: "credential_updated",
  credential_deleted: "credential_deleted",
  credential_verified: "credential_verified",
  credential_unverified: "credential_unverified",
  kyc_submitted: "kyc_submitted",
  kyc_resubmitted: "kyc_resubmitted",
  payout_requested: "payout_requested",
  payout_overdue: "payout_overdue",
  bank_account_pending: "bank_account_pending",
  refund_requested: "refund_requested",
  referral_qualified: "referral_qualified",
  support_ticket: "support_ticket",
  bug_report: "bug_report",
  dispute_opened: "dispute_opened",
  provider_suspended: "provider_suspended",
  provider_deactivated: "provider_deactivated",
  category_change_request: "category_change_request",
  title_request: "title_request",
  type_change_request: "type_change_request",
};

export function AdminNotificationCenter({
  onSelectProvider,
  onOpenDocQueue,
  onNavigate,
}: {
  onSelectProvider?: (id: string, tab?: string) => void;
  onOpenDocQueue?: () => void;
  onNavigate?: (tab: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<CategoryKey>("all");
  const { t } = useTranslation();
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const listUrl =
    category === "all"
      ? "/api/admin/notifications"
      : `/api/admin/notifications?category=${encodeURIComponent(category)}`;

  const { data, isLoading } = useQuery<{
    notifications: AdminNotification[];
    unreadCount: number;
    total: number;
  }>({
    queryKey: ["/api/admin/notifications", category],
    queryFn: async () => {
      const res = await apiRequest("GET", listUrl);
      return res.json();
    },
    refetchInterval: 30_000,
    staleTime: 15_000,
  });

  const unreadCount = data?.unreadCount ?? 0;
  const notifications = data?.notifications ?? [];
  const hasReadItems = notifications.some((n) => n.is_read);

  const invalidateAll = () =>
    queryClient.invalidateQueries({ queryKey: ["/api/admin/notifications"] });

  const markOneMutation = useMutation({
    mutationFn: (id: string) => apiRequest("PATCH", `/api/admin/notifications/${id}/read`),
    onSuccess: invalidateAll,
  });

  const markAllMutation = useMutation({
    mutationFn: () => apiRequest("PATCH", "/api/admin/notifications/mark-all-read"),
    onSuccess: () => {
      invalidateAll();
      toast({ title: t("admin.notifications.all_marked_read", "All notifications marked as read") });
    },
  });

  const deleteOneMutation = useMutation({
    mutationFn: (id: string) => apiRequest("DELETE", `/api/admin/notifications/${id}`),
    onSuccess: invalidateAll,
  });

  const clearReadMutation = useMutation({
    mutationFn: () => apiRequest("DELETE", "/api/admin/notifications/clear-read"),
    onSuccess: () => {
      invalidateAll();
      toast({ title: t("admin.notifications.read_cleared", "Read notifications cleared") });
    },
  });

  const handleClick = (n: AdminNotification) => {
    if (!n.is_read) markOneMutation.mutate(n.id);
    setOpen(false);

    const key = n.type || n.action_type || "";
    const isDocNotif =
      key.startsWith("document_") ||
      key.startsWith("credential_") ||
      key.startsWith("kyc_") ||
      key === "provider_registered" ||
      key === "provider_signup";

    const mapping = NOTIF_TAB_MAP[n.type] ?? NOTIF_TAB_MAP[n.action_type ?? ""];
    const isBugReport = n.type === "bug_report" || n.action_type === "bug_report";
    const meta = n.metadata && typeof n.metadata === "object" ? n.metadata : null;
    if (isBugReport) {
      const targetUrl =
        meta?.actionUrl ||
        (meta?.bugReportId ? `/admin/bug-reports/${meta.bugReportId}` : "/admin/bug-reports");
      navigate(targetUrl);
      return;
    }
    if (mapping && mapping.useProvider && n.provider_id && onSelectProvider) {
      onSelectProvider(n.provider_id, isDocNotif ? "kycdocs" : undefined);
    } else if (mapping && onNavigate) {
      onNavigate(mapping.tab);
    } else if (n.provider_id && onSelectProvider) {
      onSelectProvider(n.provider_id, isDocNotif ? "kycdocs" : undefined);
    }
  };

  return (
    <div className="relative">
      <Button
        variant="outline"
        size="sm"
        onClick={() => setOpen((v) => !v)}
        data-testid="button-admin-notifications"
        className="relative gap-1.5"
      >
        {unreadCount > 0 ? (
          <BellRing className="h-4 w-4 text-amber-500" />
        ) : (
          <Bell className="h-4 w-4" />
        )}
        <span className="hidden sm:inline text-sm">{t("admin.notifications.label", "Notifications")}</span>
        {unreadCount > 0 && (
          <Badge
            variant="destructive"
            className="absolute -top-2 -end-2 h-5 min-w-[20px] px-1 text-[10px] rounded-full pointer-events-none"
          >
            {unreadCount > 99 ? "99+" : unreadCount}
          </Badge>
        )}
      </Button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="fixed sm:absolute inset-x-3 sm:inset-x-auto sm:end-0 top-16 sm:top-full sm:mt-2 z-50 w-auto sm:w-[420px] max-w-[440px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 shadow-2xl flex flex-col max-h-[min(580px,calc(100vh-5rem))]">
            {/* Header */}
            <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-slate-100 dark:border-slate-800 flex-shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <Bell className="h-4 w-4 text-slate-500 flex-shrink-0" />
                <span className="text-sm font-semibold text-slate-700 dark:text-slate-300 truncate">
                  {t("admin.notifications.label", "Notifications")}
                </span>
                {unreadCount > 0 && (
                  <Badge variant="secondary" className="text-[11px] px-1.5 flex-shrink-0">
                    {t("admin.notifications.new", "{{count}} new", { count: unreadCount })}
                  </Badge>
                )}
              </div>
              <div className="flex items-center gap-1 flex-shrink-0">
                {unreadCount > 0 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-xs h-7 px-2 text-slate-500 hover:text-slate-700 dark:hover:text-slate-200"
                    onClick={() => markAllMutation.mutate()}
                    disabled={markAllMutation.isPending}
                    data-testid="button-mark-all-read"
                  >
                    <CheckCheck className="h-3.5 w-3.5 me-1" />
                    <span className="hidden sm:inline">{t("admin.notifications.all_read", "All read")}</span>
                  </Button>
                )}
                {hasReadItems && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-xs h-7 px-2 text-slate-500 hover:text-red-600"
                    onClick={() => clearReadMutation.mutate()}
                    disabled={clearReadMutation.isPending}
                    data-testid="button-clear-read"
                    title={t("admin.notifications.clear_read", "Clear read")}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 text-slate-400"
                  onClick={() => setOpen(false)}
                >
                  <X className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>

            {/* Category Filters */}
            <div className="flex items-center gap-1 px-3 py-2 border-b border-slate-100 dark:border-slate-800 overflow-x-auto no-scrollbar flex-shrink-0">
              {CATEGORY_CHIPS.map((chip) => {
                const active = category === chip.key;
                return (
                  <button
                    key={chip.key}
                    type="button"
                    onClick={() => setCategory(chip.key)}
                    data-testid={`notif-filter-${chip.key}`}
                    className={cn(
                      "px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap transition-colors",
                      active
                        ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                    )}
                  >
                    {t(`admin.notifications.${chip.labelKey}`, chip.fallback)}
                  </button>
                );
              })}
            </div>

            {/* List */}
            <ScrollArea className="flex-1 min-h-[160px]">
              {isLoading ? (
                <div className="py-12 text-center text-xs text-slate-400">
                  {t("admin.notifications.loading", "Loading notifications…")}
                </div>
              ) : notifications.length === 0 ? (
                <div className="py-12 px-4 text-center">
                  <Bell className="h-8 w-8 text-slate-200 dark:text-slate-700 mx-auto mb-3" />
                  <p className="text-sm text-slate-400">
                    {category === "all"
                      ? t("admin.notifications.empty", "No notifications yet")
                      : t("admin.notifications.empty_filtered", "No notifications in this category")}
                  </p>
                  <p className="text-xs text-slate-300 dark:text-slate-600 mt-1">
                    {t("admin.notifications.empty_desc", "Signups, requests, document updates, and approvals appear here")}
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800/60">
                  {notifications.map((n) => {
                    const cfg = SEV_CFG[n.severity] ?? SEV_CFG.info;
                    const SevIcon = cfg.icon;
                    const name = n.first_name
                      ? `${n.first_name} ${n.last_name ?? ""}`.trim()
                      : (n.provider_name ?? null);
                    const isBugReport = n.type === "bug_report" || n.action_type === "bug_report";
                    const title = isBugReport
                      ? n.title
                      : NOTIFICATION_TITLE_KEYS[n.type]
                        ? t(`admin.notifications.title_${NOTIFICATION_TITLE_KEYS[n.type]}`, n.title)
                        : n.title;
                    const dest = isBugReport
                      ? { tab: "bug-reports" }
                      : (NOTIF_TAB_MAP[n.type] ?? NOTIF_TAB_MAP[n.action_type ?? ""]);
                    const destMeta = dest ? TAB_LABELS[dest.tab] : null;
                    const destLabel = destMeta
                      ? t(`admin.notifications.${destMeta.key}`, destMeta.fallback)
                      : null;

                    return (
                      <div
                        key={n.id}
                        className={cn(
                          "flex gap-3 px-3.5 py-3 cursor-pointer transition-colors group",
                          n.is_read
                            ? "hover:bg-slate-50 dark:hover:bg-slate-900/40"
                            : "bg-blue-50/50 dark:bg-blue-950/15 hover:bg-blue-50 dark:hover:bg-blue-950/25"
                        )}
                        onClick={() => handleClick(n)}
                        data-testid={`notification-item-${n.id}`}
                      >
                        {/* Icon */}
                        <div className="flex-shrink-0 pt-0.5">
                          {n.avatar_url ? (
                            <Avatar className="h-8 w-8">
                              <AvatarImage src={n.avatar_url} />
                              <AvatarFallback className="text-xs">{n.first_name?.[0] ?? "P"}</AvatarFallback>
                            </Avatar>
                          ) : (
                            <div className={cn("h-8 w-8 rounded-full flex items-center justify-center", cfg.ring)}>
                              <SevIcon className={cn("h-4 w-4", cfg.txt)} />
                            </div>
                          )}
                        </div>

                        {/* Body */}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-start justify-between gap-1.5">
                            <p className="text-xs font-semibold text-slate-800 dark:text-slate-200 leading-snug">
                              {title}
                            </p>
                            {!n.is_read && <span className={cn("h-2 w-2 rounded-full flex-shrink-0 mt-1", cfg.dot)} />}
                          </div>
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2 leading-relaxed">
                            {n.message}
                          </p>
                          <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                            {name && (
                              <span className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-0.5">
                                <ExternalLink className="h-2.5 w-2.5" />
                                {name}
                              </span>
                            )}
                            {n.country_code && (
                              <Badge variant="outline" className="text-[10px] px-1 py-0 h-4">{n.country_code}</Badge>
                            )}
                            {destLabel && (
                              <span className="text-[11px] text-blue-600 dark:text-blue-400 font-medium">
                                → {destLabel}
                              </span>
                            )}
                            <span className="text-[10px] text-slate-400 ms-auto tabular-nums">
                              {n.created_at && formatDistanceToNow(new Date(n.created_at), { addSuffix: true, locale: getDateFnsLocale() })}
                            </span>
                          </div>
                        </div>

                        {/* Quick actions */}
                        <div className="flex flex-col items-center gap-1 flex-shrink-0">
                          {!n.is_read && (
                            <button
                              type="button"
                              className="p-1 rounded opacity-70 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-500 hover:text-slate-800"
                              onClick={(e) => { e.stopPropagation(); markOneMutation.mutate(n.id); }}
                              title={t("admin.notifications.mark_read", "Mark as read")}
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            className="p-1 rounded opacity-60 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity hover:bg-red-100 dark:hover:bg-red-950/40 text-slate-400 hover:text-red-600"
                            onClick={(e) => { e.stopPropagation(); deleteOneMutation.mutate(n.id); }}
                            title={t("admin.notifications.delete", "Delete")}
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </ScrollArea>

            {/* Footer */}
            <div className="px-3.5 py-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between flex-shrink-0">
              <p className="text-[11px] text-slate-400">
                {t("admin.notifications.total", "{{count}} total", { count: data?.total ?? 0 })}
              </p>
              {onOpenDocQueue && (
                <button
                  type="button"
                  className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
                  onClick={() => { setOpen(false); onOpenDocQueue(); }}
                >
                  {t("admin.notifications.doc_queue", "Verification queue")} →
                </button>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
