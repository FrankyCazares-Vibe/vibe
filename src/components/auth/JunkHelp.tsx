import type { JSX } from "react";

import { JUNK_HELP, OTHER_INBOX_HELP, OUTLOOK_JUNK_URL } from "@/lib/auth/junk-help";
import { isSchoolEmail } from "@/lib/auth/school-email-domains";

/**
 * Where to look for a code, on screen from the first moment and above the
 * code box, so it comes before "Send a new email".
 *
 * The link is a plain one in a new tab, with nothing about the person in it
 * (junk-help.ts). In the store apps, NativeBridge opens it in a sheet over
 * Vibe. If a phone or an in-app browser leaves this page for it, the waiting
 * screen comes back as it was (waiting-code.ts).
 *
 * `email` is the address the code went to, when the screen knows it. One that
 * isn't a school address gets the short version with no Outlook in it; with
 * none known it is the school one, since sign-up is school email only. Pass a
 * settled address, not a field being typed, or the help would change with
 * each key.
 */
export function JunkHelp({ email }: { email?: string | null }): JSX.Element {
  const address = email?.trim();
  if (address && !isSchoolEmail(address)) {
    return (
      <div className="vibe-auth-junk">
        <p>
          <strong>{OTHER_INBOX_HELP.first}</strong> {OTHER_INBOX_HELP.use}
        </p>
      </div>
    );
  }
  return (
    <div className="vibe-auth-junk">
      <p>
        <strong>{JUNK_HELP.first}</strong> {JUNK_HELP.use}
      </p>
      <a
        href={OUTLOOK_JUNK_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="vb-btn vb-btn--secondary vb-btn--lg vb-btn--block vibe-auth-secondary"
      >
        {JUNK_HELP.link}
        <span aria-hidden style={{ marginLeft: 8 }}>
          ↗
        </span>
        <span className="sr-only"> {JUNK_HELP.linkNote}</span>
      </a>
      {/* Always one of these two, in case the link doesn't get there. */}
      <p className="vibe-auth-junk-steps">{JUNK_HELP.steps}</p>
      <p className="vibe-auth-junk-app">{JUNK_HELP.appSteps}</p>
      <p>{JUNK_HELP.next}</p>
    </div>
  );
}
