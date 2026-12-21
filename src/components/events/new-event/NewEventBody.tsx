"use client";

/**
 * What the New event sheet draws (NewEventSheet owns the state): the card
 * as members will see it, with the title typed on it and the quiet rows;
 * the day and time under it; "Post one again"; More; the key and one line.
 * While the picker is open the card keeps the empty place and details rows
 * (Dec 7: an officer picking a day should still see the way back to the
 * rest), a tap on one of them closes the picker and opens that row, and a
 * tap anywhere else on the card, Done or Escape closes the picker too.
 */
import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";

import { EventFace, FACE_TITLE_STYLE } from "@/components/events/card/EventFace";
import { ImageCropperModal } from "@/components/ImageCropperModal";
import { palette } from "@/components/mobile/messages/v2-tokens";
import { vbButton } from "@/components/ui/vibe-button";
import { campusDay } from "@/components/campus/tonight/campus-time";
import { campusInstant, dateTile, setDay, setStart, startIsPast, startTooFar, stepEnd, timeRange, wallTimeExists, type AgainRow, type DraftWhen, type EventFormField } from "@/lib/events/new-event-form";
import { EVENT_MAX_DESCRIPTION, EVENT_MAX_LOCATION, EVENT_MAX_TITLE } from "@/lib/events/manage";
import { REQUEST_COPY } from "@/lib/events/request-copy";

import { MorePanel, MoreToggle, type AudienceProps } from "./More";
import { NewEventFrame } from "./NewEventFrame";
import { ClubPicker, DiscardAsk, FieldError, PlaceChips, PostOneAgain } from "./SheetParts";
import type { EligibleOrg } from "./types";
import type { EventCover } from "./use-event-cover";
import { WhenPicker } from "./WhenPicker";
import { whoHearsLine } from "./who-hears";

type Club = { id: string; name: string; handle: string; logo_url: string | null; verified: boolean };

export type NewEventBodyProps = {
  night: boolean;
  phone: boolean;
  nowMs: number;
  editing: boolean;
  /** Post again (Dec 16, 2026): a new event filled from one of the club's; only the header differs. */
  copying?: boolean;
  club: Club | null;
  orgs: EligibleOrg[];
  orgId: string;
  onOrg: (id: string) => void;
  title: string;
  onTitle: (v: string) => void;
  description: string;
  onDescription: (v: string) => void;
  location: string;
  onLocation: (v: string) => void;
  when: DraftWhen;
  onWhen: (w: DraftWhen) => void;
  againRows: AgainRow[];
  onAgain: (row: AgainRow) => void;
  places: string[];
  pickerOpen: boolean;
  setPickerOpen: (open: boolean) => void;
  placeOpen: boolean;
  setPlaceOpen: (open: boolean) => void;
  detailsOpen: boolean;
  setDetailsOpen: (open: boolean) => void;
  moreOpen: boolean;
  setMoreOpen: (open: boolean) => void;
  cover: EventCover | null;
  /** Who can see it, By request and the invite picker (More.tsx's AudienceProps). */
  audience: AudienceProps;
  /** "Clubs you invite" with no club picked: the key is off and the line under it says so. */
  inviteMissing: boolean;
  canBeMembersOnly: boolean;
  asking: boolean;
  onKeep: () => void;
  onDiscard: () => void;
  busy: boolean;
  ready: boolean;
  failure: { message: string; field: EventFormField | null } | null;
  onSubmit: () => void;
  onRequestClose: () => void;
};

/** A field typed on the card: no box, the card's own ink. 16px keeps iOS from zooming in. */
const BARE: CSSProperties = {
  display: "block",
  width: "100%",
  boxSizing: "border-box",
  margin: 0,
  padding: 0,
  border: "none",
  outline: "none",
  background: "transparent",
  color: "inherit",
  fontFamily: "inherit",
  resize: "none",
};

export function NewEventBody(p: NewEventBodyProps) {
  const t = palette(p.night);
  const pickerId = useId();
  const moreId = useId();
  const errId = useId();
  const titleRef = useRef<HTMLTextAreaElement | null>(null);
  const detailsRef = useRef<HTMLTextAreaElement | null>(null);
  const { when, failure } = p;

  // What opened the sheet (it mounts on that tap), so closing can hand focus
  // back to it, as TonightSheet does; a door that unmounts its button simply
  // gets nothing back. Not while the drawer only steps aside for the cropper.
  const [opener] = useState<HTMLElement | null>(() =>
    typeof document !== "undefined" && document.activeElement instanceof HTMLElement && document.activeElement !== document.body
      ? document.activeElement
      : null,
  );
  const [titleFocused, setTitleFocused] = useState(false);
  const steppingAsideRef = useRef(false);
  const steppingAside = p.phone && !!p.cover?.pending;
  // Set in the commit, before Radix's unmount focus (a timeout) reads it.
  useLayoutEffect(() => {
    steppingAsideRef.current = steppingAside;
  }, [steppingAside]);
  const returnFocus = () => {
    if (steppingAsideRef.current) return;
    if (opener && opener.isConnected) opener.focus({ preventScroll: true });
  };

  // Grows with the words (the board's `field-sizing: content` isn't in every iOS Safari).
  useLayoutEffect(() => {
    for (const el of [titleRef.current, detailsRef.current]) {
      if (!el) continue;
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight}px`;
    }
  }, [p.title, p.description, p.detailsOpen, p.asking]);

  const bad = (f: EventFormField) => failure?.field === f;
  const a11y = (f: EventFormField) => (bad(f) ? { "aria-invalid": true as const, "aria-describedby": errId } : {});

  // The words for the card: the time reads the same on any day, so a start
  // copied by "Post one again" shows before a day is picked.
  const today = campusDay(p.nowMs).key;
  const startMs = when.startMin !== null ? campusInstant(when.dayKey ?? today, when.startMin) : null;
  const timeText = startMs !== null && Number.isFinite(startMs) ? timeRange(startMs, startMs + when.lengthMin * 60_000) : null;
  const tile = when.dayKey ? dateTile(campusInstant(when.dayKey, when.startMin ?? 12 * 60), p.nowMs) : null;
  const open = p.pickerOpen;
  const togglePicker = () => p.setPickerOpen(!open);
  // Done and Escape: the picker closes and focus lands back on the date tile
  // (it stays a button either way), not on the page under the sheet.
  const donePicking = () => {
    const tileButton = Array.from(document.querySelectorAll<HTMLElement>("[data-face-tile]")).find((el) => el.getAttribute("aria-controls") === pickerId);
    p.setPickerOpen(false);
    tileButton?.focus({ preventScroll: true });
  };
  const keepEscape = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Escape" || e.nativeEvent.isComposing) return;
    e.stopPropagation();
    e.preventDefault();
    donePicking();
  };
  // An empty row stays on the card while the picker is open: a tap leaves the picker for that row.
  const openPlace = () => {
    p.setPickerOpen(false);
    p.setPlaceOpen(true);
  };
  const openDetails = () => {
    p.setPickerOpen(false);
    p.setDetailsOpen(true);
  };

  // R5_1's caret: a painted bar at the start of the empty title, so the card
  // reads as a place to type on a phone too (where nothing autofocuses).
  // The real caret takes over on focus.
  const titleField = (
    <div style={{ position: "relative" }}>
      {!p.title && !titleFocused ? (
        <span aria-hidden="true" style={{ position: "absolute", left: 0, top: 3, width: 2, height: 23, borderRadius: 1, background: t.ink, pointerEvents: "none" }} />
      ) : null}
      <textarea
        ref={titleRef}
        rows={1}
        className="vb-ne-field"
        value={p.title}
        placeholder="What's happening?"
        aria-label="Title"
        // A computer has room for the keyboard; a phone keeps the sheet in view first.
        autoFocus={!p.phone && !p.editing && !p.copying}
        onFocus={() => {
          setTitleFocused(true);
          p.setPickerOpen(false);
        }}
        onBlur={() => setTitleFocused(false)}
        onChange={(e) => p.onTitle(e.target.value.replace(/\s*\n\s*/g, " ").slice(0, EVENT_MAX_TITLE))}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.preventDefault();
        }}
        style={{ ...BARE, ...FACE_TITLE_STYLE, minHeight: 28, overflow: "hidden", paddingLeft: 5 }}
        {...a11y("title")}
      />
    </div>
  );

  const placeEditor = (
    <>
      <input
        className="vb-ne-field"
        autoFocus
        value={p.location}
        placeholder="Add a place"
        aria-label="Place"
        enterKeyHint="done"
        onChange={(e) => p.onLocation(e.target.value.slice(0, EVENT_MAX_LOCATION))}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        style={{ ...BARE, fontSize: 16, fontWeight: 600, lineHeight: "22px", minHeight: 30 }}
        {...a11y("location")}
      />
      {/* Until one of them is what's typed: then the row simply reads as that place. */}
      {p.places.includes(p.location.trim()) ? null : <PlaceChips places={p.places} night={p.night} onPick={(x) => p.onLocation(x)} />}
    </>
  );

  const detailsEditor = (
    <textarea
      ref={detailsRef}
      className="vb-ne-field"
      autoFocus
      rows={2}
      value={p.description}
      placeholder="Add details"
      aria-label="Details"
      onChange={(e) => p.onDescription(e.target.value.slice(0, EVENT_MAX_DESCRIPTION))}
      style={{ ...BARE, fontSize: 16, lineHeight: "21px", minHeight: 42, overflow: "hidden", color: t.secondary }}
      {...a11y("description")}
    />
  );

  const cardFailure = failure && (failure.field === "title" || failure.field === "location" || failure.field === "description" || (failure.field === "times" && !open));

  const body = p.asking ? (
    <DiscardAsk editing={p.editing} night={p.night} onKeep={p.onKeep} onDiscard={p.onDiscard} />
  ) : (
    <>
      <style>{`.vb-ne-field::placeholder{color:${t.muted};opacity:1}`}</style>
      {/* Escape while picking closes the picker, wherever focus is: often still the date
          tile that opened it, which sits on the card, outside the picker. The marker tells the
          phone drawer (NewEventFrame) to leave the key alone; stopping it here keeps it from
          the computer dialog. `display: contents` so the sheet's column lays out as before. */}
      <div style={{ display: "contents" }} data-keeps-escape={open ? "" : undefined} onKeyDown={open ? keepEscape : undefined}>
        <EventFace
          night={p.night}
          club={p.club}
          clubSlot={p.orgs.length >= 2 ? <ClubPicker orgs={p.orgs} value={p.orgId} disabled={p.busy || !!p.cover?.uploading} onChange={p.onOrg} /> : undefined}
          tile={tile}
          onTile={togglePicker}
          tileExpanded={open}
          tileControls={pickerId}
          title={titleField}
          rows={{
            time: { text: timeText, placeholder: "Add a time", onPress: open && !timeText ? undefined : togglePicker, expanded: open, controls: pickerId },
            place: p.placeOpen
              ? { text: null, editor: placeEditor }
              : { text: p.location.trim() || null, placeholder: "Add a place", onPress: openPlace },
            details: p.detailsOpen
              ? { text: null, editor: detailsEditor }
              : { text: p.description.trim() || null, placeholder: "Add details", onPress: openDetails },
          }}
          cover={p.cover?.preview ? { src: p.cover.preview } : null}
          membersOnly={p.audience.visibility === "members"} // fail-open-scan: ok composer state: the chip for the picked choice
          ariaLabel="The event, as members will see it"
          onClick={open ? () => p.setPickerOpen(false) : undefined}
          // The sheet is var(--paper): in Night the card is lifted a step, as the board draws it.
          style={{ flexShrink: 0, marginTop: 14, ...(p.night ? { background: "rgba(var(--scrim-rgb),0.04)", border: `1px solid ${t.fieldBorder}` } : null) }}
        />
        {cardFailure ? <FieldError id={errId} night={p.night}>{failure?.message}</FieldError> : null}
        {open ? (
          <>
            <WhenPicker
              id={pickerId}
              night={p.night}
              nowMs={p.nowMs}
              when={when}
              invalid={bad("times") ? errId : undefined}
              // A start the new day can't take (already past, past the Events window, or skipped by the
              // clocks) is let go, so the key never offers a time the server refuses or Events won't list.
              onDay={(dayKey) => {
                // The day already picked: nothing moves (an event under way keeps its stored start).
                if (dayKey === when.dayKey) return;
                const moved = setDay(when, dayKey);
                const s = moved.startMin;
                const drop = s !== null && (startIsPast(dayKey, s, p.nowMs) || startTooFar(dayKey, s, p.nowMs) || !wallTimeExists(dayKey, s));
                p.onWhen(drop ? { ...moved, startMin: null } : moved);
              }}
              onStart={(min) => p.onWhen(setStart(when, min))}
              onStep={(dir) => p.onWhen(stepEnd(when, dir))}
              onDone={donePicking}
            />
            {bad("times") ? <FieldError id={errId} night={p.night}>{failure?.message}</FieldError> : null}
          </>
        ) : (
          <>
            <PostOneAgain rows={p.againRows} night={p.night} onPick={p.onAgain} />
            {p.cover || p.canBeMembersOnly ? (
              <MoreToggle open={p.moreOpen} controls={moreId} night={p.night} onToggle={() => p.setMoreOpen(!p.moreOpen)} />
            ) : null}
            {p.moreOpen ? (
              <MorePanel
                id={moreId}
                night={p.night}
                cover={p.cover}
                coverInvalid={bad("cover")}
                errorId={errId}
                busy={p.busy}
                canBeMembersOnly={p.canBeMembersOnly}
                audience={bad("audience") ? { ...p.audience, invalidId: errId } : p.audience}
              />
            ) : null}
            {bad("cover") || bad("audience") ? <FieldError id={errId} night={p.night}>{failure?.message}</FieldError> : null}
          </>
        )}
      </div>
      {failure && failure.field === null ? <FieldError night={p.night}>{failure.message}</FieldError> : null}
    </>
  );

  const keyWords = p.editing ? (p.busy ? "Saving…" : "Save changes") : p.busy ? "Posting…" : "Post event";
  const visibility = p.audience.visibility;
  const line = p.inviteMissing
    ? REQUEST_COPY.pickOne
    : p.editing
      ? visibility === "members" // fail-open-scan: ok composer state: the line for the picked choice
        ? "Changes show for members right away."
        : "Changes show right away."
      : p.club ? `Posting as ${p.club.name}. Your name isn't on it.` : null;
  // Who gets a notice (Dec 9, 2026): src/components/events/new-event/who-hears.ts.
  const hears = p.editing || p.club ? whoHearsLine({ editing: p.editing, visibility }) : null;
  const footer = p.asking ? null : (
    <>
      <button
        type="button"
        aria-disabled={(!p.ready && !p.busy) || undefined}
        aria-busy={p.busy || undefined}
        onClick={() => {
          if (p.ready) p.onSubmit();
        }}
        // Off: the line key at the app's off strength; ready: the ink key (open call 8).
        className={vbButton({ variant: p.ready || p.busy ? "primary" : "secondary", block: true })}
      >
        {keyWords}
      </button>
      {line ? <p style={{ margin: "10px 0 0", fontSize: 12.5, lineHeight: "17px", textAlign: "center", color: t.muted }}>{line}</p> : null}
      {hears ? <p style={{ margin: "2px 0 0", fontSize: 12.5, lineHeight: "17px", textAlign: "center", color: t.muted }}>{hears}</p> : null}
    </>
  );

  // 16:9 like the card's picture, 1600 px wide at most.
  const cropper = p.cover?.pending ? (
    <ImageCropperModal
      src={p.cover.pending}
      aspect={16 / 9}
      shape="rect"
      outputMaxSize={1600}
      title="Adjust cover photo"
      onCancel={p.cover.cancelPick}
      onConfirm={(blob) => void p.cover?.upload(blob)}
      onError={(message) => p.cover?.failPick(message)}
    />
  ) : null;

  // Phone: the drawer steps aside while the cropper is up and comes back
  // when it closes (every field lives in NewEventSheet, so nothing is lost).
  // The cropper portals to <body>, under a modal drawer's layer it would get
  // no taps or focus, and a vaul drawer can't switch `modal` once mounted.
  if (p.phone && cropper) return cropper;

  return (
    <NewEventFrame
      title={p.editing ? "Edit event." : p.copying ? "Post again." : "New event."}
      night={p.night}
      phone={p.phone}
      busy={p.busy}
      onRequestClose={p.onRequestClose}
      onReturnFocus={returnFocus}
      footer={footer}
    >
      {body}
      {cropper}
    </NewEventFrame>
  );
}
