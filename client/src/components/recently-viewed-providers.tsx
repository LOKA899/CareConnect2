import { useTranslation } from "react-i18next";
import { useQueries } from "@tanstack/react-query";
import { Link } from "wouter";
import { AvatarMD } from "@/components/ui/provider-image";
import { Button } from "@/components/ui/button";
import { Star, Clock, X } from "lucide-react";
import { useRecentlyViewed } from "@/hooks/use-recently-viewed";
import type { ProviderWithUser } from "@shared/schema";

export function RecentlyViewedProviders() {
  const { t } = useTranslation();
  const { ids, clear } = useRecentlyViewed();

  const queries = useQueries({
    queries: ids.map((id) => ({
      queryKey: ["/api/providers", id] as const,
      enabled: !!id,
    })),
  });

  const providers = queries
    .map((q) => q.data as ProviderWithUser | undefined)
    .filter((p): p is ProviderWithUser => !!p);

  if (ids.length === 0 || providers.length === 0) return null;

  return (
    <section className="py-10 sm:py-12 border-b bg-background" data-testid="section-recently-viewed">
      <div className="container mx-auto px-4">
        <div className="flex items-end justify-between gap-4 mb-6">
          <div>
            <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground" data-testid="heading-recently-viewed">
              {t("recently_viewed.title", "Recently viewed")}
            </h2>
            <p className="text-sm text-muted-foreground mt-1">
              {t("recently_viewed.subtitle", "Pick up where you left off")}
            </p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={clear}
            data-testid="button-clear-recently-viewed"
            className="text-muted-foreground whitespace-nowrap shrink-0"
          >
            <X className="h-4 w-4 me-1" />
            {t("recently_viewed.clear", "Clear")}
          </Button>
        </div>

        <div className="flex gap-4 overflow-x-auto pb-2 -mx-4 px-4 snap-x snap-mandatory">
          {providers.map((provider) => {
            const fullName = `${provider.user.firstName} ${provider.user.lastName}`;
            const ratingNum = provider.rating ? Number(provider.rating) : 0;
            const rating = ratingNum > 0 ? ratingNum.toFixed(1) : null;
            return (
              <Link
                key={provider.id}
                href={`/provider/${provider.id}`}
                className="snap-start shrink-0 block"
                data-testid={`card-recent-provider-${provider.id}`}
              >
                <article className="w-64 h-full rounded-2xl border border-border/80 bg-card p-4 transition-all duration-200 hover:shadow-md hover:border-primary/40 hover:-translate-y-0.5 flex flex-col justify-between">
                  <div className="flex items-center gap-3 mb-3">
                    <AvatarMD src={provider.user.avatarUrl} name={fullName} />
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-sm text-foreground truncate" data-testid={`text-recent-name-${provider.id}`}>
                        {fullName}
                      </p>
                      <p className="text-xs text-muted-foreground truncate">
                        {provider.specialization}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-xs pt-3 border-t border-border/60 text-muted-foreground tabular-nums">
                    {rating ? (
                      <div className="flex items-center gap-1">
                        <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                        <span className="font-semibold text-foreground">{rating}</span>
                        <span>({provider.totalReviews ?? 0})</span>
                      </div>
                    ) : (
                      <span>{t("recently_viewed.new_provider", "New")}</span>
                    )}
                    {provider.yearsExperience ? (
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        {provider.yearsExperience}+ {t("recently_viewed.years", "yrs")}
                      </span>
                    ) : null}
                  </div>
                </article>
              </Link>
            );
          })}
        </div>
      </div>
    </section>
  );
}
