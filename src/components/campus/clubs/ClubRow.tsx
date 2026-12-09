"use client";

/**
 * One club as a flat row on a hairline (Clubs tab, direction D, Dec 8 2026):
 * the All clubs list and the "You're invited." rows. Build spec: the
 * clubs-tab SPEC.md, "All clubs" and "For you" item 1.
 *
 *   [mark] Name (Fraunces, wraps to 2 lines)        [slot 1] [slot 2]
 *          Meets Thu 7 PM · By request · 34 members
 *
 * The name is a link to the club's page, stretched over the whole row
 * (clubs-tab.css `.cl-row-link::after`), so a tap anywhere outside the
 * buttons opens the club; the buttons sit above that layer.
 *
 * The buttons are the club button's own taps (`useOrgControl`) and its own
 * button (`OrgControlButton`), in this tab's theme-following look, so no
 * join rule and no label is new here: every action comes from join-copy's
 * `orgRowView` / `orgFollowSlot`. What this file picks is only WHICH of them
 * fill the fixed slots:
 *   - phone: ONE slot. Follow / Following ✓ / Joined ✓ / Requested / Hidden.
 *     Join lives on the club page.
 *   - desktop: slot 1 the same follow slot; slot 2 a quiet Join or Request
 *     when the club offers one (nothing for invite only, members, requests).
 *   - invite: Accept invite and Decline (Decline needs the invite's id).
 */
import Link from "next/link";
import type { ReactElement } from "react";

import { ClubMark } from "@/components/campus/tonight/TonightBits";
import { ClubSeal } from "@/components/marks/ClubSeal";
import { OrgControlButton, useOrgControl, type ControlLook } from "@/components/orgs/OrgJoinControl";
import {
  ORG_COPY,
  orgFollowSlot,
  orgRowView,
  type OrgAction,
  type OrgControlChange,
  type OrgDisplayState,
  type OrgRelation,
} from "@/lib/orgs/join-copy";

import type { ClubsLayout } from "./ClubsViewSwitch";

import "./clubs-tab.css";

/** The tab's look: the shared set's small secondary and quiet buttons, following the theme. */
const TAB_LOOK: ControlLook = {
  filled: "secondary",
  outline: "secondary",
  quiet: "quiet",
  size: "sm",
  night: false,
  sub: { fontSize: 12, lineHeight: 1.4, color: "var(--ink-muted)" },
};

/** "Requested", as a status: the phone's one slot says where an ask stands. */
const REQUESTED: OrgAction = {
  kind: "status",
  label: ORG_COPY.buttons.requested,
  sub: null,
  tone: "quiet",
  disabled: true,
  href: null,
};

const FOLLOW_KINDS: ReadonlySet<OrgAction["kind"]> = new Set(["follow", "unfollow", "status", "sign_in"]);

/** Slot 1: the follow toggle, or where they stand ("Joined ✓", "Hidden"). */
function followSlotAction(rel: OrgRelation, phone: boolean): OrgAction | null {
  if (phone && rel.state === "requested") return REQUESTED;
  const fromRow = orgRowView(rel, "phone_row").actions.find((a) => FOLLOW_KINDS.has(a.kind));
  return fromRow ?? orgFollowSlot(rel).action;
}

/** Slot 2 (desktop): Join or Request, quiet; null when the club offers neither. */
function joinSlotAction(rel: OrgRelation): OrgAction | null {
  const a = orgRowView(rel, "card").actions.find((x) => x.kind === "join" || x.kind === "request");
  return a ? { ...a, tone: "quiet" } : null;
}

type ClubControlsMode = "phone" | "desktop" | "invite";

/** A row's buttons. `onChange` gets the state the tap was made from and the server's answer. */
function ClubControls({
  relation,
  mode,
  pendingInviteId = null,
  onChange,
  line = false,
}: {
  relation: OrgRelation;
  mode: ClubControlsMode;
  pendingInviteId?: string | null;
  onChange: (prevState: OrgDisplayState, next: OrgControlChange) => void;
  /** The phone's invite buttons take their own line under the name. */
  line?: boolean;
}): ReactElement | null {
  const { rel, gone, busyKey, press, offered } = useOrgControl({
    relation,
    source: "discover",
    pendingInviteId,
    onChange: (next) => onChange(relation.state, next),
  });

  let slots: Array<[string, OrgAction]>;
  if (mode === "invite") {
    // One loud button per row: Accept invite keeps the secondary look; the
    // rest (Decline) go quiet, as Join does beside Follow.
    slots = offered(orgRowView(rel, "card").actions).map((a, i) => [
      `invite-${i}`,
      a.kind === "accept" ? a : { ...a, tone: "quiet" },
    ]);
  } else {
    const one = followSlotAction(rel, mode === "phone");
    const two = mode === "desktop" ? joinSlotAction(rel) : null;
    slots = [];
    if (one) slots.push(["slot-1", one]);
    if (two) slots.push(["slot-2", two]);
  }
  if (slots.length === 0) return null;

  const button = ([key, a]: [string, OrgAction]) => (
    <OrgControlButton
      key={key}
      action={a}
      palette={TAB_LOOK}
      busy={busyKey === key}
      locked={gone || busyKey !== null}
      pressed={a.kind === "follow" || a.kind === "unfollow" ? a.kind === "unfollow" : undefined}
      fill="none"
      onPress={() => void press(a, key)}
    />
  );

  // Desktop rows keep slot 2's width even when it is empty (invite only, a
  // member, a sent request), so Follow / Joined ✓ sit in one column down the
  // whole list instead of jumping right on the rows without a Join.
  if (mode === "desktop") {
    const one = slots.find(([k]) => k === "slot-1");
    const two = slots.find(([k]) => k === "slot-2");
    return (
      <div className="cl-row-actions">
        {one ? button(one) : null}
        <span className="cl-slot-2">{two ? button(two) : null}</span>
      </div>
    );
  }

  return (
    <div className={line ? "cl-row-actions cl-row-actions--line" : "cl-row-actions"}>
      {slots.map(button)}
    </div>
  );
}

export type ClubRowProps = {
  layout: ClubsLayout;
  /** `verified` is the club's own column: the seal draws only when it is exactly true. */
  club: { id: string; handle: string; name: string; logo_url: string | null; verified?: boolean };
  /** The one meta line ("Meets Thu 7 PM · 34 members"), or the invite's line. */
  meta: string | null;
  relation: OrgRelation;
  onChange: (prevState: OrgDisplayState, next: OrgControlChange) => void;
  /** Set on an invite row: its buttons are Accept invite and Decline. */
  inviteId?: string | null;
};

/** The club's page. */
export function clubHref(handle: string): string {
  return `/orgs/${encodeURIComponent(handle)}`;
}

export function ClubRow({ layout, club, meta, relation, onChange, inviteId }: ClubRowProps): ReactElement {
  const invite = inviteId != null;
  const mode: ClubControlsMode = invite ? "invite" : layout;
  return (
    <div className="cl-row">
      <span className="cl-row-mark">
        <ClubMark org={club} size={layout === "desktop" ? 52 : 48} radius={12} />
      </span>
      <div className="cl-row-text">
        <h3 className="cl-row-name">
          <Link href={clubHref(club.handle)} className="cl-row-link">
            {club.name}
          </Link>
          <ClubSeal verified={club.verified} size={13} />
        </h3>
        {meta ? <p className="cl-row-meta">{meta}</p> : null}
      </div>
      <ClubControls
        relation={relation}
        mode={mode}
        pendingInviteId={inviteId ?? null}
        onChange={onChange}
        line={invite && layout === "phone"}
      />
    </div>
  );
}

/** A loading row: the mark's square and two bars, still. */
export function ClubRowSkeleton(): ReactElement {
  return (
    <div className="cl-skel" aria-hidden="true">
      <span className="cl-skel-mark" />
      <span className="cl-skel-bars">
        <span className="cl-skel-bar" />
        <span className="cl-skel-bar cl-skel-bar--short" />
      </span>
    </div>
  );
}
