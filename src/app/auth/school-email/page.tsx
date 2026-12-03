"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";

import { SuspendedActions, useOwnHandle } from "@/app/account/suspended/suspended-actions";
import { JunkHelp } from "@/components/auth/JunkHelp";
import { readAccountLabel } from "@/lib/auth/account-label";
import { isSafeRelativePath } from "@/lib/auth/login-next";
import { SCHOOL_CODE_LIFE_WORDS, SCHOOL_CODE_WINDOW_SEC, offersCodeBox } from "@/lib/auth/school-code-life";
import { isSchoolEmail, SCHOOL_DOMAINS_HEADLINE_LABEL } from "@/lib/auth/school-email-domains";
import { shownSignInEmail } from "@/lib/auth/signin-id";
import { useAppShell } from "@/lib/native/use-app-shell";
import { isIosPlatform } from "@/lib/pwa/display-mode";
import { useIsStandalone, usePlatform } from "@/lib/pwa/use-standalone";
import { getSupabaseBrowserClient } from "@/lib/supabase/browser";
import { Arrow } from "@/components/brand/Arrow";

/**
 * "@iu.edu or @purdue.edu", from the code map. Never the env-aware label:
 * this is a client bundle, so an env read would render one thing on the
 * server and another after hydration.
 */
const SCHOOL_DOMAINS_LABEL = SCHOOL_DOMAINS_HEADLINE_LABEL;

const CODE_LENGTH = 8;
const RESEND_COOLDOWN_SEC = 60;
// The onboarding server page forwards anyone already onboarded onward. Left
// as a full page load (absolute URL) so that server page renders fresh.
const ONBOARDING_PATH = "/onboarding";
const OFFLINE = "We couldn't reach Vibe. Check your connection and try again.";
const SIGNED_OUT =
  `You were signed out. Sign in, then type the same code again. It works for at least ${SCHOOL_CODE_LIFE_WORDS} after we sent it.`;
const SIGNED_OUT_SEND = "You were signed out. Sign in to send your school email.";
// The one 5xx body from /request written for students (a failed send). Any
// other 5xx text can name server config, so it shows OFFLINE instead. Newer
// servers also send `code: "send_failed"` and `attemptedTo`; this exact text
// stays the fallback match for a server that predates them.
const SEND_FAILED = "We couldn't send the email right now. Try again in a minute.";

/**
 * The address the last email went to, per tab, so the code box is still here
 * after "You were signed out. Sign in" sends the student through login and
 * back, or after a phone reloads the page while they look in Junk. Keeps the
 * digits typed so far too, and whether the box was opened with a code they
 * already had (`haveCode`: nothing was sent). Never in a URL. Bound to the
 * account that asked (a code only works for that user id) and to the code's
 * window (school-code-life.ts).
 */
const SENT_KEY = "vibe.schoolEmailSent.v1";
const SENT_TTL_MS = SCHOOL_CODE_WINDOW_SEC * 1000;

type SentRecord = {
  sentTo: string;
  userId: string;
  at: number;
  code: string;
  haveCode: boolean;
};

function rememberSent(record: SentRecord): void {
  try {
    window.sessionStorage.setItem(SENT_KEY, JSON.stringify(record));
  } catch {
    // Private mode / blocked storage: the panel just won't survive a sign-in.
  }
}

function readSent(userId: string): SentRecord | null {
  try {
    const raw = window.sessionStorage.getItem(SENT_KEY);
    if (!raw) return null;
    const r = JSON.parse(raw) as Partial<SentRecord> | null;
    if (
      !r ||
      typeof r.sentTo !== "string" ||
      r.userId !== userId ||
      typeof r.at !== "number" ||
      Date.now() - r.at > SENT_TTL_MS
    ) {
      return null;
    }
    return {
      sentTo: r.sentTo,
      userId: r.userId,
      at: r.at,
      code: typeof r.code === "string" && /^\d{0,8}$/.test(r.code) ? r.code : "",
      haveCode: r.haveCode === true,
    };
  } catch {
    return null;
  }
}

/** Keeps the digits typed so far with the record for this account and address. */
function rememberTyped(userId: string | null, sentTo: string | null, code: string): void {
  if (!userId || !sentTo) return;
  const record = readSent(userId);
  if (record && record.sentTo === sentTo) rememberSent({ ...record, code });
}

function forgetSent(): void {
  try {
    window.sessionStorage.removeItem(SENT_KEY);
  } catch {
    // Nothing to clean up if storage is unavailable.
  }
}

/**
 * res.json() that never throws: a Vercel HTML 500/504 page (or an empty
 * body) comes back as null so the caller can say "couldn't reach Vibe".
 */
async function readJson<T extends object>(res: Response): Promise<T | null> {
  try {
    const v: unknown = await res.json();
    return typeof v === "object" && v !== null ? (v as T) : null;
  } catch {
    return null;
  }
}

/**
 * The provider refused a send. Prominent and names the address, so a typo in
 * the name before "@" is visible at a glance. On the code panel it replaces
 * the green "We sent" banner, which it would contradict.
 */
function SendFailureLine({ failure }: { failure: { to: string; resend: boolean } }) {
  return (
    <div
      role="alert"
      className="vibe-auth-error"
      style={{ fontSize: 14, lineHeight: 1.5, padding: "12px 14px", overflowWrap: "anywhere" }}
    >
      <strong>
        {failure.resend ? (
          <>We couldn&apos;t send another email to {failure.to}.</>
        ) : (
          <>We couldn&apos;t send to {failure.to}.</>
        )}
      </strong>{" "}
      {failure.resend
        ? `The code in the last one works for at least ${SCHOOL_CODE_LIFE_WORDS} after it was sent. Try sending again in a minute.`
        : "Check the address for typos. If it's right, try again in a minute."}
    </div>
  );
}

/**
 * True when the previous history entry is a Vibe page, so "← back" can step
 * back to it instead of leaving the app.
 */
function hasInAppHistory(): boolean {
  // The Navigation API only lists same-origin entries, so this is exact.
  const nav = (window as Window & { navigation?: { canGoBack?: boolean } }).navigation;
  if (typeof nav?.canGoBack === "boolean") return nav.canGoBack;
  // Elsewhere: something to go back to, and a referrer that's ours.
  if (window.history.length <= 1 || !document.referrer) return false;
  try {
    return new URL(document.referrer).origin === window.location.origin;
  } catch {
    return false;
  }
}

function SchoolEmailInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [schoolEmail, setSchoolEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  // A send the provider refused, named with the address it went to. `resend`
  // is true when it was "Send again" from the code panel.
  const [sendFailure, setSendFailure] = useState<{ to: string; resend: boolean } | null>(
    null,
  );
  const [loading, setLoading] = useState(false);
  const [authChecked, setAuthChecked] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  // The signed-in account's sign-in email, when it's a real one (never a
  // sign-in ID), and how the page names the account: that email, or its
  // @username (readAccountLabel).
  const [accountEmail, setAccountEmail] = useState<string | null>(null);
  const [accountName, setAccountName] = useState<string | null>(null);
  // Set once an email went out: the form gives way to the code panel.
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [codeBusy, setCodeBusy] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [signedOut, setSignedOut] = useState(false);
  // A send limit on the form: this try sent nothing. The note says so and
  // when to try again.
  const [limited, setLimited] = useState<string | null>(null);
  // The address of a send that failed, whatever failed (offersCodeBox): the
  // form then offers the code box, only to someone who already has a code.
  const [codeFor, setCodeFor] = useState<string | null>(null);
  // The code panel was opened with a code they already have, not by a send:
  // it must not say "We sent".
  const [haveCode, setHaveCode] = useState(false);
  const codeBox = useRef<HTMLInputElement>(null);
  // That button is gone once the panel opens, so the cursor goes to the box
  // it opened rather than nowhere.
  useEffect(() => {
    if (haveCode) codeBox.current?.focus();
  }, [haveCode]);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const cooldownEndsAt = useRef<number | null>(null);
  const codeInFlight = useRef(false);
  const cooling = secondsLeft > 0;
  const justVerifiedAccount = searchParams.get("account_verified") === "1";
  // The page the gate was sent from (`?next=`, campus-access.ts), carried
  // through sign-in, the Terms bounce and onboarding, so passing this screen
  // lands on the chat or post that was tapped (feature report 3, #8).
  const nextRaw = searchParams.get("next");
  const next = isSafeRelativePath(nextRaw) ? nextRaw : null;
  const withNext = (path: string) => (next ? `${path}${path.includes("?") ? "&" : "?"}next=${encodeURIComponent(next)}` : path);
  const loginHref = `/auth/login?next=${encodeURIComponent(withNext("/auth/school-email"))}`;
  const onboardingPath = withNext(ONBOARDING_PATH);
  // School email first: an account whose SIGN-IN email is a school address
  // lands here only when that address did not verify it. The one case with
  // nothing to type is "taken" (the address is another account's verified
  // school email): then this screen says so instead of asking for a second
  // school email it would refuse (feature report 3, #1).
  const [signInTaken, setSignInTaken] = useState(false);
  useEffect(() => {
    if (!accountEmail || !isSchoolEmail(accountEmail)) return;
    let live = true;
    fetch("/api/me/onboarding-state", { credentials: "same-origin", cache: "no-store" })
      .then((r) => r.json())
      .then((j: { ok?: boolean; school_signin?: string }) => {
        if (live && j?.ok && j.school_signin === "taken") setSignInTaken(true);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [accountEmail]);
  // In the installed app the code is the way in: it verifies whoever is
  // signed in HERE. On an iPhone the email's link opens Safari, which keeps
  // its own sign-in (it may ask the student to sign in again), and this page
  // doesn't notice when it's done there (plan R16). The store apps are the
  // same on both platforms until their own links are verified (plan S3D):
  // the link opens Safari or Chrome, never the app (critic-s2s3.md item 9).
  const standalone = useIsStandalone();
  const platform = usePlatform();
  const inApp = useAppShell() !== null;
  const codeFirst = standalone || inApp;
  const linksOpenBrowser = (standalone && isIosPlatform(platform)) || inApp;
  // For the delete box under the card: somebody who can't or won't verify
  // otherwise has no way off this screen but the back link, and every campus
  // page sends an unverified account straight back here
  // (src/lib/auth/campus-access.ts). Read once the account is known.
  const ownHandle = useOwnHandle(userId !== null, userId ?? undefined);

  // Strip the param after we've consumed it so the success banner doesn't
  // re-appear on refresh.
  useEffect(() => {
    if (!justVerifiedAccount) return;
    const params = new URLSearchParams(searchParams.toString());
    params.delete("account_verified");
    const qs = params.toString();
    router.replace(qs ? `?${qs}` : window.location.pathname, { scroll: false });
  }, [justVerifiedAccount, router, searchParams]);

  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    let cancelled = false;
    let timeoutId: number | undefined;
    let unsub: (() => void) | undefined;

    // Signed in: show the page, and bring back the code panel if this tab
    // already sent an email for this account (e.g. back from signing in).
    const onSignedIn = (id: string, email: string | null) => {
      setUserId(id);
      setAccountEmail(shownSignInEmail(email));
      void readAccountLabel(supabase, { id, email }).then((label) => {
        if (!cancelled) setAccountName(label);
      });
      const sent = readSent(id);
      if (sent) {
        setSchoolEmail(sent.sentTo);
        setSentTo(sent.sentTo);
        setCode(sent.code);
        setHaveCode(sent.haveCode);
        const left = Math.ceil(
          (sent.at + RESEND_COOLDOWN_SEC * 1000 - Date.now()) / 1000,
        );
        // No countdown when nothing was sent.
        if (left > 0 && !sent.haveCode) {
          cooldownEndsAt.current = sent.at + RESEND_COOLDOWN_SEC * 1000;
          setSecondsLeft(left);
        }
      }
      setAuthChecked(true);
    };

    void (async () => {
      for (let i = 0; i < 20; i++) {
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (cancelled) return;
        if (user) {
          onSignedIn(user.id, shownSignInEmail(user.email));
          return;
        }
        await new Promise((r) => setTimeout(r, 75));
      }

      if (cancelled) return;

      const {
        data: { subscription },
      } = supabase.auth.onAuthStateChange((_evt, session) => {
        if (cancelled) return;
        if (session?.user) {
          onSignedIn(session.user.id, shownSignInEmail(session.user.email));
          subscription.unsubscribe();
          if (timeoutId !== undefined) clearTimeout(timeoutId);
        }
      });
      unsub = () => subscription.unsubscribe();

      timeoutId = window.setTimeout(() => {
        if (cancelled) return;
        subscription.unsubscribe();
        void supabase.auth.getUser().then(({ data: { user: u2 } }) => {
          if (cancelled) return;
          if (u2) onSignedIn(u2.id, shownSignInEmail(u2.email));
          else router.replace(loginHref);
        });
      }, 4000);
    })();

    return () => {
      cancelled = true;
      if (timeoutId !== undefined) clearTimeout(timeoutId);
      unsub?.();
    };
  }, [router, loginHref]);

  // Tick from the deadline, not by counting, so a tab that iOS paused while
  // the student was in Outlook shows the right number on return.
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

  // The buttons stay disabled while the page navigates away; re-arm them if
  // the browser restores this page from the back/forward cache.
  useEffect(() => {
    const onPageShow = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      codeInFlight.current = false;
      setCodeBusy(false);
      setLoading(false);
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  function onBack(e: React.MouseEvent<HTMLAnchorElement>) {
    // Modified clicks (new tab, new window) keep the plain /campus link.
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (!hasInAppHistory()) return;
    e.preventDefault();
    router.back();
  }

  /** Send (or resend) the code + link email to `address`. */
  async function requestEmail(address: string) {
    if (loading) return;
    // A resend from the panel keeps the panel up whatever happens: the code
    // and link already in the inbox keep working, so never strand them.
    const fromPanel = sentTo !== null;
    setError(null);
    setSendFailure(null);
    setLimited(null);
    setCodeFor(null);
    if (!fromPanel) setSignedOut(false);
    const offerCode = (status: number) => {
      if (!fromPanel && offersCodeBox(status)) setCodeFor(address);
    };
    setLoading(true);
    let leaving = false;
    try {
      const res = await fetch("/api/auth/school-email/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ schoolEmail: address }),
      });
      if (res.status === 401) {
        setSignedOut(true);
        if (fromPanel) setCodeError(SIGNED_OUT);
        else setError(SIGNED_OUT_SEND);
        offerCode(res.status);
        return;
      }
      const data = await readJson<{
        ok?: boolean;
        error?: string;
        code?: string;
        message?: string;
        alreadyVerified?: boolean;
        sentTo?: string;
        attemptedTo?: string;
      }>(res);
      // A Vercel HTML error page, an empty body, or a server failure.
      if (!data || res.status >= 500) {
        if (data && (data.code === "send_failed" || data.error === SEND_FAILED)) {
          const to =
            typeof data.attemptedTo === "string" && data.attemptedTo
              ? data.attemptedTo
              : address;
          setSendFailure({ to, resend: fromPanel });
        } else {
          setError(OFFLINE);
        }
        offerCode(res.status >= 500 ? res.status : 0);
        return;
      }
      if (res.status === 403 && data.code === "terms_required") {
        // Consent must be on record before verification (S53 A4); the
        // interstitial brings the user straight back here.
        leaving = true;
        router.replace(`/auth/terms?next=${encodeURIComponent(withNext("/auth/school-email"))}`);
        return;
      }
      if (res.status === 429) {
        // This try sent nothing (and may not be the first that didn't), so
        // neither the note nor the screen may suggest a new email.
        const note = data.error ?? "No new email was sent. Try again later this hour.";
        if (fromPanel) setError(note);
        else setLimited(note);
        offerCode(res.status);
        return;
      }
      if (!res.ok || !data.ok) {
        setError(data.error ?? "We couldn't send the email. Try again.");
        offerCode(res.status);
        return;
      }
      if (data.alreadyVerified) {
        // /onboarding forwards anyone already onboarded on to their profile.
        leaving = true;
        forgetSent();
        window.location.assign(new URL(onboardingPath, window.location.origin).href);
        return;
      }
      const sent = typeof data.sentTo === "string" ? data.sentTo : address;
      const at = Date.now();
      setSentTo(sent);
      setSendFailure(null);
      setHaveCode(false);
      setSignedOut(false);
      setCodeError(null);
      cooldownEndsAt.current = at + RESEND_COOLDOWN_SEC * 1000;
      setSecondsLeft(RESEND_COOLDOWN_SEC);
      // Digits already typed for this address stay; a resend doesn't cancel it.
      const typed = fromPanel && sent === sentTo ? code : "";
      if (userId) rememberSent({ sentTo: sent, userId, at, code: typed, haveCode: false });
    } catch {
      setError(OFFLINE);
      offerCode(0);
    } finally {
      if (!leaving) setLoading(false);
    }
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    void requestEmail(schoolEmail.trim());
  }

  function onHaveCode(address: string) {
    setLimited(null);
    setCodeFor(null);
    setSendFailure(null);
    setError(null);
    // Signed out: the box says so beside its "Sign in", and is still here
    // after they do.
    setCodeError(signedOut ? SIGNED_OUT : null);
    setHaveCode(true);
    setSentTo(address);
    if (userId) rememberSent({ sentTo: address, userId, at: Date.now(), code: "", haveCode: true });
  }

  function onResend() {
    if (!sentTo || cooling) return;
    void requestEmail(sentTo);
  }

  async function onVerifyCode(e: React.FormEvent) {
    e.preventDefault();
    if (!sentTo || codeInFlight.current) return;
    setCodeError(null);
    setSignedOut(false);
    if (code.length !== CODE_LENGTH) {
      setCodeError("Enter the 8-digit code from the email.");
      return;
    }
    codeInFlight.current = true;
    setCodeBusy(true);
    let leaving = false;
    try {
      const res = await fetch("/api/auth/school-email/confirm-code", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ schoolEmail: sentTo, code }),
      });
      if (res.status === 401) {
        setSignedOut(true);
        setCodeError(SIGNED_OUT);
        return;
      }
      const data = await readJson<{ ok?: boolean; error?: string }>(res);
      // A Vercel HTML error page, an empty body, or a server failure (whose
      // text can name server config).
      if (!data || res.status >= 500) {
        setCodeError(OFFLINE);
        return;
      }
      if (!res.ok || !data.ok) {
        setCodeError(data.error ?? "We couldn't check your code. Try again.");
        return;
      }
      leaving = true;
      forgetSent();
      // Full navigation so the onboarding server page reads the fresh row.
      window.location.assign(new URL(onboardingPath, window.location.origin).href);
    } catch {
      setCodeError(OFFLINE);
    } finally {
      // Stay disabled while the page navigates away.
      if (!leaving) {
        codeInFlight.current = false;
        setCodeBusy(false);
      }
    }
  }

  function onUseDifferentAddress() {
    // Keep the typed address in the field so a typo is one edit away.
    forgetSent();
    setSentTo(null);
    setHaveCode(false);
    setLimited(null);
    setCodeFor(null);
    setCode("");
    setCodeError(null);
    setSignedOut(false);
    setError(null);
    setSendFailure(null);
    cooldownEndsAt.current = null;
    setSecondsLeft(0);
  }

  if (!authChecked) {
    return (
      <div className="vibe-auth-page">
        <p className="vibe-auth-loading">Loading…</p>
      </div>
    );
  }

  if (signInTaken) {
    const signOutToLogin = async () => {
      try {
        await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" });
      } catch {
        // The login page asks again.
      }
      window.location.assign(loginHref);
    };
    return (
      <div className="vibe-auth-page">
        <div className="vibe-auth-card">
          <div className="vibe-auth-brand" aria-hidden>
            vibe<span className="vibe-auth-dot">.</span>
          </div>
          <h1 className="vibe-auth-headline">
            This email is on another account<span className="vibe-auth-dot">.</span>
          </h1>
          <p className="vibe-auth-sub" style={{ overflowWrap: "anywhere" }}>
            <strong>{accountEmail}</strong> is already the verified school email of another Vibe
            account, so it can&apos;t be used to make a second one. Sign in to that account
            instead: it signs in with a different email.
          </p>
          <button type="button" className="vb-btn vb-btn--primary vb-btn--lg vb-btn--block vibe-auth-submit" onClick={() => void signOutToLogin()}>
            Sign in to that account <span aria-hidden>&rarr;</span>
          </button>
          <p className="vibe-auth-tip" style={{ marginTop: 14 }}>
            Can&apos;t remember which email that account uses, or it isn&apos;t yours? Write to{" "}
            <a href="mailto:help@connectvibe.app" className="vibe-auth-link">
              help@connectvibe.app
            </a>{" "}
            from your school email and we&apos;ll sort it out. This account has nothing in it yet.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="vibe-auth-page">
      {/* Back to wherever the student came from inside Vibe; with nothing
          to go back to (they opened the email link) it's /campus, never
          "/", which is the logged-out landing page. */}
      <Link href="/campus" className="vb-btn vb-btn--quiet vb-btn--sm vibe-auth-back" onClick={onBack}>
        <Arrow direction="left" /> Back
      </Link>

      <div className="vibe-auth-card">
        <div className="vibe-auth-brand" aria-hidden>
          vibe<span className="vibe-auth-dot">.</span>
        </div>

        {justVerifiedAccount ? (
          <div className="vibe-auth-banner vibe-auth-banner--success">
            <strong>You&apos;re confirmed.</strong> One last step: verify your{" "}
            <strong>school email</strong> ({SCHOOL_DOMAINS_LABEL}) so we know
            you&apos;re actually on campus.
          </div>
        ) : null}

        <h1 className="vibe-auth-headline">
          Verify your campus<span className="vibe-auth-dot">.</span>
        </h1>
        {accountName ? (
          <p
            className="vibe-auth-sub"
            style={{ marginBottom: 10, overflowWrap: "anywhere" }}
          >
            Adding a school email to <strong>{accountName}</strong>.
          </p>
        ) : null}
        <p className="vibe-auth-sub">
          Drop in your <strong>school email</strong> — the{" "}
          <code className="vibe-auth-code vibe-auth-code--edu">
            {SCHOOL_DOMAINS_LABEL}
          </code>{" "}
          one, even if you sign in with a different email.{" "}
          {codeFirst ? (
            <>
              We&apos;ll email an 8-digit code to <em>that</em> inbox.
            </>
          ) : (
            <>
              We&apos;ll email an 8-digit code to <em>that</em> inbox.
            </>
          )}
        </p>

        <div className="vibe-auth-steps" aria-hidden>
          <div className="vibe-auth-step vibe-auth-step--done">
            <span className="vibe-auth-step-num">✓</span>
            <span className="vibe-auth-step-label">Account</span>
          </div>
          <span className="vibe-auth-step-divider" />
          <div className="vibe-auth-step vibe-auth-step--active vibe-auth-step--edu">
            <span className="vibe-auth-step-num">2</span>
            <span className="vibe-auth-step-label">
              <code className="vibe-auth-code vibe-auth-code--edu">iu.edu</code>
            </span>
          </div>
          <span className="vibe-auth-step-divider" />
          <div className="vibe-auth-step">
            <span className="vibe-auth-step-num">3</span>
            <span className="vibe-auth-step-label">Profile</span>
          </div>
        </div>

        {sentTo ? (
          <form onSubmit={onVerifyCode} className="vibe-auth-form">
            {sendFailure ? (
              <SendFailureLine failure={sendFailure} />
            ) : haveCode ? (
              <div
                role="status"
                className="vibe-auth-banner vibe-auth-banner--info"
                style={{ overflowWrap: "anywhere" }}
              >
                Type the code you already have for <strong>{sentTo}</strong>.
                This doesn&apos;t send a new email.
              </div>
            ) : (
              <div
                role="status"
                className="vibe-auth-banner vibe-auth-banner--success"
                style={{ overflowWrap: "anywhere" }}
              >
                {codeFirst ? (
                  <>
                    We sent an 8-digit code to <strong>{sentTo}</strong>. Type
                    it below.
                  </>
                ) : (
                  <>
                    We sent an 8-digit code to <strong>{sentTo}</strong>. Type
                    it below.
                  </>
                )}
              </div>
            )}

            <JunkHelp email={sentTo} />

            <label className="vibe-auth-field">
              <span className="vibe-auth-label-row">
                <span className="vibe-auth-label">8-digit code</span>
              </span>
              {/* No maxLength: it silently truncates a paste like "1234 5678".
                  Non-digits are stripped and the value capped here instead. */}
              <input
                ref={codeBox}
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]*"
                spellCheck={false}
                value={code}
                onChange={(e) => {
                  const typed = e.target.value.replace(/\D/g, "").slice(0, CODE_LENGTH);
                  setCode(typed);
                  rememberTyped(userId, sentTo, typed);
                }}
                className="vibe-auth-input vibe-auth-code-input"
              />
            </label>

            {codeError ? (
              <p role="alert" className="vibe-auth-error">
                {codeError}
              </p>
            ) : null}
            {signedOut ? (
              <Link href={loginHref} className="vb-btn vb-btn--secondary vb-btn--lg vb-btn--block vibe-auth-secondary">
                Sign in
              </Link>
            ) : null}

            <button type="submit" disabled={codeBusy} aria-busy={codeBusy} className="vb-btn vb-btn--primary vb-btn--lg vb-btn--block vibe-auth-submit">
              {codeBusy ? "Verifying…" : "Verify with code"}
              {codeBusy ? null : (
                <Arrow direction="right" />
              )}
            </button>

            {error ? (
              <p role="alert" className="vibe-auth-error">
                {error}
              </p>
            ) : null}

            <button
              type="button"
              className="vb-btn vb-btn--secondary vb-btn--lg vb-btn--block vibe-auth-secondary"
              disabled={loading || cooling} aria-busy={loading}
              onClick={onResend}
            >
              {loading
                ? "Sending…"
                : cooling
                  ? `Send again in ${secondsLeft}s`
                  : "Send again"}
            </button>

            {linksOpenBrowser ? null : (
              <p className="vibe-auth-tip">
                Opened the email on your phone? Just type the code here.
              </p>
            )}
            {/* An email can be late (school-code-life.ts), so say the code
                outlives the wait and that a resend never cancels an earlier
                one. */}
            <p className="vibe-auth-tip">
              The code works for at least {SCHOOL_CODE_LIFE_WORDS}, and sending
              again never cancels the first email, so a late one still works.
            </p>
          </form>
        ) : (
          <form onSubmit={onSubmit} className="vibe-auth-form">
            {sendFailure ? <SendFailureLine failure={sendFailure} /> : null}
            <label className="vibe-auth-field">
              <span className="vibe-auth-label-row">
                <span className="vibe-auth-label">School email</span>
                <span className="vibe-auth-label-hint vibe-auth-label-hint--edu">
                  {SCHOOL_DOMAINS_LABEL}
                </span>
              </span>
              <input
                type="email"
                autoComplete="email"
                required
                placeholder="you@iu.edu"
                value={schoolEmail}
                onChange={(e) => {
                  setSchoolEmail(e.target.value);
                  // Never leave a line next to an address that has changed.
                  setSendFailure(null);
                  setLimited(null);
                  setCodeFor(null);
                }}
                className="vibe-auth-input"
              />
            </label>

            {error ? (
              <p role="alert" className="vibe-auth-error">
                {error}
              </p>
            ) : null}
            {limited ? (
              <div
                role="status"
                className="vibe-auth-banner vibe-auth-banner--info"
                style={{ overflowWrap: "anywhere" }}
              >
                {limited}
              </div>
            ) : null}
            {codeFor ? (
              <div style={{ overflowWrap: "anywhere" }}>
                <button
                  type="button"
                  className="vibe-auth-disclosure"
                  onClick={() => onHaveCode(codeFor)}
                >
                  I already have a code for {codeFor}
                </button>
              </div>
            ) : null}
            {signedOut ? (
              <Link href={loginHref} className="vb-btn vb-btn--secondary vb-btn--lg vb-btn--block vibe-auth-secondary">
                Sign in
              </Link>
            ) : null}

            <button type="submit" disabled={loading} aria-busy={loading} className="vb-btn vb-btn--primary vb-btn--lg vb-btn--block vibe-auth-submit">
              {loading ? "Sending…" : "Send my code"}
              {loading ? null : (
                <Arrow direction="right" />
              )}
            </button>
          </form>
        )}

        <p className="vibe-auth-tail">
          {sentTo ? (
            <button
              type="button"
              className="vibe-auth-disclosure"
              onClick={onUseDifferentAddress}
            >
              Use a different address
            </button>
          ) : (
            <>
              Signed in to the wrong account?{" "}
              <Link
                href="/auth/login"
                className="vibe-auth-link vibe-auth-link--tap"
              >
                Log back in
              </Link>
            </>
          )}
        </p>

        {/* Sign out and Delete account, the same pair the suspended notice
            offers (App Review looks for a way to delete the account on every
            screen a new account can be stuck on). Only once signed in: with
            no session there is nothing to sign out of or delete. */}
        {userId ? <SuspendedActions handle={ownHandle} /> : null}
      </div>
    </div>
  );
}

export default function SchoolEmailPage() {
  return (
    <Suspense
      fallback={
        <div className="vibe-auth-page">
          <p className="vibe-auth-loading">Loading…</p>
        </div>
      }
    >
      <SchoolEmailInner />
    </Suspense>
  );
}
