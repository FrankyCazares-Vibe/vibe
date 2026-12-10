import { NextResponse } from "next/server";

import { limitFor } from "@/lib/limits/budgets";
import { contentBlockedResponse, requireCanPublish } from "@/lib/moderation/access";
import { checkText } from "@/lib/moderation/text-filter";
import { postAccessForCaller } from "@/lib/orgs/hidden-org-access";
import { tooManyRequests } from "@/lib/rate-limit";
import { loadPairBlock } from "@/lib/safety/pair-block";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

const MAX_COMMENT = 500;

/**
 * One `repost` budget (src/lib/limits/budgets.ts) for repost, quote edit and
 * un-repost, counted right after sign-in and before any read, so a refused
 * call costs nothing. It lets through when the limiter can't count, like the
 * like and save routes: it is cost control, not a lock.
 */
const REPOST_TOO_FAST = "You're reposting too fast. Try again in a few minutes.";

const requestFailed = () =>
  NextResponse.json({ ok: false, error: "Request failed" }, { status: 500 });
const postNotFound = () =>
  NextResponse.json({ ok: false, error: "Post not found" }, { status: 404 });

type RouteContext = { params: Promise<{ id: string }> };
type RepostBody = { comment?: unknown };

async function authorize(): Promise<
  | { ok: true; userId: string; supabase: Awaited<ReturnType<typeof createSupabaseServerClient>> }
  | { ok: false; res: NextResponse }
> {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (error || !user) {
    return {
      ok: false,
      res: NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 }),
    };
  }
  return { ok: true, userId: user.id, supabase };
}

function readComment(body: RepostBody): { ok: true; comment: string | null } | { ok: false; res: NextResponse } {
  if (!("comment" in body) || body.comment === undefined || body.comment === null) {
    return { ok: true, comment: null };
  }
  if (typeof body.comment !== "string") {
    return {
      ok: false,
      res: NextResponse.json({ ok: false, error: "Comment must be a string" }, { status: 400 }),
    };
  }
  const trimmed = body.comment.trim();
  if (!trimmed) return { ok: true, comment: null };
  if (trimmed.length > MAX_COMMENT) {
    return {
      ok: false,
      res: NextResponse.json(
        { ok: false, error: `Comment exceeds ${MAX_COMMENT} characters` },
        { status: 400 },
      ),
    };
  }
  // The quote renders in the feed exactly like a post caption, so it is held
  // to the same word filter a post is — otherwise the refusal on a post is
  // one quote-repost away from being pointless. Both POST and PATCH come
  // through here, so editing a quote is checked too.
  if (!checkText(trimmed).ok) {
    return { ok: false, res: contentBlockedResponse("comment") };
  }
  return { ok: true, comment: trimmed };
}

/**
 * Is the caller in a block pair with the post's author, either way round? Run
 * only after postAccessForCaller has passed. That check reads `user_id` but
 * doesn't hand it back, so the author costs one more primary-key read under
 * the caller's own RLS. For a club post the author is the officer who posted,
 * the same person the feed hides on. A failed read fails closed.
 */
async function authorBlockCheck(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  postId: string,
  userId: string,
  logTag: string,
): Promise<"ok" | "not_found" | "error"> {
  const { data, error } = await supabase
    .from("posts")
    .select("user_id")
    .eq("id", postId)
    .maybeSingle();
  if (error) {
    console.error(logTag, error);
    return "error";
  }
  const authorId = (data as { user_id?: unknown } | null)?.user_id;
  // Deleted since the access check (or no author at all): a missing post.
  if (typeof authorId !== "string" || !authorId) return "not_found";
  // Your own post never reads `blocks` (loadPairBlock skips yourself).
  const pair = await loadPairBlock(supabase, userId, authorId);
  if (!pair.ok) {
    console.error(logTag, pair.error);
    return "error";
  }
  return pair.blocked ? "not_found" : "ok";
}

/**
 * Is this a post the caller may repost, or edit the quote on? Published or
 * their own, not a hidden club's post they may not see (postAccessForCaller),
 * and not by someone in a block pair with them. `null` means go ahead;
 * otherwise the response to send: 404 "Post not found" for anything not
 * visible or across a block, the same as a post that doesn't exist, so a
 * repost can't confirm a hidden post exists, can't carry a blocked person's
 * post to the reposter's followers, and never tells anyone they were blocked
 * (the like route's rule).
 */
async function gatePost(
  auth: { userId: string; supabase: Awaited<ReturnType<typeof createSupabaseServerClient>> },
  id: string,
  logTag: string,
): Promise<NextResponse | null> {
  const access = await postAccessForCaller(auth.supabase, id, auth.userId, logTag);
  if (!access.ok) return access.reason === "error" ? requestFailed() : postNotFound();
  const block = await authorBlockCheck(auth.supabase, id, auth.userId, `${logTag} block-check`);
  if (block === "ok") return null;
  return block === "error" ? requestFailed() : postNotFound();
}

/**
 * Tell the post's author someone reposted it (Dec 9, 2026: "think of
 * Instagram"), through B1's insertNotice; the push follows from the
 * notifications trigger and obeys the author's "Reposts" switch.
 *
 * - Never for your own post (insertNotice drops it too).
 * - Never across a block: this runs only after gatePost, which answers 404
 *   for a block pair either way, and the push is checked again at send time.
 * - At most ONE per post per reposter, ever: only the POST whose insert
 *   created the repost row asks (a second POST, or the loser of a double
 *   tap, only edits the comment), and a repost after an un-repost finds the
 *   first notice and writes nothing.
 *
 * Never throws and never fails the repost: a read that fails writes nothing.
 * insertNotice is imported when needed, so the routes' stand-in tests load
 * this file without it.
 */
async function noticeRepost(postId: string, reposterId: string): Promise<void> {
  try {
    const service = createSupabaseServiceClient();
    const post = await service.from("posts").select("user_id").eq("id", postId).maybeSingle();
    if (post.error) {
      console.error("[posts/:id/repost notice post]", post.error.code ?? post.error.message);
      return;
    }
    const authorId = (post.data as { user_id?: unknown } | null)?.user_id;
    if (typeof authorId !== "string" || !authorId || authorId === reposterId) return;
    const seen = await service
      .from("notifications")
      .select("id")
      .eq("user_id", authorId)
      .eq("actor_id", reposterId)
      .eq("type", "repost")
      .eq("post_id", postId)
      .limit(1);
    if (seen.error) {
      console.error("[posts/:id/repost notice seen]", seen.error.code ?? seen.error.message);
      return;
    }
    if (Array.isArray(seen.data) && seen.data.length > 0) return;
    const { insertNotice } = await import("@/lib/notify/insert-notice");
    await insertNotice({ userId: authorId, type: "repost", actorId: reposterId, postId }, { service });
  } catch (err) {
    console.error("[posts/:id/repost notice]", err instanceof Error ? err.message : err);
  }
}

/**
 * Repost (with optional quote comment). Idempotent on (post_id, user_id):
 * a second POST overwrites the comment. To remove the repost, call DELETE.
 * Only on a post the caller can see (gatePost); a post deleted mid-request is
 * the same 404. A new repost tells the author once (noticeRepost).
 */
export async function POST(req: Request, ctx: RouteContext) {
  const { id } = await ctx.params;
  if (!id) {
    return NextResponse.json({ ok: false, error: "Missing post id" }, { status: 400 });
  }
  const auth = await authorize();
  if (!auth.ok) return auth.res;
  const rl = await limitFor("repost", auth.userId);
  if (!rl.allowed) return tooManyRequests(rl, REPOST_TOO_FAST);

  // Reposting puts someone else's post in front of your followers, so it is
  // a publishing surface: Terms, a verified school email, no restriction in
  // force. Same place the Terms gate held.
  const publishGate = await requireCanPublish(auth.userId);
  if (publishGate) return publishGate;

  const gate = await gatePost(auth, id, "[posts/:id/repost POST post check]");
  if (gate) return gate;

  let body: RepostBody = {};
  try {
    body = (await req.json()) as RepostBody;
  } catch {
    // Empty body is fine — plain boost.
  }
  const parsed = readComment(body);
  if (!parsed.ok) return parsed.res;

  // A plain insert, not an upsert (Dec 10, 2026): the primary key lets only
  // ONE of two racing POSTs (a double tap, two tabs) create the row, and only
  // that one tells the author. The other finds the row (23505) and just
  // overwrites the comment, as the upsert did.
  const inserted = await auth.supabase
    .from("post_reposts")
    .insert({ post_id: id, user_id: auth.userId, comment: parsed.comment });
  let error = inserted.error;
  const created = !error;
  if (error?.code === "23505") {
    ({ error } = await auth.supabase
      .from("post_reposts")
      .update({ comment: parsed.comment })
      .eq("post_id", id)
      .eq("user_id", auth.userId));
  }

  if (error) {
    // The post was deleted after the check: a missing post, answered as one.
    if (error.code === "23503" && /post_id_fkey/.test(error.message ?? "")) {
      return postNotFound();
    }
    console.error("[posts/:id/repost POST]", error);
    return requestFailed();
  }
  if (created) await noticeRepost(id, auth.userId);
  return NextResponse.json({ ok: true });
}

/** Edit your existing quote comment without changing the timestamp. Same
 *  post check as POST, so a hidden or missing post is 404 here too. */
export async function PATCH(req: Request, ctx: RouteContext) {
  const { id } = await ctx.params;
  if (!id) {
    return NextResponse.json({ ok: false, error: "Missing post id" }, { status: 400 });
  }
  const auth = await authorize();
  if (!auth.ok) return auth.res;
  const rl = await limitFor("repost", auth.userId);
  if (!rl.allowed) return tooManyRequests(rl, REPOST_TOO_FAST);

  const publishGate = await requireCanPublish(auth.userId);
  if (publishGate) return publishGate;

  const gate = await gatePost(auth, id, "[posts/:id/repost PATCH post check]");
  if (gate) return gate;

  let body: RepostBody;
  try {
    body = (await req.json()) as RepostBody;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = readComment(body);
  if (!parsed.ok) return parsed.res;

  const { error } = await auth.supabase
    .from("post_reposts")
    .update({ comment: parsed.comment })
    .eq("post_id", id)
    .eq("user_id", auth.userId);

  if (error) {
    console.error("[posts/:id/repost PATCH]", error);
    return NextResponse.json({ ok: false, error: "Request failed" }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}

/** Un-repost. Idempotent — deleting zero rows is success. Never checks the
 *  post, like unlike and unsave: taking your own repost back always works,
 *  even on a club that has since been hidden. It does count against the
 *  `repost` budget, so a script can't loop repost and un-repost. */
export async function DELETE(_req: Request, ctx: RouteContext) {
  const { id } = await ctx.params;
  if (!id) {
    return NextResponse.json({ ok: false, error: "Missing post id" }, { status: 400 });
  }
  const auth = await authorize();
  if (!auth.ok) return auth.res;
  const rl = await limitFor("repost", auth.userId);
  if (!rl.allowed) return tooManyRequests(rl, REPOST_TOO_FAST);

  const { error } = await auth.supabase
    .from("post_reposts")
    .delete()
    .eq("post_id", id)
    .eq("user_id", auth.userId);

  if (error) {
    console.error("[posts/:id/repost DELETE]", error);
    return NextResponse.json({ ok: false, error: "Request failed" }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
