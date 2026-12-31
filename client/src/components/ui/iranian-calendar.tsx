import * as React from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { cn } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import {
  IRANIAN_MONTH_NAMES,
  IRANIAN_WEEKDAYS_SHORT,
  formatIranianMonthYear,
  getIranianMonthGrid,
  gregorianToIranian,
  isSameGregorianDay,
  shiftIranianYearMonth,
  toPersianDigits,
} from "@/lib/iranian-calendar";

export type IranianDateRange = { from?: Date; to?: Date };

export interface IranianCalendarProps {
  mode?: "single" | "range" | "multiple";
  selected?: Date | Date[] | IranianDateRange;
  onSelect?: (value: any) => void;
  showOutsideDays?: boolean;
  showYearSelect?: boolean;
  minDate?: Date;
  maxDate?: Date;
  disabled?: boolean | ((date: Date) => boolean) | Date[] | { before?: Date; after?: Date };
  modifiers?: Record<string, any>;
  modifiersClassNames?: Record<string, string>;
  month?: Date;
  defaultMonth?: Date;
  onMonthChange?: (month: Date) => void;
  className?: string;
  "data-testid"?: string;
}

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
}

function matchesMatcher(date: Date, matcher: any): boolean {
  if (!matcher) return false;
  if (typeof matcher === "function") return Boolean(matcher(date));
  if (matcher instanceof Date) return isSameGregorianDay(date, matcher);
  if (Array.isArray(matcher)) return matcher.some((m) => matchesMatcher(date, m));
  if (typeof matcher === "object") {
    const t = startOfDay(date).getTime();
    if (matcher.before instanceof Date && t < startOfDay(matcher.before).getTime()) return true;
    if (matcher.after instanceof Date && t > startOfDay(matcher.after).getTime()) return true;
    if (matcher.from instanceof Date && matcher.to instanceof Date) {
      return t >= startOfDay(matcher.from).getTime() && t <= startOfDay(matcher.to).getTime();
    }
  }
  return false;
}

function getInitialSelectedDate(selected: IranianCalendarProps["selected"]): Date | undefined {
  if (!selected) return undefined;
  if (selected instanceof Date) return selected;
  if (Array.isArray(selected)) return selected[0];
  if (typeof selected === "object" && selected.from instanceof Date) return selected.from;
  return undefined;
}

export function IranianCalendar({
  mode = "single",
  selected,
  onSelect,
  showOutsideDays = true,
  showYearSelect = false,
  minDate,
  maxDate,
  disabled,
  modifiers,
  modifiersClassNames,
  month: controlledMonth,
  defaultMonth,
  onMonthChange,
  className,
  "data-testid": dataTestId,
}: IranianCalendarProps) {
  const initialDate = controlledMonth ?? defaultMonth ?? getInitialSelectedDate(selected) ?? new Date();
  const initialIranian = gregorianToIranian(initialDate);

  const [view, setView] = React.useState<{ jy: number; jm: number }>({
    jy: initialIranian.jy,
    jm: initialIranian.jm,
  });

  // Sync displayed month when controlled `month` changes or `selected` jumps across months
  const selectedFocus = getInitialSelectedDate(selected);
  const selectedTime = selectedFocus ? startOfDay(selectedFocus).getTime() : null;
  const controlledTime = controlledMonth ? startOfDay(controlledMonth).getTime() : null;

  React.useEffect(() => {
    if (controlledTime != null && controlledMonth) {
      const next = gregorianToIranian(controlledMonth);
      setView((prev) => (prev.jy === next.jy && prev.jm === next.jm ? prev : { jy: next.jy, jm: next.jm }));
    }
  }, [controlledTime, controlledMonth]);

  React.useEffect(() => {
    if (controlledTime != null) return;
    if (selectedTime != null && selectedFocus) {
      const next = gregorianToIranian(selectedFocus);
      setView((prev) => (prev.jy === next.jy && prev.jm === next.jm ? prev : { jy: next.jy, jm: next.jm }));
    }
  }, [selectedTime, controlledTime]);

  const setMonthYear = (jy: number, jm: number) => {
    setView({ jy, jm });
    if (onMonthChange) {
      const cells = getIranianMonthGrid(jy, jm);
      const firstInMonth = cells.find((c) => c.inMonth)?.date;
      if (firstInMonth) onMonthChange(firstInMonth);
    }
  };

  const handleShift = (delta: number) => {
    const next = shiftIranianYearMonth(view.jy, view.jm, delta);
    setMonthYear(next.jy, next.jm);
  };

  const cells = React.useMemo(() => getIranianMonthGrid(view.jy, view.jm), [view.jy, view.jm]);
  const today = React.useMemo(() => startOfDay(new Date()), []);

  const currentJy = gregorianToIranian(today).jy;
  const minJy = minDate ? gregorianToIranian(minDate).jy : currentJy - 110;
  const maxJy = maxDate ? gregorianToIranian(maxDate).jy : currentJy + 15;
  const yearOptions = React.useMemo(() => {
    const list: number[] = [];
    for (let y = maxJy; y >= minJy; y -= 1) {
      list.push(y);
    }
    if (!list.includes(view.jy)) list.push(view.jy);
    return list.sort((a, b) => b - a);
  }, [minJy, maxJy, view.jy]);

  const isDateDisabled = (d: Date): boolean => {
    const t = startOfDay(d).getTime();
    if (minDate && t < startOfDay(minDate).getTime()) return true;
    if (maxDate && t > startOfDay(maxDate).getTime()) return true;
    if (disabled === true) return true;
    if (disabled && typeof disabled !== "boolean") return matchesMatcher(d, disabled);
    return false;
  };

  const isDateSelected = (d: Date): boolean => {
    if (!selected) return false;
    if (selected instanceof Date) return isSameGregorianDay(d, selected);
    if (Array.isArray(selected)) return selected.some((s) => isSameGregorianDay(d, s));
    if (typeof selected === "object") {
      if (selected.from && isSameGregorianDay(d, selected.from)) return true;
      if (selected.to && isSameGregorianDay(d, selected.to)) return true;
    }
    return false;
  };

  const isInRange = (d: Date): boolean => {
    if (mode !== "range" || !selected || selected instanceof Date || Array.isArray(selected)) return false;
    if (!selected.from || !selected.to) return false;
    const t = startOfDay(d).getTime();
    const a = Math.min(startOfDay(selected.from).getTime(), startOfDay(selected.to).getTime());
    const b = Math.max(startOfDay(selected.from).getTime(), startOfDay(selected.to).getTime());
    return t > a && t < b;
  };

  const handleDayClick = (d: Date) => {
    if (!onSelect || isDateDisabled(d)) return;
    if (mode === "multiple") {
      const current = Array.isArray(selected) ? selected : [];
      const exists = current.some((s) => isSameGregorianDay(s, d));
      onSelect(exists ? current.filter((s) => !isSameGregorianDay(s, d)) : [...current, d]);
      return;
    }
    if (mode === "range") {
      const current = (selected && !(selected instanceof Date) && !Array.isArray(selected) ? selected : {}) as IranianDateRange;
      if (!current.from || (current.from && current.to)) {
        onSelect({ from: d, to: undefined });
      } else if (startOfDay(d).getTime() < startOfDay(current.from).getTime()) {
        onSelect({ from: d, to: current.from });
      } else {
        onSelect({ from: current.from, to: d });
      }
      return;
    }
    onSelect(d);
  };

  const weeks: typeof cells[] = [];
  for (let i = 0; i < cells.length; i += 7) {
    weeks.push(cells.slice(i, i + 7));
  }

  return (
    <div
      dir="rtl"
      className={cn("p-3 select-none", className)}
      data-testid={dataTestId}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 pb-3">
        <button
          type="button"
          onClick={() => handleShift(-1)}
          aria-label="ماه قبل"
          className={cn(
            buttonVariants({ variant: "outline" }),
            "h-7 w-7 bg-transparent p-0 opacity-70 hover:opacity-100 shrink-0",
          )}
        >
          <ChevronRight className="h-4 w-4" />
        </button>

        {showYearSelect ? (
          <div className="flex items-center gap-1.5 min-w-0">
            <select
              aria-label="ماه"
              value={view.jm}
              onChange={(e) => setMonthYear(view.jy, Number(e.target.value))}
              className="h-7 rounded-md border border-input bg-background px-1.5 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-ring"
            >
              {IRANIAN_MONTH_NAMES.map((name, idx) => (
                <option key={name} value={idx + 1}>
                  {name}
                </option>
              ))}
            </select>
            <select
              aria-label="سال"
              value={view.jy}
              onChange={(e) => setMonthYear(Number(e.target.value), view.jm)}
              className="h-7 rounded-md border border-input bg-background px-1.5 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-ring"
            >
              {yearOptions.map((y) => (
                <option key={y} value={y}>
                  {toPersianDigits(y)}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div className="text-sm font-medium text-center truncate">
            {formatIranianMonthYear(view.jy, view.jm)}
          </div>
        )}

        <button
          type="button"
          onClick={() => handleShift(1)}
          aria-label="ماه بعد"
          className={cn(
            buttonVariants({ variant: "outline" }),
            "h-7 w-7 bg-transparent p-0 opacity-70 hover:opacity-100 shrink-0",
          )}
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
      </div>

      {/* Weekday headers: Saturday to Friday */}
      <div className="grid grid-cols-7 mb-1">
        {IRANIAN_WEEKDAYS_SHORT.map((wd) => (
          <div
            key={wd}
            className="text-muted-foreground rounded-md h-8 w-9 flex items-center justify-center font-normal text-[0.8rem] mx-auto"
          >
            {wd}
          </div>
        ))}
      </div>

      {/* Weeks */}
      <div className="space-y-1">
        {weeks.map((week, wIdx) => (
          <div key={wIdx} className="grid grid-cols-7">
            {week.map((cell, dIdx) => {
              if (!cell.inMonth && !showOutsideDays) {
                return <div key={dIdx} className="h-9 w-9 mx-auto" />;
              }

              const isToday = isSameGregorianDay(cell.date, today);
              const isSelected = isDateSelected(cell.date);
              const inRange = isInRange(cell.date);
              const isDisabled = isDateDisabled(cell.date);

              const extraClasses: string[] = [];
              if (modifiers && modifiersClassNames) {
                for (const [key, matcher] of Object.entries(modifiers)) {
                  if (modifiersClassNames[key] && matchesMatcher(cell.date, matcher)) {
                    extraClasses.push(modifiersClassNames[key]);
                  }
                }
              }

              return (
                <button
                  key={dIdx}
                  type="button"
                  disabled={isDisabled}
                  aria-selected={isSelected}
                  aria-current={isToday ? "date" : undefined}
                  onClick={() => handleDayClick(cell.date)}
                  className={cn(
                    buttonVariants({ variant: "ghost" }),
                    "h-9 w-9 p-0 font-normal mx-auto text-sm transition-colors",
                    !cell.inMonth && "text-muted-foreground opacity-50",
                    isToday && !isSelected && "bg-accent text-accent-foreground font-semibold",
                    inRange && "bg-accent/70 text-accent-foreground rounded-none",
                    extraClasses,
                    isSelected &&
                      "bg-primary text-primary-foreground hover:bg-primary hover:text-primary-foreground focus:bg-primary focus:text-primary-foreground",
                    isDisabled && "text-muted-foreground opacity-40 pointer-events-none",
                  )}
                >
                  {toPersianDigits(cell.iranian.jd)}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
IranianCalendar.displayName = "IranianCalendar";
