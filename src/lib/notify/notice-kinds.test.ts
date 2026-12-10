/**
 * Tests for notice-kinds.ts (Dec 9, 2026): the kind list matches migration
 * 20261209120000's CHECK, the in-app words and taps of the nine new kinds,
 * and planNoticeRows, the pure half of insertNotice.
 *
 * Run with:
 *   node --test src/lib/notify/notice-kinds.test.ts
 *
 * WHY THE RESOLVE HOOK: notice-kinds.ts imports "../push/event-notice" with no
 * extension, which Node's type stripping doesn't resolve.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (s: string, c: unknown, n: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("notice-kinds.test.ts needs Node >= 22.15");
registerHooks({
  resolve(specifier, context, nextResolve) {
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

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const START = "2026-11-14T00:00:00Z"; // Fri Nov 13, 7:00 PM on campus
const plain = (s: string | null | undefined) => (s == null ? s : s.replace(/\s/g, " "));

// ── The list and the migration ──────────────────────────────────────────────

test("NOTICE_TYPES is exactly the migration's CHECK list, in order", () => {
  const add = body.match(/add constraint notifications_type_check\s+check \(type in \(([^)]*)\)\)/);
  assert.ok(add, "the migration adds notifications_type_check");
  const listed = (add[1] ?? "").split(",").map((v) => v.trim().replace(/^'|'$/g, ""));
  assert.deepEqual(listed, [...K.NOTICE_TYPES]);
  assert.deepEqual([...K.NEW_NOTICE_TYPES], [
    "org_role_given", "org_verified", "org_verify_asked", "event_changed", "event_new",
    "board_post", "event_reminder_day", "event_reminder_hour", "repost",
  ]);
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
});

// ── Words and taps ──────────────────────────────────────────────────────────

test("words: club kinds name the club, event kinds lead with the event", () => {
  const f = { orgName: "Chess", orgHandle: "chess", eventTitle: "Blitz night", eventStartsAt: START };
  assert.equal(K.clubNoticeWords({ ...f, type: "org_role_given" })?.line, "Chess gave you a new role");
  assert.equal(K.clubNoticeVerb("org_role_given")?.verb, "gave you a new role");
  assert.equal(K.clubNoticeWords({ ...f, type: "org_verified" })?.line, "Vibe verified Chess");
  assert.equal(K.clubNoticeWords({ ...f, type: "org_verify_asked" })?.title, "Chess asked to be verified");
  assert.equal(K.clubNoticeWords({ ...f, type: "board_post" })?.title, "Chess posted on the Board");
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
