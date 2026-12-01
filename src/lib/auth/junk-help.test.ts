/**
 * "Check Junk first" (junk-help.ts, components/auth/JunkHelp.tsx):
 *
 *  - the link is one fixed address with nothing about the person in it, and
 *    opens in a new tab that can't see this one;
 *  - the words say where to look and promise nothing: not that the email is
 *    there, not how fast it comes. They blame nobody and never ask anyone to
 *    change a filter;
 *  - every screen that waits for a school code shows it from the start,
 *    above the code box and above "Send a new email";
 *  - it is only on our pages: no email carries the link.
 *
 * Read as text: the components are TSX, which node can't load.
 *
 * Run with:
 *   node --test src/lib/auth/junk-help.test.ts
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

// A specifier in a variable, so the type checker leaves the `.ts` path alone.
const helpPath = "./junk-help.ts";
const { JUNK_HELP, OTHER_INBOX_HELP, OUTLOOK_JUNK_URL } = (await import(helpPath)) as typeof import("./junk-help");

const SRC = new URL("../../", import.meta.url);
/** A source file without comments, line breaks folded so a tag split over lines still matches. */
const read = (file: string) =>
  readFileSync(new URL(file, SRC), "utf8")
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, " ")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|\s)\/\/[^\n]*/g, " ")
    .replace(/\s+/g, " ");
const WORDS = [...Object.values(JUNK_HELP), ...Object.values(OTHER_INBOX_HELP)];

test("the link is Outlook's Junk folder and nothing else", () => {
  assert.equal(OUTLOOK_JUNK_URL, "https://outlook.cloud.microsoft/mail/junkemail");
  const url = new URL(OUTLOOK_JUNK_URL);
  assert.equal(url.protocol, "https:");
  assert.deepEqual([url.search, url.hash, url.username, url.password, url.port], ["", "", "", "", ""]);
  assert.doesNotMatch(OUTLOOK_JUNK_URL, /@|%40|\d{4,}|login_hint|code|token|[?&#]/i);
});

test("the link is the fixed address as it is, in a new tab that can't see this one", () => {
  const help = read("components/auth/JunkHelp.tsx");
  const links = help.match(/<a\b[^>]*>/g) ?? [];
  assert.equal(links.length, 1, "one link");
  // The constant itself: no template, no address, no code, no click handler.
  assert.match(links[0], /href=\{OUTLOOK_JUNK_URL\}/);
  assert.match(links[0], /target="_blank"/);
  assert.match(links[0], /rel="noopener noreferrer"/);
  assert.doesNotMatch(links[0], /onClick|\$\{|email|address|code/i);
  assert.doesNotMatch(help, /window\.open|location\./);
  // Read out as "Open Junk in Outlook (opens outside Vibe)"; the arrow is not.
  assert.match(help, /<span aria-hidden[^>]*> ↗ <\/span> <span className="sr-only"> \{JUNK_HELP\.linkNote\}<\/span>/);
  assert.doesNotMatch(help, /role="(?:alert|status)"|aria-live/, "calm: it never interrupts a screen reader");
});

test("nobody else spells the address out, and no email carries it", () => {
  const using = (dir: string): string[] =>
    readdirSync(new URL(dir, SRC), { withFileTypes: true, recursive: true })
      .filter((f) => f.isFile() && /\.(?:tsx?|html)$/.test(f.name) && !/\.test\.ts$/.test(f.name))
      .map((f) => `${f.parentPath}/${f.name}`)
      .filter((file) => /outlook\.cloud\.microsoft|outlook\.office(?:365)?\.com|https?:\/\/outlook\./i.test(readFileSync(file, "utf8")))
      .map((file) => file.slice(file.indexOf("/src/") + 5));
  assert.deepEqual(using("./"), ["lib/auth/junk-help.ts"]);
  for (const name of readdirSync(new URL("../supabase/templates/", SRC))) {
    const html = readFileSync(new URL(`../supabase/templates/${name}`, SRC), "utf8");
    assert.doesNotMatch(html, /outlook\.(?:office|cloud)/i, name);
  }
});

test("the words: Junk first, then Other, then Quarantine, with Microsoft's steps for the phone app", () => {
  assert.equal(`${JUNK_HELP.first} ${JUNK_HELP.why}`, "Check Junk first. School email can put new senders there.");
  assert.equal(JUNK_HELP.link, "Open Junk in Outlook");
  assert.equal(
    JUNK_HELP.app,
    "In the Outlook app: tap the icon at the top left, open your school account's folders, then tap Junk Email.",
  );
  assert.ok(JUNK_HELP.next.indexOf("Other tab") > 0);
  assert.ok(JUNK_HELP.next.indexOf("Quarantine") > JUNK_HELP.next.indexOf("Other tab"));
  // The one for an address that isn't a school one has no Outlook in it.
  assert.doesNotMatch(Object.values(OTHER_INBOX_HELP).join(" "), /outlook|school|quarantine/i);
});

test("the words promise nothing, blame nobody, and never ask anyone to change a filter", () => {
  for (const words of WORDS) {
    assert.ok(words.length <= 110, `short: ${words}`);
    // Not that the email is there, and not how fast it comes.
    assert.doesNotMatch(words, /\b(?:is|will be|it's|probably|definitely|always|usually|often|every)\b (?:there|in (?:your )?junk)/i, words);
    assert.doesNotMatch(words, /\b(?:second|minute|hour)s?\b|\bfast|\bquick|\binstant|\bright away/i, words);
    assert.doesNotMatch(words, /\bIU\b|Purdue|Microsoft|spam filter|blocked|fault|wrongly|mistake/i, words);
    assert.doesNotMatch(words, /safe senders|not junk|whitelist|allow ?list|turn off|disable|mark (?:it|as)|report/i, words);
    assert.doesNotMatch(words, /!|\bmust\b|urgent|warning/i, `calm: ${words}`);
  }
});

test("every waiting screen shows it from the start, above the code box and above sending again", () => {
  const order = (file: string, from: string, parts: string[]) => {
    const src = read(file);
    let at = src.indexOf(from);
    assert.ok(at >= 0, `${file}: ${from}`);
    for (const part of parts) {
      const next = src.indexOf(part, at);
      assert.ok(next >= at, `${file}: ${part} comes next`);
      at = next + part.length;
    }
  };
  // Right after sign-up (and the club link's form, which is the same one):
  // not behind the one-minute note.
  order("app/auth/signup/signup-form.tsx", "if (pending) {", [
    "<JunkHelp email={pending.email} />",
    "<ConfirmCodeForm",
    "{nothingYet ? (",
    "<strong>Nothing yet?</strong> Check Junk again, then Outlook&apos;s Other tab and your school&apos;s Quarantine.",
    "<ResendConfirmation",
    "junkHelp={false}",
  ]);
  // The school step.
  order("app/auth/school-email/page.tsx", "{sentTo ? ( <form onSubmit={onVerifyCode}", [
    "<JunkHelp email={sentTo} />",
    "vibe-auth-code-input",
    '"Send again"',
  ]);
  // The late-code page.
  order("components/auth/EmailLinkProblem.tsx", "export function EnterCodeCard(", [
    "<JunkHelp email={email} />",
    "<ConfirmRecovery rememberedEmail={email} junkHelp={false} />",
  ]);
  // Log in: the code box after a failed sign-in, then its plain resend help.
  order("app/auth/login/page.tsx", "{unconfirmedEmail ? (", [
    "<JunkHelp email={unconfirmedEmail} />",
    "<ConfirmCodeForm",
    "<ResendConfirmation initialEmail={unconfirmedEmail} junkHelp={false} />",
    "Need a new confirmation email?",
    "<ResendConfirmation initialEmail={resendEmail} />",
  ]);
  // Anywhere else the resend shows, it leads with Junk.
  const resend = read("components/auth/ResendConfirmation.tsx");
  assert.match(resend, /junkHelp = true,/);
  order("components/auth/ResendConfirmation.tsx", "return (", [
    "{junkHelp ? <JunkHelp email={hideEmailField ? null : seedEmail} /> : null}",
    "A new one cancels its code.",
    'className="vibe-auth-secondary"',
  ]);
});

test("the phone app's steps show on touch screens and narrow windows, by CSS alone", () => {
  const css = read("app/globals.css");
  assert.match(css, /\.vibe-auth-junk \.vibe-auth-junk-app \{ display: none; \}/);
  assert.match(
    css,
    /@media \(pointer: coarse\), \(max-width: 640px\) \{ \.vibe-auth-junk \.vibe-auth-junk-app \{ display: block; \} \}/,
  );
  assert.doesNotMatch(read("components/auth/JunkHelp.tsx"), /useIsMobile|usePlatform|userAgent/);
});
