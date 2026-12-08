# Events tab, direction E: "For you" | "All events" (build plan, Dec 8 2026)

Worktree: `.claude/worktrees/new-event-card`, branch `claude/events-grid`, from main `41f5c8f1`.
Boards: `vibe-marketing/design-boards/2026-12-07-events-grid/` (E1 to E4, A1 and A2, ROUND1.md, ROUND2.md).
Franky's ask: "Build E, but change everday to something that makes more sense". The second side's name was
tested with 5 fresh viewers, and **"All events"** won 5 of 5. The boards' "Every day · 55 on" goes away.

## 0. The change in plain English

At the top of the Events tab there's a two-way switch: **For you | All events · N**. It's on the phone
(Campus > Events) and on the desktop Events tab.

- **For you** holds three short lists of compact rows:
  - "Your clubs." are events from clubs you're in, then clubs you follow. Each row gives an honest reason.
  - "Tonight." is today's block, made small.
  - "More from clubs." is every other club event on campus.
  - It ends with "That's your picks." and a button that switches to All events.
- **All events** is round 1's layout A:
  - A slim day strip ("Tue 8 · 12 on") sits over one day at a time.
  - That day is a single list in time order, with all-day rows first.
  - School repeats fold into one row ("Mat Pilates · 3 times Tue").
  - The filter chips stay: All / School / **From clubs** (renamed from "Clubs").
- The tab opens on For you when you have at least one Your-clubs pick. Otherwise it opens on All events.
- Every club event appears in both views. Nothing lives only in For you.
- These keep working as they do today: RSVP, the event sheet, officers' edit and cancel, New event,
  deep links, visiting another campus, school switched off, and load failures.
- There are no new tables and no new data. The only signal used is which clubs you're in or follow, and
  only you see it. The Privacy Policy doesn't change.

### What a top pro would add (deeper, not bigger)
1. **One shared count function.** The strip, the "· N", the day line and the end button all read one pure
   builder. The boards' drift (55 vs 51; Tue 12 vs 13) then can't happen in code.
2. **Raw timestamps, not wording.** Day buckets come from campus wall time and are tested across both DST
   changes (Nov 1 2026, Mar 14 2027), never from 24 h steps.
3. **Tested promises.** Each promise gets a test: every club event has an anchor in both views; nothing is
   ordered by popularity; counts show from 5 up; no "today" on another day.
4. **Checks outside us.** Unit tests, typecheck, lint, a word scan for banned copy, and a non-admin browser
   walk at 375 px and 1440 px on localhost:3109. Then Franky's real-phone test. The round-2 panel read the
   outline Going pill as "already going" (4 of 5); only a real phone settles that.

## 1. Calls made in this plan (Franky can overrule any; none blocks the build)

| # | Call | Why |
|---|------|-----|
| C1 | **Strip window = today + 7 more days (8 chips)**, then one last chip **"Later · n"** that appears only when club events fall after day 8. Later lists them by date. | The school feed reaches now+8 d, so 8 campus days are always complete. Club events reach 60 days, and today's grid shows them. Without "Later", far-off club events would live only in For you, which breaks "nothing lives only in For you". |
| C2 | **Everything counts occurrences, and everything follows the active chip.** The strip, N, the day line and the end button agree. 3 Pilates = 3. With "From clubs" on, N counts club events. | One function and one unit, so nothing is mixed. N always equals what All events will show. |
| C3 | **Relations come from the client**: one module-cached read of `GET /api/orgs?filter=following` (role != null means member). **No server change.** | That read already returns members and follow-only clubs. It's the viewer's own rows, and it isn't campus-scoped. `useYourClubs()` skips clubs without a Board room, so it would miss picks. |
| C4 | **Events tab reads ask for `limit=200`** (the route's MAX_LIMIT), up from 50. | With 50, a busy campus silently drops Your-clubs picks after the 50 soonest. The route caps RPC work at 1000 ids. Campus volume today is small. |
| C5 | **Reason line colour is `--gold-ink`, weight 600.** It's used on For you pick rows only, never on school rows. | It's what E tested: the panel found club events instantly. Rows have no date tile, so nothing competes with the gold. Fallback if Franky says so: `--ink-2`. |
| C6 | **One bucket per event.** It's the start day, or today for a club event already in progress. An event over 12 h (LONG_EVENT_MS) or one that started before that day is an **all-day row** at the top of its day. | School all-day rows never arrive (dropped on the server), so only long club events ever land here. One bucket means one anchor and an honest count. |
| C7 | **Visiting uses the decided rule unchanged** (For you only with at least one Your-clubs pick). Away from home that is almost always 0 picks, so it opens on All events anyway. (fixed after critique: the old C7 forced All events while visiting, which the decided design doesn't say) | One rule, the one Franky picked. A club you follow on the visited campus still shows as a pick. |
| C8 | **Tonight's club rows in For you stay hand-off rows** with no Going. Tapping one scrolls to that event's compact row (in Your clubs above, or More from clubs below) and opens its sheet. (fixed after critique: it said "below it") | This keeps the "never two Going buttons for one event" rule and keeps the anchor single. |
| C9 | **The default view and the opening day are locked once per campus mount**, in render (never in an effect), on the first render where `ready` is true. A skeleton shows until then. A deep link or any setter call before or at that moment wins over the default. After that, only the student switches. (fixed after critique) | There's no For you to All events flip on load, a refresh never yanks the view, and a deep link can't be overridden by a later default. |
| C10 | **The chips live in All events only**, in the day heading's right slot. For you always reads "all". | For you's heading already says where each row comes from. |

Out of scope (flag only): the boards call the Campus tab "Clubs", but the app says "Orgs". It isn't renamed here.

## 2. Data plan (exact reads; no new tables, no server change)

| Need | Source (existing) | Notes |
|---|---|---|
| Club events | `GET /api/events?limit=200` (phone `CampusMobile.tsx:340`, desktop `campus-home.tsx` EventsTabBody `eventsUrl`). Change `limit=50` to `limit=200` in those two strings only. | `ends_at >= now`, starts within 60 days, soonest first. Only verified, visible clubs on the campus on screen. Members-only events reach members only (RLS). Feed's FeedSideLayout keeps its own 50. |
| Member / follow per club | **New** `src/components/campus/events/use-club-relations.ts`: one module-cached read of `GET /api/orgs?filter=following` per page. A failed read is forgotten, so the next mount retries. | Confirmed (fixed after critique): the body is `{ ok, orgs: [...], has_more, ... }` (`followingResponse`, route.ts L293-298; rows built at L562-606, returned at L621-629). Rows carry `id`, `name`, `role` (`"owner" \| "admin" \| "member"`, or null if not a member). Members always follow (the Sept 16 migration's trigger + backfill, and the route says "member clubs included"). memberIds = role != null; followIds = everything else. Capped at 100 follows (`has_more`). Hidden clubs drop out, which is fine because their events never reach /api/events. The rows also carry fields the client ignores (counts, an inviter's first name on a pending invite); only `id` and `role` are read. Known limits: a join or follow made in this page load shows after a reload, the same as `readMyClubIds`; the phone mounts once, so a failed read there isn't retried until a reload. |
| School events | `useSchoolEvents(view.url("/api/school-events"))`, unchanged. | Window now−4 d to now+8 d, ended events included. `on:false` hides every school part. |
| Clock | `useCampusNow(300_000)` for the lists, unchanged. It is 0 before hydration. | No school rows and no view decision before hydration. |
| Reason text | `ev.org.name` (already on each event). | "Your club" / "You follow <name>". Nothing about anyone else. |

Privacy check: every new string is about the viewer's own relationship, shown only to the viewer.
Counts stay floored at 5 (`goingWords`, `publicGoing`). No visitor IPs, no new columns, no Policy edit.
The read sends nothing new.

## 3. Pure logic first (new folder `src/components/campus/events/`)

Rules for every new file (fixed after critique: the runtime-import rule was written for every file, which
would have forbidden the components from importing React, Reveal or TonightSection):
- Every new file: type imports only from `@/app/campus/campus-home`, never a runtime import, so no cycle.
- The pure `.ts` files (`all-events-view`, `for-you-view`, `events-copy`, `events-tab-state`): runtime imports
  only from `../tonight/campus-time`, `../tonight/tonight-view` and each other. No React.
- Components and hooks may also import React, `@/lib/motion/*`, `../tonight/*` and `@/components/events/*`.
- Tests run under plain `node --test` using the resolve hook copied from `tonight/tonight-view.test.ts` L14-45.
- Fixtures reuse the `NOW = 2026-11-07T21:00Z` style.

### 3a. `events-copy.ts`: all new words in one place
```
EVENTS_COPY = {
  forYou: "For you",
  allEvents: (n: number | null) => n === null ? "All events" : `All events · ${n}`,
  switchLabel: (lastShort: string) => `How to see events, today to ${lastShort}`,
  yourClubs: "Your clubs.", tonight: "Tonight.", moreFromClubs: "More from clubs.", later: "Later.",
  reasonMember: "Your club", reasonFollow: (club: string) => `You follow ${club}`,
  endLine: "That's your picks.",
  noPicks: "No club events from your clubs yet.", findClubs: "Find clubs",
  movedDay: (shortWeekday: string) => `Nothing on today, so here's ${shortWeekday}.`,
  dayLine: (dateLabel: string, n: number) => `${dateLabel} · ${n} on`,
  emptyDay: (weekday: string) => `Nothing on ${weekday} yet.`,
  today: "Today", laterChip: "Later",
  stripDay: (short: string, n: number) => `${short} · ${n} on`,          // "Tue 8 · 12 on", "Today · 0 on"
  stripDaySpoken: (long: string, n: number) => `${long}, ${n} on`,       // "Tuesday, Dec 8, 12 on"
  foldLine: (n: number, day: string) => `${n} times ${day}`,              // day = "today" only when it is today
}
```
- Banned words are never used: Create, Publish, attendees, org, "on behalf of", "verified org".
- Separately, in `tonight/tonight-view.ts` L85, `clubs: "Clubs"` becomes `clubs: "From clubs"`. The key stays `"clubs"`.

### 3b. `all-events-view.ts`

Types (exported):
```
type DayChip = { key: string; kind: "day" | "later"; short: string; long: string; dateLabel: string;
                 weekday: string; isToday: boolean; start: number; end: number; count: number };
type DayRow =
  | { kind: "club"; key: string; ev: CampusEvent; allDay: boolean; time: string }
  | { kind: "school"; key: string; ev: SchoolEvent; source: SchoolSource | null; allDay: boolean;
      times: string[]; count: number; spoken: string };
type AllEventsModel = { days: DayChip[]; rows: Record<string, DayRow[]>; total: number; lastShort: string };
```

Functions:
| Function | Does |
|---|---|
| `stripDays(now): CampusDay[]` | `campusDay(now)` plus `addCampusDays(day, 1..7)`, 8 days. |
| `bucketOf(start, end, days): string \| "later" \| null` | Start day's key. Today's key when start < today.start and end > now. "later" after day 8. null for unparseable or ended. |
| `clubKept(ev, now): boolean` | Exported. True when the start parses and the end (spanOf rule) is after now. The ONE keep rule: `buildAllEvents` and `splitForYou` both use it, so For you never shows a row All events has no chip for. (fixed after critique) |
| `isAllDayOn(start, end, day): boolean` | span **>** LONG_EVENT_MS (strictly over 12 h, the same edge as tonight-view's `untilTail`), or start < day.start. (fixed after critique: it said ≥, while C6 says "over 12 h") |
| `schoolInWindow(school, now, days)` | The same `bucketOf` rule as clubs, minus "later": a school row lands on its start day, or on today when it started before today and is still on (a 10 PM to 1 AM row at 12:30 AM). Rows that end ≤ now, or start after day 8, are out. (fixed after critique: the old `start >= days[0].start` dropped a school row still in progress since before midnight, which Tonight still shows) |
| `foldSchoolRepeats(rows, day, now)` | Same exact `title` + same day + school kind → one row at the first time. `times` holds every `campusClock`. `count` = n. The place prints only when every folded occurrence has the same place; otherwise no place (fixed after critique: the first one's place would be wrong for the others). `spoken` = "Mat Pilates, 3 times: 10:30 AM, 12:00 PM and 7:00 PM, Campus Center. Opens its calendar page." The first occurrence's `ev` and `source` give the link. |
| `orderDay(rows)` | All-day first, then start, then `compareText(title)`, then key. **Never by count.** |
| `buildAllEvents({clubs, school, sources, schoolOn, filter, now}): AllEventsModel` | Applies the filter. School only when `schoolOn`. Buckets, folds and orders each day. `count` = occurrences (fold of 3 counts 3). A "later" chip is added only if later count > 0. `total` = sum of every chip. |
| `openingDay(model, todayKey): { key: string; moved: boolean }` | Today if today.count > 0. Else the first day with count > 0, `moved: true`. Else today, not moved. "later" is never picked on open. |
| `dayOfEvent(model, eventId): string \| null` | The chip key that holds `club:<id>`. Used by deep links. |

Tests, `all-events-view.test.ts` (one `test()` each):
1. 8 day chips from today, keys in order. Across the Nov 1 2026 fall-back and the Mar 14 2027 spring-forward, each chip is one wall day (23 h / 25 h).
2. A school row that ended earlier today is excluded. One later today is included on today.
3. A club event in progress since yesterday sits on today as an all-day row at the top.
4. A 14 h club event is all-day. An 11 h one is timed. An exactly 12 h one is timed. (12 h case fixed after critique)
5. Same title three times on Tue → one row, `times.length === 3`, `count === 3`, Tue chip count 3.
6. Same time with different titles ("Yoga" and "Yoga (Instructor in Training)") → two rows.
7. The fold line says "3 times Tue" when Tue isn't today and "3 times today" when it is. It never says "today" for another day.
8. Club and school rows interleave by start time. Ties go by title, then key.
9. Popularity never orders: changing `going_count` leaves the order unchanged.
10. Club events on day 12 → a "later" chip whose count = n. They're absent from the 8 day chips.
11. `total` === sum of chip counts, under each filter ("all", "school", "clubs").
12. `schoolOn: false` → no school rows, and counts are club-only.
13. `openingDay`: today empty and Wed has 4 → `{key: wed, moved: true}`. All empty → today, not moved.
14. `dayOfEvent` finds a club event on its day and in "later". It returns null for an unknown id.
15. An unparseable start or a missing end: the end defaults to start+2 h (the same rule as `spanOf`), and the row is never dropped silently unless the start is bad.
16. The anchor promise (fixed after critique): for a mixed set (today, day 3, day 12, day 59, one in progress since yesterday), every club event with `clubKept(ev, now)` has `dayOfEvent(...) !== null` under the "all" and "clubs" filters.
17. A school row 10 PM to 1 AM, at 12:30 AM, sits on today; at 1:30 AM it's gone. (fixed after critique)
18. Three "Mat Pilates" rows on Tue at two different places → one row with no place; all at "Campus Center" → place "Campus Center". (fixed after critique)

### 3c. `for-you-view.ts`
```
type ClubRelations = { status: "loading" | "ready" | "failed"; memberIds: ReadonlySet<string>;
                       followIds: ReadonlySet<string> };
type Pick = { ev: CampusEvent; reason: "member" | "follow" | null };
type ForYouModel = { yours: Pick[]; more: Pick[] };
```
| Function | Does |
|---|---|
| `relationOf(orgId, rel): "member" \| "follow" \| null` | Member wins over follow. |
| `splitForYou(clubs, rel, now): ForYouModel` | Drops what `clubKept(ev, now)` drops (imported from `./all-events-view`), so an event that ended during the session, or has a bad start, leaves both views together. `yours` = member picks (soonest first), then follow picks (soonest first). `more` = everything else kept, soonest first. Every kept event lands in exactly one list. With `rel.status !== "ready"`, `yours` is empty and everything kept is in `more`. (fixed after critique: it had no `now`, so For you kept rows All events had already dropped) |
| `reasonText(pick)` | "Your club", "You follow <ev.org.name>", or null. |
| `defaultView({ready, yoursCount}): "for-you" \| "all" \| null` | null while not ready. "all" when `yoursCount === 0`. Else "for-you". No visiting input (C7, fixed after critique). |
| `parseRelations(json): ClubRelations` | Reads the `/api/orgs?filter=following` body defensively (`orgs` array, each row `id` string + `role`). Unknown shapes → `failed`. |

Tests, `for-you-view.test.ts`:
1. Member, follow and stranger events are split correctly. Member picks come before follow picks even when the follow event is sooner.
2. A member's club that is also followed → "Your club" (member wins).
3. Each list is soonest first. The order never depends on `going_count`.
4. Every kept input event appears exactly once across `yours` and `more`. This guards the anchor promise.
5. An event with `org: null` → `more`, no reason.
6. `defaultView`: not ready → null. 0 picks → "all". 1 pick → "for-you".
7. `parseRelations`: role null → follow. Role "member"/"admin"/"owner" → member. A missing `orgs` array → failed.
8. `reasonText` uses the club's own name and contains no "org".
9. An event whose end is before `now` is in neither list; a bad start is in neither list. (fixed after critique)
10. `rel.status` "failed" or "loading" → `yours` empty, every kept event in `more`. (fixed after critique)

### 3d. `use-club-relations.ts` (thin hook, no JSX)
- A module promise, the same pattern as `readMyClubIds` (`campus-home.tsx` L10664). It's forgotten on failure.
- Returns `ClubRelations`. Phone and desktop both call it once.
- The response key is `orgs` (checked in the critique: `followingResponse`, `src/app/api/orgs/route.ts` L293-298
  and L621-629). (fixed after critique)

## 4. Components and CSS (shared by phone and desktop through a `layout` prop)

All component files are `"use client"`, import `./events-tab.css`, and use only `<button type="button">` inside
the app. Links out are `<a target="_blank" rel="noopener noreferrer">`, with "opens in a new tab" in the label.
Motion is Reveal plus `.vibe-press` only: transform and opacity, no keyframes.

**EventCard stays the one owner** of RSVP, the sheet, the officer menu and the `#event-<id>` anchor. Compact
club rows are EventCard with a new `variant`. Phone and desktop render it through a render-prop
(`renderClub`), because the new files may not import EventCard at runtime.

| File | What it is |
|---|---|
| `EventsViewSwitch.tsx` | `{ value: "for-you" \| "all"; onChange; allCount: number \| null; lastShort: string; layout }`. A `role="tablist"` grid of 2 halves, `aria-label={switchLabel(lastShort)}`. Each half is a 44 px `role="tab"` button with an `id` (`events-tab-for-you` / `events-tab-all`), `aria-selected` and `aria-controls="events-view"`; the panel gets `aria-labelledby` = the selected tab's id (fixed after critique). The right half reads "All events" plus `<span class="ev-switch-n"> · N</span>`, and the span hides while N is null. Arrow keys move between tabs. |
| `DayStrip.tsx` | `{ days: DayChip[]; selected: string; onSelect }`. A `role="group"` horizontal scroller, `vibe-no-scrollbar`, ≤ 52 px tall. Each chip is a 44 px-tall button around a 36 px pill reading `stripDay(...)`, with `aria-pressed` and `aria-label={stripDaySpoken}`. A day with 0 is muted but still tappable. On change it brings the selected chip into view by setting the scroller's own `scrollLeft` (never `scrollIntoView`, which also scrolls the window when the strip is off screen), so the page never moves. (fixed after critique) |
| `SchoolDayRow.tsx` | `{ row: DayRow & {kind:"school"}; day: DayChip; now }`, wrapped in `QuietBoundary name="school-row"`. The grid is `64px | 1fr | 14px`. The time column stacks `times` (or "All day"). Then the title (clamp 2), the sub line (`foldLine` when count > 1, then place, or the host if there's no place), and `IconOut`. The `<a>` goes to `schoolHref(ev, sources)`. With no https href it's a plain div. Games never print an end. |
| `AllEventsView.tsx` | `{ model; selected; onSelect; moved; filter; onFilter; showChips; renderClub; layout; emptyNode }`. Renders `DayStrip`, then the day heading row: h2 = full weekday + "." ("Today." on today), with `EventFilterChips` on the right when `showChips`. Then the sub line: `movedDay(...)` when `moved`, then `dayLine(dateLabel, count)`. Then the list `<ul>`: a club row is `renderClub(ev, "slot", null, time)`, a school row is `SchoolDayRow`, each in `Reveal` with `still={i >= 8}`. An empty day shows `emptyDay(weekday)`. When `model.total === 0`, `emptyNode` replaces the strip and the list, but the chips stay above it whenever `showChips` (fixed after critique: with "School" picked and no school events the chips went with the strip, and the student couldn't get back to All). The `moved` line shows only while it is still true (see §4a). The Later chip shows rows under small date sub-heads. |
| `ForYouView.tsx` | `{ picks: ForYouModel; picksKnown: boolean; tonight: ReactNode; allCount; onSeeAll; onFindClubs; renderClub; layout }`. Shows the "Your clubs." shelf, or the no-picks card (`noPicks` + coral "Find clubs" button) only when `picksKnown` (relations status "ready"); with a failed relations read there is no shelf and no card, because "No club events from your clubs yet" would be false for a member (fixed after critique; the same rule as useYourClubs). then the `tonight` slot, then "More from clubs." (hidden when empty). Then the end line: `endLine` + a 44 px outline button "All events · N →" that calls `onSeeAll`. Shelf headings are h2 (Fraunces 800 20/24). Pick rows use `renderClub(ev, "pick", reasonText(pick))`. |
| `EventRowFace.tsx` | Presentational, rendered only by EventCard. `{ variant: "pick" \| "slot"; thumb: ReactNode; club: ReactNode \| null; title; when; place; reason?; goingLine?; time?; membersOnly; rsvp: ReactNode; checkin: ReactNode; awayNote: string \| null; onOpen; spoken }`. `club` is the club's name in `ev-row-club` above the title, as board E draws it ("Data Science Club" over "Late-night study hall + cocoa"), or the legacy `@handle` for an org-less event (fixed after critique: the CSS had `ev-row-club` but no prop fed it). `checkin` is the one check-in node EventCard builds (§4c). The title sits in a `[data-face-title]` element holding the open `<button>`, so `focusCard` keeps working. It draws `<MembersOnlyChip>` when members-only. "pick" is thumb 48/52 + text + RSVP. "slot" is the 64 px time column + thumb 40 + text + RSVP. |
| `use-events-tab.ts` | The shared state hook (§4a). |

### 4a. `use-events-tab.ts`: one brain for both clients
```
useEventsTab({ events, school, relations, now, resetKey }) => {
  ready: boolean;                         // events !== null && relations.status !== "loading" (a failed read
                                          // counts as settled) && school.status === "ready" && now !== 0
  view, setView;                          // null until ready; see "Locking" below (C9)
  filter, setFilter;                      // TonightFilter; forced "all" when !school.on
  day, setDay, moved;                     // see "Locking" and "Day fallback" below
  model: AllEventsModel; picks: ForYouModel; picksKnown: boolean; allCount: number | null;
  reveal(id: string): boolean;            // see below; identity-stable
  openAll(): void;                        // view "all", filter "all", day = the opening day (TonightSheet's "All in Events")
}
```
(fixed after critique: `visiting` is gone (C7), `resetKey`, `picksKnown` and `openAll` are new, `ready` is exact.)

**Locking (C9), fixed after critique.** State is `chosenView`, `chosenDay` (both null at first) and `locked`
(`{ view, day, moved } | null`). On the first render where `ready` is true and `locked` is null, `locked` is set
**during render** (React's "adjust state while rendering" pattern, as CampusMobile L716-727 does), never in an
effect, so the default exists before any effect (a deep link) runs. Then `view = chosenView ?? locked.view` and
`day = chosenDay ?? locked.day`. Every setter and `reveal` write only `chosenView` / `chosenDay`, so a deep
link always beats the default, and the default never overwrites a deep link.

**Day fallback, fixed after critique.** When `day` isn't a key of `model.days` (the clock crossed midnight, the
"Later" chip vanished under a filter, an event was cancelled), the shown day is `openingDay(model).key`.

**Moved line, fixed after critique.** `moved` is true only while the student hasn't picked a day (`chosenDay ===
null`), the shown day is the locked opening day, and today's chip count is 0 under the current filter. So
"Nothing on today" can never sit over a today that has rows after a chip change.

`reveal(id)` is the one way to make a club event's anchor exist. Callers call it only when `ready` (fixed
after critique: before ready there is no model to find the day in; callers park the id, see §5a/§5b):
1. If `view === "for-you"` and the id is in `picks` → no change.
2. Otherwise `chosenView = "all"`. If the filter is "school", it becomes "all". `chosenDay = dayOfEvent(...)`.
3. It returns false when the id is in neither list. The caller still calls `onHighlightDone`.
It is identity-stable (a `useCallback` with `[]` deps that reads the latest model, picks, view and filter
through a ref), so an effect that calls it isn't re-run, and its rAFs aren't cancelled, by its own setState.
The branching lives in the pure `planReveal` (§6, 2C) so it is unit-tested.

Callers then wait two `requestAnimationFrame`s and run their existing `openEvent` / `openEventCard`
(getElementById + scrollIntoView + setOpened).

Reset rule (fixed after critique: §5a called an `evTab.reset()` this API didn't have): when `resetKey` changes,
the hook clears `chosenView`, `chosenDay`, `locked` and the filter during render. The phone passes its
`eventsUrl` (changes with the campus on screen); the desktop passes a constant and remounts by `TabBody key`.

### 4b. TonightSection compact (edit `tonight/TonightSection.tsx` + `tonight/types.ts`)
- Add `variant?: "full" | "compact"`, default "full". (Fixed after critique: TonightSection has exactly two
  callers, the phone and desktop Events tabs, and the Feed uses TonightCard / TonightPanel, never this. After
  this build both callers pass "compact"; "full" stays only so the old look can come back by one prop.)
- Compact:
  - No Hero. The school lead is drawn as the first `Row`, with its `ReasonLabel`.
  - The heading is "Tonight." as an **h2** in the shelf style, the same level as "Your clubs." and "More from
    clubs." (fixed after critique: Shell draws an h3). No dayLabel span. No `tonight-coming-h` "Coming up" h3.
  - No CreditLine.
  - The same `Row` buttons hand off to `onPickClubEvent`.
- Visibility and skeleton rules are unchanged (`tonightSectionVisible`).

### 4c. EventCard variant (edit `src/app/campus/campus-home.tsx` L10821-11146 only)
- New props: `variant?: "card" | "pick" | "slot"` (default "card"), `reason?: string | null`, `slotTime?: string`.
- With "card", the markup is byte-for-byte unchanged. OrgEventsSection, UpNext and the existing grids keep their look.
- Otherwise the root `<div id="event-<id>">` stays, but `<EventFace>` + footer is swapped for `<EventRowFace>`:
  - `thumb` = the event's cover (`useEventCoverSrc`, square, `object-fit: cover`) when it has one; else the
    club mark `<ClubMark org={ev.org} …/>` from `@/components/campus/tonight/TonightBits`; else (org-less legacy
    event) `<EventIconTile ev showCover={false}/>`. (fixed after critique: the decided design says "small cover
    thumbnail (or the club mark)", and EventIconTile draws the event icon, not the club mark)
  - `club` = `ev.org?.name`, or the existing `@handle` slot for an org-less event
  - `when = relativeDay + timeRange`, `place = location`
  - `goingLine = goingWords(going, exact)`
  - `rsvp` = the same `<RsvpPill kind="going" size="card" …>` element (36 px tall) in an `ev-row-rsvp` wrapper
    whose own `onClick` stops propagation, with the 44 px target made by
    `.ev-row-rsvp > button { position: relative } .ev-row-rsvp > button::after { content: ""; position: absolute; inset: -4px }`.
    (fixed after critique: a padded wrapper doesn't press the pill, and a tap on its padding would bubble to the
    row and open the sheet)
  - `awayNote` = `VISITING_COPY.rsvpNote` when `rsvpAtHomeOnly`, as the card footer shows it.
  - **Check-in, built once (fixed after critique):** `event-checkin.test.ts` L214-219 asserts exactly ONE
    `<CheckinSlot ev={ev}` in campus-home.tsx. So EventCard builds one `const checkin = (<div onClick={(e) =>
    e.stopPropagation()} …><CheckinSlot ev={ev} tone="page" />{ev.viewer_can_manage ? <StartCheckinAction …/> :
    null}</div>)` and passes that same node to the card footer and to EventRowFace. The card's output is
    unchanged. In "slot", EventRowFace renders `checkin` only when `ev.checkin_open`; in "pick", always (CheckinSlot
    itself draws nothing outside the window).
- Shared and unchanged: `OpenedEventSheet`, `EventActionLayer`, `setRsvp`, `menuKinds`.
- Keep the strings pinned by `opened-event.test.ts` L157-169 (`goingWords(going, exact)`, `onTitlePress={open}`,
  `onClick={open}`, the CheckinSlot stopPropagation within 200 chars of `<CheckinSlot ev={ev} tone="page" />`)
  and by `event-checkin.test.ts` L214-219 (one slot).

### 4d. CSS: `src/components/campus/events/events-tab.css` (one owner)
Tokens are declared at the top. Light on `:root`, Night on `:root[data-theme="dark"]`. Only app tokens or
`rgba(var(--scrim-rgb), α)`, no hex, no rgba with raw numbers:
```
--ev-seg: rgba(var(--scrim-rgb), 0.06)  /* Night 0.07 */
--ev-seg-on: var(--paper)               /* Night rgba(var(--scrim-rgb), 0.10) */
--ev-seg-ring: rgba(var(--scrim-rgb), 0.30) /* Night 0.42 */
--ev-chip-line: rgba(var(--scrim-rgb), 0.14)
--ev-why: var(--gold-ink)
```
Class names (the components and the CSS must use exactly these):
- Switch: `ev-switch`, `ev-switch-tab`, `ev-switch-n`
- Strip: `ev-strip`, `ev-strip-chip`, `ev-strip-pill`
- Day: `ev-day-head`, `ev-day-h`, `ev-day-line`, `ev-list`, `ev-later-h`
- Rows: `ev-row`, `ev-row--pick`, `ev-row--slot`, `ev-row-time`, `ev-row-thumb`, `ev-row-text`, `ev-row-club`, `ev-row-title`, `ev-row-meta`, `ev-row-why`, `ev-row-rsvp`
- School rows: `ev-school`, `ev-school-times`
- Shelves and end: `ev-shelf-h`, `ev-nopicks`, `ev-nopicks-btn`, `ev-end`, `ev-end-btn`, `ev-empty-day`
- Layout modifiers: `ev--phone`, `ev--desktop`

Measurements are from the boards (§ "boards" in the brief):
- Switch: 44 px, radius 999, lit half inset 3 px with a 1 px ring.
- Shelf h2: Fraunces 800 20/24, -0.01em.
- Rows: hairline between them. Title 15/20 700. Meta 12.5/17 `--ink-2`. Reason 12/16 600 `--ev-why`.
- Strip pill: 13 px. The lit chip is `--charcoal` fill with `--cream` text. Unlit is transparent with a 1 px `--ev-chip-line` border.
- End button: 44 px, 1.5 px `rgba(var(--scrim-rgb),0.5)` border.
- No-picks button: `--coral` fill with `--on-coral` text. It's the only coral fill in the view.
- Focus ring on everything: 2 px `var(--coral)`, offset 2.
- Desktop (`ev--desktop`): the lists are one column, max-width 720. The switch and the day strip span the section's full width (EventsTabBody caps it at 1100, so about 1050 px inside), because 8 day chips plus "Later" (about 110 px each) can't fit in 720. The strip scrolls only when it doesn't fit. Row thumb 52. (fixed after critique)
- No `transition`/`animation` except through the `.vibe-press`/`.vibe-toggle` utility classes.

## 5. Integration (wiring only; exact ranges at HEAD 41f5c8f1)

### 5a. Phone: `src/components/mobile/CampusMobile.tsx`

| Lines | Change |
|---|---|
| imports 20-35 (the campus/tonight block; fixed after critique: 21-29 missed half of it) | Add `EventsViewSwitch`, `ForYouView`, `AllEventsView`, `useEventsTab`, `useClubRelations` from `@/components/campus/events/...`. `EventFilterChips` moves inside AllEventsView, so drop its import here if it becomes unused. |
| 340 | `"/api/events?limit=50"` → `"/api/events?limit=200"` (C4). |
| 349 | Keep `const yourClubs = useYourClubs();` exactly (pinned by your-clubs-row.test.ts). Below it, add `const clubRelations = useClubRelations();`. |
| 351 | `eventsFilter` state moves into `useEventsTab`. Call `const evTab = useEventsTab({ events, school, relations: clubRelations, now: eventsNow, resetKey: eventsUrl })` after `events` is declared (after L390). (fixed after critique: no `visiting` input, C7; `resetKey` replaces `reset()`) `eventsNow = useCampusNow(300_000)` is lifted from EventsPane L2696. |
| 583-588 `openEventCard` | Unchanged (getElementById, scrollIntoView, setOpenedEventId). |
| 589-600 `pickEvent` | Keep the visiting go-home branch. Then, when `!evTab.ready`: `pendingEventRef.current = id; setTab("events"); return;` (the pending effect opens it once ready; fixed after critique: `reveal` before ready has no model, and the later default lock must not override it). Otherwise: `setTab("events"); evTab.reveal(id); requestAnimationFrame(() => requestAnimationFrame(() => openEventCard(id)));`. |
| 603-606 `pickClubEvent` | Becomes `pickEvent(id)`. The "school"→"all" reset now lives in `reveal`. Keep the comment's intent. |
| 607-612 pending effect | Gate on `evTab.ready` instead of `events === null` (keep `isVisiting`). Then `evTab.reveal(id)` and two rAFs (cancelled in cleanup) before `openEventCard(id)`. Deps: `[evTab.ready, isVisiting]` plus the stable `reveal`. |
| 716-727 campus reset | No edit (fixed after critique): the hook resets itself when `resetKey` (= `eventsUrl`) changes, in render, in the same commit as this block. `pendingEventRef` is not cleared, so a visiting go-home jump still opens. |
| 1276-1321 Events `<section>` | Replace the body (spec below). |
| 1485-1497 TonightSheet | `onPickClubEvent` is unchanged (goes through pickClubEvent). `onOpenEvents`: inside the existing two rAFs, `evTab.openAll(); setTab("events");` in place of `setEventsFilter("all")`. (fixed after critique: `todayKey` didn't exist; `openAll` lands on the opening day, so an empty today moves on as it does on load.) |
| 2658-2769 `EventsPane` | Replace with a small `EventsPane` that keeps the old skeleton and empty-state logic (spec below), or delete it and inline. The empty-copy chain moves into a helper `eventsEmptyNode(filter, visitingName)` in the same file. |

The new Events `<section style={paneStyle}>` body, in order:
1. **First-load failure** (`events === null && eventsErr`): `<LoadFailed failure={eventsErr} onRetry={...}/>`
   (the same retry as L1293-1296). Under it, `<TonightSection variant="compact" layout="phone" clubs={NO_CLUB_EVENTS} …>`
   so school rows still show. No switch.
2. **Not ready** (`!evTab.ready`): `<PaneSkeleton/>`. This holds while school is loading or the clock is 0, as today.
3. Otherwise:
   - `<EventsViewSwitch layout="phone" value={evTab.view} onChange={(v) => { evTab.setView(v); scroll pane to top }} allCount={evTab.allCount} lastShort={evTab.model.lastShort}/>`
   - `<div id="events-view" role="tabpanel">`, containing one of:
     - **for-you**: `<ForYouView layout="phone" picks={evTab.picks} picksKnown={evTab.picksKnown} tonight={<QuietBoundary name="tonight-section"><TonightSection variant="compact" layout="phone" school={school} clubs={tonightClubs} filter="all" onPickClubEvent={pickClubEvent}/></QuietBoundary>} allCount={evTab.allCount} onSeeAll={() => evTab.setView("all")} onFindClubs={() => setTab("orgs")} renderClub={renderPhoneClub}/>`
     - **all**: `<AllEventsView layout="phone" model={evTab.model} selected={evTab.day} onSelect={evTab.setDay} moved={evTab.moved} filter={evTab.filter} onFilter={evTab.setFilter} showChips={school.on} renderClub={renderPhoneClub} emptyNode={eventsEmptyNode(evTab.filter, visitingName)}/>`
   - `renderPhoneClub(ev, variant, reason, time)` returns `<EventCard ev variant reason slotTime={time} onMutate onRemoved onUpdated visiting={visitingName !== null} opened={openedEventId === ev.id} onOpenedChange={(o) => setOpenedEventId(o ? ev.id : null)}/>`, with the exact `onMutate` / `onRemoved` / `onUpdated` bodies from L1297-1316 (eventsSeqRef bump plus `stripData.refresh()`).
   - Only one view is mounted at a time, so `#event-<id>` is never duplicated.

`eventsEmptyNode` keeps today's copy (L2712-2739), shown when `model.total === 0`:
- "school" → `TONIGHT_COPY.noSchoolWeek` + body
- "clubs" → `noClubsComing` + clubsBody
- visiting → `VISITING_COPY.emptyEvents` + clubsBody
- else → "Nothing scheduled" + clubsBody

Kept as they are:
- URL sync (`?tab=events`, drops `event`)
- `useTabScrollMemory`
- The Feed FAB → Post as → PlusSheet `onEventCreated={() => void refetchEvents("refresh")}` (L1402)
- `NO_CLUB_EVENTS`, `tonightClubs`
- `<YourClubsRow` before `<TonightCard` and `setTab("orgs")` within 300 chars after it (pinned)

### 5b. Desktop: `src/app/campus/campus-home.tsx`

| Lines | Change |
|---|---|
| 6861-6864 TabBody | `<EventsTabBody highlightEventId onHighlightDone onOpenTab={onOpenTab}/>`, so "Find clubs" can open the Orgs tab. |
| 10355-10654 EventsTabBody | Rewire the body. Everything listed below stays. |

Kept in EventsTabBody:
- `view`, `campusLabel`
- `eventsUrl` (now `limit=200`)
- `school`, `weekNow`, `events`, `loadErr`, `loadKey`
- `eventsSeqRef`, `dropEvent`, `swapEvent`, `refresh`, the first load
- `eligibleOrgs`, `canCreate`, `showCreate`, `CreateEventModal` (L10643)
- `openedId`

Replaced in EventsTabBody:
- `filter` / `shownFilter` / `entries` (L10374-10396) become `const relations = useClubRelations(); const evTab = useEventsTab({ events, school, relations, now: weekNow, resetKey: "desktop" });` (fixed after critique: no `visiting`, C7)
- `openEvent` (L10483-10491) keeps the same body (needs the anchor and the id in `events`, then `scrollIntoView({block:"center"})` + `setOpenedId`).
- A new `pickClubEvent = (id) => { evTab.reveal(id); raf(raf(() => openEvent(id))); }` is used by TonightSection. Tonight's rows only exist once `ready` (they sit inside the ready branch), so reveal is never called early.
- The highlight effect (L10493-10507) waits for `evTab.ready` (which covers events, school ready, the clock, and the relations).
  - Then: `const found = evTab.reveal(highlightEventId)`, two rAFs, `if (found) openEvent(id); onHighlightDone?.()`.
  - `onHighlightDone` fires **exactly once**, found or not.
  - Cleanup cancels both rAF ids.
  - (fixed after critique) `reveal` is called synchronously in the effect body and is identity-stable, so its own
    setState re-render doesn't change the effect's deps and cancel the rAFs. Deps: `[evTab.ready, highlightEventId,
    onHighlightDone, openEvent]`. A `handledRef` holding the last handled id stops a second run (React dev's double
    effect, or `openEvent` changing identity when `events` refreshes) from opening it twice or calling
    `onHighlightDone` twice.

Render order (L10509-10653):
1. Header and New event: unchanged (`SceneHeader`, "What's coming up", `vbButton` when `canCreate`).
2. **First-load failure:** `DarkGlassCard` + `LoadFailed tone="dark"`, the same Retry as today. Then `TonightSection variant="compact" layout="desktop" clubs={NO_TONIGHT_CLUBS}`.
3. **`events === null`:** "Loading events…". **`!evTab.ready`:** the same line (no flip, C9).
4. `EventsViewSwitch layout="desktop"`, then `#events-view`:
   - **for-you:** `ForYouView layout="desktop" picksKnown={evTab.picksKnown}` (fixed after critique). The Tonight slot is `TonightSection variant="compact" layout="desktop" filter="all" onPickClubEvent={pickClubEvent}`, and `onFindClubs={() => onOpenTab?.("orgs")}`.
   - **all:** `AllEventsView layout="desktop"`, `showChips={school.on}`.
     - `emptyNode` = today's four DarkGlassCards in today's order (L10569-10605):
       - noSchoolWeek
       - noClubsComing (+ the canCreate hint)
       - VISITING_COPY.emptyEvents
       - "No upcoming events on campus" (+ the canCreate hint)
     - They fire on `model.total === 0`.
   - `renderDesktopClub(ev, variant, reason, time)` = `<EventCard … onMutate={refresh} onRemoved={dropEvent} onUpdated={swapEvent} opened={openedId === ev.id} onOpenedChange={(o) => setOpenedId(o ? ev.id : null)}/>`.
5. `CreateEventModal`: unchanged, `onCreated` → `refresh()`.

Visiting: the eyebrow still uses `view.label`, and the `TabBody key` remounts on campus change, which resets `evTab`. The default follows the decided rule (C7, fixed after critique): almost always All events away from home.

Note: the phone lifts the 5-minute clock (`useCampusNow(300_000)`) into CampusMobile so `reveal` can be
called from `pickEvent`. That's one re-render of the shell every 5 minutes, which is fine. Do not use the
1-minute clock here.

## 6. Waves (file-owned: no two batches in a wave touch the same file)

Each wave runs implement → adversarial review → repair. Each Write or Edit stays at ~150 lines or fewer.
Commit per wave on `claude/events-grid` and push (the repo is public, so no secrets or personal details in
messages).

### Wave 1: pure logic + tests
| Batch | Files | Do | Done when |
|---|---|---|---|
| 1A | `events/all-events-view.ts`, `events/all-events-view.test.ts` | §3b functions + the 18 tests (16-18 added after critique), including the exported `clubKept(ev: CampusEvent, now: number): boolean` that 1B imports. Export `spanOf`-equivalent logic locally (don't edit tonight-view's privates beyond 1C). | `node --test src/components/campus/events/all-events-view.test.ts` is green. |
| 1B | `events/for-you-view.ts`, `events/for-you-view.test.ts` | §3c + the 10 tests. Imports `clubKept` from `./all-events-view` (signature fixed above; fixed after critique). | Green once 1A has landed (run at the wave's end). |
| 1C | `events/events-copy.ts`, `tonight/tonight-view.ts` (L85 only) | §3a strings. "Clubs" becomes "From clubs". | `npm test` stays green (tonight-view, school-card). A grep of events-copy finds no banned words. |
| 1D | `events/use-club-relations.ts` | The module-cached read. Confirm the response key at `api/orgs/route.ts` L309-320/621-629 and use `parseRelations` from 1B. If 1B isn't merged yet, copy the signature from §3c exactly. | `npm run typecheck` is clean for the file. |

1A needs `compareText`/`LONG_EVENT_MS`: copy the two small helpers locally with a comment pointing at
tonight-view. This avoids touching tonight-view in two batches.

### Wave 2: components + CSS
| Batch | Files | Do | Done when |
|---|---|---|---|
| 2A | `events/events-tab.css`, `events/EventsViewSwitch.tsx`, `events/DayStrip.tsx` | §4 and §4d. The CSS includes rules for every class name in §4d, including rows used by other batches. | Renders with `renderToString` (one `aria-selected="true"`, one `aria-pressed="true"`). There's no hex in the CSS. |
| 2B | `events/AllEventsView.tsx`, `events/SchoolDayRow.tsx` | §4, using only the §4d class names. | Typecheck clean. |
| 2C | `events/ForYouView.tsx`, `events/use-events-tab.ts`, **new** `events/events-tab-state.ts` + `events/events-tab-state.test.ts` | §4 and §4a: the locking, day fallback, moved rule, `resetKey`, `openAll` and `reveal`. The decisions live in pure functions in `events-tab-state.ts` (`lockDefaults`, `shownDay`, `movedNow`, `planReveal`); the hook only holds state. (fixed after critique: `reveal` had only a reviewer's trace, no test) | Typecheck clean. `events-tab-state.test.ts` green, one `test()` each: an id in For you (no change); an id on another day; an id in Later; an id under the School filter (filter → all); an unknown id (false); a deep link before the lock (the link's view and day win, the lock still records the default); a chosen day that vanished (midnight, Later gone) → opening day; moved false once the filter gives today a row; `openAll` from For you on an empty today → All events on the next day with rows. |
| 2D | `events/EventRowFace.tsx`, `campus-home.tsx` (EventCard L10821-11146 only), `src/components/events/members-only.test.ts` | §4c. With "card", the output doesn't change. In the test, do NOT add EventRowFace to the `surfaces` list: that loop also requires `isMembersOnly(` in each file, and the face gets a boolean. Add instead: EventRowFace matches `/\{membersOnly \? [\s\S]{0,200}<MembersOnlyChip\b/`, and EventCard still has `membersOnly: isMembersOnly(ev),`. (fixed after critique) | `opened-event.test.ts`, `members-only.test.ts` and `src/lib/events/event-checkin.test.ts` (one `<CheckinSlot ev={ev}`) are green (fixed after critique: that pin was missing). A diff of the card branch shows no markup change. |
| 2E | `tonight/TonightSection.tsx`, `tonight/types.ts`, `tonight/tonight-events.css` | §4b `variant="compact"`. | The Feed and the old full mode are unchanged. In compact, the render test shows no "Coming up" h3 and no hero. |

### Wave 3: integration + render tests
| Batch | Files | Do | Done when |
|---|---|---|---|
| 3A | `src/components/mobile/CampusMobile.tsx` | §5a. | Typecheck. `your-clubs-row.test.ts` and `vibe-bloom.test.ts` green. Phone walk items P1-P12 pass. |
| 3B | `src/app/campus/campus-home.tsx` (TabBody 6861-6864, EventsTabBody 10355-10654) | §5b. | Typecheck. Desktop walk items D1-D8 pass. |
| 3C | `events/events-tab.test.ts` | Render tests using the school-card.test.ts load hook (CSS → empty, .tsx → transpile). Covers the switch labels and ARIA, the strip's one-pressed rule and labels, the folded SchoolDayRow aria-label + https-only link, the ForYouView no-picks card and end button text "All events · 12", and AllEventsView's movedDay line. Also (fixed after critique): AllEventsView with `model.total === 0`, `filter: "school"` and `showChips` still renders the chips above `emptyNode`; ForYouView with `picksKnown: false` renders no no-picks card; an EventRowFace render with `membersOnly` shows the chip and `club` prints the club name. CSS guard on `events-tab.css`: no hex, no `rgba(` without `var(`, no `transition`/`animation`, and `min-height: 44px` on the switch tabs and strip chips. Source pins: CampusMobile still has `const yourClubs = useYourClubs();`, and EventsTabBody calls `onHighlightDone` once (a single call site). | `npm test` green. |

### Wave 4: polish from the walk (batches are cut from what the walk finds; same file-ownership rule)
- 4A `events-tab.css`: spacing and visual fixes at 375 px and 1440 px, Night and Light.
- 4B `ForYouView.tsx` / `AllEventsView.tsx`: copy or ARIA fixes found by the walk.
- 4C `CampusMobile.tsx` / `campus-home.tsx`: any jump or scroll fixes, for example the scroll-to-top on a switch.
- 4D Run the `audit-sentinels` self-review pass over the whole diff, then fix what it confirms.

## 7. Verification

Commands (from the worktree):
```
npm run typecheck
npm test                         # every src/**/*.test.ts (node ≥ 22.15)
npm run lint
grep -nE "Create|Publish|attendees|on behalf of|verified org|\borgs?\b" \
  src/components/campus/events/events-copy.ts     # all user-facing strings live here; expect no hits
grep -nE '"[^"]*\b(Create|Publish|attendees|orgs?)\b[^"]*"' src/components/campus/events/*.tsx  # stray literals; expect none
```
If the CSS looks stale in dev: `rm -rf .next/dev`. Proxy rules are untouched.

Browser walk on the local dev server, **localhost:3109** against local Supabase:
- Signed in as a **non-admin** seeded student who is a member of one club and follows another, and also as a
  seeded student with no clubs.
- Use the dev `?tonight_now=` override to pin times: a day with Pilates ×3, and a day with nothing today.
- Walk with headless playwright-core from gstack (an off-screen pane runs no rAF), at 375×812 and 1440×900,
  in both Night and Light.

Phone (375 px):
- P1 With picks, the tab opens on **For you**. The reason lines read "Your club" and "You follow <Club>". Members come first.
- P2 Going on a pick row: optimistic, the count shows from 5 up, the strip on Feed refreshes, and an error rolls it back.
- P3 Tapping a row opens the sheet. Only one sheet is open at a time. Close returns focus to the row.
- P4 Officer: the sheet menu → edit and cancel work, and the row updates or leaves both views.
- P5 A Tonight row in For you scrolls to and opens its club row. A school row opens its calendar page in a new tab.
- P6 The end button switches to All events and scrolls to the top. N matches the strip's sum.
- P7 All events: the strip is ≤ 52 px and scrolls sideways, chips are 44 px targets, and "Today · n on" is shown.
  With today empty: "Nothing on today, so here's Wed."
- P8 Rows run in time order with all-day first. Pilates folds to "3 times Tue", never "today" on Tue.
- P9 Chips read All / School / From clubs. Picking "From clubs" changes the strip counts, N and the day line together.
- P10 Deep links: `/campus?tab=events&event=<id>` for an event on day 5 lands on that day with the sheet open.
  The same from a RollingStrip chip, the Feed's Tonight sheet, and while visiting (goes home, then opens).
- P11 The no-clubs student lands on All events. Tapping For you shows the no-picks card; "Find clubs" opens the Orgs tab. With `/api/orgs?filter=following` blocked, a member sees no no-picks card (no false "No club events from your clubs") and every club event under More from clubs. (fixed after critique)
- P12 School off (`app_settings`/env switch locally): no chips, no school rows, club-only counts.
  Load failure (block `/api/events` in the browser): LoadFailed + Retry, and Tonight still shows school rows.

Desktop (1440 px):
- D1 The switch is under the header. "New event" shows only for officers and is hidden while visiting.
- D2 New event → the modal → the new event appears in the right day and in For you.
- D3 A Feed strip chip and `?event=` open the event on its day, and `onHighlightDone` clears the pending id. An unknown id opens nothing and doesn't loop.
- D4 Visiting a campus with none of your clubs' events opens on All events (the decided rule), the eyebrow shows that campus, and RSVP shows "RSVP works at home" on rows and in the sheet.
- D5 At 1440 px the switch and strip span the section and all 9 chips fit without scrolling; the lists are max 720 wide. (fixed after critique)
- D6 The four empty states read as today.
- D7 Night and Light both read. Focus rings are visible. Tab order: switch, strip, chips, rows.
- D8 The club page's UpNext and OrgEventsSection cards look unchanged (variant "card").

Outside checks still owed after the build:
- Franky's real-phone walk. In particular, does the outline Going read as "not going yet"? The round-2 panel said 4 of 5 misread it.
- Whether students use For you can't be read from admin > Usage today: it counts page touches, not which view was open. Measuring it needs a new counter, which is new tracking and needs Franky's OK and possibly a Privacy Policy line first. Until then the check is the real-phone walk and talking to testers. (fixed after critique: "no new tracking" and "a count via Usage" can't both hold)

## 8. Words

These never appear in user-facing copy: Create, Publish, attendees, org, "on behalf of", "verified org".
Use "club", "New event", "Going", "Find clubs", "From clubs", "All events", "For you".
Code names (`org_id`, `EventFilterChips`) are fine.

## Critique

Adversarial review, Dec 8 2026, against the decided design (direction E, "All events" 5 of 5) and the code at
HEAD 41f5c8f1 in this worktree. Every line range the plan cites was opened. Each finding says what breaks and
whether the plan body was fixed (the body marks those lines "(fixed after critique)").

### Line ranges and names checked
- Correct: CampusMobile L340 (`eventsUrl`), L349 (`useYourClubs`), L351 (`eventsFilter`), L390 (`tonightClubs`),
  L583-588, L589-600, L603-606, L607-612, L716-727, L1276-1321, L1402, L1485-1497, EventsPane L2660-2769
  (plan said 2658, harmless), empty copy L2712-2739; campus-home TabBody L6861-6864, EventsTabBody L10355-10654,
  L10374-10396, `openEvent` L10483-10491, highlight effect L10493-10507, render L10509-10653, CreateEventModal
  L10643, `readMyClubIds` L10664, EventCard L10821-~11146; tonight-view L85 (`filters.clubs`); route MAX_LIMIT
  200 and the RPC's 1000-id cap (route.ts L27, L428-429); tonight-view.test.ts hook L14-45; port 3109 is
  `.claude/launch.json`'s worktree entry; dev talks to local Supabase (`.env.development.local`); every CSS token
  in §4d exists in globals.css (Light and Night).
- Wrong: phone imports "21-29" are really L20-35. Fixed.
- The following read's key was left "to confirm": it is `orgs` (+ `has_more`). Members always follow (migration
  20260916120000's trigger and backfill). Fixed in §2 and §3d.

### Behaviour that would have broken
1. **Deep link vs default view (C9).** The plan set the default "once per ready" and `reveal` also sets the view
   and day. On a fresh desktop mount from a Feed strip chip, both fire on the first ready render; if the default
   lands after the reveal, For you replaces All events and the anchor isn't drawn, so the event never opens.
   Fixed: the lock is set during render, setters write a separate `chosen*` that always wins (§4a "Locking").
2. **Desktop highlight effect cancels itself.** `reveal`'s setState re-renders; if `reveal` (or `evTab`) is in
   the effect's deps with a new identity, cleanup cancels both rAFs before `openEvent` runs. It recovers on the
   re-run only by luck, and a second run could call `onHighlightDone` twice. Fixed: `reveal` is identity-stable,
   called synchronously, plus a `handledRef` (§4a, §5b).
3. **Phone `pickEvent` before ready.** A strip chip tapped while school or relations are still loading called
   `reveal` with no model. Fixed: park the id in `pendingEventRef`; the effect opens it at ready (§5a).
4. **`evTab.reset()` and `todayKey` didn't exist.** §5a called both; §4a's API had neither. Calling a reset
   during render from the L716 block also races the lock. Fixed: `resetKey` input and `openAll()` (§4a, §5a).
5. **Chips vanish with "School" on an empty week.** `emptyNode` replaced "strip and list", and the chips live in
   the day heading, so a student on School with no school events had no way back to All. Fixed (§4 table).
6. **A selected day can stop existing.** Past midnight the old "today" key leaves the strip; the "Later" chip
   leaves when "School" is picked. Fixed: shown day falls back to the opening day (§4a).
7. **"Nothing on today, so here's Tue." could turn false** after a chip change gives today rows. Fixed: the
   moved line is computed live (§4a).
8. **For you and All events disagreed on ended events.** `splitForYou` had no `now`: an event that ends during
   a long session stays in For you while All events drops it, and `reveal` then finds no chip. Fixed: one keep
   rule, `clubKept`, used by both (§3b, §3c, tests 1A-16 and 1B-9).
9. **Two pinned tests would fail.** (a) `event-checkin.test.ts` L214-219 allows exactly ONE `<CheckinSlot ev={ev}`
   in campus-home.tsx; the row variants would have added a second. Fixed: build the check-in node once (§4c).
   (b) Adding EventRowFace to `members-only.test.ts`'s `surfaces` list fails, because that loop also requires
   `isMembersOnly(` in each file and the face receives a boolean. Fixed: a separate assertion (2D).
10. **The 44 px RSVP "hit wrapper" didn't work.** RsvpPill is 36 px; padding around it doesn't press it, and a
   tap on the padding bubbles to the row and opens the sheet. Fixed: `::after` hit area + stopPropagation (§4c).
11. **DayStrip `scrollIntoView` moves the page** (it scrolls every scrollable ancestor, the window included).
   Fixed: set the scroller's `scrollLeft` (§4 table).
12. **Desktop D5 couldn't pass.** 8 chips plus Later at ~110 px don't fit a 720 px column. Fixed: the switch and
   strip span the section; lists stay 720 (§4d, D5).
13. **Edge rules didn't match.** `isAllDayOn` used ≥ 12 h while C6 and tonight-view's `untilTail` use > 12 h;
   `schoolInWindow` dropped a school row still running past midnight that Tonight shows; a fold printed the
   first occurrence's place for all. Fixed with tests 1A-4, 17, 18.
14. **Runtime-import rule was self-contradictory.** "Runtime imports only from campus-time, tonight-view,
   events-copy" was written for every new file, which forbids React, Reveal, TonightSection and EventFilterChips
   in the components. Fixed: scoped to the pure files; no new file imports campus-home at runtime (§3).

### Beyond the decided scope, or not matching it
15. **C7 forced All events while visiting.** The decided rule is "For you when the viewer has at least one
   Your-clubs pick; otherwise All events", with no visiting exception. Fixed: the visiting input is gone; away
   from home the rule gives All events almost always anyway (C7, §3c, D4).
16. **The row thumb wasn't the club mark.** The design says "small cover thumbnail (or the club mark)";
   EventIconTile draws the event's icon on the club's colour. Fixed: cover, else `ClubMark` (TonightBits),
   else the icon tile for an org-less event (§4c).
17. **The club's name had no prop.** Board E's rows put the club's name over the title, and the CSS listed
   `ev-row-club`, but EventRowFace had no field for it, so "More from clubs" rows wouldn't say whose event it
   is. Fixed: `club` prop (§4 table, §4c).
18. **"No club events from your clubs yet" on a failed read.** A member whose relations read failed would be
   told they have no club events. Fixed: the no-picks card only when the read answered (`picksKnown`), the same
   rule `useYourClubs` follows.
19. **The 30-day "is For you used" check** promised a count from admin > Usage with no new tracking. Usage counts
   page touches, not views, so that can't be read. Fixed: reworded as owed and needing Franky's OK (§7).
20. Wording only, fixed: C8 said the hand-off goes "below it" (Your clubs sits above Tonight); §4b said the Feed
   uses TonightSection (it never has; the two Events tabs are the only callers); compact "Tonight." is now an h2
   like the other shelves; the tabpanel gets `aria-labelledby`.

### Ownership inside each wave
- No two batches in a wave share a file, before or after these fixes. Two in-wave dependencies, now written
  down: 1B imports `clubKept` from 1A's file (exact signature fixed in 2C/§3b; run 1B's test at the wave's end);
  1D imports `parseRelations` from 1B (already noted). 2C gains `events-tab-state.ts` + its test (only 2C).
- Wave 3C's source pins read CampusMobile and campus-home while 3A/3B edit them: run 3C's test after both land.

### Data and privacy
- No data is assumed that doesn't exist: `ev.org.name`, `logo_url`, `cover_url`, `checkin_open`, `going_count`,
  `viewer_can_manage` are all on `CampusEvent`; `role` is on every following row.
- No leak found. Reason lines describe only the viewer's own relation and are shown only to them. Going counts
  stay floored at 5 (`goingWords`); officers still see their own event's exact count, as the card does today
  (pinned by opened-event.test.ts). The following read also carries counts and, on a pending invite, an
  inviter's first name: both are already sent to this viewer by the Orgs tab, and the hook reads only `id` and
  `role`. Org-less events are the viewer's own (route policy B), so the `@handle` on them is their own.
- `limit=200` returns up to 4x the rows per Events read and per RSVP refresh; fine at today's volume.

### Tests that were missing (now in the plan)
- `reveal` and the default lock had only a reviewer's trace: now `events-tab-state.test.ts` (2C), nine cases.
- The "nothing lives only in For you" promise had no direct test: now 1A-16 and 1B-4/9.
- Render tests for the chips-above-empty case, `picksKnown: false`, and the row's chip and club name (3C).
- The check-in single-slot pin added to 2D's done-when.

### Left open (not fixed; for Franky or the build)
- **Skeleton wait.** Under C9 the whole tab waits for events, school, the clock and the relations read. On a
  cold school cache that is a few seconds of skeleton where club cards used to show at once. It's the price of
  "no flip"; the walk should time it. If it's slow, show the switch + skeleton early and lock only the view.
- **Desktop "All in Events"** (FeedSideLayout's Tonight panel) only calls `onOpenTab("events")`, so it opens on
  the default view (For you for a member), while the phone's TonightSheet "All in Events" opens All events.
  Matching them needs a small prop path through CampusHome; not in the plan's file list.
- **Only "Later" has events.** `openingDay` never picks Later, so a campus whose only events are 9+ days out
  opens on an empty today with "Later · n" in the strip. Rare; a copy line would be new words.
- **Phone relations read never retries** after a failure until a reload (CampusMobile mounts once). For you
  then shows no Your-clubs shelf and no false claim. Acceptable for now.
- **`switchLabel`** ("How to see events, today to Mon 14") is odd for For you, which isn't bounded by the strip.
  A plainer tablist label ("Events view") may read better; the 3C test pins whatever is chosen.
- **Chips beside "Wednesday." at 375 px.** Board A1 fits them in one row; "From clubs" is longer than "Clubs".
  The walk (P9) must check it, with a wrap to its own row as the fallback.
- **C1's "Later" chip** is the plan's own addition, needed so far-off club events don't live only in For you.
  It follows the decided rule "nothing lives only in For you", but Franky hasn't seen it.
- **The outline Going pill** misread as "already going" (4 of 5): unchanged, still owed to the real-phone walk.
