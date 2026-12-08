"use client";

import { animate, motion, useMotionValue, useReducedMotion } from "motion/react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Drawer } from "vaul";

import {
  type CampusEvent,
  CampusBanner,
  EventCard,
  type FeedPost as DesktopFeedPost,
  useReportedPostIds,
  useViewerCampus,
  withoutReportedPosts,
} from "@/app/campus/campus-home";
import { VIBE_BLOOM_HOST, VibeBloom } from "@/components/bloom/VibeBloom";
import { CampusBrowsePicker } from "@/components/campus/CampusBrowsePicker";
import { AllEventsView } from "@/components/campus/events/AllEventsView";
import {
  EVENTS_TAB_IDS,
  EVENTS_VIEW_PANEL_ID,
  EventsViewSwitch,
} from "@/components/campus/events/EventsViewSwitch";
import { ForYouView } from "@/components/campus/events/ForYouView";
import { useClubRelations } from "@/components/campus/events/use-club-relations";
import { useEventsTab, type EventsTab } from "@/components/campus/events/use-events-tab";
import { RollingStrip } from "@/components/campus/RollingStrip";
import { nextTagFilter } from "@/components/campus/rolling-strip-view";
import { useStripData } from "@/components/campus/strip-data";
import { TONIGHT_COPY } from "@/components/campus/tonight/tonight-view";
import { QuietBoundary } from "@/components/campus/tonight/QuietBoundary";
import { TonightCard } from "@/components/campus/tonight/TonightCard";
import { TonightSection } from "@/components/campus/tonight/TonightSection";
import { TonightSheet } from "@/components/campus/tonight/TonightSheet";
import type { SchoolEventsState, TonightFilter } from "@/components/campus/tonight/types";
import { campusDay } from "@/components/campus/tonight/campus-time";
import { useCampusNow } from "@/components/campus/tonight/use-campus-now";
import { useSchoolEvents } from "@/components/campus/tonight/use-school-events";
import { useYourClubs } from "@/components/campus/tonight/use-your-clubs";
import { YourClubsRow } from "@/components/campus/tonight/YourClubsRow";
import {
  campusViewName,
  isOpenCampus,
  useViewingCampus,
  VISITING_COPY,
  visitingComposerNote,
  withCampus,
} from "@/components/campus/viewing-campus";
import { VisitingBanner } from "@/components/campus/VisitingBanner";
import { FriendRepostLine } from "@/components/feed/FriendRepostLine";
// The phone card's counts print like the desktop row's and the repost line's
// ("1.2K"), Oct 19, 2026 review r3, so "1.2K others" never sits over "1234".
import { compactCount } from "@/lib/feed/compact-count";
import { asLoadFailure, LoadFailed, type LoadFailure } from "@/components/feedback/LoadFailed";
import { ClubSeal } from "@/components/marks/ClubSeal";
import { CampusConfirmBanner } from "@/components/mobile/CampusConfirmBanner";
import { EditPostSheet } from "@/components/mobile/EditPostSheet";
// `campusLoadFailure`: a refused `?campus=` gets "Back home", not Retry.
import { campusLoadFailure, MapMobile } from "@/components/mobile/MapMobile";
import { ConversationView } from "@/components/mobile/MessagesMobile";
import { ListSkeleton } from "@/components/mobile/messages/ThreadList";
import { PostAsSheet } from "@/components/mobile/PostAsSheet";
import { PostComposerMobile } from "@/components/mobile/PostComposerMobile";
import { PostViewerMobile, useClubMute, type ClubMuteFn } from "@/components/mobile/PostViewerMobile";
import { SharePostSheet } from "@/components/mobile/SharePostSheet";
import { PENDING_KEY as TOUR_PENDING_KEY, useMobileTour } from "@/components/mobile/use-mobile-tour";
import { useTabScrollMemory } from "@/components/mobile/use-tab-scroll-memory";
import { OrgJoinControl } from "@/components/orgs/OrgJoinControl";
import { PushAsk } from "@/components/push/PushAsk";
import { RemovedContentCard, ReportSheet } from "@/components/safety/ReportSheet";
import { useChatV2 } from "@/lib/chat/use-chat-v2";
import { captionSegments } from "@/lib/feed/caption-segments";
import { vibeRequest } from "@/lib/feedback/request";
import { toast } from "@/lib/feedback/toast";
import { campusRowById } from "@/lib/iu/campuses";
import { LikeBurst } from "@/lib/motion/LikeBurst";
import { Reveal } from "@/lib/motion/Reveal";
import { SPRING_SNAPPY } from "@/lib/motion/springs";
import { orgAssetProxyUrl } from "@/lib/org-asset-url";
import { type BackdropKey, legacyChatWallpaper } from "@/lib/orgs/backdrops";
import {
  audienceChip,
  inviteSubText,
  memberCountText,
  orgRowView,
  policyChip,
  type OrgControlChange,
  type OrgDisplayState,
  type OrgRelation,
} from "@/lib/orgs/join-copy";
import type { JoinPolicy, JoinState, OrgAudience, OrgRole } from "@/lib/orgs/join-state";
import { useClubsYouRun } from "@/lib/orgs/club-switch";
import { blockableAuthor, postSpeaker } from "@/lib/posts/club-voice";
import type { EditedPost } from "@/lib/posts/edit";
import { postAsChoice, postAsFabLabel, type PostAsClubRow } from "@/lib/posts/post-as";
import { CLUB_SEAL_LABEL } from "@/lib/profile/badge-marks";
import {
  beginEngagementTap,
  engagementFromFeedPost,
  engagementReadToken,
  readEngagement,
  seedEngagementFromFeed,
  usePostEngagement,
} from "@/lib/posts/engagement-store";
import {
  deletesAsOfficer,
  feedClubOf,
  muteClubRowLabel,
  MUTING_LABEL,
  postSheetRows,
  type FeedClub,
  withoutClubPosts,
} from "@/lib/posts/feed-actions";
import { holdOnClientArrival, lightAll } from "@/lib/tour/first-light";
import { countOpen } from "@/lib/usage/touch-client";

type PlusSheetProps = React.ComponentProps<typeof import("@/app/orgs/[handle]/club-page/PlusSheet").PlusSheet>;

/**
 * A club's own tray (the club page's +), opened from "Post as." for a club
 * picked there. Never fetched with the feed: it's warmed (preloadPlusSheet)
 * only once the + is known to open "Post as.", so the first pick doesn't wait
 * on the file. If the file can't arrive (no signal, a new build) the tap says
 * so and closes.
 */
const loadPlusSheetModule = () => import("@/app/orgs/[handle]/club-page/PlusSheet");
function preloadPlusSheet() {
  loadPlusSheetModule().catch(() => {});
}
const PlusSheet = dynamic<PlusSheetProps>(
  () =>
    loadPlusSheetModule()
      .then((mod) => mod.PlusSheet)
      .catch(() => PlusSheetFailed),
  { ssr: false },
);

function PlusSheetFailed({ onClose }: PlusSheetProps) {
  useEffect(() => {
    toast({ message: "Couldn't open that. Reload the page and try again.", tone: "error" });
    onClose();
  }, [onClose]);
  return null;
}

/**
 * iOS-native rebuild of `/campus` for mobile. Swipeable tabs:
 *
 *   - Feed       → posts (text, photo, video), vertical single column.
 *   - Events     → vertical stack of EventCard (reused from desktop).
 *   - Orgs       → clubs to follow and join: your invites, the clubs you
 *                  follow, then the rest.
 *   - Chat / Map → Discord-style org chat + the campus social map.
 *
 * Sticky header has the school greeting + live "on Vibe / active now"
 * stats (CampusBanner's line, campusStatsLine in src/lib/usage/active-now.ts:
 * "active now" only from 5 up). Composer FAB at the bottom-right opens the mobile post
 * composer on the Feed tab.
 *
 * A separate surface for video posts (vertical short-form video) is
 * backlogged — see DOCS/BACKLOG_CLIPS.md. Video still posts to the feed
 * as a normal post.
 *
 * Sub-components shared with desktop: EventCard from campus-home, plus
 * the RollingStrip (RSVP'd events + trending tags) at the top of the
 * Feed pane, fed by `useStripData` owned here.
 * Everything else is mobile-tuned (lighter chrome, single column,
 * larger tap targets).
 */

// ---------- Types ----------

type Tab = "feed" | "events" | "orgs" | "chat" | "map";
const TAB_ORDER: Tab[] = ["feed", "events", "orgs", "chat", "map"];
/** Visiting a campus that isn't open: no Map (see `mapHidden`). */
const VISITING_CLOSED_TAB_ORDER: Tab[] = TAB_ORDER.filter((t) => t !== "map");
/** Club chat, wave 2 (contract 2.2, D5): with the flag on the Chat tab lives on /messages. */
const CHAT_V2_TAB_ORDER: Tab[] = TAB_ORDER.filter((t) => t !== "chat");
const CHAT_V2_VISITING_CLOSED_TAB_ORDER: Tab[] = VISITING_CLOSED_TAB_ORDER.filter((t) => t !== "chat");

// Reuse the desktop FeedPost shape so shared card components accept our
// posts without any mapping. `edited_at` drives the " · Edited" marker.
type FeedPost = DesktopFeedPost & { edited_at?: string | null };

/** One row of GET /api/orgs?filter=discover|following (plan §4.2 fields). */
type Org = {
  id: string;
  handle: string;
  name: string;
  logo_url: string | null;
  banner_url: string | null;
  description?: string | null;
  /** Null when the count couldn't be read. */
  member_count: number | null;
  verified?: boolean;
  join_policy: JoinPolicy;
  audience: OrgAudience;
  role: OrgRole | null;
  join_state: JoinState;
  join_reason: "policy" | "visiting" | null;
  pending_invite: { id: string; expires_at: string; invited_by_name: string | null } | null;
  org_follow_state?: "following" | "not_following";
  /** The club's campus. Following is never campus-scoped on the server, so
   *  the Orgs pane uses it to keep a visited campus's list to that campus. */
  campus_id?: string | null;
};

/** One row of GET /api/me/org-invites. logo_url is the RAW stored key. */
type InviteRow = {
  id: string;
  created_at: string;
  expires_at: string;
  org: {
    id: string;
    handle: string;
    name: string | null;
    logo_url: string | null;
    verified: boolean;
    audience: OrgAudience;
  };
  invited_by: { name: string } | null;
};
type OrgLocal = { state: OrgDisplayState; following: boolean; role: OrgRole | null };
type OrgLists = {
  discover: Org[] | null;
  following: Org[] | null;
  invites: InviteRow[] | null;
  campusId: string | null;
};
type OrgErrs = {
  discover: LoadFailure | null;
  following: LoadFailure | null;
  invites: LoadFailure | null;
};
/** A row's control answered: the club, its state when tapped, and the answer. */
type OrgChangeHandler = (
  orgId: string,
  prevState: OrgDisplayState,
  next: OrgControlChange,
) => void;
const EMPTY_ORG_LISTS: OrgLists = { discover: null, following: null, invites: null, campusId: null };
const NO_ORG_ERRS: OrgErrs = { discover: null, following: null, invites: null };
/** Tonight's club list once /api/events has failed: no club rows, but the
 *  school parts still show (CONTRACT.md §6.4). One shared [] so the Tonight
 *  memos don't see a new list on every render. */
const NO_CLUB_EVENTS: CampusEvent[] = [];

// ---------- Component ----------

export function CampusMobile() {
  // First light for an arrival inside the app (tapping Campus after a club
  // page): held before the paint, by the boot script's rule.
  useLayoutEffect(holdOnClientArrival, []);
  // Otto spotlight tour — fires on visit when Settings → Replay tour
  // sets the campus pending flag. No-op otherwise.
  useMobileTour("campus");

  // ?tab=<feed|events|orgs|chat|map> opens that tab on arrival — Otto's
  // "Coming up" links send /campus?tab=events, and desktop reads the same
  // param. The ?channel / ?post / ?tag links below still take precedence.
  const searchParams = useSearchParams();
  const [tab, setTab] = useState<Tab>(() => {
    const t = searchParams.get("tab");
    return t === "events" || t === "orgs" || t === "chat" || t === "map"
      ? t
      : "feed";
  });
  // First light (src/lib/tour/first-light.ts) holds only the Feed's parts
  // for the tour: on any other tab everything comes in.
  useEffect(() => {
    if (tab !== "feed") lightAll();
  }, [tab]);

  // Which campus is on screen (S67 wave 4, contracts C5). `?campus=<id>` is
  // the truth; home is the student's own campus, from the same cached read
  // the banner uses. Every campus read below is built by `withCampus`, which
  // hands back the bare URL at home (and before home is known), so a student
  // at home asks exactly what they asked before. The loads key on those URL
  // strings: they change only when the campus on screen does.
  const homeId = useViewerCampus().campusId;
  const { viewingId, isVisiting, setViewing } = useViewingCampus(homeId);
  // The visited campus's everyday name ("Bloomington"); null at home.
  const visitingName = isVisiting ? campusViewName(viewingId) : null;
  // A campus that isn't open has too few students for a map that doesn't
  // name them (a two-person zone would), so its Map tab and pane go. Chat
  // stays: it lists the student's own clubs, wherever they're looking.
  const mapHidden = isVisiting && !isOpenCampus(viewingId);
  // Club chat, wave 2 (handoffs/chat-redesign/wave-2-contracts.md 2.2, D5):
  // `null` until the flag answers; `true` drops the Chat tab and sends a
  // `?tab=chat` / `?channel=` to /messages; `false` is today's page.
  const chatV2 = useChatV2();
  const router = useRouter();
  // The Chat tab shows only once the flag has answered `false` (the old
  // chat), or, while it is still unknown, when the address itself asks for
  // chat. It used to show until the flag answered, so everyone saw a Chat
  // pill appear and vanish in the first half second (Oct 13, 2026).
  const chatInOrder =
    chatV2 === false ||
    (chatV2 === null &&
      (searchParams.get("tab") === "chat" || !!searchParams.get("channel")));
  const tabOrder =
    !chatInOrder
      ? mapHidden
        ? CHAT_V2_VISITING_CLOSED_TAB_ORDER
        : CHAT_V2_TAB_ORDER
      : mapHidden
        ? VISITING_CLOSED_TAB_ORDER
        : TAB_ORDER;
  if (mapHidden && tab === "map") setTab("feed");
  // A map open for the use totals (src/lib/usage/touch.ts): the Map tab came
  // on screen (a tap on its pill, a swipe, or `?tab=map`). Not MapMobile's
  // mount: the pager mounts it on every Campus load, whatever the tab.
  useEffect(() => {
    if (tab === "map" && !mapHidden) countOpen("map");
  }, [tab, mapHidden]);
  const [pickerOpen, setPickerOpen] = useState(false);
  // The picker's home row says "you can change it on <date>" (the 45-day
  // lock). Only the profile bootstrap carries that date, so it's read the
  // first time the picker opens; a failed read leaves the row saying "Home".
  const [homeChangeAt, setHomeChangeAt] = useState<string | null>(null);
  const homeChangeAskedRef = useRef(false);
  useEffect(() => {
    if (!pickerOpen || homeChangeAskedRef.current) return;
    homeChangeAskedRef.current = true;
    void (async () => {
      const r = await vibeRequest<{ campusChangeAvailableAt?: unknown }>(
        "/api/me/profile-bootstrap",
        { cache: "no-store", quiet: true, failure: "Couldn't load your campus." },
      );
      if (r.ok && typeof r.data.campusChangeAvailableAt === "string") {
        setHomeChangeAt(r.data.campusChangeAvailableAt);
      }
    })();
  }, [pickerOpen]);
  // A pick (or Back home) swaps the whole page, so it starts at the top.
  const lookAt = useCallback(
    (id: string | null) => {
      setViewing(id);
      setPickerOpen(false);
      window.scrollTo({ top: 0 });
    },
    [setViewing],
  );
  const feedUrl = withCampus("/api/feed?limit=50", viewingId, homeId);
  // Up to the route's MAX_LIMIT (Dec 8 2026, events direction E, call C4):
  // with 50, a busy campus would drop a student's own clubs' events past the
  // 50 soonest out of "For you".
  const eventsUrl = withCampus("/api/events?limit=200", viewingId, homeId);
  // School and athletics events (Oct 19 2026, CONTRACT.md §6.2): one read for
  // the Feed's Tonight card, its sheet and the Events tab. It follows the
  // campus on screen like the reads above; off Indianapolis, or with the
  // switch off, it answers school_on false and every school part hides.
  const schoolUrl = withCampus("/api/school-events", viewingId, homeId);
  // The Events tab's clock (lifted from the old EventsPane, Dec 8 2026) so
  // `pickEvent` can reach the tab's state: five minutes is plenty for days,
  // and it's 0 until the page has hydrated, so nothing is decided before.
  const eventsNow = useCampusNow(300_000);
  // The campus day rides along so a tab left open past midnight reads the
  // school list again for the new day ("" until the clock is live).
  const school = useSchoolEvents(schoolUrl, eventsNow ? campusDay(eventsNow).key : "");
  // "Your clubs" on the Feed (Oct 24 2026): the desktop panel's reads (the
  // student's own clubs, also while visiting), for the band above Tonight.
  const yourClubs = useYourClubs();
  // Counts each time the Events tab comes on screen. The pager keeps this
  // page mounted, so without it a club followed on the Orgs tab wouldn't
  // reach "For you" until a reload. Set during render, only on a change of
  // tab, so it can't loop.
  const [eventsShown, setEventsShown] = useState(0);
  const [lastTab, setLastTab] = useState<Tab>(tab);
  if (tab !== lastTab) {
    setLastTab(tab);
    if (tab === "events") setEventsShown((n) => n + 1);
  }
  const clubRelations = useClubRelations(eventsShown);
  const [tonightOpen, setTonightOpen] = useState(false);
  const discoverUrl = withCampus("/api/orgs?filter=discover", viewingId, homeId);
  // The banner slot shows one card at a time (wave 3′b): the push ask waits
  // while the campus-confirm banner hasn't answered yet, for the rest of any
  // visit where the banner showed (no two cards back to back), while the
  // spotlight tour runs or is about to, and for the whole visit that landed
  // on ?welcome=1 from onboarding. The tour strips that param, so it's read
  // once here.
  const [arrivedOnWelcome] = useState(() => searchParams.get("welcome") === "1");
  const [confirmBannerVisible, setConfirmBannerVisible] = useState<boolean | null>(null);
  // Set when the banner reports it's showing; never cleared while mounted.
  const [confirmBannerShown, setConfirmBannerShown] = useState(false);
  const onConfirmBannerVisible = useCallback((visible: boolean) => {
    setConfirmBannerVisible(visible);
    if (visible) setConfirmBannerShown(true);
  }, []);
  const tourActive = useCampusTourActive();
  const pushAskSuppressed =
    arrivedOnWelcome ||
    confirmBannerShown ||
    confirmBannerVisible !== false ||
    tourActive ||
    // Its slot is the Viewing pill's while visiting (below).
    isVisiting;
  const [feed, setFeed] = useState<FeedPost[] | null>(null);
  // Who's signed in, echoed by /api/feed: your own cards offer Edit post.
  const [viewerId, setViewerId] = useState<string | null>(null);
  const [events, setEvents] = useState<CampusEvent[] | null>(null);
  const [orgLists, setOrgLists] = useState<OrgLists>(EMPTY_ORG_LISTS);
  // Why a list's first load failed: its pane shows LoadFailed instead of
  // the skeleton or the empty copy. Cleared by Retry and by any success.
  const [feedErr, setFeedErr] = useState<LoadFailure | null>(null);
  const [eventsErr, setEventsErr] = useState<LoadFailure | null>(null);
  // What the Tonight card, section and sheet get as the club list. A failed
  // first read leaves `events` null for good (only Retry reads again), and
  // null means "still loading" to Tonight, which would hide tonight's home
  // game with it. A failure is "no club events" instead, so only the club
  // rows go; Retry clears the error, and Tonight waits again on its own.
  const tonightClubs = events ?? (eventsErr ? NO_CLUB_EVENTS : null);
  // The Events tab (direction E, Dec 8 2026): "For you | All events", the
  // day strip and the All / School / From clubs chips, one brain shared with
  // desktop. It starts again by itself when the campus on screen changes
  // (`resetKey`), in the same render as the campus reset below.
  const evTab = useEventsTab({
    events,
    school,
    relations: clubRelations,
    now: eventsNow,
    resetKey: eventsUrl,
  });
  const [orgErrs, setOrgErrs] = useState<OrgErrs>(NO_ORG_ERRS);
  // What a row's control reported, painted until the next full reload answers.
  const [orgLocal, setOrgLocal] = useState<Record<string, OrgLocal>>({});
  // Bumped after a join so ChatPane remounts and reloads its own club list.
  const [chatKey, setChatKey] = useState(0);
  const [openPostId, setOpenPostId] = useState<string | null>(null);
  const [composerOpen, setComposerOpen] = useState(false);
  const [composerOrigin, setComposerOrigin] = useState<
    { x: number; y: number } | undefined
  >(undefined);
  const composerFabRef = useRef<HTMLButtonElement | null>(null);
  // "Door C, both doors" (Dec 7): someone who runs a club gets "Post as."
  // from the +; everyone else, and anyone while the list isn't known yet,
  // gets New post straight away (src/lib/posts/post-as.ts). The campus page
  // is signed-in only, so the clubs load (2-minute cache) as the page mounts.
  const clubsYouRun = useClubsYouRun(true);
  const postAs = useMemo(
    () => postAsChoice({ status: clubsYouRun.status, clubs: clubsYouRun.clubs }),
    [clubsYouRun.status, clubsYouRun.clubs],
  );
  const [postAsOpen, setPostAsOpen] = useState(false);
  // The list changed under an open sheet to no clubs: it's closed, so it can't
  // come back on its own when the list does (adjusted while rendering).
  if (postAsOpen && postAs.kind !== "post-as") setPostAsOpen(false);
  const [clubTray, setClubTray] = useState<PostAsClubRow | null>(null);
  // Warm the club tray's file as soon as the + will open "Post as.", so a
  // picked club's tray shows at once instead of after a blank gap.
  useEffect(() => {
    if (postAs.kind === "post-as") preloadPlusSheet();
  }, [postAs.kind]);
  const [searchOpen, setSearchOpen] = useState(false);

  // ?channel=<id> deep link from /orgs/<handle> Channels list. When
  // present, force the Chat tab AND open the conversation view for
  // that channel right away. ConversationView fetches messages via
  // /api/me/threads/[id]/messages which handles org channels via
  // can_view_org_channel even if the channel isn't in the user's
  // pre-fetched threads list yet.
  const initialChannelId = searchParams.get("channel") || null;
  // 2.2: while the flag is unknown and the URL asks for the chat tab, nothing
  // of the old chat mounts (a skeleton in the pane's place); with the flag on,
  // never. A `?channel=` never opens the old `# name` view before the flag
  // is known (its thread GET is 9–13 PostgREST calls; its title is a Discord
  // tell, 1.1).
  // What the URL asks for. The mount decision reads the URL alone: a tap to
  // Chat on a plain /campus while the flag is unknown keeps today's pane
  // mounted instead of swapping it for a skeleton until the flag answers
  // (INT-FLAG-OFF-4).
  const urlChatWanted = searchParams.get("tab") === "chat" || initialChannelId !== null;
  const chatWanted = tab === "chat" || urlChatWanted;
  const oldChatMounts = chatV2 === false || (chatV2 === null && !urlChatWanted);
  // Flag on and on the chat tab (from `?tab=chat` or `?channel=`): one
  // `router.replace` to /messages with the room; `?org=` is dropped (2.3).
  const chatRedirectedRef = useRef(false);
  // Decided from the URL as well as `tab` (`chatWanted`): the track's scroll
  // handler may move `tab` off "chat" when the chat pane leaves the order,
  // and the URL still says chat.
  useEffect(() => {
    if (chatV2 !== true || !chatWanted || chatRedirectedRef.current) return;
    chatRedirectedRef.current = true;
    router.replace("/messages" + (initialChannelId ? "?channel=" + encodeURIComponent(initialChannelId) : ""));
  }, [chatV2, chatWanted, initialChannelId, router]);
  // ?post=<id> deep link — used by Copy Link share targets + Otto
  // mention notifications. Mobile opens the viewer directly (vs desktop
  // which scrolls + flashes the feed row). Stripped from the URL after
  // handling so a refresh doesn't keep re-opening the viewer.
  //
  // Legacy `?clip=<id>` links land on the post viewer too — a separate
  // video-posts surface is backlogged, so there's nowhere else to route to.
  const initialPostId = searchParams.get("post") || searchParams.get("clip") || null;
  useEffect(() => {
    if (initialPostId) {
      setOpenPostId(initialPostId);
      setTab("feed");
      try {
        const p = new URLSearchParams(window.location.search);
        p.delete("post");
        p.delete("clip");
        const next = p.toString();
        window.history.replaceState(
          {},
          "",
          next ? `${window.location.pathname}?${next}` : window.location.pathname,
        );
      } catch {
        /* ignore */
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // #tag feed filter. Set by the strip's trending chips, the #chips
  // on each feed card, or a ?tag= link — the post viewer's hashtags land
  // on /campus?tab=feed&tag=<t>, in-app when the viewer is open over this
  // page, so a new ?tag= also closes the viewer. Adjusted during render
  // rather than in an effect, so the filter is right on the first paint.
  const urlTag = normalizeFeedTag(searchParams.get("tag"));
  const [feedTag, setFeedTag] = useState<string | null>(urlTag);
  const [lastUrlTag, setLastUrlTag] = useState<string | null>(urlTag);
  // Whether the active filter was picked from the strip's own chip. Only
  // then is that highlighted chip surely on-screen (the student just tapped
  // it); a ?tag= link or a post card's #tag may leave it scrolled out of
  // view to the right, so the plain "#tag ×" chip stays as the way out.
  const [tagFromStrip, setTagFromStrip] = useState(false);
  if (urlTag !== lastUrlTag) {
    setLastUrlTag(urlTag);
    if (urlTag) {
      setFeedTag(urlTag);
      setTagFromStrip(false);
      setTab("feed");
      setOpenPostId(null);
    }
  }
  // Strip ?tag= once read, like ?post= above: a refresh doesn't re-apply
  // a filter the student cleared, and tapping the same #tag in the viewer
  // again is still a URL change this page can see.
  useEffect(() => {
    if (!urlTag) return;
    const p = new URLSearchParams(window.location.search);
    p.delete("tag");
    const next = p.toString();
    window.history.replaceState(
      null,
      "",
      next ? `${window.location.pathname}?${next}` : window.location.pathname,
    );
  }, [urlTag]);
  const pickFeedTag = (raw: string) => {
    const t = normalizeFeedTag(raw);
    if (!t) return;
    setFeedTag(t);
    setTagFromStrip(false);
    setTab("feed");
    // The chip and the first matches sit at the top of the feed; a card's
    // #chip can be far down it.
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  // The strip at the top of the Feed pane: the student's RSVP'd events in
  // the next two weeks, then the campus's trending tags. The data lives
  // here rather than in the strip so this page knows whether the strip is
  // showing the active filter, and shows the plain "#tag ×" chip when it isn't.
  // Visiting, trending follows the campus on screen; the RSVP chips stay the
  // student's own (C1).
  const stripData = useStripData({
    upcomingLimit: 3,
    trendingLimit: 8,
    days: 14,
    campusId: isVisiting ? viewingId : null,
  });
  // The strip only highlights a tag that is among its (≤8) trending chips,
  // and that highlighted chip is only surely visible when it was just tapped
  // (a trending refresh can also drop the tag). Same strict compare the
  // strip uses for `activeTag`, so the two never disagree. Everything else
  // (strip hidden, tag not in it, filter from a post card or ?tag=) keeps
  // the plain chip, so there is always a visible way to clear the filter.
  const stripHasTag =
    !!feedTag && (stripData.trending ?? []).some((t) => t.tag === feedTag);
  const showTagChip = !(tagFromStrip && stripHasTag);
  // A strip tag chip toggles: tapping the highlighted one clears the filter.
  // Normalised first, the same as pickFeedTag, so the compare is like for like.
  // `tagFromStrip` is set after pickFeedTag (which resets it) so the strip's
  // pick wins.
  const pickStripTag = (raw: string) => {
    const t = normalizeFeedTag(raw);
    if (!t) return;
    if (nextTagFilter(feedTag, t) === null) {
      setFeedTag(null);
      return;
    }
    pickFeedTag(t);
    setTagFromStrip(true);
  };
  // An event chip opens its event on the Events tab. The pane switch is a
  // state change, so the card is looked up on the next frame, once it's in
  // the DOM; EventCard renders `id="event-<id>"` and its own scroll margin.
  // Still loading → the tab switch alone is the fallback.
  //
  // Visiting, the chips are still the student's own RSVPs, usually at home,
  // so one the visited campus's list doesn't have takes them home first; the
  // event opens once home's events have loaded (the effect below).
  // Seeded from `?tab=events&event=<id>` (an Up next tile with no chat, the
  // search bar's event rows), as desktop does: opened once events load.
  const pendingEventRef = useRef<string | null>(
    searchParams.get("tab") === "events" ? searchParams.get("event") || null : null,
  );
  // The opened event (round 5, Dec 7, 2026): its own sheet over its card,
  // for a tap on the card, a chip, a Tonight row or a `?event=` link.
  const [openedEventId, setOpenedEventId] = useState<string | null>(null);
  // Scrolled to under the sheet, so closing it leaves the student at the
  // card. A card that isn't drawn (not in the list, or hidden by the
  // chips) opens nothing, as the scroll alone did before.
  const openEventCard = (id: string) => {
    const el = document.getElementById(`event-${id}`);
    if (!el) return;
    el.scrollIntoView({ block: "start" });
    setOpenedEventId(id);
  };
  const pickEvent = (id: string) => {
    if (isVisiting && !(events ?? []).some((e) => e.id === id)) {
      pendingEventRef.current = id;
      lookAt(null);
      setTab("events");
      return;
    }
    // The tab hasn't settled (events, school, the clock or the clubs read
    // still out): there is no day to put the event on yet, and the default
    // view isn't locked. Parked; the effect below opens it once ready, and
    // its reveal then wins over the default.
    if (!evTab.ready) {
      pendingEventRef.current = id;
      setTab("events");
      return;
    }
    setTab("events");
    // Makes the event's row exist: For you when it's a pick there, else All
    // events on its day (the "School" chip goes back to All). Two frames
    // later the row is drawn, and its sheet opens over it.
    evTab.reveal(id);
    requestAnimationFrame(() => requestAnimationFrame(() => openEventCard(id)));
  };
  // Every jump to a CLUB event's row goes through here (the strip's chips,
  // Tonight's rows, the Tonight sheet). The Events pane stays mounted with
  // its chips, so "School" picked earlier would still be hiding every club
  // row and the jump would find nothing to scroll to: `reveal` puts the
  // filter back to All, in the same commit as the tab switch.
  const pickClubEvent = (id: string) => pickEvent(id);
  const { ready: eventsReady, reveal: revealEvent } = evTab;
  useEffect(() => {
    const id = pendingEventRef.current;
    if (!id || !eventsReady) return;
    // While visiting, only an event on the campus on screen opens here (one
    // tapped before the tab settled); one that took the student home waits
    // for home's list.
    if (isVisiting && !(events ?? []).some((e) => e.id === id)) return;
    // `revealEvent` is identity-stable, so its own re-render doesn't re-run
    // this effect and cancel the frames below. The id stays parked until
    // the open runs, so a re-run that did cancel them tries again.
    revealEvent(id);
    let inner = 0;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => {
        if (pendingEventRef.current !== id) return;
        pendingEventRef.current = null;
        openEventCard(id);
      });
    });
    return () => {
      cancelAnimationFrame(outer);
      cancelAnimationFrame(inner);
    };
  }, [eventsReady, isVisiting, events, revealEvent]);

  // Discord-style drill-down state: tapping an org opens its channels
  // drawer, tapping a channel inside that drawer opens the conversation.
  // openChannel carries the channel info so ConversationView's top bar
  // can show #channel-name even if the thread isn't in the cached list.
  const [selectedOrgForChat, setSelectedOrgForChat] = useState<JoinedOrg | null>(null);
  const [openChannel, setOpenChannel] = useState<OpenChannel | null>(
    initialChannelId
      ? {
          id: initialChannelId,
          name: null,
          orgName: null,
          orgLogo: null,
          orgBackdrop: null,
        }
      : null,
  );
  useEffect(() => {
    if (initialChannelId) setTab("chat");
  }, [initialChannelId]);

  const tabScrollRef = useRef<HTMLDivElement | null>(null);
  const isProgrammaticScrollRef = useRef(false);
  // A swipe changes `tab` when the pager comes to rest, not as it passes
  // halfway: a tab change puts the page at that tab's place, and doing it
  // under a moving finger jumped both half-visible panes. Until then the
  // strip's pill follows the drag (previewTab).
  const [previewTab, setPreviewTab] = useState<Tab | null>(null);
  const settleTimerRef = useRef(0);
  const commitPager = (el: HTMLDivElement, order: readonly Tab[]) => {
    if (isProgrammaticScrollRef.current) return;
    // The real (fractional) width: snap points sit at whole panes of it.
    const w = el.getBoundingClientRect().width;
    if (w === 0) return;
    const idx = Math.round(el.scrollLeft / w);
    // Still between panes (a finger holding still mid-swipe): not yet.
    if (Math.abs(el.scrollLeft - idx * w) > 2) return;
    setPreviewTab(null);
    const next = order[idx];
    if (next) setTab(next);
  };
  // Each tab keeps its own place under the one page scroll (Oct 18, 2026),
  // per campus on screen: a visited campus's feed is a different list. Home
  // is "home" before and after its id arrives, so a load never switches
  // maps. An address that opened the page for something else (a #tag, an
  // event, a post, a chat) isn't sent back to the tab's old depth.
  const [restoreOnMount] = useState(
    () =>
      !(
        urlTag ||
        initialPostId ||
        initialChannelId ||
        (searchParams.get("tab") === "events" && searchParams.get("event"))
      ),
  );
  useTabScrollMemory(tab, `/campus:${isVisiting ? viewingId : "home"}`, { restoreOnMount });
  // The open tab rides in the address (replaceState, `null` state so Next
  // syncs useSearchParams), so Back from a club or a profile, or a reload,
  // reopens it and the tab's own place. Feed is the bare address; Chat is
  // never written (it would read as a chat link), nor is an `event`.
  useEffect(() => {
    if (tab === "chat") return;
    try {
      const url = new URL(window.location.href);
      const want = tab === "feed" ? null : tab;
      if (url.searchParams.get("tab") === want) return;
      if (want) url.searchParams.set("tab", want);
      else url.searchParams.delete("tab");
      url.searchParams.delete("event");
      window.history.replaceState(null, "", url.pathname + url.search + url.hash);
    } catch {
      /* the tab still works; Back just opens Feed */
    }
  }, [tab]);

  // The #tag list: /api/feed?tag= for the active filter (the effect after the
  // fetches below says when it is asked for and what a failure keeps).
  const [tagFeed, setTagFeed] = useState<{
    tag: string;
    posts: FeedPost[] | null;
    failure: LoadFailure | null;
  } | null>(null);

  // A post the viewer reported leaves both lists once the report sheet has
  // closed (the sheet lives inside the card's ⋯ menu, so the card waits for
  // it; see useReportedPostIds). The post viewer is mounted from `openPostId`,
  // not from these lists, so a report filed there leaves it open over a feed
  // that no longer shows the card.
  const dropReportedPost = useCallback((postId: string) => {
    const gone = new Set([postId]);
    setFeed((prev) => (prev ? withoutReportedPosts(prev, gone, (p) => p.id) : prev));
    setTagFeed((prev) => {
      if (!prev || !prev.posts) return prev;
      const posts = withoutReportedPosts(prev.posts, gone, (p) => p.id);
      return posts === prev.posts ? prev : { ...prev, posts };
    });
  }, []);
  const reportedPostIdsRef = useReportedPostIds(dropReportedPost);

  // Another campus on screen: every list starts again from the skeleton, so
  // nothing from the last campus shows under the new name. Adjusted during
  // render, like the ?tag= filter above, so the first paint is already right;
  // the loads below run again because their URLs changed.
  const [listsFor, setListsFor] = useState(feedUrl);
  if (listsFor !== feedUrl) {
    setListsFor(feedUrl);
    setFeed(null);
    setFeedErr(null);
    setEvents(null);
    setEventsErr(null);
    setTagFeed(null);
    setOrgLists(EMPTY_ORG_LISTS);
    setOrgErrs(NO_ORG_ERRS);
    setOrgLocal({});
  }

  // ---------- Initial fetches ----------
  //
  // "first" is the mount load and its Retry: quiet, and a failure shows
  // LoadFailed in the pane. "refresh" follows the student's own post,
  // delete or RSVP: a failure keeps the list on screen and the toast says
  // so. A failed refetch never wipes a loaded list.

  const feedLoadedRef = useRef(false);
  const feedSeqRef = useRef(0);
  const refetchFeed = useCallback(async (mode: "first" | "refresh") => {
    const seq = ++feedSeqRef.current;
    // Taken before the request: a like tapped while it's out wins over it.
    const readToken = engagementReadToken();
    const r = await vibeRequest<FeedBody>(feedUrl, {
      cache: "no-store",
      quiet: mode !== "refresh",
      failure: "Couldn't load the feed.",
    });
    // A newer load has started; its answer is the one to show.
    if (seq !== feedSeqRef.current) return;
    const posts = r.ok ? feedPostsFrom(r.data) : null;
    if (posts) {
      // The shared like / save / repost record every card and the open post
      // read (Oct 19, 2026, critique M1). Seeded before the cards render.
      seedEngagementFromFeed(posts, readToken);
      feedLoadedRef.current = true;
      setFeedErr(null);
      // A load already out when a report landed can't bring the post back.
      setFeed(withoutReportedPosts(posts, reportedPostIdsRef.current, (p) => p.id));
      if (r.ok && typeof r.data.viewerId === "string") setViewerId(r.data.viewerId);
    } else if (!feedLoadedRef.current) {
      setFeedErr(campusLoadFailure(r, "Couldn't load the feed."));
    } else if (r.ok && mode === "refresh") {
      // A 2xx without the list, which vibeRequest had no reason to toast.
      toast({ message: asLoadFailure(r, "Couldn't load the feed.").message, tone: "error" });
    }
  }, [reportedPostIdsRef, feedUrl]);

  const eventsLoadedRef = useRef(false);
  const eventsSeqRef = useRef(0);
  const refetchEvents = useCallback(async (mode: "first" | "refresh") => {
    const seq = ++eventsSeqRef.current;
    const r = await vibeRequest<{ events?: unknown }>(eventsUrl, {
      cache: "no-store",
      quiet: mode !== "refresh",
      failure: "Couldn't load events.",
    });
    if (seq !== eventsSeqRef.current) return;
    if (r.ok && Array.isArray(r.data.events)) {
      eventsLoadedRef.current = true;
      setEventsErr(null);
      setEvents(r.data.events as CampusEvent[]);
    } else if (!eventsLoadedRef.current) {
      setEventsErr(campusLoadFailure(r, "Couldn't load events."));
    } else if (r.ok && mode === "refresh") {
      toast({ message: asLoadFailure(r, "Couldn't load events.").message, tone: "error" });
    }
  }, [eventsUrl]);

  // Loads when the Orgs tab first opens (below), on Retry, and after a row's
  // Join / Request / Accept. A Follow or Unfollow reloads nothing; it repaints
  // its own row.
  const orgsSeqRef = useRef(0);
  const orgsLoadedRef = useRef({ discover: false, following: false, invites: false });
  // The load each row's local answer was painted during (see `onOrgChange`).
  const orgLocalSeqRef = useRef<Record<string, number>>({});
  const refetchOrgs = useCallback(async (mode: "first" | "refresh") => {
    const seq = ++orgsSeqRef.current;
    // `filter=discover` is the club directory; without it the route
    // defaults to "mine", so every student who has not joined an org yet
    // saw an empty Orgs tab and concluded the app had no clubs. Desktop
    // has always asked for discover (campus-home.tsx).
    // Only discover follows the campus on screen: following and invites are
    // the student's own, wherever the club is (OrgsPane narrows them).
    const [d, f, i] = await Promise.all([
      vibeRequest<{ orgs?: unknown; viewerCampusId?: unknown }>(discoverUrl, {
        cache: "no-store",
        quiet: mode !== "refresh",
        failure: "Couldn't load orgs.",
      }),
      vibeRequest<{ orgs?: unknown }>("/api/orgs?filter=following", {
        cache: "no-store",
        quiet: true,
        failure: "Couldn't load the clubs you follow.",
      }),
      vibeRequest<{ invites?: unknown }>("/api/me/org-invites", {
        cache: "no-store",
        quiet: true,
        failure: "Couldn't load your invites.",
      }),
    ]);
    // A newer load has started; its answer is the one to show.
    if (seq !== orgsSeqRef.current) return;
    const discover = d.ok ? orgRowsFrom(d.data.orgs) : null;
    const following = f.ok ? orgRowsFrom(f.data.orgs) : null;
    const invites = i.ok ? inviteRowsFrom(i.data.invites) : null;
    const loaded = orgsLoadedRef.current;
    if (discover) loaded.discover = true;
    if (following) loaded.following = true;
    if (invites) loaded.invites = true;
    const discoverCampusId =
      d.ok && typeof d.data.viewerCampusId === "string" ? d.data.viewerCampusId : null;
    // A failed refresh never wipes a loaded list.
    setOrgLists((prev) => ({
      discover: discover ?? prev.discover,
      following: following ?? prev.following,
      invites: invites ?? prev.invites,
      campusId: discover ? discoverCampusId : prev.campusId,
    }));
    setOrgErrs({
      discover: loaded.discover ? null : campusLoadFailure(d, "Couldn't load orgs."),
      following: loaded.following ? null : asLoadFailure(f, "Couldn't load the clubs you follow."),
      invites: loaded.invites ? null : asLoadFailure(i, "Couldn't load your invites."),
    });
    if (!discover && d.ok && mode === "refresh" && loaded.discover) {
      // A 2xx without the list, which vibeRequest had no reason to toast.
      toast({ message: asLoadFailure(d, "Couldn't load orgs.").message, tone: "error" });
    }
    if (discover && following && invites) {
      // The server lists are the truth now. A row tapped while this load was
      // out keeps its painted answer: this read may predate that tap.
      const paintedDuring = orgLocalSeqRef.current;
      setOrgLocal((prev) => {
        const kept: Record<string, OrgLocal> = {};
        for (const [id, v] of Object.entries(prev)) {
          if ((paintedDuring[id] ?? 0) >= seq) kept[id] = v;
        }
        return kept;
      });
    }
  }, [discoverUrl]);

  // A row's control answered. Follow and Unfollow repaint that row only, so
  // it never jumps between sections under the thumb. Join, Request, Accept
  // and Decline change what the lists say, so they reload all three.
  const onOrgChange = useCallback(
    (orgId: string, prevState: OrgDisplayState, next: OrgControlChange) => {
      orgLocalSeqRef.current[orgId] = orgsSeqRef.current;
      setOrgLocal((prev) => ({
        ...prev,
        [orgId]: { state: next.state, following: next.following, role: next.role },
      }));
      if (prevState !== "member" && next.state === "member") setChatKey((k) => k + 1);
      if (next.state !== prevState || next.declined) void refetchOrgs("refresh");
    },
    [refetchOrgs],
  );

  // On mount, and again when another campus comes on screen (the two loaders
  // change only with their URLs): a new campus is a first load, so a failure
  // shows LoadFailed rather than keeping the last campus's list.
  useEffect(() => {
    feedLoadedRef.current = false;
    eventsLoadedRef.current = false;
    void refetchFeed("first");
    void refetchEvents("first");
  }, [refetchFeed, refetchEvents]);

  // The Orgs lists load the first time the Orgs tab opens (a ?tab=orgs link
  // included), not on every /campus visit: three GETs, and the invites one
  // also expires stale invites on the server. Once per campus on screen:
  // keyed by the discover URL, which changes only with the campus.
  const orgsRequestedRef = useRef<string | null>(null);
  // An Orgs load still out for the last campus can't paint over this one,
  // even while the Orgs tab is closed and nothing new has been asked for.
  useEffect(() => {
    orgsSeqRef.current += 1;
  }, [discoverUrl]);
  useEffect(() => {
    if (tab !== "orgs" || orgsRequestedRef.current === discoverUrl) return;
    orgsRequestedRef.current = discoverUrl;
    orgsLoadedRef.current = { discover: false, following: false, invites: false };
    void refetchOrgs("first");
  }, [tab, discoverUrl, refetchOrgs]);

  // The loaded feed is only the 50 top-ranked posts, so a tag's posts can
  // sit past it; /api/feed?tag= returns the newest 50 with that tag (what
  // the desktop filter uses). Waits for the main feed, whose matches show
  // in the meantime, and re-runs when it refreshes after a post or a delete.
  // A failed answer never takes rows off the screen: a list this tag already
  // got stays as it was, else the loaded matches show (`posts: null`), and
  // the toast says so — silently, an empty result would read as "Nothing
  // tagged #x yet" when the truth is "couldn't check". With neither to keep,
  // `failure` is set instead and the pane shows it, with Retry. That answer
  // is `tagFeed`, declared with the other lists above so the reported-post
  // listener can filter it too.

  // A saved edit (from a card's ⋯ menu or the post viewer) patches the card
  // in place: text, tags and the " · Edited" marker, with no feed refetch.
  // `setFeed` re-runs the #tag effect below, so with a tag filter on, the
  // tag list is asked for once more.
  const applyPostEdit = useCallback((p: EditedPost) => {
    const patch = (x: FeedPost): FeedPost =>
      x.id === p.id ? { ...x, content: p.content, tags: p.tags, edited_at: p.edited_at } : x;
    setFeed((prev) => (prev ? prev.map(patch) : prev));
    setTagFeed((prev) => (prev && prev.posts ? { ...prev, posts: prev.posts.map(patch) } : prev));
  }, []);
  // The refetchFeed for the campus on screen now. A Delete's answer can land
  // after another campus came on screen (its card is gone by then, still
  // holding the old callbacks); calling that campus's refetchFeed would take
  // the newest seq, throw away this campus's first load and paint the last
  // campus's posts under the new name.
  const refetchFeedRef = useRef(refetchFeed);
  useEffect(() => {
    refetchFeedRef.current = refetchFeed;
  }, [refetchFeed]);
  // A post the viewer deleted, from the post viewer or a card's ⋯ menu: it
  // leaves both lists at once (S68 C5), then the feed refetches as before (a
  // delete can shift the ranked page). That refetch also retires any older
  // load still out (refetchFeed bumps feedSeqRef first thing), so one that
  // predates the delete can't put the post back. Never changes, so a stale
  // caller still reaches today's campus (refetchFeedRef).
  const dropDeletedPost = useCallback((postId: string) => {
    setFeed((prev) => (prev ? prev.filter((p) => p.id !== postId) : prev));
    setTagFeed((prev) =>
      prev?.posts ? { ...prev, posts: prev.posts.filter((p) => p.id !== postId) } : prev,
    );
    void refetchFeedRef.current("refresh");
  }, []);
  // "Mute <club>'s posts" from a card's ⋯ or the post viewer's: one mute for
  // the whole feed. Its cards leave both lists at once (the viewer's own
  // stay), so the toast never says "gone" over a card still there; no
  // refetch then, which would only risk a failure toast over the Undo. An
  // Undo refetches, so the posts come back (wave-2 repair, finding 1).
  const onClubMuteChange = useCallback(
    (club: FeedClub, muted: boolean) => {
      if (!muted) {
        void refetchFeedRef.current("refresh");
        return;
      }
      setFeed((prev) => (prev ? withoutClubPosts(prev, club, viewerId) : prev));
      setTagFeed((prev) => (prev?.posts ? { ...prev, posts: withoutClubPosts(prev.posts, club, viewerId) } : prev));
    },
    [viewerId],
  );
  const clubMute = useClubMute(onClubMuteChange);
  // `tagFeed` for the effect below, which decides before it asks whether a
  // failure has rows to keep; reading the state there would re-run it on
  // every answer. Declared first, so it has caught up when that effect runs.
  const tagFeedRef = useRef(tagFeed);
  useEffect(() => {
    tagFeedRef.current = tagFeed;
  }, [tagFeed]);
  // Bumped by Retry to ask for the #tag list again.
  const [tagAttempt, setTagAttempt] = useState(0);
  useEffect(() => {
    if (!feedTag || feed === null) return;
    let cancelled = false;
    const shown = tagFeedRef.current;
    const hasTagList = !!shown && shown.tag === feedTag && shown.posts !== null;
    const hasLoadedMatches = feed.some((p) => p.tags?.includes(feedTag));
    const line = hasTagList
      ? `Couldn't refresh posts tagged #${feedTag}.`
      : hasLoadedMatches
        ? `Couldn't load every post tagged #${feedTag}.`
        : `Couldn't load posts tagged #${feedTag}.`;
    void (async () => {
      const readToken = engagementReadToken();
      // `feedUrl` already carries `?limit=50` (and `campus=` when visiting).
      const r = await vibeRequest<FeedBody>(
        `${feedUrl}&tag=${encodeURIComponent(feedTag)}`,
        {
          cache: "no-store",
          // With nothing on screen to keep, the pane says it instead.
          quiet: !hasTagList && !hasLoadedMatches,
          failure: line,
        },
      );
      if (cancelled) return;
      const posts = r.ok ? feedPostsFrom(r.data) : null;
      if (posts) {
        seedEngagementFromFeed(posts, readToken);
        // A viewer whose main feed failed still gets Edit on their own cards.
        if (r.ok && typeof r.data.viewerId === "string") setViewerId(r.data.viewerId);
        setTagFeed({
          tag: feedTag,
          posts: withoutReportedPosts(posts, reportedPostIdsRef.current, (p) => p.id),
          failure: null,
        });
        return;
      }
      if (r.ok && (hasTagList || hasLoadedMatches)) {
        // A 2xx without the list, which vibeRequest had no reason to toast.
        toast({ message: asLoadFailure(r, line).message, tone: "error" });
      }
      const failure = hasLoadedMatches ? null : campusLoadFailure(r, line);
      // A list this tag already got stays on screen as it was.
      setTagFeed((prev) =>
        prev && prev.tag === feedTag && prev.posts
          ? prev
          : { tag: feedTag, posts: null, failure },
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [feedTag, feed, tagAttempt, reportedPostIdsRef, feedUrl]);

  // ---------- Swipeable tab scroll sync ----------

  useEffect(() => {
    const el = tabScrollRef.current;
    if (!el) return;
    const idx = tabOrder.indexOf(tab);
    if (idx < 0) return;
    const target = el.clientWidth * idx;
    if (Math.abs(el.scrollLeft - target) < 4) return;
    isProgrammaticScrollRef.current = true;
    el.scrollTo({ left: target, behavior: "smooth" });
    const t = window.setTimeout(() => {
      isProgrammaticScrollRef.current = false;
    }, 420);
    return () => window.clearTimeout(t);
  }, [tab, tabOrder]);

  // ---------- Composer FAB ----------

  const openComposer = () => {
    const r = composerFabRef.current?.getBoundingClientRect();
    setComposerOrigin(
      r ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : undefined,
    );
    setComposerOpen(true);
  };

  // Back to the + when "Post as." or a club's tray closes (the sheet is
  // gone by the next frame, so nothing takes the focus back after this).
  const focusFab = () => {
    requestAnimationFrame(() => composerFabRef.current?.focus({ preventScroll: true }));
  };
  const onFab = () => {
    // A club's tray is open (or its file is still arriving): never stack
    // "Post as." under it.
    if (clubTray) return;
    if (postAs.kind === "post-as") setPostAsOpen(true);
    else openComposer();
  };

  // What the Feed pane shows. With a #tag: the complete list once
  // /api/feed?tag= answers (the loaded matches if its first answer failed;
  // a failed refresh keeps the list); until then the loaded feed's matches,
  // or the skeleton when none have loaded.
  const loadedTagMatches =
    feedTag && feed ? feed.filter((p) => p.tags?.includes(feedTag)) : null;
  const tagAnswer = tagFeed && tagFeed.tag === feedTag ? tagFeed : null;
  const visibleFeed = !feedTag
    ? feed
    : tagAnswer
      ? (tagAnswer.posts ?? (tagAnswer.failure ? null : loadedTagMatches))
      : loadedTagMatches && loadedTagMatches.length > 0
        ? loadedTagMatches
        : null;
  // In place of the list when there's nothing to show: the feed's first
  // load failed, or the #tag answer failed with no loaded match to keep.
  const feedFailure = feed === null ? feedErr : (tagAnswer?.failure ?? null);
  const retryFeed = () => {
    if (feed === null) {
      setFeedErr(null);
      void refetchFeed("first");
    } else {
      // Back to the skeleton, and ask for the #tag list again.
      setTagFeed(null);
      setTagAttempt((n) => n + 1);
    }
  };
  // The open post's club card, from either list (a post opened from the #tag
  // list isn't always in the feed): its name for an officer's Delete confirm
  // (S68 C5), the club for "Mute <club>'s posts".
  const openPostOrg = openPostId
    ? ((
        feed?.find((p) => p.id === openPostId) ??
        tagFeed?.posts?.find((p) => p.id === openPostId)
      )?.org ?? null)
    : null;

  // ---------- Render ----------

  return (
    <main
      // The campus backdrop, shared with the desktop campus page and
      // Settings: cream with a coral bloom in Light, near-black in Night.
      // It is the host class's `--feed-backdrop`, or the drifting layer
      // below when motion is allowed (components/bloom/VibeBloom.tsx).
      className={VIBE_BLOOM_HOST}
      style={{
        minHeight: "100dvh",
        position: "relative",
      }}
    >
      <VibeBloom />
      {/* Campus banner (shared with desktop): campus identity, live stats line, search icon. */}
      <div
        style={{
          paddingTop: "env(safe-area-inset-top, 0px)",
          position: "sticky",
          top: 0,
          zIndex: 6,
        }}
      >
        {/* The banner reads `?campus=` itself, so its title, tile and the
            "IU · JUST LOOKING" eyebrow follow the campus on screen. */}
        <CampusBanner
          compactSearch
          onSearchTap={() => setSearchOpen(true)}
          onOpenCampuses={() => setPickerOpen(true)}
        />
      </div>

      {/* Mounted on every tab so its answer survives a swipe. The wrapper
          has no padding, so a banner that renders nothing adds no height.
          Hidden on Map: the map's height assumes nothing sits between the
          campus banner and the tab strip, and the card would push its
          Recenter button under the tab bar. The push ask shares the slot
          and stays suppressed once the banner has shown (see above). While
          visiting, the Viewing pill takes the slot: confirming home is a
          question for home, and one card at a time. */}
      <div hidden={tab === "map" || isVisiting}>
        <CampusConfirmBanner onVisibleChange={onConfirmBannerVisible} />
        <PushAsk placement="campus" suppressed={pushAskSuppressed} />
      </div>
      {isVisiting && tab !== "map" ? (
        <VisitingBanner
          viewingId={viewingId}
          homeId={homeId}
          onBackHome={() => lookAt(null)}
          style={{ margin: "10px 16px 0" }}
        />
      ) : null}

      <header
        id="otto-mobile-tour-tabs"
        style={{
          padding: "10px 0 4px",
          background: "transparent",
          position: "sticky",
          // Flush under the campus banner, which is a fixed 64px on every tab.
          top: "calc(env(safe-area-inset-top, 0px) + 64px)",
          zIndex: 5,
        }}
      >
        <TabStrip
          active={previewTab && tabOrder.includes(previewTab) ? previewTab : tab}
          onChange={(t) => {
            setPreviewTab(null);
            setTab(t);
          }}
          order={tabOrder}
        />
      </header>

      <div
        id="otto-mobile-tour-feed"
        ref={tabScrollRef}
        onScroll={(e) => {
          if (isProgrammaticScrollRef.current) return;
          const el = e.currentTarget;
          const w = el.clientWidth;
          if (w === 0) return;
          const next = tabOrder[Math.round(el.scrollLeft / w)];
          const preview = next && next !== tab ? next : null;
          if (preview !== previewTab) setPreviewTab(preview);
          // Where scrollend is missing (older iOS Safari): at rest once no
          // pager scroll has come for a moment.
          window.clearTimeout(settleTimerRef.current);
          const hasScrollEnd = "onscrollend" in window;
          if (!hasScrollEnd) {
            settleTimerRef.current = window.setTimeout(() => commitPager(el, tabOrder), 120);
          }
        }}
        onScrollEnd={(e) => commitPager(e.currentTarget, tabOrder)}
        className="vibe-no-scrollbar"
        style={{
          display: "flex",
          overflowX: "auto",
          overflowY: "hidden",
          scrollSnapType: "x mandatory",
          scrollbarWidth: "none",
          msOverflowStyle: "none",
          WebkitOverflowScrolling: "touch",
          width: "100%",
        }}
      >
        <section style={paneStyle}>
          {/* "Your clubs" (Oct 24 2026): each club's newest Board line, the
              desktop's left panel as one sideways band. Above Tonight, in
              the order the tour names them; gone under a tag filter, like
              Tonight. Its empty state opens the Orgs tab. */}
          {feedTag ? null : (
            <QuietBoundary name="your-clubs-row">
              <YourClubsRow
                state={yourClubs}
                onFindClubs={() => {
                  setPreviewTab(null);
                  setTab("orgs");
                }}
              />
            </QuietBoundary>
          )}
          {/* "What's the vibe tonight?": above the strip, and gone under a
              tag filter (the strip is the filter's control there). Null
              while loading and when nothing is on tonight. */}
          {feedTag ? null : (
            <QuietBoundary name="tonight-card"><TonightCard school={school} clubs={tonightClubs} onOpen={() => setTonightOpen(true)} /></QuietBoundary>
          )}
          {/* At the top of the pane (under the Tonight card) so it scrolls
              away with the feed and swipes with the tab; the pane's gap
              separates it from the first card.
              Bleeds past the pane's 16px side padding (-mx-4 px-4) so the
              chips run edge to edge; it hides itself when both lists are
              empty, so the first card just moves up. No auto-roll on the
              phone: snap-scroll only. */}
          <RollingStrip
            data={stripData}
            onPickTag={pickStripTag}
            onPickEvent={pickClubEvent}
            activeTag={feedTag}
            visiting={isVisiting}
            className="vibe-no-scrollbar -mx-4 px-4"
          />
          {/* Visiting: the + is gone (a post always lands on the author's
              home campus), and this line in its place says where one goes. */}
          {isVisiting ? <VisitingComposerNote text={visitingComposerNote(homeId)} /> : null}
          <FeedPane
            posts={visibleFeed}
            loadErr={feedFailure}
            onRetry={retryFeed}
            tag={feedTag}
            // When the filter was just tapped on the strip, its highlighted
            // chip is the filter's "×" (tap again to clear); the plain chip
            // covers every other case (strip hidden, tag not one of its
            // chips, filter from a post card or a ?tag= link).
            showTagChip={showTagChip}
            onOpenPost={(id) => setOpenPostId(id)}
            onPickTag={pickFeedTag}
            onClearTag={() => setFeedTag(null)}
            viewerId={viewerId}
            onEdited={applyPostEdit}
            // A Delete from a card's ⋯: the post leaves at once, its sheet
            // with it (see FeedCard).
            onDeleted={dropDeletedPost}
            // A block made from a card's ⋯ has to take their posts off the
            // screen, or it reads as though nothing happened.
            onBlocked={() => void refetchFeed("refresh")}
            onMuteClub={clubMute.mute}
            visitingName={visitingName}
          />
        </section>
        <section style={paneStyle}>
          {/* Direction E (Dec 8 2026): "For you | All events · N" over one
              view at a time, so a club event's `#event-<id>` row is drawn
              once. EventsPane holds the load failure and the skeleton. */}
          <EventsPane
            tab={evTab}
            school={school}
            events={events}
            loadErr={eventsErr}
            onRetry={() => {
              setEventsErr(null);
              void refetchEvents("first");
            }}
            onPickClubEvent={pickClubEvent}
            onFindClubs={() => setTab("orgs")}
            renderClub={(ev, variant, reason, time) => (
              <EventCard
                ev={ev}
                variant={variant}
                reason={reason}
                slotTime={time}
                onMutate={() => {
                  void refetchEvents("refresh");
                  // An RSVP is exactly what the strip's event chips show.
                  stripData.refresh();
                }}
                onRemoved={(id) => {
                  // A list read already in flight predates the delete: drop it,
                  // or it would put the event back.
                  eventsSeqRef.current += 1;
                  setEvents((prev) => (prev ? prev.filter((e) => e.id !== id) : prev));
                  // The strip's chips are RSVP'd events, this one maybe among them.
                  stripData.refresh();
                }}
                onUpdated={(next) => {
                  eventsSeqRef.current += 1;
                  setEvents((prev) =>
                    prev ? prev.map((e) => (e.id === next.id ? next : e)) : prev,
                  );
                  stripData.refresh();
                }}
                // Visiting: the row's RSVP is off, titled "RSVP works on your
                // home campus", with "RSVP works at home" beside it (shared
                // with desktop; the org page passes the same flag).
                visiting={visitingName !== null}
                opened={openedEventId === ev.id}
                onOpenedChange={(o) => setOpenedEventId(o ? ev.id : null)}
              />
            )}
            visitingName={visitingName}
          />
        </section>
        <section style={paneStyle}>
          <OrgsPane
            lists={orgLists}
            errs={orgErrs}
            local={orgLocal}
            onRetry={() => {
              setOrgErrs(NO_ORG_ERRS);
              void refetchOrgs("first");
            }}
            onChange={onOrgChange}
            visiting={
              isVisiting && viewingId
                ? { id: viewingId, name: visitingName ?? viewingId }
                : null
            }
          />
        </section>
        {(chatV2 === true ? tab !== "chat" : !chatInOrder) ? null : (
          <section style={paneStyle}>
            {/* Keyed so a club joined on the Orgs tab remounts it, and it
                reloads its own club list. Stays while visiting: it lists the
                student's own clubs, not the campus on screen. Gated by the
                flag (2.2): a skeleton until it answers when the URL asks for
                this tab, and the skeleton still (the pane keeps its place
                under the strip) for the moment between the flag's `true`
                and the redirect's landing. */}
            {oldChatMounts ? <ChatPane key={chatKey} onSelectOrg={(o) => setSelectedOrgForChat(o)} /> : <ListSkeleton />}
          </section>
        )}
        {mapHidden ? null : (
          <section style={mapPaneStyle}>
            {/* Keyed by its campus, so another campus starts a fresh map
                (no pan, zoom or open zone carried over). Bare at home. */}
            <MapPane
              key={withCampus("/api/campus-map", viewingId, homeId)}
              viewingId={viewingId}
              homeId={homeId}
            />
          </section>
        )}
      </div>

      {/* Composer FAB — Feed only. Events, Orgs, Chat, and Map have no
          composer flow, and on those tabs the orange + just covered
          content (e.g. the chat send button or a map bubble). Hidden while
          visiting: a post can only land on home (see the note above). */}
      {tab === "feed" && !isVisiting ? (
        <ComposerFab
          ref={composerFabRef}
          onPost={onFab}
          label={postAsFabLabel(postAs)}
          opensSheet={postAs.kind === "post-as"}
        />
      ) : null}

      {/* "Post as." — only for someone who runs a club (see postAs above). */}
      {postAsOpen && postAs.kind === "post-as" ? (
        <PostAsSheet
          clubs={postAs.clubs}
          onYou={() => {
            setPostAsOpen(false);
            openComposer();
          }}
          onClub={(club) => {
            setPostAsOpen(false);
            setClubTray(club);
          }}
          onClose={() => {
            setPostAsOpen(false);
            focusFab();
          }}
        />
      ) : null}

      {/* The picked club's own tray, in the app's theme (Campus is no Night island). */}
      {clubTray ? (
        <PlusSheet
          club={clubTray}
          followAppTheme
          onPosted={() => void refetchFeed("refresh")}
          onEventCreated={() => void refetchEvents("refresh")}
          onClose={() => {
            setClubTray(null);
            focusFab();
          }}
        />
      ) : null}

      {/* Composer */}
      {composerOpen ? (
        <PostComposerMobile
          origin={composerOrigin}
          onClose={() => setComposerOpen(false)}
          onPosted={() => {
            void refetchFeed("refresh");
            setComposerOpen(false);
          }}
        />
      ) : null}

      {/* "Look around." — every campus, both universities, for browsing.
          It never changes home (that's Settings, own university only). */}
      <CampusBrowsePicker
        variant="sheet"
        open={pickerOpen}
        homeId={homeId}
        viewingId={viewingId}
        homeChangeAvailableAt={homeChangeAt}
        onPick={lookAt}
        onClose={() => setPickerOpen(false)}
      />

      {/* Search overlay (mobile) — replaces the squished search bar
          in the banner. Tap the search icon → this slides in from the
          top with a focused input + live results. Follows the campus on
          screen (C5). */}
      {searchOpen ? (
        <CampusSearchOverlay
          onClose={() => setSearchOpen(false)}
          viewingId={viewingId}
          homeId={homeId}
        />
      ) : null}

      {/* Org channels drawer — Discord-style. Swipes in when an org
          is tapped on the Chat tab. Holds the channel list + back +
          search; tapping a channel mounts ConversationView below. */}
      {selectedOrgForChat && oldChatMounts ? (
        <OrgChannelsDrawer
          org={selectedOrgForChat}
          onClose={() => setSelectedOrgForChat(null)}
          onOpenChannel={(c) => setOpenChannel(c)}
        />
      ) : null}

      {/* Channel conversation — opens from the channels drawer OR from
          a /campus?tab=chat&channel=<id> deep link. Reuses
          MessagesMobile's ConversationView so the chat UX, send flow,
          and 3-dot menu all behave identically. */}
      {openChannel && oldChatMounts ? (
        <ConversationView
          threadId={openChannel.id}
          thread={synthesizeChannelThread(openChannel)}
          onClose={() => setOpenChannel(null)}
          backdropCss={
            // The shared list (Oct 22, 2026): "cream" keeps its light
            // paper here, any other key paints from the list.
            openChannel.orgBackdrop ? legacyChatWallpaper(openChannel.orgBackdrop) : null
          }
        />
      ) : null}

      {/* The Tonight sheet, opened from the Feed's Tonight card. A club row
          and "All in Events" close it first, then go to Events, two frames
          later: on iOS Safari, vaul puts the page's old (Feed) scroll back
          one frame after closing, which would undo the scroll to the card
          and leave Events at the Feed's depth (and the tab memory would
          save it there). "All in Events" also shows All again, as it says. */}
      <QuietBoundary name="tonight-sheet"><TonightSheet
        open={tonightOpen}
        onOpenChange={setTonightOpen}
        school={school}
        clubs={tonightClubs}
        onPickClubEvent={(id) => {
          setTonightOpen(false);
          requestAnimationFrame(() => requestAnimationFrame(() => pickClubEvent(id)));
        }}
        onOpenEvents={() => {
          setTonightOpen(false);
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              // All events with the All chip, on the opening day (an empty
              // today moves on to the next day with events, as on load).
              evTab.openAll();
              setTab("events");
            }),
          );
        }}
      /></QuietBoundary>

      {/* Viewers */}
      {openPostId ? (
        <PostViewerMobile
          postId={openPostId}
          viewerId={viewerId}
          // Names the club in an officer's Delete confirm (S68 C5).
          // (The #tag list too: a post opened from there isn't always in the feed.)
          clubName={openPostOrg?.name ?? null}
          // "Mute <club>'s posts" in its ⋯, through this feed's mute so the
          // Undo toast stays up after the viewer closes.
          club={feedClubOf(openPostOrg)}
          onMuteClub={clubMute.mute}
          onClose={() => setOpenPostId(null)}
          onDeleted={() => {
            // The post leaves both lists at once (dropDeletedPost).
            dropDeletedPost(openPostId);
            setOpenPostId(null);
          }}
          // Same reason as the card's ⋯ above: the viewer closes onto this
          // feed, and the blocked person's posts have to be gone from it.
          onBlocked={() => void refetchFeed("refresh")}
          // An edit made in the viewer updates the card under it.
          onEdited={applyPostEdit}
        />
      ) : null}
    </main>
  );
}

// ---------- Push ask ----------

const TOUR_POLL_MS = 500;
/** Past the hook's own start window (script load + 8 s target poll). */
const TOUR_PENDING_MAX_MS = 15_000;

/**
 * True while the campus spotlight tour runs or is queued to start. The tour
 * engine fires no event when it ends, so this polls `OttoTour.isRunning()`
 * and the pending flag until both are clear (the tour can't start again
 * until a remount, so polling stops there). A flag that outlives the start
 * window means the tour never found its target: it retries next visit, and
 * this stays true until then. Starts true so nothing flashes before the
 * first read; storage failure reads as no flag.
 */
function useCampusTourActive(): boolean {
  const [active, setActive] = useState(true);
  useEffect(() => {
    const startedAt = Date.now();
    let timer: number | undefined;
    const tick = () => {
      let pending = false;
      try {
        // The tour's pending flag: "campus" means that leg starts on this mount.
        pending = localStorage.getItem(TOUR_PENDING_KEY) === "campus";
      } catch {
        pending = false;
      }
      const running = window.OttoTour?.isRunning?.() === true;
      setActive(running || pending);
      if (running || (pending && Date.now() - startedAt < TOUR_PENDING_MAX_MS)) {
        timer = window.setTimeout(tick, TOUR_POLL_MS);
      }
    };
    timer = window.setTimeout(tick, 0);
    return () => window.clearTimeout(timer);
  }, []);
  return active;
}

// ---------- Sub-layout ----------

const paneStyle: React.CSSProperties = {
  flex: "0 0 100%",
  scrollSnapAlign: "start",
  padding: "12px 16px 96px",
  minWidth: 0,
  display: "flex",
  flexDirection: "column",
  gap: 10,
};

// Map needs full pane height for the canvas, no horizontal padding.
const mapPaneStyle: React.CSSProperties = {
  flex: "0 0 100%",
  scrollSnapAlign: "start",
  minWidth: 0,
  padding: 0,
  overflow: "hidden",
};

const TAB_LABEL: Record<Tab, string> = {
  feed: "Feed",
  events: "Events",
  orgs: "Orgs",
  chat: "Chat",
  map: "Map",
};

/** The tab labels' ink/paper crossfade, on the press spring's curve. */
const LABEL_FADE = "opacity 320ms var(--vibe-spring-snappy)";

function TabStrip({
  active,
  onChange,
  order,
}: {
  active: Tab;
  onChange: (t: Tab) => void;
  /** The tabs on screen, in order (Map drops out on a closed visited campus). */
  order: readonly Tab[];
}) {
  const tabs = order.map((id) => ({ id, label: TAB_LABEL[id] }));

  // The dark pill slides to the new tab (Oct 18, 2026, motion pass). It is
  // drawn in the open tab's button, so it shrinks with that button's press
  // and stays under its words. On a change it starts where the old pill is
  // on screen (measured, so a press still springing back or a slide still in
  // flight carries over, speed included) and springs home on SPRING_SNAPPY.
  // By hand, not Motion's layoutId: this strip is sticky, and a tab change
  // also moves the page (each tab keeps its own scroll), so layoutId's
  // page-relative boxes would fly the pill in from the old scroll depth.
  // With reduce motion on, the pill just appears.
  const reduce = useReducedMotion();
  const pillX = useMotionValue(0);
  const pillScale = useMotionValue(1);
  const buttonsRef = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({});
  const pillRef = useRef<HTMLSpanElement | null>(null);
  const shownRef = useRef(active);
  useLayoutEffect(() => {
    const from = buttonsRef.current[shownRef.current];
    const to = buttonsRef.current[active];
    shownRef.current = active;
    if (!from || !to || from === to || reduce || !from.offsetWidth || !to.offsetWidth) {
      pillX.jump(0);
      pillScale.jump(1);
      return;
    }
    // On screen a button is scaled about its centre by its press, so a point
    // p px into it sits at rect.left + s * p. At rest the pill covers the
    // button's border box (inset -1 inside the 1px border); it moves by x and
    // scales from its left edge.
    const f = from.getBoundingClientRect();
    const t = to.getBoundingClientRect();
    const fs = f.width / from.offsetWidth;
    const ts = t.width / to.offsetWidth;
    const oldLeft = f.left + fs * pillX.get();
    const oldWidth = fs * pillScale.get() * from.offsetWidth;
    const restWidth = ts * to.offsetWidth;
    const x0 = (oldLeft - t.left) / ts;
    const s0 = oldWidth / restWidth;
    // The old pill's speed, in the new button's terms.
    const vx = (pillX.getVelocity() * fs) / ts;
    const vs = (pillScale.getVelocity() * fs * from.offsetWidth) / restWidth;
    pillX.jump(x0);
    pillScale.jump(s0);
    // Painted at the start now, not on Motion's next frame.
    if (pillRef.current) pillRef.current.style.transform = `translateX(${x0}px) scaleX(${s0})`;
    animate(pillX, 0, { ...SPRING_SNAPPY, velocity: vx });
    animate(pillScale, 1, { ...SPRING_SNAPPY, velocity: vs });
  }, [active, reduce, pillX, pillScale]);

  return (
    <div
      className="vibe-no-scrollbar"
      style={{
        display: "flex",
        gap: 6,
        padding: "0 16px 8px",
        overflowX: "auto",
        scrollbarWidth: "none",
        msOverflowStyle: "none",
        WebkitOverflowScrolling: "touch",
        // Keeps the z-order below inside the strip.
        isolation: "isolate",
      }}
    >
      {tabs.map((t) => {
        const isActive = t.id === active;
        return (
          <button
            key={t.id}
            ref={(el) => {
              buttonsRef.current[t.id] = el;
            }}
            type="button"
            onClick={() => onChange(t.id)}
            className="vibe-press"
            style={{
              position: "relative",
              // The open tab sits over the others, so its sliding pill
              // passes over their 70% paper instead of under it; their
              // words (zIndex 2) stay on top of it.
              zIndex: isActive ? 1 : undefined,
              padding: "7px 14px",
              borderRadius: 999,
              border: "1px solid rgba(var(--scrim-rgb),0.10)",
              // The open tab's charcoal is the pill below, over this.
              background: "var(--paper-70)",
              color: "var(--ink-2)",
              fontFamily: "DM Sans, sans-serif",
              fontSize: 13,
              fontWeight: 700,
              cursor: "pointer",
              WebkitTapHighlightColor: "transparent",
              flexShrink: 0,
            }}
          >
            {isActive ? (
              <motion.span
                ref={pillRef}
                aria-hidden
                style={{
                  x: pillX,
                  scaleX: pillScale,
                  position: "absolute",
                  // Over the border too, as the old charcoal background was,
                  // with the same hairline on it.
                  inset: -1,
                  borderRadius: 999,
                  background: "var(--charcoal)",
                  border: "1px solid rgba(var(--scrim-rgb),0.10)",
                  boxSizing: "border-box",
                  transformOrigin: "0 50%",
                  pointerEvents: "none",
                }}
              />
            ) : null}
            {/* Ink and paper copies of the label crossfade as the pill
                leaves and arrives, so neither word sits paper on paper or
                ink on charcoal mid-slide. */}
            <span style={{ position: "relative", zIndex: 2, display: "inline-grid" }}>
              <span style={{ gridArea: "1 / 1", opacity: isActive ? 0 : 1, transition: LABEL_FADE }}>
                {t.label}
              </span>
              <span
                aria-hidden
                style={{
                  gridArea: "1 / 1",
                  color: "var(--paper)",
                  opacity: isActive ? 1 : 0,
                  transition: LABEL_FADE,
                }}
              >
                {t.label}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

// ---------- Feed pane ----------

/** List items from this index on are past the first screen: they mount as
 *  they are, so a 50-card load doesn't run 50 springs at once. */
const REVEAL_SCREENFUL = 8;

/** A #tag as the database stores it and /api/feed?tag= matches it: no
 *  leading #, lowercase, `a-z 0-9 _`, 1 to 32. Anything else (a hand-edited
 *  ?tag=) is no filter at all.
 *
 *  The READ rule, so an old stored tag like "#1" still filters (Oct 19, 2026,
 *  critique B1). It is `POST_TAG_RE` / `isValidPostTag` in src/lib/posts/tags.ts
 *  copied inline, its twin: tags.ts pulls the word list into the browser
 *  bundle (batch-B3 note 3). It used to allow any letter ("#café"), which no
 *  stored tag can be. */
const FEED_TAG_READ_RE = /^[a-z0-9_]{1,32}$/;
function normalizeFeedTag(raw: string | null | undefined): string | null {
  const t = (raw ?? "").trim().toLowerCase().replace(/^#+/, "");
  return FEED_TAG_READ_RE.test(t) ? t : null;
}

/** `viewerId` is echoed on every 200, so a card knows which posts are yours. */
type FeedBody = { feed?: unknown; posts?: unknown; viewerId?: unknown };

/** The posts in an /api/feed answer. `feed` entries carry theirs under
 *  `.post` (a repost is the "X reposted this" signal on the original, not a
 *  row of its own); `posts` is the same list, flat, kept for legacy
 *  clients. Null when the body has neither, which counts as a failure. */
function feedPostsFrom(data: FeedBody): FeedPost[] | null {
  if (Array.isArray(data.feed)) {
    return (data.feed as Array<{ post?: FeedPost } | null>)
      .map((e) => e?.post)
      .filter((p): p is FeedPost => !!p);
  }
  return Array.isArray(data.posts) ? (data.posts as FeedPost[]) : null;
}

function FeedPane({
  posts,
  loadErr,
  onRetry,
  tag,
  showTagChip,
  onOpenPost,
  onPickTag,
  onClearTag,
  viewerId,
  onEdited,
  onDeleted,
  onBlocked,
  onMuteClub,
  visitingName,
}: {
  posts: FeedPost[] | null;
  /** Why `posts` is null once its load has failed; null while loading. */
  loadErr: LoadFailure | null;
  onRetry: () => void;
  /** Active #tag filter; `posts` is already filtered to it. */
  tag: string | null;
  /** True unless the RollingStrip above is surely showing `tag` highlighted
   *  (the filter was just tapped there): the "#tag ×" chip then stands in
   *  as the visible way to clear the filter. */
  showTagChip: boolean;
  onOpenPost: (id: string) => void;
  onPickTag: (tag: string) => void;
  onClearTag: () => void;
  /** The signed-in viewer, from the feed answer; null until it lands. */
  viewerId: string | null;
  onEdited: (p: EditedPost) => void;
  /** A post deleted from a card's ⋯: take it off both lists. */
  onDeleted: (postId: string) => void;
  /** A block landed from a card's ⋯: reload so their posts go. */
  onBlocked: () => void;
  /** "Mute <club>'s posts" from a card's ⋯: the feed's one mute and Undo toast. */
  onMuteClub: ClubMuteFn;
  /** The campus being looked at when it isn't home; null at home. Its empty
   *  feed can't ask for a first post: the + isn't there and posts go home. */
  visitingName: string | null;
}) {
  const chip = tag && showTagChip ? <FeedTagChip tag={tag} onClear={onClearTag} /> : null;
  if (posts === null) {
    return (
      <>
        {chip}
        {loadErr ? <LoadFailed failure={loadErr} onRetry={onRetry} /> : <PaneSkeleton />}
      </>
    );
  }
  if (posts.length === 0) {
    return (
      <>
        {chip}
        {tag ? (
          <EmptyTab
            title={`Nothing tagged #${tag} yet`}
            body="Posts with this hashtag will show up here."
          />
        ) : visitingName ? (
          <EmptyTab
            title={VISITING_COPY.emptyFeed}
            body={`When students at ${visitingName} post, it shows up here.`}
          />
        ) : (
          <EmptyTab
            title="The feed is quiet"
            body="Be the first to drop a post — tap the + in the corner."
          />
        )}
      </>
    );
  }
  return (
    <>
      {chip}
      {/* Each card rises in once as it first appears, the first screenful a
          beat apart (Oct 18, 2026, motion pass). Keyed by post, so a refresh
          that keeps a card doesn't replay it. Everything a card opens is
          portalled (vaul), so the brief transform traps no fixed overlay. */}
      {posts.map((p, i) => (
        <Reveal key={p.id} delayIndex={i} still={i >= REVEAL_SCREENFUL}>
          <FeedCard
            post={p}
            onOpen={() => onOpenPost(p.id)}
            onPickTag={onPickTag}
            // Owner means author, the same rule as the edit route and desktop.
            isOwner={!!viewerId && p.user_id === viewerId}
            onEdited={onEdited}
            onDeleted={onDeleted}
            onBlocked={onBlocked}
            onMuteClub={onMuteClub}
          />
        </Reveal>
      ))}
    </>
  );
}

/** "#tag ×" above the feed while a tag filter is on, unless the RollingStrip's
 *  own highlighted chip is surely in view (the filter was just tapped there,
 *  so that chip plays this role); tap to clear. */
function FeedTagChip({ tag, onClear }: { tag: string; onClear: () => void }) {
  return (
    <button
      type="button"
      onClick={onClear}
      aria-label={`Clear the #${tag} filter`}
      style={{
        alignSelf: "flex-start",
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        padding: "6px 10px 6px 12px",
        borderRadius: 999,
        border: "1px solid rgba(255,92,53,0.22)",
        background: "var(--tag-bg)",
        color: "var(--tag-ink)",
        fontFamily: "DM Sans, sans-serif",
        fontSize: 13,
        fontWeight: 700,
        cursor: "pointer",
        WebkitTapHighlightColor: "transparent",
      }}
    >
      #{tag}
      <span aria-hidden style={{ fontSize: 16, lineHeight: 1, opacity: 0.75 }}>
        ×
      </span>
    </button>
  );
}

/** In the composer's place while visiting (the FAB is hidden): one dashed
 *  line saying where a new post goes (C5, the canvas's "Viewing Bloomington"
 *  board). Not a button: the way home is the Viewing pill's Back home. */
function VisitingComposerNote({ text }: { text: string }) {
  return (
    <div
      role="note"
      style={{
        display: "flex",
        alignItems: "center",
        gap: 10,
        padding: "12px 14px",
        borderRadius: 16,
        border: "1px dashed rgba(var(--scrim-rgb),0.14)",
        fontFamily: "DM Sans, sans-serif",
        fontSize: 12.5,
        lineHeight: 1.4,
        color: "var(--ink-2)",
      }}
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="var(--ink-muted)"
        strokeWidth="2"
        strokeLinecap="round"
        aria-hidden
        style={{ flexShrink: 0 }}
      >
        <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
      </svg>
      <span style={{ minWidth: 0 }}>{text}</span>
    </div>
  );
}

/** A FeedCard's avatar or author name as a link to their profile. The card
 *  is itself a tap-to-open button, so the click stops here and `onTap`
 *  drops the card's pending open. No handle, no link. */
function AuthorLink({
  href,
  onTap,
  decorative = false,
  style,
  children,
}: {
  /** The speaker's page: a person's profile, or a club's page on a club's
   *  post (postSpeaker). Null draws plain text. */
  href: string | null;
  onTap: () => void;
  /** The avatar repeats the name link, so it stays out of the tab order
   *  and the accessibility tree. */
  decorative?: boolean;
  style?: React.CSSProperties;
  children: React.ReactNode;
}) {
  if (!href) return <>{children}</>;
  return (
    <Link
      href={href}
      onClick={(e) => {
        e.stopPropagation();
        onTap();
      }}
      tabIndex={decorative ? -1 : undefined}
      aria-hidden={decorative || undefined}
      style={{ color: "inherit", textDecoration: "none", ...style }}
    >
      {children}
    </Link>
  );
}

function FeedCard({
  post,
  onOpen,
  onPickTag,
  isOwner,
  onEdited,
  onDeleted,
  onBlocked,
  onMuteClub,
}: {
  post: FeedPost;
  onOpen: () => void;
  /** A #chip on the card filters the feed to that tag. */
  onPickTag: (tag: string) => void;
  /** The viewer wrote this post (its author, club posts included). */
  isOwner: boolean;
  /** An edit saved from the card's ⋯ menu. */
  onEdited: (p: EditedPost) => void;
  /** The post was deleted from the card's ⋯ menu: take it off the lists. */
  onDeleted: (postId: string) => void;
  /** The author was blocked from the card's ⋯ menu. */
  onBlocked: () => void;
  /** "Mute <club>'s posts" from the card's ⋯ menu (the feed's one mute). */
  onMuteClub: ClubMuteFn;
}) {
  // Who the card speaks as: the club on a club's post, for everyone, the
  // officer who wrote it included (Franky, Dec 7, 2026; club-voice.ts). The
  // server sends no `author` on someone else's club post at all.
  const speaker = postSpeaker(post);
  const initials = speaker.name
    .replace(/^@/, "")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
  const time = relativeTime(post.created_at);
  const isVideo = post.media_kind === "video";
  const hasMedia = !!post.media_url || !!post.media_thumbnail_url;
  const thumb = post.media_thumbnail_url || (isVideo ? null : post.media_url);
  // The photo is a CSS background, which has no alt of its own, so a screen
  // reader gets a label built from the name already on this card: the club's
  // on a club post, the author's otherwise.
  const mediaBy = speaker.name === "Member" ? null : speaker.name;
  const mediaLabel = `${isVideo ? "Video" : "Photo"}${mediaBy ? ` posted by ${mediaBy}` : ""}`;

  // Like, save, repost and the comment count live in the shared engagement
  // record (Oct 19, 2026, critique M1; src/lib/posts/engagement-store.ts),
  // the same one the open post reads, so a like inside the post shows here
  // the moment it's tapped, and one here shows there. The feed seeds it; the
  // card's own fields show until then. Each tap flips the record first and a
  // refusal rolls the record back (on every screen), with the toast saying
  // why; a second tap while the first is out is dropped.
  const fallback = useMemo(() => engagementFromFeedPost(post), [post]);
  const eng = usePostEngagement(post.id, fallback);
  const { liked, likeCount, reposted, repostCount, saved, commentCount } = eng;
  // Bumped by the person's own like (tap or double tap), not by `liked`
  // coming back on after a failed unlike: only a like pops the heart.
  const [likeBurst, setLikeBurst] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const tapTimerRef = useRef<number | null>(null);
  const captionRef = useRef<HTMLParagraphElement | null>(null);
  useTagsPastClampOutOfTabOrder(captionRef, `${post.content ?? ""}\u0000${(post.tags ?? []).join(",")}`);

  const toggleLike = useCallback(async () => {
    const tap = beginEngagementTap(post.id, "like", fallback, (c) => ({
      liked: !c.liked,
      likeCount: c.likeCount + (c.liked ? -1 : 1),
    }));
    if (!tap) return;
    const targetLiked = readEngagement(post.id)?.liked === true;
    if (targetLiked) setLikeBurst((n) => n + 1);
    const r = await vibeRequest(`/api/posts/${post.id}/like`, {
      method: targetLiked ? "POST" : "DELETE",
      credentials: "include",
      failure: targetLiked ? "Couldn't like this post." : "Couldn't unlike this post.",
    });
    if (r.ok) tap.commit();
    else tap.rollback();
  }, [fallback, post.id]);

  const toggleRepost = useCallback(async () => {
    const tap = beginEngagementTap(post.id, "repost", fallback, (c) => ({
      reposted: !c.reposted,
      repostCount: c.repostCount + (c.reposted ? -1 : 1),
    }));
    if (!tap) return;
    const target = readEngagement(post.id)?.reposted === true;
    // Reposting is terms-gated: an un-consented account used to watch it
    // silently undo itself. Now it flips back and the toast says why.
    const r = await vibeRequest(`/api/posts/${post.id}/repost`, {
      method: target ? "POST" : "DELETE",
      credentials: "include",
      failure: target ? "Couldn't repost this." : "Couldn't undo your repost.",
    });
    if (r.ok) tap.commit();
    else tap.rollback();
  }, [fallback, post.id]);

  const toggleSave = useCallback(async () => {
    const tap = beginEngagementTap(post.id, "save", fallback, (c) => ({ saved: !c.saved }));
    if (!tap) return;
    const target = readEngagement(post.id)?.saved === true;
    const r = await vibeRequest(`/api/posts/${post.id}/save`, {
      method: target ? "POST" : "DELETE",
      credentials: "include",
      failure: target
        ? "Couldn't save this post."
        : "Couldn't remove this from your saved posts.",
    });
    if (r.ok) tap.commit();
    else tap.rollback();
  }, [fallback, post.id]);

  useEffect(() => {
    return () => {
      if (tapTimerRef.current) window.clearTimeout(tapTimerRef.current);
    };
  }, []);

  // Manual tap-vs-double-tap split. Single tap fires after 240ms so the
  // double-tap window has time to land. Double-tap toggles like once
  // (so it works as both "like" and "unlike") — was force-liking each
  // time, which made repeated double-taps stack the count.
  const handleCardClick = useCallback(() => {
    if (tapTimerRef.current) {
      window.clearTimeout(tapTimerRef.current);
      tapTimerRef.current = null;
      void toggleLike();
      return;
    }
    tapTimerRef.current = window.setTimeout(() => {
      tapTimerRef.current = null;
      onOpen();
    }, 240);
  }, [onOpen, toggleLike]);

  // A link or #chip inside the card handles its own tap: its handler stops
  // the click reaching the card, and this drops a first tap still waiting
  // out the double-tap window, so the post doesn't open as well.
  const cancelPendingOpen = () => {
    if (tapTimerRef.current) {
      window.clearTimeout(tapTimerRef.current);
      tapTimerRef.current = null;
    }
  };

  // A moderator took this down, and only its author is ever served the row:
  // `/api/feed` sends `removed_at` / `removed_reason` on their own removed
  // post (RLS keeps it from everyone else; see the desktop FeedPost type).
  // Not a button, and no ⋯ menu: there is nothing behind it to open, and
  // nobody edits or deletes a removed post.
  if (isOwner && post.removed_at) {
    return (
      <RemovedContentCard
        kind="post"
        removedAt={post.removed_at}
        removedReason={post.removed_reason}
      />
    );
  }

  return (
    // A plain box, not a <button>: it holds real buttons (More actions, the
    // #chips, Like, Comment, Repost, Save) and a button inside a button is
    // invalid HTML. A tap anywhere on it still opens the post and a double
    // tap likes it; by keyboard the Comment button opens the same post.
    <div
      // Taps in this card's sheets (Post options, Send to chats, Edit post)
      // reach here through their portals in React's tree, but aren't inside
      // the card on the page: they neither open nor like the post. Checked
      // here rather than stopped in the sheets, so their clicks still reach
      // the document, where a phone's tap outside a sheet closes it.
      onClick={(e) => {
        if (!e.currentTarget.contains(e.target as Node)) return;
        handleCardClick();
      }}
      style={{
        width: "100%",
        background: "var(--glass)",
        border: "1px solid var(--glass-border)",
        borderRadius: 18,
        padding: 14,
        textAlign: "left",
        cursor: "pointer",
        WebkitTapHighlightColor: "transparent",
        boxShadow: "var(--card-shadow)",
        position: "relative",
        overflow: "hidden",
        // A column, so the repost line above the author is only as wide as
        // its words (its `alignSelf`); every other child still fills the row.
        display: "flex",
        flexDirection: "column",
      }}
    >
      {/* "Maya and 6 others reposted", above the author (Oct 19, 2026,
          critique M2): tap it for "Reposted by". Only when someone you
          follow reposted it; never generic popularity. */}
      <FriendRepostLine
        postId={post.id}
        reposters={post.friend_reposters}
        repostCount={repostCount}
        viewerReposted={reposted}
        variant="phone"
        onPress={cancelPendingOpen}
      />
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <AuthorLink
          href={speaker.href}
          onTap={cancelPendingOpen}
          decorative
          style={{ display: "flex", flexShrink: 0 }}
        >
          <div
            style={{
              width: 36,
              height: 36,
              // A club's tile is square-cornered, as on the computer's feed.
              borderRadius: speaker.kind === "club" ? 10 : 999,
              background: speaker.imageUrl
                ? `url(${speaker.imageUrl}) center/cover`
                : "#FFD3C2",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "#1C1C1E",
              fontFamily: "Fraunces, serif",
              fontWeight: 800,
              fontSize: 13,
              flexShrink: 0,
              border: "1px solid var(--glass-border-60, rgba(255,255,255,0.6))",
            }}
          >
            {!speaker.imageUrl ? initials || "?" : null}
          </div>
        </AuthorLink>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div
            style={{
              fontFamily: "Fraunces, serif",
              fontSize: 14,
              fontWeight: 800,
              color: "var(--charcoal)",
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            <AuthorLink href={speaker.href} onTap={cancelPendingOpen}>
              {speaker.name}
            </AuthorLink>
            {speaker.kind === "club" ? (
              <span style={{ marginLeft: 4, display: "inline-flex", verticalAlign: "-1px" }}>
                <ClubSeal verified={speaker.verified} size={12} />
              </span>
            ) : null}
          </div>
          <div
            style={{
              fontFamily: "DM Sans, sans-serif",
              fontSize: 11.5,
              color: "var(--ink-muted)",
              fontWeight: 600,
              letterSpacing: "0.02em",
            }}
          >
            {speaker.handleLabel ? `${speaker.handleLabel} · ` : ""}
            {time}
            {post.edited_at ? " · Edited" : ""}
          </div>
        </div>
        {/* 3-dot menu: Send to chats, Copy link, then Edit post and Delete post (your own) or Mute <club>'s posts on a club post and Report post (others'), with Delete post for a club officer too. See postSheetRows. */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setMenuOpen(true);
          }}
          aria-label="More actions"
          className="vibe-press"
          style={{
            width: 30,
            height: 30,
            borderRadius: 999,
            border: "1px solid rgba(var(--scrim-rgb),0.06)",
            background: "var(--paper-62)",
            color: "var(--ink-2)",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            cursor: "pointer",
            flexShrink: 0,
            WebkitTapHighlightColor: "transparent",
          }}
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden>
            <circle cx="3" cy="8" r="1.6" />
            <circle cx="8" cy="8" r="1.6" />
            <circle cx="13" cy="8" r="1.6" />
          </svg>
        </button>
      </div>

      {post.content ? (
        <p
          ref={captionRef}
          style={{
            margin: "10px 0 0",
            fontFamily: "DM Sans, sans-serif",
            fontSize: 14,
            color: "var(--charcoal)",
            lineHeight: 1.45,
            display: "-webkit-box",
            WebkitLineClamp: 4,
            WebkitBoxOrient: "vertical",
            overflow: "hidden",
            whiteSpace: "pre-wrap",
            wordBreak: "break-word",
          }}
        >
          {/* Tags are tappable right in the caption, and only the ones the
              post saved (Oct 19, 2026, critique decisions 3-5): the chip row
              that used to sit under the photo is gone. A tag filters the
              feed instead of opening the post. */}
          {captionSegments(post.content, post.tags).map((seg, i) =>
            seg.kind === "tag" ? (
              <button
                key={i}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  cancelPendingOpen();
                  onPickTag(seg.tag);
                }}
                aria-label={`Show posts tagged #${seg.tag}`}
                style={CAPTION_TAG_STYLE}
              >
                {seg.text}
              </button>
            ) : (
              <span key={i}>{seg.text}</span>
            ),
          )}
        </p>
      ) : null}

      {hasMedia && thumb ? (
        <div
          role="img"
          aria-label={mediaLabel}
          // Sentry names an element by its label when it times a tap or the
          // largest thing painted, and this label holds a name (Privacy
          // Policy 3d). With this it writes "PostMedia" and never reads it.
          data-sentry-element="PostMedia"
          style={{
            marginTop: 10,
            position: "relative",
            width: "100%",
            aspectRatio: "1 / 1",
            borderRadius: 14,
            overflow: "hidden",
            background: `url(${thumb}) center/cover, #1C1C1E`,
          }}
        >
          {isVideo ? (
            <span
              aria-hidden
              style={{
                position: "absolute",
                top: "50%",
                left: "50%",
                transform: "translate(-50%, -50%)",
                width: 44,
                height: 44,
                borderRadius: "50%",
                background: "rgba(0,0,0,0.55)",
                color: "#fff",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor">
                <path d="M3 1L13 8 3 15z" />
              </svg>
            </span>
          ) : null}
        </div>
      ) : null}

      {/* Action row — heart + comments + views. Heart is a real button
          and stops click propagation so toggling like doesn't also
          fire the card's tap-to-open. Double-tapping anywhere else on
          the card also likes (see handleCardClick). */}
      <div
        style={{
          marginTop: 10,
          display: "flex",
          alignItems: "center",
          gap: 14,
          fontFamily: "DM Sans, sans-serif",
          fontSize: 12,
          color: "var(--ink-muted)",
          fontWeight: 700,
          letterSpacing: "0.02em",
        }}
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            void toggleLike();
          }}
          aria-label={liked ? "Unlike" : "Like"}
          aria-pressed={liked}
          className="vibe-press vibe-toggle"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            padding: "4px 8px",
            borderRadius: 999,
            border: "1px solid rgba(var(--scrim-rgb),0.06)",
            background: liked ? "rgba(255,92,53,0.10)" : "var(--paper-55)",
            // The count is words: --tag-ink (the old #E04A26 was 3.5:1 on
            // this chip in Light). The heart keeps its coral below.
            color: liked ? "var(--tag-ink)" : "var(--ink-2)",
            fontFamily: "inherit",
            fontWeight: 700,
            cursor: "pointer",
            WebkitTapHighlightColor: "transparent",
          }}
        >
          {/* A like (tap or double tap) pops the heart (motion pass). */}
          <LikeBurst liked={liked} burst={likeBurst}>
            <svg
              width="14"
              height="14"
              viewBox="0 0 20 20"
              fill={liked ? "#FF5C35" : "none"}
              stroke={liked ? "#FF5C35" : "currentColor"}
              strokeWidth="1.8"
              aria-hidden
            >
              <path
                d="M10 17s-6-3.6-6-8.2A3.8 3.8 0 0 1 7.8 5c1.3 0 2.4.65 2.95 1.65A3.4 3.4 0 0 1 13.7 5 3.8 3.8 0 0 1 17.5 8.8C17.5 13.4 11.5 17 11.5 17z"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </LikeBurst>
          {compactCount(likeCount)}
        </button>

        {/* Comment — opens the post viewer (which has the comments
            drawer); same destination as tapping the card body, just
            with the explicit icon affordance. */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            // Cancel any pending single-tap timer so we don't double-fire.
            if (tapTimerRef.current) {
              window.clearTimeout(tapTimerRef.current);
              tapTimerRef.current = null;
            }
            onOpen();
          }}
          aria-label="Comment"
          className="vibe-press"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            padding: "4px 8px",
            borderRadius: 999,
            border: "1px solid rgba(var(--scrim-rgb),0.06)",
            background: "var(--paper-55)",
            color: "var(--ink-2)",
            fontFamily: "inherit",
            fontWeight: 700,
            cursor: "pointer",
            WebkitTapHighlightColor: "transparent",
          }}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
          >
            <path d="M2.5 4a1.5 1.5 0 0 1 1.5-1.5h8a1.5 1.5 0 0 1 1.5 1.5v6A1.5 1.5 0 0 1 12 11.5H5.6L2.5 14V4z" />
          </svg>
          {compactCount(commentCount)}
        </button>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            void toggleRepost();
          }}
          aria-label={reposted ? "Undo repost" : "Repost"}
          aria-pressed={reposted}
          className="vibe-press vibe-toggle"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            padding: "4px 8px",
            borderRadius: 999,
            border: "1px solid rgba(var(--scrim-rgb),0.06)",
            background: reposted
              ? "rgba(46,160,72,0.12)"
              : "var(--paper-55)",
            color: reposted ? "#2E8242" : "var(--ink-2)",
            fontFamily: "inherit",
            fontWeight: 700,
            cursor: "pointer",
            WebkitTapHighlightColor: "transparent",
            // The lift when on, the press and the fill fade: .vibe-toggle.
            ["--vibe-on-scale" as string]: 1.03,
          }}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 22 22"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
          >
            <path d="M4 9V7a2 2 0 0 1 2-2h10l-2.5-2.5" />
            <path d="M18 13v2a2 2 0 0 1-2 2H6l2.5 2.5" />
          </svg>
          {compactCount(repostCount)}
        </button>

        {/* Views — small inline metric. Kept subtle so the three
            action buttons read as the primary affordances. */}
        {post.view_count > 0 ? (
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              color: "var(--ink-muted)",
            }}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 16 16"
              fill="none"
              aria-hidden
            >
              <path
                d="M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8s-2.5 4.5-6.5 4.5S1.5 8 1.5 8z"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinejoin="round"
              />
              <circle cx="8" cy="8" r="2" stroke="currentColor" strokeWidth="1.4" />
            </svg>
            {post.view_count}
          </span>
        ) : null}

        {/* Save (bookmark) — pinned to the right of the action row.
            Separate from like/repost since the save list is private
            to the viewer. */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            void toggleSave();
          }}
          aria-label={saved ? "Unsave" : "Save"}
          aria-pressed={saved}
          className="vibe-press vibe-toggle"
          style={{
            marginLeft: "auto",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            width: 30,
            height: 30,
            borderRadius: 999,
            border: "1px solid rgba(var(--scrim-rgb),0.06)",
            background: saved
              ? "rgba(var(--scrim-rgb),0.10)"
              : "var(--paper-55)",
            color: saved ? "var(--charcoal)" : "var(--ink-2)",
            cursor: "pointer",
            WebkitTapHighlightColor: "transparent",
            // The lift when on, the press and the fill fade: .vibe-toggle.
            ["--vibe-on-scale" as string]: 1.05,
          }}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 20 20"
            fill={saved ? "currentColor" : "none"}
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
          >
            <path d="M5 3.5h10v14L10 14l-5 3.5z" />
          </svg>
        </button>
      </div>

      {menuOpen ? (
        <PostActionsSheet
          postId={post.id}
          postTitle={post.content ?? ""}
          postPosterUrl={post.media_thumbnail_url ?? post.media_url ?? null}
          // A club's post offers no Mute or Block on its officer: that would
          // name them (club-voice.ts). Muting the club is in this sheet.
          authorId={blockableAuthor(post)?.id ?? null}
          authorName={blockableAuthor(post)?.name ?? null}
          shareByName={speaker.name === "Member" ? null : speaker.name}
          isOwner={isOwner}
          removed={!!post.removed_at}
          // The server's own answer (`viewer_can_delete`) covers the author
          // and a current club owner / admin; missing means no Delete.
          canDelete={post.viewer_can_delete === true && !post.removed_at}
          clubName={post.org?.name ?? null}
          // A club card offers "Mute <club>'s posts" (not on your own post).
          club={feedClubOf(post.org)}
          onMuteClub={onMuteClub}
          initialContent={post.content ?? ""}
          hasMedia={!!post.media_url}
          onEdited={onEdited}
          // The card leaves the list at once and takes this sheet with it.
          // The sheet never animates closed (it unmounts on onClose, as on
          // Cancel), and vaul's unmount puts the page's scroll back, so
          // there is no close to wait out, unlike ReportSheet's drawers
          // (REPORTED_POST_DROP_MS on desktop).
          onDeleted={() => onDeleted(post.id)}
          onBlocked={onBlocked}
          onClose={() => setMenuOpen(false)}
        />
      ) : null}
    </div>
  );
}

// ---------- Events pane ----------

/** A club event's row in either view: CampusMobile's EventCard, "pick" or "slot". */
type RenderPhoneClub = (
  ev: CampusEvent,
  variant: "pick" | "slot",
  reason: string | null,
  time?: string,
) => React.ReactNode;

/**
 * The Events tab (direction E, Dec 8 2026; PLAN.md §5a): the "For you |
 * All events · N" switch over one view at a time. Every decision lives in
 * `useEventsTab` (shared with desktop); this draws it.
 *
 * - A failed first read of club events: LoadFailed + Retry, and Tonight's
 *   school rows still show under it (club rows go). No switch.
 * - Not ready (events, school, the clock or the clubs read still out): the
 *   skeleton, so the default view is decided once and never flips on load.
 */
function EventsPane({
  tab,
  school,
  events,
  loadErr,
  onRetry,
  onPickClubEvent,
  onFindClubs,
  renderClub,
  visitingName,
}: {
  tab: EventsTab;
  /** School and athletics events: Tonight and All events mix them in. */
  school: SchoolEventsState;
  events: CampusEvent[] | null;
  loadErr: LoadFailure | null;
  onRetry: () => void;
  /** Tonight's club rows hand off to the event's own row (never a second Going). */
  onPickClubEvent: (id: string) => void;
  /** For you's no-picks card: the Orgs tab. */
  onFindClubs: () => void;
  renderClub: RenderPhoneClub;
  /** The campus being looked at when it isn't home; null at home. */
  visitingName: string | null;
}) {
  if (events === null && loadErr) {
    return (
      <>
        <LoadFailed failure={loadErr} onRetry={onRetry} />
        <QuietBoundary name="tonight-section"><TonightSection
          variant="compact"
          layout="phone"
          school={school}
          clubs={NO_CLUB_EVENTS}
          filter="all"
          onPickClubEvent={onPickClubEvent}
        /></QuietBoundary>
      </>
    );
  }
  if (!tab.ready || tab.view === null) return <PaneSkeleton />;
  const view = tab.view;
  // A switch starts the new view at its top (the switch sits at the top of
  // the pane, so the page's top).
  const switchTo = (next: "for-you" | "all") => {
    tab.setView(next);
    if (window.scrollY > 0) window.scrollTo({ top: 0 });
  };
  return (
    <>
      <EventsViewSwitch
        layout="phone"
        value={view}
        onChange={switchTo}
        allCount={tab.allCount}
        lastShort={tab.model.lastShort}
      />
      <div id={EVENTS_VIEW_PANEL_ID} role="tabpanel" aria-labelledby={EVENTS_TAB_IDS[view]}>
        {view === "for-you" ? (
          <ForYouView
            layout="phone"
            picks={tab.picks}
            picksKnown={tab.picksKnown}
            tonight={
              <QuietBoundary name="tonight-section"><TonightSection
                variant="compact"
                layout="phone"
                school={school}
                clubs={events}
                filter="all"
                onPickClubEvent={onPickClubEvent}
              /></QuietBoundary>
            }
            allCount={tab.allCount}
            onSeeAll={() => {
              switchTo("all");
              // The link unmounts with For you: hand focus to the All events
              // tab (the tabbable one once the view is "all").
              requestAnimationFrame(() => {
                document
                  .getElementById(EVENTS_TAB_IDS.all)
                  ?.focus({ preventScroll: true });
              });
            }}
            onFindClubs={onFindClubs}
            renderClub={renderClub}
          />
        ) : (
          <AllEventsView
            layout="phone"
            model={tab.model}
            selected={tab.day}
            onSelect={tab.setDay}
            moved={tab.moved}
            filter={tab.filter}
            onFilter={tab.setFilter}
            showChips={school.on}
            renderClub={renderClub}
            emptyNode={eventsEmptyNode(tab.filter, visitingName)}
          />
        )}
      </div>
    </>
  );
}

/** All events with nothing in it, under each chip; the copy is the old pane's. */
function eventsEmptyNode(filter: TonightFilter, visitingName: string | null): React.ReactNode {
  // The club lists' own "nothing yet" line, at home or while visiting.
  const clubsBody = visitingName
    ? `When clubs at ${visitingName} post events, they'll show up here.`
    : "When clubs post events, they'll show up here.";
  if (filter === "school") {
    return <EmptyTab title={TONIGHT_COPY.noSchoolWeek} body={TONIGHT_COPY.noSchoolWeekBody} />;
  }
  if (filter === "clubs") {
    return <EmptyTab title={TONIGHT_COPY.noClubsComing} body={clubsBody} />;
  }
  return visitingName ? (
    <EmptyTab title={VISITING_COPY.emptyEvents} body={clubsBody} />
  ) : (
    <EmptyTab title="Nothing scheduled" body={clubsBody} />
  );
}

// ---------- Chat pane ----------

// Discord-style: Chat tab shows a dark surface listing the user's
// joined orgs (each as a server-card). Tap an org → channels drawer
// slides in from the right (own component below). Tap a channel in
// the drawer → ConversationView slides in over it.
function ChatPane({
  onSelectOrg,
}: {
  onSelectOrg: (org: JoinedOrg) => void;
}) {
  const [joinedOrgs, setJoinedOrgs] = useState<JoinedOrg[] | null>(null);
  const [loadErr, setLoadErr] = useState<LoadFailure | null>(null);
  // Bumped by Retry to run the load again.
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const r = await vibeRequest<{ orgs?: unknown }>("/api/orgs?filter=mine", {
        cache: "no-store",
        quiet: true,
        failure: "Couldn't load your org chats.",
      });
      if (cancelled) return;
      if (r.ok && Array.isArray(r.data.orgs)) {
        setLoadErr(null);
        setJoinedOrgs(r.data.orgs as JoinedOrg[]);
      } else {
        setLoadErr(asLoadFailure(r, "Couldn't load your org chats."));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const filtered = (joinedOrgs ?? []).filter((o) =>
    query.trim()
      ? o.name.toLowerCase().includes(query.trim().toLowerCase()) ||
        o.handle.toLowerCase().includes(query.trim().toLowerCase())
      : true,
  );

  return (
    <div
      style={{
        // Dark Discord-like surface that "persists" through the chat
        // navigation stack. The campus shell behind stays cream; this
        // pane covers it for the Chat tab.
        background:
          "linear-gradient(180deg, #1A1B1F 0%, #16171B 100%)",
        margin: "-12px -16px 0",
        padding: "14px 14px 32px",
        minHeight: "calc(100dvh - 220px)",
        color: "#E7E7EA",
        borderTopLeftRadius: 12,
        borderTopRightRadius: 12,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          marginBottom: 10,
        }}
      >
        <span
          style={{
            fontFamily: "Fraunces, serif",
            fontSize: 18,
            fontWeight: 800,
            letterSpacing: "-0.2px",
            color: "#fff",
          }}
        >
          Servers
        </span>
      </div>

      <div style={{ position: "relative", marginBottom: 12 }}>
        <span
          aria-hidden
          style={{
            position: "absolute",
            left: 12,
            top: "50%",
            transform: "translateY(-50%)",
            color: "rgba(255,255,255,0.42)",
            display: "inline-flex",
          }}
        >
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
            <circle cx="6" cy="6" r="4.2" stroke="currentColor" strokeWidth="1.4" />
            <path d="M9.5 9.5l3 3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          </svg>
        </span>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          type="search"
          placeholder="Search servers"
          style={{
            width: "100%",
            padding: "9px 12px 9px 34px",
            borderRadius: 10,
            border: "1px solid rgba(255,255,255,0.10)",
            background: "rgba(255,255,255,0.06)",
            color: "#fff",
            fontSize: 14,
            outline: "none",
            fontFamily: "DM Sans, sans-serif",
          }}
        />
      </div>

      {joinedOrgs === null ? (
        loadErr ? (
          <LoadFailed
            failure={loadErr}
            tone="dark"
            onRetry={() => {
              setLoadErr(null);
              setAttempt((n) => n + 1);
            }}
          />
        ) : (
          <ChatDarkSkeleton />
        )
      ) : filtered.length === 0 ? (
        <div
          style={{
            padding: "48px 18px",
            textAlign: "center",
            color: "rgba(255,255,255,0.62)",
            fontFamily: "DM Sans, sans-serif",
            fontSize: 13.5,
            lineHeight: 1.55,
          }}
        >
          {query.trim() ? (
            <>No servers match &ldquo;{query}&rdquo;.</>
          ) : (
            <>
              No org chats yet. Join an org to get its channels.
            </>
          )}
        </div>
      ) : (
        <ul
          style={{
            listStyle: "none",
            margin: 0,
            padding: 0,
            display: "flex",
            flexDirection: "column",
            gap: 6,
          }}
        >
          {filtered.map((org) => (
            <li key={org.id}>
              <button
                type="button"
                onClick={() => onSelectOrg(org)}
                style={{
                  width: "100%",
                  display: "flex",
                  alignItems: "center",
                  gap: 12,
                  padding: 12,
                  borderRadius: 14,
                  border: "1px solid rgba(255,255,255,0.06)",
                  background: "rgba(255,255,255,0.04)",
                  textAlign: "left",
                  cursor: "pointer",
                  WebkitTapHighlightColor: "transparent",
                  color: "inherit",
                }}
              >
                <div
                  style={{
                    width: 46,
                    height: 46,
                    borderRadius: 14,
                    background: org.logo_url
                      ? `url(${org.logo_url}) center/cover`
                      : "linear-gradient(135deg,#5865F2 0%,#7B5FE0 100%)",
                    border: "1px solid rgba(255,255,255,0.10)",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    color: "#fff",
                    fontFamily: "Fraunces, serif",
                    fontWeight: 800,
                    fontSize: 16,
                    flexShrink: 0,
                  }}
                >
                  {!org.logo_url
                    ? org.name
                        .split(/\s+/)
                        .slice(0, 2)
                        .map((p) => p[0]?.toUpperCase() ?? "")
                        .join("")
                    : null}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      fontFamily: "Fraunces, serif",
                      fontSize: 15.5,
                      fontWeight: 800,
                      color: "#fff",
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                  >
                    {org.name}
                  </div>
                  <div
                    style={{
                      marginTop: 2,
                      fontFamily: "DM Sans, sans-serif",
                      fontSize: 12,
                      color: "rgba(255,255,255,0.55)",
                      fontWeight: 600,
                    }}
                  >
                    @{org.handle}
                  </div>
                </div>
                <span
                  aria-hidden
                  style={{
                    color: "rgba(255,255,255,0.45)",
                    fontSize: 18,
                    flexShrink: 0,
                  }}
                >
                  ›
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ChatDarkSkeleton() {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          style={{
            height: 70,
            borderRadius: 14,
            background: "rgba(255,255,255,0.04)",
            border: "1px solid rgba(255,255,255,0.06)",
          }}
        />
      ))}
    </div>
  );
}

type JoinedOrg = {
  id: string;
  handle: string;
  name: string;
  logo_url: string | null;
  verified?: boolean;
  role?: string;
  backdrop_preset?: BackdropKey | null;
};

type ChannelRow = {
  id: string;
  name: string;
  topic: string | null;
  is_private: boolean;
  pinned: boolean | null;
  position: number | null;
};

/** Info passed from the channels drawer up to the parent so the
 *  ConversationView's top bar can render #name without a separate
 *  fetch. The channel id alone is enough to load messages — the
 *  rest is for chrome. */
type OpenChannel = {
  id: string;
  name: string | null;
  orgName: string | null;
  orgLogo: string | null;
  /** The org's chosen backdrop preset — drives the chat wallpaper so
   *  mobile matches what the user sees in desktop's ChannelMain. */
  orgBackdrop: BackdropKey | null;
};

/** Build a ThreadEntry-shaped object so ConversationView's top bar
 *  can show #channel-name + org logo, even for channels not yet in
 *  the user's pre-fetched threads list. */
function synthesizeChannelThread(c: OpenChannel) {
  if (!c.name) return null;
  return {
    id: c.id,
    type: "org" as const,
    name: `# ${c.name}`,
    photo_url: c.orgLogo,
    peer: null,
    members: [],
    last_message: null,
    last_read_at: null,
    accepted_at: new Date().toISOString(),
  } as Parameters<typeof ConversationView>[0]["thread"];
}

function sortChannels(a: ChannelRow, b: ChannelRow): number {
  if (!!b.pinned !== !!a.pinned) return Number(!!b.pinned) - Number(!!a.pinned);
  const ap = a.position ?? 1000;
  const bp = b.position ?? 1000;
  if (ap !== bp) return ap - bp;
  return a.name.localeCompare(b.name);
}

/** Discord-style channels drawer. Slides in from the right when an
 *  org is tapped on the Chat tab. Dark themed. Top bar has back +
 *  org name + search + settings. List shows channels grouped by
 *  Public / Private. Tap a channel → opens ConversationView via the
 *  parent's onOpenChannel callback. */
function OrgChannelsDrawer({
  org,
  onClose,
  onOpenChannel,
}: {
  org: JoinedOrg;
  onClose: () => void;
  onOpenChannel: (c: OpenChannel) => void;
}) {
  const [channels, setChannels] = useState<ChannelRow[] | null>(null);
  const [loadErr, setLoadErr] = useState<LoadFailure | null>(null);
  // Bumped by Retry to run the load again.
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");

  // Hide the bottom tab bar while this drawer is up — reuses the
  // existing CSS rule that ConversationView leverages so the chat
  // stack feels fullscreen.
  useEffect(() => {
    document.body.classList.add("vibe-composer-open");
    return () => document.body.classList.remove("vibe-composer-open");
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const r = await vibeRequest<{ channels?: unknown }>(
        `/api/orgs/${encodeURIComponent(org.handle)}/channels`,
        {
          cache: "no-store",
          quiet: true,
          failure: "Couldn't load this org's channels.",
        },
      );
      if (cancelled) return;
      if (r.ok && Array.isArray(r.data.channels)) {
        setLoadErr(null);
        setChannels(r.data.channels as ChannelRow[]);
      } else {
        setLoadErr(asLoadFailure(r, "Couldn't load this org's channels."));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [org.handle, attempt]);

  const all = (channels ?? []).filter((c) =>
    query.trim()
      ? c.name.toLowerCase().includes(query.trim().toLowerCase())
      : true,
  );
  const publicChannels = all.filter((c) => !c.is_private).sort(sortChannels);
  const privateChannels = all.filter((c) => c.is_private).sort(sortChannels);

  return (
    <Drawer.Root open direction="right" onOpenChange={(o) => { if (!o) onClose(); }}>
      <Drawer.Portal>
        <Drawer.Overlay
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.55)",
            // Sit below ConversationView (overlay 1099 / content 1100)
            // so opening a channel can stack the chat on top of this
            // drawer instead of being hidden behind it.
            zIndex: 1080,
          }}
        />
        <Drawer.Content
          style={{
            position: "fixed",
            top: 0,
            right: 0,
            bottom: 0,
            width: "100%",
            // Mirror the desktop chat backdrop: each org picks a background
            // (src/lib/orgs/backdrops.ts, the one list, Oct 22, 2026), and
            // that gradient flows through the mobile channel rail + the
            // conversation below it. A row without one reads as "cream",
            // the light paper these panes were drawn for (the `tone` below
            // agrees); a key this bundle doesn't know paints the default.
            background: legacyChatWallpaper(org.backdrop_preset ?? "cream"),
            color: "#E7E7EA",
            zIndex: 1081,
            outline: "none",
            display: "flex",
            flexDirection: "column",
          }}
          aria-describedby={undefined}
        >
          <Drawer.Title
            style={{
              position: "absolute",
              width: 1,
              height: 1,
              padding: 0,
              margin: -1,
              overflow: "hidden",
              clip: "rect(0,0,0,0)",
              whiteSpace: "nowrap",
              border: 0,
            }}
          >
            {org.name} channels
          </Drawer.Title>

          {/* Top bar */}
          <header
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              padding:
                "calc(env(safe-area-inset-top, 0px) + 10px) 12px 10px",
              background: "rgba(255,255,255,0.04)",
              borderBottom: "1px solid rgba(255,255,255,0.06)",
              flexShrink: 0,
            }}
          >
            <button
              type="button"
              onClick={onClose}
              aria-label="Back"
              style={{
                width: 38,
                height: 38,
                borderRadius: 999,
                border: "none",
                background: "transparent",
                color: "#E7E7EA",
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                WebkitTapHighlightColor: "transparent",
              }}
            >
              <svg width="22" height="22" viewBox="0 0 22 22" fill="none" aria-hidden>
                <path
                  d="M14 4L7 11l7 7"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
            <div
              style={{
                width: 32,
                height: 32,
                borderRadius: 10,
                background: org.logo_url
                  ? `url(${org.logo_url}) center/cover`
                  : "linear-gradient(135deg,#5865F2 0%,#7B5FE0 100%)",
                border: "1px solid rgba(255,255,255,0.10)",
                flexShrink: 0,
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                color: "#fff",
                fontFamily: "Fraunces, serif",
                fontWeight: 800,
                fontSize: 12,
              }}
            >
              {!org.logo_url
                ? org.name.split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? "").join("")
                : null}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <Link
                href={`/orgs/${encodeURIComponent(org.handle)}`}
                style={{
                  fontFamily: "Fraunces, serif",
                  fontSize: 16,
                  fontWeight: 800,
                  color: "#fff",
                  textDecoration: "none",
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  display: "block",
                }}
              >
                {org.name}
              </Link>
              <div
                style={{
                  fontFamily: "DM Sans, sans-serif",
                  fontSize: 11.5,
                  color: "rgba(255,255,255,0.55)",
                  fontWeight: 600,
                }}
              >
                @{org.handle}
              </div>
            </div>
          </header>

          {/* Search */}
          <div
            style={{
              padding: "10px 14px 6px",
              flexShrink: 0,
            }}
          >
            <div style={{ position: "relative" }}>
              <span
                aria-hidden
                style={{
                  position: "absolute",
                  left: 12,
                  top: "50%",
                  transform: "translateY(-50%)",
                  color: "rgba(255,255,255,0.42)",
                  display: "inline-flex",
                }}
              >
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                  <circle cx="6" cy="6" r="4.2" stroke="currentColor" strokeWidth="1.4" />
                  <path d="M9.5 9.5l3 3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                </svg>
              </span>
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                type="search"
                placeholder="Search channels"
                style={{
                  width: "100%",
                  padding: "8px 12px 8px 34px",
                  borderRadius: 10,
                  border: "1px solid rgba(255,255,255,0.10)",
                  background: "rgba(255,255,255,0.06)",
                  color: "#fff",
                  fontSize: 14,
                  outline: "none",
                  fontFamily: "DM Sans, sans-serif",
                }}
              />
            </div>
          </div>

          {/* Channel list */}
          <div
            style={{
              flex: 1,
              overflowY: "auto",
              WebkitOverflowScrolling: "touch",
              padding: "6px 14px 24px",
            }}
          >
            {channels === null ? (
              loadErr ? (
                <LoadFailed
                  failure={loadErr}
                  // The drawer wears the org's backdrop, and "cream" (also
                  // what no preset falls back to) is a light one.
                  tone={(org.backdrop_preset ?? "cream") === "cream" ? "light" : "dark"}
                  onRetry={() => {
                    setLoadErr(null);
                    setAttempt((n) => n + 1);
                  }}
                />
              ) : (
                <ChatDarkSkeleton />
              )
            ) : all.length === 0 ? (
              <div
                style={{
                  padding: "36px 18px",
                  textAlign: "center",
                  color: "rgba(255,255,255,0.6)",
                  fontFamily: "DM Sans, sans-serif",
                  fontSize: 13,
                  lineHeight: 1.55,
                }}
              >
                {query.trim()
                  ? `No channels match "${query}"`
                  : "No channels yet"}
              </div>
            ) : (
              <>
                {publicChannels.length > 0 ? (
                  <ChannelGroupHeader label="Text channels" />
                ) : null}
                {publicChannels.map((c) => (
                  <DarkChannelRow
                    key={c.id}
                    channel={c}
                    onTap={() =>
                      onOpenChannel({
                        id: c.id,
                        name: c.name,
                        orgName: org.name,
                        orgLogo: org.logo_url,
                        orgBackdrop: org.backdrop_preset ?? null,
                      })
                    }
                  />
                ))}
                {privateChannels.length > 0 ? (
                  <>
                    <div style={{ height: 10 }} />
                    <ChannelGroupHeader label="Private" />
                  </>
                ) : null}
                {privateChannels.map((c) => (
                  <DarkChannelRow
                    key={c.id}
                    channel={c}
                    onTap={() =>
                      onOpenChannel({
                        id: c.id,
                        name: c.name,
                        orgName: org.name,
                        orgLogo: org.logo_url,
                        orgBackdrop: org.backdrop_preset ?? null,
                      })
                    }
                  />
                ))}
              </>
            )}
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}

function ChannelGroupHeader({ label }: { label: string }) {
  return (
    <div
      style={{
        padding: "6px 8px 6px",
        fontFamily: "DM Sans, sans-serif",
        fontSize: 10.5,
        fontWeight: 800,
        letterSpacing: "0.10em",
        textTransform: "uppercase",
        color: "rgba(255,255,255,0.46)",
      }}
    >
      {label}
    </div>
  );
}

function DarkChannelRow({
  channel,
  onTap,
}: {
  channel: ChannelRow;
  onTap: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onTap}
      style={{
        width: "100%",
        display: "flex",
        alignItems: "center",
        gap: 10,
        padding: "9px 10px",
        borderRadius: 10,
        border: "1px solid rgba(255,255,255,0.04)",
        background: "rgba(255,255,255,0.03)",
        textAlign: "left",
        cursor: "pointer",
        WebkitTapHighlightColor: "transparent",
        color: "inherit",
        marginBottom: 4,
      }}
    >
      <span
        aria-hidden
        style={{
          width: 22,
          height: 22,
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          color: channel.is_private
            ? "rgba(198,176,255,0.85)"
            : "rgba(255,255,255,0.55)",
          fontFamily: "DM Sans, sans-serif",
          fontWeight: 800,
          fontSize: 14,
          flexShrink: 0,
        }}
      >
        {channel.is_private ? (
          <svg width="14" height="14" viewBox="0 0 12 12" fill="none" aria-hidden>
            <rect x="2.5" y="5" width="7" height="5" rx="1" stroke="currentColor" strokeWidth="1.2" fill="none" />
            <path d="M4 5V3.6a2 2 0 1 1 4 0V5" stroke="currentColor" strokeWidth="1.2" fill="none" strokeLinecap="round" />
          </svg>
        ) : (
          "#"
        )}
      </span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            fontFamily: "DM Sans, sans-serif",
            fontSize: 14,
            fontWeight: 600,
            color: "#fff",
          }}
        >
          <span
            style={{
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {channel.name}
          </span>
          {channel.pinned ? (
            <span
              aria-label="Pinned"
              style={{
                fontSize: 9,
                fontWeight: 800,
                letterSpacing: "0.06em",
                textTransform: "uppercase",
                color: "rgba(255,224,168,0.92)",
                background: "rgba(240,200,74,0.16)",
                border: "1px solid rgba(240,200,74,0.32)",
                padding: "1px 5px",
                borderRadius: 999,
              }}
            >
              Pinned
            </span>
          ) : null}
        </div>
        {channel.topic ? (
          <div
            style={{
              marginTop: 1,
              fontFamily: "DM Sans, sans-serif",
              fontSize: 11.5,
              color: "rgba(255,255,255,0.5)",
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {channel.topic}
          </div>
        ) : null}
      </div>
    </button>
  );
}

// ---------- Map pane ----------

function MapPane({ viewingId, homeId }: { viewingId: string | null; homeId: string | null }) {
  // Native rebuild — pinch-zoom, pan, vaul zone sheet. The desktop
  // MapTabBody embed has been retired here (was visually squished on
  // phones); see MapMobile for the touch-first version. It reads the
  // campus on screen (C5); the pane is only mounted when that campus's
  // map may show (home, or an open campus while visiting).
  return <MapMobile viewingId={viewingId} homeId={homeId} />;
}

// ---------- Orgs pane ----------

/** §4.2: following = role != null || org_follow_state === "following". A member always follows (join trigger). */
function orgRelationFor(o: Org, local: OrgLocal | undefined): OrgRelation {
  const state: OrgDisplayState = local ? local.state : o.join_state;
  // A local answer without a role keeps the server's (B12S relationFor does the same).
  const role = local?.role ?? o.role ?? null;
  const following =
    state === "member" ||
    (local ? local.following : o.role != null || o.org_follow_state === "following");
  return {
    handle: o.handle,
    orgName: o.name,
    state,
    following,
    role,
    reason: o.join_reason ?? null,
    audience: o.audience,
    joinPolicy: o.join_policy,
  };
}

/** Invite inbox rows carry no join_policy. joinPolicy null → the disclosure
 *  shows wherever a Follow control renders (F5a errs toward telling); an
 *  invite row renders Accept only, so nothing shows today. */
function inviteRelationFor(row: InviteRow, local: OrgLocal | undefined): OrgRelation {
  const state: OrgDisplayState = local ? local.state : "invited";
  return {
    handle: row.org.handle,
    orgName: row.org.name ?? row.org.handle,
    state,
    following: state === "member" || (local?.following ?? false),
    role: local?.role ?? null,
    reason: null,
    audience: row.org.audience,
    joinPolicy: null,
  };
}

/** What `orgJoinState` ranks above a live invite (join-state.ts steps 1-4). */
const OUTRANKS_INVITE: ReadonlySet<JoinState> = new Set<JoinState>([
  "member",
  "hidden",
  "unverified",
  "audience_blocked",
]);

/** The invites that still get their own "Accept" row. The club's discover or
 *  following row already weighs its invite: when that row says the viewer is
 *  a member, unverified, or outside the club's audience, the invite can't be
 *  accepted (the join route refuses it), so that row renders instead. Any
 *  other state beside a live invite is an older read, and the invite stands. */
function acceptableInviteRows(
  invites: InviteRow[],
  discover: Org[] | null,
  following: Org[] | null,
): InviteRow[] {
  const outranked = new Set(
    [...(discover ?? []), ...(following ?? [])]
      .filter((o) => OUTRANKS_INVITE.has(o.join_state))
      .map((o) => o.id),
  );
  return invites.filter((r) => !outranked.has(r.org.id));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The rows of an `/api/orgs` list answer, or null when it isn't a list. A
 *  row without a string id, handle and name is dropped. */
function orgRowsFrom(raw: unknown): Org[] | null {
  if (!Array.isArray(raw)) return null;
  return raw.filter(
    (r: unknown): r is Org =>
      isRecord(r) &&
      typeof r.id === "string" &&
      typeof r.handle === "string" &&
      typeof r.name === "string",
  );
}

/** The rows of a `/api/me/org-invites` answer, or null when it isn't a list.
 *  A row needs a string id and expires_at, and an org with a string id and
 *  handle. */
function inviteRowsFrom(raw: unknown): InviteRow[] | null {
  if (!Array.isArray(raw)) return null;
  return raw.filter(
    (r: unknown): r is InviteRow =>
      isRecord(r) &&
      typeof r.id === "string" &&
      typeof r.expires_at === "string" &&
      isRecord(r.org) &&
      typeof r.org.id === "string" &&
      typeof r.org.handle === "string",
  );
}

/** The Orgs tab: invites first, then the clubs you follow, then every other
 *  club (verified first). Each club shows once, with Follow and Join on the
 *  row. The lists come from the parent, which reloads them. */
function OrgsPane({
  lists,
  errs,
  local,
  onRetry,
  onChange,
  visiting,
}: {
  lists: OrgLists;
  errs: OrgErrs;
  /** What each tapped row's control reported, by org id. */
  local: Record<string, OrgLocal>;
  onRetry: () => void;
  onChange: OrgChangeHandler;
  /** The campus being looked at when it isn't home; null at home. Discover
   *  is already that campus's; the pane keeps the student's own follows and
   *  invites to the clubs there, so home clubs don't pose as the visited
   *  campus's and an empty campus reads as one. */
  visiting: { id: string; name: string } | null;
}) {
  // The three loads settle together: all null with no error is loading, and
  // all null after a failure shows discover's line.
  if (lists.discover === null && lists.following === null && lists.invites === null) {
    return errs.discover ? <LoadFailed failure={errs.discover} onRetry={onRetry} /> : <PaneSkeleton />;
  }

  // Visiting: only the clubs on the campus being looked at. Following carries
  // each club's campus; an invite row doesn't, so it stays when its club is
  // in one of those two lists.
  const followingHere = visiting
    ? (lists.following ?? []).filter((o) => o.campus_id === visiting.id)
    : (lists.following ?? []);
  const hereIds = new Set([...(lists.discover ?? []), ...followingHere].map((o) => o.id));
  const invitesHere = visiting
    ? (lists.invites ?? []).filter((r) => hereIds.has(r.org.id))
    : (lists.invites ?? []);
  const inviteRows = acceptableInviteRows(invitesHere, lists.discover, lists.following);
  const inviteIds = new Set(inviteRows.map((r) => r.org.id));
  // Newest follow first, as the server sends them. Never re-sorted.
  const followingRows = followingHere.filter((o) => !inviteIds.has(o.id));
  const taken = new Set([...inviteIds, ...followingRows.map((o) => o.id)]);
  // If the following or invite list failed, those clubs stay here, still
  // with the right control and chip.
  const rest = (lists.discover ?? []).filter((o) => !taken.has(o.id));
  // Verified accounts surface first; alphabetical within each bucket.
  const byName = (a: Org, b: Org) => a.name.localeCompare(b.name);
  const verified = rest.filter((o) => !!o.verified).sort(byName);
  const others = rest.filter((o) => !o.verified).sort(byName);

  const invitesFailed = lists.invites === null ? errs.invites : null;
  const followingFailed = lists.following === null ? errs.following : null;
  const discoverFailed = lists.discover === null ? errs.discover : null;
  const failedAny = !!(invitesFailed || followingFailed || discoverFailed);
  // A list with no rows and no error is being asked for again (Retry clears
  // the errors first), so it isn't known to be empty yet.
  const retryingAny =
    (lists.invites === null && !errs.invites) ||
    (lists.following === null && !errs.following) ||
    (lists.discover === null && !errs.discover);

  const campus = visiting?.name ?? campusRowById(lists.campusId)?.shortName ?? null;
  const line = campus
    ? `Clubs are just getting started at ${campus}. Follow the ones you like to get their updates and events.`
    : "Clubs are just getting started here. Follow the ones you like to get their updates and events.";
  const total = inviteRows.length + followingRows.length + verified.length + others.length;
  // While any list has failed, or is still being retried, an empty pane is
  // not "no clubs".
  if (total === 0 && !failedAny) {
    return retryingAny ? (
      <PaneSkeleton />
    ) : (
      <EmptyTab title={visiting ? VISITING_COPY.emptyClubs : "No clubs here yet"} body={line} />
    );
  }

  const blocks: React.ReactNode[] = [];
  // Headers and rows rise in once, top to bottom, the first screenful a beat
  // apart (Oct 18, 2026, motion pass). Keyed as before, so a club moving
  // from All clubs to Following after a Follow doesn't replay.
  let shown = 0;
  const reveal = (key: string, node: React.ReactNode) => {
    const i = shown++;
    return (
      <Reveal key={key} delayIndex={i} still={i >= REVEAL_SCREENFUL}>
        {node}
      </Reveal>
    );
  };
  const header = (key: string, label: string) => {
    if (blocks.length > 0) blocks.push(<div key={`${key}:gap`} style={{ height: 6 }} />);
    blocks.push(reveal(`${key}:header`, <OrgSectionHeader label={label} />));
  };
  const orgRow = (o: Org) => reveal(
    o.id,
    <OrgRow
      orgId={o.id}
      handle={o.handle}
      name={o.name}
      logoUrl={o.logo_url}
      verified={!!o.verified}
      relation={orgRelationFor(o, local[o.id])}
      pendingInviteId={o.pending_invite?.id ?? null}
      memberCount={o.member_count ?? null}
      inviteSub={null}
      onChange={onChange}
    />,
  );

  // A failed list shows its line with Retry and no header: a header over a
  // failure would claim the section has rows.
  if (invitesFailed) {
    blocks.push(<LoadFailed key="invites:failed" failure={invitesFailed} onRetry={onRetry} />);
  } else if (inviteRows.length > 0) {
    header("invites", "You're invited");
    for (const r of inviteRows) {
      blocks.push(reveal(
        `invite:${r.id}`,
        <OrgRow
          orgId={r.org.id}
          handle={r.org.handle}
          name={r.org.name ?? r.org.handle}
          // The inbox sends the stored key, not a proxied URL.
          logoUrl={orgAssetProxyUrl(r.org.handle, r.org.logo_url, "logo")}
          verified={r.org.verified === true}
          relation={inviteRelationFor(r, local[r.org.id])}
          pendingInviteId={r.id}
          memberCount={null}
          inviteSub={inviteSubText(r.invited_by?.name ?? null, r.expires_at)}
          onChange={onChange}
        />,
      ));
    }
  }

  // Member clubs sit here too and read "Joined ✓" (desktop's filter says the same).
  if (followingFailed) {
    blocks.push(<LoadFailed key="following:failed" failure={followingFailed} onRetry={onRetry} />);
  } else if (followingRows.length > 0) {
    header("following", "Following");
    for (const o of followingRows) blocks.push(orgRow(o));
  }

  if (discoverFailed) {
    blocks.push(<LoadFailed key="discover:failed" failure={discoverFailed} onRetry={onRetry} />);
  } else {
    if (verified.length > 0) {
      header("verified", CLUB_SEAL_LABEL);
      for (const o of verified) blocks.push(orgRow(o));
    }
    if (others.length > 0) {
      header("all", "All clubs");
      for (const o of others) blocks.push(orgRow(o));
    }
  }

  // One or two clubs: say it's early, under the rows.
  if (total <= 2 && !failedAny && !retryingAny) {
    blocks.push(
      <p
        key="sparse"
        style={{
          margin: "6px 4px 0",
          fontFamily: "DM Sans, sans-serif",
          fontSize: 12.5,
          color: "var(--ink-muted)",
          lineHeight: 1.45,
          textAlign: "center",
        }}
      >
        {line}
      </p>,
    );
  }

  return <>{blocks}</>;
}

function OrgSectionHeader({ label }: { label: string }) {
  return (
    <div
      style={{
        padding: "4px 4px 4px",
        fontFamily: "DM Sans, sans-serif",
        fontSize: 11.5,
        color: "var(--ink-muted)",
        fontWeight: 800,
        letterSpacing: "0.08em",
        textTransform: "uppercase",
      }}
    >
      {label}
    </div>
  );
}

/** One club on the Orgs tab. The logo and name link to the club; the Follow /
 *  Join control sits beside them (or on its own full-width line for an open
 *  club) and never inside the link, so a tap on a button can't navigate.
 *  Buttons, chip, meta labels and the disclosure all come from `orgRowView`. */
function OrgRow({
  orgId,
  handle,
  name,
  logoUrl,
  verified,
  relation,
  pendingInviteId,
  memberCount,
  inviteSub,
  onChange,
}: {
  orgId: string;
  handle: string;
  name: string;
  logoUrl: string | null;
  verified: boolean;
  relation: OrgRelation;
  pendingInviteId: string | null;
  memberCount: number | null;
  /** "Invited by … · Expires …" on an invite row; null on every other row. */
  inviteSub: string | null;
  onChange: OrgChangeHandler;
}) {
  const view = orgRowView(relation, "phone_row");
  const meta = (
    inviteSub !== null
      ? [`@${handle}`, inviteSub]
      : [`@${handle}`, ...view.meta, memberCountText(memberCount)]
  )
    .filter((s): s is string => !!s)
    .join(" · ");
  const control = (
    <OrgJoinControl
      relation={relation}
      variant="phone_row"
      source="discover"
      pendingInviteId={pendingInviteId}
      onChange={(next) => onChange(orgId, relation.state, next)}
    />
  );
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 10,
        padding: 14,
        borderRadius: 18,
        background: "var(--glass)",
        border: "1px solid var(--glass-border)",
        boxShadow: "var(--card-shadow)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <Link
          href={`/orgs/${encodeURIComponent(handle)}`}
          style={{
            display: "flex",
            alignItems: "center",
            gap: 12,
            flex: 1,
            minWidth: 0,
            textDecoration: "none",
            color: "inherit",
          }}
        >
          <div
            style={{
              width: 52,
              height: 52,
              borderRadius: 14,
              background: logoUrl
                ? `url(${logoUrl}) center/cover`
                : "linear-gradient(135deg,#FFD3C2 0%,#FF9D7E 100%)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "#1C1C1E",
              fontFamily: "Fraunces, serif",
              fontWeight: 800,
              fontSize: 18,
              flexShrink: 0,
              border: "1px solid var(--glass-border-60, rgba(255,255,255,0.6))",
            }}
          >
            {!logoUrl
              ? name
                  .split(/\s+/)
                  .slice(0, 2)
                  .map((p) => p[0]?.toUpperCase() ?? "")
                  .join("")
              : null}
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
              }}
            >
              <span
                style={{
                  minWidth: 0,
                  fontFamily: "Fraunces, serif",
                  fontSize: 16,
                  fontWeight: 800,
                  color: "var(--charcoal)",
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                {name}
              </span>
              <ClubSeal verified={verified} />
              {view.chip ? (
                <span
                  style={{
                    flexShrink: 0,
                    padding: "2px 8px",
                    borderRadius: 999,
                    fontFamily: "DM Sans, sans-serif",
                    fontSize: 11,
                    fontWeight: 800,
                    whiteSpace: "nowrap",
                    background:
                      view.chip === "Invited you" ? "rgba(255,92,53,0.12)" : "rgba(var(--scrim-rgb),0.06)",
                    color: view.chip === "Invited you" ? "var(--tag-ink)" : "var(--ink-2)",
                  }}
                >
                  {view.chip}
                </span>
              ) : null}
            </div>
            <div
              style={{
                marginTop: 2,
                fontFamily: "DM Sans, sans-serif",
                fontSize: 12,
                color: "var(--ink-muted)",
                fontWeight: 600,
                letterSpacing: "0.02em",
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {meta}
            </div>
          </div>
        </Link>
        {view.layout === "slot" ? <div style={{ flexShrink: 0 }}>{control}</div> : null}
      </div>
      {/* Open and request clubs: Follow and Join (or Request) share their own
          full-width line, so the name never gives up its width to two pills
          at 375px. */}
      {view.layout === "line" ? <div style={{ width: "100%" }}>{control}</div> : null}
      {/* Outside the link: next to Follow, and not part of the link's name. */}
      {view.disclosure ? (
        <p
          style={{
            margin: 0,
            fontFamily: "DM Sans, sans-serif",
            fontSize: 11.5,
            color: "var(--ink-muted)",
            lineHeight: 1.35,
            display: "-webkit-box",
            WebkitLineClamp: 2,
            WebkitBoxOrient: "vertical",
            overflow: "hidden",
          }}
        >
          {view.disclosure}
        </p>
      ) : null}
    </div>
  );
}

// ---------- Helpers ----------

function PaneSkeleton() {
  return (
    <>
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          style={{
            height: 110,
            borderRadius: 18,
            background: "var(--glass-45, rgba(255,253,248,0.45))",
            border: "1px solid var(--glass-border-60, rgba(255,255,255,0.6))",
          }}
        />
      ))}
    </>
  );
}

function EmptyTab({ title, body }: { title: string; body: string }) {
  // Fades in over the skeleton it replaces (Oct 18, 2026, motion pass): one
  // block, so a crossfade, not a rise.
  return (
    <Reveal
      rise={false}
      style={{
        padding: "48px 24px",
        textAlign: "center",
        background: "var(--glass-60, rgba(255,253,248,0.6))",
        border: "1px dashed rgba(var(--scrim-rgb),0.14)",
        borderRadius: 18,
        marginTop: 8,
      }}
    >
      <div
        style={{
          fontFamily: "Fraunces, serif",
          fontWeight: 800,
          fontSize: 17,
          color: "var(--charcoal)",
          marginBottom: 6,
        }}
      >
        {title}
      </div>
      <p
        style={{
          fontFamily: "DM Sans, sans-serif",
          fontSize: 13.5,
          color: "var(--ink-2)",
          lineHeight: 1.5,
          margin: 0,
        }}
      >
        {body}
      </p>
    </Reveal>
  );
}

/** 3-dot menu sheet: slides up from the bottom. Send to chats, Copy link,
 *  then Edit post and Delete post on your own post, or Report post on anyone
 *  else's (plus Delete post for a club officer, as on desktop, and "Mute
 *  <club> posts" before Report on a club post: club model, Oct 16). Delete moved
 *  here from the post viewer on Oct 14 2026 at Franky's ask, reversing the
 *  Sept 16 call; the viewer keeps its own. The rows: postSheetRows.
 *
 *  Implemented as a portaled vaul Drawer so it doesn't inherit the
 *  feed card's button cursor / hover styles, and so the tap on the
 *  scrim closes it cleanly. */
function PostActionsSheet({
  postId,
  postTitle,
  postPosterUrl,
  authorId,
  authorName,
  shareByName,
  isOwner,
  removed = false,
  canDelete,
  clubName,
  club,
  onMuteClub,
  initialContent,
  hasMedia,
  onEdited,
  onDeleted,
  onBlocked,
  onClose,
}: {
  postId: string;
  postTitle?: string;
  postPosterUrl?: string | null;
  /** The author's user id, for "Block author". Absent → no block offered. */
  authorId?: string | null;
  authorName?: string | null;
  /** "by …" on the share card: the club on a club's post, never its officer. */
  shareByName?: string | null;
  /** The viewer wrote this post: Edit post replaces Report post. */
  isOwner: boolean;
  /** A moderator took it down (`removed_at` set): no Edit (S68 C3). The card
   *  shows RemovedContentCard instead of opening this sheet; the belt. */
  removed?: boolean;
  /** The server's `viewer_can_delete`: the author, or a current owner /
   *  admin of the post's club (S68 C3). False → no Delete post. */
  canDelete: boolean;
  /** Named in an officer's Delete confirm (S68 C5). */
  clubName?: string | null;
  /** The card's club (`feedClubOf(post.org)`), null on a personal post: the
   *  "Mute <club>'s posts" row (club model, Oct 16). */
  club: FeedClub | null;
  /** The feed's mute: true once it went through (a refusal toasted why). */
  onMuteClub: ClubMuteFn;
  initialContent: string;
  hasMedia: boolean;
  onEdited: (p: EditedPost) => void;
  /** The Delete went through; onClose follows at once. */
  onDeleted: () => void;
  /** Report → Block, or "Block author": the feed reloads without them. */
  onBlocked: () => void;
  onClose: () => void;
}) {
  // The report sheet, stacked on this one. It replaced a raw `fetch` that
  // sent `reason_code: "other"` with no picker and showed the server's own
  // string in a local banner — so a 403 `terms_required` read as "Forbidden"
  // and led nowhere. Everything now goes through vibeRequest.
  const [reportOpen, setReportOpen] = useState(false);
  // Shadows the imported `toast` inside this sheet: add no `toast({…})` call
  // here (EditPostSheet toasts its own save).
  const [toast, setToast] = useState<string | null>(null);
  // "Send to chats" launches the in-app share picker. Stays mounted
  // while the picker is open so an unrelated dismiss of the picker
  // doesn't also close the surrounding 3-dot sheet.
  const [shareOpen, setShareOpen] = useState(false);
  // "Edit post" opens EditPostSheet on top, the same way.
  const [editOpen, setEditOpen] = useState(false);
  const [blocking, setBlocking] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [muting, setMuting] = useState(false);

  // "Mute <club>'s posts": the sheet stays up while the request is out, then
  // goes; the feed's Undo toast says what happened. A refusal toasted why and
  // leaves the sheet open for a retry.
  const muteClub = useCallback(async () => {
    if (!club || muting) return;
    setMuting(true);
    const ok = await onMuteClub(club);
    setMuting(false);
    if (ok) onClose();
  }, [club, muting, onMuteClub, onClose]);

  // "Delete post", the post viewer's flow (PostViewerMobile's handleDelete).
  // An officer deleting a club post someone else wrote is told whose post it
  // is and toasted when it goes (C5); the author's card just fades and leaves.
  // The toast is vibeRequest's `success`: the `toast` here is the local one.
  const deletePost = useCallback(async () => {
    if (deleting) return;
    const asOfficer = deletesAsOfficer({ isOwner, viewerCanDelete: canDelete });
    const club = clubName?.trim() || "the club";
    const prompt = asOfficer
      ? `Delete this post from ${club}? This can't be undone.`
      : "Delete this post?";
    if (typeof window !== "undefined" && !window.confirm(prompt)) return;
    setDeleting(true);
    const r = await vibeRequest(`/api/posts/${postId}`, {
      method: "DELETE",
      credentials: "include",
      failure: "Couldn't delete this post.",
      ...(asOfficer ? { success: "Post deleted" } : {}),
    });
    // A refusal already said why in a toast; the sheet stays open for a retry.
    if (!r.ok) {
      setDeleting(false);
      return;
    }
    // The card leaves the list, and this sheet with it (FeedCard).
    onDeleted();
    onClose();
  }, [deleting, isOwner, canDelete, clubName, postId, onDeleted, onClose]);

  const rows = postSheetRows({
    isOwner,
    viewerCanDelete: canDelete,
    removed,
    canBlock: !!authorId,
    clubPost: !!club,
  });

  // "Block author" — the phone feed card had Report and no way to stop seeing
  // the person, which is the thing most students actually want.
  const blockAuthor = useCallback(async () => {
    if (!authorId || blocking) return;
    const who = authorName || "this person";
    if (
      typeof window !== "undefined" &&
      !window.confirm(
        `Block ${who}?\n\nThey won't be able to message you or find you in search, and while they are signed in they can't see your posts. You also won't see their content.`,
      )
    )
      return;
    setBlocking(true);
    const r = await vibeRequest("/api/me/block", {
      json: { target_id: authorId },
      failure: `Couldn't block ${who}.`,
    });
    setBlocking(false);
    // A refusal already said why in a toast; the sheet stays open.
    if (!r.ok) return;
    setToast(`Blocked ${who}.`);
    onBlocked();
    setTimeout(onClose, 900);
  }, [authorId, authorName, blocking, onBlocked, onClose]);

  const copyLink = useCallback(async () => {
    try {
      // Share-link target now points at the dedicated /posts/[id] page
      // so the recipient lands on a real OG-rendering URL instead of
      // /campus's deep-link-and-scroll fallback (which silently fails
      // when the post is older than the 50-row feed window).
      const url = `${window.location.origin}/posts/${encodeURIComponent(postId)}`;
      await navigator.clipboard.writeText(url);
      setToast("Link copied.");
      setTimeout(onClose, 700);
    } catch {
      setToast("Couldn't copy link");
    }
  }, [postId, onClose]);

  return (
    <Drawer.Root
      open
      // While a Delete is out the sheet stays up (no scrim tap, swipe or
      // Escape, and Cancel waits): `deleting` lives here, so closing and
      // reopening ⋯ would send a second DELETE and toast an error for a
      // delete that worked.
      dismissible={!deleting}
      onOpenChange={(o) => { if (!o) onClose(); }}
    >
      <Drawer.Portal>
        {/* Above the tab bar (z 9988): this sheet opens from a feed card
            with the bar on screen and no vibe-composer-open, so at 1201 the
            bar painted over its bottom row. Below SharePostSheet
            (10400/10401), which "Send to chats" opens from here, and below
            the toasts, so a refusal still shows over both.
            The feed card that renders this opens the post on a tap, and
            React bubbles clicks through portals; the card ignores clicks
            from outside its own box (see FeedCard), so a tap on the scrim
            closes this sheet without opening the post. Don't stop clicks here: on a phone vaul
            closes on an outside tap only once its click reaches the document. */}
        <Drawer.Overlay
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.42)",
            zIndex: 10000,
          }}
        />
        <Drawer.Content
          aria-describedby={undefined}
          style={{
            position: "fixed",
            bottom: 0,
            left: 0,
            right: 0,
            background: "var(--cream)",
            borderTopLeftRadius: 20,
            borderTopRightRadius: 20,
            paddingBottom: "env(safe-area-inset-bottom, 0px)",
            boxShadow: "0 -8px 32px rgba(0,0,0,0.18)",
            zIndex: 10001,
            outline: "none",
          }}
        >
          <div
            aria-hidden
            style={{
              alignSelf: "center",
              margin: "10px auto 4px",
              width: 38,
              height: 4,
              borderRadius: 999,
              background: "rgba(var(--scrim-rgb),0.18)",
            }}
          />
          <Drawer.Title
            style={{
              padding: "8px 18px 6px",
              fontFamily: "Fraunces, serif",
              fontSize: 14,
              fontWeight: 800,
              color: "var(--charcoal)",
            }}
          >
            Post options
          </Drawer.Title>

          {toast ? (
            <div
              style={{
                margin: "0 14px 8px",
                padding: "8px 12px",
                borderRadius: 12,
                background: "rgba(46,160,72,0.10)",
                border: "1px solid rgba(46,160,72,0.22)",
                // Same deep green as the friend-repost pill (--ok-ink-2).
                color: "var(--ok-ink-2)",
                fontFamily: "DM Sans, sans-serif",
                fontSize: 12.5,
                fontWeight: 700,
                textAlign: "center",
              }}
            >
              {toast}
            </div>
          ) : null}

          {/* Which rows, and in what order: postSheetRows. */}
          {rows.map((row) => {
            switch (row) {
              case "send":
                return (
                  <ActionSheetRow
                    key={row}
                    label="Send to chats"
                    onClick={() => setShareOpen(true)}
                  />
                );
              case "copy":
                return <ActionSheetRow key={row} label="Copy link" onClick={copyLink} />;
              case "mute":
                // postSheetRows offers it only with a club; the guard is the belt.
                return club ? (
                  <ActionSheetRow
                    key={row}
                    label={muting ? MUTING_LABEL : muteClubRowLabel(club)}
                    onClick={() => void muteClub()}
                    disabled={muting}
                  />
                ) : null;
              case "edit":
                return (
                  <ActionSheetRow key={row} label="Edit post" onClick={() => setEditOpen(true)} />
                );
              case "delete":
                return (
                  <ActionSheetRow
                    key={row}
                    label={deleting ? "Deleting…" : "Delete post"}
                    tone="danger"
                    onClick={() => void deletePost()}
                    disabled={deleting}
                  />
                );
              case "report":
                return (
                  <ActionSheetRow
                    key={row}
                    label="Report post"
                    tone="danger"
                    onClick={() => setReportOpen(true)}
                  />
                );
              case "block":
                return (
                  <ActionSheetRow
                    key={row}
                    label={blocking ? "Blocking…" : "Block author"}
                    tone="danger"
                    onClick={() => void blockAuthor()}
                    disabled={blocking}
                  />
                );
            }
          })}
          <ActionSheetRow
            label="Cancel"
            onClick={onClose}
            divider={false}
            bold
            disabled={deleting}
          />
        </Drawer.Content>
      </Drawer.Portal>

      {shareOpen ? (
        // The picker's taps bubble through its portal to the feed card's
        // <button>, which ignores clicks from outside its own box (see
        // FeedCard). No wrapper stops them here: a stopped click never
        // reaches the document, and a tap outside the picker on a phone
        // closes it only once that click does.
        <SharePostSheet
          // Opens inside this sheet's own Drawer.Root: without `nested`,
          // closing it tears down the scroll lock this one still needs.
          nested
          postId={postId}
          postTitle={postTitle}
          postPosterUrl={postPosterUrl ?? null}
          authorName={shareByName ?? authorName ?? null}
          onClose={() => setShareOpen(false)}
          onSent={(count) => {
            setShareOpen(false);
            setToast(`Sent to ${count} chat${count === 1 ? "" : "s"}.`);
            setTimeout(onClose, 900);
          }}
        />
      ) : null}

      {editOpen ? (
        <EditPostSheet
          // Nested for the same reason as SharePostSheet above.
          nested
          postId={postId}
          initialContent={initialContent}
          hasMedia={hasMedia}
          removed={removed}
          onClose={() => setEditOpen(false)}
          // EditPostSheet toasts "Post updated" itself; closing this sheet
          // too takes both down in the same tick.
          onSaved={(p) => {
            onEdited(p);
            onClose();
          }}
        />
      ) : null}

      {reportOpen ? (
        // Nested for the same reason as the two sheets above: closing it must
        // not tear down the scroll lock this one still needs.
        <ReportSheet
          variant="sheet"
          nested
          target={{
            type: "post",
            id: postId,
            authorId: authorId ?? null,
            authorName: authorName ?? null,
          }}
          onClose={() => setReportOpen(false)}
          // Once the report is in, this menu has done its job: Done takes
          // both sheets down and leaves the student back in the feed, rather
          // than handing them a "Post options" sheet to dismiss as well.
          // Cancel still lands back here, on the menu they came from.
          onCompleted={() => {
            setReportOpen(false);
            onClose();
          }}
          onBlocked={onBlocked}
        />
      ) : null}
    </Drawer.Root>
  );
}

function ActionSheetRow({
  label,
  onClick,
  tone,
  divider = true,
  bold = false,
  disabled = false,
}: {
  label: string;
  onClick: () => void;
  tone?: "danger";
  divider?: boolean;
  bold?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        if (!disabled) onClick();
      }}
      disabled={disabled}
      style={{
        display: "block",
        width: "100%",
        textAlign: "center",
        padding: "14px 16px",
        background: "transparent",
        border: "none",
        borderTop: divider ? "1px solid var(--hairline)" : "none",
        color: tone === "danger" ? "var(--tag-ink)" : "var(--charcoal)",
        fontFamily: "DM Sans, sans-serif",
        fontSize: 15,
        fontWeight: bold ? 800 : 600,
        cursor: disabled ? "default" : "pointer",
        opacity: disabled ? 0.55 : 1,
        WebkitTapHighlightColor: "transparent",
      }}
    >
      {label}
    </button>
  );
}

/** A #tag inside a feed card's caption (Oct 19, 2026, decision 5): reads as
 *  the caption's own words in --tag-ink, no chip. A real button, so it takes
 *  the tap (the card around it opens the post), with no box of its own. */
/**
 * A caption tag cut off by the card's 4-line clamp leaves the Tab order (Oct
 * 19, 2026, review r3). Tags became buttons inside the clamped caption, so a
 * tag on line 5 or later was invisible but still took keyboard focus (with no
 * ring you could see) and Enter filtered the feed from a control nobody could
 * see. Only the Tab order changes: a screen reader still reads the whole
 * caption, as with any clamped text, and the open post shows every tag.
 * Re-measured when the caption or tags change, the card resizes, or the
 * fonts finish loading (both move where lines break).
 */
function useTagsPastClampOutOfTabOrder(
  ref: React.RefObject<HTMLParagraphElement | null>,
  contentKey: string,
): void {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let live = true;
    const apply = () => {
      if (!live) return;
      const bottom = el.getBoundingClientRect().bottom;
      for (const b of el.querySelectorAll<HTMLButtonElement>("button")) {
        b.tabIndex = b.getBoundingClientRect().top < bottom - 1 ? 0 : -1;
      }
    };
    apply();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(apply) : null;
    ro?.observe(el);
    void document.fonts?.ready.then(apply, () => {});
    return () => {
      live = false;
      ro?.disconnect();
    };
  }, [ref, contentKey]);
}

const CAPTION_TAG_STYLE: React.CSSProperties = {
  display: "inline",
  margin: 0,
  padding: 0,
  border: "none",
  background: "none",
  color: "var(--tag-ink)",
  font: "inherit",
  fontWeight: 600,
  lineHeight: "inherit",
  cursor: "pointer",
  WebkitTapHighlightColor: "transparent",
};

function relativeTime(iso: string): string {
  const ms = Date.now() - Date.parse(iso);
  if (!Number.isFinite(ms) || ms < 0) return "";
  const min = ms / 60000;
  if (min < 1) return "just now";
  if (min < 60) return `${Math.floor(min)}m ago`;
  const hr = min / 60;
  if (hr < 24) return `${Math.floor(hr)}h ago`;
  const d = hr / 24;
  if (d < 7) return `${Math.floor(d)}d ago`;
  return new Date(iso).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

// ---------- Composer FAB ----------

// Single-action FAB: taps straight through to the post composer. It used
// to expand into a "New post" / "New video post" menu, but the separate
// video-posts surface is backlogged (DOCS/BACKLOG_CLIPS.md) and a one-item
// menu is just an extra tap. Since Dec 7 ("Door C, both doors") someone who
// runs a club gets "Post as." instead (You, or one of their clubs).
const ComposerFab = ({
  ref,
  onPost,
  label,
  opensSheet,
}: {
  ref: React.RefObject<HTMLButtonElement | null>;
  onPost: () => void;
  /** "New post" (the composer) or "Post" ("Post as.", for someone who runs a club). */
  label: string;
  opensSheet: boolean;
}) => {
  // While the + is up, the app's toast sits above it, never over it
  // (ToastHost reads `--vibe-toast-lift`; wave-2 repair, finding 13).
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--vibe-toast-lift", "144px");
    return () => {
      root.style.removeProperty("--vibe-toast-lift");
    };
  }, []);
  return (
    <>
      <button
        id="otto-mobile-tour-compose"
        ref={ref}
        type="button"
        onClick={onPost}
        aria-label={label}
        aria-haspopup={opensSheet ? "dialog" : undefined}
        // Press shrink only (motion pass); the composer opens from this
        // button's box, which a 4% press doesn't move off its centre.
        className="vibe-press"
        style={{
          position: "fixed",
          right: 18,
          bottom: "calc(env(safe-area-inset-bottom, 0px) + 78px)",
          width: 56,
          height: 56,
          borderRadius: 999,
          border: "none",
          // The shared set's key: its ink with the page's colour on it, not
          // coral (no button rests on coral since Dec 2, 2026).
          background: "rgb(var(--btn-ink-rgb))",
          color: "rgb(var(--btn-page-rgb))",
          boxShadow: "0 12px 30px rgba(0,0,0,0.24)",
          cursor: "pointer",
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          zIndex: 50,
          WebkitTapHighlightColor: "transparent",
        }}
      >
        <svg width="22" height="22" viewBox="0 0 22 22" fill="none" aria-hidden>
          <path
            d="M11 4v14M4 11h14"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
        </svg>
      </button>
    </>
  );
};

// ---------- Search overlay ----------

type SearchUser = {
  id: string;
  name: string | null;
  handle: string | null;
  avatar_url: string | null;
  major: string | null;
  year: string | number | null;
};

type SearchOrg = {
  id: string;
  handle: string;
  name: string;
  logo_url: string | null;
  verified: boolean;
  /** `/api/search` returns both, so a result says "Invite only" before the tap. */
  join_policy?: JoinPolicy;
  audience?: OrgAudience;
};

export function CampusSearchOverlay({
  onClose,
  viewingId = null,
  homeId = null,
}: {
  onClose: () => void;
  /** The campus page's viewed and home campus (C5): search follows the
   *  campus on screen. Omitted (the profile's search) → home, bare URL. */
  viewingId?: string | null;
  homeId?: string | null;
}) {
  const [value, setValue] = useState("");
  const [debounced, setDebounced] = useState("");
  const [users, setUsers] = useState<SearchUser[]>([]);
  const [orgs, setOrgs] = useState<SearchOrg[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchErr, setSearchErr] = useState<LoadFailure | null>(null);
  // Bumped by Retry to run the same search again.
  const [attempt, setAttempt] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const seqRef = useRef(0);

  // Hide bottom tab bar while the search is up.
  useEffect(() => {
    document.body.classList.add("vibe-composer-open");
    return () => document.body.classList.remove("vibe-composer-open");
  }, []);

  // Autofocus on mount.
  useEffect(() => {
    const t = window.setTimeout(() => inputRef.current?.focus(), 60);
    return () => window.clearTimeout(t);
  }, []);

  // Debounce.
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value.trim()), 220);
    return () => clearTimeout(t);
  }, [value]);

  // Search fetch — scoped to people + orgs only. The /api/search
  // endpoint also returns events, but the overlay surfaces just the
  // two profile-class lookups for now (matches the "look up people +
  // orgs/clubs" intent the search bar is for).
  useEffect(() => {
    if (!debounced) {
      setUsers([]);
      setOrgs([]);
      setLoading(false);
      return;
    }
    const seq = ++seqRef.current;
    (async () => {
      setLoading(true);
      setSearchErr(null);
      const r = await vibeRequest<{ users?: unknown; orgs?: unknown }>(
        withCampus(
          `/api/search?q=${encodeURIComponent(debounced)}&limit=8&kinds=users,orgs`,
          viewingId,
          homeId,
        ),
        {
          credentials: "include",
          cache: "no-store",
          quiet: true,
          failure: "Couldn't run that search.",
        },
      );
      // A newer query (or a Retry) owns the results now.
      if (seq !== seqRef.current) return;
      if (r.ok && Array.isArray(r.data.users) && Array.isArray(r.data.orgs)) {
        setUsers(r.data.users as SearchUser[]);
        setOrgs(r.data.orgs as SearchOrg[]);
      } else {
        // Not "No matches": the search didn't run.
        setUsers([]);
        setOrgs([]);
        setSearchErr(campusLoadFailure(r, "Couldn't run that search."));
      }
      setLoading(false);
    })();
  }, [debounced, attempt, viewingId, homeId]);

  const hasResults = users.length > 0 || orgs.length > 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Search"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1300,
        background: "var(--cream)",
        display: "flex",
        flexDirection: "column",
      }}
    >
      {/* Search bar */}
      <header
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "calc(env(safe-area-inset-top, 0px) + 10px) 12px 10px",
          background: "var(--tabbar-bg)",
          backdropFilter: "saturate(160%) blur(14px)",
          WebkitBackdropFilter: "saturate(160%) blur(14px)",
          borderBottom: "1px solid rgba(var(--scrim-rgb),0.06)",
        }}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Cancel"
          style={{
            width: 38,
            height: 38,
            borderRadius: 999,
            background: "transparent",
            border: "none",
            color: "var(--charcoal)",
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
          }}
        >
          <svg width="22" height="22" viewBox="0 0 22 22" fill="none" aria-hidden>
            <path
              d="M14 4L7 11l7 7"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
        <div style={{ position: "relative", flex: 1 }}>
          <span
            aria-hidden
            style={{
              position: "absolute",
              left: 14,
              top: "50%",
              transform: "translateY(-50%)",
              color: "var(--ink-muted)",
              display: "inline-flex",
            }}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <circle cx="7" cy="7" r="5" stroke="currentColor" strokeWidth="1.5" />
              <path d="M11 11l3 3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </span>
          <input
            ref={inputRef}
            type="search"
            placeholder="Search people, orgs, clubs"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            style={{
              width: "100%",
              padding: "11px 14px 11px 38px",
              borderRadius: 14,
              border: "1px solid rgba(var(--scrim-rgb),0.10)",
              background: "var(--paper-92, rgba(255,255,255,0.92))",
              fontFamily: "DM Sans, sans-serif",
              fontSize: 15,
              color: "var(--charcoal)",
              outline: "none",
            }}
          />
        </div>
      </header>

      {/* Results */}
      <div
        style={{
          flex: 1,
          overflowY: "auto",
          WebkitOverflowScrolling: "touch",
          padding: "10px 0 18px",
        }}
      >
        {!debounced ? (
          <SearchHint />
        ) : loading ? (
          <SearchLoading />
        ) : searchErr ? (
          <div style={{ padding: "10px 16px" }}>
            <LoadFailed
              compact
              failure={searchErr}
              onRetry={() => setAttempt((n) => n + 1)}
            />
          </div>
        ) : !hasResults ? (
          <EmptyTab
            title={`No matches for "${debounced}"`}
            body="Try a name, @handle, or org. Spelling matters."
          />
        ) : (
          <>
            {users.length > 0 ? (
              <SearchSection label="People">
                {users.map((u) => (
                  <SearchUserRow key={u.id} u={u} onPick={onClose} />
                ))}
              </SearchSection>
            ) : null}
            {orgs.length > 0 ? (
              <SearchSection label="Orgs / Clubs">
                {orgs.map((o) => (
                  <SearchOrgRow key={o.id} o={o} onPick={onClose} />
                ))}
              </SearchSection>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}

function SearchSection({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <section style={{ padding: "10px 16px 4px" }}>
      <div
        style={{
          padding: "0 0 6px",
          fontFamily: "DM Sans, sans-serif",
          fontSize: 11,
          fontWeight: 800,
          letterSpacing: "0.08em",
          textTransform: "uppercase",
          color: "var(--ink-muted)",
        }}
      >
        {label}
      </div>
      <div style={{ display: "flex", flexDirection: "column" }}>{children}</div>
    </section>
  );
}

function SearchUserRow({ u, onPick }: { u: SearchUser; onPick: () => void }) {
  const router = useRouter();
  const initials = (u.name ?? u.handle ?? "?")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
  const yearLabel = u.year ? `Year ${u.year}` : null;
  // Imperative push instead of <Link>: covers the case where the user
  // is already on /profile (own) and clicks another profile result —
  // <Link>'s default behavior would close the overlay AND navigate in
  // the same tick, sometimes losing the navigation when the parent
  // remounts. Pushing first then closing the overlay (next tick) makes
  // the order deterministic.
  const go = () => {
    if (!u.handle) return;
    router.push(`/profile/${encodeURIComponent(u.handle)}`);
    // Defer the overlay close so the navigation event has time to
    // commit before this surface unmounts.
    window.setTimeout(onPick, 0);
  };
  return (
    <button
      type="button"
      onClick={go}
      disabled={!u.handle}
      style={{
        width: "100%",
        display: "flex",
        alignItems: "center",
        gap: 12,
        padding: "10px 4px",
        textAlign: "left",
        background: "transparent",
        border: "none",
        borderBottom: "1px solid rgba(var(--scrim-rgb),0.04)",
        color: "inherit",
        fontFamily: "inherit",
        cursor: u.handle ? "pointer" : "default",
        WebkitTapHighlightColor: "transparent",
      }}
    >
      <div
        style={{
          width: 42,
          height: 42,
          borderRadius: 999,
          background: u.avatar_url
            ? `url(${u.avatar_url}) center/cover`
            : "#FFD3C2",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          color: "#1C1C1E",
          fontFamily: "Fraunces, serif",
          fontWeight: 800,
          fontSize: 15,
          flexShrink: 0,
          border: "1px solid var(--glass-border-60, rgba(255,255,255,0.6))",
        }}
      >
        {!u.avatar_url ? initials : null}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div
          style={{
            fontFamily: "Fraunces, serif",
            fontSize: 15,
            fontWeight: 700,
            color: "var(--charcoal)",
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
          }}
        >
          {u.name || (u.handle ? `@${u.handle}` : "Member")}
        </div>
        <div
          style={{
            fontFamily: "DM Sans, sans-serif",
            fontSize: 12,
            color: "var(--ink-muted)",
            fontWeight: 600,
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
          }}
        >
          {[u.handle ? `@${u.handle}` : null, u.major, yearLabel]
            .filter(Boolean)
            .join(" · ")}
        </div>
      </div>
    </button>
  );
}

function SearchOrgRow({ o, onPick }: { o: SearchOrg; onPick: () => void }) {
  const router = useRouter();
  const go = () => {
    router.push(`/orgs/${encodeURIComponent(o.handle)}`);
    window.setTimeout(onPick, 0);
  };
  return (
    <button
      type="button"
      onClick={go}
      style={{
        width: "100%",
        display: "flex",
        alignItems: "center",
        gap: 12,
        padding: "10px 4px",
        textAlign: "left",
        background: "transparent",
        border: "none",
        borderBottom: "1px solid rgba(var(--scrim-rgb),0.04)",
        color: "inherit",
        fontFamily: "inherit",
        cursor: "pointer",
        WebkitTapHighlightColor: "transparent",
      }}
    >
      <div
        style={{
          width: 42,
          height: 42,
          borderRadius: 12,
          background: o.logo_url
            ? `url(${o.logo_url}) center/cover`
            : "linear-gradient(135deg,#FFD3C2 0%,#FF9D7E 100%)",
          flexShrink: 0,
          border: "1px solid var(--glass-border-60, rgba(255,255,255,0.6))",
        }}
      />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            fontFamily: "Fraunces, serif",
            fontSize: 15,
            fontWeight: 700,
            color: "var(--charcoal)",
          }}
        >
          <span
            style={{
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {o.name}
          </span>
          <ClubSeal verified={o.verified} size={13} />
        </div>
        <div
          style={{
            fontFamily: "DM Sans, sans-serif",
            fontSize: 12,
            color: "var(--ink-muted)",
            fontWeight: 600,
          }}
        >
          {[
            `@${o.handle}`,
            o.join_policy && o.join_policy !== "open" ? policyChip(o.join_policy) : null,
            o.audience ? audienceChip(o.audience) : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </div>
      </div>
    </button>
  );
}


function SearchHint() {
  return (
    <div
      style={{
        padding: "48px 24px",
        textAlign: "center",
        color: "var(--ink-2)",
        fontFamily: "DM Sans, sans-serif",
        fontSize: 13.5,
        lineHeight: 1.55,
      }}
    >
      Search people, orgs, and clubs across campus.
      <br />
      Type a name, @handle, or org.
    </div>
  );
}

function SearchLoading() {
  return (
    <div
      style={{
        padding: "32px 24px",
        textAlign: "center",
        color: "var(--ink-muted)",
        fontFamily: "DM Sans, sans-serif",
        fontSize: 13,
      }}
    >
      Searching…
    </div>
  );
}

