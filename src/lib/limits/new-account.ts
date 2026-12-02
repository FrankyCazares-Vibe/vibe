/**
 * New accounts: the first 7 days (migration 20261202110000).
 *
 * The same for every account, with or without the school email check:
 *   - 60 follows a day. Following back someone who follows you doesn't count.
 *   - 10 new chats a day with people you're not connected with. A chat counts
 *     when its first text sends; chats with people who follow each other and
 *     replies to someone who asked you don't count.
 * Days end at midnight UTC.
 *
 * The database is the only counter (its triggers raise `new_follow_limit` and
 * `new_chat_limit`); the routes turn that answer into a 429 with the plain
 * line below. new-account.test.ts checks these numbers against the migration.
 *
 * No `server-only` and no `@/` imports, so `node --test` loads it directly.
 */

export const NEW_ACCOUNT_DAYS = 7;
export const FOLLOWS_A_DAY = 60;
export const NEW_CHATS_A_DAY = 10;

/** The two codes the database raises, and the 429 each one answers with. */
export type NewAccountLimitCode = "new_follow_limit" | "new_chat_limit";

export const NEW_ACCOUNT_LIMIT_LINES: Readonly<Record<NewAccountLimitCode, string>> = Object.freeze({
  new_follow_limit: "You've followed a lot of people today. You can follow more tomorrow.",
  new_chat_limit: `You've messaged ${NEW_CHATS_A_DAY} new people today. You can message more tomorrow.`,
});

const DAY_SEC = 86_400;

/** Seconds until the next midnight UTC, at least 1: the Retry-After of both limits. */
export function secondsUntilNextUtcDay(nowMs: number): number {
  const nowSec = Math.floor(nowMs / 1000);
  return Math.max(1, DAY_SEC - (nowSec % DAY_SEC));
}

/**
 * Which new-account limit a database error is, if any. PostgREST passes a
 * trigger's `raise exception using errcode = 'P0001', message = '<code>'`
 * through as `{ code: "P0001", message: "<code>" }`.
 */
export function newAccountLimitFrom(error: unknown): NewAccountLimitCode | null {
  if (!error || typeof error !== "object") return null;
  const { code, message } = error as { code?: unknown; message?: unknown };
  if (code !== "P0001" || typeof message !== "string") return null;
  const m = message.trim();
  return m === "new_follow_limit" || m === "new_chat_limit" ? m : null;
}
