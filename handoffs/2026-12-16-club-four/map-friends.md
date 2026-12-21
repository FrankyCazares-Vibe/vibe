# Friends going map (origin/main 8ec8dceb)
- connections(follower_id, following_id); RLS connections_select_either_party (M/20260922110000:298). Connected = follow each other (policy :285). Model: loadMutualIds in src/lib/connections/queries.ts:~200 (pages past 1000, chunks, fails closed).
- blocks: blocks_select_either; is_blocked_either_way(); loadHiddenUsers src/lib/safety/hidden-users.ts:26; a block deletes both follows.
- restricted: account_restrictions, user_visible(); users!inner drops them; loadRestrictedIds/lessHidden src/lib/events/visible-counts.ts:58.
- rsvps: read own or can_manage_event (M/20260922110000:307). event_rsvp_counts. from-5 floor client-side: goingWords opened-words.ts:59, countsLine new-event-form.ts:339, otto desk.ts:213,238, tonight-view.ts:46.
- Precedent: readGoing src/lib/chat/message-read.ts:1373 (first 8 Going in event chat), EventAbout.tsx:148-162.
- Private setting template: message_request_prefs table (M/20261202110000:169-178), route src/app/api/me/message-requests/route.ts, card src/components/settings/MessageRequestsCard.tsx; SettingsClient.tsx:140-164.
- Surfaces: EventCard campus-home.tsx:11078/11215; EventRowFace.tsx:93; opened sheet FactsLine OpenedParts.tsx:185 (countsLine campus-home.tsx:11356); UpNext.tsx:84, OrgEventsSection.tsx:153; Tonight*; chat cards.
- Policy: md:115 stored RSVPs; :228 who sees who RSVP'd (owner/officers; event chat first 8 Going); :229 totals; :218 follows any signed-in; :250; :297. TSX sections-4-5.tsx:138-139.
