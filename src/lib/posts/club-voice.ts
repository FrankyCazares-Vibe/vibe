/**
 * A club's post speaks as the club, alone (Franky, Dec 7, 2026).
 *
 * His words: "when you post it just shows as a post from the club, no need
 * to specifically call anyone out. But you still see as an admin or whatever
 * who's exactly done what on the club page, like a log." Decided: a club's
 * post shows the club and nobody else, to everyone, on every screen. Who
 * did it belongs to a Club log for officers (not built yet), never to the
 * face of the post.
 *
 * So this is a data rule, not a label rule. Hiding "posted by @handle" on
 * screen while the server still sends the officer's name, handle and photo
 * would leave them one look at the network tab away. Two halves:
 *
 *   - `withClubVoice` runs on the SERVER, last, on each post it sends: a
 *     club's post loses `author` and `user_id` unless the viewer wrote it.
 *     The author keeps them (their own Edit and Delete key on `user_id`).
 *     Officers don't get them either: the face of the post is the same for
 *     everyone, and the log is the one place that will say who.
 *   - `postSpeaker` runs on the CLIENT: who a card draws as its speaker. A
 *     club's post is the club, even for the officer who wrote it.
 *
 * Moderators lose nothing: reports carry the post id, and the server still
 * knows the author (`posts.user_id`). Blocks still apply on the server, so a
 * club's post by someone you blocked stays out of your feed and the club's
 * page. What goes is "Block @officer" from a club post's Report sheet, which
 * would name them; muting the club is the way to stop seeing its posts.
 *
 * A club whose card the server doesn't send (a club Vibe's moderators hid)
 * is not "a club's post" here: those posts go out as their author's own to
 * the few who may see them, exactly as before.
 */

/** The bits of a post the server rule reads. */
type ServedPost = {
  user_id: string | null;
  author: unknown;
  /** The club card the server is sending with the post, or null. */
  org: unknown;
};

/** The post as it may leave the server for this viewer. */
export type VoicedPost<P extends ServedPost> = Omit<P, "user_id" | "author"> & {
  user_id: P["user_id"] | null;
  author: P["author"] | null;
};

/**
 * Strip the officer from a club's post for anyone but its author. Call it on
 * the final row, after ranking and caps that key on `user_id`, and only with
 * the `org` card the response actually carries (null for a hidden club).
 */
export function withClubVoice<P extends ServedPost>(post: P, viewerId: string | null): VoicedPost<P> {
  if (!post.org) return post;
  if (viewerId !== null && post.user_id === viewerId) return post;
  return { ...post, user_id: null, author: null };
}

type SpeakerOrg = {
  name?: string | null;
  handle?: string | null;
  logo_url?: string | null;
  verified?: boolean | null;
} | null | undefined;

type SpeakerAuthor = {
  name?: string | null;
  handle?: string | null;
  avatar_url?: string | null;
} | null | undefined;

export type PostSpeaker = {
  kind: "club" | "person";
  /** What the card prints as the speaker's name. */
  name: string;
  /** "@handle", or "" when there is none to print. */
  handleLabel: string;
  /** Where tapping the speaker goes, or null when there is nowhere. */
  href: string | null;
  /** The club's logo or the person's photo. */
  imageUrl: string | null;
  /** The club's verified tick (always false for a person). */
  verified: boolean;
};

/**
 * Who a post card draws as its speaker. A club's post is the club, for every
 * viewer, the officer who wrote it included. Otherwise the person, falling
 * back to their handle and then "Member" (an account that's gone).
 */
export function postSpeaker(post: { org?: SpeakerOrg; author?: SpeakerAuthor }): PostSpeaker {
  const org = post.org;
  if (org && (org.name || org.handle)) {
    const handle = org.handle?.trim() || null;
    return {
      kind: "club",
      name: org.name?.trim() || handle || "Club",
      handleLabel: handle ? `@${handle}` : "",
      href: handle ? `/orgs/${encodeURIComponent(handle)}` : null,
      imageUrl: org.logo_url || null,
      verified: org.verified === true,
    };
  }
  const author = post.author;
  const handle = author?.handle?.trim() || null;
  return {
    kind: "person",
    name: author?.name?.trim() || (handle ? `@${handle}` : "Member"),
    handleLabel: handle ? `@${handle}` : "",
    href: handle ? `/profile/${encodeURIComponent(handle)}` : null,
    imageUrl: author?.avatar_url || null,
    verified: false,
  };
}

/**
 * The person a Report sheet may offer to block. Never the officer behind a
 * club's post: that would name them. Null means no Block row.
 */
export function blockableAuthor(post: {
  org?: SpeakerOrg;
  author?: ({ id?: string | null } & NonNullable<SpeakerAuthor>) | null;
}): { id: string; name: string | null } | null {
  if (post.org && (post.org.name || post.org.handle)) return null;
  const a = post.author;
  if (!a?.id) return null;
  return { id: a.id, name: a.name || (a.handle ? `@${a.handle}` : null) };
}
