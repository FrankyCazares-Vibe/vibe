import { NextResponse } from "next/server";

import { isMissingColumnError } from "@/lib/db/missing-column";
import {
  contentBlockedResponse,
  requireCanPublish,
  requireNotRestricted,
} from "@/lib/moderation/access";
import { checkText } from "@/lib/moderation/text-filter";
import {
  extractMentionHandles,
  insertMentionNotifications,
  resolveMentionedUserIds,
} from "@/lib/mentions";
import { loadOrgRole } from "@/lib/orgs/following";
import { orgContentAccessAsService } from "@/lib/orgs/hidden-org-access";
import type { OrgRole } from "@/lib/orgs/join-state";
import { orgAssetProxyUrl } from "@/lib/org-asset-url";
import { withPostMediaUrls } from "@/lib/post-media-url";
import { withClubVoice } from "@/lib/posts/club-voice";
import { purgeDeletedPostMedia } from "@/lib/posts/delete-media-store";
import { addedHandles, checkPostEdit, extractPostTags } from "@/lib/posts/edit";
import { loadPostEngagementCounts } from "@/lib/posts/engagement-counts";
import { loadHonestViewRows } from "@/lib/posts/honest-views";
import { firstBlockedPostTag } from "@/lib/posts/post-tag-filter";
import {
  isClubPostDeleteRole,
  isModeratorRemoved,
  viewerCanDeletePost,
} from "@/lib/posts/viewer-can-delete";
import { kickPushDrain } from "@/lib/push/dispatch";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { loadPairBlock } from "@/lib/safety/pair-block";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  createSupabaseServiceClient,
  isSupabaseServiceConfigured,
} from "@/lib/supabase/service";

/**
 * The columns PATCH reads before an edit and returns after one. `edited_at`
 * is written only by the `posts_stamp_edited` trigger (migration
 * 20260916130000); this route reads it and never sends it. `org_id` marks a
 * club post, which only a current owner / admin of that club may edit.
 */
const EDIT_COLS =
  "id,user_id,org_id,type,status,content,tags,media_url,media_thumbnail_url,created_at,edited_at";

/**
 * Who may edit a club post: the same roles that may publish one as the club
 * (`POST_AS_ORG_ROLES` in orgs/[slug]/posts/route.ts). Editing a club post
 * puts words in the club's mouth just as publishing one does.
 */
const EDIT_AS_ORG_ROLES: readonly OrgRole[] = Object.freeze(["owner", "admin"]);

/**
 * What the moderation migration adds to `posts`. Production does not have them
 * yet, so the GET select is built twice — once with, and, for a 42703 naming
 * one of these two and nothing else, once without.
 */
const MODERATION_POST_COLUMNS = ["removed_at", "removed_reason"] as const;

type RouteContext = { params: Promise<{ id: string }> };

/**
 * Single post fetch for the viewer modal (P1-015). Returns the post + author
 * + counts (likes, comments, views, reposts, saves) + viewer-relative state
 * (liked, saved, and since Oct 19, 2026 reposted) + `is_owner`. One roundtrip
 * on modal open instead of three.
 *
 * WHY `is_owner` IS COMPUTED HERE. Both post viewers used to be told who the
 * author was by their caller — `PostViewerMobile` takes a `canDelete` prop and
 * only ProfileMobile passes it, so on the feed and on a shared link the viewer
 * did not know it was looking at its own post. An owner-only affordance ("who
 * saw this") cannot be built on a flag the caller forgets to pass, so the
 * server that already knows says so.
 *
 * `viewer_can_delete` (S68 officer tools, contract C3) is the same idea for
 * Delete: false on a moderator-removed post; true for the author, or for a
 * current owner / admin of the post's club who isn't suspended or banned —
 * DELETE's own check (clubOfficerMayDelete), so the two can't disagree. Edit
 * stays author-only and keys off `is_owner` (and `removed_at`).
 *
 * WHY `counts.views` IS NOT `posts.view_count`. The stored counter includes
 * the author refreshing their own post (`record_post_view` had no self-view
 * guard until 20260912100500; 71 of 149 live ledger rows were self-views), so
 * the number here is tallied from the `post_views` ledger with the author's
 * own rows dropped — the same figure the feed card shows. See
 * src/lib/posts/honest-views.ts.
 *
 * `counts.saves` is OPTIONAL: the key is omitted, never sent as 0, when the
 * bookmarks count cannot be read. Zero saves and an unreadable count are
 * different claims and the client has to be able to tell them apart.
 *
 * `counts.saves` COUNTS OTHER PEOPLE — the author's own bookmark is excluded
 * (see loadSaveCount) so it can never disagree by one with the savers list at
 * /api/me/posts/[id]/savers, which excludes it too. `viewer.saved` below is
 * the caller's OWN bookmark and carries no such exclusion, so for the author
 * the two move independently: an owner who taps Save flips `viewer.saved` to
 * true while `counts.saves` stays where it was. That is correct — "12 saves"
 * means twelve other people — but it means a client MUST NOT optimistically
 * bump `counts.saves` on a Save tap when `is_owner` is true, or the number it
 * paints will be contradicted by the very next fetch.
 *
 * `counts.likes` / `counts.reposts` COME FROM AN RPC (`post_engagement_counts`,
 * T1). `post_likes` and `post_reposts` return only the caller's own rows once
 * T1's policy file lands, so counting rows would read 0 or 1. The RPC returns
 * numbers only, for posts the caller can see. If it fails, both keys are LEFT
 * OUT (Oct 19, 2026, review r2), and so is `counts.comments` when its count
 * fails and any `viewer.*` flag whose own-row read fails. The open post now
 * writes this answer into the record the feed card shares, so a 0 standing in
 * for "couldn't count" would overwrite the card's good number; an absent key
 * leaves it alone (the client skips absent keys).
 *
 * A HIDDEN CLUB'S POST IS "NOT FOUND" (rulings H7). `posts_select_authenticated`
 * lets any signed-in student read any published post by id, club posts
 * included, so the club's hidden status is checked here with the service role:
 * members of the club and platform admins still get the post, and so does its
 * author; everyone else gets the same 404 as a missing post. `org_id` is read
 * for that check and `viewer_can_delete` only, and never sent. `/api/feed`
 * leaves the same posts out for the same people, so no feed card opens to
 * this 404.
 *
 * The check is `orgContentAccess` (src/lib/orgs/hidden-org-access.ts), the
 * same one the like, comment and media routes ask. It fails CLOSED: when the
 * club can't be read, or the service role isn't configured, the post is that
 * same 404 rather than a 500. A bad minute for the database shows a club post
 * as missing, never a hidden one as visible. An answer that was allowed only
 * because the caller is in a hidden club carries `Cache-Control: private,
 * no-store`, like the media route's.
 *
 * A BLOCK EITHER WAY ROUND IS "NOT FOUND" too (S67 security wave 2, A2;
 * report #4): the same 404 as a missing post, so nobody learns they were
 * blocked. posts_select_authenticated refuses the row to a blocked pair once
 * 20260928120000_blocks_in_rls.sql is applied; this check says the same thing
 * before it, and stays as the belt to that brace. It fails closed (an
 * unreadable block list is a 500, never the post). Your own post never reads
 * `blocks`.
 */
export async function GET(_req: Request, ctx: RouteContext) {
  const { id } = await ctx.params;
  if (!id) {
    return NextResponse.json({ ok: false, error: "Missing post id" }, { status: 400 });
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error: authErr,
  } = await supabase.auth.getUser();
  if (authErr || !user) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  // `removed_at` / `removed_reason` ship so the author of a post a moderator
  // took down opens the notice instead of an ordinary post. They cost nothing
  // to anyone else: `posts_select_authenticated` serves a removed row to its
  // author alone, which is what makes "Only you can see it" true. Built twice
  // because the columns land with the moderation migration.
  const readPost = (moderation: boolean) =>
    supabase
      .from("posts")
      .select(
        // `view_count` is read only as the fallback below and is stripped off
        // the post before it ships — nothing should render the inflated counter.
        // `edited_at` (null = never edited) drives the "Edited" marker.
        // `org_id` is read only for the hidden-club check and
        // `viewer_can_delete`, and stripped too.
        "id,user_id,org_id,type,content,tags,media_url,media_thumbnail_url,view_count,created_at,edited_at," +
          (moderation ? "removed_at,removed_reason," : "") +
          // Explicit FK name disambiguates the posts→users embed; see /api/feed for context.
          "author:users!posts_user_id_fkey!inner(id,name,handle,school,major,year,avatar_url)",
      )
      .eq("id", id)
      .maybeSingle();

  let { data: row, error } = await readPost(true);
  if (error && isMissingColumnError(error, MODERATION_POST_COLUMNS)) {
    // A deploy without the moderation migration answers exactly as it did
    // before: a post nothing can have removed yet.
    ({ data: row, error } = await readPost(false));
  }

  if (error) {
    console.error("[posts/:id GET]", error);
    return NextResponse.json({ ok: false, error: "Request failed" }, { status: 500 });
  }
  if (!row) {
    return NextResponse.json({ ok: false, error: "Post not found" }, { status: 404 });
  }

  // The concatenated select string defeats Supabase's row typing
  // (GenericStringError); cast through unknown. `view_count` comes off here so
  // the inflated stored counter never reaches a client — `counts.views` below
  // is the honest number. `org_id` comes off too: the response keys stay
  // exactly what they were before the hidden-club check needed it.
  const {
    view_count: storedViewCount,
    org_id: orgId,
    ...postFields
  } = row as unknown as {
    view_count: number | null;
    org_id: string | null;
  } & Record<string, unknown>;
  const post = postFields as { id: string; user_id: string } & Record<string, unknown>;
  const authorId = String(post.user_id);

  // A hidden club's post answers exactly like a missing one (rulings H7).
  // Checked before any count is read. The author is never locked out of their
  // own words, even after leaving the club, so orgContentAccess (which knows
  // nothing about authors) is only asked about other people's club posts. It
  // fails closed: a failed read counts as hidden, and gets the same 404.
  if (authorId !== user.id) {
    const pair = await loadPairBlock(supabase, user.id, authorId);
    if (!pair.ok) {
      console.error("[posts/:id GET block-check]", pair.error);
      return NextResponse.json({ ok: false, error: "Request failed" }, { status: 500 });
    }
    if (pair.blocked) {
      return NextResponse.json({ ok: false, error: "Post not found" }, { status: 404 });
    }
  }

  let hiddenClub = false;
  if (orgId && authorId !== user.id) {
    const access = await orgContentAccessAsService(orgId, "[posts/:id GET club]");
    if (!access.allowed) {
      return NextResponse.json({ ok: false, error: "Post not found" }, { status: 404 });
    }
    hiddenClub = access.hidden;
  }

  // `viewer_can_delete` (S68 officer tools, C3): never on a removed post; the
  // author always; otherwise a current officer of the post's club, asked with
  // DELETE's own check (clubOfficerMayDelete) so the two can't disagree. It
  // fails closed: a check that can't be made is no Delete, never a 500.
  const removed = isModeratorRemoved(post.removed_at);
  const isAuthor = authorId === user.id;
  const officerCheck: Promise<boolean> =
    !removed && !isAuthor && orgId
      ? clubOfficerMayDelete(orgId, user.id, "[posts/:id GET role]").then(
          (r) => r.ok,
          (e: unknown) => {
            console.error("[posts/:id GET role]", e);
            return false;
          },
        )
      : Promise.resolve(false);

  // `viewer_manages_club_post` (design call d, Dec 16, 2026): a club's post,
  // and the caller wrote it or is a current owner / admin of that club. The
  // "Who saw this" entry hangs off it, and GET /api/me/posts/[id]/viewers
  // lets in exactly these people (assertPostAudienceAccess), with a number
  // and never names. Removed posts and restrictions don't change it: it is a
  // count, not an action. Fails closed: a role that can't be read is false.
  const manageCheck: Promise<boolean> = !orgId
    ? Promise.resolve(false)
    : isAuthor
      ? Promise.resolve(true)
      : !isSupabaseServiceConfigured()
        ? Promise.resolve(false)
        : loadOrgRole(createSupabaseServiceClient(), orgId, user.id).then(
            (r) => r.ok && isClubPostDeleteRole(r.role),
            (e: unknown) => {
              console.error("[posts/:id GET manage role]", e);
              return false;
            },
          );

  // The post's club, for "Mute <club>'s posts" in the viewer's ⋯ wherever it
  // opens (a profile, /posts/[id]; wave-2 repair, finding 11): its handle and
  // name, the club card's public words. Only on someone else's post of a club
  // that isn't hidden; a failed read is no club (no Mute row), never a 500.
  const clubRead: Promise<{ handle: string; name: string } | null> =
    orgId && !isAuthor && !hiddenClub && isSupabaseServiceConfigured()
      ? Promise.resolve(
          createSupabaseServiceClient().from("orgs").select("handle,name").eq("id", orgId).is("hidden_at", null).maybeSingle(),
        ).then(
          ({ data, error: clubErr }) => {
            if (clubErr) console.error("[posts/:id GET club name]", clubErr);
            const c = data as { handle?: unknown; name?: unknown } | null;
            return c && typeof c.handle === "string" ? { handle: c.handle, name: typeof c.name === "string" ? c.name : c.handle } : null;
          },
          (e: unknown) => {
            console.error("[posts/:id GET club name]", e);
            return null;
          },
        )
      : Promise.resolve(null);

  // Who the post speaks as (Franky, Dec 7, 2026; src/lib/posts/club-voice.ts):
  // a club's post is the club, alone, for everyone, its author included. The
  // card is the feed's `org` card (name, handle, logo, tick). A hidden club
  // sends none, and its post goes out as its author's own to the few who may
  // open it, as in the feed. A failed read is no card, never a 500: the post
  // then goes out with no author either (below), so it can't fall back to
  // naming the officer.
  type SpeakerClub = { handle: string; name: string; logo_url: string | null; verified: boolean };
  const speakerRead: Promise<SpeakerClub | null | "unread"> =
    orgId && !hiddenClub && isSupabaseServiceConfigured()
      ? Promise.resolve(
          createSupabaseServiceClient()
            .from("orgs")
            .select("handle,name,logo_url,verified")
            .eq("id", orgId)
            .is("hidden_at", null)
            .maybeSingle(),
        ).then(
          ({ data, error: cardErr }) => {
            if (cardErr) {
              console.error("[posts/:id GET club card]", cardErr);
              return "unread" as const;
            }
            const c = data as { handle?: unknown; name?: unknown; logo_url?: unknown; verified?: unknown } | null;
            if (!c || typeof c.handle !== "string") return null;
            return {
              handle: c.handle,
              name: typeof c.name === "string" && c.name.trim() ? c.name : c.handle,
              logo_url: orgAssetProxyUrl(c.handle, typeof c.logo_url === "string" ? c.logo_url : null, "logo"),
              verified: c.verified === true,
            };
          },
          (e: unknown) => {
            console.error("[posts/:id GET club card]", e);
            return "unread" as const;
          },
        )
      : Promise.resolve(orgId && !hiddenClub ? ("unread" as const) : null);

  // Counts + viewer state in parallel — small queries, cheap to fan out.
  // Likes and reposts come from the count RPC (see the docblock): the viewer
  // is `auth.uid()` there, so this must stay the cookie client.
  const [
    engagement,
    commentCountRes,
    viewerLikeRes,
    viewerRepostRes,
    viewerSaveRes,
    viewRows,
    saveCount,
    clubOfficer,
    club,
    speaker,
    managesClubPost,
  ] = await Promise.all([
    loadPostEngagementCounts(supabase, [id]),
    supabase
      .from("post_comments")
      .select("id", { count: "exact", head: true })
      .eq("post_id", id),
    supabase
      .from("post_likes")
      .select("post_id", { count: "exact", head: true })
      .eq("post_id", id)
      .eq("user_id", user.id),
    // "You reposted this" (Oct 19, 2026, critique M1): the open post's Repost
    // is an on/off toggle now, so it has to know where it starts. Counted the
    // same way as the like above: your own row only, on the cookie client
    // (post_reposts serves each account its own rows), head-only.
    supabase
      .from("post_reposts")
      .select("post_id", { count: "exact", head: true })
      .eq("post_id", id)
      .eq("user_id", user.id),
    supabase
      .from("bookmarks")
      .select("id", { count: "exact", head: true })
      .eq("post_id", id)
      .eq("user_id", user.id),
    // Honest views: the ledger, with this post's author's own rows dropped.
    loadHonestViewRows([id], new Map([[id, authorId]])),
    loadSaveCount(id, authorId),
    officerCheck,
    clubRead,
    speakerRead,
    manageCheck,
  ]);

  // `null` from the ledger means "we could not read it", not "nobody looked".
  // A single post is a secondary number on a screen whose job is the post
  // itself, so this makes the same call /api/feed:251 does and keeps showing
  // the stored counter rather than failing the fetch — which means the number
  // can fall back to one that still INCLUDES the author's own self-views. The
  // metrics screens make the opposite call (creator-stats 500s) because there
  // the number is the product.
  const views = viewRows === null ? (storedViewCount ?? 0) : viewRows.length;

  // `null` means the RPC failed (the helper logged why). The post still
  // opens; likes and reposts are left out rather than sent as 0 (Oct 19, 2026,
  // review r2), so "couldn't count" never reaches the feed card as "nobody".
  // The same rule for the comment count and each own-row flag below.
  if (engagement === null) {
    console.error("[posts/:id GET counts]");
  }
  const postCounts = engagement === null ? null : (engagement.get(id) ?? { likes: 0, reposts: 0 });
  if (commentCountRes.error) console.error("[posts/:id GET comments count]", commentCountRes.error);
  const ownRow = (label: string, r: { count: number | null; error: unknown }): boolean | undefined => {
    if (r.error) {
      console.error(`[posts/:id GET viewer ${label}]`, r.error);
      return undefined;
    }
    return (r.count ?? 0) > 0;
  };
  const viewerLiked = ownRow("liked", viewerLikeRes);
  const viewerSaved = ownRow("saved", viewerSaveRes);
  const viewerReposted = ownRow("reposted", viewerRepostRes);

  // A club's post loses its officer for everyone but that officer. A club
  // card that couldn't be read still strips them: the club's name is missing
  // for this one open, the officer's is never shown in its place.
  const speakerClub = speaker === "unread" ? null : speaker;
  const { org: _speakerOrg, ...voicedPost } = withClubVoice(
    {
      ...post,
      author: post.author ?? null,
      // An unread card counts as a club here, so the officer still goes.
      org: speaker === "unread" ? ("unread" as const) : speakerClub,
    },
    user.id,
  );
  void _speakerOrg;

  const res = NextResponse.json({
    ok: true,
    post: withPostMediaUrls(voicedPost),
    // The club the post speaks as, or null for a person's post. Both viewers
    // draw their header from it (PostViewerMobile, public/html/_postViewer.js).
    speaker_club: speakerClub,
    is_owner: isAuthor,
    viewer_can_delete: viewerCanDeletePost({ removed, isAuthor, clubOfficer }),
    // A club's post the caller wrote or runs: "Who saw this" shows (a count).
    viewer_manages_club_post: managesClubPost,
    club,
    // Every count and flag below is omitted, not zeroed, when it could not
    // be read (see the docblock).
    counts: {
      ...(postCounts ? { likes: postCounts.likes } : {}),
      ...(commentCountRes.error ? {} : { comments: commentCountRes.count ?? 0 }),
      views,
      ...(postCounts ? { reposts: postCounts.reposts } : {}),
      ...(saveCount === null ? {} : { saves: saveCount }),
    },
    viewer: {
      ...(viewerLiked === undefined ? {} : { liked: viewerLiked }),
      ...(viewerSaved === undefined ? {} : { saved: viewerSaved }),
      ...(viewerReposted === undefined ? {} : { reposted: viewerReposted }),
    },
  });
  // A hidden club's post was served only because of who is asking, so the
  // answer stays out of any shared cache (the same header as the media route).
  if (hiddenClub) res.headers.set("Cache-Control", "private, no-store");
  return res;
}

/**
 * How many people saved this post. `null` means "we could not read it", which
 * the caller turns into an ABSENT key rather than a 0.
 *
 * Service role because `bookmarks` RLS is `bookmarks_all_own` — owner of the
 * bookmark — so a cookie-client count returns 1 or 0 (the caller's own save)
 * however many people saved it. Head-only: the count crosses the wire, never a
 * row, so no identity can escape here. Who saved it is the owner-only, paid
 * surface and lives in /api/me/posts/[id]/savers.
 *
 * The author's own bookmark is excluded, exactly as the savers list and
 * creator-stats exclude it, so the count and the list can never disagree by
 * one — and so "12 saves" means twelve other people, the same rule the view
 * numbers got in b3f23df.
 */
async function loadSaveCount(postId: string, authorId: string): Promise<number | null> {
  if (!isSupabaseServiceConfigured()) return null;
  const { count, error } = await createSupabaseServiceClient()
    .from("bookmarks")
    .select("id", { count: "exact", head: true })
    .eq("post_id", postId)
    .neq("user_id", authorId);
  if (error) {
    console.error("[posts/:id GET saves]", error);
    return null;
  }
  return count ?? 0;
}

/**
 * The answer for someone who isn't the post's author: 403 "Not your post",
 * unless the post belongs to a hidden club they may not see. That one gets
 * the same 404 as a missing post, as GET gives, so an edit or delete attempt
 * can't confirm a hidden club's post still exists. Only callers who aren't
 * the author pay for the club read.
 */
async function notYourPost(orgId: unknown, logTag: string): Promise<NextResponse> {
  if (typeof orgId === "string" && orgId) {
    const access = await orgContentAccessAsService(orgId, logTag);
    if (!access.allowed) {
      return NextResponse.json({ ok: false, error: "Post not found" }, { status: 404 });
    }
  }
  return NextResponse.json({ ok: false, error: "Not your post" }, { status: 403 });
}

/** What {@link clubOfficerMayDelete} found. */
type ClubOfficerDelete =
  | { ok: true }
  | { ok: false; reason: "error" }
  | { ok: false; reason: "not_officer" }
  | { ok: false; reason: "restricted"; response: NextResponse };

/**
 * May `userId` delete a post in club `orgId` that someone else wrote? Only a
 * CURRENT owner / officer (isClubPostDeleteRole) with no suspension
 * or ban in force, as posts_delete_club_officer says.
 *
 * ONE CHECK FOR BOTH HANDLERS (S68 officer tools, C3): DELETE refuses on it
 * and GET's `viewer_can_delete` reports it, so the button a client paints and
 * the answer the route gives can never disagree. "error" means the role could
 * not be read (or the service role isn't configured): DELETE answers 500 and
 * GET shows no Delete. "restricted" carries requireNotRestricted's own answer
 * (terms or restriction), which DELETE sends as-is.
 *
 * The roster read needs the service role (RLS hides a club's members from
 * non-members).
 */
async function clubOfficerMayDelete(
  orgId: string,
  userId: string,
  logTag: string,
): Promise<ClubOfficerDelete> {
  if (!isSupabaseServiceConfigured()) {
    console.error(`${logTag} service role not configured`);
    return { ok: false, reason: "error" };
  }
  const roleRes = await loadOrgRole(createSupabaseServiceClient(), orgId, userId);
  if (!roleRes.ok) return { ok: false, reason: "error" };
  if (!isClubPostDeleteRole(roleRes.role)) return { ok: false, reason: "not_officer" };
  const gate = await requireNotRestricted(userId);
  if (gate) return { ok: false, reason: "restricted", response: gate };
  return { ok: true };
}

/** What a moderator-removed post answers to its author's Delete or Edit. */
const REMOVED_POST_DELETE = "A moderator took this post down, so it can't be deleted.";
const REMOVED_POST_EDIT = "A moderator took this post down, so it can't be edited.";

/**
 * Delete a post or video post (S67 security wave 2, B2; report #9).
 *
 * WHO. The author, always (an ex-officer included, for a club post they
 * wrote: delete, never edit). For a club post, also a CURRENT owner / admin
 * of that club who isn't suspended or banned (mods can't: they moderate chat,
 * not content). Anyone else gets 403 "Not your post", except a hidden club's
 * post they may not see, which answers the same 404 as a missing post
 * (notYourPost). The database says the same: posts_delete_own and
 * posts_delete_club_officer (migration 20260929110000_post_club_deletes.sql).
 *
 * A POST A MODERATOR REMOVED CAN'T BE DELETED: 409 `post_removed`, answered
 * BEFORE the delete and before any file is touched. The row and its files
 * are the record (and what an appeal restores).
 *
 * THE DELETE RUNS ON THE COOKIE CLIENT, so the policy stays the boundary. An
 * RLS refusal is silent (no error, 0 rows), so the delete returns the row
 * (`.select("id")`) and files are removed ONLY when exactly one row came back;
 * 0 rows answers 404 and touches nothing. That is also what makes the new
 * code safe on a database without the B2 migration: an officer's delete there
 * gets 0 rows.
 *
 * Side-effects, after the row is gone:
 *  - likes / comments / bookmarks / reposts / views / notifications cascade
 *    via their foreign keys.
 *  - The post's own files go: its photo and poster frame in the author's
 *    `profiles/<author>/(posts|posters)/` folder, its video in
 *    `clips/<author>/`, and a club post's `orgs/<club>/posts/` file. Never a
 *    file another post, the author's avatar/cover or the club's logo/banner
 *    still names, and never anyone else's (src/lib/posts/delete-media.ts).
 *    While a report about the post is open, the photo moves to the private
 *    quarantine bucket and the video stays, instead (evidence).
 *    Best-effort: a storage failure is logged and never fails the answer.
 *  - A copy of a public photo can stay in the CDN's cache for a few days
 *    (the cache fix is deferred).
 *  - Rate limited: 30 deletes per 10 minutes per student.
 */
export async function DELETE(_req: Request, ctx: RouteContext) {
  const { id } = await ctx.params;
  if (!id) {
    return NextResponse.json({ ok: false, error: "Missing post id" }, { status: 400 });
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error: authErr,
  } = await supabase.auth.getUser();
  if (authErr || !user) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  // Like every other write route. Deleting erases a stored file, so a script
  // looping over this endpoint is exactly what the S67 audit feared.
  const rl = await rateLimit(`post-delete:${user.id}`, { limit: 30, windowSec: 600 });
  if (!rl.allowed) return tooManyRequests(rl);

  // Read first: who may delete, whether a moderator removed it, and which
  // files go with it. posts_select_authenticated lets any signed-in student
  // read a published post, so who may delete is checked explicitly below.
  // `org_id` also lets a stranger to a hidden club get "not found".
  const { data: row, error: readErr } = await supabase
    .from("posts")
    .select("id,user_id,org_id,type,media_url,media_thumbnail_url,removed_at")
    .eq("id", id)
    .maybeSingle();
  if (readErr) {
    console.error("[posts/:id DELETE read]", readErr);
    return NextResponse.json({ ok: false, error: "Request failed" }, { status: 500 });
  }
  if (!row) {
    return NextResponse.json({ ok: false, error: "Post not found" }, { status: 404 });
  }

  if (row.user_id !== user.id) {
    // Not the author: only a current owner / admin of the post's club, not
    // suspended or banned (posts_delete_club_officer). The roster read needs
    // the service role (RLS hides a club's members from non-members).
    // The same check GET's `viewer_can_delete` asks (clubOfficerMayDelete).
    if (!row.org_id) return notYourPost(row.org_id, "[posts/:id DELETE club]");
    const officer = await clubOfficerMayDelete(row.org_id, user.id, "[posts/:id DELETE role]");
    if (!officer.ok) {
      if (officer.reason === "error") {
        return NextResponse.json({ ok: false, error: "Request failed" }, { status: 500 });
      }
      if (officer.reason === "not_officer") {
        return notYourPost(row.org_id, "[posts/:id DELETE club]");
      }
      return officer.response;
    }
  }

  // After the ownership step on purpose: a stranger still hears 403 / 404
  // and learns nothing about a removal.
  if (row.removed_at) {
    return NextResponse.json(
      { ok: false, code: "post_removed", error: REMOVED_POST_DELETE },
      { status: 409 },
    );
  }

  // Cookie client: the policy is the boundary. A silent RLS refusal returns
  // 0 rows, which must never go on to erase files.
  const { data: gone, error: delErr } = await supabase
    .from("posts")
    .delete()
    .eq("id", id)
    .select("id");
  if (delErr) {
    console.error("[posts/:id DELETE]", delErr);
    return NextResponse.json({ ok: false, error: "Request failed" }, { status: 500 });
  }
  if (!gone || gone.length !== 1) {
    return NextResponse.json({ ok: false, error: "Post not found" }, { status: 404 });
  }

  // A `clips/` key outside the author's folder is only ever a planted row:
  // it stays in storage (delete-media.ts never offers it) and is logged.
  for (const ref of [row.media_url, row.media_thumbnail_url]) {
    if (typeof ref === "string" && ref.startsWith("clips/") && !ref.startsWith(`clips/${row.user_id}/`)) {
      console.warn("[posts/:id DELETE r2] kept a clips/ key outside the author's folder", {
        postId: id,
      });
    }
  }

  if (isSupabaseServiceConfigured()) {
    await purgeDeletedPostMedia(createSupabaseServiceClient(), {
      id: row.id,
      user_id: row.user_id,
      org_id: row.org_id ?? null,
      media_url: row.media_url ?? null,
      media_thumbnail_url: row.media_thumbnail_url ?? null,
    });
  } else {
    console.error("[posts/:id DELETE purge] service role not configured; files left in place");
  }

  // Club log (Dec 7): "deleted a post" is written by the database itself
  // (trigger club_log_post_deleted, migration 20261207120000), so a delete
  // made straight through the API is listed too. This route writes no line.

  return NextResponse.json({ ok: true });
}

/** A post row as PATCH reads and returns it ({@link EDIT_COLS}). */
type EditRow = {
  id: string;
  user_id: string;
  org_id: string | null;
  type: string;
  status: string;
  content: string | null;
  tags: string[] | null;
  media_url: string | null;
  media_thumbnail_url: string | null;
  created_at: string;
  edited_at: string | null;
};

/**
 * PATCH a post: edit its caption text, or publish a draft. Missing fields are
 * left alone. Plan `handoffs/2026-09-16-wave-plan-follow-onboarding-edit.md`
 * §7 E1.
 *
 * EDITS CHANGE CAPTION TEXT ONLY. `content` is trimmed, at most 2000
 * characters, and may be emptied only on a post with a photo or video
 * (`checkPostEdit`). Tags are NOT accepted from the client: whenever the text
 * changes they are re-derived server-side with `extractPostTags`, the same
 * function the composers use, so a `tags` field in the body is ignored. The
 * database limits which columns change, not their values: `authenticated`
 * may UPDATE only content, tags and status (migration 20260916130000), but
 * nothing there caps the text at 2000 characters, checks tag format or rate
 * limits. An author writing to PostgREST directly skips this route's rules;
 * CHECK constraints would close that (follow-up).
 *
 * NEW TEXT IS WORD-FILTERED TWICE (S67 wave 2, B2): the caption with
 * checkText, and each derived tag PLUS every #tag in the caption with
 * firstBlockedPostTag (`_` read as a space, which checkText's word boundaries
 * miss; the same check publish-post runs, so an 11th, non-ASCII or over-32
 * tag can't slip in by editing). Either answers the ordinary 422
 * `content_blocked` line, never naming the word.
 *
 * A POST A MODERATOR REMOVED CAN'T BE EDITED: 409 `post_removed` (and
 * posts_update_own refuses it too, 20260929110000). A removal landing between
 * the read and the write makes the UPDATE touch 0 rows: 404, not a 500.
 *
 * CLUB POSTS (`org_id` set). Being the author isn't enough: the caller must
 * still be an owner / admin of the club, the same roles orgs/[slug]/posts
 * lets publish as the club. Anyone else gets 403 `owner_admin_only`, with
 * that route's message. A hidden club's post can still be edited by its
 * current owner / admin (it shows as the author's own post, plan Q4);
 * whether hiding should also freeze edits is Franky's call. Club posts never
 * send mention notifications, matching the org route, which sends none.
 *
 * "EDITED" IS STAMPED BY THE DATABASE, NOT HERE. The `posts_stamp_edited`
 * trigger sets `edited_at` when a PUBLISHED post's content actually changes.
 * Saving the same text writes nothing at all, and editing a draft doesn't
 * stamp. The row comes back with `edited_at` so a client can show the marker
 * straight away.
 *
 * STATUS. draft -> published publishes the post and fans out every @mention
 * in its final text, as publish-post does on a first publish. A published
 * post can't go back to draft: the same trigger refuses it (42501), so this
 * route answers 400 `already_published` before the UPDATE rather than letting
 * that surface as a 500.
 *
 * NEWLY ADDED MENTIONS NOTIFY ONCE. On a published post only the @handles an
 * edit adds are considered, and a person who already has a mention
 * notification from this author for this post is skipped, so removing a
 * handle and adding it back never re-notifies (plan Q17). That check reads
 * other people's notifications, which RLS (`notifications_select_own`) hides
 * from the author, so it uses the service role; if the service role isn't
 * configured or the read fails, nobody is notified. A missed mention beats a
 * duplicate one.
 *
 * MENTION ROWS ARE WRITTEN WITH THE SERVICE ROLE (T2 A4), on publish and on
 * edit, and only after the UPDATE succeeded. T2's migration takes INSERT on
 * `notifications` away from students, so a student can't forge a mention over
 * REST; this route is where a real one comes from. The actor is always the
 * signed-in author, never a body field. No service role: nobody is notified.
 *
 * KNOWN GAPS in mention-once. It is check-then-insert with no unique index on
 * notifications behind it, so two PATCHes landing together that add the same
 * handle can both notify (clients should disable Save while a PATCH is in
 * flight). And a recipient who deleted their mention notification is
 * notified again if the handle is removed and re-added. A unique partial
 * index on notifications(user_id, actor_id, post_id) where type = 'mention',
 * with the insert ignoring duplicates, would close the race (follow-up
 * migration); the deleted case stays open, since the row it checks is gone.
 *
 * Rate limit: 30 PATCHes per author per 10 minutes (429 with Retry-After).
 *
 * KNOWN GAP (critic W2 Low 8): this route's GET, /api/me/posts,
 * /api/users/[handle]/posts and the club page grid return `edited_at`.
 * Readers that aren't edit surfaces (shared posts in DMs, the /posts/[id]
 * share page) don't select it yet, so an edited post shows no marker there.
 */
export async function PATCH(req: Request, ctx: RouteContext) {
  const { id } = await ctx.params;
  if (!id) {
    return NextResponse.json({ ok: false, error: "Missing post id" }, { status: 400 });
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error: authErr,
  } = await supabase.auth.getUser();
  if (authErr || !user) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  // Same order as publish-post: the limiter runs before the consent read.
  const rl = await rateLimit(`post-edit:${user.id}`, { limit: 30, windowSec: 600 });
  if (!rl.allowed) return tooManyRequests(rl);

  // Editing a post is publishing, so it takes the same gate as publish-post:
  // Terms, a verified school email, no restriction in force. It sits where
  // the Terms gate sat, after the limiter.
  const gate = await requireCanPublish(user.id);
  if (gate) return gate;

  let parsed: unknown;
  try {
    parsed = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }
  // `"content" in body` throws on null or a primitive, so anything that isn't
  // a JSON object gets the same answer as JSON that doesn't parse.
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }
  // `tags` is deliberately not read: tags are re-derived from the text.
  const body = parsed as { content?: unknown; status?: unknown };

  // Read the row first: ownership, the prior status and text (for the mention
  // diff), and whether it has media (a media post may lose its caption).
  // `removed_at` is read for the check below only and never sent back.
  const { data: priorRow, error: readErr } = await supabase
    .from("posts")
    .select(`${EDIT_COLS},removed_at`)
    .eq("id", id)
    .maybeSingle();
  if (readErr) {
    console.error("[posts/:id PATCH read]", readErr);
    return NextResponse.json({ ok: false, error: "Request failed" }, { status: 500 });
  }
  if (!priorRow) {
    return NextResponse.json({ ok: false, error: "Post not found" }, { status: 404 });
  }
  const { removed_at: priorRemovedAt, ...priorCols } = priorRow as unknown as EditRow & {
    removed_at: string | null;
  };
  const prior: EditRow = priorCols;
  if (prior.user_id !== user.id) {
    return notYourPost(prior.org_id, "[posts/:id PATCH club]");
  }
  // A post a moderator removed is the record of what was removed (and what an
  // appeal restores): its author can't reword it. posts_update_own refuses it
  // too (20260929110000); answering here keeps that a clean 409, not a 500.
  if (priorRemovedAt) {
    return NextResponse.json(
      { ok: false, code: "post_removed", error: REMOVED_POST_EDIT },
      { status: 409 },
    );
  }

  // A club post speaks as the club, so writing it isn't enough: the author
  // must still be an owner / admin of that club (the org posts route's rule).
  // An officer who was removed or demoted can't reword the club's post. The
  // roster read needs the service role (RLS hides a club's members from
  // non-members); without it the role can't be checked, so refuse.
  if (prior.org_id) {
    if (!isSupabaseServiceConfigured()) {
      console.error("[posts/:id PATCH role] service role not configured");
      return NextResponse.json({ ok: false, error: "Request failed" }, { status: 500 });
    }
    const roleRes = await loadOrgRole(createSupabaseServiceClient(), prior.org_id, user.id);
    if (!roleRes.ok) {
      return NextResponse.json({ ok: false, error: "Request failed" }, { status: 500 });
    }
    if (!roleRes.role || !EDIT_AS_ORG_ROLES.includes(roleRes.role)) {
      return NextResponse.json(
        {
          ok: false,
          error: "Only owner / admin can post as the club",
          code: "owner_admin_only",
        },
        { status: 403 },
      );
    }
  }

  const patch: { content?: string; tags?: string[]; status?: "draft" | "published" } = {};

  if ("content" in body) {
    const c = checkPostEdit(body.content, !!prior.media_url);
    if (!c.ok) {
      return NextResponse.json({ ok: false, error: c.error }, { status: 400 });
    }
    // Unchanged text writes nothing, so a same-text save moves neither the
    // tags nor the trigger's "Edited" stamp. A legacy null caption counts as
    // "" here, so clearing an already-empty caption isn't an edit either.
    if (c.content !== (prior.content ?? "")) {
      // Only the new text is filtered. An unchanged caption is never re-read,
      // so a post written before the filter existed stays editable.
      if (c.content && !checkText(c.content).ok) return contentBlockedResponse("content");
      patch.content = c.content;
      patch.tags = extractPostTags(c.content);
      // Each tag on its own too, with `_` read as a space: `\bterm\b` in
      // checkText treats `_` as a word letter, so `#term_club` passes the
      // text check (report #10; src/lib/posts/tags.ts). Over the stored tags
      // AND every #tag in the caption, as publish-post does: the stored ones
      // stop at 5 (since Oct 19, 2026), ASCII, 2-32 characters with a letter,
      // and a run that doesn't end cleanly is dropped, so a 6th tag, a
      // `#café_<term>` or a longer tag would otherwise get through an edit.
      if (firstBlockedPostTag(patch.tags, c.content) !== null) {
        return contentBlockedResponse("content");
      }
    }
  }

  let didPublish = false;
  if (typeof body.status === "string") {
    if (body.status !== "draft" && body.status !== "published") {
      return NextResponse.json(
        { ok: false, error: "Invalid status" },
        { status: 400 },
      );
    }
    // The `posts_stamp_edited` trigger refuses any status change on a
    // published post (42501). Answer it here, before the UPDATE, so the
    // client gets a 400 it can map instead of a 500.
    if (body.status === "draft" && prior.status === "published") {
      return NextResponse.json(
        {
          ok: false,
          error: "A published post can't go back to draft.",
          code: "already_published",
        },
        { status: 400 },
      );
    }
    patch.status = body.status;
    if (body.status === "published" && prior.status === "draft") {
      didPublish = true;
    }
  }

  if (Object.keys(patch).length === 0) {
    // Through the serializer: `prior.media_url` is a raw R2 key or URL.
    return NextResponse.json({ ok: true, post: withPostMediaUrls(prior) });
  }

  // `edited_at` is never in `patch`; the trigger owns it and the select
  // returns whatever it set.
  const { data: updated, error: upErr } = await supabase
    .from("posts")
    .update(patch)
    .eq("id", id)
    .eq("user_id", user.id)
    .select(EDIT_COLS)
    .maybeSingle();
  if (upErr) {
    console.error("[posts/:id PATCH]", upErr);
    return NextResponse.json({ ok: false, error: "Request failed" }, { status: 500 });
  }
  if (!updated) {
    // 0 rows: the policy refused it (a moderator removed the post, or the
    // author lost their club role, between the read and the write).
    return NextResponse.json({ ok: false, error: "Post not found" }, { status: 404 });
  }
  const row = updated as unknown as EditRow;

  // Club log (Dec 7): "edited a post" is written by the database itself when
  // a club post's words change (trigger club_log_post_edited), whichever way
  // the edit came in. This route writes no line.

  // Club posts send no mentions, on publish or on edit: orgs/[slug]/posts
  // fans out none when a club post goes up, so an edit adding @handles to one
  // stays quiet too (otherwise a handle added later would notify while one in
  // the original text never did). Club posts can't be drafts (the org route
  // inserts with the `published` default), so this only ever skips the edit
  // branch.
  const sendsMentions = prior.org_id == null;

  if (didPublish && sendsMentions) {
    // First-publish fan-out: the draft is being promoted to published this
    // very PATCH, so every @mention in its final text notifies, as
    // publish-post does. A draft was never visible, so none were sent before.
    const finalContent =
      typeof patch.content === "string" ? patch.content : (prior.content ?? "");
    if (finalContent) {
      const handles = extractMentionHandles(finalContent);
      if (handles.length > 0) {
        try {
          const ids = await resolveMentionedUserIds(supabase, handles, user.id);
          if (ids.length > 0) {
            // Written with the service role (T2 A4): students can't insert
            // notifications themselves. This runs only after the UPDATE
            // above succeeded, and the actor is the signed-in author.
            if (!isSupabaseServiceConfigured()) {
              console.error("[posts/:id PATCH mentions] service role not configured");
            } else {
              const mentioned = await insertMentionNotifications(createSupabaseServiceClient(), {
                actorId: user.id,
                targetUserIds: ids,
                kind: "post",
                postId: row.id,
              });
              // The notifications trigger queued a push per mention row;
              // drain them after the response. Returns at once, never throws.
              if (mentioned.inserted > 0) kickPushDrain();
            }
          }
        } catch (e) {
          console.error("[posts/:id PATCH mentions]", e);
        }
      }
    }
  } else if (
    sendsMentions &&
    prior.status === "published" &&
    typeof patch.content === "string"
  ) {
    // An edit to a published post: only handles this edit ADDED, and only
    // people who don't already hold a mention notification from this author
    // for this post (so remove + re-add stays quiet).
    try {
      const handles = addedHandles(
        extractMentionHandles(prior.content ?? ""),
        extractMentionHandles(patch.content),
      );
      const ids = await resolveMentionedUserIds(supabase, handles, user.id);
      // No service role means the "already notified" check can't run, and
      // notifying without it could repeat a mention. Notify nobody instead.
      if (ids.length > 0 && isSupabaseServiceConfigured()) {
        // One service client for the "already notified" read and the insert
        // (T2 A4: the insert is service-role only).
        const service = createSupabaseServiceClient();
        const { data: existing, error: seenErr } = await service
          .from("notifications")
          .select("user_id")
          .eq("type", "mention")
          .eq("post_id", id)
          .eq("actor_id", user.id)
          .in("user_id", ids);
        if (seenErr) {
          console.error("[posts/:id PATCH mentions]", seenErr);
        } else {
          const already = new Set(
            ((existing ?? []) as { user_id: string | null }[]).map((n) => String(n.user_id)),
          );
          const fresh = ids.filter((uid) => !already.has(uid));
          if (fresh.length > 0) {
            const mentioned = await insertMentionNotifications(service, {
              actorId: user.id,
              targetUserIds: fresh,
              kind: "post",
              postId: row.id,
            });
            // Same as the first-publish branch: drain the queued pushes.
            if (mentioned.inserted > 0) kickPushDrain();
          }
        }
      }
    } catch (e) {
      console.error("[posts/:id PATCH mentions]", e);
    }
  }

  return NextResponse.json({ ok: true, post: withPostMediaUrls(row) });
}
