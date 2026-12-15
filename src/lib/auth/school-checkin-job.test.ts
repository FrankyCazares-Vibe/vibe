/**
 * The daily pass of the yearly school check-in
 * (src/lib/auth/school-checkin-job.ts), against an in-memory `users` table.
 * The email sender, the file purge, the billing lookup and the waitlist
 * clean-up are stand-ins that record what they were asked.
 *
 * What it pins down: nothing is deleted with the switch off; a personal
 * email added before the delete wins; a paying account is never deleted
 * here; a failed purge keeps the account; a check-in whose email failed is
 * closed again; the caps hold.
 *
 * Run with:
 *   node --test src/lib/auth/school-checkin-job.test.ts
 */

import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("school-checkin-job.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../", import.meta.url);
const dataModule = (code: string) => `data:text/javascript,${encodeURIComponent(code)}`;
const STUBS: Record<string, string> = {
  "server-only": dataModule(""),
  "@/lib/email/resend-transactional": dataModule(
    "export async function sendSchoolCheckinEmail(to, code, moment) { const t = globalThis.__checkinTest; t.emails.push([to, moment]); if (t.failEmail) throw new Error('send failed'); }",
  ),
  "@/lib/profile/storage-purge": dataModule(
    "export async function purgeUserUploads(id) { const t = globalThis.__checkinTest; t.purged.push(id); if (t.failPurge) throw new Error('purge failed'); return {}; }",
  ),
  "@/lib/billing/customers": dataModule(
    "export async function billingCustomerForUser(id) { return globalThis.__checkinTest.paying.includes(id) ? { customerId: 'cus_x', livemode: false } : null; }",
  ),
  "@/lib/waitlist/store": dataModule("export async function forgetWaitlistForUser() {}\nexport async function forgetAllowlistAddress() {}"),
  // delete-club.ts (the owner check) imports the club file sweep; the job never calls it.
  "@/lib/posts/delete-media-store": dataModule("export async function purgeDeletedClubMedia() { return {}; }"),
  "@/lib/orgs/handover-notices": dataModule("export async function dropHandoverOffer() {}\nexport async function sendHandoverNotice() {}"),
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/server") return nextResolve("next/server.js", context);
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
const path = "./school-checkin-job.ts";
const { runSchoolCheckin } = (await import(path)) as typeof import("./school-checkin-job");

type Row = Record<string, unknown> & { id: string };
type Harness = { emails: [string, string][]; purged: string[]; paying: string[]; failEmail: boolean; failPurge: boolean };
const g = globalThis as unknown as { __checkinTest: Harness };

const NOW = new Date("2028-01-15T12:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();
const daysAhead = (n: number) => new Date(NOW.getTime() + n * 86_400_000).toISOString();
const account = (id: string, over: Record<string, unknown> = {}): Row => ({
  id,
  email: `${id}@iu.edu`,
  school_verified: true,
  personal_email: null,
  created_at: daysAgo(30),
  school_confirmed_at: null,
  school_checkin_sent_at: null,
  school_grace_ends_at: null,
  ...over,
});

/**
 * An in-memory `users` table (and, for the owner check, `orgs` and
 * `org_members` from `others`) that honours eq / neq / is null / not is null
 * and head counts; `.or` and `.limit` pass everything through (the rule
 * filters again). A table named in `failRead` answers every select with an
 * error.
 */
function fakeService(
  rows: Row[],
  hooks: { beforeRecheck?: (table: Row[]) => void; beforeRead?: (table: string) => void } = {},
  others: Record<string, Record<string, unknown>[]> = {},
  failRead: readonly string[] = [],
) {
  const deletedUsers: string[] = [];
  const from = (name: string) => {
    const table: Record<string, unknown>[] = name === "users" ? rows : (others[name] ?? []);
    let head = false;
    let op: "select" | "update" | "delete" = "select";
    let patch: Record<string, unknown> = {};
    const tests: ((r: Record<string, unknown>) => boolean)[] = [];
    let byId = false;
    const run = () => {
      if (op === "select" && failRead.includes(name)) return { data: null, error: { code: "XX000" }, count: null };
      if (op === "select") hooks.beforeRead?.(name);
      if (op === "select" && byId && name === "users") hooks.beforeRecheck?.(rows);
      const hit = table.filter((r) => tests.every((t) => t(r)));
      if (op === "delete") hit.forEach((r) => table.splice(table.indexOf(r), 1));
      if (op === "update") hit.forEach((r) => Object.assign(r, patch));
      return { data: head ? null : hit.map((r) => ({ ...r })), error: null, count: hit.length };
    };
    const chain = {
      select: (_cols?: string, opts?: { head?: boolean }) => ((head = !!opts?.head), chain),
      delete: () => ((op = "delete"), chain),
      update: (p: Record<string, unknown>) => ((op = "update"), (patch = p), chain),
      eq: (col: string, value: unknown) => ((byId = byId || col === "id"), tests.push((r) => r[col] === value), chain),
      neq: (col: string, value: unknown) => (tests.push((r) => r[col] !== value), chain),
      is: (col: string, value: unknown) => (tests.push((r) => (value === null ? r[col] === null : r[col] === value)), chain),
      not: (col: string, _op: string, value: unknown) => (tests.push((r) => (value === null ? r[col] !== null : r[col] !== value)), chain),
      or: () => chain,
      limit: () => chain,
      maybeSingle: () => Promise.resolve(run()).then((r) => ({ data: r.data?.[0] ?? null, error: r.error })),
      then: (resolve: (value: unknown) => unknown) => Promise.resolve(run()).then(resolve),
    };
    return chain;
  };
  const auth = {
    admin: {
      deleteUser: async (id: string) => {
        deletedUsers.push(id);
        const i = rows.findIndex((r) => r.id === id);
        if (i >= 0) rows.splice(i, 1);
        return { error: null };
      },
    },
  };
  return { service: { from, auth } as never, deletedUsers };
}

function reset(over: Partial<Harness> = {}) {
  g.__checkinTest = { emails: [], purged: [], paying: [], failEmail: false, failPurge: false, ...over };
}

test("due: a check-in is opened and its code emailed; exempt and fresh accounts are left alone", async () => {
  reset();
  const rows = [
    account("due", { created_at: daysAgo(400) }),
    account("fresh"),
    account("personal-sign-in", { email: "me@gmail.com", created_at: daysAgo(900) }),
    account("has-personal", { personal_email: "me@gmail.com", created_at: daysAgo(900) }),
  ];
  const { service, deletedUsers } = fakeService(rows);
  const out = await runSchoolCheckin(service, NOW, { deleteEnabled: true });
  assert.equal(out.checkins_sent, 1);
  assert.deepEqual(g.__checkinTest.emails, [["due@iu.edu", "checkin"]]);
  assert.equal(rows[0].school_checkin_sent_at, NOW.toISOString());
  assert.equal(rows[1].school_checkin_sent_at, null);
  assert.deepEqual(deletedUsers, []);
});

test("due, but the email fails: the check-in is closed again, so the 14 days never run on nothing", async () => {
  reset({ failEmail: true });
  const rows = [account("due", { created_at: daysAgo(400) })];
  const out = await runSchoolCheckin(fakeService(rows).service, NOW, { deleteEnabled: true });
  assert.equal(out.checkins_sent, 0);
  assert.equal(out.failed, 1);
  assert.equal(rows[0].school_checkin_sent_at, null);
});

test("overdue: the 90-day countdown starts and the notice goes out", async () => {
  reset();
  const rows = [account("late", { school_checkin_sent_at: daysAgo(15) })];
  const out = await runSchoolCheckin(fakeService(rows).service, NOW, { deleteEnabled: true });
  assert.equal(out.countdowns_started, 1);
  assert.equal(rows[0].school_grace_ends_at, daysAhead(90));
  assert.deepEqual(g.__checkinTest.emails, [["late@iu.edu", "countdown"]]);
});

test("expired with the switch OFF: counted, never deleted, nothing purged", async () => {
  reset();
  const rows = [account("gone", { school_checkin_sent_at: daysAgo(110), school_grace_ends_at: daysAgo(1) })];
  const { service, deletedUsers } = fakeService(rows);
  const out = await runSchoolCheckin(service, NOW, { deleteEnabled: false });
  assert.equal(out.would_delete, 1);
  assert.equal(out.deleted, 0);
  assert.deepEqual(deletedUsers, []);
  assert.deepEqual(g.__checkinTest.purged, []);
  assert.equal(rows.length, 1);
});

test("expired with the switch ON: files first, then the account", async () => {
  reset();
  const rows = [account("gone", { school_checkin_sent_at: daysAgo(110), school_grace_ends_at: daysAgo(1) })];
  const { service, deletedUsers } = fakeService(rows);
  const out = await runSchoolCheckin(service, NOW, { deleteEnabled: true });
  assert.equal(out.deleted, 1);
  assert.deepEqual(g.__checkinTest.purged, ["gone"]);
  assert.deepEqual(deletedUsers, ["gone"]);
});

test("a personal email added just before the delete wins", async () => {
  reset();
  const rows = [account("saved", { school_checkin_sent_at: daysAgo(110), school_grace_ends_at: daysAgo(1) })];
  const { service, deletedUsers } = fakeService(rows, {
    beforeRecheck: (table) => {
      table[0].personal_email = "me@gmail.com";
    },
  });
  const out = await runSchoolCheckin(service, NOW, { deleteEnabled: true });
  assert.equal(out.deleted, 0);
  assert.deepEqual(deletedUsers, []);
  assert.deepEqual(g.__checkinTest.purged, []);
});

test("a paying account is never deleted here; a failed purge keeps the account", async () => {
  reset({ paying: ["pays"] });
  const expired = { school_checkin_sent_at: daysAgo(110), school_grace_ends_at: daysAgo(1) };
  const paying = fakeService([account("pays", expired)]);
  const a = await runSchoolCheckin(paying.service, NOW, { deleteEnabled: true });
  assert.equal(a.skipped_billing, 1);
  assert.deepEqual(paying.deletedUsers, []);

  reset({ failPurge: true });
  const broken = fakeService([account("files", expired)]);
  const b = await runSchoolCheckin(broken.service, NOW, { deleteEnabled: true });
  assert.equal(b.deleted, 0);
  assert.equal(b.failed, 1);
  assert.deepEqual(broken.deletedUsers, []);
});

test("the caps: at most 5 deletions and 25 check-in emails a run", async () => {
  reset();
  const expired = { school_checkin_sent_at: daysAgo(110), school_grace_ends_at: daysAgo(1) };
  const many = fakeService(Array.from({ length: 9 }, (_, i) => account(`x${i}`, expired)));
  const a = await runSchoolCheckin(many.service, NOW, { deleteEnabled: true });
  assert.equal(a.deleted, 5);
  assert.equal(many.deletedUsers.length, 5);

  reset();
  const due = fakeService(Array.from({ length: 30 }, (_, i) => account(`d${i}`, { created_at: daysAgo(400) })));
  const b = await runSchoolCheckin(due.service, NOW, { deleteEnabled: true });
  assert.equal(b.checkins_sent, 25);
  assert.equal(g.__checkinTest.emails.length, 25);
});

test("B6: the only owner of a club with other members is skipped and counted, never deleted", async () => {
  reset();
  const expired = { school_checkin_sent_at: daysAgo(110), school_grace_ends_at: daysAgo(1) };
  const rows = [account("owner", expired), account("alone", expired), account("officer", expired)];
  const others = {
    orgs: [
      { id: "club-busy", name: "Chess", owner_id: "owner", hidden_at: null },
      { id: "club-solo", name: "Film", owner_id: "alone", hidden_at: null },
      { id: "club-theirs", name: "Run", owner_id: "someone", hidden_at: null },
    ],
    org_members: [
      { org_id: "club-busy", user_id: "owner" },
      { org_id: "club-busy", user_id: "member" },
      { org_id: "club-solo", user_id: "alone" },
      { org_id: "club-theirs", user_id: "someone" },
      { org_id: "club-theirs", user_id: "officer" },
    ],
  };
  const { service, deletedUsers } = fakeService(rows, {}, others);
  const out = await runSchoolCheckin(service, NOW, { deleteEnabled: true });
  assert.equal(out.skipped_owner, 1);
  assert.equal(out.deleted, 2);
  assert.equal(out.failed, 0);
  // A club with nobody else in it, or membership in someone else's club, never keeps an account.
  assert.deepEqual(deletedUsers.sort(), ["alone", "officer"]);
  assert.deepEqual(g.__checkinTest.purged.sort(), ["alone", "officer"]);
  assert.ok(rows.some((r) => r.id === "owner"));
});

test("B6: a failed clubs read keeps the account (counted as failed), nothing purged", async () => {
  reset();
  const expired = { school_checkin_sent_at: daysAgo(110), school_grace_ends_at: daysAgo(1) };
  for (const table of ["orgs", "org_members"]) {
    reset();
    const others = { orgs: [{ id: "c", name: "Chess", owner_id: "gone", hidden_at: null }], org_members: [{ org_id: "c", user_id: "gone" }] };
    const { service, deletedUsers } = fakeService([account("gone", expired)], {}, others, [table]);
    const out = await runSchoolCheckin(service, NOW, { deleteEnabled: true });
    assert.equal(out.deleted, 0, table);
    assert.equal(out.failed, 1, table);
    assert.deepEqual(deletedUsers, [], table);
    assert.deepEqual(g.__checkinTest.purged, [], table);
  }
});

test("Dec 14: an offer to hand them a club ends before the delete; a club taken over during it keeps the account", async () => {
  const expired = { school_checkin_sent_at: daysAgo(110), school_grace_ends_at: daysAgo(1) };
  const club = () => ({
    orgs: [{ id: "club", name: "Run", owner_id: "someone", hidden_at: null }],
    org_members: [{ org_id: "club", user_id: "someone" }, { org_id: "club", user_id: "officer" }],
    org_handovers: [{ org_id: "club", from_user: "someone", to_user: "officer" }, { org_id: "other", from_user: "x", to_user: "y" }],
  });
  reset();
  const quiet = club();
  const a = await runSchoolCheckin(fakeService([account("officer", expired)], {}, quiet).service, NOW, { deleteEnabled: true });
  assert.equal(a.deleted, 1);
  assert.deepEqual(quiet.org_handovers.map((o) => o.org_id), ["other"]);

  reset();
  const raced = club();
  const beforeRead = (table: string) => {
    // They become the owner while their files are being removed.
    if (table === "orgs" && g.__checkinTest.purged.length > 0) raced.orgs[0].owner_id = "officer";
  };
  const race = fakeService([account("officer", expired)], { beforeRead }, raced);
  const b = await runSchoolCheckin(race.service, NOW, { deleteEnabled: true });
  assert.equal(b.deleted, 0);
  assert.equal(b.skipped_owner, 1);
  assert.deepEqual(race.deletedUsers, []);
});

test("Dec 14: an account kept as an owner keeps the offers made to it", async () => {
  reset();
  const expired = { school_checkin_sent_at: daysAgo(110), school_grace_ends_at: daysAgo(1) };
  const others = {
    orgs: [
      { id: "club-busy", name: "Chess", owner_id: "owner", hidden_at: null },
      { id: "club", name: "Run", owner_id: "someone", hidden_at: null },
    ],
    org_members: [
      { org_id: "club-busy", user_id: "owner" },
      { org_id: "club-busy", user_id: "member" },
      { org_id: "club", user_id: "someone" },
      { org_id: "club", user_id: "owner" },
    ],
    org_handovers: [{ org_id: "club", from_user: "someone", to_user: "owner" }],
  };
  const { service, deletedUsers } = fakeService([account("owner", expired)], {}, others);
  const out = await runSchoolCheckin(service, NOW, { deleteEnabled: true });
  assert.equal(out.skipped_owner, 1);
  assert.deepEqual(deletedUsers, []);
  assert.deepEqual(others.org_handovers.map((o) => o.org_id), ["club"]);
});

test("B6 with the switch OFF: an owner is only counted as would_delete, and the clubs are never read", async () => {
  reset();
  const expired = { school_checkin_sent_at: daysAgo(110), school_grace_ends_at: daysAgo(1) };
  const { service } = fakeService([account("owner", expired)], {}, {}, ["orgs", "org_members"]);
  const out = await runSchoolCheckin(service, NOW, { deleteEnabled: false });
  assert.equal(out.would_delete, 1);
  assert.equal(out.skipped_owner, 0);
  assert.equal(out.failed, 0);
});
