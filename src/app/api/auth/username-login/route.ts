import { createHmac } from "node:crypto";

import { NextResponse } from "next/server";

import {
  knownDeviceFrom,
  knownDeviceMatches,
  knownDeviceSetCookie,
  knownDeviceStamp,
  knownDeviceValue,
} from "@/lib/auth/known-device";
import { normalizePersonalEmail } from "@/lib/auth/personal-email";
import { normalizeSchoolEmail } from "@/lib/auth/school-email-domains";
import { isSigninId, typedUsername } from "@/lib/auth/signin-id";
import { noMatchLine } from "@/lib/auth/username-login-client";
import { recipientRateKey } from "@/lib/email/send-log-core";
import { clientNetworkCode, clientWideNetworkCode, rateLimit, type RateLimitResult } from "@/lib/rate-limit";
import { isSameOriginJson } from "@/lib/security/same-origin-json";
import { createSupabaseServiceClient, isSupabaseServiceConfigured } from "@/lib/supabase/service";

export const dynamic = "force-dynamic";

const TRY_AGAIN = "Something went wrong. Try again in a minute.";
const BUSY = "Log-in is busy right now. Try again in a few minutes.";
const TOO_MANY_FROM_NETWORK = "Too many tries from this network. Wait a few minutes, then try again.";
const TOO_MANY_FOR_ACCOUNT = "Too many tries for this account. Wait a few minutes, then try again.";

/** Every limit here counts in 5-minute windows. */
const WINDOW_SEC = 300;
/** 1. Tries from one network: an IPv4 address, or an IPv6 /64. */
const PER_NETWORK = 20;
/** 2. Wrong passwords from one IPv6 /48, which holds 65,536 /64s. */
const PER_WIDE_NETWORK = 100;
/** 3. Wrong passwords for what was typed (one @username, or one email), from every network together. */
const PER_TYPED = 30;
/** 4. Tries for what was typed from one network, right or wrong. */
const PER_ACCOUNT_ON_NETWORK = 8;
/** 5. Wrong passwords from one known device, wherever it is, before it counts like a new one. */
const PER_KNOWN_DEVICE = 10;
/** 6. Password comparisons in the database, for everyone together. */
const COMPARISONS = 3000;
const COMPARISONS_KEY = "username-login:comparisons";

function refuse(status: number, code: string, error: string, retryAfterSec?: number) {
  const headers: Record<string, string> = { "cache-control": "no-store" };
  if (retryAfterSec) headers["retry-after"] = String(Math.max(1, retryAfterSec));
  return NextResponse.json({ ok: false, code, error }, { status, headers });
}

/** A limit said no: 429 when its count is spent, 503 when it couldn't count. */
function refused(result: RateLimitResult, code: string, error: string) {
  return result.reason === "limited"
    ? refuse(429, code, error, result.retryAfterSec)
    : refuse(503, "unavailable", TRY_AGAIN);
}

type Account = { id: string; address: string };

/**
 * The account an identifier finds, and the address Supabase knows it by:
 * from its @username, or from a school or personal email it has confirmed,
 * for an account with a sign-in ID (src/lib/auth/signin-id.ts). An email
 * nobody has confirmed never finds one.
 */
async function findAccount(
  admin: ReturnType<typeof createSupabaseServiceClient>,
  identifier: string,
): Promise<Account | null> {
  const username = typedUsername(identifier);
  if (username) {
    const { data, error } = await admin.from("users").select("id, email").eq("handle", username).limit(2);
    if (error) throw new Error("lookup");
    const row = data?.length === 1 ? data[0] : null;
    return row && typeof row.id === "string" && typeof row.email === "string" && row.email
      ? { id: row.id, address: row.email }
      : null;
  }
  const school = normalizeSchoolEmail(identifier);
  const personal = normalizePersonalEmail(identifier);
  const [bySchool, byPersonal] = await Promise.all([
    school
      ? admin.from("users").select("id, email").eq("school_email", school).eq("school_verified", true).limit(2)
      : { data: [], error: null },
    personal
      ? admin
          .from("users")
          .select("id, email")
          .eq("personal_email", personal)
          .not("personal_email_verified_at", "is", null)
          .limit(2)
      : { data: [], error: null },
  ]);
  if (bySchool.error || byPersonal.error) throw new Error("lookup");
  const found = new Map<string, string>();
  for (const row of [...(bySchool.data ?? []), ...(byPersonal.data ?? [])]) {
    if (typeof row.id === "string" && isSigninId(row.email as string | null)) found.set(row.email as string, row.id);
  }
  if (found.size !== 1) return null;
  const [[address, id]] = [...found];
  return { id, address };
}

/**
 * Signs in with an @username, or a confirmed email on an account with a
 * sign-in ID, and a password. The database checks the password
 * (public.username_login_check, 20261202130000) and answers only yes or no.
 * On a yes, the answer is a one-time sign-in token, the same kind POST
 * /api/auth/start gives, and the browser trades it for its session itself
 * (username-login-client.ts). A wrong password and an account that isn't
 * there get the same answer, in about the same time: the database compares
 * a password either way, for an @username as for an email. The "didn't
 * match" line depends only on what was typed (noMatchLine).
 *
 * Limits, each over 5 minutes:
 *   1. each network (an IPv4 address or an IPv6 /64), every try;
 *   2. each IPv6 /48, wrong passwords only;
 *   3. what was typed (one @username, or one email), from every network
 *      together, wrong passwords only. It is keyed on the typed text, never
 *      on the account it finds, so an @username and each email have their
 *      own count and no answer depends on which account another identifier
 *      belongs to;
 *   4. what was typed, on each network, every try;
 *   6. every password comparison the database makes, for everyone together,
 *      so its work stays bounded. Over it the answer is "busy".
 * "Wrong passwords only": the try is counted before the check and given
 * back when the password was right or nothing was compared.
 *
 * 5. A device that signed in to this account before, here or when the
 * account was made (src/lib/auth/known-device.ts), with the password it has
 * now, skips 2 and 3, and 6 counts it but never refuses it, so its owner
 * gets in while someone else spends those counts. 1 and 4 still apply. It
 * has its own count of 10 wrong passwords, wherever its cookie is sent
 * from; after that it counts like a new device until the window ends. For
 * any other account, or after the password changes, the cookie changes
 * nothing.
 */
export async function POST(req: Request) {
  if (!isSameOriginJson(req)) return refuse(403, "bad_request", TRY_AGAIN);

  const perNetwork = await rateLimit(clientNetworkCode(req, "username-login-net"), {
    limit: PER_NETWORK,
    windowSec: WINDOW_SEC,
    failClosed: true,
  });
  if (!perNetwork.allowed) return refused(perNetwork, "too_many_network", TOO_MANY_FROM_NETWORK);

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return refuse(400, "bad_request", TRY_AGAIN);
  }
  const identifier = typeof body?.identifier === "string" ? body.identifier.trim().toLowerCase() : "";
  const password = typeof body?.password === "string" ? body.password : "";
  // No stored password holds a NUL, and the database can't take one.
  if (!identifier || identifier.length > 254 || !password || password.length > 200 || password.includes("\u0000")) {
    return refuse(401, "no_match", noMatchLine(identifier));
  }
  if (!isSupabaseServiceConfigured()) return refuse(503, "unavailable", TRY_AGAIN);

  // Per typed identifier and network together, so a stranger's wrong
  // guesses don't lock out the person whose account it is.
  const secret = process.env.SCHOOL_EMAIL_VERIFY_SECRET;
  const typed = typedUsername(identifier) ?? identifier;
  const who = recipientRateKey(typed, secret);
  const net = clientNetworkCode(req, "username-login-acct");
  const perAccountOnNetwork = await rateLimit(who && net ? `username-login:${who}:${net}` : null, {
    limit: PER_ACCOUNT_ON_NETWORK,
    windowSec: WINDOW_SEC,
    failClosed: true,
  });
  if (!perAccountOnNetwork.allowed) return refused(perAccountOnNetwork, "too_many_network", TOO_MANY_FROM_NETWORK);

  try {
    const admin = createSupabaseServiceClient();
    const account = await findAccount(admin, identifier);
    const address = account?.address ?? null;
    const nowSec = Math.floor(Date.now() / 1000);
    // The account's password stamp, read before the comparison, so a cookie
    // set below stops working after any later password change. Asked whether
    // or not an account was found, so both take as long.
    const stamp = await knownDeviceStamp(admin, account?.id ?? null, secret);
    const cookie = knownDeviceFrom(req);
    let knownDevice = account !== null && knownDeviceMatches(cookie, account.id, stamp, secret, nowSec);

    // Counts kept only for a wrong password. Giving back never throws.
    const held: string[] = [];
    const giveBack = async () => {
      await Promise.all(
        held.map(async (key) => {
          try {
            const back = await admin.rpc("rate_limit_refund", { p_key: key, p_window_seconds: WINDOW_SEC });
            if (back.error) console.error("[auth/username-login] give back", back.error.code ?? "");
          } catch {
            console.error("[auth/username-login] give back failed");
          }
        }),
      );
    };

    // A known device has its own small count of wrong passwords, kept on a
    // hash of its cookie, so copies of one cookie share it. Once it's spent,
    // the device counts like a new one until the window ends.
    if (knownDevice && cookie && secret) {
      const deviceKey = `username-login-dev:${createHmac("sha256", secret).update(`known-device-count|${cookie}`).digest("hex").slice(0, 32)}`;
      const perDevice = await rateLimit(deviceKey, { limit: PER_KNOWN_DEVICE, windowSec: WINDOW_SEC, failClosed: true });
      if (perDevice.allowed) held.push(deviceKey);
      else knownDevice = false;
    }

    if (!knownDevice) {
      const typedKey = `username-login-id:${who}`;
      const perTyped = await rateLimit(typedKey, { limit: PER_TYPED, windowSec: WINDOW_SEC, failClosed: true });
      if (!perTyped.allowed) return refused(perTyped, "too_many_account", TOO_MANY_FOR_ACCOUNT);
      held.push(typedKey);
      // Null on IPv4, which has no wider network to count.
      const wideNetwork = clientWideNetworkCode(req, "username-login-wide");
      if (wideNetwork !== null) {
        const perWide = await rateLimit(wideNetwork, { limit: PER_WIDE_NETWORK, windowSec: WINDOW_SEC, failClosed: true });
        if (!perWide.allowed) {
          await giveBack();
          return refused(perWide, "too_many_network", TOO_MANY_FROM_NETWORK);
        }
        held.push(wideNetwork);
      }
    }

    // Counted last, just before the database compares: nothing refused
    // above uses it up. A known device is counted too, and never refused.
    const comparisons = await rateLimit(COMPARISONS_KEY, {
      limit: COMPARISONS,
      windowSec: WINDOW_SEC,
      failClosed: true,
      hotKey: true,
    });
    if (!comparisons.allowed && !knownDevice) {
      await giveBack();
      return refuse(503, "busy", BUSY, comparisons.retryAfterSec);
    }

    // Asked even when no account was found: the check then compares the
    // password with one nobody knows, so both answers take as long.
    const checked = await admin.rpc("username_login_check", { p_sign_in: address, p_password: password });
    if (checked.error) {
      console.error("[auth/username-login] check", checked.error.code ?? "");
      await giveBack();
      return refuse(503, "unavailable", TRY_AGAIN);
    }
    if (checked.data !== true || !account || !address) return refuse(401, "no_match", noMatchLine(identifier));
    await giveBack();
    const link = await admin.auth.admin.generateLink({ type: "magiclink", email: address });
    const token = link.data?.properties?.hashed_token;
    // Only a sign-in link for the account that was checked: never one that
    // would make a new account.
    if (link.error || !token || link.data?.properties?.verification_type !== "magiclink") {
      console.error("[auth/username-login] token", link.error?.code ?? link.error?.status ?? "");
      return refuse(503, "unavailable", TRY_AGAIN);
    }
    const headers: Record<string, string> = { "cache-control": "no-store" };
    // Signed over the stamp read before the comparison.
    const device = knownDeviceValue(account.id, nowSec, stamp, secret);
    if (device) headers["set-cookie"] = knownDeviceSetCookie(device);
    return NextResponse.json({ ok: true, token }, { headers });
  } catch (err) {
    console.error("[auth/username-login]", err instanceof Error ? err.message : "failed");
    return refuse(503, "unavailable", TRY_AGAIN);
  }
}
