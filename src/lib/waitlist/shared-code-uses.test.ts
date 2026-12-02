/**
 * Shared access codes count their places in a private table (Dec 2026,
 * supabase/migrations/20261202120000_safety_rules.sql). These read the
 * migration itself; the behaviour (Auth, two sign-ups at once, the server's
 * claim) is checked on a local database and in the migration's own
 * post-check.
 *
 *  - the gate's step 4b is changed in place, and only there: its old count
 *    and its old yes are each found exactly once in the gate as
 *    20261130100000 wrote it, behind that gate's fingerprint;
 *  - the new count never reads an account's own details;
 *  - the tables are private, and the claim refuses browser roles inside.
 *
 * Run with:
 *   node --test src/lib/waitlist/shared-code-uses.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const REPO_ROOT = new URL("../../../", import.meta.url);
const read = (file: string) => readFileSync(new URL(file, REPO_ROOT), "utf8");
const MIGRATION = read("supabase/migrations/20261202120000_safety_rules.sql");
const GATE_BEFORE = (() => {
  const src = read("supabase/migrations/20261130100000_school_email_only.sql");
  return src.slice(src.indexOf("create or replace function auth_hooks.hook_waitlist_gate"), src.indexOf("comment on function auth_hooks.hook_waitlist_gate"));
})();

const quoted = (name: string) => {
  const m = new RegExp(`${name} constant text := \\$(old|new)\\$([\\s\\S]*?)\\$\\1\\$;`).exec(MIGRATION);
  assert.ok(m, name);
  return m[2];
};

test("step 4b is replaced in place: its count and its yes, each found once, behind the gate's fingerprint", () => {
  for (const name of ["old_count", "old_yes"]) {
    const text = quoted(name);
    assert.equal(GATE_BEFORE.split(text).length - 1, 1, `${name} is in the gate exactly once`);
  }
  assert.match(MIGRATION, /md5\(def\) is distinct from '492991f27510d602b0ea7dedacfa207a'/);
  assert.match(MIGRATION, /execute replace\(replace\(def, old_count, new_count\), old_yes, new_yes\);/);
  assert.match(MIGRATION, /length\(def\) - length\(replace\(def, old_count, ''\)\)\) <> length\(old_count\)/);
});

test("the new count reads the recorded uses and held places, never an account's own details", () => {
  const count = quoted("new_count");
  assert.equal(count.includes("raw_user_meta_data"), false);
  assert.match(count, /from public\.signup_code_uses x\s+where x\.code_id = mc\.id/);
  assert.match(count, /from public\.signup_code_pending p\s+where p\.code_id = mc\.id/);
  // Only the one count changed: the rest of the yes is the old one.
  assert.ok(quoted("new_yes").endsWith(quoted("old_yes")));
  // A held place is keyed by a hash of the address, never the address.
  assert.match(quoted("new_yes"), /encode\(sha256\(convert_to\(v_email, 'UTF8'\)\), 'hex'\)/);
});

test("the tables are private; deleting an account keeps its place", () => {
  assert.match(MIGRATION, /revoke all on table public\.signup_code_uses from public, anon, authenticated, service_role;\s+grant select on table public\.signup_code_uses to service_role;/);
  assert.match(MIGRATION, /revoke all on table public\.signup_code_pending from public, anon, authenticated, service_role;\s+comment/);
  const table = /create table if not exists public\.signup_code_uses \(([\s\S]*?)\n\);/.exec(MIGRATION)?.[1] ?? "";
  assert.match(table, /user_id uuid not null,/);
  assert.equal(/references public\.users|references auth\.users/.test(table), false, "no link to the account");
  assert.match(table, /primary key \(code_id, user_id\)/);
});

test("recording a use never blocks an account", () => {
  const fn = MIGRATION.slice(MIGRATION.indexOf("create or replace function auth_hooks.signup_code_record()"), MIGRATION.indexOf("drop trigger if exists signup_code_record"));
  assert.match(fn, /exception when others then\s+raise warning 'signup_code_record: skipped/);
  assert.match(MIGRATION, /after insert on auth\.users\s+for each row when \(new\.raw_user_meta_data \? 'access_code_hash'\)/);
});

test("the server's claim: service role only, refused inside, under the code's row lock", () => {
  const fn = MIGRATION.slice(MIGRATION.indexOf("create or replace function public.signup_code_claim"), MIGRATION.indexOf("comment on function public.signup_code_claim"));
  assert.match(fn, /if current_setting\('role', true\) in \('anon', 'authenticated'\) then\s+raise exception 'not allowed' using errcode = '42501';/);
  assert.match(fn, /from public\.signup_master_codes m where m\.code_hash = v_hash\s+for update;/);
  assert.match(fn, /u\.created_at > now\(\) - interval '1 hour'/);
  assert.match(MIGRATION, /grant execute on function public\.signup_code_claim\(text, uuid\) to anon, authenticated, service_role;/);
});
