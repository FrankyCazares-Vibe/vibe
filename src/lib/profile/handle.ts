/**
 * Handle validation + reserved list, shared by the availability check
 * and the PATCH /api/me/handle endpoint so they agree on what's legal.
 *
 * Format: 3-20 chars, lowercase letters / digits / underscore. That is the
 * shape of every handle that EXISTS (links, @mentions and routes recognize
 * it). A handle someone CHOOSES now needs 7 or more (Franky, Oct 25 2026):
 * `NEW_HANDLE_MIN`, enforced where a handle changes (changeHandleForUser,
 * the availability check). Keeping your own shorter handle is always fine.
 * Reserved: short list of system / route names that we never want to
 * surface as user handles (https://vibe/admin would be a problem).
 *
 * RESERVED FORMS FOR A NEW HANDLE (Dec 2026, the same for everyone). A handle
 * someone CHOOSES may not:
 *   - be a staff word (support, admin, admins, administrator, help,
 *     helpdesk, staff, team) on its own, or one followed by "_", ".", a
 *     digit or the end: staff, staff_1, help_desk and team.vibe are
 *     reserved, while stafford_j, helpful_hannah, teamo_x and supportive are
 *     ordinary names and words, and fine;
 *   - sound official: start with "official", end with it, or hold
 *     "verified" anywhere;
 *   - look like Vibe: a vibe_ handle, or "vibe" plus one of those words.
 * Underscores inside a word don't hide it (s_t_a_f_f), and digits that read
 * as letters count as those letters (ver1fied, 0fficial, 5taff). Like
 * NEW_HANDLE_MIN, it is checked only where a handle changes: a handle
 * someone already has stays theirs (`validateHandle`'s `current`). The
 * database has no copy of this rule.
 */

export const HANDLE_FORMAT_RE = /^[a-z0-9_]{3,20}$/;

/** The shortest handle anyone can newly choose (existing shorter ones stay). */
export const NEW_HANDLE_MIN = 7;

/** The refusal for a new handle under NEW_HANDLE_MIN. */
export const NEW_HANDLE_TOO_SHORT = `Too short — ${NEW_HANDLE_MIN} characters minimum`;

/**
 * True when `handle` (already through validateHandle) is too short to be
 * newly chosen: under NEW_HANDLE_MIN and not the one the person already has.
 */
export function tooShortForNewHandle(handle: string, current: string | null | undefined): boolean {
  return handle.length < NEW_HANDLE_MIN && handle !== (current ?? "");
}
export const HANDLE_COOLDOWN_DAYS = 14;
export const HANDLE_COOLDOWN_MS = HANDLE_COOLDOWN_DAYS * 24 * 60 * 60 * 1000;

const RESERVED = new Set([
  "admin",
  "vibe",
  "otto",
  "support",
  "help",
  "api",
  "me",
  "www",
  "root",
  "system",
  "official",
  "staff",
  "team",
  "moderator",
  "mod",
  "test",
  "null",
  "undefined",
  "true",
  "false",
  "delete",
  "edit",
  "settings",
  "profile",
  "messages",
  "campus",
  "feed",
  "network",
  "search",
  "login",
  "signup",
  "logout",
  "auth",
]);

export type HandleValidation =
  | { ok: true; handle: string }
  | { ok: false; reason: string; reserved?: true };

/** The refusal for a reserved handle, exact or one of the reserved forms. */
export const HANDLE_RESERVED = "That handle is reserved";

/**
 * Staff words: reserved only on their own or followed by "_", ".", a digit
 * or the end, never as the start of another word (stafford, helpful).
 */
export const RESERVED_HANDLE_WORDS = Object.freeze([
  "support",
  "admin",
  "admins",
  "administrator",
  "help",
  "helpdesk",
  "staff",
  "team",
] as const);

/** "vibe" plus one of these, anywhere, is reserved (goodvibeteam). */
const VIBE_PLUS = Object.freeze(["verified", "official", "support", "admin", "help", "staff", "team"] as const);

const DIGIT_LETTERS_I: Readonly<Record<string, string>> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t" };
const DIGIT_LETTERS_L: Readonly<Record<string, string>> = { ...DIGIT_LETTERS_I, "1": "l" };
const swapDigits = (h: string, map: Readonly<Record<string, string>>) => h.replace(/[013457]/g, (d) => map[d] ?? d);

/**
 * Does `read` (the handle, with digits maybe read as letters) start with
 * `word`, leading underscores and underscores between its letters skipped,
 * and is the next character of the handle as typed (`raw`, the same length)
 * "_", ".", a digit or the end?
 */
function startsWithWord(raw: string, read: string, word: string): boolean {
  let i = 0;
  while (read[i] === "_") i++;
  for (let k = 0; k < word.length; k++) {
    if (k > 0) while (read[i] === "_") i++;
    if (read[i] !== word[k]) return false;
    i++;
  }
  return i === raw.length || /[_.0-9]/.test(raw[i]);
}

/**
 * Is `handle` (lowercase, already the right shape) one of the reserved forms
 * a NEW handle can't take? See the file's header. Pure.
 */
export function isReservedForNewHandle(handle: string): boolean {
  const h = handle.toLowerCase();
  for (const map of [DIGIT_LETTERS_I, DIGIT_LETTERS_L]) {
    const read = swapDigits(h, map);
    if (h.startsWith("vibe_") || read.startsWith("vibe_")) return true;
    for (const form of [h, read]) {
      if (RESERVED_HANDLE_WORDS.some((w) => startsWithWord(h, form, w))) return true;
    }
    for (const form of [h.replace(/_/g, ""), read.replace(/_/g, "")]) {
      if (VIBE_PLUS.some((w) => form.includes(`vibe${w}`))) return true;
      if (form.replace(/l/g, "i").includes("verified")) return true;
      if (form.startsWith("official") || form.endsWith("official")) return true;
    }
  }
  return false;
}

/**
 * Normalize + format-check + the exact reserved list. Does NOT hit the DB.
 * Says nothing about the reserved forms for a new handle: `validateHandle`
 * adds those.
 */
export function validateHandleShape(input: unknown): HandleValidation {
  if (typeof input !== "string") {
    return { ok: false, reason: "Handle is required" };
  }
  const trimmed = input.trim().toLowerCase();
  if (!trimmed) return { ok: false, reason: "Handle is required" };
  if (trimmed.length < 3) return { ok: false, reason: "Too short — 3 characters minimum" };
  if (trimmed.length > 20) return { ok: false, reason: "Too long — 20 characters max" };
  if (!HANDLE_FORMAT_RE.test(trimmed)) {
    return {
      ok: false,
      reason: "Letters, numbers, and underscore only",
    };
  }
  if (RESERVED.has(trimmed)) {
    return { ok: false, reason: HANDLE_RESERVED, reserved: true };
  }
  return { ok: true, handle: trimmed };
}

/**
 * `validateHandleShape`, then the reserved forms for a new handle, unless it
 * is `current` (the handle the person already has: keeping it is always
 * fine). Without `current`, every handle counts as new (sign-up).
 */
export function validateHandle(input: unknown, opts: { current?: string | null } = {}): HandleValidation {
  const v = validateHandleShape(input);
  if (!v.ok) return v;
  if (v.handle !== (opts.current ?? null) && isReservedForNewHandle(v.handle)) {
    return { ok: false, reason: HANDLE_RESERVED, reserved: true };
  }
  return v;
}

/**
 * Days remaining on the cooldown clock. NULL `handleChangedAt` means
 * the user has never picked a handle (still on the auto-generated one)
 * — they get a free claim, no cooldown.
 */
export function handleCooldownDaysLeft(handleChangedAt: string | null | undefined): number {
  if (!handleChangedAt) return 0;
  const elapsed = Date.now() - new Date(handleChangedAt).getTime();
  if (elapsed >= HANDLE_COOLDOWN_MS) return 0;
  return Math.ceil((HANDLE_COOLDOWN_MS - elapsed) / (24 * 60 * 60 * 1000));
}
