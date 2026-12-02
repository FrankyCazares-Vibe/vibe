/**
 * What the email-link cards say about the account this browser is signed in
 * to, and the way on from there (EmailLinkProblem.tsx).
 *
 * The account is named by its label: its sign-in email when that is a real
 * one, or "@username" for an account made with a username, never its
 * sign-in ID (readAccountLabel, src/lib/auth/account-label.ts). When no label
 * can be read, the card can't name the account it would continue into, so it
 * sends them to log in with their @username instead of leaving them stuck.
 *
 * No imports, so the test loads it directly.
 */

/** What the card knows about this browser's account. */
export type SignedInAccount =
  | { status: "loading" }
  | { status: "signed_in"; label: string | null }
  | { status: "signed_out" }
  | { status: "unreadable" };

/** The way on when the card can't name the account. */
export const LOG_IN_WITH_USERNAME = {
  label: "Log in with your @username",
  href: "/auth/login",
} as const;

export type SignedInAction =
  /** Continue into the named account; held while the account is being read. */
  | { kind: "continue"; waiting: boolean }
  /** Go to log in, where "@username or email" works. */
  | { kind: "log_in"; label: string; href: string };

/**
 * "Continue" only once the account it continues into is on screen. Until the
 * read is back it waits; with nothing to name (an account with a username we
 * couldn't read, or a session we couldn't read at all) it is "Log in with
 * your @username".
 */
export function signedInAction(account: SignedInAccount): SignedInAction {
  if (account.status === "loading") return { kind: "continue", waiting: true };
  if (account.status === "signed_in" && account.label) return { kind: "continue", waiting: false };
  return { kind: "log_in", ...LOG_IN_WITH_USERNAME };
}

/**
 * How long the card waits to name the account before it offers "Log in with
 * your @username" instead. The username read retries a failed request for
 * several seconds by itself; three is as long as the delete box waits for a
 * handle (useOwnHandle).
 */
export const NAME_WAIT_MS = 3000;

/** `work`'s answer, or `fallback` if it isn't back within `ms`. Never rejects when `work` doesn't. */
export function withinTime<T>(work: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/**
 * The "You're confirmed." card's line for an account it names by @username.
 * The email version asks "If that's your email"; a username isn't one.
 */
export const SIGNED_IN_AS_USERNAME = "Signed in as {email}. If that's you, keep going.";
