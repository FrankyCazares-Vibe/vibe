/**
 * GET /api/me/personal-email, run for real on stand-ins: it says how the
 * account signs in, so Settings can say what a personal email does for it.
 *
 *  - a sign-in ID (the quick start): `signin_id` true, `school_sign_in`
 *    false, and the Campus card isn't offered (`suggested` false);
 *  - a school email: `school_sign_in` true, `signin_id` false, and the card
 *    is offered until a personal email is set;
 *  - any other email: both false;
 *  - before the columns exist, or without the service key: `available`
 *    false, and `signin_id` false too.
 *
 * Run with:
 *   node --test src/app/api/me/personal-email/route.test.ts
 *
 * WHY THE RESOLVE HOOK (the accept-terms/route.test.ts pattern): the route
 * imports "next/server", the limiters, the mailer and both Supabase clients;
 * each resolves to a small data: module that answers from one
 * `globalThis.__pe` world. The address checks and the sign-in ID check are
 * the real code.
 */

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import * as nodeModule from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("route.test.ts needs Node >= 22.15 (module.registerHooks)");

const SRC_ROOT = new URL("../../../../", import.meta.url);
const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const W = "globalThis.__pe";
const STUBS: Record<string, string> = {
  "server-only": stub(""),
  "next/server": stub("export const NextResponse = { json(body, init) { return { status: (init && init.status) || 200, body }; } };"),
  "@/lib/rate-limit": stub(
    "export async function rateLimit() { return { allowed: true, retryAfterSec: 0, reason: null }; }\n" +
      "export function clientNetworkCode() { return 'net'; }\n" +
      "export function tooManyRequests() { return { status: 429, body: { ok: false } }; }",
  ),
  "@/lib/limits/budgets": stub("export async function limitFor() { return { allowed: true, retryAfterSec: 0 }; }"),
  "@/lib/email/resend-transactional": stub("export async function sendPersonalEmailCodeEmail() {}"),
  "@/lib/auth/school-email-token": stub("export function isSchoolVerifySecretConfigured() { return true; }"),
  "@/lib/supabase/server": stub(
    `export async function createSupabaseServerClient() {\n` +
      `  return { auth: { getUser: async () => ({ data: { user: ${W}.user }, error: null }) } };\n}`,
  ),
  "@/lib/supabase/service": stub(
    `export function isSupabaseServiceConfigured() { return ${W}.configured; }\n` +
      `export function createSupabaseServiceClient() { return ${W}.service(); }`,
  ),
};

/** "x" → the first of x.ts, x.tsx that exists. */
function withExtension(base: URL): string | null {
  for (const ext of [".ts", ".tsx"]) {
    const url = new URL(`${base.href}${ext}`);
    if (existsSync(fileURLToPath(url))) return url.href;
  }
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    const found = STUBS[specifier];
    if (found) return { url: found, format: "module", shortCircuit: true };
    const parent = (context as { parentURL?: string }).parentURL;
    if (specifier.startsWith("@/")) {
      const url = withExtension(new URL(specifier.slice(2), SRC_ROOT));
      if (url) return { url, shortCircuit: true };
    } else if (specifier.startsWith(".") && parent && !/\.[cm]?[jt]sx?$/.test(specifier)) {
      const url = withExtension(new URL(specifier, parent));
      if (url) return { url, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

// A specifier in a variable, so the type checker leaves the `.ts` path alone.
const routeSpecifier = "./route.ts";
const route = (await import(routeSpecifier)) as {
  GET: () => Promise<{ status: number; body: Record<string, unknown> }>;
};

const ME = "11111111-1111-4111-8111-111111111111";
const SIGNIN_ID = "0123456789abcdef0123456789abcdef@signin.vibe.invalid";

type Answer = { data: unknown; error: unknown };
function world(email: string | null, read: Answer = { data: { personal_email: null }, error: null }, configured = true) {
  (globalThis as unknown as { __pe: unknown }).__pe = {
    user: { id: ME, email },
    configured,
    service: () => ({
      from: () => {
        const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => read };
        return chain;
      },
    }),
  };
}

test("a sign-in ID: signin_id is true, it isn't a school sign-in, and the Campus card isn't offered", async () => {
  world(SIGNIN_ID);
  const r = await route.GET();
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true, available: true, personal_email: null, suggested: false, school_sign_in: false, signin_id: true });
  world(SIGNIN_ID, { data: { personal_email: "demo@example.com" }, error: null });
  const added = await route.GET();
  assert.equal(added.body.signin_id, true);
  assert.equal(added.body.personal_email, "demo@example.com");
});

test("a school sign-in: school_sign_in is true and signin_id false", async () => {
  world("demo@iu.edu");
  const r = await route.GET();
  assert.deepEqual(r.body, { ok: true, available: true, personal_email: null, suggested: true, school_sign_in: true, signin_id: false });
  world("demo@iu.edu", { data: { personal_email: "demo@example.com" }, error: null });
  assert.equal((await route.GET()).body.suggested, false);
});

test("any other sign-in email: both false", async () => {
  world("demo@example.com");
  const r = await route.GET();
  assert.equal(r.body.school_sign_in, false);
  assert.equal(r.body.signin_id, false);
  // Something at the domain that isn't a real sign-in ID promises nothing.
  world("someone@signin.vibe.invalid");
  assert.equal((await route.GET()).body.signin_id, false);
});

test("not available yet: every flag is false", async () => {
  const off = { ok: true, available: false, personal_email: null, suggested: false, school_sign_in: false, signin_id: false };
  world(SIGNIN_ID, { data: null, error: { code: "42703", message: 'column users.personal_email does not exist' } });
  assert.deepEqual((await route.GET()).body, off);
  world(SIGNIN_ID, undefined, false);
  assert.deepEqual((await route.GET()).body, off);
});

test("signed out: 401", async () => {
  (globalThis as unknown as { __pe: { user: unknown } }).__pe.user = null;
  assert.equal((await route.GET()).status, 401);
});
