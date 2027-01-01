import assert from "node:assert/strict";
import { pool } from "../db";
import {
  getPlatformCircuitBreakerState,
  invalidatePlatformCircuitBreakerCache,
  parseCircuitBreakerState,
  rejectIfPlatformFrozen,
  PLATFORM_FROZEN_MESSAGE,
} from "../lib/circuit-breaker";

async function runTests() {
  // 1. Pure parser defaults and malformed payloads
  assert.deepEqual(parseCircuitBreakerState(null), {
    frozen: false,
    reason: null,
    frozenAt: null,
    frozenBy: null,
    frozenByName: null,
  });

  assert.deepEqual(parseCircuitBreakerState("{bad-json"), {
    frozen: false,
    reason: null,
    frozenAt: null,
    frozenBy: null,
    frozenByName: null,
  });

  const parsedFrozen = parseCircuitBreakerState(
    JSON.stringify({
      frozen: true,
      reason: "Suspicious activity",
      frozenAt: "2027-01-01T10:00:00.000Z",
      frozenBy: "admin-1",
      frozenByName: "Admin User",
    }),
  );
  assert.equal(parsedFrozen.frozen, true);
  assert.equal(parsedFrozen.reason, "Suspicious activity");
  assert.equal(parsedFrozen.frozenBy, "admin-1");

  // 2. Database-backed lookup + Express rejection + cache invalidation
  const originalQuery = pool.query.bind(pool);
  let dbFrozen = true;
  let queryCount = 0;

  (pool as any).query = async () => {
    queryCount += 1;
    return {
      rows: [
        {
          value: JSON.stringify({
            frozen: dbFrozen,
            reason: dbFrozen ? "Emergency freeze" : null,
            frozenAt: dbFrozen ? "2027-01-01T10:00:00.000Z" : null,
            frozenBy: "admin-1",
            frozenByName: "Admin",
          }),
        },
      ],
    };
  };

  try {
    invalidatePlatformCircuitBreakerCache();
    const state1 = await getPlatformCircuitBreakerState();
    assert.equal(state1.frozen, true);
    assert.equal(queryCount, 1);

    // Cached read avoids duplicate DB call within TTL
    const stateCached = await getPlatformCircuitBreakerState();
    assert.equal(stateCached.frozen, true);
    assert.equal(queryCount, 1);

    // Verify 503 rejection payload does NOT leak internal admin reason
    let statusCode: number | null = null;
    let bodyJson: any = null;
    const mockRes: any = {
      status(code: number) {
        statusCode = code;
        return this;
      },
      json(payload: any) {
        bodyJson = payload;
        return this;
      },
    };

    const rejected = await rejectIfPlatformFrozen(mockRes);
    assert.equal(rejected, true);
    assert.equal(statusCode, 503);
    assert.equal(bodyJson.code, "PLATFORM_FROZEN");
    assert.equal(bodyJson.frozen, true);
    assert.equal(bodyJson.message, PLATFORM_FROZEN_MESSAGE);
    assert.equal("reason" in bodyJson, false);

    // Unfreeze + invalidate cache -> immediately allows requests
    dbFrozen = false;
    invalidatePlatformCircuitBreakerCache();

    let nextStatus: number | null = null;
    const mockResOpen: any = {
      status(code: number) {
        nextStatus = code;
        return this;
      },
      json() {
        return this;
      },
    };
    const rejectedAfterUnfreeze = await rejectIfPlatformFrozen(mockResOpen);
    assert.equal(rejectedAfterUnfreeze, false);
    assert.equal(nextStatus, null);
    assert.equal(queryCount, 2);
  } finally {
    (pool as any).query = originalQuery;
    invalidatePlatformCircuitBreakerCache();
  }

  console.log("All circuit-breaker tests passed.");
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
