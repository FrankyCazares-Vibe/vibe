/**
 * The Privacy Policy describes the Club log (Dec 7, 2026; migration
 * supabase/migrations/20261207120000_club_log.sql, design
 * vibe-marketing/design-boards/2026-12-06-posting/ROUND4.md). Any change to
 * what Vibe keeps or shows changes the policy the same day, and the policy
 * lives twice (the text file and the page's TSX), so both must say it.
 *
 * The code facts each line leans on are checked here too, so the policy and
 * the table cannot drift apart: who reads it, the year, "A former officer",
 * and that a line has no slot for a post's words.
 *
 * Run with:
 *   node --test src/lib/legal/club-log-policy.test.ts
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../../../", import.meta.url);
const readRoot = (file: string) => readFileSync(new URL(file, root), "utf8");

const TEXT_FILE = "handoffs/legal-2026-10-04-privacy-v3/privacy-policy-final.md";
const PAGE_DIR = "src/app/legal/privacy/";
const MIGRATION = "supabase/migrations/20261207120000_club_log.sql";

function plain(text: string): string {
  return text
    .replace(/\{" "\}/g, " ")
    .replace(/&apos;/g, "'")
    .replace(/&ldquo;|&rdquo;|&quot;|\\u201c|\\u201d/g, '"')
    .replace(/<Sec to="[^"]+">/g, "")
    .replace(/<\/Sec>/g, "")
    .replace(/<\/?strong>/g, "")
    .replace(/\*\*/g, "")
    .replace(/\(\s+/g, "(")
    .replace(/\s+/g, " ");
}

function pageCopy(): string {
  return readdirSync(new URL(PAGE_DIR, root))
    .filter((f) => f.endsWith(".tsx"))
    .sort()
    .map((f) => readRoot(PAGE_DIR + f))
    .join("\n");
}

const COPIES: ReadonlyArray<readonly [string, () => string]> = [
  ["the text", () => plain(readRoot(TEXT_FILE))],
  ["the page", () => plain(pageCopy())],
];

const PHRASES = [
  // The short version and section 3c.
  "The club's owner and officers can see which of them made it, in the Club log (section 5f).",
  "The Club log: what a club's owner and officers do with the club, and which of them did it (section 5f). It never records what members or followers read, open, tap or RSVP to.",
  // The section 5 table and the Board row: who wrote a club post is no longer hidden from officers.
  "A club's Club log: what its owner and officers did with the club, and which of them did it",
  "The club's owner and officers can see who wrote it, in the Club log.",
  "On the Board, the Club log shows the club's owner and officers who removed it.",
  // Section 5f: what it lists.
  "posting to the club's page, and editing or deleting those posts;",
  "posting an event, changing its time or place, cancelling it, starting check-in and marking people as here;",
  "posting to the Board and removing a message there;",
  "letting people into the club, making someone an officer, giving or changing a title, and removing a member or a follower;",
  "changing the club's name, picture, words or who can join.",
  // Who reads it, and that it is append-only.
  "Only the club's current owner and officers can see it. Someone who stops being an officer can no longer see it.",
  "Nobody can edit a line or delete one early: our database refuses it.",
  // What it never holds, words read live, people.
  "It never records what members or followers read, open, tap or RSVP to.",
  "It does not keep the words of a post or a Board message.",
  "When a post is deleted, its words are gone from the log too, and the line only says that a post was deleted.",
  "For letting people in and marking people as here, a line shows how many.",
  'If an officer deletes their account, their lines stay and read "A former officer".',
  "Each line is deleted a year after it was written, or sooner if the club is deleted.",
  // Section 8 and section 9.
  "a line in a club's Club log, a year after it was written (section 5f), and a hold on an old @username",
  "A line in a club's Club log",
  "Your lines in a club's Club log stay until their year is up",
];

for (const [name, read] of COPIES) {
  test(`${name} describes the Club log`, () => {
    const text = read();
    for (const phrase of PHRASES) assert.ok(text.includes(phrase), `${name} is missing "${phrase}"`);
  });

  test(`${name} says six things are deleted on a schedule`, () => {
    const text = read();
    assert.ok(text.includes("Six things are deleted on a schedule today"), name);
    assert.ok(!text.includes("Five things are deleted on a schedule"), `${name} still says five`);
  });
}

test("the Club log table matches what the policy promises", () => {
  const sql = readRoot(MIGRATION);
  // Officers' lines read "A former officer": the actor goes to null with the account.
  assert.ok(sql.includes("actor_id uuid references public.users (id) on delete set null"));
  // A person done-to who is gone reads "someone".
  assert.ok(sql.includes("target_user_id uuid references public.users (id) on delete set null"));
  // No slot for a post's or message's words.
  assert.ok(sql.includes("check (detail - array['title', 'time', 'place', 'fields', 'ended'] = '{}'::jsonb)"));
  // Append-only, and a year.
  assert.ok(sql.includes("raise exception 'club_log is append-only; UPDATE is refused'"));
  assert.ok(sql.includes("old.created_at < now() - interval '365 days'"));
  // Gone with the club.
  assert.ok(sql.includes("org_id uuid not null references public.orgs (id) on delete cascade"));
  // No client can read it: only the service role, behind the officer check.
  assert.ok(sql.includes("revoke all on table public.club_log from public, anon, authenticated, service_role;"));
  assert.ok(sql.includes("grant select, insert, delete on table public.club_log to service_role;"));
  const read = readRoot("src/lib/club-log/read.ts");
  assert.ok(read.includes('const OFFICER_ROLES = new Set(["owner", "admin"]);'));
  // The words the policy quotes are the words the screen shows.
  const words = readRoot("src/lib/club-log/words.ts");
  assert.ok(words.includes('export const FORMER_OFFICER = "A former officer";'));
  // The daily job runs the purge.
  assert.ok(readRoot("src/app/api/cron/waitlist-purge/route.ts").includes("purgeOldClubLog(service)"));
});
