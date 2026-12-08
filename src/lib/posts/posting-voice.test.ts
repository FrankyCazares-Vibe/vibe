// One verb, "Post", wherever a post is written, and the club's composers say
// who is speaking (Dec 7, 2026: a club's post shows the club alone; Round 4
// recommendation 4, without the Club log promise, which isn't built).
//
// Source-level: these are words on screen, read from the files that draw
// them, like new-event-sheet.test.ts does for the New event sheet.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");

/** The source of one top-level function, from its head to its closing brace. */
function fnSource(src: string, head: string): string {
  const a = src.indexOf(head);
  assert.ok(a >= 0, `${head} is missing`);
  let depth = 0;
  for (let i = src.indexOf("{", src.indexOf(")", a)); i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}" && --depth === 0) return src.slice(a, i + 1);
  }
  throw new Error(`${head}: no closing brace`);
}

/** Code with its // and /* comments taken out, so only what can show is left. */
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const adminActions = read("src/app/orgs/[handle]/admin-actions.tsx");

test("the club page's post dialog: Post / Posting…, never Publish", () => {
  const modal = code(fnSource(adminActions, "export function NewPostModal("));
  assert.match(modal, /\{busy \? "Posting…" : "Post"\}/);
  assert.doesNotMatch(modal, /Publish|publish|Network error|Upload failed/);
});

test("the club page's post dialog names the club under its key, in the New event sheet's words", () => {
  assert.match(adminActions, /`Posting as \$\{name\}\. Your name isn't on it\.`/);
  assert.match(code(fnSource(adminActions, "export function NewPostModal(")), /\{clubPostSpeakerLine\(clubName\)\}/);
  // It never promises a log that isn't built.
  assert.doesNotMatch(adminActions, /officers can see it was you/i);
  // Both ways in pass the club's name: the + sheet and Up next's "Post a thank-you".
  assert.match(read("src/app/orgs/[handle]/club-page/PlusSheet.tsx"), /<NewPostModal orgHandle=\{club\.orgHandle\} clubName=\{club\.orgName\}/);
  assert.match(read("src/app/orgs/[handle]/club-page/UpNextSteps.tsx"), /clubName=\{ev\.org\?\.name \?\? null\}/);
});

test("the Board bar says who speaks, in the dialog's and New event's words, on one line", () => {
  const room = read("src/components/mobile/messages/club/RoomComposer.tsx");
  assert.match(room, />Posting as \{clubName\}\.<\/span>/);
  assert.match(room, />Your name isn&apos;t on it\.<\/span>/);
  // Followers read the Board too: no line that says only "everyone in it" hears.
  assert.doesNotMatch(room, /Everyone in (it|\{clubName\}) sees this/);
});

test("personal composers: the verb is Post and a failure is a friendly line", () => {
  const phone = code(read("src/components/mobile/PostComposerMobile.tsx"));
  assert.match(phone, /const POST_FAILED = "Couldn't post that\.";/);
  assert.doesNotMatch(phone, /[Pp]ublish your post/);

  const campus = read("src/app/campus/campus-home.tsx");
  const feed = code(fnSource(campus, "function FeedComposer("));
  assert.match(campus, /const FEED_POST_FAILED = "Couldn't post that\.";/);
  assert.match(feed, /\{busy \? "Posting…" : "Post"\}/);
  assert.doesNotMatch(feed, /Publish failed|Could not publish|Image upload failed|Upload failed \(HTTP/);
  // No caught error's own text reaches the screen.
  assert.doesNotMatch(feed, /e\.message/);
});
