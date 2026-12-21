# State (Dec 21, 2026)

- The spec is SPEC.md; the three code maps (map-*.md) cite origin/main 8ec8dceb.
- All four pieces are built and wired: Post again, friends going, attendance per member, club post views (with the
  phone feed now counting views). A finish run checked each piece against the spec; five adversarial reviewers
  (privacy, SQL, Post again, UI, policy truth) found 8 problems, 7 held up and are fixed: the copied-picture race,
  the friends line missing on list rows, the policy date, the policy naming the photo and handle, and the shared
  picture sentence.
- `npm test`: 6248 pass, 0 fail. `npx tsc --noEmit`: clean.
- The migration `20261216100000_friends_going_and_attendance.sql` is applied to the LOCAL stack only: pre-flight ok,
  post-check ok, a 70-step rolled-back behaviour probe, a second run stops at pre-flight. 18 mutant copies: the probe
  caught 15; the 3 missed behave the same as the real one. Pins: event_friends_going 8146c219cbc39abdadb379737a6caf9d,
  club_term_attendance 4d19c0acc539fe6686e4ea88d7dc0963. Nothing touched production.
- Two choices made against the task text, kept: search_path '' (house rule), officer = org_members owner/admin only
  (same as can_manage_event).
- The Privacy Policy is dated December 21, 2026. If production and the merge land on a later day, move line 3 of the
  policy, EFFECTIVE_DATE in src/app/legal/privacy/page.tsx and the pins in club-four-policy, interests-policy and
  names-and-marks-policy tests to that day.
- Not done: the 375px browser pass as a non-admin (needs a dev-server entry for this worktree in
  ~/vibe/.claude/launch.json). The production migration and the merge need Franky's yes.
