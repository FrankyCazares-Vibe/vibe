import { hasVibeAccess } from "@/lib/auth/open-access";
import { NextResponse } from "next/server";

import {
  allowedCampusIdsFor,
  CAMPUS_PARAM_ALL,
  scopeCampusIds,
} from "@/lib/iu/campus-scope";
import { resolveCampusRequest, scopeViewerFromRow } from "@/lib/iu/campus-request";
import {
  ALL_CAMPUSES,
  allowedCampusId,
  campusIdFromLegacyLabel,
  isSchoolSystem,
  legacyLabel,
  type SchoolSystem,
} from "@/lib/iu/campuses";
import { isMissingChatSchema, warnMissingChatSchemaOnce } from "@/lib/chat/schema";
import { isMissingColumnError } from "@/lib/db/missing-column";
import { campusScopeError, homeCampusIdFor } from "@/lib/iu/community-scope";
import { contentBlockedResponse, requireCanPublish } from "@/lib/moderation/access";
import { checkText } from "@/lib/moderation/text-filter";
import { normalizeOrgAssetInput, orgAssetProxyUrl } from "@/lib/org-asset-url";
import { DEFAULT_BACKDROP, isPickableBackdrop, type Backdrop } from "@/lib/orgs/backdrops";
import { clubKindsOf, parseClubKindsBody } from "@/lib/profile/club-kinds";
import {
  flattenCountEmbed,
  loadViewerFollowedOrgIds,
  publicFollowerCount,
  publicMemberCount,
  type OrgFollowState,
} from "@/lib/orgs/following";
import {
  INVITE_ONLY_ORGS_IN_DISCOVERY,
  declinedAtUnlessAdmitted,
  isJoinPolicy,
  isOrgAudience,
  isOrgRole,
  orgJoinState,
  visibleInviterFirstName,
  type JoinPolicy,
  type OrgAudience,
  type OrgRole,
} from "@/lib/orgs/join-state";
import { storedMeetingDay, storedMeetingPlace, storedMeetingStart } from "@/lib/orgs/meeting-schedule";
import {
  isOfficerEmailDbError,
  isSchoolEmailConfirmed,
  OFFICER_EMAIL_STATUS,
  selfRefusalBody,
} from "@/lib/orgs/officer-school-email";
import { isMissingRemovalsTable, ORG_REMOVALS_TABLE } from "@/lib/orgs/removals";
import { ilikeOrFilter } from "@/lib/pgrest";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { loadHiddenUsers } from "@/lib/safety/hidden-users";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

const HANDLE_RE = /^[a-z0-9][a-z0-9_-]{2,30}$/;

/**
 * The most follow rows `filter=following` reads (one more is read to set
 * `has_more`). The ids go into one `.in("id", …)` URL, so this also bounds
 * that URL (about 3.7 KB at 100 uuids).
 */
const FOLLOWING_FILTER_CAP = 100;

/**
 * The org columns a Discover or Following row carries, with both count
 * embeds (`relation(count)` comes back as `[{ count: N }]`). A failed embed
 * fails the whole query into a 500, never a silent 0.
 */
const LIST_ORG_BASE =
  "id, handle, name, description, logo_url, banner_url, is_public, backdrop_preset, verified, last_activity_at, links, philanthropy, school, campus_id, join_policy, audience, tags";
const LIST_ORG_COUNTS = "members:org_members(count), followers:org_followers(count)";

/**
 * When a club says it meets, public club-page text (Privacy Policy 5a):
 * `meeting_time` (its own free line, 20261023100000) and the structured
 * schedule (20261208100000): `meeting_day` 0 Sun..6 Sat, `meeting_start_min`
 * 0..1439 in campus wall time, `meeting_place` ('' for none). The Clubs tab
 * reads them for "Walk in this week." and each row's meta line.
 */
const MEETING_TIME_COLUMN = "meeting_time";
const MEETING_SCHEDULE_COLUMNS = ["meeting_day", "meeting_start_min", "meeting_place"] as const;

/**
 * How much of the meeting columns this database has. A database before
 * 20261208100000 (or 20261023100000) answers a select naming them with 42703,
 * so the list reads again with fewer and its rows carry null / '' instead.
 */
type MeetingLevel = "schedule" | "time" | "none";

function listOrgSelect(level: MeetingLevel): string {
  const meeting =
    level === "schedule"
      ? `, ${MEETING_TIME_COLUMN}, ${MEETING_SCHEDULE_COLUMNS.join(", ")}`
      : level === "time"
        ? `, ${MEETING_TIME_COLUMN}`
        : "";
  return `${LIST_ORG_BASE}${meeting}, ${LIST_ORG_COUNTS}`;
}

/**
 * The four meeting fields as a list row sends them. A start time without a
 * day is dropped (the CHECK `start needs day` makes that impossible in the
 * database; this keeps a hand-edited row from reaching a screen half-made).
 */
function meetingFields(row: Record<string, unknown>) {
  const day = storedMeetingDay(row.meeting_day);
  return {
    meeting_time: typeof row.meeting_time === "string" ? row.meeting_time : "",
    meeting_day: day,
    meeting_start_min: day === null ? null : storedMeetingStart(row.meeting_start_min),
    meeting_place: storedMeetingPlace(row.meeting_place),
  };
}

type CreateBody = {
  handle?: unknown;
  name?: unknown;
  description?: unknown;
  is_public?: unknown;
  join_policy?: unknown;
  audience?: unknown;
  backdrop_preset?: unknown;
  logo_url?: unknown;
  banner_url?: unknown;
  campus?: unknown;
  campus_id?: unknown;
  /** 1 or 2 club kinds (src/lib/profile/club-kinds.ts); absent from older clients. */
  kinds?: unknown;
};

/** The error shape every org route now speaks (spec §4 conventions). */
function fail(
  status: number,
  code: string,
  error: string,
  extra?: Record<string, unknown>,
) {
  return NextResponse.json({ ok: false, error, code, ...extra }, { status });
}

/**
 * Why an `audience` was refused, in words the creator can act on.
 *
 * The null case is the one that used to dead-end: a creator with no verified
 * university was told to "pick an option that includes IU students", and
 * picking `iu` failed again with the same sentence. Their only valid choice is
 * "both". (Twin of the owner-side copy in `orgs/[slug]/route.ts` — the two are
 * intentionally identical apart from whose email it is; a shared helper would
 * have to live in `src/lib/orgs/`, which another batch owns.)
 */
function audienceExcludesOwnerMessage(system: SchoolSystem | null): string {
  if (system === null) {
    return 'The owner has to be able to join. Pick "IU and Purdue students" until your school email names a university.';
  }
  return `The owner has to be able to join. Pick an option that includes ${
    system === "purdue" ? "Purdue" : "IU"
  } students.`;
}

/**
 * GET /api/orgs?filter=mine|discover|following&q=<search>&campus=<id|all>
 *
 * - filter=mine (default): orgs the viewer is a member of, with their role.
 *   Never campus-filtered — membership beats geography — and hidden orgs are
 *   INCLUDED with `hidden: true`, because their members keep the page, the
 *   chats and the rail entry (spec §3.4). Its response is deliberately
 *   untouched by club following: the chat rail, the post-as-club picker and
 *   the phone chats list read it, and a followed club has no chats for you.
 * - filter=discover: every VISIBLE org on the scoped campus, whether or not
 *   the viewer is in it, each carrying the one join decision (§3.2) the
 *   button renders from, plus `org_follow_state` and `follower_count`.
 * - filter=following: the VISIBLE clubs the viewer follows, newest follow
 *   first, member clubs included (a member follows automatically). Same row
 *   shape as discover, `org_follow_state` always "following". Never
 *   campus-scoped (a club you follow on another campus is still followed) and
 *   never filtered for dormancy or `INVITE_ONLY_ORGS_IN_DISCOVERY`; a
 *   `?campus=` is resolved the same way as discover (any known campus, S67).
 *   `q` narrows by handle/name. At most `FOLLOWING_FILTER_CAP` follow rows are
 *   read; `has_more: true` means more follow rows exist beyond them (hidden
 *   clubs count toward the cap and are then dropped, so a page can be shorter
 *   than the cap and still say `has_more`). There is no cursor, and `q` only
 *   searches those newest `FOLLOWING_FILTER_CAP` follows: a club followed
 *   before them won't match. Fine while nobody is near the cap; past it, run
 *   `q` inside the follow read instead.
 *
 * Org follow fields (wave plan §4.2): `org_follow_state` ("following" |
 * "not_following"; never the PERSON `follow_state`), `follower_count` (null
 * below `FOLLOWER_COUNT_FLOOR` unless the viewer is that club's owner or
 * admin, and null when the count couldn't be read — never a fake 0), and
 * `member_count` (null when the count couldn't be read, and null below
 * `FOLLOWER_COUNT_FLOOR` unless the viewer is a member of that club:
 * `publicMemberCount`, counts public from 5 up). The role comes from the
 * viewer's own membership rows; when that read fails every count is floored,
 * never shown exact to someone outside the club.
 *
 * Meeting fields (Clubs tab, Dec 8 2026): every discover and following row
 * also carries when the club says it meets, the same public text its club
 * page shows: `meeting_time` (its own free line, '' for none), `meeting_day`
 * (0 Sun..6 Sat, or null), `meeting_start_min` (minutes after campus
 * midnight, 0..1439, null without a day) and `meeting_place` ('' for none).
 * A database without those columns yet (before 20261208100000, or before
 * 20261023100000 for `meeting_time`) is read again without them: the rows
 * then carry null / '' and the answer says `meetingColumns: false`, so the
 * route works in the deploy before the migration. `meetingColumns` is
 * present whenever the org rows were read (absent on an early empty answer).
 *
 * All return `viewerCampus` (legacy label, now derived from `campus_id`),
 * `viewerCampusId`, `viewerSystem` and `campusScope` (always "all" for mine
 * and following); following also returns `has_more`.
 *
 * CAMPUS SCOPING IS ON `campus_id` NOW (plan §2.4, wave 2 B8), not the legacy
 * `orgs.school` label:
 *   - no `?campus=` → the viewer's home campus; with no home campus, every
 *     campus in their university (an empty club list reads as a broken app);
 *   - `?campus=<id>` → that campus, any university (S67: any verified
 *     student may look around); 403 `campus_not_in_system` only for a viewer
 *     with no university, 400 `unknown_campus` for an id no build knows;
 *   - `?campus=all` → every campus in their university.
 * The legacy "an org with no campus shows in every campus view" rule is
 * retired (plan §2.4, §2.8 row 4): a campus-less org is reachable by link and
 * from its members' profiles, not through a campus list.
 *
 * TEXT SEARCH WIDENS TO THE UNIVERSITY, NOT TO EVERYTHING (plan §2.4 row
 * "Explicit org text search"). A student typing a club's name already knows
 * which club they want, so browsing's hard campus filter would read as a bug —
 * but widening past their own university would offer a Purdue West Lafayette
 * club to an IU student who can never join it. `?campus=` pins the search.
 *
 * HIDDEN ORGS ARE GONE FROM DISCOVER AND FOLLOWING for everyone, members and
 * followers included (§3.4), and `include_dormant=true` cannot bring them
 * back: the filter is in the query, not in the dormancy pass.
 */
export async function GET(req: Request) {
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return fail(401, "unauthorized", "Unauthorized");
  }

  const url = new URL(req.url);
  const rawFilter = url.searchParams.get("filter");
  const filter =
    rawFilter === "discover" ? "discover" : rawFilter === "following" ? "following" : "mine";
  const q = (url.searchParams.get("q") || "").trim().toLowerCase();
  const includeDormant = url.searchParams.get("include_dormant") === "true";

  // `campus_id` and `school_system` carry an `authenticated` SELECT grant
  // (M1), so the viewer reads their own scoping columns on their own client.
  const { data: me, error: meErr } = await supabase
    .from("users")
    .select("school, campus_id, school_system")
    .eq("id", user.id)
    .maybeSingle();
  if (meErr) {
    console.error("[orgs GET viewer]", meErr);
    // Discover DECIDES from these columns: with `me` null every row comes back
    // `unverified`, so a fully verified student would be told to verify their
    // school email on every club while the join route (which reads the viewer
    // with the service role) admits them. That is the silent degradation
    // `loadViewerOrgContext`'s `ok` flag exists to stop, so say the read
    // failed. Following renders the same join buttons, so the same rule.
    // `filter=mine` doesn't decide anything from them — the columns only
    // label the campus — so it still answers.
    if (filter !== "mine") {
      return fail(500, "load_failed", "Couldn't load clubs.");
    }
  }
  const viewer = scopeViewerFromRow(me as Record<string, unknown> | null);
  const viewerSystem: SchoolSystem | null = isSchoolSystem(viewer.system)
    ? viewer.system
    : null;
  const homeCampusId = homeCampusIdFor(viewer);
  // Legacy field, now derived from `campus_id` instead of the `school`
  // string: same value for every backfilled row, and finally correct for a
  // Purdue student ("Purdue Indianapolis", not "IU …").
  const viewerCampus = legacyLabel(homeCampusId, viewerSystem) || null;

  const rawCampusParam = url.searchParams.get("campus");
  const scope = resolveCampusRequest(rawCampusParam, viewer);
  if (scope.kind === "forbidden") {
    const { status, body } = campusScopeError(scope);
    return NextResponse.json({ ...body, viewerCampus }, { status });
  }

  if (filter === "mine") {
    const { data, error } = await supabase
      .from("org_members")
      .select(
        "role, org:org_id(id, handle, name, description, logo_url, banner_url, is_public, backdrop_preset, verified, last_activity_at, links, philanthropy, school, campus_id, join_policy, audience, hidden_at)"
      )
      .eq("user_id", user.id);
    if (error) {
      console.error("[orgs GET mine]", error);
      return fail(500, "load_failed", "Couldn't load clubs.");
    }
    const orgs = (data || [])
      .map((row) => {
        const org = row.org as unknown as {
          id: string;
          handle: string;
          name: string;
          description: string;
          logo_url: string | null;
          banner_url: string | null;
          is_public: boolean;
          backdrop_preset: string;
          verified: boolean;
          last_activity_at: string | null;
          links: unknown;
          philanthropy: string;
          school: string;
          campus_id: string | null;
          join_policy: JoinPolicy;
          audience: OrgAudience;
          hidden_at: string | null;
        } | null;
        if (!org) return null;
        const { hidden_at, ...rest } = org;
        return {
          ...rest,
          logo_url: orgAssetProxyUrl(org.handle, org.logo_url, "logo"),
          banner_url: orgAssetProxyUrl(org.handle, org.banner_url, "banner"),
          // The one fact the rail and the phone chats list need: this org is
          // hidden, so it is out of every list but this one (spec §3.4).
          hidden: !!hidden_at,
          role: row.role as string,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
    // Membership beats geography: an org you already joined stays in your
    // list even if it sits on another campus. Report scope "all" so the
    // client doesn't render a switcher that would do nothing here.
    return NextResponse.json({
      ok: true,
      orgs,
      viewerCampus,
      viewerCampusId: homeCampusId,
      viewerSystem,
      campusScope: ALL_CAMPUSES,
    });
  }

  // ── Discover and Following ───────────────────────────────────────────────
  // Discover lists ALL visible orgs, including ones the viewer is already in,
  // so the page serves double duty as "find new" + "your clubs". The service
  // role is deliberate: `orgs_select` hides private orgs from non-members, and
  // a private club has to be listed for anyone to request it (critic A2's
  // twin). Every row's visibility is decided HERE, in this route, not by RLS.
  // Following shares every read and the row shape below; only WHICH org rows
  // are loaded (and their order) differs.
  const service = createSupabaseServiceClient();

  // Every `filter=following` answer, empty ones included, has the same keys
  // (`meetingColumns` only once the org rows were read; see the docblock).
  const followingResponse = (orgs: unknown[], hasMore: boolean, meetingColumns?: boolean) =>
    NextResponse.json({
      ok: true,
      orgs,
      has_more: hasMore,
      viewerCampus,
      viewerCampusId: homeCampusId,
      viewerSystem,
      campusScope: ALL_CAMPUSES,
      ...(meetingColumns === undefined ? {} : { meetingColumns }),
    });

  // Following reads its ids FIRST: they decide which org rows to load, a
  // failed read has nothing honest to show, and a student who follows nothing
  // shouldn't pay for the reads below.
  let followingIds: string[] = [];
  let followingHasMore = false;
  if (filter === "following") {
    const idsRes = await loadViewerFollowedOrgIds(supabase, user.id, {
      limit: FOLLOWING_FILTER_CAP + 1,
    });
    if (!idsRes.ok) {
      return fail(500, "load_failed", "Couldn't load clubs.");
    }
    followingHasMore = idsRes.ids.length > FOLLOWING_FILTER_CAP;
    followingIds = idsRes.ids.slice(0, FOLLOWING_FILTER_CAP);
    if (followingIds.length === 0) return followingResponse([], followingHasMore);
  }

  const [myMembershipsRes, myPendingRes, myInvitesRes, discoverFollowsRes, myRemovalsRes, myDeclinedRes, myAcceptedRes] = await Promise.all([
    supabase.from("org_members").select("org_id, role").eq("user_id", user.id),
    // Pending join requests block re-requesting; they render as "Requested".
    supabase
      .from("org_join_requests")
      .select("id, org_id")
      .eq("user_id", user.id)
      .eq("status", "pending"),
    // Invites are read with the service role: `org_invites` grants
    // `authenticated` SELECT, but the service client is what every other org
    // read in this file uses and it can't be narrowed by a policy change.
    service
      .from("org_invites")
      .select("id, org_id, expires_at, invited_by")
      .eq("invitee_id", user.id)
      .eq("status", "pending"),
    // Discover's Follow buttons (the user client may read the viewer's own
    // follow rows). Following doesn't need it: every row it returns is one.
    filter === "discover" ? loadViewerFollowedOrgIds(supabase, user.id) : null,
    // Clubs an officer removed the viewer from and nobody let them back into
    // (S67 sec wave 2 #15): an open one says "Request", never one-tap "Join".
    // One read of the viewer's own rows covers every listed club (a person is
    // removed from a handful at most). Service role: the table has no
    // policies for anyone else.
    service.from(ORG_REMOVALS_TABLE).select("org_id").eq("user_id", user.id),
    // Requests an officer turned down (Oct 22, 2026): for two weeks those
    // clubs show no Request (`declined`). The viewer's own rows, on their
    // own client (org_join_requests_select). Every dated one is read and
    // `orgJoinState` judges the window on its clock, the same as the club
    // page's read: a student has a handful of these at most.
    supabase
      .from("org_join_requests")
      .select("org_id, resolved_at")
      .eq("user_id", user.id)
      .eq("status", "denied")
      .not("resolved_at", "is", null),
    // Invites they accepted: one after a "no" lifts it (the club page's
    // `loadViewerOrgContext` reads the same; `declinedAtUnlessAdmitted`).
    service
      .from("org_invites")
      .select("org_id, resolved_at")
      .eq("invitee_id", user.id)
      .eq("status", "accepted")
      .not("resolved_at", "is", null),
  ]);

  // A failed read here doesn't empty the page, it mislabels buttons: a joined
  // org would render "Join", a filed request would render "Request", a
  // followed club would render "Follow". All are recoverable (the server
  // re-decides on the tap, and POST /follow answers `already: true`) and none
  // is worth a 500, so they are logged and the page still answers.
  if (myMembershipsRes.error) console.error(`[orgs GET ${filter} memberships]`, myMembershipsRes.error);
  if (myPendingRes.error) console.error(`[orgs GET ${filter} requests]`, myPendingRes.error);
  if (discoverFollowsRes && !discoverFollowsRes.ok) {
    console.error("[orgs GET discover follows]", discoverFollowsRes.error);
  }
  const followedOrgIds = new Set<string>(
    filter === "following"
      ? followingIds
      : discoverFollowsRes?.ok
        ? discoverFollowsRes.ids
        : [],
  );

  // A missing table (code deployed before the migration) is "nobody was
  // removed", the truth; any other failure is logged like its neighbours: an
  // open club then says "Join" and the join route files a request instead.
  const removedOrgIds = new Set<string>();
  if (myRemovalsRes.error) {
    if (!isMissingRemovalsTable(myRemovalsRes.error)) {
      console.error(`[orgs GET ${filter} removals]`, myRemovalsRes.error);
    }
  } else {
    for (const r of myRemovalsRes.data ?? []) {
      const orgId = (r as { org_id?: unknown }).org_id;
      if (typeof orgId === "string") removedOrgIds.add(orgId);
    }
  }

  const roleByOrg = new Map<string, OrgRole>();
  for (const m of myMembershipsRes.data || []) {
    const role = (m as { role?: unknown }).role;
    if (isOrgRole(role)) roleByOrg.set((m as { org_id: string }).org_id, role);
  }

  const requestByOrg = new Map<string, { id: string }>();
  for (const r of myPendingRes.data || []) {
    const row = r as { id: string; org_id: string };
    requestByOrg.set(row.org_id, { id: row.id });
  }

  // The newest "no" per club. A failed read is logged like its neighbours:
  // the club then offers Request, and the join route answers 409
  // `recently_declined`, which the card turns into the same `declined`.
  if (myDeclinedRes.error) console.error(`[orgs GET ${filter} declined]`, myDeclinedRes.error);
  const declinedAtByOrg = new Map<string, string>();
  for (const r of myDeclinedRes.data || []) {
    const row = r as { org_id?: unknown; resolved_at?: unknown };
    if (typeof row.org_id !== "string" || typeof row.resolved_at !== "string") continue;
    const seen = declinedAtByOrg.get(row.org_id);
    if (!seen || Date.parse(row.resolved_at) > Date.parse(seen)) declinedAtByOrg.set(row.org_id, row.resolved_at);
  }
  // A failed read leaves every "no" standing (the route decides the same way).
  if (myAcceptedRes.error) console.error(`[orgs GET ${filter} accepted invites]`, myAcceptedRes.error);
  const admittedAtByOrg = new Map<string, string>();
  for (const r of myAcceptedRes.data || []) {
    const row = r as { org_id?: unknown; resolved_at?: unknown };
    if (typeof row.org_id !== "string" || typeof row.resolved_at !== "string") continue;
    const seen = admittedAtByOrg.get(row.org_id);
    if (!seen || Date.parse(row.resolved_at) > Date.parse(seen)) admittedAtByOrg.set(row.org_id, row.resolved_at);
  }

  type InviteRow = {
    id: string;
    org_id: string;
    expires_at: string;
    invited_by: string | null;
  };
  const inviteRows = (myInvitesRes.data as InviteRow[] | null) ?? [];
  if (myInvitesRes.error) {
    // An invite we can't read renders as "no invite", which understates what
    // the student may do. Logged, not fatal: the rest of Discover is still
    // right, and the org page re-decides from the same source.
    console.error(`[orgs GET ${filter} invites]`, myInvitesRes.error);
  }
  const inviteByOrg = new Map<string, InviteRow>();
  for (const row of inviteRows) inviteByOrg.set(row.org_id, row);

  // Only pay for inviter names when there IS an invite (the 99% case has
  // none). Critic A7: an officer the viewer blocked or muted must not reach
  // them by name through `pending_invite.invited_by_name`, so the names go
  // through `visibleInviterFirstName` with the viewer's hidden set.
  const inviterIds = [
    ...new Set(inviteRows.map((r) => r.invited_by).filter((id): id is string => !!id)),
  ];
  const inviterById = new Map<string, { id: string; name: string | null }>();
  let hiddenUserIds = new Set<string>();
  if (inviterIds.length > 0) {
    const [namesRes, hiddenRes] = await Promise.all([
      service.from("users").select("id, name").in("id", inviterIds),
      loadHiddenUsers(supabase, user.id),
    ]);
    for (const row of namesRes.data ?? []) {
      const u = row as { id: string; name: string | null };
      inviterById.set(u.id, u);
    }
    if (hiddenRes.ok) {
      hiddenUserIds = new Set(hiddenRes.hidden.ids);
    } else {
      // Fail closed on the NAME only: an unreadable block list means every
      // inviter renders as "an officer", never as a person the viewer blocked.
      console.error(`[orgs GET ${filter} hidden-users]`, hiddenRes.error);
      hiddenUserIds = new Set(inviterIds);
    }
  }

  // Browsing is scoped to one campus; an explicit text search widens to the
  // viewer's own university (see the docblock). Following is never
  // campus-scoped, so none of this applies to it.
  const param = (rawCampusParam ?? "").trim();
  const pinnedCampus = param.length > 0 && param.toLowerCase() !== CAMPUS_PARAM_ALL;
  const searchWidens = q !== "" && !pinnedCampus;
  const campusIds = searchWidens
    ? allowedCampusIdsFor(viewerSystem)
    : scopeCampusIds(scope);
  const campusScope =
    !searchWidens && scope.kind === "campus" ? scope.campusId : ALL_CAMPUSES;

  const emptyList = () =>
    filter === "following"
      ? followingResponse([], followingHasMore)
      : NextResponse.json({
          ok: true,
          orgs: [],
          viewerCampus,
          viewerCampusId: homeCampusId,
          viewerSystem,
          campusScope,
        });

  if (filter === "discover" && campusIds.length === 0) return emptyList();

  const searchFilter = q ? ilikeOrFilter(["handle", "name"], q) : null;
  if (q && !searchFilter) return emptyList();

  const runList = (level: MeetingLevel) => {
    let query = service.from("orgs").select(listOrgSelect(level)).is("hidden_at", null);
    if (filter === "following") {
      // No campus, invite-only or dormancy filter: a club you follow is listed
      // wherever it is. Order is restored from `followingIds` below.
      query = query.in("id", followingIds);
    } else {
      // Discover ordering: verified first (top of the feed), then
      // most-recently active.
      query = query
        .in("campus_id", campusIds)
        .order("verified", { ascending: false })
        .order("last_activity_at", { ascending: false, nullsFirst: false })
        .limit(120);
    }
    if (searchFilter) query = query.or(searchFilter);
    return query;
  };
  // The meeting columns, then fewer of them on a database that hasn't got
  // them yet (see the docblock). Only a 42703 naming one of THEM falls back.
  let meetingLevel: MeetingLevel = "schedule";
  let { data, error } = await runList(meetingLevel);
  if (error && isMissingColumnError(error, [MEETING_TIME_COLUMN, ...MEETING_SCHEDULE_COLUMNS])) {
    meetingLevel = "time";
    ({ data, error } = await runList(meetingLevel));
  }
  if (error && meetingLevel === "time" && isMissingColumnError(error, [MEETING_TIME_COLUMN])) {
    meetingLevel = "none";
    ({ data, error } = await runList(meetingLevel));
  }
  if (error) {
    console.error(`[orgs GET ${filter}]`, error);
    return fail(500, "load_failed", "Couldn't load clubs.");
  }
  const meetingColumns = meetingLevel === "schedule";
  type DiscoverRow = {
    id: string;
    handle: string;
    name: string;
    description: string;
    logo_url: string | null;
    banner_url: string | null;
    is_public: boolean;
    backdrop_preset: string;
    verified: boolean;
    last_activity_at: string | null;
    links: unknown;
    philanthropy: string;
    school: string;
    campus_id: string | null;
    join_policy: JoinPolicy;
    audience: OrgAudience;
    tags?: unknown;
    meeting_time?: unknown;
    meeting_day?: unknown;
    meeting_start_min?: unknown;
    meeting_place?: unknown;
    members?: Array<{ count: number }> | null;
    followers?: unknown;
  };
  const DORMANT_MS = 60 * 24 * 60 * 60 * 1000; // 60 days; mirror migration
  const now = Date.now();
  const allRows = (data as DiscoverRow[] | null) || [];
  // ONE row shape for Discover and Following, so a card renders the same
  // buttons whichever list it came from.
  const toListRow = (o: DiscoverRow) => {
    const { members, followers, ...rest } = o;
    const lastMs = o.last_activity_at ? Date.parse(o.last_activity_at) : null;
    // NULL last_activity_at means we have no signal yet — treat that as
    // "fresh" rather than "dormant". A brand-new org with no messages
    // shouldn't immediately default-hide; dormancy only kicks in after we
    // have an old timestamp to compare against.
    const dormant =
      !o.verified && lastMs !== null && now - lastMs > DORMANT_MS;
    const role = roleByOrg.get(o.id) ?? null;
    const invite = inviteByOrg.get(o.id) ?? null;
    const request = requestByOrg.get(o.id) ?? null;
    // ONE decision, the same one the join route acts on (spec §3.2). Every
    // row in this list is visible, so `hidden_at` is null and the
    // platform-admin branch of `orgJoinState` can never fire here.
    const decision = orgJoinState({
      org: {
        join_policy: o.join_policy,
        audience: o.audience,
        hidden_at: null,
        campus_id: o.campus_id,
      },
      viewer: {
        school_system: viewerSystem,
        campus_id: viewer.campusId ?? null,
        is_platform_admin: false,
      },
      role,
      pendingInvite: invite,
      pendingRequest: request,
      removed: removedOrgIds.has(o.id),
      declinedAt: declinedAtUnlessAdmitted(declinedAtByOrg.get(o.id), admittedAtByOrg.get(o.id)),
    });
    // Following's rows are all in the set by construction.
    const orgFollowState: OrgFollowState = followedOrgIds.has(o.id)
      ? "following"
      : "not_following";
    return {
      ...rest,
      // Always all four keys, null / '' when this database has no such column.
      ...meetingFields(o as unknown as Record<string, unknown>),
      // The club's kinds (public, Dec 10, 2026): `kinds` is the known ids,
      // list order; `tags` is the raw column (old rows may hold other tags).
      // For you matches `kinds` against the VIEWER'S OWN picks on the client.
      tags: Array.isArray(o.tags) ? o.tags.filter((t): t is string => typeof t === "string") : [],
      kinds: clubKindsOf(o.tags),
      logo_url: orgAssetProxyUrl(o.handle, o.logo_url, "logo"),
      banner_url: orgAssetProxyUrl(o.handle, o.banner_url, "banner"),
      // Null, never 0, when the count couldn't be read (critic C27); null
      // below 5 for anyone outside the club (counts public from 5 up).
      member_count: publicMemberCount(flattenCountEmbed(members), role),
      // Officers see the raw number; everyone else sees null below the floor.
      follower_count: publicFollowerCount(flattenCountEmbed(followers), role),
      org_follow_state: orgFollowState,
      pending_request: !!request,
      dormant,
      // Viewer's role on this org (null if not a member). Drives the
      // "Joined" / role chip vs Join/Request CTA on the discover card.
      role,
      join_state: decision.state,
      join_reason: decision.reason ?? null,
      pending_invite:
        decision.state === "invited" && invite
          ? {
              id: invite.id,
              expires_at: invite.expires_at,
              invited_by_name: visibleInviterFirstName(
                invite.invited_by ? inviterById.get(invite.invited_by) ?? null : null,
                hiddenUserIds,
              ),
            }
          : null,
    };
  };

  if (filter === "following") {
    // Newest follow first: the order `loadViewerFollowedOrgIds` read them in.
    // Member clubs stay (they render "Joined ✓"); hidden clubs were already
    // dropped by the query.
    const rank = new Map(followingIds.map((id, i) => [id, i]));
    const rows = allRows
      .map(toListRow)
      .sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
    return followingResponse(rows, followingHasMore, meetingColumns);
  }

  const enriched = allRows.map(toListRow);

  // Invite-only orgs stay listed, labelled, with no join button (spec Q1).
  // ONE constant decides it — `INVITE_ONLY_ORGS_IN_DISCOVERY` in
  // `src/lib/orgs/join-state.ts`. Flip it to false and they leave every list
  // except for the people who were actually invited and the members.
  const listed = INVITE_ONLY_ORGS_IN_DISCOVERY
    ? enriched
    : enriched.filter(
        (o) => o.join_policy !== "invite" || o.join_state === "invited" || !!o.role,
      );

  // Invited first (an invite is the strongest thing on this page), then the
  // query's verified/recent order. Clubs the viewer can't join
  // (`audience_blocked`) no longer sink to the bottom: anyone can follow them.
  // Array#sort is stable, so the query order survives inside each band.
  const band = (state: string) => (state === "invited" ? 0 : 1);
  const ordered = [...listed].sort((a, b) => band(a.join_state) - band(b.join_state));

  const visible = includeDormant ? ordered : ordered.filter((o) => !o.dormant);
  return NextResponse.json({
    ok: true,
    orgs: visible.slice(0, 60),
    viewerCampus,
    viewerCampusId: homeCampusId,
    viewerSystem,
    campusScope,
    meetingColumns,
  });
}

/**
 * POST /api/orgs — create an org. Body:
 *   { handle, name, description?, join_policy?, audience?, campus_id?,
 *     backdrop_preset?, logo_url?, banner_url?, campus?, is_public? }
 *
 * `join_policy` ("open" | "request" | "invite") replaces `is_public` for new
 * clients (spec §2.2). A legacy body carrying only `is_public` still works:
 * false → "request", true → "open". The column itself is derived by the
 * `orgs_sync_join_policy` trigger, so this route never writes it.
 *
 * `audience` ("both" | "iu" | "purdue") is who may join, checked against each
 * student's verified school email WHEN THEY JOIN (critic A9 — it is a label,
 * not a boundary). An audience that would lock the creator out of their own
 * org is refused: 400 `audience_excludes_owner`.
 *
 * `campus_id` (or the legacy `campus`, an id or a label) must be a campus in
 * the CREATOR's university — 403 `campus_not_in_system`, 400 `unknown_campus`
 * (plan §2.6). Omit it and the org inherits the creator's home campus. The
 * legacy `orgs.school` label is dual-written for one release (plan §5.5).
 *
 * A CREATOR WITH NO HOME CAMPUS IS REFUSED, 400 `campus_required`, rather
 * than handed an org nobody will ever see. Under plan §2.4 a campus-less org
 * is in no Discover list, no search, no map and no onboarding step 5, and
 * since no deployed client sends `campus_id` on create OR on PATCH there is no
 * in-app way for the owner to repair it: 201 + invisible + unfixable, with no
 * error to tell them. 7 of the 14 school-verified accounts have a null
 * `campus_id` today, so this is the common case, not an edge — and the plan's
 * own rule for exactly that population is "prompted, not guessed" (§2.8 row
 * 12). They set a campus on their profile (`PATCH /api/me/profile`) and try
 * again. An EXPLICIT `campus_id: null` is still honoured: a client that asks
 * for a campus-less org gets `campus_id: null` back in the 201 and knows what
 * it made.
 *
 * On success: the org row, an `org_members` row with role='owner', and the
 * club's three rooms (Lounge, Board, Officers) with the owner's rows on them,
 * made by `chat_repair_club`. A club whose rooms cannot be made is not kept:
 * it is deleted again and the answer is 500 `create_failed`.
 */
export async function POST(req: Request) {
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return fail(401, "unauthorized", "Unauthorized");
  }

  const rl = await rateLimit(`org-create:${user.id}`, { limit: 5, windowSec: 3600 });
  if (!rl.allowed) return tooManyRequests(rl);

  // Founding a club is publishing: Terms, a verified school email, no
  // restriction in force. This route already demanded school_verified further
  // down (the `school_unverified` refusal below), so for an unrestricted
  // officer `requireCanPublish` asks for nothing new — it just moves the
  // restriction half up to where the Terms gate already stood, and matches
  // what PATCH /api/orgs/[slug] now does.
  //
  // Worth stating because there is no second layer: the wave's migration adds
  // no AND for `public.orgs`, and the proxy's 403 on non-GET /api/* is the fast
  // path, not the wall. A banned officer is stopped here or nowhere.
  const gate = await requireCanPublish(user.id);
  if (gate) return gate;

  let body: CreateBody;
  try {
    body = (await req.json()) as CreateBody;
  } catch {
    return fail(400, "invalid_json", "Invalid JSON");
  }

  const handle = typeof body.handle === "string" ? body.handle.trim().toLowerCase() : "";
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const description = typeof body.description === "string" ? body.description.trim() : "";
  // The club's background (Oct 22, 2026): one of the pickers' backgrounds
  // (src/lib/orgs/backdrops.ts, the one list), the default when none is
  // sent. A key the pickers don't offer is a 400 (it used to become the
  // default without a word), "cream" included: it is never offered again.
  let backdrop: Backdrop["key"] = DEFAULT_BACKDROP;
  if (body.backdrop_preset !== undefined) {
    if (!isPickableBackdrop(body.backdrop_preset)) {
      return fail(400, "invalid_backdrop", "Pick one of the backgrounds.");
    }
    backdrop = body.backdrop_preset;
  }
  // Asset values must be our own R2 keys or Supabase-hosted URLs — never an
  // arbitrary third-party URL that the asset proxy would then redirect to.
  const logoUrl = normalizeOrgAssetInput(body.logo_url ?? null);
  const bannerUrl = normalizeOrgAssetInput(body.banner_url ?? null);
  if (logoUrl === undefined || bannerUrl === undefined) {
    return fail(400, "invalid_asset", "Invalid logo_url or banner_url");
  }

  // New clients send `join_policy`; deployed ones still send `is_public`
  // (campus-home.tsx:899). Same mapping the trigger uses for a legacy insert.
  let joinPolicy: JoinPolicy = "open";
  if (body.join_policy !== undefined) {
    if (!isJoinPolicy(body.join_policy)) {
      return fail(400, "invalid_join_policy", "Pick who can join: anyone, by request, or by invite.");
    }
    joinPolicy = body.join_policy;
  } else if (body.is_public === false) {
    joinPolicy = "request";
  }

  let audience: OrgAudience = "both";
  if (body.audience !== undefined) {
    if (!isOrgAudience(body.audience)) {
      return fail(400, "invalid_audience", "Pick who the club is open to.");
    }
    audience = body.audience;
  }

  // Club kinds (Dec 10, 2026): the new form always sends 1 or 2; an older
  // client sends none and the club starts with no kinds (tags '{}'). Public
  // on the club; stored in orgs.tags, checked here and nowhere else.
  const kindsParse = parseClubKindsBody(body.kinds);
  if (!kindsParse.ok) return fail(400, kindsParse.code, kindsParse.error, { field: "kinds" });

  // Org creation is gated on school-verified status. Unverified accounts can
  // still join existing orgs but can't spawn new ones — keeps the directory
  // from being polluted by drive-by signups.
  const service = createSupabaseServiceClient();
  const { data: viewerRow } = await service
    .from("users")
    .select("school_verified, open_access, school, school_system, campus_id")
    .eq("id", user.id)
    .maybeSingle();
  // Kept, though `requireCanPublish` above now refuses an unverified account
  // first with the shared `school_email_required` code. This still guards the
  // case the gate can't see — the row missing entirely — and it costs nothing,
  // since the read below is needed for the campus stamp either way.
  if (!viewerRow || !hasVibeAccess(viewerRow)) {
    return fail(
      403,
      "school_unverified",
      "Verify your school email before you start a club. (Profile → School verification.)",
    );
  }
  // D8 (Franky, Dec 6, 2026; built Dec 10): whoever runs a club has
  // confirmed a school email. Join first (`open_access`) lets an account post
  // and join, not start a club. 403 school_email_required with the link to
  // confirm it, before anything is written; the database refuses the owner
  // row too (20261210150000), mapped below.
  if (!isSchoolEmailConfirmed(viewerRow)) {
    return NextResponse.json(selfRefusalBody(), { status: OFFICER_EMAIL_STATUS });
  }
  const creatorSystem: SchoolSystem | null = isSchoolSystem(viewerRow.school_system)
    ? viewerRow.school_system
    : null;

  // The owner has to be able to join their own org (spec §3.5 step 8). A
  // creator with no verified university may only pick "both": either concrete
  // audience would exclude them the moment they verified the other one.
  if (audience !== "both" && audience !== creatorSystem) {
    return fail(400, "audience_excludes_owner", audienceExcludesOwnerMessage(creatorSystem));
  }

  if (!HANDLE_RE.test(handle)) {
    return fail(
      400,
      "invalid_handle",
      "Handle must be 3–31 chars, lowercase letters/numbers/_- starting with a letter or digit",
    );
  }
  if (name.length < 2 || name.length > 50) {
    return fail(400, "invalid_name", "Name must be 2–50 characters");
  }
  if (description.length > 400) {
    return fail(400, "invalid_description", "Description must be 400 characters or fewer");
  }
  // A club's name and description are published text, read by the whole
  // campus and carried into search, Discover and every event card — so the
  // word filter applies here exactly as it does to a post
  // (src/app/api/posts/[id]/comments/route.ts:245). Length first, filter
  // second, and `field` so the create form can point at the input that was
  // refused. The matched word is never echoed.
  if (!checkText(name).ok) return contentBlockedResponse("name");
  if (description && !checkText(description).ok) {
    return contentBlockedResponse("description");
  }

  // Campus stamp. An explicit campus wins (an Indianapolis student may be
  // founding the Kokomo chapter) but must be in the creator's own university;
  // otherwise inherit the creator's home campus. "" / null = campus-less,
  // which is now reachable by link only, never through a campus list.
  const rawCampus =
    body.campus_id !== undefined
      ? body.campus_id
      : body.campus !== undefined
        ? body.campus
        : undefined;
  let campusId: string | null = null;
  if (rawCampus === undefined) {
    campusId = allowedCampusId(viewerRow.campus_id, creatorSystem);
    if (!campusId) {
      // No home campus to inherit (or one outside the creator's university).
      // Refuse instead of minting an org that is listed nowhere and that no
      // deployed surface can give a campus to later — see the docblock.
      return fail(
        400,
        "campus_required",
        "Pick your campus in your profile before you start a club.",
      );
    }
  } else if (rawCampus !== null && rawCampus !== "") {
    const known = typeof rawCampus === "string" ? campusIdFromLegacyLabel(rawCampus) : null;
    if (!known) {
      const { status, body: errBody } = campusScopeError({
        kind: "forbidden",
        reason: "unknown_campus",
      });
      return NextResponse.json(errBody, { status });
    }
    campusId = allowedCampusId(known, creatorSystem);
    if (!campusId) {
      const { status, body: errBody } = campusScopeError({
        kind: "forbidden",
        reason: "campus_not_in_system",
      });
      return NextResponse.json(errBody, { status });
    }
  }
  // Dual-write the legacy label for one release (plan §5.5 step 4). Nothing
  // in `src/` reads `orgs.school` any more; it goes with the M3 cleanup.
  const school = legacyLabel(campusId, creatorSystem);

  // Reject duplicate handle up front for a clean error (the unique constraint
  // would also catch it but with a less friendly message).
  const { data: existing } = await service
    .from("orgs")
    .select("id")
    .eq("handle", handle)
    .maybeSingle();
  if (existing) {
    return fail(409, "handle_taken", "That handle is taken");
  }
  // A live setup link holds its handle (the club's view, wave 1), so the club
  // it makes gets the handle a founder gave its president. Before the
  // club-links migration is in, the read fails and nothing is held.
  const { data: held } = await service
    .from("club_links")
    .select("id")
    .eq("kind", "setup")
    .eq("club_handle", handle)
    .is("used_at", null)
    .is("off_at", null)
    .gt("expires_at", new Date().toISOString())
    .limit(1);
  if (held && held.length > 0) {
    return fail(409, "handle_taken", "That handle is taken");
  }

  // Create the org via service role. Three reasons:
  //  1. We already authenticated the user above and own the `owner_id`
  //     server-side — no RLS guard adds safety here.
  //  2. `join_policy`, `audience` and `campus_id` have no UPDATE/INSERT grant
  //     for `authenticated` (M1c, critic D3): the service role is the only
  //     writer by design.
  //  3. After INSERT, a user-session `.select()` runs through `orgs_select`,
  //     which hides a private org from non-members. The owner has no
  //     `org_members` row YET, so it would return null → a phantom 500.
  //
  // `is_public` is deliberately NOT sent: the `orgs_sync_join_policy` trigger
  // derives it from `join_policy` (spec §2.2).
  const { data: org, error: orgErr } = await service
    .from("orgs")
    .insert({
      handle,
      name,
      description,
      join_policy: joinPolicy,
      audience,
      backdrop_preset: backdrop,
      logo_url: logoUrl,
      banner_url: bannerUrl,
      owner_id: user.id,
      school,
      campus_id: campusId,
      ...(kindsParse.kinds ? { tags: kindsParse.kinds } : {}),
    })
    .select(
      "id, handle, name, description, logo_url, banner_url, is_public, backdrop_preset, verified, last_activity_at, links, philanthropy, school, campus_id, join_policy, audience, tags"
    )
    .single();
  // A new background offered before the database takes it (its CHECK, until
  // 20261026100000): a 409 that says so, as PATCH /api/orgs/[slug] answers.
  const refused = (orgErr ?? {}) as { code?: unknown; message?: unknown };
  if (refused.code === "23514" && String(refused.message ?? "").includes("orgs_backdrop_preset_check")) {
    console.warn("[orgs POST] the database refused a background; is 20261026100000 applied?");
    return fail(409, "backdrop_not_ready", "That background isn't ready yet. Pick another one for now.");
  }
  if (orgErr || !org) {
    console.error("[orgs POST insert org]", orgErr);
    return fail(500, "create_failed", "Couldn't start the club. Try again.");
  }

  // Service role for the rest — owner row + default channels need to land
  // even if RLS gets stricter later (M1c revoked `org_members` INSERT from
  // `authenticated` outright).
  const { error: memberErr } = await service.from("org_members").insert({
    org_id: org.id,
    user_id: user.id,
    role: "owner",
  });
  if (memberErr) {
    console.error("[orgs POST insert owner member]", memberErr);
    // Undo the club row too: a club with no owner and no rooms can't be run
    // or repaired by anyone (same rule as the rooms failure below).
    const { error: undoErr } = await service.from("orgs").delete().eq("id", org.id);
    if (undoErr) console.error("[orgs POST undo after owner failure]", undoErr);
    // The trigger's D8 refusal: the same answer as the check above.
    if (isOfficerEmailDbError(memberErr)) {
      return NextResponse.json(selfRefusalBody(), { status: OFFICER_EMAIL_STATUS });
    }
    return fail(500, "create_failed", "Couldn't start the club. Try again.");
  }

  // The club's rooms (chat rooms, wave 1; wave-1-contracts.md section 8):
  // `chat_repair_club` makes the Lounge, the Board and the Officers room and
  // gives the owner their rows. It runs after the owner's membership row, so
  // there is a member to give rows to.
  let roomsErr: unknown = null;
  try {
    const { error } = await service.rpc("chat_repair_club", { p_org: org.id });
    roomsErr = error;
  } catch (err) {
    roomsErr = err ?? new Error("chat_repair_club threw");
  }

  // "Missing schema" for this call means the function itself is missing (a
  // database without the rooms migration): PGRST202, or 42883 when
  // PostgREST's cache is stale. Both are `isMissingChatSchema` codes. A
  // 42703 or 42P01 can only come from inside a function that exists (its body
  // met a missing column or table): that club would get Lounge and Board from
  // the fallback below but no Officers room, so it is "any other failure".
  // An error without a code is judged by its message, as `isMissingChatSchema`
  // does, and only a missing FUNCTION counts.
  const roomsInfo = (roomsErr ?? {}) as { code?: unknown; message?: unknown };
  const roomsCode = typeof roomsInfo.code === "string" ? roomsInfo.code.trim().toUpperCase() : "";
  const roomsText = typeof roomsInfo.message === "string" ? roomsInfo.message.toLowerCase() : "";
  const noRepairFunction =
    isMissingChatSchema(roomsErr) &&
    (roomsCode === "PGRST202" ||
      roomsCode === "42883" ||
      (roomsCode === "" && roomsText.includes("function")));
  if (roomsErr && noRepairFunction) {
    // A database without the rooms migration (section 3.10): the two
    // channels this route made before it. Not fatal, as before.
    warnMissingChatSchemaOnce("orgs POST default rooms");
    const defaults = [
      { name: "general", position: 0, is_private: false },
      { name: "announcements", position: 1, is_private: false },
    ];
    const { error: channelsErr } = await service.from("channels").insert(
      defaults.map((d) => ({
        org_id: org.id,
        type: "org_channel" as const,
        name: d.name,
        position: d.position,
        is_private: d.is_private,
      }))
    );
    if (channelsErr) {
      console.error("[orgs POST insert default channels]", channelsErr);
      // Non-fatal — the org exists, admins can create channels manually.
    }
  } else if (roomsErr) {
    // A club without its rooms is not kept: nobody could post in it and the
    // owner would hold a handle they cannot use. Its rows go with it
    // (membership and any room cascade from the club).
    console.error("[orgs POST default rooms]", roomsErr);
    const { error: undoErr } = await service.from("orgs").delete().eq("id", org.id);
    if (undoErr) {
      console.error("[orgs POST default rooms] the club could not be deleted again", org.id, undoErr);
    }
    return fail(500, "create_failed", "Couldn't start the club. Try again.");
  }

  return NextResponse.json({ ok: true, org }, { status: 201 });
}
