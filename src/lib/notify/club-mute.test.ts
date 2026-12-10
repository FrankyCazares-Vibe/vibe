/**
 * Tests for `club-mute.ts` (Dec 9, 2026: muting a club stops its new-event
 * and Board pushes). Run with:
 *   node --test src/lib/notify/club-mute.test.ts
 *
 * The module's only `@/` import is dynamic and never runs here (every call
 * passes a fake client), so it loads without a resolve hook.
 */

import assert from "node:assert/strict";
import test from "node:test";

const specifier = "./club-mute.ts";
const { clubMutedUsers, isClubMuted, mutedFrom, mutedNow, USER_CHUNK } = (await import(specifier)) as typeof import("./club-mute");

const NOW = new Date("2026-12-09T18:00:00Z");
const LATER = "2026-12-10T18:00:00Z";
const EARLIER = "2026-12-08T18:00:00Z";
const ORG = "11111111-1111-4111-8111-111111111111";

test("mutedNow: only a time still ahead mutes", () => {
  assert.equal(mutedNow(LATER, NOW), true);
  assert.equal(mutedNow(EARLIER, NOW), false);
  assert.equal(mutedNow(null, NOW), false);
  assert.equal(mutedNow("not a date", NOW), false);
});

test("mutedFrom: a muted Lounge or Board row mutes a member", () => {
  const got = mutedFrom(["a", "b"], [{ user_id: "a", muted_until: LATER }, { user_id: "b", muted_until: null }], [], NOW);
  assert.deepEqual([...got], ["a"]);
});

test("mutedFrom: an expired chat mute is no mute", () => {
  assert.equal(mutedFrom(["a"], [{ user_id: "a", muted_until: EARLIER }], [], NOW).size, 0);
});

test("mutedFrom: the club page's mute counts only for someone with no room row (a follower)", () => {
  const got = mutedFrom(
    ["member", "follower"],
    [{ user_id: "member", muted_until: null }],
    [{ user_id: "member" }, { user_id: "follower" }],
    NOW,
  );
  assert.deepEqual([...got], ["follower"]);
});

test("mutedFrom: one muted row of two is enough (Lounge muted, Board not)", () => {
  const got = mutedFrom(["a"], [{ user_id: "a", muted_until: null }, { user_id: "a", muted_until: LATER }], [], NOW);
  assert.deepEqual([...got], ["a"]);
});

test("mutedFrom: never answers for someone it wasn't asked about", () => {
  assert.equal(mutedFrom(["a"], [{ user_id: "z", muted_until: LATER }], [{ user_id: "y" }], NOW).size, 0);
});

type Answer = { data: unknown[] | null; error: { code?: string; message?: string } | null };

/** A chainable stand-in for the service client: each table answers from `answers`, and every call is recorded. */
function fakeClient(answers: Record<string, Answer | ((filters: Record<string, unknown>) => Answer)>) {
  const calls: { table: string; filters: Record<string, unknown> }[] = [];
  const client = {
    from(table: string) {
      const filters: Record<string, unknown> = {};
      const q = {
        select: () => q,
        eq: (col: string, v: unknown) => ((filters[`eq:${col}`] = v), q),
        in: (col: string, v: unknown) => ((filters[`in:${col}`] = v), q),
        then(resolve: (a: Answer) => unknown, reject?: (e: unknown) => unknown) {
          calls.push({ table, filters });
          const a = answers[table];
          const out = typeof a === "function" ? a(filters) : a ?? { data: [], error: null };
          return Promise.resolve(out).then(resolve, reject);
        },
      };
      return q;
    },
  };
  return { client: client as never, calls };
}

test("clubMutedUsers: reads the club's Lounge and Board rows, then the people's rows", async () => {
  const { client, calls } = fakeClient({
    channels: { data: [{ id: "lounge" }, { id: "board" }], error: null },
    channel_members: { data: [{ user_id: "a", muted_until: LATER }, { user_id: "b", muted_until: null }], error: null },
    org_post_mutes: { data: [{ user_id: "c" }], error: null },
  });
  const got = await clubMutedUsers(ORG, ["a", "b", "c"], client, NOW);
  assert.deepEqual([...got].sort(), ["a", "c"]);
  const rooms = calls.find((c) => c.table === "channels");
  assert.deepEqual(rooms?.filters, { "eq:org_id": ORG, "in:kind": ["lounge", "board"] });
  const rows = calls.find((c) => c.table === "channel_members");
  assert.deepEqual(rows?.filters["in:channel_id"], ["lounge", "board"]);
});

test("clubMutedUsers: a failed read means not muted, never a throw", async () => {
  const { client } = fakeClient({ channels: { data: null, error: { message: "boom" } } });
  const quiet = console.error;
  console.error = () => {};
  try {
    assert.equal((await clubMutedUsers(ORG, ["a"], client, NOW)).size, 0);
  } finally {
    console.error = quiet;
  }
});

test("clubMutedUsers: no org_post_mutes table reads as no club-page mutes", async () => {
  const { client } = fakeClient({
    channels: { data: [{ id: "lounge" }], error: null },
    channel_members: { data: [{ user_id: "a", muted_until: LATER }], error: null },
    org_post_mutes: { data: null, error: { code: "42P01", message: "relation \"public.org_post_mutes\" does not exist" } },
  });
  assert.deepEqual([...(await clubMutedUsers(ORG, ["a", "b"], client, NOW))], ["a"]);
});

test("clubMutedUsers: big lists go in chunks", async () => {
  const people = Array.from({ length: USER_CHUNK * 2 + 1 }, (_, i) => `u${i}`);
  const { client, calls } = fakeClient({
    channels: { data: [{ id: "lounge" }], error: null },
    channel_members: (f) => ({ data: (f["in:user_id"] as string[]).map((id) => ({ user_id: id, muted_until: LATER })), error: null }),
  });
  const got = await clubMutedUsers(ORG, people, client, NOW);
  assert.equal(got.size, people.length);
  assert.equal(calls.filter((c) => c.table === "channel_members").length, 3);
});

test("clubMutedUsers: nobody asked, or no club, reads nothing", async () => {
  const { client, calls } = fakeClient({});
  assert.equal((await clubMutedUsers(ORG, [], client, NOW)).size, 0);
  assert.equal((await clubMutedUsers("", ["a"], client, NOW)).size, 0);
  assert.equal(calls.length, 0);
});

test("isClubMuted: one person, the same rules", async () => {
  const { client } = fakeClient({
    channels: { data: [{ id: "lounge" }], error: null },
    channel_members: { data: [{ user_id: "a", muted_until: LATER }], error: null },
  });
  assert.equal(await isClubMuted("a", ORG, client, NOW), true);
  const { client: c2 } = fakeClient({ channels: { data: [{ id: "lounge" }], error: null } });
  assert.equal(await isClubMuted("a", ORG, c2, NOW), false);
});
