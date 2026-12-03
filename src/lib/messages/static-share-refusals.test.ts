/**
 * Sharing into a chat says why a send was refused, in the server's own words
 * (message requests, Dec 2, 2026).
 *
 * - public/html/profile.html, "Send via Vibe" on the share-profile sheet
 *   (`// share-send:start` … `end`): both requests go through the static
 *   `window.vibeRequest`, so `chat_unavailable`, `new_chat_limit` and a
 *   request's text rules reach the toast through the shared failure copy
 *   (public/html/_persistence.js), not "Could not send".
 * - public/html/_sharePicker.js, the desktop "Send to" sheet for posts
 *   (`// refusal-line:start` … `end`): a refusal a retry won't change, such
 *   as `request_text_only` for a post shared into a new request, shows the
 *   server's sentence even when some chats did get the post.
 * - src/components/mobile/SharePostSheet.tsx reads the same sentences from
 *   REFUSAL_SENTENCES.
 *
 * Neither static file keeps a copy of a refusal sentence: the words live in
 * src/lib/chat/types.ts and come over the wire.
 *
 * This file runs the real `vibeRequest` from _persistence.js against a fake
 * fetch answering with the routes' real refusal bodies (`refusalBody`).
 *
 * Run with:
 *   node --test src/lib/messages/static-share-refusals.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("static-share-refusals.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../", import.meta.url);
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context);
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith(".") && !/\.[cm]?[jt]sx?$/.test(specifier)) return nextResolve(`${specifier}.ts`, context);
      throw err;
    }
  },
});

const { REFUSAL_SENTENCES, refusalBody } = await import("../chat/types");
type RefusalCode = keyof typeof REFUSAL_SENTENCES;

const REPO_ROOT = new URL("../../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, REPO_ROOT), "utf8");
const profileHtml = read("public/html/profile.html");
const picker = read("public/html/_sharePicker.js");
const persistence = read("public/html/_persistence.js");
const sheet = read("src/components/mobile/SharePostSheet.tsx");

function between(text: string, start: string, end: string, file: string): string {
  assert.equal(text.split(start).length - 1, 1, `${start} must appear once in ${file}`);
  assert.equal(text.split(end).length - 1, 1, `${end} must appear once in ${file}`);
  const a = text.indexOf(start);
  const b = text.indexOf(end);
  assert.ok(b > a, `${end} comes before ${start} in ${file}`);
  return text.slice(a + start.length, b);
}

// ── The static vibeRequest, for real ─────────────────────────────────────

type Reply = { status: number; body?: unknown; headers?: Record<string, string> } | "network";
type Toast = { message: string; tone?: string };

/** vibeFeedbackInit from _persistence.js, run against `replies` (one per request, in order). */
function staticWindow(replies: Reply[]) {
  const start = "(function vibeFeedbackInit() {";
  const a = persistence.indexOf(start);
  assert.ok(a >= 0, "_persistence.js has vibeFeedbackInit");
  const b = persistence.indexOf("\n})();", a);
  const init = persistence.slice(a, b + "\n})();".length);
  const calls: Array<{ url: string; method: string; body: unknown }> = [];
  const toasts: Toast[] = [];
  const win: Record<string, unknown> = {};
  const fakeFetch = async (url: string, initArg: { method?: string; body?: string }) => {
    calls.push({ url, method: initArg.method ?? "GET", body: initArg.body ? JSON.parse(initArg.body) : null });
    const reply = replies.shift();
    if (!reply) throw new Error(`no reply left for ${url}`);
    if (reply === "network") throw new TypeError("Failed to fetch");
    return new Response(reply.body === undefined ? "" : JSON.stringify(reply.body), {
      status: reply.status,
      headers: { "content-type": "application/json", ...(reply.headers ?? {}) },
    });
  };
  new Function("window", "fetch", "Headers", "_vibeInStoreApp", "_vibeTopHere", init)(
    win,
    fakeFetch,
    Headers,
    () => false,
    () => "/profile",
  );
  // The toast itself is DOM; what it was asked to say is what matters here.
  win.vibeToast = (message: string, opts?: { tone?: string }) => toasts.push({ message, tone: opts?.tone });
  return { win, calls, toasts };
}

// ── profile.html: "Send via Vibe" ────────────────────────────────────────

// The row's Send starts as the shared set's line (vb-btn--secondary, Dec 2,
// 2026); `attrs` holds aria-busy while the send runs.
type Btn = {
  disabled: boolean;
  textContent: string;
  classes: string[];
  attrs: Record<string, string>;
  classList: { add: (c: string) => void; remove: (c: string) => void };
  setAttribute: (name: string, value: string) => void;
  removeAttribute: (name: string) => void;
};
const button = (): Btn => {
  const b: Btn = {
    disabled: false,
    textContent: "Send",
    classes: ["vb-btn--secondary"],
    attrs: {},
    classList: { add: (c) => b.classes.push(c), remove: (c) => { b.classes = b.classes.filter((x) => x !== c); } },
    setAttribute: (name, value) => { b.attrs[name] = value; },
    removeAttribute: (name) => { delete b.attrs[name]; },
  };
  return b;
};

const sendSource = between(profileHtml, "// share-send:start", "// share-send:end", "profile.html");

async function shareProfile(replies: Reply[]) {
  const { win, calls, toasts } = staticWindow(replies);
  const recipientSent = new Set<string>();
  const sendShareTo = new Function(
    "window",
    "shareTarget",
    "profileUrlFor",
    "recipientSent",
    `${sendSource}\nreturn sendShareTo;`,
  )(win, { handle: "made_up_two", name: "Made Up" }, (h: string) => `http://127.0.0.1/profile/${h}`, recipientSent) as (
    handle: string,
    userId: string,
    btn: Btn,
  ) => Promise<void>;
  const btn = button();
  await sendShareTo("made_up_three", "user-3", btn);
  return { btn, calls, toasts, recipientSent };
}

const CHANNEL = { status: 200, body: { ok: true, channel_id: "00000000-0000-4000-8000-00000000c4a7" } };

test("profile share: a chat that can't start says so in the server's words", async () => {
  const r = await shareProfile([{ status: 403, body: refusalBody("chat_unavailable") }]);
  assert.deepEqual(r.toasts, [{ message: REFUSAL_SENTENCES.chat_unavailable, tone: "error" }]);
  assert.equal(r.calls.length, 1, "no message is sent without a chat");
  assert.deepEqual(r.calls[0], { url: "/api/me/threads", method: "POST", body: { handle: "made_up_three" } });
  assert.equal(r.btn.textContent, "Send");
  assert.equal(r.btn.disabled, false);
  assert.equal(r.btn.attrs["aria-busy"], undefined, "no longer busy");
  assert.deepEqual(r.btn.classes, ["vb-btn--secondary"], "still the line");
  assert.equal(r.recipientSent.size, 0);
});

test("profile share: the new-account day limit shows its own sentence, from either step", async () => {
  const limit = { status: 429, body: refusalBody("new_chat_limit"), headers: { "retry-after": "40000" } };
  for (const replies of [[limit], [CHANNEL, limit]] as Reply[][]) {
    const r = await shareProfile(replies);
    assert.deepEqual(r.toasts, [{ message: REFUSAL_SENTENCES.new_chat_limit, tone: "error" }]);
    assert.equal(r.btn.textContent, "Send");
  }
});

test("profile share: a message request's text rules show their sentences", async () => {
  for (const code of ["request_text_only", "request_one_text"] as RefusalCode[]) {
    const r = await shareProfile([CHANNEL, { status: 409, body: refusalBody(code) }]);
    assert.deepEqual(r.toasts, [{ message: REFUSAL_SENTENCES[code], tone: "error" }], code);
    assert.equal(r.calls[1].url, `/api/me/threads/${CHANNEL.body.channel_id}/messages`);
    assert.match(String((r.calls[1].body as { content: string }).content), /made_up_two/);
    assert.equal(r.btn.textContent, "Send");
  }
});

test("profile share: a sent profile marks the row, and says nothing else", async () => {
  const r = await shareProfile([CHANNEL, { status: 200, body: { ok: true, message: { id: "m1" } } }]);
  assert.deepEqual(r.toasts, []);
  assert.equal(r.btn.textContent, "Sent ✓");
  // Done: the line goes quiet, and the row is marked sent.
  assert.deepEqual(r.btn.classes, ["vb-btn--quiet", "sent"]);
  assert.equal(r.btn.attrs["aria-busy"], undefined, "no longer busy");
  assert.deepEqual([...r.recipientSent], ["user-3"]);
});

test("profile share: anything else gets the caller's line, never 'Could not send'", async () => {
  const noChannel = await shareProfile([{ status: 200, body: { ok: true } }]);
  assert.deepEqual(noChannel.toasts, [{ message: "Couldn't send your profile. Try again.", tone: "error" }]);
  const broken = await shareProfile([CHANNEL, { status: 500, body: { ok: false, error: "Request failed" } }]);
  assert.deepEqual(broken.toasts, [{ message: "Couldn't send your profile. Try again.", tone: "error" }]);
  const offline = await shareProfile(["network"]);
  assert.equal(offline.toasts.length, 1);
  assert.match(offline.toasts[0].message, /^Couldn't reach Vibe\./);
  assert.ok(!profileHtml.includes("Could not send"), "the old line is gone");
});

// ── _sharePicker.js: the desktop "Send to" sheet for posts ──────────────

const refusalSource = between(picker, "// refusal-line:start", "// refusal-line:end", "_sharePicker.js");
const pickerTwin = new Function(`${refusalSource}\nreturn { CHAT_REFUSAL_CODES, chatRefusalLine };`)() as {
  CHAT_REFUSAL_CODES: string[];
  chatRefusalLine: (r: unknown) => string;
};

test("post share picker: every code it names is a refusal the server words, request rules included", () => {
  for (const code of pickerTwin.CHAT_REFUSAL_CODES) {
    assert.ok(Object.hasOwn(REFUSAL_SENTENCES, code), `${code} has a sentence in REFUSAL_SENTENCES`);
  }
  for (const code of ["request_text_only", "request_one_text", "chat_unavailable", "new_chat_limit"]) {
    assert.ok(pickerTwin.CHAT_REFUSAL_CODES.includes(code), code);
  }
});

test("post share picker: a post shared into a new request shows the request_text_only sentence", async () => {
  // The picker's own call, through the real static vibeRequest.
  const { win } = staticWindow([{ status: 409, body: refusalBody("request_text_only") }]);
  const vibeRequest = win.vibeRequest as (url: string, o: unknown) => Promise<unknown>;
  const r = await vibeRequest("/api/me/threads/c1/messages", {
    method: "POST",
    json: { content: "", attachment_id: "p1", attachment_kind: "post" },
    failure: "Couldn't send the post.",
    quiet: true,
  });
  assert.equal(pickerTwin.chatRefusalLine(r), REFUSAL_SENTENCES.request_text_only);
  assert.equal(REFUSAL_SENTENCES.request_text_only, "You can only send text until they accept or reply.");
  // Anything that isn't a chat refusal keeps vibeRequest's own line.
  assert.equal(pickerTwin.chatRefusalLine({ ok: false, status: 500, code: null, error: "Request failed" }), "");
  assert.equal(pickerTwin.chatRefusalLine({ ok: false, status: 409, code: "something_else", error: "A sentence here." }), "");
  assert.equal(pickerTwin.chatRefusalLine(null), "");
});

test("post share picker: a refusal shows its sentence when some chats got the post too", () => {
  const send = picker.slice(picker.indexOf("window.__vibeSharePickerSend = async function"));
  assert.match(send, /const chatLine = chatRefusalLine\(refusal\);/);
  assert.match(send, /window\.vibeToast\(`Sent to \$\{sent\.length\} of \$\{ids\.length\} chats\. \$\{chatLine\}`/);
});

// ── No copies of the words ───────────────────────────────────────────────

test("neither static share keeps a copy of a refusal sentence; the phone sheet reads the shared table", () => {
  for (const sentence of Object.values(REFUSAL_SENTENCES)) {
    assert.ok(!picker.includes(sentence), `_sharePicker.js copies "${sentence}"`);
    assert.ok(!sendSource.includes(sentence), `profile.html's share copies "${sentence}"`);
  }
  assert.match(sheet, /import \{ REFUSAL_SENTENCES, type RefusalCode, type RoomKind \} from "@\/lib\/chat\/types";/);
  assert.match(sheet, /if \(!Object\.prototype\.hasOwnProperty\.call\(REFUSAL_SENTENCES, code\)\) return null;/);
  assert.ok(Object.hasOwn(REFUSAL_SENTENCES, "request_text_only"));
});
