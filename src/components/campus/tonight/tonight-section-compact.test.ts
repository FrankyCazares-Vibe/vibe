/**
 * TonightSection's two looks (Dec 8 2026, plan
 * handoffs/2026-12-08-events-for-you/PLAN.md §4b, batch 2E):
 *   - "compact" (the Events tab's "For you" view): one h2 "Tonight.", rows
 *     only, a school #1 first with its reason. No "Coming up" h3, no hero,
 *     no day label, no credit line.
 *   - "full" (the Oct 19 block, the default): still the hero and the
 *     "Coming up" heading after it.
 *
 * Run with:
 *   node --test src/components/campus/tonight/tonight-section-compact.test.ts
 *
 * WHY THE LOAD HOOK: as in school-card.test.ts, .tsx files go through
 * TypeScript's transpileModule (JSX only, no type check) and CSS loads as an
 * empty module. One more stand-in: useCampusNow's server snapshot is 0, so the
 * real useTonightView would only ever give the skeleton in a server render.
 * "./use-tonight-view" is swapped for a twin that calls the real buildTonight
 * with a fixed clock (Sat Nov 7 2026, 4:00 PM on campus).
 */

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { createElement } from "react";
import { renderToString } from "react-dom/server";
import ts from "typescript";

import type { CampusEvent } from "@/app/campus/campus-home";
import type { SchoolEvent, SchoolSource } from "@/lib/school-events/types";

import type { SchoolEventsState, TonightSectionProps } from "./types";

type NextResolve = (specifier: string, context?: unknown) => { url: string };
type NextLoad = (url: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: {
    resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown;
    load: (url: string, context: unknown, nextLoad: NextLoad) => unknown;
  }) => void;
};
if (typeof registerHooks !== "function") {
  throw new Error("tonight-section-compact.test.ts needs Node >= 22.15 (module.registerHooks)");
}

const SRC_ROOT = new URL("../../../", import.meta.url);
const EMPTY = "data:text/javascript,export%20default%20%7B%7D%3B";
const REQUEST_STAND_IN = `data:text/javascript,${encodeURIComponent("export async function vibeRequest() { return { ok: false }; }")}`;

// Sat Nov 7 2026 on campus (EST, UTC-5). NOW is 4:00 PM there.
const NOW = Date.parse("2026-11-07T21:00:00Z");
const HOUR = 3_600_000;
/** Campus wall time on Nov 7 2026 (EST): `campus(17)` is 5:00 PM. */
const campus = (h: number, m = 0) => Date.parse("2026-11-07T05:00:00Z") + h * HOUR + m * 60_000;
const iso = (ms: number) => new Date(ms).toISOString();

/** The twin of use-tonight-view.ts: the same null rules, the real buildTonight, a fixed clock. */
const VIEW_STAND_IN = `data:text/javascript,${encodeURIComponent(`
import { buildTonight } from ${JSON.stringify(new URL("./tonight-view.ts", import.meta.url).href)};
export function useTonightView(school, clubs, filter = "all") {
  if (clubs === null || school.status === "loading") return null;
  return buildTonight({ school: school.on ? school.events : [], clubs, sources: school.sources, filter, now: ${NOW} });
}
export function useHomeWeek() { return []; }
`)}`;

/** "x" → the first of x.ts, x.tsx that exists (Next and tsc write imports without the extension). */
function withExtension(base: URL): string | null {
  for (const ext of [".ts", ".tsx"]) {
    const url = new URL(`${base.href}${ext}`);
    if (existsSync(fileURLToPath(url))) return url.href;
  }
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith(".css")) return { url: EMPTY, shortCircuit: true };
    if (specifier === "./use-tonight-view") return { url: VIEW_STAND_IN, shortCircuit: true };
    if (specifier === "@/lib/feedback/request") return { url: REQUEST_STAND_IN, shortCircuit: true };
    const parent = (context as { parentURL?: string }).parentURL;
    if (specifier.startsWith("@/")) {
      const url = withExtension(new URL(specifier.slice(2), SRC_ROOT));
      if (url) return { url, shortCircuit: true };
    } else if (specifier.startsWith(".") && parent && !/\.[cm]?[jt]sx?$/.test(specifier)) {
      const url = withExtension(new URL(specifier, parent));
      if (url) return { url, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (!url.startsWith("file:") || !url.endsWith(".tsx")) return nextLoad(url, context);
    const { outputText } = ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
      fileName: fileURLToPath(url),
    });
    return { format: "module", source: outputText, shortCircuit: true };
  },
});

const { TonightSection } = await import("./TonightSection");

const SOURCES: SchoolSource[] = [
  { key: "athletics", host: "Athletics", credit: "From the IU Indy athletics calendar", calendar_url: "https://iuindyjags.com/calendar.aspx" },
  { key: "iu-student-affairs", host: "Student Affairs", credit: "From the IU Indianapolis Student Affairs calendar", calendar_url: "https://events.iu.edu/studentaffairs-indianapolis/" },
];

/** Tonight's home game, 7:00 PM: the school #1 ("Up next"). */
const GAME: SchoolEvent = {
  id: "athletics:g1",
  source: "athletics",
  kind: "game",
  title: "IU Indy vs UT Martin",
  matchup: { home: "IU Indy", away: "UT Martin" },
  sport: "Men's basketball",
  promo: null,
  starts_at: iso(campus(19)),
  ends_at: iso(campus(21)),
  location: "James T. Morris Arena",
  host: "Athletics",
  url: "https://iuindyjags.com/calendar.aspx?id=g1",
  tickets_url: null,
  watch_url: null,
  featured: false,
};

/** A school event at 6:00 PM: the next school row. */
const TALK: SchoolEvent = {
  ...GAME,
  id: "iu:talk",
  source: "iu-student-affairs",
  kind: "event",
  title: "Evening talk",
  matchup: null,
  sport: null,
  starts_at: iso(campus(18)),
  ends_at: iso(campus(19)),
  location: "Campus Center",
  host: "Student Affairs",
  url: "https://events.iu.edu/event/talk",
};

function club(id: string, h: number): CampusEvent {
  return {
    id,
    org_id: "org-climb",
    creator_id: "u-1",
    title: `Club ${id}`,
    description: "",
    starts_at: iso(campus(h)),
    ends_at: iso(campus(h + 2)),
    location: "Rec Center",
    going_count: 0,
    interested_count: 0,
    viewer_status: null,
    is_creator: false,
    viewer_can_manage: false,
    org: { id: "org-climb", handle: "climbing", name: "Climbing Club", logo_url: null, verified: true },
    creator: null,
  } as CampusEvent;
}

const SCHOOL: SchoolEventsState = { status: "ready", on: true, events: [GAME, TALK], sources: SOURCES };
const CLUBS = [club("bouldering", 20), club("belay", 21)];

function render(over: Partial<TonightSectionProps>): string {
  const props: TonightSectionProps = {
    layout: "phone",
    school: SCHOOL,
    clubs: CLUBS,
    filter: "all",
    onPickClubEvent: () => {},
    ...over,
  };
  return renderToString(createElement(TonightSection, props));
}

const count = (html: string, re: RegExp) => html.match(new RegExp(re.source, "g"))?.length ?? 0;

test("compact, phone and desktop: one h2 'Tonight.', no 'Coming up', no hero, no day label, no credit", () => {
  for (const layout of ["phone", "desktop"] as const) {
    const html = render({ layout, variant: "compact" });
    assert.equal(count(html, /<h2 [^>]*class="tonight-ev-title"[^>]*>Tonight\.<\/h2>/), 1, `${layout}: one h2`);
    assert.equal(count(html, /<h2\b/), 1, `${layout}: no other h2`);
    assert.doesNotMatch(html, /<h3\b/, `${layout}: no h3`);
    assert.doesNotMatch(html, /tonight-coming-h/, `${layout}: no "Coming up"`);
    assert.doesNotMatch(html, /tonight-ev-hero|tonight-ev-card--hero/, `${layout}: no hero`);
    assert.doesNotMatch(html, /tonight-ev-day/, `${layout}: no day label`);
    assert.doesNotMatch(html, /tonight-ev-credit/, `${layout}: no credit line`);
    assert.match(html, /tonight-ev--compact/);
    // Every row is drawn: the game, the talk and both club events.
    assert.equal(count(html, /class="tonight-row tonight-ev-row vibe-press"/), 4, `${layout}: four rows`);
  }
});

test("compact: the school #1 is the first row, with its reason drawn and read first", () => {
  for (const layout of ["phone", "desktop"] as const) {
    const html = render({ layout, variant: "compact" });
    const rows = [...html.matchAll(/<(a|button) [^>]*class="tonight-row tonight-ev-row vibe-press"[^>]*>[\s\S]*?<\/\1>/g)].map((m) => m[0]);
    assert.equal(rows.length, 4);
    const first = rows[0];
    assert.match(first, /^<a /, `${layout}: #1 is the game's calendar link`);
    assert.match(first, /href="https:\/\/iuindyjags\.com\/calendar\.aspx\?id=g1"/);
    assert.match(first, /tonight-reason/, `${layout}: #1 carries its reason`);
    assert.match(first, /Up next/);
    assert.match(first, /aria-label="Up next: /, `${layout}: the label starts with the reason`);
    // Only #1 has a reason; then the other school row, then the club rows (buttons).
    for (const row of rows.slice(1)) assert.doesNotMatch(row, /tonight-reason/);
    assert.match(rows[1], /^<a [\s\S]*Evening talk/);
    assert.match(rows[2], /^<button [\s\S]*Club bouldering/);
    assert.match(rows[3], /^<button [\s\S]*Club belay/);
  }
});

test("full (the default) is unchanged: the hero and the 'Coming up' h3 after the block", () => {
  for (const [layout, hero] of [
    ["phone", /class="tonight-ev-card tonight-ev-card--hero"/],
    ["desktop", /class="tonight-ev-hero"/],
  ] as const) {
    for (const html of [render({ layout }), render({ layout, variant: "full" })]) {
      assert.equal(count(html, /<h3 class="tonight-coming-h">Coming up<\/h3>/), 1, `${layout}: one "Coming up"`);
      assert.match(html, hero, `${layout}: the hero`);
      assert.match(html, /<h3 [^>]*class="tonight-ev-title"[^>]*>Tonight<\/h3>/, `${layout}: the h3 title`);
      assert.match(html, /tonight-ev-day/, `${layout}: the day label`);
      assert.doesNotMatch(html, /<h2\b|tonight-ev--compact/, `${layout}: nothing from compact`);
    }
  }
  // The credit line stays desktop only.
  assert.match(render({ layout: "desktop" }), /tonight-ev-credit/);
  assert.doesNotMatch(render({ layout: "phone" }), /tonight-ev-credit/);
});
