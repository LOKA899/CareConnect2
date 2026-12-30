import { Header } from "@/components/header";
import { Footer } from "@/components/footer";
import { PageBreadcrumbs } from "@/components/page-breadcrumbs";
import { useAuth } from "@/lib/auth";
import { buildLoginRedirectUrl } from "@/lib/navigation";
import { useLocation, Link } from "wouter";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { usePageTitle } from "@/hooks/use-page-title";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { showErrorModal } from "@/components/error-modal";
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { changeAppLanguage } from "@/lib/i18n";
import { subscribeToPush, unsubscribeFromPush, getPushCapability, getCurrentPushSubscription } from "@/lib/push";
import { Bell, Lock, Shield, Eye, EyeOff, Smartphone, MessageSquare, Mail, Monitor, Globe, Banknote, Clock, User as UserIcon } from "lucide-react";
import { QK } from "@/lib/query-keys";
import { MfaSecurityCard } from "@/components/security/MfaSecurityCard";
import { CURRENCY_CONFIGS, SUPPORTED_CURRENCY_CODES, nativeCurrencyForCountry } from "@shared/currency";

const COMMON_TIMEZONES = [
  "Pacific/Honolulu", "America/Anchorage", "America/Los_Angeles", "America/Denver",
  "America/Chicago", "America/New_York", "America/Toronto", "America/Mexico_City",
  "America/Sao_Paulo", "America/Buenos_Aires",
  "Atlantic/Azores", "Europe/London", "Europe/Lisbon", "Europe/Dublin",
  "Europe/Paris", "Europe/Berlin", "Europe/Madrid", "Europe/Rome", "Europe/Amsterdam",
  "Europe/Brussels", "Europe/Zurich", "Europe/Vienna", "Europe/Budapest",
  "Europe/Prague", "Europe/Warsaw", "Europe/Stockholm", "Europe/Helsinki",
  "Europe/Athens", "Europe/Istanbul", "Europe/Bucharest", "Europe/Moscow",
  "Africa/Cairo", "Africa/Johannesburg", "Africa/Lagos", "Africa/Nairobi",
  "Asia/Jerusalem", "Asia/Riyadh", "Asia/Dubai", "Asia/Tehran", "Asia/Karachi",
  "Asia/Kolkata", "Asia/Dhaka", "Asia/Bangkok", "Asia/Jakarta", "Asia/Singapore",
  "Asia/Hong_Kong", "Asia/Shanghai", "Asia/Taipei", "Asia/Tokyo", "Asia/Seoul",
  "Australia/Perth", "Australia/Sydney", "Australia/Melbourne",
  "Pacific/Auckland", "Pacific/Fiji", "UTC",
];

function tzOffsetLabel(tz: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "shortOffset" }).formatToParts(new Date());
    return (parts.find((p) => p.type === "timeZoneName")?.value ?? "").replace("GMT", "UTC");
  } catch { return ""; }
}

function getTimezoneOptions() {
  let zones: string[] = [];
  try { const s = (Intl as any).supportedValuesOf?.("timeZone") as string[] | undefined; if (s?.length) zones = s; } catch { /**/ }
  if (!zones.length) zones = COMMON_TIMEZONES;
  return zones
    .map((z) => { const off = tzOffsetLabel(z); return { value: z, label: off ? `(${off}) ${z.replace(/_/g, " ")}` : z.replace(/_/g, " ") }; })
    .sort((a, b) => a.label.localeCompare(b.label));
}

const timezoneOptions = getTimezoneOptions();

const CURRENCY_OPTIONS = SUPPORTED_CURRENCY_CODES.map((code) => ({
  code,
  label: `${code} (${CURRENCY_CONFIGS[code].symbol}) — ${CURRENCY_CONFIGS[code].name}`,
}));

export default function Settings() {
  const { isAuthenticated, user, isLoading: authLoading, refreshUser } = useAuth();
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const { t, i18n } = useTranslation();
  usePageTitle(t("settings.meta_title", "Settings"));

  const [pushCap, setPushCap] = useState<{ supported: boolean; configured: boolean }>({ supported: false, configured: false });
  const [pushSubscribed, setPushSubscribed] = useState(false);

  const { data: prefs } = useQuery<any>({ queryKey: QK.notificationPreferences(), enabled: isAuthenticated });
  const { data: caps } = useQuery<any>({ queryKey: QK.commsCapabilities() });

  useEffect(() => {
    getPushCapability().then((c) => setPushCap({ supported: c.supported, configured: c.configured }));
    getCurrentPushSubscription().then((sub) => setPushSubscribed(!!sub));
  }, []);

  const updatePrefs = useMutation({
    mutationFn: async (patch: Record<string, any>) => apiRequest("PATCH", "/api/notification-preferences", patch),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: QK.notificationPreferences() }),
    onError: () => showErrorModal({ title: t("settings_page.preference_save_failed"), context: "settings.updatePrefs" }),
  });

  const updateCurrency = useMutation({
    mutationFn: async (preferredCurrency: string) =>
      apiRequest("PATCH", "/api/auth/profile", { preferredCurrency }),
    onSuccess: async (_res, preferredCurrency) => {
      try {
        window.localStorage.setItem("preferredCurrency", preferredCurrency);
        window.dispatchEvent(new CustomEvent("goldenlife:currency-change"));
      } catch {}
      await refreshUser();
      toast({ title: t("settings_page.currency_updated"), description: t("settings_page.currency_updated_desc") });
    },
    onError: (e: any) =>
      showErrorModal({ title: t("settings_page.currency_update_failed"), description: e?.message, context: "settings.currency" }),
  });

  // Country switcher: PATCH the user's profile so all listing/search calls
  // start scoping to the new country immediately. We invalidate every query
  // because most lists are now country-scoped on the server.
  const updateCountry = useMutation({
    mutationFn: async (countryCode: "HU" | "IR") =>
      apiRequest("PATCH", "/api/auth/profile", { countryCode }),
    onSuccess: () => {
      queryClient.invalidateQueries();
      toast({ title: t("country.switcher_title"), description: t("country.switcher_help") });
    },
    onError: (e: any) =>
      showErrorModal({ title: t("settings_page.country_switch_failed"), description: e?.message, context: "settings.country" }),
  });

  const updateTimezone = useMutation({
    mutationFn: async (timezone: string) =>
      apiRequest("PATCH", "/api/auth/profile", { timezone: timezone || null }),
    onSuccess: async () => {
      await refreshUser();
      toast({
        title: t("patient_sweep.settings_timezone_updated", "Time zone updated"),
        description: t("patient_sweep.settings_timezone_updated_desc", "Appointment times will now be shown in your chosen time zone."),
      });
    },
    onError: (e: any) =>
      showErrorModal({ title: t("settings_page.timezone_update_failed"), description: e?.message, context: "settings.timezone" }),
  });

  const togglePush = async (on: boolean) => {
    try {
      if (on) {
        const r = await subscribeToPush();
        if (!r.ok) {
          toast({
            title: t("settings_page.push_not_enabled", "Browser push unavailable"),
            description: r.reason,
            variant: "destructive",
          });
          return;
        }
        setPushSubscribed(true);
        updatePrefs.mutate({ pushEnabled: true });
        toast({ title: t("settings_page.push_enabled") });
      } else {
        await unsubscribeFromPush();
        setPushSubscribed(false);
        updatePrefs.mutate({ pushEnabled: false });
        toast({ title: t("settings_page.push_disabled") });
      }
    } catch (e: any) {
      showErrorModal({ title: t("settings_page.push_toggle_failed"), description: e?.message, context: "settings.togglePush" });
    }
  };

  const [passwordForm, setPasswordForm] = useState({
    currentPassword: "",
    newPassword: "",
    confirmPassword: "",
  });

  const [showPasswords, setShowPasswords] = useState({
    current: false,
    new: false,
    confirm: false,
  });

  useEffect(() => {
    if (!authLoading && !isAuthenticated) {
      navigate(buildLoginRedirectUrl(), { replace: true });
    }
  }, [isAuthenticated, authLoading, navigate]);

  const isGoogleOnly = (user as any)?.authProvider === "google";

  const changePasswordMutation = useMutation({
    mutationFn: async (data: typeof passwordForm) => {
      const payload = isGoogleOnly
        ? { newPassword: data.newPassword }
        : { currentPassword: data.currentPassword, newPassword: data.newPassword };
      const response = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        credentials: "include",
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.message || t("patient_sweep.settings_change_password_failed", "Couldn't change password"));
      }
      return response.json();
    },
    onSuccess: async () => {
      setPasswordForm({ currentPassword: "", newPassword: "", confirmPassword: "" });
      await refreshUser();
      toast({
        title: isGoogleOnly
          ? t("settings_page.password_set_title", "Password set")
          : t("settings_page.password_changed"),
        description: isGoogleOnly
          ? t("settings_page.password_set_desc", "You can now sign in with Google or your email and password.")
          : t("settings_page.password_changed_desc"),
      });
    },
    onError: (error: Error) => {
      showErrorModal({
        title: t("patient_sweep.settings_change_password_failed", "Couldn't change password"),
        description: error.message,
        context: "settings.changePassword",
      });
    },
  });

  const handlePasswordSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (passwordForm.newPassword !== passwordForm.confirmPassword) {
      showErrorModal({
        title: t("settings_page.password_mismatch"),
        description: t("settings_page.password_mismatch"),
        context: "settings.passwordMismatch",
      });
      return;
    }
    if (passwordForm.newPassword.length < 8) {
      showErrorModal({
        title: t("settings_page.password_too_short"),
        description: t("settings_page.password_too_short"),
        context: "settings.passwordTooShort",
      });
      return;
    }
    changePasswordMutation.mutate(passwordForm);
  };

  if (authLoading) {
    return (
      <div className="min-h-screen flex flex-col">
        <Header />
        <main className="flex-1 container mx-auto px-4 py-8 max-w-2xl">
          <Skeleton className="h-8 w-48 mb-8" />
          <Skeleton className="h-96 w-full" />
        </main>
        <Footer />
      </div>
    );
  }

  if (!isAuthenticated) {
    return null;
  }

  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      <main className="flex-1 container mx-auto px-4 py-8 max-w-2xl">
        <PageBreadcrumbs
          items={[{ label: t("common.home", "Home"), href: "/" }, { label: t("settings_page.title", "Settings") }]}
          fallback="/"
        />
        <div className="flex items-center justify-between mb-8 gap-4 flex-wrap">
          <h1 className="text-3xl font-bold">{t("settings_page.title")}</h1>
          <Button variant="outline" size="sm" asChild data-testid="link-go-to-profile">
            <Link href="/profile">
              <UserIcon className="h-4 w-4 mr-2" />
               {t("settings_page.view_profile")}
            </Link>
          </Button>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <Bell className="h-5 w-5 text-primary" />
                <CardTitle className="text-lg">{t("settings_page.notifications_title")}</CardTitle>
              </div>
              <CardDescription>{t("settings_page.notifications_desc")}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-start gap-3">
                  <Mail className="h-5 w-5 text-muted-foreground mt-0.5" />
                  <div>
                    <p className="font-medium">{t("settings_page.email")}</p>
                    <p className="text-sm text-muted-foreground">
                      {t("settings_page.email_desc")} {caps?.email === false && t("settings_page.email_not_configured")}
                    </p>
                  </div>
                </div>
                <Switch
                  data-testid="switch-email"
                  checked={prefs?.emailEnabled !== false}
                  disabled={caps?.email === false}
                  onCheckedChange={(c) => updatePrefs.mutate({ emailEnabled: c })}
                />
              </div>
              <Separator />
              <div className="flex items-center justify-between">
                <div className="flex items-start gap-3">
                  <MessageSquare className="h-5 w-5 text-muted-foreground mt-0.5" />
                  <div>
                    <p className="font-medium">{t("settings_page.sms")}</p>
                    <p className="text-sm text-muted-foreground">
                      {t("settings_page.sms_desc")} {caps?.sms === false && t("settings_page.sms_not_configured")}
                    </p>
                  </div>
                </div>
                <Switch
                  data-testid="switch-sms"
                  checked={!!prefs?.smsEnabled}
                  disabled={caps?.sms === false}
                  onCheckedChange={(c) => updatePrefs.mutate({ smsEnabled: c })}
                />
              </div>
              <Separator />
              <div className="flex items-center justify-between">
                <div className="flex items-start gap-3">
                  <MessageSquare className="h-5 w-5 text-muted-foreground mt-0.5" />
                  <div>
                    <p className="font-medium">{t("settings_page.whatsapp")}</p>
                    <p className="text-sm text-muted-foreground">
                      {t("settings_page.whatsapp_desc")} {caps?.whatsapp === false && t("settings_page.whatsapp_not_configured")}
                    </p>
                  </div>
                </div>
                <Switch
                  data-testid="switch-whatsapp"
                  checked={!!prefs?.whatsappEnabled}
                  disabled={caps?.whatsapp === false}
                  onCheckedChange={(c) => updatePrefs.mutate({ whatsappEnabled: c })}
                />
              </div>
              <Separator />
              <div className="flex items-center justify-between">
                <div className="flex items-start gap-3">
                  <Smartphone className="h-5 w-5 text-muted-foreground mt-0.5" />
                  <div>
                    <p className="font-medium">{t("settings_page.push")}</p>
                    <p className="text-sm text-muted-foreground">
                      {pushCap.supported
                        ? pushCap.configured
                          ? t("settings_page.push_desc")
                          : t("settings_page.push_not_configured")
                        : t("settings_page.push_not_supported")}
                    </p>
                  </div>
                </div>
                <Switch
                  data-testid="switch-push"
                  checked={pushSubscribed}
                  disabled={!pushCap.supported || !pushCap.configured}
                  onCheckedChange={togglePush}
                />
              </div>
              <Separator />
              <div className="flex items-center justify-between">
                <div className="flex items-start gap-3">
                  <Monitor className="h-5 w-5 text-muted-foreground mt-0.5" />
                  <div>
                    <p className="font-medium">{t("settings_page.in_app")}</p>
                    <p className="text-sm text-muted-foreground">{t("settings_page.in_app_desc")}</p>
                  </div>
                </div>
                <Switch
                  data-testid="switch-inapp"
                  checked={prefs?.inAppEnabled !== false}
                  onCheckedChange={(c) => updatePrefs.mutate({ inAppEnabled: c })}
                />
              </div>
              <Separator />
              <div>
                <p className="font-medium mb-2">{t("settings_page.quiet_hours")}</p>
                <p className="text-sm text-muted-foreground mb-3">
                  {t("settings_page.quiet_hours_desc")}
                </p>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="qhStart" className="text-xs">{t("settings_page.from")}</Label>
                    <Input
                      id="qhStart"
                      type="time"
                      data-testid="input-quiet-start"
                      defaultValue={prefs?.quietHoursStart || ""}
                      onBlur={(e) => updatePrefs.mutate({ quietHoursStart: e.target.value || null })}
                    />
                  </div>
                  <div>
                    <Label htmlFor="qhEnd" className="text-xs">{t("settings_page.to")}</Label>
                    <Input
                      id="qhEnd"
                      type="time"
                      data-testid="input-quiet-end"
                      defaultValue={prefs?.quietHoursEnd || ""}
                      onBlur={(e) => updatePrefs.mutate({ quietHoursEnd: e.target.value || null })}
                    />
                  </div>
                </div>
              </div>
              <Separator />
              <div>
                <p className="font-medium mb-2">{t("settings_page.language")}</p>
                <p className="text-sm text-muted-foreground mb-3">
                  {t("settings_page.language_desc")}
                </p>
                <select
                  data-testid="select-language"
                  className="w-full border border-input rounded-md h-10 px-3 bg-background"
                  value={i18n.language?.split("-")[0] || "en"}
                  onChange={(e) => {
                    const lng = e.target.value;
                    void changeAppLanguage(lng);
                    updatePrefs.mutate({ language: lng });
                    apiRequest("PATCH", "/api/auth/profile", { languagePreference: lng }).then(() => refreshUser());
                  }}
                >
                  <option value="en">{t("patient_sweep.language_english", "English")}</option>
                  <option value="hu">Magyar ({t("patient_sweep.language_hungarian", "Hungarian")})</option>
                  <option value="fa">فارسی ({t("patient_sweep.language_persian", "Persian")})</option>
                </select>
              </div>
            </CardContent>
          </Card>

          {/* Currency preference — hidden for admins (admin view is always USD) */}
          {user && !["admin", "global_admin", "country_admin"].includes((user as any).role) && (
            <Card>
              <CardHeader>
                <div className="flex items-center gap-2">
                  <Banknote className="h-5 w-5 text-primary" />
                  <CardTitle className="text-lg">{t("settings_page.display_currency_title")}</CardTitle>
                </div>
                <CardDescription>
                  {t("settings_page.display_currency_desc")}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <p className="font-medium mb-2">{t("settings_page.preferred_currency_label")}</p>
                <select
                  data-testid="select-preferred-currency"
                  className="w-full border border-input rounded-md h-10 px-3 bg-background"
                  value={(user as any).preferredCurrency || nativeCurrencyForCountry((user as any).countryCode)}
                  disabled={updateCurrency.isPending}
                  onChange={(e) => updateCurrency.mutate(e.target.value)}
                >
                  {CURRENCY_OPTIONS.map((opt) => (
                    <option key={opt.code} value={opt.code}>{opt.label}</option>
                  ))}
                </select>
                {!(user as any).preferredCurrency && (
                  <p className="text-xs text-muted-foreground mt-2">
                    {t("settings_page.country_default_currency_note", "Automatically matched to your country ({{currency}}). Change anytime for browsing estimates.", {
                      currency: nativeCurrencyForCountry((user as any).countryCode),
                    })}
                  </p>
                )}
                {updateCurrency.isPending && (
                  <p className="text-xs text-muted-foreground mt-2">{t("settings_page.saving")}</p>
                )}
              </CardContent>
            </Card>
          )}

          {/* Country switcher: lets a user move themselves between supported
              tenants. Hidden for admins because their country is fixed. */}
          {user && !["admin", "global_admin", "country_admin"].includes((user as any).role) && (
            <Card>
              <CardHeader>
                <div className="flex items-center gap-2">
                  <Globe className="h-5 w-5 text-primary" />
                  <CardTitle className="text-lg">{t("country.switcher_title")}</CardTitle>
                </div>
                <CardDescription>{t("country.switcher_help")}</CardDescription>
              </CardHeader>
              <CardContent>
                <p className="font-medium mb-2">{t("country.current")}</p>
                <select
                  data-testid="select-country"
                  className="w-full border border-input rounded-md h-10 px-3 bg-background"
                  value={(user as any).countryCode || "HU"}
                  disabled={updateCountry.isPending}
                  onChange={(e) => updateCountry.mutate(e.target.value as "HU" | "IR")}
                >
                  <option value="HU">🇭🇺 {t("country.hungary")}</option>
                  <option value="IR">🇮🇷 {t("country.iran")}</option>
                </select>
              </CardContent>
            </Card>
          )}

          {/* Timezone — hidden for admins */}
          {user && !["admin", "global_admin", "country_admin"].includes((user as any).role) && (
            <Card>
              <CardHeader>
                <div className="flex items-center gap-2">
                  <Clock className="h-5 w-5 text-primary" />
                  <CardTitle className="text-lg">{t("patient_sweep.settings_timezone_title", "Time zone")}</CardTitle>
                </div>
                <CardDescription>
                  {t("patient_sweep.settings_timezone_desc", "Used to display appointment times and send reminders in your local time.")}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <p className="font-medium mb-2">{t("patient_sweep.settings_timezone_label", "Your time zone")}</p>
                <select
                  data-testid="select-timezone"
                  className="w-full border border-input rounded-md h-10 px-3 bg-background"
                  value={(user as any).timezone || ""}
                  disabled={updateTimezone.isPending}
                  onChange={(e) => updateTimezone.mutate(e.target.value)}
                >
                  <option value="">
                    {t("patient_sweep.settings_timezone_auto", "Auto-detect ({{tz}})", { tz: Intl.DateTimeFormat().resolvedOptions().timeZone })}
                  </option>
                  {timezoneOptions.map((tz) => (
                    <option key={tz.value} value={tz.value}>{tz.label}</option>
                  ))}
                </select>
                {updateTimezone.isPending && (
                  <p className="text-xs text-muted-foreground mt-2">{t("settings_page.saving")}</p>
                )}
              </CardContent>
            </Card>
          )}

          <MfaSecurityCard
            isAdmin={Boolean(user && ["admin", "global_admin", "country_admin"].includes((user as any).role))}
            testId="card-settings-mfa"
          />

          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <Lock className="h-5 w-5 text-primary" />
                <CardTitle className="text-lg">
                  {isGoogleOnly
                    ? t("settings_page.set_password_title", "Set Password")
                    : t("settings_page.change_password_title")}
                </CardTitle>
              </div>
              <CardDescription>
                {isGoogleOnly
                  ? t(
                      "settings_page.set_password_desc",
                      "You signed up with Google. Set a password so you can also sign in with your email and password.",
                    )
                  : t("settings_page.change_password_desc")}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handlePasswordSubmit} className="space-y-4">
                {!isGoogleOnly && (
                  <div className="space-y-2">
                    <Label htmlFor="currentPassword">{t("settings_page.current_password")}</Label>
                    <div className="relative">
                      <Input
                        id="currentPassword"
                        type={showPasswords.current ? "text" : "password"}
                        value={passwordForm.currentPassword}
                        onChange={(e) =>
                          setPasswordForm({ ...passwordForm, currentPassword: e.target.value })
                        }
                        placeholder={t("settings_page.current_password_placeholder")}
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="absolute right-0 top-0 h-full"
                        onClick={() =>
                          setShowPasswords({ ...showPasswords, current: !showPasswords.current })
                        }
                      >
                        {showPasswords.current ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </Button>
                    </div>
                  </div>
                )}

                <div className="space-y-2">
                  <Label htmlFor="newPassword">{t("settings_page.new_password")}</Label>
                  <div className="relative">
                    <Input
                      id="newPassword"
                      type={showPasswords.new ? "text" : "password"}
                      value={passwordForm.newPassword}
                      onChange={(e) =>
                        setPasswordForm({ ...passwordForm, newPassword: e.target.value })
                      }
                      placeholder={t("settings_page.new_password_placeholder")}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="absolute right-0 top-0 h-full"
                      onClick={() =>
                        setShowPasswords({ ...showPasswords, new: !showPasswords.new })
                      }
                    >
                      {showPasswords.new ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </Button>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="confirmPassword">{t("settings_page.confirm_password")}</Label>
                  <div className="relative">
                    <Input
                      id="confirmPassword"
                      type={showPasswords.confirm ? "text" : "password"}
                      value={passwordForm.confirmPassword}
                      onChange={(e) =>
                        setPasswordForm({ ...passwordForm, confirmPassword: e.target.value })
                      }
                      placeholder={t("settings_page.confirm_password_placeholder")}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="absolute right-0 top-0 h-full"
                      onClick={() =>
                        setShowPasswords({ ...showPasswords, confirm: !showPasswords.confirm })
                      }
                    >
                      {showPasswords.confirm ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </Button>
                  </div>
                </div>

                <Button
                  type="submit"
                  className="w-full"
                  disabled={changePasswordMutation.isPending}
                >
                  {changePasswordMutation.isPending
                    ? t("settings_page.updating")
                    : isGoogleOnly
                      ? t("settings_page.set_password_btn", "Set Password")
                      : t("settings_page.update_password")}
                </Button>
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <Shield className="h-5 w-5 text-primary" />
                <CardTitle className="text-lg">{t("settings_page.privacy_title")}</CardTitle>
              </div>
              <CardDescription>{t("settings_page.privacy_desc")}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <p className="text-sm text-muted-foreground">
                {t("settings_page.privacy_paragraph_1_before")}{" "}
                <a href="/privacy" className="text-primary hover:underline">
                  {t("settings_page.privacy_policy_link")}
                </a>
                {t("settings_page.privacy_paragraph_1_after")}
              </p>
              <p className="text-sm text-muted-foreground">
                {t("settings_page.privacy_contact_intro")}{" "}
                <a href="mailto:Info@GoldenLife.Health" className="text-primary hover:underline">
                  Info@GoldenLife.Health
                </a>
                {" "}{t("settings_page.or")}{" "}
                <a href="mailto:Admin@GoldenLife.Health" className="text-primary hover:underline">
                  Admin@GoldenLife.Health
                </a>
              </p>
              {user?.role === "patient" && (
                <div className="pt-2 border-t">
                  <p className="text-sm text-muted-foreground mb-3">
                    {t("patient_sweep.settings_manage_consent_desc", "Manage your consent, authorization, and data permissions.")}
                  </p>
                  <Button variant="outline" size="sm" asChild data-testid="button-manage-consent">
                    <a href="/consent">
                      <Shield className="h-4 w-4 mr-2" />
                      {t("patient_sweep.settings_manage_consent", "Manage member consent")}
                    </a>
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </main>
      <Footer />
    </div>
  );
}
