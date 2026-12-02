/**
 * A sign-in ID ("<32 hex>@signin.vibe.invalid", signin-id.ts) never reaches
 * a screen. Three locks:
 *   1. accountLabel / shownSignInEmail: a real email is shown, a sign-in ID
 *      never, and "@username" stands in for it;
 *   2. readAccountLabel, the one way a page names the signed-in account,
 *      run against a stand-in Supabase client;
 *   3. a scan of every page and component under src/app and src/components
 *      (the routes under src/app/api have their own scan, in
 *      signin-id-responses.test.ts): each place that reads a session's email
 *      passes it through one of those helpers on the same line. A component
 *      that rendered `user.email` as it came fails here.
 *
 * Run with:
 *   node --test src/lib/auth/account-label.test.ts
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import * as nodeModule from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("account-label.test.ts needs Node >= 22.15 (module.registerHooks)");
registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith(".") && !/\.[cm]?[jt]sx?$/.test(specifier)) return nextResolve(`${specifier}.ts`, context);
      throw err;
    }
  },
});

const ids = (await import("./signin-id.ts" as string)) as typeof import("./signin-id");
const label = (await import("./account-label.ts" as string)) as typeof import("./account-label");

const SIGNIN_ID = `${"c3".repeat(16)}@signin.vibe.invalid`;

test("a real sign-in email is shown; a sign-in ID never is, however it's written", () => {
  assert.equal(ids.shownSignInEmail("maya.rod@example.com"), "maya.rod@example.com");
  for (const hidden of [SIGNIN_ID, SIGNIN_ID.toUpperCase(), ` ${SIGNIN_ID} `, `${SIGNIN_ID}.`, "x@signin.vibe.invalid", "", "  ", null, undefined]) {
    assert.equal(ids.shownSignInEmail(hidden), null, String(hidden));
  }
});

test("accountLabel: the real email, else @username, else nothing", () => {
  assert.equal(ids.accountLabel("maya.rod@example.com", "maya_rod"), "maya.rod@example.com");
  assert.equal(ids.accountLabel(SIGNIN_ID, "maya_rod"), "@maya_rod");
  assert.equal(ids.accountLabel(SIGNIN_ID, "@Maya_Rod"), "@maya_rod");
  assert.equal(ids.accountLabel(null, "maya_rod"), "@maya_rod");
  for (const username of [null, undefined, "", "a b", "<b>x</b>", "maya@iu.edu", "x".repeat(31)]) {
    assert.equal(ids.accountLabel(SIGNIN_ID, username), null, String(username));
  }
});

/** A stand-in browser client: one `users` row, and every read noted. */
function client(row: { handle?: unknown } | null, fail = false) {
  const reads: string[] = [];
  return {
    reads,
    from: (table: string) => ({
      select: (columns: string) => ({
        eq: (column: string, value: string) => ({
          maybeSingle: async () => {
            reads.push(`${table}.${columns} where ${column}=${value}`);
            if (fail) throw new Error("offline");
            return { data: row, error: null };
          },
        }),
      }),
    }),
  };
}

test("readAccountLabel: @username for a sign-in ID, from the account's own row", async () => {
  const supabase = client({ handle: "maya_rod" });
  const got = await label.readAccountLabel(supabase as never, { id: "u1", email: SIGNIN_ID });
  assert.equal(got, "@maya_rod");
  assert.deepEqual(supabase.reads, ["users.handle where id=u1"]);
});

test("readAccountLabel: a real email as it is, with no read", async () => {
  const supabase = client({ handle: "maya_rod" });
  assert.equal(await label.readAccountLabel(supabase as never, { id: "u1", email: "maya.rod@example.com" }), "maya.rod@example.com");
  assert.deepEqual(supabase.reads, []);
});

test("readAccountLabel: nothing, never the sign-in ID, when the username can't be read", async () => {
  for (const supabase of [client(null), client({ handle: null }), client({ handle: 7 }), client({ handle: "x" }, true)]) {
    const got = await label.readAccountLabel(supabase as never, { id: "u1", email: SIGNIN_ID });
    assert.equal(got, null);
  }
  assert.equal(await label.readAccountLabel(client(null) as never, null), null);
  assert.equal(label.logsInWithUsername({ email: SIGNIN_ID }), true);
  assert.equal(label.logsInWithUsername({ email: "maya.rod@example.com" }), false);
});

// ---------------------------------------------------------------------------
// The scan
// ---------------------------------------------------------------------------

const SRC = fileURLToPath(new URL("../../", import.meta.url));
const ROOTS = ["app", "components"];
/** Answers, not screens: signin-id-responses.test.ts scans these. */
const NOT_SCREENS = join(SRC, "app/api");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (path === NOT_SCREENS) return [];
    if (statSync(path).isDirectory()) return files(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

/** `text` without comments, so prose can't pass or fail a check. Lines stay where they were. */
const code = (text: string) =>
  text.replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, " ")).replace(/\/\/[^\n]*/g, "");

/** A session's or an account's email: `user.email`, `session.user.email`, `data.user?.email`, `u2.email`. */
const SESSION_EMAIL = /\b(?:user|u2|session\??\.user|data\??\.user)\??\.email\b/;
/** The helpers that never let a sign-in ID through. */
const SAFE = /\b(?:shownSignInEmail|readAccountLabel|accountLabel|logsInWithUsername)\(/;

test("every page here that reads a session's email passes it through a helper that hides a sign-in ID", () => {
  const scanned: string[] = [];
  const raw: string[] = [];
  for (const root of ROOTS) {
    for (const path of files(join(SRC, root))) {
      scanned.push(path);
      code(readFileSync(path, "utf8"))
        .split("\n")
        .forEach((line, i) => {
          if (SESSION_EMAIL.test(line) && !SAFE.test(line)) raw.push(`${path.slice(SRC.length)}:${i + 1}: ${line.trim()}`);
        });
    }
  }
  assert.ok(scanned.length > 300, "the scan found the pages and components");
  assert.ok(scanned.some((path) => path.endsWith("components/auth/EmailLinkProblem.tsx")), "the email-link cards are scanned");
  assert.deepEqual(raw, []);
});

test("the scan itself catches a raw read", () => {
  for (const line of ["setAccount(user.email);", "<strong>{session.user.email}</strong>", "email: data.user?.email ?? null,"]) {
    assert.ok(SESSION_EMAIL.test(line) && !SAFE.test(line), line);
  }
  assert.ok(SAFE.test("setAccount(shownSignInEmail(user.email));"));
});
