/**
 * Keeps the desktop onboarding (`public/html/onboarding.html`, plain JS with
 * no build step) equal to the TypeScript the phone runs, for the Dec 9 steps:
 *
 *  - the club kinds (ids, labels, the rules) = src/lib/profile/club-kinds.ts;
 *  - the "Here for" lists = src/lib/profile/looking-for.ts;
 *  - the step numbers, the chip rules, the save body, Follow clubs' order
 *    and "Undecided" = src/components/mobile/onboarding/onb-into.ts;
 *  - every word in ONB_COPY = src/components/mobile/onboarding/onb-copy.ts
 *    (JSON-equal, the parity onb-copy.ts's header promises);
 *  - the school email step: the Junk help where /auth/school-email has it
 *    (above the code box and above sending again), the address only from
 *    this tab's record of the code sign-up sent (Dec 10; it replaced the
 *    Dec 1 "nothing filled in" rule) or typed by the person, never from the
 *    server, and "Skip for now" once a code has gone out or any send came
 *    back (walk R6). How the step opens from that record is pinned in
 *    static-onboarding-school-email.test.ts;
 *  - the header Skip, hidden where the server would refuse it (walk R5).
 *
 * The page's ONB-PURE-MIRROR block is cut out and run here (`new Function`),
 * as onboarding-campus-drift.test.ts does. The TS files have no imports, so
 * they load as they are under type stripping.
 *
 * WHEN THIS FAILS after a change to one of those files: make the same change
 * in the mirror block of public/html/onboarding.html (same names). For
 * ONB_COPY, the whole table can be regenerated from onb-copy.ts.
 *
 * Run with:
 *   node --test src/lib/onboarding/onboarding-into-drift.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// URLs keep tsc from asking for `allowImportingTsExtensions`.
const kindsTs = (await import(new URL("../profile/club-kinds.ts", import.meta.url).href)) as typeof import("../profile/club-kinds");
const lookingTs = (await import(new URL("../profile/looking-for.ts", import.meta.url).href)) as typeof import("../profile/looking-for");
const intoTs = (await import(
  new URL("../../components/mobile/onboarding/onb-into.ts", import.meta.url).href
)) as typeof import("../../components/mobile/onboarding/onb-into");
const copyTs = (await import(
  new URL("../../components/mobile/onboarding/onb-copy.ts", import.meta.url).href
)) as typeof import("../../components/mobile/onboarding/onb-copy");
const junkTs = (await import(new URL("../auth/junk-help.ts", import.meta.url).href)) as typeof import("../auth/junk-help");
const schoolWaitTs = (await import(
  new URL("../../components/mobile/onboarding/school-email-wait.ts", import.meta.url).href
)) as typeof import("../../components/mobile/onboarding/school-email-wait");

const PAGE = readFileSync(new URL("../../../public/html/onboarding.html", import.meta.url), "utf8");
const ROUTE = readFileSync(new URL("../../app/onboarding/classic/route.ts", import.meta.url), "utf8");
const PHONE = readFileSync(new URL("../../components/mobile/OnboardingMobile.tsx", import.meta.url), "utf8");
const START = "/* ONB-PURE-MIRROR:START */";
const END = "/* ONB-PURE-MIRROR:END */";
const BLOCK = PAGE.slice(PAGE.indexOf(START) + START.length, PAGE.indexOf(END));

type Row = { id: string; band: number };
type Page = {
  CLUB_KIND_IDS: string[];
  CLUB_KIND_LABELS: Record<string, string>;
  CLUB_KINDS: { id: string; label: string }[];
  INTEREST_KINDS_MIN: number;
  INTEREST_KINDS_NUDGE: number;
  isClubKind(v: unknown): boolean;
  LOOKING_FOR_VALUES: string[];
  LOOKING_FOR_ONBOARDING_CHOICES: string[];
  LOOKING_FOR_MIN: number;
  PHONE_STEPS: Record<string, number>;
  PHONE_COUNTED_STEPS: number;
  headerStep(n: number): number;
  hereForChoices<T extends { value: string }>(o: readonly T[], offered: readonly string[]): T[];
  togglePick(list: string[], id: string): string[];
  cleanKinds(raw: unknown, isKind: (id: string) => boolean): string[];
  intoReady(l: string[], k: string[], shown: readonly string[], isKind: (id: string) => boolean): boolean;
  kindsNudge(n: number): string;
  intoStepBody(l: string[], k: string[]): unknown;
  isIntoRefusal(code: unknown): boolean;
  clubKindsById(raw: unknown, isKind: (id: string) => boolean): Record<string, string[]>;
  clubFitsPicks(k: string[] | undefined, picks: string[]): boolean;
  orderClubsByKinds(rows: Row[], byId: Record<string, string[]>, picks: string[], band: (r: Row) => number): Row[];
  UNDECIDED_MAJOR: string;
  isUndecided(m: string): boolean;
  toggleUndecided(m: string): string;
  ONB_COPY: unknown;
  ONB_LOCAL_COPY: { lookingFor: { value: string; label: string }[] };
};
const NAMES = [
  "CLUB_KIND_IDS", "CLUB_KIND_LABELS", "CLUB_KINDS", "INTEREST_KINDS_MIN", "INTEREST_KINDS_NUDGE", "isClubKind",
  "LOOKING_FOR_VALUES", "LOOKING_FOR_ONBOARDING_CHOICES", "LOOKING_FOR_MIN", "PHONE_STEPS", "PHONE_COUNTED_STEPS",
  "headerStep", "hereForChoices", "togglePick", "cleanKinds", "intoReady", "kindsNudge", "intoStepBody",
  "isIntoRefusal", "clubKindsById", "clubFitsPicks", "orderClubsByKinds", "UNDECIDED_MAJOR", "isUndecided",
  "toggleUndecided", "ONB_COPY", "ONB_LOCAL_COPY",
];
// A name the block doesn't define throws a ReferenceError here, naming it.
const page = new Function(`${BLOCK}\nreturn { ${NAMES.join(", ")} };`)() as Page;

/** Plain JSON (frozen objects and arrays compare as data). */
const plain = (v: unknown) => JSON.parse(JSON.stringify(v));
const isKindTs = (id: string) => kindsTs.isClubKind(id);

test("the club kinds: the same ids, labels, order and rules", () => {
  assert.deepEqual([...page.CLUB_KIND_IDS], [...kindsTs.CLUB_KIND_IDS]);
  assert.deepEqual(plain(page.CLUB_KIND_LABELS), plain(kindsTs.CLUB_KIND_LABELS));
  assert.deepEqual(plain(page.CLUB_KINDS), plain(kindsTs.CLUB_KINDS));
  assert.equal(page.INTEREST_KINDS_MIN, kindsTs.INTEREST_KINDS_MIN);
  assert.equal(page.INTEREST_KINDS_NUDGE, kindsTs.INTEREST_KINDS_NUDGE);
  for (const v of [...kindsTs.CLUB_KIND_IDS, " faith", "Faith", "nope", "", null, 3, undefined]) {
    assert.equal(page.isClubKind(v), kindsTs.isClubKind(v), String(v));
  }
});

test("Here for: the same tokens, the same offered chips, and the onboarding labels for every token", () => {
  assert.deepEqual([...page.LOOKING_FOR_VALUES], [...lookingTs.LOOKING_FOR_VALUES]);
  assert.deepEqual([...page.LOOKING_FOR_ONBOARDING_CHOICES], [...lookingTs.LOOKING_FOR_ONBOARDING_CHOICES]);
  assert.equal(page.LOOKING_FOR_MIN, lookingTs.LOOKING_FOR_MIN);
  // Every stored token keeps a label (an old "showing-work" stays valid), in token order.
  assert.deepEqual(page.ONB_LOCAL_COPY.lookingFor.map((o) => o.value), [...lookingTs.LOOKING_FOR_VALUES]);
  // While careers are off the page offers three chips, not "Showing my work".
  const shown = page.hereForChoices(page.ONB_LOCAL_COPY.lookingFor, page.LOOKING_FOR_ONBOARDING_CHOICES);
  assert.deepEqual(
    shown.map((o) => o.value),
    intoTs.hereForChoices(page.ONB_LOCAL_COPY.lookingFor, lookingTs.LOOKING_FOR_ONBOARDING_CHOICES).map((o) => o.value),
  );
  assert.ok(!shown.some((o) => o.value === "showing-work"));
});

test("the steps: the same numbers, the same header count, and the sections in that order", () => {
  assert.deepEqual(plain(page.PHONE_STEPS), plain(intoTs.PHONE_STEPS));
  assert.equal(page.PHONE_COUNTED_STEPS, intoTs.PHONE_COUNTED_STEPS);
  for (let n = 1; n <= 9; n++) assert.equal(page.headerStep(n), intoTs.headerStep(n), `step ${n}`);
  const sections = [...PAGE.matchAll(/<section class="onb-step[^"]*" data-step="(\d+)">/g)].map((m) => Number(m[1]));
  assert.deepEqual(sections, [1, 2, 3, 4, 5, 6, 7, 8]);
  // One dot per counted step.
  const dots = PAGE.slice(PAGE.indexOf('id="progressDots"'), PAGE.indexOf('id="progressText"'));
  assert.equal(dots.split('class="dot').length - 1, intoTs.PHONE_COUNTED_STEPS);
});

test("the chip rules, the save body and the refusals agree on the same cases", () => {
  const shown = lookingTs.LOOKING_FOR_ONBOARDING_CHOICES;
  const cases: [string[], string[]][] = [
    [[], []],
    [["meeting-people"], []],
    [[], ["faith"]],
    [["meeting-people"], ["faith"]],
    [["showing-work"], ["faith"]],
    [["exploring", "showing-work"], ["nope"]],
    [["finding-clubs"], ["sports-fitness", "faith", "gaming-tech"]],
  ];
  for (const [l, k] of cases) {
    assert.equal(page.intoReady(l, k, shown, page.isClubKind), intoTs.intoReady(l, k, shown, isKindTs), `${l}/${k}`);
    assert.deepEqual(plain(page.intoStepBody(l, k)), plain(intoTs.intoStepBody(l, k)));
  }
  for (const n of [-1, 0, 1, 2, 3, 4, 12]) assert.equal(page.kindsNudge(n), intoTs.kindsNudge(n), `nudge ${n}`);
  for (const [list, id] of [[[], "a"], [["a"], "a"], [["a", "b"], "c"]] as [string[], string][]) {
    assert.deepEqual(page.togglePick(list, id), intoTs.togglePick(list, id));
  }
  for (const raw of [null, "faith", ["faith", "faith", "nope", 3, "arts-music"], []]) {
    assert.deepEqual(page.cleanKinds(raw, page.isClubKind), intoTs.cleanKinds(raw, isKindTs));
  }
  for (const code of ["interests_required", "interest_kinds_required", "looking_for_missing", "kinds_invalid", "into_required", "name_required", "", null, undefined]) {
    assert.equal(page.isIntoRefusal(code), intoTs.isIntoRefusal(code as string | null | undefined), String(code));
  }
});

test("Follow clubs: the same order by the picks (invites first, followed last)", () => {
  const raw = [
    { id: "a", tags: ["faith"] },
    { id: "b", tags: ["sports-fitness", "old-tag"] },
    { id: "c", tags: [] },
    { id: "d", tags: ["sports-fitness"] },
    { id: "e", tags: ["faith"] },
    { id: "", tags: ["faith"] },
    "junk",
  ];
  const byIdPage = page.clubKindsById(raw, page.isClubKind);
  assert.deepEqual(byIdPage, intoTs.clubKindsById(raw, isKindTs));
  const rows: Row[] = [
    { id: "a", band: 1 },
    { id: "b", band: 2 },
    { id: "c", band: 1 },
    { id: "d", band: 4 },
    { id: "e", band: 0 },
  ];
  const band = (r: Row) => r.band;
  for (const picks of [[], ["sports-fitness"], ["faith"], ["faith", "sports-fitness"], ["just-for-fun"]]) {
    const got = page.orderClubsByKinds(rows, byIdPage, picks, band).map((r) => r.id);
    assert.deepEqual(got, intoTs.orderClubsByKinds(rows, byIdPage, picks, band).map((r) => r.id), picks.join());
    assert.equal(page.clubFitsPicks(byIdPage.b, picks), intoTs.clubFitsPicks(byIdPage.b, picks));
  }
  assert.deepEqual(page.orderClubsByKinds(rows, byIdPage, ["sports-fitness"], band).map((r) => r.id), ["e", "b", "a", "c", "d"]);
});

test("major's Undecided is the same word and toggles the same way", () => {
  assert.equal(page.UNDECIDED_MAJOR, intoTs.UNDECIDED_MAJOR);
  for (const m of ["", "Undecided", " undecided ", "Informatics"]) {
    assert.equal(page.isUndecided(m), intoTs.isUndecided(m), m);
    assert.equal(page.toggleUndecided(m), intoTs.toggleUndecided(m), m);
  }
  // Out of the fold: before "Add more about you", never inside it.
  assert.ok(PAGE.indexOf('id="pfMajor"') < PAGE.indexOf('id="pfMoreToggle"'));
  assert.ok(PAGE.indexOf('id="pfUndecided"') < PAGE.indexOf('id="pfMoreToggle"'));
  // "Here for" left the profile step for step 4.
  assert.doesNotMatch(PAGE, /pfLookingWrap|class="pf-looking/);
});

test("every word: ONB_COPY is onb-copy.ts's table, key for key", () => {
  assert.deepEqual(plain(page.ONB_COPY), plain(copyTs.ONB_COPY));
  // Every data-copy path on the page names a string in it.
  for (const m of PAGE.matchAll(/data-copy="([\w.]+)"/g)) {
    const value = m[1].split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), copyTs.ONB_COPY);
    assert.equal(typeof value, "string", m[1]);
  }
});

/**
 * Does `expr` (a page expression) come down to `pattern`? Follows the page's
 * own helpers a few hops (`const x = …;`, `function f() { … }`), so the pins
 * below hold to the RULE, not to one way of writing it.
 */
function resolvesTo(expr: string, pattern: RegExp, depth = 3): boolean {
  if (pattern.test(expr)) return true;
  if (depth === 0) return false;
  const script = PAGE.slice(PAGE.indexOf("<script>\n// ═"));
  for (const [, name] of expr.matchAll(/\b([A-Za-z_]\w*)\b/g)) {
    const fn = script.indexOf(`function ${name}(`);
    if (fn >= 0) {
      const body = script.slice(fn, script.indexOf("\n}\n", fn));
      if (resolvesTo(body, pattern, depth - 1)) return true;
    }
    const def = script.match(new RegExp(`const ${name} = ([^;]+);`));
    if (def && resolvesTo(def[1], pattern, depth - 1)) return true;
  }
  return false;
}

/** The school email step's markup, from its section to the end of the steps. */
const STEP8 = PAGE.slice(PAGE.indexOf('<section class="onb-step" data-step="8">'), PAGE.indexOf("</main>"));

test("school email step: Junk help word for word, above the code box and above sending again", () => {
  assert.ok(STEP8.length > 0);
  const parts = [
    'id="onbEmailSent"',
    '<div class="onb-junk">',
    `<p><strong>${junkTs.JUNK_HELP.first}</strong> ${junkTs.JUNK_HELP.use}</p>`,
    `href="${junkTs.OUTLOOK_JUNK_URL}"`,
    `${junkTs.JUNK_HELP.link} <span aria-hidden="true">↗</span><span class="onb-junk-note"> ${junkTs.JUNK_HELP.linkNote}</span>`,
    `<p class="onb-junk-steps">${junkTs.JUNK_HELP.steps}</p>`,
    `<p class="onb-junk-app">${junkTs.JUNK_HELP.appSteps}</p>`,
    `<p>${junkTs.JUNK_HELP.next}</p>`,
    'id="onbEmailCode"',
    'id="onbEmailVerify"',
    'id="onbEmailResend"',
  ];
  let at = 0;
  for (const part of parts) {
    const next = STEP8.indexOf(part, at);
    assert.ok(next >= at, `${part} comes next`);
    at = next + part.length;
  }
});

// Dec 10 (Franky): sign-up sends the code at once, so step 8 can open already
// waiting for that address. This replaces the Dec 1 rule ("nothing filled in
// from sign-up"): the address now comes from the tab's own record, still never
// from the server's boot or a URL, and the field still starts empty.
test("school email step: the address comes from the tab's record or the person, never the server (Dec 10)", () => {
  // The field starts empty and only ever holds what the person typed, put
  // back by "Use a different email" (which, asking, is sign-up's address).
  assert.match(STEP8, /<input type="email" id="onbEmailInput" class="pf-input" autocomplete="email" autocapitalize="off" spellcheck="false">/);
  const script = PAGE.slice(PAGE.indexOf("<script>\n// ═"));
  const writes = [...script.matchAll(/\$\('onbEmailInput'\)\.value = ([^;]+);/g)].map((m) => m[1]);
  assert.deepEqual(writes, ["typed"], "only 'Use a different email' puts back what was typed");
  assert.doesNotMatch(script, /ONB_BOOT\.(?:schoolEmail\b|email)|ONB_PREFILL\.email/);
  // The boot carries a yes/no, never the address.
  const boot = ROUTE.slice(ROUTE.indexOf("const boot:"), ROUTE.indexOf("};", ROUTE.indexOf("const boot:")));
  assert.match(boot, /schoolEmailConfirmed: row\?\.school_verified === true/);
  assert.doesNotMatch(boot.replace(/preselectCampusId\(row\?\.school_email, system\)/, ""), /school_email/);
});

test("school email step: the existing routes, and Skip for now once a code went out or any send came back", () => {
  const script = PAGE.slice(PAGE.indexOf("// ── Step 8: the school email"), PAGE.indexOf("// ── Finish and Skip"));
  assert.match(script, /'\/api\/auth\/school-email\/request'/);
  assert.match(script, /'\/api\/auth\/school-email\/confirm-code'/);
  assert.match(script, /const sent = e\.sentTo !== null;/);
  assert.match(STEP8, /<div class="cta-row" id="onbEmailSkipRow"[^>]*hidden>/);
  // Walk R6 (Dec 10): the phone's schoolEmailSkipShown(sent, tried). The row
  // shows after a send, AND after a send that came back refused or failed
  // (taken, not allowed, send_failed), so the step is never a dead end.
  const hide = script.match(/\$\('onbEmailSkipRow'\)\.hidden = !([^;]+);/);
  assert.ok(hide, "renderEmail hides the skip row by a rule");
  assert.ok(
    resolvesTo(hide[1], /schoolEmailSkipShown\([^)]*tried\)|\bsent\b[^;]*\btried\b/),
    "a code went out, or a send came back",
  );
  const shown = new Function(`${BLOCK}\nreturn typeof schoolEmailSkipShown === "function" ? schoolEmailSkipShown : null;`)() as
    | ((sent: boolean, tried: boolean) => boolean)
    | null;
  if (shown) {
    for (const sent of [false, true]) {
      for (const tried of [false, true]) assert.equal(shown(sent, tried), schoolWaitTs.schoolEmailSkipShown(sent, tried));
    }
  }
  // No "Haven't got it?" when no code went out.
  assert.ok(resolvesTo(script, /copy\.skipNoCode/));
  // The header's Skip is off on this step: its own "Skip for now" is the way out.
  const header = PAGE.match(/\$\('onbSkip'\)\.hidden = ([^;]+);/);
  assert.ok(header, "the page sets the header Skip");
  assert.match(header[1], /n === PHONE_STEPS\.schoolEmail/);
});

test("header Skip: not offered where the server refuses the skip (walk R5), same rule as the phone", () => {
  // The phone: OnbHeader takes headerSkipOffered(...) from the flow.
  assert.match(PHONE, /skipOffered=\{headerSkipOffered\(\{/);
  // The page hides #onbSkip while step 4's answers are still owed: by the
  // same function mirrored, or by its saved flag.
  const header = PAGE.match(/\$\('onbSkip'\)\.hidden = ([^;]+);/);
  assert.ok(header, "the page sets the header Skip");
  assert.ok(resolvesTo(header[1], /headerSkipOffered\(|intoSaved/), "the header Skip follows step 4's answers");
  // When the mirror block carries the function, it must answer as the phone's.
  const mirrored = new Function(`${BLOCK}\nreturn typeof headerSkipOffered === "function" ? headerSkipOffered : null;`)() as
    | typeof intoTs.headerSkipOffered
    | null;
  if (!mirrored) return;
  // N3: the page passes intoHeld, from the same intoHeldBack.
  assert.match(PAGE, /intoHeld: intoHeldBack\(\{ maxStep: onb\.maxStep, intoDirty: onb\.intoDirty, intoReady: intoIsReady\(\) \}\)/);
  assert.match(PHONE, /intoHeld: intoHeldBack\(\{ maxStep, intoDirty: intoEdited, intoReady: intoOk \}\)/);
  const held = new Function(`${BLOCK}\nreturn intoHeldBack;`)() as typeof intoTs.intoHeldBack;
  // Both platforms work intoDirty out per tap against the saved picks, not a
  // sticky "ever tapped" flag: a pick put back offers the Skip again.
  assert.match(PAGE, /function onIntoChanged\(\) \{[\s\S]{0,200}?onb\.intoDirty = intoPicksDiffer\(/);
  assert.match(PHONE, /intoDirty\.current = differs;/);
  assert.doesNotMatch(PHONE, /intoDirty\.current = true;/);
  const differ = new Function(`${BLOCK}\nreturn intoPicksDiffer;`)() as typeof intoTs.intoPicksDiffer;
  const lists = [[], ["a"], ["b"], ["a", "b"], ["b", "a"]];
  for (const lookingFor of lists) {
    for (const savedLookingFor of lists) {
      for (const kinds of [[], ["x"], ["x", "y"]]) {
        const q = { lookingFor, kinds, savedLookingFor, savedKinds: ["y", "x"] };
        assert.equal(differ(q), intoTs.intoPicksDiffer(q), JSON.stringify(q));
      }
    }
  }
  for (const maxStep of [3, 4, 5]) {
    for (const intoDirty of [false, true]) {
      for (const intoReady of [false, true]) {
        const q = { maxStep, intoDirty, intoReady };
        assert.equal(held(q), intoTs.intoHeldBack(q), JSON.stringify(q));
      }
    }
  }
  for (let step = 1; step <= 8; step++) {
    for (const replay of [false, true]) {
      for (const intoRequired of [false, true]) {
        for (const intoSaved of [false, true]) {
          for (const intoSendable of [false, true]) {
            for (const intoHeld of [undefined, false, true]) {
              const q = { step, replay, intoRequired, intoSaved, intoSendable, intoHeld };
              assert.equal(mirrored(q), intoTs.headerSkipOffered(q), JSON.stringify(q));
            }
          }
        }
      }
    }
  }
});

test("school email step: onboarding completes FROM step 8 on both platforms, never before it", () => {
  // Desktop: finish() opens step 8 before its onboarding-complete POST, and
  // step 8's ways out (the code worked, Skip for now, the logo) run finish().
  const fin = PAGE.slice(PAGE.indexOf("async function finish()"), PAGE.indexOf("async function runSkip()"));
  assert.ok(fin.length > 0, "finish() found");
  const toEmail = fin.indexOf("goForward(PHONE_STEPS.schoolEmail);\n    return;\n  }\n\n  // No university");
  const complete = fin.indexOf("'/api/me/onboarding-complete'");
  assert.ok(toEmail > 0 && complete > toEmail, "step 8 opens before the complete POST");
  assert.match(fin, /const toEmail = onb\.step !== PHONE_STEPS\.schoolEmail && needsSchoolEmail\(\);/);
  assert.doesNotMatch(PAGE, /finishedNext|finishedOtto/);
  const leave = PAGE.slice(PAGE.indexOf("function leaveAfterEmail()"), PAGE.indexOf("async function emailSend()"));
  assert.match(leave, /void finish\(\);/);
  assert.doesNotMatch(leave, /succeed\(/);
  assert.match(PAGE, /\$\('onbEmailSkip'\)\.addEventListener\('click', \(\) => \{ if \(!isBusy\(\)\) leaveAfterEmail\(\); \}\);/);
  // Phone: People goes on to step 8 with no complete; step 8 calls finish().
  assert.match(PHONE, /onClick=\{\(\) => goForward\(S\.schoolEmail\)\}/);
  const step8 = PHONE.slice(PHONE.indexOf("step === S.schoolEmail) {"), PHONE.indexOf("// The step's one main action"));
  assert.match(step8, /onConfirmed=\{\(\) => \{[\s\S]*?void finish\(\);[\s\S]*?\}\}/);
  assert.match(step8, /onSkip=\{\(\) => void finish\(\)\}/);
});

test("the picks go to the person's own step route only", () => {
  const script = PAGE.slice(PAGE.indexOf("<script>\n// ═"));
  const sends = [...script.matchAll(/json: intoStepBody\(/g)].length;
  assert.equal(sends, 1);
  const post = script.slice(script.indexOf("function postInto()"), script.indexOf("function markIntoSaved()"));
  assert.match(post, /'\/api\/me\/onboarding-step'/);
});

test("the handle hint: one wording on both platforms, with the en dash every other place uses (walk R4)", () => {
  const profile = readFileSync(new URL("../../components/mobile/onboarding/StepProfile.tsx", import.meta.url), "utf8");
  const phone = profile.match(/export const PROFILE_HINTS = \{\s*handle: "([^"]+)"/);
  assert.ok(phone, "PROFILE_HINTS.handle");
  assert.equal(phone[1], "how friends find you (7–20 letters, numbers or _)");
  const page = PAGE.match(/hintHandle: "([^"]+)"/);
  assert.ok(page, "the page's hintHandle");
  assert.equal(page[1], phone[1]);
});

test("the restore rules (walk R7): the page's draft helpers answer as draft.ts does, case for case", async () => {
  const draftTs = (await import(new URL("./draft.ts", import.meta.url).href)) as typeof import("./draft");
  const mirror = new Function(
    `${BLOCK}\nreturn { draftTextOver, draftListOver, draftFieldWins, isDraftBehindServer, draftTrailsServer, draftFillsSavedBlank, PROFILE_TEXT_KEYS };`,
  )() as {
    draftTextOver(d: string | undefined, s: string, w?: boolean): string;
    draftListOver(d: string[] | undefined, s: string[], w?: boolean): string[];
    draftFieldWins(d: { step: number; maxStep?: number } | null, f: number, s?: Record<string, unknown>): boolean;
    isDraftBehindServer(d: { maxStep: number; fields?: Record<string, unknown> } | null, s: Record<string, unknown>, f?: Record<string, string>): boolean;
    draftTrailsServer(d: { step?: number; maxStep?: number } | null, s: Record<string, unknown>): boolean;
    draftFillsSavedBlank(d: Record<string, unknown> | null, f: Record<string, string>): boolean;
    PROFILE_TEXT_KEYS: readonly string[];
  };
  for (const draft of [undefined, "", "  ", "Biology"]) {
    for (const saved of ["", "Chemistry"]) {
      for (const wins of [undefined, true, false]) {
        assert.equal(mirror.draftTextOver(draft, saved, wins), draftTs.draftTextOver(draft, saved, wins), `${draft}/${saved}/${wins}`);
      }
    }
  }
  for (const draft of [undefined, [], ["a"]]) {
    for (const saved of [[], ["b"]]) {
      for (const wins of [undefined, true, false]) {
        assert.deepEqual(mirror.draftListOver(draft, saved, wins), draftTs.draftListOver(draft, saved, wins));
      }
    }
  }
  for (const draft of [null, { step: 2 }, { step: 3 }, { step: 4 }, { step: 5 }]) {
    for (const field of [3, 4]) {
      assert.equal(mirror.draftFieldWins(draft, field), draftTs.draftFieldWins(draft, field), `${JSON.stringify(draft)}@${field}`);
    }
  }
  const savedCases = [{}, { campusId: "c", campusConfirmed: true }, { campusId: "c", campusConfirmed: true, hasRealHandle: true }];
  for (const saved of savedCases) {
    for (const draft of [null, { maxStep: 1 }, { maxStep: 3 }, { maxStep: 5 }]) {
      assert.equal(
        mirror.isDraftBehindServer(draft, saved),
        draftTs.isDraftBehindServer(draft as never, saved),
        `${JSON.stringify(draft)} vs ${JSON.stringify(saved)}`,
      );
    }
  }

  // Walk N1: a trailing draft with unsaved typing is kept, and only fills blanks.
  assert.deepEqual([...mirror.PROFILE_TEXT_KEYS], [...draftTs.ONBOARDING_PROFILE_TEXT_KEYS]);
  const blank = { name: "", bio: "", major: "", department: "", year: "", interests: "", skills: "" };
  const fieldCases = [blank, { ...blank, name: "Saved Name" }, { ...blank, name: "Saved Name", major: "Chemistry" }];
  const draftFields: Record<string, string>[] = [{}, { name: "" }, { name: "  " }, { name: "Typed Name", major: "Typed Major" }, { major: "Biology" }, { year: "2" }, { handle: "typed_handle" }];
  for (const saved of savedCases) {
    for (const savedFields of [undefined, ...fieldCases]) {
      for (const fields of draftFields) {
        for (const reach of [{ step: 3, maxStep: 3 }, { step: 1, maxStep: 1 }, { step: 3, maxStep: 5 }]) {
          const draft = { ...reach, fields };
          const label = `${JSON.stringify(draft)} vs ${JSON.stringify(saved)} / ${JSON.stringify(savedFields)}`;
          assert.equal(mirror.isDraftBehindServer(draft, saved, savedFields), draftTs.isDraftBehindServer(draft, saved, savedFields), label);
          assert.equal(mirror.draftTrailsServer(draft, saved), draftTs.draftTrailsServer(draft, saved), label);
          if (savedFields) assert.equal(mirror.draftFillsSavedBlank(fields, savedFields), draftTs.draftFillsSavedBlank(fields, savedFields), label);
          for (const field of [3, 4]) {
            assert.equal(mirror.draftFieldWins(draft, field, saved), draftTs.draftFieldWins(draft, field, saved), `${label}@${field}`);
          }
        }
      }
    }
  }
  // The walk's own case, on the page: kept, opens on 3, the typing stands.
  const typed = { step: 3, maxStep: 3, fields: { name: "Typed Name", major: "Typed Major" } };
  const newAccount = { campusId: "c", campusConfirmed: true, hasRealHandle: true };
  assert.equal(mirror.isDraftBehindServer(typed, newAccount, blank), false);
  // Both restores pass the prefill's fields and the saved progress.
  assert.match(PAGE, /isDraftBehindServer\(given, saved, base\)/);
  assert.match(PAGE, /isDraftBehindServer\(record, ONB_SAVED_PROGRESS, prefillFields\(ONB_PREFILL\)\)/);
  assert.match(PAGE, /draftFieldWins\(draft, PHONE_STEPS\.profile, saved\)/);
  assert.match(PHONE, /isDraftBehindServer\(draft, saved, base\)/);
  assert.match(PHONE, /draftFieldWins\(draft, S\.profile, saved\)/);
});

test("the start step (walk F1): no saved name opens Profile on both platforms, case for case", async () => {
  const draftTs = (await import(new URL("./draft.ts", import.meta.url).href)) as typeof import("./draft");
  const mirror = new Function(`${BLOCK}\nreturn { onboardingStartStep, onboardingResumeStep, hasSavedName, restoreOnboarding };`)() as {
    onboardingStartStep(d: { step: number; maxStep: number } | null, s: Record<string, unknown>): number;
    onboardingResumeStep(d: { step: number; maxStep: number } | null, s: Record<string, unknown>): number;
    hasSavedName(p: unknown): boolean;
    restoreOnboarding(input: Record<string, unknown>): { step: number; maxStep: number; identitySaved: boolean };
  };
  for (const prefill of [null, undefined, {}, { name: "" }, { name: "  " }, { name: 7 }, { name: "Walk Tester" }]) {
    assert.equal(mirror.hasSavedName(prefill), draftTs.hasSavedName(prefill as never), JSON.stringify(prefill));
  }
  for (const campusId of [null, "indianapolis"]) {
    for (const campusConfirmed of [true, false, undefined]) {
      for (const hasRealHandle of [true, false]) {
        for (const hasSavedName of [true, false, undefined]) {
          for (const systemKnown of [true, false, undefined]) {
            const saved = { campusId, campusConfirmed, hasRealHandle, hasSavedName, systemKnown };
            for (const draft of [null, { step: 1, maxStep: 1 }, { step: 3, maxStep: 3 }, { step: 4, maxStep: 6 }, { step: 6, maxStep: 6 }]) {
              const label = `${JSON.stringify(draft)} vs ${JSON.stringify(saved)}`;
              assert.equal(mirror.onboardingStartStep(draft, saved), draftTs.onboardingStartStep(draft, saved), label);
              assert.equal(mirror.onboardingResumeStep(draft, saved), draftTs.onboardingResumeStep(draft, saved), label);
            }
          }
        }
      }
    }
  }
  // The walk's case on the page: a new account (real handle, confirmed
  // campus, name still the starter, which the prefill sends as "") in a
  // browser with no draft opens Profile, and can't reach step 4 yet.
  const prefill = { name: "", handle: "walk_tester", hasRealHandle: true, campusId: "indianapolis", campusConfirmed: true };
  const fresh = mirror.restoreOnboarding({ draft: null, system: "iu", prefill });
  assert.equal(fresh.step, 3);
  assert.equal(fresh.maxStep, 3);
  assert.equal(fresh.identitySaved, false);
  const named = mirror.restoreOnboarding({ draft: null, system: "iu", prefill: { ...prefill, name: "Walk Tester" } });
  assert.equal(named.step, 4);
  // Both restores hand the name rule to the draft helpers.
  assert.match(PAGE, /hasSavedName: hasSavedName\(p\),/);
  assert.match(PAGE, /hasSavedName: hasSavedName\(ONB_PREFILL\),/);
  assert.match(PHONE, /hasSavedName: hasSavedName\(prefill\),/);
});
