/**
 * attachNotificationOrgs (the club behind a notice, for both notification
 * readers), on a stand-in service client. The rule added Dec 14: given the
 * viewer, an offer notice ("{Club} wants you to be its owner") shows only
 * while the offer to them stands; one that ran out or ended with a
 * demotion, removal or leave drops. A failed offers read keeps the row.
 *
 * Run with:
 *   node --test src/lib/orgs/notification-orgs.test.ts
 */

import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (s: string, c: unknown, next: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("notification-orgs.test.ts needs Node >= 22.15");
const SRC_ROOT = new URL("../../", import.meta.url);
const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const STUBS: Record<string, string> = {
  "server-only": stub(""),
  "@/lib/org-asset-url": stub("export function orgAssetProxyUrl(handle, url) { return url; }"),
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (STUBS[specifier]) return { url: STUBS[specifier], format: "module", shortCircuit: true };
    if (specifier.startsWith("@/")) return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context);
    return nextResolve(specifier, context);
  },
});

const path = "./notification-orgs.ts";
const { attachNotificationOrgs } = (await import(path)) as typeof import("./notification-orgs");

type Row = Record<string, unknown>;
const ME = "me";
const later = new Date(Date.now() + 86_400_000).toISOString();
const earlier = new Date(Date.now() - 86_400_000).toISOString();

/** In-memory PostgREST for `orgs` and `org_handovers`: eq, in, gt. */
function service(tables: Record<string, Row[]>, failing: string[] = []) {
  return {
    from(table: string) {
      const tests: ((r: Row) => boolean)[] = [];
      const b: Record<string, unknown> = {};
      b.select = () => b;
      b.eq = (c: string, v: unknown) => (tests.push((r) => r[c] === v), b);
      b.in = (c: string, vs: unknown[]) => (tests.push((r) => vs.includes(r[c])), b);
      b.gt = (c: string, v: string) => (tests.push((r) => String(r[c]) > v), b);
      b.then = (ok: (v: unknown) => unknown) =>
        Promise.resolve(
          failing.includes(table)
            ? { data: null, error: { code: "XX000" } }
            : { data: (tables[table] ?? []).filter((r) => tests.every((t) => t(r))), error: null },
        ).then(ok);
      return b;
    },
  } as never;
}

const orgs = [
  { id: "run", handle: "run", name: "Run", logo_url: null, hidden_at: null },
  { id: "chess", handle: "chess", name: "Chess", logo_url: null, hidden_at: null },
  { id: "film", handle: "film", name: "Film", logo_url: null, hidden_at: null },
];
const rows = [
  { id: "n1", type: "club_handover_offer", org_id: "run" },
  { id: "n2", type: "club_handover_offer", org_id: "chess" },
  { id: "n3", type: "club_handover_offer", org_id: "film" },
  { id: "n4", type: "club_handover_done", org_id: "chess" },
  { id: "n5", type: "like", org_id: null },
];

test("an offer notice stays only while the offer to the viewer stands", async () => {
  const offers = [
    { org_id: "run", to_user: ME, expires_at: later },
    // Ran out.
    { org_id: "chess", to_user: ME, expires_at: earlier },
    // Film's offer is now to someone else (theirs ended when they were demoted).
    { org_id: "film", to_user: "other", expires_at: later },
  ];
  const out = await attachNotificationOrgs(service({ orgs, org_handovers: offers }), rows, ME);
  assert.deepEqual(out.map((r) => r.id), ["n1", "n4", "n5"]);
  assert.equal(out[0].org?.name, "Run");
});

test("without a viewer, or when the offers can't be read, every row stays", async () => {
  const none = await attachNotificationOrgs(service({ orgs, org_handovers: [] }), rows);
  assert.deepEqual(none.map((r) => r.id), ["n1", "n2", "n3", "n4", "n5"]);
  const failed = await attachNotificationOrgs(service({ orgs }, ["org_handovers"]), rows, ME);
  assert.deepEqual(failed.map((r) => r.id), ["n1", "n2", "n3", "n4", "n5"]);
});
