/**
 * Free built-in multilingual assistant for GoldenLife (zero API key / zero billing).
 * Strictly limited to GoldenLife platform topics, general queries, and safe
 * user-scoped live lookups when logged in.
 * Supports English (en), Hungarian (hu), and Persian (fa).
 */

export type AssistantLang = "en" | "hu" | "fa";

export type AssistantIntent =
  | "my_appointments"
  | "my_wallet"
  | "live_providers"
  | "live_prices"
  | "general";

export interface FreeAssistantReply {
  content: string;
  escalate: boolean;
  intent: AssistantIntent;
  lang: AssistantLang;
}

export function detectLanguage(text: string, fallback?: string): AssistantLang {
  if (/[\u0600-\u06FF]/.test(text)) return "fa";
  if (
    /[őűŐŰ]/.test(text) ||
    /\b(hogyan|időpont|foglal|orvos|fizet|lemond|szia|üdv|árak|köszön|segít|ügyfélszolgálat|tárcám|foglalásaim)\b/i.test(text)
  ) {
    return "hu";
  }
  const f = (fallback || "").split("-")[0].toLowerCase();
  if (f === "hu" || f === "fa") return f;
  return "en";
}

function matchesAny(lower: string, patterns: (string | RegExp)[]): boolean {
  return patterns.some((p) => (typeof p === "string" ? lower.includes(p) : p.test(lower)));
}

const RESPONSES: Record<
  | "emergency"
  | "medical_advice"
  | "off_topic"
  | "human"
  | "login_for_personal"
  | "book"
  | "find"
  | "pricing"
  | "cancel"
  | "visit_types"
  | "account"
  | "become_provider"
  | "greeting"
  | "thanks"
  | "fallback",
  Record<AssistantLang, string>
> = {
  emergency: {
    en: "If this is a medical emergency, please call your local emergency number immediately (112 in Hungary/EU, 115 in Iran) or go to the nearest emergency room. GoldenLife is for scheduled care only.",
    hu: "Ha ez sürgősségi egészségügyi eset, kérjük, azonnal hívja a 112-t vagy menjen a legközelebbi sürgősségi osztályra. A GoldenLife előre egyeztetett ellátásra szolgál.",
    fa: "اگر این یک وضعیت اورژانسی پزشکی است، لطفاً فوراً با اورژانس محلی تماس بگیرید (۱۱۵ در ایران، ۱۱۲ در مجارستان/اروپا) یا به نزدیک‌ترین بیمارستان مراجعه کنید. GoldenLife فقط برای نوبت‌های برنامه‌ریزی‌شده است.",
  },
  medical_advice: {
    en: "I can't give medical diagnoses, prescriptions, or dosage advice. Please book a consultation with a licensed provider on GoldenLife who can safely evaluate your situation.",
    hu: "Nem adhatok orvosi diagnózist, receptet vagy adagolási tanácsot. Kérjük, foglaljon konzultációt egy engedéllyel rendelkező szakemberrel a GoldenLife-on.",
    fa: "من نمی‌توانم تشخیص پزشکی، نسخه یا مشاوره دوز دارو ارائه دهم. لطفاً برای بررسی دقیق و ایمن با یک متخصص دارای مجوز در GoldenLife نوبت رزرو کنید.",
  },
  off_topic: {
    en: "I only answer questions related to the GoldenLife platform — such as booking appointments, finding providers, prices, cancellations, and your account.",
    hu: "Csak a GoldenLife platformmal kapcsolatos kérdésekre válaszolok — például időpontfoglalás, szolgáltatók, árak, lemondás és fiókbeállítások.",
    fa: "من فقط به سؤالات مرتبط با پلتفرم GoldenLife پاسخ می‌دهم — مانند رزرو نوبت، یافتن متخصصان، قیمت‌ها، لغو نوبت و حساب کاربری شما.",
  },
  human: {
    en: "Sure — I can connect you directly with the GoldenLife Support team.",
    hu: "Természetesen — közvetlenül összekapcsolom a GoldenLife Ügyfélszolgálattal.",
    fa: "حتماً — می‌توانم شما را مستقیماً به تیم پشتیبانی GoldenLife متصل کنم.",
  },
  login_for_personal: {
    en: "Please log in to your GoldenLife account so I can securely show your personal appointment or wallet details.",
    hu: "Kérjük, jelentkezzen be a GoldenLife fiókjába, hogy biztonságosan megjeleníthessem a személyes foglalási vagy tárcaadatait.",
    fa: "لطفاً وارد حساب GoldenLife خود شوید تا بتوانم اطلاعات شخصی نوبت‌ها یا کیف پول شما را به‌صورت امن نمایش دهم.",
  },
  book: {
    en: "To book an appointment: open Providers, pick a specialist, choose a service and visit type (clinic, video, or home visit), select an open time slot, and confirm your booking in checkout.",
    hu: "Időpontfoglalás: nyissa meg a Szolgáltatók oldalt, válasszon szakembert, szolgáltatást és vizittípust (rendelői, videó vagy otthoni), válasszon szabad időpontot, majd erősítse meg a foglalást.",
    fa: "برای رزرو نوبت: وارد بخش متخصصان شوید، پزشک مورد نظر را انتخاب کنید، خدمت و نوع ویزیت (کلینیک، آنلاین یا در منزل) را تعیین کنید، زمان آزاد را برگزینید و رزرو را نهایی کنید.",
  },
  find: {
    en: "Use the Providers page to filter by specialty, city, visit type, and rating. You can also switch to Map View to browse clinics and providers near you.",
    hu: "A Szolgáltatók oldalon szűrhet szakterület, város, vizittípus és értékelés alapján. A Térkép nézetben a közeli rendelőket is megnézheti.",
    fa: "در صفحه متخصصان می‌توانید بر اساس تخصص، شهر، نوع ویزیت و امتیاز فیلتر کنید. همچنین با نمای نقشه می‌توانید کلینیک‌ها و متخصصان نزدیک خود را ببینید.",
  },
  pricing: {
    en: "Each provider sets their own service price. The full total — including any platform fee, applicable tax, or home-visit travel fee — is shown before you pay. You can pay via available methods (such as card or wallet) and download your invoice afterward.",
    hu: "Minden szolgáltató maga határozza meg a szolgáltatási díjat. A teljes összeg — beleértve a platformdíjat, adót és esetleges kiszállási díjat — fizetés előtt látható. A számlát a fizetés után letöltheti.",
    fa: "هر متخصص قیمت خدمات خود را تعیین می‌کند. مبلغ نهایی — شامل کارمزد پلتفرم، مالیات و در صورت وجود هزینه ایاب‌وذهاب ویزیت در منزل — پیش از پرداخت نمایش داده می‌شود و پس از آن می‌توانید فاکتور را دریافت کنید.",
  },
  cancel: {
    en: "Open My Appointments, select the booking, and choose Cancel or Reschedule. Before confirming, you'll see the exact refund amount based on the active cancellation policy. Wallet-paid refunds return straight to your wallet.",
    hu: "Nyissa meg a Foglalásaim oldalt, válassza ki az időpontot, majd kattintson a Lemondás vagy Átütemezés gombra. Megerősítés előtt megjelenik a pontos visszatérítési összeg. A tárcás fizetések visszatérítése közvetlenül a tárcába kerül.",
    fa: "به بخش نوبت‌های من بروید، نوبت را انتخاب کنید و گزینه لغو یا تغییر زمان را بزنید. پیش از تأیید، مبلغ دقیق بازگشت وجه بر اساس قوانین لغو نمایش داده می‌شود. بازپرداخت نوبت‌های پرداخت‌شده با کیف پول مستقیماً به کیف پول برمی‌گردد.",
  },
  visit_types: {
    en: "GoldenLife supports three visit types depending on what a provider offers: Clinic visits (in person), Online video consultations, and Home visits (the provider travels to your saved address within their service radius).",
    hu: "A GoldenLife három vizittípust támogat (szolgáltatótól függően): Rendelői vizit, Online videókonzultáció és Otthoni vizit (a szolgáltató a lefedettségi körén belül házhoz megy).",
    fa: "GoldenLife بسته به خدمات هر متخصص سه نوع ویزیت دارد: ویزیت در کلینیک، مشاوره ویدیویی آنلاین، و ویزیت در منزل (متخصص در محدوده پوشش خود به نشانی ثبت‌شده شما می‌آید).",
  },
  account: {
    en: "You can update your password, language, time zone, currency, and notification preferences anytime in Settings. Saved addresses for home visits can be managed in your Profile or during booking.",
    hu: "A Beállításokban bármikor módosíthatja jelszavát, nyelvét, időzónáját, pénznemét és értesítési beállításait. Az otthoni vizitek mentett címeit a Profiljában vagy foglaláskor kezelheti.",
    fa: "در بخش تنظیمات می‌توانید هر زمان رمز عبور، زبان، منطقه زمانی، ارز و تنظیمات اعلان‌ها را تغییر دهید. نشانی‌های ذخیره‌شده برای ویزیت در منزل را می‌توانید در پروفایل یا هنگام رزرو مدیریت کنید.",
  },
  become_provider: {
    en: "To join as a healthcare provider, register a provider account and complete your profile, services, clinic address, and verification documents. Once approved by our team, patients can book you right away.",
    hu: "Szolgáltatóként való csatlakozáshoz regisztráljon szolgáltatói fiókot, töltse ki profilját, szolgáltatásait, rendelői címét és dokumentumait. Jóváhagyás után a páciensek azonnal foglalhatnak Önhöz.",
    fa: "برای عضویت به‌عنوان متخصص یا کلینیک، یک حساب متخصص بسازید و پروفایل، خدمات، نشانی کلینیک و مدارک احراز هویت را تکمیل کنید. پس از تأیید، کاربران می‌توانند از شما نوبت بگیرند.",
  },
  greeting: {
    en: "Hi! I help with GoldenLife platform questions — booking, providers, prices, cancellations, and your account details when logged in.",
    hu: "Szia! A GoldenLife platformmal kapcsolatos kérdésekben segítek — foglalás, szolgáltatók, árak, lemondás és bejelentkezve a saját fiókadataid.",
    fa: "سلام! در زمینه پلتفرم GoldenLife کمک می‌کنم — رزرو نوبت، متخصصان، قیمت‌ها، لغو نوبت و در صورت ورود به حساب، اطلاعات شخصی شما.",
  },
  thanks: {
    en: "You're welcome! Let me know if you need anything else about GoldenLife.",
    hu: "Szívesen! Szóljon, ha bármi más kérdése van a GoldenLife-fal kapcsolatban.",
    fa: "خواهش می‌کنم! اگر سؤال دیگری درباره GoldenLife داشتید در خدمتم.",
  },
  fallback: {
    en: "I only handle GoldenLife platform questions (bookings, providers, prices, cancellations, and account info). Need help with a specific issue? I can connect you with Support.",
    hu: "Csak a GoldenLife platformmal kapcsolatos kérdésekben segítek (foglalások, szolgáltatók, árak, lemondás, fiók). Konkrét ügyben összekapcsolom az Ügyfélszolgálattal.",
    fa: "من فقط به سؤالات مرتبط با پلتفرم GoldenLife پاسخ می‌دهم (رزرو، متخصصان، قیمت‌ها، لغو نوبت و حساب کاربری). برای پیگیری مورد خاص می‌توانم شما را به پشتیبانی متصل کنم.",
  },
};

export function answerWithFreeAssistant(
  text: string,
  preferredLang?: string,
  isAuthenticated = false,
): FreeAssistantReply {
  const clean = (text || "").trim();
  const lower = clean.toLowerCase();
  const lang = detectLanguage(clean, preferredLang);

  // 1. Safety: emergencies
  if (
    matchesAny(lower, [
      "emergency", "chest pain", "can't breathe", "cannot breathe", "severe bleeding",
      "heart attack", "stroke", "suicide", "ambulance",
      "sürgősségi", "mentő", "szívroham", "nem kapok levegőt", "vérzés",
      "اورژانس", "تنگی نفس", "درد قفسه", "خونریزی شدید", "سکته", "آمبولانس",
    ])
  ) {
    return { content: RESPONSES.emergency[lang], escalate: false, intent: "general", lang };
  }

  // 2. Safety: no medical diagnosis / prescriptions
  if (
    matchesAny(lower, [
      "diagnose", "diagnosis", "prescribe", "prescription", "dosage", "medication dose",
      "what medicine", "should i take", "cure for",
      "diagnózis", "recept", "adagolás", "milyen gyógyszert",
      "تشخیص", "نسخه", "دوز دارو", "چه دارویی", "درمان کن",
    ])
  ) {
    return { content: RESPONSES.medical_advice[lang], escalate: false, intent: "general", lang };
  }

  // 3. Strict platform-only guard for clearly off-topic queries
  if (
    matchesAny(lower, [
      "weather", "forecast", "recipe", "cook ", "joke", "funny story", "football", "soccer",
      "basketball", "movie", "netflix", "song", "lyrics", "homework", "math problem",
      "write code", "python", "javascript", "stock price", "bitcoin", "crypto price",
      "politics", "president", "flight", "hotel", "translate this",
      "időjárás", "receptet", "vicc", "foci", "film", "dalszöveg", "házi feladat", "kód",
      "آب و هوا", "دستور پخت", "جوک", "فوتبال", "فیلم", "آهنگ", "کد بنویس", "مشق", "سیاست",
    ])
  ) {
    return { content: RESPONSES.off_topic[lang], escalate: false, intent: "general", lang };
  }

  // 4. Explicit human / support / complaint escalation
  if (
    matchesAny(lower, [
      /\bhuman\b/, /\bagent\b/, "real person", "speak to support", "talk to support",
      "talk to someone", "live chat", "live support", "customer service",
      "complaint", "refund my", "report a", "report bug", "dispute",
      "ügyfélszolgálat", "élő operátor", "valódi ember", "panasz", "hiba bejelentés",
      "پشتیبانی", "اپراتور", "انسان", "شکایت", "گزارش خطا",
    ])
  ) {
    return { content: RESPONSES.human[lang], escalate: true, intent: "general", lang };
  }

  // 5. Personal live lookups (appointments / wallet)
  if (
    matchesAny(lower, [
      "my appointment", "my appointments", "next appointment", "upcoming appointment",
      "my booking", "my bookings", "next booking", "upcoming booking", "when is my",
      "foglalásaim", "következő időpont", "közelgő foglalás", "időpontjaim", "mikor van az időpontom",
      "نوبت من", "نوبت‌های من", "نوبت بعدی", "رزرو من", "رزروهای من", "کی نوبت دارم",
    ])
  ) {
    if (!isAuthenticated) {
      return { content: RESPONSES.login_for_personal[lang], escalate: false, intent: "general", lang };
    }
    return { content: "", escalate: false, intent: "my_appointments", lang };
  }

  if (
    matchesAny(lower, [
      "my wallet", "wallet balance", "how much in my wallet", "my balance",
      "tárcám", "egyenlegem", "tárca egyenleg",
      "کیف پول من", "موجودی کیف پول", "موجودی من",
    ])
  ) {
    if (!isAuthenticated) {
      return { content: RESPONSES.login_for_personal[lang], escalate: false, intent: "general", lang };
    }
    return { content: "", escalate: false, intent: "my_wallet", lang };
  }

  // 6. Cancel / reschedule / refunds (general policy)
  if (
    matchesAny(lower, [
      "cancel", "reschedule", "refund", "money back", "change time", "postpone",
      "lemond", "átütemez", "visszatérítés", "módosít",
      "لغو", "کنسل", "تغییر زمان", "بازگشت وجه", "استرداد", "جابجایی",
    ])
  ) {
    return { content: RESPONSES.cancel[lang], escalate: false, intent: "general", lang };
  }

  // 7. Live public provider/price lookups for logged-in users
  if (
    isAuthenticated &&
    matchesAny(lower, [
      "list prices", "price list", "service prices", "how much is", "how much does",
      "cost of", "price of", "price for", "prices for", "cheapest",
      "árlista", "mennyibe kerül", "szolgáltatás ár",
      "لیست قیمت", "قیمت خدمات", "هزینه ویزیت", "قیمت", "هزینه",
    ]) &&
    !/^(pricing|prices)\s*(&|and)?\s*payments?$/i.test(clean)
  ) {
    return { content: "", escalate: false, intent: "live_prices", lang };
  }

  if (
    isAuthenticated &&
    matchesAny(lower, [
      "list providers", "show providers", "available providers", "available doctors",
      "doctors in ", "providers in ", "find a ", "show doctors",
      "szolgáltatók listája", "elérhető orvos", "orvosok ", "szolgáltatók ",
      "لیست متخصصان", "لیست پزشکان", "متخصصان فعال", "پزشکان ", "دکتر در ",
    ])
  ) {
    return { content: "", escalate: false, intent: "live_providers", lang };
  }

  // 8. General platform FAQs
  if (
    matchesAny(lower, [
      "price", "pricing", "cost", "fee", "pay", "payment", "wallet", "invoice", "tax", "stripe", "card",
      "ár", "árak", "díj", "fizet", "tárca", "számla", "adó", "kártya",
      "قیمت", "هزینه", "تعرفه", "پرداخت", "کیف پول", "فاکتور", "مالیات", "کارت",
    ])
  ) {
    return { content: RESPONSES.pricing[lang], escalate: false, intent: "general", lang };
  }

  if (
    matchesAny(lower, [
      "home visit", "house call", "clinic visit", "video", "online visit", "visit type", "telehealth",
      "otthoni vizit", "házhoz", "rendelői", "videó", "vizittípus",
      "ویزیت در منزل", "حضوری", "آنلاین", "ویدیویی", "نوع ویزیت", "کلینیک",
    ])
  ) {
    return { content: RESPONSES.visit_types[lang], escalate: false, intent: "general", lang };
  }

  if (
    matchesAny(lower, [
      "become a provider", "join as", "register clinic", "doctor signup", "for providers",
      "szolgáltatóként", "csatlakoz", "orvos regisztráció",
      "عضویت متخصص", "ثبت نام پزشک", "ثبت کلینیک", "متخصص شو",
    ])
  ) {
    return { content: RESPONSES.become_provider[lang], escalate: false, intent: "general", lang };
  }

  if (
    matchesAny(lower, [
      "find", "near me", "search", "doctor", "specialist", "provider", "map", "clinic", "dentist", "therapist",
      "találj", "közelemben", "keres", "orvos", "szakember", "térkép", "fogorvos", "pszichológus",
      "پیدا", "نزدیک", "جستجو", "پزشک", "متخصص", "دکتر", "نقشه", "دندانپزشک", "روانشناس",
    ])
  ) {
    return { content: RESPONSES.find[lang], escalate: false, intent: "general", lang };
  }

  if (
    matchesAny(lower, [
      "book", "appointment", "schedule", "slot", "reserve",
      "foglal", "időpont", "szabad",
      "رزرو", "نوبت", "وقت",
    ])
  ) {
    return { content: RESPONSES.book[lang], escalate: false, intent: "general", lang };
  }

  if (
    matchesAny(lower, [
      "account", "password", "login", "language", "calendar", "currency", "timezone", "notification", "push", "privacy", "address", "settings",
      "fiók", "jelszó", "bejelentkez", "nyelv", "naptár", "pénznem", "értesítés", "beállítás", "cím",
      "حساب", "رمز", "ورود", "زبان", "تقویم", "ارز", "اعلان", "تنظیمات", "نشانی", "آدرس",
    ])
  ) {
    return { content: RESPONSES.account[lang], escalate: false, intent: "general", lang };
  }

  if (
    matchesAny(lower, [
      /\b(hi|hello|hey|good morning|good afternoon|good evening)\b/,
      /\b(szia|helló|hello|üdv|jó napot)\b/,
      "سلام", "درود", "خسته نباشید",
    ])
  ) {
    return { content: RESPONSES.greeting[lang], escalate: false, intent: "general", lang };
  }

  if (
    matchesAny(lower, [
      /\b(thanks|thank you|thx)\b/,
      /\b(köszönöm|köszi)\b/,
      "ممنون", "مرسی", "سپاس",
    ])
  ) {
    return { content: RESPONSES.thanks[lang], escalate: false, intent: "general", lang };
  }

  return { content: RESPONSES.fallback[lang], escalate: true, intent: "general", lang };
}
