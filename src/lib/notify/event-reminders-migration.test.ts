/**
 * Drift tests for supabase/migrations/20261210120000_event_reminders.sql
 * (Dec 10, 2026), read as text: the reminder windows, who is reminded, the
 * cron job, the drain kick, the Vault token and the grants. The file was
 * applied and checked on the local database (its own in-transaction
 * post-check plus a stepped run); these keep a later edit from quietly
 * undoing what was checked.
 *
 * Run with:
 *   node --test src/lib/notify/event-reminders-migration.test.ts
 *
 * auth.ts imports only `node:crypto`, so it loads through a dynamic import of
 * its ".ts" path (the cron auth test does the same).
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const authSpec = "../cron/auth.ts";
const { drainTokenFromHeader } = (await import(authSpec)) as typeof import("../cron/auth");

const root = new URL("../../../", import.meta.url);
const read = (file: string) => readFileSync(new URL(file, root), "utf8");

/** What Postgres runs: the file without its `--` notes. */
const strip = (sql: string) => sql.replace(/--[^\n]*/g, "");
/** On one line, every run of spaces as one, lower case. */
const squash = (s: string) => s.replace(/\s+/g, " ").toLowerCase();

const SQL = read("supabase/migrations/20261210120000_event_reminders.sql");
const flat = squash(strip(SQL));
const NOTICE_KINDS = squash(strip(read("supabase/migrations/20261209120000_notice_kinds.sql")));
const PUSH = squash(strip(read("supabase/migrations/20260924120000_push_notifications.sql")));

/** A function's body between its dollar quotes. */
function body(tag: string): string {
  const m = new RegExp(`as \\$${tag}\\$([\\s\\S]*?)\\$${tag}\\$;`).exec(flat);
  assert.ok(m, `the body between $${tag}$ quotes`);
  return m[1];
}

const FUNCTIONS = [
  { sig: "public.push_drain_token_ok(text)", head: "public.push_drain_token_ok(p_token text) returns boolean", tag: "tok" },
  { sig: "public.queue_event_reminders(timestamptz)", head: "public.queue_event_reminders(p_now timestamptz default now()) returns integer", tag: "queue" },
  { sig: "public.kick_push_drain()", head: "public.kick_push_drain() returns bigint", tag: "kick" },
  { sig: "public.run_event_reminders()", head: "public.run_event_reminders() returns integer", tag: "run" },
] as const;

test("one transaction, post-checks inside it, PostgREST told at the end", () => {
  assert.ok(flat.trimStart().startsWith("begin; set local lock_timeout = '5s';"));
  assert.equal((flat.match(/\bbegin;/g) ?? []).length, 1);
  assert.equal((flat.match(/\bcommit;/g) ?? []).length, 1);
  assert.match(flat, /notify pgrst, 'reload schema'; commit;\s*$/);
  const ok = flat.lastIndexOf("event-reminders: post-check ok");
  assert.ok(ok > flat.indexOf("cron.schedule(") && ok < flat.lastIndexOf("commit;"));
  // The behaviour probes roll themselves back with a private SQLSTATE.
  assert.match(flat, /raise exception using errcode = 'p0c14'/);
  assert.match(flat, /exception when sqlstate 'p0c14' then state := sqlerrm;/);
});

test("pg_cron and pg_net are created where Supabase keeps them", () => {
  assert.match(flat, /create extension if not exists pg_cron with schema pg_catalog;/);
  assert.match(flat, /create extension if not exists pg_net with schema extensions;/);
});

test("each function is a definer on an empty search_path that refuses the browser roles first", () => {
  for (const f of FUNCTIONS) {
    assert.ok(flat.includes(`create or replace function ${f.head}`), f.sig);
    const at = flat.indexOf(`create or replace function ${f.head}`);
    const header = flat.slice(at, flat.indexOf(`as $${f.tag}$`, at));
    assert.match(header, /security definer set search_path = ''/, f.sig);
    const b = body(f.tag);
    const first = b.slice(b.indexOf(" begin ") + " begin ".length);
    assert.ok(
      first.startsWith("if current_setting('role', true) in ('anon', 'authenticated') then raise exception 'not allowed' using errcode = '42501'; end if;"),
      `${f.sig}: the role check is the body's first statement`,
    );
  }
});

test("the standing rule: every API role keeps EXECUTE, only PUBLIC's default is revoked", () => {
  for (const f of FUNCTIONS) {
    assert.ok(flat.includes(`revoke all on function ${f.sig} from public;`), f.sig);
    assert.ok(flat.includes(`grant execute on function ${f.sig} to anon, authenticated, service_role;`), f.sig);
  }
  for (const m of flat.matchAll(/revoke [^;]*;/g)) {
    assert.match(m[0], /^revoke all on function public\.[a-z_]+\([a-z]*\) from public;$/, `unexpected revoke: ${m[0]}`);
  }
  // The post-check holds the line, and proves the refusal by behaviour.
  assert.match(flat, /foreach api in array array\['anon', 'authenticated', 'service_role'\] loop if not has_function_privilege\(api, to_regprocedure\(f\.sig\), 'execute'\)/);
  assert.match(flat, /execute format\('set local role %i', api\);/);
});

test("the token is made inside Postgres, never written in the file, and never read out", () => {
  assert.match(
    flat,
    /if not exists \(select 1 from vault\.secrets where name = 'push_drain_token'\) then perform vault\.create_secret\( encode\(extensions\.gen_random_bytes\(32\), 'hex'\), 'push_drain_token',/,
  );
  assert.match(
    flat,
    /if not exists \(select 1 from vault\.secrets where name = 'push_drain_url'\) then perform vault\.create_secret\( 'https:\/\/www\.connectvibe\.app\/api\/cron\/push-drain', 'push_drain_url',/,
  );
  assert.doesNotMatch(SQL, /\b[0-9a-f]{64}\b/i, "no 64-hex literal: no token in the file");
  // decrypted_secrets is read only by the two functions and the post-check's
  // own token check, which answers a boolean.
  const reads = (flat.match(/vault\.decrypted_secrets/g) ?? []).length;
  assert.equal((body("tok").match(/vault\.decrypted_secrets/g) ?? []).length, 1);
  assert.equal((body("kick").match(/vault\.decrypted_secrets/g) ?? []).length, 2);
  assert.equal(reads, 4);
  assert.match(flat, /if public\.push_drain_token_ok\( \(select s\.decrypted_secret from vault\.decrypted_secrets s where s\.name = 'push_drain_token'\)\) is not true then/);
  assert.doesNotMatch(flat, /raise [a-z]+ '[^']*%[^;]*(v_token|v_secret|decrypted_secret)/, "no message carries the secret");
});

test("the database and the route agree on the token's shape (the Dec 10 contract)", () => {
  const tok = body("tok");
  assert.match(tok, /if p_token is null or p_token !~ '\^\[0-9a-f\]\{64\}\$' then return false; end if;/);
  assert.match(tok, /return extensions\.digest\(p_token, 'sha256'\) = extensions\.digest\(v_secret, 'sha256'\);/);
  const sqlShape = /^[0-9a-f]{64}$/; // the SQL pattern above, as JavaScript reads it
  const samples = ["a".repeat(64), "0123456789abcdef".repeat(4), "A".repeat(64), "a".repeat(63), "a".repeat(65), "g".repeat(64), "", " " + "a".repeat(64)];
  for (const s of samples) {
    assert.equal(drainTokenFromHeader(`Bearer ${s}`) === s, sqlShape.test(s), JSON.stringify(s));
  }
});

// ── Who is reminded, and when ────────────────────────────────────────────────

const queue = body("queue");

test("the windows, the posted-ahead rule and who counts as going", () => {
  assert.match(
    queue,
    /from \(values \('event_reminder_day', interval '24 hours', interval '23 hours'\), \('event_reminder_hour', interval '1 hour', interval '0 hours'\)\) as k \(kind, lead_time, window_floor\)/,
  );
  assert.match(queue, /on e\.starts_at > v_now \+ k\.window_floor and e\.starts_at <= v_now \+ k\.lead_time and e\.created_at <= e\.starts_at - k\.lead_time/);
  assert.match(queue, /join public\.rsvps r on r\.event_id = e\.id and r\.status = 'going'/);
  assert.doesNotMatch(queue, /'maybe'/, "'maybe' (Interested) is not reminded");
  assert.match(queue, /where \(e\.org_id is null or \(o\.id is not null and o\.hidden_at is null\)\) and public\.event_audience_ok\(e\.id, r\.user_id\)/);
  assert.match(queue, /select r\.user_id, e\.creator_id, k\.kind, e\.org_id, e\.id, e\.title, e\.starts_at/);
  assert.match(queue, /get diagnostics v_inserted = row_count; return v_inserted;/);
});

test("ON CONFLICT names exactly the once-only index of 20261209120000", () => {
  const idx = /create unique index if not exists notifications_event_reminder_once on public\.notifications \(([^)]*)\) where type in \(([^)]*)\)/.exec(NOTICE_KINDS);
  assert.ok(idx, "the index in 20261209120000");
  assert.ok(queue.includes(`on conflict (${idx[1]}) where type in (${idx[2]}) do nothing;`));
  // The pre-flight refuses a database where the index reads otherwise.
  assert.ok(flat.includes("create unique index notifications_event_reminder_once on public.notifications using btree (user_id, event_id, type) where (type = any (array[''event_reminder_day''::text, ''event_reminder_hour''::text]))"));
});

/** The windows as the file states them, in minutes. */
const WINDOWS = (() => {
  const toMin = (s: string) => {
    const m = /^(\d+) (hours?|minutes?)$/.exec(s);
    assert.ok(m, s);
    return Number(m[1]) * (m[2].startsWith("hour") ? 60 : 1);
  };
  return [...queue.matchAll(/\('(event_reminder_[a-z]+)', interval '([^']+)', interval '([^']+)'\)/g)].map((m) => ({
    kind: m[1],
    lead: toMin(m[2]),
    floor: toMin(m[3]),
  }));
})();

/** One run's picks, by the file's rule, for an event `start` minutes from 0. */
function due(now: number, start: number, posted: number): string[] {
  return WINDOWS.filter((w) => start > now + w.floor && start <= now + w.lead && posted <= start - w.lead).map((w) => w.kind);
}

/** Every 5 minutes from `from` to `to`: the first run each kind is due, once. */
function runs(start: number, posted: number, from = 0, to = 26 * 60): Map<string, number> {
  const sent = new Map<string, number>();
  for (let t = from; t <= to; t += 5) for (const k of due(t, start, posted)) if (!sent.has(k)) sent.set(k, t);
  return sent;
}

test("stepped every 5 minutes: 24 h 5 min out gets the day reminder on the second run, 1 h 5 min out the hour one", () => {
  assert.deepEqual(WINDOWS.map((w) => w.kind), ["event_reminder_day", "event_reminder_hour"]);
  const day = runs(24 * 60 + 5, -2 * 24 * 60);
  assert.equal(day.get("event_reminder_day"), 5);
  assert.equal(day.get("event_reminder_hour"), 23 * 60 + 5);
  const hour = runs(65, -3 * 60);
  assert.equal(hour.get("event_reminder_hour"), 5);
  assert.equal(hour.has("event_reminder_day"), false, "posted 3 h ahead: no day reminder");
  // 30 minutes out, posted 10 minutes ago (40 minutes ahead): nothing.
  assert.equal(runs(30, -10).size, 0);
  // Posted exactly 24 h ahead still gets its day reminder; a minute less doesn't.
  assert.equal(runs(24 * 60, 0).has("event_reminder_day"), true);
  assert.equal(runs(24 * 60, 1).has("event_reminder_day"), false);
});

test("every start is caught by some 5-minute run, whatever minute it falls on", () => {
  for (let start = 61; start <= 61 + 60; start++) {
    const r = runs(start, -3 * 24 * 60, 0, start);
    assert.ok(r.has("event_reminder_hour"), `hour for start ${start}`);
    assert.ok(start - (r.get("event_reminder_hour") ?? 0) <= 60);
    assert.ok(start - (r.get("event_reminder_hour") ?? 0) > 55, "never more than 5 minutes early");
  }
});

// ── The schedule and the kick ────────────────────────────────────────────────

test("one job, every 5 minutes, replaced whole on a re-run", () => {
  const unschedule = flat.indexOf("select cron.unschedule(j.jobid) from cron.job j where j.jobname = 'vibe-event-reminders';");
  const schedule = flat.indexOf("select cron.schedule('vibe-event-reminders', '*/5 * * * *', 'select public.run_event_reminders()');");
  assert.ok(unschedule > 0 && schedule > unschedule);
  assert.equal((flat.match(/cron\.schedule\(/g) ?? []).length, 1);
  assert.match(flat, /job\.schedule is distinct from '\*\/5 \* \* \* \*' or job\.command is distinct from 'select public\.run_event_reminders\(\)' or job\.active is not true/);
});

test("run queues, then kicks, and a failed kick never undoes the reminders", () => {
  assert.match(
    body("run"),
    /v_queued := public\.queue_event_reminders\(now\(\)\); begin perform public\.kick_push_drain\(\); exception when others then raise warning 'event-reminders: kick failed \(sqlstate %\)', sqlstate; end; return v_queued;/,
  );
});

test("the kick waits for the same rows claim_push_outbox would claim now", () => {
  const kick = body("kick");
  const claim = /p\.attempts < 3 and p\.created_at >= now\(\) - interval '30 minutes' and \(p\.claimed_at is null or p\.claimed_at < now\(\) - interval '2 minutes'\)/;
  assert.match(PUSH, claim, "claim_push_outbox's predicate (20260924120000)");
  assert.match(kick, /if not exists \( select 1 from public\.push_outbox p where p\.sent_at is null and p\.skipped_reason is null and p\.attempts < 3 and p\.created_at >= now\(\) - interval '30 minutes' and \(p\.claimed_at is null or p\.claimed_at < now\(\) - interval '2 minutes'\) \) then return null; end if;/);
});

test("the kick posts to the Vault URL with the Vault token, https or this machine only", () => {
  const kick = body("kick");
  assert.match(
    kick,
    /return net\.http_post\( url := v_url, body := '\{\}'::jsonb, headers := jsonb_build_object\('authorization', 'bearer ' \|\| v_token, 'content-type', 'application\/json'\), timeout_milliseconds := 30000\);/,
  );
  // The URL rule, read from the file and tried as JavaScript reads it.
  const m = /v_url !~ '([^']+)'/.exec(strip(SQL));
  assert.ok(m, "the URL pattern");
  const url = new RegExp(m[1].replace(/\[\^\/\?#@\[:space:\]\]/g, "[^/?#@\\s]").replace(/\[\^\[:space:\]\]/g, "[^\\s]"));
  for (const ok of [
    "https://www.connectvibe.app/api/cron/push-drain",
    "http://host.docker.internal:3109/api/cron/push-drain",
    "http://localhost:3000/api/cron/push-drain",
  ]) assert.ok(url.test(ok), ok);
  for (const no of [
    "http://www.connectvibe.app/api/cron/push-drain",
    "http://example.com/api/cron/push-drain",
    "https://user@evil.example/api/cron/push-drain",
    "ftp://www.connectvibe.app/x",
    "https://www.connectvibe.app",
  ]) assert.equal(url.test(no), false, no);
});
