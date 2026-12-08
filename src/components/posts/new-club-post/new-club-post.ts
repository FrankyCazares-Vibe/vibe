/**
 * The New post sheet's rules (a club's post, "one sheet", Dec 7, 2026; board
 * K1 on round 5's shell). Pure: no React, no requests, so the tests run them
 * straight (new-club-post.test.ts).
 *
 * The numbers are the server's, never looser:
 * - words: POST /api/orgs/[slug]/posts trims and refuses more than 2000;
 * - a photo: POST /api/orgs/[slug]/upload-url, kind "post-image", takes
 *   JPEG, PNG, WEBP and GIF up to 15 MB. The route takes no video (video
 *   posts are parked), so the sheet offers photos only.
 */

/** The posts route's MAX_CONTENT. */
export const CLUB_POST_MAX = 2000;

/** The upload route's IMAGE_TYPES, what the photo picker offers. */
export const CLUB_POST_PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;

/** The upload route's "post-image" limit. */
export const CLUB_POST_PHOTO_MAX_BYTES = 15 * 1024 * 1024;

/** What the sheet says when posting fails (the phone composer's words). */
export const CLUB_POST_FAILED = "Couldn't post that.";
export const CLUB_PHOTO_FAILED = "Your photo didn't upload.";

/** The words as typed, held to the server's cap. */
export function clampPostText(value: string): string {
  return value.length > CLUB_POST_MAX ? value.slice(0, CLUB_POST_MAX) : value;
}

/** The key is on with words or a photo, and never while a post is out. */
export function canPostClubPost(args: { text: string; hasPhoto: boolean; busy: boolean }): boolean {
  if (args.busy) return false;
  const words = args.text.trim();
  if (words.length > CLUB_POST_MAX) return false;
  return words.length > 0 || args.hasPhoto;
}

/**
 * Whether closing asks first: a photo, or words other than what the sheet
 * opened with (the thank-you starter). The New event sheet asks the same way
 * on an edit: only when something changed from where it started.
 */
export function clubPostDirty(args: { text: string; initialText: string; hasPhoto: boolean }): boolean {
  return args.hasPhoto || args.text.trim() !== args.initialText.trim();
}

/** The line under the key: who the post speaks as (the New event sheet's words). */
export function clubPostSpeakerLine(clubName: string | null | undefined): string {
  const name = clubName?.trim();
  return name ? `Posting as ${name}. Your name isn't on it.` : "Posting as the club. Your name isn't on it.";
}

/** A picked file the route would refuse, in words; null when it's fine to crop. */
export function photoProblem(file: { type: string; size: number }): string | null {
  if (!(CLUB_POST_PHOTO_TYPES as readonly string[]).includes(file.type)) return "Pick a JPG, PNG, WEBP or GIF photo.";
  return null;
}

/** The cropped photo, checked before it is sent: the cropper's JPEG is small, but the route's cap is the truth. */
export function croppedPhotoProblem(file: { size: number }): string | null {
  return file.size > CLUB_POST_PHOTO_MAX_BYTES ? "That photo is over 15 MB. Try a smaller one." : null;
}
