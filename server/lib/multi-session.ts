import { allocateRoundedCurrencyAmounts } from "../../shared/currency";
import { round2, roundBookingAmount } from "./math";
import {
  quoteRefundWithRule,
  PARTIAL_REFUND_PERCENT,
  type ActorRole,
  type RefundRule,
} from "./appointmentActions";

export interface SeriesSessionRecord {
  id: string;
  appointmentNumber?: string | null;
  parentAppointmentId?: string | null;
  date: string;
  startTime: string;
  endTime?: string | null;
  status: string;
  startAt?: Date | string | null;
  endAt?: Date | string | null;
  visitType?: string | null;
  totalAmount?: string | number | null;
  finalTotalUsd?: string | number | null;
  bookingCurrency?: string | null;
  displayCurrency?: string | null;
  countryCode?: string | null;
  paymentStatus?: string | null;
  refundStatus?: string | null;
  refundAmount?: string | number | null;
}

export interface SeriesShareBreakdown {
  bookingCurrency: string;
  bookingTotal: number;
  paymentTotalUsd: number;
  paidAmountUsd: number;
  alreadyRefundedUsd: number;
  remainingRefundableUsd: number;
  remainingRefundableLocal: number;
  paymentMethod: string;
  usdToLocal: (usd: number) => number;
  perSession: Map<
    string,
    {
      sessionIndex: number;
      isParent: boolean;
      shareLocal: number;
      paidShareLocal: number;
      paidShareUsd: number;
    }
  >;
}

/**
 * Resolves the effective payment status for a single session in a single- or
 * multi-session booking using the session's own refund state and the root
 * payment record.
 */
export function resolveSessionPaymentStatus(input: {
  session?: {
    paymentStatus?: string | null;
    refundStatus?: string | null;
    refundAmount?: string | number | null;
  } | null;
  rootPayment?: {
    status?: string | null;
    paidAmountUsd?: string | number | null;
  } | null;
}): string {
  const { session, rootPayment } = input;
  const rawRoot = String(rootPayment?.status ?? "").trim().toLowerCase();
  const rawSessionPayment = String(session?.paymentStatus ?? "").trim().toLowerCase();
  const refundStatus = String(session?.refundStatus ?? "").trim().toLowerCase();
  const refundAmount = Number(session?.refundAmount ?? 0);

  if (refundStatus === "processed" && (refundAmount > 0 || rawRoot === "refunded")) {
    return "refunded";
  }
  if (refundStatus === "failed") {
    return "failed";
  }
  if (rawRoot === "refunded") {
    return "refunded";
  }
  if (rawRoot === "partially_refunded") {
    // Another session in the series was refunded; this unrefunded session remains paid
    return "paid";
  }
  if (rawRoot) {
    return rawRoot === "completed" ? "paid" : rawRoot;
  }
  if (rawSessionPayment) {
    return rawSessionPayment === "completed" ? "paid" : rawSessionPayment;
  }
  return "pending";
}

export function computeSeriesSessionShares(input: {
  sessions: SeriesSessionRecord[];
  root: SeriesSessionRecord;
  payment?: any | null;
}): SeriesShareBreakdown {
  const { sessions, root, payment } = input;
  const n = Math.max(1, sessions.length);
  const bookingCurrency = String(
    root?.bookingCurrency ?? root?.displayCurrency ?? payment?.displayCurrency ?? "USD",
  ).toUpperCase();

  const rawTotal =
    Number(root?.totalAmount ?? 0) > 0
      ? Number(root.totalAmount)
      : Number(payment?.displayAmount ?? 0);
  const bookingTotal = roundBookingAmount(rawTotal, bookingCurrency);
  const paymentTotalUsd = Math.max(
    0,
    Number(payment?.amount ?? root?.finalTotalUsd ?? 0),
  );
  const paidAmountUsd = Math.max(0, Number(payment?.paidAmountUsd ?? 0));
  const alreadyRefundedUsd = Math.max(0, Number(payment?.refundedAmount ?? 0));
  const remainingRefundableUsd = Math.max(
    0,
    round2(paidAmountUsd - alreadyRefundedUsd),
  );

  const usdToLocal = (usd: number): number => {
    const safeUsd = Math.max(0, round2(usd));
    if (safeUsd <= 0) return 0;
    if (bookingCurrency === "USD") return safeUsd;
    if (paymentTotalUsd > 0 && Math.abs(safeUsd - paymentTotalUsd) <= 0.01) {
      return bookingTotal;
    }
    if (paymentTotalUsd > 0 && bookingTotal > 0) {
      return roundBookingAmount(
        bookingTotal * (safeUsd / paymentTotalUsd),
        bookingCurrency,
      );
    }
    const finalTotalUsd = Number(root?.finalTotalUsd ?? 0);
    if (finalTotalUsd > 0 && bookingTotal > 0) {
      if (Math.abs(safeUsd - finalTotalUsd) <= 0.01) return bookingTotal;
      return roundBookingAmount(
        bookingTotal * (safeUsd / finalTotalUsd),
        bookingCurrency,
      );
    }
    return safeUsd;
  };

  const remainingRefundableLocal = payment
    ? usdToLocal(remainingRefundableUsd)
    : 0;
  const paidLocalTotal = payment ? usdToLocal(paidAmountUsd) : 0;

  const shareLocalArr = allocateRoundedCurrencyAmounts(
    Array(n).fill(n > 0 ? bookingTotal / n : 0),
    bookingCurrency,
    bookingTotal,
  );
  const paidShareUsdArr = allocateRoundedCurrencyAmounts(
    Array(n).fill(n > 0 ? paidAmountUsd / n : 0),
    "USD",
    paidAmountUsd,
  );
  const paidShareLocalArr = allocateRoundedCurrencyAmounts(
    Array(n).fill(n > 0 ? paidLocalTotal / n : 0),
    bookingCurrency,
    paidLocalTotal,
  );

  const perSession = new Map<
    string,
    {
      sessionIndex: number;
      isParent: boolean;
      shareLocal: number;
      paidShareLocal: number;
      paidShareUsd: number;
    }
  >();

  sessions.forEach((s, idx) => {
    perSession.set(s.id, {
      sessionIndex: idx + 1,
      isParent: !s.parentAppointmentId,
      shareLocal: shareLocalArr[idx] ?? 0,
      paidShareLocal: paidShareLocalArr[idx] ?? 0,
      paidShareUsd: paidShareUsdArr[idx] ?? 0,
    });
  });

  const paymentMethod = String(
    payment?.paymentMethod ?? (root as any)?.paymentMethod ?? "card",
  ).toLowerCase();

  return {
    bookingCurrency,
    bookingTotal,
    paymentTotalUsd,
    paidAmountUsd,
    alreadyRefundedUsd,
    remainingRefundableUsd,
    remainingRefundableLocal,
    paymentMethod,
    usdToLocal,
    perSession,
  };
}

export interface PlannedSessionRefund {
  sessionId: string;
  shareLocal: number;
  paidShareLocal: number;
  paidShareUsd: number;
  refundUsd: number;
  refundLocal: number;
  policy: string;
  reason: string;
  hoursBeforeStart: number | null;
}

export function planMultiSessionCancellationRefund(input: {
  shares: SeriesShareBreakdown;
  targetSessions: SeriesSessionRecord[];
  actorRole: ActorRole;
  refundRule: RefundRule | null;
  hoursBySessionId: Record<string, number | null>;
  hasPayment: boolean;
}): {
  totalRefundUsd: number;
  totalRefundLocal: number;
  combinedPolicy: string;
  combinedReason: string;
  perSession: PlannedSessionRefund[];
} {
  const { shares, targetSessions, actorRole, refundRule, hoursBySessionId, hasPayment } = input;
  const pct =
    refundRule?.partial_refund_percent != null
      ? Number(refundRule.partial_refund_percent) / 100
      : PARTIAL_REFUND_PERCENT;

  const rawPlans = targetSessions.map((s) => {
    const share = shares.perSession.get(s.id) ?? {
      sessionIndex: 1,
      isParent: true,
      shareLocal: 0,
      paidShareLocal: 0,
      paidShareUsd: 0,
    };
    const hours = hoursBySessionId[s.id] ?? null;
    const paidBaseLocal = hasPayment ? share.paidShareLocal : 0;
    const quote = quoteRefundWithRule(
      {
        action: "cancel",
        actorRole,
        totalPaid: paidBaseLocal,
        currency: shares.bookingCurrency,
        hoursBeforeStart: hours,
      },
      refundRule,
    );

    let sessionRefundUsd = 0;
    if (hasPayment && share.paidShareUsd > 0) {
      if (quote.policy === "full" || quote.policy === "provider_full") {
        sessionRefundUsd = share.paidShareUsd;
      } else if (quote.policy === "partial") {
        sessionRefundUsd = Math.min(
          share.paidShareUsd,
          round2(share.paidShareUsd * pct),
        );
      }
    }

    return {
      sessionId: s.id,
      shareLocal: share.shareLocal,
      paidShareLocal: share.paidShareLocal,
      paidShareUsd: share.paidShareUsd,
      rawRefundUsd: sessionRefundUsd,
      rawRefundLocal: quote.amount,
      policy: quote.policy,
      reason: quote.reason,
      hoursBeforeStart: hours,
    };
  });

  const requestedTotalUsd = round2(
    rawPlans.reduce((sum, p) => sum + p.rawRefundUsd, 0),
  );
  const totalRefundUsd = hasPayment
    ? Math.min(shares.remainingRefundableUsd, requestedTotalUsd)
    : 0;

  // Allocate exact USD and local amounts across target sessions so per-session
  // rows never drift by 1 cent or 1 minor unit against the aggregate refund.
  const perSessionUsd =
    requestedTotalUsd > 0 && totalRefundUsd > 0
      ? allocateRoundedCurrencyAmounts(
          rawPlans.map((p) =>
            totalRefundUsd === requestedTotalUsd
              ? p.rawRefundUsd
              : (p.rawRefundUsd / requestedTotalUsd) * totalRefundUsd,
          ),
          "USD",
          totalRefundUsd,
        )
      : rawPlans.map(() => 0);

  const totalRefundLocal =
    totalRefundUsd > 0 ? shares.usdToLocal(totalRefundUsd) : 0;

  const rawLocalSum = rawPlans.reduce((sum, p) => sum + p.rawRefundLocal, 0);
  const perSessionLocal =
    totalRefundLocal > 0 && rawLocalSum > 0
      ? allocateRoundedCurrencyAmounts(
          rawPlans.map((p) => (p.rawRefundLocal / rawLocalSum) * totalRefundLocal),
          shares.bookingCurrency,
          totalRefundLocal,
        )
      : totalRefundLocal > 0
        ? allocateRoundedCurrencyAmounts(
            perSessionUsd.map((usd) =>
              totalRefundUsd > 0 ? (usd / totalRefundUsd) * totalRefundLocal : 0,
            ),
            shares.bookingCurrency,
            totalRefundLocal,
          )
        : rawPlans.map(() => 0);

  const policies = new Set(rawPlans.map((p) => p.policy));
  let combinedPolicy = "none";
  if (totalRefundUsd <= 0 && totalRefundLocal <= 0) {
    combinedPolicy = "none";
  } else if (policies.size === 1) {
    combinedPolicy = rawPlans[0].policy;
  } else if (actorRole === "provider" || actorRole === "admin") {
    combinedPolicy = "provider_full";
  } else {
    combinedPolicy = "partial";
  }

  const combinedReason =
    rawPlans.length === 1
      ? rawPlans[0].reason
      : totalRefundUsd <= 0
        ? rawPlans[0]?.reason || "No refund applies based on the cancellation policy."
        : combinedPolicy === "full" || combinedPolicy === "provider_full"
          ? rawPlans[0]?.reason || "Full refund for selected sessions."
          : "Combined refund calculated per session based on time remaining before each session.";

  return {
    totalRefundUsd,
    totalRefundLocal,
    combinedPolicy,
    combinedReason,
    perSession: rawPlans.map((p, idx) => ({
      sessionId: p.sessionId,
      shareLocal: p.shareLocal,
      paidShareLocal: p.paidShareLocal,
      paidShareUsd: p.paidShareUsd,
      refundUsd: perSessionUsd[idx] ?? 0,
      refundLocal: perSessionLocal[idx] ?? 0,
      policy: p.policy,
      reason: p.reason,
      hoursBeforeStart: p.hoursBeforeStart,
    })),
  };
}
