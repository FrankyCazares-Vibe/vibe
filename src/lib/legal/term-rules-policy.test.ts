/**
 * Reminders to Interested, and being taken out of a club (Dec 15, 2026;
 * contract: handoffs/2026-12-15-term-rules/SPEC.md, calls 13 and 18). The
 * Privacy Policy changes the same day as the database. It lives twice, as the
 * text file and as the page's TSX, and both must carry the same words.
 *
 * Each new sentence is pinned whole, in both copies, in the section it
 * belongs to; the sentence it replaced must be gone. The last tests read the
 * newest SQL body of each function the words lean on, so a later migration
 * that breaks a promise fails here.
 *
 * Run with:
 *   node --test src/lib/legal/term-rules-policy.test.ts
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../../../", import.meta.url);
const readRoot = (file: string) => readFileSync(new URL(file, root), "utf8");

const TEXT_FILE = "handoffs/legal-2026-10-04-privacy-v3/privacy-policy-final.md";
const PAGE_DIR = "src/app/legal/privacy/";
const DAY = "December 15, 2026";

/** One line, as a reader sees it: entities decoded, tags and bold dropped. */
function plain(text: string): string {
  return text
    .replace(/\{" "\}/g, " ")
    .replace(/<\/?(?:Sec|strong)[^>]*>/g, "")
    .replace(/&apos;/g, "'")
    .replace(/&ldquo;|&rdquo;|&quot;|\\u201c|\\u201d/g, '"')
    .replace(/\*\*/g, "")
    .replace(/\s+/g, " ")
    .replace(/\( /g, "(");
}

/** The text between two markers, folded to one line. */
function between(text: string, start: string, end: string, where: string): string {
  const from = text.indexOf(start);
  const to = text.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, `${where}: could not find "${start}" .. "${end}"`);
  return plain(text.slice(from, to));
}

const md = readRoot(TEXT_FILE);
const page = (file: string) => readRoot(PAGE_DIR + file);

const REMINDER =
  "When you mark Going or Interested on an event, Vibe reminds you the day before and an hour before it starts, in Otto and, with notifications on, on your device; the Event reminders switch in Settings turns the device reminders off.";
const OLD_REMINDER = "When you mark Going on an event, Vibe reminds you";
// Updates stay Going only: this sentence must not change.
const UPDATE = "A club can also send an update about an event to the people who said Going.";

// The Blocks paragraph of 5a: the block, then being taken out, then what
// stays the same for both.
const KEPT_OUT =
  "If a club's owner or one of its officers blocks you, you cannot RSVP, ask to go or check in at that club's events while the block stands, and your RSVPs and requests for its upcoming events are taken off. If a club takes you out, you cannot RSVP, ask to go or check in at its events until it lets you back in, and your RSVPs and requests for its upcoming events are taken off. You still see the events any student sees.";

const COPIES = [
  {
    name: "text",
    notices: between(md, "**Notifications to your phone or browser.**", "### 3g.", TEXT_FILE),
    blocks: between(md, "**Blocks.**", "### 5b.", TEXT_FILE),
    whole: plain(md),
  },
  {
    name: "page",
    notices: between(page("sections-1-3-c.tsx"), "Notifications to your phone or browser.", "</LegalP>", "sections-1-3-c.tsx"),
    blocks: between(page("sections-4-5-a.tsx"), "Blocks.", "</LegalP>", "sections-4-5-a.tsx"),
    whole: plain(readdirSync(new URL(PAGE_DIR, root)).filter((f) => f.endsWith(".tsx")).map(page).join("\n")),
  },
];

for (const c of COPIES) {
  test(`the ${c.name}: reminders go to Going and Interested, updates stay Going only`, () => {
    assert.ok(c.notices.includes(REMINDER), `the ${c.name} is missing "${REMINDER.slice(0, 60)}"`);
    assert.ok(c.notices.includes(UPDATE), `the ${c.name} no longer says updates go to Going`);
    assert.ok(!c.whole.includes(OLD_REMINDER), `the ${c.name} still says "${OLD_REMINDER}"`);
  });

  test(`the ${c.name}: being taken out sits next to the officer block in 5a`, () => {
    assert.ok(c.blocks.includes(KEPT_OUT), `the ${c.name}'s Blocks paragraph is missing the taken-out sentence`);
    // Check-ins already made stay (section 8); nothing here may say otherwise.
    assert.ok(c.whole.includes("Leaving the club, or being taken out of it, does not remove them. Nor does a block"));
  });
}

// The policy has changed since (December 21, 2026: friends going, attendance
// per member, club post views), so its date may be later than DAY, never
// earlier, and the two copies must agree.
test("both copies carry December 15, 2026 or a later day; the other legal pages keep December 14", () => {
  const top = /^Effective (.+)$/.exec(md.split("\n")[2])?.[1] ?? "";
  const effective = /const EFFECTIVE_DATE = "([^"]+)";/.exec(page("page.tsx"))?.[1] ?? "";
  assert.equal(top, effective, "the text's date line matches EFFECTIVE_DATE");
  assert.ok(Date.parse(effective) >= Date.parse(DAY), `${effective} is before ${DAY}`);
  assert.ok(readRoot("src/app/legal/pages-date.ts").includes('export const LEGAL_PAGES_DATE = "December 14, 2026";'));
});

test("no new line uses a word the app keeps off the screen", () => {
  const banned = /\b(?:orgs?|organizations?|publish(?:ed|es)?|attendees|create[sd]?)\b/i;
  for (const line of [REMINDER, KEPT_OUT]) assert.ok(!banned.test(line), line.slice(0, 60));
});

// ---- The code the words describe -------------------------------------------

/** The newest body of public.<name>(...) across every migration, folded. */
function newestBody(name: string): string {
  const dir = "supabase/migrations/";
  const files = readdirSync(new URL(dir, root)).filter((f) => f.endsWith(".sql")).sort();
  const def = new RegExp(
    `create(?: or replace)? function public\\.${name}\\([\\s\\S]*?\\bas\\s+(\\$[a-z_]*\\$)([\\s\\S]*?)\\1`,
    "gi",
  );
  let body = "";
  for (const f of files) for (const m of readRoot(dir + f).matchAll(def)) body = m[2];
  assert.ok(body, `no migration defines public.${name}`);
  return body.replace(/\s+/g, " ").toLowerCase();
}

test("reminders: the newest queue_event_reminders asks for Going and Interested, still only people let in", () => {
  const q = newestBody("queue_event_reminders");
  assert.match(q, /r\.status in \('going',\s*'maybe'\)/);
  assert.doesNotMatch(q, /'no'/);
  assert.match(q, /event_audience_ok\(e\.id, r\.user_id\)/);
});

test("taken out: kept out until let back in, upcoming RSVPs and requests go, check-ins stay", () => {
  // Cannot RSVP, ask to go or check in yourself: the rule every door asks.
  assert.match(newestBody("event_part_state"), /org_removals[\s\S]*'kept_out'/);
  // Nor can an officer mark you as here, at the host club.
  const mark = newestBody("event_checkin_mark");
  assert.match(mark, /org_removals/);
  assert.match(mark, /blocks/);
  // Until it lets you back in: joining again spends the removal.
  assert.match(newestBody("org_members_clear_removal_on_join"), /delete from public\.org_removals/);
  // RSVPs to events not ended and not hidden go (hidden ones keep theirs, section 8).
  const drop = newestBody("org_members_drop_club_access");
  assert.match(drop, /delete from public\.rsvps[\s\S]*ends_at > now\(\)[\s\S]*deleted_at is null/);
  // Requests the same.
  assert.match(newestBody("org_removals_drop_event_requests"), /ends_at > now\(\)[\s\S]*deleted_at is null/);
  // Neither touches check-ins.
  assert.doesNotMatch(drop, /event_checkins/);
});

// 5f: a hidden event's check-ins are kept for good (call 14; the officer
// tools refuse a hidden event since 20261215200000).
const HIDDEN_KEPT =
  "its RSVPs and check-ins stay, and so does the event in who came. After that its check-ins can't be marked, taken off or cleared.";

test("5f says a hidden event's check-ins can't be changed, in both copies", () => {
  assert.ok(plain(md).includes(HIDDEN_KEPT), "text file");
  assert.ok(plain(page("sections-4-5-c.tsx")).includes(HIDDEN_KEPT), "page");
});
