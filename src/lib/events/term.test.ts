/**
 * term.ts (Dec 11, 2026; call 14): the term starts Aug 1 or Jan 1 at
 * midnight in Indianapolis. Run with:
 *   node --test src/lib/events/term.test.ts
 */

import assert from "node:assert/strict";
import test from "node:test";

const spec = "./term.ts";
const { termStartMs, termStartLabel } = (await import(spec)) as typeof import("./term");

// Local midnights as UTC: Jan 1 is EST (-5 h), Aug 1 is EDT (-4 h).
const JAN1_2026 = Date.parse("2026-01-01T05:00:00.000Z");
const AUG1_2026 = Date.parse("2026-08-01T04:00:00.000Z");
const JAN1_2027 = Date.parse("2027-01-01T05:00:00.000Z");

test("Jul 31 23:59 Indy -> the term began Jan 1", () => {
  const now = Date.parse("2026-08-01T03:59:00.000Z"); // Jul 31, 23:59 EDT
  assert.equal(termStartMs(now), JAN1_2026);
  assert.equal(termStartLabel(now), "Jan 1");
});

test("Aug 1 00:00 Indy -> Aug 1", () => {
  assert.equal(termStartMs(AUG1_2026), AUG1_2026);
  assert.equal(termStartLabel(AUG1_2026), "Aug 1");
});

test("Dec 31 23:59 Indy -> Aug 1", () => {
  const now = Date.parse("2027-01-01T04:59:00.000Z"); // Dec 31, 23:59 EST
  assert.equal(termStartMs(now), AUG1_2026);
  assert.equal(termStartLabel(now), "Aug 1");
});

test("Jan 1 00:00 Indy -> Jan 1 of the new year", () => {
  assert.equal(termStartMs(JAN1_2027), JAN1_2027);
  assert.equal(termStartLabel(JAN1_2027), "Jan 1");
});

test("clock-change days: the spring and fall changes keep their term", () => {
  // Mar 8, 2026, 03:30 EDT (just after the spring change).
  assert.equal(termStartMs(Date.parse("2026-03-08T07:30:00.000Z")), JAN1_2026);
  // Nov 1, 2026, 01:30 (the hour that happens twice).
  assert.equal(termStartMs(Date.parse("2026-11-01T06:30:00.000Z")), AUG1_2026);
});

test("UTC midnight is not Indy midnight", () => {
  // Aug 1 00:30 UTC is still Jul 31 in Indianapolis.
  assert.equal(termStartMs(Date.parse("2026-08-01T00:30:00.000Z")), JAN1_2026);
  // Jan 1 02:00 UTC is still Dec 31 in Indianapolis.
  assert.equal(termStartMs(Date.parse("2027-01-01T02:00:00.000Z")), AUG1_2026);
  // Jan 1 05:00 UTC is Indy midnight.
  assert.equal(termStartMs(Date.parse("2027-01-01T05:00:00.000Z")), JAN1_2027);
});

test("the start is never after now", () => {
  for (let ms = Date.parse("2026-01-01T00:00:00Z"); ms < Date.parse("2027-02-01T00:00:00Z"); ms += 86_400_000 / 3) {
    const start = termStartMs(ms);
    assert.ok(start <= ms, new Date(ms).toISOString());
    assert.ok(ms - start < 215 * 86_400_000, "never more than seven months back");
  }
});
