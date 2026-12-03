import { randomBytes } from "node:crypto";

import { NextResponse } from "next/server";

import { knownDeviceSetCookie, knownDeviceStamp, knownDeviceValue } from "@/lib/auth/known-device";
import { newSchoolEmailRejection, newSchoolEmailSystem } from "@/lib/auth/new-school-email";
import { passwordLengthProblem } from "@/lib/auth/password-rules";
import { SIGNIN_ID_DOMAIN, typedUsername } from "@/lib/auth/signin-id";
import { isStartRefusal, startRefusalCopy, type StartRefusal } from "@/lib/auth/start-copy";
import { normalizeClubLinkCode } from "@/lib/club-links/code";
import { TERMS_METADATA_KEYS, TERMS_VERSION } from "@/lib/legal/terms";
import { tooShortForNewHandle, validateHandle } from "@/lib/profile/handle";
import { handleAvailability, isHandleTakenError } from "@/lib/profile/handle-hold";
import { clientNetworkCode, rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { isSameOriginJson } from "@/lib/security/same-origin-json";
import { createSupabaseServiceClient, isSupabaseServiceConfigured } from "@/lib/supabase/service";
import { formatAccessCode, readTypedAccessCode } from "@/lib/waitlist/access-code";
import { isSignupOpen } from "@/lib/waitlist/signup-open";

export const dynamic = "force-dynamic";

type Field = "email" | "username" | "password" | "agreed" | "code";

function refuse(status: number, code: string, error: string, field?: Field) {
  return NextResponse.json(
    { ok: false, code, error, ...(field ? { field } : {}) },
    { status, headers: { "cache-control": "no-store" } },
  );
}

const TRY_AGAIN = "Something went wrong. Try again in a minute.";

/** A code or club link said no: its own words, and the code box when it was the code. */
function refuseClaim(reason: StartRefusal) {
  return refuse(403, reason, startRefusalCopy(reason), reason.startsWith("access_code_") ? "code" : undefined);
}

/**
 * Makes an account with no emailed code (Franky, Dec 1, 2026: join first,
 * verify later). The typed school email is only a private note: the account
 * signs in with a random sign-in ID (src/lib/auth/signin-id.ts) and its
 * @username. The school email check still needs the emailed code, later.
 *
 * Answers with a one-time token for the new account, which the browser trades
 * for its session, so this route never sets a session cookie. It sets the
 * known-device cookie (src/lib/auth/known-device.ts), so the device the
 * account joined on counts as one that signed in. Nothing is left behind
 * when a step fails: what it claimed is given back (start_release) and the
 * account is deleted again.
 *
 * Codes and club links (`access_code`, `club_code`): Supabase's admin API
 * skips the sign-up gate, so the database asks the gate's own questions for
 * the new account (public.start_claim, 20261202100000). A club link holds
 * its place for this account, an invite code is used by it, and a shared
 * code takes a place for it in the same count the gate uses
 * (public.signup_code_claim, 20261202120000), all in the same step that
 * makes the account and never by the email that was typed. The account
 * itself never carries the code, so nothing counts it before that claim.
 * With sign-up closed, one of them must say yes; with it open, a link still
 * takes its place, and nothing else is needed.
 *
 * The username: taken, or held for 90 days after someone else let it go
 * (src/lib/profile/handle-hold.ts), reads as taken, both before the account
 * is made and when the database refuses it at the save.
 */
export async function POST(req: Request) {
  if (!isSameOriginJson(req)) return refuse(403, "bad_request", TRY_AGAIN);

  // Roomy, because a whole club table can share one campus network.
  const perNetwork = await rateLimit(clientNetworkCode(req, "start-net"), {
    limit: 60,
    windowSec: 600,
    failLocal: true,
  });
  if (!perNetwork.allowed) return tooManyRequests(perNetwork);

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return refuse(400, "bad_request", TRY_AGAIN);
  }
  const address = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const username = typeof body?.username === "string" ? typedUsername(body.username) : null;
  const password = typeof body?.password === "string" ? body.password : "";
  const typedCode = typeof body?.access_code === "string" ? body.access_code.trim().slice(0, 64) : "";
  const typedClub = typeof body?.club_code === "string" ? body.club_code.trim().slice(0, 64) : "";
  // The dev-only ?signup=closed: the database acts closed. Never in production.
  const probe = body?.probe === true && process.env.NODE_ENV !== "production";

  const rejected = newSchoolEmailRejection(address);
  const system = newSchoolEmailSystem(address);
  if (rejected || !system) {
    return refuse(400, "email", rejected?.error ?? "Use your IU or Purdue email.", "email");
  }
  const handle = validateHandle(username ?? "");
  if (!handle.ok || tooShortForNewHandle(handle.handle, null)) {
    return refuse(
      400,
      "username",
      handle.ok ? "Use at least 7 characters for your username." : handle.reason.replace("handle", "username").replace("Handle", "Username"),
      "username",
    );
  }
  const problem = passwordLengthProblem(password);
  if (problem) return refuse(400, "password", problem.message, "password");
  if (body.agreed !== true) {
    return refuse(400, "agreed", "Check the box to agree before you continue.", "agreed");
  }

  if (!isSupabaseServiceConfigured()) return refuse(503, "unavailable", TRY_AGAIN);
  const open = !probe && (await isSignupOpen());
  // A code or a link that can't be one is told now, before any account is
  // made. With sign-up open it isn't needed, so it's left out instead.
  const code = typedCode ? readTypedAccessCode(typedCode) : null;
  const club = typedClub ? normalizeClubLinkCode(typedClub) : null;
  if (!open) {
    if (typedClub && !club) return refuseClaim("club_link_invalid");
    if (!club && typedCode && !code) return refuseClaim("access_code_invalid");
    if (!club && !code) {
      return refuse(403, "closed", "Sign-up needs an access code right now. Reload the page to add yours.");
    }
  }

  const admin = createSupabaseServiceClient();
  // In use, or held for someone else: taken. A sign-up has no account yet.
  const free = await handleAvailability(admin, handle.handle, null);
  if (free === "failed") return refuse(503, "unavailable", TRY_AGAIN);
  if (free === "taken") {
    return refuse(409, "username_taken", "That username is taken. Try another.", "username");
  }

  const signinId = `${randomBytes(16).toString("hex")}@${SIGNIN_ID_DOMAIN}`;
  const made = await admin.auth.admin.createUser({
    email: signinId,
    password,
    // Marks the sign-in ID as usable, not the school email: it isn't an
    // inbox, so schoolSignInState never reads it as school proof.
    email_confirm: true,
    user_metadata: {
      [TERMS_METADATA_KEYS.version]: TERMS_VERSION,
      [TERMS_METADATA_KEYS.age]: true,
      // Never the access code: start_claim takes the place below, under the
      // code's lock, and an account carrying a code would be counted first.
    },
  });
  const userId = made.data?.user?.id;
  if (made.error || !userId) {
    if (made.error?.code === "weak_password") {
      return refuse(400, "password", "Choose a stronger password.", "password");
    }
    console.error("[auth/start] create", made.error?.code ?? made.error?.status ?? "");
    return refuse(503, "unavailable", TRY_AGAIN);
  }

  const undo = async () => {
    // What it claimed goes back first: deleting the account alone would take
    // a used invite's whole waitlist entry with it.
    const freed = await admin.rpc("start_release", { p_user: userId });
    if (freed.error) console.error("[auth/start] release", freed.error.code ?? "");
    const gone = await admin.auth.admin.deleteUser(userId);
    if (gone.error) console.error("[auth/start] undo", gone.error.code ?? gone.error.status ?? "");
  };

  try {
    const saved = await admin
      .from("users")
      .update({ handle: handle.handle, school_system: system, open_access: true })
      .eq("id", userId)
      .select("id, terms_version")
      .maybeSingle();
    if (saved.error || !saved.data) {
      await undo();
      // Taken a moment ago, or held (the database's username_held).
      if (isHandleTakenError(saved.error)) {
        return refuse(409, "username_taken", "That username is taken. Try another.", "username");
      }
      console.error("[auth/start] save", saved.error?.code ?? "no row");
      return refuse(503, "unavailable", TRY_AGAIN);
    }
    const note = await admin.from("typed_school_emails").insert({ user_id: userId, address });
    if (note.error) {
      await undo();
      console.error("[auth/start] note", note.error.code ?? "");
      return refuse(503, "unavailable", TRY_AGAIN);
    }
    // The gate's questions, for this account (20261202100000).
    const claim = await admin.rpc("start_claim", {
      p_user: userId,
      p_access_code: code && !club ? formatAccessCode(code) : null,
      p_club_code: club,
      p_probe: probe,
    });
    const said = claim.data as { ok?: unknown; why?: unknown } | null;
    if (claim.error || !said || said.ok !== true) {
      await undo();
      if (!claim.error && isStartRefusal(said?.why)) return refuseClaim(said.why);
      console.error("[auth/start] claim", claim.error?.code ?? String(said?.why ?? "no answer"));
      return refuse(503, "unavailable", TRY_AGAIN);
    }
    const link = await admin.auth.admin.generateLink({ type: "magiclink", email: signinId });
    const token = link.data?.properties?.hashed_token;
    if (link.error || !token) {
      await undo();
      console.error("[auth/start] token", link.error?.code ?? "");
      return refuse(503, "unavailable", TRY_AGAIN);
    }
    const headers: Record<string, string> = { "cache-control": "no-store" };
    // Without it the account still works: this device just isn't known yet.
    const secret = process.env.SCHOOL_EMAIL_VERIFY_SECRET;
    const device = knownDeviceValue(userId, Math.floor(Date.now() / 1000), await knownDeviceStamp(admin, userId, secret), secret);
    if (device) headers["set-cookie"] = knownDeviceSetCookie(device);
    return NextResponse.json({ ok: true, token }, { headers });
  } catch (err) {
    await undo();
    console.error("[auth/start]", err instanceof Error ? err.name : "failed");
    return refuse(503, "unavailable", TRY_AGAIN);
  }
}
