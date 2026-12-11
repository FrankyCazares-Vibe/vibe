"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { officerEmailRefused, selfRefusalLine } from "@/components/orgs/officer-email-ui";
import { clubLinkJoined, requestPushMomentAfterNavigation } from "@/components/push/push-ask-view";
import { vibeRequest } from "@/lib/feedback/request";
import { CONFIRM_BUTTON, confirmEmailHref, confirmToRunWords } from "@/lib/orgs/officer-school-email";

/**
 * The one button of a club link for someone signed in: "Make me the owner"
 * (setup) or "Join <club>" (members), and on /c/welcome a no under it ("Not
 * me" for setup, which gives the account's place on the link back; "Not
 * now" for members). POST /api/club-links/redeem; on success the page goes
 * where the answer says (the setup list, or the club), and a no to Campus
 * with the first-run tour.
 *
 * D8 (Franky, Dec 6, 2026; built Dec 10): running a club needs a confirmed
 * school email. A setup link's page reads it on the server and, for an
 * unconfirmed account, passes `confirmFirst`: the words show up front and
 * "Confirm my school email" takes the place of "Make me the owner" (the
 * emailed-code page, which comes back here when it's done). The route is
 * still the boundary: its refusal (403 `school_email_required`) swaps the
 * button the same way. A no ("Not me") stays: it needs no email.
 */
export function ClubLinkAction({
  code,
  label,
  declineLabel,
  confirmFirst,
}: {
  /** The link's code; none on /c/welcome (the link waiting for this account). */
  code: string | null;
  label: string;
  /** The no (/c/welcome only): sent as {decline: true}. None on the link page. */
  declineLabel?: string;
  /**
   * A setup link and an account whose school email isn't confirmed: the
   * confirm page, coming back to `next` (this page's own path), instead of
   * the button.
   */
  confirmFirst?: { next: string };
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<"go" | "decline" | null>(null);
  const [error, setError] = useState<string | null>(null);
  // D8: where the confirm button goes (this page as its `next`), or null.
  const [confirmHref, setConfirmHref] = useState<string | null>(() =>
    confirmFirst ? confirmEmailHref(confirmFirst.next) : null,
  );

  async function send(decline: boolean) {
    if (busy) return;
    setBusy(decline ? "decline" : "go");
    setError(null);
    // Only a yes clears the confirm prompt: a "Not me" in flight, or one that
    // fails (offline, a 429, a 500), keeps the words and the confirm button,
    // so an unconfirmed account never sees "Make me the owner" here.
    if (!decline) setConfirmHref(null);
    const r = await vibeRequest<{ next?: string; kind?: unknown; already?: unknown }>("/api/club-links/redeem", {
      method: "POST",
      json: { ...(code ? { code } : {}), ...(decline ? { decline: true } : {}) },
      failure: "Couldn't do that. Try again in a minute.",
      // Said here, under the button, not in a toast.
      quiet: true,
    });
    if (!r.ok) {
      setBusy(null);
      // The route's own sentence for a link or club refusal (it always sends
      // one); the general line for anything else (offline, a 500).
      if (officerEmailRefused(r.status, r.code)) {
        // Never the general "Verify your school email to post." line.
        setError(selfRefusalLine(r.error));
        setConfirmHref(confirmEmailHref(window.location.pathname + window.location.search));
        return;
      }
      setError(r.status >= 400 && r.status < 500 && r.error ? r.error : r.message);
      return;
    }
    // A no goes where onboarding would have sent them with no link waiting
    // (ONBOARDING_NEXT_PATH, the welcome page's own redirect), so the
    // first-run tour still starts; the tour runs once either way.
    // B5 (Dec 11): a new member through the link gets the notifications ask
    // on the club's page (this page goes at once, so it waits for the next).
    if (!decline && clubLinkJoined(r.data)) requestPushMomentAfterNavigation("join");
    router.push(decline ? "/campus?welcome=1" : (r.data.next ?? "/campus"));
    router.refresh();
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {error ? (
        <p role="alert" className="vibe-auth-error">
          {error}
        </p>
      ) : confirmHref ? (
        <p className="vibe-auth-sub" style={{ margin: 0 }}>
          {confirmToRunWords()}
        </p>
      ) : null}
      {confirmHref ? (
        <Link href={confirmHref} className="vb-btn vb-btn--primary vb-btn--lg vb-btn--block vibe-auth-submit">
          {CONFIRM_BUTTON}
        </Link>
      ) : (
        <button type="button" className="vb-btn vb-btn--primary vb-btn--lg vb-btn--block vibe-auth-submit" disabled={busy !== null} aria-busy={busy !== null} onClick={() => void send(false)}>
          {busy === "go" ? "One moment…" : label}
        </button>
      )}
      {declineLabel ? (
        <button
          type="button"
          className="vibe-auth-disclosure"
          disabled={busy !== null}
          onClick={() => void send(true)}
        >
          {declineLabel}
        </button>
      ) : null}
    </div>
  );
}
