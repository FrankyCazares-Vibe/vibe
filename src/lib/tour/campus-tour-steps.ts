/**
 * The campus tour's bubbles, computer and phone (first run, Oct 24 2026;
 * handoffs/2026-10-23-onboarding-review/PLAN.md beats 9-12 and 14). Franky's
 * order (his words, Oct 24 evening): Otto first, then the feed, then the
 * left side (Your clubs, each club's Board), then the right (Tonight, school
 * and club events). With first light (./first-light.ts) the page arrives
 * with only Otto and each bubble brings its part in, through `onShow`. It
 * shows instead of asking: no photo ask, no post ask, and nothing that
 * sounds like the Otto agent ("threads the right matches").
 *
 * The engine (`public/html/_otto-tour.js`) renders `title` and `body` as
 * HTML. The only outside words that go in are the campus short name from our
 * own table (`campusRowById(...).shortName`), escaped here anyway; never a
 * club name, the URL or a server string.
 *
 * Computer: `campusTourSteps(campus, hasSize)` drops every step whose target
 * has no size before the tour starts (a missing target floats the bubble in
 * mid-screen), and picks where "Your clubs" is: the left column at 1400px and
 * up, the folded strip above Tonight at 1100-1399px when it has clubs in it,
 * otherwise the tabs.
 *
 * One tour, five pages (Franky, Dec 3, 2026): Campus, your profile, Network,
 * Messages, then Otto (`TOUR_ORDER`), the same on both devices, from
 * onboarding and from Settings > Replay tour. Each part's last button names
 * the next one (`TOUR_NEXT_LABEL`); Done hands on through `vibe_tour_pending`
 * and Skip ends the whole tour. It still only shows: no part asks for a
 * photo, a bio or a post.
 *
 * Type-only import, so node tests load it under plain type stripping.
 */

import type { FirstLightPart } from "./first-light";

export type CampusTourStep = {
  selector: string;
  title: string;
  body: string;
  endLabel?: string;
  nextLabel?: string;
  /** Runs once as the bubble opens: brings this step's part of the page in. */
  onShow?: () => void;
};

/** Brings a held part of the page in (first-light's `light`); a no-op stand-in by default. */
export type LightPart = (part: FirstLightPart) => void;
const noLight: LightPart = () => {};

/** What each computer bubble points at. */
export const CAMPUS_TOUR_TARGETS = {
  /** The Otto orb, bottom right (OttoCorner.tsx). Fixed, so nothing scrolls. */
  otto: "#otto-corner",
  /**
   * The feed's first screen (its heading, the strip and the composer), not
   * the whole `#campus-feed` column: the engine centres its target, and the
   * whole column would scroll the page away from the side columns.
   */
  feed: "#campus-feed-top",
  /** The Tonight panel itself, not the right column (which also holds the folded clubs strip). */
  tonight: ".tonight-feed-right .tonight-panel",
  /** Your clubs, 1400px and up: the left column's tray. */
  clubsPanel: ".tonight-feed-left .tonight-tray",
  /** Your clubs, 1100-1399px: the folded strip, drawn only once it has clubs. */
  clubsFold: ".tonight-feed-right .tonight-fold",
  /** Everything else: the Feed / Events / Clubs / Map pills. */
  tabs: "#campus-tabs",
} as const;

/** The campus part's last button, on both devices: Done goes on to the profile. */
export const NEXT_TO_PROFILE = "Next: your profile →";
/** The profile part's last button: Done goes on to Network. */
export const NEXT_TO_NETWORK = "Next: your people →";
/** The Network part's last button: Done goes on to Messages. */
export const NEXT_TO_MESSAGES = "Next: your messages →";
/** The Messages part's last button: Done goes on to Otto. */
export const NEXT_TO_OTTO = "Next: Otto →";

/** The left side's loading rows: while they're up, the folded strip can't have drawn yet. */
export const CLUBS_LOADING_SELECTOR = ".tonight-feed-left .tonight-clubs-loading";

const accent = (word: string) => `<span class="accent">${word}</span>`;

/** Plain text for the bubble's HTML. */
export function escapeTourText(text: string): string {
  return text.replace(/[&<>"']/g, (c) =>
    c === "&" ? "&amp;" : c === "<" ? "&lt;" : c === ">" ? "&gt;" : c === '"' ? "&quot;" : "&#39;",
  );
}

/** The campus short name, escaped, or null when there isn't one. */
function campusName(campus: string | null): string | null {
  const name = typeof campus === "string" ? campus.trim() : "";
  return name ? escapeTourText(name) : null;
}

/** "Hi again. I'm Otto." Both devices; the body says where he lives. */
export const OTTO_TITLE = `Hi again. I'm ${accent("Otto")}.`;

/** The feed bubble, the same words on both devices. */
export function feedBubble(campus: string | null): { title: string; body: string } {
  const name = campusName(campus);
  return {
    title: `This is ${name ?? "your campus"}, ${accent("live")}.`,
    body: "What students and clubs here are posting. Clubs and people you follow come first.",
  };
}

/**
 * The computer tour, in order, with every step whose target has no size
 * dropped. `hasSize(selector)` answers whether that element is on the page
 * with a width and a height (the caller measures; tests pass a stand-in).
 */
export function campusTourSteps(
  campus: string | null,
  hasSize: (selector: string) => boolean,
  light: LightPart = noLight,
): CampusTourStep[] {
  const name = campusName(campus);
  const T = CAMPUS_TOUR_TARGETS;
  const clubsAt = [T.clubsPanel, T.clubsFold].find((s) => hasSize(s));
  const steps: CampusTourStep[] = [
    {
      selector: T.otto,
      title: OTTO_TITLE,
      body: "I live down here. Click me for what's new and your messages.",
    },
    { selector: T.feed, ...feedBubble(campus), onShow: () => light("feed") },
    clubsAt
      ? {
          selector: clubsAt,
          title: `Your ${accent("clubs")}.`,
          body: "The newest Board update from each club you follow or join shows up here.",
          onShow: () => light("clubs"),
        }
      : {
          selector: T.tabs,
          title: `Find your ${accent("clubs")}.`,
          body: `The Clubs tab has every club ${name ? `at ${name}` : "on your campus"}. Follow one and its updates come to you.`,
          onShow: () => light("clubs"),
        },
    {
      selector: T.tonight,
      title: `What's on ${accent("tonight")}.`,
      body: `School and club events ${name ? `at ${name}` : "on your campus"}, tonight and this week.`,
      onShow: () => light("tonight"),
    },
  ];
  return endingOn(steps.filter((s) => hasSize(s.selector)), NEXT_TO_PROFILE);
}

/** The steps with the last one's button set to `label` (the next part's name). */
export function endingOn(steps: CampusTourStep[], label: string): CampusTourStep[] {
  if (steps.length === 0) return steps;
  const out: CampusTourStep[] = steps.map((step) => {
    const { endLabel: _was, ...rest } = step;
    void _was;
    return rest;
  });
  out[out.length - 1] = { ...out[out.length - 1]!, endLabel: label };
  return out;
}

/**
 * The school email tip (Franky, Dec 1, 2026): one more bubble, only for an
 * account without the check. It's optional. Until Dec 9 the words named the
 * one thing it unlocked, opening other people's résumés; careers are off now
 * (src/lib/profile/career-off.ts) and no one opens a résumé, so the tip only
 * says what the check adds. They name the mark the way
 * the profile shows it, a ring that says "School email confirmed"
 * (src/lib/profile/badge-marks.ts). Our own words and link only, as
 * everything here is rendered as HTML.
 */
export const VERIFY_TIP_TITLE = `Want the school email ${accent("check")}?`;
export const VERIFY_TIP_BODY =
  'It\'s optional. Confirm your school email in <a href="/settings#school-email" style="color:#FF5C35;font-weight:700;text-decoration:underline;">Settings</a> and your profile shows "School email confirmed."';

/**
 * The tour with the tip added, for someone without the check: the tip goes
 * last and takes over the last button (the next part's name). Unchanged for
 * everyone else (`show` false: the check is there,
 * or the read that would say otherwise failed), for an empty tour, or when
 * the tip's target isn't drawn (`hasSize`), so it never floats mid-screen.
 */
export function withVerifyTip(
  steps: CampusTourStep[],
  selector: string,
  show: boolean,
  hasSize: (selector: string) => boolean = () => true,
): CampusTourStep[] {
  if (show !== true || steps.length === 0 || !hasSize(selector)) return steps;
  const tip: CampusTourStep = { selector, title: VERIFY_TIP_TITLE, body: VERIFY_TIP_BODY };
  const label = steps[steps.length - 1]?.endLabel ?? NEXT_TO_PROFILE;
  return endingOn([...steps, tip], label);
}

/** The phone's Tonight card, inside the feed (null while loading or with nothing on). */
export const PHONE_TONIGHT_TARGET = "#otto-mobile-tour-feed .tonight-card";

/** The phone's Your clubs band, inside the feed (null only when both of its reads failed). */
export const PHONE_CLUBS_TARGET = "#otto-mobile-tour-feed .your-clubs-row";

/**
 * The phone tour (no floating Otto on phones), in Franky's order: the Otto
 * tab, the feed, Your clubs, the Tonight card when there is one, then the
 * tabs. With first light the feed, the clubs band and the card each come in
 * as their bubble opens. The dead Chat tab and the
 * "Your turn… post" ask are gone. `hasSize` drops any step with nothing to
 * point at (by default nothing is dropped).
 */
export function phoneCampusTourSteps(
  campus: string | null,
  hasSize: (selector: string) => boolean = () => true,
  light: LightPart = noLight,
): CampusTourStep[] {
  const name = campusName(campus);
  const steps: CampusTourStep[] = [
    {
      selector: "#otto-mobile-tour-network-otto",
      title: OTTO_TITLE,
      body: "That's me down here, the otto tab: what's coming up and what's new for you. Messages is right next door.",
    },
    { selector: "#otto-mobile-tour-feed", ...feedBubble(campus), onShow: () => light("feed") },
    {
      selector: PHONE_CLUBS_TARGET,
      title: `Your ${accent("clubs")}.`,
      body: "The newest Board update from each club you follow or join shows up here.",
      onShow: () => light("clubs"),
    },
    {
      selector: PHONE_TONIGHT_TARGET,
      title: `What's on ${accent("tonight")}.`,
      body: `School and club events ${name ? `at ${name}` : "on your campus"}, tonight and this week.`,
      onShow: () => light("tonight"),
    },
    {
      selector: "#otto-mobile-tour-tabs",
      title: `Clubs and events, ${accent("one swipe over")}.`,
      body: "Feed, Events, Clubs and Map. Every club on campus is under Clubs.",
    },
  ];
  // Any step whose target isn't drawn is dropped, as on the computer: the
  // Tonight card when nothing is on, and the Otto tab when the tab bar is
  // hidden (an open dialog hides it), so no bubble points at nothing. The
  // last one left names the next part.
  return endingOn(steps.filter((s) => hasSize(s.selector)), NEXT_TO_PROFILE);
}

// ── On the page (computer) ─────────────────────────────────────────────────

/** The element is on the page with a width and a height (what the engine can spotlight). */
export function targetHasSize(selector: string): boolean {
  if (typeof document === "undefined") return false;
  let el: Element | null = null;
  try {
    el = document.querySelector(selector);
  } catch {
    return false;
  }
  if (!el) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

/** Resolves once `check()` is true, or after `ms` whatever it says. Never rejects. */
export function waitUntil(check: () => boolean, ms: number, every = 100): Promise<void> {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const tick = () => {
      let done = false;
      try {
        done = check();
      } catch {
        done = false;
      }
      if (done || Date.now() - startedAt >= ms) resolve();
      else setTimeout(tick, every);
    };
    tick();
  });
}

// ── Start rule (both devices) ──────────────────────────────────────────────

export type TourLeg = "profile" | "campus" | "network" | "messages" | "otto";

/** The tour's parts, in order (Dec 3, 2026): first run and Replay alike. */
export const TOUR_ORDER: readonly TourLeg[] = ["campus", "profile", "network", "messages", "otto"];

/** Where each part's page is: `/profile` is the owner's own profile on both devices. */
export const TOUR_PAGES: Readonly<Record<TourLeg, string>> = {
  campus: "/campus",
  profile: "/profile",
  network: "/network",
  messages: "/messages",
  otto: "/otto",
};

/** Each part's "seen" key in localStorage (Replay tour clears them all). */
export const TOUR_SEEN_KEYS: Readonly<Record<TourLeg, string>> = {
  campus: "vibe_campus_tour_seen_v1",
  profile: "vibe_profile_tour_seen_v1",
  network: "vibe_network_tour_seen_v1",
  messages: "vibe_messages_tour_seen_v1",
  otto: "vibe_otto_tour_seen_v1",
};

/** Each part's last button: the next part's name, or "Got it" on the last. */
export const TOUR_NEXT_LABEL: Readonly<Record<TourLeg, string>> = {
  campus: NEXT_TO_PROFILE,
  profile: NEXT_TO_NETWORK,
  network: NEXT_TO_MESSAGES,
  messages: NEXT_TO_OTTO,
  otto: "Got it",
};

/**
 * Where Done on this part goes: the next part and its page, or null after
 * the last. The static profile page can't import this; it hands on to
 * Network by hand (public/html/profile.html), and a test keeps the two in step.
 */
export function tourHandoff(leg: TourLeg): { next: TourLeg; dest: string } | null {
  const next = TOUR_ORDER[TOUR_ORDER.indexOf(leg) + 1];
  return next ? { next, dest: TOUR_PAGES[next] } : null;
}

export type TourStartInput = {
  leg: TourLeg;
  /** `localStorage.vibe_tour_pending`; null when unset or storage failed. */
  pending: string | null;
  /** This leg's seen key is "1"; false when unset or storage failed. */
  seen: boolean;
  /** `?welcome=1` is on the URL. */
  welcome: boolean;
};

/**
 * Whether a tour starts on this visit, the same rule on the phone and the
 * computer:
 * - "start": the pending flag names this leg (whatever "seen" says, so the
 *   second person to finish onboarding on a shared laptop still gets it), or
 *   it's the campus leg on `?welcome=1` and this browser hasn't seen it.
 * - "strip": campus leg on `?welcome=1` that was already seen, with no
 *   pending flag for it: drop the param so a refresh stays quiet.
 * - "none": nothing to do.
 */
export function tourStartDecision(i: TourStartInput): "start" | "strip" | "none" {
  if (i.pending === i.leg) return "start";
  if (i.leg !== "campus" || !i.welcome) return "none";
  return i.seen ? "strip" : "start";
}

// ── The later parts: Network, Messages and Otto (Dec 3, 2026) ──────────────
// Their pages draw from data, so each part's caller waits for its targets,
// keeps the bubbles whose target is drawn (`targetHasSize`), and gives the
// last one its part's button (`endingOn(steps, TOUR_NEXT_LABEL[leg])`). A part
// with nothing drawn hands straight on, so the tour never stalls.

/** Network, both devices: one bubble on the tabs. */
export const NETWORK_BUBBLE = {
  title: `Your ${accent("people")}, sorted.`,
  body: "Your connections, who you follow, your followers, and people you may know from your clubs.",
};

const MESSAGES_BUBBLE = {
  title: `Your ${accent("messages")}.`,
  body: "Chats, group chats and your clubs' rooms. A first message from someone you're not connected with waits in Requests.",
};

/** What the computer's Messages bubbles point at (MessagesDesktop; the older page is one frame). */
export const MESSAGES_TARGETS = {
  /** All, Chats, Clubs, Requests (InboxWide.tsx). */
  inbox: '.vibe-inbox-wide [role="tablist"]',
  /** "Your week", the band across the top (WeekBand.tsx). */
  week: ".vibe-band",
  /** The older static Messages page, in its frame (MessagesSwitch.tsx). */
  frame: ".vibe-messages-iframe",
  /** The phone's All, Chats, Clubs, Requests (MessagesHome.tsx). */
  phoneInbox: '[role="tablist"][aria-label="Show"]',
  /** The phone's "Your week" (YourWeek.tsx). */
  phoneWeek: 'section[aria-labelledby="your-week-heading"]',
} as const;

/** The computer's Messages part: the inbox and Your week, or the whole frame on the older page. */
export function messagesTourSteps(hasSize: (selector: string) => boolean): CampusTourStep[] {
  const M = MESSAGES_TARGETS;
  const steps: CampusTourStep[] = [
    { selector: M.inbox, ...MESSAGES_BUBBLE },
    {
      selector: M.week,
      title: `Your ${accent("week")}.`,
      body: "The events you're going to, day by day. Click a day for the month.",
    },
  ].filter((s) => hasSize(s.selector));
  if (steps.length === 0 && hasSize(M.frame)) {
    steps.push({ selector: M.frame, title: MESSAGES_BUBBLE.title, body: "Chats, group chats and your clubs' rooms, all here." });
  }
  return endingOn(steps, TOUR_NEXT_LABEL.messages);
}

/** The phone's Messages part. */
export const PHONE_MESSAGES_STEPS: CampusTourStep[] = [
  { selector: MESSAGES_TARGETS.phoneInbox, ...MESSAGES_BUBBLE },
  {
    selector: MESSAGES_TARGETS.phoneWeek,
    title: `Your ${accent("week")}.`,
    body: "The events you're going to, day by day. Tap a day for the month.",
  },
];

/** What the Otto bubbles point at: the computer's desk (OttoDeskColumns.tsx) and the phone's (OttoMobile.tsx). */
export const OTTO_TARGETS = {
  ready: ".odc-c1",
  coming: ".odc-c2",
  tabs: ".odc-tabs",
  phoneTop: ".odm-top",
  phoneTabs: ".odm-seg",
} as const;

/** The computer's Otto part: what needs you, what's coming up and new, then Stats and Settings. Ends the tour. */
export function ottoTourSteps(hasSize: (selector: string) => boolean): CampusTourStep[] {
  const O = OTTO_TARGETS;
  const steps: CampusTourStep[] = [
    {
      selector: O.ready,
      title: `What ${accent("needs you")}.`,
      body: "Anything that's waiting on you shows up here first.",
    },
    {
      selector: O.coming,
      title: `Coming up, and ${accent("what's new")}.`,
      body: "What's on your calendar this week, and what happened while you were away.",
    },
    {
      selector: O.tabs,
      title: `Stats and ${accent("settings")}.`,
      body: "Stats shows how your posts and profile are doing. Settings is where you set Otto up.",
    },
  ].filter((s) => hasSize(s.selector));
  return endingOn(steps, TOUR_NEXT_LABEL.otto);
}

/** The phone's profile part (ProfileMobile): the cover, who you are, then search, edit and Settings. */
export const PHONE_PROFILE_STEPS: CampusTourStep[] = [
  {
    selector: "#otto-mobile-tour-cover",
    title: "This is you.",
    body: "Your cover and avatar set the tone. In edit mode you can swap either in a tap.",
  },
  {
    selector: "#otto-mobile-tour-identity",
    title: "Name, handle, bio.",
    body: "How everyone finds you and gets the gist. Your posts and portfolio live just below.",
  },
  {
    selector: "#otto-mobile-tour-actions",
    title: "Search, edit, Settings.",
    body: "Up here you search people and clubs on campus, edit your whole profile, and open Settings.",
  },
];

/** The phone's Network part: one bubble on the tabs. */
export const PHONE_NETWORK_STEPS: CampusTourStep[] = [{ selector: "#otto-mobile-tour-network-tabs", ...NETWORK_BUBBLE }];

/** The phone's Otto part. Ends the tour. */
export const PHONE_OTTO_STEPS: CampusTourStep[] = [
  {
    selector: OTTO_TARGETS.phoneTop,
    title: `Otto's ${accent("desk")}.`,
    body: "What needs you, what's coming up and what's new, in one place.",
  },
  {
    selector: OTTO_TARGETS.phoneTabs,
    title: `Desk, Saw, Stats, ${accent("Settings")}.`,
    body: "Saw is what happened while you were away. Stats shows how your posts and profile are doing. Settings is where you set Otto up.",
  },
];

// ── One count across the whole tour (Dec 11, 2026) ─────────────────────────
// A tester counted each part on its own ("2 / 3", then "1 / 4") and couldn't
// tell how long the tour was. The engine (public/html/_otto-tour.js) now
// counts across every part ("3 / 13"): it knows this part's own steps, carries
// how many the parts before really showed (sessionStorage), and adds the
// parts still to come from the plan below, so the total is known from the
// first bubble. A later page that draws fewer bubbles makes the total
// smaller then; it never ends short of, or past, its total.

export type TourDevice = "phone" | "computer";

/** The computer's profile part lives in public/html/profile.html (it can't import this); the test counts it there. */
export const COMPUTER_PROFILE_STEP_COUNT = 3;

/** The computer's Network part (NetworkPageClient.tsx): one bubble, NETWORK_BUBBLE. */
export const COMPUTER_NETWORK_STEP_COUNT = 1;

/**
 * How many bubbles each part shows when everything is drawn, per device:
 * the plan the engine counts the parts still to come with. The school email
 * tip isn't in it (it shows for some accounts only); the campus part counts
 * it as its own when it's there. The engine keeps a copy, pinned to this by
 * tour-progress.test.ts.
 */
export function tourPlannedSteps(device: TourDevice): Record<TourLeg, number> {
  const all = () => true;
  if (device === "phone") {
    return {
      campus: phoneCampusTourSteps(null, all).length,
      profile: PHONE_PROFILE_STEPS.length,
      network: PHONE_NETWORK_STEPS.length,
      messages: PHONE_MESSAGES_STEPS.length,
      otto: PHONE_OTTO_STEPS.length,
    };
  }
  return {
    campus: campusTourSteps(null, all).length,
    profile: COMPUTER_PROFILE_STEP_COUNT,
    network: COMPUTER_NETWORK_STEP_COUNT,
    messages: messagesTourSteps(all).length,
    otto: ottoTourSteps(all).length,
  };
}
