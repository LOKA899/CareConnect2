import assert from "node:assert/strict";
import {
  computeSeriesSessionShares,
  planMultiSessionCancellationRefund,
  resolveSessionPaymentStatus,
  type SeriesSessionRecord,
} from "../lib/multi-session";

// Case 1: 3-session HUF/USD series — exact rounding split & single / multi / all cancellation
const sessions3: SeriesSessionRecord[] = [
  {
    id: "sess-1",
    parentAppointmentId: null,
    date: "2027-05-10",
    startTime: "09:00",
    endTime: "10:00",
    status: "confirmed",
    totalAmount: "10000",
    finalTotalUsd: "25.00",
    bookingCurrency: "HUF",
    countryCode: "HU",
  },
  {
    id: "sess-2",
    parentAppointmentId: "sess-1",
    date: "2027-05-17",
    startTime: "09:00",
    endTime: "10:00",
    status: "confirmed",
    totalAmount: "0",
    bookingCurrency: "HUF",
    countryCode: "HU",
  },
  {
    id: "sess-3",
    parentAppointmentId: "sess-1",
    date: "2027-05-24",
    startTime: "09:00",
    endTime: "10:00",
    status: "confirmed",
    totalAmount: "0",
    bookingCurrency: "HUF",
    countryCode: "HU",
  },
];

const paymentFull = {
  id: "pay-1",
  amount: "25.00",
  paidAmountUsd: "25.00",
  refundedAmount: "0.00",
  displayAmount: "10000",
  displayCurrency: "HUF",
  paymentMethod: "card",
};

const shares3 = computeSeriesSessionShares({
  sessions: sessions3,
  root: sessions3[0],
  payment: paymentFull,
});

assert.equal(shares3.bookingCurrency, "HUF");
assert.equal(shares3.bookingTotal, 10000);
assert.equal(shares3.remainingRefundableUsd, 25);

const sumShareLocal = Array.from(shares3.perSession.values()).reduce((s, v) => s + v.shareLocal, 0);
const sumShareUsd = Number(
  Array.from(shares3.perSession.values())
    .reduce((s, v) => s + v.paidShareUsd, 0)
    .toFixed(2),
);
assert.equal(sumShareLocal, 10000, "Per-session local shares sum exactly to 10000 HUF");
assert.equal(sumShareUsd, 25, "Per-session USD shares sum exactly to $25.00");

// Cancel only the 2nd (child) session with >= 24h notice -> full refund of session 2's share (~$8.33 / 3333 HUF)
const cancelOnePlan = planMultiSessionCancellationRefund({
  shares: shares3,
  targetSessions: [sessions3[1]],
  actorRole: "patient",
  refundRule: null,
  hoursBySessionId: { "sess-2": 72 },
  hasPayment: true,
});
assert.equal(cancelOnePlan.combinedPolicy, "full");
assert.equal(cancelOnePlan.totalRefundUsd, shares3.perSession.get("sess-2")!.paidShareUsd);
assert.ok(cancelOnePlan.totalRefundLocal > 3300 && cancelOnePlan.totalRefundLocal < 3400);
assert.equal(cancelOnePlan.perSession.length, 1);
assert.equal(cancelOnePlan.perSession[0].refundLocal, cancelOnePlan.totalRefundLocal);

// Cancel 2 selected sessions (sess-2 partial 50%, sess-3 full 100%)
const cancelTwoMixedPlan = planMultiSessionCancellationRefund({
  shares: shares3,
  targetSessions: [sessions3[1], sessions3[2]],
  actorRole: "patient",
  refundRule: null,
  hoursBySessionId: { "sess-2": 10, "sess-3": 120 },
  hasPayment: true,
});
assert.equal(cancelTwoMixedPlan.perSession.length, 2);
assert.equal(cancelTwoMixedPlan.perSession[0].policy, "partial");
assert.equal(cancelTwoMixedPlan.perSession[1].policy, "full");
assert.equal(
  Number(cancelTwoMixedPlan.perSession.reduce((s, p) => s + p.refundUsd, 0).toFixed(2)),
  cancelTwoMixedPlan.totalRefundUsd,
);
assert.equal(
  cancelTwoMixedPlan.perSession.reduce((s, p) => s + p.refundLocal, 0),
  cancelTwoMixedPlan.totalRefundLocal,
);

// Cancel ALL 3 sessions -> total refund matches $25.00 / 10000 HUF exactly
const cancelAllPlan = planMultiSessionCancellationRefund({
  shares: shares3,
  targetSessions: sessions3,
  actorRole: "patient",
  refundRule: null,
  hoursBySessionId: { "sess-1": 48, "sess-2": 120, "sess-3": 192 },
  hasPayment: true,
});
assert.equal(cancelAllPlan.combinedPolicy, "full");
assert.equal(cancelAllPlan.totalRefundUsd, 25);
assert.equal(cancelAllPlan.totalRefundLocal, 10000);
assert.equal(
  cancelAllPlan.perSession.reduce((s, p) => s + p.refundLocal, 0),
  10000,
);

// Subsequent cancellation after sess-1 was already refunded (remainingRefundableUsd caps over-refunds)
const partialRefundedPayment = {
  ...paymentFull,
  refundedAmount: "8.34",
};
const sharesAfterFirst = computeSeriesSessionShares({
  sessions: sessions3,
  root: sessions3[0],
  payment: partialRefundedPayment,
});
assert.equal(sharesAfterFirst.remainingRefundableUsd, 16.66);

const cancelRemainingTwoPlan = planMultiSessionCancellationRefund({
  shares: sharesAfterFirst,
  targetSessions: [sessions3[1], sessions3[2]],
  actorRole: "provider",
  refundRule: null,
  hoursBySessionId: { "sess-2": 1, "sess-3": 2 },
  hasPayment: true,
});
assert.equal(cancelRemainingTwoPlan.combinedPolicy, "provider_full");
assert.equal(cancelRemainingTwoPlan.totalRefundUsd, 16.66);
assert.equal(
  Number(cancelRemainingTwoPlan.perSession.reduce((s, p) => s + p.refundUsd, 0).toFixed(2)),
  16.66,
);

// Unpaid cash booking -> zero refund even when provider cancels
const cashUnpaidShares = computeSeriesSessionShares({
  sessions: sessions3,
  root: sessions3[0],
  payment: { ...paymentFull, paidAmountUsd: "0.00", paymentMethod: "cash" },
});
const unpaidCancelPlan = planMultiSessionCancellationRefund({
  shares: cashUnpaidShares,
  targetSessions: sessions3,
  actorRole: "provider",
  refundRule: null,
  hoursBySessionId: { "sess-1": 48, "sess-2": 48, "sess-3": 48 },
  hasPayment: false,
});
assert.equal(unpaidCancelPlan.totalRefundUsd, 0);
assert.equal(unpaidCancelPlan.totalRefundLocal, 0);

// Zero-decimal IRR exact split check
const irrSessions: SeriesSessionRecord[] = [
  { id: "i1", parentAppointmentId: null, date: "2027-06-01", startTime: "10:00", status: "confirmed", totalAmount: "1000000", bookingCurrency: "IRR" },
  { id: "i2", parentAppointmentId: "i1", date: "2027-06-08", startTime: "10:00", status: "confirmed", totalAmount: "0", bookingCurrency: "IRR" },
  { id: "i3", parentAppointmentId: "i1", date: "2027-06-15", startTime: "10:00", status: "confirmed", totalAmount: "0", bookingCurrency: "IRR" },
];
const irrShares = computeSeriesSessionShares({
  sessions: irrSessions,
  root: irrSessions[0],
  payment: { amount: "20.00", paidAmountUsd: "20.00", refundedAmount: "0.00", displayAmount: "1000000", displayCurrency: "IRR", paymentMethod: "wallet" },
});
assert.equal(
  Array.from(irrShares.perSession.values()).reduce((s, v) => s + v.shareLocal, 0),
  1000000,
);

// Per-session payment status resolution across multi-session series
assert.equal(
  resolveSessionPaymentStatus({
    session: { paymentStatus: "completed", refundStatus: "none", refundAmount: "0" },
    rootPayment: { status: "paid", paidAmountUsd: "25.00" },
  }),
  "paid",
);
assert.equal(
  resolveSessionPaymentStatus({
    session: { paymentStatus: "pending", refundStatus: "none", refundAmount: "0" },
    rootPayment: { status: "pending", paidAmountUsd: "0.00" },
  }),
  "pending",
);
assert.equal(
  resolveSessionPaymentStatus({
    session: { paymentStatus: "completed", refundStatus: "processed", refundAmount: "8.33" },
    rootPayment: { status: "partially_refunded", paidAmountUsd: "25.00" },
  }),
  "refunded",
);
assert.equal(
  resolveSessionPaymentStatus({
    session: { paymentStatus: "completed", refundStatus: "none", refundAmount: "0" },
    rootPayment: { status: "partially_refunded", paidAmountUsd: "25.00" },
  }),
  "paid",
);
assert.equal(
  resolveSessionPaymentStatus({
    session: { paymentStatus: "completed", refundStatus: "failed", refundAmount: "0" },
    rootPayment: { status: "paid", paidAmountUsd: "25.00" },
  }),
  "failed",
);
assert.equal(
  resolveSessionPaymentStatus({
    session: { paymentStatus: "completed", refundStatus: null, refundAmount: null },
    rootPayment: null,
  }),
  "paid",
);

console.log("Multi-session cancellation and refund unit tests passed");
