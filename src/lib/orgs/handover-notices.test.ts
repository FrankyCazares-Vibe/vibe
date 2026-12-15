/**
 * The hand-over notices' writer (Dec 14, 2026): which kind goes to whom, an
 * offer replacing the one before it, what "drop" deletes, and that nothing
 * here can fail the action that called it.
 *
 * Run with: node --test src/lib/orgs/handover-notices.test.ts
 */
import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test } from "node:test";

const { registerHooks } = nodeModule as unknown as {
  registerHooks: (hooks: { resolve: (s: string, c: unknown, n: (s: string, c?: unknown) => unknown) => unknown }) => void;
};
const W = "globalThis.__handoverNotices";
const INSERT = `data:text/javascript,${encodeURIComponent(
  `export async function insertNotice(n, o) { ${W}.log.push(["insert", n, o.service === ${W}.service]); if (${W}.boom) throw new Error("boom"); return ${W}.result; }`,
)}`;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === "@/lib/notify/insert-notice" ? { url: INSERT, format: "module", shortCircuit: true } : next(specifier, context),
});
const { sendHandoverNotice, dropHandoverOffer } = (await import(
  new URL("./handover-notices.ts", import.meta.url).href
)) as typeof import("./handover-notices");

const ORG = "11111111-1111-4111-8111-111111111111";
const OWNER = "22222222-2222-4222-8222-222222222222";
const OFFICER = "33333333-3333-4333-8333-333333333333";

type World = { log: unknown[]; boom: boolean; result: unknown; service: never };
function world(over: Partial<World> = {}, dbFails = false): World {
  const log: unknown[] = [];
  const service = {
    from(table: string) {
      const filters: unknown[] = [];
      const q = {
        delete: () => q,
        eq: (c: string, v: unknown) => (filters.push([c, v]), q),
        then(resolve: (v: unknown) => void) {
          log.push(["delete", table, filters]);
          resolve({ error: dbFails ? { code: "XX000" } : null });
        },
      };
      return q;
    },
  } as never;
  const w = { log, boom: false, result: { ok: true, inserted: 1, skipped: 0 }, service, ...over };
  (globalThis as unknown as { __handoverNotices: World }).__handoverNotices = w;
  return w;
}
const OFFER_DROP = ["delete", "notifications", [["type", "club_handover_offer"], ["org_id", ORG]]];

test("each kind goes to the one person it's for; an offer clears the club's last one first", async () => {
  const w = world();
  await sendHandoverNotice(w.service, { kind: "offer", orgId: ORG, toUserId: OFFICER, actorId: OWNER });
  await sendHandoverNotice(w.service, { kind: "done", orgId: ORG, toUserId: OWNER, actorId: OFFICER });
  await sendHandoverNotice(w.service, { kind: "declined", orgId: ORG, toUserId: OWNER, actorId: OFFICER });
  assert.deepEqual(w.log, [
    OFFER_DROP,
    ["insert", { userId: OFFICER, type: "club_handover_offer", actorId: OWNER, orgId: ORG }, true],
    ["insert", { userId: OWNER, type: "club_handover_done", actorId: OFFICER, orgId: ORG }, true],
    ["insert", { userId: OWNER, type: "club_handover_declined", actorId: OFFICER, orgId: ORG }, true],
  ]);
});

test("drop takes the club's offer notice, or one person's, and no other kind", async () => {
  const w = world();
  await dropHandoverOffer(w.service, { orgId: ORG });
  await dropHandoverOffer(w.service, { orgId: ORG, userId: OFFICER });
  assert.deepEqual(w.log, [
    OFFER_DROP,
    ["delete", "notifications", [["type", "club_handover_offer"], ["org_id", ORG], ["user_id", OFFICER]]],
  ]);
});

test("neither ever throws, and the log never names a person", async () => {
  const said: unknown[][] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => void said.push(args);
  try {
    const thrower = { from() { throw new Error("no database"); } } as never;
    await dropHandoverOffer(thrower, { orgId: ORG, userId: OFFICER });
    await sendHandoverNotice(world({ boom: true }, true).service, { kind: "offer", orgId: ORG, toUserId: OFFICER, actorId: OWNER });
    const behind = world({ result: { ok: false, reason: "schema_behind", inserted: 0, skipped: 0 } });
    await sendHandoverNotice(behind.service, { kind: "done", orgId: ORG, toUserId: OWNER, actorId: OFFICER });
  } finally {
    console.error = original;
  }
  assert.equal(said.length, 4);
  assert.doesNotMatch(JSON.stringify(said), new RegExp(`${OWNER}|${OFFICER}`));
});
