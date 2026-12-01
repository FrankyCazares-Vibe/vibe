"use client";

import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { useEffect, useRef, useState, type JSX } from "react";

import { POST_EMAIL_CONFIRM_PATH } from "@/lib/auth/email-confirm-redirect";
import {
  EMAIL_LINK_COPY,
  classifyEmailLinkProblem,
  isSameEmail,
  type EmailLinkProblem,
} from "@/lib/auth/email-link-errors";
import { isSafeRelativePath } from "@/lib/auth/login-next";
import { clearPendingSignup } from "@/lib/auth/pending-signup";
import { useWaitingRaw } from "@/lib/auth/use-waiting-code";
import { parseWaiting, saveWaiting, type WaitingScreen } from "@/lib/auth/waiting-code";
import { getSupabaseBrowserClient } from "@/lib/supabase/browser";

const CODE_LENGTH = 8;
// Supabase makes a new code on every resend and the old one stops working. A
// late first email after a resend carries a dead code, and sending yet another
// would cancel the one still on its way. So this says to wait for the newest
// before it points at the resend.
const CODE_DIDNT_WORK =
  "That code didn't work. It may be mistyped, already used, or older than an hour. If you asked for a new code, only the newest email's code works. Give that one time to arrive before you send a new email below.";
const ENTER_EMAIL = "Enter the email you signed up with.";
const SOMETHING_WRONG = "Something went wrong. Try again in a minute.";

/**
 * Only a spent or wrong code says "mistyped / already used": a GoTrue 500 or
 * a malformed address is not the student's code, and saying so sends them
 * back to their inbox for nothing.
 */
function codeErrorMessage(
  problem: EmailLinkProblem,
  errorCode: string | undefined,
): string {
  if (problem === "link_used_or_expired") return CODE_DIDNT_WORK;
  if (problem === "too_many_tries" || problem === "offline") {
    return EMAIL_LINK_COPY[problem].body;
  }
  if (errorCode === "email_address_invalid") return ENTER_EMAIL;
  return SOMETHING_WRONG;
}

/**
 * Where the page goes once the code has signed this browser in. The parent's
 * `onConfirmed` runs first and may answer a page of its own (the choose
 * screen, when its password did not save). Only a same-origin path replaces
 * POST_EMAIL_CONFIRM_PATH; nothing, anything else, or a throw keeps it, so a
 * parent's failure never stands in the way of a confirmed account.
 */
async function destinationAfterConfirm(
  onConfirmed: (() => Promise<string | void>) | undefined,
): Promise<string> {
  if (!onConfirmed) return POST_EMAIL_CONFIRM_PATH;
  try {
    const answer = await onConfirmed();
    return typeof answer === "string" && isSafeRelativePath(answer)
      ? answer
      : POST_EMAIL_CONFIRM_PATH;
  } catch {
    return POST_EMAIL_CONFIRM_PATH;
  }
}

/**
 * Confirm the account by typing the 8-digit code from the "Confirm your Vibe
 * account" email, for students who can't tap the link or opened it on
 * another device. verifyOtp({ email, token, type: "email" }) signs in
 * whichever browser this is; no PKCE verifier is involved.
 *
 * With `askEmail` false and an `initialEmail`, the address comes from the
 * parent (signup's pending view, login's email field) at submit time.
 * With `hideEmailField`, it always does, even while empty: the parent shows
 * one address field for this form and the resend under it. Otherwise the
 * field shows, prefilled when an address is known.
 *
 * With `screen`, what is typed here is kept for this tab (waiting-code.ts),
 * so a phone that reloads the page while the student is in their inbox
 * brings it back. Digits come back only beside the address they were typed
 * for.
 *
 * Renders no <form> (it can sit inside the login form); Enter confirms
 * without submitting the outer form, and `form=""` detaches the inputs from
 * any outer form so a half-typed address here can't block its submit.
 */
export function ConfirmCodeForm({
  initialEmail,
  askEmail,
  hideEmailField,
  screen,
  onConfirmed,
}: {
  initialEmail?: string | null;
  askEmail?: boolean;
  hideEmailField?: boolean;
  screen?: WaitingScreen;
  /**
   * Runs once the code has signed this browser in, before the page moves on.
   * The sign-up page and the login code box use it to put back the password
   * typed on that page: the first confirmation removed the stored one
   * (pre-registration fix, Oct 2026). It may answer a same-origin path to go
   * to instead of the usual next step. Its failure never stops the page.
   * It does NOT run when another tab of this browser confirmed first: that
   * tab may have saved a newer password, and this one must not write over it.
   */
  onConfirmed?: () => Promise<string | void>;
}): JSX.Element {
  const seedEmail = initialEmail?.trim() ?? "";
  const askForEmail =
    hideEmailField !== true && (askEmail === true || !seedEmail);
  const [email, setEmail] = useState(seedEmail);
  const [touched, setTouched] = useState(false);
  const [seenSeed, setSeenSeed] = useState(seedEmail);
  const [code, setCode] = useState("");
  const [codeTouched, setCodeTouched] = useState(false);
  const [emailRestored, setEmailRestored] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  // Follow a prefill that arrives after mount unless the student typed.
  if (seedEmail !== seenSeed) {
    setSeenSeed(seedEmail);
    if (!touched) setEmail(seedEmail);
  }

  // Back after a reload: the address they had typed here, if this form asks
  // for it, then the digits typed for that address.
  const saved = parseWaiting(useWaitingRaw(screen));
  if (!emailRestored && saved !== null) {
    setEmailRestored(true);
    if (askForEmail && !touched && saved.email) {
      setTouched(true);
      setEmail(saved.email);
    }
  }
  const target = (askForEmail ? email : seedEmail).trim();
  if (!codeTouched && code === "" && saved?.code && isSameEmail(saved.email, target)) {
    setCode(saved.code);
  }
  useEffect(() => {
    if (!screen || (!codeTouched && !touched)) return;
    saveWaiting(screen, { email: target, code });
  }, [screen, target, code, codeTouched, touched]);

  // The button stays disabled while the page navigates away. If iOS Safari
  // or an in-app browser restores this page from the back/forward cache
  // (Back from the IU email step), re-arm it instead of leaving it dead.
  useEffect(() => {
    const onPageShow = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      inFlight.current = false;
      setBusy(false);
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  async function onConfirm() {
    if (inFlight.current) return;
    setError(null);
    if (!target.includes("@")) {
      setError(ENTER_EMAIL);
      return;
    }
    if (code.length !== CODE_LENGTH) {
      setError("Enter the 8-digit code from the email.");
      return;
    }
    inFlight.current = true;
    setBusy(true);
    let leaving = false;
    try {
      const supabase = getSupabaseBrowserClient();
      // verifyOtp doesn't wait for the client's start-up (same guard as
      // /auth/confirm). Let it finish loading any stored session first, so a
      // stale one that fails to refresh can't remove the new session.
      await supabase.auth.initialize();
      const { data, error: verifyErr } = await supabase.auth.verifyOtp({
        email: target,
        token: code,
        type: "email",
      });
      if (verifyErr) {
        const networkError = isAuthRetryableFetchError(verifyErr);
        // Confirmed by the link in another tab of this browser: the code is
        // spent, but this browser is signed in as that same, now-confirmed
        // account, so just carry on. Any other session (a roommate's laptop,
        // a second account) must not turn a wrong code into a success.
        // `onConfirmed` does NOT run here: the other tab may have saved a
        // password since (the sign-up page, the choose screen), and putting
        // this page's older one back would silently replace it. If that tab
        // confirmed somewhere that set none (/auth/confirm), the next step
        // still gets there: /auth/terms sends an account with no password
        // to the choose screen.
        if (!networkError) {
          const { data: current } = await supabase.auth.getSession();
          const signedIn = current.session?.user;
          if (
            signedIn?.email_confirmed_at &&
            signedIn.email?.toLowerCase() === target.toLowerCase()
          ) {
            leaving = true;
            clearPendingSignup();
            window.location.assign(POST_EMAIL_CONFIRM_PATH);
            return;
          }
        }
        const problem = classifyEmailLinkProblem({
          hasCode: false,
          hasToken: true,
          hasSession: false,
          errorCode: verifyErr.code,
          errorDescription: verifyErr.message,
          status: verifyErr.status,
          networkError,
        });
        setError(codeErrorMessage(problem, verifyErr.code));
        return;
      }
      leaving = true;
      clearPendingSignup();
      if (!data.session) {
        // Confirmed, but no session came back: let them sign in.
        window.location.assign(
          EMAIL_LINK_COPY.confirmed_sign_in.primaryHref ?? "/auth/login",
        );
        return;
      }
      // Full navigation so the proxy sees the new auth cookies.
      window.location.assign(await destinationAfterConfirm(onConfirmed));
    } catch {
      setError(EMAIL_LINK_COPY.offline.body);
    } finally {
      // Stay disabled while the page navigates away.
      if (!leaving) {
        inFlight.current = false;
        setBusy(false);
      }
    }
  }

  function onEnter(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    void onConfirm();
  }

  return (
    <div className="vibe-auth-form">
      {askForEmail ? (
        <label className="vibe-auth-field">
          <span className="vibe-auth-label-row">
            <span className="vibe-auth-label">Email</span>
            <span className="vibe-auth-label-hint">
              the one you signed up with
            </span>
          </span>
          <input
            form=""
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="you@iu.edu"
            value={email}
            onChange={(e) => {
              setTouched(true);
              setEmail(e.target.value);
            }}
            onKeyDown={onEnter}
            className="vibe-auth-input"
          />
        </label>
      ) : null}

      <label className="vibe-auth-field">
        <span className="vibe-auth-label-row">
          <span className="vibe-auth-label">8-digit code</span>
        </span>
        {/* No maxLength: it silently truncates a paste like "1234 5678".
            Non-digits are stripped and the value capped here instead. */}
        <input
          form=""
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]*"
          spellCheck={false}
          value={code}
          onChange={(e) => {
            setCodeTouched(true);
            setCode(e.target.value.replace(/\D/g, "").slice(0, CODE_LENGTH));
          }}
          onKeyDown={onEnter}
          className="vibe-auth-input vibe-auth-code-input"
        />
      </label>

      {error ? (
        <p role="alert" className="vibe-auth-error">
          {error}
        </p>
      ) : null}

      <button
        type="button"
        className="vibe-auth-submit"
        disabled={busy}
        onClick={() => void onConfirm()}
      >
        {busy ? "Confirming…" : "Confirm with code"}
      </button>
    </div>
  );
}
