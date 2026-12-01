# Placeholders in docs and tests (Dec 1, 2026)

**Status:** in a PR, not merged. Franky ships it on their yes.

This only changes docs, code comments and test data. The app works exactly as before, and there's nothing to
migrate or switch on. Merging still starts a normal production deploy, because some of the files are in `src/`
and `public/`.

## What changed

- Handoffs use roles instead of names ("[IU mentor]", "a student"). Findings are written as general lessons.
- Tests and comments use made-up addresses and IDs. The tests still check capital letters, dots, plus tags,
  subdomains and similar addresses.
- Vercel links use `[team]`. To find the real link, open the project in Vercel.

## When you write a handoff, comment or test

This repo is public, so write everything for the public.

- **Leave out:** names, handles, email addresses, account or message IDs (whole or partial), IP addresses, exact
  account times, devices, and anything else that tells one person's story.
- **Share the lesson, not the case.** "A school code can be missing even when the account email arrives" is enough.
- **Be careful with small numbers.** A count of a few people can still identify someone. Say "some" or "most".
- **Use clear placeholders:** `student@iu.edu`, `someone@example.com`, `[a student]`, `<account id>` or
  `a11ce000-0000-4000-8000-000000000001`. Never copy a real ID into a test.
- Migration files can't be edited once they've been applied, so check their comments before you apply them.

## Checks

- `npm test`: 4,237 of 4,237 pass, the same number as `main`.
- `npm run typecheck` passes, and so does lint on all 27 changed code files.
- None of these files are in the open PRs (21 and 22).
