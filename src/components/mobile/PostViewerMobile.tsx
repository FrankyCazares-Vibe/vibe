"use client";

import { motion } from "motion/react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Drawer } from "vaul";

import { asLoadFailure, LoadFailed, type LoadFailure } from "@/components/feedback/LoadFailed";
import {
  CommentEditBox,
  deleteOwnComment,
  OwnCommentActions,
  saveOwnCommentEdit,
} from "@/components/comments/OwnComment";
import { EditPostSheet } from "@/components/mobile/EditPostSheet";
import { PostAudienceSheet } from "@/components/mobile/PostAudienceSheet";
import { SharePostSheet } from "@/components/mobile/SharePostSheet";
import type { PostAudienceKind } from "@/components/posts/PostAudienceList";
import {
  RemovedContentCard,
  ReportSheet,
  type ReportTargetRef,
} from "@/components/safety/ReportSheet";
import { vbButton } from "@/components/ui/vibe-button";
import { captionSegments } from "@/lib/feed/caption-segments";
import { copyText, vibeRequest } from "@/lib/feedback/request";
import { toast } from "@/lib/feedback/toast";
import { LikeBurst } from "@/lib/motion/LikeBurst";
import { Reveal } from "@/lib/motion/Reveal";
import { SPRING_SOFT } from "@/lib/motion/springs";
import { nativeShare } from "@/lib/native/bridge";
import { useAppShell } from "@/lib/native/use-app-shell";
import { postSpeaker } from "@/lib/posts/club-voice";
import { EDITED_LABEL, type EditedPost } from "@/lib/posts/edit";
import {
  applyServerEngagement,
  beginEngagementTap,
  engagementReadToken,
  patchEngagement,
  readEngagement,
  usePostEngagement,
  type PostEngagement,
} from "@/lib/posts/engagement-store";
import {
  clubMutedLine,
  clubMuteUrl,
  clubUnmutedLine,
  feedClubOf,
  muteClubRowLabel,
  muteFailureLine,
  MUTE_UNDO_LABEL,
  MUTE_UNDO_MS,
  unmuteFailureLine,
  type FeedClub,
} from "@/lib/posts/feed-actions";

/**
 * iOS-native mobile post viewer. Opens as a full-screen sheet from the
 * ProfileMobile Posts grid; ProfileMobile owns the open/close state.
 *
 * Layout:
 *   - Top bar (safe-area padded): close × + author avatar/name/handle
 *     + the post's relative timestamp.
 *   - Scrollable body: image or video (if any), content with @handle and
 *     saved #tags linkified inline (no chip row since Oct 19, 2026), then the
 *     engagement bar.
 *   - Engagement bar: Like (heart + count), Comment (chat + count),
 *     Repost (loop + count, on/off since Oct 19, 2026), Views (eye +
 *     count — public, and for the author a tap through to who they were), Saves (author only, when
 *     the count could be read), Save (bookmark). Hits the same
 *     /api/posts/[id]/{like,repost,save,comments,view} endpoints the
 *     desktop FeedRow uses, so all the counts stay consistent across
 *     surfaces.
 *   - Comments drawer: collapsed by default; expand to render a flat
 *     list of comments + a sticky composer at the bottom. Replies are
 *     flattened into the same list (v1 — no nesting).
 *   - Owner ⋯ menu: Send to chats, Copy link (plus "Share to other apps"
 *     in the store apps, the system share sheet), Edit post (EditPostSheet,
 *     plan §8 E2; shown only when the server says `is_owner` and the post
 *     isn't moderator-removed), Delete post (shown only when the server says
 *     `viewer_can_delete`: the author, or a current owner / admin of the
 *     post's club — S68 officer tools, C3). A removed post offers neither.
 *     On someone else's club post, "Mute <club>'s posts" too (club model,
 *     Oct 16; `useClubMute` below), named by the caller or the post read.
 *     A saved edit patches the body, its #tags and the
 *     " · Edited" marker here, then tells the caller through `onEdited`.
 *     Until wave 4 wires `onEdited` into CampusMobile and ProfileMobile,
 *     the card underneath keeps its old text until the next load (critic
 *     W3 L9).
 *
 * Hit the single-post endpoint /api/posts/[id] on mount so we get the
 * server-side counts + viewer state in one roundtrip. Like, save, repost and
 * the comment count go into the shared engagement record the feed card reads
 * (src/lib/posts/engagement-store.ts, Oct 19, 2026), so the two never
 * disagree; a failed tap rolls that record back.
 */

type Author = {
  id: string;
  name: string | null;
  handle: string | null;
  avatar_url: string | null;
  major?: string | null;
  year?: number | null;
};

type PostDetail = {
  id: string;
  /** Null on someone else's club post: it speaks as the club, alone (Franky,
   *  Dec 7, 2026), so the server sends no officer, `author` included. */
  user_id: string | null;
  type: string;
  content: string | null;
  tags: string[] | null;
  media_url: string | null;
  media_thumbnail_url: string | null;
  /** Server-computed from the stored key; media_url itself is an opaque
   *  proxy path, so it can't tell an image from a video. */
  media_kind?: "video" | "image" | null;
  created_at: string;
  /** Set when a published post's text was edited (stamped by the database);
   *  null or absent = never edited. Drives the " · Edited" marker. */
  edited_at?: string | null;
  /**
   * A moderator took it down. `/api/posts/[id]` sends both (and RLS serves a
   * removed post to its author alone); OPTIONAL because a deploy without the
   * moderation columns omits them.
   */
  removed_at?: string | null;
  removed_reason?: string | null;
  author: Author | null;
};

/** The club a post speaks as, from `speaker_club` on /api/posts/[id]. */
type SpeakerClub = { handle: string; name: string; logo_url: string | null; verified: boolean };

/** Read `speaker_club` defensively: `vibeRequest` doesn't check the shape. */
function asSpeakerClub(v: unknown): SpeakerClub | null {
  const c = v as Partial<SpeakerClub> | null | undefined;
  if (!c || typeof c.handle !== "string" || !c.handle) return null;
  return {
    handle: c.handle,
    name: typeof c.name === "string" && c.name ? c.name : c.handle,
    logo_url: typeof c.logo_url === "string" ? c.logo_url : null,
    verified: c.verified === true,
  };
}

type Comment = {
  id: string;
  user_id: string;
  content: string;
  created_at: string;
  /** A reply's top-level comment; null or absent on a top-level one. */
  parent_comment_id?: string | null;
  /** The server's answer to "did the reader write this?" (GET and POST). */
  viewer_is_author?: boolean;
  /** Same story as the post above: the comments route doesn't select these. */
  removed_at?: string | null;
  removed_reason?: string | null;
  author: { id: string; name: string | null; handle: string | null; avatar_url: string | null } | null;
};

/**
 * `saves` is OPTIONAL because the server omits the key rather than sending 0
 * when the bookmarks count can't be read (/api/posts/[id]): "nobody saved it"
 * and "we couldn't count" are different claims, and absent means no number is
 * shown at all. `views` is the honest ledger tally with the author's own rows
 * dropped — never `posts.view_count`.
 */
type Counts = {
  /** Likes, comments and reposts are left out too when they couldn't be
   *  counted (Oct 19, 2026, review r2), so the shared record keeps its value. */
  likes?: number;
  comments?: number;
  views: number;
  reposts?: number;
  saves?: number;
};
/** Each flag is OPTIONAL: an older server omits `reposted`, and since Oct 19,
 *  2026 the server leaves out any flag whose own-row read failed. */
type Viewer = { liked?: boolean; saved?: boolean; reposted?: boolean };

/** Before the post read lands (and the store has nothing for this post). */
const NO_ENGAGEMENT: PostEngagement = Object.freeze({
  liked: false,
  likeCount: 0,
  saved: false,
  reposted: false,
  repostCount: 0,
  commentCount: 0,
});

/** A count we can't read as a finite number renders as 0, never as the word
 *  "undefined". Deliberately NOT applied to `saves`, whose absence is a claim
 *  of its own ("we couldn't count") and hides the entry instead. */
function num(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

export function PostViewerMobile({
  postId,
  onClose,
  canDelete = false,
  viewerId = null,
  clubName = null,
  club: callerClub = null,
  onMuteClub,
  onDeleted,
  onEdited,
  onBlocked,
}: {
  postId: string;
  onClose: () => void;
  /** Who is reading, when the caller already knows (CampusMobile gets it off
   *  every feed answer). `/api/posts/[id]` never sends it, so without this the
   *  screen only learns the viewer from `is_owner` or from a comment they
   *  post — and a comment's Report stays hidden until then. */
  viewerId?: string | null;
  /** The post's club name, when the caller knows it (the feed does). Only
   *  used in an officer's Delete confirm ("Delete this post from {club}?"). */
  clubName?: string | null;
  /** The post's club, when the caller knows it (the feed does): "Mute
   *  <club>'s posts" in the ⋯ on someone else's club post. Absent, the
   *  viewer's own read names it (`club` on /api/posts/[id]), so the row is
   *  there wherever the post opens: a profile, /posts/[id]. */
  club?: FeedClub | null;
  /** The caller's mute (its `useClubMute`), so a mute made here takes the
   *  club's cards off the feed under the viewer. Without it the viewer mutes
   *  on its own (the app toast's Undo works either way). */
  onMuteClub?: ClubMuteFn;
  /** The caller says this is the viewer's own post (ProfileMobile). It keeps
   *  Report / Block away; Delete and Edit key on the server's flags only. */
  canDelete?: boolean;
  /** Fired after a successful delete; viewer auto-closes. Parent
   *  typically uses this to refresh its post grid. */
  onDeleted?: () => void;
  /** Fired after a block lands, just before the viewer closes. The blocked
   *  person's posts are still sitting in whatever list is underneath, so the
   *  caller reloads it — otherwise the viewer closes onto a feed that looks
   *  exactly as it did, which reads as the block not having worked. */
  onBlocked?: () => void;
  /** Fired after a saved edit, with the post's new text, tags and
   *  `edited_at`. The viewer has already updated itself; the caller patches
   *  its own list in place. No caller passes it yet (wave 4: CM, PM). */
  onEdited?: (p: EditedPost) => void;
}) {
  const [post, setPost] = useState<PostDetail | null>(null);
  // Views and the author's saves count stay this screen's own. Like, save,
  // repost and the comment count live in the shared engagement record (Oct 19,
  // 2026, critique M1; src/lib/posts/engagement-store.ts), the one the feed
  // card under this sheet reads too: a like here shows on the card at once,
  // and the other way round. `eng` is the live record.
  const [counts, setCounts] = useState<Pick<Counts, "views" | "saves">>({ views: 0 });
  const eng = usePostEngagement(postId, NO_ENGAGEMENT);
  // Bumped by the person's own like here, not by `liked` coming back on
  // after a failed unlike (or a like on the card under this sheet): only
  // that tap pops the heart (CampusMobile's FeedCard).
  const [likeBurst, setLikeBurst] = useState(0);
  // Server-computed (`is_owner` from /api/posts/[id]), not the `canDelete`
  // prop: only ProfileMobile passes that one, so on the feed and on a shared
  // link the author was treated as a stranger. The owner-only audience sheets
  // hang off this, and the routes behind them re-check ownership themselves.
  const [isOwner, setIsOwner] = useState(false);
  // Server-computed too (`viewer_can_delete`, S68 C3): the author, or a
  // current owner / admin of the post's club, and never on a removed post.
  // DELETE /api/posts/[id] asks the same check, so the two can't disagree.
  const [viewerCanDelete, setViewerCanDelete] = useState(false);
  // Server-computed (`viewer_manages_club_post`, design call d, Dec 16): a
  // club's post the reader wrote or is a current owner / admin of. Every one
  // of them gets "Who saw this", which for a club's post is a count only.
  const [managesClubPost, setManagesClubPost] = useState(false);
  // The post's club as `/api/posts/[id]` names it (wave-2 repair, finding 11).
  const [readClub, setReadClub] = useState<FeedClub | null>(null);
  // The club the post speaks as (`speaker_club` on /api/posts/[id]); the
  // header draws it in place of the author, for everyone (Dec 7, 2026).
  const [speakerClub, setSpeakerClub] = useState<SpeakerClub | null>(null);
  const club = callerClub ?? readClub;
  // What the report sheet is pointed at — the post, or one comment. One sheet
  // serves both, so the reason list and the copy can't drift between them.
  const [reportTarget, setReportTarget] = useState<ReportTargetRef | null>(null);
  const [blocking, setBlocking] = useState(false);
  // Who is reading. `/api/posts/[id]` answers `is_owner` but never a viewer
  // id, so this is learned two honest ways: the author's own id when the
  // server says the post is theirs, and the `user_id` on a comment they just
  // posted. Null means "we don't know", and a comment's ⋯ stays hidden rather
  // than offering a student Report on their own words (a 400 they'd only ever
  // read as "Couldn't send your report.").
  const [selfId, setSelfId] = useState<string | null>(null);
  // Which audience sheet is up, if any. Mounted only while open, so the
  // owner-only fetch never fires for a sheet nobody asked for.
  const [audienceKind, setAudienceKind] = useState<PostAudienceKind | null>(null);
  // Why the post didn't load; the body shows LoadFailed in its place.
  const [loadErr, setLoadErr] = useState<LoadFailure | null>(null);
  // Bumped by Retry to run the post load again.
  const [attempt, setAttempt] = useState(0);
  // Open the comments drawer by default when the viewer mounts —
  // tapping into a post almost always means the user wants to read /
  // join the conversation. The lazy-fetch effect below fires the
  // initial GET as soon as this becomes true.
  const [commentsOpen, setCommentsOpen] = useState(true);
  const [comments, setComments] = useState<Comment[] | null>(null);
  const [commentsErr, setCommentsErr] = useState<LoadFailure | null>(null);
  // Comments posted from this screen. Only these rise in (motion pass): the
  // ones that loaded with the post just appear, so opening isn't a cascade.
  const [newCommentIds, setNewCommentIds] = useState<ReadonlySet<string>>(() => new Set());
  const [draft, setDraft] = useState("");
  const [posting, setPosting] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  // Inside the store apps the ⋯ menu also offers the system share sheet.
  const inApp = useAppShell() !== null;
  // "Mute <club>'s posts": the caller's mute when it has one (the feed), so a
  // mute made here takes the club's cards off the feed under this viewer;
  // this screen's own otherwise.
  const ownMute = useClubMute();
  const muteClub = onMuteClub ?? ownMute.mute;
  // Whether the latest pointerdown landed on the app toast; the drawer's
  // onPointerDownOutside reads it (see the effect below).
  const toastTapRef = useRef(false);

  const handleDelete = async () => {
    if (deleting) return;
    // An officer deleting a club post someone else wrote is told whose post
    // it is (C5); the author keeps the old prompt.
    const asOfficer = viewerCanDelete && !isOwner;
    const club = clubName?.trim() || "the club";
    const prompt = asOfficer
      ? `Delete this post from ${club}? This can't be undone.`
      : "Delete this post?";
    if (typeof window !== "undefined" && !window.confirm(prompt)) {
      return;
    }
    setDeleting(true);
    // A refusal used to replace the whole post with the raw server error;
    // now the post stays up and the toast says why.
    const r = await vibeRequest(`/api/posts/${postId}`, {
      method: "DELETE",
      credentials: "include",
      failure: "Couldn't delete this post.",
      ...(asOfficer ? { success: "Post deleted" } : {}),
    });
    if (!r.ok) {
      setDeleting(false);
      return;
    }
    onDeleted?.();
    onClose();
  };

  // Lock body scroll while the viewer is up. Restored on close so a
  // post share-link landing into /campus?post=… can still scroll the
  // underlying feed once the user dismisses the viewer.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  // The app toast (ToastHost) floats above this sheet, so tapping it is a
  // tap outside the drawer and Radix would close the viewer, throwing away
  // the comment draft the toast is about. Note where each pointerdown lands
  // while the toast is still on the page: on touch, Radix only acts on the
  // click that follows, and by then the tap has already dismissed (removed)
  // the toast, so its target can't be checked there.
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const t = e.target;
      toastTapRef.current =
        t instanceof Element && t.closest('[role="alert"], [role="status"]') !== null;
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, []);

  // Fetch the single post + counts + viewer state in one roundtrip. A
  // failure shows LoadFailed where the raw server error used to sit: Retry
  // for a failed read; a gone post (404) reads "That's no longer
  // available." with no button, since retrying can't bring it back.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      // Taken before the request: a tap made while it's out (here or on the
      // card underneath) wins over its answer.
      const readToken = engagementReadToken();
      const r = await vibeRequest<{
        post?: PostDetail;
        counts?: Counts;
        viewer?: Viewer;
        is_owner?: boolean;
        viewer_can_delete?: boolean;
        viewer_manages_club_post?: boolean;
        club?: unknown;
        speaker_club?: SpeakerClub | null;
      }>(`/api/posts/${postId}`, {
        cache: "no-store",
        quiet: true,
        failure: "Couldn't load this post.",
      });
      if (cancelled) return;
      if (!r.ok || !r.data.post) {
        setLoadErr(asLoadFailure(r, "Couldn't load this post."));
        return;
      }
      setLoadErr(null);
      setPost(r.data.post);
      // `vibeRequest` casts the parsed body to the declared type without
      // checking it (src/lib/feedback/request.ts: `(parsed ?? {}) as T`), so a
      // payload missing a key — a cached pre-wave-A response, a rollback —
      // would print the literal word "undefined" beside an icon. Coerce here,
      // once, rather than at each call site. `saves` keeps its three-way
      // meaning: a number, or absent = "we couldn't count", which shows as
      // nothing at all rather than as 0.
      const c = (r.data.counts ?? null) as Partial<Counts> | null;
      const v = (r.data.viewer ?? null) as Partial<Viewer> | null;
      if (c) {
        setCounts({
          views: num(c.views),
          ...(typeof c.saves === "number" && Number.isFinite(c.saves)
            ? { saves: c.saves }
            : {}),
        });
      }
      // The fresh read overwrites the shared record (the feed card's copy
      // too), except a group with a tap still out. Only values the server
      // actually read go in (Oct 19, 2026, review r2): a count or flag the
      // answer leaves out (it couldn't count, an own-row read failed, an
      // older cached answer) leaves the card's good number alone instead of
      // writing a 0 into every screen. So no num() on this path.
      const real = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
      applyServerEngagement(
        postId,
        {
          ...(real(c?.likes) ? { likeCount: c.likes } : {}),
          ...(real(c?.comments) ? { commentCount: c.comments } : {}),
          ...(real(c?.reposts) ? { repostCount: c.reposts } : {}),
          ...(typeof v?.liked === "boolean" ? { liked: v.liked } : {}),
          ...(typeof v?.saved === "boolean" ? { saved: v.saved } : {}),
          ...(typeof v?.reposted === "boolean" ? { reposted: v.reposted } : {}),
        },
        readToken,
      );
      // Fails closed: anything but an explicit true leaves the owner-only
      // affordances off.
      setIsOwner(r.data.is_owner === true);
      setViewerCanDelete(r.data.viewer_can_delete === true);
      setManagesClubPost(r.data.viewer_manages_club_post === true);
      setReadClub(feedClubOf(r.data.club as { handle?: unknown; name?: unknown } | null));
      setSpeakerClub(asSpeakerClub(r.data.speaker_club));
      // The one place this screen can learn who is reading it.
      if (r.data.is_owner === true && r.data.post.author?.id) {
        setSelfId(r.data.post.author.id);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [postId, attempt]);

  // Fires the per-day-deduped /view endpoint so view counts get
  // attributed even when the post is opened from a profile, not the
  // feed. Its own effect, so a Retry of the load doesn't ping again.
  useEffect(() => {
    // Fire and forget the view ping — server dedupes per-user-per-day.
    fetch(`/api/posts/${postId}/view`, { method: "POST", cache: "no-store" })
      .catch(() => {});
  }, [postId]);

  // Lazy-fetch comments the first time the drawer opens. A failure waits
  // in `commentsErr` until Retry clears it, which runs this again.
  useEffect(() => {
    if (!commentsOpen || comments !== null || commentsErr) return;
    let cancelled = false;
    (async () => {
      const r = await vibeRequest<{ comments?: unknown }>(
        `/api/posts/${postId}/comments?limit=80`,
        { cache: "no-store", quiet: true, failure: "Couldn't load the comments." },
      );
      if (cancelled) return;
      if (!r.ok || !Array.isArray(r.data.comments)) {
        setCommentsErr(asLoadFailure(r, "Couldn't load the comments."));
        return;
      }
      // Flatten roots + replies into one chronological list so the
      // mobile drawer reads top-to-bottom without indentation gymnastics.
      const flat: Comment[] = [];
      for (const root of r.data.comments as Array<Comment & { replies?: Comment[] }>) {
        flat.push(root);
        for (const rep of root.replies ?? []) flat.push(rep);
      }
      setComments(flat);
    })();
    return () => {
      cancelled = true;
    };
  }, [commentsOpen, comments, commentsErr, postId]);

  // The heart flips first. A refusal (Terms not accepted, liking too fast, a
  // post that's gone) goes back to exactly what it was and the toast says
  // why, the same as the feed card (CampusMobile). Both write the shared
  // record, so the card under this sheet flips with it, and a rollback puts
  // both back. One request at a time per button: a second tap while the
  // first is out is dropped (beginEngagementTap returns null).
  const toggleLike = async () => {
    const tap = beginEngagementTap(postId, "like", eng, (c) => ({
      liked: !c.liked,
      likeCount: c.likeCount + (c.liked ? -1 : 1),
    }));
    if (!tap) return;
    const next = readEngagement(postId)?.liked === true;
    if (next) setLikeBurst((n) => n + 1);
    const r = await vibeRequest(`/api/posts/${postId}/like`, {
      method: next ? "POST" : "DELETE",
      failure: next ? "Couldn't like this post." : "Couldn't unlike this post.",
    });
    if (r.ok) tap.commit();
    else tap.rollback();
  };
  // Same wording as the feed card's save (CampusMobile). A refusal — the
  // post is gone or behind a block (404), or too many saves (429) — says so
  // instead of quietly flipping the bookmark back.
  const toggleSave = async () => {
    const tap = beginEngagementTap(postId, "save", eng, (c) => ({ saved: !c.saved }));
    if (!tap) return;
    const next = readEngagement(postId)?.saved === true;
    const r = await vibeRequest(`/api/posts/${postId}/save`, {
      method: next ? "POST" : "DELETE",
      failure: next
        ? "Couldn't save this post."
        : "Couldn't remove this from your saved posts.",
    });
    if (r.ok) tap.commit();
    else tap.rollback();
  };
  // An on/off toggle with its count since Oct 19, 2026 (critique M1): it
  // used to only ever add a repost, with no undo, no count and a "Reposted"
  // toast as the only sign. Plain repost, no quote (the desktop menu has
  // quotes): POST to add, DELETE to take it back, the feed card's calls.
  const toggleRepost = async () => {
    const tap = beginEngagementTap(postId, "repost", eng, (c) => ({
      reposted: !c.reposted,
      repostCount: c.repostCount + (c.reposted ? -1 : 1),
    }));
    if (!tap) return;
    const next = readEngagement(postId)?.reposted === true;
    const r = await vibeRequest(`/api/posts/${postId}/repost`, {
      method: next ? "POST" : "DELETE",
      ...(next ? { json: {} } : {}),
      failure: next ? "Couldn't repost this." : "Couldn't undo your repost.",
    });
    if (r.ok) tap.commit();
    else tap.rollback();
  };
  // "Share to other apps", store apps only. The native share sheet first:
  // Android's web view has no `navigator.share`, and the plugin's sheet is
  // the same one every other app opens (plan §6 S2D). It counts as done once
  // the sheet opens, even if the student then cancels. If it can't open, the
  // web share sheet, then a copied link, so the tap always does something.
  const share = async () => {
    const url = `${window.location.origin}/posts/${encodeURIComponent(postId)}`;
    const title = post?.content?.slice(0, 80) || "Vibe post";
    if (await nativeShare({ title, url })) return;
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title, url });
        return;
      } catch (err) {
        // The student closed the sheet: nothing to say.
        if ((err as { name?: unknown } | null)?.name === "AbortError") return;
      }
    }
    await copyText(url);
  };

  const submitComment = async () => {
    const text = draft.trim();
    if (!text || posting) return;
    setPosting(true);
    // Confirm, then paint: on a refusal the toast says why, the draft
    // stays in the box and Post re-enables.
    const r = await vibeRequest<{ comment?: Comment }>(`/api/posts/${postId}/comments`, {
      method: "POST",
      json: { content: text },
      failure: "Couldn't post your comment.",
    });
    if (r.ok) {
      const posted = r.data.comment;
      // Onto a loaded list only: alone in a list that never loaded, it would
      // read as the only comment. A failed load runs again and picks it up.
      if (posted) {
        setComments((prev) => (prev ? [...prev, posted] : prev));
        // Same render as the row itself, so it mounts once, already rising.
        setNewCommentIds((prev) => new Set(prev).add(posted.id));
      }
      // Their own comment names them, which is how a stranger's post learns
      // the viewer's id without a second request.
      if (posted?.user_id) setSelfId(posted.user_id);
      setCommentsErr(null);
      // The shared record, so the feed card's comment count goes up too.
      patchEngagement(postId, "comment", eng, (c) => ({ commentCount: c.commentCount + 1 }));
      setDraft("");
    }
    setPosting(false);
  };

  // Your own comment (Nov 16, 2026; OwnComment.tsx): Delete any time, Edit
  // for 3 minutes. The list is flat here, so a deleted comment's replies are
  // the rows that name it as their parent.
  const removeOwnComment = async (c: Comment) => {
    const hasReplies = (comments ?? []).some((x) => x.parent_comment_id === c.id);
    const removed = await deleteOwnComment(c.id, hasReplies);
    if (removed === null) return;
    setComments((prev) =>
      prev ? prev.filter((x) => x.id !== c.id && x.parent_comment_id !== c.id) : prev,
    );
    patchEngagement(postId, "comment", eng, (cur) => ({
      commentCount: Math.max(0, cur.commentCount - removed),
    }));
  };
  const saveOwnComment = async (c: Comment, text: string): Promise<boolean> => {
    const r = await saveOwnCommentEdit(c.id, text);
    if (r.kind === "saved") {
      setComments((prev) =>
        prev ? prev.map((x) => (x.id === c.id ? { ...x, content: r.content } : x)) : prev,
      );
    }
    return r.kind !== "failed";
  };

  const author = post?.author ?? null;
  // Who the header speaks as: the club on a club's post, else the author.
  const speaker = postSpeaker({ org: speakerClub, author });
  const showSpeaker = !!speakerClub || !!author;
  // ONE owner flag for the whole screen. The engagement bar keys on the
  // server's `is_owner`, so keying the ⋯ menu on the caller-supplied
  // `canDelete` alone would offer the author "Report post" on their own post
  // while the bar right above it shows them their own viewers — CampusMobile
  // and PostPageClient both omit the prop. `canDelete` stays in the OR so
  // ProfileMobile's optimistic-removal path is untouched. It hides Report /
  // Block and gates the removed card; Delete keys on the server's
  // `viewer_can_delete` and Edit on `is_owner` (S68 officer tools), and the
  // DELETE / PATCH routes re-check both anyway.
  const owner = canDelete || isOwner;
  // The caller's answer wins; `selfId` is what this screen worked out for
  // itself. Either way, null means "we don't know" and the ⋯ stays away.
  const me = viewerId ?? selfId;
  const authorLabel =
    author?.name || (author?.handle ? `@${author.handle}` : null);
  // The photo is a CSS background, which has no alt of its own, so a screen
  // reader gets a label built from the name in the header above it.
  const photoLabel = showSpeaker ? `Photo posted by ${speaker.name}` : "Photo";

  // "Block author", next to Report in the ⋯ menu. The phone viewer offered a
  // report and no way to stop seeing the person.
  const blockAuthor = async () => {
    const id = author?.id;
    if (!id || blocking) return;
    const who = authorLabel || "this person";
    if (
      typeof window !== "undefined" &&
      !window.confirm(
        `Block ${who}?\n\nThey won't be able to message you or find you in search, and while they are signed in they can't see your posts. You also won't see their content.`,
      )
    )
      return;
    setBlocking(true);
    const r = await vibeRequest("/api/me/block", {
      json: { target_id: id },
      failure: `Couldn't block ${who}.`,
      success: `Blocked ${who}`,
    });
    setBlocking(false);
    // A refusal said why in a toast; the viewer stays where it is.
    if (!r.ok) return;
    // Tell the list underneath before closing onto it.
    onBlocked?.();
    onClose();
  };
  // media_url is a /api/posts/[id]/media proxy path, so a `clips/` sniff
  // would call every video an image — trust the server's media_kind.
  const isImage =
    post && post.media_url && post.media_kind !== "video" && post.type === "post";
  // Video posts and clips alike, as the desktop feed plays both: a clip's
  // share link (/posts/<id>) lands here on every viewport.
  const isVideo = post && post.media_url && post.media_kind === "video";

  return (
    <Drawer.Root
      open
      direction="right"
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
    >
      <Drawer.Portal>
        {/* No dim overlay — the content takes the full screen and the
            user expects to return to the underlying feed at the same
            scroll position, not to a darkened "modal" backdrop. */}
        <Drawer.Content
          role="dialog"
          aria-modal="true"
          aria-label="Post"
          aria-describedby={undefined}
          // Tapping a toast only clears the toast; see toastTapRef. vaul runs
          // this first and skips the close once it's default-prevented.
          onPointerDownOutside={(e) => {
            if (toastTapRef.current) e.preventDefault();
          }}
          style={{
            position: "fixed",
            top: 0,
            right: 0,
            bottom: 0,
            width: "100%",
            // SharePostSheet ("Send to chats", below) portals to <body> too,
            // so it's a sibling of this drawer and only z-index separates
            // them: it sits at 10400/10401 to land above this.
            zIndex: 10000,
            background: "var(--cream)",
            display: "flex",
            flexDirection: "column",
            color: "var(--charcoal)",
            outline: "none",
          }}
        >
          <Drawer.Title
            style={{
              position: "absolute",
              width: 1,
              height: 1,
              padding: 0,
              margin: -1,
              overflow: "hidden",
              clip: "rect(0,0,0,0)",
              whiteSpace: "nowrap",
              border: 0,
            }}
          >
            Post
          </Drawer.Title>
          {/* The viewer arrives (motion pass, Oct 18 2026): its contents fade
              in and settle from 97% on the soft spring while vaul slides the
              sheet in. On this inner layer, not Drawer.Content: vaul owns that
              element's transform for the slide and the drag-to-close. It fills
              the sheet, so the composer's `absolute` bottom and the menu's
              click-away land where they did. No backdrop to fade: there is no
              dim overlay (above). */}
          <motion.div
            initial={{ opacity: 0, scale: 0.97 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={SPRING_SOFT}
            style={{
              flex: 1,
              minHeight: 0,
              display: "flex",
              flexDirection: "column",
              position: "relative",
              transformOrigin: "center",
            }}
          >
      {/* Top bar */}
      <header
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          padding:
            "calc(env(safe-area-inset-top, 0px) + 10px) 14px 10px",
          // Theme tokens (Oct 19, 2026): the bar, the ⋯ menu and the comment
          // box were fixed Light colours, a pale strip on a Night page.
          borderBottom: "1px solid rgba(var(--scrim-rgb),0.06)",
          background: "var(--cream-92)",
          backdropFilter: "blur(12px)",
          WebkitBackdropFilter: "blur(12px)",
        }}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          style={{
            width: 34,
            height: 34,
            borderRadius: 999,
            border: "1px solid rgba(var(--scrim-rgb),0.10)",
            background: "var(--paper-70)",
            color: "var(--charcoal)",
            fontSize: 18,
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
          }}
        >
          ×
        </button>
        {showSpeaker ? (
          <Link
            href={speaker.href ?? "#"}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              textDecoration: "none",
              color: "inherit",
              flex: 1,
              minWidth: 0,
              // Leave room for the kebab when it's rendered, otherwise
              // long names crash into it.
              paddingRight: canDelete ? 4 : 0,
            }}
          >
            <div
              style={{
                width: 32,
                height: 32,
                // A club's tile is square-cornered, as on the feed.
                borderRadius: speaker.kind === "club" ? 9 : "50%",
                background: speaker.imageUrl
                  ? `url(${speaker.imageUrl}) center/cover`
                  : "#1C1C1E",
                color: "#fff",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontFamily: "Fraunces, serif",
                fontWeight: 800,
                fontSize: 12,
                flexShrink: 0,
              }}
            >
              {!speaker.imageUrl ? initialsOf(speaker.name.replace(/^@/, "")) : null}
            </div>
            <div style={{ flex: 1, minWidth: 0, lineHeight: 1.2 }}>
              <div
                style={{
                  fontFamily: "Fraunces, serif",
                  fontWeight: 800,
                  fontSize: 14,
                  color: "var(--charcoal)",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {speaker.name}
              </div>
              <div
                style={{
                  fontSize: 11,
                  // This bar stays light in Night too, so the grey is the
                  // Light value of --ink-muted, not the token (5.5:1 here;
                  // the old #8A8580 was 3.6:1).
                  color: "#6C6761",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {speaker.handleLabel}
                {post?.created_at
                  ? `${speaker.handleLabel ? " · " : ""}${relTime(post.created_at)}${post.edited_at ? ` · ${EDITED_LABEL}` : ""}`
                  : ""}
              </div>
            </div>
          </Link>
        ) : (
          <div style={{ flex: 1 }} />
        )}
        <div style={{ position: "relative", flexShrink: 0 }}>
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            aria-label={menuOpen ? "Close post menu" : "Open post menu"}
            aria-expanded={menuOpen}
            style={{
              width: 34,
              height: 34,
              borderRadius: 999,
              border: "1px solid rgba(var(--scrim-rgb),0.10)",
              background: menuOpen
                ? "var(--charcoal)"
                : "var(--paper-70)",
              color: menuOpen ? "var(--cream)" : "var(--charcoal)",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
              lineHeight: 0,
            }}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
              <circle cx="3"  cy="8" r="1.5" fill="currentColor" />
              <circle cx="8"  cy="8" r="1.5" fill="currentColor" />
              <circle cx="13" cy="8" r="1.5" fill="currentColor" />
            </svg>
          </button>
          {menuOpen ? (
            <>
              {/* Click-away backdrop. Transparent, sits below the
                  menu but above the rest of the viewer so any tap
                  outside the menu closes it. */}
              <button
                type="button"
                aria-label="Dismiss menu"
                onClick={() => setMenuOpen(false)}
                style={{
                  position: "fixed",
                  inset: 0,
                  background: "transparent",
                  border: "none",
                  cursor: "default",
                  zIndex: 1,
                }}
              />
              <div
                role="menu"
                style={{
                  position: "absolute",
                  top: 40,
                  right: 0,
                  minWidth: 180,
                  background: "var(--paper)",
                  backdropFilter: "blur(14px)",
                  WebkitBackdropFilter: "blur(14px)",
                  border: "1px solid rgba(var(--scrim-rgb),0.10)",
                  borderRadius: 12,
                  boxShadow:
                    "0 14px 30px rgba(0,0,0,0.16), 0 2px 6px rgba(0,0,0,0.08)",
                  padding: 6,
                  zIndex: 2,
                }}
              >
                <ViewerMenuItem
                  label="Send to chats"
                  onClick={() => {
                    setMenuOpen(false);
                    setShareOpen(true);
                  }}
                />
                {inApp ? (
                  <ViewerMenuItem
                    label="Share to other apps"
                    onClick={() => {
                      setMenuOpen(false);
                      void share();
                    }}
                  />
                ) : null}
                <ViewerMenuItem
                  label="Copy link"
                  onClick={() => {
                    setMenuOpen(false);
                    // Straight from the tap, so the clipboard still counts it
                    // as the student's gesture; toasts "Link copied" or why not.
                    void copyText(
                      `${window.location.origin}/posts/${encodeURIComponent(postId)}`,
                    );
                  }}
                />
                {/* Club model (Oct 16): someone else's club post. The club's
                    posts leave the feed (at once, when the feed holds this
                    mute); nothing else changes, and the club isn't told. */}
                {!owner && club ? (
                  <ViewerMenuItem
                    label={muteClubRowLabel(club)}
                    onClick={() => {
                      setMenuOpen(false);
                      void muteClub(club);
                    }}
                  />
                ) : null}
                {!owner ? (
                  <ViewerMenuItem
                    label="Report post"
                    tone="danger"
                    onClick={() => {
                      setMenuOpen(false);
                      // Was a one-tap `reason_code: "other"` with no picker.
                      setReportTarget({
                        type: "post",
                        id: postId,
                        authorId: author?.id ?? null,
                        authorName: authorLabel,
                      });
                    }}
                  />
                ) : null}
                {!owner && author?.id ? (
                  <ViewerMenuItem
                    label={blocking ? "Blocking…" : "Block author"}
                    tone="danger"
                    disabled={blocking}
                    onClick={() => {
                      setMenuOpen(false);
                      void blockAuthor();
                    }}
                  />
                ) : null}
                {/* The server's `is_owner` only, never `canDelete`: ProfileMobile
                    passes canDelete on your own profile, where the Saved and
                    Reposts tabs open OTHER people's posts in this viewer.
                    Never on a moderator-removed post (the route 409s it). */}
                {isOwner && post && !post.removed_at ? (
                  <ViewerMenuItem
                    label="Edit post"
                    disabled={!post}
                    onClick={() => {
                      setMenuOpen(false);
                      setEditOpen(true);
                    }}
                  />
                ) : null}
                {/* The server's `viewer_can_delete` only (C3): the author, or a
                    current owner / admin of the post's club. It is already
                    false on a removed post; the second check is the belt. */}
                {viewerCanDelete && post && !post.removed_at ? (
                  <ViewerMenuItem
                    label={deleting ? "Deleting…" : "Delete post"}
                    tone="danger"
                    disabled={deleting}
                    onClick={() => {
                      setMenuOpen(false);
                      void handleDelete();
                    }}
                  />
                ) : null}
              </div>
            </>
          ) : null}
        </div>
      </header>

      {/* Body */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          padding: "14px 16px calc(80px + env(safe-area-inset-bottom, 0px))",
          display: "flex",
          flexDirection: "column",
          gap: 14,
        }}
      >
        {loadErr ? (
          <div style={{ paddingTop: 18 }}>
            <LoadFailed
              failure={loadErr}
              onRetry={() => {
                setLoadErr(null);
                setAttempt((n) => n + 1);
              }}
            />
          </div>
        ) : !post ? (
          <PostViewerSkeleton />
        ) : owner && post.removed_at ? (
          // The author's own view, gated the same way the other four are
          // (campus-home's feed card, CampusMobile's card, the CommentRow
          // below, MessagesMobile's bubble). RLS already means only the
          // author is served a removed post, but the card's own sentence is
          // "Only you can see this post" — one service-client branch added to
          // `/api/posts/[id]` and a stranger opening a shared link would be
          // told a moderator removed it and that they alone can see it.
          <RemovedContentCard
            kind="post"
            removedAt={post.removed_at}
            removedReason={post.removed_reason}
          />
        ) : (
          // The real post crossfades in where the skeleton stood. Its own
          // column, with the body's gap, since this layer now holds the rows.
          <Reveal rise={false} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            {isImage ? (
              <div
                role="img"
                aria-label={photoLabel}
                // Keeps the name in the label out of Sentry's speed reports,
                // as on the feed card (CampusMobile): it writes "PostPhoto"
                // for this element and never reads the label.
                data-sentry-element="PostPhoto"
                style={{
                  borderRadius: 14,
                  overflow: "hidden",
                  background: `url(${post.media_url}) center/cover, #EFEAE2`,
                  width: "100%",
                  aspectRatio: "1 / 1",
                  border: "1px solid rgba(var(--scrim-rgb),0.06)",
                }}
              />
            ) : null}

            {isVideo ? (
              <video
                src={post.media_url ?? undefined}
                controls
                playsInline
                preload="metadata"
                poster={post.media_thumbnail_url ?? undefined}
                // The drawer closes on a sideways drag, and scrubbing the
                // timeline is one, so keep vaul's drag handling off it.
                data-vaul-no-drag
                style={{
                  width: "100%",
                  maxHeight: "70vh",
                  borderRadius: 14,
                  border: "1px solid rgba(var(--scrim-rgb),0.06)",
                  background: "#000",
                }}
              />
            ) : null}

            {post.content ? (
              <p
                style={{
                  margin: 0,
                  fontFamily: "DM Sans, sans-serif",
                  fontSize: 15,
                  lineHeight: 1.5,
                  whiteSpace: "pre-wrap",
                  color: "var(--charcoal)",
                }}
              >
                {renderInlineContent(post.content, post.tags)}
              </p>
            ) : null}

            {/* No tag chips under the caption (Oct 19, 2026, critique
                decision 5): the tags are tappable inside it, and the screen
                no longer shows each tag twice. */}

            {/* Engagement bar. Spacing is tighter than the four-item bar it
                grew out of: with Views — and, on the author's own post, the
                saves count — this carries six items, and at the old
                18px + 8px-a-side it pushed Save off a 375px screen, which
                (the body scrolls vertically) would have let the whole post
                slide sideways. It wraps rather than overflowing if a count
                ever runs to four digits. */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                flexWrap: "wrap",
                columnGap: 12,
                rowGap: 8,
                paddingTop: 8,
                borderTop: "1px solid rgba(var(--scrim-rgb),0.06)",
              }}
            >
              <EngagementButton
                label={String(eng.likeCount)}
                active={eng.liked}
                pressed={eng.liked}
                ariaLabel={`${eng.liked ? "Unlike" : "Like"}, ${eng.likeCount} ${eng.likeCount === 1 ? "like" : "likes"}`}
                onTap={toggleLike}
                // The count is words, so it reads --tag-ink (raw coral is
                // 2.9:1 on cream). The heart keeps its coral (HeartIcon).
                activeColor="var(--tag-ink)"
                // Pops on a like (not on load: the bar first mounts with
                // the loaded value). LikeBurst's coral is the heart's own.
                icon={
                  <LikeBurst liked={eng.liked} burst={likeBurst}>
                    <HeartIcon filled={eng.liked} />
                  </LikeBurst>
                }
              />
              <EngagementButton
                label={String(eng.commentCount)}
                // Reopening remounts the list, so forget which comments were
                // posted here: they'd rise in again. Nothing posts while
                // it's closed (the composer goes with it).
                onTap={() => {
                  setCommentsOpen((v) => !v);
                  setNewCommentIds(new Set());
                }}
                icon={<ChatIcon />}
              />
              {/* On/off with its count, green when on (the feed card's colour
                  for a repost), Oct 19, 2026. */}
              <EngagementButton
                label={String(eng.repostCount)}
                active={eng.reposted}
                pressed={eng.reposted}
                activeColor="var(--ok-ink)"
                ariaLabel={`${eng.reposted ? "Undo repost" : "Repost"}, ${eng.repostCount} ${eng.repostCount === 1 ? "repost" : "reposts"}`}
                onTap={toggleRepost}
                icon={<RepostIcon />}
              />
              {/* Views. The number is public — the feed card shows it to
                  everyone — so it renders on every viewport for every
                  reader. Only the author can tap through to the people
                  behind it: counts are public, identities are private.
                  A club's post lets every officer tap through too, to a
                  count with no names (design call d, Dec 16, 2026). */}
              {isOwner || managesClubPost ? (
                <EngagementButton
                  label={String(counts.views)}
                  ariaLabel={
                    managesClubPost
                      ? `${counts.views} views — see how many people saw this`
                      : `${counts.views} views — see who saw this`
                  }
                  onTap={() => setAudienceKind("viewers")}
                  icon={<EyeIcon />}
                />
              ) : (
                <EngagementStat label={String(counts.views)} icon={<EyeIcon />} />
              )}
              {/* Saves, author only. Absent means the count couldn't be read,
                  and an unread count shows as nothing rather than as 0. It
                  counts OTHER people (the author's own bookmark is excluded),
                  which is why tapping Save below never moves it. It sits with
                  Views, on the left: both are the author's own numbers, it
                  keeps the bar's icon-then-count pattern (a bare trailing
                  number reads as belonging to the eye beside it), and it puts
                  a gap between it and the Save toggle — two adjacent small
                  targets, one of which writes a bookmark. */}
              {isOwner && typeof counts.saves === "number" && counts.saves > 0 ? (
                <EngagementButton
                  label={String(counts.saves)}
                  ariaLabel={`${counts.saves} saves`}
                  onTap={() => setAudienceKind("savers")}
                  icon={<BookmarkIcon />}
                />
              ) : null}
              {/* `margin-left:auto` rather than a `flex:1` spacer element: the
                  spacer only grows AFTER lines are formed, so when the bar
                  wraps it would strand Save at the far left of line 2 while
                  pushing the last left-hand item to the far right of line 1.
                  An auto margin is resolved per line, so Save keeps the right
                  edge of whichever line it lands on. */}
              <div
                style={{
                  marginLeft: "auto",
                  display: "inline-flex",
                  alignItems: "center",
                  columnGap: 12,
                }}
              >
                <EngagementButton
                  label=""
                  active={eng.saved}
                  pressed={eng.saved}
                  ariaLabel={eng.saved ? "Unsave" : "Save"}
                  onTap={toggleSave}
                  activeColor="var(--charcoal)"
                  icon={<BookmarkIcon filled={eng.saved} />}
                />
              </div>
            </div>

            {/* Comments drawer */}
            {commentsOpen ? (
              <div style={{ borderTop: "1px solid rgba(var(--scrim-rgb),0.06)", paddingTop: 10 }}>
                <div
                  style={{
                    fontFamily: "DM Sans, sans-serif",
                    fontSize: 11,
                    fontWeight: 700,
                    letterSpacing: "0.16em",
                    textTransform: "uppercase",
                    color: "var(--ink-muted)",
                    marginBottom: 10,
                  }}
                >
                  Comments
                </div>
                {comments === null ? (
                  commentsErr ? (
                    <LoadFailed
                      compact
                      failure={commentsErr}
                      onRetry={() => setCommentsErr(null)}
                    />
                  ) : (
                    <div style={{ color: "var(--ink-muted)", fontSize: 13, padding: "12px 0" }}>
                      Loading…
                    </div>
                  )
                ) : comments.length === 0 ? (
                  <div style={{ color: "var(--ink-muted)", fontSize: 13, padding: "12px 0" }}>
                    Be the first to comment.
                  </div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                    {comments.map((c) => {
                      const row = (
                        <CommentRow
                          key={c.id}
                          c={c}
                          isMine={c.viewer_is_author === true || (!!me && c.user_id === me)}
                          onDelete={() => void removeOwnComment(c)}
                          onSaveEdit={(text) => saveOwnComment(c, text)}
                          // Hidden while we don't know who is reading: the
                          // route answers a report on your own comment with a
                          // 400 the student never sees as a sentence.
                          onReport={
                            me && c.user_id !== me
                              ? () =>
                                  setReportTarget({
                                    type: "comment",
                                    id: c.id,
                                    authorId: c.author?.id ?? c.user_id,
                                    authorName:
                                      c.author?.name ||
                                      (c.author?.handle ? `@${c.author.handle}` : null),
                                  })
                              : undefined
                          }
                        />
                      );
                      // One at a time, so no stagger to speak of.
                      return newCommentIds.has(c.id) ? (
                        <Reveal key={c.id}>{row}</Reveal>
                      ) : (
                        row
                      );
                    })}
                  </div>
                )}
              </div>
            ) : null}
          </Reveal>
        )}
      </div>

      {/* Composer — sticky at the bottom over the body's bottom padding.
          Not under a post that didn't load: there's nothing to reply to. */}
      {commentsOpen && !loadErr ? (
        <div
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            bottom: 0,
            padding:
              "8px 12px calc(8px + env(safe-area-inset-bottom, 0px))",
            background: "var(--cream-92)",
            backdropFilter: "blur(14px)",
            WebkitBackdropFilter: "blur(14px)",
            borderTop: "1px solid rgba(var(--scrim-rgb),0.08)",
            display: "flex",
            gap: 8,
            alignItems: "center",
          }}
        >
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value.slice(0, 1000))}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void submitComment();
              }
            }}
            placeholder="Add a comment…"
            style={{
              flex: 1,
              padding: "10px 14px",
              borderRadius: 999,
              border: "1px solid rgba(var(--scrim-rgb),0.10)",
              background: "var(--paper)",
              fontFamily: "DM Sans, sans-serif",
              fontSize: 14,
              outline: "none",
              color: "var(--charcoal)",
            }}
          />
          <button
            type="button"
            onClick={submitComment}
            disabled={posting || !draft.trim()}
            aria-busy={posting}
            className={vbButton({ variant: "primary", size: "sm" })}
            style={{ flexShrink: 0 }}
          >
            Post
          </button>
        </div>
      ) : null}
          </motion.div>
        </Drawer.Content>
      </Drawer.Portal>

      {shareOpen ? (
        <SharePostSheet
          postId={postId}
          postTitle={post?.content ?? ""}
          postPosterUrl={
            (post && "media_thumbnail_url" in post
              ? (post as { media_thumbnail_url?: string | null }).media_thumbnail_url
              : null) ??
            (post && "media_url" in post
              ? (post as { media_url?: string | null }).media_url
              : null) ??
            null
          }
          // "by Canal Run Club" on a club's post, for everyone, its officer
          // included (club-voice.ts); the author's name on a person's post.
          authorName={showSpeaker && speaker.name !== "Member" ? speaker.name : null}
          // This sheet sits inside the viewer's own open drawer. Without
          // `nested`, closing it hands the page's scroll position back and
          // clears vaul's body-lock while the viewer is still full-screen —
          // iOS Safari only. See the Nesting note in SharePostSheet.
          nested
          onClose={() => setShareOpen(false)}
        />
      ) : null}

      {/* Edit post, author only (the menu item keys on `is_owner`). Mounted
          only while open, `nested` for the same vaul body-lock reason as the
          share sheet. The PATCH route re-checks ownership (and club officer
          role). */}
      {editOpen && post ? (
        <EditPostSheet
          nested
          postId={postId}
          initialContent={post.content ?? ""}
          hasMedia={!!post.media_url}
          removed={!!post.removed_at}
          onClose={() => setEditOpen(false)}
          onSaved={(p) => {
            setPost((prev) =>
              prev
                ? { ...prev, content: p.content, tags: p.tags, edited_at: p.edited_at }
                : prev,
            );
            onEdited?.(p);
          }}
        />
      ) : null}

      {/* Who saw / who saved. Mounted only while open — the owner-only fetch
          behind it should never run for a sheet nobody asked for — and
          `nested` for the same vaul body-lock reason as the share sheet. */}
      {audienceKind ? (
        <PostAudienceSheet
          postId={postId}
          kind={audienceKind}
          nested
          onClose={() => setAudienceKind(null)}
        />
      ) : null}

      {/* One report sheet for the post and for any comment. `nested` for the
          same vaul body-lock reason as the share sheet. */}
      {reportTarget ? (
        <ReportSheet
          variant="sheet"
          nested
          target={reportTarget}
          onClose={() => setReportTarget(null)}
          // Block offered after a report lands reaches the list underneath
          // too, the same as the ⋯ menu's own Block author.
          onBlocked={() => onBlocked?.()}
        />
      ) : null}

    </Drawer.Root>
  );
}

// ── Mute a club's posts (club model, Franky, Oct 16) ─────────────────────────

/** Mute this club's posts; true when it went through (a refusal toasts why). */
export type ClubMuteFn = (club: FeedClub) => Promise<boolean>;

/** What a screen does with its cards when a mute, or its Undo, went through. */
export type ClubMuteChange = (club: FeedClub, muted: boolean) => void;

/**
 * Mute a club's posts. `mute` POSTs `/api/orgs/<handle>/mute` (`clubMuteUrl`);
 * a refusal toasts why and answers false. On a yes, `onChange(club, true)`
 * runs (the feed takes the club's cards off the screen at once: wave-2
 * repair, finding 1) and the app's own toast says what happened with Undo
 * for `MUTE_UNDO_MS` (its `button`: one toast host, finding 23). Undo DELETEs
 * the mute, says so, and runs `onChange(club, false)` (the feed reloads, so
 * the posts come back).
 *
 * CampusMobile and the desktop feed (`campus-home.tsx` FeedTabBody) hold one
 * for all their cards and hand it to the post viewer (`onMuteClub`), so a
 * mute made in the viewer clears the feed under it; a viewer opened anywhere
 * else holds its own, with nothing to take off.
 */
export function useClubMute(onChange?: ClubMuteChange): { mute: ClubMuteFn } {
  // A mute is out: a second tap waits for it rather than sending another.
  const outRef = useRef(false);
  const changeRef = useRef(onChange);
  useEffect(() => {
    changeRef.current = onChange;
  }, [onChange]);
  const mute = useCallback<ClubMuteFn>(async (club) => {
    if (outRef.current) return false;
    outRef.current = true;
    const r = await vibeRequest(clubMuteUrl(club.handle), {
      method: "POST",
      failure: muteFailureLine(club),
    });
    outRef.current = false;
    if (!r.ok) return false;
    changeRef.current?.(club, true);
    toast({
      message: clubMutedLine(club),
      tone: "info",
      durationMs: MUTE_UNDO_MS,
      button: {
        label: MUTE_UNDO_LABEL,
        onPress: () => {
          void vibeRequest(clubMuteUrl(club.handle), {
            method: "DELETE",
            failure: unmuteFailureLine(club),
            success: clubUnmutedLine(club),
          }).then((u) => {
            if (u.ok) changeRef.current?.(club, false);
          });
        },
      },
    });
    return true;
  }, []);
  return { mute };
}

/** Row in the 3-dot dropdown menu. Centralizes the menu-item style so
 *  Copy link / Report / Delete all read the same. */
function ViewerMenuItem({
  label,
  onClick,
  tone,
  disabled = false,
}: {
  label: string;
  onClick: () => void;
  tone?: "danger";
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={() => {
        if (!disabled) onClick();
      }}
      disabled={disabled}
      style={{
        display: "block",
        width: "100%",
        textAlign: "left",
        padding: "10px 12px",
        border: "none",
        background: "transparent",
        borderRadius: 8,
        fontFamily: "DM Sans, sans-serif",
        fontSize: 14,
        fontWeight: 600,
        color: tone === "danger" ? "var(--error-ink)" : "var(--charcoal)",
        cursor: disabled ? "default" : "pointer",
        opacity: disabled ? 0.6 : 1,
      }}
    >
      {label}
    </button>
  );
}

function CommentRow({
  c,
  isMine = false,
  onReport,
  onDelete,
  onSaveEdit,
}: {
  c: Comment;
  /** The viewer wrote it — the only person the row is served to once it has
   *  been removed, and the one person who is never offered Report. */
  isMine?: boolean;
  /** Your own comment's Delete and Edit (OwnComment.tsx); used when isMine. */
  onDelete?: () => void;
  onSaveEdit?: (text: string) => Promise<boolean>;
  /** Absent when reporting doesn't apply (their own comment, or we can't
   *  tell who is reading): no ⋯ is drawn at all. */
  onReport?: () => void;
}) {
  const a = c.author;
  const [editing, setEditing] = useState(false);
  // Unreachable today: `/api/posts/[id]/comments` selects an explicit column
  // list with neither `removed_at` nor `removed_reason`.
  if (isMine && c.removed_at) {
    return (
      <RemovedContentCard
        kind="comment"
        compact
        removedAt={c.removed_at}
        removedReason={c.removed_reason}
      />
    );
  }
  return (
    <div style={{ display: "flex", gap: 10 }}>
      <div
        style={{
          width: 28,
          height: 28,
          borderRadius: "50%",
          background: a?.avatar_url
            ? `url(${a.avatar_url}) center/cover`
            : "var(--charcoal)",
          color: "var(--paper)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontFamily: "Fraunces, serif",
          fontWeight: 700,
          fontSize: 11,
          flexShrink: 0,
        }}
      >
        {!a?.avatar_url ? initialsOf(a?.name ?? a?.handle) : null}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 12, color: "var(--charcoal)", lineHeight: 1.4 }}>
          <span style={{ fontWeight: 700 }}>
            {a?.name ?? (a?.handle ? `@${a.handle}` : "someone")}
          </span>{" "}
          {editing ? null : <span style={{ color: "var(--ink-2)" }}>{c.content}</span>}
        </div>
        {editing && onSaveEdit ? (
          <CommentEditBox
            initial={c.content}
            fontSize={16}
            onCancel={() => setEditing(false)}
            onSave={onSaveEdit}
          />
        ) : null}
        <div
          style={{
            fontSize: 10,
            color: "var(--ink-muted)",
            marginTop: 2,
            display: "flex",
            gap: 12,
            alignItems: "center",
          }}
        >
          <span>{relTime(c.created_at)}</span>
          {isMine && onDelete && !editing ? (
            <OwnCommentActions
              createdAt={c.created_at}
              onEdit={() => setEditing(true)}
              onDelete={onDelete}
            />
          ) : null}
        </div>
      </div>
      {onReport ? (
        <button
          type="button"
          onClick={onReport}
          aria-label="Report this comment"
          style={{
            flexShrink: 0,
            // 32px of thumb around a glyph that reads as a hairline.
            width: 32,
            height: 32,
            marginTop: -4,
            marginRight: -6,
            background: "transparent",
            border: "none",
            color: "var(--ink-muted)",
            fontSize: 15,
            lineHeight: 1,
            cursor: "pointer",
            WebkitTapHighlightColor: "transparent",
          }}
        >
          ⋯
        </button>
      ) : null}
    </div>
  );
}

/** One item in the engagement bar, so the tappable and the static entries
 *  (below) can't drift apart. `cursor` is the only difference. */
function engagementItemStyle(color: string, tappable: boolean): React.CSSProperties {
  return {
    display: "inline-flex",
    alignItems: "center",
    gap: 5,
    // 4px a side, not 8: see the bar's own note — six items have to fit a
    // 375px phone without the post being able to scroll sideways.
    padding: "6px 4px",
    background: "transparent",
    border: "none",
    color,
    fontFamily: "DM Sans, sans-serif",
    fontSize: 13,
    fontWeight: 600,
    cursor: tappable ? "pointer" : "default",
  };
}

function EngagementButton({
  label,
  icon,
  onTap,
  active,
  activeColor,
  ariaLabel,
  pressed,
}: {
  label: string;
  icon: React.ReactNode;
  onTap: () => void;
  active?: boolean;
  activeColor?: string;
  /** For a button whose visible text is only a number — "12" says nothing
   *  about what tapping it does. */
  ariaLabel?: string;
  /** An on/off button (Like, Repost, Save): its state, for screen readers. */
  pressed?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onTap}
      aria-label={ariaLabel}
      aria-pressed={pressed}
      className="vibe-press"
      style={engagementItemStyle(active && activeColor ? activeColor : "var(--ink-2)", true)}
    >
      {icon}
      {label ? <span>{label}</span> : null}
    </button>
  );
}

/** The non-interactive twin: a number that is worth reading but leads
 *  nowhere. Not a disabled <button> — there is no action to disable, and a
 *  disabled control is skipped by the screen reader that should still hear
 *  the count. */
function EngagementStat({ label, icon }: { label: string; icon: React.ReactNode }) {
  return (
    <span style={engagementItemStyle("var(--ink-2)", false)}>
      {icon}
      {label ? <span>{label}</span> : null}
    </span>
  );
}

// ── inline icons (kept here so the viewer is fully self-contained) ──
function HeartIcon({ filled }: { filled?: boolean }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill={filled ? "#FF5C35" : "none"} stroke={filled ? "#FF5C35" : "currentColor"} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
    </svg>
  );
}
function ChatIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
    </svg>
  );
}
function RepostIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <polyline points="17 1 21 5 17 9" />
      <path d="M3 11V9a4 4 0 0 1 4-4h14" />
      <polyline points="7 23 3 19 7 15" />
      <path d="M21 13v2a4 4 0 0 1-4 4H3" />
    </svg>
  );
}
function BookmarkIcon({ filled }: { filled?: boolean }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
    </svg>
  );
}
/** The same eye the desktop feed row draws (campus-home.tsx EyeIcon), at this
 *  bar's 18px so it sits level with the heart and the bookmark beside it. Its
 *  own 16-unit viewBox comes along, so the shape is identical, not a redraw. */
function EyeIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 16 16" fill="none" aria-hidden>
      <path
        d="M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8s-2.5 4.5-6.5 4.5S1.5 8 1.5 8z"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <circle cx="8" cy="8" r="2" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}
function ShareIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" />
      <polyline points="16 6 12 2 8 6" />
      <line x1="12" y1="2" x2="12" y2="15" />
    </svg>
  );
}

function PostViewerSkeleton() {
  return (
    <>
      <div style={{ aspectRatio: "1/1", borderRadius: 14, background: "rgba(var(--scrim-rgb),0.06)" }} />
      <div style={{ height: 14, borderRadius: 6, background: "rgba(var(--scrim-rgb),0.06)", width: "85%" }} />
      <div style={{ height: 14, borderRadius: 6, background: "rgba(var(--scrim-rgb),0.06)", width: "60%" }} />
    </>
  );
}

// Inline @handle / #tag linkifier, the same cutter as the feed card and the
// desktop row (src/lib/feed/caption-segments.ts, Oct 19, 2026). Mentions route
// to /profile/<handle>; a #tag routes to the campus feed filtered to it, and
// only a tag the post SAVED lights up, so what you can tap always filters to
// this post. Both read --tag-ink: as words, raw coral is only 2.9:1 on cream.
function renderInlineContent(text: string, savedTags: string[] | null): React.ReactNode {
  return captionSegments(text, savedTags).map((seg, i) =>
    seg.kind === "mention" ? (
      <Link
        key={i}
        href={`/profile/${encodeURIComponent(seg.handle)}`}
        style={{ color: "var(--tag-ink)", fontWeight: 600, textDecoration: "none" }}
      >
        {seg.text}
      </Link>
    ) : seg.kind === "tag" ? (
      <Link
        key={i}
        href={`/campus?tab=feed&tag=${encodeURIComponent(seg.tag)}`}
        aria-label={`Show posts tagged #${seg.tag}`}
        style={{ color: "var(--tag-ink)", fontWeight: 600, textDecoration: "none" }}
      >
        {seg.text}
      </Link>
    ) : (
      <span key={i}>{seg.text}</span>
    ),
  );
}

function initialsOf(s: string | null | undefined): string {
  if (!s) return "?";
  return s.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join("").toUpperCase() || "?";
}

function relTime(iso: string): string {
  const d = (Date.now() - new Date(iso).getTime()) / 1000;
  if (d < 60) return "just now";
  if (d < 3600) return `${Math.floor(d / 60)}m`;
  if (d < 86400) return `${Math.floor(d / 3600)}h`;
  if (d < 86400 * 7) return `${Math.floor(d / 86400)}d`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
