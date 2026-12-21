/**
 * Friends going (Dec 16, 2026; SPEC section 2): the words, the ids a read
 * may ask for, grouping the database's rows, the browser's batching store,
 * and the Settings card read as text.
 *
 *   node --test src/lib/events/friends-going.test.ts
 *
 * WHY THE RESOLVE HOOK: the modules import their neighbours extensionless.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (s: string, c: unknown, n: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("friends-going.test.ts needs Node >= 22.15 (module.registerHooks)");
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

const fg = await import("./friends-going.ts" as string) as typeof import("./friends-going");
const hook = await import("./use-friends-going.ts" as string) as typeof import("./use-friends-going");

const E1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const E2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const P = (name: string, handle = name.toLowerCase()) => ({ name, handle, avatar: null });
const read = (p: string) => readFileSync(new URL(p, new URL("../../../", import.meta.url)), "utf8");

test("the words: one, two, three, and more", () => {
  assert.equal(fg.friendsGoingWords({ total: 1, people: [P("Maya Lee")] }), "Maya is going");
  assert.equal(fg.friendsGoingWords({ total: 2, people: [P("Maya"), P("Sam")] }), "Maya and Sam are going");
  assert.equal(fg.friendsGoingWords({ total: 3, people: [P("Maya"), P("Sam"), P("Lee")] }), "Maya, Sam and Lee are going");
  assert.equal(fg.friendsGoingWords({ total: 4, people: [P("Maya"), P("Sam"), P("Lee")] }), "Maya, Sam and 2 more friends are going");
  assert.equal(fg.friendsGoingWords({ total: 3, people: [P("Maya"), P("Sam")] }), "Maya, Sam and 1 more friend are going");
});

test("the words: nobody is null; no name falls back to @handle", () => {
  assert.equal(fg.friendsGoingWords(null), null);
  assert.equal(fg.friendsGoingWords({ total: 0, people: [] }), null);
  assert.equal(fg.friendsGoingWords({ total: 1, people: [{ name: " ", handle: "maya_l", avatar: null }] }), "@maya_l is going");
  assert.equal(fg.friendsGoingWords({ total: 2, people: [] }), "2 friends are going");
});

test("the words never say the words the app keeps off screen", () => {
  const all = [fg.FRIENDS_GOING_SWITCH.title, fg.FRIENDS_GOING_SWITCH.label, fg.FRIENDS_GOING_SWITCH.help].join(" ");
  assert.doesNotMatch(all, /\borgs?\b|organization|attendee|publish|create/i);
  assert.equal(fg.FRIENDS_GOING_SWITCH.label, "Show friends when I'm going");
});

test("ids: lower-cased, each once, up to 60, anything else refused", () => {
  assert.deepEqual(fg.parseEventIds(null), []);
  assert.deepEqual(fg.parseEventIds(`${E1.toUpperCase()}, ${E1},${E2},`), [E1, E2]);
  assert.equal(fg.parseEventIds(`${E1},nope`), null);
  assert.equal(fg.parseEventIds(`${E1},1 or 1=1`), null);
  const many = Array.from({ length: 61 }, (_, i) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(i).padStart(12, "0")}`);
  assert.equal(fg.parseEventIds(many.join(",")), null);
  assert.equal(fg.parseEventIds(many.slice(0, 60).join(","))?.length, 60);
});

test("rows group by event: at most 3 people, each once, total never below them", () => {
  const rows = [
    { event_id: E1, user_id: "u1", handle: "maya", display_name: "Maya Lee", avatar_url: "https://x/a.jpg", friends_total: 5 },
    { event_id: E1, user_id: "u1", handle: "maya", display_name: "Maya Lee", avatar_url: null, friends_total: 5 },
    { event_id: E1, user_id: "u2", handle: "sam", display_name: "Sam", avatar_url: null, friends_total: 5 },
    { event_id: E1, user_id: "u3", handle: "lee", display_name: "Lee", avatar_url: null, friends_total: 5 },
    { event_id: E1, user_id: "u4", handle: "ana", display_name: "Ana", avatar_url: null, friends_total: 5 },
    { event_id: E2, user_id: "u2", handle: "sam", name: "Sam", friends_total: 0 },
    { event_id: "not-a-uuid", handle: "x", friends_total: 1 },
    null,
    { event_id: E2, handle: "", friends_total: 1 },
  ];
  const out = fg.groupFriendsGoing(rows);
  assert.deepEqual(Object.keys(out).sort(), [E1, E2]);
  assert.equal(out[E1].total, 5);
  assert.deepEqual(out[E1].people.map((p) => p.handle), ["maya", "sam", "lee"]);
  assert.equal(out[E1].people[0].avatar, "https://x/a.jpg");
  assert.equal(out[E1].people[0].name, "Maya Lee");
  assert.deepEqual(out[E2], { total: 1, people: [{ handle: "sam", name: "Sam", avatar: null }] });
  assert.ok(!("user_id" in out[E1].people[0]), "no account ids go to the browser");
  assert.deepEqual(fg.groupFriendsGoing(null), {});
});

test("the browser's copy: odd people are dropped, links only http(s) or our own, never throws", () => {
  assert.equal(fg.cleanFriendsGoing(null), null);
  assert.equal(fg.cleanFriendsGoing({ total: "lots", people: [] }), null);
  assert.equal(fg.cleanFriendsGoing({ total: 2 }), null);
  const out = fg.cleanFriendsGoing({
    total: 1,
    people: [null, { name: 7, handle: "maya", avatar: "javascript:x" }, { handle: "" }, { handle: "sam", name: "Sam", avatar: "/api/avatar/x" }],
  });
  assert.deepEqual(out, {
    total: 2,
    people: [
      { handle: "maya", name: "", avatar: null },
      { handle: "sam", name: "Sam", avatar: "/api/avatar/x" },
    ],
  });
  assert.equal(fg.friendsGoingWords(out), "@maya and Sam are going");
  const odd = fg.cleanFriendsGoing({ total: 9, people: Array.from({ length: 5 }, (_, i) => ({ handle: `p${i}`, name: `P${i}`, avatar: "//evil.example/x" })) });
  assert.equal(odd?.people.length, 3);
  assert.ok(odd?.people.every((p) => p.avatar === null), "protocol-relative links are refused");
});

// ── The browser's store ─────────────────────────────────────────────────────

function harness(answer: (ids: string[]) => unknown, opts: { fail?: boolean } = {}) {
  let clock = 1_000_000;
  const timers: (() => void)[] = [];
  const urls: string[] = [];
  const store = hook.createFriendsGoingStore({
    now: () => clock,
    schedule: (fn) => void timers.push(fn),
    fetcher: async (url) => {
      urls.push(url);
      if (opts.fail) throw new Error("offline");
      const ids = decodeURIComponent(url.split("ids=")[1] ?? "").split(",");
      return { ok: true, json: async () => answer(ids) };
    },
  });
  const tick = async () => {
    while (timers.length) timers.shift()!();
    await store.settle();
  };
  return { store, urls, tick, advance: (ms: number) => (clock += ms) };
}

test("the store: cards asking at once go out as one read; known ids aren't read again", async () => {
  const h = harness(() => ({ ok: true, events: { [E1]: { total: 1, people: [P("Maya")] } } }));
  let heard = 0;
  h.store.subscribe(() => heard++);
  const off1 = h.store.watch(E1);
  h.store.watch(E2);
  h.store.watch(E1);
  await h.tick();
  assert.equal(h.urls.length, 1);
  assert.match(h.urls[0], new RegExp(`ids=${E1},${E2}$`));
  assert.equal(h.store.get(E1)?.total, 1);
  assert.equal(h.store.get(E2)?.total, 0, "left out = nobody");
  assert.ok(heard >= 1);
  off1();
  h.store.watch(E1);
  await h.tick();
  assert.equal(h.urls.length, 1);
});

test("the store: more than 60 ids go out in reads of 60", async () => {
  const h = harness(() => ({ ok: true, events: {} }));
  for (let i = 0; i < 61; i++) h.store.watch(`aaaaaaaa-aaaa-4aaa-8aaa-${String(i).padStart(12, "0")}`);
  await h.tick();
  assert.equal(h.urls.length, 2);
});

test("the store: focus reads again at most once a minute", async () => {
  const h = harness(() => ({ ok: true, events: {} }));
  h.store.watch(E1);
  await h.tick();
  h.store.refresh();
  await h.tick();
  assert.equal(h.urls.length, 1, "under a minute since it started");
  h.advance(hook.FRIENDS_GOING_REFRESH_MS);
  h.store.refresh();
  await h.tick();
  assert.equal(h.urls.length, 2);
  h.advance(10_000);
  h.store.refresh();
  await h.tick();
  assert.equal(h.urls.length, 2);
});

test("the store never throws: a failed or odd read is nobody", async () => {
  const h = harness(() => ({}), { fail: true });
  h.store.watch(E1);
  await h.tick();
  assert.equal(h.store.get(E1)?.total, 0);
  const odd = harness(() => ({ ok: true, events: { [E1]: { total: "lots" } } }));
  odd.store.watch(E1);
  await odd.tick();
  assert.equal(odd.store.get(E1)?.total, 0);
  const badPeople = harness(() => ({ ok: true, events: { [E1]: { total: 1, people: [{ name: null, handle: 3 }] } } }));
  badPeople.store.watch(E1);
  await badPeople.tick();
  assert.equal(badPeople.store.get(E1)?.people.length, 0);
  assert.doesNotThrow(() => fg.friendsGoingWords(badPeople.store.get(E1)));
});

// ── The Settings card, read as text ─────────────────────────────────────────

test("Settings: the Friends going card sits with Messages and Check-ins and saves to its own route", () => {
  const client = read("src/components/settings/SettingsClient.tsx");
  assert.ok(client.indexOf("<MessageRequestsCard") < client.indexOf("<FriendsGoingCard"));
  assert.ok(client.indexOf("<CheckinsCard") < client.indexOf("<FriendsGoingCard"));
  const card = read("src/components/settings/FriendsGoingCard.tsx");
  assert.match(card, /"\/api\/me\/friends-going"/);
  assert.match(card, /FRIENDS_GOING_SWITCH\.label/);
  assert.match(card, /FRIENDS_GOING_SWITCH\.help/);
  assert.match(card, /role="switch"/);
  assert.doesNotMatch(card, /#FF5C35/i, "theme tokens, not the coral's hex");
});

test("the faces component draws nothing without words and uses the theme's palette", () => {
  const src = read("src/components/events/FriendsGoing.tsx");
  assert.match(src, /if \(!data \|\| !words\) return null;/);
  assert.match(src, /palette\(night\)/);
  assert.match(src, /variant: "compact" \| "line"/);
});
