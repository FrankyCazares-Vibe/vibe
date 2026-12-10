/**
 * The phone onboarding's school email step, while it waits for a code: the
 * address the code went to, the digits typed so far, and when it was sent,
 * kept for this browser tab. A phone can reload the page while the student
 * looks in Outlook's Junk, and the code box should still be there.
 *
 * Same shape and rules as the Purdue panel's record (src/lib/onboarding/
 * purdue-wait.ts), under its own key so the two never open each other:
 * bound to the account that asked (a code only works for that user id), and
 * to the code's window (school-code-life.ts), counted from the send. Removed
 * when the code works, by "Use a different email", and when onboarding is
 * done. Never in replay, which sends nothing (no `userId` there).
 *
 * SENT AT SIGN-UP (Franky, Dec 10 2026). Sign-up sends the code to the
 * school email the student typed there, at once, and writes this record with
 * `fromSignup` ({@link recordSignupSchoolEmailSend}); "Wrong email? Fix it"
 * writes it again with the corrected address, which is the one the last step
 * confirms. The last step then opens already waiting and asks "did you get
 * your code?" instead of asking for the address again
 * ({@link schoolEmailAsksForCode}). Sign-up and onboarding are the same tab,
 * so sessionStorage carries it. Until the last step has opened with it
 * (`stepOpened`), a reload resumes where the student was, never on the last
 * step ({@link schoolEmailWaitReachedStep}). Records written before Dec 10
 * have neither field and read as before.
 *
 * The address is the student's own, typed by them at sign-up or on this
 * screen; it stays in this tab's sessionStorage and is never put in a URL.
 *
 * No imports, so node tests load it. Storage is passed in for tests.
 */

export const SCHOOL_EMAIL_WAIT_KEY = "vibe.onbSchoolCode.v1";
/** One window of the school code (SCHOOL_CODE_WINDOW_SEC): every code still works this long after its send. */
export const SCHOOL_EMAIL_WAIT_MAX_AGE_MS = 6 * 60 * 60 * 1000;
/** Seconds before "Send a new code" works again, as on /auth/school-email. */
export const SCHOOL_EMAIL_RESEND_SEC = 60;

export type SchoolEmailWait = {
  userId: string;
  email: string;
  code: string;
  at: number;
  /** Opened with "I already have a code": nothing was sent. */
  haveCode: boolean;
  /** The code went out from sign-up (Dec 10): the last step asks for the code only. */
  fromSignup: boolean;
  /** The last step has opened with this record, so a reload goes back to it. */
  stepOpened: boolean;
};

type TabStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function tabStorage(): TabStorage | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

/** A stored record, or null when it's damaged, someone else's or too old. */
export function parseSchoolEmailWait(
  raw: string | null,
  userId: string | null | undefined,
  now: number,
): SchoolEmailWait | null {
  if (!raw || !userId) return null;
  let r: Partial<Record<keyof SchoolEmailWait, unknown>> | null;
  try {
    r = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof r !== "object" || r === null || r.userId !== userId) return null;
  if (typeof r.email !== "string" || r.email.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(r.email)) return null;
  if (typeof r.at !== "number" || !(r.at <= now) || now - r.at >= SCHOOL_EMAIL_WAIT_MAX_AGE_MS) return null;
  const code = typeof r.code === "string" && /^\d{0,8}$/.test(r.code) ? r.code : "";
  return {
    userId,
    email: r.email,
    code,
    at: r.at,
    haveCode: r.haveCode === true,
    fromSignup: r.fromSignup === true,
    stepOpened: r.stepOpened === true,
  };
}

export function readSchoolEmailWait(
  userId: string | null | undefined,
  storage: TabStorage | null = tabStorage(),
  now: number = Date.now(),
): SchoolEmailWait | null {
  if (!userId || !storage) return null;
  try {
    return parseSchoolEmailWait(storage.getItem(SCHOOL_EMAIL_WAIT_KEY), userId, now);
  } catch {
    return null;
  }
}

function write(record: SchoolEmailWait, storage: TabStorage | null): void {
  try {
    storage?.setItem(SCHOOL_EMAIL_WAIT_KEY, JSON.stringify(record));
  } catch {
    // Blocked or full storage: the box just won't survive a reload.
  }
}

/**
 * A code went to `email` (or, with `haveCode`, the student holds one): a
 * fresh record with no digits. `asking` keeps the last step's "did you get
 * your code?" look across a "Send a new code" from it.
 */
export function startSchoolEmailWait(
  userId: string | null | undefined,
  email: string,
  haveCode = false,
  storage: TabStorage | null = tabStorage(),
  now: number = Date.now(),
  asking = false,
): void {
  if (userId) write({ userId, email, code: "", at: now, haveCode, fromSignup: asking, stepOpened: asking }, storage);
}

/**
 * Sign-up sent a code to `email` at `at` (Dec 10): the hand-off to the last
 * onboarding step. Call it again with the corrected address after "Wrong
 * email? Fix it" re-sends; the newest one is what the step confirms. Only
 * after a send the server accepted: a refused or failed send writes nothing
 * (clear the record instead), so the step asks for the address as before.
 */
export function recordSignupSchoolEmailSend(
  userId: string | null | undefined,
  email: string,
  at: number = Date.now(),
  storage: TabStorage | null = tabStorage(),
): void {
  if (userId) write({ userId, email, code: "", at, haveCode: false, fromSignup: true, stepOpened: false }, storage);
}

/** The last step opened with a sign-up record: from now on a reload brings it back. Never makes a record. */
export function markSchoolEmailStepOpened(
  userId: string | null | undefined,
  storage: TabStorage | null = tabStorage(),
  now: number = Date.now(),
): void {
  const record = readSchoolEmailWait(userId, storage, now);
  if (record && !record.stepOpened) write({ ...record, stepOpened: true }, storage);
}

/**
 * Does the last step open as "did you get your code?" (the code box, the
 * address shown, no field)? Only for a code sent at sign-up; with no record
 * (the sign-up send was refused or failed, another tab or device, an older
 * account) or after "I already have a code", the step asks for the address.
 */
export function schoolEmailAsksForCode(record: SchoolEmailWait | null): boolean {
  return record !== null && record.fromSignup && !record.haveCode;
}

/**
 * Does a reload resume on the last step? Only once that step was reached: a
 * record the step wrote, or a sign-up one the step has opened with. A sign-up
 * record alone must not skip Follow clubs and People.
 */
export function schoolEmailWaitReachedStep(record: SchoolEmailWait | null): boolean {
  return record !== null && (!record.fromSignup || record.stepOpened);
}

/** Keeps the digits typed so far with the record that's there. It never makes one. */
export function keepSchoolEmailCode(
  userId: string | null | undefined,
  code: string,
  storage: TabStorage | null = tabStorage(),
  now: number = Date.now(),
): void {
  const record = readSchoolEmailWait(userId, storage, now);
  if (record) write({ ...record, code }, storage);
}

export function clearSchoolEmailWait(
  userId: string | null | undefined,
  storage: TabStorage | null = tabStorage(),
): void {
  if (!userId) return;
  try {
    storage?.removeItem(SCHOOL_EMAIL_WAIT_KEY);
  } catch {
    // Nothing was kept.
  }
}

/** Whole seconds until "Send a new code" works again, 0 when it does. From the send time, so a paused tab is right on return. */
export function resendSecondsLeft(sentAt: number | null, now: number, haveCode = false): number {
  if (sentAt === null || haveCode) return 0;
  return Math.max(0, Math.ceil((sentAt + SCHOOL_EMAIL_RESEND_SEC * 1000 - now) / 1000));
}

/**
 * Does the school email step show its own "Skip for now"? Once a code went
 * out (`sent`, which "I already have a code" also opens), and once any send
 * has come back from the server even if it was refused or failed (`tried`):
 * a taken or refused address, or a send that failed, must never leave the
 * student with no way forward (walk R6, Dec 10). Before any send it stays
 * away, so the step asks first. The desktop page keeps the same rule.
 */
export function schoolEmailSkipShown(sent: boolean, tried: boolean): boolean {
  return sent || tried;
}
