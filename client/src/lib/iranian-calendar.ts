/**
 * Iranian Solar Hijri (Shamsi) calendar utilities.
 *
 * Uses the standard 33-year break table (Borkowski / jalaali-js algorithm),
 * which matches the official Iranian calendar and V8/ICU `fa-IR-u-ca-persian`
 * across modern centuries (validated 1950–2050).
 *
 * Wire/API/DB dates remain Gregorian ISO `YYYY-MM-DD`; these helpers handle
 * display, navigation, and picker conversion for `fa` users only.
 */

export interface IranianDate {
  jy: number;
  jm: number; // 1..12
  jd: number; // 1..31
}

export const IRANIAN_MONTH_NAMES = [
  "فروردین",
  "اردیبهشت",
  "خرداد",
  "تیر",
  "مرداد",
  "شهریور",
  "مهر",
  "آبان",
  "آذر",
  "دی",
  "بهمن",
  "اسفند",
] as const;

export const IRANIAN_WEEKDAYS_FULL = [
  "شنبه",
  "یکشنبه",
  "دوشنبه",
  "سه‌شنبه",
  "چهارشنبه",
  "پنجشنبه",
  "جمعه",
] as const;

export const IRANIAN_WEEKDAYS_SHORT = [
  "ش",
  "ی",
  "د",
  "س",
  "چ",
  "پ",
  "ج",
] as const;

const PERSIAN_DIGITS = ["۰", "۱", "۲", "۳", "۴", "۵", "۶", "۷", "۸", "۹"] as const;

const BREAKS = [
  -61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210, 1635, 2060, 2097,
  2192, 2262, 2324, 2394, 2456, 3178,
] as const;

function div(a: number, b: number): number {
  return Math.trunc(a / b);
}

function mod(a: number, b: number): number {
  return a - Math.trunc(a / b) * b;
}

function jalCal(jy: number, withoutLeap = false): { leap: number; gy: number; march: number } {
  const bl = BREAKS.length;
  const gy = jy + 621;
  let leapJ = -14;
  let jp: number = BREAKS[0];

  if (jy < jp || jy >= BREAKS[bl - 1]) {
    throw new RangeError(`Invalid Iranian year: ${jy}`);
  }

  let jump = 0;
  for (let i = 1; i < bl; i += 1) {
    const jm = BREAKS[i];
    jump = jm - jp;
    if (jy < jm) break;
    leapJ = leapJ + div(jump, 33) * 8 + div(mod(jump, 33), 4);
    jp = jm;
  }

  let n = jy - jp;
  leapJ = leapJ + div(n, 33) * 8 + div(mod(n, 33) + 3, 4);
  if (mod(jump, 33) === 4 && jump - n === 4) {
    leapJ += 1;
  }

  const leapG = div(gy, 4) - div((div(gy, 100) + 1) * 3, 4) - 150;
  const march = 20 + leapJ - leapG;

  if (withoutLeap) {
    return { leap: 0, gy, march };
  }

  if (jump - n < 6) {
    n = n - jump + div(jump + 4, 33) * 33;
  }
  let leap = mod(mod(n + 1, 33) - 1, 4);
  if (leap === -1) leap = 4;

  return { leap, gy, march };
}

function g2d(gy: number, gm: number, gd: number): number {
  let d =
    div((gy + div(gm - 8, 6) + 100100) * 1461, 4) +
    div(153 * mod(gm + 9, 12) + 2, 5) +
    gd -
    34840408;
  d = d - div(div(gy + 100100 + div(gm - 8, 6), 100) * 3, 4) + 752;
  return d;
}

function d2g(jdn: number): { gy: number; gm: number; gd: number } {
  let j = 4 * jdn + 139361631;
  j = j + div(div(4 * jdn + 183187720, 146097) * 3, 4) * 4 - 3908;
  const i = div(mod(j, 1461), 4) * 5 + 308;
  const gd = div(mod(i, 153), 5) + 1;
  const gm = mod(div(i, 153), 12) + 1;
  const gy = div(j, 1461) - 100100 + div(8 - gm, 6);
  return { gy, gm, gd };
}

function j2d(jy: number, jm: number, jd: number): number {
  const r = jalCal(jy, true);
  return g2d(r.gy, 3, r.march) + (jm - 1) * 31 - div(jm, 7) * (jm - 7) + jd - 1;
}

function d2j(jdn: number): IranianDate {
  const gy = d2g(jdn).gy;
  let jy = gy - 621;
  const r = jalCal(jy, false);
  const jdn1f = g2d(gy, 3, r.march);
  let k = jdn - jdn1f;

  if (k >= 0) {
    if (k <= 185) {
      const jm = 1 + div(k, 31);
      const jd = mod(k, 31) + 1;
      return { jy, jm, jd };
    }
    k -= 186;
  } else {
    jy -= 1;
    k += 179;
    if (r.leap === 1) k += 1;
  }

  const jm = 7 + div(k, 30);
  const jd = mod(k, 30) + 1;
  return { jy, jm, jd };
}

export function isIranianLeapYear(jy: number): boolean {
  return jalCal(jy, false).leap === 0;
}

export function iranianMonthLength(jy: number, jm: number): number {
  if (jm <= 6) return 31;
  if (jm <= 11) return 30;
  return isIranianLeapYear(jy) ? 30 : 29;
}

export function gregorianYmdToIranian(gy: number, gm: number, gd: number): IranianDate {
  return d2j(g2d(gy, gm, gd));
}

export function gregorianToIranian(date: Date): IranianDate {
  return gregorianYmdToIranian(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

export function iranianToGregorian(jy: number, jm: number, jd: number): Date {
  const { gy, gm, gd } = d2g(j2d(jy, jm, jd));
  return new Date(gy, gm - 1, gd, 0, 0, 0, 0);
}

export function toGregorianYmd(date: Date): string {
  const y = String(date.getFullYear()).padStart(4, "0");
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function iranianToGregorianYmd(jy: number, jm: number, jd: number): string {
  return toGregorianYmd(iranianToGregorian(jy, jm, jd));
}

export function parseYmdLocal(ymd: string | undefined | null): Date | undefined {
  if (!ymd || typeof ymd !== "string") return undefined;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd.trim());
  if (!match) return undefined;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return undefined;
  if (m < 1 || m > 12 || d < 1 || d > 31) return undefined;
  const dt = new Date(y, m - 1, d, 0, 0, 0, 0);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return undefined;
  return dt;
}

export function toPersianDigits(input: number | string): string {
  return String(input).replace(/\d/g, (ch) => PERSIAN_DIGITS[Number(ch)]);
}

export function isIranianLocale(lang?: string): boolean {
  const raw =
    lang ??
    (typeof document !== "undefined" ? document.documentElement.lang : undefined) ??
    (typeof localStorage !== "undefined" ? localStorage.getItem("i18nextLng") ?? undefined : undefined) ??
    "";
  return raw.toLowerCase().split(/[-_]/)[0] === "fa";
}

export function formatIranianYmd(date: Date, sep = "/"): string {
  const { jy, jm, jd } = gregorianToIranian(date);
  return `${toPersianDigits(jy)}${sep}${toPersianDigits(String(jm).padStart(2, "0"))}${sep}${toPersianDigits(String(jd).padStart(2, "0"))}`;
}

export function formatIranianMonthYear(jy: number, jm: number): string {
  const name = IRANIAN_MONTH_NAMES[jm - 1] ?? "";
  return `${name} ${toPersianDigits(jy)}`;
}

export function addIranianMonths(date: Date, delta: number): Date {
  const { jy, jm, jd } = gregorianToIranian(date);
  const totalMonths = jy * 12 + (jm - 1) + delta;
  const targetJy = Math.floor(totalMonths / 12);
  const targetJm = totalMonths - targetJy * 12 + 1;
  const maxDay = iranianMonthLength(targetJy, targetJm);
  return iranianToGregorian(targetJy, targetJm, Math.min(jd, maxDay));
}

export function shiftIranianYearMonth(jy: number, jm: number, delta: number): { jy: number; jm: number } {
  const totalMonths = jy * 12 + (jm - 1) + delta;
  const targetJy = Math.floor(totalMonths / 12);
  const targetJm = totalMonths - targetJy * 12 + 1;
  return { jy: targetJy, jm: targetJm };
}

/**
 * Start of Iranian week (Saturday).
 * JS getDay(): Sun=0, Mon=1, Tue=2, Wed=3, Thu=4, Fri=5, Sat=6
 * Offset from Saturday: Sat=0, Sun=1, Mon=2, Tue=3, Wed=4, Thu=5, Fri=6
 */
export function getIranianWeekStart(date: Date): Date {
  const r = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
  const offset = (r.getDay() + 1) % 7;
  r.setDate(r.getDate() - offset);
  return r;
}

export function getIranianDayOfWeek(date: Date): number {
  return (date.getDay() + 1) % 7;
}

export interface IranianMonthCell {
  date: Date;
  inMonth: boolean;
  iranian: IranianDate;
}

/**
 * Returns a Saturday–Friday grid for the given Iranian year/month.
 */
export function getIranianMonthGrid(
  jy: number,
  jm: number,
  opts?: { fixedWeeks?: boolean },
): IranianMonthCell[] {
  const firstDate = iranianToGregorian(jy, jm, 1);
  const startPad = getIranianDayOfWeek(firstDate);
  const length = iranianMonthLength(jy, jm);
  const totalCells = opts?.fixedWeeks ? 42 : Math.ceil((startPad + length) / 7) * 7;

  const gridStart = new Date(firstDate);
  gridStart.setDate(firstDate.getDate() - startPad);

  return Array.from({ length: totalCells }, (_, i) => {
    const d = new Date(gridStart);
    d.setDate(gridStart.getDate() + i);
    const iranian = gregorianToIranian(d);
    return {
      date: d,
      inMonth: iranian.jy === jy && iranian.jm === jm,
      iranian,
    };
  });
}

export function isSameGregorianDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}
