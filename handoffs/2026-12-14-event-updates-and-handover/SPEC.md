# Event updates and the club hand-over

Dec 14, 2026. Branch `claude/event-updates-and-handover`. Asked for by the first officers we met.
This file is the contract: every name, word and rule below is fixed. Where a map and this file differ, this file wins.

## A. Send an update

An owner or officer sends one short one-way text to everyone who said **Going** to a club event, people outside the club included. It comes from the club. Nobody can reply.

### Rules
- Going only (never Interested). Never the sender. Never a suspended or banned person. Only people `event_audience_ok` still allows.
- **3 updates per event, ever**, shared by all officers. A removed update still counts. 280 characters, plain text, trimmed, line breaks kept.
- Only while the event is live: not hidden, not ended. Club verified and not hidden. Sender: current owner or officer, confirmed school email, not restricted.
- The database decides everything in one transaction (cap, audience, saved count, notices). The client makes the id, so a retry never sends twice.
- The words stay on the opened event, for people Going and for the club's officers. Someone who says Going later sees the earlier ones. Nobody else gets them: not the events list, not the calendar file, not link previews.
- The sender's name never leaves the server to a reader. Officers see it only through the Club log.
- Push: rides the existing `event_reminder` switch (so it can be turned off). The Otto row always lands. Club mute, blocks and the one-a-day limit don't apply, and it never uses up the day's push.
- An officer, or a platform admin, can remove an update. It goes from the event, from Otto and from the push queue.

### Database (names)
`public.event_updates(id uuid pk, event_id fk events cascade, org_id fk orgs cascade, sent_by fk users set null, body text 1..280 trimmed not blank, reached int >= 0, created_at, removed_at, removed_by fk users set null)`. RLS on, no policy, nothing for anon or authenticated; service_role select only (functions do the writes), plus delete (hideEvent).
`notifications.event_update_id uuid null fk event_updates cascade`, unique `(user_id, event_update_id) where event_update_id is not null`, index on `event_update_id`.
- `event_update_audience(p_event uuid, p_officer uuid) returns setof uuid`
- `event_update_send(p_officer uuid, p_event uuid, p_id uuid, p_body text) returns jsonb` → `{word, reached, left}`; words `sent | already | not_found | forbidden | restricted | unverified | ended | limit | nobody`. Locks the event row. Notices get `actor_id = events.creator_id` (never shown), event title, start, org, event and update ids. `already` only when the same id belongs to the same event and officer; otherwise `not_found`. On `sent` only (never `already`), writes the Club log line `event_update_sent` in the same transaction.
- `event_update_remove(p_user uuid, p_update uuid) returns text` → `removed | already | not_found | forbidden`. Current officer of the club or platform admin. Sets removed_at and removed_by, deletes that update's notices (the queued push cascades). On `removed` by a current owner or officer, writes the Club log line `event_update_removed` in the same transaction; a platform admin who isn't one gets none (the route writes the moderation log).

### Routes (all answers no-store)
- `GET /api/events/[id]/updates` → `{ok, updates:[{id, body, created_at, reached?}], reach?, left?, limit?}`. `reached`, `reach`, `left`, `limit` for officers only. Anyone who may not read gets `updates: []`. Newest first, removed ones out.
- `POST /api/events/[id]/updates` `{id, body}` → `{ok, reached, left}`. Errors carry `code`: `event_ended` 409, `limit` 409, `nobody` 409, `already_sent` 409 (the same id again with other words: "Your first try did go out. Sending this is a new update."), `too_long` / `empty` 400, `content_blocked` 422, 403, 404.
- `DELETE /api/events/[id]/updates/[updateId]` → `{ok}`.
- Budgets: `eventUpdatesRead` 1000 a day, `eventUpdateSend` 10 an hour, failClosed.
- Cancelling or hiding an event deletes its updates by hand where `hideEvent` deletes the chat.
- Reports: when an event is reported, the snapshot gets `updates:[{id, body, created_at, sent_by}]` (live ones only, and only if the reporter could read them). The admin queue shows the texts with a "Take it down" button that calls DELETE.

### Screens
- Event "···" menu, after Edit, same rule as Edit: **Send an update**.
- Who's going sheet: "Message all" and its group-chat code are deleted. The key reads **Send an update** for an officer while the event is live and not ended, with at least 1 person Going. The "Message" button on each person stays.
- Composer `src/components/events/updates/EventUpdateSheet.tsx` on `NewEventFrame`:
  - Title `Send an update.` Line: `Goes to the {N} people who said Going.` / `Goes to the 1 person who said Going.` (N = `reach` from the server)
  - Field in the club's card (mark, name, seal), placeholder `The door is on the 11th Street side.`, label `Your update`, counter `0 / 280`.
  - Key `Next`. Under it: `From {Club}. Your name isn't on it. They can't reply.`
  - From the second one: `2 updates left for this event.` / `1 update left for this event.`
  - Confirm, drawn inside the sheet: `Send this to {N} people?` / `Send this to 1 person?`, `You can't change it after.`, buttons `Keep editing` and `Send` (busy `Sending…`). Toast `Sent to {N} people` / `Sent to 1 person`.
  - Already sent, below: the text, `Sent Thu 4:10 PM to 23 people`, quiet `Remove` → `Remove this update?` / `It goes from the event and from Otto. A phone may still show the notification. It still counts toward the 3.` / `Keep it` / `Remove`.
  - Nobody: `Nobody else has said Going yet. You can send an update once someone does.` No field.
  - Limit: `You've sent all 3 updates for this event.` No field.
  - Failures: `Keep it to 280 characters.` / the app's own filter sentence / `This event has ended.` / `Couldn't send that. Try again.` Typed words and the same id are kept.
  - Leaving with words typed: `Throw this update away?` / `Nothing has been sent yet.` / `Keep editing` / `Throw away`.
- Reader `EventUpdatesBlock.tsx` in `OpenedEventSheet`, under the RSVP keys: heading `Update from {Club}` / `Updates from {Club}`, the full text, then `Today, 4:10 PM`. Newest first. Plain text, no links. Nothing drawn when there are none. Loaded when the sheet opens, and again when the person says Going.
- **The tap.** A notice opens `/orgs/<handle>?event=<id>`, which today only scrolls to the row. It must now also open that event.

### Notice `event_update`
- Otto: title = the event's name, detail `Update · {text}` cut to two lines. Plain lists: `{Club} sent an update about {Event}`.
- Push: title `Event update`; body `{Club}: {text}` only when previews are on, `clubMayBeNamed` is true and the text passes the preview filter. Otherwise `An event you're going to has an update.` Tag `event_update:<update id>` (one per update). High urgency, 6 hours. At send time check again: event live and not ended, update not removed, person still **Going** and still allowed.

## B. Hand the club over

Decided Oct 20: the owner picks an officer, who accepts; the old owner becomes an officer, or leaves.

### Rules
- Exactly one owner at every moment. `orgs.owner_id` and both `org_members` roles move in one transaction.
- Only an officer with a confirmed school email can be asked. One offer per club. It ends after **7 days**. The owner can call it off; the officer can say no thanks.
- The offer ends by itself when either person stops being what they were (demoted, removed, left, club hidden or deleted).
- The old owner always becomes an officer and can then leave the normal way. No undo: the new owner can hand it back.
- Only the owner and the officer asked can see an offer.
- An owner who is gone or banned stays a by-hand job through help@.

### Database (names)
- Unique index `org_members_one_owner on org_members(org_id) where role = 'owner'`. Pre-flight stops only if a club has two owner rows.
- `public.org_handovers(org_id uuid pk fk orgs cascade, id uuid unique default gen_random_uuid(), from_user, to_user, created_at, expires_at default now() + 7 days)`, foreign keys `(org_id, from_user)` and `(org_id, to_user)` to `org_members(org_id, user_id)` cascade, `from_user <> to_user`. RLS on, no policy, nothing for anon or authenticated; service_role select, insert, delete.
- Trigger `org_handovers_drop_on_role_change` after update of role on org_members.
- Trigger `org_handovers_check_people` after insert on org_handovers: locks the club and both members, and refuses (23514, `org_handovers: owner_only | club_hidden | not_officer`) an offer that isn't from the owner (by `owner_id` and by role) to an officer, or is for a hidden club.
- Trigger `org_handovers_drop_offer_notice` after delete on org_handovers: deletes the `club_handover_offer` notices for that offer's `to_user` and `org_id` (each queued push goes with its notice).
- `org_handover_accept(p_user uuid, p_org uuid, p_offer uuid) returns text` → `accepted | already | not_found | hidden | gone | expired | restricted | needs_school_email`. Locks club, then both members by user_id, then the offer. Deletes the offer, demotes the old owner first, promotes the new one, sets `owner_id` and `owner_changed_at`, writes the Club log line.
- `orgs.owner_changed_at timestamptz null`: lets the admin clubs list say a checked club changed owners.

### Routes
- `/api/orgs/[slug]/handover`: GET → `{ok, handover: {id, to|from: {id, name, handle}, side: "owner"|"officer", expires_at} | null}`; POST `{user_id}` → `{ok, handover}`; DELETE `{offer_id}` → `{ok}` (the owner calls it off, or the officer says no thanks).
- `/api/orgs/[slug]/handover/accept`: POST `{offer_id}` → `{ok}`.
- Before the migration is in place (missing table) GET answers `handover: null` with `available: false`, and the screen keeps the help line.
- Errors: 409 `handover_pending`, `handover_gone`, `handover_expired`; 403 `school_email_required`, `club_hidden`, `restricted`; 40P01 and 40001 → 503 "Try again."
- `delete-club.ts` deletes only where `owner_id` is still the person deleting. `/api/me` and the school check-in job drop offers made to the person, then plan, then plan again just before the account goes.
- Hiding a club deletes its offer and that offer's notice.

### Screens (Club tools > Club settings, phone and computer)
- Owner: `Hand the club to someone else` / `Pick one of your officers. If they say yes, they become the owner and you become an officer. You can leave after that.` Button `Pick an officer`. No officers: `Only an officer can take over. Make someone an officer first.` with a link to Officers.
- Sheet `Who should run {club}?` / `Nothing changes until they say yes.` An officer with no confirmed school email shows `Needs to confirm their school email` and can't be picked.
- Confirm `Ask {name} to take over {club}?` / `If they say yes, only they can add officers, hand the club on or delete it. You can call it off any time before that.` Buttons `Ask {name}`, `Cancel`.
- Waiting: `Waiting for {name}` / `You're still the owner. This ends {day} if they don't answer.` Button `Call it off`. Toast `Called off. You're still the owner.`
- Officer asked, at the top of Club settings: `Take over {club}?` / `{owner} asked you to be the owner. You'd be the one who adds officers, hands the club on or deletes it. {owner} becomes an officer.` Buttons `Become the owner` (one confirm: `Become the owner of {club}?`) and `No thanks`. Unconfirmed email: the existing confirm words and button. Toast `You're the owner of {club} now.` Then clear the clubs-you-run cache and re-read the page.
- Refusals: `This was called off or already answered.` / `This ran out. Ask the owner to send it again.` / `This club is hidden, so it can't change hands right now.` / `This can't be done right now. Email help@connectvibe.app.`
- The older computer panel in `campus-home.tsx` says the same thing and links to Club settings.
- Line for account deletion and Leave: `Hand it to one of its officers first, in Club settings.`

### Notices (name the club, never a person; switch `club_role`; normal urgency)
- `club_handover_offer` → the officer: `{Club} wants you to be its owner`. Opens `/orgs/<handle>/tools/settings`. Pushed only while the offer is live.
- `club_handover_done` → the old owner: `{Club} has a new owner`. Opens `/orgs/<handle>`.
- `club_handover_declined` → the owner: `Your officer said no to taking over {Club}`. Opens `/orgs/<handle>/tools/settings`.
- However the offer ends (accepted, called off, declined, a role change, leaving, the club hidden or deleted, an account deleted), `org_handovers_drop_offer_notice` deletes its `club_handover_offer` notice and queued push in the database; the routes don't. Running out deletes nothing, so Otto's reader and the push check still drop an offer notice whose offer isn't live.

## Club log
`event_update_sent` (`sent an update about {Event}`), `event_update_removed` (`removed an update about {Event}`), `owner_changed` (`made {name} the owner`). Never the words of an update. All three are written by database functions, in the same transaction as what they record: `event_update_sent` by `event_update_send` (on `sent` only, actor the sender), `event_update_removed` by `event_update_remove` (only when an owner or officer removes it; a platform admin's removal goes in the moderation log, written by the route), `owner_changed` by `org_handover_accept`.

## Privacy Policy, same day
Both copies (the page and `handoffs/legal-2026-10-04-privacy-v3/privacy-policy-final.md`), plus the delete-account page. What we store (an update's words, who sent it, when, how many it reached; a hand-over offer), who sees it, how long (an update goes with its event, or with the club; a removed one is kept, hidden, until then; an offer goes when answered, called off, or when either leaves, and can't be used after 7 days).

## Words
Never on screen: org, Organization, Create (for a club), Publish, attendees. No small label above a heading. New Fraunces headings at letter-spacing 0. Tokens only, Light and Night.

## How we know it's right
1. A rolled-back SQL script: two officers sending at once (the 4th refused), the same id twice, a Going person outside the club, Interested left out, suspended left out, a hidden event, a removed update; a normal hand-over, two accepts at once, accept against call-off, demote then re-promote, leaving through the data API, hidden and deleted club, restricted owner, unconfirmed email, a second owner row refused. After each: one owner row, equal to `owner_id`.
2. Unit tests, types, lint.
3. A 375px walk, Light and Night, as a Going student outside the club, an officer and an owner.
4. The production migration runs only after Franky's yes, before the code deploys.
