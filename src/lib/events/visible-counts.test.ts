/**
 * Counts that agree with the lists (D1, Dec 12, 2026):
 * src/lib/events/visible-counts.ts, against a fake service client.
 *
 *   - the floor again after the subtraction (`shownCheckinCount`);
 *   - nobody restricted is exactly one read; restricted people's Going
 *     (service role) and check-ins (the viewer's client: the service role
 *     has no grant on event_checkins) come back per event; each read fails
 *     on its own with a code-only log, and the other still counts; a
 *     missing table is nobody, with no log;
 *   - `checkinCountFor` asks `can_manage_event` only when the floor would
 *     hide a number the database showed.
 *
 * Run with:
 *   node --test src/lib/events/visible-counts.test.ts
 *
 * The one "@/" import (club-posts.ts, the missing-table matcher) is the real
 * file, through a resolve hook as in the route tests.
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
if (typeof registerHooks !== "function") throw new Error("visible-counts.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../", import.meta.url);
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@/lib/club-routes/club-posts") {
      return nextResolve(new URL("lib/club-routes/club-posts.ts", SRC_ROOT).href, context);
    }
    if (specifier.startsWith("@/")) throw new Error(`visible-counts.test.ts: add a stand-in for ${specifier}`);
    return nextResolve(specifier, context);
  },
});

const spec = "./visible-counts.ts";
const vc = (await import(spec)) as typeof import("./visible-counts");
const { CHECKIN_COUNT_FLOOR, checkinCountFor, lessHidden, loadHiddenTallies, loadRestrictedIds, shownCheckinCount } = vc;

const EV_A = "eeeeeeee-0000-4000-8000-00000000000a";
const EV_B = "eeeeeeee-0000-4000-8000-00000000000b";
const BAD_1 = "bbbbbbbb-0000-4000-8000-000000000001";
const BAD_2 = "bbbbbbbb-0000-4000-8000-000000000002";

type Answer = { data?: unknown; error?: { code: string; message: string } | null };
type Read = { table: string; chain: unknown[][] };

/** A PostgREST stand-in: each `.from()` is one read, answered by `answer`. */
function fakeService(answer: (r: Read) => Answer) {
  const reads: Read[] = [];
  const client = {
    from(table: string) {
      const r: Read = { table, chain: [] };
      reads.push(r);
      const b: Record<string, unknown> = {};
      for (const m of ["select", "eq", "in", "not", "is", "lte", "or", "limit"]) {
        b[m] = (...a: unknown[]) => {
          r.chain.push([m, ...a]);
          return b;
        };
      }
      b.then = (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) =>
        Promise.resolve()
          .then(() => {
            const a = answer(r);
            return { data: a.data ?? null, error: a.error ?? null };
          })
          .then(ok, bad);
      return b;
    },
  };
  return { client: client as unknown as Parameters<typeof loadRestrictedIds>[0], reads };
}

const LOGGED: string[] = [];
const realError = console.error;
function captureLogs() {
  LOGGED.length = 0;
  console.error = (...parts: unknown[]) => {
    LOGGED.push(parts.map((p) => (typeof p === "string" ? p : JSON.stringify(p))).join(" "));
  };
  return () => {
    console.error = realError;
  };
}

test("the floor again after the subtraction", () => {
  assert.equal(CHECKIN_COUNT_FLOOR, 5);
  assert.equal(shownCheckinCount(null, 2, true), null);
  assert.equal(shownCheckinCount(null, 0, false), null);
  assert.equal(shownCheckinCount(8, 2, false), 6);
  assert.equal(shownCheckinCount(6, 2, false), null);
  assert.equal(shownCheckinCount(5, 0, false), 5);
  assert.equal(shownCheckinCount(5, undefined, false), 5);
  // Under the floor from the database means a manager asked.
  assert.equal(shownCheckinCount(3, 1, false), 2);
  assert.equal(shownCheckinCount(6, 2, true), 4);
  assert.equal(shownCheckinCount(2, 9, true), 0);
  assert.equal(lessHidden(1, 3), 0);
  assert.equal(lessHidden(7, undefined), 7);
  assert.equal(lessHidden(7, 2), 5);
});

test("loadRestrictedIds: a restriction in force now, one read, ids only", async () => {
  const { client, reads } = fakeService(() => ({ data: [{ user_id: BAD_1 }, { user_id: null }, { user_id: BAD_2.toUpperCase() }] }));
  const ids = await loadRestrictedIds(client);
  assert.deepEqual([...ids].sort(), [BAD_1, BAD_2]);
  assert.equal(reads.length, 1);
  const r = reads[0];
  assert.equal(r.table, "account_restrictions");
  assert.deepEqual(r.chain[0], ["select", "user_id"]);
  // A deleted account's lasting ban (null id) never uses up the cap.
  assert.deepEqual(r.chain[1], ["not", "user_id", "is", null]);
  assert.deepEqual(r.chain[2], ["is", "lifted_at", null]);
  assert.equal(r.chain[3][0], "lte");
  assert.equal(r.chain[3][1], "starts_at");
  assert.equal(r.chain[4][0], "or");
  assert.match(String(r.chain[4][1]), /^ends_at\.is\.null,ends_at\.gt\./);
  assert.deepEqual(r.chain[5], ["limit", 500]);
});

test("loadHiddenTallies: nobody restricted is exactly one read and an empty map", async () => {
  const { client, reads } = fakeService(() => ({ data: [] }));
  const out = await loadHiddenTallies(client, [EV_A, EV_B]);
  assert.equal(out.size, 0);
  assert.deepEqual(reads.map((r) => r.table), ["account_restrictions"]);
});

test("loadHiddenTallies: no events reads nothing at all", async () => {
  const { client, reads } = fakeService(() => ({ data: [{ user_id: BAD_1 }] }));
  assert.equal((await loadHiddenTallies(client, [])).size, 0);
  assert.equal(reads.length, 0);
});

test("loadHiddenTallies: two restricted, one Going (service) and one check-in (viewer's client) at event A", async () => {
  const { client, reads } = fakeService((r) => {
    if (r.table === "account_restrictions") return { data: [{ user_id: BAD_1 }, { user_id: BAD_2 }] };
    if (r.table === "rsvps") return { data: [{ event_id: EV_A, status: "going" }] };
    // The real grant: the service role can't read event_checkins (20261019120000:207).
    if (r.table === "event_checkins") return { error: { code: "42501", message: "permission denied for table event_checkins" } };
    throw new Error(`unexpected read of ${r.table}`);
  });
  const viewer = fakeService((r) => {
    if (r.table === "event_checkins") return { data: [{ event_id: EV_A }] };
    throw new Error(`unexpected viewer read of ${r.table}`);
  });
  const out = await loadHiddenTallies(client, [EV_A, EV_B, EV_A], undefined, viewer.client);
  assert.deepEqual(out.get(EV_A), { going: 1, maybe: 0, checkins: 1 });
  assert.equal(out.has(EV_B), false);
  assert.deepEqual(reads.map((r) => r.table), ["account_restrictions", "rsvps"]);
  const rsvps = reads[1].chain;
  assert.deepEqual(rsvps[0], ["select", "event_id,status"]);
  assert.deepEqual(rsvps[1], ["in", "event_id", [EV_A, EV_B]]);
  assert.deepEqual(rsvps[2], ["in", "user_id", [BAD_1, BAD_2]]);
  assert.deepEqual(rsvps[3], ["in", "status", ["going", "maybe"]]);
  assert.deepEqual(viewer.reads.map((r) => r.table), ["event_checkins"]);
  assert.deepEqual(viewer.reads[0].chain, [["select", "event_id"], ["in", "event_id", [EV_A, EV_B]], ["in", "user_id", [BAD_1, BAD_2]]]);
});

test("loadHiddenTallies: no viewer client, no check-in read (the service role can't), RSVPs still count", async () => {
  const { client, reads } = fakeService((r) => {
    if (r.table === "account_restrictions") return { data: [{ user_id: BAD_1 }] };
    if (r.table === "rsvps") return { data: [{ event_id: EV_A, status: "going" }] };
    throw new Error(`unexpected read of ${r.table}`);
  });
  const out = await loadHiddenTallies(client, [EV_A]);
  assert.deepEqual(out.get(EV_A), { going: 1, maybe: 0, checkins: 0 });
  assert.deepEqual(reads.map((r) => r.table), ["account_restrictions", "rsvps"]);
});

test("loadHiddenTallies: a restricted set handed in skips the restriction read; Interested counts as maybe", async () => {
  const { client, reads } = fakeService((r) => {
    if (r.table === "rsvps") return { data: [{ event_id: EV_B, status: "maybe" }, { event_id: EV_B, status: "going" }, { event_id: EV_B, status: "no" }] };
    return { data: [] };
  });
  const out = await loadHiddenTallies(client, [EV_B], new Set([BAD_1]));
  assert.deepEqual(out.get(EV_B), { going: 1, maybe: 1, checkins: 0 });
  assert.deepEqual(reads.map((r) => r.table), ["rsvps"]);
});

test("loadHiddenTallies: a failed read counts nothing for its kind, the other still counts, code-only logs", async () => {
  const restore = captureLogs();
  try {
    const secret = `boom for ${BAD_1}`;
    const { client } = fakeService((r) => {
      if (r.table === "account_restrictions") return { data: [{ user_id: BAD_1 }] };
      return { data: [{ event_id: EV_A, status: "going" }] };
    });
    const failingViewer = fakeService(() => ({ error: { code: "XX000", message: secret } }));
    // The walk's bug (Dec 12): a failed check-in read threw the Going tally away too.
    const out = await loadHiddenTallies(client, [EV_A], undefined, failingViewer.client);
    assert.deepEqual(out.get(EV_A), { going: 1, maybe: 0, checkins: 0 });
    assert.equal(LOGGED.length, 1);
    assert.match(LOGGED[0], /XX000/);
    assert.doesNotMatch(LOGGED[0], new RegExp(BAD_1));
    assert.doesNotMatch(LOGGED[0], /boom/);

    // And the other way round: RSVPs fail, the check-ins still count.
    LOGGED.length = 0;
    const rsvpsFail = fakeService((r) => {
      if (r.table === "account_restrictions") return { data: [{ user_id: BAD_1 }] };
      return { error: { code: "XX000", message: secret } };
    });
    const okViewer = fakeService(() => ({ data: [{ event_id: EV_A }, { event_id: EV_A }] }));
    assert.deepEqual((await loadHiddenTallies(rsvpsFail.client, [EV_A], undefined, okViewer.client)).get(EV_A), {
      going: 0,
      maybe: 0,
      checkins: 2,
    });
    assert.equal(LOGGED.length, 1);
    assert.doesNotMatch(LOGGED[0], new RegExp(BAD_1));

    // The restriction read failing is the same: today's numbers, code only.
    LOGGED.length = 0;
    const failing = fakeService(() => ({ error: { code: "57014", message: secret } }));
    assert.equal((await loadHiddenTallies(failing.client, [EV_A])).size, 0);
    assert.equal(failing.reads.length, 1);
    assert.equal(LOGGED.length, 1);
    assert.doesNotMatch(LOGGED[0], new RegExp(BAD_1));
  } finally {
    restore();
  }
});

test("loadHiddenTallies: a missing table is nobody, with no log", async () => {
  const restore = captureLogs();
  try {
    for (const error of [
      { code: "42P01", message: 'relation "account_restrictions" does not exist' },
      { code: "PGRST205", message: "Could not find the table 'public.account_restrictions'" },
    ]) {
      const { client, reads } = fakeService(() => ({ error }));
      assert.equal((await loadHiddenTallies(client, [EV_A])).size, 0);
      assert.equal(reads.length, 1);
    }
    assert.deepEqual(LOGGED, []);
  } finally {
    restore();
  }
});

test("checkinCountFor asks can_manage_event only when the floor would hide a number the database showed", async () => {
  const asked: unknown[] = [];
  const asker = (answer: { data: unknown; error: unknown }) => ({
    rpc: (fn: "can_manage_event", args: { p_event_id: string }) => {
      asked.push([fn, args]);
      return Promise.resolve(answer);
    },
  });
  const manager = asker({ data: true, error: null });
  const other = asker({ data: false, error: null });

  // Nothing to hide, or nothing hidden: no question.
  assert.equal(await checkinCountFor(manager, EV_A, null, 3), null);
  assert.equal(await checkinCountFor(manager, EV_A, 9, undefined), 9);
  assert.equal(await checkinCountFor(manager, EV_A, 9, 2), 7);
  assert.equal(await checkinCountFor(manager, EV_A, 3, 1), 2);
  assert.deepEqual(asked, []);

  // 6 shown, 2 restricted: a manager sees 4, anyone else nothing.
  assert.equal(await checkinCountFor(manager, EV_A, 6, 2), 4);
  assert.deepEqual(asked, [["can_manage_event", { p_event_id: EV_A }]]);
  assert.equal(await checkinCountFor(other, EV_A, 6, 2), null);
  assert.equal(asked.length, 2);

  // A failed ask keeps the floor.
  const restore = captureLogs();
  try {
    assert.equal(await checkinCountFor(asker({ data: null, error: { code: "XX000" } }), EV_A, 6, 2), null);
    assert.equal(LOGGED.length, 1);
  } finally {
    restore();
  }
});

test("the service role never reads event_checkins here: the migrations give it no grant (the walk's 42501)", async () => {
  const { readFileSync, readdirSync } = await import("node:fs");
  const root = new URL("../../../", import.meta.url);
  const helper = readFileSync(new URL("src/lib/events/visible-counts.ts", root), "utf8");
  assert.doesNotMatch(helper, /service\s*\.from\("event_checkins"\)/);
  assert.match(helper, /checkins\.from\("event_checkins"\)/);
  // If a later migration ever grants it, this pin is the place to revisit.
  const dir = new URL("supabase/migrations/", root);
  const grants = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .flatMap((f) => [...readFileSync(new URL(f, dir), "utf8").matchAll(/grant [a-z, ]+ on (?:table )?public\.event_checkins to ([a-z_, ]+);/gi)])
    .map((m) => m[1]);
  assert.ok(grants.length > 0);
  assert.equal(grants.some((to) => /service_role/.test(to)), false);
});
