/**
 * The return address a new person carries through sign-up and onboarding
 * (login-next.ts): sanitizeReturnTo, withReturnTo and the login banners, plus
 * source pins that every new-person hop on the auth side builds its links
 * with them.
 *
 * Run with:
 *   node --test src/lib/auth/login-next.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const { RETURN_TO_MAX, isSafeRelativePath, loginReturnBanner, sanitizeLoginNextParam, sanitizeReturnTo, withReturnTo } =
  (await import("./login-next.ts" as string)) as typeof import("./login-next");

const EVENT = "3f6c2a1e-8b4d-4c7a-9e2f-5d1b0a7c9e44";
const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");

test("sanitizeReturnTo keeps the door, a shared event and an in-app deep link", () => {
  for (const ok of [`/campus/checkin/${EVENT}`, `/orgs/sae?event=${EVENT}`, "/profile?post=42", "/messages"]) {
    assert.equal(sanitizeReturnTo(ok), ok, ok);
  }
});

test("sanitizeReturnTo refuses other sites, loops, bare /campus and /feed, and anything too long", () => {
  const refused = [
    "//evil.com",
    "/\\evil.com",
    "/%2F%2Fevil.com",
    "/%2f%5cevil.com",
    "/%5Cevil.com",
    "https://evil.com",
    "javascript:alert(1)",
    "/ok\n",
    "/auth/login",
    "/auth",
    "/auth/school-email?next=/x",
    "/onboarding",
    "/onboarding?next=/x",
    "/onboarding/classic",
    "/c/ABCDEFGHJKLMNPQR",
    "/api/me",
    "/waitlist",
    "/campus",
    "/campus/",
    "/campus?welcome=1",
    "/feed",
    "/feed#top",
    // Spelled another way, the same loop.
    "/x/../auth/login",
    "/%61uth/login",
    "/AUTH/login",
    // A doubled slash: Next 308s `//c/x` to `/c/x`, so these are loops too.
    "/x/..//auth/login",
    "/x/..//onboarding",
    "/x/..//c/ABCDEFGHJKLMNPQR",
    "/x/..//campus",
    "/a/%2e%2e//auth/signup",
    "/%E0%A4%A",
    "/" + "a".repeat(RETURN_TO_MAX),
    "",
    null,
    undefined,
  ];
  for (const bad of refused) assert.equal(sanitizeReturnTo(bad), null, String(bad));
  assert.equal(RETURN_TO_MAX, 512);
  const atMax = "/" + "a".repeat(RETURN_TO_MAX - 1);
  assert.equal(sanitizeReturnTo(atMax), atMax, "512 characters is still fine");
});

test("sanitizeReturnTo is never looser than the shared gate", () => {
  for (const raw of ["//evil.com", "/\\evil.com", "/a b", "https://evil.com", "/campus/checkin/x"]) {
    if (sanitizeReturnTo(raw) !== null) assert.ok(isSafeRelativePath(raw), raw);
  }
  // Bare /campus and /feed are refused by both gates, so login never shows them a return.
  assert.equal(sanitizeLoginNextParam("/campus"), null);
});

test("withReturnTo adds an encoded next, joins an existing query, and drops an unsafe value", () => {
  assert.equal(withReturnTo("/auth/signup", "/orgs/x?event=1"), "/auth/signup?next=%2Forgs%2Fx%3Fevent%3D1");
  assert.equal(
    withReturnTo("/onboarding?replay=1", `/campus/checkin/${EVENT}`),
    `/onboarding?replay=1&next=${encodeURIComponent(`/campus/checkin/${EVENT}`)}`,
  );
  for (const bad of ["//evil.com", "/auth/login", "/campus", null, undefined, ""]) {
    assert.equal(withReturnTo("/auth/signup", bad), "/auth/signup", String(bad));
  }
  const back = `/orgs/sae?event=${EVENT}&tab=events`;
  const link = withReturnTo("/auth/signup", back);
  assert.equal(new URL(link, "https://x.invalid").searchParams.get("next"), back, "round-trips");
});

test("loginReturnBanner: the door and a shared event, nothing else", () => {
  assert.equal(loginReturnBanner(`/campus/checkin/${EVENT}`), "checkin");
  assert.equal(loginReturnBanner(`/orgs/sae?event=${EVENT}`), "event");
  for (const other of ["/orgs/sae", "/orgs/sae?event=", "/campus/checkin/", "/messages", "/auth/school-email", "//evil.com", null]) {
    assert.equal(loginReturnBanner(other), null, String(other));
  }
});

test("login: both Sign up links carry next, and the two banners are there", () => {
  const login = read("src/app/auth/login/page.tsx");
  assert.doesNotMatch(login, /href="\/auth\/signup"/, "no bare Sign up link");
  assert.match(login, /const signupHref = withReturnTo\("\/auth\/signup", next\);/);
  assert.equal(login.split("href={signupHref}").length - 1, 2, "open and closed Sign up both use it");
  assert.match(login, /returnBanner === "checkin"/);
  assert.match(login, /returnBanner === "event"/);
  assert.match(login, /Sign in to check in\. New to Vibe\? Sign up below and you&apos;ll come\s+right back here\./);
  assert.match(login, /Sign in to see this event\. New to Vibe\? Sign up below and you&apos;ll\s+land on it\./);
});

test("sign-up page and quick start: next is read, checked and carried on", () => {
  const page = read("src/app/auth/signup/page.tsx");
  assert.match(page, /returnTo=\{sanitizeReturnTo\(first\(params\.next\)\)\}/);
  const quick = read("src/app/auth/signup/quick-start.tsx");
  assert.doesNotMatch(quick, /href="\/auth\/login"/, "no bare Log in link");
  assert.doesNotMatch(quick, /assign\(ONBOARDING_PATH\)/, "Continue keeps next");
  assert.match(quick, /window\.location\.assign\(withReturnTo\(ONBOARDING_PATH, returnTo\)\);/);
  assert.equal(quick.split('href={withReturnTo("/auth/login", returnTo)}').length - 1, 2, "both Log in links");
  assert.match(quick, /startPageLink\(window\.location\.origin, \{[^}]*returnTo,\s*\}\)/);
  // The access-code scrub still deletes only the code.
  assert.match(quick, /url\.searchParams\.delete\(ACCESS_CODE_URL_PARAM\);/);
  assert.doesNotMatch(quick, /searchParams\.delete\("next"\)/);
});

test("the new banner words keep to the name rules", () => {
  const words = [
    "Sign in to check in. New to Vibe? Sign up below and you'll come right back here.",
    "Sign in to see this event. New to Vibe? Sign up below and you'll land on it.",
  ];
  for (const line of words) {
    assert.doesNotMatch(line, /\b(orgs?|organization|create|publish|attendees?)\b/i, line);
    assert.match(line, /^[A-Z].*\.$/);
  }
});
