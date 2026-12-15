"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { AttendeesModal, type CampusEvent, EventIconTile, PastEventSheet } from "@/app/campus/campus-home";
import { vbButton } from "@/components/ui/vibe-button";
import { CHECKIN_COPY, CHECKIN_ERRORS, checkinCountLine } from "@/lib/events/event-checkin";
import { REQUEST_COPY } from "@/lib/events/request-copy";
import { vibeRequest } from "@/lib/feedback/request";

import { SectionHead } from "./club-page/ClubHeader";
import {
  EVENT_ANCHOR_ATTR,
  LinkedFlash,
  LinkedFocusStyle,
  showLinkedRow,
  useLinkedEvent,
  useLinkedEventParam,
  useOpenLinkedEvent,
} from "./linked-event";

/**
 * Past events on a club page (event check-in, contract 4.6 and D10): the
 * club's events that ended in the last 30 days, newest first, from
 * `GET /api/events?org_id=<id>&when=past`. This is where "N were there"
 * lives after an event (from 5 up; the server sends null below that to
 * anyone but the club's officers), and how officers reach "who came" once
 * the event's card has left the upcoming list.
 *
 * Quiet on purpose: signed out, a failed read or no past events, and the
 * block isn't drawn at all. The upcoming list above already says what a
 * visitor needs; an empty "Past events" would only be noise.
 *
 * `?event=<id>` (Oct 19, 2026, critique D13): a calendar link to an event
 * that has ended lands on its row here, scrolled into view and flashed
 * (linked-event.tsx), and the event opens over it (PastEventSheet, Dec 14,
 * 2026): a notice about it, tapped after it ended, still shows what the club
 * sent. The rows themselves stay plain. A read that failed can't say the
 * event is gone. The read takes the route's full 20 rows and passes the id as `include`
 * (Oct 19, 2026 repair): a club that meets three times a week has more than
 * 10 events in the 30 days My Calendar looks back, and an RSVP from three
 * weeks ago would otherwise be "not listed".
 *
 * Each row leads with the event's icon (Oct 23, 2026, club view wave 3,
 * B4): the officer's pick or the calendar, on the club's accent tint, the
 * event cards' EventIconTile at 32 px.
 *
 * WHO CAME THIS TERM (call 14, Dec 11, 2026; design 2.8 and 4.5): the club's
 * owner and officers see every event that ended this term (since Aug 1 or
 * Jan 1, Indianapolis time), newest first, up to 200, from `when=term`, with
 * "This term, since Aug 1" under the heading. An event an officer deleted
 * after it ended is still here for them, with a "Deleted" chip, and keeps
 * "Who came". The route answers that read 403 to everyone else, who keep
 * the 30-day list: this asks for the term first and, refused, reads the
 * past list (and doesn't ask for the term again on this club while the tab
 * is open). The page passes `officer` (owner or officer here): false skips
 * the term read, so a visitor never sends one the route refuses; left out,
 * the term is asked for first, as above.
 */
export function OrgPastEvents({ orgId, orgHandle, officer }: { orgId: string; orgHandle: string; officer?: boolean }) {
  const [events, setEvents] = useState<PastEvent[] | null>(null);
  // The term's first day ("Aug 1") when the list is the officers' term view.
  const [termLabel, setTermLabel] = useState<string | null>(null);
  // The first read failed (the block stays hidden; the link stays quiet).
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<{ id: string; title: string } | null>(null);
  // The "Who came" that opened the list, to hand focus back on close.
  const openerRef = useRef<HTMLButtonElement | null>(null);
  // Only the newest read lands (the opening one, or the re-read on close).
  const seqRef = useRef(0);
  // The officers' term list is on screen (a failed re-read keeps it).
  const termShownRef = useRef(false);
  const linkedParam = useLinkedEventParam();

  // The state is set in the answer's callback, never in the effect's own
  // turn (the opening read runs from an effect).
  const load = useCallback(() => {
    const seq = ++seqRef.current;
    const readPast = () =>
      void vibeRequest<{ events?: PastEvent[] }>(
        `/api/events?org_id=${encodeURIComponent(orgId)}&when=past&limit=20${
          linkedParam ? `&include=${encodeURIComponent(linkedParam)}` : ""
        }`,
        { cache: "no-store", quiet: true, failure: CHECKIN_ERRORS.request_failed },
      ).then((r) => {
        if (seq !== seqRef.current) return;
        // A failed re-read keeps what is on screen.
        if (r.ok && Array.isArray(r.data.events)) {
          termShownRef.current = false;
          setTermLabel(null);
          setEvents(r.data.events);
        } else setFailed(true);
      });
    if (officer === false || TERM_REFUSED.has(orgId)) {
      readPast();
      return;
    }
    void vibeRequest<{ events?: PastEvent[]; term_start?: string }>(
      // `include` as the 30-day read: a linked event from before the term still shows.
      `/api/events?org_id=${encodeURIComponent(orgId)}&when=term&limit=${TERM_LIMIT}${
        linkedParam ? `&include=${encodeURIComponent(linkedParam)}` : ""
      }`,
      { cache: "no-store", quiet: true, failure: CHECKIN_ERRORS.request_failed },
    ).then((r) => {
      if (seq !== seqRef.current) return;
      if (r.ok && Array.isArray(r.data.events)) {
        termShownRef.current = true;
        setTermLabel(termDayLabel(r.data.term_start));
        setEvents(r.data.events);
        return;
      }
      // Not an officer here: the 30-day list, and no term read again.
      if (!r.ok && r.status === 403) {
        TERM_REFUSED.add(orgId);
        readPast();
      } else if (!termShownRef.current) readPast();
      // A failed re-read of the term list keeps it on screen.
    });
  }, [orgId, linkedParam, officer]);

  useEffect(() => {
    load();
    return () => {
      // Leaving the page: an answer still out is dropped.
      seqRef.current += 1;
    };
  }, [load]);

  const linkedId = useLinkedEvent("past", events ? events.map((e) => e.id) : failed ? "unknown" : null);

  const [openedId, setOpenedId] = useState<string | null>(null);
  useOpenLinkedEvent({ heldId: linkedId, openedId, open: setOpenedId, close: () => setOpenedId(null) });
  const opened = openedId ? events?.find((e) => e.id === openedId) : undefined;
  const closeOpened = (id: string) => {
    setOpenedId(null);
    showLinkedRow(id);
    // A phone's sheet hands no focus back: the linked row takes it.
    window.setTimeout(() => {
      document.querySelector<HTMLElement>(`[${EVENT_ANCHOR_ATTR}="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
    }, 0);
  };

  if (!events || events.length === 0) return null;

  const headingId = `org-${orgHandle}-past-events`;
  return (
    <section aria-labelledby={headingId} style={sectionStyle}>
      {/* The house heading with its period (Dec 9, 2026, cohesion 2.2). */}
      <SectionHead id={headingId} title={`${CHECKIN_COPY.pastHeading}.`} />
      {termLabel ? <p style={termSubStyle}>{REQUEST_COPY.pastTermSub(termLabel)}</p> : null}
      {linkedId ? <LinkedFocusStyle /> : null}
      <ul style={listStyle}>
        {events.map((ev, i) => {
          const countLine = checkinCountLine(ev.checked_in_count, true, ev.viewer_can_manage);
          return (
            <li
              key={ev.id}
              // The anchor `?event=` scrolls to (EVENT_ANCHOR_ATTR).
              data-event-anchor={ev.id}
              tabIndex={ev.id === linkedId ? -1 : undefined}
              // No `outline: none` (Oct 19, 2026 repair): LinkedFocusStyle
              // keeps the focus mark after the flash fades.
              style={{ ...rowStyle, ...(i > 0 ? ruleStyle : null), position: "relative" }}
            >
              {/* Wider than the row: its text starts at the row's own edge. */}
              {ev.id === linkedId ? <LinkedFlash radius={10} inset="-2px -10px" /> : null}
              <EventIconTile ev={ev} size={40} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={titleStyle}>{ev.title}</div>
                <div style={dateStyle}>
                  {pastEventDate(ev.starts_at)}
                  {/* Deleted after it ended (call 14): only officers see the row. */}
                  {ev.deleted === true ? <span style={deletedChipStyle}>{REQUEST_COPY.deletedChip}</span> : null}
                </div>
                {countLine ? <div style={countStyle}>{countLine}</div> : null}
              </div>
              {ev.viewer_can_manage ? (
                <button
                  type="button"
                  className={vbButton({ variant: "secondary", size: "sm" })}
                  aria-haspopup="dialog"
                  // Visible words first, so the spoken name still contains them.
                  aria-label={`${CHECKIN_COPY.whoCame}: ${ev.title}`}
                  onClick={(e) => {
                    openerRef.current = e.currentTarget;
                    setOpen({ id: ev.id, title: ev.title });
                  }}
                  style={{ flexShrink: 0 }}
                >
                  {CHECKIN_COPY.whoCame}
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
      {termLabel && events.length >= TERM_LIMIT ? <p style={termSubStyle}>{REQUEST_COPY.latest200}</p> : null}
      {opened ? <PastEventSheet ev={opened} onClose={() => closeOpened(opened.id)} /> : null}
      {open ? (
        <AttendeesModal
          eventId={open.id}
          eventTitle={open.title}
          ended
          onClose={() => {
            setOpen(null);
            openerRef.current?.focus();
            // A mark, a removal or a clear may have changed "N were there".
            load();
          }}
        />
      ) : null}
    </section>
  );
}

/** A row of the list: the term view marks an event deleted after it ended. */
type PastEvent = CampusEvent & { deleted?: boolean };

/** The term view's most rows (the route's cap). */
const TERM_LIMIT = 200;

/** Clubs whose term read the route refused (not an officer): the 30-day list from then on, this tab. */
const TERM_REFUSED = new Set<string>();

/** The term's first day as Indianapolis counts it ("Aug 1", "Jan 1"), or null for a missing date. */
function termDayLabel(iso: string | undefined): string | null {
  if (typeof iso !== "string") return null;
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return null;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/Indiana/Indianapolis" });
}

/** "Fri, Oct 17", in the viewer's time, like the event cards' dates. */
function pastEventDate(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  return d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
}

// ── Styles: theme tokens, the Events tab's rows on hairlines (Dec 9, 2026) ──

const sectionStyle: React.CSSProperties = {
  marginTop: 12,
};

const termSubStyle: React.CSSProperties = {
  margin: "2px 0 0",
  fontSize: 13,
  lineHeight: "18px",
  color: "var(--ink-2)",
};

/** The "Members only" chip's look (tone page), words only. */
const deletedChipStyle: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  height: 20,
  marginLeft: 8,
  padding: "0 8px",
  boxSizing: "border-box",
  borderRadius: 999,
  border: "1px solid rgba(var(--scrim-rgb), 0.18)",
  background: "rgba(var(--scrim-rgb), 0.04)",
  color: "var(--ink-2)",
  fontSize: 11,
  fontWeight: 700,
  lineHeight: "16px",
  letterSpacing: "0.01em",
  whiteSpace: "nowrap",
  verticalAlign: "1px",
};

const listStyle: React.CSSProperties = {
  listStyle: "none",
  margin: "6px 0 0",
  padding: 0,
  display: "flex",
  flexDirection: "column",
};

const rowStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 12,
  minHeight: 44,
  padding: "12px 0",
};

/** Every row but the first draws the hairline above it. */
const ruleStyle: React.CSSProperties = { borderTop: "1px solid var(--hairline)" };

const titleStyle: React.CSSProperties = {
  fontFamily: "var(--font-display)",
  fontSize: 16,
  fontWeight: 800,
  lineHeight: "20px",
  color: "var(--charcoal)",
  overflowWrap: "anywhere",
};

const dateStyle: React.CSSProperties = {
  marginTop: 2,
  fontSize: 13,
  lineHeight: "18px",
  color: "var(--ink-2)",
};

const countStyle: React.CSSProperties = {
  marginTop: 2,
  fontSize: 12.5,
  fontWeight: 600,
  lineHeight: "17px",
  color: "var(--ink-2)",
};
