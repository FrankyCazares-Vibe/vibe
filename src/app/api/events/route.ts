import { clubKindsOf, type ClubKind } from "@/lib/profile/club-kinds";
import { NextResponse } from "next/server";

import { checkRemovedPicture } from "@/app/api/admin/images/_lib/removed-picture-store";
import { REMOVED_PICTURE_MESSAGE } from "@/app/api/admin/images/_lib/removed-picture";
import { resolveCampusRequest, scopeViewerFromRow } from "@/lib/iu/campus-request";
import { scopeCampusIds } from "@/lib/iu/campus-scope";
import { ALL_CAMPUSES, isSchoolSystem, legacyLabel, type SchoolSystem } from "@/lib/iu/campuses";
import { campusScopeError, homeCampusIdFor } from "@/lib/iu/community-scope";
import { eventCoverProxyUrl, isEventCoverKey } from "@/lib/events/event-cover-url";
import { parseCheckinStateRows, type CheckinStateRow } from "@/lib/events/event-checkin";
import {
  EVENT_ROW_COLUMNS,
  toCount,
  toEventListItem,
  type EventListRow,
  type EventOrgCard,
  type InvitedClubCard,
} from "@/lib/events/event-item";
import { eventAdmissionOf, eventRequestStatusOf, type EventRequestStatus } from "@/lib/events/admission";
import {
  checkInvitedClubs,
  loadInvitedClubs,
  viewerInvitedEventIds,
  writeInvitedClubs,
} from "@/lib/events/invited-clubs";
import { REQUEST_COPY } from "@/lib/events/request-copy";
import { termStartMs } from "@/lib/events/term";
import { checkEventFields, readEventFields, storedCoverKey } from "@/lib/events/validate";
import { lessHidden, loadHiddenTallies } from "@/lib/events/visible-counts";
import { recordClubLog } from "@/lib/club-log/record";
import { audienceForEvent, sendClubNotice } from "@/lib/notify/club-notice";
import { contentBlockedResponse, requireCanPublish } from "@/lib/moderation/access";
import { isUuid } from "@/lib/pgrest";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;
const WINDOW_DAYS = 60;
// The club page's Past events block (event check-in, Oct 19 2026): events
// that ended in the last 30 days, at most 20 of them.
const PAST_DAYS = 30;
const MAX_PAST_LIMIT = 20;

// The creator embed. A CLUB event ships no creator identity (the app shows the
// club, not the officer who typed it), but keeps an id-only INNER join: under
// users RLS that still drops a club event whose creator can't be seen (a
// suspended or banned officer), which is today's behaviour and Franky's
// product call 8 (security wave 2). An org-less event keeps the full card: the
// campus filter reads creator.campus_id and the card shows "by @handle".
const CLUB_CREATOR_EMBED = "creator:users!events_creator_id_fkey!inner(id)";
const PERSONAL_CREATOR_EMBED =
  "creator:users!events_creator_id_fkey!inner(id,name,handle,avatar_url,school,campus_id)";
// Safety cap on the campus org-id list we feed into `org_id in (...)`.
// Far above the real club count on any IU campus.
const MAX_CAMPUS_ORGS = 1000;
// Its own cap, because it guards a different thing: the hidden-org list is a
// SAFETY filter, and a silent truncation there would start listing hidden
// orgs' events. Four rows today. The two caps move independently on purpose.
const MAX_HIDDEN_ORGS = 1000;

// The row and item shapes live in src/lib/events/event-item.ts, shared with
// PATCH /api/events/[id] (which answers with one item of this list).
type EventRow = EventListRow;
/** Org attribution, resolved with the service role (see the GET docblock). */
/**
 * The event's club, plus its public kinds (Dec 10, 2026; known ids read from
 * `orgs.tags`, src/lib/profile/club-kinds.ts), so For you's "More from clubs"
 * can put clubs matching the viewer's OWN picks first. Comes back on each
 * item as `org.tags` (raw) and `org.kinds` (known ids).
 */
type OrgCard = EventOrgCard & { tags: string[]; kinds: ClubKind[] };

/** The error shape the org routes speak; events now carry a `code` too. */
function fail(status: number, code: string, error: string) {
  return NextResponse.json({ ok: false, error, code }, { status });
}

// One read's rows for "who said Going came" (below); PostgREST's max_rows.
// A read that fills it may be cut short, so it says nothing rather than too few.
const MAX_CAME_ROWS = 1000;

/**
 * How many who said Going checked in, per event (Dec 11, 2026, launch check
 * A6: "5 of the 8 who said Going came." on the officers' Up next card after
 * the event). The same two reads the attendees sheet splits its list with
 * (/api/events/[id]/attendees: Going RSVPs, and event_checkins), on the
 * VIEWER's client: both tables show a club's managers its events' rows
 * (can_manage_event), so only ids the caller manages are asked for. Ids
 * only, never a name; counted here, and only the numbers leave. An id-only
 * INNER users join on both (D1, Dec 12, 2026): RLS (`user_visible`) drops a
 * suspended or banned person's rows, the same filter the attendee list
 * uses, so the tally agrees with the list and with going_count and
 * checked_in_count (which leave them out too: visible-counts.ts for the
 * first, the database itself for the second). A failed
 * or full read leaves the map empty: the card then says the total, as before.
 */
async function goingCheckedInCounts(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  eventIds: string[],
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (eventIds.length === 0) return out;
  const [goingRes, hereRes] = await Promise.all([
    supabase
      .from("rsvps")
      .select("event_id,user_id,user:users!rsvps_user_id_fkey!inner(id)")
      .in("event_id", eventIds)
      .eq("status", "going")
      .limit(MAX_CAME_ROWS),
    supabase
      .from("event_checkins")
      .select("event_id,user_id,user:users!event_checkins_user_id_fkey!inner(id)")
      .in("event_id", eventIds)
      .limit(MAX_CAME_ROWS),
  ]);
  for (const err of [goingRes.error, hereRes.error]) {
    // The code only: the message can carry ids.
    if (err) console.error("[events GET going came]", { code: err.code });
  }
  type Pair = { event_id?: unknown; user_id?: unknown };
  const going = (goingRes.data ?? []) as Pair[];
  const here = (hereRes.data ?? []) as Pair[];
  if (goingRes.error || hereRes.error || going.length >= MAX_CAME_ROWS || here.length >= MAX_CAME_ROWS) return out;
  const said = new Set(going.map((r) => `${String(r.event_id)}:${String(r.user_id)}`));
  for (const id of eventIds) out.set(id, 0);
  for (const r of here) {
    if (typeof r.event_id !== "string" || !out.has(r.event_id)) continue;
    if (said.has(`${r.event_id}:${String(r.user_id)}`)) out.set(r.event_id, (out.get(r.event_id) ?? 0) + 1);
  }
  return out;
}

/** What the items need about By request and invited clubs (Dec 11, 2026); see `requestFacts`. */
type RequestFacts = {
  requestByEvent: Map<string, EventRequestStatus>;
  hostMemberOrgIds: Set<string>;
  invitedEventIds: Set<string>;
  pendingByEvent: Map<string, number>;
  /** Null when the officers' invite-list read failed: each row then says "list unknown". */
  invitedClubsByEvent: Map<string, InvitedClubCard[]> | null;
};

/**
 * By request and invited clubs, per page (Dec 11, 2026; design 7 B2). Each
 * read runs only when a row needs it, so a page of open Everyone events
 * costs nothing more:
 *  - the viewer's own `event_requests` rows on By request events, on the
 *    VIEWER's client (the table shows a person their own rows only);
 *  - which host clubs of By request events the viewer is in (any role), on
 *    the viewer's client: host members never ask;
 *  - which invited events invite a club the viewer is in ("Your club is
 *    invited"), SERVICE role (`event_invited_clubs` has no browser grant);
 *  - on rows the viewer manages only, SERVICE role: how many requests wait
 *    (exact, one head count per By request event) and which clubs an
 *    invited event invites.
 * NOT FATAL: a failed read is logged with its code and leaves that fact
 * empty. The keys then read "nothing asked" / "not invited" / 0, and every
 * write behind them (ask, RSVP, approve) asks the database again.
 */
async function requestFacts(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  service: ReturnType<typeof createSupabaseServiceClient>,
  userId: string,
  rows: EventListRow[],
  manages: (row: EventListRow) => boolean,
): Promise<RequestFacts> {
  const facts: RequestFacts = {
    requestByEvent: new Map(),
    hostMemberOrgIds: new Set(),
    invitedEventIds: new Set(),
    pendingByEvent: new Map(),
    invitedClubsByEvent: new Map(),
  };
  const asking = rows.filter((r) => eventAdmissionOf(r.admission) === "request");
  const invited = rows.filter((r) => r.visibility === "invited");
  const askIds = asking.map((r) => r.id);
  const askOrgIds = [...new Set(asking.map((r) => r.org_id).filter((id): id is string => !!id))];
  const officerAskIds = asking.filter(manages).map((r) => r.id);
  const officerInvitedIds = invited.filter(manages).map((r) => r.id);
  const log = (tag: string, err: { code?: string } | null | undefined) =>
    console.error(`[events GET ${tag}]`, { code: err?.code });

  const [mine, member, invitedMine, clubs, pending] = await Promise.all([
    askIds.length > 0
      ? supabase.from("event_requests").select("event_id,status").in("event_id", askIds).eq("user_id", userId)
      : null,
    askOrgIds.length > 0
      ? supabase.from("org_members").select("org_id").eq("user_id", userId).in("org_id", askOrgIds)
      : null,
    invited.length > 0 ? viewerInvitedEventIds(service, userId, invited.map((r) => r.id)) : null,
    officerInvitedIds.length > 0 ? loadInvitedClubs(service, officerInvitedIds) : null,
    Promise.all(
      officerAskIds.map(async (id) => {
        const { count, error } = await service
          .from("event_requests")
          .select("event_id", { count: "exact", head: true })
          .eq("event_id", id)
          .eq("status", "pending");
        if (error) log("pending requests", error);
        return [id, error ? 0 : toCount(count)] as const;
      }),
    ),
  ]);
  if (mine?.error) log("own requests", mine.error);
  for (const r of (mine?.error ? [] : mine?.data ?? []) as { event_id?: unknown; status?: unknown }[]) {
    const status = eventRequestStatusOf(r.status);
    if (typeof r.event_id === "string" && status) facts.requestByEvent.set(r.event_id, status);
  }
  if (member?.error) log("host membership", member.error);
  for (const r of (member?.error ? [] : member?.data ?? []) as { org_id?: unknown }[]) {
    if (typeof r.org_id === "string") facts.hostMemberOrgIds.add(r.org_id);
  }
  if (invitedMine) facts.invitedEventIds = invitedMine;
  if (officerInvitedIds.length > 0) facts.invitedClubsByEvent = clubs;
  for (const [id, n] of pending) facts.pendingByEvent.set(id, n);
  return facts;
}

/**
 * GET /api/events?limit=&org_id=&campus=<id|all>
 *
 * Upcoming events, hard-scoped to a campus. Each row carries:
 *   - org info (logo signed via proxy) when scoped to a community
 *   - going_count + interested_count (from the `event_rsvp_counts` RPC:
 *     numbers only, never who)
 *   - viewer_status: 'going' | 'maybe' | null  (mapped to UI labels)
 *
 * The response also carries `viewerCampus` (legacy label, now derived from
 * `campus_id`), `viewerCampusId`, `viewerSystem` and `campusScope`, and keeps
 * the legacy `school` field for existing clients.
 *
 * CAMPUS OF AN EVENT = the campus of its ORG, falling back to the creator's
 * campus only for org-less (legacy) events. Scoping by the creator alone
 * mis-filed any event an admin posted for a chapter on another campus.
 *
 * SCOPING IS ON `campus_id` NOW (plan §2.4, wave 2 B8), never the legacy
 * `school` label. Since S67 `?campus=<id>` may be ANY known campus, either
 * university: a verified student may look around anywhere (the rule and why
 * are in the header of `src/lib/iu/campus-scope.ts`; do not restore the old
 * own-university 403 here). Only a viewer with no university at all is
 * refused (403 `campus_not_in_system`, the clamp in `resolveCampusRequest`);
 * an unknown id is 400 `unknown_campus`. `?campus=all` is still the viewer's
 * own university. A viewer with no home campus sees every campus in their
 * university rather than an empty page. RSVPing is a separate question: it
 * works at home only (`/api/events/[id]/rsvp`, 403 `campus_visiting`). The
 * old "a campus-less org shows in every campus view" rule is retired.
 *
 * HIDDEN ORGS ARE DROPPED FROM EVERY LIST, members included (spec §3.4).
 *
 * NOTHING IS EMBEDDED FROM `orgs` UNDER THE VIEWER'S CLIENT (M1c header, the
 * contract written for B27; critic A5 is the same trap). `orgs_select` is
 * `(is_public OR member) AND (hidden_at IS NULL OR member)`, and SAE is
 * `is_public = false`, so an embedded `org:orgs(...)` comes back NULL for
 * every non-member — and both clients render attribution only when `org` is
 * truthy (`campus-home.tsx:7200` "by {org.name}" + the link to /orgs/[handle],
 * `:3951` the phone's subtitle + logo). An SAE rush event would have listed as
 * an unattributed personal event with no route to the club, which is the
 * opposite of spec §3.5 step 10 ("rush and recruitment events are how
 * invite-only orgs meet prospects"). So `{handle,name,logo_url,verified}` is
 * fetched with the SERVICE client and joined in TypeScript below.
 *
 * The same reasoning is why the hidden filter is an ID LIST and not "drop the
 * rows whose embed is null": a PRIVATE org's embed is null too, so that rule
 * would have deleted every private club's events from the campus list. Hidden
 * org ids are resolved with the service role and matched by id. Only ids leave
 * those queries; the events themselves stay under the viewer's RLS.
 *
 * Past events stay out of every list (we filter `ends_at >= now()`), with
 * one exception: `?org_id=<uuid>&when=past` (event check-in, Oct 19 2026) is
 * the club page's Past events block, the events of that one club that ended
 * in the last 30 days, newest first, at most 20. It is where "N were there"
 * shows once a card has gone. Without `org_id`, `when` is ignored; the
 * hidden-club and uuid rules of the org branch apply the same.
 *
 * `?org_id=<uuid>&include=<event uuid>` (Oct 19, 2026, critique B8 repair):
 * the club page opened at one event from My Calendar
 * (`/orgs/<handle>?event=<id>`). My Calendar reads 180 days ahead and both
 * club lists are capped (60 days and 50 rows upcoming, 20 rows past), so a
 * January formal or a busy club's older practice wasn't in either list and
 * the page said "That event isn't listed anymore." `include` adds that one
 * event when it belongs to this club and to the view asked for (upcoming:
 * not ended yet; past: ended), whatever its date or the row cap. It is read
 * with the VIEWER's client, so it is only ever an event they could already
 * see, and every later rule here (hidden clubs, attribution, counts) applies
 * to it the same. Without `org_id`, or not a uuid, it is ignored.
 *
 * EVENT CHECK-IN. Every item also carries checkin_open, checked_in_count
 * (the database's from-5 floor already applied, accounts restricted now
 * left out; exact for the event's officers) and viewer_checked_in, from the `event_checkin_state` RPC. A
 * failed read there leaves them "nothing known" instead of failing the list:
 * no check-in shown is honest, a broken list isn't.
 *
 * WHO SAID GOING AND CAME (Dec 11, 2026, launch check A6). In the past view
 * only, every item also carries `going_checked_in_count`, its last key: on
 * events of a club the viewer is an officer of, how many who said Going
 * checked in (exact, see goingCheckedInCounts); null on everyone else's, and
 * on all of them when that read failed. The upcoming list is unchanged.
 *
 * MEMBERS ONLY (Oct 22, 2026). Every event row here is read on the VIEWER's
 * client, so `event_visible` (20261025100000) leaves a members-only event
 * out for everyone but its club's members and platform admins: members see
 * theirs in the campus list and Tonight too. Each item carries
 * `visibility` ("everyone" | "members") for the chip. The service-role
 * reads above only resolve ids and names, never rows.
 *
 * EVENT ICONS (Oct 23, 2026, club view wave 3, batch B4). Every item also
 * carries `icon`, its very last key: one of the twelve keys of
 * src/lib/events/event-icons.ts, or null for none (the card draws the
 * calendar). Read off the same row (events.icon, 20261027100000).
 *
 * BY REQUEST, INVITED CLUBS, WHO CAME THIS TERM (Dec 11, 2026; design 2.2,
 * 2.8, 7 B2). Every list leaves out hidden events (`deleted_at` set: an
 * event its club deleted after it ended or after people checked in), on
 * the campus, club and past views alike. `?org_id=<uuid>&when=term` is the
 * officers' who came: the club's CURRENT owner and officers only (403
 * `officers_only` for anyone else, asked with the service role), every
 * event of that club that ended since the term began (termStartMs: Jan 1 or
 * Aug 1, Indianapolis time), newest first, up to `limit` (at most 200),
 * hidden ones included and marked `deleted: true`; the answer adds
 * `term_start` (ISO). Every item carries `admission`, `viewer_request`,
 * `viewer_ask` and `viewer_invited` (`visibility` may be "invited"); rows
 * the viewer manages add `pending_requests` and `invited_clubs`
 * (requestFacts). The database still decides who sees an invited event
 * (event_visible): rows stay on the viewer's client.
 *
 * CACHING. Every answer, refusals included, says Cache-Control: no-store
 * (contract 3.0): each one is per viewer (their RSVPs, whether they checked
 * in, and an officer's exact check-in counts), so nothing between may keep it.
 */
export async function GET(req: Request) {
  const res = await listEvents(req);
  res.headers.set("Cache-Control", "no-store");
  return res;
}

/** GET's body; every return here leaves through GET's no-store line. */
async function listEvents(req: Request): Promise<Response> {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error: authErr,
  } = await supabase.auth.getUser();
  if (authErr || !user) {
    return fail(401, "unauthorized", "Unauthorized");
  }

  const url = new URL(req.url);
  const limit = Math.min(
    MAX_LIMIT,
    Math.max(1, Number(url.searchParams.get("limit")) || DEFAULT_LIMIT),
  );
  // ?org_id=<uuid> — limit results to events scoped to a single org.
  // Used by the org profile page; bypasses the campus filter so a
  // logged-in user from another campus can still see this org's events.
  const orgIdFilter = (url.searchParams.get("org_id") ?? "").trim();
  // ?when=past only means something on one club's page (see the docblock),
  // and so does ?when=term (Dec 11, 2026: officers' who came this term).
  const whenParam = url.searchParams.get("when");
  const past = !!orgIdFilter && whenParam === "past";
  const term = !!orgIdFilter && whenParam === "term";

  const { data: me, error: meErr } = await supabase
    .from("users")
    .select("school, campus_id, school_system")
    .eq("id", user.id)
    .maybeSingle();
  // A failure here fails OPEN on relevance only — no campus means "every
  // campus in no university", i.e. an empty list, and nothing about who may
  // join is decided in this route. Logged so a transient failure is visible;
  // `/api/orgs?filter=discover`, which DOES decide join state from these same
  // columns, 500s instead.
  if (meErr) console.error("[events GET viewer]", meErr);
  const school = ((me?.school as string | null) ?? "").trim();
  const viewer = scopeViewerFromRow(me as Record<string, unknown> | null);
  const viewerSystem: SchoolSystem | null = isSchoolSystem(viewer.system) ? viewer.system : null;
  const homeCampusId = homeCampusIdFor(viewer);
  const viewerCampus = legacyLabel(homeCampusId, viewerSystem) || null;

  const scope = resolveCampusRequest(url.searchParams.get("campus"), viewer);
  if (scope.kind === "forbidden") {
    const { status, body } = campusScopeError(scope);
    return NextResponse.json({ ...body, viewerCampus }, { status });
  }

  const nowIso = new Date().toISOString();
  const horizonIso = new Date(
    Date.now() + WINDOW_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();
  const pastFloorIso = new Date(Date.now() - PAST_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const termStartIso = new Date(termStartMs(Date.now())).toISOString();

  // Inner-join the creator (see CLUB_CREATOR_EMBED / PERSONAL_CREATOR_EMBED):
  // club queries take the id-only embed, the org-less fallback the full one so
  // it can filter on the creator's campus. Mirror /api/feed's embed pattern.
  // `pastView`: the club page's Past events (ended in the last 30 days,
  // newest first); otherwise the upcoming list, unchanged. Hidden events
  // (`deleted_at`, Dec 11, 2026) are in neither; only the term view shows them.
  const baseQuery = (creatorEmbed: string, pastView: boolean) => {
    const query = supabase
      .from("events")
      .select(
        // No `org:orgs(...)`: under the viewer's client that embed is null for
        // every org they are not in. Attribution is joined in below.
        `${EVENT_ROW_COLUMNS},${creatorEmbed}`,
      )
      .is("deleted_at", null);
    if (pastView) {
      return query
        .lt("ends_at", nowIso)
        .gte("ends_at", pastFloorIso)
        .order("starts_at", { ascending: false })
        .limit(Math.min(limit, MAX_PAST_LIMIT));
    }
    return query
      .gte("ends_at", nowIso)
      .lte("starts_at", horizonIso)
      .order("starts_at", { ascending: true })
      .limit(limit);
  };

  const failed = () => fail(500, "request_failed", "Request failed");

  const service = createSupabaseServiceClient();
  // Hidden orgs, resolved once. Four rows today (the test clubs). A failure
  // here is a hard failure on purpose: silently listing a hidden org's events
  // is exactly the bug this filter exists to prevent, and the list is one
  // indexed read. A TRUNCATION would be the same bug wearing a success code,
  // so we read one row past the cap and treat a full page as a failure too.
  const { data: hiddenOrgRows, error: hiddenErr } = await service
    .from("orgs")
    .select("id")
    .not("hidden_at", "is", null)
    .limit(MAX_HIDDEN_ORGS + 1);
  if (hiddenErr) {
    console.error("[events GET hidden orgs]", hiddenErr);
    return failed();
  }
  if ((hiddenOrgRows ?? []).length > MAX_HIDDEN_ORGS) {
    console.error("[events GET hidden orgs] cap reached", { cap: MAX_HIDDEN_ORGS });
    return failed();
  }
  const hiddenOrgIds = new Set((hiddenOrgRows ?? []).map((o) => (o as { id: string }).id));

  let rows: EventRow[] = [];
  let campusScope: string = scope.kind === "campus" ? scope.campusId : ALL_CAMPUSES;

  const answer = (events: unknown[]) =>
    NextResponse.json({
      ok: true,
      events,
      // `school` kept for existing clients; `viewerCampus` is the canonical
      // label (null when the account has no campus).
      school,
      viewerCampus,
      viewerCampusId: homeCampusId,
      viewerSystem,
      campusScope,
      // The term view only (Dec 11, 2026): when the term began.
      ...(term ? { term_start: termStartIso } : {}),
    });

  if (orgIdFilter) {
    // Org-scoped query: skip campus filtering entirely so a visitor from
    // another campus can still see this org's events on its profile page.
    campusScope = ALL_CAMPUSES;
    // A hidden org has no event list, for anybody (spec §3.4). Same answer as
    // an org id that matches nothing, so it says nothing about the org.
    if (!isUuid(orgIdFilter) || hiddenOrgIds.has(orgIdFilter)) {
      return answer([]);
    }
    // Who came this term (Dec 11, 2026): the club's current owner and
    // officers only, asked with the service role (org_members hides a roster).
    if (term) {
      const { data: mine, error: roleErr } = await service
        .from("org_members")
        .select("role")
        .eq("org_id", orgIdFilter)
        .eq("user_id", user.id)
        .maybeSingle();
      if (roleErr) {
        console.error("[events GET term role]", { code: roleErr.code });
        return failed();
      }
      const role = (mine as { role?: unknown } | null)?.role;
      if (role !== "owner" && role !== "admin") {
        return fail(403, "officers_only", "Only the club's owner and officers see this list.");
      }
    }
    const { data, error } = await (term
      ? supabase
          .from("events")
          .select(`${EVENT_ROW_COLUMNS},${CLUB_CREATOR_EMBED}`)
          .lt("ends_at", nowIso)
          .gte("ends_at", termStartIso)
          .order("starts_at", { ascending: false })
          .limit(limit)
      : baseQuery(CLUB_CREATOR_EMBED, past)
    ).eq("org_id", orgIdFilter);
    if (error) {
      console.error("[events GET org-scoped]", error);
      return failed();
    }
    rows = (data as unknown as EventRow[]) ?? [];
    // `include` (see the docblock): the one linked event the caps left out.
    // Not fatal: a failed read leaves the list as it was.
    const includeId = (url.searchParams.get("include") ?? "").trim().toLowerCase();
    if (isUuid(includeId) && !rows.some((r) => r.id === includeId)) {
      const extraQuery = supabase
        .from("events")
        .select(`${EVENT_ROW_COLUMNS},${CLUB_CREATOR_EMBED}`)
        .eq("id", includeId)
        .eq("org_id", orgIdFilter);
      // Hidden events only in the term view, as the list itself.
      const visibleQuery = term ? extraQuery : extraQuery.is("deleted_at", null);
      const { data: extra, error: extraErr } = await (past || term
        ? visibleQuery.lt("ends_at", nowIso)
        : visibleQuery.gte("ends_at", nowIso)
      ).limit(1);
      if (extraErr) {
        console.error("[events GET include]", extraErr);
      } else if (Array.isArray(extra) && extra.length > 0) {
        // Same order as the list it joins: upcoming soonest first, past newest first.
        const byStart = (a: EventRow, b: EventRow) => (a.starts_at < b.starts_at ? -1 : a.starts_at > b.starts_at ? 1 : 0);
        rows = [...rows, ...(extra as unknown as EventRow[])].sort((a, b) => (past || term ? byStart(b, a) : byStart(a, b)));
      }
    }
  } else {
    const campusIds = scopeCampusIds(scope);
    if (campusIds.length === 0) return answer([]);
    // PostgREST cannot OR across two embedded relations in one request, so
    // this runs as two queries merged in memory:
    //   (A) events whose ORG sits on one of these campuses — the normal case
    //   (B) org-less events whose CREATOR does — legacy rows only, since
    //       POST now requires an org_id. Under T1's `events_select_visible`
    //       policy (20260922110000) B returns only the viewer's own club-less
    //       events, or ones they RSVP'd to: 0 rows live.
    // Each side is already ordered by starts_at and capped at `limit`, so
    // sorting the union and taking the first `limit` rows yields exactly what
    // a single query would have returned.
    //
    // Org ids are resolved with the service role on purpose: `orgs` RLS hides
    // private orgs from non-members, and dropping their events here would
    // silently shrink the campus list. `hidden_at is null` is applied in the
    // SAME query, so a hidden org never contributes an id. Only ids leave
    // this query; the events themselves are still read under the viewer's RLS.
    //
    // `verified` too (security report #11): only a verified club may put an
    // event in front of a whole campus, and POST already refuses the rest. An
    // unverified club's events (made before this rule, or a club whose badge
    // was taken away) still show on that club's own page (the org-scoped
    // branch above), just not in the campus-wide list.
    const { data: campusOrgs, error: orgErr } = await service
      .from("orgs")
      .select("id")
      .in("campus_id", campusIds)
      .is("hidden_at", null)
      .eq("verified", true)
      .limit(MAX_CAMPUS_ORGS);
    if (orgErr) {
      console.error("[events GET campus orgs]", orgErr);
      return failed();
    }
    const orgIds = (campusOrgs ?? []).map((o) => (o as { id: string }).id);

    const [byOrg, byCreator] = await Promise.all([
      // Never the past view: `when` means nothing without `org_id`.
      orgIds.length > 0 ? baseQuery(CLUB_CREATOR_EMBED, false).in("org_id", orgIds) : null,
      baseQuery(PERSONAL_CREATOR_EMBED, false)
        .is("org_id", null)
        // Campus ids come from our own frozen table, never from user text, so
        // embedding them in the filter grammar is safe.
        .or(`campus_id.in.(${campusIds.join(",")})`, { referencedTable: "creator" }),
    ]);
    if (byOrg?.error || byCreator.error) {
      console.error("[events GET campus]", byOrg?.error ?? byCreator.error);
      return failed();
    }
    const merged = new Map<string, EventRow>();
    for (const row of [
      ...((byOrg?.data as unknown as EventRow[]) ?? []),
      ...((byCreator.data as unknown as EventRow[]) ?? []),
    ]) {
      merged.set(row.id, row);
    }
    rows = [...merged.values()]
      .sort((a, b) => a.starts_at.localeCompare(b.starts_at))
      .slice(0, limit);
  }

  // Belt and braces: whatever branch produced the rows, an event whose org is
  // hidden never leaves this route.
  rows = rows.filter((r) => !r.org_id || !hiddenOrgIds.has(r.org_id));

  // Org attribution, with the SERVICE client (see the docblock). Hidden ids
  // are already out of `rows`, so nothing hidden can be named here. A failure
  // is fatal rather than silently unattributed: "by SAE" quietly becoming a
  // personal event is the exact degradation this join exists to prevent, and
  // an honest error state is recoverable where a wrong page is not.
  const orgById = new Map<string, OrgCard>();
  const orgIdsToName = [...new Set(rows.map((r) => r.org_id).filter((id): id is string => !!id))];
  if (orgIdsToName.length > 0) {
    const { data: orgCards, error: orgCardErr } = await service
      .from("orgs")
      .select("id,handle,name,logo_url,verified,tags")
      .in("id", orgIdsToName);
    if (orgCardErr) {
      console.error("[events GET org attribution]", orgCardErr);
      return failed();
    }
    for (const row of (orgCards as Array<EventOrgCard & { tags?: unknown }> | null) ?? []) {
      // `tags` raw (as GET /api/orgs rows carry it), `kinds` the known ids.
      const tags = Array.isArray(row.tags) ? row.tags.filter((t): t is string => typeof t === "string") : [];
      orgById.set(row.id, { ...row, tags, kinds: clubKindsOf(tags) });
    }
  }

  const eventIds = rows.map((r) => r.id);

  const goingByEvent = new Map<string, number>();
  const maybeByEvent = new Map<string, number>();
  const viewerStatusByEvent = new Map<string, "going" | "maybe">();
  // Event check-in per event id; empty when the read failed (see below).
  let checkinById = new Map<string, CheckinStateRow>();

  // Viewer's CURRENT owner/admin org memberships. A club event is managed by
  // them, whoever made it; its creator gets nothing for having made it (a
  // demoted officer would otherwise see "Manage attendees" and then a 403).
  // Same rule as public.can_manage_event, via viewerCanManage.
  const myAdminOrgIds = new Set<string>();
  {
    const { data: mine } = await supabase
      .from("org_members")
      .select("org_id,role")
      .eq("user_id", user.id)
      .in("role", ["owner", "admin"]);
    for (const row of mine ?? []) {
      const r = row as { org_id: string };
      if (r.org_id) myAdminOrgIds.add(r.org_id);
    }
  }

  if (eventIds.length > 0) {
    // Going / maybe counts come from the `event_rsvp_counts` RPC (T1,
    // migration 20260922100000): numbers only, for events the viewer can see.
    // Once T1's policy file lands, `rsvps` returns only the viewer's own rows
    // (plus the RSVPs of events they manage), so counting rows here would say
    // "0 going" or "1 going". `eventIds` is at most MAX_LIMIT = 200, under the
    // RPC's 1000-id cap, so this is one call. A failure is fatal: "12 going"
    // quietly turning into "0 going" is a wrong page, not a degraded one.
    // DEPLOY ORDER: migration 20260922100000 must be live BEFORE this code
    // ships. Without the RPC every signed-in GET here answers 500.
    //
    // Event check-in (20261019120000) rides in the same round trip, on the
    // viewer's client so the database decides who sees an exact count. Unlike
    // the RSVP counts, a failure here is NOT fatal: the cards just show no
    // check-in, which is honest, and it means the list keeps working if this
    // code ships before the migration does.
    //
    // D1 (Dec 12, 2026): the RSVPs of accounts restricted now (numbers only;
    // usually one read that finds nobody) come off Going and Interested, so
    // the card agrees with the attendee list. The database leaves them out of
    // the check-in number itself (20261214100000).
    const [countsRes, mineRsvps, checkinRes, hidden] = await Promise.all([
      supabase.rpc("event_rsvp_counts", { p_event_ids: eventIds }),
      supabase
        .from("rsvps")
        .select("event_id,status")
        .in("event_id", eventIds)
        .eq("user_id", user.id),
      supabase.rpc("event_checkin_state", { p_event_ids: eventIds }),
      loadHiddenTallies(service, eventIds),
    ]);
    if (countsRes.error) {
      console.error("[events GET rsvp counts]", countsRes.error);
      return failed();
    }
    if (checkinRes.error) {
      // The code only: the message can carry ids.
      console.error("[events GET checkin state]", { code: checkinRes.error.code });
    } else {
      checkinById = parseCheckinStateRows(checkinRes.data);
    }
    for (const row of Array.isArray(countsRes.data) ? countsRes.data : []) {
      const r = row as { event_id?: unknown; going_count?: unknown; maybe_count?: unknown };
      if (typeof r.event_id !== "string") continue;
      const off = hidden.get(r.event_id);
      goingByEvent.set(r.event_id, lessHidden(toCount(r.going_count), off?.going));
      maybeByEvent.set(r.event_id, lessHidden(toCount(r.maybe_count), off?.maybe));
    }
    for (const row of mineRsvps.data ?? []) {
      const r = row as { event_id: string; status: string };
      if (r.status === "going" || r.status === "maybe") {
        viewerStatusByEvent.set(r.event_id, r.status);
      }
    }
  }

  // The past view only (Dec 11, 2026, A6): on events the viewer is an
  // officer of, how many who said Going checked in. Never on the upcoming
  // list, whose items keep their shape.
  const isOfficerRow = (row: EventRow) => !!row.org_id && myAdminOrgIds.has(row.org_id);
  const goingCame = past || term
    ? await goingCheckedInCounts(supabase, rows.filter(isOfficerRow).map((r) => r.id))
    : null;

  // By request and invited clubs (Dec 11, 2026): only the reads a row needs.
  const facts = await requestFacts(supabase, service, user.id, rows, isOfficerRow);

  // One item per row, built by the same function PATCH /api/events/[id] uses.
  const events = rows.map((row) => {
    const item = toEventListItem(row, {
      viewerId: user.id,
      viewerIsOfficer: isOfficerRow(row),
      org: row.org_id ? orgById.get(row.org_id) ?? null : null,
      goingCount: goingByEvent.get(row.id) ?? 0,
      interestedCount: maybeByEvent.get(row.id) ?? 0,
      viewerStatus: viewerStatusByEvent.get(row.id) ?? null,
      checkin: checkinById.get(row.id),
      viewerRequest: facts.requestByEvent.get(row.id) ?? null,
      isHostMember: !!row.org_id && (facts.hostMemberOrgIds.has(row.org_id) || isOfficerRow(row)),
      viewerInvited: facts.invitedEventIds.has(row.id),
      pendingRequests: facts.pendingByEvent.get(row.id) ?? 0,
      invitedClubs: facts.invitedClubsByEvent
        ? (facts.invitedClubsByEvent.get(row.id) ?? [])
        : row.visibility === "invited"
          ? null
          : [],
      termView: term,
    });
    // Last, after cover_url; null for everyone else, and when the read failed.
    return goingCame ? { ...item, going_checked_in_count: goingCame.get(row.id) ?? null } : item;
  });

  return answer(events);
}

/**
 * Post again's picture (Dec 16, 2026, launch call 9): the stored cover key of
 * the event named by `copy_cover_from`, or null to post without one. The
 * browser never holds a cover's key, so the sheet names the source event and
 * the key is read here, with the service role, AFTER the club and officer
 * gates. Copied only when every one holds:
 *  - `raw` is a uuid and names an event that wasn't erased or hidden (a
 *    hidden event's key is cleared anyway);
 *  - the source is THIS club's event (the new event's `org_id`), and the
 *    caller is its owner or admin (POST's own role check, passed in);
 *  - the key is a cover of this club's folder (isEventCoverKey; the
 *    database's events_check_cover_key would refuse anything else);
 *  - moderators haven't taken the picture down (checkRemovedPicture, the
 *    same rule as a new cover). A failed read copies nothing.
 * Anything else answers null: the event posts without a picture and no error
 * says why (a stale or crafted id learns nothing). The key never goes back:
 * the answer carries only the new event's cover_url.
 *
 * Two events now share one file. The cleanup after an edit or a cancel
 * (dropOldCover in [id]/route.ts) keeps a file another event still shows,
 * so cancelling one never breaks the other's picture. Its "another event
 * shows it" read can't see a new event that isn't saved yet, so POST checks
 * the source again after the insert (copiedCoverStillShown below).
 */
async function copiedCoverKey(
  service: ReturnType<typeof createSupabaseServiceClient>,
  raw: unknown,
  orgId: string,
  canManage: boolean,
): Promise<string | null> {
  if (!canManage || typeof raw !== "string" || !isUuid(raw.trim())) return null;
  const { data, error } = await service
    .from("events")
    .select("org_id,cover_key,deleted_at")
    .eq("id", raw.trim().toLowerCase())
    .maybeSingle();
  if (error) {
    console.error("[events POST copy cover]", { code: error.code });
    return null;
  }
  const src = (data ?? null) as { org_id?: unknown; cover_key?: unknown; deleted_at?: unknown } | null;
  if (!src || src.deleted_at || typeof src.org_id !== "string" || src.org_id.toLowerCase() !== orgId) return null;
  const key = storedCoverKey(src.cover_key);
  if (!key || !isEventCoverKey(key, orgId)) return null;
  const removed = await checkRemovedPicture(service, "org", orgId, [key]);
  return removed === "ok" ? key : null;
}

/**
 * Post again's picture, checked again AFTER the insert (Dec 21, 2026; review
 * postagain-1). Between copiedCoverKey's read and the insert, a second
 * officer can cancel the source or change its picture; that cleanup's
 * "another event still shows it" read finds no event yet and deletes the
 * file, so the new event would point at nothing. Once the new row is saved,
 * the source still showing the same key means any later cleanup sees the
 * new event and keeps the file. Otherwise (gone, hidden, another picture, a
 * failed read) the new event's key is cleared, compare-and-set on its id and
 * that key, and it posts without a picture, as a copy that doesn't qualify.
 * At worst a file nobody shows stays: a few kilobytes, never a lost picture.
 *
 * Answers the key the new event holds afterwards (null once cleared; the key
 * when the clear itself failed, so cover_url matches what was saved).
 */
async function copiedCoverStillShown(
  service: ReturnType<typeof createSupabaseServiceClient>,
  sourceId: string,
  newId: string,
  orgId: string,
  key: string,
): Promise<string | null> {
  const { data, error } = await service
    .from("events")
    .select("org_id,cover_key,deleted_at")
    .eq("id", sourceId)
    .maybeSingle();
  const src = (data ?? null) as { org_id?: unknown; cover_key?: unknown; deleted_at?: unknown } | null;
  if (error) console.error("[events POST copy cover recheck]", { code: error.code });
  const stillShown =
    !error &&
    !!src &&
    !src.deleted_at &&
    typeof src.org_id === "string" &&
    src.org_id.toLowerCase() === orgId &&
    storedCoverKey(src.cover_key) === key;
  if (stillShown) return key;
  const { error: clearErr } = await service
    .from("events")
    .update({ cover_key: null })
    .eq("id", newId)
    .eq("cover_key", key);
  if (clearErr) {
    console.error("[events POST copy cover clear]", { eventId: newId, code: clearErr.code });
    return key;
  }
  return null;
}

/**
 * Post an event for a checked (verified) club the viewer owns or is an
 * officer (admin) of. The refusal sentences are shown to officers as they are,
 * so they use the app's words: "club", "checked", "post".
 *
 * A HIDDEN CLUB CANNOT POST EVENTS (spec §3.4), not even for its own officers:
 * the club is out of every list, so a new event would be invisible the moment
 * it was posted. Same 404 as a club id that matches nothing.
 */
export async function POST(req: Request) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error: authErr,
  } = await supabase.auth.getUser();
  if (authErr || !user) {
    return fail(401, "unauthorized", "Unauthorized");
  }

  // Ten an hour per account (security wave 2, #11). Same shape as org-create;
  // an officer posting a week of rush events stays far under it.
  const rl = await rateLimit(`event-create:${user.id}`, { limit: 10, windowSec: 3600 });
  if (!rl.allowed) return tooManyRequests(rl);

  // Putting an event in front of a campus is publishing: Terms, a verified
  // school email, no restriction in force. Exactly where the Terms gate stood,
  // and `requireCanPublish` still refuses on Terms first, so nothing an
  // unrestricted, verified officer does changes.
  //
  // THIS GATE TAKES SOMETHING AWAY, and it is Franky's decision 4 in
  // handoffs/wave-plan-moderation/plan.md ("creating chats/events … require a
  // verified school email"), not a word-filter side effect: an officer whose
  // `users.school_verified` is false — signed up on a personal address, or a
  // row written before the flag existed — taps Post event and gets a 403
  // `school_email_required` where they got a 200 yesterday. The composer
  // (src/app/campus/campus-home.tsx:9117) still throws `data.error` raw, so
  // until it runs `describeFailure` that 403 is a dead end with no "Verify"
  // action. THE COMPOSER FIX SHIPS BEFORE THIS DOES.
  //
  // THIS ROUTE IS THE ONLY WAY TO CREATE AN EVENT (security wave 2, #11).
  // The insert below runs with the SERVICE role, and
  // 20260928130000_events_insert_service_only.sql revokes INSERT on events
  // from signed-in clients, because the word filter only exists here: a direct
  // PostgREST insert skipped it (and the verified-club, length and date
  // checks). So every check below is the whole gate. What the database still
  // enforces on every writer, this one included, are the CHECKs in
  // 20260928110000_club_events_rules.sql (title 1..120, description <= 2000,
  // location <= 200, at most 14 days long): the same numbers as
  // src/lib/events/manage.ts, so a request that passes here never trips one.
  const gate = await requireCanPublish(user.id);
  if (gate) return gate;

  let parsed: unknown;
  try {
    parsed = await req.json();
  } catch {
    return fail(400, "invalid_json", "Invalid JSON");
  }
  // JSON that parses to null, a number or an array is no body at all (it
  // used to throw on `body.title` and answer a bare 500).
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return fail(400, "invalid_json", "Invalid JSON");
  }
  const body = parsed as Record<string, unknown>;

  // Title, lengths, the word filter, then the times: one function shared with
  // PATCH /api/events/[id] (src/lib/events/validate.ts), so an edit can never
  // pass something a create refuses. Same codes and sentences as before.
  //  - The word filter, same as posts, comments and club profiles. An event
  //    is the most public thing a club writes: it lands in the campus feed,
  //    in Otto's "Heads up" panel and in a calendar file. Every value here is
  //    new (no stored event), so each is checked whole. `field` names the
  //    input for the composer to point at.
  //  - Start and end: both real, end not before start, start not in the past
  //    (5 minutes' grace), at most 14 days long (the database's
  //    events_max_duration CHECK). An event ending in 2099 used to sit at the
  //    top of the campus list forever.
  //  - Who can see it (Oct 22, 2026): `visibility` "everyone" (the default
  //    when left out) or "members", the club's members only; anything else
  //    is 400 invalid_visibility. The database decides who sees a
  //    members-only event (event_visible, 20261025100000), so the officer
  //    check below is all this route adds.
  //  - Its icon (Oct 23, 2026): `icon` one of the twelve keys of
  //    event-icons.ts, or null / left out for none (the calendar); anything
  //    else is 400 invalid_icon. An enum, never word-filtered.
  //  - Its cover photo (Oct 23, 2026, event covers): `cover_key` the key
  //    upload-url (kind "event-cover") signed for THIS club, or null / left
  //    out for none; anything else is 400 invalid_cover. The club is the
  //    body's `org_id` (checked properly below; a malformed one has no
  //    folder, so any cover is refused), lower-cased as the database
  //    prints it (its events_check_cover_key compares that text). Whether
  //    moderators took the picture down is asked after the officer check.
  //  - Who can see it and how people come (Dec 11, 2026): `visibility` may
  //    also be "invited" (with `invited_org_ids`, 1 to 10 clubs), and
  //    `admission` "open" (the default) or "request" (By request); checked
  //    last (invalid_admission, invalid_invited). Whether each invited club
  //    may be invited is asked after the officer check (invited_unavailable).
  //  - Post again (Dec 16, 2026): `copy_cover_from`, another event's id, asks
  //    for that event's picture; read after the officer check and silently
  //    dropped when it doesn't qualify (copiedCoverKey).
  const rawOrgId = typeof body.org_id === "string" ? body.org_id.trim() : "";
  const checked = checkEventFields(
    readEventFields(body),
    Date.now(),
    undefined,
    isUuid(rawOrgId) ? rawOrgId.toLowerCase() : null,
  );
  if (!checked.ok) {
    const p = checked.problem;
    return p.kind === "content_blocked"
      ? contentBlockedResponse(p.field)
      : fail(p.status, p.code, p.error);
  }
  const fields = checked.value;

  // Events are posted by a checked (verified) club. Verified status
  // is platform-admin-controlled (see /admin) so this gates spam without
  // demanding an approval queue per event.
  if (!rawOrgId || !isUuid(rawOrgId)) {
    return fail(400, "org_required", "Pick a club for this event.");
  }
  // Service-role load, like every other org read: `orgs_select` would hide a
  // private org from a member whose row this route is about to check anyway,
  // and `hidden_at` has to be readable here.
  const service = createSupabaseServiceClient();
  const [{ data: org, error: orgErr }, { data: membership, error: mErr }] = await Promise.all([
    service.from("orgs").select("id,verified,hidden_at").eq("id", rawOrgId).maybeSingle(),
    service
      .from("org_members")
      .select("role")
      .eq("org_id", rawOrgId)
      .eq("user_id", user.id)
      .maybeSingle(),
  ]);
  if (orgErr) {
    console.error("[events POST org]", orgErr);
    return fail(500, "request_failed", "Request failed");
  }
  if (mErr) {
    console.error("[events POST org membership]", mErr);
    return fail(500, "request_failed", "Request failed");
  }
  if (!org || org.hidden_at) {
    return fail(404, "not_found", "That club isn't available.");
  }
  if (!org.verified) {
    return fail(403, "org_unverified", "Only a checked club can post events.");
  }
  const role = membership?.role ?? null;
  if (role !== "owner" && role !== "admin") {
    return fail(403, "org_role_required", "You can't post events for that club.");
  }
  // Lower-cased as the database prints a uuid (Oct 23, 2026): the takedown
  // log's `meta.org_id` is compared as text (removed-picture-store.ts).
  const orgId: string = rawOrgId.toLowerCase();

  // The invited clubs (Dec 11, 2026; design 1.3, 2.6): each one checked,
  // not hidden, not this club, on this club's campus. A failed read refuses.
  let invitedOrgIds: string[] = [];
  if (fields.visibility === "invited") {
    const invited = await checkInvitedClubs(service, { hostOrgId: orgId, ids: fields.invited_org_ids });
    if (!invited.ok) {
      if (invited.code === "request_failed") return fail(500, "request_failed", "Request failed");
      if (invited.code === "invalid_invited") return fail(400, "invalid_invited", REQUEST_COPY.invalidInvited);
      return fail(400, "invited_unavailable", REQUEST_COPY.invitedUnavailable);
    }
    invitedOrgIds = invited.ids;
  }

  // A cover moderators took down from this club can't come back on a new
  // event (the club PATCH's rule for a logo or banner). A failed read of the
  // log refuses: letting it through could put a removed picture back online.
  if (fields.cover_key) {
    const removed = await checkRemovedPicture(service, "org", orgId, [fields.cover_key]);
    if (removed === "error") return fail(500, "request_failed", "Request failed");
    if (removed === "removed") return fail(422, "picture_removed", REMOVED_PICTURE_MESSAGE);
  }

  // Post again (Dec 16, 2026): `copy_cover_from`, an event id, for the
  // source's picture (copiedCoverKey above). A new upload wins over it; a
  // copy that doesn't qualify posts with no picture, never an error.
  const copiedCover =
    !fields.cover_key && body.copy_cover_from !== undefined && body.copy_cover_from !== null
      ? await copiedCoverKey(service, body.copy_cover_from, orgId, role === "owner" || role === "admin")
      : null;
  const insertCover = fields.cover_key ?? copiedCover;

  // SERVICE role on purpose (see the top of this handler): every check has run,
  // and creator_id is the signed-in user, never a value from the body.
  const { data: row, error } = await service
    .from("events")
    .insert({
      creator_id: user.id,
      org_id: orgId,
      title: fields.title,
      description: fields.description,
      location: fields.location,
      starts_at: fields.starts_at,
      ends_at: fields.ends_at,
      visibility: fields.visibility,
      icon: fields.icon,
      cover_key: insertCover,
      admission: fields.admission,
    })
    .select(EVENT_ROW_COLUMNS)
    .single();

  if (error || !row) {
    console.error("[events POST]", error);
    return fail(500, "request_failed", "Request failed");
  }

  // The row as it was saved, except the cover's storage key, which never
  // leaves the server (Oct 23, 2026): its address takes the key's place, last.
  // `deleted_at` (Dec 11, 2026) is always null on a new event and never sent.
  const { cover_key: savedCoverKey, ...saved } = row as Omit<EventRow, "creator">;
  delete saved.deleted_at;
  // A copied picture: the source is read again now the new event is saved.
  // copiedCover is only ever set from a string copy_cover_from (copiedCoverKey).
  const coverKey =
    copiedCover && typeof body.copy_cover_from === "string"
      ? await copiedCoverStillShown(service, body.copy_cover_from.trim().toLowerCase(), saved.id, orgId, copiedCover)
      : savedCoverKey;

  // The invite list, after the insert and BEFORE the Club log line and the
  // notices (critique 17): an event whose list didn't save is deleted again,
  // so nobody hears about an invited event no invited club can see.
  if (invitedOrgIds.length > 0) {
    const wrote = await writeInvitedClubs(service, saved.id, invitedOrgIds);
    if (!wrote.ok) {
      const { error: undoErr } = await service.from("events").delete().eq("id", saved.id);
      if (undoErr) console.error("[events POST invited undo]", { code: undoErr.code });
      return fail(500, "request_failed", "Request failed");
    }
  }

  // Club log (Dec 7): "posted an event". The title is kept as a snapshot
  // (club content, so the line still reads if the event is erased).
  // Best-effort, never throws.
  await recordClubLog(service, {
    orgId,
    actorId: user.id,
    kind: "event_posted",
    subjectId: saved.id,
    detail: { title: saved.title ?? fields.title },
  });

  // The new-event notice (Dec 9, 2026, plan 4D): an "Everyone" event to the
  // club's members and followers, a "Members only" one to its members, an
  // invited one (Dec 11, 2026) to its members and the invited clubs' members;
  // never the officer, a muted club, a blocked pair or a restricted account;
  // one push a day per club per person, shared with Board posts
  // (src/lib/notify/club-notice.ts). Awaited, never throws, only logged.
  await sendClubNotice(service, {
    kind: "event_new",
    orgId,
    authorId: user.id,
    audience: audienceForEvent(fields.visibility),
    ...(invitedOrgIds.length > 0 ? { invitedOrgIds } : {}),
    eventId: saved.id,
    eventTitle: saved.title ?? fields.title,
    eventStartsAt: saved.starts_at ?? fields.starts_at,
  });

  return NextResponse.json({
    ok: true,
    event: {
      ...saved,
      cover_url: eventCoverProxyUrl(saved.id, coverKey),
      // Dec 11, 2026: the invite list as saved (officers only: they just made it).
      invited_org_ids: invitedOrgIds,
    },
  });
}
