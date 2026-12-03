/**
 * findByConfirmedEmail (signin-id-lookup.ts): where a password reset for a
 * confirmed email goes. An account with a sign-in ID gets it only when no
 * other account can sign in with that email: Auth has it as that account's
 * email, confirmed, and the account is not deleted. Otherwise the reset
 * route goes the usual way, to the account that signs in with it. An
 * address another account only typed, at a sign-up nobody confirmed, takes
 * nothing away. The database half (public.other_account_signs_in_with) is
 * read here from its migration, and tested by that file's own post-check
 * (20261202130000).
 *
 * Run with:
 *   node --test src/lib/auth/signin-id-lookup.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("signin-id-lookup.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC = new URL("../../", import.meta.url);
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") return { url: "data:text/javascript,", format: "module", shortCircuit: true };
    if (specifier.startsWith("@/")) return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC).href, context);
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith(".") && !/\.[cm]?[jt]sx?$/.test(specifier)) return nextResolve(`${specifier}.ts`, context);
      throw err;
    }
  },
});

const lookupPath = "./signin-id-lookup.ts";
const { findByConfirmedEmail } = (await import(lookupPath)) as typeof import("./signin-id-lookup");

type Row = {
  id: string;
  /** users.email: the app's copy of the sign-in email. */
  email: string;
  /** Auth's own record: its email (when it differs from the copy), confirmed or not, deleted or not. */
  auth?: { email?: string; confirmed?: boolean; deleted?: boolean };
  school_email?: string | null;
  school_verified?: boolean;
  personal_email?: string | null;
  personal_email_verified_at?: string | null;
};

/** The service client: `users` reads, and the database's answer to "can another account sign in with it?". */
function standIn(rows: Row[], { rpcFails = false } = {}) {
  const asked: Array<Record<string, unknown>> = [];
  const admin = {
    from(table: string) {
      assert.equal(table, "users");
      const keep: Array<(r: Row) => boolean> = [];
      const q = {
        select: () => q,
        eq(col: keyof Row, value: unknown) {
          keep.push((r) => r[col] === value);
          return q;
        },
        not(col: keyof Row) {
          keep.push((r) => r[col] !== null && r[col] !== undefined);
          return q;
        },
        limit: async (n: number) => ({ data: rows.filter((r) => keep.every((k) => k(r))).slice(0, n), error: null }),
      };
      return q;
    },
    async rpc(name: string, args: { p_address: string; p_account: string }) {
      assert.equal(name, "other_account_signs_in_with");
      asked.push(args);
      if (rpcFails) return { data: null, error: { code: "57014" } };
      // Auth's record only, confirmed and not deleted: the users table's copy never counts.
      const signsIn = (r: Row) => r.auth?.confirmed !== false && r.auth?.deleted !== true && (r.auth?.email ?? r.email) === args.p_address;
      return { data: rows.some((r) => r.id !== args.p_account && signsIn(r)), error: null };
    },
  };
  return { admin: admin as unknown as Parameters<typeof findByConfirmedEmail>[0], asked };
}

const SID = `${"b2".repeat(16)}@signin.vibe.invalid`;
const QUICK: Row = { id: "u-quick", email: SID, school_email: "dofa@iu.edu", school_verified: true };

test("a confirmed email that nobody else signs in with: the reset goes to the account that confirmed it", async () => {
  const { admin, asked } = standIn([QUICK]);
  assert.deepEqual(await findByConfirmedEmail(admin, "DOFA@iu.edu "), { id: "u-quick", email: SID, address: "dofa@iu.edu" });
  assert.deepEqual(asked, [{ p_address: "dofa@iu.edu", p_account: "u-quick" }]);
});

test("an older account signs in with the email a quick-start account confirmed: no reset by this path", async () => {
  // The older account's school email was never written, so only its sign-in email holds the address.
  const older: Row = { id: "u-older", email: "dofa@iu.edu", school_email: null, school_verified: false };
  const { admin } = standIn([older, QUICK]);
  assert.equal(await findByConfirmedEmail(admin, "dofa@iu.edu"), null);
});

test("another account signs in with it in Auth only (the users copy is out of date): no reset by this path", async () => {
  const older: Row = { id: "u-older", email: "old-address@example.com" };
  const { admin } = standIn([older, QUICK].map((r) => (r === older ? { ...r, auth: { email: "dofa@iu.edu" } } : r)));
  assert.equal(await findByConfirmedEmail(admin, "dofa@iu.edu"), null);
});

test("an account that only typed the address, at a sign-up nobody confirmed, takes nothing: the reset still goes to the account that confirmed it", async () => {
  const typedOnly: Row = { id: "u-typed", email: "dofa@iu.edu", auth: { confirmed: false } };
  let { admin } = standIn([typedOnly, QUICK]);
  assert.deepEqual(await findByConfirmedEmail(admin, "dofa@iu.edu"), { id: "u-quick", email: SID, address: "dofa@iu.edu" });
  // Nor does a deleted account, or a users-table copy Auth no longer has.
  ({ admin } = standIn([{ id: "u-gone", email: "dofa@iu.edu", auth: { deleted: true } }, QUICK]));
  assert.equal((await findByConfirmedEmail(admin, "dofa@iu.edu"))?.id, "u-quick");
  ({ admin } = standIn([{ id: "u-moved", email: "dofa@iu.edu", auth: { email: "new-address@example.com" } }, QUICK]));
  assert.equal((await findByConfirmedEmail(admin, "dofa@iu.edu"))?.id, "u-quick");
});

/** The body of one function in the migration, from its `create or replace` to its closing `$$;`. */
function functionBody(sql: string, name: string): string {
  const start = sql.indexOf(`create or replace function public.${name}(`);
  assert.ok(start >= 0, `${name} is in the migration`);
  const open = sql.indexOf("as $$", start);
  return sql.slice(open, sql.indexOf("$$;", open + 5)).replace(/--.*$/gm, "");
}

test("the database counts only an account that can sign in with the address: Auth's record, confirmed, not deleted", () => {
  const sql = readFileSync(new URL("../supabase/migrations/20261202130000_username_login_check.sql", SRC), "utf8");
  const body = functionBody(sql, "other_account_signs_in_with");
  assert.match(body, /from auth\.users u\s/);
  assert.match(body, /u\.email_confirmed_at is not null/);
  assert.match(body, /u\.deleted_at is null/);
  assert.doesNotMatch(body, /public\.users/, "the users table's copy of an email signs in to nothing");
  // The post-check holds it to that, and the file's fingerprint is the one that body makes.
  assert.match(sql, /an unconfirmed sign-up counted/);
  assert.match(sql, /a deleted account counted/);
  assert.match(sql, /the users-table copy counted/);
});

test("a personal email works the same way", async () => {
  const quick: Row = { id: "u-quick", email: SID, personal_email: "dofa@example.com", personal_email_verified_at: "2026-12-01T00:00:00Z" };
  let { admin } = standIn([quick]);
  assert.equal((await findByConfirmedEmail(admin, "dofa@example.com"))?.id, "u-quick");
  ({ admin } = standIn([quick, { id: "u-other", email: "dofa@example.com" }]));
  assert.equal(await findByConfirmedEmail(admin, "dofa@example.com"), null);
});

test("when the database can't say who else signs in with it, the lookup throws, and the route goes the usual way", async () => {
  const { admin } = standIn([QUICK], { rpcFails: true });
  await assert.rejects(findByConfirmedEmail(admin, "dofa@iu.edu"), /lookup failed/);
});
