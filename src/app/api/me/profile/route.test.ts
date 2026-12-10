/**
 * PATCH /api/me/profile and the owner's club kinds ("What are you into?",
 * Dec 10, 2026) against an in-memory service client: the kinds go in the SAME
 * statement as the plain profile fields (so a refused save stores none of
 * them), an unknown id is a 400 with nothing written, a database before
 * 20261210100000 answers 503 `interests_not_ready`, and the answer echoes
 * `interest_kinds` only when this save wrote them. No live database.
 *
 * Run with:
 *   node --test src/app/api/me/profile/route.test.ts
 */

import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (s: string, c: unknown, next: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("route.test.ts needs Node >= 22.15");
const SRC_ROOT = new URL("../../../../", import.meta.url);
const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const W = "globalThis.__pp";
const STUBS: Record<string, string> = {
  "server-only": stub(""),
  "@/lib/supabase/server": stub(`export async function createSupabaseServerClient() { return ${W}.client; }`),
  "@/lib/supabase/service": stub(`export function createSupabaseServiceClient() { return ${W}.client; }`),
  "@/lib/rate-limit": stub(
    "export async function rateLimit() { return { allowed: true, retryAfterSec: 0 }; }\nexport function tooManyRequests() { return new Response('{}', { status: 429 }); }",
  ),
  "@/lib/moderation/access": stub(
    "export async function requireNotRestricted() { return null; }\nexport function contentBlockedResponse() { return new Response('{}', { status: 400 }); }",
  ),
  "@/lib/moderation/profile-filter": stub("export async function blockedProfileField() { return null; }"),
  "@/lib/profile/handle-change": stub("export async function changeHandleForUser() { return { ok: true }; }"),
  "@/lib/profile/name-rule-save": stub(
    `export const isNameRuleRefusal = (e) => !!(e && e.nameRule);\nexport const nameNotAllowedResponse = () => new Response(JSON.stringify({ ok: false, code: "name_not_allowed" }), { status: 400 });\nexport async function newNameRefused() { return false; }`,
  ),
  "@/lib/media/profile-photo-retire": stub(
    "export async function readProfilePhotoColumns() { return { avatar_url: null, banner_url: null }; }\nexport async function firstMissingProfilePhoto() { return null; }\nexport async function retireProfilePhotos() {}",
  ),
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/server") return nextResolve("next/server.js", context);
    if (STUBS[specifier]) return { url: STUBS[specifier], format: "module", shortCircuit: true };
    if (specifier.startsWith("@/")) return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context);
    // Extensionless relative imports inside src/lib (Next resolves them; node doesn't).
    if (specifier.startsWith(".") && !/\.[cm]?[jt]sx?$/.test(specifier)) {
      try {
        return nextResolve(`${specifier}.ts`, context);
      } catch {
        return nextResolve(specifier, context);
      }
    }
    return nextResolve(specifier, context);
  },
});

const ME = "aaaaaaaa-0000-4000-8000-000000000002";

type Write = { patch: Record<string, unknown>; id: unknown };

function fakeClient(writes: Write[], writeError: unknown) {
  return {
    auth: { getUser: async () => ({ data: { user: { id: ME } }, error: null }) },
    from: (table: string) => {
      assert.equal(table, "users");
      let patch: Record<string, unknown> | null = null;
      const b: Record<string, unknown> = {};
      b.select = () => b;
      b.update = (p: Record<string, unknown>) => ((patch = p), b);
      b.eq = (_c: string, v: unknown) => {
        if (patch) {
          writes.push({ patch, id: v });
          return Promise.resolve({ data: null, error: writeError });
        }
        return b;
      };
      b.maybeSingle = async () => ({ data: null, error: null });
      b.single = async () => ({ data: { id: ME, looking_for: ["exploring"] }, error: null });
      return b;
    },
  };
}

const routeSpecifier = "./route.ts";
const { PATCH } = (await import(routeSpecifier)) as typeof import("./route");

async function patch(body: unknown, writeError: unknown = null) {
  const writes: Write[] = [];
  (globalThis as Record<string, unknown>).__pp = { client: fakeClient(writes, writeError) };
  const res = await PATCH(new Request("http://x/api/me/profile", { method: "PATCH", body: JSON.stringify(body) }));
  return { status: res.status, json: (await res.json()) as Record<string, unknown>, writes };
}

test("kinds and 'here for' save in ONE statement; the answer echoes the kinds", async () => {
  const r = await patch({ looking_for: ["exploring"], interest_kinds: ["sports-fitness", "faith"] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.writes, [
    { patch: { looking_for: ["exploring"], interest_kinds: ["faith", "sports-fitness"] }, id: ME },
  ]);
  assert.deepEqual(r.json.interest_kinds, ["faith", "sports-fitness"]);
});

test("kinds alone are a valid save; null clears", async () => {
  const r = await patch({ interest_kinds: null });
  assert.equal(r.status, 200);
  assert.deepEqual(r.writes, [{ patch: { interest_kinds: [] }, id: ME }]);
});

test("an unknown kind is 400 interest_kinds_invalid, nothing written", async () => {
  const r = await patch({ looking_for: ["exploring"], interest_kinds: ["faith", "x"] });
  assert.equal(r.status, 400);
  assert.equal(r.json.code, "interest_kinds_invalid");
  assert.equal(r.writes.length, 0);
});

test("a save without kinds never writes or echoes them", async () => {
  const r = await patch({ looking_for: ["exploring"] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.writes, [{ patch: { looking_for: ["exploring"] }, id: ME }]);
  assert.equal("interest_kinds" in r.json, false);
});

test("a refused save (name rule) stores nothing: the kinds were in the refused statement", async () => {
  const r = await patch({ name: "A Name", interest_kinds: ["faith"] }, { nameRule: true });
  assert.equal(r.status, 400);
  assert.equal(r.json.code, "name_not_allowed");
  assert.equal(r.writes.length, 1);
  assert.deepEqual(r.writes[0]?.patch, { name: "A Name", interest_kinds: ["faith"] });
  assert.equal("interest_kinds" in r.json, false);
});

test("a database error fails the whole save, kinds included, with no echo", async () => {
  const r = await patch({ looking_for: ["exploring"], interest_kinds: ["faith"] }, { code: "XX000", message: "boom" });
  assert.equal(r.status, 500);
  assert.equal(r.writes.length, 1);
  assert.equal("interest_kinds" in r.json, false);
});

test("before the migration: 503 interests_not_ready", async () => {
  const r = await patch({ interest_kinds: ["faith"] }, {
    code: "PGRST204",
    message: "Could not find the 'interest_kinds' column of 'users' in the schema cache",
  });
  assert.equal(r.status, 503);
  assert.equal(r.json.code, "interests_not_ready");
});
