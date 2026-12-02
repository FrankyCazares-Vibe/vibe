"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";

import { vbButton } from "@/components/ui/vibe-button";
import { knownLine } from "@/lib/auth/personal-email-lines";
import { vibeRequest } from "@/lib/feedback/request";
import { useIsMobile } from "@/lib/use-is-mobile";

/**
 * The personal email an account can add after sign-up (school email first,
 * S75; GET / POST / PUT / DELETE /api/me/personal-email). Two homes:
 *
 *   PersonalEmailRow     the "Personal email" row of Settings > Account info.
 *   PersonalEmailPrompt  the one-time card on Campus, for an account that
 *                        signs in with a school email and has no personal one.
 *
 * Both render nothing until the route says the step exists (`available`),
 * so they are safe to ship before the database change is applied.
 *
 * The flow is the same in both: an address, "Send code", the 8-digit code,
 * "Add". Only a proven address is stored.
 *
 * What a stored one does depends on how the account signs in, and the row
 * says exactly that (`personalEmailRowLine`):
 *   - a school email: the yearly check-in ends; sign-in and password resets
 *     stay on the school email;
 *   - a sign-in ID (the quick start, src/lib/auth/signin-id.ts): it is one
 *     more way to log in, and a password reset can go to it
 *     (api/auth/username-login, api/auth/password-reset);
 *   - any other email (older accounts): sign-in and resets stay on it.
 * Nothing here may say or suggest that it keeps the account.
 *
 * Remove asks first when the address is the account's only way to get a
 * password reset: the route says whether a reset would still reach the
 * account without it (`reset_without_personal`, read again when Remove is
 * pressed; `removeStep`). Every other account removes it at once.
 */

type Account = { schoolSignIn: boolean; signinId: boolean };
type State = Account & { available: boolean; personal: string | null; suggested: boolean; resetWithoutPersonal: boolean };
type Loaded = State | null;

const WHY = "Once a year we check that you can still open your school email. Add a personal email and we won't need to.";
const SIGN_IN_SCHOOL = "You'll still sign in and reset your password with your school email.";
/** For an older account that signs in with another email, which is never checked. */
const SIGN_IN_SAME = "You'll still sign in and reset your password with the email you use now.";
/** For an account with a sign-in ID: before one is added, and once it's confirmed. */
const SIGNIN_ID_ADD = "Add one so you can log in with it and get password resets there.";
const SIGNIN_ID_ADDED = "Confirmed. You can log in with it, and password resets go here.";
const ONLY_YOU = "Only you can see it.";

/** The Settings row's words for this account, before one is added (`added` false) or after. */
export function personalEmailRowLine(account: Account, added: boolean): string {
  if (account.signinId) return `${added ? SIGNIN_ID_ADDED : SIGNIN_ID_ADD} ${ONLY_YOU}`;
  if (account.schoolSignIn) return `${added ? "Confirmed, so there's no yearly check." : WHY} ${SIGN_IN_SCHOOL} ${ONLY_YOU}`;
  return `${added ? "Confirmed." : "It's optional."} ${SIGN_IN_SAME} ${ONLY_YOU}`;
}

/** What Remove asks when the address is the only way to get a password reset. */
export const REMOVE_ASK = "This is your only way to reset your password. Remove it anyway?";

/**
 * True when Remove must ask first: without this address no password reset
 * would reach the account (api/auth/password-reset). The route answers that
 * by the reset's own rule (`reset_without_personal`); a missing answer asks.
 */
export function removeAsksFirst(account: Pick<State, "resetWithoutPersonal">): boolean {
  return account.resetWithoutPersonal !== true;
}

/**
 * What Remove does once the route has been read again (`fresh`, null when
 * that read failed): "gone" when the address is already off the account,
 * "ask" when removeAsksFirst says so or the answer couldn't be read, and
 * "remove" otherwise.
 */
export function removeStep(fresh: Pick<State, "personal" | "resetWithoutPersonal"> | null): "gone" | "ask" | "remove" {
  if (!fresh) return "ask";
  if (!fresh.personal) return "gone";
  return removeAsksFirst(fresh) ? "ask" : "remove";
}

/**
 * Whether the row may take focus back after a failed removal or Keep it:
 * only when focus is nowhere in particular (the page itself) or still in
 * the row, never when the student has moved on to another field.
 */
export function focusMayReturn(active: Element | null, body: Element | null, row: Element | null): boolean {
  if (!active || active === body) return true;
  return row !== null && row.contains(active);
}

/**
 * How far the phone tab bar covers the bottom of the window, in px: 0 when
 * there's no bar or it is hidden. `barTop` is the bar's top edge, or null.
 */
export function tabBarCover(barTop: number | null, windowHeight: number): number {
  return barTop === null ? 0 : Math.max(0, Math.round(windowHeight - barTop));
}

/** The space kept between the question and the tab bar or the window's edge, in px. */
const CLEAR_GAP = 12;

/**
 * How the question must scroll to sit in view and clear of the tab bar:
 * "end" when its bottom is under the bar or below the window, "start" when
 * it is above the window or too tall for the space, null when it is in view.
 */
export function tabBarScroll(box: { top: number; bottom: number }, windowHeight: number, cover: number): "start" | "end" | null {
  const floor = windowHeight - cover - CLEAR_GAP;
  if (box.bottom - box.top > floor - CLEAR_GAP || box.top < 0) return "start";
  return box.bottom > floor ? "end" : null;
}

/** Scrolls `el` into view, clear of the phone tab bar (globals.css, .vibe-mobile-tabbar). */
function scrollClearOfTabBar(el: HTMLElement) {
  const bar = document.querySelector<HTMLElement>(".vibe-mobile-tabbar");
  const barTop = bar && bar.getClientRects().length > 0 ? bar.getBoundingClientRect().top : null;
  const cover = tabBarCover(barTop, window.innerHeight);
  const block = tabBarScroll(el.getBoundingClientRect(), window.innerHeight, cover);
  if (!block) return;
  el.style.scrollMarginTop = `${CLEAR_GAP}px`;
  el.style.scrollMarginBottom = `${cover + CLEAR_GAP}px`;
  el.scrollIntoView({ block });
}

/** GET /api/me/personal-email, read now. Null when it couldn't be read. */
async function readPersonalEmail(): Promise<State | null> {
  const r = await vibeRequest<{
    available?: boolean;
    personal_email?: string | null;
    suggested?: boolean;
    school_sign_in?: boolean;
    signin_id?: boolean;
    reset_without_personal?: boolean;
  }>("/api/me/personal-email", {
    cache: "no-store",
    quiet: true,
    failure: "Couldn't load your personal email.",
  });
  if (!r.ok) return null;
  return {
    available: r.data.available === true,
    personal: r.data.personal_email ?? null,
    suggested: r.data.suggested === true,
    schoolSignIn: r.data.school_sign_in === true,
    signinId: r.data.signin_id === true,
    resetWithoutPersonal: r.data.reset_without_personal === true,
  };
}

function usePersonalEmail(): {
  state: Loaded;
  setPersonal: (email: string | null) => void;
  /** Reads the route again and keeps its answer, which can change while the page is open. */
  reload: () => Promise<State | null>;
} {
  const [state, setState] = useState<Loaded>(null);
  useEffect(() => {
    let live = true;
    void readPersonalEmail().then((fresh) => {
      if (live && fresh) setState(fresh);
    });
    return () => {
      live = false;
    };
  }, []);
  const setPersonal = useCallback((email: string | null) => {
    setState((s) => (s ? { ...s, personal: email, suggested: false } : s));
  }, []);
  const reload = useCallback(async () => {
    const fresh = await readPersonalEmail();
    if (fresh) setState(fresh);
    return fresh;
  }, []);
  return { state, setPersonal, reload };
}

const input: React.CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  minHeight: 40,
  padding: "0 12px",
  borderRadius: 10,
  border: "1px solid rgba(var(--scrim-rgb),0.16)",
  background: "var(--paper)",
  color: "var(--charcoal)",
  fontFamily: "DM Sans, sans-serif",
  fontSize: 14,
  outline: "none",
};
/** A field and its button: side by side when both fit, else the button goes under it (narrow phones, large text). */
const fieldRow: React.CSSProperties = { display: "flex", flexWrap: "wrap", gap: 8 };
const rowInput: React.CSSProperties = { ...input, flex: "1 1 200px", width: "auto", minWidth: 0 };
/** The Remove link at the end of the row's line: a link in a sentence, so it keeps this look. */
const quiet: React.CSSProperties = {
  border: "none",
  background: "transparent",
  padding: 0,
  color: "var(--ink-muted)",
  fontFamily: "DM Sans, sans-serif",
  fontSize: 12.5,
  fontWeight: 700,
  cursor: "pointer",
  textDecoration: "underline",
  textUnderlineOffset: 3,
};
const small: React.CSSProperties = { fontFamily: "DM Sans, sans-serif", fontSize: 12.5, lineHeight: 1.5, color: "var(--ink-muted)", margin: 0 };
/** The small text actions under a step (another address, "Not now", "Later"): words alone. */
const textAction = vbButton({ variant: "quiet", size: "sm" });

/**
 * Remove's question (REMOVE_ASK) under the address, in place of the Remove
 * link. "Keep it" is the safe answer: it has focus when the question opens,
 * and Escape picks it too (not while the removal is out). When it opens, the
 * question scrolls into view above the phone tab bar, unless `takeFocus` is
 * false: the student moved on while Remove was checking, so the question
 * opens where it is and leaves focus and the page alone. `removeRef` is its
 * Remove button, so the row can put focus back there after a failed removal.
 */
export function RemoveAsk({
  busy,
  onRemove,
  onKeep,
  removeRef,
  takeFocus = true,
}: {
  busy: boolean;
  onRemove: () => void;
  onKeep: () => void;
  removeRef?: React.Ref<HTMLButtonElement>;
  takeFocus?: boolean;
}) {
  const questionId = useId();
  const groupRef = useRef<HTMLDivElement | null>(null);
  const keepRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!takeFocus) return;
    keepRef.current?.focus({ preventScroll: true });
    if (groupRef.current) scrollClearOfTabBar(groupRef.current);
    // Only when it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div
      ref={groupRef}
      role="group"
      aria-labelledby={questionId}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || busy) return;
        e.preventDefault();
        onKeep();
      }}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 10,
        padding: 12,
        borderRadius: 10,
        border: "1px solid var(--hairline)",
        background: "rgba(var(--scrim-rgb),0.04)",
      }}
    >
      <p id={questionId} style={{ ...small, color: "var(--charcoal)", fontSize: 13.5, fontWeight: 700 }}>
        {REMOVE_ASK}
      </p>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        <button ref={keepRef} type="button" onClick={onKeep} disabled={busy} className={vbButton({ variant: "primary", size: "sm" })}>
          Keep it
        </button>
        <button
          ref={removeRef}
          type="button"
          onClick={onRemove}
          disabled={busy}
          aria-busy={busy}
          className={vbButton({ variant: "danger", size: "sm" })}
        >
          {busy ? "Removing…" : "Remove"}
        </button>
      </div>
    </div>
  );
}

/**
 * The line for a failed send or check: the route's own sentence when it's one
 * of the known ones (a school address, a wrong code, how long a limit has
 * left), which the shared copy would replace with something less useful.
 * Never any other text a server sends.
 */
function failureLine(r: { status: number; error: string | null; message: string }): string {
  return knownLine(r) ?? r.message;
}

/**
 * The two steps: the address, then the code. `onAdded` gets the stored address.
 * `secondary`: its button is the line, not the key, because the card already
 * has one (the school check-in's Confirm).
 */
function AddPersonalEmail({ onAdded, secondary = false }: { onAdded: (email: string) => void; secondary?: boolean }) {
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async () => {
    if (busy) return;
    const address = email.trim();
    if (!address) return;
    setBusy(true);
    setError(null);
    const r = await vibeRequest("/api/me/personal-email", { method: "POST", json: { email: address }, quiet: true, failure: "Couldn't send the code." });
    setBusy(false);
    if (r.ok) setSentTo(address);
    else setError(failureLine(r));
  };
  const confirm = async () => {
    if (busy || !sentTo) return;
    setBusy(true);
    setError(null);
    const r = await vibeRequest<{ personal_email?: string }>("/api/me/personal-email", {
      method: "PUT",
      json: { email: sentTo, code },
      quiet: true,
      failure: "Couldn't add that email.",
    });
    setBusy(false);
    if (r.ok && typeof r.data.personal_email === "string") onAdded(r.data.personal_email);
    else if (!r.ok) setError(failureLine(r));
  };
  const stepButton = vbButton({ variant: secondary ? "secondary" : "primary" });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void (sentTo ? confirm() : send());
      }}
      style={{ display: "flex", flexDirection: "column", gap: 8 }}
    >
      {sentTo ? (
        <>
          <p style={{ ...small, overflowWrap: "anywhere" }}>
            If <strong style={{ color: "var(--charcoal)" }}>{sentTo}</strong> can be added, an 8-digit code is on its way to it. Type it here.
          </p>
          <div style={fieldRow}>
            <input
              value={code}
              onChange={(e) => setCode(e.target.value)}
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="8-digit code"
              aria-label="8-digit code"
              style={{ ...rowInput, letterSpacing: "2px" }}
            />
            <button type="submit" disabled={busy} aria-busy={busy} className={stepButton}>
              {busy ? "Adding…" : "Add"}
            </button>
          </div>
          {/* The same for everyone, whether or not a code was sent, so it
              never says whose an address is. */}
          <p style={small}>
            Nothing after a few minutes? Check the address for typos, or email{" "}
            <a href="mailto:help@connectvibe.app" style={{ color: "inherit", textDecoration: "underline", textUnderlineOffset: 3, overflowWrap: "anywhere" }}>
              help@connectvibe.app
            </a>
            .
          </p>
          <div>
            <button
              type="button"
              className={textAction}
              onClick={() => {
                setSentTo(null);
                setCode("");
                setError(null);
              }}
            >
              Use a different address
            </button>
          </div>
        </>
      ) : (
        <div style={fieldRow}>
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            placeholder="you@gmail.com"
            aria-label="Personal email"
            style={rowInput}
          />
          <button type="submit" disabled={busy} aria-busy={busy} className={stepButton}>
            {busy ? "Sending…" : "Send code"}
          </button>
        </div>
      )}
      {error ? (
        <p role="alert" style={{ ...small, color: "#C0392B" }}>
          {error}
        </p>
      ) : null}
    </form>
  );
}

/**
 * The two grid cells of Settings > Account info (label, value). Nothing until
 * the step exists. On a phone both take the whole row: beside the 140px
 * labels there's only room for a few letters of the address.
 *
 * Remove reads the route again when it is pressed, then asks first when no
 * reset would reach the account without this address (removeStep,
 * removeAsksFirst, RemoveAsk).
 */
export function PersonalEmailRow({ labelStyle }: { labelStyle: React.CSSProperties }) {
  const { state, setPersonal, reload } = usePersonalEmail();
  const isMobile = useIsMobile();
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  /** Whether the question may take focus when it opens (RemoveAsk's takeFocus). */
  const [askTakesFocus, setAskTakesFocus] = useState(true);
  /** True while Remove reads the route again; the link says so. */
  const [checkingNow, setCheckingNow] = useState(false);
  /** The Remove link, and the question's own Remove button. */
  const removeRef = useRef<HTMLButtonElement | null>(null);
  const askRemoveRef = useRef<HTMLButtonElement | null>(null);
  /** The row's value cell, which holds both. */
  const rowRef = useRef<HTMLDivElement | null>(null);
  /** True while Remove reads the route again, so a second press waits. */
  const checking = useRef(false);
  /**
   * Where focus goes once the row is drawn again: the Remove link after
   * "Keep it" or a failed removal from the link, the question's Remove after
   * a failed removal from the question. Only if focus hasn't moved on
   * (focusMayReturn).
   */
  const focusNext = useRef<"link" | "ask" | null>(null);
  useEffect(() => {
    const target = focusNext.current;
    if (busy || !target) return;
    const button = target === "ask" ? (asking ? askRemoveRef.current : null) : asking ? null : removeRef.current;
    if (!button) return;
    focusNext.current = null;
    if (focusMayReturn(document.activeElement, document.body, rowRef.current)) button.focus();
  }, [busy, asking]);
  if (!state || !state.available) return null;
  const wholeRow: React.CSSProperties = isMobile ? { gridColumn: "1 / -1" } : {};

  const remove = async () => {
    if (busy) return;
    setBusy(true);
    const r = await vibeRequest("/api/me/personal-email", { method: "DELETE", failure: "Couldn't remove that email." });
    if (r.ok) {
      setAsking(false);
      setPersonal(null);
    } else {
      focusNext.current = asking ? "ask" : "link";
    }
    setBusy(false);
  };
  const pressRemove = async () => {
    if (busy || checking.current) return;
    checking.current = true;
    setCheckingNow(true);
    const step = removeStep(await reload());
    checking.current = false;
    setCheckingNow(false);
    if (step === "ask") {
      // On a slow read the student may have moved on: then the question
      // opens without taking focus or scrolling the page.
      setAskTakesFocus(focusMayReturn(document.activeElement, document.body, rowRef.current));
      setAsking(true);
    } else if (step === "remove") void remove();
  };
  const keep = () => {
    focusNext.current = "link";
    setAsking(false);
  };

  return (
    <>
      <div style={{ ...labelStyle, ...wholeRow }}>Personal email</div>
      <div ref={rowRef} style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0, ...wholeRow }}>
        {state.personal ? (
          <>
            <div style={{ fontFamily: "DM Sans, sans-serif", fontSize: 14, color: "var(--charcoal)", wordBreak: "break-word" }}>{state.personal}</div>
            <p style={small}>
              {personalEmailRowLine(state, true)}{" "}
              {asking ? null : (
                <button
                  ref={removeRef}
                  type="button"
                  style={quiet}
                  onClick={() => void pressRemove()}
                  disabled={busy || checkingNow}
                  aria-busy={checkingNow || undefined}
                >
                  {busy ? "Removing…" : checkingNow ? "Checking…" : "Remove"}
                </button>
              )}
            </p>
            {asking ? (
              <RemoveAsk
                busy={busy}
                onRemove={() => void remove()}
                onKeep={keep}
                removeRef={askRemoveRef}
                takeFocus={askTakesFocus}
              />
            ) : null}
          </>
        ) : (
          <>
            <p style={small}>{personalEmailRowLine(state, false)}</p>
            <AddPersonalEmail onAdded={setPersonal} />
          </>
        )}
      </div>
    </>
  );
}

const DISMISS_KEY = "vibe.personalEmailPrompt.v1";
const ASK_AGAIN_MS = 60 * 24 * 60 * 60 * 1000;

function dismissedRecently(): boolean {
  try {
    const at = Number(localStorage.getItem(DISMISS_KEY));
    return Number.isFinite(at) && at > 0 && Date.now() - at < ASK_AGAIN_MS;
  } catch {
    return false;
  }
}

/**
 * The card on Campus: asked once, and again 60 days after "Not now" (it is
 * always in Settings). Only for an account that signs in with a school
 * email and has no personal one (`suggested`).
 */
export function PersonalEmailPrompt() {
  const { state, setPersonal } = usePersonalEmail();
  const isMobile = useIsMobile();
  const [closed, setClosed] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [skip] = useState(() => (typeof window === "undefined" ? true : dismissedRecently()));

  if (!state || !state.available || closed || skip) return null;
  if (!state.suggested && !done) return null;

  const notNow = () => {
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch {
      // It asks again next visit: nothing is lost.
    }
    setClosed(true);
  };

  return (
    <section
      aria-label="Add a personal email"
      // Unsaved typing here is typed text; the marker covers the code step too.
      data-holds-reload=""
      style={{
        position: "fixed",
        zIndex: 9980,
        left: isMobile ? 12 : "auto",
        right: isMobile ? 12 : 96,
        bottom: isMobile ? "calc(76px + env(safe-area-inset-bottom, 0px))" : 24,
        width: isMobile ? "auto" : 380,
        maxHeight: "calc(100dvh - 88px - env(safe-area-inset-bottom, 0px))",
        overflowY: "auto",
        boxSizing: "border-box",
        padding: 18,
        borderRadius: 16,
        border: "1px solid var(--hairline)",
        background: "var(--paper)",
        boxShadow: "0 18px 48px rgba(0,0,0,.2), 0 2px 10px rgba(0,0,0,.08)",
        display: "flex",
        flexDirection: "column",
        gap: 10,
      }}
    >
      <h2 style={{ margin: 0, fontFamily: "Fraunces, serif", fontWeight: 800, fontSize: 18, letterSpacing: "-0.3px", color: "var(--charcoal)" }}>
        {done ? "You're set." : "Add a personal email"}
      </h2>
      {done ? (
        <>
          <p style={{ ...small, overflowWrap: "anywhere" }}>
            <strong style={{ color: "var(--charcoal)" }}>{done}</strong> is on your account. You can change it in Settings.
          </p>
          <div>
            <button type="button" className={textAction} onClick={() => setClosed(true)}>
              Close
            </button>
          </div>
        </>
      ) : (
        <>
          <p style={small}>
            {WHY} {SIGN_IN_SCHOOL} It&apos;s optional, and only you can see it.
          </p>
          <AddPersonalEmail
            onAdded={(email) => {
              setPersonal(email);
              setDone(email);
            }}
          />
          <div>
            <button type="button" className={textAction} onClick={notNow}>
              Not now
            </button>
          </div>
        </>
      )}
    </section>
  );
}

type Checkin = { open: boolean; stage: string; deadline: string | null };

const dateInWords = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" });

/**
 * The yearly school check-in, on Campus (src/lib/auth/school-checkin.ts;
 * /api/me/school-checkin). Shown while a check-in is waiting for its code:
 * before the countdown it can be put off for the visit; once the countdown
 * runs it stays, with the date the account would be deleted. Two ways out,
 * both here: type the code from the school inbox, or add a personal email.
 */
function SchoolCheckinCard({ checkin, onDone }: { checkin: Checkin; onDone: () => void }) {
  const isMobile = useIsMobile();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [later, setLater] = useState(false);
  const counting = !!checkin.deadline;
  if (later && !counting) return null;

  const answer = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const r = await vibeRequest("/api/me/school-checkin", { method: "POST", json: { code }, quiet: true, failure: "Couldn't check that code." });
    setBusy(false);
    if (r.ok) onDone();
    else setError(failureLine(r));
  };
  const again = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const r = await vibeRequest("/api/me/school-checkin", { method: "PUT", quiet: true, failure: "Couldn't send the code." });
    setBusy(false);
    if (r.ok) setNote("Sent again to your school email.");
    else setError(failureLine(r));
  };

  return (
    <section
      aria-label="School email check-in"
      data-holds-reload=""
      style={{
        position: "fixed",
        zIndex: 9980,
        left: isMobile ? 12 : "auto",
        right: isMobile ? 12 : 96,
        bottom: isMobile ? "calc(76px + env(safe-area-inset-bottom, 0px))" : 24,
        width: isMobile ? "auto" : 380,
        maxHeight: "calc(100dvh - 120px)",
        overflowY: "auto",
        boxSizing: "border-box",
        padding: 18,
        borderRadius: 16,
        border: counting ? "1px solid rgba(255,92,53,0.55)" : "1px solid var(--hairline)",
        background: "var(--paper)",
        boxShadow: "0 18px 48px rgba(0,0,0,.2), 0 2px 10px rgba(0,0,0,.08)",
        display: "flex",
        flexDirection: "column",
        gap: 10,
      }}
    >
      <h2 style={{ margin: 0, fontFamily: "Fraunces, serif", fontWeight: 800, fontSize: 18, letterSpacing: "-0.3px", color: "var(--charcoal)" }}>
        {counting ? "Keep your account" : "Still have your school email?"}
      </h2>
      <p style={small}>
        {counting ? (
          <>
            We emailed a code to your school email and didn&apos;t hear back. Type it here or add a personal email by{" "}
            <strong style={{ color: "var(--charcoal)" }}>{dateInWords(checkin.deadline as string)}</strong>. If you do neither, your account and
            everything in it is deleted then.
          </>
        ) : (
          <>Once a year we check. We emailed a code to your school email: type it here. Or add a personal email below and we won&apos;t ask again.</>
        )}
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void answer();
        }}
        style={fieldRow}
      >
        <input
          value={code}
          onChange={(e) => setCode(e.target.value)}
          inputMode="numeric"
          autoComplete="one-time-code"
          placeholder="8-digit code"
          aria-label="8-digit code from your school email"
          style={{ ...rowInput, letterSpacing: "2px" }}
        />
        <button type="submit" disabled={busy} aria-busy={busy} className={vbButton({ variant: "primary" })}>
          {busy ? "Checking…" : "Confirm"}
        </button>
      </form>
      <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
        <button type="button" className={textAction} onClick={() => void again()} disabled={busy}>
          Send the code again
        </button>
        {counting ? null : (
          <button type="button" className={textAction} onClick={() => setLater(true)}>
            Later
          </button>
        )}
      </div>
      {note ? <p style={small}>{note}</p> : null}
      {error ? (
        <p role="alert" style={{ ...small, color: "#C0392B" }}>
          {error}
        </p>
      ) : null}
      <p style={{ ...small, marginTop: 4 }}>
        <strong style={{ color: "var(--charcoal)" }}>Can&apos;t open that inbox any more?</strong> Add a personal email instead.{" "}
        {SIGN_IN_SCHOOL}
      </p>
      <AddPersonalEmail onAdded={onDone} secondary />
    </section>
  );
}

/**
 * This visit is the one onboarding hands over to (`?welcome=1`, or the
 * campus tour's pending flag, which a club-link guest carries to their first
 * Campus visit): the tour runs, or is about to.
 */
function readWelcomeVisit(): boolean {
  if (typeof window === "undefined") return false;
  try {
    if (new URLSearchParams(window.location.search).get("welcome") === "1") return true;
  } catch {
    // Fall through to the flag.
  }
  try {
    return localStorage.getItem("vibe_tour_pending") === "campus";
  } catch {
    return false;
  }
}

/**
 * The one card Campus shows about the account's emails: the school check-in
 * while one is open, otherwise the one-time "add a personal email" offer.
 * Never both.
 *
 * The offer waits out the welcome visit on both devices (first run, Oct 24
 * 2026): it sits by the Otto orb, where the tour's first bubble opens, and
 * nothing should ask before Vibe has shown anything. Read once, at mount, as
 * CampusMobile reads `?welcome=1` for its push ask: the tour drops both the
 * param and the flag. It asks on the next visit instead; nothing is stored.
 */
export function CampusAccountCard() {
  const [welcomeVisit] = useState(readWelcomeVisit);
  const [checkin, setCheckin] = useState<Checkin | null | "none">(null);
  useEffect(() => {
    let live = true;
    void vibeRequest<{ open?: boolean; stage?: string; deadline?: string | null }>("/api/me/school-checkin", {
      cache: "no-store",
      quiet: true,
      failure: "Couldn't load your account.",
    }).then((r) => {
      if (!live) return;
      setCheckin(r.ok && r.data.open === true ? { open: true, stage: String(r.data.stage ?? ""), deadline: r.data.deadline ?? null } : "none");
    });
    return () => {
      live = false;
    };
  }, []);
  if (checkin === null) return null;
  if (checkin === "none") return welcomeVisit ? null : <PersonalEmailPrompt />;
  return <SchoolCheckinCard checkin={checkin} onDone={() => setCheckin("none")} />;
}
