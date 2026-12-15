/**
 * Event updates: one short one-way text from the club to everyone who said
 * Going. The shapes and limits the route and the screens share. Pure, so client
 * code can import it; everything that reads the database is in
 * event-updates-server.ts.
 */

/** Characters in one update. The database holds the same line. */
export const EVENT_UPDATE_MAX = 280;

/** Updates per event, ever, shared by all its officers. A removed one counts. */
export const EVENT_UPDATE_LIMIT = 3;

export type EventUpdate = {
  id: string;
  body: string;
  created_at: string;
  /** How many people it was sent to. The club's officers only. */
  reached?: number;
};

/** GET /api/events/[id]/updates. Newest first, removed ones left out. */
export type EventUpdatesResponse = {
  ok: true;
  /** Empty for anybody who may not read them: never an error. */
  updates: EventUpdate[];
  /** Officers only: how many people an update would reach right now. */
  reach?: number;
  /** Officers only: how many updates this event has left. */
  left?: number;
  /** Officers only: EVENT_UPDATE_LIMIT, as the server holds it. */
  limit?: number;
};

/** POST /api/events/[id]/updates. The client makes the id, so a retry with the
 *  same one never sends twice. */
export type EventUpdateSendInput = { id: string; body: string };

export type EventUpdateSendResponse = {
  ok: true;
  reached: number;
  left: number;
};

/** The `code` a refused send carries, beside `error` (a sentence). 403 and 404
 *  may carry others or none. */
export type EventUpdateErrorCode =
  | "event_ended"
  | "limit"
  | "nobody"
  /** This id went out before, with other words: the new words were not sent. */
  | "already_sent"
  | "too_long"
  | "empty"
  | "content_blocked";

/** DELETE /api/events/[id]/updates/[updateId]. */
export type EventUpdateRemoveResponse = { ok: true };

/** The words as they are kept: one kind of line break, no space at the ends. */
export function cleanEventUpdateBody(raw: string): string {
  return raw.replace(/\r\n?/g, "\n").trim();
}

/** Counted the way the database counts (whole characters, so an emoji is one,
 *  where .length would say two). The counter on the composer uses this too. */
export function eventUpdateLength(body: string): number {
  return Array.from(cleanEventUpdateBody(body)).length;
}
