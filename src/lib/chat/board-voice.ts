/**
 * A Board post speaks as the club, alone (Franky, Dec 7, 2026; Round 4,
 * recommendation 2). The same rule as a club's page post
 * (src/lib/posts/club-voice.ts), for the club's Board in Messages.
 *
 * Only owners and officers write a new post on a Board, and what they write
 * there is the club's news. So a top-level Board post shows the club and
 * nobody else, to everyone, on every screen, its author included. Who wrote
 * it belongs to a Club log for officers (not built yet), never to the face
 * of the post. Replies under a post, and every other room, stay people.
 *
 * A data rule for every Vibe response, not a label rule. Not yet a
 * database rule: a member's own session can still read a Board row's
 * `messages.user_id` straight from the database (its select policy is by
 * room, not by column). Closing that means reading the Board through the
 * server only, a later change. Two halves, as club-voice.ts:
 *
 *   - `withBoardVoice` runs on the SERVER, on each message a page sends: a
 *     top-level Board post loses `user_id`, `users` and `author_role` unless
 *     the viewer wrote it. The author keeps them (their own Delete keys on
 *     `user_id`). Officers don't get them either: the face is the same for
 *     everyone. Followers already got the club alone (message-read.ts).
 *   - `boardSpeaker` runs on the CLIENT: who a Board post draws as its
 *     speaker. The club, whenever the room's club is known.
 *
 * Moderators lose nothing: a report carries the message id and the server
 * still knows the author (`messages.user_id`). Remove and the block rules
 * run on the server, on the real author. What goes is "Block <officer>"
 * from a Board post's Report sheet, which would name them.
 *
 * PURE: no imports but types, so `node --test` loads it.
 */

import type { ChatMessage, OrgRef, RoomKind } from "./types";

/** The bits of a message the server rule reads and blanks. */
type VoicedFields = Pick<ChatMessage, "user_id" | "users" | "author_role" | "thread_root_id">;

/** A Board's own post (not a reply, not a message in another room). */
export function isBoardPost(roomKind: RoomKind | null | undefined, message: { thread_root_id?: string | null }): boolean {
  return roomKind === "board" && !message.thread_root_id;
}

/**
 * Strip the officer from a top-level Board post for anyone but its author.
 * Call it on the message as it leaves the server, after every rule that
 * keys on the real author (the stub rule, `removed`, the roles read).
 */
export function withBoardVoice<M extends VoicedFields>(message: M, roomKind: RoomKind | null | undefined, viewerId: string | null): M {
  if (!isBoardPost(roomKind, message)) return message;
  if (viewerId !== null && message.user_id !== "" && message.user_id === viewerId) return message;
  if (message.user_id === "" && message.users === null && message.author_role === null) return message;
  return { ...message, user_id: "", users: null, author_role: null };
}

export type BoardSpeaker =
  | { kind: "club"; name: string; org: OrgRef }
  | { kind: "person" };

/**
 * Who a Board post card draws as its speaker. A top-level post is the club,
 * for every viewer, the officer who wrote it included, whenever the room's
 * club is known. Without it (a database without the chat rooms schema) the
 * post keeps today's person byline.
 */
export function boardSpeaker(post: { thread_root_id?: string | null }, org: OrgRef | null | undefined): BoardSpeaker {
  if (post.thread_root_id) return { kind: "person" };
  if (!org) return { kind: "person" };
  const name = org.name?.trim() || org.handle?.trim() || "";
  if (!name) return { kind: "person" };
  return { kind: "club", name, org };
}

/**
 * A Board post as the person's own card should read it when the club speaks:
 * the club in `users`, so a card's spoken label says "Poll from <Club>", and
 * never the officer. `isMine` and the doors still key on `user_id`.
 */
export function asClubSpeaker<M extends Pick<ChatMessage, "users">>(message: M, org: OrgRef): M {
  return { ...message, users: { id: org.id, handle: org.handle, name: org.name, avatar_url: org.logo_url } };
}
