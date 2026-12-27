import { useState, useEffect, useRef, useMemo } from "react";
import { useLocation } from "wouter";
import { useTranslation } from "react-i18next";
import {
  Send, Plus, Trash2, AlertCircle, Square, Copy, Check, ArrowRight,
  LayoutGrid, MessageSquareText, Stethoscope, Download, Search,
  Pencil, RotateCcw, ThumbsUp, ThumbsDown, Loader2, Sparkles,
} from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import { useCurrency } from "@/lib/currency";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  AgentActionCardView,
  type AgentActionCard,
  type CardStatus,
  type ConfirmableAgentCard,
} from "@/components/ai/agent-action-card";
import { AgentRichContent } from "@/components/ai/agent-rich-content";
import { ClinicalStationHub } from "@/components/ai/clinical-station-hub";
import { exportSessionMarkdown, getSlashCommands } from "@/components/ai/station-utils";

interface ConvSummary {
  id: number;
  title: string;
  createdAt: string;
}

interface ConsoleMsg {
  id: string;
  role: "user" | "assistant";
  content: string;
  streaming?: boolean;
  isError?: boolean;
  actions?: AgentActionCard[];
  followUps?: string[];
  feedback?: "up" | "down";
}

function OpsCoordinatorAvatar({ size = "md" }: { size?: "sm" | "md" }) {
  const [failed, setFailed] = useState(false);
  const cls = size === "sm" ? "h-7 w-7 rounded-lg" : "h-9 w-9 rounded-lg";
  const ring = size === "sm" ? "ring-1 ring-teal-200 dark:ring-teal-900/70" : "ring-1 ring-white/25";
  if (failed) {
    return (
      <div
        className={`${cls} ${ring} ${
          size === "sm"
            ? "bg-teal-50 dark:bg-teal-950/70 text-teal-700 dark:text-teal-300"
            : "bg-teal-600/80 text-white"
        } grid place-items-center shrink-0`}
      >
        <Stethoscope className={size === "sm" ? "h-3.5 w-3.5" : "h-4 w-4"} />
      </div>
    );
  }
  return (
    <img
      src="/clinical-assistant/portrait.jpg"
      alt="GoldenLife operations coordinator"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${cls} ${ring} object-cover object-top shrink-0 bg-teal-950`}
    />
  );
}

export function AdminAgentConsole() {
  const { t, i18n } = useTranslation();
  const { code: activeCurrency } = useCurrency();
  const { toast } = useToast();
  const [, navigate] = useLocation();
  const isRtl = i18n.language?.split("-")[0] === "fa";
  const currentLang = i18n.language?.split("-")[0] || "en";

  const [view, setView] = useState<"board" | "assistant">("board");
  const [conversations, setConversations] = useState<ConvSummary[]>([]);
  const [sessionSearch, setSessionSearch] = useState("");
  const [editingConvId, setEditingConvId] = useState<number | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const [activeId, setActiveId] = useState<number | null>(null);
  const [messages, setMessages] = useState<ConsoleMsg[]>([]);
  const [cardStates, setCardStates] = useState<Record<string, CardStatus>>({});
  const [input, setInput] = useState("");
  const [slashIndex, setSlashIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const slashCommands = useMemo(() => getSlashCommands("admin"), []);
  const slashMatches = useMemo(() => {
    if (!input.startsWith("/")) return [];
    const term = input.slice(1).trim().toLowerCase();
    return slashCommands.filter(
      (c) =>
        !term ||
        c.command.toLowerCase().includes(term) ||
        c.label.toLowerCase().includes(term),
    );
  }, [input, slashCommands]);

  const filteredConversations = useMemo(() => {
    const q = sessionSearch.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter((c) => c.title.toLowerCase().includes(q));
  }, [conversations, sessionSearch]);

  useEffect(() => setSlashIndex(0), [input]);

  const workflows = [
    {
      index: "01",
      key: "triage",
      label: "Full cross-queue triage sweep",
      desc: "All 7 pending queues, oldest items, and recent error events in parallel.",
      prompt: "Run a full cross-queue triage sweep covering pending documents, providers, services, payouts, disputes, tickets, reviews, and recent error events. Present a clear summary table and prioritize what I should act on first.",
    },
    {
      index: "02",
      key: "finance",
      label: "30-day revenue & payouts",
      desc: "Financial report combined with pending payout volume.",
      prompt: "Generate a 30-day financial summary report and list pending provider payout requests.",
    },
    {
      index: "03",
      key: "verification",
      label: "Documents & applications",
      desc: "Pending provider docs and onboarding applications ready for review.",
      prompt: "List pending provider documents and provider applications awaiting approval with IDs and dates.",
    },
    {
      index: "04",
      key: "risk",
      label: "Disputes, tickets & bugs",
      desc: "Open disputes, support tickets, and newest bug reports.",
      prompt: "List all open disputes, open support tickets, and the newest open bug reports in structured tables.",
    },
    {
      index: "05",
      key: "services",
      label: "Service & review moderation",
      desc: "Pending service edit requests and member reviews.",
      prompt: "List pending service requests and pending member reviews awaiting moderation.",
    },
    {
      index: "06",
      key: "audit",
      label: "System health & audit trail",
      desc: "Recent warning/error events and latest 12 audit log entries.",
      prompt: "Inspect recent system health warning/error events and show the latest 12 audit log entries.",
    },
  ];

  async function refreshConversations() {
    const r = await fetch("/api/conversations", { credentials: "include" });
    if (r.ok) {
      const data = await r.json();
      setConversations(Array.isArray(data) ? data : []);
    }
  }

  async function loadConversation(id: number) {
    abortRef.current?.abort();
    setBusy(false);
    setActiveId(id);
    setView("assistant");
    const r = await fetch(`/api/conversations/${id}`, { credentials: "include" });
    if (r.ok) {
      const data = await r.json();
      const loaded: ConsoleMsg[] = (data.messages || []).map((m: any) => ({
        id: String(m.id),
        role: m.role === "user" ? "user" : "assistant",
        content: m.content,
        actions: Array.isArray(m.actions) ? m.actions : [],
      }));
      setMessages(loaded);
    }
  }

  async function saveRename(id: number) {
    const title = editingTitle.trim();
    if (!title) {
      setEditingConvId(null);
      return;
    }
    try {
      const res = await fetch(`/api/conversations/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ title }),
      });
      if (res.ok) {
        setConversations((prev) => prev.map((c) => (c.id === id ? { ...c, title } : c)));
      }
    } finally {
      setEditingConvId(null);
    }
  }

  function createNewConversation() {
    abortRef.current?.abort();
    setBusy(false);
    setActiveId(null);
    setMessages([]);
    setCardStates({});
    setView("board");
  }

  async function deleteConversation(id: number) {
    await fetch(`/api/conversations/${id}`, { method: "DELETE", credentials: "include" });
    if (activeId === id) {
      setActiveId(null);
      setMessages([]);
    }
    refreshConversations();
  }

  useEffect(() => {
    refreshConversations();
  }, []);

  useEffect(() => {
    if (view === "assistant") {
      bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [messages, busy, view]);

  async function confirmCard(card: ConfirmableAgentCard) {
    setCardStates((p) => ({ ...p, [card.id]: { status: "submitting" } }));
    const r = await fetch("/api/ai/actions/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ confirmToken: card.confirmToken }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      setCardStates((p) => ({ ...p, [card.id]: { status: "error", message: d?.message || "Failed" } }));
      return;
    }
    setCardStates((p) => ({ ...p, [card.id]: { status: "done", message: d?.message || "Completed" } }));
    toast({ title: t("ai_chat.agent_action_done", "Action completed"), description: d?.message || "" });
  }

  function stopRun() {
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(false);
    setMessages((m) =>
      m.map((msg) =>
        msg.streaming
          ? {
              ...msg,
              streaming: false,
              content: msg.content || "Stopped.",
            }
          : msg,
      ),
    );
  }

  async function copyMessage(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((p) => (p === id ? null : p)), 1500);
    } catch {
      // Clipboard unavailable
    }
  }

  function retryLastPrompt() {
    if (busy) return;
    const lastUser = [...messages].reverse().find((m) => m.role === "user");
    if (lastUser?.content) send(lastUser.content);
  }

  function handleExport() {
    if (messages.length === 0) return;
    const title = conversations.find((c) => c.id === activeId)?.title || "Operations-Report";
    exportSessionMarkdown(title, messages);
    toast({ title: "Report exported", description: "Downloaded Markdown report." });
  }

  async function send(text: string) {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    setInput("");
    setView("assistant");
    setBusy(true);

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const userMsg: ConsoleMsg = { id: `u-${Date.now()}`, role: "user", content: trimmed };
    const placeholderId = `a-${Date.now()}`;
    const placeholder: ConsoleMsg = { id: placeholderId, role: "assistant", content: "", streaming: true };
    setMessages((m) => [...m, userMsg, placeholder]);

    let receivedExplicitError = false;
    try {
      let convId = activeId;
      if (!convId) {
        const res = await apiRequest("POST", "/api/conversations", { title: trimmed.slice(0, 60) });
        const created: any = await res.json();
        convId = created.id;
        setActiveId(convId);
        refreshConversations();
      }
      const resp = await fetch(`/api/conversations/${convId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ content: trimmed, lang: currentLang, currency: activeCurrency }),
        signal: controller.signal,
      });
      if (!resp.ok || !resp.body) throw new Error(`HTTP ${resp.status}`);
      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      let acc = "";
      let actions: AgentActionCard[] = [];
      let followUps: string[] = [];

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const parts = buf.split("\n\n");
        buf = parts.pop() || "";
        for (const part of parts) {
          const line = part.trim();
          if (!line.startsWith("data:")) continue;
          let evt: any;
          try { evt = JSON.parse(line.slice(5).trim()); } catch { continue; }
          if (evt.error) {
            receivedExplicitError = true;
            throw new Error(String(evt.error));
          }
          if (Array.isArray(evt.actions)) {
            actions = evt.actions;
            setMessages((m) => m.map((msg) => (msg.id === placeholderId ? { ...msg, actions } : msg)));
          }
          if (Array.isArray(evt.followUps)) followUps = evt.followUps;
          if (evt.content) {
            acc += evt.content;
            setMessages((m) => m.map((msg) => (msg.id === placeholderId ? { ...msg, content: acc } : msg)));
          }
        }
      }
      setMessages((m) =>
        m.map((msg) =>
          msg.id === placeholderId ? { ...msg, content: acc || "Done.", streaming: false, actions, followUps } : msg,
        ),
      );
    } catch (e: any) {
      if (e?.name === "AbortError") return;
      setMessages((m) =>
        m.map((msg) =>
          msg.id === placeholderId
            ? { ...msg, content: receivedExplicitError ? e?.message : t("ai_chat.error_message", "Request failed."), streaming: false, isError: true }
            : msg,
        ),
      );
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setBusy(false);
    }
  }

  const lastMsg = messages.length > 0 ? messages[messages.length - 1] : null;

  return (
    <div
      dir={isRtl ? "rtl" : "ltr"}
      className="grid grid-cols-1 lg:grid-cols-[270px,1fr] gap-4 h-[calc(100dvh-11rem)] min-h-[580px]"
      data-testid="admin-agent-console"
    >
      {/* Left sidebar: Sessions with Search + Rename */}
      <aside className="hidden lg:flex flex-col rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden">
        <div className="px-3.5 py-3 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">Sessions</span>
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2.5 text-[11px] rounded-lg"
              onClick={createNewConversation}
              data-testid="button-agent-new-session"
            >
              <Plus className="h-3 w-3 me-1" />
              New
            </Button>
          </div>
          <div className="relative">
            <Search className="h-3 w-3 text-slate-400 absolute start-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={sessionSearch}
              onChange={(e) => setSessionSearch(e.target.value)}
              placeholder="Filter sessions…"
              className="w-full h-7 ps-7 pe-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 text-[11.5px] focus:outline-none focus:border-teal-600"
            />
          </div>
        </div>
        <ScrollArea className="flex-1 p-2">
          <div className="space-y-0.5">
            {filteredConversations.length === 0 && (
              <p className="text-xs text-slate-400 p-4 text-center">
                {sessionSearch ? "No matches" : "No saved sessions yet"}
              </p>
            )}
            {filteredConversations.map((c) => (
              <div
                key={c.id}
                className={`group flex items-center justify-between gap-1 rounded-lg px-2.5 py-2 text-xs cursor-pointer transition-colors ${
                  activeId === c.id
                    ? "bg-teal-50 dark:bg-teal-950/40 text-teal-900 dark:text-teal-200 font-medium"
                    : "text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-900"
                }`}
                onClick={() => editingConvId !== c.id && loadConversation(c.id)}
              >
                {editingConvId === c.id ? (
                  <input
                    autoFocus
                    value={editingTitle}
                    onChange={(e) => setEditingTitle(e.target.value)}
                    onBlur={() => saveRename(c.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") saveRename(c.id);
                      if (e.key === "Escape") setEditingConvId(null);
                    }}
                    onClick={(e) => e.stopPropagation()}
                    className="flex-1 h-6 rounded border border-teal-500 bg-white dark:bg-slate-900 px-1.5 text-xs focus:outline-none"
                  />
                ) : (
                  <span className="truncate flex-1">{c.title}</span>
                )}
                <div className="flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditingConvId(c.id);
                      setEditingTitle(c.title);
                    }}
                    className="opacity-0 group-hover:opacity-100 text-slate-400 hover:text-teal-700 p-0.5"
                    aria-label="Rename session"
                  >
                    <Pencil className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      deleteConversation(c.id);
                    }}
                    className="opacity-0 group-hover:opacity-100 text-slate-400 hover:text-rose-600 p-0.5"
                    aria-label="Delete session"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </ScrollArea>
      </aside>

      {/* Main Hospital Operations Station */}
      <div className="flex flex-col rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden">
        <div className="px-5 py-3.5 bg-teal-900 dark:bg-slate-950 text-white border-b border-teal-800/80 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <OpsCoordinatorAvatar />
            <div className="min-w-0">
              <div className="text-sm font-semibold tracking-tight truncate">
                GoldenLife Operations Station
              </div>
              <div className="flex items-center gap-1.5 text-[11px] text-teal-100/80 dark:text-slate-400 mt-0.5 truncate">
                <span>Live clinical queues & operations coordination</span>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {messages.length > 0 && (
              <Button
                size="sm"
                variant="ghost"
                onClick={handleExport}
                className="h-8 px-2.5 text-xs text-teal-100 hover:text-white hover:bg-white/10 rounded-lg"
                data-testid="button-admin-export"
              >
                <Download className="h-3.5 w-3.5 me-1" />
                Export
              </Button>
            )}
            <Button
              size="sm"
              variant="secondary"
              className="lg:hidden h-8 text-xs shrink-0 rounded-lg"
              onClick={createNewConversation}
            >
              <Plus className="h-3.5 w-3.5 me-1" />
              New
            </Button>
          </div>
        </div>

        {/* Segmented Mode Bar */}
        <div className="shrink-0 bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800 px-5 py-2">
          <div className="max-w-xs grid grid-cols-2 gap-1 rounded-lg bg-slate-200/70 dark:bg-slate-950 p-1">
            <button
              type="button"
              onClick={() => setView("board")}
              className={`h-7 rounded-md text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors ${
                view === "board"
                  ? "bg-white dark:bg-slate-800 text-teal-800 dark:text-teal-300 shadow-sm"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
              }`}
              data-testid="tab-admin-board"
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              <span>Operations Board</span>
            </button>
            <button
              type="button"
              onClick={() => setView("assistant")}
              className={`h-7 rounded-md text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors ${
                view === "assistant"
                  ? "bg-white dark:bg-slate-800 text-teal-800 dark:text-teal-300 shadow-sm"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
              }`}
              data-testid="tab-admin-assistant"
            >
              <MessageSquareText className="h-3.5 w-3.5" />
              <span>Assistant</span>
            </button>
          </div>
        </div>

        <ScrollArea className="flex-1 px-5 py-5">
          {view === "board" ? (
            <div className="max-w-3xl mx-auto space-y-6">
              <ClinicalStationHub
                isAuthenticated
                role="admin"
                lang={currentLang}
                currency={activeCurrency}
                isRtl={isRtl}
                expanded
                onRunPrompt={(prompt) => send(prompt)}
              />

              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-slate-600 dark:text-slate-400 px-1">
                  Additional automated workflows
                </h3>
                <div className="divide-y divide-slate-200 dark:divide-slate-800 border-t border-b border-slate-200 dark:border-slate-800">
                  {workflows.slice(2).map((wf) => (
                    <button
                      key={wf.key}
                      type="button"
                      onClick={() => send(wf.prompt)}
                      className="w-full group flex items-start justify-between gap-3 py-2.5 px-2 -mx-2 rounded-lg text-start hover:bg-teal-50/40 dark:hover:bg-teal-950/20 transition-colors"
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <span className="font-mono text-[11px] font-medium text-slate-400 pt-0.5 tabular-nums shrink-0">
                          {wf.index}.
                        </span>
                        <div className="min-w-0">
                          <div className="text-[12.5px] font-medium text-slate-900 dark:text-slate-100 group-hover:text-teal-700 dark:group-hover:text-teal-300 transition-colors">
                            {wf.label}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{wf.desc}</div>
                        </div>
                      </div>
                      <ArrowRight
                        className={`h-3.5 w-3.5 text-slate-300 dark:text-slate-600 group-hover:text-teal-600 shrink-0 mt-1 transition-colors ${
                          isRtl ? "rotate-180" : ""
                        }`}
                      />
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="max-w-3xl mx-auto space-y-5">
              {messages.length === 0 && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-6 text-center space-y-2">
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Operations Assistant ready
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                    Type <span className="font-mono text-teal-700 dark:text-teal-400">/</span> for slash commands or pick a mission from the Operations Board.
                  </p>
                </div>
              )}

              {messages.map((m) => (
                <div key={m.id} className="space-y-2">
                  {m.role === "user" ? (
                    <div className="flex justify-end">
                      <div className="max-w-[80%] rounded-xl rounded-se-sm bg-teal-800 dark:bg-teal-700 text-white px-3.5 py-2 text-[13.5px] leading-relaxed whitespace-pre-line">
                        {m.content}
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-start gap-2.5">
                      <div className="mt-0.5 shrink-0">
                        <OpsCoordinatorAvatar size="sm" />
                      </div>
                      <div className="min-w-0 flex-1 space-y-2.5">
                        {m.isError ? (
                          <div className="rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-200 flex items-center justify-between gap-2">
                            <span className="flex items-start gap-2">
                              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                              <span>{m.content}</span>
                            </span>
                            <button
                              type="button"
                              onClick={retryLastPrompt}
                              className="inline-flex items-center gap-1 shrink-0 font-medium underline"
                            >
                              <RotateCcw className="h-3 w-3" />
                              Retry
                            </button>
                          </div>
                        ) : m.streaming && !m.content ? (
                          <div className="rounded-xl border border-teal-200/70 dark:border-teal-900/50 bg-white dark:bg-slate-900/60 px-4 py-3 shadow-xs flex items-center gap-2.5">
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-teal-600 dark:text-teal-400 shrink-0" />
                            <span className="text-xs text-slate-600 dark:text-slate-300">
                              Checking live queues and preparing your update…
                            </span>
                          </div>
                        ) : m.content ? (
                          <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900/65 shadow-xs p-4 space-y-2.5">
                            <div className="pb-1.5 border-b border-slate-100 dark:border-slate-800/80 text-[11px] font-semibold text-teal-800 dark:text-teal-300 tracking-tight">
                              GoldenLife Operations Coordinator
                            </div>
                            <AgentRichContent text={m.content} isRtl={isRtl} />
                            {!m.streaming && (
                              <div className="flex items-center justify-end gap-3 text-[11px] text-slate-400 pt-2 border-t border-slate-100 dark:border-slate-800/80">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setMessages((prev) =>
                                      prev.map((x) =>
                                        x.id === m.id ? { ...x, feedback: x.feedback === "up" ? undefined : "up" } : x,
                                      ),
                                    )
                                  }
                                  className={m.feedback === "up" ? "text-teal-700 dark:text-teal-400" : "hover:text-teal-700"}
                                  title="Helpful"
                                >
                                  <ThumbsUp className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setMessages((prev) =>
                                      prev.map((x) =>
                                        x.id === m.id ? { ...x, feedback: x.feedback === "down" ? undefined : "down" } : x,
                                      ),
                                    )
                                  }
                                  className={m.feedback === "down" ? "text-rose-600" : "hover:text-rose-600"}
                                  title="Needs improvement"
                                >
                                  <ThumbsDown className="h-3.5 w-3.5" />
                                </button>
                                {lastMsg?.id === m.id && (
                                  <button
                                    type="button"
                                    onClick={retryLastPrompt}
                                    className="hover:text-teal-700 dark:hover:text-teal-300"
                                    title="Regenerate"
                                  >
                                    <RotateCcw className="h-3.5 w-3.5" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => copyMessage(m.id, m.content)}
                                  className="inline-flex items-center gap-1 hover:text-teal-700 dark:hover:text-teal-300 transition-colors"
                                >
                                  {copiedId === m.id ? <Check className="h-3.5 w-3.5 text-teal-600" /> : <Copy className="h-3.5 w-3.5" />}
                                  {copiedId === m.id ? "Copied" : "Copy"}
                                </button>
                              </div>
                            )}
                          </div>
                        ) : null}

                        {m.actions && m.actions.length > 0 && (
                          <div className="max-w-lg space-y-2">
                            {m.actions.map((card) => (
                              <AgentActionCardView
                                key={card.id}
                                card={card}
                                state={cardStates[card.id]}
                                isRtl={isRtl}
                                t={t}
                                onCheckout={(u) => navigate(u)}
                                onConfirm={confirmCard}
                                onDismiss={(id) => setCardStates((p) => ({ ...p, [id]: { status: "dismissed" } }))}
                              />
                            ))}
                          </div>
                        )}

                        {!m.streaming && lastMsg?.id === m.id && m.followUps && m.followUps.length > 0 && (
                          <div className="pt-1 space-y-1.5 max-w-lg">
                            <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                              <Sparkles className="h-3 w-3 text-teal-600 dark:text-teal-400" />
                              <span>Suggested next steps</span>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                              {m.followUps.map((fu) => (
                                <button
                                  key={fu}
                                  type="button"
                                  disabled={busy}
                                  onClick={() => send(fu)}
                                  className="group w-full flex items-center justify-between gap-2 text-[12px] font-medium text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-800 hover:border-teal-400 dark:hover:border-teal-700 hover:bg-teal-50/60 dark:hover:bg-teal-950/40 bg-white dark:bg-slate-900/70 rounded-xl px-3 py-2 transition-colors text-start"
                                >
                                  <span className="truncate">{fu}</span>
                                  <ArrowRight
                                    className={`h-3.5 w-3.5 text-slate-300 dark:text-slate-600 group-hover:text-teal-600 dark:group-hover:text-teal-400 shrink-0 transition-colors ${
                                      isRtl ? "rotate-180" : ""
                                    }`}
                                  />
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              ))}
              <div ref={bottomRef} />
            </div>
          )}
        </ScrollArea>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (slashMatches.length > 0 && input.startsWith("/")) {
              send(slashMatches[slashIndex]?.prompt || slashMatches[0].prompt);
              return;
            }
            send(input);
          }}
          className="relative p-3.5 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950"
        >
          {slashMatches.length > 0 && input.startsWith("/") && (
            <div className="absolute bottom-full start-3.5 end-3.5 mb-1.5 max-w-3xl mx-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-lg overflow-hidden z-10">
              {slashMatches.map((cmd, idx) => (
                <button
                  key={cmd.command}
                  type="button"
                  onClick={() => send(cmd.prompt)}
                  className={`w-full px-3.5 py-2 flex items-center justify-between gap-2 text-start text-xs transition-colors ${
                    idx === slashIndex
                      ? "bg-teal-50 dark:bg-teal-950/60 text-teal-900 dark:text-teal-100"
                      : "text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                  }`}
                >
                  <div>
                    <span className="font-mono font-semibold text-teal-700 dark:text-teal-400">
                      {cmd.command}
                    </span>
                    <span className="ms-2 font-medium">{cmd.label}</span>
                  </div>
                  <span className="text-[11px] text-slate-400">{cmd.description}</span>
                </button>
              ))}
            </div>
          )}

          <div className="max-w-3xl mx-auto flex items-end gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 px-3 py-2 focus-within:border-teal-600/70 dark:focus-within:border-teal-500/70 transition-colors">
            <textarea
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (slashMatches.length > 0 && input.startsWith("/")) {
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setSlashIndex((i) => (i + 1) % slashMatches.length);
                    return;
                  }
                  if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setSlashIndex((i) => (i - 1 + slashMatches.length) % slashMatches.length);
                    return;
                  }
                  if (e.key === "Escape") {
                    e.preventDefault();
                    setInput("");
                    return;
                  }
                }
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  if (slashMatches.length > 0 && input.startsWith("/")) {
                    send(slashMatches[slashIndex]?.prompt || slashMatches[0].prompt);
                  } else {
                    send(input);
                  }
                }
              }}
              placeholder="Type / for commands, or run triage, approvals, refunds, growth reports…"
              disabled={busy}
              className={`flex-1 resize-none bg-transparent text-[13.5px] leading-snug text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none max-h-28 py-0.5 ${
                isRtl ? "text-right" : ""
              }`}
              data-testid="input-admin-agent"
            />
            {busy ? (
              <button
                type="button"
                onClick={stopRun}
                title="Stop task"
                className="h-8 w-8 shrink-0 grid place-items-center rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900"
              >
                <Square className="h-3 w-3 fill-current" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={!input.trim()}
                className="h-8 px-3 shrink-0 inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:bg-slate-200 dark:disabled:bg-slate-800 text-white disabled:text-slate-400 text-xs font-medium transition-colors"
                data-testid="button-admin-agent-send"
              >
                <span>Run</span>
                <Send className={`h-3 w-3 ${isRtl ? "rotate-180" : ""}`} />
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
