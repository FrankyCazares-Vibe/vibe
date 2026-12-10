/**
 * POST /api/me/onboarding-step {step:"interests"} ("What are you into?",
 * Dec 10, 2026) against an in-memory service client: a new account needs one
 * "here for" and one club kind, an older one doesn't; unknown kinds are
 * refused; the write is the two owner-only columns and nothing else; the
 * answer never echoes `interest_kinds`; a database before 20261210100000
 * answers 503 `interests_not_ready`. No live database.
 *
 * Run with:
 *   node --test src/app/api/me/onboarding-step/route.test.ts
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
const W = "globalThis.__os";
const STUBS: Record<string, string> = {
  "server-only": stub(""),
  "@/lib/supabase/server": stub(`export async function createSupabaseServerClient() { return ${W}.client; }`),
  "@/lib/supabase/service": stub(`export function createSupabaseServiceClient() { return ${W}.client; }`),
  "@/lib/rate-limit": stub("export async function rateLimit() { return { allowed: true, retryAfterSec: 0 }; }"),
  "@/lib/moderation/access": stub(
    "export async function requireNotRestricted() { return null; }\nexport function contentBlockedResponse() { return new Response('{}', { status: 400 }); }",
  ),
  "@/lib/moderation/profile-filter": stub("export async function blockedProfileField() { return null; }"),
  "@/lib/moderation/token-filter": stub("export function checkToken() { return { ok: true }; }"),
  "@/lib/profile/handle-change": stub("export async function changeHandleForUser() { return { ok: true }; }"),
  "@/lib/profile/name-rule-save": stub(
    "export const isNameRuleRefusal = () => false;\nexport const nameNotAllowedResponse = () => new Response('{}', { status: 400 });\nexport async function newNameRefused() { return false; }",
  ),
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/server") return nextResolve("next/server.js", context);
    if (STUBS[specifier]) return { url: STUBS[specifier], format: "module", shortCircuit: true };
    if (specifier.startsWith("@/")) return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context);
    return nextResolve(specifier, context);
  },
});

const ME = "aaaaaaaa-0000-4000-8000-000000000001";
const NEW_ACCOUNT = "2026-12-11T15:00:00.000Z";
const OLD_ACCOUNT = "2026-11-01T15:00:00.000Z";

type Write = { patch: Record<string, unknown>; id: unknown };

function fakeClient(row: Record<string, unknown>, writes: Write[], writeError: unknown = null) {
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
      b.maybeSingle = async () => ({ data: row, error: null });
      return b;
    },
  };
}

const routeSpecifier = "./route.ts";
const { POST } = (await import(routeSpecifier)) as typeof import("./route");

async function post(body: unknown, row: Record<string, unknown>, writeError: unknown = null) {
  const writes: Write[] = [];
  (globalThis as Record<string, unknown>).__os = { client: fakeClient(row, writes, writeError) };
  const res = await POST(new Request("http://x/api/me/onboarding-step", { method: "POST", body: JSON.stringify(body) }));
  return { status: res.status, json: (await res.json()) as Record<string, unknown>, writes };
}

const verified = (createdAt: string) => ({ school_verified: true, otto_answers: null, created_at: createdAt });

test("a new account saves one of each; only the two columns, no echo", async () => {
  const r = await post(
    { step: "interests", looking_for: ["exploring", "meeting-people"], interest_kinds: ["sports-fitness", "faith"] },
    verified(NEW_ACCOUNT),
  );
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { ok: true });
  assert.deepEqual(r.writes, [
    { patch: { looking_for: ["meeting-people", "exploring"], interest_kinds: ["faith", "sports-fitness"] }, id: ME },
  ]);
});

test("a new account must pick: 400 with the field, nothing written", async () => {
  const a = await post({ step: "interests", looking_for: [], interest_kinds: ["faith"] }, verified(NEW_ACCOUNT));
  assert.equal(a.status, 400);
  assert.equal(a.json.code, "looking_for_required");
  assert.equal(a.json.field, "looking_for");
  const b = await post({ step: "interests", looking_for: ["exploring"], interest_kinds: [] }, verified(NEW_ACCOUNT));
  assert.equal(b.status, 400);
  assert.equal(b.json.code, "interest_kinds_required");
  assert.equal(a.writes.length + b.writes.length, 0);
});

test("an older account may save empty answers", async () => {
  const r = await post({ step: "interests", looking_for: [], interest_kinds: [] }, verified(OLD_ACCOUNT));
  assert.equal(r.status, 200);
  assert.deepEqual(r.writes[0]?.patch, { looking_for: [], interest_kinds: [] });
});

test("an unknown kind is refused", async () => {
  const r = await post({ step: "interests", looking_for: ["exploring"], interest_kinds: ["faith", "x"] }, verified(OLD_ACCOUNT));
  assert.equal(r.status, 400);
  assert.equal(r.json.code, "interest_kinds_invalid");
  assert.equal(r.writes.length, 0);
});

test("an unverified account is refused before anything is read from the body", async () => {
  const r = await post({ step: "interests", looking_for: ["exploring"], interest_kinds: ["faith"] }, {
    school_verified: false,
    open_access: false,
    created_at: NEW_ACCOUNT,
  });
  assert.equal(r.status, 403);
  assert.equal(r.writes.length, 0);
});

test("before the migration: 503 interests_not_ready", async () => {
  const r = await post(
    { step: "interests", looking_for: ["exploring"], interest_kinds: ["faith"] },
    verified(NEW_ACCOUNT),
    { code: "PGRST204", message: "Could not find the 'interest_kinds' column of 'users' in the schema cache" },
  );
  assert.equal(r.status, 503);
  assert.equal(r.json.code, "interests_not_ready");
});
