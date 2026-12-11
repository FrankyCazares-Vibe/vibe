/**
 * Whose name a notification shows (launch check C4, Dec 11, 2026). The
 * policy used to say a notification "shows the sender's name". A club's
 * notices (a new event, a Board post, a role, a change, a cancel, a reminder)
 * come from the club: they show the club's name, or no name when the club
 * may not be named (src/lib/push/payload.ts, clubMayBeNamed), and never the
 * officer. An invite or an approved join request is titled with the officer
 * who did it, so the policy names those two as a person's notices. Both
 * copies of the policy, the page and the text file, say so.
 *
 * Run with:
 *   node --test src/lib/legal/notification-names-policy.test.ts
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../../../", import.meta.url);
const read = (file: string) => readFileSync(new URL(file, root), "utf8");

/** One line, with the TSX entities and the Markdown bold written plainly. */
function plain(text: string): string {
  return text
    .replace(/\{" "\}/g, " ")
    .replace(/&apos;/g, "'")
    .replace(/<[^>]+>/g, "")
    .replace(/\*\*/g, "")
    .replace(/\s+/g, " ");
}

const PRIVACY_DIR = "src/app/legal/privacy/";
const COPIES: [string, string][] = [
  [
    "page",
    plain(
      readdirSync(new URL(PRIVACY_DIR, root))
        .filter((f) => f.endsWith(".tsx"))
        .map((f) => read(PRIVACY_DIR + f))
        .join("\n"),
    ),
  ],
  ["text", plain(read("handoffs/legal-2026-10-04-privacy-v3/privacy-policy-final.md"))],
];

const SENTENCES = [
  "A notification about something a person did shows their name, and that includes an invite to a club or an approved request to join one.",
  "A club's notices about its events, its Board and roles show the club's name or no name at all, never the officer's.",
  "With previews on, a notification can show up to 100 characters of the message.",
];

test("both copies say whose name a notification shows: a person's, or the club's or none", () => {
  for (const [name, text] of COPIES) {
    for (const s of SENTENCES) assert.ok(text.includes(s), `${name} copy is missing: ${s}`);
    assert.ok(!text.includes("A notification shows the sender's name"), `${name} copy still says every notification names the sender`);
  }
});

test("the code agrees: a club notice's lock-screen words take no person at all", () => {
  const payload = read("src/lib/push/payload.ts");
  // clubKindWords gets the kind and the club's name (or null), nothing else.
  assert.match(payload, /function clubKindWords\(\s*kind: [^)]*,\s*club: string \| null,\s*\)/);
  // The unnamed event line names no club and no person.
  assert.match(payload, /`A club you're in or follow added an event\$\{tail\}`/);
});

test("the code agrees: an invite or an approved join request names the officer who did it", () => {
  const payload = read("src/lib/push/payload.ts");
  // If this case stops using the person's name, the policy's "that includes
  // an invite ... or an approved request" sentence must change with it.
  const at = payload.indexOf('case "org_request_approved": {');
  assert.ok(at > 0, "payload.ts has an org_request_approved case");
  const block = payload.slice(at, payload.indexOf("break;", at));
  assert.match(block, /title: name,/);
  assert.match(block, /Invited you to join/);
  assert.match(block, /Approved your request to join/);
});
