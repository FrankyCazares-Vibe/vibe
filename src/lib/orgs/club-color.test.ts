/**
 * Tests for `club-color.ts`: one colour per club, the Clubs tab's own, so
 * the club page, its posts, the Look preview and the link picture match the
 * Clubs tab and the Events rows; and the old coral-into-violet tile is gone.
 *
 * Run with:
 *   node --test src/lib/orgs/club-color.test.ts
 *
 * WHY THE RESOLVE HOOK: Node's type stripping doesn't resolve the "@/…"
 * alias or add file extensions.
 */

import test from "node:test";
import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { pathToFileURL } from "node:url";
import { join } from "node:path";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: {
    resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown;
  }) => void;
};
if (typeof registerHooks !== "function") {
  throw new Error("club-color.test.ts needs Node >= 22.15 (module.registerHooks)");
}
const SRC = join(process.cwd(), "src");
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      const url = pathToFileURL(join(SRC, `${specifier.slice(2)}.ts`)).href;
      return { url, format: "module-typescript", shortCircuit: true };
    }
    if (specifier.startsWith(".") && !/\.[cm]?[jt]s$/.test(specifier)) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
});

const C = await import("./club-color");
const M = await import("../../components/campus/tonight/org-mark");

const IDS = [
  "00000000-0000-4000-8000-000000000001",
  "5b8f9c1e-2d3a-4b5c-9d8e-7f6a5b4c3d2e",
  "a",
  "",
];

test("a club's colour is the Clubs tab's colour, from the shared eight", () => {
  for (const id of IDS) {
    assert.equal(C.clubColor(id), M.colorForOrg(id));
    assert.ok(M.ORG_PALETTE.includes(C.clubColor(id)), id);
  }
});

test("the same id always gets the same colour", () => {
  const id = IDS[1];
  assert.equal(C.clubColor(id), C.clubColor(id));
  assert.equal(C.clubMarkBackground(id), C.clubMarkBackground(id));
});

test("the tile is the Clubs tab's tile, never the old coral-into-violet", () => {
  for (const id of IDS) {
    const bg = C.clubMarkBackground(id);
    assert.equal(bg, M.orgMarkBackground(id));
    assert.doesNotMatch(bg, /#FF5C35 0%, #7B5FE0 100%/i);
    assert.match(bg, /^linear-gradient\(135deg, rgba\(/);
  }
});

test("initials match the Clubs tab's: two words, letters or digits only", () => {
  assert.equal(C.clubInitials("Climbing Club"), "CC");
  assert.equal(C.clubInitials("SAE (local copy)"), "SL");
  assert.equal(C.clubInitials("chess"), "C");
  assert.equal(C.clubInitials("  "), "");
});

test("the paint puts the logo over the club's tile, quoted", () => {
  const id = IDS[0];
  assert.equal(C.clubMarkPaint(id, null), C.clubMarkBackground(id));
  assert.equal(C.clubMarkPaint(id, ""), C.clubMarkBackground(id));
  const paint = C.clubMarkPaint(id, "/api/orgs/x/logo?v=1 (2)");
  assert.equal(paint, `url("/api/orgs/x/logo?v=1 (2)") center / cover no-repeat, ${C.clubMarkBackground(id)}`);
});

test("the plain stops are the tile's two colours", () => {
  const id = IDS[1];
  const { from, to } = C.clubMarkStops(id);
  assert.equal(C.clubMarkBackground(id), `linear-gradient(135deg, ${from} 0%, ${to} 100%)`);
});
