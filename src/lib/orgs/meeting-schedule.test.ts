/**
 * Tests for `meeting-schedule.ts` (the Clubs tab, direction D, Dec 8 2026):
 * the weekday, start time and place a club sets for its weekly meeting, the
 * rules the Edit page and PATCH /api/orgs/[slug] apply before the CHECKs of
 * migration 20261208100000 see them, and the words the page and the tab
 * show; then the route itself, against a fake service client.
 *
 * Run with:
 *   node --test src/lib/orgs/meeting-schedule.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { test } from "node:test";

const specifier = "./meeting-schedule.ts";
const ms = (await import(specifier)) as typeof import("./meeting-schedule");

test("a day is an integer 0 (Sunday) to 6 (Saturday), or null", () => {
  for (const d of [0, 3, 6]) assert.deepEqual(ms.normalizeMeetingDay(d), { ok: true, value: d });
  assert.deepEqual(ms.normalizeMeetingDay(null), { ok: true, value: null });
  for (const raw of [7, -1, 2.5, "4", "", undefined, true, {}, Number.NaN]) {
    const r = ms.normalizeMeetingDay(raw);
    assert.ok(!r.ok, `let ${String(raw)} through`);
    assert.equal(r.code, "meeting_schedule_invalid");
  }
});

test("a start is whole minutes after midnight, 0 to 1439, or null", () => {
  for (const m of [0, 1140, 1439]) assert.deepEqual(ms.normalizeMeetingStart(m), { ok: true, value: m });
  assert.deepEqual(ms.normalizeMeetingStart(null), { ok: true, value: null });
  for (const raw of [1440, -1, 60.5, "19:00", "", undefined]) {
    const r = ms.normalizeMeetingStart(raw);
    assert.ok(!r.ok, `let ${String(raw)} through`);
    assert.equal(r.code, "meeting_schedule_invalid");
  }
});

test("a start time needs a day; a day alone is fine", () => {
  assert.deepEqual(ms.checkMeetingPair(null, 1140), {
    ok: false,
    code: "meeting_schedule_invalid",
    message: "Pick a day first.",
  });
  assert.deepEqual(ms.checkMeetingPair(4, null), { ok: true });
  assert.deepEqual(ms.checkMeetingPair(4, 1140), { ok: true });
  assert.deepEqual(ms.checkMeetingPair(null, null), { ok: true });
});

test("the place is cleaned the way the free meeting line is", () => {
  const ok = (raw: unknown) => {
    const r = ms.normalizeMeetingPlace(raw);
    assert.ok(r.ok, `refused ${JSON.stringify(raw)}`);
    return r.value;
  };
  assert.equal(ok("  the Lantern Room "), "the Lantern Room");
  assert.equal(ok("Room\n\t 204"), "Room 204");
  assert.equal(ok("Ro\u0000om 1\u007f"), "Room 1");
  assert.equal(ok("Room​ 1‮"), "Room 1");
  assert.equal(ok("Pride lounge 🏳️‍🌈"), "Pride lounge 🏳️‍🌈");
  assert.equal(ok(""), "");
  assert.equal(ok(" ㅤ "), "");
  assert.equal(ok("é".repeat(60)), "é".repeat(60));
  assert.equal(Array.from(ok(`R${"😀".repeat(59)}`)).length, 60);
  const refused = (raw: unknown) => {
    const r = ms.normalizeMeetingPlace(raw);
    assert.ok(!r.ok, `let ${JSON.stringify(raw)} through`);
    assert.equal(r.code, "meeting_place_invalid");
    return r.message;
  };
  assert.equal(refused(null), "Where you meet is one line of text.");
  assert.equal(refused(4), "Where you meet is one line of text.");
  assert.equal(refused("a".repeat(61)), "Keep it to 60 characters.");
  assert.equal(refused(`R${"😀".repeat(60)}`), "Keep it to 60 characters.");
  assert.equal(refused("⠀⠀"), "Say where you meet in words or numbers.");
  assert.equal(refused("Room é́́́"), "Say where you meet in words or numbers.");
});

test("time words: 12-hour, minutes only when they aren't :00", () => {
  assert.equal(ms.meetingTimeLabel(1140), "7 PM");
  assert.equal(ms.meetingTimeLabel(1170), "7:30 PM");
  assert.equal(ms.meetingTimeLabel(0), "12 AM");
  assert.equal(ms.meetingTimeLabel(720), "12 PM");
  assert.equal(ms.meetingTimeLabel(390), "6:30 AM");
  assert.equal(ms.meetingTimeLabel(1439), "11:59 PM");
  assert.equal(ms.meetingTimeLabel(545), "9:05 AM");
});

test("the page's line and the tab's short form", () => {
  assert.equal(ms.meetingLine(4, 1140), "Thursdays · 7 PM");
  assert.equal(ms.meetingLine(0, 570), "Sundays · 9:30 AM");
  assert.equal(ms.meetingLine(6, null), "Saturdays");
  assert.equal(ms.meetingLine(null, 1140), null);
  assert.equal(ms.meetingLine(null, null), null);
  assert.equal(ms.meetingShort(4, 1140), "Thu 7 PM");
  assert.equal(ms.meetingShort(2, null), "Tue");
  assert.equal(ms.meetingShort(null, 1140), null);
});

test("stored values are read defensively", () => {
  assert.equal(ms.storedMeetingDay(3), 3);
  for (const raw of [null, undefined, 7, "3", 1.5]) assert.equal(ms.storedMeetingDay(raw), null);
  assert.equal(ms.storedMeetingStart(1140), 1140);
  for (const raw of [null, 1440, "1140"]) assert.equal(ms.storedMeetingStart(raw), null);
  assert.equal(ms.storedMeetingPlace(" Room 1 "), "Room 1");
  for (const raw of [null, undefined, 5]) assert.equal(ms.storedMeetingPlace(raw), "");
});

test("the time input round-trips", () => {
  assert.equal(ms.startMinToTimeInput(1140), "19:00");
  assert.equal(ms.startMinToTimeInput(5), "00:05");
  assert.equal(ms.startMinToTimeInput(null), "");
  assert.equal(ms.timeInputToStartMin("19:00"), 1140);
  assert.equal(ms.timeInputToStartMin("07:30"), 450);
  assert.equal(ms.timeInputToStartMin("19:00:30"), 1140);
  assert.equal(ms.timeInputToStartMin(""), null);
  for (const v of ["24:00", "7pm", "19:60", "1900"]) assert.equal(ms.timeInputToStartMin(v), undefined);
  for (let m = 0; m < 1440; m += 37) assert.equal(ms.timeInputToStartMin(ms.startMinToTimeInput(m)), m);
});

test("the caps are the migration's CHECKs", () => {
  const sql = readFileSync(
    new URL("../../../supabase/migrations/20261208100000_club_meeting_schedule.sql", import.meta.url),
    "utf8",
  );
  assert.ok(sql.includes(`check (char_length(meeting_place) <= ${ms.MEETING_PLACE_MAX})`));
  assert.ok(sql.includes("check (meeting_day is null or meeting_day between 0 and 6)"));
  assert.ok(sql.includes(`check (meeting_start_min is null or meeting_start_min between 0 and ${ms.MEETING_START_MAX})`));
  assert.ok(sql.includes("check (meeting_start_min is null or meeting_day is not null)"));
  assert.equal(ms.MEETING_DAY_NAMES[0], "Sunday");
  assert.equal(ms.MEETING_DAY_NAMES[6], "Saturday");
});

// ── PATCH /api/orgs/[slug] takes the schedule ───────────────────────────────
// The route against a recording fake of the service client (the
// `meeting-time.test.ts` harness): the server modules are stubbed, "@/x"
// resolves to "src/x.ts", and the route loads after the hook.

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (s: string, c: unknown, next: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("meeting-schedule.test.ts needs Node >= 22.15");
const SRC_ROOT = new URL("../../", import.meta.url);
const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const W = "globalThis.__msch";
const STUBS: Record<string, string> = {
  "server-only": stub(""),
  "@/lib/supabase/server": stub(`export async function createSupabaseServerClient() { return ${W}.client; }`),
  "@/lib/supabase/service": stub(`export function createSupabaseServiceClient() { return ${W}.client; }`),
  "@/lib/rate-limit": stub(
    "export async function rateLimit() { return { allowed: true, retryAfterSec: 0 }; }\n" +
      "export function tooManyRequests() { return new Response('{}', { status: 429 }); }",
  ),
  "@/lib/moderation/access": stub(
    "export async function requireCanPublish() { return null; }\nexport async function requireNotRestricted() { return null; }\n" +
      "export function contentBlockedResponse(field) { return Response.json({ ok: false, code: 'content_blocked', field }, { status: 422 }); }",
  ),
  "@/lib/orgs/membership": stub("export async function loadViewerOrgContext() { return null; }"),
  "@/lib/posts/delete-media-store": stub("export async function purgeDeletedClubMedia() {}"),
  "@/lib/safety/hidden-users": stub("export async function loadHiddenUsers() { return { ok: true, hidden: { ids: [] } }; }"),
  "@/app/api/admin/images/_lib/removed-picture-store": stub("export async function checkRemovedPicture() { return 'ok'; }"),
  "@/lib/iu/community-scope": stub("export function campusScopeError() { return { status: 403, body: { ok: false } }; }"),
};
registerHooks({
  resolve(spec, context, nextResolve) {
    if (spec === "next/server") return nextResolve("next/server.js", context);
    if (STUBS[spec]) return { url: STUBS[spec], format: "module", shortCircuit: true };
    if (spec.startsWith("@/")) return nextResolve(new URL(`${spec.slice(2)}.ts`, SRC_ROOT).href, context);
    try {
      return nextResolve(spec, context);
    } catch (err) {
      if (spec.startsWith(".") && !/\.[cm]?[jt]sx?$/.test(spec)) return nextResolve(`${spec}.ts`, context);
      throw err;
    }
  },
});

type Call = [string, ...unknown[]];
type Query = { table: string; calls: Call[] };
type Stored = { meeting_day: number | null; meeting_start_min: number | null; meeting_place: string };
const OWNER = "aaaaaaaa-0000-4000-8000-000000000001";
const ORG = "dddddddd-0000-4000-8000-000000000001";
const BASE = {
  id: ORG, handle: "sae", owner_id: OWNER, name: "SAE", description: "", philanthropy: "", links: [],
  join_policy: "invite", audience: "both", hidden_at: null, campus_id: null, meeting_time: "",
};
const SCHEDULE = ["meeting_day", "meeting_start_min", "meeting_place"];

/** One world per test: `schedule` false is a database without the three columns. */
function world(opts: { schedule?: boolean; stored?: Partial<Stored> } = {}) {
  const schedule = opts.schedule ?? true;
  const stored: Stored = { meeting_day: null, meeting_start_min: null, meeting_place: "", ...opts.stored };
  const queries: Query[] = [];
  const logged: Record<string, unknown>[] = [];
  const missing = { code: "42703", message: "column orgs.meeting_day does not exist" };
  const answer = (q: Query) => {
    const select = String(q.calls.find((c) => c[0] === "select")?.[1] ?? "");
    if (!schedule && SCHEDULE.some((c) => select.includes(c))) return { error: missing };
    const update = q.calls.find((c) => c[0] === "update")?.[1] as Record<string, unknown> | undefined;
    const row = schedule ? { ...BASE, ...stored } : BASE;
    if (update) return { data: { ...row, logo_url: null, banner_url: null, ...update } };
    return { data: row };
  };
  const chain = (q: Query) => {
    const settle = () => Promise.resolve().then(() => ({ error: null, ...answer(q) }));
    const b: Record<string, unknown> = { maybeSingle: settle, single: settle };
    for (const m of ["select", "eq", "update"]) b[m] = (...args: unknown[]) => (q.calls.push([m, ...args]), b);
    b.insert = (row: Record<string, unknown>) => {
      logged.push(row);
      return { abortSignal: async () => ({ error: null }) };
    };
    return b;
  };
  (globalThis as unknown as { __msch: unknown }).__msch = {
    client: {
      auth: { getUser: async () => ({ data: { user: { id: OWNER } }, error: null }) },
      from: (table: string) => {
        const q = { table, calls: [] as Call[] };
        queries.push(q);
        return chain(q);
      },
    },
  };
  const update = () => queries.find((q) => q.calls.some((c) => c[0] === "update"));
  return {
    queries,
    logged,
    update,
    sent: () => update()?.calls.find((c) => c[0] === "update")?.[1] as Record<string, unknown> | undefined,
  };
}

const ROUTE = "../../app/api/orgs/[slug]/route.ts";
const route = (await import(ROUTE)) as typeof import("../../app/api/orgs/[slug]/route");
const { filterTerms } = (await import("@/lib/moderation/text-filter-list")) as typeof import("../moderation/text-filter-list");
const patch = async (body: unknown) => {
  const res = await route.PATCH(
    new Request("https://vibe.test/", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    { params: Promise.resolve({ slug: "sae" }) },
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

test("PATCH: an officer saves a day, a time and a place; the save reads them back; the Club log says words", async () => {
  const w = world();
  const res = await patch({ meeting_day: 4, meeting_start_min: 1140, meeting_place: "  the Lantern\nRoom " });
  assert.equal(res.status, 200);
  assert.deepEqual(Object.keys(w.sent()!).sort(), ["meeting_day", "meeting_place", "meeting_start_min", "updated_at"]);
  assert.equal(w.sent()!.meeting_place, "the Lantern Room");
  const org = res.body.org as Record<string, unknown>;
  assert.deepEqual([org.meeting_day, org.meeting_start_min, org.meeting_place], [4, 1140, "the Lantern Room"]);
  const read = String(w.queries[0].calls.find((c) => c[0] === "select")![1]);
  for (const c of SCHEDULE) assert.ok(read.includes(c), `the org read asks for ${c}`);
  const back = String(w.update()!.calls.find((c) => c[0] === "select")![1]);
  for (const c of SCHEDULE) assert.ok(back.includes(c), `the save reads ${c} back`);
  assert.ok(back.endsWith(", meeting_time"), "meeting_time still comes back last");
  assert.equal(w.logged.length, 1);
  assert.match(JSON.stringify(w.logged[0]), /"words"/);
});

test("PATCH: null clears a day and its time; a place clears with \"\"; unchanged values log nothing", async () => {
  const w = world({ stored: { meeting_day: 4, meeting_start_min: 1140, meeting_place: "Room 1" } });
  const res = await patch({ meeting_day: null, meeting_start_min: null, meeting_place: "" });
  assert.equal(res.status, 200);
  assert.deepEqual([w.sent()!.meeting_day, w.sent()!.meeting_start_min, w.sent()!.meeting_place], [null, null, ""]);
  const same = world({ stored: { meeting_day: 4, meeting_start_min: 1140, meeting_place: "Room 1" } });
  assert.equal((await patch({ meeting_day: 4, meeting_place: "Room 1" })).status, 200);
  assert.equal(same.logged.length, 0);
});

test("PATCH: a start time needs a day, on the row as it will be", async () => {
  // No stored day, only a time sent.
  let w = world();
  let res = await patch({ meeting_start_min: 1140 });
  assert.deepEqual([res.status, res.body.code, res.body.error], [400, "meeting_schedule_invalid", "Pick a day first."]);
  assert.equal(w.update(), undefined);
  // Clearing the day while a time stays stored.
  w = world({ stored: { meeting_day: 4, meeting_start_min: 1140 } });
  res = await patch({ meeting_day: null });
  assert.deepEqual([res.status, res.body.code], [400, "meeting_schedule_invalid"]);
  assert.equal(w.update(), undefined);
  // A stored day lets a time be sent alone; clearing both together is fine.
  world({ stored: { meeting_day: 2 } });
  assert.equal((await patch({ meeting_start_min: 600 })).status, 200);
  world({ stored: { meeting_day: 4, meeting_start_min: 1140 } });
  assert.equal((await patch({ meeting_day: null, meeting_start_min: null })).status, 200);
});

test("PATCH: a bad day, time or place is 400; a blocked place is 422 on new text only; nothing is written", async () => {
  for (const [body, code] of [
    [{ meeting_day: 7 }, "meeting_schedule_invalid"],
    [{ meeting_day: "4" }, "meeting_schedule_invalid"],
    [{ meeting_day: 4, meeting_start_min: 1440 }, "meeting_schedule_invalid"],
    [{ meeting_place: "a".repeat(61) }, "meeting_place_invalid"],
    [{ meeting_place: 5 }, "meeting_place_invalid"],
  ] as const) {
    const w = world();
    const res = await patch(body);
    assert.deepEqual([res.status, res.body.code], [400, code], JSON.stringify(body));
    assert.equal(w.update(), undefined);
  }
  const blocked = `${filterTerms()[0].term} lounge`;
  const w = world();
  const res = await patch({ meeting_place: blocked });
  assert.deepEqual([res.status, res.body.code, res.body.field], [422, "content_blocked", "meeting_place"]);
  assert.equal(w.update(), undefined);
  // The same text already stored is not judged again (checkChangedText).
  world({ stored: { meeting_place: blocked } });
  assert.equal((await patch({ meeting_place: blocked, backdrop_preset: "forest" })).status, 200);
});

test("PATCH: a database without the columns: the schedule is 503, every other save works as before", async () => {
  for (const body of [{ meeting_day: 4 }, { meeting_start_min: null }, { meeting_place: "Room 1" }]) {
    const w = world({ schedule: false });
    const res = await patch(body);
    assert.deepEqual(
      [res.status, res.body.code, res.body.error],
      [503, "meeting_schedule_unavailable", "This isn't ready yet. Try again later."],
    );
    assert.equal(w.update(), undefined);
  }
  const other = world({ schedule: false });
  const saved = await patch({ backdrop_preset: "forest", meeting_time: "Thursdays" });
  assert.equal(saved.status, 200);
  const org = saved.body.org as Record<string, unknown>;
  assert.equal("meeting_day" in org, false);
  assert.equal(org.meeting_time, "Thursdays");
  const back = String(other.update()!.calls.find((c) => c[0] === "select")![1]);
  assert.ok(!SCHEDULE.some((c) => back.includes(c)));
  assert.ok(back.endsWith(", meeting_time"));
});
