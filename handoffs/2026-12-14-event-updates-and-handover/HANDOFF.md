# Handoff: event updates and the club hand-over (Dec 14, 2026)

Branch `claude/event-updates-and-handover`. SPEC.md beside this file is the contract.

## What it does
- **Send an update.** An owner or officer sends up to 3 short texts (280 characters) per event to everyone who said Going, people outside the club included. It comes from the club. It replaces "Message all", which made a group chat and failed unless the officer was connected with every person going.
- **Hand the club over.** In Club settings the owner picks an officer, who accepts or says no. The old owner becomes an officer. The offer ends after 7 days. Exactly one owner at every moment, enforced by a database index.

## Checked
- 6,125 unit tests, types, lint.
- `scripts/sql/event-updates-handover-check.sql` (94 cases, rolled back) and `event-updates-handover-race.sh` (21 two-session races, for example 8 sends at once give exactly 3).
- Three review rounds: 11 real findings, all fixed (edited retries, a stuck sheet, a second notice tap, stale offers and notices, the Club log line).
- 375px walk on the local server: officer sends, a Going student outside the club reads it in Otto and on the event, Interested gets nothing, the 4th is refused, removal clears the event and Otto; owner asks, officer accepts on screen, Club log and notices right, old owner can't demote the new one, new owner can't leave.

## Not checked
- A real phone: a push tap for a second update with the event open, the keyboard over the composer, dragging the sheet.
- The computer's Club tools panel after an accept (covered by tests only).
- Production. The migration needs Franky's yes and goes in BEFORE the code deploys.

## To ship
1. Franky's yes for `supabase/migrations/20261215100000_event_updates_and_handover.sql`.
2. Run its PRE-FLIGHT read (Dec 14: 2 clubs, one owner each, nothing to fix), apply the body through the connector, rename the history row to `20261215100000`, run the POST-CHECK.
3. Merge; the Privacy Policy and delete-account page (dated Dec 15) go out in the same deploy. If it ships another day, change the dates (see the legal test list in the PR).

## Left for later
- An officer whose offer ran out sees nothing in Club settings (the owner can ask again).
- More than about 1,200 people with phones on one event: pushes past that point may be dropped (the Otto row still lands).
- Old event creators: when a graduate's account is deleted, the club events they made go with it (true before this change too).
