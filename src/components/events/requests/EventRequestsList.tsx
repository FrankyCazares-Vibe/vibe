"use client";

/**
 * One event's requests to go, the list itself (By request events, Dec 11,
 * 2026; design 4.3): no frame of its own, so the event's Requests sheet
 * (EventRequestsSheet) and Club tools › Requests (RequestsScreen) draw the
 * same rows. Waiting first, oldest first, each with Approve (the row's line
 * pill) and Decline (its quiet words), as on the join requests list. The
 * people not approved sit behind a quiet "Show not approved (N)": an
 * officer can still let them in, so their rows carry only Approve. With
 * nobody waiting, "Nobody's waiting." shows above that button (or alone,
 * when nobody was turned down either).
 *
 * Names only ever come from the officer-only route (use-event-requests.ts).
 */
import { useEffect, useId, useRef, useState, type CSSProperties } from "react";

import { LoadFailed } from "@/components/feedback/LoadFailed";
import { eyebrowStyle, lineStyle } from "@/components/orgs/club-tool-styles";
import { EmptyLine, ListSkeleton, PersonLine, cardStyle, rowItemStyle } from "@/components/orgs/tools/tools-ui";
import { vbButton } from "@/components/ui/vibe-button";
import { REQUEST_COPY } from "@/lib/events/request-copy";

import { requestPersonSub, useEventRequests, type EventRequestPerson, type RequestAnswer } from "./use-event-requests";

export function EventRequestsList({
  eventId,
  onWaiting,
  headingLevel = 3,
}: {
  eventId: string;
  /** Hears the Waiting count after every read and answer. */
  onWaiting?: (waiting: number) => void;
  /** The groups' heading level: 4 under an event's own heading (Club tools). */
  headingLevel?: 3 | 4;
}) {
  const H = headingLevel === 4 ? "h4" : "h3";
  const { lists, loadErr, busy, reload, answer } = useEventRequests(eventId, onWaiting);
  const [showDeclined, setShowDeclined] = useState(false);
  const declinedId = useId();
  // The "Show not approved" button goes away when pressed, so focus moves
  // to the new section's heading instead of falling out of the sheet.
  const declinedHeadingRef = useRef<HTMLHeadingElement>(null);
  const focusDeclinedRef = useRef(false);
  useEffect(() => {
    if (!showDeclined || !focusDeclinedRef.current) return;
    focusDeclinedRef.current = false;
    declinedHeadingRef.current?.focus();
  }, [showDeclined]);

  if (lists === null) {
    if (loadErr) return <LoadFailed failure={loadErr} onRetry={reload} />;
    return <ListSkeleton rows={3} />;
  }
  const { waiting, declined } = lists;
  if (waiting.length === 0 && declined.length === 0) return <EmptyLine>{REQUEST_COPY.empty}</EmptyLine>;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {waiting.length > 0 ? (
        <section>
          <H style={headingStyle}>{`${REQUEST_COPY.waiting} · ${waiting.length}`}</H>
          <RequestRows rows={waiting} busy={busy} answer={answer} canDecline />
        </section>
      ) : (
        // Everyone answered, some not approved: say so above the quiet button.
        <p style={{ ...lineStyle, padding: "4px 2px 0", color: "var(--ink-muted)" }}>{REQUEST_COPY.empty}</p>
      )}
      {declined.length > 0 ? (
        showDeclined ? (
          <section id={declinedId}>
            <H ref={declinedHeadingRef} tabIndex={-1} style={{ ...headingStyle, outline: "none" }}>
              {`${REQUEST_COPY.notApproved} · ${declined.length}`}
            </H>
            <RequestRows rows={declined} busy={busy} answer={answer} canDecline={false} />
          </section>
        ) : (
          <button
            type="button"
            aria-expanded={false}
            aria-controls={declinedId}
            onClick={() => {
              focusDeclinedRef.current = true;
              setShowDeclined(true);
            }}
            className={vbButton({ variant: "quiet", size: "sm" })}
            style={{ alignSelf: "flex-start" }}
          >
            {REQUEST_COPY.showNotApproved(declined.length)}
          </button>
        )
      ) : null}
    </div>
  );
}

function RequestRows({
  rows,
  busy,
  answer,
  canDecline,
}: {
  rows: EventRequestPerson[];
  busy: ReadonlySet<string>;
  answer: (row: EventRequestPerson, action: RequestAnswer) => Promise<void>;
  canDecline: boolean;
}) {
  return (
    <ul style={cardStyle}>
      {rows.map((row) => {
        const isBusy = busy.has(row.user_id);
        const who = row.name || (row.handle ? `@${row.handle}` : "this person");
        const sub = requestPersonSub(row);
        return (
          <li key={row.user_id} style={{ ...rowItemStyle, padding: "12px 14px" }}>
            <PersonLine name={row.name} handle={row.handle} avatarUrl={row.avatar_url} sub={sub || undefined} />
            <div style={{ display: "flex", gap: 8, margin: "10px 0 0 52px" }}>
              <button
                type="button"
                disabled={isBusy}
                aria-busy={isBusy || undefined}
                aria-label={`${REQUEST_COPY.approve} ${who}`}
                onClick={() => void answer(row, "approve")}
                className={vbButton({ variant: "secondary", size: "sm" })}
              >
                {REQUEST_COPY.approve}
              </button>
              {canDecline ? (
                <button
                  type="button"
                  disabled={isBusy}
                  aria-busy={isBusy || undefined}
                  aria-label={`${REQUEST_COPY.decline} ${who}`}
                  onClick={() => void answer(row, "decline")}
                  className={vbButton({ variant: "quiet", size: "sm" })}
                >
                  {REQUEST_COPY.decline}
                </button>
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

const headingStyle: CSSProperties = { ...eyebrowStyle, margin: "0 0 8px 2px" };
