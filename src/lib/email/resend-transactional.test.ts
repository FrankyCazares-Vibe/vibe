/**
 * Every email the app sends itself, through the installed Resend SDK, to see
 * exactly what would go out (Nov 30, 2026). The three code emails have the
 * picture version, its one attachment, and the exact subject and words below.
 * No other email has an attachment.
 *
 * Run with:
 *   node --test src/lib/email/resend-transactional.test.ts
 *
 * WHY THE RESOLVE HOOK: "server-only" is an empty module, the send log is a
 * stand-in that only notes the kind, and "@/…" and extensionless imports find
 * their .ts files. The words, the SDK and the HTML are real. Nothing is sent:
 * `fetch` is a stand-in and the key is made up.
 */

import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("resend-transactional.test.ts needs Node >= 22.15 (module.registerHooks)");

const SRC = new URL("../../", import.meta.url);
const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const STUBS: Record<string, string> = {
  "server-only": stub(""),
  "@/lib/email/send-log": stub(
    "export async function sendLogged(kind, to, userId, send) {\n" +
      "  globalThis.__kinds.push(kind);\n" +
      "  const { error } = await send();\n" +
      "  return error ? { ok: false, errorCode: 'x', errorMessage: 'x', httpStatus: null } : { ok: true, providerMessageId: 'x' };\n" +
      "}",
  ),
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const found = STUBS[specifier];
    if (found) return { url: found, format: "module", shortCircuit: true };
    if (specifier.startsWith("@/")) return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC).href, context);
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith(".") && !/\.[cm]?[jt]sx?$/.test(specifier)) return nextResolve(`${specifier}.ts`, context);
      throw err;
    }
  },
});

const kinds: string[] = [];
(globalThis as unknown as { __kinds: string[] }).__kinds = kinds;
process.env.RESEND_API_KEY = "re_made_up";
process.env.RESEND_FROM = "Vibe <hello@example.com>";

const specifier = "./resend-transactional.ts";
const mail = (await import(specifier)) as typeof import("./resend-transactional");
const headerSpecifier = "./code-email-header.ts";
const { CODE_HEADER_ATTACHMENT } = (await import(headerSpecifier)) as typeof import("./code-email-header");
const htmlSpecifier = "./code-email-html.ts";
const { codeEmailHtml } = (await import(htmlSpecifier)) as typeof import("./code-email-html");

type Sent = { from: string; to: string[]; subject: string; html: string; text: string; attachments?: unknown };

/** The one request the SDK makes while `send` runs. */
async function sentBy(send: () => Promise<void>): Promise<Sent> {
  const realFetch = globalThis.fetch;
  const bodies: string[] = [];
  globalThis.fetch = async (_url, init) => {
    bodies.push(String(init?.body));
    return Response.json({ id: "made-up" });
  };
  try {
    await send();
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.equal(bodies.length, 1);
  return JSON.parse(bodies[0]) as Sent;
}

const TO = "name@iu.edu";
const CODE = "00000101";
const SAFETY = "Never share this code. Vibe will never ask you for it.";
const SAFETY_OR_IGNORE = `${SAFETY} If you didn't start this, ignore this email.`;
const CHECKIN =
  "Once a year we check that you still have this school inbox. Open Vibe and type this code. Or add a personal email in Settings and we won't ask again.";
const COUNTDOWN =
  "We asked whether you still have this school inbox and didn't hear back. Type this code in Vibe, or add a personal email in Settings, by December 14, 2026. If you do neither, your Vibe account and everything in it will be deleted then.";

const CODE_EMAILS = [
  {
    name: "school code",
    kind: "school_verification",
    send: () => mail.sendSchoolVerificationEmail(TO, "https://example.com/never-sent", CODE),
    subject: "00000101 is your Vibe code",
    line: "Type this code on the Vibe page where you asked for this email. It works for at least 6 hours.",
    bold: ["at least 6 hours"],
    small: SAFETY_OR_IGNORE,
  },
  {
    name: "personal email code",
    kind: "personal_email_code",
    send: () => mail.sendPersonalEmailCodeEmail(TO, CODE),
    subject: "00000101 is your Vibe code",
    line: "Type this code in Vibe to add this address to your account. It works for 30 minutes.",
    bold: ["30 minutes"],
    small: SAFETY_OR_IGNORE,
  },
  {
    name: "yearly check-in",
    kind: "school_checkin",
    send: () => mail.sendSchoolCheckinEmail(TO, CODE, "checkin", null),
    subject: "00000101 is your Vibe check-in code",
    line: CHECKIN,
    bold: [],
    small: SAFETY,
  },
  {
    name: "deletion warning",
    kind: "school_checkin",
    send: () => mail.sendSchoolCheckinEmail(TO, CODE, "countdown", "December 14, 2026"),
    subject: "Keep your Vibe account: your code is 00000101",
    line: COUNTDOWN,
    bold: ["by December 14, 2026", "your Vibe account and everything in it will be deleted then"],
    small: SAFETY,
  },
];

for (const { name, kind, send, subject, line, bold, small } of CODE_EMAILS) {
  test(`${name}: the picture, its one attachment, and the exact subject and text`, async () => {
    kinds.length = 0;
    const sent = await sentBy(send);
    assert.deepEqual(kinds, [kind], "logged as before");
    assert.deepEqual([sent.from, sent.to, sent.subject], ["Vibe <hello@example.com>", [TO], subject]);
    assert.equal(
      sent.text,
      [`Your Vibe code is: ${CODE}`, "", line, "", small, "Questions: help@connectvibe.app"].join("\n"),
    );
    assert.equal(sent.html, codeEmailHtml({ code: CODE, line, bold, small, header: "image" }));
    assert.deepEqual(sent.attachments, [
      {
        content: CODE_HEADER_ATTACHMENT.content,
        filename: "vibe.png",
        content_type: "image/png",
        content_id: "vibe-code-header",
      },
    ]);
  });

  test(`${name}: still refuses a code that isn't digits, before anything is sent or logged`, async () => {
    kinds.length = 0;
    const bad = "<b>1</b>";
    const senders: Record<string, () => Promise<void>> = {
      school_verification: () => mail.sendSchoolVerificationEmail(TO, "", bad),
      personal_email_code: () => mail.sendPersonalEmailCodeEmail(TO, bad),
      school_checkin: () => mail.sendSchoolCheckinEmail(TO, bad, "checkin", null),
    };
    await assert.rejects(senders[kind], /digits only/);
    assert.deepEqual(kinds, []);
  });
}

const OTHER_EMAILS: Array<[string, () => Promise<void>]> = [
  ["password reset", () => mail.sendPasswordResetEmail(TO, "https://example.com/reset")],
  ["sign-in hint", () => mail.sendSigninHintEmail(TO, "n•••@example.com")],
  ["waitlist confirm", () => mail.sendWaitlistConfirmEmail(TO, "https://example.com/a", "https://example.com/b")],
  [
    "access code",
    () =>
      mail.sendWaitlistInviteEmail(TO, "Name", "VIBE-7KQ2-M9XD", "2026-12-31T00:00:00Z", "https://example.com/c", "https://example.com/d"),
  ],
];

for (const [name, send] of OTHER_EMAILS) {
  test(`${name}: no attachment and no picture`, async () => {
    const sent = await sentBy(send);
    assert.ok(!("attachments" in sent));
    assert.doesNotMatch(sent.html, /cid:|vibe-code-header|<img/i);
  });
}
