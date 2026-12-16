# Reminders to Interested, and closing the removed/blocked and hidden-event gaps (Dec 15, 2026)

Franky's calls, Dec 15, 2026 (launch criteria calls 13, 14, 18, 19):

- 13: someone removed from a club, or blocked by one of its officers, can't RSVP to or check in at its events. They still see public listings.
- 14: "who came" lasts the term. Deleting a past event hides it, and its check-ins stay.
- 18: both reminders (the day before and the hour before) go to **Going and Interested**.
- 19: Otto keeps the dot. Only the launch criteria wording changes; there is no code change.

The code maps are in the session scratchpad: `map-d3.md`, `map-d6.md`, `map-reminders.md` and `map-critic.md`.

Most of 13 and 14 has been live since Dec 11 (#47): `event_part_state`, the `org_removals` table, the block trigger, `events.deleted_at` and the officers' term list. This change closes only the gaps the maps found, and does call 18.

## The one migration: `supabase/migrations/20261215200000_term_rules.sql`

House style follows 20261215100000:
- begin, then `lock_timeout`.
- A pre-flight that pins the md5 of every body it restates, accepting {file md5, the same body stored without comments} as 20261214100000:64-68 does.
- create or replace.
- A post-check with md5 pins and a rolled-back behaviour check, ended by a private SQLSTATE.
- notify pgrst, then commit.

Bodies carry no comments (the production connector drops them). Never write a literal `\u` in the file (the connector decodes it).

1. **Reminders (call 18):** `queue_event_reminders`. Change `r.status = 'going'` to `r.status in ('going', 'maybe')`. Everything else stays as it is: the windows, the hidden-club filter, `event_audience_ok`, and ON CONFLICT. Update the function comment.
2. **F1:** `event_checkin_mark`, the officer's "Mark as here".
   - It refuses a person who is kept out by the host club: in `org_removals`, or blocked by the club's owner or a current owner/admin. Write the rule inline, the same as `event_part_state`'s kept_out arm.
   - It refuses a hidden event (`deleted_at is not null`).
   - Answer with words the app already maps (src/lib/events/checkin-route.ts). Never tell the officer about a block.
3. **D6 hole:** `event_checkin_clear` and `event_checkin_unmark` refuse a hidden event, so check-ins kept by a hide can't be erased afterwards.
4. **F2:** a new AFTER UPDATE OF role trigger on `org_members`, plus the leave or delete arm.
   - When someone becomes owner/admin, drop the RSVPs and pending requests of the people they blocked, at the club's events that have not ended and are not hidden.
   - When an owner/admin is demoted, or leaves, while another current officer (or `orgs.owner_id`) has blocked them, drop their own upcoming RSVPs and requests the same way.
   - Mind the hand-over accept, which changes two roles in one transaction, and the trigger name order next to `chat_org_members_rooms` and `org_handovers_drop_on_role_change`.
5. **F3:** `org_members_drop_club_access` skips hidden events (`deleted_at is null`). Policy md:446 promises that a hidden event keeps its RSVPs.
6. **Critic 12:** the approval writers `events_admission_grandfather` and the voluntary-leave arm of `org_members_event_access_on_leave` never store an approval for a kept-out person.
7. **Unchanged and pinned:** `event_part_state`, `event_audience_ok`, `blocks_drop_club_event_access`, `run_event_reminders`, the cron job and the push trigger.

## App copy

- `src/lib/push/payload.ts`: the reminder fallback bodies say "An event you RSVP'd to", not "An event you're going to". Leave event_update's line alone: updates stay Going only.
- `src/components/settings/notifications-card-view.ts`: the Event reminders hint becomes "A day before and an hour before events you're going to or interested in, and updates from the club". Fix the comment above it too.

## Privacy Policy (same day as the database change)

Both copies change: `handoffs/legal-2026-10-04-privacy-v3/privacy-policy-final.md` and `src/app/legal/privacy/*.tsx`.

- md:171: "When you mark Going or Interested on an event, Vibe reminds you ...".
- If no sentence yet covers removal, add one next to the officer-block sentence (md:252): a club that takes you out stops your RSVPs, requests to go and check-ins at its events, and takes off your RSVPs to its upcoming events. The wording must match the code exactly.
- The effective date becomes **December 15, 2026**: the md, `src/app/legal/privacy/page.tsx` and the legal tests that pin the date. `LEGAL_PAGES_DATE` stays December 14 because those pages don't change; fix the test that pins it to the policy day.
- A new legal test pins the new sentences in both copies, and checks that the old sentences are gone.

## Out of scope (say so to Franky)

- kept_out looks only at the host club, not at invited clubs.
- The spring term starts Jan 1, while classes start Jan 11.
- The cancel and change notices to leftover RSVPs: F2 removes the leftovers.
- The ordering in self check-in.
- A promotion or demotion visibly takes RSVPs off, and that can show who blocked whom to the person who made the change. Promote a member and the people they blocked drop off the Going lists of the club's upcoming events; demote an officer and, if their own RSVPs go, the owner or a current officer has blocked them. The block itself already does this, but there the blocker picks the moment. No new screen or call shows it. Recommendation: keep it (it is what F2 asks for). If you want it closed, the promote and demote arms can leave RSVPs in place, since kept out already refuses RSVPs, check-in, reminders and marks, and the policy line "your RSVPs and requests for its upcoming events are taken off" would then be softened.

## Ship order (the same day)

1. On your yes: the read-only md5 query in the migration's header, then the migration.
2. Then deploy the app (copy, Settings hint, policy).

The policy is dated December 15, 2026. Two of its sentences are only true once the migration is on: reminders to Interested (md:171) and "Mark as here" refusing someone the club keeps out (md:252). Self check-in and RSVP refusal for removed people are live since Dec 11. If the migration lands after Dec 15, move the date to that day in `src/app/legal/privacy/page.tsx` (`EFFECTIVE_DATE`), line 3 of `handoffs/legal-2026-10-04-privacy-v3/privacy-policy-final.md`, and the tests that pin it (`interests-policy`, `names-and-marks-policy`, `updates-handover-policy`, `term-rules-policy`).

## Checks

- The migration runs on the local stack (docker `supabase_db_vibe`), with its behaviour check passing.
- `npm test` and `npx tsc --noEmit` pass.
- A 375px browser pass as a non-admin.
- Production: read-only md5s first, then apply only on Franky's yes.
