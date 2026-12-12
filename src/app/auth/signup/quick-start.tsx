"use client";

import "./quick-start.css";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import Link from "next/link";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";

import { Arrow } from "@/components/brand/Arrow";
import { KineticWordmark } from "@/components/brand/KineticWordmark";
import { clearSchoolEmailWait, recordSignupSchoolEmailSend } from "@/components/mobile/onboarding/school-email-wait";
import { IN_APP_COPY, isInAppBrowser, startPageLink } from "@/lib/auth/in-app-browser";
import { sanitizeReturnTo, withReturnTo } from "@/lib/auth/login-next";
import { newSchoolEmailRejection } from "@/lib/auth/new-school-email";
import { PASSWORD_HINT } from "@/lib/auth/password-rules";
import { CODE_STEP_COPY, isCodeRefusal, isStartRefusal, startRefusalCopy } from "@/lib/auth/start-copy";
import { signInWithUsername } from "@/lib/auth/username-login-client";
import { MIN_AGE } from "@/lib/legal/terms";
import { getSupabaseBrowserClient } from "@/lib/supabase/browser";
import { ACCESS_CODE_URL_PARAM, formatAccessCode, readTypedAccessCode } from "@/lib/waitlist/access-code";

import { AUTO_ADVANCE_MS, dotLanding, pillMotion, riseIn, stepMotion, type Direction } from "./quick-start-motion";
import {
  readSentCodeAnswer,
  sameAddress,
  sentCodeCopy,
  sentCodeLeavesRecord,
  type SentCodeOutcome,
} from "./sent-code";
import { SentMoment } from "./sent-moment";

const TRY_AGAIN = "Something went wrong. Try again in a minute.";
const WAITLIST_PATH = "/waitlist";
const ONBOARDING_PATH = "/onboarding";
/** A send that hasn't answered by then counts as failed: Continue must never wait on it. */
const SEND_TIMEOUT_MS = 15_000;
/**
 * Under the password. Plain words, not a link: there's no account yet, so
 * Settings would only open the log-in page, and leaving would lose what was
 * typed here. It names the two rows Settings really has.
 */
const PASSWORD_NOTE =
  "Save it. Until you confirm an email, we can't send you a reset. After you join, confirm your school email or add a personal email in Settings.";

/** A whole IU or Purdue address, the moment it's typed (or filled in). */
function looksDone(value: string): boolean {
  const v = value.trim().toLowerCase();
  return (v.endsWith("@iu.edu") || v.endsWith("@purdue.edu")) && newSchoolEmailRejection(v) === null;
}

type Step = "code" | "email" | "account" | "sent";

/** What a screen reader hears when the step changes. */
const STEP_NAMES: Record<Step, string> = {
  code: "Access code.",
  email: "Step 1 of 3. Your school email.",
  account: "Step 2 of 3. Make your account.",
  sent: "Your account is made.",
};

export type QuickStartClub = { code: string; kind: "setup" | "members"; name: string };

const noSubscribe = () => () => {};

/**
 * Join first, verify later (Franky, Dec 1, 2026): the school email, then
 * straight to a username and password, then onboarding. The address stays in
 * this page's memory, and goes to the server with the account.
 *
 * The code goes out at sign-up (Franky, Dec 10, 2026): once the account is
 * made, the same address is sent its school email code at once (the existing
 * /api/auth/school-email/request), and the student sees the address back
 * before onboarding ("sent", sent-code.ts), with "Wrong email? Fix it" to
 * send to a corrected one. A send the server took is handed to the last
 * onboarding step in this tab's record (school-email-wait.ts), so that step
 * asks only for the code; any other answer clears it, and that step asks for
 * the address as before. Continue always works.
 *
 * The same quick start serves every way in (Dec 2, 2026):
 * - sign-up open: the email first;
 * - sign-up closed: an access code first (from the invite link, typed, or a
 *   shared code), with the waitlist for anyone without one;
 * - a club link (/c/<code>): the club's header, and the link is the way in.
 * The server checks the code or link when it makes the account, and holds
 * it for that account, never for the email typed here.
 */
export function QuickStart({
  open = true,
  initialAccessCode = "",
  probe = false,
  club = null,
  header = null,
  returnTo = null,
}: {
  /** Sign-up open for everyone. Closed, a code or a club link is the way in. */
  open?: boolean;
  /** `?access_code=` from an invite link, as it came. */
  initialAccessCode?: string;
  /** The dev-only `?signup=closed`: the server acts closed too. */
  probe?: boolean;
  club?: QuickStartClub | null;
  /** The club's name and face, in place of "Join Vibe." on the email step. */
  header?: React.ReactNode;
  /**
   * `?next=` (already through sanitizeReturnTo): where a door QR or a shared
   * event link sent this person. Continue, the Log in links and the link to
   * copy carry it; withReturnTo drops anything unsafe. Club links pass none.
   */
  returnTo?: string | null;
}) {
  const linkCode = readTypedAccessCode(initialAccessCode);
  const [accessCode, setAccessCode] = useState(linkCode ? formatAccessCode(linkCode) : initialAccessCode.slice(0, 32));
  const needsCode = !open && !club;
  const [step, setStep] = useState<Step>(needsCode && !linkCode ? "code" : "email");
  const [dir, setDir] = useState<Direction>(1);
  const [codeError, setCodeError] = useState<string | null>(
    needsCode && initialAccessCode && !linkCode ? CODE_STEP_COPY.shape : null,
  );
  const [email, setEmail] = useState("");
  const [emailError, setEmailError] = useState<string | null>(null);
  // The address the step already moved on from, so Back doesn't bounce forward again.
  const [advancedFor, setAdvancedFor] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState<{ text: string; field?: string; relink?: boolean } | null>(null);
  const [loading, setLoading] = useState(false);
  const [inAppHidden, setInAppHidden] = useState(false);
  const [copied, setCopied] = useState<"copied" | "failed" | null>(null);
  // The moment after the account is made: what the code send came to, and
  // "Wrong email? Fix it" with its field.
  const [outcome, setOutcome] = useState<SentCodeOutcome | null>(null);
  const [fixing, setFixing] = useState(false);
  const [fixEmail, setFixEmail] = useState("");
  const [fixError, setFixError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [leavingNow, setLeavingNow] = useState(false);
  const busy = useRef(false);
  // A try whose answer never came back may have made the account.
  const mayExist = useRef(false);
  const codeInput = useRef<HTMLInputElement>(null);
  const emailInput = useRef<HTMLInputElement>(null);
  const userInput = useRef<HTMLInputElement>(null);
  const fixInput = useRef<HTMLInputElement>(null);
  const continueButton = useRef<HTMLButtonElement>(null);
  const firstFocus = useRef(true);
  const uid = useId();
  const reduced = useReducedMotion() ?? false;
  const inApp = useSyncExternalStore(
    noSubscribe,
    () => isInAppBrowser(navigator.userAgent),
    () => false,
  );

  const typedKey = email.trim().toLowerCase();
  // A whole school address: the field settles, the dot lands, then the step moves on.
  const settled = step === "email" && looksDone(email) && advancedFor !== typedKey;
  const readableCode = readTypedAccessCode(accessCode);

  function go(next: Step, direction: Direction) {
    setDir(direction);
    setStep(next);
  }

  // Typing is never blocked: an edit before the move stops it.
  useEffect(() => {
    if (!settled) return;
    const id = window.setTimeout(() => {
      setAdvancedFor(typedKey);
      setEmailError(null);
      setDir(1);
      setStep("account");
    }, AUTO_ADVANCE_MS);
    return () => window.clearTimeout(id);
  }, [settled, typedKey]);

  // Focus follows the step, so a keyboard or a screen reader lands in the new
  // step's first field; the live line below says which step it is.
  useEffect(() => {
    const target =
      step === "sent"
        ? continueButton.current
        : step === "account"
          ? userInput.current
          : step === "email"
            ? emailInput.current
            : codeInput.current;
    if (firstFocus.current) {
      firstFocus.current = false;
      // On load, the page doesn't take focus from something else that has it.
      if (document.activeElement && document.activeElement !== document.body) return;
    }
    target?.focus();
  }, [step]);

  // "Wrong email? Fix it": the cursor goes to the address, all of it
  // selected; when the field closes (sent or cancelled), back to Continue.
  const fixOpened = useRef(false);
  useEffect(() => {
    if (fixing) {
      fixOpened.current = true;
      fixInput.current?.focus();
    } else if (fixOpened.current) {
      continueButton.current?.focus();
    }
  }, [fixing]);

  // The code came in the address: it's in the form now, so out of the address
  // bar, history and anything shared from this tab, as the old form did. In
  // an in-app browser it stays, so "open in your browser" keeps it.
  useEffect(() => {
    if (isInAppBrowser(navigator.userAgent)) return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has(ACCESS_CODE_URL_PARAM)) return;
    url.searchParams.delete(ACCESS_CODE_URL_PARAM);
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  }, []);

  /**
   * "You can keep going here too": the banner goes, and focus lands in this
   * step's field (the banner only shows on the code and email steps), so a
   * keyboard or screen reader isn't left on the page with the button gone.
   */
  function keepGoingHere() {
    setInAppHidden(true);
    (step === "code" ? codeInput : emailInput).current?.focus();
  }

  function onCodeSubmit(e: React.FormEvent) {
    e.preventDefault();
    const read = readTypedAccessCode(accessCode.trim());
    if (!read) {
      setCodeError(CODE_STEP_COPY.shape);
      codeInput.current?.focus();
      return;
    }
    const code = formatAccessCode(read);
    setAccessCode(code);
    setCodeError(null);
    // In an in-app browser the address keeps the code, so the copied link
    // and the app's own "open in browser" carry it. Never the email.
    if (isInAppBrowser(navigator.userAgent)) {
      const url = new URL(window.location.href);
      url.searchParams.set(ACCESS_CODE_URL_PARAM, code);
      window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    }
    go("email", 1);
  }

  function onEmailSubmit(e: React.FormEvent) {
    e.preventDefault();
    const problem = newSchoolEmailRejection(email.trim());
    if (problem) {
      setEmailError(problem.error);
      return;
    }
    setAdvancedFor(typedKey);
    go("account", 1);
  }

  function onBack() {
    setError(null);
    go(step === "account" ? "email" : "code", -1);
  }

  async function copyLink() {
    const link = startPageLink(window.location.origin, {
      clubCode: club?.code ?? null,
      accessCode: readableCode ? formatAccessCode(readableCode) : null,
      returnTo,
    });
    try {
      await navigator.clipboard.writeText(link);
      setCopied("copied");
    } catch {
      setCopied("failed");
    }
  }

  async function goIn(token: string | null): Promise<boolean> {
    const supabase = getSupabaseBrowserClient();
    if (token) {
      const { error: otpErr } = await supabase.auth.verifyOtp({ token_hash: token, type: "magiclink" });
      if (!otpErr) return true;
    }
    const again = await signInWithUsername(supabase, username, password);
    return again.ok;
  }

  /**
   * Sends the school email code to `address` for the account just made, and
   * hands a send the server took to the last onboarding step (the newest
   * address wins). Any other answer clears that record, so the step asks for
   * the address again rather than wait on a code that never went out.
   */
  async function sendCode(address: string): Promise<SentCodeOutcome> {
    const stop = new AbortController();
    const timer = window.setTimeout(() => stop.abort(), SEND_TIMEOUT_MS);
    let outcome: SentCodeOutcome;
    try {
      const res = await fetch("/api/auth/school-email/request", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ schoolEmail: address }),
        signal: stop.signal,
      });
      const body = (await res.json().catch(() => null)) as Parameters<typeof readSentCodeAnswer>[2];
      outcome = readSentCodeAnswer(address, res.status, body);
    } catch {
      outcome = readSentCodeAnswer(address, null, null);
    } finally {
      window.clearTimeout(timer);
    }
    let userId: string | null = null;
    try {
      const { data } = await getSupabaseBrowserClient().auth.getSession();
      userId = data.session?.user.id ?? null;
    } catch {
      // No session to read: no record, and the last step asks for the address.
    }
    if (sentCodeLeavesRecord(outcome)) recordSignupSchoolEmailSend(userId, outcome.to);
    else clearSchoolEmailWait(userId);
    return outcome;
  }

  /** The account is made and signed in: send the code, then the moment. */
  async function afterAccount() {
    const sent = await sendCode(email.trim());
    setOutcome(sent);
    setFixing(false);
    setError(null);
    go("sent", 1);
  }

  async function onFixSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (sending || !outcome) return;
    const address = fixEmail.trim();
    const problem = newSchoolEmailRejection(address);
    if (problem) {
      setFixError(problem.error);
      fixInput.current?.focus();
      return;
    }
    // The same address that already went: nothing to send.
    if (outcome.kind === "sent" && sameAddress(address, outcome.to)) {
      closeFix();
      return;
    }
    setSending(true);
    setFixError(null);
    const sent = await sendCode(address);
    setSending(false);
    setOutcome(sent);
    setFixing(false);
  }

  function openFix() {
    setFixEmail(outcome?.to ?? email.trim());
    setFixError(null);
    setFixing(true);
  }

  function closeFix() {
    setFixing(false);
    setFixError(null);
  }

  function onContinue() {
    setLeavingNow(true);
    window.location.assign(withReturnTo(ONBOARDING_PATH, returnTo));
  }

  async function onAccountSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy.current) return;
    setError(null);
    if (!agreed) {
      setError({ text: `Confirm you're ${MIN_AGE} or older and agree to the Terms to continue.`, field: "agreed" });
      return;
    }
    busy.current = true;
    setLoading(true);
    // Once the account is made this form never submits again.
    let made = false;
    try {
      let res: Response;
      try {
        res = await fetch("/api/auth/start", {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({
            email: email.trim(),
            username,
            password,
            agreed,
            ...(club ? { club_code: club.code } : readableCode ? { access_code: formatAccessCode(readableCode) } : {}),
            ...(probe ? { probe: true } : {}),
          }),
        });
      } catch {
        mayExist.current = true;
        setError({ text: "Couldn't reach Vibe. Check your connection and try again." });
        return;
      }
      const body = (await res.json().catch(() => null)) as {
        ok?: boolean;
        token?: string;
        code?: string;
        error?: string;
        field?: string;
      } | null;
      if (res.ok && body?.ok && body.token) {
        if (await goIn(body.token)) {
          made = true;
          await afterAccount();
          return;
        }
        setError({ text: `Your account is ready. Log in with @${username.replace(/^@/, "")} and your password.` });
        return;
      }
      // The last try's answer was lost and it made this account: go in with it.
      if (body?.code === "username_taken" && mayExist.current && (await goIn(null))) {
        made = true;
        await afterAccount();
        return;
      }
      if (body?.field === "email") {
        setEmailError(body.error ?? TRY_AGAIN);
        go("email", -1);
        return;
      }
      const refusal = body?.code;
      if (isStartRefusal(refusal)) {
        if (isCodeRefusal(refusal) && !club) {
          // Back to the code, with its own words; everything typed stays.
          setCodeError(startRefusalCopy(refusal));
          go("code", -1);
          return;
        }
        setError({ text: startRefusalCopy(refusal), relink: !!club });
        return;
      }
      if (res.status === 429) {
        setError({ text: "Too many tries from this network. Wait a few minutes, then try again." });
        return;
      }
      if (body?.code === "closed") {
        window.location.reload();
        return;
      }
      setError({ text: body?.error ?? TRY_AGAIN, field: body?.field });
    } finally {
      if (!made) busy.current = false;
      setLoading(false);
    }
  }

  const motionSet = stepMotion(reduced);
  const dot = dotLanding(reduced);
  // The first screen's back goes home; later ones step back here.
  const firstScreen = step === "code" || (step === "email" && !needsCode);

  return (
    <div className="vibe-auth-page">
      {/* The account exists once "sent" is up: no way back to the forms. */}
      {step === "sent" ? null : firstScreen ? (
        <Link href="/" className="vb-btn vb-btn--quiet vb-btn--sm vibe-auth-back">
          <Arrow direction="left" /> Back
        </Link>
      ) : (
        <button type="button" className="vb-btn vb-btn--quiet vb-btn--sm vibe-auth-back" onClick={onBack}>
          <Arrow direction="left" /> Back
        </button>
      )}

      <div className="vibe-auth-card">
        <div className="vibe-auth-brand vibe-auth-brand--kinetic">
          <KineticWordmark dotClassName="vibe-auth-dot" />
        </div>

        <p className="qs-sr-only" aria-live="polite">
          {step === "sent" && outcome ? `${STEP_NAMES.sent} ${sentCodeCopy(outcome).lead} ${outcome.to}.` : STEP_NAMES[step]}
        </p>

        {inApp && !inAppHidden && (step === "code" || step === "email") ? (
          <div className="vibe-auth-banner vibe-auth-banner--info qs-inapp" role="note">
            <strong>{IN_APP_COPY.line}</strong>
            <span>{IN_APP_COPY.how}</span>
            <div className="qs-inapp-actions">
              <button type="button" className="vb-btn vb-btn--secondary vb-btn--sm" onClick={() => void copyLink()}>
                {IN_APP_COPY.copy}
              </button>
              <button type="button" className="vb-btn vb-btn--quiet vb-btn--sm" onClick={keepGoingHere}>
                {IN_APP_COPY.anyway}
              </button>
            </div>
            {copied ? <span role="status">{copied === "copied" ? IN_APP_COPY.copied : IN_APP_COPY.failed}</span> : null}
          </div>
        ) : null}

        {step === "email" || step === "account" ? (
          <div className="vibe-auth-steps qs-steps" aria-hidden>
            <StepItem first active={step === "email"} num="1" label="Email" pillId={`${uid}-pill`} reduced={reduced} />
            <StepItem active={step === "account"} num="2" label="Account" pillId={`${uid}-pill`} reduced={reduced} />
            <StepItem active={false} num="3" label="Profile" pillId={`${uid}-pill`} reduced={reduced} />
          </div>
        ) : null}

        <div className="qs-stage">
          <AnimatePresence mode="popLayout" initial={false} custom={dir}>
            <motion.div
              key={step}
              custom={dir}
              variants={motionSet.variants}
              initial="enter"
              animate="center"
              exit="exit"
              transition={motionSet.transition}
            >
              {step === "code" ? (
                <>
                  <h1 className="vibe-auth-headline">
                    {CODE_STEP_COPY.headline}
                    <span className="vibe-auth-dot">.</span>
                  </h1>
                  <p className="vibe-auth-sub">{CODE_STEP_COPY.sub}</p>
                  <form onSubmit={onCodeSubmit} className="vibe-auth-form" noValidate>
                    <label className="vibe-auth-field">
                      <span className="vibe-auth-label-row">
                        <span className="vibe-auth-label">{CODE_STEP_COPY.label}</span>
                        <span className="vibe-auth-label-hint">{CODE_STEP_COPY.hint}</span>
                      </span>
                      <input
                        ref={codeInput}
                        type="text"
                        autoComplete="off"
                        autoCapitalize="characters"
                        autoCorrect="off"
                        spellCheck={false}
                        enterKeyHint="next"
                        placeholder={CODE_STEP_COPY.placeholder}
                        value={accessCode}
                        onChange={(e) => {
                          setAccessCode(e.target.value);
                          setCodeError(null);
                        }}
                        aria-invalid={codeError ? true : undefined}
                        aria-describedby={codeError ? "quick-code-problem" : undefined}
                        className="vibe-auth-input"
                        style={{ fontFamily: "var(--font-code)", letterSpacing: "0.08em" }}
                      />
                    </label>
                    {codeError ? (
                      <p id="quick-code-problem" role="alert" className="vibe-auth-error" style={{ marginTop: -8 }}>
                        {codeError}
                      </p>
                    ) : null}
                    <p className="vibe-auth-tip" style={{ marginTop: -8 }}>
                      {CODE_STEP_COPY.lost}{" "}
                      <a href={CODE_STEP_COPY.lostHref} className="vibe-auth-link">
                        {CODE_STEP_COPY.lostAddress}
                      </a>{" "}
                      and we&apos;ll send a new one.
                    </p>
                    <button type="submit" className="vb-btn vb-btn--primary vb-btn--lg vb-btn--block vibe-auth-submit">
                      Continue
                      <Arrow direction="right" />
                    </button>
                  </form>
                  <p className="vibe-auth-tail">
                    {CODE_STEP_COPY.noCode}{" "}
                    <Link href={WAITLIST_PATH} className="vibe-auth-link">
                      {CODE_STEP_COPY.waitlist}
                    </Link>
                  </p>
                  <p className="vibe-auth-tail" style={{ marginTop: 8 }}>
                    Already have an account?{" "}
                    <Link href={withReturnTo("/auth/login", returnTo)} className="vibe-auth-link">
                      Log in
                    </Link>
                  </p>
                </>
              ) : step === "sent" && outcome ? (
                <SentMoment
                  outcome={outcome}
                  reduced={reduced}
                  fixing={fixing}
                  fixEmail={fixEmail}
                  fixError={fixError}
                  sending={sending}
                  leaving={leavingNow}
                  fixInput={fixInput}
                  continueButton={continueButton}
                  onFixEmail={(value) => {
                    setFixEmail(value);
                    setFixError(null);
                  }}
                  onOpenFix={openFix}
                  onCloseFix={closeFix}
                  onFixSubmit={(e) => void onFixSubmit(e)}
                  onContinue={onContinue}
                />
              ) : step === "email" ? (
                <>
                  {header ?? (
                    <>
                      <h1 className="vibe-auth-headline">
                        Join Vibe<span className="vibe-auth-dot">.</span>
                      </h1>
                      <p className="vibe-auth-sub">
                        Start with your <strong>IU or Purdue email</strong>. We&apos;ll send it a code, and you can
                        type it at the end of setup.
                      </p>
                    </>
                  )}
                  <form onSubmit={onEmailSubmit} className="vibe-auth-form" noValidate>
                    {/* Sent before the page wakes up, a plain GET would drop `next`. */}
                    {sanitizeReturnTo(returnTo) ? <input type="hidden" name="next" value={sanitizeReturnTo(returnTo) ?? ""} /> : null}
                    <label className="vibe-auth-field">
                      <span className="vibe-auth-label-row">
                        <span className="vibe-auth-label">School email</span>
                        <span className="vibe-auth-label-hint">@iu.edu or @purdue.edu</span>
                      </span>
                      <span className="qs-input-wrap">
                        <input
                          ref={emailInput}
                          type="email"
                          name="school-email"
                          autoComplete="email"
                          inputMode="email"
                          autoCapitalize="none"
                          autoCorrect="off"
                          spellCheck={false}
                          enterKeyHint="next"
                          placeholder="you@iu.edu"
                          value={email}
                          onChange={(e) => {
                            setEmail(e.target.value);
                            setEmailError(null);
                          }}
                          aria-invalid={emailError ? true : undefined}
                          aria-describedby={emailError ? "quick-email-problem" : undefined}
                          className={`vibe-auth-input${settled ? " qs-settled" : ""}`}
                        />
                        <AnimatePresence>
                          {settled ? (
                            <motion.span
                              key="dot"
                              className="qs-dot"
                              aria-hidden
                              initial={dot.initial}
                              animate={dot.animate}
                              exit={dot.exit}
                              transition={dot.transition}
                            />
                          ) : null}
                        </AnimatePresence>
                      </span>
                    </label>
                    {emailError ? (
                      <p id="quick-email-problem" role="alert" className="vibe-auth-error" style={{ marginTop: -8 }}>
                        {emailError}
                      </p>
                    ) : null}
                    {needsCode && readableCode ? (
                      <p className="vibe-auth-tip qs-code-added">
                        {CODE_STEP_COPY.added}{" "}
                        <button type="button" className="vibe-auth-link" onClick={() => go("code", -1)}>
                          {CODE_STEP_COPY.change}
                        </button>
                      </p>
                    ) : null}
                    <button type="submit" className="vb-btn vb-btn--primary vb-btn--lg vb-btn--block vibe-auth-submit">
                      Continue
                      <Arrow direction="right" />
                    </button>
                  </form>
                  {header ? null : (
                    <p className="vibe-auth-tail">
                      Already have an account?{" "}
                      <Link href={withReturnTo("/auth/login", returnTo)} className="vibe-auth-link">
                        Log in
                      </Link>
                    </p>
                  )}
                  <p className="vibe-auth-tail" style={{ marginTop: 8 }}>
                    Already have an 8-digit code?{" "}
                    <Link href="/auth/confirm" className="vibe-auth-link">
                      Type it here
                    </Link>
                  </p>
                </>
              ) : (
                <>
                  <h1 className="vibe-auth-headline">
                    Make your account<span className="vibe-auth-dot">.</span>
                  </h1>
                  <p className="vibe-auth-sub">
                    Pick a username and password. You&apos;ll log in with your <strong>@username</strong>.
                  </p>
                  <form onSubmit={onAccountSubmit} className="vibe-auth-form">
                    <Rise reduced={reduced} index={0}>
                      <label className="vibe-auth-field">
                        <span className="vibe-auth-label-row">
                          <span className="vibe-auth-label">Username</span>
                          <span className="vibe-auth-label-hint">7–20 letters, numbers or _</span>
                        </span>
                        <input
                          ref={userInput}
                          type="text"
                          name="username"
                          autoComplete="username"
                          autoCapitalize="none"
                          autoCorrect="off"
                          spellCheck={false}
                          enterKeyHint="next"
                          placeholder="maya_rod"
                          required
                          value={username}
                          onChange={(e) => setUsername(e.target.value.replace(/^@/, "").toLowerCase())}
                          aria-invalid={error?.field === "username" ? true : undefined}
                          className="vibe-auth-input"
                        />
                      </label>
                    </Rise>
                    <Rise reduced={reduced} index={1}>
                      <label className="vibe-auth-field">
                        <span className="vibe-auth-label-row">
                          <span className="vibe-auth-label">Password</span>
                          <button
                            type="button"
                            className="vibe-auth-label-link vibe-auth-link--tap"
                            onClick={() => setShowPassword((s) => !s)}
                            style={{ background: "none", border: 0, cursor: "pointer" }}
                          >
                            {showPassword ? "Hide" : "Show"}
                          </button>
                        </span>
                        <input
                          type={showPassword ? "text" : "password"}
                          name="password"
                          autoComplete="new-password"
                          required
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          aria-invalid={error?.field === "password" ? true : undefined}
                          aria-describedby="quick-password-note"
                          className="vibe-auth-input"
                        />
                      </label>
                      <p id="quick-password-note" className="vibe-auth-consent-note">
                        {PASSWORD_HINT}. {PASSWORD_NOTE}
                      </p>
                    </Rise>
                    <Rise reduced={reduced} index={2}>
                      <label className={`vibe-auth-consent${agreed ? " vibe-auth-consent--checked" : ""}`}>
                        <input type="checkbox" required checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
                        <span>
                          I&apos;m <strong>{MIN_AGE} or older</strong> and I agree to the{" "}
                          <Link href="/legal/terms" target="_blank" rel="noopener noreferrer" className="vibe-auth-link">
                            Terms of Service
                          </Link>{" "}
                          and{" "}
                          <Link href="/legal/privacy" target="_blank" rel="noopener noreferrer" className="vibe-auth-link">
                            Privacy Policy
                          </Link>
                          .
                        </span>
                      </label>
                      <p className="vibe-auth-consent-note">
                        Good to know: people can see that you viewed their profile or post.
                      </p>
                    </Rise>
                    {error ? (
                      <p role="alert" className="vibe-auth-error">
                        {error.text}
                        {error.relink ? (
                          <>
                            {" "}
                            <button
                              type="button"
                              className="vibe-auth-link"
                              style={{ background: "none", border: 0, padding: 0, font: "inherit", cursor: "pointer" }}
                              onClick={() => window.location.reload()}
                            >
                              Open the link again
                            </button>
                          </>
                        ) : null}
                      </p>
                    ) : null}
                    <Rise reduced={reduced} index={3}>
                      <button
                        type="submit"
                        disabled={loading || !agreed} aria-busy={loading}
                        className={`vb-btn vb-btn--primary vb-btn--lg vb-btn--block vibe-auth-submit${!agreed ? " vibe-auth-submit--locked" : ""}`}
                      >
                        {loading ? "Making your account…" : "Continue"}
                        {loading ? null : <Arrow direction="right" />}
                      </button>
                    </Rise>
                  </form>
                </>
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}

/** A part of the account form rising in as the step arrives. */
function Rise({ reduced, index, children }: { reduced: boolean; index: number; children: React.ReactNode }) {
  const m = riseIn(reduced, index);
  return (
    <motion.div className="qs-rise" initial={m.initial} animate={m.animate} transition={m.transition}>
      {children}
    </motion.div>
  );
}

/** One step in the row: the coral pill slides to whichever is active. */
function StepItem({
  first = false,
  active,
  num,
  label,
  pillId,
  reduced,
}: {
  first?: boolean;
  active: boolean;
  num: string;
  label: string;
  pillId: string;
  reduced: boolean;
}) {
  return (
    <>
      {first ? null : <span className="vibe-auth-step-divider" />}
      <div className={`vibe-auth-step${active ? " vibe-auth-step--active" : ""}`}>
        {active ? (
          <motion.span
            layoutId={pillId}
            className="qs-step-pill"
            style={{ borderRadius: 10, boxShadow: "inset 0 0 0 1px rgba(255, 92, 53, 0.18)" }}
            transition={pillMotion(reduced)}
          />
        ) : null}
        <span className="vibe-auth-step-num">{num}</span>
        <span className="vibe-auth-step-label">{label}</span>
      </div>
    </>
  );
}
