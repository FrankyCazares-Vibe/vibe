/**
 * The one look for every Vibe email that carries a code (Nov 30, 2026): the
 * school code, a personal email's code and the yearly school check-in.
 * supabase/templates/confirmation.html, the sign-up code Supabase sends, is
 * this function's output too; code-email-html.test.ts fails if they differ.
 * Change the look here, copy the output into that file, then paste that file
 * into the Supabase dashboard.
 *
 * A code and nothing to tap, on purpose (S75): no link, image, web font,
 * tracking or hidden text, so nothing is fetched and a mail scanner has
 * nothing to open. Keep it this small.
 *
 * - A background and its text color always sit in the same style, so a mail
 *   app keeps, drops or changes them together. Never set one alone.
 * - The style block is extra: Night in dark mode, tidier line breaks (a code
 *   too big for one line splits 4 and 4), and no blue on a code or address the
 *   mail app links by itself. The email is complete without it.
 * - No borders. Some mail apps darken fills and text but leave borders alone.
 * - The panel's left padding is 3px wider than its right, to balance the
 *   letter spacing after the last digit. Change one and change the other.
 * - The code is one unbroken piece of text, so copying it gives 8 digits.
 * - The wordmark's full stop is the only coral. Vibe's own fonts can't travel
 *   in an email, so Georgia stands in.
 *
 * Pure, so the test can load it: no imports.
 */

const SANS = "-apple-system,'Segoe UI',Helvetica,Arial,sans-serif";
const SERIF = "Georgia,'Times New Roman',serif";
const MONO = "ui-monospace,Menlo,Consolas,'Courier New',monospace";
const PAGE = "background-color:#FFFFFF;color:#1C1C1E";
const PANEL = "background-color:#F6F1EA;color:#1C1C1E";

export type CodeEmail = {
  /** Digits only, or Supabase's `{{ .Token }}`. Goes in as it is, so the caller checks it. */
  code: string;
  /** The instructions, the same string the text part uses. Fixed copy. Each sentence becomes a paragraph. */
  line: string;
  /** Phrases from `line` to make bold. Each must be in it exactly once, or this throws. */
  bold?: readonly string[];
  /** The safety line, in smaller type. Fixed copy. */
  small: string;
};

export function codeEmailHtml({ code, line, bold = [], small }: CodeEmail): string {
  let words = line;
  for (const phrase of bold) {
    // A programming error: the bold phrase and the line have drifted apart.
    if (words.split(phrase).length !== 2) {
      throw new Error(`The bold phrase must be in the line exactly once: "${phrase}"`);
    }
    // A function, so a "$" in the phrase is never read as a pattern.
    words = words.replace(phrase, () => `<strong>${phrase}</strong>`);
  }
  const instructions = words
    .split(/(?<=\.) (?=[A-Z])/)
    .map((s, i) => `<p style="margin:${i ? "12px 0 0" : "0"};font-size:17px;line-height:1.5;">${s}</p>`);

  // The line breaks between tags stay: a preview that only strips tags would
  // otherwise run the headline, the code and the instructions together.
  return [
    `<!doctype html>`,
    `<html lang="en">`,
    `<head>`,
    `<meta charset="utf-8">`,
    `<meta name="viewport" content="width=device-width, initial-scale=1">`,
    `<meta name="format-detection" content="telephone=no,date=no,address=no,email=no,url=no">`,
    `<title>Your Vibe code</title>`,
    `<style>`,
    `:root{color-scheme:light dark}`,
    `a{color:inherit !important;text-decoration:none !important}`,
    `p{text-wrap:pretty}`,
    `.bx p{text-wrap:balance}`,
    `@media (prefers-color-scheme:dark){`,
    `.pg{background-color:#0C0B0B !important;color:#F6F1EA !important}`,
    `.bx{background-color:#1F1D1C !important;color:#F6F1EA !important}`,
    `.sm{color:#CFC8BE !important}`,
    `}`,
    `</style>`,
    `</head>`,
    `<body class="pg" style="margin:0;padding:0;${PAGE};">`,
    `<table role="presentation" lang="en" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;table-layout:fixed;">`,
    `<tr><td class="pg" align="center" style="padding:24px 16px 40px;${PAGE};">`,
    `<table role="presentation" width="480" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:480px;margin:0 auto;table-layout:fixed;">`,
    `<tr><td class="pg" align="left" style="padding:0 0 16px;${PAGE};font-family:${SERIF};text-align:left;word-break:break-word;">`,
    `<p style="margin:0;font-size:22px;line-height:1.2;font-weight:700;letter-spacing:0;">vibe<span style="color:#FF5C35;">.</span></p>`,
    `<h1 style="margin:28px 0 0;font-size:26px;line-height:1.2;font-weight:700;letter-spacing:-.3px;">Your Vibe code.</h1>`,
    `</td></tr>`,
    `<tr><td class="bx" align="center" style="padding:24px 4px 24px 7px;${PANEL};border-radius:16px;font-family:${MONO};text-align:center;word-break:break-all;">`,
    `<p style="margin:0;font-size:42px;line-height:1.2;font-weight:700;letter-spacing:3px;">${code}</p>`,
    `</td></tr>`,
    `<tr><td class="pg" align="left" style="padding:24px 0 0;${PAGE};font-family:${SANS};text-align:left;word-break:break-word;">`,
    ...instructions,
    `<p class="sm" style="margin:32px 0 0;color:#5C5853;font-size:15px;line-height:1.5;">${small}</p>`,
    `<p class="sm" style="margin:8px 0 0;color:#5C5853;font-size:15px;line-height:1.5;">Questions: help@connectvibe.app</p>`,
    `</td></tr>`,
    `</table>`,
    `</td></tr>`,
    `</table>`,
    `</body>`,
    `</html>`,
    ``,
  ].join("\n");
}
