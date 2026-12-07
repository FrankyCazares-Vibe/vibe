import { NextResponse } from "next/server";

import { orgAssetProxyUrl } from "@/lib/org-asset-url";
import { loadVisibleOrgCards } from "@/lib/orgs/following";
import { withPostMediaUrls } from "@/lib/post-media-url";
import { withClubVoice } from "@/lib/posts/club-voice";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient, isSupabaseServiceConfigured } from "@/lib/supabase/service";

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;

/**
 * Returns posts the signed-in user has saved (bookmarks), newest-saved
 * first. Used to hydrate the Saved tab on the profile (P1-015 follow-on).
 *
 * Joins the post + author so the grid can paint without a second roundtrip.
 * Bookmarks are author-agnostic — you can save anyone's post — so the
 * embed has to walk bookmarks → posts → users explicitly via FK names
 * (PostgREST otherwise ambiguates between the bookmark's user_id and the
 * post's user_id).
 */
export async function GET(req: Request) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error: authErr,
  } = await supabase.auth.getUser();
  if (authErr || !user) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  const url = new URL(req.url);
  const limit = Math.min(
    MAX_LIMIT,
    Math.max(1, Number(url.searchParams.get("limit")) || DEFAULT_LIMIT),
  );

  const { data, error } = await supabase
    .from("bookmarks")
    .select(
      "id,created_at," +
        "post:posts!bookmarks_post_id_fkey!inner(" +
          "id,user_id,org_id,type,content,tags,media_url,media_thumbnail_url,created_at," +
          "author:users!posts_user_id_fkey!inner(id,name,handle,school,major,year,avatar_url)" +
        ")",
    )
    .eq("user_id", user.id)
    // Clips are backlogged — a bookmarked clip must not surface here.
    .eq("post.type", "post")
    .order("created_at", { ascending: false })
    .limit(limit);

  if (error) {
    console.error("[me/bookmarks GET]", error);
    return NextResponse.json({ ok: false, error: "Request failed" }, { status: 500 });
  }

  // Flatten — callers want a list of posts with a `saved_at` timestamp,
  // not a list of bookmark rows. Supabase's generated types for embedded
  // resources are a union that includes error shapes; cast through unknown.
  // Media goes out as proxy URLs, never raw R2 keys (see withPostMediaUrls).
  type SavedPost = { id: string } & Record<string, unknown>;
  type Row = { id: string; created_at: string; post: SavedPost | null };
  const rows = (data ?? []) as unknown as Row[];
  const kept = rows.filter((r): r is Row & { post: SavedPost } => r.post != null);

  // A club's post speaks as the club, alone (Franky, Dec 7, 2026;
  // src/lib/posts/club-voice.ts): a saved one carries the club's card and no
  // officer, unless the saver wrote it. The cards are the feed's (visible
  // clubs only, service role). A card that can't be read still strips the
  // officer: the tile loses the club's name for this load, never shows theirs.
  const orgIds = Array.from(
    new Set(kept.map((r) => r.post.org_id).filter((id): id is string => typeof id === "string")),
  );
  let cards: Map<string, { handle: string; name: string; logo_url: string | null; verified: boolean }> | null =
    new Map();
  if (orgIds.length > 0) {
    const read = isSupabaseServiceConfigured()
      ? await loadVisibleOrgCards(createSupabaseServiceClient(), orgIds)
      : ({ ok: false, error: "service role not configured" } as const);
    if (read.ok) {
      cards = new Map(
        Array.from(read.byId, ([id, c]) => [
          id,
          { handle: c.handle, name: c.name, logo_url: orgAssetProxyUrl(c.handle, c.logo_url, "logo"), verified: c.verified },
        ]),
      );
    } else {
      console.error("[me/bookmarks GET club cards]", read.error);
      cards = null;
    }
  }

  const posts = kept.map((r) => {
    const orgId = typeof r.post.org_id === "string" ? r.post.org_id : null;
    const card = orgId && cards ? (cards.get(orgId) ?? null) : null;
    // No card for a club's post: hidden (it goes out as its author's own,
    // as in the feed) when the read worked, unknown when it didn't.
    // `org_id` stays here: the card (or null) says all a client needs.
    const { org_id: _orgId, ...rest } = r.post;
    void _orgId;
    const { org, ...post } = withClubVoice(
      {
        ...rest,
        user_id: String(r.post.user_id),
        author: r.post.author ?? null,
        org: orgId && cards === null ? ("unread" as const) : card,
      },
      user.id,
    );
    return { ...withPostMediaUrls(post), org: org === "unread" ? null : org, saved_at: r.created_at };
  });

  return NextResponse.json({ ok: true, posts });
}
