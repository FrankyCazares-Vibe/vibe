/**
 * Deleting a club, shared by the two places that do it (Dec 9, B6 + B7):
 *   - DELETE /api/orgs/[slug], the owner's "Delete club";
 *   - DELETE /api/me, for a club whose only owner deletes their account and
 *     which has nobody else in it.
 * Both routes do their own checks (who is asking, a hidden club) and then
 * call `deleteClubAndFiles`, so the guard, the cascade and the file sweep
 * are one code path.
 *
 * B7: a club is never deleted while one of its events that hasn't ended has
 * someone going (or maybe). Deleting the club cascades the events and their
 * RSVPs away with no notice; cancelling the event first (DELETE
 * /api/events/[id]) is what tells people. There is no "cancelled" column: a
 * cancelled event is a deleted one, so every row still there counts. The
 * RSVP statuses and the "not ended" rule are the cancel notice's own
 * (src/lib/events/cancel-notice.ts), and the person deleting is left out,
 * as the notice leaves them out.
 *
 * B6: an account is never deleted while it is the only owner of a club that
 * has other members (orgs.owner_id is ON DELETE SET NULL, so the club would
 * be left with nobody able to run it). The words for that refusal live here
 * too, next to the club's.
 *
 * Never sends a person's data anywhere: it reads counts and ids only.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import { cancelRecipientIds, cancelSendsNotices, NOTIFIED_RSVP_STATUSES } from "@/lib/events/cancel-notice";
import { HAND_CLUB_LINE } from "@/lib/orgs/handover";
import { purgeDeletedClubMedia, type DeletedPostRow } from "@/lib/posts/delete-media-store";

/** B7, as the club's Delete answers it (409). */
export const UPCOMING_EVENT_PEOPLE_GOING =
  "This club has an upcoming event people are going to. Cancel the event first, so they hear about it.";

/** B6: the end of every owner refusal (the club hand-over, Dec 14). */
export { HAND_CLUB_LINE };

/**
 * Where a suspended or banned owner is sent instead. They can't cancel an
 * event (DELETE /api/events/[id] runs requireNotRestricted) or hand a club
 * over, so "Cancel the event first" and "Hand it to one of its officers"
 * would point them at something they're blocked from. The suspended page (the
 * only place they delete from) shows a 409's line as written, so the address
 * can sit in it.
 * Cancel notices can't be written for them instead: notifications.org_id and
 * actor_id are ON DELETE CASCADE, so a notice would go with the club or the
 * account in the same request. The same address as the suspended page's.
 */
export const RESTRICTED_HELP_EMAIL = "help@connectvibe.app";

/** Event ids per `in (...)` filter. */
const IDS_PER_READ = 100;

/**
 * The longest line the delete screens show as written: Settings shows a 409's
 * `error` only when failure-copy's isHumanSentence passes it (160 characters,
 * plain letters and punctuation). A club name outside that falls back to
 * words without it, so the student still reads why.
 */
const LINE_MAX = 160;
const PLAIN = /^[A-Za-z0-9 ,.'’"“”!?:()/&—–→…·-]+$/;
const TECHY = /\b(json|uuid|null|undefined|ids?)\b/i;

/** A club name that can sit inside a sentence the delete screens show as written. */
export function sayableName(name: unknown): string | null {
  if (typeof name !== "string") return null;
  const s = name.trim().replace(/\s+/g, " ");
  if (!s || !PLAIN.test(s) || TECHY.test(s)) return null;
  return s;
}

/** "SAE", "SAE and Chess", "SAE, Chess and Film". */
function listNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * B6's 409: names the club (or clubs) when the names can be shown, then says
 * what to do. One club reads "You're the only owner of SAE, and it has other
 * members. Hand it to one of its officers first, in Club settings."
 * `byHand` sends them to the help address instead: a restricted owner, or a
 * hidden club, can't use the hand-over.
 */
export function ownerRefusalLine(names: readonly unknown[], opts: { byHand?: boolean } = {}): string {
  const shown = names.map(sayableName);
  const many = names.length > 1;
  const tail = opts.byHand
    ? `To hand ${many ? "them" : "it"} to someone else, email ${RESTRICTED_HELP_EMAIL}.`
    : many
      ? "Hand each one to one of its officers first, in Club settings."
      : HAND_CLUB_LINE;
  const plain = many
    ? `You're the only owner of clubs that have other members. ${tail}`
    : `You're the only owner of a club that has other members. ${tail}`;
  if (shown.length === 0 || shown.some((n) => n === null)) return plain;
  const line = many
    ? `You're the only owner of ${listNames(shown as string[])}, and they have other members. ${tail}`
    : `You're the only owner of ${shown[0]}, and it has other members. ${tail}`;
  return line.length <= LINE_MAX ? line : plain;
}

/**
 * B7 inside an account delete: the same rule, with the club named when it can
 * be. A restricted owner can't cancel the event, so they're sent to the help
 * address instead (see RESTRICTED_HELP_EMAIL).
 */
export function accountUpcomingEventLine(name: unknown, opts: { restricted?: boolean } = {}): string {
  const shown = sayableName(name);
  const rest = opts.restricted
    ? `has an upcoming event people are going to. To cancel it and delete your account, email ${RESTRICTED_HELP_EMAIL}.`
    : "has an upcoming event people are going to. Cancel the event first, so they hear about it.";
  const line = shown ? `Your club ${shown} ${rest}` : `Your club ${rest}`;
  return line.length <= LINE_MAX ? line : `Your club ${rest}`;
}

export type UpcomingCheck = { ok: true; blocked: boolean } | { ok: false };

/**
 * B7's read: does any event of the club that hasn't ended (and isn't hidden,
 * call 14) have someone other than `actorId` going or maybe? A read error is
 * `{ ok: false }`: the caller must not delete then.
 */
export async function upcomingEventHasPeople(
  service: SupabaseClient,
  orgId: string,
  actorId: string,
  nowMs: number = Date.now(),
): Promise<UpcomingCheck> {
  const { data: events, error } = await service
    .from("events")
    .select("id, ends_at")
    .eq("org_id", orgId)
    .gt("ends_at", new Date(nowMs).toISOString())
    // A hidden event (call 14) can't be cancelled any more, so it never
    // holds up deleting the club (critique 7).
    .is("deleted_at", null);
  if (error) {
    console.error("[club delete] events read", { orgId, code: error.code });
    return { ok: false };
  }
  const ids = ((events ?? []) as { id?: unknown; ends_at?: unknown }[])
    .filter((e) => typeof e.id === "string" && typeof e.ends_at === "string" && cancelSendsNotices(e.ends_at, nowMs))
    .map((e) => e.id as string);
  for (let i = 0; i < ids.length; i += IDS_PER_READ) {
    const { data: rows, error: rsvpErr } = await service
      .from("rsvps")
      .select("user_id, status")
      .in("event_id", ids.slice(i, i + IDS_PER_READ))
      .in("status", [...NOTIFIED_RSVP_STATUSES])
      .neq("user_id", actorId)
      .limit(1);
    if (rsvpErr) {
      console.error("[club delete] rsvps read", { orgId, code: rsvpErr.code });
      return { ok: false };
    }
    const found = (rows ?? []) as { user_id?: unknown; status?: unknown }[];
    if (cancelRecipientIds(found, actorId).length > 0) return { ok: true, blocked: true };
  }
  return { ok: true, blocked: false };
}

export type ClubDeleteResult =
  | { ok: true }
  | { ok: false; reason: "upcoming_event" }
  /** `actorId` doesn't own it any more (handed over a moment ago), or it's already gone. Nothing was deleted. */
  | { ok: false; reason: "not_owner" }
  | { ok: false; reason: "failed" };

/**
 * The delete itself, after the caller decided `actorId` may do it. In order:
 *   1. B7: refuse while an event that hasn't ended has people going.
 *   2. Read the club's posts before the cascade takes them (their file refs).
 *   3. Delete the club, only while `actorId` still owns it: the database asks
 *      `owner_id` again in the delete itself, so a club handed over since the
 *      caller looked is the new owner's and stays. No row deleted means
 *      refused, and no file is touched. Cascades to org_members, channels,
 *      join requests, invites, followers, removals, club notifications, events (and their
 *      RSVPs) and the club's POSTS (posts_org_id_fkey ON DELETE CASCADE). A
 *      post a moderator REMOVED is detached by the database inside the
 *      delete (BEFORE DELETE trigger orgs_keep_removed_posts) and survives.
 *   4. Files only for the posts that really went (best-effort, never fails
 *      the answer): their own files, then the club's R2 folder `orgs/<id>/`
 *      (src/lib/posts/delete-media-store.ts). A post that is still there
 *      kept its files: under the old SET NULL that is every post (touch
 *      nothing), and under CASCADE it is one a moderator removed after the
 *      read in step 2. A read error touches nothing.
 */
export async function deleteClubAndFiles(
  service: SupabaseClient,
  orgId: string,
  actorId: string,
  nowMs: number = Date.now(),
): Promise<ClubDeleteResult> {
  const upcoming = await upcomingEventHasPeople(service, orgId, actorId, nowMs);
  if (!upcoming.ok) return { ok: false, reason: "failed" };
  if (upcoming.blocked) return { ok: false, reason: "upcoming_event" };

  const { data: postRows, error: postsErr } = await service
    .from("posts")
    .select("id, user_id, org_id, media_url, media_thumbnail_url, removed_at")
    .eq("org_id", orgId);
  if (postsErr) {
    console.error("[club delete] posts read", { orgId, code: postsErr.code });
    return { ok: false, reason: "failed" };
  }
  const clubPosts = (postRows ?? []) as Array<DeletedPostRow & { removed_at: string | null }>;
  const removedPosts = clubPosts.filter((p) => p.removed_at !== null);
  const livePosts = clubPosts.filter((p) => p.removed_at === null);

  const { data: deleted, error } = await service.from("orgs").delete().eq("id", orgId).eq("owner_id", actorId).select("id");
  if (error) {
    console.error("[club delete] delete", { orgId, code: error.code });
    return { ok: false, reason: "failed" };
  }
  if ((deleted ?? []).length === 0) return { ok: false, reason: "not_owner" };

  const survivors: DeletedPostRow[] = [];
  let checked = true;
  for (let i = 0; i < livePosts.length; i += IDS_PER_READ) {
    const { data: left, error: leftErr } = await service
      .from("posts")
      .select("id, user_id, org_id, media_url, media_thumbnail_url")
      .in("id", livePosts.slice(i, i + IDS_PER_READ).map((p) => p.id));
    if (leftErr) {
      console.error("[club delete] posts check", { orgId, code: leftErr.code });
      checked = false;
      break;
    }
    survivors.push(...((left ?? []) as DeletedPostRow[]));
  }
  const survived = new Set(survivors.map((p) => p.id));
  const gonePosts = livePosts.filter((p) => !survived.has(p.id));
  if (checked && (livePosts.length === 0 || gonePosts.length > 0)) {
    await purgeDeletedClubMedia(service, orgId, gonePosts, [...removedPosts, ...survivors]);
  } else {
    console.warn("[club delete] club posts outlived the club; files left in place", orgId);
  }
  return { ok: true };
}

/** A club `userId` owns (orgs.owner_id), and whether anyone else is in it. */
export type OwnedClub = { id: string; name: string; hidden: boolean; others: number };

export type OwnedClubsPlan =
  | { ok: false }
  | {
      ok: true;
      /** B6: clubs with other members. Any one of them refuses the account delete. */
      keep: OwnedClub[];
      /** Clubs with nobody else in them: deleted with the account. */
      remove: OwnedClub[];
      /** Hidden by moderators, nobody else in them: left as they are (under review). */
      frozen: OwnedClub[];
    };

/** Sorts the clubs an account owns into B6's three piles. Pure. */
export function sortOwnedClubs(clubs: readonly OwnedClub[]): Exclude<OwnedClubsPlan, { ok: false }> {
  const keep: OwnedClub[] = [];
  const remove: OwnedClub[] = [];
  const frozen: OwnedClub[] = [];
  for (const club of clubs) {
    if (club.others > 0) keep.push(club);
    else if (club.hidden) frozen.push(club);
    else remove.push(club);
  }
  return { ok: true, keep, remove, frozen };
}

/**
 * Reads every club `userId` owns and counts the other people in each
 * (org_members rows that aren't theirs, officers and members alike). A read
 * error is `{ ok: false }`: the account must not be deleted then.
 */
export async function planOwnedClubs(service: SupabaseClient, userId: string): Promise<OwnedClubsPlan> {
  const { data, error } = await service.from("orgs").select("id, name, hidden_at").eq("owner_id", userId);
  if (error) {
    console.error("[account delete] owned clubs read", { code: error.code });
    return { ok: false };
  }
  const clubs: OwnedClub[] = [];
  for (const row of (data ?? []) as { id?: unknown; name?: unknown; hidden_at?: unknown }[]) {
    if (typeof row.id !== "string") continue;
    const { count, error: countErr } = await service
      .from("org_members")
      .select("user_id", { count: "exact", head: true })
      .eq("org_id", row.id)
      .neq("user_id", userId);
    if (countErr || typeof count !== "number") {
      console.error("[account delete] club members count", { code: countErr?.code });
      return { ok: false };
    }
    clubs.push({
      id: row.id,
      name: typeof row.name === "string" ? row.name : "",
      hidden: row.hidden_at !== null && row.hidden_at !== undefined,
      others: count,
    });
  }
  return sortOwnedClubs(clubs);
}
