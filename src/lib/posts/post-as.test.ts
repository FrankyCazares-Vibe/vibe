/**
 * The phone Campus feed's + ("Door C, both doors", Dec 7, 2026), no React:
 *   - runs no club, or the list not known yet (loading, failed, idle): New post;
 *   - runs a club: "Post as.", one row per club, owner/officer only, no repeats;
 *   - the +'s name follows ("Post" for the sheet, "New post" for the composer);
 *   - the words keep the app's rules (no Create, Publish, on behalf of, org).
 * Plus a source check that CampusMobile wires it the way the board decided.
 *
 * Run with:
 *   node --test src/lib/posts/post-as.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const specifier = "./post-as.ts";
const m = (await import(specifier)) as typeof import("./post-as");

const BOARD = "0b6c1c2e-4b8a-4d55-9a71-2f6f0c1d9e11";
const run = (o: Record<string, unknown>) =>
  ({ logo_url: null, title: null, requests: 0, verified: false, board_id: null, ...o }) as never;

test("no club, or a list that isn't known yet: the + opens New post", () => {
  assert.deepEqual(m.postAsChoice(null), { kind: "composer" });
  assert.deepEqual(m.postAsChoice(undefined), { kind: "composer" });
  for (const status of ["idle", "loading", "error"] as const) {
    // Even with clubs held from before: only an "ok" list decides.
    const known = { status, clubs: [run({ org_id: "a", handle: "sae", name: "SAE", role: "owner" })] };
    assert.deepEqual(m.postAsChoice(known), { kind: "composer" }, status);
  }
  assert.deepEqual(m.postAsChoice({ status: "ok", clubs: [] }), { kind: "composer" });
});

test("runs a club: Post as., one row per club in the route's order, in PlusSheet's shape", () => {
  const choice = m.postAsChoice({
    status: "ok",
    clubs: [
      run({ org_id: "a", handle: "sae", name: "SAE", role: "owner", logo_url: "/l.png", verified: true, board_id: BOARD }),
      run({ org_id: "b", handle: "chess", name: "Chess", role: "admin" }),
      run({ org_id: "a", handle: "sae", name: "SAE again", role: "admin" }),
      run({ org_id: "c", handle: "film", name: "Film", role: "member" }),
      run({ org_id: "", handle: "x", name: "X", role: "admin" }),
    ],
  });
  assert.equal(choice.kind, "post-as");
  assert.ok(choice.kind === "post-as");
  assert.deepEqual(choice.clubs, [
    { orgId: "a", orgHandle: "sae", orgName: "SAE", logoUrl: "/l.png", verified: true, viewerRole: "owner", boardId: BOARD },
    { orgId: "b", orgHandle: "chess", orgName: "Chess", logoUrl: null, verified: false, viewerRole: "admin", boardId: null },
  ]);
});

test("an answer from before verified / board_id existed: no events, no Board row, never a crash", () => {
  const legacy = { org_id: "a", handle: "sae", name: "SAE", logo_url: null, role: "owner", title: null, requests: null } as never;
  const choice = m.postAsChoice({ status: "ok", clubs: [legacy] });
  assert.ok(choice.kind === "post-as");
  assert.equal(choice.clubs[0].verified, false);
  assert.equal(choice.clubs[0].boardId, null);
});

test("the +'s name follows what it opens", () => {
  assert.equal(m.postAsFabLabel({ kind: "composer" }), "New post");
  assert.equal(m.postAsFabLabel({ kind: "post-as", clubs: [] }), "Post");
});

test("a club's initial: first letter, upper-cased; nothing → ?", () => {
  assert.equal(m.clubInitial(" chess club"), "C");
  assert.equal(m.clubInitial("Ωmega"), "Ω");
  assert.equal(m.clubInitial("   "), "?");
});

test("the words keep the app's rules", () => {
  const words = Object.values(m.POST_AS_COPY).join(" | ");
  assert.doesNotMatch(words, /Create|Publish|on behalf of|verified org|attendees|\borgs?\b/i);
  assert.equal(m.POST_AS_COPY.title, "Post as.");
  assert.equal(m.POST_AS_COPY.youSub, "On your profile and the campus feed");
  assert.equal(m.POST_AS_COPY.clubSub, "People see the club, not you");
});

test("CampusMobile: the + keeps its tour id and asks post-as which door to open", () => {
  const src = readFileSync(new URL("../../components/mobile/CampusMobile.tsx", import.meta.url), "utf8");
  assert.match(src, /id="otto-mobile-tour-compose"/);
  assert.match(src, /postAsChoice\(/);
  assert.match(src, /useClubsYouRun\(/);
  // The club's tray from Campus follows the app's theme, not the club page's Night.
  assert.match(src, /<PlusSheet[\s\S]*?followAppTheme/);
});
