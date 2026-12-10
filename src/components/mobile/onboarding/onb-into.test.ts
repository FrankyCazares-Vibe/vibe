/**
 * Phone onboarding, "What are you into?" and the steps around it
 * (onb-into.ts): the step numbers, the two chip groups' rules, the body the
 * step saves, the Follow clubs order by the student's picks, and major's
 * "Undecided". Plus the copy rules both new screens must keep.
 *
 * Run with:
 *   node --test src/components/mobile/onboarding/onb-into.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// Specifiers in variables, so the type checker leaves the `.ts` paths alone.
const intoPath = "./onb-into.ts";
const copyPath = "./onb-copy.ts";
const kindsPath = "../../../lib/profile/club-kinds.ts";
const lookingPath = "../../../lib/profile/looking-for.ts";
const into = (await import(intoPath)) as typeof import("./onb-into");
const { ONB_COPY } = (await import(copyPath)) as typeof import("./onb-copy");
const { CLUB_KIND_IDS, isClubKind } = (await import(kindsPath)) as typeof import("../../../lib/profile/club-kinds");
const { LOOKING_FOR_ONBOARDING_CHOICES } = (await import(lookingPath)) as typeof import("../../../lib/profile/looking-for");

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

test("steps: into after profile, then photo, clubs, people, school email last; the header counts seven", () => {
  assert.deepEqual({ ...into.PHONE_STEPS }, {
    hello: 1,
    campus: 2,
    profile: 3,
    into: 4,
    photo: 5,
    clubs: 6,
    people: 7,
    schoolEmail: 8,
  });
  assert.equal(Object.isFrozen(into.PHONE_STEPS), true);
  assert.equal(into.PHONE_COUNTED_STEPS, 7);
  assert.equal(ONB_COPY.header.progress, "{n} of 7");
  for (let s = 1; s <= 7; s++) assert.equal(into.headerStep(s), s);
  assert.equal(into.headerStep(8), 7, "the school email step never reads 8 of 7");
});

test("here for: careers off leaves out Showing my work, and a stored one still saves", () => {
  const options = [
    { value: "meeting-people", label: "Meeting people" },
    { value: "showing-work", label: "Showing my work" },
    { value: "finding-clubs", label: "Finding clubs" },
    { value: "exploring", label: "Just exploring" },
  ];
  const shown = into.hereForChoices(options, LOOKING_FOR_ONBOARDING_CHOICES).map((o) => o.value);
  assert.deepEqual(shown, ["meeting-people", "finding-clubs", "exploring"]);
  // A stored "showing-work" alone isn't a pick on screen.
  assert.equal(into.intoReady(["showing-work"], ["faith"], shown, isClubKind), false);
  assert.equal(into.intoReady(["showing-work", "exploring"], ["faith"], shown, isClubKind), true);
  // ...and it is saved back untouched.
  assert.deepEqual(into.intoStepBody(["showing-work", "exploring"], ["faith"]).looking_for, ["showing-work", "exploring"]);
});

test("Continue needs one of each, with no maximum", () => {
  const shown = ["meeting-people", "finding-clubs", "exploring"];
  assert.equal(into.intoReady([], [], shown, isClubKind), false);
  assert.equal(into.intoReady(["exploring"], [], shown, isClubKind), false);
  assert.equal(into.intoReady([], ["faith"], shown, isClubKind), false);
  assert.equal(into.intoReady(["exploring"], ["not-a-kind"], shown, isClubKind), false);
  assert.equal(into.intoReady(["exploring"], ["faith"], shown, isClubKind), true);
  assert.equal(into.intoReady(shown, [...CLUB_KIND_IDS], shown, isClubKind), true, "every chip at once is fine");
});

test("the kinds nudge: pick one, then toward three, never a limit", () => {
  assert.equal(into.kindsNudge(0), "pick");
  assert.equal(into.kindsNudge(1), "more");
  assert.equal(into.kindsNudge(2), "more");
  assert.equal(into.kindsNudge(3), "good");
  assert.equal(into.kindsNudge(12), "good");
});

test("togglePick and cleanKinds", () => {
  assert.deepEqual(into.togglePick([], "faith"), ["faith"]);
  assert.deepEqual(into.togglePick(["faith", "arts-music"], "faith"), ["arts-music"]);
  assert.deepEqual(into.cleanKinds(["faith", "junk", "faith", 4, "arts-music"], isClubKind), ["faith", "arts-music"]);
  assert.deepEqual(into.cleanKinds("faith", isClubKind), []);
  assert.deepEqual(into.cleanKinds(null, isClubKind), []);
});

test("the save body: the step route's interests step, both lists always sent", () => {
  assert.deepEqual(into.intoStepBody([], []), { step: "interests", looking_for: [], interest_kinds: [] });
  const looking = ["exploring"];
  const body = into.intoStepBody(looking, ["faith"]);
  assert.notEqual(body.looking_for, looking, "a copy, not the state array");
});

test("refusals about the picks send the student back to the step", () => {
  for (const code of ["interests_required", "interest_kinds_required", "interest_kinds_invalid", "looking_for_required", "into_required", "kinds_invalid"]) {
    assert.equal(into.isIntoRefusal(code), true, code);
  }
  for (const code of ["name_required", "campus_required", "rate_limited", "", null, undefined]) {
    assert.equal(into.isIntoRefusal(code), false, String(code));
  }
});

// ── Follow clubs ──────────────────────────────────────────────────────────

type Row = { id: string; band: number };
const bandOf = (r: Row) => r.band;

test("clubKindsById reads the list's tags: known kinds only", () => {
  const got = into.clubKindsById(
    [
      { id: "a", tags: ["sports-fitness", "old-tag"] },
      { id: "b", tags: ["old-tag"] },
      { id: "c" },
      { tags: ["faith"] },
      null,
      "x",
    ],
    isClubKind,
  );
  assert.deepEqual(got, { a: ["sports-fitness"] });
  assert.deepEqual(into.clubKindsById(null, isClubKind), {});
});

test("clubs that fit the picks come first; an invite stays on top and followed clubs stay last", () => {
  const rows: Row[] = [
    { id: "invite", band: 0 },
    { id: "open-a", band: 1 },
    { id: "open-fit", band: 1 },
    { id: "request-fit", band: 2 },
    { id: "invite-only", band: 3 },
    { id: "followed-fit", band: 4 },
  ];
  const kinds = { "open-fit": ["sports-fitness"], "request-fit": ["faith", "arts-music"], "followed-fit": ["faith"] };
  const order = into.orderClubsByKinds(rows, kinds, ["faith", "sports-fitness"], bandOf).map((r) => r.id);
  assert.deepEqual(order, ["invite", "open-fit", "request-fit", "open-a", "invite-only", "followed-fit"]);
});

test("no picks or no fits: the order is the one it came in", () => {
  const rows: Row[] = [
    { id: "a", band: 1 },
    { id: "b", band: 2 },
    { id: "c", band: 4 },
  ];
  assert.deepEqual(into.orderClubsByKinds(rows, { b: ["faith"] }, [], bandOf).map((r) => r.id), ["a", "b", "c"]);
  assert.deepEqual(into.orderClubsByKinds(rows, {}, ["faith"], bandOf).map((r) => r.id), ["a", "b", "c"]);
  assert.equal(into.clubFitsPicks(undefined, ["faith"]), false);
});

test("major: Undecided on and off, any case", () => {
  assert.equal(into.UNDECIDED_MAJOR, ONB_COPY.profile.labels.undecided);
  assert.equal(into.toggleUndecided(""), "Undecided");
  assert.equal(into.toggleUndecided("Informatics"), "Undecided");
  assert.equal(into.toggleUndecided("Undecided"), "");
  assert.equal(into.isUndecided(" undecided "), true);
  assert.equal(into.isUndecided("Informatics"), false);
});

// ── Copy and the screens ─────────────────────────────────────────────────

const BANNED = /\borgs?\b|organi[sz]ations?|\bcreate\b|\bpublish|attendees|verified org/i;

test("the new screens' words: no banned words, private picks said so, no promise about the email", () => {
  for (const words of [...Object.values(ONB_COPY.into), ...Object.values(ONB_COPY.schoolEmail), ONB_COPY.hello.note]) {
    assert.doesNotMatch(words, BANNED, words);
  }
  assert.match(ONB_COPY.into.sub, /only you can see these/);
  assert.match(ONB_COPY.hello.note, /what you're into/);
  for (const words of Object.values(ONB_COPY.schoolEmail)) {
    assert.doesNotMatch(words, /\b(?:second|minute|hour)s?\b|\bfast|\bquick|\binstant|\bright away|\bsoon\b/i, words);
  }
  // What confirming gets them, honestly: the check, and running a club.
  assert.match(ONB_COPY.schoolEmail.sub, /check on your profile/);
  assert.match(ONB_COPY.schoolEmail.sub, /run a club/);
  assert.equal(ONB_COPY.schoolEmail.send, "Send my code");
  assert.equal(ONB_COPY.schoolEmail.skip, "Haven't got it? Skip for now");
});

test("the school email step: only this tab's record, the shared routes, Junk help placed per mode, skip only after a send came back", () => {
  const src = read("./StepSchoolEmail.tsx");
  // Dec 10 (Franky) replaces the Dec 1 rule ("nothing filled in, not even the
  // address typed at sign-up"): the address comes from this tab's record,
  // which the step's own send or sign-up's send wrote, never from the account
  // or the server.
  assert.match(src, /const \[email, setEmail\] = useState\(kept\?\.email \?\? ""\);/);
  assert.doesNotMatch(src, /typed_school_emails|prefill|accountEmail/);
  // The routes /auth/school-email uses; no second sender.
  assert.match(src, /"\/api\/auth\/school-email\/request"/);
  assert.match(src, /"\/api\/auth\/school-email\/confirm-code"/);
  // Junk help (words from junk-help.ts, never copied), dark like the rest of
  // setup, one element: typing, before the code box (as on
  // /auth/school-email); asking, after it, so the code comes first.
  assert.doesNotMatch(src, /outlook|Junk Email|Check Junk/i);
  assert.match(src, /const junk = sent && \([^]*?<div className="vibe-night-island">\s*<JunkHelp email=\{sentTo\} \/>/);
  assert.equal(src.split("<JunkHelp").length, 2);
  const codeBoxAt = src.indexOf('id="onbSchoolCode"');
  const typingJunk = src.indexOf("{!asking && junk}");
  const askingJunk = src.indexOf("{asking && junk}");
  assert.ok(typingJunk > 0 && typingJunk < codeBoxAt, "typing: above the code box");
  assert.ok(askingJunk > codeBoxAt, "asking: under the code box");
  assert.ok(askingJunk < src.indexOf("copy.resend}"), "and still above sending again");
  // "Skip for now" shows once a send came back, sent or refused (walk R6):
  // never before the student tried, never a dead end after.
  const skipAt = src.indexOf("{asking ? copy.askContinue : sent && !haveCode ? copy.skip : copy.skipNoCode}");
  const lastSkipBlock = src.lastIndexOf("{skipShown && (", skipAt);
  assert.ok(lastSkipBlock > 0 && lastSkipBlock < skipAt);
  assert.match(src, /const skipShown = schoolEmailSkipShown\(sent, tried\);/);
  // Every answer from the send route counts as tried, the refusals too.
  assert.match(src, /setSending\(false\);\s+onBusy\(false\);\s+setTried\(true\);\s+if \(!r\.ok\) \{/);
  assert.equal(ONB_COPY.schoolEmail.skipNoCode, "Skip for now");
  // The hint is the student's own school's address.
  assert.match(src, /placeholder=\{p\.system === "purdue" \? copy\.placeholderPurdue : copy\.placeholder\}/);
});

test("the school email step, asking (Dec 10): sign-up sent the code, so it asks only for the code", () => {
  const src = read("./StepSchoolEmail.tsx");
  // The mode comes from the record alone: sign-up's send, not the step's own.
  assert.match(src, /const \[asking, setAsking\] = useState\(\(\) => schoolEmailAsksForCode\(kept\)\);/);
  assert.match(src, /if \(kept\?\.fromSignup\) markSchoolEmailStepOpened\(userId\);/);
  // Asking: the address shown back, no field; typing: the field, as before.
  assert.match(src, /\{asking \? \(\s*<div style=\{sentToBoxStyle\}>\s*<p style=\{sentToLabelStyle\}>\{copy\.askSentTo\}<\/p>\s*<p style=\{sentToAddressStyle\}>\{sentTo\}<\/p>\s*<\/div>\s*\) : \(\s*<form/);
  assert.match(src, /<h2 style=\{h2Style\}>\{asking \? copy\.askTitle : copy\.title\}<\/h2>/);
  // "Send a new code" keeps asking; "Use a different email" ends it.
  assert.match(src, /startSchoolEmailWait\(userId, to, false, undefined, undefined, asking\);/);
  assert.match(src, /const useDifferent = \(\) => \{\s*clearSchoolEmailWait\(userId\);\s*setAsking\(false\);/);
  // The words: Franky's "continue", the address said back, nothing about speed.
  assert.equal(ONB_COPY.schoolEmail.askTitle, "did you get your code?");
  assert.equal(ONB_COPY.schoolEmail.askContinue, "Haven't got it? Continue");
  assert.equal(ONB_COPY.schoolEmail.askSentTo, "We sent a code to");
  assert.match(ONB_COPY.schoolEmail.askSub, /^“.*”$/, "Otto speaks it, like the other subs");
  assert.equal(ONB_COPY.schoolEmail.later, "You can confirm it later in Settings.");
});

test("the flow: People leads to the email step only for an unconfirmed account", () => {
  const flow = read("../OnboardingMobile.tsx").replace(/\s+/g, " ");
  assert.match(flow, /const needs = r\.ok \? r\.data\.school_verified !== true : false; setNeedsEmail\(needs\);/);
  // A reload on step 8 (kept code wait) for a confirmed account goes to People.
  assert.match(flow, /if \(r\.ok && !needs && stepRef\.current === S\.schoolEmail\) \{ clearSchoolEmailWait\(userId\); window\.history\.back\(\);/);
  // Sign-up's record (Dec 10) counts only once step 8 opened with it.
  assert.match(flow, /step >= S\.clubs && step === maxStep && schoolEmailWaitReachedStep\(readSchoolEmailWait\(userId\)\)\) \{ step = S\.schoolEmail; maxStep = S\.schoolEmail;/);
  // A confirmed code: only outside replay is it announced, and People then finishes.
  assert.match(flow, /onConfirmed=\{\(\) => \{ \/\/ [^}]*if \(!replay\) \{ toast\(\{ message: ONB_COPY\.schoolEmail\.done, tone: "info" \}\);[^}]*setNeedsEmail\(false\); \} void finish\(\);/);
  assert.match(flow, /\} else if \(step === S\.people && needsEmail === true\) \{/);
  assert.match(flow, /onClick=\{\(\) => goForward\(S\.schoolEmail\)\}/);
  assert.match(flow, /step=\{headerStep\(step\)\} total=\{PHONE_COUNTED_STEPS\}/);
  // Continue on "What are you into?" waits for both groups.
  assert.match(flow, /disabled=\{busy \|\| !intoOk\}/);
});

test("header Skip: never offered where the server will refuse the skip (walk R5)", () => {
  const S = into.PHONE_STEPS;
  const base = { replay: false, intoRequired: true, intoSaved: false, intoSendable: false };
  // Steps 1-2: never (no campus yet), except in replay.
  assert.equal(into.headerSkipOffered({ ...base, step: S.hello }), false);
  assert.equal(into.headerSkipOffered({ ...base, step: S.campus, intoSaved: true }), false);
  assert.equal(into.headerSkipOffered({ ...base, step: S.campus, replay: true }), true);
  // A new account with no step-4 answers: not on profile, into, or later.
  for (const step of [S.profile, S.into, S.photo, S.clubs, S.people, S.schoolEmail]) {
    assert.equal(into.headerSkipOffered({ ...base, step }), false, `step ${step}`);
  }
  // The answers are saved, or on screen ready to go with the skip: offered.
  assert.equal(into.headerSkipOffered({ ...base, step: S.profile, intoSaved: true }), true);
  assert.equal(into.headerSkipOffered({ ...base, step: S.into, intoSendable: true }), true);
  assert.equal(into.headerSkipOffered({ ...base, step: S.schoolEmail, intoSaved: true }), true);
  // An older account (no step-4 rule on the server): offered from step 3.
  assert.equal(into.headerSkipOffered({ ...base, step: S.profile, intoRequired: false }), true);
});

test("header Skip: hidden while step 4 holds changed picks that aren't complete (walk N3)", () => {
  const S = into.PHONE_STEPS;
  const saved = { replay: false, intoRequired: true, intoSaved: true, intoSendable: false };
  // The walk: picks saved earlier, then every kind unpicked on step 4.
  assert.equal(into.headerSkipOffered({ ...saved, step: S.into, intoHeld: true }), false);
  assert.equal(into.headerSkipOffered({ ...saved, step: S.profile, intoHeld: true }), false, "Back to step 3 keeps it hidden");
  assert.equal(into.headerSkipOffered({ ...saved, step: S.into, intoHeld: false }), true, "picks complete again: back");
  assert.equal(into.headerSkipOffered({ ...saved, step: S.into }), true, "intoHeld left out: the old rule");
  assert.equal(into.headerSkipOffered({ ...saved, step: S.into, intoRequired: false, intoHeld: true }), false, "an older account too");
  assert.equal(into.headerSkipOffered({ ...saved, step: S.into, replay: true, intoHeld: true }), true, "replay saves nothing");

  assert.equal(into.intoHeldBack({ maxStep: S.into, intoDirty: true, intoReady: false }), true);
  assert.equal(into.intoHeldBack({ maxStep: S.photo, intoDirty: true, intoReady: false }), true);
  assert.equal(into.intoHeldBack({ maxStep: S.into, intoDirty: true, intoReady: true }), false, "complete: the Skip sends them");
  assert.equal(into.intoHeldBack({ maxStep: S.into, intoDirty: false, intoReady: false }), false, "nothing changed");
  assert.equal(into.intoHeldBack({ maxStep: S.profile, intoDirty: true, intoReady: false }), false, "step 4 not reached");
});

test("step 4 dirty: against the saved picks, so a pick put back offers Skip again", () => {
  const S = into.PHONE_STEPS;
  const differ = (lookingFor: string[], kinds: string[], savedLookingFor: string[], savedKinds: string[]) =>
    into.intoPicksDiffer({ lookingFor, kinds, savedLookingFor, savedKinds });
  // An older account with nothing saved taps a kind, then untaps it.
  assert.equal(differ([], ["sports"], [], []), true, "one kind tapped");
  const undone = differ([], [], [], []);
  assert.equal(undone, false, "untapped: matches the saved nothing");
  const held = into.intoHeldBack({ maxStep: S.into, intoDirty: undone, intoReady: false });
  assert.equal(held, false);
  assert.equal(
    into.headerSkipOffered({ step: S.into, replay: false, intoRequired: false, intoSaved: false, intoSendable: false, intoHeld: held }),
    true,
    "Skip offered again",
  );
  // Saved picks: an unpick is dirty; the re-pick (now last) is clean again.
  assert.equal(differ(["friends"], ["arts"], ["friends"], ["arts", "sports"]), true, "unpick");
  assert.equal(differ(["friends"], ["arts", "sports"], ["friends"], ["sports", "arts"]), false, "order aside");
  assert.equal(differ(["friends", "career"], ["arts"], ["friends"], ["arts"]), true, "a Here for added");
  assert.equal(differ([], ["arts"], ["friends"], ["arts"]), true, "a Here for removed");
});
