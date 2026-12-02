/**
 * findByConfirmedEmail (signin-id-lookup.ts): where a password reset for a
 * confirmed email goes. An account with a sign-in ID gets it only when no
 * other account signs in with that email, in Auth or in the users table.
 * Otherwise the reset route goes the usual way, to the account that signs
 * in with it. The database half (public.other_account_signs_in_with) is
 * tested by its migration's post-check (20261202130000).
 *
 * Run with:
 *   node --test src/lib/auth/signin-id-lookup.test.ts
 */

import assert from "node:assert/strict";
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
  school_email?: string | null;
  school_verified?: boolean;
  personal_email?: string | null;
  personal_email_verified_at?: string | null;
};

/** The service client: `users` reads, and the database's answer to "does another account sign in with it?". */
function standIn(rows: Row[], { authEmails = {} as Record<string, string>, rpcFails = false } = {}) {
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
      // Auth's record wins where it differs from the users table's copy.
      const signsIn = (r: Row) => authEmails[r.id] ?? r.email;
      return { data: rows.some((r) => r.id !== args.p_account && signsIn(r) === args.p_address), error: null };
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
  const { admin } = standIn([older, QUICK], { authEmails: { "u-older": "dofa@iu.edu" } });
  assert.equal(await findByConfirmedEmail(admin, "dofa@iu.edu"), null);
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
