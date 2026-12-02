/**
 * POST /api/auth/username-login and its browser helper, run for real against
 * stand-ins for the service client and the limiter:
 *   - the database checks the password (public.username_login_check) and
 *     the server never signs in to Auth itself;
 *   - a right password answers with a one-time sign-in token, never a
 *     session, and the browser trades it with verifyOtp;
 *   - a wrong password and an account that isn't there get the same answer,
 *     and the database compares a password for both;
 *   - every limit is per network, or per account on a network: junk tries
 *     from many networks never stop the owner signing in;
 *   - 401 no_match, 429 and 503 answer as before.
 * The database side is tested by the migration's own post-check
 * (20261202130000) on a local copy.
 *
 * Run with:
 *   node --test src/lib/auth/username-login.test.ts
 */

import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("username-login.test.ts needs Node >= 22.15 (module.registerHooks)");

const SRC = new URL("../../", import.meta.url);
const dataModule = (js: string) => `data:text/javascript,${encodeURIComponent(js)}`;
// The limiter stand-in counts like the real one: a fixed window per key.
// A network is named by the request's x-forwarded-for.
const STUBS: Record<string, string> = {
  "server-only": dataModule(""),
  "next/server": dataModule(
    "export const NextResponse = { json(body, init) { return { status: (init && init.status) || 200, body }; } };",
  ),
  "@/lib/supabase/service": dataModule(
    "export const createSupabaseServiceClient = () => globalThis.__login.admin;\nexport const isSupabaseServiceConfigured = () => true;",
  ),
  "@/lib/rate-limit": dataModule(
    "export const clientNetworkCode = (req, purpose) => purpose + '|' + (req.headers.get('x-forwarded-for') || 'none');\n" +
      "export async function rateLimit(key, opts) {\n" +
      "  const s = globalThis.__login;\n" +
      "  s.keys.push(key);\n" +
      "  if (!key) return { allowed: false, retryAfterSec: 60 };\n" +
      "  const n = (s.counts.get(key) || 0) + 1;\n" +
      "  s.counts.set(key, n);\n" +
      "  return { allowed: n <= opts.limit, retryAfterSec: n <= opts.limit ? 0 : 60 };\n" +
      "}\n" +
      "export const tooManyRequests = () => ({ status: 429, body: { error: 'Too many requests. Try again shortly.' } });",
  ),
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const stub = STUBS[specifier];
    if (stub) return { url: stub, format: "module", shortCircuit: true };
    if (specifier.startsWith("@/")) return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC).href, context);
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith(".") && !/\.[cm]?[jt]sx?$/.test(specifier)) return nextResolve(`${specifier}.ts`, context);
      throw err;
    }
  },
});

const SID = `${"a1".repeat(16)}@signin.vibe.invalid`;
const OWNER = { handle: "maya_rod", email: SID, school_email: "mrod@iu.edu", school_verified: true, password: "right-pass-123" };
const OLDER = { handle: "kai_older", email: "kai@example.com", school_email: "kai@iu.edu", school_verified: true, password: "older-pass-123" };

type Row = { handle: string; email: string; school_email?: string; school_verified?: boolean; password: string };

type World = {
  rows?: Row[];
  checkFails?: boolean;
  linkFails?: boolean;
  /** What generateLink says it made. */
  linkType?: string;
};

function install(world: World = {}) {
  const rows = world.rows ?? [OWNER, OLDER];
  const state = {
    keys: [] as (string | null)[],
    counts: new Map<string, number>(),
    calls: [] as string[],
    checks: [] as Array<Record<string, unknown>>,
    links: [] as Array<{ type: string; email: string }>,
    admin: {
      from: (table: string) => {
        const keep: Array<(r: Row) => boolean> = [];
        const q = {
          select: () => q,
          eq(col: keyof Row, value: unknown) {
            keep.push((r) => r[col] === value);
            return q;
          },
          not(col: keyof Row) {
            keep.push((r) => r[col] !== undefined && r[col] !== null);
            return q;
          },
          limit: async (n: number) => {
            state.calls.push(`read ${table}`);
            return { data: rows.filter((r) => keep.every((k) => k(r))).slice(0, n).map((r) => ({ email: r.email })), error: null };
          },
        };
        return q;
      },
      rpc: async (name: string, args: Record<string, unknown>) => {
        state.calls.push(name);
        if (name !== "username_login_check") return { data: null, error: { code: "PGRST202" } };
        state.checks.push(args);
        if (world.checkFails) return { data: null, error: { code: "57014" } };
        const row = rows.find((r) => r.email === args.p_sign_in);
        return { data: !!row && row.password === args.p_password, error: null };
      },
      auth: {
        signInWithPassword: async () => {
          state.calls.push("password grant");
          return { data: { session: null }, error: { code: "invalid_credentials" } };
        },
        admin: {
          generateLink: async (input: { type: string; email: string }) => {
            state.calls.push("generateLink");
            state.links.push(input);
            if (world.linkFails) return { data: null, error: { code: "unexpected_failure", status: 500 } };
            return {
              data: { properties: { hashed_token: `tok-${input.email}`, verification_type: world.linkType ?? input.type } },
              error: null,
            };
          },
        },
      },
    },
  };
  (globalThis as unknown as { __login: typeof state }).__login = state;
  return state;
}

install();
const routeSpecifier = "../../app/api/auth/username-login/route.ts";
const { POST } = (await import(routeSpecifier)) as {
  POST: (req: Request) => Promise<{ status: number; body: Record<string, unknown> }>;
};

function login(identifier: string, password: string, network = "192.0.2.1", headers: Record<string, string> = {}) {
  return POST(
    new Request("http://localhost:3000/api/auth/username-login", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        host: "localhost:3000",
        "x-forwarded-for": network,
        ...headers,
      },
      body: JSON.stringify({ identifier, password }),
    }),
  );
}

const NO_MATCH = { ok: false, code: "no_match", error: "That didn't match. Check your username and password." };

test("junk tries from many networks never stop the owner signing in", async () => {
  const state = install();
  // 18 made-up usernames from each of 5 networks: each network stays under
  // its own limit, and no account's limit is reached.
  for (let n = 0; n < 5; n += 1) {
    for (let i = 0; i < 18; i += 1) {
      const answer = await login(`nobody_${n}_${i}`, "junk", `198.51.100.${n}`);
      assert.equal(answer.status, 401, `try ${i} from network ${n}`);
    }
  }
  const owner = await login("@Maya_Rod", OWNER.password, "203.0.113.7");
  assert.equal(owner.status, 200, "the owner, with the right password, from a fresh network");
  assert.equal(owner.body.token, `tok-${SID}`);
  // Every limit asked names the network it counts.
  for (const key of state.keys) assert.ok(key && key.includes("|"), `a limit shared by every network: ${key}`);
});

test("a right password answers with a one-time sign-in token, and the server never signs in itself", async () => {
  const state = install();
  const answer = await login("maya_rod", OWNER.password);
  assert.equal(answer.status, 200);
  assert.deepEqual(answer.body, { ok: true, token: `tok-${SID}` });
  assert.deepEqual(state.checks, [{ p_sign_in: SID, p_password: OWNER.password }]);
  assert.deepEqual(state.links, [{ type: "magiclink", email: SID }]);
  assert.deepEqual(state.calls, ["read users", "username_login_check", "generateLink"]);
  assert.ok(!state.calls.includes("password grant"), "the server never asks Auth for a session");
});

test("a confirmed email on an account with a sign-in ID signs in; one on an account that signs in with an email doesn't", async () => {
  let state = install();
  let answer = await login(" MRod@IU.edu ", OWNER.password);
  assert.equal(answer.status, 200);
  assert.equal(answer.body.token, `tok-${SID}`);
  // An older account's school email: that account signs in with its own email.
  state = install();
  answer = await login("kai@iu.edu", OLDER.password);
  assert.deepEqual([answer.status, answer.body], [401, NO_MATCH]);
  assert.deepEqual(state.checks, [{ p_sign_in: null, p_password: OLDER.password }]);
  assert.deepEqual(state.links, []);
  // Its @username does.
  state = install();
  answer = await login("@kai_older", OLDER.password);
  assert.equal(answer.status, 200);
  assert.deepEqual(state.links, [{ type: "magiclink", email: "kai@example.com" }]);
});

test("a wrong password and an account that isn't there get the same answer, and the database checks a password for both", async () => {
  let state = install();
  const wrong = await login("maya_rod", "not-the-password");
  assert.deepEqual([wrong.status, wrong.body], [401, NO_MATCH]);
  assert.deepEqual(state.checks, [{ p_sign_in: SID, p_password: "not-the-password" }]);
  state = install();
  const nobody = await login("nobody_here", "not-the-password");
  assert.deepEqual([nobody.status, nobody.body], [401, NO_MATCH]);
  // No account: the check still runs, and compares with a password nobody knows.
  assert.deepEqual(state.checks, [{ p_sign_in: null, p_password: "not-the-password" }]);
  assert.deepEqual(state.calls, ["read users", "username_login_check"]);
  state = install();
  const unconfirmed = await login("someone@iu.edu", "not-the-password");
  assert.deepEqual([unconfirmed.status, unconfirmed.body], [401, NO_MATCH]);
  assert.deepEqual(state.checks, [{ p_sign_in: null, p_password: "not-the-password" }]);
});

test("each network has its own limit, and each account on each network", async () => {
  let state = install();
  for (let i = 0; i < 20; i += 1) assert.equal((await login(`nobody_${i}`, "junk", "192.0.2.50")).status, 401);
  assert.equal((await login("maya_rod", OWNER.password, "192.0.2.50")).status, 429, "the 21st try from one network");
  assert.equal((await login("maya_rod", OWNER.password, "192.0.2.51")).status, 200, "another network is not counted with it");

  state = install();
  for (let i = 0; i < 8; i += 1) assert.equal((await login("maya_rod", "wrong", "192.0.2.60")).status, 401);
  assert.equal((await login("maya_rod", OWNER.password, "192.0.2.60")).status, 429, "the 9th try for one account on one network");
  assert.equal((await login("maya_rod", OWNER.password, "192.0.2.61")).status, 200, "the owner on their own network still gets in");
  assert.equal(state.checks.length, 9, "a refused try is never checked");
});

test("trouble answers 503 and never hands out a token", async () => {
  let state = install({ checkFails: true });
  let answer = await login("maya_rod", OWNER.password);
  assert.deepEqual([answer.status, answer.body.code], [503, "unavailable"]);
  assert.deepEqual(state.links, []);

  state = install({ linkFails: true });
  answer = await login("maya_rod", OWNER.password);
  assert.deepEqual([answer.status, answer.body.code, answer.body.token], [503, "unavailable", undefined]);

  // A link that would make a new account is never handed out.
  state = install({ linkType: "signup" });
  answer = await login("maya_rod", OWNER.password);
  assert.deepEqual([answer.status, answer.body.code, answer.body.token], [503, "unavailable", undefined]);
  assert.equal(state.calls.includes("password grant"), false);
});

test("what never reaches the database: another site, a missing password, a NUL", async () => {
  const state = install();
  const elsewhere = await login("maya_rod", OWNER.password, "192.0.2.70", { origin: "https://example.com" });
  assert.equal(elsewhere.status, 403);
  assert.deepEqual([(await login("maya_rod", "")).status, (await login("maya_rod", "a\u0000b")).status], [401, 401]);
  assert.deepEqual(state.checks, []);
});

// The browser's half.

type Verify = { token_hash: string; type: string };

async function helper(answer: { status: number; body: unknown }, verifyError: { status?: number } | null = null) {
  const verified: Verify[] = [];
  const sent: Array<{ url: string; body: unknown }> = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: { body: string }) => {
    sent.push({ url, body: JSON.parse(init.body) });
    return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  try {
    const clientPath = "./username-login-client.ts";
    const { signInWithUsername } = (await import(clientPath)) as typeof import("./username-login-client");
    const supabase = {
      auth: {
        verifyOtp: async (input: Verify) => {
          verified.push(input);
          return { data: {}, error: verifyError };
        },
        setSession: async () => {
          throw new Error("the browser never takes a session from the server");
        },
      },
    } as unknown as Parameters<typeof signInWithUsername>[0];
    const result = await signInWithUsername(supabase, "maya_rod", "right-pass-123");
    return { result, verified, sent };
  } finally {
    globalThis.fetch = realFetch;
  }
}

test("the browser trades the one-time token for its own session", async () => {
  const { result, verified, sent } = await helper({ status: 200, body: { ok: true, token: "tok-1" } });
  assert.deepEqual(result, { ok: true });
  assert.deepEqual(verified, [{ token_hash: "tok-1", type: "magiclink" }]);
  assert.deepEqual(sent, [{ url: "/api/auth/username-login", body: { identifier: "maya_rod", password: "right-pass-123" } }]);
});

test("the browser's answers: no match, too many tries, trouble", async () => {
  let got = await helper({ status: 401, body: NO_MATCH });
  assert.deepEqual(got.result, { ok: false, status: 401, error: NO_MATCH.error });
  assert.deepEqual(got.verified, []);
  got = await helper({ status: 429, body: { error: "Too many requests. Try again shortly." } });
  assert.deepEqual(got.result, { ok: false, status: 429, error: "Too many tries. Wait a few minutes, then try again." });
  got = await helper({ status: 503, body: { ok: false, code: "unavailable", error: "Something went wrong. Try again in a minute." } });
  assert.deepEqual(got.result, { ok: false, status: 503, error: "Something went wrong. Try again in a minute." });
  // A 200 without a token is not a sign-in.
  got = await helper({ status: 200, body: { ok: true, access_token: "a", refresh_token: "r" } });
  assert.equal(got.result.ok, false);
  assert.deepEqual(got.verified, []);
  // The token didn't trade: too many from this network, or anything else.
  got = await helper({ status: 200, body: { ok: true, token: "tok-1" } }, { status: 429 });
  assert.deepEqual(got.result, { ok: false, status: 429, error: "Too many tries. Wait a few minutes, then try again." });
  got = await helper({ status: 200, body: { ok: true, token: "tok-1" } }, { status: 403 });
  assert.deepEqual(got.result, { ok: false, status: 0, error: "Something went wrong. Try again in a minute." });
});
