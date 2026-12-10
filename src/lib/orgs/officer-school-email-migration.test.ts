/**
 * Drift test for 20261210150000_officer_school_email.sql, read as text (Dec
 * 10, 2026). The file was applied twice on the local stack (its pre-flight,
 * post-check and 33 behaviour steps passed; a service-role REST insert of an
 * unconfirmed officer got P0001 with the tag), and its behaviour probe was
 * mutation-tested: refusing only when the old role was a plain member, firing
 * on UPDATE OF role alone, no rule, or a service_role exemption each fail the
 * post-check. These keep a later edit from quietly undoing that.
 *
 * Run with:
 *   node --test src/lib/orgs/officer-school-email-migration.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const root = new URL("../../../", import.meta.url);
const read = (file: string) => readFileSync(new URL(file, root), "utf8");
/** What Postgres runs: the file without its `--` notes, spaces squeezed, lower case. */
const squash = (sql: string) => sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim().toLowerCase();

const RAW = read("supabase/migrations/20261210150000_officer_school_email.sql");
const code = squash(RAW);

/** md5(pg_get_functiondef) of the trigger function as this file makes it. */
const FN_MD5 = "95b2a8610fdf509acc729d86f4fdfcd3";
const TAG = "[vibe:officer_needs_school_email]";

/** The dollar-quoted body of the trigger function. */
function fnBody(): string {
  const at = code.indexOf("create or replace function public.org_members_officer_school_email()");
  assert.ok(at >= 0, "the function is created");
  const m = /as \$\$([\s\S]*?)\$\$;/.exec(code.slice(at));
  assert.ok(m, "the function has a $$ body");
  return m[1].trim();
}

test("one transaction, lock timeout first, PostgREST told at the end", () => {
  assert.ok(code.startsWith("begin; set local lock_timeout = '5s';"));
  assert.equal((code.match(/\bcommit;/g) ?? []).length, 1);
  assert.ok(code.endsWith("notify pgrst, 'reload schema'; commit;"));
});

test("the function: a SECURITY DEFINER plpgsql trigger function with an empty search_path", () => {
  assert.ok(
    code.includes(
      "create or replace function public.org_members_officer_school_email() returns trigger language plpgsql security definer set search_path to '' as $$"
    )
  );
  // No comments inside the body: the connector once dropped them and the md5 must match.
  const at = RAW.indexOf("as $$");
  const end = RAW.indexOf("$$;", at);
  assert.ok(!RAW.slice(at, end).includes("--"), "no comment inside the body");
});

test("the rule: officer ranks, a grant is checked, a demotion or same role is not", () => {
  const b = fnBody();
  assert.ok(b.includes("v_new integer := case new.role when 'owner' then 2 when 'admin' then 1 else 0 end;"));
  assert.ok(b.includes("if v_new = 0 then return new; end if;"), "a plain member is never checked");
  assert.ok(
    b.includes(
      "if tg_op = 'update' then v_old := case old.role when 'owner' then 2 when 'admin' then 1 else 0 end; " +
        "if v_new <= v_old and new.user_id = old.user_id and new.org_id = old.org_id then return new; end if; end if;"
    ),
    "only a move up, or onto another person or club, is checked"
  );
  assert.ok(
    b.includes("if coalesce((select u.school_verified from public.users u where u.id = new.user_id), false) then return new; end if;"),
    "a missing users row counts as unconfirmed"
  );
  assert.ok(b.endsWith(`raise exception using errcode = 'p0001', message = '${TAG} running a club needs a confirmed school email.'; end`));
});

test("no bypass: nothing in the function looks at who is writing", () => {
  const b = fnBody();
  for (const s of ["current_setting", "current_user", "session_user", "service_role", "auth.uid", "auth.role", "pg_trigger_depth"]) {
    assert.ok(!b.includes(s), `the rule does not read ${s}`);
  }
});

test("the trigger: BEFORE INSERT OR UPDATE OF role, user_id, org_id, for each row", () => {
  assert.ok(
    code.includes(
      "drop trigger if exists org_members_officer_school_email on public.org_members; " +
        "create trigger org_members_officer_school_email before insert or update of role, user_id, org_id on public.org_members " +
        "for each row execute function public.org_members_officer_school_email();"
    )
  );
  // The post-check compares the catalog's own words.
  assert.ok(RAW.includes("'CREATE TRIGGER org_members_officer_school_email BEFORE INSERT OR UPDATE OF role, user_id, org_id ON public.org_members FOR EACH ROW EXECUTE FUNCTION org_members_officer_school_email() enabled=O'"));
});

test("the md5 is pinned in the pre-flight (a second run), the post-check and the header", () => {
  assert.equal((code.match(new RegExp(`if got <> '${FN_MD5}' then`, "g")) ?? []).length, 2);
  assert.ok(RAW.includes(`[${FN_MD5} | t | postgres`), "the header's post-check names it");
  assert.ok(!RAW.includes("@@"), "no placeholder left");
});

test("pre-flight: the column, the role CHECK, the owner, and nobody grandfathered", () => {
  const pre = code.slice(code.indexOf("do $$"), code.indexOf("create or replace function"));
  assert.ok(pre.includes("a.attname = 'school_verified' and not a.attisdropped and a.attnotnull and a.atttypid = 'boolean'::regtype"));
  assert.ok(pre.includes("'check ((role = any (array[''owner''::text, ''admin''::text, ''member''::text])))'"));
  assert.ok(pre.includes("<> current_user then"), "the function's owner is the applying role");
  assert.ok(pre.includes("where m.role in ('owner', 'admin') and not coalesce(u.school_verified, false); if n > 0 then raise exception"));
});

test("post-check: the standing rule, and still no unconfirmed owner or officer", () => {
  assert.ok(code.includes("format_type(p.prorettype, null) not in ('trigger', 'event_trigger')"));
  assert.ok(!/proname not in/.test(code), "no function is excepted by name");
  assert.ok(code.includes("an unconfirmed account holds an owner or officer row;"));
});

test("grants: no new callable function, never a revoke or grant on an API role", () => {
  assert.equal((code.match(/create or replace function/g) ?? []).length, 1);
  assert.ok(!/\brevoke\b/.test(code), "nothing revoked");
  assert.ok(!/\bgrant\b/.test(code), "a trigger function keeps its default grants");
});

test("behaviour probe: the refusals and the passes it must see", () => {
  const want: Array<[string, string]> = [
    ["insert as officer, unconfirmed", "refused"],
    ["insert as owner, unconfirmed", "refused"],
    ["insert as member, unconfirmed", "ok"],
    ["member -> officer, unconfirmed", "refused"],
    ["service_role: member -> officer, unconfirmed", "refused"],
    ["service_role: insert as owner, unconfirmed", "refused"],
    ["service_role: member -> officer, confirmed", "ok"],
    ["officer -> owner, confirmed", "ok"],
    ["owner -> officer (a demotion)", "ok"],
    ["officer -> owner, no longer confirmed", "refused"],
    ["a title, no longer confirmed", "ok"],
    ["an officer row moved to q", "refused"],
    ["officer -> member (a demotion)", "ok"],
    ["removed", "ok"],
    ["the setup link, unconfirmed", "refused"],
    ["the link stays unused, no club", "true"],
    ["the setup link, confirmed", "ok"],
    ["p owns the new club", "true"],
    ["an owner row moved to another club", "refused"],
  ];
  for (const [what, expected] of want) {
    const at = code.indexOf(`array['${what}',`);
    assert.ok(at >= 0, `the probe has "${what}"`);
    const m = /'(ok|refused|true)'\]/.exec(code.slice(at));
    assert.ok(m, `"${what}" has an expected outcome`);
    assert.equal(m[1], expected, `"${what}" expects ${expected}`);
  }
  // 'refused' means this file's own tag, nothing else.
  assert.ok(code.includes(`when sqlstate 'p0001' then got := case when sqlerrm like '${TAG} %' then 'refused'`));
  // Everything rolls back with the private SQLSTATE, and nothing is left behind.
  assert.ok(code.includes("raise exception using errcode = 'p0c17', message = coalesce(nullif(bad, ''), 'ok');"));
  assert.ok(code.includes("exception when sqlstate 'p0c17' then bad := sqlerrm; end;"));
  assert.ok(code.includes("or current_setting('role', true) is distinct from r0 then"));
});

test("the public repo gets no ids or addresses", () => {
  assert.ok(!/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(RAW), "no uuid literal");
  assert.ok(!/@[a-z0-9-]+\.[a-z]{2,}/i.test(RAW), "no email address");
});
