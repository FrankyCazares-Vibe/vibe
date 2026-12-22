# Post again, friends going, attendance per member, club post views (Dec 16, 2026)

Franky answered launch call 9 and design calls b, c and d on Dec 16: build Post again, and build b, c and d now
(not after launch). This file is the contract for the build. Code maps with file:line are in the session scratchpad;
the facts they rest on are repeated here where they matter.

Rules that hold for all four: the Privacy Policy changes the same day as the deploy; no production database change
without Franky's yes at the time; production reads return counts and fingerprints only; the repo is public (no
names, emails, codes or links to private things in code, tests or this file); on-screen words never say org,
Create, Publish, attendees or verified org; new UI uses the theme tokens (night mode).

## 1. Post again (call 9)

**What:** an officer's event menu gets "Post again". It opens the New event sheet filled from that event, with the
date set to the same weekday and time one week later, so the officer checks it and presses Post.

- **Where it shows:** the "···" menu of the opened event sheet (phone and computer), for anyone who can manage the
  event, on upcoming, live and ended events, including hidden ones the officer can still see. Ended events opened
  from the club's past events (`PastEventSheet`, today `menu={[]}`) get a menu with Post again only.
- **What it copies:** title, description, place, length, visibility (Everyone / Members only / Invited), the invited
  clubs, admission (open / by request) and the picture. Not copied: RSVPs, check-ins, updates, chat, the cover's
  removed state.
- **The date:** step by campus calendar days, never by 24-hour blocks: `addCampusDays(campusDay(start), 7)` with the
  start's campus minutes and the same length. If that is still in the past (an event from weeks ago), keep adding 7
  days until the start is at least 30 minutes ahead. If the wall time doesn't exist that day (the March 2 am gap),
  leave the day empty and let the officer pick, as the sheet does today. Put this in one pure helper in
  `src/lib/events/new-event-form.ts` with tests (DST: Oct 29 -> Nov 5 2026, Mar 11 -> Mar 18 2027).
  This supersedes ROUND5's "leave the day empty" only for this button: Franky's answer names "same time next week".
  The existing "Post one again" rows in the sheet stay as they are.
- **The picture:** the browser never gets `cover_key`. POST `/api/events` accepts an optional `copy_cover_from`
  (event id). The server copies that event's `cover_key` only if the source event belongs to the same club and the
  caller can manage it, and the existing removed-picture check passes. Any other case: post without a picture,
  no error.
- **The sheet:** a third mode next to create and edit (`copyOf: CampusEvent`), titled "Post again". The club is
  fixed to the source event's club (pass it as the eligible club, unlike edit's `eligibleOrgs={[]}`). Posting
  goes through the same POST, gates, rate limit (10 an hour) and side effects as any new event.

## 2. Friends going (design call b)

**What:** on an event, you see the people you follow each other with who marked Going, if they chose to show it.

- **The choice:** a new switch in Settings, "Show friends when I'm going". **Off by default** (each person's choice).
  Stored in a new service-role-only table `friends_going_prefs(user_id pk, show_going bool not null default false,
  updated_at)`, no row = off, same pattern as `message_request_prefs`. Route `src/app/api/me/friends-going/route.ts`
  GET/PUT with the service client, `requireNotRestricted`, a rate limit. Card next to Messages / Check-ins in
  `SettingsClient.tsx`.
- **Who shows to viewer V on event E:** person P where all hold: P != V; V follows P and P follows V
  (`connections` both ways); P's switch is on; P's RSVP to E is `going` (not Interested); E is visible to V
  (`event_visible`); neither has blocked the other; P has no active account restriction. Muted people are left out
  too.
- **Data:** a SECURITY DEFINER function `event_friends_going(p_event_ids uuid[])` using `auth.uid()`, returning
  `(event_id, user_id, handle, display_name, avatar)` limited to 3 people per event plus a `friends_total` per event.
  At most 60 event ids a call. Revoke from public/anon, grant to authenticated. Fails closed (no rows) for anyone
  signed out.
- **Where it shows:** the event card footer (`EventCard` in campus-home, which the club page and Clubs walk-ins
  reuse) and the opened event sheet facts line. Words: "Maya is going", "Maya and Sam are going",
  "Maya, Sam and 2 more friends are going". Up to 3 small faces. Not in chat, Tonight or Otto in this build.
  It shows whatever the from-5 Going floor says: the faces are people who opted in.
- **Policy:** who sees that you RSVP'd gains a row/sentence: people you follow each other with see your name on
  events you mark Going, only if you turn on "Show friends when I'm going" (off until you do). Stored: the switch,
  kept until you change it or delete your account.

## 3. Attendance per member (design call c)

**What:** officers see, for each member, how many of the club's events this term they checked in at. Each member
sees their own number.

- **Counts:** check-ins at events the club hosted (`events.org_id` = the club), that started on or after the term
  start (`termStartMs`, Aug 1 or Jan 1 in campus time), hidden events included (their check-ins stay). Invited-club
  events don't count for the inviting club.
- **Data:** a SECURITY DEFINER function `club_term_attendance(p_org_id uuid, p_since timestamptz)`. If the caller is
  the club's owner or admin: one row per current member `(user_id, came int)`, leaving out members with an active
  account restriction. Anyone else who is a member: only their own row. Everyone else: no rows. `p_since` is
  clamped to no earlier than one year ago. service_role has no grant on `event_checkins`, so the function owns the
  read; the app calls it on the viewer's client.
- **Where it shows:** the officers' member list (Club tools > Members, `MembersScreen` / `MemberList`): "Came to 3
  events this term" or "None yet this term". The member's own: one line on the club page for members, "You've come
  to 3 of our events this term", hidden at 0.
- **Policy:** in who-came / attendance: the club's owner and officers also see how many of the club's events each
  member checked in at this term; you see your own.

## 4. Who viewed a club's post (design call d)

**What:** for a post made by a club (`posts.org_id` is not null), every owner and officer of that club sees how many
people viewed it, and nobody sees who, not the officer who pressed Post and not with Vibe+.

- `GET /api/me/posts/[id]/viewers`: for a club post, allow any current owner/admin of the club, return `{total}`
  only, never `users`, whatever Vibe+ says. Personal posts are unchanged.
- The posts route marks a club post the viewer manages (e.g. `viewer_manages_club_post`), so the "Who saw this"
  entry shows for every officer, not only the author.
- Every "Who saw this" UI (desktop `PostViewersModal`, phone `PostAudienceSheet` / `PostAudienceList`, the static
  `_postViewer.js` popup): for a club post, show the number and the line "Club posts show how many people viewed
  them, never who." No Vibe+ upsell on club posts.
- **The phone feed starts counting views** the way the computer feed does (half on screen for about a second, once
  per post per screen), so the number officers see is honest and the policy's sentence about the feed is true on
  phones too.
- **Policy:** the Vibe+ names sentences say "the person viewed" gets names: add that a club's posts never show
  names, only the total, to the club's owner and officers.

## Policy date

`privacy-policy-final.md` line 3 and `EFFECTIVE_DATE` in `src/app/legal/privacy/page.tsx` move to the ship day
(December 16, 2026 if it ships today). Every new sentence goes in both the markdown and the TSX copy, with a legal
test like `term-rules-policy.test.ts`.

## Ship order

1. Migration `supabase/migrations/20261216100000_friends_going_and_attendance.sql`: begin/commit, pre-flight,
   table + two functions + grants, post-check md5 pins, a rolled-back behaviour probe. Applied to the local stack
   only during the build.
2. App + policy in one PR. Tests (`npm test`), `tsc --noEmit`, a 375px browser pass as a non-admin.
3. With Franky's yes: the migration on production, then merge.
