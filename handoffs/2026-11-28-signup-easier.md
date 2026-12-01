# Sign-up is school email only, and a late code still works (Nov 28 to Dec 1, 2026)

Franky, Nov 28: sign-up is too hard, and the verification email can take about 30 minutes.

Franky, Nov 30: "Have students sign up with their school email only. Then later on once they have made their profile
they can choose to add personal emails. But lets see if we can fix this time delay."

**The Nov 30 decision replaces this branch's first version,** which let people start with any inbox. Nothing here is
live: no merge, no migration on production, no settings changed.

## What we know about the delay

**The cause isn't proven.** A mail service accepting an email doesn't show when it reached the person, or in which
folder. This branch doesn't claim to make email faster. It makes a late code usable, and makes each message true about
what just happened.

One cause of a *dead* code is certain: **asking for a new sign-up code cancels the one before it**
([Supabase's code](https://github.com/supabase/auth/blob/master/internal/api/mail.go)). The school step's codes don't
work that way.

## What changed

**1. A new account needs an IU or Purdue school email.**
- **The page:** one "School email" field. The problem shows under it once you leave the field or try to sign up. The
  cursor goes back to it, and the password, ticked box and any access code stay. After sign-up, "Wrong address? Go
  back and fix it" does the same.
- **The database:** `supabase/migrations/20261130100000_school_email_only.sql` adds one step to the sign-up gate, before
  every other step. It covers open sign-up, access codes, shared codes and club links. A refused sign-up claims no code
  and no club place. Addresses on `public.signup_allowlist` (review and team accounts) are the only way past.
- **One rule for new addresses,** used by the page, the gate, code requests, code checks, old links and confirmed school
  sign-ins. It lives in `src/lib/auth/new-school-email.ts` and in `auth_hooks.is_new_school_email`. One shared table of
  invented addresses (`new-school-email.cases.json`) checks both. `isSchoolEmail` (the yearly check-in, and what counts
  as a personal email) and how restrictions are matched haven't changed.
- **Existing accounts aren't touched.** The gate runs only when an account is made. An address an account has already
  verified is never judged again. Accounts that sign in with a personal email can still sign in, reset their password
  and do the school step.
- **Two things to know:** an allowlisted personal address can't use the public form. Those accounts are made by a
  script, as they are today. And someone a founder adds with a personal address can still use their access code, but
  signs up with their school email. "Add someone" now says so.

**2. A personal email comes later, if they want it.** It was already built (Settings > Account info). The last step of
setting up a profile now says "You can add a personal email later, in Settings. It's optional." It's only text, on
phone and desktop. A personal email never counts as school proof and never changes how the account signs in.

**3. Messages that are true about this try.**
- **After sign-up:** "Change" beside "Send a new email" is gone from this screen. It never moved the account, and
  Supabase answers success but sends nothing to an address with no account. The Log in and email-link pages keep it.
- **School-step limit:** it says no new email was sent and when to try again. The code box opens only if you say you
  already have a code. Every limit is the same.
- **Signing up again within a minute:** "No new email was sent this time", and to use the one sent a moment ago.
- Nothing new says whether an address has an account, or why an earlier try was refused. The "already used" answer
  hasn't changed.

**4. A late code still works.**
- The sign-up page says "Already have an 8-digit code? Type it here", and warns that signing up again cancels a code
  that's still on its way. `/auth/confirm` with no link is now "Enter your code". A link that really was cut short
  still says "This link is incomplete". From there: choose a password if needed, accept the Terms, then set up a
  profile. No password is stored on the device.
- School-step codes work for at least 6 hours (they were 30 to 60 minutes), and sending again doesn't cancel them.
- **The sign-up code still lasts 1 hour. Recommendation: keep it.** Supabase
  [advises 1 hour or less](https://supabase.com/docs/guides/deployment/going-into-prod). The same setting also covers
  [password reset, email change, magic links and invites](https://supabase.com/docs/guides/auth/auth-email-passwordless).
  Look again only if timing from real school inboxes shows codes often arriving after an hour.

**5. "Check Junk first" is the main help** (Dec 1). It shows as soon as a screen starts waiting for a school code, above
the code box and above sending again:
- **Where:** after sign-up (including from a club link), the school step, "Enter your code", Log in's code box and
  resend help, and the campus step in profile setup when an IU student adds a Purdue email. The one-minute "Nothing yet?" note starts with Junk too. Outlook's Other tab and the school's Quarantine
  are the next places to look. An address we know isn't a school one gets a shorter tip with no Outlook link.
- **What it says:** "Check Junk first. You can use the code from there." Nobody has to move the email, load its
  pictures or trust its sender. It doesn't promise that the email is there or how soon it will come. It gives no cause
  (none is confirmed), blames nobody, and never asks anyone to change a filter. It's plain text, not an alert, so it
  never interrupts a screen reader.
- **Before sending again,** wherever a sign-up code can be resent to a school address, it says: "Still waiting? Check
  Junk first, and give the last email time. A new code cancels the old one." The school step doesn't say this, because
  its codes don't cancel each other. It says sending again never cancels the first email.
- **"Open Junk in Outlook"** is one fixed link, `https://outlook.cloud.microsoft/mail/junkemail`, in a new tab
  (`rel="noopener noreferrer"`). It carries no email address, code or ID. It's only on our pages, never in an email.
- **Why that address:** in a fresh, signed-out browser at desktop and phone sizes, `outlook.office.com/mail/junkemail`
  redirects to it before Outlook asks who's signing in, so this skips a step. Microsoft lists both as
  [addresses Outlook needs](https://learn.microsoft.com/en-us/microsoft-365/enterprise/urls-and-ip-address-ranges).
  Microsoft's sign-in page doesn't show the Junk address. **The link wasn't tested with a student account, so whether
  Outlook opens in Junk after signing in isn't known.**
- **Written steps always show under the link,** in case it fails. Both sets come from Microsoft's help pages. On
  computers: "Or open Outlook and select Junk Email in the folder list"
  ([source](https://support.microsoft.com/en-us/outlook/filter-junk-email-and-spam-in-outlook)). On touch screens, the
  Outlook app's steps replace that line
  ([source](https://support.microsoft.com/en-us/outlook/how-do-i-view-my-sent-trash-archive-and-other-folders)). Only
  CSS picks between them, and if it can't tell, the folder list shows. According to the files Outlook publishes, the
  link should open in the browser on an iPhone. On Android it may open the app, and not always in Junk.
- **Going to Outlook and back keeps the code box and the digits,** even if the phone reloads the page or an in-app
  browser opens Outlook in the same tab. Each waiting screen saves in that tab only (`sessionStorage`): the address, any
  digits typed, and what it needs to show the same screen and countdown. It never saves a password, access code or club
  code, so after a reload, confirming leads to choosing a password. Digits come back only with the address they were
  typed for. The record isn't used an hour after it last changed (6 hours on the school step). It's removed when the
  code works or when the person goes back to change the address. The code is in `src/lib/auth/waiting-code.ts`.
- **The Purdue email step in profile setup** exists twice. The phone's (`StepCampus.tsx`) uses the same help. The
  computer's (`public/html/onboarding.html`) has no build step, so it has its own copy, and a test checks that the
  words, link and steps match exactly. Both are dark in light mode too, like the rest of profile setup. The line above
  the help is now "Check your Purdue email for the code." The address and digits stay in that tab for 6 hours after the
  code is sent, only for that account, and typing doesn't extend it. They're removed when the code works or with "Never
  mind". Picking another campus only hides the box. Replay never reads, saves or clears them. The rules are in
  `src/lib/onboarding/purdue-wait.ts`, and one test runs them and the computer page's copy on the same cases.

**6. Wording.** The Safe senders tip is gone, and nothing replaces it. The school step no longer says school emails can
be late or land in Junk. The support page, the store review notes, `ARCHITECTURE.md`, `QA_CHECKLIST.md` and
`.env.example` match the school-email rule.

**7. Privacy Policy:** section 2 (making an account, and what counts as a school email), section 11 (the allowlist, and
people a founder adds), and "Kept in your browser" (what a tab keeps while it waits for a code. It now says "a screen that adds a school
email", because there are two). The delete-account
page's allowlist line matches. The date is `<SHIP DAY>` in both copies, because it has to be the day this goes live.
**A production build stops until it's a real date.** The Terms version is the same, so nobody has to accept again.

## Checked

- **All 4,293 tests pass** (46 more than before this change, 28 of them for the Junk help and what a tab keeps). Types are clean. Lint has no errors, only warnings that
  were already there.
- **The migration, on a throwaway database** (same Postgres version and language settings as local, copied structure,
  no accounts, removed afterwards). Its own checks pass with sign-up open and closed, and it leaves nothing behind. Five
  deliberately broken versions were refused, open and closed. The rollback brings back the old gate exactly, and a
  second run is refused. `scripts/sql/waitlist-gate-check.sql`: 259 of 259, in 24 runs out of 24. That script used to
  pass or fail by chance, even with the old gate (it picked a random account). Now it makes its own.
- **After the migration, these md5s must match:** `hook_waitlist_gate` `492991f27510d602b0ea7dedacfa207a`,
  `is_new_school_email` `e168d3c6797ec7f30835de4a4ae3aabb`.
- **The two copies of the rule** agree on the shared table (93 addresses) and on 40,000 made-up random ones. The
  database's own language settings would have let a look-alike letter through. That's why it compares plain characters.
- **Direct calls to Supabase's own Auth server:** 75 of 75 checks pass on both v2.189.0 and v2.196.0. They cover
  personal, school and allowlisted addresses with sign-up open and closed, and with an access code, a shared code, a club
  link and the probe. They also cover sign-in codes, magic links, invites, anonymous and phone sign-up, and that a
  refusal claims nothing. Existing accounts can still sign in, stay signed in, reset a password and ask for a code.
  `scripts/waitlist-gate-e2e.mjs`: 38 of 38.
- **Both deploy orders:** the live app's own code reads the new refusal as unknown, so it shows its generic line. With
  the old gate, a school address can still sign up.
- **In a browser, from start to finish** (made-up addresses, local services, nothing sent), at 390 px in dark and light
  and on desktop in dark, mostly by keyboard. A personal address, a typo and the way back, the gate's refusal (a stand-in
  response), signing up again within a minute, a resend that cancelled the first code, and a wrong code. Then a late code
  after leaving the page, a new password, the Terms and the whole profile. Then a personal email in Settings: it can't
  sign in, prove a school or replace the sign-in email. An older account did the school step, hit its limit and asked
  for a password reset. Focus, alert and status roles are right, and nothing runs off the side at 390 px.
- **The Junk help, in Chromium** (headless, local services, made-up addresses): 192 of 192 checks. Outlook's addresses
  were answered by a stand-in on this Mac, and every email stayed in a local test inbox or a stand-in. Nothing was sent
  to Microsoft or to any real mailbox.
  - **Every waiting screen:** after sign-up, "Enter your code" and Log in's code box at 390 px and on desktop, each in
    light and dark. The school step on a phone in light and on desktop in dark. A club link, the one-minute note and
    Log in's resend help on a phone in light. The help shows at once, in the right order, and nothing runs off the side.
    Text contrast was measured on the first five, and was 10.3 to 1 or better.
  - **Written steps:** exactly one set shows on every screen checked for layout. A narrow window on a computer gets the
    folder-list line, and so does a page without the touch rule.
  - **The link:** it opens a new tab at exactly the fixed address. It sends no referrer, and Outlook's tab can't reach
    Vibe's.
  - **Keyboard and screen-reader text:** focus goes from the headline to the link, then to the code box, with a clear
    ring. The link is read as "Open Junk in Outlook (opens outside Vibe)". Nothing is cut off at 320 px or when the
    help's text is about twice as big.
  - **Reloads:** after sign-up, on the school step and Log in, from a club link, and in an installed-app layout.
    **Back, after Outlook opened in the same tab:** after sign-up and on "Enter your code". The code box and digits came
    back each time. After a reload, real codes worked from sign-up, Log in and a club link. The sign-up one went on
    through the password and the Terms to profile setup.
  - **The store app's layout (iPhone, with a stand-in for its sheet):** Outlook opens once, in the sheet over Vibe, and
    the code box and digits stay underneath.
- **The Purdue step, in Chromium** (same setup): 105 of 105 more checks. They cover the phone and computer versions in
  both looks, a touch tablet (it gets the computer version), and a 320 px phone.
  - The help appears only after a code is sent, above the code box, with the same words, link and steps. Contrast is 9.9
    to 1 or better, the link has a focus ring, and nothing is cut off.
  - **Reloads:** the code box, address and digits come back, and Indianapolis stays picked. Picking another campus and
    then Indianapolis brings them back too. "Never mind" removes them for good. Back after Outlook opened in the same tab
    works in both versions. After a reload, a wrong code kept the box, and the real one verified the Purdue email in
    both. Purdue's campuses then showed, and nothing stayed saved.
  - The iPhone store app's layout, and replay: it sent nothing and left a real record alone.
- **Fixed along the way:** focus now goes to the code box after "I already have a code", and there's space under the
  late-code line.
- **Privacy Policy:** the page and the text match, 1,329 of 1,329 sentences.

**Not checked:**
- production, the live site, real email, or the live human check (off in these tests)
- a real screen reader, a real phone, or the real store, Outlook or in-app-browser apps. The layouts above were
  emulated, which can't show how those apps handle the link.
- the link with any student account, so also where it lands after signing in
- either set of written steps on a real device. Their wording follows Microsoft's help pages.
- in a browser: closed sign-up (tested directly against Auth), joining a club from its link after choosing a password,
  and "Add someone". On desktop, the last profile step was shown directly, not reached by going through all six.
- `club-links-e2e.mjs` and `prereg-e2e.mjs`. They write straight to the shared local database, so they weren't run. The
  first one's addresses and the refusal it expects are updated. Run both once the migration is on the local stack.

## Before this goes live (each needs Franky's yes)

1. **The private checks first.** Read-only counts on production come before release, and their results could change the
   address rule. They're described privately, not in this repo. Don't merge or run the migration before them.
2. **Set the Privacy Policy date** in `src/app/legal/privacy/page.tsx` and line 3 of the policy text, to the day it goes
   live. Then run the checker again.
3. **Merge, and wait for the deploy.** Then check the live sign-up page without making a second account (the Terms
   allow one).
4. **Run the migration soon after,** the same day if possible. Check both md5s it prints against the ones under
   "Checked".

**Why the app goes first.** Both orders are safe:
- **New app, old gate:** the page and server already ask for a school email. A direct request can still make an account
  with another email, as it can today, but it can't get school proof with one.
- **Old app, new gate:** refusals are right, but the old page says "Something went wrong. Try again in a minute."

**Roll back:** the migration's header has the steps (tested on a throwaway database). To roll back the app, revert the
PR. Update the Privacy Policy text and date if that changes what's true.

**One thing at deploy time:** a school-step code emailed just before the deploy stops working. Sending again gives a
new one.

**After it's live:** on a real iPhone and Android phone, tap "Open Junk in Outlook" signed in and signed out. Check
where it opens, and that the digits are still there when you come back.

**After a reload,** Log in's "Need a new confirmation email?" section comes back closed. It has no code box, so no
digits are lost. The code box after an unconfirmed sign-in does come back.

## For Franky or a lawyer to decide

- **The Terms** (nothing changed here) ask for a ".edu" address from any accredited U.S. college, not IU or Purdue. The
  child-safety page says the Terms ask for IU or Purdue. Those two pages already disagreed. Fixing the Terms means
  raising the version, so everyone has to accept again.
- **Telling people.** The policy says we aim to tell account holders about changes that matter. Decide if this is one.
- **Out of date already:** the Terms and section 13 say new Terms are coming in October.

Not changed: how long sign-up codes last, every limit, and the "already used" answers.
