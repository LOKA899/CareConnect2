import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { ArrowRight, UserPlus } from "lucide-react";
import { useTranslation } from "react-i18next";

export function CTASection() {
  const { t } = useTranslation();

  return (
    <section className="py-16 sm:py-20 border-t bg-gradient-to-b from-primary/[0.06] via-background to-background">
      <div className="container mx-auto px-4">
        <div className="max-w-3xl mx-auto text-center">
          <p className="text-xs font-semibold tracking-wide text-primary uppercase mb-2.5">
            {t("cta.journey_badge")}
          </p>
          <h2 className="text-3xl sm:text-5xl font-bold tracking-tight text-foreground text-balance leading-[1.12]">
            {t("cta.ready_title")}
          </h2>
          <p className="text-base sm:text-lg text-muted-foreground mt-4 mb-8 max-w-2xl mx-auto leading-relaxed">
            {t("cta.description")}
          </p>
          <div className="flex flex-col sm:flex-row gap-3 justify-center">
            <Button
              asChild
              size="lg"
              className="rounded-xl px-6 min-h-[48px] text-base font-semibold whitespace-nowrap shrink-0"
              data-testid="button-find-provider"
            >
              <Link href="/providers">
                {t("common.find_a_provider")}
                <ArrowRight className="ms-2 h-4.5 w-4.5 rtl:rotate-180" />
              </Link>
            </Button>
            <Button
              asChild
              variant="outline"
              size="lg"
              className="rounded-xl px-6 min-h-[48px] text-base font-semibold whitespace-nowrap shrink-0"
              data-testid="button-become-provider"
            >
              <Link href="/become-provider">
                <UserPlus className="me-2 h-4.5 w-4.5" />
                {t("common.become_provider")}
              </Link>
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}
