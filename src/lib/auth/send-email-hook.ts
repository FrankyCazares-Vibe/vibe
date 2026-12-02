/**
 * Supabase's Send Email Hook: when it's ON in the Supabase dashboard, the
 * Auth server calls POST /api/hooks/send-email for every email it would have
 * sent, and the app sends it through Resend. Supabase's own emails can't
 * attach a file, and the sign-up email needs one (code-email-header.ts).
 *
 * OFF BY DEFAULT. Without a good SEND_EMAIL_HOOK_SECRET this answers 503 and
 * does nothing, and while the dashboard's hook is off nothing calls it.
 * handoffs/2026-11-30-code-email-look.md has the steps to turn it on and off.
 *
 * WHAT IT SENDS. The same emails Supabase sends today, from the same words
 * (auth-emails.ts):
 *   signup                the code, with the picture, to the account's email
 *   recovery, magiclink   the notice, to the account's email
 *   email_change          the notice, to both emails or only the new one
 *                         (emailChangeRecipients)
 *   anything else         nothing, and a fixed log line
 * The notices never get a code or a link. Of everything in the payload, only
 * the fields read below are used: never redirect_to, site_url, a name or any
 * other user data.
 *
 * THE FIVE SECONDS. Supabase gives up 5 seconds after its first try, all
 * tries included, and holds a database transaction open the whole time. The
 * person's request waits for it too. So Resend gets RESEND_LIMIT_MS at most,
 * even when a dropped connection is tried again (resend-fetch.ts). Two emails
 * go at the same time, and nothing else is waited on: no database write, no
 * send log, no rate limiter, no SDK.
 *
 * WHEN IT FAILS, the answer is an error with NO retry-after header, so
 * Supabase stops at once. (It tries a 429 or 503 again straight away, with no
 * wait, if that header is there.) What Supabase does then, read in v2.196.0
 * internal/api/mail.go and seen with the real server:
 *   - It throws the new code away and gives the person an error. The pages
 *     say a code from that try won't work (isNotSentError in
 *     email-link-errors.ts). A new sign-up is undone completely, so no
 *     half-made account is left and the person can sign up again. After
 *     "Send a new email", the code from the last email that worked still
 *     works, and the failure doesn't start a new wait before they can ask
 *     again.
 *   - The next try makes a new code, so it's a new email with a new key.
 *   - Every try counts toward its hourly email limit, failed ones too, since
 *     it checks that limit before it calls us. Trying again works only while
 *     the limit has room.
 * So 200 is only ever "Resend accepted every email". A 200 for one it didn't
 * take would save a code nobody was sent, and cancel the last one.
 *
 * STILL UNCERTAIN. After the time limit, Resend may have taken the email
 * anyway. A dropped connection is tried once more, which usually settles it,
 * but not if the second try fails too, or if Resend says no because it's
 * still taking the first. Then the email arrives with a code that was thrown
 * away and never works, and the person has also seen an error. If it was a
 * new sign-up, there's no account for "Send a new email" to send to, so they
 * have to sign up again. Otherwise the code before it still works, and the
 * next one they ask for will too. The same happens if our answer reaches
 * Supabase after its 5 seconds, for example after a slow cold start. And when
 * only one of two notices fails, the other has already gone out. Neither has
 * a code, and asking again sends both again.
 *
 * REPEATS. If the connection to us fails, Supabase waits 2 seconds and sends
 * the same event again, with a new id and time. resendIdempotencyKey is the
 * same for every try of one event, and so is the body, so Resend sends it
 * once. If the first try is still being sent, Resend refuses the second one
 * and this answers 500. That can also leave an email with a dead code.
 *
 * NEVER LOGGED, RETURNED OR REPORTED: the body, a header, an address, a code,
 * a hash or a secret. Every log line and answer is one of the fixed ones
 * below, and nothing is ever thrown, so nothing here reaches Sentry.
 */

import { createHmac } from "node:crypto";

import { CODE_HEADER_ATTACHMENT } from "../email/code-email-header";
import { postToResend, resendBaseUrl, resendBody, type ResendResult } from "../email/resend-fetch";
import { isSignUpCode, noticeEmail, signUpCodeEmail, type AuthEmail, type NoticeKind } from "./auth-emails";
import { isHookSignatureValid, readHookSecrets } from "./send-email-hook-signature";

/** Real events are a few KB. Anyone can post here, and the body is read before its signature can be checked. */
export const MAX_BODY_BYTES = 64 * 1024;

/**
 * The most an account's FIRST event can be. Its later events are always a
 * little bigger (the same account details and a few more dates), so the first
 * one has to leave plenty of room for them under MAX_BODY_BYTES.
 */
export const MAX_FIRST_EVENT_BYTES = 16 * 1024;

/**
 * Resend's whole turn: connecting, sending the picture and answering. Half of
 * Supabase's 5 seconds, which leaves the rest for a cold start and the trip
 * there and back.
 */
export const RESEND_LIMIT_MS = 2500;

// ---------------------------------------------------------------------------
// What one event asks for
// ---------------------------------------------------------------------------

export type HookEmail = AuthEmail & {
  to: string;
  /** The sign-up code has the picture. The notices never do. */
  picture: boolean;
};

export type HookPlan =
  /** `event` is what tells this event from every other: the action and its hashes. */
  | { do: "send"; emails: HookEmail[]; event: readonly string[] }
  | { do: "nothing"; log: string }
  | { do: "refuse" };

const REFUSE: HookPlan = { do: "refuse" };

/**
 * The other emails Supabase can ask for (v2.196.0 internal/mailer). Vibe has
 * no words for them: the app never invites or reauthenticates anyone, and
 * config.toml has the seven security notifications off. Check that production
 * does too before the hook goes on: it sends nothing for any of these, so one
 * that's on would stop without anyone being told.
 */
export const SILENT_ACTIONS = [
  "invite",
  "reauthentication",
  "password_changed_notification",
  "email_changed_notification",
  "phone_changed_notification",
  "identity_linked_notification",
  "identity_unlinked_notification",
  "mfa_factor_enrolled_notification",
  "mfa_factor_unenrolled_notification",
] as const;

/** Built once from our own list, so a log line never repeats anything from a request. */
const SILENT_LOGS: ReadonlyMap<string, string> = new Map(
  SILENT_ACTIONS.map((action) => [action, `[send-email-hook] ${action}: no Vibe email, nothing sent`]),
);
const UNKNOWN_LOG = "[send-email-hook] an email type this code doesn't know: nothing sent";

const NOTICE_FOR: Readonly<Record<string, NoticeKind | undefined>> = {
  recovery: "recovery",
  magiclink: "magic_link",
};

type Fields = Record<string, unknown>;

function fields(value: unknown): Fields | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Fields) : null;
}

const MAX_ADDRESS = 255;
/**
 * What the Auth server takes as an email (its own pattern and length), plus a
 * dot after the @. That leaves no room for a line break, a space, a comma, a
 * quote or a "<", so one value is always one plain address.
 */
const ADDRESS_RE =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/;

function address(value: unknown): string | null {
  return typeof value === "string" && value.length <= MAX_ADDRESS && ADDRESS_RE.test(value) ? value : null;
}

/** A hash only ever goes into the idempotency key, so its shape doesn't matter. */
function hash(value: unknown): string | null {
  return typeof value === "string" && value !== "" && value.length <= 512 ? value : null;
}

/**
 * Who an email change notice goes to, or null when the payload makes no sense.
 * From sendEmailChange and sendEmail in v2.196.0 internal/api/mail.go:
 *
 *   Secure email change ON, the account has an email: BOTH. The server makes
 *   a code for each address, and only then are `token_new` and
 *   `token_hash_new` filled in.
 *   Secure email change OFF: only the new address. Both fields are empty.
 *   No current email (a phone-only account), ON or OFF: only the new address.
 *   Both fields are empty, and so is `user.email`.
 *
 * So the two fields say which it is, and only whether they are empty is read.
 * (Their names are misleading: `token_hash_new` belongs to the CURRENT
 * address. It makes no difference here, since no code or hash is ever sent.)
 * This is who gets Supabase's own email today.
 */
function emailChangeRecipients(user: Fields, data: Fields): { to: string[]; newAddress: string } | null {
  const newAddress = address(user.new_email);
  const tokenNew = data.token_new ?? "";
  const tokenHashNew = data.token_hash_new ?? "";
  if (!newAddress || typeof tokenNew !== "string" || typeof tokenHashNew !== "string") return null;
  // The server fills in both or neither.
  if ((tokenNew === "") !== (tokenHashNew === "")) return null;
  if (tokenHashNew === "") return { to: [newAddress], newAddress };

  const current = address(user.email);
  if (!current) return null;
  // One inbox, however it's typed, gets one email.
  const same = current.toLowerCase() === newAddress.toLowerCase();
  return { to: same ? [newAddress] : [current, newAddress], newAddress };
}

/**
 * Is this the first event for a new account? Supabase fills in
 * `confirmation_sent_at` after the first sign-up email goes out, and undoes
 * the whole sign-up when that email is refused. Total: never throws.
 */
export function isFirstEvent(payload: unknown): boolean {
  const body = fields(payload);
  return fields(body?.email_data)?.email_action_type === "signup" && !fields(body?.user)?.confirmation_sent_at;
}

/** What to send for one event. Only ever called with a body whose signature was right. Total: never throws. */
export function planHookEmails(payload: unknown): HookPlan {
  const body = fields(payload);
  const user = fields(body?.user);
  const data = fields(body?.email_data);
  const action = data?.email_action_type;
  if (!user || !data || typeof action !== "string" || action === "") return REFUSE;

  const notice = Object.hasOwn(NOTICE_FOR, action) ? NOTICE_FOR[action] : undefined;
  if (action !== "signup" && action !== "email_change" && !notice) {
    return { do: "nothing", log: SILENT_LOGS.get(action) ?? UNKNOWN_LOG };
  }

  const tokenHash = hash(data.token_hash);
  if (!tokenHash) return REFUSE;

  if (action === "email_change") {
    const recipients = emailChangeRecipients(user, data);
    if (!recipients) return REFUSE;
    const tokenHashNew = data.token_hash_new ? hash(data.token_hash_new) : "";
    if (tokenHashNew === null) return REFUSE;
    const email = noticeEmail("email_change", recipients.newAddress);
    return {
      do: "send",
      emails: recipients.to.map((to) => ({ ...email, to, picture: false })),
      event: [action, tokenHash, tokenHashNew],
    };
  }

  const to = address(user.email);
  if (!to) return REFUSE;
  if (notice) {
    return { do: "send", emails: [{ ...noticeEmail(notice, to), to, picture: false }], event: [action, tokenHash] };
  }
  if (!isSignUpCode(data.token)) return REFUSE;
  return { do: "send", emails: [{ ...signUpCodeEmail(data.token), to, picture: true }], event: [action, tokenHash] };
}

// ---------------------------------------------------------------------------
// Sending it once
// ---------------------------------------------------------------------------

/** Keeps these keys apart from the hook's signatures, which use the same secret. A signed text can't start with it. */
const KEY_LABEL = "vibe send-email-hook idempotency v1|";

/**
 * Resend's Idempotency-Key for one email of one event: the same for every try
 * of that event, and new for a new code (new hashes) or another recipient.
 *
 * Keyed with the hook's secret rather than a plain hash, because Resend sees
 * it. A hash is made from the address and the code, and 8 digits can be
 * guessed in seconds, so a plain hash would give a notice's hidden code to
 * anyone who could read this key.
 */
export function resendIdempotencyKey(key: Buffer, event: readonly string[], to: string): string {
  const digest = createHmac("sha256", key).update(KEY_LABEL + JSON.stringify([...event, to]), "utf8").digest("hex");
  return `vibe-auth-${digest}`;
}

// ---------------------------------------------------------------------------
// The request
// ---------------------------------------------------------------------------

/** Every answer it can give. Supabase reads only the status, and stops at once on all but the first. */
const ANSWERS = {
  done: { status: 200, body: {} },
  badRequest: { status: 400, body: { error: "bad_request" } },
  badSignature: { status: 401, body: { error: "bad_signature" } },
  tooLarge: { status: 413, body: { error: "too_large" } },
  notSent: { status: 500, body: { error: "not_sent" } },
  notConfigured: { status: 503, body: { error: "not_configured" } },
} as const;

export type HookAnswer = (typeof ANSWERS)[keyof typeof ANSWERS];

/** "Refused" doesn't say "not sent": a 409 can mean Resend already has the email, or is still taking it. */
const FAILURE_LOGS: Record<Exclude<ResendResult, "accepted">, string> = {
  refused: "[send-email-hook] Resend refused an email",
  unreachable: "[send-email-hook] no real answer from Resend: the email was probably not sent",
  timeout: "[send-email-hook] Resend ran out of time: the email may or may not have been sent",
  not_sent: "[send-email-hook] an email to a sign-in ID was not sent",
};

/** The raw bytes, or null when there are too many. Checked before reading (what it says it is) and after (what it is). */
async function readBody(req: Request): Promise<Uint8Array | null> {
  const declared = req.headers.get("content-length");
  // Not `>`: a length that isn't a number has to be refused too.
  if (declared !== null && !(Number(declared) <= MAX_BODY_BYTES)) return null;
  const body = new Uint8Array(await req.arrayBuffer());
  return body.byteLength <= MAX_BODY_BYTES ? body : null;
}

/** The signed bytes as JSON, or undefined. Strict: bytes that aren't good UTF-8 JSON are never tidied up first. */
function parseJson(body: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(body));
  } catch {
    return undefined;
  }
}

async function answer(req: Request, env: Record<string, string | undefined>): Promise<HookAnswer> {
  const { keys, unusable } = readHookSecrets(env.SEND_EMAIL_HOOK_SECRET);
  if (keys.length === 0) {
    console.error("[send-email-hook] SEND_EMAIL_HOOK_SECRET is missing or isn't a real secret: nothing sent");
    return ANSWERS.notConfigured;
  }
  if (unusable > 0) {
    // Before the signature check, so one unsigned request shows it. With a
    // bad part next to a good one, every other answer looks normal.
    console.warn("[send-email-hook] part of SEND_EMAIL_HOOK_SECRET isn't a real secret: that part is ignored");
  }

  const body = await readBody(req);
  if (body === null) {
    console.error("[send-email-hook] the request is too large: refused");
    return ANSWERS.tooLarge;
  }

  const valid = isHookSignatureValid({
    keys,
    id: req.headers.get("webhook-id"),
    timestamp: req.headers.get("webhook-timestamp"),
    signature: req.headers.get("webhook-signature"),
    body,
    nowMs: Date.now(),
  });
  if (!valid) {
    // A burst of these means the two secrets don't match (and no sign-up
    // email is going out), or someone is knocking.
    console.warn("[send-email-hook] signature check failed: refused");
    return ANSWERS.badSignature;
  }

  const payload = parseJson(body);
  if (body.byteLength > MAX_FIRST_EVENT_BYTES && isFirstEvent(payload)) {
    console.error("[send-email-hook] a new account's first event is too large: refused");
    return ANSWERS.tooLarge;
  }
  const plan = planHookEmails(payload);
  if (plan.do === "refuse") {
    console.error("[send-email-hook] the event isn't one this code can read: nothing sent");
    return ANSWERS.badRequest;
  }
  if (plan.do === "nothing") {
    console.warn(plan.log);
    return ANSWERS.done;
  }

  const apiKey = env.RESEND_API_KEY?.trim();
  const from = env.RESEND_FROM?.trim();
  const baseUrl = resendBaseUrl(env);
  if (!apiKey || !from || !baseUrl) {
    console.error("[send-email-hook] RESEND_API_KEY, RESEND_FROM or RESEND_BASE_URL isn't usable: nothing sent");
    return ANSWERS.notConfigured;
  }

  // One limit for all of it, started once, so two emails can't take twice as long.
  const signal = AbortSignal.timeout(RESEND_LIMIT_MS);
  const results = await Promise.all(
    plan.emails.map(({ picture, ...email }) =>
      postToResend({
        baseUrl,
        apiKey,
        idempotencyKey: resendIdempotencyKey(keys[0], plan.event, email.to),
        body: resendBody({ from, ...email, ...(picture && { attachments: [CODE_HEADER_ATTACHMENT] }) }),
        signal,
      }),
    ),
  );
  const failures = new Set(results.filter((result) => result !== "accepted"));
  for (const failure of failures) console.error(FAILURE_LOGS[failure]);
  return failures.size === 0 ? ANSWERS.done : ANSWERS.notSent;
}

/** The whole of POST /api/hooks/send-email. Never throws. */
export async function answerSendEmailHook(
  req: Request,
  env: Record<string, string | undefined>,
): Promise<HookAnswer> {
  try {
    return await answer(req, env);
  } catch {
    // Such as a body that stopped arriving. The error itself could hold part
    // of the request, so it's never logged or passed on.
    console.error("[send-email-hook] the request couldn't be handled: nothing sent");
    return ANSWERS.notSent;
  }
}
