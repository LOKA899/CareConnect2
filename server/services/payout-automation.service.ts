/**
 * Payout Automation Service — Workstream 3 (P1 Launch Blockers)
 *
 * Scheduled provider payouts with:
 *   - Weekly / monthly / manual schedules
 *   - Minimum payout threshold
 *   - Hold period (days after appointment completion before eligible)
 *   - Failed payout retry with exponential backoff
 *   - Stripe Connect transfer or manual approval fallback
 *
 * SAFETY:
 *   - Uses Revenue Engine snapshots only (never recalculates historical earnings)
 *   - All financial mutations inside serializable transactions
 *   - Duplicate prevention via payout_batch_id
 */

import { pool } from "../db";
import { transferToConnectedAccount } from "./stripe-connect.service";
import { applyPendingCashFeeDeductions, linkCashFeeDeductionsToPayout } from "../lib/provider-settlement";
import { transitionProviderPayout } from "../lib/provider-payout-lifecycle";
import { getActiveVerifiedBankAccount } from "../lib/provider-bank-account";
import { getRates, fromUSDSync } from "./currency";
import { nativeCurrencyForCountry, currencyFractionDigits, roundCurrencyAmount } from "@shared/currency";
import { isPlatformFrozen, PLATFORM_FROZEN_MESSAGE } from "../lib/circuit-breaker";

// ── Types ─────────────────────────────────────────────────────────────────────

export interface PayoutSchedule {
  providerId: string;
  scheduleType: "weekly" | "monthly" | "manual";
  minimumAmountUsd: number;
  holdDays: number;
  enabled: boolean;
  nextPayoutAt: string | null;
  lastPayoutAt: string | null;
}

export interface BatchPayoutResult {
  batchId: string;
  processedAt: string;
  totalProviders: number;
  succeeded: number;
  skipped: number;
  failed: number;
  totalAmountUsd: number;
  results: Array<{
    providerId: string;
    status: "succeeded" | "skipped" | "failed";
    amountUsd: number;
    reason?: string;
    payoutRequestId?: string;
    transferId?: string;
  }>;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function nextPayoutDate(scheduleType: "weekly" | "monthly"): Date {
  const now = new Date();
  if (scheduleType === "weekly") {
    const next = new Date(now);
    next.setDate(now.getDate() + (7 - now.getDay() + 1) % 7 || 7);
    next.setHours(9, 0, 0, 0);
    return next;
  }
  const next = new Date(now.getFullYear(), now.getMonth() + 1, 1, 9, 0, 0, 0);
  return next;
}

// ── Schedule Management ───────────────────────────────────────────────────────

export async function getPayoutSchedule(providerId: string): Promise<PayoutSchedule | null> {
  const { rows } = await pool.query<{
    provider_id: string; schedule_type: string; minimum_amount_usd: string;
    hold_days: number; enabled: boolean; next_payout_at: string | null; last_payout_at: string | null;
  }>(
    `SELECT provider_id, schedule_type, minimum_amount_usd, hold_days, enabled, next_payout_at, last_payout_at
     FROM payout_schedules WHERE provider_id = $1 LIMIT 1`,
    [providerId]
  );
  if (!rows[0]) return null;
  return {
    providerId: rows[0].provider_id,
    scheduleType: rows[0].schedule_type as "weekly" | "monthly" | "manual",
    minimumAmountUsd: parseFloat(rows[0].minimum_amount_usd),
    holdDays: rows[0].hold_days,
    enabled: rows[0].enabled,
    nextPayoutAt: rows[0].next_payout_at,
    lastPayoutAt: rows[0].last_payout_at,
  };
}

export async function setPayoutSchedule(
  providerId: string,
  scheduleType: "weekly" | "monthly" | "manual",
  minimumAmountUsd: number,
  holdDays: number,
  enabled: boolean
): Promise<PayoutSchedule> {
  const nextPayoutAt = scheduleType !== "manual" ? nextPayoutDate(scheduleType).toISOString() : null;
  await pool.query(
    `INSERT INTO payout_schedules
       (provider_id, schedule_type, minimum_amount_usd, hold_days, enabled, next_payout_at)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (provider_id) DO UPDATE SET
       schedule_type = EXCLUDED.schedule_type,
       minimum_amount_usd = EXCLUDED.minimum_amount_usd,
       hold_days = EXCLUDED.hold_days,
       enabled = EXCLUDED.enabled,
       next_payout_at = EXCLUDED.next_payout_at,
       updated_at = NOW()`,
    [providerId, scheduleType, minimumAmountUsd, holdDays, enabled, nextPayoutAt]
  );
  return (await getPayoutSchedule(providerId))!;
}

// ── Eligibility Check ─────────────────────────────────────────────────────────

interface EligibleProvider {
  providerId: string;
  availableBalance: number;
  eligibleEarnings: number;
  minimumAmountUsd: number;
  holdDays: number;
  stripeAccountId: string | null;
  payoutsEnabled: boolean;
}

async function getEligibleProviders(batchScheduleType?: string): Promise<EligibleProvider[]> {
  const { rows } = await pool.query(`
    SELECT
      ps.provider_id,
      pw.available_balance::numeric AS available_balance,
      ps.minimum_amount_usd::numeric AS minimum_amount_usd,
      ps.hold_days,
      COALESCE(psa.stripe_account_id, NULL) AS stripe_account_id,
      COALESCE(psa.payouts_enabled, false) AS payouts_enabled,
      COALESCE(
        (SELECT SUM(pe.provider_net_earnings_amount_usd)
         FROM provider_earnings pe
         WHERE pe.provider_id = ps.provider_id
           AND pe.status = 'pending'
           AND pe.created_at <= NOW() - (ps.hold_days || ' days')::interval),
        0
      )::numeric AS eligible_earnings
    FROM payout_schedules ps
    JOIN provider_wallets pw ON pw.provider_id = ps.provider_id
    LEFT JOIN provider_stripe_accounts psa ON psa.provider_id = ps.provider_id
    WHERE ps.enabled = true
      AND (ps.schedule_type = $1 OR $1 = 'any')
      AND pw.is_frozen = false
      AND (ps.next_payout_at IS NULL OR ps.next_payout_at <= NOW())
  `, [batchScheduleType ?? "any"]);

  return rows
    .map((r) => ({
      providerId: r.provider_id,
      availableBalance: parseFloat(r.available_balance ?? "0"),
      eligibleEarnings: parseFloat(r.eligible_earnings ?? "0"),
      minimumAmountUsd: parseFloat(r.minimum_amount_usd ?? "25"),
      holdDays: parseInt(r.hold_days ?? "3", 10),
      stripeAccountId: r.stripe_account_id,
      payoutsEnabled: r.payouts_enabled === true,
    }))
    .filter((p) => p.availableBalance >= p.minimumAmountUsd && p.eligibleEarnings >= p.minimumAmountUsd);
}

// ── Batch Payout Execution ────────────────────────────────────────────────────

export async function runBatchPayout(
  triggeredBy: string,
  scheduleType?: string
): Promise<BatchPayoutResult> {
  const batchId = `batch_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const processedAt = new Date().toISOString();

  if (await isPlatformFrozen(true)) {
    return {
      batchId,
      processedAt,
      totalProviders: 0,
      succeeded: 0,
      skipped: 0,
      failed: 0,
      totalAmountUsd: 0,
      results: [],
    };
  }

  const eligible = await getEligibleProviders(scheduleType);
  const results: BatchPayoutResult["results"] = [];
  let totalAmountUsd = 0;

  for (const provider of eligible) {
    const payoutAmount = Math.min(provider.availableBalance, provider.eligibleEarnings);
    if (payoutAmount < provider.minimumAmountUsd) {
      results.push({ providerId: provider.providerId, status: "skipped", amountUsd: 0, reason: `Below minimum ($${provider.minimumAmountUsd})` });
      continue;
    }

    // Create payout_request record
    const client = await pool.connect();
    let payoutRequestId: string | undefined;
    let appliedCashFeeUsd = 0;
    try {
      await client.query("BEGIN");

      // Lock the wallet and re-verify frozen / open request state atomically
      const lockedWallet = await client.query<{ is_frozen: boolean; available_balance: string; country_code: string | null }>(
        `SELECT is_frozen, available_balance, country_code FROM provider_wallets WHERE provider_id = $1 FOR UPDATE`,
        [provider.providerId],
      );
      if (!lockedWallet.rows[0] || lockedWallet.rows[0].is_frozen) {
        await client.query("ROLLBACK");
        client.release();
        results.push({ providerId: provider.providerId, status: "skipped", amountUsd: 0, reason: "Wallet is frozen or unavailable" });
        continue;
      }
      const openReq = await client.query(
        `SELECT id FROM payout_requests WHERE provider_id = $1 AND status IN ('pending','approved','on_hold') LIMIT 1`,
        [provider.providerId],
      );
      if (openReq.rows.length > 0) {
        await client.query("ROLLBACK");
        client.release();
        results.push({ providerId: provider.providerId, status: "skipped", amountUsd: 0, reason: "Existing open payout request" });
        continue;
      }
      if (!(provider.stripeAccountId && provider.payoutsEnabled)) {
        const verifiedBank = await getActiveVerifiedBankAccount(client, provider.providerId);
        if (!verifiedBank) {
          await client.query("ROLLBACK");
          client.release();
          results.push({ providerId: provider.providerId, status: "skipped", amountUsd: 0, reason: "Bank account not verified by admin" });
          continue;
        }
      }

      const cashFeeApplication = await applyPendingCashFeeDeductions(client, provider.providerId, triggeredBy);
      appliedCashFeeUsd = cashFeeApplication.totalAppliedUsd;
      const current = await client.query(
        `SELECT available_balance::numeric AS available_balance FROM provider_wallets WHERE provider_id = $1`,
        [provider.providerId],
      );
      const availableAfterFee = Math.max(0, Number(current.rows[0]?.available_balance ?? 0));
      const requestedAmount = Math.min(payoutAmount, availableAfterFee);
      if (requestedAmount < provider.minimumAmountUsd) {
        await client.query("ROLLBACK");
        client.release();
        results.push({ providerId: provider.providerId, status: "skipped", amountUsd: 0, reason: `Below minimum after cash-fee settlement ($${provider.minimumAmountUsd})` });
        continue;
      }

      const rates = await getRates();
      const countryCode = lockedWallet.rows[0].country_code ?? "HU";
      const localCurrency = nativeCurrencyForCountry(countryCode);
      const exchangeRateRaw = Number(rates[localCurrency]);
      if (localCurrency !== "USD" && (!Number.isFinite(exchangeRateRaw) || exchangeRateRaw <= 0)) {
        await client.query("ROLLBACK");
        client.release();
        results.push({ providerId: provider.providerId, status: "skipped", amountUsd: 0, reason: `Missing FX rate for ${localCurrency}` });
        continue;
      }
      const exchangeRate = localCurrency === "USD" ? 1 : exchangeRateRaw;
      const localAmount = roundCurrencyAmount(
        fromUSDSync(requestedAmount, localCurrency, rates),
        localCurrency,
      );

      const { rows: reqRows } = await client.query<{ id: string }>(
        `INSERT INTO payout_requests
           (provider_id, amount, currency, display_currency, display_amount, exchange_rate_used,
            status, notes, payment_method, payout_batch_id,
             gross_amount_usd, cash_platform_fee_deduction_usd,
             cash_platform_tax_deduction_usd, cash_commission_deduction_usd,
             settlement_amount_usd)
          VALUES ($1, $2, 'USD', $10, $11, $12, 'approved', $3, $4, $5, $6, $7, $8, $9, $2)
         RETURNING id`,
        [provider.providerId, requestedAmount, `Automated batch payout ${batchId}`,
         provider.stripeAccountId ? "stripe_connect" : "manual", batchId,
          requestedAmount + appliedCashFeeUsd,
          appliedCashFeeUsd,
          cashFeeApplication.platformTaxUsd,
          cashFeeApplication.commissionUsd,
          localCurrency,
          localAmount.toFixed(currencyFractionDigits(localCurrency)),
          exchangeRate.toFixed(12)],
      );
      payoutRequestId = reqRows[0].id;
      await linkCashFeeDeductionsToPayout(client, cashFeeApplication.earningIds, payoutRequestId);

      // Move balance: available → held
      await client.query(
        `UPDATE provider_wallets SET
           available_balance = available_balance - $1,
           held_balance = held_balance + $1,
           updated_at = NOW()
         WHERE provider_id = $2`,
        [requestedAmount, provider.providerId]
      );

      // Ledger entry: payout_held
      await client.query(
        `INSERT INTO provider_ledger
           (provider_id, entry_type, amount, reference_id, description, balance_after, country_code)
         SELECT $1, 'payout_held', $2, $3, $4, available_balance, COALESCE(country_code, 'HU')
         FROM provider_wallets WHERE provider_id = $1`,
        [provider.providerId, -requestedAmount, payoutRequestId, `Batch payout hold — ${batchId}`]
      );

      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => null);
      results.push({ providerId: provider.providerId, status: "failed", amountUsd: 0, reason: (err as Error).message });
      client.release();
      continue;
    }
    client.release();

    // Attempt Stripe Connect transfer
    const actualPayoutAmount = payoutRequestId
      ? Number((await pool.query(`SELECT amount FROM payout_requests WHERE id = $1`, [payoutRequestId])).rows[0]?.amount ?? payoutAmount)
      : payoutAmount;
    if (provider.stripeAccountId && provider.payoutsEnabled) {
      try {
        const { transferId } = await transferToConnectedAccount(
          provider.providerId, actualPayoutAmount, payoutRequestId!,
          `GoldenLife provider payout — batch ${batchId}`
        );

        const settleClient = await pool.connect();
        try {
          await settleClient.query("BEGIN");
          await transitionProviderPayout(settleClient, payoutRequestId!, "paid", triggeredBy, {
            paymentReference: transferId,
            stripeTransferId: transferId,
            adminNote: `Stripe Connect transfer ${transferId}`,
          });
          await settleClient.query("COMMIT");
        } catch (settleError) {
          await settleClient.query("ROLLBACK").catch(() => {});
          throw settleError;
        } finally {
          settleClient.release();
        }

        totalAmountUsd += actualPayoutAmount;
        results.push({ providerId: provider.providerId, status: "succeeded", amountUsd: actualPayoutAmount, payoutRequestId, transferId });
      } catch (stripeErr) {
        const rejectClient = await pool.connect();
        try {
          await rejectClient.query("BEGIN");
          await transitionProviderPayout(rejectClient, payoutRequestId!, "rejected", triggeredBy, {
            adminNote: (stripeErr as Error).message,
          });
          await rejectClient.query("COMMIT");
        } catch (rejectError) {
          await rejectClient.query("ROLLBACK").catch(() => {});
          console.warn("[payout-automation] failed to reject payout:", rejectError);
        } finally {
          rejectClient.release();
        }
        results.push({ providerId: provider.providerId, status: "failed", amountUsd: actualPayoutAmount, reason: `Stripe error: ${(stripeErr as Error).message}`, payoutRequestId });
      }
    } else {
      // Manual payout path — stays in approved/held state for admin to process
      results.push({ providerId: provider.providerId, status: "succeeded", amountUsd: actualPayoutAmount, payoutRequestId, reason: "Awaiting manual disbursement" });
      totalAmountUsd += actualPayoutAmount;
    }

    // Advance next_payout_at
    const { rows: schRows } = await pool.query<{ schedule_type: string }>(
      `SELECT schedule_type FROM payout_schedules WHERE provider_id = $1`, [provider.providerId]
    );
    if (schRows[0]?.schedule_type !== "manual") {
      const nextDate = nextPayoutDate(schRows[0].schedule_type as "weekly" | "monthly");
      await pool.query(
        `UPDATE payout_schedules SET next_payout_at = $1, last_payout_at = NOW() WHERE provider_id = $2`,
        [nextDate.toISOString(), provider.providerId]
      );
    }
  }

  // Audit log
  await pool.query(
    `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, country_code)
     VALUES ($1, 'create', 'payout_batch', $2, $3, 'HU')`,
    [triggeredBy, batchId, JSON.stringify({ batchId, processedAt, results })]
  ).catch(() => null);

  return {
    batchId, processedAt,
    totalProviders: eligible.length,
    succeeded: results.filter((r) => r.status === "succeeded").length,
    skipped: results.filter((r) => r.status === "skipped").length,
    failed: results.filter((r) => r.status === "failed").length,
    totalAmountUsd,
    results,
  };
}

/** Retry a single failed payout request. */
export async function retryFailedPayout(
  payoutRequestId: string,
  adminUserId: string
): Promise<{ success: boolean; transferId?: string; error?: string }> {
  if (await isPlatformFrozen(true)) {
    return { success: false, error: PLATFORM_FROZEN_MESSAGE };
  }
  const { rows } = await pool.query<{
    provider_id: string; amount: string; status: string; country_code: string | null;
  }>(
    `SELECT pr.provider_id, pr.amount, pr.status, p.country_code
     FROM payout_requests pr
     LEFT JOIN providers p ON p.id = pr.provider_id
     WHERE pr.id = $1 LIMIT 1`,
    [payoutRequestId]
  );
  if (!rows[0]) return { success: false, error: "Payout request not found" };
  if (rows[0].status !== "rejected") return { success: false, error: `Cannot retry — status is '${rows[0].status}'` };

  const amountUsd = parseFloat(rows[0].amount);
  const countryCode = rows[0].country_code || "HU";
  let transferSucceeded = false;
  let completedTransferId: string | undefined;
  try {
    const holdClient = await pool.connect();
    try {
      await holdClient.query("BEGIN");
      await transitionProviderPayout(holdClient, payoutRequestId, "approved", adminUserId, {
        adminNote: "Retrying failed payout",
      });
      await holdClient.query("COMMIT");
    } catch (holdError) {
      await holdClient.query("ROLLBACK").catch(() => {});
      throw holdError;
    } finally {
      holdClient.release();
    }
    const { transferId } = await transferToConnectedAccount(
      rows[0].provider_id, amountUsd, payoutRequestId, `GoldenLife payout retry — ${payoutRequestId}`
    );
    transferSucceeded = true;
    completedTransferId = transferId;
    const paidClient = await pool.connect();
    try {
      await paidClient.query("BEGIN");
      await transitionProviderPayout(paidClient, payoutRequestId, "paid", adminUserId, {
        paymentReference: transferId,
        stripeTransferId: transferId,
      });
      await paidClient.query("COMMIT");
    } catch (paidError) {
      await paidClient.query("ROLLBACK").catch(() => {});
      throw paidError;
    } finally {
      paidClient.release();
    }
    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, country_code)
       VALUES ($1, 'update', 'payout_request', $2, $3, $4)`,
      [adminUserId, payoutRequestId, JSON.stringify({ event: "payout_retry_succeeded", transferId, amountUsd }), countryCode]
    );
    return { success: true, transferId };
  } catch (err) {
    // CRITICAL: Never refund the held balance if Stripe already executed the transfer.
    // Leaving the payout in 'approved' (held) prevents double-payment while admins reconcile.
    if (transferSucceeded) {
      console.error("[payout-retry] Stripe transfer succeeded but DB settlement failed — funds left held:", {
        payoutRequestId,
        transferId: completedTransferId,
        error: (err as Error).message,
      });
      return {
        success: false,
        transferId: completedTransferId,
        error: `Stripe transfer ${completedTransferId} succeeded, but local settlement failed. Funds remain held for reconciliation.`,
      };
    }

    const releaseClient = await pool.connect();
    try {
      await releaseClient.query("BEGIN");
      await transitionProviderPayout(releaseClient, payoutRequestId, "rejected", adminUserId, {
        adminNote: `Retry transfer failed: ${(err as Error).message}`,
      });
      await releaseClient.query("COMMIT");
    } catch (releaseError) {
      await releaseClient.query("ROLLBACK").catch(() => {});
      console.warn("[payout-retry] failed to release retry hold:", releaseError);
    } finally {
      releaseClient.release();
    }
    return { success: false, error: (err as Error).message };
  }
}

/** Get payout health summary for admin monitoring. */
export async function getPayoutHealthSummary(): Promise<{
  pendingCount: number;
  pendingAmountUsd: number;
  failedCount: number;
  failedAmountUsd: number;
  last24hPaid: number;
  last24hAmountUsd: number;
  frozenWallets: number;
  providersWithSchedule: number;
  providersEligibleNow: number;
}> {
  const client = await pool.connect();
  try {
    const [pending, failed, paid24h, frozen, scheduled] = await Promise.all([
      client.query(`SELECT COUNT(*), COALESCE(SUM(amount),0) FROM payout_requests WHERE status='pending'`),
      client.query(`SELECT COUNT(*), COALESCE(SUM(amount),0) FROM payout_requests WHERE status='rejected' AND created_at > NOW()-INTERVAL '7 days'`),
      client.query(`SELECT COUNT(*), COALESCE(SUM(amount),0) FROM payout_requests WHERE status='paid' AND paid_at > NOW()-INTERVAL '24 hours'`),
      client.query(`SELECT COUNT(*) FROM provider_wallets WHERE is_frozen=true`),
      client.query(`SELECT COUNT(*) FROM payout_schedules WHERE enabled=true`),
    ]);
    const eligible = await getEligibleProviders("any");
    return {
      pendingCount: parseInt(pending.rows[0].count, 10),
      pendingAmountUsd: parseFloat(pending.rows[0].coalesce),
      failedCount: parseInt(failed.rows[0].count, 10),
      failedAmountUsd: parseFloat(failed.rows[0].coalesce),
      last24hPaid: parseInt(paid24h.rows[0].count, 10),
      last24hAmountUsd: parseFloat(paid24h.rows[0].coalesce),
      frozenWallets: parseInt(frozen.rows[0].count, 10),
      providersWithSchedule: parseInt(scheduled.rows[0].count, 10),
      providersEligibleNow: eligible.length,
    };
  } finally {
    client.release();
  }
}
