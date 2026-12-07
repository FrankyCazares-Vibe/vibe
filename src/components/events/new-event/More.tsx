"use client";

/**
 * "+ More  Picture, members only" (R5_1): the two things almost nobody sets
 * (0 of 27 real events), kept one tap away. Open, it shows the cover photo
 * (today's pieces: pick, crop 16:9, upload, Change, Remove, the same server
 * rules) and the Members only switch (Everyone by default; on, the card
 * shows the "Members only" chip).
 */
import { useId, useRef } from "react";

import { visibilityHint, MEMBERS_ONLY_COPY } from "@/components/events/members-only";
import { PlusIcon, Switch } from "@/components/mobile/messages/compose/CardSheet";
import { palette } from "@/components/mobile/messages/v2-tokens";
import { vbButton } from "@/components/ui/vibe-button";

import type { EventCover } from "./use-event-cover";

export function MoreToggle({ open, controls, night, onToggle }: { open: boolean; controls: string; night: boolean; onToggle: () => void }) {
  const t = palette(night);
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={controls}
      onClick={onToggle}
      style={{ flexShrink: 0, alignSelf: "flex-start", marginTop: 4, minHeight: 48, padding: "0 2px", border: "none", background: "transparent", color: t.secondary, fontFamily: "inherit", display: "flex", alignItems: "center", gap: 8, cursor: "pointer", WebkitTapHighlightColor: "transparent" }}
    >
      <span style={{ display: "flex", transform: open ? "rotate(45deg)" : undefined, transition: "transform 160ms ease" }}>
        <PlusIcon size={15} />
      </span>
      <span style={{ fontSize: 15, fontWeight: 700 }}>More</span>
      <span style={{ fontSize: 13.5, color: t.muted }}>Picture, members only</span>
    </button>
  );
}

export function MorePanel({
  id,
  night,
  cover,
  coverInvalid,
  errorId,
  busy,
  membersOnly,
  canBeMembersOnly,
  clubName,
  flipping,
  onMembersOnly,
}: {
  id: string;
  night: boolean;
  /** Null when the event has no club to store a picture under (an old event). */
  cover: EventCover | null;
  coverInvalid: boolean;
  errorId: string;
  busy: boolean;
  membersOnly: boolean;
  canBeMembersOnly: boolean;
  clubName: string | null;
  /** An edit turning a public event members-only: the line also says the RSVPs that come off. */
  flipping: boolean;
  onMembersOnly: (on: boolean) => void;
}) {
  const t = palette(night);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const pictureId = useId();
  const coverErrId = useId();
  const switchId = useId();
  const hintId = useId();
  // The picture itself shows on the card above, where members will see it.
  const preview = cover?.preview ?? null;
  const describedBy = [coverInvalid ? errorId : null, cover?.error ? coverErrId : null].filter(Boolean).join(" ") || undefined;

  return (
    <div id={id} style={{ display: "flex", flexDirection: "column", gap: 14, marginTop: 2 }}>
      {cover ? (
        <div role="group" aria-labelledby={pictureId} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <span id={pictureId} style={{ fontSize: 12.5, fontWeight: 700, color: t.secondary }}>
            Picture
          </span>
          <input
            ref={inputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            tabIndex={-1}
            aria-hidden
            style={{ display: "none" }}
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              // Cleared, so picking the same photo again still fires.
              e.target.value = "";
              if (f) cover.pick(f);
            }}
          />
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              aria-disabled={busy || cover.uploading || undefined}
              aria-busy={cover.uploading || undefined}
              aria-describedby={describedBy}
              disabled={busy || cover.uploading}
              className={vbButton({ variant: "secondary", size: "sm" })}
            >
              {cover.uploading ? "Uploading…" : preview ? "Change" : "Add a picture"}
            </button>
            {preview ? (
              // Live while a photo uploads: a stalled upload would otherwise hold the key.
              <button type="button" onClick={cover.remove} disabled={busy} className={vbButton({ variant: "quiet", size: "sm" })}>
                Remove
              </button>
            ) : null}
          </div>
          <span role="status" style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap" }}>
            {cover.uploading ? "Uploading the cover photo" : ""}
          </span>
          {cover.error ? (
            <div id={coverErrId} role="alert" style={{ fontSize: 12.5, lineHeight: "17px", color: t.coralText }}>
              {cover.error}
            </div>
          ) : null}
        </div>
      ) : null}
      {canBeMembersOnly ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <span id={switchId} style={{ flexGrow: 1, fontSize: 15, fontWeight: 600, color: t.ink }}>
              {MEMBERS_ONLY_COPY.members}
            </span>
            <Switch on={membersOnly} labelledBy={switchId} describedBy={hintId} night={night} onToggle={() => onMembersOnly(!membersOnly)} />
          </div>
          <span id={hintId} style={{ fontSize: 12.5, lineHeight: "17px", color: t.muted }}>
            {membersOnly ? visibilityHint(clubName, flipping) : `${MEMBERS_ONLY_COPY.everyone} can see it.`}
          </span>
        </div>
      ) : null}
    </div>
  );
}
