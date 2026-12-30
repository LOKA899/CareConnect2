import { useState, useEffect } from "react";
import { Link, useLocation } from "wouter";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Cookie, X } from "lucide-react";

const CONSENT_KEY = "gl_cookie_consent";
const SESSION_DISMISS_KEY = "gl_cookie_banner_dismissed";
const CONSENT_VERSION = "1";

interface ConsentState {
  version: string;
  timestamp: string;
  accepted: {
    essential: true;
    functional: boolean;
    analytics: boolean;
  };
}

const T = {
  en: {
    dir: "ltr" as const,
    title: "Cookie Preferences",
    body: "We use essential cookies to keep the site working and optional cookies to improve your experience.",
    essential: "Essential",
    essentialDesc: "Required for the site to work. Always active.",
    functional: "Functional",
    functionalDesc: "Remember your language, theme, and preferences.",
    analytics: "Analytics",
    analyticsDesc: "Help us understand how the site is used (anonymised).",
    acceptAll: "Accept All",
    rejectOptional: "Essential Only",
    manage: "Manage",
    save: "Save",
    privacy: "Privacy",
    cookies: "Cookies",
    back: "Back",
    dismiss: "Hide for now",
  },
  hu: {
    dir: "ltr" as const,
    title: "Cookie beállítások",
    body: "Alapvető sütiket használunk a működéshez, opcionálisakat a jobb élményért.",
    essential: "Alapvető",
    essentialDesc: "Az oldal működéséhez szükséges. Mindig aktív.",
    functional: "Funkcionális",
    functionalDesc: "Megőrzi a nyelvet, témát és beállításokat.",
    analytics: "Analitika",
    analyticsDesc: "Segít megérteni az oldal használatát (anonimizálva).",
    acceptAll: "Összes elfogadása",
    rejectOptional: "Csak alapvető",
    manage: "Beállítások",
    save: "Mentés",
    privacy: "Adatvédelem",
    cookies: "Cookie-k",
    back: "Vissza",
    dismiss: "Elrejtés most",
  },
  fa: {
    dir: "rtl" as const,
    title: "تنظیمات کوکی",
    body: "از کوکی‌های ضروری برای عملکرد سایت و کوکی‌های اختیاری برای تجربه بهتر استفاده می‌کنیم.",
    essential: "ضروری",
    essentialDesc: "برای عملکرد سایت لازم است. همیشه فعال.",
    functional: "عملکردی",
    functionalDesc: "زبان، تم و تنظیمات شما را ذخیره می‌کند.",
    analytics: "تحلیلی",
    analyticsDesc: "به ما کمک می‌کند نحوه استفاده از سایت را بفهمیم (ناشناس).",
    acceptAll: "پذیرش همه",
    rejectOptional: "فقط ضروری",
    manage: "مدیریت",
    save: "ذخیره",
    privacy: "حریم خصوصی",
    cookies: "کوکی‌ها",
    back: "بازگشت",
    dismiss: "فعلاً پنهان کن",
  },
} as const;

type Lang = keyof typeof T;

function resolveLang(i18nLng?: string): Lang {
  const raw = (i18nLng || "").toLowerCase();
  if (raw.startsWith("hu")) return "hu";
  if (raw.startsWith("fa")) return "fa";
  try {
    const stored = (localStorage.getItem("i18nextLng") || "").toLowerCase();
    if (stored.startsWith("hu")) return "hu";
    if (stored.startsWith("fa")) return "fa";
  } catch {}
  return "en";
}

function readConsent(): ConsentState | null {
  try {
    const raw = localStorage.getItem(CONSENT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ConsentState;
    if (parsed.version !== CONSENT_VERSION) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeConsent(functional: boolean, analytics: boolean): void {
  const state: ConsentState = {
    version: CONSENT_VERSION,
    timestamp: new Date().toISOString(),
    accepted: { essential: true, functional, analytics },
  };
  try {
    localStorage.setItem(CONSENT_KEY, JSON.stringify(state));
    sessionStorage.removeItem(SESSION_DISMISS_KEY);
  } catch {}
}

function isDismissedForSession(): boolean {
  try {
    return sessionStorage.getItem(SESSION_DISMISS_KEY) === "1";
  } catch {
    return false;
  }
}

export function CookieConsentBanner() {
  const { i18n } = useTranslation();
  const [location] = useLocation();
  const [visible, setVisible] = useState(false);
  const [managing, setManaging] = useState(false);
  const [functional, setFunctional] = useState(true);
  const [analytics, setAnalytics] = useState(true);
  const [bannerEnabled, setBannerEnabled] = useState(true);
  const activeCountry = resolveLang(i18n.language) === "fa" ? "IR" : "HU";

  const hasMobileBottomBar =
    location.startsWith("/patient/dashboard") ||
    location.startsWith("/provider/dashboard") ||
    location.startsWith("/provider/") ||
    location.startsWith("/book") ||
    location.startsWith("/appointments/");

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/compliance/public/${activeCountry}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((info) => {
        if (!cancelled && info && info.cookie_banner_enabled === false) {
          setBannerEnabled(false);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeCountry]);

  useEffect(() => {
    const consent = readConsent();
    if (!consent && !isDismissedForSession()) {
      setVisible(true);
    }
  }, []);

  if (!visible || !bannerEnabled) return null;

  const t = T[resolveLang(i18n.language)];

  const acceptAll = () => { writeConsent(true, true); setVisible(false); };
  const rejectOptional = () => { writeConsent(false, false); setVisible(false); };
  const savePreferences = () => { writeConsent(functional, analytics); setVisible(false); };
  const dismissForSession = () => {
    // GDPR-safe: dismissing hides the banner without opting into optional cookies.
    try { sessionStorage.setItem(SESSION_DISMISS_KEY, "1"); } catch {}
    setVisible(false);
    setManaging(false);
  };

  return (
    <div
      className={`fixed inset-x-0 z-40 flex justify-center px-3 sm:px-24 pointer-events-none ${
        hasMobileBottomBar
          ? "bottom-20 md:bottom-4"
          : "bottom-[max(0.75rem,env(safe-area-inset-bottom))] sm:bottom-4"
      }`}
      data-testid="cookie-consent-wrapper"
    >
      <div
        dir={t.dir}
        className="pointer-events-auto w-full max-w-lg rounded-xl bg-background/95 backdrop-blur-md border border-border/80 shadow-lg"
        role="region"
        aria-label={t.title}
        data-testid="cookie-consent-banner"
      >
        <div className="px-3.5 py-2.5 sm:px-4 sm:py-3">
          {!managing ? (
            <div className="space-y-2">
              <div className="flex items-start gap-2.5">
                <Cookie className="h-4 w-4 text-primary shrink-0 mt-0.5" />
                <div className="flex-1 min-w-0">
                  <p className="text-xs text-foreground/90 leading-snug">
                    <span className="font-semibold me-1">{t.title}:</span>
                    <span className="text-muted-foreground">{t.body}</span>{" "}
                    <Link href={`/privacy?country=${activeCountry}`} className="underline underline-offset-2 text-muted-foreground hover:text-foreground transition-colors whitespace-nowrap">
                      {t.privacy}
                    </Link>
                    {" · "}
                    <Link href={`/cookies?country=${activeCountry}`} className="underline underline-offset-2 text-muted-foreground hover:text-foreground transition-colors whitespace-nowrap">
                      {t.cookies}
                    </Link>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={dismissForSession}
                  aria-label={t.dismiss}
                  title={t.dismiss}
                  className="text-muted-foreground hover:text-foreground rounded-md p-0.5 -me-1 -mt-0.5 shrink-0 transition-colors"
                  data-testid="cookie-btn-dismiss"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="flex items-center justify-end gap-1.5 flex-wrap">
                <Button size="sm" variant="ghost" className="h-7 px-2.5 text-xs" onClick={() => setManaging(true)} data-testid="cookie-btn-manage">
                  {t.manage}
                </Button>
                <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" onClick={rejectOptional} data-testid="cookie-btn-reject">
                  {t.rejectOptional}
                </Button>
                <Button size="sm" className="h-7 px-3 text-xs" onClick={acceptAll} data-testid="cookie-btn-accept">
                  {t.acceptAll}
                </Button>
              </div>
            </div>
          ) : (
            <div>
              <div className="flex items-center justify-between mb-2">
                <p className="font-semibold text-sm flex items-center gap-1.5">
                  <Cookie className="h-4 w-4 text-primary" />
                  {t.title}
                </p>
                <Button size="sm" variant="ghost" className="h-7 w-7 p-0" onClick={() => setManaging(false)} aria-label={t.back} data-testid="cookie-btn-back">
                  <X className="h-4 w-4" />
                </Button>
              </div>

              <div className="space-y-0 divide-y divide-border">
                <div className="flex items-center justify-between py-2">
                  <div className="flex-1 min-w-0 pe-3">
                    <p className="text-xs font-medium">{t.essential}</p>
                    <p className="text-[11px] text-muted-foreground">{t.essentialDesc}</p>
                  </div>
                  <Switch checked disabled aria-label={t.essential} />
                </div>

                <div className="flex items-center justify-between py-2">
                  <div className="flex-1 min-w-0 pe-3">
                    <p className="text-xs font-medium">{t.functional}</p>
                    <p className="text-[11px] text-muted-foreground">{t.functionalDesc}</p>
                  </div>
                  <Switch
                    checked={functional}
                    onCheckedChange={setFunctional}
                    aria-label={t.functional}
                    data-testid="cookie-switch-functional"
                  />
                </div>

                <div className="flex items-center justify-between py-2">
                  <div className="flex-1 min-w-0 pe-3">
                    <p className="text-xs font-medium">{t.analytics}</p>
                    <p className="text-[11px] text-muted-foreground">{t.analyticsDesc}</p>
                  </div>
                  <Switch
                    checked={analytics}
                    onCheckedChange={setAnalytics}
                    aria-label={t.analytics}
                    data-testid="cookie-switch-analytics"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-1.5 pt-2.5">
                <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" onClick={rejectOptional} data-testid="cookie-btn-reject-all">
                  {t.rejectOptional}
                </Button>
                <Button size="sm" className="h-7 px-3 text-xs" onClick={savePreferences} data-testid="cookie-btn-save">
                  {t.save}
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
