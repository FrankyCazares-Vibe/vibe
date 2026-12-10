/**
 * The Finish your profile card and the Settings row (Dec 10, 2026).
 *
 * Run with:
 *   node --test src/components/campus/finish-profile-view.test.ts
 */

import assert from "node:assert/strict";
import test from "node:test";

// Dynamic specifiers: node runs the .ts files directly, and tsc never sees a
// ".ts" import path (the appearance-card-view.test.ts pattern).
const viewSpecifier = "./finish-profile-view.ts";
const V = (await import(viewSpecifier)) as typeof import("./finish-profile-view");
const lookingForSpecifier = "../../lib/profile/looking-for.ts";
const L = (await import(lookingForSpecifier)) as typeof import("../../lib/profile/looking-for");
const kindsSpecifier = "../../lib/profile/club-kinds.ts";
const K = (await import(kindsSpecifier)) as typeof import("../../lib/profile/club-kinds");
const {
  answersToSave,
  FINISH_CARD_HIDDEN_KEY,
  FINISH_PROFILE_COPY,
  HERE_FOR_KEPT_HIDDEN,
  HERE_FOR_PICKS,
  KINDS_NUDGE_AT,
  kindsSummary,
  pickerView,
  readOwnAnswers,
  shouldShowFinishCard,
  togglePick,
} = V;
const { LOOKING_FOR_VALUES } = L;

const KINDS = [
  { id: "greek", label: "Greek life" },
  { id: "sports", label: "Sports & fitness" },
  { id: "arts", label: "Arts & music" },
  { id: "faith", label: "Faith" },
];
const IDS = KINDS.map((k) => k.id);

test("the card shows only when the server says there are no kinds and it wasn't closed here", () => {
  assert.equal(shouldShowFinishCard({ kinds: [], closedHere: false }), true);
  assert.equal(shouldShowFinishCard({ kinds: [], closedHere: true }), false);
  assert.equal(shouldShowFinishCard({ kinds: ["sports"], closedHere: false }), false);
  // An older server that doesn't send the field: never nag.
  assert.equal(shouldShowFinishCard({ kinds: null, closedHere: false }), false);
});

test("own answers are read from the bootstrap, top level or on vibeUser", () => {
  assert.deepEqual(readOwnAnswers({ ok: true, interestKinds: ["sports"], vibeUser: { lookingFor: ["exploring"] } }), {
    kinds: ["sports"],
    hereFor: ["exploring"],
  });
  assert.deepEqual(readOwnAnswers({ ok: true, vibeUser: { interestKinds: [], lookingFor: [] } }), { kinds: [], hereFor: [] });
  assert.deepEqual(readOwnAnswers({ ok: true, vibeUser: {} }), { kinds: null, hereFor: [] });
  assert.deepEqual(readOwnAnswers({ ok: false, interestKinds: [] }), { kinds: null, hereFor: [] });
  assert.deepEqual(readOwnAnswers(null), { kinds: null, hereFor: [] });
  assert.deepEqual(readOwnAnswers({ ok: true, interestKinds: [" sports ", 3, "sports", ""] }).kinds, ["sports"]);
});

test("Save needs one 'here for' and one kind; the nudge asks for three", () => {
  assert.deepEqual(pickerView([], [], IDS), {
    canSave: false,
    hereForHint: FINISH_PROFILE_COPY.pickOne,
    kindsHint: FINISH_PROFILE_COPY.pickOne,
  });
  assert.equal(pickerView(["exploring"], [], IDS).canSave, false);
  assert.equal(pickerView([], ["sports"], IDS).canSave, false);
  const one = pickerView(["exploring"], ["sports"], IDS);
  assert.equal(one.canSave, true);
  assert.equal(one.hereForHint, null);
  assert.equal(one.kindsHint, FINISH_PROFILE_COPY.nudge);
  assert.equal(pickerView(["exploring"], ["sports", "arts"], IDS).kindsHint, FINISH_PROFILE_COPY.nudge);
  assert.equal(pickerView(["exploring"], ["sports", "arts", "faith"], IDS).kindsHint, null);
  // No maximum.
  assert.equal(pickerView(["exploring", "meeting-people", "finding-clubs"], IDS, IDS).canSave, true);
});

test("an old 'showing-work' alone never unlocks Save, and an unknown kind doesn't count", () => {
  assert.equal(pickerView(["showing-work"], ["sports"], IDS).canSave, false);
  assert.equal(pickerView(["exploring"], ["not-a-kind"], IDS).canSave, false);
});

test("the save keeps an old 'showing-work' and drops unknown kinds, in list order", () => {
  assert.deepEqual(
    answersToSave({ hereFor: ["exploring", "meeting-people"], kinds: ["arts", "nope", "greek"] }, { hereFor: ["showing-work"] }, IDS),
    { looking_for: ["meeting-people", "exploring", "showing-work"], interest_kinds: ["greek", "arts"] },
  );
  assert.deepEqual(answersToSave({ hereFor: ["finding-clubs"], kinds: ["faith"] }, { hereFor: [] }, IDS), {
    looking_for: ["finding-clubs"],
    interest_kinds: ["faith"],
  });
});

test("toggling adds and removes without touching the input", () => {
  const start = ["a"];
  assert.deepEqual(togglePick(start, "b"), ["a", "b"]);
  assert.deepEqual(togglePick(start, "a"), []);
  assert.deepEqual(start, ["a"]);
});

test("the Settings row names up to two kinds", () => {
  assert.equal(kindsSummary([], KINDS), FINISH_PROFILE_COPY.settingsNone);
  assert.equal(kindsSummary(["arts"], KINDS), "Arts & music");
  assert.equal(kindsSummary(["arts", "greek"], KINDS), "Greek life, Arts & music");
  assert.equal(kindsSummary(["arts", "greek", "faith", "sports"], KINDS), "Greek life, Sports & fitness and 2 more");
});

test("every 'here for' offered or kept is a stored token (looking-for.ts)", () => {
  for (const o of HERE_FOR_PICKS) assert.ok((LOOKING_FOR_VALUES as readonly string[]).includes(o.id), o.id);
  for (const id of HERE_FOR_KEPT_HIDDEN) assert.ok((LOOKING_FOR_VALUES as readonly string[]).includes(id), id);
  assert.ok(!HERE_FOR_PICKS.some((o) => o.id === "showing-work"), "careers are off");
  // The same choices, in the same order, as onboarding's "What are you into?".
  assert.deepEqual(
    HERE_FOR_PICKS.map((o) => o.id),
    [...L.LOOKING_FOR_ONBOARDING_CHOICES],
  );
});

test("the copy says only you see it and uses none of the banned words", () => {
  assert.match(FINISH_PROFILE_COPY.sheetNote, /Only you can see/);
  assert.match(FINISH_PROFILE_COPY.settingsHint, /Only you can see/);
  const all = Object.values(FINISH_PROFILE_COPY).join(" ");
  for (const banned of [/\borgs?\b/i, /\borganizations?\b/i, /\bcreate\b/i, /\bpublish\b/i, /\battendees\b/i]) {
    assert.doesNotMatch(all, banned);
  }
  assert.match(FINISH_CARD_HIDDEN_KEY, /^vibe\./);
});

test("the nudge and the policy's examples match club-kinds.ts", () => {
  assert.equal(KINDS_NUDGE_AT, K.INTEREST_KINDS_NUDGE);
  const labels = K.CLUB_KINDS.map((k) => k.label);
  // Privacy Policy 3b and 5a name these two as examples.
  assert.ok(labels.includes("Sports & fitness"));
  assert.ok(labels.includes("Greek life"));
  // Every kind id survives a save.
  const ids = K.CLUB_KINDS.map((k) => k.id as string);
  assert.deepEqual(answersToSave({ hereFor: ["exploring"], kinds: ids }, { hereFor: [] }, ids).interest_kinds, ids);
  for (const id of ids) assert.equal(K.parseInterestKindsBody([id]) !== "invalid", true);
});

test("the sheet asks with onboarding's own labels", async () => {
  const onbSpecifier = "../mobile/onboarding/onb-copy.ts";
  const O = (await import(onbSpecifier)) as typeof import("../mobile/onboarding/onb-copy");
  assert.equal(FINISH_PROFILE_COPY.hereForLabel, O.ONB_COPY.into.hereFor);
  assert.equal(FINISH_PROFILE_COPY.kindsLabel, O.ONB_COPY.into.kinds);
});
