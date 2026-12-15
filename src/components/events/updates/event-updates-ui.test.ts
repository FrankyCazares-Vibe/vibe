/**
 * Event updates on screen (Dec 14, 2026;
 * handoffs/2026-12-14-event-updates-and-handover/SPEC.md, part A): the words,
 * the reader's block drawn, and how the composer and the event card are
 * wired (the server's number, one id, the two sheets never swapping in one
 * commit, the old group chat gone).
 *
 * Run with:
 *   node --test src/components/events/updates/event-updates-ui.test.ts
 *
 * The load hook is opened-event.test.ts's (Node can't read JSX).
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
if (typeof registerHooks !== "function") throw new Error("event-updates-ui.test.ts needs Node >= 22.15 (module.registerHooks)");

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
    if (specifier === "next/link" || specifier === "next/navigation") return nextResolve(`${specifier}.js`, context);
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

const C = await import("./update-copy");
// Specifiers in variables, so the type checker leaves the `.tsx` paths alone.
const blockPath = "./EventUpdatesBlock.tsx";
const { UpdatesList, EventUpdatesBlock } = (await import(blockPath)) as typeof import("./EventUpdatesBlock");
const partsPath = "./UpdateParts.tsx";
const { InSheetAsk, SentUpdates } = (await import(partsPath)) as typeof import("./UpdateParts");

const read = (rel: string) => readFileSync(new URL(rel, SRC_ROOT), "utf8");
/** Source without comments, so a comment's words never pass or fail a rule. */
const code = (rel: string) => read(rel).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

// Thursday, Dec 3, 2026, 4:10 PM on campus (EST).
const SENT = "2026-12-03T21:10:00.000Z";
const at = (iso: string) => Date.parse(iso);

test("who it goes to, the question and the toast: one person or many", () => {
  assert.equal(C.goesToLine(23), "Goes to the 23 people who said Going.");
  assert.equal(C.goesToLine(1), "Goes to the 1 person who said Going.");
  assert.equal(C.confirmTitle(23), "Send this to 23 people?");
  assert.equal(C.confirmTitle(1), "Send this to 1 person?");
  assert.equal(C.sentToast(23), "Sent to 23 people");
  assert.equal(C.sentToast(1), "Sent to 1 person");
  assert.equal(C.peopleWords(1200), "1,200 people");
  assert.equal(C.speakerLine("Canal Run Club"), "From Canal Run Club. Your name isn't on it. They can't reply.");
});

test("what's left shows from the second update on", () => {
  assert.equal(C.leftLine(3, 3), null, "the first one: nothing to count down yet");
  assert.equal(C.leftLine(2, 3), "2 updates left for this event.");
  assert.equal(C.leftLine(1, 3), "1 update left for this event.");
  assert.equal(C.leftLine(0, 3), null);
  assert.equal(C.UPDATE_COPY.limit, "You've sent all 3 updates for this event.");
  assert.equal(C.UPDATE_COPY.tooLong, "Keep it to 280 characters.");
  assert.match(C.UPDATE_COPY.removeBody, /It still counts toward the 3\.$/);
});

test("when: campus time, and the day a reader would say", () => {
  assert.equal(C.readerWhen(SENT, at("2026-12-04T03:00:00Z")), "Today, 4:10 PM");
  // Past midnight on campus, five hours behind UTC.
  assert.equal(C.readerWhen(SENT, at("2026-12-04T05:30:00Z")), "Yesterday, 4:10 PM");
  assert.equal(C.readerWhen(SENT, at("2026-12-07T15:00:00Z")), "Thu, 4:10 PM");
  assert.equal(C.readerWhen(SENT, at("2026-12-10T15:00:00Z")), "Dec 3, 4:10 PM", "a week on, Thu would mean another Thursday");
  // A phone whose clock runs a little behind.
  assert.equal(C.readerWhen(SENT, at(SENT) - 60_000), "Today, 4:10 PM");
  assert.equal(C.readerWhen("junk", at(SENT)), "");
  assert.equal(C.sentLine(SENT, 23, at("2026-12-04T03:00:00Z")), "Sent Thu 4:10 PM to 23 people");
  assert.equal(C.sentLine(SENT, 1, at("2026-12-20T03:00:00Z")), "Sent Dec 3, 4:10 PM to 1 person");
});

test("a refused send says the one thing to change", () => {
  assert.equal(C.sendFailureLine("too_long", "x"), "Keep it to 280 characters.");
  assert.equal(C.sendFailureLine("event_ended", "x"), "This event has ended.");
  assert.equal(C.sendFailureLine("already_sent", "x"), "Your first try did go out. Sending this is a new update.");
  assert.equal(C.sendFailureLine("content_blocked", "That includes words that aren't allowed on Vibe. Edit it and try again."), "That includes words that aren't allowed on Vibe. Edit it and try again.");
  assert.equal(C.sendFailureLine(null, "Couldn't send that. Try again."), "Couldn't send that. Try again.");
  assert.equal(C.sendFailureLine(null, ""), "Couldn't send that. Try again.");
});

test("the id is a v4 uuid, with or without randomUUID", () => {
  const v4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  assert.match(C.newUpdateId(), v4);
  const own = Object.getOwnPropertyDescriptor(globalThis, "crypto")!;
  const real = globalThis.crypto;
  Object.defineProperty(globalThis, "crypto", { configurable: true, value: { getRandomValues: real.getRandomValues.bind(real) } });
  try {
    assert.match(C.newUpdateId(), v4);
    assert.notEqual(C.newUpdateId(), C.newUpdateId());
  } finally {
    Object.defineProperty(globalThis, "crypto", own);
  }
});

test("the words never say the banned ones", () => {
  const words = [...Object.values(C.UPDATE_COPY), C.speakerLine("Canal Run Club"), C.goesToLine(2)].join(" | ");
  for (const banned of [/\bCreate/i, /\bPublish/i, /organi[sz]ation/i, /\battendees\b/i, /\borgs?\b/i, /—/]) assert.doesNotMatch(words, banned);
});

const two = [
  { id: "b", body: "Doors at 7.\nBring your <b>card</b> https://example.com", created_at: SENT },
  { id: "a", body: "We moved inside.", created_at: SENT },
];

test("the reader's block: the heading, the whole text as plain text, newest first", () => {
  const html = renderToStaticMarkup(createElement(UpdatesList, { night: true, club: "Canal Run Club", updates: two }));
  assert.match(html, />Updates from Canal Run Club<\/h3>/);
  assert.match(html, /letter-spacing:0/);
  assert.match(html, /white-space:pre-wrap/);
  assert.match(html, /Doors at 7\.\nBring your &lt;b&gt;card&lt;\/b&gt; https:\/\/example\.com/);
  assert.doesNotMatch(html, /<a /, "no links");
  assert.ok(html.indexOf("Doors at 7") < html.indexOf("We moved inside"));
  const one = renderToStaticMarkup(createElement(UpdatesList, { night: false, club: "Canal Run Club", updates: [two[1]] }));
  assert.match(one, />Update from Canal Run Club<\/h3>/);
});

test("nothing is drawn before the read, or for someone who can't read them", () => {
  for (const canRead of [true, false]) {
    assert.equal(renderToStaticMarkup(createElement(EventUpdatesBlock, { night: true, eventId: "e", club: "Canal Run Club", canRead })), "");
  }
});

test("the questions are drawn in the sheet: the safe button first, then Send or Remove", () => {
  const noop = () => {};
  const send = renderToStaticMarkup(
    createElement(InSheetAsk, { night: true, phone: true, title: "Send this to 23 people?", body: C.UPDATE_COPY.confirmLine, keepLabel: C.UPDATE_COPY.keepEditing, doLabel: C.UPDATE_COPY.send, busyLabel: C.UPDATE_COPY.sending, busy: true, doVariant: "primary", onKeep: noop, onDo: noop }),
  );
  assert.match(send, /role="alertdialog"/);
  assert.ok(send.indexOf("Keep editing") < send.indexOf("Sending…"));
  assert.equal((send.match(/vb-btn--primary/g) ?? []).length, 1, "one key");
  const bare = renderToStaticMarkup(
    createElement(InSheetAsk, { night: true, phone: true, title: C.UPDATE_COPY.discardTitle, keepLabel: C.UPDATE_COPY.keepEditing, doLabel: C.UPDATE_COPY.discard, doVariant: "danger", onKeep: noop, onDo: noop }),
  );
  assert.equal((bare.match(/<p /g) ?? []).length, 1, "no line under it when there is nothing true to say");
  assert.doesNotMatch(bare, /aria-describedby/);
  const sent = (asking: string | null) =>
    renderToStaticMarkup(
      createElement(SentUpdates, { night: true, phone: true, updates: [{ ...two[1], reached: 23 }], nowMs: at(SENT), asking, removing: false, locked: asking !== null, onAsk: noop, onKeep: noop, onRemove: noop }),
    );
  assert.match(sent(null), /Sent Thu 4:10 PM to 23 people/);
  assert.match(sent(null), />Remove<\/button>/);
  assert.doesNotMatch(sent(null), /Remove this update\?/);
  assert.match(sent("a"), /Remove this update\?/);
  assert.match(sent("a"), />Keep it</);
});

test("the composer: the server's number, one id until it has gone out, its own Back, no ConfirmDialog", () => {
  const src = code("components/events/updates/EventUpdateSheet.tsx");
  assert.match(src, /const \[updateId, setUpdateId\] = useState\(newUpdateId\);/);
  assert.match(src, /\{ id: updateId, body: words \}/);
  // A second id only once the server says the first went out with other words.
  assert.equal((src.match(/newUpdateId\(/g) ?? []).length, 1);
  assert.match(src, /if \(r\.code === "already_sent"\) \{\s*setMaybeSent\(true\);\s*setUpdateId\(newUpdateId\(\)\);\s*load\(\);\s*\}/);
  // After a try with no answer, leaving can't say nothing was sent.
  assert.match(src, /if \(r\.status === 0 \|\| r\.status >= 500\) setMaybeSent\(true\);/);
  assert.match(src, /body=\{maybeSent \? undefined : UPDATE_COPY\.discardBody\}/);
  assert.match(src, /goesToLine\(loaded\.reach\)/);
  assert.match(src, /confirmTitle\(loaded\.reach\)/);
  assert.match(src, /sentToast\(r\.data\.reached\)/);
  assert.doesNotMatch(src, /going_count|ConfirmDialog/);
  assert.match(src, /useLayerHistory\(true, onClose, \(\) => \{/);
  assert.match(src, /ownsHistory=\{false\}/);
  // Leaving with words typed asks; a draft holds a build refresh back.
  assert.match(src, /else if \(dirty\) setAsking\(\{ kind: "discard" \}\);/);
  assert.match(src, /data-holds-reload=\{dirty \|\| busy \|\| undefined\}/);
});

const card = code("app/campus/campus-home.tsx");
const between = (start: string, end: string) => {
  const from = card.indexOf(start);
  const to = card.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, `${start} … ${end}`);
  return card.slice(from, to);
};

test("Who's going: the group chat is gone, and Send an update takes its key until the event ends", () => {
  assert.doesNotMatch(card, /messageAll|Message all|type: "group"/);
  const modal = between("export function AttendeesModal(", "function SheetAsk(");
  assert.match(modal, /const showKey = onSendUpdate !== undefined && !over && goingCount >= 1;/);
  // The ref Clear check-ins hands focus to is on the new key.
  assert.match(modal, /ref=\{keyRef\}\s*type="button"\s*onClick=\{onSendUpdate\}/);
  assert.match(modal, /keyRef\.current\?\.focus\(\)/);
  // One person, one message stays.
  assert.match(modal, /onMessage=\{messageOne\}/);
});

test("Who's going hands over to the composer a turn later, on the card and on Up next (still held)", () => {
  assert.match(between("<EventActionLayer", "onWithdrawn"), /onNext=\{\(next\) => \{\s*setAction\(null\);\s*window\.setTimeout\(\(\) => setAction\(next\), 0\);/);
  const steps = code("app/orgs/[handle]/club-page/UpNextSteps.tsx");
  const hand = steps.slice(steps.indexOf("const toUpdate"), steps.indexOf("const startCheckin"));
  assert.match(hand, /setOpened\(null\);\s*window\.setTimeout\(\(\) => setOpened\("update"\), 0\);/);
  assert.doesNotMatch(hand, /onHold/, "the card stays on its event between the two sheets");
});

test("the opened event reads them for people Going (once the server knows) and the officers", () => {
  const ev = between("export function EventCard(", "function EventActionLayer(");
  assert.match(ev, /updates=\{\s*org \? \{ eventId: ev\.id, club: org\.name, canRead: ev\.viewer_can_manage \|\| \(status === "going" && !busy\) \} : null\s*\}/);
  const sheet = code("components/events/opened/OpenedEventSheet.tsx");
  assert.match(sheet, /<RsvpKeys night=\{night\} rsvp=\{rsvp\} \/> : null\}\s*\{updates \? <EventUpdatesBlock/);
});

test("the older computer panel sends an owner to Club settings to hand the club over", () => {
  const danger = between("function SettingsDanger(", "function LeaveClubConfirm(");
  assert.match(danger, /title="Hand the club to someone else"/);
  assert.match(danger, /href=\{`\/orgs\/\$\{encodeURIComponent\(org\.handle\)\}\/tools\/settings`\}/);
  assert.doesNotMatch(danger, /Owners can't leave|help@/);
});
