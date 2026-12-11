"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties, type JSX, type Ref } from "react";

import { COLORS, h2Style, subIntroStyle } from "@/components/mobile/onboarding/onb-theme";
import { vbButton } from "@/components/ui/vibe-button";
import { storeUrlFor } from "@/lib/native/store-links";
import { useAppShell } from "@/lib/native/use-app-shell";
import { readDevicePush, turnOnDevicePush } from "@/lib/pwa/device-push";
import { useIsStandalone, usePlatform } from "@/lib/pwa/use-standalone";

import {
  ASK_COPY,
  askPossible,
  callOnce,
  HOME_SCREEN_COACH_KEY,
  ONBOARDED_WAIT_MS,
  onboardedAfterTurnOn,
  PUSH_ASK_KEY,
  pushAskView,
  withDeadline,
  withSnooze,
  type PushAskView,
} from "./push-ask-view";

/**
 * The push ask right after onboarding (Franky, Dec 11, 2026: "have push
 * notification request be the next thing they see when finishing
 * onboarding"). Shown once Finish or Skip has SAVED and before the app
 * opens, so it can never race the campus tour, First light or Otto: those
 * live on the next page. Never in Replay (its paths never get here).
 *
 * - The phone: OnboardingMobile runs `useOnboardedAsk` after the save and
 *   draws the ask as its own last screen (no step number, no Back): the
 *   words in its main, the buttons in its footer, so Otto's wormhole takes
 *   the ask away when the app opens.
 * - The computer: the static page in the frame sends ONBOARDED_PUSH_EVENT to
 *   this page; PushMomentHost draws <OnboardedAskScreen> over the frame.
 *
 * What shows is pushAskView's "onboarded" row (push-ask-view.ts). Nothing at
 * all (and the app opens at once) when this device is already on, blocked,
 * can't get them, push is hidden for the account, storage is unusable (B5),
 * or the status isn't known within ONBOARDED_WAIT_MS. Turn on starts the
 * prompt first thing in the tap (B6, the same turnOnDevicePush as PushAsk),
 * then the app opens whatever the answer. Not now writes the shared moment
 * snooze. `onDone` runs exactly once.
 */
export type OnboardedAsk = {
  /** null while deciding (or when nothing shows); kept on screen while the app opens. */
  view: Exclude<PushAskView, { kind: "none" }> | null;
  /** Turn on's prompt is out, or the ask is over: the buttons hold still. */
  busy: boolean;
  /** "You're set." after a yes, for a moment. */
  line: string | null;
  turnOn: () => void;
  notNow: () => void;
  /** The coach's Continue, and "Get the app" (it opens in a new tab). */
  goOn: () => void;
};

export function useOnboardedAsk(active: boolean, onDone: () => void): OnboardedAsk {
  const shell = useAppShell();
  const standalone = useIsStandalone();
  const platform = usePlatform();
  const storeUrl = storeUrlFor(platform);
  const [view, setView] = useState<OnboardedAsk["view"]>(null);
  const [busy, setBusy] = useState(false);
  const [line, setLine] = useState<string | null>(null);
  const busyRef = useRef(false);
  const startedRef = useRef(false);
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  });
  // The one way out, whichever answer comes first. Made on first use, so no
  // ref is touched while rendering.
  const onceRef = useRef<(() => void) | null>(null);
  const finish = useCallback(() => {
    onceRef.current ??= callOnce(() => {
      busyRef.current = true;
      setBusy(true);
      onDoneRef.current();
    });
    onceRef.current();
  }, []);

  useEffect(() => {
    if (!active || startedRef.current) return;
    startedRef.current = true;
    const placement = "onboarded";
    if (!askPossible({ placement, shell, standalone, platform, storeUrl }) || !storageWorks()) {
      finish();
      return;
    }
    void withDeadline(readDevicePush(), ONBOARDED_WAIT_MS, null).then((status) => {
      const next: PushAskView =
        status === null
          ? { kind: "none" }
          : pushAskView({
              placement,
              shell,
              standalone,
              platform,
              status,
              snoozedAt: null,
              dmShown: false,
              coachShown: false,
              storeUrl,
              now: Date.now(),
              permission: browserPermission(),
            });
      if (next.kind === "none") {
        finish();
        return;
      }
      // Shown now, so the next join doesn't show the Home Screen steps again.
      if (next.kind === "coach") writeStorage(HOME_SCREEN_COACH_KEY, () => "1");
      setView(next);
    });
  }, [active, shell, standalone, platform, storeUrl, finish]);

  const turnOn = () => {
    if (busyRef.current) return;
    // FIRST, before any state change or await (B6): iOS only prompts inside the tap.
    const pending = turnOnDevicePush();
    busyRef.current = true;
    setBusy(true);
    pending
      .then(
        (r) => r,
        () => null,
      )
      .then((result) => {
        const after = onboardedAfterTurnOn(result);
        if (after.line === null) return finish();
        setLine(after.line);
        window.setTimeout(finish, after.waitMs);
      });
  };

  const notNow = () => {
    if (busyRef.current) return;
    // The shared moment snooze: the next join or Going doesn't ask again right away.
    writeStorage(PUSH_ASK_KEY, (raw) => withSnooze(raw, "onboarded", Date.now()));
    finish();
  };

  const goOn = () => {
    if (busyRef.current) return;
    finish();
  };

  return { view, busy, line, turnOn, notNow, goOn };
}

/**
 * The ask's words, in the onboarding's own type (onb-theme): the title, what
 * it's for (or the Home Screen steps), and "You're set." after a yes. The
 * title takes focus when the ask shows (`titleRef`), so a screen reader
 * starts on it.
 */
export function OnboardedAskWords({ ask, titleRef }: { ask: OnboardedAsk; titleRef?: Ref<HTMLHeadingElement> }) {
  if (!ask.view) return null;
  return (
    <>
      <h2 ref={titleRef} tabIndex={-1} style={{ ...h2Style, outline: "none" }}>
        {ask.view.title}
      </h2>
      {ask.view.body ? <p style={{ ...subIntroStyle, fontSize: 15 }}>{ask.view.body}</p> : null}
      <p role="status" aria-live="polite" style={lineStyle}>
        {ask.line ?? ""}
      </p>
    </>
  );
}

/** The ask's buttons, the onboarding's own set (the key, then the quiet word). Gone after a yes. */
export function OnboardedAskButtons({ ask }: { ask: OnboardedAsk }) {
  const v = ask.view;
  if (!v || ask.line !== null) return null;
  const cta = vbButton({ variant: "primary", size: "lg", block: true });
  const quiet = vbButton({ variant: "quiet", block: true });
  if (v.kind === "coach") {
    return (
      <button type="button" className={cta} disabled={ask.busy} onClick={ask.goOn}>
        {v.cta}
      </button>
    );
  }
  return (
    <>
      {v.kind === "push" ? (
        <button type="button" className={cta} disabled={ask.busy} aria-busy={ask.busy || undefined} onClick={ask.turnOn}>
          {v.cta}
        </button>
      ) : (
        // A store link opens in a new tab; this one goes on into the app.
        <a className={cta} href={v.href} target="_blank" rel="noopener noreferrer" onClick={ask.goOn}>
          {ASK_COPY.getAppCta}
        </a>
      )}
      <button type="button" className={quiet} disabled={ask.busy} onClick={ask.notNow}>
        {ASK_COPY.notNow}
      </button>
    </>
  );
}

/**
 * The computer's ask, over the onboarding frame (PushMomentHost): a full
 * screen in the onboarding's look, dark in both themes like the page under
 * it. Draws nothing until there is something to ask; `onDone` (the frame's
 * way on into the app) runs exactly once.
 */
export function OnboardedAskScreen({ onDone }: { onDone: () => void }): JSX.Element | null {
  const ask = useOnboardedAsk(true, onDone);
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  const shown = ask.view !== null;
  useEffect(() => {
    if (shown) titleRef.current?.focus({ preventScroll: true });
  }, [shown]);
  if (!shown) return null;
  return (
    <div className="vb-night" role="dialog" aria-modal="true" aria-label={ask.view?.title} style={screenStyle}>
      <div style={columnStyle}>
        <OnboardedAskWords ask={ask} titleRef={titleRef} />
        <div style={buttonsStyle}>
          <OnboardedAskButtons ask={ask} />
        </div>
      </div>
    </div>
  );
}

// ── Storage and the browser's answer ─────────────────────────────────────────

const PROBE_KEY = "vibe_push_ask_probe";

/** localStorage can be read and written (B5: otherwise no ask, a Not now couldn't stick). */
function storageWorks(): boolean {
  try {
    const ls = window.localStorage;
    ls.setItem(PROBE_KEY, "1");
    ls.removeItem(PROBE_KEY);
    return true;
  } catch {
    return false;
  }
}

function writeStorage(key: string, value: (raw: string | null) => string): void {
  try {
    window.localStorage.setItem(key, value(window.localStorage.getItem(key)));
  } catch {
    /* the probe passed a moment ago; at worst it asks again later */
  }
}

/** `Notification.permission`, or null where there's no Notification API (as PushAsk reads it). */
function browserPermission(): "default" | "granted" | "denied" | null {
  try {
    if (typeof Notification === "undefined") return null;
    const p = Notification.permission;
    return p === "default" || p === "granted" || p === "denied" ? p : null;
  } catch {
    return null;
  }
}

// ── Styles (the onboarding's: charcoal in both themes, onb-theme) ───────────

const lineStyle: CSSProperties = { margin: 0, minHeight: 20, fontSize: 14, color: "rgba(255,255,255,.78)" };

// Over everything on the page, the frame included (PushMomentHost's cards are 1300).
const screenStyle: CSSProperties = {
  position: "fixed",
  inset: 0,
  zIndex: 1400,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: 24,
  background: `radial-gradient(circle at 85% 0%, rgba(255,92,53,.16), transparent 45%), ${COLORS.charcoal}`,
  color: "white",
  fontFamily: "'DM Sans', -apple-system, BlinkMacSystemFont, 'Helvetica Neue', sans-serif",
};

const columnStyle: CSSProperties = {
  width: "100%",
  maxWidth: 440,
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  textAlign: "center",
};

const buttonsStyle: CSSProperties = { width: "100%", display: "flex", flexDirection: "column", gap: 8, marginTop: 20 };
