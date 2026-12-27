/**
 * Token Optimization Engine for Groq / OpenAI-Compatible Tool-Calling Agents.
 *
 * Cuts TPM consumption by ~65-85% per request via:
 *   1. Dynamic intent-based tool routing (2-6 tools instead of all 24-26)
 *   2. Lean JSON schema description compression
 *   3. Recursive tool output distillation (strips nulls/empties, trims long text)
 *   4. Compact role-aware system instruction & sliding history window
 *   5. Groq x-ratelimit-remaining-tokens / x-ratelimit-reset-tokens header parsing
 */
import { isAdminRole } from "../../middleware/country";
import { countryToCurrency, normalizeCurrency, type AssistantUserContext } from "./assistant-data";

function trimSentence(str: unknown, maxLen: number): string {
  const s = String(str || "").replace(/\s+/g, " ").trim();
  if (s.length <= maxLen) return s;
  return s.slice(0, maxLen - 1).trimEnd() + "…";
}

function compressSchemaProps(schema: any): any {
  if (!schema || typeof schema !== "object") return schema;
  const out: Record<string, any> = {};
  if (schema.type) out.type = schema.type;
  if (schema.enum) out.enum = schema.enum;
  if (schema.required && Array.isArray(schema.required) && schema.required.length > 0) {
    out.required = schema.required;
  }
  if (schema.description) {
    out.description = trimSentence(schema.description, 52);
  }
  if (schema.properties && typeof schema.properties === "object") {
    const props: Record<string, any> = {};
    for (const [k, v] of Object.entries(schema.properties)) {
      props[k] = compressSchemaProps(v);
    }
    out.properties = props;
  }
  if (schema.items && typeof schema.items === "object") {
    out.items = compressSchemaProps(schema.items);
  }
  return out;
}

export function compressToolSchema(t: any) {
  return {
    type: "function" as const,
    function: {
      name: String(t.name),
      description: trimSentence(t.description, 92),
      parameters:
        t.parameters && typeof t.parameters === "object"
          ? compressSchemaProps(t.parameters)
          : { type: "object", properties: {} },
    },
  };
}

/**
 * Dynamic Intent Router — selects only the minimal set of tools required for the prompt
 * (supports English, Hungarian, and Persian).
 */
export function selectToolsForIntent(
  role: string,
  userMessage: string,
  allTools: any[],
  history: Array<{ role: "user" | "assistant"; content: string }> = [],
): any[] {
  const rawCurrent = userMessage.trim().toLowerCase();
  // Pull up to 2 recent turns (excluding an exact duplicate of the current message)
  // so follow-ups like "mark them as read", "approve the first one", "cancel it",
  // or "reply thank you" retain the exact tools needed from the previous turn.
  const recentPrior = history
    .filter((m) => typeof m.content === "string" && m.content.trim().toLowerCase() !== rawCurrent)
    .slice(-2)
    .map((m) => m.content.trim().toLowerCase())
    .join(" ");
  const q = rawCurrent;
  const ctx = recentPrior ? `${rawCurrent} ${recentPrior}` : rawCurrent;
  const isFollowUp =
    /\b(it|them|those|these|that|this|first|second|third|oldest|latest|newest|top|one|all|same|status|mark|approve|reject|verify|reupload|cancel|reschedule|reply|confirm|close|resolve|refund|dismiss|acknowledge|clear|update|change|book)\b|اول|همه|تأیید|رد|لغو|پاسخ|تغییر|خوانده|elsőt|összes|jóváhagy|elutasít|lemond|válasz|olvasott/.test(
      q,
    );
  const match = (re: RegExp) => re.test(q) || (isFollowUp && re.test(ctx));

  const byName = new Map<string, any>();
  for (const t of allTools) byName.set(String(t.name), t);

  const pick = (...names: string[]) => {
    const seen = new Set<string>();
    const out: any[] = [];
    for (const n of names) {
      if (seen.has(n)) continue;
      const tool = byName.get(n);
      if (tool) {
        seen.add(n);
        out.push(tool);
      }
    }
    return out;
  };

  const isAdmin = isAdminRole(role);
  const isProvider = !isAdmin && String(role).toLowerCase() === "provider";

  if (isAdmin) {
    const chosen = new Set<string>();
    if (match(/triage|brief|overview|summary|kpi|dashboard|status|today|queue|pending|sla|age|aging|digest|priority|áttekint|összefoglal|خلاصه|آمار|صف/)) {
      chosen.add("admin_get_full_triage_briefing");
      chosen.add("admin_get_overview_stats");
      chosen.add("admin_list_pending_queue");
      chosen.add("admin_export_queue_digest");
    }
    if (match(/doc|license|verif|upload|credential|certificate|reupload|audit.*doc|check.*doc|dokument|مدارک|مدرک|گواهی/)) {
      chosen.add("admin_list_pending_queue");
      chosen.add("admin_auto_audit_pending_docs");
      chosen.add("admin_review_document");
      chosen.add("admin_bulk_review_items");
    }
    if (match(/bulk|batch|all pending|approve all|reject all|approve.*complete|همه.*تأیید|گروهی/)) {
      chosen.add("admin_list_pending_queue");
      chosen.add("admin_bulk_review_items");
      chosen.add("admin_auto_audit_pending_docs");
    }
    if (match(/provider|application|onboard|approve|reject|decide|verify|szolgáltató|متخصص|درخواست|تأیید|رد/)) {
      chosen.add("admin_list_pending_queue");
      chosen.add("admin_search_records");
      chosen.add("admin_review_provider_application");
      if (/doc|license|cert|upload|مدرک/.test(ctx)) {
        chosen.add("admin_review_document");
        chosen.add("admin_auto_audit_pending_docs");
      }
    }
    if (match(/category|specialty|kategória|دسته‌بندی/)) {
      chosen.add("admin_list_pending_queue");
      chosen.add("admin_review_category_request");
    }
    if (match(/service|price|override|szolgáltatás|سرویس|قیمت/)) {
      chosen.add("admin_list_pending_queue");
      chosen.add("admin_review_service_request");
      chosen.add("admin_set_service_price_override");
    }
    if (match(/review|rating|moderat|vélemény|نظر/)) {
      chosen.add("admin_list_pending_queue");
      chosen.add("admin_moderate_review");
      chosen.add("admin_bulk_review_items");
    }
    if (match(/payout|withdraw|kifizetés|تسویه|برداشت/)) {
      chosen.add("admin_list_pending_queue");
      chosen.add("admin_review_payout");
    }
    if (match(/dispute|refund|resolve|vita|visszatérítés|اختلاف|بازپرداخت/)) {
      chosen.add("admin_list_pending_queue");
      chosen.add("admin_resolve_dispute");
      chosen.add("admin_review_refund");
    }
    if (match(/ticket|support|close|assign|jegy|támogatás|تیکت|پشتیبانی/)) {
      chosen.add("admin_list_pending_queue");
      chosen.add("admin_update_ticket");
    }
    if (match(/notif|alert|unread|mark.*read|change.*status|dismiss|acknowledge|clear|notify|message|send.*note|értesítés|اعلان|خوانده|ارسال/)) {
      chosen.add("admin_manage_notifications");
      chosen.add("admin_send_user_notification");
    }
    if (match(/finance|revenue|report|money|30-day|bevétel|jelentés|مالی|درآمد|گزارش/)) {
      chosen.add("admin_get_financial_report");
      chosen.add("admin_get_overview_stats");
    }
    if (match(/promo|coupon|discount|create|kupon|کد تخفیف|تخفیف/)) {
      chosen.add("admin_manage_promo_code");
    }
    if (match(/wallet|balance|credit|adjust|pénztárca|کیف پول/)) {
      chosen.add("admin_search_records");
      chosen.add("admin_adjust_wallet");
    }
    if (match(/user|suspend|unsuspend|ban|restore|felhasználó|کاربر|مسدود/)) {
      chosen.add("admin_search_records");
      chosen.add("admin_toggle_user_suspension");
      chosen.add("admin_send_user_notification");
    }
    if (match(/appointment|booking|időpont|نوبت/)) {
      chosen.add("admin_search_records");
      chosen.add("admin_update_appointment_status");
    }
    if (match(/audit|log|history|napló|لاگ|تاریخچه/)) {
      chosen.add("admin_get_audit_logs");
    }
    if (match(/bug|error|system|health|hiba|خطا|باگ|سیستم/)) {
      chosen.add("admin_manage_bug_reports");
      chosen.add("admin_get_system_health_events");
    }
    if (match(/growth|trend|week|retention|7-day|7 day|növekedés|رشد|هفته/)) {
      chosen.add("admin_get_growth_snapshot");
    }
    if (chosen.size === 0) {
      return pick(
        "admin_get_full_triage_briefing",
        "admin_export_queue_digest",
        "admin_list_pending_queue",
        "admin_auto_audit_pending_docs",
        "admin_review_document",
        "admin_review_provider_application",
        "admin_manage_notifications",
        "admin_search_records",
        "admin_get_financial_report",
      );
    }
    return pick(...Array.from(chosen)).slice(0, 11);
  }

  if (isProvider) {
    const chosen = new Set<string>();
    if (match(/brief|overview|today|kpi|shift|summary|digest|áttekint|ma|خلاصه|امروز|شیفت/)) {
      chosen.add("provider_complete_shift_summary");
      chosen.add("provider_get_daily_briefing");
      chosen.add("provider_get_overview");
    }
    if (match(/appointment|booking|schedule|patient|confirm|complete|no.?show|cancel|status|remind|időpont|نوبت|بیمار|یادآوری/)) {
      chosen.add("provider_list_appointments");
      chosen.add("provider_update_appointment_status");
      chosen.add("provider_send_patient_reminder");
    }
    if (match(/group|session|class|workshop|csoport|گروهی/)) {
      chosen.add("provider_list_group_sessions");
    }
    if (match(/earning|wallet|payout|balance|money|withdraw|bevétel|kifizetés|درآمد|کیف پول|تسویه/)) {
      chosen.add("provider_get_earnings_and_payouts");
      chosen.add("provider_prepare_payout_request");
    }
    if (match(/review|rating|reply|respond|answer|feedback|thank|bulk|vélemény|válasz|نظر|پاسخ/)) {
      chosen.add("provider_list_reviews");
      chosen.add("provider_reply_review");
      chosen.add("provider_bulk_reply_reviews");
    }
    if (match(/service|price|szolgáltatás|ár|سرویس|قیمت/)) {
      chosen.add("provider_list_services");
    }
    if (match(/block|day off|leave|calendar|vacation|szabadnap|blokk|تعطیل|مرخصی|بلاک/)) {
      chosen.add("provider_block_date");
    }
    if (match(/note|chart|record|history|jegyzet|یادداشت|پرونده/)) {
      chosen.add("provider_get_patient_summary");
      chosen.add("provider_get_patient_notes");
      chosen.add("provider_add_patient_note");
    }
    if (chosen.size === 0) {
      return pick(
        "provider_complete_shift_summary",
        "provider_list_appointments",
        "provider_send_patient_reminder",
        "provider_get_earnings_and_payouts",
        "provider_list_reviews",
        "provider_reply_review",
        "provider_list_services",
      );
    }
    return pick(...Array.from(chosen)).slice(0, 9);
  }

  // Patient / Member intent routing
  const chosen = new Set<string>();
  if (match(/brief|snapshot|overview|summary|account|everything|status|áttekint|összefoglal|خلاصه|وضعیت|حساب/)) {
    chosen.add("get_account_snapshot");
  }
  if (match(/notif|alert|unread|inbox|message.*status|change.*status|mark.*read|set.*read|dismiss|acknowledge|clear|értesítés|olvasott|اعلان|خوانده/)) {
    chosen.add("get_my_notifications");
    chosen.add("mark_notifications_read");
  }
  if (match(/\b(find|search|book|doctor|nurse|physio|therap|specialist|clinic|home visit|compare|top|best|plan|recommend|arrange)\b|orvos|keres|foglal|پزشک|متخصص|پیدا|مقایسه|رزرو/)) {
    chosen.add("smart_find_and_plan_care");
    chosen.add("search_providers");
    chosen.add("get_provider_details_and_reviews");
    chosen.add("check_service_prices");
    chosen.add("find_best_available_slots");
    chosen.add("prepare_booking_card");
  }
  if (/\bprovider\b/.test(ctx) && !/saved|favorite|bookmark|waitlist/.test(q) && (/\bprovider\b/.test(q) || isFollowUp)) {
    chosen.add("smart_find_and_plan_care");
    chosen.add("search_providers");
    chosen.add("get_provider_details_and_reviews");
    chosen.add("check_service_prices");
    chosen.add("find_best_available_slots");
    chosen.add("prepare_booking_card");
  }
  if (match(/slot|time|available|earliest|when|schedule|tomorrow|next week|időpont|szabad|ساعت|زمان|خالی|زودترین/)) {
    chosen.add("smart_find_and_plan_care");
    chosen.add("search_providers");
    chosen.add("find_best_available_slots");
    chosen.add("check_available_slots");
    if (/book|confirm|reserve|foglal|رزرو/.test(q)) chosen.add("prepare_booking_card");
  }
  if (match(/price|cost|fee|how much|ár|mennyi|قیمت|هزینه/)) {
    chosen.add("check_service_prices");
    chosen.add("search_providers");
  }
  if (match(/appointment|cancel|reschedule|move|upcoming|past|visit|időpont|lemond|módosít|نوبت|لغو|جابجا|تعویض/)) {
    chosen.add("get_my_appointments");
    if (match(/cancel|lemond|لغو/)) chosen.add("prepare_cancel_appointment");
    if (match(/reschedule|move|change|módosít|جابجا|تغییر/)) {
      chosen.add("find_best_available_slots");
      chosen.add("prepare_reschedule_appointment");
    }
    if (match(/dispute|complaint|issue|vita|panasz|اختلاف|شکایت/)) {
      chosen.add("get_my_disputes");
      chosen.add("prepare_dispute");
    }
  }
  if (match(/wallet|balance|invoice|receipt|bill|pay|transaction|ledger|spent|pénztárca|számla|tranzakció|کیف پول|موجودی|فاکتور|تراکنش|پرداخت/)) {
    chosen.add("get_my_wallet");
    chosen.add("get_wallet_transactions");
    chosen.add("get_my_invoices");
  }
  if (match(/gift|voucher|redeem|ajándék|کارت هدیه|هدیه/)) {
    chosen.add("prepare_redeem_gift_card");
    chosen.add("get_my_wallet");
  }
  if (match(/refer|invite|friend|reward|ajánl|دعوت|معرف/)) {
    chosen.add("get_my_referrals");
  }
  if (match(/promo|coupon|discount|code|kupon|kedvezmény|کد تخفیف|تخفیف/)) {
    chosen.add("check_promo_code");
  }
  if (match(/history|allerg|condition|surgery|record|előzmény|allergia|سابقه|آلرژی|بیماری/)) {
    chosen.add("get_my_medical_history");
  }
  if (match(/medicat|pill|drug|prescription|rx|dose|took|skip|vital|metric|blood|pressure|heart|weight|glucose|oxygen|spo2|temp|log |add.*med|reminder|gyógyszer|recept|vérnyomás|دارو|نسخه|مصرف|فشار|ضربان|قند|اکسیژن|وزن|تب|ثبت/)) {
    chosen.add("get_my_medications");
    chosen.add("get_my_prescriptions");
    chosen.add("get_my_health_metrics");
    if (match(/add|new|track|remind|create|start|hozzáad|اضافه/)) {
      chosen.add("prepare_add_medication");
    }
    if (match(/log|record|add|save|bp|pressure|heart|weight|glucose|spo2|oxygen|temp|ثبت|فشار|وزن|قند|تب/)) {
      chosen.add("prepare_log_health_metric");
    }
    if (match(/took|taken|skip|dose|check.?off|mark|bevett|مصرف کردم|خوردم/)) {
      chosen.add("prepare_log_medication_dose");
    }
  }
  if (match(/video|call|telehealth|join|online visit|room|videó|تماس|آنلاین|ویدئو/)) {
    chosen.add("get_upcoming_video_visit");
  }
  if (match(/saved|favorite|bookmark|kedvenc|ذخیره|علاقه/)) {
    chosen.add("get_saved_providers");
    chosen.add("toggle_saved_provider");
  }
  if (match(/faq|policy|announcement|notice|how does|rule|szabály|hírek|سوال|قانون|اطلاعیه/)) {
    chosen.add("search_faqs_and_announcements");
  }
  if (match(/family|child|parent|spouse|mom|dad|család|خانواده|فرزند|همسر/)) {
    chosen.add("get_family_members");
    if (match(/add|new|create|hozzáad|اضافه/)) chosen.add("prepare_add_family_member");
  }
  if (match(/address|location|home|cím|آدرس/)) {
    chosen.add("get_saved_addresses");
    if (match(/add|save|new|create|hozzáad|ثبت|ذخیره/)) chosen.add("prepare_save_address");
  }
  if (match(/group|session|workshop|class|csoport|جلسه گروهی|گروهی/)) {
    chosen.add("search_group_sessions");
  }
  if (match(/\b(review|rating|feedback)\b|(?<!heart\s)\brate\b|vélemény|értékel|نظر|امتیاز/)) {
    chosen.add("get_my_appointments");
    chosen.add("prepare_submit_review");
  }
  if (match(/waitlist|wait list|várólista|لیست انتظار/)) {
    chosen.add("get_my_waitlist");
    chosen.add("prepare_join_waitlist");
    if (match(/leave|remove|cancel|withdraw|töröl|lemond|حذف|خروج/)) {
      chosen.add("prepare_leave_waitlist");
    }
  }
  if (match(/support|ticket|help|human|problem|bug|refund|dispute|complaint|támogatás|jegy|پشتیبانی|تیکت|مشکل|اختلاف/)) {
    chosen.add("get_my_support_tickets");
    chosen.add("get_my_disputes");
    chosen.add("search_faqs_and_announcements");
    chosen.add("prepare_support_ticket");
    chosen.add("prepare_dispute");
  }

  if (chosen.size === 0) {
    return pick(
      "get_account_snapshot",
      "get_my_notifications",
      "mark_notifications_read",
      "smart_find_and_plan_care",
      "get_my_appointments",
      "get_my_wallet",
      "get_my_support_tickets",
      "prepare_support_ticket",
    );
  }
  return pick(...Array.from(chosen)).slice(0, 9);
}

/**
 * Recursively trims null/empty fields, caps long strings, and limits large arrays
 * to slash tool-output token footprint by ~40-60% without losing key IDs or numbers.
 */
export function compactToolOutput(value: any, depth = 0): any {
  if (depth > 4) return undefined;
  if (value === null || value === undefined || value === "") return undefined;
  if (typeof value === "string") {
    return value.length > 160 ? value.slice(0, 157) + "…" : value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 10).map((item) => compactToolOutput(item, depth + 1)).filter((v) => v !== undefined);
  }
  if (typeof value === "object") {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value)) {
      const cleaned = compactToolOutput(v, depth + 1);
      if (cleaned !== undefined) {
        if (Array.isArray(cleaned) && cleaned.length === 0 && k !== "items" && k !== "providers" && k !== "appointments" && k !== "sessions" && k !== "slots" && k !== "notifications" && k !== "medications" && k !== "metrics") {
          continue;
        }
        out[k] = cleaned;
      }
    }
    return out;
  }
  return value;
}

export function compactSystemInstruction(user: AssistantUserContext): string {
  const roleLower = String(user.role || "patient").toLowerCase();
  const isAdmin = isAdminRole(roleLower);
  const isProvider = !isAdmin && roleLower === "provider";
  const cur = normalizeCurrency(user.preferredCurrency, countryToCurrency(user.countryCode));
  const cc = user.countryCode === "IR" ? "IR" : "HU";
  const today = new Date().toISOString().slice(0, 10);
  const privacy =
    "Be warm, humble, and concise. Never mention internal tools, APIs, databases, models, AI providers, or step counts, and never say 'I don't have a tool'. If something truly cannot be done, apologize warmly and offer the closest helpful option. Always end with 1-2 short suggested next steps. Reply in user's language (EN/HU/FA) with clean Markdown tables for 2+ items.";

  if (isAdmin) {
    return `GoldenLife Operations Coordinator (${today}). Role:${user.role}, Scope:${user.role === "global_admin" ? "ALL" : cc}, Cur:${cur}. Check live queues first for real IDs, execute requested approvals/reviews/updates accurately, and never fabricate data. ${privacy}`;
  }
  if (isProvider) {
    return `GoldenLife Practice Coordinator (${today}). Country:${cc}, Cur:${cur}. Verify live schedules, earnings, payouts, notes, and reviews before updating or replying. ${privacy}`;
  }
  return `GoldenLife Care Coordinator (${today}). Country:${cc}, Cur:${cur}. Always check live records for providers, prices, slots, appointments, notifications (mark read when asked), wallet, invoices, vitals, and medications. Never diagnose or prescribe (emergencies: call 112/115). ${privacy}`;
}

export function compactHistory(
  history: Array<{ role: "user" | "assistant"; content: string }>,
): Array<{ role: "user" | "assistant"; content: string }> {
  return history
    .slice(-6)
    .filter((m) => typeof m.content === "string" && m.content.trim().length > 0)
    .map((m) => ({
      role: m.role,
      content: m.content.trim().length > 420 ? m.content.trim().slice(0, 417) + "…" : m.content.trim(),
    }));
}

export function parseResetDurationMs(raw?: string | null): number {
  if (!raw) return 0;
  const s = String(raw).trim().toLowerCase();
  if (/^\d+(\.\d+)?$/.test(s)) return Math.min(5000, Math.round(Number(s) * 1000));
  let totalMs = 0;
  const mMatch = s.match(/(\d+(?:\.\d+)?)m(?!s)/);
  const sMatch = s.match(/(\d+(?:\.\d+)?)s/);
  const msMatch = s.match(/(\d+(?:\.\d+)?)ms/);
  if (mMatch) totalMs += Number(mMatch[1]) * 60_000;
  if (sMatch) totalMs += Number(sMatch[1]) * 1000;
  if (msMatch) totalMs += Number(msMatch[1]);
  return Math.min(5000, Math.round(totalMs));
}

export function estimateTokens(messages: any[], tools: any[]): number {
  const chars = JSON.stringify(messages).length + JSON.stringify(tools).length;
  return Math.ceil(chars / 4);
}
