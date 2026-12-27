import { useState, useRef, useEffect, useMemo } from "react";
import { useLocation } from "wouter";
import { motion, AnimatePresence } from "framer-motion";
import {
  Send, X, User as UserIcon, Headphones, RefreshCcw, ArrowRight,
  AlertCircle, Maximize2, Minimize2, Square, Copy, Check,
  History, Plus, Trash2, Mic, MicOff, Stethoscope, LayoutGrid, MessageSquareText,
  Volume2, VolumeX, RotateCcw, ThumbsUp, ThumbsDown, Download, Search, Pencil,
  Loader2, Sparkles,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/lib/auth";
import { useCurrency } from "@/lib/currency";
import { useToast } from "@/hooks/use-toast";
import { showErrorModal } from "@/components/error-modal";
import { apiRequest } from "@/lib/queryClient";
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
import {
  exportSessionMarkdown,
  getSlashCommands,
  stripMarkdownForSpeech,
} from "@/components/ai/station-utils";

type Msg = {
  id: string;
  role: "assistant" | "user";
  content: string;
  escalate?: boolean;
  streaming?: boolean;
  isError?: boolean;
  actions?: AgentActionCard[];
  followUps?: string[];
  feedback?: "up" | "down";
};

type ConvSummary = {
  id: number;
  title: string;
  createdAt?: string;
};

type StationView = "hub" | "assistant" | "history";

const REDIRECT_TOKEN = "[REDIRECT_SUPPORT]";

function uid() {
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

function stripRedirectPrefix(text: string): { clean: string; hasToken: boolean; hidingPartial: boolean } {
  if (text.startsWith(REDIRECT_TOKEN)) {
    return {
      clean: text.slice(REDIRECT_TOKEN.length).trim(),
      hasToken: true,
      hidingPartial: false,
    };
  }
  if (text.length > 0 && text.length < REDIRECT_TOKEN.length && REDIRECT_TOKEN.startsWith(text)) {
    return { clean: "", hasToken: false, hidingPartial: true };
  }
  return { clean: text, hasToken: false, hidingPartial: false };
}

function HeaderPortrait({ size = "md" }: { size?: "sm" | "md" }) {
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
      alt="GoldenLife care coordinator"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${cls} ${ring} object-cover object-top shrink-0 bg-teal-950`}
    />
  );
}

export function AIChatBox() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const { code: activeCurrency } = useCurrency();
  const { toast } = useToast();
  const [location, navigate] = useLocation();
  const hideFloatingLauncher =
    location.startsWith("/messages") ||
    location.startsWith("/join-video") ||
    location.startsWith("/login") ||
    location.startsWith("/register") ||
    location.startsWith("/verify-email") ||
    location.startsWith("/forgot-password");

  const [isOpen, setIsOpen] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const [activeView, setActiveView] = useState<StationView>("hub");
  const [conversations, setConversations] = useState<ConvSummary[]>([]);
  const [conversationId, setConversationId] = useState<number | null>(null);
  const [historyLoadedFor, setHistoryLoadedFor] = useState<string | null>(null);
  const [historySearch, setHistorySearch] = useState("");
  const [editingConvId, setEditingConvId] = useState<number | null>(null);
  const [editingTitle, setEditingTitle] = useState("");

  const [input, setInput] = useState("");
  const [slashIndex, setSlashIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [escalating, setEscalating] = useState(false);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [cardStates, setCardStates] = useState<Record<string, CardStatus>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [speakingId, setSpeakingId] = useState<string | null>(null);

  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const recognitionRef = useRef<any>(null);

  const isRtl = i18n.language?.split("-")[0] === "fa";
  const currentLang = i18n.language?.split("-")[0] || "en";
  const roleLower = String(user?.role || "").toLowerCase();
  const isAdmin = ["admin", "global_admin", "country_admin"].includes(roleLower);
  const isProvider = !isAdmin && roleLower === "provider";
  const stationRole: "admin" | "provider" | "patient" | "guest" = !user
    ? "guest"
    : isAdmin
      ? "admin"
      : isProvider
        ? "provider"
        : "patient";

  const speechSupported =
    typeof window !== "undefined" &&
    Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
  const ttsSupported =
    typeof window !== "undefined" && typeof window.speechSynthesis !== "undefined";

  const slashCommands = useMemo(() => getSlashCommands(stationRole), [stationRole]);
  const slashMatches = useMemo(() => {
    if (!input.startsWith("/")) return [];
    const term = input.slice(1).trim().toLowerCase();
    return slashCommands.filter(
      (c) =>
        !term ||
        c.command.toLowerCase().includes(term) ||
        c.label.toLowerCase().includes(term) ||
        c.description.toLowerCase().includes(term),
    );
  }, [input, slashCommands]);

  const filteredConversations = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter((c) => c.title.toLowerCase().includes(q));
  }, [conversations, historySearch]);

  useEffect(() => {
    setSlashIndex(0);
  }, [input]);

  // Global Cmd/Ctrl + K toggle and Escape to close
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        if (hideFloatingLauncher && !isOpen) return;
        e.preventDefault();
        setIsOpen((prev) => {
          const next = !prev;
          if (next) window.setTimeout(() => inputRef.current?.focus(), 120);
          return next;
        });
      } else if (e.key === "Escape" && isOpen && !input.startsWith("/")) {
        setIsOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, hideFloatingLauncher, input]);

  useEffect(() => {
    if (activeView === "assistant") {
      bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [messages, busy, isOpen, activeView]);

  useEffect(() => {
    return () => {
      if (ttsSupported) window.speechSynthesis.cancel();
    };
  }, [ttsSupported]);

  // Status probe intentionally does not store or display any vendor/model information.

  async function refreshConversations() {
    if (!user?.id) return [];
    try {
      const r = await fetch("/api/conversations", { credentials: "include" });
      if (!r.ok) return [];
      const data = await r.json();
      const list = Array.isArray(data) ? data : [];
      setConversations(list);
      return list;
    } catch {
      return [];
    }
  }

  async function loadConversation(id: number) {
    abortRef.current?.abort();
    setBusy(false);
    setCardStates({});
    try {
      const detail = await fetch(`/api/conversations/${id}`, { credentials: "include" });
      if (!detail.ok) return;
      const data = await detail.json();
      const restored: Msg[] = (data.messages || []).map((m: any) => ({
        id: String(m.id),
        role: m.role === "user" ? "user" : "assistant",
        content: m.content,
        actions: Array.isArray(m.actions) ? m.actions : [],
      }));
      setConversationId(id);
      setMessages(restored);
      setActiveView("assistant");
    } catch {
      // Ignore transient load error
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

  async function deleteConversation(id: number) {
    await fetch(`/api/conversations/${id}`, { method: "DELETE", credentials: "include" }).catch(() => {});
    if (conversationId === id) {
      setConversationId(null);
      setMessages([]);
      setCardStates({});
    }
    refreshConversations();
  }

  useEffect(() => {
    if (!isOpen || !user?.id || historyLoadedFor === user.id) return;
    let cancelled = false;
    refreshConversations().finally(() => {
      if (!cancelled) setHistoryLoadedFor(user.id);
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen, user?.id, historyLoadedFor]);

  useEffect(() => {
    abortRef.current?.abort();
    if (ttsSupported) window.speechSynthesis.cancel();
    setSpeakingId(null);
    setConversationId(null);
    setConversations([]);
    setMessages([]);
    setCardStates({});
    setHistoryLoadedFor(null);
    setActiveView("hub");
  }, [user?.id, ttsSupported]);

  useEffect(() => {
    const handler = () => setIsOpen(true);
    const closeHandler = () => setIsOpen(false);
    window.addEventListener("open-ai-chat", handler);
    window.addEventListener("open-chat", closeHandler);
    return () => {
      window.removeEventListener("open-ai-chat", handler);
      window.removeEventListener("open-chat", closeHandler);
    };
  }, []);

  async function ensureConversation(seedTitle: string): Promise<number> {
    if (conversationId) return conversationId;
    const title = seedTitle.trim().slice(0, 60) || "GoldenLife Care Station";
    const res = await apiRequest("POST", "/api/conversations", { title });
    const data: any = await res.json();
    setConversationId(data.id);
    refreshConversations();
    return data.id;
  }

  function resetChat(goToHub = false) {
    abortRef.current?.abort();
    if (ttsSupported) window.speechSynthesis.cancel();
    setSpeakingId(null);
    setMessages([]);
    setCardStates({});
    setConversationId(null);
    setInput("");
    setBusy(false);
    setActiveView(goToHub ? "hub" : "assistant");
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

  function toggleVoiceInput() {
    if (!speechSupported) return;
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    const rec = new SR();
    rec.lang = currentLang === "fa" ? "fa-IR" : currentLang === "hu" ? "hu-HU" : "en-US";
    rec.interimResults = true;
    rec.continuous = false;
    rec.onresult = (event: any) => {
      const transcript = Array.from(event.results)
        .map((r: any) => r[0]?.transcript || "")
        .join("");
      setInput(transcript);
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    try {
      rec.start();
    } catch {
      setListening(false);
    }
  }

  function toggleSpeak(id: string, rawText: string) {
    if (!ttsSupported) return;
    if (speakingId === id) {
      window.speechSynthesis.cancel();
      setSpeakingId(null);
      return;
    }
    window.speechSynthesis.cancel();
    const clean = stripMarkdownForSpeech(rawText);
    if (!clean) return;
    const utt = new SpeechSynthesisUtterance(clean);
    utt.lang = currentLang === "fa" ? "fa-IR" : currentLang === "hu" ? "hu-HU" : "en-US";
    utt.onend = () => setSpeakingId((prev) => (prev === id ? null : prev));
    utt.onerror = () => setSpeakingId((prev) => (prev === id ? null : prev));
    setSpeakingId(id);
    window.speechSynthesis.speak(utt);
  }

  async function copyMessage(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500);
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
    const activeTitle = conversations.find((c) => c.id === conversationId)?.title || "Care-Session";
    exportSessionMarkdown(activeTitle, messages);
    toast({ title: "Summary exported", description: "Downloaded Markdown summary." });
  }

  async function confirmActionCard(card: ConfirmableAgentCard) {
    if (card.expiresAt && card.expiresAt <= Date.now()) {
      setCardStates((prev) => ({
        ...prev,
        [card.id]: { status: "error", message: t("ai_chat.agent_expired") },
      }));
      return;
    }
    setCardStates((prev) => ({ ...prev, [card.id]: { status: "submitting" } }));
    try {
      const resp = await fetch("/api/ai/actions/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ confirmToken: card.confirmToken }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setCardStates((prev) => ({
          ...prev,
          [card.id]: { status: "error", message: data?.message || t("ai_chat.agent_action_failed") },
        }));
        return;
      }
      setCardStates((prev) => ({
        ...prev,
        [card.id]: { status: "done", message: data?.message || t("ai_chat.agent_action_done") },
      }));
      toast({
        title: t("ai_chat.agent_action_done"),
        description: data?.message || "",
      });
    } catch (e: any) {
      setCardStates((prev) => ({
        ...prev,
        [card.id]: { status: "error", message: e?.message || t("ai_chat.agent_action_failed") },
      }));
    }
  }

  function dismissActionCard(cardId: string) {
    setCardStates((prev) => ({ ...prev, [cardId]: { status: "dismissed" } }));
  }

  function openCheckoutCard(checkoutUrl: string) {
    navigate(checkoutUrl);
    if (typeof window !== "undefined" && window.innerWidth < 768) {
      setIsOpen(false);
    }
  }

  async function send(text: string) {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    setInput("");
    setActiveView("assistant");

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const userMsg: Msg = { id: uid(), role: "user", content: trimmed };
    const placeholder: Msg = { id: uid(), role: "assistant", content: "", streaming: true };
    setMessages((m) => [...m, userMsg, placeholder]);
    setBusy(true);

    let receivedExplicitError = false;
    try {
      if (!user) {
        const resp = await fetch("/api/ai/quick-reply", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ content: trimmed, lang: currentLang }),
          signal: controller.signal,
        });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const data = (await resp.json()) as { content?: string; escalate?: boolean };
        setMessages((m) =>
          m.map((msg) =>
            msg.id === placeholder.id
              ? { ...msg, content: data.content || t("ai_chat.empty_reply"), streaming: false, escalate: !!data.escalate }
              : msg,
          ),
        );
        return;
      }

      const convId = await ensureConversation(trimmed);
      const resp = await fetch(`/api/conversations/${convId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ content: trimmed, lang: currentLang, currency: activeCurrency }),
        signal: controller.signal,
      });

      if (!resp.ok || !resp.body) {
        throw new Error(`HTTP ${resp.status}`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let acc = "";
      let escalate = false;
      let actions: AgentActionCard[] = [];
      let followUps: string[] = [];
      let streamError: string | null = null;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split("\n\n");
        buffer = parts.pop() || "";
        for (const part of parts) {
          const line = part.trim();
          if (!line.startsWith("data:")) continue;
          const json = line.slice(5).trim();
          if (!json) continue;
          let evt: any;
          try { evt = JSON.parse(json); } catch { continue; }
          if (evt.error) {
            streamError = String(evt.error);
            receivedExplicitError = true;
            break;
          }
          if (Array.isArray(evt.actions) && evt.actions.length > 0) {
            actions = evt.actions;
            setMessages((m) => m.map((msg) => (msg.id === placeholder.id ? { ...msg, actions } : msg)));
          }
          if (Array.isArray(evt.followUps) && evt.followUps.length > 0) {
            followUps = evt.followUps;
          }
          if (evt.content) {
            acc += evt.content;
            const { clean, hasToken, hidingPartial } = stripRedirectPrefix(acc);
            if (hasToken) escalate = true;
            if (!hidingPartial) {
              setMessages((m) => m.map((msg) => (msg.id === placeholder.id ? { ...msg, content: clean } : msg)));
            }
          }
          if (evt.escalate) escalate = true;
        }
        if (streamError) throw new Error(streamError);
      }

      const finalParsed = stripRedirectPrefix(acc);
      if (finalParsed.hasToken) escalate = true;
      const finalText = finalParsed.clean || (escalate ? t("ai_chat.escalate_default") : t("ai_chat.empty_reply"));

      setMessages((m) =>
        m.map((msg) =>
          msg.id === placeholder.id
            ? { ...msg, content: finalText, streaming: false, escalate, actions, followUps }
            : msg,
        ),
      );
    } catch (e: any) {
      if (e?.name === "AbortError") return;
      const errText = receivedExplicitError && e?.message ? String(e.message) : t("ai_chat.error_message");
      setMessages((m) =>
        m.map((msg) =>
          msg.id === placeholder.id
            ? { ...msg, content: errText, streaming: false, isError: receivedExplicitError, escalate: !receivedExplicitError }
            : msg,
        ),
      );
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setBusy(false);
    }
  }

  async function connectToSupport() {
    if (!user) {
      toast({ title: t("ai_chat.login_required_title"), description: t("ai_chat.login_required_desc") });
      setIsOpen(false);
      navigate("/login");
      return;
    }
    setEscalating(true);
    try {
      await apiRequest("POST", "/api/support/contact", {});
      window.dispatchEvent(new Event("open-chat"));
      setIsOpen(false);
      toast({ title: t("ai_chat.connected_title"), description: t("ai_chat.connected_desc") });
    } catch (e: any) {
      showErrorModal({ title: t("ai_chat.connect_failed"), description: e?.message || "", context: "ai-chat-box.escalate" });
    } finally {
      setEscalating(false);
    }
  }

  const lastMsg = messages.length > 0 ? messages[messages.length - 1] : null;
  const lastAssistantEscalated = lastMsg?.role === "assistant" && !!lastMsg.escalate;
  const roleLabel = isAdmin
    ? "Operations Desk"
    : isProvider
      ? "Practice Coordinator"
      : user
        ? "Patient Concierge"
        : "Guest Station";

  if (!isOpen && hideFloatingLauncher) return null;

  return (
    <div
      dir={isRtl ? "rtl" : "ltr"}
      className={
        isOpen
          ? isExpanded
            ? "fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/45 backdrop-blur-sm p-0 md:p-6"
            : "fixed inset-0 z-[60] md:inset-auto md:bottom-6 md:end-6 md:z-50"
          : "hidden md:block fixed bottom-6 end-6 z-50"
      }
      data-testid="ai-chat-root"
    >
      <AnimatePresence>
        {isOpen && (
          <motion.div
            key="care-station-panel"
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.98 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className={`flex flex-col overflow-hidden bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 shadow-2xl pb-[env(safe-area-inset-bottom)] md:pb-0 ${
              isExpanded
                ? "w-full h-[100dvh] md:w-[min(94vw,64rem)] md:h-[min(89dvh,52rem)] rounded-none md:rounded-2xl"
                : "w-full h-[100dvh] md:mb-3 md:w-[30rem] md:h-[min(85dvh,46rem)] rounded-none md:rounded-2xl"
            }`}
            data-testid="ai-chat-panel"
          >
            {/* Clinical Header */}
            <header className="shrink-0 bg-teal-900 dark:bg-slate-950 text-white border-b border-teal-800/80 dark:border-slate-800 px-4 py-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <HeaderPortrait />
                <div className="min-w-0">
                  <div className="text-sm font-semibold tracking-tight leading-tight truncate">
                    GoldenLife Care Station
                  </div>
                  <div className="flex items-center gap-1.5 text-[11px] text-teal-100/80 dark:text-slate-400 mt-0.5 truncate">
                    <span>{roleLabel}</span>
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-0.5 shrink-0">
                {messages.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={handleExport}
                      title="Export session summary (.md)"
                      className="h-8 w-8 grid place-items-center rounded-lg text-teal-100/80 dark:text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
                      data-testid="button-ai-export"
                    >
                      <Download className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => resetChat(false)}
                      title="New session"
                      className="h-8 w-8 grid place-items-center rounded-lg text-teal-100/80 dark:text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
                      data-testid="button-ai-reset"
                    >
                      <RefreshCcw className="h-3.5 w-3.5" />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setIsExpanded((v) => !v)}
                  title={isExpanded ? "Dock station" : "Expand kiosk view"}
                  className="hidden md:grid h-8 w-8 place-items-center rounded-lg text-teal-100/80 dark:text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
                  data-testid="button-ai-expand"
                >
                  {isExpanded ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  title={t("ai_chat.close", "Close")}
                  className="h-8 w-8 grid place-items-center rounded-lg text-teal-100/80 dark:text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
                  data-testid="button-ai-close"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </header>

            {/* Segmented Mode Bar: Care Hub | Assistant | History */}
            <nav
              aria-label="Care Station views"
              className="shrink-0 bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800 px-3 py-2"
            >
              <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-200/70 dark:bg-slate-950 p-1">
                <button
                  type="button"
                  onClick={() => setActiveView("hub")}
                  className={`h-7 rounded-md text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors ${
                    activeView === "hub"
                      ? "bg-white dark:bg-slate-800 text-teal-800 dark:text-teal-300 shadow-sm"
                      : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
                  }`}
                  data-testid="tab-station-hub"
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                  <span>Care Hub</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveView("assistant")}
                  className={`h-7 rounded-md text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors ${
                    activeView === "assistant"
                      ? "bg-white dark:bg-slate-800 text-teal-800 dark:text-teal-300 shadow-sm"
                      : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
                  }`}
                  data-testid="tab-station-assistant"
                >
                  <MessageSquareText className="h-3.5 w-3.5" />
                  <span>Assistant</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveView("history");
                    if (user) refreshConversations();
                  }}
                  className={`h-7 rounded-md text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors ${
                    activeView === "history"
                      ? "bg-white dark:bg-slate-800 text-teal-800 dark:text-teal-300 shadow-sm"
                      : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
                  }`}
                  data-testid="tab-station-history"
                >
                  <History className="h-3.5 w-3.5" />
                  <span>History</span>
                </button>
              </div>
            </nav>

            {/* Main Viewport */}
            <div className="flex-1 flex flex-col min-w-0 min-h-0">
              <ScrollArea className="flex-1 px-4 py-4">
                {activeView === "hub" && (
                  <ClinicalStationHub
                    isAuthenticated={Boolean(user)}
                    role={stationRole}
                    lang={currentLang}
                    currency={activeCurrency}
                    isRtl={isRtl}
                    expanded={isExpanded}
                    onRunPrompt={(prompt) => send(prompt)}
                    onNavigate={(path) => {
                      navigate(path);
                      setIsOpen(false);
                    }}
                    onSignIn={() => {
                      setIsOpen(false);
                      navigate("/login");
                    }}
                  />
                )}

                {activeView === "history" && (
                  <div className={`space-y-3 ${isExpanded ? "max-w-2xl mx-auto" : ""}`} data-testid="station-history-view">
                    <div className="flex items-center justify-between gap-2 pb-1 border-b border-slate-200 dark:border-slate-800">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          Saved sessions
                        </h3>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Search, rename, resume, or clean up history
                        </p>
                      </div>
                      {user && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => resetChat(false)}
                          className="h-7 px-2.5 text-xs rounded-lg border-slate-200 dark:border-slate-700"
                        >
                          <Plus className="h-3 w-3 me-1" />
                          New
                        </Button>
                      )}
                    </div>
                    {user && conversations.length > 0 && (
                      <div className="relative">
                        <Search className="h-3.5 w-3.5 text-slate-400 absolute start-2.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={historySearch}
                          onChange={(e) => setHistorySearch(e.target.value)}
                          placeholder="Search sessions…"
                          className="w-full h-8 ps-8 pe-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-teal-600"
                        />
                      </div>
                    )}
                    {!user ? (
                      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-6 text-center space-y-2">
                        <p className="text-xs text-slate-600 dark:text-slate-400">
                          Sign in to save and revisit your care coordination history.
                        </p>
                        <Button
                          size="sm"
                          onClick={() => {
                            setIsOpen(false);
                            navigate("/login");
                          }}
                          className="h-8 text-xs bg-teal-700 hover:bg-teal-800 text-white rounded-lg"
                        >
                          Sign in
                        </Button>
                      </div>
                    ) : filteredConversations.length === 0 ? (
                      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                        {historySearch ? "No matching sessions." : "No saved sessions yet. Choose a card in Care Hub or ask a question below."}
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden bg-white dark:bg-slate-950">
                        {filteredConversations.map((c) => (
                          <div
                            key={c.id}
                            onClick={() => editingConvId !== c.id && loadConversation(c.id)}
                            className={`group flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs cursor-pointer transition-colors ${
                              conversationId === c.id
                                ? "bg-teal-50/70 dark:bg-teal-950/35 text-teal-900 dark:text-teal-200 font-medium"
                                : "text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-900/60"
                            }`}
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
                                className="flex-1 h-6 rounded border border-teal-500 bg-white dark:bg-slate-900 px-2 text-xs focus:outline-none"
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
                                className="opacity-50 group-hover:opacity-100 text-slate-400 hover:text-teal-700 p-1 transition-opacity"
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
                                className="opacity-50 group-hover:opacity-100 text-slate-400 hover:text-rose-600 p-1 transition-opacity"
                                aria-label="Delete session"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {activeView === "assistant" && (
                  <div className={`mx-auto flex flex-col gap-4 ${isExpanded ? "max-w-2xl" : ""}`}>
                    {messages.length === 0 && (
                      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-5 text-center space-y-2.5">
                        <div className="mx-auto h-10 w-10 rounded-xl bg-teal-50 dark:bg-teal-950/80 text-teal-700 dark:text-teal-300 grid place-items-center">
                          <Stethoscope className="h-5 w-5" />
                        </div>
                        <div className="space-y-1">
                          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                            Ready to assist
                          </h3>
                          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs mx-auto leading-relaxed">
                            Type <span className="font-mono text-teal-700 dark:text-teal-400">/</span> for quick commands, use voice input, or pick a card from Care Hub.
                          </p>
                        </div>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setActiveView("hub")}
                          className="h-7 text-xs rounded-lg border-slate-200 dark:border-slate-700"
                        >
                          <LayoutGrid className="h-3 w-3 me-1.5" />
                          Open Care Hub
                        </Button>
                      </div>
                    )}

                    {messages.map((m) => (
                      <div key={m.id} className="space-y-2">
                        {m.role === "user" ? (
                          <div className="flex items-start gap-2 justify-end">
                            <div className="max-w-[85%] rounded-xl rounded-se-sm bg-teal-800 dark:bg-teal-700 text-white px-3.5 py-2 text-[13.5px] leading-relaxed whitespace-pre-line">
                              {m.content}
                            </div>
                            <div className="h-6 w-6 shrink-0 rounded-lg bg-slate-100 dark:bg-slate-800 grid place-items-center text-slate-600 dark:text-slate-300 mt-0.5">
                              <UserIcon className="h-3.5 w-3.5" />
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-start gap-2.5">
                            <div className="mt-0.5 shrink-0">
                              <HeaderPortrait size="sm" />
                            </div>
                            <div className="min-w-0 flex-1 space-y-2.5">
                              {m.isError ? (
                                <div className="rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-200 flex items-center justify-between gap-2">
                                  <span className="flex items-start gap-2 min-w-0">
                                    <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
                                    <span className="leading-relaxed">{stripRedirectPrefix(m.content).clean}</span>
                                  </span>
                                  <button
                                    type="button"
                                    onClick={retryLastPrompt}
                                    className="inline-flex items-center gap-1 shrink-0 font-medium underline hover:opacity-80"
                                  >
                                    <RotateCcw className="h-3 w-3" />
                                    Retry
                                  </button>
                                </div>
                              ) : m.streaming && !m.content ? (
                                <div className="rounded-xl border border-teal-200/70 dark:border-teal-900/50 bg-white dark:bg-slate-900/60 px-3.5 py-3 shadow-xs flex items-center gap-2.5">
                                  <Loader2 className="h-3.5 w-3.5 animate-spin text-teal-600 dark:text-teal-400 shrink-0" />
                                  <span className="text-xs text-slate-600 dark:text-slate-300">
                                    {isAdmin
                                      ? "Checking live operations and preparing your update…"
                                      : isProvider
                                        ? "Reviewing your practice details…"
                                        : "Looking into your care details…"}
                                  </span>
                                </div>
                              ) : m.content ? (
                                <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900/65 shadow-xs p-3.5 space-y-2.5">
                                  <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-100 dark:border-slate-800/80">
                                    <span className="text-[11px] font-semibold text-teal-800 dark:text-teal-300 tracking-tight">
                                      {isAdmin
                                        ? "GoldenLife Operations Coordinator"
                                        : isProvider
                                          ? "GoldenLife Practice Coordinator"
                                          : "GoldenLife Care Coordinator"}
                                    </span>
                                  </div>
                                  <AgentRichContent text={stripRedirectPrefix(m.content).clean} isRtl={isRtl} />
                                  {!m.streaming && (
                                    <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800/80 text-[11px] text-slate-400 dark:text-slate-500">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setMessages((prev) =>
                                            prev.map((x) =>
                                              x.id === m.id ? { ...x, feedback: x.feedback === "up" ? undefined : "up" } : x,
                                            ),
                                          )
                                        }
                                        title="Helpful"
                                        className={`hover:text-teal-700 dark:hover:text-teal-300 transition-colors ${
                                          m.feedback === "up" ? "text-teal-700 dark:text-teal-400" : ""
                                        }`}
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
                                        title="Needs improvement"
                                        className={`hover:text-rose-600 transition-colors ${
                                          m.feedback === "down" ? "text-rose-600" : ""
                                        }`}
                                      >
                                        <ThumbsDown className="h-3.5 w-3.5" />
                                      </button>
                                      {ttsSupported && (
                                        <button
                                          type="button"
                                          onClick={() => toggleSpeak(m.id, stripRedirectPrefix(m.content).clean)}
                                          title={speakingId === m.id ? "Stop reading" : "Read aloud"}
                                          className={`hover:text-teal-700 dark:hover:text-teal-300 transition-colors ${
                                            speakingId === m.id ? "text-teal-700 dark:text-teal-400" : ""
                                          }`}
                                        >
                                          {speakingId === m.id ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
                                        </button>
                                      )}
                                      {lastMsg?.id === m.id && (
                                        <button
                                          type="button"
                                          onClick={retryLastPrompt}
                                          title="Regenerate"
                                          className="hover:text-teal-700 dark:hover:text-teal-300 transition-colors"
                                        >
                                          <RotateCcw className="h-3.5 w-3.5" />
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() => copyMessage(m.id, stripRedirectPrefix(m.content).clean)}
                                        title="Copy"
                                        className="inline-flex items-center gap-1 hover:text-teal-700 dark:hover:text-teal-300 transition-colors"
                                      >
                                        {copiedId === m.id ? <Check className="h-3.5 w-3.5 text-teal-600" /> : <Copy className="h-3.5 w-3.5" />}
                                      </button>
                                    </div>
                                  )}
                                </div>
                              ) : null}

                              {m.actions && m.actions.length > 0 && (
                                <div className="flex flex-col gap-2 pt-0.5">
                                  {m.actions.map((card) => (
                                    <AgentActionCardView
                                      key={card.id}
                                      card={card}
                                      state={cardStates[card.id]}
                                      isRtl={isRtl}
                                      t={t}
                                      onCheckout={openCheckoutCard}
                                      onConfirm={confirmActionCard}
                                      onDismiss={dismissActionCard}
                                    />
                                  ))}
                                </div>
                              )}

                              {!m.streaming &&
                                lastMsg?.id === m.id &&
                                m.followUps &&
                                m.followUps.length > 0 && (
                                  <div className="pt-1 space-y-1.5">
                                    <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                                      <Sparkles className="h-3 w-3 text-teal-600 dark:text-teal-400" />
                                      <span>Suggested next steps</span>
                                    </div>
                                    <div className="grid grid-cols-1 gap-1.5">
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

                    {lastAssistantEscalated && (
                      <Button
                        onClick={connectToSupport}
                        disabled={escalating}
                        className="w-full justify-between bg-teal-800 hover:bg-teal-900 text-white rounded-lg h-9 text-xs"
                        data-testid="button-ai-escalate"
                      >
                        <span className="flex items-center gap-2">
                          <Headphones className="h-3.5 w-3.5" />
                          {escalating ? t("ai_chat.connecting", "Connecting…") : t("ai_chat.connect_support", "Connect to support")}
                        </span>
                        <ArrowRight className={`h-3.5 w-3.5 ${isRtl ? "rotate-180" : ""}`} />
                      </Button>
                    )}

                    <div ref={bottomRef} />
                  </div>
                )}
              </ScrollArea>

              {/* Slash Command Palette + Persistent Clinical Command Input */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (slashMatches.length > 0 && input.startsWith("/")) {
                    send(slashMatches[slashIndex]?.prompt || slashMatches[0].prompt);
                    return;
                  }
                  send(input);
                }}
                className="relative shrink-0 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-3"
              >
                {slashMatches.length > 0 && input.startsWith("/") && (
                  <div
                    className="absolute bottom-full start-3 end-3 mb-1.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-lg overflow-hidden z-10 max-h-56 overflow-y-auto"
                    data-testid="slash-command-menu"
                  >
                    {slashMatches.map((cmd, idx) => (
                      <button
                        key={cmd.command}
                        type="button"
                        onClick={() => send(cmd.prompt)}
                        className={`w-full px-3 py-2 flex items-center justify-between gap-2 text-start text-xs transition-colors ${
                          idx === slashIndex
                            ? "bg-teal-50 dark:bg-teal-950/60 text-teal-900 dark:text-teal-100"
                            : "text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                        }`}
                      >
                        <div className="min-w-0">
                          <span className="font-mono font-semibold text-teal-700 dark:text-teal-400">
                            {cmd.command}
                          </span>
                          <span className="ms-2 font-medium">{cmd.label}</span>
                        </div>
                        <span className="text-[10.5px] text-slate-400 truncate max-w-[140px]">
                          {cmd.description}
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                <div className="flex items-end gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 px-2.5 py-2 focus-within:border-teal-600/70 dark:focus-within:border-teal-500/70 transition-colors">
                  <textarea
                    ref={inputRef}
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
                    placeholder={
                      user
                        ? "Type / for commands or ask about visits, vitals, meds…"
                        : t("ai_chat.placeholder", "Type / for commands or ask about GoldenLife…")
                    }
                    disabled={busy}
                    className={`flex-1 resize-none bg-transparent text-[13.5px] leading-snug text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none max-h-28 py-0.5 ${
                      isRtl ? "text-right" : ""
                    }`}
                    data-testid="input-ai-message"
                  />
                  {speechSupported && (
                    <button
                      type="button"
                      onClick={toggleVoiceInput}
                      title={listening ? "Stop voice input" : "Voice input"}
                      className={`h-8 w-8 shrink-0 grid place-items-center rounded-lg transition-colors ${
                        listening
                          ? "bg-rose-600 text-white"
                          : "text-slate-500 hover:text-teal-700 dark:hover:text-teal-300 hover:bg-slate-200/70 dark:hover:bg-slate-800"
                      }`}
                    >
                      {listening ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                    </button>
                  )}
                  {busy ? (
                    <button
                      type="button"
                      onClick={stopRun}
                      title="Stop task"
                      className="h-8 w-8 shrink-0 grid place-items-center rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90 transition-opacity"
                      data-testid="button-ai-stop"
                    >
                      <Square className="h-3 w-3 fill-current" />
                    </button>
                  ) : (
                    <button
                      type="submit"
                      disabled={!input.trim()}
                      title="Send request"
                      className="h-8 w-8 shrink-0 grid place-items-center rounded-lg bg-teal-700 hover:bg-teal-800 disabled:bg-slate-200 dark:disabled:bg-slate-800 text-white disabled:text-slate-400 transition-colors"
                      data-testid="button-ai-send"
                    >
                      <Send className={`h-3.5 w-3.5 ${isRtl ? "rotate-180" : ""}`} />
                    </button>
                  )}
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[10.5px] text-slate-400 dark:text-slate-500 px-0.5">
                  <span>/ commands · Ctrl+K toggle</span>
                  <span>112 / 115 for emergencies</span>
                </div>
              </form>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Clinical Launcher Button — calm medical teal, no pulsing/pinging */}
      <button
        type="button"
        onClick={() => setIsOpen((v) => !v)}
        className={`items-center gap-2 h-11 px-4 rounded-xl bg-teal-800 hover:bg-teal-900 dark:bg-teal-700 dark:hover:bg-teal-600 text-white border border-teal-700/60 dark:border-teal-500/40 shadow-lg text-xs font-medium tracking-tight transition-transform active:scale-[0.98] ${
          isOpen ? (isExpanded ? "hidden" : "hidden md:inline-flex") : "inline-flex"
        }`}
        data-testid="button-ai-chat"
        aria-label="GoldenLife Care Station"
      >
        {isOpen ? <X className="h-4 w-4" /> : <Stethoscope className="h-4 w-4" />}
        <span>{isOpen ? "Close" : "Care Station"}</span>
      </button>
    </div>
  );
}
