/**
 * Render tests for the Clubs tab UI, direction D (Dec 8 2026). What this
 * file locks:
 *   - the switch: its words, "· N", the tablist ARIA, and that it draws the
 *     Events switch's own classes;
 *   - For you: walk-ins stay a skeleton until the clock and relations are
 *     known; a meeting row says "Weekly meeting", the day in gold, and only
 *     Follow; event rows come from the host; "N more this week" with
 *     aria-expanded; the end button "All clubs · N →";
 *   - the default view: All clubs when there is nothing for you;
 *   - All clubs: letter headings, the meta line, ONE slot on the phone and
 *     Follow + Join on the computer, the end line, the empty lines;
 *   - invites: Accept invite and Decline;
 *   - the row-standing helpers carried over from the old phone pane;
 *   - no banned word on screen; a guard on clubs-tab.css.
 *
 * Run with:
 *   node --test src/components/campus/clubs/clubs-tab.test.ts
 *
 * The load hook is events/events-tab.test.ts's: .tsx goes through
 * TypeScript's transpileModule, CSS loads empty, the request helper is a
 * stand-in. Effects don't run in a server render: first-render markup only.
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

type NextResolve = (specifier: string, context?: unknown) => { url: string };
type NextLoad = (url: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: {
    resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown;
    load: (url: string, context: unknown, nextLoad: NextLoad) => unknown;
  }) => void;
};
if (typeof registerHooks !== "function") throw new Error("clubs-tab.test.ts needs Node >= 22.15 (module.registerHooks)");

const SRC_ROOT = new URL("../../../", import.meta.url);
const EMPTY = "data:text/javascript,export%20default%20%7B%7D%3B";
const REQUEST_STAND_IN = `data:text/javascript,${encodeURIComponent("export async function vibeRequest() { return { ok: false }; }")}`;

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
    if (specifier === "next/link") return nextResolve("next/link.js", context);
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

const { ClubsTab } = await import("./ClubsTab");
const { ClubsViewSwitch } = await import("./ClubsViewSwitch");
const { AllClubs } = await import("./AllClubs");
const { YourClubsAsideHeading, yourClubsAsideFoot } = await import("./ForYouClubs");
const { CLUBS_COPY } = await import("./clubs-copy");
const A = await import("./all-clubs");
type ClubListRow = import("./types").ClubListRow;
type ClubInviteRow = import("./types").ClubInviteRow;
type ClubRelations = import("./types").ClubRelations;
type ClubsTabProps = import("./ClubsTab").ClubsTabProps;
type AllClubsProps = import("./AllClubs").AllClubsProps;

// ── Helpers ───────────────────────────────────────────────────────────────

const html = (el: ReactNode) => renderToString(el as never);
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
const count = (hay: string, needle: string) => hay.split(needle).length - 1;

// ── Fixtures: Tue Dec 8 2026, 7:40 PM on campus (EST, UTC-5) ──────────────

const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();
const NOW = Date.parse("2026-12-09T00:40:00Z");

type Club = { id: string; name: string };
const C = (id: string, name: string): Club => ({ id: `org-${id}`, name });

function club(c: Club, over: Partial<ClubListRow> = {}): ClubListRow {
  return {
    id: c.id,
    handle: c.id.slice(4),
    name: c.name,
    logo_url: null,
    member_count: null,
    join_policy: "open",
    audience: "both",
    role: null,
    join_state: "can_join",
    join_reason: null,
    pending_invite: null,
    org_follow_state: "not_following",
    meeting_time: "",
    meeting_day: null,
    meeting_start_min: null,
    meeting_place: "",
    ...over,
  };
}

function ev(id: string, c: Club, startMs: number): CampusEvent {
  return {
    id,
    org_id: c.id,
    creator_id: "u-1",
    title: `Event ${id}`,
    description: "",
    starts_at: iso(startMs),
    ends_at: iso(startMs + 2 * HOUR),
    location: "Campus Center",
    going_count: 0,
    interested_count: 0,
    viewer_status: null,
    is_creator: false,
    viewer_can_manage: false,
    org: { id: c.id, handle: c.id.slice(4), name: c.name, logo_url: null, verified: true },
    creator: null,
  } as CampusEvent;
}

const READY: ClubRelations = { status: "ready", memberIds: new Set(), followIds: new Set() };
const LOADING: ClubRelations = { status: "loading", memberIds: new Set(), followIds: new Set() };

function tab(over: Partial<ClubsTabProps> = {}): string {
  const props: ClubsTabProps = {
    layout: "phone",
    campusLabel: "Indianapolis",
    isHome: true,
    directory: [],
    following: [],
    invites: [],
    errors: {},
    onRetry: () => {},
    onClubChange: () => {},
    events: [],
    relations: READY,
    now: NOW,
    renderWalkInEvent: (e) => createElement("div", { "data-host-event": e.id }, e.title),
    onStartClub: () => {},
    search: { q: "", setQ: () => {}, results: null, loading: false },
    ...over,
  };
  return html(createElement(ClubsTab, props));
}

function all(over: Partial<AllClubsProps> = {}): string {
  const props: AllClubsProps = {
    layout: "phone",
    isHome: true,
    campusLabel: "Indianapolis",
    directory: [],
    directoryFailure: null,
    search: { q: "", setQ: () => {}, results: null, loading: false },
    chip: "all",
    onChip: () => {},
    onThisWeek: new Set(),
    rowRelation: (r) => A.clubRelationFor(r),
    onRowChange: () => {},
    onStartClub: () => {},
    onRetry: () => {},
    ...over,
  };
  return html(createElement(AllClubs, props));
}

const CHESS = C("chess", "Chess Club");
const CLIMB = C("climb", "Climbing Club");
const BIO = C("bio", "Biology Club");
// Thursday Dec 10, 7 PM, in the Lantern Room: inside the window.
const MEETS_THU = { meeting_day: 4, meeting_start_min: 19 * 60, meeting_place: "the Lantern Room" };

// ── The switch ────────────────────────────────────────────────────────────

test("switch: For you | All clubs · 20, a tablist on the Events switch's classes", () => {
  const out = html(createElement(ClubsViewSwitch, { value: "for-you", onChange: () => {}, allCount: 20, layout: "phone" }));
  assert.equal(textOf(out), "For you All clubs · 20");
  assert.match(out, /role="tablist"/);
  assert.match(out, /class="ev-switch ev--phone cl-switch"/);
  assert.equal(count(out, 'role="tab"'), 2);
  assert.match(out, /id="clubs-tab-for-you"[^>]*aria-selected="true"[^>]*tabindex="0"/);
  assert.match(out, /id="clubs-tab-all"[^>]*aria-selected="false"[^>]*tabindex="-1"/);
  assert.equal(count(out, 'aria-controls="clubs-view"'), 2);
  const loading = html(createElement(ClubsViewSwitch, { value: "all", onChange: () => {}, allCount: null, layout: "desktop" }));
  assert.equal(textOf(loading), "For you All clubs");
});

// ── For you ───────────────────────────────────────────────────────────────

test("for you: walk-ins are a still skeleton until the clock and the relations are known", () => {
  const meet = club(CLIMB, MEETS_THU);
  for (const over of [{ now: 0 }, { relations: LOADING }, { events: null }] as Partial<ClubsTabProps>[]) {
    const out = tab({ directory: [meet], following: [club(CHESS, { role: "member", join_state: "member" })], ...over });
    assert.match(out, /Walk in this week\./);
    assert.doesNotMatch(out, /Weekly meeting/, "no rows while anything is unknown");
    assert.match(out, /class="cl-skel"/);
  }
});

test("for you: a meeting row (gold day, Follow only) and the host's event row, soonest first", () => {
  const out = tab({
    directory: [club(CLIMB, MEETS_THU), club(BIO)],
    following: [club(CHESS, { role: "member", join_state: "member" })],
    events: [ev("e1", BIO, Date.parse("2026-12-09T23:00:00Z"))],
  });
  const text = textOf(out);
  assert.match(text, /Walk in this week\. 2 by Mon 14 Anyone can come\. From clubs you don't follow\./);
  assert.ok(out.indexOf('data-host-event="e1"') < out.indexOf("Weekly meeting"), "Wed's event before Thu's meeting");
  assert.match(out, /<span class="cl-row-day">Thu 10<\/span> · 7 PM · the Lantern Room/);
  const meeting = out.slice(out.indexOf('data-walk-in="meeting"'));
  assert.match(textOf(meeting.slice(0, meeting.indexOf("</article>"))), /Follow$/);
  assert.doesNotMatch(meeting.slice(0, meeting.indexOf("</article>")), /Going|Join/);
  // The tiles: the member club, then Start a club; the end button.
  assert.match(text, /Your clubs\. 1 CC Chess Club Start a club/);
  assert.match(out, /href="\/orgs\/chess"/);
  assert.match(text, /That's your week\. All clubs · 2 →/);
});

test("for you: the first 5 walk-ins, then '{N} more this week' with aria-expanded", () => {
  const clubs = Array.from({ length: 7 }, (_, i) => club(C(`c${i}`, `Club ${i}`), MEETS_THU));
  const out = tab({ directory: clubs, following: [club(CHESS, { role: "member", join_state: "member" })] });
  assert.equal(count(out, "Weekly meeting"), 5);
  assert.match(out, /aria-expanded="false"[^>]*>2 more this week/);
});

test("for you: nothing to walk into says so, with the window's end", () => {
  const out = tab({ directory: [club(CLIMB)], following: [club(CHESS, { org_follow_state: "following", join_state: "can_join" })] });
  assert.match(textOf(out), /Nothing to walk into by Mon 14 yet\./);
});

test("for you: invites show Accept invite and Decline, with the invite line", () => {
  const invite: ClubInviteRow = {
    id: "inv-1",
    created_at: iso(NOW - HOUR),
    expires_at: "2026-12-20T17:00:00Z",
    org: { id: CLIMB.id, handle: "climb", name: CLIMB.name, logo_url: null, verified: true, audience: "both" },
    invited_by: { name: "Jordan" },
  };
  const out = tab({ invites: [invite], directory: [club(CLIMB)] });
  const text = textOf(out);
  assert.match(text, /You're invited\. CC Climbing Club Invited by Jordan · Expires Dec 20/);
  assert.match(text, /Accept invite Decline/);
});

test("default view: All clubs when there are no invites, no clubs and no walk-ins", () => {
  const out = tab({ directory: [club(CLIMB)], following: [], invites: [] });
  assert.match(out, /id="clubs-tab-all"[^>]*aria-selected="true"/);
  assert.match(out, /Search 1 club"/);
  // Not decided while the following list is still loading: For you shows.
  const early = tab({ directory: [club(CLIMB)], following: null, invites: [] });
  assert.match(early, /id="clubs-tab-for-you"[^>]*aria-selected="true"/);
});

test("phone with no clubs: the one line and the Start a club tile; visiting hides the tile", () => {
  const out = tab({ directory: [club(CLIMB, MEETS_THU)], following: [] });
  assert.match(textOf(out), /Your clubs\. Join or follow a club and it sits here\. Start a club/);
  const away = tab({ directory: [club(CLIMB, MEETS_THU)], following: [], isHome: false });
  assert.doesNotMatch(away, /Start a club/);
});

test("desktop: the host's Your clubs panel in a side card, with this tab's head and Start a club at its foot", () => {
  const out = tab({
    layout: "desktop",
    directory: [club(CLIMB, MEETS_THU)],
    yourClubsPanel: createElement("div", { "data-panel": "yes" }, "Panel"),
  });
  assert.match(out, /class="cl-desk cl--desktop"/);
  // The card is the host's panel alone: Start a club goes inside it (its foot).
  assert.match(out, /<aside class="cl-aside cl--desktop"[^>]*><div data-panel="yes">Panel<\/div><\/aside>/);
  assert.doesNotMatch(out, /class="cl-tiles"/, "no phone tiles beside the panel");
  // The head the host hands the panel: "Your clubs." and the count once known.
  assert.equal(textOf(html(createElement(YourClubsAsideHeading, { count: 3 }))), "Your clubs. 3");
  assert.equal(textOf(html(createElement(YourClubsAsideHeading, { count: null }))), "Your clubs.");
  // The foot: Start a club at home, nothing at all while visiting.
  assert.match(html(yourClubsAsideFoot(true, () => {})), /class="cl-start-row[^"]*"[^>]*>.*Start a club/);
  assert.equal(yourClubsAsideFoot(false, () => {}), null);
});

// ── All clubs ─────────────────────────────────────────────────────────────

const DIR = [
  club(CLIMB, { member_count: 9 }),
  club(BIO, { ...MEETS_THU, member_count: 34 }),
  club(C("dance", "Dance Marathon"), { join_policy: "request", join_state: "can_request", member_count: 140 }),
  club(C("eng", "Engineering Council"), { join_policy: "invite", join_state: "invite_only", audience: "purdue" }),
  club(CHESS, { role: "member", join_state: "member", org_follow_state: "following" }),
  club(C("canal", "Canal Run Club"), { org_follow_state: "following" }),
];

test("all clubs: search, chips, letter headings A to Z, one meta line per row", () => {
  const out = all({ directory: DIR });
  const text = textOf(out);
  assert.match(out, /placeholder="Search 6 clubs"/);
  assert.match(text, /All On this week Open to join/);
  const chips = out.slice(out.indexOf('role="group"'), out.indexOf("</div>", out.indexOf('role="group"')));
  assert.equal(count(chips, 'aria-pressed="true"'), 1);
  const letters = [...out.matchAll(/class="cl-letter"[^>]*>([^<]+)</g)].map((m) => m[1]);
  assert.deepEqual(letters, ["B", "C", "D", "E"]);
  assert.match(text, /Biology Club Meets Thu 7 PM · 34 members/);
  assert.match(text, /Climbing Club Open to join · 9 members/);
  assert.match(text, /Dance Marathon By request · 140 members/);
  assert.match(text, /Engineering Council Invite only · Purdue only/);
  assert.match(text, /That's all 6 clubs at Indianapolis\. Don't see yours\? Start a club/);
  assert.doesNotMatch(out, /cl-index/, "no letter index at 6 clubs");
});

test("all clubs, phone: ONE slot per row (no Join, Request or Accept on the list)", () => {
  const text = textOf(all({ directory: DIR }));
  assert.match(text, /Biology Club Meets Thu 7 PM · 34 members Follow/);
  assert.match(text, /Canal Run Club Open to join Following ✓/);
  assert.match(text, /Chess Club Open to join Joined ✓/);
  assert.match(text, /Dance Marathon By request · 140 members Follow/);
  assert.doesNotMatch(text, /\bJoin\b(?! ✓)|Request\b/);
  const requested = textOf(all({ directory: [club(BIO, { join_policy: "request", join_state: "requested", org_follow_state: "following" })] }));
  assert.match(requested, /Biology Club By request Requested/);
});

test("all clubs, computer: Follow plus a quiet Join or Request, the join note once", () => {
  const out = all({ directory: DIR, layout: "desktop" });
  const text = textOf(out);
  assert.match(text, /Biology Club Meets Thu 7 PM · 34 members Follow Join/);
  assert.match(text, /Canal Run Club Open to join Following ✓ Join/);
  assert.match(text, /Dance Marathon By request · 140 members Follow Request/);
  assert.match(text, /Engineering Council Invite only · Purdue only Follow (?!Join)/);
  assert.match(text, /Chess Club Open to join Joined ✓ (?!Join)/);
  assert.equal(count(out, CLUBS_COPY.joinAlsoFollows), 1);
  assert.equal(count(textOf(all({ directory: DIR })), CLUBS_COPY.joinAlsoFollows), 0, "not on the phone");
});

test("all clubs: a row's name links to the club page; visiting hides Start a club", () => {
  const out = all({ directory: DIR, isHome: false });
  assert.match(out, /<a class="cl-row-link" href="\/orgs\/bio">Biology Club<\/a>/);
  assert.doesNotMatch(out, /Start a club/);
});

test("all clubs: the letter index only past 30 clubs, letters with none disabled", () => {
  const many = Array.from({ length: 31 }, (_, i) => club(C(`m${i}`, `Math Circle ${i}`)));
  const out = all({ directory: many });
  assert.match(out, /aria-label="Jump to a letter"/);
  assert.match(out, /<button type="button" class="cl-index-btn">M<\/button>/);
  assert.match(out, /<button type="button" class="cl-index-btn" disabled="">A<\/button>/);
});

test("all clubs: the empty lines", () => {
  assert.match(textOf(all({ directory: DIR, search: { q: "zz", setQ: () => {}, results: [], loading: false } })), /No clubs match “zz”\./);
  assert.match(textOf(all({ directory: [club(CLIMB)], chip: "week" })), /No clubs on this week yet\./);
  assert.match(textOf(all({ directory: [club(C("x", "X"), { join_policy: "invite" })], chip: "open" })), /No open clubs here yet\./);
  assert.match(textOf(all({ directory: [] })), /^No clubs here yet\. Start a club$/);
  assert.match(all({ directory: null }), /class="cl-skel"/);
  assert.match(textOf(all({ directory: null, directoryFailure: { message: "Couldn't load clubs." } })), /Couldn't load clubs\. Retry/);
});

test("all clubs: a search answer replaces the list; while it loads, a skeleton", () => {
  const found = textOf(all({ directory: DIR, search: { q: "bio", setQ: () => {}, results: [club(BIO)], loading: false } }));
  assert.match(found, /Biology Club/);
  assert.doesNotMatch(found, /Climbing Club|That's all/);
  assert.match(all({ directory: DIR, search: { q: "bio", setQ: () => {}, results: null, loading: true } }), /class="cl-skel"/);
});

// ── Row standing (carried over from the old phone pane) ───────────────────

test("clubRelationFor: a member always follows; a tap here wins over the row", () => {
  const r = A.clubRelationFor(club(CHESS, { role: "member", join_state: "member" }));
  assert.equal(r.following, true);
  const tapped = A.clubRelationFor(club(CLIMB), { state: "can_join", following: true, role: null });
  assert.equal(tapped.following, true);
  assert.equal(A.localRelationOf({ state: "member", following: false, role: "member" }), "member");
  assert.equal(A.localRelationOf({ state: "can_join", following: false, role: null }), "none");
  assert.equal(A.localRelationOf(undefined), undefined);
});

test("acceptableInvites and narrowToCampus", () => {
  const inv = (id: string): ClubInviteRow => ({
    id: `inv-${id}`,
    created_at: iso(NOW),
    expires_at: iso(NOW + 48 * HOUR),
    org: { id, handle: id, name: id, logo_url: null, verified: true, audience: "both" },
    invited_by: null,
  });
  const dir = [club(CLIMB), club(CHESS, { join_state: "member", role: "member" })];
  assert.deepEqual(A.acceptableInvites([inv(CLIMB.id), inv(CHESS.id)], dir, null).map((r) => r.org.id), [CLIMB.id]);
  const away = A.narrowToCampus(true, "indy", dir, [club(BIO, { campus_id: "bloom" }), club(CLIMB, { campus_id: "indy" })], [inv(BIO.id), inv(CLIMB.id)]);
  assert.deepEqual(away.following?.map((r) => r.id), [CLIMB.id]);
  assert.deepEqual(away.invites?.map((r) => r.org.id), [CLIMB.id]);
  const home = A.narrowToCampus(false, null, dir, [club(BIO)], [inv(BIO.id)]);
  assert.equal(home.following?.length, 1);
  assert.equal(home.invites?.length, 1);
});

// ── Words on screen ───────────────────────────────────────────────────────

const BANNED = /\b(orgs?|organizations?|create|created|publish|attendees)\b/i;

/** The words a person reads or hears: the text, plus labels, placeholders and titles. */
function wordsOf(markup: string): string {
  const attrs = [...markup.matchAll(/\s(?:aria-label|placeholder|title|alt)="([^"]*)"/g)].map((m) => m[1]);
  return `${textOf(markup)} ${textOf(attrs.join(" "))}`;
}

test("no banned word anywhere the tab draws (text and labels)", () => {
  const invite: ClubInviteRow = {
    id: "inv-climb",
    created_at: iso(NOW),
    expires_at: iso(NOW + 48 * HOUR),
    org: { id: CLIMB.id, handle: "climb", name: CLIMB.name, logo_url: null, verified: true, audience: "both" },
    invited_by: { name: "Blake" } as ClubInviteRow["invited_by"],
  };
  const screens = [
    tab({ directory: DIR, following: [club(CHESS, { role: "member", join_state: "member" })] }),
    tab({ layout: "desktop", directory: DIR }),
    // An invite row and a weekly meeting row, phone and computer.
    tab({ directory: [club(BIO, MEETS_THU)], invites: [invite] }),
    tab({ layout: "desktop", directory: [club(BIO, MEETS_THU)], invites: [invite] }),
    all({ directory: DIR, layout: "desktop" }),
    all({ directory: DIR, search: { q: "zz", setQ: () => {}, results: [], loading: false } }),
  ].map(wordsOf);
  assert.match(screens[2], /You're invited\./);
  assert.match(screens[2], /Weekly meeting/);
  for (const s of screens) {
    assert.doesNotMatch(s, BANNED, s);
    assert.doesNotMatch(s, /!/, "no exclamation marks");
  }
});

test("no banned word in the Start a club form's words", () => {
  const src = readFileSync(new URL("../../orgs/StartClubForm.tsx", import.meta.url), "utf8");
  const block = src.slice(src.indexOf("export const START_CLUB_COPY"), src.indexOf("} as const;"));
  assert.ok(block.length > 100, "START_CLUB_COPY found");
  const words = [...block.matchAll(/:\s*"([^"]*)"/g)].map((m) => m[1]);
  assert.ok(words.includes("Start a club") && words.includes("Start the club"));
  for (const w of words) {
    assert.doesNotMatch(w, BANNED, w);
    assert.doesNotMatch(w, /!/, w);
  }
});

// ── The CSS guard (clubs-tab.css) ─────────────────────────────────────────

const CSS = readFileSync(new URL("./clubs-tab.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

function ruleBody(selector: string): string {
  const at = CSS.search(new RegExp(`(^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\{`));
  assert.notEqual(at, -1, `no rule for ${selector}`);
  return CSS.slice(at, CSS.indexOf("}", at));
}

test("CSS: colours are tokens or rgba(var(--scrim-rgb), α) only", () => {
  assert.doesNotMatch(CSS, /#[0-9a-fA-F]{3,8}\b/, "no hex colour");
  const raw = CSS.match(/\b(rgba?|hsla?)\(\s*(?!var\()/g);
  assert.equal(raw, null, `every rgb( starts with var(: ${String(raw)}`);
});

test("CSS: no motion of its own", () => {
  assert.doesNotMatch(CSS, /(^|[\s;{])(transition|animation)(-[a-z-]+)?\s*:/m);
  assert.doesNotMatch(CSS, /@keyframes/);
});

test("CSS: 44px targets on the tab's own controls", () => {
  for (const sel of [".cl-tile", ".cl-search", ".cl-search-input", ".cl-row-actions", ".cl-more-btn", ".cl-start-link"]) {
    assert.match(ruleBody(sel), /min-height:\s*44px;/, sel);
  }
  assert.match(ruleBody(".cl-search-clear"), /height:\s*44px;/);
  assert.match(ruleBody(".cl-search-input"), /font-size:\s*16px;/, "16px, so a phone never zooms");
});

test("CSS: every cl- class the components use has a rule", () => {
  const files = ["ClubsTab.tsx", "ClubsViewSwitch.tsx", "ForYouClubs.tsx", "AllClubs.tsx", "ClubTile.tsx", "ClubRow.tsx", "MeetingRow.tsx"];
  const used = new Set<string>();
  for (const f of files) {
    const src = readFileSync(new URL(`./${f}`, import.meta.url), "utf8");
    for (const m of src.matchAll(/\bcl-[a-z][\w-]*/g)) used.add(m[0]);
  }
  for (const name of used) assert.match(CSS, new RegExp(`\\.${name}(?![\\w-])`), `.${name} has a rule`);
});
