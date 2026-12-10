/**
 * Onboarding draft: layer L1 of "save as they go"
 * (handoffs/2026-09-15-indy-campus-onboarding-plan.md §3.3).
 *
 * Every input on the onboarding screens, plus the current `step` and the
 * furthest step reached (`maxStep`), is kept in localStorage so a refresh, an
 * app switch, a rotation, or iOS reloading the tab after "Take Photo" loses
 * nothing. Layer L2 (the real columns, written by POST /api/me/onboarding-step
 * and the photo / join / follow routes) covers a device change; this layer
 * never talks to the server.
 *
 * RESTORE ORDER (§3.3): the server prefill is the base, this draft overrides
 * the TYPED fields, and the server wins for saved facts (claimed handle,
 * avatar, memberships, follows). {@link onboardingStartStep} picks the step to
 * open on. Since Dec 10 (walk R7) a draft behind the server
 * ({@link isDraftBehindServer}) is dropped whole, and an empty draft value
 * never overrides a saved one ({@link draftTextOver}, {@link draftListOver}),
 * and a draft parked past a field's step never overrides it ({@link draftFieldWins}).
 * A draft that trails the server but holds unsaved typing (a value where the
 * saved one is blank) is kept and only fills blanks (walk N1).
 *
 * STORAGE CONTRACT, shared with the desktop page (public/html/onboarding.html
 * mirrors it in plain JS: same origin, same key, same schema; change both
 * together):
 *   key    `vibe_onb_draft_v1:<userId>`
 *   value  JSON `{ v: 1, step, maxStep, fields, at }`, where `at` is the save
 *          time in epoch milliseconds
 *   TTL    14 days from `at`; an expired or unreadable draft is removed when
 *          it is loaded
 *   fields the ten keys of {@link ONBOARDING_DRAFT_FIELD_KEYS}, in that order:
 *          `campus_id`, `name`, `handle`, `bio`, `major`, `department`,
 *          `year` ("" | "1".."5"), `interests` and `skills` (the RAW textarea
 *          text, not arrays), `looking_for` (string[]). The phone reads them
 *          back through {@link typedDraftFields} ({@link OnboardingTypedFields});
 *          anything else in `fields` is ignored on restore. A key or type
 *          change here is a change in `onboarding.html` too (wave plan
 *          2026-09-16 §9 B12 item 2, mirrored by B13).
 *   step   {@link onboardingResumeStep} is the step a restore opens on: the
 *          draft's step, pulled back to the campus screen while no campus is
 *          saved and to the profile screen while no handle is claimed.
 *
 * Client-safe: no React, no server-only imports. Every storage touch is in
 * try/catch, because the accessor itself throws in some contexts (blocked site
 * data, sandboxed previews, quota errors) and onboarding must work with no
 * draft at all. Replay (`?replay=1`) must neither load nor save a draft; that
 * check lives in the callers.
 *
 * CLEARING: call {@link clearDraft} after a 2xx from onboarding-complete
 * (Finish or Skip) and on sign-out. A clear also drops any write a
 * {@link createDraftSaver} still has queued, so a debounce timer can't bring
 * the draft back a moment after Finish.
 */

export const ONBOARDING_DRAFT_VERSION = 1;
export const ONBOARDING_DRAFT_KEY_PREFIX = "vibe_onb_draft_v1:";
export const ONBOARDING_DRAFT_TTL_MS = 14 * 24 * 60 * 60 * 1000;
/** Debounce for {@link createDraftSaver} (plan §3.3). */
export const ONBOARDING_DRAFT_SAVE_DELAY_MS = 300;

/**
 * The screens (plan §3.1), 1-based, in order: "What are you into?" is 4 since
 * Dec 10, 2026, and the school email step (8) comes last for unconfirmed
 * accounts. Same numbers as PHONE_STEPS (onb-into.ts) and onboarding.html.
 */
export const ONBOARDING_STEPS = Object.freeze({
  hello: 1,
  campus: 2,
  profile: 3,
  into: 4,
  photo: 5,
  clubs: 6,
  people: 7,
  schoolEmail: 8,
} as const);
/**
 * The draft keeps steps up to People (7). The school email step is never a
 * draft step: a reload there opens People, whose Continue asks the server
 * again (the phone also reopens it from its school-email-wait record).
 */
export const ONBOARDING_TOTAL_STEPS = 7;

/** A draft stamped further in the future than this is treated as corrupt (it would never expire). */
const FUTURE_SKEW_MS = 24 * 60 * 60 * 1000;
const MAX_FIELDS = 64;
const MAX_STRING = 8000;
const MAX_LIST = 100;
const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/**
 * The typed keys the onboarding steps keep in a draft's `fields`, in order
 * (wave plan 2026-09-16 §9 B12 item 2). Frozen: the desktop page mirrors this
 * exact list.
 */
export const ONBOARDING_DRAFT_FIELD_KEYS = Object.freeze([
  "campus_id",
  "name",
  "handle",
  "bio",
  "major",
  "department",
  "year",
  "interests",
  "skills",
  "looking_for",
] as const);
export type OnboardingDraftFieldKey = (typeof ONBOARDING_DRAFT_FIELD_KEYS)[number];

/** The year select's values: "" is "Prefer not to say", "5" is "5th+ / grad". */
export type OnboardingYear = "" | "1" | "2" | "3" | "4" | "5";
const ONBOARDING_YEARS: readonly string[] = Object.freeze(["", "1", "2", "3", "4", "5"]);

/** interests / skills are the RAW textarea text, not arrays. */
export type OnboardingTypedFields = {
  campus_id: string;
  name: string;
  handle: string;
  bio: string;
  major: string;
  department: string;
  year: OnboardingYear;
  interests: string;
  skills: string;
  looking_for: string[];
};

/** What one draft field may hold: text inputs, numbers, checkboxes, tag lists. */
export type OnboardingDraftValue = string | number | boolean | null | string[];
export type OnboardingDraftFields = Record<string, OnboardingDraftValue>;

export type OnboardingDraft = {
  v: typeof ONBOARDING_DRAFT_VERSION;
  /** The step the student is on (1-based). */
  step: number;
  /** The furthest step reached; always >= `step`. */
  maxStep: number;
  fields: OnboardingDraftFields;
  /** Save time, epoch milliseconds. */
  at: number;
};

/** What callers hand to {@link saveDraft}; `v` and `at` are stamped here. */
export type OnboardingDraftInput = Pick<OnboardingDraft, "step" | "maxStep" | "fields">;

/** The slice of the Web Storage API this module uses (injectable for tests). */
export type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key"> & {
  readonly length: number;
};

export type DraftOptions = {
  /** Defaults to `globalThis.localStorage`; `null` means "no storage". */
  storage?: DraftStorage | null;
  /** Clock in epoch milliseconds. Defaults to `Date.now`. */
  now?: () => number;
};

/**
 * Bumped by every {@link clearDraft}. A saver remembers the value when a write
 * is queued and drops the write if a clear happened since.
 */
let clearEpoch = 0;

function resolveStorage(opts?: DraftOptions): DraftStorage | null {
  if (opts && opts.storage !== undefined) return opts.storage;
  try {
    return (globalThis as { localStorage?: DraftStorage }).localStorage ?? null;
  } catch {
    return null;
  }
}

function nowOf(opts?: DraftOptions): number {
  return opts?.now ? opts.now() : Date.now();
}

function removeQuietly(storage: DraftStorage, key: string): void {
  try {
    storage.removeItem(key);
  } catch {
    /* storage unavailable: nothing to remove */
  }
}

/** The storage key for a user's draft, or null for a missing / blank id. */
export function onboardingDraftKey(userId: unknown): string | null {
  if (typeof userId !== "string") return null;
  const id = userId.trim();
  if (!id || id.length > 200) return null;
  return `${ONBOARDING_DRAFT_KEY_PREFIX}${id}`;
}

function toStep(value: unknown): number | null {
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= ONBOARDING_TOTAL_STEPS
    ? value
    : null;
}

/**
 * Keep only JSON-safe values of the allowed shapes. Unknown value types are
 * dropped, not fatal; a non-object `fields` is. Strings and lists are capped
 * so a runaway input can't fill the storage quota.
 */
function sanitizeFields(raw: unknown): OnboardingDraftFields | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out: OnboardingDraftFields = {};
  let count = 0;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= MAX_FIELDS) break;
    if (UNSAFE_KEYS.has(key)) continue;
    if (typeof value === "string") {
      out[key] = value.slice(0, MAX_STRING);
    } else if (typeof value === "number") {
      if (!Number.isFinite(value)) continue;
      out[key] = value;
    } else if (typeof value === "boolean" || value === null) {
      out[key] = value;
    } else if (Array.isArray(value)) {
      out[key] = value
        .filter((item): item is string => typeof item === "string")
        .slice(0, MAX_LIST)
        .map((item) => item.slice(0, MAX_STRING));
    } else {
      continue;
    }
    count++;
  }
  return out;
}

function readDraft(raw: string, now: number): OnboardingDraft | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const o = parsed as Record<string, unknown>;
  if (o.v !== ONBOARDING_DRAFT_VERSION) return null;
  const at = o.at;
  if (typeof at !== "number" || !Number.isFinite(at)) return null;
  if (now - at >= ONBOARDING_DRAFT_TTL_MS || at - now > FUTURE_SKEW_MS) return null;
  const step = toStep(o.step);
  if (step === null) return null;
  const fields = sanitizeFields(o.fields);
  if (fields === null) return null;
  return {
    v: ONBOARDING_DRAFT_VERSION,
    step,
    maxStep: Math.max(step, toStep(o.maxStep) ?? step),
    fields,
    at,
  };
}

/**
 * The user's draft, or null when there is none, it expired (14 days), it is
 * unreadable, or storage is unavailable. Expired and unreadable drafts are
 * removed. Never throws.
 */
export function loadDraft(userId: string, opts?: DraftOptions): OnboardingDraft | null {
  const key = onboardingDraftKey(userId);
  if (!key) return null;
  const storage = resolveStorage(opts);
  if (!storage) return null;
  let raw: string | null;
  try {
    raw = storage.getItem(key);
  } catch {
    return null;
  }
  if (raw === null || raw === undefined) return null;
  const draft = readDraft(raw, nowOf(opts));
  if (!draft) removeQuietly(storage, key);
  return draft;
}

/**
 * Write the user's draft, stamping `v` and `at`. Returns false (never throws)
 * when the id or step is invalid, `fields` isn't an object, or storage refuses
 * the write (unavailable, quota).
 */
export function saveDraft(userId: string, draft: OnboardingDraftInput, opts?: DraftOptions): boolean {
  const key = onboardingDraftKey(userId);
  if (!key || !draft || typeof draft !== "object") return false;
  const step = toStep(draft.step);
  if (step === null) return false;
  const fields = sanitizeFields(draft.fields);
  if (fields === null) return false;
  const storage = resolveStorage(opts);
  if (!storage) return false;
  const record: OnboardingDraft = {
    v: ONBOARDING_DRAFT_VERSION,
    step,
    maxStep: Math.max(step, toStep(draft.maxStep) ?? step),
    fields,
    at: nowOf(opts),
  };
  try {
    storage.setItem(key, JSON.stringify(record));
    return true;
  } catch {
    return false;
  }
}

/**
 * Remove a user's draft; with no id (sign-out without a loaded profile),
 * remove every onboarding draft on this origin. Also cancels writes any
 * {@link createDraftSaver} has queued. Never throws.
 */
export function clearDraft(userId?: string | null, opts?: DraftOptions): void {
  clearEpoch++;
  const storage = resolveStorage(opts);
  if (!storage) return;
  if (userId !== undefined && userId !== null) {
    const key = onboardingDraftKey(userId);
    if (key) removeQuietly(storage, key);
    return;
  }
  const keys: string[] = [];
  try {
    for (let i = storage.length - 1; i >= 0; i--) {
      const key = storage.key(i);
      if (key && key.startsWith(ONBOARDING_DRAFT_KEY_PREFIX)) keys.push(key);
    }
  } catch {
    /* enumeration failed: remove what we found */
  }
  for (const key of keys) removeQuietly(storage, key);
}

export type DraftSaver = {
  /** Queue `draft`, replacing anything queued; written after the debounce delay of quiet. */
  schedule(draft: OnboardingDraftInput): void;
  /** Write the queued draft now. True when a draft was written. */
  flush(): boolean;
  /** Drop the queued draft without writing it. */
  cancel(): void;
  /** True while a draft is queued. */
  hasPending(): boolean;
};

/**
 * A debounced writer for one user's draft (300 ms by default). Call
 * `schedule` on every input change, and `flush` before leaving the page (see
 * {@link flushDraftOnHide}). A {@link clearDraft} after `schedule` discards the
 * queued write.
 */
export function createDraftSaver(
  userId: string,
  opts: DraftOptions & { delayMs?: number } = {},
): DraftSaver {
  const delayMs =
    typeof opts.delayMs === "number" && Number.isFinite(opts.delayMs) && opts.delayMs >= 0
      ? opts.delayMs
      : ONBOARDING_DRAFT_SAVE_DELAY_MS;
  let queued: OnboardingDraftInput | null = null;
  let queuedEpoch = clearEpoch;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const stopTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const flush = (): boolean => {
    stopTimer();
    const draft = queued;
    queued = null;
    if (!draft || queuedEpoch !== clearEpoch) return false;
    return saveDraft(userId, draft, opts);
  };

  return {
    schedule(draft) {
      queued = draft;
      queuedEpoch = clearEpoch;
      stopTimer();
      timer = setTimeout(flush, delayMs);
    },
    flush,
    cancel() {
      stopTimer();
      queued = null;
    },
    hasPending() {
      return queued !== null;
    },
  };
}

/**
 * Flush on `visibilitychange` → hidden and on `pagehide` (iOS doesn't
 * reliably fire `beforeunload`). Returns an unsubscribe function; a no-op
 * outside the browser.
 */
export function flushDraftOnHide(saver: Pick<DraftSaver, "flush">): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") return () => {};
  const onVisibility = () => {
    if (document.visibilityState === "hidden") saver.flush();
  };
  const onPageHide = () => {
    saver.flush();
  };
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("pagehide", onPageHide);
  return () => {
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("pagehide", onPageHide);
  };
}

/**
 * What the server already holds, for the start step and the draft rules.
 *   - `campusConfirmed`: `campus_set_at` is set (a backfilled `campus_id`
 *     alone is not a saved campus).
 *   - `hasRealHandle`: the handle isn't the trigger's `u<hex>` placeholder.
 *   - `hasSavedName`: the prefill's name is not empty. The prefill already
 *     turns the trigger's starter name ("Member", or the email's prefix) into
 *     "", so that counts as no name (walk F1, Dec 10).
 */
export type OnboardingSavedProgress = {
  campusId?: string | null;
  campusConfirmed?: boolean;
  hasRealHandle?: boolean;
  hasSavedName?: boolean;
};

/**
 * {@link OnboardingSavedProgress.hasSavedName} from the prefill: its name is
 * not empty. The prefill already blanks the starter "Member" (and the email
 * prefix), so those count as no name. Same rule in public/html/onboarding.html.
 */
export function hasSavedName(prefill: { name?: unknown } | null | undefined): boolean {
  return !!prefill && typeof prefill.name === "string" && prefill.name.trim() !== "";
}

/**
 * The step to open on (plan §3.3): the draft's step (never past its
 * `maxStep`) when there is a draft; otherwise the "What are you into?" step
 * (4) when a campus, a real handle AND a name are already saved, the profile
 * step when only a campus is, and the hello step for a fresh start.
 *
 * The name is required too (walk F1, Dec 10): since the "join first"
 * sign-up every new account has a real handle before the profile step, so
 * the handle alone no longer shows that step was saved. Without the name a
 * second browser skipped Profile and was sent back to it at Finish.
 *
 * A campus counts as saved only when it is CONFIRMED (`campus_set_at` set,
 * `buildOnboardingPrefill().campusConfirmed`): a backfilled `campus_id` was a
 * silent default (plan §2.7), so that student still sees the campus screen.
 */
export function onboardingStartStep(
  draft: Pick<OnboardingDraft, "step" | "maxStep"> | null | undefined,
  saved: OnboardingSavedProgress,
): number {
  if (draft) return Math.min(draft.step, draft.maxStep);
  const campusSaved = Boolean(saved.campusId) && saved.campusConfirmed === true;
  if (campusSaved && saved.hasRealHandle && saved.hasSavedName) return ONBOARDING_STEPS.into;
  if (campusSaved) return ONBOARDING_STEPS.profile;
  return ONBOARDING_STEPS.hello;
}

/**
 * The draft's typed fields, for the restore (§9 B12 item 2). Keeps only the
 * ten {@link ONBOARDING_DRAFT_FIELD_KEYS}:
 *   - a text key when its value is a string
 *   - `year` only when it is one of "" "1" "2" "3" "4" "5"
 *   - `looking_for` when it is an array: strings only, deduplicated, in
 *     first-seen order
 * Everything else is dropped (a number `year`, an array `interests`, unknown
 * keys). A missing key stays missing, so the caller's prefill fills it.
 */
export function typedDraftFields(
  fields: OnboardingDraftFields | null | undefined,
): Partial<OnboardingTypedFields> {
  const out: Partial<OnboardingTypedFields> = {};
  if (!fields || typeof fields !== "object" || Array.isArray(fields)) return out;
  for (const key of ONBOARDING_DRAFT_FIELD_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(fields, key)) continue;
    const value = fields[key];
    if (key === "looking_for") {
      if (Array.isArray(value)) {
        out.looking_for = [...new Set(value.filter((item): item is string => typeof item === "string"))];
      }
    } else if (key === "year") {
      if (typeof value === "string" && ONBOARDING_YEARS.includes(value)) {
        out.year = value as OnboardingYear;
      }
    } else if (typeof value === "string") {
      out[key] = value;
    }
  }
  return out;
}

/**
 * The step a restore opens on (§9 B12 item 2): {@link onboardingStartStep},
 * then pulled back so no screen past a missing save shows.
 *   - Past the campus screen with no CONFIRMED campus saved → the campus
 *     screen (2), unless the university is known to be missing
 *     (`systemKnown === false`), where there is no campus to pick.
 *   - Past the profile screen with no claimed handle or no saved name → the
 *     profile screen (3).
 * With no draft this equals {@link onboardingStartStep}.
 */
export function onboardingResumeStep(
  draft: Pick<OnboardingDraft, "step" | "maxStep"> | null | undefined,
  saved: OnboardingSavedProgress & { systemKnown?: boolean },
): number {
  let s = onboardingStartStep(draft, saved);
  const campusSaved = !!saved.campusId && saved.campusConfirmed === true;
  if (saved.systemKnown !== false && s > ONBOARDING_STEPS.campus && !campusSaved) s = ONBOARDING_STEPS.campus;
  if (s > ONBOARDING_STEPS.profile && !(saved.hasRealHandle && saved.hasSavedName)) s = ONBOARDING_STEPS.profile;
  return s;
}

/**
 * A draft that is BEHIND the server: it never reached the step the saved
 * answers already resume at (walk R7, Dec 10). The case: someone starts in
 * one browser, finishes the early steps in another, and comes back to the
 * first within the 14 days. That old draft ({step: 1, name: ""}) must not
 * reopen Hello with an empty name, or a Continue that would blank the saved
 * major. Callers drop it (and remove its key) before the restore.
 *
 * Measured against {@link onboardingStartStep} with no draft: 4 once a
 * confirmed campus, a real handle and a name are saved, 3 with the campus
 * but no name (every new account has its handle from sign-up).
 * With `savedFields`, a trailing draft that holds unsaved typing (it fills a
 * saved blank, {@link draftFillsSavedBlank}) is not behind (walk N1): it is
 * kept, opens its own step, and only fills blanks.
 * Same rule in public/html/onboarding.html (the storage contract above).
 */
export function isDraftBehindServer(
  draft: (Pick<OnboardingDraft, "maxStep"> & { fields?: OnboardingDraftFields }) | null | undefined,
  saved: OnboardingSavedProgress,
  savedFields?: Partial<Record<OnboardingProfileTextKey, string>> | null,
): boolean {
  if (!draft || !draftTrailsServer(draft, saved)) return false;
  // Unsaved typing from this browser is never "behind" (walk N1, Dec 10).
  return !(savedFields && draftFillsSavedBlank(draft.fields, savedFields));
}

/**
 * The draft never reached the step the saved answers resume at
 * (`maxStep` < {@link onboardingStartStep} with no draft). Alone this doesn't
 * drop it: see {@link isDraftBehindServer}.
 */
export function draftTrailsServer(
  draft: Partial<Pick<OnboardingDraft, "step" | "maxStep">> | null | undefined,
  saved: OnboardingSavedProgress,
): boolean {
  if (!draft) return false;
  const reached = typeof draft.maxStep === "number" ? draft.maxStep : draft.step;
  return typeof reached === "number" && reached < onboardingStartStep(null, saved);
}

/**
 * The profile step's typed keys a restore can bring back over the server
 * (the handle and campus aren't: the server wins for a claimed handle and a
 * confirmed campus). Same list in public/html/onboarding.html.
 */
export const ONBOARDING_PROFILE_TEXT_KEYS = Object.freeze([
  "name",
  "bio",
  "major",
  "department",
  "year",
  "interests",
  "skills",
] as const);
export type OnboardingProfileTextKey = (typeof ONBOARDING_PROFILE_TEXT_KEYS)[number];

/**
 * True when the draft holds typing the server doesn't have: a profile value
 * that says something where the saved one is blank (walk N1, Dec 10). Once
 * a name is saved the server alone resumes at step 4 (a second device may
 * have saved it); a draft parked on step 3 there still holds typing worth
 * keeping when it fills a blank, such as an unsaved major. A draft
 * value where the server already has one is stale, not unsaved: the saved one
 * wins ({@link draftFieldWins} with `saved`). `savedFields` is the prefill in
 * the draft's own text form (year "1".."5", interests joined).
 */
export function draftFillsSavedBlank(
  fields: OnboardingDraftFields | null | undefined,
  savedFields: Partial<Record<OnboardingProfileTextKey, string>>,
): boolean {
  const d = typedDraftFields(fields);
  return ONBOARDING_PROFILE_TEXT_KEYS.some((key) => {
    const typed = d[key];
    const had = savedFields[key];
    return typeof typed === "string" && typed.trim() !== "" && !(typeof had === "string" && had.trim() !== "");
  });
}

/**
 * One text field of the restore: the draft's value when it says something,
 * else the saved one. An empty draft value never blanks a saved answer (walk
 * R7's backstop): the draft only carries what this browser typed and didn't
 * save, and a blank there is far more often "never typed here" than "cleared
 * on purpose".
 */
export function draftTextOver(draft: string | undefined, saved: string, draftWins = true): string {
  const hasDraft = draft !== undefined && draft.trim() !== "";
  if (!hasDraft) return saved;
  return draftWins || saved.trim() === "" ? draft : saved;
}

/** The same rule for a list (Here for, the club kinds): an empty draft list never hides saved picks. */
export function draftListOver(
  draft: readonly string[] | undefined,
  saved: readonly string[],
  draftWins = true,
): string[] {
  const hasDraft = draft !== undefined && draft.length > 0;
  if (!hasDraft) return [...saved];
  return draftWins || saved.length === 0 ? [...draft] : [...saved];
}

/**
 * Whether the draft's value for a field on `fieldStep` may beat a saved,
 * non-empty one (the third argument of {@link draftTextOver} and
 * {@link draftListOver}). Only while the draft sits ON or BEFORE that step:
 * leaving the profile step forward saves its fields, and leaving "What are
 * you into?" forward saves the picks (Continue does it, and so does the
 * forward history guard), so a draft parked past the step holds nothing
 * unsaved there. Past it, the server wins and the draft only fills what the
 * server lacks. The case: a draft left at step 5 in one browser while a
 * second device changed the major; the old major must not come back and be
 * written over the newer one at Finish (walk R7 review, Dec 10).
 *
 * With `saved`, a draft that trails the server ({@link draftTrailsServer},
 * kept only because it fills blanks, walk N1) never wins either: it fills
 * what the server lacks and the saved answers stand.
 * Same rule in public/html/onboarding.html (the storage contract above).
 */
export function draftFieldWins(
  draft: (Pick<OnboardingDraft, "step"> & Partial<Pick<OnboardingDraft, "maxStep">>) | null | undefined,
  fieldStep: number,
  saved?: OnboardingSavedProgress | null,
): boolean {
  if (!draft || draft.step > fieldStep) return false;
  return !(saved && draftTrailsServer(draft, saved));
}
