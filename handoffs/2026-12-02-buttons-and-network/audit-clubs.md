# Button audit: clubs area (Dec 2, 2026)

Worktree `buttons-and-network`. Area: `app/orgs/**`, `app/settings`, `app/profile/**`, `app/admin/**`, `app/account/**`,
`app/waitlist/**`, `app/plus/**`, `app/messages/**`, `app/legal/**`, `app/support`, `app/get`, `app/onboarding/**`,
`app/global-error.tsx`, `components/{orgs,settings,profile,legal}/**`, their CSS, and the globals.css rules only they use.
Done in five parts (A1 club page shell + components/orgs, A2 club-page/, B setup + tools + members' link,
C1 settings + profile, C2 the rest); the part notes are in `audit/clubs-parts/`.

**121 button code sites migrated in 60 files** (plus globals.css). Two of those sites are shared components that draw
many buttons: `OrgControlButton` (every Follow / Join / Accept / Decline on the club page, its Membership box, the
Board and channels cards, the desktop campus cards, the phone Orgs rows and onboarding) and the admin desk's
`ActionButton` (49 uses). No button in the area paints coral at rest any more.

Night surfaces: the set doesn't know `.vibe-night-island` (the club page and its sheets, dialogs, arc and tray are
dark in both themes), so every element in the area carrying `vibe-night-island` now carries `vb-night` too. Also
`vb-night` on: the waitlist root (always Night), the cookie notice's night tone, the admin desk, OrgControlButton on dark
looks, and OrgInviteSheet's inline (dark glass) presentation.

## 1. Button styles found, and what they became

Line numbers are after the change. "DM" = DM Sans. Every migrated button lost `vibe-press`, its opacity-for-busy or
`busyStyle()` spread and any theme branch that only coloured it; every one with a request running carries `aria-busy`.

### Coral or ink fills (the old keys)

| Where | Label(s) | Was | Became | Sites |
|---|---|---|---|---|
| `components/legal/CookieNotice.tsx:170` (+ `cookie-notice.css`) | Got it | coral fill, on-coral words, pill, DM 700 13.5, 36 px (44 tap) | primary sm (`vb-night` on the night tone) | 1 |
| `club-page/OfficerActions.tsx:293` | + Post | coral fill + line, r12, DM 700 14.5, 44 px, half the row | primary md (the officer row's one key), `flex: 1` kept | 1 |
| `admin-actions.tsx:264, 269` (`.vibe-edit-cancel/-save`) | Cancel / Save, Saving… | scrim line r999 46 px / solid coral + coral shadow, 800 | secondary md / primary md | 2 |
| `admin-actions.tsx:553, 561, 737, 745` (image and post dialogs) | Cancel / Save, Uploading…, Publish, Publishing… | translucent line r10 DM 700 13 ~33 px / coral glass gradient | secondary md / primary md | 4 |
| `club-page/UpNextSteps.tsx:135` (Up next card) | Share, Start check-in, Show check-in, Post a thank-you | coral pill fill + line, DM 700 14, 44 px | primary sm (the card's one key) | 1 site, 4 labels |
| `setup/SetupScreen.tsx:117, 121`; `tools/MembersScreen.tsx:186`; `tools/FollowersScreen.tsx:563`; `MembersLinkPanel.tsx:138`; `tools/MemberSheets.tsx:129` (old `primaryButtonStyle`) | Open {club}, Add an officer, Invite followers, Make the members' link, Save title | coral fill, pill, DM 800 15, 48 px, full width | primary md block (Open {club} also `wrap`) | 6 |
| `table-card/PrintButton.tsx:20` | Print | the same coral pill, sharing a row | primary md, `flex: 1 1 0` kept | 1 |
| `settings/SettingsClient.tsx:725, 814` | Yes | coral fill, pill, DM 700 13, 44 px | primary md | 2 |
| `settings/SettingsClient.tsx:1154` | Save, Saving… (handle) | coral fill + shadow when it can save, grey when not, r10, DM 700 13, ~38 px | primary md, `flex: 0 0 auto` kept | 1 |
| `settings/PersonalEmail.tsx:359, 397, 719` | Send code, Add, Confirm | coral fill, r10, DM 800 13.5, 40 px | primary md (Send code / Add are secondary in the school check-in card, whose key is Confirm: new optional `secondary` prop) | 3 |
| `settings/PersonalEmail.tsx:269` | Keep it | the same coral rect | primary sm (the safe answer keeps the key) | 1 |
| `settings/NotificationsCard.tsx:196` (an `<a>`) | the store link | coral fill + glow, pill, DM 700 13, 44 px | primary md | 1 |
| `app/plus/PlusActions.tsx:236` | Subscribe monthly / yearly, Opening checkout… | coral fill + line, pill, DM 700 14.5, 44 px, full width | primary md block (one per plan card) | 1 site, 2 cards |
| `waitlist/waitlist-form.tsx:244` (`.vln-btn`) | Join the waitlist, Joining… | landing coral pill, 48 px, full width on a phone | primary **lg** (single main action of a full-screen form), `vwl-submit` keeps the phone-full / desktop-auto width | 1 |
| `waitlist/confirm/confirm-client.tsx:159, 164, 169` (`.vln-btn`) | Confirm my spot, Try again, the state's link (Join the waitlist, Create your account, Log in) | landing coral pill, 48 px | primary md (the link is secondary in the states where it was the ghost) | 3 |
| `app/admin/admin-shell.tsx:340` (`ActionButton tone="primary"`) | Search, Add someone, Add to the list, Make the link, the batch's send… | coral gradient tint + coral line, r10, DM 700 12, ~32 px | primary sm | (shared, see below) |

### Lines, translucent and soft-filled pills

| Where | Label(s) | Was | Became | Sites |
|---|---|---|---|---|
| `components/orgs/OrgJoinControl.tsx:449` `OrgControlButton`, club page row and Membership box (`CLUB_PAGE_LOOK`) | Follow / Join / Request to join / Accept (the one way in); Following ✓, Member ✓, Requested, Decline, Cancel request | coral glass gradient r12 / white line r12, DM 700 13.5, 44 px | the one way in **primary md**; the rest **secondary md**; `vb-night` | 1 component |
| same, rows and cards (`DARK_ROW`: Board and channels cards, desktop campus cards, onboarding; `THEMED_ROW`: phone Orgs rows) | Follow, Join, Request, Accept, Decline / Following, Joined, Requested | coral glass or solid coral / white or scrim line / soft fill, r12 or r999, 44 px | filled and outline **secondary sm**; done states **quiet sm** (dark looks add `vb-night`) | same |
| `page.tsx:930, 934` (TopNav) | Return to Organizations, Sign in | translucent white fill + line, blur, r999, DM 600 13, ~33 px | secondary sm | 2 |
| `club-page/OfficerActions.tsx:149, 247, 321` | Edit page, Share page, Club tools | dark glass fill + line, r12, DM 700 14.5, 44 px | secondary md, `flex: 1` kept | 3 |
| `club-page/LookSection.tsx:225, 235` (`.vibe-look-pill`) | Change photo, Change cover | scrim fill + line, pill, 700 14, 44 px | secondary sm | 2 |
| `club-page/UpNextSteps.tsx:135` | Edit, Who came, See who came | transparent, scrim .28 line, pill, 44 px | secondary sm | same site, 3 labels |
| `club-page/ClubToolsLauncherParts.tsx:229` (`ArcPageLink`, every arc card's foot) | Open Join requests, Open Club settings, All Club tools… | `.vibe-arc-ghost` pill, full width, 44 px | secondary md block | 1 site, 7 cards |
| `club-page/ClubToolsLauncherRequests.tsx:149`, `ClubToolsTrayParts.tsx:261`; `tools/RequestsScreen.tsx:140` | Approve (per request row) | `.vibe-arc-primary` coral fill (arc, tray) / `--tag-ink` line and words (screen), 44 px | **secondary sm** everywhere (see 4) | 3 |
| `club-page/ClubToolsLauncherRequests.tsx:163`, `ClubToolsTrayParts.tsx:274`; `tools/RequestsScreen.tsx:151` | Decline / Deny (per request row) | `.vibe-arc-ghost` white line / hairline line, 44 px | **quiet sm** everywhere (see 4) | 3 |
| `club-page/ClubToolsLauncherFollowers.tsx:371`; `tools/FollowersScreen.tsx:521`; `OrgInviteSheet.tsx:714` | Invite, Invite to join, Approve request; status Invited ✓, Declined, Not eligible, Denied | `--tag-ink` line and words / line pill / solid coral r999 40 px; status soft scrim fill | secondary sm; the status (a disabled button) quiet sm at full strength | 3 |
| `ChannelsSection.tsx:166, 517`; `OrgEventsSection.tsx:96`; `OrgPastEvents.tsx:107`; `admin-actions.tsx:1258` | + Join all public, Read the Board, + Create event, Who came, Add (link) | coral gradients with shadow, r999 or r12, DM 800 11.5–12, 26–44 px | secondary sm (the club page keeps one key) | 5 |
| `admin-actions.tsx:539, 723` (`<label>` file pickers) | Pick a file, Pick image, Change file | old ghost `buttonStyle` | secondary md | 2 |
| `setup/SetupList.tsx:102, 109, 117`; `setup/StepPanels.tsx:196, 319, 340` (old `pillStyle`) | Add, Choose, Share, Show, Close; Save (who can join), Make officer, Invite by name | scrim .18 line, transparent, pill, DM 700 14, 44 px | secondary sm | 6 |
| `setup/StepPanels.tsx:85` | Save (one line about the club) | same, beside a 44 px input | secondary md | 1 |
| `MembersLinkPanel.tsx:213, 216, 249, 263`; `table-card/page.tsx:342`; `tools/FollowersScreen.tsx:595`; `OrgInviteSheet.tsx:750` | Copy, Share, Turn off / on, New link, Back to the club, Load more, Show more | line pill, 40–44 px | secondary md | 7 |
| `OrgInviteSheet.tsx:824, 834`; `settings/CheckinsCard.tsx:232, 246` | Keep, Revoke (opener), Keep, Remove (opener) | soft scrim fill or line, 32–40 px | secondary sm | 4 |
| `OrgMenu.tsx:277`; `settings/SettingsClient.tsx:729, 822, 1455` | Cancel, Change | hairline or scrim line, pill, 700 13–14, 44 px | secondary md | 4 |
| `ClubSwitcherSheet.tsx:151` | Try again | scrim line r999 700 13 44 px | secondary sm | 1 |
| `settings/SettingsClient.tsx:432` | Unblock | scrim fill + line, pill, 700 12, ~30 px | secondary sm | 1 |
| `settings/SettingsClient.tsx:1264` | Sign out, Signing out… | scrim fill + line, pill, 700 14, ~40 px | **secondary md** (see 4) | 1 |
| `profile/ClubsSection.tsx:460` | Show more, Loading… | 12 % line, pill, full width, 700 13, 44 px | secondary md block | 1 |
| `app/plus/PlusActions.tsx:257` | Manage subscription, Opening… | 1 px charcoal line, pill, 700 14.5, 44 px, full width | secondary md block | 1 |
| `waitlist/confirm/confirm-client.tsx:169` (`.vln-btn-ghost` states) | Join the waitlist, Back to Vibe | landing ghost pill, white .16 line | secondary md | (same site as above) |
| `app/admin/admin-shell.tsx:340` (`ActionButton`, plain) | Refresh, Show, Blur, Suspend, Lift, Cancel, Select shown… | panel fill + white .1 line, r10, DM 700 12, ~32 px | secondary sm (`adm-btn` kept for the phone's full-width rule) | 1 component, 49 uses in all tones |

### Words only

| Where | Label(s) | Was | Became | Sites |
|---|---|---|---|---|
| `settings/SettingsClient.tsx:204` | Replay tour → | coral fill + glow, pill, DM 700 13, 0.08em tracking, ~38 px | quiet md (a text action; the arrow keeps the set's gap) | 1 |
| `club-page/MoreAboutUs.tsx:56, 72` | Report this club, More about us › | text, underlined or not, DM 600–700 13–13.5, 44 px | quiet sm | 2 |
| `OrgPostsList.tsx:235, 249` | Report post, Delete post | underlined text, grey / pink, 600 12 | quiet sm (both open a confirm) | 2 |
| `OrgInviteSheet.tsx:699, 709`; `club-page/ClubToolsLauncherFollowers.tsx:358`; `tools/FollowersScreen.tsx:513, 540, 576` | Deny, Undo, Remove (opener), Try again | underlined coral-ink or ink-2 text, 600–700 12.5–13 | quiet sm | 6 |
| `setup/StepPanels.tsx:354`; `setup/SetupScreen.tsx:142`; `tools/MemberSheets.tsx:134, 138` | Skip for now, Open the club page, Remove title, Cancel | underlined text, 13.5, 44 px | quiet sm / md | 4 |
| `settings/PersonalEmail.tsx:375, 598, 615, 724, 728` | Use a different address, Close, Not now, Send the code again, Later | muted underlined text, 700 12.5 | quiet sm (one `textAction` class) | 5 |
| `profile/profile-html-bridge.tsx:137, 140` | Sign in again, Back to feed / campus | plain links on their own lines | quiet md | 2 |
| `account/suspended/suspended-actions.tsx:461` | Keep my account | `.vibe-auth-link` text | quiet md | 1 |
| `waitlist/waitlist-done.tsx:43`; `waitlist/confirm/confirm-client.tsx:195, 202` | Wrong address? Start over, Keep my spot, Take me off the list | `button.vwl-quiet`: underlined cream .85 text, 14 px, 44 px | quiet md (`vwl-flush` keeps the lone ones lined up with the column) | 3 |
| `app/admin/waitlist-rows.tsx:188` | Hide (a revealed email) | coral text, 600, inline | quiet sm | 1 |

### Danger

| Where | Label(s) | Was | Became | Sites |
|---|---|---|---|---|
| `OrgMenu.tsx:287` | Leave, … | solid `--error-ink` fill | danger md | 1 |
| `OrgInviteSheet.tsx:816` | Revoke (confirming) | solid coral, 40 px | danger sm | 1 |
| `tools/SettingsScreen.tsx:425` (`DangerRow`) | Leave club, Delete club | `--error-ink` line and words, pill, 700 14, 44 px | danger sm | 1 site, 2 rows |
| `settings/SettingsClient.tsx:1382, 1443`; `account/suspended/suspended-actions.tsx:449` | Delete account…, Permanently delete, Deleting… | red 10 % fill + red line / red gradient fill, white words, red shadow | danger md (no red fill at rest) | 3 |
| `settings/SessionsCard.tsx:125` | Sign out of other devices | scrim fill + line, 0.55 when off | **danger md** (see 4) | 1 |
| `settings/PersonalEmail.tsx:278`; `settings/CheckinsCard.tsx:223` | Remove (confirming) | danger-ink line and words r10 40 px / scrim pill with error words | danger sm | 2 |
| `waitlist/confirm/confirm-client.tsx:192` | Yes, take me off | landing ghost pill | danger md (it deletes the answers) | 1 |
| `app/admin/admin-shell.tsx:340` (`ActionButton tone="danger"`) | Ban, Take down, Cancel the link, a report's remove… | red gradient tint + red line, r10, 700 12 | danger sm | (shared) |

## 2. Left alone on purpose

- **Icon-only and ×:** `.vibe-edit-close` and the dialogs' ✕; OrgInviteSheet, ClubSwitcherSheet, MoreAboutUs, ShareSheet, PlusSheet and arc ×; the officer row's compact Share square; SwitchChevron; OrgMenu's ⋯; the profile club rows' ⋯; the links editor's × Remove; the tools panel ×.
- **Toggles and switches:** the phone officer row's **Club tools** toggle (`aria-expanded`, coral pressed face); Notifications and Message requests switches; Club settings' Board followers switch.
- **Tabs, filters, segmented controls, radios, tiles:** `.vibe-club-tab`; admin-actions `ChoiceGroup`; Who can join radio cards; LookSection's background swatches; AppearanceCard theme tiles; the admin desk's section tabs and its status / filter pills (coral tint when on).
- **List rows, nav and menu items:** NavRow, MemberList and PickOfficerSheet rows, `SheetAction` / `ConfirmRows` (action-sheet rows, the red confirming row stays the sheet's), ShareSheet and PlusSheet rows, `.vibe-arc-row`, ToolsCard rows, AboutDetails rows, LookSection's phone rows, ClubSwitcherSheet and YourClubsMenu rows and toggle, ChannelsSection channel rows, FinishSetupLine, Settings' HelpLink rows, the profile club rows and options sheet, OrgMenu's menu items; ToolsHeader's ‹ back; the admin desk's "← Campus" pill and its Profile / Network / Settings links.
- **Arc navigation:** the arc's tool bubbles, planet hit area, the tray's tool cells.
- **Chips and status that is not a button:** role chips, Removed before, ClubFlair, the arc Followers card's status `<span>`, admin badges.
- **Avatar / photo:** the admin desk's blur-or-show logo tile.
- **Links inside a sentence:** every link in the legal pages, support, Plus (Sign in, Terms), the suspended page and its in-sentence Sign out / Delete account, the waitlist's "Create your account" / "Log in" / "Bring your club", PersonalEmail's Remove link, Settings' "Confirm it →", footers, the club header's chips.
- **No buttons at all:** `app/messages`, `app/onboarding`, `app/get`, `app/global-error.tsx` (Next's own error page), `app/legal/**`, `app/support`, `OrgInviteBanner`, `club-frame`, `ClubShell`, `linked-event`.
- `LoadFailed`'s retry (Settings' Retry, the arc's retry) is `components/feedback/LoadFailed.tsx`, outside this area.

## 3. globals.css (and area CSS) rules cut or removed

globals.css (Edit tool, exact replacements):
- Removed `.vibe-edit-cancel, .vibe-edit-save` (height, padding, radius, font), `.vibe-edit-cancel` (line, fill, colour), `.vibe-edit-save` (coral, shadow), `.vibe-edit-save:disabled`, `.vibe-edit-save:hover`, and `.vibe-edit-cancel` from the shared `:hover` (`.vibe-edit-close:hover` kept). Phone (max-width 720px): `.vibe-edit-cancel / -save` cut to `flex` only.
- Removed `.vibe-arc-primary:hover` (coral hover) and both `.vibe-look-pill` rules.
- `.vibe-edit-panel :focus-visible`, `.vibe-arc-card :focus-visible`, `.vibe-tools-panel :focus-visible` → `…:focus-visible:not(.vb-btn)`: the coral ring stays on rows, bubbles and ×, and the set's ink ring shows on its buttons (those rules came after the set and would have painted coral over it).
- Kept as layout only, unchanged: `.vibe-club-actions`, `.vibe-club-join`, `.vibe-club-row-tools`, `.vibe-club-switch`, `.vibe-club-edit-page`, `.vibe-arc-ghost:hover` (now the card's × only). Not touched: `.vibe-auth-*`, `.vibe-clubs-toggle`, `.vibe-club-tab`.

Area CSS:
- `components/legal/cookie-notice.css`: `.vibe-cookie-notice-btn` cut to `flex: none`; its `::after` tap area and its focus ring removed (the set's sm has both).
- `app/waitlist/waitlist.css`: removed `.vwl-form .vln-btn` (+ `:disabled`), `.vwl-actions .vln-btn`, `.vwl-actions .vln-btn-ghost`, `button.vwl-quiet`; added `.vwl-form .vwl-submit` (width only) and `.vwl-root .vwl-flush` (margin only); `.vwl-root :is(…button)` focus ring now skips `.vb-btn`.
- `components/orgs/club-tool-styles.ts`: deleted `primaryButtonStyle`, `pillStyle`, `textActionStyle` (`busyStyle` stays for rows and the switch).
- `components/orgs/OrgJoinControl.tsx`: the five per-surface CSS palettes became `ControlLook`s (a variant per tone, a size, night or not); the old `PILL` and CSS-palette shim are gone.

## 4. Unsure, and the choice made

- **Settings' sign-outs.** *Sign out* → **secondary**: it is how you leave and is undone by signing back in. Note: the route signs out globally (`/api/auth/logout`: auth-js scope "global", and the card says "End your session on every device"), so by the guide's "Sign out everywhere" row it could be danger; I kept it secondary because a red pill on the everyday exit would alarm. *Sign out of other devices* → **danger**: the deliberate "end every other session" action the guide names. *Delete account…* → **danger** (opens the confirm), *Permanently delete* → **danger**.
- **Request rows (Approve / Decline).** The arc's Join requests card shows up to four rows; a key per row breaks "one primary per card". Approve is **secondary sm** and Decline / Deny **quiet sm** on the arc card, the phone tray's Needs you strip and the Requests screen alike, so the yes stays louder than the no and the action reads the same everywhere. The guide's table lists Decline as secondary; two equal pills would lose that order.
- **Status labels as disabled buttons** ("Member ✓", "Requested", "Invited", "Denied", "Not eligible"): the guide makes them the done-state variant, but the set fades `:disabled` to 0.4, so they carry an inline `opacity: 1; cursor: default` (OrgJoinControl's `STATUS_STYLE`, OrgInviteSheet, FollowersScreen). **The set may want a `vb-btn--status` (or to fade `[aria-disabled]` only)** so nobody overrides it.
- **The club page keeps one key:** + Join all public, + Create event, Read the Board, the Board card's Follow, Up next's actions sit in their own cards or rows; the header row's key is + Post (officers) or the one way in (everyone else; the Follow pill is primary only when the Membership box has no way in).
- **Openers are not danger:** Report this club, Report post, Delete post, a follower's Remove, a check-in's first Remove, Revoke (opener), Take me off the list open a confirm whose own button is danger (or the sheet's red row).
- **Remove title** (an officer's title): quiet, not danger: it clears a field the owner can retype, beside Cancel.
- **Turn off / New link** (members' link): secondary (Turn on undoes it; New link asks first).
- **Plus:** both plan cards keep a primary Subscribe (one per card); making one secondary would nudge a price, which is a product call.
- **Sizes on Settings cards:** the cards are the page's form sections, so their own actions are md; actions inside a row of a card are sm.
- **Waitlist:** the form's submit is lg (single main action of a full-screen form); the confirm page's actions are md. Every former `.vln-btn` carries `data-keep-clear` so the cookie notice still steps aside for it (its keep-clear list names `.vln-btn`).
- **Admin desk:** every `ActionButton` is sm (row and card actions on a dense desk).
- **Phone officer row (open):** + Post is now a cream pill beside the Club tools toggle and the share square, which keep the old 12 px glass rectangles (toggle and icon-only are out of scope; the set's md pill needs ~180 px for the toggle's planet, label and chevron, half a 375 px row is ~143 px). Recommendation: round those two to 999 px, or give the set a compact md.
- `suspended-actions.tsx` is also rendered on `/auth/school-email` (the lead's page): its Permanently delete / Keep my account change shows there too.

## 5. Checks

1. `npx tsc --noEmit`: clean (0 errors, whole project).
2. `npx eslint` on the 58 changed .ts/.tsx files in the area: 0 errors, 4 warnings, all already on HEAD (`window.location.href` in suspended-actions.tsx ×2 and SettingsClient.tsx, `<img>` in OrgPostsList.tsx).
3. `npm test` (whole suite): 4921 tests, 4909 pass, 12 fail, none from this area: `vibe-button.test.ts` "no button… paints itself coral" lists only campus-home, LeftNav, CampusMobile and ProfileMobile (other areas); `static-share-refusals` ×5 and `static-profile-composer` ×6 test public/html pages being edited by the static-pages agent. The area's own tests all pass (club-tools-arc, club-tools-panel, look-section, up-next-steps, club-campus-bar, member-rules, join-copy, settings ×5, clubs-model, cookie-notice-room, cookie-notice, delete-by-email, join-first-policy…). Updated, same protection: `handle-row-layout.test.ts`, `personal-email-remove.test.ts`, one test title in `up-next-steps.test.ts`. The baseline before this work had 1 failure (`school-code-life`, auth).
4. Coral grep (`--coral`, `#FF5C35`, `#ff5c35`, `bg-[var(--coral)]`) in the area: what remains is no button: dots and badges (FinishSetupLine, ToolsCard, tools-ui waiting dot, tray and arc bubbles' "hot" count, planet badge, YourClubsMenu badge and dot, the wordmark's dot), logo fallback gradients (ClubHeader, LookSection, OrgPostsList), the planet's surface, the setup progress bar and done dot, the picked join choice's outline and radio accent, checkbox accents (OrgMenu, waitlist), switches' on track and focus ring (Notifications, Message requests, Board followers), theme tiles' rim and dot, the linked-event flash ring, the Up next step ring, LegalLayout's callout rule, the printed table card's art, the Plus banner's border, and the admin desk's `COLORS.accent` (badges, checkbox accent, usage bar; ActionButton no longer reads it).

## Needed outside this area

- **The set:** treat `.vibe-night-island` as `.vb-night` (one selector in vibe-button.css) so nobody has to pair them; and a status / done state that doesn't fade (see 4).
- `components/feedback/LoadFailed.tsx`: Settings' Retry and the arc's retry pills are still its own style.
- `components/mobile/onboarding/StepClubs.tsx`, `components/mobile/CampusMobile.tsx`, `app/campus/campus-home.tsx` render `OrgJoinControl`: their Follow / Join now come from the set through it (secondary sm / quiet sm; `vb-night` on onboarding and the desktop cards). Worth a look in the lead's screenshots.
