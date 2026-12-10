"use client";

import { useEffect, useRef, useState, type CSSProperties, type JSX } from "react";

import { JunkHelp } from "@/components/auth/JunkHelp";
import { vbButton } from "@/components/ui/vibe-button";
import { offersCodeBox } from "@/lib/auth/school-code-life";
import { vibeRequest } from "@/lib/feedback/request";
import type { SchoolSystem } from "@/lib/iu/campuses";

import { ONB_COPY } from "./onb-copy";
import { fieldErrorStyle, h2Style, hintBelowStyle, inputStyle, labelStyle, subIntroStyle } from "./onb-theme";
import {
  clearSchoolEmailWait,
  schoolEmailSkipShown,
  keepSchoolEmailCode,
  readSchoolEmailWait,
  resendSecondsLeft,
  startSchoolEmailWait,
} from "./school-email-wait";

/**
 * The last onboarding screen, only for an account whose school email isn't
 * confirmed yet (Franky, Dec 9 2026). After People.
 *
 * The student types their school email: nothing is filled in, not even the
 * address typed at sign-up (the Dec 1 design and its pinned test). "Send my
 * code" sends it through the same route /auth/school-email uses
 * (`/api/auth/school-email/request`), and the code goes to the same check
 * (`/api/auth/school-email/confirm-code`): there is no second sender. While it
 * waits, the Junk help (JunkHelp, words from src/lib/auth/junk-help.ts) sits
 * above the code box. Nothing here says how fast the email comes.
 *
 * Once a code has been sent, "Haven't got it? Skip for now" finishes
 * onboarding; they can confirm later in Settings. After a send that came back
 * refused or failed (or "I already have a code"), the same way out shows as
 * plain "Skip for now" ({@link schoolEmailSkipShown}). A code that works
 * finishes it too (`onConfirmed`).
 *
 * KEYBOARD. Every action sits right under its field, not in the pinned
 * footer, so on an iPhone the button the student needs is still on screen
 * with the keyboard up. Return sends (form submit). Inputs are 16px, so iOS
 * doesn't zoom.
 *
 * In replay nothing is sent and nothing is kept: Send shows the box, and
 * Confirm only finishes the replay.
 */
export function StepSchoolEmail(p: {
  /** The account, for what this tab keeps. Not passed in replay. */
  userId?: string;
  replay: boolean;
  /** The student's university: the field's hint is their own school's address. */
  system?: SchoolSystem | null;
  /** The parent is saving (Finish): everything holds still. */
  busy: boolean;
  onBusy: (busy: boolean) => void;
  /** The school email is confirmed (or already was): finish onboarding. */
  onConfirmed: () => void;
  /** "Skip for now": finish onboarding without it. */
  onSkip: () => void;
}): JSX.Element {
  const { userId, replay, busy, onBusy, onConfirmed, onSkip } = p;
  const copy = ONB_COPY.schoolEmail;
  const [kept] = useState(() => readSchoolEmailWait(userId));
  const [email, setEmail] = useState(kept?.email ?? "");
  const [sentTo, setSentTo] = useState<string | null>(kept?.email ?? null);
  const [sentAt, setSentAt] = useState<number | null>(kept?.at ?? null);
  const [haveCode, setHaveCode] = useState(kept?.haveCode ?? false);
  const [code, setCode] = useState(kept?.code ?? "");
  const [offerCode, setOfferCode] = useState(false);
  /**
   * A send came back from the server, whatever it said. From then on the
   * step's own Skip shows, so a refused address (taken, not allowed) or a
   * failed send is never a dead end (walk R6, Dec 10).
   */
  const [tried, setTried] = useState(false);
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(() => resendSecondsLeft(sentAt, Date.now(), haveCode));

  // The cursor follows to the code box on a tap, not when a reload brings it back.
  const codeBox = useRef<HTMLInputElement>(null);
  const [focusCode, setFocusCode] = useState(false);
  useEffect(() => {
    if (focusCode) codeBox.current?.focus();
  }, [focusCode]);

  // From the send time, so a tab iOS paused while the student was in their mail
  // shows the right number on return.
  useEffect(() => {
    if (secondsLeft <= 0) return;
    const tick = () => setSecondsLeft(resendSecondsLeft(sentAt, Date.now(), haveCode));
    const id = window.setInterval(tick, 500);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [secondsLeft, sentAt, haveCode]);

  const working = sending || verifying || busy;
  const sent = sentTo !== null;
  const skipShown = schoolEmailSkipShown(sent, tried);

  const confirmed = () => {
    clearSchoolEmailWait(userId);
    onConfirmed();
  };

  /** Send (or send again) the code to `address`. */
  const send = async (address: string) => {
    if (working) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
      setError(copy.notSchool);
      return;
    }
    setError(null);
    setOfferCode(false);
    const at = Date.now();
    if (replay) {
      setSentTo(address);
      setSentAt(at);
      setHaveCode(false);
      setSecondsLeft(resendSecondsLeft(at, at));
      return;
    }
    setSending(true);
    onBusy(true);
    const r = await vibeRequest<{ alreadyVerified?: unknown; sentTo?: unknown }>("/api/auth/school-email/request", {
      method: "POST",
      json: { schoolEmail: address },
      quiet: true,
      failure: copy.sendFailed,
    });
    setSending(false);
    onBusy(false);
    setTried(true);
    if (!r.ok) {
      // A 429 carries its own line in `error` ("No new email was sent…").
      setError(r.error ?? r.message);
      if (!sent) setOfferCode(offersCodeBox(r.status));
      return;
    }
    if (r.data.alreadyVerified === true) {
      confirmed();
      return;
    }
    const to = typeof r.data.sentTo === "string" && r.data.sentTo ? r.data.sentTo : address;
    // Digits typed for this same address stay: a new email doesn't cancel the code.
    const keepDigits = sent && to === sentTo ? code : "";
    startSchoolEmailWait(userId, to);
    if (keepDigits) keepSchoolEmailCode(userId, keepDigits);
    setSentTo(to);
    setSentAt(at);
    setHaveCode(false);
    setCode(keepDigits);
    setSecondsLeft(resendSecondsLeft(at, Date.now()));
    if (!sent) setFocusCode(true);
  };

  /** "I already have a code": opens the box for the address just tried. Sends nothing. */
  const openWithCode = () => {
    const address = email.trim();
    startSchoolEmailWait(userId, address, true);
    setOfferCode(false);
    setError(null);
    setSentTo(address);
    setSentAt(Date.now());
    setHaveCode(true);
    setSecondsLeft(0);
    setFocusCode(true);
  };

  const verify = async () => {
    if (working || !sentTo || code.length !== 8) return;
    setError(null);
    if (replay) {
      onConfirmed();
      return;
    }
    setVerifying(true);
    onBusy(true);
    const r = await vibeRequest("/api/auth/school-email/confirm-code", {
      method: "POST",
      json: { schoolEmail: sentTo, code },
      quiet: true,
      failure: copy.confirmFailed,
    });
    setVerifying(false);
    onBusy(false);
    if (r.ok) {
      confirmed();
      return;
    }
    setError(r.error ?? r.message);
  };

  const useDifferent = () => {
    clearSchoolEmailWait(userId);
    setSentTo(null);
    setSentAt(null);
    setHaveCode(false);
    setCode("");
    setError(null);
    setOfferCode(false);
    setSecondsLeft(0);
  };

  const primary = vbButton({ variant: "primary", size: "lg", block: true });
  const secondary = vbButton({ variant: "secondary", block: true });
  const quiet = vbButton({ variant: "quiet", block: true });

  return (
    <>
      <h2 style={h2Style}>{copy.title}</h2>
      <p style={subIntroStyle}>{copy.sub}</p>

      <div style={panelStyle}>
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            if (!sent) void send(email.trim());
          }}
          style={stackStyle}
        >
          <label htmlFor="onbSchoolEmail" style={labelStyle}>
            {copy.label}
          </label>
          <input
            id="onbSchoolEmail"
            type="email"
            inputMode="email"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              setOfferCode(false);
              setError(null);
            }}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="send"
            placeholder={p.system === "purdue" ? copy.placeholderPurdue : copy.placeholder}
            disabled={working || sent}
            aria-invalid={error && !sent ? true : undefined}
            aria-describedby={error && !sent ? "onbSchoolEmailError" : undefined}
            style={inputStyle}
          />
          {!sent && (
            <button type="submit" className={primary} disabled={working} aria-busy={sending}>
              {sending ? copy.sending : copy.send}
            </button>
          )}
        </form>

        {sent && (
          <form
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void verify();
            }}
            style={stackStyle}
          >
            <p role="status" style={{ ...hintBelowStyle, marginTop: 0 }}>
              {haveCode ? copy.haveCodeNote : copy.sent}
            </p>
            {/* Profile setup is dark in both looks, so the help is too. */}
            <div className="vibe-night-island">
              <JunkHelp email={sentTo} />
            </div>
            <label htmlFor="onbSchoolCode" style={labelStyle}>
              {copy.codeLabel}
            </label>
            <input
              ref={codeBox}
              id="onbSchoolCode"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              enterKeyHint="done"
              value={code}
              onChange={(e) => {
                const digits = e.target.value.replace(/\D/g, "").slice(0, 8);
                setCode(digits);
                keepSchoolEmailCode(userId, digits);
              }}
              maxLength={8}
              disabled={working}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? "onbSchoolEmailError" : undefined}
              style={inputStyle}
            />
            <button type="submit" className={primary} disabled={working || code.length !== 8} aria-busy={verifying}>
              {verifying ? copy.confirming : copy.confirm}
            </button>
          </form>
        )}

        {error && (
          <p id="onbSchoolEmailError" role="alert" style={{ ...fieldErrorStyle, marginTop: 0 }}>
            {error}
          </p>
        )}

        {offerCode && !sent && (
          <button type="button" className={quiet} disabled={working} onClick={openWithCode}>
            {copy.haveCode}
          </button>
        )}

        {sent && (
          <>
            <button
              type="button"
              className={secondary}
              disabled={working || secondsLeft > 0}
              onClick={() => {
                if (sentTo) void send(sentTo);
              }}
            >
              {secondsLeft > 0 ? copy.resendIn.replace("{n}", () => String(secondsLeft)) : copy.resend}
            </button>
            <button type="button" className={quiet} disabled={working} onClick={useDifferent}>
              {copy.different}
            </button>
          </>
        )}

        {skipShown && (
          <div style={skipBoxStyle}>
            <button type="button" className={quiet} disabled={working} onClick={onSkip}>
              {sent && !haveCode ? copy.skip : copy.skipNoCode}
            </button>
            <p style={{ ...hintBelowStyle, marginTop: 0, textAlign: "center" }}>{copy.later}</p>
          </div>
        )}
      </div>
    </>
  );
}

// ── Styles ─────────────────────────────────────────────────────────────────────

const panelStyle: CSSProperties = {
  width: "100%",
  display: "flex",
  flexDirection: "column",
  gap: 10,
  textAlign: "left",
  marginTop: 4,
};

const stackStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 8,
};

const skipBoxStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 4,
  marginTop: 8,
  paddingTop: 12,
  borderTop: "1px solid rgba(255,255,255,.08)",
};
