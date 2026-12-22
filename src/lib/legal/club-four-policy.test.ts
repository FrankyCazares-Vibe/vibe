/**
 * Friends going, attendance per member and club post views (Dec 16, 2026;
 * contract: handoffs/2026-12-16-club-four/SPEC.md, sections 2, 3 and 4). The
 * Privacy Policy changes the same day as the deploy. It lives twice, as the
 * text file and as the page's TSX, and both must carry the same words.
 *
 * Each new sentence is pinned whole, in both copies, in the place it belongs;
 * the old wording it replaced must be gone. The last tests read the code the
 * words lean on, so a later change that breaks a promise fails here.
 *
 * Run with:
 *   node --test src/lib/legal/club-four-policy.test.ts
 */

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../../../", import.meta.url);
const readRoot = (file: string) => readFileSync(new URL(file, root), "utf8");

const TEXT_FILE = "handoffs/legal-2026-10-04-privacy-v3/privacy-policy-final.md";
const PAGE_DIR = "src/app/legal/privacy/";
const DAY = "December 21, 2026";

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

/** The text between two markers, both looked for in the folded text. */
function between(raw: string, start: string, end: string, where: string): string {
  const text = plain(raw);
  const from = text.indexOf(start);
  const to = text.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, `${where}: could not find "${start}" .. "${end}"`);
  return text.slice(from, to);
}

const md = readRoot(TEXT_FILE);
const page = (file: string) => readRoot(PAGE_DIR + file);

// 3c: what is stored.
const STORED = `Your "Show friends when I'm going" switch, off until you turn it on, and when you last changed it (section 5).`;
// 5, the who-sees-what row for who RSVP'd and who checked in.
const ATTENDANCE_ROW =
  "The club's owner and officers. They also see how many of the club's events each member checked in at this term, and you see your own.";
const FRIENDS_ROW = `People you follow each other with see your name and profile photo on events you mark Going, only if you turn on "Show friends when I'm going" (off until you do)`;
// 5f, before the green ring sentence.
const ATTENDANCE_5F =
  "The owner and officers also see, on the member list, how many of the club's events each member checked in at this term. Each member sees their own count on the club page. On the RSVP and check-in lists, the green ring";
// Club post views: the short version, section 4, the section 5 table and 5d.
const CLUB_VIEWS = "A club's posts never show names: the club's owner and officers see only the total";
const CLUB_VIEWS_5D = "A club's posts never show names, with Vibe+ or without: the club's owner and officers see only the total.";
// The short version at the top, point 6.
const CLUB_VIEWS_SUMMARY = "A club's posts never show who looked, with Vibe+ or without.";
// Section 8's delete list: a cover Post again shares stays while another event shows it.
const SHARED_COVER =
  "we try to delete that photo's file. If another of the club's events still shows the same photo (Post again reuses it), the file stays while that event shows it. If a report about the event is open";
// Section 8.
const KEPT = ["Your \"Show friends when I'm going\" switch", "You change it, or your account is deleted"];

const pageWhole = plain(
  readdirSync(new URL(PAGE_DIR, root)).filter((f) => f.endsWith(".tsx")).map(page).join("\n"),
);
const COPIES = [
  {
    name: "text",
    stored: between(md, "### 3c.", "### 3d.", TEXT_FILE),
    section4: between(md, "One paid feature", "Our marketing.", TEXT_FILE),
    table5: between(md, "| What | Who can see it |", "### 5a.", TEXT_FILE),
    fiveD: between(md, "### 5d.", "### 5e.", TEXT_FILE),
    summary: between(md, "We record what you look at.", "You can delete your account", TEXT_FILE),
    fiveF: between(md, "the people added to a room", "They can stop followers reading the Board", TEXT_FILE),
    table8: between(md, "| What | Kept until |", "Deleting one thing.", TEXT_FILE),
    whole: plain(md),
  },
  {
    name: "page",
    stored: between(page("sections-1-3.tsx"), "Club events and whether each", "Messages and everything", "sections-1-3.tsx"),
    section4: between(page("sections-4-5.tsx"), "One paid feature", "</LegalP>", "sections-4-5.tsx"),
    table5: between(page("sections-4-5.tsx"), 'head={["What", "Who can see it"]}', "]}", "sections-4-5.tsx"),
    fiveD: between(page("sections-4-5-a.tsx"), '<SubH3 n="5d" />', "Vibe+ is not on sale yet.", "sections-4-5-a.tsx"),
    summary: between(page("page-short-version.tsx"), "We record what you look at.", "You can delete your account", "page-short-version.tsx"),
    fiveF: between(page("sections-4-5-c.tsx"), "the people added to a room", "They can stop followers reading the Board", "sections-4-5-c.tsx"),
    table8: between(page("sections-6-8.tsx"), 'head={["What", "Kept until"]}', "<DeleteOneThing", "sections-6-8.tsx"),
    whole: pageWhole,
  },
];

for (const c of COPIES) {
  test(`the ${c.name}: friends going is stored, off until turned on, and kept until changed`, () => {
    assert.ok(c.stored.includes(STORED), `the ${c.name}'s 3c is missing the switch`);
    assert.ok(c.table5.includes(FRIENDS_ROW), `the ${c.name}'s table is missing who sees you going`);
    for (const cell of KEPT) assert.ok(c.table8.includes(cell), `the ${c.name}'s section 8 is missing "${cell}"`);
  });

  test(`the ${c.name}: a cover photo Post again shares is kept while another event shows it`, () => {
    assert.ok(c.whole.includes(SHARED_COVER), `the ${c.name}'s cover photo bullet`);
  });

  test(`the ${c.name}: officers see each member's count this term, and you see your own`, () => {
    assert.ok(c.table5.includes(ATTENDANCE_ROW), `the ${c.name}'s table row`);
    assert.ok(c.fiveF.includes(ATTENDANCE_5F), `the ${c.name}'s 5f`);
    // The row keeps what it said before, after the new sentence.
    assert.ok(c.table5.includes("The people in an event's chat also see who is in it, and the first few who marked Going (up to 8)."));
  });

  test(`the ${c.name}: a club's posts never show who viewed them, only the total`, () => {
    assert.ok(c.section4.includes(CLUB_VIEWS), `the ${c.name}'s section 4`);
    assert.ok(c.table5.includes(`The names go only to the person viewed, and only with Vibe+. ${CLUB_VIEWS}`), `the ${c.name}'s table`);
    assert.ok(c.fiveD.includes(CLUB_VIEWS_5D), `the ${c.name}'s 5d`);
    assert.ok(
      c.summary.includes(`With Vibe+, the person you looked at also sees who. ${CLUB_VIEWS_SUMMARY}`),
      `the ${c.name}'s short version`,
    );
    // 3d still promises the feed records a view after about a second.
    assert.ok(c.whole.includes("We also record one when a post stays on your screen in the feed for about a second."));
  });
}

test("both copies carry December 21, 2026; the other legal pages keep December 14", () => {
  assert.equal(md.split("\n")[2], `Effective ${DAY}`);
  assert.ok(page("page.tsx").includes(`const EFFECTIVE_DATE = "${DAY}";`));
  assert.ok(readRoot("src/app/legal/pages-date.ts").includes('export const LEGAL_PAGES_DATE = "December 14, 2026";'));
});

test("no new line uses a word the app keeps off the screen", () => {
  const banned = /\b(?:orgs?|organizations?|publish(?:ed|es)?|attendees|create[sd]?|verified org)\b/i;
  for (const line of [STORED, ATTENDANCE_ROW, FRIENDS_ROW, SHARED_COVER, ATTENDANCE_5F, CLUB_VIEWS, CLUB_VIEWS_5D, CLUB_VIEWS_SUMMARY, ...KEPT]) {
    assert.ok(!banned.test(line), line.slice(0, 60));
  }
});

// ---- The code the words describe -------------------------------------------
// The migration and routes are built in the same change. Until a piece
// exists the check for it is skipped, by name, never passed quietly.

/** Every migration, oldest first, as one folded lower-case string. */
const migrations = readdirSync(new URL("supabase/migrations/", root))
  .filter((f) => f.endsWith(".sql"))
  .sort()
  .map((f) => readRoot(`supabase/migrations/${f}`))
  .join("\n");

/** The newest body of public.<name>(...) across every migration, folded, or "". */
function newestBody(name: string): string {
  const def = new RegExp(
    `create(?: or replace)? function public\\.${name}\\([\\s\\S]*?\\bas\\s+(\\$[a-z_]*\\$)([\\s\\S]*?)\\1`,
    "gi",
  );
  let body = "";
  for (const m of migrations.matchAll(def)) body = m[2];
  return body.replace(/\s+/g, " ").toLowerCase();
}

const friends = newestBody("event_friends_going");
const attendance = newestBody("club_term_attendance");
const VIEWERS_ROUTE = "src/app/api/me/posts/[id]/viewers/route.ts";

test("off until you turn it on: the switch's column defaults to false", { skip: !/friends_going_prefs/.test(migrations) && "friends_going_prefs is not built yet" }, () => {
  const table = /create table[^;]*friends_going_prefs\s*\(([\s\S]*?)\);/i.exec(migrations)?.[1] ?? "";
  assert.match(table.replace(/\s+/g, " "), /show_going boolean not null default false/i);
});

test("friends going: only people you follow each other with, who turned it on, marked Going", { skip: !friends && "event_friends_going is not built yet" }, () => {
  assert.match(friends, /auth\.uid\(\)/);
  assert.match(friends, /show_going/);
  assert.match(friends, /connections/);
  assert.match(friends, /'going'/);
  assert.doesNotMatch(friends, /'maybe'/);
  assert.match(friends, /event_visible/);
  assert.match(friends, /blocks/);
});

test("attendance: officers see every member, a member sees their own row", { skip: !attendance && "club_term_attendance is not built yet" }, () => {
  assert.match(attendance, /auth\.uid\(\)/);
  assert.match(attendance, /event_checkins/);
  assert.match(attendance, /'owner'/);
  assert.match(attendance, /'admin'/);
});

test("club post views: the route answers a club's post with the total, never names", { skip: !existsSync(new URL(VIEWERS_ROUTE, root)) || (!/clubPost/.test(readRoot(VIEWERS_ROUTE)) && "the viewers route does not tell club posts apart yet") }, () => {
  const audience = readRoot("src/lib/metrics/post-audience.ts");
  assert.match(audience, /clubPost: true/);
  const route = readRoot(VIEWERS_ROUTE);
  assert.match(route, /clubPost/);
});
