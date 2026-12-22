/**
 * attendance-words.ts (Dec 16, 2026; design call c). Run with:
 *   node --test src/lib/orgs/attendance-words.test.ts
 */

import assert from "node:assert/strict";
import test from "node:test";

const spec = "./attendance-words.ts";
const words = (await import(spec)) as typeof import("./attendance-words");
const { asCount, cleanAttendanceRows, readAttendance, officerAttendance, memberAttendanceLine, myAttendanceLine } = words;

const MAYA = "aaaaaaaa-0000-4000-8000-000000000001";
const SAM = "aaaaaaaa-0000-4000-8000-000000000002";

test("member row: none, one, many", () => {
  assert.equal(memberAttendanceLine(0), "None yet this term");
  assert.equal(memberAttendanceLine(1), "Came to 1 event this term");
  assert.equal(memberAttendanceLine(3), "Came to 3 events this term");
  assert.equal(memberAttendanceLine(12), "Came to 12 events this term");
  assert.equal(memberAttendanceLine(-1), "None yet this term");
  assert.equal(memberAttendanceLine(Number.NaN), "None yet this term");
});

test("the member's own line: hidden at 0, singular at 1", () => {
  assert.equal(myAttendanceLine(0), null);
  assert.equal(myAttendanceLine(null), null);
  assert.equal(myAttendanceLine(undefined), null);
  assert.equal(myAttendanceLine(2.5), null);
  assert.equal(myAttendanceLine(1), "You've come to 1 of our events this term");
  assert.equal(myAttendanceLine(3), "You've come to 3 of our events this term");
});

test("no word on screen says org, attendees, Create or Publish", () => {
  const all = [0, 1, 2].flatMap((n) => [memberAttendanceLine(n), myAttendanceLine(n) ?? ""]).join(" ");
  assert.doesNotMatch(all, /\borg|attendee|create|publish/i);
});

test("counts: whole numbers and numeric strings only", () => {
  assert.equal(asCount(4), 4);
  assert.equal(asCount("7"), 7);
  assert.equal(asCount(0), 0);
  for (const bad of [-1, 1.5, "x", "", null, undefined, {}, "1e3"]) assert.equal(asCount(bad), null, String(bad));
});

test("rows: bad rows dropped, one per person", () => {
  const rows = cleanAttendanceRows([
    { user_id: MAYA, came: 2 },
    { user_id: SAM, came: "1" },
    { user_id: MAYA, came: 9 },
    { user_id: "", came: 1 },
    { user_id: 5, came: 1 },
    { user_id: SAM + "x", came: -2 },
    null,
    "row",
  ]);
  assert.deepEqual(rows, [
    { user_id: MAYA, came: 2 },
    { user_id: SAM, came: 1 },
  ]);
  assert.deepEqual(cleanAttendanceRows(null), []);
  assert.deepEqual(cleanAttendanceRows({ user_id: MAYA, came: 1 }), []);
});

test("reading the route's answer; anything odd reads as nothing", () => {
  assert.deepEqual(readAttendance({ ok: true, since_label: "Aug 1", rows: [{ user_id: MAYA, came: 3 }], mine: 3 }), {
    sinceLabel: "Aug 1",
    rows: [{ user_id: MAYA, came: 3 }],
    mine: 3,
  });
  for (const odd of [null, "x", [], { rows: "no" }]) {
    assert.deepEqual(readAttendance(odd), { sinceLabel: null, rows: [], mine: null });
  }
});

test("officers' map: owner and officers only, even a club of one", () => {
  const rows = [
    { user_id: MAYA, came: 2 },
    { user_id: SAM, came: 0 },
  ];
  assert.equal(officerAttendance([], "owner"), null);
  for (const role of ["member", "", null, undefined]) assert.equal(officerAttendance(rows, role), null, String(role));
  for (const role of ["owner", "admin"]) {
    const map = officerAttendance(rows, role);
    assert.ok(map);
    assert.equal(map.get(MAYA), 2);
    assert.equal(map.get(SAM), 0);
  }
  // An officer alone in their club still sees their own line.
  assert.equal(officerAttendance([{ user_id: MAYA, came: 1 }], "owner")?.get(MAYA), 1);
});
