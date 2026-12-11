/**
 * admission.ts (Dec 11, 2026; "By request" events, design 1.1 and 2.2):
 * the safe readers, the asker's key per table 2.2, and the fail-closed
 * visibility test. Run with:
 *   node --test src/lib/events/admission.test.ts
 */

import assert from "node:assert/strict";
import test from "node:test";

const spec = "./admission.ts";
const m = (await import(spec)) as typeof import("./admission");

test("eventAdmissionOf: only an exact \"request\" is By request", () => {
  assert.equal(m.eventAdmissionOf("request"), "request");
  for (const v of ["open", "Request", " request", "", null, undefined, 1, ["request"]]) {
    assert.equal(m.eventAdmissionOf(v), "open", JSON.stringify(v));
  }
  assert.deepEqual([...m.EVENT_ADMISSIONS], ["open", "request"]);
});

test("eventRequestStatusOf: the three statuses, null for anything else", () => {
  for (const v of ["pending", "approved", "declined"] as const) assert.equal(m.eventRequestStatusOf(v), v);
  for (const v of ["cancelled", "Pending", "", null, undefined, 3]) assert.equal(m.eventRequestStatusOf(v), null);
});

test("eventIsClosed: everything but an exact \"everyone\" is closed", () => {
  assert.equal(m.eventIsClosed("everyone"), false);
  for (const v of ["members", "invited", "Everyone", " everyone", "junk", "", null, undefined, 0]) {
    assert.equal(m.eventIsClosed(v), true, JSON.stringify(v));
  }
});

test("partStateOf: the four answers, null for anything else", () => {
  for (const v of ["ok", "outside", "kept_out", "ask"] as const) assert.equal(m.partStateOf(v), v);
  for (const v of ["OK", "not_found", "", null, undefined]) assert.equal(m.partStateOf(v), null);
});

test("viewerAskFor: table 2.2, row by row", () => {
  const ask = (admission: unknown, isHostMember: boolean, request: "pending" | "approved" | "declined" | null) =>
    m.viewerAskFor({ admission, isHostMember, request });
  // Never asked -> Ask to go.
  assert.equal(ask("request", false, null), "ask");
  // Waiting -> Requested.
  assert.equal(ask("request", false, "pending"), "requested");
  // Approved (Going, or took Going off) -> the normal keys.
  assert.equal(ask("request", false, "approved"), null);
  // Declined -> Not this time.
  assert.equal(ask("request", false, "declined"), "declined");
  // Host members and officers never ask, whatever row they hold.
  for (const r of [null, "pending", "approved", "declined"] as const) assert.equal(ask("request", true, r), null);
  // An open event never asks.
  for (const r of [null, "pending", "declined"] as const) {
    assert.equal(ask("open", false, r), null);
    assert.equal(ask(undefined, false, r), null);
  }
});

test("INVITED_CLUBS_MAX is 10", () => {
  assert.equal(m.INVITED_CLUBS_MAX, 10);
});
