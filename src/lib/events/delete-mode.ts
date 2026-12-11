/**
 * What "Delete event" / "Cancel event" does to one event (Dec 11, 2026;
 * call 14, design 2.8): who came this term must outlast a delete.
 *
 *  - "hide": the event has ended. It is hidden, not deleted: its RSVPs and
 *    check-ins stay, its officers still see it in who came. No notices.
 *  - "hide_and_notify": it is under way and somebody checked in. Hidden the
 *    same way, and the people who RSVP'd hear it was cancelled.
 *  - "cancel": everything else (upcoming, or under way with no check-in).
 *    Deleted outright, with the cancel notices, exactly as before.
 *
 * An end that can't be read counts as ended (hide keeps everything; a
 * hard delete can't be undone). `startsAt` is accepted for the callers'
 * convenience; only the end and the check-ins decide.
 *
 * Pure: no imports, so `node --test` loads it (delete-mode.test.ts).
 */

export type DeleteMode = "cancel" | "hide" | "hide_and_notify";

function toMs(v: string | number | null | undefined): number {
  if (typeof v === "number") return v;
  if (typeof v === "string") return Date.parse(v);
  return Number.NaN;
}

export function deleteModeFor(i: {
  startsAt?: string | number | null;
  endsAt: string | number | null | undefined;
  /** How many checked in (or whether anyone did). */
  checkedIn: number | boolean;
  nowMs: number;
}): DeleteMode {
  const end = toMs(i.endsAt);
  if (!Number.isFinite(end) || end <= i.nowMs) return "hide";
  const anyone = typeof i.checkedIn === "boolean" ? i.checkedIn : Number(i.checkedIn) > 0;
  return anyone ? "hide_and_notify" : "cancel";
}
