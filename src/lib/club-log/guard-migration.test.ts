/**
 * Drift test for 20261210130000_club_log_guard.sql, read as text (Dec 10,
 * 2026). The file was applied twice on the local stack (its own pre-flight
 * and post-check passed; anon over /rest/v1/rpc got 42501 from both helpers),
 * and its behaviour probes were mutation-tested: a guard on the role setting
 * alone (20261210120000's), or no guard, fails the post-check. These keep a
 * later edit from quietly undoing that.
 *
 * Run with:
 *   node --test src/lib/club-log/guard-migration.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const root = new URL("../../../", import.meta.url);
const read = (file: string) => readFileSync(new URL(file, root), "utf8");
/** What Postgres runs: the file without its `--` notes, spaces squeezed, lower case. */
const squash = (sql: string) => sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim().toLowerCase();

const RAW = read("supabase/migrations/20261210130000_club_log_guard.sql");
const code = squash(RAW);
const OLD = squash(read("supabase/migrations/20261207120000_club_log.sql"));

const GUARD =
  "if pg_trigger_depth() = 0 and current_setting('role', true) in ('anon', 'authenticated') then " +
  "raise exception 'not allowed' using errcode = '42501'; end if;";

/** The md5s the file pins: 20261207120000's bodies, then this file's. */
const OLD_MD5 = { log: "b83aa9c399cb0736144e2bceec5325ad", title: "bc86050146df9637dfd9ba573a3a1c7e" };
const NEW_MD5 = { log: "b2e83afda6b1b273d05b0d533c97149d", title: "c323b1b855a69bbee04efec505b70d8a" };

/** The dollar-quoted body of `create or replace function public.<name>(` in a squashed file. */
function body(sql: string, name: string): string {
  const at = sql.indexOf(`create or replace function public.${name}(`);
  assert.ok(at >= 0, `${name} is created`);
  const m = /as \$\$([\s\S]*?)\$\$;/.exec(sql.slice(at));
  assert.ok(m, `${name} has a $$ body`);
  return m[1].trim();
}

test("one transaction, lock timeout first, PostgREST told at the end", () => {
  assert.ok(code.startsWith("begin; set local lock_timeout = '5s';"));
  assert.equal((code.match(/\bcommit;/g) ?? []).length, 1);
  assert.ok(code.endsWith("notify pgrst, 'reload schema'; commit;"));
});

test("club_log_by_session: the guard is the first statement, outside the block that swallows errors", () => {
  const b = body(code, "club_log_by_session");
  assert.ok(b.startsWith(`declare v_actor uuid := (select auth.uid()); begin ${GUARD} begin `), b.slice(0, 260));
  assert.ok(b.endsWith("exception when others then raise warning 'club_log: % not written (%)', p_kind, sqlstate; end; end"));
  assert.equal(b.indexOf("exception when others") > b.indexOf(GUARD), true);
});

test("club_log_by_session: below the guard, 20261207120000's body unchanged", () => {
  const old = body(OLD, "club_log_by_session");
  const oldStmts = /^declare v_actor uuid := \(select auth\.uid\(\)\); begin ([\s\S]*) end$/.exec(old);
  assert.ok(oldStmts, "the old body's shape");
  const now = body(code, "club_log_by_session").replace(`${GUARD} `, "");
  assert.equal(now, `declare v_actor uuid := (select auth.uid()); begin begin ${oldStmts[1]} end; end`);
});

test("club_log_by_session stays SECURITY DEFINER with an empty search_path", () => {
  const at = code.indexOf("create or replace function public.club_log_by_session(");
  const head = code.slice(at, code.indexOf(" as $$", at));
  assert.equal(head, "create or replace function public.club_log_by_session( p_org uuid, p_kind text, p_subject uuid, p_detail jsonb) returns void language plpgsql security definer set search_path to ''");
});

test("club_log_event_title: the guard, then 20261207120000's expression; stable, invoker", () => {
  const old = body(OLD, "club_log_event_title");
  const expr = /^select (.*)$/.exec(old);
  assert.ok(expr, "the old SQL body is one select");
  assert.equal(body(code, "club_log_event_title"), `begin ${GUARD} return ${expr[1]}; end`);
  assert.ok(code.includes("create or replace function public.club_log_event_title(p_title text) returns text language plpgsql stable set search_path to '' as $$"));
});

test("grants follow the standing rule: EXECUTE to every API role, no revoke from one", () => {
  for (const sig of ["public.club_log_by_session(uuid, text, uuid, jsonb)", "public.club_log_event_title(text)"]) {
    assert.ok(code.includes(`revoke all on function ${sig} from public;`), `${sig}: PUBLIC off`);
    assert.ok(code.includes(`grant execute on function ${sig} to anon, authenticated, service_role;`), `${sig}: granted`);
  }
  assert.ok(!/revoke[^;]*from[^;]*(anon|authenticated|service_role)/.test(code), "never a revoke from an API role");
});

test("the md5s agree between the pre-flight and the post-check, and with 20261207120000's", () => {
  // Pre-flight: the old body or this file's (a second run). Post-check: this file's only.
  assert.ok(code.includes(`if got not in ('${OLD_MD5.log}', '${NEW_MD5.log}') then`));
  assert.ok(code.includes(`if got not in ('${OLD_MD5.title}', '${NEW_MD5.title}') then`));
  assert.ok(code.includes(`if got <> '${NEW_MD5.log}' then`));
  assert.ok(code.includes(`if got <> '${NEW_MD5.title}' then`));
  // The header's prod pre-flight names the same old md5s.
  assert.ok(RAW.includes(OLD_MD5.log) && RAW.includes(OLD_MD5.title));
  assert.ok(!RAW.includes("@@"), "no placeholder left");
});

test("the owner is the applying role: shown in the prod pre-flight, checked before and after", () => {
  // create or replace keeps the owner, so a helper owned by another role must
  // stop the file before it changes anything, not at the post-check.
  assert.ok(RAW.includes("pg_get_userbyid(p.proowner), p.proacl"), "the prod pre-flight shows the owner");
  assert.ok(code.includes("where p.oid in (f_log, f_title) and pg_get_userbyid(p.proowner) <> current_user;"));
  assert.ok(code.indexOf("<> current_user;") < code.indexOf("create or replace function public.club_log_by_session("));
  assert.equal((code.match(/and pg_get_userbyid\(p\.proowner\) = current_user\) then/g) ?? []).length, 2);
  assert.ok(!code.includes("'postgres'::regrole"), "no fixed owner");
});

test("the post-check's standing rule has no exception by name", () => {
  assert.ok(code.includes("format_type(p.prorettype, null) not in ('trigger', 'event_trigger')"));
  assert.ok(!/proname not in/.test(code), "no function is excepted by name");
});

test("behaviour probes: refused for anon and authenticated, run for the service role, the trigger path writes", () => {
  assert.ok(code.includes("foreach api in array array['anon', 'authenticated'] loop"));
  assert.ok(code.includes("exception when insufficient_privilege then state := 'refused';"));
  // Never call as an API role without EXECUTE (that call crashes the backend).
  assert.ok(code.indexOf("lacks execute; not probing") < code.indexOf("execute format('set local role %i', api);"));
  assert.ok(code.includes("set local role service_role; perform public.club_log_by_session("));
  assert.ok(code.includes("set local role authenticated; delete from public.events where id = eid;"));
  assert.ok(code.includes("l.kind = 'event_cancelled' and l.detail = '{\"title\": \"guard probe\"}'::jsonb"));
  // Every probe rolls itself back with the private SQLSTATE.
  assert.equal((code.match(/when sqlstate 'p0c16' then state := sqlerrm;/g) ?? []).length, 3);
});

test("the public repo gets no ids or addresses", () => {
  assert.ok(!/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(RAW), "no uuid literal");
  assert.ok(!/@[a-z0-9-]+\.[a-z]{2,}/i.test(RAW), "no email address");
});
