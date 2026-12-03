# Audit: static pages (`public/html/`), Dec 2, 2026

Worktree `claude/buttons-and-network`. About 103 button sites moved onto the set across 11 files
(profile.html 51, messages.html 12, onboarding.html 18, the shared scripts 22).
`_buttons.css` is linked in the `<head>` of all four pages, next to `_otto-planet.css`
(post-viewer.html had no `_*.css` link, so it sits after the font link).

Fonts: all four pages already load `Fraunces:ital,wght,SOFT@0,400..900,100;1,400,100` through the shared
font link (byte-identical to `GOOGLE_FONTS_HREF`), so nothing was added.
CSP: the static pages get the "static" flavour (`src/lib/security/csp.ts`): `style-src 'self' 'unsafe-inline'
https://fonts.googleapis.com`, so `/html/_buttons.css` is allowed. No `<meta http-equiv>` in any page.
`src/proxy.ts` treats `.css` as an asset (no redirect), as for `_otto-planet.css`.

## 1. Button styles found, and what they became

| Where | Label(s) | Was | Became | Sites |
|---|---|---|---|---|
| profile.html modals (gradient, skill, work, current, tag) `.btn-save-modal` | Apply, Add skill, Save role, Add it, Add tag | coral fill, 100px radius, DM Sans 700 13px, 11/24 pad | primary md | 5 |
| profile.html modals + create event `.btn-cancel` (two rules) | Cancel | cream fill, muted words, DM Sans 600/700 13px | secondary md | 6 |
| profile.html create event `.btn-save-event` | Save Event | coral fill, DM Sans 700 13px | primary md (+ aria-busy while saving) | 1 |
| profile.html header Follow `#vibeConnectBtn` (`.action-btn.primary` + `.state-*`) | Follow / Follow back / Following ✓ / Message | coral fill; gold wash + amber line; cream + line; charcoal fill (coral hover); DM Sans 700 14px, min-width 130 | Follow, Follow back: primary md; Following ✓, Message: secondary md (keeps min-width 130; aria-busy while following) | 1 (4 states) |
| profile.html nav `#viewerBtn` `.btn-nav.ghost` | View as visitor | 1px border pill, muted DM Sans 600 13px | secondary sm | 1 |
| profile.html loading/recovery `.empty-primary` (link), `.empty-secondary` | Sign in again / Try again | charcoal fill (coral hover) / paper + line, DM Sans 600 14px, 14/26 pad | primary md / secondary md | 2 |
| profile.html cover panel `.cover-panel-btn.upload/.gradient` | Upload photo / Choose gradient | paper fill / translucent white + white line, on a dark scrim | primary md / secondary md, `.vb-night` on `.cover-panel` | 2 |
| profile.html school-check row | Add a school email check (link) / Not now | underlined ink-2 text / muted text, DM Sans 600 13px, 32px | quiet sm both (first one steps back 8px to line up) | 2 |
| profile.html Otto hero `.op-review` | Open → | coral fill, DM Sans 600 12px, on #1C1C1E card | primary sm + `.vb-night` | 1 |
| profile.html `.card-add-btn` | + Add role, + Add skill, + Add | tag-ink text, DM Sans 600 12px (one with inline 11px / 3·10 pad) | quiet sm | 3 |
| profile.html composer | + Photo / Publish | inline 1px line pill DM Sans 600 12px / coral fill DM Sans 700 13px | secondary sm / primary sm (+ aria-busy) | 2 |
| profile.html resume row | Attach / Clear | coral fill / 1px line, DM Sans 700 12px | primary sm / secondary sm | 2 |
| profile.html doc viewer `.doc-nav-btn` | ← Prev, Next → / Done | cream fill / charcoal fill (coral hover), 700 12px | secondary sm / primary sm | 3 |
| profile.html doc viewer `.redaction-chip` | Clear all bars, View as others see it | cream pill + line, 700 11px | secondary sm | 2 |
| profile.html pinned post `.pin-unpin-btn` | Unpin | cream pill + line, 700 11px | secondary sm (JS shows it as inline-flex now) | 1 |
| profile.html `.preview-edit-pill .pep-cta` | Back to edit | coral fill on a #1C1C1E pill | primary sm, `.vb-night` on the pill | 1 |
| profile.html search rows `.sr-action` | Follow, Follow back, View, Open / Following ✓, Connected ✓ | coral-wash pill, coral hover, 700 11px, 3/10 pad | secondary sm / quiet sm (goes quiet after a follow; + aria-busy) | 1 template |
| profile.html search dropdown header | Clear (recent) | inline muted text 600 11px | quiet sm | 2 |
| profile.html calendar header `.cal-modal-add-btn` | + New Event | coral fill 700 13px | primary sm | 1 |
| profile.html calendar move offer `.cal-move-go/.cal-move-drop` | Move it/them / Discard (→ Discard for good) | coral fill / paper + line, error ink when armed, 700 12px | primary sm / secondary sm, turns danger sm when armed | 2 |
| profile.html calendar day `.cal-modal-add-more` | + Add another event / + Add an event | dashed full-width box / tag-ink text | secondary sm block / quiet sm | 1 template |
| profile.html post `.ppost-readmore` | Read more | tag-ink text 700 13px | quiet sm (steps back 8px) | 1 template |
| profile.html blocked view (inline styles) | Unblock {name} (button) / ← Back to campus (link) | charcoal fill pills 700 13px | primary md (+ aria-busy) | 2 |
| profile.html share modal | Copy / Send → Sent ✓ / Retry | coral gradient 12px radius (green when copied) / scrim pill → green gradient / paper pill | primary sm / secondary sm → quiet sm / secondary sm (+ aria-busy on Send) | 3 templates |
| profile.html connections modal | Follow, Follow back / Following ✓, Connected ✓ / Load more / Retry | coral gradient / gold wash / scrim pill / translucent pill | secondary sm / quiet sm / secondary sm / primary sm (+ aria-busy) | 3 templates |
| messages.html thread list `.t-new-btn` | New | coral pill + icon, 700 12px | primary sm | 1 |
| messages.html compose `.compose-cta` | Create group (· n) / Add to group | coral fill 700 13px | primary md | 1 |
| messages.html chat info members | + Add / Mute / Remove | 1px line pill 700 11px / muted text / error-ink text | secondary sm / quiet sm / danger sm | 3 templates |
| messages.html request bar `.btn-acc/.btn-dec/.req-more` | Accept / Decline / Block or report | charcoal fill (coral hover) / 1.5px line / underlined text | primary sm / secondary sm / quiet sm (+ aria-busy on the bar while waiting) | 3 |
| messages.html delete confirm `.dm-confirm-*` | Cancel / Delete | scrim fill / error-ink fill, 42px, 700 14px | secondary md / danger md (flex:1 kept) | 2 |
| messages.html thread-list empty/failed `.t-empty-cta` (links) | Find people → / Retry | charcoal fill, coral hover, 600 12.5px | secondary sm (New stays the column's one key) | 2 |
| onboarding.html step CTAs `.btn-coral.onb-cta` | Continue ×4, photo primary, Finish | coral fill + coral glow, DM Sans 600 13px, 13/28 pad | primary lg (`.vb-night` on `<main>`; aria-busy on the saving ones) | 6 |
| onboarding.html Purdue panel | Send code / Verify / Cancel | coral fill / coral fill / muted text | primary md / primary md / quiet sm (as StepCampus.tsx) | 3 |
| onboarding.html `.btn-skip-step` | photo secondary (Skip for now) / skip sheet secondary | muted text 500 13px | quiet md | 2 |
| onboarding.html skip sheet primary | Keep going / Save & skip | coral fill | primary md, `.vb-night` on the overlay (+ aria-busy on whichever saves) | 1 |
| onboarding.html header `.onb-skip` | Skip / Sign out | muted text 500 12px | quiet sm, `.vb-night` on the header (as OnbHeader.tsx) | 2 |
| onboarding.html `.btn-share` | Share | white 1px line pill 700 13px | secondary md | 2 |
| onboarding.html club and people rows `.pick-btn.filled/.outline/.quiet` | Follow, Join, Request, Accept…, Following | coral fill / white line / white wash, 700 13.5px, 44px | filled + outline → secondary sm, quiet → quiet sm (OrgJoinControl DARK_ROW) | 2 builders |
| _imageCropper.js | Cancel / Save | 1px line / coral fill + glow, 700 12px | secondary md / primary md (+ aria-busy) | 2 |
| _persistence.js toast action, load-failed button | Undo / Open / Sign in, Retry / mapped action | coral fill pills (inline cssText) | primary sm + `.vb-night` (toast); primary md or sm (compact) + `.vb-night` on the dark tone (as ToastHost.tsx / LoadFailed.tsx) | 2 builders |
| _sharePicker.js `.vsp-cta` | Pick a chat to send / Send / Send to n | coral fill 700 13px | primary md (+ aria-busy) | 1 |
| _safetyActions.js report sheet `.vsa-btn` | Cancel / Submit report | 1px line / #C0392B fill | secondary md / danger md (+ aria-busy) | 2 |
| _postViewer.js | composer Post, reply Post / comment edit Cancel, Save / post edit Cancel, Save / Show more / See Vibe+ (link) | charcoal fills, 1px lines, full-width line, coral link pill | primary sm / secondary sm + primary sm / secondary sm + primary sm / secondary sm block / primary sm (+ aria-busy on the saves and Posts) | 8 |
| _otto.js desk | verb (frame's key) / verb, Open, Done / Try again / Clear all | coral fill / 1px line pills 600 14px 44px / text | primary sm / secondary sm / secondary md / quiet sm (as DeskRow.tsx, OttoSidePanel.tsx) | 5 |
| _otto-tour.js | Next → / Got it, Skip tour | coral fill + glow, DM Sans 700 12px / muted text | primary sm / quiet sm, both `.vb-night` (the bubble is dark in both looks) | 2 |

## 2. Left alone, and why

- **Icon-only:** profile nav icons (calendar, messages, edit pencil incl. its coral "active" state, settings, share), the "⋯" more button, every ×/close (modals, share, connections, calendar, doc thumbs, redaction bars, post delete, recent-search ×, composer image ×, welcome banner), calendar ‹ ›, widget eye; messages `c-btn`, `req-view-back`, `snd-btn` (coral send arrow), `comp-attach-btn`, `cp-photo-edit` (coral camera badge), chip/staged/reply ×; mini messenger `vmm-send` (coral send arrow), tabs, new, open, back, ×; onboarding `onb-back`; post viewer close/more.
- **Chips, toggles, swatches:** `.tag-add` "+ Add tag" (sits in the tag chip row), `.here-chip`, `.skill-pill`, `.profile-mutual-pill` (a count chip), `.vibe-school-check` (the mark), `.ppost-pin` Pin/pinned toggle, `.widget-side-btn` "Dock to side →" (a layout toggle in the 28px edit strip beside the drag handle and eye), colour swatches, `pf-more` (disclosure), messages `cal-toggle`.
- **Tabs and filters:** content tabs, connections tabs, post filter, messages `t-tab`, compose tabs, Otto `otto-notif-filter`.
- **Rows and menus:** profile "⋯" menu items (Unfollow / Report / Mute / Block), `#edit-toolbar` Clear, calendar cells, `cal-modal-event-del` (× that arms to "Delete"), `doc-edit-cta` (a role=button banner card), `resume-chip` "Open viewer →" (a span in a clickable card); messages `cp-action` (Chat info list rows, Leave / Block / Delete included), `vsa-row` options, `dm-act-*` hover pill, reactions; post viewer `vpv-act` (like / comment / share / views / save) and `vpv-cact` (the comment's Like · Reply · Report · Edit · Delete meta row), `.vpv-menu` items; `vsa-row`, `vsp-row`.
- **Links:** profile nav Campus / Network (`btn-nav ghost` links), `cal-modal-load-fail` "Try again" (inside the sentence); onboarding `onb-text-btn` (the Purdue link and "I already have a code": kept as text links like the phone twin's `switchLinkStyle`, which purdue-wait.test.ts pins), `onb-junk-link`; mini messenger header "Open" (`vmm-hdr-link`) and "Start one" (in the sentence); Otto footer `op-link`, `op-name`; messages `vibe-pill` (Latest Vibe thumbnail).
- **Otto desk "Undo" (`op-toast-undo`)**: the toast is `var(--charcoal)` with `var(--cream)` words, so it is dark in Light and light in Night. The set has no class for an inverse surface (`.vb-night` / `.vb-light` are fixed), and the React twin's `dk-toast-undo` (DeskSection.tsx) is not migrated either. Left with its own focus ring.
- **Dead code, not touched** (no element or no caller; coral fills remain): profile.html `.connect-full`, `.edit-toggle(.active)`, the old `.mm-*` messenger block (`mm-new-msg-btn`, `mm-send`, `mm-view-profile`), `.ppost-pin-btn`; messages.html `.votd-*`; _otto.js legacy publish flow (`renderDraftsHTML` and `publishFlow` are never called): `otto-btn-primary/ghost`, `oab-yes/skip`, `opp-btn-*`, `opp-approve-all`, `opp-skip-all`.

## 3. globals.css

Nothing cut: no static page uses a selector from `src/app/globals.css`. Old button rules cut or removed in my own files instead:

- profile.html: `.btn-nav.dark` (dead, coral hover), `.action-btn.primary/.outline/.rec` + Night `.rec:hover` + `.following/.pending/.connected` (dead after the move), `.school-check-row-add/-later` look, `.card-add-btn`, `.resume-upload-btn`, `.resume-clear-btn`, `.doc-nav-btn(.primary)`, `.redaction-chip`, `.btn-cancel` ×2, `.btn-save-modal`, `.btn-save-event`, `.cover-panel-btn*`, `.pin-unpin-btn`, `body.viewer-mode #viewerBtn` tint, `.preview-edit-pill .pep-cta`, `.composer-publish`, `.ppost-readmore`, `.vibe-connect-btn.state-*`, `.prof-search-wrap .sr-action`, `.cal-modal-add-btn`, `.cal-move-go/-drop(.armed)`, `.cal-modal-add-more` (both looks), `.empty-primary/-secondary`, `.otto-profile-hero .op-review`, connections `.conn-action(.connect/.connect-back)`, `.conn-load-more`, share `.share-copy-btn(.copied)`, `.share-send-btn(.sent)`, `.share-retry`. Kept only layout (display toggles, margins, flex-shrink, min-width 130, order).
- messages.html: `.t-new-btn`, `.compose-cta`, `.cp-add-btn`, `.cp-mem-kick/-mute`, `.btn-acc/.btn-dec`, `.req-more` (now a margin), `.dm-confirm-row button` (now `flex:1`), `.dm-confirm-no/-yes`, `.t-empty-cta`; removed dead `.start-btn`, `.cal-modal-add-btn`, `.btn-cancel`, `.btn-save-event`.
- onboarding.html: `.onb-skip` (now justify-self), `.btn-coral` (+ disabled, confirm-card variants), `.btn-skip-step`, `.btn-share`, `.pick-btn(.filled/.outline/.quiet/.locked)` (layout rule for `.pick-actions.line` kept), `.purdue-panel` button rules (now `.vb-btn` align + quiet margin).
- Scripts: `.vc-btn*`, `.vsp-cta` (align only), `.vsa-btn*`, `.vpv-cedit-btn*`, `.vpv-creply-form button`, `.vpv-composer button`, `.vpv-aud-more` (margin only), `.vpv-aud-cta` (margin only), `.vpv-edit-btn*`, `#ottoPanel.op-desk .op-btn*` (flex only), `.op-draft.mini .op-btn`, `.op-saw-all`, `.otto-tour-next/-skip`.

## 4. Unsure, and the choice made

1. **Profile cursor.** profile.html draws its own cursor dot and every button there had `cursor:none`; the set asks for `pointer`. Added one page rule, `.vb-btn, .vb-btn:disabled, [aria-disabled], [aria-busy] { cursor:none }`; the page's touch rule (`!important`) still hands back the pointer on phones. messages / onboarding / post-viewer already force `cursor:none!important` on `*`.
2. **Two page rules out-rank the set** and were narrowed: `_otto.js` `#ottoPanel.op-desk a, button { font-family: DM Sans }` and its `:focus-visible` outline now skip `.vb-btn`; its reduced-motion `transition:none` no longer lists `.op-btn`.
3. **Follow back** was gold; now primary like Follow (the guide; UserCard.tsx does the same). **Message** (the header's done state once connected) is secondary.
4. **Discard** (calendar move offer) is secondary at rest and turns danger when it asks again, keeping its two-step.
5. **One key per surface:** messages' empty-state "Find people →" / "Retry" became secondary because "New" is the column's key; the share modal's Retry is secondary (Copy is the key); the connections modal's Retry is primary (the only action there). The post viewer's reply "Post" is primary sm like the composer's, so an open reply form shows two keys.
6. **School check row**: both words quiet sm, to stay a quiet row. Its React twin `src/components/marks/SchoolCheckRow.tsx` (`.vibe-school-check-row-*` in globals.css) is not migrated yet; the two should match.
7. **Otto desk**: the static key keeps `flex:1` (`.op-btn.primary`). React's `desk.css` has `.dk-draft-go .primary{flex:1}`, but DeskVerbButton no longer adds `.primary`, so the phone/React key may have stopped stretching. Worth one look.
8. **Onboarding** follows the React twin the other agent is migrating: lg key on each step (no block on desktop), quiet text, Purdue Send/Verify primary md, rows per OrgJoinControl DARK_ROW, Share secondary md. `.vb-night` sits on the header, `<main>` and the skip sheet, not on `<body>`, because the photo cropper this page loads is cream in Light.
9. **The set may be missing an "inverse" helper** for surfaces that flip against the theme (the Otto desk toast). Not added (not my file).
10. Rows get taller: search-row pills, the recent-search "Clear", the doc viewer and modal footers move from 28–36px to 36/44px.

Tests updated (kept what they protect):
- `src/lib/motion/spring-curve.test.ts`: the tour's Next now presses on the set's spring; the test asserts the tour uses the set and that `_buttons.css` has `--btn-spring` = SPRING_SNAPPY over 320ms and the reduced-motion guard, instead of the tour's own `--otto-tour-snappy`.
- `src/lib/messages/static-share-refusals.test.ts`: the fake Send button gains `classList.remove` and `setAttribute`; "Sent ✓" now expects `["vb-btn--quiet", "sent"]`, plus aria-busy cleared.
- `src/lib/posts/static-profile-composer.test.ts`: the fake Publish gains `setAttribute`; asserts aria-busy during the upload and cleared after.

## 5. Checks

1. `npx tsc --noEmit`: clean, 0 errors.
2. `npx eslint` on the 7 changed scripts and 3 tests: 0 errors, 27 warnings, all pre-existing (the same count per file at HEAD: unused `e` / `_` / `i`). The HTML pages are not linted by eslint; every inline `<script>` in the four pages and every changed script passes `node --check`, and each file's CSS braces stay balanced.
3. `node --test`: the 45 tests that read static files plus vibe-button.test.ts and spring-curve.test.ts: 615/615 pass. Full suite: 4921/4921 pass. (An earlier run had the src-only coral scanner failing on other agents' .tsx files; it passed on the last run.)
4. Coral on buttons left in my area: only icon-only buttons (`snd-btn`, `vmm-send`, the × on redaction bars, hover fills on post and doc-thumb ×, the active edit pencil) and dead code listed above. Badges, dots, tab underlines, cal cells and chips are the rest. Not checked in a browser: the lead's screenshots are the visual check.
