/**
 * Tests for `payload.ts`: what a push says, the two wire shapes, and the small
 * rules the dispatcher leans on (handoffs/wave-plan-pwa/plan.md §3 D1/D2, §1
 * R13, §7 2D; critic-push.md items 4, 6–12, 26 and 27).
 *
 * Run with:
 *   node --test --experimental-strip-types src/lib/push/payload.test.ts
 *
 * WHY THE RESOLVE HOOK: payload.ts imports "../moderation/text-filter" with no
 * extension, and that file imports "./text-filter-list" the same way. tsc and
 * Next resolve those; Node's type stripping doesn't. The hook retries a failed
 * relative specifier with ".ts" (the display-mode.test.ts pattern), and the
 * modules load through dynamic imports so the hook is registered first.
 *
 * NO SLUR IS TYPED HERE: the "caught by the filter" cases are built from the
 * encoded list itself, the way text-filter.test.ts does it.
 */

import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
// `module.registerHooks` exists from Node 22.15 / 23.5; the repo's
// @types/node is 20.x and doesn't declare it, hence the narrow cast.
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: {
    resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown;
  }) => void;
};
if (typeof registerHooks !== "function") {
  throw new Error("payload.test.ts needs Node >= 22.15 (module.registerHooks)");
}
registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith(".") && !/\.[cm]?[jt]sx?$/.test(specifier)) {
        return nextResolve(`${specifier}.ts`, context);
      }
      throw err;
    }
  },
});

const P = await import("./payload");
const { filterTerms } = await import("../moderation/text-filter-list");

type PushEvent = import("./payload").PushEvent;
type PushClub = import("./payload").PushClub;

const ORIGIN = "https://www.connectvibe.app";
const POST = "11111111-1111-4111-8111-111111111111";
const CHANNEL = "22222222-2222-4222-8222-222222222222";
const MESSAGE = "33333333-3333-4333-8333-333333333333";
const ORG = "44444444-4444-4444-8444-444444444444";
const MAYA = { name: "Maya Lopez", handle: "maya" };
// A sentence the word filter refuses, built from the list (see header).
const BLOCKED = `hey ${filterTerms()[0].term} there`;

const ctx = (over: Partial<import("./payload").PushBuildContext> = {}) => ({
  origin: ORIGIN,
  previews: true,
  badge: 3,
  ...over,
});
const build = (e: PushEvent, over?: Partial<import("./payload").PushBuildContext>) =>
  P.buildPushMessage(e, ctx(over));
const text = (t: string | null): import("./payload").PushChatContent => ({
  text: t,
  mediaKind: null,
  attachmentKind: null,
});
const PUBLIC_CLUB: PushClub = {
  handle: "chess",
  name: "Chess Club",
  hidden_at: null,
  join_policy: "open",
  audience: "both",
  is_public: true,
};

// ── R13: the web payload ───────────────────────────────────────────────────

test("the web payload is exactly plan R13, keys in order, badge in both places", () => {
  const m = build({ kind: "like", actor: MAYA, postId: POST });
  const json = P.toWebPush(m);
  assert.equal(
    json,
    JSON.stringify({
      web_push: 8030,
      notification: {
        title: "Maya Lopez",
        body: "Liked your post",
        navigate: `${ORIGIN}/posts/${POST}`,
        tag: `like:${POST}`,
        app_badge: 3,
      },
      app_badge: 3,
      mutable: false,
    }),
  );
  const parsed = JSON.parse(json);
  assert.deepEqual(Object.keys(parsed), ["web_push", "notification", "app_badge", "mutable"]);
  assert.deepEqual(Object.keys(parsed.notification), ["title", "body", "navigate", "tag", "app_badge"]);
});

test("an unknown badge leaves out both app_badge keys, never null or negative", () => {
  for (const badge of [null, -1, 1.5, Number.NaN]) {
    const parsed = JSON.parse(P.toWebPush(build({ kind: "follow", actor: MAYA }, { badge })));
    assert.ok(!("app_badge" in parsed), `top level with ${badge}`);
    assert.ok(!("app_badge" in parsed.notification), `inside with ${badge}`);
    assert.equal(parsed.mutable, false);
  }
  const zero = JSON.parse(P.toWebPush(build({ kind: "follow", actor: MAYA }, { badge: 0 })));
  assert.equal(zero.app_badge, 0, "zero clears the badge, so it is sent");
  assert.equal(zero.notification.app_badge, 0);
});

test("navigate is absolute on the given origin, whatever the kind", () => {
  const events: PushEvent[] = [
    { kind: "follow", actor: MAYA },
    { kind: "dm", actor: MAYA, channelId: CHANNEL, messageId: MESSAGE, content: text("hi") },
    { kind: "org_invite", actor: MAYA, orgId: ORG, club: PUBLIC_CLUB },
  ];
  for (const e of events) {
    const n = JSON.parse(P.toWebPush(build(e))).notification;
    assert.ok(n.navigate.startsWith(`${ORIGIN}/`), n.navigate);
    assert.equal(new URL(n.navigate).origin, ORIGIN);
  }
  const local = build({ kind: "like", actor: MAYA, postId: POST }, { origin: "http://localhost:3000/" });
  assert.equal(local.url, `http://localhost:3000/posts/${POST}`);
});

// ── The FCM message ─────────────────────────────────────────────────────────

test("the FCM message: strings-only data, Android channel and icon, APNs thread, no badge", () => {
  const m = build({ kind: "dm", actor: MAYA, channelId: CHANNEL, messageId: MESSAGE, content: text("hi") });
  const f = P.toFcm(m, "device-token");
  assert.deepEqual(f, {
    token: "device-token",
    notification: { title: "Maya Lopez", body: "hi" },
    data: { url: `${ORIGIN}/messages?channel=${CHANNEL}`, tag: `dm:${CHANNEL}:${MESSAGE}`, kind: "dm" },
    android: {
      notification: {
        channel_id: "messages",
        icon: "ic_stat_vibe",
        color: "#FF5C35",
        tag: `dm:${CHANNEL}:${MESSAGE}`,
      },
    },
    apns: {
      headers: { "apns-collapse-id": P.apnsCollapseId(`dm:${CHANNEL}:${MESSAGE}`) },
      payload: { aps: { "thread-id": `dm:${CHANNEL}`, sound: "default" } },
    },
  });
  for (const v of Object.values(f.data)) assert.equal(typeof v, "string");
  assert.ok(!("collapse_key" in f.android), "FCM ignores collapse_key on notification messages");
});

test("the FCM message never sets aps.badge, known count or not, until the apps can clear it", () => {
  for (const badge of [null, 0, 3]) {
    const f = P.toFcm(build({ kind: "follow", actor: MAYA }, { badge }), "t");
    assert.ok(!("badge" in f.apns.payload.aps), `badge ${badge}`);
  }
  const f = P.toFcm(build({ kind: "follow", actor: MAYA }, { badge: null }), "t");
  assert.equal(f.apns.payload.aps["thread-id"], "follows");
});

test("Android channel: messages for chat and club-chat mentions, activity for the rest", () => {
  const channel = (e: PushEvent) => P.toFcm(build(e), "t").android.notification?.channel_id;
  assert.equal(channel({ kind: "dm", actor: MAYA, channelId: CHANNEL, messageId: MESSAGE, content: text("x") }), "messages");
  assert.equal(
    channel({ kind: "group_message", actor: MAYA, channelId: CHANNEL, messageId: MESSAGE, groupName: "G", content: text("x") }),
    "messages",
  );
  assert.equal(
    channel({ kind: "message_request", actor: MAYA, channelId: CHANNEL, content: text("x"), recipientFollowsActor: false }),
    "messages",
  );
  assert.equal(
    channel({ kind: "mention", where: "club_chat", actor: MAYA, club: PUBLIC_CLUB, messageId: MESSAGE, content: text("x") }),
    "messages",
  );
  assert.equal(channel({ kind: "mention", where: "post", actor: MAYA, postId: POST, text: "x", recipientFollowsActor: true }), "activity");
  assert.equal(channel({ kind: "like", actor: MAYA, postId: POST }), "activity");
  assert.equal(channel({ kind: "org_invite", actor: MAYA, orgId: ORG, club: PUBLIC_CLUB }), "activity");
});

test("the APNs collapse id stays within 64 bytes: short tags as they are, long ones hashed", () => {
  assert.equal(P.apnsCollapseId(`like:${POST}`), `like:${POST}`);
  const long = `dm:${CHANNEL}:${MESSAGE}`;
  assert.ok(Buffer.byteLength(long) > 64);
  const id = P.apnsCollapseId(long);
  assert.ok(Buffer.byteLength(id) <= 64);
  assert.match(id, /^[A-Za-z0-9_-]+$/);
  assert.equal(id, P.apnsCollapseId(long), "the same tag always hashes the same");
  assert.notEqual(id, P.apnsCollapseId(`dm:${CHANNEL}:${POST}`));
});

// ── Tags, threads and the Web Push Topic ────────────────────────────────────

test("tags per kind (critic items 8, 9 and 11)", () => {
  const tag = (e: PushEvent) => build(e).tag;
  assert.equal(tag({ kind: "follow", actor: MAYA }), "follows");
  assert.equal(tag({ kind: "like", actor: MAYA, postId: POST }), `like:${POST}`);
  assert.equal(tag({ kind: "comment", actor: MAYA, postId: POST, text: "x", recipientFollowsActor: true }), `comment:${POST}`);
  assert.equal(tag({ kind: "mention", where: "post", actor: MAYA, postId: POST, text: "x", recipientFollowsActor: true }), `mention:${POST}`);
  assert.equal(
    tag({ kind: "mention", where: "club_chat", actor: MAYA, club: PUBLIC_CLUB, messageId: MESSAGE, content: text("x") }),
    `mention:${MESSAGE}`,
  );
  assert.equal(tag({ kind: "org_invite", actor: MAYA, orgId: ORG, club: PUBLIC_CLUB }), `org_invite:${ORG}`);
  assert.equal(tag({ kind: "org_request_approved", actor: MAYA, orgId: ORG, club: PUBLIC_CLUB }), `org_request_approved:${ORG}`);
  assert.equal(
    tag({ kind: "message_request", actor: MAYA, channelId: CHANNEL, content: text("x"), recipientFollowsActor: false }),
    `request:${CHANNEL}`,
  );
});

test("chat tags are one per message and share one thread (sw.js has no renotify)", () => {
  const a = build({ kind: "dm", actor: MAYA, channelId: CHANNEL, messageId: MESSAGE, content: text("a") });
  const b = build({ kind: "dm", actor: MAYA, channelId: CHANNEL, messageId: POST, content: text("b") });
  assert.notEqual(a.tag, b.tag, "a second DM must alert, not replace the first quietly");
  assert.equal(a.threadId, `dm:${CHANNEL}`);
  assert.equal(b.threadId, `dm:${CHANNEL}`);
  assert.equal(P.webPushTopic(a), P.webPushTopic(b), "one Topic per thread");
  const g = build({ kind: "group_message", actor: MAYA, channelId: CHANNEL, messageId: MESSAGE, groupName: null, content: text("a") });
  assert.equal(g.threadId, `dm:${CHANNEL}`);
});

test("the Web Push Topic is 32 URL-safe characters from sha256 of the thread or tag", async () => {
  const { createHash } = await import("node:crypto");
  const like = build({ kind: "like", actor: MAYA, postId: POST });
  const expected = createHash("sha256").update(`like:${POST}`).digest("base64url").slice(0, 32);
  assert.equal(P.webPushTopic(like), expected);
  assert.match(P.webPushTopic(like), /^[A-Za-z0-9_-]{32}$/);
  assert.notEqual(P.webPushTopic(like), P.webPushTopic(build({ kind: "like", actor: MAYA, postId: CHANNEL })));
});

// ── Wording (decision D2 and its exceptions) ────────────────────────────────

test("follow and like: the name, a plain line, no text of any kind", () => {
  const f = build({ kind: "follow", actor: MAYA });
  assert.deepEqual([f.title, f.body, f.url], ["Maya Lopez", "Started following you", `${ORIGIN}/profile/maya`]);
  const l = build({ kind: "like", actor: MAYA, postId: POST });
  assert.deepEqual([l.title, l.body], ["Maya Lopez", "Liked your post"]);
});

test("a DM shows name and text by default, and the plain line with previews off", () => {
  const e: PushEvent = { kind: "dm", actor: MAYA, channelId: CHANNEL, messageId: MESSAGE, content: text("see you at 8?") };
  const on = build(e);
  assert.deepEqual([on.title, on.body], ["Maya Lopez", "see you at 8?"]);
  assert.equal(on.url, `${ORIGIN}/messages?channel=${CHANNEL}`);
  const off = build(e, { previews: false });
  assert.deepEqual([off.title, off.body], ["Maya Lopez", "Sent you a message"]);
});

test("media reads as what it is, a shared post is never quoted, previews off hides even that", () => {
  const dm = (content: import("./payload").PushChatContent, previews = true) =>
    build({ kind: "dm", actor: MAYA, channelId: CHANNEL, messageId: MESSAGE, content }, { previews }).body;
  assert.equal(dm({ text: "", mediaKind: "image", attachmentKind: null }), "Sent a photo");
  assert.equal(dm({ text: null, mediaKind: "video", attachmentKind: null }), "Sent a video");
  assert.equal(dm({ text: null, mediaKind: null, attachmentKind: "post" }), "Shared a post");
  assert.equal(dm({ text: null, mediaKind: null, attachmentKind: "clip" }), "Shared a post");
  assert.equal(dm({ text: null, mediaKind: "image", attachmentKind: null }, false), "Sent you a message");
  assert.equal(dm({ text: null, mediaKind: null, attachmentKind: null }), "Sent you a message");
});

test("text the word filter refuses never reaches the lock screen", () => {
  const dm = build({ kind: "dm", actor: MAYA, channelId: CHANNEL, messageId: MESSAGE, content: text(BLOCKED) });
  assert.equal(dm.body, "Sent you a message");
  const photo = build({
    kind: "dm", actor: MAYA, channelId: CHANNEL, messageId: MESSAGE,
    content: { text: BLOCKED, mediaKind: "image", attachmentKind: null },
  });
  assert.equal(photo.body, "Sent a photo");
  const c = build({ kind: "comment", actor: MAYA, postId: POST, text: BLOCKED, recipientFollowsActor: true });
  assert.equal(c.body, "Commented on your post");
  const g = build({ kind: "group_message", actor: MAYA, channelId: CHANNEL, messageId: MESSAGE, groupName: BLOCKED, content: text("hi") });
  assert.equal(g.title, "Group chat");
  const named = build({ kind: "follow", actor: { name: BLOCKED, handle: "maya" } });
  assert.equal(named.title, "@maya", "a name the filter refuses falls back to the handle");
});

test("a comment carries text only from someone the student follows (critic item 7)", () => {
  const e = (follows: boolean): PushEvent =>
    ({ kind: "comment", actor: MAYA, postId: POST, text: "great shot", recipientFollowsActor: follows });
  assert.equal(build(e(true)).body, "Commented: great shot");
  assert.equal(build(e(false)).body, "Commented on your post");
  assert.equal(build(e(true), { previews: false }).body, "Commented on your post");
  assert.equal(build(e(true)).url, `${ORIGIN}/posts/${POST}`);
});

test("a post mention follows the same rule as a comment", () => {
  const e = (follows: boolean): PushEvent =>
    ({ kind: "mention", where: "post", actor: MAYA, postId: POST, text: "with @you today", recipientFollowsActor: follows });
  assert.equal(build(e(true)).body, "Mentioned you: with @you today");
  assert.equal(build(e(false)).body, "Mentioned you in a post");
  assert.equal(build(e(true), { previews: false }).body, "Mentioned you in a post");
});

test("a message request from someone the student doesn't follow shows the name, never the text", () => {
  const e = (follows: boolean, content = text("hey it's me")): PushEvent =>
    ({ kind: "message_request", actor: MAYA, channelId: CHANNEL, content, recipientFollowsActor: follows });
  const stranger = build(e(false));
  assert.deepEqual([stranger.title, stranger.body], ["Maya Lopez", "Sent you a message request"]);
  assert.equal(build(e(false, { text: null, mediaKind: "image", attachmentKind: null })).body, "Sent you a message request");
  assert.equal(build(e(true)).body, "hey it's me");
  assert.equal(build(e(true), { previews: false }).body, "Sent you a message request");
  assert.equal(stranger.url, `${ORIGIN}/messages?channel=${CHANNEL}`);
});

test("a group chat: the group as title with previews on; previews off hides the group's name", () => {
  const e = (groupName: string | null, content = text("on my way")): PushEvent =>
    ({ kind: "group_message", actor: MAYA, channelId: CHANNEL, messageId: MESSAGE, groupName, content });
  const on = build(e("Study group"));
  assert.deepEqual([on.title, on.body], ["Study group", "Maya Lopez: on my way"]);
  assert.equal(build(e(null)).title, "Group chat");
  assert.equal(build(e("Study group", { text: null, mediaKind: "video", attachmentKind: null })).body, "Maya Lopez sent a video");
  const off = build(e("Study group"), { previews: false });
  assert.deepEqual([off.title, off.body], ["Maya Lopez", "Sent a message in a group chat"]);
});

test("club invites and approvals name only a club anyone could find (D2, critic item 6)", () => {
  const e = (kind: "org_invite" | "org_request_approved", club: PushClub): PushEvent =>
    ({ kind, actor: MAYA, orgId: ORG, club });
  assert.equal(build(e("org_invite", PUBLIC_CLUB)).body, "Invited you to join Chess Club");
  assert.equal(build(e("org_request_approved", PUBLIC_CLUB)).body, "Approved your request to join Chess Club");
  const secret: PushClub[] = [
    { ...PUBLIC_CLUB, join_policy: "invite" },
    { ...PUBLIC_CLUB, audience: "iu" },
    { ...PUBLIC_CLUB, audience: "purdue" },
    { ...PUBLIC_CLUB, is_public: false },
    { ...PUBLIC_CLUB, hidden_at: "2026-09-01T00:00:00Z" },
  ];
  for (const club of secret) {
    assert.equal(build(e("org_invite", club)).body, "Sent you a club invite", JSON.stringify(club));
    assert.equal(build(e("org_request_approved", club)).body, "Approved your club request");
  }
  assert.equal(build(e("org_invite", PUBLIC_CLUB), { previews: false }).body, "Sent you a club invite");
  assert.equal(build(e("org_invite", PUBLIC_CLUB)).url, `${ORIGIN}/orgs/chess`);
  assert.equal(build(e("org_invite", { ...PUBLIC_CLUB, handle: null })).url, `${ORIGIN}/campus?tab=orgs`);
});

test("a club-chat mention never names the club; text only with previews on", () => {
  const e: PushEvent = {
    kind: "mention", where: "club_chat", actor: MAYA, club: PUBLIC_CLUB, messageId: MESSAGE, content: text("@you bring chairs"),
  };
  const on = build(e);
  assert.equal(on.body, "Mentioned you in a club chat: @you bring chairs");
  assert.ok(!on.body.includes("Chess") && !on.title.includes("Chess"));
  assert.equal(on.url, `${ORIGIN}/orgs/chess`, "the club page: /messages lists DMs and groups only");
  assert.equal(build(e, { previews: false }).body, "Mentioned you in a club chat");
});

test("clubMayBeNamed is the one test: visible, not invite-only, both schools, public", () => {
  assert.equal(P.clubMayBeNamed(PUBLIC_CLUB), true);
  assert.equal(P.clubMayBeNamed({ ...PUBLIC_CLUB, join_policy: "request" }), true);
  assert.equal(P.clubMayBeNamed({ ...PUBLIC_CLUB, join_policy: null }), false, "unknown policy fails closed");
  assert.equal(P.clubMayBeNamed({ ...PUBLIC_CLUB, is_public: null }), false);
  assert.equal(P.clubMayBeNamed(null), false);
});

// ── Lengths and odd text ────────────────────────────────────────────────────

test("bodies stop at 100 characters and titles at 60, with an ellipsis", () => {
  const long = "word ".repeat(60).trim();
  const dm = build({ kind: "dm", actor: MAYA, channelId: CHANNEL, messageId: MESSAGE, content: text(long) });
  assert.equal(Array.from(dm.body).length, P.BODY_MAX);
  assert.ok(dm.body.endsWith("…"));
  const c = build({ kind: "comment", actor: MAYA, postId: POST, text: long, recipientFollowsActor: true });
  assert.ok(Array.from(c.body).length <= P.BODY_MAX && c.body.startsWith("Commented: "));
  const g = build({ kind: "group_message", actor: MAYA, channelId: CHANNEL, messageId: MESSAGE, groupName: long, content: text(long) });
  assert.ok(Array.from(g.title).length <= P.TITLE_MAX);
  assert.ok(Array.from(g.body).length <= P.BODY_MAX);
  const name = build({ kind: "follow", actor: { name: "A".repeat(80), handle: "a" } });
  assert.ok(Array.from(name.title).length <= 40, "a long name is cut to 40");
});

test("an emoji is never cut in half, and newlines and direction marks are flattened", () => {
  const emoji = "\u{1F600}".repeat(150);
  const body = build({ kind: "dm", actor: MAYA, channelId: CHANNEL, messageId: MESSAGE, content: text(emoji) }).body;
  assert.equal(Array.from(body).length, P.BODY_MAX);
  assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(body), "no lone high surrogate");
  assert.equal(P.oneLine("  a\n\nb\tc‮d  "), "a b cd");
  assert.equal(P.capText("abc", 3), "abc");
  assert.equal(P.capText("abcd", 3), "ab…");
});

test("a title is never empty: no name and no handle reads Someone", () => {
  assert.equal(build({ kind: "follow", actor: { name: "   ", handle: null } }).title, "Someone");
  assert.equal(build({ kind: "follow", actor: { name: null, handle: "sam" } }).title, "@sam");
  assert.equal(build({ kind: "follow", actor: { name: null, handle: null } }).url, `${ORIGIN}/campus`);
});

// ── Preferences ─────────────────────────────────────────────────────────────

test("preferences default to previews on and every kind on (decision D1)", () => {
  for (const settings of [undefined, null, "x", 3, [], {}, { push: null }, { push: "on" }, { push: [] }]) {
    const prefs = P.parsePushPrefs(settings);
    assert.equal(prefs.previews, true, JSON.stringify(settings));
    assert.equal(prefs.off.size, 0);
  }
});

test("preferences: previews off, kinds off, unknown kinds ignored", () => {
  const prefs = P.parsePushPrefs({ push: { previews: false, off: ["like", "follow", "connection", 7, "nope"] } });
  assert.equal(prefs.previews, false);
  assert.deepEqual([...prefs.off].sort(), ["follow", "like"]);
  assert.equal(P.pushKindOn(prefs, "like"), false);
  assert.equal(P.pushKindOn(prefs, "dm"), true);
  assert.equal(P.parsePushPrefs({ push: { previews: "no" } }).previews, true, "only false turns previews off");
});

test("the Otto page's 'Ping on mentions' switch also turns mention pushes off (critic item 26)", () => {
  assert.equal(P.pushKindOn(P.parsePushPrefs({ mention_pings: false }), "mention"), false);
  assert.equal(P.pushKindOn(P.parsePushPrefs({ mention_pings: true }), "mention"), true);
  assert.equal(P.pushKindOn(P.parsePushPrefs({}), "mention"), true);
});

// ── Delivery ────────────────────────────────────────────────────────────────

test("TTL and urgency by kind (critic item 27)", () => {
  for (const k of ["dm", "group_message", "message_request"] as const) {
    assert.deepEqual(P.deliveryFor(k), { ttlSec: 86_400, urgency: "high" });
  }
  for (const k of ["comment", "mention", "org_invite", "org_request_approved"] as const) {
    assert.deepEqual(P.deliveryFor(k), { ttlSec: 86_400, urgency: "normal" });
  }
  for (const k of ["like", "follow"] as const) {
    assert.deepEqual(P.deliveryFor(k), { ttlSec: 3_600, urgency: "low" });
  }
  // Nine switches, plus five from Dec 9, 2026.
  assert.equal(P.PUSH_KINDS.length, 14);
  assert.ok(!(P.PUSH_KINDS as readonly string[]).includes("connection"), "the dead kind never pushes");
});

// ── Devices ─────────────────────────────────────────────────────────────────

const NOW = Date.parse("2026-09-24T12:00:00Z");
const daysAgo = (d: number) => new Date(NOW - d * 86_400_000).toISOString();
const device = (id: string, platform: string, seenDaysAgo: number | null, origin = ORIGIN) => ({
  id,
  platform,
  origin,
  last_seen_at: seenDaysAgo === null ? null : daysAgo(seenDaysAgo),
  created_at: null,
});
const ids = (list: Array<{ id: string }>) => list.map((d) => d.id).sort();

test("devices on another origin are neither sent to nor deleted (critic item 21)", () => {
  const out = P.pickDevices([device("a", "desktop-web", 1, "https://preview.vercel.app")], { origin: ORIGIN, now: NOW });
  assert.deepEqual([out.send, out.expired], [[], []]);
});

test("a device not seen for 60 days, or never dated, is deleted instead of sent to", () => {
  const out = P.pickDevices(
    [device("fresh", "desktop-web", 59), device("old", "desktop-web", 61), device("undated", "desktop-web", null)],
    { origin: ORIGIN, now: NOW },
  );
  assert.deepEqual(ids(out.send), ["fresh"]);
  assert.deepEqual(ids(out.expired), ["old", "undated"]);
});

test("a store app seen this month silences the web app on the same system, never the desktop", () => {
  const out = P.pickDevices(
    [device("iapp", "ios-app", 2), device("iweb", "ios-web", 1), device("aweb", "android-web", 1), device("desk", "desktop-web", 1)],
    { origin: ORIGIN, now: NOW },
  );
  assert.deepEqual(ids(out.send), ["aweb", "desk", "iapp"]);
  const stale = P.pickDevices([device("iapp", "ios-app", 45), device("iweb", "ios-web", 1)], { origin: ORIGIN, now: NOW });
  assert.deepEqual(ids(stale.send), ["iapp", "iweb"], "an app not seen for 30 days doesn't silence the web app");
  const android = P.pickDevices([device("aapp", "android-app", 1), device("aweb", "android-web", 1)], { origin: ORIGIN, now: NOW });
  assert.deepEqual(ids(android.send), ["aapp"]);
});

// ── What a row comes to ─────────────────────────────────────────────────────

const OK = { ok: true } as const;
const fail = (f: { gone?: boolean; retry?: boolean; config?: boolean }) =>
  ({ ok: false, gone: false, retry: false, config: false, ...f }) as const;

test("any device that took it makes the row sent (critic item 4)", () => {
  assert.deepEqual(P.rowOutcome([fail({ retry: true }), OK], 1), { kind: "sent" });
  assert.deepEqual(P.rowOutcome([fail({ gone: true }), OK], 3), { kind: "sent" });
});

test("only an all-retry answer is left for re-claim, and the third try ends as failed", () => {
  assert.deepEqual(P.rowOutcome([fail({ retry: true }), fail({ retry: true })], 1), { kind: "retry" });
  assert.deepEqual(P.rowOutcome([fail({ retry: true })], 2), { kind: "retry" });
  assert.deepEqual(P.rowOutcome([fail({ retry: true })], 3), { kind: "skip", reason: "failed" });
  assert.deepEqual(P.rowOutcome([fail({ retry: true }), fail({ gone: true })], 1), { kind: "skip", reason: "failed" });
});

test("finished failures: config beats gone, gone only when every device has gone", () => {
  assert.deepEqual(P.rowOutcome([], 1), { kind: "skip", reason: "no_device" });
  assert.deepEqual(P.rowOutcome([fail({ gone: true }), fail({ gone: true })], 1), { kind: "skip", reason: "gone" });
  assert.deepEqual(P.rowOutcome([fail({ config: true }), fail({ gone: true })], 1), { kind: "skip", reason: "config" });
  assert.deepEqual(P.rowOutcome([fail({})], 1), { kind: "skip", reason: "failed" });
});

// ── A club's cancelled-event notice (S68, contract C4, ruling 14) ───────────

const NOTICE = "55555555-5555-4555-8555-555555555555";
// Sat Oct 3 2026, 7:00 PM in Indianapolis.
const STARTS = "2026-10-03T23:00:00Z";
const cancelled = (over: Partial<Extract<PushEvent, { kind: "event_cancelled" }>> = {}): PushEvent => ({
  kind: "event_cancelled",
  noticeId: NOTICE,
  orgId: ORG,
  club: PUBLIC_CLUB,
  eventTitle: "Game Night",
  eventStartsAt: STARTS,
  ...over,
});

test("a cancelled event is from the club: its name, the event and a short date", () => {
  const m = build(cancelled());
  assert.equal(m.kind, "event_cancelled");
  assert.equal(m.title, "Event cancelled");
  assert.equal(m.body, "Chess Club cancelled Game Night (Sat, Oct 3)");
  assert.equal(m.url, `${ORIGIN}/orgs/chess`);
  assert.equal(m.tag, `event_cancelled:${NOTICE}`);
  assert.equal(m.chat, false);
  assert.equal(build(cancelled({ club: { ...PUBLIC_CLUB, handle: null } })).url, `${ORIGIN}/campus?tab=orgs`);
});

test("a cancelled event names neither club nor event unless the club may be named and previews are on", () => {
  const generic = "An event you RSVP'd to was cancelled (Sat, Oct 3)";
  const secret: PushClub[] = [
    { ...PUBLIC_CLUB, join_policy: "invite" },
    { ...PUBLIC_CLUB, audience: "iu" },
    { ...PUBLIC_CLUB, is_public: false },
    { ...PUBLIC_CLUB, hidden_at: "2026-09-01T00:00:00Z" },
  ];
  for (const club of secret) {
    const m = build(cancelled({ club }));
    assert.deepEqual([m.title, m.body], ["Event cancelled", generic], JSON.stringify(club));
  }
  assert.equal(build(cancelled(), { previews: false }).body, generic);
});

test("a cancelled event's title passes the filter and is cut, never the date", () => {
  assert.equal(build(cancelled({ eventTitle: BLOCKED })).body, "Chess Club cancelled an event (Sat, Oct 3)");
  assert.equal(build(cancelled({ eventTitle: null })).body, "Chess Club cancelled an event (Sat, Oct 3)");
  const long = build(cancelled({ eventTitle: "Very long night ".repeat(12) })).body;
  assert.ok(Array.from(long).length <= P.BODY_MAX, long);
  assert.ok(long.endsWith("… (Sat, Oct 3)"), long);
  assert.equal(build(cancelled({ eventStartsAt: null })).body, "Chess Club cancelled Game Night");
  assert.equal(build(cancelled({ eventStartsAt: "nope" }), { previews: false }).body, "An event you RSVP'd to was cancelled");
});

test("a cancelled event always pushes: no switch can turn it off, and it wakes the phone", () => {
  assert.ok(!(P.PUSH_KINDS as readonly string[]).includes("event_cancelled"), "not a Settings switch");
  // A changed event (Dec 9, 2026) is the same kind of receipt.
  assert.deepEqual(P.ALWAYS_ON_PUSH_KINDS, ["event_cancelled", "event_changed"]);
  const prefs = P.parsePushPrefs({ push: { off: ["event_cancelled", "like"] } });
  assert.equal(prefs.off.has("event_cancelled" as never), false, "a saved 'off' is ignored");
  assert.equal(P.pushKindOn(prefs, "event_cancelled"), true);
  assert.equal(P.pushKindOn(prefs, "like"), false);
  assert.equal(P.pushKindOn({ previews: true, off: new Set(["event_cancelled"]) } as never, "event_cancelled"), true);
  assert.deepEqual(P.deliveryFor("event_cancelled"), { ttlSec: 86_400, urgency: "high" });
});

test("a cancelled event's wire shapes carry the club's tap target", () => {
  const m = build(cancelled());
  const web = JSON.parse(P.toWebPush(m)).notification;
  assert.deepEqual([web.title, web.navigate, web.tag], ["Event cancelled", `${ORIGIN}/orgs/chess`, `event_cancelled:${NOTICE}`]);
  const fcm = P.toFcm(m, "token");
  assert.deepEqual(fcm.data, { url: `${ORIGIN}/orgs/chess`, tag: `event_cancelled:${NOTICE}`, kind: "event_cancelled" });
  assert.equal(fcm.android?.notification?.channel_id, "activity");
});

// ── A join request, to an owner or officer (Oct 22, 2026) ───────────────────

const joinRequest = (club: PushClub = PUBLIC_CLUB): PushEvent => ({
  kind: "org_join_request",
  actor: MAYA,
  orgId: ORG,
  club,
});

test("a join request: the asker's name, the club only when it may be named, the requests page", () => {
  const m = build(joinRequest());
  assert.equal(m.kind, "org_join_request");
  assert.equal(m.title, "Maya Lopez");
  assert.equal(m.body, "Asked to join Chess Club");
  assert.equal(m.url, `${ORIGIN}/orgs/chess/tools/requests`);
  assert.equal(m.tag, `org_join_request:${ORG}`, "one line per club, updated in place");
  assert.equal(m.chat, false);
  const secret: PushClub[] = [
    { ...PUBLIC_CLUB, join_policy: "invite" },
    { ...PUBLIC_CLUB, audience: "iu" },
    { ...PUBLIC_CLUB, is_public: false },
    { ...PUBLIC_CLUB, hidden_at: "2026-09-01T00:00:00Z" },
  ];
  for (const club of secret) {
    assert.equal(build(joinRequest(club)).body, "Asked to join your club", JSON.stringify(club));
  }
  assert.equal(build(joinRequest(), { previews: false }).body, "Asked to join your club");
  assert.equal(build(joinRequest({ ...PUBLIC_CLUB, handle: null })).url, `${ORIGIN}/campus?tab=orgs`);
  assert.equal(build(joinRequest({ ...PUBLIC_CLUB, name: BLOCKED })).body, "Asked to join your club");
  assert.equal(build({ ...joinRequest(), actor: { name: null, handle: null } } as PushEvent).title, "Someone");
});

test("a join request rides the Club invites switch: no switch of its own, never always-on", () => {
  assert.ok(!(P.PUSH_KINDS as readonly string[]).includes("org_join_request"), "not a Settings switch");
  assert.ok(!P.ALWAYS_ON_PUSH_KINDS.includes("org_join_request"));
  assert.equal(P.switchFor("org_join_request"), "org_invite");
  assert.equal(P.switchFor("like"), "like", "every other kind is its own switch");
  assert.equal(P.pushKindOn(P.parsePushPrefs({}), "org_join_request"), true, "on by default");
  assert.equal(P.pushKindOn(P.parsePushPrefs({ push: { off: ["org_invite"] } }), "org_join_request"), false);
  assert.equal(P.pushKindOn(P.parsePushPrefs({ push: { off: ["org_request_approved"] } }), "org_join_request"), true);
  // A hand-saved "org_join_request" in `off` is an unknown kind: ignored.
  const saved = P.parsePushPrefs({ push: { off: ["org_join_request"] } });
  assert.equal(saved.off.has("org_join_request" as never), false);
  assert.equal(P.pushKindOn(saved, "org_join_request"), true);
  assert.deepEqual(P.deliveryFor("org_join_request"), { ttlSec: 86_400, urgency: "normal" });
});

test("a join request's wire shapes carry the requests page and the activity channel", () => {
  const m = build(joinRequest());
  const web = JSON.parse(P.toWebPush(m)).notification;
  assert.deepEqual([web.title, web.body, web.navigate], ["Maya Lopez", "Asked to join Chess Club", `${ORIGIN}/orgs/chess/tools/requests`]);
  const fcm = P.toFcm(m, "token");
  assert.deepEqual(fcm.data, { url: `${ORIGIN}/orgs/chess/tools/requests`, tag: `org_join_request:${ORG}`, kind: "org_join_request" });
  assert.equal(fcm.android?.notification?.channel_id, "activity");
});

// ── The Dec 9, 2026 kinds (migration 20261209120000) ────────────────────────

const EVENT = "55555555-5555-4555-8555-555555555555";
// Fri Nov 13 2026, 7:00 PM on campus (EST, UTC-5).
const EV_START = "2026-11-14T00:00:00Z";
const INVITE_ONLY: PushClub = { ...PUBLIC_CLUB, join_policy: "invite" };
const flat = (t: string) => t.replace(/\s/g, " ");
const eventNotice = (
  kind: "event_new" | "event_changed" | "event_reminder_day" | "event_reminder_hour",
  club: PushClub | null = PUBLIC_CLUB,
  title: string | null = "Blitz night",
): PushEvent => ({ kind, eventId: EVENT, club, eventTitle: title, eventStartsAt: EV_START });

test("the new switches: five keys, two of them covering several kinds; a change is always on", () => {
  for (const k of ["event_new", "board_post", "event_reminder", "club_role", "repost"]) {
    assert.ok((P.PUSH_KINDS as readonly string[]).includes(k), k);
  }
  for (const k of ["event_changed", "event_reminder_day", "event_reminder_hour", "org_role_given", "org_verified", "org_verify_asked"]) {
    assert.ok(!(P.PUSH_KINDS as readonly string[]).includes(k), `${k} has no switch of its own`);
  }
  assert.equal(P.switchFor("event_reminder_day"), "event_reminder");
  assert.equal(P.switchFor("event_reminder_hour"), "event_reminder");
  for (const k of ["org_role_given", "org_verified", "org_verify_asked"] as const) assert.equal(P.switchFor(k), "club_role");
  const off = P.parsePushPrefs({ push: { off: ["event_reminder", "club_role", "event_new", "event_changed"] } });
  assert.equal(P.pushKindOn(off, "event_reminder_hour"), false);
  assert.equal(P.pushKindOn(off, "org_verified"), false);
  assert.equal(P.pushKindOn(off, "event_new"), false);
  assert.equal(P.pushKindOn(off, "board_post"), true);
  assert.equal(P.pushKindOn(off, "event_changed"), true, "a saved 'off' can't silence a change");
});

test("club kinds speak from the club, name it only when it may be named, and open the club", () => {
  const club = (kind: "org_role_given" | "org_verified" | "org_verify_asked" | "board_post", c = PUBLIC_CLUB) =>
    build({ kind, orgId: ORG, club: c });
  assert.deepEqual([club("org_role_given").title, club("org_role_given").body], ["New role", "Chess Club gave you a new role"]);
  assert.equal(club("org_verified").body, "Vibe verified Chess Club");
  assert.equal(club("board_post").body, "Chess Club posted on the Board");
  assert.equal(club("org_verify_asked").body, "Chess Club asked to be verified");
  assert.equal(club("org_role_given").url, `${ORIGIN}/orgs/chess`);
  assert.equal(club("org_verify_asked").url, `${ORIGIN}/admin?tab=clubs`);
  // R24: a Board post lands on the Board tab, not the club's Posts.
  assert.equal(club("board_post").url, `${ORIGIN}/orgs/chess?tab=board`);
  assert.equal(club("board_post").tag, `board_post:${ORG}`);
  // Invite-only (the new SAE page is one), previews off, a name the filter refuses.
  assert.equal(club("org_role_given", INVITE_ONLY).body, "One of your clubs gave you a new role");
  assert.doesNotMatch(club("org_role_given", INVITE_ONLY).body, /Chess/);
  assert.equal(club("org_verified", INVITE_ONLY).body, "Vibe verified your club");
  assert.equal(club("board_post", { ...PUBLIC_CLUB, name: BLOCKED }).body, "One of your clubs posted on the Board");
  assert.equal(build({ kind: "org_verify_asked", orgId: ORG, club: PUBLIC_CLUB }, { previews: false }).body, "A club asked to be verified");
  for (const k of ["org_role_given", "org_verified", "org_verify_asked", "board_post"] as const) {
    assert.doesNotMatch(club(k).title + club(k).body, /Maya/);
  }
});

test("event kinds: the club and the event only when nameable with previews on; the time always", () => {
  assert.equal(flat(build(eventNotice("event_new")).body), "Chess Club: Blitz night (Fri, Nov 13, 7:00 PM)");
  assert.equal(flat(build(eventNotice("event_changed")).body), "Chess Club changed the time or place of Blitz night (Fri, Nov 13, 7:00 PM)");
  assert.equal(flat(build(eventNotice("event_reminder_day")).body), "Blitz night · Fri, Nov 13, 7:00 PM");
  assert.equal(flat(build(eventNotice("event_reminder_hour")).body), "Blitz night starts at 7:00 PM");
  assert.deepEqual(
    (["event_new", "event_changed", "event_reminder_day", "event_reminder_hour"] as const).map((k) => build(eventNotice(k)).title),
    ["New event", "Event changed", "Coming up", "Starting soon"],
  );
  // Invite-only, previews off, no club at all: no club and no event title.
  for (const over of [{ club: INVITE_ONLY }, { previews: false }, { club: null }]) {
    const c = "club" in over ? over.club : PUBLIC_CLUB;
    const previews = !("previews" in over);
    assert.equal(flat(build(eventNotice("event_new", c), { previews }).body), "A club you're in or follow added an event (Fri, Nov 13, 7:00 PM)");
    // C3: true for a follower who isn't a member and a member who doesn't follow.
    assert.doesNotMatch(build(eventNotice("event_new", c), { previews }).body, /One of your clubs|A club you follow/);
    assert.equal(flat(build(eventNotice("event_changed", c), { previews }).body), "An event you RSVP'd to changed its time or place (Fri, Nov 13, 7:00 PM)");
    assert.equal(flat(build(eventNotice("event_reminder_hour", c), { previews }).body), "An event you RSVP'd to starts at 7:00 PM");
    // Dec 15, 2026: reminders reach Going and Interested, so never "going to".
    assert.equal(flat(build(eventNotice("event_reminder_day", c), { previews }).body), "An event you RSVP'd to · Fri, Nov 13, 7:00 PM");
    for (const k of ["event_reminder_day", "event_reminder_hour"] as const) {
      assert.doesNotMatch(build(eventNotice(k, c), { previews }).body, /going to/);
    }
  }
  // A title the filter refuses is left out, never the time.
  assert.equal(flat(build(eventNotice("event_new", PUBLIC_CLUB, BLOCKED)).body), "Chess Club: a new event (Fri, Nov 13, 7:00 PM)");
  // Never "tomorrow" or "in an hour": a push can land late.
  for (const k of ["event_new", "event_changed", "event_reminder_day", "event_reminder_hour"] as const) {
    const m = build(eventNotice(k));
    assert.doesNotMatch(m.title + m.body, /tomorrow|in an hour/i);
    assert.ok(Array.from(m.body).length <= P.BODY_MAX);
  }
});

test("event kinds open the event on its club's page, else the Events tab; one tag per event", () => {
  assert.equal(build(eventNotice("event_new")).url, `${ORIGIN}/orgs/chess?event=${EVENT}`);
  assert.equal(build(eventNotice("event_reminder_day", null)).url, `${ORIGIN}/campus?tab=events&event=${EVENT}`);
  assert.equal(build(eventNotice("event_changed")).tag, `event_changed:${EVENT}`);
});

test("a repost: the name and a plain line, never the post", () => {
  const m = build({ kind: "repost", actor: MAYA, postId: POST });
  assert.deepEqual([m.title, m.body, m.url, m.tag], ["Maya Lopez", "Reposted your post", `${ORIGIN}/posts/${POST}`, `repost:${POST}`]);
});

test("delivery for the new kinds: a change and the hour reminder wake the phone, a repost waits", () => {
  assert.deepEqual(P.deliveryFor("event_changed"), { ttlSec: 86_400, urgency: "high" });
  assert.deepEqual(P.deliveryFor("event_reminder_hour"), { ttlSec: 3_600, urgency: "high" });
  assert.deepEqual(P.deliveryFor("event_reminder_day"), { ttlSec: 21_600, urgency: "normal" });
  assert.deepEqual(P.deliveryFor("repost"), { ttlSec: 3_600, urgency: "low" });
  for (const k of ["event_new", "board_post", "org_role_given", "org_verified", "org_verify_asked"] as const) {
    assert.deepEqual(P.deliveryFor(k), { ttlSec: 86_400, urgency: "normal" }, k);
  }
});

// ── "By request" events (Dec 11, 2026, migration 20261211180000) ────────────

const requestNotice = (
  kind: "event_request" | "event_request_approved",
  club: PushClub | null = PUBLIC_CLUB,
  title: string | null = "Blitz night",
): PushEvent => ({ kind, eventId: EVENT, club, eventTitle: title, eventStartsAt: EV_START });

test("an ask to go: officers hear which event, never who asked; it opens the club's Requests", () => {
  const m = build(requestNotice("event_request"));
  assert.equal(m.title, "New requests to go");
  assert.equal(flat(m.body), "Blitz night (Fri, Nov 13, 7:00 PM)");
  assert.equal(m.url, `${ORIGIN}/orgs/chess/tools/requests`);
  // One line per event that updates: a busy night is one notification.
  assert.equal(m.tag, `event_request:${EVENT}`);
  // Not nameable, previews off, a title the filter refuses: no title, still the time.
  for (const [ev, previews] of [
    [requestNotice("event_request", INVITE_ONLY), true],
    [requestNotice("event_request"), false],
    [requestNotice("event_request", PUBLIC_CLUB, BLOCKED), true],
  ] as const) {
    assert.equal(flat(build(ev, { previews }).body), "One of your club's events (Fri, Nov 13, 7:00 PM)");
  }
  assert.equal(build(requestNotice("event_request", { ...PUBLIC_CLUB, handle: null })).url, `${ORIGIN}/campus?tab=orgs`);
  // The PushEvent has no actor: nothing on the lock screen can name the asker.
  assert.equal("actor" in requestNotice("event_request"), false);
});

test("an approval: \"You're in\", the club and event only when nameable, never the officer", () => {
  const m = build(requestNotice("event_request_approved"));
  assert.equal(m.title, "You're in");
  assert.equal(m.body, "Chess Club approved your request to go to Blitz night.");
  assert.equal(m.url, `${ORIGIN}/orgs/chess?event=${EVENT}`);
  assert.equal(m.tag, `event_request_approved:${EVENT}`);
  for (const [ev, previews] of [
    [requestNotice("event_request_approved", INVITE_ONLY), true],
    [requestNotice("event_request_approved", null), true],
    [requestNotice("event_request_approved"), false],
  ] as const) {
    assert.equal(build(ev, { previews }).body, "Your request to go to an event was approved.");
  }
  assert.equal(
    build(requestNotice("event_request_approved", PUBLIC_CLUB, BLOCKED)).body,
    "Chess Club approved your request to go to an event.",
  );
  const long = build(requestNotice("event_request_approved", PUBLIC_CLUB, "x".repeat(200))).body;
  assert.ok(Array.from(long).length <= P.BODY_MAX, long);
  assert.match(long, /^Chess Club approved your request to go to x+….$/);
});

test("both request kinds ride shared switches: asks with Club invites, approvals with approvals", () => {
  for (const k of ["event_request", "event_request_approved"]) {
    assert.ok(!(P.PUSH_KINDS as readonly string[]).includes(k), `${k} has no switch of its own`);
    assert.ok(!(P.ALWAYS_ON_PUSH_KINDS as readonly string[]).includes(k), `${k} is not always on`);
  }
  assert.equal(P.switchFor("event_request"), "org_invite");
  assert.equal(P.switchFor("event_request_approved"), "org_request_approved");
  assert.equal(P.pushKindOn(P.parsePushPrefs({ push: { off: ["org_invite"] } }), "event_request"), false);
  assert.equal(P.pushKindOn(P.parsePushPrefs({ push: { off: ["org_request_approved"] } }), "event_request_approved"), false);
  assert.equal(P.pushKindOn(P.parsePushPrefs({}), "event_request"), true);
  assert.deepEqual(P.deliveryFor("event_request"), { ttlSec: 86_400, urgency: "normal" });
  assert.deepEqual(P.deliveryFor("event_request_approved"), { ttlSec: 86_400, urgency: "normal" });
});

// ── An event update, and handing a club over (Dec 14, 2026) ─────────────────

const UPDATE = "66666666-6666-4666-8666-666666666666";
const update = (text: string | null, club: PushClub | null = PUBLIC_CLUB): PushEvent => ({
  kind: "event_update", eventId: EVENT, updateId: UPDATE, club, text,
});
const UPDATE_PLAIN = "An event you're going to has an update.";

test("an update: the club and its words together, or one plain line", () => {
  const m = build(update("The door is on\nthe 11th Street side."));
  assert.deepEqual([m.title, m.body], ["Event update", "Chess Club: The door is on the 11th Street side."]);
  assert.equal(m.url, `${ORIGIN}/orgs/chess?event=${EVENT}`);
  assert.equal(m.chat, false);
  // The words alone can give a club away, so they never show without its name.
  for (const club of [
    INVITE_ONLY, { ...PUBLIC_CLUB, audience: "iu" }, { ...PUBLIC_CLUB, is_public: false },
    { ...PUBLIC_CLUB, hidden_at: "2026-09-01T00:00:00Z" }, { ...PUBLIC_CLUB, name: BLOCKED }, null,
  ]) {
    assert.equal(build(update("Bring the pledge list.", club)).body, UPDATE_PLAIN, JSON.stringify(club));
  }
  assert.equal(build(update("Bring the list."), { previews: false }).body, UPDATE_PLAIN);
  for (const text of [BLOCKED, "   ", null]) assert.equal(build(update(text)).body, UPDATE_PLAIN);
  // The longest an update can be still fits the lock screen's 100.
  const long = build(update("word ".repeat(56))).body;
  assert.ok(Array.from(long).length <= P.BODY_MAX && long.startsWith("Chess Club: word") && long.endsWith("…"), long);
});

test("an update: a tag each, the reminders' switch, and it wakes the phone for 6 hours", () => {
  assert.equal(build(update("a")).tag, `event_update:${UPDATE}`);
  assert.equal(P.switchFor("event_update"), "event_reminder");
  assert.ok(!P.ALWAYS_ON_PUSH_KINDS.includes("event_update"), "free text can be turned off");
  assert.ok(!(P.PUSH_KINDS as readonly string[]).includes("event_update"), "no switch of its own");
  assert.equal(P.pushKindOn(P.parsePushPrefs({ push: { off: ["event_reminder"] } }), "event_update"), false);
  assert.equal(P.pushKindOn(P.parsePushPrefs({}), "event_update"), true);
  assert.deepEqual(P.deliveryFor("event_update"), { ttlSec: 21_600, urgency: "high" });
});

test("a hand-over names the club only when it may be named, never a person, and rides the roles switch", () => {
  const b = (kind: "club_handover_offer" | "club_handover_done" | "club_handover_declined", club = PUBLIC_CLUB) =>
    build({ kind, orgId: ORG, club });
  assert.equal(b("club_handover_offer").body, "Chess Club wants you to be its owner");
  assert.equal(b("club_handover_done").body, "Chess Club has a new owner");
  assert.equal(b("club_handover_declined").body, "Your officer said no to taking over Chess Club");
  assert.equal(b("club_handover_offer", INVITE_ONLY).body, "One of your clubs wants you to be its owner");
  assert.equal(b("club_handover_done", INVITE_ONLY).body, "One of your clubs has a new owner");
  assert.equal(b("club_handover_declined", INVITE_ONLY).body, "Your officer said no to taking over your club");
  assert.equal(b("club_handover_offer").url, `${ORIGIN}/orgs/chess/tools/settings`);
  assert.equal(b("club_handover_declined").url, `${ORIGIN}/orgs/chess/tools/settings`);
  assert.equal(b("club_handover_done").url, `${ORIGIN}/orgs/chess`);
  for (const k of ["club_handover_offer", "club_handover_done", "club_handover_declined"] as const) {
    assert.equal(P.switchFor(k), "club_role", k);
    assert.deepEqual(P.deliveryFor(k), { ttlSec: 86_400, urgency: "normal" }, k);
    assert.ok(Array.from(b(k, { ...PUBLIC_CLUB, name: "W".repeat(60) }).body).length <= P.BODY_MAX, k);
  }
});
