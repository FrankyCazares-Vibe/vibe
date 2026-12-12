/**
 * The new person's return address, the onboarding side (D4 + D5, Dec 12):
 * Finish and Skip send `return_to`, and POST /api/me/onboarding-complete
 * answers `next` = a pending club link, else the checked `return_to`, else
 * "/campus?welcome=1". Then source pins for every hop that carries it from
 * `/onboarding?next=` to those two POSTs.
 *
 * The route runs end to end against fakes (cookie and service clients, the
 * gates, the club-link lookup); finish.ts and login-next.ts are the real
 * files. No database here. Run with:
 *   node --test src/lib/onboarding/return-to-route.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("return-to-route.test.ts needs Node >= 22.15 (module.registerHooks)");

type World = { clubNext: string | null; writes: Record<string, unknown>[]; service: unknown; cookie: unknown };
const world: World = ((globalThis as { __rt?: World }).__rt = { clubNext: null, writes: [], service: null, cookie: null });

const SRC_ROOT = new URL("../../", import.meta.url);
const EMPTY_MODULE = "data:text/javascript,";
const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const STUBS: Record<string, string> = {
  "@/lib/supabase/server": stub("export async function createSupabaseServerClient() { return globalThis.__rt.cookie; }"),
  "@/lib/supabase/service": stub("export function createSupabaseServiceClient() { return globalThis.__rt.service; }"),
  "@/lib/rate-limit": stub("export async function rateLimit() { return { allowed: true, retryAfterSec: 0 }; }"),
  "@/lib/moderation/access": stub("export async function requireNotRestricted() { return null; }"),
  "@/lib/club-links/redeem": stub("export async function clubLinkNextAfterOnboarding() { return globalThis.__rt.clubNext; }"),
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") return { url: EMPTY_MODULE, format: "module", shortCircuit: true };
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

const routePath = "../../app/api/me/onboarding-complete/route.ts";
const { POST } = (await import(routePath)) as typeof import("../../app/api/me/onboarding-complete/route");
const nextPath = "../auth/login-next.ts";
const { isSafeRelativePath, withReturnTo } = (await import(nextPath)) as typeof import("../auth/login-next");
const cspPath = "../security/csp.ts";
const { cspFlavor } = (await import(cspPath)) as typeof import("../security/csp");

const ME = "11111111-0000-4000-8000-0000000000aa";
const EVENT = "eeeeeeee-0000-4000-8000-0000000000aa";
const DOOR = `/campus/checkin/${EVENT}`;
const SHARED = `/orgs/chessclub?event=${EVENT}`;
const WELCOME = "/campus?welcome=1";

/** A row that may finish (and Skip): confirmed, a real name and handle, campus chosen, no step-4 rule. */
const ROW = {
  school_verified: true,
  open_access: false,
  name: "Sam Rivera",
  handle: "samrivera7",
  email: "sam@example.edu",
  handle_changed_at: null,
  school_system: "iu",
  campus_id: "indianapolis",
};

function reset(clubNext: string | null = null) {
  world.clubNext = clubNext;
  world.writes = [];
  world.cookie = { auth: { getUser: async () => ({ data: { user: { id: ME } }, error: null }) } };
  world.service = {
    from: () => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => ({ data: { ...ROW }, error: null }),
        update: (patch: Record<string, unknown>) => {
          world.writes.push(patch);
          return { eq: async () => ({ error: null }) };
        },
      };
      return chain;
    },
  };
}

async function finish(body: Record<string, unknown>) {
  const res = await POST(
    new Request("https://x.invalid/api/me/onboarding-complete", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
  return { status: res.status, json: (await res.json()) as { ok: boolean; next?: string; code?: string } };
}

const OTTO = { vibe: "chill" };

test("a safe return_to comes back as next, on Finish and on Skip", async () => {
  for (const extra of [{}, { skip: true }]) {
    for (const where of [DOOR, SHARED]) {
      reset();
      const r = await finish({ v: 2, otto_answers: OTTO, return_to: where, ...extra });
      assert.equal(r.status, 200);
      assert.deepEqual(r.json, { ok: true, next: where });
      assert.equal(world.writes.length, 1, "onboarding is still marked done");
    }
  }
});

test("an unsafe or looping return_to gives today's answer", async () => {
  const refused = ["//evil.com", "https://evil.com", "/\\evil.com", "/onboarding", "/onboarding?next=/x", "/auth/login", "/auth/school-email?next=/x", "/c/ABCDEFGHJKLMNPQR", "/api/me", "/campus", "/feed", `/${"a".repeat(600)}`, "", 42, null, { path: DOOR }];
  for (const value of refused) {
    reset();
    const r = await finish({ v: 2, otto_answers: OTTO, return_to: value });
    assert.equal(r.status, 200, String(value));
    assert.equal(r.json.next, WELCOME, String(value));
  }
});

test("a pending club link still wins over return_to", async () => {
  reset("/c/welcome");
  const r = await finish({ v: 2, otto_answers: OTTO, return_to: DOOR });
  assert.equal(r.json.next, "/c/welcome");
});

test("no return_to is today's answer", async () => {
  reset();
  const r = await finish({ v: 2, otto_answers: OTTO });
  assert.deepEqual(r.json, { ok: true, next: WELCOME });
});

test("a v1 body ignores return_to: still update_required, no next, nothing written", async () => {
  reset();
  const r = await finish({ otto_answers: OTTO, return_to: DOOR });
  assert.equal(r.status, 400);
  assert.equal(r.json.code, "update_required");
  assert.equal(r.json.next, undefined);
  assert.equal(world.writes.length, 0);
});

test("a refused finish answers no next at all", async () => {
  reset();
  world.service = {
    from: () => {
      const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => ({ data: { ...ROW, name: "" }, error: null }) };
      return chain;
    },
  };
  const r = await finish({ v: 2, otto_answers: OTTO, return_to: DOOR });
  assert.equal(r.status, 400);
  assert.equal(r.json.next, undefined);
});

// ── The hops: source pins ────────────────────────────────────────────────────

const read = (rel: string) => readFileSync(new URL(rel, SRC_ROOT), "utf8");

test("onboarding.html sends return_to: ONB_RETURN_TO with both Finish and Skip, from a checked boot value", () => {
  const html = readFileSync(new URL("../public/html/onboarding.html", SRC_ROOT), "utf8");
  assert.match(
    html,
    /const ONB_RETURN_TO = typeof ONB_BOOT\.returnTo === 'string' && isSafeRelativePath\(ONB_BOOT\.returnTo\) \? ONB_BOOT\.returnTo : null;/,
  );
  assert.ok(html.indexOf("const ONB_BOOT =") < html.indexOf("const ONB_RETURN_TO ="), "declared after ONB_BOOT");
  assert.match(html, /^function isSafeRelativePath\(/m, "a hoisted declaration, so the early read works");
  const bodies = [...html.matchAll(/'\/api\/me\/onboarding-complete', \{\s*method: 'POST',\s*json: ([^\n]+)\n/g)].map((m) => m[1]);
  assert.equal(bodies.length, 2, "one Finish, one Skip");
  for (const body of bodies) assert.match(body, /ONB_RETURN_TO \? \{ return_to: ONB_RETURN_TO \} : \{\}/);
  assert.ok(bodies.some((b) => b.includes("skip: true }, ONB_RETURN_TO")), "the Skip body");
});

test("OnboardingMobile sends return_to: returnTo with both POSTs", () => {
  const src = read("components/mobile/OnboardingMobile.tsx");
  assert.match(src, /singleCampusId,\n\s*returnTo,\n\}: OnboardingMobileProps\)/);
  const posts = src.split('"/api/me/onboarding-complete"').slice(1).map((part) => part.slice(0, 400));
  assert.equal(posts.length, 2);
  for (const post of posts) assert.match(post, /\.\.\.\(returnTo \? \{ return_to: returnTo \} : \{\}\)/);
});

test("OnboardingSwitch hands returnTo to the phone tree and builds the frame's src with withReturnTo", () => {
  const src = read("app/onboarding/OnboardingSwitch.tsx");
  assert.match(src, /returnTo=\{boot\.returnTo \?\? null\}/);
  assert.match(src, /<DesktopOnboarding replay=\{boot\.replay\} returnTo=\{boot\.returnTo \?\? null\} \/>/);
  assert.match(src, /src=\{withReturnTo\(`\/onboarding\/classic\$\{replay \? "\?replay=1" : ""\}`, returnTo\)\}/);
});

test("the classic route and the onboarding page put a checked returnTo in the boot (none on replay)", () => {
  const classic = read("app/onboarding/classic/route.ts");
  assert.match(classic, /const returnTo = replay \? null : sanitizeReturnTo\(url\.searchParams\.get\("next"\)\);/);
  assert.match(classic, /singleCampusId: preselectCampusId\(row\?\.school_email, system\),\n\s*returnTo,/);
  const page = read("app/onboarding/page.tsx");
  assert.match(page, /returnTo: replay \? null : sanitizeReturnTo\(next\),/);
});

test("the onboarding page's Terms redirect carries next, nested and encoded", () => {
  const page = read("app/onboarding/page.tsx");
  assert.match(
    page,
    /`\/auth\/terms\?next=\$\{encodeURIComponent\(withReturnTo\(replay \? "\/onboarding\?replay=1" : "\/onboarding", next\)\)\}`/,
  );
  // What that builds, and what the Terms page reads back (it decodes once and re-checks).
  const target = `/auth/terms?next=${encodeURIComponent(withReturnTo("/onboarding", DOOR))}`;
  const back = new URL(target, "https://x.invalid").searchParams.get("next");
  assert.equal(back, `/onboarding?next=${encodeURIComponent(DOOR)}`);
  assert.ok(isSafeRelativePath(back));
  assert.equal(new URL(back!, "https://x.invalid").searchParams.get("next"), DOOR);
  assert.equal(withReturnTo("/onboarding", "//evil.com"), "/onboarding", "an unsafe one is dropped");
});

test("the classic page keeps the static CSP with a next on its address", () => {
  assert.equal(cspFlavor(`/onboarding/classic?next=${encodeURIComponent(DOOR)}`), "static");
  assert.equal(cspFlavor(`/onboarding/classic?replay=1&next=${encodeURIComponent(SHARED)}`), "static");
});
