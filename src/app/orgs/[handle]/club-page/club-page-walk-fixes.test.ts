/**
 * The club page's fixes from the Dec 10, 2026 walk (batch D4): R16 (Ask Vibe
 * to verify for a club with no setup list), R17 ("Dormant" for officers
 * only), R19 (the page's sheets follow Light or Night), R21 (kind chips keep
 * their width), R22 (no events read signed out) and R25 (a linked event stays
 * centred while the page settles). R18 is in src/lib/orgs/officer-counts.test.ts.
 *
 * Run with (from the folder: `node --test` reads a path as a pattern, and
 * `[handle]` would be a character class):
 *   cd "src/app/orgs/[handle]/club-page" && node --test club-page-walk-fixes.test.ts
 *
 * WHY THE LOAD HOOK: Node strips types from .ts files but can't read JSX, so
 * a .tsx file goes through TypeScript's own transpileModule (no type check,
 * just the JSX), as in src/components/auth/signed-in-account.test.ts. Where a
 * component pulls in the whole campus page, the test reads its source instead.
 */

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

type NextResolve = (specifier: string, context?: unknown) => { url: string };
type NextLoad = (url: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: {
    resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown;
    load: (url: string, context: unknown, nextLoad: NextLoad) => unknown;
  }) => void;
};
if (typeof registerHooks !== "function") throw new Error("club-page-walk-fixes.test.ts needs Node >= 22.15");

const SRC_ROOT = new URL("../../../../", import.meta.url);

/** "x" → the first of x.ts, x.tsx that exists. */
function withExtension(base: URL): string | null {
  for (const ext of [".ts", ".tsx"]) {
    const url = new URL(`${base.href}${ext}`);
    if (existsSync(fileURLToPath(url))) return url.href;
  }
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    const parent = (context as { parentURL?: string }).parentURL;
    // next's subpaths are CommonJS files without an exports map.
    if (specifier === "next/navigation" || specifier === "next/link") return nextResolve(`${specifier}.js`, context);
    if (specifier.startsWith("@/")) {
      const url = withExtension(new URL(specifier.slice(2), SRC_ROOT));
      if (url) return { url, shortCircuit: true };
    }
    if (specifier.startsWith(".") && parent && !/\.[cm]?[jt]sx?$/.test(specifier)) {
      const url = withExtension(new URL(specifier, parent));
      if (url) return { url, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (!url.startsWith("file:") || !url.endsWith(".tsx")) return nextLoad(url, context);
    const { outputText } = ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
      fileName: fileURLToPath(url),
    });
    return { format: "module", source: outputText, shortCircuit: true };
  },
});

/** A source file under src/, comments kept (the tests match code, not words). */
const read = (path: string) => readFileSync(new URL(path, SRC_ROOT), "utf8");

const paths = { about: "./AboutDetails.tsx" };
const about = (await import(paths.about)) as typeof import("./AboutDetails");

// ── R17: "Dormant" for the club's officers only ──────────────────────────────

const quietClub = {
  id: "c1",
  handle: "quiet_club",
  name: "Quiet Club",
  description: "",
  logo_url: null,
  banner_url: null,
  join_policy: "request",
  audience: "both",
  hidden: false,
  campus_id: null,
  verified: false,
  backdrop_preset: "night",
  links: [],
  philanthropy: "",
  tags: [],
  meeting_time: "",
  meeting_day: null,
  meeting_start_min: null,
  meeting_place: null,
  last_activity_at: "2026-10-01T12:00:00Z",
  member_count: 3,
  follower_count: null,
  dormant: true,
} as unknown as Parameters<typeof about.AboutDetails>[0]["org"];

test("R17: the Status fact says Dormant to officers only; everyone else reads Community", () => {
  assert.equal(about.clubStatusLabel({ verified: false, dormant: true }, true), "Dormant");
  assert.equal(about.clubStatusLabel({ verified: false, dormant: true }, false), "Community");
  assert.equal(about.clubStatusLabel({ verified: false, dormant: false }, true), "Community");
  const seal = about.clubStatusLabel({ verified: true, dormant: true }, true);
  assert.notEqual(seal, "Dormant");
  assert.notEqual(seal, "Community");

  const visitor = renderToStaticMarkup(createElement(about.AboutDetails, { org: quietClub, showDormant: false }));
  assert.doesNotMatch(visitor, /Dormant/);
  assert.match(visitor, /Community/);
  const officer = renderToStaticMarkup(createElement(about.AboutDetails, { org: quietClub, showDormant: true }));
  assert.match(officer, /Dormant/);
});

test("R17: the page carries the flag for officers only and the sheet is told who is looking", () => {
  const page = read("app/orgs/[handle]/page.tsx");
  assert.match(page, /const dormant =\s*officerView && !orgRaw\.verified/);
  assert.match(page, /<AboutDetails org=\{org\} showDormant=\{!!officerRole\} \/>/);
});

// ── R25: a linked event stays centred while the page settles ─────────────────

const linkedPath = "../linked-event.tsx";
const linked = (await import(linkedPath)) as typeof import("../linked-event");

test("R25: only a real move on the page counts, not a sub-pixel one", () => {
  assert.equal(linked.anchorShifted(900, 900), false);
  assert.equal(linked.anchorShifted(900, 900 + linked.SHIFT_PX), false);
  assert.equal(linked.anchorShifted(900, 1164), true, "Up next landing ~264px above");
  assert.equal(linked.anchorShifted(900, 880), true, "a block above going away");
  assert.equal(linked.anchorShifted(Number.NaN, 900), false);
  assert.ok(linked.SETTLE_MS >= 2_000 && linked.SETTLE_MS <= 5_000);
});

test("R25: after the first scroll the page is watched, and the person's own scroll ends it", () => {
  const src = read("app/orgs/[handle]/linked-event.tsx");
  assert.match(src, /el\.focus\(\{ preventScroll: true \}\);\s*const stop = keepInView\(el\);/);
  assert.match(src, /new ResizeObserver\(/);
  assert.match(src, /observer\.observe\(document\.body\)/);
  assert.match(src, /\["wheel", "touchstart", "keydown", "pointerdown"\]/);
  assert.match(src, /el\.scrollIntoView\(\{ block: "center", behavior: "auto" \}\)/);
  assert.match(src, /window\.setTimeout\(stop, SETTLE_MS\)/);
});

// ── R22: signed out, no events read ──────────────────────────────────────────

const providerPath = "./ClubEventsProvider.tsx";
const provider = (await import(providerPath)) as typeof import("./ClubEventsProvider");

test("R22: the signed-out line is the 401's, with Sign in back to this page", () => {
  assert.deepEqual(provider.signedOutFailure("/orgs/sae?event=abc"), {
    message: "Sign in to see this club's events.",
    action: { label: "Sign in", href: "/auth/login?next=%2Forgs%2Fsae%3Fevent%3Dabc" },
  });
  assert.equal(provider.signedOutFailure("").action?.href, "/auth/login?next=%2F");
});

test("R22: the provider skips its reads signed out, and the page mounts no past events", () => {
  const src = read("app/orgs/[handle]/club-page/ClubEventsProvider.tsx");
  assert.match(src, /useEffect\(\(\) => \{\s*if \(!signedIn\) return;\s*let cancelled = false;/);
  assert.match(src, /async \(from: EventsSurface \| "background"\) => \{\s*if \(!signedIn\) return;/);
  assert.match(src, /loadErr: signedOutErr \?\? loadErr/);
  const page = read("app/orgs/[handle]/page.tsx");
  assert.match(page, /<ClubEventsProvider [^>]*signedIn=\{!!user\}>/);
  assert.match(page, /\{user \? <OrgPastEvents orgId=\{org\.id\} orgHandle=\{org\.handle\} officer=\{isSettingsOfficer\(viewerRole\)\} \/> : null\}/);
});

// ── R16: "Ask Vibe to verify" where a club with no setup list can find it ────

test("R16: the members' link panel asks under 'needs to be checked', where its host says so", () => {
  const panel = read("components/orgs/MembersLinkPanel.tsx");
  assert.match(
    panel,
    /needs to be checked by Vibe before it gets a members&rsquo; link\.<\/p>\s*\{askVerify \? <AskVerifyButton slug=\{handle\} \/> : null\}/,
  );
  assert.match(panel, /askVerify = false,/);
  // The setup page with no list turns it on; the setup list (which has its
  // own button under the first-event step) leaves it off: never two buttons.
  assert.match(read("app/orgs/[handle]/setup/SetupScreen.tsx"), /<MembersLinkPanel [^>]*askVerify=\{!club\.verified\} \/>/);
  const list = read("app/orgs/[handle]/setup/SetupList.tsx");
  assert.doesNotMatch(list, /askVerify/);
  assert.match(list, /<AskVerifyButton slug=\{club\.handle\} \/>/);
});

test("R16: every Ask Vibe to verify button for a club agrees after one ask", () => {
  const src = read("components/orgs/AskVerifyButton.tsx");
  assert.match(src, /export const VERIFY_ASKED_EVENT = "vibe:verify-asked";/);
  const ask = src.slice(src.indexOf("async function ask()"));
  assert.match(ask, /window\.dispatchEvent\(new CustomEvent<AskedDetail>\(VERIFY_ASKED_EVENT, \{ detail \}\)\)/);
  assert.match(src, /window\.addEventListener\(VERIFY_ASKED_EVENT, onAsked\)/);
  assert.match(src, /window\.removeEventListener\(VERIFY_ASKED_EVENT, onAsked\)/);
  assert.match(src, /if \(!d \|\| d\.slug !== slug\) return;/);
});

test("R16: the officers' 'Events need a verified club.' line has the button under it", () => {
  const src = read("app/orgs/[handle]/club-page/UpNext.tsx");
  const hint = src.slice(src.indexOf("function NoEventHint("), src.indexOf("function OfficerUpNext("));
  assert.match(hint, /if \(canPostEvents \|\| !handle\) return line;/);
  assert.match(hint, /<AskVerifyButton slug=\{handle\} \/>/);
  assert.match(src, /<NoEventHint canPostEvents=\{canPostEvents\} handle=\{orgHandle \?\? null\}/);
});

// ── R19: More about us, Share and + follow Light or Night ────────────────────

test("R19: the three sheets carry Night's island only in Night", () => {
  for (const file of ["MoreAboutUs.tsx", "ShareSheet.tsx", "PlusSheet.tsx"]) {
    const src = read(`app/orgs/[handle]/club-page/${file}`);
    assert.match(src, /import \{ useNightTheme \} from "@\/components\/mobile\/messages\/theme";/, file);
    assert.doesNotMatch(src, /className="vibe-night-island/, `${file}: no Night forced in Light`);
    assert.doesNotMatch(src, /#[0-9a-fA-F]{3,8}\b/, `${file}: no hex colour`);
  }
  const more = read("app/orgs/[handle]/club-page/MoreAboutUs.tsx");
  assert.equal(more.match(/className=\{night \? NIGHT_ISLAND : undefined\}/g)?.length, 2, "sheet and dialog");
  const share = read("app/orgs/[handle]/club-page/ShareSheet.tsx");
  assert.equal(share.match(/className=\{night \? NIGHT_ISLAND : undefined\}/g)?.length, 2, "sheet and dialog");
  const plus = read("app/orgs/[handle]/club-page/PlusSheet.tsx");
  assert.match(plus, /const themeClass = !followAppTheme && night \? NIGHT_ISLAND : undefined;/);
});

// ── R21: a picked kind chip keeps its width ──────────────────────────────────

test("R21: picking a kind changes no width: one weight, one border width, the check out of the flow", () => {
  const src = read("components/orgs/StartClubForm.tsx");
  const picker = src.slice(src.indexOf("export function ClubKindPicker("));
  const chip = picker.slice(picker.indexOf('className="sc-option sc-kind"'), picker.indexOf("{k.label}</span>") + 16);
  assert.match(chip, /fontWeight: 600,/);
  assert.doesNotMatch(chip, /fontWeight: on \?/);
  assert.match(chip, /border: `1px solid \$\{on \? "var\(--charcoal\)" : "var\(--hairline\)"\}`/);
  assert.doesNotMatch(chip, /padding: on|1\.5px solid/);
  assert.match(chip, /<span aria-hidden="true" style=\{kindCheckStyle\}>/);
  // The StepInto rule: the same padding both sides, so an unpicked label is
  // centred; the picked label slides over by a transform (no layout change).
  assert.match(chip, /padding: `0 \$\{KIND_CHIP_PAD_X\}px`,/);
  assert.match(chip, /<span style=\{kindLabelStyle\(on\)\}>\{k\.label\}<\/span>/);
  const room = Number(/const KIND_TICK_ROOM = (\d+);/.exec(src)?.[1]);
  assert.match(src, /const KIND_CHIP_PAD_X = 14 \+ KIND_TICK_ROOM \/ 2;/);
  const pad = 14 + room / 2;
  assert.match(src, /transform: on \? `translateX\(\$\{KIND_TICK_ROOM \/ 2\}px\)` : "none"/);
  const check = src.slice(src.indexOf("const kindCheckStyle"), src.indexOf("function kindLabelStyle("));
  assert.match(check, /position: "absolute"/);
  const left = Number(/left: (\d+),/.exec(check)?.[1]);
  const size = Number(/fontSize: (\d+),/.exec(check)?.[1]);
  // The ✓ (about 0.8em wide) ends clear of the picked label, which starts at
  // the padding plus the slide.
  assert.ok(left + size * 0.8 <= pad + room / 2 - 3, `check ${left}+${size} clears ${pad + room / 2}px`);
  // The picker's own doc block sits right above it, not above a constant.
  assert.match(src, /others say so instead of taking a third\.\n \*\/\nexport function ClubKindPicker\(/);
});
