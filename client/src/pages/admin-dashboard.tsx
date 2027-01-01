import { useState, useEffect, useMemo, lazy, Suspense } from "react";
import { cn } from "@/lib/utils";
import { PanelErrorBoundary } from "@/components/global-error-boundary";
import { useQuery } from "@tanstack/react-query";
import { QK } from "@/lib/query-keys";
import { useTranslation } from "react-i18next";
import { Header } from "@/components/header";
import { Footer } from "@/components/footer";
import { PageBreadcrumbs } from "@/components/page-breadcrumbs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/lib/auth";
import { isAdminRole } from "@/lib/roles";
import PackageManagement from "@/components/admin/package-management";
import AdminAccessPanel from "@/components/admin/admin-access-panel";
import { ProviderOperationsConsole } from "@/components/admin/provider-operations-console";
import { ClientOperationsConsole } from "@/components/admin/client-operations-console";
import { AdminNotificationCenter } from "@/components/admin/admin-notification-center";
import { DocumentQueue } from "@/components/admin/document-queue";
import { DocumentExpiryMonitor } from "@/components/admin/document-expiry-monitor";
import { ProviderReviewQueue } from "@/components/admin/ProviderReviewQueue";
import { ServiceCatalogHierarchy } from "@/components/service-catalog-hierarchy";
import { useLocation } from "wouter";
import type { ProviderWithUser } from "@shared/schema";
import {
  Shield, ShieldCheck, Users, Building, Calendar, FileText, Settings, MessageSquare,
  Activity, BarChart3, Tag, DollarSign, ListTree, UserCheck,
  Wallet as WalletIcon, Banknote, Gift, TrendingUp, Lock,
  Globe, Percent, Clock, ChevronRight, Wallet, Zap, BookOpen, MapPin, Layers,
  AlertTriangle, CreditCard, Database, Sprout, RotateCcw,
  Star, Palette, Bot,
  PanelLeftClose, PanelLeftOpen, Menu, X, Scale, Share2,
} from "lucide-react";
const AdminAgentConsole = lazy(() =>
  import("@/components/admin/admin-agent-console").then((m) => ({ default: m.AdminAgentConsole })),
);
const AdminDisputesPanel = lazy(() =>
  import("@/components/admin/dashboard/admin-disputes").then((m) => ({ default: m.AdminDisputesPanel })),
);
const AdminReferralsPanel = lazy(() =>
  import("@/components/admin/dashboard/admin-referrals").then((m) => ({ default: m.AdminReferralsPanel })),
);
import { RefundManagementPanel, RefundRulesPanel } from "@/components/admin/refund-management";
import { RevenueBillingCenter } from "@/components/admin/dashboard/revenue-billing-center";
import { DatabaseHealthPanel } from "@/components/admin/dashboard/database-health-panel";
import { SystemBreaker } from "@/components/admin/SystemBreaker";
import { LedgerOverrides } from "@/components/admin/LedgerOverrides";
import AdminAuditLogs from "@/components/admin/AdminAuditLogs";
import { EnvironmentManagementConsole } from "@/components/admin/dashboard/EnvironmentManagementConsole";
import { LegalCompliancePanel } from "@/components/admin/dashboard/legal-compliance-panel";
import { FinancialAlertsPanel } from "@/components/admin/dashboard/financial-alerts-panel";

// ── Extracted panel components ────────────────────────────────────────────────
import { PaymentProvidersPanel } from "@/components/admin/dashboard/payment-providers-panel";
import { ServicePendingChangesPanel } from "@/components/admin/dashboard/service-pending-changes";
import { CurrencyRatesPanel } from "@/components/admin/dashboard/currency-rates-panel";
import { useDashboardSidebar } from "@/hooks/use-dashboard-sidebar";

// ── Lazy-loaded heavy panels ──────────────────────────────────────────────────
const BookingsManagementComponent = lazy(() =>
  import("@/components/admin/dashboard/bookings-management").then(m => ({ default: m.BookingsManagementComponent }))
);
import { AdminReportingCenter } from "@/components/admin/dashboard/admin-reporting-center";
const MigrationHistory = lazy(() =>
  import("@/components/admin/dashboard/migration-history").then(m => ({ default: m.MigrationHistory }))
);
const InvoiceManagement = lazy(() =>
  import("@/components/admin/dashboard/invoice-management").then(m => ({ default: m.InvoiceManagement }))
);
const SupportTickets = lazy(() =>
  import("@/components/admin/dashboard/support-tickets").then(m => ({ default: m.SupportTickets }))
);
const PromoCodeManagement = lazy(() =>
  import("@/components/admin/dashboard/promo-code-management").then(m => ({ default: m.PromoCodeManagement }))
);
const AdminCalendarView = lazy(() =>
  import("@/components/admin/dashboard/admin-calendar-view").then(m => ({ default: m.AdminCalendarView }))
);
const AdminStaffOverview = lazy(() =>
  import("@/components/admin/dashboard/admin-staff-overview").then(m => ({ default: m.AdminStaffOverview }))
);
const AdminWallets = lazy(() =>
  import("@/components/admin/dashboard/admin-wallets").then(m => ({ default: m.AdminWallets }))
);
const AdminPayoutsPanel = lazy(() =>
  import("@/components/admin/dashboard/admin-payouts").then(m => ({ default: m.AdminPayoutsPanel }))
);
const AdminBankAccountsPanel = lazy(() =>
  import("@/components/admin/dashboard/admin-bank-accounts").then(m => ({ default: m.AdminBankAccountsPanel }))
);
const AdminProviderWalletsPanel = lazy(() =>
  import("@/components/admin/dashboard/admin-provider-wallets").then(m => ({ default: m.AdminProviderWalletsPanel }))
);
const CashFeeSettlementsPanel = lazy(() =>
  import("@/components/admin/dashboard/cash-fee-settlements").then(m => ({ default: m.CashFeeSettlementsPanel }))
);
const AdminCategoryRequests = lazy(() =>
  import("@/components/admin/dashboard/admin-category-requests").then(m => ({ default: m.AdminCategoryRequests }))
);
const ProviderFinancialReports = lazy(() => import("@/components/admin/provider-financial-reports"));
const MonitoringPanel = lazy(() => import("@/components/admin/monitoring-panel"));
const RbacPermissionsMatrix = lazy(() => import("@/components/admin/rbac-permissions-matrix"));
const AdminMfaPanel = lazy(() => import("@/components/admin/AdminMfaPanel"));
const ReviewModerationPanel = lazy(() => import("@/components/admin/dashboard/review-moderation"));
const PlatformRevenueReport = lazy(() => import("@/components/admin/dashboard/platform-revenue-report"));
const CustomReportsBuilder = lazy(() =>
  import("@/components/admin/dashboard/custom-reports-builder").then(m => ({ default: m.CustomReportsBuilder }))
);
const BrandingSettingsPanel = lazy(() =>
  import("@/components/admin/dashboard/branding-settings-panel").then(m => ({ default: m.BrandingSettingsPanel }))
);
const ExternalServicesPanel = lazy(() =>
  import("@/components/admin/dashboard/external-services-panel").then(m => ({ default: m.ExternalServicesPanel }))
);
const MessagingRulesPanel = lazy(() =>
  import("@/components/admin/dashboard/messaging-rules-panel").then(m => ({ default: m.MessagingRulesPanel }))
);

// ── Suspense fallback ─────────────────────────────────────────────────────────
function PanelSkeleton() {
  return (
    <div className="space-y-3 p-1" aria-busy="true" aria-label={useTranslation().t("common.loading")}>
      <div className="h-8 rounded-lg bg-muted animate-pulse w-1/3" />
      <div className="h-4 rounded bg-muted animate-pulse w-2/3" />
      <div className="h-48 rounded-xl bg-muted animate-pulse" />
    </div>
  );
}

// ── Provider Review wrapper (includes Docs Approval as inner tab) ─────────────
function ProviderReviewPanel({ onSelectProvider }: { onSelectProvider: (id: string) => void }) {
  const { t } = useTranslation();
  const [innerTab, setInnerTab] = useState<"review" | "docs">("review");
  return (
    <div className="space-y-4">
      <div className="flex gap-2 border-b border-border pb-0">
        <button
          onClick={() => setInnerTab("review")}
          className={cn(
            "px-4 py-2.5 text-sm font-medium border-b-2 transition-colors -mb-px",
            innerTab === "review"
              ? "border-primary text-primary"
              : "border-transparent text-muted-foreground hover:text-foreground"
          )}
          data-testid="tab-provider-review"
        >
          {t("admin.provider_review", "Provider Review")}
        </button>
        <button
          onClick={() => setInnerTab("docs")}
          className={cn(
            "px-4 py-2.5 text-sm font-medium border-b-2 transition-colors -mb-px",
            innerTab === "docs"
              ? "border-primary text-primary"
              : "border-transparent text-muted-foreground hover:text-foreground"
          )}
          data-testid="tab-docs-approval"
        >
          {t("admin.docs_approval", "Docs Approval")}
        </button>
      </div>
      {innerTab === "review" && <ProviderReviewQueue />}
      {innerTab === "docs" && <DocumentQueue onSelectProvider={onSelectProvider} />}
    </div>
  );
}

// ── Nav groups definition ─────────────────────────────────────────────────────
type NavItem = { value: string; label: string; icon: React.ElementType; badge?: number };
type NavGroup = { label: string; icon: React.ElementType; items: NavItem[] };

function buildNavGroups(
  isGlobalAdmin: boolean,
  t: (k: string, d?: string) => string,
  badges: Record<string, number> = {}
): NavGroup[] {
  const b = (key: string) => (badges[key] && badges[key] > 0 ? badges[key] : undefined);
  return [
    {
      label: t("admin.nav_overview", "Overview"),
      icon: BarChart3,
      items: [
        { value: "ai-agent", label: t("ai_chat.admin_agent_badge", "AI Agent"), icon: Bot, badge: b("ai-agent") },
        { value: "reports", label: t("admin.reports", "Reports"), icon: BarChart3, badge: b("reports") },
        { value: "custom-reports", label: t("admin.custom_reports", "Custom Reports"), icon: FileText, badge: b("custom-reports") },
        { value: "monitoring", label: t("admin.tab_monitoring", "Monitoring"), icon: Activity, badge: b("monitoring") },
        { value: "db-health", label: t("admin.db_health", "DB Health"), icon: Database, badge: b("db-health") },
      ],
    },
    {
      label: t("admin.nav_people", "People"),
      icon: Users,
      items: [
        { value: "providers", label: t("admin.providers", "Providers"), icon: Building, badge: b("providers") },
        { value: "doc-expiry", label: t("admin.expiry_monitor", "Expiry Monitor"), icon: AlertTriangle, badge: b("doc-expiry") },
        { value: "verification-queue", label: t("admin.provider_review", "Provider Review"), icon: UserCheck, badge: b("verification-queue") },
        { value: "review-moderation", label: t("admin.patient_reviews", "Member Reviews"), icon: Star, badge: b("review-moderation") },
        { value: "users", label: t("admin.clients", "Members"), icon: Users, badge: b("users") },
        { value: "staff", label: t("admin.staff", "Staff"), icon: UserCheck, badge: b("staff") },
        { value: "category-requests", label: t("admin.nav_category_requests", "Category Requests"), icon: Layers, badge: b("category-requests") },
      ],
    },
    {
      label: t("admin.nav_operations", "Operations"),
      icon: Calendar,
      items: [
        { value: "bookings", label: t("admin.bookings", "Bookings"), icon: Calendar, badge: b("bookings") },
        { value: "calendar", label: t("admin.nav_calendar", "Calendar"), icon: Calendar, badge: b("calendar") },
        { value: "support", label: t("admin.support_tickets", "Support"), icon: MessageSquare, badge: b("support") },
        { value: "disputes", label: t("admin.disputes", "Disputes"), icon: Scale, badge: b("disputes") },
        { value: "referrals", label: t("admin.referrals", "Referrals"), icon: Share2, badge: b("referrals") },
      ],
    },
    {
      label: t("admin.nav_finance", "Finance"),
      icon: DollarSign,
      items: [
        { value: "financial-alerts", label: t("admin.financial_alerts", "Financial Alerts"), icon: AlertTriangle, badge: b("financial-alerts") },
        { value: "wallets", label: t("admin.wallets", "Wallets"), icon: WalletIcon, badge: b("wallets") },
        { value: "payouts", label: t("admin.nav_payouts", "Payouts"), icon: Banknote, badge: b("payouts") },
        { value: "bank-accounts", label: t("admin.nav_bank_accounts", "Bank Accounts"), icon: Building, badge: b("bank-accounts") },
        { value: "provider-wallets", label: t("admin.nav_provider_wallets", "Provider Wallets"), icon: Wallet, badge: b("provider-wallets") },
        { value: "invoices", label: t("admin.invoices", "Invoices"), icon: FileText, badge: b("invoices") },
        { value: "financial-reports", label: t("admin.nav_provider_financials", "Provider Financials"), icon: BarChart3, badge: b("financial-reports") },
        { value: "platform-revenue", label: t("admin.platform_revenue", "Platform Revenue"), icon: Percent, badge: b("platform-revenue") },
        { value: "cash-fee-settlements", label: t("admin.cash_fee_settlements", "Cash Fee Settlements"), icon: Banknote, badge: b("cash-fee-settlements") },
        { value: "ledger-overrides", label: t("admin.ledger_overrides", "Ledger Overrides"), icon: BookOpen, badge: b("ledger-overrides") },
        { value: "refunds", label: t("admin.refunds", "Refunds"), icon: RotateCcw, badge: b("refunds") },
      ],
    },
    {
      label: t("admin.nav_revenue_billing", "Revenue & Billing"),
      icon: Layers,
      items: [
        { value: "revenue-billing", label: t("admin.revenue_billing_center", "Revenue & Billing Center"), icon: DollarSign, badge: b("revenue-billing") },
        { value: "promos", label: t("admin.promo_codes", "Promo Codes"), icon: Tag, badge: b("promos") },
        { value: "packages", label: t("admin.packages", "Packages"), icon: Gift, badge: b("packages") },
        { value: "payment-providers", label: t("admin.payment_providers", "Payment Providers"), icon: CreditCard, badge: b("payment-providers") },
        { value: "currency-rates", label: t("admin.exchange_rates", "Exchange Rates"), icon: TrendingUp, badge: b("currency-rates") },
      ],
    },
    {
      label: t("admin.nav_catalog", "Catalog"),
      icon: ListTree,
      items: [
        { value: "catalog", label: t("admin.service_catalog", "Provider Types & Catalog"), icon: ListTree, badge: b("catalog") },
        { value: "service-requests", label: t("admin.service_requests_nav", "Service Requests"), icon: ListTree, badge: b("service-requests") },
      ],
    },
    {
      label: t("admin.nav_config", "Config"),
      icon: Settings,
      items: [
        { value: "branding", label: t("admin.site_branding", "Site Branding"), icon: Palette, badge: b("branding") },
        { value: "messaging-rules", label: t("admin.messaging_rules", "SMS & WhatsApp"), icon: MessageSquare, badge: b("messaging-rules") },
        { value: "legal-compliance", label: t("admin.legal_compliance", "Legal & Compliance"), icon: BookOpen, badge: b("legal-compliance") },
        { value: "circuit-breaker", label: t("admin.circuit_breaker", "Circuit Breaker"), icon: Zap, badge: b("circuit-breaker") },
        { value: "admin-access", label: t("admin.admin_access", "Admin Access"), icon: Shield, badge: b("admin-access") },
        { value: "security-mfa", label: t("admin_mfa.nav_label", "Security & MFA"), icon: ShieldCheck, badge: b("security-mfa") },
        { value: "rbac-matrix", label: t("admin.tab_permissions", "Permissions"), icon: Lock, badge: b("rbac-matrix") },
        { value: "integrations", label: t("admin.external_services", "External Services"), icon: Globe, badge: b("integrations") },
        { value: "audit-enhanced", label: t("admin.audit_logs", "Audit Logs"), icon: Activity, badge: b("audit-enhanced") },
        ...(isGlobalAdmin ? [{ value: "migrations", label: t("admin.migrations_tab", "Migrations"), icon: Globe, badge: b("migrations") }] : []),
      ],
    },
    ...(isGlobalAdmin ? [{
      label: t("admin.nav_development", "Development"),
      icon: Database,
      items: [
        { value: "env-management", label: t("admin.environment_management", "Environment Management"), icon: Database, badge: b("env-management") },
      ],
    }] : []),
  ];
}

// ── Main export ───────────────────────────────────────────────────────────────
export default function AdminDashboard() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { toast } = useToast();
  const [, navigate] = useLocation();
  const initialTab = (() => {
    try {
      const p = new URLSearchParams(window.location.search);
      return p.get("tab") ?? "reports";
    } catch {
      return "reports";
    }
  })();
  const [activeTab, setActiveTab] = useState(initialTab);
  const { collapsed: sidebarCollapsed, toggle: toggleSidebar } = useDashboardSidebar("admin");
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [jumpToProviderId, setJumpToProviderId] = useState<string | null>(null);
  const [jumpToProviderTab, setJumpToProviderTab] = useState<string | null>(null);
  const isGlobalAdmin = user?.role === "global_admin";

  const openProvider = (id: string, tab?: string) => {
    setJumpToProviderId(id);
    setJumpToProviderTab(tab || "overview");
    setActiveTab("providers");
  };

  const { data: _providersPage } = useQuery<{ providers: ProviderWithUser[] }>({
    queryKey: QK.providers(),
  });
  const providers = _providersPage?.providers ?? [];

  const { data: financialHealth } = useQuery<{
    alerts: { unresolved: number; bySeverity: { severity: string; count: number }[] };
  }>({
    queryKey: QK.adminFinancialHealth(),
    refetchInterval: 120_000,
  });
  const unresolvedAlerts = financialHealth?.alerts.unresolved ?? 0;

  const { data: adminDisputes = [] } = useQuery<any[]>({
    queryKey: ["/api/admin/disputes"],
    refetchInterval: 60_000,
  });
  const openDisputeCount = useMemo(
    () => adminDisputes.filter((d) => ["open", "under_review"].includes(d.status)).length,
    [adminDisputes]
  );

  const { data: navBadgesData } = useQuery<{ badges: Record<string, number> }>({
    queryKey: ["/api/admin/nav-badges"],
    enabled: isAdminRole(user?.role),
    refetchInterval: 60_000,
    staleTime: 30_000,
  });

  const navBadges = useMemo(() => {
    const raw = navBadgesData?.badges ?? {};
    return {
      ...raw,
      "financial-alerts": Math.max(raw["financial-alerts"] ?? 0, unresolvedAlerts),
      disputes: Math.max(raw["disputes"] ?? 0, openDisputeCount),
    };
  }, [navBadgesData, unresolvedAlerts, openDisputeCount]);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const navGroups = buildNavGroups(isGlobalAdmin, t as any, navBadges);

  if (!isAdminRole(user?.role)) {
    return (
      <div className="min-h-screen flex flex-col">
        <Header />
        <main className="flex-1 flex items-center justify-center">
          <Card className="max-w-md w-full mx-4">
            <CardHeader className="text-center">
              <Shield className="h-12 w-12 mx-auto text-muted-foreground mb-4" />
              <CardTitle>{t("admin.admin_access_required")}</CardTitle>
              <CardDescription>
                {t("admin.no_permission")}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Button onClick={() => navigate("/")} className="w-full" data-testid="button-go-home">
                {t("admin.go_home")}
              </Button>
            </CardContent>
          </Card>
        </main>
        <Footer />
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      <PageBreadcrumbs items={[{ label: t("admin.dashboard") }]} />
        <main className="container max-w-[1800px] flex-1 mx-auto px-4 py-8 overflow-x-hidden w-full">
        {/* ── Header row ── */}
        <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-3xl font-bold flex items-center gap-2" data-testid="text-admin-title">
              <Shield className="h-8 w-8" />
              {t("admin.dashboard")}
            </h1>
            <p className="text-muted-foreground">{t("admin.bookings_management")}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => navigate("/admin/stale-bookings")}
              data-testid="link-stale-bookings"
            >
              <Clock className="h-4 w-4 me-1.5" />
              {t("admin.stale_bookings", "Stale bookings")}
            </Button>
            {isAdminRole(user?.role) && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => navigate("/admin/users")}
                data-testid="link-admin-users"
              >
                <Users className="h-4 w-4 me-1.5" />
                {t("admin.manage_admins", "Manage Admins")}
              </Button>
            )}
            <AdminNotificationCenter
              onSelectProvider={(id, tab) => openProvider(id, tab)}
              onOpenDocQueue={() => setActiveTab("verification-queue")}
              onNavigate={setActiveTab}
            />
          </div>
        </div>

        {/* ── Priority queue banner ── */}
        {(() => {
          const pendingProviders = (providers ?? []).filter((p: any) => p.status === "pending");
          const criticalAlerts = financialHealth?.alerts.bySeverity.find(s => s.severity === "critical")?.count ?? 0;
          const items = [
            { label: t("admin.open_disputes_alert", "Open patient disputes"), count: openDisputeCount, tab: "disputes", color: "amber" },
            { label: t("admin.providers_pending_verification", "Providers pending verification"), count: pendingProviders.length, tab: "providers", color: "amber" },
            { label: t("admin.critical_financial_alerts", "Critical financial alerts"), count: criticalAlerts, tab: "financial-alerts", color: "red" },
          ].filter(i => i.count > 0);
          if (items.length === 0) return null;
          return (
            <div className="mb-4 flex flex-wrap gap-3" data-testid="admin-priority-queue">
              <p className="w-full text-xs font-medium text-muted-foreground uppercase tracking-wider mb-1">{t("admin.priority_queue", "Priority Queue")}</p>
              {items.map((item) => (
                <button
                  key={item.tab}
                  onClick={() => setActiveTab(item.tab)}
                  data-testid={`priority-${item.tab}`}
                  className={cn(
                    "inline-flex items-center gap-2 rounded-lg border px-4 py-2.5 text-sm font-medium transition-colors",
                    item.color === "red"
                      ? "border-red-300/50 bg-red-50 text-red-800 hover:bg-red-100 dark:border-red-700/40 dark:bg-red-900/10 dark:text-red-300 dark:hover:bg-red-900/20"
                      : "border-amber-300/50 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-700/40 dark:bg-amber-900/10 dark:text-amber-300 dark:hover:bg-amber-900/20"
                  )}
                >
                  <span className={cn(
                    "inline-flex items-center justify-center h-6 w-6 rounded-full text-xs font-bold",
                    item.color === "red"
                      ? "bg-red-200/80 dark:bg-red-800/50"
                      : "bg-amber-200/80 dark:bg-amber-800/50"
                  )}>
                    {item.count}
                  </span>
                  {item.label}
                  <ChevronRight className="h-3.5 w-3.5 opacity-60" />
                </button>
              ))}
            </div>
          );
        })()}

        {/* ── Main layout: sidebar + content ── */}
         <div className="flex items-start gap-6">

          {/* ── Desktop sidebar nav ── */}
           <aside className={`hidden lg:flex flex-col flex-shrink-0 sticky top-20 self-start gap-5 max-h-[calc(100vh-8rem)] overflow-y-auto pb-4 transition-[width] duration-200 ${sidebarCollapsed ? "w-16" : "w-48 xl:w-52"} pe-1`}>
            <div className={`flex items-center ${sidebarCollapsed ? "justify-center" : "justify-end"}`}>
              <button
                type="button"
                onClick={toggleSidebar}
                className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
                aria-label={sidebarCollapsed ? t("admin.expand_sidebar", "Expand navigation") : t("admin.collapse_sidebar", "Collapse navigation")}
                title={sidebarCollapsed ? t("admin.expand_sidebar", "Expand navigation") : t("admin.collapse_sidebar", "Collapse navigation")}
                data-testid="button-toggle-admin-sidebar"
              >
                {sidebarCollapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
              </button>
            </div>
            {navGroups.map(group => (
              <div key={group.items[0]?.value ?? group.label}>
                {!sidebarCollapsed && <p className="text-[10px] font-bold text-muted-foreground/50 uppercase tracking-widest px-2.5 mb-1.5">{group.label}</p>}
                <div className="space-y-0.5">
                  {group.items.map(item => (
                    <button
                      key={item.value}
                      onClick={() => setActiveTab(item.value)}
                      data-testid={`sidenav-${item.value}`}
                      title={sidebarCollapsed ? item.label : undefined}
                      className={cn(
                        "relative w-full flex items-center rounded-md text-sm transition-colors text-start",
                        sidebarCollapsed ? "justify-center px-2 py-2" : "gap-2.5 px-2.5 py-1.5",
                        activeTab === item.value
                          ? "bg-primary text-primary-foreground font-medium"
                          : "text-muted-foreground hover:text-foreground hover:bg-accent"
                      )}
                    >
                      <item.icon className="h-3.5 w-3.5 flex-shrink-0" />
                      {!sidebarCollapsed && <span className="truncate flex-1">{item.label}</span>}
                      {item.badge != null && item.badge > 0 && (
                        <span className={cn("inline-flex items-center justify-center h-4 min-w-[1rem] px-1 rounded-full bg-red-500 text-white text-[10px] font-bold leading-none tabular-nums flex-shrink-0", sidebarCollapsed && "absolute -top-1 -end-1")}>
                          {item.badge > 99 ? "99+" : item.badge}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </aside>

           {/* ── Mobile nav: hidden until requested, then shown as a drawer ── */}
           <div className="lg:hidden w-full mb-4">
             <Button
               type="button"
               variant="outline"
               className="w-full justify-between"
               onClick={() => setMobileNavOpen((open) => !open)}
               aria-expanded={mobileNavOpen}
               aria-controls="admin-mobile-navigation"
               data-testid="button-toggle-mobile-admin-navigation"
             >
               <span className="inline-flex items-center gap-2">
                 <Menu className="h-4 w-4" />
                 {t("admin.navigation", "Navigation")}
               </span>
               {mobileNavOpen ? <X className="h-4 w-4" /> : <ChevronRight className="h-4 w-4 rotate-90" />}
             </Button>
             {mobileNavOpen && (
               <div
                 id="admin-mobile-navigation"
                 className="mt-2 max-h-[min(70vh,36rem)] overflow-y-auto rounded-xl border bg-card p-3 shadow-lg"
               >
                 <div className="space-y-4">
                   {navGroups.map(group => (
                     <div key={group.items[0]?.value ?? group.label}>
                       <p className="mb-1.5 px-2 text-[10px] font-bold uppercase tracking-widest text-muted-foreground/60">
                         {group.label}
                       </p>
                       <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                         {group.items.map(item => (
                           <button
                             key={item.value}
                             onClick={() => {
                               setActiveTab(item.value);
                               setMobileNavOpen(false);
                             }}
                             data-testid={`mobile-nav-${item.value}`}
                             className={cn(
                               "relative flex w-full items-center gap-2 rounded-md px-3 py-2 text-start text-sm transition-colors",
                               activeTab === item.value
                                 ? "bg-primary text-primary-foreground font-medium"
                                 : "text-muted-foreground hover:bg-accent hover:text-foreground",
                             )}
                           >
                             <item.icon className="h-3.5 w-3.5 flex-shrink-0" />
                             <span className="truncate">{item.label}</span>
                             {item.badge != null && item.badge > 0 && (
                               <span className="ms-auto inline-flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold leading-none tabular-nums text-white">
                                 {item.badge > 99 ? "99+" : item.badge}
                               </span>
                             )}
                           </button>
                         ))}
                       </div>
                     </div>
                   ))}
                 </div>
               </div>
             )}
           </div>

          {/* ── Panel content area ── */}
          <div className="flex-1 min-w-0">

            {activeTab === "financial-alerts" && (
              <PanelErrorBoundary>
                <FinancialAlertsPanel />
              </PanelErrorBoundary>
            )}

            {activeTab === "reports" && <AdminReportingCenter onNavigate={setActiveTab} />}

            {activeTab === "custom-reports" && (
              <PanelErrorBoundary>
                <Suspense fallback={<PanelSkeleton />}>
                  <CustomReportsBuilder />
                </Suspense>
              </PanelErrorBoundary>
            )}

            {activeTab === "providers" && (
              <ProviderOperationsConsole jumpToProviderId={jumpToProviderId} jumpToTab={jumpToProviderTab} />
            )}

            {activeTab === "doc-expiry" && (
              <DocumentExpiryMonitor onSelectProvider={(id) => openProvider(id, "kycdocs")} />
            )}

            {activeTab === "verification-queue" && (
              <ProviderReviewPanel onSelectProvider={(id) => openProvider(id, "kycdocs")} />
            )}

            {activeTab === "review-moderation" && (
              <PanelErrorBoundary>
                <Suspense fallback={<PanelSkeleton />}>
                  <ReviewModerationPanel />
                </Suspense>
              </PanelErrorBoundary>
            )}

            {activeTab === "users" && <ClientOperationsConsole />}

            {activeTab === "bookings" && (
              <PanelErrorBoundary>
                <Suspense fallback={<PanelSkeleton />}>
                  <BookingsManagementComponent />
                </Suspense>
              </PanelErrorBoundary>
            )}

            {activeTab === "calendar" && (
              <PanelErrorBoundary>
                <Suspense fallback={<PanelSkeleton />}>
                  <AdminCalendarView />
                </Suspense>
              </PanelErrorBoundary>
            )}

            {activeTab === "referrals" && (
              <PanelErrorBoundary>
                <Suspense fallback={<PanelSkeleton />}>
                  <AdminReferralsPanel />
                </Suspense>
              </PanelErrorBoundary>
            )}

            {activeTab === "staff" && (
              <PanelErrorBoundary>
                <Suspense fallback={<PanelSkeleton />}>
                  <AdminStaffOverview />
                </Suspense>
              </PanelErrorBoundary>
            )}

            {activeTab === "catalog" && <ServiceCatalogHierarchy />}

            {activeTab === "service-requests" && <ServicePendingChangesPanel />}




            {activeTab === "wallets" && (
              <PanelErrorBoundary>
                <Suspense fallback={<PanelSkeleton />}>
                  <AdminWallets />
                </Suspense>
              </PanelErrorBoundary>
            )}

            {activeTab === "invoices" && (
              <PanelErrorBoundary>
                <Suspense fallback={<PanelSkeleton />}>
                  <InvoiceManagement />
                </Suspense>
              </PanelErrorBoundary>
            )}

            {activeTab === "promos" && (
              <Card>
                <CardHeader>
                  <CardTitle>{t("admin.promo_codes")}</CardTitle>
                  <CardDescription>{t("admin.promo_codes_desc", "Create and manage promotional codes")}</CardDescription>
                </CardHeader>
                <CardContent>
                  <PanelErrorBoundary>
                    <Suspense fallback={<PanelSkeleton />}>
                      <PromoCodeManagement providers={providers || []} />
                    </Suspense>
                  </PanelErrorBoundary>
                </CardContent>
              </Card>
            )}

            {activeTab === "packages" && (
              <Card>
                <CardHeader>
                  <CardTitle>{t("admin.membership_packages", "Membership Packages")}</CardTitle>
                  <CardDescription>{t("admin.membership_packages_desc", "Create and manage membership packages for members and providers. Set benefits, pricing, and country targeting.")}</CardDescription>
                </CardHeader>
                <CardContent>
                  <PackageManagement />
                </CardContent>
              </Card>
            )}

            {activeTab === "admin-access" && <AdminAccessPanel />}


            {activeTab === "financial-reports" && (
              <Card>
                <CardHeader>
                  <CardTitle>{t("admin.provider_financial_reports_title", "Provider Financial Reports")}</CardTitle>
                  <CardDescription>{t("admin.provider_financial_reports_desc", "View revenue, platform fees, net earnings, and payout status for each provider. Click any row to see a detailed monthly breakdown.")}</CardDescription>
                </CardHeader>
                <CardContent>
                  <PanelErrorBoundary>
                    <Suspense fallback={<PanelSkeleton />}>
                      <ProviderFinancialReports />
                    </Suspense>
                  </PanelErrorBoundary>
                </CardContent>
              </Card>
            )}

            {activeTab === "platform-revenue" && (
              <PanelErrorBoundary>
                <Suspense fallback={<PanelSkeleton />}>
                  <PlatformRevenueReport />
                </Suspense>
              </PanelErrorBoundary>
            )}

            {activeTab === "payouts" && (
              <PanelErrorBoundary>
                <Suspense fallback={<PanelSkeleton />}>
                  <AdminPayoutsPanel />
                </Suspense>
              </PanelErrorBoundary>
            )}

            {activeTab === "bank-accounts" && (
              <PanelErrorBoundary>
                <Suspense fallback={<PanelSkeleton />}>
                  <AdminBankAccountsPanel />
                </Suspense>
              </PanelErrorBoundary>
            )}

            {activeTab === "cash-fee-settlements" && (
              <PanelErrorBoundary>
                <Suspense fallback={<PanelSkeleton />}>
                  <CashFeeSettlementsPanel />
                </Suspense>
              </PanelErrorBoundary>
            )}

            {activeTab === "provider-wallets" && (
              <PanelErrorBoundary>
                <Suspense fallback={<PanelSkeleton />}>
                  <AdminProviderWalletsPanel />
                </Suspense>
              </PanelErrorBoundary>
            )}


            {activeTab === "support" && (
              <PanelErrorBoundary>
                <Suspense fallback={<PanelSkeleton />}>
                  <SupportTickets />
                </Suspense>
              </PanelErrorBoundary>
            )}

            {activeTab === "disputes" && (
              <PanelErrorBoundary>
                <Suspense fallback={<PanelSkeleton />}>
                  <AdminDisputesPanel />
                </Suspense>
              </PanelErrorBoundary>
            )}

            {activeTab === "ai-agent" && (
              <PanelErrorBoundary>
                <Suspense fallback={<PanelSkeleton />}>
                  <AdminAgentConsole />
                </Suspense>
              </PanelErrorBoundary>
            )}


            {activeTab === "integrations" && (
              <PanelErrorBoundary>
                <Suspense fallback={<PanelSkeleton />}>
                  <ExternalServicesPanel />
                </Suspense>
              </PanelErrorBoundary>
            )}

            {activeTab === "revenue-billing" && <RevenueBillingCenter />}

            {activeTab === "payment-providers" && <PaymentProvidersPanel />}

            {activeTab === "currency-rates" && <CurrencyRatesPanel />}

            {activeTab === "branding" && (
              <PanelErrorBoundary>
                <Suspense fallback={<PanelSkeleton />}>
                  <BrandingSettingsPanel />
                </Suspense>
              </PanelErrorBoundary>
            )}

            {activeTab === "messaging-rules" && (
              <PanelErrorBoundary>
                <Suspense fallback={<PanelSkeleton />}>
                  <MessagingRulesPanel />
                </Suspense>
              </PanelErrorBoundary>
            )}

            {activeTab === "legal-compliance" && (
              <PanelErrorBoundary>
                <LegalCompliancePanel />
              </PanelErrorBoundary>
            )}

            {activeTab === "circuit-breaker" && <SystemBreaker />}

            {activeTab === "ledger-overrides" && <LedgerOverrides />}

            {activeTab === "refunds" && (
              <PanelErrorBoundary>
                <div className="space-y-6">
                  <div className="flex items-start gap-3">
                    <div className="p-2 rounded-lg bg-primary/10">
                      <RotateCcw className="h-6 w-6 text-primary" />
                    </div>
                    <div>
                      <h2 className="text-xl font-bold">{t("admin.refunds", "Refunds")}</h2>
                      <p className="text-sm text-muted-foreground">{t("admin.refunds_desc", "Review and process refunds, and manage refund policy rules per country and scenario.")}</p>
                    </div>
                  </div>
                  <RefundManagementPanel />
                  <RefundRulesPanel />
                </div>
              </PanelErrorBoundary>
            )}

            {activeTab === "audit-enhanced" && <AdminAuditLogs />}


            {activeTab === "monitoring" && (
              <PanelErrorBoundary>
                <Suspense fallback={<PanelSkeleton />}>
                  <MonitoringPanel />
                </Suspense>
              </PanelErrorBoundary>
            )}

            {activeTab === "db-health" && (
              <PanelErrorBoundary>
                <DatabaseHealthPanel />
              </PanelErrorBoundary>
            )}


            {activeTab === "rbac-matrix" && (
              <PanelErrorBoundary>
                <Suspense fallback={<PanelSkeleton />}>
                  <RbacPermissionsMatrix />
                </Suspense>
              </PanelErrorBoundary>
            )}

            {activeTab === "security-mfa" && (
              <PanelErrorBoundary>
                <Suspense fallback={<PanelSkeleton />}>
                  <AdminMfaPanel />
                </Suspense>
              </PanelErrorBoundary>
            )}


            {activeTab === "category-requests" && (
              <PanelErrorBoundary>
                <Suspense fallback={<PanelSkeleton />}>
                  <AdminCategoryRequests />
                </Suspense>
              </PanelErrorBoundary>
            )}

            {isGlobalAdmin && activeTab === "migrations" && (
              <PanelErrorBoundary>
                <Suspense fallback={<PanelSkeleton />}>
                  <MigrationHistory />
                </Suspense>
              </PanelErrorBoundary>
            )}

            {isGlobalAdmin && activeTab === "env-management" && (
              <PanelErrorBoundary>
                <EnvironmentManagementConsole />
              </PanelErrorBoundary>
            )}

          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}
