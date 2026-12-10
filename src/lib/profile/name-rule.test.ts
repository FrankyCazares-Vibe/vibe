/**
 * The display name rule (name-rule.ts) and its database copy
 * (auth_hooks.display_name_problem, 20261202120000_safety_rules.sql):
 *
 *  - the rule gives the shared table's answer for every name in it, with at
 *    least 30 real-world names that must pass and 20 fakes that must fail;
 *  - the migration carries that table word for word and checks itself
 *    against it, and both copies hold the same characters, look-alikes and
 *    words;
 *  - only a NEW name is checked: the same name saved again always works;
 *  - the three places that save a name check it first, and answer the
 *    database's own refusal the same way;
 *  - both copies of the failure words say the same line;
 *  - no name in the local seed and test scripts breaks the rule.
 *
 * Run with:
 *   node --test src/lib/profile/name-rule.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("name-rule.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../", import.meta.url);
const REPO_ROOT = new URL("../../../", import.meta.url);
const dataModule = (code: string) => `data:text/javascript,${encodeURIComponent(code)}`;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") return { url: dataModule(""), format: "module", shortCircuit: true };
    if (specifier === "next/server") {
      return {
        url: dataModule("export class NextResponse { static json(body, init) { return { status: (init && init.status) || 200, body }; } }"),
        format: "module",
        shortCircuit: true,
      };
    }
    if (specifier.startsWith("@/")) return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context);
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith(".") && !/\.[cm]?[jt]sx?$/.test(specifier)) return nextResolve(`${specifier}.ts`, context);
      throw err;
    }
  },
});

const paths = { rule: "./name-rule.ts", save: "./name-rule-save.ts", copy: "../feedback/failure-copy.ts" };
const rule = (await import(paths.rule)) as typeof import("./name-rule");
const save = (await import(paths.save)) as typeof import("./name-rule-save");
const { describeFailure } = (await import(paths.copy)) as typeof import("../feedback/failure-copy");

const read = (file: string, root: URL = SRC_ROOT) => readFileSync(new URL(file, root), "utf8");
const MIGRATION = read("supabase/migrations/20261202120000_safety_rules.sql", REPO_ROOT);
type Case = [name: string, allowed: boolean, why: string];
const CASES = JSON.parse(read("lib/profile/name-rule.cases.json")) as Case[];

/** The SQL rule's body, comments out. */
const SQL_RULE = MIGRATION.slice(
  MIGRATION.indexOf("create or replace function auth_hooks.display_name_problem"),
  MIGRATION.indexOf("revoke all on function auth_hooks.display_name_problem"),
).replace(/--[^\n]*/g, "");

test("the rule gives the shared table's answer for every name", () => {
  const allowed = CASES.filter(([, ok]) => ok);
  const refused = CASES.filter(([, ok]) => !ok);
  assert.ok(allowed.length >= 30, `real-world names that must pass: ${allowed.length}`);
  assert.ok(refused.length >= 20, `fakes that must fail: ${refused.length}`);
  assert.equal(new Set(CASES.map(([n]) => n)).size, CASES.length, "no name twice");
  for (const [name, ok, why] of CASES) {
    assert.equal(rule.isDisplayNameAllowed(name), ok, `${why}: ${JSON.stringify(name)} -> ${rule.displayNameProblem(name)}`);
  }
});

test("each kind of refusal is named", () => {
  assert.equal(rule.displayNameProblem("Maya\u200bLopez"), "hidden");
  assert.equal(rule.displayNameProblem("Maya \u2705"), "mark");
  assert.equal(rule.displayNameProblem("Maya Verified"), "claim");
  assert.equal(rule.displayNameProblem(""), null);
  assert.equal(rule.displayNameProblem("   "), null);
});

test("the migration carries the same table, word for word, and checks itself against it", () => {
  const inSql = /cases constant jsonb := \$cases\$([\s\S]*?)\$cases\$;/.exec(MIGRATION)?.[1];
  assert.ok(inSql, "the migration has no table");
  assert.equal(inSql.trim(), read("lib/profile/name-rule.cases.json").trim());
  assert.match(MIGRATION, /auth_hooks\.display_name_problem\(c ->> 0\) is null\) is distinct from \(c ->> 1\)::boolean/);
});

/** Code point ranges out of a SQL bracket expression of \u / \U escapes. */
function sqlRanges(bracket: string): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  const re = /\\(?:u([0-9A-Fa-f]{4})|U([0-9A-Fa-f]{8}))(?:-\\(?:u([0-9A-Fa-f]{4})|U([0-9A-Fa-f]{8})))?/g;
  for (const m of bracket.matchAll(re)) {
    const a = parseInt(m[1] ?? m[2], 16);
    const b = m[3] ?? m[4] ? parseInt((m[3] ?? m[4]) as string, 16) : a;
    out.push([a, b]);
  }
  return out;
}
const expand = (ranges: ReadonlyArray<readonly [number, number]>) => {
  const set = new Set<number>();
  for (const [a, b] of ranges) for (let c = a; c <= b; c++) set.add(c);
  return set;
};
const sameSet = (a: Set<number>, b: Set<number>) => a.size === b.size && [...a].every((c) => b.has(c));

test("both copies refuse and drop the same characters", () => {
  const brackets = [...SQL_RULE.matchAll(/'\[(\\[uU][^\]]*)\]'/g)].map((m) => m[1]);
  // hidden, marks, the Japanese test, dropped marks.
  assert.equal(brackets.length, 4, "the SQL rule's four character lists");
  const [hidden, marks, , dropped] = brackets.map(sqlRanges);
  // The database can't hold U+0000, so its list starts at U+0001.
  assert.ok(sameSet(expand(hidden), expand(rule.NAME_RULE_RANGES.hidden.map(([a, b]) => [Math.max(a, 1), b] as const))), "hidden");
  assert.ok(sameSet(expand(marks), expand(rule.NAME_RULE_RANGES.marks)), "marks");
  assert.ok(sameSet(expand(dropped), expand(rule.NAME_RULE_RANGES.dropped)), "dropped");
});

test("both copies read look-alike letters the same way, and know the same staff words", () => {
  const from = [...SQL_RULE.matchAll(/U&'([^']*)'/g)]
    .map((m) => m[1])
    .filter((s) => s.length > 6)
    .join("")
    .split("\\")
    .filter(Boolean)
    .map((h) => String.fromCodePoint(parseInt(h, 16)))
    .join("");
  const translate = /f := translate\(f,[\s\S]*?\|\| '013457!\|\$@',([\s\S]*?)\);/.exec(SQL_RULE);
  assert.ok(translate, "the look-alike translate");
  const to = [...translate[1].matchAll(/'([a-z]+)'/g)].map((m) => m[1]).join("");
  assert.equal(from + "013457!|$@", rule.LOOKALIKE_FROM);
  assert.equal(to, rule.LOOKALIKE_TO);
  const staff = /staff constant text :=\s*'([^']+)'/.exec(SQL_RULE)?.[1];
  assert.equal(staff, rule.STAFF_WORDS.join("|"));
});

test("only a new name is checked: the same name saved again always works", () => {
  assert.equal(rule.nameChangeRefused("Old Name \u2714", "Old Name \u2714"), false);
  assert.equal(rule.nameChangeRefused(" Old Name \u2714 ", "Old Name \u2714"), false);
  assert.equal(rule.nameChangeRefused("Old Name \u2705", "Old Name \u2714"), true);
  assert.equal(rule.nameChangeRefused("Vibe Team", null), true);
  assert.equal(rule.nameChangeRefused("Maya Lopez", "Vibe Team"), false);
  // And the database does the same: it compares the trimmed old and new names.
  assert.match(MIGRATION, /elsif btrim\(new\.name, ' '\) is distinct from btrim\(old\.name, ' '\)\s+and auth_hooks\.display_name_problem\(new\.name\) is not null then/);
  assert.match(MIGRATION, /before insert or update of name on public\.users/);
});

/** A fake service client that answers the stored-name read. */
function storedName(name: string | null, error: unknown = null) {
  const reads: string[] = [];
  const client = {
    from(table: string) {
      assert.equal(table, "users");
      const q = {
        select(cols: string) {
          reads.push(cols);
          return q;
        },
        eq() {
          return q;
        },
        async maybeSingle() {
          return { data: name === null ? null : { name }, error };
        },
      };
      return q;
    },
  };
  return { client: client as unknown as Parameters<typeof save.newNameRefused>[0], reads };
}

test("newNameRefused: reads the stored name only when the new one breaks the rule", async (t) => {
  t.mock.method(console, "error", () => {});
  let w = storedName("Maya Lopez");
  assert.equal(await save.newNameRefused(w.client, "u1", "Maya Lopez"), false);
  assert.deepEqual(w.reads, [], "a good name costs no read");
  w = storedName("Maya Lopez");
  assert.equal(await save.newNameRefused(w.client, "u1", "Maya Verified"), true);
  assert.deepEqual(w.reads, ["name"]);
  w = storedName("Old Name \u2714");
  assert.equal(await save.newNameRefused(w.client, "u1", "Old Name \u2714"), false, "kept as it is");
  w = storedName(null, { code: "57014" });
  assert.equal(await save.newNameRefused(w.client, "u1", "Vibe Team"), true, "an unreadable row keeps the rule on");
});

test("the refusal: 422 name_not_allowed with the field, and the database's refusal is spotted", () => {
  const res = save.nameNotAllowedResponse() as unknown as { status: number; body: Record<string, unknown> };
  assert.equal(res.status, 422);
  assert.deepEqual(res.body, { ok: false, code: "name_not_allowed", error: rule.NAME_NOT_ALLOWED, field: "name" });
  assert.equal(save.isNameRuleRefusal({ code: "23514", message: "name_not_allowed: that name can't be used on Vibe" }), true);
  assert.equal(save.isNameRuleRefusal({ code: "23514", message: "campus_not_in_system" }), false);
  assert.equal(save.isNameRuleRefusal({ code: "23505", message: "name_not_allowed" }), false);
  assert.equal(save.isNameRuleRefusal(null), false);
});

test("the three places that save a name check it before writing, and answer the database's refusal", () => {
  const routes: Array<[string, RegExp, RegExp]> = [
    // dbPatch = writePatch plus interest_kinds in the same statement (Dec 10, 2026).
    ["app/api/me/profile/route.ts", /newNameRefused\(createSupabaseServiceClient\(\), user\.id, patch\.name\)/, /\.from\("users"\)\s*\.update\(dbPatch\)/],
    ["app/api/me/profile-sync/route.ts", /newNameRefused\(createSupabaseServiceClient\(\), user\.id, patch\.name\)/, /\.from\("users"\)\.update\(writePatch\)/],
    ["app/api/me/onboarding-step/route.ts", /newNameRefused\(service, userId, patch\.name\)/, /changeHandleForUser\(userId, handle, \{ onboarding: true \}\)/],
  ];
  for (const [file, check, write] of routes) {
    const src = read(file);
    const at = src.search(check);
    assert.ok(at > 0, `${file} checks the name`);
    assert.ok(at < src.search(write), `${file} checks the name before it writes (or claims a handle)`);
    assert.match(src, /if \(isNameRuleRefusal\(upErr\)\) return nameNotAllowedResponse\(\);/, `${file} answers the database's refusal`);
  }
});

test("both copies of the failure words say the same line, with the field", () => {
  const ts = describeFailure({ status: 422, code: "name_not_allowed", error: null, retryAfterSec: null, field: "name" }, "Couldn't save.", "/");
  assert.deepEqual(ts, { message: rule.NAME_NOT_ALLOWED, field: "name" });
  const js = read("public/html/_persistence.js", REPO_ROOT);
  assert.ok(js.includes(`if (st === 422 && sig.code === 'name_not_allowed') {`));
  assert.ok(js.includes(`{ message: ${JSON.stringify(rule.NAME_NOT_ALLOWED)} }`), "the static pages' words");
  assert.ok(
    js.indexOf("sig.code === 'name_not_allowed'") < js.indexOf("sig.code === 'content_blocked'"),
    "before the word filter's line",
  );
});

test("no name in the local seed and test scripts breaks the rule", () => {
  const files = [
    "scripts/local-seed.mjs",
    "scripts/demo-seed.mjs",
    "scripts/seed-review-accounts.mjs",
    "scripts/prereg-e2e.mjs",
    "scripts/club-links-e2e.mjs",
    "scripts/waitlist-gate-e2e.mjs",
  ];
  const names = new Set<string>();
  for (const f of files) {
    for (const m of read(f, REPO_ROOT).matchAll(/(?:\bname|full_name)\s*:\s*(["'`])((?:(?!\1).)+)\1/g)) names.add(m[2]);
  }
  assert.ok(names.size >= 40, `names found: ${names.size}`);
  const refused = [...names].filter((n) => !rule.isDisplayNameAllowed(n));
  assert.deepEqual(refused, []);
});
