import { AvatarMD } from "@/components/ui/provider-image";
import { Star } from "lucide-react";
import { useTranslation } from "react-i18next";

export function Testimonials() {
  const { t } = useTranslation();

  const testimonials = [
    {
      id: 1,
      name: t("testimonials.items.t1_name"),
      role: t("testimonials.patient"),
      avatar: "",
      rating: 5,
      comment: t("testimonials.items.t1_comment"),
    },
    {
      id: 2,
      name: t("testimonials.items.t2_name"),
      role: t("testimonials.patient"),
      avatar: "",
      rating: 5,
      comment: t("testimonials.items.t2_comment"),
    },
    {
      id: 3,
      name: t("testimonials.items.t3_name"),
      role: t("testimonials.patient"),
      avatar: "",
      rating: 5,
      comment: t("testimonials.items.t3_comment"),
    },
  ];

  return (
    <section className="py-14 sm:py-16 bg-muted/20">
      <div className="container mx-auto px-4">
        <div className="max-w-2xl mb-10">
          <p className="text-xs font-semibold tracking-wide text-primary uppercase mb-2">
            {t("testimonials.eyebrow", "Member Stories")}
          </p>
          <h2 className="text-2xl sm:text-4xl font-bold tracking-tight text-foreground text-balance">
            {t("testimonials.title")}
          </h2>
          <p className="text-muted-foreground mt-2 text-base leading-relaxed">
            {t("testimonials.description")}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5 items-stretch">
          {testimonials.map((testimonial) => (
            <article
              key={testimonial.id}
              className="rounded-2xl border border-border/80 bg-card p-6 flex flex-col justify-between transition-all duration-200 hover:shadow-md hover:border-primary/30"
              data-testid={`testimonial-${testimonial.id}`}
            >
              <div>
                <div className="flex items-center gap-0.5 mb-4">
                  {Array.from({ length: 5 }).map((_, i) => (
                    <Star
                      key={i}
                      className={`h-4 w-4 ${
                        i < testimonial.rating
                          ? "fill-amber-400 text-amber-400"
                          : "fill-muted text-muted"
                      }`}
                    />
                  ))}
                </div>
                <p className="text-foreground/90 leading-relaxed text-sm sm:text-base">
                  "{testimonial.comment}"
                </p>
              </div>

              <div className="flex items-center gap-3.5 pt-5 mt-6 border-t border-border/60">
                <AvatarMD
                  src={testimonial.avatar}
                  name={testimonial.name}
                  className="ring-1 ring-border"
                />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-foreground truncate">{testimonial.name}</p>
                  <p className="text-xs text-muted-foreground">{testimonial.role}</p>
                </div>
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
