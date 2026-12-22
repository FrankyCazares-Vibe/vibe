/**
 * POST /api/events' `copy_cover_from` (Post again, Dec 16, 2026, launch call
 * 9): the source event's picture is copied by id, on the server, only for an
 * officer of the same club, only when moderators haven't taken it down, and
 * any other case posts without a picture and no error. The key never goes
 * back to the browser.
 *
 * Run with:
 *   node --test src/lib/events/post-again-route.test.ts
 *
 * The harness is event-post-club-log.test.ts's: the two Supabase clients,
 * the limiter, the publishing gate, the Club log writer and the notice are
 * stand-ins; validate.ts, event-item.ts and the removed-picture rules are the
 * real code. The fake service client refuses any read of event_checkins
 * (service_role has no grant on it).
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
if (typeof registerHooks !== "function") throw new Error("post-again-route.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../", import.meta.url);
const REAL_CLUB_NOTICE = new URL("lib/notify/club-notice.ts", SRC_ROOT).href;
const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const STUBS: Record<string, string> = {
  "server-only": stub(""),
  "@/lib/supabase/server": stub("export async function createSupabaseServerClient() { return globalThis.__pa.cookie; }"),
  "@/lib/supabase/service": stub(
    "export function createSupabaseServiceClient() { return globalThis.__pa.service; }\n" +
      "export function isSupabaseServiceConfigured() { return true; }",
  ),
  "@/lib/rate-limit": stub(
    "export async function rateLimit() { return { allowed: true, retryAfterSec: 0 }; }\n" +
      "export function tooManyRequests() { return new Response('{}', { status: 429 }); }",
  ),
  "@/lib/moderation/access": stub(
    "export async function requireCanPublish() { return null; }\n" +
      "export function contentBlockedResponse(field) { return new Response(JSON.stringify({ field }), { status: 422 }); }",
  ),
  "@/lib/club-log/record": stub("export async function recordClubLog() { return true; }"),
  "@/lib/notify/club-notice": stub(
    `export { audienceForEvent } from ${JSON.stringify(REAL_CLUB_NOTICE)};\n` +
      "export async function sendClubNotice() { return { loud: 0, quiet: 0, failed: false }; }",
  ),
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/server") return nextResolve("next/server.js", context);
    if (STUBS[specifier]) return { url: STUBS[specifier], format: "module", shortCircuit: true };
    if (specifier.startsWith("@/")) return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context);
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith(".") && !/\.[cm]?[jt]sx?$/.test(specifier)) return nextResolve(`${specifier}.ts`, context);
      throw err;
    }
  },
});

// A variable, so tsc doesn't read the ".ts" ending (node needs it to load the file).
const routeSpecifier = "../../app/api/events/route.ts";
const { POST } = (await import(routeSpecifier)) as typeof import("../../app/api/events/route");

const ME = "11111111-0000-4000-8000-000000000001";
const CLUB = "dddddddd-0000-4000-8000-000000000001";
const OTHER_CLUB = "dddddddd-0000-4000-8000-000000000002";
const SOURCE = "eeeeeeee-0000-4000-8000-000000000001";
const NEW_EVENT = "eeeeeeee-0000-4000-8000-000000000009";
const KEY = `orgs/${CLUB}/events/aaaaaaaa-0000-4000-8000-000000000001.jpg`;
const UPLOADED = `orgs/${CLUB}/events/bbbbbbbb-0000-4000-8000-000000000002.png`;

type Row = Record<string, unknown>;
type World = {
  role?: string | null;
  /** The source event row, or null when the id matches nothing. */
  source?: Row | null;
  sourceFails?: boolean;
  /** image_* rows logged against the club's events (removed-picture-store's second read). */
  takedowns?: Row[];
  takedownReadFails?: boolean;
  /** What the second read of the source sees, after the insert (undefined: as the first). */
  sourceAfter?: Row | null;
  sourceAfterFails?: boolean;
  /** The compare-and-set that clears the new event's copied key fails. */
  clearFails?: boolean;
};

function setup(w: World = {}) {
  const log: string[] = [];
  const inserts: Row[] = [];
  const clears: unknown[][][] = [];
  let sourceReads = 0;
  const answer = (table: string, calls: unknown[][]): { data: unknown; error: unknown } => {
    if (table === "event_checkins") throw new Error("service_role has no grant on event_checkins");
    if (table === "orgs") return { data: { id: CLUB, verified: true, hidden_at: null }, error: null };
    if (table === "org_members") return { data: w.role === null ? null : { role: w.role ?? "admin" }, error: null };
    if (table === "moderation_actions") {
      log.push("takedowns:read");
      if (w.takedownReadFails) return { data: null, error: { message: "boom" } };
      const aboutEvents = calls.some((c) => c[0] === "eq" && c[1] === "target_type" && c[2] === "event");
      return { data: aboutEvents ? (w.takedowns ?? []) : [], error: null };
    }
    if (table === "events" && calls[0]?.[0] === "insert") {
      inserts.push(calls[0][1] as Row);
      return { data: { ...(calls[0][1] as Row), id: NEW_EVENT, created_at: "2026-12-16T20:00:00Z", deleted_at: null }, error: null };
    }
    if (table === "events" && calls[0]?.[0] === "update") {
      log.push("copy:clear");
      clears.push(calls);
      return { data: null, error: w.clearFails ? { code: "XX000", message: "boom" } : null };
    }
    if (table === "events" && calls[0]?.[0] === "select") {
      sourceReads += 1;
      log.push(sourceReads === 1 ? "source:read" : "source:reread");
      assert.deepEqual(calls[0], ["select", "org_id,cover_key,deleted_at"], "the key, the club and the hidden mark only");
      assert.deepEqual(calls[1], ["eq", "id", SOURCE]);
      if (sourceReads > 1 && w.sourceAfterFails) return { data: null, error: { code: "XX000", message: "boom" } };
      if (sourceReads > 1 && w.sourceAfter !== undefined) return { data: w.sourceAfter, error: null };
      if (w.sourceFails) return { data: null, error: { code: "XX000", message: "boom" } };
      return { data: w.source === undefined ? { org_id: CLUB, cover_key: KEY, deleted_at: null } : w.source, error: null };
    }
    throw new Error(`unexpected service read of ${table}`);
  };
  const chain = (table: string) => {
    const calls: unknown[][] = [];
    const settle = () => Promise.resolve(answer(table, calls));
    const b: Record<string, unknown> = {};
    for (const m of ["select", "eq", "insert", "update", "in", "limit", "order", "contains", "is", "upsert", "delete"]) {
      b[m] = (...a: unknown[]) => {
        calls.push([m, ...a]);
        return b;
      };
    }
    b.maybeSingle = settle;
    b.single = settle;
    b.then = (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => settle().then(ok, bad);
    return b;
  };
  (globalThis as unknown as { __pa: unknown }).__pa = {
    cookie: { auth: { getUser: async () => ({ data: { user: { id: ME } }, error: null }) } },
    service: { from: chain },
  };
  return { log, inserts, clears };
}

const day = 24 * 60 * 60 * 1000;
const body = (over: Row = {}) => ({
  org_id: CLUB,
  title: "Thursday night run",
  starts_at: new Date(Date.now() + day).toISOString(),
  ends_at: new Date(Date.now() + day + 2 * 60 * 60 * 1000).toISOString(),
  location: "The canal",
  copy_cover_from: SOURCE,
  ...over,
});
const post = (b: unknown) => POST(new Request("http://vibe.test/api/events", { method: "POST", body: JSON.stringify(b) }));

async function posted(res: Response) {
  const text = await res.text();
  assert.equal(res.status, 200, text);
  assert.doesNotMatch(text, /orgs\//, "no storage key in the answer");
  return JSON.parse(text) as { event: { cover_url: string | null; cover_key?: unknown } };
}

const TAKEDOWN = { id: "m1", action: "image_remove", meta: { org_id: CLUB, slots: ["cover"], previous: { cover: KEY } } };

test("an officer's copy of the club's own event carries its picture, and the key never comes back", async () => {
  const { log, inserts } = setup();
  const out = await posted(await post(body()));
  assert.equal(inserts.length, 1);
  assert.equal(inserts[0].cover_key, KEY, "the source's key is stored on the new event");
  assert.equal(inserts[0].org_id, CLUB);
  assert.ok(log.includes("source:read") && log.includes("takedowns:read"), "the source and the takedown log were read");
  assert.equal(typeof out.event.cover_url, "string");
  assert.match(out.event.cover_url as string, new RegExp(`^/api/events/${NEW_EVENT}/cover`));
  assert.equal(out.event.cover_key, undefined);
});

test("an id in any case or with spaces still names the source (read lower-cased)", async () => {
  const { inserts } = setup();
  await posted(await post(body({ copy_cover_from: `  ${SOURCE.toUpperCase()} ` })));
  assert.equal(inserts[0].cover_key, KEY);
});

test("another club's event, an erased or hidden one, one with no picture, or no event at all: posted without a picture, no error", async () => {
  const cases: Array<[string, Row | null]> = [
    ["another club", { org_id: OTHER_CLUB, cover_key: `orgs/${OTHER_CLUB}/events/aaaaaaaa-0000-4000-8000-000000000001.jpg`, deleted_at: null }],
    ["another club's key on this club's event", { org_id: CLUB, cover_key: `orgs/${OTHER_CLUB}/events/aaaaaaaa-0000-4000-8000-000000000001.jpg`, deleted_at: null }],
    ["hidden", { org_id: CLUB, cover_key: KEY, deleted_at: "2026-12-01T00:00:00Z" }],
    ["no picture", { org_id: CLUB, cover_key: null, deleted_at: null }],
    ["empty key", { org_id: CLUB, cover_key: "", deleted_at: null }],
    ["no such event", null],
  ];
  for (const [label, source] of cases) {
    const { inserts } = setup({ source });
    const out = await posted(await post(body()));
    assert.equal(inserts[0].cover_key, null, label);
    assert.equal(out.event.cover_url, null, label);
  }
});

test("a picture moderators took down isn't copied; a failed read of the source or of the log copies nothing", async () => {
  for (const w of [{ takedowns: [TAKEDOWN] }, { takedownReadFails: true }, { sourceFails: true }] as World[]) {
    const { inserts } = setup(w);
    const out = await posted(await post(body()));
    assert.equal(inserts[0].cover_key, null, JSON.stringify(w));
    assert.equal(out.event.cover_url, null);
  }
  // Put back by moderators: copied again.
  const restore = { id: "m2", action: "image_restore", meta: { org_id: CLUB, removal_id: "m1", slots: ["cover"] } };
  const { inserts } = setup({ takedowns: [restore, TAKEDOWN] });
  await posted(await post(body()));
  assert.equal(inserts[0].cover_key, KEY);
});

test("junk ids are never read: not a uuid, not a string", async () => {
  for (const junk of ["not-an-id", "", 42, { id: SOURCE }, [SOURCE], true, `${SOURCE}' or 1=1`]) {
    const { log, inserts } = setup();
    await posted(await post(body({ copy_cover_from: junk })));
    assert.equal(inserts[0].cover_key, null, JSON.stringify(junk));
    assert.ok(!log.includes("source:read"), `no read for ${JSON.stringify(junk)}`);
  }
  // Left out or null: an ordinary new event, nothing read.
  for (const over of [{ copy_cover_from: undefined }, { copy_cover_from: null }]) {
    const { log, inserts } = setup();
    await posted(await post(body(over)));
    assert.equal(inserts[0].cover_key, null);
    assert.ok(!log.includes("source:read"));
  }
});

test("a new upload wins over the copy: the source is never read", async () => {
  const { log, inserts } = setup();
  await posted(await post(body({ cover_key: UPLOADED })));
  assert.equal(inserts[0].cover_key, UPLOADED);
  assert.ok(!log.includes("source:read"));
});

test("someone who isn't an officer of the club is refused before any source read", async () => {
  for (const role of ["member", null] as const) {
    const { log, inserts } = setup({ role });
    const res = await post(body());
    assert.equal(res.status, 403);
    assert.equal(inserts.length, 0);
    assert.ok(!log.includes("source:read"), `role ${role}`);
  }
});

test("the source is read again after the insert; still showing the same picture keeps the copy", async () => {
  const { log, clears } = setup();
  const out = await posted(await post(body()));
  assert.ok(log.indexOf("source:reread") > log.indexOf("source:read"), "read again, after the first read");
  assert.equal(clears.length, 0, "nothing cleared");
  assert.equal(typeof out.event.cover_url, "string");
});

test("a second officer cancels, hides or re-covers the source meanwhile: the copy's key is cleared, compare-and-set", async () => {
  const cases: Array<[string, World]> = [
    ["cancelled (row gone)", { sourceAfter: null }],
    ["hidden", { sourceAfter: { org_id: CLUB, cover_key: null, deleted_at: "2026-12-21T00:00:00Z" } }],
    ["picture removed", { sourceAfter: { org_id: CLUB, cover_key: null, deleted_at: null } }],
    ["picture replaced", { sourceAfter: { org_id: CLUB, cover_key: UPLOADED, deleted_at: null } }],
    ["the second read failed", { sourceAfterFails: true }],
  ];
  for (const [label, w] of cases) {
    const { inserts, clears } = setup(w);
    const out = await posted(await post(body()));
    assert.equal(inserts[0].cover_key, KEY, label);
    assert.equal(clears.length, 1, label);
    assert.deepEqual(
      clears[0],
      [["update", { cover_key: null }], ["eq", "id", NEW_EVENT], ["eq", "cover_key", KEY]],
      `${label}: only the new event, only while it still holds the copied key`,
    );
    assert.equal(out.event.cover_url, null, label);
  }
});

test("a failed clear leaves the answer matching what was saved", async () => {
  const { clears } = setup({ sourceAfter: null, clearFails: true });
  const out = await posted(await post(body()));
  assert.equal(clears.length, 1);
  assert.equal(typeof out.event.cover_url, "string");
});

test("an upload or no copy at all never reads the source again", async () => {
  for (const over of [{ cover_key: UPLOADED }, { copy_cover_from: null }]) {
    const { log, clears } = setup();
    await posted(await post(body(over)));
    assert.ok(!log.includes("source:reread"), JSON.stringify(over));
    assert.equal(clears.length, 0);
  }
  // A copy that didn't qualify: nothing to check again.
  const { log } = setup({ source: null });
  await posted(await post(body()));
  assert.ok(!log.includes("source:reread"));
});
