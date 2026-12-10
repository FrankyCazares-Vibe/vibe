/**
 * GET /api/me/otto/settings (Dec 10, B10): the account's theme, read back to
 * its owner so a new device can take it (ThemeSync + account-theme.ts).
 * Against fakes: the signed-in user and an in-memory `users` row. No live
 * database.
 *
 * Run with:
 *   node --test src/app/api/me/otto/settings/route.test.ts
 */

import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (s: string, c: unknown, next: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("route.test.ts needs Node >= 22.15");
const SRC_ROOT = new URL("../../../../../", import.meta.url);
const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const W = "globalThis.__ots";
const STUBS: Record<string, string> = {
  "server-only": stub(""),
  "@/lib/supabase/server": stub(`export async function createSupabaseServerClient() { return ${W}.client; }`),
  "@/lib/supabase/service": stub(`export function createSupabaseServiceClient() { return ${W}.client; }`),
  "@/lib/rate-limit": stub(
    "export async function rateLimit() { return { allowed: true, retryAfterSec: 0 }; }\n" +
      "export function tooManyRequests() { return new Response('{}', { status: 429 }); }",
  ),
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/server") return nextResolve("next/server.js", context);
    if (STUBS[specifier]) return { url: STUBS[specifier], format: "module", shortCircuit: true };
    if (specifier.startsWith("@/")) return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context);
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      // settings.ts imports its neighbours without an extension.
      if (specifier.startsWith(".") && !/\.[cm]?[jt]sx?$/.test(specifier)) return nextResolve(`${specifier}.ts`, context);
      throw err;
    }
  },
});

const ME = "aaaaaaaa-0000-4000-8000-000000000001";
const OTHER = "bbbbbbbb-0000-4000-8000-000000000002";

function world(opts: { signedIn?: boolean; settings?: Record<string, unknown>; fail?: boolean } = {}) {
  const asked: string[] = [];
  const rows = [
    { id: ME, otto_settings: opts.settings ?? null },
    { id: OTHER, otto_settings: { theme: "light" } },
  ];
  const client = {
    auth: {
      getUser: async () =>
        opts.signedIn === false
          ? { data: { user: null }, error: null }
          : { data: { user: { id: ME } }, error: null },
    },
    from: (table: string) => {
      let id: unknown = null;
      const b = {
        select: (cols: string) => (asked.push(`${table}:${cols}`), b),
        eq: (col: string, v: unknown) => (col === "id" && (id = v), b),
        maybeSingle: async () =>
          opts.fail
            ? { data: null, error: { code: "XX000" } }
            : { data: rows.find((r) => r.id === id) ?? null, error: null },
      };
      return b;
    },
  };
  (globalThis as unknown as { __ots: unknown }).__ots = { client };
  return { asked };
}

const routeSpecifier = "./route.ts";
const route = (await import(routeSpecifier)) as typeof import("./route");
const get = async () => {
  const res = await route.GET();
  return { status: res.status, cache: res.headers.get("cache-control"), body: (await res.json()) as Record<string, unknown> };
};

test("signed out: 401, nothing read", async () => {
  const w = world({ signedIn: false });
  const { status, body, cache } = await get();
  assert.equal(status, 401);
  assert.equal(body.ok, false);
  assert.equal(cache, "private, no-store");
  assert.deepEqual(w.asked, []);
});

test("the owner gets their own theme and nothing else from otto_settings", async () => {
  for (const theme of ["light", "dark", "system"]) {
    world({ settings: { theme, push: { off: ["like"] }, look: { colour: "coral" } } });
    const { status, body, cache } = await get();
    assert.equal(status, 200);
    assert.deepEqual(body, { ok: true, theme });
    assert.equal(cache, "private, no-store");
  }
});

test("no pick, or a stored value that isn't one of the three words: theme null", async () => {
  for (const settings of [undefined, {}, { theme: "night" }, { theme: 1 }]) {
    world({ settings });
    assert.deepEqual((await get()).body, { ok: true, theme: null }, JSON.stringify(settings));
  }
});

test("the read is scoped to the signed-in id; a failed read is 500", async () => {
  const w = world({ settings: { theme: "dark" } });
  await get();
  assert.deepEqual(w.asked, ["users:otto_settings"]);
  world({ fail: true });
  const { status, body } = await get();
  assert.equal(status, 500);
  assert.equal(body.ok, false);
});
