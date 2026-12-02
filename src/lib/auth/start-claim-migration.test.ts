/**
 * The quick start's shared codes use the sign-up gate's own count (Dec 2,
 * 2026). These read the migrations as text, so a later edit can't quietly
 * split the count again:
 *
 *  - public.start_claim (20261202100000) never reads an account's own
 *    details; its shared-code step asks public.signup_code_claim, the claim
 *    that counts recorded uses and places the gate is holding, under the
 *    code's row lock (20261202120000);
 *  - a probe asks the same claim and then takes it back, so it keeps nothing;
 *  - public.start_release gives this account's shared-code place back, and
 *    only this account's;
 *  - the trigger that records old-form sign-ups skips accounts with a
 *    sign-in ID, so a quick-start account is never counted before the claim;
 *  - who may call what: the server-only functions keep EXECUTE for every API
 *    role and refuse browser roles inside (the standing rule of
 *    20260922090000), and trigger functions grant EXECUTE to no API role.
 *
 * The behaviour itself (a quick start and an old-form sign-up at once, five
 * quick starts on three places, an undo, a retry, a code that's off or
 * ended) runs on a local database, and in 20261202120000's post-check.
 *
 * Run with:
 *   node --test src/lib/auth/start-claim-migration.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (file: string) => readFileSync(new URL(`../../../supabase/migrations/${file}`, import.meta.url), "utf8");
const START = read("20261202100000_start_codes_and_links.sql");
const MESSAGES = read("20261202110000_message_requests_and_new_account_limits.sql");
const SAFETY = read("20261202120000_safety_rules.sql");

/** The text of one function, from its `create or replace` to the `$$;` that ends it. */
function fn(src: string, name: string): string {
  const start = src.indexOf(`create or replace function ${name}`);
  assert.ok(start >= 0, name);
  const end = src.indexOf("\n$$;", start);
  assert.ok(end > start, name);
  return src.slice(start, end);
}

const CLAIM = fn(START, "public.start_claim");
const RELEASE = fn(START, "public.start_release");
const RECORD = fn(SAFETY, "auth_hooks.signup_code_record");
const SHARED_CLAIM = fn(SAFETY, "public.signup_code_claim");

test("start_claim never reads an account's own details for a shared code", () => {
  assert.equal(/raw_user_meta_data|access_code_hash/.test(CLAIM), false);
  assert.equal(/from auth\.users u\s+where u\.raw_user_meta_data/.test(CLAIM), false, "no count of accounts");
});

test("the shared-code step asks the gate's claim, and a probe keeps nothing", () => {
  const step = CLAIM.slice(CLAIM.indexOf("-- 4b."), CLAIM.indexOf("-- 5. Why not"));
  assert.match(step, /if exists \(select 1 from public\.signup_master_codes m where m\.code_hash = v_hash\) then/);
  // Before 20261202120000: try again, never a guess.
  assert.match(step, /to_regprocedure\('public\.signup_code_claim\(text,uuid\)'\) is null then\s+return jsonb_build_object\('ok', false, 'why', 'unavailable'\);/);
  // The probe: the same claim inside a block that always undoes itself.
  assert.match(
    step,
    /if coalesce\(p_probe, false\) then\s+begin\s+v_said := public\.signup_code_claim\(v_code, p_user\);\s+raise exception using errcode = 'VB003'[^;]*;\s+exception when sqlstate 'VB003' then\s+null;\s+end;\s+else\s+v_said := public\.signup_code_claim\(v_code, p_user\);\s+end if;/,
  );
  assert.match(step, /if v_said = 'ok' then\s+return jsonb_build_object\('ok', true, 'via', 'shared'\);/);
  assert.match(step, /elsif v_said = 'full' then\s+return jsonb_build_object\('ok', false, 'why', 'access_code_full'\);/);
  // Nothing else in the step writes.
  assert.equal(/\b(update|insert|delete)\b/i.test(step.replace(/--[^\n]*/g, "")), false);
});

test("the claim it asks is the gate's count, under the code's row lock, and writes only on a yes", () => {
  assert.match(SHARED_CLAIM, /from public\.signup_master_codes m where m\.code_hash = v_hash\s+for update;/);
  assert.match(SHARED_CLAIM, /from public\.signup_code_uses x\s+where x\.code_id = mc\.id/);
  assert.match(SHARED_CLAIM, /from public\.signup_code_pending p\s+where p\.code_id = mc\.id and p\.approved_at > now\(\) - interval '15 minutes'/);
  // Off or ended, or full: answered before anything is written.
  const firstWrite = SHARED_CLAIM.indexOf("insert into public.signup_code_uses");
  assert.ok(SHARED_CLAIM.indexOf("mc.off_at is not null or mc.expires_at <= now()") < firstWrite);
  assert.ok(SHARED_CLAIM.indexOf("return 'full';") < firstWrite);
  // Asked again for the same account: still one place.
  assert.match(SHARED_CLAIM, /where x\.code_id = mc\.id and x\.user_id = p_user\) then\s+return 'ok';/);
});

test("the undo gives back this account's shared-code place and the tally, nothing else", () => {
  assert.match(
    RELEASE,
    /with gone as \(\s+delete from public\.signup_code_uses x where x\.user_id = p_user returning x\.code_id\)\s+update public\.signup_master_codes m\s+set approvals = greatest\(m\.approvals - 1, 0\)\s+where m\.id in \(select g\.code_id from gone g\);/,
  );
  // Only for an account with a sign-in ID, checked before any change.
  assert.ok(RELEASE.indexOf("@signin[.]vibe[.]invalid$") < RELEASE.indexOf("delete from public.club_link_uses"));
  // A normal deletion keeps the place: the uses table has no link to the account.
  const table = /create table if not exists public\.signup_code_uses \(([\s\S]*?)\n\);/.exec(SAFETY)?.[1] ?? "";
  assert.equal(/references (public|auth)\.users/.test(table), false);
});

test("an account with a sign-in ID never gets a place from the trigger", () => {
  assert.match(
    RECORD,
    /if v_hash ~ '\^\[0-9a-f\]\{64\}\$'\s+and lower\(coalesce\(new\.email, ''\)\) !~ '\^\[0-9a-f\]\{32\}@signin\[\.\]vibe\[\.\]invalid\$' then/,
  );
});

test("the post-checks run the quick start's shared-code step end to end", () => {
  const check = SAFETY.slice(SAFETY.indexOf("-- 6. POST-CHECK"));
  for (const want of [
    "public.start_claim(four, quick_code, null, true)",
    "public.start_claim(five, quick_code, null, false)",
    "perform public.start_release(four);",
    "a sign-in ID account got a place from the trigger",
    "the quick start took a place the gate was holding",
    "a turned-off code gave",
  ]) {
    assert.ok(check.includes(want), want);
  }
  assert.match(SAFETY, /to_regprocedure\('public\.start_claim\(uuid,text,text,boolean\)'\) is null/, "100000 must come first");
});

test("who may call what: the standing rule for server-only functions, nothing for trigger functions", () => {
  // Server-only functions reachable over REST: every API role keeps EXECUTE,
  // never PUBLIC, and browser roles are refused inside.
  for (const [src, signature, body] of [
    [START, "public.start_claim(uuid, text, text, boolean)", CLAIM],
    [START, "public.start_release(uuid)", RELEASE],
    [SAFETY, "public.signup_code_claim(text, uuid)", SHARED_CLAIM],
    [MESSAGES, "public.dm_start(uuid, uuid)", fn(MESSAGES, "public.dm_start")],
  ] as const) {
    const sig = signature.replace(/[().]/g, (c) => `\\${c}`);
    assert.match(src, new RegExp(`revoke all on function ${sig} from public;`), signature);
    assert.match(src, new RegExp(`grant execute on function ${sig} to anon, authenticated, service_role;`), signature);
    assert.match(body, /if current_setting\('role', true\) in \('anon', 'authenticated'\) then\s+raise exception 'not allowed' using errcode = '42501';/, signature);
  }
  // Trigger functions: no API role.
  for (const name of [
    "dm_requests_member_added",
    "dm_requests_member_accepted",
    "dm_requests_member_left",
    "dm_requests_message_sent",
    "connections_new_account_limit",
  ]) {
    assert.match(MESSAGES, new RegExp(`revoke all on function public\\.${name}\\(\\) from public, anon, authenticated;`), name);
    assert.equal(new RegExp(`grant execute on function public\\.${name}\\(`).test(MESSAGES), false, name);
  }
});
