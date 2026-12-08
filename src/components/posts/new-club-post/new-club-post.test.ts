/**
 * The New post sheet (a club's post, Dec 7, 2026): its rules, run straight
 * (new-club-post.ts), and source checks on its words, its numbers against
 * the server's, and the two doors that open it.
 *
 * Run with: node --test src/components/posts/new-club-post/new-club-post.test.ts
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const specifier = "./new-club-post.ts";
const R = (await import(specifier)) as typeof import("./new-club-post");

const DIR = new URL("./", import.meta.url);
const ROOT = new URL("../../../../", import.meta.url);
const read = (name: string) => readFileSync(new URL(name, DIR), "utf8");
const readRoot = (path: string) => readFileSync(new URL(path, ROOT), "utf8");
const files = readdirSync(DIR).filter((f) => f.endsWith(".tsx") || (f.endsWith(".ts") && !f.endsWith(".test.ts")));
const noComments = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "");

/** Every quoted string and JSX text run: what a person can read or hear. */
function words(src: string): string[] {
  const code = noComments(src);
  const quoted = [...code.matchAll(/"([^"\n]*)"|`([^`]*)`/g)].map((m) => m[1] ?? m[2] ?? "");
  const jsx = [...code.matchAll(/>([^<>{}\n]*[A-Za-z][^<>{}\n]*)</g)].map((m) => m[1]);
  return [...quoted, ...jsx].filter((w) => !w.startsWith("@/") && !w.startsWith("./") && !w.startsWith("/api/"));
}

test("the key: words or a photo, never while a post is out, never past the cap", () => {
  assert.equal(R.canPostClubPost({ text: "", hasPhoto: false, busy: false }), false);
  assert.equal(R.canPostClubPost({ text: "   \n ", hasPhoto: false, busy: false }), false);
  assert.equal(R.canPostClubPost({ text: "Six miles tonight.", hasPhoto: false, busy: false }), true);
  assert.equal(R.canPostClubPost({ text: "", hasPhoto: true, busy: false }), true);
  assert.equal(R.canPostClubPost({ text: "Hi", hasPhoto: true, busy: true }), false);
  assert.equal(R.canPostClubPost({ text: "x".repeat(R.CLUB_POST_MAX), hasPhoto: false, busy: false }), true);
  assert.equal(R.canPostClubPost({ text: "x".repeat(R.CLUB_POST_MAX + 1), hasPhoto: false, busy: false }), false);
});

test("the words are held to the server's cap", () => {
  assert.equal(R.clampPostText("short"), "short");
  assert.equal(R.clampPostText("y".repeat(R.CLUB_POST_MAX + 50)).length, R.CLUB_POST_MAX);
});

test("closing asks first only with a photo or words other than the opening ones", () => {
  assert.equal(R.clubPostDirty({ text: "", initialText: "", hasPhoto: false }), false);
  assert.equal(R.clubPostDirty({ text: "  ", initialText: "", hasPhoto: false }), false);
  assert.equal(R.clubPostDirty({ text: "Hi", initialText: "", hasPhoto: false }), true);
  assert.equal(R.clubPostDirty({ text: "", initialText: "", hasPhoto: true }), true);
  // Up next's thank-you starter, untouched: closes at once.
  assert.equal(R.clubPostDirty({ text: "Thanks for coming!", initialText: "Thanks for coming!", hasPhoto: false }), false);
  assert.equal(R.clubPostDirty({ text: "Thanks for coming, all!", initialText: "Thanks for coming!", hasPhoto: false }), true);
});

test("the line under the key, exactly", () => {
  assert.equal(R.clubPostSpeakerLine("Canal Run Club"), "Posting as Canal Run Club. Your name isn't on it.");
  assert.equal(R.clubPostSpeakerLine("  Canal Run Club "), "Posting as Canal Run Club. Your name isn't on it.");
  assert.equal(R.clubPostSpeakerLine(""), "Posting as the club. Your name isn't on it.");
  assert.equal(R.clubPostSpeakerLine(null), "Posting as the club. Your name isn't on it.");
});

test("photos only, the types and size the upload route takes", () => {
  assert.equal(R.photoProblem({ type: "image/jpeg", size: 1 }), null);
  assert.equal(R.photoProblem({ type: "image/gif", size: 1 }), null);
  assert.match(R.photoProblem({ type: "video/mp4", size: 1 }) ?? "", /photo/);
  assert.match(R.photoProblem({ type: "image/heic", size: 1 }) ?? "", /photo/);
  assert.equal(R.croppedPhotoProblem({ size: R.CLUB_POST_PHOTO_MAX_BYTES }), null);
  assert.match(R.croppedPhotoProblem({ size: R.CLUB_POST_PHOTO_MAX_BYTES + 1 }) ?? "", /15 MB/);
});

test("the numbers are the server's", () => {
  const posts = readRoot("src/app/api/orgs/[slug]/posts/route.ts");
  assert.match(posts, new RegExp(`const MAX_CONTENT = ${R.CLUB_POST_MAX};`));
  const upload = readRoot("src/app/api/orgs/[slug]/upload-url/route.ts");
  const images = upload.slice(upload.indexOf("const IMAGE_TYPES"), upload.indexOf("};", upload.indexOf("const IMAGE_TYPES")));
  assert.deepEqual([...images.matchAll(/"(image\/[a-z]+)"/g)].map((m) => m[1]).sort(), [...R.CLUB_POST_PHOTO_TYPES].sort());
  assert.match(upload, /"post-image": 15 \* 1024 \* 1024/);
  assert.equal(R.CLUB_POST_PHOTO_MAX_BYTES, 15 * 1024 * 1024);
});

test("the sheet's own words, and never the old form's", () => {
  const banned = /\b(create|creating|publish|on behalf of|verified org|attendees|org)\b/i;
  for (const f of files) {
    for (const w of words(read(f))) assert.doesNotMatch(w, banned, `${f}: "${w}"`);
  }
  const sheet = read("NewClubPostSheet.tsx");
  const card = read("ClubPostCard.tsx");
  assert.ok(sheet.includes('title="New post."'));
  assert.ok(sheet.includes('{busy ? "Posting…" : "Post"}'));
  for (const w of ['placeholder="What\'s new?"', 'aria-label="What\'s new?"', ">Add a photo<", "Remove photo"]) assert.ok(card.includes(w), `the card says ${w}`);
  assert.match(read("DiscardPostAsk.tsx"), /Throw this post away\?[\s\S]*Nothing has been posted yet\.[\s\S]*Keep editing[\s\S]*Throw away/);
  // No toast on success: onPosted, a refresh, close.
  assert.doesNotMatch(noComments(sheet), /\btoast\(/);
  assert.match(sheet, /onPosted\?\.\(\);\s*router\.refresh\(\);\s*onClose\(\);/);
});

test("the New event sheet's frame and Night, and its ways out", () => {
  const sheet = read("NewClubPostSheet.tsx");
  assert.match(sheet, /<NewEventFrame title="New post\."/);
  assert.match(sheet, /const night = useNightTheme\(\);/);
  assert.match(readRoot("src/components/events/new-event/NewEventSheet.tsx"), /const night = useNightTheme\(\);/);
  assert.match(sheet, /if \(busy\) return;\s*if \(pending\) setPending\(null\);\s*else if \(asking\) setAsking\(false\);\s*else if \(dirty\) setAsking\(true\);\s*else onClose\(\);/);
  assert.match(sheet, /useLayerHistory\(true, onClose,/);
  assert.match(sheet, /variant: ready \|\| busy \? "primary" : "secondary", block: true/);
});

test("posting sends what the old dialog sent", () => {
  const send = read("send-club-post.ts");
  assert.match(send, /`\/api\/orgs\/\$\{handle\}\/upload-url`/);
  assert.match(send, /json: \{ kind: "post-image", contentType: file\.type, sizeBytes: file\.size \}/);
  assert.match(send, /`\/api\/orgs\/\$\{handle\}\/posts`/);
  assert.match(send, /json: \{ content: args\.text\.trim\(\), media_url: mediaUrl \}/);
  assert.match(send, /if \(post\.data\.ok !== true\)/);
});

test("both doors open the New post sheet, and the old dialog is gone", () => {
  const plus = readRoot("src/app/orgs/[handle]/club-page/PlusSheet.tsx");
  assert.match(plus, /if \(step === "post"\) \{[\s\S]*?<NewClubPostSheet[\s\S]*?onPosted=\{onPosted\}/);
  const upNext = readRoot("src/app/orgs/[handle]/club-page/UpNextSteps.tsx");
  assert.match(upNext, /opened === "thanks" \? \([\s\S]*?<NewClubPostSheet[\s\S]*?initialText=\{thankYouStarter\(ev, pick\.nextUp, nowMs\)\}/);
  for (const src of [plus, upNext]) assert.doesNotMatch(src, /NewPostModal/);
  assert.doesNotMatch(readRoot("src/app/orgs/[handle]/admin-actions.tsx"), /NewPostModal|clubPostSpeakerLine/);
});
