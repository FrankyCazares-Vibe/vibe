// The day the Community Guidelines, Child Safety, Support and Delete your
// account pages last changed. Each shows it at the top as "Effective …".
// It reads a placeholder until the release puts the real day here, in this one
// line. A production build stops on the placeholder, the same way the Privacy
// Policy's page.tsx stops on its own date, so a placeholder never goes live.
// src/lib/legal/join-first-policy.test.ts checks the four pages use it.
export const LEGAL_PAGES_DATE = "December 14, 2026";

const REAL_DAY =
  /^(?:January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}, \d{4}$/;

if (process.env.VERCEL_ENV === "production" && !REAL_DAY.test(LEGAL_PAGES_DATE)) {
  throw new Error(
    `[legal] LEGAL_PAGES_DATE is "${LEGAL_PAGES_DATE}", not a date. Set the real day in src/app/legal/pages-date.ts before a production build.`,
  );
}
