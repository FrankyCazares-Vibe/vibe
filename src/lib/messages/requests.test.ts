/**
 * Message requests (Dec 2, 2026): the app's side of the rules in
 * src/lib/messages/requests.ts, and the words on every screen that shows a
 * request (the phone view, the static messages page, the small desktop chat).
 *
 * Run with:
 *   node --test src/lib/messages/requests.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const R = (await import("./requests.ts" as string)) as typeof import("./requests");
const { REFUSAL_SENTENCES } = (await import("../chat/types.ts" as string)) as typeof import("../chat/types");
/** A dm's viewer, as VIEWER_OUTSIDE_ROOMS in src/lib/chat/message-read.ts has it. */
const DM_VIEWER = Object.freeze({ role: null, can_post: true, can_reply: false, can_moderate: false });

const root = new URL("../../../", import.meta.url);
const read = (p: string) => readFileSync(new URL(p, root), "utf8");

test("the database's send refusals are read by their exact words, and nothing else is", () => {
  assert.equal(R.sendRefusalFrom({ code: "P0001", message: "request_one_text" }), "request_one_text");
  assert.equal(R.sendRefusalFrom({ code: "P0001", message: "request_text_only" }), "request_text_only");
  assert.equal(R.sendRefusalFrom({ code: "P0001", message: "new_chat_limit" }), "new_chat_limit");
  // The first text to someone who has since turned New message requests off.
  assert.equal(R.sendRefusalFrom({ code: "P0001", message: "chat_unavailable" }), "chat_unavailable");
  assert.equal(R.sendRefusalFrom({ code: "P0001", message: "something else" }), null);
  assert.equal(R.sendRefusalFrom({ code: "42501", message: "request_one_text" }), null);
  assert.equal(R.sendRefusalFrom({ code: "PGRST204", message: "column media_url" }), null);
  assert.equal(R.sendRefusalFrom(null), null);
  assert.equal(R.sendRefusalFrom("request_one_text"), null);
});

test("each send refusal has its status, and its sentence in the chat table", () => {
  assert.deepEqual(
    { ...R.SEND_REFUSAL_STATUS },
    { request_one_text: 409, request_text_only: 409, chat_unavailable: 403, new_chat_limit: 429 },
  );
  for (const code of Object.keys(R.SEND_REFUSAL_STATUS) as (keyof typeof R.SEND_REFUSAL_STATUS)[]) {
    assert.ok(REFUSAL_SENTENCES[code], code);
  }
});

test("dm_start's answer: a chat only with an id; four named reasons; anything else is bad_answer", () => {
  assert.deepEqual(R.dmStartAnswer({ ok: true, channel_id: "c1", created: true }), { ok: true, channel_id: "c1", created: true });
  assert.deepEqual(R.dmStartAnswer({ ok: true, channel_id: "c1", created: false }), { ok: true, channel_id: "c1", created: false });
  assert.deepEqual(R.dmStartAnswer({ ok: true, channel_id: "c1" }), { ok: true, channel_id: "c1", created: false });
  for (const reason of ["self", "not_found", "unavailable", "new_chat_limit"] as const) {
    assert.deepEqual(R.dmStartAnswer({ ok: false, reason }), { ok: false, reason });
  }
  for (const odd of [null, "x", {}, { ok: true }, { ok: true, channel_id: "" }, { ok: false, reason: "blocked" }]) {
    assert.deepEqual(R.dmStartAnswer(odd), { ok: false, reason: "bad_answer" }, JSON.stringify(odd));
  }
});

test("a missing function is PGRST202 or 42883, nothing else", () => {
  assert.equal(R.isMissingFunction({ code: "PGRST202" }), true);
  assert.equal(R.isMissingFunction({ code: "42883" }), true);
  assert.equal(R.isMissingFunction({ code: "42501" }), false);
  assert.equal(R.isMissingFunction(null), false);
});

test("the read's viewer: first adds request, waiting turns the box off with its line, none changes nothing", () => {
  const base = DM_VIEWER;
  assert.deepEqual(R.viewerWithRequest(base, "first"), { ...base, request: "first" });
  assert.deepEqual(R.viewerWithRequest(base, "waiting"), {
    ...base,
    can_post: false,
    post_line: R.REQUEST_WAITING_LINE,
    request: "waiting",
  });
  assert.equal(R.viewerWithRequest(base, "none"), base);
  assert.equal(R.asRequestState("first"), "first");
  assert.equal(R.asRequestState("waiting"), "waiting");
  for (const v of ["none", "declined", null, undefined, 3]) assert.equal(R.asRequestState(v), "none");
});

test("the read's viewer: unavailable turns the box off with the refused send's own words, and never offers the one text", () => {
  assert.equal(R.asRequestState("unavailable"), "unavailable");
  const v = R.viewerWithRequest(DM_VIEWER, "unavailable");
  assert.deepEqual(v, { ...DM_VIEWER, can_post: false, post_line: "You can't message this person right now." });
  assert.equal("request" in v, false, "no one-text line, no waiting line");
  // The same words as the send's 403 chat_unavailable.
  assert.equal(R.REQUEST_UNAVAILABLE_LINE, REFUSAL_SENTENCES.chat_unavailable);
});

test("all three screens print the viewer's post_line in place of the message box", () => {
  // Phone view: the first read and the 2 s refresh both take it, and the
  // quiet line prints it.
  const phone = read("src/components/mobile/messages/ConversationView.tsx");
  assert.equal((phone.match(/setCanPost\(viewer\.can_post !== false\)|viewer \? viewer\.can_post !== false/g) ?? []).length, 2);
  assert.equal((phone.match(/const line = viewer\.post_line;/g) ?? []).length, 2);
  assert.match(phone, /: postLine \|\| REFUSAL_SENTENCES\.room_closed\}/);
  // Static messages page.
  const html = read("public/html/messages.html");
  assert.match(html, /__realDM\.T\[channelId\]\.canPost = j\.viewer\.can_post !== false;/);
  assert.match(html, /__realDM\.T\[channelId\]\.postLine = typeof j\.viewer\.post_line === 'string' \? j\.viewer\.post_line : '';/);
  assert.match(html, /quiet\.textContent = canPost \? '' : \(typeof d\.postLine === 'string' && d\.postLine\)/);
  // Small desktop chat.
  const mini = read("public/html/_miniMessenger.js");
  assert.match(mini, /state\.canPost = j\.viewer\.can_post !== false;/);
  assert.match(mini, /state\.postLine = typeof j\.viewer\.post_line === "string" \? j\.viewer\.post_line : "";/);
  assert.match(mini, /comp\.style\.display = state\.canPost \? "" : "none";/);
  assert.match(mini, /quiet\.textContent = state\.postLine \|\|/);
});

// ── loadLiveDecline: the group routes' read of a decline ─────────────────────

const ASKER = "aaaaaaaa-0000-4000-8000-000000000001";
const PEER = "bbbbbbbb-0000-4000-8000-000000000002";
const NOW = Date.parse("2026-12-02T12:00:00Z");
const daysAgo = (n: number) => new Date(NOW - n * 86_400_000).toISOString();

/** A service-client stand-in for one read of dm_requests. */
function declines(answer: { data?: unknown; error?: unknown } | (() => never)) {
  const calls: unknown[][] = [];
  const client = {
    from(table: string) {
      calls.push(["from", table]);
      const b: Record<string, unknown> = {};
      for (const m of ["select", "eq", "in"]) {
        b[m] = (...args: unknown[]) => {
          calls.push([m, ...args]);
          return b;
        };
      }
      b.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
        Promise.resolve()
          .then(() => {
            const a = typeof answer === "function" ? answer() : answer;
            return { data: a.data ?? null, error: a.error ?? null };
          })
          .then(resolve, reject);
      return b;
    },
  };
  return { client: client as unknown as Parameters<typeof R.loadLiveDecline>[0], calls };
}

test("loadLiveDecline: a decline under 30 days counts; an older one, or none, doesn't", async () => {
  assert.equal(R.DECLINE_DAYS, 30);
  for (const [age, want] of [[0, true], [29.9, true], [30.1, false], [45, false]] as const) {
    const { client } = declines({ data: [{ recipient_id: PEER, closed_at: daysAgo(age) }] });
    assert.deepEqual(await R.loadLiveDecline(client, ASKER, [PEER], NOW), { ok: true, declined: want }, `${age} days`);
  }
  const { client } = declines({ data: [] });
  assert.deepEqual(await R.loadLiveDecline(client, ASKER, [PEER], NOW), { ok: true, declined: false });
});

test("loadLiveDecline: asks for this asker's declines toward these people only", async () => {
  const { client, calls } = declines({ data: [] });
  await R.loadLiveDecline(client, ASKER, [PEER, "cccccccc-0000-4000-8000-000000000003"], NOW);
  assert.deepEqual(calls, [
    ["from", "dm_requests"],
    ["select", "recipient_id, closed_at"],
    ["eq", "sender_id", ASKER],
    ["eq", "state", "declined"],
    ["in", "recipient_id", [PEER, "cccccccc-0000-4000-8000-000000000003"]],
  ]);
});

test("loadLiveDecline: no one to ask is no read; a missing table is no decline; any other error or a row it can't date fails closed", async () => {
  const none = declines({ data: [] });
  assert.deepEqual(await R.loadLiveDecline(none.client, ASKER, [], NOW), { ok: true, declined: false });
  assert.equal(none.calls.length, 0);
  for (const code of ["PGRST205", "42P01"]) {
    const { client } = declines({ error: { code, message: "no such table" } });
    assert.deepEqual(await R.loadLiveDecline(client, ASKER, [PEER], NOW), { ok: true, declined: false }, code);
  }
  const failed = await R.loadLiveDecline(declines({ error: { code: "57014", message: "canceled" } }).client, ASKER, [PEER], NOW);
  assert.equal(failed.ok, false);
  const thrown = await R.loadLiveDecline(declines(() => { throw new Error("network"); }).client, ASKER, [PEER], NOW);
  assert.equal(thrown.ok, false);
  const odd = declines({ data: [{ recipient_id: PEER, closed_at: null }] });
  assert.deepEqual(await R.loadLiveDecline(odd.client, ASKER, [PEER], NOW), { ok: true, declined: true });
});

test("the words: plain, short, the same warning for everyone, and no badge talk", () => {
  assert.equal(
    R.requestBarLine("Sam Example"),
    "Sam Example sent you a message request. You're not connected. Check who this is before sharing anything.",
  );
  assert.equal(R.requestBarLine("  "), "Someone sent you a message request. You're not connected. Check who this is before sharing anything.");
  assert.equal(R.BLOCK_OR_REPORT, "Block or report");
  assert.equal(
    R.DECLINE_CONFIRM,
    "Decline this request? They can't ask again for 30 days. You can still message them, unless they've turned off New message requests.",
  );
  const all = [
    R.REQUEST_FIRST_LINE,
    R.REQUEST_WAITING_LINE,
    R.REQUEST_UNAVAILABLE_LINE,
    R.REQUEST_WARNING,
    R.DECLINE_CONFIRM,
    R.MESSAGE_REQUESTS_SWITCH.label,
    R.MESSAGE_REQUESTS_SWITCH.help,
    REFUSAL_SENTENCES.request_one_text,
    REFUSAL_SENTENCES.request_text_only,
    REFUSAL_SENTENCES.chat_unavailable,
    REFUSAL_SENTENCES.new_chat_limit,
  ];
  for (const line of all) {
    assert.doesNotMatch(line, /verif|check mark|badge|student|block(ed)? you|declined/i, line);
    // Short: each sentence fits on a phone in a few lines.
    for (const sentence of line.split(/(?<=[.?!])\s+/)) assert.ok(sentence.length <= 160, sentence);
  }
  // "You can't message this person right now." names no reason.
  assert.doesNotMatch(REFUSAL_SENTENCES.chat_unavailable, /block|declin|setting|limit/i);
});

test("phone: the request bar says the warning, offers Block or report under Accept and Decline, and asks before a decline", () => {
  const src = read("src/components/mobile/messages/ConversationView.tsx");
  const bar = src.slice(src.indexOf("{isRequest && thread ? ("), src.indexOf("{showPushAsk && isDm ? ("));
  assert.match(bar, /requestBarLine\(threadTitle\(thread\)\)/);
  const accept = bar.indexOf(">\n              Accept");
  const decline = bar.indexOf("Decline\n            </button>");
  const more = bar.indexOf("{BLOCK_OR_REPORT}");
  assert.ok(accept > 0 && decline > accept && more > decline, "Block or report sits under Accept and Decline");
  // It opens the chat's own sheet (Report and Block), and never accepts.
  const moreButton = bar.slice(bar.lastIndexOf("<button", more), more);
  assert.match(moreButton, /onClick=\{\(\) => setMenuOpen\(true\)\}/);
  assert.doesNotMatch(moreButton, /acceptRequest/);
  assert.match(src, /window\.confirm\(DECLINE_CONFIRM\)/);
  assert.doesNotMatch(src, /You haven't connected yet/);
});

test("phone: one text, no attach button, then the waiting line; a refresh follows the viewer", () => {
  const src = read("src/components/mobile/messages/ConversationView.tsx");
  assert.match(src, /const canAttach = .*requestMode !== "first"/);
  assert.match(src, /\{REQUEST_FIRST_LINE\}/);
  assert.match(src, /r\.code === "request_one_text"/);
  // The 2 s refresh reads the viewer too (a request can end while the chat is open).
  const tick = src.slice(src.indexOf("const tick = async () => {"), src.indexOf("const timer = window.setInterval"));
  assert.match(tick, /setCanPost\(viewer\.can_post !== false\)/);
  assert.match(tick, /setRequestMode\(/);
});

test("static page: the same words, Block or report opening Chat info, a decline that asks first", () => {
  const html = read("public/html/messages.html");
  const bar = /<div class="req-bar" id="reqBar">[\s\S]*?<\/div><\/div>/.exec(html)?.[0] ?? "";
  // The bar's markup holds both buttons and then the link, inside it.
  const full = html.slice(html.indexOf('<div class="req-bar" id="reqBar">'), html.indexOf('<div class="msgs" id="msgsArea">'));
  assert.ok(bar.length > 0);
  assert.ok(full.indexOf("accReq()") < full.indexOf("decReq()") && full.indexOf("decReq()") < full.indexOf("Block or report"));
  assert.match(full, /onclick="__dmPanelOpen\(\)">Block or report</);
  assert.ok(html.includes(`" sent you a message request. ${R.REQUEST_WARNING}"`));
  assert.ok(html.includes(`window.confirm("${R.DECLINE_CONFIRM}")`));
  assert.ok(html.includes(`>${R.REQUEST_FIRST_LINE}<`));
  assert.ok(html.includes(`const __DM_REQUEST_WAITING = "${R.REQUEST_WAITING_LINE}";`));
  assert.match(html, /\.comp\.req-first \.comp-attach-btn\{display:none;\}/);
  // Chat info has Report and Block for a one-to-one chat (what the link opens).
  assert.match(html, /__dmReport\(\\'user\\',' \+ peerArg \+ '\)">Report '/);
  assert.match(html, /window\.vibeBlock\(' \+ peerArg/);
});

test("static page and small desktop chat: each request refusal in their tables, word for word", () => {
  const html = read("public/html/messages.html");
  const mini = read("public/html/_miniMessenger.js");
  for (const code of ["request_one_text", "request_text_only", "chat_unavailable", "new_chat_limit"] as const) {
    const line = REFUSAL_SENTENCES[code];
    const asJs = (q: string) => `${code}: ${q}${line}${q},`;
    assert.ok(html.includes(asJs(line.includes("'") ? '"' : "'")), `messages.html ${code}`);
    assert.ok(mini.includes(asJs('"')), `_miniMessenger.js ${code}`);
  }
});

test("Settings: the Messages card with the switch, after Notifications", () => {
  const client = read("src/components/settings/SettingsClient.tsx");
  assert.ok(client.indexOf("<NotificationsCard") < client.indexOf("<MessageRequestsCard"));
  assert.ok(client.indexOf("<MessageRequestsCard") < client.indexOf("<BlockedUsersCard"));
  const card = read("src/components/settings/MessageRequestsCard.tsx");
  assert.match(card, /role="switch"/);
  assert.match(card, /"\/api\/me\/message-requests"/);
  assert.match(card, /method: "PUT"/);
  assert.equal(R.MESSAGE_REQUESTS_SWITCH.label, "New message requests");
  assert.equal(
    R.MESSAGE_REQUESTS_SWITCH.help,
    "When this is off, people you're not connected with can't start a chat with you or send you a request, even in a chat they started before you turned it off. The chats and requests you already have stay.",
  );
});
