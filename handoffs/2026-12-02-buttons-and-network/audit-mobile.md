# Buttons audit: mobile

Area: every file under `src/components/mobile/` except `NetworkMobile.tsx` (worktree `buttons-and-network`).
Dec 2, 2026. Line numbers are the files as they stand now.

**In one line:** 98 button and button-like link tags in 35 files are on the shared set; 3 coral icon-only buttons
(two New post FABs and the avatar camera) now wear the key's ink; 41 files changed in my area (40 .ts/.tsx, 1 .css);
nothing in `globals.css`; nothing outside my area.

Many `messages/*` parts are shared with the desktop's Messages (ClubPane, EventPanel, InboxWide, MonthPopover,
the card sheets in a DesktopDialog), so these changes show there too.

## 1. What I found, and what it became

| Where | Label(s) | What it was | What it became | Sites |
|---|---|---|---|---|
| OnboardingMobile.tsx:1098, 1104, 1110, 1116, 1121, 1130, 1140, 1152 | Let's go →, Continue / Saving…, Uploading…, Choose a photo, clubs Continue / Skip for now, Finish / Finishing… | onb-theme `primaryCtaStyle`: coral fill, radius 14, 14px 18px (about 50 px), DM Sans 16/700, coral glow; 0.6 opacity when busy | **primary lg block** (the one action of a full-screen step), `aria-busy` while saving, uploading, finishing; the shell gets `vb-night` (profile setup is dark in both looks) | 8 |
| OnboardingMobile.tsx:1124, 1133 | Change photo, Skip for now (photo) | onb-theme `secondaryLinkStyle`: grey text 14/500, minH 44 | **quiet md block** | 2 |
| onboarding/SkipSheet.tsx:82, 151 | Keep going, Save & skip | `primaryCtaStyle` | **primary md block**, `aria-busy` on Save & skip; the card gets `vb-night` | 2 |
| onboarding/SkipSheet.tsx:85, 154 | Skip anyway / Skipping…, Keep going | `secondaryLinkStyle` minH 44 | **quiet md block**, `aria-busy` on Skip anyway | 2 |
| onboarding/StepCampus.tsx:344, 376 | Send code, Verify | `primaryCtaStyle` without the glow | **primary md block** (the Purdue panel's key), `aria-busy` | 2 |
| onboarding/StepCampus.tsx:398 | Never mind | `secondaryLinkStyle` minH 44 | **quiet sm block** | 1 |
| onboarding/OnbHeader.tsx:77 | Skip (header) | grey text 12/500, minH 44 | **quiet sm** | 1 |
| onboarding/OnbHeader.tsx:139 | Sign out / Signing out… | 48 px left-aligned row, radius 14, faint line, field fill, 16/600 | **secondary md block**, `aria-busy`; the account sheet (a vaul portal, outside the shell) gets `vb-night` | 1 |
| onboarding/OnbHeader.tsx:153 | Delete account | same row in #FF6B6B | **danger md block** | 1 |
| onboarding/OnbHeader.tsx:229 | Permanently delete / Deleting… | red gradient fill when the handle matches, red 18% when not; radius 14, h48, 16/700 | **danger md block** (disabled until it matches), `aria-busy` | 1 |
| onboarding/OnbHeader.tsx:165, 239 | Cancel, Keep my account | `secondaryLinkStyle` | **quiet md block** | 2 |
| onboarding/StepPeople.tsx:293 | Follow / Following ✓ (person rows) | Follow: coral fill pill minH 44, 13.5/700; Following: white 6% pill | **secondary sm**; done state **quiet sm** | 1 (2 states) |
| onboarding/StepPeople.tsx:309 | Share Vibe (empty and sparse boxes) | 28% white line pill minH 44 | **secondary md** | 1 (2 places) |
| messages/compose/CardSheet.tsx:270 | Post poll, Post sign-up, Share to … | coral gradient pill h50, 15.5/800, coral glow; scrim fill when disabled | **primary md block**, `aria-busy` | 1 (3 sheets) |
| messages/compose/CardSheet.tsx:195 | same, desktop dialog footer | coral gradient h40, minW 132, 14.5/800 | **primary md** (minWidth kept) | 1 |
| messages/compose/CardSheet.tsx:362 | Add option, Add slot | coral text + plus, 14/700, h44 | **quiet sm** (marginLeft −8 keeps the plus on the fields' edge) | 1 (2 sheets) |
| messages/club/ClubEmpty.tsx:83 | Post a welcome on the Board | coral gradient, radius 16, h52, left-aligned row with a coral numeral disc and a chevron | **primary md block**, still left-aligned; the "1" ring is now a currentColor line | 1 |
| messages/home/HomeEmpty.tsx:68 | Find clubs on campus (Link) | coral gradient pill h48, 15/800 | **primary md** | 1 |
| messages/home/HomeEmpty.tsx:75 | Start a club (Link) | underlined text h44, 14/600 | **quiet md** | 1 |
| messages/club/UpNext.tsx:79 | Add your first event (Link) | dashed rounded rect, radius 18, h56, scrim fill, plus in a 30 px disc, 14.5/700 | **secondary md block** (plus kept, its disc dropped) | 1 |
| messages/club/RoomThread.tsx:207 / messages/DeleteConfirm.tsx:123 | Cancel (remove and delete confirms) | scrim-filled pill h44, 14/700 | **secondary md** (flex 1) | 2 |
| messages/club/RoomThread.tsx:210 | Remove | coral gradient pill h44, 14/700 | **danger md** (flex 1), `aria-busy` | 1 |
| messages/DeleteConfirm.tsx:126 | Delete (every chat, phone and desktop) | `--danger-ink` filled pill h44, 14/700 | **danger md** (flex 1), `aria-busy` | 1 |
| messages/club/RoomThread.tsx:373, BoardView.tsx:259, FollowerBoard.tsx:102 | Earlier messages | transparent text h44, 13/600, secondary ink | **quiet sm** | 3 |
| messages/club/RoomComposer.tsx:488 | Join / Request / Accept (follower tile) | coral gradient pill minH 44, 13.5/700 | **secondary sm** (a Join in a card row) | 1 |
| messages/club/RoomComposer.tsx:480 | the tile's link action (Link) | surface pill, field line | **secondary sm** | 1 |
| messages/club/EventAbout.tsx:165 | RSVP / Going / Interested | 44 px hit box around a 34 px pill; hairline, or coral line + coral tint when Going | RSVP **secondary sm**; Going / Interested (done) **quiet sm**, the coral check disc and the muted dot kept as marks | 1 |
| messages/cards/EventCardView.tsx:142 | Going, Interested (aria-pressed pair in the card) | h44 pills, scrim line; pressed: coral tint fill + coral line | **secondary sm block**; pressed is said by the CoralDisc mark only | 1 (2 buttons) |
| messages/cards/EventCardView.tsx:178 | Open event chat › | coral text 13/700 + chevron | **quiet sm** | 1 |
| messages/cards/SignupCardView.tsx:104 | Take a spot (first open slot) | coral gradient 32 px pill in a 44 hit box, 13/800 | **primary sm**, `aria-busy`, spinner in currentColor | 1 component |
| (same) | Take a spot (other slots) | scrim fill + 16% line, 32 px, 13/700 | **secondary sm** | |
| (same) | Leave | same outlined pill | **danger sm** | |
| messages/home/MonthBody.tsx:275 | Today | 44 hit box around a 30 px chip-line pill, 13/700 | **secondary sm** | 1 |
| messages/home/MonthBody.tsx:325, YourWeek.tsx:342 | Find events › (Link) | coral text 13.5/700 + chevron, h44 | **quiet sm** | 2 |
| messages/ThreadList.tsx:293 | Find people (Link) | charcoal fill pill 13/700 | **primary md** | 1 |
| messages/ComposeOverlay.tsx:144 | Cancel (header) | text 14/600 DM Sans | **quiet sm** | 1 |
| messages/PinnedSheet.tsx:253, 258 | Show all (coral text), Unpin | text 13/700, minH 44 | **quiet sm** | 2 |
| messages/ConversationView.tsx:1214 | Accept (message request) | coral fill h40, 14/700 | **primary md** (flex 1), `aria-busy` | 1 |
| messages/ConversationView.tsx:1224 | Decline | 14% scrim line h40 | **secondary md** (flex 1), `aria-busy` | 1 |
| messages/ConversationView.tsx:1236 | Block or report | underlined text 13/600, ink-2 | **quiet sm** | 1 |
| messages/GroupSettingsView.tsx:354 | Save (group name) | coral fill pill 13/700 | **primary md** (beside the 44 px field), `aria-busy` | 1 |
| messages/GroupSettingsView.tsx:449 | + Add (Members header) | --tag-ink text 12.5/800 | **quiet sm** | 1 |
| CampusConfirmBanner.tsx:161, 175 | Yes, Pick campus | charcoal fill pill minH 44, 13/700 | **primary sm** (in the card) | 2 |
| CampusConfirmBanner.tsx:170 | Change (Link) | white .78 pill + 16% line (Light-only colours) | **secondary sm** | 1 |
| CampusConfirmBanner.tsx:179 | Not now | transparent text, ink-2, 13/700 | **quiet sm** | 1 |
| MutualsSheet.tsx:253 | Show more / Loading… | white .7 pill, 12% line, 13/700 | **secondary sm**, `aria-busy`; the always-cream sheet gets `vb-light` | 1 |
| OttoDeskParts.tsx:125 | You · N waiting | `.odm-as-you-wait`: text 13/600, ink-2 | **quiet sm** (its CSS cut to `flex:none`) | 1 |
| OttoDeskParts.tsx:150, 199 | Done (reminder row), Try again / Trying… | Otto kit `dk-btn`: 44 px pill, 1 px otto line, 14/600 | **secondary sm** (`odm-row-btn` / `odm-retry` kept for their margin and alignment; `dk-btn` dropped) | 2 |
| OttoDeskPanes.tsx:170 | Clear all | Otto kit `dk-clear-all`: text 13/600, underline on hover | **quiet sm**, `marginLeft: auto` inline in place of the kit's foot rule | 1 |
| EditPostSheet.tsx:287 / PostComposerMobile.tsx:470 | Cancel / Close (sheet headers) | text 15/600, minH 44 | **quiet sm** | 2 |
| EditPostSheet.tsx:306 | Save / Saving… | tag-ink coral TEXT 15/800 | **primary sm** (the sheet's key); the always-cream sheet gets `vb-light` | 1 |
| PostComposerMobile.tsx:492 | Post / Posting… | coral pill + coral glow 13/700, grey when empty | **primary sm**, `aria-busy`; the always-cream composer gets `vb-light` | 1 |
| PostComposerMobile.tsx:537 | Photo / Video | coral-wash gradient pill, coral line, tag-ink words + icon | **secondary sm** (icon kept) | 1 |
| PostViewerMobile.tsx:1337 | Post (comment) | coral pill 13/700, grey when empty | **primary sm**, `aria-busy` | 1 |
| SharePostSheet.tsx:500 | Send to N chats / Pick a chat / Sending… | coral pill 13.5/800, grey when empty | **primary md**, `aria-busy` | 1 |
| MapMobile.tsx:456 | Go to Settings → (Link on the map) | blue-tint pill, blue line, white 12/800 | **secondary md** + `vb-night` (the map is dark in both looks) | 1 |
| ResumeViewerMobile.tsx:468 | Edit bars / Done (aria-pressed) | white 6% pill / coral fill when Done, 12/700 | Edit bars **secondary sm**, Done **primary sm**; the viewer gets `vb-night` | 1 |
| ResumeViewerMobile.tsx:503 | Open (a) | white 6% pill 12/700 | **secondary sm** | 1 |
| ResumeViewerMobile.tsx:538 | Open my original (a) | white underlined text 12/700 | **quiet sm** | 1 |
| ProfileMobile.tsx:1691, 1800, 1810 | Change cover / Uploading…, Layout, Cancel (cover, edit mode) | dark glass pill rgba(0,0,0,.42–.55) + blur, white line, 12/700 | **secondary sm** + `vb-night`, dark glass KEPT (`PHOTO_GLASS`, see 4) | 3 |
| ProfileMobile.tsx:1820 | Save / Saving… (cover) | coral pill + coral glow 12/700 | **primary sm** + `vb-night` (a solid cream pill), `aria-busy` | 1 |
| ProfileMobile.tsx:6041 | Follow, Follow back (header) | charcoal fill (Follow back: coral fill), radius 14, 11px 16px, 14/700, shadow, full width | **primary md block** (the header's one action) | 1 component |
| (same) | Following ✓ (done) | paper-70 fill, 18% line | **secondary md block** | |
| ProfileMobile.tsx:6020, 6027 | Message (Link) / Connected ✓ · Unfollow | charcoal fill as above / muted text 12.5/600 | **primary md block** / **quiet sm block**, `aria-busy` | 2 |
| ProfileMobile.tsx:3080 | Sign in to see all of their posts (Link) | tag-ink text 13/700 | **quiet md** | 1 |
| ProfileMobile.tsx:4501 | EditPill: Edit, Upload, Uploading…, Max 3 | paper-70 pill, 12% line, 11.5/700 | **secondary sm** | 1 component, 3 places |
| ProfileMobile.tsx:4696, 5034 | + Add role, + Add item | dashed rounded rect, radius 12–14, paper-40, 14/700 | **secondary md block** | 2 |
| ProfileMobile.tsx:4841 | Remove (role) | red-tint pill, #B83A1A, 11/700 | **danger sm** | 1 |
| ProfileMobile.tsx:5129 | Save / Saving… (Arrange sheet) | --coral fill h48, radius 14, 15/800, coral focus ring | **primary md block**, `aria-busy` | 1 |
| ProfileMobile.tsx:5138 | Back to the default order | text 13/700, ink-2, h44 | **quiet md block** | 1 |
| ProfileMobile.tsx:5422 | Cancel (editor sheet header) | white .7 pill, 10% line, 13/600 | **secondary sm**; the header gets `vb-light` (cream glass in Night too); the spacer for no-Save widened 66 → 76 | 1 |
| ProfileMobile.tsx:5441 | Save / Saving… (editor sheet header) | coral pill 13/800 | **primary sm**, `aria-busy` | 1 |
| ProfileMobile.tsx:5926 | Empty tab CTA (Link) | coral pill 12/700 | **primary md** | 1 |
| ProfileMobile.tsx:6160, 6170 | Unblock {name}, ← Back (Link) | charcoal fill pill 13/700 | **primary md** (one shows at a time), `aria-busy` | 2 |
| ProfileMobile.tsx:6496, 6499 | Cancel, Submit report / Sending… | scrim line pill / #C0392B red fill, 13/700 | **secondary md** / **danger md**, `aria-busy` | 2 |
| CampusMobile.tsx:4525, ProfileMobile.tsx:2851 | New post FAB (icon-only) | coral gradient, coral glow | kept as is, recoloured to the key's ink (`rgb(var(--btn-ink-rgb))`, words `--btn-page-rgb`), neutral shadow | 2 |
| ProfileMobile.tsx:1912 | Change profile photo (camera, icon-only) | coral disc + coral glow | same recolour to the key's ink | 1 |

Also removed, now unused: onb-theme `primaryCtaStyle` and `secondaryLinkStyle`; ProfileMobile `floatingActionTextStyle`,
`floatingActionSaveStyle`, `sheetGhostButtonStyle`, `sheetDangerButtonStyle`; EditPostSheet `topButtonStyle`;
CampusConfirmBanner `buttonBase` and friends; StepPeople `pillBase` and its three styles; PinnedSheet `wordButtonStyle`;
the `night` prop of CardSheet's `AddButton` (its two callers, NewPollSheet and NewSignupSheet, updated).
PostAudienceSheet (always cream) gets `vb-light` on its sheet, ready for the lead's UserRow buttons.

## 2. Left alone on purpose

- **Icon-only:** every ×, back, ⋯, search, pencil, settings, compose and recenter circle; the "+" tray and the send discs (RoomComposer, ConversationView, BoardPost reply, ReminderBar); attach; reorder ↑/↓; eye toggles; drag handles.
- **Tabs and segmented controls:** Campus, Profile, Messages filters (TabPill), Otto desk strip, OttoMobileLegacy tabs, the map sheet's tabs.
- **Chips and toggles:** RoomChips, FeedTagChip, caption #tags, Here-for toggles, "N you both follow" (a count chip), the "Acting as" chip, CardSheet's Switch, the follower tile's status span (Requested…).
- **Rows and menu items:** ClubRow, PersonRow, FollowedBoardsRow, ThreadRow, CardTray rows, share and audience rows, search result rows, SheetRow (incl. Cancel, Leave group, Remove from group), every action-sheet and ⋯ menu item, BoardStrip, BoardPost's replies toggle, StepProfile's "Add more about you" disclosure, doc rows, saved tiles.
- **Choice rows:** RSVP sheet options, poll options, report reasons, campus radio cards, share-event radios.
- **Reactions and engagement:** like, comment, repost, save; reaction chips; the emoji picker.
- **Calendar:** day cells, month chevrons, the week title opener, the day strip.
- **Avatars and photos:** logo upload, avatar links, post-card overlay buttons, map bubbles.
- **Links in a sentence:** mentions and tags in captions, the campus-unavailable link, Review Terms →, the support email.
- **Kept as a link:** StepCampus "Purdue student with an IU email? Verify your @purdue.edu instead" (a whole sentence) and its twin "I already have a code" (see 4).
- **Not mine:** StepClubs' and CampusMobile's org cards use `OrgJoinControl` (src/components/orgs); CampusMobile's event, Tonight and school cards come from components/campus and app/campus; MutualsSheet and PostAudienceSheet rows are NetworkMobile's `UserRow`.
- **YourWeek "This week"** (a 22 px chip with a back arrow, absolutely placed beside the week title in a 38 px header): left; a 36 px pill would crowd the title at 375 px.
- **ResumeViewerMobile "{n}% · Reset"**: floats over the white PDF pages, where the set's see-through line can't be read; it keeps its dark glass. Its "Saving…" span is a status, not a button.

## 3. CSS rules cut

- `src/app/globals.css`: **none.** No button rule there is used only by my files (`.vibe-press`, `.vibe-toggle` are shared).
- `src/components/mobile/otto-desk-mobile.css`: `.odm-as-you-wait` cut to `flex:none`; its `:focus-visible` and `:disabled` rules removed.
- ProfileMobile's inline `ARRANGE_CSS` stays: it still gives the icon buttons (eye, large ↑/↓) their focus ring.

## 4. Unsure, and my choice

1. **purdue-wait.test.ts pins "I already have a code".** `src/lib/onboarding/purdue-wait.test.ts:278` matches the exact markup `style={haveCodeStyle}`. That test is outside my area and my edit to it was refused, so the button stays a lavender link, the twin of the Purdue link above it. If you want it in the set: change the regex to `className=\{panelQuiet\}` and the button to `className={panelQuiet}` (the constant already exists in StepCampus.tsx).
2. **The set doesn't know `.vibe-night-island`.** That class turns the app's tokens dark on one element (club pages, Otto's planet, the onboarding Junk help), but `vibe-button.css` only flips to Night ink under `:root[data-theme="dark"]` and `.vb-night`. A set button inside an island in Light will draw a charcoal pill on a dark ground. Recommendation: add `.vibe-night-island` beside `.vb-night` in `vibe-button.css` and `public/html/_buttons.css`. Nothing of mine is hit (onboarding's shell has `vb-night`), but the club pages will be.
3. **Profile cover glass kept.** The guide says drop the background, but Change cover, Layout and Cancel sit on the student's own cover photo with no scrim; a bare cream line is unreadable on a bright photo. They keep `PHOTO_GLASS` (dark .42 + blur) under `vb-night`. Save is the solid key, so it needs none.
4. **Coral icon buttons.** The guide leaves icon-only buttons alone, but `vibe-button.test.ts` ("no button or button-like link paints itself coral") failed on the two New post FABs and the avatar camera. I recoloured those three to the key's ink and kept their shape. A fourth hit was a false positive: an apostrophe in a JSX comment threw off the test's tag reader; I reworded the comment. The send discs still turn coral when there is something to send (`ConversationView.tsx:1589`, `RoomComposer.tsx:379`); the test doesn't see them (the colour is a ternary). Recommendation: decide once for the whole app; ink would match the FABs.
5. **Sign-up "Leave" = danger.** The table says Leave is danger; here it means leaving a sign-up slot, which is mild. Kept danger sm.
6. **Event card Going / Interested** are an aria-pressed pair; I made both the line (sm, full cell width) and let the coral disc mark say which is pressed, instead of a coral fill.
7. **EventAbout's RSVP pill** done state (Going / Interested) is quiet sm with its mark, per the Follow → Following rule.
8. **Two keys on the campus step.** The Purdue panel's Send code and Verify are primary inside the panel while Continue is the footer's key. The panel says "finish here before you tap Continue", so I kept its own key; secondary is the other choice.
9. **Header actions are sm, not lg.** PostComposer's Post, EditPostSheet's and the profile editor's Save are primary sm in their nav bars; lg would not fit a header.
10. **"Earlier messages"** is quiet sm (a load-more at the top of a list); md read loud there.
11. **Small visual changes beyond the button:** ClubEmpty's "1" is now a currentColor ring (it was a dark disc with a coral numeral, which can't sit on the ink pill); UpNext's plus lost its 30 px disc; CampusConfirmBanner's Change no longer uses Light-only white glass in Night.
12. **Not checked on screen.** I ran no dev server (the lead takes the screenshots). Worth a look: the onboarding footer (lg, cream on charcoal), the profile cover in edit mode on a bright photo, the sign-up card rows at 375 px, the CampusConfirmBanner card.

## 5. The four checks

1. **`npx tsc --noEmit`:** exit 0, no errors anywhere in the project.
2. **`npx eslint`** on the 40 changed .ts/.tsx files: no new problems. The same 14 as before my changes (compared with HEAD through `--stdin`): ProfileMobile 6 `react-hooks/refs` errors, 1 `set-state-in-effect` error, 3 unused-var warnings, 1 `no-location-assign` warning; ComposeOverlay 1 `set-state-in-effect` error; PostViewerMobile and GroupSettingsView 1 unused-var warning each. PostAudienceSheet is clean.
3. **`node --test`** on the 50 test files in or about my area plus `vibe-button.test.ts`: 717 of 717 pass. (Before I started, one auth test in junk-help.test.ts failed; it passes now, not through me.)
4. **Coral grep** (`--coral`, `#FF5C35`, `rgba(255,92,53,…)`, gradients) in my area: no coral fill left on a text button or link. What remains: the two send discs (icon-only, coral when there is something to send; see 4.4), the coral camera badge span on the club-logo uploader (aria-hidden, not a button), badges and dots (TabPill counts, the new-Board dot, the tab bar dot, Admin tag), marks (CoralDisc, live dots, the Going check), selected states of choice rows and chips (RSVP options, report reasons, campus cards, share rows, ClubRow live chip, liked heart), focus outlines, blooms, bubbles, crop guides, the onboarding "otto" coral word, `v2-tokens.ts` (shared with desktop).
