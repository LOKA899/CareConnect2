export interface ResolvedOpenAIConfig {
  apiKey: string;
  baseURL?: string;
}

const PLACEHOLDER_KEY_PATTERNS = [
  /^_dummy/i,
  /dummy/i,
  /placeholder/i,
  /^your[-_]/i,
  /^changeme/i,
  /^replace[-_]/i,
  /^sk-x+$/i,
  /^sk-\.\.\./i,
];

let warnedDeadBaseUrl = false;
let warnedPlaceholderKey = false;

function isPlaceholderKey(raw: string): boolean {
  const key = raw.trim();
  if (!key) return true;
  return PLACEHOLDER_KEY_PATTERNS.some((re) => re.test(key));
}

function isLoopbackOrInternalHost(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return true;
    const host = parsed.hostname.toLowerCase();
    return (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "0.0.0.0" ||
      host === "::1" ||
      host === "[::1]" ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      parsed.pathname.toLowerCase().includes("modelfarm")
    );
  } catch {
    return true;
  }
}

/**
 * Resolves a usable OpenAI configuration without crashing on leftover
 * Replit proxy env vars (`AI_INTEGRATIONS_OPENAI_BASE_URL` pointing to
 * localhost / modelfarm) or dummy keys on external hosts like HidenCloud.
 */
export function resolveOpenAIConfig(): ResolvedOpenAIConfig | null {
  const realOpenAIKey = process.env.OPENAI_API_KEY?.trim() || "";
  const integrationKey = process.env.AI_INTEGRATIONS_OPENAI_API_KEY?.trim() || "";
  const rawBaseUrl = process.env.AI_INTEGRATIONS_OPENAI_BASE_URL?.trim() || "";
  const inReplit = Boolean(process.env.REPL_ID);

  if (rawBaseUrl && !inReplit && isLoopbackOrInternalHost(rawBaseUrl)) {
    if (!warnedDeadBaseUrl) {
      warnedDeadBaseUrl = true;
      console.warn(
        "[openai] Ignoring unreachable local AI_INTEGRATIONS_OPENAI_BASE_URL outside Replit; falling back to direct OpenAI key or free built-in assistant.",
      );
    }
    if (realOpenAIKey && !isPlaceholderKey(realOpenAIKey)) {
      return { apiKey: realOpenAIKey };
    }
    return null;
  }

  if (integrationKey && !isPlaceholderKey(integrationKey)) {
    return {
      apiKey: integrationKey,
      baseURL: rawBaseUrl || undefined,
    };
  }

  if (realOpenAIKey && !isPlaceholderKey(realOpenAIKey)) {
    return {
      apiKey: realOpenAIKey,
      baseURL: rawBaseUrl && !isLoopbackOrInternalHost(rawBaseUrl) ? rawBaseUrl : undefined,
    };
  }

  if ((integrationKey || realOpenAIKey) && !warnedPlaceholderKey) {
    warnedPlaceholderKey = true;
    console.warn("[openai] Ignoring placeholder OpenAI API key; free built-in assistant remains active.");
  }

  return null;
}

export function isOpenAIConnectionError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as {
    message?: string;
    code?: string;
    cause?: { code?: string; cause?: { code?: string; errors?: Array<{ code?: string }> } };
  };
  const msg = String(e.message || "");
  if (/connection error|fetch failed/i.test(msg)) return true;
  const codes = [
    e.code,
    e.cause?.code,
    e.cause?.cause?.code,
    ...(Array.isArray(e.cause?.cause?.errors) ? e.cause!.cause!.errors.map((x) => x?.code) : []),
  ];
  return codes.some(
    (c) => c === "ECONNREFUSED" || c === "ENOTFOUND" || c === "EAI_AGAIN" || c === "ETIMEDOUT" || c === "ECONNRESET",
  );
}
