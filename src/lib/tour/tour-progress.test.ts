/**
 * One count across the whole tour (Dec 11, 2026). A tester saw each part
 * count on its own ("2 / 3", then "1 / 4") and couldn't tell how long the
 * tour was. The engine (public/html/_otto-tour.js) now counts from the first
 * bubble of the campus part to the last of the Otto part, with the total
 * known from the start. These tests run the engine's own counting (loaded in
 * a sandbox, as a page loads it) across the part boundaries, and pin its
 * copy of the plan to the step lists it counts.
 *
 * Run with:
 *   node --test src/lib/tour/tour-progress.test.ts
 */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

// The .ts path through a variable, so tsc (no .ts imports) and node (no
// extensionless ones) both take it; the cast keeps the types.
const spec = "./campus-tour-steps.ts";
const { COMPUTER_NETWORK_STEP_COUNT, COMPUTER_PROFILE_STEP_COUNT, TOUR_ORDER, tourPlannedSteps } = (await import(
  spec
)) as typeof import("./campus-tour-steps");

type Leg = (typeof TOUR_ORDER)[number];
type Device = "phone" | "computer";
type Count = { before: number; total: number } | null;
type Saved = { after: string; shown: number; at: number } | null;
type Progress = {
  ORDER: string[];
  PLAN: Record<Device, Record<Leg, number>>;
  KEY: string;
  MAX_AGE_MS: number;
  legFromPath: (path: string) => Leg | null;
  count: (leg: string | null, device: string, steps: number, saved: unknown, now: number) => Count;
  savedAfter: (leg: string, before: number, steps: number, now: number) => Saved;
  label: (c: Count, idx: number, steps: number) => string;
};

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");

/** The engine as a page loads it; its values leave the sandbox as plain JSON. */
function loadEngine(): Progress {
  const window: { OttoTour?: { progress: Progress } } = {};
  vm.runInNewContext(read("public/html/_otto-tour.js"), { window });
  const p = window.OttoTour!.progress;
  const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v ?? null)) as T;
  return {
    ...p,
    ORDER: plain(p.ORDER),
    PLAN: plain(p.PLAN),
    legFromPath: (path) => p.legFromPath(path),
    count: (...a) => plain(p.count(...a)),
    savedAfter: (...a) => plain(p.savedAfter(...a)),
    label: (...a) => p.label(...a),
  };
}
const P = loadEngine();
const NOW = Date.UTC(2026, 11, 11, 20, 0, 0);

/**
 * Walks the tour part by part as the pages do: each part's engine counts
 * from what the part before left (through sessionStorage, here JSON), and a
 * part with nothing drawn (n = 0) hands straight on without starting it.
 * Returns every bubble's count, in order, and the totals each part showed.
 */
function walk(device: Device, parts: Array<[Leg, number]>, now = NOW) {
  let stored: string | null = null;
  const labels: string[] = [];
  const totals: number[] = [];
  for (const [leg, n] of parts) {
    if (n === 0) continue;
    const c = P.count(leg, device, n, stored === null ? null : JSON.parse(stored), now);
    assert.ok(c, `${leg}: a part of the tour counts across it`);
    totals.push(c.total);
    for (let i = 0; i < n; i++) labels.push(P.label(c, i, n));
    const saved = P.savedAfter(leg, c.before, n, now);
    stored = saved ? JSON.stringify(saved) : null;
  }
  return { labels, totals };
}

/** "1 / 13", "2 / 13", … : every number once, in order, never past its total. */
function assertSteady(labels: string[]) {
  labels.forEach((label, i) => {
    const m = /^(\d+) \/ (\d+)$/.exec(label);
    assert.ok(m, `"${label}" is "N / M"`);
    assert.equal(Number(m[1]), i + 1, `bubble ${i + 1} reads ${label}`);
    assert.ok(Number(m[1]) <= Number(m[2]), `${label} isn't past its total`);
  });
  const last = labels[labels.length - 1]!;
  const [n, total] = last.split(" / ");
  assert.equal(n, total, `the tour's last bubble reads N / N (${last})`);
}

const FULL: Record<Device, Array<[Leg, number]>> = {
  computer: TOUR_ORDER.map((leg) => [leg, tourPlannedSteps("computer")[leg]]),
  phone: TOUR_ORDER.map((leg) => [leg, tourPlannedSteps("phone")[leg]]),
};

test("the engine's order and plan are the step lists' own", () => {
  assert.deepEqual(P.ORDER, [...TOUR_ORDER]);
  assert.deepEqual(P.PLAN.computer, tourPlannedSteps("computer"));
  assert.deepEqual(P.PLAN.phone, tourPlannedSteps("phone"));
  // The computer's profile and Network parts live outside the shared lists: count them where they are.
  const profile = read("public/html/profile.html");
  const at = profile.indexOf("(function maybeStartProfileTour()");
  const part = profile.slice(at, profile.indexOf("})();", at));
  assert.equal((part.match(/^\s+selector: /gm) ?? []).length, COMPUTER_PROFILE_STEP_COUNT, "profile.html's bubbles");
  const network = read("src/components/network/NetworkPageClient.tsx");
  const call = network.slice(network.indexOf('useDesktopTourPart("network"'), network.indexOf(");", network.indexOf('useDesktopTourPart("network"')));
  assert.equal((call.match(/selector:/g) ?? []).length, COMPUTER_NETWORK_STEP_COUNT, "NetworkPageClient's bubbles");
});

test("computer, everything drawn: one count from the first bubble to the last, 13 known from the start", () => {
  const { labels, totals } = walk("computer", FULL.computer);
  assert.equal(labels.length, 13);
  assert.deepEqual(labels.slice(0, 5), ["1 / 13", "2 / 13", "3 / 13", "4 / 13", "5 / 13"], "campus into the profile");
  assert.deepEqual(totals, [13, 13, 13, 13, 13], "the total never moves");
  assertSteady(labels);
});

test("phone, everything drawn, with the school email tip: 14 from the first bubble", () => {
  const parts: Array<[Leg, number]> = FULL.phone.map(([leg, n]) => [leg, leg === "campus" ? n + 1 : n]);
  const { labels, totals } = walk("phone", parts);
  assert.equal(labels[0], "1 / 14");
  assert.equal(labels[6], "7 / 14", "the profile's first bubble follows the campus tip");
  assert.deepEqual(totals, [14, 14, 14, 14, 14]);
  assertSteady(labels);
});

test("a narrow window and a profile without its clubs card: the total shrinks where they're missing, never stuck or past", () => {
  // 900-1099px: no Tonight (3 campus bubbles); profile.html without #profileClubs (2).
  const { labels, totals } = walk("computer", [["campus", 3], ["profile", 2], ["network", 1], ["messages", 2], ["otto", 3]]);
  assert.deepEqual(totals, [12, 11, 11, 11, 11]);
  assert.deepEqual(labels.slice(2, 5), ["3 / 12", "4 / 11", "5 / 11"], "on across the boundary, not back to 1");
  assertSteady(labels);
});

test("a part with nothing drawn hands straight on and the count carries over it", () => {
  // Network draws nothing today (its engine never starts); Messages goes on from the profile's count.
  const { labels, totals } = walk("phone", [["campus", 4], ["profile", 3], ["network", 0], ["messages", 2], ["otto", 2]]);
  assert.deepEqual(totals, [12, 12, 11, 11]);
  assert.deepEqual(labels.slice(6, 9), ["7 / 12", "8 / 11", "9 / 11"]);
  assertSteady(labels);
});

test("the campus part always starts the count at 1 (Replay), whatever an earlier tour left", () => {
  const left = P.savedAfter("messages", 9, 2, NOW - 1000);
  assert.deepEqual(P.count("campus", "computer", 4, left, NOW), { before: 0, total: 13 });
});

test("no count carried (storage failed, a new tab): the plan stands in for the parts before", () => {
  assert.deepEqual(P.count("network", "computer", 1, null, NOW), { before: 7, total: 13 });
  assert.deepEqual(P.count("otto", "phone", 2, null, NOW), { before: 11, total: 13 });
  assert.equal(P.label(P.count("otto", "phone", 2, null, NOW), 1, 2), "13 / 13");
});

test("a stale, broken or out-of-order count isn't carried on", () => {
  const plan = { before: 4, total: 13 }; // the profile part from the plan alone
  const ok = { after: "campus", shown: 5, at: NOW - 60_000 };
  assert.deepEqual(P.count("profile", "computer", 3, ok, NOW), { before: 5, total: 14 }, "a fresh one is");
  for (const bad of [
    { ...ok, at: NOW - P.MAX_AGE_MS - 1 },
    { ...ok, at: NOW + 60_000 },
    { ...ok, after: "profile" },
    { ...ok, after: "otto" },
    { ...ok, after: "somewhere" },
    { ...ok, shown: -1 },
    { ...ok, shown: 2.5 },
    { ...ok, shown: "5" },
    "garbage",
    42,
  ]) {
    assert.deepEqual(P.count("profile", "computer", 3, bad, NOW), plan, JSON.stringify(bad));
  }
});

test("the last part leaves nothing behind; the others leave what they showed", () => {
  assert.deepEqual(P.savedAfter("campus", 0, 5, NOW), { after: "campus", shown: 5, at: NOW });
  assert.deepEqual(P.savedAfter("messages", 8, 2, NOW), { after: "messages", shown: 10, at: NOW });
  assert.equal(P.savedAfter("otto", 10, 3, NOW), null);
});

test("each page is its part; any other page counts on its own, as before", () => {
  const paths: Array<[string, Leg | null]> = [
    ["/campus", "campus"],
    ["/campus/", "campus"],
    ["/profile", "profile"],
    ["/html/profile.html", "profile"],
    ["/network", "network"],
    ["/messages", "messages"],
    ["/otto", "otto"],
    ["/profile/someone", null],
    ["/settings", null],
    ["", null],
  ];
  for (const [path, leg] of paths) assert.equal(P.legFromPath(path), leg, path);
  assert.equal(P.count(null, "computer", 3, null, NOW), null);
  assert.equal(P.count("campus", "watch", 3, null, NOW), null);
  assert.equal(P.label(null, 1, 3), "2 / 3");
});

test("the engine's eyebrow uses the whole-tour count, and Done carries it while Skip clears it", () => {
  const engine = read("public/html/_otto-tour.js");
  assert.match(engine, />otto · ' \+ label \+ '<\/div>/);
  assert.match(engine, /countLabel\(progress, i, steps\.length\)/);
  assert.match(engine, /writeSaved\(reason === 'done' \? savedAfter\(leg, progress\.before, steps\.length, Date\.now\(\)\) : null\)/);
  assert.match(engine, /window\.sessionStorage/);
  // Both of our own callers name their part rather than leave it to the path.
  for (const file of ["src/components/mobile/use-mobile-tour.ts", "src/lib/tour/use-desktop-tour.ts"]) {
    assert.match(read(file), /\n\s+leg,\n\s+\};/, file);
  }
});
