/**
 * Render tests for the Events tab, direction E: "For you" | "All events"
 * (Dec 8 2026). Plan: handoffs/2026-12-08-events-for-you/PLAN.md §6, Wave 3
 * batch 3C. What this file locks:
 *   - the switch: its words, "· N", and the tablist ARIA;
 *   - the day strip: one pressed chip, and the chips' faces and spoken labels;
 *   - a folded school row: its spoken label, and a link only to https;
 *   - For you: the no-picks card only when the relations read answered, and
 *     the end button "All events · 12";
 *   - All events: the "Nothing on today, so here's Wed." line, and the chips
 *     staying above the empty state (so "School" on an empty week can get
 *     back to All);
 *   - a compact club row: the club's name over the title, the members-only chip;
 *   - a guard on events-tab.css (no raw colours, no motion, 44px targets);
 *   - two source pins in the files the phone and the desktop wire it into.
 *
 * Run with:
 *   node --test src/components/campus/events/events-tab.test.ts
 *
 * WHY THE LOAD HOOK: the same as tonight/school-card.test.ts. Node strips
 * types from .ts files but can't read JSX, so the .tsx files go through
 * TypeScript's own transpileModule (no type check, just the JSX), CSS
 * imports load as empty modules, and the request helper (which pulls in the
 * native bridge) is a stand-in. React boundaries and effects don't run in a
 * server render, so these tests read the first render's markup only.
 */

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { createElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import ts from "typescript";

import type { CampusEvent } from "@/app/campus/campus-home";
import type { SchoolEvent, SchoolSource } from "@/lib/school-events/types";

type NextResolve = (specifier: string, context?: unknown) => { url: string };
type NextLoad = (url: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: {
    resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown;
    load: (url: string, context: unknown, nextLoad: NextLoad) => unknown;
  }) => void;
};
if (typeof registerHooks !== "function") throw new Error("events-tab.test.ts needs Node >= 22.15 (module.registerHooks)");

const SRC_ROOT = new URL("../../../", import.meta.url);
const EMPTY = "data:text/javascript,export%20default%20%7B%7D%3B";
const REQUEST_STAND_IN = `data:text/javascript,${encodeURIComponent("export async function vibeRequest() { return { ok: false }; }")}`;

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

const { EventsViewSwitch } = await import("./EventsViewSwitch");
const { DayStrip } = await import("./DayStrip");
const { SchoolDayRow } = await import("./SchoolDayRow");
const { AllEventsView } = await import("./AllEventsView");
const { ForYouView } = await import("./ForYouView");
const { EventRowFace } = await import("./EventRowFace");
const { EVENTS_COPY } = await import("./events-copy");
const V = await import("./all-events-view");

// ── Helpers ───────────────────────────────────────────────────────────────

const html = (el: ReactNode) => renderToString(el as never);
/** The words a reader sees: tags and React's text markers out, entities back. */
function textOf(markup: string): string {
  return markup
    .replace(/<!-- -->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}
/** Attribute values come back HTML-escaped; compare against the escaped form. */
const attr = (s: string) => s.replace(/&/g, "&amp;").replace(/'/g, "&#x27;").replace(/"/g, "&quot;");
const count = (hay: string, needle: string | RegExp) =>
  typeof needle === "string" ? hay.split(needle).length - 1 : (hay.match(new RegExp(needle.source, "g")) ?? []).length;

// ── Fixtures (the NOW = 2026-11-07T21:00Z style of the model tests) ───────

const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();
// Sat Nov 7 2026 on campus (EST, UTC-5). NOW is 4:00 PM there.
const NOW = Date.parse("2026-11-07T21:00:00Z");
/** Campus wall time: `campus(17, 0, 3)` is Tue Nov 10, 5:00 PM. */
const campus = (h: number, m = 0, dayOffset = 0) =>
  Date.parse("2026-11-07T05:00:00Z") + dayOffset * 24 * HOUR + h * HOUR + m * 60_000;
const TUE = 3;
const WED = 4;

const SOURCE: SchoolSource = {
  key: "iu-student-affairs",
  host: "Student Affairs",
  credit: "From the IU Indianapolis Student Affairs calendar",
  calendar_url: "https://events.iu.edu/studentaffairs-indianapolis/",
} as SchoolSource;

function schoolEvent(id: string, start: number, over: Partial<SchoolEvent> = {}): SchoolEvent {
  return {
    id: `iu:${id}`,
    source: "iu-student-affairs",
    kind: "event",
    title: `Event ${id}`,
    matchup: null,
    sport: null,
    promo: null,
    starts_at: iso(start),
    ends_at: iso(start + HOUR),
    location: "Campus Center",
    host: "Student Affairs",
    url: `https://events.iu.edu/event/${id}`,
    tickets_url: null,
    watch_url: null,
    featured: false,
    ...over,
  } as SchoolEvent;
}

function club(id: string, start: number, over: Partial<CampusEvent> = {}): CampusEvent {
  return {
    id,
    org_id: "org-data",
    creator_id: "u-1",
    title: `Club ${id}`,
    description: "",
    starts_at: iso(start),
    ends_at: iso(start + 2 * HOUR),
    location: "Library",
    going_count: 0,
    interested_count: 0,
    viewer_status: null,
    is_creator: false,
    viewer_can_manage: false,
    org: { id: "org-data", handle: "datasci", name: "Data Science Club", logo_url: null, verified: true },
    creator: null,
    ...over,
  } as CampusEvent;
}

const build = (clubs: CampusEvent[], school: SchoolEvent[], filter: "all" | "school" | "clubs" = "all") =>
  V.buildAllEvents({ clubs, school, sources: [SOURCE], schoolOn: true, filter, now: NOW });

/** A renderClub that leaves a readable marker, so tests see what each row asked for. */
const markClub = (ev: CampusEvent, variant: "pick" | "slot", reason: string | null, time?: string) =>
  createElement("div", { "data-club": ev.id, "data-variant": variant, "data-reason": reason ?? "", "data-time": time ?? "" }, ev.title);
const noop = () => {};

// ── The switch ────────────────────────────────────────────────────────────

test("switch: the words, the · N, and the tablist ARIA (one tab picked, both control the view)", () => {
  const out = html(
    createElement(EventsViewSwitch, { value: "for-you", onChange: noop, allCount: 12, lastShort: "Sat 14", layout: "phone" }),
  );
  assert.match(out, /role="tablist"/);
  assert.match(out, new RegExp(`aria-label="${attr(EVENTS_COPY.switchLabel("Sat 14"))}"`));
  assert.equal(count(out, 'role="tab"'), 2);
  assert.equal(count(out, 'aria-selected="true"'), 1, "exactly one tab is picked");
  assert.equal(count(out, 'aria-selected="false"'), 1);
  assert.equal(count(out, 'aria-controls="events-view"'), 2, "both tabs name the one panel");
  // The picked tab is For you, and it alone is in the Tab order.
  assert.match(out, /id="events-tab-for-you" aria-selected="true"[^>]*tabindex="0"/);
  assert.match(out, /id="events-tab-all" aria-selected="false"[^>]*tabindex="-1"/);
  assert.equal(count(out, 'type="button"'), 2);
  assert.equal(textOf(out), "For you All events · 12");
  assert.match(out, /<span class="ev-switch-n"> · <!-- -->12<\/span>|<span class="ev-switch-n"> · 12<\/span>/);
  assert.match(out, /class="ev-switch ev--phone"/);
});

test("switch: N hides while it isn't known, and All events can be the picked tab", () => {
  const out = html(
    createElement(EventsViewSwitch, { value: "all", onChange: noop, allCount: null, lastShort: "Sat 14", layout: "desktop" }),
  );
  assert.doesNotMatch(out, /ev-switch-n/);
  assert.equal(textOf(out), "For you All events");
  assert.match(out, /id="events-tab-all" aria-selected="true"/);
  assert.match(out, /id="events-tab-for-you" aria-selected="false"/);
  assert.match(out, /ev--desktop/);
});

// ── The day strip ─────────────────────────────────────────────────────────

test("strip: one pressed chip, faces read 'Today · n on', spoken labels say the long day", () => {
  const model = build([club("c-tue", campus(19, 0, TUE)), club("c-wed", campus(18, 0, WED))], []);
  const tue = model.days[TUE];
  const out = html(createElement(DayStrip, { days: model.days, selected: tue.key, onSelect: noop }));
  assert.match(out, /role="group"/);
  assert.match(out, /vibe-no-scrollbar/);
  assert.equal(count(out, "<button"), model.days.length);
  assert.equal(count(out, 'type="button"'), model.days.length);
  assert.equal(count(out, 'aria-pressed="true"'), 1, "exactly one chip is pressed");
  assert.match(out, new RegExp(`aria-pressed="true" aria-label="${attr(EVENTS_COPY.stripDaySpoken(tue.short, tue.long, 1))}"`));
  // Every chip's face and label come from the model's own count, and every
  // spoken label starts with the chip's visible face (WCAG 2.5.3, label in name).
  for (const day of model.days) {
    const spoken = EVENTS_COPY.stripDaySpoken(day.short, day.long, day.count);
    assert.ok(out.includes(`aria-label="${attr(spoken)}"`), `label for ${day.key}`);
    assert.ok(spoken.startsWith(EVENTS_COPY.stripDay(day.short, day.count)), `"${spoken}" starts with its face`);
  }
  // The long date rides after the face; today never says "Today" twice; Later is just its face.
  assert.equal(EVENTS_COPY.stripDaySpoken("Wed 9", "Wednesday, Dec 9", 12), "Wed 9 · 12 on, Wednesday, Dec 9");
  assert.equal(EVENTS_COPY.stripDaySpoken("Today", "Today, Tuesday, Dec 8", 4), "Today · 4 on, Tuesday, Dec 8");
  assert.equal(EVENTS_COPY.stripDaySpoken("Later", "Later", 3), "Later · 3 on");
  assert.ok(textOf(out).startsWith("Today · 0 on Sun 8 · 0 on"), textOf(out));
  assert.ok(textOf(out).includes("Tue 10 · 1 on"));
  // An empty day is muted, never disabled: still a button you can tap.
  assert.doesNotMatch(out, /disabled/);
  assert.equal(count(out, 'data-empty="true"'), model.days.filter((d) => d.count === 0).length);
});

// ── A folded school row ───────────────────────────────────────────────────

const pilates = (over: Partial<SchoolEvent> = {}) =>
  [
    schoolEvent("p1", campus(10, 30, TUE), { title: "Mat Pilates", ...over }),
    schoolEvent("p2", campus(12, 0, TUE), { title: "Mat Pilates", ...over }),
    schoolEvent("p3", campus(19, 0, TUE), { title: "Mat Pilates", ...over }),
  ];

test("school row: three Pilates fold into one linked row whose label says every time", () => {
  const model = build([], pilates());
  const tue = model.days[TUE];
  const rows = model.rows[tue.key] ?? [];
  assert.equal(rows.length, 1);
  const row = rows[0];
  assert.equal(row.kind, "school");
  if (row.kind !== "school") return;
  const out = html(createElement(SchoolDayRow, { row, day: tue, now: NOW }));
  assert.match(out, /<a href="https:\/\/events\.iu\.edu\/event\/p1" target="_blank" rel="noopener noreferrer"/);
  const spoken = "Mat Pilates, 3 times Tue: 10:30 AM, 12:00 PM and 7:00 PM, Campus Center. Opens its calendar page in a new tab.";
  assert.equal(row.spoken, spoken);
  assert.ok(out.includes(`aria-label="${attr(spoken)}"`), out);
  assert.ok(textOf(out).includes("3 times Tue · Campus Center"), textOf(out));
  assert.doesNotMatch(textOf(out), /today/i, "never 'today' on another day");
  assert.equal(count(out, "ev-school-times"), 1);
});

test("school row: no https page and no https calendar → plain text, never a link", () => {
  for (const url of ["http://events.iu.edu/event/p1", "javascript:alert(1)", null]) {
    const source = { ...SOURCE, calendar_url: "http://events.iu.edu/" } as SchoolSource;
    const model = V.buildAllEvents({
      clubs: [],
      school: pilates({ url } as Partial<SchoolEvent>),
      sources: [source],
      schoolOn: true,
      filter: "all",
      now: NOW,
    });
    const tue = model.days[TUE];
    const row = (model.rows[tue.key] ?? [])[0];
    assert.ok(row && row.kind === "school");
    if (row.kind !== "school") continue;
    const out = html(createElement(SchoolDayRow, { row, day: tue, now: NOW }));
    assert.doesNotMatch(out, /<a\b/, `no link for ${String(url)}`);
    assert.doesNotMatch(out, /href=/);
    assert.doesNotMatch(row.spoken, /Opens its calendar page/, "the label doesn't promise a page");
    assert.ok(textOf(out).includes("Mat Pilates"));
  }
});

// ── For you ───────────────────────────────────────────────────────────────

const forYou = (over: Record<string, unknown> = {}) =>
  html(
    createElement(ForYouView, {
      picks: { yours: [], more: [] },
      picksKnown: true,
      tonight: null,
      allCount: 12,
      onSeeAll: noop,
      onFindClubs: noop,
      renderClub: markClub,
      layout: "phone",
      ...over,
    } as never),
  );

test("For you: no picks and the read answered → the no-picks card, then 'All events · 12'", () => {
  const out = forYou();
  const words = textOf(out);
  assert.ok(words.includes(EVENTS_COPY.yourClubs), words);
  assert.ok(words.includes(EVENTS_COPY.noPicks), words);
  assert.match(out, /<button type="button" class="ev-nopicks-btn[^"]*"[^>]*>Find clubs<\/button>/);
  assert.equal(count(out, "ev-nopicks-btn"), 1, "the one coral button");
  // The end: "That's all for you." and the outline button to All events.
  assert.ok(words.includes("That's all for you."), words);
  assert.match(out, /<button type="button" class="ev-end-btn[^"]*" aria-label="All events · 12"/);
  assert.ok(words.endsWith("All events · 12 →"), words);
  // "More from clubs." hides when it's empty.
  assert.ok(!words.includes(EVENTS_COPY.moreFromClubs), words);
});

test("For you: a failed relations read (picksKnown false) shows no no-picks card and no Your clubs shelf", () => {
  const stranger = club("c-more", campus(19, 0, TUE));
  const out = forYou({ picksKnown: false, picks: { yours: [], more: [{ ev: stranger, reason: null }] } });
  assert.doesNotMatch(out, /ev-nopicks/);
  assert.ok(!textOf(out).includes(EVENTS_COPY.noPicks));
  assert.ok(!textOf(out).includes(EVENTS_COPY.yourClubs));
  // Every club event is still there, under More from clubs, with no reason.
  assert.ok(textOf(out).includes(EVENTS_COPY.moreFromClubs));
  assert.match(out, /data-club="c-more" data-variant="pick" data-reason=""/);
});

test("For you: picks get the pick row and their honest reason; the Tonight slot sits between the shelves", () => {
  const mine = club("c-mine", campus(20, 0, WED));
  const followed = club("c-follow", campus(18, 0, TUE), {
    org_id: "org-climb",
    org: { id: "org-climb", handle: "climbing", name: "Climbing Club", logo_url: null, verified: true },
  } as Partial<CampusEvent>);
  const other = club("c-other", campus(17, 0, TUE));
  const out = forYou({
    picks: {
      yours: [
        { ev: mine, reason: "member" },
        { ev: followed, reason: "follow" },
      ],
      more: [{ ev: other, reason: null }],
    },
    tonight: createElement("section", { "data-tonight": "" }, "TONIGHT-SLOT"),
  });
  assert.match(out, /data-club="c-mine" data-variant="pick" data-reason="Your club"/);
  assert.match(out, /data-club="c-follow" data-variant="pick" data-reason="You follow Climbing Club"/);
  assert.doesNotMatch(out, /ev-nopicks/);
  const at = (s: string) => out.indexOf(s);
  assert.ok(at("c-mine") < at("c-follow"), "members first, as handed in");
  assert.ok(at("c-follow") < at("TONIGHT-SLOT") && at("TONIGHT-SLOT") < at("c-other"), "Your clubs, Tonight, More from clubs");
  assert.ok(at("c-other") < at("ev-end"), "the end line is last");
  assert.equal(count(out, /<h2\b/), 2, "two shelf h2s (Tonight brings its own)");
});

// ── All events ────────────────────────────────────────────────────────────

const allEvents = (model: ReturnType<typeof build>, over: Record<string, unknown> = {}) =>
  html(
    createElement(AllEventsView, {
      model,
      selected: model.days[0].key,
      onSelect: noop,
      moved: false,
      filter: "all",
      onFilter: noop,
      showChips: true,
      renderClub: markClub,
      layout: "phone",
      emptyNode: createElement("p", { "data-empty-node": "" }, "EMPTY-NODE"),
      ...over,
    } as never),
  );

test("All events: an empty today moves on — 'Nothing on today, so here's Wed.' over Wednesday's line", () => {
  const model = build([club("c-wed", campus(18, 0, WED))], []);
  const wed = model.days[WED];
  assert.deepEqual(V.openingDay(model, model.days[0].key), { key: wed.key, moved: true });
  const out = allEvents(model, { selected: wed.key, moved: true });
  const words = textOf(out);
  assert.ok(words.includes("Nothing on today, so here's Wed."), words);
  assert.ok(words.includes(`${EVENTS_COPY.dayLine(wed.dateLabel, 1)}`), words);
  assert.match(out, /<h2 class="ev-day-h">Wednesday\.<\/h2>/);
  // The club row is the caller's, in its slot shape with the time column's word.
  assert.match(out, /data-club="c-wed" data-variant="slot" data-reason="" data-time="6:00 PM"/);
  assert.match(out, /class="ev-strip/);
  // Not moved: the line is only the date and the count.
  const plain = textOf(allEvents(model, { selected: wed.key, moved: false }));
  assert.ok(!plain.includes("Nothing on today"), plain);
});

test("All events: nothing at all under 'School' still keeps the chips, above the empty node", () => {
  const model = build([club("c-tue", campus(19, 0, TUE))], [], "school");
  assert.equal(model.total, 0);
  const out = allEvents(model, { filter: "school", showChips: true });
  assert.match(out, /class="tonight-chips"/);
  assert.ok(out.indexOf("tonight-chips") < out.indexOf("EMPTY-NODE"), "chips first, then the empty state");
  assert.equal(count(out, 'aria-pressed="true"'), 1, "School is the pressed chip");
  assert.match(out, /aria-pressed="true"[^>]*>School<\/button>/);
  assert.ok(textOf(out).includes("All") && textOf(out).includes("From clubs"), "the way back to All is there");
  assert.doesNotMatch(out, /ev-strip/, "no strip over an empty week");
  // School switched off: no chips at all, only the empty node.
  const off = allEvents(model, { filter: "all", showChips: false });
  assert.doesNotMatch(off, /tonight-chips/);
  assert.ok(off.includes("EMPTY-NODE"));
});

// ── A compact club row ────────────────────────────────────────────────────

const rowFace = (over: Record<string, unknown> = {}) =>
  html(
    createElement(EventRowFace, {
      variant: "pick",
      thumb: createElement("span", { "data-thumb": "" }),
      club: "Data Science Club",
      title: "Late-night study hall + cocoa",
      when: "Tomorrow · 8 to 10 PM",
      place: "Library",
      reason: "Your club",
      goingLine: null,
      membersOnly: false,
      rsvp: createElement("button", { type: "button", "data-rsvp": "" }, "Going"),
      checkin: null,
      awayNote: null,
      onOpen: noop,
      spoken: "Late-night study hall + cocoa, Data Science Club",
      ...over,
    } as never),
  );

test("row: the club's name sits over the title; members-only shows its chip only when it is", () => {
  const out = rowFace({ membersOnly: true });
  assert.match(out, /<div class="ev-row-club">Data Science Club<\/div>/);
  assert.ok(out.indexOf("ev-row-club") < out.indexOf("ev-row-title"), "club over title");
  assert.match(out, /data-face-title=""[^>]*class="ev-row-title"><button type="button">Late-night study hall \+ cocoa<\/button>/);
  assert.ok(textOf(out).includes("Members only"), textOf(out));
  assert.match(out, /<p class="ev-row-why">Your club<\/p>/);
  assert.match(out, /class="ev-row ev-row--pick"/);
  assert.match(out, /class="ev-row-rsvp"><button type="button" data-rsvp="">Going<\/button>/);
  const open = rowFace({ membersOnly: false });
  assert.ok(!textOf(open).includes("Members only"), "never a chip on a public event");
  // The slot: the time column first, the place alone on the meta line.
  const slot = rowFace({ variant: "slot", time: "8:00 PM", reason: null });
  assert.match(slot, /class="ev-row ev-row--slot"[^>]*><span class="ev-row-time">8:00 PM<\/span>/);
  assert.match(slot, /<p class="ev-row-meta">Library<\/p>/);
  assert.doesNotMatch(slot, /ev-row-why/);
});

test("row: an officer's check-in gets its own cell on a slot row, and stays in the text on a pick", () => {
  const checkin = createElement("button", { type: "button", "data-checkin": "" }, "Show check-in");
  // The slot: after the RSVP cell, a direct child of the row (the CSS spans it
  // under the text and RSVP columns, so the pill isn't squeezed at 375px).
  const slot = rowFace({ variant: "slot", time: "8:00 PM", reason: null, checkin });
  assert.equal(count(slot, "data-checkin"), 1);
  assert.match(slot, /class="ev-row-rsvp"><button type="button" data-rsvp="">Going<\/button><\/div><div class="ev-row-checkin"><button type="button" data-checkin="">/);
  // The pick: inside the text column, under the lines, before the RSVP cell.
  const pick = rowFace({ checkin });
  assert.equal(count(pick, "data-checkin"), 1);
  assert.doesNotMatch(pick, /ev-row-checkin/);
  assert.ok(pick.indexOf("data-checkin") > pick.indexOf("ev-row-text"), "inside the text");
  assert.ok(pick.indexOf("data-checkin") < pick.indexOf("ev-row-rsvp"), "before the RSVP cell");
  // No check-in, no empty cell.
  assert.doesNotMatch(rowFace({ variant: "slot", time: "8:00 PM", reason: null }), /ev-row-checkin/);
});

// ── The CSS guard (events-tab.css) ────────────────────────────────────────

/** The stylesheet with its comments out, so a word in a comment never trips a rule. */
const CSS = readFileSync(new URL("./events-tab.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** The body of the rule whose selector list is exactly `selector` (at the start of a line). */
function ruleBody(selector: string): string {
  const at = CSS.search(new RegExp(`(^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\{`));
  assert.notEqual(at, -1, `no rule for ${selector}`);
  return CSS.slice(at, CSS.indexOf("}", at));
}

test("CSS: colours are tokens or rgba(var(--scrim-rgb), α) only — no hex, no raw rgb/hsl", () => {
  assert.doesNotMatch(CSS, /#[0-9a-fA-F]{3,8}\b/, "no hex colour");
  const raw = CSS.match(/\b(rgba?|hsla?)\(\s*(?!var\()/g);
  assert.equal(raw, null, `every rgba( starts with var(: ${String(raw)}`);
  // And the rgba()s that are there all read the scrim token.
  for (const m of CSS.match(/rgba\([^;]*/g) ?? []) assert.match(m, /^rgba\(var\(--scrim-rgb\),/);
});

test("CSS: no motion of its own (presses move only through .vibe-press / .vibe-toggle)", () => {
  assert.doesNotMatch(CSS, /(^|[\s;{])(transition|animation)(-[a-z-]+)?\s*:/m, "no transition or animation");
  assert.doesNotMatch(CSS, /@keyframes/);
});

test("CSS: the switch's tabs and the strip's chips are 44px tap targets; the strip stays ≤ 52px", () => {
  assert.match(ruleBody(".ev-switch-tab"), /min-height:\s*44px;/);
  assert.match(ruleBody(".ev-strip-chip"), /min-height:\s*44px;/);
  assert.match(ruleBody(".ev-strip"), /max-height:\s*52px;/);
});

test("CSS: a slot row's check-in spans the text and RSVP columns (phone and computer share the 4-column slot)", () => {
  const body = ruleBody(".ev-row--slot > .ev-row-checkin");
  assert.match(body, /grid-column:\s*3 \/ -1;/);
  assert.match(body, /min-width:\s*0;/);
  assert.match(ruleBody(".ev-row--slot"), /grid-template-columns:\s*64px 40px minmax\(0, 1fr\) auto;/);
  assert.match(ruleBody(".ev--desktop .ev-row--slot"), /grid-template-columns:\s*64px 52px minmax\(0, 1fr\) auto;/);
});

test("CSS: every class the plan names (§4d) has a rule", () => {
  const names = [
    "ev-switch", "ev-switch-tab", "ev-switch-n",
    "ev-strip", "ev-strip-chip", "ev-strip-pill",
    "ev-day-head", "ev-day-h", "ev-day-line", "ev-list", "ev-later-h",
    "ev-row", "ev-row--pick", "ev-row--slot", "ev-row-time", "ev-row-thumb", "ev-row-text", "ev-row-club",
    "ev-row-title", "ev-row-meta", "ev-row-why", "ev-row-rsvp",
    "ev-school", "ev-school-times",
    "ev-shelf-h", "ev-nopicks", "ev-nopicks-btn", "ev-end", "ev-end-btn", "ev-empty-day",
    "ev--phone", "ev--desktop",
  ];
  for (const name of names) assert.match(CSS, new RegExp(`\\.${name}(?![\\w-])`), `.${name} has a rule`);
});

// ── Source pins (the phone and the desktop wiring) ────────────────────────

const source = (path: string) =>
  readFileSync(new URL(path, SRC_ROOT), "utf8");
/** Comments out (line and block), so a mention in a comment isn't a call. */
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

test("pin: the phone still reads the Your clubs row exactly as before", () => {
  assert.ok(
    source("components/mobile/CampusMobile.tsx").includes("const yourClubs = useYourClubs();"),
    "CampusMobile keeps `const yourClubs = useYourClubs();` (your-clubs-row.test.ts pins it too)",
  );
});

test("pin: the desktop EventsTabBody calls onHighlightDone from one place only", () => {
  const file = source("app/campus/campus-home.tsx");
  const start = file.indexOf("function EventsTabBody(");
  assert.notEqual(start, -1, "EventsTabBody exists");
  // Its body runs to the next top-level declaration.
  const rest = file.slice(start + 1);
  const next = rest.search(/\n(export )?(async )?(function|const|let|class|type|interface) /);
  const body = code(next === -1 ? rest : rest.slice(0, next));
  const calls = body.match(/\bonHighlightDone(\?\.)?\(/g) ?? [];
  assert.equal(calls.length, 1, `one call site, found ${calls.length}`);
});
