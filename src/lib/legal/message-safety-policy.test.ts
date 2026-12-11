/**
 * What the Privacy Policy says about message requests, the New message
 * requests switch, follows during a block and the counts kept on new
 * accounts (migration 20261202110000_message_requests_and_new_account_limits.sql,
 * src/lib/messages/requests.ts, src/lib/limits/new-account.ts). Sections 2,
 * 3c, 3d, 5e, 8 and 9 carry the words, in the text file and on the page.
 *
 * Each block reads the code the words describe, so a change to either side
 * fails here until the other side follows.
 *
 * Run with:
 *   node --test src/lib/legal/message-safety-policy.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const { MESSAGE_REQUESTS_SWITCH, DECLINE_CONFIRM, REQUEST_FIRST_LINE } = (await import(
  "../messages/requests.ts" as string
)) as typeof import("../messages/requests");
const { NEW_ACCOUNT_DAYS } = (await import("../limits/new-account.ts" as string)) as typeof import("../limits/new-account");

const root = new URL("../../../", import.meta.url);
const readRoot = (file: string) => readFileSync(new URL(file, root), "utf8");

/** One line, with the TSX entities and the Markdown bold written plainly. */
function plain(text: string): string {
  return text
    .replace(/\{" "\}/g, " ")
    .replace(/&apos;/g, "'")
    .replace(/&ldquo;|&rdquo;|&quot;/g, '"')
    .replace(/\*\*/g, "")
    .replace(/\s+/g, " ");
}

const TEXT_FILE = "handoffs/legal-2026-10-04-privacy-v3/privacy-policy-final.md";
const PAGE_DIR = "src/app/legal/privacy/";
const MIGRATION = "supabase/migrations/20261202110000_message_requests_and_new_account_limits.sql";
const sql = () => plain(readRoot(MIGRATION));

/** The text between two markers. */
function between(text: string, start: string, end: string, where: string): string {
  const from = text.indexOf(start);
  const to = text.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, `${where}: cannot find "${start}" then "${end}"`);
  return plain(text.slice(from, to));
}

/** The column names of a `create table if not exists public.<name>`. */
function columnsOf(table: string): string[] {
  const body = new RegExp(`create table if not exists public\\.${table} \\((.*?)\\);`).exec(sql())?.[1];
  assert.ok(body, `${MIGRATION} makes no public.${table}`);
  return body
    .split(/,(?![^(]*\))/)
    .map((part) => part.trim().split(" ")[0])
    .filter((word) => /^[a-z_]+$/.test(word) && !["primary", "check", "unique", "constraint"].includes(word))
    .sort();
}

// Each line by section, with the file of the page that holds it. Phrases
// cross no link and no tag, so they read the same in both copies.
const SECTIONS: ReadonlyArray<{ name: string; md: [string, string]; page: [string, string, string]; says: string[] }> = [
  {
    name: "section 2",
    md: ["\n## 2. ", "\n## 3. "],
    page: ["sections-1-3.tsx", "<SectionH2 n={2} />", "<SectionH2 n={3} />"],
    says: ["The limits on new accounts and on message requests are the same for every account, verified or not"],
  },
  {
    name: "section 3c",
    md: ["\n### 3c. ", "\n### 3d. "],
    page: ["sections-1-3.tsx", '<SubH3 n="3c" />', "<Section3d />"],
    says: [
      "who asked whom, the chat, when, whether and when the one text was sent, and when a request was declined.",
      // Starting a direct chat with the sender ends a decline (dm_start).
      "A request's record is deleted when the person asked accepts, replies or starts a direct chat with the sender. A decline is kept 30 days",
      "your New message requests setting and when you last changed it",
    ],
  },
  {
    name: "section 3d",
    md: ["\n### 3d. ", "\n### 3e. "],
    page: ["sections-1-3-b.tsx", '<SubH3 n="3d" />', "</LegalUL>"],
    says: [
      "in an account's first 7 days we count its new follows and its new chats with people it is not connected with, one count each per day, kept under the account's ID. A day ends at midnight UTC.",
      "We delete each count within three days.",
    ],
  },
  {
    name: "section 5e",
    md: ["\n### 5e. ", "\n### 5f. "],
    page: ["sections-4-5-b.tsx", '<SubH3 n="5e" />', "<LegalTable"],
    says: [
      "Until you accept or reply, they can send one text, with no photos or files.",
      // A decline holds for its 30 days even after the sender follows back,
      // until the person who declined starts a direct chat with them. Their
      // switch still applies to the one who declined, but only while the two
      // aren't connected (dm_start; see "5e's caveat" below).
      "If you decline, they cannot ask you again for 30 days, even if they follow you. You can still message them, unless they've turned off New message requests and you aren't connected. If you start a direct chat with them, the 30 days end.",
      // With the switch off, a first text is refused in a chat opened earlier
      // too, and the sender is told they can't message. The switch's help
      // ends on the same "stay" line, so it follows the clause directly.
      "you can turn off New message requests. Then people you are not connected with cannot start a chat with you or send you a request, even in a chat they started before you turned it off. The chats and requests you already have stay. If they try, Vibe tells them they can't message you.",
      // A decline also stops the sender adding you to a group chat.
      "In a group chat, a person you are connected with can add you with no request first, unless you declined their request and those 30 days have not ended.",
      "While the block lasts, neither of you can follow the other.",
    ],
  },
  {
    name: "section 8",
    md: ["\n## 8. ", "\n## 9. "],
    page: ["sections-6-8.tsx", "<SectionH2 n={8} />", "<DeleteOneThing />"],
    says: [
      "Six things are deleted on a schedule today",
      "a declined message request, 30 days after the decline",
      "The person asked accepts, replies or starts a direct chat with the sender, or the chat or either account is deleted. A decline is kept 30 days",
    ],
  },
  {
    name: "section 9",
    md: ["\n## 9. ", "\n## 10. "],
    page: ["sections-9-10.tsx", "<SectionH2 n={9} />", "<SectionH2 n={10} />"],
    says: ["your follows, message requests, requests to go, club memberships and titles"],
  },
];

test("both copies carry each message-safety line, in its own section", () => {
  const md = readRoot(TEXT_FILE);
  for (const s of SECTIONS) {
    const text = between(md, s.md[0], s.md[1], TEXT_FILE);
    const [file, from, to] = s.page;
    const page = between(readRoot(PAGE_DIR + file), from, to, file);
    for (const phrase of s.says) {
      assert.ok(text.includes(phrase), `the text's ${s.name} is missing "${phrase}"`);
      assert.ok(page.includes(phrase), `the page's ${s.name} (${file}) is missing "${phrase}"`);
    }
  }
});

// 3c names every column of a request, and nothing else is kept with it.
test("a message request keeps what 3c lists, and the switch keeps its value and when it changed", () => {
  assert.deepEqual(
    columnsOf("dm_requests"),
    ["channel_id", "closed_at", "created_at", "recipient_id", "sender_id", "state", "text_sent_at"],
    "a request keeps something new: update 3c",
  );
  assert.deepEqual(columnsOf("message_request_prefs"), ["requests_on", "updated_at", "user_id"], "update 3c");
  const route = plain(readRoot("src/app/api/me/message-requests/route.ts"));
  assert.ok(route.includes("{ user_id: user.id, requests_on: body.on, updated_at: new Date().toISOString() }"));
  // Both tables are private and go with either account.
  const s = sql();
  for (const table of ["dm_requests", "message_request_prefs"]) {
    assert.ok(s.includes(`revoke all on public.${table} from public, anon, authenticated;`), table);
  }
  assert.ok(s.includes("sender_id uuid not null references public.users(id) on delete cascade"));
  assert.ok(s.includes("recipient_id uuid not null references public.users(id) on delete cascade"));
  assert.ok(s.includes("channel_id uuid not null references public.channels(id) on delete cascade"));
});

// 3c, 5e and 8: accepting or replying ends a request; a decline lasts 30
// days, then the daily purge (both crons) deletes it. The person who declined
// starting a direct chat with the sender ends it sooner.
test("a request ends on accept or reply, and a decline goes 30 days on, with the daily purge", () => {
  const s = sql();
  const start = between(s, "create or replace function public.dm_start(p_actor uuid, p_target uuid)", "$$;", MIGRATION);
  const made = start.indexOf("insert into public.channels (type, name) values ('dm', '') returning id into v_channel;");
  const ends = start.indexOf("delete from public.dm_requests q where q.sender_id = p_target and q.recipient_id = p_actor;");
  assert.ok(made >= 0 && ends > made, "a new direct chat from the person asked ends their request or decline (3c, 5e, 8)");
  const accepted = between(s, "create or replace function public.dm_requests_member_accepted()", "$$;", MIGRATION);
  assert.ok(accepted.includes("delete from public.dm_requests q where q.recipient_id = new.user_id"), "accepting deletes it");
  const sent = between(s, "create or replace function public.dm_requests_message_sent()", "$$;", MIGRATION);
  assert.ok(sent.includes("if new.user_id = r.recipient_id then delete from public.dm_requests q"), "a reply deletes it");
  assert.ok(sent.includes("message = 'request_one_text'"), "one text");
  assert.ok(sent.includes("if new.media_url is not null or new.media_kind is not null or new.attachment_id is not null"), "no files");
  const purge = between(s, "create or replace function public.rate_limits_purge()", "$purge$ $f$;", MIGRATION);
  assert.ok(purge.includes("delete from public.dm_requests where state = 'declined' and closed_at < now() - interval '30 days';"));
  assert.ok(purge.includes("delete from public.rate_limits where window_start < now() - interval '1 day';"), "3d's three days");
  for (const cron of ["src/app/api/cron/waitlist-purge/route.ts", "src/app/api/cron/school-checkin/route.ts"]) {
    assert.ok(readRoot(cron).includes('.rpc("rate_limits_purge")'), `${cron} runs the purge`);
  }
  assert.ok(readRoot("vercel.json").includes('"path": "/api/cron/waitlist-purge"'), "the purge runs daily");
});

// 5e's caveat: the switch stops only people who aren't connected, so the
// person who declined can still message a sender they now follow both ways.
test("5e's caveat: dm_start reads the switch only when the two aren't connected", () => {
  const start = between(sql(), "create or replace function public.dm_start(p_actor uuid, p_target uuid)", "$$;", MIGRATION);
  const connected = start.indexOf("if v_connected then");
  const otherwise = start.indexOf(" else ", connected);
  const theSwitch = start.indexOf("where p.user_id = p_target and not p.requests_on");
  assert.ok(connected >= 0 && otherwise > connected, "dm_start no longer asks whether the two are connected: update 5e");
  // The "end if;" that closes "if v_connected then ... else ...", counting
  // the ifs nested inside it.
  let depth = 0;
  let closes = -1;
  for (const m of start.slice(connected).matchAll(/\bend if;|\belsif\b|\bif\b/g)) {
    if (m[0] === "end if;") depth -= 1;
    else if (m[0] === "if") depth += 1;
    if (depth === 0) {
      closes = connected + (m.index ?? 0);
      break;
    }
  }
  assert.ok(
    theSwitch > otherwise && closes > theSwitch,
    "dm_start reads the switch for connected people too: update 5e's \"and you aren't connected\"",
  );
  assert.equal(start.split("not p.requests_on").length - 1, 1, "dm_start reads the switch in one place");
  for (const [where, text] of [
    ["text", plain(readRoot(TEXT_FILE))],
    ["page", plain(readRoot(`${PAGE_DIR}sections-4-5-b.tsx`))],
  ] as const) {
    assert.ok(
      !text.includes("You can still message them, unless they've turned off New message requests. "),
      `the ${where}'s 5e still leaves out "and you aren't connected"`,
    );
  }
});

// 3d: the two new-account counts, per account and per UTC day, first 7 days.
test("new accounts are counted per account and per UTC day, for 7 days, the same for everyone", () => {
  const s = sql();
  assert.equal(NEW_ACCOUNT_DAYS, 7);
  for (const key of ["'new-follows:' || new.follower_id::text", "'new-chats:' || new.user_id::text"]) {
    assert.ok(s.includes(`values (${key}, date_trunc('day', now(), 'UTC'), 1)`), key);
  }
  assert.equal((s.match(/u\.created_at > now\(\) - interval '7 days'/g) ?? []).length, 2, "both counts run 7 days");
  // Section 2: nothing in these rules reads the school email check.
  assert.ok(!/school_verified|open_access/.test(s), "a rule here reads the check: update section 2");
});

// 5e: the words on the screens are the policy's words.
test("5e uses the screens' own words for requests and the switch", () => {
  assert.equal(REQUEST_FIRST_LINE, "One text until they accept or reply.");
  assert.equal(
    DECLINE_CONFIRM,
    "Decline this request? They can't ask again for 30 days. You can still message them, unless they've turned off New message requests.",
  );
  assert.equal(MESSAGE_REQUESTS_SWITCH.label, "New message requests");
  assert.equal(
    MESSAGE_REQUESTS_SWITCH.help,
    "When this is off, people you're not connected with can't start a chat with you or send you a request, even in a chat they started before you turned it off. The chats and requests you already have stay.",
  );
  // The switch's help says what 5e says, in both copies: its first sentence
  // is 5e's clause with the short forms written out, and its second is 5e's
  // own words.
  const [first, stay, ...more] = MESSAGE_REQUESTS_SWITCH.help.split(/(?<=\.) /);
  assert.ok(first && stay && more.length === 0, "two sentences");
  const clause = first
    .replace(/^When this is off, /, "")
    .replace(/you're/g, "you are")
    .replace(/can't/g, "cannot");
  const fiveE = SECTIONS.find((s) => s.name === "section 5e");
  assert.ok(fiveE);
  const md = between(readRoot(TEXT_FILE), fiveE.md[0], fiveE.md[1], TEXT_FILE);
  const page = between(readRoot(PAGE_DIR + fiveE.page[0]), fiveE.page[1], fiveE.page[2], fiveE.page[0]);
  for (const [where, text] of [["text", md], ["page", page]] as const) {
    assert.ok(text.includes(`turn off New message requests. Then ${clause}`), `the ${where}'s 5e doesn't say "${clause}"`);
    assert.ok(text.includes(stay), `the ${where}'s 5e doesn't say "${stay}"`);
  }
  // A follow during a block is refused by the database itself.
  assert.ok(sql().includes("and (not public.is_blocked_either_way(follower_id, following_id)))"));
});
