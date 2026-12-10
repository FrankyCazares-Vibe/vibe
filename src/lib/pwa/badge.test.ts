/**
 * Tests for `badge.ts`: the Messages number, the Otto dot and the one store
 * that keeps them fresh (Dec 9, 2026). The browser wiring (listeners, the
 * 60-second timer) is left to the walk; everything it calls is here.
 *
 * Run with:
 *   node --test src/lib/pwa/badge.test.ts
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { BadgeLoad } from "./badge";

// A literal ".ts" import breaks tsc (TS5097); the variable one doesn't.
const specifier = "./badge.ts";
const {
  BADGE_MIN_GAP_MS,
  BADGE_SIGNED_OUT_GAP_MS,
  badgeText,
  createBadgeStore,
  isPushReceived,
  readBadgeCounts,
  unreadMessagesLabel,
} = (await import(specifier)) as typeof import("./badge");

test("readBadgeCounts: the route's answer, notifications as Otto's activity", () => {
  assert.deepEqual(readBadgeCounts({ ok: true, total: 5, notifications: 2, messages: 3 }), { messages: 3, activity: 2, total: 5 });
  assert.deepEqual(readBadgeCounts({ ok: true, notifications: 0, messages: 4 }), { messages: 4, activity: 0, total: 4 }, "total missing: the sum");
});

test("readBadgeCounts: anything else is null, never a made-up zero", () => {
  for (const body of [null, undefined, "3", 3, {}, { ok: false, messages: 1, notifications: 1 }, { ok: true, messages: -1, notifications: 0 }, { ok: true, messages: 1.5, notifications: 0 }, { ok: true, messages: "2", notifications: 0 }, { ok: true, messages: 2 }]) {
    assert.equal(readBadgeCounts(body), null, JSON.stringify(body));
  }
});

test("badgeText: nothing for zero, the number up to 99, then 99+", () => {
  assert.equal(badgeText(0), null);
  assert.equal(badgeText(null), null);
  assert.equal(badgeText(undefined), null);
  assert.equal(badgeText(-2), null);
  assert.equal(badgeText(1), "1");
  assert.equal(badgeText(99), "99");
  assert.equal(badgeText(100), "99+");
  assert.equal(badgeText(4000), "99+");
});

test("unreadMessagesLabel: chats and clubs alike, the real number past the cap", () => {
  assert.equal(unreadMessagesLabel(1), "1 unread");
  assert.equal(unreadMessagesLabel(3), "3 unread");
  assert.equal(unreadMessagesLabel(140), "140 unread", "never 99+");
  for (const n of [1, 2, 3, 140]) assert.doesNotMatch(unreadMessagesLabel(n), /chat/, "the count includes clubs");
});

test("isPushReceived: only the worker's message", () => {
  assert.equal(isPushReceived({ type: "PUSH_RECEIVED" }), true);
  assert.equal(isPushReceived({ type: "SIGNED_OUT" }), false);
  assert.equal(isPushReceived("PUSH_RECEIVED"), false);
  assert.equal(isPushReceived(null), false);
});

// ── The store ───────────────────────────────────────────────────────────────

const ok = (messages: number, activity: number): BadgeLoad => ({ kind: "ok", counts: { messages, activity, total: messages + activity } });

/** A store whose reads answer from `answers` in turn, on a clock the test moves. */
function rig(answers: BadgeLoad[]) {
  let clock = 1_000_000;
  let reads = 0;
  const gates: Array<() => void> = [];
  let held = false;
  const store = createBadgeStore({
    now: () => clock,
    load: () => {
      const answer = answers[Math.min(reads, answers.length - 1)];
      reads += 1;
      if (!held) return Promise.resolve(answer);
      return new Promise((resolve) => gates.push(() => resolve(answer)));
    },
  });
  let heard = 0;
  store.listen(() => {
    heard += 1;
  });
  return {
    store,
    reads: () => reads,
    heard: () => heard,
    tick: (ms: number) => {
      clock += ms;
    },
    hold: () => {
      held = true;
    },
    release: () => {
      held = false;
      for (const open of gates.splice(0)) open();
    },
  };
}

test("store: the first read lands and tells its listeners once", async () => {
  const r = rig([ok(3, 1)]);
  assert.equal(r.store.get(), null);
  await r.store.refresh();
  assert.deepEqual(r.store.get(), { messages: 3, activity: 1, total: 4 });
  assert.equal(r.heard(), 1);
});

test("store: reads nobody asked for on purpose are 5 seconds apart; a forced one isn't held back", async () => {
  const r = rig([ok(1, 0), ok(2, 0), ok(3, 0)]);
  await r.store.refresh();
  r.tick(BADGE_MIN_GAP_MS - 1);
  await r.store.refresh();
  assert.equal(r.reads(), 1, "focus right after mount: no second read");
  await r.store.refresh(true);
  assert.equal(r.reads(), 2, "a push: read now");
  r.tick(BADGE_MIN_GAP_MS);
  await r.store.refresh();
  assert.equal(r.reads(), 3);
  assert.equal(r.store.get()?.messages, 3);
});

test("store: the same answer again tells nobody", async () => {
  const r = rig([ok(2, 1), ok(2, 1)]);
  await r.store.refresh();
  await r.store.refresh(true);
  assert.equal(r.reads(), 2);
  assert.equal(r.heard(), 1);
});

test("store: asks while a read is out join it; a forced one reads again once it lands", async () => {
  const r = rig([ok(1, 0), ok(4, 0)]);
  r.hold();
  const first = r.store.refresh();
  void r.store.refresh();
  void r.store.refresh(true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(r.reads(), 1, "joined, not a second read");
  r.release();
  await first;
  // The read after it starts on a later turn.
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(r.reads(), 2, "one more read, for the push");
  assert.equal(r.store.get()?.messages, 4, "the push's change is not lost");
});

test("store: a failed read keeps what is on screen", async () => {
  const r = rig([ok(5, 2), { kind: "failed" }]);
  await r.store.refresh();
  await r.store.refresh(true);
  assert.deepEqual(r.store.get(), { messages: 5, activity: 2, total: 7 });
  assert.equal(r.heard(), 1);
});

test("store: signed out clears the badges and slows reads to once a minute", async () => {
  const r = rig([ok(5, 2), { kind: "signed-out" }, ok(1, 0)]);
  await r.store.refresh();
  await r.store.refresh(true);
  assert.equal(r.store.get(), null);
  assert.equal(r.store.isSignedOut(), true);
  r.tick(BADGE_MIN_GAP_MS);
  await r.store.refresh();
  assert.equal(r.reads(), 2, "no read 5 s later");
  r.tick(BADGE_SIGNED_OUT_GAP_MS);
  await r.store.refresh();
  assert.equal(r.reads(), 3);
  assert.equal(r.store.isSignedOut(), false, "signed back in");
  assert.deepEqual(r.store.get(), { messages: 1, activity: 0, total: 1 });
});

test("store: a load that throws is a failed read, never an unhandled rejection", async () => {
  const store = createBadgeStore({ now: () => 0, load: () => Promise.reject(new Error("offline")) });
  await store.refresh(true);
  assert.equal(store.get(), null);
});

test("store: every answer reaches the icon's reader, even one equal to the last (a push may have set the icon meanwhile)", async () => {
  const r = rig([ok(3, 0), ok(3, 0), { kind: "failed" }, { kind: "signed-out" }]);
  const seen: number[] = [];
  const stop = r.store.listenReads((c) => seen.push(c.total));
  await r.store.refresh();
  await r.store.refresh(true);
  assert.deepEqual(seen, [3, 3], "the equal answer is written again");
  assert.equal(r.heard(), 1, "the change listeners still hear it once");
  await r.store.refresh(true);
  await r.store.refresh(true);
  assert.deepEqual(seen, [3, 3], "a failed or signed-out read writes nothing");
  stop();
});

test("store: a reader that throws doesn't break the store", async () => {
  const r = rig([ok(1, 0), ok(2, 0)]);
  r.store.listenReads(() => {
    throw new Error("boom");
  });
  await r.store.refresh();
  await r.store.refresh(true);
  assert.equal(r.store.get()?.messages, 2);
});
