"use client";

import { useEffect, useRef, useState, type JSX } from "react";

import { JunkHelp } from "@/components/auth/JunkHelp";
import { TurnstileBox, type TurnstileBoxHandle } from "@/components/auth/TurnstileBox";
import {
  captchaErrorMessage,
  captchaOptions,
  humanCheckWaitLabel,
  initialHumanCheck,
  isCaptchaError,
  type HumanCheck,
} from "@/lib/auth/captcha";
import {
  getAuthEmailCallbackUrl,
  getBrowserSiteOrigin,
} from "@/lib/auth/email-confirm-redirect";
import {
  BAD_EMAIL,
  isBadEmailError,
  isNotSentError,
  parseRetryAfterSeconds,
  RESEND_NOT_SENT,
} from "@/lib/auth/email-link-errors";
import { rememberPendingSignup } from "@/lib/auth/pending-signup";
import { isSchoolEmail } from "@/lib/auth/school-email-domains";
import { noteResend } from "@/lib/auth/waiting-code";
import { getSupabaseBrowserClient } from "@/lib/supabase/browser";

const DEFAULT_COOLDOWN_SEC = 60;
const SEND_FAILED = "Couldn't send right now. Try again in a minute.";

/**
 * "Send a new email" for an account that still needs confirming.
 *
 * GoTrue's /resend answers 200 for unknown and already-confirmed addresses
 * alike, so the copy never claims an email went out. Where there may be no
 * account (no `fixedEmail`), it also says what to do if nothing comes: a
 * sign-up whose email failed leaves no account, and only signing up again
 * works. The Supabase client is only created on tap: the confirm page must
 * make no auth call on load.
 *
 * Renders no <form> (it sits inside the login form); Enter in the email
 * field sends without submitting the outer form, and `form=""` detaches the
 * field from any outer form so a half-typed address here can't block its
 * submit.
 *
 * With `hideEmailField` the parent owns the address (one field shared with
 * the code box above): no field or "Sending to" line here, and a send uses
 * `initialEmail` as it is at the tap.
 *
 * With `fixedEmail` (the screen right after sign-up, and Log in's code box)
 * the address is shown with no "Change", because the code box above checks
 * that address and no other. Changing it never moved the account, and
 * Supabase answers success but sends nothing when the new address has no
 * account waiting, so it could only promise an email that isn't coming.
 *
 * `onSent` runs after a send that worked, never after one that failed or met
 * a limit, so a page can stop pointing at an older email.
 *
 * "Check Junk first" (JunkHelp) leads, so looking comes before sending
 * again. `junkHelp={false}` is for a screen that already shows it higher up.
 * With `hideEmailField`, `junkEmail` is the settled address it's for: the
 * parent's own field may still be being typed.
 *
 * /resend is one of the doors Supabase's captcha switch guards, so this has
 * its own "are you a person" box (TurnstileBox), above the button. With no
 * site key there is no box and a send is the request it always was.
 */
export function ResendConfirmation({
  initialEmail,
  autoStartCooldownSec,
  hideEmailField,
  fixedEmail,
  junkHelp = true,
  junkEmail,
  onSent,
}: {
  initialEmail?: string | null;
  autoStartCooldownSec?: number;
  hideEmailField?: boolean;
  fixedEmail?: boolean;
  junkHelp?: boolean;
  junkEmail?: string | null;
  onSent?: (address: string) => void;
}): JSX.Element {
  const seedEmail = initialEmail?.trim() ?? "";
  const [email, setEmail] = useState(seedEmail);
  const [editing, setEditing] = useState(!seedEmail);
  const [touched, setTouched] = useState(false);
  const [seenSeed, setSeenSeed] = useState(seedEmail);
  const [sending, setSending] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [rateLimited, setRateLimited] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(() =>
    Math.max(0, Math.ceil(autoStartCooldownSec ?? 0)),
  );
  const cooldownEndsAt = useRef<number | null>(null);
  const cooling = secondsLeft > 0;
  const [human, setHuman] = useState<HumanCheck>(initialHumanCheck);
  const humanBox = useRef<TurnstileBoxHandle>(null);
  const humanWait = humanCheckWaitLabel(human);

  // A parent that learns the address after mount (typed on login, read from
  // storage) updates the field, unless the student already edited it.
  if (seedEmail !== seenSeed) {
    setSeenSeed(seedEmail);
    if (!touched) {
      setEmail(seedEmail);
      setEditing(!seedEmail);
    }
  }

  // Anchor an auto-started cooldown to a deadline once mounted. Declared
  // before the ticking effect so the deadline exists when it first runs.
  useEffect(() => {
    if (cooldownEndsAt.current === null && (autoStartCooldownSec ?? 0) > 0) {
      cooldownEndsAt.current =
        Date.now() + Math.ceil(autoStartCooldownSec ?? 0) * 1000;
    }
  }, [autoStartCooldownSec]);

  // Tick from the deadline, not by counting, so a tab that iOS paused while
  // the student was in their mail app shows the right number on return.
  useEffect(() => {
    if (!cooling) return;
    const tick = () => {
      const endsAt = cooldownEndsAt.current;
      const left =
        endsAt === null
          ? 0
          : Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
      if (left === 0) cooldownEndsAt.current = null;
      setSecondsLeft(left);
    };
    const id = window.setInterval(tick, 500);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [cooling]);

  function startCooldown(sec: number) {
    cooldownEndsAt.current = Date.now() + sec * 1000;
    setSecondsLeft(sec);
  }

  async function onSend() {
    // The button is disabled while the box is still checking; this is for
    // Enter in the email field.
    if (sending || cooling || humanWait !== null) return;
    const target = (hideEmailField ? seedEmail : email).trim();
    setError(null);
    setSentTo(null);
    setRateLimited(false);
    if (!target.includes("@")) {
      if (!hideEmailField) setEditing(true);
      setError("Enter the email you signed up with.");
      return;
    }
    setSending(true);
    try {
      const supabase = getSupabaseBrowserClient();
      const { error: sendErr } = await supabase.auth.resend({
        type: "signup",
        email: target,
        options: {
          emailRedirectTo: getAuthEmailCallbackUrl(getBrowserSiteOrigin()),
          // { captchaToken } when the box has one, else nothing.
          ...captchaOptions(human),
        },
      });
      if (sendErr) {
        const retryAfter =
          sendErr.code === "over_email_send_rate_limit"
            ? parseRetryAfterSeconds(sendErr.message)
            : null;
        if (retryAfter !== null) {
          // The per-address cooldown ("…after 57 seconds"). GoTrue truncates,
          // so it can say 0 in the last sub-second: clamp to 1 so the
          // countdown and its message actually show.
          startCooldown(Math.max(1, retryAfter));
          setRateLimited(true);
        } else {
          // Anything else, including the project-wide email cap, which uses
          // the same code but says "Email rate limit exceeded" with no
          // seconds: it won't clear in 60s, so don't claim "we just sent one".
          // A refused "are you a person" check gets its own sentence, and so
          // does an address that isn't one.
          if (isCaptchaError(sendErr)) setError(captchaErrorMessage(human));
          else if (isBadEmailError(sendErr.code, sendErr.message)) {
            if (!hideEmailField && !fixedEmail) setEditing(true);
            setError(BAD_EMAIL);
          } else setError(isNotSentError(sendErr.code) ? RESEND_NOT_SENT : SEND_FAILED);
          if (sendErr.code === "over_email_send_rate_limit") {
            startCooldown(DEFAULT_COOLDOWN_SEC);
          }
        }
        return;
      }
      rememberPendingSignup(target);
      noteResend(target);
      setEmail(target);
      setEditing(false);
      setSentTo(target);
      startCooldown(DEFAULT_COOLDOWN_SEC);
      onSent?.(target);
    } catch {
      setError(SEND_FAILED);
    } finally {
      setSending(false);
      // A token works once: a new check after every send, good or bad.
      humanBox.current?.reset();
    }
  }

  return (
    <div className="vibe-auth-form vibe-auth-embed">
      {junkHelp ? <JunkHelp email={hideEmailField ? junkEmail : seedEmail} /> : null}
      {hideEmailField ? null : editing ? (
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
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              void onSend();
            }}
            className="vibe-auth-input"
          />
        </label>
      ) : (
        <p className="vibe-auth-tip">
          Sending to <strong>{email}</strong>
          {fixedEmail ? null : (
            <>
              {" "}
              <button
                type="button"
                className="vibe-auth-disclosure"
                onClick={() => {
                  setTouched(true);
                  setEditing(true);
                }}
              >
                Change
              </button>
            </>
          )}
        </p>
      )}

      {/* Roles on the messages themselves: an always-present live wrapper
          would be an empty flex item adding a stray gap. */}
      {sentTo ? (
        <div role="status" className="vibe-auth-banner vibe-auth-banner--info">
          If {sentTo} has an account that still needs confirming, a new email
          is on its way. Only the newest email works.
          {fixedEmail
            ? null
            : " Nothing after a while, even in Junk? There may be no account yet, so sign up again."}
        </div>
      ) : null}
      {rateLimited && cooling ? (
        <div role="status" className="vibe-auth-banner vibe-auth-banner--info">
          No new email was sent. We sent one a moment ago, so use that. You can
          ask again in {secondsLeft}s.
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="vibe-auth-error">
          {error}
        </p>
      ) : null}

      {/* Supabase makes a new sign-up code on every send and the old one
          stops working. The last email can still arrive after the cooldown,
          so say to look in Junk first, and why, before the tap and not only
          after it. Sign-up codes only: the school step's codes don't cancel
          each other, and it doesn't use this. */}
      {isSchoolEmail(hideEmailField ? seedEmail : email) ? (
        <p className="vibe-auth-tip">
          Still waiting? Check Junk first, and give the last email time. A new
          code cancels the old one.
        </p>
      ) : null}

      {/* Renders nothing until NEXT_PUBLIC_TURNSTILE_SITE_KEY is set. */}
      <TurnstileBox ref={humanBox} action="resend" onChange={setHuman} />

      {/* While the box is still checking, the button waits and says so. */}
      <button
        type="button"
        className="vb-btn vb-btn--secondary vb-btn--lg vb-btn--block vibe-auth-secondary"
        disabled={sending || cooling || humanWait !== null} aria-busy={sending}
        onClick={() => void onSend()}
      >
        {sending
          ? "Sending…"
          : cooling
            ? `Send again in ${secondsLeft}s`
            : (humanWait ?? "Send a new email")}
      </button>
    </div>
  );
}
