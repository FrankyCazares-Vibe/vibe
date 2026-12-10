"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { vibeRequest } from "@/lib/feedback/request";
import { ORG_COPY } from "@/lib/orgs/join-copy";

import { needsSchoolConfirm, schoolConfirmHref } from "./school-confirm-link";

/**
 * The one button of a club link for someone signed in: "Make me the owner"
 * (setup) or "Join <club>" (members), and on /c/welcome a no under it ("Not
 * me" for setup, which gives the account's place on the link back; "Not
 * now" for members). POST /api/club-links/redeem; on success the page goes
 * where the answer says (the setup list, or the club), and a no to Campus
 * with the first-run tour.
 *
 * D8 (Dec 10, 2026): a setup link answers 409 `school_email_unconfirmed`
 * while the account's school email isn't confirmed. The route's line shows,
 * and "Confirm your school email" takes the place of the button: the
 * emailed-code page, which comes back to this page when it's done.
 */
export function ClubLinkAction({
  code,
  label,
  declineLabel,
}: {
  /** The link's code; none on /c/welcome (the link waiting for this account). */
  code: string | null;
  label: string;
  /** The no (/c/welcome only): sent as {decline: true}. None on the link page. */
  declineLabel?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<"go" | "decline" | null>(null);
  const [error, setError] = useState<string | null>(null);
  // D8: where the confirm link goes (this page as its `next`), or null.
  const [confirmHref, setConfirmHref] = useState<string | null>(null);

  async function send(decline: boolean) {
    if (busy) return;
    setBusy(decline ? "decline" : "go");
    setError(null);
    setConfirmHref(null);
    const r = await vibeRequest<{ next?: string }>("/api/club-links/redeem", {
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
      setError(r.status >= 400 && r.status < 500 && r.error ? r.error : r.message);
      if (needsSchoolConfirm(r.status, r.code)) {
        setConfirmHref(schoolConfirmHref(window.location.pathname + window.location.search));
      }
      return;
    }
    // A no goes where onboarding would have sent them with no link waiting
    // (ONBOARDING_NEXT_PATH, the welcome page's own redirect), so the
    // first-run tour still starts; the tour runs once either way.
    router.push(decline ? "/campus?welcome=1" : (r.data.next ?? "/campus"));
    router.refresh();
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {error ? (
        <p role="alert" className="vibe-auth-error">
          {error}
        </p>
      ) : null}
      {confirmHref ? (
        <Link href={confirmHref} className="vb-btn vb-btn--primary vb-btn--lg vb-btn--block vibe-auth-submit">
          {ORG_COPY.confirmFirst.link}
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
