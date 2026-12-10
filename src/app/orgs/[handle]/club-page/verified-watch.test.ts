/**
 * Tests for `verified-watch.ts` (B4, Dec 9, 2026): when the club page asks
 * the server again for its check, and when the Clubs tab's "away" counts.
 *
 * Run from this folder (the brackets in the path read as a glob otherwise):
 *   node --test verified-watch.test.ts
 */
import assert from "node:assert/strict";
import { test } from "node:test";

// A variable specifier, as up-next-memory.test.ts: `node --test` needs the
// ".ts", and the type check refuses a literal one.
const specifier = "./verified-watch.ts";
const w = (await import(specifier)) as typeof import("./verified-watch");
const { CLUBS_AWAY_MS, VERIFIED_RECHECK_MS, becameVerified, isDue, shouldRecheckVerified, watchesForCheck } = w;

const T = Date.parse("2026-12-09T18:00:00Z");

test("isDue: the gap counts from the mark; no mark is never due; a clock that went back is due", () => {
  assert.equal(isDue(T, T + 29_999, 30_000), false);
  assert.equal(isDue(T, T + 30_000, 30_000), true);
  assert.equal(isDue(null, T, 30_000), false);
  assert.equal(isDue(T, T - 5_000, 30_000), true);
  assert.equal(isDue(Number.NaN, T, 30_000), false);
});

test("the windows are 30 seconds (club page) and 60 seconds (Clubs tab)", () => {
  assert.equal(VERIFIED_RECHECK_MS, 30_000);
  assert.equal(CLUBS_AWAY_MS, 60_000);
});

test("only an officer of an unchecked club watches", () => {
  assert.equal(watchesForCheck(false, true), true);
  assert.equal(watchesForCheck(true, true), false, "checked: nothing to wait for");
  assert.equal(watchesForCheck(false, false), false, "members and visitors never ask");
  assert.equal(watchesForCheck(true, false), false);
});

test("a return asks again only when visible, watching, and 30 seconds after the last ask", () => {
  const base = { verified: false, isOfficer: true, visible: true, lastAsked: T, now: T + VERIFIED_RECHECK_MS };
  assert.equal(shouldRecheckVerified(base), true);
  assert.equal(shouldRecheckVerified({ ...base, now: T + 10_000 }), false, "focus right after visibilitychange: once");
  assert.equal(shouldRecheckVerified({ ...base, visible: false }), false, "going away asks nothing");
  assert.equal(shouldRecheckVerified({ ...base, verified: true }), false, "stops once checked");
  assert.equal(shouldRecheckVerified({ ...base, isOfficer: false }), false);
  assert.equal(shouldRecheckVerified({ ...base, lastAsked: null }), false);
});

test("becameVerified: only unchecked to checked, never on the first render", () => {
  assert.equal(becameVerified(false, true), true);
  assert.equal(becameVerified(null, true), false);
  assert.equal(becameVerified(true, true), false);
  assert.equal(becameVerified(true, false), false);
  assert.equal(becameVerified(false, false), false);
});
