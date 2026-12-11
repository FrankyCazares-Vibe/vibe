"use client";

/**
 * "+ More  Picture, who can see it, by request" (R5_1): the things almost
 * nobody sets (0 of 27 real events), kept one tap away. Open, it shows the
 * cover photo (today's pieces: pick, crop 16:9, upload, Change, Remove, the
 * same server rules), then "Who can see it" (Everyone, Members only, Clubs
 * you invite; Dec 11, 2026, design 4.1) with the invite picker under the
 * third, then the By request switch (off and explained under Members only).
 */
import { useId, useRef, type KeyboardEvent, type ReactNode } from "react";

import type { EventVisibility } from "@/components/events/members-only";
import { PlusIcon, Switch } from "@/components/mobile/messages/compose/CardSheet";
import { palette } from "@/components/mobile/messages/v2-tokens";
import { vbButton } from "@/components/ui/vibe-button";
import { REQUEST_COPY } from "@/lib/events/request-copy";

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
      <span style={{ fontSize: 13.5, color: t.muted }}>{REQUEST_COPY.moreHint}</span>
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
  canBeMembersOnly,
  audience,
}: {
  id: string;
  night: boolean;
  /** Null when the event has no club to store a picture under (an old event). */
  cover: EventCover | null;
  coverInvalid: boolean;
  errorId: string;
  busy: boolean;
  /** A club event: who can see it and By request are offered (an old club-less event stays Everyone). */
  canBeMembersOnly: boolean;
  audience: AudienceProps;
}) {
  const t = palette(night);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const pictureId = useId();
  const coverErrId = useId();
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
      {canBeMembersOnly ? <AudienceControls night={night} {...audience} /> : null}
    </div>
  );
}

/** What the sheet hands the audience controls: the choice, its line, By request, the picker. */
export type AudienceProps = {
  visibility: EventVisibility;
  onVisibility: (v: EventVisibility) => void;
  /** audienceHint(): the line under the choice. */
  hint: string;
  byRequest: boolean;
  onByRequest: (on: boolean) => void;
  /** admissionHint(): the line under the switch. */
  byRequestHint: string;
  /** InvitedClubsPicker, drawn only under "Clubs you invite". */
  picker: ReactNode;
  /** A refusal about who can see it (`eventFormFailure` field "audience"): its id, for aria. */
  invalidId?: string;
};

const CHOICES: readonly { value: EventVisibility; words: string }[] = [
  { value: "everyone", words: REQUEST_COPY.everyone },
  { value: "members", words: REQUEST_COPY.members },
  { value: "invited", words: REQUEST_COPY.invited },
];

/**
 * "Who can see it": three choices in one track (a radio group: arrows move
 * the choice, as a native one does), the line under it, the invite picker
 * under "Clubs you invite", then the By request switch. Under Members only
 * the switch is off and can't be turned on (members never ask), and its line
 * says so. Tokens only, so Night and Light both come from the palette.
 */
function AudienceControls({ night, visibility, onVisibility, hint, byRequest, onByRequest, byRequestHint, picker, invalidId }: AudienceProps & { night: boolean }) {
  const t = palette(night);
  const labelId = useId();
  const hintId = useId();
  const switchId = useId();
  const switchHintId = useId();
  const members = visibility === "members"; // fail-open-scan: ok composer state (the choice picked), not a stored event
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const at = CHOICES.findIndex((c) => c.value === visibility);
    const next = CHOICES[(at + step + CHOICES.length) % CHOICES.length];
    onVisibility(next.value);
    // Focus follows the choice, as a native radio group's does.
    const group = e.currentTarget;
    window.setTimeout(() => group.querySelector<HTMLButtonElement>(`[data-choice="${next.value}"]`)?.focus(), 0);
  };
  return (
    <>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <span id={labelId} style={{ fontSize: 12.5, fontWeight: 700, color: t.secondary }}>
          {REQUEST_COPY.whoCanSee}
        </span>
        <div
          role="radiogroup"
          aria-labelledby={labelId}
          aria-describedby={[hintId, invalidId].filter(Boolean).join(" ")}
          onKeyDown={onKey}
          style={{ display: "flex", gap: 4, padding: 3, borderRadius: 999, border: `1px solid ${t.fieldBorder}` }}
        >
          {CHOICES.map((c) => {
            const on = c.value === visibility;
            return (
              <button
                key={c.value}
                type="button"
                role="radio"
                aria-checked={on}
                tabIndex={on ? 0 : -1}
                data-choice={c.value}
                onClick={() => onVisibility(c.value)}
                style={{
                  flex: "1 1 0",
                  minWidth: 0,
                  minHeight: 44,
                  padding: "4px 6px",
                  borderRadius: 999,
                  border: "none",
                  background: on ? t.activeChip.bg : "transparent",
                  color: on ? t.activeChip.ink : t.ink,
                  fontFamily: "inherit",
                  fontSize: 13.5,
                  fontWeight: 700,
                  lineHeight: "16px",
                  cursor: "pointer",
                  WebkitTapHighlightColor: "transparent",
                }}
              >
                {c.words}
              </button>
            );
          })}
        </div>
        <span id={hintId} style={{ fontSize: 12.5, lineHeight: "17px", color: t.muted }}>
          {hint}
        </span>
      </div>
      {visibility === "invited" ? picker : null}
      <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <span id={switchId} style={{ flexGrow: 1, fontSize: 15, fontWeight: 600, color: members ? t.muted : t.ink }}>
            {REQUEST_COPY.byRequest}
          </span>
          {/* Under Members only: off, out of the tab order, and the line says why. */}
          <div inert={members || undefined} style={{ opacity: members ? 0.45 : 1 }}>
            <Switch on={byRequest && !members} labelledBy={switchId} describedBy={switchHintId} night={night} onToggle={() => onByRequest(!byRequest)} />
          </div>
        </div>
        <span id={switchHintId} style={{ fontSize: 12.5, lineHeight: "17px", color: t.muted }}>
          {byRequestHint}
        </span>
      </div>
    </>
  );
}
