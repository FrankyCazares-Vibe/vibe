"use client";

/**
 * Friends going on an event (Dec 16, 2026; SPEC section 2): up to 3 small
 * overlapping faces and "Maya and Sam are going". Nothing at all when nobody
 * shows (total 0, or not read yet).
 *
 *   "compact": the event card's footer, one line, ellipsis.
 *   "line": the opened event sheet, under the facts line, wraps.
 *
 * The faces are people who turned on "Show friends when I'm going"; the
 * database picked them (event_friends_going). Theme tokens only, so Night
 * mode follows (palette(night) for the card that is drawn in Night).
 */
import type { CSSProperties } from "react";

import { personColor } from "@/components/mobile/messages/avatar";
import { initialsOf } from "@/components/mobile/messages/format";
import { FONT, palette } from "@/components/mobile/messages/v2-tokens";
import { friendsGoingWords, type FriendsGoing as FriendsGoingData } from "@/lib/events/friends-going";
import { useFriendsGoing } from "@/lib/events/use-friends-going";

/**
 * The same, reading its own data: drop it in with the event's id. Pass
 * `eventId={null}` to ask nothing (an ended event). Every one on screen goes
 * out as one batched read; the card and its opened sheet share the answer.
 */
export function FriendsGoingForEvent({
  eventId,
  variant,
  night = false,
  style,
}: {
  eventId: string | null | undefined;
  variant: "compact" | "line";
  night?: boolean;
  style?: CSSProperties;
}) {
  const data = useFriendsGoing(eventId);
  return <FriendsGoing data={data} variant={variant} night={night} style={style} />;
}

export function FriendsGoing({
  data,
  variant,
  night = false,
  style,
}: {
  data: FriendsGoingData | null | undefined;
  variant: "compact" | "line";
  night?: boolean;
  style?: CSSProperties;
}) {
  const words = friendsGoingWords(data);
  if (!data || !words) return null;
  const t = palette(night);
  const compact = variant === "compact";
  const size = compact ? 20 : 24;
  const faces = data.people.slice(0, 3);

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
        minWidth: 0,
        marginTop: compact ? 6 : 8,
        fontFamily: FONT,
        ...style,
      }}
    >
      {faces.length ? (
        <span aria-hidden="true" style={{ display: "inline-flex", flexShrink: 0 }}>
          {faces.map((p, i) => {
            const disc = personColor(p.handle);
            return (
              <span
                key={p.handle}
                style={{
                  width: size,
                  height: size,
                  marginLeft: i === 0 ? 0 : -6,
                  borderRadius: 999,
                  boxSizing: "border-box",
                  border: `2px solid ${t.surface}`,
                  // JSON.stringify quotes the link, so a ")" or quote in it can't end the url() (as tools-ui's Avatar).
                  background: p.avatar ? `url(${JSON.stringify(p.avatar)}) center/cover, ${t.hairline}` : disc.bg,
                  color: disc.ink,
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: compact ? 8 : 9,
                  fontWeight: 700,
                  lineHeight: 1,
                  position: "relative",
                  zIndex: faces.length - i,
                }}
              >
                {p.avatar ? null : initialsOf(p.name || p.handle)}
              </span>
            );
          })}
        </span>
      ) : null}
      <span
        style={{
          minWidth: 0,
          fontSize: compact ? 12.5 : 14,
          lineHeight: compact ? "16px" : "20px",
          color: t.secondary,
          ...(compact
            ? { whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }
            : { overflowWrap: "anywhere" }),
        }}
      >
        {words}
      </span>
    </div>
  );
}
