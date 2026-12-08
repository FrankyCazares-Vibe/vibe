/**
 * Tests for `log-view.ts` (the Club log page, Dec 7, 2026): day headers and
 * times in campus time, the officer's initials, grouping lines by day.
 *
 * Run with:
 *   node --test 'src/app/orgs/[[]handle]/tools/log/log-view.test.ts'
 */
import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test } from "node:test";

// The "@/" alias, as the other tests resolve it (src/lib/chat/when.test.ts).
type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (s: string, c: unknown, n: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("log-view.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../../../../", import.meta.url);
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

const specifier = "./log-view.ts";
const view = (await import(specifier)) as typeof import("./log-view");

// Mon Dec 7, 2026, 9:00 PM in Indianapolis (EST, UTC-5) = Dec 8, 02:00 UTC.
const NOW = new Date("2026-12-08T02:00:00Z");

const line = (id: string, at: string, sub: string | null = null) => ({
  id,
  at,
  actor_label: "Casey",
  line: "posted an event",
  sub,
  kind: "event_posted",
});

test("day headers read on the campus calendar, not UTC", () => {
  // 02:00 UTC Dec 8 is still Dec 7 on campus: Today.
  assert.equal(view.dayHeader("2026-12-08T01:30:00Z", NOW), "Today");
  assert.equal(view.dayHeader("2026-12-07T14:00:00Z", NOW), "Today");
  // 04:59 UTC Dec 7 = 11:59 PM Dec 6 on campus.
  assert.equal(view.dayHeader("2026-12-07T04:59:00Z", NOW), "Yesterday");
  assert.equal(view.dayHeader("2026-12-03T18:00:00Z", NOW), "Thu, Dec 3");
  assert.equal(view.dayHeader("2025-12-29T18:00:00Z", NOW), "Mon, Dec 29, 2025");
  // A line a little ahead of the phone's clock is Today, never the future.
  assert.equal(view.dayHeader("2026-12-08T09:00:00Z", NOW), "Today");
  assert.equal(view.dayHeader("not a date", NOW), "");
});

test("the design's own date: Mon, Jan 4", () => {
  const jan = new Date("2027-01-06T17:00:00Z");
  assert.equal(view.dayHeader("2027-01-05T01:30:00Z", jan), "Mon, Jan 4");
});

test("times are campus clock times with a plain space", () => {
  assert.equal(view.clockLabel("2026-12-08T00:40:00Z"), "7:40 PM");
  assert.equal(view.clockLabel("2026-12-07T16:05:00Z"), "11:05 AM");
  assert.equal(view.clockLabel(""), "");
});

test("initials: two letters, none for an officer with no name to show", () => {
  assert.equal(view.actorInitials("Casey"), "CA");
  assert.equal(view.actorInitials("Mary Ann"), "MA");
  assert.equal(view.actorInitials("@jordan_r"), "JR");
  assert.equal(view.actorInitials("Émile"), "ÉM");
  assert.equal(view.actorInitials("A former officer"), "");
  assert.equal(view.actorInitials("An officer"), "");
  assert.equal(view.isNamelessActor("A former officer"), true);
  assert.equal(view.isNamelessActor("Casey"), false);
});

test("lines group under day headers in the order they came", () => {
  const groups = view.groupByDay(
    [
      line("a", "2026-12-08T00:40:00Z"),
      line("b", "2026-12-08T00:02:00Z"),
      line("c", "2026-12-06T21:15:00Z"),
      line("d", "bad"),
      line("e", "2026-12-03T18:00:00Z"),
    ],
    NOW,
  );
  assert.deepEqual(
    groups.map((g) => [g.label, g.lines.map((l) => l.id)]),
    [
      ["Today", ["a", "b"]],
      ["Yesterday", ["c", "d"]],
      ["Thu, Dec 3", ["e"]],
    ],
  );
});

test("Load more skips lines already showing; bad rows are dropped", () => {
  const merged = view.appendLines([line("a", "2026-12-08T00:40:00Z")], [line("a", "x"), line("b", "2026-12-07T00:40:00Z")]);
  assert.deepEqual(merged.map((l) => l.id), ["a", "b"]);

  const parsed = view.toLines([
    { id: "1", at: "2026-12-07T00:00:00Z", actor_label: "", line: "deleted a post", sub: "", kind: "post_deleted" },
    { id: 2, at: "x", line: "y" },
    null,
  ]);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].actor_label, "An officer");
  assert.equal(parsed[0].sub, null);
  assert.deepEqual(view.toLines("nope"), []);
});
