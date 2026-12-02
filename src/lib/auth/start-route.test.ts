/**
 * POST /api/auth/start with invite codes, shared codes and club links (join
 * first, verify later, Dec 2, 2026), run for real against stand-ins for the
 * service client, the limiter and the sign-up switch:
 *   - nothing is made for a code or link that can't be one, or with sign-up
 *     closed and neither;
 *   - the database is asked for the NEW ACCOUNT (its id), never with the
 *     email that was typed;
 *   - a refusal, or any later step that fails, gives the claim back
 *     (start_release) before the account is deleted;
 *   - the account never carries an access code (start_claim takes the
 *     place, under the code's lock);
 *   - a username in use, or held for someone else, is taken before any
 *     account is made, and the database's own refusal at the save reads
 *     the same; a failed read is a plain try again;
 *   - a new account sets the known-device cookie for the device it joined
 *     on, signed over its password stamp; nothing else does.
 * The real database side is tested on a local copy (the migration's own
 * post-check, and the local Auth and database run in this branch's notes).
 *
 * Run with:
 *   node --test src/lib/auth/start-route.test.ts
 */

import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("start-route.test.ts needs Node >= 22.15 (module.registerHooks)");

const SRC = new URL("../../", import.meta.url);
const dataModule = (js: string) => `data:text/javascript,${encodeURIComponent(js)}`;
const STUBS: Record<string, string> = {
  "server-only": dataModule(""),
  "next/server": dataModule(
    "export const NextResponse = { json(body, init) { return { status: (init && init.status) || 200, body, headers: (init && init.headers) || {} }; } };",
  ),
  "@/lib/supabase/service": dataModule(
    "export const createSupabaseServiceClient = () => globalThis.__start.admin;\nexport const isSupabaseServiceConfigured = () => true;",
  ),
  "@/lib/rate-limit": dataModule(
    "export const clientNetworkCode = () => 'net';\n" +
      "export async function rateLimit() { return { allowed: true, retryAfterSec: 0 }; }\n" +
      "export const tooManyRequests = () => ({ status: 429, body: null });",
  ),
  "@/lib/waitlist/signup-open": dataModule("export async function isSignupOpen() { return globalThis.__start.open; }"),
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

const USER = "00000000-0000-4000-8000-0000000000aa";
const TYPED = "mrod@iu.edu";
/** The new account's password stamp (public.known_device_stamp). */
const STAMP = "0123456789abcdef0123456789abcdef";
// The known-device cookie is signed with a key made from this.
process.env.SCHOOL_EMAIL_VERIFY_SECRET = "made-up-secret-for-the-start-test-0123456789";

type Claim = { ok: boolean; via?: string; why?: string };

type World = {
  open: boolean;
  claim?: Claim;
  linkFails?: boolean;
  /** Who has the username now (users.handle). */
  owner?: string;
  /** Who it's held for (username_holds.user_id); null: held for nobody. */
  holder?: string | null;
  holdReadFails?: boolean;
  /** The database refuses the username at the save (code and message). */
  saveError?: { code: string; message: string };
  /** public.known_device_stamp answers with an error. */
  stampFails?: boolean;
};

/** The stand-ins for one request: every call in order, and what each answers. */
function install(opts: World) {
  const calls: string[] = [];
  const state = {
    open: opts.open,
    calls,
    metadata: null as Record<string, unknown> | null,
    claimArgs: null as Record<string, unknown> | null,
    stampArgs: null as Record<string, unknown> | null,
    admin: {
      from: (table: string) => ({
        select: () => {
          // users.handle (who has it) and username_holds (who it's held for).
          const read: Record<string, unknown> = {};
          read.eq = () => read;
          read.gt = () => read;
          read.limit = async () => {
            calls.push(`read ${table}`);
            return { data: opts.owner ? [{ id: opts.owner }] : [], error: null };
          };
          read.maybeSingle = async () => {
            calls.push(`read ${table}`);
            if (opts.holdReadFails) return { data: null, error: { code: "57014" } };
            return { data: opts.holder === undefined ? null : { user_id: opts.holder }, error: null };
          };
          return read;
        },
        update: () => ({
          eq: () => ({
            select: () => ({
              maybeSingle: async () => {
                calls.push(`update ${table}`);
                if (opts.saveError) return { data: null, error: opts.saveError };
                return { data: { id: USER, terms_version: "x" }, error: null };
              },
            }),
          }),
        }),
        insert: async () => {
          calls.push(`insert ${table}`);
          return { error: null };
        },
      }),
      rpc: async (name: string, args: Record<string, unknown>) => {
        calls.push(name);
        if (name === "start_claim") {
          state.claimArgs = args;
          return { data: opts.claim ?? { ok: true, via: "open" }, error: null };
        }
        if (name === "known_device_stamp") {
          state.stampArgs = args;
          return opts.stampFails ? { data: null, error: { code: "PGRST202" } } : { data: STAMP, error: null };
        }
        return { data: null, error: null };
      },
      auth: {
        admin: {
          createUser: async (input: { user_metadata: Record<string, unknown> }) => {
            calls.push("createUser");
            state.metadata = input.user_metadata;
            return { data: { user: { id: USER } }, error: null };
          },
          generateLink: async () => {
            calls.push("generateLink");
            return opts.linkFails
              ? { data: null, error: { code: "unexpected_failure" } }
              : { data: { properties: { hashed_token: "tok" } }, error: null };
          },
          deleteUser: async () => {
            calls.push("deleteUser");
            return { error: null };
          },
        },
      },
    },
  };
  (globalThis as unknown as { __start: typeof state }).__start = state;
  return state;
}

install({ open: true });
const routeSpecifier = "../../app/api/auth/start/route.ts";
const { POST } = (await import(routeSpecifier)) as {
  POST: (req: Request) => Promise<{ status: number; body: Record<string, unknown>; headers: Record<string, string> }>;
};
const deviceSpecifier = "./known-device.ts";
const device = (await import(deviceSpecifier)) as typeof import("./known-device");

function start(extra: Record<string, unknown> = {}) {
  return POST(
    new Request("http://localhost:3000/api/auth/start", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:3000", host: "localhost:3000" },
      body: JSON.stringify({ email: TYPED, username: "maya_rod", password: "made-up-pass-123", agreed: true, ...extra }),
    }),
  );
}

test("closed with no code and no link: refused before any account is made", async () => {
  const state = install({ open: false });
  const answer = await start();
  assert.equal(answer.status, 403);
  assert.equal(answer.body.code, "closed");
  assert.deepEqual(state.calls, []);
});

test("closed: a code or a club link that can't be one is told so, and nothing is made", async () => {
  let state = install({ open: false });
  let answer = await start({ access_code: "VIBE-7KQ2" });
  assert.deepEqual([answer.status, answer.body.code, answer.body.field], [403, "access_code_invalid", "code"]);
  assert.deepEqual(state.calls, []);
  state = install({ open: false });
  answer = await start({ club_code: "not a link" });
  assert.deepEqual([answer.status, answer.body.code], [403, "club_link_invalid"]);
  assert.deepEqual(state.calls, []);
});

test("closed with a code: the claim gets it for the account, never the email, and the account never carries it", async () => {
  for (const via of ["code", "shared"]) {
    const state = install({ open: false, claim: { ok: true, via } });
    const answer = await start({ access_code: "vibe 7kq2 m9xd" });
    assert.equal(answer.status, 200, via);
    assert.equal(answer.body.token, "tok");
    assert.ok(state.metadata, via);
    for (const key of ["access_code", "access_code_hash"]) assert.equal(key in (state.metadata ?? {}), false, `${via}: ${key}`);
    assert.ok(!JSON.stringify(state.metadata).includes("7KQ2"), `${via}: no code in the account`);
    assert.deepEqual(state.claimArgs, { p_user: USER, p_access_code: "VIBE-7KQ2-M9XD", p_club_code: null, p_probe: false });
    assert.ok(!JSON.stringify(state.claimArgs).includes(TYPED), "the typed email never reaches the claim");
    assert.deepEqual(state.calls, [
      "read users",
      "read username_holds",
      "createUser",
      "update users",
      "insert typed_school_emails",
      "start_claim",
      "generateLink",
      "known_device_stamp",
    ]);
  }
});

test("a username in use, or held for someone else, is taken: nothing is made", async () => {
  for (const world of [{ owner: "00000000-0000-4000-8000-0000000000bb" }, { holder: "00000000-0000-4000-8000-0000000000bb" }, { holder: null }]) {
    const state = install({ open: true, ...world });
    const answer = await start();
    assert.deepEqual([answer.status, answer.body.code, answer.body.field], [409, "username_taken", "username"], JSON.stringify(world));
    assert.equal(state.calls.includes("createUser"), false, JSON.stringify(world));
  }
});

test("the username can't be read: a plain try again, and nothing is made", async (t) => {
  t.mock.method(console, "error", () => {});
  const state = install({ open: true, holdReadFails: true });
  const answer = await start();
  assert.deepEqual([answer.status, answer.body.code], [503, "unavailable"]);
  assert.equal(state.calls.includes("createUser"), false);
});

test("the database refuses the username at the save (taken or held): taken, and the account is undone", async () => {
  for (const saveError of [
    { code: "23505", message: "username_held: that username is taken" },
    { code: "23505", message: 'duplicate key value violates unique constraint "users_handle_key"' },
  ]) {
    const state = install({ open: true, saveError });
    const answer = await start();
    assert.deepEqual([answer.status, answer.body.code, answer.body.field], [409, "username_taken", "username"], saveError.message);
    assert.deepEqual(state.calls.slice(-3), ["update users", "start_release", "deleteUser"], saveError.message);
  }
});

test("a club link: its code alone goes to the claim, and no access code rides along", async () => {
  const state = install({ open: false, claim: { ok: true, via: "club" } });
  const answer = await start({ club_code: "7kq2-m9xd-abcd-efgh", access_code: "VIBE-7KQ2-M9XD" });
  assert.equal(answer.status, 200);
  assert.equal(state.metadata && "access_code" in state.metadata, false);
  assert.deepEqual(state.claimArgs, { p_user: USER, p_access_code: null, p_club_code: "7KQ2M9XDABCDEFGH", p_probe: false });
});

test("a code that's used, ended or full: its own words, the claim given back, then the account deleted", async () => {
  for (const [why, field] of [
    ["access_code_used", "code"],
    ["access_code_expired", "code"],
    ["access_code_full", "code"],
    ["club_link_full", undefined],
  ] as const) {
    const state = install({ open: false, claim: { ok: false, why } });
    const answer = await start(why.startsWith("club") ? { club_code: "7KQ2M9XDABCDEFGH" } : { access_code: "VIBE-7KQ2-M9XD" });
    assert.equal(answer.status, 403, why);
    assert.equal(answer.body.code, why);
    assert.equal(answer.body.field, field);
    assert.ok(typeof answer.body.error === "string" && !String(answer.body.error).includes("["), "plain words, never a tag");
    assert.deepEqual(state.calls.slice(-3), ["start_claim", "start_release", "deleteUser"], why);
  }
});

test("a step after the claim fails: the claim is given back before the account goes", async () => {
  const state = install({ open: false, claim: { ok: true, via: "code" }, linkFails: true });
  const answer = await start({ access_code: "VIBE-7KQ2-M9XD" });
  assert.equal(answer.status, 503);
  assert.deepEqual(state.calls.slice(-3), ["generateLink", "start_release", "deleteUser"]);
});

test("open: a code that can't be one is left out, and the account is made", async () => {
  const state = install({ open: true });
  const answer = await start({ access_code: "VIBE-7KQ2" });
  assert.equal(answer.status, 200);
  assert.equal(state.metadata && "access_code" in state.metadata, false);
  assert.equal(state.claimArgs?.p_access_code, null);
});

test("the dev probe never counts in production", async () => {
  const before = process.env.NODE_ENV;
  try {
    (process.env as Record<string, string>).NODE_ENV = "production";
    const state = install({ open: true });
    await start({ probe: true });
    assert.equal(state.claimArgs?.p_probe, false);
  } finally {
    (process.env as Record<string, string | undefined>).NODE_ENV = before;
  }
});

test("a new account sets the known-device cookie for the device it joined on, signed over its password stamp", async () => {
  const state = install({ open: true });
  const answer = await start();
  assert.equal(answer.status, 200);
  assert.deepEqual(state.stampArgs, { p_account: USER }, "the stamp of the new account");
  const setCookie = answer.headers["set-cookie"];
  assert.match(setCookie, /^vibe_known_device=[0-9]{10}\.[A-Za-z0-9_-]{43}; Path=\/api\/auth\/username-login; Max-Age=7776000; HttpOnly; Secure; SameSite=Lax$/);
  const value = /^vibe_known_device=([^;]+);/.exec(setCookie)![1];
  const secret = process.env.SCHOOL_EMAIL_VERIFY_SECRET;
  assert.equal(device.knownDeviceMatches(value, USER, STAMP, secret), true);
  assert.equal(device.knownDeviceMatches(value, USER, "f".repeat(32), secret), false, "only while the password stays");
  assert.ok(!value.includes(USER) && !value.includes(USER.replace(/-/g, "")), "it names nobody");
  // The same name and path the sign-in route sets and reads.
  assert.ok(setCookie.startsWith(`${device.KNOWN_DEVICE_COOKIE}=`) && setCookie.includes(`; Path=${device.KNOWN_DEVICE_PATH};`));
});

test("no stamp, no secret, or no account: no known-device cookie, and the sign-up answers as before", async (t) => {
  t.mock.method(console, "error", () => {});
  let state = install({ open: true, stampFails: true });
  let answer = await start();
  assert.deepEqual([answer.status, answer.body.token, answer.headers["set-cookie"]], [200, "tok", undefined]);
  assert.equal(state.calls.includes("deleteUser"), false, "the account stays");

  const saved = process.env.SCHOOL_EMAIL_VERIFY_SECRET;
  try {
    delete process.env.SCHOOL_EMAIL_VERIFY_SECRET;
    state = install({ open: true });
    answer = await start();
    assert.deepEqual([answer.status, answer.headers["set-cookie"]], [200, undefined]);
    assert.equal(state.calls.includes("known_device_stamp"), false);
  } finally {
    process.env.SCHOOL_EMAIL_VERIFY_SECRET = saved;
  }

  // Refused, or undone: nothing to know.
  for (const world of [{ open: false }, { open: true, owner: "00000000-0000-4000-8000-0000000000bb" }, { open: true, linkFails: true }]) {
    state = install(world);
    answer = await start();
    assert.notEqual(answer.status, 200, JSON.stringify(world));
    assert.equal(answer.headers["set-cookie"], undefined, JSON.stringify(world));
    assert.equal(state.calls.includes("known_device_stamp"), false, JSON.stringify(world));
  }
});
