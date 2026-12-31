/**
 * Regression tests for Availability breaks, buffer precedence, and minGap rules.
 *
 * Run: npx tsx server/tests/availability-breaks-buffers.test.ts
 */

import assert from "node:assert/strict";
import {
  effectiveWindow,
  violatesMinGap,
  type BufferSettings,
} from "../conflictEngine";

const baseBuffers: BufferSettings = {
  clinicBufferBefore: 5,
  clinicBufferAfter: 10,
  homeBufferBefore: 15,
  homeBufferAfter: 20,
  onlineBufferBefore: 0,
  onlineBufferAfter: 5,
  travelRadiusKm: 25,
};

// 1. effectiveWindow precedence: max(providerPracticeBuffer, scheduleTemplateBuffer, serviceBuffer)
{
  // Clinic: provider(5,10) vs template(0,15) vs service(10,5) => (10,15)
  const w = effectiveWindow("2026-06-01", "10:00", "10:30", "clinic", baseBuffers, 10, 5, 0, 15);
  assert.equal(w.effectiveStart, 10 * 60 - 10, "before buffer must take max(5, 0, 10) = 10");
  assert.equal(w.effectiveEnd, 10 * 60 + 30 + 15, "after buffer must take max(10, 15, 5) = 15");

  // Online: provider(0,5) vs template(10,0) vs service(0,0) => (10,5)
  const wOnline = effectiveWindow("2026-06-01", "14:00", "14:45", "online", baseBuffers, 0, 0, 10, 0);
  assert.equal(wOnline.effectiveStart, 14 * 60 - 10);
  assert.equal(wOnline.effectiveEnd, 14 * 60 + 45 + 5);

  // Home: provider(15,20) vs template(5,5) vs service(25,10) => (25,20)
  const wHome = effectiveWindow("2026-06-01", "09:00", "10:00", "home", baseBuffers, 25, 10, 5, 5);
  assert.equal(wHome.effectiveStart, 9 * 60 - 25);
  assert.equal(wHome.effectiveEnd, 10 * 60 + 20);
}

// 2. violatesMinGap symmetry and boundary conditions
{
  // Existing 10:00–10:30 (600..630), minGap = 15
  assert.equal(violatesMinGap(630, 660, 600, 630, 15), true, "back-to-back 10:30 after 10:00–10:30 violates 15m gap");
  assert.equal(violatesMinGap(644, 674, 600, 630, 15), true, "14m gap violates 15m minGap");
  assert.equal(violatesMinGap(645, 675, 600, 630, 15), false, "exact 15m gap is allowed");

  // Candidate BEFORE existing: 09:20–09:50 (560..590) before 10:00–10:30 (600..630)
  assert.equal(violatesMinGap(560, 590, 600, 630, 15), true, "10m gap before existing appointment violates 15m minGap");
  assert.equal(violatesMinGap(555, 585, 600, 630, 15), false, "15m gap before existing appointment is allowed");

  // Disabled minGap
  assert.equal(violatesMinGap(630, 660, 600, 630, 0), false, "minGap=0 allows touching intervals");
}

console.log("✅ availability breaks & buffers regression tests passed");
