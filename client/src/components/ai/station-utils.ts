export interface SlashCommand {
  command: string;
  label: string;
  description: string;
  prompt: string;
}

export function getSlashCommands(role: "admin" | "provider" | "patient" | "guest"): SlashCommand[] {
  if (role === "admin") {
    return [
      { command: "/triage", label: "Full Triage Sweep", description: "All 7 queues & recent errors", prompt: "Run a full cross-queue triage sweep covering pending documents, providers, services, payouts, disputes, tickets, reviews, and recent error events." },
      { command: "/growth", label: "7-Day Growth", description: "Users & bookings vs last week", prompt: "Show the 7-day growth and retention snapshot comparing new users, appointments, completed visits, and new provider applications." },
      { command: "/revenue", label: "30-Day Revenue", description: "Financial report & payouts", prompt: "Generate a 30-day financial summary report alongside current pending payouts and open disputes." },
      { command: "/docs", label: "Verification Queue", description: "Pending docs & applications", prompt: "List all pending provider documents and provider applications awaiting approval with IDs and submission dates." },
      { command: "/audit", label: "Audit & Health", description: "Bugs, errors & audit logs", prompt: "Inspect recent system health warning/error events and show the latest 12 audit log entries." },
      { command: "/bugs", label: "Open Bug Reports", description: "Newest platform issues", prompt: "List the newest open bug reports and open support tickets in a structured table." },
    ];
  }
  if (role === "provider") {
    return [
      { command: "/brief", label: "Daily Shift Briefing", description: "Today's visits, pending & balance", prompt: "Run my daily shift briefing including today's appointments, pending confirmations, wallet balance, and unanswered reviews." },
      { command: "/appts", label: "Upcoming Visits", description: "Schedule & group sessions", prompt: "Show my upcoming appointments and hosted group sessions with seat counts." },
      { command: "/notes", label: "Patient Notes", description: "Recent private clinical notes", prompt: "List my most recent private patient notes with dates and patient names." },
      { command: "/earnings", label: "Earnings & Payouts", description: "Balance, history & prices", prompt: "Show my earnings summary, recent payout history, and active services with prices." },
      { command: "/reviews", label: "Reviews & Replies", description: "Feedback needing a response", prompt: "List my recent reviews, highlight any that need a reply, and suggest concise replies I can approve." },
    ];
  }
  if (role === "guest") {
    return [
      { command: "/book", label: "How Booking Works", description: "Step-by-step appointment guide", prompt: "How do I find a specialist and book an appointment on GoldenLife?" },
      { command: "/visits", label: "Visit Types", description: "Clinic, video & home care", prompt: "What visit types are available on GoldenLife and how do video consultations work?" },
      { command: "/pricing", label: "Pricing & Wallet", description: "Payments, refunds & invoices", prompt: "How do pricing, wallet payments, invoices, and cancellations work on GoldenLife?" },
    ];
  }
  return [
    { command: "/brief", label: "Full Care Briefing", description: "Visits, wallet, meds & alerts", prompt: "Give me a full account briefing: upcoming appointments, wallet balance, unread notifications, active medications, and latest vitals." },
    { command: "/slots", label: "Find Care & Slots", description: "Compare top specialists & times", prompt: "Search the top-rated providers in my country, compare their prices and reviews in a table, and scan earliest open slots for the top match." },
    { command: "/vitals", label: "Vitals & Log", description: "Latest readings or log new", prompt: "Show my latest recorded health metrics in a table and ask if I'd like to log a new reading." },
    { command: "/meds", label: "Meds & Prescriptions", description: "Active meds, Rx & history", prompt: "Show my active medications, recent prescriptions, and medical history in clean tables." },
    { command: "/video", label: "Next Video Visit", description: "Join room & readiness check", prompt: "Check my next upcoming online video visit and whether it's ready to join." },
    { command: "/wallet", label: "Wallet & Ledger", description: "Balance, transactions & referrals", prompt: "Show my wallet balance, recent transactions, invoices, and referral code." },
    { command: "/waitlist", label: "Waitlist & Saved", description: "Active waitlists & favorites", prompt: "Show my active waitlist entries and saved favorite providers." },
    { command: "/faq", label: "Policies & Notices", description: "Official FAQs & clinic alerts", prompt: "Show the latest GoldenLife announcements and key booking/cancellation FAQs." },
  ];
}

export function exportSessionMarkdown(
  title: string,
  messages: Array<{ role: "user" | "assistant"; content: string }>,
) {
  const safeTitle = (title || "GoldenLife-Care-Summary").replace(/[^a-z0-9-_]+/gi, "-").slice(0, 60);
  const dateStr = new Date().toISOString().slice(0, 10);
  const lines = [
    `# GoldenLife Care Station — ${title || "Session Summary"}`,
    `Exported: ${dateStr}`,
    "",
    "---",
    "",
  ];
  for (const m of messages) {
    lines.push(m.role === "user" ? "### Request" : "### Care Station");
    lines.push(m.content.trim());
    lines.push("");
  }
  const blob = new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${safeTitle}-${dateStr}.md`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function stripMarkdownForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\|[-:\s]+\|/g, " ")
    .replace(/[#*_`>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
