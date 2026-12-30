import { useEffect, useMemo, useState } from "react";
import { useCurrency } from "@/lib/currency";
import { useQuery } from "@tanstack/react-query";
import { QK } from "@/lib/query-keys";
import { Link } from "wouter";
import { useTranslation } from "react-i18next";
import {
  Search,
  Users,
  ArrowRight,
  Tag,
  Activity,
  Stethoscope,
  UserRound,
  Sparkles,
  X,
  Clock,
  HeartHandshake,
  ShieldCheck,
  Video,
  Home,
  Building2,
  Brain,
  Apple,
  Smile,
  Leaf,
} from "lucide-react";
import Header from "@/components/header";
import Footer from "@/components/footer";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { localizeMedicalTerm } from "@/lib/medical-localization";
import { cn } from "@/lib/utils";

type SubItem = {
  id: string;
  name: string;
  description: string | null;
  durationMinutes: number | null;
  providerCount: number;
  startingPrice: number | null;
  startingPriceCurrency?: string | null;
  basePrice: number | null;
};

type CatItem = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  icon: string | null;
  subServiceCount: number;
  providerCount: number;
  subServices: SubItem[];
};

const CATEGORY_ICON: Record<string, any> = {
  physician: Stethoscope,
  mental_health: Brain,
  nutrition: Apple,
  rehabilitation: Activity,
  dental: Smile,
  alternative_medicine: Leaf,
  nursing: HeartHandshake,
};

const CATEGORY_SURFACE: Record<
  string,
  { iconBg: string; activeBorder: string; subtleBg: string }
> = {
  physician: {
    iconBg: "bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300",
    activeBorder: "border-sky-500 ring-1 ring-sky-500/20 bg-sky-50/60 dark:bg-sky-950/30",
    subtleBg: "from-sky-500/10 via-transparent to-transparent",
  },
  mental_health: {
    iconBg: "bg-violet-100 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300",
    activeBorder: "border-violet-500 ring-1 ring-violet-500/20 bg-violet-50/60 dark:bg-violet-950/30",
    subtleBg: "from-violet-500/10 via-transparent to-transparent",
  },
  nutrition: {
    iconBg: "bg-lime-100 text-lime-700 dark:bg-lime-950/60 dark:text-lime-300",
    activeBorder: "border-lime-600 ring-1 ring-lime-600/20 bg-lime-50/60 dark:bg-lime-950/30",
    subtleBg: "from-lime-500/10 via-transparent to-transparent",
  },
  rehabilitation: {
    iconBg: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300",
    activeBorder: "border-emerald-500 ring-1 ring-emerald-500/20 bg-emerald-50/60 dark:bg-emerald-950/30",
    subtleBg: "from-emerald-500/10 via-transparent to-transparent",
  },
  dental: {
    iconBg: "bg-cyan-100 text-cyan-700 dark:bg-cyan-950/60 dark:text-cyan-300",
    activeBorder: "border-cyan-500 ring-1 ring-cyan-500/20 bg-cyan-50/60 dark:bg-cyan-950/30",
    subtleBg: "from-cyan-500/10 via-transparent to-transparent",
  },
  alternative_medicine: {
    iconBg: "bg-teal-100 text-teal-700 dark:bg-teal-950/60 dark:text-teal-300",
    activeBorder: "border-teal-500 ring-1 ring-teal-500/20 bg-teal-50/60 dark:bg-teal-950/30",
    subtleBg: "from-teal-500/10 via-transparent to-transparent",
  },
  nursing: {
    iconBg: "bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300",
    activeBorder: "border-rose-500 ring-1 ring-rose-500/20 bg-rose-50/60 dark:bg-rose-950/30",
    subtleBg: "from-rose-500/10 via-transparent to-transparent",
  },
};

const PAGE_BATCH_SIZE = 9;

export default function Services() {
  const { t } = useTranslation();
  const { formatConverted } = useCurrency();
  const localize = (value: unknown) => localizeMedicalTerm(value, t);

  const [query, setQuery] = useState("");
  const [selectedSlug, setSelectedSlug] = useState<string>("featured");
  const [onlyAvailable, setOnlyAvailable] = useState<boolean>(false);
  const [visibleLimit, setVisibleLimit] = useState<number>(PAGE_BATCH_SIZE);

  useEffect(() => {
    const prevTitle = document.title;
    document.title = t("services_browse.meta_title", "Browse all healthcare services - Golden Life");
    let metaEl = document.querySelector('meta[name="description"]') as HTMLMetaElement | null;
    const prevDesc = metaEl?.content;
    if (!metaEl) {
      metaEl = document.createElement("meta");
      metaEl.name = "description";
      document.head.appendChild(metaEl);
    }
    metaEl.content = t(
      "services_browse.meta_desc",
      "Explore every category and sub-service offered on Golden Life with provider counts and starting prices, then book your preferred professional."
    );
    return () => {
      document.title = prevTitle;
      if (metaEl && prevDesc != null) metaEl.content = prevDesc;
    };
  }, [t]);

  // Support deep linking via ?category=slug or ?type=slug
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const catParam = params.get("category") || params.get("type");
    if (catParam) setSelectedSlug(catParam);
  }, []);

  // Reset pagination whenever user switches specialty or search term
  useEffect(() => {
    setVisibleLimit(PAGE_BATCH_SIZE);
  }, [selectedSlug, query, onlyAvailable]);

  const { data = [], isLoading } = useQuery<CatItem[]>({
    queryKey: QK.browseServices(),
  });

  const isSearching = query.trim().length > 0;

  // Flatten all services paired with parent category for Featured & Search modes
  const allServicesFlat = useMemo(() => {
    const rows: Array<{ cat: CatItem; service: SubItem }> = [];
    for (const cat of data) {
      for (const service of cat.subServices || []) {
        rows.push({ cat, service });
      }
    }
    return rows;
  }, [data]);

  const totals = useMemo(() => {
    const cats = data.length;
    const subs = allServicesFlat.length;
    return { cats, subs };
  }, [data, allServicesFlat]);

  // Determine active display list (either Search Results, Featured Highlights, or Selected Category)
  const activeResults = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list: Array<{ cat: CatItem; service: SubItem }>;

    if (isSearching) {
      list = allServicesFlat.filter(({ cat, service }) => {
        const matchService =
          localize(service.name).toLowerCase().includes(q) ||
          (service.name || "").toLowerCase().includes(q) ||
          localize(service.description || "").toLowerCase().includes(q) ||
          (service.description || "").toLowerCase().includes(q);
        const matchCat =
          localize(cat.name).toLowerCase().includes(q) ||
          (cat.name || "").toLowerCase().includes(q);
        return matchService || matchCat;
      });
    } else if (selectedSlug === "featured") {
      // Curate top services: prioritize active providers first, balanced across specialties
      const sorted = [...allServicesFlat].sort((a, b) => {
        if (b.service.providerCount !== a.service.providerCount) {
          return b.service.providerCount - a.service.providerCount;
        }
        const pa = a.service.startingPrice ?? Number.MAX_SAFE_INTEGER;
        const pb = b.service.startingPrice ?? Number.MAX_SAFE_INTEGER;
        return pa - pb;
      });
      list = sorted;
    } else {
      const cat = data.find((c) => c.slug === selectedSlug);
      list = (cat?.subServices || [])
        .map((service) => ({ cat: cat!, service }))
        .sort((a, b) => b.service.providerCount - a.service.providerCount);
    }

    if (onlyAvailable) {
      list = list.filter((item) => item.service.providerCount > 0);
    }

    return list;
  }, [data, allServicesFlat, isSearching, query, selectedSlug, onlyAvailable, t]);

  const activeCategoryObj = useMemo(
    () => (selectedSlug !== "featured" ? data.find((c) => c.slug === selectedSlug) : undefined),
    [data, selectedSlug]
  );

  const displayedResults = useMemo(
    () => activeResults.slice(0, visibleLimit),
    [activeResults, visibleLimit]
  );

  const quickSearchSuggestions = useMemo(() => {
    const popular = allServicesFlat
      .filter((r) => r.service.providerCount > 0)
      .sort((a, b) => b.service.providerCount - a.service.providerCount)
      .slice(0, 4)
      .map((r) => localize(r.service.name));
    if (popular.length > 0) return Array.from(new Set(popular));
    return data.slice(0, 4).map((c) => localize(c.name));
  }, [allServicesFlat, data, t]);

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Header />

      <main className="flex-1">
        {/* ── Warm Consumer Healthcare Hero ───────────────────────────────────── */}
        <section className="relative overflow-hidden border-b bg-gradient-to-b from-primary/[0.06] via-background to-background">
          <div className="container mx-auto px-4 pt-10 pb-9 sm:pt-14 sm:pb-12">
            <div className="max-w-3xl mx-auto text-center">
              <p
                className="text-xs font-semibold tracking-wide text-primary uppercase mb-2.5"
                data-testid="badge-services-hero"
              >
                {t("services_browse.eyebrow", "Care Services & Specialties")}
              </p>
              <h1
                className="text-3xl sm:text-5xl font-bold tracking-tight text-foreground text-balance leading-[1.12]"
                data-testid="heading-services"
              >
                {t("services_browse.hero_headline", "Healthcare services designed around your comfort")}
              </h1>
              <p className="text-muted-foreground mt-3.5 text-base sm:text-lg max-w-2xl mx-auto leading-relaxed">
                {t(
                  "services_browse.subtitle",
                  "Choose a medical specialty, compare transparent starting prices, and book trusted care at home, in clinic, or online."
                )}
              </p>

              {/* Prominent Search Box */}
              <div className="mt-7 max-w-2xl mx-auto">
                <div className="relative flex items-center rounded-2xl bg-card border border-border shadow-sm focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/15 transition-all">
                  <Search className="ms-4 h-5 w-5 text-muted-foreground shrink-0" />
                  <Input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={t(
                      "services_browse.search_placeholder",
                      "What care are you looking for? e.g. physiotherapy, therapy, checkup..."
                    )}
                    className="border-0 bg-transparent h-13 py-3.5 px-3 text-base shadow-none focus-visible:ring-0"
                    data-testid="input-search-services"
                  />
                  {query ? (
                    <button
                      type="button"
                      onClick={() => setQuery("")}
                      aria-label={t("services_browse.clear_search", "Clear search")}
                      className="me-3 p-1.5 rounded-full text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  ) : null}
                </div>

                {/* Quick search suggestions + stats */}
                {!isLoading && (
                  <div className="mt-3.5 flex flex-wrap items-center justify-center gap-x-3 gap-y-2 text-xs text-muted-foreground">
                    {quickSearchSuggestions.length > 0 && !isSearching && (
                      <div className="flex flex-wrap items-center justify-center gap-1.5">
                        <span className="text-muted-foreground/80">
                          {t("services_browse.popular_label", "Popular:")}
                        </span>
                        {quickSearchSuggestions.map((label) => (
                          <button
                            key={label}
                            type="button"
                            onClick={() => setQuery(label)}
                            className="text-foreground/80 hover:text-primary underline underline-offset-4 decoration-border hover:decoration-primary transition-colors px-1"
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    )}
                    <span className="hidden sm:inline text-border" aria-hidden="true">
                      |
                    </span>
                    <div className="flex items-center gap-2 tabular-nums">
                      <span data-testid="text-stat-categories">
                        {totals.cats} {t("services_browse.categories", "specialties")}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span data-testid="text-stat-subservices">
                        {totals.subs} {t("services_browse.services", "services")}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* ── Visual Specialty Selector Strip ─────────────────────────────────── */}
        {!isSearching && (
          <section className="border-b bg-background">
            <div className="container mx-auto px-4 py-6">
              {isLoading ? (
                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
                  {Array.from({ length: 8 }).map((_, i) => (
                    <Skeleton key={i} className="h-24 rounded-2xl" />
                  ))}
                </div>
              ) : (
                <div className="flex items-stretch gap-3 overflow-x-auto pb-1 sm:grid sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-4 xl:grid-cols-8 sm:overflow-visible">
                  {/* Featured / Highlights tile */}
                  <button
                    type="button"
                    onClick={() => setSelectedSlug("featured")}
                    data-testid="tab-specialty-featured"
                    className={cn(
                      "min-w-[140px] sm:min-w-0 flex flex-col items-start justify-between p-3.5 rounded-2xl border text-start transition-all duration-150",
                      selectedSlug === "featured"
                        ? "border-primary ring-1 ring-primary/20 bg-primary/[0.04]"
                        : "border-border/80 bg-card hover:border-border hover:bg-muted/30"
                    )}
                  >
                    <div className="h-9 w-9 rounded-xl bg-primary/10 text-primary flex items-center justify-center mb-2.5">
                      <Sparkles className="h-4.5 w-4.5" />
                    </div>
                    <div className="w-full">
                      <p className="text-sm font-semibold text-foreground truncate">
                        {t("services_browse.featured_care", "Popular Care")}
                      </p>
                      <p className="text-[11px] text-muted-foreground tabular-nums mt-0.5">
                        {totals.subs} {t("services_browse.services", "services")}
                      </p>
                    </div>
                  </button>

                  {data.map((cat) => {
                    const Icon = CATEGORY_ICON[cat.slug] || Tag;
                    const theme = CATEGORY_SURFACE[cat.slug] || {
                      iconBg: "bg-primary/10 text-primary",
                      activeBorder: "border-primary ring-1 ring-primary/20 bg-primary/[0.04]",
                      subtleBg: "from-primary/10 via-transparent to-transparent",
                    };
                    const active = selectedSlug === cat.slug;

                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setSelectedSlug(cat.slug)}
                        data-testid={`tab-specialty-${cat.slug}`}
                        className={cn(
                          "min-w-[150px] sm:min-w-0 flex flex-col items-start justify-between p-3.5 rounded-2xl border text-start transition-all duration-150",
                          active
                            ? theme.activeBorder
                            : "border-border/80 bg-card hover:border-border hover:bg-muted/30"
                        )}
                      >
                        <div className={cn("h-9 w-9 rounded-xl flex items-center justify-center mb-2.5", theme.iconBg)}>
                          <Icon className="h-4.5 w-4.5" />
                        </div>
                        <div className="w-full">
                          <p className="text-sm font-semibold text-foreground truncate">
                            {localize(cat.name)}
                          </p>
                          <p className="text-[11px] text-muted-foreground tabular-nums mt-0.5">
                            {cat.subServices.length} {t("services_browse.services", "services")} · {cat.providerCount}{" "}
                            {t("services_browse.providers_short", "pros")}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        )}

        {/* ── Active Services Showcase ────────────────────────────────────────── */}
        <section className="container mx-auto px-4 py-8 sm:py-10">
          {isLoading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-48 rounded-2xl" />
              ))}
            </div>
          ) : (
            <>
              {/* Active Specialty / Results Header */}
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
                <div>
                  {isSearching ? (
                    <>
                      <h2 className="text-xl sm:text-2xl font-bold text-foreground">
                        {t("services_browse.search_results_for", "Results for “{{query}}”", {
                          query: query.trim(),
                        })}
                      </h2>
                      <p className="text-sm text-muted-foreground mt-1 tabular-nums">
                        {activeResults.length}{" "}
                        {activeResults.length === 1
                          ? t("services_browse.service_found", "matching service")
                          : t("services_browse.services_found", "matching services")}
                      </p>
                    </>
                  ) : activeCategoryObj ? (
                    <div data-testid={`section-category-${activeCategoryObj.slug}`}>
                      <h2
                        className="text-2xl sm:text-3xl font-bold text-foreground tracking-tight"
                        data-testid={`heading-category-${activeCategoryObj.slug}`}
                      >
                        {localize(activeCategoryObj.name)}
                      </h2>
                      {activeCategoryObj.description && (
                        <p className="text-sm sm:text-base text-muted-foreground mt-1 max-w-2xl">
                          {localize(activeCategoryObj.description)}
                        </p>
                      )}
                    </div>
                  ) : (
                    <div>
                      <h2 className="text-2xl sm:text-3xl font-bold text-foreground tracking-tight">
                        {t("services_browse.popular_heading", "Recommended & Popular Care")}
                      </h2>
                      <p className="text-sm sm:text-base text-muted-foreground mt-1">
                        {t(
                          "services_browse.popular_subtitle",
                          "Explore our most-requested treatments or pick any specialty above to focus your view."
                        )}
                      </p>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-muted-foreground cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={onlyAvailable}
                      onChange={(e) => setOnlyAvailable(e.target.checked)}
                      className="rounded border-input text-primary focus:ring-primary h-4 w-4"
                      data-testid="checkbox-only-available"
                    />
                    {t("services_browse.only_available_now", "Available providers only")}
                  </label>

                  {activeCategoryObj && (
                    <Link href={`/providers?type=${activeCategoryObj.slug}`}>
                      <Button
                        size="sm"
                        variant="outline"
                        className="rounded-xl whitespace-nowrap"
                        data-testid={`button-view-providers-${activeCategoryObj.slug}`}
                      >
                        {t("services_browse.see_providers", "See all specialists")}
                        <ArrowRight className="h-3.5 w-3.5 ms-1.5 rtl:rotate-180" />
                      </Button>
                    </Link>
                  )}
                </div>
              </div>

              {/* Results Grid or Empty State */}
              {activeResults.length === 0 ? (
                <div
                  className="text-center py-16 px-4 rounded-2xl border border-dashed bg-muted/20"
                  data-testid="empty-services"
                >
                  <Stethoscope className="h-10 w-10 mx-auto mb-3 text-muted-foreground/40" />
                  <p className="text-lg font-semibold text-foreground">
                    {t("services_browse.no_results", "No matching services found")}
                  </p>
                  <p className="text-sm text-muted-foreground mt-1 max-w-md mx-auto">
                    {t(
                      "services_browse.no_results_hint",
                      "Try searching another treatment, or reset filters to browse all specialties."
                    )}
                  </p>
                  <Button
                    variant="outline"
                    className="mt-5 rounded-xl"
                    onClick={() => {
                      setQuery("");
                      setOnlyAvailable(false);
                      setSelectedSlug("featured");
                    }}
                    data-testid="button-clear-search"
                  >
                    {t("services_browse.clear_search", "Browse all specialties")}
                  </Button>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                    {displayedResults.map(({ cat, service: s }) => {
                      const hasProviders = s.providerCount > 0;
                      const surface = CATEGORY_SURFACE[cat.slug];

                      return (
                        <article
                          key={s.id}
                          data-testid={`card-service-${s.id}`}
                          className="group relative flex flex-col justify-between rounded-2xl border border-border/80 bg-card p-5 transition-all duration-200 hover:shadow-md hover:border-primary/40 hover:-translate-y-0.5 overflow-hidden"
                        >
                          {/* Subtle top wash */}
                          <div
                            className={cn(
                              "pointer-events-none absolute inset-x-0 top-0 h-20 bg-gradient-to-b opacity-60",
                              surface?.subtleBg || "from-primary/5 via-transparent to-transparent"
                            )}
                          />

                          <div className="relative">
                            {/* Unboxed metadata kicker */}
                            <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground mb-2">
                              <span className="font-medium text-foreground/75 truncate">
                                {localize(cat.name)}
                              </span>
                              {s.durationMinutes ? (
                                <span
                                  className="inline-flex items-center gap-1 tabular-nums shrink-0"
                                  data-testid={`text-duration-${s.id}`}
                                >
                                  <Clock className="h-3 w-3" />
                                  {s.durationMinutes} {t("services_browse.min", "min")}
                                </span>
                              ) : null}
                            </div>

                            <h3
                              className="text-lg font-semibold text-foreground leading-snug group-hover:text-primary transition-colors"
                              data-testid={`text-service-name-${s.id}`}
                            >
                              {localize(s.name)}
                            </h3>

                            {s.description && (
                              <p className="text-sm text-muted-foreground mt-2 line-clamp-2 leading-relaxed">
                                {localize(s.description)}
                              </p>
                            )}
                          </div>

                          <div className="relative flex items-end justify-between gap-3 pt-4 mt-5 border-t border-border/60">
                            <div>
                              <p className="text-[11px] text-muted-foreground">
                                {t("services_browse.starting_from", "Starting from")}
                              </p>
                              <p
                                className="text-xl font-bold text-foreground tabular-nums tracking-tight"
                                data-testid={`text-starting-price-${s.id}`}
                              >
                                {s.startingPrice != null
                                  ? formatConverted(s.startingPrice, s.startingPriceCurrency ?? "USD")
                                  : t("services_browse.price_on_request", "On request")}
                              </p>
                              <p
                                className={cn(
                                  "text-xs mt-0.5 tabular-nums",
                                  hasProviders
                                    ? "text-emerald-600 dark:text-emerald-400 font-medium"
                                    : "text-muted-foreground"
                                )}
                                data-testid={`badge-provider-count-${s.id}`}
                              >
                                {hasProviders
                                  ? `${s.providerCount} ${
                                      s.providerCount === 1
                                        ? t("services_browse.specialist_available", "specialist available")
                                        : t("services_browse.specialists_available", "specialists available")
                                    }`
                                  : t("services_browse.coming_soon", "Providers joining soon")}
                              </p>
                            </div>

                            {hasProviders ? (
                              <Link href={`/providers?type=${cat.slug}&subService=${encodeURIComponent(s.id)}`}>
                                <Button
                                  size="sm"
                                  className="rounded-xl px-4 whitespace-nowrap"
                                  data-testid={`button-find-providers-${s.id}`}
                                >
                                  {t("services_browse.find_providers", "Choose provider")}
                                  <ArrowRight className="h-3.5 w-3.5 ms-1.5 rtl:rotate-180" />
                                </Button>
                              </Link>
                            ) : (
                              <Button
                                size="sm"
                                variant="secondary"
                                disabled
                                className="rounded-xl px-4 whitespace-nowrap opacity-70"
                                data-testid={`button-find-providers-${s.id}`}
                              >
                                {t("services_browse.coming_soon_btn", "Soon")}
                              </Button>
                            )}
                          </div>
                        </article>
                      );
                    })}
                  </div>

                  {/* Clean Pagination / Load More */}
                  {activeResults.length > visibleLimit && (
                    <div className="flex flex-col items-center justify-center gap-2 mt-9">
                      <Button
                        type="button"
                        variant="outline"
                        size="lg"
                        onClick={() => setVisibleLimit((prev) => prev + PAGE_BATCH_SIZE)}
                        className="rounded-xl px-6 font-medium"
                        data-testid="button-load-more-services"
                      >
                        {t("services_browse.load_more", "Show more services")} (
                        {activeResults.length - visibleLimit}{" "}
                        {t("services_browse.remaining", "more")})
                      </Button>
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </section>

        {/* ── Warm Care Delivery Promise Strip ────────────────────────────────── */}
        <section className="border-t bg-muted/25">
          <div className="container mx-auto px-4 py-10 sm:py-12">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-center">
              <div className="flex items-start gap-3.5">
                <div className="h-10 w-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
                  <Home className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-foreground">
                    {t("services_browse.promise_modes_title", "Home, clinic, or video")}
                  </h3>
                  <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                    {t(
                      "services_browse.promise_modes_desc",
                      "Book house calls in your neighborhood, visit a local clinic, or join a private video consultation."
                    )}
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3.5">
                <div className="h-10 w-10 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                  <ShieldCheck className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-foreground">
                    {t("services_browse.promise_verified_title", "Verified professionals")}
                  </h3>
                  <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                    {t(
                      "services_browse.promise_verified_desc",
                      "Every practitioner undergoes license and credential verification before appearing in search."
                    )}
                  </p>
                </div>
              </div>

              <div className="flex items-center md:justify-end">
                <Link href="/providers">
                  <Button size="lg" variant="outline" className="rounded-xl px-6 whitespace-nowrap">
                    {t("services_browse.browse_all_providers", "Browse all providers")}
                    <ArrowRight className="h-4 w-4 ms-2 rtl:rotate-180" />
                  </Button>
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
}
