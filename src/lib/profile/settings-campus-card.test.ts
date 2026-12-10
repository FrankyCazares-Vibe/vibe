/**
 * Tests for `settings-campus-card.ts` (plan wave 3 B15, critic W3 L4 + L5).
 *
 * Run with:
 *   node --test --experimental-strip-types src/lib/profile/settings-campus-card.test.ts
 *
 * Same resolve hook as `profile-campus-write.test.ts`: "@/x" → "src/x.ts", and
 * a failed extensionless relative specifier retried with ".ts". The module
 * loads through dynamic `import()` so the hook is registered first.
 */

import test from "node:test";
import assert from "node:assert/strict";
import * as nodeModule from "node:module";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: {
    resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown;
  }) => void;
};
if (typeof registerHooks !== "function") {
  throw new Error("settings-campus-card.test.ts needs Node >= 22.15 (module.registerHooks)");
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

const {
  CAMPUS_CONFIRM_LOCK_COPY,
  CAMPUS_NEEDS_ACCESS_LINE,
  CAMPUS_NO_SCHOOL_LINE,
  CAMPUS_SAVE_FAILURE_COPY,
  CAMPUS_SWITCH_LOCK_COPY,
  campusOptionLabel,
  campusPickStep,
  campusSaveFailure,
  campusUnavailableLine,
  nextAvailableAfterWrite,
  settingsCampusCardView,
} = await import("./settings-campus-card");
const { CAMPUS_WRITE_COPY } = await import("./profile-campus-write");
const { listedCampusesForSystem } = await import("../iu/campuses");
const { CAMPUS_CHANGE_COOLDOWN_DAYS, CAMPUS_CHANGE_COOLDOWN_MS } = await import("./onboarding-prefill");

/** The lock line as the student reads it, built from the one day count. */
const SWITCH_LINE = `You can't change your campus again for ${CAMPUS_CHANGE_COOLDOWN_DAYS} days.`;

const DAY = 24 * 60 * 60 * 1000;
/** 2026-09-17, 8am in Indianapolis. */
const NOW = Date.parse("2026-09-17T12:00:00.000Z");

/** An IU student who may use Vibe, at Indianapolis, confirmed, onboarded, no clock running. */
const BASE = {
  vibeAccess: true,
  schoolSystem: "iu" as "iu" | "purdue" | null,
  campusId: "indianapolis" as string | null,
  campusConfirmed: true,
  campusChangeAvailableAt: null as string | null,
  onboarded: true,
};

const view = (over: Partial<typeof BASE> = {}) =>
  settingsCampusCardView({ ...BASE, ...over }, NOW);

// ── mode ─────────────────────────────────────────────────────────────────

test("unavailable: no Vibe access, or no system → no options, no select value", () => {
  for (const v of [view({ vibeAccess: false }), view({ schoolSystem: null })]) {
    assert.equal(v.mode, "unavailable");
    assert.deepEqual(v.options, []);
    assert.equal(v.value, "");
    assert.equal(v.shortName, null);
    assert.equal(v.sub, null);
    assert.equal(v.locked, false);
    assert.equal(v.note, null);
  }
});

test("unavailable says why: no access links to the school email step; access with no university waits", () => {
  assert.deepEqual(view({ vibeAccess: false }).unavailable, CAMPUS_NEEDS_ACCESS_LINE);
  assert.deepEqual(view({ vibeAccess: false, schoolSystem: null }).unavailable, CAMPUS_NEEDS_ACCESS_LINE);
  assert.deepEqual(view({ schoolSystem: null }).unavailable, CAMPUS_NO_SCHOOL_LINE);
  // The no-university line is the server's own words for the same case, with no link.
  assert.equal(CAMPUS_NO_SCHOOL_LINE.text, CAMPUS_WRITE_COPY.system_missing);
  assert.equal(CAMPUS_NO_SCHOOL_LINE.link, null);
  assert.deepEqual(CAMPUS_NEEDS_ACCESS_LINE.link, { label: "Verify now →", href: "/auth/school-email" });
  // Every other mode carries no line.
  for (const over of [{}, { campusId: null }, { campusConfirmed: false }]) {
    assert.equal(view(over).unavailable, null, JSON.stringify(over));
  }
});

test("join first, verify later: Vibe access picks a campus, and the check alone changes nothing", () => {
  // An account made by the quick start (open_access, no check) and one with
  // the check both reach the view as `vibeAccess: true`: same options, same
  // modes, same lock. There is no input for the check at all.
  const input = { ...BASE, campusId: null, campusConfirmed: false };
  assert.equal(Object.hasOwn(input, "schoolVerified"), false);
  const v = settingsCampusCardView(input, NOW);
  assert.equal(v.mode, "pick");
  assert.equal(v.unavailable, null);
  assert.equal(v.options.length, listedCampusesForSystem("iu").length);
  assert.deepEqual(campusPickStep(v, true, "indianapolis"), {
    kind: "stage",
    title: "Make Indianapolis your campus?",
    body: SWITCH_LINE,
  });
  // A Purdue student without the check picks within Purdue, the same way.
  const purdue = view({ schoolSystem: "purdue", campusId: null, campusConfirmed: false });
  assert.equal(purdue.mode, "pick");
  assert.deepEqual(purdue.options.map((o) => o.id), listedCampusesForSystem("purdue").map((c) => c.id));
});

test("campusUnavailableLine: null only with Vibe access and a known university", () => {
  assert.equal(campusUnavailableLine(true, "iu"), null);
  assert.equal(campusUnavailableLine(true, "purdue"), null);
  assert.equal(campusUnavailableLine(true, null), CAMPUS_NO_SCHOOL_LINE);
  assert.equal(campusUnavailableLine(true, "harvard"), CAMPUS_NO_SCHOOL_LINE);
  assert.equal(campusUnavailableLine(false, "iu"), CAMPUS_NEEDS_ACCESS_LINE);
  assert.equal(campusUnavailableLine(false, null), CAMPUS_NEEDS_ACCESS_LINE);
});

test("pick: no campus → value '', options are Indianapolis then Bloomington, both open (Dec 10)", () => {
  const v = view({ campusId: null, campusConfirmed: false });
  assert.equal(v.mode, "pick");
  assert.equal(v.value, "");
  assert.equal(v.shortName, null);
  assert.equal(v.sub, null);
  assert.deepEqual(v.options[0], { id: "indianapolis", label: "Indianapolis" });
  assert.deepEqual(v.options[1], { id: "iu-bloomington", label: "Bloomington" });
  assert.ok(!v.options.some((o) => /not open yet/i.test(o.label)), "no listed campus is marked closed");
  assert.equal(v.options.length, 2);
  assert.ok(!v.options.some((o) => /not set/i.test(o.label)), "no 'Not set' option");
});

test("pick: a campus outside the student's university is not offered back as the value", () => {
  const v = view({ schoolSystem: "purdue", campusId: "iu-bloomington", campusConfirmed: true });
  assert.equal(v.mode, "pick");
  assert.equal(v.value, "");
  assert.equal(view({ campusId: "not-a-campus" }).mode, "pick");
});

test("pick: a row already on a hidden campus (Dec 9) asks again instead of showing it", () => {
  const v = view({ campusId: "iu-kokomo", campusConfirmed: true });
  assert.equal(v.mode, "pick");
  assert.equal(v.value, "");
  assert.ok(!v.options.some((o) => o.id === "iu-kokomo"));
});

test("confirm: a campus that was never stamped asks to be confirmed", () => {
  const v = view({ campusConfirmed: false });
  assert.equal(v.mode, "confirm");
  assert.equal(v.value, "indianapolis");
  assert.equal(v.shortName, "Indianapolis");
  assert.equal(v.sub, "IU Indianapolis · one community with Purdue Indianapolis (formerly IUPUI)");
  assert.equal(v.locked, false);
  assert.equal(v.note, null);
});

test("set: sub-line for a single-system campus is its full name", () => {
  const v = view({ campusId: "iu-bloomington" });
  assert.equal(v.mode, "set");
  assert.equal(v.value, "iu-bloomington");
  assert.equal(v.shortName, "Bloomington");
  assert.equal(v.sub, "IU Bloomington");
});

// ── the 45-day rule ──────────────────────────────────────────────────────

test("set + locked: a future availableAt disables the select with the dated note", () => {
  const v = view({ campusChangeAvailableAt: "2026-10-15T16:00:00.000Z" });
  assert.equal(v.mode, "set");
  assert.equal(v.locked, true);
  assert.equal(v.note, "You can change your campus again on October 15.");
});

test("the note's day is Indianapolis's calendar day, not UTC's", () => {
  // 02:30 UTC on Oct 16 is still Oct 15 in Indianapolis.
  const v = view({ campusChangeAvailableAt: "2026-10-16T02:30:00.000Z" });
  assert.equal(v.note, "You can change your campus again on October 15.");
});

test("a past availableAt is not locked", () => {
  const v = view({ campusChangeAvailableAt: new Date(NOW - DAY).toISOString() });
  assert.equal(v.locked, false);
  assert.equal(v.note, null);
});

test("an unparseable availableAt is not locked", () => {
  assert.equal(view({ campusChangeAvailableAt: "soon" }).locked, false);
});

test("not onboarded yet: the server starts no clock, so a future availableAt doesn't lock", () => {
  const v = view({ onboarded: false, campusChangeAvailableAt: "2026-10-15T16:00:00.000Z" });
  assert.equal(v.locked, false);
  assert.equal(v.note, null);
});

// ── options per university ───────────────────────────────────────────────

test("Purdue options are Indianapolis only (Dec 9): no West Lafayette, no IU-only campus", () => {
  const v = view({ schoolSystem: "purdue", campusId: "indianapolis" });
  assert.deepEqual(v.options, [{ id: "indianapolis", label: "Indianapolis" }]);
  assert.equal(v.sub, "Purdue Indianapolis · one community with IU Indianapolis (formerly IUPUI)");
});

test("IU options have no Purdue-only campus", () => {
  assert.ok(!view().options.some((o) => o.id.startsWith("purdue-")));
});

test("campusOptionLabel marks closed campuses only", () => {
  assert.equal(campusOptionLabel({ shortName: "Indianapolis", isOpen: true }), "Indianapolis");
  assert.equal(campusOptionLabel({ shortName: "Kokomo", isOpen: false }), "Kokomo — not open yet");
});

// ── nextAvailableAfterWrite ──────────────────────────────────────────────

test("nextAvailableAfterWrite: null before onboarding is done, now + 45 days after", () => {
  assert.equal(nextAvailableAfterWrite(false), null);
  assert.equal(nextAvailableAfterWrite(false, NOW), null);
  assert.equal(nextAvailableAfterWrite(true, NOW), new Date(NOW + CAMPUS_CHANGE_COOLDOWN_MS).toISOString());
  assert.equal(CAMPUS_CHANGE_COOLDOWN_MS, 45 * DAY);
  // A card fed the write's own availableAt locks straight away.
  const after = view({ campusChangeAvailableAt: nextAvailableAfterWrite(true, NOW) });
  assert.equal(after.locked, true);
  assert.equal(after.note, "You can change your campus again on November 1.");
});

// ── picking in the select ────────────────────────────────────────────────

test("campusPickStep: onboarded + no campus yet stages 'Make … your campus?' with the 45-day line", () => {
  assert.deepEqual(campusPickStep(view({ campusId: null, campusConfirmed: false }), true, "indianapolis"), {
    kind: "stage",
    title: "Make Indianapolis your campus?",
    body: SWITCH_LINE,
  });
});

test("campusPickStep: onboarded + Bloomington (open since Dec 10) stages the plain 45-day line", () => {
  assert.deepEqual(campusPickStep(view(), true, "iu-bloomington"), {
    kind: "stage",
    title: "Switch to Bloomington?",
    body: SWITCH_LINE,
  });
  // pick mode
  const pick = campusPickStep(view({ campusId: null, campusConfirmed: false }), true, "iu-bloomington");
  assert.equal(pick.kind, "stage");
  assert.equal(pick.kind === "stage" && pick.title, "Make Bloomington your campus?");
});

test("campusPickStep: confirm mode + Change to a different campus asks to switch; the same campus unstages", () => {
  const confirm = view({ campusConfirmed: false });
  assert.equal(confirm.mode, "confirm");
  const step = campusPickStep(confirm, true, "iu-bloomington");
  assert.equal(step.kind, "stage");
  assert.equal(step.kind === "stage" && step.title, "Switch to Bloomington?");
  // A hidden campus is never offered, so picking one does nothing.
  assert.deepEqual(campusPickStep(confirm, true, "iu-kokomo"), { kind: "ignore" });
  assert.deepEqual(campusPickStep(confirm, true, "indianapolis"), { kind: "unstage" });
});

test("campusPickStep: before onboarding is done a pick saves straight away", () => {
  assert.deepEqual(campusPickStep(view({ onboarded: false }), false, "iu-bloomington"), { kind: "save" });
  assert.deepEqual(
    campusPickStep(view({ campusId: null, campusConfirmed: false, onboarded: false }), false, "indianapolis"),
    { kind: "save" },
  );
});

test("campusPickStep: locked, nothing to pick from, or a campus outside the university does nothing", () => {
  const locked = view({ campusChangeAvailableAt: new Date(NOW + 5 * DAY).toISOString() });
  assert.equal(locked.locked, true);
  assert.deepEqual(campusPickStep(locked, true, "fort-wayne"), { kind: "ignore" });
  assert.deepEqual(campusPickStep(view({ vibeAccess: false }), true, "indianapolis"), { kind: "ignore" });
  assert.deepEqual(campusPickStep(view({ schoolSystem: null }), true, "indianapolis"), { kind: "ignore" });
  assert.deepEqual(campusPickStep(view(), true, "purdue-west-lafayette"), { kind: "ignore" });
  assert.deepEqual(campusPickStep(view(), true, ""), { kind: "ignore" });
  assert.deepEqual(campusPickStep(view(), true, "nowhere"), { kind: "ignore" });
});

// ── failures ─────────────────────────────────────────────────────────────

test("campusSaveFailure: too soon shows the server's dated line and locks", () => {
  assert.deepEqual(
    campusSaveFailure({
      code: "campus_change_too_soon",
      error: "You can change your campus again on October 15.",
      message: "You're going a little fast. Try again in a minute.",
    }),
    { text: "You can change your campus again on October 15.", locked: true },
  );
  assert.deepEqual(
    campusSaveFailure({ code: "campus_change_too_soon", error: null, message: "x" }),
    { text: "You changed your campus recently. Try again later.", locked: true },
  );
});

test("campusSaveFailure: campus codes show server copy; everything else the mapped message", () => {
  assert.deepEqual(
    campusSaveFailure({ code: "campus_not_in_system", error: "That campus isn't part of your university.", message: "m" }),
    { text: "That campus isn't part of your university.", locked: false },
  );
  assert.deepEqual(
    campusSaveFailure({ code: null, error: "Unauthorized", message: "You've been signed out. Sign in and try again." }),
    { text: "You've been signed out. Sign in and try again.", locked: false },
  );
  assert.deepEqual(
    campusSaveFailure({ code: "terms_required", error: "Terms", message: "Accept the Terms first, then try again." }),
    { text: "Accept the Terms first, then try again.", locked: false },
  );
  assert.deepEqual(
    campusSaveFailure({ code: null, error: null, message: CAMPUS_SAVE_FAILURE_COPY }),
    { text: "Couldn't save your campus. Try again.", locked: false },
  );
});

test("campusSaveFailure: a Sign in / Review Terms action rides along; campus codes carry none", () => {
  const terms = { label: "Review Terms", href: "/auth/terms?next=%2Fsettings" };
  assert.deepEqual(
    campusSaveFailure({ code: "terms_required", error: "Terms", message: "Accept the Terms first, then try again.", action: terms }),
    { text: "Accept the Terms first, then try again.", locked: false, action: terms },
  );
  const signIn = { label: "Sign in", href: "/auth/login?next=%2Fsettings" };
  assert.deepEqual(
    campusSaveFailure({ code: null, error: "Unauthorized", message: "You've been signed out. Sign in and try again.", action: signIn }),
    { text: "You've been signed out. Sign in and try again.", locked: false, action: signIn },
  );
  assert.deepEqual(
    campusSaveFailure({ code: "campus_change_too_soon", error: "You can change your campus again on October 15.", message: "m", action: signIn }),
    { text: "You can change your campus again on October 15.", locked: true },
  );
});

test("copy constants: the lock lines say 45 days (S67) and follow the constant", () => {
  assert.equal(CAMPUS_CHANGE_COOLDOWN_DAYS, 45);
  assert.equal(CAMPUS_CONFIRM_LOCK_COPY, "Confirming locks your campus for 45 days.");
  assert.equal(CAMPUS_SWITCH_LOCK_COPY, "You can't change your campus again for 45 days.");
  assert.equal(CAMPUS_SWITCH_LOCK_COPY, SWITCH_LINE);
});
