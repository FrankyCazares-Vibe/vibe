import { NextResponse } from "next/server";

import { normalizePersonalEmail } from "@/lib/auth/personal-email";
import { normalizeSchoolEmail } from "@/lib/auth/school-email-domains";
import { isSigninId, typedUsername } from "@/lib/auth/signin-id";
import { recipientRateKey } from "@/lib/email/send-log-core";
import { clientNetworkCode, rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { isSameOriginJson } from "@/lib/security/same-origin-json";
import { createSupabaseServiceClient, isSupabaseServiceConfigured } from "@/lib/supabase/service";

export const dynamic = "force-dynamic";

function refuse(status: number, code: string, error: string) {
  return NextResponse.json({ ok: false, code, error }, { status, headers: { "cache-control": "no-store" } });
}

const TRY_AGAIN = "Something went wrong. Try again in a minute.";
const NO_MATCH = "That didn't match. Check your username and password.";

/**
 * The address Supabase knows this account by: from its @username, or from a
 * school or personal email it has confirmed, for an account with a sign-in ID
 * (src/lib/auth/signin-id.ts). An email nobody has confirmed never finds one.
 */
async function signInAddress(
  admin: ReturnType<typeof createSupabaseServiceClient>,
  identifier: string,
): Promise<string | null> {
  const username = typedUsername(identifier);
  if (username) {
    const { data, error } = await admin.from("users").select("email").eq("handle", username).limit(2);
    if (error) throw new Error("lookup");
    return data?.length === 1 ? (data[0].email as string | null) : null;
  }
  const school = normalizeSchoolEmail(identifier);
  const personal = normalizePersonalEmail(identifier);
  const [bySchool, byPersonal] = await Promise.all([
    school
      ? admin.from("users").select("email").eq("school_email", school).eq("school_verified", true).limit(2)
      : { data: [], error: null },
    personal
      ? admin
          .from("users")
          .select("email")
          .eq("personal_email", personal)
          .not("personal_email_verified_at", "is", null)
          .limit(2)
      : { data: [], error: null },
  ]);
  if (bySchool.error || byPersonal.error) throw new Error("lookup");
  const found = new Set(
    [...(bySchool.data ?? []), ...(byPersonal.data ?? [])]
      .map((row) => row.email as string | null)
      .filter((email): email is string => isSigninId(email)),
  );
  return found.size === 1 ? [...found][0] : null;
}

/**
 * Signs in with an @username, or a confirmed email on an account with a
 * sign-in ID, and a password. The database checks the password
 * (public.username_login_check, 20261202130000) and answers only yes or no.
 * On a yes, the answer is a one-time sign-in token, the same kind POST
 * /api/auth/start gives, and the browser trades it for its session itself
 * (username-login-client.ts). A wrong password and an account that isn't
 * there get the same answer, in about the same time: the database compares
 * a password either way. Each network, and each account on each network,
 * has its own limit, and there is no limit shared by everyone.
 */
export async function POST(req: Request) {
  if (!isSameOriginJson(req)) return refuse(403, "bad_request", TRY_AGAIN);

  const perNetwork = await rateLimit(clientNetworkCode(req, "username-login-net"), {
    limit: 20,
    windowSec: 300,
    failClosed: true,
  });
  if (!perNetwork.allowed) return tooManyRequests(perNetwork);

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
    return refuse(401, "no_match", NO_MATCH);
  }
  if (!isSupabaseServiceConfigured()) return refuse(503, "unavailable", TRY_AGAIN);

  // Per account and network together, so a stranger's wrong guesses don't
  // lock out the person whose account it is.
  const who = recipientRateKey(typedUsername(identifier) ?? identifier, process.env.SCHOOL_EMAIL_VERIFY_SECRET);
  const net = clientNetworkCode(req, "username-login-acct");
  const perAccount = await rateLimit(who && net ? `username-login:${who}:${net}` : null, {
    limit: 8,
    windowSec: 300,
    failClosed: true,
  });
  if (!perAccount.allowed) return tooManyRequests(perAccount);

  try {
    const admin = createSupabaseServiceClient();
    const address = await signInAddress(admin, identifier);
    // Asked even when no account was found: the check then compares the
    // password with one nobody knows, so both answers take as long.
    const checked = await admin.rpc("username_login_check", { p_sign_in: address, p_password: password });
    if (checked.error) {
      console.error("[auth/username-login] check", checked.error.code ?? "");
      return refuse(503, "unavailable", TRY_AGAIN);
    }
    if (checked.data !== true || !address) return refuse(401, "no_match", NO_MATCH);
    const link = await admin.auth.admin.generateLink({ type: "magiclink", email: address });
    const token = link.data?.properties?.hashed_token;
    // Only a sign-in link for the account that was checked: never one that
    // would make a new account.
    if (link.error || !token || link.data?.properties?.verification_type !== "magiclink") {
      console.error("[auth/username-login] token", link.error?.code ?? link.error?.status ?? "");
      return refuse(503, "unavailable", TRY_AGAIN);
    }
    return NextResponse.json({ ok: true, token }, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    console.error("[auth/username-login]", err instanceof Error ? err.message : "failed");
    return refuse(503, "unavailable", TRY_AGAIN);
  }
}
