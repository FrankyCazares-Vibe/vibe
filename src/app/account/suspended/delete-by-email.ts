/**
 * The end of "Email help@connectvibe.app …" when the delete box can't load
 * the handle (suspended-actions.tsx and the phone onboarding's account sheet).
 *
 * An account with a real sign-in email writes from it. An account made with
 * a username has no inbox behind its sign-in ID, so it is never told to write
 * from it or use it: it gives its @username, as the Support and Delete
 * account pages say. When we can't tell which kind it is, it gets the
 * @username line too.
 *
 * Pure, with no imports, so the test loads it directly.
 */
export function deleteByEmailWords(signsInWithUsername: boolean | undefined): string {
  return signsInWithUsername === false
    ? "from the address you sign in with and we'll delete the account and everything in it for you."
    : "with your @username and we'll help you delete the account and everything in it.";
}
