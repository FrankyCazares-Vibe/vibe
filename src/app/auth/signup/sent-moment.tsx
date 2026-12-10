"use client";

import { motion } from "motion/react";
import type { RefObject } from "react";

import { Arrow } from "@/components/brand/Arrow";

import { riseIn } from "./quick-start-motion";
import { SENT_CODE_ACTIONS, sentCodeCopy, type SentCodeOutcome } from "./sent-code";

/**
 * The moment after the quick start makes the account (Franky, Dec 10, 2026):
 * the address the code went to, large and exact, what happens next, Continue,
 * and a quiet "Wrong email? Fix it" that opens the field again, filled in.
 * Its words are in sent-code.ts. The parts rise in on the house spring, one
 * after another; with reduce motion on they only fade.
 */
export function SentMoment({
  outcome,
  reduced,
  fixing,
  fixEmail,
  fixError,
  sending,
  leaving,
  fixInput,
  continueButton,
  onFixEmail,
  onOpenFix,
  onCloseFix,
  onFixSubmit,
  onContinue,
}: {
  outcome: SentCodeOutcome;
  reduced: boolean;
  fixing: boolean;
  fixEmail: string;
  fixError: string | null;
  sending: boolean;
  leaving: boolean;
  fixInput: RefObject<HTMLInputElement | null>;
  continueButton: RefObject<HTMLButtonElement | null>;
  onFixEmail: (value: string) => void;
  onOpenFix: () => void;
  onCloseFix: () => void;
  onFixSubmit: (e: React.FormEvent) => void;
  onContinue: () => void;
}) {
  const copy = sentCodeCopy(outcome);
  return (
    <>
      <h1 className="vibe-auth-headline">
        {copy.headline}
        <span className="vibe-auth-dot">.</span>
      </h1>
      <Rise reduced={reduced} index={0}>
        <p className="vibe-auth-sub" style={{ marginBottom: 6 }}>
          {copy.lead}
        </p>
        {/* Exactly as it went, so a typo is easy to see. */}
        <p
          style={{
            margin: "0 0 14px",
            fontSize: 22,
            fontWeight: 700,
            lineHeight: 1.25,
            letterSpacing: "-0.3px",
            color: "var(--charcoal)",
            overflowWrap: "anywhere",
          }}
        >
          {outcome.to}
        </p>
      </Rise>
      <Rise reduced={reduced} index={1}>
        <p className="vibe-auth-sub" role={outcome.kind === "sent" ? undefined : "status"}>
          {copy.line}
        </p>
      </Rise>
      {fixing ? (
        <form onSubmit={onFixSubmit} className="vibe-auth-form" noValidate>
          <label className="vibe-auth-field">
            <span className="vibe-auth-label-row">
              <span className="vibe-auth-label">{SENT_CODE_ACTIONS.fixLabel}</span>
              <span className="vibe-auth-label-hint">@iu.edu or @purdue.edu</span>
            </span>
            <input
              ref={fixInput}
              type="email"
              name="school-email"
              autoComplete="email"
              inputMode="email"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="send"
              onFocus={(e) => e.currentTarget.select()}
              value={fixEmail}
              onChange={(e) => onFixEmail(e.target.value)}
              aria-invalid={fixError ? true : undefined}
              aria-describedby={fixError ? "quick-fix-problem" : undefined}
              className="vibe-auth-input"
            />
          </label>
          {fixError ? (
            <p id="quick-fix-problem" role="alert" className="vibe-auth-error" style={{ marginTop: -8 }}>
              {fixError}
            </p>
          ) : null}
          <button
            type="submit"
            disabled={sending}
            aria-busy={sending}
            className="vb-btn vb-btn--primary vb-btn--lg vb-btn--block vibe-auth-submit"
          >
            {sending ? SENT_CODE_ACTIONS.sending : SENT_CODE_ACTIONS.send}
          </button>
          <button type="button" className="vb-btn vb-btn--quiet vb-btn--block" disabled={sending} onClick={onCloseFix}>
            {SENT_CODE_ACTIONS.keep}
          </button>
        </form>
      ) : (
        <Rise reduced={reduced} index={2}>
          <div className="vibe-auth-form">
            <button
              ref={continueButton}
              type="button"
              disabled={leaving}
              aria-busy={leaving}
              onClick={onContinue}
              className="vb-btn vb-btn--primary vb-btn--lg vb-btn--block vibe-auth-submit"
            >
              {SENT_CODE_ACTIONS.continue}
              <Arrow direction="right" />
            </button>
          </div>
          <p className="vibe-auth-tail">
            <button
              type="button"
              className="vibe-auth-link vibe-auth-link--tap"
              style={{ background: "none", border: 0, padding: 0, font: "inherit", cursor: "pointer" }}
              disabled={leaving}
              onClick={onOpenFix}
            >
              {SENT_CODE_ACTIONS.fix}
            </button>
          </p>
        </Rise>
      )}
    </>
  );
}

function Rise({ reduced, index, children }: { reduced: boolean; index: number; children: React.ReactNode }) {
  const m = riseIn(reduced, index);
  return (
    <motion.div initial={m.initial} animate={m.animate} transition={m.transition}>
      {children}
    </motion.div>
  );
}
