import { useState, useMemo, useEffect } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import {
  Share2,
  RefreshCw,
  Search,
  CheckCircle2,
  Clock,
  ExternalLink,
  DollarSign,
  Users,
  TrendingUp,
  Percent,
  Award,
  AlertCircle,
  Copy,
  Sliders,
  Check,
  ArrowRight,
  ShieldCheck,
  Gift,
  HelpCircle,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { formatDateTime, formatDate } from "@/lib/datetime";
import { useTranslation } from "react-i18next";
import { formatInCurrency } from "@/lib/currency";

export interface ReferralAdminRow {
  id: string;
  referrer_user_id: string;
  referred_user_id: string;
  status: "pending" | "qualified";
  reward_amount: number | null;
  reward_currency: string | null;
  qualifying_appointment_id: string | null;
  qualified_at: string | null;
  created_at: string;
  referrer_first_name: string | null;
  referrer_last_name: string | null;
  referrer_email: string | null;
  referrer_referral_code: string | null;
  referred_first_name: string | null;
  referred_last_name: string | null;
  referred_email: string | null;
  referred_created_at: string | null;
  appointment_number: string | null;
  appointment_date: string | null;
  appointment_status: string | null;
}

export interface ReferralStats {
  totalReferrals: number;
  qualifiedReferrals: number;
  pendingReferrals: number;
  totalRewardsPaid: number;
  activeReferrers: number;
  conversionRate: number;
}

export interface ReferralSettings {
  enabled: boolean;
  referrerReward: number;
  referredReward: number;
  rewardCurrency: string;
  qualificationRule?: string;
}

export interface ReferralLeaderboardRow {
  id?: string;
  userId?: string;
  user_id?: string;
  firstName?: string;
  first_name?: string;
  lastName?: string;
  last_name?: string;
  email?: string;
  referralCode?: string;
  referral_code?: string;
  qualifiedCount?: number;
  qualified_count?: number;
  pendingCount?: number;
  pending_count?: number;
  referralCount?: number;
  referral_count?: number;
  totalCredits?: number;
  total_credits?: number;
  totalRewards?: number;
  total_rewards?: number;
  currency?: string;
}

export function AdminReferralsPanel() {
  const { t } = useTranslation();
  const { toast } = useToast();

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [qualifyingReferral, setQualifyingReferral] = useState<ReferralAdminRow | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  // Settings form state
  const [editEnabled, setEditEnabled] = useState<boolean>(true);
  const [editReferrerReward, setEditReferrerReward] = useState<number>(5);
  const [editReferredReward, setEditReferredReward] = useState<number>(5);
  const [editCurrency, setEditCurrency] = useState<string>("USD");
  const [settingsLoaded, setSettingsLoaded] = useState(false);

  // ── Queries ──────────────────────────────────────────────────────────────────
  const {
    data: stats,
    isLoading: statsLoading,
    refetch: refetchStats,
  } = useQuery<ReferralStats>({
    queryKey: ["/api/admin/referrals/stats"],
  });

  const {
    data: settings,
    isLoading: settingsLoading,
    refetch: refetchSettings,
  } = useQuery<ReferralSettings>({
    queryKey: ["/api/admin/referrals/settings"],
  });

  useEffect(() => {
    if (!settingsLoaded && settings) {
      setEditEnabled(settings.enabled ?? true);
      setEditReferrerReward(settings.referrerReward ?? 5);
      setEditReferredReward(settings.referredReward ?? 5);
      setEditCurrency(settings.rewardCurrency || "USD");
      setSettingsLoaded(true);
    }
  }, [settings, settingsLoaded]);

  const {
    data: referrals = [],
    isLoading: referralsLoading,
    isFetching: referralsFetching,
    refetch: refetchReferrals,
  } = useQuery<ReferralAdminRow[]>({
    queryKey: ["/api/admin/referrals", { status: statusFilter, q: search }],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (statusFilter !== "all") params.set("status", statusFilter);
      if (search.trim()) params.set("q", search.trim());
      const res = await apiRequest("GET", `/api/admin/referrals?${params.toString()}`);
      return res.json();
    },
  });

  const {
    data: leaderboard = [],
    isLoading: leaderboardLoading,
    refetch: refetchLeaderboard,
  } = useQuery<ReferralLeaderboardRow[]>({
    queryKey: ["/api/admin/referrals/leaderboard"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/admin/referrals/leaderboard?limit=25");
      return res.json();
    },
  });

  const handleRefreshAll = () => {
    refetchStats();
    refetchSettings();
    refetchReferrals();
    refetchLeaderboard();
  };

  // ── Mutation: Save Settings ─────────────────────────────────────────────────
  const saveSettingsMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("PATCH", "/api/admin/referrals/settings", {
        enabled: editEnabled,
        referrerReward: Number(editReferrerReward),
        referredReward: Number(editReferredReward),
        rewardCurrency: editCurrency,
      });
      return res.json();
    },
    onSuccess: () => {
      toast({
        title: t("admin.referrals_settings_saved", "Settings Saved"),
        description: t("admin.referrals_settings_saved_desc", "Referral program rules have been updated successfully."),
      });
      queryClient.invalidateQueries({ queryKey: ["/api/admin/referrals/settings"] });
    },
    onError: (err: any) => {
      toast({
        title: t("common.error", "Error"),
        description: err.message || t("admin.referrals_save_failed", "Failed to save referral settings"),
        variant: "destructive",
      });
    },
  });

  // ── Mutation: Manually Qualify Referral ─────────────────────────────────────
  const qualifyMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("POST", `/api/admin/referrals/${id}/qualify`, {});
      return res.json();
    },
    onSuccess: () => {
      toast({
        title: t("admin.referral_qualified_title", "Referral Qualified!"),
        description: t("admin.referral_qualified_desc", "Referral marked qualified and wallet credits disbursed to both users."),
      });
      setQualifyingReferral(null);
      queryClient.invalidateQueries({ queryKey: ["/api/admin/referrals"] });
      queryClient.invalidateQueries({ queryKey: ["/api/admin/referrals/stats"] });
      queryClient.invalidateQueries({ queryKey: ["/api/admin/referrals/leaderboard"] });
    },
    onError: (err: any) => {
      toast({
        title: t("common.error", "Error"),
        description: err.message || t("admin.referral_qualify_failed", "Failed to qualify referral"),
        variant: "destructive",
      });
    },
  });

  const handleCopyCode = (code: string) => {
    navigator.clipboard.writeText(code);
    setCopiedCode(code);
    toast({ title: t("patient_ui.referrals.copied", "Copied to clipboard") });
    setTimeout(() => setCopiedCode(null), 2000);
  };

  const filteredReferrals = useMemo(() => {
    if (!referrals) return [];
    return referrals.filter((r) => {
      if (statusFilter !== "all" && r.status !== statusFilter) return false;
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      const refName = `${r.referrer_first_name || ""} ${r.referrer_last_name || ""}`.toLowerCase();
      const refEmail = (r.referrer_email || "").toLowerCase();
      const code = (r.referrer_referral_code || "").toLowerCase();
      const recName = `${r.referred_first_name || ""} ${r.referred_last_name || ""}`.toLowerCase();
      const recEmail = (r.referred_email || "").toLowerCase();
      return (
        refName.includes(q) ||
        refEmail.includes(q) ||
        code.includes(q) ||
        recName.includes(q) ||
        recEmail.includes(q)
      );
    });
  }, [referrals, search, statusFilter]);

  return (
    <div className="space-y-6">
      {/* ── Header ───────────────────────────────────────────────────────────── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
              <Share2 className="h-6 w-6 text-primary" />
              {t("admin.referral_management_title", "Referral Program Management")}
            </h2>
            {settings?.enabled ? (
              <Badge variant="outline" className="border-emerald-500/40 text-emerald-700 dark:text-emerald-300 bg-emerald-500/10">
                <CheckCircle2 className="h-3 w-3 me-1" />
                {t("admin.program_active", "Active")}
              </Badge>
            ) : (
              <Badge variant="outline" className="border-amber-500/40 text-amber-700 dark:text-amber-300 bg-amber-500/10">
                <Clock className="h-3 w-3 me-1" />
                {t("admin.program_paused", "Paused")}
              </Badge>
            )}
          </div>
          <p className="text-sm text-muted-foreground mt-1">
            {t(
              "admin.referral_management_desc",
              "Configure rewards, monitor conversion rate, track invited members, and verify qualifying bookings."
            )}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={handleRefreshAll}
            disabled={referralsFetching}
            className="gap-2"
          >
            <RefreshCw className={`h-4 w-4 ${referralsFetching ? "animate-spin" : ""}`} />
            {t("common.refresh", "Refresh")}
          </Button>
        </div>
      </div>

      {/* ── KPI Stat Cards ───────────────────────────────────────────────────── */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        <Card className="p-4 shadow-sm border">
          <div className="flex items-center gap-2 text-muted-foreground text-xs font-medium">
            <Share2 className="h-4 w-4 text-primary" />
            {t("admin.total_referrals", "Total Invites")}
          </div>
          <div className="text-2xl font-bold mt-2">
            {statsLoading ? "—" : stats?.totalReferrals ?? 0}
          </div>
          <div className="text-[11px] text-muted-foreground mt-1">
            {t("admin.all_time_invites", "All registered invites")}
          </div>
        </Card>

        <Card className="p-4 shadow-sm border">
          <div className="flex items-center gap-2 text-muted-foreground text-xs font-medium">
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            {t("admin.qualified_referrals", "Qualified")}
          </div>
          <div className="text-2xl font-bold mt-2 text-emerald-600">
            {statsLoading ? "—" : stats?.qualifiedReferrals ?? 0}
          </div>
          <div className="text-[11px] text-muted-foreground mt-1">
            {t("admin.completed_first_booking", "Completed 1st booking")}
          </div>
        </Card>

        <Card className="p-4 shadow-sm border">
          <div className="flex items-center gap-2 text-muted-foreground text-xs font-medium">
            <TrendingUp className="h-4 w-4 text-blue-600" />
            {t("admin.conversion_rate", "Conversion Rate")}
          </div>
          <div className="text-2xl font-bold mt-2 text-blue-600">
            {statsLoading ? "—" : `${stats?.conversionRate ?? 0}%`}
          </div>
          <div className="text-[11px] text-muted-foreground mt-1">
            {t("admin.invite_to_booking_ratio", "Invite-to-booking ratio")}
          </div>
        </Card>

        <Card className="p-4 shadow-sm border">
          <div className="flex items-center gap-2 text-muted-foreground text-xs font-medium">
            <Clock className="h-4 w-4 text-amber-600" />
            {t("admin.pending_referrals", "Pending")}
          </div>
          <div className="text-2xl font-bold mt-2 text-amber-600">
            {statsLoading ? "—" : stats?.pendingReferrals ?? 0}
          </div>
          <div className="text-[11px] text-muted-foreground mt-1">
            {t("admin.awaiting_first_booking", "Awaiting first visit")}
          </div>
        </Card>

        <Card className="p-4 shadow-sm border">
          <div className="flex items-center gap-2 text-muted-foreground text-xs font-medium">
            <Users className="h-4 w-4 text-purple-600" />
            {t("admin.active_referrers", "Active Referrers")}
          </div>
          <div className="text-2xl font-bold mt-2 text-purple-600">
            {statsLoading ? "—" : stats?.activeReferrers ?? 0}
          </div>
          <div className="text-[11px] text-muted-foreground mt-1">
            {t("admin.members_who_shared", "Members who invited")}
          </div>
        </Card>

        <Card className="p-4 shadow-sm border">
          <div className="flex items-center gap-2 text-muted-foreground text-xs font-medium">
            <DollarSign className="h-4 w-4 text-green-600" />
            {t("admin.rewards_disbursed", "Rewards Paid")}
          </div>
          <div className="text-2xl font-bold mt-2 text-green-600">
            {statsLoading
              ? "—"
              : formatInCurrency(stats?.totalRewardsPaid ?? 0, settings?.rewardCurrency || "USD")}
          </div>
          <div className="text-[11px] text-muted-foreground mt-1">
            {t("admin.credited_to_wallets", "Credited to user wallets")}
          </div>
        </Card>
      </div>

      {/* ── Program Settings Card ───────────────────────────────────────────── */}
      <Card className="border shadow-sm">
        <CardHeader className="pb-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sliders className="h-5 w-5 text-primary" />
              <div>
                <CardTitle className="text-base font-semibold">
                  {t("admin.referral_program_settings", "Referral Program Configuration")}
                </CardTitle>
                <CardDescription className="text-xs">
                  {t(
                    "admin.referral_settings_subtitle",
                    "Adjust wallet credits awarded to both the referrer and the referred member upon qualification."
                  )}
                </CardDescription>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <div className="flex items-center space-x-2">
                <Switch
                  id="program-toggle"
                  checked={editEnabled}
                  onCheckedChange={setEditEnabled}
                  data-testid="switch-referral-enabled"
                />
                <Label htmlFor="program-toggle" className="text-xs font-medium cursor-pointer">
                  {editEnabled ? t("admin.program_enabled", "Program Enabled") : t("admin.program_disabled", "Program Paused")}
                </Label>
              </div>

              <Button
                size="sm"
                onClick={() => saveSettingsMutation.mutate()}
                disabled={saveSettingsMutation.isPending}
                className="gap-1.5"
                data-testid="button-save-referral-settings"
              >
                {saveSettingsMutation.isPending ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Check className="h-3.5 w-3.5" />
                )}
                {t("common.save_changes", "Save Changes")}
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4 pt-1">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <Label className="text-xs font-medium">
                {t("admin.referrer_reward", "Referrer Reward")} ({editCurrency})
              </Label>
              <Input
                type="number"
                min="0"
                step="1"
                value={editReferrerReward}
                onChange={(e) => setEditReferrerReward(Number(e.target.value) || 0)}
                className="mt-1"
                data-testid="input-referrer-reward"
              />
              <p className="text-[11px] text-muted-foreground mt-1">
                {t("admin.referrer_reward_hint", "Wallet credit given to the member who shared their code.")}
              </p>
            </div>

            <div>
              <Label className="text-xs font-medium">
                {t("admin.referred_reward", "New Member Welcome Credit")} ({editCurrency})
              </Label>
              <Input
                type="number"
                min="0"
                step="1"
                value={editReferredReward}
                onChange={(e) => setEditReferredReward(Number(e.target.value) || 0)}
                className="mt-1"
                data-testid="input-referred-reward"
              />
              <p className="text-[11px] text-muted-foreground mt-1">
                {t("admin.referred_reward_hint", "Bonus wallet credit given to the newly signed up friend.")}
              </p>
            </div>

            <div>
              <Label className="text-xs font-medium">{t("admin.reward_currency", "Reward Currency")}</Label>
              <Select value={editCurrency} onValueChange={setEditCurrency}>
                <SelectTrigger className="mt-1" data-testid="select-reward-currency">
                  <SelectValue placeholder="Select currency" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="USD">USD ($)</SelectItem>
                  <SelectItem value="EUR">EUR (€)</SelectItem>
                  <SelectItem value="HUF">HUF (Ft)</SelectItem>
                  <SelectItem value="GBP">GBP (£)</SelectItem>
                  <SelectItem value="CAD">CAD ($)</SelectItem>
                  <SelectItem value="AUD">AUD ($)</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-[11px] text-muted-foreground mt-1">
                {t("admin.currency_hint", "Currency used for top-ups when referrals qualify.")}
              </p>
            </div>
          </div>

          <div className="bg-muted/40 rounded-lg p-3 text-xs text-muted-foreground flex items-start gap-2 border">
            <HelpCircle className="h-4 w-4 text-primary shrink-0 mt-0.5" />
            <div>
              <strong className="text-foreground">
                {t("admin.qualification_rule_title", "How qualification works:")}
              </strong>{" "}
              {t(
                "admin.qualification_rule_desc",
                "When a member shares their referral code, new signups receive the welcome bonus. When the referred member completes their first appointment, the referral automatically qualifies and rewards are credited to both users' wallets. Admins can also manually qualify any pending referral below at any time."
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* ── Tabs: Referrals Log / Leaderboard / Guide ────────────────────────── */}
      <Tabs defaultValue="records" className="space-y-4">
        <TabsList className="grid w-full sm:w-auto grid-cols-3">
          <TabsTrigger value="records" className="gap-2">
            <Users className="h-4 w-4" />
            {t("admin.referral_records", "Referral Records")} ({filteredReferrals.length})
          </TabsTrigger>
          <TabsTrigger value="leaderboard" className="gap-2">
            <Award className="h-4 w-4" />
            {t("admin.top_referrers", "Leaderboard")}
          </TabsTrigger>
          <TabsTrigger value="guide" className="gap-2">
            <HelpCircle className="h-4 w-4" />
            {t("admin.system_architecture", "How It Works")}
          </TabsTrigger>
        </TabsList>

        {/* ── TAB 1: Referral Records ────────────────────────────────────────── */}
        <TabsContent value="records" className="space-y-4">
          <Card className="border shadow-sm">
            <CardHeader className="pb-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="relative flex-1 max-w-sm">
                  <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                  <Input
                    placeholder={t("admin.search_referrals", "Search name, email, or code...")}
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    className="pl-9 text-sm"
                    data-testid="input-search-referrals"
                  />
                </div>

                <div className="flex items-center gap-2">
                  <Select value={statusFilter} onValueChange={setStatusFilter}>
                    <SelectTrigger className="w-[140px] text-xs" data-testid="select-status-filter">
                      <SelectValue placeholder="Status" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">{t("common.all_statuses", "All Statuses")}</SelectItem>
                      <SelectItem value="qualified">{t("admin.qualified", "Qualified")}</SelectItem>
                      <SelectItem value="pending">{t("admin.pending", "Pending")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="text-xs bg-muted/40">
                      <TableHead>{t("admin.referrer", "Referrer")}</TableHead>
                      <TableHead>{t("admin.referral_code", "Referral Code")}</TableHead>
                      <TableHead>{t("admin.referred_member", "Referred Member")}</TableHead>
                      <TableHead>{t("admin.status", "Status")}</TableHead>
                      <TableHead>{t("admin.qualifying_booking", "Qualifying Booking")}</TableHead>
                      <TableHead>{t("admin.reward", "Reward")}</TableHead>
                      <TableHead>{t("admin.created_at", "Invited Date")}</TableHead>
                      <TableHead className="text-end">{t("common.actions", "Actions")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {referralsLoading ? (
                      <TableRow>
                        <TableCell colSpan={8} className="text-center py-10 text-muted-foreground text-sm">
                          <RefreshCw className="h-5 w-5 animate-spin mx-auto mb-2 text-primary" />
                          {t("common.loading", "Loading referrals...")}
                        </TableCell>
                      </TableRow>
                    ) : filteredReferrals.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={8} className="text-center py-12 text-muted-foreground text-sm">
                          <Share2 className="h-8 w-8 mx-auto mb-2 opacity-40" />
                          <p className="font-medium text-foreground">
                            {t("admin.no_referrals_found", "No referrals found")}
                          </p>
                          <p className="text-xs mt-1">
                            {search || statusFilter !== "all"
                              ? t("admin.try_clearing_filters", "Try adjusting your search query or filters.")
                              : t("admin.no_referrals_yet", "Members have not invited anyone yet. Codes are available on member referral pages.")}
                          </p>
                        </TableCell>
                      </TableRow>
                    ) : (
                      filteredReferrals.map((r) => {
                        const referrerName =
                          [r.referrer_first_name, r.referrer_last_name].filter(Boolean).join(" ") ||
                          t("admin.unknown_user", "Unknown");
                        const referredName =
                          [r.referred_first_name, r.referred_last_name].filter(Boolean).join(" ") ||
                          t("admin.unknown_user", "Unknown");

                        return (
                          <TableRow key={r.id} className="text-xs hover:bg-muted/30" data-testid={`row-referral-${r.id}`}>
                            {/* Referrer */}
                            <TableCell>
                              <div className="font-medium text-foreground">{referrerName}</div>
                              <div className="text-[11px] text-muted-foreground">{r.referrer_email || "—"}</div>
                            </TableCell>

                            {/* Referral Code */}
                            <TableCell>
                              {r.referrer_referral_code ? (
                                <button
                                  type="button"
                                  onClick={() => handleCopyCode(r.referrer_referral_code!)}
                                  className="inline-flex items-center gap-1 font-mono text-xs font-semibold px-2 py-0.5 rounded bg-muted hover:bg-muted/80 text-foreground transition-colors"
                                  title="Click to copy code"
                                >
                                  {r.referrer_referral_code}
                                  {copiedCode === r.referrer_referral_code ? (
                                    <Check className="h-3 w-3 text-emerald-600" />
                                  ) : (
                                    <Copy className="h-3 w-3 text-muted-foreground" />
                                  )}
                                </button>
                              ) : (
                                <span className="text-muted-foreground">—</span>
                              )}
                            </TableCell>

                            {/* Referred User */}
                            <TableCell>
                              <div className="font-medium text-foreground">{referredName}</div>
                              <div className="text-[11px] text-muted-foreground">{r.referred_email || "—"}</div>
                              {r.referred_created_at && (
                                <div className="text-[10px] text-muted-foreground mt-0.5">
                                  {t("admin.signed_up", "Signed up")}: {formatDate(r.referred_created_at)}
                                </div>
                              )}
                            </TableCell>

                            {/* Status */}
                            <TableCell>
                              {r.status === "qualified" ? (
                                <Badge
                                  variant="outline"
                                  className="border-emerald-500/40 text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 text-[11px] gap-1"
                                >
                                  <CheckCircle2 className="h-3 w-3" />
                                  {t("admin.qualified", "Qualified")}
                                </Badge>
                              ) : (
                                <Badge
                                  variant="outline"
                                  className="border-amber-500/40 text-amber-700 dark:text-amber-300 bg-amber-500/10 text-[11px] gap-1"
                                >
                                  <Clock className="h-3 w-3" />
                                  {t("admin.pending_visit", "Pending 1st visit")}
                                </Badge>
                              )}
                            </TableCell>

                            {/* Qualifying Booking */}
                            <TableCell>
                              {r.qualifying_appointment_id ? (
                                <div>
                                  <div className="font-medium text-foreground">
                                    {r.appointment_number ? `#${r.appointment_number}` : r.qualifying_appointment_id.slice(0, 8)}
                                  </div>
                                  {r.appointment_status && (
                                    <Badge variant="secondary" className="text-[10px] uppercase font-mono px-1 py-0">
                                      {r.appointment_status}
                                    </Badge>
                                  )}
                                  {r.appointment_date && (
                                    <div className="text-[10px] text-muted-foreground mt-0.5">
                                      {formatDate(r.appointment_date)}
                                    </div>
                                  )}
                                </div>
                              ) : (
                                <span className="text-muted-foreground text-[11px] italic">
                                  {t("admin.awaiting_appointment", "Awaiting booking")}
                                </span>
                              )}
                            </TableCell>

                            {/* Reward */}
                            <TableCell>
                              {r.reward_amount != null && r.reward_amount > 0 ? (
                                <div className="font-semibold text-emerald-600 dark:text-emerald-400">
                                  {r.reward_amount} {r.reward_currency || "USD"}
                                </div>
                              ) : (
                                <span className="text-muted-foreground text-[11px]">
                                  {editReferrerReward} {editCurrency} ({t("admin.pending_reward", "on completion")})
                                </span>
                              )}
                              {r.qualified_at && (
                                <div className="text-[10px] text-muted-foreground">
                                  {formatDate(r.qualified_at)}
                                </div>
                              )}
                            </TableCell>

                            {/* Created At */}
                            <TableCell className="text-muted-foreground">
                              {r.created_at ? formatDateTime(r.created_at) : "—"}
                            </TableCell>

                            {/* Actions */}
                            <TableCell className="text-end">
                              {r.status === "pending" ? (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => setQualifyingReferral(r)}
                                  className="text-xs h-7 border-emerald-500/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10 gap-1"
                                  data-testid={`button-qualify-${r.id}`}
                                >
                                  <ShieldCheck className="h-3 w-3" />
                                  {t("admin.manually_qualify", "Qualify & Credit")}
                                </Button>
                              ) : (
                                <span className="text-[11px] text-emerald-600 font-medium flex items-center justify-end gap-1">
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                  {t("admin.rewarded", "Rewarded")}
                                </span>
                              )}
                            </TableCell>
                          </TableRow>
                        );
                      })
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ── TAB 2: Leaderboard ─────────────────────────────────────────────── */}
        <TabsContent value="leaderboard" className="space-y-4">
          <Card className="border shadow-sm">
            <CardHeader>
              <CardTitle className="text-base font-semibold flex items-center gap-2">
                <Award className="h-5 w-5 text-amber-500" />
                {t("admin.top_advocates", "Top Referrers & Brand Ambassadors")}
              </CardTitle>
              <CardDescription className="text-xs">
                {t(
                  "admin.top_advocates_desc",
                  "Members who have brought the highest number of new active clients to the platform."
                )}
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow className="text-xs bg-muted/40">
                    <TableHead className="w-16">{t("admin.rank", "Rank")}</TableHead>
                    <TableHead>{t("admin.member_name", "Member Name")}</TableHead>
                    <TableHead>{t("admin.email", "Email")}</TableHead>
                    <TableHead>{t("admin.referral_code", "Referral Code")}</TableHead>
                    <TableHead className="text-end">{t("admin.successful_referrals", "Referrals Completed")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {leaderboardLoading ? (
                    <TableRow>
                      <TableCell colSpan={5} className="text-center py-8 text-muted-foreground text-sm">
                        <RefreshCw className="h-5 w-5 animate-spin mx-auto mb-2 text-primary" />
                        {t("common.loading", "Loading leaderboard...")}
                      </TableCell>
                    </TableRow>
                  ) : leaderboard.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={5} className="text-center py-10 text-muted-foreground text-sm">
                        <Award className="h-8 w-8 mx-auto mb-2 opacity-40 text-amber-500" />
                        <p>{t("admin.no_leaderboard_yet", "No qualified referrals recorded yet.")}</p>
                      </TableCell>
                    </TableRow>
                  ) : (
                    leaderboard.map((row, index) => {
                      const name =
                        [row.firstName || row.first_name, row.lastName || row.last_name]
                          .filter(Boolean)
                          .join(" ") || t("admin.unknown", "Unknown Member");
                      const count = row.qualifiedCount ?? row.qualified_count ?? row.referralCount ?? row.referral_count ?? 0;
                      const pendingCount = row.pendingCount ?? row.pending_count ?? 0;
                      const credits = row.totalCredits ?? row.total_credits ?? row.totalRewards ?? row.total_rewards ?? 0;
                      const code = row.referralCode || row.referral_code || "—";

                      return (
                        <TableRow key={row.id || row.userId || index} className="text-xs">
                          <TableCell className="font-bold">
                            {index === 0 && <Badge className="bg-amber-500 text-white">#1</Badge>}
                            {index === 1 && <Badge className="bg-slate-400 text-white">#2</Badge>}
                            {index === 2 && <Badge className="bg-amber-700 text-white">#3</Badge>}
                            {index > 2 && <span className="text-muted-foreground ps-2">#{index + 1}</span>}
                          </TableCell>
                          <TableCell className="font-medium text-foreground">{name}</TableCell>
                          <TableCell className="text-muted-foreground">{row.email || "—"}</TableCell>
                          <TableCell>
                            <span className="font-mono text-xs bg-muted px-2 py-0.5 rounded">
                              {code}
                            </span>
                          </TableCell>
                          <TableCell className="text-end font-semibold text-emerald-600">
                            {count} {count === 1 ? "qualified" : "qualified"}
                            {pendingCount > 0 && (
                              <span className="text-muted-foreground font-normal ms-1.5">
                                ({pendingCount} pending)
                              </span>
                            )}
                            {credits > 0 && (
                              <div className="text-[11px] text-muted-foreground font-normal">
                                {credits} {row.currency || settings?.rewardCurrency || "USD"} earned
                              </div>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ── TAB 3: How It Works & Architecture ────────────────────────────── */}
        <TabsContent value="guide" className="space-y-4">
          <Card className="border shadow-sm">
            <CardHeader>
              <CardTitle className="text-base font-semibold flex items-center gap-2">
                <HelpCircle className="h-5 w-5 text-primary" />
                {t("admin.referral_architecture_title", "How the Referral System Works & Where Everything Is")}
              </CardTitle>
              <CardDescription className="text-xs">
                {t("admin.referral_architecture_desc", "Comprehensive guide to referral codes, invitation links, qualification hooks, and wallet credits.")}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6 text-sm">
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div className="p-4 rounded-xl border bg-card space-y-2">
                  <div className="h-8 w-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center font-bold text-sm">
                    1
                  </div>
                  <h4 className="font-semibold text-foreground text-sm">
                    {t("admin.step1_title", "Member Gets Code")}
                  </h4>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    Every registered member receives a unique alphanumeric referral code on their{" "}
                    <code className="text-primary font-mono text-[11px]">/referrals</code> page along with an invitation link.
                  </p>
                </div>

                <div className="p-4 rounded-xl border bg-card space-y-2">
                  <div className="h-8 w-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center font-bold text-sm">
                    2
                  </div>
                  <h4 className="font-semibold text-foreground text-sm">
                    {t("admin.step2_title", "Friend Registers")}
                  </h4>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    The friend enters the code during signup (or opens the invite link). A record is created in the{" "}
                    <code className="text-primary font-mono text-[11px]">referrals</code> table with status{" "}
                    <span className="text-amber-600 font-semibold">pending</span>.
                  </p>
                </div>

                <div className="p-4 rounded-xl border bg-card space-y-2">
                  <div className="h-8 w-8 rounded-lg bg-emerald-500/10 text-emerald-600 flex items-center justify-center font-bold text-sm">
                    3
                  </div>
                  <h4 className="font-semibold text-foreground text-sm">
                    {t("admin.step3_title", "First Booking Completed")}
                  </h4>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    When the new member completes their first appointment (verified via 4-digit session code), the system triggers{" "}
                    <code className="text-emerald-600 font-mono text-[11px]">promoteReferralToQualified()</code>.
                  </p>
                </div>

                <div className="p-4 rounded-xl border bg-card space-y-2">
                  <div className="h-8 w-8 rounded-lg bg-emerald-500/10 text-emerald-600 flex items-center justify-center font-bold text-sm">
                    4
                  </div>
                  <h4 className="font-semibold text-foreground text-sm">
                    {t("admin.step4_title", "Instant Wallet Credit")}
                  </h4>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    The referrer receives their reward ({editReferrerReward} {editCurrency}) and the referee receives welcome credit ({editReferredReward} {editCurrency}) directly in their Golden Life wallet.
                  </p>
                </div>
              </div>

              <div className="border-t pt-4 space-y-3">
                <h4 className="font-semibold text-foreground text-sm flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-primary" />
                  {t("admin.admin_controls_summary", "Admin Controls & Overrides")}
                </h4>
                <ul className="text-xs text-muted-foreground space-y-2 list-disc list-inside leading-relaxed">
                  <li>
                    <strong className="text-foreground">Program Toggle:</strong> You can enable or pause the referral program at any time using the switch above without losing existing records.
                  </li>
                  <li>
                    <strong className="text-foreground">Reward Customization:</strong> Adjust both the referrer reward amount and referee welcome credit amount, as well as the platform payout currency.
                  </li>
                  <li>
                    <strong className="text-foreground">Manual Qualification:</strong> If a member completed an offline appointment, or had an issue with automated checkout, use the <em>Qualify & Credit</em> button on the Referral Records table to credit both accounts immediately.
                  </li>
                </ul>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* ── Manual Qualify Dialog ────────────────────────────────────────────── */}
      <Dialog
        open={!!qualifyingReferral}
        onOpenChange={(open) => {
          if (!open) setQualifyingReferral(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-semibold">
              <ShieldCheck className="h-5 w-5 text-emerald-600" />
              {t("admin.confirm_manual_qualification", "Confirm Manual Referral Qualification")}
            </DialogTitle>
            <DialogDescription className="text-xs">
              {t(
                "admin.confirm_qualify_desc",
                "This action will immediately mark the referral as Qualified and credit both users' in-app wallets."
              )}
            </DialogDescription>
          </DialogHeader>

          {qualifyingReferral && (
            <div className="space-y-3 py-2 text-xs">
              <div className="p-3 bg-muted/40 rounded-lg space-y-2 border">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">{t("admin.referrer", "Referrer")}:</span>
                  <span className="font-semibold text-foreground">
                    {[qualifyingReferral.referrer_first_name, qualifyingReferral.referrer_last_name]
                      .filter(Boolean)
                      .join(" ")}{" "}
                    ({qualifyingReferral.referrer_email})
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">{t("admin.referred_member", "Referred")}:</span>
                  <span className="font-semibold text-foreground">
                    {[qualifyingReferral.referred_first_name, qualifyingReferral.referred_last_name]
                      .filter(Boolean)
                      .join(" ")}{" "}
                    ({qualifyingReferral.referred_email})
                  </span>
                </div>
                <div className="flex justify-between border-t pt-2">
                  <span className="text-muted-foreground">{t("admin.wallet_credits_to_issue", "Credits to disburse")}:</span>
                  <span className="font-bold text-emerald-600">
                    +{editReferrerReward} {editCurrency} {t("admin.to_each", "each")}
                  </span>
                </div>
              </div>
            </div>
          )}

          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setQualifyingReferral(null)}
              disabled={qualifyMutation.isPending}
            >
              {t("common.cancel", "Cancel")}
            </Button>
            <Button
              type="button"
              size="sm"
              className="bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5"
              onClick={() => qualifyingReferral && qualifyMutation.mutate(qualifyingReferral.id)}
              disabled={qualifyMutation.isPending}
              data-testid="button-confirm-qualify"
            >
              {qualifyMutation.isPending ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Check className="h-3.5 w-3.5" />
              )}
              {t("admin.confirm_and_credit", "Confirm & Disburse Credits")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
export default AdminReferralsPanel;
