/**
 * Where the Privacy Policy says Cloudflare's check that you are a person runs
 * (sections 3e, 3h and 6), and where the code draws it. The box is
 * src/components/auth/TurnstileBox.tsx. It is drawn on the Log in page and in
 * "Send a new email" (ResendConfirmation.tsx). The sign-up page and the club
 * link page draw the quick start, which has no box, and a sign-in with an
 * @username goes through our own server, which never sends the box's code.
 *
 * Each block reads the code the words describe, so a change to either side
 * fails here until the other side follows.
 *
 * Run with:
 *   node --test src/lib/legal/human-check-policy.test.ts
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import test from "node:test";

const root = new URL("../../../", import.meta.url);
const readRoot = (file: string) => readFileSync(new URL(file, root), "utf8");

/** One line, with the TSX entities and the Markdown bold written plainly. */
function plain(text: string): string {
  return text
    .replace(/\{" "\}/g, " ")
    .replace(/&apos;/g, "'")
    .replace(/&ldquo;|&rdquo;|&quot;/g, '"')
    .replace(/\*\*/g, "")
    .replace(/\s+/g, " ");
}

const TEXT_FILE = "handoffs/legal-2026-10-04-privacy-v3/privacy-policy-final.md";
const PAGE_DIR = "src/app/legal/privacy/";

function pageCopy(): string {
  return readdirSync(new URL(PAGE_DIR, root))
    .filter((f) => f.endsWith(".tsx"))
    .sort()
    .map((f) => readRoot(PAGE_DIR + f))
    .join("\n");
}

/** Every non-test source file under src, as [path, text]. */
function sourceFiles(dir = "src/"): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const entry of readdirSync(new URL(dir, root))) {
    const path = `${dir}${entry}`;
    if (statSync(new URL(path, root)).isDirectory()) out.push(...sourceFiles(`${path}/`));
    else if (/\.(ts|tsx)$/.test(entry) && !/\.test\.tsx?$/.test(entry)) out.push([path, readRoot(path)]);
  }
  return out;
}

/** The source files that import a module by its file name. */
function importersOf(files: Array<[string, string]>, name: string): string[] {
  const from = new RegExp(`from "[^"]*/${name}"`);
  return files.filter(([, text]) => from.test(text)).map(([path]) => path).sort();
}

test("the box is drawn on Log in and in Send a new email, and not by the quick start", () => {
  const files = sourceFiles();
  assert.deepEqual(
    importersOf(files, "TurnstileBox"),
    [
      "src/app/auth/login/page.tsx",
      "src/app/auth/signup/signup-form.tsx",
      "src/components/auth/ResendConfirmation.tsx",
    ],
    "a new screen draws the box: update 3e, 3h and 6",
  );
  // The old code form still holds a box, but no page draws the form.
  assert.deepEqual(importersOf(files, "signup-form"), [], "a page draws the old sign-up form: update 3e and 6");
  for (const page of ["src/app/auth/signup/page.tsx", "src/app/c/[code]/page.tsx"]) {
    assert.match(readRoot(page), /import \{ QuickStart \} from "[^"]*quick-start";/, `${page} draws the quick start`);
  }
  const quick = readRoot("src/app/auth/signup/quick-start.tsx");
  for (const word of ["TurnstileBox", "ResendConfirmation", "captchaOptions", "captchaToken"]) {
    assert.ok(!quick.includes(word), `the quick start now uses ${word}: update 3e and 6`);
  }
});

test("a sign-in with an @username never sends the box's code", () => {
  const login = plain(readRoot("src/app/auth/login/page.tsx"));
  const byName = login.indexOf("const byName = await signInWithUsername(supabase, username, password);");
  const byEmail = login.indexOf("await supabase.auth.signInWithPassword({ email: address, password,");
  assert.ok(byName > 0 && byEmail > byName, "Log in tries the @username first, through our own server");
  assert.ok(login.slice(byEmail, byEmail + 300).includes("options: captchaOptions(human)"), "an email sign-in sends the code");
  for (const file of ["src/lib/auth/username-login-client.ts", "src/app/api/auth/username-login/route.ts"]) {
    assert.ok(!/captcha/i.test(readRoot(file)), `${file} now sends the box's code: update 6`);
  }
  // Our server checks the password and hands out a one-time token; the
  // browser trades it with verifyOtp, which takes no box code.
  const route = readRoot("src/app/api/auth/username-login/route.ts");
  assert.ok(route.includes('admin.rpc("username_login_check",'), "the server checks the password for an @username");
  assert.ok(route.includes('generateLink({ type: "magiclink", email: address })'), "and answers with a one-time token");
  assert.ok(
    readRoot("src/lib/auth/username-login-client.ts").includes('verifyOtp({ token_hash: body.token, type: "magiclink" })'),
    "the browser trades it for its session",
  );
});

// The words, in both copies. Phrases cross no link and no tag.
const SAYS = [
  // 3e
  "Cloudflare's check that you are a person, on the Log in page and on screens that offer \"Send a new email\"",
  // 3h
  "runs inside the apps too, because they show the same Log in page.",
  // 6, Supabase
  "When you sign in with an email address or ask for a new email, Supabase sends the one-time code",
  // 6, Cloudflare
  "The Log in page and any screen that offers \"Send a new email\" load a small box straight from Cloudflare.",
  "The sign-up page does not.",
  "So it runs even if you sign in with your @username, which does not use it, or never ask for a new email.",
  "and which of the two forms it is.",
  "your browser sends that code to Supabase with a form that uses it.",
] as const;

const OLD = [
  "on the sign-in and sign-up pages",
  "The sign-up page, the sign-in page and any page that shows",
  "which of the three forms it is",
  "So on the \"Check your email\" screen it runs",
  "When you sign in, sign up or ask for a new email",
  "because they show the same sign-in pages",
] as const;

test("both copies of the Privacy Policy say where the check runs, and no more", () => {
  for (const [name, copy] of [["text", plain(readRoot(TEXT_FILE))], ["page", plain(pageCopy())]] as const) {
    for (const phrase of SAYS) assert.ok(copy.includes(phrase), `the ${name} is missing "${phrase}"`);
    for (const old of OLD) assert.ok(!copy.includes(old), `the ${name} still says "${old}"`);
  }
});
