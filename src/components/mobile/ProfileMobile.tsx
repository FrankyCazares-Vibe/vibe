"use client";

import { useAnimate } from "motion/react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Drawer } from "vaul";

import { ImageCropperModal } from "@/components/ImageCropperModal";
import { LoadFailed, asLoadFailure, type LoadFailure } from "@/components/feedback/LoadFailed";
import { CampusSearchOverlay } from "@/components/mobile/CampusMobile";
import { EditPostSheet } from "@/components/mobile/EditPostSheet";
import { MutualsSheet } from "@/components/mobile/MutualsSheet";
import { PostComposerMobile } from "@/components/mobile/PostComposerMobile";
import { PostViewerMobile } from "@/components/mobile/PostViewerMobile";
import {
  ResumeViewerMobile,
  barCoversDoc,
  barsAfterChange,
  remapBarsForDocs,
  type BarChange,
  type DocBar,
} from "@/components/mobile/ResumeViewerMobile";
import { useMobileTour } from "@/components/mobile/use-mobile-tour";
import { SchoolCheck } from "@/components/marks/SchoolCheck";
import { SchoolCheckRow } from "@/components/marks/SchoolCheckRow";
import { useTabScrollMemory } from "@/components/mobile/use-tab-scroll-memory";
import { ClubSwitcherSheet } from "@/components/orgs/ClubSwitcherSheet";
import { ClubFlairChips } from "@/components/profile/ClubFlair";
import { ClubsSection, useMyClubs } from "@/components/profile/ClubsSection";
import { readPublicClubs, type ShownClub } from "@/components/profile/clubs-model";
import { vibeRequest } from "@/lib/feedback/request";
import { toast } from "@/lib/feedback/toast";
import { allowedCampusId, isSchoolSystem, type SchoolSystem } from "@/lib/iu/campuses";
import { majorsForCampus } from "@/lib/iu/majors";
import { Reveal } from "@/lib/motion/Reveal";
import { SPRING_SNAPPY } from "@/lib/motion/springs";
import { useClubsYouRun } from "@/lib/orgs/club-switch";
import {
  CONNECTED_MEANING,
  FOLLOW_LABELS,
  followButtonFor,
  followFailureLine,
  followStateAfterTap,
} from "@/lib/people/follow-label";
import type { EditedPost } from "@/lib/posts/edit";
import { DEFAULT_COVER_THEME_CSS, resolveCoverThemeCss } from "@/lib/profile/cover-themes";
import { vibeUserHasSchoolCheck } from "@/lib/profile/badge-marks";
import { postOpenLabel, profileCaptionParts } from "@/lib/profile/profile-caption";
import { savedTileLabel, savedTileThumb } from "@/lib/profile/saved-tile";
import {
  LOOKING_FOR_PROFILE_COPY,
  LOOKING_FOR_VALUES,
  lookingForForDisplay,
  type LookingFor,
} from "@/lib/profile/looking-for";
import {
  DEFAULT_PROFILE_LAYOUT,
  isDefaultLayout,
  sanitizeProfileLayout,
  type ProfileLayout,
  type WidgetId,
} from "@/lib/profile/profile-layout";
import { campusPickStep, settingsCampusCardView } from "@/lib/profile/settings-campus-card";
import { sortWorkExperienceByRecency } from "@/lib/profile/work-experience";

/**
 * iOS-native mobile profile screen. Instagram-style layout: full-bleed
 * cover, avatar overlapping below, identity stack (stats / name /
 * handle / tagline / meta / vibe tags / Edit profile), Bio block, then
 * a tab strip with two panes:
 *
 *   - Posts      — feed posts as a 1:1 grid
 *   - Portfolio  — "Working on" (currentlyOn), work experience, skills and
 *                  the resume / portfolio files, in the order the student
 *                  arranged them (users.profile_layout, see
 *                  lib/profile/profile-layout.ts); hidden sections are
 *                  skipped. The owner arranges them from the "Layout"
 *                  pill in edit mode (ArrangeProfileSheet).
 *
 * A Clips tab used to sit between them; clips are backlogged, see
 * DOCS/BACKLOG_CLIPS.md.
 *
 * Data sources:
 *   - /api/me/profile-bootstrap  → identity + work experience + resume
 *                                  (currentlyOn is not yet persisted
 *                                  server-side — Working-on shows an
 *                                  empty state until that lands)
 *   - /api/me/posts              → the viewer's published posts
 *
 * Identity stays in sync with desktop profile.html because both read
 * the same bootstrap shape.
 */

/**
 * Shape returned by `/api/me/profile-bootstrap` — actually the
 * `vibe_user_v1` shape from `buildVibeUserV1FromProfile`. NOT the raw
 * snake_case row. The naming is unusual (avatarPhoto / coverPhoto /
 * coverGradient / vibeTags) because this shape predates the React app
 * and was originally consumed by profile.html via localStorage. We
 * read the same shape on mobile so identity stays in sync across
 * surfaces.
 */
type VibeTag = { label?: string; color?: string };
type WorkExp = {
  title?: string;
  company?: string;
  dates?: string;
  location?: string;
  description?: string;
  logoUrl?: string;
};
type StudentVerification = { status?: string; school?: string };
type ResumeItem = { name?: string; type?: string; url?: string };
type CurrentProject = {
  icon?: string;
  text?: string;
  /** Optional uploaded logo. UI prefers this over `icon` when set. */
  logoUrl?: string | null;
};

type VibeUser = {
  name?: string | null;
  handle?: string | null;
  tagline?: string | null;
  headline?: string | null;
  avatarPhoto?: string | null;
  coverPhoto?: string | null;
  coverGradient?: string | null;
  location?: string | null;
  major?: string | null;
  year?: number | null;
  bio?: string | null;
  skills?: string[];
  vibeTags?: VibeTag[];
  studentVerification?: StudentVerification;
  workExperience?: WorkExp[];
  /** Set by build-vibe-user-v1 when users.work_order_manual is true.
   *  Tells the UI to preserve the stored array order instead of
   *  auto-sorting by parsed end date. Mirrors the localStorage flag
   *  profile.html already uses. */
  _workOrderManual?: boolean;
  resumePortfolio?: ResumeItem[];
  /** "What are you here for?" tokens (lib/profile/looking-for). Only the
   *  owner's bootstrap carries them; the visitor one sends [] (ruling H6). */
  lookingFor?: string[];
  /** "Currently working on" items — short text/icon pairs the user
   *  enters in their profile editor. Persisted to Supabase as
   *  users.current_on; this field is the camelCase mirror that the
   *  build-vibe-user-v1 builder emits. */
  currentlyOn?: CurrentProject[];
  /** Redaction bars overlaying the user's resume / portfolio.
   *  Persisted as users.resume_redactions; mirrored here as the
   *  camelCase key the build-vibe-user-v1 builder emits. Each bar names
   *  its document by `docKey` (that doc's url); older bars only by
   *  `docIndex`. */
  resumeRedactions?: DocBar[];
  /** Which profile widgets show and in what order (users.profile_layout),
   *  the camelCase mirror build-vibe-user-v1 emits. Sanitized on read
   *  here too (`sanitizeProfileLayout`): absent or malformed reads as
   *  the default layout. Public by nature — it IS the page — so the
   *  visitor bootstrap carries it as well. */
  profileLayout?: ProfileLayout | null;
  counts?: {
    followers?: string | number;
    following?: string | number;
    connections?: string | number;
    /** Viewer-relative, and only on the visitor bootstrap: people the
     *  visited user follows whom the viewer also follows (the directed
     *  intersection `getMutualCount` counts). Sent as a STRING, and
     *  always "0" on your own profile. */
    mutual?: string | number;
  };
  /** Set by /api/users/[handle]/bootstrap. true = this payload is for a
   *  visited user, not the signed-in viewer. */
  _isViewerMode?: boolean;
  /** Set alongside _isViewerMode. "none" | "following" | "followed_by"
   *  | "connected" | "self" — drives the Follow / Following ✓ / Follow
   *  back / Connected ✓ button in visitor mode. */
  _viewerFollowState?: FollowState;
  /** Bootstrap short-circuit: target has blocked the viewer. Only
   *  minimal identity (name, handle, avatarPhoto) is included on the
   *  payload — everything else is intentionally omitted. */
  _blockedByTarget?: boolean;
  /** Bootstrap short-circuit: viewer has blocked the target. Same
   *  minimal payload; UI shows an Unblock button instead of the
   *  "restricted you" message. */
  _viewerHasBlocked?: boolean;
  /** Echoed alongside _blockedByTarget / _viewerHasBlocked so the
   *  Unblock button has a stable user id to call DELETE /api/me/block
   *  with, independent of handle changes. */
  id?: string;
};

type FollowState = "none" | "following" | "followed_by" | "connected" | "self";

/** Row shape from /api/me/posts. Clips are backlogged, so the route only
 *  ever returns `type === "post"`. */
type PostRow = {
  id: string;
  type?: string | null;
  content?: string | null;
  media_url?: string | null;
  media_thumbnail_url?: string | null;
  /** From withPostMediaUrls: says a video from a photo (the open button's name). */
  media_kind?: "image" | "video" | null;
  created_at?: string | null;
  tags?: string[] | null;
  /** Stamped by the database on every edit; the card adds " · Edited". */
  edited_at?: string | null;
  /** A moderator took it down (only its author is ever served the row). The
   *  card then offers no Edit or Delete (S68 officer tools, C3); the routes
   *  answer 409 `post_removed` anyway. */
  removed_at?: string | null;
};

type ProfileTab = "posts" | "portfolio";

/** Sub-tabs inside the Posts pane. Reposts is public (visible to every
 *  viewer); Saved is owner-only. Per the Instagram-ish model the user
 *  asked for, reposting doesn't generate a feed entry — it's just a
 *  per-user list that shows up here. */
type PostsSubTab = "mine" | "reposts" | "saved";

type RepostEntry = {
  post_id: string;
  comment: string | null;
  reposted_at: string;
  post: {
    id: string;
    user_id: string;
    org_id: string | null;
    type: "post";
    content: string;
    tags: string[] | null;
    media_url: string | null;
    media_thumbnail_url: string | null;
    /** Which kind media_url is (withPostMediaUrls). A video's media_url is
     *  the video file, never a picture (Oct 19, 2026). */
    media_kind?: "image" | "video" | null;
    view_count: number | null;
    created_at: string;
    author: {
      id: string;
      name: string | null;
      handle: string | null;
      avatar_url: string | null;
    } | null;
    org: {
      id: string;
      handle: string;
      name: string;
      logo_url: string | null;
      verified: boolean;
    } | null;
  };
};

type SavedPost = {
  id: string;
  type: "post";
  content: string;
  tags: string[] | null;
  media_url: string | null;
  media_thumbnail_url: string | null;
  /** /api/me/bookmarks sends it (withPostMediaUrls); see RepostEntry. */
  media_kind?: "image" | "video" | null;
  created_at: string;
  saved_at: string;
  author: {
    id: string;
    name: string | null;
    handle: string | null;
    avatar_url: string | null;
  } | null;
};

// Fields the inline mobile editor touches. Mirrors the keys
// /api/me/profile-sync accepts; vibeTagsList is an array of plain
// strings that maps to the `interests` column on save.
type EditDraft = {
  name: string;
  tagline: string;
  bio: string;
  location: string;
  major: string;
  year: number | null;
  /** Campus id from the student's university, or "" before a pick. Sent as
   *  `campus_id` only when it differs from the bootstrap's `campusId`. */
  campus: string;
  vibeTagsList: string[];
  /** "Here for" answers, canonical order. Sent as `looking_for` only when
   *  they differ from the bootstrap's. */
  lookingFor: LookingFor[];
};

function pick<T>(...vals: (T | null | undefined)[]): T | null {
  for (const v of vals) {
    if (v !== null && v !== undefined && v !== "") return v;
  }
  return null;
}

/** The owner's edit mode is only ever on /profile, which lets no one in
 *  without Vibe access (`enforceCampusAccess`: the school email check OR
 *  open_access), so the owner here may use Vibe and may pick a campus, check
 *  or no check. The server decides the save again
 *  (`decideProfileCampusWrite`). */
const OWNER_HAS_VIBE_ACCESS = true;

/** The owner's campus, from the top-level fields of /api/me/profile-bootstrap
 *  (`ownCampusFields` in profile-campus-write.ts). */
type OwnCampus = {
  schoolSystem: SchoolSystem | null;
  campusId: string | null;
  campusChangeAvailableAt: string | null;
  campusConfirmed: boolean;
};

const NO_OWN_CAMPUS: OwnCampus = {
  schoolSystem: null,
  campusId: null,
  campusChangeAvailableAt: null,
  campusConfirmed: false,
};

/** Narrow a bootstrap body to {@link OwnCampus}. Anything malformed reads as unset. */
function readOwnCampus(d: Record<string, unknown> | null | undefined): OwnCampus {
  const raw = d?.schoolSystem;
  const schoolSystem = isSchoolSystem(raw) ? raw : null;
  return {
    schoolSystem,
    campusId: allowedCampusId(d?.campusId, schoolSystem),
    campusChangeAvailableAt:
      typeof d?.campusChangeAvailableAt === "string" ? d.campusChangeAvailableAt : null,
    campusConfirmed: d?.campusConfirmed === true,
  };
}

// ---------------------------------------------------------------------------
// Profile layout (users.profile_layout) on the phone
// ---------------------------------------------------------------------------

/** The Portfolio tab's movable sub-sections. Bio stays in the header at
 *  375px (there is no side column, so `bioSide` means nothing here) and
 *  Posts is its own tab, so of the seven widget ids these five are the
 *  ones `order` and `hidden` actually rearrange on the phone. Clubs moved
 *  in from above the tabs on Oct 18 2026 (Franky: "move the clubs section
 *  to portfolio"); a layout saved before that leads with it. */
type PortfolioWidgetId = Extract<
  WidgetId,
  "clubs" | "working_on" | "experience" | "skills" | "resume"
>;
const PORTFOLIO_WIDGET_IDS: readonly PortfolioWidgetId[] = [
  "clubs",
  "working_on",
  "experience",
  "skills",
  "resume",
];

/** `order` filtered to the Portfolio sub-sections, hidden ones dropped,
 *  except a hidden Clubs when `keepClubs` (the owner): that section is the
 *  only screen with their Following and Muted lists and each club's Hide,
 *  so it stays in its slot with a "hidden" note, like desktop's ghost. */
function portfolioWidgetOrder(
  layout: ProfileLayout,
  keepClubs = false,
): PortfolioWidgetId[] {
  return layout.order.filter(
    (id): id is PortfolioWidgetId =>
      (PORTFOLIO_WIDGET_IDS as readonly string[]).includes(id) &&
      (!layout.hidden.includes(id) || (keepClubs && id === "clubs")),
  );
}

/** Row names in the Arrange sheet. Product words, not column names. */
const WIDGET_LABEL: Record<WidgetId, string> = {
  clubs: "Clubs",
  bio: "Bio",
  working_on: "Working on",
  experience: "Experience",
  skills: "Skills",
  resume: "Resume",
  posts: "Posts",
};

/** The 7px dot in front of each row. C0 tokens only, one ink per widget
 *  so the seven rows read apart at a glance; the two coral-family ones
 *  are Bio (brick) and Posts (coral), the profile's own colour. Clubs
 *  takes the status green. */
const WIDGET_DOT: Record<WidgetId, string> = {
  clubs: "var(--ok-ink)",
  bio: "var(--tag-ink)",
  working_on: "var(--coral)",
  experience: "var(--charcoal)",
  skills: "var(--ink-2)",
  resume: "var(--ink-muted)",
  posts: "var(--coral)",
};

/** Words drawn on an orange fill (the camera badges, Save, Follow back, the
 *  "+" button): dark, as on the landing page. White on coral is 3.1:1,
 *  this is 6.3:1. The fall-back is the token's own value. */
const ON_CORAL = "var(--on-coral, #160A06)";

/** A few surfaces here keep their light paint in Night too (the role card
 *  in the Experience editor, the sheet's top bar, the pale peach tag chips,
 *  the blocked screen's avatar disc). Words on them use the Light values of
 *  --ink-muted and --tag-ink as literals: the tokens turn pale in Night and
 *  would wash out on a light surface. */
const MUTED_ON_LIGHT = "#6C6761";
const TAG_INK_ON_LIGHT = "#B83A1A";

/** Swap `id` with its neighbour. No-op at the ends (the buttons are
 *  disabled there anyway) and when `id` isn't in the order. */
function moveWidget(order: WidgetId[], id: WidgetId, dir: -1 | 1): WidgetId[] {
  const i = order.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= order.length) return order;
  const next = order.slice();
  const neighbour = next[j];
  if (neighbour === undefined) return order;
  next[j] = id;
  next[i] = neighbour;
  return next;
}

/** The one-line status under a row's name. `count` is how many things
 *  the widget holds today (bio: 1 or 0). Posts can't be hidden — the
 *  sanitizer strips it from `hidden` — so its line never changes. */
function widgetStatusLine(id: WidgetId, hidden: boolean, count: number): string {
  if (id === "posts") return "Always shown. It's the profile.";
  if (hidden) return "hidden · only you see it";
  if (id === "bio") return count > 0 ? "Shown up top" : "Nothing written yet";
  // Empty widgets are skipped for visitors on both surfaces (plan A).
  // Clubs counts the ones visitors see, so it says "shown", not "yet".
  if (count === 0) return id === "clubs" ? "No clubs shown · visitors skip it" : "Nothing yet · visitors skip it";
  const noun: Record<PortfolioWidgetId, [string, string]> = {
    clubs: ["club shown", "clubs shown"],
    working_on: ["thing", "things"],
    experience: ["role", "roles"],
    skills: ["skill", "skills"],
    resume: ["file", "files"],
  };
  const [one, many] = noun[id];
  return `${count} ${count === 1 ? one : many}`;
}

/** The small grey line under the edit-mode campus picker. */
const campusHintStyle: React.CSSProperties = {
  fontFamily: "DM Sans, sans-serif",
  fontSize: 11,
  lineHeight: 1.4,
  color: "var(--ink-muted)",
  margin: "-2px 4px 0",
};

const DEFAULT_BANNER_GRADIENT = DEFAULT_COVER_THEME_CSS;

type Props = {
  /** Optional — when set, renders visitor mode for this handle. Omit
   *  for the signed-in user's own profile. Named `targetHandle` so it
   *  doesn't shadow the visited user's `handle` field we destructure
   *  out of `user` below. */
  targetHandle?: string;
};

export function ProfileMobile({ targetHandle }: Props = {}) {
  // Otto spotlight tour — fires on first visit when Settings → Replay
  // tour was triggered. No-op when the pending flag doesn't match.
  // Only the owner's profile is part of the multi-leg flow.
  useMobileTour("profile");

  const isVisitor = !!targetHandle;
  const [user, setUser] = useState<VibeUser | null>(null);
  // A failed first load of the profile itself. Retry bumps
  // bootstrapTry, which re-runs the bootstrap effect.
  const [error, setError] = useState<LoadFailure | null>(null);
  const [bootstrapTry, setBootstrapTry] = useState(0);
  const [posts, setPosts] = useState<PostRow[] | null>(null);
  /** Set only while no posts have loaded; loaded rows stay on a failure. */
  const [postsErr, setPostsErr] = useState<LoadFailure | null>(null);
  /** Signed out, the grid stops at 24 and the route says whether more exist
   *  (`more`, users/[handle]/posts). Never set for a signed-in viewer. */
  const [postsMore, setPostsMore] = useState(false);
  const [tab, setTab] = useState<ProfileTab>("posts");
  // Unified search overlay — opened by the magnifying-glass button in
  // the floating top-right actions. Reuses CampusMobile's overlay so
  // the search experience is identical across the two surfaces.
  const [searchOpen, setSearchOpen] = useState(false);
  // Visitor ⋯ menu (Report / Mute / Block). Mounted only while open.
  const [safetyOpen, setSafetyOpen] = useState(false);
  // "You both follow" list, opened from the pill above the Follow button.
  // Mounted only while open, like every other sheet on this screen.
  const [mutualsOpen, setMutualsOpen] = useState(false);
  // The live size of that set, once the sheet has actually counted it (and as
  // the viewer unfollows people from inside it). Stamped with the handle it was
  // measured on, so a client navigation to another profile falls back to that
  // profile's own bootstrap number instead of carrying the last one over.
  const [mutualLive, setMutualLive] = useState<{
    handle: string;
    count: number;
  } | null>(null);
  const onMutualCount = useCallback(
    (count: number) => {
      if (!targetHandle) return;
      setMutualLive({ handle: targetHandle, count });
    },
    [targetHandle],
  );
  // Which portfolio sub-section the owner is currently editing.
  // `null` = read-only. Sheets are full-screen vaul drawers.
  const [editingPortfolio, setEditingPortfolio] = useState<
    null | "experience" | "current-on"
  >(null);
  // The "Arrange your profile." sheet (widget order + hidden), opened from
  // the Layout pill in edit mode. Mounted only while open, like the rest.
  const [arrangeOpen, setArrangeOpen] = useState(false);
  const resumeInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadingResume, setUploadingResume] = useState(false);
  // Redaction-bar edits save one at a time, in order (see saveBarChange).
  const barSaveChainRef = useRef<Promise<void>>(Promise.resolve());
  const [barSavesPending, setBarSavesPending] = useState(0);
  // Swipeable tab content. Each pane lives side-by-side in a horizontal
  // scroll-snap container; tapping a tab scrolls programmatically,
  // swiping scrolls naturally and the scroll handler syncs `tab`.
  const tabScrollRef = useRef<HTMLDivElement | null>(null);
  const isProgrammaticScrollRef = useRef(false);
  // The pager is as tall as the OPEN pane, not the taller of the two: with
  // Clubs (and the owner's whole Following list) in Portfolio since Oct 18
  // 2026, a stretched row left a blank run under the last post. The panes
  // are callback refs because the pager mounts after the profile loads.
  // Written straight to the element: a pane resizes often (images load,
  // lists page in) and a state update would re-render the whole profile.
  // A layout effect declared ABOVE useTabScrollMemory: same-component layout
  // effects run in order, so the pager takes the new pane's height before
  // the tab's saved place is put back. Fitted later, the page would still be
  // the old (short) pane's height, the browser would clamp the restore, and
  // the clamp would be saved over the real place.
  const [postsPaneEl, setPostsPaneEl] = useState<HTMLDivElement | null>(null);
  const [portfolioPaneEl, setPortfolioPaneEl] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const pager = tabScrollRef.current;
    const pane = tab === "portfolio" ? portfolioPaneEl : postsPaneEl;
    // No ResizeObserver: no height, so the row keeps its old stretch.
    if (!pager || !pane || typeof ResizeObserver === "undefined") return;
    const fit = () => {
      pager.style.height = `${pane.offsetHeight}px`;
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(pane);
    return () => ro.disconnect();
  }, [tab, postsPaneEl, portfolioPaneEl]);
  // Each tab keeps its own place under the one page scroll (Oct 18, 2026).
  // A tab never read opens with the tab strip where it was, not the header:
  // the page stays put unless it was below the pager's top.
  useTabScrollMemory(tab, `/profile:${targetHandle ?? "me"}`, () => {
    const pager = tabScrollRef.current;
    if (!pager) return window.scrollY;
    const pagerTop = pager.getBoundingClientRect().top + window.scrollY - 120;
    return Math.min(window.scrollY, Math.max(0, pagerTop));
  });
  const TAB_ORDER: ProfileTab[] = ["posts", "portfolio"];
  // Sub-tab state inside the Posts pane — see PostsSubTab type for
  // why these aren't top-level tabs.
  const [postsSubTab, setPostsSubTab] = useState<PostsSubTab>("mine");
  // Sub-tabs whose list has been on screen. Each sub-tab's list remounts
  // when it's opened, so without this every return replayed the rise as if
  // it were loading again; only a first look plays it.
  const [shownSubTabs, setShownSubTabs] = useState<ReadonlySet<PostsSubTab>>(() => new Set());
  const [reposts, setReposts] = useState<RepostEntry[] | null>(null);
  const [savedPosts, setSavedPosts] = useState<SavedPost[] | null>(null);
  // Failed reads for the two sub-panes. A failure never writes [] (that
  // reads as the empty copy); Retry bumps the *Try counter, which
  // re-runs that pane's load effect.
  const [repostsErr, setRepostsErr] = useState<LoadFailure | null>(null);
  const [repostsTry, setRepostsTry] = useState(0);
  const [savedErr, setSavedErr] = useState<LoadFailure | null>(null);
  const [savedTry, setSavedTry] = useState(0);

  // When `tab` changes (tap on the tab strip or programmatic set), scroll
  // the swipeable container to that pane. Skip if we're already there
  // (avoids the bounce when a swipe already set tab to its new value).
  useEffect(() => {
    const el = tabScrollRef.current;
    if (!el) return;
    const idx = TAB_ORDER.indexOf(tab);
    if (idx < 0) return;
    const target = el.clientWidth * idx;
    if (Math.abs(el.scrollLeft - target) < 4) return;
    isProgrammaticScrollRef.current = true;
    el.scrollTo({ left: target, behavior: "smooth" });
    const t = window.setTimeout(() => {
      isProgrammaticScrollRef.current = false;
    }, 420);
    return () => window.clearTimeout(t);
    // TAB_ORDER is a stable literal — including it here would force a
    // referential dep that doesn't change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);
  /** Resume item the viewer should open. null = closed. */
  // Track the docIndex alongside the item so the resume viewer filters
  // its bars to the right doc instead of always defaulting to doc 0.
  const [viewerItem, setViewerItem] = useState<
    { item: ResumeItem; index: number } | null
  >(null);
  /** The post open in the full-screen viewer. null = closed. `mine` is
   *  true only for a card in your own Posts grid: Saved and Reposts hold
   *  other people's posts, so they never pass `canDelete` (the viewer's
   *  server-computed `is_owner` still covers your own post there). */
  const [openPost, setOpenPost] = useState<{ id: string; mine: boolean } | null>(null);
  /** Visitor-mode follow state; mirrors the server value initially then
   *  flips optimistically when the user taps Follow / Follow back. */
  const [followState, setFollowState] = useState<FollowState>("none");
  const [followBusy, setFollowBusy] = useState(false);
  // Owner inline-edit mode. `editMode` flips the identity stack into
  // editable controls; `draft` is the working copy that gets POSTed
  // on Save. `?edit=1` deep links into edit mode at mount (read via
  // a lazy initializer so we don't trip the React hook lint about
  // setState-in-effect). Subsequent toggles come from the pencil tap.
  const searchParams = useSearchParams();
  const [editMode, setEditMode] = useState(
    () => !isVisitor && searchParams.get("edit") === "1",
  );
  const [draft, setDraft] = useState<EditDraft | null>(null);
  // The owner's campus: `schoolSystem`, `campusId`,
  // `campusChangeAvailableAt` and `campusConfirmed`, delivered TOP-LEVEL by
  // /api/me/profile-bootstrap (`ownCampusFields`, not on `vibeUser`, which
  // only carries the rendered badge text). Owner only: the visitor bootstrap
  // sends none of them, and visitors can't edit anyway.
  const [ownCampus, setOwnCampus] = useState<OwnCampus>(NO_OWN_CAMPUS);
  // "Add a school email check" (src/lib/profile/badge-marks.ts): the owner's
  // own bootstrap says whether it shows (no check, and no Not now saved). A
  // visitor's bootstrap never carries it, so it stays false there.
  const [showCheckRow, setShowCheckRow] = useState(false);
  // Clubs (batch 2E, club model spec D). A visitor reads the clubs this
  // person shows from the same bootstrap (`?clubs=1`); null draws no Clubs
  // section. Your own profile reads `/api/me/clubs` instead, which also
  // carries the hidden ones and the Following list only you see.
  const [visitorClubs, setVisitorClubs] = useState<ShownClub[] | null>(null);
  const myClubs = useMyClubs(!isVisitor);
  // The club switch (wave 2, C6): an owner or officer taps their own name.
  // Whether I run a club comes from the switcher's own list (cached two
  // minutes, shared with the sheet), not from /api/me/clubs: that list's
  // shape is pinned to the static profile's twin, which carries no role.
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const clubsIRun = useClubsYouRun(!isVisitor);
  const runsAClub = clubsIRun.status === "ok" && clubsIRun.clubs.length > 0;
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const endpoint = isVisitor
      ? `/api/users/${encodeURIComponent(targetHandle!)}/bootstrap?clubs=1`
      : "/api/me/profile-bootstrap";
    const line = isVisitor
      ? "Couldn't load this profile."
      : "Couldn't load your profile.";
    (async () => {
      // Quiet: a failure renders LoadFailed in the page's place, with
      // Sign in / Review Terms instead of Retry when that's the fix.
      const r = await vibeRequest<{
        vibeUser?: VibeUser;
        schoolSystem?: unknown;
        campusId?: unknown;
        campusChangeAvailableAt?: unknown;
        campusConfirmed?: unknown;
        clubs?: unknown;
        showSchoolCheckRow?: unknown;
      }>(
        endpoint,
        { cache: "no-store", failure: line, quiet: true },
      );
      if (cancelled) return;
      if (!r.ok || !r.data.vibeUser) {
        setError(asLoadFailure(r, line));
        return;
      }
      const u = r.data.vibeUser;
      setUser(u);
      setVisitorClubs(isVisitor ? readPublicClubs(r.data.clubs) : null);
      setOwnCampus(isVisitor ? NO_OWN_CAMPUS : readOwnCampus(r.data));
      setShowCheckRow(!isVisitor && r.data.showSchoolCheckRow === true);
      if (isVisitor && u._viewerFollowState) {
        setFollowState(u._viewerFollowState);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isVisitor, targetHandle, bootstrapTry]);

  // Profile views — the phone's half of the ledger.
  //
  // Desktop records from the viewer-mode tracker at the bottom of
  // public/html/profile.html, which fires on `?handle=`. Every viewport
  // under 900px renders THIS component instead and never called the
  // endpoint, so the whole profile_views ledger was desktop-only traffic.
  //
  // The guards mirror that tracker: a real visit to someone else's
  // profile (`viewer-mode` there is exactly `isVisitor` here). Self and
  // signed-out viewers are refused by record_profile_view itself — it
  // returns false when auth.uid() is null or equals the profile owner —
  // which is the same and only thing protecting desktop, since that
  // tracker has no client-side check for either. The checks below just
  // avoid firing a request we already know the server will drop.
  // Blocked in either direction renders BlockedByTargetView instead of a
  // profile, so it is not a view and is not recorded.
  const viewRecordedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!isVisitor || !targetHandle) return;
    if (!user?.id) return;
    if (user._viewerFollowState === "self") return;
    if (user._blockedByTarget || user._viewerHasBlocked) return;
    const key = targetHandle.trim().toLowerCase();
    if (!key || viewRecordedFor.current === key) return;
    viewRecordedFor.current = key;
    // Fire-and-forget. A student came here to read a profile, not to be
    // told that view tracking failed, so this is quiet and the result is
    // discarded — the desktop tracker swallows its failure the same way.
    void vibeRequest("/api/profile-views", {
      json: { handle: key },
      cache: "no-store",
      failure: "Couldn't record this profile view.",
      quiet: true,
    });
  }, [isVisitor, targetHandle, user]);

  // Posts fetch — same shape both ways, just routed by `handle`. One
  // loader serves the first load and the refetch the composer and the
  // post viewer trigger after a publish or delete (otherwise the user
  // has to refresh to see the change in the grid). The newest call
  // wins, so a slow older response can't repaint the grid.
  const postsSeqRef = useRef(0);
  const postsLoadedRef = useRef(false);
  const loadPosts = useCallback(
    (mode: "first" | "refresh") => {
      const seq = ++postsSeqRef.current;
      const endpoint = isVisitor
        ? `/api/users/${encodeURIComponent(targetHandle!)}/posts`
        : "/api/me/posts";
      const line = "Couldn't load posts.";
      // The state updates live in the .then callback, so the mount
      // effect below schedules them rather than running them in its body.
      return vibeRequest<{ posts?: unknown; more?: unknown }>(endpoint, {
        cache: "no-store",
        failure: line,
        // A refetch follows the student's own publish or delete, so its
        // failure toasts; a first load renders LoadFailed instead.
        quiet: mode === "first",
      }).then((r) => {
        if (seq !== postsSeqRef.current) return;
        if (r.ok && Array.isArray(r.data.posts)) {
          postsLoadedRef.current = true;
          setPostsErr(null);
          setPosts(r.data.posts as PostRow[]);
          // Set in the same pass as the rows, so the line under the grid
          // arrives with them and nothing above it moves.
          setPostsMore(isVisitor && r.data.more === true);
          return;
        }
        // Never [] on a failure: that reads as "No posts yet". Rows
        // already on screen stay put.
        if (!postsLoadedRef.current) {
          setPostsErr(asLoadFailure(r, line));
        } else if (r.ok && mode === "refresh") {
          // A 2xx with the wrong shape, which vibeRequest counted as a
          // success and so didn't toast.
          toast({ message: "Couldn't load posts. Try again.", tone: "error" });
        }
      });
    },
    [isVisitor, targetHandle],
  );
  const refetchPosts = useCallback(() => loadPosts("refresh"), [loadPosts]);

  // A saved edit ("Edit post" on a card's ⋯ or in the viewer) patches every
  // copy of that post on this screen in place, with no refetch. Saved and
  // Reposts cards don't show " · Edited" (their routes don't send
  // `edited_at`), so only the Posts grid takes the stamp.
  const applyPostEdit = useCallback((p: EditedPost) => {
    setPosts((prev) =>
      prev
        ? prev.map((x) =>
            x.id === p.id
              ? { ...x, content: p.content, tags: p.tags, edited_at: p.edited_at }
              : x,
          )
        : prev,
    );
    setSavedPosts((prev) =>
      prev
        ? prev.map((x) => (x.id === p.id ? { ...x, content: p.content, tags: p.tags } : x))
        : prev,
    );
    setReposts((prev) =>
      prev
        ? prev.map((r) =>
            r.post.id === p.id
              ? { ...r, post: { ...r.post, content: p.content, tags: p.tags } }
              : r,
          )
        : prev,
    );
  }, []);

  useEffect(() => {
    void loadPosts("first");
  }, [loadPosts]);

  // Reposts — public, available for both own + visited profiles.
  // /api/users/[handle]/reposts requires auth but is the same endpoint
  // for either case, so we just resolve the right handle.
  useEffect(() => {
    const handle = targetHandle ?? user?.handle ?? null;
    if (!handle) return;
    let cancelled = false;
    (async () => {
      const line = "Couldn't load reposts.";
      const r = await vibeRequest<{ reposts?: unknown }>(
        `/api/users/${encodeURIComponent(handle)}/reposts`,
        { cache: "no-store", failure: line, quiet: true },
      );
      if (cancelled) return;
      if (r.ok && Array.isArray(r.data.reposts)) {
        setRepostsErr(null);
        setReposts(r.data.reposts as RepostEntry[]);
      } else {
        // Loaded rows stay (the pane only reads the error while
        // `reposts` is null); with none, the pane shows LoadFailed.
        // A visitor who was never signed in is asked to sign in, not told
        // they were signed out (feature report 3, #16).
        setRepostsErr(r.status === 401 ? { ...asLoadFailure(r, line), message: "Sign in to see reposts." } : asLoadFailure(r, line));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [targetHandle, user?.handle, repostsTry]);

  // Saved (bookmarks) — owner-only. Visitors never see this tab so we
  // skip the fetch entirely for them.
  useEffect(() => {
    if (isVisitor) {
      setSavedPosts(null);
      return;
    }
    let cancelled = false;
    (async () => {
      const line = "Couldn't load your saved posts.";
      const r = await vibeRequest<{ posts?: unknown }>("/api/me/bookmarks", {
        cache: "no-store",
        failure: line,
        quiet: true,
      });
      if (cancelled) return;
      if (r.ok && Array.isArray(r.data.posts)) {
        setSavedErr(null);
        setSavedPosts(r.data.posts as SavedPost[]);
      } else {
        // Same rule as reposts: never [] on a failure.
        setSavedErr(asLoadFailure(r, line));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isVisitor, savedTry]);

  // Follow/unfollow toggle for visitor mode. Optimistic so the pill
  // updates instantly; reverts on server error.
  const toggleFollow = async () => {
    if (!isVisitor || !targetHandle || followBusy) return;
    const wasFollowing = followButtonFor(followState).tap === "unfollow";
    // Dropping a follow or a connection is never one silent tap (feature
    // report 3, #3): the same confirm the file uses for a delete.
    if (wasFollowing && typeof window !== "undefined" && !window.confirm(`Unfollow @${targetHandle}?`)) return;
    // Only my side changes: Follow back → Connected ✓, and unfollowing a
    // mutual leaves Follow back (src/lib/people/follow-label.ts).
    const next: FollowState = followStateAfterTap(followState);
    const who = pick(user?.name) ?? `@${targetHandle}`;
    setFollowBusy(true);
    setFollowState(next);
    try {
      // Quiet so a signed-out tap still goes straight to sign-in; every other
      // refusal is said (feature report 3, #12). vibeRequest never throws.
      const r = await vibeRequest<{ ok?: boolean }>("/api/me/follow", {
        method: wasFollowing ? "DELETE" : "POST",
        json: { target_handle: targetHandle },
        quiet: true,
        failure: followFailureLine(wasFollowing ? "unfollow" : "follow", who),
      });
      if (!r.ok && r.status === 401) {
        window.location.href = `/auth/login?next=${encodeURIComponent(`/profile/${targetHandle}`)}`;
        return;
      }
      if (!r.ok || r.data?.ok !== true) {
        // Roll back, and say why.
        setFollowState(followState);
        if (!r.ok) toast({ message: r.message, tone: "error", action: r.action });
      }
    } finally {
      setFollowBusy(false);
    }
  };

  // Seed the draft from the live user object. We DON'T sync this in an
  // effect — we just compute an "effective draft" at render time
  // (draft ?? seed-from-user) and lazy-initialize the real `draft`
  // state on the first edit input. Saves us from a setState-in-effect
  // cascade and works the same for both pencil-tap entry and the
  // `?edit=1` deep-link case.
  const seedDraftFromUser = (u: VibeUser): EditDraft => ({
    name: (u.name ?? "").toString(),
    tagline: (u.tagline ?? "").toString(),
    bio: (u.bio ?? "").toString(),
    location: (u.location ?? "").toString(),
    major: (u.major ?? "").toString(),
    year: typeof u.year === "number" ? u.year : null,
    campus: ownCampus.campusId ?? "",
    vibeTagsList: (u.vibeTags ?? [])
      .map((t) => t?.label ?? "")
      .filter((s): s is string => !!s),
    lookingFor: lookingForForDisplay(u.lookingFor),
  });
  const effectiveDraft: EditDraft | null = draft ?? (user ? seedDraftFromUser(user) : null);
  const updateDraft = (patch: Partial<EditDraft>) => {
    if (!user) return;
    setDraft((prev) => ({ ...(prev ?? seedDraftFromUser(user)), ...patch }));
  };
  const enterEdit = () => {
    if (!user) return;
    setEditMode(true);
    setEditError(null);
  };

  // Composer sheet — only mounted while open so the keyboard-focus +
  // mention picker bindings run fresh on every entry. `composerOrigin`
  // captures the FAB's screen-space center at open time so the sheet
  // can grow OUT OF the button (clip-path circular reveal) and shrink
  // BACK INTO it on close.
  const [composerOpen, setComposerOpen] = useState(false);
  const [composerOrigin, setComposerOrigin] = useState<
    { x: number; y: number } | undefined
  >(undefined);
  const composeFabRef = useRef<HTMLButtonElement | null>(null);
  const openComposer = () => {
    const r = composeFabRef.current?.getBoundingClientRect();
    if (r) {
      setComposerOrigin({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
    } else {
      setComposerOrigin(undefined);
    }
    setComposerOpen(true);
  };

  // Avatar / banner upload — both run through the ImageCropperModal
  // FIRST so the user crops to the right aspect (1:1 for avatar, 3:1
  // for banner) and we get a known-high-res output. Without the
  // cropper step a small phone screenshot looked sharp on mobile
  // (~390px wide) but blurry on desktop (~1000px wide). With the
  // cropper we always upload at outputMaxSize px on the long edge.
  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const bannerInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadingKind, setUploadingKind] = useState<"avatar" | "banner" | null>(null);
  // File queued for the cropper. `kind` decides aspect + max output
  // size; the cropper produces a cropped blob, then we upload that.
  const [pendingCrop, setPendingCrop] = useState<{
    file: File;
    kind: "avatar" | "banner";
  } | null>(null);

  const uploadCroppedBlob = async (
    blob: Blob,
    kind: "avatar" | "banner",
  ) => {
    if (!user || uploadingKind) return;
    setUploadingKind(kind);
    setEditError(null);
    try {
      const filename = kind === "avatar" ? "avatar.jpg" : "banner.jpg";
      const file = new File([blob], filename, {
        type: blob.type || "image/jpeg",
      });
      const form = new FormData();
      form.set("file", file);
      form.set("kind", kind);
      const upload = await fetch("/api/me/profile-upload", {
        method: "POST",
        credentials: "include",
        body: form,
      });
      const uj = await upload.json();
      if (!upload.ok || !uj?.ok || typeof uj.url !== "string") {
        throw new Error(uj?.error ?? "Upload failed");
      }
      const fieldKey = kind === "avatar" ? "avatar_url" : "banner_url";
      const sync = await fetch("/api/me/profile-sync", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [fieldKey]: uj.url }),
      });
      const sj = await sync.json();
      if (!sync.ok || !sj?.ok) {
        throw new Error(sj?.error ?? "Could not save");
      }
      // Re-fetch the bootstrap so the new URL we just wrote is the
      // one we display — confirms the column was actually written
      // (not just a successful API response), AND keeps the local
      // state in sync with whatever the server says (cache-bust falls
      // out for free since the URL itself is a fresh random-UUID path).
      const rb = await fetch("/api/me/profile-bootstrap", {
        cache: "no-store",
        credentials: "include",
      });
      const jb = await rb.json().catch(() => ({}));
      if (rb.ok && jb?.ok && jb.vibeUser) {
        const fresh = jb.vibeUser as VibeUser;
        setUser(fresh);
        // Confirm the URL we sent is the one stored. If they don't
        // match, the write didn't actually land (silent failure, RLS,
        // etc.) — surface it instead of pretending things are fine.
        const storedUrl =
          kind === "avatar" ? fresh.avatarPhoto : fresh.coverPhoto;
        if (typeof storedUrl !== "string" || !storedUrl.includes(uj.url.split("?")[0]!)) {
          throw new Error(
            `${kind === "avatar" ? "Profile photo" : "Cover photo"} didn't save. Please try again.`,
          );
        }
      } else {
        // Bootstrap fetch failed — fall back to optimistic local
        // update so we don't lose the image visually.
        setUser((prev) =>
          prev
            ? kind === "avatar"
              ? { ...prev, avatarPhoto: uj.url }
              : { ...prev, coverPhoto: uj.url }
            : prev,
        );
      }
    } catch (e) {
      setEditError(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setUploadingKind(null);
    }
  };
  /** Generic portfolio-field save. Called by the experience /
   *  working-on sheets when the user taps Save. POSTs the patch
   *  to /api/me/profile-sync, re-bootstraps so the local view
   *  matches what landed in the DB, returns true on success.
   *  Errors surface via setEditError so the sheet can show them.
   *  Quiet by default, since the sheets render their own inline
   *  error; the logo and resume uploads, whose controls show
   *  nothing, pass `quiet: false` so a failure toasts too.
   *  `onStale` runs when the save landed but the refresh didn't, so a
   *  caller can put what it saved on screen itself. */
  const savePortfolioPatch = useCallback(
    async (
      patch: Record<string, unknown>,
      {
        failure = "Couldn't save your portfolio.",
        quiet = true,
        onStale,
      }: { failure?: string; quiet?: boolean; onStale?: () => void } = {},
    ): Promise<boolean> => {
      setEditError(null);
      const r = await vibeRequest("/api/me/profile-sync", {
        method: "POST",
        credentials: "include",
        json: patch,
        failure,
        quiet,
      });
      if (!r.ok) {
        setEditError(r.message);
        return false;
      }
      const rb = await fetch("/api/me/profile-bootstrap", {
        cache: "no-store",
        credentials: "include",
      }).catch(() => null);
      const jb = rb ? await rb.json().catch(() => ({})) : {};
      if (rb?.ok && jb?.ok && jb.vibeUser) {
        setUser(jb.vibeUser as VibeUser);
      } else {
        // The save landed; only the refresh didn't, so it isn't a failure.
        onStale?.();
        toast("Saved. Refresh to see the change.");
      }
      return true;
    },
    [],
  );

  /** editError renders two screens above the portfolio controls, so
   *  their failures toast as well; the banner stays. */
  const showPortfolioError = useCallback((message: string) => {
    setEditError(message);
    toast({ message, tone: "error" });
  }, []);

  /** Pick a PDF/image and APPEND it to the user's resume_docs array.
   *  Up to 3 docs total; older docs are kept untouched. Mirrors the
   *  avatar/banner upload flow but uses a plain file input (no crop
   *  step) since resumes are docs, not portraits. The pill only
   *  says "Uploading…" and editError renders two screens up, so
   *  failures toast as well; the banner stays. */
  const handleResumeUpload = useCallback(
    async (file: File) => {
      if (uploadingResume) return;
      const existing = user?.resumePortfolio ?? [];
      if (existing.length >= 3) {
        showPortfolioError(
          "You can add up to 3 documents. Remove one to add another.",
        );
        if (resumeInputRef.current) resumeInputRef.current.value = "";
        return;
      }
      setUploadingResume(true);
      setEditError(null);
      try {
        const form = new FormData();
        form.set("file", file);
        form.set("kind", "resume");
        const upload = await vibeRequest<{ url?: unknown }>(
          "/api/me/profile-upload",
          {
            method: "POST",
            credentials: "include",
            body: form,
            failure: "Couldn't upload your resume.",
          },
        );
        if (!upload.ok) {
          setEditError(upload.message);
          return;
        }
        const url = upload.data.url;
        if (typeof url !== "string") {
          showPortfolioError("Couldn't upload your resume. Try again.");
          return;
        }
        const isImage =
          (file.type && file.type.startsWith("image/")) ||
          /\.(png|jpe?g|gif|webp|svg)$/i.test(file.name);
        const next = [
          ...existing.map((r) => ({
            name: r.name ?? "Resume",
            type: r.type === "image" ? "image" : "pdf",
            url: r.url ?? "",
          })),
          {
            name:
              file.name.replace(/\.[^.]+$/, "").slice(0, 80) ||
              (isImage ? "Portfolio" : "Resume"),
            type: isImage ? "image" : "pdf",
            url,
          },
        ].filter((d) => d.url);
        // resume_url rides along as the first doc, as the desktop keeps
        // it (see handleResumeDocDelete for why it must never go stale).
        await savePortfolioPatch(
          { resume_docs: next, resume_url: next[0]?.url },
          { failure: "Couldn't save your resume.", quiet: false },
        );
      } finally {
        setUploadingResume(false);
        if (resumeInputRef.current) resumeInputRef.current.value = "";
      }
    },
    [
      uploadingResume,
      savePortfolioPatch,
      showPortfolioError,
      user?.resumePortfolio,
    ],
  );

  /** Upload a logo image (kind=logo) and patch it into a portfolio
   *  list at `index`. Used by both experience entries and working-on
   *  items — they share the same logo upload endpoint + shape, just
   *  different target lists. Returns once the patch round-trip
   *  completes so callers can clear an "uploading…" indicator. */
  const handlePortfolioLogoUpload = useCallback(
    async (
      target: "experience" | "currentOn",
      index: number,
      file: File,
    ): Promise<boolean> => {
      const form = new FormData();
      form.set("file", file);
      form.set("kind", "logo");
      // The slot only dims while it works and editError renders two
      // screens up, so failures toast as well; the banner stays.
      const upload = await vibeRequest<{ url?: unknown }>(
        "/api/me/profile-upload",
        {
          method: "POST",
          credentials: "include",
          body: form,
          failure: "Couldn't upload that logo.",
        },
      );
      if (!upload.ok) {
        setEditError(upload.message);
        return false;
      }
      const url = upload.data.url;
      if (typeof url !== "string") {
        showPortfolioError("Couldn't upload that logo. Try again.");
        return false;
      }
      const saveOpts = { failure: "Couldn't save that logo.", quiet: false };
      if (target === "experience") {
        const items = (user?.workExperience ?? []).map((w, i) =>
          i === index ? { ...w, logoUrl: url } : { ...w },
        );
        return await savePortfolioPatch({ work_experience: items }, saveOpts);
      }
      const items = (user?.currentlyOn ?? []).map((p, i) =>
        i === index ? { ...p, logoUrl: url } : { ...p },
      );
      return await savePortfolioPatch({ current_on: items }, saveOpts);
    },
    [
      user?.workExperience,
      user?.currentlyOn,
      savePortfolioPatch,
      showPortfolioError,
    ],
  );

  /** Remove the doc at `index` from resume_docs and save.
   *
   *  Sends the list only, never bars. The server moves each stored bar
   *  to its document's new position by docKey and drops the removed
   *  doc's bars, so the ones after it can't slide onto the wrong file
   *  (which served that file's original to everyone). Leaving the bars
   *  to the server also means this screen can't overwrite newer bars
   *  saved from another device.
   *
   *  resume_url goes with the list: the first remaining doc, or cleared
   *  with `remove: ["resume"]` when none is left. The profile falls back
   *  to resume_url whenever the list is empty, so a stale one brought a
   *  deleted file back as a live document with none of its bars (they
   *  went with it), served in full to everyone. Clearing it also lets
   *  the server delete that file.
   *
   *  savePortfolioPatch's re-bootstrap brings the stored bars back; if
   *  only that refresh failed, the same re-map runs on the bars here so
   *  the screen matches what the server stored. */
  const handleResumeDocDelete = useCallback(
    async (index: number) => {
      // The list the pane rendered, so `index` is the doc that was tapped.
      const existing = (user?.resumePortfolio ?? []).filter((r) => !!r?.url);
      if (index < 0 || index >= existing.length) return;
      const next = existing
        .filter((_, i) => i !== index)
        .map((r) => ({
          name: r.name ?? "Resume",
          type: r.type === "image" ? "image" : "pdf",
          url: r.url ?? "",
        }))
        .filter((d) => d.url);
      const first = next[0]?.url;
      await savePortfolioPatch(
        first
          ? { resume_docs: next, resume_url: first }
          : { resume_docs: next, remove: ["resume"] },
        {
          onStale: () =>
            setUser((prev) =>
              prev
                ? {
                    ...prev,
                    resumePortfolio: next,
                    resumeRedactions: remapBarsForDocs(
                      prev.resumeRedactions ?? [],
                      existing,
                      next,
                    ),
                  }
                : prev,
            ),
        },
      );
    },
    [savePortfolioPatch, user?.resumePortfolio],
  );

  /** Save one bar edit from the viewer. Edits queue up and run one at a
   *  time, and each re-reads the bars and list the server holds before
   *  applying its one change (barsAfterChange). The whole bars array is
   *  replaced on save, so building it from this screen's copy could erase
   *  bars saved on another device since it loaded, or let an earlier save
   *  land after a later one and drop a bar: either way part of a file
   *  would be shown that the student had blacked out. */
  const saveBarChange = useCallback(
    (docUrl: string, docIndex: number, change: BarChange) => {
      const failure = "Couldn't save your blackout bar. Try again.";
      const run = async () => {
        const rb = await fetch("/api/me/profile-bootstrap", {
          cache: "no-store",
          credentials: "include",
        }).catch(() => null);
        const jb = rb ? await rb.json().catch(() => ({})) : {};
        const fresh: VibeUser | null =
          rb?.ok && jb?.ok && jb.vibeUser ? (jb.vibeUser as VibeUser) : null;
        if (!fresh) {
          showPortfolioError(failure);
          return;
        }
        const docs = (fresh.resumePortfolio ?? []).filter((r) => !!r?.url);
        const bars = barsAfterChange(
          fresh.resumeRedactions ?? [],
          docs,
          docUrl,
          docIndex,
          change,
        );
        if (!bars) {
          setUser(fresh);
          showPortfolioError("That document was removed, so the bar wasn't saved.");
          return;
        }
        await savePortfolioPatch(
          { resume_redactions: bars },
          {
            failure,
            quiet: false,
            onStale: () =>
              setUser((prev) =>
                prev
                  ? {
                      ...prev,
                      resumePortfolio: fresh.resumePortfolio,
                      resumeRedactions: bars,
                    }
                  : prev,
              ),
          },
        );
      };
      setBarSavesPending((n) => n + 1);
      barSaveChainRef.current = barSaveChainRef.current
        .then(run)
        .catch(() => showPortfolioError(failure))
        .finally(() => setBarSavesPending((n) => n - 1));
    },
    [savePortfolioPatch, showPortfolioError],
  );

  const cancelEdit = () => {
    setEditMode(false);
    setDraft(null);
    setEditError(null);
  };
  const commitEdit = async () => {
    if (savingEdit) return;
    const snapshot = draft;
    if (!snapshot) {
      // Nothing was changed — just exit edit mode without firing a POST.
      setEditMode(false);
      setEditError(null);
      return;
    }
    // Only a DIFFERENT campus picked in this edit session goes out. Never ""
    // and never the current id: re-sending an unconfirmed campus confirms it
    // and starts the 45-day lock (profile-campus-write.ts:14-18).
    const sentCampusId =
      snapshot.campus && snapshot.campus !== (ownCampus.campusId ?? "") ? snapshot.campus : null;
    if (sentCampusId) {
      // Any campus save starts the 45-day rule, so ask first with Settings'
      // prompt ("Switch to Bloomington?" / "Make Indianapolis your campus?"
      // over "You can't change your campus again for 45 days."):
      // `campusPickStep` on the SAVED view. Cancel puts the picker back on
      // the saved campus and saves nothing; edit mode stays open.
      const step = campusPickStep(
        settingsCampusCardView({
          vibeAccess: OWNER_HAS_VIBE_ACCESS,
          schoolSystem: ownCampus.schoolSystem,
          campusId: ownCampus.campusId,
          campusConfirmed: ownCampus.campusConfirmed,
          campusChangeAvailableAt: ownCampus.campusChangeAvailableAt,
          onboarded: true,
        }),
        true,
        sentCampusId,
      );
      if (
        step.kind === "stage" &&
        typeof window !== "undefined" &&
        !window.confirm(`${step.title}\n${step.body}`)
      ) {
        setDraft((prev) => (prev ? { ...prev, campus: ownCampus.campusId ?? "" } : prev));
        return;
      }
    }
    // Only what the student changed in this edit session goes out. The draft
    // starts from the profile loaded when the page opened, which can be
    // hours old: re-sending an untouched bio or tag list from it would
    // overwrite a newer edit made on the desktop since. tagline and
    // location also show a fallback when blank (the bio's first line, the
    // campus), and re-sending it would store it as if the student had
    // typed it.
    const shown = user ? seedDraftFromUser(user) : null;
    const body: Record<string, unknown> = {};
    const changed = (next: string, before: string | undefined) =>
      !shown || next.trim() !== (before ?? "").trim();
    if (changed(snapshot.name, shown?.name)) body.name = snapshot.name.trim();
    if (changed(snapshot.bio, shown?.bio)) body.bio = snapshot.bio.trim();
    if (changed(snapshot.tagline, shown?.tagline)) body.tagline = snapshot.tagline.trim();
    if (changed(snapshot.location, shown?.location)) {
      body.location_text = snapshot.location.trim();
    }
    // Major and year go together: the server rebuilds the headline from
    // both whenever either one arrives.
    const sentMajorYear =
      changed(snapshot.major, shown?.major) || !shown || snapshot.year !== shown.year;
    if (sentMajorYear) {
      body.major = snapshot.major.trim();
      body.year = snapshot.year;
    }
    // `interests` is the server-side name for vibe tags. We strip empties +
    // dedupe here so the column stays clean.
    const cleanTags = (tags: string[]) =>
      Array.from(new Set(tags.map((s) => s.trim()).filter((s) => s.length > 0)));
    const interests = cleanTags(snapshot.vibeTagsList);
    if (!shown || JSON.stringify(interests) !== JSON.stringify(cleanTags(shown.vibeTagsList))) {
      body.interests = interests;
    }
    if (sentCampusId) body.campus_id = sentCampusId;
    // "Here for" goes out only when it changed in this edit session, so a
    // save never rewrites the onboarding answer untouched. Both lists are in
    // canonical order, so joining them compares them.
    if (shown && snapshot.lookingFor.join(",") !== shown.lookingFor.join(",")) {
      body.looking_for = snapshot.lookingFor;
    }
    if (Object.keys(body).length === 0) {
      // Edited and put back: nothing to send (profile-sync refuses an empty
      // save), so it closes like an untouched edit.
      setEditMode(false);
      setDraft(null);
      setEditError(null);
      return;
    }
    setSavingEdit(true);
    setEditError(null);
    try {
      const r = await fetch("/api/me/profile-sync", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j?.ok) {
        throw new Error(
          (j && j.error) ? String(j.error) : `HTTP ${r.status}`,
        );
      }
      // Re-bootstrap so all derived fields (headline, tagline fallback,
      // etc.) come back fresh. Re-use the existing fetch endpoint that
      // initial-mount uses.
      let freshCampus: OwnCampus | null = null;
      const rb = await fetch("/api/me/profile-bootstrap", {
        cache: "no-store",
        credentials: "include",
      });
      const jb = await rb.json().catch(() => ({}));
      if (rb.ok && jb?.ok && jb.vibeUser) {
        const fresh = jb.vibeUser as VibeUser;
        setUser(fresh);
        freshCampus = readOwnCampus(jb);
        setOwnCampus(freshCampus);
        // Confirm major + year actually landed in the DB — same
        // silent-failure guard as the avatar upload. If the round-trip
        // returns something other than what we just sent, surface a
        // visible error instead of pretending all is well. Only when they
        // were sent: an untouched major may have changed on the desktop.
        const sentMajor = snapshot.major.trim();
        const gotMajor = (fresh.major ?? "").toString().trim();
        if (sentMajorYear && sentMajor !== gotMajor) {
          throw new Error(
            `Major didn't save (sent "${sentMajor || "(blank)"}", got "${gotMajor || "(blank)"}").`,
          );
        }
        const gotYear = typeof fresh.year === "number" ? fresh.year : null;
        if (sentMajorYear && snapshot.year !== gotYear) {
          throw new Error(
            `Year didn't save (sent ${snapshot.year ?? "(blank)"}, got ${gotYear ?? "(blank)"}).`,
          );
        }
      }
      // profile-sync saves the other fields and reports a refused campus
      // beside them as `campusError` (200). Its `error` is already the
      // student's line ("That campus isn't part of your university.", "You
      // can change your campus again on October 15."). Edit mode stays open
      // and the picker goes back to the saved campus.
      const campusError =
        typeof j?.campusError?.error === "string" ? (j.campusError.error as string) : null;
      if (campusError) {
        setDraft((prev) =>
          prev ? { ...prev, campus: (freshCampus ?? ownCampus).campusId ?? "" } : prev,
        );
        setEditError(campusError);
        return;
      }
      if (sentCampusId && freshCampus && freshCampus.campusId !== sentCampusId) {
        throw new Error("Couldn't save your campus. Try again.");
      }
      setEditMode(false);
      setDraft(null);
    } catch (e) {
      setEditError(
        e instanceof Error ? e.message : "Could not save",
      );
    } finally {
      setSavingEdit(false);
    }
  };

  if (error) {
    // The first load failed. LoadFailed says why and carries the fix:
    // Sign in / Review Terms when that's it, otherwise Retry, which
    // re-runs the bootstrap behind the skeleton.
    return (
      <div
        style={{
          minHeight: "100dvh",
          background: "var(--cream)",
          padding: "calc(env(safe-area-inset-top, 0px) + 48px) 16px 24px",
        }}
      >
        <LoadFailed
          failure={error}
          onRetry={() => {
            setError(null);
            setBootstrapTry((n) => n + 1);
          }}
        />
      </div>
    );
  }
  if (!user) {
    return <ProfileMobileSkeleton />;
  }
  if (user._blockedByTarget || user._viewerHasBlocked) {
    return <BlockedByTargetView user={user} />;
  }

  const name = pick(user.name) ?? "You";
  const handle = pick(user.handle);
  // Display name for the ⋯ menu's copy ("Block Jordan Lee?"). `name`
  // falls back to "You", which only reads right on your own profile.
  const safetyName = pick(user.name) ?? (handle ? `@${handle}` : "this person");
  const tagline = pick(user.tagline);
  const headline = pick(user.headline);
  const avatar = pick(user.avatarPhoto);
  const banner = pick(user.coverPhoto);
  // coverGradient is a cover-theme KEY — resolved to CSS from a fixed table
  // so a stored value is never painted as-is. This screen renders visited
  // profiles too, not just your own.
  const gradient = resolveCoverThemeCss(user.coverGradient) ?? DEFAULT_BANNER_GRADIENT;
  const location = pick(user.location);
  const bio = pick(user.bio);
  // The green ring: from school_verified alone (the bootstrap sends
  // studentVerification only then), never from open_access.
  const verified = vibeUserHasSchoolCheck(user);
  // Widget order + hidden set. Sanitized here as well as on the server, so
  // an old cached bootstrap without the key still renders the default.
  const layout = sanitizeProfileLayout(user.profileLayout);
  const bioHidden = layout.hidden.includes("bio");
  // Owner only in practice: a visitor's `hidden` is always [] (the server
  // blanks it, and sends no clubs for a hidden Clubs widget).
  const clubsHidden = layout.hidden.includes("clubs");
  // A hidden Skills widget must look never-filled everywhere — the header
  // tag row included — so it matches the desktop, which drops them fully.
  const skills = layout.hidden.includes("skills")
    ? []
    : (user.skills ?? []).filter(Boolean).slice(0, 6);
  // The Skills sub-section shows them all; the tag row above keeps its cap.
  // (Its own hiding is handled by portfolioWidgetOrder, not here.)
  const allSkills = (user.skills ?? []).filter(Boolean);
  const lookingFor = lookingForForDisplay(user.lookingFor);
  const tagsFromVibeTags = (user.vibeTags ?? [])
    .map((t) => t?.label)
    .filter((s): s is string => !!s)
    .slice(0, 6);
  // When the user has manually re-ordered their work experience via
  // the editor (work_order_manual = true), preserve that order exactly.
  // Otherwise auto-sort by parsed end date descending so the most
  // recent / current role floats to the top.
  const workExperience = user._workOrderManual
    ? (user.workExperience ?? []).slice()
    : sortWorkExperienceByRecency(user.workExperience ?? []);
  const counts = user.counts ?? {};
  const followers = String(counts.followers ?? "0");
  const connections = String(counts.connections ?? "0");
  // Viewer-relative, so it belongs beside the Follow button rather than in
  // the stats row (those are the visited user's own numbers). The bootstrap
  // sends it as a string; a missing or unparseable value means "unknown", and
  // an unknown count hides the pill rather than painting "0 you both follow".
  const mutualRaw = Number(counts.mutual ?? 0);
  const mutualCount = Number.isFinite(mutualRaw) ? mutualRaw : 0;
  // The sheet recounts the same set from the same server function, so once it
  // has answered its number wins — including after an unfollow performed inside
  // it, which really does remove that person from "people you both follow".
  const mutualShown =
    mutualLive && mutualLive.handle === targetHandle
      ? mutualLive.count
      : mutualCount;
  const resumePortfolio = (user.resumePortfolio ?? []).filter(
    (r) => !!r?.url,
  );
  const currentProjects = (user.currentlyOn ?? []).filter(
    (p) => !!p?.text,
  );
  // Visitors never receive bar geometry: the bootstrap sends them [] and
  // the resume proxy serves a derivative with the bars burned in. The
  // isVisitor guard is belt-and-braces so a stray payload can't put
  // overlays (or the coordinates behind them) on a visitor's screen.
  const resumeRedactions: DocBar[] = isVisitor
    ? []
    : (user.resumeRedactions ?? []);

  const feedPosts = posts ?? [];

  // Edit mode's campus and major pickers. Plain calls, not hooks; the JSX
  // reads them only inside `editMode && effectiveDraft`. `campusId` is the
  // draft pick, so the sub-line follows what the student just chose.
  // Whoever may use Vibe picks a campus, with or without the school email
  // check (OWNER_HAS_VIBE_ACCESS).
  // `onboarded: true`: this editor is past onboarding, so the 45-day rule
  // applies. A backfilled campus waiting on "Confirm your campus" ("confirm"
  // mode) edits like a set one; the confirm tap lives in Settings and on the
  // /campus banner.
  const campusView =
    !isVisitor && effectiveDraft
      ? settingsCampusCardView({
          vibeAccess: OWNER_HAS_VIBE_ACCESS,
          schoolSystem: ownCampus.schoolSystem,
          campusId: effectiveDraft.campus || null,
          campusConfirmed: ownCampus.campusConfirmed,
          campusChangeAvailableAt: ownCampus.campusChangeAvailableAt,
          onboarded: true,
        })
      : null;
  // The curated majors for the picked campus, or null (no university, or a
  // campus without a list, e.g. Fort Wayne or Columbus): a free-text box.
  const majors = effectiveDraft
    ? majorsForCampus(effectiveDraft.campus || null, ownCampus.schoolSystem)
    : null;

  // Unsaved work BuildRefresh cannot see for itself (a tapped chip is a
  // button, not a form control): something changed in edit mode (`draft`
  // stays null until the first change), or a save or an upload on its way.
  // While true, a newer build does not reload this page
  // (src/lib/build/page-snapshot.ts). Edit mode with nothing changed is not
  // held: the reload only closes it.
  const holdsReload =
    (editMode && draft !== null) ||
    savingEdit ||
    uploadingKind !== null ||
    barSavesPending > 0 ||
    myClubs.busy;

  return (
    <div
      style={{ minHeight: "100dvh", background: "var(--cream)", color: "var(--charcoal)" }}
      data-holds-reload={holdsReload || undefined}
    >
      {/* Cover — full bleed, sits under the status bar (env() pads it).
          Tappable in edit mode to upload a new banner image. */}
      <div
        id="otto-mobile-tour-cover"
        style={{
          position: "relative",
          height: "calc(200px + env(safe-area-inset-top, 0px))",
          paddingTop: "env(safe-area-inset-top, 0px)",
          background: banner ? `url(${banner}) center/cover` : gradient,
        }}
      >
        {editMode && !isVisitor ? (
          <>
            <button
              type="button"
              onClick={() => bannerInputRef.current?.click()}
              disabled={uploadingKind !== null}
              aria-label="Change cover photo"
              style={{
                position: "absolute",
                bottom: 12,
                right: 14,
                padding: "8px 14px",
                borderRadius: 999,
                background: "rgba(0,0,0,0.55)",
                border: "1px solid rgba(255,255,255,0.22)",
                color: "#fff",
                fontFamily: "DM Sans, sans-serif",
                fontSize: 12,
                fontWeight: 700,
                cursor: uploadingKind ? "default" : "pointer",
                backdropFilter: "blur(10px)",
                WebkitBackdropFilter: "blur(10px)",
              }}
            >
              {uploadingKind === "banner" ? "Uploading…" : "Change cover"}
            </button>
            <div
              aria-hidden
              style={{
                position: "absolute",
                bottom: 50,
                right: 14,
                padding: "4px 10px",
                borderRadius: 999,
                background: "rgba(0,0,0,0.42)",
                color: "rgba(255,255,255,0.92)",
                fontFamily: "DM Sans, sans-serif",
                fontSize: 10.5,
                fontWeight: 600,
                letterSpacing: "0.01em",
                backdropFilter: "blur(8px)",
                WebkitBackdropFilter: "blur(8px)",
                whiteSpace: "nowrap",
              }}
            >
              Tip — use a 1600 × 533 (or larger) photo
            </div>
            <input
              ref={bannerInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              style={{ display: "none" }}
              // Reset value on EVERY click so iOS Safari re-fires
              // onChange even when the user re-picks the same file
              // OR opens the picker a second time after a successful
              // upload. Without this, the second upload silently
              // no-ops because the input still holds the previous
              // file reference.
              onClick={(e) => {
                (e.currentTarget as HTMLInputElement).value = "";
              }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) setPendingCrop({ file: f, kind: "banner" });
              }}
            />
          </>
        ) : null}
        {/* Floating top-right actions — search is present for everyone
            (visitor + owner); owners ALSO get the pencil + settings.
            Search opens the unified CampusSearchOverlay so you can look
            up other people, group chats, orgs, and events from the
            profile surface without bouncing to /campus. */}
        <div
          id="otto-mobile-tour-actions"
          style={{
            position: "absolute",
            top: "calc(env(safe-area-inset-top, 0px) + 14px)",
            right: 14,
            display: "flex",
            gap: 8,
          }}
        >
          {isVisitor || !editMode ? (
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              aria-label="Search"
              style={floatingActionStyle}
            >
              <svg width="17" height="17" viewBox="0 0 17 17" fill="none" aria-hidden>
                <circle cx="7.2" cy="7.2" r="5" stroke="currentColor" strokeWidth="1.6" />
                <path
                  d="M11 11l4 4"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          ) : null}
          {/* Report / Mute / Block. Never on your own profile, and only
              when the payload carries the target's id, which every one
              of those calls is keyed by. */}
          {isVisitor && user.id && user._viewerFollowState !== "self" ? (
            <button
              type="button"
              onClick={() => setSafetyOpen(true)}
              aria-label={`More options for ${safetyName}`}
              style={floatingActionStyle}
            >
              <svg width="18" height="18" viewBox="0 0 20 20" fill="currentColor" aria-hidden>
                <circle cx="4.5" cy="10" r="1.8" />
                <circle cx="10" cy="10" r="1.8" />
                <circle cx="15.5" cy="10" r="1.8" />
              </svg>
            </button>
          ) : null}
          {isVisitor ? null : editMode ? (
            <>
              {/* Widget order + hidden set live in their own sheet with
                  their own Save (savePortfolioPatch, like the Portfolio
                  editors), not in the identity draft: Cancel up here
                  never has to undo a layout change and vice versa. */}
              <button
                type="button"
                onClick={() => setArrangeOpen(true)}
                disabled={savingEdit}
                style={floatingActionTextStyle}
                aria-label="Layout: arrange your profile"
              >
                Layout
              </button>
              <button
                type="button"
                onClick={cancelEdit}
                disabled={savingEdit}
                style={floatingActionTextStyle}
                aria-label="Cancel"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={commitEdit}
                disabled={savingEdit}
                className="vibe-press"
                style={floatingActionSaveStyle}
                aria-label="Save profile"
              >
                {savingEdit ? "Saving…" : "Save"}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={enterEdit}
                aria-label="Edit profile"
                className="vibe-press"
                style={floatingActionStyle}
              >
                <svg width="17" height="17" viewBox="0 0 17 17" fill="none" aria-hidden>
                  <path
                    d="M11.6 1.9l3.5 3.5-9.2 9.2H2.4v-3.5l9.2-9.2z"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinejoin="round"
                    fill="none"
                  />
                  <path
                    d="M10.2 3.3l3.5 3.5"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                  />
                </svg>
              </button>
              <Link href="/settings" aria-label="Settings" style={floatingActionStyle}>
                <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden>
                  <circle cx="9" cy="9" r="2.4" stroke="currentColor" strokeWidth="1.5" />
                  <path
                    d="M9 1.5v2.2M9 14.3v2.2M16.5 9h-2.2M3.7 9H1.5M14.3 3.7l-1.55 1.55M5.25 12.75L3.7 14.3M14.3 14.3l-1.55-1.55M5.25 5.25L3.7 3.7"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinecap="round"
                  />
                </svg>
              </Link>
            </>
          )}
        </div>
      </div>

      {/* Identity block — overlaps the cover */}
      <div id="otto-mobile-tour-identity" style={{ padding: "0 16px", marginTop: -44 }}>
        {/* Avatar alone on its own row so the stats can breathe below it
            instead of sitting flush against the cover. position+z-index
            lifts it above the cover's bottom-fade overlay (positioned
            descendants outrank normal-flow siblings in paint order). */}
        <div style={{ position: "relative", zIndex: 1, marginBottom: 14, width: 88 }}>
          <div
            style={{
              width: 88,
              height: 88,
              borderRadius: 22,
              background: avatar
                ? `url(${avatar}) center/cover`
                : "#FFD3C2",
              border: "3px solid var(--cream)",
              boxShadow: "0 8px 24px rgba(0,0,0,0.12)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontFamily: "Fraunces, serif",
              fontSize: 32,
              fontWeight: 800,
              color: "#1C1C1E",
              position: "relative",
            }}
          >
            {!avatar ? initialsOf(name) : null}
            {editMode && !isVisitor ? (
              <>
                <button
                  type="button"
                  onClick={() => avatarInputRef.current?.click()}
                  disabled={uploadingKind !== null}
                  aria-label="Change profile photo"
                  style={{
                    position: "absolute",
                    bottom: -4,
                    right: -4,
                    width: 30,
                    height: 30,
                    borderRadius: "50%",
                    background: "#FF5C35",
                    border: "2.5px solid var(--cream)",
                    color: ON_CORAL,
                    fontSize: 14,
                    lineHeight: 1,
                    cursor: uploadingKind ? "default" : "pointer",
                    boxShadow: "0 4px 12px rgba(255,92,53,0.32)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    padding: 0,
                  }}
                >
                  {uploadingKind === "avatar" ? "…" : (
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                      <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
                      <circle cx="12" cy="13" r="4" />
                    </svg>
                  )}
                </button>
                <input
                  ref={avatarInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  style={{ display: "none" }}
                  // See banner input above — same iOS reset quirk.
                  onClick={(e) => {
                    (e.currentTarget as HTMLInputElement).value = "";
                  }}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) setPendingCrop({ file: f, kind: "avatar" });
                  }}
                />
              </>
            ) : null}
          </div>
        </div>

        {/* Stats row — own line below the avatar so it's no longer kissing
            the bottom edge of the banner. Centered and capped so the two
            counts have visual weight without spreading edge-to-edge. */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-around",
            gap: 12,
            maxWidth: 260,
            marginBottom: 16,
          }}
        >
          <StatTile num={followers} label="Followers" />
          <StatTile num={connections} label="Connections" prominent />
        </div>

        {/* Name + verified — input when editing, h1 otherwise. */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            flexWrap: "wrap",
            marginBottom: 2,
          }}
        >
          {editMode && effectiveDraft ? (
            <input
              // Deliberately larger than the phone 16px input rule.
              data-keep-font
              value={effectiveDraft.name}
              onChange={(e) => updateDraft({ name: e.target.value.slice(0, 120) })}
              placeholder="Your name"
              style={{
                fontFamily: "Fraunces, serif",
                fontSize: 26,
                fontWeight: 900,
                letterSpacing: "-0.6px",
                lineHeight: 1.1,
                background: "transparent",
                border: "none",
                borderBottom: "1.5px solid rgba(255,92,53,0.45)",
                padding: "2px 0",
                width: "100%",
                outline: "none",
                color: "var(--charcoal)",
              }}
            />
          ) : (
            <h1
              style={{
                fontFamily: "Fraunces, serif",
                fontSize: 26,
                fontWeight: 900,
                letterSpacing: "-0.6px",
                lineHeight: 1.1,
                margin: 0,
              }}
            >
              {/* Wave 2, C6: on my own profile, when I run a club, my name
                  opens "Switch to." (the same sheet as holding the Profile
                  tab). Same look; the 8px padding makes it a 44px target
                  without moving the line. Nobody else sees a change. */}
              {!isVisitor && !editMode && runsAClub ? (
                <button
                  type="button"
                  onClick={() => setSwitcherOpen(true)}
                  aria-haspopup="dialog"
                  // The name stays the heading's words; the label says what
                  // the tap does after it (review F8).
                  aria-label={`${name}: switch to one of your clubs`}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    padding: "8px 0",
                    margin: "-8px 0",
                    border: "none",
                    background: "none",
                    font: "inherit",
                    letterSpacing: "inherit",
                    color: "inherit",
                    textAlign: "left",
                    cursor: "pointer",
                    WebkitTapHighlightColor: "transparent",
                  }}
                >
                  {name}
                  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true" style={{ flexShrink: 0, color: "var(--ink-muted)" }}>
                    <path d="M3 5.25L7 9.25l4-4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
              ) : (
                name
              )}
            </h1>
          )}
          {/* Its own spot after the name, never inside it. */}
          <SchoolCheck confirmed={verified} variant="label" />
          {!isVisitor ? (
            <ClubSwitcherSheet
              open={switcherOpen}
              onClose={() => setSwitcherOpen(false)}
              me={pick(user.name) ? { name, avatarUrl: avatar } : null}
            />
          ) : null}
        </div>

        {/* Handle — read-only on mobile for v1 (handle changes have a
            cooldown + uniqueness check; not worth duplicating the
            desktop UI here yet). */}
        {handle ? (
          <div
            style={{
              fontSize: 14,
              fontWeight: 600,
              color: "var(--ink-muted)",
              marginBottom: 10,
            }}
          >
            @{handle}
          </div>
        ) : null}

        {/* Your own profile without the school email check: one quiet,
            optional row to Settings, with Not now. Never for a visitor. */}
        {!isVisitor && !editMode ? <SchoolCheckRow show={showCheckRow} /> : null}

        {/* Club flair: up to 3 chips, titled clubs first, no dates
            ("President · SAE"). What a visitor sees, on your own profile
            too: hidden clubs and hidden titles stay off, and so do all of
            them while the Clubs widget is hidden. The eye is read first:
            on my own /profile/<handle> the phone is in visitor mode, yet
            the bootstrap answers me as the owner, clubs and `hidden` and
            all (a real visitor's `hidden` is always [], so for them this
            changes nothing). */}
        <ClubFlairChips clubs={clubsHidden ? [] : isVisitor ? (visitorClubs ?? []) : myClubs.shown} />

        {/* Tagline */}
        {editMode && effectiveDraft ? (
          <input
            value={effectiveDraft.tagline}
            onChange={(e) => updateDraft({ tagline: e.target.value.slice(0, 500) })}
            placeholder="A short tagline — what's the headline on you?"
            style={{
              fontFamily: "Fraunces, serif",
              fontStyle: "italic",
              fontSize: 16,
              color: "var(--ink-2)",
              lineHeight: 1.45,
              background: "transparent",
              border: "none",
              borderBottom: "1.5px solid rgba(255,92,53,0.35)",
              padding: "4px 0",
              width: "100%",
              outline: "none",
              marginBottom: 12,
              display: "block",
            }}
          />
        ) : tagline ? (
          <p
            style={{
              fontFamily: "Fraunces, serif",
              fontStyle: "italic",
              fontSize: 16,
              color: "var(--ink-2)",
              lineHeight: 1.45,
              margin: "0 0 12px",
            }}
          >
            “{tagline}”
          </p>
        ) : null}

        {/* Meta chips — in display mode, headline (derived from major +
            year + department) and location render as compact chips.
            In edit mode, expose location + major + year as direct
            inputs so users can change them without leaving mobile. */}
        {editMode && effectiveDraft ? (
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 8,
              marginBottom: 14,
            }}
          >
            <input
              value={effectiveDraft.location}
              onChange={(e) => updateDraft({ location: e.target.value.slice(0, 300) })}
              placeholder="Where you're based"
              style={{
                fontFamily: "DM Sans, sans-serif",
                fontSize: 13,
                color: "var(--charcoal)",
                background: "var(--paper-70)",
                border: "1px solid rgba(var(--scrim-rgb),0.10)",
                borderRadius: 999,
                padding: "8px 14px",
                width: "100%",
                outline: "none",
              }}
            />
            <div style={{ display: "flex", gap: 8 }}>
              {majors === null ? (
                // No curated list for this campus (or no university yet):
                // free text, capped where profile-sync trims (200).
                <input
                  value={effectiveDraft.major}
                  onChange={(e) => updateDraft({ major: e.target.value.slice(0, 200) })}
                  placeholder="Your major"
                  maxLength={200}
                  style={{
                    flex: 1,
                    fontFamily: "DM Sans, sans-serif",
                    fontSize: 13,
                    color: "var(--charcoal)",
                    background: "var(--paper-70)",
                    border: "1px solid rgba(var(--scrim-rgb),0.10)",
                    borderRadius: 999,
                    padding: "8px 14px",
                    outline: "none",
                    minWidth: 0,
                  }}
                />
              ) : (
                <select
                  value={effectiveDraft.major}
                  onChange={(e) => updateDraft({ major: e.target.value })}
                  style={{
                    flex: 1,
                    fontFamily: "DM Sans, sans-serif",
                    fontSize: 13,
                    color: "var(--charcoal)",
                    background: "var(--paper-70)",
                    border: "1px solid rgba(var(--scrim-rgb),0.10)",
                    borderRadius: 999,
                    padding: "8px 14px",
                    outline: "none",
                    appearance: "none",
                    WebkitAppearance: "none",
                    // The major dropdown can hold longer labels than the
                    // year picker — let it ellipsize gracefully when the
                    // chosen major (e.g. Visual Communication Design)
                    // would otherwise wrap into the year cell.
                    textOverflow: "ellipsis",
                    minWidth: 0,
                  }}
                >
                  <option value="">Major</option>
                  {/* If the user's saved major doesn't match any
                      onboarding option (legacy free-text from the old
                      inline editor, or a major we don't list yet),
                      surface it at the top so the select doesn't appear
                      to reset to blank. */}
                  {effectiveDraft.major &&
                  !majors.majors.includes(effectiveDraft.major) ? (
                    <option value={effectiveDraft.major}>
                      {effectiveDraft.major}
                    </option>
                  ) : null}
                  {majors.groups.length > 0
                    ? majors.groups.map((group) => (
                        <optgroup
                          key={group.school.id}
                          label={group.school.shortLabel}
                        >
                          {group.majors.map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                        </optgroup>
                      ))
                    : majors.majors.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                </select>
              )}
              <select
                value={effectiveDraft.year ?? ""}
                onChange={(e) => {
                  const v = e.target.value;
                  updateDraft({ year: v === "" ? null : Number(v) });
                }}
                style={{
                  fontFamily: "DM Sans, sans-serif",
                  fontSize: 13,
                  color: "var(--charcoal)",
                  background: "var(--paper-70)",
                  border: "1px solid rgba(var(--scrim-rgb),0.10)",
                  borderRadius: 999,
                  padding: "8px 14px",
                  outline: "none",
                  appearance: "none",
                  WebkitAppearance: "none",
                  paddingRight: 28,
                }}
              >
                <option value="">Year</option>
                <option value="1">Year 1</option>
                <option value="2">Year 2</option>
                <option value="3">Year 3</option>
                <option value="4">Year 4</option>
                <option value="5">Year 5</option>
                <option value="6">Grad</option>
              </select>
            </div>
            {/* Campus, chosen within the university on your account. Same
                rules and copy as Settings (settings-campus-card.ts). */}
            {!campusView ? null : campusView.unavailable ? (
              <p
                style={{
                  fontFamily: "DM Sans, sans-serif",
                  fontSize: 12,
                  lineHeight: 1.4,
                  color: "var(--ink-2)",
                  margin: "-2px 4px 0",
                }}
              >
                {campusView.unavailable.text}
                {campusView.unavailable.link ? (
                  <>
                    {" "}
                    <Link
                      href={campusView.unavailable.link.href}
                      style={{ color: "var(--tag-ink)", fontWeight: 700, textDecoration: "none" }}
                    >
                      {campusView.unavailable.link.label}
                    </Link>
                  </>
                ) : null}
              </p>
            ) : (
              <select
                value={effectiveDraft.campus}
                onChange={(e) => updateDraft({ campus: e.target.value })}
                disabled={savingEdit || campusView.locked}
                aria-label="Campus"
                style={{
                  fontFamily: "DM Sans, sans-serif",
                  fontSize: 13,
                  color: "var(--charcoal)",
                  background: "var(--paper-70)",
                  border: "1px solid rgba(var(--scrim-rgb),0.10)",
                  borderRadius: 999,
                  padding: "8px 14px",
                  width: "100%",
                  outline: "none",
                  appearance: "none",
                  WebkitAppearance: "none",
                  textOverflow: "ellipsis",
                  minWidth: 0,
                  opacity: savingEdit || campusView.locked ? 0.6 : 1,
                }}
              >
                {effectiveDraft.campus === "" ? (
                  <option value="" disabled>
                    Pick your campus
                  </option>
                ) : null}
                {campusView.options.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
            )}
            {campusView && campusView.mode !== "unavailable" && campusView.sub ? (
              <p style={campusHintStyle}>{campusView.sub}</p>
            ) : null}
            {campusView && campusView.mode !== "unavailable" && campusView.locked && campusView.note ? (
              <p style={{ ...campusHintStyle, color: "var(--error-ink)" }}>{campusView.note}</p>
            ) : null}
            <p style={campusHintStyle}>
              {"Your campus community: its clubs, events and map. Indianapolis is one community for IU and Purdue students."}
            </p>
          </div>
        ) : (location || headline) ? (
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 8,
              marginBottom: 14,
            }}
          >
            {headline ? <MetaChip label={headline} icon="book" /> : null}
            {location ? <MetaChip label={location} icon="pin" /> : null}
          </div>
        ) : null}

        {/* "Here for" — the onboarding answer to "What are you here for?".
            Owner only (ruling H6): the visitor bootstrap blanks it, and this
            row is never drawn on someone else's profile. */}
        {!isVisitor ? (
          <HereForRow
            value={editMode && effectiveDraft ? effectiveDraft.lookingFor : lookingFor}
            editing={editMode && !!effectiveDraft}
            disabled={savingEdit}
            onChange={(next) => updateDraft({ lookingFor: next })}
          />
        ) : null}

        {/* Vibe tags — editable chip list when editMode is on. */}
        {editMode && effectiveDraft ? (
          <EditableVibeTags
            tags={effectiveDraft.vibeTagsList}
            onChange={(next) => updateDraft({ vibeTagsList: next })}
          />
        ) : [...tagsFromVibeTags, ...skills].length > 0 ? (
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 6,
              marginBottom: 18,
            }}
          >
            {[...tagsFromVibeTags, ...skills].slice(0, 8).map((tag) => (
              <span key={tag} style={vibeTagStyle}>
                {tag}
              </span>
            ))}
          </div>
        ) : null}

        {editError ? (
          <div
            style={{
              fontFamily: "DM Sans, sans-serif",
              fontSize: 12,
              color: "var(--error-ink)",
              background: "rgba(192,57,43,0.08)",
              border: "1px solid rgba(192,57,43,0.18)",
              borderRadius: 10,
              padding: "8px 12px",
              marginBottom: 14,
            }}
          >
            {editError}
          </div>
        ) : null}

        {/* Owner: edit affordance lives in the cover top-right.
            Visitor: the Follow button goes here, full-width and
            prominent (the primary call-to-action on someone else's
            profile). */}
        {isVisitor ? (
          <>
            {/* "N you both follow" — the phone twin of profile.html's
                .profile-mutual-pill. Hidden at 0 (a "0 you both follow" pill
                is what S55 removed, and it is what a failed count would
                otherwise paint) and absent on your own profile, where the
                owner bootstrap always sends "0". Tapping opens the list of
                exactly the people this number counts. */}
            {mutualShown > 0 && targetHandle ? (
              <button
                type="button"
                onClick={() => setMutualsOpen(true)}
                style={mutualPillStyle}
              >
                <span style={{ fontWeight: 800, color: "var(--charcoal)" }}>
                  {mutualShown}
                </span>{" "}
                you both follow
              </button>
            ) : null}
            <FollowButton
              state={followState}
              busy={followBusy}
              onTap={toggleFollow}
              handle={targetHandle}
            />
          </>
        ) : null}
      </div>

      {/* Bio — stays in the header area, above the tab strip, whatever
          `bioSide` says (that is a desktop column choice; there is no side
          at 375px). Hidden by the layout → not painted outside edit mode;
          the textarea stays so the words can still be edited.
          Textarea in edit mode (4000-char cap matches server). */}
      {editMode && effectiveDraft ? (
        <Section title={bioHidden ? "Bio · hidden" : "Bio"}>
          <textarea
            value={effectiveDraft.bio}
            onChange={(e) => updateDraft({ bio: e.target.value.slice(0, 4000) })}
            placeholder="What do you want people to know about you?"
            rows={4}
            style={{
              width: "100%",
              fontFamily: "DM Sans, sans-serif",
              fontSize: 14,
              lineHeight: 1.6,
              color: "var(--charcoal)",
              background: "var(--paper-70)",
              border: "1px solid rgba(var(--scrim-rgb),0.10)",
              borderRadius: 12,
              padding: "10px 12px",
              outline: "none",
              resize: "vertical",
            }}
          />
        </Section>
      ) : bio && !bioHidden ? (
        <Section title="Bio">
          <p style={{ fontSize: 14, lineHeight: 1.6, color: "var(--ink-bio)", margin: 0 }}>
            {bio}
          </p>
        </Section>
      ) : null}

      {/* Tab strip — Instagram-style. Posts + Portfolio (experience +
          portfolio + resume PDF). */}
      <ProfileTabs active={tab} onChange={setTab} />

      <div
        ref={tabScrollRef}
        onScroll={(e) => {
          if (isProgrammaticScrollRef.current) return;
          const el = e.currentTarget;
          const w = el.clientWidth;
          if (w === 0) return;
          const idx = Math.round(el.scrollLeft / w);
          const next = TAB_ORDER[idx];
          if (next && next !== tab) setTab(next);
        }}
        style={{
          display: "flex",
          // Each pane keeps its own height; the effect above sizes the row
          // to the open one, and overflowY clips the other.
          alignItems: "flex-start",
          overflowX: "auto",
          overflowY: "hidden",
          scrollSnapType: "x mandatory",
          scrollbarWidth: "none",
          msOverflowStyle: "none",
          WebkitOverflowScrolling: "touch",
          width: "100%",
        }}
        className="vibe-no-scrollbar"
      >
        <div
          ref={setPostsPaneEl}
          style={{
            flex: "0 0 100%",
            scrollSnapAlign: "start",
            padding: "12px 16px 24px",
            minWidth: 0,
          }}
        >
          <PostsSubTabs
            active={postsSubTab}
            onChange={(next) => {
              if (next === postsSubTab) return;
              // The list being left was seen if it had rows.
              const left =
                postsSubTab === "mine" ? posts : postsSubTab === "reposts" ? reposts : savedPosts;
              if (left && left.length > 0) {
                setShownSubTabs((prev) => new Set(prev).add(postsSubTab));
              }
              setPostsSubTab(next);
            }}
            isVisitor={isVisitor}
          />
          {postsSubTab === "mine" ? (
            <PostsGrid
              posts={feedPosts}
              playRise={!shownSubTabs.has("mine")}
              loading={posts === null}
              failure={postsErr}
              onRetry={() => {
                setPostsErr(null);
                void loadPosts("first");
              }}
              isVisitor={isVisitor}
              ownerName={name}
              signInForMoreHref={
                postsMore && targetHandle
                  ? `/auth/login?next=${encodeURIComponent(`/profile/${targetHandle}`)}`
                  : null
              }
              onOpenPost={(id) => setOpenPost({ id, mine: !isVisitor })}
              onEdited={applyPostEdit}
              onDeleted={() => void refetchPosts()}
            />
          ) : postsSubTab === "reposts" ? (
            <RepostsList
              reposts={reposts}
              playRise={!shownSubTabs.has("reposts")}
              failure={repostsErr}
              onRetry={() => {
                setRepostsErr(null);
                setRepostsTry((n) => n + 1);
              }}
              isVisitor={isVisitor}
              ownerName={name}
              onOpenPost={(p) => setOpenPost({ id: p.id, mine: false })}
            />
          ) : (
            <SavedGrid
              posts={savedPosts}
              playRise={!shownSubTabs.has("saved")}
              failure={savedErr}
              onRetry={() => {
                setSavedErr(null);
                setSavedTry((n) => n + 1);
              }}
              onOpenPost={(p) => setOpenPost({ id: p.id, mine: false })}
            />
          )}
        </div>
        <div
          ref={setPortfolioPaneEl}
          style={{
            flex: "0 0 100%",
            scrollSnapAlign: "start",
            padding: "12px 16px 24px",
            minWidth: 0,
          }}
        >
          <PortfolioPane
            clubs={
              // Clubs: a Portfolio sub-section since Oct 18 2026, first
              // unless moved. Visitors: "Member of", only the clubs this
              // person shows, nothing when none. Owner: every club with
              // its ⋯ choices, then Following, which only they see; still
              // drawn when hidden, with a note saying so.
              isVisitor ? (
                <ClubsSection mode="visitor" clubs={visitorClubs} />
              ) : (
                <ClubsSection
                  mode="owner"
                  store={myClubs}
                  note={clubsHidden ? "Hidden · only you see it" : undefined}
                />
              )
            }
            clubsCount={
              // The owner's section always draws something (its two empty
              // lines, a skeleton or a retry), so it always counts.
              isVisitor ? (visitorClubs?.length ?? 0) : 1
            }
            currentProjects={currentProjects}
            workExperience={workExperience}
            skills={allSkills}
            resumePortfolio={resumePortfolio}
            order={portfolioWidgetOrder(layout, !isVisitor)}
            onOpenDoc={(r, index) => setViewerItem({ item: r, index })}
            isVisitor={isVisitor}
            ownerName={name}
            editMode={editMode}
            onEditExperience={() => setEditingPortfolio("experience")}
            onEditCurrentOn={() => setEditingPortfolio("current-on")}
            onPickResume={() => resumeInputRef.current?.click()}
            uploadingResume={uploadingResume}
            onDeleteDoc={(i) => void handleResumeDocDelete(i)}
            onReorderExperience={(items) =>
              void savePortfolioPatch({
                work_experience: items,
                work_order_manual: true,
              })
            }
            onReorderCurrentOn={(items) =>
              void savePortfolioPatch({ current_on: items })
            }
            onUploadExperienceLogo={(i, file) =>
              handlePortfolioLogoUpload("experience", i, file)
            }
            onUploadCurrentOnLogo={(i, file) =>
              handlePortfolioLogoUpload("currentOn", i, file)
            }
          />
        </div>
      </div>

      {searchOpen ? (
        <CampusSearchOverlay onClose={() => setSearchOpen(false)} />
      ) : null}

      {safetyOpen && isVisitor && user.id ? (
        <ProfileSafetySheet
          targetId={user.id}
          name={safetyName}
          onClose={() => setSafetyOpen(false)}
          onBlocked={() => {
            setSafetyOpen(false);
            setFollowState("none");
            // The early return above now renders BlockedByTargetView
            // ("You blocked X" + Unblock) in place. No reload: that would
            // wipe the "Blocked X" toast before anyone read it.
            setUser((u) => (u ? { ...u, _viewerHasBlocked: true } : u));
          }}
        />
      ) : null}

      {viewerItem ? (
        <ResumeViewerMobile
          url={viewerItem.item.url ?? ""}
          type={viewerItem.item.type === "image" ? "image" : "pdf"}
          name={viewerItem.item.name ?? "Resume"}
          // Bars for THIS doc only: by docKey (the doc's url), and for an
          // older bar without one, by the file listed at its position (the
          // server's rule, so the owner sees what others get). The index
          // is captured at tap time. The viewer compares bars by content,
          // so a fresh array each render doesn't reset its drawing.
          bars={resumeRedactions.filter((b) =>
            barCoversDoc(
              b,
              resumePortfolio.map((r) => r.url ?? ""),
              viewerItem.item.url ?? "",
            ),
          )}
          docIndex={viewerItem.index}
          editable={!isVisitor}
          saving={barSavesPending > 0}
          onBarsChange={(_barsForDoc, change) => {
            // Only the one edit goes up; saveBarChange applies it to the
            // bars the server holds, pinned to this file by its url.
            saveBarChange(viewerItem.item.url ?? "", viewerItem.index, change);
          }}
          onClose={() => setViewerItem(null)}
        />
      ) : null}

      {/* Hidden file input — clicked by the "Upload resume" / "Replace
          resume" buttons inside the portfolio pane. Accepts PDF + image
          types (matches the /api/me/profile-upload allow-list for
          resume). */}
      {!isVisitor ? (
        <input
          ref={resumeInputRef}
          type="file"
          accept="application/pdf,image/jpeg,image/png,image/webp"
          style={{ display: "none" }}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void handleResumeUpload(file);
          }}
        />
      ) : null}

      {/* Portfolio editor sheets. Each opens as a vaul right-side drawer
          (full-screen on phone). State carries which one is open, the
          parent owns the save handler so a successful save refreshes
          the user object via the existing /api/me/profile-bootstrap. */}
      {editingPortfolio === "experience" && user ? (
        <ExperienceEditSheet
          initial={user.workExperience ?? []}
          initialManualOrder={!!user._workOrderManual}
          onClose={() => setEditingPortfolio(null)}
          onSave={async (items, manualOrder) => {
            const ok = await savePortfolioPatch({
              work_experience: items,
              work_order_manual: manualOrder,
            });
            if (ok) setEditingPortfolio(null);
            return ok;
          }}
        />
      ) : null}
      {editingPortfolio === "current-on" && user ? (
        <WorkingOnEditSheet
          initial={user.currentlyOn ?? []}
          onClose={() => setEditingPortfolio(null)}
          onSave={async (items) => {
            const ok = await savePortfolioPatch({ current_on: items });
            if (ok) setEditingPortfolio(null);
            return ok;
          }}
        />
      ) : null}
      {/* "Arrange your profile." — the whole layout document goes up in
          one patch (the route sanitizes too and never takes a partial);
          the re-bootstrap inside savePortfolioPatch refreshes
          user.profileLayout, so the Portfolio tab re-orders itself. */}
      {arrangeOpen && user ? (
        <ArrangeProfileSheet
          initial={layout}
          counts={{
            clubs: myClubs.shown.length,
            bio: bio ? 1 : 0,
            working_on: currentProjects.length,
            experience: workExperience.length,
            skills: allSkills.length,
            resume: resumePortfolio.length,
            posts: posts?.length ?? 0,
          }}
          onClose={() => setArrangeOpen(false)}
          onSave={async (next) => {
            const ok = await savePortfolioPatch(
              { profile_layout: next },
              { failure: "Couldn't save your layout." },
            );
            if (ok) setArrangeOpen(false);
            return ok;
          }}
        />
      ) : null}
      {openPost ? (
        <PostViewerMobile
          postId={openPost.id}
          onClose={() => setOpenPost(null)}
          canDelete={openPost.mine}
          onDeleted={() => void refetchPosts()}
          onEdited={applyPostEdit}
        />
      ) : null}
      {mutualsOpen && targetHandle ? (
        // Keyed on the handle: the sheet holds a whole person's list in state,
        // and a client navigation that reuses this component would otherwise
        // leave the previous profile's rows painted under the new heading.
        <MutualsSheet
          key={targetHandle}
          handle={targetHandle}
          onClose={() => setMutualsOpen(false)}
          onCount={onMutualCount}
        />
      ) : null}
      {pendingCrop ? (
        <ImageCropperModal
          src={pendingCrop.file}
          aspect={pendingCrop.kind === "avatar" ? 1 : 3}
          // outputMaxSize = long-edge px count of the emitted JPEG.
          // Avatar 768 covers retina display at typical 88-160px
          // rendered sizes. Banner bumped to 3200 — the desktop
          // profile cover is full-bleed (~1440-1920 CSS px on common
          // monitors, doubled to 2880-3840 on retina), so 3200 gives
          // headroom to downscale (sharp) rather than upscale (blurry)
          // on every common screen size. Cropper still caps at the
          // source image's native pixels, so screenshots / small
          // photos get the soft-output warning below.
          outputMaxSize={pendingCrop.kind === "avatar" ? 768 : 3200}
          outputQuality={pendingCrop.kind === "avatar" ? 0.92 : 0.96}
          // For banners, draw a "desktop" + "phone" outline inside the
          // crop frame so the user can see what each display actually
          // crops. Desktop banner is full-bleed (~6:1), phone banner is
          // ~2:1 — both differ from our 3:1 crop frame, so without
          // these guides users get surprised by clipping.
          safeAreaGuides={
            pendingCrop.kind === "banner"
              ? [
                  {
                    label: "Desktop",
                    containerAspect: 6,
                    color: "#FF5C35",
                  },
                  {
                    label: "Phone",
                    containerAspect: 2,
                    color: "#7C5CFC",
                  },
                ]
              : undefined
          }
          title={pendingCrop.kind === "avatar" ? "Crop profile photo" : "Crop cover photo"}
          onCancel={() => setPendingCrop(null)}
          onConfirm={(blob, info) => {
            const kind = pendingCrop.kind;
            setPendingCrop(null);
            // Soft warning: the cropper never upscales past the
            // source image's native pixels (would just add blur).
            // If the user picked a screenshot or tiny social-export
            // and the banner output ended up smaller than ~1600px on
            // the long edge, surface a hint so they know their
            // banner may look soft on desktop.
            if (kind === "banner" && info.width < 1600) {
              setEditError(
                "Heads up — that image is smaller than ideal (" +
                  info.width +
                  "px wide). It'll look sharp on phone but may look soft on the wider desktop banner. Try a higher-resolution photo if it matters.",
              );
            } else {
              setEditError(null);
            }
            void uploadCroppedBlob(blob, kind);
          }}
        />
      ) : null}

      {/* Floating compose button — own-profile only, hidden during edit
          mode so it doesn't fight the Save/Cancel pills for tap area. */}
      {!isVisitor && !editMode ? (
        <button
          ref={composeFabRef}
          type="button"
          onClick={openComposer}
          aria-label="New post"
          className="vibe-press"
          style={{
            position: "fixed",
            right: 18,
            // Sit above the fixed mobile tabbar (~60px tall) + its
            // safe-area padding, plus a 16px breathing gap. Otherwise
            // the FAB landed underneath the bottom nav.
            bottom: "calc(env(safe-area-inset-bottom, 0px) + 78px)",
            width: 56,
            height: 56,
            borderRadius: 999,
            border: "none",
            background:
              "linear-gradient(135deg, #FF7A4D 0%, #FF5C35 60%, #E04A26 100%)",
            // 6.3:1 at the middle of the gradient, 4.8:1 at its darkest
            // corner (white was 3.1 and 4.1).
            color: ON_CORAL,
            boxShadow:
              "0 10px 24px rgba(255,92,53,0.42), 0 2px 6px rgba(0,0,0,0.18)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            cursor: "pointer",
            zIndex: 90,
          }}
        >
          <svg width="22" height="22" viewBox="0 0 22 22" fill="none" aria-hidden>
            <path
              d="M11 4.5v13M4.5 11h13"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
            />
          </svg>
        </button>
      ) : null}

      {composerOpen ? (
        <PostComposerMobile
          origin={composerOrigin}
          onClose={() => setComposerOpen(false)}
          onPosted={() => {
            void refetchPosts();
            setTab("posts");
          }}
        />
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tab strip + content panes
// ---------------------------------------------------------------------------

function ProfileTabs({
  active,
  onChange,
}: {
  active: ProfileTab;
  onChange: (t: ProfileTab) => void;
}) {
  const tabs: Array<{ id: ProfileTab; label: string; icon: React.ReactNode }> = [
    { id: "posts", label: "Posts", icon: <IconGrid /> },
    { id: "portfolio", label: "Portfolio", icon: <IconResume /> },
  ];
  // The underline slides to the open tab (motion pass, Oct 18 2026), by hand
  // as on the campus strip (CampusMobile TabStrip): it lives in the active
  // button and, when that changes, starts under the old one (x,
  // SPRING_SNAPPY) and settles. Not Motion's layoutId: a tab change also
  // moves the page (useTabScrollMemory), and this screen re-renders on every
  // keystroke in edit mode, which a layoutId would re-measure each time.
  // useAnimate follows reduce motion (the underline just appears).
  const [scope, animate] = useAnimate<HTMLDivElement>();
  const buttonsRef = useRef<Partial<Record<ProfileTab, HTMLButtonElement | null>>>({});
  const barRef = useRef<HTMLSpanElement | null>(null);
  const shownRef = useRef(active);
  useLayoutEffect(() => {
    const from = buttonsRef.current[shownRef.current];
    const to = buttonsRef.current[active];
    shownRef.current = active;
    const bar = barRef.current;
    if (!from || !to || from === to || !bar) return;
    const centre = (b: HTMLElement) => b.offsetLeft + b.offsetWidth / 2;
    animate(bar, { x: [centre(from) - centre(to), 0] }, SPRING_SNAPPY);
  }, [active, animate]);
  return (
    <div
      ref={scope}
      style={{
        display: "grid",
        gridTemplateColumns: `repeat(${tabs.length}, 1fr)`,
        borderTop: "1px solid var(--hairline)",
        borderBottom: "1px solid var(--hairline)",
        background: "var(--cream)",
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
            aria-pressed={isActive}
            className="vibe-press"
            style={{
              position: "relative",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 4,
              padding: "12px 4px 10px",
              background: "transparent",
              border: "none",
              color: isActive ? "var(--charcoal)" : "var(--ink-muted)",
              fontFamily: "DM Sans, sans-serif",
              fontSize: 11,
              fontWeight: 700,
              letterSpacing: "0.04em",
              textTransform: "uppercase",
              cursor: "pointer",
              WebkitTapHighlightColor: "transparent",
            }}
          >
            <span aria-hidden style={{ display: "inline-flex" }}>{t.icon}</span>
            {t.label}
            {isActive ? (
              <span
                ref={barRef}
                aria-hidden
                style={{
                  position: "absolute",
                  bottom: -1,
                  // Centred by auto margins, not translateX(-50%): the slide
                  // above owns this element's transform.
                  left: 0,
                  right: 0,
                  margin: "0 auto",
                  width: 34,
                  height: 2,
                  borderRadius: 2,
                  background: "var(--charcoal)",
                }}
              />
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

function PostsGrid({
  posts,
  playRise,
  loading,
  failure,
  onRetry,
  isVisitor,
  ownerName,
  signInForMoreHref,
  onOpenPost,
  onEdited,
  onDeleted,
}: {
  posts: PostRow[];
  /** False when this list was already seen: it appears, no rise. */
  playRise: boolean;
  loading: boolean;
  /** The first load failed: LoadFailed takes the skeleton's place,
   *  never the empty copy. */
  failure: LoadFailure | null;
  onRetry: () => void;
  isVisitor: boolean;
  ownerName: string;
  /** Signed out and the 24-post cap held some back: where the one line
   *  under the grid sends them to sign in. Null hides the line. */
  signInForMoreHref: string | null;
  onOpenPost: (id: string) => void;
  /** A card's "Edit post" saved: patch that post in place. */
  onEdited: (p: EditedPost) => void;
  /** A card's "Delete post" went through: reload the grid. */
  onDeleted: () => void;
}) {
  if (loading) {
    return failure ? (
      <LoadFailed failure={failure} onRetry={onRetry} />
    ) : (
      <PostFeedSkeleton />
    );
  }
  if (posts.length === 0) {
    return isVisitor ? (
      <EmptyTab title="No posts yet" body={`${ownerName} hasn't posted anything yet.`} />
    ) : (
      <EmptyTab
        title="No posts yet"
        body="Share a thought, a moment, or a photo — your posts land here."
        cta={{ href: "/campus?tab=feed", label: "Open the feed →" }}
      />
    );
  }
  // Single-column card feed — Vibe is text-first, so this reads
  // "here's what they've been saying" instead of pretending every
  // post is an Instagram tile. Image posts still show their image
  // inline above the text; text posts just read as the text.
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 14,
      }}
    >
      {/* Cards rise in as the posts land (motion pass), the first
          screenful staggered. Keyed by post, so an edit never replays one;
          the card's ⋯ sheet portals out, so the rise can't trap it. */}
      {posts.map((p, i) => (
        <MaybeReveal key={p.id} play={playRise} delayIndex={i}>
          <PostFeedCard
            post={p}
            isOwner={!isVisitor}
            onTap={() => onOpenPost(p.id)}
            onEdited={onEdited}
            onDeleted={onDeleted}
          />
        </MaybeReveal>
      ))}
      {signInForMoreHref ? (
        // Below the last card, so it moves nothing; it arrives with the rows.
        <Link
          href={signInForMoreHref}
          style={{
            alignSelf: "center",
            padding: "6px 12px",
            fontFamily: "DM Sans, sans-serif",
            fontSize: 13,
            fontWeight: 700,
            color: "var(--tag-ink)",
            textDecoration: "none",
          }}
        >
          Sign in to see all of their posts
        </Link>
      ) : null}
    </div>
  );
}

function PostFeedCard({
  post,
  isOwner,
  onTap,
  onEdited,
  onDeleted,
}: {
  post: PostRow;
  /** Your own profile: the card gets a ⋯ with Edit post / Delete post. */
  isOwner: boolean;
  onTap: () => void;
  onEdited: (p: EditedPost) => void;
  onDeleted: () => void;
}) {
  const [actionsOpen, setActionsOpen] = useState(false);
  // The ⋯ holds only Edit and Delete, and a moderator-removed post may have
  // neither (C3), so a removed post gets no ⋯ at all.
  const showActions = isOwner && !post.removed_at;
  const thumb = post.media_thumbnail_url || post.media_url || "";
  const isImage = !!thumb;
  // The card's words sit outside its button, so the button's name carries
  // them: "Open post: <caption>, 2d ago" (Oct 19, 2026 review). Without the
  // caption, a screen reader moving through buttons heard the same "Open
  // post, 2d ago" for every post. No caption: "Open photo post, 2d ago".
  const openLabel = postOpenLabel(post, post.created_at ? relTimeForCard(post.created_at) : "");
  // The ⋯ is a SIBLING of the card, never inside its tap target (a button in
  // a button is invalid and its tap would also open the viewer). The sheet
  // mounts in this wrapper, outside the card too: React bubbles a tap inside
  // its portal up to this div, which has no handler.
  //
  // Why the card is a box with a full-size button in it, not one <button>
  // (Oct 19, 2026, critique B6): its saved #tags are links now, and a link
  // inside a button is invalid. The button covers the card (zIndex 1) and
  // opens the post; the tag links sit above it (zIndex 2). `isolation` keeps
  // those layers inside the card, so the ⋯ after it still paints on top.
  return (
    <div style={{ position: "relative" }}>
      <div
        style={{
          position: "relative",
          isolation: "isolate",
          width: "100%",
          display: "flex",
          flexDirection: "column",
          gap: 10,
          padding: 14,
          borderRadius: 16,
          // Liquid-glass card — a darker warm-tinted overlay on the cream
          // backdrop. Backdrop-blur lets the page color show through but
          // the dark tint + stronger shadow gives the card real
          // separation from the page instead of blending in.
          // Light liquid-glass fill matches the desktop campus feed
          // (rgba 0.55 → 0.38 white-warm). Card edge gets a lavender
          // hairline (Vibe palette accent — #C8B8FF) instead of plain
          // charcoal, so the card has personality + ties back to the
          // brand color set. Drop shadow tints faintly lavender to
          // match. Night: --card-hi/lo (globals.css) make it
          // near-black glass, so the page's own ink reads on it.
          background:
            "linear-gradient(180deg, var(--card-hi) 0%, var(--card-lo) 100%)",
          backdropFilter: "blur(20px) saturate(160%)",
          WebkitBackdropFilter: "blur(20px) saturate(160%)",
          border: "1px solid rgba(124,92,252,0.28)",
          boxShadow: [
            "inset 0 1px 0 var(--glass-border)",
            "0 6px 18px rgba(124,92,252,0.10)",
          ].join(", "),
          textAlign: "left",
          fontFamily: "DM Sans, sans-serif",
          color: "var(--charcoal)",
          boxSizing: "border-box",
        }}
      >
        <button
          type="button"
          onClick={onTap}
          aria-label={openLabel}
          style={{
            position: "absolute",
            inset: 0,
            zIndex: 1,
            margin: 0,
            padding: 0,
            border: "none",
            borderRadius: 16,
            background: "transparent",
            cursor: "pointer",
            WebkitTapHighlightColor: "transparent",
          }}
        />
        {post.content ? (
          <p
            style={{
              margin: 0,
              fontSize: 14.5,
              lineHeight: 1.5,
              whiteSpace: "pre-wrap",
              wordBreak: "break-word",
              display: "-webkit-box",
              WebkitLineClamp: 6,
              WebkitBoxOrient: "vertical",
              overflow: "hidden",
              // Keeps the text clear of the ⋯ in the top-right corner.
              paddingRight: showActions ? 34 : undefined,
            }}
          >
            {renderInlineContentInline(post.content, post.tags)}
          </p>
        ) : null}
        {isImage ? (
          <div
            style={{
              borderRadius: 10,
              overflow: "hidden",
              background: `url(${thumb}) center/cover, #EFEAE2`,
              aspectRatio: "1 / 1",
              border: "1px solid rgba(var(--scrim-rgb),0.06)",
            }}
          />
        ) : null}
        <div
          style={{
            fontSize: 11,
            color: "var(--ink-muted)",
            letterSpacing: "0.04em",
          }}
        >
          {post.created_at
            ? relTimeForCard(post.created_at) + (post.edited_at ? " · Edited" : "")
            : ""}
        </div>
      </div>
      {showActions ? (
        <button
          type="button"
          aria-label="Post actions"
          onClick={() => setActionsOpen(true)}
          // A 44×44 hit area (the phone tap-target floor) around the 30px
          // circle, centred where the circle sat at top/right 8, so a near
          // miss doesn't land on the card and open the viewer.
          style={{
            position: "absolute",
            top: 1,
            right: 1,
            width: 44,
            height: 44,
            border: "none",
            background: "transparent",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 0,
            cursor: "pointer",
            WebkitTapHighlightColor: "transparent",
          }}
        >
          <span
            aria-hidden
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
            }}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden>
              <circle cx="3" cy="8" r="1.6" />
              <circle cx="8" cy="8" r="1.6" />
              <circle cx="13" cy="8" r="1.6" />
            </svg>
          </span>
        </button>
      ) : null}
      {actionsOpen && showActions ? (
        <OwnPostActionsSheet
          postId={post.id}
          content={post.content ?? ""}
          hasMedia={!!post.media_url}
          onClose={() => setActionsOpen(false)}
          onEdited={onEdited}
          onDeleted={onDeleted}
        />
      ) : null}
    </div>
  );
}

// The profile post card's caption. Since Oct 19, 2026 (critique B6, decision
// 5) a SAVED tag is a link to the campus feed's tag filter, inside the text,
// and a "#word" the post didn't save is plain text. Mentions are coloured
// words, not links (they open the post, like the rest of the card). The parts
// come from profileCaptionParts, which is the feed's own captionSegments, so
// a caption reads the same here as on the feed card and in the open post
// (review, Oct 19: the card had its own 1-32 mention rule). The card is no
// longer one big <button>, so a link here is valid; it sits above the card's
// own tap target (zIndex 2).
function renderInlineContentInline(text: string, tags: string[] | null | undefined): React.ReactNode {
  if (!text) return null;
  return profileCaptionParts(text, tags).map((part) =>
    part.kind === "tag" && part.href ? (
      <Link
        key={part.key}
        href={part.href}
        prefetch={false}
        style={{
          position: "relative",
          zIndex: 2,
          color: "var(--tag-ink)",
          fontWeight: 600,
          textDecoration: "none",
          WebkitTapHighlightColor: "transparent",
        }}
      >
        {part.text}
      </Link>
    ) : part.kind === "mention" ? (
      <span key={part.key} style={{ color: "var(--tag-ink)", fontWeight: 600 }}>
        {part.text}
      </span>
    ) : (
      <span key={part.key}>{part.text}</span>
    ),
  );
}

function relTimeForCard(iso: string): string {
  const d = (Date.now() - new Date(iso).getTime()) / 1000;
  if (d < 60) return "just now";
  if (d < 3600) return `${Math.floor(d / 60)}m ago`;
  if (d < 86400) return `${Math.floor(d / 3600)}h ago`;
  if (d < 86400 * 7) return `${Math.floor(d / 86400)}d ago`;
  return new Date(iso).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

/** Sub-tab strip inside the Posts pane: Mine / Reposts / Saved (owner). */
function PostsSubTabs({
  active,
  onChange,
  isVisitor,
}: {
  active: PostsSubTab;
  onChange: (t: PostsSubTab) => void;
  isVisitor: boolean;
}) {
  const tabs: Array<{ id: PostsSubTab; label: string }> = isVisitor
    ? [
        { id: "mine", label: "Posts" },
        { id: "reposts", label: "Reposts" },
      ]
    : [
        { id: "mine", label: "Posts" },
        { id: "reposts", label: "Reposts" },
        { id: "saved", label: "Saved" },
      ];
  // The dark pill slides to the open sub-tab (motion pass, Oct 18 2026), by
  // hand as on the campus strip (CampusMobile TabStrip): from the old
  // button's box (x + scaleX, SPRING_SNAPPY) into its own. useAnimate
  // follows reduce motion (the pill just appears).
  const [scope, animate] = useAnimate<HTMLDivElement>();
  const buttonsRef = useRef<Partial<Record<PostsSubTab, HTMLButtonElement | null>>>({});
  const pillRef = useRef<HTMLSpanElement | null>(null);
  const shownRef = useRef(active);
  useLayoutEffect(() => {
    const from = buttonsRef.current[shownRef.current];
    const to = buttonsRef.current[active];
    shownRef.current = active;
    const pill = pillRef.current;
    if (!from || !to || from === to || !pill || !to.offsetWidth) return;
    animate(
      pill,
      { x: [from.offsetLeft - to.offsetLeft, 0], scaleX: [from.offsetWidth / to.offsetWidth, 1] },
      SPRING_SNAPPY,
    );
  }, [active, animate]);
  return (
    <div
      ref={scope}
      role="tablist"
      style={{
        display: "flex",
        gap: 6,
        padding: "2px 0 12px",
        overflowX: "auto",
        scrollbarWidth: "none",
        msOverflowStyle: "none",
        // Keeps the z-order below inside the strip.
        isolation: "isolate",
      }}
      className="vibe-no-scrollbar"
    >
      {tabs.map((t) => {
        const on = t.id === active;
        return (
          <button
            key={t.id}
            ref={(el) => {
              buttonsRef.current[t.id] = el;
            }}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onChange(t.id)}
            className="vibe-press"
            style={{
              position: "relative",
              // The open tab sits over the others, so its sliding pill
              // passes over their backgrounds; their words (zIndex 2) stay
              // on top of it.
              zIndex: on ? 1 : undefined,
              padding: "6px 14px",
              borderRadius: 999,
              // The open tab's dark ring and fill are the pill below.
              border: "1px solid rgba(var(--scrim-rgb),0.12)",
              background: "var(--paper-62)",
              color: on ? "var(--paper)" : "var(--charcoal)",
              fontFamily: "DM Sans, sans-serif",
              fontSize: 12.5,
              fontWeight: 700,
              cursor: "pointer",
              WebkitTapHighlightColor: "transparent",
              whiteSpace: "nowrap",
              flexShrink: 0,
            }}
          >
            {on ? (
              <span
                ref={pillRef}
                aria-hidden
                style={{
                  position: "absolute",
                  // Over the border too, as the old charcoal background was,
                  // with the old dark ring on it.
                  inset: -1,
                  borderRadius: 999,
                  background: "var(--charcoal)",
                  border: "1px solid rgba(var(--scrim-rgb),0.85)",
                  boxSizing: "border-box",
                  transformOrigin: "0 50%",
                  pointerEvents: "none",
                }}
              />
            ) : null}
            <span style={{ position: "relative", zIndex: 2 }}>{t.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Reposts list inside the Posts pane. Each row carries the original
 *  post (poster on the left, author handle + content snippet on the
 *  right) and opens that post's full viewer on tap. */
function RepostsList({
  reposts,
  playRise,
  failure,
  onRetry,
  isVisitor,
  ownerName,
  onOpenPost,
}: {
  reposts: RepostEntry[] | null;
  /** False when this list was already seen: it appears, no rise. */
  playRise: boolean;
  /** Read only while nothing has loaded; loaded rows win. */
  failure: LoadFailure | null;
  onRetry: () => void;
  isVisitor: boolean;
  ownerName: string | null;
  onOpenPost: (p: { id: string }) => void;
}) {
  if (reposts === null) {
    return failure ? (
      <LoadFailed failure={failure} onRetry={onRetry} />
    ) : (
      <SubPaneSkeleton />
    );
  }
  if (reposts.length === 0) {
    return (
      <SubPaneEmpty
        title="No reposts yet"
        body={
          isVisitor
            ? `${ownerName ?? "They"} hasn't reposted anything yet.`
            : "Tap the repost button on a post to add it here."
        }
      />
    );
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {reposts.map((r, i) => (
        <MaybeReveal key={`${r.post_id}-${r.reposted_at}`} play={playRise} delayIndex={i}>
          <RepostRow entry={r} onOpen={onOpenPost} />
        </MaybeReveal>
      ))}
    </div>
  );
}

function RepostRow({
  entry,
  onOpen,
}: {
  entry: RepostEntry;
  onOpen: (p: { id: string }) => void;
}) {
  const p = entry.post;
  const author = p.author;
  const initials =
    (author?.name ?? author?.handle ?? "?")
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((s) => s[0]?.toUpperCase() ?? "")
      .join("") || "?";
  // Same picture rule as the Saved grid (Oct 19, 2026).
  const thumb = savedTileThumb(p);
  const isVideo = p.media_kind === "video";
  return (
    <button
      type="button"
      onClick={() => onOpen({ id: p.id })}
      style={{
        width: "100%",
        textAlign: "left",
        display: "flex",
        gap: 10,
        padding: 10,
        borderRadius: 14,
        border: "1px solid var(--glass-border)",
        background: "var(--glass)",
        cursor: "pointer",
        WebkitTapHighlightColor: "transparent",
        boxShadow: "inset 0 1px 0 var(--sheen)",
      }}
    >
      {thumb ? (
        <div
          style={{
            position: "relative",
            width: 72,
            height: 72,
            borderRadius: 12,
            background: `url(${thumb}) center/cover, #1C1C1E`,
            flexShrink: 0,
          }}
        >
          {isVideo ? <TilePlayBadge /> : null}
        </div>
      ) : (
        <div
          style={{
            width: 72,
            height: 72,
            borderRadius: 12,
            background: "rgba(var(--scrim-rgb),0.08)",
            flexShrink: 0,
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            color: "var(--ink-muted)",
            fontFamily: "Fraunces, serif",
            fontSize: 11,
            fontWeight: 700,
            letterSpacing: "0.05em",
            textTransform: "uppercase",
          }}
        >
          {isVideo ? "Video" : "Post"}
        </div>
      )}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            color: "var(--ink-muted)",
            fontFamily: "DM Sans, sans-serif",
            fontSize: 11.5,
            fontWeight: 700,
            letterSpacing: "0.02em",
          }}
        >
          <IconRepost />
          Reposted {relTimeForCard(entry.reposted_at)}
        </div>
        {entry.comment ? (
          // Their own words on the repost, above the post they shared, as
          // the desktop profile shows them (D3 phone, Oct 19, 2026).
          <div
            style={{
              marginTop: 4,
              fontFamily: "DM Sans, sans-serif",
              fontSize: 13.5,
              fontWeight: 500,
              color: "var(--charcoal)",
              lineHeight: 1.4,
              whiteSpace: "pre-wrap",
              wordBreak: "break-word",
              display: "-webkit-box",
              WebkitLineClamp: 3,
              WebkitBoxOrient: "vertical",
              overflow: "hidden",
            }}
          >
            {entry.comment}
          </div>
        ) : null}
        <div
          style={{
            marginTop: 4,
            display: "flex",
            alignItems: "center",
            gap: 8,
          }}
        >
          <div
            style={{
              width: 22,
              height: 22,
              borderRadius: 999,
              background: author?.avatar_url
                ? `url(${author.avatar_url}) center/cover`
                : "#FFD3C2",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              color: "#1C1C1E",
              fontFamily: "Fraunces, serif",
              fontSize: 10,
              fontWeight: 800,
              flexShrink: 0,
            }}
          >
            {!author?.avatar_url ? initials : null}
          </div>
          <span
            style={{
              fontFamily: "Fraunces, serif",
              fontSize: 13.5,
              fontWeight: 800,
              color: "var(--charcoal)",
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
              minWidth: 0,
              flex: 1,
            }}
          >
            {author?.name || (author?.handle ? `@${author.handle}` : "Member")}
          </span>
        </div>
        {p.content ? (
          <div
            style={{
              marginTop: 4,
              fontFamily: "DM Sans, sans-serif",
              fontSize: 13,
              color: "var(--ink-body)",
              lineHeight: 1.4,
              display: "-webkit-box",
              WebkitLineClamp: 2,
              WebkitBoxOrient: "vertical",
              overflow: "hidden",
            }}
          >
            {p.content}
          </div>
        ) : null}
      </div>
    </button>
  );
}

/** Saved (bookmarks) grid — owner-only, grid of thumbnails. Falls back
 *  to a content-snippet tile for posts without media. */
function SavedGrid({
  posts,
  playRise,
  failure,
  onRetry,
  onOpenPost,
}: {
  posts: SavedPost[] | null;
  /** False when this list was already seen: it appears, no rise. */
  playRise: boolean;
  /** Read only while nothing has loaded; loaded rows win. */
  failure: LoadFailure | null;
  onRetry: () => void;
  onOpenPost: (p: { id: string }) => void;
}) {
  if (posts === null) {
    return failure ? (
      <LoadFailed failure={failure} onRetry={onRetry} />
    ) : (
      <SubPaneSkeleton />
    );
  }
  if (posts.length === 0) {
    return (
      <SubPaneEmpty
        title="Nothing saved yet"
        body="Tap the bookmark on any post to keep it here. Only you see this list."
      />
    );
  }
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(3, 1fr)",
        gap: 4,
      }}
    >
      {posts.map((p, i) => {
        // Only a photo's media_url is a picture; a video's is the video file,
        // so a video tile shows its poster or falls back to text (Oct 19,
        // 2026: this read `type === "post"`, which every saved post is). The
        // rule is savedTileThumb (src/lib/profile/saved-tile.ts), and the
        // desktop twin is _savedTileModel in public/html/profile.html.
        const thumb = savedTileThumb(p);
        const isVideo = p.media_kind === "video";
        // Tiles fade and rise in (motion pass). The wrapper is a one-cell
        // grid so the tile keeps the size it had as a cell of the grid above.
        return (
          <MaybeReveal key={p.id} play={playRise} delayIndex={i} style={{ display: "grid" }}>
            <button
              type="button"
              onClick={() => onOpenPost({ id: p.id })}
              // A picture tile has no words of its own to be read out by.
              aria-label={thumb ? savedTileLabel(p, isVideo) : undefined}
              style={{
                position: "relative",
                width: "100%",
                aspectRatio: "1 / 1",
                border: "none",
                padding: 0,
                borderRadius: 2,
                overflow: "hidden",
                background: thumb
                  ? `url(${thumb}) center/cover, #1C1C1E`
                  : "rgba(var(--scrim-rgb),0.06)",
                cursor: "pointer",
                WebkitTapHighlightColor: "transparent",
              }}
            >
              {!thumb ? (
                <span
                  // At its own clamped height, with the 8px gap OUTSIDE it: a
                  // clamped box only clips at its padding edge, so stretched
                  // to the tile (inset: 0) or with padding of its own it
                  // painted the lines past its "…" (D3, Oct 19, 2026). A
                  // video's words stay clear of the play badge.
                  style={{
                    position: "absolute",
                    top: 8,
                    left: 8,
                    right: isVideo ? 32 : 8,
                    maxHeight: "calc(100% - 16px)",
                    fontFamily: "DM Sans, sans-serif",
                    fontSize: 11.5,
                    // 5 lines fit a 93px tile (a 320px phone) above its gap.
                    lineHeight: 1.35,
                    color: "var(--ink-body)",
                    textAlign: "left",
                    display: "-webkit-box",
                    WebkitLineClamp: 5,
                    WebkitBoxOrient: "vertical",
                    overflow: "hidden",
                    whiteSpace: "pre-wrap",
                  }}
                >
                  {p.content || "Saved post"}
                </span>
              ) : null}
              {isVideo ? <TilePlayBadge /> : null}
            </button>
          </MaybeReveal>
        );
      })}
    </div>
  );
}

/** The small play mark on a video's tile (drawn, never the ▶ character,
 *  which iOS can show as an emoji). The desktop twin is .vibe-grid-play. */
function TilePlayBadge() {
  return (
    <span
      aria-hidden
      style={{
        position: "absolute",
        top: 6,
        right: 6,
        width: 22,
        height: 22,
        borderRadius: 999,
        background: "rgba(0,0,0,0.55)",
        color: "#fff",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        paddingLeft: 2,
        boxSizing: "border-box",
      }}
    >
      <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden focusable="false">
        <path d="M2.5 1.4v7.2L8.6 5z" fill="currentColor" />
      </svg>
    </span>
  );
}

/** A Posts sub-tab item: Reveal's rise the first time its list is seen,
 *  the same box with no arrival after that (`play` is fixed for a list's
 *  life: it only changes as the sub-tab is left, which unmounts it). */
function MaybeReveal({
  play,
  delayIndex,
  style,
  children,
}: {
  play: boolean;
  delayIndex: number;
  style?: React.CSSProperties;
  children: React.ReactNode;
}) {
  return play ? (
    <Reveal delayIndex={delayIndex} style={style}>
      {children}
    </Reveal>
  ) : (
    <div style={style}>{children}</div>
  );
}

function SubPaneSkeleton() {
  return (
    <div
      style={{
        padding: "32px 16px",
        textAlign: "center",
        color: "var(--ink-muted)",
        fontFamily: "DM Sans, sans-serif",
        fontSize: 13,
      }}
    >
      Loading…
    </div>
  );
}

function SubPaneEmpty({ title, body }: { title: string; body: string }) {
  return (
    <div
      style={{
        padding: "40px 18px",
        textAlign: "center",
        color: "var(--ink-2)",
        fontFamily: "DM Sans, sans-serif",
        background: "var(--glass-55)",
        border: "1px solid var(--glass-border)",
        borderRadius: 14,
      }}
    >
      <div
        style={{
          fontFamily: "Fraunces, serif",
          fontWeight: 800,
          fontSize: 16,
          color: "var(--charcoal)",
          marginBottom: 6,
        }}
      >
        {title}
      </div>
      <div style={{ fontSize: 13, lineHeight: 1.55 }}>{body}</div>
    </div>
  );
}

function PortfolioPane({
  clubs,
  clubsCount,
  currentProjects,
  workExperience,
  skills,
  resumePortfolio,
  order,
  onOpenDoc,
  isVisitor,
  ownerName,
  editMode,
  onEditExperience,
  onEditCurrentOn,
  onPickResume,
  uploadingResume,
  onDeleteDoc,
  onReorderExperience,
  onReorderCurrentOn,
  onUploadExperienceLogo,
  onUploadCurrentOnLogo,
}: {
  /** The Clubs sub-section, built by the parent (it owns the clubs data
   *  and the owner's store). Draws nothing for a visitor with no clubs. */
  clubs: React.ReactNode;
  /** How many rows `clubs` draws (0 = nothing for a visitor; always 1
   *  for the owner, whose section is never blank). */
  clubsCount: number;
  currentProjects: CurrentProject[];
  workExperience: WorkExp[];
  /** The full skills list (users.skills). Edited on the desktop profile
   *  today; the phone only shows them, as its own movable sub-section. */
  skills: string[];
  resumePortfolio: ResumeItem[];
  /** Which sub-sections to paint and in what order — `profile_layout.order`
   *  filtered by `portfolioWidgetOrder` (hidden ones already dropped, but
   *  the owner's Clubs stays). */
  order: PortfolioWidgetId[];
  /** Open this doc in the resume viewer. `index` is its position in
   *  resume_docs so the viewer can scope redaction bars to it. */
  onOpenDoc: (r: ResumeItem, index: number) => void;
  isVisitor: boolean;
  ownerName: string;
  /** Owner-only — when true, the Edit pills + per-doc delete × appear.
   *  Toggled by the pencil button in the header chrome. Keeping the
   *  affordances tucked behind edit mode means a visitor-shaped view
   *  for the owner until they explicitly intend to edit. */
  editMode?: boolean;
  /** Owner-only — open the experience editor sheet. */
  onEditExperience?: () => void;
  /** Owner-only — open the working-on editor sheet. */
  onEditCurrentOn?: () => void;
  /** Owner-only — click the hidden resume file input. */
  onPickResume?: () => void;
  /** Owner-only — true while a resume upload is in flight. */
  uploadingResume?: boolean;
  /** Owner-only — remove the doc at this index from resume_docs. */
  onDeleteDoc?: (index: number) => void;
  /** Owner-only — fires when the user drags work-experience entries
   *  into a new order on the read pane (no sheet needed). Parent
   *  persists work_experience + work_order_manual=true. */
  onReorderExperience?: (items: WorkExp[]) => void;
  /** Owner-only — same for working-on items. Persists current_on. */
  onReorderCurrentOn?: (items: CurrentProject[]) => void;
  /** Owner-only — tap-to-upload a logo for the experience entry at
   *  `index`. Returns the patch round-trip result so the slot can
   *  show an "uploading…" indicator. */
  onUploadExperienceLogo?: (index: number, file: File) => Promise<boolean>;
  /** Owner-only — same shape for working-on entries. */
  onUploadCurrentOnLogo?: (index: number, file: File) => Promise<boolean>;
}) {
  // Edit affordances only render when the owner has explicitly entered
  // edit mode via the pencil. Visitors never see them.
  const showOwnerEdits = !isVisitor && !!editMode;

  // Local draft state used during a touch drag so the array can shuffle
  // in real time without waiting for the parent re-fetch. Cleared back
  // to null on drop; props become the source of truth again.
  const [expDraft, setExpDraft] = useState<WorkExp[] | null>(null);
  const [currentOnDraft, setCurrentOnDraft] = useState<CurrentProject[] | null>(
    null,
  );
  const expListRef = useRef<HTMLDivElement | null>(null);
  const currentOnListRef = useRef<HTMLDivElement | null>(null);
  // Track which row is the active drag source so we can fade it.
  const [expDragIdx, setExpDragIdx] = useState<number | null>(null);
  const [coDragIdx, setCoDragIdx] = useState<number | null>(null);
  const expDragRef = useRef<{ idx: number } | null>(null);
  const coDragRef = useRef<{ idx: number } | null>(null);

  // Generic-ish reorder builder. Wires up onPointerDown / Move / Up to a
  // [data-row] sibling hit-test inside the given list ref.
  const buildDragHandlers = <T,>(
    listRef: React.RefObject<HTMLDivElement | null>,
    draft: T[] | null,
    setDraft: (next: T[] | null) => void,
    dragRef: React.MutableRefObject<{ idx: number } | null>,
    setDragIdx: (i: number | null) => void,
    sourceItems: T[],
    onDrop: (items: T[]) => void,
  ) => ({
    start: (i: number) => (e: React.PointerEvent) => {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      dragRef.current = { idx: i };
      setDraft(sourceItems.slice());
      setDragIdx(i);
    },
    move: (e: React.PointerEvent) => {
      const info = dragRef.current;
      const list = listRef.current;
      if (!info || !list) return;
      const rows = list.querySelectorAll<HTMLDivElement>("[data-row]");
      let target = info.idx;
      rows.forEach((el, idx) => {
        const r = el.getBoundingClientRect();
        const mid = r.top + r.height / 2;
        if (idx < info.idx && e.clientY < mid && idx < target) target = idx;
        else if (idx > info.idx && e.clientY > mid && idx > target) target = idx;
      });
      if (target !== info.idx && draft) {
        const next = draft.slice();
        const [moved] = next.splice(info.idx, 1);
        if (moved !== undefined) next.splice(target, 0, moved);
        setDraft(next);
        info.idx = target;
        setDragIdx(target);
      }
    },
    end: () => {
      const finalDraft = draft;
      dragRef.current = null;
      setDragIdx(null);
      // Only persist if the order actually changed. Compare reference
      // equality first (cheap), then deep-ish equality via index of
      // first non-matching item.
      if (
        finalDraft &&
        finalDraft.some((item, i) => item !== sourceItems[i])
      ) {
        onDrop(finalDraft);
      }
      // Clear the draft AFTER calling onDrop so the optimistic order
      // stays on screen until the parent re-fetches.
      setDraft(null);
    },
  });

  const expHandlers = buildDragHandlers(
    expListRef,
    expDraft,
    setExpDraft,
    expDragRef,
    setExpDragIdx,
    workExperience,
    (items) => onReorderExperience?.(items),
  );
  const coHandlers = buildDragHandlers(
    currentOnListRef,
    currentOnDraft,
    setCurrentOnDraft,
    coDragRef,
    setCoDragIdx,
    currentProjects,
    (items) => onReorderCurrentOn?.(items),
  );

  // Rendered slices — prefer the live draft while dragging.
  const expItems = expDraft ?? workExperience;
  const coItems = currentOnDraft ?? currentProjects;
  // Only the sections the layout shows count: a hidden Experience with
  // three roles is still "nothing here" to a visitor.
  const sectionCount: Record<PortfolioWidgetId, number> = {
    clubs: clubsCount,
    working_on: currentProjects.length,
    experience: workExperience.length,
    skills: skills.length,
    resume: resumePortfolio.length,
  };
  // The owner's Clubs always draws (hidden or not, see portfolioWidgetOrder),
  // so for them "empty" means the other sections, and the prompt goes under
  // Clubs, the way it sat under the Clubs card when that was above the tabs.
  const rest = isVisitor ? order : order.filter((id) => id !== "clubs");
  const allEmpty = rest.every((id) => sectionCount[id] === 0);
  if (allEmpty) {
    if (isVisitor) {
      return (
        <EmptyTab
          title="Nothing here yet"
          body={`${ownerName} hasn't added projects, experience, skills, or a resume yet.`}
        />
      );
    }
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
        {order.includes("clubs") ? clubs : null}
        {rest.length === 0 ? (
          // Every other section is hidden. Say so instead of "add a
          // resume", which would send the owner in circles.
          <EmptyTab
            title="All tucked away"
            body="You hid the other Portfolio sections. Tap the pencil, then Layout, to bring them back."
          />
        ) : (
          <EmptyTab
            title="Nothing here yet"
            body="Show what you're working on, where you've worked, or add a resume."
            cta={{ href: "/profile?edit=1", label: "Edit profile →" }}
          />
        )}
      </div>
    );
  }

  // Each sub-section is built once here and painted in the arranged
  // `order` at the bottom. A visitor-empty section is null, and a null
  // inside a keyed Fragment leaves no gap in the column.
  //
  // Visitors only see subsections that have content — empty
  // subsections with owner-instruction copy ("Add roles…") would
  // be confusing on someone else's profile.
  const workingOnSection =
    currentProjects.length > 0 || !isVisitor ? (
        <PortfolioSubsection
          title="Working on"
          action={
            showOwnerEdits && onEditCurrentOn ? (
              <EditPill onClick={onEditCurrentOn} label="Edit" />
            ) : null
          }
        >
          {coItems.length === 0 ? (
            <SubsectionEmpty body="Show what you're building, learning or planning." />
          ) : (
            <div
              ref={currentOnListRef}
              style={{ display: "flex", flexDirection: "column", gap: 6 }}
            >
              {coItems.map((p, i) => (
                <div
                  key={`${p.text}-${i}`}
                  data-row
                  style={{
                    ...projectItemStyle,
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    opacity: coDragIdx === i ? 0.7 : 1,
                    transform: coDragIdx === i ? "scale(1.01)" : "scale(1)",
                    boxShadow:
                      coDragIdx === i
                        ? "0 8px 22px rgba(20,8,40,0.18)"
                        : undefined,
                    transition:
                      coDragIdx === i
                        ? "none"
                        : "transform 160ms ease, opacity 160ms ease",
                  }}
                >
                  {showOwnerEdits ? (
                    <DragHandleButton
                      onPointerDown={coHandlers.start(i)}
                      onPointerMove={coHandlers.move}
                      onPointerUp={coHandlers.end}
                    />
                  ) : null}
                  <UploadableLogo
                    size={32}
                    rounded="circle"
                    logoUrl={p.logoUrl ?? undefined}
                    fallbackEmoji={p.icon || "✦"}
                    editable={showOwnerEdits}
                    onPick={(file) =>
                      onUploadCurrentOnLogo
                        ? onUploadCurrentOnLogo(i, file)
                        : Promise.resolve(false)
                    }
                  />
                  <span style={{ fontSize: 14, lineHeight: 1.4, flex: 1 }}>
                    {p.text}
                  </span>
                </div>
              ))}
            </div>
          )}
        </PortfolioSubsection>
      ) : null;

  const experienceSection =
    workExperience.length > 0 || !isVisitor ? (
      <PortfolioSubsection
        title="Experience"
        action={
          showOwnerEdits && onEditExperience ? (
            <EditPill onClick={onEditExperience} label="Edit" />
          ) : null
        }
      >
        {expItems.length === 0 ? (
          <SubsectionEmpty body="Add roles, internships, and side gigs from your profile editor." />
        ) : (
          <div
            ref={expListRef}
            style={{ display: "flex", flexDirection: "column", gap: 14 }}
          >
            {expItems.map((w, i) => (
              <div
                key={`${w.title}-${i}`}
                data-row
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  gap: 10,
                  padding: showOwnerEdits ? 8 : 0,
                  borderRadius: showOwnerEdits ? 12 : 0,
                  background: showOwnerEdits
                    ? "var(--glass)"
                    : "transparent",
                  border: showOwnerEdits
                    ? "1px solid rgba(var(--scrim-rgb),0.06)"
                    : "none",
                  opacity: expDragIdx === i ? 0.7 : 1,
                  transform: expDragIdx === i ? "scale(1.01)" : "scale(1)",
                  boxShadow:
                    expDragIdx === i
                      ? "0 12px 28px rgba(20,8,40,0.18)"
                      : "none",
                  transition:
                    expDragIdx === i
                      ? "none"
                      : "transform 160ms ease, opacity 160ms ease",
                }}
              >
                {showOwnerEdits ? (
                  <DragHandleButton
                    onPointerDown={expHandlers.start(i)}
                    onPointerMove={expHandlers.move}
                    onPointerUp={expHandlers.end}
                  />
                ) : null}
                <UploadableLogo
                  size={40}
                  rounded="square"
                  logoUrl={w.logoUrl ?? undefined}
                  editable={showOwnerEdits}
                  onPick={(file) =>
                    onUploadExperienceLogo
                      ? onUploadExperienceLogo(i, file)
                      : Promise.resolve(false)
                  }
                />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 14, fontWeight: 700 }}>
                    {w.title ?? "—"}
                  </div>
                  <div style={{ fontSize: 12, color: "var(--ink-muted)" }}>
                    {[w.company, w.dates, w.location]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                  {w.description ? (
                    <div
                      style={{
                        fontSize: 13,
                        color: "var(--ink-2)",
                        marginTop: 4,
                        lineHeight: 1.5,
                      }}
                    >
                      {w.description}
                    </div>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </PortfolioSubsection>
      ) : null;

  const resumeSection =
    resumePortfolio.length > 0 || !isVisitor ? (
      <PortfolioSubsection
        title="Resume"
        action={
          showOwnerEdits && onPickResume ? (
            <EditPill
              onClick={onPickResume}
              label={
                uploadingResume
                  ? "Uploading…"
                  : resumePortfolio.length === 0
                    ? "Upload"
                    : resumePortfolio.length >= 3
                      ? "Max 3"
                      : "Add"
              }
              disabled={!!uploadingResume || resumePortfolio.length >= 3}
            />
          ) : null
        }
      >
        {resumePortfolio.length === 0 ? (
          <SubsectionEmpty body="Add a PDF or an image of your work." />
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {resumePortfolio.map((r, i) => (
              <div
                key={`${r.url}-${i}`}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 12,
                  padding: "10px 12px 10px 14px",
                  background: "var(--paper)",
                  border: "1px solid var(--hairline)",
                  borderRadius: 14,
                  color: "var(--charcoal)",
                }}
              >
                <button
                  type="button"
                  onClick={() => onOpenDoc(r, i)}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    display: "flex",
                    alignItems: "center",
                    gap: 12,
                    padding: 0,
                    background: "transparent",
                    border: "none",
                    color: "inherit",
                    cursor: "pointer",
                    textAlign: "left",
                    fontFamily: "inherit",
                    WebkitTapHighlightColor: "transparent",
                  }}
                >
                  <span
                    style={{
                      width: 36,
                      height: 36,
                      borderRadius: 10,
                      background: "var(--tag-bg)",
                      color: "#FF5C35",
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      flexShrink: 0,
                    }}
                    aria-hidden
                  >
                    <IconResume />
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 700 }}>
                      {r.name ?? "Resume"}
                    </div>
                    <div style={{ fontSize: 12, color: "var(--ink-muted)" }}>
                      {(r.type ?? "file").toUpperCase()} · tap to open in viewer
                    </div>
                  </div>
                  <span
                    aria-hidden
                    style={{
                      color: "var(--ink-muted)",
                      fontSize: 18,
                      lineHeight: 1,
                      flexShrink: 0,
                    }}
                  >
                    ›
                  </span>
                </button>
                {showOwnerEdits && onDeleteDoc ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (
                        typeof window !== "undefined" &&
                        !window.confirm(`Remove "${r.name ?? "Resume"}"?`)
                      ) {
                        return;
                      }
                      onDeleteDoc(i);
                    }}
                    aria-label="Remove document"
                    style={{
                      width: 30,
                      height: 30,
                      borderRadius: 999,
                      border: "1px solid rgba(192,57,43,0.22)",
                      background: "rgba(192,57,43,0.06)",
                      color: "var(--tag-ink)",
                      fontSize: 16,
                      lineHeight: 1,
                      cursor: "pointer",
                      flexShrink: 0,
                      WebkitTapHighlightColor: "transparent",
                    }}
                  >
                    ×
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </PortfolioSubsection>
      ) : null;

  // Skills used to live only in the header's tag row (merged with the
  // interest tags, capped at 8). That row stays; this section is what
  // lets `skills` be moved and hidden like the other three. No phone
  // editor yet, so the owner's empty copy points at the desktop.
  const skillsSection =
    skills.length > 0 || !isVisitor ? (
      <PortfolioSubsection title="Skills">
        {skills.length === 0 ? (
          <SubsectionEmpty body="Add skills from your profile on a computer — they show up here." />
        ) : (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {skills.map((s, i) => (
              <span key={`${s}-${i}`} style={skillChipStyle}>
                {s}
              </span>
            ))}
          </div>
        )}
      </PortfolioSubsection>
    ) : null;

  const sections: Record<PortfolioWidgetId, React.ReactNode> = {
    clubs,
    working_on: workingOnSection,
    experience: experienceSection,
    skills: skillsSection,
    resume: resumeSection,
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
      {order.map((id) => (
        <Fragment key={id}>{sections[id]}</Fragment>
      ))}
    </div>
  );
}

/** A skill in the Skills sub-section. Paper chip in the C0 inks — the
 *  coral tag look is the header row's, and these sit under it. */
const skillChipStyle: React.CSSProperties = {
  fontFamily: "DM Sans, sans-serif",
  fontSize: 12.5,
  fontWeight: 600,
  padding: "6px 12px",
  borderRadius: 999,
  background: "var(--paper)",
  border: "1px solid var(--hairline)",
  color: "var(--charcoal)",
  boxShadow: "var(--card-shadow)",
};

function PortfolioSubsection({
  title,
  children,
  action,
}: {
  title: string;
  children: React.ReactNode;
  /** Optional trailing widget rendered to the right of the title — used
   *  for owner-only Edit / Upload buttons. */
  action?: React.ReactNode;
}) {
  return (
    <div>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          marginBottom: 10,
        }}
      >
        <div
          style={{
            fontFamily: "Fraunces, serif",
            fontSize: 14,
            fontWeight: 800,
            letterSpacing: "-0.2px",
            color: "var(--charcoal)",
          }}
        >
          {title}
        </div>
        {action}
      </div>
      {children}
    </div>
  );
}

/** Owner-only pill button rendered to the right of each portfolio
 *  subsection title. Opens the relevant editor sheet (or fires a file
 *  picker for resume). */
function EditPill({
  onClick,
  label,
  disabled = false,
}: {
  onClick: () => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="vibe-press"
      style={{
        padding: "4px 10px",
        borderRadius: 999,
        border: "1px solid rgba(var(--scrim-rgb),0.12)",
        background: disabled ? "rgba(var(--scrim-rgb),0.05)" : "var(--paper-70)",
        color: "var(--charcoal)",
        fontFamily: "DM Sans, sans-serif",
        fontSize: 11.5,
        fontWeight: 700,
        cursor: disabled ? "default" : "pointer",
        WebkitTapHighlightColor: "transparent",
        opacity: disabled ? 0.65 : 1,
      }}
    >
      {label}
    </button>
  );
}

function SubsectionEmpty({ body }: { body: string }) {
  return (
    <p
      style={{
        fontSize: 13,
        color: "var(--ink-muted)",
        margin: 0,
        lineHeight: 1.5,
        padding: "12px 14px",
        background: "var(--glass-70)",
        border: "1px dashed rgba(var(--scrim-rgb),0.12)",
        borderRadius: 12,
      }}
    >
      {body}
    </p>
  );
}

// ---------------------------------------------------------------------------
// Portfolio editor sheets
// ---------------------------------------------------------------------------

/** Full-screen vaul drawer (slides in from the right) for editing the
 *  Experience subsection. Each row is a card with the six WorkExp
 *  fields; add/remove inline; one Save round-trips the whole array
 *  through /api/me/profile-sync via the parent's onSave callback. */
function ExperienceEditSheet({
  initial,
  initialManualOrder,
  onClose,
  onSave,
}: {
  initial: WorkExp[];
  /** Carries the current `users.work_order_manual` so we don't flip it
   *  on first save if the user only edited a field (not the order). */
  initialManualOrder: boolean;
  onClose: () => void;
  onSave: (items: WorkExp[], manualOrder: boolean) => Promise<boolean>;
}) {
  const [items, setItems] = useState<WorkExp[]>(() =>
    initial.map((w) => ({ ...w })),
  );
  // Flips to true the moment the user drags / arrows a row. Once true
  // we send work_order_manual=true so subsequent server-side sorts
  // don't undo their order on the next render.
  const [orderTouched, setOrderTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Index of the card currently being touch-dragged, or null. Used to
  // dim the source card and suppress its hit-testing.
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const dragRef = useRef<{ idx: number; pointerId: number } | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const update = (i: number, patch: Partial<WorkExp>) => {
    setItems((prev) => prev.map((w, j) => (j === i ? { ...w, ...patch } : w)));
  };
  const remove = (i: number) => {
    setItems((prev) => prev.filter((_, j) => j !== i));
  };
  const add = () => {
    setItems((prev) => [
      ...prev,
      { title: "", company: "", dates: "", location: "", description: "" },
    ]);
  };
  const move = (i: number, dir: -1 | 1) => {
    setItems((prev) => {
      const j = i + dir;
      if (j < 0 || j >= prev.length) return prev;
      const next = prev.slice();
      [next[i], next[j]] = [next[j]!, next[i]!];
      return next;
    });
    setOrderTouched(true);
  };

  // Touch / mouse drag-to-reorder. Drag handle calls dragStart with its
  // index; pointer moves on the handle resize the array in real time
  // based on which card's vertical midpoint the pointer crosses. Single
  // listener on the handle thanks to pointer capture, so the gesture
  // works even when the pointer leaves the handle's box (which it will
  // immediately, since cards are bigger than the handle).
  const dragStart = useCallback((i: number, e: React.PointerEvent) => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = { idx: i, pointerId: e.pointerId };
    setDragIndex(i);
  }, []);
  const dragMove = useCallback((e: React.PointerEvent) => {
    const info = dragRef.current;
    const list = listRef.current;
    if (!info || !list) return;
    const cards = list.querySelectorAll<HTMLDivElement>("[data-exp-card]");
    let target = info.idx;
    cards.forEach((el, idx) => {
      const r = el.getBoundingClientRect();
      const mid = r.top + r.height / 2;
      if (idx < info.idx && e.clientY < mid && idx < target) target = idx;
      else if (idx > info.idx && e.clientY > mid && idx > target) target = idx;
    });
    if (target !== info.idx) {
      setItems((prev) => {
        const next = prev.slice();
        const [moved] = next.splice(info.idx, 1);
        if (moved) next.splice(target, 0, moved);
        return next;
      });
      setOrderTouched(true);
      info.idx = target;
      setDragIndex(target);
    }
  }, []);
  const dragEnd = useCallback(() => {
    dragRef.current = null;
    setDragIndex(null);
  }, []);

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    setError(null);
    // Drop rows that are completely empty so a stray "+ Add" doesn't
    // persist an empty entry.
    const cleaned = items.filter((w) => {
      const fields = [w.title, w.company, w.dates, w.location, w.description];
      return fields.some((f) => (f ?? "").trim().length > 0);
    });
    // Preserve the existing manual-order flag unless the user explicitly
    // reordered this session. (orderTouched OR they already had it on.)
    const manualOrder = initialManualOrder || orderTouched;
    const ok = await onSave(cleaned, manualOrder);
    if (!ok) {
      setError("Couldn't save — try again.");
      setSaving(false);
    }
    // On success, parent closes the sheet — no need to setSaving(false).
  };

  return (
    <PortfolioEditorShell
      title="Edit experience"
      onClose={onClose}
      onSave={handleSave}
      saving={saving}
      error={error}
    >
      <div
        ref={listRef}
        style={{ display: "flex", flexDirection: "column", gap: 14 }}
      >
        {items.length === 0 ? (
          <div
            style={{
              padding: "16px",
              borderRadius: 12,
              background: "var(--glass-70)",
              border: "1px dashed rgba(var(--scrim-rgb),0.12)",
              color: "var(--ink-muted)",
              fontFamily: "DM Sans, sans-serif",
              fontSize: 13.5,
              textAlign: "center",
            }}
          >
            No experience added yet. Tap &ldquo;Add role&rdquo; below to start.
          </div>
        ) : (
          items.map((w, i) => (
            <ExperienceCard
              key={i}
              w={w}
              onChange={(patch) => update(i, patch)}
              onRemove={() => remove(i)}
              onMoveUp={i > 0 ? () => move(i, -1) : undefined}
              onMoveDown={i < items.length - 1 ? () => move(i, +1) : undefined}
              onDragStart={(e) => dragStart(i, e)}
              onDragMove={dragMove}
              onDragEnd={dragEnd}
              dragging={dragIndex === i}
              index={i}
            />
          ))
        )}

        <button
          type="button"
          onClick={add}
          disabled={items.length >= 15}
          style={{
            padding: "12px",
            borderRadius: 14,
            border: "1px dashed rgba(var(--scrim-rgb),0.22)",
            background: "var(--paper-40)",
            color: "var(--charcoal)",
            fontFamily: "DM Sans, sans-serif",
            fontSize: 14,
            fontWeight: 700,
            cursor: items.length >= 15 ? "default" : "pointer",
            opacity: items.length >= 15 ? 0.5 : 1,
            WebkitTapHighlightColor: "transparent",
          }}
        >
          + Add role
        </button>
        {items.length >= 15 ? (
          <div
            style={{
              fontSize: 11.5,
              color: "var(--ink-muted)",
              textAlign: "center",
            }}
          >
            Maximum of 15 roles.
          </div>
        ) : null}
      </div>
    </PortfolioEditorShell>
  );
}

function ExperienceCard({
  w,
  onChange,
  onRemove,
  onMoveUp,
  onMoveDown,
  onDragStart,
  onDragMove,
  onDragEnd,
  dragging,
  index,
}: {
  w: WorkExp;
  onChange: (patch: Partial<WorkExp>) => void;
  onRemove: () => void;
  /** undefined when the card is already at the top edge. */
  onMoveUp?: () => void;
  /** undefined when the card is already at the bottom edge. */
  onMoveDown?: () => void;
  /** Drag handle pointer callbacks. Sheet wires these to a custom
   *  touch-based reorder that hit-tests siblings to find the drop
   *  target. setPointerCapture in onPointerDown keeps the gesture
   *  glued to the handle even when the finger leaves its box. */
  onDragStart?: (e: React.PointerEvent) => void;
  onDragMove?: (e: React.PointerEvent) => void;
  onDragEnd?: () => void;
  /** True while this card is the active drag source — fades it so
   *  the list reads as "this is where you dropped from". */
  dragging?: boolean;
  index: number;
}) {
  return (
    <div
      data-exp-card
      style={{
        padding: 12,
        borderRadius: 14,
        background: "rgba(255,253,248,0.92)",
        border: "1px solid rgba(28,28,30,0.06)",
        boxShadow: dragging
          ? "0 12px 28px rgba(20,8,40,0.18)"
          : "inset 0 1px 0 rgba(255,255,255,0.7)",
        display: "flex",
        flexDirection: "column",
        gap: 8,
        opacity: dragging ? 0.7 : 1,
        transform: dragging ? "scale(1.01)" : "scale(1)",
        transition: dragging ? "none" : "transform 160ms ease, opacity 160ms ease",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          marginBottom: 2,
        }}
      >
        <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
          {onDragStart ? (
            <button
              type="button"
              aria-label="Drag to reorder"
              onPointerDown={onDragStart}
              onPointerMove={onDragMove}
              onPointerUp={onDragEnd}
              onPointerCancel={onDragEnd}
              style={{
                width: 26,
                height: 22,
                padding: 0,
                borderRadius: 8,
                border: "1px solid rgba(28,28,30,0.12)",
                background: "rgba(255,255,255,0.7)",
                color: "#5C5853",
                cursor: "grab",
                touchAction: "none",
                WebkitTapHighlightColor: "transparent",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                lineHeight: 1,
              }}
            >
              <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden>
                <circle cx="4.5" cy="3.5" r="1.1" fill="currentColor" />
                <circle cx="9.5" cy="3.5" r="1.1" fill="currentColor" />
                <circle cx="4.5" cy="7"   r="1.1" fill="currentColor" />
                <circle cx="9.5" cy="7"   r="1.1" fill="currentColor" />
                <circle cx="4.5" cy="10.5" r="1.1" fill="currentColor" />
                <circle cx="9.5" cy="10.5" r="1.1" fill="currentColor" />
              </svg>
            </button>
          ) : null}
          <span
            style={{
              fontFamily: "DM Sans, sans-serif",
              fontSize: 10.5,
              fontWeight: 800,
              letterSpacing: "0.12em",
              textTransform: "uppercase",
              color: MUTED_ON_LIGHT,
            }}
          >
            Role {index + 1}
          </span>
        </div>
        <div style={{ display: "inline-flex", gap: 6 }}>
          <ReorderButton
            onClick={onMoveUp}
            disabled={!onMoveUp}
            label="Move up"
            arrow="↑"
          />
          <ReorderButton
            onClick={onMoveDown}
            disabled={!onMoveDown}
            label="Move down"
            arrow="↓"
          />
          <button
            type="button"
            onClick={onRemove}
            aria-label="Remove role"
            style={{
              padding: "3px 9px",
              borderRadius: 999,
              border: "1px solid rgba(192,57,43,0.22)",
              background: "rgba(192,57,43,0.06)",
              color: "#B83A1A",
              fontFamily: "DM Sans, sans-serif",
              fontSize: 11,
              fontWeight: 700,
              cursor: "pointer",
              WebkitTapHighlightColor: "transparent",
            }}
          >
            Remove
          </button>
        </div>
      </div>
      <SheetInput
        label="Title"
        value={w.title ?? ""}
        onChange={(v) => onChange({ title: v })}
        placeholder="Software Engineering Intern"
      />
      <SheetInput
        label="Company"
        value={w.company ?? ""}
        onChange={(v) => onChange({ company: v })}
        placeholder="Acme Corp"
      />
      <SheetInput
        label="Dates"
        value={w.dates ?? ""}
        onChange={(v) => onChange({ dates: v })}
        placeholder="Jun 2024 – Aug 2024"
      />
      <SheetInput
        label="Location"
        value={w.location ?? ""}
        onChange={(v) => onChange({ location: v })}
        placeholder="Indianapolis, IN"
      />
      <SheetTextarea
        label="Description"
        value={w.description ?? ""}
        onChange={(v) => onChange({ description: v })}
        placeholder="What you did, what you shipped, what you learned…"
        rows={3}
      />
      <SheetInput
        label="Logo URL (optional)"
        value={w.logoUrl ?? ""}
        onChange={(v) => onChange({ logoUrl: v })}
        placeholder="https://…/logo.png"
      />
    </div>
  );
}

/** Full-screen editor for the Working-on subsection — a list of small
 *  rows with just an icon + text input. Same shell as experience. */
function WorkingOnEditSheet({
  initial,
  onClose,
  onSave,
}: {
  initial: CurrentProject[];
  onClose: () => void;
  onSave: (items: CurrentProject[]) => Promise<boolean>;
}) {
  const [items, setItems] = useState<CurrentProject[]>(() =>
    initial.map((p) => ({ ...p })),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const update = (i: number, patch: Partial<CurrentProject>) => {
    setItems((prev) => prev.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  };
  const remove = (i: number) => {
    setItems((prev) => prev.filter((_, j) => j !== i));
  };
  const add = () => {
    setItems((prev) => [...prev, { icon: "✦", text: "" }]);
  };

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    setError(null);
    const cleaned = items.filter((p) => (p.text ?? "").trim().length > 0);
    const ok = await onSave(cleaned);
    if (!ok) {
      setError("Couldn't save — try again.");
      setSaving(false);
    }
  };

  return (
    <PortfolioEditorShell
      title="Working on"
      onClose={onClose}
      onSave={handleSave}
      saving={saving}
      error={error}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {items.length === 0 ? (
          <div
            style={{
              padding: "16px",
              borderRadius: 12,
              background: "var(--glass-70)",
              border: "1px dashed rgba(var(--scrim-rgb),0.12)",
              color: "var(--ink-muted)",
              fontFamily: "DM Sans, sans-serif",
              fontSize: 13.5,
              textAlign: "center",
            }}
          >
            Add what you&apos;re building or learning right now.
          </div>
        ) : (
          items.map((p, i) => (
            <div
              key={i}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: 8,
                borderRadius: 12,
                background: "rgba(255,253,248,0.92)",
                border: "1px solid rgba(28,28,30,0.06)",
                // A light row in Night until a token exists for this glass;
                // its inputs inherit, so pin the Light ink.
                color: "#1C1C1E",
              }}
            >
              <input
                type="text"
                // Deliberately larger than the phone 16px input rule.
                data-keep-font
                value={p.icon ?? ""}
                onChange={(e) => update(i, { icon: e.target.value })}
                placeholder="✦"
                maxLength={12}
                style={{
                  width: 44,
                  textAlign: "center",
                  padding: "8px 4px",
                  borderRadius: 8,
                  border: "1px solid rgba(28,28,30,0.10)",
                  background: "#fff",
                  fontSize: 18,
                  outline: "none",
                  flexShrink: 0,
                }}
              />
              <input
                type="text"
                value={p.text ?? ""}
                onChange={(e) => update(i, { text: e.target.value })}
                placeholder="Building a campus social network"
                maxLength={160}
                style={{
                  flex: 1,
                  minWidth: 0,
                  padding: "8px 10px",
                  borderRadius: 8,
                  border: "1px solid rgba(28,28,30,0.10)",
                  background: "#fff",
                  fontFamily: "DM Sans, sans-serif",
                  fontSize: 14,
                  outline: "none",
                }}
              />
              <button
                type="button"
                onClick={() => remove(i)}
                aria-label="Remove"
                style={{
                  width: 30,
                  height: 30,
                  borderRadius: 999,
                  border: "1px solid rgba(192,57,43,0.22)",
                  background: "rgba(192,57,43,0.06)",
                  color: "#B83A1A",
                  cursor: "pointer",
                  flexShrink: 0,
                  fontSize: 16,
                  lineHeight: 1,
                  WebkitTapHighlightColor: "transparent",
                }}
              >
                ×
              </button>
            </div>
          ))
        )}

        <button
          type="button"
          onClick={add}
          disabled={items.length >= 10}
          style={{
            padding: "10px",
            borderRadius: 12,
            border: "1px dashed rgba(var(--scrim-rgb),0.22)",
            background: "var(--paper-40)",
            color: "var(--charcoal)",
            fontFamily: "DM Sans, sans-serif",
            fontSize: 14,
            fontWeight: 700,
            cursor: items.length >= 10 ? "default" : "pointer",
            opacity: items.length >= 10 ? 0.5 : 1,
            WebkitTapHighlightColor: "transparent",
          }}
        >
          + Add item
        </button>
        {items.length >= 10 ? (
          <div
            style={{
              fontSize: 11.5,
              color: "var(--ink-muted)",
              textAlign: "center",
            }}
          >
            Maximum of 10 items.
          </div>
        ) : null}
      </div>
    </PortfolioEditorShell>
  );
}

// ---------------------------------------------------------------------------
// "Arrange your profile." — widget order + hidden set
// ---------------------------------------------------------------------------

/** The phone's arrange sheet (plan A, contracts C3). One row per widget
 *  in `order`; ↑ ↓ swap neighbours, the eye toggles `hidden`, Posts is
 *  locked (it's the profile). Save hands the parent the WHOLE document,
 *  sanitized — the route never takes a partial — and the parent's
 *  savePortfolioPatch re-bootstraps so the Portfolio tab follows.
 *  `bioSide` rides along untouched: docking the bio is a desktop column
 *  choice this sheet neither shows nor changes. */
function ArrangeProfileSheet({
  initial,
  counts,
  onClose,
  onSave,
}: {
  initial: ProfileLayout;
  /** How many things each widget holds today, for the status lines. */
  counts: Record<WidgetId, number>;
  onClose: () => void;
  onSave: (layout: ProfileLayout) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState<ProfileLayout>(() => ({
    ...initial,
    order: initial.order.slice(),
    hidden: initial.hidden.slice(),
  }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const move = (id: WidgetId, dir: -1 | 1) =>
    setDraft((d) => ({ ...d, order: moveWidget(d.order, id, dir) }));
  const toggleHidden = (id: WidgetId) =>
    setDraft((d) => ({
      ...d,
      hidden: d.hidden.includes(id)
        ? d.hidden.filter((x) => x !== id)
        : [...d.hidden, id],
    }));
  // The whole default document, bioSide included: "default" means the
  // profile as it ships, on both surfaces.
  const reset = () =>
    setDraft({
      ...DEFAULT_PROFILE_LAYOUT,
      order: DEFAULT_PROFILE_LAYOUT.order.slice(),
      hidden: DEFAULT_PROFILE_LAYOUT.hidden.slice(),
    });
  const atDefault = isDefaultLayout(draft);

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    setError(null);
    const ok = await onSave(sanitizeProfileLayout(draft));
    if (!ok) {
      setError("Couldn't save — try again.");
      setSaving(false);
    }
  };

  return (
    <PortfolioEditorShell
      title="Arrange your profile."
      onClose={onClose}
      onSave={handleSave}
      saving={saving}
      error={error}
      headerSave={false}
      footer={
        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="vibe-arrange-btn"
            style={{
              height: 48,
              borderRadius: 14,
              border: "none",
              background: saving ? "rgba(var(--scrim-rgb),0.25)" : "var(--coral)",
              // While it saves the button is grey, not orange, and keeps
              // its white words as before.
              color: saving ? "#fff" : ON_CORAL,
              fontFamily: "DM Sans, sans-serif",
              fontSize: 15,
              fontWeight: 800,
              cursor: saving ? "default" : "pointer",
              WebkitTapHighlightColor: "transparent",
            }}
          >
            {saving ? "Saving…" : "Save"}
          </button>
          <button
            type="button"
            onClick={reset}
            disabled={saving || atDefault}
            className="vibe-arrange-btn"
            style={{
              height: 44,
              border: "none",
              background: "transparent",
              color: atDefault ? "var(--ink-muted)" : "var(--ink-2)",
              fontFamily: "DM Sans, sans-serif",
              fontSize: 13,
              fontWeight: 700,
              cursor: saving || atDefault ? "default" : "pointer",
              WebkitTapHighlightColor: "transparent",
            }}
          >
            Back to the default order
          </button>
        </div>
      }
    >
      <style>{ARRANGE_CSS}</style>
      <p
        style={{
          margin: "0 0 14px",
          fontFamily: "DM Sans, sans-serif",
          fontSize: 13,
          lineHeight: 1.5,
          color: "var(--ink-2)",
        }}
      >
        Up and down set the order. The eye hides a section from everyone
        but you.
      </p>
      <div role="list" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {draft.order.map((id, i) => {
          const hidden = draft.hidden.includes(id);
          return (
            <ArrangeRow
              key={id}
              id={id}
              hidden={hidden}
              status={widgetStatusLine(id, hidden, counts[id])}
              canUp={i > 0}
              canDown={i < draft.order.length - 1}
              onMove={(dir) => move(id, dir)}
              onToggle={() => toggleHidden(id)}
            />
          );
        })}
      </div>
    </PortfolioEditorShell>
  );
}

/** One widget in the Arrange sheet: dot · name + status · ↑ ↓ · eye (a
 *  lock on Posts). Hidden rows go dashed at 75%. Every control is a real
 *  44px button; the eye is a toggle whose pressed state means "shown",
 *  so its label never has to flip. */
function ArrangeRow({
  id,
  hidden,
  status,
  canUp,
  canDown,
  onMove,
  onToggle,
}: {
  id: WidgetId;
  hidden: boolean;
  status: string;
  canUp: boolean;
  canDown: boolean;
  onMove: (dir: -1 | 1) => void;
  onToggle: () => void;
}) {
  const label = WIDGET_LABEL[id];
  const locked = id === "posts";
  const glyphStyle: React.CSSProperties = {
    width: 44,
    height: 44,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  };
  return (
    <div
      role="listitem"
      style={{
        display: "flex",
        alignItems: "center",
        gap: 4,
        padding: "8px 8px 8px 12px",
        borderRadius: 14,
        background: "var(--paper)",
        border: hidden
          ? "1px dashed rgba(var(--scrim-rgb),0.22)"
          : "1px solid var(--hairline)",
        boxShadow: hidden ? "none" : "var(--card-shadow)",
        opacity: hidden ? 0.75 : 1,
      }}
    >
      <span
        aria-hidden
        style={{
          width: 7,
          height: 7,
          borderRadius: 999,
          background: WIDGET_DOT[id],
          flexShrink: 0,
          marginRight: 6,
        }}
      />
      <div style={{ flex: 1, minWidth: 0, marginRight: 4 }}>
        <div
          style={{
            fontFamily: "DM Sans, sans-serif",
            fontSize: 14,
            fontWeight: 700,
            lineHeight: 1.3,
            color: "var(--charcoal)",
          }}
        >
          {label}
        </div>
        {/* One line on most phones; the Posts line ("Always shown. It's
            the profile.") wraps to two at 375px rather than truncate. */}
        <div
          style={{
            fontFamily: "DM Sans, sans-serif",
            fontSize: 12,
            lineHeight: 1.3,
            color: "var(--ink-muted)",
          }}
        >
          {status}
        </div>
      </div>
      <ReorderButton
        large
        onClick={() => onMove(-1)}
        disabled={!canUp}
        label={`Move ${label} up`}
        arrow="↑"
      />
      <ReorderButton
        large
        onClick={() => onMove(1)}
        disabled={!canDown}
        label={`Move ${label} down`}
        arrow="↓"
      />
      {locked ? (
        <span
          role="img"
          aria-label="Always shown"
          title="Always shown"
          style={{ ...glyphStyle, color: "var(--ink-muted)" }}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <rect x="5" y="11" width="14" height="10" rx="2.5" />
            <path d="M8 11V8a4 4 0 0 1 8 0v3" />
          </svg>
        </span>
      ) : (
        <button
          type="button"
          onClick={onToggle}
          // The label names the action, like the desktop strip's eye.
          aria-label={hidden ? `Show ${label}` : `Hide ${label}`}
          className="vibe-arrange-btn"
          style={{
            ...glyphStyle,
            padding: 0,
            borderRadius: 999,
            border: "1px solid rgba(var(--scrim-rgb),0.12)",
            background: hidden ? "rgba(var(--scrim-rgb),0.04)" : "var(--paper)",
            color: hidden ? "var(--ink-muted)" : "var(--charcoal)",
            cursor: "pointer",
            WebkitTapHighlightColor: "transparent",
          }}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z" />
            <circle cx="12" cy="12" r="3" />
            {hidden ? <path d="M4 4l16 16" /> : null}
          </svg>
        </button>
      )}
    </div>
  );
}

/** Focus ring for the sheet's buttons (C0: coral outline). Inline styles
 *  can't say :focus-visible, so a class does, the way RollingStrip's
 *  STRIP_CSS does for its chips. */
const ARRANGE_CSS = `
.vibe-arrange-btn:focus-visible { outline: 2px solid var(--coral); outline-offset: 2px; }
`;

/** Shared chrome for portfolio editor sheets — vaul drawer with a
 *  cancel/save top bar and a scrolling body. Avoids reimplementing
 *  the shell in each editor. */
function PortfolioEditorShell({
  title,
  onClose,
  onSave,
  saving,
  error,
  children,
  footer,
  headerSave = true,
}: {
  title: string;
  onClose: () => void;
  onSave: () => void;
  saving: boolean;
  error: string | null;
  children: React.ReactNode;
  /** Optional pinned strip under the scrolling body (the Arrange sheet
   *  keeps its Save down there, thumb-reachable, with the reset link). */
  footer?: React.ReactNode;
  /** false = no Save pill in the top bar (the footer carries it instead);
   *  a spacer keeps the title centred. */
  headerSave?: boolean;
}) {
  return (
    <Drawer.Root
      open
      direction="right"
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
    >
      <Drawer.Portal>
        <Drawer.Overlay
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.42)",
            // Above the tab bar (z 9988), which this page keeps on screen.
            zIndex: 10000,
          }}
        />
        <Drawer.Content
          aria-describedby={undefined}
          style={{
            position: "fixed",
            top: 0,
            right: 0,
            bottom: 0,
            width: "100%",
            background: "var(--cream)",
            display: "flex",
            flexDirection: "column",
            zIndex: 10001,
            outline: "none",
          }}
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
            {title}
          </Drawer.Title>

          <header
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              padding:
                "calc(env(safe-area-inset-top, 0px) + 10px) 14px 10px",
              background: "rgba(250, 247, 242, 0.92)",
              backdropFilter: "blur(12px)",
              WebkitBackdropFilter: "blur(12px)",
              borderBottom: "1px solid rgba(28,28,30,0.06)",
              flexShrink: 0,
            }}
          >
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              style={{
                padding: "6px 12px",
                borderRadius: 999,
                border: "1px solid rgba(28,28,30,0.10)",
                background: "rgba(255,255,255,0.7)",
                color: "#1C1C1E",
                fontFamily: "DM Sans, sans-serif",
                fontSize: 13,
                fontWeight: 600,
                cursor: saving ? "default" : "pointer",
                opacity: saving ? 0.5 : 1,
              }}
            >
              Cancel
            </button>
            <span
              style={{
                fontFamily: "Fraunces, serif",
                fontSize: 16,
                fontWeight: 800,
                color: "#1C1C1E",
              }}
            >
              {title}
            </span>
            {headerSave ? (
              <button
                type="button"
                onClick={onSave}
                disabled={saving}
                style={{
                  padding: "6px 14px",
                  borderRadius: 999,
                  border: "none",
                  background: saving ? "rgba(28,28,30,0.25)" : "#FF5C35",
                  // Grey while it saves, with its white words as before.
                  color: saving ? "#fff" : ON_CORAL,
                  fontFamily: "DM Sans, sans-serif",
                  fontSize: 13,
                  fontWeight: 800,
                  cursor: saving ? "default" : "pointer",
                  WebkitTapHighlightColor: "transparent",
                }}
              >
                {saving ? "Saving…" : "Save"}
              </button>
            ) : (
              // Same footprint as the Cancel pill, so the title stays centred.
              <span aria-hidden style={{ display: "inline-block", minWidth: 66 }} />
            )}
          </header>

          {error ? (
            <div
              role="alert"
              style={{
                margin: "10px 14px 0",
                padding: "10px 12px",
                borderRadius: 12,
                background: "rgba(192,57,43,0.08)",
                border: "1px solid rgba(192,57,43,0.22)",
                color: "var(--tag-ink)",
                fontFamily: "DM Sans, sans-serif",
                fontSize: 12.5,
                fontWeight: 600,
              }}
            >
              {error}
            </div>
          ) : null}

          <div
            style={{
              flex: 1,
              overflowY: "auto",
              WebkitOverflowScrolling: "touch",
              // Generous bottom padding so the "+ Add" button (last
              // child of the list) clears the safe-area inset AND
              // leaves enough headroom that iOS Safari's rubber-band
              // bounce doesn't yank the user back past it. 80px was
              // the magic number after testing — anything tighter and
              // a fast scroll-to-bottom flicks the button under the
              // bounce.
              padding:
                "14px 14px calc(80px + env(safe-area-inset-bottom, 0px))",
              // Prevent the body's overscroll from chaining up into
              // vaul's drawer drag (which on direction="right" would
              // try to treat upward overscroll as a close gesture on
              // some Safari builds).
              overscrollBehavior: "contain",
            }}
          >
            {children}
          </div>
          {footer ? (
            <div
              style={{
                flexShrink: 0,
                padding: "10px 14px calc(12px + env(safe-area-inset-bottom, 0px))",
                borderTop: "1px solid var(--hairline)",
                background: "var(--cream)",
              }}
            >
              {footer}
            </div>
          ) : null}
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}

/** Avatar-style logo slot with an orange-camera upload overlay when in
 *  edit mode. Matches the profile-pic upload affordance. Renders the
 *  uploaded image when set, the emoji icon as a fallback, then a
 *  generic glyph when neither is present. */
function UploadableLogo({
  size = 40,
  rounded = "square", // "square" for orgs/companies, "circle" for projects
  logoUrl,
  fallbackEmoji,
  editable,
  onPick,
}: {
  size?: number;
  rounded?: "square" | "circle";
  logoUrl?: string | null;
  fallbackEmoji?: string;
  /** When true, tapping the slot opens a file picker. */
  editable: boolean;
  /** Called with the picked file. Returns when the upload + save round
   *  trip completes so the slot can clear its loading state. */
  onPick?: (file: File) => Promise<boolean>;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const radius = rounded === "circle" ? 999 : 12;
  const handleClick = () => {
    if (!editable || uploading) return;
    inputRef.current?.click();
  };
  const handleChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !onPick) return;
    setUploading(true);
    try {
      await onPick(file);
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };
  return (
    <div
      style={{
        position: "relative",
        width: size,
        height: size,
        flexShrink: 0,
      }}
    >
      <button
        type="button"
        onClick={handleClick}
        disabled={!editable || uploading}
        aria-label={editable ? "Upload logo" : undefined}
        style={{
          width: size,
          height: size,
          borderRadius: radius,
          background: logoUrl
            ? `url(${logoUrl}) center/cover`
            : "var(--cream)",
          border: "1px solid var(--hairline)",
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          padding: 0,
          color: "var(--charcoal)",
          fontFamily: "DM Sans, sans-serif",
          fontSize: Math.round(size * 0.45),
          cursor: editable && !uploading ? "pointer" : "default",
          opacity: uploading ? 0.55 : 1,
          WebkitTapHighlightColor: "transparent",
        }}
      >
        {!logoUrl ? fallbackEmoji ?? "✦" : null}
      </button>
      {editable ? (
        <>
          <input
            ref={inputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            onChange={handleChange}
            style={{ display: "none" }}
          />
          {/* Orange camera badge — same pattern as the profile avatar.
              pointer-events: none so the click falls through to the
              underlying button. */}
          <span
            aria-hidden
            style={{
              position: "absolute",
              bottom: -2,
              right: -2,
              width: Math.round(size * 0.5),
              height: Math.round(size * 0.5),
              borderRadius: 999,
              background: "#FF5C35",
              border: "2px solid var(--cream)",
              color: ON_CORAL,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              boxShadow: "0 2px 6px rgba(255,92,53,0.32)",
              pointerEvents: "none",
            }}
          >
            <svg
              width={Math.round(size * 0.26)}
              height={Math.round(size * 0.26)}
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
            >
              <path d="M2 5.5h2L5.5 4h5L12 5.5h2v7H2z" />
              <circle cx="8" cy="9" r="2.2" />
            </svg>
          </span>
        </>
      ) : null}
    </div>
  );
}

/** Small 6-dot drag handle button. Used in the inline Portfolio reorder
 *  (read-pane drag handles when editMode is on). Caller wires
 *  pointer events; we just paint the icon + handle styles. */
function DragHandleButton({
  onPointerDown,
  onPointerMove,
  onPointerUp,
}: {
  onPointerDown: (e: React.PointerEvent) => void;
  onPointerMove: (e: React.PointerEvent) => void;
  onPointerUp: () => void;
}) {
  return (
    <button
      type="button"
      aria-label="Drag to reorder"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      style={{
        width: 24,
        height: 28,
        padding: 0,
        marginRight: 2,
        borderRadius: 8,
        border: "1px solid rgba(var(--scrim-rgb),0.10)",
        background: "var(--paper-70)",
        color: "var(--ink-2)",
        cursor: "grab",
        // Suppress native scroll/pan on the handle while the user
        // touches it so the gesture stays ours.
        touchAction: "none",
        WebkitTapHighlightColor: "transparent",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        lineHeight: 1,
      }}
    >
      <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden>
        <circle cx="4.5" cy="3.5" r="1.1" fill="currentColor" />
        <circle cx="9.5" cy="3.5" r="1.1" fill="currentColor" />
        <circle cx="4.5" cy="7" r="1.1" fill="currentColor" />
        <circle cx="9.5" cy="7" r="1.1" fill="currentColor" />
        <circle cx="4.5" cy="10.5" r="1.1" fill="currentColor" />
        <circle cx="9.5" cy="10.5" r="1.1" fill="currentColor" />
      </svg>
    </button>
  );
}

/** Up/down arrow button for ExperienceCard reordering. Renders disabled
 *  (greyed) when the card is at an edge so the user gets visual
 *  feedback instead of a tap doing nothing. */
function ReorderButton({
  onClick,
  disabled,
  label,
  arrow,
  large = false,
}: {
  onClick?: () => void;
  disabled: boolean;
  label: string;
  arrow: "↑" | "↓";
  /** 44×44 thumb target (the Arrange sheet); default is the small pill
   *  that sits in an ExperienceCard's title row. */
  large?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={disabled ? undefined : onClick}
      disabled={disabled}
      aria-label={label}
      className={large ? "vibe-arrange-btn" : undefined}
      style={{
        width: large ? 44 : 26,
        height: large ? 44 : 22,
        padding: 0,
        borderRadius: 999,
        // C0 tokens (the same light values as before; night mode follows).
        border: "1px solid rgba(var(--scrim-rgb),0.12)",
        background: disabled ? "rgba(var(--scrim-rgb),0.04)" : "var(--paper)",
        color: disabled ? "rgba(var(--scrim-rgb),0.32)" : "var(--charcoal)",
        fontFamily: "DM Sans, sans-serif",
        fontSize: large ? 17 : 13,
        fontWeight: 800,
        lineHeight: 1,
        cursor: disabled ? "default" : "pointer",
        WebkitTapHighlightColor: "transparent",
        flexShrink: 0,
      }}
    >
      {arrow}
    </button>
  );
}

function SheetInput({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  return (
    <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <span
        style={{
          fontFamily: "DM Sans, sans-serif",
          fontSize: 11,
          fontWeight: 700,
          letterSpacing: "0.06em",
          textTransform: "uppercase",
          color: MUTED_ON_LIGHT,
        }}
      >
        {label}
      </span>
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        style={{
          padding: "8px 10px",
          borderRadius: 8,
          border: "1px solid rgba(28,28,30,0.10)",
          background: "#fff",
          fontFamily: "DM Sans, sans-serif",
          fontSize: 14,
          color: "#1C1C1E",
          outline: "none",
        }}
      />
    </label>
  );
}

function SheetTextarea({
  label,
  value,
  onChange,
  placeholder,
  rows = 3,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  rows?: number;
}) {
  return (
    <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <span
        style={{
          fontFamily: "DM Sans, sans-serif",
          fontSize: 11,
          fontWeight: 700,
          letterSpacing: "0.06em",
          textTransform: "uppercase",
          color: MUTED_ON_LIGHT,
        }}
      >
        {label}
      </span>
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        rows={rows}
        style={{
          padding: "8px 10px",
          borderRadius: 8,
          border: "1px solid rgba(28,28,30,0.10)",
          background: "#fff",
          fontFamily: "DM Sans, sans-serif",
          fontSize: 14,
          color: "#1C1C1E",
          outline: "none",
          resize: "vertical",
          lineHeight: 1.5,
        }}
      />
    </label>
  );
}

const projectListStyle: React.CSSProperties = {
  listStyle: "none",
  padding: 0,
  margin: 0,
  display: "flex",
  flexDirection: "column",
  gap: 8,
};
const projectItemStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 12,
  padding: "10px 14px",
  background: "var(--cream)",
  border: "1px solid rgba(var(--scrim-rgb),0.06)",
  borderRadius: 12,
  color: "var(--ink-bio)",
};
const projectIconStyle: React.CSSProperties = {
  fontSize: 16,
  flexShrink: 0,
};

function PostFeedSkeleton() {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          style={{
            padding: 14,
            borderRadius: 16,
            background:
              "linear-gradient(180deg, var(--card-hi) 0%, var(--card-lo) 100%)",
            backdropFilter: "blur(20px) saturate(160%)",
            WebkitBackdropFilter: "blur(20px) saturate(160%)",
            border: "1px solid rgba(124,92,252,0.28)",
            boxShadow:
              "inset 0 1px 0 var(--glass-border), 0 6px 18px rgba(124,92,252,0.10)",
            display: "flex",
            flexDirection: "column",
            gap: 10,
          }}
        >
          <div style={{ height: 12, borderRadius: 6, background: "rgba(var(--scrim-rgb),0.06)", width: "85%" }} />
          <div style={{ height: 12, borderRadius: 6, background: "rgba(var(--scrim-rgb),0.06)", width: "60%" }} />
          <div style={{ height: 10, borderRadius: 6, background: "rgba(var(--scrim-rgb),0.04)", width: 60, marginTop: 4 }} />
        </div>
      ))}
    </div>
  );
}

function EmptyTab({
  title,
  body,
  cta,
}: {
  title: string;
  body: string;
  cta?: { href: string; label: string };
}) {
  return (
    <div
      style={{
        padding: "32px 18px",
        textAlign: "center",
        background: "var(--glass-65)",
        border: "1px dashed rgba(var(--scrim-rgb),0.14)",
        borderRadius: 18,
      }}
    >
      <div
        style={{
          fontFamily: "Fraunces, serif",
          fontWeight: 800,
          fontSize: 16,
          color: "var(--charcoal)",
          marginBottom: 6,
        }}
      >
        {title}
      </div>
      <p style={{ fontSize: 13, color: "var(--ink-muted)", margin: 0, lineHeight: 1.5 }}>
        {body}
      </p>
      {cta ? (
        <Link
          href={cta.href}
          style={{
            display: "inline-block",
            marginTop: 14,
            padding: "9px 16px",
            borderRadius: 999,
            background: "#FF5C35",
            color: ON_CORAL,
            fontFamily: "DM Sans, sans-serif",
            fontSize: 12,
            fontWeight: 700,
            textDecoration: "none",
          }}
        >
          {cta.label}
        </Link>
      ) : null}
    </div>
  );
}

// Tab strip icons — small, monochrome, 16px so they sit cleanly above text.
function IconGrid() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden>
      <rect x="1.5" y="1.5" width="4" height="4" stroke="currentColor" strokeWidth="1.3" />
      <rect x="10.5" y="1.5" width="4" height="4" stroke="currentColor" strokeWidth="1.3" />
      <rect x="1.5" y="10.5" width="4" height="4" stroke="currentColor" strokeWidth="1.3" />
      <rect x="10.5" y="10.5" width="4" height="4" stroke="currentColor" strokeWidth="1.3" />
    </svg>
  );
}
function IconResume() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden>
      <rect x="2" y="4" width="12" height="10" rx="2" stroke="currentColor" strokeWidth="1.3" />
      <path d="M6 4V3a1 1 0 011-1h2a1 1 0 011 1v1" stroke="currentColor" strokeWidth="1.3" />
      <path d="M5 8h6M5 11h4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}
function IconRepost() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M2.5 6V5a1.5 1.5 0 0 1 1.5-1.5h7L9.5 2" />
      <path d="M13.5 10v1A1.5 1.5 0 0 1 12 12.5H5l1.5 1.5" />
    </svg>
  );
}
function IconBookmark() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M3.5 2h9v12L8 11l-4.5 3z" />
    </svg>
  );
}

// ---------------------------------------------------------------------------

function FollowButton({
  state,
  busy,
  onTap,
  handle,
}: {
  state: FollowState;
  busy: boolean;
  onTap: () => void;
  /** The visited person's handle: the Message link needs it. */
  handle?: string | null;
}) {
  // Follow / Following ✓ / Follow back / Connected ✓, the same four words
  // on every screen (src/lib/people/follow-label.ts).
  const copy = followButtonFor(state);
  const isFollowing = copy.tap === "unfollow";
  const filled = !isFollowing;
  // Connected: the desktop profile's button becomes "Message" here
  // (profile.html, state-message); the phone does the same, with the
  // connection itself on a quiet line under it (feature report 3, #3).
  const messageFirst = state === "connected" && !!handle;
  const primaryFilled = filled || messageFirst;
  const primary: React.CSSProperties = {
    display: "block",
    width: "100%",
    boxSizing: "border-box",
    textAlign: "center",
    padding: "11px 16px",
    borderRadius: 14,
    background: primaryFilled
      ? copy.tone === "back"
        ? "#FF5C35"
        : "var(--charcoal)"
      : "var(--paper-70)",
    color: primaryFilled ? (copy.tone === "back" ? ON_CORAL : "var(--paper)") : "var(--charcoal)",
    border: primaryFilled
      ? "1px solid rgba(0,0,0,0.06)"
      : "1px solid rgba(var(--scrim-rgb),0.18)",
    fontFamily: "DM Sans, sans-serif",
    fontWeight: 700,
    fontSize: 14,
    marginBottom: messageFirst ? 8 : 22,
    cursor: busy ? "default" : "pointer",
    opacity: busy ? 0.65 : 1,
    boxShadow: primaryFilled
      ? "0 4px 14px rgba(0,0,0,0.12)"
      : "inset 0 1px 0 rgba(255,255,255,0.6)",
    textDecoration: "none",
    WebkitTapHighlightColor: "transparent",
  };
  if (messageFirst) {
    return (
      <div style={{ marginBottom: 22 }}>
        <Link
          href={`/messages?to=${encodeURIComponent(handle as string)}`}
          className="vibe-press"
          style={primary}
        >
          Message
        </Link>
        <button
          type="button"
          onClick={onTap}
          disabled={busy}
          aria-label={`Connected. ${CONNECTED_MEANING} Unfollow`}
          style={{
            display: "block",
            width: "100%",
            background: "none",
            border: "none",
            padding: "4px 0",
            fontFamily: "DM Sans, sans-serif",
            fontSize: 12.5,
            fontWeight: 600,
            color: "var(--ink-muted)",
            cursor: busy ? "default" : "pointer",
            opacity: busy ? 0.65 : 1,
            WebkitTapHighlightColor: "transparent",
          }}
        >
          {FOLLOW_LABELS.connected} · <span style={{ textDecoration: "underline", textUnderlineOffset: 3 }}>Unfollow</span>
        </button>
      </div>
    );
  }
  return (
    <button type="button" onClick={onTap} disabled={busy} className="vibe-press" style={primary}>
      {copy.label}
    </button>
  );
}

function BlockedByTargetView({ user }: { user: VibeUser }) {
  const name = pick(user.name) ?? "This user";
  const handle = pick(user.handle);
  const avatar = pick(user.avatarPhoto);
  const viewerHasBlocked = !!user._viewerHasBlocked;
  const firstName = ((name as string) || "").split(/\s+/)[0] || "them";
  const initials = ((name as string) || "?")
    .split(/\s+/)
    .map((p) => p[0])
    .filter(Boolean)
    .join("")
    .slice(0, 2)
    .toUpperCase();
  const heading = viewerHasBlocked
    ? `You blocked ${firstName}`
    : "Profile unavailable";
  const bodyText = viewerHasBlocked
    ? "Unblock to see their content. Follows don’t come back on their own — you’ll need to follow them again."
    : "This account has restricted you. You can’t see their profile or message them.";
  const [busy, setBusy] = useState(false);
  const onUnblock = async () => {
    if (!user.id || busy) return;
    setBusy(true);
    const r = await vibeRequest("/api/me/block", {
      method: "DELETE",
      credentials: "include",
      json: { target_id: user.id },
      failure: `Couldn't unblock ${firstName}.`,
    });
    if (!r.ok) {
      // The toast says why; the button comes back for another try.
      setBusy(false);
      return;
    }
    // Reload so the visitor view re-runs cleanly with the full profile.
    window.location.reload();
  };
  return (
    <div
      style={{
        minHeight: "100dvh",
        background: "var(--cream)",
        color: "var(--charcoal)",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        padding: "48px 32px",
        textAlign: "center",
        fontFamily: "DM Sans, sans-serif",
      }}
    >
      <div
        style={{
          width: 96,
          height: 96,
          borderRadius: "50%",
          background: avatar
            ? `url(${avatar}) center/cover, #F0EBE3`
            : "#F0EBE3",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          marginBottom: 18,
          overflow: "hidden",
          fontFamily: "Fraunces, serif",
          fontSize: 34,
          color: MUTED_ON_LIGHT,
          filter: avatar ? "grayscale(.6)" : undefined,
          opacity: avatar ? 0.85 : 1,
        }}
      >
        {avatar ? null : initials || "?"}
      </div>
      <div
        style={{
          fontFamily: "Fraunces, serif",
          fontSize: 24,
          color: "var(--charcoal)",
          marginBottom: 2,
        }}
      >
        {name}
      </div>
      {handle ? (
        <div style={{ fontSize: 13, color: "var(--ink-muted)", marginBottom: 28 }}>
          @{handle}
        </div>
      ) : (
        <div style={{ marginBottom: 28 }} />
      )}
      <div
        style={{
          fontFamily: "Fraunces, serif",
          fontSize: 18,
          color: "var(--charcoal)",
          marginBottom: 6,
        }}
      >
        {heading}
      </div>
      <p
        style={{
          fontSize: 14,
          color: "var(--ink-muted)",
          lineHeight: 1.55,
          marginBottom: 28,
          maxWidth: 320,
        }}
      >
        {bodyText}
      </p>
      {viewerHasBlocked ? (
        <button
          type="button"
          onClick={onUnblock}
          disabled={busy}
          style={{
            display: "inline-block",
            padding: "11px 24px",
            borderRadius: 100,
            background: "var(--charcoal)",
            color: "var(--paper)",
            border: "none",
            fontSize: 13,
            fontWeight: 700,
            cursor: busy ? "default" : "pointer",
            opacity: busy ? 0.7 : 1,
          }}
        >
          Unblock {firstName}
        </button>
      ) : (
        <Link
          href="/network"
          style={{
            display: "inline-block",
            padding: "10px 20px",
            borderRadius: 100,
            background: "var(--charcoal)",
            color: "var(--paper)",
            textDecoration: "none",
            fontSize: 13,
            fontWeight: 700,
          }}
        >
          ← Back
        </Link>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Visitor ⋯ menu: Report / Mute / Block (phone-parity design §e,
// handoffs/2026-09-11-phone-parity-design.md). Copy and flow mirror the
// desktop helpers in public/html/_safetyActions.js. Every write goes
// through vibeRequest, so a refusal always reaches the student as a toast.
// ---------------------------------------------------------------------------

/** Desktop's durations; the mute route takes 1 / 8 / 24 / 168, or null
 *  for "until I unmute". */
const MUTE_OPTIONS: Array<{ hours: number | null; label: string }> = [
  { hours: 1, label: "1 hour" },
  { hours: 8, label: "8 hours" },
  { hours: 24, label: "24 hours" },
  { hours: 168, label: "7 days" },
  { hours: null, label: "Until I unmute" },
];

/** Codes match the reports route's allow-list and its check constraint. */
const REPORT_REASONS: Array<{ code: string; label: string }> = [
  { code: "spam", label: "Spam" },
  { code: "harassment", label: "Harassment or bullying" },
  { code: "sexual", label: "Sexual content" },
  { code: "intimate_image", label: "An intimate image shared without consent" },
  { code: "child_safety", label: "Child sexual abuse or exploitation" },
  { code: "hate", label: "Hate speech" },
  { code: "self_harm", label: "Self-harm or violence" },
  { code: "other", label: "Other" },
];

function ProfileSafetySheet({
  targetId,
  name,
  onClose,
  onBlocked,
}: {
  targetId: string;
  /** Display name for the copy ("Block Jordan Lee?"). */
  name: string;
  onClose: () => void;
  /** The block landed: the parent swaps in BlockedByTargetView. */
  onBlocked: () => void;
}) {
  const first = name.split(/\s+/)[0] || name;
  const [nested, setNested] = useState<null | "report" | "mute">(null);
  // Mute vs Unmute comes from the relationship read below; null while it
  // loads, so the row can't offer the wrong one.
  const [muting, setMuting] = useState<boolean | null>(null);
  const [relNote, setRelNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const r = await vibeRequest<{ muting?: unknown }>(
        `/api/me/relationships?with=${encodeURIComponent(targetId)}`,
        {
          cache: "no-store",
          failure: "Couldn't check your mute setting.",
          quiet: true,
        },
      );
      if (cancelled) return;
      if (r.ok) {
        setMuting(r.data.muting === true);
        return;
      }
      // Still a working menu: it offers Mute and says why it can't tell.
      setMuting(false);
      setRelNote(r.message);
    })();
    return () => {
      cancelled = true;
    };
  }, [targetId]);

  const mute = async (hours: number | null, label: string) => {
    if (busy) return;
    setBusy(true);
    const r = await vibeRequest("/api/me/mute", {
      json: { target_id: targetId, duration_hours: hours },
      failure: `Couldn't mute ${first}.`,
      success: hours ? `Muted for ${label}` : `Muted ${first}`,
    });
    setBusy(false);
    // A failure's toast says why, and the durations stay up for a retry.
    if (!r.ok) return;
    setMuting(true);
    onClose();
  };

  const unmute = async () => {
    if (busy) return;
    setBusy(true);
    const r = await vibeRequest("/api/me/mute", {
      method: "DELETE",
      json: { target_id: targetId },
      failure: `Couldn't unmute ${first}.`,
      success: `Unmuted ${first}`,
    });
    setBusy(false);
    if (!r.ok) return;
    setMuting(false);
    onClose();
  };

  const block = async () => {
    if (busy) return;
    if (
      !window.confirm(
        `Block ${name}?\n\nThey won't be able to message you or find you in search, and while they are signed in they can't see your posts. You also won't see their content.`,
      )
    )
      return;
    setBusy(true);
    const r = await vibeRequest<{ removed_connection?: boolean; already?: boolean }>(
      "/api/me/block",
      { json: { target_id: targetId }, failure: `Couldn't block ${first}.` },
    );
    if (!r.ok) {
      // The toast says why; the profile stays as it is.
      setBusy(false);
      return;
    }
    toast(
      // removed_connection is any follow, either way, not only a mutual
      // (Connected ✓), so the toast says follows. Twin: _safetyActions.js.
      r.data.removed_connection
        ? `Blocked ${name}. Follows between you were removed.`
        : `Blocked ${name}`,
    );
    onBlocked();
  };

  return (
    <Drawer.Root open onOpenChange={(o) => { if (!o) onClose(); }}>
      <Drawer.Portal>
        <Drawer.Overlay style={sheetOverlayStyle} />
        <Drawer.Content style={sheetContentStyle} aria-describedby={undefined}>
          <Drawer.Title style={sheetHiddenTitleStyle}>
            More options for {name}
          </Drawer.Title>
          <Drawer.Handle style={sheetHandleStyle} />
          <div style={{ padding: "4px 0 12px" }}>
            <SafetySheetRow
              label={`Report ${first}`}
              onClick={() => setNested("report")}
              disabled={busy}
            />
            <SafetySheetRow
              label={muting ? `Unmute ${first}` : `Mute ${first}…`}
              onClick={() => {
                if (muting) void unmute();
                else setNested("mute");
              }}
              disabled={busy || muting === null}
            />
            {relNote ? <div style={sheetNoteStyle}>{relNote}</div> : null}
            <SafetySheetRow
              label={`Block ${first}`}
              onClick={() => void block()}
              danger
              disabled={busy}
            />
            <SafetySheetRow label="Cancel" onClick={onClose} bold />
          </div>
          {nested === "report" ? (
            <ReportUserSheet
              targetId={targetId}
              first={first}
              onClose={() => setNested(null)}
              onSent={onClose}
            />
          ) : null}
          {nested === "mute" ? (
            <MuteUserSheet
              name={name}
              busy={busy}
              onClose={() => setNested(null)}
              onPick={(hours, label) => void mute(hours, label)}
            />
          ) : null}
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}

/** Six reasons, an optional note, and Submit once a reason is picked.
 *  A NestedRoot, so the menu scales down behind it (MessagesMobile's
 *  MuteDurationSheet pattern). */
function ReportUserSheet({
  targetId,
  first,
  onClose,
  onSent,
}: {
  targetId: string;
  first: string;
  onClose: () => void;
  /** The report landed: close both sheets. */
  onSent: () => void;
}) {
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const canSubmit = !!reason && !sending;

  const submit = async () => {
    if (!canSubmit) return;
    setSending(true);
    const r = await vibeRequest("/api/me/reports", {
      json: {
        target_type: "user",
        target_id: targetId,
        reason_code: reason,
        reason: note.trim(),
      },
      failure: "Couldn't send your report.",
      success: "Report submitted. Thanks for telling us.",
    });
    setSending(false);
    // On a failure the toast says why; the reason and note stay as they
    // are, so Submit can just be pressed again.
    if (r.ok) onSent();
  };

  return (
    <Drawer.NestedRoot open onOpenChange={(o) => { if (!o) onClose(); }}>
      <Drawer.Portal>
        <Drawer.Overlay style={sheetOverlayStyle} />
        <Drawer.Content style={sheetContentStyle} aria-describedby={undefined}>
          <Drawer.Handle style={sheetHandleStyle} />
          <div
            style={{
              maxHeight: "calc(88dvh - 18px)",
              overflowY: "auto",
              overscrollBehavior: "contain",
            }}
          >
            <Drawer.Title style={sheetHeadingStyle}>Report {first}</Drawer.Title>
            <p style={sheetNoteStyle}>
              {"Reports go to admins only. The person you're reporting won't see this."}
            </p>
            <div
              role="radiogroup"
              aria-label="Reason"
              style={{ display: "flex", flexDirection: "column", gap: 8, padding: "0 18px" }}
            >
              {REPORT_REASONS.map((o) => {
                const on = reason === o.code;
                return (
                  <button
                    key={o.code}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => setReason(o.code)}
                    disabled={sending}
                    style={{
                      display: "block",
                      width: "100%",
                      padding: "11px 14px",
                      borderRadius: 10,
                      border: on
                        ? "1px solid #FF5C35"
                        : "1px solid var(--hairline)",
                      background: on ? "rgba(255,92,53,0.06)" : "var(--paper)",
                      fontFamily: "DM Sans, sans-serif",
                      fontSize: 14,
                      fontWeight: 600,
                      color: "var(--charcoal)",
                      textAlign: "left",
                      cursor: sending ? "default" : "pointer",
                      WebkitTapHighlightColor: "transparent",
                    }}
                  >
                    {o.label}
                  </button>
                );
              })}
            </div>
            <div style={{ padding: "10px 18px 0" }}>
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="More detail (optional)"
                aria-label="More detail (optional)"
                maxLength={1000}
                rows={3}
                disabled={sending}
                // Scrolling the note shouldn't drag the sheet shut.
                data-vaul-no-drag
                style={{
                  display: "block",
                  width: "100%",
                  boxSizing: "border-box",
                  padding: "10px 12px",
                  borderRadius: 10,
                  border: "1.5px solid var(--hairline)",
                  background: "var(--paper)",
                  fontFamily: "DM Sans, sans-serif",
                  // 16px keeps iOS Safari from zooming in on focus.
                  fontSize: 16,
                  lineHeight: 1.45,
                  color: "var(--charcoal)",
                  outline: "none",
                  resize: "none",
                }}
              />
            </div>
            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                gap: 10,
                padding: "12px 18px 14px",
              }}
            >
              <button type="button" onClick={onClose} style={sheetGhostButtonStyle}>
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void submit()}
                disabled={!canSubmit}
                style={{
                  ...sheetDangerButtonStyle,
                  opacity: canSubmit ? 1 : 0.45,
                  cursor: canSubmit ? "pointer" : "default",
                }}
              >
                {sending ? "Sending…" : "Submit report"}
              </button>
            </div>
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.NestedRoot>
  );
}

/** Desktop's five durations and note, stacked over the menu. */
function MuteUserSheet({
  name,
  busy,
  onClose,
  onPick,
}: {
  name: string;
  busy: boolean;
  onClose: () => void;
  onPick: (hours: number | null, label: string) => void;
}) {
  return (
    <Drawer.NestedRoot open onOpenChange={(o) => { if (!o) onClose(); }}>
      <Drawer.Portal>
        <Drawer.Overlay style={sheetOverlayStyle} />
        <Drawer.Content style={sheetContentStyle} aria-describedby={undefined}>
          <Drawer.Handle style={sheetHandleStyle} />
          <Drawer.Title style={sheetHeadingStyle}>Mute {name}</Drawer.Title>
          <p style={sheetNoteStyle}>
            {"You won't see their posts in your feed or get notifications from them. They won't know."}
          </p>
          <div style={{ padding: "0 0 12px" }}>
            {MUTE_OPTIONS.map((o) => (
              <SafetySheetRow
                key={o.label}
                label={o.label}
                onClick={() => onPick(o.hours, o.label)}
                disabled={busy}
              />
            ))}
            <SafetySheetRow label="Cancel" onClick={onClose} bold />
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.NestedRoot>
  );
}

/**
 * The ⋯ on your own post card in the Posts grid: Edit post, Delete post,
 * Cancel. No Report row, since it only opens on your own posts. The same
 * chrome as ProfileSafetySheet.
 *
 * "Edit post" opens EditPostSheet nested inside this drawer (the
 * PostActionsSheet + SharePostSheet pattern in CampusMobile). The edit sheet
 * sends only `{content}`, toasts "Post updated" and closes itself after
 * `onSaved`, and a save then closes this sheet too. Cancel, or dismissing a
 * clean edit sheet, closes only the edit sheet.
 *
 * "Delete post" is PostViewerMobile's `handleDelete` word for word: confirm,
 * DELETE, and on a refusal (already toasted) the sheet stays open.
 */
function OwnPostActionsSheet({
  postId,
  content,
  hasMedia,
  onClose,
  onEdited,
  onDeleted,
}: {
  postId: string;
  content: string;
  hasMedia: boolean;
  onClose: () => void;
  onEdited: (p: EditedPost) => void;
  onDeleted: () => void;
}) {
  const [editOpen, setEditOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  // Set by a save, so closing the edit sheet afterwards closes this one too.
  const savedRef = useRef(false);

  const handleDelete = async () => {
    if (deleting) return;
    if (typeof window !== "undefined" && !window.confirm("Delete this post?")) {
      return;
    }
    setDeleting(true);
    const r = await vibeRequest(`/api/posts/${postId}`, {
      method: "DELETE",
      credentials: "include",
      failure: "Couldn't delete this post.",
    });
    if (!r.ok) {
      setDeleting(false);
      return;
    }
    onDeleted();
    onClose();
  };

  return (
    <Drawer.Root open onOpenChange={(o) => { if (!o) onClose(); }}>
      <Drawer.Portal>
        <Drawer.Overlay style={sheetOverlayStyle} />
        <Drawer.Content style={sheetContentStyle} aria-describedby={undefined}>
          <Drawer.Title style={sheetHiddenTitleStyle}>Post options</Drawer.Title>
          <Drawer.Handle style={sheetHandleStyle} />
          <div style={{ padding: "4px 0 12px" }}>
            <SafetySheetRow
              label="Edit post"
              onClick={() => {
                // A Cancel mid-save leaves this sheet open and the late save
                // then sets the flag; clear it so this edit starts clean.
                savedRef.current = false;
                setEditOpen(true);
              }}
              disabled={deleting}
            />
            <SafetySheetRow
              label={deleting ? "Deleting…" : "Delete post"}
              onClick={() => void handleDelete()}
              danger
              disabled={deleting}
            />
            <SafetySheetRow label="Cancel" onClick={onClose} bold />
          </div>
        </Drawer.Content>
      </Drawer.Portal>

      {/* Opens inside this sheet's own Drawer.Root: without `nested`,
          closing it tears down the scroll lock this one still needs. */}
      {editOpen ? (
        <EditPostSheet nested postId={postId} initialContent={content} hasMedia={hasMedia}
          onClose={() => {
            setEditOpen(false);
            if (savedRef.current) onClose();
          }}
          onSaved={(p) => {
            savedRef.current = true;
            onEdited(p);
          }}
        />
      ) : null}
    </Drawer.Root>
  );
}

/** One full-width row, the same look as MessagesMobile's SheetRow. */
function SafetySheetRow({
  label,
  onClick,
  danger,
  bold,
  disabled,
}: {
  label: string;
  onClick: () => void;
  danger?: boolean;
  bold?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      style={{
        display: "block",
        width: "100%",
        padding: "14px 18px",
        background: "transparent",
        border: "none",
        borderTop: "1px solid rgba(var(--scrim-rgb),0.04)",
        fontFamily: "DM Sans, sans-serif",
        fontSize: 15,
        fontWeight: bold ? 700 : 500,
        color: danger ? "var(--error-ink)" : "var(--charcoal)",
        textAlign: "left",
        opacity: disabled ? 0.5 : 1,
        cursor: disabled ? "default" : "pointer",
        WebkitTapHighlightColor: "transparent",
      }}
    >
      {label}
    </button>
  );
}

// Bottom-sheet chrome for the ⋯ menu, matching MessagesMobile's sheets
// (cream surface, rounded top, safe-area-aware bottom, drag handle) and
// their layers (1200 / 1201). vaul owns the open/close animation,
// drag-to-dismiss, focus trap and scroll lock; ToastHost (12000) stays
// above, so a toast shows over an open sheet.
// Above the mobile tab bar (globals.css .vibe-mobile-tabbar, z 9988):
// this page keeps the bar on screen, so at 1200 the bar painted over the
// bottom of every sheet — Cancel, and the Report sheet's Submit.
const sheetOverlayStyle: React.CSSProperties = {
  position: "fixed",
  inset: 0,
  background: "rgba(0,0,0,0.42)",
  zIndex: 10000,
};

const sheetContentStyle: React.CSSProperties = {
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
};

const sheetHandleStyle: React.CSSProperties = {
  margin: "10px auto 4px",
  width: 38,
  height: 4,
  borderRadius: 999,
  background: "rgba(var(--scrim-rgb),0.18)",
};

/** Screen-reader-only Drawer.Title for the menu, which has no heading. */
const sheetHiddenTitleStyle: React.CSSProperties = {
  position: "absolute",
  width: 1,
  height: 1,
  padding: 0,
  margin: -1,
  overflow: "hidden",
  clip: "rect(0,0,0,0)",
  whiteSpace: "nowrap",
  border: 0,
};

const sheetHeadingStyle: React.CSSProperties = {
  margin: 0,
  padding: "10px 18px 6px",
  fontFamily: "Fraunces, serif",
  fontSize: 16,
  fontWeight: 800,
  color: "var(--charcoal)",
};

const sheetNoteStyle: React.CSSProperties = {
  margin: 0,
  padding: "0 18px 12px",
  fontFamily: "DM Sans, sans-serif",
  fontSize: 12.5,
  lineHeight: 1.5,
  color: "var(--ink-muted)",
};

/** Matches profile.html's .profile-mutual-pill: a quiet, lowercase count that
 *  reads as information, not as the screen's call to action — the Follow
 *  button directly under it is that. */
const mutualPillStyle: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  marginBottom: 10,
  // 36px tall with the 11px type: the smallest this can be and still be aimed
  // at with a thumb, given the full-width Follow button 10px underneath it.
  minHeight: 36,
  padding: "9px 14px",
  borderRadius: 999,
  background: "rgba(var(--scrim-rgb),0.05)",
  border: "1px solid rgba(var(--scrim-rgb),0.10)",
  fontFamily: "DM Sans, sans-serif",
  fontSize: 11,
  fontWeight: 600,
  letterSpacing: "0.2px",
  textTransform: "lowercase",
  whiteSpace: "nowrap",
  color: "var(--ink-muted)",
  cursor: "pointer",
  WebkitTapHighlightColor: "transparent",
};

const sheetGhostButtonStyle: React.CSSProperties = {
  padding: "9px 18px",
  borderRadius: 999,
  border: "1px solid rgba(var(--scrim-rgb),0.12)",
  background: "transparent",
  color: "var(--charcoal)",
  fontFamily: "DM Sans, sans-serif",
  fontSize: 13,
  fontWeight: 700,
  cursor: "pointer",
};

const sheetDangerButtonStyle: React.CSSProperties = {
  padding: "9px 18px",
  borderRadius: 999,
  border: "none",
  background: "#C0392B",
  color: "#fff",
  fontFamily: "DM Sans, sans-serif",
  fontSize: 13,
  fontWeight: 700,
};

function StatTile({
  num,
  label,
  prominent,
}: {
  num: string;
  label: string;
  prominent?: boolean;
}) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 2,
        minWidth: 56,
      }}
    >
      <span
        style={{
          fontFamily: "Fraunces, serif",
          fontWeight: 800,
          fontSize: prominent ? 22 : 20,
          // Orange numbers read --tag-ink: raw coral is 2.9:1 on cream,
          // under even the 3:1 asked of large type.
          color: prominent ? "var(--tag-ink)" : "var(--charcoal)",
          lineHeight: 1,
        }}
      >
        {num}
      </span>
      <span
        style={{
          fontSize: 10,
          fontWeight: 700,
          color: "var(--ink-muted)",
          textTransform: "uppercase",
          letterSpacing: "0.5px",
        }}
      >
        {label}
      </span>
    </div>
  );
}

function MetaChip({ label, icon }: { label: string; icon?: "pin" | "book" | "cal" }) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 5,
        padding: "5px 10px",
        background: "var(--paper)",
        border: "1px solid var(--hairline)",
        borderRadius: 999,
        fontSize: 12,
        fontWeight: 600,
        color: "var(--ink-2)",
      }}
    >
      {icon === "pin" ? "📍" : icon === "book" ? "📚" : icon === "cal" ? "🗓" : null}
      {label}
    </span>
  );
}

const floatingActionStyle: React.CSSProperties = {
  width: 38,
  height: 38,
  borderRadius: 999,
  background: "rgba(0,0,0,0.32)",
  backdropFilter: "blur(10px)",
  WebkitBackdropFilter: "blur(10px)",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  color: "#fff",
  textDecoration: "none",
  border: "1px solid rgba(255,255,255,0.18)",
  cursor: "pointer",
  padding: 0,
};

// Cover-overlay Save / Cancel pills shown in edit mode. Both use the
// same dark-glass treatment as the floating circular actions so the
// transition reads consistent, just with text instead of an icon.
const floatingActionTextStyle: React.CSSProperties = {
  padding: "8px 14px",
  borderRadius: 999,
  background: "rgba(0,0,0,0.42)",
  backdropFilter: "blur(10px)",
  WebkitBackdropFilter: "blur(10px)",
  color: "rgba(255,255,255,0.92)",
  border: "1px solid rgba(255,255,255,0.18)",
  fontFamily: "DM Sans, sans-serif",
  fontSize: 12,
  fontWeight: 700,
  cursor: "pointer",
};
const floatingActionSaveStyle: React.CSSProperties = {
  padding: "8px 16px",
  borderRadius: 999,
  background: "#FF5C35",
  color: ON_CORAL,
  border: "1px solid rgba(255,92,53,0.55)",
  fontFamily: "DM Sans, sans-serif",
  fontSize: 12,
  fontWeight: 700,
  cursor: "pointer",
  boxShadow: "0 4px 14px rgba(255,92,53,0.35)",
};

const vibeTagStyle: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 600,
  padding: "5px 12px",
  borderRadius: 999,
  background: "#FFF0EC",
  // 5.2:1 on the peach chip (raw coral was 2.8:1).
  color: TAG_INK_ON_LIGHT,
};

// "Here for" row. View mode: the picked answers, and no row at all when
// there are none. Edit mode: all four as toggles, in LOOKING_FOR_VALUES
// order, with the hint under them. Both say who can see it (ruling H6).
function HereForRow({
  value,
  editing,
  disabled,
  onChange,
}: {
  value: LookingFor[];
  editing: boolean;
  disabled: boolean;
  onChange: (next: LookingFor[]) => void;
}) {
  if (!editing && value.length === 0) return null;
  const toggle = (token: LookingFor) => {
    const next = value.includes(token) ? value.filter((t) => t !== token) : [...value, token];
    onChange(LOOKING_FOR_VALUES.filter((t) => next.includes(t)));
  };
  return (
    <div style={{ marginBottom: 14 }}>
      <div
        role="group"
        aria-label={LOOKING_FOR_PROFILE_COPY.rowLabel}
        style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}
      >
        <span style={hereForLabelStyle}>{LOOKING_FOR_PROFILE_COPY.rowLabel}</span>
        {editing
          ? LOOKING_FOR_VALUES.map((token) => {
              const on = value.includes(token);
              return (
                <button
                  key={token}
                  type="button"
                  aria-pressed={on}
                  disabled={disabled}
                  onClick={() => toggle(token)}
                  style={{
                    minHeight: 44,
                    padding: "0 14px",
                    borderRadius: 999,
                    fontFamily: "DM Sans, sans-serif",
                    fontSize: 13,
                    fontWeight: 600,
                    cursor: disabled ? "default" : "pointer",
                    opacity: disabled ? 0.6 : 1,
                    background: on ? "#FFF0EC" : "transparent",
                    border: on ? "1px solid rgba(255,92,53,0.3)" : "1px dashed rgba(var(--scrim-rgb),0.18)",
                    color: on ? TAG_INK_ON_LIGHT : "rgba(var(--scrim-rgb),0.55)",
                  }}
                >
                  {LOOKING_FOR_PROFILE_COPY.labels[token]}
                </button>
              );
            })
          : value.map((token) => (
              <span key={token} style={hereForChipStyle}>
                {LOOKING_FOR_PROFILE_COPY.labels[token]}
              </span>
            ))}
        <span style={hereForNoteStyle}>{LOOKING_FOR_PROFILE_COPY.ownerOnlyNote}</span>
      </div>
      {editing ? (
        <p style={{ ...hereForNoteStyle, fontStyle: "normal", margin: "6px 0 0" }}>
          {LOOKING_FOR_PROFILE_COPY.editHint}
        </p>
      ) : null}
    </div>
  );
}

const hereForLabelStyle: React.CSSProperties = {
  fontFamily: "DM Sans, sans-serif",
  fontSize: 12,
  fontWeight: 600,
  color: "rgba(var(--scrim-rgb),0.5)",
};

const hereForChipStyle: React.CSSProperties = {
  fontFamily: "DM Sans, sans-serif",
  fontSize: 12,
  fontWeight: 600,
  padding: "5px 11px",
  borderRadius: 999,
  background: "rgba(var(--scrim-rgb),0.05)",
  border: "1px solid var(--hairline)",
  color: "var(--charcoal)",
};

const hereForNoteStyle: React.CSSProperties = {
  fontFamily: "DM Sans, sans-serif",
  fontSize: 12,
  fontStyle: "italic",
  color: "rgba(var(--scrim-rgb),0.5)",
};

// Tag list editor — chip with × per tag + an "add" input at the end.
// Enter or comma submits the input. Empty input + backspace removes
// the trailing tag (familiar from Twitter-style tag pickers).
function EditableVibeTags({
  tags,
  onChange,
}: {
  tags: string[];
  onChange: (next: string[]) => void;
}) {
  const [pending, setPending] = useState("");
  const commit = () => {
    const t = pending.trim();
    if (!t) return;
    if (tags.includes(t)) {
      setPending("");
      return;
    }
    if (tags.length >= 40) {
      setPending("");
      return;
    }
    onChange([...tags, t.slice(0, 80)]);
    setPending("");
  };
  return (
    <div
      style={{
        display: "flex",
        flexWrap: "wrap",
        gap: 6,
        marginBottom: 18,
        background: "var(--paper-55)",
        border: "1px solid rgba(var(--scrim-rgb),0.10)",
        borderRadius: 12,
        padding: 8,
      }}
    >
      {tags.map((tag, i) => (
        <span key={`${tag}-${i}`} style={{ ...vibeTagStyle, display: "inline-flex", alignItems: "center", gap: 6 }}>
          {tag}
          <button
            type="button"
            onClick={() => onChange(tags.filter((_, j) => j !== i))}
            aria-label={`Remove ${tag}`}
            style={{
              width: 16,
              height: 16,
              borderRadius: 999,
              background: "rgba(255,92,53,0.18)",
              // The × sits on its own orange dot, where the tag ink is
              // only 4.3:1, so it takes the dark ink (raw coral was 2.3:1).
              color: ON_CORAL,
              border: "none",
              fontSize: 12,
              lineHeight: 1,
              cursor: "pointer",
              padding: 0,
            }}
          >
            ×
          </button>
        </span>
      ))}
      <input
        value={pending}
        onChange={(e) => setPending(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === ",") {
            e.preventDefault();
            commit();
          } else if (e.key === "Backspace" && pending.length === 0 && tags.length > 0) {
            onChange(tags.slice(0, -1));
          }
        }}
        onBlur={commit}
        placeholder={tags.length === 0 ? "Add vibe tags…" : "+ tag"}
        style={{
          flex: 1,
          minWidth: 90,
          border: "none",
          outline: "none",
          background: "transparent",
          fontFamily: "DM Sans, sans-serif",
          fontSize: 13,
          color: "var(--charcoal)",
          padding: "4px 6px",
        }}
      />
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section
      style={{
        margin: "16px",
        padding: "18px 16px",
        // A white card in Light, --paper in Night; the bio's #3D3D3A reads
        // --ink-bio (globals.css) so the whole card flips together.
        background: "var(--paper)",
        borderRadius: 18,
        border: "1px solid rgba(var(--scrim-rgb),0.06)",
        boxShadow: "0 4px 18px rgba(0,0,0,0.04)",
        color: "var(--charcoal)",
      }}
    >
      <div
        style={{
          fontFamily: "Fraunces, serif",
          fontSize: 16,
          fontWeight: 800,
          letterSpacing: "-0.2px",
          marginBottom: 12,
        }}
      >
        {title}
      </div>
      {children}
    </section>
  );
}

function ProfileMobileSkeleton() {
  return (
    <div style={{ minHeight: "100dvh", background: "var(--cream)" }}>
      <div
        style={{
          height: "calc(200px + env(safe-area-inset-top, 0px))",
          background: DEFAULT_BANNER_GRADIENT,
          opacity: 0.55,
        }}
      />
      <div style={{ padding: 16, marginTop: -36 }}>
        <div
          style={{
            width: 88,
            height: 88,
            borderRadius: 22,
            background: "rgba(var(--scrim-rgb),0.08)",
            border: "3px solid var(--cream)",
          }}
        />
        <div
          style={{
            width: 160,
            height: 28,
            background: "rgba(var(--scrim-rgb),0.08)",
            borderRadius: 8,
            marginTop: 14,
          }}
        />
        <div
          style={{
            width: 100,
            height: 14,
            background: "rgba(var(--scrim-rgb),0.06)",
            borderRadius: 6,
            marginTop: 10,
          }}
        />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase() ?? "").join("");
}

