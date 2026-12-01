# A cleaner code email (Mon Nov 30, 2026)

Franky, Nov 30: "lets make the verification email look a lot nicer and cleaner. and then use my [IU email] to test
things out."

**This builds on PR 21** (`claude/signup-easier`), because both change the sign-up email. Its base is PR 21's branch.

## What changed

- **One look for every code email:** sign-up, the school code, a personal email's code, and the yearly school check-in
  with its account-deletion warning. The code is the biggest thing in the email, on one warm panel, under "vibe." and
  "Your Vibe code." The time limit is bold. In the deletion warning, so are the deadline and what gets deleted. The
  page is white, and it turns Night when the device is dark and the mail app supports it.
- **One file makes it:** `src/lib/email/code-email-html.ts`. The app uses it for its three code emails.
  `supabase/templates/confirmation.html`, the sign-up email Supabase sends, is its output too. A test fails if they
  ever differ.
- **Still a code and nothing to tap (S75):** no links, images, web fonts, tracking or hidden text. The sign-up email is
  about 2.6 KB, up from about 1 KB, and plain ASCII. It asks mail apps not to turn the code into a blue phone link.
- **The code is one unbroken piece of text,** so copying it gives exactly 8 digits.
- **A fix in the yearly check-in:** its HTML said "If you didn't start this, ignore this email." Vibe starts that email,
  and ignoring it can end with the account deleted. The text version already left the line out, and now the HTML does
  too. "Never share this code. Vibe will never ask you for it." stays in both.
- Otherwise the words are PR 21's, with "vibe." added on top and "Your Vibe code is:" now "Your Vibe code." Every time
  limit, the subject lines and the text versions stay the same.

## How it was chosen

Three directions (Night, a light card, and a page with no card) were drawn in the browser, then scored by three
reviewers: brand and craft, mail apps, and speed and accessibility. The light card won after its outer card and borders
were removed. Pale text on an always-dark email was the riskiest choice, because some mail apps change only one of a
background and its text. The page with no card disappeared in one forced dark mode test.

## Checked

- All 4,271 tests pass, 24 of them new. Typecheck and lint are clean.
- **In a browser, not real mail apps:** the sign-up, school and deletion-warning emails at widths from 288 to 1200px,
  in light and dark, with and without the style block, and with text at 200% on phone widths. There's no sideways
  scrolling. Text is at least 4.5:1, and most of it is 7:1 or better. The code stays on one line at normal text size.
  With very large text it splits 4 and 4, or sometimes 7 and 1 if the mail app drops the style block.
- **Known limits:** a mail app that changes only the background or only the text can still make text hard to read.
  Today's email has the same limit. Mail apps that add their own links can still turn the code blue if they drop the
  style block. Classic Outlook for Windows may show a square panel.
- **The sign-up email through Supabase's real Auth server** (v2.196.0, in a throwaway local setup with a mail catcher;
  nothing was sent anywhere). The email it sent matched this file with only the code filled in: our notes were
  removed, the dark mode styles were kept, and there were no links. The subject and From line were right. A wrong code
  was refused. After a resend, the old code stopped working and the newest one signed in, but only once. Supabase
  sends HTML only, with no text version. Production may run a different version.
- **Not checked:** the personal and first check-in emails drawn in the browser (the tests cover their words), and a
  screen reader. Results from a real inbox go to Franky, not in this public file.

A nicer email isn't proof of faster delivery or fewer trips to Junk. Judge those by real results.

## Franky's steps

1. **Paste the sign-up email (5 minutes).** This changes a production setting, so it's yours to do. In Supabase >
   Authentication > Emails > Confirm signup, first copy today's whole body into a file on your Mac. That's your way
   back, so don't use "Reset template". Then replace the whole body with `supabase/templates/confirmation.html` from
   **this** PR. It replaces PR 21's step 3, so paste once. Keep the subject: `{{ .Token }} is your Vibe code`. The paste
   and the merges can go in any order: the code, its 1-hour life and the subject don't change.
2. **Merge on your yes:** PR 21 first, then this one, after checking that its base is `main`. The school, personal and
   yearly check-in emails change when this reaches `main`. The sign-up email changes only with step 1.

## Deploy notes

- No database, DNS or environment changes. One Supabase email, by hand (step 1).
- **To undo:** revert this PR. For the sign-up email, paste back the copy you saved in step 1. Don't use Supabase's
  "Reset template" button: its default email has a link and no code.
