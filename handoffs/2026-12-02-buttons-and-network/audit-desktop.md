# Button audit: desktop area (Dec 2, 2026)

Worktree `buttons-and-network`. Area: `app/campus`, `app/otto`, `app/the-map`, `app/feed`, `app/posts` (not
`SignedOutShell.tsx`), the desktop component folders, the five `components/network/Otto*` files and their CSS.
All paths below are under `src/`. Line numbers are after the change.

"Night" below = the button gets `vb-night` because its surface is dark in both looks (the campus glass dialogs,
the club rails, the event cards, the map, the legacy Otto room and panel, the dark toasts). "Light" = `vb-light`
(the white image cropper). Everything else follows the theme by itself.

## 1. Styles found and what they became

| Where | Label(s) | Was | Became | Sites |
|---|---|---|---|---|
| `app/campus/campus-home.tsx` glass dialogs: `modalSubmitStyle` (CreateChannel, Settings/Channel Overview, Invite followers, Grant access), CreateOrgModal submit, CreateEventModal submit | Create channel, Save changes, Invite followers, Grant access, Create org, Create event / Save changes | coral gradient fill 55%→28%, peach line, radius 10 (CreateEvent: solid coral pill), DM Sans 700 12–13px, ~32px, opacity .6 off | `primary` md, Night | 8 |
| campus-home `modalCancelStyle` in dialog footers (CreateChannel, CreateOrg, DangerCard, ConfirmDialog, CreateEvent Cancel/Close, cover Change / Add a cover photo) | Cancel, Close, Change, Add a cover photo | white 4% fill, white 14% line, radius 10, DM Sans 600 13px, ~32px (cover: 44px pill; empty slot dashed) | `secondary` md, Night | 7 |
| campus-home `modalDangerStyle` / red fills in dialogs (DangerCard action, ConfirmDialog confirm, cover Remove) | Leave / Delete club (actionLabel), Cancel / Delete event (confirmLabel), Remove | red 22% fill + red line / solid #D93A24 pill, DM Sans 700 13px | `danger` md, Night | 3 |
| campus-home actions inside a row of a dialog or card: member title, followers Show more, request Approve, channel Up/Down, links Add, channel row Cancel, event card Add to calendar / Manage attendees / Edit event / Report event, attendee Message, attendees Close, quick-view Open profile, Discover Profile, map Go to Settings, rail + Channel / Settings | Edit title / Add title, Show more, Approve, ↑ Up, ↓ Down, Add, Cancel, Add to calendar, Manage attendees, Edit event, Report event, Message, Close, Open profile →, Profile, Go to Settings →, + Channel, Settings | small translucent pills (white 4–8% fill, 10–18% line, radius 6–10 or pill), DM Sans 600 11–13px, 22–34px; Manage attendees coral-tinted; map link blue uppercase | `secondary` sm, Night | 20 |
| campus-home row removals: Delete channel, Kick, Remove (follower), Revoke, Cancel / Delete event, Clear check-ins | same | red 18–22% fill, red line, 11–13px, 24–32px | `danger` sm, Night | 6 |
| campus-home in-row keys: channel row Save, member title Save, attendees Message all (n), club chat Send | Save, Message all (n), Send | coral gradient or solid coral pill, 12–13px, ~28–32px | `primary` sm, Night | 4 |
| campus-home row "no": request Deny, member title Cancel | Deny, Cancel | `modalCancelStyle` | `quiet` sm, Night | 2 |
| campus-home RSVP pair on the event card (`RsvpButton`) | Going, Interested · n | translucent white rect radius 10 / accent-tinted when chosen, DM Sans 700 13px, ~34px | chosen `primary` sm, other `secondary` sm (card has Night) | 1 component, 2 per card |
| campus-home feed (theme surface): composer Post, comment Post, reply Post, edit-post Save, repost Repost | Post, Save, Repost | coral (Save: #1C1C1E, Repost: green #1A8754) pill, 11–13px, 26–32px | `primary` sm | 5 |
| campus-home feed: edit-post Cancel, repost Cancel | Cancel | transparent pill, scrim line, 12–13px | `secondary` sm | 2 |
| campus-home repost Undo repost | Undo repost | pink #E0245E pill | `danger` sm | 1 |
| campus-home feed: ← Back to main feed; Events tab + Create event | ← Back to main feed, + Create event | dark glass pill + shadow / coral gradient pill + hover lift | `secondary` md / `primary` md | 2 |
| campus-home text actions: search Clear, See all clubs you follow → | Clear, See all clubs you follow → | words only, 11–13px | `quiet` sm | 2 |
| `components/LeftNav.tsx` My Calendar dialog | Export / + New Event / + Add an event / Event chat, Add to calendar app / Delete / Cancel, Save event | paper pill + scrim line / coral pill + shadow / coral-ink words / tag-ink 11px words / danger-ink 11px words / pill line + coral pill 12px | `secondary` sm / `primary` sm / `quiet` sm / `quiet` sm / `danger` sm / `secondary` md + `primary` md | 8 |
| `components/feedback/LoadFailed.tsx` (app-wide) | Retry or the mapped action | solid coral pill, dark words, 12–13px | `primary` sm (compact) / md; Night on `tone="dark"` | 1 |
| `components/feedback/ToastHost.tsx` (app-wide) | Undo / action label | solid coral pill in the dark toast | `primary` sm, Night | 1 |
| `components/push/PushAsk.tsx` four looks | Turn on … / Get the app, Not now | otto: coral-tinted `otto-room-action`; campus: charcoal pill; dm: coral pill; desk: `dk-btn` / `dk-btn ghost` | ask: `primary` md (otto Night, campus), `primary` sm (dm), `secondary` md (desk); Not now: `quiet` (same size/tone) | 2 per look |
| `components/otto/OttoRequests.tsx`, `OttoUpcoming.tsx` (legacy Otto room) | Open inbox →, Follow back, Done / Pass, Dismiss | `otto-room-action(--primary)` coral-tinted / translucent pills 12px | yes `secondary` sm, no `quiet` sm, Night (shared `ROW_ACTION` / `ROW_PASS` in `OttoSection.tsx`) | 7 |
| `components/otto/OttoTellInput.tsx` | Save | `otto-room-tell-submit` coral gradient pill | `primary` md, Night | 1 |
| Otto desk `dk-btn` (Try again ×3: OttoPageClient, OttoStatCard, OttoSidePanel; Done ×2: OttoDeskColumns, OttoSidePanel; DeskDraft Open ×2) | Try again, Done, Open | 44px outlined pill, DM Sans 600 14px | Try again `secondary` md; Done `secondary` sm; Open `secondary` sm (mini) / md (full draft) | 7 |
| `components/otto/desk/DeskRow.tsx` `DeskVerbButton` | the verb (Accept, Open, …) | `dk-btn` / `dk-btn primary` (coral) | `secondary` / `primary`, sm in a row, md in a full draft | 1 component |
| Otto desk words: Show all n / Show fewer (DeskSection), Clear all (OttoDeskColumns, OttoSidePanel), You · n waiting (OttoDeskActingAs) | same | ink-2 words 13–14px, 40–44px | `quiet` sm | 4 |
| `components/otto/OttoLookSheet.tsx` | Done | full-width hairline pill 44px | `secondary` md block | 1 |
| `components/otto/ProfileViewersList.tsx`, `components/posts/PostAudienceList.tsx` | Show more, See Vibe+ | cream-on-dark / tone pill 12px; coral pill 13px | Show more `secondary` sm; See Vibe+ `primary` sm (Night when dark) | 3 |
| `components/network/OttoCorner.tsx` mention toast | Open post →, Dismiss | coral pill / white line pill, 12px | `primary` sm / `secondary` sm, Night | 2 |
| `components/network/OttoSidePanelLegacy.tsx` | Open, Open Otto's command center → | coral words / full-width faint pill | `quiet` sm / `secondary` md block, Night | 2 |
| `components/desktop/messages/` coral CTAs (NewChatDialog, RoomsDialog form, WeekBand failure) | Message / Create group, Save / Create room, Retry | `t.coralButton` 36px (26px in the band) pill, 800 14px | `primary` md (dialog footer) / sm (in-card form, band) | 3 |
| desktop/messages soft "word" pills (`wordStyle`, RoomsDialog + RoomPeople; InboxWide New; ClubPanel Manage club / Manage rooms; PinsPanel Show more) | New room, Cancel, Add someone, New, Manage club, Manage rooms, Show more | scrim 6% fill or hairline line, 30–40px, 12.5–13px | `secondary` sm | 8 |
| desktop/messages danger words | Delete (room, and the question's Delete), Remove (person) | danger-ink words on the 30px wash | `danger` sm | 3 |
| desktop/messages question answer (not danger) | the yes (e.g. Make private) | 30px wash | `primary` sm | 1 |
| desktop/messages ClubPanel / PinsPanel words | See all ×2, Show all | 12–12.5px words | `quiet` sm | 3 |
| ClubPanel event RSVP pill | RSVP / Going / Interested | 34px pill, chip line | not answered `secondary` sm, answered `quiet` sm (the coral tick disc stays) | 1 |
| `components/events/checkin/` (event card slot, start action, attendee toggle) | Check in, Remove my check-in, Remove, Keep, Start / Show check-in, Mark as here / Here | coral gradient pill / translucent and red pills 11–12.5px, 32px | `primary` sm, `danger` sm ×2, `secondary` sm, `secondary` sm, `secondary` sm → `quiet` sm once here; all Night | 7 |
| `CheckinCodeForm.tsx` (sheet and landing) | Check in, I'm here, Type the code instead | 48px full-width coral pill / coral words | `primary` md block ×2, `quiet` sm | 3 |
| `CheckinLanding.tsx` (full-screen page) | Go to campus, Go to the event, Try again, Remove / Keep, Remove my check-in, Go to the event (link) | 48px full-width coral / 40px outlined / underlined words / tag-ink words | `primary` lg block ×3, `danger` md + `secondary` md, `danger` sm, `quiet` sm | 7 |
| `DoorView.tsx` (full-screen door) | Try again ×2, Go to the event, who-came link, Done, Start check-in, Stop check-in | 44px outlined `doorPill`; Start 56px coral; Stop error-ink outline | `secondary` md ×5, `primary` lg, `danger` md | 7 |
| `components/safety/ReportSheet.tsx` | Cancel, Done / Close, Submit report, Block … | hairline pill; solid #C0392B pill | `secondary` md ×2, `danger` md ×2 | 4 |
| `components/comments/OwnComment.tsx` editor | Cancel, Save | 12px hairline pill / charcoal pill | `secondary` sm / `primary` sm | 2 |
| `components/feed/reposters-list.tsx` | Follow, Follow back / Following ✓, Connected ✓, Requested | charcoal or coral pill / hairline pill 12.5px | `secondary` sm / `quiet` sm | 1 |
| `components/ImageCropperModal.tsx` | Cancel, Save | hairline pill / coral pill, 44px | `secondary` md / `primary` md, Light | 2 |
| `components/campus/VisitingBanner.tsx` | Back home | 30px charcoal chip in a 44px hit area | `primary` sm | 1 |
| `components/campus/tonight/` | Find clubs › ×2, All in Events › ×2, See all › (phone band) | tag-ink / ink-muted words 12–13px | `quiet` sm | 5 |
| `components/marks/SchoolCheckRow.tsx` | Add a school email check, Not now | words, 13px, 32px (globals.css) | `quiet` sm | 2 |

About 160 code sites in 44 .tsx files (campus-home.tsx 60); 53 files changed in all, with the CSS. Several are shared components that draw many buttons
(LoadFailed, ToastHost, RsvpButton, DeskVerbButton, HereToggle, the reposters' Follow).

## 2. Left alone on purpose

- Icon-only and close buttons everywhere (×, ⋯, ⚙, +, search, globe, compose, open-in-Messages, panel hide, calendar ‹ ›, Otto's corner puck, Otto desk ask arrow and row ×).
- Tabs and segmented controls: campus top-bar tabs, org/channel settings tab pills, `modalSegmentStyle` choices (private/public, icon and visibility radios), Otto tabs (`odc-tab`, `otp-tab`, legacy `otto-room-tab`), Otto presets and Still / Living, DeskTimeFilter, InboxWide filters, ZonePanel tabs, legacy panel tabs, `app/feed/page.tsx` tabs.
- Chips, filters, toggles and switches: Discover filter chips, EventFilterChips, rolling-strip chips (incl. its "Couldn't load · Retry" chip), legacy filter pills, cropper aspect chips, link chips in the club quick view, Otto switches, "Pin this channel" (campus-home:4083, an on/off), "Show dormant" (:13926, a switch), NewChatDialog people chips, campus search EntityRow pill (:6608, a `<button>` with no click of its own: the row takes it; PersonRow beside it is already a `<span>`).
- Rows, list items and menu items: feed ⋯ menu items, comment menu, channel rows, server pills, cluster rows, map major rows, zone people, Tonight rows and tiles, Otto desk rows / fold / `dk-row`, Acting-as menu rows, legacy stats tiles and notification rows, calendar export rows, NewChatDialog / RoomsDialog / RoomPeople pick rows, PinsPanel cards and tiles, ClubPanel post rows, Members rows, CampusBrowsePicker rows and tiles.
- Nav items and switchers: LeftNav items, identity chip, wordmark, "My Calendar" widget title (LeftNav:702), SlimList "← Messages", the campus "Campuses ▾" top-bar and banner controls (campus-home:5456, :5843; a dropdown trigger that turns into a globe icon), OttoDeskActingAs "Acting as … ▾" (OttoDeskActingAs:88, a menu trigger; keeps `dk-btn`).
- Calendar and map controls: calendar day cells, "+n more", WeekBand "+n", title, steppers and "← This week" (WeekBand:301, the band's calendar nav), map "Recenter" (campus-home:15950) and cluster open/collapse pills (:16480), Lyra stage dots and stage cards.
- Reactions and likes: like hearts, engagement counts, emoji reactions and reaction pills, the club chat hover "↩ Reply" (:18363, sits in the reaction bar).
- Comment meta row: CommentRow "Reply" (campus-home:9882) and OwnCommentActions "Edit" / "Delete" (OwnComment:95, :99): words in the 11px "time · Reply · Edit · Delete" line, treated as text in a line, not standalone actions.
- Swatches, avatars, photos, cards: backdrop and colour swatches, Otto colour swatches, avatar / face buttons, photo `role="button"`, CreateOrgBanner (:14519) and the empty-state "Discover orgs" / "Create an org" cards (:18968), Discover card body, TonightCard hit area, SchoolCheck mark.
- Sized to a space the set cannot fit: PinsPanel "Unpin" (PinsPanel:381, overlays the card's 15px byline row; a 36px pill would cover the quote; comment added in the file) and the Your clubs panel header "See all" (YourClubsPanel:47, in the fixed 64px header band that lines up with Tonight's).
- Inverse surface: the Otto desk's "Cleared. Undo" toast (`dk-toast-undo`, DeskSection:213) is `var(--charcoal)`, dark in Light and cream in Night; the set has no inverse tone (see 4).
- Links inside a sentence: InboxWide "Network", ClubPane "Manage club" in the hat line, Otto metrics "See who · Vibe+", failure-line action links (check-in code form, report sheet), Tonight credit links.

## 3. CSS rules cut or removed

`src/app/globals.css` (Edit tool only):
- Removed `.otto-room-action`, `:hover`, `--primary`, `--primary:hover` (only OttoRequests / OttoUpcoming / PushAsk used them).
- Removed `.otto-room-tell-submit`, `:hover:not(:disabled)`, `:disabled`.
- Removed `.vibe-school-check-row-add, .vibe-school-check-row-later` (look), `.vibe-school-check-row-add`, `.vibe-school-check-row-later`, and their `:focus-visible`; `.vibe-school-check-row` (layout) and `-error` stay.

Area CSS:
- `components/otto/desk/desk-lists.css`: removed `.dk-more`, `:hover`, `:focus-visible` (the class stays as the pile foot's hook). `.dk-clear-all` kept: the phone (`components/mobile/OttoDeskPanes.tsx:169`) still uses it.
- `components/otto/kit/desk.css`: `.dk-draft-go .primary{flex:1}` → `.dk-draft-go .vb-btn--primary{flex:1}`. The `.dk-btn` family is kept: `components/mobile/OttoDeskParts.tsx:150, :199` still use `dk-btn`.
- `components/otto/otto-desk-computer.css`: `.odc-as-you-wait` cut to `flex:none`.
- `components/network/otto-panel.css`: removed `.otp-saw-all` and `:hover`; dropped it from the focus-ring list.
- `components/campus/tonight/feed-side.css`: removed `.tonight-side-foot .tonight-find`.
- `components/campus/tonight/tonight-phone.css`: `.tonight-sheet-all` cut to `flex-shrink:0`.
- `components/campus/tonight/your-clubs-phone.css`: removed `.your-clubs-row-all`, `.your-clubs-row-find`.
- In-file CSS strings: RoomsDialog `.vibe-rooms-word` (+ hover, focus), `.vibe-rooms-cta` focus; RoomPeople `.vibe-people-word` (+ hover, focus); NewChatDialog `.vibe-new-cta` focus; ClubPanel `.vibe-club-panel-wash`, `-pill`, `-word:hover`; PinsPanel `.vibe-pins-more`; reposters `.vibe-rp-follow` focus; VisitingBanner's whole `BANNER_CSS`.
- Coral focus rules that outranked the set's ring now skip it: `.vibe-club-panel a/button`, `.vibe-pins button/a`, `.vibe-band button` get `:not(.vb-btn)`; PinsPanel's `[role="alert"] button` offset rule removed.

Inline style objects deleted: `modalCancelStyle`, `modalSubmitStyle`, `modalDangerStyle`, `coverButtonStyle`, `eventCardSubtleLink`, `eventCardDangerLink`, ConfirmDialog `buttonBase` (campus-home); `doorPill`, `DOOR_OUTLINE` (DoorView, both exported but unused elsewhere); CheckinSlot `subtlePillStyle`, `dangerPillStyle`, `checkInPillStyle`; HereToggle `markPill`, `herePill`; StartCheckinAction `pillStyle`; CheckinLanding and CheckinCodeForm button styles; ReportSheet `ghostButtonStyle`, `dangerButtonStyle`; PushAsk `buttonBase`; OttoLookSheet `doneStyle`; OwnComment `btn`; reposters `followStyle`; LeftNav `linkStyle`; RoomsDialog `wordStyle`; ClubPanel `WORD` (now layout only); `RsvpButton`'s `accent` prop.

## 4. Unsure, and what I chose

1. **Rows that repeat** (club join requests, Otto room follower / reminder rows): the mapping makes Approve / Done / Follow back a key, but a list would then show a key on every row. I made a row's yes the line (`secondary` sm) and its no the quiet word, keeping one key per dialog. Removals in rows stay `danger` sm.
2. **RSVP pair** (Going / Interested): toggles, not a key and a line. Chosen answer = `primary` sm, the other `secondary` sm; nothing chosen = both lines. The ClubPanel single RSVP pill follows the Join rule (line, then quiet once answered).
3. **Remove that isn't destructive** (event cover photo, "Remove my check-in" before the window closes): kept `danger` as the table says.
4. **Outlined "Done" / "Try again"** (Otto desk, door screen, Look sheet): the table's `primary` row is for filled buttons, so these became `secondary`. LoadFailed's coral Retry became `primary`. Retry therefore looks different in the two places; say if Try again should be the key.
5. **Comment meta row** ("Reply", own "Edit" / "Delete"): left as words in the line; a 36px pill per comment would double the row. Flag for the lead.
6. **"← This week"** (WeekBand) and map "Recenter": treated as calendar / map navigation, left alone.
7. **Event card surface**: the card is dark glass everywhere it's drawn (feed side, Events tab, club page, phone), so I put `vb-night` on `EventCard`'s wrapper instead of on each of its eight buttons; the slot, start action and toggle components also carry it themselves. The Events tab page is not dark (`SceneHeader tone="dark"` means dark words), so "+ Create event" is a plain `primary`.
8. **Club quick view and Discover card**: "Open profile →" / "Profile" sit beside `OrgJoinControl` (card variant), which is the clubs agent's. I used `secondary` sm to match an in-card Join.
9. **Coral scan false positive** in `src/components/ui/vibe-button.test.ts`: `openingTags()` reads an apostrophe in a `//` comment inside a JSX opening tag as a string quote and runs on to a later coral badge. It flagged LeftNav's nav `<Link>` (already flagged at HEAD). I reworded two comments there ("this item's side", "the item's") instead of touching the test. Suggest the lead strip `//` comments before scanning.
10. **The set has no inverse tone** for an ink bar that flips with the theme (`var(--charcoal)` background, e.g. the desk's Undo toast). Left that button alone; a `vb-inverse` (ink and page swapped) would cover it.
11. **SVG icons in labels** (Tonight chevrons, CalendarIcon, + icons) carry `width`/`height` attributes, which the set's `.vb-btn > svg { 1.1em }` overrides; chevrons draw a little larger than before.

For other areas:
- Mobile: `components/mobile/OttoDeskParts.tsx:150, :199` (`dk-btn`) and `OttoDeskPanes.tsx:169` (`dk-clear-all`) still use the desk kit's own buttons. Once they move, delete `.dk-btn*` from `components/otto/kit/desk.css`, `.dk-clear-all*` from `desk-lists.css`, and update `components/otto/kit/sky-css.test.ts` ("one coral fill: only the verb button" then expects none; the reduced-motion `.dk-btn` assertion goes too). `.dk-btn.primary` has no user left today.
- Static pages: LoadFailed's twin (`public/html/_persistence.js`, `vibeLoadFailed`) still draws the coral Retry.

## 5. Checks

1. `npx tsc --noEmit`: clean, 0 errors (whole project).
2. `npx eslint` on the 45 changed .tsx files: 0 errors, 10 warnings, all already there at HEAD (campus-home: 4 × `no-location-assign`, unused `GlassCard`, unused `handleShare`; OttoSidePanelLegacy: 4 × `no-location-assign`). Both files show the same warnings at HEAD (checked with `git show HEAD:… | eslint --stdin`): none is new.
3. `node --test` on 47 test files in or about the area (my folders' tests plus every test that reads a changed file, globals.css or the set): 622 tests, 622 pass on the last run. One earlier run failed `vibe-button.test.ts` "no button … paints itself coral" on LeftNav (fixed, see 4.9) and on three mobile files (another agent's area; passing by the last run).
4. Coral grep (`--coral`, `#FF5C35`, `bg-[var(--coral)]`, `COLORS.accent`, `coralButton`) over the area: no button paints itself coral. What remains is the wordmark dot, the "vibe." words, the count badges (LeftNav:709, legacy panel:548, the All filter count), live and mention dots (tonight.css:153, OttoCorner:367, ToastHost:114 error dot), the check-in success discs (CheckinLanding:367, CheckinSlot `CORAL`), the ClubPanel going tick disc, ReportSheet's chosen-reason border, range-input `accentColor`, coral words and icons (like hearts, rail icon, Lyra stage art, campus glyph strokes), coral focus rings on non-set controls, planet art, and the now-unused `.dk-btn.primary` rule kept for the phone's kit (see above).
