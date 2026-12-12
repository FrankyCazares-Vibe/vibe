/**
 * The quiet line at RSVP and check-in (D9, Dec 12, 2026): src/lib/events/officers-line.ts.
 *
 * Run with:
 *   node --test src/lib/events/officers-line.test.ts
 *
 * Pure: no "@/" imports, no database.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

// A variable, so tsc doesn't read the ".ts" ending (node needs it to load the file).
const spec = "./officers-line.ts";
const { officersSeeLine } = (await import(spec)) as typeof import("./officers-line");
type OfficersLineAction = import("./officers-line").OfficersLineAction;

const CLUB = { name: "Night Runners", verified: true };
const ACTIONS: OfficersLineAction[] = ["rsvp", "going", "checkin"];

test("each action's exact sentence, naming the club", () => {
  assert.equal(officersSeeLine("rsvp", CLUB, false), "Officers of Night Runners can see who's going or interested.");
  assert.equal(officersSeeLine("going", CLUB, false), "Officers of Night Runners can see who's going.");
  assert.equal(officersSeeLine("checkin", CLUB, false), "Officers of Night Runners can see who checks in.");
});

test("a club without `verified` counts as checked; the host club's name is used as given", () => {
  assert.equal(officersSeeLine("checkin", { name: "Chess Club" }, false), "Officers of Chess Club can see who checks in.");
  assert.equal(officersSeeLine("going", { name: "Sigma Alpha Epsilon", verified: null }, false), "Officers of Sigma Alpha Epsilon can see who's going.");
  // Extra spaces fold; a name ending in s or a period needs no possessive.
  assert.equal(officersSeeLine("rsvp", { name: "  Brothers   of Iota  " }, false), "Officers of Brothers of Iota can see who's going or interested.");
});

test("nothing for a member, an unknown membership, an unchecked club, no club, or a blank name", () => {
  for (const action of ACTIONS) {
    assert.equal(officersSeeLine(action, CLUB, true), null, `${action}: member`);
    assert.equal(officersSeeLine(action, CLUB, null), null, `${action}: unknown`);
    assert.equal(officersSeeLine(action, { name: "Night Runners", verified: false }, false), null, `${action}: unchecked`);
    assert.equal(officersSeeLine(action, null, false), null, `${action}: null club`);
    assert.equal(officersSeeLine(action, undefined, false), null, `${action}: no club`);
    for (const name of ["", "   ", null, undefined]) {
      assert.equal(officersSeeLine(action, { name, verified: true }, false), null, `${action}: blank name`);
    }
  }
});

test("no banned word; sentence case; every line ends with a period", () => {
  const banned = /\b(org|orgs|organization|organizations|create|publish|attendee|attendees)\b/i;
  for (const action of ACTIONS) {
    for (const club of [CLUB, { name: "A.B.C." }, { name: "Players" }]) {
      const line = officersSeeLine(action, club, false);
      assert.ok(line, `${action} has a line`);
      assert.doesNotMatch(line, banned, line);
      assert.doesNotMatch(line, /verified/i, line);
      assert.match(line, /^[A-Z]/, line);
      assert.match(line, /\.$/, line);
      // Sentence case: after the club's own name, nothing is capitalised.
      const tail = line.slice(line.indexOf(" can see"));
      assert.equal(tail, tail.toLowerCase(), line);
    }
  }
});
