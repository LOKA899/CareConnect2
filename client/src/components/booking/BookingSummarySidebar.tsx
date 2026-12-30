import { useTranslation } from "react-i18next";
import { Loader2, Crown } from "lucide-react";
import { cn } from "@/lib/utils";
import { useCurrency } from "@/lib/currency";
import { formatDate } from "@/lib/datetime";

export interface SummaryLineItem {
  label: string;
  amount: number;
}

export interface BookingSummaryProps {
  providerName?: string | null;
  serviceName?: string | null;
  serviceDuration?: number | null;
  practitionerName?: string | null;
  visitType?: "clinic" | "home" | "online";
  patientAddress?: string;
  selectedDate?: string | null;
  selectedStartTime?: string | null;
  selectedEndTime?: string | null;
  sessionsCount: number;
  additionalSlots: Array<{ date: string; startTime: string; endTime: string }>;
  attendingForLabel?: string | null;
  payMethodLabel?: string | null;
  walletAppliedLocal?: number;
  currency: string;
  totalDue: number;
  fallbackPrice?: number | null;
  fallbackCurrency?: string | null;
  lines?: SummaryLineItem[];
  quoteLoading?: boolean;
  discount?: number;
  membershipDiscount?: number;
  activePackageName?: string | null;
  className?: string;
}

function localizeQuoteLine(
  label: string,
  t: (key: string, defaultValue: string, options?: Record<string, unknown>) => unknown,
): string {
  const trimmed = String(label ?? "").trim();
  const normalized = trimmed.toLowerCase();
  const exact: Record<string, [string, string]> = {
    "base price": ["patient_sweep.booking_base_price", "Base price"],
    "package price": ["patient_sweep.booking_package_price", "Package price"],
    "platform fee": ["patient_sweep.booking_platform_fee", "Platform fee"],
    "service tax": ["patient_sweep.booking_service_tax_label", "Service tax"],
    "platform tax": ["patient_sweep.booking_platform_tax_label", "Platform tax"],
    "total tax": ["patient_sweep.booking_total_tax", "Total tax"],
    tax: ["patient_sweep.booking_total_tax", "Tax"],
    subtotal: ["patient_sweep.booking_subtotal", "Subtotal"],
    "member discount": ["patient_sweep.booking_member_discount", "Member discount"],
    "promo discount": ["patient_sweep.booking_promo_discount", "Promo discount"],
    discount: ["patient_sweep.booking_discount", "Discount"],
    "visit type fee": ["patient_sweep.booking_visit_type_fee", "Visit type fee"],
    "clinic fee": ["patient_sweep.booking_clinic_fee", "Clinic fee"],
    "home visit fee": ["patient_sweep.booking_home_visit_fee", "Home visit fee"],
    "telemedicine fee": ["patient_sweep.booking_telemedicine_fee", "Telemedicine fee"],
    "emergency fee": ["patient_sweep.booking_emergency_fee", "Emergency fee"],
    "travel fee": ["patient_sweep.booking_travel_fee", "Travel fee"],
    "payment surcharge": ["patient_sweep.booking_payment_surcharge", "Payment surcharge"],
    "payment discount": ["patient_sweep.booking_payment_discount", "Payment discount"],
  };
  if (exact[normalized]) {
    const [key, fallback] = exact[normalized];
    return String(t(key, fallback));
  }
  const serviceTax = trimmed.match(/^service tax\s*\((.+)\)$/i);
  if (serviceTax) {
    return String(
      t("patient_sweep.booking_service_tax", "Service tax ({{rate}}%)", {
        rate: serviceTax[1].replace(/\s*[%٪]\s*$/g, "").trim(),
      }),
    );
  }
  const platformTax = trimmed.match(/^platform tax\s*\((.+)\)$/i);
  if (platformTax) {
    return String(
      t("patient_sweep.booking_platform_tax", "Platform tax ({{rate}}%)", {
        rate: platformTax[1].replace(/\s*[%٪]\s*$/g, "").trim(),
      }),
    );
  }
  const promo = trimmed.match(/^promo\s*\((.+)\)$/i);
  if (promo) return `${t("patient_sweep.booking_promo_discount", "Promo discount")} (${promo[1]})`;
  const discount = trimmed.match(/^discount\s*\((.+)\)$/i);
  if (discount) return `${t("patient_sweep.booking_discount", "Discount")} (${discount[1]})`;
  const baseMulti = trimmed.match(/^base\s*\((.+)\)$/i);
  if (baseMulti) return `${t("patient_sweep.booking_base_price", "Base price")} (${baseMulti[1]})`;
  return trimmed;
}

export function BookingSummarySidebar({
  providerName,
  serviceName,
  serviceDuration,
  practitionerName,
  visitType,
  patientAddress,
  selectedDate,
  selectedStartTime,
  selectedEndTime,
  sessionsCount,
  additionalSlots,
  attendingForLabel,
  payMethodLabel,
  walletAppliedLocal = 0,
  currency,
  totalDue,
  fallbackPrice,
  fallbackCurrency,
  lines = [],
  quoteLoading = false,
  discount = 0,
  membershipDiscount = 0,
  activePackageName,
  className,
}: BookingSummaryProps) {
  const { t } = useTranslation();
  const { formatConverted } = useCurrency();

  const fmt = (n: number) => formatConverted(n, currency || "USD");
  const totalSavings = Math.max(0, Number(discount) || 0) + Math.max(0, Number(membershipDiscount) || 0);
  const dueAfterWallet = Math.max(0, totalDue - Math.max(0, walletAppliedLocal));

  const visitLabel =
    visitType === "home"
      ? t("booking.wizard.visit_home", "Home visit")
      : visitType === "online"
        ? t("booking.wizard.visit_online", "Online")
        : t("booking.wizard.visit_clinic", "In-clinic");

  return (
    <aside
      className={cn(
        "rounded-2xl border border-border bg-card overflow-hidden",
        className,
      )}
      data-testid="booking-summary-sidebar"
    >
      <div className="px-5 py-4 border-b border-border/70">
        <h2 className="text-base font-semibold text-foreground">
          {t("booking.wizard.sidebar_your_booking", "Your booking")}
        </h2>
        {!providerName && (
          <p className="text-xs text-muted-foreground mt-1">
            {t("booking.wizard.sidebar_pick_provider", "Pick a provider to begin.")}
          </p>
        )}
      </div>

      <div className="p-5 space-y-5">
        {providerName && (
          <dl className="space-y-3 text-sm">
            <div className="flex items-start justify-between gap-4">
              <dt className="text-muted-foreground shrink-0">
                {t("booking.wizard.sidebar_provider", "Provider")}
              </dt>
              <dd className="font-medium text-foreground text-end truncate">{providerName}</dd>
            </div>

            {serviceName && (
              <div className="flex items-start justify-between gap-4">
                <dt className="text-muted-foreground shrink-0">
                  {t("booking.wizard.sidebar_service", "Service")}
                </dt>
                <dd className="text-end min-w-0">
                  <div className="font-medium text-foreground truncate">{serviceName}</div>
                  {serviceDuration ? (
                    <div className="text-xs text-muted-foreground tabular-nums mt-0.5">
                      {serviceDuration} {t("provider_dashboard.minutes_short", "min")}
                    </div>
                  ) : null}
                </dd>
              </div>
            )}

            {serviceName && (
              <div className="flex items-start justify-between gap-4">
                <dt className="text-muted-foreground shrink-0">
                  {t("booking.wizard.sidebar_practitioner", "Practitioner")}
                </dt>
                <dd className="font-medium text-foreground text-end truncate">
                  {practitionerName || t("booking.wizard.sidebar_auto_assign", "Auto-assign")}
                </dd>
              </div>
            )}

            {visitType && serviceName && (
              <div className="flex items-start justify-between gap-4">
                <dt className="text-muted-foreground shrink-0">
                  {t("booking.wizard.sidebar_visit", "Visit")}
                </dt>
                <dd className="text-end min-w-0">
                  <div className="font-medium text-foreground">{visitLabel}</div>
                  {visitType === "home" && patientAddress?.trim() && (
                    <div className="text-xs text-muted-foreground line-clamp-2 mt-0.5">
                      {patientAddress}
                    </div>
                  )}
                </dd>
              </div>
            )}

            {selectedDate && selectedStartTime && (
              <div className="flex items-start justify-between gap-4">
                <dt className="text-muted-foreground shrink-0">
                  {t("booking.wizard.sidebar_date", "Date & time")}
                </dt>
                <dd className="text-end tabular-nums">
                  <div className="font-medium text-foreground">
                    {formatDate(`${selectedDate}T12:00:00`, {
                      weekday: "short",
                      month: "short",
                      day: "numeric",
                    })}
                  </div>
                  <div className="text-xs text-muted-foreground mt-0.5">
                    {selectedStartTime}
                    {selectedEndTime ? ` – ${selectedEndTime}` : ""}
                  </div>
                </dd>
              </div>
            )}

            {sessionsCount > 1 && (
              <div className="flex items-start justify-between gap-4">
                <dt className="text-muted-foreground shrink-0">
                  {t("booking.wizard.sidebar_sessions", "Sessions")}
                </dt>
                <dd className="text-end tabular-nums">
                  <div className="font-medium text-foreground">
                    {sessionsCount} {t("booking.wizard.session_plural", "sessions")}
                  </div>
                  {additionalSlots.length > 0 && (
                    <ul className="text-xs text-muted-foreground mt-1 space-y-0.5">
                      {additionalSlots.map((s, idx) => (
                        <li key={`${s.date}-${s.startTime}-${idx}`}>
                          #{idx + 2}: {formatDate(`${s.date}T12:00:00`, { month: "short", day: "numeric" })} · {s.startTime}
                        </li>
                      ))}
                    </ul>
                  )}
                </dd>
              </div>
            )}

            {attendingForLabel && (
              <div className="flex items-start justify-between gap-4">
                <dt className="text-muted-foreground shrink-0">
                  {t("booking.wizard.who_for_short", "For")}
                </dt>
                <dd className="font-medium text-foreground text-end truncate">{attendingForLabel}</dd>
              </div>
            )}

            {payMethodLabel && (
              <div className="flex items-start justify-between gap-4">
                <dt className="text-muted-foreground shrink-0">
                  {t("booking.wizard.sidebar_paying_with", "Paying with")}
                </dt>
                <dd className="font-medium text-foreground text-end truncate">{payMethodLabel}</dd>
              </div>
            )}
          </dl>
        )}

        {/* Active membership notice */}
        {activePackageName && (
          <div className="flex items-center gap-2 text-xs text-foreground border-t border-border/60 pt-4">
            <Crown className="h-3.5 w-3.5 text-primary shrink-0" />
            <span className="truncate font-medium">{activePackageName}</span>
            <span aria-hidden="true" className="text-muted-foreground">·</span>
            <span className="text-muted-foreground whitespace-nowrap">
              {t("booking.wizard.member_discount", "Member benefits")}
            </span>
          </div>
        )}

        {/* Itemized pricing */}
        <div className="border-t border-border/70 pt-4 space-y-2">
          {!serviceName ? (
            <p className="text-xs text-muted-foreground">
              {t("booking.wizard.sidebar_select_service", "Select a service to see pricing.")}
            </p>
          ) : quoteLoading && lines.length === 0 ? (
            <div className="flex items-center gap-2 text-xs text-muted-foreground py-1">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
              <span>{t("booking.wizard.calculating", "Calculating…")}</span>
            </div>
          ) : (
            <>
              {lines.length > 0 ? (
                <div className="space-y-1.5">
                  {lines
                    .filter((l) => l?.label?.trim())
                    .map((line, i) => {
                      const amt = Number(line.amount) || 0;
                      const isDiscount = amt < 0;
                      const isZero = amt === 0;
                      return (
                        <div
                          key={`${line.label}-${i}`}
                          className={cn(
                            "flex items-center justify-between gap-3 text-xs",
                            isDiscount
                              ? "text-emerald-700 dark:text-emerald-400 font-medium"
                              : "text-muted-foreground",
                          )}
                        >
                          <span className="truncate">{localizeQuoteLine(line.label, t)}</span>
                          <span className="tabular-nums shrink-0">
                            {isZero
                              ? t("patient_sweep.booking_included", "Included")
                              : `${isDiscount ? "−" : ""}${fmt(Math.abs(amt))}`}
                          </span>
                        </div>
                      );
                    })}
                </div>
              ) : fallbackPrice != null && fallbackPrice > 0 ? (
                <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
                  <span>{t("booking.wizard.sidebar_subtotal", "Subtotal")}</span>
                  <span className="tabular-nums">
                    {formatConverted(fallbackPrice * Math.max(1, sessionsCount), fallbackCurrency || currency)}
                  </span>
                </div>
              ) : null}

              {totalSavings > 0 && (
                <div className="text-xs text-emerald-700 dark:text-emerald-400 font-medium pt-1 tabular-nums">
                  {t("booking.wizard.savings_banner", "You're saving")} {fmt(totalSavings)}
                </div>
              )}

              {walletAppliedLocal > 0 && (
                <div className="flex items-center justify-between gap-3 text-xs text-emerald-700 dark:text-emerald-400 font-medium pt-1">
                  <span>{t("booking.wizard.wallet_applied_to", "Wallet credit")}</span>
                  <span className="tabular-nums">−{fmt(walletAppliedLocal)}</span>
                </div>
              )}

              <div className="border-t border-border/70 pt-3 mt-2 flex items-baseline justify-between gap-3">
                <span className="text-sm font-semibold text-foreground">
                  {t("booking.wizard.sidebar_due_now", "Due now")}
                </span>
                <span className="text-2xl font-bold text-foreground tabular-nums tracking-tight">
                  {quoteLoading && totalDue === 0
                    ? "…"
                    : totalDue > 0
                      ? fmt(walletAppliedLocal > 0 ? dueAfterWallet : totalDue)
                      : fallbackPrice != null && fallbackPrice > 0
                        ? formatConverted(
                            fallbackPrice * Math.max(1, sessionsCount),
                            fallbackCurrency || currency,
                          )
                        : "—"}
                </span>
              </div>
              {walletAppliedLocal > 0 && dueAfterWallet > 0 && (
                <p className="text-xs text-muted-foreground text-end tabular-nums">
                  {t("booking.wizard.wallet_remaining_short", "Of {{total}} total", {
                    total: fmt(totalDue),
                  })}
                </p>
              )}
            </>
          )}
        </div>
      </div>
    </aside>
  );
}
