/**
 * Profile setup's Purdue step, while it waits for a code: the address and the
 * digits typed so far, kept for this browser tab. A phone can reload the page,
 * or an in-app browser can open Outlook over it, while the student looks for
 * the email; the code box and the digits are then still here.
 *
 * Bound to the account that asked (a code only works for that user id) and to
 * the code's window (school-code-life.ts), counted from the send (or from
 * "I already have a code", which sends nothing), not from the typing. Removed when the code works and by "Never mind". Picking another
 * campus only hides the panel. Never in replay, which sends nothing.
 *
 * `public/html/onboarding.html` carries a hand copy between PURDUE-WAIT:START
 * and PURDUE-WAIT:END (it has no build step). purdue-wait.test.ts runs both on
 * the same cases, so change them together. No imports, so node tests load it.
 */

export const PURDUE_EMAIL_RE = /^[^\s@]+@purdue\.edu$/i;

export const PURDUE_WAIT_KEY = "vibe.purdueCode.v1";
/** One window of the school code: every code still works this long after its send. */
export const PURDUE_WAIT_MAX_AGE_MS = 6 * 60 * 60 * 1000;

export type PurdueWait = {
  userId: string;
  email: string;
  code: string;
  at: number;
  /** Opened with "I already have a code": nothing was sent, so nothing may say it was. */
  haveCode: boolean;
};

/** A stored record, or null when it's damaged, someone else's or too old. */
export function parsePurdueWait(
  raw: string | null,
  userId: string | null | undefined,
  now: number,
): PurdueWait | null {
  if (!raw || !userId) return null;
  let r: Partial<Record<keyof PurdueWait, unknown>> | null;
  try {
    r = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof r !== "object" || r === null || r.userId !== userId) return null;
  if (typeof r.email !== "string" || r.email.length > 254 || !PURDUE_EMAIL_RE.test(r.email)) return null;
  if (typeof r.at !== "number" || !(r.at <= now) || now - r.at >= PURDUE_WAIT_MAX_AGE_MS) return null;
  const code = typeof r.code === "string" && /^\d{0,8}$/.test(r.code) ? r.code : "";
  return { userId, email: r.email, code, at: r.at, haveCode: r.haveCode === true };
}

export function readPurdueWait(userId: string | null | undefined): PurdueWait | null {
  if (!userId) return null;
  try {
    return parsePurdueWait(sessionStorage.getItem(PURDUE_WAIT_KEY), userId, Date.now());
  } catch {
    return null; // Blocked storage: nothing was kept.
  }
}

function writePurdueWait(record: PurdueWait): void {
  try {
    sessionStorage.setItem(PURDUE_WAIT_KEY, JSON.stringify(record));
  } catch {
    // Blocked or full storage: the panel just won't survive a reload.
  }
}

/** Waiting for a code at `email` (or, with `haveCode`, holding one): a fresh record with no digits. */
export function startPurdueWait(userId: string | null | undefined, email: string, haveCode = false): void {
  if (userId) writePurdueWait({ userId, email, code: "", at: Date.now(), haveCode });
}

/** Keeps the digits typed so far with the record that's there. It never makes one. */
export function keepPurdueCode(userId: string | null | undefined, code: string): void {
  const record = readPurdueWait(userId);
  if (record) writePurdueWait({ ...record, code });
}

/** Not in replay (no `userId`), which must leave a real record alone. */
export function clearPurdueWait(userId: string | null | undefined): void {
  if (!userId) return;
  try {
    sessionStorage.removeItem(PURDUE_WAIT_KEY);
  } catch {
    // Nothing was kept.
  }
}
