/**
 * Dec 9 (Franky): only Indianapolis and Bloomington exist in the app for now.
 * The SERVER refuses any other campus as a new home, on every write path,
 * because each one checks `allowedCampusId` / `isCampusAllowed`
 * (src/lib/iu/campuses.ts), which allow only the listed campuses of the
 * student's own university:
 *   - the onboarding campus step (`sanitizeCampusStep`, onboarding-step route)
 *   - the profile / Settings campus write (`decideProfileCampusWrite`)
 *   - Finish (`finishDecision`: a saved campus must still be allowed)
 *   - Start a club and club links (`allowedCampusId` on the creator's campus)
 *
 * Run with:
 *   node --test src/lib/iu/listed-campus-writes.test.ts
 */

import test from "node:test";
import assert from "node:assert/strict";
import * as nodeModule from "node:module";

type NextResolve = (specifier: string, context?: unknown) => unknown;
// `module.registerHooks` exists from Node 22.15 / 23.5; the repo's
// @types/node is 20.x and doesn't declare it, hence the narrow cast.
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: {
    resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown;
  }) => void;
};
if (typeof registerHooks !== "function") {
  throw new Error("listed-campus-writes.test.ts needs Node >= 22.15 (module.registerHooks)");
}
const SRC_ROOT = new URL("../../", import.meta.url);
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context);
    }
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith(".") && !/\.[cm]?[jt]sx?$/.test(specifier)) {
        return nextResolve(`${specifier}.ts`, context);
      }
      throw err;
    }
  },
});

const { CAMPUSES, LISTED_CAMPUS_IDS, allowedCampusId } = await import("./campuses");
const { sanitizeCampusStep } = await import("@/lib/profile/onboarding-prefill");
const { decideProfileCampusWrite } = await import("@/lib/profile/profile-campus-write");

const HIDDEN = CAMPUSES.map((c) => c.id).filter((id) => !LISTED_CAMPUS_IDS.includes(id));
const NOW = Date.parse("2026-12-09T12:00:00.000Z");

test("there are hidden campuses to refuse, and both listed ones are real rows", () => {
  assert.ok(HIDDEN.includes("purdue-west-lafayette"));
  assert.ok(HIDDEN.includes("fort-wayne"));
  assert.equal(HIDDEN.length, CAMPUSES.length - 2);
});

test("onboarding campus step: a hidden campus is campus_invalid for both universities", () => {
  for (const id of HIDDEN) {
    for (const system of ["iu", "purdue"] as const) {
      const r = sanitizeCampusStep({ campus_id: id }, system);
      assert.equal(r.ok, false, `${id}/${system}`);
    }
  }
  // Legacy labels for a hidden campus are refused too.
  assert.equal(sanitizeCampusStep({ campus_id: "IU Kokomo" }, "iu").ok, false);
  assert.equal(sanitizeCampusStep({ campus_id: "Purdue West Lafayette" }, "purdue").ok, false);
});

test("onboarding campus step: IU picks Indianapolis or Bloomington; Purdue Indianapolis only", () => {
  assert.deepEqual(sanitizeCampusStep({ campus_id: "iu-bloomington" }, "iu"), {
    ok: true,
    value: { campusId: "iu-bloomington" },
  });
  assert.deepEqual(sanitizeCampusStep({ campus_id: "indianapolis" }, "purdue"), {
    ok: true,
    value: { campusId: "indianapolis" },
  });
  assert.equal(sanitizeCampusStep({ campus_id: "iu-bloomington" }, "purdue").ok, false);
});

test("profile / Settings write: a hidden campus is refused, a listed one written", () => {
  const row = {
    school: "",
    school_verified: true,
    school_system: "iu",
    campus_id: null,
    campus_set_at: null,
  };
  for (const id of HIDDEN) {
    const r = decideProfileCampusWrite({ body: { campus_id: id }, row, onboarded: false, now: NOW });
    assert.equal(r.kind, "reject", id);
  }
  const ok = decideProfileCampusWrite({ body: { campus_id: "iu-bloomington" }, row, onboarded: false, now: NOW });
  assert.equal(ok.kind, "write");
  const purdue = { ...row, school_system: "purdue" };
  const wl = decideProfileCampusWrite({
    body: { campus_id: "purdue-west-lafayette" },
    row: purdue,
    onboarded: false,
    now: NOW,
  });
  assert.equal(wl.kind, "reject");
});

test("Start a club / club links: a creator on a hidden campus has no campus to stamp", () => {
  // api/orgs/route.ts and club-links/redeem.ts stamp allowedCampusId(viewer.campus_id).
  assert.equal(allowedCampusId("purdue-west-lafayette", "purdue"), null);
  assert.equal(allowedCampusId("indianapolis", "purdue"), "indianapolis");
});
