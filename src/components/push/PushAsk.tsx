"use client";

import { usePathname } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type JSX } from "react";
import { createPortal } from "react-dom";

import { vbButton } from "@/components/ui/vibe-button";
import { storeUrlFor } from "@/lib/native/store-links";
import { useAppShell } from "@/lib/native/use-app-shell";
import {
  readDevicePush,
  turnOnDevicePush,
  type DevicePushStatus,
  type TurnOnResult,
} from "@/lib/pwa/device-push";
import { useIsStandalone, usePlatform } from "@/lib/pwa/use-standalone";

import { OnboardedAskScreen } from "./OnboardedAsk";
import {
  afterTurnOn,
  ASK_COPY,
  askPossible,
  coachShownFrom,
  dmShownFrom,
  DONE_MS,
  FIRST_DM_ASK_KEY,
  HOME_SCREEN_COACH_KEY,
  isMoment,
  momentFrom,
  momentLayer,
  ONBOARDED_PUSH_EVENT,
  onboardedRequestFrom,
  PENDING_MOMENT_KEY,
  pendingMomentAction,
  parsePendingMoment,
  PUSH_ASK_KEY,
  PUSH_MOMENT_EVENT,
  pushAskView,
  requestPushMoment,
  snoozedAtFor,
  withSnooze,
  type AskPlacement,
  type MomentPlacement,
  type PushAskView,
} from "./push-ask-view";

/**
 * The one push ask (plan §8.7, wave 3′b batch E1; B1–B6). Otto's Today pane,
 * the Campus banner slot and the line above a DM's composer only mount it;
 * push-ask-view.ts (pure, tested) decides whether it shows and what it says:
 * the push ask in the store app or the installed web app, "Get the app" in a
 * phone browser tab once the listing exists, and (Dec 11) the push ask on a
 * computer at a moment; nothing anywhere else.
 *
 * Renders NOTHING until the device status is known, and nothing when push
 * isn't available for this account (W2). `suppressed` renders nothing and
 * doesn't read (Campus passes it while its confirm banner or the tour shows).
 * `onVisibleChange` hears every change of "am I on screen", and `false` on
 * unmount if it was.
 *
 * The push button calls turnOnDevicePush() first thing in onClick: iOS only
 * shows the permission prompt when it starts inside the tap (B6). Storage
 * that can't be read or written means no ask (B5).
 *
 * Dec 9, 2026: "join" and "going" are mounted only by PushMomentHost (below)
 * after a tap, as a card over the page. An iPhone tab there may get the
 * one-time Home Screen coach instead ("Got it", no prompt).
 */
export function PushAsk(p: {
  placement: AskPlacement;
  suppressed?: boolean;
  onVisibleChange?: (visible: boolean) => void;
  /**
   * Otto's desk (Wave 2A, Nov 10, 2026): the "otto" ask on a paper card with
   * the desk's quiet buttons (sky.css + desk.css, loaded by the desk). No
   * coral: the desk's one coral fill is its top Ready item. Without it the
   * "otto" ask keeps today's dark glass (the legacy page).
   */
  look?: "desk";
}): JSX.Element | null {
  const { placement, suppressed = false, onVisibleChange } = p;
  const onDesk = placement === "otto" && p.look === "desk";
  const shell = useAppShell();
  const standalone = useIsStandalone();
  const platform = usePlatform();
  // null = still reading (render nothing); "blocked" = storage unusable (B5).
  const [facts, setFacts] = useState<Facts | "blocked" | null>(null);
  // ask → (a tap's answer) done → gone; "Not now" goes straight to gone.
  const [phase, setPhase] = useState<"ask" | "done" | "gone">("ask");
  const [busy, setBusy] = useState(false);
  const [line, setLine] = useState<string | null>(null);
  const busyRef = useRef(false);
  const markedRef = useRef(false);
  const reportedRef = useRef(false);
  const onVisibleRef = useRef(onVisibleChange);
  const rootRef = useRef<HTMLElement | null>(null);
  const statusRef = useRef<HTMLParagraphElement | null>(null);
  const titleId = useId();
  const storeUrl = storeUrlFor(platform);
  // A computer, an in-app browser, a phone tab with no listing yet: no ask
  // can ever show, so don't even read the device (null platform = hydrating).
  const possible = askPossible({ placement, shell, standalone, platform, storeUrl });

  useEffect(() => {
    onVisibleRef.current = onVisibleChange;
  });

  // One read, once not suppressed (the device read is shared per page load).
  useEffect(() => {
    if (suppressed || !possible || facts !== null) return;
    let alive = true;
    readDevicePush().then(
      (status) => {
        if (!alive) return;
        const stored = readStored(placement);
        setFacts(stored ? { status, ...stored, permission: browserPermission(), now: Date.now() } : "blocked");
      },
      () => {
        if (alive) setFacts("blocked");
      },
    );
    return () => {
      alive = false;
    };
  }, [suppressed, possible, facts, placement]);

  const view: PushAskView =
    facts === null || facts === "blocked" || !possible
      ? NONE
      : pushAskView({
          placement,
          shell,
          standalone,
          platform,
          status: facts.status,
          snoozedAt: facts.snoozedAt,
          dmShown: facts.dmShown,
          coachShown: facts.coachShown,
          storeUrl,
          now: facts.now,
          permission: facts.permission,
        });
  const visible = !suppressed && phase !== "gone" && view.kind !== "none";
  const shownKind = visible ? view.kind : "none";

  // The DM ask and the iPhone coach show once per device: mark each the
  // first time it's on screen.
  useEffect(() => {
    if (shownKind === "none" || markedRef.current) return;
    const key = shownKind === "coach" ? HOME_SCREEN_COACH_KEY : placement === "dm" ? FIRST_DM_ASK_KEY : null;
    if (key === null) return;
    markedRef.current = true;
    try {
      window.localStorage.setItem(key, "1");
    } catch {
      /* the read probed a write a moment ago; at worst it shows once more */
    }
  }, [placement, shownKind]);

  useEffect(() => {
    if (reportedRef.current === visible) return;
    reportedRef.current = visible;
    onVisibleRef.current?.(visible);
  }, [visible]);

  useEffect(
    () => () => {
      if (!reportedRef.current) return;
      reportedRef.current = false;
      onVisibleRef.current?.(false);
    },
    [],
  );

  // "You're set." (or why not) stays a moment, then the ask goes. The Turn on
  // button just left the page, so its focus moves to that line, unless the
  // student has already moved on (typing a reply while the prompt was open).
  useEffect(() => {
    if (phase !== "done") return;
    const active = document.activeElement;
    if (!active || active === document.body || rootRef.current?.contains(active)) {
      statusRef.current?.focus();
    }
    const timer = window.setTimeout(() => setPhase("gone"), DONE_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);

  // (TypeScript narrows `view` through `visible`: it is "push", "get-app" or "coach" below.)
  if (!visible) return null;

  const finish = (result: TurnOnResult | null) => {
    busyRef.current = false;
    setBusy(false);
    const next = afterTurnOn(result, platform);
    if (next.kind === "hide") {
      setPhase("gone");
      return;
    }
    setLine(next.line);
    if (next.kind === "done") setPhase((now) => (now === "gone" ? now : "done"));
  };

  const onTurnOn = () => {
    if (busyRef.current) return;
    // FIRST, before any state change or await (B6).
    const pending = turnOnDevicePush();
    busyRef.current = true;
    setBusy(true);
    setLine(null);
    pending.then(finish, () => finish(null));
  };

  const onNotNow = () => {
    if (placement !== "dm") {
      try {
        const raw = window.localStorage.getItem(PUSH_ASK_KEY);
        window.localStorage.setItem(PUSH_ASK_KEY, withSnooze(raw, placement, Date.now()));
      } catch {
        /* it still goes for now */
      }
    }
    setPhase("gone");
  };

  // "onboarded" has its own screen (OnboardedAsk.tsx); here it would be a moment card.
  const s = onDesk ? DESK_LOOK : isMoment(placement) || placement === "onboarded" ? MOMENT_LOOK : STYLES[placement];
  const done = phase === "done";

  const action =
    view.kind === "push" ? (
      <button
        type="button"
        onClick={onTurnOn}
        aria-describedby={titleId}
        aria-disabled={busy || undefined}
        aria-busy={busy || undefined}
        className={s.primaryClass}
      >
        {view.cta}
      </button>
    ) : view.kind === "coach" ? (
      // The steps are the whole message; this only puts the card away.
      <button type="button" onClick={() => setPhase("gone")} aria-describedby={titleId} className={s.secondaryClass}>
        {view.cta}
      </button>
    ) : (
      // A plain link: the store opens from the browser tab (never shown in the app).
      <a href={view.href} aria-describedby={titleId} className={s.primaryClass}>
        {ASK_COPY.getAppCta}
      </a>
    );
  // The coach shows once and has nothing to snooze: "Got it" is its only word.
  const notNow =
    view.kind === "coach" ? null : (
      <button type="button" onClick={onNotNow} className={s.secondaryClass}>
        {ASK_COPY.notNow}
      </button>
    );
  // Mounted with the ask, so a screen reader hears the answer to a tap.
  const result = (
    <p
      ref={statusRef}
      tabIndex={-1}
      role="status"
      aria-live="polite"
      style={{ ...s.result, margin: line ? s.resultMargin : 0, outline: "none" }}
    >
      {line ?? ""}
    </p>
  );

  if (placement === "dm") {
    return (
      <div ref={(el) => void (rootRef.current = el)} style={s.card}>
        {done ? null : (
          <div style={ROW_DM}>
            <p id={titleId} style={s.title}>
              {view.title}
            </p>
            {action}
            {notNow}
          </div>
        )}
        {result}
      </div>
    );
  }

  const card = (
    <section
      ref={(el) => void (rootRef.current = el)}
      aria-labelledby={done ? undefined : titleId}
      className={onDesk ? "tx-host dk-card" : placement === "otto" ? "otto-room-section" : undefined}
      style={s.card}
    >
      {onDesk ? <i className="tx tx-paper" aria-hidden="true" /> : null}
      {done ? null : (
        <>
          <div id={titleId} style={s.title}>
            {view.title}
          </div>
          {view.body ? <p style={s.body}>{view.body}</p> : null}
          <div style={ROW}>
            {action}
            {notNow}
          </div>
        </>
      )}
      {result}
    </section>
  );
  // Campus: the confirm banner's slot, so the banner's own outer spacing.
  return placement === "campus" ? <div style={{ padding: "10px 12px 0" }}>{card}</div> : card;
}

/**
 * Where the moment asks show (Dec 9, 2026; plan Wave 4A): mounted once in
 * the root layout, it renders nothing until a tap sends PUSH_MOMENT_EVENT
 * (requestPushMoment: OrgJoinControl's join and request, the Board's Join
 * tile, RsvpSheet's Going).
 * Then it mounts one <PushAsk> for that moment as a card over the page,
 * above the phone's tab bar. A later moment replaces it (a fresh read, so a
 * "Not now" or a shown coach is respected). It never asks on a page load:
 * only a tap sends the event, and PushAsk decides whether anything shows
 * (push off for this account, already on, or a computer whose browser has
 * already answered: nothing).
 *
 * The ask belongs to the page where the tap happened (review, Dec 10): it
 * keeps that page's path, and once the student moves to another page it
 * goes away for good. Leaving counts as no answer, so no "Not now" is
 * written and a later tap can ask again.
 *
 * Dec 11: a join that navigates at once (the club's link) leaves a pending
 * moment instead (requestPushMomentAfterNavigation); the host shows it on
 * the first other page within 20 seconds and removes it.
 *
 * Dec 11, later: the computer's onboarding (a static page in a frame on
 * /onboarding) sends ONBOARDED_PUSH_EVENT once its Finish or Skip has saved;
 * the host draws OnboardedAsk's full screen over the frame (the prompt then
 * starts in this page, inside the tap) and calls the frame back once.
 */
export function PushMomentHost(): JSX.Element | null {
  const pathname = usePathname();
  const pathRef = useRef(pathname);
  const [moment, setMoment] = useState<{ placement: MomentPlacement; n: number; path: string | null } | null>(
    null,
  );

  useEffect(() => {
    pathRef.current = pathname;
  }, [pathname]);

  // Right after the computer's onboarding: its ask, then the frame goes on.
  const [onboarded, setOnboarded] = useState<{ n: number; done: () => void } | null>(null);
  useEffect(() => {
    const onOnboarded = (e: Event) => {
      const done = onboardedRequestFrom((e as CustomEvent<unknown>).detail, pathRef.current);
      if (!done) return;
      // Off the screen first, so the frame's own way out (Otto's wormhole) shows.
      const leave = () => {
        setOnboarded(null);
        done();
      };
      setOnboarded((o) => ({ n: (o?.n ?? 0) + 1, done: leave }));
    };
    window.addEventListener(ONBOARDED_PUSH_EVENT, onOnboarded);
    return () => window.removeEventListener(ONBOARDED_PUSH_EVENT, onOnboarded);
  }, []);

  useEffect(() => {
    const onMoment = (e: Event) => {
      const placement = momentFrom((e as CustomEvent<unknown>).detail);
      if (placement) setMoment((m) => ({ placement, n: (m?.n ?? 0) + 1, path: pathRef.current }));
    };
    window.addEventListener(PUSH_MOMENT_EVENT, onMoment);
    return () => window.removeEventListener(PUSH_MOMENT_EVENT, onMoment);
  }, []);

  // A join that navigated right away (the club's link, Dec 11): its moment,
  // left in sessionStorage, shows on the first other page, read once.
  useEffect(() => {
    let raw: string | null = null;
    try {
      raw = window.sessionStorage.getItem(PENDING_MOMENT_KEY);
    } catch {
      return;
    }
    if (raw === null) return;
    const action = pendingMomentAction(raw, pathname, Date.now());
    if (action === "wait") return;
    try {
      window.sessionStorage.removeItem(PENDING_MOMENT_KEY);
    } catch {
      /* read once at most: a stale one is dropped by age next time */
    }
    const pending = action === "show" ? parsePendingMoment(raw) : null;
    // Sent as the tap's own event: the listener above (registered first) takes
    // it with this page's path (pathRef, updated first), so it stays here.
    if (pending) requestPushMoment(pending.placement);
  }, [pathname]);

  // The card's own box, placed by the effect below: inside the topmost open
  // drawer when there is one (a join on a club's Board), else on the body.
  // Inside a drawer the card counts as part of it for focus and screen
  // readers; its pointerdown stops at the box, so the drawer's "tap outside
  // closes" (a document listener that checks the React tree, and this card's
  // React parent is the layout) never sees Turn on or Not now. On the body
  // nothing is stopped.
  const box = useMemo(() => (typeof document === "undefined" ? null : document.createElement("div")), []);
  const momentN = moment?.n ?? 0;
  useEffect(() => {
    if (!box || momentN === 0) return;
    const drawer = momentLayer<HTMLElement>(document);
    (drawer ?? document.body).appendChild(box);
    const keep = (e: Event) => e.stopPropagation();
    if (drawer) box.addEventListener("pointerdown", keep);
    return () => {
      box.removeEventListener("pointerdown", keep);
      box.remove();
    };
  }, [box, momentN]);

  // Another page: drop the moment (React's adjust-state-while-rendering
  // pattern), so coming back to the first page doesn't bring it back.
  if (moment && moment.path !== pathname) {
    setMoment(null);
    return null;
  }
  // The onboarding's ask, over the frame (no moment can come during onboarding:
  // its joins never ask). Not dropped on a path change: the frame's leave is it.
  if (onboarded && typeof document !== "undefined") {
    return createPortal(<OnboardedAskScreen key={onboarded.n} onDone={onboarded.done} />, document.body);
  }
  if (!moment || !box) return null;
  return createPortal(
    <div style={MOMENT_HOST}>
      <div style={MOMENT_SLOT}>
        <PushAsk key={moment.n} placement={moment.placement} />
      </div>
    </div>,
    box,
  );
}

// Over sheets (vaul's 1211) and the tab bar; the empty frame lets taps through.
// Inside a drawer it's fixed to the drawer (a full screen for a club's space).
// One lane above the toast's (ToastHost: the same 76px or --vibe-toast-lift,
// z 12000): a join that is an accepted invite toasts "You're in." at the same
// moment, and the pill would otherwise sit on Turn on and Not now. 60px
// clears a pill of up to two lines.
const MOMENT_HOST: CSSProperties = {
  position: "fixed",
  left: 12,
  right: 12,
  bottom: "calc(env(safe-area-inset-bottom, 0px) + var(--vibe-toast-lift, 76px) + 60px)",
  zIndex: 1300,
  display: "flex",
  justifyContent: "center",
  pointerEvents: "none",
};

const MOMENT_SLOT: CSSProperties = { width: "100%", maxWidth: 440, pointerEvents: "auto" };

type Facts = {
  status: DevicePushStatus;
  snoozedAt: number | null;
  dmShown: boolean;
  coachShown: boolean;
  /** The browser's own answer so far (a computer needs "default"). */
  permission: "default" | "granted" | "denied" | null;
  now: number;
};

/** `Notification.permission`, or null where there's no Notification API. */
function browserPermission(): "default" | "granted" | "denied" | null {
  try {
    if (typeof Notification === "undefined") return null;
    const p = Notification.permission;
    return p === "default" || p === "granted" || p === "denied" ? p : null;
  } catch {
    return null;
  }
}

const NONE: PushAskView = { kind: "none" };
const PROBE_KEY = "vibe_push_ask_probe";

/**
 * This placement's stored state, or null when storage can't be read or
 * written (B5: then no ask, since "Not now" and "shown once" couldn't stick).
 */
function readStored(
  placement: AskPlacement,
): { snoozedAt: number | null; dmShown: boolean; coachShown: boolean } | null {
  try {
    const ls = window.localStorage;
    const raw = ls.getItem(placement === "dm" ? FIRST_DM_ASK_KEY : PUSH_ASK_KEY);
    // Only the moments can show the coach; elsewhere it doesn't matter.
    const coachShown = isMoment(placement) ? coachShownFrom(ls.getItem(HOME_SCREEN_COACH_KEY)) : false;
    ls.setItem(PROBE_KEY, "1");
    ls.removeItem(PROBE_KEY);
    return {
      snoozedAt: snoozedAtFor(raw, placement),
      dmShown: placement === "dm" && dmShownFrom(raw),
      coachShown,
    };
  } catch {
    return null;
  }
}

// ── Styles ───────────────────────────────────────────────────────────────────
// Otto: its dark glass (.otto-room-section in globals.css), so its buttons read
// Night. Campus: the confirm banner's cream card (CampusConfirmBanner.tsx). DM:
// one line in the message-request bar's strip above the composer
// (MessagesMobile.tsx). The buttons are the app's one set (vibe-button.css):
// the ask is the key, "Not now" the quiet word.

type Look = {
  card: CSSProperties;
  title: CSSProperties;
  body: CSSProperties;
  primaryClass: string;
  secondaryClass: string;
  result: CSSProperties;
  resultMargin: string;
};

const SANS = "DM Sans, sans-serif";

const ROW: CSSProperties = {
  marginTop: 12,
  display: "flex",
  alignItems: "center",
  gap: 8,
  flexWrap: "wrap",
};

const ROW_DM: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  flexWrap: "wrap",
};

const STYLES: Record<Exclude<AskPlacement, MomentPlacement | "onboarded">, Look> = {
  otto: {
    card: {},
    title: {
      fontFamily: "Fraunces, serif",
      fontSize: 16,
      fontWeight: 700,
      color: "#FAF7F2",
      letterSpacing: "-0.2px",
    },
    body: {
      margin: "4px 0 0",
      fontFamily: SANS,
      fontSize: 13,
      lineHeight: 1.45,
      color: "rgba(250,247,242,0.72)",
    },
    primaryClass: vbButton({ variant: "primary", className: "vb-night" }),
    secondaryClass: vbButton({ variant: "quiet", className: "vb-night" }),
    result: { fontFamily: SANS, fontSize: 12.5, lineHeight: 1.4, color: "rgba(250,247,242,0.82)" },
    resultMargin: "10px 0 0",
  },
  campus: {
    card: {
      padding: 14,
      borderRadius: 18,
      background: "var(--glass)",
      border: "1px solid var(--glass-border)",
      boxShadow: "var(--card-shadow)",
    },
    title: {
      fontFamily: "Fraunces, serif",
      fontSize: 16,
      fontWeight: 800,
      color: "var(--charcoal)",
      letterSpacing: "-0.2px",
    },
    body: { margin: "4px 0 0", fontFamily: SANS, fontSize: 13, lineHeight: 1.4, color: "var(--ink-2)" },
    primaryClass: vbButton({ variant: "primary" }),
    secondaryClass: vbButton({ variant: "quiet" }),
    result: { fontFamily: SANS, fontSize: 12.5, lineHeight: 1.4, color: "var(--ink-2)" },
    resultMargin: "10px 0 0",
  },
  dm: {
    card: {
      flexShrink: 0,
      padding: "6px 12px 6px 16px",
      background: "rgba(255,92,53,0.06)",
      borderTop: "1px solid var(--hairline)",
      fontFamily: SANS,
    },
    title: {
      flex: "1 1 140px",
      margin: 0,
      fontSize: 13.5,
      fontWeight: 600,
      lineHeight: 1.35,
      color: "var(--charcoal)",
    },
    body: {},
    // One line in a strip: the in-row size (its tap area is still 44 px).
    primaryClass: vbButton({ variant: "primary", size: "sm" }),
    secondaryClass: vbButton({ variant: "quiet", size: "sm" }),
    result: { fontSize: 12.5, lineHeight: 1.4, color: "var(--ink-2)" },
    resultMargin: "6px 0",
  },
};

// The moments (Dec 9): a card floating over the page, after a join or a Going.
// Solid paper (it sits over anything), theme tokens only, so Night and Light
// both work; the Campus card's type and the app's button set.
const MOMENT_LOOK: Look = {
  ...STYLES.campus,
  card: {
    padding: 14,
    borderRadius: 18,
    background: "var(--paper)",
    border: "1px solid var(--hairline)",
    boxShadow: "var(--card-shadow)",
  },
};

// Otto's desk: a paper card (dk-card) with quiet buttons: the line and the word
// (it was dk-btn and dk-btn ghost). Theme tokens only, so Night and Light both work.
const DESK_LOOK: Look = {
  card: {},
  title: {
    fontFamily: "var(--font-body)",
    fontSize: 16,
    fontWeight: 700,
    lineHeight: 1.3,
    color: "var(--charcoal)",
  },
  body: { margin: "4px 0 0", fontSize: 14, lineHeight: 1.4, color: "var(--ink-2)" },
  primaryClass: vbButton({ variant: "secondary" }),
  secondaryClass: vbButton({ variant: "quiet" }),
  result: { fontSize: 13, lineHeight: 1.4, color: "var(--ink-2)" },
  resultMargin: "10px 0 0",
};
