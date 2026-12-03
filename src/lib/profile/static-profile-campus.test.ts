/**
 * The static desktop profile's Campus line and campus picker, pinned to the
 * shared rules (join first, verify later, Dec 1, 2026).
 *
 * public/html/profile.html can't import TS, so the three helpers it draws the
 * Campus line with sit between `// campus-line:start` and
 * `// campus-line:end`; this file runs that block on what the server really
 * sends (`buildVibeUserV1FromProfile`, `campusUnavailableLine`). What it
 * holds the page to:
 *   - the Campus line reads `campusLabel`, which is the same with or without
 *     the school email check, and never the check's own object;
 *   - anyone who may use Vibe gets the picker's prompt, and the "nothing to
 *     pick" line is the server's (GET /api/campuses), not a copy;
 *   - only a same-site link from that line is ever drawn.
 *
 * Run with:
 *   node --test src/lib/profile/static-profile-campus.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("static-profile-campus.test.ts needs Node >= 22.15 (module.registerHooks)");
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

const { buildVibeUserV1FromProfile } = await import("./build-vibe-user-v1");
const { normalizeProfileView } = await import("./normalize-profile-view");
const { CAMPUS_NEEDS_ACCESS_LINE, CAMPUS_NO_SCHOOL_LINE, campusUnavailableLine } = await import("./settings-campus-card");

const REPO_ROOT = new URL("../../../", import.meta.url);
const html = readFileSync(new URL("public/html/profile.html", REPO_ROOT), "utf8");
const campusesRoute = readFileSync(new URL("src/app/api/campuses/route.ts", REPO_ROOT), "utf8");

/** The text between two markers that each appear exactly once. */
function region(start: string, end: string): string {
  assert.equal(html.split(start).length - 1, 1, `${start} must appear once in profile.html`);
  assert.equal(html.split(end).length - 1, 1, `${end} must appear once in profile.html`);
  const a = html.indexOf(start);
  const b = html.indexOf(end);
  assert.ok(b > a, `${end} comes before ${start}`);
  return html.slice(a + start.length, b);
}

type Line = { text: string; link: { label: string; href: string } | null };
const page = new Function(
  `${region("// campus-line:start", "// campus-line:end")}\nreturn { _campusLineText, _campusOwnerText, _campusUnavailableFrom };`,
)() as {
  _campusLineText: (user: unknown) => string;
  _campusOwnerText: (user: unknown) => string;
  _campusUnavailableFrom: (raw: unknown) => Line | null;
};

/** What the server sends for a profile row, through the real builder. */
const vibeUser = (extra: Record<string, unknown>) =>
  buildVibeUserV1FromProfile(
    normalizeProfileView({
      id: "00000000-0000-4000-8000-0000000000c1",
      name: "Made Up",
      handle: "made_up_one",
      school: "",
      school_verified: false,
      ...extra,
    }),
  );

test("the Campus line shows the campus with or without the school email check", () => {
  const open = vibeUser({ open_access: true, school_system: "iu", campus_id: "indianapolis" });
  const checked = vibeUser({ school_verified: true, school_system: "iu", campus_id: "indianapolis" });
  assert.equal(page._campusLineText(open), "IU Indianapolis");
  assert.equal(page._campusLineText(checked), "IU Indianapolis");
  assert.equal(page._campusOwnerText(open), "IU Indianapolis");
  assert.equal(page._campusLineText(vibeUser({ school_system: "purdue", campus_id: "fort-wayne" })), "Purdue Fort Wayne");
});

test("the Campus line never reads the check's object, and never says anything about the check", () => {
  // A copy with the check's object but no campusLabel shows no campus: the
  // line doesn't come from there any more.
  const onlyCheck = { studentVerification: { status: "verified", school: "IU Indianapolis" } };
  assert.equal(page._campusLineText(onlyCheck), "");
  assert.equal(page._campusLineText(vibeUser({ school_verified: true, school_system: "iu", campus_id: null })), "");
  for (const u of [null, undefined, {}, { campusLabel: 7 }, { campusLabel: null }]) assert.equal(page._campusLineText(u), "");
  const block = region("// campus-line:start", "// campus-line:end");
  assert.ok(!block.includes("studentVerification"), "the Campus line helpers don't touch the check");
});

test("an owner with no campus is asked to pick one, check or no check", () => {
  for (const extra of [
    { school_verified: false, open_access: true, school_system: "iu", campus_id: null },
    { school_verified: true, school_system: "iu", campus_id: null },
  ]) {
    assert.equal(page._campusOwnerText(vibeUser(extra)), "Pick your campus", JSON.stringify(extra));
  }
  assert.equal(page._campusOwnerText({}), "Pick your campus");
});

test("the picker's 'nothing to pick' line is the server's, word for word, with only same-site links", () => {
  // What GET /api/campuses sends, as JSON, read back by the page.
  const wire = (line: unknown) => page._campusUnavailableFrom(JSON.parse(JSON.stringify(line)));
  assert.deepEqual(wire(campusUnavailableLine(true, null)), { text: CAMPUS_NO_SCHOOL_LINE.text, link: null });
  assert.deepEqual(wire(campusUnavailableLine(false, "iu")), {
    text: CAMPUS_NEEDS_ACCESS_LINE.text,
    link: { label: CAMPUS_NEEDS_ACCESS_LINE.link!.label, href: CAMPUS_NEEDS_ACCESS_LINE.link!.href },
  });
  assert.equal(wire(campusUnavailableLine(true, "iu")), null, "Vibe access and a university: a picker, no line");
  for (const href of ["//elsewhere.example/x", "https://elsewhere.example/x", "javascript:alert(1)", "settings", ""]) {
    assert.deepEqual(page._campusUnavailableFrom({ text: "A line.", link: { label: "Go", href } }), { text: "A line.", link: null }, href);
  }
  for (const raw of [null, undefined, "text", { text: "" }, { text: "   " }, { text: 5 }]) {
    assert.equal(page._campusUnavailableFrom(raw), null, JSON.stringify(raw));
  }
});

test("the page keeps no copy of the picker's lines, and its campus code never reads the check", () => {
  assert.ok(!html.includes(CAMPUS_NEEDS_ACCESS_LINE.text), "the no-access line comes from GET /api/campuses");
  assert.ok(!html.includes(CAMPUS_NO_SCHOOL_LINE.text), "the no-university line comes from GET /api/campuses");
  const picker = html.slice(html.indexOf("// ── Campus picker"), html.indexOf("// ── The marks beside a name"));
  assert.ok(picker.length > 1000, "the campus picker section");
  assert.ok(!picker.includes("studentVerification"), "the picker and the Campus line never read the check");
  assert.match(picker, /unavailable: _campusUnavailableFrom\(c\.unavailable\)/);
});

test("GET /api/campuses decides with Vibe access and sends the shared line", () => {
  assert.match(campusesRoute, /import \{ hasVibeAccess \} from "@\/lib\/auth\/open-access";/);
  assert.match(campusesRoute, /import \{ campusUnavailableLine \} from "@\/lib\/profile\/settings-campus-card";/);
  assert.match(campusesRoute, /const COLUMNS = "[^"]*\bopen_access\b[^"]*";/);
  assert.match(campusesRoute, /const vibeAccess = hasVibeAccess\(row\);/);
  assert.match(campusesRoute, /unavailable: campusUnavailableLine\(vibeAccess, system\),/);
  assert.ok(!/school_verified\s*===\s*true/.test(campusesRoute), "never the check alone");
});
