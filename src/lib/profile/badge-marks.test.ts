/**
 * The two marks beside a name (Dec 1, 2026): a person's green ring, "School
 * email confirmed", and a club's gold seal, "Verified by Vibe"
 * (badge-marks.ts). What this pins:
 *
 * - the exact words, colours and shapes, and that the static pages carry the
 *   same ones (they hand-copy them);
 * - the ring comes from `school_verified` alone: turning `open_access` on or
 *   off changes nothing a profile sends, and turning `school_verified` on or
 *   off changes only the ring;
 * - the seal shows only for a club whose `verified` is exactly true;
 * - the static profile draws the ring, its explanation and the owner's
 *   "Add a school email check" row the same way (run here on a small
 *   stand-in DOM);
 * - no place still draws an old mark ("·verified", the cap emoji, "Checked
 *   by Vibe", a green club tick).
 *
 * Run with:
 *   node --test src/lib/profile/badge-marks.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("badge-marks.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../", import.meta.url);
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context);
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith(".") && !/\.[cm]?[jt]sx?$/.test(specifier)) return nextResolve(`${specifier}.ts`, context);
      throw err;
    }
  },
});

const marksSpec = "./badge-marks.ts";
const M = (await import(marksSpec)) as typeof import("./badge-marks");
const buildSpec = "./build-vibe-user-v1.ts";
const { buildVibeUserV1FromProfile } = (await import(buildSpec)) as typeof import("./build-vibe-user-v1");
const normSpec = "./normalize-profile-view.ts";
const { normalizeProfileView } = (await import(normSpec)) as typeof import("./normalize-profile-view");
const settingsSpec = "../otto/settings.ts";
const S = (await import(settingsSpec)) as typeof import("../otto/settings");

const REPO_ROOT = new URL("../../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, REPO_ROOT), "utf8");
const profileHtml = read("public/html/profile.html");
const onboardingHtml = read("public/html/onboarding.html");

/** The text between two markers that each appear exactly once. */
function region(text: string, start: string, end: string): string {
  assert.equal(text.split(start).length - 1, 1, `${start} must appear once`);
  assert.equal(text.split(end).length - 1, 1, `${end} must appear once`);
  const a = text.indexOf(start);
  const b = text.indexOf(end);
  assert.ok(b > a, `${end} comes before ${start}`);
  return text.slice(a + start.length, b);
}

/** One top-level `function name(...) { ... }` of the static page, by its closing brace at column 0. */
function fnSource(text: string, name: string): string {
  const m = new RegExp(`\\nfunction ${name}\\([\\s\\S]*?\\n\\}`).exec(text);
  assert.ok(m, `${name} is missing`);
  return m[0];
}

// ── Words, colours, shapes ──────────────────────────────────────────────────

test("the ring's words are exactly the approved ones", () => {
  assert.equal(M.SCHOOL_CHECK_LABEL, "School email confirmed");
  assert.equal(
    M.SCHOOL_CHECK_EXPLAINER,
    "School email confirmed. Someone using this account entered a code sent to an IU or Purdue email. It doesn't prove their name, age, that they're enrolled, or that this is their only account.",
  );
  assert.equal(M.CLUB_SEAL_LABEL, "Verified by Vibe");
  for (const words of [M.SCHOOL_CHECK_EXPLAINER, M.CLUB_SEAL_LABEL]) {
    assert.doesNotMatch(words, /verified student|unverified|solo founder/i);
  }
});

test("the colours: green ring and gold seal, Light and Night", () => {
  assert.deepEqual(M.MARK_COLORS, {
    schoolCheck: { light: "#147A45", night: "#4FD08A" },
    clubSeal: { light: "#A06410", night: "#F0B45A" },
  });
  assert.equal(M.markColor("schoolCheck"), "var(--school-check, #147A45)");
  assert.equal(M.markColor("clubSeal"), "var(--club-seal, #A06410)");
  assert.equal(M.markColor("schoolCheck", "night"), "#4FD08A");
  assert.equal(M.markColor("clubSeal", "night"), "#F0B45A");
});

test("the shapes differ: a stroked ring for a person, one filled seal for a club", () => {
  assert.equal(M.SCHOOL_CHECK_SVG.ring.r, 6.75);
  assert.ok(M.SCHOOL_CHECK_SVG.ring.strokeWidth > 0, "the ring is an outline");
  assert.match(M.CLUB_SEAL_SVG.d, /z/, "the seal is a closed, filled path");
  assert.notEqual(M.SCHOOL_CHECK_SVG.check.d, M.CLUB_SEAL_SVG.d);
  assert.ok(M.MARK_MIN_TARGET_PX >= 24);
});

test("the CSS tokens carry the same colours in Light and Night, in the app and both static pages", () => {
  const globals = read("src/app/globals.css");
  // Vibe's own Light block: the unlayered `:root {` at the start of a line.
  const lightAt = globals.indexOf("\n:root {\n  color-scheme: light;");
  assert.ok(lightAt > 0, "the Light block moved");
  const light = globals.slice(lightAt, globals.indexOf("\n}", lightAt));
  const nightAt = globals.indexOf('.vibe-night-island,\n:root[data-theme="dark"] {');
  assert.ok(nightAt > 0, "the Night block moved");
  const night = globals.slice(nightAt, globals.indexOf("}", nightAt));
  assert.match(light, /--school-check: #147A45;/);
  assert.match(light, /--club-seal: #A06410;/);
  assert.match(night, /--school-check: #4FD08A;/);
  assert.match(night, /--club-seal: #F0B45A;/);

  const block = (sel: string) => {
    const at = profileHtml.indexOf(`${sel} {`);
    assert.ok(at > 0, `${sel} is missing in profile.html`);
    return profileHtml.slice(at, profileHtml.indexOf("}", at));
  };
  assert.match(block(":root"), /--school-check: #147A45;/);
  assert.match(block(":root"), /--club-seal: #A06410;/);
  assert.match(block(':root[data-theme="dark"]'), /--school-check: #4FD08A;/);
  assert.match(block(':root[data-theme="dark"]'), /--club-seal: #F0B45A;/);
  // Onboarding is dark in both looks: one value, the Night gold.
  assert.match(onboardingHtml, /--club-seal:#F0B45A;/);
});

// ── Who gets the ring ───────────────────────────────────────────────────────

test("hasSchoolCheck: only school_verified === true, whatever open_access says", () => {
  assert.equal(M.hasSchoolCheck({ school_verified: true }), true);
  assert.equal(M.hasSchoolCheck({ school_verified: true, open_access: false } as never), true);
  assert.equal(M.hasSchoolCheck({ school_verified: false, open_access: true } as never), false);
  assert.equal(M.hasSchoolCheck({ open_access: true } as never), false);
  for (const v of ["true", 1, null, undefined, {}]) assert.equal(M.hasSchoolCheck({ school_verified: v }), false, String(v));
  assert.equal(M.hasSchoolCheck(null), false);
});

function row(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "00000000-0000-4000-8000-0000000000aa",
    name: "Robin Example",
    handle: "robin_example",
    school: "IU Indianapolis",
    school_system: "iu",
    campus_id: "indianapolis",
    school_verified: false,
    year: 2,
    major: "Biology",
    bio: "Hi",
    interests: ["film"],
    skills: [],
    looking_for: [],
    ...extra,
  };
}
const build = (extra: Record<string, unknown>) => buildVibeUserV1FromProfile(normalizeProfileView(row(extra)));

test("profile: open_access on or off changes nothing it sends", () => {
  for (const verified of [true, false]) {
    const on = build({ school_verified: verified, open_access: true });
    const off = build({ school_verified: verified, open_access: false });
    assert.deepEqual(on, off, `school_verified=${verified}`);
    assert.equal(JSON.stringify(on).includes("open_access"), false);
  }
});

test("profile: school_verified flips the ring and nothing else", () => {
  for (const openAccess of [true, false]) {
    const withCheck = build({ school_verified: true, open_access: openAccess });
    const without = build({ school_verified: false, open_access: openAccess });
    assert.equal(M.vibeUserHasSchoolCheck(withCheck), true);
    assert.equal(M.vibeUserHasSchoolCheck(without), false);
    // The only key that differs is the ring's.
    const keys = new Set([...Object.keys(withCheck), ...Object.keys(without)]);
    const changed = [...keys].filter((k) => JSON.stringify(withCheck[k]) !== JSON.stringify(without[k]));
    assert.deepEqual(changed, ["studentVerification"]);
  }
});

test("vibeUserHasSchoolCheck reads only a verified studentVerification", () => {
  assert.equal(M.vibeUserHasSchoolCheck({ studentVerification: { status: "verified" } }), true);
  assert.equal(M.vibeUserHasSchoolCheck({ studentVerification: { status: "pending" } }), false);
  assert.equal(M.vibeUserHasSchoolCheck({ studentVerification: null }), false);
  assert.equal(M.vibeUserHasSchoolCheck({}), false);
  assert.equal(M.vibeUserHasSchoolCheck(null), false);
});

// ── Who gets the seal ───────────────────────────────────────────────────────

test("clubHasSeal: only verified === true", () => {
  assert.equal(M.clubHasSeal(true), true);
  for (const v of [false, "true", 1, null, undefined, {}]) assert.equal(M.clubHasSeal(v), false, String(v));
});

// ── The owner's row ─────────────────────────────────────────────────────────

test("the row: words, link, and when it shows", () => {
  assert.deepEqual(M.SCHOOL_CHECK_ROW_COPY, {
    add: "Add a school email check",
    notNow: "Not now",
    saveFailed: "We couldn't save that. Try again.",
  });
  assert.equal(M.SCHOOL_CHECK_ROW_HREF, "/settings#school-email");
  const show = M.showSchoolCheckRow;
  assert.equal(show({ schoolVerified: true, ottoSettings: null }), false, "never with the check");
  assert.equal(show({ schoolVerified: false, ottoSettings: null }), true);
  assert.equal(show({ schoolVerified: false, ottoSettings: { school_check_row: "hidden" } }), false, "Not now");
  assert.equal(show({ schoolVerified: false, ottoSettings: { school_check_row: "shown" } }), true);
  assert.equal(show({ schoolVerified: false, ottoSettings: { chattiness: "quiet" } }), true);
  assert.equal(show({ schoolVerified: false, ottoSettings: ["hidden"] }), true);
  assert.equal(show({ schoolVerified: "true", ottoSettings: null }), true, "only a real true hides it");
});

test("Not now saves through the existing settings PATCH, and nothing else gets in", () => {
  assert.deepEqual(S.sanitizePatch({ school_check_row: "hidden" }), { school_check_row: "hidden" });
  assert.deepEqual(S.sanitizePatch({ school_check_row: "shown" }), { school_check_row: "shown" });
  for (const bad of ["Hidden", "", true, null, { a: 1 }]) {
    assert.ok("error" in S.sanitizePatch({ school_check_row: bad }), String(bad));
  }
  const next = S.applySettingsPatch({ chattiness: "quiet", look: { colour: "ember" } }, { school_check_row: "hidden" });
  assert.equal(next.school_check_row, "hidden");
  assert.equal(next.chattiness, "quiet", "other settings are kept");
  assert.equal(M.showSchoolCheckRow({ schoolVerified: false, ottoSettings: next }), false);
});

test("the owner's bootstrap answers showSchoolCheckRow; the public one never carries it", () => {
  const own = read("src/app/api/me/profile-bootstrap/route.ts");
  assert.match(own, /showSchoolCheckRow\(\{ schoolVerified: profile\.school_verified, ottoSettings \}\)/);
  assert.match(own, /showSchoolCheckRow: schoolCheckRow,/);
  const pub = read("src/app/api/users/[handle]/bootstrap/route.ts");
  assert.doesNotMatch(pub, /showSchoolCheckRow|otto_settings/);
});

// ── The static profile (public/html/profile.html) ──────────────────────────

const twinSource = region(profileHtml, "// marks-twin:start", "// marks-twin:end");
const twin = new Function(`${twinSource}\nreturn { VIBE_MARKS, vibeHasSchoolCheck, vibeClubHasSeal };`)() as {
  VIBE_MARKS: Record<string, unknown> & { ring: Record<string, number>; check: Record<string, unknown> };
  vibeHasSchoolCheck: (u: unknown) => boolean;
  vibeClubHasSeal: (v: unknown) => boolean;
};

test("static profile: its copies of the words, shapes and link match badge-marks.ts", () => {
  const V = twin.VIBE_MARKS;
  assert.equal(V.schoolCheckLabel, M.SCHOOL_CHECK_LABEL);
  assert.equal(V.schoolCheckDetail, M.SCHOOL_CHECK_DETAIL);
  assert.equal(V.clubSealLabel, M.CLUB_SEAL_LABEL);
  assert.equal(V.viewBox, M.SCHOOL_CHECK_SVG.viewBox);
  assert.deepEqual({ ...V.ring }, { ...M.SCHOOL_CHECK_SVG.ring });
  assert.deepEqual({ ...V.check }, { ...M.SCHOOL_CHECK_SVG.check });
  assert.equal(V.sealPath, M.CLUB_SEAL_SVG.d);
  assert.equal(V.rowAdd, M.SCHOOL_CHECK_ROW_COPY.add);
  assert.equal(V.rowNotNow, M.SCHOOL_CHECK_ROW_COPY.notNow);
  assert.equal(V.rowSaveFailed, M.SCHOOL_CHECK_ROW_COPY.saveFailed);
  assert.equal(V.rowHref, M.SCHOOL_CHECK_ROW_HREF);
  assert.equal(V.rowSetting, M.SCHOOL_CHECK_ROW_SETTING);
});

test("static profile: who gets the ring and the seal, as the TypeScript decides", () => {
  const users = [
    { studentVerification: { status: "verified", school: "IU Indianapolis" } },
    { studentVerification: { status: "verified" } },
    { studentVerification: { status: "pending" } },
    { open_access: true },
    {},
    null,
  ];
  for (const u of users) assert.equal(twin.vibeHasSchoolCheck(u), M.vibeUserHasSchoolCheck(u as never), JSON.stringify(u));
  for (const v of [true, false, "true", 1, null, undefined]) assert.equal(twin.vibeClubHasSeal(v), M.clubHasSeal(v), String(v));
});

/** A stand-in DOM, just enough for the ring, its note and the owner's row. */
class FakeEl {
  tagName: string;
  attrs = new Map<string, string>();
  children: FakeEl[] = [];
  listeners = new Map<string, Array<(e: unknown) => void>>();
  hidden = false;
  className = "";
  type = "";
  title = "";
  parent: FakeEl | null = null;
  ownText = "";
  _vibeWired?: boolean;
  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
  }
  setAttribute(k: string, v: string) {
    this.attrs.set(k, String(v));
  }
  getAttribute(k: string) {
    return this.attrs.has(k) ? this.attrs.get(k)! : null;
  }
  appendChild(c: FakeEl) {
    c.parent = this;
    this.children.push(c);
    return c;
  }
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this);
  }
  addEventListener(type: string, fn: (e: unknown) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  fire(type: string, e: unknown = {}) {
    for (const fn of this.listeners.get(type) ?? []) fn(e);
  }
  get textContent(): string {
    return this.ownText + this.children.map((c) => c.textContent).join("");
  }
  set textContent(v: string) {
    this.ownText = String(v);
    this.children = [];
  }
}

function staticPage(vibeRequest: () => Promise<{ ok: boolean }> = async () => ({ ok: true })) {
  const ids = new Map<string, FakeEl>();
  const add = (tag: string, id: string) => {
    const el = new FakeEl(tag);
    el.setAttribute("id", id);
    ids.set(id, el);
    return el;
  };
  add("span", "studentBadgeSlot");
  add("p", "schoolCheckNote").hidden = true;
  add("div", "schoolCheckRow").hidden = true;
  add("a", "schoolCheckRowAdd");
  add("button", "schoolCheckRowLater");
  add("span", "schoolCheckRowError");
  const document = {
    getElementById: (id: string) => ids.get(id) ?? null,
    createElement: (tag: string) => new FakeEl(tag),
    createElementNS: (_ns: string, tag: string) => new FakeEl(tag),
    createTextNode: (text: string) => {
      const t = new FakeEl("#text");
      t.ownText = text;
      return t;
    },
  };
  const window = { vibeRequest };
  const svgNs = /\nconst _SVG_NS = '[^']+';/.exec(profileHtml)?.[0];
  assert.ok(svgNs, "_SVG_NS is missing");
  const source = [
    twinSource,
    svgNs,
    fnSource(profileHtml, "_vibeMarkSvg"),
    fnSource(profileHtml, "renderStudentBadge"),
    fnSource(profileHtml, "_paintSchoolCheckRow"),
  ].join("\n");
  const api = new Function("document", "window", `${source}\nreturn { renderStudentBadge };`)(document, window) as {
    renderStudentBadge: (u: unknown, isOwn: boolean, showRow: boolean) => void;
  };
  return { api, el: (id: string) => ids.get(id)! };
}

const VERIFIED_USER = { name: "Robin Example", studentVerification: { status: "verified", school: "IU Indianapolis" } };
const OPEN_ONLY_USER = { name: "Sam Sample", open_access: true };

test("static profile: a visitor sees the ring for a confirmed school email, and its words on a tap", () => {
  const { api, el } = staticPage();
  api.renderStudentBadge(VERIFIED_USER, false, false);
  const slot = el("studentBadgeSlot");
  assert.equal(slot.children.length, 1);
  const btn = slot.children[0]!;
  assert.equal(btn.tagName, "BUTTON");
  assert.equal(btn.getAttribute("data-mark"), "school-check");
  assert.equal(btn.textContent, M.SCHOOL_CHECK_LABEL, "its accessible name is the visible words");
  assert.equal(btn.getAttribute("aria-controls"), "schoolCheckNote");
  assert.equal(btn.children[0]?.tagName, "SVG");
  assert.equal(btn.children[0]?.children.map((c) => c.tagName).join(","), "CIRCLE,PATH", "a ring, not a filled disc");
  assert.equal(btn.children[0]?.getAttribute("fill"), "none");
  const note = el("schoolCheckNote");
  assert.equal(note.textContent, M.SCHOOL_CHECK_EXPLAINER);
  assert.equal(note.hidden, true);
  btn.fire("click");
  assert.equal(note.hidden, false);
  assert.equal(btn.getAttribute("aria-expanded"), "true");
  btn.fire("keydown", { key: "Escape" });
  assert.equal(note.hidden, true);
  assert.equal(el("schoolCheckRow").hidden, true, "no row on someone else's profile");
});

test("static profile: open_access alone draws nothing, and no 'unverified' word", () => {
  const { api, el } = staticPage();
  api.renderStudentBadge(OPEN_ONLY_USER, false, true);
  assert.equal(el("studentBadgeSlot").children.length, 0);
  assert.equal(el("studentBadgeSlot").textContent, "");
  assert.equal(el("schoolCheckNote").textContent, "");
  assert.equal(el("schoolCheckRow").hidden, true, "a visitor never gets the row");
});

test("static profile: a check removed on the server takes the ring away on the next paint", () => {
  const { api, el } = staticPage();
  api.renderStudentBadge(VERIFIED_USER, true, false);
  assert.equal(el("studentBadgeSlot").children.length, 1);
  api.renderStudentBadge({ name: "Robin Example" }, true, false);
  assert.equal(el("studentBadgeSlot").children.length, 0);
  assert.equal(el("schoolCheckNote").hidden, true);
});

test("static profile: your own profile without the check shows the row until Not now", async () => {
  const calls: unknown[] = [];
  const { api, el } = staticPage(async (...args: unknown[]) => {
    calls.push(args);
    return { ok: true };
  });
  api.renderStudentBadge(OPEN_ONLY_USER, true, true);
  const row = el("schoolCheckRow");
  assert.equal(row.hidden, false);
  assert.equal(el("schoolCheckRowAdd").textContent, "Add a school email check");
  assert.equal(el("schoolCheckRowAdd").getAttribute("href"), "/settings#school-email");
  assert.equal(el("schoolCheckRowLater").textContent, "Not now");
  el("schoolCheckRowLater").fire("click");
  assert.equal(row.hidden, true, "hidden at once");
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(row.hidden, true);
  assert.deepEqual(calls[0], [
    "/api/me/otto/settings",
    { method: "PATCH", json: { school_check_row: "hidden" }, failure: M.SCHOOL_CHECK_ROW_COPY.saveFailed, quiet: true },
  ]);
  // The owner's bootstrap said no (Not now on another device): no row.
  api.renderStudentBadge(OPEN_ONLY_USER, true, false);
  assert.equal(row.hidden, true);
  // With the check, never the row.
  api.renderStudentBadge(VERIFIED_USER, true, true);
  assert.equal(row.hidden, true);
});

test("static profile: a failed Not now brings the row back with a line saying so", async () => {
  const { api, el } = staticPage(async () => ({ ok: false }));
  api.renderStudentBadge(OPEN_ONLY_USER, true, true);
  el("schoolCheckRowLater").fire("click");
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(el("schoolCheckRow").hidden, false);
  assert.equal(el("schoolCheckRowError").textContent, "We couldn't save that. Try again.");
});

test("static profile: the owner's ring and row repaint from the server's answer, and a removed check leaves the cache", () => {
  assert.match(profileHtml, /renderStudentBadge\(b\.vibeUser, \/\*isOwn=\*\/true, b\.showSchoolCheckRow === true\);/);
  assert.match(profileHtml, /renderStudentBadge\(v, \/\*isOwn=\*\/false, false\);/);
  assert.match(profileHtml, /if \(!serverUser\.studentVerification\) delete nu\.studentVerification;/);
  // The row is owner-only markup, hidden until the bootstrap says so.
  assert.match(profileHtml, /<div class="school-check-row owner-only" id="schoolCheckRow" hidden>/);
  // The ring sits after the name, never inside it.
  assert.match(profileHtml, /<h1 class="profile-name"[^>]*><\/h1>\s*<!--[^>]*-->\s*<span class="school-check-slot" id="studentBadgeSlot"><\/span>/);
  // The marks are defined above the IIFE that paints the first frame.
  assert.ok(profileHtml.indexOf("// marks-twin:start") < profileHtml.indexOf("(function initProfilePage(){"));
});

test("static profile: the club seal and its words come from the twin, only for a verified club", () => {
  const seal = fnSource(profileHtml, "_pclubsSeal");
  assert.match(seal, /VIBE_MARKS\.clubSealLabel/);
  assert.match(seal, /_vibeMarkSvg\('seal', size\)/);
  const uses = profileHtml.match(/_pclubsSeal\(\d+\)/g) ?? [];
  assert.equal(uses.length, 2);
  assert.equal((profileHtml.match(/if \(vibeClubHasSeal\(club\.verified\)\) \w+\.appendChild\(_pclubsSeal\(\d+\)\);/g) ?? []).length, 2);
  assert.match(profileHtml, /o\.verified === true \? 'Verified by Vibe' : null,/);
});

// ── The static onboarding page ─────────────────────────────────────────────

test("static onboarding: the gold seal's shape and words, only for a verified club", () => {
  const path = /const ONB_CLUB_SEAL_PATH = "([^"]+)";/.exec(onboardingHtml)?.[1];
  assert.equal(path, M.CLUB_SEAL_SVG.d);
  assert.match(onboardingHtml, /verified: "Verified by Vibe",/);
  assert.match(onboardingHtml, /if \(row\.verified === true\) \{\n\s*\/\/ The club's gold seal/);
  assert.doesNotMatch(onboardingHtml, /check\.textContent = '✓'/);
});

// ── The React components and every place that draws them ───────────────────

test("SchoolCheck and ClubSeal draw nothing unless their column is exactly true", () => {
  const ring = read("src/components/marks/SchoolCheck.tsx");
  assert.match(ring, /if \(!hasSchoolCheck\(\{ school_verified: confirmed \}\)\) return null;/);
  assert.match(ring, /SCHOOL_CHECK_LABEL/);
  assert.match(ring, /SCHOOL_CHECK_DETAIL/);
  assert.match(ring, /aria-expanded=\{open\}/);
  // The code, not its comments (which say why open_access is never used).
  const ringCode = ring.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  assert.doesNotMatch(ringCode, /open_access|openAccess/);
  const seal = read("src/components/marks/ClubSeal.tsx");
  assert.match(seal, /if \(!clubHasSeal\(verified\)\) return null;/);
  assert.match(seal, /aria-label=\{CLUB_SEAL_LABEL\}/);
});

const DRAWS_MARKS = [
  "src/app/campus/campus-home.tsx",
  "src/components/mobile/ProfileMobile.tsx",
  "src/components/mobile/CampusMobile.tsx",
  "src/components/mobile/onboarding/StepClubs.tsx",
  "src/components/profile/ClubFlair.tsx",
  "src/components/profile/ClubsSection.tsx",
  "src/app/orgs/[handle]/club-page/ClubHeader.tsx",
  "src/app/orgs/[handle]/club-page/AboutDetails.tsx",
  "src/app/c/club-link-parts.tsx",
  "src/components/events/card/EventFace.tsx",
  "src/components/campus/clubs/ClubRow.tsx",
  "src/components/campus/clubs/MeetingRow.tsx",
];

test("every ring is fed school_verified (or the profile's own flag), never open_access", () => {
  let rings = 0;
  for (const file of DRAWS_MARKS) {
    const src = read(file);
    for (const m of src.matchAll(/<SchoolCheck\s+confirmed=\{([^}]+)\}/g)) {
      rings++;
      assert.match(m[1]!, /^(m\.school_verified|verified|a\.user\.school_verified === true)$/, `${file}: <SchoolCheck confirmed={${m[1]}}>`);
    }
  }
  assert.equal(rings, 4, "the profile, the two officer lists and the RSVP / check-in list (D1)");
  const phone = read("src/components/mobile/ProfileMobile.tsx");
  assert.match(phone, /const verified = vibeUserHasSchoolCheck\(user\);/);
  assert.match(phone, /setShowCheckRow\(!isVisitor && r\.data\.showSchoolCheckRow === true\);/);
  assert.match(phone, /\{!isVisitor && !editMode \? <SchoolCheckRow show=\{showCheckRow\} \/> : null\}/);
});

test("every club seal is fed the club's own verified column", () => {
  let seals = 0;
  for (const file of DRAWS_MARKS) {
    const src = read(file);
    for (const m of src.matchAll(/<ClubSeal\s+verified(=\{([^}]+)\})?/g)) {
      seals++;
      const fed = m[2];
      if (fed === undefined) {
        // A bare `verified` only where the caller already checked the column.
        assert.ok(/ClubHeader|club-link-parts/.test(file), `${file}: a seal with no column`);
        continue;
      }
      assert.match(fed, /(^|\.)verified$/, `${file}: <ClubSeal verified={${fed}}>`);
    }
  }
  assert.ok(seals >= 13, `found ${seals} seals`);
  // The club page draws its chip only for a verified club.
  assert.match(read("src/app/orgs/[handle]/club-page/ClubHeader.tsx"), /\{clubHasSeal\(org\.verified\) \? <VerifiedBadge \/> : null\}/);
});

test("no old mark is left: no '·verified', no cap emoji, no 'Checked by Vibe', no green club tick, no bare 'Verified'", () => {
  const files = [...DRAWS_MARKS, "public/html/profile.html", "public/html/onboarding.html"];
  for (const file of files) {
    const src = read(file);
    assert.doesNotMatch(src, /·verified/, `${file}: ·verified`);
    assert.doesNotMatch(src, /🎓/, `${file}: the old cap mark`);
    assert.doesNotMatch(src, /Checked by Vibe/, `${file}: Checked by Vibe`);
    assert.doesNotMatch(src, /Verify your school email<|"Verify your school email"|'Verify your school email'/, `${file}: the old owner button`);
    assert.doesNotMatch(src, /aria-label="Verified"|'aria-label', 'Verified'|title="Verified"/, `${file}: a bare Verified mark`);
    assert.doesNotMatch(src, /VerifiedTick|_pclubsTick|pclub-tick|background: "#5BD18C",\s*alignItems/, `${file}: the old green club tick`);
  }
});
