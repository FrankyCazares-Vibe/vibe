/**
 * Event updates: the words of the composer ("Send an update.") and of the
 * block a reader sees on the opened event (Dec 14, 2026;
 * handoffs/2026-12-14-event-updates-and-handover/SPEC.md, part A).
 *
 * One short text from the club to everyone who said Going. The limits and
 * the counting are event-updates.ts's, shared with the route.
 *
 * PURE: no React, no DOM, so node:test can load it.
 */
import { campusClock, campusDay, campusShortDay } from "@/components/campus/tonight/campus-time";
import { EVENT_UPDATE_LIMIT, EVENT_UPDATE_MAX } from "@/lib/events/event-updates";

export const UPDATE_COPY = {
  /** The "···" item and the Who's going key. */
  action: "Send an update",
  title: "Send an update.",
  /** The field's spoken name. */
  label: "Your update",
  placeholder: "The door is on the 11th Street side.",
  next: "Next",
  keepEditing: "Keep editing",
  confirmLine: "You can't change it after.",
  send: "Send",
  sending: "Sending…",
  remove: "Remove",
  removing: "Removing…",
  removeTitle: "Remove this update?",
  removeBody: `It goes from the event and from Otto. A phone may still show the notification. It still counts toward the ${EVENT_UPDATE_LIMIT}.`,
  keepIt: "Keep it",
  nobody: "Nobody else has said Going yet. You can send an update once someone does.",
  limit: `You've sent all ${EVENT_UPDATE_LIMIT} updates for this event.`,
  tooLong: `Keep it to ${EVENT_UPDATE_MAX} characters.`,
  ended: "This event has ended.",
  alreadySent: "Your first try did go out. Sending this is a new update.",
  sendFailed: "Couldn't send that. Try again.",
  removeFailed: "Couldn't remove that. Try again.",
  loadFailed: "Couldn't load this event's updates.",
  discardTitle: "Throw this update away?",
  discardBody: "Nothing has been sent yet.",
  discard: "Throw away",
} as const;

/** A count as a whole number, never below 0; junk reads as 0. */
function whole(n: unknown): number {
  return typeof n === "number" && Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : 0;
}

/** "1 person", "23 people". */
export function peopleWords(n: number): string {
  const v = whole(n);
  return v === 1 ? "1 person" : `${v.toLocaleString("en-US")} people`;
}

/** Under the title: who gets it. `reach` is the server's number, never the card's going count (the sender is left out of it). */
export function goesToLine(reach: number): string {
  return `Goes to the ${peopleWords(reach)} who said Going.`;
}

/** Under the key: who it comes from. */
export function speakerLine(club: string): string {
  return `From ${club}. Your name isn't on it. They can't reply.`;
}

/** "2 updates left for this event.", from the second one on; null on the first, or with none left (UPDATE_COPY.limit says that). */
export function leftLine(left: number, limit: number): string | null {
  const v = whole(left);
  if (v < 1 || v >= whole(limit)) return null;
  return v === 1 ? "1 update left for this event." : `${v} updates left for this event.`;
}

/** The question, drawn in the sheet before it goes. */
export function confirmTitle(reach: number): string {
  return `Send this to ${peopleWords(reach)}?`;
}

/** The toast, with the number the server says it reached. */
export function sentToast(reached: number): string {
  return `Sent to ${peopleWords(reached)}`;
}

/** Whole campus days from `fromMs`'s day back to `ms`'s: 0 today, 1 yesterday. */
function daysAgo(ms: number, nowMs: number): number {
  return Math.round((Date.parse(campusDay(nowMs).key) - Date.parse(campusDay(ms).key)) / 86_400_000);
}

/** "Dec 3" of a day's "Thu, Dec 3". */
function monthDay(ms: number): string {
  return campusDay(ms).label.split(", ")[1] ?? "";
}

/** Under a sent update: "Sent Thu 4:10 PM to 23 people" (a week or more back: "Sent Dec 3, 4:10 PM to 23 people"). */
export function sentLine(createdAt: string, reached: number | undefined, nowMs: number): string {
  const to = reached === undefined ? "" : ` to ${peopleWords(reached)}`;
  const ms = Date.parse(createdAt);
  if (!Number.isFinite(ms)) return `Sent${to}`;
  const day = daysAgo(ms, nowMs) > 6 ? `${monthDay(ms)},` : campusShortDay(ms).split(" ")[0];
  return `Sent ${day} ${campusClock(ms)}${to}`;
}

/** The reader's heading: "Update from {Club}", or "Updates from {Club}" over more than one. */
export function updatesHeading(club: string, count: number): string {
  return `${count === 1 ? "Update" : "Updates"} from ${club}`;
}

/** Under each update a reader sees: "Today, 4:10 PM", "Yesterday, …", "Thu, …", then "Dec 3, …". */
export function readerWhen(createdAt: string, nowMs: number): string {
  const ms = Date.parse(createdAt);
  if (!Number.isFinite(ms)) return "";
  const ago = daysAgo(ms, nowMs);
  const day = ago <= 0 ? "Today" : ago === 1 ? "Yesterday" : ago > 6 ? monthDay(ms) : campusShortDay(ms).split(" ")[0];
  return `${day}, ${campusClock(ms)}`;
}

/**
 * A refused send, as the line under the field. The words typed and the same
 * id stay, so the next try can't send twice (`already_sent` is the one that
 * takes a new id: the old one went out with other words). `message` is vibeRequest's own
 * line (the filter's sentence, signed out, a rate limit), with
 * UPDATE_COPY.sendFailed as its fallback.
 */
export function sendFailureLine(code: string | null, message: string): string {
  if (code === "too_long") return UPDATE_COPY.tooLong;
  if (code === "event_ended") return UPDATE_COPY.ended;
  if (code === "already_sent") return UPDATE_COPY.alreadySent;
  return message || UPDATE_COPY.sendFailed;
}

/**
 * The id a draft is sent under, made here so a retry after a lost answer is
 * the same update. `randomUUID` needs a secure page; the rest is for a phone
 * on the dev server's plain address.
 */
export function newUpdateId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
