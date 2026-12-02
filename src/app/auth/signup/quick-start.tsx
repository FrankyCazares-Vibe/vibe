"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { Arrow } from "@/components/brand/Arrow";
import { KineticWordmark } from "@/components/brand/KineticWordmark";
import { newSchoolEmailRejection } from "@/lib/auth/new-school-email";
import { PASSWORD_HINT } from "@/lib/auth/password-rules";
import { signInWithUsername } from "@/lib/auth/username-login-client";
import { MIN_AGE } from "@/lib/legal/terms";
import { getSupabaseBrowserClient } from "@/lib/supabase/browser";

const TRY_AGAIN = "Something went wrong. Try again in a minute.";

/** A whole IU or Purdue address, the moment it's typed (or filled in). */
function looksDone(value: string): boolean {
  const v = value.trim().toLowerCase();
  return (v.endsWith("@iu.edu") || v.endsWith("@purdue.edu")) && newSchoolEmailRejection(v) === null;
}

/**
 * Join first, verify later (Franky, Dec 1, 2026): the school email, then
 * straight to a username and password, then onboarding. No code now; the
 * school email check comes later, from Settings. The address stays in this
 * page's memory only, and goes to the server once, with the account.
 */
export function QuickStart() {
  const [step, setStep] = useState<"email" | "account">("email");
  const [email, setEmail] = useState("");
  const [emailError, setEmailError] = useState<string | null>(null);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState<{ text: string; field?: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const busy = useRef(false);
  // A try whose answer never came back may have made the account.
  const mayExist = useRef(false);
  const userInput = useRef<HTMLInputElement>(null);
  const emailInput = useRef<HTMLInputElement>(null);
  const advanced = useRef("");

  // Typed or filled in, a whole school address moves on by itself.
  useEffect(() => {
    if (step !== "email" || !looksDone(email) || advanced.current === email.trim().toLowerCase()) return;
    const id = window.setTimeout(() => {
      advanced.current = email.trim().toLowerCase();
      setEmailError(null);
      setStep("account");
    }, 450);
    return () => window.clearTimeout(id);
  }, [email, step]);

  useEffect(() => {
    if (step === "account") userInput.current?.focus();
    else emailInput.current?.focus();
  }, [step]);

  function onEmailSubmit(e: React.FormEvent) {
    e.preventDefault();
    const problem = newSchoolEmailRejection(email.trim());
    if (problem) {
      setEmailError(problem.error);
      return;
    }
    advanced.current = email.trim().toLowerCase();
    setStep("account");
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
    let leaving = false;
    try {
      let res: Response;
      try {
        res = await fetch("/api/auth/start", {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ email: email.trim(), username, password, agreed }),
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
          leaving = true;
          window.location.assign("/onboarding");
          return;
        }
        setError({ text: `Your account is ready. Log in with @${username.replace(/^@/, "")} and your password.` });
        return;
      }
      // The last try's answer was lost and it made this account: go in with it.
      if (body?.code === "username_taken" && mayExist.current && (await goIn(null))) {
        leaving = true;
        window.location.assign("/onboarding");
        return;
      }
      if (body?.field === "email") {
        setEmailError(body.error ?? TRY_AGAIN);
        setStep("email");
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
      if (!leaving) {
        busy.current = false;
        setLoading(false);
      }
    }
  }

  return (
    <div className="vibe-auth-page">
      {step === "email" ? (
        <Link href="/" className="vibe-auth-back">
          <Arrow direction="left" /> back
        </Link>
      ) : (
        <button type="button" className="vibe-auth-back" onClick={() => setStep("email")}>
          <Arrow direction="left" /> back
        </button>
      )}

      <div className="vibe-auth-card">
        <div className="vibe-auth-brand vibe-auth-brand--kinetic">
          <KineticWordmark dotClassName="vibe-auth-dot" />
        </div>

        <div className="vibe-auth-steps" aria-hidden>
          <div className={`vibe-auth-step${step === "email" ? " vibe-auth-step--active" : ""}`}>
            <span className="vibe-auth-step-num">1</span>
            <span className="vibe-auth-step-label">Email</span>
          </div>
          <span className="vibe-auth-step-divider" />
          <div className={`vibe-auth-step${step === "account" ? " vibe-auth-step--active" : ""}`}>
            <span className="vibe-auth-step-num">2</span>
            <span className="vibe-auth-step-label">Account</span>
          </div>
          <span className="vibe-auth-step-divider" />
          <div className="vibe-auth-step">
            <span className="vibe-auth-step-num">3</span>
            <span className="vibe-auth-step-label">Profile</span>
          </div>
        </div>

        {step === "email" ? (
          <>
            <h1 className="vibe-auth-headline">
              Join Vibe<span className="vibe-auth-dot">.</span>
            </h1>
            <p className="vibe-auth-sub">
              Start with your <strong>IU or Purdue email</strong>. No code to wait for. You can confirm it
              later in Settings.
            </p>
            <form onSubmit={onEmailSubmit} className="vibe-auth-form" noValidate>
              <label className="vibe-auth-field">
                <span className="vibe-auth-label-row">
                  <span className="vibe-auth-label">School email</span>
                  <span className="vibe-auth-label-hint">@iu.edu or @purdue.edu</span>
                </span>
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
                  className="vibe-auth-input"
                />
              </label>
              {emailError ? (
                <p id="quick-email-problem" role="alert" className="vibe-auth-error" style={{ marginTop: -8 }}>
                  {emailError}
                </p>
              ) : null}
              <button type="submit" className="vibe-auth-submit">
                Continue
                <Arrow direction="right" style={{ marginLeft: 8 }} />
              </button>
            </form>
            <p className="vibe-auth-tail">
              Already have an account?{" "}
              <Link href="/auth/login" className="vibe-auth-link">
                Log in
              </Link>
            </p>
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
                  className="vibe-auth-input"
                />
              </label>
              <p className="vibe-auth-consent-note" style={{ marginTop: -6 }}>
                {PASSWORD_HINT}. Save it: until you confirm an email, we can&apos;t send you a reset.
              </p>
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
              {error ? (
                <p role="alert" className="vibe-auth-error">
                  {error.text}
                </p>
              ) : null}
              <button
                type="submit"
                disabled={loading || !agreed}
                className={`vibe-auth-submit${!agreed ? " vibe-auth-submit--locked" : ""}`}
              >
                {loading ? "Making your account…" : "Continue"}
                {loading ? null : <Arrow direction="right" style={{ marginLeft: 8 }} />}
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
