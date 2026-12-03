/**
 * The words of the four emails Supabase sends today, for when its Send Email
 * Hook is on and the app sends them instead (send-email-hook.ts).
 *
 * They are the same emails. auth-emails.test.ts fails unless each subject and
 * each piece of HTML here matches supabase/config.toml and its file in
 * supabase/templates (minus the file's comment). Change the words in both
 * places, and in the Supabase dashboard, the same day: the dashboard's copies
 * are what go out when the hook is off. The plain-text parts are extra,
 * because Supabase's own emails have none.
 *
 * - Sign-up is a code and nothing to tap. Here it has the picture at the top
 *   ("image"), so whoever sends it must attach CODE_HEADER_ATTACHMENT. The
 *   Supabase template is the "text" version.
 * - The other three are notices with NO link and NO code
 *   (notice-templates.test.ts has the why: either one would let a stranger,
 *   or a mail scanner, confirm or take over an account). A notice is only
 *   ever given an address, so there's no code or link to put in by mistake.
 *
 * Pure: one import, with no imports of its own.
 */

import { codeEmailHtml } from "../email/code-email-html";

export type AuthEmail = { subject: string; html: string; text: string };

/** The sign-up code email's fixed words. */
export const SIGN_UP_WORDS = {
  line: "Type this code on the Vibe sign-up page to finish signing up. It works for 1 hour, and only the newest code works.",
  bold: ["1 hour"],
  small: "Didn't sign up for Vibe? Ignore this email and nothing happens.",
} as const;

/** The lengths Supabase's "Email OTP length" setting allows. Production uses 8. */
const SIGN_UP_CODE_RE = /^\d{6,10}$/;

export function isSignUpCode(value: unknown): value is string {
  return typeof value === "string" && SIGN_UP_CODE_RE.test(value);
}

/** The sign-up code email, with the picture: attach CODE_HEADER_ATTACHMENT. */
export function signUpCodeEmail(code: string): AuthEmail {
  // It goes into the HTML unescaped. The message must never hold the value.
  if (!isSignUpCode(code)) throw new Error("A sign-up code must be 6 to 10 digits.");
  return {
    subject: `${code} is your Vibe code`,
    html: codeEmailHtml({ code, ...SIGN_UP_WORDS, header: "image" }),
    text: [
      `Your Vibe code is: ${code}`,
      "",
      SIGN_UP_WORDS.line,
      "",
      SIGN_UP_WORDS.small,
      "Questions: help@connectvibe.app",
    ].join("\n"),
  };
}

export type NoticeKind = "recovery" | "magic_link" | "email_change";

/** One paragraph each. The last one is the small print. */
const NOTICES: Record<NoticeKind, { subject: string; paragraphs: (address: string) => readonly string[] }> = {
  recovery: {
    subject: "Vibe password reset request",
    paragraphs: (address) => [
      `Someone asked to reset the Vibe password for ${address}. Vibe does not do that from this email.`,
      'To reset yours, open Vibe, tap Log in, then tap "Forgot?" next to Password.',
      "Did not ask? Ignore this email. Nothing changes.",
    ],
  },
  magic_link: {
    subject: "Vibe sign-in request",
    paragraphs: (address) => [
      `Someone asked for a sign-in link for ${address}. Vibe does not sign in that way.`,
      'Open Vibe, tap Log in and use your password. If you do not remember it, tap "Forgot?" next to Password.',
      "Did not ask? Ignore this email. Nothing changes.",
    ],
  },
  email_change: {
    subject: "Vibe sign-in email change request",
    paragraphs: (address) => [
      `Someone asked to make ${address} the sign-in email of a Vibe account. Vibe does not change sign-in emails that way.`,
      "To change your own, write to the Vibe team from the email you sign in with now. The Vibe Privacy Policy gives the address.",
      'Did not ask, and this came to the email you sign in with? Someone may be signed in as you. Open Vibe, go to Settings and tap "Sign out of other devices". Then tap Sign out, and on the Log in page tap "Forgot?" next to Password to choose a new password.',
      "Did not ask, and it came to any other email? Ignore it. Nothing changes.",
    ],
  },
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * A notice. `address` is the one it names: the account's own for recovery and
 * magic_link, and for email_change always the NEW one asked for, in both
 * copies. Never the account's current one there: that would show someone's
 * sign-in email to whoever owns the typed address.
 */
export function noticeEmail(kind: NoticeKind, address: string): AuthEmail {
  const { subject, paragraphs } = NOTICES[kind];
  const lines = paragraphs(escapeHtml(address));
  return {
    subject,
    html: [
      `<!doctype html>`,
      `<html lang="en">`,
      `<head>`,
      `<meta charset="utf-8">`,
      `<meta name="viewport" content="width=device-width, initial-scale=1">`,
      `<title>${subject}</title>`,
      `</head>`,
      `<body style="margin:0;padding:24px;background:#ffffff;font-family:-apple-system,'Segoe UI',Helvetica,Arial,sans-serif;font-size:16px;line-height:24px;color:#1c1c1e;">`,
      ...lines.map((line, i) =>
        i < lines.length - 1
          ? `<p style="margin:0 0 16px;">${line}</p>`
          : `<p style="margin:0;color:#5a564f;font-size:14px;line-height:21px;">${line}</p>`,
      ),
      `</body>`,
      `</html>`,
      ``,
    ].join("\n"),
    text: paragraphs(address).join("\n\n"),
  };
}
