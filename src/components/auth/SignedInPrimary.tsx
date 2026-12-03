import Link from "next/link";
import type { JSX } from "react";

import { Arrow } from "../brand/Arrow";

import type { SignedInAction } from "./signed-in-account";

/**
 * The main button on "You're already signed in.": Continue into the account
 * the card names, or, when it can't name one, a link to log in with the
 * @username (signedInAction). Never a button that stays grey for good.
 */
export function SignedInPrimary({
  action,
  continueLabel,
  busy,
  onContinue,
}: {
  action: SignedInAction;
  continueLabel: string;
  /** Continuing or signing out already. */
  busy: boolean;
  onContinue: () => void;
}): JSX.Element {
  const arrow = (
    <Arrow direction="right" />
  );
  if (action.kind === "log_in") {
    return (
      <Link href={action.href} className="vb-btn vb-btn--primary vb-btn--lg vb-btn--block vibe-auth-submit">
        {action.label}
        {arrow}
      </Link>
    );
  }
  return (
    <button
      type="button"
      className="vb-btn vb-btn--primary vb-btn--lg vb-btn--block vibe-auth-submit"
      disabled={busy || action.waiting} aria-busy={busy}
      onClick={onContinue}
    >
      {continueLabel}
      {arrow}
    </button>
  );
}
