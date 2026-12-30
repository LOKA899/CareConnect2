import { Users, Award, Calendar, Heart } from "lucide-react";
import { formatCount } from "@/lib/format-utils";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

function AnimatedCounter({ value, suffix, isDecimal = false }: { value: number; suffix: string; isDecimal?: boolean }) {
  const [displayValue, setDisplayValue] = useState(value);

  useEffect(() => {
    setDisplayValue(value);
  }, [value]);

  const formattedValue = isDecimal
    ? displayValue.toFixed(1)
    : formatCount(Math.round(displayValue));

  return <span className="tabular-nums">{formattedValue}{suffix}</span>;
}

export function StatsSection() {
  const { t } = useTranslation();

  const stats = [
    {
      icon: Users,
      value: 10000,
      suffix: "+",
      label: t("stats.patients"),
    },
    {
      icon: Award,
      value: 500,
      suffix: "+",
      label: t("stats.providers"),
    },
    {
      icon: Calendar,
      value: 50000,
      suffix: "+",
      label: t("stats.bookings"),
    },
    {
      icon: Heart,
      value: 4.9,
      suffix: "",
      label: t("stats.rating"),
    },
  ];

  return (
    <section className="py-12 sm:py-14 border-y bg-gradient-to-b from-primary/[0.06] via-background to-background">
      <div className="container mx-auto px-4">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
          {stats.map((stat, index) => (
            <div
              key={index}
              className="rounded-2xl border border-border/80 bg-card p-5 text-center sm:text-start flex flex-col sm:flex-row items-center gap-3.5"
              data-testid={`stat-${index}`}
            >
              <div className="h-11 w-11 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
                <stat.icon className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <p className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground">
                  <AnimatedCounter
                    value={stat.value}
                    suffix={stat.suffix}
                    isDecimal={stat.label === t("stats.rating")}
                  />
                </p>
                <p className="text-xs sm:text-sm text-muted-foreground font-medium mt-0.5">
                  {stat.label}
                </p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
