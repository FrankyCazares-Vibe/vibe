"use client";

/**
 * Handing the club over, in Club settings (Dec 14, 2026; SPEC.md part B;
 * decided Oct 20). `HandoverRow` is the owner's: pick an officer, wait for
 * their answer, or call it off. `HandoverOffer` is the officer's who was
 * asked: the question, at the top of the screen. Both read through
 * use-handover.ts, so the phone's page and the computer's panel act the same.
 * Nothing changes until the officer says yes, and the database moves the
 * owner in one step; here an answer only redraws the row or reads the page
 * again.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type CSSProperties, type JSX, type RefObject } from "react";

import { LoadFailed } from "@/components/feedback/LoadFailed";
import { errorLineStyle, lineStyle, quietStyle } from "@/components/orgs/club-tool-styles";
import { officerEmailRefused, otherRefusalLine, selfRefusalLine } from "@/components/orgs/officer-email-ui";
import { vbButton } from "@/components/ui/vibe-button";
import { vibeRequest, type VibeFailure } from "@/lib/feedback/request";
import { toast } from "@/lib/feedback/toast";
import { markClubsYouRunStale } from "@/lib/orgs/club-switch";
import { CONFIRM_BUTTON, confirmEmailHref } from "@/lib/orgs/officer-school-email";

import { AskOfficerSheet, BecomeOwnerSheet } from "./HandoverSheets";
import {
  HANDOVER_COPY,
  handoverName,
  handoverRefusal,
  handoverText,
  offerFor,
  ownerStep,
  readHandover,
  waitingLine,
} from "./handover-view";
import { cardStyle } from "./tools-ui";
import type { MemberRow, ToolsClub } from "./types";
import { handoverUrl, type HandoverRead } from "./use-handover";

/**
 * Focus after a sheet: back to the button that opened it (vaul has no
 * trigger here, so it gives none back), or to `home` when that button went
 * with the answer (Pick an officer, once somebody is asked).
 */
function useFocusBack(open: boolean, opener: RefObject<HTMLElement | null>, home: RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!open) return;
    const from = opener.current;
    const stay = home.current;
    return () => {
      window.setTimeout(() => (from?.isConnected ? from : stay)?.focus({ preventScroll: true }), 0);
    };
  }, [open, opener, home]);
}

/** A refusal in a toast; one that means the screen is out of date reads the offer, and the page (a role, the club), again. */
function useRefused(reload: () => void): (r: VibeFailure) => "reload" | "keep" {
  const router = useRouter();
  return (r) => {
    const { line, then } = handoverRefusal(r.status, r.code, r.message);
    // A Sign in or See details refusal keeps its own line and button.
    toast({ message: r.action ? r.message : line, tone: "error", action: r.action });
    if (then === "reload") {
      reload();
      router.refresh();
    }
    return then;
  };
}

/**
 * The owner's row, first in the Owner group. Before the hand-over's table is
 * in place (`available: false`) it is the line it replaced: message Vibe.
 */
export function HandoverRow({
  club,
  read,
  onOpenOfficers,
}: {
  club: ToolsClub;
  read: HandoverRead;
  /** Officers and titles in the tools panel: opened in place, instead of going to its page. */
  onOpenOfficers?: () => void;
}): JSX.Element {
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [askLine, setAskLine] = useState<string | null>(null);
  const busyRef = useRef(false);
  const rowRef = useRef<HTMLLIElement | null>(null);
  const pickRef = useRef<HTMLButtonElement | null>(null);
  useFocusBack(picking, pickRef, rowRef);
  const refused = useRefused(read.reload);

  const offer = offerFor("owner", read.state);
  const step = ownerStep({
    state: read.state,
    failed: read.failure !== null,
    hidden: club.hidden,
    officers: read.officers ? read.officers.length : read.officersFailure ? "failed" : null,
  });

  /** True when the sheet goes back to its list, with the line to fix (their school email). */
  const ask = async (m: MemberRow): Promise<boolean> => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    setAskLine(null);
    const r = await vibeRequest<unknown>(handoverUrl(club.handle), {
      method: "POST",
      json: { user_id: m.user_id },
      quiet: true,
      failure: HANDOVER_COPY.askFailed,
    });
    busyRef.current = false;
    setBusy(false);
    if (r.ok) {
      const next = readHandover(r.data);
      if (next) read.setState(next);
      else read.reload();
      setPicking(false);
      return false;
    }
    if (officerEmailRefused(r.status, r.code)) {
      setAskLine(otherRefusalLine(r.error, m.handle));
      return true;
    }
    if (refused(r) === "reload") setPicking(false);
    return false;
  };

  const callOff = async () => {
    if (!offer || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    const r = await vibeRequest(handoverUrl(club.handle), {
      method: "DELETE",
      json: { offer_id: offer.id },
      quiet: true,
      failure: HANDOVER_COPY.callOffFailed,
    });
    busyRef.current = false;
    setBusy(false);
    if (!r.ok) return void refused(r);
    read.setState({ available: true, handover: null });
    toast({ message: HANDOVER_COPY.calledOff, tone: "info" });
    // The button goes with the offer: the row keeps a keyboard's place.
    rowRef.current?.focus({ preventScroll: true });
  };

  return (
    <li ref={rowRef} tabIndex={-1} style={rowStyle} aria-busy={step === "loading"}>
      {step === "loading" ? (
        <div aria-hidden style={{ minHeight: 92 }} />
      ) : step === "failed" && read.failure ? (
        <LoadFailed compact failure={read.failure} onRetry={read.reload} />
      ) : step === "help" ? (
        <MessageVibe />
      ) : step === "waiting" && offer ? (
        <>
          <p style={rowTitleStyle}>
            {handoverText(HANDOVER_COPY.waitingTitle, { name: handoverName(offer.person, "your officer") })}
          </p>
          <p style={rowBodyStyle}>{waitingLine(offer.expires_at)}</p>
          <button
            type="button"
            disabled={busy}
            aria-busy={busy}
            onClick={() => void callOff()}
            className={vbButton({ variant: "secondary", size: "sm" })}
            style={{ marginTop: 10 }}
          >
            {busy ? HANDOVER_COPY.working : HANDOVER_COPY.callOff}
          </button>
        </>
      ) : (
        <>
          <p style={rowTitleStyle}>{HANDOVER_COPY.title}</p>
          <p style={rowBodyStyle}>
            {step === "hidden" ? HANDOVER_COPY.hidden : step === "no_officers" ? HANDOVER_COPY.noOfficers : HANDOVER_COPY.body}
          </p>
          {step === "no_officers" ? <OfficersLink handle={club.handle} onOpen={onOpenOfficers} /> : null}
          {step === "pick" ? (
            <button
              ref={pickRef}
              type="button"
              aria-haspopup="dialog"
              onClick={() => {
                setAskLine(null);
                setPicking(true);
              }}
              className={vbButton({ variant: "secondary", size: "sm" })}
              style={{ marginTop: 10 }}
            >
              {HANDOVER_COPY.pick}
            </button>
          ) : null}
        </>
      )}
      {picking ? (
        <AskOfficerSheet
          club={club}
          officers={read.officers}
          failure={read.officersFailure}
          onRetry={read.reload}
          line={askLine}
          busy={busy}
          onAsk={ask}
          onClose={() => setPicking(false)}
        />
      ) : null}
    </li>
  );
}

/** The line from before the hand-over (Dec 9), for a server that can't do one yet. */
function MessageVibe(): JSX.Element {
  return (
    <>
      <p style={rowTitleStyle}>Leaving</p>
      <p style={rowBodyStyle}>
        Owners can&rsquo;t leave. To hand the club to someone else,{" "}
        <a
          href="mailto:help@connectvibe.app?subject=Hand%20over%20my%20club"
          style={{ color: "inherit", textDecoration: "underline", textUnderlineOffset: 3 }}
        >
          message Vibe
        </a>
        .
      </p>
    </>
  );
}

/** Where an officer is made: in place in the tools panel, its own page on a phone. */
function OfficersLink({ handle, onOpen }: { handle: string; onOpen?: () => void }): JSX.Element {
  const className = vbButton({ variant: "secondary", size: "sm" });
  if (onOpen) {
    return (
      <button type="button" onClick={onOpen} className={className} style={{ marginTop: 10 }}>
        {HANDOVER_COPY.officersLink}
      </button>
    );
  }
  return (
    <Link href={`/orgs/${encodeURIComponent(handle)}/tools/officers`} className={className} style={{ marginTop: 10 }}>
      {HANDOVER_COPY.officersLink}
    </Link>
  );
}

/**
 * "Take over Chess Club?", the first thing on Club settings for the officer
 * who was asked (the notice opens here); nothing for any other officer. A yes
 * asks once more, then the page is read again and the same screen is the
 * owner's. `homeRef`: what takes the focus when the card goes.
 */
export function HandoverOffer({
  club,
  read,
  homeRef,
}: {
  club: ToolsClub;
  read: HandoverRead;
  homeRef: RefObject<HTMLElement | null>;
}): JSX.Element | null {
  const router = useRouter();
  const titleId = useId();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState<"accept" | "decline" | null>(null);
  const [confirmLine, setConfirmLine] = useState<string | null>(null);
  const busyRef = useRef(false);
  const acceptRef = useRef<HTMLButtonElement | null>(null);
  useFocusBack(asking, acceptRef, homeRef);
  const refused = useRefused(read.reload);
  const offer = offerFor("admin", read.state);

  if (!offer) {
    // The notice leads here, so a read that failed says so instead of looking like no question at all.
    return read.failure && !read.state ? (
      <div style={{ marginBottom: 18 }}>
        <LoadFailed compact failure={read.failure} onRetry={read.reload} />
      </div>
    ) : null;
  }

  const answer = async (kind: "accept" | "decline") => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(kind);
    const url = handoverUrl(club.handle);
    const r = await vibeRequest(kind === "accept" ? `${url}/accept` : url, {
      method: kind === "accept" ? "POST" : "DELETE",
      json: { offer_id: offer.id },
      quiet: true,
      failure: kind === "accept" ? HANDOVER_COPY.acceptFailed : HANDOVER_COPY.declineFailed,
    });
    busyRef.current = false;
    setBusy(null);
    if (!r.ok) {
      if (kind === "accept" && officerEmailRefused(r.status, r.code)) {
        setAsking(false);
        setConfirmLine(selfRefusalLine(r.error));
        return;
      }
      if (refused(r) === "reload") setAsking(false);
      return;
    }
    setAsking(false);
    read.setState({ available: true, handover: null });
    if (kind === "accept") {
      toast({ message: handoverText(HANDOVER_COPY.accepted, { club: club.name }), tone: "info" });
      // The menus' clubs still say Officer, and so does this page's own role.
      markClubsYouRunStale();
      router.refresh();
    } else {
      homeRef.current?.focus({ preventScroll: true });
    }
  };

  const owner = handoverName(offer.person, "The owner");
  return (
    <section aria-labelledby={titleId} style={offerCardStyle}>
      <h2 id={titleId} style={offerTitleStyle}>
        {handoverText(HANDOVER_COPY.offerTitle, { club: club.name })}
      </h2>
      <p style={{ ...lineStyle, overflowWrap: "anywhere" }}>{handoverText(HANDOVER_COPY.offerBody, { owner })}</p>
      {confirmLine ? (
        <p role="alert" style={errorLineStyle}>
          {confirmLine}
        </p>
      ) : null}
      {/* Side by side where they fit; on a phone each takes its own full row. */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 4 }}>
        {confirmLine ? (
          // The code page comes back here, where the question still waits.
          <Link
            href={confirmEmailHref(`/orgs/${encodeURIComponent(club.handle)}/tools/settings`)}
            className={vbButton({ variant: "primary" })}
            style={answerStyle}
          >
            {CONFIRM_BUTTON}
          </Link>
        ) : (
          <button
            ref={acceptRef}
            type="button"
            disabled={busy !== null}
            aria-haspopup="dialog"
            onClick={() => setAsking(true)}
            className={vbButton({ variant: "primary" })}
            style={answerStyle}
          >
            {HANDOVER_COPY.accept}
          </button>
        )}
        <button
          type="button"
          disabled={busy !== null}
          aria-busy={busy === "decline"}
          onClick={() => void answer("decline")}
          className={vbButton({ variant: "secondary" })}
          style={answerStyle}
        >
          {busy === "decline" ? HANDOVER_COPY.working : HANDOVER_COPY.decline}
        </button>
      </div>
      {asking ? (
        <BecomeOwnerSheet
          clubName={club.name}
          busy={busy === "accept"}
          onConfirm={() => void answer("accept")}
          onClose={() => setAsking(false)}
        />
      ) : null}
    </section>
  );
}

// ── Styles (theme tokens only) ──────────────────────────────────────────────

const rowStyle: CSSProperties = { padding: "12px 14px", outline: "none" };

const rowTitleStyle: CSSProperties = {
  ...lineStyle,
  color: "var(--charcoal)",
  fontWeight: 600,
  fontSize: 15,
  overflowWrap: "anywhere",
};

const rowBodyStyle: CSSProperties = { ...quietStyle, marginTop: 2 };

const offerCardStyle: CSSProperties = {
  ...cardStyle,
  display: "flex",
  flexDirection: "column",
  gap: 10,
  margin: "0 0 18px",
  padding: "16px 14px",
};

const answerStyle: CSSProperties = { flex: "1 1 auto" };

const offerTitleStyle: CSSProperties = {
  margin: 0,
  fontFamily: "Fraunces, serif",
  fontSize: 20,
  fontWeight: 800,
  lineHeight: 1.2,
  letterSpacing: 0,
  color: "var(--charcoal)",
  overflowWrap: "anywhere",
};
