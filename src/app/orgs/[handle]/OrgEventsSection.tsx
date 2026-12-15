"use client";

import { useState, type CSSProperties } from "react";

import {
  CreateEventModal,
  type EligibleOrg,
  EventCard,
} from "@/app/campus/campus-home";
import { LoadFailed } from "@/components/feedback/LoadFailed";
import { vbButton } from "@/components/ui/vibe-button";
import { useHideTabBar } from "@/lib/chat/use-hide-tabbar";

import "@/components/campus/events/events-tab.css";

import { SectionHead } from "./club-page/ClubHeader";
import { useClubEvents } from "./club-page/ClubEventsProvider";
import { LinkedFlash, LinkedFocusStyle, showLinkedRow, useLinkedEvent, useOpenLinkedEvent } from "./linked-event";

/**
 * Org-scoped events section: the club page's Events tab. The list itself is
 * read once for the page by ClubEventsProvider (club-page/), which the
 * pinned Up next card reads too (the club's view, wave 2): events from this
 * org whatever the viewer's school, `/api/events?org_id=<id>`.
 *
 * Admins / owners of a verified club get a "New event" button at the top
 * that opens the same CreateEventModal used on /campus, pre-scoped to this
 * club. An unverified club gets no button: POST /api/events refuses it
 * (org_unverified), so the empty line says why instead, as SetupList does.
 *
 * "Coming up." and its events as the Events tab's rows since Dec 9, 2026
 * (cohesion 2.2 and 2.11), in place of the "UPCOMING EVENTS" card of full
 * event cards.
 *
 * `rsvpAtHomeOnly` (S67 wave 4, now on the provider): the club is on a
 * campus that isn't the viewer's home, so every card renders its RSVP off
 * with "RSVP works at home", the same state the campus Events tab shows
 * while visiting. The RSVP route refuses it anyway (403 `campus_visiting`);
 * the card turns that answer into "RSVP works on your home campus" if the
 * page guessed wrong.
 *
 * `?event=<id>` (Oct 19, 2026, critique D13): a calendar event opens here.
 * Once the list has loaded, the linked card scrolls into view, flashes and
 * opens (linked-event.tsx; opening since Dec 14, 2026); if neither this list
 * nor the past one has it, a toast says it isn't listed anymore. The provider
 * passes the id as `include` (Oct 19, 2026 repair): My Calendar reaches 180 days ahead and this list
 * stops at 60 days and 50 rows, so a January formal would otherwise be
 * "not listed" while it is still on. Only this list answers for the page:
 * the Up next card carries no anchor, so the scroll lands here.
 */
export function OrgEventsSection({
  orgId,
  orgName,
  orgHandle,
  orgVerified,
  viewerRole,
}: {
  orgId: string;
  orgName: string;
  orgHandle: string;
  orgVerified: boolean;
  viewerRole: string | null;
}) {
  const {
    events,
    loadErr,
    retry,
    refresh,
    remove,
    update,
    rev,
    rsvpAtHomeOnly,
  } = useClubEvents();
  const [createOpen, setCreateOpen] = useState(false);

  const canManage = viewerRole === "owner" || viewerRole === "admin";
  // Only a checked club may hold events; the button would only meet a refusal.
  const canPostEvent = canManage && orgVerified;
  // A failed first read can't say the linked event is gone.
  const linkedId = useLinkedEvent(
    "upcoming",
    events === null ? (loadErr ? "unknown" : null) : events.map((e) => e.id),
  );

  // The opened event, kept here so a link can open one. `rev` is the row's
  // key while it was opened: the list landing again under the sheet (back
  // from the door page, say) must not draw that row anew and swap its sheet.
  // It stays on that row after, so a "···" pick's next layer isn't lost; the
  // card follows the fresh list by itself.
  const [openedId, setOpenedId] = useState<string | null>(null);
  const [pinned, setPinned] = useState<{ id: string; rev: number } | null>(null);
  const openEvent = (id: string) => {
    setPinned({ id, rev: rev.list });
    setOpenedId(id);
  };
  useOpenLinkedEvent({ heldId: linkedId, openedId, open: openEvent, close: () => setOpenedId(null) });

  const headingId = `org-${orgHandle}-coming-up`;
  return (
    <section aria-labelledby={headingId}>
      <SectionHead
        id={headingId}
        title="Coming up."
        aside={
          canPostEvent ? (
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              // The line: the club page's one key is the header row's (+ Post).
              className={vbButton({ variant: "secondary", size: "sm" })}
            >
              New event
            </button>
          ) : null
        }
      />

      {events === null && loadErr ? (
        <LoadFailed tone="dark" failure={loadErr} onRetry={retry} />
      ) : events === null ? (
        <Skeleton />
      ) : events.length === 0 ? (
        <p style={emptyStyle}>
          {canPostEvent
            ? "No events yet. Tap New event to post one."
            : canManage
              ? "No events yet. Events open once Vibe verifies your club."
              : "No events yet."}
        </p>
      ) : (
        // The Events tab's rows (Dec 9, 2026, cohesion 2.11): EventCard's
        // "pick" variant on hairlines, the same row, RSVP, opened event and
        // officer menu as For you. The full card is Up next's alone.
        <>
          {linkedId ? <LinkedFocusStyle /> : null}
          <ul className="ev-list">
            {events.map((ev) => (
              // The anchor `?event=` scrolls to (EVENT_ANCHOR_ATTR).
              // Keyed on the Up next card's changes too (`rev.list`), so an
              // RSVP made there redraws this copy from the fresh list.
              <li
                key={`${ev.id}:${pinned?.id === ev.id ? pinned.rev : rev.list}`}
                data-event-anchor={ev.id}
                tabIndex={ev.id === linkedId ? -1 : undefined}
                // No `outline: none` (Oct 19, 2026 repair): LinkedFocusStyle
                // keeps a coral outline while the row has focus, after the
                // flash has faded.
                style={{ position: "relative", borderRadius: 12 }}
              >
                {ev.id === linkedId ? (
                  <LinkedFlash radius={12} inset="0 -10px" />
                ) : null}
                <EventCard
                  ev={ev}
                  variant="pick"
                  onMutate={() => void refresh("list")}
                  // An officer's Cancel / Delete / Edit (S68): the list changes
                  // at once, no refetch.
                  onRemoved={remove}
                  onUpdated={(next) => update(next, "list")}
                  visiting={rsvpAtHomeOnly}
                  opened={openedId === ev.id}
                  onOpenedChange={(o) => {
                    if (o) {
                      openEvent(ev.id);
                      return;
                    }
                    setOpenedId(null);
                    if (ev.id === linkedId) showLinkedRow(ev.id);
                  }}
                  // The club page is Night in both looks.
                  night
                />
              </li>
            ))}
          </ul>
        </>
      )}

      {createOpen ? <HideTabBar /> : null}
      {createOpen ? (
        <CreateEventModal
          eligibleOrgs={
            [
              {
                id: orgId,
                name: orgName,
                handle: orgHandle,
                verified: orgVerified,
                role: viewerRole ?? "member",
              },
            ] as EligibleOrg[]
          }
          onClose={() => setCreateOpen(false)}
          onCreated={() => {
            setCreateOpen(false);
            void refresh("list");
          }}
        />
      ) : null}
    </section>
  );
}

/**
 * The event form portals out of the page, past the `.vibe-tabbar-page
 * :has([aria-modal])` rule, so the phone tab bar would sit over its footer;
 * while it's open the bar is hidden by hand, as the + sheet's form does.
 */
function HideTabBar(): null {
  useHideTabBar();
  return null;
}

const emptyStyle: CSSProperties = {
  margin: "6px 0 0",
  padding: "12px 0",
  color: "var(--ink-2)",
  fontSize: 14,
  lineHeight: "20px",
};

function Skeleton() {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 10,
        marginTop: 10,
      }}
    >
      {[0, 1].map((i) => (
        <div
          key={i}
          style={{
            height: 64,
            borderRadius: 12,
            background: "rgba(var(--scrim-rgb),0.05)",
          }}
        />
      ))}
    </div>
  );
}
