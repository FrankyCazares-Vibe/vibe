import "server-only";
import { createResendClient } from "@/lib/resend";
import { SCHOOL_CODE_LIFE_WORDS } from "@/lib/auth/school-code-life";
import { CODE_HEADER_ATTACHMENT } from "@/lib/email/code-email-header";
import { codeEmailHtml } from "@/lib/email/code-email-html";
import { signinHintEmail } from "@/lib/auth/signin-hint";
import { getSiteUrl } from "@/lib/auth/site-url";
import { sendLogged } from "@/lib/email/send-log";
import { maskEmail } from "@/lib/waitlist/admin-view";
import {
  WAITLIST_REPLY_TO,
  waitlistConfirmContent,
  waitlistDeliveryMode,
  waitlistDevLogLine,
  waitlistInviteContent,
  type WaitlistEmailContent,
} from "@/lib/waitlist/email-content";

function getFrom(): string {
  const from = process.env.RESEND_FROM?.trim();
  if (!from) {
    throw new Error(
      "Set RESEND_FROM (e.g. Vibe <hello@yourdomain.com>, an address that takes replies) to send transactional email.",
    );
  }
  return from;
}

// Brand tokens from docs/DESIGN_SYSTEM.md, matching the sign-in card.
// (supabase/templates/confirmation.html uses system fonts only, no web fonts.)
// Fraunces / DM Sans load in Apple Mail; everything else falls back to
// Georgia / system sans. Oct 19, 2026: the head link asks for Fraunces
// 700..900 with SOFT 100 (the app's soft titles; the file is no bigger), and
// the wordmark is 900, its one weight everywhere. The soft "vibe." cut itself
// can't travel in email without an image; only the code emails have one
// (code-email-header.ts).
const CREAM = "#FAF7F2";
const CHARCOAL = "#1C1C1E";
const BODY = "#5A564F";
// Text colours meet 4.5:1 on the white card and the cream page (contrast
// pass, Oct 12 2026): the grey matches --ink-muted in globals.css, and small
// coral words use ACCENT_INK. ACCENT stays for fills and the wordmark dot.
const MUTED = "#6C6761";
const ACCENT = "#FF5C35";
const ACCENT_INK = "#B83A1A";
const SERIF = "'Fraunces',Georgia,'Times New Roman',serif";
const SANS = "'DM Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";
const MONO = "ui-monospace,'SF Mono',Menlo,Consolas,'Courier New',monospace";
// The safety line under every code (code-email-html.ts has the look). The
// yearly check-in leaves out "ignore this email": Vibe starts that one, and
// ignoring it can end with the account deleted.
const CODE_SAFETY = "Never share this code. Vibe will never ask you for it.";
const CODE_SAFETY_OR_IGNORE = `${CODE_SAFETY} If you didn't start this, ignore this email.`;
// Invisible filler after the preheader so inbox previews stop there instead of
// reading on into the body.
const PREHEADER_PAD = "&#847;&zwnj;&nbsp;".repeat(90);

type BrandedEmail = {
  title: string;
  preheader: string;
  /** Rendered with the orange period, like every auth headline. */
  headline: string;
  /** Trusted HTML: callers pass fixed copy only. */
  intro: string;
  code?: { label: string; value: string; note: string };
  button?: { href: string; label: string; lead?: string };
  notes: string[];
  /** Where the footer's "Privacy policy" link lands. Fixed copy only. Default: the top of the policy. */
  privacyHref?: string;
};

const PRIVACY_URL = "https://www.connectvibe.app/legal/privacy";
/** Section 11, the waitlist's own notice: a person with no account lands on their part. */
const WAITLIST_PRIVACY_URL = `${PRIVACY_URL}#waitlist`;

/** Attribute-safe: the server-built URLs carry raw `&` between params. */
function escapeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Every interpolated value is fixed copy, digits, a waitlist access code, a
 * URL this server built, or (waitlist invite intro only) a typed name that
 * went through `escapeHtml` in src/lib/waitlist/email-content.ts.
 */
function brandedEmailHtml(e: BrandedEmail): string {
  // A waitlist access code (VIBE-7KQ2-M9XD, 14 characters) is twice as long
  // as a digit code: a smaller face keeps it on one line on a 375 px phone.
  const long = (e.code?.value.length ?? 0) > 10;
  const codeStyle = long
    ? "padding:12px 18px;font-size:24px;line-height:30px;letter-spacing:3px;white-space:nowrap"
    : "padding:12px 20px;font-size:30px;line-height:36px;letter-spacing:6px";
  const code = e.code
    ? `
            <p style="margin:0 0 10px;font-size:11px;line-height:16px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:${ACCENT_INK};">${e.code.label}</p>
            <table role="presentation" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td class="vibe-code${long ? " vibe-code-long" : ""}" bgcolor="#FFEEE8" style="background:#FFEEE8;border:1px solid #FFD6C8;border-radius:12px;${codeStyle};font-family:${MONO};font-weight:700;color:${CHARCOAL};">${e.code.value}</td>
              </tr>
            </table>
            <p style="margin:10px 0 26px;font-size:13px;line-height:20px;color:${MUTED};">${e.code.note}</p>`
    : "";
  const button = e.button
    ? `${e.button.lead ? `
            <p style="margin:0 0 12px;font-size:14px;line-height:21px;color:${BODY};">${e.button.lead}</p>` : ""}
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="vibe-btn">
              <tr>
                <td align="center" bgcolor="${ACCENT}" style="background:${ACCENT};border-radius:12px;">
                  <a href="${escapeAttr(e.button.href)}" style="display:block;padding:16px 22px;font-family:${SANS};font-size:16px;line-height:20px;font-weight:700;color:#FFFFFF;text-decoration:none;border-radius:12px;">${e.button.label} &rarr;</a>
                </td>
              </tr>
            </table>`
    : "";
  const notes = e.notes
    .map(
      (n, i) =>
        `<p style="margin:${i === 0 ? "26px 0 0;padding-top:20px;border-top:1px solid #F0EBE4" : "10px 0 0"};font-size:13px;line-height:20px;color:${i === 0 ? BODY : MUTED};">${n}</p>`,
    )
    .join("\n            ");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light only">
<meta name="supported-color-schemes" content="light only">
<meta name="format-detection" content="telephone=no,date=no,address=no,email=no">
<title>${e.title}</title>
<link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400..700&family=Fraunces:wght,SOFT@700..900,100&display=swap" rel="stylesheet">
<style>
  :root { color-scheme: light only; }
  body { margin: 0; padding: 0; background: ${CREAM}; }
  a[x-apple-data-detectors] { color: inherit !important; text-decoration: none !important; font: inherit !important; }
  @media (max-width: 520px) {
    .vibe-card { padding: 30px 22px 26px !important; border-radius: 20px !important; }
    .vibe-headline { font-size: 28px !important; line-height: 32px !important; }
    .vibe-code { font-size: 26px !important; letter-spacing: 4px !important; padding: 12px 16px !important; }
    .vibe-code-long { font-size: 20px !important; letter-spacing: 2px !important; padding: 12px 14px !important; }
  }
</style>
</head>
<body style="margin:0;padding:0;background:${CREAM};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${CREAM};">${e.preheader}${PREHEADER_PAD}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${CREAM}" style="background:${CREAM};">
  <tr>
    <td align="center" style="padding:32px 14px 28px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:480px;">
        <tr>
          <td class="vibe-card" bgcolor="#FFFFFF" style="background:#FFFFFF;border:1px solid #EEE8DF;border-radius:24px;padding:40px 36px 34px;font-family:${SANS};color:${CHARCOAL};">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td bgcolor="#F4F2EF" style="background:#F4F2EF;border-radius:999px;padding:5px 12px;font-family:${SERIF};font-size:18px;line-height:22px;font-weight:900;letter-spacing:-0.5px;color:${CHARCOAL};">
                  <a href="${getSiteUrl()}" style="color:${CHARCOAL};text-decoration:none;">vibe<span style="color:${ACCENT};">.</span></a>
                </td>
              </tr>
            </table>
            <h1 class="vibe-headline" style="margin:22px 0 12px;font-family:${SERIF};font-size:34px;line-height:38px;font-weight:700;letter-spacing:-1px;color:${CHARCOAL};">${e.headline}<span style="color:${ACCENT};">.</span></h1>
            <p style="margin:0 0 26px;font-size:15px;line-height:23px;color:${BODY};">${e.intro}</p>${code}${button}
            ${notes}
          </td>
        </tr>
        <tr>
          <td align="center" style="padding:20px 12px 0;font-family:${SANS};font-size:12px;line-height:18px;color:${MUTED};">
            <span style="font-family:${SERIF};font-weight:900;color:${CHARCOAL};">vibe<span style="color:${ACCENT};">.</span></span> &middot; Indianapolis<br>
            <a href="${escapeAttr(e.privacyHref ?? PRIVACY_URL)}" style="color:${MUTED};">Privacy policy</a>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;
}

/**
 * For students who installed Vibe (plan R16). The reset link opens a
 * browser, and on an iPhone the Home Screen app keeps its own sign-in, so
 * the new password is set in the browser and the app still needs it typed.
 * Worded to hold on every phone. Goes in both the HTML notes and the text
 * part, so it stays plain: no markup, no entities, no bare "<".
 */
const HOME_SCREEN_RESET_NOTE =
  "Using Vibe from your Home Screen? Set the new password on the page that opens, then open Vibe from your Home Screen and sign in with it.";

/**
 * Every attempt goes into the send log (send-log.ts); the log never
 * changes the outcome. A missing RESEND_API_KEY / RESEND_FROM throws inside
 * the send, so it is logged as `exception` and thrown here as before.
 */
export async function sendPasswordResetEmail(
  to: string,
  recoveryActionLink: string,
  userId: string | null = null,
  /**
   * An account made without a code logs in with its @username, so its reset
   * names it ("This link sets a new password for @maya_rod."). Letters,
   * numbers and "_" only; anything else is left out.
   */
  username: string | null = null,
): Promise<void> {
  const site = getSiteUrl();
  const name = typeof username === "string" && /^[a-z0-9_]{1,30}$/.test(username) ? `@${username}` : null;
  const forName = name ? `This link sets a new password for ${name}. After that, log in with ${name} and the new password.` : null;
  const outcome = await sendLogged("password_reset", to, userId, () =>
    createResendClient().emails.send({
      from: getFrom(),
      to: [to],
      subject: "Reset your Vibe password",
      html: brandedEmailHtml({
        title: "Reset your Vibe password",
        preheader: "Tap to choose a new Vibe password. Only the newest reset email works.",
        headline: "Reset your password",
        intro: forName
          ? `You asked to reset your Vibe password. ${forName}`
          : "You asked to reset your Vibe password. Tap below to choose a new one.",
        button: { href: recoveryActionLink, label: "Set a new password" },
        notes: [
          "Only the newest reset email works. Any browser or phone is fine.",
          HOME_SCREEN_RESET_NOTE,
          "Didn't ask for this? You can ignore this email &mdash; your password won't change.",
        ],
      }),
      text: [
        "You asked to reset your Vibe password.",
        ...(forName ? [forName] : []),
        "",
        `Set a new password: ${recoveryActionLink}`,
        "",
        "Only the newest reset email works. Any browser or phone is fine.",
        HOME_SCREEN_RESET_NOTE,
        "Didn't ask for this? You can ignore this email. Your password won't change.",
        "",
        site,
      ].join("\n"),
    }),
  );
  if (!outcome.ok) {
    throw new Error(outcome.errorMessage || outcome.errorCode);
  }
}

/**
 * IU verification email: the typed code first (works on any device — the
 * student types it where they're signed in), the link second (only works in a
 * browser signed in to the requesting account). Plain-text part included for
 * clients and scanners that drop HTML.
 */
export async function sendSchoolVerificationEmail(
  to: string,
  verifyUrl: string,
  code: string,
  userId: string | null = null,
): Promise<void> {
  // Interpolated unescaped below; the caller passes schoolEmailCode() output.
  // A programming error, not a send attempt, so it is not logged.
  if (!/^\d+$/.test(code)) {
    throw new Error("School verification code must be digits only.");
  }
  // A code and nothing to tap, on purpose (S75): a school's mail system can
  // open the links in an email to check them, and here there's nothing to
  // open. So: no link, no button, no web font, no footer link and nothing to
  // fetch; the code in the subject. The one picture (Nov 30, 2026) travels
  // inside the email. `verifyUrl` is no longer sent (the link route still
  // answers older emails). Keep this message this small.
  void verifyUrl;
  const life = `at least ${SCHOOL_CODE_LIFE_WORDS}`;
  const line = `Type this code on the Vibe page where you asked for this email. It works for ${life}.`;
  const outcome = await sendLogged("school_verification", to, userId, () =>
    createResendClient().emails.send({
      from: getFrom(),
      to: [to],
      subject: `${code} is your Vibe code`,
      html: codeEmailHtml({ code, line, bold: [life], small: CODE_SAFETY_OR_IGNORE, header: "image" }),
      attachments: [CODE_HEADER_ATTACHMENT],
      text: [
        `Your Vibe code is: ${code}`,
        "",
        line,
        "",
        CODE_SAFETY_OR_IGNORE,
        "Questions: help@connectvibe.app",
      ].join("\n"),
    }),
  );
  if (!outcome.ok) {
    throw new Error(outcome.errorMessage || outcome.errorCode);
  }
}

/**
 * The code for a personal address someone is adding to their account
 * (school email first, S75). The same small, link-free message as the school
 * code. `code` is `personalEmailCode()` output: digits only.
 */
export async function sendPersonalEmailCodeEmail(
  to: string,
  code: string,
  userId: string | null = null,
): Promise<void> {
  if (!/^\d+$/.test(code)) {
    throw new Error("Personal email code must be digits only.");
  }
  const line = "Type this code in Vibe to add this address to your account. It works for 30 minutes.";
  const outcome = await sendLogged("personal_email_code", to, userId, () =>
    createResendClient().emails.send({
      from: getFrom(),
      to: [to],
      subject: `${code} is your Vibe code`,
      html: codeEmailHtml({ code, line, bold: ["30 minutes"], small: CODE_SAFETY_OR_IGNORE, header: "image" }),
      attachments: [CODE_HEADER_ATTACHMENT],
      text: [
        `Your Vibe code is: ${code}`,
        "",
        line,
        "",
        CODE_SAFETY_OR_IGNORE,
        "Questions: help@connectvibe.app",
      ].join("\n"),
    }),
  );
  if (!outcome.ok) {
    throw new Error(outcome.errorMessage || outcome.errorCode);
  }
}

/**
 * The yearly school check-in (src/lib/auth/school-checkin.ts), to the school
 * address an account signs in with. Two moments, one code:
 *   "checkin"    a year has passed: still have this inbox?
 *   "countdown"  14 days went by unanswered: the account is deleted on
 *                `deadline` (a date in words) unless they answer or add a
 *                personal email.
 * The same small, link-free message as every code email. `code` is
 * `checkinCode()` output: digits only. `deadline` is our own formatted date.
 */
export async function sendSchoolCheckinEmail(
  to: string,
  code: string,
  moment: "checkin" | "countdown",
  deadline: string | null,
  userId: string | null = null,
): Promise<void> {
  if (!/^\d+$/.test(code)) {
    throw new Error("School check-in code must be digits only.");
  }
  const by = `by ${deadline ?? "the date shown in Vibe"}`;
  const loss = "your Vibe account and everything in it will be deleted then";
  const line =
    moment === "countdown"
      ? `We asked whether you still have this school inbox and didn't hear back. Type this code in Vibe, or add a personal email in Settings, ${by}. If you do neither, ${loss}.`
      : "Once a year we check that you still have this school inbox. Open Vibe and type this code. Or add a personal email in Settings and we won't ask again.";
  const subject = moment === "countdown" ? `Keep your Vibe account: your code is ${code}` : `${code} is your Vibe check-in code`;
  const outcome = await sendLogged("school_checkin", to, userId, () =>
    createResendClient().emails.send({
      from: getFrom(),
      to: [to],
      subject,
      html: codeEmailHtml({ code, line, bold: moment === "countdown" ? [by, loss] : [], small: CODE_SAFETY, header: "image" }),
      attachments: [CODE_HEADER_ATTACHMENT],
      text: [
        `Your Vibe code is: ${code}`,
        "",
        line,
        "",
        CODE_SAFETY,
        "Questions: help@connectvibe.app",
      ].join("\n"),
    }),
  );
  if (!outcome.ok) {
    throw new Error(outcome.errorMessage || outcome.errorCode);
  }
}

/**
 * "Your Vibe sign-in email": the note Forgot password sends when the address
 * typed is an account's school or personal email and not the one it signs in
 * with (src/lib/auth/signin-hint.ts has the rule and every word). `to` is the
 * typed address, never another one. `maskedSignIn` is `maskSignInEmail`
 * output ("g•••@gmail.com").
 *
 * The same small, link-free message as every code email, because `to` is
 * most often a school inbox: nothing to tap, nothing fetched, and no address
 * in it but the masked one.
 */
export async function sendSigninHintEmail(
  to: string,
  maskedSignIn: string,
  userId: string | null = null,
): Promise<void> {
  // Throws on anything that is not a masked address. A programming error,
  // not a send attempt, so it is not logged.
  const content = signinHintEmail(maskedSignIn);
  const outcome = await sendLogged("signin_hint", to, userId, () =>
    createResendClient().emails.send({
      from: getFrom(),
      to: [to],
      subject: content.subject,
      html: content.html,
      text: content.text,
    }),
  );
  if (!outcome.ok) {
    throw new Error(outcome.errorMessage || outcome.errorCode);
  }
}

// ---------------------------------------------------------------------------
// The waitlist's two emails (src/lib/waitlist/email-content.ts has the words)
// ---------------------------------------------------------------------------

/**
 * One waitlist email. Without a Resend key or From address outside
 * production, nothing is sent and nothing is logged to `email_sends`: one
 * `[waitlist-email:dev]` line in the dev-server log carries the link (and the
 * code) instead, so the flow can be finished by hand. In production without
 * them the send throws like the senders above (logged as `exception`).
 * Replies go to hello@. Throws when the send fails.
 */
async function sendWaitlistEmail(
  kind: "waitlist_confirm" | "waitlist_invite",
  to: string,
  content: WaitlistEmailContent,
  devLine: string,
): Promise<void> {
  const mode = waitlistDeliveryMode({
    nodeEnv: process.env.NODE_ENV,
    resendKey: process.env.RESEND_API_KEY,
    resendFrom: process.env.RESEND_FROM,
  });
  if (mode === "dev-log") {
    console.info(devLine);
    return;
  }
  const outcome = await sendLogged(kind, to, null, () =>
    createResendClient().emails.send({
      from: getFrom(),
      to: [to],
      replyTo: WAITLIST_REPLY_TO,
      subject: content.subject,
      html: brandedEmailHtml({
        title: content.subject,
        preheader: content.preheader,
        headline: content.headline,
        intro: content.intro,
        code: content.code,
        button: content.button,
        notes: content.notes,
        privacyHref: WAITLIST_PRIVACY_URL,
      }),
      text: content.text,
    }),
  );
  if (!outcome.ok) {
    throw new Error(outcome.errorMessage || outcome.errorCode);
  }
}

/** "Confirm your spot on the Vibe waitlist": the form's one email. Works 7 days. */
export async function sendWaitlistConfirmEmail(
  to: string,
  confirmUrl: string,
  leaveUrl: string,
): Promise<void> {
  const content = waitlistConfirmContent({ confirmUrl, leaveUrl, site: getSiteUrl() });
  const devLine = waitlistDevLogLine({ kind: "waitlist_confirm", maskedTo: maskEmail(to), url: confirmUrl });
  await sendWaitlistEmail("waitlist_confirm", to, content, devLine);
}

/**
 * "Your Vibe access code": the code box with the day it stops working
 * (`expiresAt`, from waitlist_issue_code), a "Create your account" button to
 * `/auth/signup?access_code=…`, and a "Take me off the list" link
 * (`manageUrl`, the newest `?token=` link with `leave=1`).
 */
export async function sendWaitlistInviteEmail(
  to: string,
  name: string,
  code: string,
  expiresAt: string,
  signupUrl: string,
  manageUrl: string,
): Promise<void> {
  const content = waitlistInviteContent({ name, code, expiresAt, signupUrl, leaveUrl: manageUrl, site: getSiteUrl() });
  const devLine = waitlistDevLogLine({
    kind: "waitlist_invite",
    maskedTo: maskEmail(to),
    url: signupUrl,
    code: content.code?.value,
    leaveUrl: manageUrl,
  });
  await sendWaitlistEmail("waitlist_invite", to, content, devLine);
}
