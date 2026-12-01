# Sign-up is school email only, and a late code still works (Nov 28 to 30, 2026)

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

**5. Wording.** The Safe senders tip is gone. The pages say school emails can arrive late or land in Junk, and to check
Junk, Outlook's Other tab and the school's Quarantine. The support page, the store review notes, `ARCHITECTURE.md`,
`QA_CHECKLIST.md` and `.env.example` match.

**6. Privacy Policy:** section 2 (making an account, and what counts as a school email) and section 11 (the allowlist,
and people a founder adds). The delete-account page's allowlist line matches. The date is `<SHIP DAY>` in both
copies, because it has to be the day this goes live. **A production build stops until it's a real date.** The Terms
version is the same, so nobody has to accept again.

## Checked

- **All 4,265 tests pass** (18 more than before this change). Types are clean. Lint has no errors, only warnings that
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
- **Fixed along the way:** focus now goes to the code box after "I already have a code", and there's space under the
  late-code line.
- **Privacy Policy:** the page and the text match, 1,325 of 1,325 sentences.

**Not checked:**
- production, the live site, real email, or the live human check (off in these tests)
- a real screen reader, a real phone, or the store apps
- in a browser: closed sign-up (tested directly against Auth), a club link's page, and "Add someone". On desktop, the
  last profile step was shown directly, not reached by going through all six.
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

## For Franky or a lawyer to decide

- **The Terms** (nothing changed here) ask for a ".edu" address from any accredited U.S. college, not IU or Purdue. The
  child-safety page says the Terms ask for IU or Purdue. Those two pages already disagreed. Fixing the Terms means
  raising the version, so everyone has to accept again.
- **Telling people.** The policy says we aim to tell account holders about changes that matter. Decide if this is one.
- **Out of date already:** the Terms and section 13 say new Terms are coming in October.

Not changed: how long sign-up codes last, every limit, and the "already used" answers.
