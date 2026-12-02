/**
 * A club setup link never makes a verified club (Dec 2026):
 *
 *  - the database function makes every setup link's club unchecked, old
 *    links included (the migration changes that one value in place);
 *  - the store never saves a link as checked and reads every link as
 *    unchecked; POST /api/admin/club-links ignores a `checked` an older page
 *    sends; nothing logs a verify that didn't happen;
 *  - the founder's tool says so, and offers Verify club on a used link
 *    whose club isn't verified yet (the clubs list's logged action).
 *
 * Run with:
 *   node --test src/lib/club-links/setup-unchecked.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("setup-unchecked.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../", import.meta.url);
const REPO_ROOT = new URL("../../../", import.meta.url);
const dataModule = (code: string) => `data:text/javascript,${encodeURIComponent(code)}`;
const STUBS: Record<string, string> = {
  "server-only": dataModule(""),
  "next/server": dataModule("export class NextResponse { static json(body, init) { return { status: (init && init.status) || 200, body }; } }"),
  "@/lib/auth/require-platform-admin": dataModule(
    "export async function requirePlatformAdmin() { return { ok: true, userId: 'founder-1' }; }\n" +
      "export const ADMIN_READ_LIMIT = {}; export const ADMIN_WRITE_LIMIT = {};\n" +
      "export function adminWriteKey(id) { return 'w:' + id; }\n" +
      "export function adminFail(status, code, error) { return { status, body: { ok: false, code, error } }; }",
  ),
  "@/lib/rate-limit": dataModule(
    "export async function rateLimit() { return { allowed: true }; }\nexport function tooManyRequests() { return { status: 429 }; }",
  ),
  "@/lib/supabase/service": dataModule("export function createSupabaseServiceClient() { return globalThis.__su.service; }"),
  "@/lib/auth/site-url": dataModule("export function getSiteOriginForRequest() { return 'https://vibe.test'; }"),
};
registerHooks({
  resolve(specifier, context, nextResolve) {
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

const paths = { store: "./store.ts", route: "../../app/api/admin/club-links/route.ts" };
const store = (await import(paths.store)) as typeof import("./store");
const route = (await import(paths.route)) as typeof import("../../app/api/admin/club-links/route");
const read = (file: string, root: URL = SRC_ROOT) => readFileSync(new URL(file, root), "utf8");
const MIGRATION = read("supabase/migrations/20261202120000_safety_rules.sql", REPO_ROOT);

const ROW = {
  id: "link-1",
  kind: "setup",
  org_id: null,
  club_name: "Chess Club",
  club_handle: "chess-club",
  checked: true,
  max_signups: 1,
  expires_at: "2026-12-09T00:00:00.000Z",
  off_at: null,
  used_at: null,
  used_by: null,
  created_by: "founder-1",
  created_at: "2026-12-02T00:00:00.000Z",
};

/** A fake service client: every insert is kept, every read answers `rows`. */
function fakeService(rows: unknown[] = [ROW]) {
  const inserts: Record<string, unknown>[] = [];
  const client = {
    from() {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq", "is", "gt", "order", "limit"]) q[m] = () => q;
      q.insert = (payload: Record<string, unknown>) => {
        inserts.push(payload);
        return q;
      };
      q.single = async () => ({ data: { ...ROW, ...(inserts.at(-1) ?? {}) }, error: null });
      q.maybeSingle = async () => ({ data: rows[0] ?? null, error: null });
      q.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(ok);
      return q;
    },
  };
  (globalThis as unknown as { __su: unknown }).__su = { service: client };
  return { client: client as unknown as Parameters<typeof store.createSetupLink>[0], inserts };
}

test("the database makes every setup link's club unchecked, changing only that value", () => {
  const original = read("supabase/migrations/20261021110000_club_links.sql", REPO_ROOT);
  // The value the migration replaces is in the function exactly once.
  assert.equal(original.split("p_campus, l.checked)").length - 1, 1);
  assert.match(MIGRATION, /execute replace\(def, 'p_campus, l\.checked\)', 'p_campus, false\)'\);/);
  assert.match(MIGRATION, /md5\(def\) is distinct from 'e6a95bcf20308f8704a6d4e47e1e262e'/);
});

test("the store never saves a link as checked, and reads every link as unchecked", async () => {
  const { client, inserts } = fakeService();
  const made = await store.createSetupLink(client, { name: "Chess Club", handle: "chess-club", actorId: "founder-1" });
  assert.equal(made.ok, true);
  assert.equal(inserts[0].checked, false);
  if (made.ok) assert.equal(made.link.checked, false);
  const found = await store.findClubLinkById(client, "link-1");
  assert.equal(found?.checked, false, "an old row saved as checked");
  const list = await store.listSetupLinks(fakeService([{ ...ROW, club: { handle: "chess-club", name: "Chess Club", verified: false } }]).client);
  assert.deepEqual([list[0].checked, list[0].club], [false, { handle: "chess-club", name: "Chess Club", verified: false }]);
});

test("POST /api/admin/club-links: no checked needed, and one sent is ignored", async () => {
  for (const body of [{ name: "Chess Club" }, { name: "Chess Club", checked: true }]) {
    const { inserts } = fakeService([]);
    const res = (await route.POST(new Request("https://vibe.test/api/admin/club-links", { method: "POST", body: JSON.stringify(body) }))) as unknown as {
      status: number;
      body: { ok: boolean; link: { checked: boolean } };
    };
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(inserts[0].checked, false, JSON.stringify(body));
    assert.equal(res.body.link.checked, false);
  }
});

test("a redeemed setup link logs no verify: only Verify club does", () => {
  const redeem = read("lib/club-links/redeem.ts");
  assert.equal(redeem.includes("org_verify"), false);
  assert.equal(redeem.includes("logModerationAction"), false);
  const verify = read("app/api/admin/orgs/[slug]/verify/route.ts");
  assert.match(verify, /action: verified \? "org_verify" : "org_unverify"/);
  assert.match(verify, /actorId: gate\.userId/);
});

test("the founder's tool: no checked switch, the words, and Verify club on a used link", () => {
  const card = read("app/admin/club-links-card.tsx");
  assert.equal(card.includes("We met in person"), false);
  assert.equal(/role="switch"/.test(card), false);
  assert.match(card, /This link makes the club page\. The club starts unchecked: check the club, then tap Verify club in the list below\./);
  assert.match(card, /export const NOT_CHECKED_YET = "Not checked yet";/);
  assert.match(card, /`\/api\/admin\/orgs\/\$\{encodeURIComponent\(club\.handle\)\}\/verify`,\s*\{ verified: true \}/);
  assert.match(card, /\{l\.club && !l\.club\.verified \? \(/);
  assert.equal(/\{ name: clean, handle, checked \}/.test(card), false);
  assert.match(read("app/admin/admin-orgs-client.tsx"), /\{o\.verified \? "Unverify" : "Verify club"\}/);
});
