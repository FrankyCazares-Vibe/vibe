/**
 * Drift tests for 20261215200000_term_rules.sql, read as text (Dec 15, 2026).
 * The file was applied twice on the local stack; its own post-check proves the
 * behaviour there (65 steps, rolled back), and each of ten broken copies of it
 * failed that check. These keep a later edit from quietly undoing it:
 *   - every body it restates is the one its file left, changed only where the
 *     spec says (handoffs/2026-12-15-term-rules/SPEC.md);
 *   - the pre-flight accepts exactly the old body (with or without its `--`
 *     lines) or this file's, and the post-check pins this file's;
 *   - every inline "kept out" copy is event_part_state's kept_out arm.
 *
 * Run with:
 *   node --test src/lib/events/term-rules-migration.test.ts
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

const dir = new URL("../../../supabase/migrations/", import.meta.url);
const read = (file: string) => readFileSync(new URL(file, dir), "utf8");
/** What Postgres runs: no `--` notes, spaces squeezed, lower case. */
const squash = (sql: string) => sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim().toLowerCase();
const md5 = (s: string) => createHash("md5").update(s).digest("hex");
/** The body as production's connector stores it: whole `--` lines dropped. */
const noNotes = (s: string) => s.replace(/^[ \t]*--[^\n]*\n/gm, "");
/** The same under a greedy strip: each `--` to end of line and the whitespace before it. */
const noNotesGreedy = (s: string) => s.replace(/\s*--[^\n]*/g, "");

const FILE = "20261215200000_term_rules.sql";
const RAW = read(FILE);
const code = squash(RAW);

/** A function's body between its dollar quotes, exactly as `file` has it (= prosrc). */
function rawBody(file: string, name: string): string {
  const text = read(file);
  const at = text.search(new RegExp(`create (?:or replace )?function public\\.${name}\\(`));
  assert.ok(at >= 0, `${name} is in ${file}`);
  const tag = /as (\$[a-z]*\$)/.exec(text.slice(at))?.[1];
  assert.ok(tag, `${name}: its dollar quote`);
  const open = text.indexOf(`as ${tag}`, at) + 3 + tag.length;
  return text.slice(open, text.indexOf(`${tag};`, open));
}

const ER = "20261211180000_event_requests.sql";
/** Restated: [name, signature as pinned, the file it was copied from]. */
const RESTATED = [
  ["queue_event_reminders", "timestamptz", "20261210120000_event_reminders.sql"],
  ["event_checkin_mark", "uuid,uuid", "20261019120000_event_checkins.sql"],
  ["event_checkin_unmark", "uuid,uuid", "20261019120000_event_checkins.sql"],
  ["event_checkin_clear", "uuid", "20261019120000_event_checkins.sql"],
  ["org_members_drop_club_access", "", "20260928100000_club_membership_rules.sql"],
  ["org_members_event_access_on_leave", "", ER],
  ["events_admission_grandfather", "", ER],
] as const;
/** Leaned on, never restated here: [name, signature, its file]. */
const PINNED = [
  ["event_part_state", "uuid,uuid", ER],
  ["event_audience_ok", "uuid,uuid", ER],
  ["blocks_drop_club_event_access", "", ER],
  ["event_prune_audience", "uuid,uuid", ER],
  ["run_event_reminders", "", "20261210120000_event_reminders.sql"],
  ["push_on_notification_insert", "", "20260924120000_push_notifications.sql"],
] as const;
const MINE = [...RESTATED.map(([n]) => n), "org_members_role_drop_kept_out"];

/** The pin lists: every `('public.<name>(<sig>)', array[...]` line. */
function pins(name: string, sig: string): string[][] {
  const re = new RegExp(`\\('public\\.${name}\\(${sig}\\)',\\s*array\\[([^\\]]*)\\]`, "g");
  return [...RAW.matchAll(re)].map((m) => [...m[1].matchAll(/'([0-9a-f]{32})'/g)].map((x) => x[1]));
}
const old = (name: string, file: string) => {
  const raw = rawBody(file, name);
  return [...new Set([md5(raw), md5(noNotes(raw)), md5(noNotesGreedy(raw))])];
};

test("one transaction, lock timeout first, PostgREST told at the end", () => {
  assert.ok(code.startsWith("begin; set local lock_timeout = '5s';"));
  assert.equal((code.match(/\bbegin;/g) ?? []).length, 1);
  assert.equal((code.match(/\bcommit;/g) ?? []).length, 1);
  assert.ok(code.endsWith("notify pgrst, 'reload schema'; commit;"));
  assert.ok(code.includes("raise exception using errcode = 'p0c41'") && code.includes("exception when sqlstate 'p0c41' then bad := sqlerrm;"));
  assert.ok(!RAW.includes("\\u"), "no backslash-u: the connector decodes it");
  assert.doesNotMatch(code, /\b(revoke|grant|alter table|drop function|create policy)\b/);
});

test("every body: no comment inside, SECURITY DEFINER on an empty search_path, pinned before and after", () => {
  for (const name of MINE) {
    const raw = rawBody(FILE, name);
    assert.ok(!raw.includes("--") && !raw.includes("/*"), `${name}: the connector drops comments`);
    const head = code.slice(code.indexOf(`create or replace function public.${name}(`));
    assert.match(head.slice(0, head.indexOf("as $$")), /security definer set search_path = '' $/, name);
    const sig = RESTATED.find(([n]) => n === name)?.[1] ?? "";
    const [pre, post] = pins(name, sig);
    assert.deepEqual(post, [md5(raw)], `${name}: the post-check pins this file's body`);
    assert.equal(pre.at(-1), md5(raw), `${name}: a second run is let through`);
  }
});

test("the pre-flight lets through the old body only as its file left it, or without its notes (either strip)", () => {
  for (const [name, sig, file] of RESTATED) {
    assert.deepEqual(pins(name, sig)[0], [...old(name, file), md5(rawBody(FILE, name))], name);
  }
  for (const [name, sig, file] of PINNED) {
    assert.deepEqual(pins(name, sig), [old(name, file), old(name, file)], `${name}: unchanged, pinned twice`);
  }
});

test("reminders (call 18): Going and Interested, and nothing else moved", () => {
  const was = squash(rawBody("20261210120000_event_reminders.sql", "queue_event_reminders"));
  assert.equal(was.split("r.status = 'going'").length, 2);
  assert.equal(squash(rawBody(FILE, "queue_event_reminders")), was.replace("r.status = 'going'", "r.status in ('going', 'maybe')"));
});

test("unmark and clear refuse a hidden event; nothing else moved", () => {
  for (const name of ["event_checkin_unmark", "event_checkin_clear"]) {
    const was = squash(rawBody("20261019120000_event_checkins.sql", name));
    const from = "from public.events e where e.id = p_event_id)";
    assert.equal(was.split(from).length, 2, name);
    assert.equal(squash(rawBody(FILE, name)), was.replace(from, "from public.events e where e.id = p_event_id and e.deleted_at is null)"), name);
  }
});

test("a removal leaves a hidden event's RSVPs alone; nothing else moved", () => {
  const was = squash(rawBody("20260928100000_club_membership_rules.sql", "org_members_drop_club_access"));
  const at = "and e.ends_at > now() and rv.user_id = old.user_id;";
  assert.equal(was.split(at).length, 2);
  assert.equal(squash(rawBody(FILE, "org_members_drop_club_access")), was.replace(at, "and e.ends_at > now() and e.deleted_at is null and rv.user_id = old.user_id;"));
});

/** event_part_state's kept_out arm, about `u`, with org_removals as x (squashed). */
function kept(u: string): string {
  const rule = squash(rawBody(ER, "event_part_state"));
  const from = rule.indexOf("when not exists (select 1 from public.org_members m where m.org_id = e.org_id and m.user_id = p_user and m.role in ('owner', 'admin'))");
  const to = rule.indexOf(" then 'kept_out'", from);
  assert.ok(from > 0 && to > from, "the kept_out arm is where it was");
  const arm = rule.slice(from + "when ".length, to);
  const removal = "org_removals r where r.org_id = e.org_id and r.user_id = p_user";
  assert.equal(arm.split(removal).length, 2);
  return arm.replace(removal, "org_removals x where x.org_id = e.org_id and x.user_id = p_user").replaceAll("p_user", u);
}
/** A person's own RSVPs and requests at the club's events not ended and not hidden, while kept out. */
const drops = (u: string, org: string) =>
  ["rsvps r", "event_requests q"].map((t) => {
    const a = t.slice(-1);
    return `delete from public.${t} using public.events e, public.orgs o where e.id = ${a}.event_id and o.id = e.org_id and e.org_id = ${org} and ${a}.user_id = ${u} and e.ends_at > now() and e.deleted_at is null and ${kept(u)};`;
  }).join(" ");
const onEvent = (event: string, u: string) =>
  `exists (select 1 from public.events e left join public.orgs o on o.id = e.org_id where e.id = ${event} and ${kept(u)})`;

test("Mark as here: a hidden event is not_found, someone kept out is not_on_list; nothing else moved", () => {
  const swaps: [string, string][] = [
    ["v_hidden timestamptz; begin", "v_hidden timestamptz; v_gone timestamptz; begin"],
    ["select e.starts_at, e.ends_at, o.hidden_at into v_starts, v_ends, v_hidden", "select e.starts_at, e.ends_at, o.hidden_at, e.deleted_at into v_starts, v_ends, v_hidden, v_gone"],
    ["if not found then return 'not_found';", "if not found or v_gone is not null then return 'not_found';"],
    ["and r.status in ('going', 'maybe')) then return 'not_on_list';", `and r.status in ('going', 'maybe')) or ${onEvent("p_event_id", "p_user_id")} then return 'not_on_list';`],
  ];
  let want = squash(rawBody("20261019120000_event_checkins.sql", "event_checkin_mark"));
  for (const [a, b] of swaps) {
    assert.equal(want.split(a).length, 2, a);
    want = want.replace(a, b);
  }
  assert.equal(squash(rawBody(FILE, "event_checkin_mark")), want);
});

test("grandfathering open -> By request stores no approval for someone kept out; nothing else moved", () => {
  const was = squash(rawBody(ER, "events_admission_grandfather"));
  const at = " on conflict (event_id, user_id) do nothing;";
  assert.equal(was.split(at).length, 2);
  assert.equal(squash(rawBody(FILE, "events_admission_grandfather")), was.replace(at, ` and not ${onEvent("new.id", "r.user_id")}${at}`));
});

test("leaving: a kept-out leaver's RSVPs and requests go, and never an approval; nothing else moved", () => {
  const swaps: [string, string][] = [
    ["x.user_id = old.user_id) then return null; end if;", `x.user_id = old.user_id) then return null; end if; ${drops("old.user_id", "old.org_id")}`],
    ["join public.events e on e.id = r.event_id where", "join public.events e on e.id = r.event_id left join public.orgs o on o.id = e.org_id where"],
    ["and e.deleted_at is null on conflict", `and e.deleted_at is null and not (${kept("old.user_id")}) on conflict`],
  ];
  let want = squash(rawBody(ER, "org_members_event_access_on_leave"));
  for (const [a, b] of swaps) {
    assert.equal(want.split(a).length, 2, a);
    want = want.replace(a, b);
  }
  assert.equal(squash(rawBody(FILE, "org_members_event_access_on_leave")), want);
});

test("a role change across the officer line: promoted -> the people they blocked; demoted -> their own", () => {
  const blocked = ["rsvps r", "event_requests q"].map((t) => {
    const a = t.slice(-1);
    return `delete from public.${t} using public.events e, public.blocks b where e.id = ${a}.event_id and e.org_id = new.org_id and b.blocker_id = new.user_id and b.blocked_id = ${a}.user_id and e.ends_at > now() and e.deleted_at is null and not exists (select 1 from public.org_members m where m.org_id = new.org_id and m.user_id = ${a}.user_id and m.role in ('owner', 'admin'));`;
  }).join(" ");
  assert.equal(
    squash(rawBody(FILE, "org_members_role_drop_kept_out")),
    `begin if new.role in ('owner', 'admin') and old.role not in ('owner', 'admin') then ${blocked} elsif old.role in ('owner', 'admin') and new.role not in ('owner', 'admin') then ${drops("new.user_id", "new.org_id")} end if; return null; end`,
  );
  assert.ok(code.includes("drop trigger if exists org_members_role_drop_kept_out on public.org_members; create trigger org_members_role_drop_kept_out after update of role on public.org_members for each row when (old.role is distinct from new.role) execute function public.org_members_role_drop_kept_out();"));
  // AFTER triggers on one event fire in name order: after the chat rooms and the hand-over offer.
  assert.ok(code.includes("'chat_org_members_rooms, org_handovers_drop_on_role_change, org_members_role_drop_kept_out'"), "the post-check holds the order");
});

test("check-ins are only ever deleted by unmark and clear, and only on an event that is not hidden", () => {
  for (const name of MINE) {
    const n = (squash(rawBody(FILE, name)).match(/delete from public\.event_checkins/g) ?? []).length;
    assert.equal(n, name === "event_checkin_unmark" || name === "event_checkin_clear" ? 1 : 0, name);
  }
});

test("no later migration restates these bodies without this file being revisited", () => {
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql") && x > FILE)) {
    const later = squash(read(f));
    for (const n of MINE) assert.ok(!later.includes(`function public.${n}(`), `${f} restates ${n}: move these tests to it`);
  }
});
