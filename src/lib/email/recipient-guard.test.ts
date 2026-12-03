/**
 * No email ever goes to a sign-in ID (recipient-guard.ts), whoever asks:
 * the guard's rule, the two places that send (sendWithLog and postToResend),
 * and every sender resend-transactional.ts exports, each run for real with
 * the SDK and a stand-in `fetch` that counts. Nothing is sent anywhere.
 *
 * Run with:
 *   node --test src/lib/email/recipient-guard.test.ts
 *
 * WHY THE RESOLVE HOOK: "server-only" is an empty module, the send log is
 * the real sendWithLog with a stand-in store, and "@/..." and extensionless
 * imports find their .ts files.
 */

import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("recipient-guard.test.ts needs Node >= 22.15 (module.registerHooks)");

const SRC = new URL("../../", import.meta.url);
const CORE = new URL("lib/email/send-log-core.ts", SRC).href;
const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const STUBS: Record<string, string> = {
  "server-only": stub(""),
  // The real sendWithLog, with a store that only counts the rows it is given.
  "@/lib/email/send-log": stub(
    `import { sendWithLog } from ${JSON.stringify(CORE)};\n` +
      "export function sendLogged(kind, to, userId, send) {\n" +
      "  return sendWithLog({ kind, to, userId, secret: null, send, insert: async () => { globalThis.__rows += 1; } });\n" +
      "}",
  ),
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const found = STUBS[specifier];
    if (found) return { url: found, format: "module", shortCircuit: true };
    if (specifier.startsWith("@/")) return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC).href, context);
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith(".") && !/\.[cm]?[jt]sx?$/.test(specifier)) return nextResolve(`${specifier}.ts`, context);
      throw err;
    }
  },
});

const counters = globalThis as unknown as { __rows: number };
counters.__rows = 0;
process.env.RESEND_API_KEY = "re_made_up";
process.env.RESEND_FROM = "Vibe <hello@example.com>";

const guard = (await import("./recipient-guard.ts" as string)) as typeof import("./recipient-guard");
const core = (await import("./send-log-core.ts" as string)) as typeof import("./send-log-core");
const fetcher = (await import("./resend-fetch.ts" as string)) as typeof import("./resend-fetch");
const mail = (await import("./resend-transactional.ts" as string)) as typeof import("./resend-transactional");

/** A made-up sign-in ID: 32 hex characters at the sign-in domain. */
const SIGNIN_ID = `${"0123456789abcdef".repeat(2)}@signin.vibe.invalid`;

/** Runs `send` with `fetch` and `console.warn` counted; nothing leaves this process. */
async function watched(send: () => Promise<unknown>): Promise<{ fetches: number; warnings: string[]; error: unknown }> {
  const realFetch = globalThis.fetch;
  const realWarn = console.warn;
  let fetches = 0;
  const warnings: string[] = [];
  globalThis.fetch = async () => {
    fetches += 1;
    return Response.json({ id: "made-up" });
  };
  console.warn = (...args: unknown[]) => {
    warnings.push(args.map(String).join(" "));
  };
  let error: unknown = null;
  try {
    await send();
  } catch (err) {
    error = err;
  } finally {
    globalThis.fetch = realFetch;
    console.warn = realWarn;
  }
  return { fetches, warnings, error };
}

test("the rule: any address at the sign-in domain, however it's written; nothing else", () => {
  for (const to of [
    SIGNIN_ID,
    SIGNIN_ID.toUpperCase(),
    ` ${SIGNIN_ID} `,
    `${SIGNIN_ID}.`,
    `Someone <${SIGNIN_ID}>`,
    "x@signin.vibe.invalid",
    ["maya@example.com", SIGNIN_ID],
  ]) {
    assert.equal(guard.namesSigninId(to), true, JSON.stringify(to));
  }
  for (const to of [
    "maya@example.com",
    "maya@iu.edu",
    "maya@signin.vibe.invalid.example.com",
    "maya@vibe.invalid",
    "",
    null,
    undefined,
    42,
    [],
    ["maya@example.com"],
  ]) {
    assert.equal(guard.namesSigninId(to), false, JSON.stringify(to));
  }
});

test("sendWithLog: a sign-in ID is never sent, never logged to the table, and answers not sent", async () => {
  let sends = 0;
  let rows = 0;
  const seen = await watched(async () => {
    const outcome = await core.sendWithLog({
      kind: "password_reset",
      to: SIGNIN_ID,
      userId: null,
      secret: null,
      send: async () => {
        sends += 1;
        return { data: { id: "x" } };
      },
      insert: async () => {
        rows += 1;
      },
    });
    assert.deepEqual(outcome, { ok: false, errorCode: "not_sent", errorMessage: "not sent", httpStatus: null });
  });
  assert.equal(seen.error, null);
  assert.equal(sends, 0);
  assert.equal(rows, 0);
  assert.deepEqual(seen.warnings, [guard.SIGNIN_ID_NOT_SENT_LINE]);
  assert.ok(!guard.SIGNIN_ID_NOT_SENT_LINE.includes("@"), "the line never holds an address");
});

test("postToResend: a body to a sign-in ID never leaves", async () => {
  const seen = await watched(async () => {
    const result = await fetcher.postToResend({
      baseUrl: "http://127.0.0.1:9",
      apiKey: "re_made_up",
      idempotencyKey: "k",
      body: fetcher.resendBody({ from: "Vibe <hello@example.com>", to: SIGNIN_ID, subject: "s", html: "h", text: "t" }),
      signal: AbortSignal.timeout(1000),
    });
    assert.equal(result, "not_sent");
  });
  assert.equal(seen.fetches, 0);
  assert.deepEqual(seen.warnings, [guard.SIGNIN_ID_NOT_SENT_LINE]);
});

/** Every sender resend-transactional.ts exports, with made-up but valid arguments. */
const SENDERS: Record<string, (to: string) => Promise<void>> = {
  sendPasswordResetEmail: (to) => mail.sendPasswordResetEmail(to, "https://www.connectvibe.app/auth/update-password?token_hash=x&type=recovery"),
  sendSchoolVerificationEmail: (to) => mail.sendSchoolVerificationEmail(to, "https://www.connectvibe.app/x", "12345678"),
  sendPersonalEmailCodeEmail: (to) => mail.sendPersonalEmailCodeEmail(to, "123456"),
  sendSchoolCheckinEmail: (to) => mail.sendSchoolCheckinEmail(to, "12345678", "checkin", null),
  sendSigninHintEmail: (to) => mail.sendSigninHintEmail(to, "g•••@gmail.com"),
  sendWaitlistConfirmEmail: (to) => mail.sendWaitlistConfirmEmail(to, "https://www.connectvibe.app/c", "https://www.connectvibe.app/l"),
  sendWaitlistInviteEmail: (to) =>
    mail.sendWaitlistInviteEmail(
      to,
      "Maya",
      "VIBE-7KQ2-M9XD",
      "2026-12-15T05:00:00.000Z",
      "https://www.connectvibe.app/auth/signup",
      "https://www.connectvibe.app/m",
    ),
};

test("every exported sender is covered here", () => {
  const exported = Object.entries(mail)
    .filter(([, value]) => typeof value === "function")
    .map(([name]) => name)
    .sort();
  assert.deepEqual(exported, Object.keys(SENDERS).sort());
});

for (const [name, send] of Object.entries(SENDERS)) {
  test(`${name}: sends to a real address, and never to a sign-in ID`, async () => {
    // Control: the same call to a made-up inbox goes out once.
    const sent = await watched(() => send("maya.rod@example.com"));
    assert.equal(sent.error, null);
    assert.equal(sent.fetches, 1);

    counters.__rows = 0;
    const stopped = await watched(() => send(SIGNIN_ID));
    assert.equal(stopped.fetches, 0, "nothing reached the network");
    assert.equal(counters.__rows, 0, "no send-log row");
    assert.deepEqual(stopped.warnings, [guard.SIGNIN_ID_NOT_SENT_LINE]);
    assert.ok(stopped.error instanceof Error && stopped.error.message === "not sent", "the caller hears not sent");
  });
}
