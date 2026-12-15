/**
 * The Club log's words (Dec 7, 2026; design shots/L_Club_Log.png). PURE: a
 * row plus what was read live (names, a post's or message's current words)
 * in, `{ line, sub }` out. read.ts does the reading.
 *
 * The screen draws "<actor_label> <line>" with the actor in bold, and `sub`
 * under it:
 *   Casey changed an event’s time       “Thursday night run” · was 6 PM, now 7 PM
 *   Emery made Priya an officer          Treasurer
 *   Casey let 3 people join
 *   Emery deleted a post                 The words are gone. This line stays.
 *
 * Names: first name, else @handle. An officer whose account is gone is
 * "A former officer"; one the viewer can't see (a block either way, or a
 * restricted account) is "An officer"; a person done-to who is gone or unseen
 * is "someone".
 */

import { CAMPUS_TIME_ZONE } from "@/lib/push/event-notice";

import type { ClubLogKind, EventWhen, PageField } from "./kinds";

export const GONE = "The words are gone. This line stays.";
export const FORMER_OFFICER = "A former officer";
export const UNSEEN_OFFICER = "An officer";
export const SNIPPET_MAX = 80;

export type PersonRef = { name: string | null; handle: string | null };

/** A post's or Board message's state when the log is read. */
export type LiveSubject =
  | { state: "gone" }
  | { state: "here"; text: string | null; messageKind?: string | null };

export type WordsInput = {
  kind: ClubLogKind;
  count: number | null;
  detail: Record<string, unknown>;
  /** Null when the person behind target_user_id is gone or not to be shown. */
  target: PersonRef | null;
  /** For post_* and board_posted: the live subject, or null when not read. */
  subject: LiveSubject | null;
};

export type Words = { line: string; sub: string | null };

/** First name, else @handle, else null. */
export function personName(p: PersonRef | null | undefined): string | null {
  const first = p?.name?.trim().split(/\s+/)[0];
  if (first) return first;
  const handle = p?.handle?.trim();
  return handle ? `@${handle}` : null;
}

/** What the bold part says. `actorId` null = the account was deleted. */
export function actorLabel(actorId: string | null, actor: PersonRef | null): string {
  if (!actorId) return FORMER_OFFICER;
  return personName(actor) ?? UNSEEN_OFFICER;
}

/** One line, trimmed, at most `max` characters with "…". */
export function snippet(text: string | null | undefined, max = SNIPPET_MAX): string | null {
  const flat = (text ?? "").replace(/\s+/g, " ").trim();
  if (!flat) return null;
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max - 1).replace(/[\s.,;:!?·\-–—]+$/u, "");
  return `${cut}…`;
}

const quote = (s: string) => `“${s}”`;

function plural(n: number, one: string, many: string): string {
  return n === 1 ? `1 ${one}` : `${n} ${many}`;
}

/** "a, b and c". */
export function joinList(parts: readonly string[]): string {
  if (parts.length <= 1) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

const CLOCK = new Intl.DateTimeFormat("en-US", { timeZone: CAMPUS_TIME_ZONE, hour: "numeric", minute: "2-digit" });
const DAY = new Intl.DateTimeFormat("en-US", {
  timeZone: CAMPUS_TIME_ZONE,
  weekday: "short",
  month: "short",
  day: "numeric",
});

/** "6 PM", "6:30 PM" in campus time. */
export function clockText(iso: string): string {
  return CLOCK.format(Date.parse(iso)).replace(/ | /g, " ").replace(":00 ", " ");
}

const dayText = (iso: string) => DAY.format(Date.parse(iso)).replace(",", "");

/** "was 6 PM, now 7 PM"; the day is added when the two fall on different days. */
export function wasNowTime(was: EventWhen, now: EventWhen): string | null {
  if (was.starts_at && now.starts_at && was.starts_at !== now.starts_at) {
    const sameDay = dayText(was.starts_at) === dayText(now.starts_at);
    const at = (iso: string) => (sameDay ? clockText(iso) : `${dayText(iso)}, ${clockText(iso)}`);
    return `was ${at(was.starts_at)}, now ${at(now.starts_at)}`;
  }
  if (was.ends_at !== now.ends_at) {
    const end = (iso: string | null) => (iso ? clockText(iso) : "not set");
    return `ends: was ${end(was.ends_at)}, now ${end(now.ends_at)}`;
  }
  return null;
}

export function wasNowPlace(was: string | null, now: string | null): string {
  return `was ${was ?? "no place"}, now ${now ?? "no place"}`;
}

const PAGE_WORDS: Record<Exclude<PageField, "join">, string> = { name: "name", picture: "picture", words: "words" };

/** "changed the club’s name and picture", "changed who can join". */
export function pageLine(fields: readonly PageField[]): string {
  const own = fields.filter((f): f is Exclude<PageField, "join"> => f !== "join").map((f) => PAGE_WORDS[f]);
  const parts = own.length > 0 ? [`the club’s ${joinList(own)}`] : [];
  if (fields.includes("join")) parts.push("who can join");
  return parts.length > 0 ? `changed ${joinList(parts)}` : "changed the club’s page";
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/** The quoted words of a live post or Board message, or the GONE line. */
function liveSub(subject: LiveSubject | null): string | null {
  if (!subject) return null;
  if (subject.state === "gone") return GONE;
  const s = snippet(subject.text);
  if (s) return quote(s);
  if (subject.messageKind === "poll") return "A poll";
  if (subject.messageKind === "event_card") return "An event card";
  return null;
}

function eventChangedWords(detail: Record<string, unknown>): Words {
  const time = detail.time as { was?: EventWhen; now?: EventWhen } | undefined;
  const place = detail.place as { was?: string | null; now?: string | null } | undefined;
  const timeText = time?.was && time?.now ? wasNowTime(time.was, time.now) : null;
  const placeText = place ? wasNowPlace(place.was ?? null, place.now ?? null) : null;
  const both = Boolean(timeText && placeText);
  const what = both ? "time and place" : placeText ? "place" : "time";
  const title = str(detail.title);
  const parts = [
    title ? quote(title) : null,
    timeText ? (both ? `time ${timeText}` : timeText) : null,
    placeText ? (both ? `place ${placeText}` : placeText) : null,
  ].filter((p): p is string => Boolean(p));
  return { line: `changed an event’s ${what}`, sub: parts.length > 0 ? parts.join(" · ") : null };
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The verb phrase and its sub-line for one row. */
export function clubLogWords(input: WordsInput): Words {
  const { kind, detail } = input;
  const n = input.count && input.count > 0 ? input.count : 1;
  const title = str(detail.title);
  const titled = title ? quote(title) : null;
  const who = personName(input.target) ?? "someone";

  switch (kind) {
    case "post_posted":
      return { line: "posted to the page", sub: liveSub(input.subject) };
    case "post_edited":
      return { line: "edited a post", sub: liveSub(input.subject) };
    case "post_deleted":
      return { line: "deleted a post", sub: GONE };
    case "event_posted":
      return { line: "posted an event", sub: titled };
    case "event_changed":
      return eventChangedWords(detail);
    case "event_cancelled":
      return { line: detail.ended === true ? "deleted a past event" : "cancelled an event", sub: titled };
    case "checkin_started":
      return { line: "started check-in", sub: titled };
    case "checkin_marked":
      return { line: `marked ${plural(n, "person", "people")} as here`, sub: titled };
    // The event in the line itself, and never what the update said.
    case "event_update_sent":
      return { line: `sent an update about ${title ?? "an event"}`, sub: null };
    case "event_update_removed":
      return { line: `removed an update about ${title ?? "an event"}`, sub: null };
    case "board_posted":
      return { line: "posted to the Board", sub: liveSub(input.subject) };
    case "board_removed":
      return { line: "removed a message", sub: null };
    case "people_let_in":
      return { line: `let ${plural(n, "person", "people")} join`, sub: null };
    case "officer_made":
      return { line: `made ${who} an officer`, sub: title };
    case "title_changed":
      return { line: "changed a title", sub: `${capital(who)} · ${titled ?? "no title"}` };
    case "member_removed":
      return { line: "removed a member", sub: capital(who) };
    case "follower_removed":
      return { line: "removed a follower", sub: capital(who) };
    case "owner_changed":
      return { line: `made ${who} the owner`, sub: null };
    case "page_changed": {
      const fields = Array.isArray(detail.fields) ? (detail.fields as PageField[]) : [];
      return { line: pageLine(fields), sub: null };
    }
  }
}
