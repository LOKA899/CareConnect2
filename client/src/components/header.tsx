import { Link, useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ThemeToggle } from "./theme-toggle";
import { useAuth } from "@/lib/auth";
import { useQuery } from "@tanstack/react-query";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { AvatarSM } from "@/components/ui/provider-image";
import { User, Calendar, LogOut, Settings, LayoutDashboard, Menu, X, Stethoscope, MessageSquare, Bell, Languages, Wallet, LifeBuoy, Search, HeartPulse, Sparkles, Activity, UserRound, Tag, Users, Gift, FileText, TrendingUp, Share2, Star, Crown, Bug, Home, Command } from "lucide-react";
import { useCurrency } from "@/lib/currency";
import { isAdminRole } from "@/lib/roles";
import { getRoleHomePath } from "@/lib/navigation";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { changeAppLanguage } from "@/lib/i18n";
import { useSiteBranding } from "@/hooks/use-site-branding";

function WalletBadge() {
  const { t } = useTranslation();
  const [, navigate] = useLocation();
  const { format: fmtWallet } = useCurrency();
  const { data, isLoading } = useQuery<{ balance: string; currency: string }>({
    queryKey: ["/api/wallet"],
    refetchInterval: 60000,
    staleTime: 30000,
  });
  const balance = data ? Number(data.balance ?? 0) : 0;
  return (
    <Button
      variant="ghost"
      size="sm"
      className="hidden sm:inline-flex h-9 gap-1.5 px-2.5 rounded-full bg-gradient-to-r from-emerald-500/15 to-teal-500/15 hover:from-emerald-500/25 hover:to-teal-500/25 border border-emerald-500/30"
      onClick={() => navigate("/wallet")}
      data-testid="button-header-wallet"
      aria-label={t("common.wallet", "Wallet")}
    >
      <Wallet className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
      <span className="text-xs font-bold tabular-nums text-emerald-700 dark:text-emerald-300">
        {isLoading ? "…" : fmtWallet(balance)}
      </span>
    </Button>
  );
}

function NotificationBell() {
  const [, navigate] = useLocation();
  const { t } = useTranslation();
  const { data } = useQuery<{ count: number }>({
    queryKey: ["/api/notifications/unread-count"],
    staleTime: 60_000,
  });
  const count = data?.count ?? 0;
  return (
    <Button
      variant="ghost"
      size="icon"
      className="relative h-9 w-9 rounded-full bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30"
      onClick={() => navigate("/notifications")}
      data-testid="button-notification-bell"
      aria-label={t("common.notifications", "Notifications")}
    >
      <Bell className="h-4 w-4 text-amber-600 dark:text-amber-400" />
      {count > 0 && (
        <Badge
          className="absolute -top-1 ltr:-right-1 rtl:-left-1 h-4 min-w-[16px] px-1 text-[10px] font-extrabold flex items-center justify-center rounded-full bg-rose-600 text-white ring-2 ring-background shadow-lg"
          data-testid="badge-notification-count"
        >
          {count > 99 ? "99+" : count}
        </Badge>
      )}
    </Button>
  );
}

export function Header() {
  const { user, isAuthenticated, isLoading: authLoading, logout } = useAuth();
  const [, navigate] = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const { t, i18n } = useTranslation();
  const { data: branding } = useSiteBranding();
  const { data: chatUnread } = useQuery<{ total: number }>({
    queryKey: ["/api/chat/unread-counts"],
    enabled: isAuthenticated,
    staleTime: 60_000,
  });
  const unreadChatCount = chatUnread?.total ?? 0;

  const handleLogout = async () => {
    await logout();
    navigate("/", { replace: true });
  };

  const changeLanguage = (lng: string) => {
    if (lng === i18n.language?.split("-")[0]) return;
    void changeAppLanguage(lng);
    if (user) {
      // Best-effort persist of language preference; ignore errors silently.
      void fetch("/api/auth/profile", {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ languagePreference: lng }),
      }).catch(() => {});
    }
  };

  const getInitials = (firstName?: string, lastName?: string) => {
    return `${firstName?.charAt(0) || ""}${lastName?.charAt(0) || ""}`.toUpperCase() || "U";
  };

  const getDashboardLink = () => {
    if (user?.role === "provider") return "/provider/dashboard";
    if (isAdminRole(user?.role)) return "/admin";
    return "/patient/dashboard";
  };

  const homeHref = isAuthenticated && user ? getRoleHomePath(user.role) : "/";

  return (
    <header className="sticky top-0 z-50 w-full border-b border-border/80 bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80">
      <div className="container mx-auto flex h-16 items-center justify-between gap-2 sm:gap-4 px-3 sm:px-4">
        <Link href={homeHref} className="flex items-center gap-2 sm:gap-2.5 group flex-shrink-0 whitespace-nowrap" data-testid="link-home">
          {branding?.logoUrl ? (
            <img
              src={branding.logoUrl}
              alt="Golden Life"
              className="h-8 sm:h-9 max-w-[140px] sm:max-w-[160px] w-auto object-contain transition-transform group-hover:scale-[1.02]"
            />
          ) : (
            <span className="flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm transition-transform group-hover:scale-[1.02]">
              <HeartPulse className="h-4 w-4 sm:h-5 sm:w-5" strokeWidth={2.25} />
            </span>
          )}
          <span className="text-lg sm:text-xl font-bold tracking-tight text-foreground">
            Golden Life
          </span>
        </Link>

        <nav className="hidden md:flex items-center gap-1 lg:gap-2">
          <Link
            href="/providers"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium whitespace-nowrap shrink-0 text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors"
            data-testid="link-providers"
          >
            <Search className="h-3.5 w-3.5" />
            {t("common.search")}
          </Link>
          <Link
            href="/services"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium whitespace-nowrap shrink-0 text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors"
            data-testid="link-services"
          >
            <Tag className="h-3.5 w-3.5" />
            {t("common.services", "Services")}
          </Link>
          <Link
            href="/group-sessions"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium whitespace-nowrap shrink-0 text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors"
            data-testid="link-group-sessions"
          >
            <Users className="h-3.5 w-3.5" />
            {t("common.groups", "Groups")}
          </Link>
          <Link
            href="/providers?type=physician"
            className="hidden xl:flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium whitespace-nowrap shrink-0 text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors"
            data-testid="link-physicians"
          >
            <Stethoscope className="h-3.5 w-3.5" />
            {t("common.physicians", "Physicians")}
          </Link>
          <Link
            href="/providers?type=rehabilitation"
            className="hidden 2xl:flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium whitespace-nowrap shrink-0 text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors"
            data-testid="link-rehabilitation"
          >
            <Activity className="h-3.5 w-3.5" />
            {t("common.rehabilitation_pros", "Rehab")}
          </Link>
          <Link
            href="/providers?type=nursing"
            className="hidden 2xl:flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium whitespace-nowrap shrink-0 text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors"
            data-testid="link-nursing"
          >
            <UserRound className="h-3.5 w-3.5" />
            {t("common.nursing_pros", "Nursing")}
          </Link>
        </nav>

        <div className="flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" className="h-9 gap-1.5 rounded-full bg-cyan-500/10 hover:bg-cyan-500/20 border border-cyan-500/30 px-2.5" data-testid="button-language">
                <Languages className="h-4 w-4 text-cyan-600 dark:text-cyan-400 shrink-0" />
                <span className="text-xs font-semibold text-cyan-700 dark:text-cyan-300 uppercase tracking-wide">
                  {i18n.language?.slice(0, 2) || "en"}
                </span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" collisionPadding={8} className="min-w-[150px]">
              {[
                { code: "en", label: "English", native: "English" },
                { code: "hu", label: "Hungarian", native: "Magyar" },
                { code: "fa", label: "Persian", native: "فارسی" },
              ].map(({ code, native }) => {
                const isActive = (i18n.language || "en").startsWith(code);
                return (
                  <DropdownMenuItem
                    key={code}
                    onClick={() => changeLanguage(code)}
                    className="flex items-center justify-between gap-3"
                    data-testid={`lang-option-${code}`}
                  >
                    <span>{native}</span>
                    {isActive && <span className="h-1.5 w-1.5 rounded-full bg-primary shrink-0" />}
                  </DropdownMenuItem>
                );
              })}
            </DropdownMenuContent>
          </DropdownMenu>

          <ThemeToggle />

          {isAuthenticated && user?.role !== "provider" && <WalletBadge />}
          {isAuthenticated && <NotificationBell />}

          {authLoading ? (
            <div className="h-9 w-9 rounded-full bg-muted animate-pulse" data-testid="auth-loading" />
          ) : isAuthenticated ? (
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" className="relative h-9 w-9 rounded-full p-0" data-testid="button-user-menu">
                  <AvatarSM
                    src={user?.avatarUrl}
                    name={`${user?.firstName ?? ""} ${user?.lastName ?? ""}`.trim()}
                    className="h-9 w-9"
                  />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent className="w-60 max-h-[78dvh] overflow-y-auto" align="end" collisionPadding={8} forceMount>
                <div className="flex items-center gap-2.5 p-2">
                  <AvatarSM
                    src={user?.avatarUrl}
                    name={`${user?.firstName ?? ""} ${user?.lastName ?? ""}`.trim()}
                    className="h-8 w-8"
                  />
                  <div className="flex flex-col space-y-0.5 min-w-0">
                    <p className="text-sm font-medium flex items-center gap-1 truncate">
                      {user?.firstName} {user?.lastName}
                      {(user as any)?.countryCode === "HU" && <span title={t("common.country_hungary", "Hungary")} data-testid="badge-country">🇭🇺</span>}
                      {(user as any)?.countryCode === "IR" && <span title={t("common.country_iran", "Iran")} data-testid="badge-country">🇮🇷</span>}
                    </p>
                    <p className="text-xs text-muted-foreground truncate">{user?.email}</p>
                  </div>
                </div>
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="text-[11px] font-semibold text-muted-foreground py-1">
                  {t("common.workspace", "Workspace")}
                </DropdownMenuLabel>
                <DropdownMenuItem asChild>
                  {isAdminRole(user?.role) ? (
                    <Link href="/admin" className="cursor-pointer">
                      <LayoutDashboard className="me-2 h-4 w-4" />
                      {t("common.dashboard")}
                    </Link>
                  ) : user?.role === "provider" ? (
                    <Link href="/provider/dashboard" className="cursor-pointer">
                      <LayoutDashboard className="me-2 h-4 w-4" />
                      {t("common.dashboard")}
                    </Link>
                  ) : (
                    <Link href="/patient/dashboard" className="cursor-pointer">
                      <LayoutDashboard className="me-2 h-4 w-4" />
                      {t("common.dashboard")}
                    </Link>
                  )}
                </DropdownMenuItem>
                {isAdminRole(user?.role) && (
                  <DropdownMenuItem asChild>
                    <Link href="/admin/home" className="cursor-pointer" data-testid="link-admin-home-menu">
                      <Command className="me-2 h-4 w-4 text-indigo-500" />
                       <span className="text-indigo-600 dark:text-indigo-400 font-medium">{t("common.command_center", "Command Center")}</span>
                    </Link>
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem asChild>
                  <Link href="/appointments" className="cursor-pointer" data-testid="link-appointments">
                    <Calendar className="me-2 h-4 w-4" />
                    {t("common.my_appointments")}
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link href="/messages" className="cursor-pointer" data-testid="link-messages">
                    <MessageSquare className="me-2 h-4 w-4" />
                    {t("common.messages")}
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link href="/notifications" className="cursor-pointer" data-testid="link-notifications">
                    <Bell className="me-2 h-4 w-4" />
                    {t("common.notifications")}
                  </Link>
                </DropdownMenuItem>
                {user?.role !== "provider" && (
                  <DropdownMenuItem asChild>
                    <Link href="/profile" className="cursor-pointer" data-testid="link-profile">
                      <User className="me-2 h-4 w-4" />
                      {t("common.profile_label", "Profile")}
                    </Link>
                  </DropdownMenuItem>
                )}
                {user?.role !== "provider" && (
                  <DropdownMenuItem asChild>
                    <Link href="/settings" className="cursor-pointer" data-testid="link-settings">
                      <Settings className="me-2 h-4 w-4" />
                      {t("common.settings")}
                    </Link>
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem asChild>
                  <Link href="/support/tickets" className="cursor-pointer" data-testid="link-support-tickets">
                    <LifeBuoy className="me-2 h-4 w-4" />
                    {t("common.support_tickets", "My support tickets")}
                  </Link>
                </DropdownMenuItem>
                {user?.role === "provider" && (
                  <DropdownMenuItem asChild>
                    <Link href="/packages" className="cursor-pointer" data-testid="link-packages-menu">
                      <Gift className="me-2 h-4 w-4 text-violet-500" />
                       <span className="text-violet-600 dark:text-violet-400 font-medium">{t("common.membership_packages", "Membership Packages")}</span>
                    </Link>
                  </DropdownMenuItem>
                )}
                {/* Patient-only extras */}
                {user?.role === "patient" && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem asChild>
                      <Link href="/health-records" className="cursor-pointer" data-testid="link-health-records-menu">
                        <Activity className="me-2 h-4 w-4 text-indigo-500" />
                         {t("common.health_records", "Health Records")}
                      </Link>
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild>
                      <Link href="/my-reviews" className="cursor-pointer" data-testid="link-my-reviews-menu">
                        <Star className="me-2 h-4 w-4 text-amber-500" />
                        {t("common.my_reviews", "My Reviews")}
                      </Link>
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild>
                      <Link href="/wallet" className="cursor-pointer" data-testid="link-wallet-menu">
                        <Wallet className="me-2 h-4 w-4 text-emerald-500" />
                        {t("common.wallet", "My Wallet")}
                      </Link>
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild>
                      <Link href="/my-documents" className="cursor-pointer" data-testid="link-my-documents-menu">
                        <FileText className="me-2 h-4 w-4 text-sky-500" />
                        {t("common.my_documents", "My Documents")}
                      </Link>
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild>
                      <Link href="/referrals" className="cursor-pointer" data-testid="link-referrals-menu">
                        <Share2 className="me-2 h-4 w-4 text-orange-500" />
                        {t("common.referrals", "Referrals")}
                      </Link>
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild>
                      <Link href="/gift-cards" className="cursor-pointer" data-testid="link-gift-cards-menu">
                        <Gift className="me-2 h-4 w-4 text-pink-500" />
                        {t("common.gift_cards", "Gift Cards")}
                      </Link>
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild>
                      <Link href="/membership" className="cursor-pointer" data-testid="link-membership-menu">
                        <Crown className="me-2 h-4 w-4 text-violet-500" />
                        {t("common.my_memberships", "My Memberships")}
                      </Link>
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild>
                      <Link href="/waitlist" className="cursor-pointer" data-testid="link-waitlist-menu">
                        <Bell className="me-2 h-4 w-4 text-cyan-500" />
                        {t("common.waitlist", "My Waitlist")}
                      </Link>
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild>
                      <Link href="/family-members" className="cursor-pointer" data-testid="link-family-members-menu">
                        <Users className="me-2 h-4 w-4 text-teal-500" />
                        {t("common.family_members", "Family Members")}
                      </Link>
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild>
                      <Link href="/my-reports" className="cursor-pointer" data-testid="link-my-reports-menu">
                        <Bug className="me-2 h-4 w-4 text-rose-500" />
                        {t("common.my_reports", "My Reports")}
                      </Link>
                    </DropdownMenuItem>
                  </>
                )}
                {/* Provider-only extras */}
                {user?.role === "provider" && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem asChild>
                      <Link href="/provider/home" className="cursor-pointer" data-testid="link-provider-home-menu">
                        <Home className="me-2 h-4 w-4 text-indigo-500" />
                        <span className="text-indigo-600 dark:text-indigo-400 font-medium">{t("common.home", "Home")}</span>
                      </Link>
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild>
                      <Link href="/provider/earnings" className="cursor-pointer" data-testid="link-provider-earnings-menu">
                        <TrendingUp className="me-2 h-4 w-4 text-emerald-500" />
                        {t("common.earnings_reports", "Earnings & Reports")}
                      </Link>
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild>
                      <Link href="/provider/clinical" className="cursor-pointer" data-testid="link-clinical-dashboard-menu">
                        <Stethoscope className="me-2 h-4 w-4 text-blue-500" />
                        {t("common.clinical_dashboard", "Clinical Dashboard")}
                      </Link>
                    </DropdownMenuItem>
                  </>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={handleLogout} className="cursor-pointer text-destructive" data-testid="button-logout">
                  <LogOut className="me-2 h-4 w-4" />
                  {t("common.logout")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <div className="hidden md:flex items-center gap-2">
              <Button variant="ghost" asChild className="font-semibold text-foreground hover:bg-muted/60 whitespace-nowrap" data-testid="button-login">
                <Link href="/login">{t("common.login")}</Link>
              </Button>
              <Button asChild className="font-semibold whitespace-nowrap" data-testid="button-register">
                <Link href="/register">
                  {t("common.get_started")}
                </Link>
              </Button>
            </div>
          )}

          <Button
            variant="ghost"
            size="icon"
            className="md:hidden h-11 w-11"
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            data-testid="button-mobile-menu"
          >
            {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </Button>
        </div>
      </div>

      {mobileMenuOpen && (
        <div className="md:hidden border-t bg-background p-4 space-y-4 max-h-[calc(100dvh-4rem)] overflow-y-auto overscroll-contain pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          {/* Quick access to AI Assistant & Support chat on mobile */}
          <div className={`grid gap-2 ${isAuthenticated ? "grid-cols-2" : "grid-cols-1"}`}>
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                window.dispatchEvent(new Event("open-ai-chat"));
              }}
              className="flex items-center justify-center gap-2 min-h-[44px] px-3 rounded-xl text-sm font-semibold text-primary-foreground bg-primary shadow-sm active:scale-[0.98] transition-transform"
              data-testid="mobile-button-ai-chat"
            >
              <Sparkles className="h-4 w-4 shrink-0" />
              <span className="truncate">{t("ai_chat.title", "AI Assistant")}</span>
            </button>
            {isAuthenticated && (
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  window.dispatchEvent(new Event("open-chat"));
                }}
                className="relative flex items-center justify-center gap-2 min-h-[44px] px-3 rounded-xl text-sm font-semibold text-foreground bg-muted hover:bg-muted/80 border border-border/80 active:scale-[0.98] transition-transform"
                data-testid="mobile-button-support-chat"
              >
                <MessageSquare className="h-4 w-4 shrink-0 text-primary" />
                <span className="truncate">{t("common.messages", "Support")}</span>
                {unreadChatCount > 0 && (
                  <span className="ms-1 inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold">
                    {unreadChatCount > 99 ? "99+" : unreadChatCount}
                  </span>
                )}
              </button>
            )}
          </div>

          <nav className="space-y-2">
            <div className="grid grid-cols-3 gap-1.5">
              <Link
                href="/providers"
                className="flex items-center justify-center gap-1.5 min-h-[44px] px-2 rounded-xl border border-border/70 bg-card text-xs font-semibold text-foreground hover:border-primary/40 transition-colors"
                onClick={() => setMobileMenuOpen(false)}
                data-testid="mobile-link-providers"
              >
                <Search className="h-3.5 w-3.5 text-primary shrink-0" />
                <span className="truncate">{t("common.search")}</span>
              </Link>
              <Link
                href="/services"
                className="flex items-center justify-center gap-1.5 min-h-[44px] px-2 rounded-xl border border-border/70 bg-card text-xs font-semibold text-foreground hover:border-primary/40 transition-colors"
                onClick={() => setMobileMenuOpen(false)}
                data-testid="mobile-link-services"
              >
                <Tag className="h-3.5 w-3.5 text-primary shrink-0" />
                <span className="truncate">{t("common.services", "Services")}</span>
              </Link>
              <Link
                href="/group-sessions"
                className="flex items-center justify-center gap-1.5 min-h-[44px] px-2 rounded-xl border border-border/70 bg-card text-xs font-semibold text-foreground hover:border-primary/40 transition-colors"
                onClick={() => setMobileMenuOpen(false)}
                data-testid="mobile-link-group-sessions"
              >
                <Users className="h-3.5 w-3.5 text-primary shrink-0" />
                <span className="truncate">{t("common.groups", "Groups")}</span>
              </Link>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <Link
                href="/providers?type=physician"
                className="flex items-center gap-2 min-h-[44px] px-3 rounded-xl text-xs font-medium text-foreground bg-muted/40 hover:bg-muted transition-colors"
                onClick={() => setMobileMenuOpen(false)}
                data-testid="mobile-link-physicians"
              >
                <Stethoscope className="h-3.5 w-3.5 text-primary shrink-0" />
                <span className="truncate">{t("common.physicians", "Medical Doctors")}</span>
              </Link>
              <Link
                href="/providers?type=mental_health"
                className="flex items-center gap-2 min-h-[44px] px-3 rounded-xl text-xs font-medium text-foreground bg-muted/40 hover:bg-muted transition-colors"
                onClick={() => setMobileMenuOpen(false)}
                data-testid="mobile-link-mental-health"
              >
                <Activity className="h-3.5 w-3.5 text-primary shrink-0" />
                <span className="truncate">{t("common.mental_health_pros", "Mental Health")}</span>
              </Link>
              <Link
                href="/providers?type=rehabilitation"
                className="flex items-center gap-2 min-h-[44px] px-3 rounded-xl text-xs font-medium text-foreground bg-muted/40 hover:bg-muted transition-colors"
                onClick={() => setMobileMenuOpen(false)}
                data-testid="mobile-link-rehabilitation"
              >
                <Activity className="h-3.5 w-3.5 text-primary shrink-0" />
                <span className="truncate">{t("common.rehabilitation_pros", "Physical Therapy")}</span>
              </Link>
              <Link
                href="/providers?type=nursing"
                className="flex items-center gap-2 min-h-[44px] px-3 rounded-xl text-xs font-medium text-foreground bg-muted/40 hover:bg-muted transition-colors"
                onClick={() => setMobileMenuOpen(false)}
                data-testid="mobile-link-nursing"
              >
                <UserRound className="h-3.5 w-3.5 text-primary shrink-0" />
                <span className="truncate">{t("common.nursing_pros", "Nursing")}</span>
              </Link>
            </div>
          </nav>

          {/* Authenticated mobile nav */}
          {!authLoading && isAuthenticated && (
            <div className="space-y-3 pt-3 border-t">
              <div className="grid grid-cols-2 gap-1.5">
                <Link
                  href={getDashboardLink()}
                  className="flex items-center gap-2 min-h-[44px] px-3 rounded-xl text-sm font-semibold bg-primary/10 text-primary"
                  onClick={() => setMobileMenuOpen(false)}
                  data-testid="mobile-link-dashboard"
                >
                  <LayoutDashboard className="h-4 w-4 shrink-0" />
                  <span className="truncate">{t("common.dashboard")}</span>
                </Link>
                <Link
                  href="/appointments"
                  className="flex items-center gap-2 min-h-[44px] px-3 rounded-xl text-sm font-medium bg-muted/40 hover:bg-muted"
                  onClick={() => setMobileMenuOpen(false)}
                  data-testid="mobile-link-appointments"
                >
                  <Calendar className="h-4 w-4 text-primary shrink-0" />
                  <span className="truncate">{t("common.my_appointments")}</span>
                </Link>
                <Link
                  href="/messages"
                  className="flex items-center gap-2 min-h-[44px] px-3 rounded-xl text-sm font-medium bg-muted/40 hover:bg-muted"
                  onClick={() => setMobileMenuOpen(false)}
                  data-testid="mobile-link-messages"
                >
                  <MessageSquare className="h-4 w-4 text-primary shrink-0" />
                  <span className="truncate">{t("common.messages")}</span>
                </Link>
                <Link
                  href="/notifications"
                  className="flex items-center gap-2 min-h-[44px] px-3 rounded-xl text-sm font-medium bg-muted/40 hover:bg-muted"
                  onClick={() => setMobileMenuOpen(false)}
                  data-testid="mobile-link-notifications"
                >
                  <Bell className="h-4 w-4 text-primary shrink-0" />
                  <span className="truncate">{t("common.notifications")}</span>
                </Link>
              </div>

              {user?.role === "patient" && (
                <div className="grid grid-cols-2 gap-1.5">
                  <Link href="/wallet" className="flex items-center gap-2 min-h-[44px] px-3 rounded-xl text-xs font-medium border border-border/60 hover:bg-muted" onClick={() => setMobileMenuOpen(false)} data-testid="mobile-link-wallet">
                    <Wallet className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                    <span className="truncate">{t("common.wallet", "My Wallet")}</span>
                  </Link>
                  <Link href="/membership" className="flex items-center gap-2 min-h-[44px] px-3 rounded-xl text-xs font-medium border border-border/60 hover:bg-muted" onClick={() => setMobileMenuOpen(false)} data-testid="mobile-link-membership">
                    <Crown className="h-3.5 w-3.5 text-violet-600 shrink-0" />
                    <span className="truncate">{t("common.my_memberships", "My Memberships")}</span>
                  </Link>
                  <Link href="/health-records" className="flex items-center gap-2 min-h-[44px] px-3 rounded-xl text-xs font-medium border border-border/60 hover:bg-muted" onClick={() => setMobileMenuOpen(false)} data-testid="mobile-link-health-records">
                    <Activity className="h-3.5 w-3.5 text-indigo-600 shrink-0" />
                    <span className="truncate">{t("common.health_records", "Health Records")}</span>
                  </Link>
                  <Link href="/family-members" className="flex items-center gap-2 min-h-[44px] px-3 rounded-xl text-xs font-medium border border-border/60 hover:bg-muted" onClick={() => setMobileMenuOpen(false)} data-testid="mobile-link-family-members">
                    <Users className="h-3.5 w-3.5 text-teal-600 shrink-0" />
                    <span className="truncate">{t("common.family_members", "Family Members")}</span>
                  </Link>
                  <Link href="/my-documents" className="flex items-center gap-2 min-h-[44px] px-3 rounded-xl text-xs font-medium border border-border/60 hover:bg-muted" onClick={() => setMobileMenuOpen(false)} data-testid="mobile-link-my-documents">
                    <FileText className="h-3.5 w-3.5 text-sky-600 shrink-0" />
                    <span className="truncate">{t("common.my_documents", "My Documents")}</span>
                  </Link>
                  <Link href="/my-reviews" className="flex items-center gap-2 min-h-[44px] px-3 rounded-xl text-xs font-medium border border-border/60 hover:bg-muted" onClick={() => setMobileMenuOpen(false)} data-testid="mobile-link-my-reviews">
                    <Star className="h-3.5 w-3.5 text-amber-500 shrink-0" />
                    <span className="truncate">{t("common.my_reviews", "My Reviews")}</span>
                  </Link>
                  <Link href="/referrals" className="flex items-center gap-2 min-h-[44px] px-3 rounded-xl text-xs font-medium border border-border/60 hover:bg-muted" onClick={() => setMobileMenuOpen(false)} data-testid="mobile-link-referrals">
                    <Share2 className="h-3.5 w-3.5 text-orange-500 shrink-0" />
                    <span className="truncate">{t("common.referrals", "Referrals")}</span>
                  </Link>
                  <Link href="/gift-cards" className="flex items-center gap-2 min-h-[44px] px-3 rounded-xl text-xs font-medium border border-border/60 hover:bg-muted" onClick={() => setMobileMenuOpen(false)} data-testid="mobile-link-gift-cards">
                    <Gift className="h-3.5 w-3.5 text-pink-500 shrink-0" />
                    <span className="truncate">{t("common.gift_cards", "Gift Cards")}</span>
                  </Link>
                  <Link href="/waitlist" className="flex items-center gap-2 min-h-[44px] px-3 rounded-xl text-xs font-medium border border-border/60 hover:bg-muted" onClick={() => setMobileMenuOpen(false)} data-testid="mobile-link-waitlist">
                    <Bell className="h-3.5 w-3.5 text-cyan-600 shrink-0" />
                    <span className="truncate">{t("common.waitlist", "My Waitlist")}</span>
                  </Link>
                  <Link href="/my-reports" className="flex items-center gap-2 min-h-[44px] px-3 rounded-xl text-xs font-medium border border-border/60 hover:bg-muted" onClick={() => setMobileMenuOpen(false)} data-testid="mobile-link-my-reports">
                    <Bug className="h-3.5 w-3.5 text-rose-500 shrink-0" />
                    <span className="truncate">{t("common.my_reports", "My Reports")}</span>
                  </Link>
                </div>
              )}

              {user?.role === "provider" && (
                <div className="grid grid-cols-2 gap-1.5">
                  <Link href="/provider/earnings" className="flex items-center gap-2 min-h-[44px] px-3 rounded-xl text-xs font-medium border border-border/60 hover:bg-muted" onClick={() => setMobileMenuOpen(false)} data-testid="mobile-link-provider-earnings">
                    <TrendingUp className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                    <span className="truncate">{t("common.earnings_reports", "Earnings & Reports")}</span>
                  </Link>
                  <Link href="/provider/clinical" className="flex items-center gap-2 min-h-[44px] px-3 rounded-xl text-xs font-medium border border-border/60 hover:bg-muted" onClick={() => setMobileMenuOpen(false)} data-testid="mobile-link-clinical-dashboard">
                    <Stethoscope className="h-3.5 w-3.5 text-blue-600 shrink-0" />
                    <span className="truncate">{t("common.clinical_dashboard", "Clinical Dashboard")}</span>
                  </Link>
                </div>
              )}

              <div className={`grid gap-1.5 ${user?.role !== "provider" ? "grid-cols-3" : "grid-cols-1"}`}>
                {user?.role !== "provider" && (
                  <>
                    <Link href="/profile" className="flex items-center justify-center gap-1.5 min-h-[44px] px-2 rounded-xl text-xs font-medium bg-muted/40 hover:bg-muted" onClick={() => setMobileMenuOpen(false)} data-testid="mobile-link-profile">
                      <User className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                      <span className="truncate">{t("common.profile_label", "Profile")}</span>
                    </Link>
                    <Link href="/settings" className="flex items-center justify-center gap-1.5 min-h-[44px] px-2 rounded-xl text-xs font-medium bg-muted/40 hover:bg-muted" onClick={() => setMobileMenuOpen(false)} data-testid="mobile-link-settings">
                      <Settings className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                      <span className="truncate">{t("common.settings")}</span>
                    </Link>
                  </>
                )}
                <button
                  className="flex items-center justify-center gap-1.5 min-h-[44px] px-2 rounded-xl text-xs font-semibold bg-destructive/10 hover:bg-destructive/15 text-destructive transition-colors"
                  onClick={() => { setMobileMenuOpen(false); handleLogout(); }}
                  data-testid="mobile-button-logout"
                >
                  <LogOut className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{t("common.logout")}</span>
                </button>
              </div>
            </div>
          )}

          {!authLoading && !isAuthenticated && (
            <div className="grid grid-cols-2 gap-2 pt-2 border-t">
              <Button variant="outline" asChild className="w-full min-h-[44px]" data-testid="mobile-button-login">
                <Link href="/login" onClick={() => setMobileMenuOpen(false)}>{t("common.login")}</Link>
              </Button>
              <Button asChild className="w-full min-h-[44px]" data-testid="mobile-button-register">
                <Link href="/register" onClick={() => setMobileMenuOpen(false)}>{t("common.get_started")}</Link>
              </Button>
            </div>
          )}
        </div>
      )}
    </header>
  );
}
export default Header;
