import { NextResponse } from "next/server";

import { withPostMediaUrls } from "@/lib/post-media-url";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

/**
 * Returns the signed-in user's own posts, newest first, so profile
 * surfaces (P1-011 grid + P1-015/016 viewers) can hydrate from Supabase
 * instead of localStorage. Read-only — no joins needed since the viewer
 * already has their own identity in vibe_user_v1.
 *
 * Clips are backlogged, so this filters to `type='post'`. Existing clip
 * rows stay in the table — see DOCS/BACKLOG_CLIPS.md.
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

  // Drafts stay out of the profile grid.
  const { data, error } = await supabase
    .from("posts")
    .select(
      // `edited_at` (null = never edited) drives the "Edited" marker.
      // `removed_at` (set = a moderator took it down) hides Edit and Delete on
      // the profile grid (S68 officer tools, C3). posts_select_authenticated
      // serves a removed row to its author alone, which is who this route is.
      // `org_id` marks a post made as a club, which the grid offers no Pin on
      // (Dec 7, 2026: it speaks as the club, alone). Only its author reads it.
      "id,user_id,org_id,type,content,tags,media_url,media_thumbnail_url,created_at,edited_at,removed_at",
    )
    .eq("user_id", user.id)
    .eq("type", "post")
    .eq("status", "published")
    .order("created_at", { ascending: false })
    .limit(limit);

  if (error) {
    console.error("[me/posts]", error);
    return NextResponse.json({ ok: false, error: "Request failed" }, { status: 500 });
  }

  // Raw R2 keys become proxy URLs — as an <img src> a bare key 404s.
  return NextResponse.json({
    ok: true,
    posts: (data ?? []).map((p) => withPostMediaUrls(p)),
  });
}
