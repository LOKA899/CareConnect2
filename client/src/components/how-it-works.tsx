import { Timer, Video, CreditCard, ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";

export function HowItWorks() {
  const { t } = useTranslation();

  const steps = [
    {
      icon: Timer,
      title: t("how_it_works.step1_title", "Instant Slot Hold Security"),
      description: t(
        "how_it_works.step1_desc",
        "Checkout countdown protections lock your chosen time slot the moment you begin booking — no double-bookings, ever."
      ),
      step: "01",
      iconBg: "bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300",
    },
    {
      icon: Video,
      title: t("how_it_works.step2_title", "Encrypted Pre-Flight Telehealth Lobbies"),
      description: t(
        "how_it_works.step2_desc",
        "Your video session opens in an encrypted waiting room with live mic and camera checks before you connect with your provider."
      ),
      step: "02",
      iconBg: "bg-violet-100 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300",
    },
    {
      icon: CreditCard,
      title: t("how_it_works.step3_title", "Multi-Currency Stripe Digital Wallets"),
      description: t(
        "how_it_works.step3_desc",
        "Pay in your local currency via Stripe-powered digital wallets supporting instant multi-rail global payments."
      ),
      step: "03",
      iconBg: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300",
    },
    {
      icon: ShieldCheck,
      title: t("how_it_works.step4_title", "Immutable Double-Entry Ledger Audits"),
      description: t(
        "how_it_works.step4_desc",
        "Every transaction is recorded in a tamper-proof double-entry ledger with full audit trails and privacy safeguards."
      ),
      step: "04",
      iconBg: "bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300",
    },
  ];

  return (
    <section className="py-14 sm:py-16 border-t bg-muted/25">
      <div className="container mx-auto px-4">
        <div className="max-w-2xl mb-10">
          <p className="text-xs font-semibold tracking-wide text-primary uppercase mb-2">
            {t("how_it_works.eyebrow", "Simple Care Journey")}
          </p>
          <h2 className="text-2xl sm:text-4xl font-bold tracking-tight text-foreground text-balance">
            {t("how_it_works.title")}
          </h2>
          <p className="text-muted-foreground mt-2 text-base leading-relaxed">
            {t("how_it_works.description")}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5 items-stretch">
          {steps.map((step, index) => (
            <article
              key={step.step}
              className="rounded-2xl border border-border/80 bg-card p-5 flex flex-col justify-between"
              data-testid={`step-${index + 1}`}
            >
              <div>
                <div className="flex items-center justify-between gap-2 mb-4">
                  <div className={cn("h-10 w-10 rounded-xl flex items-center justify-center", step.iconBg)}>
                    <step.icon className="h-5 w-5" />
                  </div>
                  <span className="text-xs font-semibold text-muted-foreground tabular-nums tracking-wider">
                    {step.step}
                  </span>
                </div>
                <h3 className="text-base font-semibold text-foreground leading-snug mb-2">
                  {step.title}
                </h3>
                <p className="text-sm text-muted-foreground leading-relaxed">
                  {step.description}
                </p>
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
