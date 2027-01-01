/**
 * Shared API & UI error message localization for English, Hungarian, and Persian.
 *
 * Used by:
 *   1. Express error-response middleware (server/index.ts) to localize JSON
 *      error messages returned by all /api/* routes on status >= 400.
 *   2. Client queryClient.ts & error-modal.tsx to guarantee network, cached,
 *      or fallback English errors never leak in HU or FA mode.
 */

export type ErrorLang = "en" | "hu" | "fa";

export function normalizeErrorLang(lang: string | null | undefined): ErrorLang {
  const l = String(lang || "en").toLowerCase().slice(0, 2);
  return l === "hu" || l === "fa" ? l : "en";
}

// Exact lowercase message -> [hu, fa]
const EXACT_ERRORS: Record<string, [string, string]> = {
  "forbidden": ["Tiltott művelet", "دسترسی مجاز نیست"],
  "access denied": ["Hozzáférés megtagadva", "دسترسی رد شد"],
  "unauthorized": ["Nincs jogosultsága", "احراز هویت نشده است"],
  "not authenticated": ["Nincs bejelentkezve", "وارد حساب کاربری نشده‌اید"],
  "authentication required": ["Bejelentkezés szükséges", "ورود به حساب کاربری الزامی است"],
  "session expired": ["A munkamenet lejárt", "نشست کاربری منقضی شده است"],
  "session revoked": ["A munkamenet visszavonva", "نشست کاربری لغو شده است"],
  "invalid token": ["Érvénytelen token", "توکن نامعتبر است"],
  "invalid credentials": ["Hibás e-mail-cím vagy jelszó", "ایمیل یا رمز عبور نامعتبر است"],
  "invalid email or password": ["Hibás e-mail-cím vagy jelszó", "ایمیل یا رمز عبور نامعتبر است"],
  "email already registered": ["Ez az e-mail-cím már regisztrálva van", "این ایمیل قبلاً ثبت شده است"],
  "email already exists": ["Ez az e-mail-cím már létezik", "این ایمیل قبلاً وجود دارد"],
  "cross-country access denied": ["Országok közötti hozzáférés megtagadva", "دسترسی بین‌کشوری مجاز نیست"],
  "cross-country wallet adjustment denied": ["Országok közötti pénztáregyenleg-módosítás megtagadva", "تغییر موجودی کیف پول بین‌کشوری مجاز نیست"],
  "admin only": ["Csak adminisztrátorok számára elérhető", "فقط برای مدیران مجاز است"],
  "admin access required": ["Adminisztrátori jogosultság szükséges", "دسترسی مدیریت الزامی است"],
  "global admin required": ["Globális adminisztrátori jogosultság szükséges", "دسترسی مدیر کل الزامی است"],
  "provider only": ["Csak szolgáltatók számára elérhető", "فقط برای ارائه‌دهندگان مجاز است"],
  "provider access required": ["Szolgáltatói jogosultság szükséges", "دسترسی ارائه‌دهنده الزامی است"],
  "provider account required": ["Szolgáltatói fiók szükséges", "حساب ارائه‌دهنده الزامی است"],
  "provider profile required": ["Szolgáltatói profil szükséges", "پروفایل ارائه‌دهنده الزامی است"],
  "member access required": ["Tagi jogosultság szükséges", "دسترسی عضو الزامی است"],
  "patient access required": ["Beteg jogosultság szükséges", "دسترسی بیمار الزامی است"],
  "not found": ["Nem található", "یافت نشد"],
  "provider not found": ["A szolgáltató nem található", "ارائه‌دهنده یافت نشد"],
  "provider profile not found": ["A szolgáltatói profil nem található", "پروفایل ارائه‌دهنده یافت نشد"],
  "appointment not found": ["Az időpont nem található", "نوبت یافت نشد"],
  "booking not found": ["A foglalás nem található", "رزرو یافت نشد"],
  "user not found": ["A felhasználó nem található", "کاربر یافت نشد"],
  "patient not found": ["A beteg nem található", "بیمار یافت نشد"],
  "member not found": ["A tag nem található", "عضو یافت نشد"],
  "service not found": ["A szolgáltatás nem található", "خدمت یافت نشد"],
  "document not found": ["A dokumentum nem található", "سند یافت نشد"],
  "user package not found": ["A felhasználói csomag nem található", "بسته کاربر یافت نشد"],
  "practitioner not found": ["A szakember nem található", "متخصص یافت نشد"],
  "family member not found": ["A családtag nem található", "عضو خانواده یافت نشد"],
  "family member not found or not yours.": ["A családtag nem található, vagy nem Önhöz tartozik.", "عضو خانواده یافت نشد یا متعلق به شما نیست."],
  "report not found": ["A jelentés nem található", "گزارش یافت نشد"],
  "saved report not found": ["A mentett jelentés nem található", "گزارش ذخیره‌شده یافت نشد"],
  "payout request not found": ["A kifizetési kérelem nem található", "درخواست برداشت یافت نشد"],
  "note not found": ["A megjegyzés nem található", "یادداشت یافت نشد"],
  "conversation not found": ["A beszélgetés nem található", "گفتگو یافت نشد"],
  "category not found": ["A kategória nem található", "دسته‌بندی یافت نشد"],
  "invoice not found": ["A számla nem található", "فاکتور یافت نشد"],
  "version not found": ["A verzió nem található", "نسخه یافت نشد"],
  "prescription not found": ["A recept nem található", "نسخه پزشکی یافت نشد"],
  "package not found": ["A csomag nem található", "بسته یافت نشد"],
  "image not found": ["A kép nem található", "تصویر یافت نشد"],
  "notification not found": ["Az értesítés nem található", "اعلان یافت نشد"],
  "request not found": ["A kérelem nem található", "درخواست یافت نشد"],
  "ticket not found": ["A jegy nem található", "تیکت یافت نشد"],
  "wallet not found": ["A pénztárca nem található", "کیف پول یافت نشد"],
  "credential not found": ["A képesítés nem található", "مدرک یافت نشد"],
  "medication not found": ["A gyógyszer nem található", "دارو یافت نشد"],
  "address not found": ["A cím nem található", "نشانی یافت نشد"],
  "gift card not found": ["Az ajándékkártya nem található", "کارت هدیه یافت نشد"],
  "review not found": ["Az értékelés nem található", "نظر یافت نشد"],
  "hold not found": ["A foglalási zárolás nem található", "رزرو موقت یافت نشد"],
  "failed": ["A művelet sikertelen", "عملیات ناموفق بود"],
  "failed to save": ["A mentés sikertelen", "ذخیره‌سازی ناموفق بود"],
  "failed to update": ["A frissítés sikertelen", "به‌روزرسانی ناموفق بود"],
  "failed to delete": ["A törlés sikertelen", "حذف ناموفق بود"],
  "failed to send message": ["Az üzenet küldése sikertelen", "ارسال پیام ناموفق بود"],
  "failed to create conversation": ["Nem sikerült létrehozni a beszélgetést", "ایجاد گفتگو ناموفق بود"],
  "failed to load documents": ["Nem sikerült betölteni a dokumentumokat", "بارگذاری اسناد ناموفق بود"],
  "failed to delete document": ["Nem sikerült törölni a dokumentumot", "حذف سند ناموفق بود"],
  "failed to update document": ["Nem sikerült frissíteni a dokumentumot", "به‌روزرسانی سند ناموفق بود"],
  "failed to fetch credentials": ["Nem sikerült lekérni a képesítéseket", "دریافت مدارک ناموفق بود"],
  "failed to fetch practitioners": ["Nem sikerült lekérni a szakembereket", "دریافت فهرست متخصصان ناموفق بود"],
  "failed to fetch gallery": ["Nem sikerült betölteni a galériát", "بارگذاری گالری ناموفق بود"],
  "failed to fetch privacy requests": ["Nem sikerült lekérni az adatvédelmi kérelmeket", "دریافت درخواست‌های حریم خصوصی ناموفق بود"],
  "failed to fetch sub-services": ["Nem sikerült lekérni az alszolgáltatásokat", "دریافت زیرخدمات ناموفق بود"],
  "failed to load payment providers": ["Nem sikerült betölteni a fizetési szolgáltatókat", "بارگذاری درگاه‌های پرداخت ناموفق بود"],
  "failed to update provider": ["Nem sikerült frissíteni a szolgáltatót", "به‌روزرسانی ارائه‌دهنده ناموفق بود"],
  "failed to fetch documents": ["Nem sikerült lekérni a dokumentumokat", "دریافت اسناد ناموفق بود"],
  "failed to get providers": ["Nem sikerült lekérni a szolgáltatókat", "دریافت فهرست ارائه‌دهندگان ناموفق بود"],
  "failed to update service": ["Nem sikerült frissíteni a szolgáltatást", "به‌روزرسانی خدمت ناموفق بود"],
  "failed to delete service": ["Nem sikerült törölni a szolgáltatást", "حذف خدمت ناموفق بود"],
  "failed to fetch document": ["Nem sikerült lekérni a dokumentumot", "دریافت سند ناموفق بود"],
  "failed to fetch acceptances": ["Nem sikerült lekérni a jóváhagyásokat", "دریافت تأییدیه‌ها ناموفق بود"],
  "failed to get appointments": ["Nem sikerült lekérni az időpontokat", "دریافت نوبت‌ها ناموفق بود"],
  "failed to generate invoice pdf": ["Nem sikerült létrehozni a számla PDF-et", "تولید فایل PDF فاکتور ناموفق بود"],
  "failed to generate pdf": ["Nem sikerült létrehozni a PDF-et", "تولید فایل PDF ناموفق بود"],
  "failed to fetch": ["Hálózati hiba történt. Ellenőrizze a kapcsolatot.", "خطای شبکه رخ داد. لطفاً اتصال اینترنت خود را بررسی کنید."],
  "load failed": ["A betöltés sikertelen. Próbálja újra.", "بارگذاری ناموفق بود. لطفاً دوباره تلاش کنید."],
  "network error": ["Hálózati hiba történt.", "خطای شبکه رخ داد."],
  "networkerror when attempting to fetch resource.": ["Hálózati hiba történt.", "خطای شبکه رخ داد."],
  "internal server error": ["Belső szerverhiba történt", "خطای داخلی سرور رخ داد"],
  "something went wrong": ["Valami hiba történt", "مشکلی پیش آمد"],
  "please try again": ["Kérjük, próbálja újra", "لطفاً دوباره تلاش کنید"],
  "save failed": ["A mentés sikertelen", "ذخیره‌سازی ناموفق بود"],
  "upload failed": ["A feltöltés sikertelen", "بارگذاری ناموفق بود"],
  "no fields to update": ["Nincs frissítendő mező", "هیچ فیلدی برای به‌روزرسانی وجود ندارد"],
  "no editable fields supplied": ["Nincs szerkeszthető mező megadva", "هیچ فیلد قابل ویرایشی ارسال نشده است"],
  "invalid input": ["Érvénytelen bevitel", "ورودی نامعتبر است"],
  "invalid data": ["Érvénytelen adatok", "داده‌ها نامعتبر هستند"],
  "invalid payload": ["Érvénytelen kérésadatok", "داده‌های ارسالی نامعتبر هستند"],
  "invalid status": ["Érvénytelen állapot", "وضعیت نامعتبر است"],
  "invalid date or time.": ["Érvénytelen dátum vagy időpont.", "تاریخ یا زمان نامعتبر است."],
  "invalid date or time": ["Érvénytelen dátum vagy időpont", "تاریخ یا زمان نامعتبر است"],
  "invalid service tax rule": ["Érvénytelen szolgáltatási adószabály", "قانون مالیات خدمت نامعتبر است"],
  "invalid platform tax rule": ["Érvénytelen platformadó-szabály", "قانون مالیات پلتفرم نامعتبر است"],
  "service tax rule not found": ["A szolgáltatási adószabály nem található", "قانون مالیات خدمت یافت نشد"],
  "platform tax rule not found": ["A platformadó-szabály nem található", "قانون مالیات پلتفرم یافت نشد"],
  "validation failed": ["Az ellenőrzés sikertelen", "اعتبارسنجی ناموفق بود"],
  "unknown action": ["Ismeretlen művelet", "عملیات ناشناخته"],
  "required": ["Kötelező mező", "این فیلد الزامی است"],
  "name is required": ["A név megadása kötelező", "وارد کردن نام الزامی است"],
  "message required": ["Az üzenet megadása kötelező", "وارد کردن پیام الزامی است"],
  "appointmentid is required": ["Az időpont-azonosító megadása kötelező", "شناسه نوبت الزامی است"],
  "profileid required": ["A profilazonosító megadása kötelező", "شناسه پروفایل الزامی است"],
  "holdid required": ["A foglalási zárolás azonosítója kötelező", "شناسه رزرو موقت الزامی است"],
  "valid non-zero amount required": ["Érvényes, nullától eltérő összeg megadása kötelező", "وارد کردن مبلغ معتبر و غیرصفر الزامی است"],
  "database not ready. please try again.": ["Az adatbázis még nem áll készen. Kérjük, próbálja újra.", "پایگاه داده آماده نیست. لطفاً دوباره تلاش کنید."],
  "database not ready.": ["Az adatbázis még nem áll készen.", "پایگاه داده آماده نیست."],
  "database not ready": ["Az adatbázis még nem áll készen", "پایگاه داده آماده نیست"],
  "file storage not configured": ["A fájltárhely nincs beállítva", "فضای ذخیره‌سازی فایل پیکربندی نشده است"],
  "stripe is not configured": ["A Stripe fizetés nincs beállítva", "درگاه پرداخت Stripe پیکربندی نشده است"],
  "invoice can only be generated for completed appointments": ["Számla csak befejezett időpontokhoz állítható ki", "صدور فاکتور تنها برای نوبت‌های تکمیل‌شده امکان‌پذیر است"],
  "direct chat is available only with an upcoming or ongoing appointment.": ["Közvetlen csevegés csak közelgő vagy folyamatban lévő időponttal érhető el.", "گفتگوی مستقیم تنها با داشتن نوبت پیش‌رو یا در حال انجام امکان‌پذیر است."],
  "you can only manage your own provider's practitioners": ["Csak a saját szolgáltatója szakembereit kezelheti", "شما تنها مجاز به مدیریت متخصصان مجموعه خود هستید"],
  "selected service does not belong to this provider.": ["A kiválasztott szolgáltatás nem ehhez a szolgáltatóhoz tartozik.", "خدمت انتخاب‌شده متعلق به این ارائه‌دهنده نیست."],
  "request is not pending review": ["A kérelem már nem vár felülvizsgálatra", "این درخواست در انتظار بررسی نیست"],
  "appointment has no canonical payment aggregate": ["Az időponthoz nem tartozik fizetési összesítés", "اطلاعات پرداخت این نوبت یافت نشد"],
  "decision must be 'approve' or 'reject'": ["A döntés csak jóváhagyás vagy elutasítás lehet", "تصمیم باید «تأیید» یا «رد» باشد"],
  "must acknowledge destructive action (understood: true)": ["Meg kell erősítenie a visszafordíthatatlan műveletet", "تأیید انجام این عمل غیرقابل‌بازگشت الزامی است"],
  "too many requests": ["Túl sok kérés. Kérjük, várjon egy kicsit.", "تعداد درخواست‌ها بیش از حد مجاز است. لطفاً کمی صبر کنید."],
  "too many requests, please try again later.": ["Túl sok kérés. Kérjük, próbálja újra később.", "تعداد درخواست‌ها بیش از حد مجاز است. لطفاً بعداً دوباره تلاش کنید."],
  "rate limit exceeded": ["Túllépte a kérési korlátot", "محدودیت تعداد درخواست‌ها پر شده است"],
  "slot no longer available": ["Ez az idősáv már nem elérhető", "این بازه زمانی دیگر در دسترس نیست"],
  "insufficient wallet balance": ["Nincs elegendő egyenleg a pénztárcában", "موجودی کیف پول کافی نیست"],
  "invalid promo code": ["Érvénytelen promóciós kód", "کد تخفیف نامعتبر است"],
  "promo code expired": ["A promóciós kód lejárt", "کد تخفیف منقضی شده است"],
  "email not verified": ["Az e-mail-cím még nincs megerősítve", "ایمیل شما هنوز تأیید نشده است"],
  "account is suspended": ["A fiók fel van függesztve", "حساب کاربری تعلیق شده است"],
  "account disabled": ["A fiók le van tiltva", "حساب کاربری غیرفعال شده است"],
  "password is incorrect": ["Hibás jelszó", "رمز عبور نادرست است"],
  "current password is incorrect": ["A jelenlegi jelszó hibás", "رمز عبور فعلی نادرست است"],
  "invalid email": ["Érvénytelen e-mail-cím", "نشانی ایمیل نامعتبر است"],
  "no service selected": ["Nincs kiválasztott szolgáltatás", "هیچ خدمتی انتخاب نشده است"],
  "no category selected": ["Nincs kiválasztott kategória", "هیچ دسته‌بندی انتخاب نشده است"],
  "invalid amount": ["Érvénytelen összeg", "مبلغ نامعتبر است"],
  "amount must be a non-zero number": ["Az összegnek nullától eltérő számnak kell lennie", "مبلغ باید یک عدد غیرصفر باشد"],
  "reason is required": ["Az ok megadása kötelező", "وارد کردن دلیل الزامی است"],
  "reset failed": ["A visszaállítás sikertelen", "بازنشانی ناموفق بود"],
  "action failed": ["A művelet sikertelen", "عملیات ناموفق بود"],
  "export failed": ["Az exportálás sikertelen", "خروجی گرفتن ناموفق بود"],
  "registration failed": ["A regisztráció sikertelen", "ثبت‌نام ناموفق بود"],
  "provider not available": ["A szolgáltató nem elérhető", "ارائه‌دهنده در دسترس نیست"],
  "failed to load schedule": ["Nem sikerült betölteni az időbeosztást", "بارگذاری برنامه زمانی ناموفق بود"],
  "failed to load quote": ["Nem sikerült betölteni az árajánlatot", "بارگذاری پیش‌فاکتور ناموفق بود"],
  "failed to load available slots": ["Nem sikerült betölteni az elérhető időpontokat", "بارگذاری بازه‌های زمانی در دسترس ناموفق بود"],
  "failed to load events": ["Nem sikerült betölteni az eseményeket", "بارگذاری رویدادها ناموفق بود"],
  "failed to update saved status": ["Nem sikerült frissíteni a mentett állapotot", "به‌روزرسانی وضعیت ذخیره‌سازی ناموفق بود"],
  "failed to update caption": ["Nem sikerült frissíteni a feliratot", "به‌روزرسانی عنوان ناموفق بود"],
  "failed to reorder": ["Nem sikerült módosítani a sorrendet", "تغییر ترتیب ناموفق بود"],
  "failed to fetch recommendations": ["Nem sikerült lekérni az ajánlásokat", "دریافت پیشنهادها ناموفق بود"],
  "failed to load stale bookings": ["Nem sikerült betölteni az elakadt foglalásokat", "بارگذاری رزروهای معوق ناموفق بود"],
  "failed to load providers": ["Nem sikerült betölteni a szolgáltatókat", "بارگذاری فهرست ارائه‌دهندگان ناموفق بود"],
  "failed to export earnings": ["Nem sikerült exportálni a bevételeket", "خروجی گرفتن از درآمدها ناموفق بود"],
  "failed to export cash-fee settlements": ["Nem sikerült exportálni a készpénzes díjelszámolásokat", "خروجی گرفتن از تسویه‌های نقدی ناموفق بود"],
  "failed to export platform revenue report": ["Nem sikerült exportálni a platform bevételi jelentését", "خروجی گرفتن از گزارش درآمد پلتفرم ناموفق بود"],
  // Login, auth, lockout, suspension, OTP & account messages
  "login failed": ["A bejelentkezés sikertelen", "ورود ناموفق بود"],
  "logout failed": ["A kijelentkezés sikertelen", "خروج ناموفق بود"],
  "verification failed": ["Az ellenőrzés sikertelen", "تأیید ناموفق بود"],
  "failed to resend otp": ["Nem sikerült újraküldeni az ellenőrző kódot", "ارسال مجدد کد تأیید ناموفق بود"],
  "too many failed attempts. account temporarily locked.": ["Túl sok sikertelen próbálkozás. A fiók ideiglenesen zárolva lett.", "تعداد تلاش‌های ناموفق بیش از حد است. حساب کاربری به‌طور موقت قفل شد."],
  "too many failed attempts. try again later.": ["Túl sok sikertelen próbálkozás. Próbálja újra később.", "تعداد تلاش‌های ناموفق بیش از حد است. لطفاً بعداً دوباره تلاش کنید."],
  "account will be temporarily locked": ["A fiók ideiglenesen zárolva lesz", "حساب کاربری به‌طور موقت قفل خواهد شد"],
  "please verify your email before logging in": ["Bejelentkezés előtt erősítse meg az e-mail-címét.", "لطفاً پیش از ورود، ایمیل خود را تأیید کنید."],
  "your provider account has been suspended.": ["A szolgáltatói fiókja fel van függesztve.", "حساب ارائه‌دهنده شما تعلیق شده است."],
  "your account has been suspended.": ["A fiókja fel van függesztve.", "حساب کاربری شما تعلیق شده است."],
  "no reason provided": ["Nincs megadott ok", "دلیلی ارائه نشده است"],
  "email already verified": ["Az e-mail-cím már meg van erősítve", "این ایمیل قبلاً تأیید شده است"],
  "no pending verification found for this email.": ["Nem található függőben lévő megerősítés ehhez az e-mail-címhez.", "درخواست تأیید فعالی برای این ایمیل یافت نشد."],
  "lookup failed": ["A keresés sikertelen", "جستجو ناموفق بود"],
  "email required": ["Az e-mail-cím megadása kötelező", "وارد کردن ایمیل الزامی است"],
  "user id required": ["A felhasználói azonosító megadása kötelező", "شناسه کاربر الزامی است"],
  "incorrect current password": ["A jelenlegi jelszó hibás", "رمز عبور فعلی نادرست است"],
  "failed to update password": ["Nem sikerült frissíteni a jelszót", "به‌روزرسانی رمز عبور ناموفق بود"],
  "failed to process forgot password request": ["Nem sikerült feldolgozni a jelszó-visszaállítási kérelmet", "پردازش درخواست بازیابی رمز عبور ناموفق بود"],
  "missing required fields": ["Hiányzó kötelező mezők", "فیلدهای الزامی وارد نشده‌اند"],
  "invalid or expired code": ["Érvénytelen vagy lejárt kód", "کد نامعتبر یا منقضی شده است"],
  "invalid or expired otp": ["Érvénytelen vagy lejárt ellenőrző kód", "کد تأیید نامعتبر یا منقضی شده است"],
  "code has expired": ["A kód lejárt", "کد منقضی شده است"],
  "otp has expired": ["Az ellenőrző kód lejárt", "کد تأیید منقضی شده است"],
  "invalid verification code": ["Érvénytelen ellenőrző kód", "کد تأیید نامعتبر است"],
  "too many verification attempts": ["Túl sok ellenőrzési próbálkozás", "تعداد تلاش‌های تأیید بیش از حد مجاز است"],
  "too many otp attempts": ["Túl sok ellenőrzési próbálkozás", "تعداد تلاش‌های وارد کردن کد بیش از حد مجاز است"],
  "please wait 60s before resending": ["Várjon 60 másodpercet az újraküldés előtt", "لطفاً پیش از ارسال مجدد ۶۰ ثانیه صبر کنید"],
  "mfa code required": ["Kétlépcsős azonosító kód szükséges", "وارد کردن کد تأیید دو مرحله‌ای الزامی است"],
  "invalid mfa code": ["Érvénytelen kétlépcsős kód", "کد تأیید دو مرحله‌ای نامعتبر است"],
  "invalid recovery code": ["Érvénytelen helyreállítási kód", "کد بازیابی نامعتبر است"],
  "google sign-in failed": ["A Google-bejelentkezés sikertelen", "ورود با گوگل ناموفق بود"],
  "a new verification code has been sent. please check your email.": ["Új ellenőrző kódot küldtünk. Ellenőrizze az e-mail-fiókját.", "کد تأیید جدید ارسال شد. لطفاً ایمیل خود را بررسی کنید."],
  // Appointment, cancellation, reschedule & policy messages
  "cannot cancel this appointment": ["Ez az időpont nem mondható le", "این نوبت قابل لغو نیست"],
  "cannot reschedule this appointment": ["Ez az időpont nem ütemezhető át", "زمان این نوبت قابل تغییر نیست"],
  "this appointment cannot be cancelled": ["Ez az időpont nem mondható le", "این نوبت قابل لغو نیست"],
  "this appointment cannot be rescheduled": ["Ez az időpont nem ütemezhető át", "زمان این نوبت قابل تغییر نیست"],
  "appointment already cancelled": ["Az időpont már le van mondva", "این نوبت قبلاً لغو شده است"],
  "appointment already completed": ["Az időpont már befejeződött", "این نوبت قبلاً تکمیل شده است"],
  "action not allowed for this status": ["Ez a művelet ebben az állapotban nem engedélyezett", "این عملیات در این وضعیت مجاز نیست"],
  "action not allowed": ["A művelet nem engedélyezett", "این عملیات مجاز نیست"],
  "no refund applies based on the cancellation policy.": ["A lemondási feltételek alapján nem jár visszatérítés.", "بر اساس قوانین لغو نوبت، بازپرداختی شامل حال این نوبت نمی‌شود."],
  "time slot already booked": ["Ez az idősáv már foglalt", "این بازه زمانی قبلاً رزرو شده است"],
  "selected time slot is no longer available": ["A kiválasztott idősáv már nem elérhető", "بازه زمانی انتخاب‌شده دیگر در دسترس نیست"],
  "please select a date and time": ["Kérjük, válasszon dátumot és időpontot", "لطفاً تاریخ و ساعت را انتخاب کنید"],
  "please select a reason": ["Kérjük, válasszon okot", "لطفاً یک دلیل انتخاب کنید"],
  "date must be in the future": ["A dátumnak a jövőben kell lennie", "تاریخ باید در آینده باشد"],
  "reschedule limit reached": ["Elérte az átütemezési limitet", "به سقف مجاز تغییر زمان رسیده‌اید"],
  "cancellation window passed": ["A lemondási határidő lejárt", "مهلت لغو نوبت گذشته است"],
  "already accepted": ["Már elfogadva", "قبلاً تأیید شده است"],
  "bookings and financial transactions are temporarily paused while platform maintenance is underway. please try again shortly.": [
    "A foglalások és a pénzügyi tranzakciók átmenetileg szünetelnek platformkarbantartás miatt. Kérjük, próbálja újra később.",
    "رزرو نوبت و تراکنش‌های مالی به دلیل نگهداری پلتفرم به‌طور موقت متوقف شده‌اند. لطفاً کمی بعد دوباره تلاش کنید.",
  ],
  "request failed": ["A kérelem sikertelen", "درخواست ناموفق بود"],
  "permission denied": ["Hozzáférés megtagadva", "اجازه دسترسی ندارید"],
  "not allowed": ["Nem engedélyezett", "مجاز نیست"],
  "try a different date.": ["Próbáljon másik dátumot.", "تاریخ دیگری را امتحان کنید."],
  "try a different date": ["Próbáljon másik dátumot", "تاریخ دیگری را امتحان کنید"],
  "try again": ["Próbálja újra", "دوباره تلاش کنید"],
  "please try again.": ["Kérjük, próbálja újra.", "لطفاً دوباره تلاش کنید."],
  "error": ["Hiba", "خطا"],
  "warning": ["Figyelmeztetés", "هشدار"],
  "success": ["Sikeres", "موفق"],
  "saved": ["Mentve", "ذخیره شد"],
  "updated": ["Frissítve", "به‌روزرسانی شد"],
  "deleted": ["Törölve", "حذف شد"],
  "copied": ["Másolva", "کپی شد"],
  "cancelled": ["Lemondva", "لغو شد"],
  "rescheduled": ["Átütemezve", "زمان‌بندی مجدد شد"],
  "unexpected error": ["Váratlan hiba történt", "خطای غیرمنتظره رخ داد"],
  "connection error": ["Kapcsolati hiba", "خطای اتصال"],
  "request timed out": ["A kérés időtúllépés miatt megszakadt", "زمان انتظار درخواست به پایان رسید"],
  "bad request": ["Hibás kérés", "درخواست نامعتبر"],
  "conflict": ["Ütközés történt", "تداخل رخ داد"],
  "service unavailable": ["A szolgáltatás átmenetileg nem elérhető", "سرویس موقتاً در دسترس نیست"],
};

const ENTITY_MAP: Record<string, [string, string]> = {
  "provider": ["szolgáltató", "ارائه‌دهنده"],
  "providers": ["szolgáltatók", "ارائه‌دهندگان"],
  "provider profile": ["szolgáltatói profil", "پروفایل ارائه‌دهنده"],
  "appointment": ["időpont", "نوبت"],
  "appointments": ["időpontok", "نوبت‌ها"],
  "booking": ["foglalás", "رزرو"],
  "bookings": ["foglalások", "رزروها"],
  "user": ["felhasználó", "کاربر"],
  "users": ["felhasználók", "کاربران"],
  "patient": ["beteg", "بیمار"],
  "patients": ["betegek", "بیماران"],
  "member": ["tag", "عضو"],
  "members": ["tagok", "اعضا"],
  "client": ["tag", "عضو"],
  "clients": ["tagok", "اعضا"],
  "service": ["szolgáltatás", "خدمت"],
  "services": ["szolgáltatások", "خدمات"],
  "sub-service": ["alszolgáltatás", "زیرخدمت"],
  "sub-services": ["alszolgáltatások", "زیرخدمات"],
  "category": ["kategória", "دسته‌بندی"],
  "categories": ["kategóriák", "دسته‌بندی‌ها"],
  "document": ["dokumentum", "سند"],
  "documents": ["dokumentumok", "اسناد"],
  "invoice": ["számla", "فاکتور"],
  "invoices": ["számlák", "فاکتورها"],
  "payment": ["fizetés", "پرداخت"],
  "payments": ["fizetések", "پرداخت‌ها"],
  "payout": ["kifizetés", "برداشت"],
  "payout request": ["kifizetési kérelem", "درخواست برداشت"],
  "wallet": ["pénztárca", "کیف پول"],
  "ticket": ["jegy", "تیکت"],
  "tickets": ["jegyek", "تیکت‌ها"],
  "message": ["üzenet", "پیام"],
  "messages": ["üzenetek", "پیام‌ها"],
  "conversation": ["beszélgetés", "گفتگو"],
  "conversations": ["beszélgetések", "گفتگوها"],
  "notification": ["értesítés", "اعلان"],
  "notifications": ["értesítések", "اعلان‌ها"],
  "review": ["értékelés", "نظر"],
  "reviews": ["értékelések", "نظرات"],
  "report": ["jelentés", "گزارش"],
  "reports": ["jelentések", "گزارش‌ها"],
  "package": ["csomag", "بسته"],
  "packages": ["csomagok", "بسته‌ها"],
  "prescription": ["recept", "نسخه"],
  "prescriptions": ["receptek", "نسخه‌ها"],
  "medication": ["gyógyszer", "دارو"],
  "medications": ["gyógyszerek", "داروها"],
  "practitioner": ["szakember", "متخصص"],
  "practitioners": ["szakemberek", "متخصصان"],
  "credential": ["képesítés", "مدرک"],
  "credentials": ["képesítések", "مدارک"],
  "gallery": ["galéria", "گالری"],
  "image": ["kép", "تصویر"],
  "file": ["fájl", "فایل"],
  "address": ["cím", "نشانی"],
  "addresses": ["címek", "نشانی‌ها"],
  "note": ["megjegyzés", "یادداشت"],
  "notes": ["megjegyzések", "یادداشت‌ها"],
  "request": ["kérelem", "درخواست"],
  "requests": ["kérelmek", "درخواست‌ها"],
  "profile": ["profil", "پروفایل"],
  "settings": ["beállítások", "تنظیمات"],
  "schedule": ["időbeosztás", "برنامه زمانی"],
  "slot": ["idősáv", "بازه زمانی"],
  "slots": ["idősávok", "بازه‌های زمانی"],
  "gift card": ["ajándékkártya", "کارت هدیه"],
  "promo code": ["promóciós kód", "کد تخفیف"],
  "family member": ["családtag", "عضو خانواده"],
  "record": ["bejegyzés", "رکورد"],
  "records": ["bejegyzések", "سوابق"],
  "rule": ["szabály", "قانون"],
  "email": ["e-mail-cím", "ایمیل"],
  "password": ["jelszó", "رمز عبور"],
  "phone": ["telefonszám", "شماره تلفن"],
  "name": ["név", "نام"],
  "amount": ["összeg", "مبلغ"],
  "date": ["dátum", "تاریخ"],
  "time": ["időpont", "زمان"],
  "status": ["állapot", "وضعیت"],
  "reason": ["ok", "دلیل"],
  "code": ["kód", "کد"],
  "id": ["azonosító", "شناسه"],
  "quote": ["árajánlat", "پیش‌فاکتور"],
  "available slots": ["elérhető idősávok", "بازه‌های زمانی در دسترس"],
  "events": ["események", "رویدادها"],
  "saved status": ["mentett állapot", "وضعیت ذخیره‌سازی"],
  "caption": ["felirat", "عنوان"],
  "recommendations": ["ajánlások", "پیشنهادها"],
  "stale bookings": ["elakadt foglalások", "رزروهای معوق"],
  "earnings": ["bevételek", "درآمدها"],
  "cash-fee settlements": ["készpénzes díjelszámolások", "تسویه‌های نقدی"],
  "platform revenue report": ["platform bevételi jelentés", "گزارش درآمد پلتفرم"],
};

function translateEntity(raw: string, lang: ErrorLang): string {
  if (lang === "en") return raw;
  const idx = lang === "hu" ? 0 : 1;
  const lower = raw.trim().toLowerCase().replace(/[.!?]+$/, "");
  return ENTITY_MAP[lower]?.[idx] ?? raw.trim();
}

const VERB_MAP: Record<string, [string, string]> = {
  load: ["betölteni", "بارگذاری"],
  fetch: ["lekérni", "دریافت"],
  get: ["lekérni", "دریافت"],
  list: ["listázni", "دریافت فهرست"],
  create: ["létrehozni", "ایجاد"],
  add: ["hozzáadni", "افزودن"],
  update: ["frissíteni", "به‌روزرسانی"],
  edit: ["szerkeszteni", "ویرایش"],
  save: ["elmenteni", "ذخیره"],
  delete: ["törölni", "حذف"],
  remove: ["eltávolítani", "حذف"],
  send: ["elküldeni", "ارسال"],
  upload: ["feltölteni", "بارگذاری"],
  download: ["letölteni", "دانلود"],
  generate: ["létrehozni", "تولید"],
  process: ["feldolgozni", "پردازش"],
  cancel: ["lemondani", "لغو"],
  approve: ["jóváhagyni", "تأیید"],
  reject: ["elutasítani", "رد"],
  submit: ["beküldeni", "ثبت"],
  verify: ["ellenőrizni", "تأیید"],
  reset: ["visszaállítani", "بازنشانی"],
  export: ["exportálni", "خروجی گرفتن از"],
  import: ["importálni", "وارد کردن"],
  search: ["keresni", "جستجو"],
  calculate: ["kiszámítani", "محاسبه"],
  sync: ["szinkronizálni", "همگام‌سازی"],
};

export function localizeErrorMessage(
  rawMessage: unknown,
  lang: string | null | undefined,
): string {
  const original = String(rawMessage ?? "").trim();
  if (!original) return "";
  const l = normalizeErrorLang(lang);
  if (l === "en") return original;
  // Already contains Persian script in FA mode
  if (l === "fa" && /[\u0600-\u06FF]/.test(original)) return original;

  const idx = l === "hu" ? 0 : 1;
  const lower = original.toLowerCase();
  const exact = EXACT_ERRORS[lower] ?? EXACT_ERRORS[lower.replace(/[.!]+$/, "")];
  if (exact) return exact[idx];

  // Compound error joined by " — " or ": "
  if (original.includes(" — ")) {
    const parts = original.split(" — ").map((p) => localizeErrorMessage(p, l));
    if (parts.some((p, i) => p !== original.split(" — ")[i])) {
      return parts.join(" — ");
    }
  }

  // "<entity> not found"
  let m = original.match(/^(.+?)\s+not found\.?$/i);
  if (m) {
    const ent = translateEntity(m[1], l);
    return l === "hu" ? `A(z) ${ent} nem található.` : `${ent} یافت نشد.`;
  }

  // "Failed to <verb> <entity>"
  m = original.match(/^failed to\s+(load|fetch|get|list|create|add|update|edit|save|delete|remove|send|upload|download|generate|process|cancel|approve|reject|submit|verify|reset|export|import|search|calculate|sync)\s+(.+?)\.?$/i);
  if (m) {
    const verb = VERB_MAP[m[1].toLowerCase()]?.[idx];
    const ent = translateEntity(m[2], l);
    if (verb) {
      return l === "hu" ? `Nem sikerült ${verb} a(z) ${ent}.` : `${verb} ${ent} ناموفق بود.`;
    }
  }

  // "<field> is required" / "<field> required"
  m = original.match(/^(.+?)\s+(?:is\s+)?required\.?$/i);
  if (m && m[1].length <= 40) {
    const field = translateEntity(m[1], l);
    return l === "hu" ? `A(z) ${field} megadása kötelező.` : `وارد کردن ${field} الزامی است.`;
  }

  // "Invalid <field>"
  m = original.match(/^invalid\s+(.+?)\.?$/i);
  if (m && m[1].length <= 50) {
    const field = translateEntity(m[1], l);
    return l === "hu" ? `Érvénytelen ${field}.` : `${field} نامعتبر است.`;
  }

  // "Missing <field>"
  m = original.match(/^missing\s+(.+?)\.?$/i);
  if (m && m[1].length <= 50) {
    const field = translateEntity(m[1], l);
    return l === "hu" ? `Hiányzó ${field}.` : `${field} وارد نشده است.`;
  }

  // Zod: "String must contain at least N character(s)"
  m = original.match(/must contain at least\s+(\d+)\s+character/i);
  if (m) {
    return l === "hu"
      ? `Legalább ${m[1]} karaktert kell tartalmaznia.`
      : `باید حداقل ${m[1]} نویسه داشته باشد.`;
  }

  // Zod: "String must contain at most N character(s)"
  m = original.match(/must contain at most\s+(\d+)\s+character/i);
  if (m) {
    return l === "hu"
      ? `Legfeljebb ${m[1]} karaktert tartalmazhat.`
      : `حداکثر می‌تواند ${m[1]} نویسه داشته باشد.`;
  }

  // "HTTP 404: ..." style prefixes
  m = original.match(/^(?:HTTP\s+)?(\d{3})\s*:\s*(.+)$/i);
  if (m) {
    return `${localizeErrorMessage(m[2], l)}`;
  }

  // "Access denied..." prefix
  if (lower.startsWith("access denied")) {
    return l === "hu" ? "Hozzáférés megtagadva." : "دسترسی رد شد.";
  }

  // "Cross-country..." prefix
  if (lower.startsWith("cross-country")) {
    return l === "hu" ? "Országok közötti művelet nem engedélyezett." : "عملیات بین‌کشوری مجاز نیست.";
  }

  // Dynamic lockout wait time: "Too many failed attempts. Please wait N minutes."
  m = original.match(/too many failed attempts\.\s*please wait\s+(\d+)\s+minute/i);
  if (m) {
    return l === "hu"
      ? `Túl sok sikertelen próbálkozás. Kérjük, várjon ${m[1]} percet.`
      : `تعداد تلاش‌های ناموفق بیش از حد است. لطفاً ${m[1]} دقیقه صبر کنید.`;
  }

  // Dynamic suspension reason: "Your account has been suspended. Reason: ..."
  m = original.match(/^your\s+(provider\s+)?account\s+has\s+been\s+suspended\.\s*reason:\s*(.*)$/i);
  if (m) {
    const rawReason = m[2].trim();
    const localizedReason = rawReason
      ? localizeErrorMessage(rawReason, l)
      : (l === "hu" ? "Nincs megadott ok" : "دلیلی ارائه نشده است");
    if (m[1]) {
      return l === "hu"
        ? `A szolgáltatói fiókja fel van függesztve. Ok: ${localizedReason}`
        : `حساب ارائه‌دهنده شما تعلیق شده است. دلیل: ${localizedReason}`;
    }
    return l === "hu"
      ? `A fiókja fel van függesztve. Ok: ${localizedReason}`
      : `حساب کاربری شما تعلیق شده است. دلیل: ${localizedReason}`;
  }

  // Dynamic OTP resend wait: "Please wait Ns before resending"
  m = original.match(/please wait\s+(\d+)\s*s(?:ec(?:ond)?s?)?\s+before resending/i);
  if (m) {
    return l === "hu"
      ? `Kérjük, várjon ${m[1]} másodpercet az újraküldés előtt.`
      : `لطفاً پیش از ارسال مجدد ${m[1]} ثانیه صبر کنید.`;
  }

  // Dynamic refund wallet credit message
  m = original.match(/^(.+?)\s+has been credited to the member'?s wallet\.?$/i);
  if (m) {
    return l === "hu"
      ? `${m[1]} jóváírásra került a tag pénztárcájában.`
      : `مبلغ ${m[1]} به کیف پول عضو واریز شد.`;
  }

  // Generic HTTP fallback when still purely English technical message
  if (lower.startsWith("error:")) {
    return localizeErrorMessage(original.slice(6).trim(), l);
  }

  return original;
}
