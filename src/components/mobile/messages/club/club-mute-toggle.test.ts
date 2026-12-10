/**
 * Tests for `club-mute-toggle.ts`: the bell never says "unmuted" while a
 * Board row is still muted (review of batch B6, Dec 10, 2026).
 *
 * Run with:
 *   node --test src/components/mobile/messages/club/club-mute-toggle.test.ts
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { MuteSend } from "./club-mute-toggle";

const specifier = "./club-mute-toggle.ts";
const { runClubMuteToggle } = (await import(specifier)) as typeof import("./club-mute-toggle");

function fakeSend(failing: string[] = []): { send: MuteSend; calls: Array<[string, boolean]> } {
  const calls: Array<[string, boolean]> = [];
  const send: MuteSend = async (id, quiet) => {
    calls.push([id, quiet]);
    return { ok: !failing.includes(id) };
  };
  return { send, calls };
}

test("unmute: Board first, then Lounge; both clear -> unmuted", async () => {
  const { send, calls } = fakeSend();
  const r = await runClubMuteToggle(true, "lounge", "board", send);
  assert.deepEqual(r, { ok: true, muted: false });
  assert.deepEqual(calls, [["board", false], ["lounge", false]]);
});

test("unmute: a failed Board request keeps the bell muted and never touches the Lounge", async () => {
  const { send, calls } = fakeSend(["board"]);
  const r = await runClubMuteToggle(true, "lounge", "board", send);
  assert.deepEqual(r, { ok: false, muted: true });
  assert.deepEqual(calls, [["board", false]]);
});

test("unmute: Board cleared but Lounge failed -> still muted (the Lounge row mutes pushes)", async () => {
  const { send } = fakeSend(["lounge"]);
  const r = await runClubMuteToggle(true, "lounge", "board", send);
  assert.deepEqual(r, { ok: false, muted: true });
});

test("unmute with no Board room: the Lounge alone", async () => {
  const { send, calls } = fakeSend();
  const r = await runClubMuteToggle(true, "lounge", null, send);
  assert.deepEqual(r, { ok: true, muted: false });
  assert.deepEqual(calls, [["lounge", false]]);
});

test("mute: Lounge first, then the Board quietly", async () => {
  const { send, calls } = fakeSend();
  const r = await runClubMuteToggle(false, "lounge", "board", send);
  assert.deepEqual(r, { ok: true, muted: true });
  assert.deepEqual(calls, [["lounge", false], ["board", true]]);
});

test("mute: a failed Lounge request stays unmuted and skips the Board", async () => {
  const { send, calls } = fakeSend(["lounge"]);
  const r = await runClubMuteToggle(false, "lounge", "board", send);
  assert.deepEqual(r, { ok: false, muted: false });
  assert.deepEqual(calls, [["lounge", false]]);
});

test("mute: a failed Board request still leaves the club muted (the Lounge row is enough)", async () => {
  const { send } = fakeSend(["board"]);
  const r = await runClubMuteToggle(false, "lounge", "board", send);
  assert.deepEqual(r, { ok: true, muted: true });
});
