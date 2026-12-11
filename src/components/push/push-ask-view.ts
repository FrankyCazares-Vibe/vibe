/**
 * The push ask's rules and copy (plan §8.7, wave 3′b batch E1; rulings
 * B1–B6, W2, W13; critic-w3.md item 26). `PushAsk.tsx` is the thin React
 * side; everything it decides that can be tested without a browser is here.
 *
 * ONE ASK, THREE PLACES (B1): Otto's Today pane, the Campus banner slot and
 * the line above the composer after a first DM sent on this device. The
 * placements only mount `<PushAsk>`; this file decides what it says.
 *
 * WHAT SHOWS WHERE
 * - The store app, or the installed web app on a phone, with this device's
 *   status `off` → the push ask (B2). Never on `on` / `denied` / `hidden` /
 *   `unsupported` / `needs-install`, never before the status is known. (A
 *   computer: only at a moment, see COMPUTERS below.)
 * - An iPhone or Android BROWSER TAB → "Get the app", only once that store's
 *   listing URL is set (B3), and only while this device isn't getting
 *   notifications some other way (status `off`, or `needs-install` on an
 *   iPhone). One message per platform (B4): once a listing exists, a tab
 *   gets "Get the app" and never the web-push ask; Settings keeps its own
 *   switch. Before that, see AT THE RIGHT MOMENTS below.
 * - In-app browsers (Instagram, TikTok…) show nothing yet (B3). On Android
 *   those land in "android-other" together with Edge, Opera, Firefox and
 *   plain web views, which the platform can't tell apart, so no Android
 *   "other" tab gets "Get the app" either (its push ask: see below).
 * - `hidden` hides everything (W2): during the dark launch only founders on
 *   the allowlist ever see an ask.
 *
 * AT THE RIGHT MOMENTS (Dec 9, 2026; plan Wave 4A, overriding B1/B4 where
 * they differ). Two more placements, "join" (just joined or asked to join a
 * club) and "going" (just tapped Going). They only ever show after a tap
 * (requestPushMoment → PushMomentHost), never on a page load. There:
 * - an Android Chrome or Samsung TAB with status `off` is offered push
 *   directly (web push works there without installing) until the Play
 *   listing exists; same for the DM line after a first DM;
 * - an iPhone Safari (or other iPhone browser) TAB with `needs-install`
 *   gets the Home Screen coach ONCE per device (`vibe_home_screen_coach_v1`
 *   = "1" the first time it shows): needsInstallView's steps, a "Got it"
 *   and no prompt (iPhone web push only works from the Home Screen app).
 * Otto and Campus keep their rules: no tab ask until a listing exists.
 *
 * COMPUTERS AND OTHER ANDROID BROWSERS (Dec 11, 2026; launch checks B4, B5).
 * - A computer (Chrome, Edge, Firefox, Safari on a Mac; a tab or the
 *   installed app window) gets the push ask at the moments only, and only
 *   while the browser hasn't been asked yet (`permission` "default") and
 *   this device is `off`. The tap on Turn on starts the browser's own
 *   prompt. Otto, Campus and the DM line stay quiet there (Settings has the
 *   switch). "other" (Opera, Linux browsers we can't name) stays out.
 * - "android-other" (Edge, Firefox, Opera, and Android's web views) gets
 *   what an Android Chrome tab gets with no listing: push at the moments and
 *   the DM line, when `off`. A web view has no Push API, so it reads
 *   `unsupported` and shows nothing (B3 still holds in practice). It never
 *   gets "Get the app" (it may be an in-app browser), so its push ask stays
 *   after a listing exists.
 * - A join that navigates right away (the club's link) can't send its event
 *   to a page that is about to go: it leaves a PENDING moment in
 *   sessionStorage that the host picks up on the next page (below).
 *
 * RIGHT AFTER ONBOARDING (Franky, Dec 11, 2026: "have push notification
 * request be the next thing they see when finishing onboarding"). A sixth
 * placement, "onboarded": shown once Finish or Skip has SAVED, before the
 * app opens (OnboardedAsk.tsx; never in Replay). It follows the moments'
 * rules (the store app or installed web app, an Android tab and a computer
 * whose browser hasn't answered get the push ask; an iPhone tab gets the
 * Home Screen steps, with Continue), with two differences: it ignores the
 * shared snooze and the coach's "already shown" (it happens once per
 * account, and it is the one place this ask is guaranteed), and its "Not
 * now" writes the shared `moment` snooze. The joins INSIDE onboarding still
 * never raise a moment ask (OrgJoinControl's source "onboarding").
 *
 * "NOT NOW" (B5): Otto and Campus snooze for 14 days, each on its own, in
 * `vibe_push_ask_v1` = `{otto?, campus?, moment?}` (epoch ms); "join" and
 * "going" share the one `moment` snooze, so a Not now at one isn't asked
 * again a minute later at the other. The DM ask shows once
 * per device: `vibe_first_dm_ask_v1` = "1" the first time it shows. Storage
 * that can't be read or written means no ask at all (the component's job).
 *
 * Pure and client-safe: only `import type`, so `node --test` loads it with no
 * resolve hook (push-ask-view.test.ts).
 */

import type { AppShell } from "@/lib/native/detect";
import type { DevicePushStatus, TurnOnResult } from "@/lib/pwa/device-push";
import type { Platform } from "@/lib/pwa/display-mode";

export type AskPlacement = "otto" | "campus" | "dm" | "join" | "going" | "onboarded";

/** The placements that follow a tap (Dec 9): they share one snooze. */
export type MomentPlacement = "join" | "going";

export type PushAskInput = {
  placement: AskPlacement;
  /** useAppShell(): "ios-app" / "android-app" inside the store apps, else null. */
  shell: AppShell | null;
  /** useIsStandalone(): the installed web app (Home Screen / app window). */
  standalone: boolean;
  /** usePlatform(): null while the page hydrates. */
  platform: Platform | null;
  /** readDevicePush(); null until it answers. */
  status: DevicePushStatus | null;
  /** When "Not now" was last tapped at this placement (Otto / Campus), or null. */
  snoozedAt: number | null;
  /** The DM ask has already shown on this device. */
  dmShown: boolean;
  /** The iPhone Home Screen coach has already shown on this device. */
  coachShown: boolean;
  /** storeUrlFor(platform) from src/lib/native/store-links.ts. */
  storeUrl: string | null;
  now: number;
  /**
   * `Notification.permission` (null = unknown or no Notification API). Only
   * a computer reads it: there the ask needs "default" (never asked yet).
   */
  permission?: "default" | "granted" | "denied" | null;
};

export type PushAskView =
  | { kind: "none" }
  | { kind: "push"; title: string; body: string; cta: string }
  | { kind: "get-app"; title: string; body: string; href: string }
  | { kind: "coach"; title: string; body: string; cta: string };

export const PUSH_ASK_KEY = "vibe_push_ask_v1";
export const FIRST_DM_ASK_KEY = "vibe_first_dm_ask_v1";
/** The iPhone Home Screen coach: "1" once it has shown on this device. */
export const HOME_SCREEN_COACH_KEY = "vibe_home_screen_coach_v1";

const DAY_MS = 24 * 60 * 60 * 1000;
/** "Not now" on Otto or Campus hides that ask for 14 days (B5). */
export const SNOOZE_MS = 14 * DAY_MS;
/** How long "You're set." (or why it didn't work) stays before the ask goes. */
export const DONE_MS = 4000;

export const ASK_COPY = {
  otto: {
    title: "Get these on your lock screen",
    body: "Otto can tell you about messages, follows and your clubs, even when Vibe is closed.",
  },
  campus: {
    title: "Turn on notifications",
    body: "Know when someone messages you or your clubs post.",
  },
  // One line and a button (the composer is right below it).
  dm: { title: "Know when they reply", body: "" },
  join: {
    title: "Know when your club posts",
    body: "Turn on notifications for new events, Board posts and messages.",
  },
  going: {
    title: "Know if plans change",
    body: "Turn on notifications and we'll tell you if the event moves or is cancelled.",
  },
  // Right after onboarding (Dec 11): the first thing the new account sees.
  onboarded: {
    title: "Turn on notifications",
    body: "Know when your clubs post an event, when plans change, and when someone messages you.",
  },
  coach: { title: "Add Vibe to your Home Screen to get notifications" },
  gotIt: "Got it",
  /** The coach right after onboarding: the app opens next. */
  continue: "Continue",
  getApp: {
    title: "Vibe is better in the app",
    body: "Messages and club news on your lock screen.",
  },
  turnOn: "Turn on",
  getAppCta: "Get the app",
  notNow: "Not now",
  thanks: "You're set.",
  denied: "Notifications are blocked on this device. Vibe's Settings has the steps to turn them back on.",
  failed: "Couldn't turn on notifications. Try again.",
  appBuild: "Notifications aren't set up in this version of the app yet.",
  browser: "This browser can't get notifications.",
} as const;

const NONE: PushAskView = { kind: "none" };

/** A phone or tablet browser, installed or not (never the store apps or a computer). */
function isPhoneBrowser(p: Platform): boolean {
  return (
    p === "ios-safari" ||
    p === "ios-other-browser" ||
    p === "ios-in-app" ||
    p === "android-chrome" ||
    p === "android-samsung" ||
    p === "android-other"
  );
}

/** Browser tabs that may be sent to the store: no in-app browsers (B3), see the header. */
function getAppTab(p: Platform): boolean {
  return (
    p === "ios-safari" || p === "ios-other-browser" || p === "android-chrome" || p === "android-samsung"
  );
}

/** Android tabs that get web push without installing (Dec 9): Chrome and Samsung only. */
function androidPushTab(p: Platform): boolean {
  return p === "android-chrome" || p === "android-samsung";
}

/** A computer browser that can get web push (Dec 11): Chromium (Chrome, Edge), Safari on a Mac, Firefox. */
export function isComputer(p: Platform): p is "desktop-chromium" | "desktop-safari" | "firefox" {
  return p === "desktop-chromium" || p === "desktop-safari" || p === "firefox";
}

/** iPhone tabs that can add Vibe to the Home Screen (no in-app browsers). */
function iosCoachTab(p: Platform): p is "ios-safari" | "ios-other-browser" {
  return p === "ios-safari" || p === "ios-other-browser";
}

export function isMoment(placement: AskPlacement): placement is MomentPlacement {
  return placement === "join" || placement === "going";
}

/** The placements that follow a tap and share the moments' device rules: join, going, onboarded (Dec 11). */
function afterTap(placement: AskPlacement): boolean {
  return isMoment(placement) || placement === "onboarded";
}

/**
 * The Home Screen steps for an iPhone tab: the same words as the Settings
 * card's needsInstallView (src/components/settings/notifications-card-view.ts;
 * the test pins them together). Safari has the Share sheet; any other iPhone
 * browser is sent to Safari first.
 */
export function homeScreenSteps(platform: "ios-safari" | "ios-other-browser"): string {
  return platform === "ios-safari"
    ? "Tap Share, then Add to Home Screen, and open Vibe from there."
    : "Open this page in Safari, tap Share, then Add to Home Screen, and open Vibe from there.";
}

/** Within 14 days of "Not now". A time far off either way (a clock change) doesn't count. */
export function isSnoozed(snoozedAt: number | null, now: number): boolean {
  if (snoozedAt === null || !Number.isFinite(snoozedAt) || !Number.isFinite(now)) return false;
  return Math.abs(now - snoozedAt) < SNOOZE_MS;
}

/** No store listing for this tab yet ("" counts as none). */
function noListing(storeUrl: string | null): boolean {
  return storeUrl === null || storeUrl === "";
}

/**
 * Could any ask ever show here, whatever the device status and storage say?
 * The store app, the installed web app on a phone, a phone browser tab with
 * that store's listing URL, or (Dec 9) at a moment with no listing yet: an
 * Android Chrome / Samsung tab (join, going, dm) or an iPhone tab (join,
 * going). False while the platform is unknown. The component skips the
 * device read entirely when it's false (a computer, an in-app browser, an
 * iPhone tab on Otto or Campus before the App Store listing exists).
 */
export function askPossible(
  input: Pick<PushAskInput, "placement" | "shell" | "standalone" | "platform" | "storeUrl">,
): boolean {
  const { placement, shell, standalone, platform } = input;
  if (platform === null) return false;
  if (shell !== null) return true;
  // Dec 11: a computer at a moment, installed or not.
  if (isComputer(platform)) return afterTap(placement);
  if (standalone) return isPhoneBrowser(platform);
  if (platform === "android-other") return afterTap(placement) || placement === "dm";
  if (!getAppTab(platform)) return false;
  if (!noListing(input.storeUrl)) return true;
  if (androidPushTab(platform)) return afterTap(placement) || placement === "dm";
  return iosCoachTab(platform) && afterTap(placement);
}

/** What the ask shows here and now (B1–B5, Dec 9). Never more than askPossible allows (tested). */
export function pushAskView(input: PushAskInput): PushAskView {
  const { placement, shell, standalone, platform, status } = input;
  // Hydrating, or the device read hasn't answered: nothing yet (B2, W2).
  if (platform === null || status === null) return NONE;
  // Right after onboarding no snooze counts (it happens once per account).
  if (placement === "dm" ? input.dmShown : placement !== "onboarded" && isSnoozed(input.snoozedAt, input.now)) {
    return NONE;
  }

  // The store app, or the installed web app on a phone: the push ask (B2).
  if (shell !== null || (standalone && isPhoneBrowser(platform))) {
    return status.kind === "off" ? pushView(placement) : NONE;
  }
  // A computer (Dec 11): at a moment, only while the browser hasn't asked yet.
  if (isComputer(platform)) {
    if (!afterTap(placement)) return NONE;
    return status.kind === "off" && input.permission === "default" ? pushView(placement) : NONE;
  }
  if (standalone) return NONE;
  // Edge, Firefox, Opera on Android (Dec 11): Chrome's no-listing rule, always.
  if (platform === "android-other") {
    if (!afterTap(placement) && placement !== "dm") return NONE;
    return status.kind === "off" ? pushView(placement) : NONE;
  }
  if (!getAppTab(platform)) return NONE;

  // A phone browser tab with no listing yet (Dec 9): push on Android, the
  // Home Screen coach once on an iPhone, and only at the moments.
  if (noListing(input.storeUrl)) {
    if (androidPushTab(platform)) {
      if (!afterTap(placement) && placement !== "dm") return NONE;
      return status.kind === "off" ? pushView(placement) : NONE;
    }
    if (!iosCoachTab(platform) || !afterTap(placement)) return NONE;
    // Once per device at a join or a Going; right after onboarding, always.
    if (input.coachShown && placement !== "onboarded") return NONE;
    if (status.kind !== "needs-install") return NONE;
    return {
      kind: "coach",
      title: ASK_COPY.coach.title,
      body: homeScreenSteps(platform),
      cta: placement === "onboarded" ? ASK_COPY.continue : ASK_COPY.gotIt,
    };
  }

  // A phone browser tab: "Get the app", once the listing exists (B3, B4).
  if (status.kind !== "off" && status.kind !== "needs-install") return NONE;
  return {
    kind: "get-app",
    title: ASK_COPY.getApp.title,
    body: ASK_COPY.getApp.body,
    href: input.storeUrl as string,
  };
}

function pushView(placement: AskPlacement): PushAskView {
  const copy = ASK_COPY[placement];
  return { kind: "push", title: copy.title, body: copy.body, cta: ASK_COPY.turnOn };
}

// ── After the tap (B6) ──────────────────────────────────────────────────────

/**
 * What the ask does with turnOnDevicePush()'s answer (null = it rejected,
 * which it shouldn't): "done" shows `line` alone for DONE_MS, then goes;
 * "stay" keeps the buttons with `line` under them (null = say nothing: the
 * student dismissed the prompt); "hide" goes at once.
 */
export type AfterTurnOn =
  | { kind: "done"; line: string }
  | { kind: "stay"; line: string | null }
  | { kind: "hide" };

export function afterTurnOn(result: TurnOnResult | null, platform: Platform | null): AfterTurnOn {
  if (result === null) return { kind: "stay", line: ASK_COPY.failed };
  if (result.ok) return { kind: "done", line: ASK_COPY.thanks };
  const status = result.status;
  switch (status.kind) {
    case "on":
      return { kind: "done", line: ASK_COPY.thanks };
    case "denied":
      return { kind: "done", line: ASK_COPY.denied };
    case "unsupported":
      return { kind: "done", line: unsupportedLine(status.why, platform) };
    case "off":
      // "Not now" on the prompt says nothing; a timeout or a limit says why.
      return { kind: "stay", line: result.message ?? null };
    case "hidden":
    case "needs-install":
      return { kind: "hide" };
  }
}

/** Why this device can't get them after all (same words as the Settings card). */
function unsupportedLine(why: "browser" | "app-update" | "app-build", platform: Platform | null): string {
  if (why === "app-build") return ASK_COPY.appBuild;
  if (why === "browser") return ASK_COPY.browser;
  if (platform === "ios-app") return "Update Vibe from the App Store to turn on notifications.";
  if (platform === "android-app") return "Update Vibe from Google Play to turn on notifications.";
  return "Update the Vibe app to turn on notifications.";
}

// ── Storage values (the component does the try/catch) ───────────────────────

export type AskSnoozes = { otto?: number; campus?: number; moment?: number };

/** Which snooze a placement reads and writes; the DM ask has none (it shows once). */
type SnoozeSlot = keyof AskSnoozes;
function snoozeSlot(placement: AskPlacement): SnoozeSlot | null {
  if (placement === "dm") return null;
  // Not now right after onboarding quiets the next join or Going too (Dec 11).
  return placement === "otto" || placement === "campus" ? placement : "moment";
}

/** `vibe_push_ask_v1` as read; anything unreadable counts as no snooze. */
export function parseSnoozes(raw: string | null): AskSnoozes {
  if (raw === null) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
  const out: AskSnoozes = {};
  for (const key of ["otto", "campus", "moment"] as const) {
    const v = (parsed as Record<string, unknown>)[key];
    if (typeof v === "number" && Number.isFinite(v) && v > 0) out[key] = v;
  }
  return out;
}

/** The snooze for one placement; the DM ask has none (it shows once). */
export function snoozedAtFor(raw: string | null, placement: AskPlacement): number | null {
  const slot = snoozeSlot(placement);
  return slot === null ? null : (parseSnoozes(raw)[slot] ?? null);
}

/** The value to store after "Not now" at `placement`, keeping the others. */
export function withSnooze(raw: string | null, placement: Exclude<AskPlacement, "dm">, now: number): string {
  const slot = snoozeSlot(placement) ?? "moment";
  return JSON.stringify({ ...parseSnoozes(raw), [slot]: now });
}

/** `vibe_first_dm_ask_v1` says the DM ask already showed on this device. */
export function dmShownFrom(raw: string | null): boolean {
  return raw === "1";
}

/** `vibe_home_screen_coach_v1` says the iPhone coach already showed on this device. */
export function coachShownFrom(raw: string | null): boolean {
  return raw === "1";
}

// ── Moments (Dec 9) ─────────────────────────────────────────────────────────

/**
 * The window event a tap sends when it's a good moment to ask (a join, a
 * Going). PushMomentHost (PushAsk.tsx, mounted once in the root layout)
 * listens for it and shows the ask as a card over the page. A tap is the
 * only sender, so a moment ask never shows on a page load.
 */
export const PUSH_MOMENT_EVENT = "vibe:push-moment";

/** Is this event detail a moment placement? (The host ignores anything else.) */
export function momentFrom(detail: unknown): MomentPlacement | null {
  if (typeof detail !== "object" || detail === null) return null;
  const placement = (detail as { placement?: unknown }).placement;
  return placement === "join" || placement === "going" ? placement : null;
}

/** Ask at a moment. Client only; does nothing on the server, never throws. */
export function requestPushMoment(placement: MomentPlacement): void {
  try {
    if (typeof window === "undefined") return;
    window.dispatchEvent(new CustomEvent(PUSH_MOMENT_EVENT, { detail: { placement } }));
  } catch {
    // An ask must never break the tap that sent it.
  }
}

// ── A moment that follows a navigation (Dec 11) ─────────────────────────────

/**
 * A join that sends the page somewhere else at once (the club's link: "Join
 * <club>" on /c/<code> and /c/welcome, then the club page) can't show its
 * ask on the page it leaves: the host drops a moment as soon as the path
 * changes. So the tap leaves `{placement, from, at}` in sessionStorage (this
 * tab only) and the host takes it on the FIRST other page within
 * PENDING_MOMENT_MS. Still a tap's ask: nothing writes it on a page load, it
 * is read once and removed, and an old one is thrown away.
 */
export const PENDING_MOMENT_KEY = "vibe_push_moment_pending_v1";
/** Long enough for a slow navigation, short enough that a later page load never asks. */
export const PENDING_MOMENT_MS = 20_000;

export type PendingMoment = { placement: MomentPlacement; from: string; at: number };

/** The value to store when a tap at `from` is about to navigate. */
export function pendingMomentValue(placement: MomentPlacement, from: string, now: number): string {
  return JSON.stringify({ placement, from, at: now });
}

/** The stored value, or null for anything unreadable. */
export function parsePendingMoment(raw: string | null): PendingMoment | null {
  if (raw === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
  const o = parsed as Record<string, unknown>;
  const placement = momentFrom({ placement: o.placement });
  if (placement === null || typeof o.from !== "string") return null;
  if (typeof o.at !== "number" || !Number.isFinite(o.at)) return null;
  return { placement, from: o.from, at: o.at };
}

/**
 * What the host does with the stored value at `pathname`: "show" it (a new
 * page, in time), "wait" (still on the page that was tapped, in time) or
 * "drop" it (unreadable, too old, or stamped in the future: a clock change).
 */
export function pendingMomentAction(raw: string | null, pathname: string, now: number): "show" | "wait" | "drop" {
  const p = parsePendingMoment(raw);
  if (p === null || !Number.isFinite(now)) return "drop";
  const age = now - p.at;
  if (age < 0 || age > PENDING_MOMENT_MS) return "drop";
  return pathname === p.from ? "wait" : "show";
}

/**
 * Ask at a moment on the NEXT page (call it just before navigating). Client
 * only; does nothing on the server or without sessionStorage, never throws.
 */
export function requestPushMomentAfterNavigation(placement: MomentPlacement): void {
  try {
    if (typeof window === "undefined") return;
    window.sessionStorage.setItem(
      PENDING_MOMENT_KEY,
      pendingMomentValue(placement, window.location.pathname, Date.now()),
    );
  } catch {
    // An ask must never break the tap that sent it.
  }
}

/**
 * Did the club link's answer (POST /api/club-links/redeem) just make this
 * account a member? Only a members' link, and not when they already were
 * (`already`), counts as a join; a setup link, a no, or anything unclear
 * doesn't.
 */
export function clubLinkJoined(answer: unknown): boolean {
  if (typeof answer !== "object" || answer === null) return false;
  const a = answer as { kind?: unknown; already?: unknown; declined?: unknown };
  return a.kind === "members" && a.already === false && a.declined !== true;
}

// ── Where the moment card goes (Dec 11, review) ─────────────────────────────

/**
 * An open vaul drawer is a modal Radix dialog: a tap anywhere outside it
 * closes it, and while it's open everything outside is hidden from screen
 * readers and can't take focus. A join on a club's Board (and a Going on an
 * event card there) happens inside one (ClubSpace), so the host puts the
 * card inside the topmost OPEN drawer instead of the page: then Turn on and
 * Not now don't close the Board, and the card is reachable. A drawer that is
 * closing (RsvpSheet closes just before its Going asks) says
 * data-state="closed" and is skipped. Null: no drawer, the page it is.
 */
export const OPEN_DRAWER_SELECTOR = '[data-vaul-drawer][data-state="open"]';

export function momentLayer<T>(root: { querySelectorAll(selector: string): ArrayLike<T> } | null | undefined): T | null {
  if (!root) return null;
  try {
    const open = root.querySelectorAll(OPEN_DRAWER_SELECTOR);
    // Portals append to the body in opening order: the last one is on top.
    return open.length > 0 ? open[open.length - 1] : null;
  } catch {
    return null;
  }
}

// ── Right after onboarding (Dec 11) ─────────────────────────────────────────

/**
 * How long the ask waits for this device's status before the app opens
 * anyway: finishing onboarding is never held up by a slow read.
 */
export const ONBOARDED_WAIT_MS = 1500;
/** How long "You're set." stays before the app opens. */
export const ONBOARDED_THANKS_MS = 1200;

/**
 * What the ask does once the browser (or the app) has answered Turn on:
 * the app always opens next ("continue whatever the answer"); only a yes
 * says "You're set." for a moment first. A no, a block or a failure opens
 * the app at once (Settings has the switch).
 */
export function onboardedAfterTurnOn(result: TurnOnResult | null): { line: string | null; waitMs: number } {
  const on = result !== null && (result.ok || result.status.kind === "on");
  return on ? { line: ASK_COPY.thanks, waitMs: ONBOARDED_THANKS_MS } : { line: null, waitMs: 0 };
}

/** `fn` at most once, whoever calls it (Turn on's answer, Not now, the timeout). */
export function callOnce(fn: () => void): () => void {
  let called = false;
  return () => {
    if (called) return;
    called = true;
    fn();
  };
}

/** `work`'s answer, or `fallback` once `ms` have gone by (or it rejects). Never rejects. */
export function withDeadline<T, F>(work: Promise<T>, ms: number, fallback: F): Promise<T | F> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}

/**
 * The computer's onboarding is a static page in a frame on /onboarding
 * (OnboardingSwitch). Once its Finish or Skip has saved, it sends this event
 * to the app page around it with `{ done }` and waits: PushMomentHost (in
 * that page's layout) shows the ask over the frame, so Turn on's prompt
 * starts in the app page itself, inside the tap, and calls `done` exactly
 * once when the ask is over. The host sets `taken`; when nobody takes it
 * (no host, another page) the frame goes on at once.
 * public/html/onboarding.html spells the same name (pinned in a test).
 */
export const ONBOARDED_PUSH_EVENT = "vibe:push-onboarded";
/** The only page that takes it. */
export const ONBOARDING_PATH = "/onboarding";

/**
 * The frame's `done` when the event comes from onboarding: a function in the
 * detail, on /onboarding. Marks the detail `taken` so the frame waits for it.
 */
export function onboardedRequestFrom(detail: unknown, pathname: string | null): (() => void) | null {
  if (pathname !== ONBOARDING_PATH) return null;
  if (typeof detail !== "object" || detail === null) return null;
  const d = detail as { done?: unknown; taken?: unknown };
  if (typeof d.done !== "function") return null;
  try {
    d.taken = true;
  } catch {
    return null;
  }
  const done = d.done as () => void;
  return () => {
    try {
      done();
    } catch {
      /* the frame's own leave; nothing more to do here */
    }
  };
}
