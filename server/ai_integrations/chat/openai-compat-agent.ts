/**
 * Multi-provider OpenAI-compatible Tool-Calling Agent for GoldenLife.
 *
 * Reuses the exact same 49 tool declarations, role/country permissions, DB-backed
 * single-use confirmation tokens, and Action Cards as the Gemini agent so the app
 * never depends on a single paid API or quota.
 *
 * Supported zero/low-cost providers (auto-detected from server env vars):
 *   1. Groq        — GROQ_API_KEY (default: openai/gpt-oss-120b)
 *   2. OpenRouter  — OPENROUTER_API_KEY (default: meta-llama/llama-3.3-70b-instruct:free)
 *   3. Mistral     — MISTRAL_API_KEY (default: mistral-small-latest)
 *   4. Custom      — AI_API_KEY + AI_BASE_URL + AI_MODEL (Cerebras, SambaNova, DeepSeek, Ollama, etc.)
 */
import crypto from "crypto";
import OpenAI from "openai";
import type { AssistantUserContext } from "./assistant-data";
import type { ForwardAuthHeaders } from "./agent-tools-extended";
import {
  executeAgentTool,
  getSystemInstructionForRole,
  getToolsForRole,
  type AgentActionCard,
  type AgentEventCallback,
  type GeminiAgentResult,
} from "./gemini-agent";
import {
  buildFollowUpSuggestions,
  describeToolCall,
  summarizeToolResult,
} from "./agent-tools-autonomous";
import {
  compactHistory,
  compactSystemInstruction,
  compactToolOutput,
  compressToolSchema,
  estimateTokens,
  parseResetDurationMs,
  selectToolsForIntent,
} from "./token-optimizer";

export type CompatProviderId = "groq" | "openrouter" | "mistral" | "custom";

export interface CompatProviderConfig {
  id: CompatProviderId;
  label: string;
  apiKey: string;
  baseURL: string;
  model: string;
  fallbackModels?: string[];
}

function cleanEnv(name: string): string {
  const raw = (process.env[name] || "").trim();
  if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))) {
    return raw.slice(1, -1).trim();
  }
  return raw;
}

function isUsableKey(val: string): boolean {
  if (!val || val.length < 8) return false;
  return !/^(MY_|YOUR_|PLACEHOLDER|REPLACE|CHANGEME|DUMMY|_DUMMY)/i.test(val);
}

export function getConfiguredCompatProviders(): CompatProviderConfig[] {
  const list: CompatProviderConfig[] = [];

  const groqKey = cleanEnv("GROQ_API_KEY");
  if (isUsableKey(groqKey)) {
    // Prefer openai/gpt-oss-20b as the fast, low-TPM default to avoid Groq rate limits;
    // automatically fails over to openai/gpt-oss-120b and qwen/qwen3.8-27b when needed.
    const primary = cleanEnv("GROQ_MODEL") || "openai/gpt-oss-20b";
    list.push({
      id: "groq",
      label: "Groq",
      apiKey: groqKey,
      baseURL: "https://api.groq.com/openai/v1",
      model: primary,
      fallbackModels: ["openai/gpt-oss-20b", "openai/gpt-oss-120b", "qwen/qwen3.8-27b"].filter(
        (m) => m !== primary,
      ),
    });
  }

  const openRouterKey = cleanEnv("OPENROUTER_API_KEY");
  if (isUsableKey(openRouterKey)) {
    list.push({
      id: "openrouter",
      label: "OpenRouter",
      apiKey: openRouterKey,
      baseURL: "https://openrouter.ai/api/v1",
      model: cleanEnv("OPENROUTER_MODEL") || "meta-llama/llama-3.3-70b-instruct:free",
    });
  }

  const mistralKey = cleanEnv("MISTRAL_API_KEY");
  if (isUsableKey(mistralKey)) {
    list.push({
      id: "mistral",
      label: "Mistral",
      apiKey: mistralKey,
      baseURL: "https://api.mistral.ai/v1",
      model: cleanEnv("MISTRAL_MODEL") || "mistral-small-latest",
    });
  }

  const customKey = cleanEnv("AI_API_KEY");
  const customBase = cleanEnv("AI_BASE_URL");
  const customModel = cleanEnv("AI_MODEL");
  if (isUsableKey(customKey) && /^https?:\/\//i.test(customBase) && customModel) {
    list.push({
      id: "custom",
      label: "Custom AI",
      apiKey: customKey,
      baseURL: customBase,
      model: customModel,
    });
  }

  return list;
}

const clientCache = new Map<string, OpenAI>();

function getClient(cfg: CompatProviderConfig): OpenAI {
  const cacheKey = `${cfg.id}:${cfg.baseURL}:${cfg.apiKey.slice(-6)}`;
  let client = clientCache.get(cacheKey);
  if (!client) {
    client = new OpenAI({
      apiKey: cfg.apiKey,
      baseURL: cfg.baseURL,
      defaultHeaders:
        cfg.id === "openrouter"
          ? { "X-Title": "GoldenLife" }
          : undefined,
    });
    clientCache.set(cacheKey, client);
  }
  return client;
}

function getLang(raw?: string): "en" | "hu" | "fa" {
  const base = String(raw || "en").split("-")[0].toLowerCase();
  if (base === "hu" || base === "fa") return base;
  return "en";
}

export async function runCompatAgentTurn(
  cfg: CompatProviderConfig,
  opts: {
    user: AssistantUserContext;
    history: Array<{ role: "user" | "assistant"; content: string }>;
    userMessage: string;
    lang?: string;
    authHeaders?: ForwardAuthHeaders;
    onEvent?: AgentEventCallback;
  },
): Promise<GeminiAgentResult> {
  const startedAt = Date.now();
  const client = getClient(cfg);
  const lang = getLang(opts.lang);
  const systemInstruction = compactSystemInstruction(opts.user);
  const allRawTools = getToolsForRole(opts.user.role);
  const routedTools = selectToolsForIntent(opts.user.role, opts.userMessage, allRawTools, opts.history);
  const tools: OpenAI.Chat.Completions.ChatCompletionTool[] = routedTools.map(compressToolSchema);

  const cleanHistory = compactHistory(opts.history);

  const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    { role: "system", content: systemInstruction },
    ...cleanHistory.map((m) => ({
      role: m.role as "user" | "assistant",
      content: m.content,
    })),
  ];

  const trimmed = opts.userMessage.trim();
  if (
    trimmed &&
    (cleanHistory.length === 0 || cleanHistory[cleanHistory.length - 1].content !== trimmed)
  ) {
    messages.push({ role: "user", content: trimmed });
  }

  const cards: AgentActionCard[] = [];
  const toolsUsed: string[] = [];
  let lastText = "";

  const modelQueue = [cfg.model, ...(cfg.fallbackModels ?? [])];
  let activeModelIdx = 0;

  // After a tool executes, if no more tool calls are needed we keep tokens lean
  let remainingTokensHint: number | null = null;

  for (let round = 0; round < 9; round++) {
    // If Groq told us remaining TPM is tight, briefly pause or step to the next model
    if (remainingTokensHint !== null && remainingTokensHint < 900 && activeModelIdx < modelQueue.length - 1) {
      activeModelIdx += 1;
      remainingTokensHint = null;
    }

    const estPrompt = estimateTokens(messages, tools);
    const maxTokens = estPrompt > 2200 ? 640 : 900;

    let completion: OpenAI.Chat.Completions.ChatCompletion | undefined;
    let lastModelErr: unknown;
    while (activeModelIdx < modelQueue.length) {
      const currentModel = modelQueue[activeModelIdx];
      try {
        const result = await client.chat.completions
          .create({
            model: currentModel,
            messages,
            tools: tools.length > 0 ? tools : undefined,
            tool_choice: tools.length > 0 ? "auto" : undefined,
            max_completion_tokens: maxTokens,
          })
          .withResponse();

        completion = result.data;
        const remHeader = result.response?.headers?.get("x-ratelimit-remaining-tokens");
        if (remHeader && /^\d+$/.test(remHeader)) {
          remainingTokensHint = Number(remHeader);
        }
        break;
      } catch (err: any) {
        lastModelErr = err;
        const status = Number(err?.status ?? err?.statusCode ?? 0);
        const msg = String(err?.error?.message || err?.message || "");
        const isRateLimit = status === 429 || /rate limit|quota/i.test(msg);
        const canSwitchModel =
          activeModelIdx < modelQueue.length - 1 &&
          (status === 404 ||
            isRateLimit ||
            /model_not_found|does not exist|decommissioned|deprecated/i.test(msg));

        if (isRateLimit && !canSwitchModel) {
          const resetMs = parseResetDurationMs(
            err?.headers?.get?.("retry-after") || err?.headers?.get?.("x-ratelimit-reset-tokens"),
          );
          if (resetMs > 0 && resetMs <= 3500) {
            await new Promise((r) => setTimeout(r, resetMs));
            continue;
          }
        }
        if (canSwitchModel) {
          console.warn(
            `[ai-agent:${cfg.label}] model "${currentModel}" failed (${status || "err"}); trying "${modelQueue[activeModelIdx + 1]}"`,
          );
          activeModelIdx += 1;
          remainingTokensHint = null;
          continue;
        }
        throw err;
      }
    }
    if (!completion) {
      throw lastModelErr ?? new Error("Coordinator request failed");
    }

    const msg = completion.choices?.[0]?.message;
    if (!msg) break;

    if (typeof msg.content === "string" && msg.content.trim()) {
      lastText = msg.content.trim();
    }

    const toolCalls = msg.tool_calls ?? [];
    if (toolCalls.length === 0) {
      break;
    }

    messages.push({
      role: "assistant",
      content: msg.content ?? null,
      tool_calls: toolCalls,
    });

    const toolMessages = await Promise.all(
      toolCalls.map(async (tc) => {
        const fn = tc.type === "function" ? tc.function : null;
        if (!fn) {
          return {
            role: "tool" as const,
            tool_call_id: tc.id,
            content: JSON.stringify({ error: "Unsupported tool call type" }),
          };
        }
        let parsedArgs: Record<string, any> = {};
        try {
          parsedArgs = fn.arguments ? JSON.parse(fn.arguments) : {};
        } catch {
          parsedArgs = {};
        }
        const stepId = crypto.randomUUID();
        const { label, detail } = describeToolCall(fn.name, parsedArgs);
        const stepStart = Date.now();
        toolsUsed.push(fn.name);
        opts.onEvent?.({ type: "step_start", id: stepId, tool: fn.name, label, detail });

        const prevCardsLen = cards.length;
        let output: Record<string, any>;
        try {
          output = await executeAgentTool(fn.name, parsedArgs, opts.user, lang, cards, opts.authHeaders);
        } catch (err: any) {
          output = { error: err?.message || "Tool execution failed" };
        }
        const { ok, summary } = summarizeToolResult(fn.name, output);
        opts.onEvent?.({
          type: "step_done",
          id: stepId,
          tool: fn.name,
          label,
          summary,
          ok,
          durationMs: Date.now() - stepStart,
        });
        for (let i = prevCardsLen; i < cards.length; i++) {
          opts.onEvent?.({ type: "card", card: cards[i] });
        }
        const compacted = compactToolOutput(output);
        return {
          role: "tool" as const,
          tool_call_id: tc.id,
          content: JSON.stringify(compacted ?? {}),
        };
      }),
    );

    messages.push(...toolMessages);
  }

  return {
    text:
      lastText ||
      (cards.length > 0
        ? lang === "fa"
          ? "جزئیات زیر آماده است. لطفاً بررسی و تأیید کنید."
          : lang === "hu"
            ? "Elkészítettem az alábbi részleteket. Kérlek, ellenőrizd és erősítsd meg."
            : "Here are the details — please review and confirm below."
        : lang === "fa"
          ? "درخواست شما بررسی شد."
          : lang === "hu"
            ? "A kérésedet feldolgoztam."
            : "I've processed your request."),
    cards,
    escalate: false,
    model: modelQueue[activeModelIdx] || cfg.model,
    stepsCount: toolsUsed.length,
    durationMs: Date.now() - startedAt,
    followUps: buildFollowUpSuggestions(opts.user.role, toolsUsed, lang),
  };
}
