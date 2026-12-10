/**
 * Tests for the onboarding boot payload (`boot.ts`, plan §3.3–3.4, wave 2 B7).
 *
 * Uses node:test (built-in, no deps). Run with:
 *   node --test --experimental-strip-types src/lib/onboarding/boot.test.ts
 *
 * WHY THE RESOLVE HOOK: the module imports through the "@/…" path alias and
 * extensionless specifiers, which Next's bundler and tsc resolve but Node's
 * type stripping doesn't. An in-thread resolve hook maps "@/x" to "src/x.ts"
 * and retries a failed relative specifier with ".ts" (same pattern as
 * `src/lib/profile/onboarding-prefill.test.ts`). The module loads through
 * dynamic `import()` so the hook is registered first.
 */

import test from "node:test";
import assert from "node:assert/strict";
import * as nodeModule from "node:module";

import type { OnboardingBoot } from "./boot";

type NextResolve = (specifier: string, context?: unknown) => unknown;
// `module.registerHooks` exists from Node 22.15 / 23.5; the repo's
// @types/node is 20.x and doesn't declare it, hence the narrow cast.
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: {
    resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown;
  }) => void;
};
if (typeof registerHooks !== "function") {
  throw new Error("boot.test.ts needs Node >= 22.15 (module.registerHooks)");
}
const SRC_ROOT = new URL("../../", import.meta.url);
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context);
    }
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

const {
  campusOptionsForSystem,
  injectOnbBoot,
  jsonForScriptTag,
  onbBootScriptTag,
  preselectCampusId,
} = await import("./boot");

const PREFILL: OnboardingBoot["prefill"] = {
  name: "",
  handle: "",
  bio: "",
  major: "",
  department: "",
  year: null,
  interests: [],
  skills: [],
  looking_for: [],
  campusId: null,
  campusConfirmed: false,
  avatarUrl: null,
  hasRealHandle: false,
};

function boot(overrides: Partial<OnboardingBoot> = {}): OnboardingBoot {
  return {
    replay: false,
    userId: "00000000-0000-4000-8000-000000000001",
    system: "iu",
    prefill: PREFILL,
    singleCampusId: null,
    ...overrides,
  };
}

// ── campusOptionsForSystem ───────────────────────────────────────────────

test("campus options (Dec 9): IU picks Indianapolis or Bloomington; Purdue gets Indianapolis only", () => {
  assert.deepEqual(campusOptionsForSystem("iu").map((o) => o.id), ["indianapolis", "iu-bloomington"]);
  assert.deepEqual(campusOptionsForSystem("purdue").map((o) => o.id), ["indianapolis"]);
  for (const system of ["iu", "purdue"] as const) {
    const ids = campusOptionsForSystem(system).map((o) => o.id);
    for (const hidden of ["fort-wayne", "purdue-west-lafayette", "purdue-northwest", "iu-kokomo"]) {
      assert.ok(!ids.includes(hidden), `${system} must not offer ${hidden}`);
    }
  }
});

test("campus options: the shared sub-line names the OTHER university", () => {
  const iuIndy = campusOptionsForSystem("iu")[0];
  assert.equal(
    iuIndy.sharedWith,
    "IU Indianapolis · one community with Purdue Indianapolis (formerly IUPUI)",
  );

  const purdueIndy = campusOptionsForSystem("purdue")[0];
  assert.equal(
    purdueIndy.sharedWith,
    "Purdue Indianapolis · one community with IU Indianapolis (formerly IUPUI)",
  );
});

test("campus options: a single-system campus has no shared copy", () => {
  const bloomington = campusOptionsForSystem("iu").find((o) => o.id === "iu-bloomington");
  assert.ok(bloomington);
  assert.equal(bloomington.shared, false);
  assert.equal(bloomington.sharedWith, null);
  assert.equal(bloomington.shortName, "Bloomington");
  assert.equal(bloomington.name, "IU Bloomington");
});

test("campus options: every listed campus is open (Bloomington since Dec 10, 2026)", () => {
  const openIds = (system: "iu" | "purdue") =>
    campusOptionsForSystem(system).filter((o) => o.isOpen).map((o) => o.id);
  assert.deepEqual(openIds("iu"), ["indianapolis", "iu-bloomington"]);
  assert.deepEqual(openIds("purdue"), ["indianapolis"]);
});

test("campus options: no system allows nothing", () => {
  assert.deepEqual(campusOptionsForSystem(null), []);
  assert.deepEqual(campusOptionsForSystem(undefined), []);
  assert.deepEqual(campusOptionsForSystem("harvard" as never), []);
});

// ── preselectCampusId ────────────────────────────────────────────────────

test("preselect (Dec 9): a Purdue student's one campus comes already chosen", () => {
  for (const email of ["a@purdue.edu", "a@pfw.edu", "a@pnw.edu", "", null, undefined, 42]) {
    assert.equal(preselectCampusId(email, "purdue"), "indianapolis", String(email));
  }
});

test("preselect: an IU student with two choices gets nothing preselected", () => {
  assert.equal(preselectCampusId("a@iu.edu", "iu"), null);
  // Fort Wayne and Purdue Northwest are hidden, so their addresses point nowhere.
  assert.equal(preselectCampusId("a@pfw.edu", "iu"), null);
  assert.equal(preselectCampusId("a@pnw.edu", "iu"), null);
});

test("preselect: no system, or an IU address with no email → null", () => {
  assert.equal(preselectCampusId("a@pfw.edu", null), null);
  assert.equal(preselectCampusId("a@purdue.edu", "harvard" as never), null);
  assert.equal(preselectCampusId("", "iu"), null);
  assert.equal(preselectCampusId(null, "iu"), null);
  assert.equal(preselectCampusId("not-an-email", "iu"), null);
});

// ── jsonForScriptTag ─────────────────────────────────────────────────────

test("script JSON: a value can never close the script tag", () => {
  const nasty = jsonForScriptTag({ bio: "</script><script>alert(1)</script>" });
  assert.ok(!nasty.includes("</script"));
  assert.ok(!nasty.includes("<"));
  // Still valid JSON, and the original text survives the escaping.
  assert.equal(
    (JSON.parse(nasty) as { bio: string }).bio,
    "</script><script>alert(1)</script>",
  );
});

test("script JSON: line separators are escaped, undefined becomes null", () => {
  const out = jsonForScriptTag({ bio: "a b c" });
  assert.ok(!out.includes(" "));
  assert.ok(!out.includes(" "));
  assert.equal((JSON.parse(out) as { bio: string }).bio, "a b c");
  assert.equal(jsonForScriptTag(undefined), "null");
});

// ── the tag and its injection ────────────────────────────────────────────

test("boot tag: round-trips the payload the clients read", () => {
  const value = boot({ replay: true, singleCampusId: "fort-wayne", system: "purdue" });
  const tag = onbBootScriptTag(value);
  assert.ok(tag.startsWith('<script id="onbBoot" type="application/json">'));
  assert.ok(tag.endsWith("</script>"));

  const json = tag.slice(tag.indexOf(">") + 1, tag.lastIndexOf("</script>"));
  assert.deepEqual(JSON.parse(json), value);
});

test("boot tag: injected before </head>, once", () => {
  const html = "<!DOCTYPE html>\n<html>\n<head>\n<title>x</title>\n</head>\n<body>hi</body>\n</html>";
  const out = injectOnbBoot(html, boot());

  assert.equal(out.split('id="onbBoot"').length - 1, 1);
  assert.ok(out.indexOf('id="onbBoot"') < out.indexOf("</head>"));
  assert.ok(out.indexOf("<title>") < out.indexOf('id="onbBoot"'));
  // Nothing else about the page changes.
  assert.ok(out.includes("<body>hi</body>"));
});

test("boot tag: a page with no </head> still gets its data", () => {
  const out = injectOnbBoot("<div>only a fragment</div>", boot());
  assert.ok(out.startsWith('<script id="onbBoot"'));
  assert.ok(out.includes("<div>only a fragment</div>"));
});

test("boot tag: hostile prefill text can't break out of the tag", () => {
  const out = injectOnbBoot(
    "<head></head>",
    boot({ prefill: { ...PREFILL, bio: "</script><img src=x onerror=alert(1)>" } }),
  );
  // Exactly one closing tag: the one this module wrote.
  assert.equal(out.split("</script>").length - 1, 1);
  assert.ok(!out.includes("<img"));
});
