import { pool } from "../../db";
import { getRates, fromUSDSync, toUSDSync } from "../../services/currency";
import { roundCurrencyAmount } from "@shared/currency";
import type { AssistantLang } from "./free-assistant";

export interface AssistantUserContext {
  id: string;
  role: string;
  countryCode?: string;
  preferredCurrency?: string;
}

export function countryToCurrency(countryCode?: string | null): string {
  const cc = String(countryCode || "").toUpperCase();
  if (cc === "IR") return "IRR";
  if (cc === "HU") return "HUF";
  return "USD";
}

export function normalizeCurrency(raw: unknown, fallback: string): string {
  const code = String(raw || "").trim().toUpperCase();
  if (/^[A-Z]{3}$/.test(code)) return code;
  const fb = String(fallback || "USD").trim().toUpperCase();
  return /^[A-Z]{3}$/.test(fb) ? fb : "USD";
}

function getDateLocale(lang: AssistantLang): string {
  if (lang === "fa") return "fa-IR-u-ca-persian";
  if (lang === "hu") return "hu-HU";
  return "en-US";
}

function getNumberLocale(lang: AssistantLang): string {
  if (lang === "fa") return "fa-IR";
  if (lang === "hu") return "hu-HU";
  return "en-US";
}

function formatDateForLang(dateStr: string, lang: AssistantLang): string {
  try {
    const [y, m, d] = dateStr.split("-").map(Number);
    if (!y || !m || !d) return dateStr;
    const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
    return new Intl.DateTimeFormat(getDateLocale(lang), {
      year: "numeric",
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    }).format(dt);
  } catch {
    return dateStr;
  }
}

export function formatMoney(
  amount: unknown,
  currency: string | null | undefined,
  lang: AssistantLang,
  fallbackCurrency = "USD",
): string {
  const n = Number(amount);
  if (!Number.isFinite(n)) return "";
  const cur = normalizeCurrency(currency, fallbackCurrency);
  const rounded = roundCurrencyAmount(n, cur);
  const locale = getNumberLocale(lang);
  try {
    const isZeroDecimal = cur === "HUF" || cur === "IRR" || cur === "JPY";
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: cur,
      minimumFractionDigits: isZeroDecimal ? 0 : 2,
      maximumFractionDigits: isZeroDecimal ? 0 : 2,
    }).format(rounded);
  } catch {
    return `${rounded.toLocaleString(locale)} ${cur}`;
  }
}

async function safeGetRates(): Promise<Record<string, number>> {
  try {
    return await getRates();
  } catch {
    return { USD: 1 };
  }
}

function convertAmount(
  amount: number,
  fromCurrency: string,
  toCurrency: string,
  rates: Record<string, number>,
): { amount: number; currency: string } {
  const from = normalizeCurrency(fromCurrency, "USD");
  const to = normalizeCurrency(toCurrency, from);
  if (from === to) return { amount, currency: to };
  const fromRate = from === "USD" ? 1 : Number(rates[from] ?? 0);
  const toRate = to === "USD" ? 1 : Number(rates[to] ?? 0);
  if (fromRate <= 0 || toRate <= 0) {
    return { amount, currency: from };
  }
  const usd = from === "USD" ? amount : toUSDSync(amount, from, rates);
  const converted = to === "USD" ? usd : fromUSDSync(usd, to, rates);
  return { amount: roundCurrencyAmount(converted, to), currency: to };
}

function formatVisitType(vt: string, lang: AssistantLang): string {
  if (lang === "fa") {
    if (vt === "home") return "ویزیت در منزل";
    if (vt === "online") return "آنلاین";
    return "کلینیک";
  }
  if (lang === "hu") {
    if (vt === "home") return "otthoni vizit";
    if (vt === "online") return "online";
    return "rendelői";
  }
  if (vt === "home") return "home visit";
  if (vt === "online") return "online";
  return "clinic";
}

function formatStatus(status: string, lang: AssistantLang): string {
  const s = status.replace(/_/g, " ");
  if (lang === "fa") {
    const map: Record<string, string> = {
      pending: "در انتظار",
      approved: "تأییدشده",
      confirmed: "قطعی‌شده",
      rescheduled: "زمان‌بندی مجدد",
      in_progress: "در حال انجام",
    };
    return map[status] ?? s;
  }
  if (lang === "hu") {
    const map: Record<string, string> = {
      pending: "függőben",
      approved: "jóváhagyva",
      confirmed: "megerősítve",
      rescheduled: "átütemezve",
      in_progress: "folyamatban",
    };
    return map[status] ?? s;
  }
  return s;
}

export function resolveAppointmentAmountAndCurrency(
  row: any,
  userPreferredCurrency: string,
  userCountryCode?: string,
): { amount: unknown; currency: string } {
  const breakdownCurrency =
    row?.pricing_breakdown && typeof row.pricing_breakdown === "object"
      ? row.pricing_breakdown.currency
      : undefined;

  // Prefer the appointment's exact display/booking snapshot currency (never hardcode USD).
  if (row.display_amount != null && row.display_currency) {
    return {
      amount: row.display_amount,
      currency: normalizeCurrency(row.display_currency, userPreferredCurrency),
    };
  }

  const apptCurrency =
    row.booking_currency ||
    row.display_currency ||
    breakdownCurrency ||
    row.service_currency ||
    countryToCurrency(row.invoice_country_code || row.country_code || userCountryCode) ||
    userPreferredCurrency;

  return {
    amount: row.invoice_total_amount ?? row.total_amount,
    currency: normalizeCurrency(apptCurrency, userPreferredCurrency),
  };
}

export async function lookupUserAppointments(
  user: AssistantUserContext,
  lang: AssistantLang,
): Promise<string> {
  const isProvider = user.role === "provider";
  const today = new Date().toISOString().slice(0, 10);
  const userCurrency = normalizeCurrency(
    user.preferredCurrency,
    countryToCurrency(user.countryCode),
  );

  const whereClause = isProvider
    ? `p.user_id = $1`
    : `a.patient_id = $1`;

  const result = await pool.query(
    `SELECT
       a.appointment_number,
       a.date,
       a.start_time,
       a.visit_type,
       a.status,
       a.display_amount,
       a.display_currency,
       a.booking_currency,
       a.total_amount,
       a.country_code,
       a.pricing_breakdown,
       s.name AS service_name,
       s.currency AS service_currency,
       i.total_amount AS invoice_total_amount,
       i.country_code AS invoice_country_code,
       CONCAT_WS(' ', pu.first_name, pu.last_name) AS provider_name,
       CONCAT_WS(' ', pa.first_name, pa.last_name) AS patient_name
     FROM appointments a
     JOIN providers p ON p.id = a.provider_id
     LEFT JOIN users pu ON pu.id = p.user_id
     LEFT JOIN users pa ON pa.id = a.patient_id
     LEFT JOIN services s ON s.id = a.service_id
     LEFT JOIN invoices i ON i.appointment_id = a.id
     WHERE ${whereClause}
       AND a.date >= $2
       AND a.status::text NOT IN ('completed', 'cancelled', 'cancelled_by_patient', 'cancelled_by_provider', 'rejected', 'no_show', 'expired')
     ORDER BY a.date ASC, a.start_time ASC
     LIMIT 5`,
    [user.id, today],
  );

  if (!result.rows.length) {
    if (lang === "fa") return "در حال حاضر هیچ نوبت آینده فعالی در حساب شما ثبت نشده است. برای رزرو جدید به بخش متخصصان بروید.";
    if (lang === "hu") return "Jelenleg nincs közelgő aktív foglalásod. Új időpontot a Szolgáltatók oldalon foglalhatsz.";
    return "You don't have any upcoming active appointments right now. Visit the Providers page to book one.";
  }

  const lines = result.rows.map((r) => {
    const ref = r.appointment_number ? `#${r.appointment_number}` : "";
    const dateStr = formatDateForLang(String(r.date), lang);
    const timeStr = r.start_time ? String(r.start_time).slice(0, 5) : "";
    const other = isProvider ? (r.patient_name || "") : (r.provider_name || "");
    const svc = r.service_name ? ` — ${r.service_name}` : "";
    const vt = formatVisitType(String(r.visit_type), lang);
    const st = formatStatus(String(r.status), lang);
    const resolved = resolveAppointmentAmountAndCurrency(r, userCurrency, user.countryCode);
    const amt = formatMoney(resolved.amount, resolved.currency, lang, userCurrency);
    return `• ${dateStr}${timeStr ? ` ${timeStr}` : ""}${ref ? ` (${ref})` : ""}${other ? ` · ${other}` : ""}${svc} [${vt}, ${st}]${amt ? ` — ${amt}` : ""}`;
  });

  if (lang === "fa") {
    return `نوبت‌های آینده شما (${result.rows.length}):\n${lines.join("\n")}\nبرای مدیریت یا لغو، به بخش نوبت‌های من بروید.`;
  }
  if (lang === "hu") {
    return `Közelgő foglalásaid (${result.rows.length}):\n${lines.join("\n")}\nRészletekhez vagy lemondáshoz nyisd meg a Foglalásaim oldalt.`;
  }
  return `Your upcoming appointments (${result.rows.length}):\n${lines.join("\n")}\nOpen My Appointments to view details, reschedule, or cancel.`;
}

export async function lookupUserWallet(
  user: AssistantUserContext,
  lang: AssistantLang,
): Promise<string> {
  const targetCurrency = normalizeCurrency(
    user.preferredCurrency,
    countryToCurrency(user.countryCode),
  );
  const result = await pool.query(
    `SELECT balance, currency, is_frozen FROM wallets WHERE user_id = $1 LIMIT 1`,
    [user.id],
  );

  if (!result.rows.length) {
    const zeroStr = formatMoney(0, targetCurrency, lang, targetCurrency);
    if (lang === "fa") return `موجودی کیف پول شما در حال حاضر ${zeroStr} است. می‌توانید از صفحه کیف پول آن را شارژ کنید.`;
    if (lang === "hu") return `A tárcád egyenlege jelenleg ${zeroStr}. A Tárca oldalon bármikor feltöltheted.`;
    return `Your wallet balance is currently ${zeroStr}. You can view or top up your balance on the Wallet page.`;
  }

  const w = result.rows[0];
  const rates = await safeGetRates();
  const walletCur = normalizeCurrency(w.currency, "USD");
  const converted = convertAmount(Number(w.balance ?? 0), walletCur, targetCurrency, rates);
  const formatted = formatMoney(converted.amount, converted.currency, lang, targetCurrency);

  if (lang === "fa") {
    return `موجودی فعلی کیف پول شما: ${formatted}${w.is_frozen ? " (مسدود شده)" : ""}.`;
  }
  if (lang === "hu") {
    return `A tárcád jelenlegi egyenlege: ${formatted}${w.is_frozen ? " (zárolva)" : ""}.`;
  }
  return `Your current wallet balance is ${formatted}${w.is_frozen ? " (currently frozen)" : ""}.`;
}

function extractSearchToken(text: string): string | null {
  // Strip common filler words in en/hu/fa so we can search city/specialty/service names cleanly
  const stopWords = new Set([
    "show", "list", "find", "available", "me", "the", "a", "an", "in", "near", "for",
    "provider", "providers", "doctor", "doctors", "specialist", "specialists",
    "price", "prices", "cost", "how", "much", "is", "are", "service", "services", "of", "at", "to", "what", "any", "get", "my",
    "szolgáltató", "szolgáltatók", "orvos", "orvosok", "ár", "árak", "mennyibe", "kerül", "szolgáltatás", "listája", "a", "az", "és", "van",
    "پزشک", "پزشکان", "متخصص", "متخصصان", "لیست", "قیمت", "هزینه", "خدمات", "در", "نزدیک", "من", "چند", "است", "را", "پیدا", "کن", "نشان", "بده",
  ]);
  const tokens = text
    .replace(/[?!.,;:()\[\]"']/g, " ")
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3 && !stopWords.has(t.toLowerCase()));
  return tokens.length ? tokens[0].slice(0, 40) : null;
}

export async function lookupProvidersAndPrices(
  user: AssistantUserContext,
  queryText: string,
  lang: AssistantLang,
  mode: "providers" | "prices",
): Promise<string> {
  const countryCode = user.countryCode === "IR" ? "IR" : "HU";
  const countryFallbackCurrency = countryToCurrency(countryCode);
  const preferredCurrency = normalizeCurrency(user.preferredCurrency, countryFallbackCurrency);
  const rates = await safeGetRates();
  const keyword = extractSearchToken(queryText);
  const params: any[] = [countryCode];
  let filterSql = "";
  if (keyword) {
    params.push(`%${keyword}%`);
    filterSql = `AND (
      COALESCE(p.city, '') ILIKE $2
      OR COALESCE(p.provider_type, '') ILIKE $2
      OR COALESCE(p.specialization, '') ILIKE $2
      OR COALESCE(s.name, '') ILIKE $2
      OR CONCAT_WS(' ', u.first_name, u.last_name) ILIKE $2
    )`;
  }

  if (mode === "prices") {
    const res = await pool.query(
      `SELECT
         s.name AS service_name,
         COALESCE(s.admin_price_override, s.price) AS price,
         s.currency,
         p.country_code AS provider_country_code,
         CONCAT_WS(' ', u.first_name, u.last_name) AS provider_name,
         p.city
       FROM services s
       JOIN providers p ON p.id = s.provider_id
       JOIN users u ON u.id = p.user_id
       WHERE p.country_code::text = $1
         AND p.is_active = TRUE
         AND p.status IN ('approved', 'active')
         AND s.is_active = TRUE
         AND s.hide_price = FALSE
         AND (s.pending_change_status IS NULL OR s.pending_change_status != 'pending')
         ${filterSql}
       ORDER BY COALESCE(s.admin_price_override, s.price) ASC
       LIMIT 5`,
      params,
    );

    if (!res.rows.length) {
      if (lang === "fa") return "خدمتی با این مشخصات در کشور شما پیدا نشد. برای دیدن همه قیمت‌ها به صفحه متخصصان بروید.";
      if (lang === "hu") return "Nem találtunk ilyen szolgáltatást az országodban. Az összes árat a Szolgáltatók oldalon nézheted meg.";
      return "I couldn't find matching public service prices in your country right now. Browse the Providers page to see all available pricing.";
    }

    const lines = res.rows.map((r) => {
      const nativeCur = normalizeCurrency(
        r.currency,
        countryToCurrency(r.provider_country_code || countryCode),
      );
      const display = convertAmount(Number(r.price), nativeCur, preferredCurrency, rates);
      const priceStr = formatMoney(display.amount, display.currency, lang, preferredCurrency);
      const meta = [r.provider_name, r.city].filter(Boolean).join(", ");
      return `• ${r.service_name} — ${priceStr}${meta ? ` (${meta})` : ""}`;
    });

    if (lang === "fa") {
      return `برخی از قیمت‌های فعال خدمات (بدون کارمزد و مالیات نهایی):\n${lines.join("\n")}\nمبلغ دقیق پیش از پرداخت در صفحه رزرو نمایش داده می‌شود.`;
    }
    if (lang === "hu") {
      return `Aktív szolgáltatási alapárak (platformdíj és adó nélkül):\n${lines.join("\n")}\nA pontos végösszeg foglaláskor, fizetés előtt jelenik meg.`;
    }
    return `Sample active service base prices (before platform fee & tax):\n${lines.join("\n")}\nThe exact total is shown at checkout before you pay.`;
  }

  const res = await pool.query(
    `SELECT
       p.id,
       CONCAT_WS(' ', u.first_name, u.last_name) AS provider_name,
       p.provider_type,
       p.specialization,
       p.city,
       p.country_code AS provider_country_code,
       MIN(CASE WHEN s.is_active = TRUE AND s.hide_price = FALSE AND (s.pending_change_status IS NULL OR s.pending_change_status != 'pending')
                THEN COALESCE(s.admin_price_override, s.price) END) AS min_price,
       (SELECT s2.currency FROM services s2
         WHERE s2.provider_id = p.id AND s2.is_active = TRUE AND s2.hide_price = FALSE
           AND (s2.pending_change_status IS NULL OR s2.pending_change_status != 'pending')
         ORDER BY COALESCE(s2.admin_price_override, s2.price) ASC LIMIT 1) AS min_currency
     FROM providers p
     JOIN users u ON u.id = p.user_id
     LEFT JOIN services s ON s.provider_id = p.id
     WHERE p.country_code::text = $1
       AND p.is_active = TRUE
       AND p.status IN ('approved', 'active')
       ${filterSql}
     GROUP BY p.id, u.first_name, u.last_name, p.provider_type, p.specialization, p.city, p.country_code
     ORDER BY min_price ASC NULLS LAST
     LIMIT 5`,
    params,
  );

  if (!res.rows.length) {
    if (lang === "fa") return "متخصص فعالی با این مشخصات در کشور شما پیدا نشد. برای جستجوی کامل به صفحه متخصصان بروید.";
    if (lang === "hu") return "Nem találtunk aktív szolgáltatót ezzel a szűrővel az országodban. Próbáld a Szolgáltatók oldalon.";
    return "I couldn't find matching approved providers in your country right now. Try filtering directly on the Providers page.";
  }

  const lines = res.rows.map((r) => {
    const role = (r.specialization || r.provider_type || "").replace(/_/g, " ");
    let fromPrice = "";
    if (r.min_price != null) {
      const nativeCur = normalizeCurrency(
        r.min_currency,
        countryToCurrency(r.provider_country_code || countryCode),
      );
      const display = convertAmount(Number(r.min_price), nativeCur, preferredCurrency, rates);
      fromPrice = ` — ${formatMoney(display.amount, display.currency, lang, preferredCurrency)}+`;
    }
    const meta = [role, r.city].filter(Boolean).join(" • ");
    return `• ${r.provider_name || "Provider"}${meta ? ` (${meta})` : ""}${fromPrice}`;
  });

  if (lang === "fa") {
    return `متخصصان فعال${keyword ? ` مرتبط با «${keyword}»` : ""}:\n${lines.join("\n")}\nبرای رزرو و مشاهده پروفایل کامل به صفحه متخصصان بروید.`;
  }
  if (lang === "hu") {
    return `Aktív szolgáltatók${keyword ? ` („${keyword}”)` : ""}:\n${lines.join("\n")}\nFoglaláshoz nyisd meg a Szolgáltatók oldalt.`;
  }
  return `Active providers${keyword ? ` matching "${keyword}"` : ""}:\n${lines.join("\n")}\nOpen the Providers page to view full profiles and book.`;
}
