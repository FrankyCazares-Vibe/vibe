# One set of buttons, and "Your people." (Dec 2, 2026)

Branch `claude/buttons-and-network`, from main `3f3a6b68` (PR 25), brought up to date with main on Dec 3 and shipped on Franky's yes the same day.
First draft; every choice below is Franky's to change.

## What changed

1. **One button set for the whole app**, taken from the landing's (PR 17): `src/components/ui/vibe-button.css`, with
   `vbButton()` / `<VibeButton>` in `vibe-button.tsx`. The static pages load a byte-for-byte copy,
   `public/html/_buttons.css`. Every call to action in the app, the static desktop pages and the sign-in screens now
   uses it, in place of a coral fill, a dozen radii, three fonts and five weights (the audit below).
2. **The Network page (`/network`)** is "Your people.": the headline in the app's voice, an orbit drawn from your real
   counts, word tabs, people as rows on hairlines with the shared buttons, and plain empty states. Desktop
   (`src/components/network/NetworkPageClient.tsx`, `UserCard.tsx`) and phone (`src/components/mobile/NetworkMobile.tsx`)
   share `src/components/network/network.css`.

## The set

| Variant | Looks like | Use it for |
|---|---|---|
| `primary` (the key) | an ink pill with page-coloured words: cream on Night, charcoal on Light | the one main action of a screen, sheet or card |
| `secondary` (the line) | 1 px of ink at half strength, ink words | the other choice beside a key; Follow in a list |
| `quiet` | words alone; a 2 px underline when you reach for them | Skip, Not now, Back, and the done states (Following ✓, Connected ✓) |
| `danger` | the line in the danger ink | leaving, removing, deleting, signing out everywhere |

Sizes: `sm` 36 px (its tap area stays 44), `md` 44 px (the default), `lg` 54 px (the single main action of a
full-screen step, as on the sign-in cards). `block` is full width; `wrap` lets a long label take two lines.

- **The voice:** soft Fraunces 800, in the label's own case. The landing sets its buttons in lowercase because its
  headlines are lowercase; the app's headlines are sentence case ("Welcome back."), so its buttons are too.
- **No coral on a button at rest**, as on the landing. Coral stays the dot, a word, a badge.
- **States:** hover only on fine pointers (a wash under the words; the line goes to full ink); press shrinks to 96%
  on the app's snappy spring (a fade only with reduced motion); focus is a 2 px ink ring 3 px out; disabled is 40%
  and `not-allowed`; `aria-busy` reads as working (70%) and wins over disabled; forced colours draw every edge.
- **Contrast, measured** (`vibe-button.test.ts`): the key's words 15.9:1 on Light and 17.5:1 on Night; danger words
  5.6:1 on cream and 7.2:1 on a Night card; the secondary's line 3.2:1 and 4.9:1 (WCAG 1.4.11 asks 3:1); the focus
  ring 15.9:1 and 17.5:1.
- **Kept honest by a test:** no `<button>` or `<Link>` in `src` may paint itself coral (landing excepted).

## Network: why it looked generated, and what it is now

| Before | Now |
|---|---|
| An eyebrow, "People in your orbit" (no full stop) and "people we think you should know" | "Your people." with the coral full stop, and one line saying what the tabs hold |
| Tabs as glass pills, the open one a coral gradient with a glow | Words on one hairline; the open tab in ink with a 2 px underline; counts beside them |
| Every person a blurred glass card that lifts on hover | Rows on hairlines; a faint wash on hover |
| A 360 px gradient slab on every row (invented when the person had no cover) | The person's own cover as a small tile, only when they set one; nothing invented |
| Five pastel avatar tints | One neutral avatar in the page's ink |
| Phone: four reason colours (purple, yellow, mint, blue) and an "Aceternity-style" glow between rows | One reason line in the ink, its icon a step lighter; no glow |
| Phone: light-only literals (`#FFD3C2`, `#1C1C1E`, cream at .86) that broke Night | Tokens only, so Night and Light come from the same rules |
| Empty states as glass cards, "Post a clip", "people Otto suggests" | A ring with only your dot, a sentence ending in a full stop, one key |

The orbit (`orbit-mark.tsx`) is the brand's "find your system", drawn from data: you are the coral dot; connections
are the nearest ring, then who you follow, then who follows you, at most 6, 10 and 14 dots. The open tab's ring is in
full ink. It is hidden from screen readers: the tabs say the same numbers in words.

## Otto's tour: one tour, five pages (Dec 3, 2026)

Franky asked where the profile and settings tours went. Since Oct 24 the first run had shown Campus only; the
profile part ran only from Settings > Replay tour, nothing started the Network part, and Settings had none. He then
chose to drop a Settings stop and add Messages and Otto instead. Now:

- **One order everywhere:** Campus, your profile, Network, Messages, Otto (`TOUR_ORDER`, `TOUR_PAGES`,
  `TOUR_SEEN_KEYS`, `TOUR_NEXT_LABEL` and `tourHandoff` in `src/lib/tour/campus-tour-steps.ts`), on the computer and
  the phone, from onboarding and from Settings > Replay tour (which clears every part and starts at Campus). Each
  part's last button names the next ("Next: your profile →", "Next: your people →", "Next: your messages →",
  "Next: Otto →"), Otto's ends on "Got it", and Skip ends the whole tour.
- **One hook per screen:** `useDesktopTourPart` (`src/lib/tour/use-desktop-tour.ts`) runs the Network, Messages and
  Otto parts on a computer; `useMobileTour` runs every part on a phone. Each waits for its targets, keeps the bubbles
  whose target is drawn, and hands straight on if a page draws none, so the tour never stalls.
- **Messages:** your inbox tabs (with where a first message from a stranger waits: Requests), then Your week.
  **Otto:** what needs you, what's coming up and new, then Stats and Settings (the phone names Desk, Saw, Stats,
  Settings in one bubble).
- **Still no asks** (the Oct 24 rule): the computer's profile part shows you, your clubs and your posts (the post
  box while there are none) instead of asking for a photo, a bio and a first post.
- **Settings:** no stop of its own (Franky, Dec 3). The phone's profile part names Settings with search and edit, and
  Otto's last bubble names Otto's own settings.
- **Checked:** walked end to end in a browser as a new IU student: at 1280, Campus 4, profile 3, Network 1,
  Messages 2, Otto 3; at 375, Campus 5, profile 3, Network 1, Messages 2, Otto 2. Both end on Otto with nothing
  pending and all five parts marked seen; Skip at the first bubble ends it. Tests pin the order, the labels, every
  target on its screen and every hand-on.

## Audit: every button variant found, and what it became

About 530 call-to-action sites in 176 files moved onto the set: sign-in and club links 50, clubs, profile and
settings 121, desktop, Campus and Otto about 160, phone screens 98, the static pages and their scripts about 103, and
Network. The full tables, file by file, are in `2026-12-02-buttons-and-network/audit-{clubs,desktop,mobile,static}.md`.
What was there, grouped by look:

| Found | Where, mostly | Became |
|---|---|---|
| Coral fill, dark words: radius 10, 12, 14 or 999; 26 to 56 px tall; DM Sans 600, 700 or 800 at 11 to 15.5 px; often a coral gradient, glow or lift on hover | sign-in submits, dialog Save/Create/Publish, Post, Send code, Retry, Subscribe, Join the waitlist, the landing's cookie "Got it", Otto's actions, check-in, onboarding Continue | `primary` (lg on full-screen steps, md in forms and dialogs, sm in a row or card) |
| Charcoal fill, white words | phone Follow, Find people, Yes, Accept, doc viewer Done | `primary`, or `secondary` sm where it repeated down a list |
| One-off fills: green Repost (`#1A8754`), pink Undo repost (`#E0245E`), gold-wash Follow back | the feed, people lists, the static profile | `primary` / `danger` / `primary` sm |
| Paper or scrim-filled soft pills and rects, 12 to 48 px | Cancel, Sign out, Change, Retry, Show more, Load more | `secondary` |
| Translucent white line on dark glass, with blur | the club page's Edit page / Share page / Return to Organizations, Otto rows, the cover panel | `secondary`, with `vb-night` where the surface is dark in both looks |
| Coral-tinted line and `--tag-ink` words | Approve, Invite, follower tiles' Join | `secondary` sm |
| Red fills and red tints (`#D93A24`, `#C0392B`, danger-ink fills, 18 to 22% washes) | Delete, Remove, Kick, Revoke, Block, Submit report, Leave | `danger` |
| Words in coral, tag-ink, ink-2 or underlined, 11 to 14 px | Skip, Not now, Replay tour, See all, Find events ›, Earlier messages, Report this club | `quiet` |
| The sign-in cards' own three: a 53 px coral 12 px-radius submit with glow, a 48 px paper secondary, and a 10 px uppercase "BACK" chip | every screen under `/auth`, `/c`, the 404, a shared post signed out | `primary` lg block, `secondary` lg block, `quiet` sm "Back" (the class names stay as layout hooks) |
| The static pages' classes: `.btn-coral.onb-cta`, `.btn-save-modal`, `.btn-cancel`, `.action-btn` states, `.cp-action`, `.card-add-btn`, `.dm-confirm-*`, `.sr-action`, `.vsa-btn`, `.vsp-cta` | desktop profile, messages, profile setup, the post viewer and the shared scripts | the same set from `/html/_buttons.css` |
| Network's follow button: coral gradient, gold wash, ghost, danger on hover | `UserCard`, the phone rows | Follow `secondary` sm, Follow back `primary` sm, Following ✓ / Connected ✓ `quiet` sm |

Left as they were, on purpose: icon-only buttons (close, the send arrow, which still turns coral when there is text
to send), tabs and segmented controls, chips, filters, toggles, menu rows, reactions, calendar cells, links inside a
sentence, the comment line's Reply / Edit / Delete, and the landing's own `.fys-cta` (the source of the look). The
club page's share square and "…" menu are icon buttons too, but they now share the pills' round shape and line.

## How it was checked

- **Tests:** `npm test` passes 4,921 of 4,921. Main passes 4,916; the 5 new ones are `vibe-button.test.ts`: the
  static copy is byte-for-byte, the class names, the contrast floors in both looks (measured from the CSS's own
  values), the states, and no `<button>` or `<Link>` in `src` painting itself coral.
- **Types:** `npx tsc --noEmit` is clean.
- **Lint:** eslint on the 175 changed script files finds 12 errors and 26 warnings, the same ones, file by file and rule
  by rule, that main has in those files (react-hooks refs and set-state-in-effect, Next's `window.location`); none
  is new.
- **Pictures:** 44 before-and-after pairs at 375 px (phone) and 1280 px (desktop), Night and Light: landing, log in,
  sign-up quick start, forgot password, the school-email step, terms, support, Campus, events, Network (and its
  Suggestions tab, a phone Connections list and an empty account), profile, settings, messages and a club page.
  Taken on a local copy of the app against a throwaway local database built from this repo's migrations, with test
  accounts only. Before is main `3f3a6b68`, after is this branch, same data. Not checked on a real phone, on
  production or with a screen reader.

## Open, and recommended

1. **The buttons' voice: settled.** Soft Fraunces 800, like the landing and the app's headlines (Franky, Dec 2,
   2026, after comparing both on four screens). The brand guide (vibe-marketing `brand/brand-guide.md`) still says
   DM Sans 600 to 700 for UI buttons: that line changes in the marketing folder. Should it ever change back, it is
   one switch: `--btn-font`, `--btn-weight` and `--btn-axes` in `vibe-button.css`.
2. **The coral send arrow** in chats is an icon button and was left coral when there is text to send.
   Recommendation: keep it; it is the one loud thing in a chat.
3. **Sign out** in Settings is the line (`secondary`), the everyday way out; Sign out of other devices and Delete
   account are `danger`. Recommendation: keep.
4. **Lists that repeat** (club requests, Otto rows, people) use the line for their "yes", so a long list never turns
   into a column of keys. Recommendation: keep.
5. **Follow-up:** the phone Network screen no longer reads the theme for its header or search, so `NetworkSwitch` can
   draw it on the server like Campus (its own note says how). Not done here: it changes how the route loads.
6. Before release: look at the branch on a real iPhone and Android phone, in both looks.
