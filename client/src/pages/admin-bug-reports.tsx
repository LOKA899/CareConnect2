import { formatDateTime } from "@/lib/datetime";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocation, useRoute } from "wouter";
import {
  Bug,
  Search,
  RefreshCw,
  UserCheck,
  CheckCircle,
  XCircle,
  Archive,
  ArrowLeft,
  MessageSquare,
  RotateCcw,
  ExternalLink,
  Save,
  Image as ImageIcon,
  FileText,
  Monitor,
  Lock,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { StatusBadge } from "@/components/ui/status-badge";
import { EmptyState } from "@/components/ui/empty-state";
import { TableSkeleton } from "@/components/ui/table-skeleton";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { useAuth } from "@/lib/auth";
import { usePageTitle } from "@/hooks/use-page-title";
import { PageBreadcrumbs } from "@/components/page-breadcrumbs";
import { QK } from "@/lib/query-keys";

interface BugReport {
  id: string;
  title: string;
  description?: string;
  steps_to_reproduce?: string | null;
  category: string;
  severity: string;
  priority: string;
  status: string;
  country_code: string;
  reported_by_user_id: string;
  reporter_role?: string;
  reporter_name: string;
  reporter_email: string;
  assignee_name?: string | null;
  assignee_email?: string | null;
  assigned_to?: string | null;
  screenshot_url?: string | null;
  include_diagnostics?: boolean;
  page_url?: string | null;
  browser_info?: string | null;
  device_info?: string | null;
  correlation_id?: string | null;
  created_at: string;
  last_activity_at: string;
  resolved_at?: string | null;
  closed_at?: string | null;
  resolution_notes?: string | null;
  admin_notes?: string | null;
  comment_count?: number | string;
}

interface BugReportComment {
  id: string;
  user_id: string;
  role: string;
  message: string;
  created_at: string;
  author_name: string;
}

interface AssigneeOption {
  id: string;
  name: string;
  role: string;
  countryCode: string | null;
}

const CATEGORY_LABELS: Record<string, string> = {
  bug: "Bug",
  ui_issue: "UI",
  booking_issue: "Booking",
  payment_issue: "Payment",
  account_issue: "Account",
  performance_issue: "Performance",
  feature_request: "Feature Request",
  service_issue: "Service",
  other: "Other",
};

const ALL_STATUSES = [
  { value: "new", label: "New" },
  { value: "triaged", label: "Triaged" },
  { value: "in_progress", label: "In Progress" },
  { value: "waiting_for_user", label: "Waiting for User" },
  { value: "resolved", label: "Resolved" },
  { value: "closed", label: "Closed" },
  { value: "duplicate", label: "Duplicate" },
  { value: "rejected", label: "Rejected" },
] as const;

const TERMINAL_STATUSES = new Set(["resolved", "closed", "duplicate", "rejected"]);

function isPdfAttachment(url: string | null | undefined): boolean {
  if (!url) return false;
  return /\.pdf(\?|$)/i.test(url);
}

function BugDetailPanel({ reportId, onClose }: { reportId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [replyText, setReplyText] = useState("");
  const [adminNote, setAdminNote] = useState("");
  const [resolutionNote, setResolutionNote] = useState("");
  const [screenshotFailed, setScreenshotFailed] = useState(false);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: QK.adminBugReports(reportId),
    queryFn: () => apiRequest("GET", `/api/admin/bug-reports/${reportId}`).then((r) => r.json()),
  });

  const { data: assigneesData } = useQuery<{ assignees: AssigneeOption[] }>({
    queryKey: ["/api/admin/bug-reports/assignees"],
    queryFn: () => apiRequest("GET", "/api/admin/bug-reports/assignees").then((r) => r.json()),
  });

  const report = data?.report as BugReport | undefined;
  const comments = (data?.comments ?? []) as BugReportComment[];
  const assignees = assigneesData?.assignees ?? [];

  useEffect(() => {
    if (report) {
      setResolutionNote(report.resolution_notes ?? "");
      setAdminNote(report.admin_notes ?? "");
      setScreenshotFailed(false);
    }
  }, [report?.id]);

  const invalidateAll = () => {
    refetch();
    queryClient.invalidateQueries({ queryKey: ["/api/admin/bug-reports"] });
  };

  const statusMutation = useMutation({
    mutationFn: (body: { status: string; resolutionNotes?: string | null; adminNotes?: string | null }) =>
      apiRequest("PATCH", `/api/bug-reports/${reportId}/status`, body).then((r) => r.json()),
    onSuccess: (_res, vars) => {
      invalidateAll();
      toast({
        title: t("common.updated", { defaultValue: "Updated" }),
        description: `Status changed to ${vars.status.replace(/_/g, " ")}.`,
      });
    },
    onError: (err: Error) =>
      toast({ variant: "destructive", title: t("common.failed", { defaultValue: "Failed" }), description: err.message }),
  });

  const notesMutation = useMutation({
    mutationFn: (body: { resolutionNotes: string | null; adminNotes: string | null }) =>
      apiRequest("PATCH", `/api/bug-reports/${reportId}/notes`, body).then((r) => r.json()),
    onSuccess: () => {
      invalidateAll();
      toast({ title: t("admin.notes_saved", { defaultValue: "Notes saved" }) });
    },
    onError: (err: Error) =>
      toast({ variant: "destructive", title: t("common.failed", { defaultValue: "Failed" }), description: err.message }),
  });

  const assignMutation = useMutation({
    mutationFn: (assignedTo: string | null) =>
      apiRequest("PATCH", `/api/bug-reports/${reportId}/assign`, { assignedTo }).then((r) => r.json()),
    onSuccess: (_res, assignedTo) => {
      invalidateAll();
      toast({
        title: assignedTo
          ? t("admin.assigned", { defaultValue: "Assigned" })
          : t("admin.unassigned", { defaultValue: "Unassigned" }),
      });
    },
    onError: (err: Error) =>
      toast({ variant: "destructive", title: t("common.failed", { defaultValue: "Failed" }), description: err.message }),
  });

  const priorityMutation = useMutation({
    mutationFn: (body: { priority?: string; severity?: string }) =>
      apiRequest("PATCH", `/api/bug-reports/${reportId}/priority`, body).then((r) => r.json()),
    onSuccess: () => {
      invalidateAll();
      toast({ title: t("common.updated", { defaultValue: "Updated" }) });
    },
    onError: (err: Error) =>
      toast({ variant: "destructive", title: t("common.failed", { defaultValue: "Failed" }), description: err.message }),
  });

  const commentMutation = useMutation({
    mutationFn: (message: string) =>
      apiRequest("POST", `/api/bug-reports/${reportId}/comments`, { message }).then((r) => r.json()),
    onSuccess: () => {
      setReplyText("");
      invalidateAll();
      toast({ title: t("admin.reply_sent", { defaultValue: "Reply sent to reporter" }) });
    },
    onError: (err: Error) =>
      toast({ variant: "destructive", title: t("common.failed", { defaultValue: "Failed" }), description: err.message }),
  });

  if (isLoading) return <TableSkeleton rows={8} cols={1} />;

  if (error || !report) {
    return (
      <div className="space-y-4">
        <Button variant="ghost" size="sm" onClick={onClose}>
          <ArrowLeft className="h-4 w-4 me-1 rtl:rotate-180" />
          {t("common.back", { defaultValue: "Back" })}
        </Button>
        <EmptyState
          icon={Bug}
          title={t("admin.report_not_found", { defaultValue: "Bug report not found" })}
          description={
            error instanceof Error
              ? error.message
              : t("admin.report_not_found_desc", { defaultValue: "This report may have been removed or belongs to another country." })
          }
        />
      </div>
    );
  }

  const screenshotEndpoint = `/api/bug-reports/${report.id}/screenshot`;
  const isPdf = isPdfAttachment(report.screenshot_url);
  const hasDiagnostics = Boolean(
    report.page_url || report.browser_info || report.device_info || report.correlation_id,
  );
  const isTerminal = TERMINAL_STATUSES.has(report.status);
  const notesDirty =
    resolutionNote.trim() !== (report.resolution_notes ?? "").trim() ||
    adminNote.trim() !== (report.admin_notes ?? "").trim();

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <Button variant="ghost" size="sm" onClick={onClose}>
          <ArrowLeft className="h-4 w-4 me-1 rtl:rotate-180" />
          {t("common.back", { defaultValue: "Back" })}
        </Button>
        <span className="text-xs font-mono text-muted-foreground">#{report.id.slice(0, 8).toUpperCase()}</span>
      </div>

      {/* Header & controls */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div className="space-y-1 min-w-0">
              <CardTitle className="text-lg leading-snug">{report.title}</CardTitle>
              <p className="text-sm text-muted-foreground">
                {report.reporter_name || "Unknown User"} · {report.reporter_email}
                {report.reporter_role ? ` (${report.reporter_role})` : ""}
              </p>
            </div>
            <StatusBadge status={report.status} domain="bug" />
          </div>
          <div className="flex flex-wrap gap-2 mt-2">
            <StatusBadge status={report.severity} domain="bug_severity" />
            <StatusBadge status={report.priority} domain="bug_priority" />
            <Badge variant="outline" className="text-xs">
              {t(`admin.bug_cat_${report.category}`, {
                defaultValue: CATEGORY_LABELS[report.category] ?? report.category,
              })}
            </Badge>
            <Badge variant="outline" className="text-xs">{report.country_code}</Badge>
          </div>
        </CardHeader>
        <CardContent className="pt-0 space-y-4">
          {/* Timestamps */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 text-xs text-muted-foreground border-b pb-3">
            <span>
              {t("admin.created_at_label", { defaultValue: "Created" })}: {formatDateTime(report.created_at)}
            </span>
            <span>
              {t("admin.last_activity", { defaultValue: "Last Activity" })}: {formatDateTime(report.last_activity_at)}
            </span>
            {report.resolved_at && (
              <span className="text-green-700 dark:text-green-400">
                {t("admin.resolved_at_label", { defaultValue: "Resolved" })}: {formatDateTime(report.resolved_at)}
              </span>
            )}
            {report.closed_at && (
              <span>
                {t("admin.closed_at_label", { defaultValue: "Closed" })}: {formatDateTime(report.closed_at)}
              </span>
            )}
          </div>

          {/* Triage controls */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">
                {t("admin.status", { defaultValue: "Status" })}
              </label>
              <Select
                value={report.status}
                onValueChange={(v) =>
                  statusMutation.mutate({
                    status: v,
                    resolutionNotes: v === "resolved" ? resolutionNote.trim() || null : undefined,
                  })
                }
                disabled={statusMutation.isPending}
              >
                <SelectTrigger className="h-8 text-xs" data-testid="select-bug-status-admin">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ALL_STATUSES.map((s) => (
                    <SelectItem key={s.value} value={s.value}>
                      {s.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">
                {t("admin.severity", { defaultValue: "Severity" })}
              </label>
              <Select
                value={report.severity}
                onValueChange={(v) => priorityMutation.mutate({ severity: v })}
                disabled={priorityMutation.isPending}
              >
                <SelectTrigger className="h-8 text-xs" data-testid="select-bug-severity-admin">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="low">{t("admin.low", { defaultValue: "Low" })}</SelectItem>
                  <SelectItem value="medium">{t("admin.medium", { defaultValue: "Medium" })}</SelectItem>
                  <SelectItem value="high">{t("admin.high", { defaultValue: "High" })}</SelectItem>
                  <SelectItem value="critical">{t("admin.critical", { defaultValue: "Critical" })}</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">
                {t("admin.priority", { defaultValue: "Priority" })}
              </label>
              <Select
                value={report.priority}
                onValueChange={(v) => priorityMutation.mutate({ priority: v })}
                disabled={priorityMutation.isPending}
              >
                <SelectTrigger className="h-8 text-xs" data-testid="select-bug-priority-admin">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="low">{t("admin.low", { defaultValue: "Low" })}</SelectItem>
                  <SelectItem value="medium">{t("admin.medium", { defaultValue: "Medium" })}</SelectItem>
                  <SelectItem value="high">{t("admin.high", { defaultValue: "High" })}</SelectItem>
                  <SelectItem value="urgent">{t("admin.urgent", { defaultValue: "Urgent" })}</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">
                {t("admin.assigned", { defaultValue: "Assigned" })}
              </label>
              <Select
                value={report.assigned_to ?? "__unassigned__"}
                onValueChange={(v) => assignMutation.mutate(v === "__unassigned__" ? null : v)}
                disabled={assignMutation.isPending}
              >
                <SelectTrigger className="h-8 text-xs" data-testid="select-bug-assignee-admin">
                  <SelectValue placeholder="Unassigned" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__unassigned__">Unassigned</SelectItem>
                  {assignees.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      {a.name || a.role}
                      {a.countryCode ? ` (${a.countryCode})` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Quick actions */}
          <div className="flex flex-wrap gap-2 pt-1">
            {report.assigned_to !== user?.id && (
              <Button
                size="sm"
                variant="outline"
                className="gap-1"
                disabled={assignMutation.isPending}
                onClick={() => assignMutation.mutate(user?.id ?? null)}
                data-testid="button-assign-to-me"
              >
                <UserCheck className="h-3.5 w-3.5" />
                {t("admin.assign_to_me", { defaultValue: "Assign to Me" })}
              </Button>
            )}
            {isTerminal ? (
              <Button
                size="sm"
                variant="outline"
                className="gap-1"
                disabled={statusMutation.isPending}
                onClick={() => statusMutation.mutate({ status: "in_progress" })}
                data-testid="button-status-reopen"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {t("admin.reopen", { defaultValue: "Reopen" })}
              </Button>
            ) : (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-1"
                  disabled={statusMutation.isPending}
                  onClick={() => statusMutation.mutate({ status: "triaged" })}
                  data-testid="button-status-triaged"
                >
                  {t("admin.triaged", { defaultValue: "Triaged" })}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-1 text-amber-600"
                  disabled={statusMutation.isPending}
                  onClick={() => statusMutation.mutate({ status: "in_progress" })}
                  data-testid="button-status-in-progress"
                >
                  {t("admin.in_progress", { defaultValue: "In Progress" })}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-1"
                  disabled={statusMutation.isPending}
                  onClick={() => statusMutation.mutate({ status: "waiting_for_user" })}
                  data-testid="button-status-waiting"
                >
                  {t("admin.waiting", { defaultValue: "Waiting for User" })}
                </Button>
                <Button
                  size="sm"
                  variant="default"
                  className="gap-1 bg-green-600 hover:bg-green-700 text-white"
                  disabled={statusMutation.isPending}
                  onClick={() =>
                    statusMutation.mutate({
                      status: "resolved",
                      resolutionNotes: resolutionNote.trim() || null,
                      adminNotes: adminNote.trim() || null,
                    })
                  }
                  data-testid="button-status-resolve"
                >
                  <CheckCircle className="h-3.5 w-3.5" />
                  {t("admin.resolve", { defaultValue: "Resolve" })}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-1 text-muted-foreground"
                  disabled={statusMutation.isPending}
                  onClick={() => statusMutation.mutate({ status: "closed" })}
                  data-testid="button-status-close"
                >
                  <Archive className="h-3.5 w-3.5" />
                  {t("common.close", { defaultValue: "Close" })}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-1 text-red-600"
                  disabled={statusMutation.isPending}
                  onClick={() => statusMutation.mutate({ status: "rejected" })}
                  data-testid="button-status-reject"
                >
                  <XCircle className="h-3.5 w-3.5" />
                  {t("admin.reject", { defaultValue: "Reject" })}
                </Button>
              </>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Report Details */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">
            {t("admin.report_details", { defaultValue: "Report Details" })}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div>
            <p className="text-xs font-medium text-muted-foreground mb-1">
              {t("admin.description", { defaultValue: "Description" })}
            </p>
            <div className="p-3 bg-muted/40 rounded-lg text-sm whitespace-pre-wrap break-words">
              {report.description || "—"}
            </div>
          </div>

          {report.steps_to_reproduce && (
            <div>
              <p className="text-xs font-medium text-muted-foreground mb-1">
                {t("admin.steps_to_reproduce", { defaultValue: "Steps to Reproduce" })}
              </p>
              <div className="p-3 bg-muted/40 rounded-lg text-sm whitespace-pre-wrap break-words">
                {report.steps_to_reproduce}
              </div>
            </div>
          )}

          {report.screenshot_url && (
            <div>
              <div className="flex items-center justify-between mb-1">
                <p className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
                  {isPdf ? <FileText className="h-3.5 w-3.5" /> : <ImageIcon className="h-3.5 w-3.5" />}
                  {t("admin.attachment", { defaultValue: "Screenshot / Attachment" })}
                </p>
                <a
                  href={screenshotEndpoint}
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs text-primary hover:underline inline-flex items-center gap-1"
                >
                  Open <ExternalLink className="h-3 w-3" />
                </a>
              </div>
              {isPdf ? (
                <a
                  href={screenshotEndpoint}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-2 p-3 border rounded-lg hover:bg-muted/40 transition-colors text-sm"
                >
                  <FileText className="h-4 w-4 text-muted-foreground" />
                  <span>View attached PDF</span>
                </a>
              ) : screenshotFailed ? (
                <a
                  href={screenshotEndpoint}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-2 p-3 border rounded-lg text-sm text-primary hover:underline"
                >
                  <ExternalLink className="h-4 w-4" />
                  <span>Open attachment in a new tab</span>
                </a>
              ) : (
                <a href={screenshotEndpoint} target="_blank" rel="noreferrer" className="block">
                  <img
                    src={screenshotEndpoint}
                    alt="Bug report attachment"
                    className="max-h-96 w-auto rounded-lg border object-contain bg-muted/20"
                    onError={() => setScreenshotFailed(true)}
                  />
                </a>
              )}
            </div>
          )}

          {hasDiagnostics && (
            <div>
              <p className="text-xs font-medium text-muted-foreground flex items-center gap-1.5 mb-1">
                <Monitor className="h-3.5 w-3.5" />
                {t("admin.diagnostics", { defaultValue: "Diagnostics" })}
              </p>
              <div className="p-3 bg-muted/40 rounded-lg text-xs space-y-1.5 font-mono break-all">
                {report.page_url && (
                  <div>
                    <span className="text-muted-foreground font-sans font-medium me-1.5">Page:</span>
                    {report.page_url}
                  </div>
                )}
                {report.device_info && (
                  <div>
                    <span className="text-muted-foreground font-sans font-medium me-1.5">Device:</span>
                    {report.device_info}
                  </div>
                )}
                {report.browser_info && (
                  <div>
                    <span className="text-muted-foreground font-sans font-medium me-1.5">Browser:</span>
                    {report.browser_info}
                  </div>
                )}
                {report.correlation_id && (
                  <div>
                    <span className="text-muted-foreground font-sans font-medium me-1.5">Correlation ID:</span>
                    {report.correlation_id}
                  </div>
                )}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Resolution & Internal Notes */}
      <Card>
        <CardHeader className="pb-2">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">
              {t("admin.resolution_and_notes", { defaultValue: "Resolution & Notes" })}
            </CardTitle>
            <Button
              size="sm"
              variant={notesDirty ? "default" : "outline"}
              className="gap-1.5"
              disabled={notesMutation.isPending || !notesDirty}
              onClick={() =>
                notesMutation.mutate({
                  resolutionNotes: resolutionNote.trim() || null,
                  adminNotes: adminNote.trim() || null,
                })
              }
              data-testid="button-save-bug-notes"
            >
              <Save className="h-3.5 w-3.5" />
              {notesMutation.isPending ? t("common.saving", { defaultValue: "Saving…" }) : t("admin.save_notes", { defaultValue: "Save Notes" })}
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div>
            <label className="text-xs font-medium text-muted-foreground">
              {t("admin.resolution_note_user", { defaultValue: "Resolution note (shown to user)" })}
            </label>
            <Textarea
              className="mt-1 min-h-[72px]"
              placeholder={t("admin.resolution_note_placeholder", { defaultValue: "Briefly explain what was done or resolved…" })}
              value={resolutionNote}
              onChange={(e) => setResolutionNote(e.target.value)}
              data-testid="textarea-resolution-notes"
            />
          </div>

          <div>
            <label className="text-xs font-medium text-muted-foreground flex items-center gap-1">
              <Lock className="h-3 w-3" />
              {t("admin.internal_notes", { defaultValue: "Internal admin notes (hidden from reporter)" })}
            </label>
            <Textarea
              className="mt-1 min-h-[72px] bg-amber-50/40 dark:bg-amber-950/10"
              placeholder={t("admin.internal_notes_placeholder", { defaultValue: "Investigation notes, root cause, related ticket…" })}
              value={adminNote}
              onChange={(e) => setAdminNote(e.target.value)}
              data-testid="textarea-admin-notes"
            />
          </div>
        </CardContent>
      </Card>

      {/* Comments / Reply */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base flex items-center gap-2">
            <MessageSquare className="h-4 w-4" />
            {t("admin.conversation_count", { defaultValue: "Conversation ({{count}})", count: comments.length })}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {comments.length === 0 && (
            <p className="text-sm text-muted-foreground py-2">
              {t("admin.no_messages_yet", { defaultValue: "No messages yet." })}
            </p>
          )}
          {comments.map((c) => {
            const isMe = c.user_id === user?.id;
            return (
              <div key={c.id} className={`flex gap-3 ${isMe ? "flex-row-reverse" : ""}`}>
                <div className="h-8 w-8 rounded-full bg-muted flex items-center justify-center text-xs font-medium shrink-0">
                  {(c.author_name ?? "?")[0].toUpperCase()}
                </div>
                <div className={`flex-1 max-w-[80%] flex flex-col ${isMe ? "items-end" : "items-start"}`}>
                  <span className={`text-xs text-muted-foreground mb-1 ${isMe ? "text-right" : ""}`}>
                    {c.author_name} · {c.role}
                  </span>
                  <div className={`p-3 rounded-lg text-sm whitespace-pre-wrap break-words ${isMe ? "bg-primary text-primary-foreground" : "bg-muted"}`}>
                    {c.message}
                  </div>
                  <span className="text-xs text-muted-foreground mt-1">{formatDateTime(c.created_at)}</span>
                </div>
              </div>
            );
          })}
          <div className="pt-3 border-t space-y-2">
            <Textarea
              className="min-h-[80px] resize-none"
              placeholder={t("admin.reply_to_reporter", { defaultValue: "Write a reply to the reporter…" })}
              value={replyText}
              onChange={(e) => setReplyText(e.target.value)}
              data-testid="textarea-admin-bug-reply"
            />
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <p className="text-xs text-muted-foreground">
                The reporter will be notified by in-app notification.
              </p>
              <div className="flex gap-2">
                {!isTerminal && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const msg = replyText.trim();
                      if (!msg) return;
                      commentMutation.mutate(msg, {
                        onSuccess: () => statusMutation.mutate({ status: "waiting_for_user" }),
                      });
                    }}
                    disabled={commentMutation.isPending || statusMutation.isPending || !replyText.trim()}
                    data-testid="button-reply-wait-user"
                  >
                    Reply &amp; Ask User
                  </Button>
                )}
                <Button
                  size="sm"
                  onClick={() => commentMutation.mutate(replyText.trim())}
                  disabled={commentMutation.isPending || !replyText.trim()}
                  data-testid="button-send-admin-reply"
                >
                  {commentMutation.isPending
                    ? t("common.sending", { defaultValue: "Sending…" })
                    : t("admin.send_reply", { defaultValue: "Send Reply" })}
                </Button>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

export default function AdminBugReports() {
  const { t } = useTranslation();
  usePageTitle(t("admin.bug_queue_title", { defaultValue: "Bug Queue — Admin" }));
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [, navigate] = useLocation();
  const [matchedDetail, params] = useRoute("/admin/bug-reports/:id");
  const routeReportId = matchedDetail ? params?.id ?? null : null;

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [severityFilter, setSeverityFilter] = useState("all");
  const [priorityFilter, setPriorityFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [assignedFilter, setAssignedFilter] = useState("all");
  const [countryFilter, setCountryFilter] = useState("all");
  const [sortBy, setSortBy] = useState("last_activity");
  const [page, setPage] = useState(1);
  const limit = 20;

  const queryParams = new URLSearchParams({
    limit: String(limit),
    offset: String((page - 1) * limit),
    sortBy,
    ...(search.trim() ? { search: search.trim() } : {}),
    ...(statusFilter !== "all" ? { status: statusFilter } : {}),
    ...(severityFilter !== "all" ? { severity: severityFilter } : {}),
    ...(priorityFilter !== "all" ? { priority: priorityFilter } : {}),
    ...(categoryFilter !== "all" ? { category: categoryFilter } : {}),
    ...(countryFilter !== "all" ? { country: countryFilter } : {}),
    ...(assignedFilter === "unassigned"
      ? { assignedTo: "unassigned" }
      : assignedFilter === "me" && user?.id
        ? { assignedTo: user.id }
        : {}),
  });

  const { data, isLoading, refetch } = useQuery({
    queryKey: QK.adminBugReports(queryParams.toString()),
    queryFn: () => apiRequest("GET", `/api/admin/bug-reports?${queryParams}`).then((r) => r.json()),
    enabled: !routeReportId,
  });

  const bulkStatusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) =>
      apiRequest("PATCH", `/api/bug-reports/${id}/status`, { status }).then((r) => r.json()),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/bug-reports"] });
      toast({ title: t("common.updated", { defaultValue: "Updated" }) });
    },
    onError: (err: Error) =>
      toast({ variant: "destructive", title: t("common.failed", { defaultValue: "Failed" }), description: err.message }),
  });

  if (routeReportId) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-6">
        <PageBreadcrumbs
          items={[
            { label: t("admin.admin_short", { defaultValue: "Admin" }), href: "/admin" },
            { label: t("admin.bug_queue", { defaultValue: "Bug Queue" }), href: "/admin/bug-reports" },
            { label: `#${routeReportId.slice(0, 8).toUpperCase()}` },
          ]}
        />
        <BugDetailPanel reportId={routeReportId} onClose={() => navigate("/admin/bug-reports")} />
      </div>
    );
  }

  const reports: BugReport[] = data?.reports ?? [];

  return (
    <div className="max-w-7xl mx-auto px-4 py-6">
      <PageBreadcrumbs
        items={[
          { label: t("admin.admin_short", { defaultValue: "Admin" }), href: "/admin" },
          { label: t("admin.bug_queue", { defaultValue: "Bug Queue" }) },
        ]}
      />

      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Bug className="h-6 w-6 text-orange-500" />
            {t("admin.bug_queue", { defaultValue: "Bug Queue" })}
          </h1>
          <p className="text-muted-foreground text-sm mt-1">
            {t("admin.report_count", { count: data?.total ?? 0 })}
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => refetch()} className="gap-2" data-testid="button-refresh-bugs">
          <RefreshCw className="h-4 w-4" /> {t("common.refresh", { defaultValue: "Refresh" })}
        </Button>
      </div>

      {/* Filters */}
      <Card className="mb-4">
        <CardContent className="pt-4">
          <div className="flex flex-wrap gap-2">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="absolute start-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder={t("admin.search_reports", { defaultValue: "Search by ID, title, or reporter…" })}
                className="ps-8 h-9"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                data-testid="input-bug-search"
              />
            </div>

            {[
              {
                value: statusFilter,
                onChange: (v: string) => {
                  setStatusFilter(v);
                  setPage(1);
                },
                placeholder: t("admin.status", { defaultValue: "Status" }),
                options: [
                  { value: "all", label: t("admin.all_statuses", { defaultValue: "All Statuses" }) },
                  { value: "new", label: t("admin.new", { defaultValue: "New" }) },
                  { value: "triaged", label: t("admin.triaged", { defaultValue: "Triaged" }) },
                  { value: "in_progress", label: t("admin.in_progress", { defaultValue: "In Progress" }) },
                  { value: "waiting_for_user", label: t("admin.waiting", { defaultValue: "Waiting" }) },
                  { value: "resolved", label: t("admin.resolved", { defaultValue: "Resolved" }) },
                  { value: "closed", label: t("admin.closed", { defaultValue: "Closed" }) },
                  { value: "duplicate", label: t("admin.duplicate", { defaultValue: "Duplicate" }) },
                  { value: "rejected", label: t("admin.rejected", { defaultValue: "Rejected" }) },
                ],
                testId: "select-filter-status",
              },
              {
                value: severityFilter,
                onChange: (v: string) => {
                  setSeverityFilter(v);
                  setPage(1);
                },
                placeholder: t("admin.severity", { defaultValue: "Severity" }),
                options: [
                  { value: "all", label: t("admin.all_severity", { defaultValue: "All Severity" }) },
                  { value: "low", label: t("admin.low", { defaultValue: "Low" }) },
                  { value: "medium", label: t("admin.medium", { defaultValue: "Medium" }) },
                  { value: "high", label: t("admin.high", { defaultValue: "High" }) },
                  { value: "critical", label: t("admin.critical", { defaultValue: "Critical" }) },
                ],
                testId: "select-filter-severity",
              },
              {
                value: priorityFilter,
                onChange: (v: string) => {
                  setPriorityFilter(v);
                  setPage(1);
                },
                placeholder: t("admin.priority", { defaultValue: "Priority" }),
                options: [
                  { value: "all", label: t("admin.all_priority", { defaultValue: "All Priority" }) },
                  { value: "low", label: t("admin.low", { defaultValue: "Low" }) },
                  { value: "medium", label: t("admin.medium", { defaultValue: "Medium" }) },
                  { value: "high", label: t("admin.high", { defaultValue: "High" }) },
                  { value: "urgent", label: t("admin.urgent", { defaultValue: "Urgent" }) },
                ],
                testId: "select-filter-priority",
              },
              {
                value: categoryFilter,
                onChange: (v: string) => {
                  setCategoryFilter(v);
                  setPage(1);
                },
                placeholder: t("admin.category", { defaultValue: "Category" }),
                options: [
                  { value: "all", label: t("admin.all_categories", { defaultValue: "All Categories" }) },
                  { value: "bug", label: t("admin.bug", { defaultValue: "Bug" }) },
                  { value: "ui_issue", label: t("admin.ui", { defaultValue: "UI" }) },
                  { value: "booking_issue", label: t("admin.booking", { defaultValue: "Booking" }) },
                  { value: "payment_issue", label: t("admin.payment", { defaultValue: "Payment" }) },
                  { value: "account_issue", label: t("admin.account", { defaultValue: "Account" }) },
                  { value: "service_issue", label: t("admin.bug_cat_service_issue", { defaultValue: "Service" }) },
                  { value: "performance_issue", label: t("admin.bug_cat_performance_issue", { defaultValue: "Performance" }) },
                  { value: "feature_request", label: t("admin.feature_request", { defaultValue: "Feature Request" }) },
                  { value: "other", label: t("admin.bug_cat_other", { defaultValue: "Other" }) },
                ],
                testId: "select-filter-category",
              },
              {
                value: assignedFilter,
                onChange: (v: string) => {
                  setAssignedFilter(v);
                  setPage(1);
                },
                placeholder: t("admin.assigned", { defaultValue: "Assignee" }),
                options: [
                  { value: "all", label: "All Assignees" },
                  { value: "unassigned", label: "Unassigned" },
                  { value: "me", label: "Assigned to Me" },
                ],
                testId: "select-filter-assignee",
              },
              {
                value: sortBy,
                onChange: (v: string) => {
                  setSortBy(v);
                  setPage(1);
                },
                placeholder: "Sort",
                options: [
                  { value: "last_activity", label: "Latest Activity" },
                  { value: "newest", label: "Newest" },
                  { value: "oldest", label: "Oldest" },
                  { value: "severity", label: "Highest Severity" },
                  { value: "priority", label: "Highest Priority" },
                ],
                testId: "select-sort-bugs",
              },
              ...(user?.role === "global_admin"
                ? [
                    {
                      value: countryFilter,
                      onChange: (v: string) => {
                        setCountryFilter(v);
                        setPage(1);
                      },
                      placeholder: t("admin.country", { defaultValue: "Country" }),
                      options: [
                        { value: "all", label: t("admin.all_countries", { defaultValue: "All Countries" }) },
                        { value: "HU", label: t("country.hungary", { defaultValue: "Hungary" }) },
                        { value: "IR", label: t("country.iran", { defaultValue: "Iran" }) },
                      ],
                      testId: "select-filter-country",
                    },
                  ]
                : []),
            ].map((f) => (
              <Select key={f.testId} value={f.value} onValueChange={f.onChange}>
                <SelectTrigger className="h-9 w-36" data-testid={f.testId}>
                  <SelectValue placeholder={f.placeholder} />
                </SelectTrigger>
                <SelectContent>
                  {f.options.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Table */}
      {isLoading ? (
        <TableSkeleton rows={8} cols={9} />
      ) : !reports.length ? (
        <EmptyState
          icon={Bug}
          title={t("admin.no_bug_reports", { defaultValue: "No bug reports found" })}
          description={t("admin.no_reports_match", { defaultValue: "No reports match the current filters." })}
        />
      ) : (
        <Card>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-24">{t("admin.id", { defaultValue: "ID" })}</TableHead>
                  <TableHead>{t("admin.reporter", { defaultValue: "Reporter" })}</TableHead>
                  {user?.role === "global_admin" && (
                    <TableHead className="w-16">{t("admin.country", { defaultValue: "Country" })}</TableHead>
                  )}
                  <TableHead className="w-24">{t("admin.category", { defaultValue: "Category" })}</TableHead>
                  <TableHead className="w-24">{t("admin.severity", { defaultValue: "Severity" })}</TableHead>
                  <TableHead className="w-24">{t("admin.status", { defaultValue: "Status" })}</TableHead>
                  <TableHead>{t("admin.assigned", { defaultValue: "Assigned" })}</TableHead>
                  <TableHead className="w-16">{t("admin.replies", { defaultValue: "Replies" })}</TableHead>
                  <TableHead className="w-36">{t("admin.last_activity", { defaultValue: "Last Activity" })}</TableHead>
                  <TableHead className="w-28">{t("admin.actions", { defaultValue: "Actions" })}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {reports.map((r) => (
                  <TableRow
                    key={r.id}
                    className="cursor-pointer hover:bg-muted/50"
                    onClick={() => navigate(`/admin/bug-reports/${r.id}`)}
                    data-testid={`row-bug-${r.id}`}
                  >
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      #{r.id.slice(0, 8).toUpperCase()}
                    </TableCell>
                    <TableCell>
                      <div>
                        <div className="text-sm font-medium truncate max-w-[180px]">{r.reporter_name}</div>
                        <div className="text-xs text-muted-foreground truncate max-w-[220px]">{r.title}</div>
                      </div>
                    </TableCell>
                    {user?.role === "global_admin" && (
                      <TableCell>
                        <Badge variant="outline" className="text-xs">{r.country_code}</Badge>
                      </TableCell>
                    )}
                    <TableCell className="text-xs">
                      {t(`admin.bug_cat_${r.category}`, {
                        defaultValue: CATEGORY_LABELS[r.category] ?? r.category,
                      })}
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={r.severity} domain="bug_severity" />
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={r.status} domain="bug" />
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {r.assignee_name || "—"}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1">
                        <MessageSquare className="h-3 w-3" />
                        {Number(r.comment_count ?? 0)}
                      </span>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {formatDateTime(r.last_activity_at)}
                    </TableCell>
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      <div className="flex gap-1">
                        {r.status === "new" && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2 text-xs"
                            disabled={bulkStatusMutation.isPending}
                            onClick={(e) => {
                              e.stopPropagation();
                              bulkStatusMutation.mutate({ id: r.id, status: "triaged" });
                            }}
                            data-testid={`button-quick-triage-${r.id}`}
                          >
                            {t("admin.triage", { defaultValue: "Triage" })}
                          </Button>
                        )}
                        {!TERMINAL_STATUSES.has(r.status) ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2 text-xs text-green-600"
                            disabled={bulkStatusMutation.isPending}
                            onClick={(e) => {
                              e.stopPropagation();
                              bulkStatusMutation.mutate({ id: r.id, status: "resolved" });
                            }}
                            data-testid={`button-quick-resolve-${r.id}`}
                          >
                            {t("admin.resolve", { defaultValue: "Resolve" })}
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2 text-xs"
                            disabled={bulkStatusMutation.isPending}
                            onClick={(e) => {
                              e.stopPropagation();
                              bulkStatusMutation.mutate({ id: r.id, status: "in_progress" });
                            }}
                            data-testid={`button-quick-reopen-${r.id}`}
                          >
                            {t("admin.reopen", { defaultValue: "Reopen" })}
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </Card>
      )}

      {/* Pagination */}
      {data?.totalPages > 1 && (
        <div className="flex justify-center gap-2 pt-4">
          <Button
            variant="outline"
            size="sm"
            disabled={page === 1}
            onClick={() => setPage((p) => p - 1)}
            data-testid="button-prev-page"
          >
            {t("common.previous", { defaultValue: "Previous" })}
          </Button>
          <span className="flex items-center text-sm text-muted-foreground px-2">
            {t("common.page_of", { defaultValue: "Page {{page}} of {{total}}", page, total: data.totalPages })}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={page >= data.totalPages}
            onClick={() => setPage((p) => p + 1)}
            data-testid="button-next-page"
          >
            {t("common.next", { defaultValue: "Next" })}
          </Button>
        </div>
      )}
    </div>
  );
}
