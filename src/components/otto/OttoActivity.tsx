"use client";

import Link from "next/link";

import type { ActivityRow } from "@/app/api/me/otto/route";
import { LoadFailed } from "@/components/feedback/LoadFailed";
import { clubNoticeWords, noticeKindHref, type NoticeFacts } from "@/lib/notify/notice-kinds";
import { cancelledLine, clubNameText } from "@/lib/push/event-notice";

import { OttoSection } from "./OttoSection";

/** `failed` comes from the payload's `failed` list — the read was refused. */
type Props = { rows: ActivityRow[]; failed?: boolean };

const LOAD_FAILURE = "Couldn't load your activity. Try again.";

function relative(t: string): string {
  const then = new Date(t).getTime();
  const diff = Date.now() - then;
  if (diff < 60_000) return "now";
  const mins = Math.round(diff / 60_000);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  const days = Math.round(hrs / 24);
  if (days < 7) return `${days}d`;
  return new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/**
 * The facts the Dec 9, 2026 kinds read (notice-kinds.ts). Without an
 * `event_id` (a row from before the migration) a tap opens the club.
 */
function factsOf(n: ActivityRow): NoticeFacts {
  const eventId = n.event_id ?? null;
  return {
    type: n.type,
    orgName: n.org?.name ?? null,
    orgHandle: n.org?.handle ?? null,
    eventId,
    eventTitle: n.event_title,
    eventStartsAt: n.event_starts_at,
    postId: n.post_id,
  };
}

/**
 * Renders a single notification row as a natural-language line in Otto's
 * voice. Most notification.type values map cleanly to an English verb;
 * unrecognized types fall back to "did something" so we never crash.
 */
function describe(n: ActivityRow): string {
  // From the club, never the officer who cancelled (the route sends no actor).
  if (n.type === "event_cancelled") {
    return `${clubNameText(n.org)} ${cancelledLine(n.event_title, n.event_starts_at)}`;
  }
  // The Dec 9, 2026 club kinds and the two request kinds (Dec 11, 2026:
  // "New requests to go to …", "… approved your request to go to …"): from
  // the club (or Vibe), never a person. A request opens Club tools > Requests.
  const clubWords = clubNoticeWords(factsOf(n));
  if (clubWords) return clubWords.line;
  const actor = n.actor?.name?.split(" ")[0] || n.actor?.handle || "someone";
  switch (n.type) {
    case "like":
    case "post_like":
      return `${actor} liked your post`;
    case "comment":
    case "post_comment":
      return `${actor} commented on your post`;
    case "comment_like":
      return `${actor} liked your comment`;
    case "comment_reply":
      return `${actor} replied to your comment`;
    case "follow":
    case "new_follower":
      return `${actor} followed you`;
    case "mention":
    case "post_mention":
      return `${actor} mentioned you`;
    case "message_mention":
      return `${actor} mentioned you in a chat`;
    case "repost":
    case "post_repost":
      return `${actor} reposted your post`;
    case "save":
    case "post_save":
      return `${actor} saved your post`;
    // The club comes from the route's service-role read; null means it
    // couldn't be read, never that the row is about no club.
    case "org_invite":
      return `${actor} invited you to join ${n.org?.name ?? "a club"}`;
    case "org_request_approved":
      return `${actor} approved your request to join ${n.org?.name ?? "a club"}`;
    // To an owner or officer (Oct 22, 2026): the requester is the actor.
    case "org_join_request":
      return `${actor} asked to join ${n.org?.name ?? "your club"}`;
    default:
      return `${actor} did something`;
  }
}

/**
 * Where tapping a row goes. A club row opens the club, or the Orgs tab when
 * the club couldn't be read; a join request opens where it's answered, Club
 * tools > Join requests (the desktop Otto panel's openRow does the same). A
 * post row opens the post page, the same place the desktop Otto panel sends
 * it. Every other row stays a plain line.
 */
function hrefFor(n: ActivityRow): string | null {
  const kindHref = noticeKindHref(factsOf(n));
  if (kindHref) return kindHref;
  if (n.type === "org_join_request") {
    return n.org ? `/orgs/${encodeURIComponent(n.org.handle)}/tools/requests` : "/campus?tab=orgs";
  }
  if (n.type === "org_invite" || n.type === "org_request_approved" || n.type === "event_cancelled") {
    return n.org ? `/orgs/${encodeURIComponent(n.org.handle)}` : "/campus?tab=orgs";
  }
  if (n.post_id) return `/posts/${encodeURIComponent(n.post_id)}`;
  return null;
}

// A linked row carries the row's grid itself, so the whole line is the tap
// target; this keeps it looking like the plain rows beside it.
const ROW_LINK_STYLE = { color: "inherit", textDecoration: "none" } as const;

export function OttoActivity({ rows, failed }: Props) {
  return (
    <OttoSection
      eyebrow="Otto saw"
      wide
    >
      {/* A refused read is never "nothing new on campus yet." The payload
          comes with the page, so Retry reloads it. */}
      {failed ? (
        <LoadFailed failure={{ message: LOAD_FAILURE }} tone="dark" />
      ) : rows.length === 0 ? (
        <p className="otto-room-empty">nothing new on campus yet.</p>
      ) : (
        <ul className="otto-room-list">
          {rows.map((n) => {
            const href = hrefFor(n);
            const body = (
              <>
                <span className="otto-room-row-dot" aria-hidden />
                <div className="otto-room-row-body">
                  <p className="otto-room-row-line">
                    {describe(n)}
                    {n.post_excerpt ? (
                      <span className="otto-room-row-excerpt"> — {n.post_excerpt}</span>
                    ) : n.comment_excerpt ? (
                      <span className="otto-room-row-excerpt"> — {n.comment_excerpt}</span>
                    ) : null}
                  </p>
                </div>
                <time className="otto-room-row-time" dateTime={n.created_at}>
                  {relative(n.created_at)}
                </time>
              </>
            );
            return href ? (
              <li key={n.id}>
                <Link href={href} className="otto-room-row" style={ROW_LINK_STYLE}>
                  {body}
                </Link>
              </li>
            ) : (
              <li key={n.id} className="otto-room-row">
                {body}
              </li>
            );
          })}
        </ul>
      )}
    </OttoSection>
  );
}
