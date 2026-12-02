/**
 * Message requests (Dec 2, 2026; migration 20261202110000). The same rules
 * for every account, with or without the school email check.
 *
 * Two people are connected when each follows the other. A one-to-one chat
 * with someone you're not connected with starts as a request: you can send
 * one text, with no files, until they accept or reply. One open request per
 * person. After a decline you can't ask that person again for 30 days, but
 * they can still message you. That holds on every path: a new chat, a chat
 * from before, and a group chat. People can turn off new requests in
 * Settings; people they're connected with can still start a chat with them.
 *
 * The database holds every rule for one-to-one chats (dm_start, the triggers
 * on channel_members and messages). The group routes read declines with
 * `loadLiveDecline` below. This module is the app's side: the words, and how
 * a route reads the database's answers. No `server-only` and no `@/` imports,
 * so `node --test` loads it directly.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import type { ViewerInRoom } from "../chat/types";

/**
 * Where the signed-in sender stands in a chat (`dm_request_state`).
 * "unavailable": an empty request chat whose other person has since turned
 * off New message requests, so the first text can't go.
 */
export type RequestState = "first" | "waiting" | "unavailable" | "none";

/** How long a decline lasts, in days: dm_start, the message trigger, the daily purge and the group routes. */
export const DECLINE_DAYS = 30;

/** Under the message box while the one text is still to send. */
export const REQUEST_FIRST_LINE = "One text until they accept or reply.";
/** In place of the message box once it has gone (or was declined: the same words). */
export const REQUEST_WAITING_LINE = "You've sent your one text. You can send more once they accept or reply.";
/**
 * In place of the message box when the first text can't go: the same words
 * as the refused send (REFUSAL_SENTENCES.chat_unavailable in
 * src/lib/chat/types.ts; the test checks they match).
 */
export const REQUEST_UNAVAILABLE_LINE = "You can't message this person right now.";
/** The same warning on every request, whoever sent it. */
export const REQUEST_WARNING = "You're not connected. Check who this is before sharing anything.";
/** The link under Accept and Decline. It opens the chat's own Block and Report. */
export const BLOCK_OR_REPORT = "Block or report";
/** Asked before a decline. */
export const DECLINE_CONFIRM =
  "Decline this request? They can't ask again for 30 days. You can still message them, unless they've turned off New message requests.";

/** The request bar's line: "{Name} sent you a message request." and the warning. */
export function requestBarLine(name: string): string {
  const who = name.trim() || "Someone";
  return `${who} sent you a message request. ${REQUEST_WARNING}`;
}

/** The Settings switch. */
export const MESSAGE_REQUESTS_SWITCH = Object.freeze({
  title: "Messages",
  label: "New message requests",
  help: "When this is off, people you're not connected with can't start a chat with you or send you a request, even in a chat they started before you turned it off. The chats and requests you already have stay.",
});

/** Any answer from `dm_request_state` that isn't one of the other three is "none". */
export function asRequestState(value: unknown): RequestState {
  return value === "first" || value === "waiting" || value === "unavailable" ? value : "none";
}

/**
 * The thread read's `viewer` for a one-to-one chat, given the sender's
 * request state. "first" adds `request: "first"` (the screens hide the
 * paperclip and show REQUEST_FIRST_LINE). "waiting" turns the message box
 * off with REQUEST_WAITING_LINE. "unavailable" turns it off with
 * REQUEST_UNAVAILABLE_LINE; the phone view, the static messages page and the
 * small desktop chat all print `post_line` in its place. "none" is the
 * viewer as it was.
 */
export function viewerWithRequest(viewer: ViewerInRoom, state: RequestState): ViewerInRoom {
  if (state === "first") return { ...viewer, request: "first" };
  if (state === "waiting") {
    return { ...viewer, can_post: false, post_line: REQUEST_WAITING_LINE, request: "waiting" };
  }
  if (state === "unavailable") {
    return { ...viewer, can_post: false, post_line: REQUEST_UNAVAILABLE_LINE };
  }
  return viewer;
}

/** A missing table: PostgREST's PGRST205, or Postgres's 42P01. */
function isMissingTable(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: unknown }).code;
  return code === "PGRST205" || code === "42P01";
}

export type LiveDecline = { ok: true; declined: boolean } | { ok: false; error: unknown };

/**
 * Has any of `peerIds` declined a message request from `askerId` in the last
 * DECLINE_DAYS days? The group routes ask before they put anyone into a group
 * chat with the asker, so a decline holds there too. The answer says only
 * yes or no, never who.
 *
 * Reads the private `dm_requests` table, so it takes the SERVICE client. The
 * age is checked here, so a decline past its days that the daily purge hasn't
 * deleted yet doesn't count, as in dm_start. Without the table (the migration
 * isn't applied) nobody has declined. Any other error fails closed:
 * `{ ok: false }`, and the route answers 500.
 */
export async function loadLiveDecline(
  service: SupabaseClient,
  askerId: string,
  peerIds: string[],
  nowMs: number = Date.now(),
): Promise<LiveDecline> {
  if (peerIds.length === 0) return { ok: true, declined: false };
  try {
    const { data, error } = await service
      .from("dm_requests")
      .select("recipient_id, closed_at")
      .eq("sender_id", askerId)
      .eq("state", "declined")
      .in("recipient_id", peerIds);
    if (error) return isMissingTable(error) ? { ok: true, declined: false } : { ok: false, error };
    const since = nowMs - DECLINE_DAYS * 86_400_000;
    const rows = (data ?? []) as Array<{ closed_at?: unknown }>;
    const declined = rows.some((row) => {
      // A row without a readable time counts: fail closed.
      const at = typeof row?.closed_at === "string" ? Date.parse(row.closed_at) : NaN;
      return !Number.isFinite(at) || at > since;
    });
    return { ok: true, declined };
  } catch (error) {
    return { ok: false, error };
  }
}

/**
 * What the database refuses a send with, by its exact message.
 * `chat_unavailable`: the first text of a request to someone who has since
 * turned off New message requests (the chat was opened before, empty).
 */
export type SendRefusalCode = "request_one_text" | "request_text_only" | "chat_unavailable" | "new_chat_limit";

const SEND_REFUSALS: readonly SendRefusalCode[] = [
  "request_one_text",
  "request_text_only",
  "chat_unavailable",
  "new_chat_limit",
];

/**
 * A send the message trigger refused, or null. PostgREST passes the trigger's
 * `raise exception using errcode = 'P0001', message = '<code>'` through as
 * `{ code: "P0001", message: "<code>" }`. Read before any retry that looks for
 * a missing column: none of these words is one of those.
 */
export function sendRefusalFrom(error: unknown): SendRefusalCode | null {
  if (!error || typeof error !== "object") return null;
  const { code, message } = error as { code?: unknown; message?: unknown };
  if (code !== "P0001" || typeof message !== "string") return null;
  const m = message.trim() as SendRefusalCode;
  return SEND_REFUSALS.includes(m) ? m : null;
}

/** The HTTP status each refusal answers with. */
export const SEND_REFUSAL_STATUS: Readonly<Record<SendRefusalCode, number>> = Object.freeze({
  request_one_text: 409,
  request_text_only: 409,
  chat_unavailable: 403,
  new_chat_limit: 429,
});

/** `dm_start`'s answer. */
export type DmStartAnswer =
  | { ok: true; channel_id: string; created: boolean }
  | { ok: false; reason: "self" | "not_found" | "unavailable" | "new_chat_limit" | "bad_answer" };

/** Reads `dm_start`'s jsonb. Anything else is `bad_answer`, never a chat. */
export function dmStartAnswer(data: unknown): DmStartAnswer {
  if (!data || typeof data !== "object") return { ok: false, reason: "bad_answer" };
  const d = data as { ok?: unknown; channel_id?: unknown; created?: unknown; reason?: unknown };
  if (d.ok === true && typeof d.channel_id === "string" && d.channel_id.length > 0) {
    return { ok: true, channel_id: d.channel_id, created: d.created === true };
  }
  if (d.ok === false) {
    const r = d.reason;
    if (r === "self" || r === "not_found" || r === "unavailable" || r === "new_chat_limit") {
      return { ok: false, reason: r };
    }
  }
  return { ok: false, reason: "bad_answer" };
}

/**
 * The database has no such function yet (this file's migration isn't
 * applied): PostgREST's PGRST202, or Postgres's 42883. The routes then do
 * what they did before it.
 */
export function isMissingFunction(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: unknown }).code;
  return code === "PGRST202" || code === "42883";
}
