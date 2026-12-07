import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";

import { requirePlatformAdmin } from "@/lib/auth/require-platform-admin";
import { getCountsFor, getFollowState, getMutualCount } from "@/lib/connections/queries";
import { M1_USER_COLUMNS, isMissingColumnError } from "@/lib/db/missing-column";
import { getActiveRestriction } from "@/lib/moderation/access";
import { orgAssetProxyUrl } from "@/lib/org-asset-url";
import { loadVisibleOrgCards } from "@/lib/orgs/following";
import { buildVibeUserV1FromProfile } from "@/lib/profile/build-vibe-user-v1";
import {
  MAX_PROFILE_CLUBS,
  buildPublicProfileClubs,
  type ProfileClubCard,
  type PublicProfileClub,
  type ShownClubRow,
} from "@/lib/profile/club-flair";
import {
  blankHiddenWidgets,
  clubsVisibleToViewer,
  hasResume,
  resumeVisibleToViewer,
  stripResumeKeys,
} from "@/lib/profile/hidden-fields";
import { normalizeProfileView } from "@/lib/profile/normalize-profile-view";
import { PUBLIC_PROFILE_CAMPUS_COLUMNS } from "@/lib/profile/profile-campus-write";
import { parseResumeDocRef } from "@/lib/profile/resume-doc-url";
import {
  hasUnmatchedRedactions,
  redactedDocIndexes,
  resumePortfolioRefList,
  sanitizeResumeRedactions,
} from "@/lib/profile/resume-redactions";
import { loadPairBlock } from "@/lib/safety/pair-block";
import { anonReadLimit, anonReadRefusal } from "@/lib/security/anon-read-limit";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

// PUBLIC profile fields only — `email` and `school_email` are intentionally
// excluded so a visitor never sees another user's contact addresses. If we
// add `otto_answers`, `voice_samples`, or other private columns later they
// stay off this list by default.
// pinned_post_id is fetched in a split try/catch below so a column-
// missing situation (migration deploy lag) can't 404 the whole route.
const BASE_PUBLIC_PROFILE_SELECT =
  "id,name,handle,school,school_verified,year,major,department,bio,tagline,website,headline,location_text,banner_gradient,avatar_url,banner_url,resume_url,resume_docs,interests,skills,looking_for,work_experience,work_order_manual,current_on,resume_redactions";

// The badge on someone ELSE's profile now comes from `school_system` +
// `campus_id` (critic C1): without these two columns every visited profile
// would silently lose its "IU Indianapolis" badge the moment B6 stopped
// deriving it from the legacy `school` label. `campus_set_at` is NOT here —
// when a student last changed campus is nobody else's business.
// `profile_layout` (S67 wave 2, migration 20260926100000) rides in the same
// OPTIONAL tier: a visitor's page is drawn from the owner's order / hidden
// set, which hold nothing but widget ids and one boolean. Never in BASE_*,
// so the retry below still succeeds while either migration lags the deploy.
const PUBLIC_PROFILE_SELECT = `${BASE_PUBLIC_PROFILE_SELECT},${PUBLIC_PROFILE_CAMPUS_COLUMNS},profile_layout`;

type PublicProfileRead = {
  data: Record<string, unknown> | null;
  error: { code?: string | null; message?: string | null } | null;
};

type RouteContext = { params: Promise<{ handle: string }> };

/**
 * Whether the signed-in viewer is school-verified, read with the service role
 * scoped to their own id. A failed read counts as NOT verified: the only
 * thing it decides is whether résumé keys go out, so failing closed costs a
 * verified viewer one empty résumé card, never the whole profile.
 */
async function readViewerVerified(service: SupabaseClient, viewerId: string): Promise<boolean> {
  const { data, error } = await service
    .from("users")
    .select("school_verified")
    .eq("id", viewerId)
    .maybeSingle();
  if (error) {
    console.error("[users/:handle/bootstrap viewer verified]", error.message);
    return false;
  }
  return (data as { school_verified?: unknown } | null)?.school_verified === true;
}

/**
 * The clubs a person shows on their profile ("Member of"; club model spec D,
 * Franky's calls Oct 16). SERVICE client: `org_members_select` would hide the
 * roster of a club the viewer isn't in, and a signed-out visitor has no
 * client at all. What keeps it narrow is the query, not RLS:
 *   - only this person's rows, and only `show_on_profile = true` (on by
 *     default; they hide clubs one by one);
 *   - only clubs Vibe hasn't hidden (`loadVisibleOrgCards` filters
 *     `hidden_at` and never selects it, so hidden and deleted look the same);
 *   - out goes the club's name, handle, logo and badge, the title the
 *     officers gave (unless the member hid it, `show_title`), and the MONTH
 *     they joined. Never the role, never an id, never the exact join time,
 *     never the clubs they follow.
 *
 * Null when a read failed: the profile still loads and draws no Clubs
 * section, rather than a wrong one. Read in the person's own order, so the
 * limit keeps the clubs they put first.
 */
async function loadShownClubs(
  service: SupabaseClient,
  userId: string,
): Promise<PublicProfileClub[] | null> {
  const { data, error } = await service
    .from("org_members")
    .select("org_id, title, show_title, profile_rank, joined_at")
    .eq("user_id", userId)
    .eq("show_on_profile", true)
    .order("profile_rank", { ascending: true, nullsFirst: false })
    .order("joined_at", { ascending: true })
    .limit(MAX_PROFILE_CLUBS * 2);
  if (error) {
    console.error("[users/:handle/bootstrap clubs]", error.message);
    return null;
  }
  const rows = (data ?? []) as ShownClubRow[];
  if (rows.length === 0) return [];
  const cards = await loadVisibleOrgCards(
    service,
    rows.map((r) => r.org_id),
  );
  if (!cards.ok) return null;
  const proxied = new Map<string, ProfileClubCard>();
  for (const [id, c] of cards.byId) {
    proxied.set(id, {
      handle: c.handle,
      name: c.name,
      logo_url: orgAssetProxyUrl(c.handle, c.logo_url, "logo"),
      verified: c.verified,
    });
  }
  return buildPublicProfileClubs(rows, proxied);
}

/**
 * Public profile bootstrap by handle. Powers the static prototype's
 * viewer-mode render at `/html/profile.html?handle=<handle>` (P1-011b)
 * and logged-out share-link visits (iMessage in-app browser, etc).
 *
 * Response is `vibe_user_v1`-shaped so the same `renderUserSections`
 * code path that paints the owner's data also paints visited users.
 * Counts come from `getCountsFor`; the viewer's connection state to
 * the visited user (none / following / followed_by / connected / self)
 * is included so the Follow button can initialize correctly without
 * a second roundtrip (P1-013). Logged-out visitors get follow state
 * `none` — a follow still 401s until they sign in.
 *
 * The profile row is ALWAYS read with the service-role client against
 * the public column list above: `users` RLS is authenticated-only (so
 * anonymous visitors need it), and `resume_redactions` is no longer
 * SELECT-granted to `authenticated` (migration 20260905100000) because
 * bar geometry must never reach a non-owner — this route strips it
 * below, and the column grant is what makes that strip unbypassable.
 * The viewer's own client is still used for the block / follow reads.
 *
 * Because that read is service-role, THIS ROUTE is what hides a suspended or
 * banned student's profile from the rest of campus — RLS cannot do it here.
 * See the restriction check below, right after the row is found and before any
 * of it is spoken out loud.
 *
 * `?clubs=1` adds the clubs the person shows ({@link loadShownClubs}). They
 * come after the restriction and block checks like everything else, so a
 * blocked or restricted profile never lists them.
 */
export async function GET(req: Request, ctx: RouteContext) {
  const { handle: rawHandle } = await ctx.params;
  const handle = (rawHandle || "").trim().toLowerCase();
  if (!handle) {
    return NextResponse.json({ ok: false, error: "Missing handle" }, { status: 400 });
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user: viewer },
  } = await supabase.auth.getUser();

  // SIGNED OUT, this read is counted for the caller's network before the
  // handle is looked up (limits plan Wave 2, B2.3; anon-read-limit.ts says
  // how), so a probe for a handle nobody has costs the same as one that
  // exists, and past the cap both get the same 429. Signed in, nothing is
  // counted: this is the busiest read in the app (hover cards, chat
  // previews).
  if (!viewer) {
    const verdict = await anonReadLimit(req, "profile");
    if (!verdict.allowed) return anonReadRefusal(verdict);
  }

  // `service` reads the profile row (see the docblock) and the counts;
  // `reader` is the client used for the pinned post — the viewer's own
  // when signed in so that read stays RLS-scoped, the service role
  // otherwise.
  let service: SupabaseClient;
  try {
    service = createSupabaseServiceClient();
  } catch {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  const reader: SupabaseClient = viewer ? supabase : service;

  // Before migration M1 the campus columns don't exist, and before
  // 20260926100000 `profile_layout` doesn't; a missing-column error naming
  // one of those (and only that) falls back to the legacy label, which still
  // renders a badge, and to the default layout.
  // `layoutRead` false = the retry below ran without `profile_layout`, so
  // nothing says which widgets the owner hid: the résumé is then withheld
  // from every non-owner (fail closed for the one that matters most).
  let layoutRead = true;
  let { data: row, error } = (await service
    .from("users")
    .select(PUBLIC_PROFILE_SELECT)
    .eq("handle", handle)
    .maybeSingle()) as PublicProfileRead;
  if (error && isMissingColumnError(error, [...M1_USER_COLUMNS, "profile_layout"])) {
    layoutRead = false;
    ({ data: row, error } = (await service
      .from("users")
      .select(BASE_PUBLIC_PROFILE_SELECT)
      .eq("handle", handle)
      .maybeSingle()) as PublicProfileRead);
  }

  if (error) {
    console.error("[users/:handle/bootstrap]", error);
    return NextResponse.json({ ok: false, error: "Request failed" }, { status: 500 });
  }
  if (!row) {
    return NextResponse.json({ ok: false, error: "User not found" }, { status: 404 });
  }

  const targetIdRaw = (row as { id: string }).id;
  const isOwner = !!viewer && viewer.id === targetIdRaw;
  // Only a platform admin gets past a restriction below; the résumé stays
  // withheld from them all the same (/api/resume has no admin exception).
  let targetRestricted = false;

  // A suspended or banned student's profile is not visible to other students.
  // /account/suspended says that in as many words ("Your profile, posts and
  // comments aren't visible to anyone on Vibe any more"), and this is the route
  // that makes it true: it reads with the service role, so no RLS policy stands
  // behind it, and without this check a visitor still got the name, handle,
  // school badge, counts and follow state of someone who had been banned.
  //
  // The answer is the SAME 404 an unknown handle gets, word for word. A body
  // that said "this account is restricted" would hand every student a way to
  // find out who a moderator has acted on, which is nobody else's business.
  //
  // Two people still see it. The student themselves — hiding their own profile
  // from them would read as "you were deleted", and the notice promises the
  // opposite. And a platform admin, because the moderation screens link
  // straight to a profile and a moderator reviewing an appeal has to be able to
  // look at what they acted on.
  //
  // THE SELF CHECK COMES FIRST, before the restriction read rather than after
  // it, and that ordering is the whole point of the `if` below. This is the
  // hottest read in the app — every profile card, every @mention hover
  // (public/html/_profilePreview.js), every share link — and a restricted
  // student loading their OWN profile must not depend on a second table being
  // up. With the read inside the branch, your own profile costs exactly what it
  // cost before, and the admin read costs nothing at all until the row really
  // is restricted.
  //
  // A restriction read that FAILED is not "not restricted": it answers 500, the
  // same way the block read below does, because one bad minute on the database
  // must not put a banned student's profile back in front of the campus.
  if (!isOwner) {
    const restriction = await getActiveRestriction(targetIdRaw);
    if (!restriction.ok) {
      return NextResponse.json({ ok: false, error: "Request failed" }, { status: 500 });
    }
    if (restriction.restriction) {
      targetRestricted = true;
      const isAdmin = viewer ? (await requirePlatformAdmin()).ok : false;
      if (!isAdmin) {
        return NextResponse.json({ ok: false, error: "User not found" }, { status: 404 });
      }
    }
  }

  // Block-aware short-circuit. One round-trip pulls every block row
  // between viewer + target (both directions) so we can answer:
  //   - target blocked viewer  → "Profile unavailable. This account has
  //                              restricted you." (no Unblock; we don't
  //                              leak that the block came from them)
  //   - viewer blocked target  → "You blocked Andres. Unblock to see
  //                              their content." (Unblock CTA)
  // RLS on `blocks` allows either party to read the row (migration
  // 20260515000000_blocks_select_either_party). Posts, bio, counts are
  // NOT included in either branch — both intentionally omit content.
  // The read goes through the one block-pair module (rulings M11), the same
  // as the three list routes. A refused read is unknown, not "not blocked":
  // it answers 500, because the profile, and the counts read below with the
  // service client, must never reach a blocked viewer.
  if (viewer) {
    const pair = await loadPairBlock(supabase, viewer.id, targetIdRaw);
    if (!pair.ok) {
      console.error("[users/:handle/bootstrap blocks]", pair.error);
      return NextResponse.json({ ok: false, error: "Request failed" }, { status: 500 });
    }
    if (pair.blocked) {
      const viewerBlockedTarget = pair.viewerBlockedTarget;
      // `blocked` with neither flag set is loadPairBlock failing closed on a
      // row it could not place. Show the neutral "Profile unavailable" copy,
      // which offers no Unblock.
      const targetBlockedViewer = pair.targetBlockedViewer || !viewerBlockedTarget;
      return NextResponse.json({
        ok: true,
        blockedByTarget: targetBlockedViewer,
        viewerHasBlocked: viewerBlockedTarget,
        vibeUser: {
          id: targetIdRaw,
          name: (row as { name: string | null }).name,
          handle: (row as { handle: string | null }).handle,
          avatarPhoto: (row as { avatar_url: string | null }).avatar_url,
          _isViewerMode: true,
          _viewerFollowState: "none",
          _blockedByTarget: targetBlockedViewer,
          _viewerHasBlocked: viewerBlockedTarget,
        },
      });
    }
  }

  // Logged-out share-link visitors get the profile card but not the
  // documents. Resumes now live in the PRIVATE `resumes` bucket and are
  // only reachable through GET /api/resume/<key>, which itself 401s
  // anonymous callers — this strip stays as defense in depth (and keeps
  // external-link resumes + redaction geometry off the anonymous payload).
  // "What are you here for?" is blanked too (ruling H6): students answered
  // it in onboarding without being told it would show on their profile, so
  // only its owner sees it (`vibeUser.lookingFor` is `[]` here).
  const rowForViewer = viewer
    ? (row as Record<string, unknown>)
    : {
        ...(row as Record<string, unknown>),
        resume_url: null,
        resume_docs: [],
        resume_redactions: [],
        looking_for: [],
      };

  // HIDDEN WIDGETS ARE BLANKED HERE, ON THE SERVER, for everyone but the
  // owner (S67 security wave 2, A1; report #3). Hiding a widget used to stop
  // only the drawing: its bio / experience / skills / working-on / résumé
  // still shipped, next to the list of what was hidden. Now a non-owner gets
  // the hidden widgets' fields empty AND `hidden: []`, so a hidden widget
  // reads exactly like one never filled in (both surfaces skip an empty
  // widget for visitors). It MUST run before buildVibeUserV1FromProfile: the
  // builder fills an empty tagline from the bio's first line.
  const viewed = normalizeProfileView(rowForViewer);
  // A hidden Clubs widget (Oct 18 2026) is answered here too, from `hidden`
  // as the owner saved it: the blanking just below empties that list for
  // non-owners, and the club rows aren't on the ProfileView to blank.
  // Without `profile_layout` (layoutRead false, the legacy select) nothing
  // says whether Clubs is hidden, so non-owners get none: fail closed, as
  // the résumé does below.
  const clubsShown =
    isOwner || (layoutRead && clubsVisibleToViewer({ isOwner, layout: viewed.profile_layout }));
  let profile = blankHiddenWidgets(viewed, { isOwner });

  // Résumé keys go only to viewers the proxy will serve (report #5, product
  // call 4): school-verified, the owner not restricted, the résumé not
  // hidden. Otherwise the widget is simply empty, never a Download that 404s.
  // The verification read runs only when there is a résumé left to hand out
  // (a few rows), because this is the busiest read in the app.
  if (!isOwner && hasResume(profile)) {
    const viewerVerified = viewer ? await readViewerVerified(service, viewer.id) : false;
    const open = resumeVisibleToViewer({
      isOwner,
      viewerVerified,
      ownerRestricted: targetRestricted,
      layoutHidesResume: !layoutRead,
    });
    if (!open) profile = stripResumeKeys(profile);
  }

  // Signed-in NON-OWNER viewers: redaction bars are burned into the bytes
  // server-side (GET /api/resume/<key> signs a derivative), so the bar
  // geometry must never leave the server — strip it. And because we can
  // only redact files we host, an EXTERNAL-link doc that has bars is hidden
  // from viewers entirely. A bar covers a document by its docKey (legacy
  // bars: by position in the sanitised portfolio — resume_docs, or
  // [resume_url] when empty — the same list the proxy route uses), worked
  // out BEFORE filtering so a dropped doc can't shift its neighbours' bars.
  // Fail closed: when any bar covers no listed document the bars and the
  // list are out of step, nobody can say which external doc a bar was for,
  // so every external doc is hidden (the proxy refuses the hosted ones).
  // The stored bars are read strictly (as the proxy reads them): a key that
  // names nothing storable counts as unmatched rather than as a position.
  if (viewer && viewer.id !== profile.id) {
    const refs = resumePortfolioRefList(profile.resume_docs, profile.resume_url);
    const storedBars = sanitizeResumeRedactions(
      (row as Record<string, unknown>).resume_redactions,
      { strict: true },
    );
    const outOfStep = hasUnmatchedRedactions(storedBars, refs);
    const redacted = redactedDocIndexes(storedBars, refs);
    const hideExternal = (i: number) => outOfStep || redacted.has(i);
    if (profile.resume_docs.length > 0) {
      profile.resume_docs = profile.resume_docs.filter(
        (d, i) => parseResumeDocRef(d.url) !== null || !hideExternal(i),
      );
      // The portfolio was docs-based; never let an emptied list fall back
      // to a resume_url the viewer was not meant to see (and which the
      // proxy would 404 anyway, since it is not in the portfolio).
      profile.resume_url = null;
    } else if (
      profile.resume_url &&
      parseResumeDocRef(profile.resume_url) === null &&
      hideExternal(0)
    ) {
      profile.resume_url = null;
    }
    profile.resume_redactions = [];
    // Ruling H6: the "Here for" answer is shown to its owner only, until
    // Franky decides whether it becomes public. Blanked for every other
    // signed-in viewer, the same as for the signed-out branch above.
    profile.looking_for = [];
  }

  // `appShell: true` is for OWNER bootstrap; viewer bootstrap stays
  // false so the persistence layer doesn't try to sync the viewed
  // user's data as if it were the viewer's own.
  const vibeUser = buildVibeUserV1FromProfile(profile, { appShell: false });

  const targetId = profile.id;
  // Clubs only when asked (`?clubs=1`, review item 30): this route is also
  // every hover card and @mention preview, which never draw clubs. Signed-out
  // visitors may ask too, because a profile is public (Privacy Policy 5a).
  const wantClubs = new URL(req.url).searchParams.get("clubs") === "1";
  const [counts, follow, mutual, clubs] = await Promise.all([
    // Service client (T1): policy `connections_select_either_party` shows the
    // viewer's own client only edges they are part of, so the target's
    // follower / following / connection counts need service. Safe here:
    // blocked pairs were answered above, counts are public, and only the
    // three numbers leave (`vibeUser.counts` below).
    getCountsFor(service, targetId),
    viewer
      ? getFollowState(supabase, viewer.id, targetId)
      : Promise.resolve("none" as const),
    // "N mutual" on a visited profile. Deliberately the service client, not
    // `reader`: the intersection has to read the TARGET's connection rows as
    // well as the viewer's, and `reader` is the cookie client whenever a
    // viewer exists, so RLS could silently zero this the way it zeroed view
    // counts. Only the resulting number leaves the route. The helper already
    // returns 0 for a self-view, and we pass 0 when signed out.
    viewer
      ? getMutualCount(service, viewer.id, targetId)
      : Promise.resolve(0),
    // A hidden Clubs widget reads as no clubs shown, without reading them.
    !wantClubs
      ? Promise.resolve(undefined)
      : clubsShown
        ? loadShownClubs(service, targetId)
        : Promise.resolve([] as PublicProfileClub[]),
  ]);

  vibeUser.counts = {
    followers: String(counts.followers),
    following: String(counts.following),
    connections: String(counts.connections),
    mutual: String(mutual),
  };
  vibeUser._isViewerMode = true;
  vibeUser._viewerFollowState = follow;

  // Optional column — split query so missing-column errors during
  // migration deploy lag don't take the whole route down.
  let pinnedPostId: string | null = null;
  try {
    const { data: pinRow } = await reader
      .from("users")
      .select("pinned_post_id")
      .eq("id", profile.id)
      .maybeSingle();
    if (pinRow && typeof pinRow.pinned_post_id === "string") {
      pinnedPostId = pinRow.pinned_post_id;
    }
  } catch {
    /* column may not exist yet; ignore */
  }
  // A club's post speaks as the club, alone (Franky, Dec 7, 2026;
  // src/lib/posts/club-voice.ts). New pins of one are refused
  // (PATCH /api/me/pinned), but one pinned before that would still tie this
  // person to the club's post for every visitor, so only the owner gets it
  // back. A read that fails sends no pin, never the club's post id.
  if (pinnedPostId && !isOwner) {
    const { data: pinned, error: pinErr } = await service
      .from("posts")
      .select("org_id")
      .eq("id", pinnedPostId)
      .maybeSingle();
    if (pinErr) console.error("[users/:handle/bootstrap pinned club check]", pinErr);
    if (pinErr || (pinned && (pinned as { org_id?: unknown }).org_id)) pinnedPostId = null;
  }
  vibeUser.pinnedPostId = pinnedPostId;

  // `clubs` sits beside `vibeUser`, not in it, so the vibe_user_v1 shape stays
  // exactly what the builder makes. Absent without `?clubs=1`; null when the
  // read failed (draw no Clubs section); `[]` when none are shown or the
  // owner hid the Clubs widget. Each entry is a PublicProfileClub
  // (lib/profile/club-flair.ts): {handle, name, logo_url, verified, title,
  // since: "2026-09"}, in the person's order.
  return NextResponse.json(
    clubs === undefined ? { ok: true, vibeUser } : { ok: true, vibeUser, clubs },
  );
}
