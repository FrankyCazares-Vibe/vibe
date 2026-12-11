"use client";

import { useState } from "react";

import { MembersOnlyChip } from "@/components/events/MembersOnlyChip";
import { isMembersOnly, MEMBERS_ONLY_COPY } from "@/components/events/members-only";
import { requestPushMoment } from "@/components/push/push-ask-view";
import { vbButton } from "@/components/ui/vibe-button";
import { emitCalendarChanged } from "@/lib/calendar/calendar-sync";
import type { EventCard, ThreadRoom } from "@/lib/chat/types";
import { eventWhen, eventWhenSpoken } from "@/lib/chat/when";
import { REQUEST_COPY } from "@/lib/events/request-copy";
import { sendAfterUncheckedClubAsk, withUncheckedClubAck } from "@/lib/events/unchecked-club";
import { vibeRequest } from "@/lib/feedback/request";
import { toast } from "@/lib/feedback/toast";

import { toastSendFailure } from "../send-failure";
import { palette, SERIF } from "../v2-tokens";
import {
  announceRsvp,
  APPEAR_LINE,
  cancelledEventLabel,
  deviceZone,
  EVENT_CANCELLED_LINE,
  eventCardLabel,
  eventPlaceLine,
  fallbackEventTitle,
  goingWord,
  OPEN_EVENT_CHAT,
  showAppearLine,
} from "./card-rules";
import { Chevron, ClubDisc, CoralDisc, PillSpinner, Ring } from "./card-parts";

/**
 * An Event card inside `CardBubble` (wave-2 contract 11.8, 1.2 "Cards";
 * mockup W0_Cards 7.4): the 48px club band over the gradient (the club's
 * logo or initials, its name), the `<Name> · Event` line, the 19px/700
 * Fraunces title, `<place> · <Thu Oct 8, 7:30 PM>` (the place omitted when
 * empty), the note line when present, `Going` / `Interested` pills
 * (`aria-pressed`) in `role="group" aria-label="Your RSVP"`, the line
 * `You'll appear in the event chat.` while the viewer has no RSVP and no
 * room (14.41), `<N> going`, and `Open event chat` when `room_id` is set.
 *
 * A pill → `PUT /api/events/<id>/rsvp { status }` (the pressed one →
 * `DELETE`), then `onRefresh(created_at)` re-reads this one message and
 * `emitCalendarChanged()` tells whoever shows the viewer's plans (the
 * desktop's My Calendar and week band; wave-3 contract 6.3) to read again;
 * the refusal toast goes through `toastSendFailure`. `event === null` → the
 * title from the fallback text, `This event was cancelled.`, no buttons.
 * `state === "closed"` → the pills are hidden, `Open event chat` stays.
 *
 * Members only (Oct 22, 2026, PLAN-2.md): a members-only event gets the
 * "Members only" chip under its title, and the card's label says it. Such a
 * card is never on the Board (followers read it; the server refuses it and
 * leaves it out of followers' reads), so it only shows in members' rooms.
 *
 * By request (Dec 11, 2026, design 4.2): for a viewer who must ask
 * (`viewer_ask` set by the card read) the two pills become one key: "Ask to
 * go" (PUT /api/events/<id>/request), "Requested" (a tap asks, in the card,
 * whether to take it back: DELETE), "Not this time" (a status). Members and
 * approved askers keep the pills. Invited events never reach the Board.
 */
export type EventCardViewProps = {
  card: EventCard;
  /** The stored fallback text (`Event: <title> · …`), the title's source when the event is gone. */
  content: string;
  room: ThreadRoom | null;
  createdAt: string;
  author: string | null;
  isMine: boolean;
  night: boolean;
  header: React.ReactNode;
  onRefresh: (createdAt: string) => void;
  onOpenEventChat: (roomId: string) => void;
  onAnnounce: (text: string) => void;
};

const BAND_BG =
  "radial-gradient(150px 90px at 92% 0%, rgba(255,196,128,0.55) 0%, rgba(255,196,128,0) 70%), linear-gradient(112deg, #2A0E1E 0%, #6E1F33 42%, #C2452F 78%, #FF5C35 100%)";

type Status = "going" | "maybe";

export function EventCardView({ card, content, room, createdAt, author, isMine, night, header, onRefresh, onOpenEventChat, onAnnounce }: EventCardViewProps) {
  const t = palette(night);
  const [busy, setBusy] = useState<Status | "ask" | null>(null);
  const [confirming, setConfirming] = useState(false);
  const event = card.event;
  const org = room?.org ?? null;

  // The asker's key (By request): ask, or take a waiting request back.
  const askOrWithdraw = async (withdraw: boolean) => {
    if (!event || busy !== null) return;
    setBusy("ask");
    setConfirming(false);
    const url = `/api/events/${encodeURIComponent(event.id)}/request`;
    const sent = withdraw
      ? { cancelled: false as const, result: await vibeRequest(url, { method: "DELETE", failure: REQUEST_COPY.withdrawFailed, quiet: true }) }
      : await sendAfterUncheckedClubAsk("rsvp", (ok) =>
          vibeRequest<{ request?: unknown }>(url, { method: "PUT", json: withUncheckedClubAck({}, ok), failure: REQUEST_COPY.askFailed, quiet: true }),
        );
    setBusy(null);
    if (sent.cancelled) return;
    const r = sent.result;
    if (!r.ok) {
      toastSendFailure(r);
      if (r.status === 409) onRefresh(createdAt);
      return;
    }
    // An approved request already there (a stale card): they're in, so no "Asked" line.
    if (!withdraw && (r.data as { request?: unknown } | null)?.request === "approved") {
      onRefresh(createdAt);
      return;
    }
    const said = withdraw ? REQUEST_COPY.withdrawnToast : REQUEST_COPY.askedToast;
    toast({ message: said, tone: "info" });
    onRefresh(createdAt);
    onAnnounce(said);
  };

  const rsvp = async (status: Status) => {
    if (!event || busy !== null) return;
    setBusy(status);
    const url = `/api/events/${encodeURIComponent(event.id)}/rsvp`;
    const remove = event.viewer_status === status;
    // A club Vibe hasn't checked: the line first, then a yes or no
    // (unchecked-club.ts). A no saves nothing and says nothing more.
    const sent = remove
      ? { asked: false, cancelled: false as const, result: await vibeRequest(url, { method: "DELETE", failure: "Couldn't change your RSVP.", quiet: true }) }
      : await sendAfterUncheckedClubAsk("rsvp", (ok) =>
          vibeRequest(url, { method: "PUT", json: withUncheckedClubAck({ status }, ok), failure: "Couldn't save your RSVP.", quiet: true }),
        );
    setBusy(null);
    if (sent.cancelled) return;
    const r = sent.result;
    if (!r.ok) {
      toastSendFailure(r);
      return;
    }
    onRefresh(createdAt);
    emitCalendarChanged();
    onAnnounce(announceRsvp(remove ? null : status));
    // A new Going (the pressed pill wasn't already Going) is a good moment to
    // offer notifications, as RsvpSheet does; the host decides if it shows.
    if (!remove && status === "going") requestPushMoment("going");
  };

  const band = org ? (
    <div style={{ height: 48, boxSizing: "border-box", padding: "0 12px", display: "flex", alignItems: "center", gap: 7, background: BAND_BG }}>
      <ClubDisc org={org} size={22} fontSize={9} ring="1.5px solid rgba(250,247,242,0.7)" />
      {/* The name ends by x ≈ 197px: past ~205px the band's gradient (with the peach radial tint) drops #FAF7F2 under 4.5:1 (11.0; S3-DESIGN-3). */}
      <span style={{ minWidth: 0, maxWidth: 156, fontFamily: SERIF, fontWeight: 700, fontSize: 14, color: "#FAF7F2", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{org.name}</span>
    </div>
  ) : null;

  const title = (text: string) => (
    <h3 style={{ margin: "4px 0 0", fontFamily: SERIF, fontWeight: 700, fontSize: 19, lineHeight: 1.15, letterSpacing: -0.3, color: t.ink, overflowWrap: "anywhere" }}>{text}</h3>
  );

  if (event === null) {
    const name = fallbackEventTitle(content);
    return (
      <article aria-label={cancelledEventLabel(name, author, isMine)}>
        {band}
        <div style={{ boxSizing: "border-box", padding: "9px 12px 9px", display: "flex", flexDirection: "column" }}>
          {header}
          {title(name)}
          <div style={{ marginTop: 3, fontSize: 13, fontWeight: 500, lineHeight: 1.35, color: t.secondary }}>{EVENT_CANCELLED_LINE}</div>
        </div>
      </article>
    );
  }

  const zone = deviceZone();
  const when = eventWhen(event.starts_at, zone);
  const whenSpoken = eventWhenSpoken(event.starts_at, zone);
  const closed = event.state === "closed";
  const membersOnly = isMembersOnly(event);
  const baseLabel = eventCardLabel({ title: event.title, location: event.location, whenSpoken, going: event.going_count, status: event.viewer_status }, author, isMine);
  const label = membersOnly ? `${baseLabel}. ${MEMBERS_ONLY_COPY.spoken}` : baseLabel;

  const pill = (status: Status, text: string) => {
    const pressed = event.viewer_status === status;
    const spinning = busy === status;
    return (
      <button
        type="button"
        aria-pressed={pressed}
        aria-disabled={busy !== null || undefined}
        aria-busy={spinning || undefined}
        onClick={() => void rsvp(status)}
        className={vbButton({ variant: "secondary", size: "sm", block: true })}
        style={{ minWidth: 0 }}
      >
        {/* The pressed one says so with its mark (the coral disc), not a coral fill. */}
        {spinning ? <PillSpinner color="currentColor" /> : pressed ? <CoralDisc dot={status === "maybe"} /> : <Ring color={t.ringGrey} />}
        {text}
      </button>
    );
  };

  // By request: one key for a viewer who must ask (design 2.2); null keeps the pills.
  const ask = event.viewer_ask ?? null;
  const askKey = ask ? (
    <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 6 }}>
      {ask === "ask" ? (
        <button
          type="button"
          aria-busy={busy === "ask" || undefined}
          aria-disabled={busy !== null || undefined}
          onClick={() => void askOrWithdraw(false)}
          className={vbButton({ variant: "secondary", size: "sm", block: true })}
        >
          {busy === "ask" ? <PillSpinner color="currentColor" /> : null}
          {busy === "ask" ? REQUEST_COPY.asking : REQUEST_COPY.ask}
        </button>
      ) : (
        <button
          type="button"
          aria-disabled={ask === "declined" || busy !== null || undefined}
          aria-busy={busy === "ask" || undefined}
          aria-expanded={ask === "requested" ? confirming : undefined}
          onClick={ask === "requested" ? () => setConfirming((c) => !c) : undefined}
          className={vbButton({ variant: "secondary", size: "sm", block: true, status: true })}
        >
          {ask === "requested" ? REQUEST_COPY.requested : REQUEST_COPY.declined}
        </button>
      )}
      {/* Asked in the card, not over it: a chat bubble has no room for a dialog layer. */}
      {ask === "requested" && confirming ? (
        <div role="group" aria-label={REQUEST_COPY.withdrawTitle} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span style={{ fontSize: 12.5, fontWeight: 600, lineHeight: 1.35, color: t.ink }}>
            {REQUEST_COPY.withdrawTitle} {REQUEST_COPY.withdrawBody}
          </span>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" onClick={() => void askOrWithdraw(true)} className={vbButton({ variant: "danger", size: "sm" })}>
              {REQUEST_COPY.withdrawYes}
            </button>
            <button type="button" onClick={() => setConfirming(false)} className={vbButton({ variant: "quiet", size: "sm" })}>
              {REQUEST_COPY.withdrawNo}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  ) : null;

  return (
    <article aria-label={label}>
      {band}
      <div style={{ boxSizing: "border-box", padding: "9px 12px 2px", display: "flex", flexDirection: "column" }}>
        {header}
        {title(event.title)}
        {membersOnly ? <MembersOnlyChip style={{ alignSelf: "flex-start", marginTop: 5 }} /> : null}
        <div style={{ marginTop: 3, fontSize: 13, fontWeight: 500, lineHeight: 1.35, color: t.secondary, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{eventPlaceLine(event.location, when)}</div>
        {card.note !== null ? <div style={{ marginTop: 4, fontSize: 13.5, fontWeight: 500, lineHeight: 1.35, color: t.secondary, overflowWrap: "anywhere" }}>{card.note}</div> : null}
        {!closed && ask ? askKey : null}
        {!closed && !ask ? (
          <div role="group" aria-label="Your RSVP" style={{ marginTop: 10, display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8 }}>
            {pill("going", "Going")}
            {/* "Interested", not "Maybe" (Oct 19, 2026, decision 12). */}
            {pill("maybe", "Interested")}
          </div>
        ) : null}
        {/* An asker isn't in the event chat (only the club's members are). */}
        {showAppearLine(event) && !ask ? <div style={{ marginTop: 6, fontSize: 12, fontWeight: 500, lineHeight: 1.35, color: t.secondary }}>{APPEAR_LINE}</div> : null}
        <div style={{ minHeight: 44, display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ fontSize: 13, fontWeight: 700, color: t.ink }}>{goingWord(event.going_count)}</span>
          {event.room_id !== null ? (
            <button
              type="button"
              onClick={() => onOpenEventChat(event.room_id as string)}
              className={vbButton({ variant: "quiet", size: "sm" })}
              style={{ marginLeft: "auto" }}
            >
              {OPEN_EVENT_CHAT}
              <Chevron />
            </button>
          ) : null}
        </div>
      </div>
    </article>
  );
}
