import { Link, useLocation } from "wouter";
import { useEffect } from "react";
import { SearchBar } from "@/components/search-bar";
import { ServiceCategories } from "@/components/service-categories";
import { HowItWorks } from "@/components/how-it-works";
import { StatsSection } from "@/components/stats-section";
import { Testimonials } from "@/components/testimonials";
import { CTASection } from "@/components/cta-section";
import { Header } from "@/components/header";
import { Footer } from "@/components/footer";
import { ContactForm } from "@/components/contact-form";
import { RecentlyViewedProviders } from "@/components/recently-viewed-providers";
import { Shield, Clock, Award, CreditCard, Wallet, Banknote, ArrowRight } from "lucide-react";
import { SiVisa, SiMastercard, SiGooglepay, SiApplepay } from "react-icons/si";
import { useAuth } from "@/lib/auth";
import { useTranslation } from "react-i18next";
import { usePageTitle } from "@/hooks/use-page-title";
import { CATEGORY_ICON, CATEGORY_SURFACE } from "@/lib/category-theme";
import { cn } from "@/lib/utils";

export default function Home() {
  const { t } = useTranslation();
  usePageTitle(t("home.meta_title", "Book Healthcare Appointments"));
  const { user, isLoading } = useAuth();
  const [, navigate] = useLocation();

  useEffect(() => {
    if (isLoading) return;
    if (!user) return;
    if (user.role === "patient") {
      navigate("/dashboard", { replace: true });
    } else if (user.role === "provider") {
      navigate("/provider/home", { replace: true });
    } else if (
      user.role === "admin" ||
      user.role === "global_admin" ||
      user.role === "country_admin" ||
      user.role === "verification_admin"
    ) {
      navigate("/admin/home", { replace: true });
    }
  }, [isLoading, user, navigate]);

  const quickSpecialties = [
    { slug: "physician", label: t("common.physicians", "Medical Doctors"), testId: "badge-physicians" },
    { slug: "mental_health", label: t("common.mental_health_pros", "Mental Health"), testId: "badge-mental-health" },
    { slug: "rehabilitation", label: t("common.rehabilitation_pros", "Physical Therapy"), testId: "badge-rehabilitation" },
    { slug: "nursing", label: t("common.nursing_pros", "Nursing"), testId: "badge-nursing" },
    { slug: "dental", label: t("common.dental_pros", "Dental"), testId: "badge-dental" },
    { slug: "nutrition", label: t("common.nutrition_pros", "Nutrition"), testId: "badge-nutrition" },
    { slug: "alternative_medicine", label: t("common.alternative_medicine_pros", "Holistic"), testId: "badge-alternative" },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Header />

      <main className="flex-1">
        {/* ── Warm Consumer Healthcare Hero matching Services look ─────────── */}
        <section className="relative overflow-hidden border-b bg-gradient-to-b from-primary/[0.06] via-background to-background">
          <div className="container mx-auto px-4 pt-10 pb-10 sm:pt-16 sm:pb-14">
            <div className="max-w-4xl mx-auto text-center">
              <p
                className="text-xs font-semibold tracking-wide text-primary uppercase mb-3"
                data-testid="badge-hero"
              >
                {t("hero.trusted_badge")}
              </p>

              <h1 className="text-3xl sm:text-5xl lg:text-6xl font-bold tracking-tight text-foreground text-balance leading-[1.1]">
                {t("hero.title")}{" "}
                <span className="text-primary">{t("hero.title_span")}</span>
              </h1>

              <p className="text-base sm:text-lg text-muted-foreground max-w-2xl mx-auto mt-4 leading-relaxed">
                {t("hero.description")}
              </p>

              <div className="mt-8">
                <SearchBar className="max-w-3xl mx-auto" />
              </div>

              {/* Visual Specialty Selector Strip */}
              <div className="mt-7 flex items-stretch gap-2.5 overflow-x-auto pb-1 sm:grid sm:grid-cols-4 lg:grid-cols-7 sm:overflow-visible">
                {quickSpecialties.map((spec) => {
                  const Icon = CATEGORY_ICON[spec.slug];
                  const theme = CATEGORY_SURFACE[spec.slug];
                  return (
                    <Link
                      key={spec.slug}
                      href={`/providers?type=${spec.slug}`}
                      data-testid={spec.testId}
                      className="min-w-[130px] sm:min-w-0 group flex flex-col items-start justify-between p-3 rounded-2xl border border-border/80 bg-card text-start transition-all duration-150 hover:border-primary/40 hover:shadow-sm hover:-translate-y-0.5"
                    >
                      <div className={cn("h-8 w-8 rounded-xl flex items-center justify-center mb-2", theme.iconBg)}>
                        <Icon className="h-4 w-4" />
                      </div>
                      <span className="text-xs font-semibold text-foreground group-hover:text-primary transition-colors line-clamp-2 leading-snug">
                        {spec.label}
                      </span>
                    </Link>
                  );
                })}
              </div>

              <div className="mt-5 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs text-muted-foreground">
                <Link
                  href="/services"
                  className="inline-flex items-center gap-1 font-medium text-foreground/80 hover:text-primary underline underline-offset-4 decoration-border hover:decoration-primary transition-colors"
                >
                  {t("home.explore_services_catalog", "Browse all services & prices")}
                  <ArrowRight className="h-3.5 w-3.5 rtl:rotate-180" />
                </Link>
                <span aria-hidden="true" className="text-border">·</span>
                <Link
                  href="/providers"
                  className="inline-flex items-center gap-1 font-medium text-foreground/80 hover:text-primary underline underline-offset-4 decoration-border hover:decoration-primary transition-colors"
                >
                  {t("home.browse_providers", "Explore verified professionals")}
                </Link>
              </div>
            </div>
          </div>
        </section>

        {/* ── Trust strip ─────────────────────────────────────────────────── */}
        <section className="border-b bg-muted/25">
          <div className="container mx-auto px-4 py-8 sm:py-10">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              <div
                className="flex items-start gap-3.5 rounded-2xl border border-border/80 bg-card p-4"
                data-testid="feature-verified"
              >
                <div className="h-10 w-10 rounded-xl bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300 flex items-center justify-center shrink-0">
                  <Shield className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-foreground">{t("features.verified_title")}</h3>
                  <p className="text-xs text-muted-foreground mt-1 leading-relaxed">{t("features.verified_desc")}</p>
                </div>
              </div>

              <div
                className="flex items-start gap-3.5 rounded-2xl border border-border/80 bg-card p-4"
                data-testid="feature-booking"
              >
                <div className="h-10 w-10 rounded-xl bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 flex items-center justify-center shrink-0">
                  <Clock className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-foreground">{t("features.booking_title")}</h3>
                  <p className="text-xs text-muted-foreground mt-1 leading-relaxed">{t("features.booking_desc")}</p>
                </div>
              </div>

              <div
                className="flex items-start gap-3.5 rounded-2xl border border-border/80 bg-card p-4"
                data-testid="feature-quality"
              >
                <div className="h-10 w-10 rounded-xl bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 flex items-center justify-center shrink-0">
                  <Award className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-foreground">{t("features.quality_title")}</h3>
                  <p className="text-xs text-muted-foreground mt-1 leading-relaxed">{t("features.quality_desc")}</p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ── Payment Methods ─────────────────────────────────────────────── */}
        <section className="py-6 border-b bg-background">
          <div className="container mx-auto px-4">
            <div className="flex flex-col md:flex-row items-center justify-between gap-4">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {t("payment.accept_title")}
              </p>
              <div className="flex flex-wrap justify-center items-center gap-5 sm:gap-6 text-muted-foreground">
                <div className="flex items-center" data-testid="payment-visa">
                  <SiVisa className="h-6 w-10" />
                </div>
                <div className="flex items-center" data-testid="payment-mastercard">
                  <SiMastercard className="h-6 w-6" />
                </div>
                <div className="flex items-center" data-testid="payment-gpay">
                  <SiGooglepay className="h-6 w-10" />
                </div>
                <div className="flex items-center" data-testid="payment-applepay">
                  <SiApplepay className="h-6 w-10" />
                </div>
                <div className="flex items-center gap-1.5 text-xs" data-testid="payment-card">
                  <CreditCard className="h-4 w-4" />
                  <span>{t("payment.credit_debit")}</span>
                </div>
                <div className="flex items-center gap-1.5 text-xs" data-testid="payment-wallet">
                  <Wallet className="h-4 w-4" />
                  <span>{t("payment.e_wallet")}</span>
                </div>
                <div className="flex items-center gap-1.5 text-xs" data-testid="payment-netbanking">
                  <Banknote className="h-4 w-4" />
                  <span>{t("payment.net_banking")}</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        <RecentlyViewedProviders />
        <ServiceCategories />
        <HowItWorks />
        <StatsSection />
        <Testimonials />
        <ContactForm />
        <CTASection />
      </main>

      <Footer />
    </div>
  );
}
