"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type Ref,
} from "react";

import { OnbHeader } from "@/components/mobile/onboarding/OnbHeader";
import { SkipSheet } from "@/components/mobile/onboarding/SkipSheet";
import { StepCampus } from "@/components/mobile/onboarding/StepCampus";
import {
  StepClubs,
  initialClubsState,
  reorderClubs,
  type ClubsState,
} from "@/components/mobile/onboarding/StepClubs";
import { StepInto } from "@/components/mobile/onboarding/StepInto";
import {
  StepPeople,
  initialPeopleState,
  type PeopleState,
} from "@/components/mobile/onboarding/StepPeople";
import { StepPhoto } from "@/components/mobile/onboarding/StepPhoto";
import { StepSchoolEmail } from "@/components/mobile/onboarding/StepSchoolEmail";
import {
  LOOKING_FOR_OPTIONS,
  StepProfile,
  asOnboardingYear,
  handleAllowed,
  identityProblem,
  profileFieldForCode,
  profileStepBody,
  useHandleCheck,
  type ProfileFields,
} from "@/components/mobile/onboarding/StepProfile";
import { ONB_COPY } from "@/components/mobile/onboarding/onb-copy";
import {
  PHONE_COUNTED_STEPS,
  PHONE_STEPS,
  cleanKinds,
  headerSkipOffered,
  headerStep,
  hereForChoices,
  intoHeldBack,
  intoPicksDiffer,
  intoReady,
  intoStepBody,
  isIntoRefusal,
} from "@/components/mobile/onboarding/onb-into";
import {
  clearSchoolEmailWait,
  readSchoolEmailWait,
  schoolEmailWaitReachedStep,
} from "@/components/mobile/onboarding/school-email-wait";
import { profileToast } from "@/components/mobile/onboarding/profile-toast";
import { leaveTo, ONB_EXIT_START, onbExit, type OnbExit, type OnbExitEvent } from "@/components/mobile/onboarding/onb-exit";
import {
  COLORS,
  stepSectionStyle,
} from "@/components/mobile/onboarding/onb-theme";
import { OttoPlanet } from "@/components/otto/planet/OttoPlanet";
import { OnboardedAskButtons, OnboardedAskWords, useOnboardedAsk } from "@/components/push/OnboardedAsk";
import { vbButton } from "@/components/ui/vibe-button";
import { isSafeRelativePath } from "@/lib/auth/login-next";
import { vibeRequest, type VibeFailure } from "@/lib/feedback/request";
import { toast } from "@/lib/feedback/toast";
import {
  allowedCampusId,
  campusRowById,
  isCampusAllowed,
  isSchoolSystem,
  type SchoolSystem,
} from "@/lib/iu/campuses";
import { majorsForCampus } from "@/lib/iu/majors";
import type { OnboardingBoot } from "@/lib/onboarding/boot";
import {
  clearDraft,
  createDraftSaver,
  draftFieldWins,
  draftListOver,
  draftTextOver,
  flushDraftOnHide,
  hasSavedName,
  isDraftBehindServer,
  loadDraft,
  onboardingResumeStep,
  onboardingStartStep,
  typedDraftFields,
  type DraftSaver,
} from "@/lib/onboarding/draft";
import { anyClubFollowed } from "@/lib/onboarding/social-steps";
import { isClubKind } from "@/lib/profile/club-kinds";
import { LOOKING_FOR_ONBOARDING_CHOICES } from "@/lib/profile/looking-for";
import { appColour, loadWormhole } from "@/lib/onboarding/wormhole";

/**
 * Mobile-native Otto onboarding (wave plan
 * `handoffs/2026-09-16-wave-plan-follow-onboarding-edit.md` §9 B12), seven
 * steps since Dec 10, 2026, and an eighth for some accounts:
 *
 *   1 hello → 2 campus → 3 profile → 4 what you're into → 5 photo
 *   → 6 follow clubs → 7 people [→ 8 school email]
 *
 * Step 4 (Franky, Dec 9) asks what the student is here for and which kinds
 * of clubs they'd try, at least one of each; the answers are private and put
 * matching clubs first in Follow clubs and For you. Step 8 shows only when
 * the account's school email isn't confirmed (`/api/me/onboarding-state`):
 * it sends a code through the /auth/school-email routes, and once one is
 * sent the student can skip it. The header counts seven ("{n} of 7"); step
 * 8 keeps the 7. Step numbers live in `onb-into.ts` (PHONE_STEPS).
 *
 * Desktop serves the static page at `/onboarding/classic` inside an iframe
 * via `OnboardingSwitch`, and mirrors this flow step for step (B13).
 *
 * SAVES AS YOU GO. Continue on the campus and profile steps writes that step
 * through `POST /api/me/onboarding-step`; the photo saves the moment it is
 * cropped; club and person follows save on tap. Finish (and Skip) only marks
 * onboarding done, after catching up any campus or profile change that
 * didn't go through a Continue (browser Forward, for one). Everything typed
 * is also kept in a localStorage draft (`draft.ts`), so a reload, an app
 * switch or iOS reloading the tab after "Take Photo" comes back to the same
 * step with the same text. Replay (`?replay=1`) reads live data but never
 * loads, saves or clears a draft and never writes anything.
 *
 * THE CAMPUS FOLLOWS THE UNIVERSITY THE SCHOOL EMAIL PROVED (ac014a3): the
 * cards are that system's campuses, shared communities first, and nothing
 * is picked unless the email names one campus or the student already
 * confirmed one (or picked one earlier, from the draft).
 *
 * ONE BACK. The header's Back, the browser's Back and the iOS swipe are the
 * same thing: every step change is a same-URL history entry carrying
 * `onbStep`, and a `popstate` listener shows that step. While something is
 * saving, a Back is undone instead of honoured.
 *
 * THEN THE PUSH ASK (Franky, Dec 11, 2026). Once Finish or Skip has saved,
 * the next thing on screen is the request to turn on notifications
 * (OnboardedAsk.tsx; onb-exit.ts orders it): its own last screen, with no
 * step number and no Back, shown only when this device can say yes. Then
 * the app opens through Otto as before, and the campus tour, First light
 * and Otto follow there. Replay never shows it.
 *
 * The header (Back, logo, "n of 7", Skip) is pinned on every step. The shell
 * is deliberately NOT a scroll container, which is what used to scroll the
 * sticky header away, and nothing is focused on step entry.
 */

const CAMPUS_SAVE_FAILED = "Couldn't save your campus.";
const PROFILE_SAVE_FAILED = "Couldn't save your profile.";

/** Step-route refusals that belong on the campus cards, not in a toast. */
const CAMPUS_FIELD_CODES: ReadonlySet<string> = new Set([
  "campus_invalid",
  "campus_change_too_soon",
  "system_missing",
  "campus_not_ready",
]);

const LOOKING_FOR_VALUES: readonly string[] = LOOKING_FOR_OPTIONS.map((o) => o.value);
/** The "here for" tokens step 4 shows a chip for (no "Showing my work" while careers are off). */
const HERE_FOR_SHOWN: readonly string[] = hereForChoices(LOOKING_FOR_OPTIONS, LOOKING_FOR_ONBOARDING_CHOICES).map(
  (o) => o.value,
);
const INTO_SAVE_FAILED = ONB_COPY.into.saveFailed;
const S = PHONE_STEPS;

/**
 * The student's saved club kinds from the boot prefill, when the server sends
 * them (`interest_kinds`; owner-only, so only ever the student's own).
 */
function prefillKinds(prefill: Prefill): string[] {
  const p = (prefill ?? {}) as { interest_kinds?: unknown; interestKinds?: unknown };
  return cleanKinds(p.interest_kinds ?? p.interestKinds, isClubKind);
}

/**
 * Otto's saved config. Finish and Skip both send it: any non-empty
 * `otto_answers` marks onboarding done (`isOttoOnboardingComplete`).
 */
function buildOttoConfig() {
  return {
    name: "otto",
    platforms: [] as string[],
    voiceSamples: [] as string[],
    leash: "ask",
    setupAt: new Date().toISOString(),
  };
}

/** The one place this flow navigates away. */
function leave(dest: string): void {
  window.location.href = dest;
}

/*
 * HISTORY ENTRIES. Every `pushState` / `replaceState` below passes
 * `{ ...window.history.state, onbStep: n }` and "" with NO url. Next's app
 * router reloads the page on a popstate whose state lacks its own `__NA` key;
 * spreading the current state keeps that key and the router tree, so the
 * router only restores the same URL and this component shows the step.
 *
 * ONE ENTRY PER STEP. The onboarding entries are always steps 1, 2, 3, … in
 * order, so an entry's `onbStep` is also its depth: the distance between two
 * steps is their difference. `sendBack` and every undo below rely on that, so
 * nothing may leave two entries for one step. Moves that must not happen are
 * undone with `history.go` back to where the student was, never by rewriting
 * the entry they landed on.
 */

type Prefill = OnboardingMobileProps["prefill"];

/** Profile fields from the server prefill alone: the base layer of the restore. */
function prefillFields(prefill: Prefill): ProfileFields {
  return {
    name: prefill?.name ?? "",
    handle: prefill?.hasRealHandle ? prefill.handle : "",
    bio: prefill?.bio ?? "",
    major: prefill?.major ?? "",
    department: prefill?.department ?? "",
    // The select tops out at "5th+ / grad"; the server accepts 1–12.
    year: prefill?.year ? asOnboardingYear(String(Math.min(5, prefill.year))) : "",
    interests: (prefill?.interests ?? []).join(", "),
    skills: (prefill?.skills ?? []).join(", "),
    looking_for: (prefill?.looking_for ?? []).filter((v) => LOOKING_FOR_VALUES.includes(v)),
  };
}

function sameField(a: ProfileFields[keyof ProfileFields], b: ProfileFields[keyof ProfileFields]): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]);
  }
  return a === b;
}

type Boot = {
  fields: ProfileFields;
  campusId: string;
  step: number;
  maxStep: number;
  /** The draft restored a profile value the server doesn't have yet. */
  profileDirty: boolean;
  /** Step 4's club kinds: the draft's, else the saved ones. */
  kinds: string[];
  /** The draft restored step-4 picks that differ from the saved ones. */
  intoDirty: boolean;
  /** The draft is parked past step 4: saved kinds the bootstrap brings replace its kinds. */
  kindsYield: boolean;
  /** The restored "Here for" differs from the saved one. */
  lookingForDirty: boolean;
};

/**
 * The restore, computed once (§9 B12 item 4). The prefill is the base; the
 * draft overrides typed fields it actually filled in (an empty draft value
 * never blanks a saved one), but only for a step the draft hasn't left
 * forward (draftFieldWins: past it, the draft fills blanks only); the server wins for a claimed handle and a
 * confirmed campus. A draft behind the server (it never got as far as the
 * saved answers resume) is dropped and its key removed (walk R7, Dec 10),
 * unless it holds unsaved typing: then it stays and fills blanks (walk N1).
 * Replay neither loads nor saves a draft.
 */
function computeBoot(p: {
  replay: boolean;
  userId: string | undefined;
  system: SchoolSystem | null;
  prefill: Prefill;
  singleCampusId: string | null | undefined;
}): Boot {
  const { replay, userId, system, prefill, singleCampusId } = p;
  const saved = {
    campusId: prefill?.campusId,
    campusConfirmed: prefill?.campusConfirmed,
    hasRealHandle: prefill?.hasRealHandle,
    // "Member" (the starter name) is "" in the prefill: no name, so Profile (walk F1).
    hasSavedName: hasSavedName(prefill),
    systemKnown: !!system,
  };
  const base = prefillFields(prefill);
  let draft = !replay && userId ? loadDraft(userId) : null;
  // A trailing draft with unsaved typing (a value where the saved one is
  // blank) is this browser's own place, not a stale one (walk N1).
  if (draft && isDraftBehindServer(draft, saved, base)) {
    clearDraft(userId);
    draft = null;
  }
  const d = typedDraftFields(draft?.fields);

  // A draft parked past a step holds nothing unsaved there (leaving forward
  // saves), so past it the server wins and the draft only fills blanks; so
  // does a kept draft that trails the server (draftFieldWins with `saved`).
  const profileWins = draftFieldWins(draft, S.profile, saved);
  const intoWins = draftFieldWins(draft, S.into, saved);
  const fields: ProfileFields = {
    name: draftTextOver(d.name, base.name, profileWins),
    handle: prefill?.hasRealHandle ? base.handle : (d.handle ?? ""),
    bio: draftTextOver(d.bio, base.bio, profileWins),
    major: draftTextOver(d.major, base.major, profileWins),
    department: draftTextOver(d.department, base.department, profileWins),
    year: d.year && (profileWins || !base.year) ? d.year : base.year,
    interests: draftTextOver(d.interests, base.interests, profileWins),
    skills: draftTextOver(d.skills, base.skills, profileWins),
    looking_for: draftListOver(d.looking_for, base.looking_for, intoWins).filter((v) =>
      LOOKING_FOR_VALUES.includes(v),
    ),
  };

  // Nothing preselects a campus except the student's own earlier pick (from
  // the draft, while none is confirmed), a campus they already confirmed, or
  // the visible single-campus preselect from the email. The confirmed campus
  // outranks the preselect: Finish and Skip save any pick that differs from
  // it, so the email's campus must never replace it unseen.
  let campusId = "";
  const draftPick = prefill?.campusConfirmed ? null : allowedCampusId(d.campus_id, system);
  if (draftPick) campusId = draftPick;
  else if (system) {
    campusId =
      (prefill?.campusConfirmed ? allowedCampusId(prefill.campusId, system) : null) ??
      allowedCampusId(singleCampusId, system) ??
      "";
  }

  let step = replay ? 1 : onboardingResumeStep(draft, saved);
  const start = replay ? 1 : onboardingStartStep(draft, saved);
  // Pulled back past an unsaved step: nothing above it is reachable yet.
  let maxStep = step < start ? step : Math.max(step, draft?.maxStep ?? step);
  // A code already went out from the school email step in this tab (the
  // record in school-email-wait.ts): a reload while the student was in their
  // mail opens that step's code box again, not Follow clubs. The draft keeps
  // steps up to Follow clubs only, so the wait record is what says step 8
  // was reached. Only once nothing before Follow clubs was pulled back; an
  // account that turns out confirmed goes to People (the effect below).
  // Since Dec 10 sign-up leaves a record too (the code it sent): that one
  // counts only after step 8 has opened with it, so a reload on Follow clubs
  // or People stays there.
  if (!replay && step >= S.clubs && step === maxStep && schoolEmailWaitReachedStep(readSchoolEmailWait(userId))) {
    step = S.schoolEmail;
    maxStep = S.schoolEmail;
  }

  const keys = Object.keys(fields) as (keyof ProfileFields)[];
  const profileDirty = keys.some((k) => !sameField(fields[k], base[k]));

  // The kinds aren't one of the draft's typed fields (draft.ts), so they're
  // read from the raw draft here: known kind ids only.
  const savedKinds = prefillKinds(prefill);
  const draftKinds = draft?.fields.interest_kinds;
  const kinds = draftListOver(
    Array.isArray(draftKinds) ? cleanKinds(draftKinds, isClubKind) : undefined,
    savedKinds,
    intoWins,
  );
  const lookingForDirty = !sameField(fields.looking_for, base.looking_for);
  const intoDirty = !sameField(kinds, savedKinds) || lookingForDirty;
  // The prefill may lack the kinds: then a parked draft's kinds only stand in
  // until the owner's bootstrap brings the saved ones (the effect below).
  const kindsYield = !!draft && !intoWins;

  return { fields, campusId, step, maxStep, profileDirty, kinds, intoDirty, kindsYield, lookingForDirty };
}

// ── Otto ────────────────────────────────────────────────────────────────────
/**
 * Otto as Planet (Nov 10, 2026, the Otto build's Wave 1): 132px and living on
 * step 1, 64px and still on the others. The box around him is the wormhole's
 * anchor (`orbRef`): `_otto-wormhole.js` measures it and clones it whole, so
 * its copy is this same tree (box, then Planet's parts in PLANET_PARTS order)
 * and the hand-over can't be seen. The page is dark in both themes, so the box
 * is a night island: his Night drawing, and the clone keeps it under <body>.
 */
function OnbOtto({ size, orbRef }: { size: "big" | "small"; orbRef?: Ref<HTMLDivElement> }) {
  const px = size === "big" ? 132 : 64;
  return (
    <div
      ref={orbRef}
      className="onb-owh-orb vibe-night-island"
      style={{
        position: "relative",
        width: px,
        height: px,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        marginBottom: size === "big" ? 22 : 16,
      }}
    >
      <OttoPlanet size={px} live={size === "big"} />
    </div>
  );
}

// ── Component ───────────────────────────────────────────────────────────────

/**
 * What `/onboarding` hands the phone tree. Every boot field is OPTIONAL and
 * the flow still works without it, which is the shape `OnboardingSwitch`
 * already types.
 */
export type OnboardingMobileProps = { replay: boolean } & Partial<
  Omit<OnboardingBoot, "replay">
>;

export function OnboardingMobile({
  replay,
  userId,
  system: systemProp,
  prefill,
  singleCampusId,
  returnTo,
}: OnboardingMobileProps) {
  // ── University and restore ───────────────────────────────────────────────
  // The verified university; null when nothing is stamped yet. The Purdue
  // switch on the campus step can change it.
  const [system, setSystem] = useState<SchoolSystem | null>(() =>
    isSchoolSystem(systemProp) ? systemProp : null,
  );
  const [boot] = useState<Boot>(() =>
    computeBoot({
      replay,
      userId,
      system: isSchoolSystem(systemProp) ? systemProp : null,
      prefill,
      singleCampusId,
    }),
  );

  /** The @pfw.edu / @pnw.edu single-campus preselect: visible, still confirmed by the student. */
  const preselectId = isCampusAllowed(singleCampusId, system) ? (singleCampusId ?? null) : null;

  const [step, setStep] = useState(boot.step);
  const [maxStep, setMaxStep] = useState(boot.maxStep);

  // ── Step 2: campus ───────────────────────────────────────────────────────
  const [campusId, setCampusId] = useState(boot.campusId);
  const [campusError, setCampusError] = useState<string | null>(null);
  const campusGroupRef = useRef<HTMLDivElement | null>(null);
  /** The campus the server has CONFIRMED (`campus_set_at` stamped), else null. */
  const [savedCampusId, setSavedCampusId] = useState<string | null>(() =>
    prefill?.campusConfirmed
      ? allowedCampusId(prefill.campusId, isSchoolSystem(systemProp) ? systemProp : null)
      : null,
  );

  // ── Step 3: profile ──────────────────────────────────────────────────────
  const [fields, setFields] = useState<ProfileFields>(boot.fields);
  const [nameError, setNameError] = useState<string | null>(null);
  const [handleError, setHandleError] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement | null>(null);
  const handleRef = useRef<HTMLInputElement | null>(null);
  // The handle already on the row (a real one), which may be kept whatever
  // its length; a new one needs 7–20 (handleAllowed).
  const keepHandle = prefill?.hasRealHandle ? prefill.handle : null;
  const {
    status: handleStatus,
    setStatus: setHandleStatus,
    onHandleInput: checkHandle,
  } = useHandleCheck(keepHandle);
  /** A real name and a claimed handle are on the row. */
  const [identitySaved, setIdentitySaved] = useState(
    () => !!prefill?.hasRealHandle && !!prefill?.name,
  );
  /** Some profile value on screen isn't saved yet. */
  const profileDirty = useRef(boot.profileDirty);

  // ── Step 4: what you're into ─────────────────────────────────────────────
  // "Here for" is `fields.looking_for` (the profile save carries it too); the
  // club kinds are their own list. Both are private to the student.
  const [kinds, setKinds] = useState<string[]>(boot.kinds);
  const [intoError, setIntoError] = useState<string | null>(null);
  /** The server has both picks (from the prefill, or a save this visit). */
  const [intoSaved, setIntoSaved] = useState(
    () =>
      prefillKinds(prefill).length > 0 &&
      (prefill?.looking_for ?? []).some((v) => HERE_FOR_SHOWN.includes(v)),
  );
  /** A step-4 pick on screen isn't saved yet. */
  const intoDirty = useRef(boot.intoDirty);
  /** intoDirty for the render (the header Skip, walk N3); set beside every write to the ref. */
  const [intoEdited, setIntoEdited] = useState(boot.intoDirty);
  /** The student tapped a step-4 chip this visit. */
  const intoTouched = useRef(false);
  /** Step 4's picks as the server holds them; each tap compares with these (intoPicksDiffer). */
  const intoSavedPicks = useRef({ lookingFor: prefillFields(prefill).looking_for, kinds: prefillKinds(prefill) });
  const intoOk = intoReady(fields.looking_for, kinds, HERE_FOR_SHOWN, isClubKind);
  /**
   * The server needs step 4's answers before it takes a Skip (a new account,
   * finishDecision). Assumed until the owner's bootstrap says otherwise, so a
   * Skip it would refuse is never offered (walk R5).
   */
  const [intoRequired, setIntoRequired] = useState(true);

  // ── Step 5: photo ────────────────────────────────────────────────────────
  const [avatarUrl, setAvatarUrl] = useState<string | null>(prefill?.avatarUrl ?? null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  /** Replay's local crop preview, revoked when replaced and on unmount. */
  const blobUrlRef = useRef<string | null>(null);

  // ── Step 8: school email (null until the account's state is known) ──────
  /** True when the school email isn't confirmed yet, so step 8 follows People. */
  const [needsEmail, setNeedsEmail] = useState<boolean | null>(null);

  // ── Steps 6–7: cached for the session, reset on a saved-campus or university change ──
  const [clubs, setClubs] = useState<ClubsState>(initialClubsState);
  const [people, setPeople] = useState<PeopleState>(initialPeopleState);

  // ── Busy, finish, skip ───────────────────────────────────────────────────
  const [savingCampus, setSavingCampus] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingInto, setSavingInto] = useState(false);
  const [uploading, setUploading] = useState(false);
  /** The school email step has a send or a check out. */
  const [emailBusy, setEmailBusy] = useState(false);
  /** The Purdue switch panel has a request out. */
  const [switching, setSwitching] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [skipping, setSkipping] = useState(false);
  const busy =
    savingCampus || savingProfile || savingInto || uploading || emailBusy || switching || finishing || skipping;

  const [warping, setWarping] = useState(false);

  // ── Otto's wormhole (Oct 25 2026, public/html/_otto-wormhole.js) ─────────
  // Opening on step 1, Otto arrives: the page holds everything back
  // (`data-onb-arrive="hold"`), his solar system forms, then the words rise
  // in ("rise"). Finish runs it in reverse into the app's page colour. The
  // script loads at mount either way, so Finish never waits on it.
  const shellRef = useRef<HTMLDivElement | null>(null);
  const orbRef = useRef<HTMLDivElement | null>(null);
  const [arrive, setArrive] = useState<"hold" | "rise" | null>(() => (boot.step === 1 ? "hold" : null));
  const holdingRef = useRef(boot.step === 1);
  const arriveStartedRef = useRef(false);
  const leavingRef = useRef(false);
  const endHold = useCallback(() => {
    holdingRef.current = false;
    setArrive((a) => (a === "hold" ? "rise" : a));
  }, []);
  useEffect(() => {
    if (arriveStartedRef.current) return;
    arriveStartedRef.current = true;
    void loadWormhole().then((wormhole) => {
      if (!holdingRef.current) return;
      if (!wormhole) {
        endHold();
        return;
      }
      wormhole.arrive({ anchor: orbRef.current, bg: COLORS.charcoal, onReveal: endHold });
    });
  }, [endHold]);
  useEffect(() => {
    // The last resort: nothing stays held, whatever the script did.
    if (arrive === null) return;
    const t = window.setTimeout(
      () => (arrive === "hold" ? endHold() : setArrive(null)),
      arrive === "hold" ? 4000 : 1000,
    );
    return () => window.clearTimeout(t);
  }, [arrive, endHold]);

  /** Leaves for the app through Otto; the old warp when the script never came. */
  const leaveThroughOtto = (dest: string) => {
    if (leavingRef.current) return;
    leavingRef.current = true;
    const warp = () => {
      setWarping(true);
      window.setTimeout(() => leave(dest), 700);
    };
    void loadWormhole().then((wormhole) => {
      if (!wormhole) return warp();
      const shell = shellRef.current;
      try {
        wormhole.depart({
          anchor: orbRef.current,
          collapse: shell ? Array.from(shell.querySelectorAll(":scope > header, :scope > main, :scope > footer")) : [],
          color: appColour(document.documentElement.dataset.theme),
          onDone: () => leave(dest),
        });
      } catch {
        leave(dest);
      }
    });
  };

  // ── After the save: the push ask, then the app (onb-exit.ts) ────────────
  const exitRef = useRef<OnbExit>(ONB_EXIT_START);
  const [exitPhase, setExitPhase] = useState<OnbExit["phase"]>(ONB_EXIT_START.phase);
  const dispatchExit = (event: OnbExitEvent) => {
    const prev = exitRef.current;
    const next = onbExit(prev, event);
    exitRef.current = next;
    setExitPhase(next.phase);
    const dest = leaveTo(prev, next);
    if (dest !== null) leaveThroughOtto(dest);
  };
  const ask = useOnboardedAsk(exitPhase !== "steps", () => dispatchExit({ type: "askDone" }));
  const asking = ask.view !== null;
  const askTitleRef = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => {
    if (asking) askTitleRef.current?.focus({ preventScroll: true });
  }, [asking]);

  const [skipOpen, setSkipOpen] = useState(false);
  /** The sheet's variant as it opened; `forceIdentity` overrides it after a refused save. */
  const [skipBase, setSkipBase] = useState<"saved" | "identity">("identity");
  const [forceIdentity, setForceIdentity] = useState(false);
  const skipVariant = forceIdentity ? "identity" : skipBase;

  // Mirrors for the history listener, which outlives any one render.
  const busyRef = useRef(busy);
  const stepRef = useRef(boot.step);
  const maxStepRef = useRef(boot.maxStep);
  useEffect(() => {
    busyRef.current = busy;
    stepRef.current = step;
    maxStepRef.current = maxStep;
  }, [busy, step, maxStep]);

  /** Set on Finish / Skip success: nothing may write the draft back after it's cleared. */
  const doneRef = useRef(false);
  const saverRef = useRef<DraftSaver | null>(null);

  // ── Draft (never in replay, and only with a user id) ─────────────────────
  useEffect(() => {
    if (replay || !userId) return;
    const saver = createDraftSaver(userId);
    saverRef.current = saver;
    const off = flushDraftOnHide(saver);
    return () => {
      off();
      // After Finish / Skip the clear made this a no-op.
      saver.flush();
      if (saverRef.current === saver) saverRef.current = null;
    };
  }, [replay, userId]);

  useEffect(() => {
    if (doneRef.current) return;
    // The photo is never in the draft: the server holds it.
    saverRef.current?.schedule({
      step,
      maxStep,
      fields: { campus_id: campusId, ...fields, interest_kinds: kinds },
    });
  }, [step, maxStep, campusId, fields, kinds]);

  // ── Step 4's saved kinds, when the boot didn't bring them ────────────────
  // The onboarding prefill may not carry `interest_kinds`; the owner's own
  // bootstrap does (`interestKinds`, owner-only). Read once; the chips take
  // them only while the student hasn't touched a step-4 chip yet. The same
  // read says whether the server needs those answers before a Skip, and
  // whether it already has them (both drive the header's Skip, walk R5).
  useEffect(() => {
    let live = true;
    void vibeRequest<{ interestKinds?: unknown; interestsRequired?: unknown }>("/api/me/profile-bootstrap", {
      cache: "no-store",
      quiet: true,
      failure: "Couldn't load your account.",
    }).then((r) => {
      if (!live || !r.ok) return;
      if (r.data.interestsRequired === false) setIntoRequired(false);
      const saved = cleanKinds(r.data.interestKinds, isClubKind);
      if (saved.length === 0) return;
      intoSavedPicks.current = { ...intoSavedPicks.current, kinds: saved };
      // The server has both answers whatever this browser's draft says.
      if ((prefill?.looking_for ?? []).some((v) => HERE_FOR_SHOWN.includes(v))) setIntoSaved(true);
      if (intoTouched.current) return;
      if (!boot.kindsYield && (boot.kinds.length > 0 || intoDirty.current)) return;
      setKinds(saved);
      // A parked draft's kinds gave way: only "Here for" can still be unsaved.
      if (boot.kindsYield) {
        intoDirty.current = boot.lookingForDirty;
        setIntoEdited(boot.lookingForDirty);
      }
    });
    return () => {
      live = false;
    };
    // Once per mount: the boot and the prefill don't change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Whether step 8 follows People: only for an unconfirmed school email ──
  useEffect(() => {
    let live = true;
    void vibeRequest<{ school_verified?: unknown }>("/api/me/onboarding-state", {
      cache: "no-store",
      quiet: true,
      failure: "Couldn't load your account.",
    }).then((r) => {
      if (!live) return;
      // Unknown means no extra step: Settings can still confirm it later.
      const needs = r.ok ? r.data.school_verified !== true : false;
      setNeedsEmail(needs);
      // A reload that brought back step 8 for an account that is already
      // confirmed: back to People (its own entry sits right under it). A
      // failed read leaves the student where they are.
      if (r.ok && !needs && stepRef.current === S.schoolEmail) {
        clearSchoolEmailWait(userId);
        window.history.back();
      }
    });
    return () => {
      live = false;
    };
  }, [userId]);

  // ── Photo preview cleanup ────────────────────────────────────────────────
  useEffect(
    () => () => {
      const url = blobUrlRef.current;
      if (url) URL.revokeObjectURL(url);
    },
    [],
  );

  // ── Shared helpers ───────────────────────────────────────────────────────
  const resetSocial = useCallback(() => {
    setClubs(initialClubsState);
    setPeople(initialPeopleState);
  }, []);

  /** The server confirmed this campus. A new one means new clubs and people. */
  const markCampusSaved = (id: string) => {
    if (id === savedCampusId) return;
    setSavedCampusId(id);
    resetSocial();
  };

  /** Always the next step (`n` is the current step + 1), so each step keeps one entry. */
  const goForward = (n: number) => {
    window.history.pushState({ ...window.history.state, onbStep: n }, "");
    // The listener reads these before the next render's effect would.
    stepRef.current = n;
    maxStepRef.current = Math.max(maxStepRef.current, n);
    setStep(n);
    setMaxStep((m) => Math.max(m, n));
    window.scrollTo({ top: 0 });
  };

  /**
   * Back to an earlier step from Finish, through history so the stack stays
   * true: one entry per step, so the distance is the step difference. Busy is
   * cleared FIRST, or the popstate listener would undo the move.
   */
  const sendBack = (target: number) => {
    busyRef.current = false;
    const delta = target - stepRef.current;
    if (delta < 0) window.history.go(delta);
  };

  const revealCampus = () => {
    campusGroupRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  };

  /** Puts a refusal's line under the name or handle field; returns that field, or null when it isn't a field refusal. */
  const showProfileFieldError = (r: VibeFailure): "name" | "handle" | null => {
    const field = profileFieldForCode(r.code);
    if (field === "name") {
      setNameError(r.error ?? ONB_COPY.profile.errors.nameRequired);
    } else if (field === "handle") {
      setHandleError(r.error ?? ONB_COPY.profile.errors.handleInvalid);
      if (r.code === "handle_taken") {
        setHandleStatus({ kind: "taken", text: ONB_COPY.profile.handleTaken });
      }
    }
    return field;
  };

  /** The step-3 client checks; errors go under the fields. */
  const checkIdentity = (): "name" | "handle" | null => {
    const problem = identityProblem(fields, keepHandle);
    setNameError(problem?.field === "name" ? problem.message : null);
    setHandleError(problem?.field === "handle" ? problem.message : null);
    return problem?.field ?? null;
  };

  const postCampus = (id: string) =>
    vibeRequest("/api/me/onboarding-step", {
      method: "POST",
      json: { step: "campus", campus_id: id },
      quiet: true,
      failure: CAMPUS_SAVE_FAILED,
    });

  const postProfile = () =>
    vibeRequest("/api/me/onboarding-step", {
      method: "POST",
      json: { step: "profile", ...profileStepBody(fields) },
      quiet: true,
      failure: PROFILE_SAVE_FAILED,
    });

  const postInto = () =>
    vibeRequest("/api/me/onboarding-step", {
      method: "POST",
      json: intoStepBody(fields.looking_for, cleanKinds(kinds, isClubKind)),
      quiet: true,
      failure: INTO_SAVE_FAILED,
    });

  /**
   * A profile refusal that isn't about one field. Its toast keeps its id
   * (profile-toast.ts) and closes when the next profile save works or the
   * student steps forward, so it never sits over the next step. Back keeps
   * it: it says what to fix on the way back.
   */
  const [refusalToast] = useState(profileToast);
  const toastProfileFailure = (r: VibeFailure) => {
    if (r.code === "profile_invalid") {
      refusalToast.show({ message: r.error ?? r.message, tone: "error" });
    } else {
      refusalToast.show({ message: r.message, tone: "error", action: r.action });
    }
  };

  useEffect(() => {
    refusalToast.atStep(step);
  }, [step, refusalToast]);

  // ── Field handlers ───────────────────────────────────────────────────────
  const onField = <K extends keyof ProfileFields>(k: K, v: ProfileFields[K]) => {
    setFields((f) => ({ ...f, [k]: v }));
    profileDirty.current = true;
    if (k === "name") setNameError(null);
  };

  const onHandleInput = (raw: string) => {
    const v = checkHandle(raw);
    setFields((f) => ({ ...f, handle: v }));
    profileDirty.current = true;
    setHandleError(null);
  };

  /** Step 4 differs from the saved picks: worked out per tap, so a pick put back is clean again. */
  const markIntoEdit = (lookingFor: readonly string[], nextKinds: readonly string[]) => {
    const differs = intoPicksDiffer({
      lookingFor,
      kinds: nextKinds,
      savedLookingFor: intoSavedPicks.current.lookingFor,
      savedKinds: intoSavedPicks.current.kinds,
    });
    intoDirty.current = differs;
    setIntoEdited(differs);
  };

  const onLookingFor = (next: string[]) => {
    setFields((f) => ({ ...f, looking_for: next }));
    markIntoEdit(next, kinds);
    intoTouched.current = true;
    setIntoError(null);
  };

  const onKinds = (next: string[]) => {
    setKinds(next);
    markIntoEdit(fields.looking_for, next);
    intoTouched.current = true;
    setIntoError(null);
  };

  const onEmailBusy = (b: boolean) => {
    busyRef.current = b;
    setEmailBusy(b);
  };

  const onPickCampus = (id: string) => {
    setCampusId(id);
    setCampusError(null);
  };

  const onSwitchBusy = (b: boolean) => {
    busyRef.current = b;
    setSwitching(b);
  };

  /** The Purdue switch verified a new university (§9 B12 item 8). */
  const onSystemChanged = (next: { system: SchoolSystem; currentCampusId: string | null }) => {
    setSystem(next.system);
    setCampusId((c) => (isCampusAllowed(c, next.system) ? c : ""));
    // A kept shared campus isn't confirmed by the switch (it keeps the campus
    // without stamping it), so it stays saved only when the server still has
    // exactly this campus and it's allowed in the new university.
    setSavedCampusId((s) =>
      s !== null && isCampusAllowed(s, next.system) && s === next.currentCampusId ? s : null,
    );
    setCampusError(null);
    resetSocial();
  };

  const onUploading = (b: boolean) => {
    busyRef.current = b;
    setUploading(b);
  };

  const onPhotoSaved = (url: string) => {
    const prev = blobUrlRef.current;
    if (prev && prev !== url) URL.revokeObjectURL(prev);
    blobUrlRef.current = url.startsWith("blob:") ? url : null;
    setAvatarUrl(url);
    setPhotoError(null);
  };

  const openPhotoPicker = () => {
    fileInputRef.current?.click();
  };

  // ── Step 2 Continue ──────────────────────────────────────────────────────
  const continueCampus = async () => {
    if (busyRef.current) return;
    // No university on record: there's nothing to pick yet.
    if (system === null) {
      goForward(3);
      return;
    }
    if (!campusId || !isCampusAllowed(campusId, system)) {
      setCampusError(campusId ? ONB_COPY.campus.invalid : ONB_COPY.campus.required);
      revealCampus();
      return;
    }
    // Nothing to save: replay writes nothing, and an unchanged pick would only
    // spend the step route's limiter (shared with profile saves).
    if (replay || campusId === savedCampusId) {
      goForward(3);
      return;
    }
    const picked = campusId;
    busyRef.current = true;
    setSavingCampus(true);
    const r = await postCampus(picked);
    busyRef.current = false;
    setSavingCampus(false);
    if (r.ok) {
      markCampusSaved(picked);
      goForward(3);
      return;
    }
    if (CAMPUS_FIELD_CODES.has(r.code ?? "")) {
      setCampusError(r.error ?? ONB_COPY.campus.invalid);
      revealCampus();
      return;
    }
    toast({ message: r.message, tone: "error", action: r.action });
  };

  // ── Step 3 Continue ──────────────────────────────────────────────────────
  const continueProfile = async () => {
    if (busyRef.current) return;
    const bad = checkIdentity();
    if (bad) {
      // Focusing answers the tap; it isn't focus on step entry.
      (bad === "name" ? nameRef : handleRef).current?.focus();
      return;
    }
    if (replay) {
      goForward(S.into);
      return;
    }
    busyRef.current = true;
    setSavingProfile(true);
    const r = await postProfile();
    busyRef.current = false;
    setSavingProfile(false);
    if (r.ok) {
      refusalToast.close();
      setIdentitySaved(true);
      profileDirty.current = false;
      goForward(S.into);
      return;
    }
    const field = showProfileFieldError(r);
    if (field) {
      (field === "name" ? nameRef : handleRef).current?.focus();
      return;
    }
    toastProfileFailure(r);
  };

  // ── Step 4 Continue ──────────────────────────────────────────────────────
  /** On to the photo, with Follow clubs re-ordered for the picks while it isn't showing. */
  const afterInto = () => {
    setClubs((c) => reorderClubs(c, cleanKinds(kinds, isClubKind)));
    goForward(S.photo);
  };

  const continueInto = async () => {
    if (busyRef.current) return;
    if (!intoOk) {
      setIntoError(ONB_COPY.into.missing);
      return;
    }
    // Nothing to save: replay writes nothing, and unchanged picks would only
    // spend the step route's limiter.
    if (replay || (!intoDirty.current && intoSaved)) {
      afterInto();
      return;
    }
    busyRef.current = true;
    setSavingInto(true);
    const r = await postInto();
    busyRef.current = false;
    setSavingInto(false);
    if (r.ok) {
      intoDirty.current = false;
      setIntoEdited(false);
      setIntoSaved(true);
      intoSavedPicks.current = { lookingFor: fields.looking_for, kinds };
      afterInto();
      return;
    }
    if (isIntoRefusal(r.code)) {
      setIntoError(r.error ?? ONB_COPY.into.missing);
      return;
    }
    toast({ message: r.message, tone: "error", action: r.action });
  };

  // ── Finish and Skip ──────────────────────────────────────────────────────
  /**
   * Onboarding is done (SAVED): drop the draft, queue the campus tour, then
   * the push ask, then land where the server says (dispatchExit).
   */
  const succeed = (next: unknown) => {
    doneRef.current = true;
    saverRef.current?.cancel();
    clearDraft(userId);
    clearSchoolEmailWait(userId);
    try {
      window.localStorage.setItem("vibe_tour_pending", "campus");
    } catch {
      /* storage blocked: the campus page still starts the tour from its URL */
    }
    // Used verbatim: the server's path already carries the welcome flag.
    const dest = typeof next === "string" && isSafeRelativePath(next) ? next : "/campus?welcome=1";
    // A Skip's sheet goes, so nothing sits over the ask.
    setSkipOpen(false);
    dispatchExit({ type: "saved", dest });
  };

  const finish = async () => {
    if (busyRef.current) return;
    if (replay) {
      leaveThroughOtto("/campus");
      return;
    }
    busyRef.current = true;
    setFinishing(true);
    const stop = () => {
      busyRef.current = false;
      setFinishing(false);
    };

    // Catch up a campus pick that never went through Continue (browser
    // Forward, for one), so Finish can't succeed on the old campus.
    if (system !== null && campusId !== savedCampusId) {
      if (!campusId || !isCampusAllowed(campusId, system)) {
        stop();
        setCampusError(campusId ? ONB_COPY.campus.invalid : ONB_COPY.campus.required);
        sendBack(2);
        return;
      }
      const picked = campusId;
      const rc = await postCampus(picked);
      if (!rc.ok) {
        stop();
        if (CAMPUS_FIELD_CODES.has(rc.code ?? "")) {
          setCampusError(rc.error ?? ONB_COPY.campus.invalid);
          sendBack(2);
        } else {
          toast({ message: rc.message, tone: "error", action: rc.action });
        }
        return;
      }
      markCampusSaved(picked);
    }

    // The same for profile edits that were never saved.
    if (profileDirty.current || !identitySaved) {
      if (checkIdentity()) {
        stop();
        sendBack(3);
        return;
      }
      const rp = await postProfile();
      if (!rp.ok) {
        stop();
        if (showProfileFieldError(rp)) sendBack(3);
        else toastProfileFailure(rp);
        return;
      }
      refusalToast.close();
      setIdentitySaved(true);
      profileDirty.current = false;
    }

    // And step 4's picks, both required.
    if (intoDirty.current || !intoSaved) {
      if (!intoOk) {
        stop();
        setIntoError(ONB_COPY.into.missing);
        sendBack(S.into);
        return;
      }
      const ri = await postInto();
      if (!ri.ok) {
        stop();
        if (isIntoRefusal(ri.code)) {
          setIntoError(ri.error ?? ONB_COPY.into.missing);
          sendBack(S.into);
        } else {
          toast({ message: ri.message, tone: "error", action: ri.action });
        }
        return;
      }
      intoDirty.current = false;
      setIntoEdited(false);
      setIntoSaved(true);
      intoSavedPicks.current = { lookingFor: fields.looking_for, kinds };
    }

    // No university on record means no campus can ever be allowed, so that
    // student finishes the way Skip does (the campus rule is waived) instead
    // of meeting a Finish that can never work. Settings asks again later.
    const r = await vibeRequest<{ next?: unknown }>("/api/me/onboarding-complete", {
      method: "POST",
      json: {
        v: 2,
        otto_answers: buildOttoConfig(),
        ...(system === null ? { skip: true } : {}),
        // Where a new person was going before sign-up; the server checks it.
        ...(returnTo ? { return_to: returnTo } : {}),
      },
      quiet: true,
      failure: ONB_COPY.people.finishFailed,
    });
    if (r.ok) {
      succeed(r.data.next);
      return;
    }
    stop();
    if (r.code === "name_required") {
      setNameError(r.error ?? ONB_COPY.profile.errors.nameRequired);
      sendBack(3);
      return;
    }
    if (r.code === "handle_required") {
      setHandleError(r.error ?? ONB_COPY.profile.errors.handleRequired);
      sendBack(3);
      return;
    }
    if (r.code === "campus_required" || r.code === "campus_invalid") {
      if (system !== null) {
        setCampusError(r.error ?? ONB_COPY.campus.required);
        sendBack(2);
      } else {
        toast({ message: r.error ?? r.message, tone: "error" });
      }
      return;
    }
    if (isIntoRefusal(r.code)) {
      setIntoError(r.error ?? ONB_COPY.into.missing);
      sendBack(S.into);
      return;
    }
    // terms_required keeps Review Terms; a 429 shows the mapped line.
    toast({ message: r.message, tone: "error", action: r.action });
  };

  const openSkip = () => {
    if (busyRef.current) return;
    // In replay nothing is saved, so what's typed decides the variant.
    const hasIdentity = replay
      ? !!fields.name.trim() && handleAllowed(fields.handle, keepHandle)
      : identitySaved;
    setSkipBase(hasIdentity ? "saved" : "identity");
    setForceIdentity(false);
    setSkipOpen(true);
  };

  const closeSkip = useCallback(() => {
    setSkipOpen(false);
    setForceIdentity(false);
  }, []);

  /** Skip anyway / Save & skip (§9 B12 item 13). */
  const runSkip = async () => {
    if (busyRef.current) return;
    const variant = skipVariant;
    if (replay) {
      if (variant === "identity" && checkIdentity()) return;
      leave("/campus");
      return;
    }
    busyRef.current = true;
    setSkipping(true);
    const stop = () => {
      busyRef.current = false;
      setSkipping(false);
    };

    // A campus is optional on skip, so a refused save is ignored. Only a pick
    // the student could have seen is sent: never the preselect from step 1.
    if (maxStep >= 2 && isCampusAllowed(campusId, system) && campusId !== savedCampusId) {
      const picked = campusId;
      const rc = await postCampus(picked);
      if (rc.ok) markCampusSaved(picked);
    }

    if (variant === "identity" || profileDirty.current) {
      if (checkIdentity()) {
        setForceIdentity(true);
        stop();
        return;
      }
      const rp = await postProfile();
      if (!rp.ok) {
        if (showProfileFieldError(rp)) setForceIdentity(true);
        else toastProfileFailure(rp);
        stop();
        return;
      }
      refusalToast.close();
      setIdentitySaved(true);
      profileDirty.current = false;
    }

    // Step-4 picks the student made and didn't save yet go too. Whether they
    // are needed to skip is the server's call (its answer is handled below).
    if (maxStep >= S.into && (intoDirty.current || !intoSaved) && intoOk) {
      const ri = await postInto();
      if (ri.ok) {
        intoDirty.current = false;
        setIntoEdited(false);
        setIntoSaved(true);
        intoSavedPicks.current = { lookingFor: fields.looking_for, kinds };
      }
    }

    const r = await vibeRequest<{ next?: unknown }>("/api/me/onboarding-complete", {
      method: "POST",
      json: { v: 2, otto_answers: buildOttoConfig(), skip: true, ...(returnTo ? { return_to: returnTo } : {}) },
      quiet: true,
      failure: ONB_COPY.skip.failed,
    });
    if (r.ok) {
      succeed(r.data.next);
      return;
    }
    stop();
    if (r.code === "name_required") {
      setForceIdentity(true);
      setNameError(r.error ?? ONB_COPY.profile.errors.nameRequired);
      return;
    }
    if (r.code === "handle_required") {
      setForceIdentity(true);
      setHandleError(r.error ?? ONB_COPY.profile.errors.handleRequired);
      return;
    }
    if (isIntoRefusal(r.code)) {
      // The picks are needed first: close the sheet and say so on step 4.
      closeSkip();
      setIntoError(r.error ?? ONB_COPY.into.missing);
      if (stepRef.current > S.into) sendBack(S.into);
      else if (stepRef.current === S.profile) goForward(S.into);
      else if (stepRef.current < S.into) toast({ message: r.error ?? ONB_COPY.into.missing, tone: "error" });
      return;
    }
    toast({ message: r.message, tone: "error", action: r.action });
  };

  // ── History: header Back = browser Back = iOS swipe ──────────────────────
  /** A Forward undone past unsaved changes: run this step's Continue once the undo lands. */
  const continueOnLandRef = useRef<number | null>(null);

  const onPopState = (e: PopStateEvent) => {
    const raw = (e.state as { onbStep?: unknown } | null)?.onbStep;
    const at = typeof raw === "number" && Number.isInteger(raw) && raw >= 1 ? raw : null;
    const current = stepRef.current;
    const pending = continueOnLandRef.current;
    continueOnLandRef.current = null;

    // Not an onboarding entry: Back from step 1, on the way out. Nothing to
    // stamp; the page it belongs to isn't this flow's.
    if (at === null) {
      if (!busyRef.current) {
        if (skipOpen) closeSkip();
        setStep(1);
      }
      return;
    }

    // The undo of a Forward past unsaved changes (below) has landed.
    if (pending !== null && at === pending && current === pending) {
      if (!busyRef.current) {
        void (pending === S.campus ? continueCampus() : pending === S.profile ? continueProfile() : continueInto());
      }
      return;
    }

    // Any other landing back on this step (an undo below): nothing moved.
    if (at === current) return;

    // Mid-save: undo the move and stay put. A Back re-adds the steps it left,
    // synchronously, so a save that finishes right after still stacks on top.
    // A Forward goes back to where it came from.
    if (busyRef.current) {
      if (at < current) {
        for (let s = at + 1; s <= current; s++) {
          window.history.pushState({ ...window.history.state, onbStep: s }, "");
        }
      } else if (at > current) {
        window.history.go(current - at);
      }
      return;
    }

    // Past every step reached so far: an entry left above a step the restore
    // pulled back to. Go back to where the student is.
    if (at > maxStepRef.current) {
      window.history.go(current - at);
      return;
    }

    // Forward past a campus, profile or into step with changes that aren't saved:
    // go back to that step, then run its Continue, so nothing is skipped
    // unsaved. Its own push replaces the forward entries.
    if (!replay && at > current) {
      const campusUnsaved = current === 2 && system !== null && campusId !== savedCampusId;
      const profileUnsaved = current === 3 && (profileDirty.current || !identitySaved);
      const intoUnsaved = current === S.into && (intoDirty.current || !intoSaved);
      if (campusUnsaved || profileUnsaved || intoUnsaved) {
        continueOnLandRef.current = current;
        window.history.go(current - at);
        return;
      }
    }

    if (skipOpen) closeSkip();
    stepRef.current = at;
    setStep(at);
    window.scrollTo({ top: 0 });
  };

  const popRef = useRef<(e: PopStateEvent) => void>(() => {});
  useEffect(() => {
    popRef.current = onPopState;
  });

  /** Once per mount: StrictMode's second effect run must not move history twice. */
  const stackBuiltRef = useRef(false);
  useEffect(() => {
    if (!stackBuiltRef.current) {
      stackBuiltRef.current = true;
      const target = boot.step;
      const raw: unknown = window.history.state?.onbStep;
      const at = typeof raw === "number" && Number.isInteger(raw) && raw >= 1 ? raw : null;
      if (at === null) {
        // A fresh load: this entry becomes step 1, with one entry per step up
        // to the restored step.
        window.history.replaceState({ ...window.history.state, onbStep: 1 }, "");
        for (let s = 2; s <= target; s++) {
          window.history.pushState({ ...window.history.state, onbStep: s }, "");
        }
      } else if (at > target) {
        // A reload that restores an earlier step than this entry (the restore
        // pulled back): that step's own entry is below this one, so go there.
        // A Forward onto an entry above it that's past maxStep is undone.
        window.history.go(target - at);
      } else {
        // A reload on this step or below it: keep the entries under it.
        for (let s = at + 1; s <= target; s++) {
          window.history.pushState({ ...window.history.state, onbStep: s }, "");
        }
      }
    }
    const listener = (e: PopStateEvent) => popRef.current(e);
    window.addEventListener("popstate", listener);
    return () => window.removeEventListener("popstate", listener);
  }, [boot.step]);

  // ── Derived for render ───────────────────────────────────────────────────
  // Majors follow the campus: a curated list where one exists, else free text.
  const majorList = useMemo(
    () => (system && campusId ? majorsForCampus(campusId, system) : null),
    [system, campusId],
  );

  const campusForSteps = savedCampusId ?? (isCampusAllowed(campusId, system) ? campusId : null);
  const campusRow = campusRowById(campusForSteps);
  const campusShortName = campusRow?.shortName ?? null;
  const campusShared = (campusRow?.systems.length ?? 0) > 1;

  const initial = (fields.name.trim().charAt(0) || "?").toUpperCase();

  let body: ReactNode = null;
  if (step === 2) {
    body = (
      <StepCampus
        userId={userId}
        system={system}
        campusId={campusId}
        preselectId={preselectId}
        error={campusError}
        replay={replay}
        busy={busy}
        groupRef={campusGroupRef}
        onPick={onPickCampus}
        onBusy={onSwitchBusy}
        onSystemChanged={onSystemChanged}
      />
    );
  } else if (step === 3) {
    body = (
      <StepProfile
        fields={fields}
        onField={onField}
        onHandleInput={onHandleInput}
        handleStatus={handleStatus}
        errors={{ name: nameError, handle: handleError }}
        nameRef={nameRef}
        handleRef={handleRef}
        majorList={majorList}
      />
    );
  } else if (step === S.into) {
    body = (
      <StepInto
        lookingFor={fields.looking_for}
        kinds={kinds}
        error={intoError}
        onLookingFor={onLookingFor}
        onKinds={onKinds}
      />
    );
  } else if (step === S.photo) {
    body = (
      <StepPhoto
        replay={replay}
        avatarUrl={avatarUrl}
        initial={initial}
        fileInputRef={fileInputRef}
        error={photoError}
        onError={setPhotoError}
        onUploading={onUploading}
        onSaved={onPhotoSaved}
      />
    );
  } else if (step === S.clubs) {
    body = (
      <StepClubs
        replay={replay}
        campusShortName={campusShortName}
        picks={kinds}
        state={clubs}
        setState={setClubs}
      />
    );
  } else if (step === S.people) {
    body = (
      <StepPeople
        replay={replay}
        campusShortName={campusShortName}
        campusShared={campusShared}
        system={system}
        state={people}
        setState={setPeople}
      />
    );
  } else if (step === S.schoolEmail) {
    body = (
      <StepSchoolEmail
        userId={replay ? undefined : userId}
        replay={replay}
        system={system}
        busy={finishing || skipping}
        onBusy={onEmailBusy}
        onConfirmed={() => {
          // Replay checks nothing, so it says nothing is confirmed.
          if (!replay) {
            toast({ message: ONB_COPY.schoolEmail.done, tone: "info" });
            // Confirmed now: if Finish sends the student back, People
            // finishes instead of opening this step again.
            setNeedsEmail(false);
          }
          void finish();
        }}
        onSkip={() => void finish()}
      />
    );
  }

  // The step's one main action is the shared set's key at its largest size;
  // the text buttons under it are the quiet ones (Dec 2, 2026).
  const cta = vbButton({ variant: "primary", size: "lg", block: true });
  const quiet = vbButton({ variant: "quiet", block: true });
  let footer: ReactNode = null;
  if (step === S.hello) {
    footer = (
      <button type="button" className={cta} disabled={busy} onClick={() => goForward(S.campus)}>
        {ONB_COPY.hello.cta}
      </button>
    );
  } else if (step === S.campus) {
    footer = (
      <button type="button" className={cta} disabled={busy} aria-busy={savingCampus} onClick={() => void continueCampus()}>
        {savingCampus ? ONB_COPY.campus.saving : ONB_COPY.campus.continue}
      </button>
    );
  } else if (step === S.profile) {
    footer = (
      <button type="button" className={cta} disabled={busy} aria-busy={savingProfile} onClick={() => void continueProfile()}>
        {savingProfile ? ONB_COPY.profile.saving : ONB_COPY.profile.continue}
      </button>
    );
  } else if (step === S.into) {
    // Disabled until both groups have a pick; the group hints say what's missing.
    footer = (
      <button
        type="button"
        className={cta}
        disabled={busy || !intoOk}
        aria-busy={savingInto}
        aria-describedby={intoOk ? undefined : "onbIntoMissing"}
        onClick={() => void continueInto()}
      >
        {savingInto ? ONB_COPY.into.saving : ONB_COPY.into.continue}
        {intoOk ? null : (
          <span id="onbIntoMissing" className="sr-only">
            {` ${ONB_COPY.into.missing}`}
          </span>
        )}
      </button>
    );
  } else if (step === S.photo) {
    footer = uploading ? (
      <button type="button" className={cta} disabled aria-busy>
        {ONB_COPY.photo.uploading}
      </button>
    ) : avatarUrl ? (
      <>
        <button type="button" className={cta} disabled={busy} onClick={() => goForward(S.clubs)}>
          {ONB_COPY.photo.continue}
        </button>
        <button type="button" className={quiet} disabled={busy} onClick={openPhotoPicker}>
          {ONB_COPY.photo.change}
        </button>
      </>
    ) : (
      <>
        <button type="button" className={cta} disabled={busy} onClick={openPhotoPicker}>
          {ONB_COPY.photo.choose}
        </button>
        <button type="button" className={quiet} disabled={busy} onClick={() => goForward(S.clubs)}>
          {ONB_COPY.photo.skip}
        </button>
      </>
    );
  } else if (step === S.clubs) {
    footer = (
      <button type="button" className={cta} disabled={busy} onClick={() => goForward(S.people)}>
        {anyClubFollowed(clubs.rows, clubs.local) ? ONB_COPY.clubs.continue : ONB_COPY.clubs.skipForNow}
      </button>
    );
  } else if (step === S.people && needsEmail === true) {
    // The school email step is last for an account that hasn't confirmed one.
    footer = (
      <button type="button" className={cta} disabled={busy} onClick={() => goForward(S.schoolEmail)}>
        {ONB_COPY.people.continue}
      </button>
    );
  } else if (step === S.people) {
    footer = (
      <>
        {/* School email only at sign-up (Nov 30, 2026): a personal one comes
            later, if they want it. */}
        <p style={{ ...noteStyle, color: "rgba(255,255,255,.7)", margin: 0, textAlign: "center" }}>
          {ONB_COPY.people.personalEmail}
        </p>
        <button type="button" className={cta} disabled={busy} aria-busy={finishing} onClick={() => void finish()}>
          {finishing ? ONB_COPY.people.finishing : ONB_COPY.people.finish}
        </button>
      </>
    );
  }
  // Step 8 keeps its buttons under its fields (keyboard-safe on an iPhone), so no footer.

  // The push ask after the save (Dec 11): its buttons take the footer, and
  // after a yes ("You're set.") there are none.
  if (asking) footer = ask.line === null ? <OnboardedAskButtons ask={ask} /> : null;

  return (
    // Profile setup is dark in both looks: `vb-night` gives its buttons the Night ink.
    <div ref={shellRef} className="vb-night" style={shellStyle} data-onb-arrive={arrive ?? undefined}>
      <StyleTag />

      {/* Soft glow accents, clipped by their own fixed layer (not the shell) */}
      <div className="onb-owh-glow" style={glowLayerStyle} aria-hidden="true">
        <span style={bg1Style} />
        <span style={bg2Style} />
      </div>

      {/* The push ask has no step number and no Back. */}
      {asking ? null : (
        <OnbHeader
          step={headerStep(step)}
          total={PHONE_COUNTED_STEPS}
          replay={replay}
          skipOffered={headerSkipOffered({
            step,
            replay,
            intoRequired,
            intoSaved,
            intoSendable: maxStep >= S.into && intoOk,
            // Changed picks that aren't complete: a Skip would drop them (walk N3).
            intoHeld: intoHeldBack({ maxStep, intoDirty: intoEdited, intoReady: intoOk }),
          })}
          backDisabled={busy}
          skipDisabled={busy || skipOpen}
          onBack={() => window.history.back()}
          onSkip={openSkip}
        />
      )}

      {replay && <div style={replayPillStyle}>{ONB_COPY.header.replay}</div>}

      <main style={mainStyle}>
        <section key={asking ? "push-ask" : step} style={stepSectionStyle}>
          {asking ? (
            <>
              <OnbOtto size="small" orbRef={orbRef} />
              <OnboardedAskWords ask={ask} titleRef={askTitleRef} />
            </>
          ) : step === 1 ? (
            <>
              <OnbOtto size="big" orbRef={orbRef} />
              <h1 className="onb-owh-line" style={h1Style}>
                {"i'm "}<em style={emStyle}>otto</em>.
              </h1>
              <p className="onb-owh-line" style={{ ...introStyle, ["--onb-owh-delay" as string]: "90ms" }}>
                {ONB_COPY.hello.intro}
              </p>
              <p className="onb-owh-line" style={{ ...noteStyle, ["--onb-owh-delay" as string]: "260ms" }}>
                {ONB_COPY.hello.note}
              </p>
            </>
          ) : (
            <>
              <OnbOtto size="small" orbRef={orbRef} />
              {body}
            </>
          )}
        </section>
      </main>

      {/* Sticky bottom CTA */}
      {footer !== null ? <footer style={bottomBarStyle}>{footer}</footer> : null}

      <SkipSheet
        open={skipOpen}
        variant={skipVariant}
        busy={busy}
        name={fields.name}
        handle={fields.handle}
        handleStatus={handleStatus}
        nameError={nameError}
        handleError={handleError}
        onName={(v) => onField("name", v)}
        onHandleInput={onHandleInput}
        onKeepGoing={closeSkip}
        onSkipAnyway={() => void runSkip()}
        onSaveAndSkip={() => void runSkip()}
      />

      {/* Warp overlay (simplified mobile version of the desktop hyperdrive) */}
      {warping && <div style={warpOverlayStyle} />}
    </div>
  );
}

function StyleTag() {
  return (
    <style>{`
      @keyframes onb-step-in {
        from { opacity: 0; transform: translateY(10px); }
        to { opacity: 1; transform: translateY(0); }
      }
      @keyframes onb-warp {
        from { opacity: 0; }
        to { opacity: 1; }
      }
      /* Otto's wormhole: held (hidden, can't be tapped) while he arrives,
         then the words rise in on SPRING_SOFT, the bars only fade. */
      [data-onb-arrive="hold"] > header,
      [data-onb-arrive="hold"] > footer,
      [data-onb-arrive="hold"] .onb-owh-glow,
      [data-onb-arrive="hold"] .onb-owh-orb,
      [data-onb-arrive="hold"] .onb-owh-line { visibility: hidden; }
      [data-onb-arrive="rise"] .onb-owh-line {
        animation: onb-owh-rise 480ms var(--vibe-spring-soft) var(--onb-owh-delay, 0ms) backwards;
      }
      [data-onb-arrive="rise"] > header,
      [data-onb-arrive="rise"] > footer,
      [data-onb-arrive="rise"] .onb-owh-glow {
        animation: onb-owh-appear 480ms var(--vibe-spring-soft) 180ms backwards;
      }
      @keyframes onb-owh-rise {
        from { opacity: 0; transform: translateY(8px); }
      }
      @keyframes onb-owh-appear {
        from { opacity: 0; }
      }
      @media (prefers-reduced-motion: reduce) {
        [data-onb-arrive="rise"] .onb-owh-line { animation-name: onb-owh-appear; }
      }
    `}</style>
  );
}

// ── Styles ─────────────────────────────────────────────────────────────────────

// Not a scroll container (no overflow clip): that is what lets the header's
// `position: sticky` hold while the page scrolls.
const shellStyle: CSSProperties = {
  position: "relative",
  minHeight: "100dvh",
  background: COLORS.charcoal,
  color: "white",
  fontFamily:
    "'DM Sans', -apple-system, BlinkMacSystemFont, 'Helvetica Neue', sans-serif",
  display: "flex",
  flexDirection: "column",
  paddingBottom: "calc(140px + env(safe-area-inset-bottom, 0px))",
};

const glowLayerStyle: CSSProperties = {
  position: "fixed",
  inset: 0,
  overflow: "hidden",
  pointerEvents: "none",
  zIndex: 0,
};

const bg1Style: CSSProperties = {
  position: "absolute",
  top: -180,
  right: -180,
  width: 420,
  height: 420,
  borderRadius: "50%",
  background:
    "radial-gradient(circle, rgba(255,92,53,.18) 0%, transparent 70%)",
  pointerEvents: "none",
  zIndex: 0,
};
// Warm gold, not violet: purple is Otto thinking only (Nov 10, 2026).
const bg2Style: CSSProperties = {
  position: "absolute",
  bottom: -120,
  left: -120,
  width: 360,
  height: 360,
  borderRadius: "50%",
  background:
    "radial-gradient(circle, rgba(255,190,110,.16) 0%, transparent 70%)",
  pointerEvents: "none",
  zIndex: 0,
};

const replayPillStyle: CSSProperties = {
  position: "relative",
  zIndex: 4,
  alignSelf: "center",
  marginTop: 4,
  marginBottom: -4,
  fontSize: 10,
  fontWeight: 700,
  letterSpacing: "0.18em",
  color: "#F5C842",
  background: "rgba(245,200,66,.1)",
  border: "1px solid rgba(245,200,66,.3)",
  padding: "3px 10px",
  borderRadius: 999,
};

const mainStyle: CSSProperties = {
  flex: 1,
  position: "relative",
  zIndex: 1,
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  padding: "20px 18px 24px",
};

const h1Style: CSSProperties = {
  fontFamily: "'Fraunces', Georgia, serif",
  fontSize: 34,
  fontWeight: 900,
  letterSpacing: "-1px",
  lineHeight: 1.1,
  marginBottom: 14,
};
// Oct 19, 2026: upright coral at the h1's own 900, the way the landing does
// it. An italic here was a browser-faked bold italic (no 900 italic loaded).
const emStyle: CSSProperties = {
  color: COLORS.accent,
  fontStyle: "normal",
};
const introStyle: CSSProperties = {
  fontFamily: "'Fraunces', Georgia, serif",
  fontStyle: "italic",
  fontSize: 16,
  lineHeight: 1.55,
  color: "rgba(255,255,255,.78)",
  maxWidth: 460,
  marginBottom: 18,
};
const noteStyle: CSSProperties = {
  fontSize: 12,
  color: "rgba(255,255,255,.45)",
  marginTop: 16,
};

const bottomBarStyle: CSSProperties = {
  position: "fixed",
  bottom: 0,
  left: 0,
  right: 0,
  zIndex: 6,
  display: "flex",
  flexDirection: "column",
  gap: 8,
  padding:
    "12px 18px calc(12px + env(safe-area-inset-bottom, 0px))",
  background:
    "linear-gradient(to top, rgba(28,28,30,.95) 60%, rgba(28,28,30,.0))",
  backdropFilter: "blur(10px)",
};

const warpOverlayStyle: CSSProperties = {
  position: "fixed",
  inset: 0,
  zIndex: 60,
  background:
    "radial-gradient(circle at 50% 50%, rgba(255,92,53,.0) 0%, rgba(255,92,53,.18) 40%, rgba(28,28,30,.95) 75%)",
  animation: "onb-warp .7s ease-out forwards",
  pointerEvents: "none",
};
