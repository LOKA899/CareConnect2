import { useState, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useAdminCurrency, resolveBookingCurrency, formatNativeWithUsd } from "@/lib/currency";
import { formatDate, formatTime, formatDateTime } from "@/lib/datetime";
import {
  IRANIAN_WEEKDAYS_SHORT,
  formatIranianMonthYear,
  getIranianMonthGrid,
  getIranianWeekStart,
  gregorianToIranian,
  iranianToGregorian,
  isIranianLocale,
  shiftIranianYearMonth,
  toPersianDigits,
} from "@/lib/iranian-calendar";
import { localizeMedicalTerm } from "@/lib/medical-localization";
import { localizePersonName, localizeDisplayName } from "@shared/display-localization";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Loader2, ChevronLeft, ChevronRight, Calendar, LayoutGrid, AlignJustify } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

type CalView = "day" | "week" | "month";

const STATUS_COLOR: Record<string, string> = {
  completed: "bg-emerald-500",
  confirmed: "bg-blue-500",
  in_progress: "bg-indigo-500",
  cancelled: "bg-red-400",
  cancelled_by_provider: "bg-red-400",
  cancelled_by_patient: "bg-red-300",
  pending: "bg-amber-500",
  rejected: "bg-rose-600",
  no_show: "bg-gray-500",
  rescheduled: "bg-purple-400",
};

const STATUS_LABEL_KEY: Record<string, string> = {
  completed: "admin.completed",
  confirmed: "admin.confirmed",
  in_progress: "admin.calendar.in_progress",
  cancelled: "admin.cancelled",
  cancelled_by_provider: "admin.calendar.cancelled_provider",
  cancelled_by_patient: "admin.calendar.cancelled_client",
  pending: "admin.pending",
  rejected: "admin.calendar.rejected",
  no_show: "admin.calendar.no_show",
  rescheduled: "admin.calendar.rescheduled",
};

function fmt(d: Date, opts: Intl.DateTimeFormatOptions) {
  return formatDate(d, opts);
}
function fmtTime(d: Date) {
  return formatTime(d, { hour: "2-digit", minute: "2-digit" });
}
function statusLabel(status: string, t: (key: string) => string) {
  return t(STATUS_LABEL_KEY[status] ?? status);
}
function isSameDay(a: Date, b: Date) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function EventChip({ b, onClick }: { b: any; onClick: () => void }) {
  const { t, i18n } = useTranslation();
  const color = STATUS_COLOR[b.status] ?? "bg-slate-400";
  const svcName = b.serviceName || b.service?.name;
  return (
    <button
      className={`w-full text-left p-1.5 rounded text-xs text-white ${color} hover:opacity-90 transition-opacity truncate`}
      onClick={onClick}
      data-testid={`event-cal-${b.id}`}
    >
      <span className="font-semibold">{fmtTime(new Date(b.scheduledAt || b.date || Date.now()))}</span>
      <span className="ml-1 opacity-90 truncate">{svcName ? localizeMedicalTerm(svcName, t, i18n.language) : "—"}</span>
    </button>
  );
}

function BookingDetailDialog({ booking, open, onClose }: { booking: any; open: boolean; onClose: () => void }) {
  const { t: translate, i18n } = useTranslation();
  const t = (key: string, options?: any): string =>
    String(translate(/^admin\.(review_moderation|category_requests|calendar\.|payouts|provider_wallets|provider_financials)/.test(key)
      ? key.replace(/^admin\./, "admin_dashboard.")
      : key, options));
  const { format: fmtMoney } = useAdminCurrency();
  if (!booking) return null;
  const svcName = booking.serviceName || booking.service?.name;
  const custName = booking.customerName || booking.customer?.name;
  const provName = booking.providerName || booking.provider?.name;
  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{t("admin.calendar.booking_details")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-2 text-sm">
          <div className="flex items-center gap-2">
            <span className={`h-2.5 w-2.5 rounded-full ${STATUS_COLOR[booking.status] ?? "bg-slate-400"}`} />
            <span className="font-medium">{statusLabel(booking.status, t)}</span>
          </div>
           <p><span className="text-muted-foreground">{t("admin.calendar.service")}:</span> {svcName ? localizeMedicalTerm(svcName, translate, i18n.language) : "—"}</p>
           <p><span className="text-muted-foreground">{t("admin.calendar.client")}:</span> {custName ? localizePersonName(custName, i18n.language) : "—"}</p>
           <p><span className="text-muted-foreground">{t("admin.calendar.provider")}:</span> {provName ? localizeDisplayName(provName, i18n.language) : "—"}</p>
           <p><span className="text-muted-foreground">{t("admin.calendar.date")}:</span> {formatDateTime(booking.scheduledAt || booking.date)}</p>
           {booking.visitType && <p><span className="text-muted-foreground">{t("admin.calendar.visit_type")}:</span> {t(`provider_dashboard.type_${booking.visitType}`, { defaultValue: booking.visitType })}</p>}
           {booking.totalAmount != null && (() => {
             const cur = resolveBookingCurrency(booking);
             const dual = formatNativeWithUsd(booking.totalAmount, cur, booking.finalTotalUsd, booking.exchangeRateUsed);
             return (
               <p>
                 <span className="text-muted-foreground">{t("admin.calendar.amount", "Amount")}:</span>{" "}
                 <span className="font-medium">{dual.primary}</span>
                 {dual.usd && <span className="text-xs text-muted-foreground ms-1">(≈ {dual.usd} USD{dual.rateLabel ? ` ${dual.rateLabel}` : ""})</span>}
               </p>
             );
           })()}
           {booking.totalAmount == null && booking.finalTotalUsd != null && (
             <p><span className="text-muted-foreground">{t("admin.calendar.amount_usd")}:</span> {fmtMoney(Number(booking.finalTotalUsd))}</p>
           )}
           {booking.appointmentNumber && <p><span className="text-muted-foreground">{t("admin.calendar.ref")}:</span> {booking.appointmentNumber}</p>}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function AdminCalendarView() {
  const { t: translate, i18n } = useTranslation();
  const useIranian = isIranianLocale(i18n.language);
  const t = (key: string, options?: any): string =>
    String(translate(/^admin\.(review_moderation|category_requests|calendar\.|payouts|provider_wallets|provider_financials)/.test(key)
      ? key.replace(/^admin\./, "admin_dashboard.")
      : key, options));
  const { format: fmtAdmin } = useAdminCurrency();
  const [view, setView] = useState<CalView>("week");
  const [offset, setOffset] = useState(0);
  const [providerFilter, setProviderFilter] = useState<string>("all");
  const [selectedBooking, setSelectedBooking] = useState<any | null>(null);

  const { data: rawBookings, isLoading } = useQuery<any>({
    queryKey: ["/api/admin/bookings"],
  });
  const bookings: any[] = Array.isArray(rawBookings)
    ? rawBookings
    : rawBookings?.bookings ?? rawBookings?.appointments ?? [];

  const { data: rawProviders } = useQuery<any>({
    queryKey: ["/api/admin/providers"],
  });
  const providers: any[] = Array.isArray(rawProviders)
    ? rawProviders
    : rawProviders?.providers ?? [];

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const anchor = useMemo(() => {
    if (view === "day") {
      const d = new Date(today);
      d.setDate(d.getDate() + offset);
      return d;
    }
    if (view === "week") {
      if (useIranian) {
        const start = getIranianWeekStart(today);
        start.setDate(start.getDate() + offset * 7);
        return start;
      }
      const d = new Date(today);
      const dayOfWeek = d.getDay();
      const diff = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
      d.setDate(d.getDate() + diff + offset * 7);
      return d;
    }
    // month
    if (useIranian) {
      const { jy, jm } = gregorianToIranian(today);
      const target = shiftIranianYearMonth(jy, jm, offset);
      return iranianToGregorian(target.jy, target.jm, 1);
    }
    const d = new Date(today.getFullYear(), today.getMonth() + offset, 1);
    return d;
  }, [view, offset, useIranian]);

  const days = useMemo(() => {
    if (view === "day") return [anchor];
    if (view === "week") {
      return Array.from({ length: 7 }, (_, i) => {
        const d = new Date(anchor);
        d.setDate(d.getDate() + i);
        return d;
      });
    }
    // month — full weeks
    if (useIranian) {
      const { jy, jm } = gregorianToIranian(anchor);
      return getIranianMonthGrid(jy, jm, { fixedWeeks: true }).map((c) => c.date);
    }
    const firstDay = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
    const dow = firstDay.getDay();
    const startPad = dow === 0 ? 6 : dow - 1;
    const startDate = new Date(firstDay);
    startDate.setDate(startDate.getDate() - startPad);
    const weeks = 6;
    return Array.from({ length: weeks * 7 }, (_, i) => {
      const d = new Date(startDate);
      d.setDate(d.getDate() + i);
      return d;
    });
  }, [view, anchor, useIranian]);

  const rangeLabel = useMemo(() => {
    if (view === "day") return fmt(anchor, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
    if (view === "week") {
      const end = days[6];
      return `${fmt(days[0], { day: "numeric", month: "short" })} – ${fmt(end, { day: "numeric", month: "short", year: "numeric" })}`;
    }
    if (useIranian) {
      const { jy, jm } = gregorianToIranian(anchor);
      return formatIranianMonthYear(jy, jm);
    }
    return fmt(anchor, { month: "long", year: "numeric" });
  }, [view, anchor, days, useIranian]);

  const filtered = useMemo(() => {
    return (bookings || []).filter((b: any) => {
      if (providerFilter !== "all" && b.providerId !== providerFilter) return false;
      return true;
    });
  }, [bookings, providerFilter]);

  const byDay = useMemo(() => {
    const map = new Map<string, any[]>();
    days.forEach((d) => map.set(d.toDateString(), []));
    filtered.forEach((b: any) => {
      const key = new Date(b.scheduledAt || b.date || Date.now()).toDateString();
      if (map.has(key)) map.get(key)!.push(b);
    });
    map.forEach((arr) =>
      arr.sort((a, b) =>
        new Date(a.scheduledAt || a.date || 0).getTime() -
        new Date(b.scheduledAt || b.date || 0).getTime(),
      ),
    );
    return map;
  }, [filtered, days]);

  const isCurrentMonth = (d: Date) => {
    if (useIranian) {
      const a = gregorianToIranian(d);
      const b = gregorianToIranian(anchor);
      return a.jy === b.jy && a.jm === b.jm;
    }
    return d.getMonth() === anchor.getMonth() && d.getFullYear() === anchor.getFullYear();
  };
  const isToday = (d: Date) => isSameDay(d, new Date());

  const dayHeaderClass = (d: Date) =>
    `text-xs text-center py-1 font-medium ${isToday(d) ? "text-primary" : "text-muted-foreground"}`;

  return (
    <div className="space-y-3">
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-1.5">
              <Button size="sm" variant="outline" onClick={() => setOffset((o) => o - 1)} data-testid="button-cal-prev">
                <ChevronLeft className="h-4 w-4 rtl:rotate-180" />
              </Button>
              <Button size="sm" variant="outline" onClick={() => setOffset(0)} data-testid="button-cal-today">
                {t("admin_screenshot.today", "Today")}
              </Button>
              <Button size="sm" variant="outline" onClick={() => setOffset((o) => o + 1)} data-testid="button-cal-next">
                <ChevronRight className="h-4 w-4 rtl:rotate-180" />
              </Button>
              <span className="ml-2 font-semibold text-sm" data-testid="text-cal-range">{rangeLabel}</span>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <div className="flex rounded-md border overflow-hidden">
                {(["day", "week", "month"] as CalView[]).map((v) => (
                  <button
                    key={v}
                    className={`px-3 py-1.5 text-xs font-medium transition-colors flex items-center gap-1 ${view === v ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}
                    onClick={() => { setView(v); setOffset(0); }}
                    data-testid={`button-cal-view-${v}`}
                  >
                    {v === "day" ? <AlignJustify className="h-3 w-3" /> : v === "week" ? <LayoutGrid className="h-3 w-3" /> : <Calendar className="h-3 w-3" />}
                    {t(`admin_screenshot.${v}`, v.charAt(0).toUpperCase() + v.slice(1))}
                  </button>
                ))}
              </div>
              <Select value={providerFilter} onValueChange={setProviderFilter}>
                <SelectTrigger className="h-8 w-44 text-xs" data-testid="select-cal-provider">
                   <SelectValue placeholder={t("admin_screenshot.all_providers", "All providers")} />
                </SelectTrigger>
                <SelectContent>
                    <SelectItem value="all">{t("admin_screenshot.all_providers", "All providers")}</SelectItem>
                  {providers.map((p: any) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.businessName || p.user?.name || p.clinicName || p.id}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardHeader>

        <CardContent>
          {isLoading ? (
            <div className="flex items-center justify-center py-16">
              <Loader2 className="h-6 w-6 animate-spin" />
            </div>
          ) : view === "day" ? (
            <DayView day={days[0]} events={byDay.get(days[0].toDateString()) ?? []} onEventClick={setSelectedBooking} />
          ) : view === "week" ? (
            <WeekView days={days} byDay={byDay} onEventClick={setSelectedBooking} />
          ) : (
            <MonthView
              days={days}
              byDay={byDay}
              isCurrentMonth={isCurrentMonth}
              onEventClick={setSelectedBooking}
            />
          )}
        </CardContent>
      </Card>

      <div className="flex flex-wrap gap-3 text-xs">
        {[
          ["bg-amber-500", t("admin.pending", "Pending")],
          ["bg-blue-500", t("admin.confirmed", "Confirmed")],
          ["bg-indigo-500", t("admin.calendar.in_progress")],
          ["bg-emerald-500", t("admin.completed", "Completed")],
          ["bg-red-400", t("admin.cancelled", "Cancelled")],
          ["bg-purple-400", t("admin.calendar.rescheduled")],
        ].map(([color, label]) => (
          <span key={label} className="flex items-center gap-1">
            <span className={`h-3 w-3 rounded ${color}`} />
            {label}
          </span>
        ))}
      </div>

      <BookingDetailDialog
        booking={selectedBooking}
        open={!!selectedBooking}
        onClose={() => setSelectedBooking(null)}
      />
    </div>
  );
}

function DayView({ day, events, onEventClick }: { day: Date; events: any[]; onEventClick: (b: any) => void }) {
  const { t: translate, i18n } = useTranslation();
  const t = (key: string, options?: any): string =>
    String(translate(/^admin\.(review_moderation|category_requests|calendar\.|payouts|provider_wallets|provider_financials)/.test(key)
      ? key.replace(/^admin\./, "admin_dashboard.")
      : key, options));
  const isToday = isSameDay(day, new Date());
  return (
    <div className={`border rounded-lg p-4 min-h-[360px] ${isToday ? "border-primary bg-primary/5" : ""}`}>
      <p className="text-sm font-medium mb-3 text-muted-foreground">
        {formatDate(day, { weekday: "long", day: "numeric", month: "long" })}
        {events.length > 0 && <Badge variant="secondary" className="ml-2">{events.length}</Badge>}
      </p>
      {events.length === 0 ? (
        <p className="text-sm text-muted-foreground/60 italic">{t("admin.calendar.no_bookings")}</p>
      ) : (
        <div className="space-y-2">
          {events.map((b: any) => (
            <div
              key={b.id}
              className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer hover:bg-muted/50 transition-colors`}
              onClick={() => onEventClick(b)}
              data-testid={`event-cal-${b.id}`}
            >
              <span className={`mt-0.5 h-3 w-3 rounded-full flex-shrink-0 ${STATUS_COLOR[b.status] ?? "bg-slate-400"}`} />
              <div className="flex-1 min-w-0">
                <p className="font-medium text-sm">{(b.serviceName || b.service?.name) ? localizeMedicalTerm(b.serviceName || b.service?.name, translate, i18n.language) : "—"}</p>
                <p className="text-xs text-muted-foreground">{(b.customerName || b.customer?.name) ? localizePersonName(b.customerName || b.customer?.name, i18n.language) : ""}</p>
                <p className="text-xs text-muted-foreground">{fmtTime(new Date(b.scheduledAt || b.date || Date.now()))}</p>
              </div>
               <Badge variant="outline" className="text-xs shrink-0">{statusLabel(b.status, t)}</Badge>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function WeekView({ days, byDay, onEventClick }: { days: Date[]; byDay: Map<string, any[]>; onEventClick: (b: any) => void }) {
  const { t: translate, i18n } = useTranslation();
  const useIranian = isIranianLocale(i18n.language);
  const t = (key: string, options?: any): string =>
    String(translate(/^admin\.(review_moderation|category_requests|calendar\.|payouts|provider_wallets|provider_financials)/.test(key)
      ? key.replace(/^admin\./, "admin_dashboard.")
      : key, options));
  const today = new Date();
  return (
    <div className="grid grid-cols-7 gap-1.5">
      {days.map((d) => {
        const evts = byDay.get(d.toDateString()) ?? [];
        const todayDay = isSameDay(d, today);
        const dayNum = useIranian ? toPersianDigits(gregorianToIranian(d).jd) : d.getDate();
        return (
          <div
            key={d.toISOString()}
            className={`border rounded-lg p-2 min-h-[220px] ${todayDay ? "border-primary bg-primary/5" : "bg-card"}`}
            data-testid={`col-cal-${d.toDateString()}`}
          >
            <div className="flex items-baseline justify-between mb-1.5">
              <span className="text-[10px] uppercase text-muted-foreground font-medium">
                {formatDate(d, { weekday: "short" })}
              </span>
              <span className={`text-base font-semibold ${todayDay ? "text-primary" : ""}`}>{dayNum}</span>
            </div>
            <div className="space-y-1">
              {evts.slice(0, 4).map((b: any) => (
                <EventChip key={b.id} b={b} onClick={() => onEventClick(b)} />
              ))}
              {evts.length > 4 && (
                 <p className="text-[10px] text-muted-foreground text-center">{t("admin.calendar.more", { count: evts.length - 4 })}</p>
              )}
              {evts.length === 0 && (
                <p className="text-[10px] text-muted-foreground/50 italic">—</p>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function MonthView({
  days,
  byDay,
  isCurrentMonth,
  onEventClick,
}: {
  days: Date[];
  byDay: Map<string, any[]>;
  isCurrentMonth: (d: Date) => boolean;
  onEventClick: (b: any) => void;
}) {
  const { t: translate, i18n } = useTranslation();
  const useIranian = isIranianLocale(i18n.language);
  const t = (key: string, options?: any): string =>
    String(translate(/^admin\.(review_moderation|category_requests|calendar\.|payouts|provider_wallets|provider_financials)/.test(key)
      ? key.replace(/^admin\./, "admin_dashboard.")
      : key, options));
  const today = new Date();
  const weekDays = useIranian
    ? [...IRANIAN_WEEKDAYS_SHORT]
    : Array.from({ length: 7 }, (_, index) =>
        formatDate(new Date(2024, 0, 1 + index), { weekday: "short" }),
      );
  return (
    <div>
      <div className="grid grid-cols-7 mb-1">
        {weekDays.map((wd) => (
          <div key={wd} className="text-center text-xs font-medium text-muted-foreground py-1">{wd}</div>
        ))}
      </div>
      <div className="grid grid-cols-7 border-l border-t">
        {days.map((d) => {
          const evts = byDay.get(d.toDateString()) ?? [];
          const inMonth = isCurrentMonth(d);
          const todayDay = isSameDay(d, today);
          const dayNum = useIranian ? toPersianDigits(gregorianToIranian(d).jd) : d.getDate();
          return (
            <div
              key={d.toISOString()}
              className={`border-r border-b p-1.5 min-h-[90px] ${!inMonth ? "bg-muted/30" : ""} ${todayDay ? "bg-primary/5" : ""}`}
              data-testid={`cell-cal-${d.toDateString()}`}
            >
              <span
                className={`inline-flex items-center justify-center h-6 w-6 text-xs font-medium rounded-full mb-1 ${
                  todayDay ? "bg-primary text-primary-foreground" : !inMonth ? "text-muted-foreground/50" : "text-foreground"
                }`}
              >
                {dayNum}
              </span>
              <div className="space-y-0.5">
                {evts.slice(0, 3).map((b: any) => (
                  <button
                    key={b.id}
                    className={`w-full text-left px-1 py-0.5 rounded text-[10px] text-white truncate ${STATUS_COLOR[b.status] ?? "bg-slate-400"} hover:opacity-90`}
                    onClick={() => onEventClick(b)}
                    data-testid={`event-cal-${b.id}`}
                  >
                     {b.serviceName || b.service?.name || t("admin.calendar.booking")}
                  </button>
                ))}
                {evts.length > 3 && (
                  <p className="text-[10px] text-muted-foreground px-1">+{useIranian ? toPersianDigits(evts.length - 3) : evts.length - 3}</p>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
