"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type CSSProperties } from "react";

import {
  asLoadFailure,
  LoadFailed,
  type LoadFailure,
} from "@/components/feedback/LoadFailed";
import { OrgJoinControl } from "@/components/orgs/OrgJoinControl";
import { vbButton } from "@/components/ui/vibe-button";
import { vibeRequest } from "@/lib/feedback/request";
import { toast } from "@/lib/feedback/toast";
import { channelsGateCopy, type BoardCard, type OrgRelation } from "@/lib/orgs/join-copy";

import { SectionHead } from "./club-page/ClubHeader";

type Channel = {
  id: string;
  name: string;
  topic: string | null;
  is_private: boolean;
  pinned: boolean | null;
  position: number | null;
};

/**
 * Lists the org's visible channels, grouped by Public / Private.
 * RLS filters out private channels the viewer can't see (non-staff /
 * non-members).
 *
 * For members: "+ Join all public" button at the top idempotently
 *   subscribes them to every non-private channel via the
 *   /channels/subscribe-public endpoint. Useful for users who joined
 *   before the auto-subscribe wiring or want to (re-)pick up newer
 *   public channels.
 *
 * For non-members: the card shows its heading and one line from
 *   `channelsGateCopy` ("Chats are for members." plus what they can do about
 *   it), with the one membership control worth offering inline (Join on an
 *   open club, Request to join on a request club). It never asks for the list:
 *   the route answers non-members 403 `members_only`, so fetching anyway only
 *   ever painted a red failure line.
 *
 * `relation` null means the page couldn't load the viewer's membership. That
 *   is a failure, not a non-member, so it renders LoadFailed and still never
 *   fetches.
 */
export function ChannelsSection({
  orgHandle,
  relation,
}: {
  orgHandle: string;
  relation: OrgRelation | null;
}) {
  const router = useRouter();
  const viewerIsMember = relation?.state === "member";
  const [channels, setChannels] = useState<Channel[] | null>(null);
  // A failed read is not an org without channels: it renders as the failure
  // line, never "No channels here yet."
  const [loadErr, setLoadErr] = useState<LoadFailure | null>(null);
  const [loadKey, setLoadKey] = useState(0);
  const [subscribing, setSubscribing] = useState(false);

  useEffect(() => {
    if (!viewerIsMember) return;
    let cancelled = false;
    (async () => {
      const r = await vibeRequest<{ channels?: Channel[] }>(
        `/api/orgs/${encodeURIComponent(orgHandle)}/channels`,
        {
          cache: "no-store",
          quiet: true,
          failure: "Couldn't load this club's rooms.",
        },
      );
      if (cancelled) return;
      if (r.ok && Array.isArray(r.data.channels)) {
        setLoadErr(null);
        setChannels(r.data.channels);
      } else {
        setLoadErr(asLoadFailure(r, "Couldn't load this club's rooms."));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [orgHandle, loadKey, viewerIsMember]);

  const joinAllPublic = useCallback(async () => {
    if (subscribing) return;
    setSubscribing(true);
    try {
      const r = await fetch(
        `/api/orgs/${encodeURIComponent(orgHandle)}/channels/subscribe-public`,
        { method: "POST" },
      );
      const j = await r.json();
      if (!r.ok || !j?.ok) throw new Error(j?.error ?? "Failed");
      const n = typeof j.subscribed === "number" ? j.subscribed : 0;
      // The app's one toast (Dec 9, 2026, cohesion 3.4), not a local pill.
      toast({
        message: n === 0 ? "You're already in every public room." : `Joined ${n} room${n === 1 ? "" : "s"}.`,
        tone: "info",
      });
    } catch (e) {
      toast({ message: e instanceof Error && e.message !== "Failed" ? e.message : "Couldn't join the rooms.", tone: "error" });
    } finally {
      setSubscribing(false);
    }
  }, [orgHandle, subscribing]);

  const publicChannels =
    channels?.filter((c) => !c.is_private).sort(sortChannels) ?? [];
  const privateChannels =
    channels?.filter((c) => c.is_private).sort(sortChannels) ?? [];

  // Null for a member (and for a failed relation, handled first below).
  const gate = relation ? channelsGateCopy(relation) : null;

  return (
    <section aria-labelledby={`org-${orgHandle}-rooms`}>
      {/* "Rooms." (Dec 9, 2026, cohesion 2.2 and 2.9): the house heading,
          and the word the Messages tab uses, not "CHANNELS". */}
      <SectionHead
        id={`org-${orgHandle}-rooms`}
        title="Rooms."
        style={{ marginBottom: 6 }}
        aside={
          viewerIsMember && publicChannels.length > 0 ? (
            <button
              type="button"
              onClick={() => void joinAllPublic()}
              disabled={subscribing}
              aria-busy={subscribing}
              // The line, not the key: the club page keeps one (+ Post for
              // officers, the way in for everyone else).
              className={vbButton({ variant: "secondary", size: "sm" })}
            >
              {subscribing ? "Joining…" : "Join all public"}
            </button>
          ) : null
        }
      />

      {relation === null ? (
        <LoadFailed
          tone="dark"
          failure={{ message: "Couldn't load this club's rooms." }}
          onRetry={() => router.refresh()}
        />
      ) : !viewerIsMember ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <p
            style={lineStyle}
          >
            {gate?.line}
          </p>
          {gate?.inline ? (
            <OrgJoinControl
              variant="header"
              axis="membership"
              source="profile"
              relation={relation}
              onChange={() => router.refresh()}
            />
          ) : null}
        </div>
      ) : channels === null && loadErr ? (
        <LoadFailed
          tone="dark"
          failure={loadErr}
          onRetry={() => {
            setLoadErr(null);
            setLoadKey((k) => k + 1);
          }}
        />
      ) : channels === null ? (
        <Skeleton />
      ) : channels.length === 0 ? (
        <p
          style={lineStyle}
        >
          No rooms here yet.
        </p>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          {publicChannels.length > 0 ? (
            <ChannelGroup
              label="Public"
              channels={publicChannels}
            />
          ) : null}
          {privateChannels.length > 0 ? (
            <ChannelGroup
              label="Private"
              channels={privateChannels}
            />
          ) : null}
        </div>
      )}
    </section>
  );
}

const lineStyle: CSSProperties = {
  margin: 0,
  padding: "8px 0",
  color: "var(--ink-2)",
  fontSize: 14,
  lineHeight: "20px",
};

function ChannelGroup({ label, channels }: { label: string; channels: Channel[] }) {
  return (
    <div>
      <h3 style={groupHeadStyle}>{label}</h3>
      <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {channels.map((c, i) => (
          <li key={c.id} style={i > 0 ? { borderTop: "1px solid var(--hairline)" } : undefined}>
            <ChannelRow channel={c} />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** "Public", "Private": the Events tab's small sub-head, not tracked caps. */
const groupHeadStyle: CSSProperties = {
  margin: "8px 0 0",
  fontSize: 12.5,
  fontWeight: 700,
  lineHeight: "17px",
  color: "var(--ink-2)",
};

/**
 * One room as a row on a hairline (Dec 9, 2026, cohesion 2.9 and 2.12): a
 * neutral token tile with # or a lock (no more lavender and sky glass), the
 * name, its topic, a chevron. It opens the room itself, `/messages?channel=`,
 * as the Board card and the + sheet do, not the old campus chat tab.
 */
function ChannelRow({ channel }: { channel: Channel }) {
  const href = `/messages?channel=${encodeURIComponent(channel.id)}`;
  return (
    <Link href={href} className="vibe-press" style={roomRowStyle}>
      <span aria-hidden style={roomTileStyle}>
        {channel.is_private ? (
          <svg width="14" height="14" viewBox="0 0 12 12" fill="none" aria-hidden>
            <rect x="2.5" y="5" width="7" height="5" rx="1" stroke="currentColor" strokeWidth="1.2" fill="none" />
            <path d="M4 5V3.6a2 2 0 1 1 4 0V5" stroke="currentColor" strokeWidth="1.2" fill="none" strokeLinecap="round" />
          </svg>
        ) : (
          "#"
        )}
      </span>
      <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
        <span style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
          <span style={roomNameStyle}>{channel.name}</span>
          {channel.pinned ? <span style={pinnedStyle}>Pinned</span> : null}
        </span>
        {channel.topic ? <span style={roomTopicStyle}>{channel.topic}</span> : null}
      </span>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden style={{ flexShrink: 0, color: "var(--ink-muted)" }}>
        <path d="M6 3.5L10.5 8 6 12.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </Link>
  );
}

const roomRowStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 12,
  minHeight: 44,
  padding: "10px 0",
  color: "var(--charcoal)",
  textDecoration: "none",
  WebkitTapHighlightColor: "transparent",
};

const roomTileStyle: CSSProperties = {
  width: 36,
  height: 36,
  borderRadius: 10,
  flexShrink: 0,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  background: "rgba(var(--scrim-rgb),0.08)",
  color: "var(--ink-2)",
  fontFamily: "var(--font-body)",
  fontWeight: 800,
  fontSize: 15,
};

const roomNameStyle: CSSProperties = {
  minWidth: 0,
  fontSize: 15,
  fontWeight: 700,
  lineHeight: "20px",
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
};

const roomTopicStyle: CSSProperties = {
  fontSize: 13,
  lineHeight: "18px",
  color: "var(--ink-2)",
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
};

const pinnedStyle: CSSProperties = {
  flexShrink: 0,
  padding: "0 7px",
  borderRadius: 999,
  border: "1px solid var(--hairline)",
  color: "var(--ink-2)",
  fontSize: 11.5,
  fontWeight: 600,
  lineHeight: "18px",
};

function sortChannels(a: Channel, b: Channel): number {
  // Pinned first, then by position, then alphabetical.
  if (!!b.pinned !== !!a.pinned) return Number(!!b.pinned) - Number(!!a.pinned);
  const ap = a.position ?? 1000;
  const bp = b.position ?? 1000;
  if (ap !== bp) return ap - bp;
  return a.name.localeCompare(b.name);
}

function Skeleton() {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          style={{ height: 44, borderRadius: 10, background: "rgba(var(--scrim-rgb),0.05)" }}
        />
      ))}
    </div>
  );
}

/**
 * The club's Announcement Board card (club model, Franky's calls of Oct 16).
 * The page decides which card, if any, with `boardCardView`: members get
 * Open, followers the database lets in get Read the Board, a visitor whom
 * following would let in gets Follow to read the Board, and one whose school
 * email is all that's missing gets Verify school email. Nobody else
 * gets this card at all, so a follower who was barred sees nothing different
 * from a club that keeps its Board to members.
 *
 * Open and Read go to `/messages?channel=<board>`, which opens a club room on
 * phone and desktop alike. Follow is the shared follow control (the header's
 * own, with this card's words), so it waits for the server and the page
 * refresh swaps the card for Read the Board. Verify links to
 * `/auth/school-email`.
 *
 * Laid out as one row that wraps: the words take the space, and when the
 * button can't fit beside them it drops to its own line (375 px phones).
 */
export function BoardSection({ card, relation }: { card: BoardCard; relation: OrgRelation }) {
  const router = useRouter();
  return (
    <section
      aria-label={card.title}
      // A row on the page, in theme tokens (Dec 9, 2026, cohesion 2.2 and
      // 2.12), not a glass card with a tracked-caps eyebrow.
      style={{
        padding: "4px 0 12px",
        borderBottom: "1px solid var(--hairline)",
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        gap: 12,
      }}
    >
      <div style={{ flex: "999 1 240px", minWidth: 0, display: "flex", alignItems: "center", gap: 12 }}>
        <span
          aria-hidden
          style={{
            width: 40,
            height: 40,
            borderRadius: 10,
            flexShrink: 0,
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            color: "var(--coral)",
            background: "rgba(var(--scrim-rgb),0.08)",
          }}
        >
          <MegaphoneGlyph />
        </span>
        <div style={{ minWidth: 0 }}>
          <h2
            style={{
              margin: 0,
              fontFamily: "var(--font-display)",
              fontSize: 16,
              fontWeight: 800,
              lineHeight: "20px",
              color: "var(--charcoal)",
            }}
          >
            {card.title}
          </h2>
          <div style={{ marginTop: 2, fontSize: 13.5, lineHeight: "19px", color: "var(--ink-2)" }}>
            {card.line}
          </div>
        </div>
      </div>
      <div style={{ flex: "1 1 auto", minWidth: 0, display: "flex", justifyContent: "flex-end" }}>
        {card.kind === "follow" ? (
          <OrgJoinControl
            variant="header"
            axis="follow"
            followLabel={card.cta}
            source="profile"
            relation={relation}
            onChange={() => router.refresh()}
          />
        ) : card.href ? (
          <Link href={card.href} className={vbButton({ variant: "secondary", size: "sm" })} style={boardLinkStyle}>
            {card.cta}
          </Link>
        ) : null}
      </div>
    </section>
  );
}

/** Where Read the Board sits: the row's right end, up to 280px (the set draws the pill). */
const boardLinkStyle: CSSProperties = {
  flex: "1 1 auto",
  maxWidth: 280,
};

function MegaphoneGlyph() {
  return (
    <svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden>
      <path
        d="M3 8.5v3a1 1 0 0 0 1 1h2l6 3.5v-12L6 7.5H4a1 1 0 0 0-1 1Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path d="M6.5 12.5 7.5 17h2l-.8-3.4" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M15 7.5a3.5 3.5 0 0 1 0 5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}
