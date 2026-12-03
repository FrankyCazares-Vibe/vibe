"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

import { vbButton, type VbVariant } from "@/components/ui/vibe-button";
import { vibeRequest } from "@/lib/feedback/request";
import { toast } from "@/lib/feedback/toast";
import {
  CONNECTED_MEANING,
  followButtonFor,
  followFailureLine,
  followStateAfterTap,
  personName,
} from "@/lib/people/follow-label";
import { DEFAULT_COVER_THEME_CSS, resolveCoverThemeCss } from "@/lib/profile/cover-themes";

import "./network.css";

export type UserCardProps = {
  id: string;
  name: string | null;
  handle: string | null;
  avatar_url: string | null;
  banner_url?: string | null;
  banner_gradient?: string | null;
  major: string | null;
  year: number | null;
  mutual_count: number;
  /** Optional secondary signal — e.g. "in 2 orgs" — appended to the meta line. */
  shared_org_count?: number;
  /**
   * Override the line under the name. If omitted, computed from major/year/
   * mutual_count/shared_org_count.
   */
  reason?: string;
  follow_state: "self" | "none" | "following" | "followed_by" | "connected";
  /** Called after a successful follow/unfollow/message so the parent can refresh. */
  onStateChange?: (next: UserCardProps["follow_state"]) => void;
  /**
   * Narrow-column variant: a smaller avatar, tighter padding, and no cover,
   * for "Who viewed you" on /otto?tab=stats and other narrow columns. Same
   * row, same action button, same follow state.
   */
  compact?: boolean;
  /**
   * Extra slot — the day label on "Who viewed you". Kept as a slot so the card
   * stays ignorant of metrics: it renders whatever the list hands it.
   *
   * Full card: right-aligned column before the action button. `compact`: its
   * own line under the meta line, because a narrow row has no horizontal space
   * to spare and the name loses every pixel this column would take.
   */
  trailing?: React.ReactNode;
};

const META_DOT = " · ";

function initialsOf(name: string | null, handle: string | null): string {
  const source = (name ?? handle ?? "?").trim();
  if (!source) return "?";
  return source
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((s) => s[0]!)
    .join("")
    .toUpperCase();
}

/** "Year 2" for a class year; a graduation year stays a number. */
function yearLabel(year: number | null): string | null {
  if (!year) return null;
  return year <= 10 ? `Year ${year}` : String(year);
}

function metaLine(
  major: string | null,
  year: number | null,
  mutuals: number,
  sharedOrgs: number,
  reason?: string,
): string {
  if (reason && reason.length > 0) {
    const line = [major, yearLabel(year), reason].filter(Boolean).join(META_DOT);
    // The API's reasons are lower case ("new on Vibe"): one that opens the
    // line gets its capital.
    return line.charAt(0).toUpperCase() + line.slice(1);
  }
  const parts: string[] = [];
  if (major) parts.push(major);
  const y = yearLabel(year);
  if (y) parts.push(y);
  // "N mutuals" read as "you two are connected"; the number is actually the
  // people you BOTH follow (getMutualIds, a directed intersection), so the
  // words now say that. Reads the same singular or plural: "1 you both
  // follow", "12 you both follow".
  if (mutuals > 0) parts.push(`${mutuals} you both follow`);
  if (sharedOrgs > 0)
    parts.push(sharedOrgs === 1 ? "1 shared club" : `${sharedOrgs} shared clubs`);
  return parts.join(META_DOT);
}

/**
 * The person's banner, as their profile shows it: their photo, or the cover
 * theme they picked (a KEY resolved from a fixed table; painting the stored
 * value as-is once let any student point every viewer at a host they chose),
 * or else the profile's default cover. So every row carries one, wide, like
 * the Network page before Dec 2 (Franky, Dec 3, 2026), and none is invented.
 */
function coverStyleFor(
  banner_url: string | null | undefined,
  banner_gradient: string | null | undefined,
): React.CSSProperties {
  if (banner_url && banner_url.trim().length > 0) {
    return { backgroundImage: `url(${banner_url})` };
  }
  return { background: resolveCoverThemeCss(banner_gradient) ?? DEFAULT_COVER_THEME_CSS };
}

/**
 * One person in a list: avatar, name, one line of why, and the follow
 * button. A row on a hairline, not a card (network.css, Dec 2, 2026). Used
 * by the desktop Network page, "Who viewed you" (compact) and post
 * audiences.
 */
export function UserCard(props: UserCardProps) {
  const {
    name,
    handle,
    avatar_url,
    banner_url,
    banner_gradient,
    major,
    year,
    mutual_count,
    shared_org_count = 0,
    reason,
    follow_state,
    onStateChange,
    compact = false,
    trailing,
    id,
  } = props;

  const profileHref = handle ? `/profile/${encodeURIComponent(handle)}` : null;
  const meta = metaLine(major, year, mutual_count, shared_org_count, reason);
  const cover = useMemo(
    () => (compact ? null : coverStyleFor(banner_url, banner_gradient)),
    [compact, banner_url, banner_gradient],
  );

  return (
    <div className={compact ? "vnet-row vnet-row--compact" : "vnet-row"}>
      <Link
        href={profileHref ?? "#"}
        aria-label={name || handle || "Profile"}
        className="vnet-avatar"
        style={avatar_url ? { backgroundImage: `url(${avatar_url})` } : undefined}
      >
        {!avatar_url ? initialsOf(name, handle) : null}
      </Link>

      <div className="vnet-who">
        <Link href={profileHref ?? "#"} className="vnet-name">
          {name || handle || "Member"}
          {handle ? <span className="vnet-handle">@{handle}</span> : null}
        </Link>
        {meta ? <div className="vnet-meta">{meta}</div> : null}
        {/* Compact rows put the trailing slot INSIDE the name column, on its
            own line, so a narrow column never takes its width out of the
            name, the one thing "Who viewed you" exists to show. */}
        {compact && trailing ? <div className="vnet-extra">{trailing}</div> : null}
      </div>

      {cover ? (
        <Link href={profileHref ?? "#"} aria-hidden tabIndex={-1} className="vnet-cover" style={cover} />
      ) : null}

      {trailing && !compact ? <div className="vnet-extra">{trailing}</div> : null}

      {follow_state !== "self" ? (
        <ActionButton
          targetId={id}
          name={name}
          handle={handle}
          state={follow_state}
          onStateChange={onStateChange}
        />
      ) : null}
    </div>
  );
}

function ActionButton({
  targetId,
  name,
  handle,
  state,
  onStateChange,
}: {
  targetId: string;
  /** For the failure line ("Couldn't follow Sam."). */
  name: string | null;
  handle: string | null;
  state: "none" | "following" | "followed_by" | "connected" | "self";
  onStateChange?: (next: UserCardProps["follow_state"]) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [hovered, setHovered] = useState(false);

  // Follow / Follow back / Unfollow flip the button only once the server
  // confirms, so a refusal needs no rollback: vibeRequest's toast says why
  // (signed out, blocked, going too fast…) and the button re-enables.
  const who = personName({ name, handle });
  const follow = async () => {
    if (busy) return;
    setBusy(true);
    const r = await vibeRequest("/api/me/follow", {
      method: "POST",
      json: { target_id: targetId },
      failure: followFailureLine("follow", who),
    });
    if (r.ok) onStateChange?.(followStateAfterTap(state));
    setBusy(false);
  };

  const unfollow = async () => {
    if (busy) return;
    setBusy(true);
    const r = await vibeRequest("/api/me/follow", {
      method: "DELETE",
      json: { target_id: targetId },
      failure: followFailureLine("unfollow", who),
    });
    if (r.ok) onStateChange?.(followStateAfterTap(state));
    setBusy(false);
  };

  const message = async () => {
    if (busy || !handle) return;
    setBusy(true);
    // Opening a chat is Terms-gated, so an account that hasn't accepted them
    // gets the Review Terms toast here instead of a button that does nothing.
    const r = await vibeRequest<{ channel_id?: string }>("/api/me/threads", {
      method: "POST",
      json: { handle },
      failure: "Couldn't open a chat with them.",
    });
    if (r.ok && r.data.channel_id) {
      window.location.href = `/messages?channel=${r.data.channel_id}`;
    } else if (r.ok) {
      // Every ok reply carries a channel_id; still, never let the tap do nothing.
      toast({ message: "Couldn't open a chat with them. Try again.", tone: "error" });
    }
    setBusy(false);
  };

  // Follow / Following ✓ / Follow back / Connected ✓ at rest, the words
  // every screen uses for people (src/lib/people/follow-label.ts). Hover
  // says what a click does: Unfollow on Following ✓, Message on Connected ✓
  // (a mutual's DMs go straight to the inbox, so the click opens the chat).
  // In the shared button set: Follow is the line, Follow back (they already
  // follow you) the key, and the two done states are quiet words.
  const copy = followButtonFor(state);
  let hoverLabel: string | null = null;
  let onClick: () => void = follow;
  let variant: VbVariant = copy.tone === "back" ? "primary" : "secondary";
  let title: string | undefined;

  if (copy.state === "connected") {
    hoverLabel = "Message";
    onClick = message;
    variant = "quiet";
    title = CONNECTED_MEANING;
  } else if (copy.state === "following") {
    hoverLabel = "Unfollow";
    onClick = unfollow;
    variant = "quiet";
  }
  const showHover = hovered && hoverLabel !== null;

  return (
    <button
      type="button"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onClick();
      }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      disabled={busy}
      aria-busy={busy}
      title={title}
      aria-label={copy.state === "connected" ? "Connected. Message" : undefined}
      className={vbButton({ variant, size: "sm" })}
      style={{ flexShrink: 0 }}
    >
      {/* Both words share one grid cell, so the pill keeps the wider one's
          width on hover. A pill that shrank on hover slid out from under a
          cursor near its left edge, which flipped the word back, widened
          the pill again, and looped. */}
      <span className="vnet-swap">
        <span style={{ visibility: showHover ? "hidden" : "visible" }}>{copy.label}</span>
        {hoverLabel !== null ? (
          <span style={{ visibility: showHover ? "visible" : "hidden" }}>{hoverLabel}</span>
        ) : null}
      </span>
    </button>
  );
}
