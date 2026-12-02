import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * A device that has signed in to an account before (POST
 * /api/auth/username-login). After a right password there, the server sets
 * an httpOnly cookie that names the account and when it was issued, signed
 * with a key made from SCHOOL_EMAIL_VERIFY_SECRET for this purpose only.
 *
 * On a later try from the same device, for the SAME account, the route
 * skips two limits: the count for what was typed and the ceiling on the
 * database's work. Every per-network limit still applies. For any other
 * account the cookie changes nothing. Logging out doesn't clear it: it
 * holds no session and signs nobody in.
 *
 * No secret (or a short one): no cookie is set and none is honoured.
 */
export const KNOWN_DEVICE_COOKIE = "vibe_known_device";
/** 90 days. */
export const KNOWN_DEVICE_MAX_AGE_SEC = 90 * 24 * 60 * 60;
/** Only the route that reads it gets it. */
export const KNOWN_DEVICE_PATH = "/api/auth/username-login";

const PURPOSE = "login-known-device-v1";
const MIN_SECRET_LENGTH = 16;
/** A cookie issued a little in the future is still fine: servers' clocks differ. */
const CLOCK_SKEW_SEC = 300;
const ACCOUNT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ISSUED = /^[0-9]{1,12}$/;

/** The signing key for this cookie, made from the secret and the purpose. Null without a usable secret. */
function deviceKey(secret: string | null | undefined): Buffer | null {
  const base = typeof secret === "string" ? secret.trim() : "";
  if (base.length < MIN_SECRET_LENGTH) return null;
  return createHmac("sha256", base).update(PURPOSE).digest();
}

function signature(key: Buffer, accountId: string, issuedAtSec: number): Buffer {
  return createHmac("sha256", key).update(`${accountId}.${issuedAtSec}`).digest();
}

/** The cookie's value: "<account id>.<issued, seconds>.<signature>". Null without a secret or a proper id. */
export function knownDeviceValue(
  accountId: string,
  issuedAtSec: number,
  secret: string | null | undefined,
): string | null {
  const key = deviceKey(secret);
  const id = typeof accountId === "string" ? accountId.toLowerCase() : "";
  if (!key || !ACCOUNT_ID.test(id) || !Number.isInteger(issuedAtSec) || issuedAtSec < 0) return null;
  return `${id}.${issuedAtSec}.${signature(key, id, issuedAtSec).toString("base64url")}`;
}

/** The account a cookie value names, when its signature holds and it is under 90 days old; else null. */
export function knownDeviceAccount(
  value: string | null | undefined,
  secret: string | null | undefined,
  nowSec: number = Math.floor(Date.now() / 1000),
): string | null {
  const key = deviceKey(secret);
  if (!key || typeof value !== "string" || value.length > 200) return null;
  const parts = value.split(".");
  if (parts.length !== 3) return null;
  const [id, issuedText, sig] = parts;
  if (!ACCOUNT_ID.test(id) || !ISSUED.test(issuedText)) return null;
  const issued = Number(issuedText);
  if (issued > nowSec + CLOCK_SKEW_SEC || nowSec - issued >= KNOWN_DEVICE_MAX_AGE_SEC) return null;
  const given = Buffer.from(sig, "base64url");
  const expected = signature(key, id, issued);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  return id;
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
