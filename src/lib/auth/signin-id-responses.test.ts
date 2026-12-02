/**
 * A sign-in ID ("<32 hex>@signin.vibe.invalid", signin-id.ts) never goes to a
 * browser in an answer. Three locks:
 *   1. the profile pieces every profile answer is built from carry no sign-in
 *      email at all, even when the row they are given has one;
 *   2. a scan of every route, page and layout under src/app: a column list
 *      that asks for `email` (or `*`) is allowed only in the files listed
 *      below, each of which uses the address for its own work and never
 *      answers with it;
 *   3. the same for a session's email read in src/app/api.
 * A new answer that echoed the sign-in email fails here until it is looked at.
 *
 * Run with:
 *   node --test src/lib/auth/signin-id-responses.test.ts
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import * as nodeModule from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("signin-id-responses.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../", import.meta.url);
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context);
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith(".") && !/\.[cm]?[jt]sx?$/.test(specifier)) return nextResolve(`${specifier}.ts`, context);
      throw err;
    }
  },
});

const paths = {
  normalize: "../profile/normalize-profile-view.ts",
  vibeUser: "../profile/build-vibe-user-v1.ts",
  prefill: "../profile/onboarding-prefill.ts",
};
const { normalizeProfileView } = (await import(paths.normalize)) as typeof import("../profile/normalize-profile-view");
const { buildVibeUserV1FromProfile } = (await import(paths.vibeUser)) as typeof import("../profile/build-vibe-user-v1");
const { buildOnboardingPrefill } = (await import(paths.prefill)) as typeof import("../profile/onboarding-prefill");

const SIGNIN_ID = `${"5e".repeat(16)}@signin.vibe.invalid`;
const SIGNIN_DOMAIN = "signin.vibe.invalid";

/** A users row as the service role reads it, sign-in email included. */
const ROW = {
  id: "00000000-0000-4000-8000-000000000042",
  email: SIGNIN_ID,
  name: "Maya Rod",
  handle: "maya_rod",
  school: "",
  school_email: null,
  school_verified: false,
  year: 2,
  major: "Biology",
  bio: "Hi",
  interests: ["film"],
  skills: [],
  looking_for: [],
};

test("a profile answer's pieces carry no sign-in email, even when the row has one", () => {
  const profile = normalizeProfileView(ROW);
  assert.equal("email" in profile, false, "normalizeProfileView has no email field");
  for (const answer of [profile, buildVibeUserV1FromProfile(profile), buildVibeUserV1FromProfile(profile, { appShell: true })]) {
    const json = JSON.stringify(answer);
    assert.ok(!json.includes(SIGNIN_DOMAIN), json.slice(0, 120));
  }
  const prefill = buildOnboardingPrefill({ ...ROW, name: SIGNIN_ID.split("@")[0] });
  assert.ok(!JSON.stringify(prefill).includes(SIGNIN_DOMAIN));
  assert.ok(!JSON.stringify(prefill).includes(SIGNIN_ID.split("@")[0]), "the sign-in ID's first half isn't a name either");
});

// ---------------------------------------------------------------------------
// The scan
// ---------------------------------------------------------------------------

const SRC = fileURLToPath(SRC_ROOT);

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

/** `text` without comments, so prose can't pass or fail a check. Lines stay where they were. */
const code = (text: string) =>
  text
    .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, " "))
    .replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");

/** `.select("…")` and `const …SELECT = "…"` / `const …COLUMNS = "…"`. */
const COLUMN_LISTS = [
  /\.select\(\s*(["'`])((?:(?!\1)[\s\S])*?)\1/g,
  /\b(?:const|let)\s+[A-Z0-9_]*(?:SELECT|COLUMNS)[A-Z0-9_]*\s*=\s*(["'`])((?:(?!\1)[\s\S])*?)\1/g,
];

/** The columns a list asks for, aliases and embeds unwrapped: "a, b:c, d(e)" → a, c, d, e. */
function columnsOf(list: string): string[] {
  return list
    .replace(/\$\{[^}]*\}/g, "")
    .replace(/[()]/g, ",")
    .split(",")
    .map((part) => part.trim().replace(/^[a-z0-9_]+:/i, "").replace(/!.*$/, ""))
    .filter(Boolean);
}

/** Every column list in `text` that asks for the sign-in email, with its line. */
function emailLists(text: string): number[] {
  const lines: number[] = [];
  const clean = code(text);
  for (const rx of COLUMN_LISTS) {
    for (const m of clean.matchAll(rx)) {
      if (columnsOf(m[2]).some((c) => c === "email" || c === "*")) lines.push(clean.slice(0, m.index).split("\n").length);
    }
  }
  return lines;
}

/** A session's email: `user.email`, `session.user.email`, `data.user?.email`. */
const SESSION_EMAIL = /\b(?:user|session\??\.user|data\??\.user)\??\.email\b/;

/**
 * Files under src/app that read a sign-in email for their own work. None of
 * them answers with it. Adding a file here means checking that first.
 */
const READS_IT_FOR_ITS_OWN_WORK: Record<string, string> = {
  "app/api/auth/username-login/route.ts": "checks the password for it; the answer is a one-time token",
  "app/api/auth/password-reset/route.ts": "picks where a reset goes; the answer is the same for everyone",
  "app/api/me/route.ts": "clears waitlist rows when the account is deleted",
  "app/api/me/personal-email/route.ts": "compares a new address with it",
  "app/api/me/onboarding-complete/route.ts": "checks the starter name; the answer is where to go next",
  "app/api/me/school-checkin/route.ts": "sends the yearly check-in code; the answer is a stage",
  "app/settings/page.tsx": "shows it only through shownSignInEmail",
};

test("only the files listed read a sign-in email under src/app, and each says why", () => {
  const found = new Set<string>();
  let scanned = 0;
  for (const path of files(join(SRC, "app"))) {
    scanned += 1;
    const rel = path.slice(SRC.length);
    const text = readFileSync(path, "utf8");
    const lines = emailLists(text);
    const sessionReads = rel.startsWith("app/api/")
      ? code(text)
          .split("\n")
          .flatMap((line, i) => (SESSION_EMAIL.test(line) && !/\bshownSignInEmail\(/.test(line) ? [i + 1] : []))
      : [];
    if (lines.length + sessionReads.length > 0) found.add(rel);
  }
  assert.ok(scanned > 300, "the scan found the routes and pages");
  const unlisted = [...found].filter((rel) => !(rel in READS_IT_FOR_ITS_OWN_WORK)).sort();
  assert.deepEqual(unlisted, [], "a route or page here reads the sign-in email: drop it, or check it never answers with it");
  const stale = Object.keys(READS_IT_FOR_ITS_OWN_WORK).filter((rel) => !found.has(rel)).sort();
  assert.deepEqual(stale, [], "listed but no longer reads it: take it off the list");
});

test("the profile answers ask for no sign-in email", () => {
  for (const rel of ["app/api/me/profile/route.ts", "app/api/me/profile-sync/route.ts", "app/api/me/profile-bootstrap/route.ts"]) {
    assert.deepEqual(emailLists(readFileSync(join(SRC, rel), "utf8")), [], rel);
  }
});

test("Settings shows the sign-in email only through shownSignInEmail", () => {
  const settings = code(readFileSync(join(SRC, "app/settings/page.tsx"), "utf8"));
  assert.match(settings, /email:\s*shownSignInEmail\(/);
});

test("the scan itself catches a list that asks for it", () => {
  assert.deepEqual(columnsOf("id, email, author:users!fk(id, email)"), ["id", "email", "users", "id", "email"]);
  assert.deepEqual(emailLists(`await s.from("users").select("id,email,name")`), [1]);
  assert.deepEqual(emailLists(`const PROFILE_SELECT =\n  "id,name,email";`), [1]);
  assert.deepEqual(emailLists(`s.from("users").select("*")`), [1]);
  assert.deepEqual(emailLists(`s.from("users").select("id,school_email,personal_email")`), []);
  assert.deepEqual(emailLists(`// .select("email")`), []);
  assert.ok(SESSION_EMAIL.test("return json({ email: user.email });"));
});
