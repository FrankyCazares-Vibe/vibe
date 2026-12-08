/**
 * Tests for `up-next-memory.ts`: what this browser remembers about Up next
 * (Hide and Finish, Dec 7, 2026). The note's shape, pruning, and that it
 * never throws when storage is missing or refuses.
 *
 * Run from this folder (the brackets in the path read as a glob otherwise):
 *   node --test up-next-memory.test.ts
 */
import assert from "node:assert/strict";
import { test } from "node:test";

// A variable specifier, as club-voice.test.ts: `node --test` needs the ".ts",
// and the type check refuses a literal one.
const specifier = "./up-next-memory.ts";
const memory = (await import(specifier)) as typeof import("./up-next-memory");
const { DONE_KEY, HIDDEN_KEY, KEEP_MS, MAX_MARKS, markedIds, parseMarks, readMarksRaw, setMark, subscribeMarks, withMark } =
  memory;

const DAY = 24 * 3_600_000;
const NOW = Date.parse("2026-12-07T18:00:00Z");

function fakeStorage(): { getItem(k: string): string | null; setItem(k: string, v: string): void; data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
  };
}

test("an unreadable note is an empty one", () => {
  assert.deepEqual(parseMarks(null), {});
  assert.deepEqual(parseMarks(""), {});
  assert.deepEqual(parseMarks("{not json"), {});
  assert.deepEqual(parseMarks("[1,2]"), {});
  assert.deepEqual(parseMarks("42"), {});
  // Bad entries are dropped one by one; good ones stay.
  assert.deepEqual(parseMarks(JSON.stringify({ a: 1, b: "x", c: null, ["x".repeat(101)]: 2 })), { a: 1 });
});

test("set, unset, and the ids as a set", () => {
  const one = withMark({}, "blitz", true, NOW);
  assert.deepEqual(one, { blitz: NOW });
  assert.deepEqual(withMark(one, "blitz", false, NOW), {});
  assert.deepEqual([...markedIds(JSON.stringify(one))], ["blitz"]);
});

test("entries older than about two months are pruned on write", () => {
  const old = { stale: NOW - KEEP_MS - 1, edge: NOW - KEEP_MS, fresh: NOW - DAY };
  assert.deepEqual(Object.keys(withMark(old, "new", true, NOW)).sort(), ["edge", "fresh", "new"]);
});

test("the note keeps only the newest entries", () => {
  let marks = {};
  for (let i = 0; i < MAX_MARKS + 25; i++) marks = withMark(marks, `e${i}`, true, NOW - (MAX_MARKS + 25 - i) * 1000);
  const kept = Object.keys(marks);
  assert.equal(kept.length, MAX_MARKS);
  assert.ok(kept.includes(`e${MAX_MARKS + 24}`));
  assert.ok(!kept.includes("e0"));
});

test("writes go to storage under one key per note, and listeners hear them", () => {
  const s = fakeStorage();
  let heard = 0;
  const stop = subscribeMarks(() => heard++);
  assert.equal(setMark(HIDDEN_KEY, "blitz", true, NOW, s), true);
  assert.equal(setMark(DONE_KEY, "rapid", true, NOW, s), true);
  assert.deepEqual([...markedIds(readMarksRaw(HIDDEN_KEY, s))], ["blitz"]);
  assert.deepEqual([...markedIds(readMarksRaw(DONE_KEY, s))], ["rapid"]);
  assert.deepEqual([...s.data.keys()].sort(), [DONE_KEY, HIDDEN_KEY].sort());
  assert.equal(setMark(HIDDEN_KEY, "blitz", false, NOW, s), true);
  assert.deepEqual([...markedIds(readMarksRaw(HIDDEN_KEY, s))], []);
  assert.equal(heard, 3);
  stop();
  setMark(HIDDEN_KEY, "x", true, NOW, s);
  assert.equal(heard, 3);
});

test("an id that isn't one is refused", () => {
  const s = fakeStorage();
  assert.equal(setMark(HIDDEN_KEY, "", true, NOW, s), false);
  assert.equal(setMark(HIDDEN_KEY, "x".repeat(101), true, NOW, s), false);
  assert.equal(s.data.size, 0);
});

test("storage that refuses: never throws, and the note lives in memory until it works again", () => {
  const refusing = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("quota");
    },
  };
  assert.equal(readMarksRaw(DONE_KEY, refusing), null);
  assert.equal(setMark(DONE_KEY, "blitz", true, NOW, refusing), false);
  assert.deepEqual([...markedIds(readMarksRaw(DONE_KEY, refusing))], ["blitz"]);
  // Storage works again: the memory copy is written through and let go.
  const s = fakeStorage();
  assert.equal(setMark(DONE_KEY, "rapid", true, NOW, s), true);
  assert.deepEqual([...markedIds(s.data.get(DONE_KEY))].sort(), ["blitz", "rapid"]);
  assert.deepEqual([...markedIds(readMarksRaw(DONE_KEY, fakeStorage()))], []);
});

test("no window (the server render): reads nothing, writes to memory, never throws", () => {
  assert.equal(typeof (globalThis as { window?: unknown }).window, "undefined");
  assert.equal(readMarksRaw(HIDDEN_KEY), null);
  assert.equal(setMark(HIDDEN_KEY, "blitz", true, NOW), false);
  assert.deepEqual([...markedIds(readMarksRaw(HIDDEN_KEY))], ["blitz"]);
  const stop = subscribeMarks(() => {});
  stop();
});
