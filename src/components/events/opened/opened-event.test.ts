/**
 * The opened event (round 5, "New event, one card", board R5_4): its words,
 * who gets which "···" item, the count rules shared with the Events card,
 * and the Going pill drawn on and off.
 *
 * Run with:
 *   node --test src/components/events/opened/opened-event.test.ts
 *
 * The load hook is event-face.test.ts's (Node can't read JSX; .tsx goes
 * through TypeScript's transpileModule, stylesheets load empty).
 */

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

type NextResolve = (specifier: string, context?: unknown) => { url: string };
type NextLoad = (url: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: {
    resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown;
    load: (url: string, context: unknown, nextLoad: NextLoad) => unknown;
  }) => void;
};
if (typeof registerHooks !== "function") throw new Error("opened-event.test.ts needs Node >= 22.15 (module.registerHooks)");

const SRC_ROOT = new URL("../../../", import.meta.url);

/** "x" → the first of x.ts, x.tsx that exists. */
function withExtension(base: URL): string | null {
  for (const ext of [".ts", ".tsx"]) {
    const url = new URL(`${base.href}${ext}`);
    if (existsSync(fileURLToPath(url))) return url.href;
  }
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    const parent = (context as { parentURL?: string }).parentURL;
    // next's subpaths have no "exports" map: Node wants the file's own name.
    if (specifier === "next/link") return nextResolve("next/link.js", context);
    if (specifier.startsWith("@/")) {
      const url = withExtension(new URL(specifier.slice(2), SRC_ROOT));
      if (url) return { url, shortCircuit: true };
    } else if (specifier.startsWith(".") && parent && !/\.[cm]?[jt]sx?$|\.css$/.test(specifier)) {
      const url = withExtension(new URL(specifier, parent));
      if (url) return { url, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("file:") && url.endsWith(".css")) return { format: "module", source: "", shortCircuit: true };
    if (!url.startsWith("file:") || !url.endsWith(".tsx")) return nextLoad(url, context);
    const { outputText } = ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
      fileName: fileURLToPath(url),
    });
    return { format: "module", source: outputText, shortCircuit: true };
  },
});

const W = await import("./opened-words");
// A specifier in a variable, so the type checker leaves the `.tsx` path alone.
const pillPath = "./RsvpPill.tsx";
const { RsvpPill } = (await import(pillPath)) as typeof import("./RsvpPill");

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, SRC_ROOT)), "utf8");
/** Source without comments, so a comment's words never pass or fail a rule. */
const code = (rel: string) => read(rel).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

test("the card's count: officers exact, everyone else from 5 up", () => {
  assert.equal(W.goingWords(14, false), "14 going");
  assert.equal(W.goingWords(5, false), "5 going");
  assert.equal(W.goingWords(4, false), null);
  assert.equal(W.goingWords(0, false), null);
  assert.equal(W.goingWords(0, true), "0 going");
  assert.equal(W.goingWords(3, true), "3 going");
  assert.equal(W.goingWords(1200, false), "1,200 going");
  assert.equal(W.goingWords(Number.NaN, true), "0 going");
  assert.equal(W.goingWords(-2, false), null);
});

test("the pills say what they are, and away from home why", () => {
  assert.equal(W.pillWords("going", false), "Going");
  assert.equal(W.pillWords("going", true), "Going ✓");
  assert.equal(W.pillWords("maybe", false), "Interested");
  assert.equal(W.pillWords("maybe", true), "Interested ✓");
  assert.equal(W.pillSpoken("Going"), null);
  assert.equal(W.pillSpoken("Going", "RSVP works on your home campus"), "Going. RSVP works on your home campus");
  assert.equal(W.pillSpoken("Going ✓", undefined, "Tap to take your name off"), "Going ✓. Tap to take your name off");
});

test("\"···\" holds Report for others, and Edit, Send an update, Who's going, Cancel for officers", () => {
  const base = { viewer_can_manage: false, is_creator: false, org_id: "club", ended: false };
  assert.deepEqual(W.menuKinds(base), ["report"]);
  assert.deepEqual(W.menuKinds({ ...base, is_creator: true }), []);
  const officer = { ...base, viewer_can_manage: true };
  assert.deepEqual(W.menuKinds(officer), ["edit", "post_again", "update", "who", "remove", "report"]);
  assert.deepEqual(W.menuKinds({ ...officer, is_creator: true }), ["edit", "post_again", "update", "who", "remove"]);
  assert.equal(W.menuWords("update", false), "Send an update");
  // Ended: no Edit, no update (Dec 14, 2026: the same rule); Cancel becomes Delete.
  assert.deepEqual(W.menuKinds({ ...officer, ended: true }), ["post_again", "who", "remove", "report"]);
  assert.equal(W.menuWords("remove", false), "Cancel event");
  assert.equal(W.menuWords("remove", true), "Delete event");
  // A legacy event with no club: the routes answer 404 to Edit and Cancel.
  assert.deepEqual(W.menuKinds({ ...officer, org_id: null, is_creator: true }), ["who"]);
});

test("Post again (Dec 16, 2026): officers of a club event, upcoming, live, ended or hidden, right after Edit", () => {
  const officer = { viewer_can_manage: true, is_creator: false, org_id: "club", ended: false };
  // Upcoming or live (not ended): right after Edit, before Send an update.
  const open = W.menuKinds(officer);
  assert.equal(open[open.indexOf("edit") + 1], "post_again");
  // Ended (and a hidden event the officer still sees is a managed row too): still there, first.
  assert.equal(W.menuKinds({ ...officer, ended: true })[0], "post_again");
  // Not for anyone who can't manage it, and never on a legacy event with no club.
  assert.ok(!W.menuKinds({ ...officer, viewer_can_manage: false }).includes("post_again"));
  assert.ok(!W.menuKinds({ ...officer, org_id: null }).includes("post_again"));
  assert.equal(W.menuWords("post_again", false), "Post again");
  assert.equal(W.menuWords("post_again", true), "Post again");
  // The club's past events: Post again only, and only for officers.
  assert.deepEqual(W.pastMenuKinds(officer), ["post_again"]);
  assert.deepEqual(W.pastMenuKinds({ viewer_can_manage: false, org_id: "club" }), []);
  assert.deepEqual(W.pastMenuKinds({ viewer_can_manage: true, org_id: null }), []);
});

test("the words never say the banned ones", () => {
  const words = Object.values(W.OPENED_COPY).join(" | ");
  for (const banned of [/\bCreate/i, /\bPublish/i, /on behalf of/i, /verified org/i, /\battendees\b/i, /\borgs?\b/i]) {
    assert.doesNotMatch(words, banned);
  }
  assert.equal(W.OPENED_COPY.title, "Event.");
  // Both answers put a member in the event chat (going and maybe).
  assert.match(W.OPENED_COPY.chatLine, /Going or Interested/);
});

test("the Going pill: outline until it's the answer, then the ink chip with a tick", () => {
  const off = renderToStaticMarkup(createElement(RsvpPill, { kind: "going", on: false, night: true, size: "card", busy: false, onPress: () => {} }));
  assert.match(off, /aria-pressed="false"/);
  assert.match(off, />Going</);
  assert.match(off, /background:transparent/);
  const on = renderToStaticMarkup(createElement(RsvpPill, { kind: "going", on: true, night: true, size: "sheet", busy: false, onPress: () => {} }));
  assert.match(on, /aria-pressed="true"/);
  assert.match(on, />Going ✓</);
  assert.match(on, /background:#F6F1EA/);
  const light = renderToStaticMarkup(createElement(RsvpPill, { kind: "maybe", on: true, night: false, size: "sheet", busy: false, onPress: () => {} }));
  assert.match(light, /background:#141416/);
  // Away from home: off, named with the reason.
  const away = renderToStaticMarkup(
    createElement(RsvpPill, { kind: "going", on: false, night: true, size: "card", busy: false, blockedTitle: "RSVP works on your home campus", onPress: () => {} }),
  );
  assert.match(away, /disabled=""/);
  assert.match(away, /aria-label="Going\. RSVP works on your home campus"/);
});

test("the opened event follows the look and keeps no dark colour of its own", () => {
  for (const rel of ["components/events/opened/OpenedEventSheet.tsx", "components/events/opened/OpenedParts.tsx", "components/events/opened/RsvpPill.tsx"]) {
    const src = code(rel);
    assert.doesNotMatch(src, /#(0C0B0B|161515|1D1C1B|111|000)\b/i, `${rel} has no hard-coded dark`);
    assert.doesNotMatch(src, /\/rsvp`/, `${rel} sends no RSVP (the card does)`);
  }
  const sheet = code("components/events/opened/OpenedEventSheet.tsx");
  assert.match(sheet, /const night = useNightTheme\(\);/);
  assert.match(sheet, /useLayerHistory\(phone, onClose\)/, "Back closes the phone sheet");
  assert.match(sheet, /<EventFace night=\{night\} bare/);
});

test("the Events card opens the event, and a \"···\" pick waits for the sheet to go", () => {
  const card = code("app/campus/campus-home.tsx");
  const start = card.indexOf("export function EventCard(");
  const end = card.indexOf("function EventActionLayer(", start);
  assert.ok(start > 0 && end > start);
  const src = card.slice(start, end);
  assert.match(src, /onTitlePress=\{open\}/);
  assert.match(src, /onClick=\{open\}/);
  assert.match(src, /setOpened\(false\);[\s\S]{0,300}window\.setTimeout\(\(\) => setAction\(next\), 0\)/);
  // Check-in's own taps never open the event.
  assert.match(src, /onClick=\{\(e\) => e\.stopPropagation\(\)\}[\s\S]{0,200}<CheckinSlot ev=\{ev\} tone="page" officersLine=\{officersCheckin\} \/>/);
  // Officers exact, others from 5 up; the sheet's counts the same way.
  assert.match(src, /goingWords\(going, exact\)/);
  assert.match(src, /countsLine\(going, interested, exact\)/);
});

test("the quiet row sits centred: equal space around each word (Dec 7: \"center the add to calendar, share, and the club\")", async () => {
  // A specifier in a variable, as RsvpPill's above.
  const partsPath = "./OpenedParts.tsx";
  const { QuietRow, quietColumns, QUIET_BUTTON } = (await import(partsPath)) as typeof import("./OpenedParts");
  const col = "minmax(0, max-content)";
  assert.equal(quietColumns(3, false), `${col} ${col} ${col}`);
  assert.equal(quietColumns(2, false), `${col} ${col}`);
  // The computer's "···" sits in a 44px slot mirrored by an empty one, so the words stay centred.
  assert.equal(quietColumns(3, true), `44px ${col} ${col} ${col} 44px`);
  // The "···" keeps its one line; the words may wrap when the phone's text is enlarged.
  assert.equal(QUIET_BUTTON.justifyContent, "center");
  assert.equal(QUIET_BUTTON.whiteSpace, "nowrap");

  const row = (props: Partial<Parameters<typeof QuietRow>[0]>) =>
    renderToStaticMarkup(createElement(QuietRow, { night: true, calendarHref: "/x.ics", onShare: () => {}, clubHref: "/clubs/x", ...props }));
  const cols = (n: number) => Array.from({ length: n }, () => "minmax\\(0, max-content\\)").join(" ");
  const all = row({});
  assert.match(all, new RegExp(`display:grid;grid-template-columns:${cols(3)};justify-content:space-evenly;align-items:stretch`));
  assert.doesNotMatch(all, /space-between/, "no more words hugging the edges");
  // Each word is the app's quiet button (centred, 44px tall, underline on hover, ink focus ring), wrapping if it must.
  assert.equal((all.match(/class="vb-btn vb-btn--quiet vb-btn--wrap"/g) ?? []).length, 3, "every word is the shared quiet button, and may wrap rather than run past the sheet");
  assert.match(all, /border-top:1px solid var\(--hairline\)/, "the hairline above stays");
  // No Share (or no club): the words left still sit centred.
  assert.match(row({ onShare: null }), new RegExp(`grid-template-columns:${cols(2)};justify-content:space-evenly`));
  assert.match(row({ onShare: null, clubHref: null }), new RegExp(`grid-template-columns:${cols(1)};justify-content:space-evenly`));
  // Nothing to offer (a past event on its club's page): no row, no hairline.
  assert.equal(row({ calendarHref: null, onShare: null, clubHref: null }), "");
  // With the computer's "···": the empty mirror slot comes first.
  const withMore = row({ more: createElement("button", { type: "button" }, "···") });
  assert.match(withMore, new RegExp(`grid-template-columns:44px ${cols(3)} 44px;justify-content:space-evenly`));
  assert.match(withMore, /<span aria-hidden="true"><\/span><a /);
});

// ── By request (Dec 11, 2026, design 2.2 and 4.2) ───────────────────────────

test("\"···\" gives officers Requests on a By request club event before it ends, with the waiting count", () => {
  const officer = { viewer_can_manage: true, is_creator: true, org_id: "club", ended: false, admission: "request" };
  assert.deepEqual(W.menuKinds(officer), ["edit", "post_again", "update", "requests", "who", "remove"]);
  assert.deepEqual(W.menuKinds({ ...officer, admission: "open" }), ["edit", "post_again", "update", "who", "remove"]);
  assert.deepEqual(W.menuKinds({ ...officer, ended: true }), ["post_again", "who", "remove"]);
  assert.deepEqual(W.menuKinds({ ...officer, viewer_can_manage: false, is_creator: false }), ["report"]);
  assert.equal(W.menuWords("requests", false), "Requests");
  assert.equal(W.menuWords("requests", false, 0), "Requests");
  assert.equal(W.menuWords("requests", false, 3), "Requests (3)");
  assert.equal(W.menuWords("requests", false, Number.NaN), "Requests");
});

test("the asker's key and the line under it, per state (table 2.2)", () => {
  assert.equal(W.askKeyWords("ask"), "Ask to go");
  assert.equal(W.askKeyWords("requested"), "Requested");
  assert.equal(W.askKeyWords("declined"), "Not this time");
  assert.equal(W.askNote({ ask: "ask", request: null }), "The club's officers see your name and approve each request.");
  assert.equal(W.askNote({ ask: "requested", request: "pending" }), "Vibe tells you if the club approves it.");
  assert.equal(W.askNote({ ask: "declined", request: "declined" }), "The club didn't approve this one.");
  // Approved: the usual keys are back, Going or not.
  assert.equal(W.askNote({ ask: null, request: "approved" }), "You're in.");
  // Open events and members: nothing.
  assert.equal(W.askNote({ ask: null, request: null }), null);
  assert.equal(W.askNote({ ask: undefined, request: undefined }), null);
});

test("officers' asking line: only on a By request event, exact count", () => {
  assert.equal(W.askingWords({ canManage: true, admission: "request", pending: 3 }), "3 asking to go");
  assert.equal(W.askingWords({ canManage: true, admission: "request", pending: 1 }), "1 asking to go");
  assert.equal(W.askingWords({ canManage: true, admission: "request", pending: undefined }), "0 asking to go");
  assert.equal(W.askingWords({ canManage: true, admission: "open", pending: 3 }), null);
  assert.equal(W.askingWords({ canManage: false, admission: "request", pending: 3 }), null);
});

test("Delete on an ended event says what stays; Cancel under way with check-ins says who came stays", () => {
  const ended = W.removeConfirmWords({ title: "Run", ended: true, rsvpCount: 4, checkedIn: 3 });
  assert.equal(
    ended.message,
    "Delete this event? It comes off Vibe for everyone, and its chat is deleted. Who came stays in Past events for the club's officers.",
  );
  assert.equal(ended.confirm, "Delete event");
  const cancel = (rsvpCount: number | null, checkedIn: unknown = 0) => W.removeConfirmWords({ title: "Run", ended: false, rsvpCount, checkedIn }).message;
  // Today's lines, unchanged.
  assert.equal(cancel(null), "Cancel Run? It's removed for everyone, and everyone who RSVP'd gets a notice.");
  assert.equal(cancel(0), "Cancel Run? It's removed for everyone.");
  assert.equal(cancel(1), "Cancel Run? It's removed for everyone, and the 1 person who RSVP'd gets a notice.");
  assert.equal(cancel(12), "Cancel Run? It's removed for everyone, and the 12 people who RSVP'd get a notice.");
  assert.equal(cancel(2, 5), "Cancel Run? It's removed for everyone, and the 2 people who RSVP'd get a notice. Who checked in stays in Past events.");
  assert.equal(W.removeConfirmWords({ title: "Run", ended: false, rsvpCount: 0, checkedIn: null }).confirm, "Cancel event");
});

test("the toast after Delete or Cancel follows the server's answer", () => {
  assert.deepEqual(W.removedToastWords(true, { hidden: true }), { message: "Deleted. Who came is still in Past events.", tone: "info" });
  assert.deepEqual(W.removedToastWords(true, {}), { message: "Event deleted", tone: "info" });
  assert.deepEqual(W.removedToastWords(false, { notified: 3, hidden: true }), { message: "Event cancelled · 3 notified", tone: "info" });
  assert.deepEqual(W.removedToastWords(false, {}), { message: "Event cancelled", tone: "info" });
  assert.equal(W.removedToastWords(false, { notify_failed: true }).tone, "error");
});

test("the asker's pill: its own words, no aria-pressed; a status does nothing on a tap", () => {
  let taps = 0;
  const ask = renderToStaticMarkup(createElement(RsvpPill, { kind: "going", on: false, night: true, size: "card", busy: false, words: "Ask to go", onPress: () => taps++ }));
  assert.match(ask, />Ask to go</);
  assert.doesNotMatch(ask, /aria-pressed/);
  const declined = renderToStaticMarkup(
    createElement(RsvpPill, { kind: "going", on: false, night: false, size: "card", busy: false, words: "Not this time", inert: true, onPress: () => taps++ }),
  );
  assert.match(declined, /aria-disabled="true"/);
  assert.doesNotMatch(declined, /disabled=""/, "full strength, not switched off");
  const requested = renderToStaticMarkup(
    createElement(RsvpPill, { kind: "going", on: false, night: true, size: "card", busy: false, words: "Requested", dialog: true, onPress: () => {} }),
  );
  assert.match(requested, /aria-haspopup="dialog"/);
  assert.equal(taps, 0);
});

test("the chips: By request, then the invited one (yours, or the host's view)", async () => {
  const chipsPath = "../EventModeChips.tsx";
  const { eventModeChipWords, EventModeChips } = (await import(chipsPath)) as typeof import("../EventModeChips");
  assert.deepEqual(eventModeChipWords({ admission: "request", visibility: "everyone" }), ["By request"]);
  assert.deepEqual(eventModeChipWords({ admission: "open", visibility: "invited" }), ["Invited clubs"]);
  assert.deepEqual(eventModeChipWords({ admission: "request", visibility: "invited", viewer_invited: true }), ["By request", "Your club is invited"]);
  assert.deepEqual(eventModeChipWords({ visibility: "members" }), []);
  assert.deepEqual(eventModeChipWords({}), []);
  assert.equal(renderToStaticMarkup(createElement(EventModeChips, { words: [] })), "");
  const html = renderToStaticMarkup(createElement(EventModeChips, { words: ["By request"] }));
  assert.match(html, />By request</);
  assert.doesNotMatch(html, /<button|coral|#FF5C35/i, "words only, never coral");
});

test("the card asks and takes back through /request, and the withdraw confirm waits for the sheet to go", () => {
  const card = code("app/campus/campus-home.tsx");
  const src = card.slice(card.indexOf("export function EventCard("), card.indexOf("export function ConfirmDialog("));
  assert.match(src, /\/api\/events\/\$\{encodeURIComponent\(ev\.id\)\}\/request`, \{\s*method: "PUT",\s*json: withUncheckedClubAck\(\{\}, ok\)/);
  assert.match(src, /\/api\/events\/\$\{encodeURIComponent\(ev\.id\)\}\/request`, \{\s*method: "DELETE"/);
  assert.match(src, /setOpened\(false\);\s*window\.setTimeout\(\(\) => setAction\(\{ kind: "withdraw" \}\), 0\);/);
  assert.match(src, /<EventRequestsSheet\s+eventId=\{ev\.id\}/);
  // Every new word comes from REQUEST_COPY.
  assert.match(src, /REQUEST_COPY\.askedToast/);
  assert.match(src, /REQUEST_COPY\.withdrawnToast/);
});

test("the new words never say the banned ones", () => {
  const words = [
    W.askKeyWords("ask"),
    W.askKeyWords("requested"),
    W.askKeyWords("declined"),
    W.askNote({ ask: "ask", request: null }),
    W.menuWords("requests", false, 2),
    W.removeConfirmWords({ title: "x", ended: true, rsvpCount: 0, checkedIn: 0 }).message,
  ].join(" | ");
  for (const banned of [/\bCreate/i, /\bPublish/i, /verified org/i, /\battendees\b/i, /\borgs?\b/i]) assert.doesNotMatch(words, banned);
});
