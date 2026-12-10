/**
 * The moment after the quick start makes the account (Franky, Dec 10, 2026):
 * the school email typed at the start is sent its code at once, through
 * POST /api/auth/school-email/request, and the student sees the address back,
 * large and exact, before onboarding. "Wrong email? Fix it" sends to the
 * corrected address, and that one is what the last onboarding step confirms.
 *
 * Every answer has plain words and Continue always works: a refused or failed
 * send only means the last step asks for the address, as before. Never says
 * how fast the email comes.
 *
 * Pure: no React, so the node test runner loads it (sent-code.test.ts).
 */

/** What one send from the moment came to. `to` is the address it was for. */
export type SentCodeOutcome =
  | { kind: "sent"; to: string }
  /** This account already has it confirmed (can't happen to a new account; said anyway). */
  | { kind: "confirmed"; to: string }
  /** Confirmed on another account (a second sign-up with the same address). */
  | { kind: "taken"; to: string }
  /** A limit said no; `line` is the server's own wait, without "No new email was sent." */
  | { kind: "limited"; to: string; line: string }
  /** The address itself was refused (the rule for new proof, or a restriction). */
  | { kind: "refused"; to: string; line: string }
  /** The send failed, the answer never came, or anything else. */
  | { kind: "failed"; to: string; offline: boolean };

type Answer = {
  ok?: unknown;
  code?: unknown;
  error?: unknown;
  sentTo?: unknown;
  alreadyVerified?: unknown;
} | null;

/** The request route's own words for a limit start with this (route.ts NOTHING_SENT). */
const NOTHING_SENT = "No new email was sent.";
const LIMIT_FALLBACK = "Too many tries for now.";
const KEEP_GOING_SEND = "Keep going: you can send it at the end of setup.";
const KEEP_GOING_OTHER = "Keep going: at the end of setup you can use a different one, or skip it for now.";

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/**
 * Reads the request route's answer. `status` is null when no answer came
 * (offline, blocked, timed out). Only a 2xx with `ok` counts as sent, and the
 * address is the one the server says it sent to, else the one asked for.
 */
export function readSentCodeAnswer(to: string, status: number | null, body: Answer): SentCodeOutcome {
  if (status === null) return { kind: "failed", to, offline: true };
  if (status >= 200 && status < 300 && body?.ok === true) {
    if (body.alreadyVerified === true) return { kind: "confirmed", to };
    return { kind: "sent", to: text(body.sentTo) ?? to };
  }
  if (status === 409 && body?.code === "school_email_taken") return { kind: "taken", to };
  if (status === 429) {
    const said = text(body?.error);
    const line = said?.startsWith(NOTHING_SENT) ? said.slice(NOTHING_SENT.length).trim() : said;
    return { kind: "limited", to, line: line || LIMIT_FALLBACK };
  }
  // The address rule (400 with a code) or a restricted address (403): the
  // route's words are written for students. A 403 without a code is the
  // Terms gate, which isn't about the address.
  if ((status === 400 || status === 403) && typeof body?.code === "string" && body.code !== "terms_required") {
    const said = text(body.error);
    if (said) return { kind: "refused", to, line: said };
  }
  return { kind: "failed", to, offline: false };
}

/** Only a send the server took leaves a record for the last onboarding step. */
export function sentCodeLeavesRecord(outcome: SentCodeOutcome): boolean {
  return outcome.kind === "sent";
}

export type SentCodeCopy = {
  headline: string;
  /** Says what happened to the address shown under it. */
  lead: string;
  /** What comes next. */
  line: string;
};

/** The moment's words for each outcome. The address itself is drawn between `lead` and `line`. */
export function sentCodeCopy(outcome: SentCodeOutcome): SentCodeCopy {
  const headline = "You're in";
  switch (outcome.kind) {
    case "sent":
      return { headline, lead: "We sent a code to", line: "You'll type it at the end of setup." };
    case "confirmed":
      return { headline, lead: "Already confirmed:", line: "That school email is already confirmed on your account." };
    case "taken":
      return {
        headline,
        lead: "No code went to",
        line: `That school email is already confirmed on another account. ${KEEP_GOING_OTHER}`,
      };
    case "limited":
      return { headline, lead: "No code went to", line: `${outcome.line} ${KEEP_GOING_SEND}` };
    case "refused":
      return { headline, lead: "No code went to", line: `${outcome.line} ${KEEP_GOING_OTHER}` };
    case "failed":
      return {
        headline,
        lead: "We couldn't send a code to",
        line: `${outcome.offline ? "We couldn't reach Vibe." : "The email didn't go out."} ${KEEP_GOING_SEND}`,
      };
  }
}

/** The buttons, the same for every outcome. */
export const SENT_CODE_ACTIONS = {
  continue: "Continue",
  fix: "Wrong email? Fix it",
  fixLabel: "School email",
  send: "Send code",
  sending: "Sending…",
  keep: "Cancel",
} as const;

/**
 * "Fix it" with the same address (case and spaces aside): nothing to send,
 * the field just closes. A send would spend one of the hour's tries.
 */
export function sameAddress(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}
