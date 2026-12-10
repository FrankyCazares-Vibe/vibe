/**
 * D8 words and checks (officer-school-email.ts). Pure, no stubs.
 *
 * Run with:
 *   node --test src/lib/orgs/officer-school-email.test.ts
 */

import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("officer-school-email.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../", import.meta.url);
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context);
    return nextResolve(specifier, context);
  },
});

const modPath = (p: string): string => p;
const m = (await import(modPath("./officer-school-email.ts"))) as typeof import("./officer-school-email");

test("the code, status and marker are the agreed ones", () => {
  assert.equal(m.OFFICER_EMAIL_CODE, "school_email_required");
  assert.equal(m.OFFICER_EMAIL_STATUS, 403);
  assert.equal(m.OFFICER_DB_MARKER, "[vibe:officer_needs_school_email]");
  assert.equal(m.SCHOOL_EMAIL_PATH, "/auth/school-email");
  assert.equal(m.CONFIRM_BUTTON, "Confirm my school email");
});

test("officer roles: owner and officer (admin) run the club; member and junk do not", () => {
  for (const r of ["owner", "admin", "mod"]) assert.equal(m.isOfficerRole(r), true, r);
  for (const r of ["member", "", "Owner", null, undefined, 1, {}]) assert.equal(m.isOfficerRole(r), false, String(r));
});

test("confirmed means a real true from the emailed code, nothing else", () => {
  assert.equal(m.isSchoolEmailConfirmed({ school_verified: true }), true);
  for (const row of [{ school_verified: false }, { school_verified: "true" }, { school_verified: null }, {}, null, undefined]) {
    assert.equal(m.isSchoolEmailConfirmed(row as { school_verified?: unknown } | null), false, JSON.stringify(row));
  }
});

test("the words: yourself, and someone else by @handle", () => {
  assert.equal(m.confirmToRunWords(), "Confirm your school email to run a club. We'll send a code to your school email.");
  assert.equal(m.needsConfirmWords("chess_fan"), "@chess_fan needs to confirm their school email before they can be an officer.");
  assert.equal(m.needsConfirmWords("@chess_fan"), "@chess_fan needs to confirm their school email before they can be an officer.");
  for (const h of [undefined, null, "", "  ", "a b", "<b>x</b>"]) {
    assert.equal(m.needsConfirmWords(h), "They need to confirm their school email before they can be an officer.", String(h));
  }
});

test("no banned words in either sentence", () => {
  const all = `${m.confirmToRunWords()} ${m.needsConfirmWords("x_y")} ${m.needsConfirmWords()} ${m.CONFIRM_BUTTON}`;
  assert.doesNotMatch(all, /\borgs?\b|organization|\bcreate\b|publish|attendees|verified org/i);
});

test("the confirm link keeps only a safe relative next", () => {
  assert.equal(m.confirmEmailHref(), "/auth/school-email");
  assert.equal(m.confirmEmailHref("/orgs/new?x=1"), "/auth/school-email?next=%2Forgs%2Fnew%3Fx%3D1");
  for (const bad of ["https://evil.test/", "//evil.test", "/\\evil.test", "orgs/new", "/a b"]) {
    assert.equal(m.confirmEmailHref(bad), "/auth/school-email", bad);
  }
});

test("refusal bodies: yourself gets the button and link, someone else gets neither", () => {
  assert.deepEqual(m.selfRefusalBody("/campus"), {
    ok: false,
    code: "school_email_required",
    error: m.confirmToRunWords(),
    href: "/auth/school-email?next=%2Fcampus",
    link: "Confirm my school email",
  });
  assert.deepEqual(m.otherRefusalBody("chess_fan"), {
    ok: false,
    code: "school_email_required",
    error: "@chess_fan needs to confirm their school email before they can be an officer.",
  });
});

test("the database's refusal is recognised by its marker, wherever PostgREST put it", () => {
  const msg = "[vibe:officer_needs_school_email] confirm a school email to run a club";
  assert.equal(m.isOfficerEmailDbError({ code: "P0001", message: msg }), true);
  assert.equal(m.isOfficerEmailDbError({ code: "P0001", message: "x", details: msg }), true);
  assert.equal(m.isOfficerEmailDbError(msg), true);
  assert.equal(m.isOfficerEmailDbError(new Error(msg)), true);
  for (const e of [null, undefined, {}, { code: "P0001", message: "[vibe:school_email_only] nope" }, { code: "23505" }, "boom"]) {
    assert.equal(m.isOfficerEmailDbError(e), false, JSON.stringify(e));
  }
});

test("screens spot the refusal by status and code together", () => {
  assert.equal(m.isOfficerEmailRefusal(403, { code: "school_email_required" }), true);
  assert.equal(m.isOfficerEmailRefusal(409, { code: "school_email_required" }), false);
  assert.equal(m.isOfficerEmailRefusal(403, { code: "officers_only" }), false);
  assert.equal(m.isOfficerEmailRefusal(403, null), false);
});
