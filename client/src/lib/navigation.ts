import { isAdminRole } from "@/lib/roles";

const AUTH_PATH_PREFIXES = [
  "/login",
  "/register",
  "/verify-email",
  "/forgot-password",
  "/consent",
];

const NAV_HISTORY_STORAGE_KEY = "gl_non_auth_route_history_v1";
const MAX_TRACKED_ROUTES = 30;

function extractPathname(url: string): string {
  const qIdx = url.indexOf("?");
  const hIdx = url.indexOf("#");
  let end = url.length;
  if (qIdx !== -1) end = Math.min(end, qIdx);
  if (hIdx !== -1) end = Math.min(end, hIdx);
  return url.slice(0, end) || "/";
}

export function isAuthRoute(path: string | null | undefined): boolean {
  if (!path) return false;
  const pathname = extractPathname(path);
  return AUTH_PATH_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

export function getRoleHomePath(role?: string | null): string {
  if (role === "provider") return "/provider/home";
  if (isAdminRole(role)) return "/admin/home";
  if (role === "patient") return "/dashboard";
  return "/";
}

export function getRoleDashboardPath(role?: string | null): string {
  if (role === "provider") return "/provider/dashboard";
  if (isAdminRole(role)) return "/admin";
  if (role === "patient") return "/patient/dashboard";
  return "/";
}

export function isSafeInternalRedirect(rawRedirect: string | null | undefined): rawRedirect is string {
  if (!rawRedirect) return false;
  const trimmed = rawRedirect.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.startsWith("/\\")) {
    return false;
  }
  return !isAuthRoute(trimmed);
}

/**
 * Resolves the post-login/already-authenticated destination.
 * Maps missing or "/" targets straight to the user's role home so we never
 * bounce through "/" and trap "/login" right behind the dashboard in history.
 */
export function getSafeRedirectTarget(
  rawRedirect: string | null | undefined,
  role?: string | null,
): string {
  if (isSafeInternalRedirect(rawRedirect)) {
    if (extractPathname(rawRedirect) === "/" && role) {
      return getRoleHomePath(role);
    }
    return rawRedirect;
  }
  return getRoleHomePath(role);
}

export function buildLoginRedirectUrl(targetPath?: string): string {
  const path =
    targetPath ??
    (typeof window !== "undefined"
      ? `${window.location.pathname}${window.location.search}`
      : "/");
  if (!isSafeInternalRedirect(path) || extractPathname(path) === "/") {
    return "/login";
  }
  return `/login?redirect=${encodeURIComponent(path)}`;
}

/* ── In-session non-auth route stack for safe Back navigation ─────── */

let memoryRouteStack: string[] = [];

function readStoredStack(): string[] {
  if (memoryRouteStack.length > 0) return memoryRouteStack;
  if (typeof window === "undefined") return [];
  try {
    const raw = window.sessionStorage.getItem(NAV_HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      memoryRouteStack = parsed.filter(
        (item): item is string => typeof item === "string" && item.startsWith("/") && !isAuthRoute(item),
      );
      return memoryRouteStack;
    }
  } catch {
    // ignore storage errors
  }
  return [];
}

function writeStoredStack(stack: string[]): void {
  memoryRouteStack = stack.slice(-MAX_TRACKED_ROUTES);
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(NAV_HISTORY_STORAGE_KEY, JSON.stringify(memoryRouteStack));
  } catch {
    // ignore storage errors
  }
}

export function recordNonAuthRoute(fullPath: string): void {
  if (!fullPath || !fullPath.startsWith("/") || isAuthRoute(fullPath)) return;
  const stack = [...readStoredStack()];
  if (stack[stack.length - 1] === fullPath) return;
  stack.push(fullPath);
  writeStoredStack(stack);
}

export function getPreviousNonAuthRoute(currentFullPath?: string): string | null {
  const stack = readStoredStack();
  if (stack.length === 0) return null;
  const current =
    currentFullPath ??
    (typeof window !== "undefined"
      ? `${window.location.pathname}${window.location.search}`
      : undefined);

  for (let i = stack.length - 1; i >= 0; i--) {
    const candidate = stack[i];
    if (candidate && candidate !== current && !isAuthRoute(candidate)) {
      return candidate;
    }
  }
  return null;
}

export function popPreviousNonAuthRoute(currentFullPath?: string): string | null {
  const stack = [...readStoredStack()];
  const current =
    currentFullPath ??
    (typeof window !== "undefined"
      ? `${window.location.pathname}${window.location.search}`
      : undefined);

  while (stack.length > 0 && (stack[stack.length - 1] === current || isAuthRoute(stack[stack.length - 1]))) {
    stack.pop();
  }
  const prev = stack.pop() ?? null;
  writeStoredStack(stack);
  return prev && !isAuthRoute(prev) ? prev : null;
}

export function clearTrackedNavigationHistory(): void {
  memoryRouteStack = [];
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(NAV_HISTORY_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}
