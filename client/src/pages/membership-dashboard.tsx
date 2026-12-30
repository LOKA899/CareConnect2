import { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { QK } from "@/lib/query-keys";
import { Link, useLocation } from "wouter";
import { isPast, formatDistanceToNow } from "date-fns";
import { formatDate, getDateFnsLocale } from "@/lib/datetime";
import { Header } from "@/components/header";
import { Footer } from "@/components/footer";
import {
  Crown, Shield, CheckCircle2, XCircle, PauseCircle, PlayCircle,
  RefreshCw, AlertTriangle, ChevronRight, Loader2, Star, Clock, Calendar,
  ToggleLeft, ToggleRight, ArrowRight, Package, Percent, Globe, MapPin,
  Wallet, CreditCard, ShoppingBag, Sparkles, TrendingDown,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { useAuth } from "@/lib/auth";
import { useCurrency } from "@/lib/currency";
import { useTranslation } from "react-i18next";
import { reportBenefitTypeLabel } from "@/lib/report-localization";
import type { Wallet as WalletData } from "@shared/schema";

const STATUS_CONFIG: Record<string, { labelKey: string; fallback: string; color: string; icon: React.ReactNode }> = {
  active:    { labelKey: "active",    fallback: "Active",    color: "bg-emerald-100 text-emerald-800 border-emerald-200",  icon: <CheckCircle2 className="h-4 w-4 text-emerald-600" /> },
  paused:    { labelKey: "paused",    fallback: "Paused",    color: "bg-amber-100 text-amber-800 border-amber-200",        icon: <PauseCircle  className="h-4 w-4 text-amber-600"   /> },
  expired:   { labelKey: "expired",   fallback: "Expired",   color: "bg-slate-100 text-slate-600 border-slate-200",        icon: <Clock        className="h-4 w-4 text-slate-500"   /> },
  cancelled: { labelKey: "cancelled", fallback: "Cancelled", color: "bg-red-100 text-red-700 border-red-200",              icon: <XCircle      className="h-4 w-4 text-red-600"     /> },
  pending:   { labelKey: "pending",   fallback: "Pending",   color: "bg-blue-100 text-blue-700 border-blue-200",           icon: <Clock        className="h-4 w-4 text-blue-600"    /> },
};

function formatBenefitValue(raw: string | number | null | undefined): string {
  if (raw == null) return "";
  const str = String(raw).replace(/%/g, "").trim();
  const num = Number(str);
  if (!isNaN(num)) {
    return Number.isInteger(num) ? String(num) : String(parseFloat(num.toFixed(2)));
  }
  return str;
}

const BENEFIT_DISPLAY: Record<string, { icon: any; color: string }> = {
  service_discount_percent: { icon: Sparkles,     color: "bg-blue-50 text-blue-700 border-blue-100" },
  platform_fee_discount:    { icon: Sparkles,     color: "bg-teal-50 text-teal-700 border-teal-100" },
  wallet_bonus:             { icon: Wallet,       color: "bg-green-50 text-green-700 border-green-100" },
  featured_provider:        { icon: Star,         color: "bg-yellow-50 text-yellow-700 border-yellow-100" },
  reduced_commission:       { icon: TrendingDown, color: "bg-purple-50 text-purple-700 border-purple-100" },
  priority_support:         { icon: Shield,       color: "bg-red-50 text-red-700 border-red-100" },
  free_cancellations:       { icon: CheckCircle2, color: "bg-orange-50 text-orange-700 border-orange-100" },
};

function fmtDate(d: string | Date | null | undefined) {
  if (!d) return "—";
  return formatDate(new Date(d), { day: "numeric", month: "short", year: "numeric" });
}

export default function MembershipDashboard() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const qc = useQueryClient();
  const { user } = useAuth();
  const { format: fmtMoney } = useCurrency();
  const [location, navigate] = useLocation();

  const [tab, setTab] = useState<string>(() => {
    if (typeof window !== "undefined") {
      const p = new URLSearchParams(window.location.search);
      if (p.get("tab") === "browse") return "browse";
    }
    return "mine";
  });

  const [confirmPurchase, setConfirmPurchase] = useState<{ pkg: any; method: "card" | "wallet" } | null>(null);

  // Listen to url search params changes
  useEffect(() => {
    if (typeof window !== "undefined") {
      const p = new URLSearchParams(window.location.search);
      if (p.get("tab") === "browse") setTab("browse");
      if (p.get("tab") === "mine") setTab("mine");
      if (p.get("success")) {
        toast({ title: t("packages_page.package_activated", "Membership activated successfully!") });
        window.history.replaceState({}, "", "/membership");
      }
    }
  }, []);

  const { data: packages = [], isLoading } = useQuery<any[]>({
    queryKey: QK.myPackages(),
  });

  const { data: availablePackages = [], isLoading: loadingPkgs } = useQuery<any[]>({
    queryKey: QK.packages(),
    enabled: !!user,
  });

  const { data: walletData } = useQuery<WalletData>({
    queryKey: QK.wallet(),
    enabled: !!user,
  });
  const walletBalanceUSD = walletData ? Number(walletData.balance) : undefined;

  const [usageOpenId, setUsageOpenId] = useState<string | null>(null);

  const { data: usage = [], isLoading: usageLoading } = useQuery<any[]>({
    queryKey: QK.userPackageUsage(usageOpenId ?? ""),
    enabled: !!usageOpenId,
  });

  function invalidate() {
    qc.invalidateQueries({ queryKey: QK.myPackages() });
    qc.invalidateQueries({ queryKey: QK.packages() });
  }

  const pauseMut = useMutation({
    mutationFn: (id: string) => apiRequest("POST", `/api/user-packages/${id}/pause`),
    onSuccess: () => { invalidate(); toast({ title: t("patient_ui.membership.membership_paused", "Membership paused") }); },
    onError: (e: any) => toast({ title: t("patient_ui.membership.failed_to_pause", "Failed to pause"), description: e.message, variant: "destructive" }),
  });

  const resumeMut = useMutation({
    mutationFn: (id: string) => apiRequest("POST", `/api/user-packages/${id}/resume`),
    onSuccess: () => { invalidate(); toast({ title: t("patient_ui.membership.membership_resumed", "Membership resumed") }); },
    onError: (e: any) => toast({ title: t("patient_ui.membership.failed_to_resume", "Failed to resume"), description: e.message, variant: "destructive" }),
  });

  const cancelMut = useMutation({
    mutationFn: (id: string) => apiRequest("POST", `/api/user-packages/${id}/cancel-renewal`),
    onSuccess: () => { invalidate(); toast({ title: t("patient_ui.membership.auto_renewal_cancelled", "Auto-renewal cancelled") }); },
    onError: (e: any) => toast({ title: t("patient_ui.membership.failed_to_cancel_renewal", "Failed to cancel renewal"), description: e.message, variant: "destructive" }),
  });

  const autoRenewMut = useMutation({
    mutationFn: ({ id, autoRenew }: { id: string; autoRenew: boolean }) =>
      apiRequest("PATCH", `/api/user-packages/${id}/auto-renew`, { autoRenew }),
    onSuccess: (_, { autoRenew }) => {
      invalidate();
      toast({ title: autoRenew
        ? t("patient_ui.membership.auto_renew_enabled", "Auto-renew enabled")
        : t("patient_ui.membership.auto_renew_disabled", "Auto-renew disabled") });
    },
    onError: (e: any) => toast({ title: t("patient_ui.membership.failed_to_update", "Failed to update"), description: e.message, variant: "destructive" }),
  });

  const purchaseMutation = useMutation({
    mutationFn: async ({ pkgId, method }: { pkgId: string; method: string }) => {
      const res = await apiRequest("POST", `/api/packages/${pkgId}/purchase`, { paymentMethod: method });
      return res.json();
    },
    onSuccess: (data: any) => {
      setConfirmPurchase(null);
      if (data?.checkoutUrl) {
        window.location.href = data.checkoutUrl;
      } else {
        toast({ title: t("packages_page.package_activated", "Membership activated successfully!") });
        invalidate();
        qc.invalidateQueries({ queryKey: QK.wallet() });
        qc.invalidateQueries({ queryKey: QK.walletTransactions() });
        setTab("mine");
      }
    },
    onError: (e: any) => toast({ title: e?.message ?? t("packages_page.purchase_failed", "Purchase failed"), variant: "destructive" }),
  });

  if (isLoading) {
    return (
      <div className="min-h-screen flex flex-col">
        <Header />
        <main className="flex-1 flex items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </main>
        <Footer />
      </div>
    );
  }

  const active   = packages.filter(p => p.status === "active");
  const paused   = packages.filter(p => p.status === "paused");
  const inactive = packages.filter(p => !["active", "paused"].includes(p.status));
  const activePackageIds = new Set(active.map(p => p.packageId));

  // Filter available packages by target role
  const isProvider = user?.role === "provider";
  const relevantPackages = availablePackages.filter(p => {
    if (isProvider) return p.targetUserType === "provider" || p.targetUserType === "both";
    return p.targetUserType === "patient" || p.targetUserType === "both";
  });

  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      <main className="flex-1">
        <div className="max-w-4xl mx-auto px-4 py-8 space-y-6">
          {/* Page heading */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                <Crown className="h-5 w-5 text-primary" />
              </div>
              <div>
                <h1 className="text-2xl font-bold">{t("patient_ui.membership.title", "My Memberships")}</h1>
                <p className="text-muted-foreground text-sm">{t("patient_ui.membership.subtitle", "Manage your healthcare plans, subscriptions, and explore packages")}</p>
              </div>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setTab(tab === "mine" ? "browse" : "mine")}
              className="self-start sm:self-auto gap-2"
              data-testid="button-toggle-membership-tabs"
            >
              {tab === "mine" ? (
                <>
                  <Package className="h-4 w-4" />
                  {t("patient_ui.membership.browse_plans", "Browse Available Plans")}
                </>
              ) : (
                <>
                  <Crown className="h-4 w-4" />
                  {t("patient_ui.membership.my_plans", "My Active Memberships")}
                </>
              )}
            </Button>
          </div>

          {/* Unified Tabs */}
          <Tabs value={tab} onValueChange={setTab} className="space-y-6">
            <TabsList className="grid w-full grid-cols-2 max-w-sm">
              <TabsTrigger value="mine" className="gap-2" data-testid="tab-my-memberships">
                <Crown className="h-4 w-4" />
                {t("patient_ui.membership.my_memberships", "My Memberships")}
                {active.length > 0 && (
                  <Badge variant="secondary" className="ml-1 text-xs px-1.5 py-0 h-4">
                    {active.length}
                  </Badge>
                )}
              </TabsTrigger>
              <TabsTrigger value="browse" className="gap-2" data-testid="tab-explore-packages">
                <ShoppingBag className="h-4 w-4" />
                {t("patient_ui.membership.explore_plans", "Explore Packages")}
              </TabsTrigger>
            </TabsList>

            {/* ── TAB 1: My Memberships ── */}
            <TabsContent value="mine" className="space-y-6">
              {packages.length === 0 && (
                <Card className="text-center py-12" data-testid="card-no-memberships">
                  <CardContent className="space-y-4">
                    <Crown className="h-12 w-12 text-muted-foreground/40 mx-auto" />
                    <div>
                      <p className="font-semibold text-lg">{t("patient_ui.membership.no_memberships", "No memberships yet")}</p>
                      <p className="text-muted-foreground text-sm mt-1 max-w-md mx-auto">
                        {t("patient_ui.membership.no_memberships_desc", "Unlock exclusive benefits, service discounts, and priority support with a Golden Life membership.")}
                      </p>
                    </div>
                    <Button onClick={() => setTab("browse")} className="gap-2" data-testid="button-view-plans-empty">
                      {t("patient_ui.membership.view_available_plans", "Explore available plans")}
                      <ArrowRight className="h-4 w-4 rtl:rotate-180" />
                    </Button>
                  </CardContent>
                </Card>
              )}

              {/* Active + Paused */}
              {[...active, ...paused].map(up => (
                <PlanCard
                  key={up.id}
                  up={up}
                  usageOpen={usageOpenId === up.id}
                  usageLoading={usageLoading}
                  usage={usageOpenId === up.id ? usage : []}
                  onToggleUsage={() => setUsageOpenId(usageOpenId === up.id ? null : up.id)}
                  onPause={() => pauseMut.mutate(up.id)}
                  onResume={() => resumeMut.mutate(up.id)}
                  onCancelRenewal={() => cancelMut.mutate(up.id)}
                  onToggleAutoRenew={(v) => autoRenewMut.mutate({ id: up.id, autoRenew: v })}
                  isPausing={pauseMut.isPending}
                  isResuming={resumeMut.isPending}
                  isCancelling={cancelMut.isPending}
                  isAutoRenewPending={autoRenewMut.isPending}
                />
              ))}

              {/* Past plans */}
              {inactive.length > 0 && (
                <div>
                  <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide mb-3">{t("patient_ui.membership.past_plans", "Past plans")}</h2>
                  <div className="space-y-3">
                    {inactive.map(up => (
                      <PlanCard key={up.id} up={up} past />
                    ))}
                  </div>
                </div>
              )}
            </TabsContent>

            {/* ── TAB 2: Explore Plans ── */}
            <TabsContent value="browse" className="space-y-6">
              {walletBalanceUSD !== undefined && (
                <div className="flex items-center justify-between p-3 rounded-lg border bg-muted/40 text-xs">
                  <div className="flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-violet-500" />
                    <span>{t("packages_page.explore_hint", "Choose a membership package to enjoy reduced service fees and benefits.")}</span>
                  </div>
                  <Link href="/wallet" className="font-semibold text-emerald-600 dark:text-emerald-400 hover:underline flex items-center gap-1">
                    <Wallet className="h-3.5 w-3.5" />
                    {t("packages_page.wallet_label", "Wallet: ")}{fmtMoney(walletBalanceUSD)}
                  </Link>
                </div>
              )}

              {loadingPkgs ? (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {[1, 2, 3].map(i => <Card key={i} className="h-64 animate-pulse bg-muted" />)}
                </div>
              ) : relevantPackages.length === 0 ? (
                <div className="text-center py-12 text-muted-foreground">
                  <Package className="h-10 w-10 mx-auto mb-2 opacity-30" />
                  <p>{t("packages_page.no_packages_available", "No packages currently available for your profile.")}</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {relevantPackages.map(pkg => {
                    const price = Number(pkg.price);
                    const isFree = price === 0;
                    const isOwned = activePackageIds.has(pkg.id);
                    const insufficientFunds = walletBalanceUSD !== undefined && walletBalanceUSD < price;

                    return (
                      <Card
                        key={pkg.id}
                        className={`relative flex flex-col justify-between ${isOwned ? "ring-2 ring-emerald-500 bg-emerald-50/20" : ""}`}
                        data-testid={`card-package-${pkg.id}`}
                      >
                        {isOwned && (
                          <div className="absolute top-3 right-3">
                            <Badge className="bg-emerald-600 text-white text-xs">{t("patient_sweep.packages_active", "Active")}</Badge>
                          </div>
                        )}
                        <CardHeader className="pb-3">
                          <CardTitle className="text-lg">{pkg.name}</CardTitle>
                          {pkg.description && (
                            <CardDescription className="text-xs line-clamp-2 mt-1">{pkg.description}</CardDescription>
                          )}
                          <div className="flex items-center gap-2 flex-wrap text-xs text-muted-foreground mt-2">
                            {pkg.countryCode ? (
                              <span className="flex items-center gap-1"><MapPin className="h-3 w-3" />{pkg.countryCode}</span>
                            ) : (
                              <span className="flex items-center gap-1"><Globe className="h-3 w-3" />{t("patient_sweep.packages_global", "Global")}</span>
                            )}
                            <span className="flex items-center gap-1"><Clock className="h-3 w-3" />{pkg.durationDays} days</span>
                          </div>
                        </CardHeader>

                        <CardContent className="space-y-4 flex-1 flex flex-col justify-between">
                          {/* Benefits pills */}
                          <div className="flex flex-wrap gap-1.5">
                            {(pkg.benefits || []).map((b: any, i: number) => {
                              const meta = BENEFIT_DISPLAY[b.benefitKey] ?? { icon: CheckCircle2, color: "bg-slate-100 text-slate-700 border-slate-200" };
                              const Icon = meta.icon;
                              const isPercent = b.benefitKey.includes("percent") || b.benefitKey.includes("commission") || b.benefitKey.includes("discount");
                              const cleanVal = formatBenefitValue(b.benefitValue);
                              return (
                                <span key={i} className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium border ${meta.color}`}>
                                  <Icon className="h-3 w-3" />
                                  <span>{reportBenefitTypeLabel(t, b.benefitKey, b.benefitKey)}: {cleanVal}{isPercent ? "%" : ""}</span>
                                </span>
                              );
                            })}
                          </div>

                          {/* Price & Action */}
                          <div className="pt-3 border-t space-y-2 mt-auto">
                            <p className="text-2xl font-bold tabular-nums">
                              {isFree ? (
                                <span className="text-emerald-600">{t("patient_sweep.packages_free", "Free")}</span>
                              ) : (
                                fmtMoney(price)
                              )}
                            </p>

                            {!isOwned && (
                              <div className="flex gap-2">
                                <Button
                                  className="flex-1 text-xs"
                                  onClick={() => setConfirmPurchase({ pkg, method: "card" })}
                                  data-testid={`btn-buy-card-${pkg.id}`}
                                >
                                  <CreditCard className="h-3.5 w-3.5 mr-1" />
                                  {isFree ? t("patient_sweep.packages_get_free", "Get free") : t("patient_sweep.booking_pay_card", "Pay by Card")}
                                </Button>
                                {!isFree && (
                                  <Button
                                    variant="outline"
                                    className="flex-1 text-xs"
                                    disabled={insufficientFunds}
                                    onClick={() => setConfirmPurchase({ pkg, method: "wallet" })}
                                    data-testid={`btn-buy-wallet-${pkg.id}`}
                                  >
                                    <Wallet className="h-3.5 w-3.5 mr-1" />
                                    {insufficientFunds ? t("packages_page.insufficient_funds", "Low balance") : t("packages_page.pay_from_wallet", "Wallet")}
                                  </Button>
                                )}
                              </div>
                            )}
                          </div>
                        </CardContent>
                      </Card>
                    );
                  })}
                </div>
              )}
            </TabsContent>
          </Tabs>

          {/* Confirm Purchase Modal */}
          <AlertDialog open={!!confirmPurchase} onOpenChange={open => !open && setConfirmPurchase(null)}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{t("packages_page.confirm_purchase_title", "Confirm Membership Purchase")}</AlertDialogTitle>
                <AlertDialogDescription>
                  {confirmPurchase && (
                    <span>
                      {t("packages_page.confirm_purchase_desc", {
                        name: confirmPurchase.pkg.name,
                        method: confirmPurchase.method === "card" ? "Card" : "Wallet",
                        defaultValue: `Are you sure you want to purchase "${confirmPurchase.pkg.name}" for ${fmtMoney(Number(confirmPurchase.pkg.price))} via ${confirmPurchase.method === "card" ? "Card" : "Wallet"}?`,
                      })}
                    </span>
                  )}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t("common.cancel", "Cancel")}</AlertDialogCancel>
                <AlertDialogAction
                  onClick={() => {
                    if (confirmPurchase) {
                      purchaseMutation.mutate({ pkgId: confirmPurchase.pkg.id, method: confirmPurchase.method });
                    }
                  }}
                  disabled={purchaseMutation.isPending}
                  data-testid="button-confirm-package-purchase"
                >
                  {purchaseMutation.isPending ? t("common.processing", "Processing...") : t("packages_page.confirm_btn", "Confirm & Activate")}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </main>
      <Footer />
    </div>
  );
}

function BenefitBar({ label, used, total }: { label: string; used: number; total: number | null }) {
  const pct = total ? Math.min(100, Math.round((used / total) * 100)) : 0;
  const overUsed = total && used > total;
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-xs">
        <span className="font-medium">{label}</span>
        <span className={overUsed ? "text-destructive font-semibold" : "text-muted-foreground"}>
          {used}{total ? ` / ${total}` : " used"}
        </span>
      </div>
      {total && (
        <div className="h-1.5 rounded-full bg-muted overflow-hidden">
          <div
            className={`h-full rounded-full transition-all ${overUsed ? "bg-destructive" : pct >= 80 ? "bg-amber-500" : "bg-primary"}`}
            style={{ width: `${pct}%` }}
          />
        </div>
      )}
    </div>
  );
}

function PlanCard({
  up, past = false,
  usageOpen, usageLoading, usage,
  onToggleUsage, onPause, onResume, onCancelRenewal, onToggleAutoRenew,
  isPausing, isResuming, isCancelling, isAutoRenewPending,
}: {
  up: any; past?: boolean;
  usageOpen?: boolean; usageLoading?: boolean; usage?: any[];
  onToggleUsage?: () => void;
  onPause?: () => void; onResume?: () => void; onCancelRenewal?: () => void;
  onToggleAutoRenew?: (v: boolean) => void;
  isPausing?: boolean; isResuming?: boolean; isCancelling?: boolean; isAutoRenewPending?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const cfg = STATUS_CONFIG[up.status] ?? STATUS_CONFIG.pending;
  const expiresAt = up.expiresAt ? new Date(up.expiresAt) : null;
  const isExpiringSoon = expiresAt && !isPast(expiresAt) &&
    (expiresAt.getTime() - Date.now()) < 7 * 86400_000;
  const benefits: any[] = up.benefits ?? [];

  return (
    <Card className={past ? "opacity-70" : ""}>
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
              <Shield className="h-5 w-5 text-primary" />
            </div>
            <div>
               <CardTitle className="text-base">{up.package?.name ?? t("patient_ui.membership.membership_plan", "Membership Plan")}</CardTitle>
              {up.package?.description && (
                <p className="text-xs text-muted-foreground mt-0.5 line-clamp-1">{up.package.description}</p>
              )}
            </div>
          </div>
          <span className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-full border ${cfg.color}`}>
             {cfg.icon}{t(`patient_ui.membership.${cfg.labelKey}`, cfg.fallback)}
          </span>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {/* Dates */}
        <div className="grid grid-cols-2 gap-3 text-sm">
          <div>
             <p className="text-muted-foreground text-xs">{t("patient_ui.membership.activated", "Activated")}</p>
            <p className="font-medium">{fmtDate(up.activatedAt ?? up.purchasedAt)}</p>
          </div>
          <div>
             <p className="text-muted-foreground text-xs">{t("patient_ui.membership.expires", "Expires")}</p>
            <p className={`font-medium ${isExpiringSoon ? "text-amber-600" : ""}`}>
              {fmtDate(up.expiresAt)}
             {isExpiringSoon && <span className="text-xs ml-1">({formatDistanceToNow(expiresAt!, { addSuffix: true, locale: getDateFnsLocale() })})</span>}
            </p>
          </div>
          {(up as any).pausedAt && (
            <div>
               <p className="text-muted-foreground text-xs">{t("patient_ui.membership.paused_on", "Paused on")}</p>
              <p className="font-medium">{fmtDate((up as any).pausedAt)}</p>
            </div>
          )}
          {(up as any).cancelledAt && (
            <div>
               <p className="text-muted-foreground text-xs">{t("patient_ui.membership.cancelled_on", "Cancelled on")}</p>
              <p className="font-medium">{fmtDate((up as any).cancelledAt)}</p>
            </div>
          )}
        </div>

        {isExpiringSoon && up.status === "active" && (
          <div className="flex items-center gap-2 text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
             {t("patient_ui.membership.expiring_soon", "Expiring soon — renew to avoid service interruption.")}
          </div>
        )}

        {/* Benefits tracker */}
        {benefits.length > 0 && (
          <div className="space-y-2">
             <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("patient_ui.membership.benefits", "Benefits")}</p>
            <div className="space-y-2">
              {benefits.map((b: any) => (
                <div key={b.id} className="flex items-center gap-2 text-sm">
                  <Star className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                  <span>{b.description ?? b.benefitType}</span>
                  {b.allowancePerPeriod && (
                    <Badge variant="secondary" className="ml-auto text-xs">
                       {b.allowancePerPeriod} / {b.periodUnit ?? t("patient_ui.membership.period", "period")}
                    </Badge>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Usage history */}
        {!past && onToggleUsage && (
          <div>
            <button
              className="flex items-center gap-1.5 text-xs text-primary hover:underline"
              onClick={onToggleUsage}
            >
              <Clock className="h-3.5 w-3.5" />
               {usageOpen ? t("patient_ui.membership.hide", "Hide") : t("patient_ui.membership.show", "Show")} {t("patient_ui.membership.usage_history", "usage history")}
              <ChevronRight className={`h-3.5 w-3.5 transition-transform ${usageOpen ? "rotate-90" : "rtl:rotate-180"}`} />
            </button>
            {usageOpen && (
              <div className="mt-2 rounded-lg border bg-muted/30 p-3 space-y-1">
                {usageLoading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground mx-auto" />}
                {!usageLoading && (usage ?? []).length === 0 && (
                   <p className="text-xs text-muted-foreground text-center">{t("patient_ui.membership.no_usage", "No usage recorded yet")}</p>
                )}
                {(usage ?? []).map((u: any) => (
                  <div key={u.id} className="flex justify-between text-xs">
                    <span className="text-muted-foreground">{fmtDate(u.createdAt)}</span>
                    <span className="font-medium">{u.benefitType ? reportBenefitTypeLabel(t, u.benefitType) : "—"}</span>
                    <span className="text-muted-foreground">{u.description ?? ""}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Controls */}
        {!past && (
          <>
            <Separator />
            <div className="flex flex-wrap items-center gap-3">
              {/* Auto-renew toggle */}
              {(up.status === "active" || up.status === "paused") && onToggleAutoRenew && (
                <div className="flex items-center gap-2">
                  <Switch
                    id={`ar-${up.id}`}
                    checked={!!(up as any).autoRenew}
                    onCheckedChange={onToggleAutoRenew}
                    disabled={isAutoRenewPending}
                  />
                  <Label htmlFor={`ar-${up.id}`} className="text-sm cursor-pointer">
                    {(up as any).autoRenew ? (
                       <span className="flex items-center gap-1"><ToggleRight className="h-4 w-4 text-primary" />{t("patient_ui.membership.auto_renew_on", "Auto-renew on")}</span>
                    ) : (
                       <span className="flex items-center gap-1"><ToggleLeft className="h-4 w-4 text-muted-foreground" />{t("patient_ui.membership.auto_renew_off", "Auto-renew off")}</span>
                    )}
                  </Label>
                </div>
              )}

              <div className="flex gap-2 ml-auto">
                {up.status === "active" && onPause && (
                  <Button variant="outline" size="sm" onClick={onPause} disabled={isPausing}>
                    {isPausing ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <PauseCircle className="h-4 w-4 mr-1.5" />}
                     {t("patient_ui.membership.pause", "Pause")}
                  </Button>
                )}
                {up.status === "paused" && onResume && (
                  <Button variant="outline" size="sm" onClick={onResume} disabled={isResuming}>
                    {isResuming ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <PlayCircle className="h-4 w-4 mr-1.5" />}
                     {t("patient_ui.membership.resume", "Resume")}
                  </Button>
                )}
                {["active", "paused"].includes(up.status) && onCancelRenewal && (
                  <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={onCancelRenewal} disabled={isCancelling}>
                    {isCancelling ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <XCircle className="h-4 w-4 mr-1.5" />}
                     {t("patient_ui.membership.cancel", "Cancel")}
                  </Button>
                )}
              </div>
            </div>
          </>
        )}

        {/* Renewal badge */}
        {!past && up.status === "active" && (up as any).autoRenew && (
          <div className="flex items-center gap-1.5 text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-md px-3 py-1.5">
            <RefreshCw className="h-3 w-3" />
             {t("patient_ui.membership.auto_renewal_active", "Auto-renewal active")}{expiresAt ? ` — ${t("patient_ui.membership.renews", "renews")} ${fmtDate(expiresAt)}` : ""}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
