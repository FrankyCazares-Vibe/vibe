/**
 * delete-mode.ts (Dec 11, 2026; call 14): an ended event is hidden, one
 * under way with check-ins is hidden and its people told, anything else is
 * cancelled outright. Run with:
 *   node --test src/lib/events/delete-mode.test.ts
 */

import assert from "node:assert/strict";
import test from "node:test";

const spec = "./delete-mode.ts";
const { deleteModeFor } = (await import(spec)) as typeof import("./delete-mode");

const NOW = Date.parse("2026-10-01T12:00:00.000Z");
const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();

test("ended -> hide, with or without check-ins", () => {
  for (const checkedIn of [0, 3, true, false]) {
    assert.equal(deleteModeFor({ startsAt: iso(NOW - 3 * HOUR), endsAt: iso(NOW - HOUR), checkedIn, nowMs: NOW }), "hide");
  }
  // Ending exactly now has ended.
  assert.equal(deleteModeFor({ endsAt: iso(NOW), checkedIn: 0, nowMs: NOW }), "hide");
});

test("under way with check-ins -> hide_and_notify", () => {
  assert.equal(deleteModeFor({ startsAt: iso(NOW - HOUR), endsAt: iso(NOW + HOUR), checkedIn: 1, nowMs: NOW }), "hide_and_notify");
  assert.equal(deleteModeFor({ startsAt: iso(NOW - HOUR), endsAt: iso(NOW + HOUR), checkedIn: true, nowMs: NOW }), "hide_and_notify");
  // Check-in opens an hour early: not started yet, somebody checked in.
  assert.equal(deleteModeFor({ startsAt: iso(NOW + 30 * 60_000), endsAt: iso(NOW + 2 * HOUR), checkedIn: 2, nowMs: NOW }), "hide_and_notify");
});

test("otherwise -> cancel (upcoming, or under way with nobody checked in)", () => {
  assert.equal(deleteModeFor({ startsAt: iso(NOW + 24 * HOUR), endsAt: iso(NOW + 26 * HOUR), checkedIn: 0, nowMs: NOW }), "cancel");
  assert.equal(deleteModeFor({ startsAt: iso(NOW - HOUR), endsAt: iso(NOW + HOUR), checkedIn: 0, nowMs: NOW }), "cancel");
  assert.equal(deleteModeFor({ startsAt: iso(NOW - HOUR), endsAt: iso(NOW + HOUR), checkedIn: false, nowMs: NOW }), "cancel");
  // Numbers are read too.
  assert.equal(deleteModeFor({ endsAt: NOW + HOUR, checkedIn: 0, nowMs: NOW }), "cancel");
});

test("an end that can't be read counts as ended (keeps everything)", () => {
  for (const endsAt of ["nope", "", null, undefined]) {
    assert.equal(deleteModeFor({ endsAt, checkedIn: 0, nowMs: NOW }), "hide", String(endsAt));
  }
});
