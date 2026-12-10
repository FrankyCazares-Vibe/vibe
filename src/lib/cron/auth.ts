/**
 * Is this request Vercel Cron? Vercel calls each path in vercel.json "crons"
 * with GET and, when the project has a `CRON_SECRET` environment variable,
 * the header `Authorization: Bearer <CRON_SECRET>`. Nothing else may run a
 * cron route.
 *
 * Fails closed: no secret, or one shorter than {@link CRON_SECRET_MIN_LENGTH}
 * (Vercel asks for a random string of at least 16 characters), refuses every
 * call, so an unset variable can never turn into "Bearer undefined" passing.
 * The comparison is on SHA-256 digests with timingSafeEqual, so it takes the
 * same time whatever the header holds. Only `node:crypto`, so the unit test
 * loads it directly.
 */

import { createHash, timingSafeEqual } from "node:crypto";

export const CRON_SECRET_MIN_LENGTH = 16;

/** "unconfigured" = the server has no usable CRON_SECRET (refused; worth a log line). */
export type CronAuthorization = "ok" | "denied" | "unconfigured";

export function cronAuthorization(
  header: string | null | undefined,
  secret: string | null | undefined,
): CronAuthorization {
  if (typeof secret !== "string" || secret.length < CRON_SECRET_MIN_LENGTH) return "unconfigured";
  if (typeof header !== "string" || header === "") return "denied";
  const got = createHash("sha256").update(header, "utf8").digest();
  const want = createHash("sha256").update(`Bearer ${secret}`, "utf8").digest();
  return timingSafeEqual(got, want) ? "ok" : "denied";
}

/**
 * The database's own drain token (20261210120000_event_reminders.sql): 32
 * random bytes made inside Postgres, kept in Vault as 'push_drain_token' and
 * checked there by public.push_drain_token_ok. pg_net sends it as
 * `Authorization: Bearer <64 lowercase hex>`.
 *
 * This only checks the SHAPE, so junk never reaches the database: exactly
 * "Bearer ", one space, then 64 characters of 0-9 a-f and nothing else.
 * Returns the token, or null for anything else. Whether the token is the
 * right one is decided only by push_drain_token_ok.
 */
export const DRAIN_TOKEN_HEADER = /^Bearer ([0-9a-f]{64})$/;

export function drainTokenFromHeader(header: string | null | undefined): string | null {
  if (typeof header !== "string") return null;
  const match = DRAIN_TOKEN_HEADER.exec(header);
  return match ? match[1] : null;
}
