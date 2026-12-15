import { NextResponse } from "next/server";

import { newestLivePerRoom, readLatestPerRoomWithDeleted } from "@/lib/chat/latest-per-room";
import { updateTextsFor } from "@/lib/events/event-updates-server";
import { eventVisibilityOf, type EventVisibility } from "@/lib/events/validate";
import { attachNotificationOrgs, type NotificationOrg } from "@/lib/orgs/notification-orgs";
import { visibleActorFilter, withEventNotices } from "@/lib/push/event-notice";
import type { DeskModel } from "@/lib/otto/desk";
import { ottoDeskOn } from "@/lib/otto/desk-flag";
import { loadDesk } from "@/lib/otto/desk-server";
import { mergeSettings, type OttoSettings } from "@/lib/otto/settings";
import { loadHiddenUsers } from "@/lib/safety/hidden-users";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * GET /api/me/otto — single-roundtrip composition of Otto's home screen.
 *
 * Pulled from four sources and stitched together:
 *   - notifications  → "Otto saw" activity feed
 *   - rsvps + events → "Coming up" (next 7 days, going/maybe)
 *   - otto_reminders → split into dated (Coming up) + undated (Asking for you)
 *   - connections    → new followers viewer hasn't followed back yet
 *                      (blocks in either direction excluded; mutes are not —
 *                      see the note above that query)
 *   - channel_members→ unread DM channel count
 *   - users.otto_settings → preset blob (merged with defaults), Otto's look
 *                      included (`settings.look`, src/lib/otto/settings.ts)
 *
 * Counts are derived from the same payload — Otto's hero line shows
 * "N nudges · N reminders · N unread" so the eyebrow stays honest.
 *
 * Designed to be cheap on a fresh page load (no cron / no fanout table at v1).
 * Each section caps at 12 rows so a chatty viewer doesn't blow up the response.
 *
 * A section whose read fails is named in `failed` instead of coming back as
 * an empty array, so the page can say "couldn't load" where it used to say
 * "nothing new on campus yet." Every other section still ships.
 *
 * THE DESK (Wave 2A, Nov 10, 2026). The payload also carries `desk`, Otto's
 * desk (src/lib/otto/desk.ts, read by desk-server.ts from the rows above plus
 * the clubs the person runs). `?club=<handle>` picks the club an officer acts
 * as ("me" for their own desk; default: their first club). A desk that can't
 * load is left out and named "desk" in `failed`. With `OTTO_DESK=off` it is
 * never read (desk-flag.ts) and the payload is today's.
 */

const ACTIVITY_LIMIT = 12;
const UPCOMING_LIMIT = 12;
const ASKING_LIMIT = 12;

// Otto's settings blob (the type, the defaults, the read-side merge) lives in
// src/lib/otto/settings.ts since Nov 10, 2026, next to the PATCH allowlist.
// The type is re-exported here because the Otto pages import it from this route.
export type { OttoSettings } from "@/lib/otto/settings";

export type ActivityRow = {
  id: string;
  type: string;
  created_at: string;
  actor: { id: string; name: string | null; handle: string | null; avatar_url: string | null } | null;
  post_id: string | null;
  post_excerpt: string | null;
  comment_excerpt: string | null;
  /**
   * The club behind an `org_invite` / `org_request_approved` /
   * `event_cancelled` / `org_join_request` row, resolved with the service
   * client; null for every other type, and for a club row whose club
   * couldn't be read (it renders "a club", or "your club" on a join request).
   * A join request's `actor` is the student who asked (Oct 22, 2026).
   * The Dec 9 club kinds and the two request kinds (Dec 11, 2026) carry
   * their club here too, and never an actor (withEventNotices drops it).
   */
  org: NotificationOrg | null;
  /**
   * A cancelled-event notice's copy of the event (the event itself is gone);
   * null on every other type. That notice's `actor` is always null: it's from
   * the club, and the officer who cancelled is never sent.
   */
  event_title: string | null;
  event_starts_at: string | null;
  /**
   * The Dec 9, 2026 event kinds only (event_new, event_changed, the
   * reminders), the two request kinds (Dec 11, 2026) and an event update
   * (Dec 14, 2026): the event a tap opens. Absent on every other type.
   */
  event_id?: string | null;
  /** An `event_update`'s words, for the desk's row (null when unread). Absent on every other type. */
  update_text?: string | null;
};

export type UpcomingEvent = {
  kind: "event";
  id: string;
  title: string;
  starts_at: string;
  location: string | null;
  viewer_status: "going" | "maybe";
  /** Who can see it (Oct 22, 2026): "members" = the club's members only. */
  visibility: EventVisibility;
};

export type UpcomingReminder = {
  kind: "reminder";
  id: string;
  title: string;
  body: string | null;
  remind_at: string;
};

export type UpcomingRow = UpcomingEvent | UpcomingReminder;

export type AskingFollower = {
  kind: "follower";
  user_id: string;
  name: string | null;
  handle: string | null;
  avatar_url: string | null;
  created_at: string;
};

export type AskingUnreadDm = {
  kind: "unread_dms";
  count: number;
};

export type AskingReminder = {
  kind: "reminder";
  id: string;
  title: string;
  body: string | null;
  created_at: string;
};

export type AskingRow = AskingFollower | AskingUnreadDm | AskingReminder;

/**
 * A section whose read was refused. See `OttoPayload.failed`. "dms" is the
 * unread-DM read behind the "N unread DMs" row and `counts.unread`: it can
 * fail on its own while the rest of "Asking for you" loads fine.
 */
export type OttoFailedSection = "activity" | "upcoming" | "asking" | "dms" | "desk";

export type OttoPayload = {
  ok: true;
  activity: ActivityRow[];
  upcoming: UpcomingRow[];
  asking: AskingRow[];
  settings: OttoSettings;
  counts: { nudges: number; reminders: number; unread: number };
  /**
   * The sections whose read failed, so each one renders its own inline
   * failure instead of its empty copy. Optional and additive: it's always
   * sent, but a payload from before it existed reads as "nothing failed",
   * and a client that doesn't know the field still gets every section that
   * did load.
   */
  failed?: OttoFailedSection[];
  /** Otto's desk (Wave 2A); absent when OTTO_DESK=off or it couldn't load ("desk" in `failed`). */
  desk?: DeskModel;
};

/** A `?club=` value worth passing on: a handle's characters, or "me". */
function clubParamOf(req: Request | undefined): string | null {
  if (!req) return null;
  const raw = new URL(req.url).searchParams.get("club");
  const v = raw?.trim().toLowerCase() ?? "";
  return /^[a-z0-9_.-]{1,64}$/.test(v) ? v : null;
}

export async function GET(req: Request) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error: authErr,
  } = await supabase.auth.getUser();
  if (authErr || !user) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  const nowIso = new Date().toISOString();
  const weekFromNowIso = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

  // Settings live on users.otto_settings — single read.
  // otto_settings is private (no RLS read); self-read via service role.
  const settingsRes = await createSupabaseServiceClient()
    .from("users")
    .select("otto_settings")
    .eq("id", user.id)
    .maybeSingle();

  const settings = mergeSettings(settingsRes.data?.otto_settings);

  // The sections whose read was refused. Each stays out of the payload's
  // arrays, so the page shows "couldn't load" where it used to show the
  // empty copy.
  const failed: OttoFailedSection[] = [];

  // Nobody blocked in either direction, and nobody muted right now — the
  // same people /api/me/notifications leaves out, filtered on actor_id
  // before the limit so a hidden row doesn't cost a visible one its slot.
  // The nudges count reads off this same query and the unread-DM count
  // skips their messages, so Mute's and Block's "you won't get
  // notifications from them" holds on the phone Otto tab too. Fail closed
  // as the notifications route does: without the list there's no way to
  // tell which rows to drop. A club's cancelled-event notice is the one
  // exception (ruling 14): blocking or muting the officer who sent it never
  // hides it (visibleActorFilter).
  const hiddenRes = await loadHiddenUsers(supabase, user.id);
  if (!hiddenRes.ok) {
    console.error("[api/me/otto hidden-users]", hiddenRes.error);
    return NextResponse.json({ ok: false, error: "Request failed" }, { status: 500 });
  }
  const hiddenIds = hiddenRes.hidden.ids;
  const hidden = new Set(hiddenIds);

  // ── Activity (notifications) ────────────────────────────────────────
  // `org_id` is selected bare and never embedded: the invitee usually can't
  // read the club's row under their own client (see attachNotificationOrgs).
  const ACTIVITY_SELECT =
    "id,type,created_at,post_id,org_id,read_at," +
    "actor:users!notifications_actor_id_fkey(id,name,handle,avatar_url)," +
    "post:posts!notifications_post_id_fkey(id,content)," +
    "comment:post_comments!notifications_comment_id_fkey(id,content)";
  let activityQuery = supabase
    .from("notifications")
    .select(ACTIVITY_SELECT)
    .eq("user_id", user.id);
  if (hiddenIds.length > 0) activityQuery = activityQuery.or(visibleActorFilter(hiddenIds));
  const activityRes = await activityQuery
    .order("created_at", { ascending: false })
    .limit(ACTIVITY_LIMIT);
  if (activityRes.error) {
    console.error("[api/me/otto activity]", activityRes.error);
    failed.push("activity");
  }

  type RawActivity = {
    id: string;
    type: string;
    created_at: string;
    post_id: string | null;
    org_id: string | null;
    read_at: string | null;
    actor: ActivityRow["actor"];
    post: { id: string; content: string | null } | null;
    comment: { id: string; content: string | null } | null;
  };
  // Club rows gain their club here; a row about a club that has since been
  // hidden or deleted drops, so it neither renders nor counts as a nudge, and
  // so does an offer to take over a club that no longer stands.
  // Cancelled-event notices then gain the event's title and start, and lose
  // their actor (withEventNotices). An event update gains its words too, only
  // while this person may still read them (updateTextsFor).
  const activityService = createSupabaseServiceClient();
  const activityRows = await withEventNotices(
    supabase,
    await attachNotificationOrgs(
      activityService,
      (activityRes.data ?? []) as unknown as RawActivity[],
      user.id,
    ),
    (updateIds) => updateTextsFor(activityService, user.id, updateIds),
  );
  const activity: ActivityRow[] = activityRows.map((n) => ({
    id: n.id,
    type: n.type,
    created_at: n.created_at,
    actor: n.actor,
    post_id: n.post_id,
    post_excerpt: n.post?.content?.slice(0, 120) ?? null,
    comment_excerpt: n.comment?.content?.slice(0, 120) ?? null,
    org: n.org,
    event_title: n.event_title,
    event_starts_at: n.event_starts_at,
    ...(n.event_id !== undefined ? { event_id: n.event_id } : {}),
    ...(n.update_text !== undefined ? { update_text: n.update_text } : {}),
  }));

  const unreadActivityCount = activityRows.filter((n) => n.read_at === null).length;

  // ── Upcoming (RSVPs + dated reminders) ──────────────────────────────
  const [rsvpsRes, datedRemRes] = await Promise.all([
    supabase
      .from("rsvps")
      .select(
        "status,event:events!inner(id,title,starts_at,ends_at,location,visibility)",
      )
      .eq("user_id", user.id)
      .in("status", ["going", "maybe"])
      .gte("event.ends_at", nowIso)
      // Hidden while under way (call 14): out of Coming up, an officer's too.
      .is("event.deleted_at", null)
      .lte("event.starts_at", weekFromNowIso)
      .order("event(starts_at)", { ascending: true })
      .limit(UPCOMING_LIMIT),
    supabase
      .from("otto_reminders")
      .select("id,title,body,remind_at")
      .eq("user_id", user.id)
      .is("dismissed_at", null)
      .not("remind_at", "is", null)
      .gte("remind_at", nowIso)
      .order("remind_at", { ascending: true })
      .limit(UPCOMING_LIMIT),
  ]);

  // Both reads make up one list, so either one failing means "Coming up" is
  // incomplete — and an incomplete list is indistinguishable from a quiet week.
  if (rsvpsRes.error || datedRemRes.error) {
    console.error("[api/me/otto upcoming]", rsvpsRes.error ?? datedRemRes.error);
    failed.push("upcoming");
  }

  type RawRsvp = {
    status: "going" | "maybe";
    event: { id: string; title: string; starts_at: string; ends_at: string; location: string | null; visibility?: string | null } | null;
  };
  const upcomingEvents: UpcomingEvent[] = ((rsvpsRes.data ?? []) as unknown as RawRsvp[])
    .filter((r) => r.event)
    .map((r) => ({
      kind: "event" as const,
      id: r.event!.id,
      title: r.event!.title,
      starts_at: r.event!.starts_at,
      location: r.event!.location,
      viewer_status: r.status,
      visibility: eventVisibilityOf(r.event!.visibility),
    }));

  type RawDatedRem = { id: string; title: string; body: string | null; remind_at: string };
  const upcomingReminders: UpcomingReminder[] = ((datedRemRes.data ?? []) as RawDatedRem[]).map((r) => ({
    kind: "reminder" as const,
    id: r.id,
    title: r.title,
    body: r.body,
    remind_at: r.remind_at,
  }));

  const upcoming: UpcomingRow[] = [...upcomingEvents, ...upcomingReminders]
    .sort((a, b) => {
      const at = a.kind === "event" ? a.starts_at : a.remind_at;
      const bt = b.kind === "event" ? b.starts_at : b.remind_at;
      return at.localeCompare(bt);
    })
    .slice(0, UPCOMING_LIMIT);

  // ── Asking for you (new followers + unread DMs + undated reminders) ─
  // "Asking" surfaces things expecting a response. Vibe uses a follow
  // model (no friend-request status), so the analog of "pending
  // connections" is one-way followers viewer hasn't followed back —
  // they're saying "let's connect", and the [Follow back] button mirrors
  // the Network page action.
  //
  // This list filters on BLOCKS only — not mutes — and the two controls'
  // own copy is why. Block says you don't see each other; offering a
  // [Follow back] button for someone the viewer blocked, or who blocked them,
  // contradicts that (and the follow would be refused anyway). Mute's own
  // copy is "You won't see their posts in your feed or get notifications
  // from them. They won't know." — both halves are kept by `hiddenIds` on
  // the activity feed and the unread-DM count above. A follower row is
  // neither a post nor a notification: it's a question still waiting on a
  // yes or no, so a muted follower stays visible here. Blocks are
  // excluded in the query, before the 50-row window, so a blocked
  // follower can't push a real one out of the list.
  const blockedIds = Array.from(hiddenRes.hidden.blocked).filter((id) => id !== user.id);
  let followersInQuery = supabase
    .from("connections")
    .select("follower_id,created_at")
    .eq("following_id", user.id);
  if (blockedIds.length > 0) {
    followersInQuery = followersInQuery.notIn("follower_id", blockedIds);
  }

  const [followersInRes, viewerOutRes, undatedRemRes] = await Promise.all([
    followersInQuery.order("created_at", { ascending: false }).limit(50),
    supabase.from("connections").select("following_id").eq("follower_id", user.id),
    supabase
      .from("otto_reminders")
      .select("id,title,body,created_at")
      .eq("user_id", user.id)
      .is("dismissed_at", null)
      .is("remind_at", null)
      .order("created_at", { ascending: false })
      .limit(ASKING_LIMIT),
  ]);

  // A refused read of who the viewer already follows would make every
  // follower look new, so it fails the section rather than inventing rows.
  let askingError: unknown =
    followersInRes.error ?? viewerOutRes.error ?? undatedRemRes.error ?? null;

  const viewerFollows = new Set(
    ((viewerOutRes.data ?? []) as { following_id: string }[]).map((r) => r.following_id),
  );
  type RawFollower = { follower_id: string; created_at: string };
  const newFollowerEdges = ((followersInRes.data ?? []) as RawFollower[]).filter(
    (r) => !viewerFollows.has(r.follower_id),
  );
  const followerIds = newFollowerEdges.map((r) => r.follower_id);
  const followerCreatedAt = new Map<string, string>(
    newFollowerEdges.map((r) => [r.follower_id, r.created_at] as const),
  );

  let followers: AskingFollower[] = [];
  if (followerIds.length > 0) {
    const profilesRes = await supabase
      .from("users")
      .select("id,name,handle,avatar_url")
      .in("id", followerIds);
    if (profilesRes.error) askingError = profilesRes.error;
    type ProfileRow = {
      id: string;
      name: string | null;
      handle: string | null;
      avatar_url: string | null;
    };
    followers = ((profilesRes.data ?? []) as ProfileRow[]).map((p) => ({
      kind: "follower" as const,
      user_id: p.id,
      name: p.name,
      handle: p.handle,
      avatar_url: p.avatar_url,
      created_at: followerCreatedAt.get(p.id) ?? "",
    }));
    followers.sort((a, b) => b.created_at.localeCompare(a.created_at));
    followers = followers.slice(0, 6);
  }

  // Unread DM count: channels where this user is a member, type='dm',
  // accepted, not hidden, and the latest message is newer than last_read_at
  // (or last_read_at is null). The threads route does this in detail; here
  // we just need the count. Defensive try/catch — channels schema lag won't
  // 500 the page. Either read failing names "dms" in `failed` rather than
  // leaving the count at 0: an unread DM the student can't see is worse than
  // a section that admits it didn't load.
  let unreadDmCount = 0;
  try {
    const { data: dmMemberships, error: membersErr } = await supabase
      .from("channel_members")
      .select("channel_id,last_read_at,accepted_at,hidden_at,channels!inner(id,type)")
      .eq("user_id", user.id)
      .eq("channels.type", "dm");
    if (membersErr) throw membersErr;
    type DmRow = {
      channel_id: string;
      last_read_at: string | null;
      accepted_at: string | null;
      hidden_at: string | null;
    };
    const dms = ((dmMemberships ?? []) as unknown as DmRow[]).filter(
      (r) => r.accepted_at !== null && r.hidden_at === null,
    );
    if (dms.length > 0) {
      const channelIds = dms.map((r) => r.channel_id);
      // The newest 3 rows of EACH dm through `chat_latest_per_channel`
      // (S71 amendment 2): a busy dm can no longer push a quiet dm's newest
      // message out and drop it from the count. A database without migration
      // C reads today's window of `channelIds.length * 3` rows shared by all.
      // A message its sender deleted (the "Message deleted" note) is nothing
      // to read: the newest row that is not a note decides (Oct 20, 2026; a
      // database without `deleted_at` reads the same rows without it).
      const select = "channel_id,user_id,created_at";
      const { data: lastMsgs, error: msgsErr } = await readLatestPerRoomWithDeleted(
        supabase,
        { ids: channelIds, per: 3, topLevelOnly: false, liveOnly: false, select, tag: "api/me/otto unread-dms chat_latest_per_channel" },
        (columns) =>
          supabase
            .from("messages")
            .select(columns)
            .in("channel_id", channelIds)
            .order("created_at", { ascending: false })
            .limit(channelIds.length * 3),
      );
      if (msgsErr) throw msgsErr;
      type MsgRow = { channel_id: string; user_id: string; created_at: string; deleted_at?: string | null };
      const latestByChannel = newestLivePerRoom((lastMsgs ?? []) as MsgRow[]);
      for (const r of dms) {
        const last = latestByChannel.get(r.channel_id);
        if (!last) continue;
        if (last.user_id === user.id) continue;
        // A blocked or muted sender doesn't raise the unread count: the
        // hero chip and the "N unread DMs" row keep Mute's promise too.
        if (hidden.has(last.user_id)) continue;
        if (!r.last_read_at || new Date(last.created_at) > new Date(r.last_read_at)) {
          unreadDmCount += 1;
        }
      }
    }
  } catch (e) {
    console.error("[api/me/otto unread-dms]", e);
    failed.push("dms");
  }

  type RawUndatedRem = { id: string; title: string; body: string | null; created_at: string };
  const undatedReminders: AskingReminder[] = ((undatedRemRes.data ?? []) as RawUndatedRem[]).map((r) => ({
    kind: "reminder" as const,
    id: r.id,
    title: r.title,
    body: r.body,
    created_at: r.created_at,
  }));

  if (askingError) {
    console.error("[api/me/otto asking]", askingError);
    failed.push("asking");
  }

  const asking: AskingRow[] = [
    ...(unreadDmCount > 0 ? [{ kind: "unread_dms" as const, count: unreadDmCount }] : []),
    ...followers,
    ...undatedReminders,
  ].slice(0, ASKING_LIMIT);

  // ── Counts ──────────────────────────────────────────────────────────
  const counts = {
    nudges: unreadActivityCount,
    reminders: upcomingReminders.length + undatedReminders.length,
    unread: unreadDmCount,
  };

  // ── The desk (Wave 2A) ──────────────────────────────────────────────
  let desk: DeskModel | undefined;
  if (ottoDeskOn()) {
    const deskRes = await loadDesk({
      supabase,
      service: createSupabaseServiceClient(),
      userId: user.id,
      blocked: hiddenRes.hidden.blocked,
      clubParam: clubParamOf(req),
      now: new Date(),
      route: {
        notifications: activity.map((n) => ({
          id: n.id,
          type: n.type,
          createdAt: n.created_at,
          actorName: n.actor?.name ?? n.actor?.handle ?? null,
          // Read on the person's own client and already past the block/mute
          // filter, so a handle here is someone they may see: their name
          // links to the profile (polish 1, Nov 11).
          actorHandle: n.actor?.handle ?? null,
          orgName: n.org?.name ?? null,
          orgHandle: n.org?.handle ?? null,
          postId: n.post_id,
          eventTitle: n.event_title,
          eventStartsAt: n.event_starts_at,
          eventId: n.event_id ?? null,
          updateText: n.update_text ?? null,
        })),
        followers: followers.map((f) => ({ id: f.user_id, name: f.name, handle: f.handle, followedAt: f.created_at })),
        unreadDms: failed.includes("dms") ? null : unreadDmCount,
        reminders: [
          ...upcomingReminders.map((r) => ({ id: r.id, title: r.title, remindAt: r.remind_at })),
          ...undatedReminders.map((r) => ({ id: r.id, title: r.title, remindAt: null, createdAt: r.created_at })),
        ],
        // So the sky never says "all clear" over a pile that didn't load.
        missing: [...failed],
      },
    });
    if (deskRes.ok) desk = deskRes.desk;
    else failed.push("desk");
  }

  const payload: OttoPayload = {
    ok: true,
    activity,
    upcoming,
    asking,
    settings,
    counts,
    failed,
    ...(desk ? { desk } : {}),
  };

  return NextResponse.json(payload);
}
