/**
 * Otto's desk, the pure half (desk.ts, Wave 2A, Nov 10, 2026): officer vs
 * student, empty states, the one-coral rule, honesty (nothing says Otto did,
 * sent or will send anything), count floors, and the 7-day / 8-30-day split.
 * "Now" is Tue Nov 10 2026, noon on campus (EST, UTC-5).
 *
 * Run with:
 *   node --test src/lib/otto/desk.test.ts
 *
 * WHY THE RESOLVE HOOK: as in up-next-steps.test.ts, Node's type stripping
 * doesn't resolve the "@/…" alias or add file extensions, and desk.ts reads
 * campus time and the Up next steps through them.
 */
import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: {
    resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown;
  }) => void;
};
if (typeof registerHooks !== "function") throw new Error("desk.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../", import.meta.url);
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context);
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith(".") && !/\.[cm]?[jt]sx?$/.test(specifier)) return nextResolve(`${specifier}.ts`, context);
      throw err;
    }
  },
});

const D = (await import(new URL("./desk.ts", import.meta.url).href)) as typeof import("./desk");
type DeskInput = import("./desk").DeskInput;
type DeskModel = import("./desk").DeskModel;
type DeskClubFacts = import("./desk").DeskClubFacts;
type DeskClubEvent = import("./desk").DeskClubEvent;

const NOW = new Date("2026-11-10T17:00:00Z");
const H = 60 * 60 * 1000;
const DAY = 24 * H;
const at = (offsetMs: number) => new Date(NOW.getTime() + offsetMs).toISOString();

const CLUB = { orgId: "org-1", name: "Canal Run Club", handle: "canalrun", role: "owner" as const, avatarUrl: null };
const CLUB_2 = { orgId: "org-2", name: "Chess", handle: "chess", role: "officer" as const };

function studentInput(over: Partial<DeskInput> = {}): DeskInput {
  return {
    clubs: [],
    actingAs: null,
    club: null,
    followers: [],
    unreadDms: 0,
    reminders: [],
    going: [],
    checkedIn: [],
    rsvpsMade: [],
    notifications: [],
    ...over,
  };
}

function facts(over: Partial<DeskClubFacts> = {}): DeskClubFacts {
  return { memberCount: 38, requests: [], setup: null, drafts: [], events: [], latestPostAt: null, posts: [], joins: [], ...over };
}

function officerInput(f: Partial<DeskClubFacts> = {}, over: Partial<DeskInput> = {}): DeskInput {
  return studentInput({ clubs: [CLUB, CLUB_2], actingAs: CLUB, club: facts(f), ...over });
}

function event(id: string, startOffset: number, over: Partial<DeskClubEvent> = {}): DeskClubEvent {
  return {
    id,
    title: `Event ${id}`,
    starts_at: at(startOffset),
    ends_at: at(startOffset + 2 * H),
    location: "The Lantern Room",
    going_count: 12,
    interested_count: 3,
    checkin_open: false,
    checked_in_count: null,
    visibility: "everyone",
    created_at: at(-20 * DAY),
    ...over,
  };
}

const request = (id: string, name: string, canAccept = true, ageMs = 2 * H) => ({
  id,
  person: { id: `u-${id}`, name, handle: name.toLowerCase() },
  requestedAt: at(-ageMs),
  canAccept,
});

/** A busy officer desk and a busy student desk, used by the rule tests below. */
function busyOfficer(): DeskModel {
  return D.buildDesk(
    officerInput({
      requests: [request("r1", "Maya Lopez"), request("r2", "Jordan Lee", false)],
      setup: [{ id: "photo", done: true }, { id: "officers", done: false }, { id: "first_event", done: false }],
      drafts: [{ id: "p-draft", excerpt: "Saturday long run, meet at the canal", createdAt: at(-3 * H) }],
      events: [event("tomorrow", DAY), event("past", -3 * DAY, { checked_in_count: 9, created_at: at(-6 * DAY) })],
      posts: [{ id: "p1", excerpt: "Great turnout tonight!", createdAt: at(-2 * DAY) }],
      latestPostAt: at(-2 * DAY), // the thank-you for "past" is posted, so Up next is tomorrow's
      joins: [at(-1 * DAY), at(-2 * DAY), at(-12 * DAY)],
    }),
    NOW,
  );
}

function busyStudent(): DeskModel {
  return D.buildDesk(
    studentInput({
      unreadDms: 2,
      followers: [{ id: "f1", name: "Sam Park", handle: "sam", followedAt: at(-5 * H) }],
      reminders: [
        { id: "rem-undated", title: "Ask about the bake sale", remindAt: null, createdAt: at(-DAY) },
        { id: "rem-thu", title: "Bring the banner", remindAt: at(2 * DAY) },
      ],
      going: [
        { id: "e-fri", title: "Trivia night", startsAt: at(3 * DAY + 6.5 * H), endsAt: at(3 * DAY + 9 * H), orgHandle: "chess" },
        { id: "e-far", title: "Formal", startsAt: at(9 * DAY), endsAt: at(9 * DAY + 3 * H), orgHandle: "chess" },
      ],
      checkedIn: [{ id: "e-old", title: "Blitz night", startsAt: at(-3 * DAY), endsAt: at(-3 * DAY + 2 * H), orgHandle: "chess" }],
      rsvpsMade: [
        { id: "e-fri", title: "Trivia night", startsAt: at(3 * DAY), endsAt: at(3 * DAY + 2 * H), rsvpAt: at(-DAY), status: "going" },
        { id: "e-x", title: "Open mic", startsAt: at(-9 * DAY), endsAt: at(-9 * DAY + H), rsvpAt: at(-10 * DAY), status: "maybe" },
      ],
      notifications: [
        { id: "n1", type: "post_like", createdAt: at(-2 * H), actorName: "Riley Chen", orgName: null, orgHandle: null, postId: "p9", eventTitle: null, eventStartsAt: null },
        { id: "n2", type: "event_cancelled", createdAt: at(-DAY), actorName: null, orgName: "Chess", orgHandle: "chess", postId: null, eventTitle: "Blitz night", eventStartsAt: at(DAY) },
        { id: "n3", type: "brand_new_type", createdAt: at(-3 * DAY), actorName: "Ann", orgName: null, orgHandle: null, postId: null, eventTitle: null, eventStartsAt: null },
      ],
    }),
    NOW,
  );
}

const allItems = (m: DeskModel) => [...m.ready, ...m.scheduled, ...m.done, ...m.saw, ...m.earlier];

// ── Officer vs student ─────────────────────────────────────────────────────

test("a student desk: no club, Ready = unread DMs, follow-backs, undated reminders", () => {
  const m = busyStudent();
  assert.equal(m.role, "student");
  assert.equal(m.actingAs, null);
  assert.deepEqual(m.ready.map((i) => i.kind), ["unread_dm", "follow_back", "reminder"]);
  assert.equal(m.ready[0].title, "2 unread messages");
  assert.deepEqual(m.ready[0].verb, { kind: "link", label: "Open Messages", href: "/messages" });
  assert.equal(m.ready[1].title, "Sam followed you");
  assert.equal(m.ready[1].href, "/profile/sam");
  assert.equal(m.ready[2].whenLabel, "Reminder");
});

test("a student's Scheduled: Going within 7 days and dated reminders, soonest first", () => {
  const m = busyStudent();
  assert.deepEqual(m.scheduled.map((i) => i.id), ["reminder:rem-thu", "rsvp:e-fri"]);
  assert.equal(m.scheduled[0].whenLabel, "Reminder · Thu 12:00 PM");
  assert.equal(m.scheduled[1].whenLabel, "Fri, Nov 13 · 6:30 PM");
  assert.equal(m.scheduled[1].href, "/orgs/chess?event=e-fri");
  assert.ok(!m.scheduled.some((i) => i.id === "rsvp:e-far"), "nine days out is not this week");
});

test("an officer desk acts as the club: requests, Up next, setup, drafts, in that order", () => {
  const m = busyOfficer();
  assert.equal(m.role, "officer");
  assert.equal(m.actingAs?.handle, "canalrun");
  assert.deepEqual(m.clubs.map((c) => c.handle), ["canalrun", "chess"]);
  assert.deepEqual(m.ready.map((i) => i.kind), ["join_request", "join_request", "up_next", "setup_step", "draft"]);
  const [maya, jordan, upNext, setup, draft] = m.ready;
  assert.deepEqual(maya.verb, { kind: "join_request", label: "Accept", orgSlug: "canalrun", requestId: "r1" });
  assert.equal(maya.detail, "Accept makes Maya member 39.");
  assert.ok(maya.willHappen?.includes("Maya joins as member 39"));
  // One that the approve route would refuse gets no Accept and no promises.
  assert.deepEqual(jordan.verb, { kind: "link", label: "Review", href: "/orgs/canalrun/tools/requests" });
  assert.equal(jordan.willHappen, undefined);
  assert.equal(upNext.title, "Event tomorrow");
  // The button only opens the club page, so it says that; the step is in the line.
  assert.equal(upNext.verb?.label, "Open Up next");
  assert.match(upNext.detail ?? "", /^Tomorrow · 12 going · 3 interested\. Next: Share the event\.$/);
  assert.equal(setup.detail, "1 of 3 done. Next: Add your officers.");
  assert.equal(setup.href, "/orgs/canalrun/setup");
  assert.equal(draft.href, "/posts/p-draft");
  assert.deepEqual(m.scheduled.map((i) => i.id), ["event:tomorrow"]);
  assert.equal(m.scheduled[0].detail, "Posted · 12 going");
});

test("an officer desk leaves the student's own rows out", () => {
  const m = D.buildDesk(
    officerInput({}, {
      unreadDms: 4,
      followers: [{ id: "f1", name: "Sam", handle: "sam", followedAt: at(-H) }],
      going: [{ id: "e1", title: "Trivia", startsAt: at(DAY), endsAt: at(DAY + H) }],
    }),
    NOW,
  );
  assert.ok(!allItems(m).some((i) => i.kind === "unread_dm" || i.kind === "follow_back" || i.kind === "rsvp"));
});

// ── Drafts (fix, Nov 12): a personal draft is the You desk's; old ones never show ──

test("drafts: a personal draft (no club) shows on the You desk, never on a club desk", () => {
  const mine = [{ id: "p-mine", excerpt: "Notes for Friday", createdAt: at(-2 * DAY) }];
  const you = D.buildDesk(studentInput({ drafts: mine }), NOW);
  const draft = you.ready.find((i) => i.kind === "draft");
  assert.equal(draft?.id, "draft:p-mine");
  assert.equal(draft?.href, "/posts/p-mine");
  assert.equal(draft?.detail, "Your draft. Only you can see it.");
  // Acting as a club: the club's Ready holds only that club's drafts; the
  // personal one counts as waiting on the person's own desk.
  const club = D.buildDesk(officerInput({}, { drafts: mine }), NOW);
  assert.ok(!club.ready.some((i) => i.kind === "draft"), "a personal draft is not the club's");
  assert.equal(club.youWaiting, 1);
  assert.match(club.say, /one thing waits on your own desk/);
});

test("drafts: older than 30 days never show, on either desk", () => {
  const old = { id: "p-may", excerpt: "From May", createdAt: "2026-05-14T15:00:00Z" };
  const edge = { id: "p-31", excerpt: "A month and a day", createdAt: at(-31 * DAY) };
  const fresh = { id: "p-29", excerpt: "Last month", createdAt: at(-29 * DAY) };
  const you = D.buildDesk(studentInput({ drafts: [old, edge, fresh] }), NOW);
  assert.deepEqual(you.ready.filter((i) => i.kind === "draft").map((i) => i.id), ["draft:p-29"]);
  const club = D.buildDesk(officerInput({ drafts: [old, edge] }), NOW);
  assert.ok(!club.ready.some((i) => i.kind === "draft"));
  assert.equal(club.youWaiting, 0);
  assert.match(D.buildDesk(studentInput({ drafts: [old] }), NOW).say, /^all clear/);
});

test("drafts: freshDrafts keeps the last 30 days, newest first, and drops unreadable dates", () => {
  const kept = D.freshDrafts(
    [
      { id: "a", excerpt: "", createdAt: at(-5 * DAY) },
      { id: "b", excerpt: "", createdAt: "not a date" },
      { id: "c", excerpt: "", createdAt: at(-H) },
      { id: "d", excerpt: "", createdAt: at(-30 * DAY) },
      { id: "e", excerpt: "", createdAt: at(-30 * DAY - 1) },
    ],
    NOW.getTime(),
  );
  assert.deepEqual(kept.map((d) => d.id), ["c", "a", "d"]);
  assert.deepEqual(D.freshDrafts(undefined, NOW.getTime()), []);
  assert.equal(D.DRAFT_MAX_DAYS, 30);
});

test("more than five requests fold into one row to Club tools", () => {
  const reqs = Array.from({ length: 8 }, (_, i) => request(`r${i}`, `Person${i}`));
  const m = D.buildDesk(officerInput({ requests: reqs }), NOW);
  const jr = m.ready.filter((i) => i.kind === "join_request");
  assert.equal(jr.length, 6);
  assert.equal(jr[5].title, "3 more people asked to join");
  assert.equal(jr[5].href, "/orgs/canalrun/tools/requests");
  // Eight people waiting is eight things, not six.
  assert.match(m.say, /^eight things are ready\./);
});

test("a thank-you owed puts Up next on Post a thank-you", () => {
  const m = D.buildDesk(officerInput({ events: [event("past", -2 * DAY, { checked_in_count: 9 })], latestPostAt: null }), NOW);
  assert.equal(m.ready[0].kind, "up_next");
  assert.equal(m.ready[0].verb?.label, "Open Up next");
  assert.equal(m.ready[0].detail, "Done · 9 came. Next: Post a thank-you.");
});

test("unknown member count: Accept still offered, no number promised", () => {
  const m = D.buildDesk(officerInput({ memberCount: null, requests: [request("r1", "Maya")] }), NOW);
  assert.equal(m.ready[0].detail, "Accept lets Maya in.");
  assert.ok(!(m.ready[0].willHappen ?? []).some((l) => /\d/.test(l)));
});

test("Acting as: ?club=me is the person's own desk, a handle picks, anything else is the first club", () => {
  assert.equal(D.chooseActingClub([CLUB, CLUB_2], null)?.handle, "canalrun");
  assert.equal(D.chooseActingClub([CLUB, CLUB_2], "CHESS")?.handle, "chess");
  assert.equal(D.chooseActingClub([CLUB, CLUB_2], "nope")?.handle, "canalrun");
  assert.equal(D.chooseActingClub([CLUB, CLUB_2], "me"), null);
  assert.equal(D.chooseActingClub([], null), null);
});

// ── Empty states ───────────────────────────────────────────────────────────

test("an empty student desk: every section empty, Otto's default empty lines, all-clear sky", () => {
  const m = D.buildDesk(studentInput(), NOW);
  for (const k of ["ready", "scheduled", "done", "saw", "earlier"] as const) assert.deepEqual(m[k], [], k);
  assert.deepEqual(m.empty, {
    ready: "nothing needs you right now.",
    scheduled: "nothing on the calendar this week.",
    done: "nothing done yet this week. that's fine.",
    saw: "quiet so far.",
  });
  assert.equal(m.say, "all clear. i'll put things here when they need you.");
  assert.equal(D.deskPrimaryId(m), null);
});

test("an empty officer desk is still an officer desk", () => {
  const m = D.buildDesk(officerInput(), NOW);
  assert.equal(m.role, "officer");
  assert.equal(m.ready.length + m.scheduled.length + m.done.length, 0);
  assert.equal(m.say, "all clear. i'll put things here when they need you.");
  // An officer's Scheduled is every upcoming event, so its empty line isn't "this week".
  assert.equal(m.empty.scheduled, "nothing on the calendar yet.");
});

test("a student desk with a failed read never says all clear", () => {
  for (const f of ["dms", "asking", "upcoming"]) {
    const m = D.buildDesk(studentInput({ missing: [f] }), NOW);
    assert.doesNotMatch(m.say, /all clear/, f);
    assert.equal(m.say, "part of my desk didn't load. try again in a bit.");
  }
  // Otto saw failing doesn't touch the sky line (it never mentions Saw).
  assert.match(D.buildDesk(studentInput({ missing: ["activity"] }), NOW).say, /^all clear/);
});

test("the student sky line has no send queue", () => {
  const m = busyStudent();
  assert.doesNotMatch(m.say, /goes out/);
  assert.match(m.say, /waiting for you\.$/);
  assert.equal(D.skyLine({ ready: 1, scheduled: 0, role: "student" }), "one thing is waiting for you.");
});

test("a failed unread read leaves the row out instead of saying 0", () => {
  const m = D.buildDesk(studentInput({ unreadDms: null }), NOW);
  assert.equal(m.ready.length, 0);
});

test("the sky line counts in words, lowercase", () => {
  assert.equal(D.skyLine({ ready: 1, scheduled: 0 }), "one thing is ready. nothing goes out without you.");
  assert.equal(D.skyLine({ ready: 2, scheduled: 5 }), "two things are ready. nothing goes out without you.");
  assert.equal(D.skyLine({ ready: 0, scheduled: 3 }), "all clear. three things on the calendar.");
  assert.equal(D.skyLine({ ready: 14, scheduled: 0 }), "14 things are ready. nothing goes out without you.");
  for (const m of [busyOfficer(), busyStudent()]) assert.equal(m.say, m.say.toLowerCase());
});

// ── One coral per frame ────────────────────────────────────────────────────

test("one coral: only ready[0]'s verb is primary, and deskPrimaryId names it", () => {
  for (const m of [busyOfficer(), busyStudent()]) {
    const primaries = allItems(m).filter((i) => i.primary);
    assert.equal(primaries.length, 1, "exactly one primary");
    assert.equal(primaries[0], m.ready[0]);
    assert.ok(m.ready[0].verb, "the primary has a verb to draw");
    assert.equal(D.deskPrimaryId(m), m.ready[0].id);
    // Other rows keep their verbs; they render quiet.
    assert.ok(m.ready.slice(1).some((i) => i.verb && !i.primary));
  }
});

test("one coral: a top row without a verb means no coral at all", () => {
  const m = D.buildDesk(studentInput({ reminders: [{ id: "r", title: "Call home", remindAt: null }] }), NOW);
  assert.equal(m.ready[0].verb, undefined);
  assert.equal(allItems(m).filter((i) => i.primary).length, 0);
  assert.equal(D.deskPrimaryId(m), null);
});

// ── Honesty ────────────────────────────────────────────────────────────────

/** Things only a working Otto agent could say. None of them is true yet. */
const DISHONEST = [
  /\botto (did|does|drafted|wrote|sent|sends|posted|will|is going to|reminds?|handled)\b/i,
  /\bi(?:'ll| will| am going to|'m going to) (send|remind|post|draft|message|notify|tell|share|email|text)\b/i,
  /\bi (sent|drafted|posted|wrote|reminded|handled|did)\b/i,
  /\b(will|i'll) remind\b/i,
  /\bremind(s|ing)? you\b/i,
  /\bwe('ll| will) (send|remind)\b/i,
  /\bask otto\b/i,
  /\bthings otto did\b/i,
  /\bdrafted by\b/i,
];

function strings(m: DeskModel): string[] {
  const out = [m.say, ...Object.values(m.empty)];
  for (const i of allItems(m)) {
    out.push(i.title, i.detail ?? "", i.whenLabel ?? "", i.verb?.label ?? "", ...(i.willHappen ?? []));
  }
  return out.filter(Boolean);
}

test("honesty: nothing the desk prints says Otto did, sent, drafted or will send anything", () => {
  const texts = [
    ...strings(busyOfficer()),
    ...strings(busyStudent()),
    ...strings(D.buildDesk(studentInput(), NOW)),
    ...strings(D.buildDesk(officerInput({ requests: Array.from({ length: 7 }, (_, i) => request(`r${i}`, `P${i}`)) }), NOW)),
    ...[0, 1, 2, 11].flatMap((ready) => [0, 1, 4].map((scheduled) => D.skyLine({ ready, scheduled }))),
    ...Object.values(D.DESK_EMPTY),
  ];
  assert.ok(texts.length > 40);
  for (const t of texts) for (const bad of DISHONEST) assert.doesNotMatch(t, bad, `"${t}"`);
});

test("honesty: reminders are labelled as reminders, never promised", () => {
  assert.equal(D.reminderLabel(null, NOW.getTime()), "Reminder");
  // A dated reminder shows its time too (walk fix, Nov 11).
  assert.equal(D.reminderLabel(at(2 * DAY), NOW.getTime()), "Reminder · Thu 12:00 PM");
  assert.equal(D.reminderLabel(at(H), NOW.getTime()), "Reminder · Today 1:00 PM");
  assert.equal(D.reminderLabel(at(10 * DAY - 3 * H), NOW.getTime()), "Reminder · Nov 20 9:00 AM");
});

test("honesty: what will happen on Accept is what the approve route does today", () => {
  const [maya] = busyOfficer().ready;
  assert.deepEqual(maya.willHappen, [
    "Maya joins as member 39",
    "Maya gets a notice that you said yes",
    "Maya joins the club's open chats",
  ]);
  for (const i of [...busyStudent().ready, ...busyOfficer().ready.slice(1)]) {
    if (i.verb?.kind !== "join_request") assert.equal(i.willHappen, undefined, i.id);
  }
});

test("sentence case: every title and detail starts with a capital, a digit or @", () => {
  for (const m of [busyOfficer(), busyStudent()]) {
    for (const i of allItems(m)) {
      assert.match(i.title, /^[A-Z0-9@]/, i.id);
      if (i.detail) assert.match(i.detail, /^[A-Z0-9@]/, `${i.id} detail`);
    }
  }
});

test("honesty: the scan itself catches the lines it must", () => {
  for (const bad of ["Otto sent the reminder", "I'll remind you Thursday", "I drafted this for you", "ask otto", "Things Otto did"]) {
    assert.ok(DISHONEST.some((re) => re.test(bad)), bad);
  }
});

// ── Counts ─────────────────────────────────────────────────────────────────

test("counts: exact for officers; another person's count shows to others only from 5 up", () => {
  assert.equal(D.shownCount(2, true), 2);
  assert.equal(D.shownCount(0, true), 0);
  assert.equal(D.shownCount(4, false), null);
  assert.equal(D.shownCount(5, false), 5);
  assert.equal(D.shownCount(38.9, false), 38);
  for (const junk of [null, undefined, NaN, -1, Infinity]) assert.equal(D.shownCount(junk as number, true), null, String(junk));
});

test("counts: check-ins show the officer's exact number, and nothing when unknown or none", () => {
  const m = D.buildDesk(
    officerInput({
      events: [
        event("three", -2 * DAY, { checked_in_count: 3 }),
        event("unknown", -3 * DAY, { checked_in_count: null }),
        event("zero", -4 * DAY, { checked_in_count: 0 }),
      ],
      latestPostAt: at(-H),
    }),
    NOW,
  );
  const checkins = m.done.filter((i) => i.kind === "checkin");
  assert.deepEqual(checkins.map((i) => i.title), ["3 checked in at Event three"]);
});

test("counts: new members are a number, never who", () => {
  const m = busyOfficer();
  const joined = [...m.done, ...m.earlier].filter((i) => i.id.startsWith("join_request:joined:"));
  assert.deepEqual(joined.map((i) => i.title), ["2 new members", "1 new member"]);
  for (const i of joined) assert.doesNotMatch(`${i.title} ${i.detail}`, /Maya|Jordan|@/);
});

test("counts: a student desk prints no one else's count", () => {
  for (const i of allItems(busyStudent())) {
    if (i.kind === "unread_dm") continue; // their own unread messages
    assert.doesNotMatch(`${i.title} ${i.detail ?? ""}`, /\b\d+ (going|interested|checked in|members?|followers?)\b/, i.id);
  }
});

// ── Done this week (7 days) and Earlier (8-30 days) ─────────────────────────

test("the split: 0-7 days is Done this week, 8-30 days is Earlier, older drops, newest first", () => {
  const post = (id: string, ageMs: number) => ({ id, excerpt: `Post ${id}`, createdAt: at(-ageMs) });
  const m = D.buildDesk(
    officerInput({
      posts: [post("a", H), post("b", 7 * DAY - H), post("c", 7 * DAY + H), post("d", 29 * DAY), post("e", 31 * DAY), post("future", -DAY)],
    }),
    NOW,
  );
  assert.deepEqual(m.done.map((i) => i.id), ["post:a", "post:b"]);
  assert.deepEqual(m.earlier.map((i) => i.id), ["post:c", "post:d"]);
  for (const i of [...m.done, ...m.earlier]) assert.equal(i.stamp, "done");
  assert.equal(m.done[0].whenLabel, "Today");
  assert.equal(m.earlier[1].whenLabel, "Oct 12");
});

test("the split for a student: a check-in this week, an RSVP from ten days ago is Earlier", () => {
  const m = busyStudent();
  assert.deepEqual(m.done.map((i) => i.id), ["rsvp:made:e-fri", "checkin:e-old"]);
  assert.equal(m.done[1].title, "Checked in at Blitz night");
  assert.equal(m.done[1].whenLabel, "Sat");
  assert.deepEqual(m.earlier.map((i) => i.id), ["rsvp:made:e-x"]);
  assert.equal(m.earlier[0].title, "Interested in Open mic");
});

test("the split helper is exact at the edges", () => {
  const item = (id: string) => ({ id, kind: "post" as const, title: id });
  const now = NOW.getTime();
  const { done, earlier } = D.splitDone(
    [
      { at: now - 7 * DAY, item: item("edge7") },
      { at: now - 7 * DAY - 1, item: item("just-past") },
      { at: now - 30 * DAY, item: item("edge30") },
      { at: now - 30 * DAY - 1, item: item("gone") },
      { at: NaN, item: item("nan") },
    ],
    now,
  );
  assert.deepEqual(done.map((i) => i.id), ["edge7"]);
  assert.deepEqual(earlier.map((i) => i.id), ["just-past", "edge30"]);
});

// ── Otto saw ───────────────────────────────────────────────────────────────

test("Otto saw: notifications in today's words, a cancelled event as its own kind", () => {
  const m = busyStudent();
  assert.deepEqual(m.saw.map((i) => i.kind), ["notification", "cancelled", "notification"]);
  assert.deepEqual(m.saw.map((i) => i.href), ["/posts/p9", "/orgs/chess", undefined]);
  assert.deepEqual(m.saw.map((i) => i.whenLabel), ["2h", "1d", "3d"]);
  assert.equal(m.saw[0].title, "Riley liked your post");
  // The event's name leads, so a narrow row never cuts it; the club and date are the detail.
  assert.equal(m.saw[1].title, "Blitz night");
  assert.equal(m.saw[1].detail, "Cancelled · Chess · Wed, Nov 11");
  assert.equal(m.saw[0].detail, undefined);
  assert.equal(m.saw[2].title, "Something new on your account");
});

test("Otto saw: an update shows its words under the event, a hand-over opens Club settings, nobody is named", () => {
  const notice = (id: string, type: string, over: Record<string, unknown> = {}) => ({
    id, type, createdAt: at(-H), actorName: "Riley Park", actorHandle: "riley",
    orgName: "Chess", orgHandle: "chess", postId: null, eventTitle: null, eventStartsAt: null, ...over,
  });
  const m = D.buildDesk(
    studentInput({
      notifications: [
        notice("n1", "event_update", { eventTitle: "Blitz night", eventId: "e1", updateText: "Use the side door." }),
        notice("n2", "event_update", { eventTitle: "Blitz night", eventId: "e1", updateText: null }),
        notice("n3", "club_handover_offer"),
        notice("n4", "club_handover_done"),
        notice("n5", "club_handover_declined"),
      ],
    }),
    NOW,
  );
  assert.deepEqual(m.saw.map((i) => [i.title, i.detail, i.href]), [
    ["Blitz night", "Update · Use the side door.", "/orgs/chess?event=e1"],
    ["Blitz night", "Update", "/orgs/chess?event=e1"],
    ["Wants you to be its owner", "Chess", "/orgs/chess/tools/settings"],
    ["Has a new owner", "Chess", "/orgs/chess"],
    ["Your officer said no to taking over", "Chess", "/orgs/chess/tools/settings"],
  ]);
  assert.doesNotMatch(JSON.stringify(m.saw), /Riley|riley/);
});

test("Otto saw: the Dec 9 kinds speak from the club, link nobody, and open the right place", () => {
  // Fri Nov 13 2026, 7:00 PM on campus (EST, UTC-5).
  const START = "2026-11-14T00:00:00Z";
  const notice = (id: string, type: string, over: Record<string, unknown> = {}) => ({
    id, type, createdAt: at(-H), actorName: "Riley Park", actorHandle: "riley",
    orgName: "Chess", orgHandle: "chess", postId: null, eventTitle: null, eventStartsAt: null, ...over,
  });
  const m = D.buildDesk(
    studentInput({
      notifications: [
        notice("n1", "org_role_given"),
        notice("n2", "org_verified"),
        notice("n3", "org_verify_asked"),
        notice("n4", "board_post"),
        notice("n5", "event_new", { eventTitle: "Blitz night", eventStartsAt: START, eventId: "e5" }),
        notice("n6", "event_changed", { eventTitle: "Blitz night", eventStartsAt: START }),
        notice("n7", "event_reminder_hour", { eventTitle: "Blitz night", eventStartsAt: START, eventId: "e7", orgName: null, orgHandle: null }),
        notice("n8", "repost", { postId: "p8" }),
      ],
    }),
    NOW,
  );
  const plain = (t: string | undefined) => t?.replace(/\s/g, " ");
  assert.deepEqual(m.saw.map((i) => i.title), [
    "You have a new role",
    "Verified by Vibe",
    "Asked to be verified",
    "New on the Board",
    "Blitz night",
    "Blitz night",
    "Blitz night",
    "Riley reposted your post",
  ]);
  // What happened leads; the club name is the detail, so a long name is what gets cut.
  assert.deepEqual(m.saw.slice(0, 4).map((i) => plain(i.detail)), ["Chess", "Chess", "Chess", "Chess"]);
  assert.deepEqual(m.saw.slice(4, 7).map((i) => plain(i.detail)), [
    "New event · Fri, Nov 13, 7:00 PM · Chess",
    "New time or place · Fri, Nov 13, 7:00 PM · Chess",
    "Reminder · Fri, Nov 13, 7:00 PM",
  ]);
  assert.deepEqual(m.saw.map((i) => i.href), [
    "/orgs/chess",
    "/orgs/chess",
    "/admin?tab=clubs",
    "/orgs/chess?tab=board",
    "/orgs/chess?event=e5",
    "/orgs/chess",
    "/campus?tab=events&event=e7",
    "/posts/p8",
  ]);
  // From the club: nobody is named or linked. A repost is a person's.
  assert.deepEqual(m.saw.map((i) => Boolean(i.actor)), [false, false, false, false, false, false, false, true]);
  for (const t of strings(m)) for (const bad of DISHONEST) assert.doesNotMatch(t, bad, `"${t}"`);
});

// ── Walk fixes (Nov 11) ────────────────────────────────────────────────────

const personal = {
  unreadDms: 3,
  followers: [{ id: "f1", name: "Sam", handle: "sam", followedAt: at(-H) }],
  reminders: [
    { id: "r-undated", title: "Order shirts", remindAt: null },
    { id: "r-dated", title: "Book the room", remindAt: at(DAY) },
  ],
};

test("youWaiting: acting as a club counts the person's own Ready pile, from the rows already read", () => {
  const m = D.buildDesk(officerInput({}, personal), NOW);
  // 1 unread row + 1 follow-back + 1 undated reminder; the dated one is Scheduled, not waiting.
  assert.equal(m.youWaiting, 3);
  assert.equal(D.buildDesk(officerInput(), NOW).youWaiting, 0);
  // On the You desk they ARE the Ready pile, so nothing extra waits.
  assert.equal(D.buildDesk(studentInput(personal), NOW).youWaiting, 0);
});

test("sky line: a clear club with things on your own desk never says a bare all clear", () => {
  const m = D.buildDesk(officerInput({}, personal), NOW);
  assert.equal(m.say, "all clear here. three things wait on your own desk.");
  assert.equal(D.skyLine({ ready: 0, scheduled: 2, you: 1 }), "all clear here. one thing waits on your own desk.");
  // A club with its own things ready keeps its line; the chip carries "You · 3 waiting".
  const busy = D.buildDesk(officerInput({ requests: [request("r1", "Maya")] }, personal), NOW);
  assert.match(busy.say, /^one thing is ready\./);
  assert.equal(busy.youWaiting, 3);
  // The person's own reads failed: the club is clear "here", the rest is unknown.
  const lost = D.buildDesk(officerInput({}, { missing: ["dms"] }), NOW);
  assert.equal(lost.say, "all clear here. part of your own desk didn't load.");
});

test("the folded bar's note follows the sky line: never all clear over a failure", () => {
  const student = D.buildDesk(studentInput(), NOW);
  assert.equal(D.deskFoldNote(student, []), "all clear");
  for (const f of ["dms", "asking", "upcoming"]) assert.equal(D.deskFoldNote(student, [f]), "part didn't load", f);
  assert.equal(D.deskFoldNote(student, ["activity"]), "all clear");
  assert.equal(D.deskFoldNote(busyStudent(), ["dms"]), "3 ready for you");
  const club = D.buildDesk(officerInput({}, personal), NOW);
  assert.equal(D.deskFoldNote(club, []), "clear here · 3 on your desk");
  assert.equal(D.deskFoldNote(D.buildDesk(officerInput(), NOW), ["asking"]), "clear here · part didn't load");
  assert.equal(D.deskFoldNote(D.buildDesk(officerInput(), NOW), []), "all clear");
  for (const t of [D.deskFoldNote(club), club.say]) for (const bad of DISHONEST) assert.doesNotMatch(t, bad, t);
});

test("a cut-off title never ends in punctuation before the ellipsis", () => {
  const text = `${"a".repeat(78)}. More words after the cut`;
  assert.equal(D.oneLine(text), `${"a".repeat(78)}…`);
  assert.equal(D.oneLine("Short. Fine."), "Short. Fine.");
  assert.equal(D.oneLine(`${"b".repeat(77)}, — next`), `${"b".repeat(77)}…`);
});

// ── Names link to profiles (polish 1, Nov 11) ──────────────────────────────

test("names: a follow-back, a notice and a visible requester carry their profile as actor", () => {
  const student = D.buildDesk(
    studentInput({
      followers: [
        { id: "f1", name: "Kendall Ross", handle: "kendall", followedAt: at(-H) },
        { id: "f2", name: "No Handle", handle: null, followedAt: at(-2 * H) },
      ],
      notifications: [
        { id: "n1", type: "follow", createdAt: at(-H), actorName: "Kendall Ross", actorHandle: "kendall", orgName: null, orgHandle: null, postId: null, eventTitle: null, eventStartsAt: null },
        { id: "n2", type: "post_like", createdAt: at(-H), actorName: "Riley", actorHandle: null, orgName: null, orgHandle: null, postId: "p1", eventTitle: null, eventStartsAt: null },
        { id: "n3", type: "event_cancelled", createdAt: at(-H), actorName: null, actorHandle: "officer", orgName: "Chess", orgHandle: "chess", postId: null, eventTitle: "Blitz", eventStartsAt: at(DAY) },
        { id: "n4", type: "brand_new_type", createdAt: at(-H), actorName: "Some", actorHandle: "some", orgName: null, orgHandle: null, postId: null, eventTitle: null, eventStartsAt: null },
        { id: "n5", type: "org_join_request", createdAt: at(-H), actorName: "Casey Lin", actorHandle: "casey_l", orgName: "Chess", orgHandle: "chess", postId: null, eventTitle: null, eventStartsAt: null },
      ],
    }),
    NOW,
  );
  const fb = student.ready.filter((i) => i.kind === "follow_back");
  assert.deepEqual(fb[0].actor, { name: "Kendall", href: "/profile/kendall" });
  assert.equal(fb[1].actor, undefined, "no handle, no link");
  assert.deepEqual(student.saw[0].actor, { name: "Kendall", href: "/profile/kendall" });
  assert.equal(student.saw[1].actor, undefined, "no handle (restricted or gone), no link");
  assert.equal(student.saw[2].actor, undefined, "a cancelled event names nobody");
  assert.equal(student.saw[3].actor, undefined, "a title that doesn't open with the name links nobody");
  assert.equal(student.saw[4].title, "Casey asked to join Chess");
  assert.deepEqual(student.saw[4].actor, { name: "Casey", href: "/profile/casey_l" });

  const officer = D.buildDesk(
    officerInput({
      requests: [
        { ...request("r1", "Maya Lopez"), linkable: true },
        { ...request("r2", "Jordan Lee"), linkable: false },
        request("r3", "Alex Kim"),
      ],
    }),
    NOW,
  );
  const reqs = officer.ready.filter((i) => i.kind === "join_request");
  assert.deepEqual(reqs[0].actor, { name: "Maya", href: "/profile/maya%20lopez" });
  assert.equal(reqs[1].actor, undefined, "a requester the viewer can't see is never linked");
  assert.equal(reqs[2].actor, undefined, "linkable must be said, never assumed");
});

test("names: every actor's name opens its row's title, and only profiles are linked", () => {
  const items = [...allItems(busyOfficer()), ...allItems(busyStudent())];
  for (const i of items) {
    if (!i.actor) continue;
    assert.ok(i.title.startsWith(`${i.actor.name} `), i.title);
    assert.match(i.actor.href, /^\/profile\/[^/]+$/);
  }
  assert.equal(D.deskActor("Someone liked your post", "Someone", "x").actor, undefined);
  assert.deepEqual(D.deskActor("@kay followed you", "@kay", "kay").actor, { name: "@kay", href: "/profile/kay" });
});

// ── Dec 10, 2026 walk fixes (R29, R30) ──────────────────────────────────────

test("R29: a club's posts read 'Posted', never 'on the Board' (the Board is a chat room)", () => {
  const m = D.buildDesk(officerInput({ posts: [{ id: "p1", excerpt: "Dues are free this term.", createdAt: at(-2 * H) }] }), NOW);
  const post = m.done.find((i) => i.id === "post:p1");
  assert.equal(post?.detail, "Posted");
  for (const i of [...m.done, ...m.earlier]) assert.doesNotMatch(i.detail ?? "", /Board/, i.id);
});

test("R30: with no desk named, Otto opens where the most waits", () => {
  const clubs = [CLUB, CLUB_2];
  const none = new Map<string, number>();
  // Requests or drafts waiting at the second club: that one, not the first by name.
  assert.equal(D.chooseOpeningDesk(clubs, new Map([["org-2", 1]]), 0)?.handle, "chess");
  assert.equal(D.chooseOpeningDesk(clubs, new Map([["org-1", 2], ["org-2", 3]]), 0)?.handle, "chess");
  // A tie keeps the clubs' own order (owner rows first, then by name).
  assert.equal(D.chooseOpeningDesk(clubs, new Map([["org-1", 2], ["org-2", 2]]), 0)?.handle, "canalrun");
  // Nothing at any club, something on their own desk: their own desk.
  assert.equal(D.chooseOpeningDesk(clubs, none, 1), null);
  assert.equal(D.chooseOpeningDesk(clubs, new Map([["org-1", 0]]), 2), null);
  // A club with people waiting on an answer outranks a busier own desk.
  assert.equal(D.chooseOpeningDesk(clubs, new Map([["org-1", 1]]), 4)?.handle, "canalrun");
  // Nothing anywhere: the first club, as before. No clubs: the own desk.
  assert.equal(D.chooseOpeningDesk(clubs, none, 0)?.handle, "canalrun");
  assert.equal(D.chooseOpeningDesk([], new Map([["org-1", 3]]), 0), null);
  // A count for a club they don't run, or a bad number, never picks.
  assert.equal(D.chooseOpeningDesk(clubs, new Map([["org-9", 5], ["org-2", Number.NaN]]), 0)?.handle, "canalrun");
});

test("R30: youWaitingCount is the You desk's own Ready pile", () => {
  assert.equal(D.youWaitingCount({ unreadDms: 0, followers: [], reminders: [], drafts: [] }, NOW), 0);
  const n = D.youWaitingCount(
    {
      unreadDms: 2,
      followers: [{ id: "u1", name: "Maya", handle: "maya", followedAt: at(-H) }],
      reminders: [{ id: "r1", title: "Book the room", remindAt: null }],
      drafts: [{ id: "d1", excerpt: "Hi", createdAt: at(-H) }],
    },
    NOW,
  );
  assert.equal(n, 4);
  assert.equal(n, D.buildDesk(studentInput({ unreadDms: 2, followers: [{ id: "u1", name: "Maya", handle: "maya", followedAt: at(-H) }], reminders: [{ id: "r1", title: "Book the room", remindAt: null }], drafts: [{ id: "d1", excerpt: "Hi", createdAt: at(-H) }] }), NOW).ready.length);
});

test("R31: the corner's spoken name counts only what is above zero", () => {
  assert.equal(D.ottoCornerLabel(false, 0, 1, true), "Open Otto · 1 unread chat");
  assert.equal(D.ottoCornerLabel(false, 2, 0, true), "Open Otto · 2 new");
  assert.equal(D.ottoCornerLabel(false, 2, 3, true), "Open Otto · 2 new, 3 unread chats");
  assert.equal(D.ottoCornerLabel(false, 0, 0, true), "Open Otto and Messages");
  assert.equal(D.ottoCornerLabel(false, 0, 0, false), "Open Otto");
  assert.equal(D.ottoCornerLabel(true, 4, 4, true), "Close Otto");
  for (const [n, c] of [[0, 1], [0, 0], [0, 5]]) assert.doesNotMatch(D.ottoCornerLabel(false, n, c, true), /\b0 new\b/);
});
