/**
 * POST /api/auth/username-login and its browser helper, run for real against
 * stand-ins for the service client and the limiter:
 *   - the database checks the password (public.username_login_check) and
 *     the server never signs in to Auth itself;
 *   - a right password answers with a one-time sign-in token, never a
 *     session, and the browser trades it with verifyOtp;
 *   - a wrong password and an account that isn't there get the same answer,
 *     and the database compares a password for both, an @username included;
 *   - limits per network, per IPv6 /48 (wrong passwords only), per typed
 *     identifier on a network, per typed identifier from every network
 *     (wrong passwords only, each @username and each email on its own), and
 *     one ceiling on the database's comparisons: junk tries from many
 *     networks never stop the owner signing in, and guesses at one
 *     identifier stay bounded however many networks they come from;
 *   - a device that signed in to an account before, with the password it
 *     has now, skips the per-identifier count and the /48 count for that
 *     account only, and the ceiling counts it but never refuses it; its
 *     cookie names nobody, and a password change ends it;
 *   - 401 no_match (its line set by what was typed), 429 (network or
 *     account) and 503 each say what happened;
 *   - the browser asks up to 2 more times when its token no longer trades.
 * The database side is tested by the migration's own post-check
 * (20261202130000) on a local copy.
 *
 * Run with:
 *   node --test src/lib/auth/username-login.test.ts
 */

import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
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
// A network is named by the request's x-forwarded-for; an IPv6 one's /48 by
// its first three groups.
const STUBS: Record<string, string> = {
  "server-only": dataModule(""),
  "next/server": dataModule(
    "export const NextResponse = { json(body, init) { return { status: (init && init.status) || 200, body, headers: (init && init.headers) || {} }; } };",
  ),
  "@/lib/supabase/service": dataModule(
    "export const createSupabaseServiceClient = () => globalThis.__login.admin;\nexport const isSupabaseServiceConfigured = () => true;",
  ),
  "@/lib/rate-limit": dataModule(
    "export const clientNetworkCode = (req, purpose) => purpose + '|' + (req.headers.get('x-forwarded-for') || 'none');\n" +
      "export const clientWideNetworkCode = (req, purpose) => {\n" +
      "  const ip = req.headers.get('x-forwarded-for') || '';\n" +
      "  return ip.includes(':') ? purpose + '|' + ip.split(':').slice(0, 3).join(':') + '::/48' : null;\n" +
      "};\n" +
      "export async function rateLimit(key, opts) {\n" +
      "  const s = globalThis.__login;\n" +
      "  s.keys.push(key);\n" +
      "  if (!key || s.limiterDown || s.downKeys.has(key)) return { allowed: false, retryAfterSec: 60, reason: 'unavailable' };\n" +
      "  const n = (s.counts.get(key) || 0) + 1;\n" +
      "  s.counts.set(key, n);\n" +
      "  return n <= opts.limit ? { allowed: true, retryAfterSec: 0, reason: null } : { allowed: false, retryAfterSec: 60, reason: 'limited' };\n" +
      "}",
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

// The known-device cookie is signed with a key made from this.
process.env.SCHOOL_EMAIL_VERIFY_SECRET = "made-up-secret-for-the-login-test-0123456789";

const SID = `${"a1".repeat(16)}@signin.vibe.invalid`;
const OWNER_ID = "11111111-1111-4111-8111-111111111111";
const OLDER_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_ID = "33333333-3333-4333-8333-333333333333";
const OWNER = { id: OWNER_ID, handle: "maya_rod", email: SID, school_email: "mrod@iu.edu", school_verified: true, password: "right-pass-123" };
const OLDER = { id: OLDER_ID, handle: "kai_older", email: "kai@example.com", school_email: "kai@iu.edu", school_verified: true, password: "older-pass-123" };

type Row = { id: string; handle: string; email: string; school_email?: string; school_verified?: boolean; password: string };

type World = {
  rows?: Row[];
  checkFails?: boolean;
  linkFails?: boolean;
  /** What generateLink says it made. */
  linkType?: string;
  /** public.known_device_stamp answers with an error. */
  stampFails?: boolean;
  /** The password changes just after the database compares it. */
  passwordChangesDuringCheck?: boolean;
};

/** The stand-in's password stamp: the same for one account and password, as long as nobody changes it. */
const stampOf = (row: Pick<Row, "id" | "password">) =>
  createHash("sha256").update(`${row.id}|${row.password}`).digest("hex").slice(0, 32);

function install(world: World = {}) {
  // Copies, so a password changed in one test stays in that test.
  const rows = (world.rows ?? [OWNER, OLDER]).map((row) => ({ ...row }));
  const stamps = new Map(rows.map((row) => [row.id, stampOf(row)]));
  const state = {
    rows,
    stamps,
    /** A new password: a new scrambled password, so a new stamp (public.known_device_stamp). */
    setPassword(id: string, password: string) {
      const row = rows.find((r) => r.id === id)!;
      row.password = password;
      stamps.set(id, randomBytes(16).toString("hex"));
    },
    stampAsks: [] as Array<unknown>,
    downKeys: new Set<string>(),
    limiterDown: false,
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
            return { data: rows.filter((r) => keep.every((k) => k(r))).slice(0, n).map((r) => ({ id: r.id, email: r.email })), error: null };
          },
        };
        return q;
      },
      rpc: async (name: string, args: Record<string, unknown>) => {
        state.calls.push(name);
        if (name === "rate_limit_refund") {
          const key = String(args.p_key);
          const n = state.counts.get(key) ?? 0;
          if (n > 0) state.counts.set(key, n - 1);
          return { data: null, error: null };
        }
        if (name === "known_device_stamp") {
          state.stampAsks.push(args.p_account);
          if (world.stampFails) return { data: null, error: { code: "PGRST202" } };
          return { data: stamps.get(String(args.p_account)) ?? null, error: null };
        }
        if (name !== "username_login_check") return { data: null, error: { code: "PGRST202" } };
        state.checks.push(args);
        if (world.checkFails) return { data: null, error: { code: "57014" } };
        const row = rows.find((r) => r.email === args.p_sign_in);
        const right = !!row && row.password === args.p_password;
        if (row && world.passwordChangesDuringCheck) state.setPassword(row.id, `${row.password}-changed`);
        return { data: right, error: null };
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
  POST: (req: Request) => Promise<{ status: number; body: Record<string, unknown>; headers: Record<string, string> }>;
};
const deviceSpecifier = "./known-device.ts";
const device = (await import(deviceSpecifier)) as typeof import("./known-device");
const SECRET = process.env.SCHOOL_EMAIL_VERIFY_SECRET;
/** A stamp for an account the stand-in database doesn't hold. */
const MADE_UP_STAMP = "0123456789abcdef0123456789abcdef";
/** The cookie a device holds after signing in to `accountId` while its password was `password`. */
const knownDevice = (accountId: string, password = OWNER.password, issuedAtSec = Math.floor(Date.now() / 1000)) =>
  `vibe_known_device=${device.knownDeviceValue(accountId, issuedAtSec, stampOf({ id: accountId, password }), SECRET)}`;
/** The value of a Set-Cookie line for the known-device cookie. */
const cookieValue = (setCookie: string) => /^vibe_known_device=([^;]+);/.exec(setCookie)?.[1] ?? null;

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

const NO_MATCH_NAME = { ok: false, code: "no_match", error: "That didn't match. Check your username and password." };
const NO_MATCH_EMAIL = { ok: false, code: "no_match", error: "That didn't match. Try your @username, or check your password." };
const FROM_NETWORK = "Too many tries from this network. Wait a few minutes, then try again.";
const FOR_ACCOUNT = "Too many tries for this account. Wait a few minutes, then try again.";
const TRY_AGAIN = "Something went wrong. Try again in a minute.";
const BUSY = "Log-in is busy right now. Try again in a few minutes.";
const TYPED_KEY = /^username-login-id:/;
const COMPARISONS_KEY = "username-login:comparisons";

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
  // Every limit names the network it counts, but two: each typed
  // identifier's own count, and the ceiling on the database's comparisons.
  for (const key of state.keys) {
    assert.ok(key && (key.includes("|") || TYPED_KEY.test(key) || key === COMPARISONS_KEY), `a limit shared by every network: ${key}`);
  }
});

test("a right password answers with a one-time sign-in token, and the server never signs in itself", async () => {
  const state = install();
  const answer = await login("maya_rod", OWNER.password);
  assert.equal(answer.status, 200);
  assert.deepEqual(answer.body, { ok: true, token: `tok-${SID}` });
  assert.deepEqual(state.checks, [{ p_sign_in: SID, p_password: OWNER.password }]);
  assert.deepEqual(state.links, [{ type: "magiclink", email: SID }]);
  // The password stamp is read before the comparison.
  assert.deepEqual(state.calls, ["read users", "known_device_stamp", "username_login_check", "rate_limit_refund", "generateLink"]);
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
  assert.deepEqual([answer.status, answer.body], [401, NO_MATCH_EMAIL]);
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
  assert.deepEqual([wrong.status, wrong.body], [401, NO_MATCH_NAME]);
  assert.deepEqual(state.checks, [{ p_sign_in: SID, p_password: "not-the-password" }]);
  state = install();
  const nobody = await login("nobody_here", "not-the-password");
  assert.deepEqual([nobody.status, nobody.body], [401, NO_MATCH_NAME]);
  // No account: the check still runs, and compares with a password nobody
  // knows. The stamp is asked too, for nobody, so both take as long.
  assert.deepEqual(state.checks, [{ p_sign_in: null, p_password: "not-the-password" }]);
  assert.deepEqual(state.calls, ["read users", "known_device_stamp", "username_login_check"]);
  assert.deepEqual(state.stampAsks, [null]);
  state = install();
  const unconfirmed = await login("someone@iu.edu", "not-the-password");
  assert.deepEqual([unconfirmed.status, unconfirmed.body], [401, NO_MATCH_EMAIL]);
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

test("one IPv6 /48 gets 100 wrong passwords, however many /64s inside it they come from, and right ones aren't counted", async () => {
  let state = install();
  // 101 people, each on their own /64 in one /48, each right once: all in.
  const rows = Array.from({ length: 101 }, (_, i) => ({
    id: `44444444-4444-4444-8444-${String(i).padStart(12, "0")}`,
    handle: `person_${i}`,
    email: `${String(i).padStart(32, "0")}@signin.vibe.invalid`,
    password: `pass-${i}-123`,
  }));
  state = install({ rows: [OWNER, ...rows] });
  for (const [i, row] of rows.entries()) {
    assert.equal((await login(row.handle, row.password, `2001:db8:77:${(i + 1).toString(16)}::1`)).status, 200, `person ${i + 1}`);
  }
  assert.deepEqual([...state.counts.entries()].filter(([key]) => key.includes("::/48")).map(([, n]) => n), [0]);
  // 60 /64s in one /48, 2 wrong tries each: each /64 stays far under its own 20.
  state = install();
  const answers: number[] = [];
  for (let n = 0; n < 60; n += 1) {
    for (let i = 0; i < 2; i += 1) {
      answers.push((await login(`nobody_${n}_${i}`, "junk", `2001:db8:42:${n.toString(16)}::${i + 1}`)).status);
    }
  }
  assert.deepEqual([answers.filter((a) => a === 401).length, answers.filter((a) => a === 429).length], [100, 20]);
  assert.equal(state.checks.length, 100, "a refused try is never checked");
  const before = new Set(state.counts.keys());
  const refusedTry = await login("maya_rod", OWNER.password, "2001:db8:42:ff::1");
  assert.deepEqual([refusedTry.status, refusedTry.body.code, refusedTry.body.error], [429, "too_many_network", FROM_NETWORK]);
  // That refused try is not held against what was typed.
  const typedKeys = [...state.counts.keys()].filter((key) => TYPED_KEY.test(key) && !before.has(key));
  assert.deepEqual(typedKeys.map((key) => state.counts.get(key)), [0]);
  // Another /48, and IPv4, are not counted with it.
  assert.equal((await login("maya_rod", OWNER.password, "2001:db8:43::1")).status, 200);
  assert.equal((await login("maya_rod", OWNER.password, "203.0.113.9")).status, 200);
});

test("wrong passwords count against what was typed, from every network; an @username and each email have their own count", async () => {
  let state = install();
  // The owner, right every time, from 40 networks: never counted.
  for (let n = 0; n < 40; n += 1) {
    assert.equal((await login(n % 2 ? "maya_rod" : "mrod@iu.edu", OWNER.password, `198.51.100.${n}`)).status, 200);
  }
  // 30 wrong guesses at the @username, one from each of 30 networks.
  state = install();
  for (let n = 0; n < 30; n += 1) {
    assert.equal((await login(n % 2 ? "@maya_rod" : "Maya_Rod", `guess-${n}`, `192.0.2.${n}`)).status, 401, `guess ${n}`);
  }
  const next = await login("maya_rod", "guess-30", "192.0.2.200");
  assert.deepEqual([next.status, next.body.code, next.body.error], [429, "too_many_account", FOR_ACCOUNT]);
  assert.equal(next.headers["retry-after"], "60");
  const ownerNewDevice = await login("@maya_rod", OWNER.password, "192.0.2.201");
  assert.deepEqual([ownerNewDevice.status, ownerNewDevice.body.code], [429, "too_many_account"], "a new device waits until the window ends");
  assert.equal(state.checks.length, 30, "only 30 guesses reached the database");
  // Its confirmed email has its own count, so the answer for it is the
  // same as for any other email: nothing says the two belong together.
  const email = await login("mrod@iu.edu", OWNER.password, "192.0.2.202");
  assert.equal(email.status, 200);
  const otherEmail = await login("someone@iu.edu", "anything-123", "192.0.2.203");
  assert.deepEqual([otherEmail.status, otherEmail.body], [401, NO_MATCH_EMAIL]);
  const wrongEmail = await login("mrod@iu.edu", "anything-123", "192.0.2.204");
  assert.deepEqual([wrongEmail.status, wrongEmail.body], [401, NO_MATCH_EMAIL]);
  // Another account is not slowed down.
  assert.equal((await login("kai_older", OLDER.password, "192.0.2.205")).status, 200);
  // And the other way: a spent email changes nothing for any @username.
  state = install();
  for (let n = 0; n < 31; n += 1) await login("mrod@iu.edu", `guess-${n}`, `192.0.2.${n}`);
  assert.equal((await login("mrod@iu.edu", "guess-x", "192.0.2.210")).body.code, "too_many_account");
  assert.deepEqual([(await login("maya_rod", "anything-123", "192.0.2.211")).body.code, (await login("kai_older", "anything-123", "192.0.2.212")).body.code], ["no_match", "no_match"]);
  assert.equal((await login("maya_rod", OWNER.password, "192.0.2.213")).status, 200);
  // The count is keyed on what was typed, and nothing else.
  for (const key of state.keys) if (key && TYPED_KEY.test(key)) assert.match(key, /^username-login-id:[0-9a-fu]+$/);
  // An @username nobody has is counted the same way, so the two answer alike.
  state = install();
  for (let n = 0; n < 30; n += 1) assert.equal((await login("nobody_here", `guess-${n}`, `192.0.2.${n}`)).status, 401);
  assert.equal((await login("nobody_here", "guess-30", "192.0.2.200")).body.code, "too_many_account");
});

test("a device that signed in before gets in while its @username's count is spent; other accounts see no change", async () => {
  let state = install();
  // A right password sets the cookie: httpOnly, Secure, Lax, 90 days.
  const first = await login("maya_rod", OWNER.password, "203.0.113.20");
  assert.equal(first.status, 200);
  const setCookie = first.headers["set-cookie"];
  assert.match(setCookie, /^vibe_known_device=[^;]+; Path=\/api\/auth\/username-login; Max-Age=7776000; HttpOnly; Secure; SameSite=Lax$/);
  const value = setCookie.split(";")[0];
  assert.equal(device.knownDeviceMatches(cookieValue(setCookie), OWNER_ID, stampOf(OWNER), SECRET), true);
  // A wrong password sets nothing.
  assert.equal((await login("maya_rod", "wrong", "203.0.113.21")).headers["set-cookie"], undefined);

  // Someone spends the @username's count from 30 networks.
  state = install();
  for (let n = 0; n < 31; n += 1) await login("maya_rod", `guess-${n}`, `192.0.2.${n}`);
  const checksBefore = state.checks.length;
  // The owner's device that signed in before: in, by @username and by email.
  const owner = await login("maya_rod", OWNER.password, "203.0.113.22", { cookie: value });
  assert.equal(owner.status, 200);
  assert.equal((await login("mrod@iu.edu", OWNER.password, "203.0.113.23", { cookie: `other=1; ${value}` })).status, 200);
  assert.equal(state.checks.length, checksBefore + 2);
  // A new device waits.
  assert.equal((await login("maya_rod", OWNER.password, "203.0.113.24")).body.code, "too_many_account");
  // The cookie skips nothing for another account, nor for an identifier
  // that finds no account: the answers are what they are without it.
  for (let n = 0; n < 31; n += 1) await login("kai_older", `guess-${n}`, `198.51.100.${n}`);
  for (const cookie of [value, knownDevice(OTHER_ID)]) {
    assert.equal((await login("kai_older", OLDER.password, "203.0.113.25", { cookie })).body.code, "too_many_account");
    assert.deepEqual((await login("nobody_here", "x-123", "203.0.113.26", { cookie })).body, NO_MATCH_NAME);
  }
  // The networks still count for a known device: 8 tries on one network, then no.
  state = install();
  for (let i = 0; i < 8; i += 1) assert.equal((await login("maya_rod", "wrong", "192.0.2.90", { cookie: value })).status, 401);
  assert.equal((await login("maya_rod", OWNER.password, "192.0.2.90", { cookie: value })).body.code, "too_many_network");
  // Nothing was counted against what was typed; each comparison was counted on the ceiling.
  assert.ok(![...state.counts.keys()].some((key) => TYPED_KEY.test(key)));
  assert.equal(state.counts.get(COMPARISONS_KEY), 8);
});

test("a known device has its own 10 wrong passwords, shared by every copy of its cookie; then it counts like a new one", async () => {
  let state = install();
  const cookie = knownDevice(OWNER_ID);
  // 10 wrong passwords from 10 networks with one cookie: compared, and not
  // counted against what was typed.
  for (let n = 0; n < 10; n += 1) assert.equal((await login("maya_rod", `guess-${n}`, `198.18.60.${n}`, { cookie })).status, 401);
  assert.ok(![...state.counts.keys()].some((key) => TYPED_KEY.test(key)));
  // The 11th, from yet another network: the device now counts like a new one.
  assert.equal((await login("maya_rod", "guess-10", "198.18.60.10", { cookie })).status, 401);
  assert.deepEqual([...state.counts.entries()].filter(([key]) => TYPED_KEY.test(key)).map(([, n]) => n), [1]);
  // With the typed count spent too, the right password from that cookie waits.
  for (let n = 0; n < 30; n += 1) await login("maya_rod", `junk-${n}`, `192.0.2.${n}`);
  assert.equal((await login("maya_rod", OWNER.password, "198.18.60.20", { cookie })).body.code, "too_many_account");
  // A right password gives its device count back: after 9 wrong and 1 right, the device is still known.
  state = install();
  for (let n = 0; n < 9; n += 1) await login("maya_rod", `guess-${n}`, `198.18.61.${n}`, { cookie });
  assert.equal((await login("maya_rod", OWNER.password, "198.18.61.9", { cookie })).status, 200);
  for (let n = 0; n < 31; n += 1) await login("maya_rod", `junk-${n}`, `192.0.2.${n}`);
  assert.equal((await login("maya_rod", OWNER.password, "198.18.61.10", { cookie })).status, 200);
});

test("the known-device cookie names nobody: only when it was issued, and a signature", async () => {
  install();
  const value = cookieValue((await login("@Maya_Rod", OWNER.password, "203.0.113.27")).headers["set-cookie"])!;
  assert.match(value, /^[0-9]{10}\.[A-Za-z0-9_-]{43}$/);
  const signature = Buffer.from(value.split(".")[1], "base64url").toString("hex");
  for (const part of [OWNER_ID, OWNER_ID.replace(/-/g, ""), OWNER.handle, SID, OWNER.school_email, stampOf(OWNER)]) {
    assert.ok(!value.toLowerCase().includes(part.toLowerCase()) && !signature.includes(part.replace(/-/g, "")), `the cookie holds ${part}`);
  }
  // Two accounts, the same second: two values of the same shape, each good only for its own account.
  const now = Math.floor(Date.now() / 1000);
  const maya = device.knownDeviceValue(OWNER_ID, now, stampOf(OWNER), SECRET)!;
  const kai = device.knownDeviceValue(OLDER_ID, now, stampOf(OLDER), SECRET)!;
  assert.equal(maya.split(".")[0], kai.split(".")[0]);
  assert.notEqual(maya, kai);
  assert.equal(device.knownDeviceMatches(maya, OLDER_ID, stampOf(OLDER), SECRET), false);
});

test("after a password change, a cookie from before it gives nothing: that device counts like a new one", async () => {
  const state = install();
  // Device O signs in with the old password and keeps its cookie.
  const old = await login("maya_rod", OWNER.password, "203.0.113.70");
  const oldCookie = `vibe_known_device=${cookieValue(old.headers["set-cookie"])}`;
  state.setPassword(OWNER_ID, "new-pass-456");
  assert.deepEqual((await login("maya_rod", OWNER.password, "203.0.113.71", { cookie: oldCookie })).body, NO_MATCH_NAME);
  // 64 wrong tries from 8 networks with the old cookie: counted against
  // what was typed, and refused after 30 in all, as from any device.
  const checksBefore = state.checks.length;
  const codes: unknown[] = [];
  for (let n = 1; n <= 8; n += 1) {
    for (let i = 0; i < 8; i += 1) codes.push((await login("maya_rod", `guess-${n}-${i}`, `198.18.50.${n}`, { cookie: oldCookie })).body.code);
  }
  assert.deepEqual([codes.filter((c) => c === "no_match").length, codes.filter((c) => c === "too_many_account").length], [29, 35]);
  assert.equal(state.checks.length, checksBefore + 29);
  // The new password, with the old cookie, waits like a new device.
  const newPassword = await login("maya_rod", "new-pass-456", "198.18.50.91", { cookie: oldCookie });
  assert.deepEqual([newPassword.status, newPassword.body.code], [429, "too_many_account"]);
  // The window ends. Signing in with the new password gives that device a
  // cookie that works again, and the old one still gives nothing.
  state.counts.clear();
  const fresh = await login("maya_rod", "new-pass-456", "203.0.113.72", { cookie: oldCookie });
  assert.equal(fresh.status, 200);
  const freshCookie = `vibe_known_device=${cookieValue(fresh.headers["set-cookie"])}`;
  for (let n = 0; n < 31; n += 1) await login("maya_rod", `guess-${n}`, `192.0.2.${n}`);
  assert.equal((await login("maya_rod", "new-pass-456", "203.0.113.73", { cookie: freshCookie })).status, 200);
  assert.equal((await login("maya_rod", "new-pass-456", "203.0.113.74", { cookie: oldCookie })).body.code, "too_many_account");
  // The same password set again is a change too.
  state.setPassword(OWNER_ID, "new-pass-456");
  assert.equal((await login("maya_rod", "new-pass-456", "203.0.113.75", { cookie: freshCookie })).body.code, "too_many_account");
});

test("the cookie is signed over the stamp read before the comparison, so a password change during it leaves the cookie stale", async () => {
  const state = install({ passwordChangesDuringCheck: true });
  const answer = await login("maya_rod", OWNER.password, "203.0.113.76");
  assert.equal(answer.status, 200);
  const value = cookieValue(answer.headers["set-cookie"]);
  assert.equal(device.knownDeviceMatches(value, OWNER_ID, stampOf(OWNER), SECRET), true, "signed over the stamp from before the change");
  assert.equal(device.knownDeviceMatches(value, OWNER_ID, state.stamps.get(OWNER_ID), SECRET), false, "so it is no good after it");
  assert.deepEqual(state.stampAsks, [OWNER_ID], "one stamp per try");
});

test("when the stamp can't be read, there is no exemption and no cookie, and the right password still signs in", async (t) => {
  t.mock.method(console, "error", () => {});
  const state = install({ stampFails: true });
  for (let n = 0; n < 31; n += 1) await login("maya_rod", `guess-${n}`, `192.0.2.${n}`);
  assert.equal((await login("maya_rod", OWNER.password, "203.0.113.77", { cookie: knownDevice(OWNER_ID) })).body.code, "too_many_account");
  state.counts.clear();
  const answer = await login("maya_rod", OWNER.password, "203.0.113.78");
  assert.equal(answer.status, 200);
  assert.equal(answer.headers["set-cookie"], undefined);
});

test("a known device skips its IPv6 /48's count; its own network's limits still apply", async () => {
  const state = install();
  const cookie = knownDevice(OWNER_ID);
  // A stranger makes 100 junk tries from 5 /64s in one /48.
  for (let i = 0; i < 100; i += 1) {
    assert.equal((await login(`nobody_wk_${i}`, "junk-123", `2001:db8:aa:${(0x100 + (i % 5)).toString(16)}::9`)).status, 401);
  }
  // A new device there, right password: waits.
  const fresh = await login("maya_rod", OWNER.password, "2001:db8:aa:2::1");
  assert.deepEqual([fresh.status, fresh.body.code], [429, "too_many_network"]);
  // The owner's known device on another /64 there: in, and not counted on the /48.
  const wideKey = [...state.counts.keys()].find((key) => key.includes("::/48"))!;
  const wideBefore = state.counts.get(wideKey);
  assert.equal((await login("maya_rod", OWNER.password, "2001:db8:aa:3::1", { cookie })).status, 200);
  assert.equal(state.counts.get(wideKey), wideBefore);
  // Its own /64 still counts what was typed there: 8 tries, then no.
  for (let i = 0; i < 7; i += 1) assert.equal((await login("maya_rod", "wrong", "2001:db8:aa:3::1", { cookie })).status, 401);
  assert.equal((await login("maya_rod", OWNER.password, "2001:db8:aa:3::1", { cookie })).body.code, "too_many_network");
  assert.equal(state.counts.get(wideKey), wideBefore);
  // And every try from its /64 counts there: after 20 in all, no more,
  // whatever was typed. Another /64 in the /48 is still fine.
  for (let i = 0; i < 11; i += 1) await login(`nobody_own_${i}`, "junk-123", "2001:db8:aa:3::1", { cookie });
  assert.equal((await login("mrod@iu.edu", OWNER.password, "2001:db8:aa:3::1", { cookie })).body.code, "too_many_network");
  assert.equal((await login("mrod@iu.edu", OWNER.password, "2001:db8:aa:4::1", { cookie })).status, 200);
});

test("one cookie per browser: a later sign-in to another account there replaces it", async () => {
  install();
  const first = (await login("maya_rod", OWNER.password, "203.0.113.80")).headers["set-cookie"];
  const second = (await login("kai_older", OLDER.password, "203.0.113.80")).headers["set-cookie"];
  // The same name and path, so a browser keeps only the second.
  const nameAndPath = (line: string) => [line.split("=")[0], /; Path=([^;]+)/.exec(line)?.[1]];
  assert.deepEqual(nameAndPath(first), nameAndPath(second));
  assert.equal(/Domain=/i.test(first) || /Domain=/i.test(second), false);
  assert.equal(device.knownDeviceMatches(cookieValue(second), OLDER_ID, stampOf(OLDER), SECRET), true);
  assert.equal(device.knownDeviceMatches(cookieValue(second), OWNER_ID, stampOf(OWNER), SECRET), false);
});

test("the cookie's name, life and path, as the Privacy Policy gives them", () => {
  assert.equal(device.KNOWN_DEVICE_COOKIE, "vibe_known_device");
  assert.equal(device.KNOWN_DEVICE_MAX_AGE_SEC, 90 * 24 * 60 * 60);
  assert.equal(device.KNOWN_DEVICE_PATH, "/api/auth/username-login");
  assert.equal(
    device.knownDeviceSetCookie("v"),
    "vibe_known_device=v; Path=/api/auth/username-login; Max-Age=7776000; HttpOnly; Secure; SameSite=Lax",
  );
});

test("the known-device cookie: signed over the account, the time and the password stamp; 90 days; nothing without the secret", () => {
  const now = 1_800_000_000;
  const stamp = stampOf(OWNER);
  const value = device.knownDeviceValue(OWNER_ID, now, stamp, SECRET)!;
  const holds = (v: string | null, id: string = OWNER_ID, s: string | null = stamp, secret = SECRET, at = now) =>
    device.knownDeviceMatches(v, id, s, secret, at);
  assert.equal(holds(value), true);
  assert.equal(holds(value, OWNER_ID.toUpperCase()), true);
  assert.equal(holds(value, OWNER_ID, stamp, SECRET, now + 90 * 86_400 - 1), true);
  assert.equal(holds(value, OWNER_ID, stamp, SECRET, now + 90 * 86_400), false, "90 days old");
  assert.equal(holds(value, OWNER_ID, stamp, SECRET, now - 299), true, "a little ahead is fine");
  assert.equal(holds(value, OWNER_ID, stamp, SECRET, now - 3600), false, "issued in the future");
  assert.equal(holds(value, OTHER_ID), false, "another account");
  assert.equal(holds(value, OWNER_ID, MADE_UP_STAMP), false, "another password");
  assert.equal(holds(value, OWNER_ID, null), false, "no stamp");
  assert.equal(holds(value, OWNER_ID, stamp, "another-secret-0123456789abcdef"), false);
  const [issued, sig] = value.split(".");
  assert.equal(holds(`${now - 60}.${sig}`), false, "another time");
  assert.equal(holds(`${issued}.${sig.slice(0, -2)}`), false);
  assert.equal(holds(`${OWNER_ID}.${issued}.${sig}`), false, "the old shape, with the id in it");
  assert.equal(holds(""), false);
  assert.equal(holds(null), false);
  // Not the plain HMAC of the secret: the key is made for this purpose.
  assert.notEqual(sig, createHmac("sha256", SECRET!).update(`${OWNER_ID}|${issued}|${stamp}`).digest("base64url"));
  // No secret, or no stamp: no value, and no value holds.
  assert.equal(device.knownDeviceValue(OWNER_ID, now, stamp, undefined), null);
  assert.equal(device.knownDeviceValue(OWNER_ID, now, stamp, "short"), null);
  assert.equal(device.knownDeviceValue(OWNER_ID, now, null, SECRET), null);
  assert.equal(device.knownDeviceValue(OWNER_ID, now, "not-a-stamp", SECRET), null);
  assert.equal(device.knownDeviceMatches(value, OWNER_ID, stamp, undefined, now), false);
});

test("with no secret, a right password sets no cookie, and a cookie gives no exemption", async () => {
  const saved = process.env.SCHOOL_EMAIL_VERIFY_SECRET;
  const cookie = knownDevice(OWNER_ID);
  try {
    delete process.env.SCHOOL_EMAIL_VERIFY_SECRET;
    const state = install();
    const answer = await login("maya_rod", OWNER.password, "203.0.113.30");
    assert.equal(answer.status, 200);
    assert.equal(answer.headers["set-cookie"], undefined);
    for (let n = 0; n < 31; n += 1) await login("maya_rod", `guess-${n}`, `192.0.2.${n}`);
    assert.equal((await login("maya_rod", OWNER.password, "203.0.113.31", { cookie })).body.code, "too_many_account");
    assert.ok(state.keys.some((key) => key !== null && TYPED_KEY.test(key)));
    assert.deepEqual(state.stampAsks, [], "no stamp is asked for");
  } finally {
    process.env.SCHOOL_EMAIL_VERIFY_SECRET = saved;
  }
});

test("the database's comparisons have one ceiling for everyone; it counts a known device and never refuses it", async () => {
  const state = install();
  // Tries refused before the database don't count: 21 from one network.
  for (let i = 0; i < 21; i += 1) await login(`early_${i}`, "junk", "192.0.2.99");
  assert.equal(state.counts.get(COMPARISONS_KEY), 20, "the 21st, refused by its network's limit, was not counted");
  // 2,980 more comparisons from 149 more networks reach the ceiling of 3,000.
  for (let n = 0; n < 149; n += 1) {
    for (let i = 0; i < 20; i += 1) assert.equal((await login(`junk_${n}_${i}`, "junk", `10.0.${n}.1`)).status, 401);
  }
  assert.equal(state.checks.length, 3000);
  const before = new Map(state.counts);
  const over = await login("maya_rod", OWNER.password, "203.0.113.50");
  assert.deepEqual([over.status, over.body.code, over.body.error], [503, "busy", BUSY]);
  assert.equal(over.headers["retry-after"], "60");
  assert.equal(state.checks.length, 3000, "over the ceiling, nothing is compared");
  // That try is given back to what was typed: it was never checked.
  const typedKeys = [...state.counts.keys()].filter((key) => TYPED_KEY.test(key) && !before.has(key));
  assert.deepEqual(typedKeys.map((key) => state.counts.get(key)), [0]);
  // The owner's device that signed in before: in, and counted.
  const ceilingBefore = state.counts.get(COMPARISONS_KEY)!;
  const known = await login("maya_rod", OWNER.password, "203.0.113.51", { cookie: knownDevice(OWNER_ID) });
  assert.equal(known.status, 200);
  assert.equal(state.checks.length, 3001);
  assert.equal(state.counts.get(COMPARISONS_KEY), ceilingBefore + 1);
  // A cookie for another account changes nothing here.
  const other = await login("maya_rod", OWNER.password, "203.0.113.52", { cookie: knownDevice(OTHER_ID) });
  assert.deepEqual([other.status, other.body.code], [503, "busy"]);
  // The ceiling can't count: a new device is told busy, a known device gets in.
  state.counts.clear();
  state.downKeys.add(COMPARISONS_KEY);
  assert.deepEqual((await login("maya_rod", OWNER.password, "203.0.113.53")).body.code, "busy");
  assert.equal((await login("maya_rod", OWNER.password, "203.0.113.54", { cookie: knownDevice(OWNER_ID) })).status, 200);
});

test("the migration makes the stamp the server asks for: service role only, guarded, and in the rollback", () => {
  const sql = readFileSync(new URL("../supabase/migrations/20261202130000_username_login_check.sql", SRC), "utf8");
  assert.match(sql, /create or replace function public\.known_device_stamp\(p_account uuid\)\s+returns text/);
  assert.match(sql, /revoke all on function public\.known_device_stamp\(uuid\) from public;/);
  assert.match(sql, /grant execute on function public\.known_device_stamp\(uuid\) to anon, authenticated, service_role;/);
  assert.match(sql, /md5\(pg_get_functiondef\(stp\)\) is distinct from '[0-9a-f]{32}'/);
  assert.match(sql, /^-- {3}drop function public\.known_device_stamp\(uuid\);$/m);
  const fn = sql.slice(sql.indexOf("create or replace function public.known_device_stamp"));
  const body = fn.slice(0, fn.indexOf("$$;"));
  assert.match(body, /if current_setting\('role', true\) in \('anon', 'authenticated'\) then\s+raise exception 'not allowed'/);
  // It answers a stamp of the scrambled password, never the scrambled password.
  assert.deepEqual(body.match(/return [^;]+;/g), [
    "return null;",
    "return left(encode(sha256(convert_to('vibe-known-device-stamp-v1|' || v_hash, 'UTF8')), 'hex'), 32);",
  ]);
});

test("the 'didn't match' line depends only on what was typed", async () => {
  install();
  const cases: Array<[string, typeof NO_MATCH_NAME]> = [
    ["maya_rod", NO_MATCH_NAME],
    ["@maya_rod", NO_MATCH_NAME],
    ["nobody_here", NO_MATCH_NAME],
    ["mrod@iu.edu", NO_MATCH_EMAIL],
    ["kai@iu.edu", NO_MATCH_EMAIL],
    ["nobody@example.com", NO_MATCH_EMAIL],
  ];
  for (const [i, [typed, line]] of cases.entries()) {
    assert.deepEqual((await login(typed, "wrong-123", `198.18.0.${i}`)).body, line, typed);
  }
  assert.deepEqual((await login("maya_rod", "", "198.18.1.1")).body, NO_MATCH_NAME);
  assert.deepEqual((await login("x@iu.edu", "", "198.18.1.2")).body, NO_MATCH_EMAIL);
});

test("a limiter that can't count answers 503, never 'too many tries'", async () => {
  const state = install();
  state.limiterDown = true;
  const answer = await login("maya_rod", OWNER.password);
  assert.deepEqual([answer.status, answer.body.code, answer.body.error], [503, "unavailable", TRY_AGAIN]);
  assert.deepEqual(state.checks, []);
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

test("applying the migration prints every setting that could write the password to a log", () => {
  const sql = readFileSync(new URL("../supabase/migrations/20261202130000_username_login_check.sql", SRC), "utf8");
  const notices = sql.slice(sql.indexOf("-- What the database logs."), sql.lastIndexOf("notify pgrst"));
  for (const setting of [
    "log_min_duration_statement",
    "log_parameter_max_length_on_error",
    "pgaudit.log",
    "auto_explain.log_min_duration",
    "auto_explain.log_parameter_max_length",
  ]) {
    assert.ok(notices.includes(`current_setting('${setting}', true)`), `the NOTICE prints ${setting}`);
  }
  // The statement_timeout each API role runs under, from pg_db_role_setting.
  for (const role of ["authenticator", "service_role"]) {
    assert.match(notices, new RegExp(`from pg_db_role_setting s, unnest\\(s\\.setconfig\\) c\\s+where s\\.setrole = to_regrole\\('${role}'\\)[^;]*statement_timeout=`));
  }
  assert.match(notices, /statement_timeout for authenticator %, for service_role %/);
});

// The browser's half.

type Verify = { token_hash: string; type: string };
type Answer = { status: number; body: unknown };
type VerifyError = { status?: number; code?: string } | null;

/** The helper against a server that answers `answers` in turn, and verifyOtp `verifyErrors` in turn (each list's last one repeats). */
async function helper(answers: Answer | Answer[], verifyErrors: VerifyError | VerifyError[] = null, identifier = "maya_rod") {
  const waits: number[] = [];
  const queue = Array.isArray(answers) ? [...answers] : [answers];
  const errors = Array.isArray(verifyErrors) ? [...verifyErrors] : [verifyErrors];
  const verified: Verify[] = [];
  const sent: Array<{ url: string; body: unknown }> = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: { body: string }) => {
    sent.push({ url, body: JSON.parse(init.body) });
    const answer = queue.length > 1 ? queue.shift()! : queue[0];
    return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  try {
    const clientPath = "./username-login-client.ts";
    const { signInWithUsername } = (await import(clientPath)) as typeof import("./username-login-client");
    const supabase = {
      auth: {
        verifyOtp: async (input: Verify) => {
          verified.push(input);
          return { data: {}, error: errors.length > 1 ? errors.shift()! : errors[0] };
        },
        setSession: async () => {
          throw new Error("the browser never takes a session from the server");
        },
      },
    } as unknown as Parameters<typeof signInWithUsername>[0];
    const result = await signInWithUsername(supabase, identifier, "right-pass-123", async (ms) => {
      waits.push(ms);
    });
    return { result, verified, sent, waits };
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

test("the browser's busy line comes from the server", async () => {
  const got = await helper({ status: 503, body: { ok: false, code: "busy", error: BUSY } });
  assert.deepEqual(got.result, { ok: false, status: 503, error: BUSY });
  assert.equal(got.sent.length, 1);
});

test("the browser's answers: no match, too many tries (network or account), trouble", async () => {
  let got = await helper({ status: 401, body: NO_MATCH_NAME });
  assert.deepEqual(got.result, { ok: false, status: 401, error: NO_MATCH_NAME.error });
  // The line comes from what was typed, whatever the server's words.
  got = await helper({ status: 401, body: NO_MATCH_EMAIL });
  assert.deepEqual(got.result, { ok: false, status: 401, error: NO_MATCH_NAME.error });
  got = await helper({ status: 401, body: NO_MATCH_NAME }, null, "mrod@iu.edu");
  assert.deepEqual(got.result, { ok: false, status: 401, error: NO_MATCH_EMAIL.error });
  assert.deepEqual(got.verified, []);
  got = await helper({ status: 429, body: { ok: false, code: "too_many_network", error: FROM_NETWORK } });
  assert.deepEqual(got.result, { ok: false, status: 429, error: FROM_NETWORK });
  got = await helper({ status: 429, body: { error: "Too many requests. Try again shortly." } });
  assert.deepEqual(got.result, { ok: false, status: 429, error: FROM_NETWORK });
  got = await helper({ status: 429, body: { ok: false, code: "too_many_account", error: FOR_ACCOUNT } });
  assert.deepEqual(got.result, { ok: false, status: 429, error: FOR_ACCOUNT });
  got = await helper({ status: 503, body: { ok: false, code: "unavailable", error: TRY_AGAIN } });
  assert.deepEqual(got.result, { ok: false, status: 503, error: TRY_AGAIN });
  // A 200 without a token is not a sign-in.
  got = await helper({ status: 200, body: { ok: true, access_token: "a", refresh_token: "r" } });
  assert.equal(got.result.ok, false);
  assert.deepEqual(got.verified, []);
  // The token didn't trade, for a reason another ask wouldn't fix.
  got = await helper({ status: 200, body: { ok: true, token: "tok-1" } }, { status: 429, code: "over_request_rate_limit" });
  assert.deepEqual(got.result, { ok: false, status: 429, error: FROM_NETWORK });
  assert.equal(got.sent.length, 1);
  got = await helper({ status: 200, body: { ok: true, token: "tok-1" } }, { status: 500, code: "unexpected_failure" });
  assert.deepEqual(got.result, { ok: false, status: 0, error: TRY_AGAIN });
  assert.equal(got.sent.length, 1);
});

test("a token another sign-in replaced: the browser waits a moment and asks again, up to 2 more times", async () => {
  const fresh = [
    { status: 200, body: { ok: true, token: "tok-1" } },
    { status: 200, body: { ok: true, token: "tok-2" } },
    { status: 200, body: { ok: true, token: "tok-3" } },
  ];
  let got = await helper(fresh, [{ status: 403, code: "otp_expired" }, null]);
  assert.deepEqual(got.result, { ok: true });
  assert.deepEqual(got.verified.map((v) => v.token_hash), ["tok-1", "tok-2"]);
  assert.equal(got.sent.length, 2);
  assert.equal(got.waits.length, 1);
  // Stale twice: the third token trades.
  got = await helper(fresh, [{ status: 403, code: "otp_expired" }, { status: 403, code: "otp_expired" }, null]);
  assert.deepEqual(got.result, { ok: true });
  assert.deepEqual(got.verified.map((v) => v.token_hash), ["tok-1", "tok-2", "tok-3"]);
  // Each wait is 100 to 400 ms.
  assert.equal(got.waits.length, 2);
  for (const ms of got.waits) assert.ok(ms >= 100 && ms <= 400, `waited ${ms} ms`);
  // An older server's answer with no code reads the same.
  got = await helper(fresh, [{ status: 403 }, null]);
  assert.deepEqual(got.result, { ok: true });

  // Stale every time: 3 asks in all, then "try again".
  got = await helper(fresh, { status: 403, code: "otp_expired" });
  assert.deepEqual(got.result, { ok: false, status: 0, error: TRY_AGAIN });
  assert.equal(got.sent.length, 3, "asked 2 more times, not again and again");
  // A later ask refused: its own line.
  got = await helper(
    [fresh[0], { status: 429, body: { ok: false, code: "too_many_account", error: FOR_ACCOUNT } }],
    { status: 403, code: "otp_expired" },
  );
  assert.deepEqual(got.result, { ok: false, status: 429, error: FOR_ACCOUNT });
  got = await helper([fresh[0], { status: 401, body: NO_MATCH_NAME }], { status: 403, code: "otp_expired" });
  assert.deepEqual(got.result, { ok: false, status: 401, error: NO_MATCH_NAME.error });
});

test("the wait before asking again is 100 to 400 ms", async () => {
  const { pauseBeforeAskingAgain } = (await import("./username-login-client.ts" as string)) as typeof import("./username-login-client");
  assert.equal(pauseBeforeAskingAgain(() => 0), 100);
  assert.equal(pauseBeforeAskingAgain(() => 0.5), 250);
  assert.equal(pauseBeforeAskingAgain(() => 0.9999999), 400);
  assert.equal(pauseBeforeAskingAgain(() => 1), 400);
});
