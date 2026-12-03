/**
 * The notes beside the personal email code say what it does for an account
 * with a sign-in ID (the quick start): a way to log in and to get password
 * resets (api/auth/username-login, api/auth/password-reset). They used to say
 * sign-in and resets always stay on the sign-in email, which is not true for
 * those accounts, and the next person to read them would build on it.
 *
 * Run with:
 *   node --test src/lib/auth/personal-email-notes.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

/** The text of every comment in a file, spaces squeezed. */
function comments(path: URL): string {
  const src = readFileSync(path, "utf8");
  const found = src.match(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g) ?? [];
  return found
    .join(" ")
    .replace(/\/\*+|\*+\/|\/\/|[{}]/g, " ")
    .replace(/(^|\n)\s*\*(?=\s)/g, " ")
    .replace(/\s+/g, " ");
}

const LIB = comments(new URL("./personal-email.ts", import.meta.url));
const SETTINGS = comments(new URL("../../components/settings/SettingsClient.tsx", import.meta.url));

test("the code's header says a sign-in ID account logs in and gets resets with it", () => {
  assert.match(LIB, /a sign-in ID \(the quick start, signin-id\.ts\): it is a way to log in \(api\/auth\/username-login\) and to get password resets \(api\/auth\/password-reset\)/);
  assert.match(LIB, /a school email: it ends the yearly school check-in; sign-in and password resets stay on the school email/);
  assert.doesNotMatch(LIB, /It ends the yearly school check-in; sign-in and password resets stay on the sign-in email/);
});

test("the note above the Settings row says the same", () => {
  assert.match(SETTINGS, /For an account with a sign-in ID it is a way to log in and to get password resets/);
  assert.doesNotMatch(SETTINGS, /changes nothing about signing in/);
});
