/**
 * Username holds end (Dec 2026):
 *
 *  - purgeExpiredHandleHolds deletes only holds whose 90 days are over,
 *    answers a count, and never throws: a failure is logged, and a table
 *    that isn't there yet (before 20261202120000) is only noted;
 *  - the daily purge (GET /api/cron/waitlist-purge) runs it after its own
 *    job, and it is never that job's failure;
 *  - the service role may delete holds, never add or change them (the
 *    triggers do that);
 *  - Settings says, before a change is saved, that the old username is held.
 *
 * Run with:
 *   node --test src/lib/profile/handle-hold.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const hold = (await import("./handle-hold.ts" as string)) as typeof import("./handle-hold");

const REPO_ROOT = new URL("../../../", import.meta.url);
const read = (file: string) => readFileSync(new URL(file, REPO_ROOT), "utf8");

type Svc = Parameters<typeof hold.purgeExpiredHandleHolds>[0];

/** A stand-in service client: records the delete and its filter, answers `world`. */
function service(world: { count?: number | null; error?: { code: string; message: string }; throws?: boolean }) {
  const seen: { table?: string; countOption?: unknown; filter?: [string, string, string]; aborted?: boolean } = {};
  const client = {
    from(table: string) {
      seen.table = table;
      return {
        delete(opts?: { count?: string }) {
          seen.countOption = opts?.count;
          return {
            lt(column: string, value: string) {
              seen.filter = ["lt", column, value];
              return {
                abortSignal: async (signal: AbortSignal) => {
                  seen.aborted = signal instanceof AbortSignal;
                  if (world.throws) throw new Error("network down");
                  return world.error ? { count: null, error: world.error } : { count: world.count ?? 0, error: null };
                },
              };
            },
          };
        },
      };
    },
  };
  return { seen, client: client as unknown as Svc };
}

test("only ended holds go, and the answer is how many", async () => {
  const before = Date.now();
  const { seen, client } = service({ count: 3 });
  assert.equal(await hold.purgeExpiredHandleHolds(client), 3);
  assert.equal(seen.table, "username_holds");
  assert.equal(seen.countOption, "exact", "a count, never the usernames");
  assert.equal(seen.filter?.[0], "lt");
  assert.equal(seen.filter?.[1], "held_until");
  const cut = Date.parse(seen.filter?.[2] ?? "");
  assert.ok(cut >= before && cut <= Date.now(), "cut at now: a hold still running stays");
  assert.equal(seen.aborted, true, "it can't hold the cron past its time");
});

test("a failure is logged and answered as null; it never throws", async (t) => {
  const errors = t.mock.method(console, "error", () => {});
  const warns = t.mock.method(console, "warn", () => {});
  assert.equal(await hold.purgeExpiredHandleHolds(service({ error: { code: "57014", message: "canceling statement" } }).client), null);
  assert.equal(await hold.purgeExpiredHandleHolds(service({ throws: true }).client), null);
  assert.equal(errors.mock.callCount(), 2);
  assert.equal(warns.mock.callCount(), 0);
});

test("before the holds table exists, it is only noted", async (t) => {
  const errors = t.mock.method(console, "error", () => {});
  const warns = t.mock.method(console, "warn", () => {});
  for (const code of ["PGRST205", "42P01"]) {
    assert.equal(await hold.purgeExpiredHandleHolds(service({ error: { code, message: "missing" } }).client), null, code);
  }
  assert.equal(errors.mock.callCount(), 0);
  assert.equal(warns.mock.callCount(), 2);
});

test("the daily purge runs it after its own job, and never fails on it", () => {
  const src = read("src/app/api/cron/waitlist-purge/route.ts");
  const job = src.indexOf("deleted = await purgeExpiredWaitlist(service);");
  const purge = src.indexOf("if (service) await purgeExpiredHandleHolds(service);");
  assert.ok(job > 0 && purge > job, "after the job");
  assert.ok(purge < src.indexOf("if (deleted === null)"), "before the answer, whatever the job did");
  assert.equal(src.split("purgeExpiredHandleHolds(").length - 1, 1, "called once");
});

test("the service role may delete holds, never add or change them", () => {
  const migration = read("supabase/migrations/20261202120000_safety_rules.sql");
  assert.match(
    migration,
    /revoke all on table public\.username_holds from public, anon, authenticated, service_role;\s+grant select on table public\.username_holds to service_role;\s+-- The daily purge[^\n]*\n\s*grant delete on table public\.username_holds to service_role;/,
  );
  assert.equal(/grant[^;]*(insert|update)[^;]*on table public\.username_holds/.test(migration), false);
  assert.match(migration, /not has_table_privilege\('service_role', 'public\.username_holds', 'delete'\)/);
  assert.match(migration, /has_table_privilege\('service_role', 'public\.username_holds', 'update'\)/);
});

test("Settings says the old username is held, before a change is saved", () => {
  const src = read("src/components/settings/SettingsClient.tsx");
  const card = src.slice(src.indexOf("function HandleCard("), src.indexOf("function leaveDeviceSafely("));
  const line = card.indexOf("Nobody else can take your old one for 90 days.");
  assert.ok(line > card.indexOf('placeholder="your_handle"'), "next to the username field");
  const shown = card.slice(card.lastIndexOf("{!onCooldown &&", line), line);
  // Only while a change waits to be saved, and never for an automatic handle.
  assert.match(shown, /value\.trim\(\)\.toLowerCase\(\) !== savedHandle/);
  assert.match(shown, /!\/\^u\[a-f0-9\]\{32\}\$\/\.test\(savedHandle\)/);
  assert.equal(hold.HANDLE_HOLD_DAYS, 90);
});
