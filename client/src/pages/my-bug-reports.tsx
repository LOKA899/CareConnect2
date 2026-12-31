import { formatDate, formatDateTime } from "@/lib/datetime";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { QK } from "@/lib/query-keys";
import { useLocation, useRoute } from "wouter";
import {
  Bug,
  Plus,
  ChevronRight,
  Clock,
  MessageSquare,
  ArrowLeft,
  ExternalLink,
  Image as ImageIcon,
  FileText,
  Monitor,
  AlertCircle,
  CheckCircle2,
} from "lucide-react";
import { Header } from "@/components/header";
import { Footer } from "@/components/footer";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/ui/status-badge";
import { EmptyState } from "@/components/ui/empty-state";
import { TableSkeleton } from "@/components/ui/table-skeleton";
import { ReportBugDialog } from "@/components/report-bug-dialog";
import { PageBreadcrumbs } from "@/components/page-breadcrumbs";
import { useAuth } from "@/lib/auth";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { usePageTitle } from "@/hooks/use-page-title";
import { useTranslation } from "react-i18next";

interface BugReport {
  id: string;
  title: string;
  description?: string;
  steps_to_reproduce?: string | null;
  category: string;
  severity: string;
  priority: string;
  status: string;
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
  comment_count?: number | string;
}

interface BugReportComment {
  id: string;
  user_id: string;
  role: string;
  message: string;
  created_at: string;
  author_name: string;
  author_avatar?: string;
}

const CATEGORY_LABELS: Record<string, string> = {
  bug: "Bug / Error",
  ui_issue: "UI Issue",
  booking_issue: "Booking Issue",
  payment_issue: "Payment Issue",
  account_issue: "Account Issue",
  service_issue: "Service Issue",
  performance_issue: "Performance",
  feature_request: "Feature Request",
  other: "Other",
};

function isPdfAttachment(url: string | null | undefined): boolean {
  if (!url) return false;
  return /\.pdf(\?|$)/i.test(url);
}

function ReportCard({ report, onClick }: { report: BugReport; onClick: () => void }) {
  const commentCount = Number(report.comment_count ?? 0);
  return (
    <div
      className="p-4 border rounded-lg cursor-pointer hover:border-primary/40 hover:bg-muted/30 transition-all group"
      onClick={onClick}
      data-testid={`card-bug-report-${report.id}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-1 flex-wrap">
            <span className="text-xs font-mono text-muted-foreground">#{report.id.slice(0, 8).toUpperCase()}</span>
            <StatusBadge status={report.status} domain="bug" />
            <StatusBadge status={report.severity} domain="bug_severity" />
          </div>
          <h3 className="font-medium text-sm truncate">{report.title}</h3>
          <div className="flex items-center gap-3 mt-1 text-xs text-muted-foreground flex-wrap">
            <span>{CATEGORY_LABELS[report.category] ?? report.category}</span>
            <span className="flex items-center gap-1">
              <Clock className="h-3 w-3" />
              {formatDate(report.created_at)}
            </span>
            {commentCount > 0 && (
              <span className="flex items-center gap-1">
                <MessageSquare className="h-3 w-3" />
                {commentCount}
              </span>
            )}
          </div>
        </div>
        <ChevronRight className="h-4 w-4 text-muted-foreground group-hover:text-primary transition-colors shrink-0 mt-1 rtl:rotate-180" />
      </div>
    </div>
  );
}

function ReportDetail({ reportId, onBack }: { reportId: string; onBack: () => void }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [replyText, setReplyText] = useState("");
  const [isReplying, setIsReplying] = useState(false);
  const [screenshotFailed, setScreenshotFailed] = useState(false);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: QK.bugReport(reportId),
    queryFn: () => apiRequest("GET", `/api/bug-reports/${reportId}`).then((r) => r.json()),
  });

  const handleReply = async () => {
    const message = replyText.trim();
    if (!message) return;
    setIsReplying(true);
    try {
      await apiRequest("POST", `/api/bug-reports/${reportId}/comments`, { message });
      setReplyText("");
      await refetch();
      queryClient.invalidateQueries({ queryKey: ["/api/bug-reports/my"] });
      toast({
        title: t("public_pages.reports_reply_sent", { defaultValue: "Reply sent" }),
        description: t("public_pages.reports_reply_sent_desc", { defaultValue: "Support has been notified of your reply." }),
      });
    } catch (err) {
      toast({
        variant: "destructive",
        title: t("common.failed", { defaultValue: "Failed" }),
        description: err instanceof Error ? err.message : t("public_pages.reports_reply_failed", { defaultValue: "Could not send reply." }),
      });
    } finally {
      setIsReplying(false);
    }
  };

  if (isLoading) return <TableSkeleton rows={6} cols={1} />;

  const report = data?.report as BugReport | undefined;
  const comments = (data?.comments ?? []) as BugReportComment[];

  if (error || !report) {
    return (
      <div className="space-y-4">
        <Button variant="ghost" size="sm" onClick={onBack} className="gap-1 -ms-2">
          <ArrowLeft className="h-4 w-4 me-1 rtl:rotate-180" /> {t("public_pages.reports_back")}
        </Button>
        <EmptyState
          icon={Bug}
          title={t("public_pages.reports_not_found", { defaultValue: "Report not found" })}
          description={
            error instanceof Error
              ? error.message
              : t("public_pages.reports_not_found_desc", { defaultValue: "We could not find this bug report." })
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

  return (
    <div className="space-y-4">
      <Button variant="ghost" size="sm" onClick={onBack} className="gap-1 -ms-2">
        <ArrowLeft className="h-4 w-4 me-1 rtl:rotate-180" /> {t("public_pages.reports_back")}
      </Button>

      {report.status === "waiting_for_user" && (
        <div className="p-3 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-lg flex items-start gap-2.5 text-sm">
          <AlertCircle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <p className="text-amber-800 dark:text-amber-200">
            {t("public_pages.reports_waiting_hint", {
              defaultValue: "Support is waiting for your reply. Please add any requested details below.",
            })}
          </p>
        </div>
      )}

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-start justify-between gap-2 flex-wrap">
            <div className="min-w-0">
              <span className="text-xs font-mono text-muted-foreground block mb-1">
                #{report.id.slice(0, 8).toUpperCase()}
              </span>
              <CardTitle className="text-lg">{report.title}</CardTitle>
            </div>
            <StatusBadge status={report.status} domain="bug" />
          </div>
          <div className="flex flex-wrap gap-2 mt-2">
            <StatusBadge status={report.severity} domain="bug_severity" />
            <StatusBadge status={report.priority} domain="bug_priority" />
            <Badge variant="outline" className="text-xs">
              {CATEGORY_LABELS[report.category] ?? report.category}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-muted-foreground border-b pb-3">
            <div>
              <span className="font-medium">{t("public_pages.reports_submitted")}:</span>{" "}
              {formatDateTime(report.created_at)}
            </div>
            <div>
              <span className="font-medium">{t("public_pages.reports_last_activity", { defaultValue: "Last activity" })}:</span>{" "}
              {formatDateTime(report.last_activity_at)}
            </div>
            {report.resolved_at && (
              <div className="text-green-700 dark:text-green-400">
                <span className="font-medium">{t("public_pages.reports_resolved_at", { defaultValue: "Resolved" })}:</span>{" "}
                {formatDateTime(report.resolved_at)}
              </div>
            )}
            {report.closed_at && (
              <div>
                <span className="font-medium">{t("public_pages.reports_closed_at", { defaultValue: "Closed" })}:</span>{" "}
                {formatDateTime(report.closed_at)}
              </div>
            )}
          </div>

          {report.resolution_notes && (
            <div className="p-3 bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800 rounded-lg">
              <p className="text-xs font-medium text-green-700 dark:text-green-400 mb-1 flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5" />
                {t("public_pages.reports_resolution")}
              </p>
              <p className="text-sm text-green-800 dark:text-green-300 whitespace-pre-wrap break-words">
                {report.resolution_notes}
              </p>
            </div>
          )}

          {report.description && (
            <div>
              <p className="text-xs font-medium text-muted-foreground mb-1">
                {t("public_pages.reports_description", { defaultValue: "Description" })}
              </p>
              <div className="p-3 bg-muted/40 rounded-lg text-sm whitespace-pre-wrap break-words">
                {report.description}
              </div>
            </div>
          )}

          {report.steps_to_reproduce && (
            <div>
              <p className="text-xs font-medium text-muted-foreground mb-1">
                {t("public_pages.reports_steps", { defaultValue: "Steps to reproduce" })}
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
                  {t("public_pages.reports_attachment", { defaultValue: "Attachment" })}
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
                    alt="Bug report screenshot"
                    className="max-h-80 w-auto rounded-lg border object-contain bg-muted/20"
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
                {t("public_pages.reports_diagnostics", { defaultValue: "Diagnostics" })}
              </p>
              <div className="p-3 bg-muted/40 rounded-lg text-xs space-y-1 font-mono break-all">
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
                {report.correlation_id && (
                  <div>
                    <span className="text-muted-foreground font-sans font-medium me-1.5">Ref:</span>
                    {report.correlation_id}
                  </div>
                )}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Comments thread */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <MessageSquare className="h-4 w-4" />
            {t("public_pages.reports_conversation", { defaultValue: "Conversation ({{count}})", count: comments.length })}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {comments.length === 0 && (
            <p className="text-sm text-muted-foreground text-center py-4">{t("public_pages.reports_no_messages")}</p>
          )}
          {comments.map((c) => {
            const isMe = c.user_id === user?.id;
            return (
              <div key={c.id} className={`flex gap-3 ${isMe ? "flex-row-reverse" : ""}`} data-testid={`comment-bug-${c.id}`}>
                <div className="h-8 w-8 rounded-full bg-muted flex items-center justify-center text-xs font-medium shrink-0">
                  {(c.author_name ?? "?")[0].toUpperCase()}
                </div>
                <div className={`flex-1 max-w-[80%] ${isMe ? "items-end" : "items-start"} flex flex-col`}>
                  <div className={`text-xs text-muted-foreground mb-1 ${isMe ? "text-right" : ""}`}>
                    {isMe ? t("public_pages.reports_you") : c.author_name} · {c.role}
                  </div>
                  <div className={`p-3 rounded-lg text-sm whitespace-pre-wrap break-words ${isMe ? "bg-primary text-primary-foreground" : "bg-muted"}`}>
                    {c.message}
                  </div>
                  <div className="text-xs text-muted-foreground mt-1">{formatDateTime(c.created_at)}</div>
                </div>
              </div>
            );
          })}

          {/* Reply box — only for non-closed/rejected reports */}
          {!["closed", "duplicate", "rejected"].includes(report.status) && (
            <div className="pt-3 border-t space-y-2">
              <textarea
                className="w-full border rounded-lg p-3 text-sm resize-none min-h-[80px] bg-background"
                placeholder={t("public_pages.reports_reply_placeholder")}
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
                data-testid="textarea-bug-reply"
              />
              <Button
                size="sm"
                onClick={handleReply}
                disabled={isReplying || !replyText.trim()}
                data-testid="button-send-bug-reply"
              >
                {isReplying ? t("public_pages.reports_sending") : t("public_pages.reports_send_reply")}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export default function MyBugReports() {
  const { t } = useTranslation();
  usePageTitle(t("public_pages.reports_title"));
  const [, navigate] = useLocation();
  const [matchedDetail, params] = useRoute("/my-reports/:id");
  const routeReportId = matchedDetail ? params?.id ?? null : null;
  const [reportOpen, setReportOpen] = useState(false);
  const [page, setPage] = useState(1);
  const limit = 20;

  const { data, isLoading } = useQuery({
    queryKey: QK.myBugReportsPaged(page),
    queryFn: () =>
      apiRequest("GET", `/api/bug-reports/my?limit=${limit}&offset=${(page - 1) * limit}`).then((r) => r.json()),
    enabled: !routeReportId,
  });

  if (routeReportId) {
    return (
      <div className="min-h-screen flex flex-col">
        <Header />
        <main className="flex-1">
          <div className="max-w-2xl mx-auto px-4 py-6">
            <PageBreadcrumbs
              items={[
                { label: t("public_pages.reports_title"), href: "/my-reports" },
                { label: `#${routeReportId.slice(0, 8).toUpperCase()}` },
              ]}
            />
            <ReportDetail reportId={routeReportId} onBack={() => navigate("/my-reports")} />
          </div>
        </main>
        <Footer />
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      <main className="flex-1">
        <div className="max-w-2xl mx-auto px-4 py-6">
          <PageBreadcrumbs items={[{ label: t("public_pages.reports_title") }]} />

          <div className="flex items-center justify-between mb-6">
            <div>
              <h1 className="text-2xl font-bold">{t("public_pages.reports_title")}</h1>
              <p className="text-muted-foreground text-sm mt-1">{t("public_pages.reports_desc")}</p>
            </div>
            <Button onClick={() => setReportOpen(true)} size="sm" className="gap-2" data-testid="button-new-bug-report">
              <Plus className="h-4 w-4" /> {t("public_pages.reports_new")}
            </Button>
          </div>

          {isLoading ? (
            <TableSkeleton rows={5} cols={1} />
          ) : !data?.reports?.length ? (
            <EmptyState
              icon={Bug}
              title={t("public_pages.reports_empty")}
              description={t("public_pages.reports_empty_desc")}
              action={{ label: t("public_pages.reports_report_problem"), onClick: () => setReportOpen(true) }}
            />
          ) : (
            <div className="space-y-3">
              {data.reports.map((r: BugReport) => (
                <ReportCard key={r.id} report={r} onClick={() => navigate(`/my-reports/${r.id}`)} />
              ))}

              {data.totalPages > 1 && (
                <div className="flex justify-center gap-2 pt-4">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page === 1}
                    onClick={() => setPage((p) => p - 1)}
                    data-testid="button-prev-page"
                  >
                    {t("public_pages.reports_previous")}
                  </Button>
                  <span className="flex items-center text-sm text-muted-foreground px-2">
                    {t("public_pages.reports_page_of", { page, total: data.totalPages })}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page >= data.totalPages}
                    onClick={() => setPage((p) => p + 1)}
                    data-testid="button-next-page"
                  >
                    {t("public_pages.reports_next")}
                  </Button>
                </div>
              )}
            </div>
          )}

          <ReportBugDialog open={reportOpen} onOpenChange={setReportOpen} />
        </div>
      </main>
      <Footer />
    </div>
  );
}
