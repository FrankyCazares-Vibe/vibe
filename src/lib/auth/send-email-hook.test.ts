/**
 * Supabase's Send Email Hook (send-email-hook.ts): what each kind of event
 * sends and to whom, every answer it can give, that one event can only be
 * sent once, its time limit, and that nothing private is ever logged or
 * returned. send-email-hook-signature.test.ts has the signatures,
 * auth-emails.test.ts the words, resend-fetch.test.ts the request to Resend,
 * and src/app/api/hooks/send-email/route.test.ts the route itself.
 *
 * Run with:
 *   node --test src/lib/auth/send-email-hook.test.ts
 *
 * WHY THE RESOLVE HOOK: "server-only" is an empty module, and extensionless
 * imports find their .ts files. Everything else is real but `fetch`, which is
 * a stand-in for Resend, so nothing is sent. Every secret, code, hash and
 * address is made up.
 */

import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { test, type TestContext } from "node:test";

import { Resend } from "resend";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("send-email-hook.test.ts needs Node >= 22.15 (module.registerHooks)");
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") return { url: "data:text/javascript,", format: "module", shortCircuit: true };
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith(".") && !/\.[cm]?[jt]sx?$/.test(specifier)) return nextResolve(`${specifier}.ts`, context);
      throw err;
    }
  },
});

const specifier = "./send-email-hook.ts";
const {
  MAX_BODY_BYTES, MAX_FIRST_EVENT_BYTES, RESEND_LIMIT_MS, SILENT_ACTIONS,
  answerSendEmailHook, isFirstEvent, planHookEmails, resendIdempotencyKey,
} = (await import(specifier)) as typeof import("./send-email-hook");
const wordsSpecifier = "./auth-emails.ts";
const { noticeEmail, signUpCodeEmail } = (await import(wordsSpecifier)) as typeof import("./auth-emails");
const headerSpecifier = "../email/code-email-header.ts";
const { CODE_HEADER_ATTACHMENT } = (await import(headerSpecifier)) as typeof import("../email/code-email-header");

const KEY = randomBytes(32);
const OLD_KEY = randomBytes(60);
const asSecret = (key: Buffer) => `v1,whsec_${key.toString("base64")}`;
const API_KEY = "re_planted_api_key";
const FROM = "Vibe <hello@example.com>";
const ENV = {
  SEND_EMAIL_HOOK_SECRET: `${asSecret(KEY)}|${asSecret(OLD_KEY)}`,
  RESEND_API_KEY: API_KEY,
  RESEND_FROM: FROM,
};

const ME = "planted.person@example.com";
const NEW = "planted.new@example.com";
const CODE = "91827364";
const CODE_NEW = "46372819";
const HASH = "plantedhash1aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const HASH_NEW = "plantedhash2bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const LINK = "https://planted.example.com/somewhere";
const NAME = "Planted Name";

type Json = Record<string, unknown>;
type Event = { metadata: Json; user: Json; email_data: Json };

/** What the real server sends (v2.196.0), as seen in the end-to-end run. */
function event(action: string, over: { user?: Json; data?: Json } = {}): Event {
  return {
    metadata: { uuid: randomUUID(), time: "2026-11-30T21:00:00Z", name: "send-email", ip_address: "203.0.113.77" },
    user: {
      id: "11111111-1111-4111-8111-111111111111",
      aud: "authenticated",
      role: "",
      email: ME,
      phone: "",
      app_metadata: { provider: "email", providers: ["email"] },
      user_metadata: { full_name: NAME, access_code: "PLANTED-CODE", email: "other.planted@example.com" },
      identities: [{ identity_data: { email: "identity.planted@example.com" } }],
      is_anonymous: false,
      ...over.user,
    },
    email_data: {
      token: CODE,
      token_hash: HASH,
      redirect_to: LINK,
      email_action_type: action,
      site_url: LINK,
      token_new: "",
      token_hash_new: "",
      old_email: "old.planted@example.com",
      old_phone: "",
      provider: "",
      factor_type: "",
      ...over.data,
    },
  };
}
/** An email change with Secure email change on: the server fills in all four. */
const secureChange = (over: { user?: Json; data?: Json } = {}) =>
  event("email_change", {
    user: { new_email: NEW, ...over.user },
    data: { token_new: CODE_NEW, token_hash_new: HASH_NEW, ...over.data },
  });

const sent = (payload: unknown) => {
  const plan = planHookEmails(payload);
  assert.equal(plan.do, "send", JSON.stringify(plan));
  return plan as Extract<typeof plan, { do: "send" }>;
};

// ---------------------------------------------------------------------------
// What each event sends
// ---------------------------------------------------------------------------

test("sign-up: the code email with the picture, to the account's email only", () => {
  assert.deepEqual(sent(event("signup")), {
    do: "send",
    emails: [{ ...signUpCodeEmail(CODE), to: ME, picture: true }],
    event: ["signup", HASH],
  });
  // A new email on the account is for email_change only.
  assert.deepEqual(sent(event("signup", { user: { new_email: NEW } })).emails.map((e) => e.to), [ME]);
});

test("recovery and magic link: a notice that names the account's email, and no picture", () => {
  for (const [action, kind] of [["recovery", "recovery"], ["magiclink", "magic_link"]] as const) {
    assert.deepEqual(sent(event(action, { user: { new_email: NEW } })), {
      do: "send",
      emails: [{ ...noticeEmail(kind, ME), to: ME, picture: false }],
      event: [action, HASH],
    });
  }
});

test("email change with Secure email change ON: both emails, and both name only the new one", () => {
  const notice = { ...noticeEmail("email_change", NEW), picture: false };
  assert.deepEqual(sent(secureChange()), {
    do: "send",
    emails: [{ ...notice, to: ME }, { ...notice, to: NEW }],
    event: ["email_change", HASH, HASH_NEW],
  });
  for (const email of sent(secureChange()).emails) {
    assert.ok(!`${email.subject}${email.html}${email.text}`.includes(ME), "never the account's own email");
  }
});

test("email change with Secure email change OFF, or on an account with no email: only the new one", () => {
  const notice = { ...noticeEmail("email_change", NEW), picture: false };
  const expected = { do: "send", emails: [{ ...notice, to: NEW }], event: ["email_change", HASH, ""] };
  // Secure OFF: the server fills in only `token` and `token_hash`.
  assert.deepEqual(sent(event("email_change", { user: { new_email: NEW } })), expected);
  // A phone-only account, ON or OFF: the same, and `user.email` is empty.
  assert.deepEqual(sent(event("email_change", { user: { email: "", new_email: NEW } })), expected);
  assert.deepEqual(sent(event("email_change", { user: { email: null, new_email: NEW } })), expected);
  // The two fields left out altogether.
  const bare = event("email_change", { user: { new_email: NEW } });
  delete bare.email_data.token_new;
  delete bare.email_data.token_hash_new;
  assert.deepEqual(sent(bare), expected);
});

test("email change: one address never gets the same email twice, however it's typed", () => {
  for (const email of [NEW, NEW.toUpperCase(), "Planted.New@Example.com"]) {
    assert.deepEqual(sent(secureChange({ user: { email } })).emails.map((e) => e.to), [NEW]);
  }
  assert.equal(sent(secureChange()).emails.length, 2);
});

test("email change: HTML in the new address is refused as an address, so it's never in an email", () => {
  for (const new_email of ['<img src=x>@example.com', '"a"@example.com', "a<b@example.com", "Name <a@example.com>"]) {
    assert.deepEqual(planHookEmails(secureChange({ user: { new_email } })), { do: "refuse" });
  }
  // The characters an address can have are escaped in the HTML, and left alone in the text.
  const odd = "o'name&co@example.com";
  for (const { html, text } of sent(secureChange({ user: { new_email: odd } })).emails) {
    assert.ok(html.includes("make o&#39;name&amp;co@example.com the sign-in email"));
    assert.ok(!html.includes(odd) && text.includes(`make ${odd} the sign-in email`));
  }
});

test("email change: a payload that makes no sense is refused, not half sent", () => {
  for (const over of [
    { user: { new_email: "" } },
    { user: { new_email: null } },
    { user: { new_email: 7 } },
    { user: { email: "" } }, // both hashes, but nobody to send the second one to
    { user: { email: "not an address" } },
    { data: { token_new: "" } }, // the server fills in both or neither
    { data: { token_hash_new: "" } },
    { data: { token_hash_new: 7 } },
    { data: { token_new: ["1"] } },
    { data: { token_hash_new: "x".repeat(513) } },
    { data: { token_hash: "" } },
    { data: { token_hash: null } },
  ]) {
    assert.deepEqual(planHookEmails(secureChange(over)), { do: "refuse" }, JSON.stringify(over).slice(0, 80));
  }
});

test("a notice never holds a code, a hash, a link or any other user data", () => {
  for (const payload of [event("recovery"), event("magiclink"), secureChange(), event("email_change", { user: { new_email: NEW } })]) {
    for (const { subject, html, text } of sent(payload).emails) {
      const all = subject + html + text;
      for (const planted of [CODE, CODE_NEW, HASH, HASH_NEW, LINK, NAME, "PLANTED-CODE", "other.planted", "identity.planted", "old.planted", "203.0.113"]) {
        assert.ok(!all.includes(planted), planted);
      }
      assert.doesNotMatch(all, /https?:|www\.|href|<a\b|<img|src=/i);
    }
  }
  // And the code email has its code, and none of the rest.
  const { subject, html, text } = sent(event("signup")).emails[0];
  for (const part of [subject, html, text]) assert.equal(part.split(CODE).length, 2);
  for (const planted of [HASH, LINK, NAME, ME, "PLANTED-CODE"]) assert.ok(!(subject + html + text).includes(planted), planted);
});

test("a notice doesn't need a code, and works with any code", () => {
  for (const token of [undefined, null, "", "not digits", 12345678]) {
    assert.equal(sent(event("recovery", { data: { token } })).emails.length, 1);
  }
});

test("a sign-up code that isn't 6 to 10 digits is refused", () => {
  for (const token of ["000000", "1234567890"]) assert.ok(sent(event("signup", { data: { token } })).emails[0].html.includes(`>${token}</p>`));
  for (const token of ["", "12345", "12345678901", "1234 5678", "12345678\n", "<b>1</b>", "１２３４５６７８", 12345678, null, undefined, ["12345678"], {}]) {
    assert.deepEqual(planHookEmails(event("signup", { data: { token } })), { do: "refuse" }, JSON.stringify(token));
  }
});

test("an address has to be one plain address: no line break, list, name or anything odd", () => {
  for (const email of ["a@b.example", "first.last+tag@students.a-b.example", "o'name@example.com", "a_b-c@example.com", `${"x".repeat(243)}@example.com`]) {
    for (const action of ["signup", "recovery", "magiclink"]) {
      assert.deepEqual(sent(event(action, { user: { email } })).emails.map((e) => e.to), [email]);
    }
  }
  const bad: unknown[] = [
    "", " ", "nobody", "@example.com", "a@", "a@b", "a@@example.com", "a@example..com", "a@-example.com", "a@example.com.",
    "a@example.com\nBcc: b@example.com", "a@example.com\r\n", "\na@example.com", "a\u0000@example.com", "a b@example.com",
    "a@example.com,b@example.com", "a@example.com;b@example.com", "Name <a@example.com>", "<a@example.com>", '"a b"@example.com',
    "a@exämple.com", "a‮@example.com", `${"x".repeat(244)}@example.com`, 7, null, undefined, true, ["a@example.com"], { email: "a@example.com" },
  ];
  for (const email of bad) {
    for (const action of ["signup", "recovery", "magiclink"]) {
      assert.deepEqual(planHookEmails(event(action, { user: { email } })), { do: "refuse" }, `${action} ${JSON.stringify(email)}`);
    }
  }
  // The longest, worst-shaped text still takes no time.
  const started = performance.now();
  for (const email of [`a@${"a-".repeat(126)}`, `a@${"a.".repeat(126)}!`, `a@${"a".repeat(252)}!`, "a".repeat(255), `a@${"1-".repeat(5_000_000)}`]) {
    assert.deepEqual(planHookEmails(event("signup", { user: { email } })), { do: "refuse" });
  }
  assert.ok(performance.now() - started < 1000);
});

test("invite, reauthentication, every security notification and anything new: nothing is sent, with a fixed log line", () => {
  assert.deepEqual(
    [...SILENT_ACTIONS].sort(),
    [
      "email_changed_notification",
      "identity_linked_notification",
      "identity_unlinked_notification",
      "invite",
      "mfa_factor_enrolled_notification",
      "mfa_factor_unenrolled_notification",
      "password_changed_notification",
      "phone_changed_notification",
      "reauthentication",
    ],
    "every other type in the Auth server's internal/mailer",
  );
  for (const action of SILENT_ACTIONS) {
    assert.deepEqual(planHookEmails(event(action)), {
      do: "nothing",
      log: `[send-email-hook] ${action}: no Vibe email, nothing sent`,
    });
    // A notification has no code and no hash. It doesn't need them.
    assert.equal(planHookEmails(event(action, { user: { email: "" }, data: { token: "", token_hash: "" } })).do, "nothing");
  }
  // Nothing from the request is ever in the line, however the type is spelled.
  for (const action of ["SIGNUP", "signup ", "email", "constructor", "__proto__", "toString", "hasOwnProperty", `${ME}\nforged line`]) {
    assert.deepEqual(planHookEmails(event(action)), {
      do: "nothing",
      log: "[send-email-hook] an email type this code doesn't know: nothing sent",
    });
  }
});

test("a payload with missing, extra or wrong-type parts is refused or read safely, and never throws", () => {
  for (const payload of [undefined, null, 0, 7, "", "text", true, [], [event("signup")], {}, { user: {} }, { email_data: {} }]) {
    assert.deepEqual(planHookEmails(payload), { do: "refuse" }, JSON.stringify(payload));
  }
  const good = event("signup");
  for (const part of [null, undefined, "x", 7, [], [good.user], true]) {
    assert.deepEqual(planHookEmails({ ...good, user: part }), { do: "refuse" });
    assert.deepEqual(planHookEmails({ ...good, email_data: part }), { do: "refuse" });
  }
  for (const action of [undefined, null, "", 7, ["signup"], { toString: () => "signup" }]) {
    assert.deepEqual(planHookEmails(event("", { data: { email_action_type: action } })), { do: "refuse" });
  }
  for (const token_hash of [undefined, null, "", 7, [HASH], "x".repeat(513)]) {
    for (const action of ["signup", "recovery", "magiclink"]) {
      assert.deepEqual(planHookEmails(event(action, { data: { token_hash } })), { do: "refuse" });
    }
  }
  // Extra parts change nothing.
  const extra = { ...good, extra: [1, 2], user: { ...good.user, to: "x@example.com", cc: NEW }, email_data: { ...good.email_data, subject: "x", html: "<b>x</b>" } };
  assert.deepEqual(planHookEmails(extra), planHookEmails(good));
  // The old name for `email_data` in Supabase's documents isn't one the server sends.
  assert.deepEqual(planHookEmails({ user: good.user, email: good.email_data }), { do: "refuse" });
  const own = JSON.parse('{"__proto__":{"user":{"email":"a@example.com"},"email_data":{"email_action_type":"signup"}}}');
  assert.deepEqual(planHookEmails(own), { do: "refuse" });
});

// ---------------------------------------------------------------------------
// The key that stops repeats
// ---------------------------------------------------------------------------

test("the key: the same for every try of one event, and new for anything else", () => {
  const key = (over: { secret?: Buffer; event?: string[]; to?: string } = {}) =>
    resendIdempotencyKey(over.secret ?? KEY, over.event ?? ["signup", HASH], over.to ?? ME);
  assert.equal(key(), key());
  const different = [
    key(),
    key({ event: ["signup", HASH_NEW] }), // a new code
    key({ event: ["recovery", HASH] }),
    key({ event: ["email_change", HASH, ""] }),
    key({ event: ["email_change", HASH, HASH_NEW] }),
    key({ event: ["email_change", HASH_NEW, HASH] }),
    key({ event: ["email_change", HASH + HASH_NEW, ""] }), // the parts can't run together
    key({ event: ["email_change", HASH, HASH_NEW], to: NEW }),
    key({ to: NEW }),
    key({ secret: OLD_KEY }),
  ];
  assert.equal(new Set(different).size, different.length);
  for (const k of different) assert.match(k, /^vibe-auth-[0-9a-f]{64}$/, "well under Resend's 256 characters, and nothing readable");
});

test("the key can't be worked out from the hash alone, or mistaken for a signature", () => {
  const text = JSON.stringify(["signup", HASH, ME]);
  const label = "vibe send-email-hook idempotency v1|";
  const key = resendIdempotencyKey(KEY, ["signup", HASH], ME);
  assert.equal(key, `vibe-auth-${createHmac("sha256", KEY).update(label + text).digest("hex")}`);
  assert.notEqual(key, `vibe-auth-${createHmac("sha256", "").update(label + text).digest("hex")}`);
  // A signed text starts with the webhook-id, which has no spaces.
  assert.ok(label.split(".")[0].includes(" "));
});

// ---------------------------------------------------------------------------
// The whole request
// ---------------------------------------------------------------------------

type Call = { url: string; init: RequestInit; body: Json; key: string };
type FakeResend = (call: Call) => Response | Promise<Response>;
const took = () => Response.json({ id: "made-up" });

/** Everything written to the log during one test. */
function watchLog(t: TestContext): string[] {
  const lines: string[] = [];
  for (const level of ["log", "info", "warn", "error", "debug", "trace"] as const) {
    t.mock.method(console, level, (...args: unknown[]) => lines.push(args.map((a) => (a instanceof Error ? (a.stack ?? "") : String(a))).join(" ")));
  }
  return lines;
}

/** Stands in for Resend. Every request it gets is written down. */
function watchFetch(t: TestContext, answer: FakeResend = took): Call[] {
  const calls: Call[] = [];
  t.mock.method(globalThis, "fetch", async (url: string | URL | Request, init: RequestInit = {}) => {
    const call = { url: String(url), init, body: JSON.parse(String(init.body)) as Json, key: new Headers(init.headers).get("idempotency-key") ?? "" };
    calls.push(call);
    return answer(call);
  });
  return calls;
}

/** A request signed the way the Auth server signs one, with a new id and time each call. */
function signed(payload: unknown, over: { key?: Buffer; headers?: Record<string, string>; secondsAgo?: number } = {}): Request {
  const body = typeof payload === "string" ? payload : JSON.stringify(payload);
  const id = randomUUID();
  const time = String(Math.floor(Date.now() / 1000) - (over.secondsAgo ?? 0));
  const signature = createHmac("sha256", over.key ?? KEY).update(`${id}.${time}.${body}`).digest("base64");
  return new Request("https://www.example.com/api/hooks/send-email", {
    method: "POST",
    body,
    headers: {
      "content-type": "application/json",
      "webhook-id": id,
      "webhook-timestamp": time,
      "webhook-signature": `v1,${signature}`,
      ...over.headers,
    },
  });
}

const DONE = { status: 200, body: {} };
const NOT_SENT = { status: 500, body: { error: "not_sent" } };
const BAD_REQUEST = { status: 400, body: { error: "bad_request" } };
const BAD_SIGNATURE = { status: 401, body: { error: "bad_signature" } };
const TOO_LARGE = { status: 413, body: { error: "too_large" } };
const NOT_CONFIGURED = { status: 503, body: { error: "not_configured" } };

test("sign-up: one request to Resend, exactly what the installed SDK would send", async (t) => {
  const lines = watchLog(t);
  const calls = watchFetch(t);
  assert.deepEqual(await answerSendEmailHook(signed(event("signup")), ENV), DONE);
  assert.equal(calls.length, 1);
  const [call] = calls;
  assert.equal(call.url, "https://api.resend.com/emails");
  assert.equal(call.init.method, "POST");
  assert.equal(call.init.cache, "no-store");
  const headers = new Headers(call.init.headers);
  assert.equal(headers.get("authorization"), `Bearer ${API_KEY}`);
  assert.equal(headers.get("content-type"), "application/json");
  assert.equal(call.key, resendIdempotencyKey(KEY, ["signup", HASH], ME));
  assert.deepEqual(lines, [], "nothing to log when it works");

  const email = signUpCodeEmail(CODE);
  assert.deepEqual([call.body.from, call.body.to, call.body.subject], [FROM, [ME], `${CODE} is your Vibe code`]);
  // Including the picture. The SDK's own body, letter for letter.
  await new Resend("re_made_up").emails.send({ from: FROM, to: [ME], ...email, attachments: [CODE_HEADER_ATTACHMENT] });
  assert.equal(String(call.init.body), String(calls[1].init.body));
  assert.equal((call.body.attachments as Json[]).length, 1);
});

test("the notices go out with the same From line, and no picture", async (t) => {
  watchLog(t);
  const calls = watchFetch(t);
  for (const payload of [event("recovery"), event("magiclink"), secureChange()]) {
    assert.deepEqual(await answerSendEmailHook(signed(payload), ENV), DONE);
  }
  assert.deepEqual(calls.map((c) => c.body.to), [[ME], [ME], [ME], [NEW]]);
  for (const { body } of calls) {
    assert.deepEqual(Object.keys(body).sort(), ["from", "html", "subject", "text", "to"]);
    assert.equal(body.from, FROM);
  }
  assert.equal(new Set(calls.map((c) => c.key)).size, 4, "four emails, four keys");
});

test("the two email change notices are sent at the same time, under one time limit", async (t) => {
  watchLog(t);
  const limits: number[] = [];
  const realTimeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, "timeout", (ms: number) => {
    limits.push(ms);
    return realTimeout(ms);
  });
  let open = 0;
  let most = 0;
  const calls = watchFetch(t, async () => {
    open += 1;
    most = Math.max(most, open);
    await new Promise((resolve) => setTimeout(resolve, 30));
    open -= 1;
    return took();
  });
  assert.deepEqual(await answerSendEmailHook(signed(secureChange()), ENV), DONE);
  assert.equal(most, 2);
  assert.deepEqual(limits, [RESEND_LIMIT_MS]);
  assert.equal(calls[0].init.signal, calls[1].init.signal);
  assert.ok(calls[0].init.signal instanceof AbortSignal);
  assert.ok(RESEND_LIMIT_MS <= 2500, "at most half of the server's 5 seconds");
});

test("every try of one event has the same key and the same body, so Resend sends it once", async (t) => {
  watchLog(t);
  const calls = watchFetch(t);
  for (const payload of [event("signup"), event("recovery"), secureChange()]) {
    calls.length = 0;
    // Each try has a new webhook-id and time. The body is the same.
    const requests = [0, 2, 4].map((secondsAgo) => signed(payload, { secondsAgo }));
    assert.equal(new Set(requests.map((r) => r.headers.get("webhook-id"))).size, 3);
    for (const request of requests) assert.deepEqual(await answerSendEmailHook(request, ENV), DONE);
    const emails = calls.length / 3;
    assert.equal(emails, payload.email_data.email_action_type === "email_change" ? 2 : 1);
    for (let i = emails; i < calls.length; i += 1) {
      assert.equal(calls[i].key, calls[i % emails].key);
      assert.equal(String(calls[i].init.body), String(calls[i % emails].init.body));
    }
  }
});

test("a try signed with the old secret still has the same key", async (t) => {
  watchLog(t);
  const calls = watchFetch(t);
  const payload = event("signup");
  await answerSendEmailHook(signed(payload, { key: KEY }), ENV);
  await answerSendEmailHook(signed(payload, { key: OLD_KEY }), ENV);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].key, calls[1].key);
});

test("a new code is always a new email, even to the same person", async (t) => {
  watchLog(t);
  const calls = watchFetch(t);
  await answerSendEmailHook(signed(event("signup")), ENV);
  // A new code has a new hash. The same 8 digits by chance still wouldn't be held back.
  await answerSendEmailHook(signed(event("signup", { data: { token: CODE_NEW, token_hash: HASH_NEW } })), ENV);
  await answerSendEmailHook(signed(event("signup", { data: { token_hash: `${HASH}x` } })), ENV);
  assert.equal(new Set(calls.map((c) => c.key)).size, 3);
});

test("anything but a yes from Resend for EVERY email is a fixed error", async (t) => {
  const lines = watchLog(t);
  let reply: FakeResend = took;
  const calls = watchFetch(t, (call) => reply(call));
  // Each one quotes the address back, as Resend's errors can.
  const quote = (status: number, headers = {}) => () =>
    Response.json({ name: "validation_error", message: `refused for ${ME} and ${NEW}` }, { status, headers });
  for (const status of [400, 401, 403, 409, 422, 429, 500, 503]) {
    reply = quote(status, { "retry-after": "1" });
    for (const payload of [event("signup"), event("recovery"), secureChange()]) {
      calls.length = 0;
      lines.length = 0;
      assert.deepEqual(await answerSendEmailHook(signed(payload), ENV), NOT_SENT, String(status));
      assert.equal(calls.length, payload.email_data.email_action_type === "email_change" ? 2 : 1, "an answer is never tried again");
      assert.deepEqual(lines, ["[send-email-hook] Resend refused an email"]);
    }
  }
  // One of the two notices.
  for (const refused of [ME, NEW]) {
    reply = (call) => ((call.body.to as string[])[0] === refused ? quote(422)() : took());
    assert.deepEqual(await answerSendEmailHook(signed(secureChange()), ENV), NOT_SENT);
  }
});

test("a 200 that isn't Resend's own yes is an error, for either email", async (t) => {
  const lines = watchLog(t);
  let reply: FakeResend = took;
  const calls = watchFetch(t, (call) => reply(call));
  for (const body of ["<html>Down for maintenance</html>", "", '{"id":', JSON.stringify({ name: "application_error", message: `failed for ${ME}` })]) {
    calls.length = 0;
    lines.length = 0;
    reply = () => new Response(body, { status: 200 });
    assert.deepEqual(await answerSendEmailHook(signed(event("signup")), ENV), NOT_SENT, body);
    assert.equal(calls.length, 1, "an answer is never tried again");
    assert.deepEqual(lines, ["[send-email-hook] no real answer from Resend: the email was probably not sent"]);
    reply = (call) => ((call.body.to as string[])[0] === NEW ? new Response(body, { status: 200 }) : took());
    assert.deepEqual(await answerSendEmailHook(signed(secureChange()), ENV), NOT_SENT, body);
  }
});

test("a network failure, twice, is a fixed error, and what it says isn't repeated", async (t) => {
  const lines = watchLog(t);
  const calls = watchFetch(t, () => {
    throw new TypeError("fetch failed", { cause: new Error(`connect ECONNREFUSED for ${ME} with ${API_KEY}`) });
  });
  assert.deepEqual(await answerSendEmailHook(signed(event("signup")), ENV), NOT_SENT);
  assert.equal(calls.length, 2);
  assert.deepEqual(lines, ["[send-email-hook] no real answer from Resend: the email was probably not sent"]);
});

test("one dropped connection is tried again, with the same key, body and time limit, and the event still works", async (t) => {
  const lines = watchLog(t);
  const dropped = new Set<string>();
  const calls = watchFetch(t, ({ key }) => {
    if (dropped.has(key)) return took();
    dropped.add(key);
    throw new TypeError("fetch failed");
  });
  for (const payload of [event("signup"), event("recovery"), secureChange()]) {
    calls.length = 0;
    dropped.clear();
    assert.deepEqual(await answerSendEmailHook(signed(payload), ENV), DONE);
    const emails = payload.email_data.email_action_type === "email_change" ? 2 : 1;
    assert.equal(calls.length, emails * 2);
    assert.equal(dropped.size, emails);
    for (const key of dropped) {
      const [first, second] = calls.filter((call) => call.key === key);
      assert.equal(String(first.init.body), String(second.init.body));
      assert.equal(first.init.signal, second.init.signal);
    }
  }
  assert.deepEqual(lines, []);
});

test("when Resend hangs, the request is ended at the limit and the answer is a fixed error", async (t) => {
  const lines = watchLog(t);
  const realTimeout = AbortSignal.timeout.bind(AbortSignal);
  const asked: number[] = [];
  t.mock.method(AbortSignal, "timeout", (ms: number) => {
    asked.push(ms);
    return realTimeout(20); // the same thing, sooner
  });
  let ended = 0;
  watchFetch(t, ({ init }) =>
    new Promise<Response>((_resolve, reject) => {
      // What fetch does with a signal. The timer keeps Node awake until then.
      const awake = setTimeout(() => reject(new Error("never ended")), 5000);
      const stop = () => {
        clearTimeout(awake);
        ended += 1;
        reject(init.signal?.reason);
      };
      if (init.signal?.aborted) stop();
      else init.signal?.addEventListener("abort", stop);
    }),
  );
  assert.deepEqual(await answerSendEmailHook(signed(secureChange()), ENV), NOT_SENT);
  assert.equal(ended, 2, "both requests were ended");
  assert.deepEqual(asked, [RESEND_LIMIT_MS]);
  assert.deepEqual(lines, ["[send-email-hook] Resend ran out of time: the email may or may not have been sent"]);
});

test("a type with no Vibe email: 200, one fixed log line, and Resend isn't called", async (t) => {
  const lines = watchLog(t);
  const calls = watchFetch(t);
  for (const action of [...SILENT_ACTIONS, `${ME} made up`]) {
    assert.deepEqual(await answerSendEmailHook(signed(event(action)), ENV), DONE);
  }
  // It doesn't need Resend's settings either.
  assert.deepEqual(await answerSendEmailHook(signed(event("invite")), { SEND_EMAIL_HOOK_SECRET: asSecret(KEY) }), DONE);
  assert.equal(calls.length, 0);
  assert.equal(lines.length, SILENT_ACTIONS.length + 2);
  assert.ok(lines.every((line) => !line.includes(ME)));
});

test("OFF: with no real secret it answers 503 and doesn't even read the request", async (t) => {
  const lines = watchLog(t);
  const calls = watchFetch(t);
  const placeholder = /^SEND_EMAIL_HOOK_SECRET=(.*)$/m.exec(readFileSync(new URL("../../../.env.example", import.meta.url), "utf8"))?.[1];
  assert.ok(placeholder);
  for (const secret of [undefined, "", " ", placeholder, "v1,whsec_", asSecret(Buffer.alloc(32)), `${placeholder}|${placeholder}`]) {
    const request = signed(event("signup"));
    assert.deepEqual(await answerSendEmailHook(request, { ...ENV, SEND_EMAIL_HOOK_SECRET: secret }), NOT_CONFIGURED);
    assert.equal(request.bodyUsed, false);
  }
  assert.equal(calls.length, 0);
  assert.deepEqual(new Set(lines), new Set(["[send-email-hook] SEND_EMAIL_HOOK_SECRET is missing or isn't a real secret: nothing sent"]));
});

test("one bad part of the secret is pointed out, without showing it, and the good part still works", async (t) => {
  const lines = watchLog(t);
  watchFetch(t);
  const warning = "[send-email-hook] part of SEND_EMAIL_HOOK_SECRET isn't a real secret: that part is ignored";
  const refused = "[send-email-hook] signature check failed: refused";
  const bad = OLD_KEY.toString("base64");
  for (const part of ["planted-bad-part", `whsec_${bad}`, `v1,whsec_${bad.slice(0, -1)}`, `"v1,whsec_${bad}"`]) {
    for (const value of [`${part}|${asSecret(KEY)}`, `${asSecret(KEY)}|${part}`]) {
      const env = { ...ENV, SEND_EMAIL_HOOK_SECRET: value };
      lines.length = 0;
      assert.deepEqual(await answerSendEmailHook(signed(event("signup")), env), DONE);
      assert.deepEqual(lines, [warning]);
      // One unsigned request is enough to see it, before the hook goes on. So
      // is one signed with the bad part, as Supabase's would be.
      for (const request of [new Request("https://www.example.com/", { method: "POST" }), signed(event("signup"), { key: OLD_KEY })]) {
        lines.length = 0;
        assert.deepEqual(await answerSendEmailHook(request, env), BAD_SIGNATURE);
        assert.deepEqual(lines, [warning, refused]);
      }
    }
  }
  // With two good parts there's nothing to point out.
  lines.length = 0;
  assert.deepEqual(await answerSendEmailHook(new Request("https://www.example.com/", { method: "POST" }), ENV), BAD_SIGNATURE);
  assert.deepEqual(lines, [refused]);
});

test("without Resend's settings, or with an unsafe address for it, nothing is sent", async (t) => {
  const lines = watchLog(t);
  const calls = watchFetch(t);
  for (const over of [
    { RESEND_API_KEY: undefined }, { RESEND_API_KEY: " " }, { RESEND_FROM: undefined }, { RESEND_FROM: "" },
    { RESEND_BASE_URL: "https://example.com" }, { RESEND_BASE_URL: "http://127.0.0.1:4000@example.com" },
  ]) {
    assert.deepEqual(await answerSendEmailHook(signed(event("signup")), { ...ENV, ...over }), NOT_CONFIGURED);
  }
  assert.equal(calls.length, 0);
  assert.deepEqual(new Set(lines), new Set(["[send-email-hook] RESEND_API_KEY, RESEND_FROM or RESEND_BASE_URL isn't usable: nothing sent"]));
  // On Vercel the stand-in address is ignored.
  assert.deepEqual(await answerSendEmailHook(signed(event("signup")), { ...ENV, VERCEL: "1", RESEND_BASE_URL: "https://example.com" }), DONE);
  assert.equal(calls[0].url, "https://api.resend.com/emails");
});

test("an unsigned or wrongly signed request: one fixed 401, and its JSON is never read", async (t) => {
  const lines = watchLog(t);
  const calls = watchFetch(t);
  const parsed = t.mock.method(JSON, "parse");
  const unsigned = (body: string | null) => new Request("https://www.example.com/api/hooks/send-email", { method: "POST", body });
  const requests = [
    unsigned(null), // what the checks before turning it on send
    unsigned("{}"),
    unsigned(`not JSON ${ME}`),
    signed(event("signup"), { key: randomBytes(32) }),
    signed(event("signup"), { secondsAgo: 301 }),
    signed(event("signup"), { secondsAgo: -302 }),
    signed(event("signup"), { headers: { "webhook-id": randomUUID() } }),
    signed(event("signup"), { headers: { "webhook-signature": "" } }),
    signed(event("signup"), { headers: { "webhook-signature": `v1,${"A".repeat(43)}=` } }),
    signed(event("signup"), { headers: { "webhook-signature": "x".repeat(10_000) } }),
    new Request(signed(event("signup")), { body: JSON.stringify(event("signup", { user: { email: NEW } })) }),
  ];
  const repeated = signed(event("signup"));
  repeated.headers.append("webhook-timestamp", repeated.headers.get("webhook-timestamp") ?? "");
  requests.push(repeated);
  for (const request of requests) assert.deepEqual(await answerSendEmailHook(request, ENV), BAD_SIGNATURE);
  assert.equal(parsed.mock.callCount(), 0);
  assert.equal(calls.length, 0);
  assert.deepEqual(new Set(lines), new Set(["[send-email-hook] signature check failed: refused"]));
});

test("the exact bytes are what's signed: a byte order mark or broken text added later is a 401, and signed ones are a 400", async (t) => {
  watchLog(t);
  const calls = watchFetch(t);
  const bytes = (...parts: Uint8Array[]) => Buffer.concat(parts);
  const text = (value: unknown) => Buffer.from(JSON.stringify(value));
  /** `body`, sent with headers that signed `signedBody`. */
  const raw = (body: Buffer, signedBody: Buffer) => {
    const headers = new Headers(signed(event("signup")).headers);
    const mac = createHmac("sha256", KEY).update(`${headers.get("webhook-id")}.${headers.get("webhook-timestamp")}.`).update(signedBody).digest("base64");
    headers.set("webhook-signature", `v1,${mac}`);
    return new Request("https://www.example.com/api/hooks/send-email", { method: "POST", headers, body: new Uint8Array(body) });
  };
  const plain = text(event("signup"));
  const withMark = bytes(Buffer.from([0xef, 0xbb, 0xbf]), plain);
  // U+FFFD is what reading broken text gives, so a lenient reader can't tell these two apart.
  const replaced = text({ ...event("signup"), note: "\ufffd" });
  const at = replaced.indexOf(Buffer.from("\ufffd"));
  const broken = bytes(replaced.subarray(0, at), Buffer.from([0xff]), replaced.subarray(at + 3));
  assert.equal(new TextDecoder().decode(broken), new TextDecoder().decode(replaced));

  for (const [body, signedBody] of [[withMark, plain], [plain, withMark], [broken, replaced], [replaced, broken]]) {
    assert.deepEqual(await answerSendEmailHook(raw(body, signedBody), ENV), BAD_SIGNATURE);
  }
  for (const body of [withMark, broken, bytes(Buffer.from([0xff]), plain)]) {
    assert.deepEqual(await answerSendEmailHook(raw(body, body), ENV), BAD_REQUEST);
  }
  assert.equal(calls.length, 0);
  // Signed the same way, ordinary letters from any language are fine.
  const letters = text({ ...event("signup"), note: "Zoë Nguyễn 🎓 \ufffd \ufeff" });
  assert.deepEqual(await answerSendEmailHook(raw(letters, letters), ENV), DONE);
});

test("signed, but not an event: one fixed 400", async (t) => {
  const lines = watchLog(t);
  const calls = watchFetch(t);
  for (const body of ["", "not JSON", `{"user":`, "null", "[]", "7", '"text"', "{}", JSON.stringify(event("signup", { data: { token: "x" } }))]) {
    assert.deepEqual(await answerSendEmailHook(signed(body), ENV), BAD_REQUEST, body.slice(0, 20));
  }
  assert.equal(calls.length, 0);
  assert.deepEqual(new Set(lines), new Set(["[send-email-hook] the event isn't one this code can read: nothing sent"]));
});

test("over 64 KB: refused before it's read when it says its size, and after when it doesn't", async (t) => {
  const lines = watchLog(t);
  const calls = watchFetch(t);
  assert.equal(MAX_BODY_BYTES, 64 * 1024);
  const padded = (bytes: number) => {
    const body = JSON.stringify({ ...event("signup", { user: { confirmation_sent_at: "2026-11-30T21:00:00Z" } }), pad: "" });
    return `${body.slice(0, -2)}${"x".repeat(bytes - Buffer.byteLength(body))}"}`;
  };
  assert.equal(Buffer.byteLength(padded(MAX_BODY_BYTES)), MAX_BODY_BYTES);

  // It says how big it is.
  for (const says of [String(MAX_BODY_BYTES + 1), "999999999999", "1e99", "Infinity", "NaN", "12 apples", "5, 5"]) {
    const request = signed("{}", { headers: { "content-length": says } });
    assert.deepEqual(await answerSendEmailHook(request, ENV), TOO_LARGE, says);
    assert.equal(request.bodyUsed, false, "never read");
  }
  // It says nothing, or it lies.
  for (const headers of [{}, { "content-length": "2" }] as Record<string, string>[]) {
    const request = signed(padded(MAX_BODY_BYTES + 1), { headers });
    assert.deepEqual(await answerSendEmailHook(request, ENV), TOO_LARGE);
    assert.equal(request.bodyUsed, true);
  }
  // Bytes, not letters: 30,000 of these are 90,000 bytes.
  assert.deepEqual(await answerSendEmailHook(signed("€".repeat(30_000)), ENV), TOO_LARGE);
  assert.equal(calls.length, 0);
  assert.deepEqual(new Set(lines), new Set(["[send-email-hook] the request is too large: refused"]));
  // Exactly 64 KB is fine (after the first event).
  const largest = signed(padded(MAX_BODY_BYTES), { headers: { "content-length": String(MAX_BODY_BYTES) } });
  assert.deepEqual(await answerSendEmailHook(largest, ENV), DONE);
});

test("an account's first event can be 16 KB, so its later ones always have room under 64 KB", async (t) => {
  const lines = watchLog(t);
  const calls = watchFetch(t);
  assert.equal(MAX_FIRST_EVENT_BYTES, 16 * 1024);
  const sized = (payload: Event, bytes: number) => {
    const body = JSON.stringify({ ...payload, pad: "" });
    return signed(`${body.slice(0, -2)}${"x".repeat(bytes - Buffer.byteLength(body))}"}`);
  };
  const sentAt = { confirmation_sent_at: "2026-11-30T21:00:00Z" };

  // Supabase leaves the date out of the first event. Null or empty would mean the same.
  for (const user of [{}, { confirmation_sent_at: null }, { confirmation_sent_at: "" }]) {
    assert.equal(isFirstEvent(event("signup", { user })), true);
    assert.deepEqual(await answerSendEmailHook(sized(event("signup", { user }), MAX_FIRST_EVENT_BYTES), ENV), DONE);
    const before = calls.length;
    assert.deepEqual(await answerSendEmailHook(sized(event("signup", { user }), MAX_FIRST_EVENT_BYTES + 1), ENV), TOO_LARGE);
    assert.deepEqual(await answerSendEmailHook(sized(event("signup", { user }), MAX_BODY_BYTES), ENV), TOO_LARGE);
    assert.equal(calls.length, before, "nothing sent");
  }
  assert.deepEqual(lines, Array.from({ length: 6 }, () => "[send-email-hook] a new account's first event is too large: refused"));

  // Anyone's own details can say what they like. Only the account's own date counts.
  const claimed = event("signup", { user: { user_metadata: sentAt, identities: [{ identity_data: sentAt }] }, data: sentAt });
  assert.deepEqual(await answerSendEmailHook(sized({ ...claimed, ...sentAt } as Event, MAX_FIRST_EVENT_BYTES + 1), ENV), TOO_LARGE);

  // Every later event, and every other kind, still has the whole 64 KB.
  lines.length = 0;
  const later = [
    event("signup", { user: sentAt }), event("recovery"), event("magiclink"), secureChange(), event("invite"),
    event("recovery", { user: sentAt }), event("password_changed_notification"),
  ];
  for (const payload of later) {
    assert.equal(isFirstEvent(payload), false);
    assert.deepEqual(await answerSendEmailHook(sized(payload, MAX_BODY_BYTES), ENV), DONE, String(payload.email_data.email_action_type));
  }
  assert.ok(!lines.some((line) => line.includes("too large")));

  // What isn't an event is never a first event, and never throws.
  for (const payload of [undefined, null, 7, "signup", [], {}, { user: {} }, { user: {}, email_data: null }, { user: {}, email_data: ["signup"] }]) {
    assert.equal(isFirstEvent(payload), false, JSON.stringify(payload));
  }
  // With no account at all it's refused either way, as too big or as unreadable.
  assert.equal(planHookEmails({ email_data: { email_action_type: "signup" } }).do, "refuse");
});

test("a body that stops arriving is a fixed error, never a throw", async (t) => {
  const lines = watchLog(t);
  const calls = watchFetch(t);
  const body = new ReadableStream({
    pull(controller) {
      controller.error(new Error(`connection lost while reading ${ME}`));
    },
  });
  const request = new Request("https://www.example.com/", { method: "POST", body, duplex: "half" } as RequestInit);
  assert.deepEqual(await answerSendEmailHook(request, ENV), NOT_SENT);
  // A body someone else has already read is the same.
  const used = signed(event("signup"));
  await used.text();
  assert.deepEqual(await answerSendEmailHook(used, ENV), NOT_SENT);
  assert.equal(calls.length, 0);
  assert.deepEqual(new Set(lines), new Set(["[send-email-hook] the request couldn't be handled: nothing sent"]));
});

test("nothing planted is ever logged or returned", async (t) => {
  const lines = watchLog(t);
  const replies: FakeResend[] = [
    took,
    () => Response.json({ message: `refused for ${ME}, ${NEW} and ${CODE}` }, { status: 422 }),
    () => new Response(`<html>${ME} ${API_KEY}</html>`, { status: 502 }),
    () => {
      throw new Error(`lost ${ME} ${API_KEY} ${CODE} ${HASH}`);
    },
  ];
  let reply: FakeResend = took;
  watchFetch(t, (call) => reply(call));
  const keyText = [KEY, OLD_KEY].map((key) => key.toString("base64"));
  const signatures: string[] = [];
  const answers: string[] = [];
  const ask = async (request: Request, env: Record<string, string | undefined> = ENV) => {
    signatures.push((request.headers.get("webhook-signature") ?? "").slice(3), request.headers.get("webhook-id") ?? "");
    answers.push(JSON.stringify(await answerSendEmailHook(request, env)));
  };
  const payloads = () => [
    ...["signup", "recovery", "magiclink", ...SILENT_ACTIONS, `${ME} ${CODE}`].map((action) => event(action)),
    secureChange(),
    event("email_change", { user: { new_email: NEW } }),
    event("signup", { data: { token: `${CODE}x` } }),
    event("signup", { user: { email: `${ME}\nBcc: ${NEW}` } }),
  ];
  for (reply of replies) for (const payload of payloads()) await ask(signed(payload));
  for (const payload of payloads()) {
    await ask(signed(payload, { key: randomBytes(32) }));
    await ask(signed(payload), { ...ENV, SEND_EMAIL_HOOK_SECRET: `${asSecret(KEY).slice(0, 30)}` });
    await ask(signed(payload), { ...ENV, RESEND_FROM: "" });
  }
  await ask(signed(`not JSON ${ME} ${CODE}`));
  await ask(signed(`${ME} ${CODE}`.repeat(5000)));

  assert.ok(lines.length > 100 && answers.length > 100);
  const planted = [
    ME, NEW, "planted", CODE, CODE_NEW, HASH, HASH_NEW, LINK, NAME, "PLANTED", "203.0.113", API_KEY, FROM, "vibe-auth-",
    ...keyText, ...keyText.map((s) => s.slice(0, 12)), ...signatures.filter((s) => s.length > 10),
  ];
  for (const text of [...new Set(lines), ...new Set(answers)]) {
    for (const value of planted) assert.ok(!text.includes(value), `${value.slice(0, 12)}... is in: ${text.slice(0, 120)}`);
  }
  assert.ok([...new Set(lines)].every((line) => /^\[send-email-hook\] [\w :,'.]+$/.test(line)), "every line is one of ours");
  assert.ok(new Set(lines).size < 25 && new Set(answers).size === 6, "and there's a short, fixed list of both");
});

// ---------------------------------------------------------------------------
// Nothing slow, and nothing that could report a request
// ---------------------------------------------------------------------------

test("nothing in the way: no database, send log, limiter, SDK or Sentry, in any file it uses", () => {
  const read = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8");
  const imports = (file: string) =>
    [...read(file).matchAll(/^(?:import|(?:import|export)\b[^;]*?\bfrom) "([^"]+)";$/gm)].map((m) => m[1]).sort();
  assert.deepEqual(imports("send-email-hook.ts"), [
    "../email/code-email-header",
    "../email/resend-fetch",
    "./auth-emails",
    "./send-email-hook-signature",
    "node:crypto",
  ]);
  assert.deepEqual(imports("auth-emails.ts"), ["../email/code-email-html"]);
  assert.deepEqual(imports("send-email-hook-signature.ts"), ["node:crypto"]);
  assert.deepEqual(imports("../email/code-email-header.ts"), ["server-only"]);
  assert.deepEqual(imports("../email/code-email-html.ts"), []);
  // The one import: the guard that never sends to a sign-in ID, and its own pure rule.
  assert.deepEqual(imports("../email/resend-fetch.ts"), ["./recipient-guard"]);
  assert.deepEqual(imports("../email/recipient-guard.ts"), ["../auth/signin-id"]);
  assert.deepEqual(imports("signin-id.ts"), []);
  for (const file of [
    "send-email-hook.ts",
    "auth-emails.ts",
    "send-email-hook-signature.ts",
    "../email/resend-fetch.ts",
    "../email/recipient-guard.ts",
    "signin-id.ts",
  ]) {
    const code = read(file).replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "");
    assert.deepEqual(code.match(/\bimport\(|require\(|readFile|\bprocess\.|Sentry/g), null, file);
  }
  // Each log line is a fixed string, never built from a value.
  const logs = [...read("send-email-hook.ts").matchAll(/console\.\w+\((.*)\);/g)].map((m) => m[1]);
  assert.ok(logs.length >= 9);
  for (const arg of logs) assert.match(arg, /^(?:"[^"]*"|plan\.log|FAILURE_LOGS\[failure\])$/);
});
