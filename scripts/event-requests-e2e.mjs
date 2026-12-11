#!/usr/bin/env node
// "By request" events, invited clubs and call 14, end to end through the
// real LOCAL Supabase REST API (PostgREST) with real signed-in tokens
// (supabase/migrations/20261211180000_event_requests.sql; design section 6).
// Modelled on scripts/club-links-e2e.mjs.
//
//   node scripts/event-requests-e2e.mjs                 the REST cases
//   node scripts/event-requests-e2e.mjs --app <url>     also the routes, on a local Next server
//
// Cases. As a signed-in student who is not an officer: E1 event_requests
// shows only their own row; E2 not when it was answered; E3
// event_invited_clubs is refused; E4 event_request_ask over /rpc is refused;
// E5 a direct Going on a By request event is refused by RLS; E6
// event_part_state answers about themselves only; E7 an invited event they
// are not invited to is not there. As an officer: E8 event_requests shows
// nobody's rows; E9 a direct DELETE of an ended event with a check-in
// deletes 0 rows and the check-in stays; E10 the invited event is there.
// As the service role (the routes): E11 ask, approve, and the asker reads
// "approved". Signed out: E12 nothing.
// With --app (the Next server to ask; its NEXT_PUBLIC_SUPABASE_URL on the
// same host name as the local API, so the session cookie is sb-127-auth-token
// or sb-localhost-auth-token): A1 a student's GET /api/events/<id>/requests
// is 403 officers_only; A2 the officer's is 200 with the waiting asker's
// name; A3 a student's GET /api/events?org_id=<club>&when=term is 403; A4 an
// outsider's PUT /api/events/<invited id>/request is 404. Without --app they
// print "skip".
// The browser pass at 375 px as a non-admin (ask, take back, approve,
// "You're in") is NOT here: it is a person's walk.
//
// Four sign-ins: GoTrue allows 30 per 5 minutes per IP locally.
//
// SAFETY: the URL and keys come ONLY from `supabase status -o env` (the local
// CLI stack), never a .env file, and anything that isn't 127.0.0.1 /
// localhost is refused, --app included. Direct SQL goes through `docker exec`
// into the local stack's own database container. Every account
// (evreq-<run>-*@example.test; local mail only), club, event and row it
// makes is deleted in `finally`.

import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const USAGE = "Usage: node scripts/event-requests-e2e.mjs [--app <http://localhost:3000>]";
const args = process.argv.slice(2);
let appUrl = null;
if (args.length === 2 && args[0] === "--app") appUrl = args[1];
else if (args.length !== 0) {
  console.error(USAGE);
  process.exit(1);
}
const isLocalHost = (u) => {
  try {
    const h = new URL(u).hostname;
    return h === "127.0.0.1" || h === "localhost";
  } catch {
    return false;
  }
};
if (appUrl && !isLocalHost(appUrl)) {
  console.error("Refusing: --app must be a 127.0.0.1 / localhost URL.");
  process.exit(1);
}

function readLocalStatus() {
  const res = spawnSync("supabase", ["status", "-o", "env"], { cwd: REPO_ROOT, encoding: "utf8" });
  if (res.error || res.status !== 0) {
    console.error("Refusing: `supabase status -o env` failed. Start the local stack with `supabase start`.");
    process.exit(1);
  }
  const env = {};
  for (const line of res.stdout.split("\n")) {
    const m = line.trim().match(/^([A-Z0-9_]+)="?(.*?)"?$/);
    if (m) env[m[1]] = m[2];
  }
  return env;
}

const STATUS = readLocalStatus();
const API_URL = STATUS.API_URL ?? "";
if (!isLocalHost(API_URL)) {
  console.error("Refusing: `supabase status` reports a stack that isn't on 127.0.0.1 / localhost.");
  process.exit(1);
}
if (!STATUS.SERVICE_ROLE_KEY || !STATUS.ANON_KEY) {
  console.error("Refusing: SERVICE_ROLE_KEY or ANON_KEY missing from `supabase status -o env`.");
  process.exit(1);
}

const PROJECT_ID = readFileSync(join(REPO_ROOT, "supabase/config.toml"), "utf8").match(/^project_id\s*=\s*"([^"]+)"/m)?.[1];
if (!PROJECT_ID || !/^[a-z0-9_-]+$/i.test(PROJECT_ID)) {
  console.error("Refusing: no project_id in supabase/config.toml.");
  process.exit(1);
}
const DB_CONTAINER = `supabase_db_${PROJECT_ID}`;

/** Runs SQL as postgres inside the local database container; returns the unaligned output. */
function psql(sql) {
  const r = spawnSync("docker", ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-d", "postgres",
    "-At", "-q", "-v", "ON_ERROR_STOP=1"], { input: sql, encoding: "utf8" });
  if (r.error || r.status !== 0) throw new Error(`psql: ${(r.stderr || r.error?.message || "").trim()}`);
  return r.stdout.trim();
}
const lit = (s) => `'${String(s).replace(/'/g, "''")}'`;

if (psql("select to_regclass('public.event_requests') is not null;") !== "t") {
  console.error("Refusing: apply supabase/migrations/20261211180000_event_requests.sql to the local stack first.");
  process.exit(1);
}

const { createClient } = await import("@supabase/supabase-js");
const { TERMS_VERSION, TERMS_METADATA_KEYS } = await import(pathToFileURL(join(REPO_ROOT, "src/lib/legal/terms.ts")).href);

const CLIENT_OPTS = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const admin = createClient(API_URL, STATUS.SERVICE_ROLE_KEY, CLIENT_OPTS);
const anon = createClient(API_URL, STATUS.ANON_KEY, CLIENT_OPTS);
const userClient = (token) =>
  createClient(API_URL, STATUS.ANON_KEY, { ...CLIENT_OPTS, global: { headers: { Authorization: `Bearer ${token}` } } });

const RUN = randomBytes(5).toString("hex");
const TAG = `evreq-${RUN}`;
const PASSWORD = `${randomBytes(12).toString("base64url")}aA1`;
const META = { [TERMS_METADATA_KEYS.version]: TERMS_VERSION, [TERMS_METADATA_KEYS.age]: true };

let failures = 0;
let skipped = 0;
function check(label, ok, detail) {
  if (ok) console.log(`ok   ${label}`);
  else {
    failures += 1;
    console.log(`FAIL ${label}${detail ? `: ${detail}` : ""}`);
  }
}
const must = (r, what) => {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data;
};
const errCode = (r) => r.error?.code ?? "";

// The app: @supabase/ssr's cookie for a session (scripts/prereg-e2e.mjs's encoding).
const COOKIE = `sb-${new URL(API_URL).hostname.split(".")[0]}-auth-token`;
function cookieFor(session) {
  const value = `base64-${Buffer.from(JSON.stringify(session)).toString("base64url")}`;
  if (value.length <= 3180) return `${COOKIE}=${value}`;
  const parts = [];
  for (let i = 0, n = 0; i < value.length; i += 3180, n++) parts.push(`${COOKIE}.${n}=${value.slice(i, i + 3180)}`);
  return parts.join("; ");
}
async function app(path, session, init = {}) {
  const headers = { ...(init.headers ?? {}), ...(session ? { cookie: cookieFor(session) } : {}) };
  const res = await fetch(new URL(path, appUrl), { ...init, headers, redirect: "manual" });
  let json = null;
  try {
    json = await res.json();
  } catch {
    // not JSON
  }
  return { status: res.status, json };
}

const users = [];
/** An account made through the admin API (Terms accepted), signed in. */
async function account(label) {
  const email = `${TAG}-${label}@example.test`;
  const made = must(await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true, user_metadata: META }), `create ${label}`);
  users.push(made.user.id);
  const signIn = must(await createClient(API_URL, STATUS.ANON_KEY, CLIENT_OPTS).auth.signInWithPassword({ email, password: PASSWORD }), `sign in ${label}`);
  return { id: made.user.id, session: signIn.session, db: userClient(signIn.session.access_token) };
}

const ids = { club: randomUUID(), req: randomUUID(), ended: randomUUID(), inv: randomUUID() };
try {
  const officer = await account("officer");
  const student = await account("student");
  const other = await account("other");
  const asker = await account("asker");

  // One club (the officer owns it), a By request event, an ended event with
  // a check-in by the student, an invited event that invites nobody yet;
  // the student and another account are waiting on the By request event.
  psql(`
    update public.users set school_verified = true where id = ${lit(officer.id)};
    insert into public.orgs (id, handle, name, owner_id, join_policy, is_public, campus_id, school, verified)
    values (${lit(ids.club)}, ${lit(TAG)}, 'Event Requests Test', ${lit(officer.id)}, 'invite', true, 'indianapolis', 'IU Indianapolis', true);
    insert into public.org_members (org_id, user_id, role) values (${lit(ids.club)}, ${lit(officer.id)}, 'owner');
    insert into public.events (id, org_id, creator_id, title, starts_at, ends_at, location, visibility, admission) values
      (${lit(ids.req)}, ${lit(ids.club)}, ${lit(officer.id)}, 'By request', now() + interval '1 day', now() + interval '1 day 2 hours', 'x', 'everyone', 'request'),
      (${lit(ids.ended)}, ${lit(ids.club)}, ${lit(officer.id)}, 'Ended', now() - interval '5 hours', now() - interval '3 hours', 'x', 'everyone', 'open'),
      (${lit(ids.inv)}, ${lit(ids.club)}, ${lit(officer.id)}, 'Invited', now() + interval '1 day', now() + interval '1 day 2 hours', 'x', 'invited', 'open');
    insert into public.event_checkins (event_id, user_id) values (${lit(ids.ended)}, ${lit(student.id)});
    insert into public.event_requests (event_id, user_id) values (${lit(ids.req)}, ${lit(student.id)}), (${lit(ids.req)}, ${lit(other.id)});
  `);

  const own = await student.db.from("event_requests").select("event_id, user_id, status, asked_at").eq("event_id", ids.req);
  check("E1 a student sees only their own request", !own.error && own.data.length === 1 && own.data[0].user_id === student.id && own.data[0].status === "pending",
    own.error?.message ?? JSON.stringify(own.data));
  const when = await student.db.from("event_requests").select("resolved_at");
  check("E2 not when it was answered (42501)", errCode(when) === "42501", errCode(when) || "no error");
  const invited = await student.db.from("event_invited_clubs").select("*");
  check("E3 the invited list is refused (42501)", errCode(invited) === "42501", errCode(invited) || "no error");
  const rpcAsk = await student.db.rpc("event_request_ask", { p_user: student.id, p_event_id: ids.req });
  check("E4 event_request_ask over /rpc is refused (42501)", errCode(rpcAsk) === "42501", errCode(rpcAsk) || JSON.stringify(rpcAsk.data));
  const going = await student.db.from("rsvps").insert({ event_id: ids.req, user_id: student.id, status: "going" });
  check("E5 a direct Going on a By request event is refused by RLS (42501)", errCode(going) === "42501", errCode(going) || "inserted");
  const self = await student.db.rpc("event_part_state", { p_event_id: ids.req, p_user: student.id });
  const them = await student.db.rpc("event_part_state", { p_event_id: ids.req, p_user: officer.id });
  check("E6 event_part_state: ask about themselves, outside about anyone else", self.data === "ask" && them.data === "outside",
    `${self.data ?? self.error?.message} / ${them.data ?? them.error?.message}`);
  const notInvited = await student.db.from("events").select("id").eq("id", ids.inv);
  check("E7 an invited event the student isn't invited to is not there", !notInvited.error && notInvited.data.length === 0,
    notInvited.error?.message ?? `${notInvited.data.length} rows`);

  const theirs = await officer.db.from("event_requests").select("user_id").eq("event_id", ids.req);
  check("E8 an officer's own client sees nobody's requests", !theirs.error && theirs.data.length === 0, theirs.error?.message ?? `${theirs.data.length} rows`);
  const del = await officer.db.from("events").delete().eq("id", ids.ended).select("id");
  const left = psql(`select count(*) from public.events where id = ${lit(ids.ended)}; select count(*) from public.event_checkins where event_id = ${lit(ids.ended)};`);
  check("E9 an officer's direct DELETE of an ended event: 0 rows, the event and its check-in stay",
    !del.error && del.data.length === 0 && left === "1\n1", del.error?.message ?? `${del.data.length} deleted; ${left.replace("\n", "/")} left`);
  const seen = await officer.db.from("events").select("id").eq("id", ids.inv);
  check("E10 the officer sees the invited event", !seen.error && seen.data.length === 1, seen.error?.message ?? `${seen.data.length} rows`);

  const asked = await admin.rpc("event_request_ask", { p_user: asker.id, p_event_id: ids.req });
  const answered = await admin.rpc("event_request_resolve", { p_officer: officer.id, p_event_id: ids.req, p_user: asker.id, p_action: "approve" });
  const mine = await asker.db.from("event_requests").select("status").eq("event_id", ids.req);
  const rsvp = await asker.db.from("rsvps").select("status").eq("event_id", ids.req);
  check("E11 the routes' calls: asked, approved; the asker reads approved and Going",
    asked.data === "asked" && answered.data === "approved" && mine.data?.[0]?.status === "approved" && rsvp.data?.[0]?.status === "going",
    `${asked.data ?? asked.error?.message} / ${answered.data ?? answered.error?.message} / ${mine.data?.[0]?.status} / ${rsvp.data?.[0]?.status}`);
  const signedOut = await anon.from("event_requests").select("user_id");
  check("E12 signed out: refused (42501)", errCode(signedOut) === "42501", errCode(signedOut) || JSON.stringify(signedOut.data));

  if (!appUrl) {
    for (const a of ["A1", "A2", "A3", "A4"]) console.log(`skip ${a} (needs --app <url>)`);
    skipped += 4;
  } else {
    const a1 = await app(`/api/events/${ids.req}/requests`, student.session);
    check("A1 a student's GET /api/events/<id>/requests: 403 officers_only", a1.status === 403 && a1.json?.code === "officers_only", `${a1.status} ${JSON.stringify(a1.json)}`);
    const a2 = await app(`/api/events/${ids.req}/requests`, officer.session);
    const waiting = Array.isArray(a2.json?.waiting) ? a2.json.waiting : [];
    check("A2 the officer's: 200, the waiting askers with names", a2.status === 200 && waiting.some((w) => w.user_id === student.id && typeof w.name === "string"),
      `${a2.status} ${JSON.stringify(a2.json)?.slice(0, 200)}`);
    const a3 = await app(`/api/events?org_id=${ids.club}&when=term`, student.session);
    check("A3 a student's term list: 403", a3.status === 403, `${a3.status} ${JSON.stringify(a3.json)}`);
    const a4 = await app(`/api/events/${ids.inv}/request`, student.session, {
      method: "PUT", headers: { "content-type": "application/json" }, body: "{}",
    });
    check("A4 an outsider's ask on an invited event: 404", a4.status === 404, `${a4.status} ${JSON.stringify(a4.json)}`);
  }
} catch (err) {
  failures += 1;
  console.log(`FAIL setup: ${err.message}`);
} finally {
  try {
    psql(`delete from public.orgs where id = ${lit(ids.club)};`);
  } catch (err) {
    console.log(`cleanup (club): ${err.message}`);
  }
  for (const id of users) {
    const r = await admin.auth.admin.deleteUser(id);
    if (r.error) console.log(`cleanup (account): ${r.error.message}`);
  }
}

console.log(failures === 0 ? `event-requests-e2e: all passed${skipped ? ` (${skipped} skipped)` : ""}` : `event-requests-e2e: ${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
