/**
 * The pure parts of `delete-club.ts` (Dec 9, B6 + B7): the refusal lines the
 * two delete screens show, and how an account's clubs are sorted. The reads
 * and the delete itself are covered through the routes:
 *   src/app/api/orgs/[slug]/route.test.ts and src/app/api/me/route.test.ts.
 *
 * Run with:
 *   node --test src/lib/orgs/delete-club.test.ts
 */

import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (s: string, c: unknown, next: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("delete-club.test.ts needs Node >= 22.15");
const SRC_ROOT = new URL("../../", import.meta.url);
const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@/lib/posts/delete-media-store") {
      return { url: stub("export async function purgeDeletedClubMedia() {}"), format: "module", shortCircuit: true };
    }
    if (specifier.startsWith("@/")) return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context);
    return nextResolve(specifier, context);
  },
});

const specifier = "./delete-club.ts";
const club = (await import(specifier)) as typeof import("./delete-club");

/** failure-copy's isHumanSentence, which decides whether Settings shows a 409 as written. */
const shownAsWritten = (s: string) =>
  s.length <= 160 &&
  /^[A-Z]/.test(s) &&
  /^[A-Za-z0-9 ,.'’"“”!?:()/&—–→…·-]+$/.test(s) &&
  !/\b(json|uuid|null|undefined|ids?)\b/i.test(s);

test("B7's line is the one the plan asked for, and shows as written", () => {
  assert.equal(
    club.UPCOMING_EVENT_PEOPLE_GOING,
    "This club has an upcoming event people are going to. Cancel the event first, so they hear about it.",
  );
  assert.ok(shownAsWritten(club.UPCOMING_EVENT_PEOPLE_GOING));
});

test("B6: one club is named, and the line ends with how to hand it on", () => {
  const line = club.ownerRefusalLine(["Chess Club"]);
  assert.equal(line, "You're the only owner of Chess Club, and it has other members. Hand it to one of its officers first, in Club settings.");
  assert.ok(line.endsWith(club.HAND_CLUB_LINE));
  assert.ok(shownAsWritten(line));
});

test("B6: two or three clubs are all named", () => {
  assert.equal(
    club.ownerRefusalLine(["Chess", "Film"]),
    "You're the only owner of Chess and Film, and they have other members. Hand each one to one of its officers first, in Club settings.",
  );
  assert.match(club.ownerRefusalLine(["Chess", "Film", "Run"]), /^You're the only owner of Chess, Film and Run, and they/);
});

test("B6: a name the screens can't show, or too long a line, falls back to words without it", () => {
  for (const names of [["Σ Club"], ["club #1"], ["Null Club"], [""], [null], ["A".repeat(120)]]) {
    const line = club.ownerRefusalLine(names);
    assert.equal(line, "You're the only owner of a club that has other members. Hand it to one of its officers first, in Club settings.", String(names));
    assert.ok(shownAsWritten(line));
  }
  const many = club.ownerRefusalLine(["Chess", "🎲 Games"]);
  assert.equal(many, "You're the only owner of clubs that have other members. Hand each one to one of its officers first, in Club settings.");
});

test("B7 inside an account delete names the club when it can", () => {
  const named = club.accountUpcomingEventLine("Chess Club");
  assert.equal(named, "Your club Chess Club has an upcoming event people are going to. Cancel the event first, so they hear about it.");
  assert.ok(shownAsWritten(named));
  for (const name of ["Σ", "", undefined, "B".repeat(80)]) {
    const line = club.accountUpcomingEventLine(name);
    assert.equal(line, "Your club has an upcoming event people are going to. Cancel the event first, so they hear about it.");
    assert.ok(shownAsWritten(line));
  }
  // A lower-case name still makes a sentence: it never starts the line.
  assert.ok(shownAsWritten(club.accountUpcomingEventLine("chess")));
});

test("a restricted owner's lines (and a hidden club's) send them to the help address, never to a step they're blocked from", () => {
  const r = { restricted: true, byHand: true };
  const longest = [
    club.accountUpcomingEventLine("C".repeat(60), r),
    club.ownerRefusalLine(["Chess", "Film", "Run"], r),
  ];
  for (const line of [
    club.accountUpcomingEventLine("Film", r),
    club.accountUpcomingEventLine("Σ", r),
    club.ownerRefusalLine(["Chess Club"], r),
    club.ownerRefusalLine(["Chess", "Film"], r),
    club.ownerRefusalLine(["🎲 Games"], r),
    ...longest,
  ]) {
    assert.ok(line.endsWith(`email ${club.RESTRICTED_HELP_EMAIL}.`), line);
    assert.doesNotMatch(line, /Cancel the event first|Club settings/, line);
    assert.ok(line.length <= 160, line);
  }
  assert.equal(
    club.accountUpcomingEventLine("Σ", r),
    "Your club has an upcoming event people are going to. To cancel it and delete your account, email help@connectvibe.app.",
  );
  assert.equal(
    club.ownerRefusalLine(["Chess", "Film"], r),
    "You're the only owner of Chess and Film, and they have other members. To hand them to someone else, email help@connectvibe.app.",
  );
});

test("sayableName trims and squeezes spaces, and refuses what isn't plain", () => {
  assert.equal(club.sayableName("  Chess   Club "), "Chess Club");
  assert.equal(club.sayableName("Rock & Roll"), "Rock & Roll");
  for (const bad of ["", "   ", "Σ", "a_b", "@chess", 7, null, "the uuid club"]) {
    assert.equal(club.sayableName(bad), null, String(bad));
  }
});

test("sortOwnedClubs: others keep it (refuse), nobody else removes it, hidden and alone freezes it", () => {
  const c = (id: string, others: number, hidden = false) => ({ id, name: id, others, hidden });
  const plan = club.sortOwnedClubs([c("a", 3), c("b", 0), c("c", 0, true), c("d", 1, true)]);
  assert.deepEqual(plan.keep.map((x) => x.id), ["a", "d"]);
  assert.deepEqual(plan.remove.map((x) => x.id), ["b"]);
  assert.deepEqual(plan.frozen.map((x) => x.id), ["c"]);
  assert.deepEqual(club.sortOwnedClubs([]), { ok: true, keep: [], remove: [], frozen: [] });
});
