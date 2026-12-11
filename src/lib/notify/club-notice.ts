/**
 * A club's own news reaching its people (Dec 9, 2026, notices wave, plan 4D,
 * Franky's calls f and g): a NEW EVENT (`event_new`) and a top-level Board
 * post by an officer (`board_post`).
 *
 * WHO HEARS
 *  - An "Everyone" event: the club's members and followers.
 *  - A "Members only" event, and a Board post: the club's members.
 *  - An event shown only to clubs it invites (Dec 11, 2026): the club's
 *    members and the invited clubs' members, never followers. Anything that
 *    isn't exactly "everyone" never reaches followers (fail closed).
 *  - Never: the officer who posted it, anyone who muted the club
 *    (`org_post_mutes`, the one Mute), anyone on either side of a block with
 *    that officer, and anyone under an active restriction.
 *
 * ONE PUSH A DAY PER CLUB PER PERSON (call f). New events and Board posts
 * share it; changes, cancels and reminders never count toward it. Only the
 * PUSH is capped: the notice still lands on Otto's desk. The count is the
 * pushes that really went (or are still on their way): a person who already
 * has an `event_new` or `board_post` row from this club since campus midnight
 * (America/Indiana/Indianapolis, DST-safe through campus-time.ts) WHOSE
 * push_outbox row is sent or still owed gets this one quietly. A row whose
 * push was skipped (that kind switched off in Settings, no access, stale,
 * given up) or taken back (an earlier quiet one) does not use up the day:
 * someone with New events off and Board posts on still hears the Board.
 *
 * HOW "QUIETLY" WORKS, AND WHY HERE. The notifications trigger
 * (push_on_notification_insert, 20260924120000) queues a push for EVERY row
 * inserted, and the dispatcher has no per-club daily limit. So a quiet row is
 * inserted like any other and its queued push_outbox row is deleted at once,
 * before the drain is kicked. The window between the two statements is a few
 * milliseconds; a drain another request kicked in exactly that gap could
 * still send it (logged as a limit, never a failure).
 *
 * The notice is FROM THE CLUB: `actor_id` is the officer only because the
 * column is NOT NULL; the desk and the lock screen name the club.
 *
 * BEST-EFFORT: never throws, logs counts and ids of clubs and events only,
 * never a student. The post or the event is already saved when this runs.
 * SERVICE ROLE ONLY (T2 took INSERT on notifications away from clients).
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import { campusDay } from "@/components/campus/tonight/campus-time";
import { clubMutedUsers } from "@/lib/notify/club-mute";
import type { NoticeInput } from "@/lib/notify/insert-notice";
import { loadHiddenUsers } from "@/lib/safety/hidden-users";

/**
 * insert-notice.ts, loaded when a notice is really written: it pulls in the
 * push dispatcher (web-push), which the routes' own tests never load.
 */
const insertNotice: typeof import("@/lib/notify/insert-notice").insertNotice = async (notices, opts) =>
  (await import("@/lib/notify/insert-notice")).insertNotice(notices, opts);

export const CLUB_NOTICE_KINDS = ["event_new", "board_post"] as const;
export type ClubNoticeKind = (typeof CLUB_NOTICE_KINDS)[number];

/** Who a notice goes to: members only, members and followers, or members and the invited clubs' members. */
export type ClubNoticeAudience = "members" | "members_and_followers" | "members_and_invited";

/**
 * Only an exact "everyone" event reaches followers; an invited-clubs event
 * reaches the invited clubs' members; anything else (Members only, a value
 * this build doesn't know) only members.
 */
export function audienceForEvent(visibility: unknown): ClubNoticeAudience {
  if (visibility === "everyone") return "members_and_followers";
  if (visibility === "invited") return "members_and_invited";
  return "members";
}

/** The invited clubs' members, once each; null when any read failed. */
async function invitedPeople(
  service: SupabaseClient,
  hostOrgId: string,
  invitedOrgIds: readonly string[] | null | undefined,
): Promise<string[] | null> {
  const orgs = [...new Set((invitedOrgIds ?? []).filter((id) => typeof id === "string" && id && id !== hostOrgId))];
  const lists = await Promise.all(orgs.map((id) => clubPeople(service, "org_members", id)));
  if (lists.some((l) => l === null)) return null;
  return [...new Set(lists.flatMap((l) => l ?? []))];
}

/** The instant this campus day began: the cap's window. */
export function clubNoticeDayStart(nowMs: number): string {
  return new Date(campusDay(nowMs).start).toISOString();
}

export type ClubNoticePlan = { loud: string[]; quiet: string[] };

/**
 * Who gets the notice, and who gets it without a push. Pure: every read is
 * done by the caller. Ids are deduped and kept in the order first seen.
 */
export function planClubNotice(input: {
  candidates: Iterable<unknown>;
  authorId: string;
  muted: ReadonlySet<string>;
  blocked: ReadonlySet<string>;
  restricted: ReadonlySet<string>;
  noticedToday: ReadonlySet<string>;
}): ClubNoticePlan {
  const loud: string[] = [];
  const quiet: string[] = [];
  const seen = new Set<string>();
  for (const id of input.candidates) {
    if (typeof id !== "string" || !id || seen.has(id)) continue;
    seen.add(id);
    if (id === input.authorId) continue;
    if (input.muted.has(id) || input.blocked.has(id) || input.restricted.has(id)) continue;
    (input.noticedToday.has(id) ? quiet : loud).push(id);
  }
  return { loud, quiet };
}

// ── The reads and the writes ────────────────────────────────────────────────

/** PostgREST's default max rows; pages are read until one comes back short. */
const PAGE = 1000;
/** A runaway guard far above any club's people. */
const MAX_PEOPLE = 20_000;
/** Ids per `in (...)` filter: the request line stays short. */
const IDS_PER_READ = 100;

type Rows = { data: unknown; error: { code?: string } | null };

function chunks<T>(xs: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += size) out.push(xs.slice(i, i + size));
  return out;
}

const idsOf = (data: unknown, col = "user_id"): string[] =>
  ((data ?? []) as Record<string, unknown>[]).map((r) => r[col]).filter((v): v is string => typeof v === "string");

/** Every user id of a club's members (or followers); null when a read failed. */
async function clubPeople(service: SupabaseClient, table: "org_members" | "org_followers", orgId: string): Promise<string[] | null> {
  const out: string[] = [];
  for (let from = 0; from < MAX_PEOPLE; from += PAGE) {
    const res = (await service
      .from(table)
      .select("user_id")
      .eq("org_id", orgId)
      .order("user_id", { ascending: true })
      .range(from, from + PAGE - 1)) as Rows;
    if (res.error) {
      console.error("[notify/club-notice people]", { orgId, table, code: res.error.code });
      return null;
    }
    const page = idsOf(res.data);
    out.push(...page);
    if (page.length < PAGE) break;
  }
  return out;
}

/** Ids among `ids` a per-chunk read returns; null when any chunk failed. */
async function readChunked(
  ids: readonly string[],
  read: (part: string[]) => PromiseLike<Rows>,
  tag: string,
): Promise<Set<string> | null> {
  const out = new Set<string>();
  for (const part of chunks(ids, IDS_PER_READ)) {
    const res = await read(part);
    if (res.error) {
      console.error(`[notify/club-notice ${tag}]`, { code: res.error.code });
      return null;
    }
    for (const id of idsOf(res.data)) out.add(id);
  }
  return out;
}

/**
 * Who among `candidates` already had a push from this club today: one of
 * today's event_new/board_post rows from it has a push_outbox row that was
 * sent or is still owed (skipped_reason null). Null when any read failed.
 */
async function pushedToday(
  service: SupabaseClient,
  orgId: string,
  candidates: readonly string[],
  dayStart: string,
): Promise<Set<string> | null> {
  const ownerOf = new Map<string, string>();
  for (const part of chunks(candidates, IDS_PER_READ)) {
    const res = (await service
      .from("notifications")
      .select("id, user_id")
      .eq("org_id", orgId)
      .in("type", [...CLUB_NOTICE_KINDS])
      .gte("created_at", dayStart)
      .in("user_id", part)) as Rows;
    if (res.error) {
      console.error("[notify/club-notice today]", { code: res.error.code });
      return null;
    }
    for (const r of (res.data ?? []) as Record<string, unknown>[]) {
      if (typeof r.id === "string" && typeof r.user_id === "string") ownerOf.set(r.id, r.user_id);
    }
  }
  const out = new Set<string>();
  for (const part of chunks([...ownerOf.keys()], IDS_PER_READ)) {
    const res = (await service
      .from("push_outbox")
      .select("notification_id")
      .in("notification_id", part)
      .is("skipped_reason", null)) as Rows;
    if (res.error) {
      console.error("[notify/club-notice today outbox]", { code: res.error.code });
      return null;
    }
    for (const id of idsOf(res.data, "notification_id")) {
      const owner = ownerOf.get(id);
      if (owner) out.add(owner);
    }
  }
  return out;
}

export type ClubNoticeInput =
  | {
      kind: "event_new";
      orgId: string;
      authorId: string;
      audience: ClubNoticeAudience;
      eventId: string;
      eventTitle?: string | null;
      eventStartsAt?: string | null;
      /** The clubs an invited-clubs event invites (audience "members_and_invited"). */
      invitedOrgIds?: readonly string[] | null;
    }
  | { kind: "board_post"; orgId: string; authorId: string; messageId: string };

export type ClubNoticeResult = { loud: number; quiet: number; failed: boolean };

/**
 * Send one club notice to everyone who should hear it (header). Returns
 * counts; never throws.
 */
export async function sendClubNotice(
  service: SupabaseClient,
  input: ClubNoticeInput,
  nowMs: number = Date.now(),
): Promise<ClubNoticeResult> {
  const none = (failed: boolean): ClubNoticeResult => ({ loud: 0, quiet: 0, failed });
  try {
    const audience: ClubNoticeAudience = input.kind === "event_new" ? input.audience : "members";
    const [members, followers, hidden] = await Promise.all([
      clubPeople(service, "org_members", input.orgId),
      audience === "members_and_followers"
        ? clubPeople(service, "org_followers", input.orgId)
        : audience === "members_and_invited" && input.kind === "event_new"
          ? invitedPeople(service, input.orgId, input.invitedOrgIds)
          : Promise.resolve([] as string[]),
      loadHiddenUsers(service, input.authorId),
    ]);
    // A list we couldn't read sends nothing rather than half; a block we
    // couldn't read sends nothing rather than reach someone who blocked them.
    if (!members || !followers) return none(true);
    if (!hidden.ok) {
      console.error("[notify/club-notice blocks]", { orgId: input.orgId });
      return none(true);
    }
    const candidates = [...new Set([...members, ...followers])].filter((id) => id !== input.authorId);
    if (candidates.length === 0) return none(false);

    const nowIso = new Date(nowMs).toISOString();
    const dayStart = clubNoticeDayStart(nowMs);
    const [muted, restricted, noticedToday] = await Promise.all([
      clubMutedUsers(input.orgId, candidates, service, new Date(nowMs)),
      readChunked(
        candidates,
        (part) =>
          service
            .from("account_restrictions")
            .select("user_id")
            .in("user_id", part)
            .is("lifted_at", null)
            .lte("starts_at", nowIso)
            .or(`ends_at.is.null,ends_at.gt.${nowIso}`) as unknown as PromiseLike<Rows>,
        "restricted",
      ),
      pushedToday(service, input.orgId, candidates, dayStart),
    ]);
    // A restriction we couldn't read: nobody hears (fail closed). The day's
    // count we couldn't read: everybody hears quietly (no extra buzz).
    if (!restricted) return none(true);
    const plan = planClubNotice({
      candidates,
      authorId: input.authorId,
      muted,
      blocked: hidden.hidden.blocked,
      restricted,
      noticedToday: noticedToday ?? new Set(candidates),
    });
    return await writePlan(service, input, plan, nowMs);
  } catch (err) {
    console.error("[notify/club-notice]", { orgId: input.orgId, error: err instanceof Error ? err.message : "unknown" });
    return none(true);
  }
}

/** One notice row's input for one person. */
function noticeFor(input: ClubNoticeInput, userId: string): NoticeInput {
  if (input.kind === "event_new") {
    return {
      userId,
      type: "event_new",
      actorId: input.authorId,
      orgId: input.orgId,
      eventId: input.eventId,
      eventTitle: input.eventTitle ?? null,
      eventStartsAt: input.eventStartsAt ?? null,
    };
  }
  return { userId, type: "board_post", actorId: input.authorId, orgId: input.orgId, messageId: input.messageId };
}

/**
 * The quiet rows first, with no drain kicked; their queued pushes are taken
 * back; then the loud rows, whose drain runs after the response.
 */
async function writePlan(
  service: SupabaseClient,
  input: ClubNoticeInput,
  plan: ClubNoticePlan,
  nowMs: number,
): Promise<ClubNoticeResult> {
  let failed = false;
  let quiet = 0;
  if (plan.quiet.length > 0) {
    const res = await insertNotice(plan.quiet.map((id) => noticeFor(input, id)), { service, kick: false });
    quiet = res.inserted;
    if (!res.ok) failed = true;
    if (res.inserted > 0 && !(await unqueueQuiet(service, input, plan.quiet))) failed = true;
  }
  let loud = 0;
  if (plan.loud.length > 0) {
    const res = await insertNotice(plan.loud.map((id) => noticeFor(input, id)), { service });
    loud = res.inserted;
    if (!res.ok) failed = true;
  }
  if (failed || quiet > 0) {
    console.warn("[notify/club-notice]", { orgId: input.orgId, kind: input.kind, loud, quiet, failed, at: new Date(nowMs).toISOString() });
  }
  return { loud, quiet, failed };
}

/**
 * Take back the pushes the trigger queued for the quiet rows: find the rows
 * this notice just wrote for them (one per person: the same event or Board
 * post) and delete their push_outbox rows. True when it all went through.
 */
async function unqueueQuiet(service: SupabaseClient, input: ClubNoticeInput, userIds: readonly string[]): Promise<boolean> {
  let ok = true;
  for (const part of chunks(userIds, IDS_PER_READ)) {
    let q = service.from("notifications").select("id").eq("type", input.kind).eq("org_id", input.orgId).in("user_id", part);
    q = input.kind === "event_new" ? q.eq("event_id", input.eventId) : q.eq("message_id", input.messageId);
    const found = (await q) as Rows;
    if (found.error) {
      console.error("[notify/club-notice unqueue read]", { orgId: input.orgId, code: found.error.code });
      ok = false;
      continue;
    }
    const ids = idsOf(found.data, "id");
    if (ids.length === 0) continue;
    const gone = (await service.from("push_outbox").delete().in("notification_id", ids)) as Rows;
    if (gone.error) {
      console.error("[notify/club-notice unqueue]", { orgId: input.orgId, code: gone.error.code });
      ok = false;
    }
  }
  return ok;
}
