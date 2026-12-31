// Suppress the noisy PostCSS "did not pass the `from` option" warning that
// Tailwind v3 emits internally when generating utility CSS. It is harmless
// (no assets are mis-transformed) and not actionable by application code.
const _origWarn = console.warn.bind(console);
console.warn = (...args: unknown[]) => {
  if (typeof args[0] === "string" && args[0].includes("did not pass the `from` option")) return;
  _origWarn(...args);
};

// ── Environment validation — MUST run before any other import that reads env vars ──
// Exits the process immediately if SESSION_SECRET or SUPABASE_DATABASE_URL are absent/invalid.
import { validateEnvironment } from "./config/env";
validateEnvironment();

import express, { type Request, Response, NextFunction } from "express";
import { createHash } from "crypto";
import helmet from "helmet";
import { registerRoutes } from "./routes";
import { serveStatic } from "./static";
import { createServer } from "http";
import { setupChatWS } from "./chat/ws";
import { setupSlotEventsWS } from "./lib/slotEvents";
import { setupVideoWS } from "./video/ws";
import { handleStripeWebhook } from "./stripeWebhook";
import {
  runStartupMigrations,
  runServicePackagesAndRequestsMigration,
  runProviderSettlementMigration,
  runPaymentArchitectureMigration,
  runBookingPricingSnapshotMigration,
  runCatalogSeed,
  isDatabaseConfigured,
  isOfflineFallbackActive,
  pool,
} from "./db";
import { globalApiLimiter } from "./middleware/rateLimiter";
import { correlationIdMiddleware, requestIdStore } from "./middleware/correlationId";
import { registerErrorSink } from "./lib/error-sink";
import { recordRequest, SLOW_MS } from "./lib/requestMetrics";
import { markListening, markReady, markReadinessFailed } from "./lib/readiness";
import { scheduler } from "./lib/scheduler";

const app = express();

// Trust the reverse proxy (Render, Railway, Nginx, etc.) so req.ip resolves to the real client IP.
app.set("trust proxy", 1);

// ── Security headers (helmet + manual additions) ──────────────────────────────
// helmet is registered first so its defaults are in place before any route runs.
// Content-Security-Policy is left to helmet's default; overrides added below.
// ── Production CSP — allows Daily.co video rooms, Stripe checkout, Cloudinary
const isProd = process.env.NODE_ENV === "production";
app.use(
  helmet({
    contentSecurityPolicy: isProd
      ? {
          directives: {
            defaultSrc:     ["'self'"],
            scriptSrc:      ["'self'", "'unsafe-inline'", "js.stripe.com", "*.daily.co", "meet.jit.si", "https://accounts.google.com"],
            styleSrc:       ["'self'", "'unsafe-inline'", "https://accounts.google.com"],
            imgSrc:         ["'self'", "data:", "blob:", "*.cloudinary.com", "res.cloudinary.com", "*.stripe.com", "*.googleusercontent.com"],
            fontSrc:        ["'self'", "data:"],
            connectSrc:     [
              "'self'",
              "api.stripe.com",
              "*.supabase.co",
              "*.cloudinary.com",
              "*.daily.co",
              "wss://*.daily.co",
              "meet.jit.si",
              "wss://meet.jit.si",
              "*.resend.com",
              "https://accounts.google.com",
              "https://oauth2.googleapis.com",
              "wss:",
            ],
            frameSrc:       ["'self'", "js.stripe.com", "hooks.stripe.com", "*.daily.co", "meet.jit.si", "https://accounts.google.com"],
            frameAncestors: ["'none'"],
            mediaSrc:       ["'self'", "blob:", "*.cloudinary.com", "*.daily.co", "meet.jit.si"],
            workerSrc:      ["'self'", "blob:"],
            objectSrc:      ["'none'"],
            baseUri:        ["'self'"],
            formAction:     ["'self'"],
            upgradeInsecureRequests: [],
          },
        }
      : false,
    // HSTS handled manually below so it only fires in production.
    strictTransportSecurity: false,
    // XSS filter header (legacy browsers)
    xXssProtection: true,
    // Prevent MIME sniffing
    xContentTypeOptions: true,
    // Clickjacking protection (allow iframe embedding in AI Studio dev preview)
    frameguard: isProd ? { action: "deny" } : false,
    // Disable DNS prefetching
    dnsPrefetchControl: { allow: false },
    // No-referrer for cross-origin requests
    referrerPolicy: { policy: "strict-origin-when-cross-origin" },
  })
);
// Manual supplementary headers not covered by helmet defaults.
app.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "geolocation=*, camera=(self), microphone=(self), display-capture=(self)");
  if (process.env.NODE_ENV === "production") {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  next();
});

// Attach a unique correlation ID to every request (X-Request-ID header).
app.use(correlationIdMiddleware);

const httpServer = createServer(app);
setupChatWS(httpServer);
setupSlotEventsWS(httpServer);
setupVideoWS(httpServer);

let shutdownStarted = false;
async function shutdown(signal: string): Promise<void> {
  if (shutdownStarted) return;
  shutdownStarted = true;
  log(`[shutdown] received ${signal}`);
  scheduler.shutdown();
  await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  await pool.end().catch(() => {});
}
process.once("SIGTERM", () => { shutdown("SIGTERM").finally(() => process.exit(0)); });
process.once("SIGINT", () => { shutdown("SIGINT").finally(() => process.exit(0)); });

declare module "http" {
  interface IncomingMessage {
    rawBody: unknown;
  }
}

// Stripe webhook MUST receive the raw body for signature verification,
// so it has to be registered BEFORE express.json().
app.post(
  "/api/stripe/webhook",
  express.raw({ type: "application/json" }),
  handleStripeWebhook,
);

app.use(
  express.json({
    limit: "50mb",
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  }),
);

app.use(express.urlencoded({ limit: "50mb", extended: false }));

import { localizeErrorMessage, normalizeErrorLang } from "@shared/error-localization";

// Serve locally-uploaded avatar images only (fallback when Cloudinary is not configured).
// Private chat attachments under ./uploads/chat are served through an authenticated,
// participant-authorized endpoint rather than unauthenticated static hosting.
import pathMod from "path";
import fsMod from "fs";
const _uploadsDir = pathMod.join(process.cwd(), "uploads");
const _avatarsDir = pathMod.join(_uploadsDir, "avatars");
if (!fsMod.existsSync(_avatarsDir)) fsMod.mkdirSync(_avatarsDir, { recursive: true });
app.use("/uploads/avatars", express.static(_avatarsDir, { dotfiles: "ignore", fallthrough: false }));

// Prevent browsers/CDNs (e.g. Cloudflare) from serving stale 304 cached
// responses for private user data across logins or after updates.
const NO_STORE_API_PREFIXES = [
  "/api/auth",
  "/api/appointments",
  "/api/wallet",
  "/api/notifications",
  "/api/reviews/mine",
  "/api/family-members",
  "/api/health-metrics",
  "/api/medications",
  "/api/patient/",
  "/api/provider/",
  "/api/chat",
  "/api/video",
];
app.use((req: Request, res: Response, next: NextFunction) => {
  if (NO_STORE_API_PREFIXES.some((prefix) => req.path.startsWith(prefix))) {
    res.setHeader("Cache-Control", "private, no-store, no-cache, must-revalidate, max-age=0");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
    delete req.headers["if-none-match"];
    delete req.headers["if-modified-since"];
  }
  next();
});

// Global rate limit — applied to all /api routes.
// Stripe webhooks are skipped inside the limiter (they have signature auth).
app.use("/api", globalApiLimiter);

export function log(message: string, source = "express") {
  const now = new Date();
  const formattedTime = now.toISOString().replace("T", " ").slice(0, 19) + " UTC";

  const rid = requestIdStore.getStore();
  const ridTag = rid ? ` [rid=${rid}]` : "";
  console.log(`${formattedTime} [${source}]${ridTag} ${message}`);
}

app.use((req, res, next) => {
  const start = Date.now();
  const path = req.path;
  let capturedJsonResponse: Record<string, any> | undefined = undefined;

  let _capturedBytes = 0;
  const originalResJson = res.json;
  res.json = function (bodyJson, ...args) {
    let payload = bodyJson;
    if (res.statusCode >= 400 && payload && typeof payload === "object" && !Array.isArray(payload)) {
      const headerLang =
        (typeof req.query?.lang === "string" ? req.query.lang : "") ||
        (typeof req.headers["x-app-language"] === "string" ? req.headers["x-app-language"] : "") ||
        (typeof req.headers["accept-language"] === "string" ? req.headers["accept-language"].split(",")[0] : "") ||
        (typeof (req as any).user?.languagePreference === "string" ? (req as any).user.languagePreference : "");
      const lang = normalizeErrorLang(headerLang);
      if (lang !== "en") {
        try {
          const cloned: Record<string, any> = { ...payload };
          if (typeof cloned.message === "string" && cloned.message.trim()) {
            cloned.message = localizeErrorMessage(cloned.message, lang);
          }
          if (typeof cloned.error === "string" && cloned.error.trim()) {
            cloned.error = localizeErrorMessage(cloned.error, lang);
          }
          if (typeof cloned.willLockAfter === "string" && cloned.willLockAfter.trim()) {
            cloned.willLockAfter = localizeErrorMessage(cloned.willLockAfter, lang);
          }
          if (typeof cloned.reason === "string" && cloned.reason.trim()) {
            cloned.reason = localizeErrorMessage(cloned.reason, lang);
          }
          if (Array.isArray(cloned.errors)) {
            cloned.errors = cloned.errors.map((e: any) =>
              e && typeof e === "object" && typeof e.message === "string"
                ? { ...e, message: localizeErrorMessage(e.message, lang) }
                : e,
            );
          }
          payload = cloned;
        } catch {
          // Keep original payload if cloning fails
        }
      }
    }
    capturedJsonResponse = payload;
    try {
      const serialized = JSON.stringify(payload);
      _capturedBytes = Buffer.byteLength(serialized, "utf8");
    } catch { _capturedBytes = 0; }
    return originalResJson.apply(res, [payload, ...args]);
  };

  res.on("finish", () => {
    const duration = Date.now() - start;
    if (path.startsWith("/api")) {
      const contentLen = parseInt(res.getHeader("content-length") as string || "0", 10);
      const bytes = contentLen || _capturedBytes;
      const logLine = `${req.method} ${path} ${res.statusCode} in ${duration}ms`;
      log(logLine);
      recordRequest({ method: req.method, path, statusCode: res.statusCode, durationMs: duration, bytes });
      if (duration >= SLOW_MS) {
        pool.query(
          `INSERT INTO system_events (event_type, severity, source, message, metadata)
           VALUES ('slow_endpoint','warning',$1,$2,$3)`,
          [
            `${req.method} ${path}`,
            `Slow request: ${duration}ms on ${req.method} ${path}`,
            JSON.stringify({ method: req.method, path, statusCode: res.statusCode, durationMs: duration }),
          ],
        ).catch(() => {});
      }
    }
  });

  next();
});

(async () => {
  await registerRoutes(httpServer, app);

  registerErrorSink(app);

  // importantly only setup vite in development and after
  // setting up all the other routes so the catch-all route
  // doesn't interfere with the other routes
  if (process.env.NODE_ENV === "production") {
    serveStatic(app);
  } else {
    const { setupVite } = await import("./vite");
    await setupVite(httpServer, app);
    log("Vite dev server configured");
  }

  // ALWAYS serve the app on the expected application port (3000 in AI Studio preview,
  // avoiding collision with NGINX_PORT=8080 when nginx proxies to port 3000).
  const port = parseInt(
    process.env.DEFAULT_APP_PORT ||
      (process.env.PORT && process.env.PORT !== process.env.NGINX_PORT
        ? process.env.PORT
        : "3000"),
    10,
  );

  // Apply critical fast schema migrations (appointments.service_package_id, service_requests)
  // before opening port 3000 so immediate requests after restart never hit missing-column errors.
  if (isDatabaseConfigured && !isOfflineFallbackActive()) {
    await Promise.race([
      runServicePackagesAndRequestsMigration().catch((err: any) => {
        console.warn("[db] pre-listen service_packages/requests migration warning:", err?.message);
      }),
      new Promise<void>((resolve) => setTimeout(resolve, 5000)),
    ]);
  }

  // Start listening immediately so health checks pass within the startup window.
  // Readiness and schedulers remain gated on successful current schema setup.
  httpServer.listen(port, "0.0.0.0", () => {
    log(`serving on port ${port}`);
    markListening();

    if (!isDatabaseConfigured || isOfflineFallbackActive()) {
      markReady();
      log("[startup] offline dev stub ready (no database configured)");
      return;
    }

    // Install current schema contracts before reporting readiness.
    // To avoid repeating 680+ remote DDL round-trips (~2 min) on every dev restart,
    // record a SHA-256 fingerprint of server/db.ts once migrations finish.
    const computeMigrationFingerprint = (): string | null => {
      try {
        const dbFile = pathMod.join(process.cwd(), "server", "db.ts");
        if (!fsMod.existsSync(dbFile)) return null;
        return createHash("sha256").update(fsMod.readFileSync(dbFile)).digest("hex");
      } catch {
        return null;
      }
    };

    const startSchedulers = () => {
      Promise.all([
        import("./reminderCron"),
        import("./crons/ledger-reconcile"),
        import("./crons/metrics-snapshot"),
      ]).then(([reminder, reconcile, metrics]) => {
        reminder.startReminderCron();
        reconcile.startLedgerReconcileCron();
        metrics.startMetricsSnapshotCron();
        scheduler.start();
      }).catch((e: Error) => {
        console.warn("[scheduler] registration failed:", e.message);
      });
    };

    const runMigrationsIfNeeded = async () => {
      const fingerprint = !isProd && process.env.FORCE_MIGRATIONS !== "true"
        ? computeMigrationFingerprint()
        : null;

      if (fingerprint) {
        try {
          await pool.query(`
            CREATE TABLE IF NOT EXISTS app_startup_migration_state (
              id INTEGER PRIMARY KEY CHECK (id = 1),
              db_ts_sha256 TEXT NOT NULL,
              applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
          `);
          const res = await pool.query(
            `SELECT db_ts_sha256 FROM app_startup_migration_state WHERE id = 1`,
          );
          if (res.rows[0]?.db_ts_sha256 === fingerprint) {
            markReady();
            log("[startup] database schema up-to-date (cached fingerprint match) — skipping redundant migrations");
            startSchedulers();
            return;
          }
        } catch (err: any) {
          console.warn("[db] migration fingerprint check failed, running full migrations:", err?.message);
        }
      }

      const migrationSteps: Array<[string, () => Promise<void>]> = [
        ["service_packages_and_requests", runServicePackagesAndRequestsMigration],
        ["booking_pricing_snapshot", runBookingPricingSnapshotMigration],
        ["provider_settlement", runProviderSettlementMigration],
        ["payment_architecture", runPaymentArchitectureMigration],
        ["startup_migrations", runStartupMigrations],
      ];
      let firstMigrationError: Error | null = null;
      for (const [name, runStep] of migrationSteps) {
        try {
          await runStep();
        } catch (err: any) {
          const e = err instanceof Error ? err : new Error(String(err));
          if (!firstMigrationError) firstMigrationError = e;
          console.error(`[db] migration step "${name}" failed:`, e.message);
        }
      }

      if (isOfflineFallbackActive()) {
        markReady();
        log("[startup] offline dev mode ready (database unreachable)");
        return;
      }

      if (firstMigrationError && isProd) {
        markReadinessFailed(firstMigrationError);
        console.warn("[db] one or more startup migrations failed — continuing with partial readiness:", firstMigrationError.message);
      } else {
        if (fingerprint && !firstMigrationError) {
          await pool.query(
            `INSERT INTO app_startup_migration_state (id, db_ts_sha256, applied_at)
             VALUES (1, $1, NOW())
             ON CONFLICT (id) DO UPDATE SET db_ts_sha256 = EXCLUDED.db_ts_sha256, applied_at = NOW()`,
            [fingerprint],
          ).catch((err: any) => {
            console.warn("[db] failed to store migration fingerprint:", err?.message);
          });
        }
        markReady();
        log("[startup] database migrations ready");
      }
      runCatalogSeed().catch((e: Error) =>
        console.warn("[db:catalog] seed error:", e.message),
      );
      startSchedulers();
    };

    runMigrationsIfNeeded().catch((e: Error) => {
      if (!isProd) {
        markReady();
        console.warn("[db] startup migration skipped in offline dev mode:", e.message);
        return;
      }
      markReadinessFailed(e);
      console.warn("[db] startup migration error:", e.message);
    });
  });
})();
