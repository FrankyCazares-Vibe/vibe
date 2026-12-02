/**
 * The quick start's words for a code or club link that says no
 * (start-copy.ts), checked against every reason the database can give
 * (public.start_claim in 20261202100000_start_codes_and_links.sql).
 *
 * Run with:
 *   node --test src/lib/auth/start-copy.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("start-copy.test.ts needs Node >= 22.15 (module.registerHooks)");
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

const copy = (await import("./start-copy.ts" as string)) as typeof import("./start-copy");

const MIGRATION = readFileSync(
  new URL("../../../supabase/migrations/20261202100000_start_codes_and_links.sql", import.meta.url),
  "utf8",
);

/** Every reason start_claim can answer, read from the function itself. */
function reasonsInMigration(): string[] {
  const body = MIGRATION.slice(MIGRATION.indexOf("create or replace function public.start_claim"), MIGRATION.indexOf("comment on function public.start_claim"));
  const direct = [...body.matchAll(/'why', '([a-z_]+)'/g)].map((m) => m[1]);
  const club = [...body.matchAll(/v_why := '([a-z_]+)'/g)].map((m) => m[1]).filter((why) => why !== "ok");
  return [...new Set([...direct, ...club.map((why) => `club_link_${why}`)])].sort();
}

test("every reason the database gives has words here, except a broken account or a missing step, which are a plain try again", () => {
  const reasons = reasonsInMigration();
  assert.ok(reasons.length >= 10, JSON.stringify(reasons));
  // "unavailable": a shared code before 20261202120000 is applied.
  for (const tryAgain of ["account", "unavailable"]) assert.ok(reasons.includes(tryAgain), tryAgain);
  for (const reason of reasons) {
    if (reason === "account" || reason === "unavailable") {
      assert.equal(copy.isStartRefusal(reason), false);
      continue;
    }
    assert.ok(copy.isStartRefusal(reason), reason);
  }
});

test("each refusal: one plain sentence that says what to do, never the database's tag", () => {
  for (const reason of copy.START_REFUSALS) {
    const words = copy.startRefusalCopy(reason);
    assert.ok(words.length > 20 && words.length < 200, reason);
    assert.ok(!/\[vibe:|null|undefined/.test(words), reason);
    assert.match(words, /[.!]$/, reason);
  }
});

test("used, ended and full say so in plain words", () => {
  assert.match(copy.startRefusalCopy("access_code_used"), /already been used/);
  assert.match(copy.startRefusalCopy("access_code_expired"), /expired/);
  assert.match(copy.startRefusalCopy("access_code_full"), /as many times as it can be/);
  assert.match(copy.startRefusalCopy("club_link_full"), /full/);
  assert.match(copy.startRefusalCopy("club_link_expired"), /ended/);
  assert.match(copy.startRefusalCopy("club_link_used"), /already been used/);
});

test("in use means someone else is signing up with it, never 'a different email'", () => {
  for (const reason of ["access_code_in_use", "club_link_in_use"] as const) {
    const words = copy.startRefusalCopy(reason);
    assert.match(words, /Someone is signing up/);
    assert.ok(!/different email/.test(words), reason);
  }
});

test("only the code's refusals send the page back to the code", () => {
  assert.equal(copy.isCodeRefusal("access_code_full"), true);
  assert.equal(copy.isCodeRefusal("club_link_full"), false);
  assert.equal(copy.isStartRefusal("closed"), false);
  assert.equal(copy.isStartRefusal(undefined), false);
});
