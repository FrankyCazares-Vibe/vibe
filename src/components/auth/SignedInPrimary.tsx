import Link from "next/link";
import type { JSX } from "react";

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
    <span aria-hidden style={{ marginLeft: 8 }}>
      →
    </span>
  );
  if (action.kind === "log_in") {
    return (
      <Link href={action.href} className="vibe-auth-submit">
        {action.label}
        {arrow}
      </Link>
    );
  }
  return (
    <button
      type="button"
      className="vibe-auth-submit"
      disabled={busy || action.waiting}
      onClick={onContinue}
    >
      {continueLabel}
      {arrow}
    </button>
  );
}
