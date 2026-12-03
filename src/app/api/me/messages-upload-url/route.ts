import { randomUUID } from "node:crypto";

import { NextResponse } from "next/server";

import {
  isR2Configured,
  MESSAGE_MEDIA_KEY_PREFIX,
  signMessageMediaPutUrl,
} from "@/lib/r2";
import { refusalBody } from "@/lib/chat/types";
import { ensureMember } from "@/lib/messages/channel-access";
import { asRequestState } from "@/lib/messages/requests";
import { requireCanPublish } from "@/lib/moderation/access";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const MAX_IMAGE_BYTES = 15 * 1024 * 1024; // 15MB for images
const MAX_VIDEO_BYTES = 200 * 1024 * 1024; // 200MB for videos

const IMAGE_EXTS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};
const VIDEO_EXTS: Record<string, string> = {
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
};

type Body = {
  channelId?: unknown;
  contentType?: unknown;
  sizeBytes?: unknown;
};

/**
 * Sign a short-lived R2 PUT for an image/video uploaded inline in a chat.
 * Auth + channel-membership gated, rate limited per user. The declared
 * `sizeBytes` is bound into the signature (Content-Length), so the client
 * must PUT exactly the bytes it declared or R2 rejects the upload.
 * The answer carries the normalized `contentType` the link was signed for;
 * the client sends that exact string as the PUT's Content-Type.
 * The client uploads, then POSTs the resulting `objectKey` + `kind` along
 * with `/api/me/threads/[id]/messages`.
 */
export async function POST(req: Request) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error: authErr,
  } = await supabase.auth.getUser();
  if (authErr || !user) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  // failLocal: when the limiter's database call fails, this server counts on
  // its own instead of letting every upload through (rate limits, wave 1).
  const rl = await rateLimit(`upload:messages-upload-url:${user.id}`, {
    limit: 20,
    windowSec: 600,
    failLocal: true,
  });
  if (!rl.allowed) return tooManyRequests(rl);

  // The send path's gate (Terms, no restriction in force, a verified school
  // email: messages POST uses requireCanPublish). An upload URL is only good
  // for a message the sender could post, so a suspended or unverified account
  // gets the same answer here instead of a paid-for upload it can't use.
  // Terms is refused first with the same `terms_required` body as before.
  const gate = await requireCanPublish(user.id);
  if (gate) return gate;

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }

  const channelId = typeof body.channelId === "string" ? body.channelId : "";
  if (!channelId) {
    return NextResponse.json({ ok: false, error: "Missing channelId" }, { status: 400 });
  }

  // Membership gate: the SAME check the messages route uses to read and send
  // (security wave 2, report #14). A bare channel_members row is not enough:
  // an ex-member of a club kept theirs and could keep minting upload URLs at
  // Vibe's cost. ensureMember refuses a channel the caller can't read, and a
  // club channel unless can_view_org_channel says yes.
  const member = await ensureMember(supabase, channelId, user.id);
  if (!member.ok) {
    return member.status === 500
      ? NextResponse.json({ ok: false, error: "Request failed" }, { status: 500 })
      : NextResponse.json({ ok: false, error: "Not a member" }, { status: 403 });
  }

  // No photos or videos in club rooms in v1 (chat rooms, wave 1, contract
  // 6.7). The send refuses them too, and so does the insert policy; refusing
  // here keeps anyone from paying for an upload that can never be sent.
  if (member.isOrgChannel) {
    return NextResponse.json(refusalBody("club_media_off"), { status: 403 });
  }

  // A message request the caller started (Dec 2, 2026): text only until the
  // other person accepts or replies, so no upload is signed for a file that
  // could never be sent. The send and the database refuse it too. A state
  // that can't be read goes on: the send still holds the rule. When the
  // first text can't go at all (the other person has since turned off New
  // message requests), the answer is the send's own: 403 chat_unavailable.
  if (!member.isOrgChannel) {
    const { data: requestState, error: stateErr } = await supabase.rpc("dm_request_state", {
      p_channel: channelId,
    });
    const state = stateErr ? "none" : asRequestState(requestState);
    if (state === "unavailable") {
      return NextResponse.json(refusalBody("chat_unavailable"), { status: 403 });
    }
    if (state !== "none") {
      return NextResponse.json(
        refusalBody(state === "first" ? "request_text_only" : "request_one_text"),
        { status: 409 },
      );
    }
  }

  // After the club rooms' rule (chat rooms, wave 1), so a club room gets the
  // same answer on every server, with or without media storage set up.
  if (!isR2Configured()) {
    return NextResponse.json(
      { ok: false, error: "Media storage not configured" },
      { status: 503 },
    );
  }

  const contentType =
    typeof body.contentType === "string"
      ? body.contentType.split(";")[0].trim().toLowerCase()
      : "";
  const isImage = !!IMAGE_EXTS[contentType];
  const isVideo = !!VIDEO_EXTS[contentType];
  if (!isImage && !isVideo) {
    return NextResponse.json(
      {
        ok: false,
        error: "Unsupported file type (jpg, png, webp, gif, mp4, mov, webm)",
      },
      { status: 400 },
    );
  }
  const ext = isImage ? IMAGE_EXTS[contentType] : VIDEO_EXTS[contentType];
  const kind: "image" | "video" = isImage ? "image" : "video";
  const max = isImage ? MAX_IMAGE_BYTES : MAX_VIDEO_BYTES;

  const sizeBytes = typeof body.sizeBytes === "number" ? body.sizeBytes : -1;
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0) {
    return NextResponse.json({ ok: false, error: "Invalid file size" }, { status: 400 });
  }
  if (sizeBytes > max) {
    return NextResponse.json(
      { ok: false, error: `File too large (max ${max / (1024 * 1024)}MB for ${kind}s)` },
      { status: 400 },
    );
  }

  const objectKey = `${MESSAGE_MEDIA_KEY_PREFIX}${channelId}/${randomUUID()}.${ext}`;
  try {
    const uploadUrl = await signMessageMediaPutUrl(objectKey, {
      contentType,
      contentLength: sizeBytes,
    });
    return NextResponse.json({ ok: true, uploadUrl, objectKey, kind, contentType });
  } catch (err) {
    console.error("[messages-upload-url]", err);
    const message = err instanceof Error ? err.message : "Could not sign upload URL";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
