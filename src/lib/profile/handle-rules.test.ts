/**
 * @username rules that are the same for everyone (Dec 2026):
 *
 *  - the reserved forms a NEW handle can't take (handle.ts), and that a
 *    handle someone already has stays theirs;
 *  - 90-day holds (handle-hold.ts and the migration): a held handle reads
 *    "Taken" for everyone but the person it is held for; the database's own
 *    refusal reads the same;
 *  - GET /api/handle/check and changeHandleForUser use both.
 *
 * Run with:
 *   node --test src/lib/profile/handle-rules.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("handle-rules.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../", import.meta.url);
const REPO_ROOT = new URL("../../../", import.meta.url);
const dataModule = (code: string) => `data:text/javascript,${encodeURIComponent(code)}`;
const STUBS: Record<string, string> = {
  "server-only": dataModule(""),
  "next/server": dataModule("export class NextResponse { static json(body, init) { return { status: (init && init.status) || 200, body }; } }"),
  "@/lib/supabase/server": dataModule("export async function createSupabaseServerClient() { return globalThis.__hr.cookie; }"),
  "@/lib/supabase/service": dataModule(
    "export function createSupabaseServiceClient() { return globalThis.__hr.service; }\n" +
      "export function isSupabaseServiceConfigured() { return true; }",
  ),
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const stub = STUBS[specifier];
    if (stub) return { url: stub, format: "module", shortCircuit: true };
    if (specifier.startsWith("@/")) return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context);
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith(".") && !/\.[cm]?[jt]sx?$/.test(specifier)) return nextResolve(`${specifier}.ts`, context);
      throw err;
    }
  },
});

const paths = { handle: "./handle.ts", hold: "./handle-hold.ts", check: "../../app/api/handle/check/route.ts" };
const h = (await import(paths.handle)) as typeof import("./handle");
const hold = (await import(paths.hold)) as typeof import("./handle-hold");
const checkRoute = (await import(paths.check)) as typeof import("../../app/api/handle/check/route");
const MIGRATION = readFileSync(new URL("supabase/migrations/20261202120000_safety_rules.sql", REPO_ROOT), "utf8");

const ME = "00000000-0000-4000-8000-0000000000aa";
const OTHER = "00000000-0000-4000-8000-0000000000bb";

test("reserved forms: a staff word on its own or followed by _ . a digit or the end; official-sounding; vibe look-alikes", () => {
  const refused = [
    // The staff words, whole or followed by "_", ".", a digit or the end.
    "staff", "staff_1", "help_desk", "team.vibe",
    "staff_sam", "staff1", "team_rocket", "team2026", "support", "support_desk", "admin_kat", "help_me", "help_im_maya",
    "admins", "administrator", "helpdesk", "helpdesk_iu",
    // Hidden by underscores or digits that read as letters.
    "_staff_", "s_t_a_f_f", "5upport_me", "adm1n_kat", "he1p_desk", "t3am_maya", "5taff",
    // Official-sounding.
    "verified_maya", "verifiedmaya", "ver1fied_iu", "verlfied_kat", "maya_verified", "mayaverified",
    "official_iu", "officialmaya", "0fficial_kim", "maya_official", "official",
    // Vibe look-alikes.
    "vibe_maya", "vibe_team", "vibeteam", "vibe_support", "vibesupport2", "v1be_help", "goodvibeteam",
  ];
  for (const handle of refused) assert.equal(h.isReservedForNewHandle(handle), true, handle);
  const allowed = [
    // A staff word at the start of an ordinary name or word.
    "stafford_j", "helpful_hannah", "teamo_x", "supportive",
    "staffpick", "teamwork1", "helpme_now", "adminton", "teams_fan", "helper_bee", "supporters_club",
    // Never reserved.
    "maya_rod", "vibecheck_maya", "good_vibes", "vibeke_larsen", "vibes_only", "iu_hoosier",
    "mayas_account1", "indiana_j", "clarifieds", "purdue_pete22", "helena_k", "teagan_m",
    "officer_dan", "the_maya_lopez", "stuff_sam", "adam_minh", "maya_team",
  ];
  for (const handle of allowed) assert.equal(h.isReservedForNewHandle(handle), false, handle);
});

test("the staff words are reserved only as words, the official-sounding ones wherever they start", () => {
  // Every staff word: refused alone and before "_", ".", a digit; fine as the start of a longer word.
  for (const w of h.RESERVED_HANDLE_WORDS) {
    for (const handle of [w, `${w}_x`, `${w}.x`, `${w}7`]) assert.equal(h.isReservedForNewHandle(handle), true, handle);
  }
  for (const handle of ["staffordshire", "teamster_jo", "supportive", "helpful"]) {
    assert.equal(h.isReservedForNewHandle(handle), false, handle);
  }
  assert.equal(h.validateHandle("stafford_j").ok, true);
  assert.deepEqual(h.validateHandle("staff_1"), { ok: false, reason: h.HANDLE_RESERVED, reserved: true });
});

test("validateHandle: reserved forms refused as new, a handle someone already has stays theirs", () => {
  assert.deepEqual(h.validateHandle("Team_Rocket"), { ok: false, reason: h.HANDLE_RESERVED, reserved: true });
  assert.deepEqual(h.validateHandle("team_rocket", { current: "team_rocket" }), { ok: true, handle: "team_rocket" });
  assert.deepEqual(h.validateHandle("team_rocket", { current: "someone_else" }), { ok: false, reason: h.HANDLE_RESERVED, reserved: true });
  // The exact list and the format are unchanged, and checked first.
  assert.deepEqual(h.validateHandle("admin", { current: "admin" }), { ok: false, reason: h.HANDLE_RESERVED, reserved: true });
  assert.equal(h.validateHandle("no").ok, false);
  assert.deepEqual(h.validateHandle("maya_lopez"), { ok: true, handle: "maya_lopez" });
  // The shape check alone says nothing about the forms.
  assert.deepEqual(h.validateHandleShape("team_rocket"), { ok: true, handle: "team_rocket" });
});

test("sign-up's username check gets the reserved forms through validateHandle", () => {
  // POST /api/auth/start calls validateHandle(username) with no current handle.
  const src = readFileSync(new URL("app/api/auth/start/route.ts", SRC_ROOT), "utf8");
  assert.match(src, /const handle = validateHandle\(username \?\? ""\);/);
  assert.equal(h.validateHandle("vibe_support").ok, false);
});

/** A fake service client for the owner and hold reads. */
function service(world: { owner?: string | null; holder?: string | null | "none"; ownerError?: boolean; holdError?: boolean }) {
  const reads: string[] = [];
  return {
    reads,
    client: {
      from(table: string) {
        reads.push(table);
        const q: Record<string, unknown> = {};
        for (const m of ["select", "eq", "gt"]) q[m] = () => q;
        q.limit = async () =>
          world.ownerError ? { data: null, error: { code: "57014" } } : { data: world.owner ? [{ id: world.owner }] : [], error: null };
        q.maybeSingle = async () => {
          if (world.holdError) return { data: null, error: { code: "57014" } };
          return { data: world.holder === undefined || world.holder === "none" ? null : { user_id: world.holder }, error: null };
        };
        return q;
      },
    },
  };
}
type Svc = Parameters<typeof hold.handleAvailability>[0];

test("handleAvailability: in use or held for someone else is taken; held for you is yours", async (t) => {
  t.mock.method(console, "error", () => {});
  const ask = (w: Parameters<typeof service>[0], who: string | null) => hold.handleAvailability(service(w).client as unknown as Svc, "maya_rose", who);
  assert.equal(await ask({}, ME), "available");
  assert.equal(await ask({ owner: OTHER }, ME), "taken");
  assert.equal(await ask({ owner: ME }, ME), "available");
  assert.equal(await ask({ holder: OTHER }, ME), "taken");
  assert.equal(await ask({ holder: ME }, ME), "available", "the person it's held for can take it back");
  assert.equal(await ask({ holder: null }, ME), "taken", "held for nobody: a deleted account's");
  assert.equal(await ask({ holder: ME }, null), "taken", "a sign-up never takes a held handle");
  assert.equal(await ask({ ownerError: true }, ME), "failed");
  assert.equal(await ask({ holdError: true }, ME), "failed");
});

test("the database's refusal reads as taken", () => {
  assert.equal(hold.isHandleTakenError({ code: "23505", message: "username_held: that username is taken" }), true);
  assert.equal(hold.isHandleTakenError({ code: "23505", message: 'duplicate key value violates unique constraint "users_handle_key"' }), true);
  assert.equal(hold.isHandleTakenError({ code: "23514", message: "check" }), false);
  assert.equal(hold.isHandleTakenError(null), false);
});

test("the migration: 90 days, private, refused as taken, both triggers, never for automatic handles", () => {
  assert.equal(hold.HANDLE_HOLD_DAYS, 90);
  assert.equal((MIGRATION.match(/now\(\) \+ interval '90 days'/g) ?? []).length, 2);
  assert.match(MIGRATION, /raise exception 'username_held: that username is taken' using errcode = '23505';/);
  assert.match(MIGRATION, /revoke all on table public\.username_holds from public, anon, authenticated, service_role;\s+grant select on table public\.username_holds to service_role;/);
  assert.match(MIGRATION, /before insert or update of handle on public\.users/);
  assert.match(MIGRATION, /after delete on public\.users/);
  assert.equal((MIGRATION.match(/\^u\[a-f0-9\]\{32\}\$/g) ?? []).length, 2, "automatic handles skipped in both");
  // Only after setup: a change during onboarding can't pile up holds.
  assert.equal((MIGRATION.match(/jsonb_typeof\(old\.otto_answers\) = 'object' and old\.otto_answers <> '\{\}'::jsonb/g) ?? []).length, 2);
});

/** GET /api/handle/check with a signed-in viewer whose handle is `mine`. */
async function check(handleAsked: string, w: { mine?: string; owner?: string | null; holder?: string | null | "none" }) {
  const svc = service({ holder: w.holder ?? "none" });
  const cookie = {
    auth: { getUser: async () => ({ data: { user: { id: ME } }, error: null }) },
    from() {
      const q: Record<string, unknown> = {};
      q.select = () => q;
      q.eq = () => q;
      q.maybeSingle = async () => {
        const owner = handleAsked === w.mine ? ME : w.owner ?? null;
        return { data: owner ? { id: owner } : null, error: null };
      };
      return q;
    },
  };
  (globalThis as unknown as { __hr: unknown }).__hr = { cookie, service: svc.client };
  const res = (await checkRoute.GET(new Request(`http://vibe.test/api/handle/check?h=${encodeURIComponent(handleAsked)}`))) as unknown as {
    body: Record<string, unknown>;
  };
  return { body: res.body, reads: svc.reads };
}

test("GET /api/handle/check: your own handle is fine; a reserved form or a held handle isn't", async () => {
  assert.deepEqual((await check("team_rocket", { mine: "team_rocket" })).body, { ok: true, available: true });
  assert.deepEqual((await check("team_rocket", { mine: "maya_lopez" })).body, { ok: true, available: false, reason: h.HANDLE_RESERVED });
  assert.deepEqual((await check("maya_rose", { holder: OTHER })).body, { ok: true, available: false, reason: "Taken" });
  assert.deepEqual((await check("maya_rose", { holder: ME })).body, { ok: true, available: true });
  assert.deepEqual((await check("maya_rose", { owner: OTHER })).body, { ok: true, available: false, reason: "Taken" });
  const free = await check("maya_rose", {});
  assert.deepEqual(free.body, { ok: true, available: true });
  assert.deepEqual(free.reads, ["username_holds"], "one hold read, only for a handle that would otherwise be free");
});
