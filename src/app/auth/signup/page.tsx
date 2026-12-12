import type { Metadata } from "next";

import { CookieNotice } from "@/components/legal/CookieNotice";
import { OpenBeacon } from "@/components/tally/OpenBeacon";
import { sanitizeReturnTo } from "@/lib/auth/login-next";
import { isSignupOpen } from "@/lib/waitlist/signup-open";
import { parseSignupOverride } from "@/lib/waitlist/types";

import { QuickStart } from "./quick-start";

export const dynamic = "force-dynamic";

// The tab name, the search result and the link preview: the root layout's
// card takes its title and description from here.
export const metadata: Metadata = {
  title: "Create your account · Vibe",
  description: "Create your Vibe account with your school email.",
  // The invite email links here with the person's access code in the address.
  // One canonical address keeps that variant out of search results.
  alternates: { canonical: "/auth/signup" },
};

type Props = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function first(value: string | string[] | undefined): string | null {
  return (Array.isArray(value) ? value[0] : value) ?? null;
}

/**
 * Sign-up: the quick start (quick-start.tsx) for every way in. This only
 * reads what it needs on the server:
 *
 * - whether sign-up is open for everyone (the `signup_open` switch, or the
 *   dev-only `?signup=open|closed`). Closed, the quick start asks for an
 *   access code first and offers the waitlist to anyone without one, as the
 *   old form did. The server's start step is the real gate either way.
 * - `?access_code=` from the invite email's button, to fill the code. Never
 *   `?code=`: supabase-js would read that as a sign-in callback. Opening the
 *   link uses nothing up; the code is used only when an account is made, and
 *   by that account.
 * - `?next=` from the log-in page (a door QR or a shared event link): where
 *   to come back to after onboarding, if it passes sanitizeReturnTo. The
 *   quick start carries it on to /onboarding, its Log in links and the
 *   in-app browser's link to copy.
 *
 * `probe` (the dev override says closed) makes the server act closed too, so
 * the local browser pass sees the real refusals without flipping the shared
 * switch. The old form (signup-form.tsx) is kept, but no page draws it now.
 * signed-out view only if a later change brings it back; no page draws it.
 */
export default async function SignupPage({ searchParams }: Props) {
  const params = await searchParams;
  const override = parseSignupOverride(first(params.signup), process.env.NODE_ENV);
  const signupOpen = await isSignupOpen(override);

  const raw = first(params.access_code)?.trim() ?? "";

  return (
    <>
      <QuickStart
        open={signupOpen}
        initialAccessCode={raw.slice(0, 64)}
        probe={override === false}
        returnTo={sanitizeReturnTo(first(params.next))}
      />
      {/* Counts this open in Vibe's own day totals. Only `?src=` is read: the access code stays here. */}
      <OpenBeacon page="signup" />
      {/* The one-time cookie notice of the signed-out pages (a notice, nothing to accept). */}
      <CookieNotice />
    </>
  );
}
