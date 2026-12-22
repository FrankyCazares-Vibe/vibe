/**
 * Club post views on screen (design call d, Dec 16, 2026), pinned as text:
 *
 * - The phone feed records views the way the desktop feed does: one
 *   IntersectionObserver per card, half on screen for about a second, once
 *   per post per mount, torn down on unmount (no request storm).
 * - "Who saw this" opens for the author OR an officer of the club
 *   (`viewer_manages_club_post`) on the phone viewer and the static popup.
 * - A club's post shows the number and CLUB_POST_LINE, with no Vibe+ pitch,
 *   and the static popup says the same words as the React sheet.
 *
 * Run with:
 *   node --test src/lib/metrics/club-post-views-ui.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const campusMobile = read("../../components/mobile/CampusMobile.tsx");
const campusHome = read("../../app/campus/campus-home.tsx");
const viewerMobile = read("../../components/mobile/PostViewerMobile.tsx");
const audienceList = read("../../components/posts/PostAudienceList.tsx");
const staticViewer = read("../../../public/html/_postViewer.js");

/** From `start` (which must appear once) up to the next `end` after it. */
function slice(src: string, start: string, end: string): string {
  assert.equal(src.split(start).length - 1, 1, `${start} must appear once`);
  const from = src.indexOf(start);
  const to = src.indexOf(end, from + start.length);
  assert.ok(to > from, `${end} must follow ${start}`);
  return src.slice(from, to);
}

const feedCard = slice(campusMobile, "\nfunction FeedCard(", "\nfunction ");
const feedRow = slice(campusHome, "\nfunction FeedRow(", "\nfunction ");

test("the phone feed card records a view like the desktop row: half on screen, about a second, once", () => {
  for (const [name, src] of [["FeedCard", feedCard], ["FeedRow", feedRow]] as const) {
    assert.equal(src.split("new IntersectionObserver(").length - 1, 1, `${name}: one observer per card`);
    assert.match(src, /e\.isIntersecting && e\.intersectionRatio >= 0\.5/, `${name}: half on screen`);
    assert.match(src, /if \(!viewedRef\.current && timer === null\)/, `${name}: once per mount, one timer`);
    assert.match(src, /viewedRef\.current = true;\s*fetch\(`\/api\/posts\/\$\{post\.id\}\/view`/, `${name}: marks before it asks`);
    assert.match(src, /\}, 1000\);/, `${name}: about a second`);
    assert.match(src, /threshold: \[0, 0\.5, 1\]/, `${name}: same thresholds`);
  }
  assert.match(feedCard, /method: "POST", cache: "no-store"/);
  assert.match(feedCard, /ref=\{cardRef\}/, "the observer watches the card itself");
});

test("the phone feed card stops cleanly: scrolled away cancels, unmount disconnects", () => {
  assert.match(feedCard, /\} else if \(timer !== null\) \{\s*clearTimeout\(timer\);\s*timer = null;/);
  assert.match(feedCard, /return \(\) => \{\s*io\.disconnect\(\);\s*if \(timer !== null\) clearTimeout\(timer\);\s*\};\s*\}, \[post\.id\]\);/);
  assert.ok(!/setInterval\(/.test(feedCard), "no polling");
});

test("the phone viewer opens 'Who saw this' for the author or a club officer", () => {
  assert.match(viewerMobile, /setManagesClubPost\(r\.data\.viewer_manages_club_post === true\)/);
  assert.match(viewerMobile, /\{isOwner \|\| managesClubPost \? \(\s*<EngagementButton/);
  // Saves stay the author's.
  assert.match(viewerMobile, /\{isOwner && typeof counts\.saves === "number"/);
});

const CLUB_LINE = /export const CLUB_POST_LINE = "([^"]+)";/.exec(audienceList)?.[1] ?? "";

test("the club line says how many, never who, and no forbidden word", () => {
  assert.equal(CLUB_LINE, "Club posts show how many people viewed them, never who.");
  assert.ok(!/\b(org|orgs|organization|create|publish|attendees)\b/i.test(CLUB_LINE));
});

test("the sheet's club branch shows the number and the line, and no Vibe+ pitch", () => {
  const branch = slice(audienceList, "if (clubPost) {", "if (total === 0) {");
  assert.match(branch, /\{CLUB_POST_LINE\}/);
  assert.ok(!/See Vibe\+|Vibe\+ shows|plusHref|\/plus/.test(branch));
  assert.match(audienceList, /data\?\.club_post === true \|\| data\?\.viewer_identities === "club"/);
});

test("the static popup: same gate, same words, no pitch on a club's post", () => {
  assert.match(staticViewer, /state\.managesClubPost = j\.viewer_manages_club_post === true;/);
  assert.match(staticViewer, /const seesViewers = state\.isOwner \|\| state\.managesClubPost;/);
  assert.match(staticViewer, /const allowed = state\.isOwner \|\| \(kind === "viewers" && state\.managesClubPost\);/);
  const club = slice(staticViewer, "function paintAudienceClub(total) {", "\n  }\n");
  assert.ok(club.includes(CLUB_LINE), "the popup's line is CLUB_POST_LINE, word for word");
  assert.ok(!/See Vibe\+|Vibe\+ shows|\/plus/.test(club));
  // Every reset of the popup's state clears the officer flag with the owner flag.
  const owners = staticViewer.split("state.isOwner = false;").length - 1;
  const managers = staticViewer.split("state.managesClubPost = false;").length - 1;
  assert.equal(managers, owners);
});
