/**
 * Sign-up is school email only (Nov 30, 2026): the address rule for a NEW
 * account and NEW school proof (new-school-email.ts).
 *
 *  - the rule gives the shared table's answer for every address in it, and
 *    the migration carries that same table, so its own post-check runs the
 *    database's copy of the rule against it;
 *  - the two copies hold the same role names, and the same schools as
 *    PURDUE_SIGNUPS_ENABLED (a database can't read that switch);
 *  - saving proof (run for real, on stand-ins): a new address outside the
 *    rule saves nothing, on any path; an address an account has ALREADY
 *    verified is still fine, whatever the rule says now;
 *  - `isSchoolEmail`, which judges addresses Vibe already has, didn't change;
 *  - the gate checks the address before anything can be claimed, and the
 *    page knows the gate's answer.
 *
 * Run with:
 *   node --test src/lib/auth/new-school-email.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("new-school-email.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../", import.meta.url);
const dataModule = (code: string) => `data:text/javascript,${encodeURIComponent(code)}`;
const STUBS: Record<string, string> = {
  "server-only": dataModule(""),
  "@/lib/db/missing-column": dataModule("export const isMissingColumnError = () => false;"),
  "@/lib/moderation/access": dataModule(
    "export async function restrictionForSchoolIdentity() { globalThis.__nse.looked.push('ban'); return { ok: true, restricted: false }; }\n" +
      "export async function schoolIdentityConflict() { globalThis.__nse.looked.push('taken'); return { ok: true, takenBy: null }; }",
  ),
  "@/lib/supabase/service": dataModule(
    "export const isSupabaseServiceConfigured = () => true;\n" +
      "export function createSupabaseServiceClient() {\n" +
      "  const s = globalThis.__nse;\n" +
      "  return { from() {\n" +
      "    const q = { _write: null, select() { return q; }, eq() { return q; }, neq() { q._other = true; return q; }, is() { return q; },\n" +
      "      update(values) { q._write = values; return q; },\n" +
      "      async maybeSingle() { return { data: q._other ? null : s.row, error: null }; },\n" +
      "      then(resolve) { if (q._write) s.writes.push(q._write); return Promise.resolve({ error: null }).then(resolve); } };\n" +
      "    return q;\n" +
      "  } };\n" +
      "}",
  ),
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const stub = STUBS[specifier];
    if (stub) return { url: stub, format: "module", shortCircuit: true };
    if (specifier.startsWith("@/")) return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context);
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith(".") && !/\.[cm]?[jt]sx?$/.test(specifier)) return nextResolve(`${specifier}.ts`, context);
      throw err;
    }
  },
});

process.env.SCHOOL_EMAIL_VERIFY_SECRET = "test-secret-of-enough-length";
delete process.env.SCHOOL_EMAIL_DOMAINS;
// Specifiers in variables, so the type checker leaves the `.ts` paths alone.
const paths = {
  rule: "./new-school-email.ts",
  domains: "./school-email-domains.ts",
  apply: "./school-email-apply.ts",
  signIn: "./school-sign-in.ts",
  personal: "./personal-email.ts",
  types: "../waitlist/types.ts",
};
const rule = (await import(paths.rule)) as typeof import("./new-school-email");
const domains = (await import(paths.domains)) as typeof import("./school-email-domains");
const { applySchoolEmailVerification } = (await import(paths.apply)) as typeof import("./school-email-apply");
const { schoolSignInState } = (await import(paths.signIn)) as typeof import("./school-sign-in");
const { isSchoolAddress } = (await import(paths.personal)) as typeof import("./personal-email");
const { GATE_REFUSALS, isClubLinkRefusal } = (await import(paths.types)) as typeof import("../waitlist/types");

const read = (file: string) => readFileSync(new URL(file, SRC_ROOT), "utf8");
const MIGRATION = read("../supabase/migrations/20261130100000_school_email_only.sql");
type Case = [address: string, allowed: boolean, why: string];
const CASES = JSON.parse(read("lib/auth/new-school-email.cases.json")) as Case[];

/** The body of the SQL rule, comments out. */
const SQL_RULE = MIGRATION.slice(
  MIGRATION.indexOf("create function auth_hooks.is_new_school_email"),
  MIGRATION.indexOf("revoke all on function auth_hooks.is_new_school_email"),
).replace(/--[^\n]*/g, "");

test("the rule gives the shared table's answer for every address", () => {
  assert.ok(CASES.length >= 90);
  assert.equal(new Set(CASES.map(([address]) => address)).size, CASES.length, "no address twice");
  for (const [address, allowed, why] of CASES) {
    assert.equal(rule.isNewSchoolEmail(address), allowed, why);
    assert.equal(rule.newSchoolEmailSystem(address) !== null, allowed, why);
    assert.equal(rule.newSchoolEmailRejection(address) === null, allowed, why);
  }
});

test("the migration carries the same table, word for word, and checks itself against it", () => {
  const inSql = /cases constant jsonb := \$cases\$([\s\S]*?)\$cases\$;/.exec(MIGRATION)?.[1];
  assert.ok(inSql, "the migration has no table");
  assert.equal(inSql.trim(), read("lib/auth/new-school-email.cases.json").trim());
  assert.match(MIGRATION, /auth_hooks\.is_new_school_email\(c ->> 0\) is distinct from \(c ->> 1\)::boolean/);
});

test("both copies of the rule hold the same role names and the same patterns", () => {
  const list = /not in \(([\s\S]*?)\)/.exec(SQL_RULE)?.[1] ?? "";
  assert.deepEqual([...list.matchAll(/'([^']+)'/g)].map((m) => m[1]).sort(), [...rule.ROLE_MAILBOXES].sort());
  assert.match(SQL_RULE, /!~ '-request\$'/);
  assert.ok(SQL_RULE.includes("'^[a-z][a-z0-9]{2,7}@iu[.]edu$'"), "IU");
  assert.ok(SQL_RULE.includes("'^[a-z0-9]+([._-][a-z0-9]+)*@purdue[.]edu$'"), "Purdue");
  // Every comparison is on plain characters, never the database's language:
  // under its own, a look-alike letter can lowercase to an English one.
  assert.equal((SQL_RULE.match(/lower\(/g) ?? []).length, (SQL_RULE.match(/lower\(p_email collate "C"\)/g) ?? []).length);
  assert.match(SQL_RULE, /p_email collate "C" ~ '\^\[!-~\]\+\$'/);
  // Only the owner runs it.
  assert.match(
    MIGRATION,
    /revoke all on function auth_hooks\.is_new_school_email\(text\)\s+from public, anon, authenticated, service_role, supabase_auth_admin;/,
  );
});

test("Purdue's switch matches the database, which can't read it", () => {
  // Turning Purdue off? Write a migration that takes its line out of
  // is_new_school_email as well, and point this test at that file.
  const inSql = domains.enabledSchoolSystems({ purdueEnabled: true }).filter((s) => SQL_RULE.includes(`@${s}[.]edu`));
  assert.deepEqual(domains.enabledSchoolSystems(), inSql);
  // Off, the server and the page refuse Purdue, and say only IU.
  assert.equal(rule.isNewSchoolEmail("demo@purdue.edu", { purdueEnabled: false }), false);
  assert.equal(rule.isNewSchoolEmail("demo@iu.edu", { purdueEnabled: false }), true);
  assert.doesNotMatch(rule.newSchoolEmailRejection("demo@purdue.edu", { purdueEnabled: false })?.error ?? "", /purdue/i);
});

test("SCHOOL_EMAIL_DOMAINS can narrow the rule and never widen it", () => {
  try {
    process.env.SCHOOL_EMAIL_DOMAINS = "iu.edu";
    assert.equal(rule.isNewSchoolEmail("demo@iu.edu"), true);
    assert.equal(rule.isNewSchoolEmail("Demo@IU.edu"), true);
    assert.equal(rule.isNewSchoolEmail("demo@purdue.edu"), false);
    process.env.SCHOOL_EMAIL_DOMAINS = "example.com, sub.iu.edu";
    assert.equal(rule.isNewSchoolEmail("demo@example.com"), false);
    assert.equal(rule.isNewSchoolEmail("demo@sub.iu.edu"), false);
  } finally {
    delete process.env.SCHOOL_EMAIL_DOMAINS;
  }
});

test("a refusal says what to type, in the words each case already had", () => {
  assert.deepEqual(rule.newSchoolEmailRejection("demo@iupui.edu"), domains.schoolEmailRejection("demo@iupui.edu"));
  assert.deepEqual(rule.newSchoolEmailRejection("demo@example.com"), domains.schoolEmailRejection("demo@example.com"));
  const own = rule.newSchoolEmailRejection("demo+tag@iu.edu");
  assert.equal(own?.code, "address_not_allowed");
  assert.equal(
    own?.error,
    "Use your own school email (@iu.edu or @purdue.edu), exactly as your school gave it to you, with nothing added.",
  );
  assert.match(rule.newSchoolEmailRejection("demo+tag@iu.edu", { context: "verify" })?.error ?? "", /Request a new code/);
});

test("isSchoolEmail, and what counts as a personal email, didn't change", () => {
  for (const address of ["demo+tag@iu.edu", "demo@sub.iu.edu", "demo@sub.purdue.edu", "de-mo@iu.edu"]) {
    assert.equal(domains.isSchoolEmail(address), true, address);
    assert.equal(isSchoolAddress(address), true, `${address} can't be added as a personal email`);
  }
  assert.equal(isSchoolAddress("demo@example.com"), false);
});

type Row = { school_email: string | null; school_verified: boolean; school_system: string | null; campus_id: null };
/** Save proof for `email` on an account whose row is `row`; what it answered, looked up and wrote. */
async function prove(email: string, row: Partial<Row> = {}) {
  const state = {
    row: { school_email: null, school_verified: false, school_system: null, campus_id: null, ...row },
    looked: [] as string[],
    writes: [] as Array<Record<string, unknown>>,
  };
  (globalThis as Record<string, unknown>).__nse = state;
  const result = await applySchoolEmailVerification("u-1", email);
  return { result, ...state };
}

test("new proof outside the rule saves nothing and looks nothing up, whichever path it came by", async () => {
  for (const email of ["demo+tag@iu.edu", "demo@sub.purdue.edu", "de-mo@iu.edu", "support@iu.edu", "demo@example.com"]) {
    const { result, looked, writes } = await prove(email);
    assert.equal(result.status, 400, email);
    assert.equal(result.body.ok, false);
    assert.ok(result.body.error && result.body.code);
    assert.deepEqual([looked, writes], [[], []], email);
  }
});

test("new proof inside the rule is checked, then saved with its school", async () => {
  const iu = await prove("demo@iu.edu");
  assert.equal(iu.result.status, 200);
  assert.deepEqual(iu.looked, ["taken", "ban"]);
  assert.equal(iu.writes.length, 1);
  assert.equal(iu.writes[0].school_email, "demo@iu.edu");
  assert.equal(iu.writes[0].school_verified, true);
  assert.equal(iu.writes[0].school_system, "iu");
  assert.equal((await prove("demo.person@purdue.edu")).writes[0].school_system, "purdue");
});

test("an address the account has already verified is still fine, whatever the rule says now", async () => {
  for (const email of ["demo+tag@iu.edu", "demo@sub.purdue.edu", "de-mo@iu.edu"]) {
    const { result, writes } = await prove(email, { school_email: email, school_verified: true, school_system: "iu" });
    assert.equal(result.status, 200, email);
    assert.deepEqual(writes, [], "nothing about it is changed");
  }
  // Only its own address: the same account can't move to another one outside the rule.
  const moved = await prove("other+tag@iu.edu", { school_email: "demo+tag@iu.edu", school_verified: true, school_system: "iu" });
  assert.equal(moved.result.status, 400);
  assert.deepEqual(moved.writes, []);
});

test("a confirmed school sign-in email is proof only inside the rule", async () => {
  const signIn = async (email: string, confirmed = true) => {
    const state = { row: { school_email: null, school_verified: false, school_system: null, campus_id: null }, looked: [], writes: [] };
    (globalThis as Record<string, unknown>).__nse = state;
    const answer = await schoolSignInState({ id: "u-1", email, email_confirmed_at: confirmed ? "2026-11-30T12:00:00Z" : null });
    return { answer, wrote: state.writes.length };
  };
  assert.deepEqual(await signIn("demo@iu.edu"), { answer: "verified", wrote: 1 });
  assert.deepEqual(await signIn("Demo@Purdue.edu"), { answer: "verified", wrote: 1 });
  assert.deepEqual(await signIn("demo@iu.edu", false), { answer: "unconfirmed", wrote: 0 });
  for (const email of ["demo+tag@iu.edu", "demo@sub.iu.edu", "me@example.com"]) {
    assert.deepEqual(await signIn(email), { answer: "not_school", wrote: 0 }, email);
  }
});

test("asking for a code: an already verified address is answered first, and a refused one spends no try", () => {
  const src = read("app/api/auth/school-email/request/route.ts");
  const at = (needle: string) => {
    const i = src.indexOf(needle);
    assert.ok(i > 0, needle);
    return i;
  };
  const already = at("alreadyVerified: true");
  const refused = at("newSchoolEmailRejection(typed)");
  assert.ok(already < refused, "already verified comes first");
  assert.ok(refused < at("await rateLimit(`school-email:"), "before the limits");
  assert.ok(refused < at("await schoolIdentityConflict("), "before any lookup of other accounts");
});

test("the gate checks the address before anything can be claimed, and changes nothing else", () => {
  const gateOf = (sql: string) => {
    const from = sql.indexOf("create or replace function auth_hooks.hook_waitlist_gate(event jsonb)");
    assert.ok(from >= 0);
    return sql.slice(from, sql.indexOf("\n$$;\n", from));
  };
  const gate = gateOf(MIGRATION);
  const step = /\n {2}-- School email only \(20261130100000\)\.[\s\S]*?\n {2}end if;\n/.exec(gate)?.[0];
  assert.ok(step, "the step is there");
  assert.match(step, /not auth_hooks\.is_new_school_email\(v_user ->> 'email'\)/);
  assert.match(step, /public\.signup_allowlist a where a\.email = v_email/);
  assert.match(step, /\[vibe:school_email_only\]/);
  assert.ok(gate.indexOf(step) < gate.indexOf("auth_hooks.club_link_claim("), "before the club link");
  assert.ok(gate.indexOf(step) < gate.indexOf("public.signup_is_open()"), "before the open switch");
  // Take the step out and it is the old gate, letter for letter.
  assert.equal(gate.replace(step, ""), gateOf(read("../supabase/migrations/20261029100000_signup_master_code.sql")));
});

test("the page knows the gate's answer, and sends the cursor to the address, never to an access code", () => {
  assert.ok((GATE_REFUSALS as readonly string[]).includes("school_email_only"));
  assert.equal(isClubLinkRefusal("school_email_only"), false);
  const form = read("app/auth/signup/signup-form.tsx");
  const address = form.indexOf('if (refusal === "school_email_only" || refusal === "access_code_school_email") {');
  assert.ok(address > 0 && address < form.indexOf("setCodeShown(true);"), "handled before the access code field opens");
});
