"use client";

/**
 * The hand-over's two sheets (Dec 14, 2026; SPEC.md part B): the owner's
 * "Who should run Chess Club?", whose body moves from the officers to the
 * question about the one picked (one vaul sheet, never one closing as the
 * next opens, as MemberSheets.tsx), and the officer's one confirm before they
 * become the owner. They only collect the choice; HandoverBlock sends it.
 */
import { useState, type JSX } from "react";

import { LoadFailed, type LoadFailure } from "@/components/feedback/LoadFailed";
import { busyStyle, quietStyle } from "@/components/orgs/club-tool-styles";
import { vbButton } from "@/components/ui/vibe-button";

import { SheetLine } from "./MemberSheets";
import { HANDOVER_COPY, handoverName, handoverText } from "./handover-view";
import { mayBeAsked } from "./member-rules";
import { EmptyLine, ListSkeleton, PersonLine, SheetAction, ToolSheet, sheetRowStyle } from "./tools-ui";
import type { MemberRow, ToolsClub } from "./types";

export function AskOfficerSheet({
  club,
  officers,
  failure,
  onRetry,
  line,
  busy,
  onAsk,
  onClose,
}: {
  club: ToolsClub;
  officers: MemberRow[] | null;
  failure: LoadFailure | null;
  onRetry: () => void;
  /** A refused pick (their school email), said above the list: the owner can pick someone else. */
  line: string | null;
  busy: boolean;
  /** Sends it; true means back to the list, where `line` says why. */
  onAsk: (m: MemberRow) => Promise<boolean>;
  onClose: () => void;
}): JSX.Element {
  const [picked, setPicked] = useState<MemberRow | null>(null);

  if (picked) {
    const name = handoverName(picked, "this officer");
    return (
      <ToolSheet
        wrapTitle
        title={handoverText(HANDOVER_COPY.askTitle, { name, club: club.name })}
        note={HANDOVER_COPY.askNote}
        onClose={onClose}
      >
        <div style={{ padding: "4px 18px 12px" }}>
          <button
            type="button"
            disabled={busy}
            aria-busy={busy}
            onClick={() => void onAsk(picked).then((back) => back && setPicked(null))}
            className={vbButton({ variant: "primary", block: true, wrap: true })}
            style={{ overflowWrap: "anywhere" }}
          >
            {busy ? HANDOVER_COPY.working : handoverText(HANDOVER_COPY.ask, { name })}
          </button>
        </div>
        <SheetAction label={HANDOVER_COPY.cancel} bold disabled={busy} onClick={onClose} />
      </ToolSheet>
    );
  }

  return (
    <ToolSheet
      wrapTitle
      title={handoverText(HANDOVER_COPY.sheetTitle, { club: club.name })}
      note={HANDOVER_COPY.sheetNote}
      onClose={onClose}
    >
      <SheetLine line={line} />
      {officers === null ? (
        <div style={{ padding: "0 18px 12px" }}>
          {failure ? <LoadFailed compact failure={failure} onRetry={onRetry} /> : <ListSkeleton rows={2} />}
        </div>
      ) : officers.length === 0 ? (
        <EmptyLine>{HANDOVER_COPY.noOfficers}</EmptyLine>
      ) : (
        officers.map((m) => <OfficerChoice key={m.user_id} m={m} onPick={() => setPicked(m)} />)
      )}
      <SheetAction label={HANDOVER_COPY.cancel} bold onClick={onClose} />
    </ToolSheet>
  );
}

/** One officer, as Officers and titles shows them: photo, name, @handle and title. One who can't be asked says why. */
function OfficerChoice({ m, onPick }: { m: MemberRow; onPick: () => void }): JSX.Element {
  const person = <PersonLine name={m.name} handle={m.handle} avatarUrl={m.avatar_url} sub={m.title ?? undefined} />;
  const row = { ...sheetRowStyle, padding: "10px 18px", boxSizing: "border-box" } as const;
  if (mayBeAsked(m)) {
    return (
      <button type="button" onClick={onPick} style={{ ...row, cursor: "pointer" }}>
        {person}
      </button>
    );
  }
  return (
    <div style={{ ...row, cursor: "default" }}>
      <div style={busyStyle(true)}>{person}</div>
      {/* Its own line, under the name: next to the @handle it would be cut short on a phone. */}
      <p style={{ ...quietStyle, margin: "4px 0 0 52px", color: "var(--ink-2)" }}>{HANDOVER_COPY.needsEmail}</p>
    </div>
  );
}

/** "Become the owner of Chess Club?", once, before anything moves. */
export function BecomeOwnerSheet({
  clubName,
  busy,
  onConfirm,
  onClose,
}: {
  clubName: string;
  busy: boolean;
  onConfirm: () => void;
  onClose: () => void;
}): JSX.Element {
  return (
    <ToolSheet wrapTitle title={handoverText(HANDOVER_COPY.acceptTitle, { club: clubName })} onClose={onClose}>
      <div style={{ padding: "4px 18px 12px" }}>
        <button
          type="button"
          disabled={busy}
          aria-busy={busy}
          onClick={onConfirm}
          className={vbButton({ variant: "primary", block: true })}
        >
          {busy ? HANDOVER_COPY.working : HANDOVER_COPY.accept}
        </button>
      </div>
      <SheetAction label={HANDOVER_COPY.cancel} bold disabled={busy} onClick={onClose} />
    </ToolSheet>
  );
}
