/**
 * An event's club must be named by its link (Dec 11, 2026).
 *
 * Since 20261211180000 (invited clubs), `event_invited_clubs` is a second path
 * from `events` to `orgs`, so a bare `org:orgs(...)` inside an events read is
 * ambiguous: PostgREST refuses the whole read (PGRST201) and the route 500s
 * or shows nothing. Upcoming events, the calendar and its .ics files, an
 * event's .ics and search all broke that way the day #47 shipped. Every
 * embed of a club from an event names the event's own club,
 * `orgs!events_org_id_fkey(...)`.
 *
 * The scan: in every source file, a `orgs(` embed with no `!hint` is an
 * error when the read it belongs to starts from events (`from("events")` or
 * `events!inner(` / `event:events(` within the six lines above it).
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";

const root = new URL("../../../", import.meta.url).pathname;

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) files(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.ts$/.test(name)) out.push(p);
  }
  return out;
}

const EVENTS_READ = /from\(\s*["']events["']\s*\)|events(!inner)?\(|event:events/;
const BARE_ORG_EMBED = /\borgs\(/;

test("every club embedded in an events read names the event's own link", () => {
  const bad: string[] = [];
  for (const file of files(join(root, "src"))) {
    const lines = readFileSync(file, "utf8").split("\n");
    lines.forEach((line, i) => {
      if (/^\s*(\*|\/\/)/.test(line) || !BARE_ORG_EMBED.test(line)) return;
      // Only string text: a select is a quoted string.
      if (!/["'`][^"'`]*\borgs\(/.test(line)) return;
      const above = lines.slice(Math.max(0, i - 6), i + 1).join("\n");
      if (EVENTS_READ.test(above)) bad.push(`${relative(root, file)}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(bad, [], `name the link: orgs!events_org_id_fkey(...)\n${bad.join("\n")}`);
});

test("the five reads that broke still name it", () => {
  for (const path of [
    "src/app/api/me/upcoming-events/route.ts",
    "src/app/api/me/calendar/route.ts",
    "src/app/api/me/calendar/ics/route.ts",
    "src/app/api/events/[id]/ics/route.ts",
    "src/app/api/search/route.ts",
  ]) {
    assert.match(readFileSync(join(root, path), "utf8"), /orgs!events_org_id_fkey\(/, path);
  }
});
