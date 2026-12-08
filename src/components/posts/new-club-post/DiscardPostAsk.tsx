"use client";

/**
 * Asked before a typed post (or a picked photo) is thrown away: the New
 * event sheet's ask (SheetParts' DiscardAsk), in a post's words. Inside the
 * sheet, so it is never under it.
 */
import { palette } from "@/components/mobile/messages/v2-tokens";
import { vbButton } from "@/components/ui/vibe-button";

export function DiscardPostAsk({ night, onKeep, onDiscard }: { night: boolean; onKeep: () => void; onDiscard: () => void }) {
  const t = palette(night);
  return (
    <div role="alertdialog" aria-labelledby="new-club-post-discard" style={{ display: "flex", flexDirection: "column", gap: 10, padding: "18px 0 4px" }}>
      <p id="new-club-post-discard" style={{ margin: 0, fontSize: 16, fontWeight: 700, color: t.ink }}>
        Throw this post away?
      </p>
      <p style={{ margin: "0 0 6px", fontSize: 14, lineHeight: "20px", color: t.secondary }}>Nothing has been posted yet.</p>
      <button type="button" autoFocus onClick={onKeep} className={vbButton({ variant: "primary", block: true })}>
        Keep editing
      </button>
      <button type="button" onClick={onDiscard} className={vbButton({ variant: "danger", block: true })}>
        Throw away
      </button>
    </div>
  );
}
