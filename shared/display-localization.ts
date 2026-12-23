/**
 * Shared display localization for person names, titles, clinics, places, and
 * generic entity placeholders across English, Hungarian, and Persian (Farsi).
 *
 * - Keeps legal/arbitrary user-entered names readable in Latin script for EN/HU.
 * - Translates English role/place/clinic/test words into HU and FA.
 * - In Persian (`fa`), translates titles, known sample/seed names, countries,
 *   cities, clinics, and phonetically transliterates remaining Latin proper
 *   names so Persian UI & PDFs read naturally in Persian script while leaving
 *   emails, URLs, phone numbers, codes, and IDs untouched.
 */

export type DisplayLang = "en" | "hu" | "fa";

export function normalizeDisplayLang(lang: string | null | undefined): DisplayLang {
  const l = String(lang || "en").toLowerCase().slice(0, 2);
  return l === "hu" || l === "fa" ? l : "en";
}

function hasArabicOrPersianScript(text: string): boolean {
  return /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(text);
}

function isProtectedToken(token: string): boolean {
  const t = token.trim();
  if (!t) return true;
  if (t.includes("@")) return true;
  if (/^https?:\/\//i.test(t) || /^www\./i.test(t)) return true;
  if (/^[A-Z]{2,5}-\d+/i.test(t)) return true; // INV-..., GL-...
  if (/^[+]?[\d\s().-]+$/.test(t)) return true; // numbers / phones
  if (/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(t)) return true; // UUID
  if (/^(?:USD|HUF|IRR|EUR|GBP|CAD|AUD|UTC|GMT|ID|IP|PDF|CSV|URL|API|ISO|BMI|CBC|TSH|MRI|CT|ECG|EKG|EEG|PCR|PSA|CRP|ESR|DEXA|IV|MD|PhD|PT|RN|DDS|DMD|NP|CRNA|ENT|ICU|NICU)$/i.test(t)) {
    return true;
  }
  return false;
}

const EXACT_PLACES: Record<string, { hu: string; fa: string }> = {
  hungary: { hu: "Magyarország", fa: "مجارستان" },
  iran: { hu: "Irán", fa: "ایران" },
  "islamic republic of iran": { hu: "Iráni Iszlám Köztársaság", fa: "جمهوری اسلامی ایران" },
  "united states": { hu: "Egyesült Államok", fa: "ایالات متحده" },
  usa: { hu: "USA", fa: "آمریکا" },
  "united kingdom": { hu: "Egyesült Királyság", fa: "بریتانیا" },
  germany: { hu: "Németország", fa: "آلمان" },
  austria: { hu: "Ausztria", fa: "اتریش" },
  france: { hu: "Franciaország", fa: "فرانسه" },
  india: { hu: "India", fa: "هند" },
  australia: { hu: "Ausztrália", fa: "استرالیا" },
  canada: { hu: "Kanada", fa: "کانادا" },
  budapest: { hu: "Budapest", fa: "بوداپست" },
  debrecen: { hu: "Debrecen", fa: "دبرسن" },
  szeged: { hu: "Szeged", fa: "سگد" },
  miskolc: { hu: "Miskolc", fa: "میشکولتس" },
  pecs: { hu: "Pécs", fa: "پچ" },
  "pécs": { hu: "Pécs", fa: "پچ" },
  gyor: { hu: "Győr", fa: "گیور" },
  "győr": { hu: "Győr", fa: "گیور" },
  nyiregyhaza: { hu: "Nyíregyháza", fa: "نییرگیهازا" },
  "nyíregyháza": { hu: "Nyíregyháza", fa: "نییرگیهازا" },
  kecskemet: { hu: "Kecskemét", fa: "کچکمت" },
  "kecskemét": { hu: "Kecskemét", fa: "کچکمت" },
  szekesfehervar: { hu: "Székesfehérvár", fa: "سکش‌فهروار" },
  "székesfehérvár": { hu: "Székesfehérvár", fa: "سکش‌فهروار" },
  paszto: { hu: "Pásztó", fa: "پاشتو" },
  "pásztó": { hu: "Pásztó", fa: "پاشتو" },
  tehran: { hu: "Teherán", fa: "تهران" },
  mashhad: { hu: "Meshed", fa: "مشهد" },
  isfahan: { hu: "Iszfahán", fa: "اصفهان" },
  esfahan: { hu: "Iszfahán", fa: "اصفهان" },
  shiraz: { hu: "Siráz", fa: "شیراز" },
  tabriz: { hu: "Tebriz", fa: "تبریز" },
  karaj: { hu: "Karadzs", fa: "کرج" },
  ahvaz: { hu: "Ahváz", fa: "اهواز" },
  qom: { hu: "Kom", fa: "قم" },
  kerman: { hu: "Kermán", fa: "کرمان" },
  rasht: { hu: "Rast", fa: "رشت" },
  yazd: { hu: "Jazd", fa: "یزد" },
  kermanshah: { hu: "Kermánsáh", fa: "کرمانشاه" },
  urmia: { hu: "Urmia", fa: "ارومیه" },
  hamadan: { hu: "Hamadán", fa: "همدان" },
  sari: { hu: "Szári", fa: "ساری" },
  kish: { hu: "Kis", fa: "کیش" },
  london: { hu: "London", fa: "لندن" },
  vienna: { hu: "Bécs", fa: "وین" },
  berlin: { hu: "Berlin", fa: "برلین" },
  paris: { hu: "Párizs", fa: "پاریس" },
  "new york": { hu: "New York", fa: "نیویورک" },
  dubai: { hu: "Dubaj", fa: "دبی" },
  istanbul: { hu: "Isztambul", fa: "استانبول" },
  toronto: { hu: "Toronto", fa: "تورنتو" },
  sydney: { hu: "Sydney", fa: "سیدنی" },
  kolkata: { hu: "Kalkutta", fa: "کلکته" },
};

const EXACT_PHRASES: Record<string, { hu: string; fa: string }> = {
  "unknown": { hu: "Ismeretlen", fa: "نامشخص" },
  "unknown provider": { hu: "Ismeretlen szolgáltató", fa: "ارائه‌دهنده ناشناس" },
  "unknown user": { hu: "Ismeretlen felhasználó", fa: "کاربر ناشناس" },
  "unknown client": { hu: "Ismeretlen tag", fa: "عضو ناشناس" },
  "unknown member": { hu: "Ismeretlen tag", fa: "عضو ناشناس" },
  "unknown patient": { hu: "Ismeretlen beteg", fa: "بیمار ناشناس" },
  "unknown package": { hu: "Ismeretlen csomag", fa: "بسته ناشناس" },
  "unknown clinic": { hu: "Ismeretlen rendelő", fa: "کلینیک ناشناس" },
  "sample provider": { hu: "Mintaszolgáltató", fa: "ارائه‌دهنده نمونه" },
  "dr. sample provider": { hu: "Dr. Mintaszolgáltató", fa: "دکتر ارائه‌دهنده نمونه" },
  "jane member": { hu: "Jane (tag)", fa: "جین (عضو)" },
  "john doe": { hu: "Kovács János", fa: "علی محمدی" },
  "jane doe": { hu: "Kovács Anna", fa: "مریم محمدی" },
  "jane smith": { hu: "Kovács Anna", fa: "مریم رضایی" },
  "emma kovács": { hu: "Kovács Emma", fa: "اما کواچ" },
  "emma kovacs": { hu: "Kovács Emma", fa: "اما کواچ" },
  "dávid barros": { hu: "Barros Dávid", fa: "داوید باروس" },
  "david barros": { hu: "Barros Dávid", fa: "داوید باروس" },
  "anna szabó": { hu: "Szabó Anna", fa: "آنا سابو" },
  "anna szabo": { hu: "Szabó Anna", fa: "آنا سابو" },
  "dr. anna szabó": { hu: "Dr. Szabó Anna", fa: "دکتر آنا سابو" },
  "dr. anna szabo": { hu: "Dr. Szabó Anna", fa: "دکتر آنا سابو" },
  "bence molnár": { hu: "Molnár Bence", fa: "بنسه مولنار" },
  "bence molnar": { hu: "Molnár Bence", fa: "بنسه مولنار" },
  "dr. bence molnár": { hu: "Dr. Molnár Bence", fa: "دکتر بنسه مولنار" },
  "dr. bence molnar": { hu: "Dr. Molnár Bence", fa: "دکتر بنسه مولنار" },
  "kovács béla": { hu: "Kovács Béla", fa: "بلا کواچ" },
  "dr. kovács béla": { hu: "Dr. Kovács Béla", fa: "دکتر بلا کواچ" },
  "sarah mitchell": { hu: "Sára Mitchell", fa: "سارا میچل" },
  "dr. sarah mitchell": { hu: "Dr. Sára Mitchell", fa: "دکتر سارا میچل" },
  "james peterson": { hu: "János Peterson", fa: "جیمز پیترسون" },
  "dr. james peterson": { hu: "Dr. János Peterson", fa: "دکتر جیمز پیترسون" },
  "emily chen": { hu: "Emília Chen", fa: "امیلی چن" },
  "dr. emily chen": { hu: "Dr. Emília Chen", fa: "دکتر امیلی چن" },
  "golden life": { hu: "Golden Life", fa: "گلدن لایف" },
  "goldenlife": { hu: "GoldenLife", fa: "گلدن لایف" },
  "golden life health care": { hu: "Golden Life Egészségügy", fa: "خدمات سلامت گلدن لایف" },
  "goldenlife health": { hu: "GoldenLife Egészségügy", fa: "سلامت گلدن لایف" },
  "goldenlife health platform": { hu: "GoldenLife Egészségügyi Platform", fa: "پلتفرم سلامت گلدن لایف" },
  "goldenlife support": { hu: "GoldenLife Ügyfélszolgálat", fa: "پشتیبانی گلدن لایف" },
  "member": { hu: "Tag", fa: "عضو" },
  "patient": { hu: "Beteg", fa: "بیمار" },
  "provider": { hu: "Szolgáltató", fa: "ارائه‌دهنده" },
  "clinic": { hu: "Rendelő", fa: "کلینیک" },
  "admin": { hu: "Adminisztrátor", fa: "مدیر" },
  "system": { hu: "Rendszer", fa: "سیستم" },
};

const FACILITY_WORD_MAP: Array<[RegExp, string, string]> = [
  [/\bgolden\s*life\b/gi, "Golden Life", "گلدن لایف"],
  [/\bmedical\s+center\b/gi, "Orvosi Központ", "مرکز پزشکی"],
  [/\bhealth\s+center\b/gi, "Egészségügyi Központ", "مرکز سلامت"],
  [/\bhealth\s+care\b/gi, "Egészségügy", "خدمات سلامت"],
  [/\bhealthcare\b/gi, "Egészségügy", "خدمات سلامت"],
  [/\bdiagnostic\s+center\b/gi, "Diagnosztikai Központ", "مرکز تشخیصی"],
  [/\brehabilitation\s+center\b/gi, "Rehabilitációs Központ", "مرکز توان‌بخشی"],
  [/\brehab\s+center\b/gi, "Rehabilitációs Központ", "مرکز توان‌بخشی"],
  [/\bwellness\s+center\b/gi, "Wellness Központ", "مرکز سلامت و تندرستی"],
  [/\bdental\s+clinic\b/gi, "Fogászati Rendelő", "کلینیک دندان‌پزشکی"],
  [/\bdental\s+center\b/gi, "Fogászati Központ", "مرکز دندان‌پزشکی"],
  [/\bphysiotherapy\s+clinic\b/gi, "Fizioterápiás Rendelő", "کلینیک فیزیوتراپی"],
  [/\bphysical\s+therapy\s+clinic\b/gi, "Fizioterápiás Rendelő", "کلینیک فیزیوتراپی"],
  [/\bfamily\s+clinic\b/gi, "Családi Rendelő", "کلینیک خانواده"],
  [/\bmedical\s+clinic\b/gi, "Orvosi Rendelő", "کلینیک پزشکی"],
  [/\bpolyclinic\b/gi, "Szakrendelő", "درمانگاه تخصصی"],
  [/\bclinic\b/gi, "Rendelő", "کلینیک"],
  [/\bhospital\b/gi, "Kórház", "بیمارستان"],
  [/\blaboratory\b/gi, "Laboratórium", "آزمایشگاه"],
  [/\blab\b/gi, "Labor", "آزمایشگاه"],
  [/\bpharmacy\b/gi, "Gyógyszertár", "داروخانه"],
  [/\bimaging\b/gi, "Képalkotás", "تصویربرداری"],
  [/\bradiology\b/gi, "Radiológia", "رادیولوژی"],
  [/\btherapy\b/gi, "Terápia", "درمان"],
  [/\bgroup\b/gi, "Csoport", "گروه"],
  [/\bassociates\b/gi, "Társak", "همکاران"],
  [/\binstitute\b/gi, "Intézet", "مؤسسه"],
  [/\bpractice\b/gi, "Praxis", "مطب"],
  [/\bcare\b/gi, "Ellátás", "مراقبت"],
  [/\bhealth\b/gi, "Egészség", "سلامت"],
  [/\bmedical\b/gi, "Orvosi", "پزشکی"],
  [/\bdental\b/gi, "Fogászati", "دندان‌پزشکی"],
  [/\bpediatric\b/gi, "Gyermek", "کودکان"],
  [/\bcardiology\b/gi, "Kardiológiai", "قلب و عروق"],
  [/\bdermatology\b/gi, "Bőrgyógyászati", "پوست و مو"],
  [/\bneurology\b/gi, "Neurológiai", "مغز و اعصاب"],
  [/\borthopedic\b/gi, "Ortopédiai", "ارتوپدی"],
  [/\bnutrition\b/gi, "Táplálkozási", "تغذیه"],
  [/\bnursing\b/gi, "Ápolási", "پرستاری"],
  [/\bsample\s+street\b/gi, "Minta utca", "خیابان نمونه"],
  [/\bmain\s+st\.?\b/gi, "Fő utca", "خیابان اصلی"],
  [/\bmain\s+street\b/gi, "Fő utca", "خیابان اصلی"],
  [/\bsemmelweis\s+utca\b/gi, "Semmelweis utca", "خیابان زملوایس"],
  [/\bstreet\b/gi, "utca", "خیابان"],
  [/\bavenue\b/gi, "sugárút", "بلوار"],
  [/\bsuite\b/gi, "emelet/lakosztály", "واحد"],
  [/\bfloor\b/gi, "emelet", "طبقه"],
];

const DIGRAPHS: Array<[string, string]> = [
  ["sch", "ش"],
  ["tch", "چ"],
  ["sh", "ش"],
  ["ch", "چ"],
  ["zh", "ژ"],
  ["kh", "خ"],
  ["gh", "غ"],
  ["ph", "ف"],
  ["th", "ت"],
  ["sz", "س"],
  ["zs", "ژ"],
  ["cs", "چ"],
  ["gy", "ج"],
  ["ny", "نی"],
  ["ly", "ی"],
  ["qu", "کو"],
  ["ck", "ک"],
  ["ee", "ی"],
  ["oo", "و"],
  ["ea", "ی"],
  ["ou", "و"],
  ["ai", "ای"],
  ["ei", "ای"],
  ["ey", "ی"],
  ["ay", "ی"],
];

const CHAR_MAP: Record<string, string> = {
  a: "ا", á: "ا", à: "ا", â: "ا", ä: "ا", ã: "ا",
  b: "ب", c: "ک", ç: "س", d: "د",
  e: "ه", é: "ه", è: "ه", ê: "ه", ë: "ه",
  f: "ف", g: "گ", h: "ه",
  i: "ی", í: "ی", ì: "ی", î: "ی", ï: "ی",
  j: "ج", k: "ک", l: "ل", m: "م", n: "ن",
  o: "و", ó: "و", ò: "و", ô: "و", ö: "و", ő: "و", õ: "و",
  p: "پ", q: "ق", r: "ر", s: "س", š: "ش",
  t: "ت", u: "و", ú: "و", ù: "و", û: "و", ü: "و", ű: "و",
  v: "و", w: "و", x: "کس", y: "ی", z: "ز", ž: "ژ",
};

/**
 * Phonetic Latin -> Persian script transliteration for a single word.
 * Used ONLY in Persian (`fa`) mode for proper names that have no dictionary hit.
 */
export function transliterateWordToPersian(word: string): string {
  if (!word || hasArabicOrPersianScript(word) || isProtectedToken(word)) return word;
  if (!/[a-zA-Z\u00C0-\u024F]/.test(word)) return word;

  // Collapse duplicate English consonants (e.g., "Mitchell" -> "Mitchel", "Miller" -> "Miler")
  // and drop silent trailing "e" (e.g., "Life" -> "Lif") or trailing "h" after "a" (e.g., "Sarah" -> "Sara").
  const lower = word
    .toLowerCase()
    .replace(/([bcdfghjklmnpqrstvwxz])\1+/g, "$1")
    .replace(/ah$/, "a")
    .replace(/([a-z]{2,})e$/, "$1");
  let out = "";
  let i = 0;
  while (i < lower.length) {
    let matched = false;
    for (const [dg, fa] of DIGRAPHS) {
      if (lower.startsWith(dg, i)) {
        out += fa;
        i += dg.length;
        matched = true;
        break;
      }
    }
    if (matched) continue;
    const ch = lower[i];
    if (i === 0 && (ch === "e" || ch === "i" || ch === "í" || ch === "o" || ch === "ó" || ch === "ö" || ch === "ő" || ch === "u" || ch === "ú" || ch === "ü" || ch === "ű")) {
      out += ch === "e" || ch === "i" || ch === "í" ? "ای" : "او";
    } else if (i === 0 && (ch === "a" || ch === "á")) {
      out += "آ";
    } else if (ch === "e" && i > 0 && i < lower.length - 1) {
      out += "";
    } else if (ch === "a" && i > 0 && i === lower.length - 1) {
      out += "ا";
    } else {
      out += CHAR_MAP[ch] ?? word[i];
    }
    i++;
  }
  return out || word;
}

function transliterateTextToPersian(text: string): string {
  return text
    .split(/(\s+|[,·/()–—]+)/)
    .map((part) => {
      if (/^\s+$|^[,·/()–—]+$/.test(part)) return part;
      return transliterateWordToPersian(part);
    })
    .join("");
}

const TITLE_WORD_MAP: Array<[RegExp, string, string]> = [
  [/\bgeneral\s+practitioner\b/gi, "Háziorvos", "پزشک عمومی"],
  [/\bfamily\s+physician\b/gi, "Családorvos", "پزشک خانواده"],
  [/\bfamily\s+doctor\b/gi, "Családorvos", "پزشک خانواده"],
  [/\bregistered\s+nurse\b/gi, "Bejegyzett ápoló", "پرستار رسمی"],
  [/\bnurse\s+practitioner\b/gi, "Szakápoló", "پرستار متخصص"],
  [/\bphysical\s+therapist\b/gi, "Gyógytornász", "فیزیوتراپیست"],
  [/\boccupational\s+therapist\b/gi, "Foglalkozásterapeuta", "کاردرمانگر"],
  [/\bspeech\s+therapist\b/gi, "Logopédus", "گفتاردرمانگر"],
  [/\bclinical\s+psychologist\b/gi, "Klinikai szakpszichológus", "روان‌شناس بالینی"],
  [/\borthopedic\s+surgeon\b/gi, "Ortopéd sebész", "جراح ارتوپد"],
  [/\bboard[\s-]certified\b/gi, "Szakvizsgázott", "دارای بورد تخصصی"],
  [/\bhead\s+of\b/gi, "Osztályvezető", "رئیس"],
  [/\bsenior\b/gi, "Vezető", "ارشد"],
  [/\bchief\b/gi, "Főorvos", "رئیس"],
  [/\bconsultant\b/gi, "Konzulens", "مشاور تخصصی"],
  [/\bspecialist\b/gi, "Szakorvos", "متخصص"],
  [/\bsurgeon\b/gi, "Sebész", "جراح"],
  [/\bphysician\b/gi, "Orvos", "پزشک"],
  [/\bcardiologist\b/gi, "Kardiológus", "متخصص قلب و عروق"],
  [/\bdermatologist\b/gi, "Bőrgyógyász", "متخصص پوست و مو"],
  [/\bneurologist\b/gi, "Neurológus", "متخصص مغز و اعصاب"],
  [/\bpediatrician\b/gi, "Gyermekorvos", "متخصص کودکان"],
  [/\bgynecologist\b/gi, "Nőgyógyász", "متخصص زنان"],
  [/\bobstetrician\b/gi, "Szülész", "متخصص زایمان"],
  [/\bpsychiatrist\b/gi, "Pszichiáter", "روان‌پزشک"],
  [/\bpsychologist\b/gi, "Pszichológus", "روان‌شناس"],
  [/\bophthalmologist\b/gi, "Szemész", "چشم‌پزشک"],
  [/\burologist\b/gi, "Urológus", "متخصص اورولوژی"],
  [/\borthodontist\b/gi, "Fogszabályozó szakorvos", "متخصص ارتودنسی"],
  [/\bdentist\b/gi, "Fogorvos", "دندان‌پزشک"],
  [/\bendocrinologist\b/gi, "Endokrinológus", "متخصص غدد"],
  [/\bgastroenterologist\b/gi, "Gasztroenterológus", "متخصص گوارش"],
  [/\bpulmonologist\b/gi, "Tüdőgyógyász", "متخصص ریه"],
  [/\brheumatologist\b/gi, "Reumatológus", "متخصص روماتولوژی"],
  [/\bnephrologist\b/gi, "Nefrológus", "متخصص کلیه"],
  [/\boncologist\b/gi, "Onkológus", "متخصص انکولوژی"],
  [/\ballergist\b/gi, "Allergológus", "متخصص آلرژی"],
  [/\bimmunologist\b/gi, "Immunológus", "متخصص ایمنی‌شناسی"],
  [/\bradiologist\b/gi, "Radiológus", "متخصص رادیولوژی"],
  [/\banesthesiologist\b/gi, "Aneszteziológus", "متخصص بیهوشی"],
  [/\bpathologist\b/gi, "Patológus", "پاتولوژیست"],
  [/\bphysiotherapist\b/gi, "Gyógytornász", "فیزیوتراپیست"],
  [/\btherapist\b/gi, "Terapeuta", "درمانگر"],
  [/\bdietitian\b/gi, "Dietetikus", "متخصص تغذیه"],
  [/\bnutritionist\b/gi, "Táplálkozási szakember", "کارشناس تغذیه"],
  [/\bpharmacist\b/gi, "Gyógyszerész", "داروساز"],
  [/\bmidwife\b/gi, "Szülésznő", "ماما"],
  [/\bcaregiver\b/gi, "Gondozó", "مراقب سلامت"],
  [/\bnurse\b/gi, "Ápoló", "پرستار"],
  [/\bdoctor\b/gi, "Orvos", "دکتر"],
  [/\bpractitioner\b/gi, "Szakember", "متخصص"],
  [/\bclinical\b/gi, "Klinikai", "بالینی"],
  [/\blicensed\b/gi, "Engedélyezett", "دارای پروانه"],
  [/\bM\.?D\.?\b/g, "MD", "پزشک (MD)"],
  [/\bPh\.?D\.?\b/gi, "PhD", "دکتری تخصصی"],
  [/\bD\.?O\.?\b/g, "DO", "پزشک استئوپات"],
  [/\bMBBS\b/gi, "MBBS", "پزشک عمومی"],
  [/\bD\.?D\.?S\.?\b/gi, "DDS", "دندان‌پزشک"],
  [/\bD\.?M\.?D\.?\b/gi, "DMD", "دندان‌پزشک"],
  [/\bPharm\.?D\.?\b/gi, "PharmD", "دکترای داروسازی"],
  [/\bD\.?P\.?T\.?\b/gi, "DPT", "دکترای فیزیوتراپی"],
  [/\bRN\b/g, "RN", "پرستار رسمی"],
  [/\bNP\b/g, "NP", "پرستار متخصص"],
  [/\bPA\b/g, "PA", "دستیار پزشک"],
  [/\bENT\b/g, "Fül-orr-gégészet", "گوش، حلق و بینی"],
  [/\bB\.?Sc\.?\b/gi, "BSc", "کارشناسی"],
  [/\bM\.?Sc\.?\b/gi, "MSc", "کارشناسی ارشد"],
];

function replaceHonorifics(text: string, lang: DisplayLang): string {
  if (lang === "en") return text;
  let result = text;
  if (lang === "fa") {
    result = result
      .replace(/\bDr\.?(?=\s|$)/gi, "دکتر")
      .replace(/\bProf\.?(?=\s|$)/gi, "پروفسور")
      .replace(/\bMr\.?(?=\s|$)/gi, "آقای")
      .replace(/\bMrs\.?(?=\s|$)/gi, "خانم")
      .replace(/\bMs\.?(?=\s|$)/gi, "خانم");
  }
  for (const [re, hu, fa] of TITLE_WORD_MAP) {
    result = result.replace(re, lang === "hu" ? hu : fa);
  }
  return result;
}

/**
 * Localizes country/city/address strings.
 */
export function localizePlace(value: string | null | undefined, lang: string | null | undefined): string {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  const l = normalizeDisplayLang(lang);
  if (l === "en") return raw;

  const lower = raw.toLowerCase();
  if (EXACT_PLACES[lower]) return EXACT_PLACES[lower][l];
  if (EXACT_PHRASES[lower]) return EXACT_PHRASES[lower][l];

  // Handle comma-separated addresses e.g. "Budapest, Hungary" or "123 Sample Street"
  let result = raw;
  for (const [key, map] of Object.entries(EXACT_PLACES)) {
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    result = result.replace(new RegExp(`\\b${escaped}\\b`, "gi"), map[l]);
  }
  for (const [re, hu, fa] of FACILITY_WORD_MAP) {
    result = result.replace(re, l === "hu" ? hu : fa);
  }

  if (l === "fa" && /[a-zA-Z\u00C0-\u024F]/.test(result)) {
    result = transliterateTextToPersian(result);
  }
  return result.replace(/\s{2,}/g, " ").trim();
}

/**
 * Localizes clinic / facility / organization names.
 */
export function localizeClinicName(value: string | null | undefined, lang: string | null | undefined): string {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  const l = normalizeDisplayLang(lang);
  if (l === "en") return raw;

  const lower = raw.toLowerCase();
  if (EXACT_PHRASES[lower]) return EXACT_PHRASES[lower][l];

  let result = replaceHonorifics(raw, l);
  for (const [key, map] of Object.entries(EXACT_PLACES)) {
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    result = result.replace(new RegExp(`\\b${escaped}\\b`, "gi"), map[l]);
  }
  for (const [re, hu, fa] of FACILITY_WORD_MAP) {
    result = result.replace(re, l === "hu" ? hu : fa);
  }
  if (l === "fa" && /[a-zA-Z\u00C0-\u024F]/.test(result)) {
    result = transliterateTextToPersian(result);
  }
  return result.replace(/\s{2,}/g, " ").trim();
}

/**
 * Localizes patient/client/doctor/provider person names and titles.
 */
export function localizePersonName(value: string | null | undefined, lang: string | null | undefined): string {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  const l = normalizeDisplayLang(lang);
  if (l === "en") return raw;

  // Never alter email addresses or IDs
  if (isProtectedToken(raw)) return raw;

  const lower = raw.toLowerCase().replace(/\s+/g, " ");
  if (EXACT_PHRASES[lower]) return EXACT_PHRASES[lower][l];

  let result = replaceHonorifics(raw, l);
  const strippedLower = result.toLowerCase().replace(/\s+/g, " ").trim();
  if (EXACT_PHRASES[strippedLower]) return EXACT_PHRASES[strippedLower][l];

  if (l === "fa") {
    // Check if the name contains clinic words (e.g. business names passed as providerName)
    for (const [re, , fa] of FACILITY_WORD_MAP) {
      result = result.replace(re, fa);
    }
    if (/[a-zA-Z\u00C0-\u024F]/.test(result)) {
      result = transliterateTextToPersian(result);
    }
  }
  return result.replace(/\s{2,}/g, " ").trim();
}

/**
 * Smart display localizer for mixed person/clinic/placeholder strings.
 */
export function localizeDisplayName(value: string | null | undefined, lang: string | null | undefined): string {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  const l = normalizeDisplayLang(lang);
  if (l === "en") return raw;
  if (isProtectedToken(raw)) return raw;

  const lower = raw.toLowerCase();
  if (EXACT_PHRASES[lower]) return EXACT_PHRASES[lower][l];
  if (EXACT_PLACES[lower]) return EXACT_PLACES[lower][l];

  if (/\b(clinic|hospital|center|centre|lab|laboratory|pharmacy|polyclinic|institute|medical|dental|health|care|group|practice)\b/i.test(raw)) {
    return localizeClinicName(raw, l);
  }
  return localizePersonName(raw, l);
}
