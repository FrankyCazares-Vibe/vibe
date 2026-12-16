/**
 * Event updates and handing a club over (Dec 14, 2026; contract:
 * handoffs/2026-12-14-event-updates-and-handover/SPEC.md) change what Vibe
 * stores and shows, so the Privacy Policy and the delete-account page change
 * the same day. The policy lives twice, as the text file and as the page's
 * TSX, and both must carry the same words.
 *
 * Every new sentence is pinned whole, in both copies, in the section it
 * belongs to. The old sentences it replaced must be gone.
 *
 * Run with:
 *   node --test src/lib/legal/updates-handover-policy.test.ts
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../../../", import.meta.url);
const readRoot = (file: string) => readFileSync(new URL(file, root), "utf8");

const TEXT_FILE = "handoffs/legal-2026-10-04-privacy-v3/privacy-policy-final.md";
const PAGE_DIR = "src/app/legal/privacy/";
const DELETE_PAGE = "src/app/legal/delete-account/page.tsx";
const DAY = "December 14, 2026";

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
const wholePage = readdirSync(new URL(PAGE_DIR, root))
  .filter((f) => f.endsWith(".tsx"))
  .sort()
  .map((f) => page(f))
  .join("\n");

type Section = { name: string; text: string; page: string; lines: string[] };

const SECTIONS: Section[] = [
  {
    name: "3c, what is stored",
    text: between(md, "### 3c.", "### 3d.", TEXT_FILE),
    page: between(page("sections-1-3.tsx"), '<SubH3 n="3c" />', "<Section3d />", "sections-1-3.tsx"),
    lines: [
      "Updates about an event: a short text a club's owner or an officer sends to the people who said Going. We store its words, who sent it, when, and how many people it reached. If it is removed, we also store who removed it and when.",
      "If a club's owner asks an officer to take the club over, we store who asked whom, when, and when the offer runs out. We also store when a club last changed owners. The Vibe team's admin tools show that date. No other screen does, but a signed-in account could still read it.",
    ],
  },
  {
    name: "3f, what a notification shows",
    text: between(md, "### 3f.", "### 3g.", TEXT_FILE),
    page: between(page("sections-1-3-c.tsx"), '<SubH3 n="3f" />', '<SubH3 n="3g" />', "sections-1-3-c.tsx"),
    lines: [
      "A club can also send an update about an event to the people who said Going. It lands in Otto and, with notifications and Event reminders on, on your device. With previews on, its notification can show the club's name and the start of its words.",
      "The notices about handing a club over name the club or no one, never a person. The officer who is asked sees who asked inside Club settings.",
    ],
  },
  {
    name: "the section 5 table, who sees it",
    text: between(md, "\n## 5. ", "### 5a.", TEXT_FILE),
    page: between(page("sections-4-5.tsx"), "<SectionH2 n={5} />", "<Sections5aTo5d />", "sections-4-5.tsx"),
    lines: [
      "An update a club sends about an event",
      "The people who said Going, and the club's owner and officers. It shows the club, not who sent it. The club's owner and officers can see who sent it, in the Club log",
      "An offer to hand over a club",
      "The club's owner and the officer who was asked. Once someone takes over, the Club log shows it",
    ],
  },
  {
    name: "5f, the people who run a club",
    text: between(md, "### 5f.", "### 5g.", TEXT_FILE),
    page: between(page("sections-4-5-c.tsx"), '<SubH3 n="5f" />', '<SubH3 n="5g" />', "sections-4-5-c.tsx"),
    lines: [
      "Updates about an event. The club's owner and officers can send a short update about an event to the people who said Going, including people who are not in the club. It comes from the club, and nobody can reply to it. It stays on the event for the people who said Going and for the club's owner and officers. Someone who says Going later sees the earlier ones too.",
      "The people who get it are not shown who sent it. The club's owner and officers can see that in the Club log. They also see how many people each update reached.",
      "The club's owner, an officer or the Vibe team can remove an update. It then goes from the event and from Otto for everyone, but we keep it, hidden (section 8). A notification already on someone's phone or computer can still show it.",
      "Handing the club over. The owner can ask one officer to become the owner. Only the two of them can see the offer. It stops working after 7 days. If the officer says yes, they become the owner and the old owner becomes an officer. The owner can call the offer off, and the officer can say no. A club the Vibe team has hidden cannot be handed over.",
      "Posts, events, updates and Board posts show the club, not the officer who made them.",
      "sending an update about an event, and removing one;",
      "handing the club to a new owner;",
      "It never shows the words of an update.",
      "gave a title or removed is shown by name, and so is a new owner.",
    ],
  },
  {
    name: "5h, reports",
    text: between(md, "### 5h.", "### 5i.", TEXT_FILE),
    page: plain(page("sections-4-5-d.tsx")),
    lines: [
      "When you report an event, the copy also holds the updates about it that you could see, with when each was sent and the account ID of who sent it.",
    ],
  },
];

SECTIONS.push(
  {
    name: "8, how long",
    text: between(md, "\n## 8. ", "\n## 9. ", TEXT_FILE),
    page: between(page("sections-6-8.tsx"), "<SectionH2 n={8} />", "<DeleteOneThing />", "sections-6-8.tsx"),
    lines: [
      "Deleted with the event, or when the club deletes the event after it ends or after people checked in. One that was removed is hidden from everyone and kept until then. If the account that sent it is deleted, the update stays, with the sender's name taken off. If the event was reported, the report keeps its copy",
      "The officer answers it, the owner calls it off or makes a new one in its place, either person leaves the club or changes role, the Vibe team hides the club, or the club or either account is deleted. It stops working after 7 days, but nothing deletes it on that day",
      // No clean-up job for old offers, so the count of scheduled deletes holds.
      "Six things are deleted on a schedule today",
    ],
  },
  {
    name: "9, deleting an account",
    text: between(md, "\n## 9. ", "\n## 10. ", TEXT_FILE),
    page: between(page("sections-9-10.tsx"), "<SectionH2 n={9} />", "<SectionH2 n={10} />", "sections-9-10.tsx"),
    lines: [
      "any offer to hand over a club that you made or were sent;",
      "each event takes everyone's RSVPs, check-ins and its whole chat with it, and the updates sent about it.",
      "If you sent an update about an event that was reported, the report can keep its words and your old account ID.",
      "such as titles you gave, followers you removed and updates you sent about an event someone else made, with your name taken off.",
      "While you're the only owner of a club with other people in it, you can't delete your account. Hand it to one of its officers first, in Club settings (section 5f).",
    ],
  },
);

for (const s of SECTIONS) {
  test(`both copies carry the new lines: ${s.name}`, () => {
    for (const line of s.lines) {
      assert.ok(s.text.includes(line), `the text is missing "${line.slice(0, 120)}"`);
      assert.ok(s.page.includes(line), `the page is missing "${line.slice(0, 120)}"`);
    }
  });
}

test("the delete-account page says where to hand a club over, and what goes and stays", () => {
  const text = plain(readRoot(DELETE_PAGE));
  for (const line of [
    "If you own a club that has other people in it, you can't delete your account yet. Hand it to one of its officers first, in Club settings.",
    "check-ins and its whole chat with it, and the updates sent about it.",
    "any offer to hand over a club that you made or were sent,",
    "If you sent an update about an event that was reported, the report can keep its words and that ID too.",
    "If your account is suspended or banned, or the Vibe team has hidden the club, email",
    "stay, with your name taken off. That includes updates you sent about an event someone else made.",
  ]) {
    assert.ok(text.includes(line), `missing "${line}"`);
  }
  assert.ok(!/message Vibe/i.test(text), "still says to message Vibe");
});

test("the lines they replaced are gone from both copies", () => {
  for (const [name, text] of [["text", plain(md)], ["page", plain(wholePage)]] as const) {
    assert.ok(!text.includes("Posts, events and Board posts show the club"), name);
    assert.ok(!text.includes("titles you gave and followers you removed, with"), name);
  }
});

// The policy has changed since (December 15, 2026: reminders for Interested
// and being taken out of a club), so its date may be later than DAY, never
// earlier. The delete-account page has not changed since: it keeps DAY.
test("the policy carries this day or a later one, and the delete-account page this day", () => {
  const top = /^Effective (.+)$/m.exec(md)?.[1]?.trim() ?? "";
  const effective = /const EFFECTIVE_DATE = "([^"]+)";/.exec(page("page.tsx"))?.[1] ?? "";
  assert.equal(top, effective, "the text's date line matches EFFECTIVE_DATE");
  assert.ok(Date.parse(effective) >= Date.parse(DAY), `${effective} is before ${DAY}`);
  assert.ok(readRoot("src/app/legal/pages-date.ts").includes(`export const LEGAL_PAGES_DATE = "${DAY}";`));
});

// The facts the lines lean on, so the policy and the tables can't drift apart.
test("the tables keep what the policy says they keep, for as long", () => {
  const sql = readRoot("supabase/migrations/20261215100000_event_updates_and_handover.sql").replace(/\s+/g, " ");
  for (const fact of [
    // An update goes with its event; its sender's name goes with the account.
    "event_id uuid not null references public.events (id) on delete cascade",
    "sent_by uuid references public.users (id) on delete set null",
    // No browser reads either table.
    "revoke all on public.event_updates from anon, authenticated, service_role;",
    "revoke all on public.org_handovers from anon, authenticated, service_role;",
    // An offer: 7 days, and gone when either person leaves or changes role.
    "expires_at timestamptz not null default now() + interval '7 days'",
    "references public.org_members (org_id, user_id) on delete cascade",
    "create trigger org_handovers_drop_on_role_change",
  ]) {
    assert.ok(sql.includes(fact), `the migration no longer says "${fact}"`);
  }
  // Nothing in the daily job clears offers: "nothing deletes it on that day".
  assert.ok(!/handover/i.test(readRoot("src/app/api/cron/waitlist-purge/route.ts")));
  // What a reader is sent has no slot for who sent it.
  assert.ok(!readRoot("src/lib/events/event-updates.ts").includes("sent_by"));
});

test("the Terms say nothing about updates or handing a club over, so they need no change", () => {
  const terms = plain(readRoot("src/app/legal/terms/page.tsx"));
  assert.ok(!/\bofficers?\b|\bhand(?:ing)? (?:the|a|your) club\b|\bupdates? about an event\b/i.test(terms));
});

test("no new line uses a word the app keeps off the screen", () => {
  const banned = /\b(?:orgs?|organizations?|publish(?:ed|es)?|attendees|create[sd]?)\b/i;
  for (const s of SECTIONS) {
    for (const line of s.lines) assert.ok(!banned.test(line), `"${line.slice(0, 80)}" uses a banned word`);
  }
});
