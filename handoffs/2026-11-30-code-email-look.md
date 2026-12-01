# A cleaner code email (Mon Nov 30, 2026)

Franky, Nov 30: "lets make the verification email look a lot nicer and cleaner. and then use my [IU email] to test
things out."

**This builds on PR 21** (`claude/signup-easier`), because both change the sign-up email and its pages. Its base is
PR 21's branch, and it has everything in PR 21 up to `02710393`.

## What changed

- **One look for every code email:** sign-up, the school code, a personal email's code, and the yearly school check-in
  with its account-deletion warning. The code is the biggest thing in the email, on one warm panel, under "vibe." and
  "Your Vibe code." The time limit is bold. In the deletion warning, so are the deadline and what gets deleted. The
  page is white, and it turns Night when the device is dark and the mail app supports it.
- **One file makes it:** `src/lib/email/code-email-html.ts`. The app uses it for its three code emails.
  `supabase/templates/confirmation.html`, the sign-up email Supabase sends, is its output too. A test fails if they
  ever differ. Since later that night it makes two versions, and only the top differs: "text" (Supabase's) and "image"
  (the app's). See "The real logo" below.
- **Still a code and nothing to tap (S75):** no links, web fonts, tracking or hidden text, and nothing is fetched. The
  "text" version has no image. The "image" version's one picture travels inside the email, so the email is about
  50 KB. The HTML is about 2.6 KB in both, up from about 1 KB, and plain ASCII. It asks mail apps not to turn the code
  into a blue phone link.
- **The code is one unbroken piece of text,** so copying it gives exactly 8 digits.
- **A fix in the yearly check-in:** its HTML said "If you didn't start this, ignore this email." Vibe starts that email,
  and ignoring it can end with the account deleted. The text version already left the line out, and now the HTML does
  too. "Never share this code. Vibe will never ask you for it." stays in both.
- **"Type it" is now "Type this code"** in the sign-up, school and personal emails, in the HTML and the plain text. So
  it's clear even when the picture doesn't show. The yearly check-in already said "this code".
- **The cookie notice** also steps aside for the sign-in forms' error messages (`src/lib/legal/cookie-notice.ts`). It
  could cover one on a first visit, so it looked like nothing had happened.
- Otherwise the words are PR 21's, with "vibe." added on top and "Your Vibe code is:" now "Your Vibe code." in the HTML.
  Every time limit and subject line stays the same.

## How it was chosen

Three directions (Night, a light card, and a page with no card) were drawn in the browser, then scored by three
reviewers: brand and craft, mail apps, and speed and accessibility. The light card won after its outer card and borders
were removed. Pale text on an always-dark email was the riskiest choice, because some mail apps change only one of a
background and its text. The page with no card disappeared in one forced dark mode test.

## Checked

This part is about the "text" version. The picture and the hook have their own checks below.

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
- **Not checked:** a screen reader. Results from a real inbox go to Franky, not in this public file.

A nicer email isn't proof of faster delivery or fewer trips to Junk. Judge those by real results.

## Franky's steps

1. **Paste the sign-up email (5 minutes).** This changes a production setting, so it's yours to do. In Supabase >
   Authentication > Emails > Confirm signup, first copy today's whole body into a file on your Mac. That's your way
   back, so don't use "Reset template". Then replace the whole body with `supabase/templates/confirmation.html` from
   **this** PR. This is the only sign-up email to paste. Nobody should paste PR 21's. Keep the subject:
   `{{ .Token }} is your Vibe code`. The paste and the merges can go in any order: the code, its 1-hour life and the
   subject don't change. If you already pasted an earlier version, paste this one too: "Type it" is now "Type this
   code".
2. **Merge on your yes,** following every step of "Before this goes live" in `handoffs/2026-11-28-signup-easier.md`, in
   order. Squash-merge each PR with a title and message you write yourself. Never use GitHub's pre-filled text, a merge
   commit or a rebase merge. The school, personal and yearly check-in emails change when this reaches `main`, picture
   included. The sign-up email changes only with step 1. It gets the picture only if you turn the hook on later
   (below). Merging doesn't turn it on.

## Deploy notes

- With the hook off: no database, DNS or environment changes, and one Supabase email by hand (step 1). Turning the hook
  on later takes one Vercel setting and one Supabase setting (below).
- **To undo:** if the hook is on, turn it off first (below). Then revert this PR. For the sign-up email, paste back
  the copy you saved in step 1. Don't use Supabase's "Reset template" button: its default email has a link and no code.

## The real logo, and the sign-up hook (later on Nov 30)

Franky wants "our real logo/font" in the code emails. A mail app may not load a web font or a picture from a website,
so both are in one picture that travels inside the email.

### What was built

- **The picture:** "vibe." and "Your Vibe code." in Vibe's own fonts, attached to the email and shown at the top. The
  code and every instruction are still text. If a mail app doesn't show the picture, it can show its words instead
  ("vibe. Your Vibe code."), in the same colors as the rest of the email. The picture is
  `scripts/email-source/code-header-v1.png`, and `src/lib/email/code-email-header.ts` has the same bytes.
- **The school, personal and yearly check-in emails** get it when this reaches `main`. No other email does.
- **The sign-up email needs more,** because Supabase's own email can't attach a file. So there's now a **Send Email
  Hook**, `POST /api/hooks/send-email`. When it's on, Supabase asks our app to send its emails. **It's OFF.** Nothing
  calls it until Franky turns it on in Supabase, and it refuses everything until Vercel has its secret. Until then,
  sign-up uses `confirmation.html`.
- **What it sends:** the sign-up code with the picture, and the same three notices as today (password reset, sign-in
  link and email change), with no code and no link. **Nothing** for any other type: invites, reauthentication codes and
  the seven security notifications. Vibe's code uses none of them, and `supabase/config.toml` has none of them on.
- **Its rules, and why,** are at the top of `src/lib/auth/send-email-hook.ts`. It checks Supabase's signature and the
  size of each request, and sends each event's email once, even when Supabase asks again. It gives Resend 2.5 of
  Supabase's 5 seconds, and tries a dropped connection once more in that time. Only Resend's own yes, with the email's
  ID, counts as sent. It only logs fixed lines, and doesn't write to the database or our email log, so nothing else can
  slow it down.

### Before turning it on, check these in production

1. **PR 21's school-email rule is live,** in the app and in the database. With the hook on, Supabase's own check for
   mistyped or made-up email domains doesn't run. That rule covers sign-ups instead. Watch for bounces in Resend too.
2. **The sign-up pages explain a failed send.** This PR adds that (Dec 1). **Make sure it's live before the hook goes
   on.** After a failed send, the email can still arrive with a code that never works (see "What each failure looks
   like"). If that was a new sign-up, there's no account, so "Send a new email" sends nothing, and only signing up again
   works. The first two use `isNotSentError` in `src/lib/auth/email-link-errors.ts`: only the errors
   `unexpected_failure`, `hook_timeout` and `hook_timeout_after_retry`. **A lost connection keeps its old words.** Then
   Supabase may have finished, so the new code works and the last one doesn't (checked with the real Auth server).
   - **Sign-up:** "We couldn't finish signing you up. Sign up again in a minute. If a code from this try arrives, it
     won't work." If an account was already waiting, its earlier code still works. So until a later try works, or the
     page is reloaded, the 8-digit-code line says: "Did an earlier try say 'Check your email'? Type its code here
     first. If it doesn't work, sign up again."
   - **"Send a new email":** "Couldn't send a new code. If an email from this try still arrives, skip it, even though
     it's the newest. An earlier code may still work, or try again in a minute." The screens and the email itself say
     only the newest code works, so this one says which to skip. It's gone after a reload, and then the next send that
     works fixes it.
   - **After "Send a new email" works,** where the page can't know there's an account ("Enter your code", the link pages
     and Log in's "Need a new confirmation email?"): "Nothing after a while, even in Junk? There may be no account yet,
     so sign up again." Junk and time come first, because signing up again also cancels a code that's only slow.
3. **Security notifications:** in Supabase > Authentication > Emails, all seven are off (password, email or phone
   changed, sign-in method linked or unlinked, two-step sign-in added or removed). **If one is on, stop.** With the hook
   on, that email would stop and nobody would be told.
4. **The same sender:** `RESEND_FROM` on Vercel (Production) matches Supabase's SMTP sender name and address exactly:
   `Vibe <hello@connectvibe.app>`. `RESEND_API_KEY` there can send from connectvibe.app (the school codes use it now).
   `RESEND_BASE_URL` isn't set there.
5. **The code:** the email code is 6 to 10 digits (it's 8) and lasts 3600 seconds (the email says 1 hour). Confirm
   email and Secure email change are on.
6. **The way back:** Supabase's SMTP still works, and its four templates and subjects match `supabase/templates` and
   `config.toml`: Confirm signup, Reset password, Magic link and Change email address. Keep them all.
7. **Resend:** open tracking and click tracking are off for connectvibe.app. There's room under the plan's daily limit,
   and under Supabase's hourly email limit, which still applies with the hook on. Resend also limits requests per second
   for the whole team (10 by default, and the same for SMTP). Check your limit. If many people sign up in the same
   second, some may get an error and have to try again.
8. **Nothing in front of the site blocks Supabase's server.** Look at Vercel's firewall (Attack Challenge Mode, bot
   protection, your own rules). If Cloudflare ever sits in front of the site, check it too. Supabase can't answer a
   "prove you're a person" page.
9. **Vercel's Deployment Protection is set to Standard Protection. Keep it on.** It leaves the real site open to Supabase
   and closes every deployment's own address. That matters because an old deployment keeps the secret it was built
   with. Don't use "All Deployments", which would also block Supabase. "(Legacy) Pre-Production Deployments" isn't
   enough, because it leaves old production deployments open. (From Vercel's documents.)
10. **The address is exactly** `https://www.connectvibe.app/api/hooks/send-email`: https, www, lowercase, and no slash
    at the end. Without www, or with the slash, the app answers with a redirect (checked on a local build).
11. **Invites:** don't use Supabase's "Invite user" while the hook is on. It would send nothing.

### To turn it on, in this order

The Supabase button names here come from its public dashboard code, so check them on the real page before you start.

1. **Deploy this code** with the hook off. Do step 1 of "Franky's steps" too, because that email is the way back.
2. **Check the picture in a real inbox.** The sign-up email will use the same one. If your own account has no personal
   email, go to Settings > Account info > Personal email, enter one you can open and press "Send code". Nothing changes
   unless you type the code in. **If you already have one, don't remove it for this.** Check the next school, personal
   or yearly check-in code you get instead. (Resend's preview doesn't show pictures attached this way.)
3. **Make the secret** on your Mac. This copies it without showing it. Save it in your password manager. Never put it in
   a chat, an email or a screenshot, and never type one yourself:
   `echo "v1,whsec_$(openssl rand -base64 32)" | tr -d '\n' | pbcopy`
4. **Vercel first:** add `SEND_EMAIL_HOOK_SECRET` for Production only, as a Secret (it may say Sensitive). Then redeploy
   Production.
5. **Ten unsigned requests.** After the site has been idle for about an hour, run this in Terminal. It sends 10 requests
   over about 2 hours. They need no secret and send no email:
   `for i in {1..10}; do curl -s -X POST -w '  %{http_code}  %{time_total}s\n' https://www.connectvibe.app/api/hooks/send-email; [ $i -lt 10 ] && sleep 840; done`
   **Every one must say** `{"error":"bad_signature"}  401` **in under 2 seconds.** If not, don't go on:
   - 503: Vercel has no real secret, or wasn't redeployed after you added it.
   - 308: the wrong address. 404: this code isn't deployed.
   - Anything else, or a web page: something in front of the site is answering.
   - 2 seconds or more: too slow. Supabase waits 5 in all, and Resend can use 2.5 of them.

   Vercel's log must not say "part of SEND_EMAIL_HOOK_SECRET isn't a real secret" either. These requests never contact
   Resend, so they can't test that part.
6. **Publish the privacy wording** (below) after legal review, just before the next steps.
7. **Count unusually large accounts, every time, just before the hook goes on.** Run this in Supabase's SQL Editor. It
   only gives a number and shows nobody's details:
   `select count(*) from auth.users where octet_length(raw_user_meta_data::text) > 4096;`
   **It must be 0.** Vibe's sign-up page saves much less than that. If it isn't 0, don't turn the hook on. Look into
   those accounts first.
8. **Then Supabase:** Authentication > Hooks > add the Send Email hook. Choose HTTPS, and paste the address above and the
   same secret. "Enable Send Email hook" is already on, so **pressing Create hook turns it on straight away**. If it
   won't take your secret, let it make one, but don't press Create hook yet. Replace the secret on Vercel with that one
   (don't keep both: a good one would hide a bad one), redeploy, and check that one unsigned request gets the 401. A
   503 means our code can't use that secret. Then press Create hook.
9. **Right away: run the count again, then do the check below.** An account could have been made in between. If the
   count isn't 0, or anything looks wrong, turn the hook off and look into it after.

### How to check it

Don't make a test account. Vibe's Terms allow one account each, and PR 21 takes only a person's own school address.

- **Right away, use your own account:** in Supabase > Authentication > Users, open it and choose "Send password
  recovery". You should get one email from Vibe <hello@connectvibe.app>, with the subject "Vibe password reset request",
  no link and no code. In Resend it's there once, and Vercel's log has no new `[send-email-hook]` line. This checks the
  real secret, address, From line and Resend. If it fails, **turn the hook off.**
- **This doesn't check the sign-up email or "Send a new email".** Check those when a real new student signs up with
  their own school email. They should get one email, "<code> is your Vibe code", with the picture on top, and the code
  should work. If they need a new one, the last code should stop working. Keep the Hooks page open so you can turn it
  off at once. Do the same for the first sign-up after the site has been quiet for a while. One that works doesn't
  prove every quiet spell is fine.
- **Vercel's logs:** search for `[send-email-hook]`. When everything works, an email that goes out adds no line. Your
  ten test requests each add "signature check failed", and so does anyone else who tries the address. When a real
  sign-up has just failed, that line means the two secrets don't match.
- **Resend:** each email is there once. Check for bounces too.

### To turn it off at once

**In Supabase > Authentication > Hooks, open the Send Email hook's three-dot menu and choose Edit hook. Switch off
"Enable Send Email hook" and press Update hook.** Check that the card says Disabled. Don't press Delete hook. Supabase
goes back to SMTP and its own templates, with nothing to deploy. Then change the privacy wording back. Before you turn
it on again, do the count in step 7 again.

- **Always turn it off BEFORE** you roll Vercel back, revert this PR, or remove the secret, `RESEND_API_KEY` or
  `RESEND_FROM`. While it's on, any of those can stop every sign-up.
- **To replace the secret when nothing is wrong:**
  1. Put `new|old` on Vercel and redeploy.
  2. Send one unsigned request. Go on only if it gets the 401 **and** Vercel's log has no "part of
     SEND_EMAIL_HOOK_SECRET" line. That shows our code can use both, not that either one matches Supabase's.
  3. Save the new one in Supabase (Edit hook > Update hook). Check it with "Send password recovery", as above.
  4. Take the old one off Vercel and redeploy. Check it once more.
- **If a secret may have leaked,** don't use `new|old`:
  1. Turn the hook off in Supabase. Someone with the secret can call our address directly, so keep going.
  2. Put only a new secret on Vercel and redeploy.
  3. Make sure nobody can reach the older deployments (Standard Protection, above), or delete them. They still have the
     old secret.
  4. If anyone could have reached them, replace `RESEND_API_KEY` on Vercel too, redeploy, and check that a school or
     personal code still arrives. Then delete the old key in Resend.
  5. Turn the hook back on only after every step and check above passes again.

### What each failure looks like

When one of these stops a sign-up email, the pages say what item 2 above says. No half-made account is left after a new
sign-up, and after "Send a new email" the last code still works. Once the problem is fixed, trying again works as long
as Supabase's hourly email limit has room. The last two rows are different: "too many emails" has its own words (below),
and a security notification isn't part of signing up.

| What happened | How long it takes | `[send-email-hook]` line in Vercel's log |
|---|---|---|
| Resend refuses, is busy or breaks | right away | Resend refused an email |
| The connection to Resend fails twice, or the answer isn't Resend's own yes or no | right away | no real answer from Resend: the email was probably not sent |
| Resend takes over 2.5 seconds, or never answers | about 2.6 s | Resend ran out of time: the email may or may not have been sent |
| The two secrets don't match (**every** sign-up fails) | right away | signature check failed: refused |
| Vercel's secret is missing or not real (**every** sign-up fails) | right away | SEND_EMAIL_HOOK_SECRET is missing or isn't a real secret: nothing sent |
| One of two secrets on Vercel isn't real (**every** sign-up fails if it's the only one Supabase uses) | right away | part of SEND_EMAIL_HOOK_SECRET isn't a real secret: that part is ignored |
| Resend's settings are missing (**every** sign-up fails) | right away | RESEND_API_KEY, RESEND_FROM or RESEND_BASE_URL isn't usable: nothing sent |
| A new version of Supabase sends something this code can't read | right away | the event isn't one this code can read: nothing sent |
| A new account's first event is over 16 KB (they're normally about 1.5 KB) | right away | a new account's first event is too large: refused |
| A request is over 64 KB (anyone can send one, so this may not be Supabase) | right away | the request is too large: refused |
| Our answer takes over 5 seconds, for example after a very slow start | about 5 s | none |
| The site is down, or something blocks Supabase | up to 5 s | none |
| Too many emails this hour, failed tries included | right away | none |
| A security notification is on in Supabase | no error, and no email | (its name): no Vibe email, nothing sent |

- **A dead code can still arrive** when Resend is too slow, our answer is too late, or the connection fails and the
  second try doesn't work either. Resend may have the email, but Supabase has thrown its code away. After a new sign-up,
  the person must **sign up again**: there's no account yet, so "Send a new email" sends nothing. If an earlier sign-up
  already sent them a code, that one still works. **The same address can sign up again right away,** with an invite code,
  a shared code, a setup link or a members' link. While sign-up is closed, a different address is refused for 15
  minutes with an invite code, a setup link, or the last place on a members' link. After "Send a new email", the code
  from the last send that worked still works, even though the new email says only the newest one does. The next code
  that's sent normally works.
- **Slow replies work today, but not with the hook.** Through a test mail server on today's path, replies after 3 and
  6 seconds worked, and one that never came failed after 10. With the hook, a reply after 2.5 seconds is an error, and
  an email with a dead code can still arrive. Supabase waits only 5 seconds in all, so don't raise the limit without
  Vercel's real start times. If the "ran out of time" line shows up more than rarely, turn the hook off.
- **Failed tries count toward Supabase's hourly email limit,** because it checks the limit before it calls us. (It does
  that before it sends its own email today, too.) After an outage, sign-up can stay blocked, even on someone's first
  try, until the limit has room again or you raise it. The page then says "We can't send confirmation emails right now.
  Try again in a few minutes."
- **If one of the two email change notices fails,** the other has already gone out. The person who asked gets an error,
  and asking again sends both. Neither has a code or a link.

### Draft privacy wording, for legal review

The legal pages are **not** changed here. Publish all three drafts **just before** the hook goes on, and change them all
back if it goes off. Drafts 1 and 2 change the Privacy Policy in two places each: a page file and
`handoffs/legal-2026-10-04-privacy-v3/privacy-policy-final.md`. Draft 3 changes only the "Delete your account" page. Each
time, on the same day:

- Change the date in `src/app/legal/privacy/page.tsx` and on line 3 of `privacy-policy-final.md`.
- In draft 2's page file, make "section 6" a real link: `<Sec to="6">section 6</Sec>`.
- Run the check that compares the page with the text (`handoffs/legal-2026-10-04-privacy-v3/check/check.mjs`; see
  section 7 of `ARCHITECTURE.md`). It doesn't cover the "Delete your account" page, so read that one yourself.

1. `src/app/legal/privacy/sections-6-8-companies.tsx` (section 6, Supabase). Replace 'Supabase writes the "confirm your
   account" email and passes it to Resend to send.' with:

   > When Supabase needs to email you, it sends our server at Vercel some of your sign-in record (including your email
   > address), the IP address the request came from, and that email's code and link details. Our server uses only what
   > it needs to check the request, write the email and avoid sending it twice. Resend sends the email.

   **Two things were corrected from the first draft.** It left out the IP address, which the real Auth server sends (our
   code doesn't use it). It also said our server uses only what it needs to write the email. It also checks that
   Supabase sent the request, checks its size (using the date of the account's first email), and uses the code's hash
   so one event can't send twice.

2. `src/app/legal/privacy/sections-1-3-b.tsx` (section 3d, Email log). "We log each email our own software sends." stops
   being true, because the hook doesn't write to that log. Replace it with:

   > We log each email our own software sends, except the ones it sends for Supabase (section 6).

3. `src/app/legal/delete-account/page.tsx` ("Our email log"). "For each email our software sent you, the log keeps"
   stops being true for the same reason. Replace it with:

   > For each email our software sent you, except the ones it sends for Supabase, the log keeps

### Checked

`0f1c292a` is the last commit that changes how the app works. Later ones change only the Privacy Policy's words,
comments, tests and handoffs. From `4bde2cad` on, only comments changed in the email and hook code.

- **All 4,481 tests pass,** 164 more than PR 21, and the typecheck is clean. Full lint fails with 32 errors and 78
  warnings, the same as `main`, and none of the errors are in files these PRs change.
- **A production build (`0f1c292a`)** works with made-up settings, no internet and a made-up policy date. With the date
  placeholder it stops, on purpose. The picture, its content ID, the hook's code and its secret's name aren't in any
  file a browser downloads.
- **PR 21 is merged in** up to `02710393`, with normal merges, no conflicts and no hand edits.
- **The "text" version didn't change.** Before PR 21 was merged in, it was still byte for byte the same as before this
  part, for 509 different inputs. In `confirmation.html`, one line changed: "Type this code".
- **The tests catch real mistakes.** 89 bugs were planted one at a time in the email and hook code, before PR 21 was
  merged in, and the tests caught all 89. At `0f1c292a`, 76 more were planted in the newest changes to both PRs, and the
  tests caught 63. Seven of the 13 they missed could have hurt someone. New checks now catch all seven.
- **The sign-up pages, clicked through (`0f1c292a`):** Supabase's real Auth server (v2.196.0), Vibe's real sign-up gate
  with PR 21's migration, and a production build in Chromium, at 390px and on desktop, in light and dark. Resend and
  SMTP were stand-ins.
  - Sign-ups whose email failed: 52 of 52 checks with the hook on, and 52 of 52 with it off. Following the page led to an
    account in every case that was followed to the end.
  - Resends that failed, on all three screens: 96 of 96 with the hook on, and 96 of 96 with it off. The message was true
    each time, and each case ended with a code that worked.
  - After a failed email, signing up again with the same address worked right away with an invite code, a shared code, a
    setup link and a members' link (checked at `61d2ae85`; the gate hasn't changed since).
  - The cookie notice covered no error and no main button after 250 button presses, on several screens at five window
    sizes. While sign-up is open, it never shows on the sign-up page in some tall phone windows. That happens on `main`
    too, starting in shorter windows. Keyboard focus still brings it back.
- **PR 21's browser checks on both PRs together (`0f1c292a`):** 612 of 612. First, 13 checks needed the new words, and
  16 needed the link ID that a saved screen now keeps.
- **End to end: 211 checks, all passed,** and so did 38 checks of the sign-up email's drawings (both at `0f1c292a`, with
  a made-up policy date). Supabase's real Auth server (v2.196.0) called the real route, in a production build that could
  only reach this Mac. A stand-in took Resend's place, so nothing was sent. Each case had its own new account. The
  checks covered:
  - sign-up, a wrong code, and a resend (the old code stopped and the new one worked)
  - all three notices, with Secure email change on and off, and for an account with no email
  - every failure in the table, except missing Resend settings (a unit test covers those) and something blocking
    Supabase. Events this code can't read went straight to the route.
  - Supabase sending the same event again, which still sent one email
  - a dropped connection to Resend, before or after it took the email, and one that died while it was idle. Each sign-up
    still worked and sent one email. So did both email change notices at once.
  - replies from Resend after 2 and 3 seconds, and 200s that weren't a real yes
  - a first event just over and just under 16 KB, and just under 64 KB. After each one, a normal sign-up, a resend and a
    password reset request all worked for that address.
  - a badly pasted secret next to a good one: one unsigned request shows it in the log
  - the hook turned off, with the sign-up email coming through a mail catcher
  - our logs, our answers and the reports to Sentry, with no address, code, secret or hash in any of them
- **More cases, with the same Auth server and app:** 24 slow, odd or broken replies from Resend. None gave a false yes,
  and trying again worked every time a sign-up failed. An app that was frozen or idle for 7 seconds and woke up to a
  dead connection also worked: all 12 sign-ups went through. (Without the second try, none of the 12 did.)
- **Timing on this Mac:** once running, the hook answered in about 10 ms plus Resend's time. A brand-new server
  process's first answer took about 0.5 s, or 1.1 s when Resend took 0.6 s. When the Mac was busier, earlier runs took
  up to 1.8 s and 2.8 s. On a brand-new process with Resend never answering, the person got the error in 3.1 s (3.5 s in
  the slowest earlier run). Starting the process adds 0.2 to 0.8 s. A much slower start on Vercel could go past 5
  seconds, which is why the ten requests come first.
- **In a browser, not real mail apps:** all five emails in 320 drawings. They cover 320 to 700px wide, normal and 200%
  text, light and dark, and with and without the picture and the style block. Nothing goes past the edge. The sign-up
  email was also looked at by eye. When the picture is missing, its words are 17:1 or better, including with backgrounds
  dropped and in Chromium's forced dark mode. A mail app that makes the page dark but keeps dark text would still make
  every word hard to read (the known limit above).

### Not tested

- Production, the hosted Supabase (it may run a different version) and its dashboard, including its "Send password
  recovery" button. The Auth server's own password recovery request was tested.
- Vercel's real cold starts, firewall and Deployment Protection, and whether it freezes the app between requests. The ten
  unsigned requests look for slow starts and some blocks, but they come from your Mac and never contact Resend.
- The real Resend, and how long it keeps a connection open. The stand-in follows Resend's published rules for repeated
  keys.
- Real mail apps in this public file, real phones, and a screen reader (only what Chromium gives one was read).
- Cloudflare's real "are you a person" box. The cookie notice and the tokens were checked with a stand-in for it.
