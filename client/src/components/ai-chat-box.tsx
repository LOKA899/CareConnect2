import { useState, useRef, useEffect } from "react";
import { useLocation } from "wouter";
import { motion, AnimatePresence } from "framer-motion";
import {
  MessageCircle, Send, X, Bot, User as UserIcon, Sparkles,
  Headphones, Minimize2, RefreshCcw, ArrowRight,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/lib/auth";
import { useCurrency } from "@/lib/currency";
import { useToast } from "@/hooks/use-toast";
import { showErrorModal } from "@/components/error-modal";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";

type Msg = {
  id: string;
  role: "assistant" | "user";
  content: string;
  escalate?: boolean;
  streaming?: boolean;
};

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
  const [isMinimized, setIsMinimized] = useState(false);
  const [conversationId, setConversationId] = useState<number | null>(null);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [escalating, setEscalating] = useState(false);
  const [messages, setMessages] = useState<Msg[]>([]);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const isRtl = i18n.language?.split("-")[0] === "fa";
  const currentLang = i18n.language?.split("-")[0] || "en";

  const quickPrompts: { key: string; text: string }[] = [
    { key: "qp_book", text: t("ai_chat.qp_book") },
    { key: "qp_find", text: t("ai_chat.qp_find") },
    { key: "qp_pricing", text: t("ai_chat.qp_pricing") },
    { key: "qp_cancel", text: t("ai_chat.qp_cancel") },
  ];

  // Auto-scroll reliably using a bottom sentinel inside Radix ScrollArea
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, busy, isOpen, isMinimized]);

  // Focus input when opened
  useEffect(() => {
    if (isOpen && !isMinimized) {
      const timer = window.setTimeout(() => inputRef.current?.focus(), 250);
      return () => window.clearTimeout(timer);
    }
  }, [isOpen, isMinimized]);

  // Reset conversation binding when auth user changes
  useEffect(() => {
    abortRef.current?.abort();
    setConversationId(null);
  }, [user?.id]);

  // Listen for global "open-ai-chat" so other components can open it, and
  // close automatically when the Support/Messages widget opens.
  useEffect(() => {
    const handler = () => {
      setIsOpen(true);
      setIsMinimized(false);
    };
    const closeHandler = () => setIsOpen(false);
    window.addEventListener("open-ai-chat", handler);
    window.addEventListener("open-chat", closeHandler);
    return () => {
      window.removeEventListener("open-ai-chat", handler);
      window.removeEventListener("open-chat", closeHandler);
    };
  }, []);

  async function ensureConversation(): Promise<number> {
    if (conversationId) return conversationId;
    const res = await apiRequest("POST", "/api/conversations", { title: "GoldenLife Assistant" });
    const data: any = await res.json();
    setConversationId(data.id);
    return data.id;
  }

  function resetChat() {
    abortRef.current?.abort();
    setMessages([]);
    setConversationId(null);
    setInput("");
    setBusy(false);
  }

  async function send(text: string) {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    setInput("");

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const userMsg: Msg = { id: uid(), role: "user", content: trimmed };
    const placeholder: Msg = { id: uid(), role: "assistant", content: "", streaming: true };
    setMessages((m) => [...m, userMsg, placeholder]);
    setBusy(true);

    try {
      // Logged-out visitors use the free public assistant endpoint (no 401 errors)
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
              ? {
                  ...msg,
                  content: data.content || t("ai_chat.empty_reply"),
                  streaming: false,
                  escalate: !!data.escalate,
                }
              : msg,
          ),
        );
        return;
      }

      const convId = await ensureConversation();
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
          try {
            evt = JSON.parse(json);
          } catch {
            continue;
          }

          if (evt.error) {
            streamError = String(evt.error);
            break;
          }
          if (evt.content) {
            acc += evt.content;
            const { clean, hasToken, hidingPartial } = stripRedirectPrefix(acc);
            if (hasToken) escalate = true;
            if (!hidingPartial) {
              setMessages((m) =>
                m.map((msg) =>
                  msg.id === placeholder.id ? { ...msg, content: clean } : msg,
                ),
              );
            }
          }
          if (evt.escalate) escalate = true;
        }
        if (streamError) {
          throw new Error(streamError);
        }
      }

      const finalParsed = stripRedirectPrefix(acc);
      if (finalParsed.hasToken) escalate = true;
      const finalText = finalParsed.clean || (escalate ? t("ai_chat.escalate_default") : t("ai_chat.empty_reply"));

      setMessages((m) =>
        m.map((msg) =>
          msg.id === placeholder.id
            ? { ...msg, content: finalText, streaming: false, escalate }
            : msg,
        ),
      );
    } catch (e: any) {
      if (e?.name === "AbortError") return;
      setMessages((m) =>
        m.map((msg) =>
          msg.id === placeholder.id
            ? {
                ...msg,
                content: t("ai_chat.error_message"),
                streaming: false,
                escalate: true,
              }
            : msg,
        ),
      );
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setBusy(false);
    }
  }

  async function connectToSupport() {
    if (!user) {
      toast({
        title: t("ai_chat.login_required_title"),
        description: t("ai_chat.login_required_desc"),
      });
      setIsOpen(false);
      navigate("/login");
      return;
    }
    setEscalating(true);
    try {
      await apiRequest("POST", "/api/support/contact", {});
      window.dispatchEvent(new Event("open-chat"));
      setIsOpen(false);
      toast({
        title: t("ai_chat.connected_title"),
        description: t("ai_chat.connected_desc"),
      });
    } catch (e: any) {
      showErrorModal({
        title: t("ai_chat.connect_failed"),
        description: e?.message || "",
        context: "ai-chat-box.escalate",
      });
    } finally {
      setEscalating(false);
    }
  }

  const lastAssistantEscalated =
    messages.length > 0 &&
    messages[messages.length - 1].role === "assistant" &&
    !!messages[messages.length - 1].escalate;

  if (!isOpen && hideFloatingLauncher) return null;

  return (
    <div
      dir={isRtl ? "rtl" : "ltr"}
      className={
        isOpen
          ? "fixed inset-0 z-[60] md:inset-auto md:bottom-6 md:end-6 md:z-50"
          : "hidden md:block fixed bottom-6 end-6 z-50"
      }
      data-testid="ai-chat-root"
    >
      <AnimatePresence>
        {isOpen && (
          <motion.div
            key="ai-chat-panel"
            initial={{ opacity: 0, scale: 0.96, y: 16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 16 }}
            transition={{ type: "spring", stiffness: 280, damping: 24 }}
            className={`w-full md:mb-4 md:w-[26rem] ${
              isMinimized ? "h-14 mt-auto" : "h-[100dvh] md:h-[34rem]"
            } flex flex-col overflow-hidden rounded-none md:rounded-3xl border-0 md:border border-white/30 dark:border-white/10 shadow-2xl bg-card md:bg-card/95 backdrop-blur-xl pb-[env(safe-area-inset-bottom)] md:pb-0`}
            data-testid="ai-chat-panel"
          >
            {/* Header */}
            <div className="relative shrink-0">
              <div className="absolute inset-0 bg-gradient-to-br from-sky-500 via-blue-600 to-indigo-700" />
              <div className="absolute inset-0 opacity-30 mix-blend-overlay [background:radial-gradient(circle_at_20%_20%,rgba(255,255,255,.5),transparent_60%)]" />
              <div className="relative flex items-center justify-between px-4 py-3 text-white">
                <div className="flex items-center gap-3">
                  <div className="relative">
                    <div className="h-10 w-10 rounded-2xl bg-white/20 backdrop-blur grid place-items-center ring-1 ring-white/30">
                      <Bot className="h-5 w-5" />
                    </div>
                    <span className="absolute -bottom-0.5 -end-0.5 h-3 w-3 rounded-full bg-emerald-400 ring-2 ring-white animate-pulse" />
                  </div>
                  <div className={isRtl ? "text-right" : ""}>
                    <div className="flex items-center gap-1.5 font-semibold leading-tight">
                      {t("ai_chat.title")}
                      <Sparkles className="h-3.5 w-3.5 opacity-90" />
                    </div>
                    <div className="text-[11px] opacity-90 leading-tight">
                      {t("ai_chat.subtitle")}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  {messages.length > 0 && !isMinimized && (
                    <button
                      onClick={resetChat}
                      title={t("ai_chat.new_chat")}
                      className="h-8 w-8 grid place-items-center rounded-lg hover:bg-white/15 transition"
                      data-testid="button-ai-reset"
                    >
                      <RefreshCcw className="h-4 w-4" />
                    </button>
                  )}
                  <button
                    onClick={() => setIsMinimized((v) => !v)}
                    title={t("ai_chat.minimize")}
                    className="h-8 w-8 grid place-items-center rounded-lg hover:bg-white/15 transition"
                    data-testid="button-ai-minimize"
                  >
                    <Minimize2 className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => setIsOpen(false)}
                    title={t("ai_chat.close")}
                    className="h-8 w-8 grid place-items-center rounded-lg hover:bg-white/15 transition"
                    data-testid="button-ai-close"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>

            {!isMinimized && (
              <>
                {/* Messages */}
                <ScrollArea className="flex-1 px-4 py-4">
                  <div className="flex flex-col gap-4">
                    {/* Welcome bubble */}
                    {messages.length === 0 && (
                      <>
                        <BubbleAssistant text={t("ai_chat.welcome")} />
                        <div className="flex flex-wrap gap-2 pt-1">
                          {quickPrompts.map((qp) => (
                            <button
                              key={qp.key}
                              onClick={() => send(qp.text)}
                              className="text-xs px-3 py-2 rounded-full border border-border bg-muted/40 hover:bg-primary hover:text-primary-foreground hover:border-primary transition active:scale-95"
                              data-testid={`button-ai-quick-${qp.key}`}
                            >
                              {qp.text}
                            </button>
                          ))}
                        </div>
                      </>
                    )}

                    {messages.map((m) => (
                      <div key={m.id}>
                        {m.role === "user" ? (
                          <BubbleUser text={m.content} isRtl={isRtl} />
                        ) : (
                          <BubbleAssistant
                            text={stripRedirectPrefix(m.content).clean}
                            streaming={m.streaming}
                          />
                        )}
                      </div>
                    ))}

                    {/* Escalation CTA */}
                    {lastAssistantEscalated && (
                      <motion.div
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        className="ms-10 -mt-1"
                      >
                        <Button
                          onClick={connectToSupport}
                          disabled={escalating}
                          className="w-full justify-between bg-gradient-to-r from-sky-500 via-blue-600 to-indigo-600 text-white shadow-md hover:shadow-lg hover:opacity-95"
                          data-testid="button-ai-escalate"
                        >
                          <span className="flex items-center gap-2">
                            <Headphones className="h-4 w-4" />
                            {escalating
                              ? t("ai_chat.connecting")
                              : t("ai_chat.connect_support")}
                          </span>
                          <ArrowRight className={`h-4 w-4 ${isRtl ? "rotate-180" : ""}`} />
                        </Button>
                      </motion.div>
                    )}

                    <div ref={bottomRef} />
                  </div>
                </ScrollArea>

                {/* Input */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    send(input);
                  }}
                  className="shrink-0 border-t border-border bg-background/60 backdrop-blur p-3"
                >
                  <div className="flex items-center gap-2">
                    <Input
                      ref={inputRef}
                      value={input}
                      onChange={(e) => setInput(e.target.value)}
                      placeholder={t("ai_chat.placeholder")}
                      disabled={busy}
                      className={`flex-1 rounded-full bg-muted/50 border-transparent focus-visible:ring-1 focus-visible:ring-primary ${
                        isRtl ? "text-right" : ""
                      }`}
                      data-testid="input-ai-message"
                    />
                    <Button
                      type="submit"
                      size="icon"
                      disabled={busy || !input.trim()}
                      className="rounded-full bg-gradient-to-br from-sky-500 to-indigo-600 text-white shadow hover:shadow-md hover:opacity-95"
                      data-testid="button-ai-send"
                    >
                      <Send className={`h-4 w-4 ${isRtl ? "rotate-180" : ""}`} />
                    </Button>
                  </div>
                  <div className="mt-2 text-center text-[10px] text-muted-foreground">
                    {t("ai_chat.footer_note")}
                  </div>
                </form>
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Floating launcher (desktop only — mobile opens from header menu) */}
      <motion.button
        whileHover={{ scale: 1.06 }}
        whileTap={{ scale: 0.94 }}
        onClick={() => {
          setIsOpen((v) => !v);
          setIsMinimized(false);
        }}
        className={`relative h-14 w-14 rounded-full place-items-center text-white shadow-2xl bg-gradient-to-br from-sky-500 via-blue-600 to-indigo-700 ring-2 ring-white/40 dark:ring-white/10 ${
          isOpen ? "hidden md:grid" : "grid"
        }`}
        data-testid="button-ai-chat"
        aria-label={t("ai_chat.title")}
      >
        <span className="absolute inset-0 rounded-full animate-ping bg-sky-500/40" />
        <span className="relative">
          {isOpen ? <X className="h-6 w-6" /> : <MessageCircle className="h-6 w-6" />}
        </span>
        <span className="absolute -top-1 -end-1 h-3 w-3 rounded-full bg-emerald-400 ring-2 ring-white" />
      </motion.button>
    </div>
  );
}

function BubbleAssistant({ text, streaming }: { text: string; streaming?: boolean }) {
  return (
    <div className="flex items-end gap-2">
      <div className="h-8 w-8 shrink-0 rounded-full grid place-items-center bg-gradient-to-br from-sky-500 to-indigo-600 text-white shadow ring-1 ring-white/30">
        <Bot className="h-4 w-4" />
      </div>
      <div className="max-w-[78%] rounded-2xl rounded-es-md bg-muted text-foreground px-3.5 py-2.5 text-sm leading-relaxed shadow-sm whitespace-pre-line">
        {streaming && !text ? <TypingDots /> : (
          <>
            {text}
            {streaming && text && (
              <span className="inline-block w-1.5 h-3 align-middle ms-0.5 bg-foreground/70 animate-pulse" />
            )}
          </>
        )}
      </div>
    </div>
  );
}

function BubbleUser({ text }: { text: string; isRtl?: boolean }) {
  return (
    <div className="flex items-end gap-2 flex-row-reverse">
      <div className="h-8 w-8 shrink-0 rounded-full grid place-items-center bg-foreground/10 text-foreground">
        <UserIcon className="h-4 w-4" />
      </div>
      <div className="max-w-[78%] rounded-2xl rounded-ee-md bg-gradient-to-br from-sky-500 to-indigo-600 text-white px-3.5 py-2.5 text-sm leading-relaxed shadow-sm whitespace-pre-line">
        {text}
      </div>
    </div>
  );
}

function TypingDots() {
  return (
    <div className="flex items-center gap-1 py-1">
      <span className="h-2 w-2 rounded-full bg-foreground/50 animate-bounce" style={{ animationDelay: "0ms" }} />
      <span className="h-2 w-2 rounded-full bg-foreground/50 animate-bounce" style={{ animationDelay: "150ms" }} />
      <span className="h-2 w-2 rounded-full bg-foreground/50 animate-bounce" style={{ animationDelay: "300ms" }} />
    </div>
  );
}
