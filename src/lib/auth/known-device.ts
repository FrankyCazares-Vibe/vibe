import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * A device that has signed in to an account before. The server sets an
 * httpOnly cookie after a right password at POST /api/auth/username-login,
 * and when POST /api/auth/start makes the account.
 *
 * The value names nobody: it is when it was issued and a signature over the
 * account, that time and the account's password stamp
 * (public.known_device_stamp, 20261202130000), made with a key from
 * SCHOOL_EMAIL_VERIFY_SECRET for this purpose only. The stamp changes
 * whenever the password changes, so a cookie issued before a change gives
 * nothing after it.
 *
 * On a later try from that device, the route checks the cookie against the
 * account the typed identifier finds, with that account's stamp now. When it
 * holds, the try skips the count for what was typed and the IPv6 /48 count,
 * and the ceiling on the database's work counts it but never refuses it. The
 * per-network limits still apply. For any other account the cookie changes
 * nothing. A browser holds one: signing in to another account there replaces
 * it. Logging out doesn't clear it: it holds no session and signs nobody in.
 *
 * No secret (or a short one): no cookie is set and none is honoured.
 */
export const KNOWN_DEVICE_COOKIE = "vibe_known_device";
/** 90 days. */
export const KNOWN_DEVICE_MAX_AGE_SEC = 90 * 24 * 60 * 60;
/** Only the route that reads it gets it. */
export const KNOWN_DEVICE_PATH = "/api/auth/username-login";

const PURPOSE = "login-known-device-v2";
const MIN_SECRET_LENGTH = 16;
/** A cookie issued a little in the future is still fine: servers' clocks differ. */
const CLOCK_SKEW_SEC = 300;
const ACCOUNT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** What public.known_device_stamp answers: 32 hex characters. */
const STAMP = /^[0-9a-f]{32}$/;
/** "<issued, seconds>.<signature>". */
const VALUE = /^([0-9]{1,12})\.([A-Za-z0-9_-]{43})$/;

/** The signing key for this cookie, made from the secret and the purpose. Null without a usable secret. */
function deviceKey(secret: string | null | undefined): Buffer | null {
  const base = typeof secret === "string" ? secret.trim() : "";
  if (base.length < MIN_SECRET_LENGTH) return null;
  return createHmac("sha256", base).update(PURPOSE).digest();
}

function signature(key: Buffer, accountId: string, issuedAtSec: number, stamp: string): Buffer {
  return createHmac("sha256", key).update(`${accountId}|${issuedAtSec}|${stamp}`).digest();
}

/** True when the secret is long enough to sign and check the cookie. */
export function knownDeviceReady(secret: string | null | undefined): boolean {
  return deviceKey(secret) !== null;
}

/**
 * The cookie's value for `accountId`, issued at `issuedAtSec`, while its
 * password stamp is `stamp`: "<issued>.<signature>". Null without a secret,
 * a proper id or a stamp.
 */
export function knownDeviceValue(
  accountId: string,
  issuedAtSec: number,
  stamp: string | null | undefined,
  secret: string | null | undefined,
): string | null {
  const key = deviceKey(secret);
  const id = typeof accountId === "string" ? accountId.toLowerCase() : "";
  if (!key || !ACCOUNT_ID.test(id) || typeof stamp !== "string" || !STAMP.test(stamp)) return null;
  if (!Number.isInteger(issuedAtSec) || issuedAtSec < 0) return null;
  return `${issuedAtSec}.${signature(key, id, issuedAtSec, stamp).toString("base64url")}`;
}

/**
 * True when `value` was issued for `accountId` while its password stamp was
 * `stamp`, is under 90 days old and isn't dated ahead. Constant time.
 */
export function knownDeviceMatches(
  value: string | null | undefined,
  accountId: string | null | undefined,
  stamp: string | null | undefined,
  secret: string | null | undefined,
  nowSec: number = Math.floor(Date.now() / 1000),
): boolean {
  const key = deviceKey(secret);
  if (!key || typeof value !== "string" || typeof accountId !== "string" || typeof stamp !== "string") return false;
  const id = accountId.toLowerCase();
  if (!ACCOUNT_ID.test(id) || !STAMP.test(stamp)) return false;
  const parts = VALUE.exec(value);
  if (!parts) return false;
  const issued = Number(parts[1]);
  if (issued > nowSec + CLOCK_SKEW_SEC || nowSec - issued >= KNOWN_DEVICE_MAX_AGE_SEC) return false;
  const given = Buffer.from(parts[2], "base64url");
  const expected = signature(key, id, issued, stamp);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * The account's password stamp (public.known_device_stamp), or null: no
 * secret, no account, or the database couldn't say. Never throws.
 */
export async function knownDeviceStamp(
  admin: SupabaseClient,
  accountId: string | null,
  secret: string | null | undefined,
): Promise<string | null> {
  if (!knownDeviceReady(secret)) return null;
  try {
    const { data, error } = await admin.rpc("known_device_stamp", { p_account: accountId });
    if (error) {
      console.error("[auth/known-device] stamp", error.code ?? "");
      return null;
    }
    return typeof data === "string" && STAMP.test(data) ? data : null;
  } catch {
    console.error("[auth/known-device] stamp failed");
    return null;
  }
}

/** This request's cookie value, or null. */
export function knownDeviceFrom(req: Request): string | null {
  const header = req.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === KNOWN_DEVICE_COOKIE) return part.slice(eq + 1).trim();
  }
  return null;
}

/** The Set-Cookie line for a value from knownDeviceValue. */
export function knownDeviceSetCookie(value: string): string {
  return [
    `${KNOWN_DEVICE_COOKIE}=${value}`,
    `Path=${KNOWN_DEVICE_PATH}`,
    `Max-Age=${KNOWN_DEVICE_MAX_AGE_SEC}`,
    "HttpOnly",
    "Secure",
    "SameSite=Lax",
  ].join("; ");
}
