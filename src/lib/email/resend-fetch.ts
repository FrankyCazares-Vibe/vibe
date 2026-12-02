/**
 * One email to Resend's API, with a real time limit. Only the Send Email Hook
 * uses it (src/lib/auth/send-email-hook.ts). Every other email goes through
 * the Resend SDK (src/lib/resend.ts).
 *
 * Why not the SDK (6.26) here:
 * - It has no time limit, and Supabase waits 5 seconds in all. Its options
 *   don't offer an abort signal. One slipped in anyway would reach fetch
 *   today, but only by accident, so an update could drop it without notice.
 * - It answers a time limit and a lost connection with the same error.
 * - Outside production it prints Resend's whole error, which can hold an
 *   address. Nothing here logs or returns anything Resend says.
 * - It reads RESEND_BASE_URL everywhere, production included.
 *
 * The JSON uses the API's own names. send-email-hook.test.ts checks that the
 * installed SDK would send the same body.
 *
 * Pure: its one import (the sign-in ID guard) is pure too, so the node test
 * runner loads it.
 */

import { namesSigninId, SIGNIN_ID_NOT_SENT_LINE } from "./recipient-guard";

const RESEND_API = "https://api.resend.com";

/** A stand-in for Resend on this computer, as the hook's tests use. */
const LOCAL_STAND_IN = /^http:\/\/127\.0\.0\.1:\d{1,5}$/;

/**
 * Where emails go. On Vercel it's always Resend, whatever RESEND_BASE_URL
 * says: these requests carry the API key and live codes. Anywhere else a set
 * RESEND_BASE_URL must be a stand-in on this computer. Anything else gives
 * null and nothing is sent, so a typo in a test can't send real email.
 */
export function resendBaseUrl(env: Record<string, string | undefined>): string | null {
  if (env.VERCEL || env.VERCEL_ENV) return RESEND_API;
  const override = env.RESEND_BASE_URL?.trim();
  if (!override) return RESEND_API;
  return LOCAL_STAND_IN.test(override) ? override : null;
}

/** An attachment by the SDK's names, like CODE_HEADER_ATTACHMENT. */
export type ResendAttachment = { content: string; filename: string; contentType: string; contentId: string };

export type ResendEmail = {
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  attachments?: readonly ResendAttachment[];
};

/** The request body. The same email always gives exactly the same text. */
export function resendBody({ from, to, subject, html, text, attachments }: ResendEmail): string {
  return JSON.stringify({
    ...(attachments && {
      attachments: attachments.map((a) => ({
        content: a.content,
        filename: a.filename,
        content_type: a.contentType,
        content_id: a.contentId,
      })),
    }),
    from,
    html,
    subject,
    text,
    to: [to],
  });
}

/**
 * - "accepted": Resend took the email (or had already taken this one).
 * - "refused": Resend answered, and it wasn't a yes.
 * - "unreachable": no real answer. Either the connection failed on both
 *   tries, or whatever answered wasn't Resend's API. Resend usually never got
 *   the email, but a connection can also drop after it did.
 * - "timeout": `signal` ran out first. Resend may or may not have it.
 * - "not_sent": the email was to a sign-in ID (recipient-guard.ts), so it
 *   never left.
 */
export type ResendResult = "accepted" | "refused" | "unreachable" | "timeout" | "not_sent";

/** Resend's yes is always JSON with the new email's id. A web page or an empty reply isn't one, even with a 200. */
function hasEmailId(reply: string): boolean {
  try {
    const id = (JSON.parse(reply) as { id?: unknown } | null)?.id;
    return typeof id === "string" && id !== "";
  } catch {
    return false;
  }
}

/** The recipients of a `resendBody`, or null when the body can't be read. */
function bodyRecipients(body: string): unknown {
  try {
    return (JSON.parse(body) as { to?: unknown } | null)?.to ?? null;
  } catch {
    return null;
  }
}

/**
 * Never throws. A body to a sign-in ID is never sent (recipient-guard.ts):
 * "not_sent", with one fixed line logged. `signal` ends the request itself,
 * not just the wait for it, and is the one limit for everything here, the
 * second try included.
 *
 * If the connection fails, it tries once more, straight away. Connections are
 * kept open for the next email, and one that died while it was idle fails as
 * soon as it's used. The key makes the second try safe: if Resend already has
 * the email, it says yes again and doesn't send another. (If it's still
 * taking the first one, it says no.) An answer is never tried again. A
 * redirect isn't followed, so it counts as a failed connection.
 */
export async function postToResend(request: {
  baseUrl: string;
  apiKey: string;
  /** Resend sends one email per key (for 24 hours), and refuses the same key with a different body. */
  idempotencyKey: string;
  body: string;
  signal: AbortSignal;
}): Promise<ResendResult> {
  const { baseUrl, apiKey, idempotencyKey, body, signal } = request;
  if (namesSigninId(bodyRecipients(body))) {
    console.warn(SIGNIN_ID_NOT_SENT_LINE);
    return "not_sent";
  }
  const send = () =>
    fetch(`${baseUrl}/emails`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey,
        "User-Agent": "vibe-send-email-hook",
      },
      body,
      cache: "no-store",
      redirect: "error",
      signal,
    });
  try {
    const response = await send().catch((error: unknown) => {
      if (signal.aborted) throw error;
      return send();
    });
    // Always read to the end, so the same connection can carry the next email.
    const reply = await response.text().catch(() => null);
    if (!response.ok) return "refused";
    // Null: a yes whose last bytes never came. It's still a yes.
    return reply === null || hasEmailId(reply) ? "accepted" : "unreachable";
  } catch {
    return signal.aborted ? "timeout" : "unreachable";
  }
}
