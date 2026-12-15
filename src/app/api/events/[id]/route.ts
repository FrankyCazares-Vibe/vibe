import { NextResponse } from "next/server";

import { checkRemovedPicture } from "@/app/api/admin/images/_lib/removed-picture-store";
import { REMOVED_PICTURE_MESSAGE } from "@/app/api/admin/images/_lib/removed-picture";
import {
  loadEventCardMessages,
  refreshEventCardTexts,
  rewriteEventCardTexts,
} from "@/lib/chat/cards/refresh-event-cards";
import { recordClubLog } from "@/lib/club-log/record";
import { eventIsClosed, eventAdmissionOf } from "@/lib/events/admission";
import { cancelSendsNotices } from "@/lib/events/cancel-notice";
import { deleteModeFor } from "@/lib/events/delete-mode";
import { notifyApproved } from "@/lib/events/event-requests";
import {
  checkInvitedClubs,
  invitedOrgIdsOf,
  loadInvitedClubs,
  writeInvitedClubs,
} from "@/lib/events/invited-clubs";
import { loadPartState } from "@/lib/events/part-state";
import { REQUEST_COPY } from "@/lib/events/request-copy";
import { isEventCoverKey } from "@/lib/events/event-cover-url";
import { lessHidden, loadHiddenTallies } from "@/lib/events/visible-counts";
import { CHECKIN_OPENS_BEFORE_MS, parseCheckinStateRows } from "@/lib/events/event-checkin";
import {
  EVENT_ROW_COLUMNS,
  toCount,
  toEventListItem,
  type EventListRow,
  type EventOrgCard,
} from "@/lib/events/event-item";
import { collectCancelRecipients, sendCancelNotices } from "@/lib/events/notify-cancel";
import { sendEventChangeNotices } from "@/lib/events/notify-change";
import {
  checkEventFields,
  readEventFields,
  storedCoverKey,
} from "@/lib/events/validate";
import {
  contentBlockedResponse,
  requireCanPublish,
  requireNotRestricted,
} from "@/lib/moderation/access";
import { loadOrgRole } from "@/lib/orgs/following";
import { isUuid } from "@/lib/pgrest";
import { deleteEventCoverKey, isR2Configured } from "@/lib/r2";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  createSupabaseServiceClient,
  isSupabaseServiceConfigured,
} from "@/lib/supabase/service";

/**
 * One club event: DELETE (the "Cancel event" AND "Delete event" buttons) and
 * PATCH ("Edit event"). S68 officer tools, contract C2 in
 * handoffs/wave-plan-s68/officer-tools.md.
 *
 * WHO. A CURRENT owner / admin of the event's club who isn't suspended or
 * banned (mods moderate chat, not content; the creator gets nothing for
 * having made it, security wave A call 8). The database says the same for
 * DELETE (events_delete_manager); UPDATE is revoked from every client, so
 * PATCH writes with the service role after these checks. An org-less
 * (legacy) event and a missing one answer 404: neither is in any list an
 * officer can press a button on. A club moderators hid is frozen evidence
 * (wave B call 1): its officers get 403 org_hidden, anyone else 404.
 *
 * ERRORS speak the events routes' shape, `{ ok: false, error: <sentence>,
 * code: <code> }` (what describeFailure reads), plus `message` (the same
 * sentence) for callers written to C2's wording. The shared gates
 * (requireNotRestricted, requireCanPublish, contentBlockedResponse,
 * tooManyRequests) answer in their own standard shapes.
 */

type RouteContext = { params: Promise<{ id: string }> };

function fail(status: number, code: string, error: string) {
  return NextResponse.json({ ok: false, error, code, message: error }, { status });
}

const GONE = "That event is no longer available.";
const NOT_OFFICER = "Only the club's owner and admins can change its events.";
const FAILED = "Request failed";

/** Ids per `in (...)` filter, as the chat reads do: the request line stays short. */
const IDS_PER_REQUEST = 100;
/** RSVPs read per page (PostgREST's max rows), and a runaway guard far above any club's list. */
const RSVP_PAGE = 1000;
const RSVP_MAX = 20_000;

/** The event as both handlers read it (service role: `org_id` must be trusted). */
type EventRecord = Omit<EventListRow, "creator">;
type OrgRecord = EventOrgCard & { hidden_at: string | null };

type Access =
  | { ok: true; event: EventRecord & { org_id: string }; org: OrgRecord }
  | { ok: false; response: NextResponse };

/**
 * The event, its club, and whether the caller is a current owner / admin of
 * it. Restriction is checked by the caller (DELETE and PATCH use different
 * gates). SERVICE role throughout: `orgs_select` hides a private club and
 * `org_members` hides its roster from non-members.
 */
async function loadForOfficer(id: string, userId: string, logTag: string): Promise<Access> {
  const failed = (): Access => ({ ok: false, response: fail(500, "request_failed", FAILED) });
  if (!isSupabaseServiceConfigured()) {
    console.error(`${logTag} service role not configured`);
    return failed();
  }
  const service = createSupabaseServiceClient();
  const { data: event, error } = await service
    .from("events")
    .select(EVENT_ROW_COLUMNS)
    .eq("id", id)
    .maybeSingle();
  if (error) {
    console.error(`${logTag} read`, error);
    return failed();
  }
  // A hidden event (Dec 11, 2026, call 14: deleted after it ended or after
  // people checked in) is never edited, hidden twice or given a cover.
  if (!event || !event.org_id || event.deleted_at) return { ok: false, response: fail(404, "not_found", GONE) };
  const orgId: string = event.org_id;

  const [orgRes, roleRes] = await Promise.all([
    service
      .from("orgs")
      .select("id,handle,name,logo_url,verified,hidden_at")
      .eq("id", orgId)
      .maybeSingle(),
    loadOrgRole(service, orgId, userId),
  ]);
  if (orgRes.error || !roleRes.ok) {
    if (orgRes.error) console.error(`${logTag} org`, orgRes.error);
    return failed();
  }
  const org = orgRes.data as OrgRecord | null;
  if (!org) return { ok: false, response: fail(404, "not_found", GONE) };
  const isOfficer = roleRes.role === "owner" || roleRes.role === "admin";
  if (org.hidden_at) {
    // Frozen (wave B call 1). Its officers still see the event (members can)
    // and the Cancel button, so they hear why instead of a "gone" that would
    // drop the card until the next refresh. Anyone else: not found.
    return {
      ok: false,
      response: isOfficer
        ? fail(403, "org_hidden", "You can't change this club's events right now.")
        : fail(404, "not_found", GONE),
    };
  }
  if (!isOfficer) {
    return { ok: false, response: fail(403, "org_role_required", NOT_OFFICER) };
  }
  return { ok: true, event: { ...(event as EventRecord), org_id: orgId }, org };
}

/**
 * DELETE /api/events/[id] -> { ok: true, notified: <n>, hidden?: true }
 *
 * WHO CAME OUTLASTS A DELETE (Dec 11, 2026; call 14, design 2.8,
 * delete-mode.ts): an event that has ENDED, or one under way that somebody
 * checked in at, is hidden instead of deleted (`hideEvent`: its RSVPs and
 * check-ins stay for who came this term; its chat, requests to go and cover
 * go; the Club log line is written here). An under-way one still tells its
 * people it was cancelled. Everything else (upcoming, or under way with no
 * check-in) is cancelled exactly as below. The database agrees:
 * events_delete_manager no longer lets a direct delete erase an ended,
 * checked-in or hidden event, and a 0-row delete is re-read (it may have
 * ended or got a check-in since) before it answers 404.
 *
 * Cancel and Delete are this one call ("Cancel = gone": there is no cancelled
 * state). If the event hasn't ended, everyone who RSVP'd going or maybe
 * (not the officer) gets an `event_cancelled` notice from the club; an ended
 * event goes quietly.
 *
 * ORDER: collect the RSVP'd ids (rsvps cascade with the event, so this is
 * the last moment anyone can know them; a failed read stops here, nothing
 * deleted) -> load the event's chat cards (only when notices go out: the FK
 * `messages.card_event_id` nulls itself with the event, so this is the last
 * moment anyone can find them; S71 F03) -> delete with the caller's OWN
 * client, so events_delete_manager stays the boundary, and require exactly
 * one row (an RLS refusal is a silent 0) -> rewrite the cards' stored text
 * to "Event cancelled: <title>" -> insert the notices with the service role
 * and kick the push drain. A failed send never undoes the delete: it is
 * logged and the answer is { ok: true, notified: 0, notify_failed: true }.
 * A failed card read or rewrite is logged by the helper and changes nothing:
 * not the answer, not the notices. An event that had ended deletes quietly
 * and its cards keep their history text. Then (Oct 23, 2026) its cover
 * photo's file comes off storage unless something still needs it
 * (`dropOldCover`: an open report on the event keeps it), before the
 * notices; awaited, never throws, never changes the answer.
 *
 * Errors: 401 unauthorized · 429 (tooManyRequests) · 404 not_found (also a
 * hidden event) · 403 org_role_required / org_hidden · 403
 * account_restricted / terms_required (requireNotRestricted) · 500
 * request_failed.
 * Rate limited: 30 per 10 minutes per officer, like post deletes.
 */
export async function DELETE(_req: Request, ctx: RouteContext) {
  const { id } = await ctx.params;
  if (!id || !isUuid(id)) return fail(404, "not_found", GONE);

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error: authErr,
  } = await supabase.auth.getUser();
  if (authErr || !user) return fail(401, "unauthorized", "Unauthorized");

  const rl = await rateLimit(`event-delete:${user.id}`, { limit: 30, windowSec: 600 });
  if (!rl.allowed) return tooManyRequests(rl);

  const access = await loadForOfficer(id, user.id, "[events/:id DELETE]");
  if (!access.ok) return access.response;
  // After the role step, like post deletes: a stranger hears 403 / 404 only.
  const gate = await requireNotRestricted(user.id);
  if (gate) return gate;

  const { event } = access;
  const service = createSupabaseServiceClient();
  // One clock for the whole request: "has it ended?" is asked once.
  const nowMs = Date.now();
  const notify = cancelSendsNotices(event.ends_at, nowMs);

  // Call 14 (Dec 11, 2026): did anyone check in? Asked only once check-in
  // could have opened (an hour before the start) and before the end (an
  // ended event is hidden whatever the answer). A failed read stops here.
  let checkedIn = 0;
  if (notify && nowMs >= Date.parse(event.starts_at) - CHECKIN_OPENS_BEFORE_MS) {
    const counted = await countCheckins(supabase, event.id);
    if (counted === null) return fail(500, "request_failed", FAILED);
    checkedIn = counted;
  }
  const mode = deleteModeFor({ startsAt: event.starts_at, endsAt: event.ends_at, checkedIn, nowMs });

  let recipientIds: string[] = [];
  if (notify) {
    // A members-only or invited event's notice names it, so only the people
    // who may still see it hear (Oct 22 and Dec 11, 2026): the club's
    // current members, plus the invited clubs' for an invited event.
    const invitedOrgIds = event.visibility === "invited" ? await invitedOrgIdsOf(service, event.id) : [];
    if (!invitedOrgIds) return fail(500, "request_failed", FAILED);
    const collected = await collectCancelRecipients(service, event.id, user.id, {
      membersOf: eventIsClosed(event.visibility) ? event.org_id : null,
      ...(event.visibility === "invited" ? { invitedOrgIds } : {}),
    });
    if (!collected.ok) return fail(500, "request_failed", FAILED);
    recipientIds = collected.ids;
  }

  // The event's chat cards, BEFORE the delete: the FK nulls their
  // `card_event_id` afterwards (S71 F03). Null = the read failed (logged by
  // the helper); the delete goes on and the cards keep their old text.
  const cards = notify ? await loadEventCardMessages(service, event.id) : null;

  if (mode !== "cancel") {
    return hideEvent(service, event, user.id, { nowMs, notify, recipientIds, cards });
  }

  const { data: gone, error: delErr } = await supabase
    .from("events")
    .delete()
    .eq("id", event.id)
    .select("id");
  if (delErr) {
    console.error("[events/:id DELETE]", delErr);
    return fail(500, "request_failed", FAILED);
  }
  if (!gone || gone.length !== 1) {
    // events_delete_manager refuses an event that ended, has a check-in or
    // is hidden (Dec 11, 2026). If it got a check-in since the read above,
    // it is hidden instead (an end that passed meanwhile hides quietly);
    // anything else is gone.
    const laterMs = Date.now();
    if (!(Date.parse(event.ends_at) > laterMs)) {
      return hideEvent(service, event, user.id, { nowMs: laterMs, notify: false, recipientIds: [], cards: null });
    }
    const again = await countCheckins(supabase, event.id);
    if (again !== null && again > 0) {
      return hideEvent(service, event, user.id, { nowMs: laterMs, notify, recipientIds, cards });
    }
    return fail(404, "not_found", GONE);
  }

  // Club log (Dec 7): "cancelled an event" is written by the database itself
  // (trigger club_log_event_deleted, with the title as a snapshot), so a
  // delete made straight through the API is listed too. This route writes no
  // line for a cancel (a hide writes its own: no row is deleted there).
  return afterGone(service, event, user.id, { notify, recipientIds, cards, hidden: false });
}

type Cards = Awaited<ReturnType<typeof loadEventCardMessages>>;
type GoneEvent = EventRecord & { org_id: string };

/**
 * How many checked in at the event; null when the read failed. On the
 * officer's own client: the service role has no grant on event_checkins
 * (20261019120000), so until Dec 14, 2026 this read always failed and nobody
 * could cancel an event from an hour before its start to its end. The
 * table's policy shows whoever manages the event every row.
 */
async function countCheckins(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  eventId: string,
): Promise<number | null> {
  const { count, error } = await supabase
    .from("event_checkins")
    .select("event_id", { count: "exact", head: true })
    .eq("event_id", eventId);
  if (error) {
    console.error("[events/:id DELETE checkins]", { eventId, code: error.code });
    return null;
  }
  return toCount(count);
}

/**
 * Call 14 (Dec 11, 2026; design 2.8): an event that ended, or one under way
 * that people checked in at, is HIDDEN, not deleted: `deleted_at` set and
 * the cover key cleared (service role, only while it isn't hidden yet; no
 * row = 404). Its RSVPs and check-ins stay, so who came this term still
 * shows it to the club's officers. Its event chat goes (the channel, and
 * its messages with it), its requests to go go, its updates go (and their
 * notices and queued pushes with them, by cascade: Dec 14, 2026, a cancelled
 * event's words don't outlive it), its cover file goes unless
 * something still needs it, and the Club log line is written here (the
 * database's line fires only on a real delete): "deleted a past event" when
 * it had ended, "cancelled an event" when it was under way, whose people
 * then hear it was cancelled, as before. Steps after the hide only log.
 */
async function hideEvent(
  service: ReturnType<typeof createSupabaseServiceClient>,
  event: GoneEvent,
  actorId: string,
  opts: { nowMs: number; notify: boolean; recipientIds: string[]; cards: Cards | null },
): Promise<NextResponse> {
  const tag = "[events/:id DELETE hide]";
  const { data: hidden, error } = await service
    .from("events")
    .update({ deleted_at: new Date(opts.nowMs).toISOString(), cover_key: null })
    .eq("id", event.id)
    .is("deleted_at", null)
    .select("id");
  if (error) {
    console.error(tag, { eventId: event.id, code: error.code });
    return fail(500, "request_failed", FAILED);
  }
  if (!hidden || hidden.length !== 1) return fail(404, "not_found", GONE);

  const [chat, asks, updates] = await Promise.all([
    service.from("channels").delete().eq("event_id", event.id),
    service.from("event_requests").delete().eq("event_id", event.id),
    service.from("event_updates").delete().eq("event_id", event.id),
  ]);
  if (chat.error) console.error(tag, "chat", { eventId: event.id, code: chat.error.code });
  if (asks.error) console.error(tag, "requests", { eventId: event.id, code: asks.error.code });
  if (updates.error) console.error(tag, "updates", { eventId: event.id, code: updates.error.code });

  const ended = !(Date.parse(event.ends_at) > opts.nowMs);
  await recordClubLog(service, {
    orgId: event.org_id,
    actorId,
    kind: "event_cancelled",
    subjectId: event.id,
    detail: { title: event.title, ...(ended ? { ended: true } : {}) },
  });
  return afterGone(service, event, actorId, { ...opts, hidden: true });
}

/**
 * After a cancel or a hide: the cards say "Event cancelled" (only when
 * notices go out), the cover file goes unless something still needs it,
 * then the notices. Answers `{ ok, notified, hidden?, notify_failed? }`.
 */
async function afterGone(
  service: ReturnType<typeof createSupabaseServiceClient>,
  event: GoneEvent,
  actorId: string,
  opts: { notify: boolean; recipientIds: string[]; cards: Cards | null; hidden: boolean },
): Promise<NextResponse> {
  const { cards, recipientIds } = opts;
  const extra = opts.hidden ? { hidden: true as const } : {};
  // Only after the confirmed delete or hide: the old screens say "Event
  // cancelled", not the old day and time. The result is only logged.
  if (opts.notify && cards && cards.ids.length > 0) {
    const rewritten = await rewriteEventCardTexts(service, cards, { kind: "cancel", title: event.title });
    if (!rewritten.ok) {
      console.error("[events/:id DELETE cards] some event cards kept their old text", {
        eventId: event.id,
        cards: cards.ids.length,
        updated: rewritten.updated,
      });
    }
  }

  // The event is gone (or hidden), so its cover goes too, unless something still needs it.
  const cover = storedCoverKey(event.cover_key);
  if (cover) await dropOldCover(service, event, cover);

  if (!opts.notify || recipientIds.length === 0) {
    return NextResponse.json({ ok: true, notified: 0, ...extra });
  }
  const sent = await sendCancelNotices(service, { event, recipientIds, actorId });
  if (sent.failed) {
    // The event is gone either way. `notified` is what really went out
    // (0 unless a very large list was split and only part of it failed).
    console.error("[events/:id DELETE notify] notices not sent", {
      eventId: event.id,
      recipients: recipientIds.length,
      notified: sent.notified,
    });
    return NextResponse.json({ ok: true, notified: sent.notified, ...extra, notify_failed: true });
  }
  return NextResponse.json({ ok: true, notified: sent.notified, ...extra });
}

/**
 * The RSVP holders of one event (service role, paged), user id -> status.
 * Null when a read failed.
 */
async function readRsvpHolders(
  service: ReturnType<typeof createSupabaseServiceClient>,
  eventId: string,
  tag: string,
): Promise<Map<string, unknown> | null> {
  const out = new Map<string, unknown>();
  for (let from = 0; from < RSVP_MAX; from += RSVP_PAGE) {
    const { data, error } = await service
      .from("rsvps")
      .select("user_id,status")
      .eq("event_id", eventId)
      .order("user_id", { ascending: true })
      .range(from, from + RSVP_PAGE - 1);
    if (error) {
      console.error(tag, "read", { eventId, code: error.code });
      return null;
    }
    const page = (data ?? []) as { user_id?: unknown; status?: unknown }[];
    for (const row of page) if (typeof row.user_id === "string") out.set(row.user_id, row.status);
    if (page.length < RSVP_PAGE) break;
  }
  return out;
}

/**
 * An edit that narrowed who can see the event (Everyone to Members only or
 * to invited clubs, invited to Members only, or an invite list that shrank;
 * Oct 22 and Dec 11, 2026): the RSVPs and requests to go of people who are
 * now outside come off, so its Going count and its officers' lists hold only
 * people who may still go. The database decides who is outside
 * (`event_prune_audience`, service role only, the same rule as
 * event_part_state), after the save: from that moment the RSVP policies
 * refuse those people anyway. Check-ins already made stay: they are a record
 * of who was at the door.
 *
 * `droppedRsvpIds`: who was going or interested before and holds no RSVP
 * after (they get the change notice, Dec 9, 2026). Read around the call,
 * because the function only answers a count.
 *
 * NEVER THROWS: a failed read or call is logged (codes and the event id,
 * never a person) and `ok: false`; the edit stays saved, and event_visible
 * already keeps the event from those people whatever happens here.
 */
async function pruneAudience(
  service: ReturnType<typeof createSupabaseServiceClient>,
  eventId: string,
): Promise<{ ok: boolean; dropped: number; droppedRsvpIds: string[] }> {
  const tag = "[events/:id PATCH members-only rsvps]";
  try {
    const before = await readRsvpHolders(service, eventId, tag);
    if (!before) return { ok: false, dropped: 0, droppedRsvpIds: [] };
    const { data, error } = await service.rpc("event_prune_audience", { p_event_id: eventId, p_user: null });
    if (error) {
      console.error(tag, "prune", { eventId, code: error.code });
      return { ok: false, dropped: 0, droppedRsvpIds: [] };
    }
    const dropped = toCount(data);
    if (dropped === 0 || before.size === 0) return { ok: true, dropped, droppedRsvpIds: [] };
    const after = await readRsvpHolders(service, eventId, tag);
    if (!after) return { ok: false, dropped, droppedRsvpIds: [] };
    const droppedRsvpIds = [...before]
      .filter(([id, status]) => (status === "going" || status === "maybe") && !after.has(id))
      .map(([id]) => id);
    return { ok: true, dropped, droppedRsvpIds };
  } catch (err) {
    console.error(tag, { eventId, error: err instanceof Error ? err.message : "unknown" });
    return { ok: false, dropped: 0, droppedRsvpIds: [] };
  }
}

/**
 * Does this event still hold requests to go that wait for an answer? A
 * head count only. A failed read is logged (event id and code) and answers
 * false: the next save looks again.
 */
async function hasWaitingRequests(
  service: ReturnType<typeof createSupabaseServiceClient>,
  eventId: string,
): Promise<boolean> {
  try {
    const { count, error } = await service
      .from("event_requests")
      .select("user_id", { count: "exact", head: true })
      .eq("event_id", eventId)
      .eq("status", "pending");
    if (error) {
      console.error("[events/:id PATCH waiting requests]", { eventId, code: error.code });
      return false;
    }
    return (count ?? 0) > 0;
  } catch (err) {
    console.error("[events/:id PATCH waiting requests]", { eventId, error: err instanceof Error ? err.message : "unknown" });
    return false;
  }
}

/**
 * By request turned off (Dec 11, 2026; design 2.3, critique 5), AFTER the
 * save, in this order: read who is waiting; keep only those the database
 * now lets go (`event_part_state` "ok", service role: someone a narrowing
 * in the same edit put outside, or kept out, is not kept); give each kept
 * asker Going; delete every request row of the event (a declined person may
 * now RSVP like anyone: it is open); the caller prunes, and tells the kept
 * askers LAST ("You're in"), so nobody hears it and is then taken off.
 * Returns the kept askers. NEVER THROWS; failures are logged with the event
 * id and codes only.
 */
async function openWaitingRequests(
  service: ReturnType<typeof createSupabaseServiceClient>,
  eventId: string,
): Promise<string[]> {
  const tag = "[events/:id PATCH request->open]";
  try {
    const { data, error } = await service
      .from("event_requests")
      .select("user_id")
      .eq("event_id", eventId)
      .eq("status", "pending")
      .limit(RSVP_PAGE);
    if (error) {
      console.error(tag, "read", { eventId, code: error.code });
      return [];
    }
    const waiting = ((data ?? []) as { user_id?: unknown }[])
      .map((r) => r.user_id)
      .filter((id): id is string => typeof id === "string");
    const kept: string[] = [];
    for (const userId of waiting) {
      if ((await loadPartState(service, eventId, userId)) === "ok") kept.push(userId);
    }
    for (let i = 0; i < kept.length; i += IDS_PER_REQUEST) {
      const rows = kept.slice(i, i + IDS_PER_REQUEST).map((user_id) => ({ event_id: eventId, user_id, status: "going" }));
      const { error: upErr } = await service.from("rsvps").upsert(rows, { onConflict: "event_id,user_id" });
      if (upErr) {
        console.error(tag, "going", { eventId, code: upErr.code });
        return [];
      }
    }
    const { error: delErr } = await service.from("event_requests").delete().eq("event_id", eventId);
    if (delErr) console.error(tag, "requests", { eventId, code: delErr.code });
    return kept;
  } catch (err) {
    console.error(tag, { eventId, error: err instanceof Error ? err.message : "unknown" });
    return [];
  }
}

/**
 * An event's old cover photo, once nothing shows it (Oct 23, 2026; club
 * view wave 3, event covers, batch B1: handoffs/2026-10-23-club-view-wave-3/
 * COVERS-PLAN.md): after an edit replaced or removed it, or after the event
 * was cancelled, the file comes off storage, so a picture an officer took
 * down is really gone. It STAYS when:
 *  - an open report is about this event (it is evidence; the report's
 *    snapshot names it, and the admin queue must still be able to show it);
 *  - moderators took this picture down from the club (an image_remove row
 *    names it: a takedown keeps the file as the record, call 4);
 *  - another event still shows it, a post of the club uses it as its
 *    media, or the club uses it as its logo or banner (every upload is a
 *    fresh key, so only a crafted request shares one, but this delete must
 *    not break or erase it);
 *  - it isn't a cover of this event's own club (`isEventCoverKey`), which
 *    the database's events_check_cover_key already makes impossible.
 * Any read that fails keeps the file: a stale picture costs a few
 * kilobytes, a deleted one can't come back. `deleteEventCoverKey` refuses
 * any key outside `orgs/<uuid>/events/` on its own.
 *
 * SERVICE ROLE (reports, moderation_actions and other clubs' events have no
 * client read). NEVER THROWS, and is awaited; a failure is logged with the
 * event id only, never the key, and the edit or the cancel stands whatever
 * happens here.
 */
async function dropOldCover(
  service: ReturnType<typeof createSupabaseServiceClient>,
  event: { id: string; org_id: string },
  key: string,
): Promise<"deleted" | "kept" | "skipped" | "failed"> {
  const tag = "[events/:id cover cleanup]";
  try {
    if (!isEventCoverKey(key, event.org_id)) return "kept";
    if (!isR2Configured()) return "skipped";
    const [reports, removed, events, posts, thumbs, club] = await Promise.all([
      service
        .from("reports")
        .select("id")
        .eq("target_type", "event")
        .eq("target_id", event.id)
        .eq("status", "open")
        .limit(1),
      checkRemovedPicture(service, "org", event.org_id, [key]),
      service.from("events").select("id").eq("cover_key", key).limit(1),
      service.from("posts").select("id").eq("org_id", event.org_id).eq("media_url", key).limit(1),
      service.from("posts").select("id").eq("org_id", event.org_id).eq("media_thumbnail_url", key).limit(1),
      // The club PATCH takes any key in the club's folder as its logo or banner.
      service.from("orgs").select("logo_url,banner_url").eq("id", event.org_id).maybeSingle(),
    ]);
    const reads = [reports, events, posts, thumbs];
    if (removed === "error" || club.error || reads.some((r) => r.error)) {
      console.error(tag, "a read failed; the file stays", { eventId: event.id });
      return "kept";
    }
    const pictures = (club.data ?? {}) as { logo_url?: unknown; banner_url?: unknown };
    const clubShowsIt = pictures.logo_url === key || pictures.banner_url === key;
    // Still needed (see above): kept, and nothing to log.
    if (removed === "removed" || clubShowsIt || reads.some((r) => (r.data ?? []).length > 0)) return "kept";
    await deleteEventCoverKey(key);
    return "deleted";
  } catch (err) {
    console.error(tag, { eventId: event.id, error: err instanceof Error ? err.message : "unknown" });
    return "failed";
  }
}

/**
 * The edited event as one GET /api/events item: counts from the same
 * `event_rsvp_counts` RPC (numbers only), the caller's own RSVP, the club
 * card. The caller was just checked as a current owner / admin, so
 * viewer_can_manage is true. A failed count read answers null (the edit is
 * saved; the client refetches) rather than "0 going", which would be wrong.
 * Event check-in's fields come from `event_checkin_state` in the same round
 * trip; a failure there only leaves them "nothing known" (the edit is saved,
 * and no check-in shown is honest). D1 (Dec 12, 2026): accounts restricted
 * now come off Going and Interested here (visible-counts.ts), as on the
 * list; the database already leaves them out of the check-in number.
 */
async function itemFor(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  service: ReturnType<typeof createSupabaseServiceClient>,
  row: EventRecord,
  org: OrgRecord,
  viewerId: string,
) {
  // Dec 11, 2026: the officer's own row also carries how many wait (By
  // request) and which clubs it invites; both reads only when they apply,
  // and a failure there leaves 0 / [] (logged by the helpers).
  const [pending, invited] = await Promise.all([
    eventAdmissionOf(row.admission) === "request"
      ? service
          .from("event_requests")
          .select("event_id", { count: "exact", head: true })
          .eq("event_id", row.id)
          .eq("status", "pending")
      : null,
    row.visibility === "invited" ? loadInvitedClubs(service, [row.id]) : null,
  ]);
  if (pending?.error) console.error("[events/:id PATCH pending requests]", { code: pending.error.code });
  const [countsRes, mine, checkinRes, hidden] = await Promise.all([
    supabase.rpc("event_rsvp_counts", { p_event_ids: [row.id] }),
    supabase
      .from("rsvps")
      .select("status")
      .eq("event_id", row.id)
      .eq("user_id", viewerId)
      .maybeSingle(),
    supabase.rpc("event_checkin_state", { p_event_ids: [row.id] }),
    loadHiddenTallies(service, [row.id]),
  ]);
  if (countsRes.error) {
    console.error("[events/:id PATCH rsvp counts]", countsRes.error);
    return null;
  }
  if (checkinRes.error) {
    // The code only: the message can carry ids.
    console.error("[events/:id PATCH checkin state]", { code: checkinRes.error.code });
  }
  // undefined, never null, on a failure: toEventListItem reads it as "nothing known".
  const off = hidden.get(row.id);
  const checkin = checkinRes.error ? undefined : parseCheckinStateRows(checkinRes.data).get(row.id);
  const counts = (Array.isArray(countsRes.data) ? countsRes.data : []).find(
    (r) => (r as { event_id?: unknown }).event_id === row.id,
  ) as { going_count?: unknown; maybe_count?: unknown } | undefined;
  const status = (mine.data as { status?: unknown } | null)?.status;
  return toEventListItem(
    { ...row, creator: null },
    {
      viewerId,
      viewerIsOfficer: true,
      org: { id: org.id, handle: org.handle, name: org.name, logo_url: org.logo_url, verified: org.verified },
      goingCount: lessHidden(toCount(counts?.going_count), off?.going),
      interestedCount: lessHidden(toCount(counts?.maybe_count), off?.maybe),
      viewerStatus: status === "going" || status === "maybe" ? status : null,
      checkin,
      isHostMember: true,
      pendingRequests: pending && !pending.error ? toCount(pending.count) : 0,
      // A failed list read is null ("list unknown"), never an empty list.
      invitedClubs: invited === null ? (row.visibility === "invited" ? null : []) : (invited.get(row.id) ?? []),
    },
  );
}

/**
 * PATCH /api/events/[id] -> { ok: true, event: <one GET /api/events item> }
 *
 * Edits title, description, location, starts_at, ends_at, visibility,
 * icon and cover_key (POST's names; visibility "everyone" | "members", Oct
 * 22, 2026; icon one of event-icons.ts's twelve keys, or null to take it
 * off, Oct 23, 2026; cover_key a key upload-url signed for this club's
 * events, or null to take the cover off, Oct 23, 2026); a field left out
 * keeps its stored value. Only while the event hasn't ended.
 * Validation is POST's own (src/lib/events/validate.ts), checking only what
 * changed: an unchanged title isn't re-run through a word list that grew
 * since, and an event already under way keeps its past start (a moved start
 * can't be in the past, and the end must stay in the future). `org_id` may
 * be sent only unchanged. Written with the SERVICE role after every check
 * (UPDATE on events is revoked from clients); the write also requires the
 * event to be the same club's and not ended, so a delete or the end landing
 * in between answers 404, never a stale edit. A new day, time or place, or
 * the switch to Members only taking someone's RSVP off, sends the change
 * notice (Dec 9, 2026: sendEventChangeNotices, notify-change.ts). `event` is null only if the edit saved but couldn't be read back.
 * When the title or the start changed, the stored text of the event's chat
 * cards follows (S71 F03: `refreshEventCardTexts`, awaited, its result only
 * logged; a failure there never changes this answer). The refresh is bounded
 * (at most 50 update statements, 10 at a time, none started after 5 s: S71
 * repair R2), so a room full of Event cards cannot hold this request.
 * A narrowing (to Members only or to invited clubs, or a shorter invite
 * list) takes the RSVPs of people now outside off (`pruneAudience`, the
 * database's event_prune_audience, awaited, its result only logged), before
 * the answer's counts are read. The event's Board cards stay where they are:
 * every follower read leaves a members-only event's card out (the space,
 * the Board page and its previews), and members still see them.
 * A NEW cover key is refused (422 picture_removed) when moderators took that
 * picture down from the club (checkRemovedPicture; a failed read is a 500,
 * nothing written). When the saved cover differs from the stored one
 * (replaced or removed), the old file comes off storage unless something
 * still needs it (`dropOldCover`: an open report on the event keeps it),
 * awaited, its result only logged, before the answer is built.
 *
 * BY REQUEST AND INVITED CLUBS (Dec 11, 2026; design 2.3): `visibility`
 * may be "invited" (with `invited_org_ids`, 1 to 10 clubs; left out keeps
 * the stored list), and `admission` "open" or "request". Newly invited
 * clubs are checked (invited-clubs.ts: 400 invited_unavailable). After the
 * save, in this order: the invite list is replaced as a set (a failed write
 * is a 500); By request turned OFF makes the waiting askers who may still go
 * Going and deletes every request row (turned ON needs nothing here: the
 * database's events_admission_grandfather trigger keeps everyone already
 * going, inside the save; an open event still holding waiting requests,
 * from an earlier turn-off whose clean-up failed, finishes it on any save);
 * a narrowing (Everyone to Members only or invited, invited to Members only,
 * any change to the list, so a re-save after a failed list write still
 * prunes) takes off the RSVPs and requests
 * of people now outside (`pruneAudience`, the database's
 * event_prune_audience); the change notices; and LAST, "You're in"
 * (`notifyApproved`) to the askers who became Going. A hidden event is 404.
 *
 * Gate: requireCanPublish, like POST (editing is publishing: Terms, a
 * verified school email, no restriction), then a current owner / admin.
 * Errors: 401 unauthorized · 429 · 403 terms_required / account_restricted /
 * school_email_required · 400 invalid_json · 404 not_found ·
 * 403 org_role_required / org_hidden · 403 org_unverified · 409 event_ended ·
 * 400 org_cannot_change · 400 title_required / title_too_long /
 * description_too_long / location_too_long / invalid_times /
 * invalid_visibility / invalid_icon / invalid_cover / invalid_admission /
 * invalid_invited / invited_unavailable · 422 content_blocked
 * (+ field) · 422 picture_removed · 500 request_failed.
 * Rate limited: 30 per 10 minutes per officer, like post edits.
 */
export async function PATCH(req: Request, ctx: RouteContext) {
  const { id } = await ctx.params;
  if (!id || !isUuid(id)) return fail(404, "not_found", GONE);

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error: authErr,
  } = await supabase.auth.getUser();
  if (authErr || !user) return fail(401, "unauthorized", "Unauthorized");

  const rl = await rateLimit(`event-edit:${user.id}`, { limit: 30, windowSec: 600 });
  if (!rl.allowed) return tooManyRequests(rl);

  const gate = await requireCanPublish(user.id);
  if (gate) return gate;

  let parsed: unknown;
  try {
    parsed = await req.json();
  } catch {
    return fail(400, "invalid_json", "Invalid JSON");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return fail(400, "invalid_json", "Invalid JSON");
  }
  const body = parsed as Record<string, unknown>;

  const access = await loadForOfficer(id, user.id, "[events/:id PATCH]");
  if (!access.ok) return access.response;
  const { event, org } = access;
  // POST's rule: only a verified club puts an event in front of a campus.
  if (!org.verified) return fail(403, "org_unverified", "Only a checked club can post or change events.");

  const nowMs = Date.now();
  if (!(Date.parse(event.ends_at) > nowMs)) {
    return fail(409, "event_ended", "This event has already ended, so it can't be edited.");
  }
  if (body.org_id !== undefined && body.org_id !== event.org_id) {
    return fail(400, "org_cannot_change", "An event can't move to another club.");
  }

  const service = createSupabaseServiceClient();
  // The stored invite list (Dec 11, 2026): an edit that leaves it out keeps
  // it. Read only for an invited event; a failed read refuses.
  const storedInvited = event.visibility === "invited" ? await invitedOrgIdsOf(service, event.id) : [];
  if (!storedInvited) return fail(500, "request_failed", FAILED);
  const stored = { ...event, invited_org_ids: storedInvited };

  // `event.org_id`: a cover must be one of this club's (validate.ts).
  const checked = checkEventFields(readEventFields(body, stored), nowMs, stored, event.org_id);
  if (!checked.ok) {
    const p = checked.problem;
    return p.kind === "content_blocked"
      ? contentBlockedResponse(p.field)
      : fail(p.status, p.code, p.error);
  }

  // Newly invited clubs must be invitable (checked, not hidden, not this
  // club, this club's campus); clubs already on the list aren't asked again,
  // so a club that lost its check doesn't block fixing the room.
  const nextInvited = checked.value.invited_org_ids;
  const addedInvited = nextInvited.filter((idOf) => !storedInvited.includes(idOf));
  if (addedInvited.length > 0) {
    const ok = await checkInvitedClubs(service, { hostOrgId: event.org_id, ids: addedInvited });
    if (!ok.ok) {
      if (ok.code === "request_failed") return fail(500, "request_failed", FAILED);
      if (ok.code === "invalid_invited") return fail(400, "invalid_invited", REQUEST_COPY.invalidInvited);
      return fail(400, "invited_unavailable", REQUEST_COPY.invitedUnavailable);
    }
  }
  // A new cover moderators took down from this club stays down (POST's
  // rule); a failed read of the log refuses.
  const oldCover = storedCoverKey(event.cover_key);
  const newCover = checked.value.cover_key;
  if (newCover && newCover !== oldCover) {
    const removed = await checkRemovedPicture(service, "org", event.org_id, [newCover]);
    if (removed === "error") return fail(500, "request_failed", FAILED);
    if (removed === "removed") return fail(422, "picture_removed", REMOVED_PICTURE_MESSAGE);
  }

  // The cover is written only when it changes (Oct 23, 2026 review): writing
  // back the key read above would undo a moderator's takedown that landed in
  // between (it clears the column), putting a removed picture back on the event.
  const changes: Partial<typeof checked.value> = { ...checked.value };
  if (newCover === oldCover) delete changes.cover_key;
  // `invited_org_ids` is not a column (event_invited_clubs holds it, below).
  delete changes.invited_org_ids;
  const { data: updated, error: updErr } = await service
    .from("events")
    .update(changes)
    .eq("id", event.id)
    .eq("org_id", event.org_id)
    .gt("ends_at", new Date(nowMs).toISOString())
    .select(EVENT_ROW_COLUMNS)
    .maybeSingle();
  if (updErr) {
    console.error("[events/:id PATCH]", updErr);
    return fail(500, "request_failed", FAILED);
  }
  if (!updated) return fail(404, "not_found", GONE);

  // The Event cards' stored text carries the title and the day and time, so
  // it follows an edit of either (S71 F03). Awaited, never throws, result
  // only logged: the answer below is the same whatever happens here.
  const saved = updated as EventRecord;

  // Club log (Dec 7): "changed an event's time or place", with was / now,
  // only when the start, the end or the place really changed (a title,
  // description, cover or Members only edit writes no line). Best-effort.
  const sameInstant = (a: string | null, b: string | null) =>
    (a ? Date.parse(a) : null) === (b ? Date.parse(b) : null);
  const placeOf = (v: string | null | undefined) => (typeof v === "string" && v.trim() ? v.trim() : null);
  const timeMoved = !sameInstant(event.starts_at, saved.starts_at) || !sameInstant(event.ends_at, saved.ends_at);
  const placeMoved = placeOf(event.location) !== placeOf(saved.location);
  if (timeMoved || placeMoved) {
    await recordClubLog(service, {
      orgId: event.org_id,
      actorId: user.id,
      kind: "event_changed",
      subjectId: event.id,
      detail: {
        title: saved.title,
        ...(timeMoved
          ? {
              time: {
                was: { starts_at: event.starts_at, ends_at: event.ends_at },
                now: { starts_at: saved.starts_at, ends_at: saved.ends_at },
              },
            }
          : {}),
        ...(placeMoved ? { place: { was: placeOf(event.location), now: placeOf(saved.location) } } : {}),
      },
    });
  }

  if (saved.title !== event.title || Date.parse(saved.starts_at) !== Date.parse(event.starts_at)) {
    const refreshed = await refreshEventCardTexts(service, event.id, {
      kind: "update",
      title: saved.title,
      starts_at: saved.starts_at,
    });
    if (!refreshed.ok) {
      console.error("[events/:id PATCH cards] some event cards kept their old text", {
        eventId: event.id,
        updated: refreshed.updated,
      });
    }
  }

  // The cover replaced or removed (Oct 23, 2026): the old file goes, unless
  // something still needs it (another event holding the same key included).
  if (oldCover && oldCover !== storedCoverKey(saved.cover_key)) {
    await dropOldCover(service, event, oldCover);
  }

  // Narrowed (Oct 22 and Dec 11, 2026): Everyone to Members only or to
  // invited clubs, invited to Members only, or a changed invite list (below).
  const before = event.visibility;
  const after = saved.visibility;
  const visibilityNarrowed =
    (!eventIsClosed(before) && eventIsClosed(after)) || (before === "invited" && after === "members");

  // The invite list (Dec 11, 2026), replaced as a set: the saved list for
  // an invited event, none for any other. A failed write is a 500 (the row
  // is saved; the officer saves again), before anyone is told anything.
  // The row is already saved, so a Members only narrowing is pruned first
  // (that rule ignores the list, and the next save sees "members" on both
  // sides and would never prune). An invited narrowing is NOT pruned here:
  // the database may hold only part of the list, and the prune would take
  // off members of clubs still being invited. The re-save writes the rest
  // of the list (added or removed is then not empty) and prunes then.
  let invitedChanged = false;
  if (saved.visibility === "invited" || storedInvited.length > 0) {
    const wrote = await writeInvitedClubs(service, event.id, saved.visibility === "invited" ? nextInvited : []);
    if (!wrote.ok) {
      if (visibilityNarrowed && after === "members") {
        const pruned = await pruneAudience(service, event.id);
        if (!pruned.ok) console.error("[events/:id PATCH members-only] prune after a failed list write", { eventId: event.id });
      }
      return fail(500, "request_failed", FAILED);
    }
    invitedChanged = wrote.removed.length > 0 || wrote.added.length > 0;
  }

  // By request turned off (Dec 11, 2026): the waiting askers who may still
  // go become Going; every request row goes. Turned on needs nothing here:
  // the database's events_admission_grandfather trigger kept everyone
  // already going, inside the save. Decided from what is saved now, not only
  // from the stored before-value: an open event that still holds waiting
  // requests (an earlier turn-off whose clean-up failed) finishes it on this
  // save (one head count).
  const nowOpen = eventAdmissionOf(saved.admission) === "open";
  const openedAskers =
    nowOpen && (eventAdmissionOf(event.admission) === "request" || (await hasWaitingRequests(service, event.id)))
      ? await openWaitingRequests(service, event.id)
      : [];

  // The RSVPs and requests of people now outside come off (pruneAudience).
  // Any change to an invited event's list counts, an added club included: a
  // re-save after a failed list write must still prune (see above), and a
  // prune that finds nobody outside costs one read and one call.
  const narrowed = visibilityNarrowed || (after === "invited" && invitedChanged);
  let droppedRsvpIds: string[] = [];
  if (narrowed) {
    const dropped = await pruneAudience(service, event.id);
    droppedRsvpIds = dropped.droppedRsvpIds;
    if (!dropped.ok) {
      console.error("[events/:id PATCH members-only] some RSVPs of people now outside stayed", {
        eventId: event.id,
        dropped: dropped.dropped,
      });
    }
  }

  // The change notice (Dec 9, 2026, plan 4C): only a new day, time or place,
  // or losing the event to the Members only switch; at most one per event
  // per person every 10 minutes; always on. After the RSVPs settled, so a
  // Members only event tells only its members. Awaited, never throws, its
  // result only logged.
  await sendEventChangeNotices(service, {
    before: event,
    saved: { ...saved, id: event.id, org_id: event.org_id },
    actorId: user.id,
    droppedIds: droppedRsvpIds,
    ...(saved.visibility === "invited" ? { invitedOrgIds: nextInvited } : {}),
  });

  // LAST (critique 5): "You're in" goes only to the askers the database let
  // go after the save and the new invite list (openWaitingRequests asked
  // event_part_state), so the prune above never takes one of them off.
  if (openedAskers.length > 0) {
    await notifyApproved(service, {
      eventId: event.id,
      orgId: event.org_id,
      officerId: user.id,
      userIds: openedAskers,
      eventTitle: saved.title,
      eventStartsAt: saved.starts_at,
    });
  }

  const item = await itemFor(supabase, service, saved, org, user.id);
  return NextResponse.json({ ok: true, event: item });
}
