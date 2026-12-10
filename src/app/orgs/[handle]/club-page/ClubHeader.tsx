import type { CSSProperties, ReactNode } from "react";

import { ClubSeal } from "@/components/marks/ClubSeal";
import { clubInitials, clubMarkPaint } from "@/lib/orgs/club-color";
import { ORG_COPY, audienceChip, policyChip } from "@/lib/orgs/join-copy";
import { meetingLine } from "@/lib/orgs/meeting-schedule";
import type { JoinPolicy } from "@/lib/orgs/join-state";
import { clubHasSeal } from "@/lib/profile/badge-marks";
import { CLUB_KIND_LABELS, clubKindsOf } from "@/lib/profile/club-kinds";

import type { ClubPageOrg } from "./types";

/**
 * The top of the club page (the club's view, wave 2, C9 items 2 and 3),
 * Instagram-style: the cover, the logo over its lower edge with the two
 * counts beside it, the name, @handle and chips, the bio, the first link,
 * and a chip row (who can join, when it meets, More about us). Server
 * rendered; the interactive bits (⋯ menu, switch chevron, More about us)
 * are handed in as nodes.
 */

/**
 * The cover: the club's 3:1 crop. Nothing sits on it since Oct 22, 2026: its
 * old + and Club tools are pills in the row under the bio (Franky: they made
 * no sense in the corner). No cover photo, no band (Dec 9, 2026, cohesion
 * 2.6): the empty grey strip with a hairline behind the logo is gone, and
 * the header starts right under the top bar.
 */
export function ClubCover({ org }: { org: ClubPageOrg }) {
  if (!org.banner_url) return null;
  return (
    <div
      className="vibe-club-cover"
      style={{
        background: `url(${JSON.stringify(org.banner_url)}) center/cover`,
        border: "1px solid rgba(var(--scrim-rgb),0.1)",
        boxShadow: "0 12px 40px rgba(0,0,0,0.4)",
      }}
    >
      <div
        aria-hidden
        style={{
          position: "absolute",
          inset: 0,
          background: "linear-gradient(180deg, rgba(0,0,0,0) 40%, rgba(0,0,0,0.55) 100%)",
        }}
      />
    </div>
  );
}

/** 'Open · anyone can join', 'By request · officers approve requests'… in
 *  the shared join copy's words (`policyChip` and the settings options). */
export function joinChipText(policy: JoinPolicy): string | null {
  const head = policyChip(policy);
  if (!head) return null;
  const option = ORG_COPY.whoCanJoinOptions[policy];
  const tail = policy === "open" ? option.label : option.sub;
  return `${head} · ${tail.charAt(0).toLowerCase()}${tail.slice(1)}`;
}

/**
 * A section's heading on the club page (Dec 9, 2026, cohesion 2.2): the
 * house heading the Clubs and Events tabs use ("Your clubs.", "Tonight."),
 * Fraunces at 20, with its period, in place of the old tracked-caps
 * eyebrows ("UP NEXT", "UPCOMING EVENTS"). `aside` sits at the right end of
 * the line (a count, Hide, New event). Shared by every section on the page.
 */
export function SectionHead({
  title,
  id,
  aside,
  level = 2,
  style,
}: {
  /** With its period: "Up next.", "Coming up.". */
  title: ReactNode;
  id?: string;
  aside?: ReactNode;
  level?: 2 | 3;
  style?: CSSProperties;
}) {
  const H = level === 2 ? "h2" : "h3";
  return (
    <div style={{ ...sectionHeadRowStyle, ...style }}>
      <H id={id} style={sectionHeadStyle}>
        {title}
      </H>
      {aside}
    </div>
  );
}

const sectionHeadRowStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 12,
  minWidth: 0,
  minHeight: 28,
};

const sectionHeadStyle: CSSProperties = {
  margin: 0,
  minWidth: 0,
  fontFamily: "var(--font-display)",
  fontSize: 20,
  fontWeight: 800,
  lineHeight: "24px",
  letterSpacing: "-0.01em",
  color: "var(--charcoal)",
  overflowWrap: "anywhere",
};

/** "34 Members": the number in the display face, the word in sentence case beside it. */
function Count({ n, one, many }: { n: number; one: string; many: string }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 0, minWidth: 0 }}>
      <span
        style={{
          fontFamily: "var(--font-display)",
          fontSize: 20,
          fontWeight: 800,
          lineHeight: "24px",
          color: "var(--charcoal)",
          fontVariantNumeric: "tabular-nums",
        }}
      >
        {n.toLocaleString("en-US")}
      </span>
      <span style={{ fontSize: 12.5, fontWeight: 600, lineHeight: "17px", color: "var(--ink-2)" }}>
        {n === 1 ? one : many}
      </span>
    </div>
  );
}

function ChipPill({ children, icon }: { children: ReactNode; icon?: ReactNode }) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        minHeight: 30,
        maxWidth: "100%",
        boxSizing: "border-box",
        padding: "5px 12px",
        borderRadius: 999,
        border: "1px solid var(--hairline)",
        background: "transparent",
        color: "var(--ink-2)",
        fontSize: 12.5,
        fontWeight: 600,
        lineHeight: 1.3,
        overflowWrap: "anywhere",
      }}
    >
      {icon}
      <span style={{ minWidth: 0 }}>{children}</span>
    </span>
  );
}

/**
 * The club's kinds as one quiet line ("Sports & fitness · Just for fun"),
 * Dec 10, 2026. Read from the club's public `tags` when the page's row
 * carries them; old non-kind tags never show. Null with none.
 */
export function clubKindsLine(org: unknown): string | null {
  const tags = org && typeof org === "object" ? (org as { tags?: unknown }).tags : undefined;
  const kinds = clubKindsOf(tags);
  return kinds.length > 0 ? kinds.map((k) => CLUB_KIND_LABELS[k]).join(" · ") : null;
}

/**
 * The header. `menu` is the ⋯ OrgMenu (end of the name row, as before),
 * `switcher` the officers' chevron after the name (phones only), and
 * `moreAboutUs` the More about us button, which closes the chip row.
 */
export function ClubHeader({
  org,
  invited,
  showJoinChip,
  showDormant,
  menu,
  switcher,
  moreAboutUs,
}: {
  org: ClubPageOrg;
  /** The viewer has a live invite: the "Invited you" chip. */
  invited: boolean;
  /**
   * The "Open · anyone can join" chip. Off for anyone the Membership box
   * speaks to (Dec 9, 2026, cohesion 2.4): the box says the rule that holds
   * for THEM ("You're visiting from another campus, so officers approve"),
   * and a chip saying the club's general rule above it read as a
   * contradiction. Members and officers keep it.
   */
  showJoinChip: boolean;
  /**
   * The Dormant chip, for the owner and officers only (Dec 9, 2026, C12): a
   * dead-looking badge hurt the club in front of the students it's trying
   * to reach. It nudges the people who can fix it, in a token colour.
   */
  showDormant: boolean;
  menu?: ReactNode;
  switcher?: ReactNode;
  moreAboutUs?: ReactNode;
}) {
  const audience = audienceChip(org.audience);
  const joinChip = showJoinChip ? joinChipText(org.join_policy) : null;
  const schedule = meetingLine(org.meeting_day, org.meeting_start_min);
  const meetingChip = schedule
    ? `${schedule}${org.meeting_place ? ` · ${org.meeting_place}` : ""}`
    : org.meeting_time;
  const firstLink = org.links?.[0] ?? null;
  const kindsLine = clubKindsLine(org);
  return (
    <header style={{ minWidth: 0 }}>
      {/* With no cover the logo doesn't climb over one: it sits under the
          top bar (the class's negative margin is for the cover's edge). */}
      <div className="vibe-club-id" style={org.banner_url ? undefined : { marginTop: 4 }}>
        <div
          className="vibe-club-logo"
          style={{
            // The club's one colour (club-color.ts), the Clubs tab's, under
            // the logo or behind the initials.
            background: clubMarkPaint(org.id, org.logo_url),
            border: "1px solid rgba(var(--scrim-rgb),0.18)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontFamily: "var(--font-display)",
            fontWeight: 800,
            fontSize: 30,
            color: "var(--charcoal)",
            boxShadow: org.banner_url ? "0 0 0 3px rgba(0,0,0,0.35), 0 12px 32px rgba(0,0,0,0.45)" : "none",
          }}
        >
          {!org.logo_url ? clubInitials(org.name) : null}
        </div>
        {/* A count that is null (unknown, or under 5 for this viewer) is
            left out, never shown as 0. */}
        <div className="vibe-club-counts">
          {org.follower_count !== null ? <Count n={org.follower_count} one="Follower" many="Followers" /> : null}
          {org.member_count !== null ? <Count n={org.member_count} one="Member" many="Members" /> : null}
        </div>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 14, minWidth: 0 }}>
        <h1
          style={{
            margin: 0,
            flex: "0 1 auto",
            minWidth: 0,
            fontFamily: "var(--font-display)",
            fontSize: "clamp(24px, 6.4vw, 34px)",
            fontWeight: 900,
            letterSpacing: "-0.02em",
            lineHeight: 1.15,
            color: "var(--charcoal)",
            overflowWrap: "anywhere",
          }}
        >
          {org.name}
        </h1>
        {switcher}
        <span style={{ flex: 1 }} />
        {menu}
      </div>

      {/* @handle, Verified, and the chips that say something about this
          club or this viewer: audience, Hidden, Invited you, Dormant. */}
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6, marginTop: 6, minWidth: 0 }}>
        <span
          style={{
            fontSize: 13.5,
            color: "var(--ink-muted)",
            maxWidth: "100%",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          @{org.handle}
        </span>
        {clubHasSeal(org.verified) ? <VerifiedBadge /> : null}
        {audience ? <Chip>{audience}</Chip> : null}
        {org.hidden ? <Chip>{ORG_COPY.meta.hidden}</Chip> : null}
        {invited ? <Chip tone="coral">{ORG_COPY.chips.invitedYou}</Chip> : null}
        {showDormant && org.dormant ? <Chip>Dormant</Chip> : null}
      </div>

      {kindsLine ? (
        <p style={{ margin: "6px 0 0", fontSize: 13.5, fontWeight: 600, lineHeight: "18px", color: "var(--ink-2)", overflowWrap: "anywhere" }}>
          <span style={visuallyHidden}>Kind of club: </span>
          {kindsLine}
        </p>
      ) : null}

      {org.description ? (
        <p
          style={{
            margin: "10px 0 0",
            fontSize: 15,
            lineHeight: 1.5,
            color: "var(--ink-body)",
            whiteSpace: "pre-line",
            overflowWrap: "anywhere",
          }}
        >
          {org.description}
        </p>
      ) : null}

      {firstLink ? (
        <a
          href={firstLink.url}
          target="_blank"
          rel="noopener noreferrer"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            minHeight: 44,
            maxWidth: "100%",
            color: "var(--charcoal)",
            fontSize: 14,
            fontWeight: 600,
            textDecoration: "none",
            overflowWrap: "anywhere",
          }}
        >
          <LinkGlyph />
          <span style={{ minWidth: 0, textDecoration: "underline", textUnderlineOffset: 3, textDecorationColor: "var(--hairline)" }}>
            {firstLink.label}
          </span>
        </a>
      ) : null}

      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, marginTop: firstLink ? 2 : 12 }}>
        {joinChip ? (
          <ChipPill icon={org.join_policy === "open" ? null : <LockGlyph size={10} />}>{joinChip}</ChipPill>
        ) : null}
        {/* The club's own words, so a clock marks them as when it meets and
            they can't pass for one of the page's own chips ("Anyone can
            join", "Verified by Vibe"): security pass L2. With a set day
            (the Clubs tab, Dec 8 2026) the chip is "Thursdays · 7 PM" and
            the place; without one, the free line as before. */}
        {meetingChip ? (
          <ChipPill icon={<ClockGlyph />}>
            <span style={visuallyHidden}>Meets </span>
            {meetingChip}
          </ChipPill>
        ) : null}
        {moreAboutUs}
      </div>
    </header>
  );
}

/**
 * The club's gold seal and "Verified by Vibe" (src/lib/profile/badge-marks.ts),
 * in a pill like the page's other chips. The club page is a Night island,
 * so the `--club-seal` token is the Night gold here in both looks.
 */
export function VerifiedBadge() {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        padding: "3px 9px 3px 6px",
        borderRadius: 999,
        background: "rgba(240,180,90,0.14)",
        border: "1px solid rgba(240,180,90,0.45)",
        flexShrink: 0,
      }}
    >
      <ClubSeal verified label size={12} />
    </span>
  );
}

/**
 * A small fact chip after the @handle ("IU only", "Hidden", "Invited you",
 * "Dormant"): sentence case in theme tokens (Dec 9, 2026, cohesion 2.2 and
 * C12), no more tracked caps in four hard-coded colours. Coral only for the
 * one that is news to this viewer, the invite.
 */
function Chip({ tone = "neutral", children }: { tone?: "neutral" | "coral"; children: ReactNode }) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 4,
        padding: "2px 9px",
        borderRadius: 999,
        fontSize: 12,
        fontWeight: 600,
        lineHeight: "18px",
        color: tone === "coral" ? "var(--coral)" : "var(--ink-2)",
        background: "rgba(var(--scrim-rgb),0.06)",
        border: `1px solid ${tone === "coral" ? "var(--coral)" : "var(--hairline)"}`,
        flexShrink: 0,
      }}
    >
      {children}
    </span>
  );
}

const visuallyHidden: CSSProperties = {
  position: "absolute",
  width: 1,
  height: 1,
  overflow: "hidden",
  clip: "rect(0 0 0 0)",
  whiteSpace: "nowrap",
};

function ClockGlyph() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" aria-hidden style={{ flexShrink: 0 }}>
      <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <path d="M8 4.5V8l2.4 1.6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

/** The padlock the join chip and the join-policy notice share. */
export function LockGlyph({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden>
      <path
        fill="currentColor"
        d="M8 1a3 3 0 0 0-3 3v2H4.25A1.25 1.25 0 0 0 3 7.25v6.5C3 14.44 3.56 15 4.25 15h7.5c.69 0 1.25-.56 1.25-1.25v-6.5C13 6.56 12.44 6 11.75 6H11V4a3 3 0 0 0-3-3zm0 1.5A1.5 1.5 0 0 1 9.5 4v2h-3V4A1.5 1.5 0 0 1 8 2.5z"
      />
    </svg>
  );
}

function LinkGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden style={{ flexShrink: 0, color: "var(--ink-muted)" }}>
      <path
        d="M6.5 9.5l3-3M7 4.5l1.2-1.2a2.5 2.5 0 0 1 3.5 3.5L10.5 8M9 11.5l-1.2 1.2a2.5 2.5 0 0 1-3.5-3.5L5.5 8"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}
