import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  CheckCircle2,
  XCircle,
  AlertTriangle,
  RefreshCw,
  ShieldCheck,
  Search,
  Copy,
  Check,
  KeyRound,
  CreditCard,
  MapPin,
  Mail,
  Cloud,
  Video,
  Sparkles,
  Sliders,
  Database,
  LogIn,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { StripeSettingsPanel } from "@/components/admin/dashboard/platform-settings";

type EnvCategory =
  | "core"
  | "google_oauth"
  | "google_maps"
  | "payments"
  | "messaging_push"
  | "storage"
  | "video_turn"
  | "ai"
  | "tuning";

interface EnvStatusItem {
  key: string;
  altKeys: string[];
  matchedKey: string | null;
  label: string;
  description: string;
  category: EnvCategory;
  requirement: "required" | "recommended" | "optional" | "conditional";
  scope: "server" | "client";
  groupNote: string | null;
  isSet: boolean;
  isPlaceholder: boolean;
  isWeak: boolean;
  source: "env" | "fallback" | "none";
}

interface EnvStatusResponse {
  checkedAt: string;
  runtimeEnv: "production" | "development";
  summary: {
    total: number;
    setCount: number;
    missingCount: number;
    requiredTotal: number;
    requiredSet: number;
    recommendedTotal: number;
    recommendedSet: number;
  };
  items: EnvStatusItem[];
}

const CATEGORY_META: Record<
  EnvCategory,
  { title: string; subtitle: string; icon: React.ComponentType<{ className?: string }> }
> = {
  core: {
    title: "Core, Database & Auth",
    subtitle: "Required runtime secrets for database connectivity, sessions, and callback URLs.",
    icon: Database,
  },
  google_oauth: {
    title: "Google OAuth & Sign-In",
    subtitle: "Used for 'Continue with Google' authentication. Callback URL uses APP_URL + /api/auth/google/callback.",
    icon: LogIn,
  },
  google_maps: {
    title: "Google Maps Platform",
    subtitle: "Powers address autocomplete, geocoding, booking geofencing, and embedded maps.",
    icon: MapPin,
  },
  payments: {
    title: "Payments (Stripe)",
    subtitle: "Card checkout, wallet top-ups, webhook verification, and refunds.",
    icon: CreditCard,
  },
  messaging_push: {
    title: "Email, SMS, WhatsApp & Web Push",
    subtitle: "Resend transactional emails, Twilio SMS/WhatsApp, and browser push notifications.",
    icon: Mail,
  },
  storage: {
    title: "Media Storage (Cloudinary)",
    subtitle: "Stores provider profile photos, verification documents, and clinical attachments.",
    icon: Cloud,
  },
  video_turn: {
    title: "Telehealth Video & TURN Relay",
    subtitle: "Choose Cloudflare TURN (recommended), Metered.ca, static coturn, Daily.co, or Jitsi.",
    icon: Video,
  },
  ai: {
    title: "AI Assistant & Automation",
    subtitle: "Optional AI providers. Auto mode picks Groq → OpenRouter → Mistral → Custom → Gemini.",
    icon: Sparkles,
  },
  tuning: {
    title: "Operational & Business Tuning",
    subtitle: "Optional limits, expiry timers, referral defaults, and log retention policies.",
    icon: Sliders,
  },
};

const CATEGORY_ORDER: EnvCategory[] = [
  "core",
  "google_oauth",
  "google_maps",
  "payments",
  "messaging_push",
  "storage",
  "video_turn",
  "ai",
  "tuning",
];

type StatusFilter = "all" | "missing" | "set" | "required";

export function ExternalServicesPanel() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Safe boolean check on the compiled frontend bundle (never exposes the key value)
  const viteMapsBuilt = Boolean(import.meta.env.VITE_GOOGLE_MAPS_API_KEY);
  const viteStripeBuilt = Boolean((import.meta.env as Record<string, unknown>).VITE_STRIPE_PUBLISHABLE_KEY);

  const { data, isLoading, isFetching, refetch, error } = useQuery<EnvStatusResponse>({
    queryKey: ["/api/admin/integrations/env-status"],
    queryFn: async () => (await apiRequest("GET", "/api/admin/integrations/env-status")).json(),
    staleTime: 30_000,
  });

  const enrichedItems = useMemo(() => {
    if (!data?.items) return [];
    return data.items.map((item) => {
      if (item.key === "VITE_GOOGLE_MAPS_API_KEY") {
        return {
          ...item,
          clientBundleSet: viteMapsBuilt,
        };
      }
      if (item.key === "VITE_STRIPE_PUBLISHABLE_KEY") {
        return {
          ...item,
          clientBundleSet: viteStripeBuilt,
        };
      }
      return { ...item, clientBundleSet: undefined as boolean | undefined };
    });
  }, [data?.items, viteMapsBuilt, viteStripeBuilt]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enrichedItems.filter((item) => {
      if (filter === "set" && !item.isSet && !item.clientBundleSet) return false;
      if (filter === "missing" && (item.isSet || item.clientBundleSet)) return false;
      if (filter === "required" && item.requirement !== "required" && item.requirement !== "recommended") return false;
      if (!q) return true;
      return (
        item.key.toLowerCase().includes(q) ||
        item.label.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.altKeys.some((k) => k.toLowerCase().includes(q))
      );
    });
  }, [enrichedItems, filter, search]);

  const grouped = useMemo(() => {
    const map = new Map<EnvCategory, typeof filteredItems>();
    for (const cat of CATEGORY_ORDER) map.set(cat, []);
    for (const item of filteredItems) {
      map.get(item.category)?.push(item);
    }
    return CATEGORY_ORDER.map((cat) => ({
      category: cat,
      meta: CATEGORY_META[cat],
      items: map.get(cat) || [],
    })).filter((g) => g.items.length > 0);
  }, [filteredItems]);

  const handleCopyKey = async (keyName: string) => {
    try {
      await navigator.clipboard.writeText(keyName);
      setCopiedKey(keyName);
      toast({ title: t("common.copied", "Copied"), description: keyName });
      window.setTimeout(() => setCopiedKey((prev) => (prev === keyName ? null : prev)), 1500);
    } catch {
      toast({ title: t("common.copy_failed", "Copy failed"), variant: "destructive" });
    }
  };

  const renderRequirementBadge = (req: EnvStatusItem["requirement"]) => {
    switch (req) {
      case "required":
        return <Badge variant="destructive" className="text-[10px] px-1.5 py-0">{t("admin.env_required", "Required")}</Badge>;
      case "recommended":
        return (
          <Badge className="text-[10px] px-1.5 py-0 bg-blue-100 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300">
            {t("admin.env_recommended", "Recommended")}
          </Badge>
        );
      case "conditional":
        return (
          <Badge variant="outline" className="text-[10px] px-1.5 py-0 text-amber-700 border-amber-300 dark:text-amber-300">
            {t("admin.env_conditional", "Conditional")}
          </Badge>
        );
      default:
        return (
          <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
            {t("admin.env_optional", "Optional")}
          </Badge>
        );
    }
  };

  const renderStatusBadge = (item: (typeof enrichedItems)[number]) => {
    const effectivelySet = item.isSet || Boolean(item.clientBundleSet);
    if (effectivelySet && item.isWeak) {
      return (
        <Badge className="gap-1 bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/40 dark:text-amber-300 shrink-0">
          <AlertTriangle className="h-3 w-3" />
          {t("admin.env_weak", "Weak / Short")}
        </Badge>
      );
    }
    if (effectivelySet) {
      return (
        <Badge className="gap-1 bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 shrink-0">
          <CheckCircle2 className="h-3 w-3" />
          {item.source === "fallback" && item.matchedKey
            ? t("admin.env_set_via", "Set ({{key}})", { key: item.matchedKey })
            : item.clientBundleSet && !item.isSet
              ? t("admin.env_set_build", "Set in build")
              : t("admin.env_set", "Set")}
        </Badge>
      );
    }
    if (item.isPlaceholder) {
      return (
        <Badge className="gap-1 bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/40 dark:text-amber-300 shrink-0">
          <AlertTriangle className="h-3 w-3" />
          {t("admin.env_placeholder", "Placeholder")}
        </Badge>
      );
    }
    return (
      <Badge variant="outline" className="gap-1 text-muted-foreground shrink-0">
        <XCircle className="h-3 w-3 text-rose-500" />
        {t("admin.env_not_set", "Not set")}
      </Badge>
    );
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2">
              <KeyRound className="h-5 w-5 text-primary" />
              {t("admin.external_services", "External Services")}
            </CardTitle>
            <CardDescription className="mt-1">
              {t(
                "admin.external_services_desc",
                "Read-only status of every key, secret, and API environment variable used by this project. Values are never sent to or shown in the browser.",
              )}
            </CardDescription>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => refetch()}
            disabled={isFetching}
            data-testid="button-refresh-env-status"
          >
            <RefreshCw className={`h-4 w-4 me-1.5 ${isFetching ? "animate-spin" : ""}`} />
            {t("common.refresh", "Refresh")}
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        <Tabs defaultValue="checklist" className="w-full">
          <TabsList className="tabs-colorful tabs-warm grid w-full grid-cols-2">
            <TabsTrigger value="checklist" data-testid="tab-env-checklist">
              {t("admin.env_checklist_tab", "Environment Keys & APIs")}
            </TabsTrigger>
            <TabsTrigger value="stripe" data-testid="tab-stripe-status">
              {t("admin.stripe_status", "Stripe Status")}
            </TabsTrigger>
          </TabsList>

          <TabsContent value="checklist" className="space-y-5 pt-4">
            {/* Security notice */}
            <div className="flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50/70 dark:border-emerald-900 dark:bg-emerald-950/30 p-3 text-xs text-emerald-800 dark:text-emerald-200">
              <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5" />
              <span>
                {t(
                  "admin.env_security_note",
                  "Safe status check: the server only returns whether each variable is set, missing, or weak/placeholder. Actual secret values, lengths, and prefixes are never exposed.",
                )}
              </span>
            </div>

            {isLoading ? (
              <div className="space-y-3">
                <Skeleton className="h-20 w-full" />
                <Skeleton className="h-48 w-full" />
                <Skeleton className="h-48 w-full" />
              </div>
            ) : error ? (
              <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
                {t("admin.env_load_error", "Could not load environment status.")}
              </div>
            ) : data ? (
              <>
                {/* Summary KPIs */}
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <div className="rounded-lg border bg-card p-3">
                    <div className="text-xs text-muted-foreground">{t("admin.env_required_kpi", "Core Required")}</div>
                    <div className="mt-1 text-xl font-bold flex items-center gap-1.5">
                      <span>{data.summary.requiredSet}/{data.summary.requiredTotal}</span>
                      {data.summary.requiredSet === data.summary.requiredTotal ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                      ) : (
                        <AlertTriangle className="h-4 w-4 text-amber-500" />
                      )}
                    </div>
                  </div>
                  <div className="rounded-lg border bg-card p-3">
                    <div className="text-xs text-muted-foreground">{t("admin.env_recommended_kpi", "Recommended")}</div>
                    <div className="mt-1 text-xl font-bold">
                      {data.summary.recommendedSet}/{data.summary.recommendedTotal}
                    </div>
                  </div>
                  <div className="rounded-lg border bg-card p-3">
                    <div className="text-xs text-muted-foreground">{t("admin.env_total_set", "Total Set")}</div>
                    <div className="mt-1 text-xl font-bold text-emerald-600 dark:text-emerald-400">
                      {data.summary.setCount}
                      <span className="text-sm font-normal text-muted-foreground"> / {data.summary.total}</span>
                    </div>
                  </div>
                  <div className="rounded-lg border bg-card p-3">
                    <div className="text-xs text-muted-foreground">{t("admin.env_runtime_mode", "Runtime")}</div>
                    <div className="mt-1 text-sm font-semibold capitalize">
                      {data.runtimeEnv}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {data.summary.missingCount} {t("admin.env_unset_count", "unset")}
                    </div>
                  </div>
                </div>

                {/* Search & filter controls */}
                <div className="flex flex-col sm:flex-row gap-2.5 sm:items-center justify-between">
                  <div className="relative flex-1 max-w-sm">
                    <Search className="h-4 w-4 absolute start-2.5 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
                    <Input
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder={t("admin.env_search_placeholder", "Search variable name or service...")}
                      className="ps-8 h-9"
                      data-testid="input-env-search"
                    />
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        { id: "all", label: t("common.all", "All") },
                        { id: "required", label: t("admin.env_filter_important", "Required & Recommended") },
                        { id: "set", label: t("admin.env_set", "Set") },
                        { id: "missing", label: t("admin.env_not_set", "Not set") },
                      ] as Array<{ id: StatusFilter; label: string }>
                    ).map((btn) => (
                      <Button
                        key={btn.id}
                        type="button"
                        size="sm"
                        variant={filter === btn.id ? "default" : "outline"}
                        className="h-8 text-xs"
                        onClick={() => setFilter(btn.id)}
                        data-testid={`filter-env-${btn.id}`}
                      >
                        {btn.label}
                      </Button>
                    ))}
                  </div>
                </div>

                {/* Categorized checklist */}
                {grouped.length === 0 ? (
                  <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
                    {t("admin.env_no_matches", "No environment variables match your filter.")}
                  </div>
                ) : (
                  <div className="space-y-4">
                    {grouped.map(({ category, meta, items }) => {
                      const Icon = meta.icon;
                      const catSetCount = items.filter((i) => i.isSet || Boolean(i.clientBundleSet)).length;
                      return (
                        <div key={category} className="rounded-xl border overflow-hidden">
                          <div className="flex flex-wrap items-center justify-between gap-2 bg-muted/40 px-4 py-3 border-b">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <Icon className="h-4 w-4 text-primary shrink-0" />
                              <div className="min-w-0">
                                <h3 className="text-sm font-semibold leading-tight">{meta.title}</h3>
                                <p className="text-xs text-muted-foreground mt-0.5">{meta.subtitle}</p>
                              </div>
                            </div>
                            <Badge variant="outline" className="text-xs shrink-0">
                              {catSetCount}/{items.length} {t("admin.env_set_short", "set")}
                            </Badge>
                          </div>
                          <div className="divide-y">
                            {items.map((item) => (
                              <div
                                key={item.key}
                                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3 text-sm"
                                data-testid={`env-row-${item.key}`}
                              >
                                <div className="min-w-0 space-y-1">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <code className="font-mono text-xs font-semibold bg-muted px-1.5 py-0.5 rounded" dir="ltr">
                                      {item.key}
                                    </code>
                                    <button
                                      type="button"
                                      onClick={() => handleCopyKey(item.key)}
                                      className="inline-flex items-center justify-center rounded p-0.5 text-muted-foreground hover:text-foreground hover:bg-muted"
                                      title={t("admin.env_copy_name", "Copy variable name")}
                                    >
                                      {copiedKey === item.key ? (
                                        <Check className="h-3 w-3 text-emerald-500" />
                                      ) : (
                                        <Copy className="h-3 w-3" />
                                      )}
                                    </button>
                                    {renderRequirementBadge(item.requirement)}
                                    <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
                                      {item.scope === "client" ? "Frontend VITE_" : "Server-only"}
                                    </Badge>
                                  </div>
                                  <p className="text-xs text-muted-foreground leading-relaxed">
                                    <span className="font-medium text-foreground/90">{item.label}</span> — {item.description}
                                  </p>
                                  {item.groupNote && (
                                    <p className="text-[11px] text-blue-600 dark:text-blue-400">
                                      {item.groupNote}
                                    </p>
                                  )}
                                  {item.scope === "client" && (
                                    <p className="text-[11px] text-muted-foreground">
                                      {item.clientBundleSet
                                        ? t("admin.env_client_bundle_yes", "Detected in current compiled frontend bundle.")
                                        : t("admin.env_client_bundle_no", "Not detected in compiled frontend bundle — rebuild after setting it.")}
                                    </p>
                                  )}
                                </div>
                                <div className="flex items-center gap-2 sm:ms-4 shrink-0">
                                  {renderStatusBadge(item)}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            ) : null}
          </TabsContent>

          <TabsContent value="stripe" className="space-y-4 pt-4">
            <StripeSettingsPanel />
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  );
}

export default ExternalServicesPanel;
