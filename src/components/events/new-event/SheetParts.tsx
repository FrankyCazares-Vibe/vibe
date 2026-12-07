"use client";

/**
 * The New event sheet's smaller pieces: "Post one again" (R5_1), the club's
 * last places under the place field, the club picker for the computer's
 * Campus → Events door (the only door with 2+ clubs), the ask before a
 * typed event is thrown away, and the line a refusal puts under its part.
 */
import type { ReactNode } from "react";

import { ClubMark } from "@/components/campus/tonight/TonightBits";
import { ClubSeal } from "@/components/marks/ClubSeal";
import { palette } from "@/components/mobile/messages/v2-tokens";
import { vbButton } from "@/components/ui/vibe-button";
import type { AgainRow } from "@/lib/events/new-event-form";

import type { EligibleOrg } from "./types";

const CHIP_LINE = "rgba(var(--scrim-rgb),0.16)";

export function PostOneAgain({ rows, night, onPick }: { rows: AgainRow[]; night: boolean; onPick: (row: AgainRow) => void }) {
  const t = palette(night);
  if (!rows.length) return null;
  return (
    <div role="group" aria-label="Post one again" style={{ flexShrink: 0, marginTop: 14 }}>
      <div aria-hidden="true" style={{ fontSize: 12.5, fontWeight: 700, color: t.secondary }}>
        Post one again
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 8 }}>
        {rows.map((r) => (
          <button
            key={r.title}
            type="button"
            aria-label={r.spoken}
            onClick={() => onPick(r)}
            style={{ minHeight: 52, padding: "6px 18px", boxSizing: "border-box", borderRadius: 999, border: `1px solid ${CHIP_LINE}`, background: "transparent", color: t.ink, fontFamily: "inherit", textAlign: "left", display: "flex", flexDirection: "column", justifyContent: "center", gap: 1, cursor: "pointer", WebkitTapHighlightColor: "transparent" }}
          >
            <span style={{ fontSize: 14.5, fontWeight: 700, lineHeight: "19px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: "100%" }}>{r.title}</span>
            {r.line ? <span style={{ fontSize: 12.5, fontWeight: 500, lineHeight: "16px", color: t.muted, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: "100%" }}>{r.line}</span> : null}
          </button>
        ))}
      </div>
    </div>
  );
}

/** The club's last places, one tap each, under the place typed on the card. */
export function PlaceChips({ places, night, onPick }: { places: string[]; night: boolean; onPick: (place: string) => void }) {
  const t = palette(night);
  if (!places.length) return null;
  return (
    <div role="group" aria-label="The club's last places" style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 6 }}>
      {places.map((p) => (
        <button
          key={p}
          type="button"
          // Keeps the place field focused, so the keyboard stays up for an edit after the tap.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onPick(p)}
          style={{ minHeight: 32, maxWidth: "100%", padding: "0 12px", boxSizing: "border-box", borderRadius: 999, border: `1px solid ${CHIP_LINE}`, background: "transparent", color: t.secondary, fontFamily: "inherit", fontSize: 13, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", cursor: "pointer" }}
        >
          {p}
        </button>
      ))}
    </div>
  );
}

/** "Canal Run Club ▾": the seal row as a picker of the officer's checked clubs. */
export function ClubPicker({ orgs, value, disabled, onChange }: { orgs: EligibleOrg[]; value: string; disabled: boolean; onChange: (id: string) => void }) {
  const org = orgs.find((o) => o.id === value) ?? orgs[0];
  if (!org) return null;
  return (
    <label style={{ position: "relative", display: "flex", alignItems: "center", gap: 9, minWidth: 0, minHeight: 32, cursor: disabled ? "default" : "pointer" }}>
      <ClubMark org={{ id: org.id, name: org.name, logo_url: org.logo_url ?? null }} size={26} radius={8} />
      <span style={{ minWidth: 0, fontSize: 14.5, fontWeight: 700, letterSpacing: -0.1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{org.name}</span>
      <ClubSeal verified={org.verified} size={12} />
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0, opacity: 0.7 }}>
        <path d="M6 9l6 6 6-6" />
      </svg>
      <select
        aria-label="Club"
        value={org.id}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        style={{ position: "absolute", inset: 0, width: "100%", height: "100%", opacity: 0, fontSize: 16, cursor: "inherit" }}
      >
        {orgs.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Asked before a typed event (or an edit's changes) is thrown away. Inside the sheet, so it is never under it. */
export function DiscardAsk({ editing, night, onKeep, onDiscard }: { editing: boolean; night: boolean; onKeep: () => void; onDiscard: () => void }) {
  const t = palette(night);
  return (
    <div role="alertdialog" aria-labelledby="new-event-discard" style={{ display: "flex", flexDirection: "column", gap: 10, padding: "18px 0 4px" }}>
      <p id="new-event-discard" style={{ margin: 0, fontSize: 16, fontWeight: 700, color: t.ink }}>
        {editing ? "Throw away your changes?" : "Throw this event away?"}
      </p>
      <p style={{ margin: "0 0 6px", fontSize: 14, lineHeight: "20px", color: t.secondary }}>
        {editing ? "The event stays as it was." : "Nothing has been posted yet."}
      </p>
      <button type="button" autoFocus onClick={onKeep} className={vbButton({ variant: "primary", block: true })}>
        Keep editing
      </button>
      <button type="button" onClick={onDiscard} className={vbButton({ variant: "danger", block: true })}>
        Throw away
      </button>
    </div>
  );
}

/** A refusal's line, under the part of the card it is about. */
export function FieldError({ id, night, children }: { id?: string; night: boolean; children: ReactNode }) {
  const t = palette(night);
  return (
    <div id={id} role="alert" style={{ marginTop: 8, fontSize: 12.5, lineHeight: "17px", fontWeight: 600, color: t.coralText }}>
      {children}
    </div>
  );
}
