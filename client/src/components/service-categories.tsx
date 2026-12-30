import { Link } from "wouter";
import { ArrowRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { CATEGORY_ICON, CATEGORY_SURFACE, DEFAULT_CATEGORY_SURFACE } from "@/lib/category-theme";
import { cn } from "@/lib/utils";

export function ServiceCategories() {
  const { t } = useTranslation();

  const categories = [
    {
      id: "physician",
      title: t("common.physicians", "Medical Doctors & Specialists"),
      description: t("service_categories.physician_desc", "General practitioners, specialists, surgeons and diagnosticians"),
    },
    {
      id: "mental_health",
      title: t("common.mental_health_pros", "Mental Health & Behavioral Professionals"),
      description: t("service_categories.mental_health_desc", "Psychiatrists, psychologists, therapists and counselors"),
    },
    {
      id: "nutrition",
      title: t("common.nutrition_pros", "Nutrition, Dietetics & Metabolic Wellness"),
      description: t("service_categories.nutrition_desc", "Clinical dietitians, nutritionists and metabolic health coaches"),
    },
    {
      id: "rehabilitation",
      title: t("common.rehabilitation_pros", "Physical Therapy & Rehabilitation"),
      description: t("service_categories.rehabilitation_desc", "Physiotherapists, chiropractors, occupational and speech therapists"),
    },
    {
      id: "dental",
      title: t("common.dental_pros", "Dental Care Professionals"),
      description: t("service_categories.dental_desc", "General dentists, orthodontists, oral surgeons and specialists"),
    },
    {
      id: "alternative_medicine",
      title: t("common.alternative_medicine_pros", "Alternative, Holistic & Integrative Medicine"),
      description: t("service_categories.alternative_medicine_desc", "Acupuncturists, naturopaths, Ayurvedic and TCM practitioners"),
    },
    {
      id: "nursing",
      title: t("common.nursing_pros", "Maternal, Nursing & Allied Health Support"),
      description: t("service_categories.nursing_desc", "Registered nurses, home care nurses, midwives and caregivers"),
    },
  ];

  return (
    <section className="py-14 sm:py-16 bg-background">
      <div className="container mx-auto px-4">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold tracking-wide text-primary uppercase mb-2">
              {t("service_categories.eyebrow", "Medical Specialties")}
            </p>
            <h2 className="text-2xl sm:text-4xl font-bold tracking-tight text-foreground text-balance">
              {t("service_categories.title")}
            </h2>
            <p className="text-muted-foreground mt-2 text-base leading-relaxed">
              {t("service_categories.description")}
            </p>
          </div>
          <Link
            href="/services"
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary hover:underline underline-offset-4 whitespace-nowrap shrink-0"
          >
            {t("service_categories.view_all_services", "Browse full catalog")}
            <ArrowRight className="h-4 w-4 rtl:rotate-180" />
          </Link>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5 items-stretch">
          {categories.map((category) => {
            const Icon = CATEGORY_ICON[category.id];
            const surface = CATEGORY_SURFACE[category.id] || DEFAULT_CATEGORY_SURFACE;
            return (
              <Link
                key={category.id}
                href={`/providers?type=${category.id}`}
                className="group block h-full"
                data-testid={`card-category-${category.id}`}
              >
                <article className="relative h-full flex flex-col justify-between rounded-2xl border border-border/80 bg-card p-5 transition-all duration-200 hover:shadow-md hover:border-primary/40 hover:-translate-y-0.5 overflow-hidden">
                  <div
                    className={cn(
                      "pointer-events-none absolute inset-x-0 top-0 h-20 bg-gradient-to-b opacity-60",
                      surface.subtleBg
                    )}
                  />
                  <div className="relative">
                    <div className={cn("h-10 w-10 rounded-xl flex items-center justify-center mb-4", surface.iconBg)}>
                      <Icon className="h-5 w-5" />
                    </div>
                    <h3 className="text-base font-semibold text-foreground leading-snug group-hover:text-primary transition-colors">
                      {category.title}
                    </h3>
                    <p className="text-sm text-muted-foreground mt-2 leading-relaxed line-clamp-2">
                      {category.description}
                    </p>
                  </div>

                  <div className="relative flex items-center justify-between pt-4 mt-5 border-t border-border/60 text-xs font-semibold text-primary">
                    <span>{t("service_categories.find_providers")}</span>
                    <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-1 rtl:rotate-180 rtl:group-hover:-translate-x-1" />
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
