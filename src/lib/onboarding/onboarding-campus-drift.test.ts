/**
 * Keeps the desktop onboarding's campus list (`public/html/onboarding.html`,
 * the "campuses.ts: the campus model" part of its ONB-PURE-MIRROR block) equal
 * to `src/lib/iu/campuses.ts`. The page has no build step, so it carries a
 * hand copy; before Dec 9 nothing checked the two matched.
 *
 * Checked: every row (id, names, systems, sort, open), the listed campuses
 * (Dec 9: Indianapolis and Bloomington), what each university may pick, and
 * the write check (`allowedCampusId`) for every campus and university.
 *
 * WHEN THIS FAILS after a change to campuses.ts: make the same change in the
 * mirror block of public/html/onboarding.html (plain JS, same names).
 *
 * Run with:
 *   node --test src/lib/onboarding/onboarding-campus-drift.test.ts
 */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// campuses.ts has no imports, so it loads as-is under type stripping; the URL
// keeps tsc from asking for `allowImportingTsExtensions`.
const campuses = (await import(new URL("../iu/campuses.ts", import.meta.url).href)) as typeof import("../iu/campuses");

const PAGE = readFileSync(new URL("../../../public/html/onboarding.html", import.meta.url), "utf8");
const START = "/* ONB-PURE-MIRROR:START */";
const END = "/* ONB-PURE-MIRROR:END */";
const BLOCK = PAGE.slice(PAGE.indexOf(START) + START.length, PAGE.indexOf(END));

type PageRow = { id: string; name: string; shortName: string; systems: string[]; sort: number; isOpen: boolean };
type Page = {
  CAMPUS_ROWS: PageRow[];
  LISTED_CAMPUS_IDS: string[];
  campusesForSystem(s: unknown): PageRow[];
  listedCampusesForSystem(s: unknown): PageRow[];
  allowedCampusId(id: unknown, s: unknown): string | null;
};
// A name the block doesn't define throws a ReferenceError here, naming it.
const page = new Function(
  `${BLOCK}\nreturn { CAMPUS_ROWS, LISTED_CAMPUS_IDS, campusesForSystem, listedCampusesForSystem, allowedCampusId };`,
)() as Page;

const ids = (list: readonly { id: string }[]) => list.map((c) => c.id);
const SYSTEMS = ["iu", "purdue"] as const;

test("the mirror block is in the page once", () => {
  assert.equal(PAGE.split(START).length, 2);
  assert.equal(PAGE.split(END).length, 2);
});

test("every campus row is the same, field for field", () => {
  const app = [...campuses.CAMPUSES]
    .map((c) => ({ id: c.id, name: c.name, shortName: c.shortName, systems: [...c.systems], sort: c.sort, isOpen: c.isOpen }))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const mirror = [...page.CAMPUS_ROWS]
    .map((c) => ({ id: c.id, name: c.name, shortName: c.shortName, systems: [...c.systems], sort: c.sort, isOpen: c.isOpen }))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  assert.deepEqual(mirror, app);
});

test("the listed campuses are the same (Dec 9: Indianapolis and Bloomington)", () => {
  assert.deepEqual([...page.LISTED_CAMPUS_IDS], [...campuses.LISTED_CAMPUS_IDS]);
  assert.deepEqual([...page.LISTED_CAMPUS_IDS], ["indianapolis", "iu-bloomington"]);
});

test("each university's picker is the same, in the same order", () => {
  for (const s of SYSTEMS) {
    assert.deepEqual(ids(page.campusesForSystem(s)), ids(campuses.campusesForSystem(s)), `all ${s}`);
    assert.deepEqual(ids(page.listedCampusesForSystem(s)), ids(campuses.listedCampusesForSystem(s)), `listed ${s}`);
  }
  assert.deepEqual(ids(page.listedCampusesForSystem("purdue")), ["indianapolis"]);
  assert.deepEqual(ids(page.listedCampusesForSystem(null)), []);
});

test("the write check agrees for every campus and university, hidden ones refused", () => {
  for (const s of [...SYSTEMS, null]) {
    for (const c of campuses.CAMPUSES) {
      for (const raw of [c.id, ` ${c.id.toUpperCase()} `]) {
        assert.equal(page.allowedCampusId(raw, s), campuses.allowedCampusId(raw, s), `${raw}/${s}`);
      }
    }
  }
  assert.equal(page.allowedCampusId("purdue-west-lafayette", "purdue"), null);
  assert.equal(page.allowedCampusId("iu-bloomington", "iu"), "iu-bloomington");
});
