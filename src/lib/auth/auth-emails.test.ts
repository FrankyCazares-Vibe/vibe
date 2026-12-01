/**
 * The words of the four emails the app sends for Supabase while its Send
 * Email Hook is on (auth-emails.ts) are the same as Supabase's own: the files
 * in supabase/templates and the subjects in supabase/config.toml, which the
 * dashboard's copies are pasted from. So the hook can go on or off and nobody
 * reads anything different. notice-templates.test.ts says why the three
 * notices have no link and no code.
 *
 * Run with:
 *   node --test src/lib/auth/auth-emails.test.ts
 *
 * WHY THE RESOLVE HOOK: auth-emails.ts imports code-email-html without its
 * ".ts", which Node needs.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("auth-emails.test.ts needs Node >= 22.15 (module.registerHooks)");
registerHooks({
  resolve(specifier, context, nextResolve) {
    return nextResolve(specifier === "../email/code-email-html" ? `${specifier}.ts` : specifier, context);
  },
});

const specifier = "./auth-emails.ts";
const { SIGN_UP_WORDS, isSignUpCode, noticeEmail, signUpCodeEmail } = (await import(
  specifier
)) as typeof import("./auth-emails");
const htmlSpecifier = "../email/code-email-html.ts";
const { codeEmailHtml } = (await import(htmlSpecifier)) as typeof import("../email/code-email-html");

const readRoot = (file: string) => readFileSync(new URL(`../../../${file}`, import.meta.url), "utf8");
/** A template as Supabase sends it: without our comment. */
const template = (file: string) => {
  const html = readRoot(`supabase/templates/${file}.html`);
  assert.equal(html.match(/<!--/g)?.length, 1, `${file}.html has one comment`);
  return html.replace(/<!--[\s\S]*?-->\n/, "");
};
/** The subject in config.toml for one template. */
function subject(key: string): string {
  const toml = readRoot("supabase/config.toml");
  const table = toml.split(`\n[auth.email.template.${key}]\n`)[1]?.split("\n[")[0];
  const found = /^subject = "(.*)"$/m.exec(table ?? "")?.[1];
  assert.ok(found, `config.toml has a subject for ${key}`);
  return found;
}

const CODE = "00000101";

// ---------------------------------------------------------------------------
// The sign-up code
// ---------------------------------------------------------------------------

test("sign-up: the same words as Supabase's own email, which is the text version", () => {
  assert.equal(codeEmailHtml({ code: "{{ .Token }}", ...SIGN_UP_WORDS }), template("confirmation"));
  assert.equal(subject("confirmation"), "{{ .Token }} is your Vibe code");
});

test("sign-up: the subject, the picture version and a text part that says the same", () => {
  const email = signUpCodeEmail(CODE);
  assert.equal(email.subject, subject("confirmation").replace("{{ .Token }}", CODE));
  assert.equal(email.html, codeEmailHtml({ code: CODE, ...SIGN_UP_WORDS, header: "image" }));
  assert.equal(
    email.text,
    [
      "Your Vibe code is: 00000101",
      "",
      "Type this code on the Vibe sign-up page to finish signing up. It works for 1 hour, and only the newest code works.",
      "",
      "Didn't sign up for Vibe? Ignore this email and nothing happens.",
      "Questions: help@connectvibe.app",
    ].join("\n"),
  );
  assert.deepEqual(Object.keys(email).sort(), ["html", "subject", "text"]);
  assert.doesNotMatch(Object.values(email).join("\n"), /https?:|www\.|href|\{\{|undefined/i);
});

test("sign-up: 6 to 10 digits, and nothing else", () => {
  for (const code of ["000000", "1234567", CODE, "123456789", "0123456789"]) {
    assert.ok(isSignUpCode(code));
    assert.ok(signUpCodeEmail(code).html.includes(`>${code}</p>`));
  }
  const bad: unknown[] = [
    "", "12345", "12345678901", "1234 5678", " 12345678", "12345678\n", "\n12345678", "12345678\u0000", "12-345678", "+12345678",
    "1234567e", "１２３４５６７８", "١٢٣٤٥٦٧٨", "{{ .Token }}", "<b>12345678</b>", 12345678, null, undefined, true, ["12345678"], { length: 8 },
  ];
  for (const code of bad) {
    assert.equal(isSignUpCode(code), false, JSON.stringify(code));
    assert.throws(
      () => signUpCodeEmail(code as string),
      (err: Error) => err.message === "A sign-up code must be 6 to 10 digits.",
      "a fixed message, without the value",
    );
  }
});

// ---------------------------------------------------------------------------
// The three notices
// ---------------------------------------------------------------------------

const NOTICES = [
  { kind: "recovery", variable: "{{ .Email }}" },
  { kind: "magic_link", variable: "{{ .Email }}" },
  { kind: "email_change", variable: "{{ .NewEmail }}" },
] as const;

const unescape = (s: string) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");

for (const { kind, variable } of NOTICES) {
  test(`${kind}: the same subject and HTML as Supabase's own, byte for byte`, () => {
    const email = noticeEmail(kind, "name@example.com");
    assert.equal(email.subject, subject(kind));
    assert.equal(email.html, template(kind).replaceAll(variable, "name@example.com"));
    assert.ok(email.html.includes(`<title>${email.subject}</title>`));
    assert.deepEqual(Object.keys(email).sort(), ["html", "subject", "text"]);
  });

  test(`${kind}: the text part says exactly what the HTML says`, () => {
    const { html, text } = noticeEmail(kind, "o'name+a&b@example.com");
    const paragraphs = [...html.matchAll(/<p [^>]*>([^<]*)<\/p>/g)].map((m) => unescape(m[1]));
    assert.ok(paragraphs.length >= 3);
    assert.equal(text, paragraphs.join("\n\n"));
    assert.ok(text.includes(" o'name+a&b@example.com"));
  });

  test(`${kind}: no link, no code, nothing fetched, and one address only`, () => {
    const email = noticeEmail(kind, "name@example.com");
    const all = Object.values(email).join("\n");
    for (const re of [/href/i, /<(?:a|img|svg|link|script|style|iframe|form|input|button)\b/i, /src=|url\(|cid:/i, /https?:|www\.|connectvibe\.app/i, /\{\{/]) {
      assert.doesNotMatch(all, re);
    }
    // The only numbers are in the styles, never in what's read.
    assert.doesNotMatch(email.subject + email.text, /\d/);
    assert.deepEqual(new Set(all.match(/[\w.+-]+@[\w.-]+\w/g)), new Set(["name@example.com"]));
    // It takes a kind and an address, so there's no way to pass it a code or a link.
    assert.equal(noticeEmail.length, 2);
  });

  test(`${kind}: an address can't add anything to the HTML`, () => {
    const nasty = `<a href="https://example.com">x</a>'&amp;@example.com`;
    const { html, text, subject: s } = noticeEmail(kind, nasty);
    const escaped = "&lt;a href=&quot;https://example.com&quot;&gt;x&lt;/a&gt;&#39;&amp;amp;@example.com";
    assert.equal(html, template(kind).replaceAll(variable, () => escaped));
    assert.deepEqual(html.match(/<a\b/gi), null);
    assert.ok(text.includes(nasty), "the text part is plain text, so it stays as it is");
    assert.ok(!s.includes("example.com"), "no subject names an address");
    // Nor can it be read as a replacement pattern.
    assert.ok(noticeEmail(kind, "$&$1@example.com").html.includes(" $&amp;$1@example.com"));
  });
}
