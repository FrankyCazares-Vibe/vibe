/**
 * Tests for `career-off.ts` (careers off, Dec 9, 2026): the one switch, its
 * small helpers, and the pins that keep every surface on the same switch.
 *
 * Run with:
 *   node --test src/lib/profile/career-off.test.ts
 *
 * The module has no imports, so it loads through a dynamic import of its
 * ".ts" path. The surfaces that read it (a static page, a client component,
 * a route) are pinned as TEXT, the `hidden-fields.test.ts` pattern.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const specifier = "./career-off.ts";
const {
  CAREERS_OFF,
  CAREER_WIDGET_IDS,
  followersLabel,
  isCareerWidget,
  moveAmongShown,
  secondTabLabel,
  widgetAllowed,
  withoutCareerWidgets,
} = (await import(specifier)) as typeof import("./career-off");

const REPO_ROOT = new URL("../../../", import.meta.url);
const read = (path: string): string => readFileSync(new URL(path, REPO_ROOT), "utf8");

const ORDER = ["clubs", "bio", "experience", "skills", "posts", "resume", "working_on"] as const;

test("the switch is on, and the four career parts are exactly these", () => {
  assert.equal(CAREERS_OFF, true);
  assert.deepEqual([...CAREER_WIDGET_IDS].sort(), ["experience", "resume", "skills", "working_on"]);
  for (const id of CAREER_WIDGET_IDS) assert.equal(isCareerWidget(id), true, id);
  for (const id of ["clubs", "bio", "posts", "", "Resume"]) assert.equal(isCareerWidget(id), false, id);
});

test("widgetAllowed and withoutCareerWidgets follow the switch, and keep the order", () => {
  for (const id of ORDER) {
    assert.equal(widgetAllowed(id, false), true, `${id} with careers on`);
    assert.equal(widgetAllowed(id, true), !isCareerWidget(id), `${id} with careers off`);
  }
  assert.deepEqual(withoutCareerWidgets(ORDER, true), ["clubs", "bio", "posts"]);
  assert.deepEqual(withoutCareerWidgets(ORDER, false), [...ORDER]);
  assert.notEqual(withoutCareerWidgets(ORDER, false), ORDER, "a new array");
  assert.deepEqual(withoutCareerWidgets(ORDER), ["clubs", "bio", "posts"], "the default is the switch");
});

test("the phone's second tab is About with careers off, Portfolio with them on", () => {
  assert.equal(secondTabLabel(true), "About");
  assert.equal(secondTabLabel(false), "Portfolio");
  assert.equal(secondTabLabel(), "About");
});

test("followersLabel: singular for exactly one, plural for everything else", () => {
  assert.equal(followersLabel(1), "Follower");
  assert.equal(followersLabel("1"), "Follower");
  assert.equal(followersLabel(" 1 "), "Follower");
  for (const n of [0, 2, "0", "12", "1.2k", "", null, undefined, "abc"]) {
    assert.equal(followersLabel(n), "Followers", String(n));
  }
});

test("moveAmongShown skips the career rows, and keeps every id in the saved order", () => {
  // clubs, bio, [experience, skills], posts, [resume, working_on]
  assert.deepEqual(moveAmongShown(ORDER, "posts", -1, true), [
    "clubs", "posts", "experience", "skills", "bio", "resume", "working_on",
  ]);
  assert.deepEqual(moveAmongShown(ORDER, "bio", 1, true), [
    "clubs", "posts", "experience", "skills", "bio", "resume", "working_on",
  ]);
  // The ends of the shown rows, and an id with no row: no change, a new array.
  const atEnd = moveAmongShown(ORDER, "posts", 1, true);
  assert.deepEqual(atEnd, [...ORDER]);
  assert.notEqual(atEnd, ORDER);
  assert.deepEqual(moveAmongShown(ORDER, "clubs", -1, true), [...ORDER]);
  assert.deepEqual(moveAmongShown(ORDER, "skills", 1, true), [...ORDER]);
  // Careers on: a plain neighbour swap.
  assert.deepEqual(moveAmongShown(ORDER, "bio", 1, false), [
    "clubs", "experience", "bio", "skills", "posts", "resume", "working_on",
  ]);
  for (const dir of [-1, 1] as const) {
    for (const id of ORDER) {
      assert.deepEqual([...moveAmongShown(ORDER, id, dir, true)].sort(), [...ORDER].sort(), `${id} ${dir}`);
    }
  }
});

test("the static profile carries the same switch, and hides the four cards with it", () => {
  const html = read("public/html/profile.html");
  const m = html.match(/var VIBE_CAREERS_OFF = (true|false);/);
  assert.ok(m, "profile.html declares VIBE_CAREERS_OFF");
  assert.equal(m[1] === "true", CAREERS_OFF, "profile.html's switch matches career-off.ts");
  assert.ok(html.includes("document.documentElement.classList.add('careers-off')"));
  // Before anything paints: in <head>, after the charset (which must sit in
  // the first 1024 bytes) and ahead of every style.
  assert.ok(html.indexOf('<meta charset="UTF-8">') < html.indexOf("var VIBE_CAREERS_OFF"));
  assert.ok(html.indexOf('<meta charset="UTF-8">') < 1024);
  assert.ok(html.indexOf("var VIBE_CAREERS_OFF") < html.indexOf("<style"));
  assert.ok(html.indexOf("var VIBE_CAREERS_OFF") < html.indexOf("<link"));
  for (const id of CAREER_WIDGET_IDS) {
    assert.ok(html.includes(`html.careers-off [data-widget=${id}]:not(#careers-off)`), id);
  }
  for (const sel of ["#docModal", "#workModal", "#currentModal"]) {
    assert.ok(html.includes(`html.careers-off ${sel}:not(#careers-off)`), sel);
  }
  // Each editor's opener refuses too, whatever calls it.
  const guard = "if (VIBE_CAREERS_OFF) return;";
  for (const fn of ["function addSkill(){", "function openWorkModal(){", "function openCurrentModal(){",
    "async function handleResumeUpload(input) {", "function openDocumentViewer() {"]) {
    const at = html.indexOf(fn);
    assert.ok(at > 0, fn);
    assert.ok(html.slice(at, at + fn.length + 80).includes(guard), `${fn} is guarded`);
  }
  // Cohesion: clubs, not orgs; one follower is singular; no career framing.
  assert.ok(html.includes('placeholder="Search for people, clubs and events"'));
  assert.ok(!/placeholder="[^"]*\borgs\b/i.test(html));
  assert.ok(!html.includes("What are you working on?"));
  assert.ok(html.includes("? 'Follower' : 'Followers'"));
});

test("the phone profile and the résumé route read the switch", () => {
  const phone = read("src/components/mobile/ProfileMobile.tsx");
  assert.ok(phone.includes('from "@/lib/profile/career-off"'));
  assert.ok(phone.includes("label: secondTabLabel()"), "the tab says About");
  assert.ok(!/label: "Portfolio"/.test(phone));
  assert.ok(phone.includes("label={followersLabel(followers)}"));
  assert.ok(phone.includes("widgetAllowed(id) &&"), "the tab's sections drop the career ones");
  assert.ok(phone.includes('editingPortfolio === "experience" && user && !CAREERS_OFF'));
  assert.ok(phone.includes('editingPortfolio === "current-on" && user && !CAREERS_OFF'));
  assert.ok(phone.includes("viewerItem && !CAREERS_OFF"));
  const route = read("src/app/api/resume/[...path]/route.ts");
  const get = route.indexOf("export async function GET(");
  const off = route.indexOf("if (CAREERS_OFF) {", get);
  assert.ok(off > get && off < route.indexOf("supabase.auth.getUser()", get), "refused before sign-in or any read");
  assert.match(route.slice(off, off + 200), /status: 404/);
});
