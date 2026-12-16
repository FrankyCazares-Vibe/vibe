/**
 * By request events, events shown only to invited clubs, blocks by a club's
 * officers (call 13) and hiding an event after it ends or after people
 * checked in (call 14) change what the Privacy Policy, the Community
 * Guidelines and the delete-account page say. The policy lives twice, as the
 * text file and as the page's TSX, and both must carry the same words the
 * day the feature ships.
 *
 * Every new sentence is pinned whole, in both copies, and the old sentences
 * it replaced must be gone. The older pins (event-visibility, event-checkin,
 * event-covers, names-and-marks, message-safety) stay in their own tests.
 *
 * Run with:
 *   node --test src/lib/legal/event-requests-policy.test.ts
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../../../", import.meta.url);
const readRoot = (file: string) => readFileSync(new URL(file, root), "utf8");

const TEXT_FILE = "handoffs/legal-2026-10-04-privacy-v3/privacy-policy-final.md";
const PAGE_DIR = "src/app/legal/privacy/";

/**
 * One line, as a reader sees it: TSX entities and escapes decoded, section
 * links reduced to their words, Markdown bold dropped, line breaks folded.
 */
function plain(text: string): string {
  return text
    .replace(/\{" "\}/g, " ")
    .replace(/<Sec to="[^"]*">([^<]*)<\/Sec>/g, "$1")
    .replace(/&apos;/g, "'")
    .replace(/&ldquo;|&rdquo;|&quot;|\\u201c|\\u201d|“|”/g, '"')
    .replace(/\*\*/g, "")
    .replace(/\s+/g, " ")
    .replace(/\( /g, "(");
}

/** The page's copy: every TSX file the privacy page is built from. */
function pageCopy(): string {
  return readdirSync(new URL(PAGE_DIR, root))
    .filter((f) => f.endsWith(".tsx"))
    .sort()
    .map((f) => readRoot(PAGE_DIR + f))
    .join("\n");
}

const COPIES: ReadonlyArray<readonly [string, () => string]> = [
  [TEXT_FILE, () => readRoot(TEXT_FILE)],
  [`${PAGE_DIR}*.tsx`, pageCopy],
];

// Design section 5, word for word (P1 to P11). Table rows are pinned cell
// by cell: the text file writes "| a | b |", the page writes two strings.
const NEW_LINES = [
  // P1, section 1.
  'In the app itself, they can also see the events a club marks "Members only" or shows only to clubs it invites (section 5b).',
  // P2, 3c.
  'Club events and whether each is marked "Members only", shown only to clubs it invites (and which ones) or By request, the cover photo and the icon its club picked for it, your RSVPs (Going or Interested), your requests to go to By request events and whether each is waiting, approved or declined, with when you asked and when it was answered, and personal calendar entries.',
  "If a club deletes an event after it ends, or after people checked in, the event is hidden and your check-in stays (section 8).",
  // P3, 3f.
  "When someone asks to go to a club's By request event, its owner and officers get a notice that names the event, not the person. When the club approves your request, the notice says you are in and names the club or no one, never the officer. A decline sends no notice.",
  // P4, the section 5 table.
  "A club's follower list, who RSVP'd to its events, who asked to go to its By request events and who checked in at them",
  'Any signed-in account, except an event its club marks "Members only", which only the club\'s members see, or shows only to clubs it invites, which only the members of those clubs and of the club see. An event the club deleted after it ended, or after people checked in, only its owner and officers see',
  "Your request to go to a By request event",
  "You, and the club's owner and officers. Nobody else sees who asked or how many did",
  "Which clubs an event invites",
  "The club's owner and officers. A member of an invited club sees that their club is invited",
  // P5, 5a and its Blocks paragraph.
  "These need a signed-in account, or more (5b to 5g): your reposts, follower and following lists, chats, RSVP lists, requests to go, event check-in lists and member lists.",
  // The sentence after it (being taken out, Dec 15, 2026) and "You still see
  // the events any student sees." are pinned in term-rules-policy.test.ts.
  "If a club's owner or one of its officers blocks you, you cannot RSVP, ask to go or check in at that club's events while the block stands, and your RSVPs and requests for its upcoming events are taken off.",
  // P7, 5e.
  'An event marked "Members only", or shown only to clubs the club invites, cannot be shared on the Board, and a follower never sees one there.',
  // P8, 5f.
  "who RSVP'd to the club's events and, for an event marked By request, who asked to go, with Approve and Decline;",
  'At an event marked "Members only", only members can check themselves in; at one shown only to invited clubs, only members of those clubs and of the club can; at one marked By request, only people in the club or approved to go can. This list covers every event since the term began (January 1 or August 1), including events the club deleted after they ended or after people checked in;',
  "They can approve or decline a request to go, and approve one they declined. Deleting an event that has ended, or one people checked in at, hides it from everyone else and deletes its chat; its RSVPs and check-ins stay, and so does the event in who came.",
  // P10, section 9 (the delete-everything list).
  "your follows, message requests, requests to go, club memberships and titles, RSVPs, event check-ins, blocks and mutes, club mutes included;",
  // P11, section 11.
  "Before someone who is not in the club RSVPs, asks to go or checks in at an unchecked club's event, Vibe tells them that its officers can see their name.",
];

// P6: the whole 5b bullet. Pinned on its own so the section test can find it.
const FIVE_B =
  'Club events, with Going and Interested totals and, once at least 5 people have checked in at one, how many did. One exception: an event its club marks "Members only", which only its members see. Only they can RSVP to it or check themselves in. A club can also show an event only to clubs it invites: then only the members of those clubs and of the club see it, RSVP to it or check themselves in. On an event marked By request, people who are not in the club tap Ask to go instead of Going. Only the club\'s owner and officers see who asked, and you see only your own request. If they approve it, you are Going and Vibe tells you. Without an approval you cannot check yourself in at its door. Someone the club took out, or one of its owner or officers blocked, still sees the events any student sees, but cannot RSVP, ask to go or check in at the club\'s events. An event\'s cover photo is shown to whoever can see the event.';

// P9: the section 8 table, "Kept until" cells.
const SECTION_8 = [
  "Deleted with the event, or when the club deletes the event after it ends or after people checked in (the event itself is then hidden, not deleted). It closes to new messages 7 days after the event ends",
  'You take yours back, or the event, the club or your account is deleted. For an upcoming event, also when the club takes you out, when you leave the club and the event is marked "Members only", or when the club marks it "Members only" while you are not a member; also when one of its owner or officers blocks you, or, for an event shown only to clubs it invites, when you are no longer in the club or any of those clubs (you leave or are taken out of one, or the club changes the list). An event the club deletes after it ends, or after people checked in, keeps its RSVPs',
  "Requests to go",
  "You take yours back while it waits, or the event, the club or your account is deleted, or the club deletes the event after it ends or after people checked in. Otherwise an approval or a decline is kept, also after the event ends: an approval keeps you Going, a decline means you cannot ask again for that event. If you were already going when the club made the event By request, or when you left the club, Vibe stores an approval for you so you stay Going. If the club stops making the event By request, a waiting request becomes Going if you can still go, and the rest are deleted. For an upcoming event, also when the club takes you out, when one of its owner or officers blocks you, or, for an event shown only to clubs it invites, when you are no longer in the club or any of those clubs",
  "The clubs an event invites",
  "An owner or officer takes a club off the list, or the event or the club is deleted",
  "You remove yours, the club's owner or an officer takes it off or clears the event's check-ins, or the club, your account or the account that made the event is deleted. When the club deletes an event after it ends, or after people checked in, the event is hidden and keeps its check-ins. Leaving the club, or being taken out of it, does not remove them. Nor does a block",
  "An owner or officer cancels the event before it ends and before anyone checked in, or the club or the account that made it is deleted. An event the club deletes after it ends, or after people checked in, is hidden instead: only the club's current owner and officers still see it, in who came, and you still see your own check-in at it in Settings. It stays until the club or the account that made it is deleted",
];

// P10, "What Vibe does not delete yet". The page's copy of this list lives
// in sections-6-8-delete.tsx, which this build's legal batch does not own.
const NOT_DELETED_YET =
  "A request to go to an event once the club's owner or officers have answered it. While it is still waiting you can take it back. If the club declines it, you cannot ask again for that event. It goes when the event, the club or your account is deleted, or when the club deletes the event after it ends or after people checked in.";

// The sentences the new ones replaced. Each must be gone from both copies.
const OLD_LINES = [
  'In the app itself, they can also see the events a club marks "Members only" (section 5b).',
  "who RSVP'd to its events and who checked in at them",
  "RSVP lists, event check-in lists",
  'An event marked "Members only" cannot be shared on the Board',
  "who RSVP'd to the club's events;",
  "Deleted with the event. It closes to new messages",
  "the event's check-ins, or the event, the club or your account is deleted",
  "An owner or officer cancels the event, or the club or the account that made it is deleted",
  "RSVPs or checks in at an unchecked club's event",
];

/** The text between two markers, folded to one line. */
function between(text: string, start: string, end: string, where: string): string {
  const from = text.indexOf(start);
  const to = text.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, `${where}: could not find "${start}" .. "${end}"`);
  return plain(text.slice(from, to));
}

for (const [name, read] of COPIES) {
  test(`${name} carries every new By request, invited-club, block and hide line`, () => {
    const text = plain(read());
    for (const line of [...NEW_LINES, FIVE_B, ...SECTION_8]) {
      assert.ok(text.includes(line), `${name} is missing "${line.slice(0, 120)}"`);
    }
  });

  test(`${name} no longer carries the lines they replaced`, () => {
    const text = plain(read());
    for (const line of OLD_LINES) {
      assert.ok(!text.includes(line), `${name} still says "${line}"`);
    }
  });
}

test("5b carries the By request bullet in both copies", () => {
  const md = between(readRoot(TEXT_FILE), "### 5b.", "### 5c.", TEXT_FILE);
  const page = between(pageCopy(), '<SubH3 n="5b" />', '<SubH3 n="5c" />', PAGE_DIR);
  for (const [name, b] of [["text", md], ["page", page]] as const) {
    assert.ok(b.includes(FIVE_B), `the ${name}'s 5b is missing the By request bullet`);
  }
});

test("section 8 carries the new keep-until cells in both copies", () => {
  const md = between(readRoot(TEXT_FILE), "\n## 8. ", "\n## 9. ", TEXT_FILE);
  const file = `${PAGE_DIR}sections-6-8.tsx`;
  const page = between(readRoot(file), "<SectionH2 n={8} />", "<DeleteOneThing />", file);
  for (const [name, s] of [["text", md], ["page", page]] as const) {
    for (const cell of SECTION_8) {
      assert.ok(s.includes(cell), `the ${name}'s section 8 is missing "${cell.slice(0, 80)}"`);
    }
  }
});

test("the text file lists an answered request to go under what Vibe does not delete yet", () => {
  const md = between(readRoot(TEXT_FILE), "What Vibe does not delete yet", "\n## 10. ", TEXT_FILE);
  assert.ok(md.includes(`- ${NOT_DELETED_YET}`), "section 9 is missing the request-to-go bullet");
  // Right after the join-request bullet, as design section 5 P10 places it.
  assert.ok(md.includes(`you can ask again after 14 days. - ${NOT_DELETED_YET}`), "not after the join-request bullet");
});

test("the page lists an answered request to go under what Vibe does not delete yet", () => {
  const page = plain(readRoot(`${PAGE_DIR}sections-6-8-delete.tsx`));
  assert.ok(page.includes(NOT_DELETED_YET), "sections-6-8-delete.tsx is missing the request-to-go bullet");
});

test("the Community Guidelines remind before asking to go at an unchecked club", () => {
  const text = plain(readRoot("src/app/legal/community/page.tsx"));
  assert.ok(
    text.includes(
      "If you're not in an unchecked club, Vibe reminds you that its officers can see your name before you RSVP, ask to go or check in at one of its events.",
    ),
  );
  assert.ok(!text.includes("before you RSVP or check in at one of its events"));
});

test("the delete-account page names requests to go among what goes", () => {
  const text = plain(readRoot("src/app/legal/delete-account/page.tsx"));
  assert.ok(text.includes("join requests and invites, requests to go, RSVPs, event check-ins and personal calendar entries"));
});

test("the live Terms still say nothing about events, so they need no change", () => {
  const terms = plain(readRoot("src/app/legal/terms/page.tsx"));
  assert.ok(!/RSVP|check-in|By request|events?\b/i.test(terms), "the Terms now mention events: review them");
});

test("no new line uses a word the app keeps off the screen", () => {
  const banned = /\b(?:orgs?|organizations?|publish(?:ed|es)?|attendees|create[sd]?|verified org)\b/i;
  for (const line of [...NEW_LINES, FIVE_B, ...SECTION_8, NOT_DELETED_YET]) {
    assert.ok(!banned.test(line), `"${line.slice(0, 80)}" uses a banned word`);
  }
});
