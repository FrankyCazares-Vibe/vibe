/**
 * New people (Dec 12, 2026), the cards and lists half (Batch E), pinned in
 * the source of campus-home.tsx:
 *
 *  - D9: the event card hands its one CheckinSlot the "checkin" officers
 *    line; the opened sheet falls back to the "rsvp" line only when there is
 *    no ask line; after the viewer's own Going here the "going" line is drawn
 *    once, by the card's footer and by every row variant (outside the slot
 *    row's null for a closed check-in);
 *  - D1: the officers' attendee list draws the green ring from
 *    `school_verified === true`, default tone (the sheet has a Light look);
 *  - the unchecked-club RSVP path is untouched: still the ask-then-send
 *    helper and the acknowledged body.
 *
 * The words themselves are pinned in officers-line.test.ts; the policy
 * sentence in names-and-marks-policy.test.ts.
 *
 * Run with:
 *   node --test src/lib/events/new-people-wiring.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const SRC_ROOT = new URL("../../", import.meta.url);
const code = (file: string) => readFileSync(new URL(file, SRC_ROOT), "utf8");

const home = code("app/campus/campus-home.tsx");

/** The text between two markers, both required. */
function between(text: string, start: string, end: string): string {
  const from = text.indexOf(start);
  assert.ok(from >= 0, `cannot find "${start}"`);
  const to = text.indexOf(end, from + start.length);
  assert.ok(to > from, `cannot find "${end}" after "${start}"`);
  return text.slice(from, to);
}

const card = between(home, "export function EventCard(", "export function ConfirmDialog(");

test("the officers line comes from the one module, imported once", () => {
  assert.match(home, /^import \{ officersSeeLine \} from "@\/lib\/events\/officers-line";$/m);
  // Every call names the host club (ev.org) and the viewer's membership.
  const calls = card.match(/officersSeeLine\("(rsvp|going|checkin)", ev\.org, inEventClub\)/g) ?? [];
  assert.deepEqual(
    calls.map((c) => /"(\w+)"/.exec(c)?.[1]).sort(),
    ["checkin", "going", "rsvp"],
  );
  assert.equal((card.match(/officersSeeLine\(/g) ?? []).length, 3, "no other call in the card");
});

test("the card's one CheckinSlot gets the check-in line", () => {
  const slots = card.match(/<CheckinSlot\b[^>]*\/>/g) ?? [];
  assert.equal(slots.length, 1, "one slot per card");
  assert.equal(slots[0], `<CheckinSlot ev={ev} tone="page" officersLine={officersCheckin} />`);
  assert.match(card, /const officersCheckin = officersSeeLine\("checkin", ev\.org, inEventClub\);/);
});

test("the opened sheet's note keeps the ask line first, then the rsvp line", () => {
  assert.match(
    card,
    /note:\s*askNote\(\{ ask, request: ev\.viewer_request \}\) \?\?\s*\(rsvpAtHomeOnly && !status \? null : officersSeeLine\("rsvp", ev\.org, inEventClub\)\),/,
  );
});

test("after Going: set only by a Going the route took from a non-member, drawn by footer and rows", () => {
  const set = between(card, "const setRsvp = async", "const askToGo = async");
  // After the route said yes (past the `!r.ok` throw), before the push ask.
  const ok = set.indexOf("if (!r.ok)");
  const mark = set.indexOf('setSaidGoingHere(next === "going" && inEventClub === false);');
  assert.ok(ok >= 0 && mark > ok, "set after the refusal check");
  assert.ok(mark < set.indexOf('requestPushMoment("going")'));
  assert.equal((card.match(/setSaidGoingHere\(/g) ?? []).length, 1, "one writer");
  // Shown only while the answer is still Going.
  assert.match(
    card,
    /const officersAfterGoing =\s*saidGoingHere && status === "going" \? officersSeeLine\("going", ev\.org, inEventClub\) : null;/,
  );
  // The footer draws it under the check-in part.
  const footer = between(card, "const footer = (", "let row: React.ReactNode = null;");
  assert.match(footer, /\{checkin\}\s*\{afterGoingNote\}/);
  // Rows: outside the slot row's null, so a closed check-in still shows it.
  assert.match(card, /const rowCheckin = variant === "slot" && !ev\.checkin_open \? null : checkin;/);
  assert.match(card, /checkin=\{afterGoingNote \? <>\{rowCheckin\}\{afterGoingNote\}<\/> : rowCheckin\}/);
  // `goingLine` keeps its old meaning (the count words).
  assert.match(card, /const goingLine = goingWords\(going, exact\);/);
});

test("the attendee list draws the green ring from school_verified, default tone", () => {
  const list = between(home, "function AttendeeList(", "\nfunction ");
  const rings = list.match(/<SchoolCheck\b[^>]*\/>/g) ?? [];
  assert.deepEqual(rings, ["<SchoolCheck confirmed={a.user.school_verified === true} />"]);
  // After the name, in its own spot, never inside the truncating span.
  const nameAt = list.indexOf("{name}");
  const ringAt = list.indexOf("<SchoolCheck");
  assert.ok(nameAt >= 0 && ringAt > nameAt);
  const between_ = list.slice(nameAt, ringAt);
  assert.match(between_, /^\{name\}\s*<\/span>/, "the name's span closes before the ring");
  // Laid out at the ring's 16 px (review M1): the 24×24 button hangs 4 px
  // outside its box, so the name line keeps its height and 8 px of width.
  assert.match(between_, /<span style=\{\{ display: "inline-flex", margin: -4, flexShrink: 0 \}\}>\s*$/);
});

test("the unchecked-club RSVP path is still the only way the card sends an RSVP", () => {
  assert.match(card, /sendAfterUncheckedClubAsk\("rsvp"/);
  assert.match(card, /withUncheckedClubAck\(\{ status: next \}, ok\)/);
  assert.equal((card.match(/\/rsvp`, \{ method: "PUT"/g) ?? []).length, 1, "one PUT /rsvp writer in the card");
});
