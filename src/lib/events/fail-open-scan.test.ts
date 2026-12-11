/**
 * A source scan for the two ways an event read fails OPEN (design 6, B5a;
 * Dec 11, 2026, 20261211180000).
 *
 * 1. VISIBILITY. Since invited clubs, `events.visibility` has a third word
 *    ("invited"). A test of exactly "members" lets an invited event through
 *    as if it were for everyone. Every such test outside the three files
 *    that own the words (`members-only.ts`, `validate.ts`, `admission.ts`)
 *    must use `eventIsClosed` (true unless exactly "everyone") or the
 *    part_state rule instead. Only VISIBILITY reads are matched: a bare
 *    `=== "members"` is also a club-link kind, a tool id and a tab.
 *    A line that compares composer state, not a stored event, may say so
 *    with `// fail-open-scan: ok <why>` on that line.
 *
 * 2. HIDDEN EVENTS. An event deleted after it ended, or once people checked
 *    in, is hidden (`deleted_at` set, call 14), not removed. Every
 *    `from("events")` or `readIn<…>(client, "events"` READ in the sweep list
 *    must name `deleted_at` (a filter, a select that the caller then checks,
 *    or a comment saying how it is handled) or carry `// upcoming only`, in
 *    the read's own chain or the three lines above it. Writes are not reads.
 *
 * Run with:
 *   node --test src/lib/events/fail-open-scan.test.ts
 *
 * Pure: reads files, no `@/` imports, no database.
 */

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const SRC = join(ROOT, "src");

/** The files that own the visibility words; they may compare them directly. */
const WORD_OWNERS = new Set([
  "src/components/events/members-only.ts",
  "src/lib/events/validate.ts",
  "src/lib/events/admission.ts",
]);

/** Visibility reads that fail open on a third word (design 6, exact). */
export const VISIBILITY_PATTERNS: readonly RegExp[] = [
  /visibility\)?\s*[!=]==?\s*["']members["']/,
  /eventVisibilityOf\([^)]*\)\s*[!=]==?\s*["']members["']/,
  /eventVisibility\([^)]*\)\s*[!=]==?\s*["']members["']/,
  /\.(eq|neq)\(\s*["']visibility["']\s*,\s*["']members["']/,
];

const LINE_OK = /\/\/\s*fail-open-scan:\s*ok\b/;

/** The sweep list: batch 5 plus dispatch, the club delete and the cover route. */
export const SWEEP_FILES: readonly string[] = [
  "src/app/api/me/threads/[id]/cards/route.ts",
  "src/app/api/me/club-boards/route.ts",
  "src/lib/chat/message-read.ts",
  "src/lib/chat/cards/hydrate.ts",
  "src/lib/chat/cards/snapshot.ts",
  "src/lib/chat/rooms.ts",
  "src/lib/chat/event-refs.ts",
  "src/lib/orgs/leave-rsvps.ts",
  "src/app/api/orgs/[slug]/join/route.ts",
  "src/app/api/events/recent/route.ts",
  "src/app/api/me/calendar/route.ts",
  "src/app/api/me/calendar/ics/route.ts",
  "src/app/api/me/inbox/route.ts",
  "src/app/api/me/route.ts",
  "src/app/api/me/upcoming-events/route.ts",
  "src/app/api/search/route.ts",
  "src/lib/otto/desk-server.ts",
  "src/app/api/orgs/[slug]/space/route.ts",
  "src/app/campus/checkin/[id]/page.tsx",
  "src/app/campus/checkin/[id]/door/page.tsx",
  "src/lib/club-links/setup.ts",
  "src/app/api/me/otto/route.ts",
  "src/lib/orgs/delete-club.ts",
  "src/lib/push/dispatch.ts",
  "src/app/api/events/[id]/cover/route.ts",
];

const EVENTS_READ = /\bfrom\(\s*["']events["']\s*\)|\breadIn(?:<[^>]*>)?\(\s*\w+\s*,\s*["']events["']/g;
const NEXT_READ = /\bfrom\(|\breadIn(?:<[^>]*>)?\(/g;
const WRITE = /\.(insert|update|upsert|delete)\(/;
const HANDLED = /deleted_at|\/\/\s*upcoming only/;

function walk(dir: string, out: string[]): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(path);
  }
  return out;
}

const rel = (path: string) => relative(ROOT, path).split(sep).join("/");

/** Every `file:line  text` in `src/` that tests visibility against exactly "members". */
export function visibilityFailOpenSites(files: readonly string[]): string[] {
  const hits: string[] = [];
  for (const path of files) {
    const name = rel(path);
    if (WORD_OWNERS.has(name)) continue;
    readFileSync(path, "utf8")
      .split("\n")
      .forEach((line, i) => {
        if (LINE_OK.test(line)) return;
        if (VISIBILITY_PATTERNS.some((re) => re.test(line))) hits.push(`${name}:${i + 1}  ${line.trim()}`);
      });
  }
  return hits;
}

/** Every events read in `text` that names neither `deleted_at` nor `// upcoming only`. */
export function unhandledEventReads(name: string, text: string): string[] {
  const hits: string[] = [];
  // Line comments blanked to the same length, so a `;` in one ends nothing.
  const code = text.replace(/(^|\s)\/\/.*$/gm, (c) => " ".repeat(c.length));
  for (const m of text.matchAll(EVENTS_READ)) {
    const start = m.index ?? 0;
    const afterStart = start + m[0].length;
    // The read's own chain: up to its statement's end (a `;` outside a line
    // comment) or the next read.
    const semi = code.indexOf(";", afterStart);
    NEXT_READ.lastIndex = afterStart;
    const next = NEXT_READ.exec(text);
    const ends = [semi, next ? next.index : -1].filter((n) => n >= 0);
    const end = ends.length > 0 ? Math.min(...ends) : text.length;
    const chain = text.slice(start, end);
    if (WRITE.test(chain)) continue;
    const lineNo = text.slice(0, start).split("\n").length;
    const above = text.split("\n").slice(Math.max(0, lineNo - 4), lineNo - 1).join("\n");
    if (HANDLED.test(chain) || HANDLED.test(above)) continue;
    hits.push(`${name}:${lineNo}  ${text.split("\n")[lineNo - 1].trim()}`);
  }
  return hits;
}

test("the patterns catch the fail-open shapes and leave the safe ones", () => {
  const caught = [
    'if (eventVisibilityOf(event.visibility) === "members") {',
    'const shown = events.filter((e) => e.visibility !== "members");',
    "query.eq('visibility', 'members')",
    'eventVisibility(row) == "members"',
  ];
  for (const line of caught) assert.ok(VISIBILITY_PATTERNS.some((re) => re.test(line)), line);
  const safe = [
    'if (eventIsClosed(event.visibility)) {',
    'query.eq("visibility", "everyone")',
    'if (link.kind === "members") return;',
    '.or("visibility.neq.everyone,deleted_at.not.is.null")',
    'visibility: "members",',
  ];
  for (const line of safe) assert.ok(!VISIBILITY_PATTERNS.some((re) => re.test(line)), line);
});

test("the hidden-event check: a filter, a marker or a write passes; a bare read is named", () => {
  const ok = [
    'const r = await service.from("events").select("id").eq("org_id", x).is("deleted_at", null);',
    '// upcoming only\nconst r = await supabase.from("events").select("id").gt("ends_at", now);',
    'const r = await service\n  .from("events")\n  // gone; until then\n  .is("deleted_at", null)\n  .maybeSingle();',
    'await service.from("events").update({ deleted_at: now }).eq("id", id);',
    'const r = await readIn<EventRow>(service, "events", "id, deleted_at", "id", ids);',
  ];
  for (const text of ok) assert.deepEqual(unhandledEventReads("x.ts", text), [], text);
  const bare = 'const a = service.from("events").select("id");\nconst b = service.from("rsvps").select("deleted_at");';
  assert.deepEqual(unhandledEventReads("x.ts", bare), ['x.ts:1  const a = service.from("events").select("id");']);
  // The next read in the same Promise.all never vouches for an earlier one.
  const pair = 'await Promise.all([\n  service.from("events").select("id"),\n  service.from("events").select("id").is("deleted_at", null),\n]);';
  assert.deepEqual(unhandledEventReads("x.ts", pair), ['x.ts:2  service.from("events").select("id"),']);
});

test("no visibility test in src/ fails open on a third word", () => {
  const hits = visibilityFailOpenSites(walk(SRC, []));
  assert.deepEqual(hits, [], `use eventIsClosed (or part_state) at:\n${hits.join("\n")}`);
});

test("every events read in the sweep list handles a hidden event", () => {
  const missing = SWEEP_FILES.filter((name) => !existsSync(join(ROOT, name)));
  assert.deepEqual(missing, [], "the sweep list names files that are not there");
  const hits = SWEEP_FILES.flatMap((name) => unhandledEventReads(name, readFileSync(join(ROOT, name), "utf8")));
  assert.deepEqual(hits, [], `filter deleted_at (or mark "// upcoming only") at:\n${hits.join("\n")}`);
});
