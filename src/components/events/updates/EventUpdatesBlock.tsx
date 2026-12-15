"use client";

/**
 * What the club sent about an event, on the opened event under the RSVP keys
 * (Dec 14, 2026; SPEC.md part A): "Update from {Club}", the whole text, then
 * when it came. Newest first, plain text with its line breaks, no links.
 * Nothing is drawn when there are none, or for someone who may not read them
 * (the route answers them an empty list).
 *
 * `canRead` is the card's word that a read is worth sending: the viewer's
 * saved answer is Going, or they run the event. It is false while an RSVP is
 * on its way, so saying Going reads the list once the server has the answer,
 * and the earlier updates show up then. A notice for this event tapped while
 * it is open reads it again too (src/lib/navigation/open-again.ts).
 */
import { useCallback, useEffect, useId, useState } from "react";

import { useCampusNow } from "@/components/campus/tonight/use-campus-now";
import { FONT, palette, SERIF } from "@/components/mobile/messages/v2-tokens";
import { vbButton } from "@/components/ui/vibe-button";
import type { EventUpdate, EventUpdatesResponse } from "@/lib/events/event-updates";
import { failureRetryable } from "@/lib/feedback/failure-copy";
import { vibeRequest } from "@/lib/feedback/request";
import { eventAskedAgain, listenOpenAgain } from "@/lib/navigation/open-again";

import { readerWhen, UPDATE_COPY, updatesHeading } from "./update-copy";

export type EventUpdatesProps = { eventId: string; club: string; canRead: boolean };

export function EventUpdatesBlock({ night, eventId, club, canRead }: EventUpdatesProps & { night: boolean }) {
  const [updates, setUpdates] = useState<EventUpdate[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);

  useEffect(() => {
    if (!canRead) return;
    let gone = false;
    void vibeRequest<EventUpdatesResponse>(`/api/events/${encodeURIComponent(eventId)}/updates`, {
      cache: "no-store",
      quiet: true,
      failure: UPDATE_COPY.loadFailed,
    }).then((r) => {
      if (gone) return;
      // A refusal (signed out, gone) has nothing to show and nothing to try again.
      setFailed(!r.ok && r.status !== 401 && failureRetryable(r.status));
      // A failed re-read keeps what is on screen.
      if (r.ok) setUpdates(Array.isArray(r.data.updates) ? r.data.updates : []);
    });
    return () => {
      gone = true;
    };
  }, [eventId, canRead, tries]);
  // A notice for this event tapped while it is open (a second update): read again.
  useEffect(() => {
    if (!canRead) return;
    return listenOpenAgain((url) => {
      if (eventAskedAgain(url, window.location.href) === eventId.toLowerCase()) setTries((n) => n + 1);
    });
  }, [eventId, canRead]);
  const retry = useCallback(() => {
    setFailed(false);
    setTries((n) => n + 1);
  }, []);

  if (!canRead) return null;
  if (updates?.length) return <UpdatesList night={night} club={club} updates={updates} />;
  if (!failed) return null;
  return (
    <div role="status" style={{ flexShrink: 0, marginTop: 14, display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "0 12px", fontFamily: FONT, fontSize: 14, lineHeight: "20px", color: palette(night).secondary }}>
      <span>{UPDATE_COPY.loadFailed}</span>
      <button type="button" onClick={retry} className={vbButton({ variant: "quiet", size: "sm" })} style={{ marginRight: -8 }}>
        Try again
      </button>
    </div>
  );
}

/** The heading and the texts (its own piece so a test can draw it without a read). */
export function UpdatesList({ night, club, updates }: { night: boolean; club: string; updates: readonly EventUpdate[] }) {
  const t = palette(night);
  const headingId = useId();
  const now = useCampusNow(60_000);
  return (
    <section
      aria-labelledby={headingId}
      style={{
        flexShrink: 0,
        marginTop: 18,
        padding: "14px 14px 12px",
        borderRadius: 14,
        border: `1px solid ${t.fieldBorder}`,
        background: "rgba(var(--scrim-rgb),0.04)",
        color: t.ink,
        fontFamily: FONT,
      }}
    >
      <h3 id={headingId} style={{ margin: 0, fontFamily: SERIF, fontWeight: 800, fontSize: 17, fontVariationSettings: "'SOFT' 100", lineHeight: "22px", letterSpacing: 0, overflowWrap: "anywhere" }}>
        {updatesHeading(club, updates.length)}
      </h3>
      <ul style={{ listStyle: "none", margin: "8px 0 0", padding: 0, display: "flex", flexDirection: "column", gap: 12 }}>
        {updates.map((u, i) => (
          <li key={u.id} style={i === 0 ? undefined : { borderTop: `1px solid ${t.hairline}`, paddingTop: 12 }}>
            <p style={{ margin: 0, fontSize: 15, lineHeight: "21px", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{u.body}</p>
            {now ? <p style={{ margin: "4px 0 0", fontSize: 12.5, lineHeight: "17px", color: t.muted }}>{readerWhen(u.created_at, now)}</p> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
