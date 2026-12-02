/**
 * The gold "Verified by Vibe" seal on the club link pages (/c/<code> and
 * /c/welcome) comes from the club's own row (`orgs.verified`) and nothing
 * else. A setup link that hasn't made its club yet never shows it, whatever
 * the link row says. Two locks:
 *   1. loadClubLinkView, run against a stand-in database, with a link row
 *      that claims `checked`;
 *   2. /c/welcome draws the seal through the same clubHasSeal, and neither
 *      file reads the link's `checked` at all.
 *
 * Run with:
 *   node --test src/app/c/club-link-view.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("club-link-view.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../", import.meta.url);
const dataModule = (code: string) => `data:text/javascript,${encodeURIComponent(code)}`;
const STUBS: Record<string, string> = {
  "server-only": dataModule(""),
  "@/lib/supabase/service": dataModule("export function createSupabaseServiceClient() { return globalThis.__clv.service; }"),
  // The store as an older reader that passes a link's `checked` through.
  "@/lib/club-links/store": dataModule(
    "export async function findClubLinkByCode() { return globalThis.__clv.link; }\n" +
      "export function clubLinkState() { return 'live'; }",
  ),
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

const view = (await import("./club-link-view.ts" as string)) as typeof import("./club-link-view");

type Org = { name: string; handle: string; logo_url: string | null; verified: unknown; hidden_at: string | null };
const state = globalThis as unknown as { __clv: { link: unknown; service: unknown; orgReads: number } };

/** A link row; `checked: true` on purpose, as a link saved before setup links stopped checking clubs. */
function link(kind: "setup" | "members", orgId: string | null) {
  return {
    id: "link-1",
    kind,
    org_id: orgId,
    club_name: "Chess Club",
    club_handle: "chess-club",
    checked: true,
    max_signups: 1,
    expires_at: "2099-01-01T00:00:00.000Z",
    off_at: null,
    used_at: null,
    used_by: null,
    created_by: null,
    created_at: "2026-12-02T00:00:00.000Z",
  };
}

function setUp(row: ReturnType<typeof link>, org: Org | null) {
  state.__clv = {
    link: row,
    orgReads: 0,
    service: {
      from: (table: string) => {
        assert.equal(table, "orgs");
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => {
                state.__clv.orgReads += 1;
                return { data: org, error: null };
              },
            }),
          }),
        };
      },
    },
  };
}

const CODE = "ABCDEFGHJKMNPQRS";
const org = (verified: unknown): Org => ({ name: "Chess Club", handle: "chess-club", logo_url: null, verified, hidden_at: null });

test("clubHasSeal: only a club a founder verified", () => {
  assert.equal(view.clubHasSeal(null), false);
  assert.equal(view.clubHasSeal(undefined), false);
  assert.equal(view.clubHasSeal({ verified: false }), false);
  assert.equal(view.clubHasSeal({ verified: "true" }), false);
  assert.equal(view.clubHasSeal({}), false);
  assert.equal(view.clubHasSeal({ verified: true }), true);
});

test("a setup link with no club yet shows no seal, whatever the link row says", async () => {
  setUp(link("setup", null), null);
  const got = await view.loadClubLinkView(CODE);
  assert.ok(got);
  assert.equal(got.club.checked, false);
  assert.equal(state.__clv.orgReads, 0, "no club to read");
});

test("once the club exists, the seal follows orgs.verified", async () => {
  const cases = [
    ["setup", false, false],
    ["setup", true, true],
    ["members", true, true],
  ] as const;
  for (const [i, [kind, verified, want]] of cases.entries()) {
    setUp(link(kind, `org-${i}`), org(verified));
    const got = await view.loadClubLinkView(`${CODE.slice(0, 15)}${i}`);
    assert.ok(got, `${kind} ${verified}`);
    assert.equal(got.club.checked, want, `${kind} ${verified}`);
    assert.equal(state.__clv.orgReads, 1);
  }
});

test("/c/welcome draws the seal through clubHasSeal; neither file reads the link's checked", () => {
  const read = (rel: string) =>
    readFileSync(new URL(rel, import.meta.url), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/[^\n]*/g, "");
  const welcome = read("./welcome/page.tsx");
  assert.match(welcome, /let checked = clubHasSeal\(null\);/);
  assert.match(welcome, /checked = clubHasSeal\(org\);/);
  const viewFile = read("./club-link-view.ts");
  for (const [name, text] of [
    ["club-link-view.ts", viewFile],
    ["welcome/page.tsx", welcome],
  ]) {
    assert.doesNotMatch(text, /\blink\.checked\b/, name);
  }
  // One place decides: clubHasSeal itself.
  assert.equal(viewFile.match(/\.verified === true/g)?.length, 1);
  assert.doesNotMatch(welcome, /\.verified === true/);
});
