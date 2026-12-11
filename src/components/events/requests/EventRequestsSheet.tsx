"use client";

/**
 * An event's Requests, for its officers (By request events, Dec 11, 2026;
 * design 4.3): opened from the card's "N asking to go" line and its "···"
 * menu. The attendee sheet's frame (AttendeesModal): the New event sheet's
 * vaul frame on a phone, DesktopDialog 520 wide on a computer. Under the
 * title, the event's name and "Only officers see this list."; the list
 * itself is EventRequestsList, shared with Club tools › Requests.
 *
 * `onChanged` hears the Waiting count after every read and answer, so the
 * card's line and menu item can follow it without a second read.
 */
import { useCallback, useState } from "react";

import { LockGlyph } from "@/components/events/MembersOnlyChip";
import { NewEventFrame } from "@/components/events/new-event/NewEventFrame";
import { DesktopDialog } from "@/components/desktop/messages/DesktopDialog";
import { useNightTheme } from "@/components/mobile/messages/theme";
import { REQUEST_COPY } from "@/lib/events/request-copy";
import { useIsMobile } from "@/lib/use-is-mobile";

import { EventRequestsList } from "./EventRequestsList";

export function EventRequestsSheet({
  eventId,
  eventTitle,
  onClose,
  onChanged,
}: {
  eventId: string;
  eventTitle: string;
  onClose: () => void;
  onChanged?: (waiting: number) => void;
}) {
  const night = useNightTheme();
  const phone = useIsMobile();
  // The opener, to hand focus back on a phone once the drawer has gone (a
  // computer's DesktopDialog does its own). Read at the first render, before
  // the sheet's own effects move focus into it.
  const [opener] = useState<HTMLElement | null>(() => {
    if (typeof document === "undefined") return null;
    const active = document.activeElement;
    return active instanceof HTMLElement && active !== document.body ? active : null;
  });
  const returnFocus = useCallback(() => {
    if (opener?.isConnected) opener.focus({ preventScroll: true });
  }, [opener]);

  const body = (
    <div style={{ display: "flex", flexDirection: "column", gap: 14, paddingTop: phone ? 4 : 0 }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <p style={{ margin: 0, fontSize: 14, lineHeight: "20px", color: "var(--ink-2)", overflowWrap: "anywhere" }}>
          {eventTitle}
        </p>
        <p
          style={{
            margin: 0,
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            fontSize: 12.5,
            lineHeight: "18px",
            fontWeight: 600,
            color: "var(--ink-muted)",
          }}
        >
          <LockGlyph size={11} />
          {REQUEST_COPY.onlyOfficers}
        </p>
      </div>
      <EventRequestsList eventId={eventId} onWaiting={onChanged} />
    </div>
  );

  // Both frames portal to <body>; the wrapper keeps pointer moves and clicks
  // from bubbling (through the portal, in React's tree) to the event card
  // behind, whose spotlight would tilt (AttendeesModal's reason).
  return (
    <div style={{ display: "contents" }} onPointerMove={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
      {phone ? (
        <NewEventFrame
          title={REQUEST_COPY.sheetTitle}
          night={night}
          phone
          busy={false}
          onRequestClose={onClose}
          onReturnFocus={returnFocus}
          footer={null}
        >
          {body}
        </NewEventFrame>
      ) : (
        <DesktopDialog title={REQUEST_COPY.sheetTitle} onClose={onClose} width={520} ownsHistory={false}>
          {body}
        </DesktopDialog>
      )}
    </div>
  );
}
