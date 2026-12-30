import { useState, useEffect } from "react";
import { useSearch } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { QK } from "@/lib/query-keys";
import { useTranslation } from "react-i18next";
import { usePageTitle } from "@/hooks/use-page-title";
import { Header } from "@/components/header";
import { Footer } from "@/components/footer";
import { ProviderCard, ProviderCardSkeleton } from "@/components/provider-card";
import { SearchBar } from "@/components/search-bar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Slider } from "@/components/ui/slider";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import {
  SlidersHorizontal,
  X,
  Star,
  MapPin,
  Search,
  ChevronLeft,
  ChevronRight,
  Sparkles,
  List,
  Map,
  Stethoscope,
} from "lucide-react";
import type { ProviderWithUser, Category } from "@shared/schema";
import { useCurrency, formatInCurrency, getDynamicMarketDefaults } from "@/lib/currency";
import { PageBreadcrumbs } from "@/components/page-breadcrumbs";
import { useRecommendedProviders } from "@/hooks/use-recommended-providers";
import { ProviderMapView } from "@/components/location/ProviderMapView";
import { localizeMedicalTerm } from "@/lib/medical-localization";
import { CATEGORY_ICON, CATEGORY_SURFACE, DEFAULT_CATEGORY_SURFACE } from "@/lib/category-theme";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 12;

const MATCH_REASON_KEYS: Record<string, string> = {
  "Offers the exact service you need": "providers.match_reason.exact_service",
  "Located in your city": "providers.match_reason.same_city",
  "Located near your area": "providers.match_reason.near_area",
  "Highly rated by members": "providers.match_reason.highly_rated",
  "Well-reviewed provider": "providers.match_reason.well_reviewed",
  "Within your budget": "providers.match_reason.within_budget",
  "Close to your budget": "providers.match_reason.close_to_budget",
  "You've booked with them before": "providers.match_reason.booked_before",
  "Offers home visits": "providers.match_reason.home_visits",
  "Available at clinic": "providers.match_reason.clinic",
  "Available online": "providers.match_reason.online",
  "Offers your preferred service mode": "providers.match_reason.preferred_mode",
  "Has open slots available": "providers.match_reason.open_slots",
  "Verified provider": "providers.match_reason.verified",
};

function localizeMatchReason(reason: string, t: any): string {
  const key = MATCH_REASON_KEYS[reason];
  if (key) return t(key, { defaultValue: reason });

  const specialty = reason.match(/^Specialises in (.+)$/);
  if (specialty) {
    const category = localizeMedicalTerm(specialty[1], t);
    return t("providers.match_reason.specialises_in", {
      category,
      defaultValue: `Specialises in ${category}`,
    });
  }

  const language = reason.match(/^Speaks your language \((.+)\)$/);
  if (language) {
    return t("providers.match_reason.speaks_language", {
      language: language[1],
      defaultValue: reason,
    });
  }
  return reason;
}

interface ProvidersPage {
  providers: ProviderWithUser[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export default function Providers() {
  const { t } = useTranslation();
  const localize = (value: unknown) => localizeMedicalTerm(value, t);
  usePageTitle(t("providers.meta_title", "Find a Provider"));
  const { code: currencyCode } = useCurrency();
  const marketDefaults = getDynamicMarketDefaults(currencyCode);
  const maxPrice = marketDefaults.priceFilterMax;
  const priceStep = marketDefaults.priceFilterStep;

  const searchParams = useSearch();
  const urlParams = new URLSearchParams(searchParams);
  const typeParam = urlParams.get("type") || "";
  const locationParam = urlParams.get("location") || "";
  const qParam = urlParams.get("q") || "";

  const noActiveSearch = !qParam && !locationParam;
  const { data: recData, isLoading: recLoading } = useRecommendedProviders({
    desiredCategory: typeParam || undefined,
    limit: 4,
    enabled: noActiveSearch,
  });

  const [filters, setFilters] = useState({
    q: qParam,
    type: typeParam,
    location: locationParam,
    minRating: 0,
    priceRange: [0, maxPrice] as [number, number],
    homeVisit: false,
    online: false,
    verifiedOnly: false,
  });

  const [page, setPage] = useState(1);
  const [viewMode, setViewMode] = useState<"list" | "map">("list");

  useEffect(() => {
    const p = new URLSearchParams(searchParams);
    const newType = p.get("type") || "";
    const newQ = p.get("q") || "";
    const newLocation = p.get("location") || "";
    setFilters((f) => ({ ...f, type: newType, q: newQ, location: newLocation }));
    setDebouncedQuery((d) => ({ ...d, type: newType, q: newQ, location: newLocation }));
    setPage(1);
  }, [searchParams]);

  const [debouncedQuery, setDebouncedQuery] = useState({
    q: qParam,
    type: typeParam,
    location: locationParam,
    verifiedOnly: false,
    minRating: 0,
    homeVisit: false,
    online: false,
    priceMin: 0,
    priceMax: maxPrice,
  });
  const [sortBy, setSortBy] = useState("rating");

  useEffect(() => {
    setFilters((f) => ({ ...f, priceRange: [0, maxPrice] }));
    setDebouncedQuery((d) => ({ ...d, priceMin: 0, priceMax: maxPrice }));
  }, [currencyCode, maxPrice]);

  useEffect(() => {
    const id = setTimeout(() => {
      setDebouncedQuery((d) => ({
        ...d,
        q: filters.q,
        location: filters.location,
        verifiedOnly: filters.verifiedOnly,
      }));
      setPage(1);
    }, 300);
    return () => clearTimeout(id);
  }, [filters.q, filters.location, filters.verifiedOnly]);

  useEffect(() => {
    setDebouncedQuery((d) => ({ ...d, type: filters.type }));
    setPage(1);
  }, [filters.type]);

  useEffect(() => {
    setDebouncedQuery((d) => ({ ...d, minRating: filters.minRating }));
    setPage(1);
  }, [filters.minRating]);

  useEffect(() => {
    setDebouncedQuery((d) => ({
      ...d,
      homeVisit: filters.homeVisit,
      online: filters.online,
      priceMin: filters.priceRange[0],
      priceMax: filters.priceRange[1],
    }));
    setPage(1);
  }, [filters.homeVisit, filters.online, filters.priceRange]);

  const queryString = (() => {
    const sp = new URLSearchParams();
    if (debouncedQuery.q.trim()) sp.set("q", debouncedQuery.q.trim());
    if (debouncedQuery.type && debouncedQuery.type !== "all") sp.set("type", debouncedQuery.type);
    if (debouncedQuery.location.trim()) sp.set("city", debouncedQuery.location.trim());
    if (debouncedQuery.verifiedOnly) sp.set("verifiedOnly", "true");
    if (debouncedQuery.minRating > 0) sp.set("minRating", String(debouncedQuery.minRating));
    if (debouncedQuery.homeVisit) sp.set("homeVisit", "true");
    if (debouncedQuery.online) sp.set("online", "true");
    const hasPriceFilter = debouncedQuery.priceMin > 0 || debouncedQuery.priceMax < maxPrice;
    if (hasPriceFilter) {
      if (debouncedQuery.priceMin > 0) sp.set("priceMin", String(debouncedQuery.priceMin));
      if (debouncedQuery.priceMax < maxPrice) sp.set("priceMax", String(debouncedQuery.priceMax));
      sp.set("priceCurrency", currencyCode);
    }
    sp.set("page", String(page));
    sp.set("limit", String(PAGE_SIZE));
    const s = sp.toString();
    return s ? `?${s}` : "";
  })();

  const { data: result, isLoading } = useQuery<ProvidersPage>({
    queryKey: QK.providerSearch(
      debouncedQuery.type,
      debouncedQuery.q,
      debouncedQuery.location,
      debouncedQuery.verifiedOnly,
      debouncedQuery.minRating,
      debouncedQuery.homeVisit,
      debouncedQuery.online,
      debouncedQuery.priceMin,
      debouncedQuery.priceMax,
      page,
      currencyCode
    ),
    queryFn: async () => {
      const res = await fetch(`/api/providers${queryString}`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load providers");
      return res.json();
    },
  });

  const allProviders = result?.providers ?? [];
  const totalPages = result?.totalPages ?? 1;
  const totalCount = result?.total ?? 0;

  const { data: categories } = useQuery<Category[]>({
    queryKey: QK.categories(),
  });

  const activeCategorySlug = filters.type || typeParam;

  const getPageTitle = () => {
    switch (activeCategorySlug) {
      case "physician":
        return t("common.physicians", "Medical Doctors & Specialists");
      case "mental_health":
        return t("common.mental_health_pros", "Mental Health & Behavioral Professionals");
      case "nutrition":
        return t("common.nutrition_pros", "Nutrition, Dietetics & Metabolic Wellness");
      case "rehabilitation":
        return t("common.rehabilitation_pros", "Physical Therapy & Rehabilitation");
      case "dental":
        return t("common.dental_pros", "Dental Care Professionals");
      case "alternative_medicine":
        return t("common.alternative_medicine_pros", "Alternative, Holistic & Integrative Medicine");
      case "nursing":
        return t("common.nursing_pros", "Maternal, Nursing & Allied Health Support");
      default: {
        const cat = (categories ?? []).find((c) => c.slug === activeCategorySlug);
        if (cat) return localize(cat.name);
        return t("providers.healthcare_providers", "Healthcare Providers");
      }
    }
  };

  const getPageDescription = () => {
    switch (activeCategorySlug) {
      case "physician":
        return t("providers.physician_desc", "Find qualified doctors, specialists and surgeons");
      case "mental_health":
        return t("providers.mental_health_desc", "Connect with psychiatrists, psychologists and therapists");
      case "nutrition":
        return t("providers.nutrition_desc", "Book clinical dietitians and nutrition coaches");
      case "rehabilitation":
        return t("providers.rehabilitation_desc", "Find certified physiotherapists and occupational therapists");
      case "dental":
        return t("providers.dental_desc", "Connect with dentists and oral health specialists");
      case "alternative_medicine":
        return t("providers.alternative_medicine_desc", "Explore acupuncture, naturopathy and holistic care");
      case "nursing":
        return t("providers.nursing_desc", "Book professional nurses and home care specialists");
      default:
        return t("providers.generic_desc", "Find trusted healthcare professionals in your area");
    }
  };

  const sortedProviders = [...allProviders].sort((a, b) => {
    switch (sortBy) {
      case "rating":
        return Number(b.rating) - Number(a.rating);
      case "price-low":
        return Number((a as any).minServicePrice ?? 0) - Number((b as any).minServicePrice ?? 0);
      case "price-high":
        return Number((b as any).minServicePrice ?? 0) - Number((a as any).minServicePrice ?? 0);
      case "experience":
        return (b.yearsExperience || 0) - (a.yearsExperience || 0);
      default:
        return 0;
    }
  });

  const clearFilters = () =>
    setFilters({
      q: "",
      type: "",
      location: "",
      minRating: 0,
      priceRange: [0, maxPrice],
      homeVisit: false,
      online: false,
      verifiedOnly: false,
    });

  const FilterContent = () => (
    <div className="space-y-5">
      <div className="space-y-2">
        <Label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {t("common.search")}
        </Label>
        <div className="relative">
          <Search className="absolute start-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder={t("providers.search_placeholder", "Name, specialty, language…")}
            value={filters.q}
            onChange={(e) => setFilters({ ...filters, q: e.target.value })}
            className="ps-9 rounded-xl"
            data-testid="filter-search-q"
          />
        </div>
      </div>

      <div className="space-y-2">
        <Label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {t("providers.service_type")}
        </Label>
        <Select
          value={filters.type || "all"}
          onValueChange={(value) => setFilters({ ...filters, type: value === "all" ? "" : value })}
        >
          <SelectTrigger className="rounded-xl" data-testid="filter-service-type">
            <SelectValue placeholder={t("providers.all_types")} />
          </SelectTrigger>
          <SelectContent className="rounded-xl">
            <SelectItem value="all">{t("providers.all_services")}</SelectItem>
            {(categories ?? []).map((c) => (
              <SelectItem key={c.id} value={c.slug} data-testid={`filter-type-option-${c.slug}`}>
                {localize(c.name)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-2">
        <Label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {t("providers.location")}
        </Label>
        <div className="relative">
          <MapPin className="absolute start-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder={t("providers.enter_city")}
            value={filters.location}
            onChange={(e) => setFilters({ ...filters, location: e.target.value })}
            className="ps-9 rounded-xl"
            data-testid="filter-location"
          />
        </div>
      </div>

      <div className="space-y-2">
        <Label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {t("providers.min_rating")}
        </Label>
        <div className="flex flex-wrap items-center gap-1.5">
          {[0, 3, 4, 4.5].map((rating) => (
            <Button
              key={rating}
              variant={filters.minRating === rating ? "default" : "outline"}
              size="sm"
              onClick={() => setFilters({ ...filters, minRating: rating })}
              className="rounded-xl flex items-center gap-1 px-2.5 h-8 text-xs tabular-nums"
              data-testid={`filter-rating-${rating}`}
            >
              {rating === 0 ? (
                t("providers.any_rating")
              ) : (
                <>
                  <Star className="h-3 w-3 fill-current shrink-0" />
                  <span>{rating}+</span>
                </>
              )}
            </Button>
          ))}
        </div>
      </div>

      <div className="space-y-2.5">
        <Label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground tabular-nums">
          {t("providers.price_range")}: {formatInCurrency(filters.priceRange[0], currencyCode)} – {formatInCurrency(filters.priceRange[1], currencyCode)}
        </Label>
        <Slider
          value={filters.priceRange}
          onValueChange={(value) => setFilters({ ...filters, priceRange: value as [number, number] })}
          min={0}
          max={maxPrice}
          step={priceStep}
          className="w-full"
          data-testid="filter-price-range"
        />
      </div>

      <div className="space-y-2.5">
        <Label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {t("providers.visit_type")}
        </Label>
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <Checkbox
              id="homeVisit"
              checked={filters.homeVisit}
              onCheckedChange={(checked) => setFilters({ ...filters, homeVisit: !!checked })}
              data-testid="filter-home-visit"
            />
            <label htmlFor="homeVisit" className="text-sm cursor-pointer">
              {t("providers.home_visit_available")}
            </label>
          </div>
          <div className="flex items-center gap-2">
            <Checkbox
              id="online"
              checked={filters.online}
              onCheckedChange={(checked) => setFilters({ ...filters, online: !!checked })}
              data-testid="filter-online"
            />
            <label htmlFor="online" className="text-sm cursor-pointer">
              {t("providers.online_consultation")}
            </label>
          </div>
          <div className="flex items-center gap-2">
            <Checkbox
              id="verifiedOnly"
              checked={filters.verifiedOnly}
              onCheckedChange={(checked) => setFilters({ ...filters, verifiedOnly: !!checked })}
              data-testid="filter-verified-only"
            />
            <label htmlFor="verifiedOnly" className="text-sm cursor-pointer">
              {t("providers.verified_only", "Verified providers only")}
            </label>
          </div>
        </div>
      </div>

      <Button
        variant="outline"
        className="w-full rounded-xl"
        onClick={clearFilters}
        data-testid="button-clear-filters"
      >
        <X className="h-4 w-4 me-2" />
        {t("providers.clear_filters")}
      </Button>
    </div>
  );

  const visibleCategories = (categories ?? []).filter((c) => c.isActive !== false);

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Header />

      <main className="flex-1">
        {/* ── Warm Consumer Healthcare Hero matching Services look ─────────── */}
        <section className="relative overflow-hidden border-b bg-gradient-to-b from-primary/[0.06] via-background to-background">
          <div className="container mx-auto px-4 pt-4 pb-8 sm:pb-10">
            <PageBreadcrumbs
              items={[{ label: t("common.home", "Home"), href: "/" }, { label: getPageTitle() }]}
              fallback="/"
            />
            <div className="max-w-3xl mx-auto text-center pt-2">
              <p className="text-xs font-semibold tracking-wide text-primary uppercase mb-2">
                {t("providers.eyebrow", "Verified Healthcare Network")}
              </p>
              <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-foreground text-balance leading-[1.12]">
                {getPageTitle()}
              </h1>
              <p className="text-muted-foreground mt-3 text-base sm:text-lg max-w-2xl mx-auto leading-relaxed">
                {getPageDescription()}
              </p>
              <div className="mt-6 max-w-2xl mx-auto">
                <SearchBar variant="compact" />
              </div>
            </div>
          </div>
        </section>

        {/* ── Visual Specialty Selector Strip matching Services page ──────── */}
        {visibleCategories.length > 0 && (
          <section className="border-b bg-background">
            <div className="container mx-auto px-4 py-5">
              <div className="flex items-stretch gap-2.5 overflow-x-auto pb-1 sm:grid sm:grid-cols-4 xl:grid-cols-8 sm:overflow-visible">
                <button
                  type="button"
                  onClick={() => setFilters((f) => ({ ...f, type: "" }))}
                  data-testid="tab-provider-type-all"
                  className={cn(
                    "min-w-[135px] sm:min-w-0 flex flex-col items-start justify-between p-3 rounded-2xl border text-start transition-all duration-150",
                    !filters.type
                      ? "border-primary ring-1 ring-primary/20 bg-primary/[0.04]"
                      : "border-border/80 bg-card hover:border-border hover:bg-muted/30"
                  )}
                >
                  <div className="h-8 w-8 rounded-xl bg-primary/10 text-primary flex items-center justify-center mb-2">
                    <Sparkles className="h-4 w-4" />
                  </div>
                  <p className="text-xs font-semibold text-foreground truncate w-full">
                    {t("providers.all_specialties", "All Specialties")}
                  </p>
                </button>

                {visibleCategories.map((cat) => {
                  const Icon = CATEGORY_ICON[cat.slug] || Stethoscope;
                  const theme = CATEGORY_SURFACE[cat.slug] || DEFAULT_CATEGORY_SURFACE;
                  const active = filters.type === cat.slug;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() =>
                        setFilters((f) => ({ ...f, type: active ? "" : cat.slug }))
                      }
                      data-testid={`tab-provider-type-${cat.slug}`}
                      className={cn(
                        "min-w-[140px] sm:min-w-0 flex flex-col items-start justify-between p-3 rounded-2xl border text-start transition-all duration-150",
                        active
                          ? theme.activeBorder
                          : "border-border/80 bg-card hover:border-border hover:bg-muted/30"
                      )}
                    >
                      <div className={cn("h-8 w-8 rounded-xl flex items-center justify-center mb-2", theme.iconBg)}>
                        <Icon className="h-4 w-4" />
                      </div>
                      <p className="text-xs font-semibold text-foreground truncate w-full">
                        {localize(cat.name)}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>
          </section>
        )}

        {/* ── Recommended for you (patients, no active search) ────────────── */}
        {noActiveSearch && (recLoading || (recData?.providers ?? []).length > 0) && (
          <section className="py-7 border-b bg-muted/15">
            <div className="container mx-auto px-4">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <div className="flex items-center gap-2">
                  <Sparkles className="h-4.5 w-4.5 text-primary" />
                  <h2 className="text-lg font-semibold text-foreground">
                    {t("public_pages.providers_recommended")}
                  </h2>
                  {recData?.fallbackUsed && (
                    <span className="text-xs text-muted-foreground">
                      · {t("public_pages.providers_top_rated")}
                    </span>
                  )}
                </div>
              </div>
              {recLoading ? (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
                  {Array.from({ length: 4 }).map((_, i) => <ProviderCardSkeleton key={i} />)}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5 items-stretch">
                  {(recData?.providers ?? []).map((p) => (
                    <div key={p.id} className="flex flex-col">
                      <div className="flex-1">
                        <ProviderCard provider={p as ProviderWithUser} nextAvailable="Today" />
                      </div>
                      {p.matchReasons.length > 0 && (
                        <p className="mt-2 px-1 text-[11px] text-muted-foreground truncate">
                          {p.matchReasons.slice(0, 2).map((r) => localizeMatchReason(r, t)).join(" · ")}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        )}

        <section className="py-8 sm:py-10">
          <div className="container mx-auto px-4">
            <div className="flex flex-col lg:flex-row gap-8">
              <aside className="hidden lg:block w-68 flex-shrink-0">
                <div className="sticky top-24 rounded-2xl border border-border/80 bg-card p-5">
                  <h2 className="text-base font-semibold text-foreground mb-4">{t("providers.filters")}</h2>
                  <FilterContent />
                </div>
              </aside>

              <div className="flex-1 min-w-0">
                {(() => {
                  const chips: { label: string; key: string; onRemove: () => void }[] = [];
                  if (filters.q) chips.push({ label: `"${filters.q}"`, key: "q", onRemove: () => setFilters((f) => ({ ...f, q: "" })) });
                  if (filters.type) chips.push({ label: localize(filters.type), key: "type", onRemove: () => setFilters((f) => ({ ...f, type: "" })) });
                  if (filters.location) chips.push({ label: filters.location, key: "location", onRemove: () => setFilters((f) => ({ ...f, location: "" })) });
                  if (filters.minRating > 0) chips.push({ label: `${filters.minRating}★+`, key: "rating", onRemove: () => setFilters((f) => ({ ...f, minRating: 0 })) });
                  if (filters.homeVisit) chips.push({ label: t("providers.home_visit_available", "Home visit"), key: "homeVisit", onRemove: () => setFilters((f) => ({ ...f, homeVisit: false })) });
                  if (filters.online) chips.push({ label: t("providers.online_consultation", "Online"), key: "online", onRemove: () => setFilters((f) => ({ ...f, online: false })) });
                  if (filters.verifiedOnly) chips.push({ label: t("providers.verified_only", "Verified only"), key: "verified", onRemove: () => setFilters((f) => ({ ...f, verifiedOnly: false })) });
                  if (filters.priceRange[0] > 0 || filters.priceRange[1] < maxPrice) chips.push({ label: `${formatInCurrency(filters.priceRange[0], currencyCode)}–${formatInCurrency(filters.priceRange[1], currencyCode)}`, key: "price", onRemove: () => setFilters((f) => ({ ...f, priceRange: [0, maxPrice] })) });
                  if (chips.length === 0) return null;
                  return (
                    <div className="flex flex-wrap items-center gap-2 mb-5" data-testid="active-filter-chips">
                      <span className="text-xs text-muted-foreground font-medium">
                        {t("providers.active_filters", "Active filters:")}
                      </span>
                      {chips.map((chip) => (
                        <button
                          key={chip.key}
                          type="button"
                          onClick={chip.onRemove}
                          data-testid={`chip-filter-${chip.key}`}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card ps-2.5 pe-2 py-1 text-xs font-medium text-foreground hover:border-destructive/40 hover:bg-destructive/5 hover:text-destructive transition-colors"
                        >
                          <span>{chip.label}</span>
                          <X className="h-3 w-3" />
                        </button>
                      ))}
                      <button
                        type="button"
                        className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground transition-colors ms-1"
                        onClick={clearFilters}
                        data-testid="button-clear-all-chips"
                      >
                        {t("providers.clear_all", "Clear all")}
                      </button>
                    </div>
                  );
                })()}

                <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
                  <p className="text-sm font-medium text-muted-foreground tabular-nums" data-testid="text-results-count">
                    {isLoading
                      ? t("providers.loading")
                      : t("providers.results_found", { count: totalCount })}
                  </p>

                  <div className="flex items-center gap-2 flex-wrap">
                    <Sheet>
                      <SheetTrigger asChild>
                        <Button
                          variant="outline"
                          size="sm"
                          className="lg:hidden relative rounded-xl min-h-[38px]"
                          data-testid="button-mobile-filters"
                        >
                          <SlidersHorizontal className="h-4 w-4 me-2" />
                          {t("providers.filters")}
                          {(() => {
                            const count = [
                              filters.q,
                              filters.type,
                              filters.location,
                              filters.minRating > 0,
                              filters.homeVisit,
                              filters.online,
                              filters.verifiedOnly,
                              filters.priceRange[0] > 0 || filters.priceRange[1] < maxPrice,
                            ].filter(Boolean).length;
                            return count > 0 ? (
                              <span
                                className="absolute -top-1.5 -end-1.5 h-4 w-4 rounded-full bg-primary text-primary-foreground text-[10px] font-bold flex items-center justify-center"
                                data-testid="badge-filter-count"
                              >
                                {count}
                              </span>
                            ) : null;
                          })()}
                        </Button>
                      </SheetTrigger>
                      <SheetContent side="left" className="w-80 overflow-y-auto">
                        <SheetHeader>
                          <SheetTitle>{t("providers.filters")}</SheetTitle>
                        </SheetHeader>
                        <div className="mt-6">
                          <FilterContent />
                        </div>
                      </SheetContent>
                    </Sheet>

                    <div className="flex items-center gap-1 rounded-xl border p-0.5 bg-muted/40" data-testid="view-mode-toggle">
                      <Button
                        variant={viewMode === "list" ? "secondary" : "ghost"}
                        size="sm"
                        className="h-8 px-2.5 rounded-lg"
                        onClick={() => setViewMode("list")}
                        data-testid="button-view-list"
                        title={t("providers.list_view", "List view")}
                      >
                        <List className="h-4 w-4" />
                      </Button>
                      <Button
                        variant={viewMode === "map" ? "secondary" : "ghost"}
                        size="sm"
                        className="h-8 px-2.5 rounded-lg"
                        onClick={() => setViewMode("map")}
                        data-testid="button-view-map"
                        title={t("providers.map_view", "Map view")}
                      >
                        <Map className="h-4 w-4" />
                      </Button>
                    </div>

                    {viewMode === "list" && (
                      <Select value={sortBy} onValueChange={setSortBy}>
                        <SelectTrigger className="w-[165px] rounded-xl h-9" data-testid="select-sort">
                          <SelectValue placeholder={t("providers.sort_by")} />
                        </SelectTrigger>
                        <SelectContent className="rounded-xl">
                          <SelectItem value="rating">{t("providers.top_rated")}</SelectItem>
                          <SelectItem value="price-low">{t("providers.price_low_high")}</SelectItem>
                          <SelectItem value="price-high">{t("providers.price_high_low")}</SelectItem>
                          <SelectItem value="experience">{t("providers.most_experienced")}</SelectItem>
                        </SelectContent>
                      </Select>
                    )}
                  </div>
                </div>

                {viewMode === "map" ? (
                  <ProviderMapView providers={sortedProviders} isLoading={isLoading} />
                ) : isLoading ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5 items-stretch">
                    {Array.from({ length: PAGE_SIZE }).map((_, i) => (
                      <ProviderCardSkeleton key={i} />
                    ))}
                  </div>
                ) : sortedProviders.length > 0 ? (
                  <>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-5 items-stretch">
                      {sortedProviders.map((provider) => (
                        <ProviderCard
                          key={provider.id}
                          provider={provider}
                          nextAvailable="Today, 3:00 PM"
                        />
                      ))}
                    </div>

                    {totalPages > 1 && (
                      <div className="flex items-center justify-center gap-2 mt-9 flex-wrap" data-testid="pagination-controls">
                        <Button
                          variant="outline"
                          size="sm"
                          className="rounded-xl"
                          onClick={() => {
                            setPage((p) => Math.max(1, p - 1));
                            window.scrollTo({ top: 0, behavior: "smooth" });
                          }}
                          disabled={page <= 1}
                          data-testid="button-prev-page"
                        >
                          <ChevronLeft className="h-4 w-4 rtl:rotate-180" />
                          {t("common.previous", "Previous")}
                        </Button>

                        <div className="flex items-center gap-1">
                          {Array.from({ length: Math.min(totalPages, 7) }, (_, i) => {
                            let pageNum: number;
                            if (totalPages <= 7) {
                              pageNum = i + 1;
                            } else if (page <= 4) {
                              pageNum = i + 1;
                            } else if (page >= totalPages - 3) {
                              pageNum = totalPages - 6 + i;
                            } else {
                              pageNum = page - 3 + i;
                            }
                            return (
                              <Button
                                key={pageNum}
                                variant={pageNum === page ? "default" : "outline"}
                                size="sm"
                                className="w-9 h-9 p-0 rounded-xl tabular-nums"
                                onClick={() => {
                                  setPage(pageNum);
                                  window.scrollTo({ top: 0, behavior: "smooth" });
                                }}
                                data-testid={`button-page-${pageNum}`}
                              >
                                {pageNum}
                              </Button>
                            );
                          })}
                        </div>

                        <Button
                          variant="outline"
                          size="sm"
                          className="rounded-xl"
                          onClick={() => {
                            setPage((p) => Math.min(totalPages, p + 1));
                            window.scrollTo({ top: 0, behavior: "smooth" });
                          }}
                          disabled={page >= totalPages}
                          data-testid="button-next-page"
                        >
                          {t("common.next", "Next")}
                          <ChevronRight className="h-4 w-4 rtl:rotate-180" />
                        </Button>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="text-center py-16 px-4 rounded-2xl border border-dashed bg-muted/20">
                    <div className="w-14 h-14 rounded-2xl bg-muted mx-auto mb-4 flex items-center justify-center">
                      <SlidersHorizontal className="h-7 w-7 text-muted-foreground" />
                    </div>
                    <h3 className="text-lg font-semibold text-foreground mb-1.5">{t("providers.no_providers")}</h3>
                    <p className="text-sm text-muted-foreground mb-5 max-w-md mx-auto">
                      {t("providers.adjust_filters")}
                    </p>
                    <Button
                      variant="outline"
                      className="rounded-xl"
                      onClick={clearFilters}
                      data-testid="button-reset-filters"
                    >
                      {t("providers.reset_filters")}
                    </Button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
}
