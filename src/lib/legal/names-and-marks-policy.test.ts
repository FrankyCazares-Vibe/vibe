/**
 * What the Community Guidelines and the Privacy Policy say about the two
 * marks, names, usernames, unchecked clubs and shared access codes, against
 * the code that makes each rule:
 *   - the marks: src/lib/profile/badge-marks.ts (a green ring for "School
 *     email confirmed", a gold seal for "Verified by Vibe");
 *   - names: src/lib/profile/name-rule.ts (the database runs the same rule);
 *   - usernames: src/lib/profile/handle.ts (reserved forms) and
 *     src/lib/profile/handle-hold.ts (the 90-day hold);
 *   - clubs from a setup link start unchecked, and only Verify club in the
 *     admin tools gives the seal; the RSVP line is
 *     src/lib/events/unchecked-club.ts;
 *   - shared access codes keep a private list of the accounts that used them.
 * The database half is supabase/migrations/20261202120000_safety_rules.sql.
 *
 * Each block reads the code the words describe, so a change to either side
 * fails here until the other side follows.
 *
 * Run with:
 *   node --test src/lib/legal/names-and-marks-policy.test.ts
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

const marks = (await import("../profile/badge-marks.ts" as string)) as typeof import("../profile/badge-marks");
const names = (await import("../profile/name-rule.ts" as string)) as typeof import("../profile/name-rule");
const handles = (await import("../profile/handle.ts" as string)) as typeof import("../profile/handle");
const holds = (await import("../profile/handle-hold.ts" as string)) as typeof import("../profile/handle-hold");
const unchecked = (await import("../events/unchecked-club.ts" as string)) as typeof import("../events/unchecked-club");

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
const MIGRATION = "supabase/migrations/20261202120000_safety_rules.sql";
const sql = () => plain(readRoot(MIGRATION));

function pageCopy(): string {
  return readdirSync(new URL(PAGE_DIR, root))
    .filter((f) => f.endsWith(".tsx"))
    .sort()
    .map((f) => readRoot(PAGE_DIR + f))
    .join("\n");
}

/** The text between two markers. */
function between(text: string, start: string, end: string, where: string): string {
  const from = text.indexOf(start);
  const to = text.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, `${where}: cannot find "${start}" then "${end}"`);
  return text.slice(from, to);
}

const community = () => plain(readRoot("src/app/legal/community/page.tsx"));

test("the Community Guidelines name the two marks by the words the screens show", () => {
  assert.equal(marks.SCHOOL_CHECK_LABEL, "School email confirmed");
  assert.equal(marks.CLUB_SEAL_LABEL, "Verified by Vibe");
  // Only the emailed school code draws the ring; only a club's verified flag draws the seal.
  assert.equal(marks.hasSchoolCheck({ school_verified: true }), true);
  assert.equal(marks.hasSchoolCheck({ school_verified: false, open_access: true } as never), false);
  assert.equal(marks.clubHasSeal(true), true);
  assert.equal(marks.clubHasSeal(false), false);
  // "The same rules and the same limits apply either way": no rule here reads the check.
  assert.ok(!/school_verified|open_access/.test(sql()), "a safety rule reads the school check: update the Community Guidelines");
  const text = community();
  for (const phrase of [
    'A green ring that says "School email confirmed" means someone using the account typed a code we sent to their IU or Purdue email.',
    "It doesn't prove who they are, that they're a student, or how old they are.",
    "The same rules and the same limits apply either way, with one exception: to own or run a club, you need a confirmed school email.",
    "Vibe draws two marks beside a name, never inside it.",
    'A gold seal says "Verified by Vibe": a founder checked that club.',
  ]) {
    assert.ok(text.includes(phrase), `Community Guidelines: ${phrase}`);
  }
});

test("a club from a setup link starts unchecked, and only Verify club in the admin tools gives the seal", () => {
  const s = sql();
  assert.ok(s.includes("execute replace(def, 'p_campus, l.checked)', 'p_campus, false)');"), "setup links make unchecked clubs");
  const verify = readRoot("src/app/api/admin/orgs/[slug]/verify/route.ts");
  assert.ok(verify.includes("requirePlatformAdmin()"), "only the founders' admin tools");
  assert.ok(verify.includes('action: verified ? "org_verify" : "org_unverify"'), "the step is logged");
  assert.equal(unchecked.UNCHECKED_CLUB_LINE, "Vibe hasn't checked this club. Its officers can see your name.");
  assert.ok(
    community().includes(
      "A club made with a setup link starts unchecked, with no seal, until a founder checks it. If you're not in an unchecked club, Vibe reminds you that its officers can see your name before you RSVP, ask to go or check in at one of its events.",
    ),
  );
  for (const [name, copy] of [["text", plain(readRoot(TEXT_FILE))], ["page", plain(pageCopy())]] as const) {
    for (const phrase of [
      'The new club starts unchecked, with no "Verified by Vibe" seal, until a founder checks it and taps Verify club in the admin tools. That step is logged.',
      "Vibe tells them that its officers can see their name.",
      'A club that Vibe has checked also shows a gold seal that says "Verified by Vibe"',
      'the green ring that says "School email confirmed"',
    ]) {
      assert.ok(copy.includes(phrase), `the ${name}: ${phrase}`);
    }
  }
});

test("the name rule refuses what the Community Guidelines say, and keeps a name already there", () => {
  for (const ok of ["José Ñuñez", "Maya 🎉", "Nguyễn Văn An"]) assert.equal(names.displayNameProblem(ok), null, ok);
  assert.equal(names.displayNameProblem("Maya ✓"), "mark", "a check mark");
  assert.equal(names.displayNameProblem("Maya ◯"), "mark", "a ring like the marks");
  assert.equal(names.displayNameProblem("Maya​x"), "hidden", "a hidden character");
  assert.equal(names.displayNameProblem("Maya Verified"), "claim", "says verified");
  assert.equal(names.displayNameProblem("Maya Official"), "claim", "says official");
  assert.equal(names.displayNameProblem("Vibe Team"), "claim", "part of the Vibe team");
  assert.equal(names.nameChangeRefused("Maya Verified", "Maya Verified"), false, "a name already there can stay");
  assert.ok(
    community().includes(
      "Use any language, accents, nicknames and emoji. A name can't copy those marks: no check marks, and no rings or seals like them. It can't hold hidden characters, and it can't say you're verified or official, or that you're part of the Vibe team.",
    ),
  );
  assert.ok(community().includes("These rules apply when you set or change a name or username. One you already have can stay."));
});

test("reserved usernames are the ones the Community Guidelines name, and one you have can stay", () => {
  assert.deepEqual(
    [...handles.RESERVED_HANDLE_WORDS],
    ["support", "admin", "admins", "administrator", "help", "helpdesk", "staff", "team"],
  );
  for (const reserved of ["vibe_maya", "verifiedmaya", "mayaverified", "officialmaya", "team_maya", "staff1", "help_desk", "myvibeteam", "vibesupport"]) {
    assert.equal(handles.isReservedForNewHandle(reserved), true, reserved);
  }
  for (const allowed of ["maya_rod", "teammaya", "stafford_j", "helpful_hannah", "supportive"]) {
    assert.equal(handles.isReservedForNewHandle(allowed), false, allowed);
  }
  assert.equal(handles.validateHandle("team_maya", { current: "team_maya" }).ok, true, "one you have can stay");
  const page = community().replace(/\s+/g, " ");
  assert.ok(
    page.includes(
      "Some usernames are reserved, such as ones that start with vibe_, ones that say verified or official, the words support, admin, help, staff and team on their own or followed by _ or a number, and ones that join vibe to one of those words.",
    ),
  );
});

// The hold: 90 days, made only for an account that finished setting up, held
// for that account after a change and for nobody after a deletion. Writing
// the username again clears an ended hold, or the person's own.
test("an old username is held 90 days after a change or a deletion, as both pages say", () => {
  assert.equal(holds.HANDLE_HOLD_DAYS, 90);
  const s = sql();
  const change = between(s, "create or replace function auth_hooks.users_handle_hold()", "$$;", MIGRATION);
  const gone = between(s, "create or replace function auth_hooks.users_handle_hold_on_delete()", "$$;", MIGRATION);
  assert.ok(change.includes("values (old.handle, new.id, now() + interval '90 days')"), "held for the account after a change");
  assert.ok(gone.includes("values (old.handle, null, now() + interval '90 days')"), "held for nobody after a deletion");
  for (const fn of [change, gone]) {
    assert.ok(fn.includes("jsonb_typeof(old.otto_answers) = 'object' and old.otto_answers <> '{}'::jsonb"), "only after setup");
  }
  assert.ok(s.includes("user_id uuid references public.users (id) on delete set null,"), "no link once the account is gone");
  const deletes = s.match(/delete from public\.username_holds x where x\.handle = new\.handle[^;]*;/g) ?? [];
  assert.equal(deletes.length, 2, "writing the username clears an ended hold, or your own");
  assert.ok(
    community().includes(
      "When you change your username after setting up, or delete your account, the old one is held for 90 days, and nobody else can take it then. After a change, you can take yours back.",
    ),
  );
  for (const [name, copy] of [["text", plain(readRoot(TEXT_FILE))], ["page", plain(pageCopy())]] as const) {
    for (const phrase of [
      "When you change your @username after you finish setting up, your old one is held for you for 90 days: nobody else can take it, and you can take it back.",
      "on our private list of held usernames, with no link to your account. Nobody else can take it for 90 days.",
      "After its 90 days, someone else can take your old @username.",
    ]) {
      assert.ok(copy.includes(phrase), `the ${name}: ${phrase}`);
    }
    assert.ok(!copy.includes("Your handle is not held for you"), name);
  }
  const del = plain(readRoot("src/app/legal/delete-account/page.tsx"));
  assert.ok(del.includes("Your @username is held for 90 days, so nobody else can take it right away."));
  assert.ok(!del.includes("Your handle is not held for you"));
});

/** A stand-in for the service client that records the purge's one call. */
function recordingClient(answer: { count: number | null; error: { code?: string; message: string } | null }) {
  const calls: Array<[string, ...unknown[]]> = [];
  const chain = {
    delete(opts: unknown) {
      calls.push(["delete", opts]);
      return chain;
    },
    lt(column: string, value: string) {
      calls.push(["lt", column, value]);
      return chain;
    },
    abortSignal() {
      return Promise.resolve(answer);
    },
  };
  return {
    calls,
    client: {
      from(table: string) {
        calls.push(["from", table]);
        return chain;
      },
    } as never,
  };
}

// Sections 8 and 9, and the delete-account page: the daily job deletes each
// hold once its 90 days end, so the words list it with the scheduled deletes
// and never with what is kept.
test("the daily job deletes each username hold once its 90 days end, as sections 8 and 9 and the delete page say", async () => {
  const before = Date.now();
  const { calls, client } = recordingClient({ count: 3, error: null });
  assert.equal(await holds.purgeExpiredHandleHolds(client), 3);
  assert.deepEqual(calls.slice(0, 2), [["from", "username_holds"], ["delete", { count: "exact" }]]);
  const [op, column, cutoff] = calls[2] as [string, string, string];
  assert.deepEqual([op, column], ["lt", "held_until"], "only holds whose 90 days are over");
  const at = Date.parse(cutoff);
  assert.ok(at >= before && at <= Date.now(), "the cut-off is now");
  assert.equal(calls.length, 3, "nothing else is read or deleted");

  // It runs every day, and the database lets the server delete holds.
  const cron = readRoot("src/app/api/cron/waitlist-purge/route.ts");
  assert.ok(cron.includes("if (service) await purgeExpiredHandleHolds(service);"), "the daily job runs the purge");
  const jobs = JSON.parse(readRoot("vercel.json")) as { crons: Array<{ path: string; schedule: string }> };
  assert.ok(
    jobs.crons.some((c) => c.path === "/api/cron/waitlist-purge" && /^\d+ \d+ \* \* \*$/.test(c.schedule)),
    "the purge runs once a day",
  );
  assert.ok(sql().includes("grant delete on table public.username_holds to service_role;"));

  const SCHEDULE = "Six things are deleted on a schedule today";
  const ON_SCHEDULE = "and a hold on an old @username, once its 90 days end";
  const IN_SECTION_9 = "Each username is deleted from the list once its 90 days end";
  const STALE = ["until someone takes that username", "cleared only when someone takes", "only when someone"];

  const md = readRoot(TEXT_FILE);
  const mdEight = plain(between(md, "\n## 8. ", "\n## 9. ", TEXT_FILE));
  const mdNotYet = plain(between(md, "**What Vibe does not delete yet.**", "\n## 9. ", TEXT_FILE));
  const mdNine = plain(between(md, "\n## 9. ", "\n## 10. ", TEXT_FILE));
  const sixToEight = readRoot(PAGE_DIR + "sections-6-8.tsx");
  const deleteLists = readRoot(PAGE_DIR + "sections-6-8-delete.tsx");
  const pageEight = plain(between(sixToEight, "<SectionH2 n={8} />", "<DeleteOneThing />", "sections-6-8.tsx"));
  const pageNotYet = plain(deleteLists.slice(deleteLists.indexOf("export function NotDeletedYet()")));
  const pageNine = plain(between(readRoot(PAGE_DIR + "sections-9-10.tsx"), "<SectionH2 n={9} />", "<SectionH2 n={10} />", "sections-9-10.tsx"));
  assert.ok(pageNotYet.includes("What Vibe does not delete yet."), "the page's list of what is not deleted yet");

  for (const [name, eight, notYet, nine] of [
    ["the text", mdEight, mdNotYet, mdNine],
    ["the page", pageEight, pageNotYet, pageNine],
  ] as const) {
    assert.ok(eight.includes(SCHEDULE), `${name}, section 8: ${SCHEDULE}`);
    assert.ok(eight.includes(ON_SCHEDULE), `${name}, section 8: ${ON_SCHEDULE}`);
    assert.ok(!/@username|held username/.test(notYet), `${name}: a username hold is still under "What Vibe does not delete yet"`);
    assert.ok(nine.includes(IN_SECTION_9), `${name}, section 9: ${IN_SECTION_9}`);
  }
  const del = plain(readRoot("src/app/legal/delete-account/page.tsx"));
  assert.ok(del.includes(`${IN_SECTION_9}.`), `the delete-account page: ${IN_SECTION_9}`);
  for (const [name, copy] of [
    ["the text", plain(md)],
    ["the page", plain(pageCopy())],
    ["the delete-account page", del],
  ] as const) {
    for (const stale of STALE) assert.ok(!copy.includes(stale), `${name} still says "${stale}"`);
  }
});

// Section 11: the list of accounts that used a shared code keeps the
// account's ID and the time, has no link to the account, and goes only with
// the code; a place held during the older sign-up is a SHA-256 of the
// address for 15 minutes.
test("a shared access code keeps the list section 11 describes", () => {
  const s = sql();
  const uses = between(s, "create table if not exists public.signup_code_uses (", ");", MIGRATION);
  assert.ok(uses.includes("code_id uuid not null references public.signup_master_codes (id) on delete cascade,"));
  assert.ok(uses.includes("user_id uuid not null,"), "no link to the account");
  assert.ok(uses.includes("used_at timestamptz not null default now(),"));
  const pending = between(s, "create table if not exists public.signup_code_pending (", ");", MIGRATION);
  assert.ok(pending.includes("email_hash text not null check (email_hash ~ '^[0-9a-f]{64}$'),"), "never the address");
  assert.ok(s.includes("delete from public.signup_code_pending p where p.approved_at <= now() - interval '15 minutes';"));
  for (const [name, copy] of [["text", plain(readRoot(TEXT_FILE))], ["page", plain(pageCopy())]] as const) {
    for (const phrase of [
      "A private list does: for each account that used the code, the account's ID (a random label) and the time. That list is not deleted with the account, so the place stays used, and it has no end date yet.",
      "the place is also held for 15 minutes under a scrambled code made from the email address, not the address.",
      "your old account ID and the time",
    ]) {
      assert.ok(copy.includes(phrase), `the ${name}: ${phrase}`);
    }
  }
});

// Section 5f (D1, Dec 12, 2026): the RSVP and check-in lists officers see
// draw the green ring beside a name. The ring there is the same
// SchoolCheck, fed `school_verified === true` (campus-home.tsx AttendeeList),
// from the column the attendees route reads; the policy says so in both
// copies, and the date at the top moved with it.
test("5f says the RSVP and check-in lists show the green ring, as the attendee list draws it", () => {
  // Right after the five lists, before what officers can do, so the bullets
  // (pinned word for word elsewhere) stay as they are.
  const ring = "On the RSVP and check-in lists, the green ring shows beside each person who confirmed their school email. The owner and officers can give a member a title,";
  for (const [name, copy] of [["text", plain(readRoot(TEXT_FILE))], ["page", plain(pageCopy())]] as const) {
    const f = between(copy, "the people added to a room", "They can stop followers reading the Board", `the ${name}, 5f`);
    assert.ok(f.includes(ring), `the ${name}: ${ring}`);
  }
  const home = readRoot("src/app/campus/campus-home.tsx");
  const list = between(home, "function AttendeeList(", "\nfunction ", "campus-home.tsx");
  assert.match(list, /<SchoolCheck confirmed=\{a\.user\.school_verified === true\} \/>/);
  const route = readRoot("src/app/api/events/[id]/attendees/route.ts");
  assert.ok((route.match(/school_verified/g) ?? []).length >= 2, "the attendees route reads school_verified");
  const page = /const EFFECTIVE_DATE = "([^"]+)";/.exec(readRoot(`${PAGE_DIR}page.tsx`))?.[1];
  const top = /^Effective (.+)$/m.exec(readRoot(TEXT_FILE))?.[1]?.trim();
  assert.equal(page, "December 21, 2026");
  assert.equal(top, page, "the text's date line matches EFFECTIVE_DATE");
});
