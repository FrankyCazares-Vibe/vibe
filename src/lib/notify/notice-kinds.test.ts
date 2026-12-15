/**
 * Tests for notice-kinds.ts (Dec 9, 2026): the kind list matches migration
 * 20261209120000's CHECK, the in-app words and taps of the nine new kinds,
 * and planNoticeRows, the pure half of insertNotice.
 *
 * Run with:
 *   node --test src/lib/notify/notice-kinds.test.ts
 *
 * WHY THE RESOLVE HOOK: notice-kinds.ts imports "../push/event-notice" with no
 * extension, which Node's type stripping doesn't resolve; desk.ts (the
 * static twin's check) imports "@/..." paths.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (s: string, c: unknown, n: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("notice-kinds.test.ts needs Node >= 22.15");
const SRC_ROOT = new URL("../../", import.meta.url);
registerHooks({
  resolve(specifier, context, nextResolve) {
    // "@/": desk.ts, loaded only by the static-twin test at the end.
    if (specifier.startsWith("@/")) return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context);
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith(".") && !/\.[cm]?[jt]sx?$/.test(specifier)) return nextResolve(`${specifier}.ts`, context);
      throw err;
    }
  },
});

const K = (await import(new URL("./notice-kinds.ts", import.meta.url).href)) as typeof import("./notice-kinds");
const E = (await import(new URL("../push/event-notice.ts", import.meta.url).href)) as typeof import("../push/event-notice");

const SQL = readFileSync(new URL("../../../supabase/migrations/20261209120000_notice_kinds.sql", import.meta.url), "utf8");
const body = SQL.split("\n").filter((l) => !l.trimStart().startsWith("--")).join("\n");
/** "By request" events (Dec 11, 2026) widen the CHECK to 20 kinds. */
const REQUESTS_SQL_URL = new URL("../../../supabase/migrations/20261211180000_event_requests.sql", import.meta.url);
/** The event update and the hand-over kinds (Dec 14, 2026) widen it to 24. */
const UPDATES_SQL_URL = new URL("../../../supabase/migrations/20261215100000_event_updates_and_handover.sql", import.meta.url);
/** A migration's SQL without its comment lines. */
const sqlOf = (url: URL) => readFileSync(url, "utf8").split("\n").filter((l) => !l.trimStart().startsWith("--")).join("\n");

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const START = "2026-11-14T00:00:00Z"; // Fri Nov 13, 7:00 PM on campus
const plain = (s: string | null | undefined) => (s == null ? s : s.replace(/\s/g, " "));

// ── The list and the migration ──────────────────────────────────────────────

/** Every list a migration's `add constraint notifications_type_check` gives, in file order. */
function checkLists(sqlBody: string): string[][] {
  const re = /add constraint notifications_type_check\s+check\s*\(\s*type\s+in\s*\(([^)]*)\)\s*\)/gi;
  return [...sqlBody.matchAll(re)].map((m) => (m[1] ?? "").split(",").map((v) => v.trim().replace(/^'|'$/g, "")));
}

test("the Dec 9 migration's CHECK list is NOTICE_TYPES' first 18, in order", () => {
  const lists = checkLists(body);
  assert.equal(lists.length, 1, "the migration adds notifications_type_check");
  assert.deepEqual(lists[0], [...K.NOTICE_TYPES].slice(0, 18));
  assert.deepEqual([...K.NEW_NOTICE_TYPES], [
    "org_role_given", "org_verified", "org_verify_asked", "event_changed", "event_new",
    "board_post", "event_reminder_day", "event_reminder_hour", "repost",
  ]);
});

test("20261211180000's CHECK list is NOTICE_TYPES' first 20, in order (both request kinds last)", () => {
  assert.ok(existsSync(REQUESTS_SQL_URL), "migration 20261211180000_event_requests.sql is in the tree");
  const lists = checkLists(sqlOf(REQUESTS_SQL_URL));
  assert.ok(lists.length >= 1, "the migration adds notifications_type_check");
  assert.deepEqual(lists.at(-1), [...K.NOTICE_TYPES].slice(0, 20));
  assert.deepEqual([...K.REQUEST_NOTICE_TYPES], ["event_request", "event_request_approved"]);
  assert.deepEqual(K.NOTICE_TYPES.slice(18, 20), ["event_request", "event_request_approved"]);
});

test("NOTICE_TYPES is exactly 20261215100000's CHECK list, in order, and its shape names the same kinds", () => {
  const sql = sqlOf(UPDATES_SQL_URL);
  assert.deepEqual(checkLists(sql).at(-1), [...K.NOTICE_TYPES]);
  assert.deepEqual(K.NOTICE_TYPES.slice(20), [...K.UPDATE_NOTICE_TYPES, ...K.HANDOVER_NOTICE_TYPES]);
  // Which kinds must name an event, and which a club.
  const shape = sql.match(/add constraint notifications_notice_kinds_shape\s+check \(([\s\S]*?)\n\s+\);/)?.[1] ?? "";
  const kindsBefore = (col: string) =>
    [...(shape.match(new RegExp(`type not in \\(([^)]*)\\)\\s*or ${col} is not null`))?.[1] ?? "").matchAll(/'(\w+)'/g)].map((m) => m[1]).sort();
  assert.deepEqual(kindsBefore("event_id"), [...K.EVENT_NOTICE_TYPES].sort());
  assert.deepEqual(kindsBefore("org_id"), [...K.ORG_NOTICE_TYPES].sort());
});

test("the migration is one transaction with in-transaction post-checks and the reminder index", () => {
  assert.equal((body.match(/^begin;$/gm) ?? []).length, 1);
  assert.equal((body.match(/^commit;$/gm) ?? []).length, 1);
  assert.ok(body.indexOf("post-check ok") < body.indexOf("commit;"));
  assert.match(body, /references public\.events \(id\) on delete cascade/);
  assert.match(body, /create unique index if not exists notifications_event_reminder_once\s+on public\.notifications \(user_id, event_id, type\)\s+where type in \('event_reminder_day', 'event_reminder_hour'\)/);
  // No grant or revoke: the browser roles stay read-only (T2).
  assert.doesNotMatch(body, /\b(grant|revoke)\b/i);
});

test("every new club kind is a club notice everywhere; repost is a person's", () => {
  for (const t of K.NEW_CLUB_NOTICE_TYPES) {
    assert.equal(E.isClubNotice(t), true, t);
    assert.equal(K.isNewClubNotice(t), true, t);
  }
  assert.equal(E.isClubNotice("repost"), false);
  assert.equal(K.isNewClubNotice("repost"), false);
  assert.equal(K.isNewClubNotice("event_cancelled"), false);
  // Both request kinds are club notices (critique 9): the asker's name never
  // reaches an officer's list, and the officer never reaches the asker's.
  for (const t of K.REQUEST_NOTICE_TYPES) {
    assert.ok(K.NEW_CLUB_NOTICE_TYPES.includes(t), t);
    assert.equal(K.isEventNoticeType(t), true, t);
  }
});

// ── "By request" events (Dec 11, 2026) ──────────────────────────────────────

test("request words: never the person, the club only when it was read, the event first", () => {
  const f = { orgName: "Chess", orgHandle: "chess", eventTitle: "Blitz night", eventStartsAt: START };
  const ask = K.clubNoticeWords({ ...f, type: "event_request" });
  assert.equal(ask?.title, "Blitz night");
  assert.equal(plain(ask?.detail), "New requests to go · Fri, Nov 13, 7:00 PM · Chess");
  assert.equal(plain(ask?.line), "New requests to go to Blitz night · Fri, Nov 13, 7:00 PM");
  const yes = K.clubNoticeWords({ ...f, type: "event_request_approved" });
  assert.equal(yes?.title, "Blitz night");
  assert.equal(plain(yes?.detail), "You're in · Fri, Nov 13, 7:00 PM · Chess");
  assert.equal(plain(yes?.line), "Chess approved your request to go to Blitz night · Fri, Nov 13, 7:00 PM");
  // A club that couldn't be read: the sentence names no club.
  assert.equal(
    K.clubNoticeWords({ type: "event_request_approved", eventTitle: "Blitz night" })?.line,
    "Your request to go to Blitz night was approved",
  );
  assert.equal(K.clubNoticeWords({ type: "event_request" })?.line, "New requests to go to an event");
  // The rows know no actor at all: nothing a name could come from.
  for (const type of K.REQUEST_NOTICE_TYPES) {
    const w = K.clubNoticeWords({ type, orgName: "Chess", eventTitle: "Blitz" });
    for (const t of [w?.title, w?.detail, w?.line]) assert.doesNotMatch(t ?? "", /Maya|someone asked/i);
  }
  assert.deepEqual(K.clubNoticeVerb("event_request"), { verb: "has new requests to go to", event: true });
  assert.deepEqual(K.clubNoticeVerb("event_request_approved"), { verb: "approved your request to go to", event: true });
});

test("request taps: an ask opens the club's Requests, an approval opens the event", () => {
  assert.equal(K.noticeKindHref({ type: "event_request", orgHandle: "chess", eventId: "e1" }), "/orgs/chess/tools/requests");
  assert.equal(K.noticeKindHref({ type: "event_request", eventId: "e1" }), "/campus?tab=orgs");
  assert.equal(K.noticeKindHref({ type: "event_request_approved", orgHandle: "chess", eventId: "e1" }), "/orgs/chess?event=e1");
  assert.equal(K.noticeKindHref({ type: "event_request_approved", eventId: "e1" }), "/campus?tab=events&event=e1");
});

test("request rows carry the event and its club; the asker is told nothing of their own", () => {
  const { rows, skipped } = K.planNoticeRows(
    [
      { userId: U(2), type: "event_request", actorId: U(1), eventId: EVENT.id },
      { userId: U(1), type: "event_request_approved", actorId: U(2), eventId: EVENT.id },
      { userId: U(1), type: "event_request", actorId: U(1), eventId: EVENT.id },
      { userId: U(1), type: "event_request_approved", actorId: U(2) },
    ],
    events,
  );
  assert.deepEqual(skipped.map((s) => s.reason), ["self", "no_event"]);
  for (const r of rows) {
    assert.equal(r.event_id, EVENT.id);
    assert.equal(r.org_id, U(60));
    assert.equal(r.event_title, "Blitz night");
    assert.equal(r.event_starts_at, START);
  }
});

// ── An event update, and handing a club over (Dec 14, 2026) ─────────────────

test("an update: the event's name, then the words cut short; the plain sentence never carries them", () => {
  const f = { type: "event_update", orgName: "Chess", orgHandle: "chess", eventId: "e1", eventTitle: "Blitz night", eventStartsAt: START };
  const w = K.clubNoticeWords({ ...f, updateText: "The door is on\n the 11th Street side." });
  assert.deepEqual(w, {
    title: "Blitz night",
    detail: "Update · The door is on the 11th Street side.",
    line: "Chess sent an update about Blitz night",
  });
  // 280 characters of emoji: cut by code point, so never half of one.
  const long = K.clubNoticeWords({ ...f, updateText: "🎉".repeat(280) })?.detail ?? "";
  assert.equal(Array.from(long).length, "Update · ".length + 60);
  assert.match(long, /🎉…$/u);
  // Words that couldn't be read, a club and an event that lost their names.
  assert.equal(K.clubNoticeWords(f)?.detail, "Update");
  assert.equal(K.clubNoticeWords({ type: "event_update" })?.line, "A club sent an update about an event");
  assert.equal(K.noticeKindHref(f), "/orgs/chess?event=e1");
});

test("a hand-over names the club, never a person, and an offer opens Club settings", () => {
  const line = (type: string, orgName: string | null = "Chess") => K.clubNoticeWords({ type, orgName })?.line;
  assert.equal(line("club_handover_offer"), "Chess wants you to be its owner");
  assert.equal(line("club_handover_done"), "Chess has a new owner");
  assert.equal(line("club_handover_declined"), "Your officer said no to taking over Chess");
  assert.equal(line("club_handover_declined", null), "Your officer said no to taking over your club");
  for (const type of K.HANDOVER_NOTICE_TYPES) {
    const w = K.clubNoticeWords({ type, orgName: "Chess" });
    assert.ok(w && !w.title.includes("Chess") && w.detail === "Chess", `${type}: the club is the second line (N8)`);
  }
  assert.equal(K.noticeKindHref({ type: "club_handover_offer", orgHandle: "chess" }), "/orgs/chess/tools/settings");
  assert.equal(K.noticeKindHref({ type: "club_handover_declined", orgHandle: "chess" }), "/orgs/chess/tools/settings");
  assert.equal(K.noticeKindHref({ type: "club_handover_done", orgHandle: "chess" }), "/orgs/chess");
  assert.equal(K.noticeKindHref({ type: "club_handover_offer" }), "/campus?tab=orgs");
});

test("only the database writes an update's notice; a hand-over's needs its club; no row names event_update_id", () => {
  const { rows, skipped } = K.planNoticeRows(
    [
      { userId: U(1), type: "event_update", actorId: U(2), eventId: EVENT.id },
      { userId: U(1), type: "club_handover_offer", actorId: U(2) },
      { userId: U(1), type: "club_handover_offer", actorId: U(2), orgId: U(60) },
    ],
    events,
  );
  assert.deepEqual(skipped.map((s) => s.reason), ["database_only", "no_club"]);
  assert.equal(rows.length, 1);
  // A column a database that's behind doesn't have would sink every notice.
  assert.equal("event_update_id" in rows[0], false);
});

// ── Words and taps ──────────────────────────────────────────────────────────

test("words: club kinds name the club, event kinds lead with the event", () => {
  const f = { orgName: "Chess", orgHandle: "chess", eventTitle: "Blitz night", eventStartsAt: START };
  assert.equal(K.clubNoticeWords({ ...f, type: "org_role_given" })?.line, "Chess gave you a new role");
  assert.equal(K.clubNoticeVerb("org_role_given")?.verb, "gave you a new role");
  assert.equal(K.clubNoticeWords({ ...f, type: "org_verified" })?.line, "Vibe verified Chess");
  // N8: a club kind's title is what happened; the club is the second line.
  assert.deepEqual(K.clubNoticeWords({ ...f, type: "org_role_given" }), {
    title: "You have a new role", detail: "Chess", line: "Chess gave you a new role",
  });
  assert.equal(K.clubNoticeWords({ ...f, type: "org_verified" })?.title, "Verified by Vibe");
  assert.equal(K.clubNoticeWords({ ...f, type: "org_verify_asked" })?.title, "Asked to be verified");
  assert.equal(K.clubNoticeWords({ ...f, type: "org_verify_asked" })?.line, "Chess asked to be verified");
  assert.equal(K.clubNoticeWords({ ...f, type: "board_post" })?.title, "New on the Board");
  assert.equal(K.clubNoticeWords({ ...f, type: "board_post" })?.detail, "Chess");
  assert.equal(K.clubNoticeWords({ ...f, type: "board_post" })?.line, "Chess posted on the Board");
  const added = K.clubNoticeWords({ ...f, type: "event_new" });
  assert.equal(added?.title, "Blitz night");
  assert.equal(plain(added?.detail), "New event · Fri, Nov 13, 7:00 PM · Chess");
  assert.equal(plain(added?.line), "Chess added Blitz night · Fri, Nov 13, 7:00 PM");
  // R27: a change notice can't tell the time from the place, so it never reads as a new time.
  const changed = K.clubNoticeWords({ ...f, type: "event_changed" });
  assert.equal(plain(changed?.line), "Chess changed the time or place of Blitz night · Fri, Nov 13, 7:00 PM");
  assert.equal(plain(changed?.detail), "New time or place · Fri, Nov 13, 7:00 PM · Chess");
  assert.equal(K.clubNoticeVerb("event_changed")?.verb, "changed the time or place of");
  for (const t of [changed?.title, changed?.detail, changed?.line]) assert.doesNotMatch(t ?? "", /\bnow\b/, String(t));
  assert.equal(plain(K.clubNoticeWords({ ...f, type: "event_reminder_day" })?.line), "Reminder: Blitz night · Fri, Nov 13, 7:00 PM");
  // A club that couldn't be read, an event that lost its title.
  assert.equal(K.clubNoticeWords({ type: "org_verified" })?.line, "Vibe verified A club");
  // No club name: the one sentence is the title, and there is no second line.
  assert.deepEqual(K.clubNoticeWords({ type: "board_post", orgName: "  " }), {
    title: "A club posted on the Board", line: "A club posted on the Board",
  });
  assert.equal(K.clubNoticeWords({ type: "event_reminder_hour" })?.line, "Reminder: an event");
  assert.equal(K.clubNoticeWords({ type: "event_reminder_hour" })?.detail, "Reminder");
  // Not one of the new club kinds.
  for (const t of ["like", "event_cancelled", "repost", "nope"]) assert.equal(K.clubNoticeWords({ type: t }), null, t);
});

test("words never promise a reminder or say when relative to now", () => {
  for (const type of K.NEW_CLUB_NOTICE_TYPES) {
    const w = K.clubNoticeWords({ type, orgName: "Chess", eventTitle: "Blitz", eventStartsAt: START });
    for (const t of [w?.title, w?.detail, w?.line]) {
      if (!t) continue;
      assert.doesNotMatch(t, /\b(will|tomorrow|in an hour|remind(s|ing)? you)\b/i, t);
      assert.doesNotMatch(t, /\b(orgs?|organizations?|publish|attendees)\b/i, t);
    }
  }
});

test("taps: the event on its club's page, else the club, else the Events tab", () => {
  assert.equal(K.noticeKindHref({ type: "event_new", orgHandle: "chess", eventId: "e 1" }), "/orgs/chess?event=e%201");
  assert.equal(K.noticeKindHref({ type: "event_changed", orgHandle: "chess" }), "/orgs/chess");
  assert.equal(K.noticeKindHref({ type: "event_reminder_day", eventId: "e1" }), "/campus?tab=events&event=e1");
  assert.equal(K.noticeKindHref({ type: "event_reminder_hour" }), "/campus?tab=events");
  assert.equal(K.noticeKindHref({ type: "org_role_given", orgHandle: "chess" }), "/orgs/chess");
  assert.equal(K.noticeKindHref({ type: "board_post" }), "/campus?tab=orgs");
  // R24: a Board post opens the club on its Board tab, not Posts.
  assert.equal(K.noticeKindHref({ type: "board_post", orgHandle: "chess" }), "/orgs/chess?tab=board");
  assert.equal(K.noticeKindHref({ type: "board_post", orgHandle: "a b" }), "/orgs/a%20b?tab=board");
  assert.equal(K.noticeKindHref({ type: "org_verified", orgHandle: "chess" }), "/orgs/chess");
  assert.equal(K.noticeKindHref({ type: "org_verify_asked", orgHandle: "chess" }), "/admin?tab=clubs");
  assert.equal(K.noticeKindHref({ type: "repost", postId: "p1" }), "/posts/p1");
  assert.equal(K.noticeKindHref({ type: "repost" }), null);
  assert.equal(K.noticeKindHref({ type: "like", postId: "p1" }), null);
});

// ── planNoticeRows ──────────────────────────────────────────────────────────

const EVENT = { id: U(50), title: "  Blitz   night ", starts_at: START, org_id: U(60), creator_id: U(70) };
const events = new Map([[EVENT.id, EVENT]]);

test("an event kind copies the event, takes its club and its creator as the actor", () => {
  const { rows, skipped } = K.planNoticeRows([{ userId: U(1), type: "event_new", eventId: EVENT.id }], events);
  assert.deepEqual(skipped, []);
  assert.deepEqual(rows, [{
    user_id: U(1), actor_id: U(70), type: "event_new", org_id: U(60), event_id: EVENT.id,
    post_id: null, comment_id: null, message_id: null, event_title: "Blitz night", event_starts_at: START,
  }]);
  // A change carries the NEW start the caller passes.
  const changed = K.planNoticeRows(
    [{ userId: U(1), type: "event_changed", eventId: EVENT.id, actorId: U(2), eventStartsAt: "2026-11-15T00:00:00Z" }],
    events,
  ).rows[0];
  assert.equal(changed.actor_id, U(2));
  assert.equal(changed.event_starts_at, "2026-11-15T00:00:00Z");
});

test("the rules: shape, ids, self, and a reminder's self-actor", () => {
  const plan = K.planNoticeRows(
    [
      { userId: U(1), type: "connection" as never, actorId: U(2) },
      { userId: "nope", type: "follow", actorId: U(2) },
      { userId: U(1), type: "event_new", actorId: U(2) },
      { userId: U(1), type: "event_new", actorId: U(2), eventId: U(99) },
      { userId: U(1), type: "board_post", actorId: U(2) },
      { userId: U(1), type: "repost", actorId: U(2) },
      { userId: U(1), type: "org_verified", actorId: U(1), orgId: U(60) },
      { userId: U(1), type: "follow" },
      { userId: U(70), type: "event_reminder_hour", eventId: EVENT.id },
      { userId: U(1), type: "org_verified", actorId: U(2), orgId: U(60), eventId: EVENT.id },
    ],
    events,
  );
  assert.deepEqual(plan.skipped.map((s) => s.reason), [
    "bad_type", "bad_user", "no_event", "event_gone", "no_club", "no_post", "self", "no_actor",
  ]);
  assert.equal(plan.rows.length, 2);
  // The creator going to their own event is still reminded.
  assert.equal(plan.rows[0].type, "event_reminder_hour");
  assert.equal(plan.rows[0].actor_id, U(70));
  // A club kind never carries an event id or the event's copy.
  assert.equal(plan.rows[1].event_id, null);
  assert.equal(plan.rows[1].event_title, null);
});

test("a long title is cut to the 120-character column cap, by code point", () => {
  const long = { ...EVENT, title: "🎉".repeat(130) };
  const row = K.planNoticeRows([{ userId: U(1), type: "event_new", eventId: EVENT.id }], new Map([[EVENT.id, long]])).rows[0];
  assert.equal(Array.from(row.event_title ?? "").length, 120);
});

// ── Long club names (N8, Dec 10) ────────────────────────────────────────────

test("a long club name never pushes the verb out of a club kind's title", () => {
  // 40 characters, and the 50-character name limit.
  for (const orgName of ["Society of Hispanic Engineers at Indy 26", "Riverside Night Photo Collective of Indianapolis!"]) {
    const kinds = ["org_role_given", "org_verified", "org_verify_asked", "board_post"];
    const titles = kinds.map((type) => {
      const w = K.clubNoticeWords({ type, orgName });
      assert.ok(w, type);
      assert.ok(!w.title.includes(orgName), `${type}: the title leads with what happened`);
      assert.ok(w.title.length <= 24, `${type}: "${w.title}" fits a 375px row's two lines`);
      assert.equal(w.detail, orgName, `${type}: the club is the second line`);
      assert.ok(w.line.includes(orgName), `${type}: the one sentence still names the club`);
      return w.title;
    });
    assert.equal(new Set(titles).size, kinds.length, "the Board, role and verify rows read differently");
  }
});

// ── The static profile's hand copies (public/html/_otto.js) ─────────────────

const OTTO_JS = readFileSync(new URL("../../../public/html/_otto.js", import.meta.url), "utf8");

test("the static verbs match clubNoticeVerb", () => {
  const block = OTTO_JS.match(/const _OTTO_CLUB_VERBS = Object\.assign\(Object\.create\(null\), \{([\s\S]*?)\}\);/)?.[1];
  assert.ok(block, "_otto.js defines _OTTO_CLUB_VERBS");
  const rows = [...block.matchAll(/(\w+): \['([^']*)', (true|false)(, true)?\]/g)];
  assert.deepEqual(rows.map((m) => m[1]), NEW_CLUB_KINDS);
  for (const [, type, verb, event, lead] of rows) {
    assert.deepEqual({ verb, event: event === "true", ...(lead ? { lead: true } : {}) }, K.clubNoticeVerb(type), type);
  }
});
const NEW_CLUB_KINDS = [
  "org_role_given", "org_verified", "org_verify_asked", "board_post",
  "event_new", "event_changed", "event_reminder_day", "event_reminder_hour",
  "event_request", "event_request_approved",
  "event_update", "club_handover_offer", "club_handover_done", "club_handover_declined",
];

test("the static taps match noticeKindHref for every kind", () => {
  const kinds = OTTO_JS.match(/const _OTTO_EVENT_KINDS = \[[^\]]*\];/)?.[0];
  const fn = OTTO_JS.match(/function _ottoKindHref\(n\) \{[\s\S]*?\n {2}\}/)?.[0];
  assert.ok(kinds && fn, "_otto.js defines _OTTO_EVENT_KINDS and _ottoKindHref");
  const hrefOf = new Function(`${kinds} ${fn}; return _ottoKindHref;`)() as (n: unknown) => string | null;
  for (const type of K.NOTICE_TYPES) {
    for (const org of [{ handle: "chess" }, null]) {
      assert.equal(
        hrefOf({ type, org, event_id: "e1", post_id: "p1" }),
        K.noticeKindHref({ type, orgHandle: org?.handle, eventId: "e1", postId: "p1" }),
        `${type} ${org ? "with" : "without"} its club`,
      );
    }
  }
});

test("the static Otto corner's label matches ottoCornerLabel: never '0 new' (N10)", async () => {
  const src = OTTO_JS.match(/function _ottoCornerLabel\(open, news, chats\) \{[\s\S]*?\n {2}\}/)?.[0];
  assert.ok(src, "_otto.js defines _ottoCornerLabel");
  const staticLabel = new Function(`${src}; return _ottoCornerLabel;`)() as (o: boolean, n: number, c: number) => string;
  const D = (await import(new URL("../otto/desk.ts", import.meta.url).href)) as typeof import("../otto/desk");
  for (const open of [false, true]) {
    for (const news of [0, 1, 2, 1200]) {
      for (const chats of [0, 1, 3]) {
        // The static panel never says "and Messages" (the React corner's empty label).
        const want = D.ottoCornerLabel(open, news, chats, false);
        assert.equal(staticLabel(open, news, chats), want, `open=${open} news=${news} chats=${chats}`);
      }
    }
  }
  assert.equal(staticLabel(false, 0, 1), "Open Otto · 1 unread chat");
  assert.doesNotMatch(OTTO_JS, /\+ ' new' \+ \(_ottoChatsN/, "the old label builder is gone");
});
