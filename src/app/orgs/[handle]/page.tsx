import { notFound } from "next/navigation";
import Link from "next/link";

import type { SupabaseClient } from "@supabase/supabase-js";

import { Arrow } from "@/components/brand/Arrow";
import { LoadFailed } from "@/components/feedback/LoadFailed";
import { chatDesktopFor } from "@/lib/chat/flag-desktop-server";
import { clubSetupPath } from "@/lib/club-links/redeem";
import { loadClubSetup } from "@/lib/club-links/setup";
import { MobileTabBar } from "@/components/mobile/MobileTabBar";
import { OrgMenu } from "@/components/orgs/OrgMenu";
import { visibleClubPosts } from "@/lib/club-routes/club-posts";
import { backdropCss, DEFAULT_BACKDROP } from "@/lib/orgs/backdrops";
import { isMissingColumnError } from "@/lib/db/missing-column";
import {
  loadRestrictedAuthors,
  readClubPostsForViewer,
} from "@/lib/club-routes/club-posts-read";
import { rsvpCampusDecision } from "@/lib/iu/campus-request";
import { campusRowById, isSharedCampus } from "@/lib/iu/campuses";
import { requireNotRestricted } from "@/lib/moderation/access";
import { clubPageMetadata } from "@/lib/og/club-card-content";
import { orgAssetProxyUrl } from "@/lib/org-asset-url";
import { NO_BOARD, loadBoardFacts } from "@/lib/orgs/board-facts";
import { loadFollowerCount, loadViewerFollow, publicMemberCount } from "@/lib/orgs/following";
import {
  boardCardView,
  joinPolicyNotice,
  keepFollowingDefault,
  type OrgDisplayState,
  type OrgRelation,
} from "@/lib/orgs/join-copy";
import {
  isOfficer,
  isSettingsOfficer,
  orgJoinState,
  SIGNED_OUT,
  visibleInviterFirstName,
  type JoinPolicy,
  type OrgAudience,
} from "@/lib/orgs/join-state";
import { loadViewerOrgContext } from "@/lib/orgs/membership";
import { storedMeetingTime } from "@/lib/orgs/meeting-time";
import { storedMeetingDay, storedMeetingPlace, storedMeetingStart } from "@/lib/orgs/meeting-schedule";
import { headerCount, loadOfficerCounts, needsYouText, type OfficerCounts } from "@/lib/orgs/officer-counts";
import { loadMutedOrgSet } from "@/lib/orgs/org-mutes";
import { withPostMediaUrls } from "@/lib/post-media-url";
import { agoLabel } from "@/lib/otto/desk";
import { isClubPostDeleteRole } from "@/lib/posts/viewer-can-delete";
import { loadHiddenUsers } from "@/lib/safety/hidden-users";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

import { BoardSection, ChannelsSection } from "./ChannelsSection";
import { ClubAppFrame, showsAppFrame } from "./club-frame";
import { AboutDetails } from "./club-page/AboutDetails";
import { ClubCampusBar } from "./club-page/ClubCampusBar";
import { ClubCover, ClubHeader, LockGlyph } from "./club-page/ClubHeader";
import { ClubEventsProvider } from "./club-page/ClubEventsProvider";
import { ClubToolsLauncher } from "./club-page/ClubToolsLauncher";
import type { ArcClub } from "./club-page/ClubToolsLauncherCards";
import { ClubToolsTrayRow } from "./club-page/ClubToolsTray";
import { MembershipBox } from "./club-page/MembershipBox";
import { ClubSwitchSync } from "./club-page/ClubSwitchSync";
import { MoreAboutUs } from "./club-page/MoreAboutUs";
import {
  EditPageButton,
  RowClubToolsButton,
  RowPostButton,
  SharePageButton,
} from "./club-page/OfficerActions";
import { SwitchChevron } from "./club-page/SwitchChevron";
import { ClubToolsCard, NeedsYouLine } from "./club-page/ToolsCard";
import type { ClubPageOrg } from "./club-page/types";
import { clubKindsOf } from "@/lib/profile/club-kinds";
import { UpNext } from "./club-page/UpNext";
import VerifiedWatch from "./club-page/VerifiedWatch";
import { OrgContent } from "./OrgContent";
import { OrgEventsSection } from "./OrgEventsSection";
import { OrgPastEvents } from "./OrgPastEvents";
import { type OrgPostItem, OrgPostsList } from "./OrgPostsList";
import { OrgProfileJoinButton } from "./join-button";

type Params = { params: Promise<{ handle: string }> };

const DORMANT_MS = 60 * 24 * 60 * 60 * 1000;

type OrgProfile = ClubPageOrg;

/** The column wave 2 adds (migration 20261023100000); read with a fallback. */
const MEETING_TIME = "meeting_time";
/** The meeting schedule as fields (the Clubs tab, migration 20261208100000); read with a fallback. */
const SCHEDULE_COLUMNS = ["meeting_day", "meeting_start_min", "meeting_place"] as const;
const ORG_COLUMNS: string =
  "id, handle, name, description, logo_url, banner_url, backdrop_preset, verified, links, philanthropy, last_activity_at, created_at, join_policy, audience, hidden_at, campus_id, tags";

/** The club row as the page reads it (`ORG_COLUMNS`, plus `meeting_time` and the schedule). */
type OrgRow = {
  id: string;
  handle: string;
  name: string;
  description: string | null;
  logo_url: string | null;
  banner_url: string | null;
  backdrop_preset: string | null;
  verified: boolean | null;
  links: unknown;
  philanthropy: string | null;
  /** Public club kinds live here (Dec 10, 2026); old rows may hold other tags. */
  tags: unknown;
  last_activity_at: string | null;
  join_policy: string;
  audience: string;
  hidden_at: string | null;
  campus_id: string | null;
  meeting_time?: unknown;
  meeting_day?: unknown;
  meeting_start_min?: unknown;
  meeting_place?: unknown;
};

type PostRow = {
  id: string;
  type: "post";
  content: string;
  media_url: string | null;
  media_thumbnail_url: string | null;
  created_at: string;
  /** Stamped by the database when a published post's text changes. */
  edited_at: string | null;
  user: { id: string; handle: string; name: string; avatar_url: string | null } | null;
};

export async function generateMetadata({ params }: Params) {
  const { handle } = await params;
  const service = createSupabaseServiceClient();
  const { data: org } = await service
    .from("orgs")
    .select("name, description, is_public, hidden_at")
    .eq("handle", handle)
    .maybeSingle();
  // The preview tags are set here too, so a shared club link unfurls as the
  // club's own card (feature report 3, #15) and a missing or hidden club as
  // the plain one, never as its tab title. Since Oct 23, 2026 (wave 3, B2)
  // a visible club's link carries the club's own picture: this names none
  // for it, so Next uses the segment's opengraph-image.tsx and
  // twitter-image.tsx; a hidden or missing club names the site's picture on
  // both cards, so the club's never reaches it (club-card-content.ts, tested).
  return clubPageMetadata(org);
}

export default async function OrgProfilePage({ params }: Params) {
  const { handle } = await params;
  const service = createSupabaseServiceClient();

  const readOrg = (withMeetingTime: boolean, withSchedule: boolean) =>
    service
      .from("orgs")
      .select(
        `${ORG_COLUMNS}${withMeetingTime ? `, ${MEETING_TIME}` : ""}${withSchedule ? `, ${SCHEDULE_COLUMNS.join(", ")}` : ""}`,
      )
      .eq("handle", handle)
      .maybeSingle();
  // A database without "when it meets" yet reads the club as before; the
  // line then shows nothing and Edit page leaves its field out (C8). The
  // same for the schedule's day, time and place (20261208100000): without
  // them the chip shows the free line and Edit page leaves them out. One
  // missing set at a time, so either can arrive first.
  let meetingTimeReady = true;
  let meetingScheduleReady = true;
  let { data: orgData, error: orgErr } = await readOrg(true, true);
  for (let tries = 0; orgErr && tries < 2; tries++) {
    if (meetingScheduleReady && isMissingColumnError(orgErr, SCHEDULE_COLUMNS)) meetingScheduleReady = false;
    else if (meetingTimeReady && isMissingColumnError(orgErr, [MEETING_TIME])) meetingTimeReady = false;
    else break;
    ({ data: orgData, error: orgErr } = await readOrg(meetingTimeReady, meetingScheduleReady));
  }
  // A failed read is a 404, as it always was; now it is logged too.
  if (orgErr) console.error("[orgs/[handle] page org]", orgErr);
  const orgRaw = orgData as unknown as OrgRow | null;
  if (!orgRaw) notFound();

  const orgId = orgRaw.id as string;
  const joinPolicy = orgRaw.join_policy as JoinPolicy;
  const audience = orgRaw.audience as OrgAudience;
  const hiddenAt = (orgRaw.hidden_at as string | null) ?? null;
  const campusId = (orgRaw.campus_id as string | null) ?? null;

  // Viewer relationship: the one join decision every surface renders
  // (`orgJoinState`), so the button never offers a door the join route
  // refuses. Their follow row is read alongside it.
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  // Signed in on a computer, the page sits in the app frame, the left menu
  // beside it (club-frame.tsx). A visitor and a phone get it as before.
  const framed = !!user && (await showsAppFrame());
  const [ctx, followRes] = user
    ? await Promise.all([
        loadViewerOrgContext(service, orgId, user.id),
        loadViewerFollow(service, orgId, user.id),
      ])
    : [null, null];
  const decision = ctx
    ? orgJoinState({
        org: {
          join_policy: joinPolicy,
          audience,
          hidden_at: hiddenAt,
          campus_id: campusId,
        },
        viewer: ctx.viewer,
        role: ctx.role,
        pendingInvite: ctx.pendingInvite,
        pendingRequest: ctx.pendingRequest,
        // Removed members see "Request to join", not "Join" (S67 sec wave 2).
        removed: ctx.removed,
        // Turned down in the last two weeks: "Not this time" (Oct 22, 2026).
        declinedAt: ctx.ok ? ctx.declinedAt : null,
      })
    : null;

  // A hidden club does not exist to anyone outside it: signed out, a failed
  // membership read, or a student who isn't a member all get the same 404 as
  // a handle that was never registered. Members and platform admins see it.
  if (hiddenAt && (!ctx || !ctx.ok || decision?.state === "not_found")) notFound();

  const viewerRole = ctx?.ok ? ctx.role : null;
  // `not_found` can't reach here (the gate above). A failed membership read
  // has no standing to show, so the page then speaks only about the club
  // itself, the way it does to a signed-out visitor.
  const displayState: OrgDisplayState =
    ctx?.ok && decision && decision.state !== "not_found" ? decision.state : SIGNED_OUT;
  // What the header, chips, banner and channels card render. Null when the
  // membership read failed: a member must never be shown the door. A failed
  // FOLLOW read renders Follow, which is safe because POST /follow is
  // idempotent.
  const relation: OrgRelation | null =
    user && !ctx?.ok
      ? null
      : {
          handle: orgRaw.handle as string,
          orgName: orgRaw.name as string,
          state: displayState,
          following:
            !!viewerRole || (!!followRes && followRes.ok && followRes.row !== null),
          role: viewerRole,
          reason: decision?.reason ?? null,
          audience,
          joinPolicy,
          askAgainAt: decision?.askAgainAt ?? null,
        };
  const invite =
    relation?.state === "invited" && ctx?.pendingInvite ? ctx.pendingInvite : null;

  // Away from home (S67 wave 4): the club's campus isn't the viewer's HOME
  // campus. `ctx.viewer` is the users row `loadViewerOrgContext` already
  // read, so this costs no query; `rsvpCampusDecision` is the RSVP route's
  // own rule (both campuses known and different, the club visiting rule),
  // so the cards turn RSVP off exactly where PUT /rsvp answers 403
  // `campus_visiting`. Visiting, Back returns to the campus the student was
  // browsing. A failed membership read counts as home: RSVP stays live and
  // the route's refusal is what the card shows. A club with no campus leaves
  // each event to its creator's campus, which only the route knows.
  const awayFromHome =
    !!ctx?.ok &&
    rsvpCampusDecision({
      orgCampusId: campusId,
      creatorCampusId: null,
      viewerCampusId: ctx.viewer.campus_id,
    }) === "campus_visiting";
  // Members keep their clubs wherever home is, so only a non-member's RSVP
  // turns off (the route makes the same exemption).
  const visiting = awayFromHome && !viewerRole;
  const visitedCampusId = awayFromHome ? (campusRowById(campusId)?.id ?? null) : null;
  const backHref = visitedCampusId
    ? `/campus?${new URLSearchParams({ tab: "orgs", campus: visitedCampusId })}`
    : "/campus?tab=orgs";

  // Recent posts. Always fetched, whatever the join policy: the public
  // profile is meant to give visitors the context they need to decide
  // whether to follow or join. Channel content stays members-only.
  // Clips are backlogged, so `type='clip'` rows are filtered out.
  // A query error is not an empty org: it renders as the failure line below,
  // never as "Nothing posted to the club yet."
  //
  // THE SERVICE ROLE READS THIS LIST, so no policy runs on it. Every other
  // surface leans on `posts_select_authenticated` — `status='published' AND
  // removed_at IS NULL AND user_visible(user_id) …` — and this one is the
  // page that has to write that policy out by hand, or it becomes the one
  // place a post a moderator took down keeps showing, to signed-out visitors
  // included (plan §Database: "and via service-role routes checking the
  // same"). `status` and `removed_at` are filtered here; the author's
  // restriction is checked right after the read, because it lives in another
  // table. A removed post is dropped for its AUTHOR too: this grid has no
  // "Removed by Vibe moderators" notice to carry, and the author is told on
  // their own profile and in the feed, which do.
  //
  // Owners and admins get "Delete post" on every one of the club's posts
  // (S68 officer tools, C3/C5), unless a suspension or ban is in force: the
  // same role rule and restriction check DELETE /api/posts/[id] makes
  // (clubOfficerMayDelete), so the button and the route agree. Only an owner
  // or admin pays for the read; a failed one shows no button.
  //
  // The owner and officers also get their numbers (the club's view, wave 2,
  // C7): pending requests and this week's new followers, for the needs-you
  // line and the Club tools card. The request count leaves out anyone in a
  // block pair with the officer, as their own requests list does; when that
  // block read fails, the numbers aren't read at all (null: no line, no
  // count), rather than count a request the list would hide.
  const officerView = isSettingsOfficer(viewerRole);
  // Server-rendered per request; intentional Date.now() read.
  const nowMs = Date.now(); // eslint-disable-line react-hooks/purity
  const [memberRes, followerCount, clubPosts, invitedByName, officerMayDeletePosts, boardFacts, mutedRes, setup, officerCounts, desktopChat] = await Promise.all([
    service
      .from("org_members")
      .select("user_id", { count: "exact", head: true })
      .eq("org_id", orgId),
    loadFollowerCount(service, orgId),
    // A block hides the posts a person WROTE, club posts included (ruling 13):
    // RLS does it on every cookie-client surface, so this service-role grid
    // does it by hand, inside the query, before the limit (signed out,
    // nobody). `removed_at` lands with the moderation migration; the read
    // falls back to the old one on a deploy that doesn't have it yet.
    readClubPostsForViewer(
      service,
      supabase,
      user?.id ?? null,
      orgId,
      "id, type, content, media_url, media_thumbnail_url, created_at, edited_at, user:user_id(id, handle, name, avatar_url)",
    ),
    user && invite?.invited_by
      ? loadInviterFirstName(service, supabase, invite.invited_by, user.id)
      : Promise.resolve(null),
    user && isClubPostDeleteRole(viewerRole)
      ? requireNotRestricted(user.id).then(
          (gate) => gate === null,
          () => false,
        )
      : Promise.resolve(false),
    // The Board card's facts (club model). Nothing to ask while the
    // membership read failed: that page shows no card and no menu.
    relation
      ? loadBoardFacts(service, supabase, {
          orgId,
          hidden: !!hiddenAt,
          viewerId: user?.id ?? null,
          isMember: !!viewerRole,
          following: relation.following,
          removed: !!ctx?.removed,
        })
      : Promise.resolve(NO_BOARD),
    // The ⋯ menu's Mute / Unmute. A failed read reads as not muted: a second
    // mute is harmless (the route answers `already`).
    user && ctx?.ok ? loadMutedOrgSet(supabase, user.id, [orgId]) : Promise.resolve(null),
    // The setup list's progress, for the owner and officers only (the club's
    // view, wave 1): null for a club no setup link made, or a failed read,
    // and then the "Finish setting up" line simply doesn't show.
    isSettingsOfficer(viewerRole)
      ? loadClubSetup(service, {
          id: orgId,
          logo_url: (orgRaw.logo_url as string | null) ?? null,
          banner_url: (orgRaw.banner_url as string | null) ?? null,
          description: (orgRaw.description as string | null) ?? null,
        })
      : Promise.resolve(null),
    user && officerView ? loadOfficerNumbers(service, supabase, orgId, user.id, nowMs) : Promise.resolve(null),
    // The Campus bar's Chat pill hides when the `chat_desktop` switch is on
    // for this student, as on Campus (campus/page.tsx). Asked only in the
    // app frame, the one place the bar is mounted (PLAN-5, Oct 22, 2026).
    user && framed ? chatDesktopFor(user.id) : Promise.resolve(false),
  ]);
  const { posts: postsRes, blocked: blockedAuthors } = clubPosts;
  if (memberRes.error) {
    console.error("[orgs/[handle] page member count]", memberRes.error);
  }

  const lastMs = orgRaw.last_activity_at ? Date.parse(orgRaw.last_activity_at) : null;
  // Only the club's officers are ever told it is dormant (C12; walk R17,
  // Dec 10, 2026): everyone else's page never carries the flag at all.
  const dormant =
    officerView && !orgRaw.verified && lastMs !== null && nowMs - lastMs > DORMANT_MS;

  const orgHandle = orgRaw.handle as string;
  const org: OrgProfile = {
    id: orgId,
    handle: orgHandle,
    name: orgRaw.name as string,
    description: (orgRaw.description as string) ?? "",
    logo_url: orgAssetProxyUrl(orgHandle, orgRaw.logo_url as string | null, "logo"),
    banner_url: orgAssetProxyUrl(
      orgHandle,
      orgRaw.banner_url as string | null,
      "banner",
    ),
    join_policy: joinPolicy,
    audience,
    hidden: !!hiddenAt,
    campus_id: campusId,
    verified: !!orgRaw.verified,
    backdrop_preset: (orgRaw.backdrop_preset as string) ?? DEFAULT_BACKDROP,
    links: Array.isArray(orgRaw.links)
      ? (orgRaw.links as Array<{ label: string; url: string }>)
      : [],
    philanthropy: (orgRaw.philanthropy as string) ?? "",
    // Only known club kinds (public): old non-kind tags never reach the page.
    tags: clubKindsOf(orgRaw.tags),
    meeting_time: storedMeetingTime(orgRaw.meeting_time) ?? "",
    meeting_day: storedMeetingDay(orgRaw.meeting_day),
    // A start only with a day (the database's own rule, read defensively).
    meeting_start_min:
      storedMeetingDay(orgRaw.meeting_day) === null ? null : storedMeetingStart(orgRaw.meeting_start_min),
    meeting_place: storedMeetingPlace(orgRaw.meeting_place),
    last_activity_at: (orgRaw.last_activity_at as string | null) ?? null,
    member_count: memberRes.error ? null : publicMemberCount(memberRes.count, viewerRole),
    // Exact for the owner and officers (even under 5), floored for everyone
    // else; null when the read failed.
    follower_count: headerCount(followerCount, officerView),
    dormant,
  };

  const campusRow = campusRowById(org.campus_id);
  const openToCampus = campusRow
    ? { name: campusRow.name, shared: isSharedCampus(campusRow) }
    : null;
  const notice = joinPolicyNotice({
    state: displayState,
    joinPolicy: org.join_policy,
    audience: org.audience,
    orgName: org.name,
    hidden: org.hidden,
  });

  const { data: postsData, error: postsReadErr } = postsRes;
  const allPostRows = ((postsData || []) as unknown as PostRow[]).map((p) =>
    withPostMediaUrls(p),
  );
  // `user_visible()` — the last piece of the policy the service-role read
  // above skipped. A paused or banned student's posts come off every other
  // surface for as long as the restriction lasts; they come off this one here.
  // A FAILED read is not "nobody is restricted": it renders as the failure
  // line, the same as a failed posts query, because "restriction unknown" has
  // to fail closed. Restricted students can't reach this page at all
  // (src/proxy.ts), so nobody is being hidden from themselves.
  const restrictedAuthors = await loadRestrictedAuthors(
    service,
    allPostRows.map((p) => p.user?.id).filter((id): id is string => !!id),
  );
  // Blocks (ruling 13) fail closed the same way: "block unknown" shows the
  // failure line, never a blocked author's post.
  const postsErr = !!postsReadErr || !restrictedAuthors.ok || !blockedAuthors.ok;
  const posts: PostRow[] =
    restrictedAuthors.ok && blockedAuthors.ok
      ? visibleClubPosts(allPostRows, {
          restricted: restrictedAuthors.ids,
          hiddenAuthors: blockedAuthors.ids,
        })
      : [];
  // When the club last posted to its page, for Up next's Thank-you step
  // (wave 3, Oct 23, 2026): a thank-you counts as done once the club has
  // posted after the event ended. The newest of the posts read above (the
  // read is newest first; the max is taken anyway); null when the club has
  // none, or when the read failed, so the step then still asks for one.
  const latestPostAt = postsErr
    ? null
    : allPostRows.reduce<string | null>(
        (newest, p) =>
          p.created_at && (!newest || Date.parse(p.created_at) > Date.parse(newest)) ? p.created_at : newest,
        null,
      );

  // The one list of backgrounds (src/lib/orgs/backdrops.ts, Oct 22, 2026):
  // "cream" and any unknown key paint the default.
  const backdrop = backdropCss(org.backdrop_preset);

  // The Announcement Board card: Open, Read the Board, Follow to read the
  // Board, Verify school email, or nothing (club model; `boardCardView`).
  const boardCard = relation
    ? boardCardView({
        state: relation.state,
        following: relation.following,
        boardId: boardFacts.boardId,
        boardReadable: boardFacts.boardReadable,
        followWouldRead: boardFacts.followWouldRead,
        verifyToRead: boardFacts.verifyToRead,
        orgName: org.name,
      })
    : null;
  // The ⋯ menu, for a signed-in viewer whose standing loaded. Not on a hidden
  // club seen from outside (a platform admin): there is nothing to mute.
  const menu =
    user && ctx?.ok && relation && relation.state !== "hidden" ? (
      <OrgMenu
        orgHandle={org.handle}
        orgName={org.name}
        role={viewerRole}
        muted={!!mutedRes?.ok && mutedRes.ids.has(orgId.toLowerCase())}
        keepFollowing={keepFollowingDefault(followRes?.ok ? followRes.row?.source : null)}
        // The club's switch, for members only (never next to a follower's
        // missing Board card: wave-2 repair, finding 15).
        boardReadersOn={viewerRole && boardFacts.boardId ? boardFacts.readersOn : null}
      />
    ) : null;

  // The owner and officers (C9): + Post and Club tools in the row under the
  // bio, the switch chevron, their two lines and, on a wide screen outside
  // the app frame, the Club tools card. Not + Post on a hidden club. The
  // cover's corner is empty on every screen and Edit page lives in Club
  // settings and Club tools (PLAN-5, Oct 22, 2026; phones the same day). On
  // a phone the row's Club tools opens the tray under it (PLAN-6, Oct 23,
  // 2026: Franky's pick E, the Inline tray).
  const officerRole = officerView && (viewerRole === "owner" || viewerRole === "admin") ? viewerRole : null;
  // Out of the app frame the Club tools card is the page's own, beside the
  // club on a wide screen, as before; in it, Club tools come out of the right
  // edge when asked (ClubToolsLauncher, the Arc).
  const toolsInPage = !!officerRole && !framed;
  const needsYou = officerCounts ? needsYouText(officerCounts) : null;
  // "Report this club", in More about us. Signed out there is nobody to file
  // a report as, so the row stays off. `isOfficer` and not the club's
  // `owner_id`: the route refuses only the owner ("You can't report something
  // of your own"), but an officer reporting the club they help run is a
  // conversation with the other officers, not a report to Vibe.
  //
  // `ctx.ok` for the same reason the page renders no join button on a failed
  // membership read: `viewerRole` is null both for a stranger and for a read
  // that fell over, and on the second the club's own owner would be offered
  // a Report that can only come back "You can't report something of your
  // own" — the refusal every other surface is built to avoid. A failed read
  // already means this page speaks only about the club, so the row goes with
  // the rest.
  const reportable = user && ctx?.ok ? { id: org.id, viewerIsOwner: isOfficer(viewerRole) } : null;

  // `eventRequests`: requests to go waiting (Dec 11, 2026), so the phone's
  // tray, the computer's Arc and the Club tools card count them with the
  // join requests.
  const toolsCounts = {
    requests: officerCounts?.pendingRequests ?? null,
    eventRequests: officerCounts ? officerCounts.pendingEventRequests : null,
    members: org.member_count,
    followers: org.follower_count,
  };
  // The club as the phone's tray reads it (Oct 23, 2026): the same fields
  // the computer's Arc builds from its props (ClubToolsLauncher).
  const trayClub: ArcClub = {
    handle: org.handle,
    orgId: org.id,
    name: org.name,
    verified: org.verified,
    hidden: org.hidden,
    joinPolicy: org.join_policy,
    audience: org.audience,
    viewerId: user?.id ?? null,
  };

  // + Post (coral, first; not on a hidden club) and Edit page (mounted out
  // of sight: Club settings and Club tools open it), for the owner and
  // officers; Share page for everyone, but a hidden club has no page to
  // share. One copy of each, for the phone's tray row and everyone else's.
  const postButton =
    officerRole && !org.hidden ? (
      <RowPostButton
        orgId={org.id}
        orgHandle={org.handle}
        orgName={org.name}
        logoUrl={org.logo_url}
        verified={org.verified}
        viewerRole={officerRole}
        boardId={boardFacts.boardId}
      />
    ) : null;
  const editPageButton = officerRole ? (
    <EditPageButton
      orgId={org.id}
      orgHandle={org.handle}
      orgName={org.name}
      // The Look section and the Name field (Oct 22, 2026).
      initialName={org.name}
      initialBackdrop={org.backdrop_preset}
      logoUrl={org.logo_url}
      bannerUrl={org.banner_url}
      hidden={org.hidden}
      openToCampus={openToCampus}
      joinPolicy={org.join_policy}
      audience={org.audience}
      initialDescription={org.description}
      initialLinks={org.links ?? []}
      initialPhilanthropy={org.philanthropy}
      initialKinds={org.tags}
      initialMeetingTime={org.meeting_time}
      meetingTimeReady={meetingTimeReady}
      initialMeetingDay={org.meeting_day}
      initialMeetingStart={org.meeting_start_min}
      initialMeetingPlace={org.meeting_place}
      meetingScheduleReady={meetingScheduleReady}
    />
  ) : null;
  // Share page opens the Share sheet (wave 3, B2, Oct 23, 2026): the club's
  // link picture, Send it, Copy link and, for the owner and officers, the
  // table card. `viewer` picks the sheet's words and that last row.
  const shareButton = org.hidden ? null : (
    <SharePageButton
      orgHandle={org.handle}
      orgName={org.name}
      compact={!officerRole || !framed}
      viewer={officerRole ? "officer" : viewerRole ? "member" : "visitor"}
    />
  );

  const page = (
    <main
      className={user ? "vibe-tabbar-page vibe-mobile-safe-top" : "vibe-mobile-safe-top"}
      // Painted through `--club-backdrop` so Edit page's Look section can
      // repaint the page live while an officer picks (and put it back on
      // Cancel). `data-club-backdrop` is how it finds this element.
      data-club-backdrop=""
      style={{
        minHeight: "100vh",
        ["--club-backdrop" as string]: backdrop,
        background: "var(--club-backdrop)",
        backgroundAttachment: "fixed",
        fontFamily: "var(--font-body)",
      }}
    >
      {/* Campus's own top bar, Orgs lit (Franky's pick A, Oct 22, 2026):
          the way back to Campus on a computer. <main> is the middle column,
          so the bar spans it edge to edge, above the club's column, and
          scrolls with the page as on Campus. Outside the night island: it
          wears the school's colours and the app's own theme, as on Campus.
          Only in the frame, and the CSS shows it only from 900px; under
          that the page keeps its own top, "Return to Clubs". */}
      {framed ? <ClubCampusBar visitedCampusId={visitedCampusId} hideChat={desktopChat} /> : null}
      <div
        // Dark in Light and Night alike (the club's own backdrop), so the
        // page's content takes Night's tokens as an island (globals.css).
        // The island stops here, not at <main>, so the phone tab bar below
        // keeps the app's own theme, cream in Light, as on every other page
        // (review F4). In the app frame the island is the middle column
        // only: the left menu keeps the app's theme. One centred column;
        // outside the frame, the owner and officers get room for the Club
        // tools column on a wide screen (in it, globals.css keeps theirs at
        // 760 from 900px up: their tools come out of the right edge).
        // `vb-night` tells the shared buttons (vibe-button.css) the same.
        className="vibe-org-shell vibe-night-island vb-night"
        // The Club tools planet is on the right edge: the cover keeps clear.
        data-club-tools={framed && officerRole ? "" : undefined}
        style={{
          maxWidth: officerRole ? 1100 : 760,
          margin: "0 auto",
          padding: "0 24px 64px",
          color: "var(--charcoal)",
        }}
      >
        <TopNav signedIn={!!user} backHref={backHref} />

        <ClubCover org={org} />

        <div className="vibe-club-layout" data-tools={toolsInPage ? "true" : undefined}>
          <div style={{ minWidth: 0 }}>
            <ClubHeader
              org={org}
              invited={relation?.state === "invited"}
              // The row's own line says the rule for anyone signed in outside
              // the club; members, officers and signed-out visitors (whose
              // line only says "Sign in") keep the chip (cohesion 2.4).
              showJoinChip={
                !!officerRole ||
                relation?.state === "member" ||
                relation?.state === "hidden" ||
                relation?.state === "signed_out"
              }
              // Officers only (C12): the people who can wake the club up.
              showDormant={!!officerRole}
              menu={menu}
              switcher={officerRole ? <SwitchChevron /> : null}
              moreAboutUs={
                <MoreAboutUs reportable={reportable}>
                  {/* Officers only, as the header's chip (walk R17). */}
                  <AboutDetails org={org} showDormant={!!officerRole} />
                </MoreAboutUs>
              }
            />

            {/* One row. Everyone else: the join control, then Share page.
                The owner and officers (PLAN-5, Oct 22, 2026; phones the same
                day): + Post (coral, first; not on a hidden club), then on a
                phone Club tools and the share square, on a computer Share
                page and Club tools (the CSS hides that from 1024px, where the
                Arc's planet shows). A hidden club has no page to share.
                Edit page is mounted once, out of sight (globals.css): Club
                settings and Club tools open it, by the opener or ?edit=1.
                On a phone (PLAN-6, Oct 23, 2026) the officers' Club tools is
                a toggle and the tools open in a tray right under the row,
                in the page, pushing what follows down (ClubToolsTray.tsx). */}
            {officerRole && !framed ? (
              <ClubToolsTrayRow
                before={
                  <>
                    {postButton}
                    {editPageButton}
                  </>
                }
                after={shareButton}
                club={trayClub}
                counts={toolsCounts}
              />
            ) : officerRole ? (
              <div className="vibe-club-actions">
                {postButton}
                {editPageButton}
                {shareButton}
                <RowClubToolsButton orgHandle={org.handle} />
              </div>
            ) : relation ? (
              // Everyone else (Dec 9, 2026, cohesion 2.4): one row with one
              // key, the way in first, then Follow and Share page, and one
              // plain line under it. A member gets a status line. Following
              // and joining stay two things (Franky, Oct 22, 2026).
              <MembershipBox
                relation={relation}
                invite={
                  invite
                    ? { id: invite.id, expiresAt: invite.expires_at, inviterFirstName: invitedByName }
                    : null
                }
                follow={<OrgProfileJoinButton relation={relation} />}
                share={shareButton}
              />
            ) : (
              <div className="vibe-club-actions">
                <div className="vibe-club-join">
                  <LoadFailed tone="dark" failure={{ message: "Couldn't load your membership. Try again." }} />
                </div>
                {shareButton}
              </div>
            )}

            {setup && !setup.complete ? (
              <FinishSetupLine href={clubSetupPath(org.handle)} done={setup.done} total={setup.total} />
            ) : null}
            {officerRole && needsYou ? (
              <NeedsYouLine
                handle={org.handle}
                text={needsYou}
                // Join requests and requests to go both open Requests (Dec 11, 2026).
                requests={(officerCounts?.pendingRequests ?? 0) + (officerCounts?.pendingEventRequests ?? 0)}
              />
            ) : null}

            {/* The hidden-club line; the "Officers approve members" notice is
                the row's own line now (MembershipBox). */}
            {notice && org.hidden ? <JoinPolicyNotice text={notice} /> : null}

            {/* "Verified." news for the officers of a club Vibe has just
                verified (batch A2's component; it draws nothing otherwise). */}
            <VerifiedWatch handle={org.handle} verified={org.verified} isOfficer={!!officerRole} />

            {/* Up next and the Events tab read one list, fetched once. */}
            {/* Signed out, no events read at all (walk R22): the route would answer 401. */}
            <ClubEventsProvider orgId={org.id} rsvpAtHomeOnly={visiting} renderKey={nowMs} signedIn={!!user}>
              {/* The club's id and handle, so the officers' past read runs
                  even with nothing coming up: a thank-you is still owed the
                  morning after the club's only event (integration, Oct 23,
                  2026). */}
              <UpNext
                officerHint={!!officerRole && !org.hidden}
                canPostEvents={org.verified}
                latestPostAt={latestPostAt}
                orgId={org.id}
                orgHandle={org.handle}
              />
              <OrgContent
                posts={
                  postsErr ? (
                    <PostsFailed />
                  ) : posts.length > 0 ? (
                    <PostsSection
                      posts={posts}
                      org={org}
                      viewerId={user?.id ?? null}
                      officerMayDelete={officerMayDeletePosts}
                      nowMs={nowMs}
                    />
                  ) : (
                    <EmptyContent />
                  )
                }
                events={
                  <>
                    <OrgEventsSection
                      orgId={org.id}
                      orgName={org.name}
                      orgHandle={org.handle}
                      orgVerified={org.verified}
                      viewerRole={viewerRole}
                    />
                    {/* Event check-in (Oct 19 2026, contract 4.6): events that
                        ended in the last 30 days, "N were there" and the
                        officers' "Who came". Draws nothing when there are none. */}
                    {/* Signed out it would only meet a 401 and draw nothing (walk R22). */}
                    {user ? <OrgPastEvents orgId={org.id} orgHandle={org.handle} officer={isSettingsOfficer(viewerRole)} /> : null}
                  </>
                }
                board={
                  <>
                    {boardCard && relation ? <BoardSection card={boardCard} relation={relation} /> : null}
                    <ChannelsSection orgHandle={org.handle} relation={relation} />
                  </>
                }
              />
            </ClubEventsProvider>
          </div>

          {toolsInPage ? (
            <aside className="vibe-club-aside">
              <ClubToolsCard handle={org.handle} {...toolsCounts} />
            </aside>
          ) : null}
        </div>
      </div>

      {/* Club tools on a computer, for the owner and officers: the little
          planet on the right edge; the tools float out of it (the Arc). */}
      {framed && officerRole ? (
        <ClubToolsLauncher
          handle={org.handle}
          orgId={org.id}
          orgName={org.name}
          verified={org.verified}
          hidden={org.hidden}
          joinPolicy={org.join_policy}
          audience={org.audience}
          counts={toolsCounts}
          viewerId={user?.id ?? null}
          // Tools open in place (Oct 22, 2026): the role decides the
          // owner-only controls; the setup list's fields one by one, so the
          // setup link's id never reaches the browser.
          role={officerRole}
          setup={{
            view: setup
              ? { steps: setup.steps, done: setup.done, total: setup.total, complete: setup.complete }
              : null,
            hasLogo: !!org.logo_url,
            hasBanner: !!org.banner_url,
          }}
        />
      ) : null}

      {/* This phone's remembered club follows the viewer's standing here. */}
      {user && ctx?.ok ? (
        <ClubSwitchSync
          handle={org.handle}
          name={org.name}
          logoUrl={org.logo_url}
          standingKnown
          officer={!!officerRole}
        />
      ) : null}

      {/* The phone tab bar, for signed-in viewers only: every tab is a
          signed-in surface, and a visitor keeps the page's own "Sign in".
          It is hidden above 899px, and it sits inside <main> so the
          `.vibe-tabbar-page:has([aria-modal])` rule can hide it while one
          of this page's inline dialogs is open. */}
      {user ? <MobileTabBar /> : null}
    </main>
  );

  // No right column in the frame: the officers' tools come out of the edge,
  // and everyone else has Up next, the club's link and More about us in the
  // page already. The left menu's Campus goes where the top bar's "Return
  // to Organizations" went (the visited campus's list, when visiting).
  if (!framed) return page;
  return <ClubAppFrame campusHref={backHref}>{page}</ClubAppFrame>;
}

/**
 * The inviter's first name for the invite banner, exactly as
 * `GET /api/orgs/[slug]` reads it: null when their account is gone, when the
 * viewer has them blocked or muted (critic A7), or when the blocked/muted read
 * failed (the banner then says "an officer" rather than risk the name).
 */
async function loadInviterFirstName(
  service: SupabaseClient,
  supabase: SupabaseClient,
  inviterId: string,
  viewerId: string,
): Promise<string | null> {
  const [inviterRes, hiddenRes] = await Promise.all([
    service.from("users").select("id, name").eq("id", inviterId).maybeSingle(),
    loadHiddenUsers(supabase, viewerId),
  ]);
  return visibleInviterFirstName(
    (inviterRes.data as { id: string; name: string | null } | null) ?? null,
    hiddenRes.ok ? new Set(hiddenRes.hidden.ids) : [inviterId],
  );
}

/**
 * The owner's and officers' numbers (C7), with the request count leaving out
 * everyone in a block pair with this officer (the requests list's BLOCKS
 * rule). Null when the block read fails: the page then shows no needs-you
 * line and no request count, rather than count someone the list hides.
 */
async function loadOfficerNumbers(
  service: SupabaseClient,
  supabase: SupabaseClient,
  orgId: string,
  viewerId: string,
  nowMs: number,
): Promise<OfficerCounts | null> {
  const hidden = await loadHiddenUsers(supabase, viewerId).catch((err: unknown) => ({ ok: false as const, error: err }));
  if (!hidden.ok) {
    console.error("[orgs/[handle] page officer blocks]", hidden.error);
    return null;
  }
  return loadOfficerCounts(service, orgId, nowMs, hidden.hidden.blocked);
}

/**
 * "Finish setting up · 2 of 6", under the buttons while a new club's setup
 * list has steps left (the club's view, wave 1; the officer bar it sat under
 * is gone in wave 2). Officers only. Theme tokens since wave 2 (the page is
 * a night island), the same look as before.
 */
function FinishSetupLine({ href, done, total }: { href: string; done: number; total: number }) {
  return (
    <Link
      href={href}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
        minHeight: 44,
        marginTop: 10,
        padding: "0 14px",
        borderRadius: 14,
        border: "1px solid rgba(var(--scrim-rgb),0.14)",
        background: "rgba(var(--scrim-rgb),0.06)",
        color: "var(--charcoal)",
        textDecoration: "none",
        fontSize: 14,
        fontWeight: 600,
      }}
    >
      <span
        aria-hidden
        style={{ width: 8, height: 8, borderRadius: 999, background: "var(--coral)", flexShrink: 0 }}
      />
      <span style={{ flex: 1, minWidth: 0 }}>
        Finish setting up{" "}
        <span style={{ color: "var(--ink-muted)", fontWeight: 500 }}>
          · {done} of {total}
        </span>
      </span>
      <Arrow direction="right" />
    </Link>
  );
}

/**
 * The page's top on a phone (Dec 9, 2026, cohesion 2.1): a plain back
 * chevron, as every other pushed screen has, instead of the old "vibe."
 * wordmark and a big "Return to Clubs" pill. A signed-out visitor, who came
 * from a link and has no Clubs to go back to, gets the wordmark home; the
 * row under the bio already holds their Sign in. In the app frame on a
 * computer globals.css hides this bar (the Campus bar does its job).
 */
function TopNav({ signedIn, backHref }: { signedIn: boolean; backHref: string }) {
  return (
    <nav
      className="vibe-club-topnav"
      aria-label="Club page"
      style={{ display: "flex", alignItems: "center", minHeight: 56, padding: "6px 0" }}
    >
      {signedIn ? (
        <Link
          href={backHref}
          aria-label="Back to Clubs"
          className="vibe-press"
          style={{
            width: 44,
            height: 44,
            marginLeft: -10,
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            borderRadius: 999,
            color: "var(--charcoal)",
            textDecoration: "none",
          }}
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
            <path d="M15 5l-7 7 7 7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </Link>
      ) : (
        <Link
          href="/"
          className="vibe-wordmark"
          style={{ color: "var(--charcoal)", textDecoration: "none", fontSize: 22 }}
        >
          vibe<span style={{ color: "var(--coral)" }}>.</span>
        </Link>
      )}
    </nav>
  );
}

/**
 * The line under the header on a hidden club. The text is
 * `joinPolicyNotice`'s. Theme tokens since Dec 9, 2026 (cohesion 2.12): the
 * old lavender glass is gone.
 */
function JoinPolicyNotice({ text }: { text: string }) {
  return (
    <div
      style={{
        marginTop: 14,
        display: "flex",
        alignItems: "center",
        gap: 10,
        color: "var(--ink-2)",
        fontSize: 13.5,
        lineHeight: "19px",
      }}
    >
      <span
        aria-hidden
        style={{
          width: 28,
          height: 28,
          borderRadius: 999,
          background: "rgba(var(--scrim-rgb),0.08)",
          border: "1px solid var(--hairline)",
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          color: "var(--ink-2)",
          flexShrink: 0,
        }}
      >
        <LockGlyph size={13} />
      </span>
      <div>{text}</div>
    </div>
  );
}

/**
 * The club's posts. The rows are drawn by OrgPostsList, a client file,
 * because each one carries a ⋯ menu with Report and the list listens for
 * `vibe:content-reported`; this server side only shapes them. The age is
 * worked out here, on the server, at the moment of the request ("2d", then
 * "Nov 3": the feed's short ages, `agoLabel`), so the HTML the server sends
 * and the client's first render say the same thing.
 *
 * No "Recent posts" card around them since Dec 9, 2026 (cohesion 2.2 and
 * 2.3): the tab already says Posts, and the rows sit on hairlines like the
 * feed's.
 */
function PostsSection({
  posts,
  org,
  viewerId,
  officerMayDelete,
  nowMs,
}: {
  posts: PostRow[];
  org: OrgProfile;
  viewerId: string | null;
  /** A current owner / admin with no restriction: Delete on every post. */
  officerMayDelete: boolean;
  nowMs: number;
}) {
  const items: OrgPostItem[] = posts.map((p) => {
    const at = p.created_at ? Date.parse(p.created_at) : NaN;
    return {
      id: p.id,
      content: p.content,
      media_url: p.media_url,
      date_label: Number.isFinite(at) ? agoLabel(at, nowMs) : "",
      edited: !!p.edited_at,
      // A club's post speaks as the club, alone (Franky, Dec 7, 2026;
      // src/lib/posts/club-voice.ts). These props are sent to every visitor,
      // signed-out ones included, so the officer's id, handle and name stay
      // here on the server; the list learns only whether the post is yours.
      mine: !!viewerId && p.user?.id === viewerId,
    };
  });
  return (
    <OrgPostsList
      posts={items}
      orgId={org.id}
      orgName={org.name}
      orgLogoUrl={org.logo_url}
      viewerId={viewerId}
      officerMayDelete={officerMayDelete}
    />
  );
}

function EmptyContent() {
  return (
    <p style={{ margin: 0, padding: "12px 0", fontSize: 14, lineHeight: "20px", color: "var(--ink-2)" }}>
      Nothing posted to the club yet.
    </p>
  );
}

function PostsFailed() {
  // Rendered from a server component, which can only pass serializable
  // props: no onRetry, so the pill reloads the page.
  return <LoadFailed tone="dark" failure={{ message: "Couldn't load this club's posts. Try again." }} />;
}
