/**
 * Posting a club's post (moved from the old dialog, NewPostModal, Dec 7,
 * 2026; the same requests in the same order):
 *
 * 1. With a photo: sign a PUT (POST /api/orgs/<handle>/upload-url, kind
 *    "post-image"), then send the bytes straight to storage with the exact
 *    Content-Type the link was signed for.
 * 2. POST /api/orgs/<handle>/posts with `{ content, media_url }`, the
 *    photo's key or null. Posted only when the route says `ok: true`: a 2xx
 *    with any other body (a page some network put in the way) is not.
 *
 * vibeRequest words a refusal itself (signed out, Terms, going too fast);
 * storage isn't a Vibe route, so its failure gets a fixed line. Never throws.
 */
import { vibeRequest } from "@/lib/feedback/request";

import { CLUB_PHOTO_FAILED, CLUB_POST_FAILED, croppedPhotoProblem } from "./new-club-post";

export type SendResult = { ok: true } | { ok: false; message: string };

export async function sendClubPost(args: { handle: string; text: string; photo: File | null }): Promise<SendResult> {
  const handle = encodeURIComponent(args.handle);
  const file = args.photo;
  try {
    let mediaUrl: string | null = null;
    if (file) {
      const tooBig = croppedPhotoProblem(file);
      if (tooBig) return { ok: false, message: tooBig };
      const sign = await vibeRequest<{ uploadUrl?: string; objectKey?: string; contentType?: string }>(`/api/orgs/${handle}/upload-url`, {
        method: "POST",
        json: { kind: "post-image", contentType: file.type, sizeBytes: file.size },
        quiet: true,
        failure: CLUB_PHOTO_FAILED,
      });
      if (!sign.ok) return { ok: false, message: sign.message };
      if (!sign.data.uploadUrl || !sign.data.objectKey) return { ok: false, message: `${CLUB_PHOTO_FAILED} Try again.` };
      const put = await fetch(sign.data.uploadUrl, {
        method: "PUT",
        headers: { "content-type": sign.data.contentType ?? file.type },
        body: file,
      });
      if (!put.ok) return { ok: false, message: `${CLUB_PHOTO_FAILED} Check your connection and try again.` };
      mediaUrl = sign.data.objectKey;
    }

    const post = await vibeRequest<{ ok?: boolean }>(`/api/orgs/${handle}/posts`, {
      method: "POST",
      json: { content: args.text.trim(), media_url: mediaUrl },
      quiet: true,
      failure: CLUB_POST_FAILED,
    });
    if (!post.ok) return { ok: false, message: post.message };
    if (post.data.ok !== true) return { ok: false, message: `${CLUB_POST_FAILED} Try again.` };
    return { ok: true };
  } catch (e) {
    // vibeRequest never throws, so this is the photo's PUT (no signal) or
    // something of our own. Its text is for a developer, not the officer.
    console.error("[club post] new post", e);
    return { ok: false, message: `${file ? CLUB_PHOTO_FAILED : CLUB_POST_FAILED} Check your connection and try again.` };
  }
}
