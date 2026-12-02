/**
 * When the delete box can't load the handle, it says to email us. An account
 * made with a username is never told to write from, or use, its sign-in
 * address: there is no inbox behind it. Two locks:
 *   1. deleteByEmailWords: the address only for an account known to have a
 *      real sign-in email; the @username for one made with a username, and
 *      for one we can't tell;
 *   2. both screens that show it (the suspended actions, also on
 *      /auth/school-email, and the phone onboarding's account sheet) take
 *      their words from it, with the kind read from the session through
 *      logsInWithUsername, and say nothing of the address themselves.
 *
 * Run with:
 *   node --test src/app/account/suspended/delete-by-email.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const { deleteByEmailWords } = (await import("./delete-by-email.ts" as string)) as typeof import("./delete-by-email");

test("a username account gives its @username, never its sign-in address", () => {
  for (const kind of [true, undefined]) {
    const words = deleteByEmailWords(kind);
    assert.match(words, /^with your @username /, String(kind));
    assert.doesNotMatch(words, /address|sign in with|write from|from the/i, String(kind));
  }
});

test("an account with a real sign-in email still writes from it", () => {
  assert.match(deleteByEmailWords(false), /^from the address you sign in with /);
});

const SRC = new URL("../../../", import.meta.url);
const code = (rel: string) =>
  readFileSync(new URL(rel, SRC), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1");

test("both delete boxes take their words from deleteByEmailWords", () => {
  const actions = code("app/account/suspended/suspended-actions.tsx");
  const sheet = code("components/mobile/onboarding/OnbHeader.tsx");
  assert.match(actions, /getSession\(\)[\s\S]{0,120}logsInWithUsername\(data\.session\.user\)/);
  for (const [name, text] of [
    ["suspended-actions.tsx", actions],
    ["OnbHeader.tsx", sheet],
  ]) {
    assert.match(text, /\{deleteByEmailWords\(signsInWithUsername\)\}/, name);
    assert.match(text, /useSignsInWithUsername\(/, name);
    assert.doesNotMatch(text, /address you sign in with|sign-in address|write from/i, name);
  }
});
