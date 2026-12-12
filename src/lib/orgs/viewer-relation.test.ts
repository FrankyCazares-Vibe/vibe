/**
 * The door's checked-in screen (D4 Follow, D9 line, D1 count; Dec 12, 2026).
 *
 * `loadCheckinFollow` against a stubbed membership read and a small fake
 * service client for the follow row; `orgJoinState`, `loadViewerFollow` and
 * the copy are the real files. Then source pins for the wiring: the landing,
 * the code form, the sheet and the QR page.
 *
 * Run with:
 *   node --test src/lib/orgs/viewer-relation.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: {
    resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown;
  }) => void;
};
if (typeof registerHooks !== "function") throw new Error("viewer-relation.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../", import.meta.url);
const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const W = "globalThis.__vr";
const STUBS: Record<string, string> = {
  "server-only": stub(""),
  "@/lib/orgs/membership": stub(
    `export async function loadViewerOrgContext(s, orgId, userId) { ${W}.calls.push(["ctx", orgId, userId]); return ${W}.ctx; }`,
  ),
};
registerHooks({
  resolve(specifier, context, nextResolve) {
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

type Ctx = {
  ok: boolean;
  role: string | null;
  pendingInvite: null;
  pendingRequest: null;
  viewer: { school_system: "iu" | "purdue" | null; campus_id: string | null; is_platform_admin: boolean };
  removed: boolean;
  declinedAt: string | null;
  error: unknown;
};
const world = ((globalThis as { __vr?: { ctx: Ctx; calls: unknown[][] } }).__vr = {
  ctx: null as unknown as Ctx,
  calls: [],
});

const modPath = "./viewer-relation.ts";
const { loadCheckinFollow } = (await import(modPath)) as typeof import("./viewer-relation");

// Made-up ids: no real club or person.
const ORG_ID = "0b6f9d1e-2c3a-4e5f-8a7b-1c2d3e4f5a6b";
const USER_ID = "7e8f9a0b-1c2d-4e3f-9a5b-6c7d8e9f0a1b";
const CAMPUS = "indianapolis";

const ORG = {
  id: ORG_ID,
  name: "Chess Club",
  handle: "chessclub",
  join_policy: "open" as const,
  audience: "both" as const,
  hidden_at: null,
  campus_id: CAMPUS,
};

function ctx(over: Partial<Ctx> = {}): Ctx {
  return {
    ok: true,
    role: null,
    pendingInvite: null,
    pendingRequest: null,
    viewer: { school_system: "iu", campus_id: CAMPUS, is_platform_admin: false },
    removed: false,
    declinedAt: null,
    error: null,
    ...over,
  };
}

/** A service client whose one read is the viewer's org_followers row. */
function service(follow: { data: unknown; error?: unknown }) {
  const q = {
    select: () => q,
    eq: () => q,
    maybeSingle: async () => ({ data: follow.data, error: follow.error ?? null }),
  };
  return { from: (table: string) => (assert.equal(table, "org_followers"), q) } as never;
}

const notFollowing = () => service({ data: null });
const following = () =>
  service({ data: { source: "discover", created_at: "2026-12-01T00:00:00Z", first_followed_at: "2026-12-01T00:00:00Z" } });

test("a member gets no relation, and is in the club", async () => {
  world.ctx = ctx({ role: "member" });
  assert.deepEqual(await loadCheckinFollow(following(), ORG, USER_ID), { relation: null, inClub: true });
  world.ctx = ctx({ role: "owner" });
  assert.deepEqual(await loadCheckinFollow(following(), ORG, USER_ID), { relation: null, inClub: true });
});

test("outside an open club, not following: can_join, following false", async () => {
  world.calls.length = 0;
  world.ctx = ctx();
  const out = await loadCheckinFollow(notFollowing(), ORG, USER_ID);
  assert.equal(out.inClub, false);
  assert.ok(out.relation);
  assert.equal(out.relation.state, "can_join");
  assert.equal(out.relation.following, false);
  assert.equal(out.relation.role, null);
  assert.equal(out.relation.handle, "chessclub");
  assert.equal(out.relation.orgName, "Chess Club");
  assert.equal(out.relation.joinPolicy, "open");
  assert.equal(out.relation.audience, "both");
  assert.deepEqual(world.calls, [["ctx", ORG_ID, USER_ID]]);
});

test("already following: the relation still comes back, following true", async () => {
  world.ctx = ctx();
  const out = await loadCheckinFollow(following(), ORG, USER_ID);
  assert.equal(out.inClub, false);
  assert.equal(out.relation?.following, true);
});

test("a failed membership read: nothing, and membership unknown", async () => {
  world.ctx = ctx({ ok: false, error: { code: "57014" } });
  assert.deepEqual(await loadCheckinFollow(notFollowing(), ORG, USER_ID), { relation: null, inClub: null });
});

test("a hidden club, outside it: nothing to follow", async () => {
  world.ctx = ctx();
  const hidden = { ...ORG, hidden_at: "2026-12-10T00:00:00Z" };
  assert.deepEqual(await loadCheckinFollow(notFollowing(), hidden, USER_ID), { relation: null, inClub: false });
  // A platform admin sees `hidden`: still nothing to follow.
  world.ctx = ctx({ viewer: { school_system: "iu", campus_id: CAMPUS, is_platform_admin: true } });
  assert.deepEqual(await loadCheckinFollow(notFollowing(), hidden, USER_ID), { relation: null, inClub: false });
});

test("the club page's other states come through as they are", async () => {
  world.ctx = ctx();
  const inviteOnly = await loadCheckinFollow(notFollowing(), { ...ORG, join_policy: "invite" }, USER_ID);
  assert.equal(inviteOnly.relation?.state, "invite_only");
  const purdueOnly = await loadCheckinFollow(notFollowing(), { ...ORG, audience: "purdue" }, USER_ID);
  assert.equal(purdueOnly.relation?.state, "audience_blocked");
  world.ctx = ctx({ viewer: { school_system: null, campus_id: CAMPUS, is_platform_admin: false } });
  const unverified = await loadCheckinFollow(notFollowing(), ORG, USER_ID);
  assert.equal(unverified.relation?.state, "unverified");
  // A failed follow read offers Follow (POST /follow is idempotent).
  world.ctx = ctx();
  const failedFollow = await loadCheckinFollow(service({ data: null, error: { code: "57014" } }), ORG, USER_ID);
  assert.equal(failedFollow.relation?.following, false);
  // A club with no name is named by its handle.
  const noName = await loadCheckinFollow(notFollowing(), { ...ORG, name: null }, USER_ID);
  assert.equal(noName.relation?.orgName, "chessclub");
});

// ── Source pins: the wiring ─────────────────────────────────────────────────

const read = (rel: string) => readFileSync(new URL(rel, SRC_ROOT), "utf8");

test("the landing offers Follow only in the checked-in view, decided once (a Follow tapped here survives a reload)", () => {
  const landing = read("components/events/checkin/CheckinLanding.tsx");
  assert.match(landing, /const \[offerFollowAtOpen\] = useState\(\(\) => !!event\.follow && !event\.follow\.following\)/);
  // Review L4: a full reload comes back following: true; a Follow tapped on
  // this page (this tab's sessionStorage, read after mount) keeps the control.
  assert.match(landing, /const offerFollow = offerFollowAtOpen \|\| \(followedHere && !!event\.follow\?\.following\);/);
  assert.match(landing, /window\.sessionStorage\.getItem\(followedHereKey\(eventId\)\) === "1"/);
  // Hydration-safe: the server's answer is always false.
  assert.match(landing, /useSyncExternalStore\(\s*noSubscribe,\s*\(\) => readFollowedHere\(event\.id\),\s*\(\) => false,\s*\)/);
  const uses = landing.match(/<OrgJoinControl\b[^>]*\/>/g) ?? [];
  assert.equal(uses.length, 1);
  assert.match(uses[0], /relation=\{event\.follow\}/);
  // The theme's own look: `slot` is drawn for the always-dark club page.
  assert.match(uses[0], /variant="follow_only"/);
  assert.match(landing, /const followSub = event\.follow \? orgFollowSlot\(event\.follow\)\.sub : null;/);
  assert.match(uses[0], /source="discover"/);
  assert.match(uses[0], /onChange=\{onFollowChange\}/);
  // Inside the "in" view: after its opening and before the "before" view.
  const at = landing.indexOf("<OrgJoinControl");
  const inView = landing.indexOf('{view === "in" ? (\n              <div');
  const beforeView = landing.indexOf('view === "before" ?');
  assert.ok(inView > 0 && at > inView && at < beforeView, "OrgJoinControl sits in the checked-in view");
  assert.match(landing, /officersLine=\{event\.officersLine \?\? null\}/);
  assert.match(landing, /clubUnchecked=\{event\.clubUnchecked === true\}/);
});

test("the code form keeps the unchecked line byte for byte and adds the officers line", () => {
  const form = read("components/events/checkin/CheckinCodeForm.tsx");
  assert.ok(form.includes("{clubUnchecked ? <p style={uncheckedLineStyle}>{UNCHECKED_CLUB_LINE}</p> : null}"));
  assert.ok(form.includes("{!clubUnchecked && officersLine ? <p style={uncheckedLineStyle}>{officersLine}</p> : null}"));
  assert.ok(
    form.indexOf("{clubUnchecked ? <p") < form.indexOf("{!clubUnchecked && officersLine"),
    "the officers line comes right after the unchecked one",
  );
});

test("the sheet passes the line in both shapes, and the slot hands it on", () => {
  const sheet = read("components/events/checkin/CheckinSheet.tsx");
  assert.equal((sheet.match(/officersLine=\{officersLine\}/g) ?? []).length, 2);
  assert.match(sheet, /function PhoneSheet\(\{[^}]*officersLine = null[^}]*\}: Props\)/);
  assert.match(sheet, /function DesktopDialog\(\{[^}]*officersLine = null[^}]*\}: Props\)/);
  const slot = read("components/events/checkin/CheckinSlot.tsx");
  assert.match(slot, /officersLine\?: string \| null;/);
  assert.match(slot, /<CheckinSheet[\s\S]*?officersLine=\{officersLine\}/);
});

test("the QR page: the officers line always goes to the form (it draws only while it shows); Follow and the D1 count", () => {
  const page = read("app/campus/checkin/[id]/page.tsx");
  assert.match(
    page,
    /const officersLine = officersSeeLine\("checkin", /,
  );
  assert.match(page, /loadCheckinFollow\(/);
  assert.match(page, /follow: follow\.relation,/);
  assert.match(page, /officersLine,\n/);
  // Check-ins through the viewer's own client: the service role can't read event_checkins.
  assert.match(page, /loadHiddenTallies\(createSupabaseServiceClient\(\), \[eventId\], undefined, supabase\)/);
  assert.match(page, /checkinCountFor\(supabase, eventId, raw, /);
  // The unchecked-club pins stay (unchecked-club.test.ts).
  assert.match(page, /clubUnchecked,\n/);
  assert.match(page, /async function showUncheckedLine\(/);
});
