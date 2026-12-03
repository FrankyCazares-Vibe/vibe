/**
 * Two small parts of the quick start (quick-start.tsx):
 *
 *  1. The note under the password is plain words. Before the account exists
 *     a link to Settings only opens the log-in page, and leaving the page
 *     loses what was typed. The words name the two rows Settings really has
 *     ("School email" and "Personal email"), never a "backup email".
 *  2. "You can keep going here too" in an in-app browser hides the banner
 *     AND puts focus in the step's own field (the code field on the code
 *     step, the email field on the email step), so focus never falls back
 *     to the page when the button it was on goes away.
 *
 * The component is TSX, which node can't load, so it's read as text; the
 * focus handler's own body is run on stand-ins.
 *
 * Run with:
 *   node --test src/app/auth/signup/quick-start-notes.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const ROOT = new URL("../../../../", import.meta.url);
const read = (file: string) => readFileSync(new URL(file, ROOT), "utf8");
const QUICK = read("src/app/auth/signup/quick-start.tsx");
const flat = (text: string) => text.replace(/\s+/g, " ");

function passwordNote(): string {
  const m = /const PASSWORD_NOTE =\s*"([^"]+)";/.exec(QUICK);
  assert.ok(m, "the note's words are one constant");
  return m[1];
}

test("the password note is plain words, with no link out of the page", () => {
  const start = QUICK.indexOf('<p id="quick-password-note"');
  assert.ok(start > 0, "the note is drawn");
  const para = flat(QUICK.slice(start, QUICK.indexOf("</p>", start)));
  assert.match(para, /\{PASSWORD_HINT\}\. \{PASSWORD_NOTE\}/);
  assert.doesNotMatch(para, /<Link|<a[\s>]|href=|onClick/);
  // Nowhere in the quick start sends someone to Settings before they have an account.
  assert.doesNotMatch(QUICK, /["'`]\/settings/);
});

test("the note says what's true and names the rows Settings really has", () => {
  const note = passwordNote();
  assert.equal(
    note,
    "Save it. Until you confirm an email, we can't send you a reset. After you join, confirm your school email or add a personal email in Settings.",
  );
  assert.doesNotMatch(note, /backup/i);
  const settings = flat(read("src/components/settings/SettingsClient.tsx"));
  const personal = flat(read("src/components/settings/PersonalEmail.tsx"));
  assert.ok(settings.includes('label="School email"'), "Settings has a School email row");
  assert.ok(personal.includes(">Personal email</div>"), "Settings has a Personal email row");
});

test("'You can keep going here too' hides the banner and focuses the step's field", () => {
  const m = /function keepGoingHere\(\) \{([\s\S]*?)\n  \}/.exec(QUICK);
  assert.ok(m, "one handler");
  const banner = flat(QUICK.slice(QUICK.indexOf('className="qs-inapp-actions"'), QUICK.indexOf("{IN_APP_COPY.anyway}")));
  assert.match(banner, /onClick=\{keepGoingHere\}>\s*$/);

  for (const step of ["code", "email"] as const) {
    const calls: string[] = [];
    const field = (name: string) => ({ current: { focus: () => calls.push(`focus ${name}`) } });
    const run = new Function("setInAppHidden", "step", "codeInput", "emailInput", m[1]);
    run((v: boolean) => calls.push(`hidden ${v}`), step, field("code"), field("email"));
    assert.deepEqual(calls, ["hidden true", `focus ${step}`], step);
  }
  // A field that isn't drawn yet is skipped, never a crash.
  const run = new Function("setInAppHidden", "step", "codeInput", "emailInput", m[1]);
  assert.doesNotThrow(() => run(() => {}, "email", { current: null }, { current: null }));
});
