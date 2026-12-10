/**
 * Tests for `club-kinds.ts` (the fixed list students and clubs pick from).
 *
 * Run with:
 *   node --test src/lib/profile/club-kinds.test.ts
 *
 * Zero-import module, loaded through a variable specifier (the
 * `looking-for.test.ts` pattern).
 */

import assert from "node:assert/strict";
import { test } from "node:test";

const specifier = "./club-kinds.ts";
const K = (await import(specifier)) as typeof import("./club-kinds");

test("the twelve ids, stable and in list order", () => {
  assert.deepEqual(
    [...K.CLUB_KIND_IDS],
    [
      "greek-life",
      "cultural-identity",
      "academic-major",
      "professional-career",
      "service-volunteering",
      "faith",
      "sports-fitness",
      "arts-music",
      "gaming-tech",
      "advocacy-politics",
      "health-wellness",
      "just-for-fun",
    ],
  );
  for (const id of K.CLUB_KIND_IDS) assert.match(id, /^[a-z]+(-[a-z]+)*$/);
});

test("labels: one per id, exact, frozen, no banned words", () => {
  assert.deepEqual(Object.keys(K.CLUB_KIND_LABELS), [...K.CLUB_KIND_IDS]);
  assert.equal(K.CLUB_KIND_LABELS["sports-fitness"], "Sports & fitness");
  assert.equal(K.CLUB_KIND_LABELS["greek-life"], "Greek life");
  assert.equal(Object.isFrozen(K.CLUB_KIND_LABELS), true);
  assert.equal(Object.isFrozen(K.CLUB_KINDS), true);
  assert.deepEqual(
    K.CLUB_KINDS.map((k) => k.id),
    [...K.CLUB_KIND_IDS],
  );
  for (const label of Object.values(K.CLUB_KIND_LABELS)) {
    assert.doesNotMatch(label, /\borgs?\b|organization|create|publish|attendee/i, label);
    assert.ok(label.length <= 24, `${label} is too long for a chip`);
  }
});

test("isClubKind and clubKindLabel are exact", () => {
  assert.equal(K.isClubKind("faith"), true);
  assert.equal(K.isClubKind(" faith"), false);
  assert.equal(K.isClubKind("Faith"), false);
  assert.equal(K.isClubKind(3), false);
  assert.equal(K.clubKindLabel("gaming-tech"), "Gaming & tech");
  assert.equal(K.clubKindLabel("nope"), null);
});

test("clubKindsOf: trims, dedupes, list order, drops old tags", () => {
  assert.deepEqual(K.clubKindsOf(["faith", " greek-life ", "faith", "Philanthropy", 4]), [
    "greek-life",
    "faith",
  ]);
  assert.deepEqual(K.clubKindsOf("faith"), []);
  assert.deepEqual(K.clubKindsOf(null), []);
  assert.deepEqual(K.clubKindsOf(undefined), []);
});

test("parseInterestKindsBody: absent, clear, invalid, no maximum", () => {
  assert.equal(K.parseInterestKindsBody(undefined), undefined);
  assert.deepEqual(K.parseInterestKindsBody(null), []);
  assert.deepEqual(K.parseInterestKindsBody([]), []);
  assert.equal(K.parseInterestKindsBody("faith"), "invalid");
  assert.equal(K.parseInterestKindsBody({}), "invalid");
  assert.equal(K.parseInterestKindsBody(["faith", "nope"]), "invalid");
  assert.equal(K.parseInterestKindsBody(["faith", 3]), "invalid");
  assert.deepEqual(K.parseInterestKindsBody(["just-for-fun", "faith", "faith"]), ["faith", "just-for-fun"]);
  assert.deepEqual(K.parseInterestKindsBody([...K.CLUB_KIND_IDS].reverse()), [...K.CLUB_KIND_IDS]);
});

test("parseClubKindsBody: 1 or 2, older clients without kinds still work", () => {
  assert.deepEqual(K.parseClubKindsBody(undefined), { ok: true, kinds: undefined });
  assert.deepEqual(K.parseClubKindsBody(["faith"]), { ok: true, kinds: ["faith"] });
  assert.deepEqual(K.parseClubKindsBody(["faith", "greek-life", "faith"]), {
    ok: true,
    kinds: ["greek-life", "faith"],
  });
  const code = (v: unknown) => {
    const r = K.parseClubKindsBody(v);
    return r.ok ? "ok" : r.code;
  };
  assert.equal(code([]), "kinds_required");
  assert.equal(code(null), "kinds_required");
  assert.equal(code(["faith", "greek-life", "arts-music"]), "kinds_too_many");
  assert.equal(code(["faith", "nope"]), "kinds_invalid");
  assert.equal(code("faith"), "kinds_invalid");
  const r = K.parseClubKindsBody(["a", "b"]);
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.error, "Pick from the list of kinds.");
});

test("tagsWithKinds keeps old tags, replaces kinds", () => {
  assert.deepEqual(K.tagsWithKinds(["philanthropy", "faith", "x", "x"], ["sports-fitness"]), [
    "philanthropy",
    "x",
    "sports-fitness",
  ]);
  assert.deepEqual(K.tagsWithKinds(null, ["faith", "greek-life"]), ["greek-life", "faith"]);
  assert.deepEqual(K.tagsWithKinds([" faith "], ["faith"]), ["faith"]);
});

test("sharedKinds uses only the viewer's own picks; fitsKindLine", () => {
  assert.deepEqual(K.sharedKinds(["faith", "sports-fitness", "old"], ["sports-fitness", "arts-music"]), [
    "sports-fitness",
  ]);
  assert.deepEqual(K.sharedKinds(["faith"], []), []);
  assert.deepEqual(K.sharedKinds(null, ["faith"]), []);
  assert.equal(K.fitsKindLine("sports-fitness"), "Fits Sports & fitness");
});
