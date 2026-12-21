"use client";

import { useRouter } from "next/navigation";
import type { CSSProperties, JSX, ReactNode } from "react";

import { CLUB_PAGE_LOOK, OrgControlButton, useOrgControl, type ControlLook } from "@/components/orgs/OrgJoinControl";
import { membershipBoxView, type OrgAction, type OrgRelation } from "@/lib/orgs/join-copy";

import { MyAttendanceLine } from "./MyAttendanceLine";

/**
 * The club page's button row and its one line (Franky, Oct 22, 2026: "I
 * don't want people to confuse following for request to join"; restyled
 * Dec 9, 2026, cohesion 2.4, after the SAE officer's walk).
 *
 * ONE ROW, ONE KEY. The way in (Join, Request to join, Accept, Verify, Sign
 * in) leads the row as the page's one primary button, Follow sits beside it
 * as the line, then Share page: the Clubs tab's order, and no more full-width
 * Follow fighting a small Join in a card under it. Under the row, one plain
 * line says where they stand ("Anyone at IU or Purdue can join.", "Request
 * sent. An officer will look at it.") with any second action (Cancel
 * request, Decline) beside it. A member gets a status line, not a giant
 * locked "Member ✓" button; leaving stays in the ⋯ menu.
 *
 * The words and actions are `membershipBoxView`'s and `orgFollowSlot`'s
 * (`join-copy.ts`, tested there): `follow` is the page's
 * OrgProfileJoinButton, which steps down to the line whenever the box has
 * a key of its own. The taps are `useOrgControl`'s, the same doors as every
 * other club control; each one refreshes the server render, so the row's
 * Follow catches up with a request that followed.
 *
 * Theme tokens throughout: the page is a night island.
 */

export type MembershipBoxInvite = {
  /** `ctx.pendingInvite.id`: Decline needs it. */
  id: string;
  /** `ctx.pendingInvite.expires_at`. */
  expiresAt: string;
  /** The page's `invitedByName` (`visibleInviterFirstName`); null reads "An officer". */
  inviterFirstName: string | null;
};

export type MembershipBoxProps = {
  /** The page's `relation` (never null here: the page draws its failure row instead). */
  relation: OrgRelation;
  /** The invite when `relation.state` is `invited`, else null. */
  invite: MembershipBoxInvite | null;
  /** The follow control (OrgProfileJoinButton). */
  follow: ReactNode;
  /** Share page's square, or null on a hidden club. */
  share: ReactNode;
};

/** "You're a member." under a member's row. */
export const MEMBER_LINE = "You're a member.";

export function MembershipBox({ relation, invite, follow, share }: MembershipBoxProps): JSX.Element {
  if (relation.state === "member") {
    // Under it, their own count this term (design call c, Dec 16, 2026):
    // "You've come to 3 of our events this term", nothing at 0.
    return (
      <>
        <div className="vibe-club-actions" style={{ alignItems: "center" }}>
          <p style={memberStyle}>
            <CheckGlyph />
            <span>{MEMBER_LINE}</span>
          </p>
          {share}
        </div>
        <MyAttendanceLine handle={relation.handle} />
      </>
    );
  }
  if (relation.state === "hidden") {
    return (
      <div className="vibe-club-actions">
        <div className="vibe-club-join">{follow}</div>
        {share}
      </div>
    );
  }
  return <Row relation={relation} invite={invite} follow={follow} share={share} />;
}

function Row({ relation, invite, follow, share }: MembershipBoxProps) {
  const router = useRouter();
  const { rel, gone, busyKey, press, offered } = useOrgControl({
    relation,
    source: "profile",
    pendingInviteId: invite?.id ?? null,
    onChange: () => router.refresh(),
  });
  const view = membershipBoxView(
    rel,
    invite ? { inviterFirstName: invite.inviterFirstName, expiresAt: invite.expiresAt } : null,
  );
  const actions = view ? offered(view.actions) : [];
  // join-copy gives at most one filled action: it leads the row.
  const key = actions.find((a) => a.tone === "filled") ?? null;
  const rest = actions.filter((a) => a !== key);

  const button = (a: OrgAction, k: string, fill: "equal" | "none") => (
    <OrgControlButton
      key={k}
      action={a}
      palette={LOOK}
      busy={busyKey === k}
      locked={gone || busyKey !== null}
      fill={fill}
      onPress={() => void press(a, k)}
    />
  );

  return (
    <>
      <div className="vibe-club-actions">
        {key ? <div style={{ display: "flex", minWidth: 0 }}>{button(key, "box-key", "equal")}</div> : null}
        {/* Signed out, the follow slot is a second door to the same sign-in
            page as the key: one row, one key (cohesion 2.4). */}
        {relation.state !== "signed_out" ? <div className="vibe-club-join">{follow}</div> : null}
        {share}
      </div>
      {/* Polite, so "Request sent…" is read out after the tap. A tap that
          made them a member: the refresh brings the member's row. */}
      {view ? (
        <div aria-live="polite" style={lineRowStyle}>
          <div style={{ flex: "1 1 200px", minWidth: 0 }}>
            <p style={lineStyle}>{view.line}</p>
            {view.sub ? <p style={subStyle}>{view.sub}</p> : null}
          </div>
          {rest.length > 0 ? (
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {rest.map((a, i) => button({ ...a, tone: "quiet" }, `box-${i}`, "none"))}
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

function CheckGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden style={{ flexShrink: 0 }}>
      <circle cx="8" cy="8" r="6.75" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M5.2 8.2l1.9 1.9 3.7-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

// ── Looks ───────────────────────────────────────────────────────────────────

const memberStyle: CSSProperties = {
  margin: 0,
  minHeight: 44,
  display: "flex",
  alignItems: "center",
  gap: 8,
  fontSize: 14,
  fontWeight: 600,
  color: "var(--ink-2)",
};

const lineRowStyle: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: "6px 12px",
  marginTop: 10,
};

const lineStyle: CSSProperties = {
  margin: 0,
  fontSize: 13.5,
  lineHeight: "19px",
  color: "var(--ink-2)",
  overflowWrap: "anywhere",
};

const subStyle: CSSProperties = {
  margin: "2px 0 0",
  fontSize: 12.5,
  lineHeight: "17px",
  color: "var(--ink-muted)",
};

/** The club page's look (OrgJoinControl.tsx), with this line's own fine print. */
const LOOK: ControlLook = { ...CLUB_PAGE_LOOK, sub: subStyle };

