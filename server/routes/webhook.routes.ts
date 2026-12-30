/**
 * Webhook routes
 * Routes: 1 | Owner: payments | Auth: Stripe signature | Country isolation: N/A
 * Financial impact: YES — activates user packages on payment completion
 *
 * POST /api/webhooks/package-payment
 *
 * Note: The main Stripe webhook (POST /api/stripe/webhook) is registered in
 * server/index.ts via stripeWebhook.ts and is NOT part of this file.
 */

import type { Express, Response } from "express";
import { storage } from "../storage";
import { getStripe } from "../stripe";
import { notify } from "../services/notification-dispatcher";
import { formatLocal } from "../services/currency";

export function registerWebhookRoutes(app: Express): void {

  // ── POST /api/webhooks/package-payment ──────────────────────────────────
  // Stripe webhook: activates a user_package row when the checkout session
  // completes with metadata.type = "package_purchase".
  app.post("/api/webhooks/package-payment", async (req: any, res: Response) => {
    const stripe = getStripe();
    if (!stripe) return res.status(503).send("Stripe not configured");
    const webhookSecret = (process.env.STRIPE_WEBHOOK_SECRET || "").trim();
    if (!webhookSecret) return res.status(503).send("Webhook secret not configured");
    const sig = req.headers["stripe-signature"] as string | undefined;
    if (!sig) return res.status(400).send("Missing stripe-signature header");
    const rawPayload = Buffer.isBuffer(req.body)
      ? req.body
      : Buffer.isBuffer(req.rawBody)
        ? req.rawBody
        : null;
    if (!rawPayload) return res.status(400).send("Missing raw webhook payload");
    try {
      const event = stripe.webhooks.constructEvent(
        rawPayload,
        sig,
        webhookSecret
      );
      if (event.type === "checkout.session.completed") {
        const session = event.data.object as any;
        if (
          session.metadata?.type === "package_purchase" &&
          session.metadata?.userPackageId
        ) {
          await storage.activateUserPackage(session.metadata.userPackageId);
          // Notify the user that their package is now active (fire-and-forget)
          try {
            const up = await storage.getUserPackage(session.metadata.userPackageId);
            if (up) {
              const pkg = await storage.getPackage(up.packageId);
              const amountUSD = Number(up.pricePaid ?? 0);
              notify.packagePurchased(up.userId, {
                packageName: pkg?.name ?? "Package",
                formattedAmount: formatLocal(amountUSD, "USD"),
                sessionsIncluded: typeof (pkg as any)?.sessionsIncluded === "number"
                  ? (pkg as any).sessionsIncluded : undefined,
                dedupKey: `notif:pkg-purchase:${up.id}`,
              }).catch(() => {});
            }
          } catch {}
        }
      }
      return res.json({ received: true });
    } catch (e: any) {
      return res.status(400).send(`Webhook error: ${e.message}`);
    }
  });
}
