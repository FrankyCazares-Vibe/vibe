/**
 * What a screen that waits for a code needs to come back as it was. People
 * leave it for their inbox, and a phone or an in-app browser can reload it
 * while they're gone; without this the code box, and any digits already
 * typed, would be lost.
 *
 * Kept in sessionStorage: this tab only, gone when it closes, and never sent
 * anywhere. It ends when the code works, when the person goes back to the
 * form, or an hour after it last changed. NEVER a password, an access code or
 * a club link's code: after a reload the account's next screen asks for a
 * password (choose-password-path.ts). The Privacy Policy says this (section
 * 7, "Kept in your browser"); change the two together.
 *
 * The school step keeps its own record, tied to the account
 * (app/auth/school-email/page.tsx).
 *
 * Client-safe. Storage can be missing or throw, and then nothing is kept.
 */

/** One record each, so one screen's code never shows on another. */
export type WaitingScreen = "signup" | "club" | "login" | "confirm";

export type WaitingCode = {
  /** The address the code went to. */
  email: string;
  /** The digits typed so far, 0 to 8 of them. */
  code: string;
  /** When the screen started waiting (epoch ms). */
  since: number;
  /** Whether the try that opened the screen sent an email. */
  sentNow: boolean;
  /** A newer email was asked for since, so only the newest one's code works. */
  resent: boolean;
  /** An access code was typed on the form. Only that it was, never the code. */
  codeTied: boolean;
  /** The club link it was opened on: its row's id, which can't open the link. Empty everywhere else. */
  link: string;
};

export const WAITING_SCREENS: readonly WaitingScreen[] = Object.freeze(["signup", "club", "login", "confirm"]);
export const WAITING_MAX_AGE_MS = 60 * 60 * 1000;

const key = (screen: WaitingScreen) => `vibe.waitingCode.v1.${screen}`;
const DIGITS_RE = /^\d{0,8}$/;
const EMAIL_MAX = 254;

function storage(): Storage | null {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null;
  }
}

/** The record as stored, for useSyncExternalStore (a string compares by value). Null when there is none. */
export function readWaitingRaw(screen: WaitingScreen): string | null {
  try {
    return storage()?.getItem(key(screen)) ?? null;
  } catch {
    return null;
  }
}

/** A stored record, checked field by field; null when it is missing, too old or not one of ours. */
export function parseWaiting(raw: string | null, now: number = Date.now()): WaitingCode | null {
  if (!raw) return null;
  try {
    const r = JSON.parse(raw) as Partial<WaitingCode & { at: number }> | null;
    if (!r || typeof r.at !== "number" || !Number.isFinite(r.at)) return null;
    const age = now - r.at;
    if (age < 0 || age > WAITING_MAX_AGE_MS) return null;
    if (typeof r.email !== "string" || r.email.length > EMAIL_MAX) return null;
    if (typeof r.code !== "string" || !DIGITS_RE.test(r.code)) return null;
    return {
      email: r.email,
      code: r.code,
      since: typeof r.since === "number" && Number.isFinite(r.since) && r.since <= now ? r.since : r.at,
      sentNow: r.sentNow !== false,
      resent: r.resent === true,
      codeTied: r.codeTied === true,
      link: typeof r.link === "string" ? r.link : "",
    };
  } catch {
    return null;
  }
}

export function readWaiting(screen: WaitingScreen): WaitingCode | null {
  return parseWaiting(readWaitingRaw(screen));
}

/**
 * Saves what changed and keeps the rest. A different address starts a new
 * record, so digits typed for one address are never shown for another. Only
 * the fields above are ever written, whatever is passed in.
 */
export function saveWaiting(screen: WaitingScreen, patch: Partial<WaitingCode>): void {
  const now = Date.now();
  const before = readWaiting(screen);
  const email = (patch.email ?? before?.email ?? "").trim();
  const same = before !== null && before.email.toLowerCase() === email.toLowerCase();
  const code = patch.code ?? (same ? before.code : "");
  if (email.length > EMAIL_MAX || !DIGITS_RE.test(code)) return;
  const record = {
    email,
    code,
    since: patch.since ?? (same ? before.since : now),
    sentNow: patch.sentNow ?? (same ? before.sentNow : true),
    resent: patch.resent ?? (same ? before.resent : false),
    codeTied: patch.codeTied ?? (same ? before.codeTied : false),
    link: patch.link ?? (same ? before.link : ""),
    at: now,
  };
  try {
    storage()?.setItem(key(screen), JSON.stringify(record));
  } catch {
    // Quota or blocked storage: a reload just starts over.
  }
}

/**
 * A new sign-up code was asked for at `email`, which cancels the one before
 * it. Every screen still kept for that address, not only the one it was asked
 * from, gets a fresh hour and stops pointing at an older email. A record that
 * has ended (an hour with no change) stays ended.
 */
export function noteResend(email: string): void {
  const address = email.trim().toLowerCase();
  for (const screen of WAITING_SCREENS) {
    if (readWaiting(screen)?.email.toLowerCase() === address) saveWaiting(screen, { resent: true });
  }
}

/**
 * Which email the sign-up screen's top line points at: the newest one once a
 * new one was asked for; else the one this try sent; else the one an earlier
 * try sent, because this one sent nothing.
 */
export function waitingFor(w: Pick<WaitingCode, "sentNow" | "resent">): "newest" | "sent" | "earlier" {
  if (w.resent) return "newest";
  return w.sentNow ? "sent" : "earlier";
}

/** Forget one screen's record, or every one (the code worked, or they went back). */
export function clearWaiting(screen?: WaitingScreen): void {
  for (const s of screen ? [screen] : WAITING_SCREENS) {
    try {
      storage()?.removeItem(key(s));
    } catch {
      // It goes with the tab, or within the hour.
    }
  }
}
