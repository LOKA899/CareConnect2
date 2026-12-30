import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { AvatarMD } from "@/components/ui/provider-image";
import {
  Star,
  MapPin,
  Clock,
  CheckCircle2,
  Video,
  Home,
  Heart,
  MessageSquare,
  Zap,
  LayoutGrid,
  Building2,
  ArrowRight,
} from "lucide-react";
import type { ProviderWithUser, ReviewWithPatient } from "@shared/schema";
import { useAuth } from "@/lib/auth";
import { useQuery, useMutation } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { showErrorModal } from "@/components/error-modal";
import { useCurrency, getCurrencyConfigForCountry, type ProviderPriceDisplay } from "@/lib/currency";
import { localizeMedicalTerm } from "@/lib/medical-localization";
import { localizeClinicName, localizePersonName, localizePlace, localizeTitle } from "@shared/display-localization";
import { getCategorySurface } from "@/lib/category-theme";
import { cn } from "@/lib/utils";

interface ProviderCardProps {
  provider: ProviderWithUser;
  nextAvailable?: string;
}

export function ProviderCard({ provider, nextAvailable }: ProviderCardProps) {
  const { t, i18n } = useTranslation();
  const activeLng = (i18n.language || "en").split("-")[0];
  const localize = (value: unknown) => localizeMedicalTerm(value, t);
  const localizedNextAvailable = nextAvailable
    ?.replace(/^Today\b/, t("member_time.today", "Today"))
    .replace(/^Tomorrow\b/, t("member_time.tomorrow", "Tomorrow"));
  const { user, isAuthenticated } = useAuth();
  const canBook = !user || user.role === "patient";
  const { toast } = useToast();
  const isPatient = isAuthenticated && user?.role === "patient";

  const { formatConverted } = useCurrency();
  const providerCountry = (provider as any).countryCode as string | undefined;
  const providerNativeCurrency = getCurrencyConfigForCountry(providerCountry).code;

  const minServicePrice = (provider as any).minServicePrice;
  const serviceCount: number = (provider as any).serviceCount ?? 0;
  const priceLabel = useMemo<ProviderPriceDisplay>(() => {
    if (minServicePrice == null) return { kind: "contact" };
    const min = Number(minServicePrice);
    if (!Number.isFinite(min)) return { kind: "contact" };
    if (min <= 0) return { kind: "free" };
    return { kind: "from", text: formatConverted(min, providerNativeCurrency) };
  }, [minServicePrice, providerNativeCurrency, formatConverted]);

  const avgResponseMinutes: number | null =
    (provider as any).avgResponseMinutes ?? null;

  const { data: savedRes } = useQuery<{ saved: boolean }>({
    queryKey: ["/api/saved-providers", provider.id, "status"],
    queryFn: async () => {
      const r = await fetch(`/api/saved-providers/${provider.id}`, {
        headers: { Authorization: `Bearer ${localStorage.getItem("token") || ""}` },
      });
      if (!r.ok) return { saved: false };
      return r.json();
    },
    enabled: isPatient,
  });
  const isSaved = savedRes?.saved === true;

  const { data: reviewList } = useQuery<ReviewWithPatient[]>({
    queryKey: [`/api/providers/${provider.id}/reviews`],
    enabled: Number(provider.totalReviews) > 0,
    staleTime: 300_000,
  });
  const topReview = reviewList && reviewList.length > 0 ? reviewList[0] : null;

  const toggleSavedMutation = useMutation({
    mutationFn: async () => {
      const method = isSaved ? "DELETE" : "POST";
      const res = await apiRequest(method, `/api/saved-providers/${provider.id}`);
      if (!res.ok && res.status !== 204) {
        throw new Error("Failed to update saved status");
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/saved-providers", provider.id, "status"] });
      queryClient.invalidateQueries({ queryKey: ["/api/saved-providers"] });
      toast({
        title: isSaved
          ? t("provider_card.removed_from_saved", "Removed from saved")
          : t("provider_card.added_to_saved", "Added to your saved providers"),
      });
    },
    onError: () => {
      showErrorModal({
        title: t("common.error", "Error"),
        description: t("provider_card.save_failed", "Could not update saved providers"),
        context: "provider-card.save",
      });
    },
  });

  const formatResponseTime = (minutes: number) => {
    if (minutes < 60) return t("provider_card.responds_in_minutes", "{{minutes}} min", { minutes });
    const hours = Math.round(minutes / 60);
    if (hours < 24) return t("provider_card.responds_in_hours", "{{hours}}h", { hours });
    const days = Math.round(hours / 24);
    return t("provider_card.responds_in_days", "{{days}}d", { days });
  };

  const isClinic = (provider as any).accountType === "clinic";
  const clinicName = (provider as any).clinicName as string | undefined;
  const cardDisplayTitle = (provider as any).displayTitle as string | undefined;
  const providerSubcategory = (provider as any).providerSubcategory as string | undefined;
  const providerCategory = (provider as any).providerCategory as string | undefined;

  const baseFullName = `${provider.user.firstName ?? ""} ${provider.user.lastName ?? ""}`.trim();
  const localizedPerson = localizePersonName(baseFullName, activeLng);
  const localizedTitlePrefix =
    cardDisplayTitle && cardDisplayTitle.length <= 10 && cardDisplayTitle.endsWith(".")
      ? localizeTitle(localize(cardDisplayTitle), activeLng)
      : "";
  const prefixedName =
    localizedTitlePrefix && !localizedPerson.startsWith(localizedTitlePrefix)
      ? `${localizedTitlePrefix} ${localizedPerson}`
      : localizedPerson;
  const displayName = isClinic && clinicName ? localizeClinicName(clinicName, activeLng) : prefixedName;

  const surface = getCategorySurface(provider.providerType || providerCategory);
  const modes: string[] = (provider as any).serviceModes ?? [];
  const homeRadiusKm: number | null = (provider as any).maxTravelDistanceKm ?? null;
  const modeConfigs = [
    { key: "online", altKey: "telemedicine", icon: Video, label: t("provider_card.online", "Online") },
    { key: "home_visit", altKey: "home_visit", icon: Home, label: t("provider_card.home_visit", "Home Visit") },
    { key: "clinic_visit", altKey: "clinic_visit", icon: Building2, label: t("provider_card.clinic", "Clinic") },
  ].filter((m) => modes.includes(m.key) || modes.includes(m.altKey));

  const ratingNum = Number(provider.rating ?? 0);

  return (
    <article
      className="group relative flex flex-col justify-between rounded-2xl border border-border/80 bg-card p-5 transition-all duration-200 hover:shadow-md hover:border-primary/40 hover:-translate-y-0.5 overflow-hidden h-full"
      data-testid={`card-provider-${provider.id}`}
    >
      {/* Subtle category top tint matching services cards */}
      <div
        className={cn(
          "pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b opacity-60",
          surface.subtleBg
        )}
      />

      <div className="relative flex flex-col gap-4 flex-1">
        {/* Top unboxed metadata kicker */}
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
            {cardDisplayTitle ? (
              <span
                className={cn("font-semibold truncate", surface.accentText)}
                data-testid={`badge-displaytitle-${provider.id}`}
              >
                {localize(cardDisplayTitle)}
              </span>
            ) : providerCategory ? (
              <span className={cn("font-semibold truncate", surface.accentText)}>
                {localize(providerCategory)}
              </span>
            ) : null}
            {isClinic && (
              <>
                {(cardDisplayTitle || providerCategory) && <span aria-hidden="true">·</span>}
                <span className="font-medium text-foreground/80">
                  {t("provider_card.clinic", "Clinic")}
                </span>
              </>
            )}
            {provider.isVerified && (
              <>
                {(cardDisplayTitle || providerCategory || isClinic) && <span aria-hidden="true">·</span>}
                <span
                  className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium"
                  data-testid={`badge-verified-${provider.id}`}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {t("provider_card.verified", "Verified")}
                </span>
              </>
            )}
          </div>

          {isPatient && (
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 -me-1 -mt-1 shrink-0 rounded-full"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                toggleSavedMutation.mutate();
              }}
              disabled={toggleSavedMutation.isPending}
              aria-label={isSaved
                ? t("provider_card.unsave", "Remove from saved")
                : t("provider_card.save", "Save provider")}
              data-testid={`button-save-${provider.id}`}
            >
              <Heart
                className={cn(
                  "h-4.5 w-4.5 transition-colors",
                  isSaved ? "fill-red-500 text-red-500" : "text-muted-foreground"
                )}
              />
            </Button>
          )}
        </div>

        {/* Identity row */}
        <div className="flex items-start gap-3.5">
          <AvatarMD
            src={provider.user.avatarUrl}
            name={displayName}
            className="ring-1 ring-border/80 shrink-0"
          />

          <div className="flex-1 min-w-0">
            <Link href={`/provider/${provider.id}`} className="block">
              <h3
                className="font-semibold text-lg text-foreground leading-snug group-hover:text-primary transition-colors truncate"
                data-testid={`text-provider-name-${provider.id}`}
                dir="auto"
              >
                {displayName}
              </h3>
            </Link>

            {providerSubcategory && (
              <p
                className="text-sm text-muted-foreground mt-0.5 truncate"
                data-testid={`text-subcategory-${provider.id}`}
              >
                {localize(providerSubcategory)}
              </p>
            )}

            {/* Rating · City · Experience */}
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 mt-2 text-xs text-muted-foreground tabular-nums">
              <span className="inline-flex items-center gap-1 text-foreground font-medium">
                <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                <span>{ratingNum.toFixed(1)}</span>
                <span className="text-muted-foreground font-normal">({provider.totalReviews || 0})</span>
              </span>
              {provider.user.city && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 truncate max-w-[140px]">
                    <MapPin className="h-3 w-3 shrink-0" />
                    <span className="truncate">{localizePlace(provider.user.city, activeLng)}</span>
                  </span>
                </>
              )}
              {provider.yearsExperience && provider.yearsExperience > 0 ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    {t("provider_card.years_experience_short", "{{count}}+ yrs exp.", {
                      count: provider.yearsExperience,
                    })}
                  </span>
                </>
              ) : null}
            </div>
          </div>
        </div>

        {/* Visit Modes + Response Speed */}
        {(modeConfigs.length > 0 || (avgResponseMinutes !== null && avgResponseMinutes !== undefined)) && (
          <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-xs text-muted-foreground">
            {modeConfigs.map(({ key, icon: Icon, label }) => (
              <span key={key} className="inline-flex items-center gap-1.5 text-foreground/85 font-medium">
                <Icon className="h-3.5 w-3.5 text-primary shrink-0" />
                <span>
                  {label}
                  {key === "home_visit" && homeRadiusKm && homeRadiusKm > 0 && (
                    <span className="text-muted-foreground font-normal ms-1 tabular-nums">
                      ({homeRadiusKm} {t("common.km_unit", { defaultValue: "km" })})
                    </span>
                  )}
                </span>
              </span>
            ))}
            {avgResponseMinutes !== null && avgResponseMinutes !== undefined && (
              <span
                className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-medium tabular-nums"
                data-testid={`response-time-${provider.id}`}
                title={t("provider_card.avg_response_time", "Average response time")}
              >
                <Zap className="h-3.5 w-3.5 shrink-0" />
                <span>{formatResponseTime(avgResponseMinutes)}</span>
              </span>
            )}
          </div>
        )}

        {/* Recent verified review snippet */}
        {topReview && topReview.comment && (
          <div
            className="rounded-xl border border-border/60 bg-muted/25 p-3 text-xs space-y-1"
            data-testid={`review-preview-${provider.id}`}
          >
            <div className="flex items-center gap-1">
              <MessageSquare className="h-3 w-3 text-muted-foreground me-0.5" />
              {[...Array(5)].map((_, i) => (
                <Star
                  key={i}
                  className={cn(
                    "h-3 w-3",
                    i < topReview.rating ? "fill-amber-400 text-amber-400" : "fill-muted text-muted"
                  )}
                />
              ))}
            </div>
            <p className="text-muted-foreground line-clamp-2 leading-relaxed">
              "{topReview.comment}"
            </p>
            <p className="text-[11px] text-muted-foreground/80">
              — <bdi>{topReview.patient?.firstName ? localizePersonName(topReview.patient.firstName, activeLng) : t("common.patient", "Member")}</bdi>
            </p>
          </div>
        )}
      </div>

      {/* Footer matching services cards */}
      <div className="relative flex items-end justify-between gap-3 pt-4 mt-5 border-t border-border/60">
        <div className="min-w-0" data-testid={`price-${provider.id}`}>
          {priceLabel.kind === "from" && (
            <>
              <p className="text-[11px] text-muted-foreground">
                {t("provider_card.from_label", "Starting at")}
              </p>
              <p
                className="text-xl font-bold text-foreground tabular-nums tracking-tight"
                data-testid={`text-price-${provider.id}`}
              >
                {priceLabel.text}
              </p>
            </>
          )}
          {priceLabel.kind === "free" && (
            <p
              className="text-xl font-bold text-emerald-600 dark:text-emerald-400 tabular-nums"
              data-testid={`text-price-${provider.id}`}
            >
              {t("provider_card.free", "Free")}
            </p>
          )}
          {priceLabel.kind === "contact" && (
            <p
              className="text-xs font-medium text-muted-foreground leading-snug"
              data-testid={`text-price-${provider.id}`}
            >
              {t("provider_card.contact_for_pricing", "Contact for pricing")}
            </p>
          )}
          {serviceCount > 0 && (
            <div
              className="flex items-center gap-1 mt-0.5 text-xs text-muted-foreground tabular-nums"
              data-testid={`service-count-${provider.id}`}
            >
              <LayoutGrid className="h-3 w-3 shrink-0" />
              <span>
                {serviceCount === 1
                  ? t("provider_card.service_count_one", "1 service available")
                  : t("provider_card.service_count_many", "{{count}} services available", {
                      count: serviceCount,
                    })}
              </span>
            </div>
          )}
        </div>

        <div className="flex flex-col items-end shrink-0">
          {nextAvailable && (
            <div className="flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-400 font-medium mb-1.5 tabular-nums">
              <Clock className="h-3 w-3 shrink-0" />
              <span>{t("provider_card.next", "Next")}: {localizedNextAvailable}</span>
            </div>
          )}
          <Button
            asChild
            size="sm"
            className="rounded-xl px-4 min-h-[38px] whitespace-nowrap shrink-0"
            data-testid={`button-book-${provider.id}`}
          >
            <Link href={`/provider/${provider.id}`}>
              {canBook ? t("profile.book_now") : t("common.view_profile")}
              <ArrowRight className="h-3.5 w-3.5 ms-1.5 rtl:rotate-180" />
            </Link>
          </Button>
        </div>
      </div>
    </article>
  );
}

export function ProviderCardSkeleton() {
  return (
    <div className="rounded-2xl border border-border/80 bg-card p-5 space-y-4">
      <div className="h-3.5 w-32 bg-muted rounded animate-pulse" />
      <div className="flex items-start gap-3.5">
        <div className="h-14 w-14 rounded-full bg-muted animate-pulse shrink-0" />
        <div className="flex-1 space-y-2">
          <div className="h-5 w-3/4 bg-muted rounded animate-pulse" />
          <div className="h-4 w-1/2 bg-muted rounded animate-pulse" />
          <div className="h-3.5 w-2/3 bg-muted rounded animate-pulse" />
        </div>
      </div>
      <div className="h-4 w-48 bg-muted rounded animate-pulse" />
      <div className="flex justify-between items-center pt-4 border-t border-border/60">
        <div className="h-8 w-20 bg-muted rounded animate-pulse" />
        <div className="h-9 w-28 bg-muted rounded-xl animate-pulse" />
      </div>
    </div>
  );
}
