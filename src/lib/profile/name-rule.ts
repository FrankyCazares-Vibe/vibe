/**
 * The display name rule (Dec 2026): one rule for everyone, used here and by
 * the database (`auth_hooks.display_name_problem`, migration
 * 20261202120000_safety_rules.sql). Both run the shared table in
 * name-rule.cases.json, so they can't drift apart.
 *
 * What a name may hold: letters from any language, accents, the two joiners
 * that Persian, Malayalam and emoji need (U+200C, U+200D), nicknames,
 * pronouns, brackets, quotes, emoji, flags and number emoji.
 *
 * What it may not hold:
 *   - hidden characters (controls, direction overrides, invisible spaces);
 *   - check marks, and rings, circles and seals that look like Vibe's own
 *     marks (Vibe draws its marks beside the name, never inside it);
 *   - a clear claim to be verified or part of the Vibe team ("Verified",
 *     "Vibe Team", "Vibe Support", a name that is just "Vibe", "Official"
 *     as the whole name or at its end).
 *
 * The claim words are found in a comparison copy that is never saved: look-
 * alike letters (Cyrillic, Greek, small capitals, digits) become plain
 * ones, accents go, and spaced-out letters are joined back up.
 *
 * WHEN IT APPLIES: only when a name is set or changed. A name already on an
 * account is never changed or blocked by this rule; saving it again as it is
 * always works (see `nameChangeRefused`).
 *
 * Pure: no imports, so the browser can use it too.
 */

/** The refusal's code, for routes and the 422 they answer. */
export const NAME_NOT_ALLOWED_CODE = "name_not_allowed";

/** The refusal's words. */
export const NAME_NOT_ALLOWED =
  "That name can't be used on Vibe. Leave out check marks, and don't say you're verified or part of the Vibe team.";

export type NameProblem = "hidden" | "mark" | "claim";

type Range = readonly [number, number];
const r = (a: number, b = a): Range => [a, b];

/** Characters nobody can see, or that turn text around. */
const HIDDEN: readonly Range[] = [
  r(0x0, 0x1f),
  r(0x7f, 0x9f),
  r(0xad),
  r(0x61c),
  r(0x115f, 0x1160),
  r(0x180e),
  r(0x200b),
  r(0x200e, 0x200f),
  r(0x2028, 0x202e),
  r(0x2060, 0x206f),
  r(0x2800),
  r(0x3164),
  r(0xfeff),
  r(0xffa0),
  r(0xfff9, 0xfffb),
];

/** Check marks, and rings, circles and seals like Vibe's own marks. */
const MARKS: readonly Range[] = [
  // Check marks.
  r(0x221a),
  r(0x237b),
  r(0x2611),
  r(0x2705),
  r(0x2713, 0x2714),
  r(0xaa9c),
  r(0x10102),
  r(0x1f5f8, 0x1f5f9),
  r(0x1fbb1),
  // A ring or circle drawn around something (U+20E3, the number keycap, stays).
  r(0x20dd, 0x20e0),
  r(0x20e2),
  r(0x20e4),
  // Circled letters, rings and filled circles.
  r(0x2299, 0x229a),
  r(0x235f),
  r(0x24b6, 0x24e9),
  r(0x25c9),
  r(0x25cb),
  r(0x25ce, 0x25cf),
  r(0x25ef),
  r(0x29be, 0x29bf),
  r(0x2b24),
  r(0x2b55),
  r(0x1f150, 0x1f169),
  r(0x1f7e1, 0x1f7e2),
  // Medals, rosettes and shields.
  r(0x1f396),
  r(0x1f3c5),
  r(0x1f3f5),
  r(0x1f6e1),
];

/** Marks dropped from the comparison copy (accents, joiners, emoji styles). */
const DROPPED: readonly Range[] = [
  r(0x300, 0x36f),
  r(0x1ab0, 0x1aff),
  r(0x1dc0, 0x1dff),
  r(0x20d0, 0x20ff),
  r(0xfe20, 0xfe2f),
  r(0x200c, 0x200d),
  r(0xfe00, 0xfe0f),
];

/** The three lists, for the test that compares them with the database's copy. */
export const NAME_RULE_RANGES = Object.freeze({ hidden: HIDDEN, marks: MARKS, dropped: DROPPED });

const JAPANESE: readonly Range[] = [r(0x3040, 0x30ff), r(0x4e00, 0x9fff)];
/** Katakana RE, which reads as a check mark at the end of a non-Japanese name. */
const KATAKANA_RE = 0x30ec;

const inRanges = (code: number, ranges: readonly Range[]): boolean =>
  ranges.some(([a, b]) => code >= a && code <= b);

const cp = (...codes: number[]) => String.fromCodePoint(...codes);

/**
 * Look-alike letters, one for one: `LOOKALIKE_FROM[i]` reads as
 * `LOOKALIKE_TO[i]`. Cyrillic, Greek, Latin small capitals, then digits and
 * symbols. The database's copy is the same two strings (the test compares).
 */
export const LOOKALIKE_FROM =
  cp(0x430, 0x435, 0x456, 0x43e, 0x440, 0x441, 0x443, 0x445, 0x455, 0x458, 0x501, 0x4bb, 0x475) +
  cp(0x410, 0x412, 0x415, 0x406, 0x41a, 0x41c, 0x41d, 0x41e, 0x420, 0x421, 0x422, 0x425, 0x405, 0x408, 0x474) +
  cp(0x3b1, 0x3b5, 0x3b9, 0x3bd, 0x3bf, 0x3c1, 0x3c5) +
  cp(0x391, 0x392, 0x395, 0x396, 0x397, 0x399, 0x39a, 0x39c, 0x39d, 0x39f, 0x3a1, 0x3a4, 0x3a5, 0x3a7) +
  cp(0x251, 0x261, 0x131, 0x28b) +
  cp(0x1d00, 0x299, 0x1d04, 0x1d05, 0x1d07, 0xa730, 0x262, 0x29c, 0x26a, 0x1d0a, 0x1d0b, 0x29f, 0x1d0d) +
  cp(0x274, 0x1d0f, 0x1d18, 0x280, 0xa731, 0x1d1b, 0x1d1c, 0x1d20, 0x1d21, 0x28f, 0x1d22) +
  "013457!|$@";
export const LOOKALIKE_TO =
  "aeiopcyxsjdhv" +
  "abeikmhopctxsjv" +
  "aeivopu" +
  "abezhikmnoptyx" +
  "agiv" +
  "abcdefghijklm" +
  "noprstuvwyz" +
  "oieastiisa";

const LOOKALIKES: ReadonlyMap<string, string> = (() => {
  const from = [...LOOKALIKE_FROM];
  const to = [...LOOKALIKE_TO];
  if (from.length !== to.length) throw new Error("name-rule: the look-alike lists differ in length");
  return new Map(from.map((c, i) => [c, to[i]]));
})();

/** Words that, after "Vibe", claim to speak for Vibe. */
export const STAFF_WORDS = [
  "team",
  "staff",
  "support",
  "help",
  "helpdesk",
  "admin",
  "admins",
  "administrator",
  "moderator",
  "moderators",
  "mod",
  "mods",
  "security",
  "safety",
  "official",
  "account",
  "accounts",
] as const;

/** Spaces the comparison copy splits on (after NFKD every other space is U+0020). */
const SPACES = /[\u0020\u1680]+/u;

/** Trim plain spaces only, the same as the database's btrim(name, ' '). */
function trimSpaces(s: string): string {
  return s.replace(/^ +| +$/g, "");
}

/** The comparison copy: never saved, never shown. */
export function foldName(name: string): string {
  let out = "";
  for (const ch of name.normalize("NFKD")) {
    const code = ch.codePointAt(0) as number;
    if (inRanges(code, DROPPED)) continue;
    const swapped = LOOKALIKES.get(ch) ?? ch;
    out += swapped >= "A" && swapped <= "Z" ? swapped.toLowerCase() : swapped;
  }
  return out;
}

function claimWords(folded: string): { a: string[]; tokens: string[] } {
  // A: split wherever it isn't a plain letter or digit.
  const a = folded.split(/[^a-z0-9]+/).filter(Boolean);
  // B: split on spaces, then keep only plain letters and digits in each piece.
  const b = folded
    .split(SPACES)
    .map((t) => t.replace(/[^a-z0-9]+/g, ""))
    .filter(Boolean);
  // C: four or more one-letter words in a row, joined ("V e r i f i e d").
  const runs: string[] = [];
  let run = "";
  for (const w of [...a, "--"]) {
    if (w.length === 1) {
      run += w;
    } else {
      if (run.length >= 4) runs.push(run);
      run = "";
    }
  }
  return { a, tokens: [...a, ...b, ...runs] };
}

const STAFF_ALT = STAFF_WORDS.join("|");
const VIBE_THEN_STAFF = new RegExp(` vibe (${STAFF_ALT}) `);
const STAFF_AT_VIBE_END = new RegExp(` (${STAFF_ALT}) (at|from|of|for) vibe $`);
const STAFF_THEN_VIBE_WHOLE = new RegExp(`^ (${STAFF_ALT}) vibe $`);

/**
 * What's wrong with a name, or null when it may be used. Empty is not this
 * rule's business (the forms ask for a name on their own).
 */
export function displayNameProblem(raw: string): NameProblem | null {
  const s = trimSpaces(raw);
  const chars = [...s];
  if (chars.length === 0) return null;
  if (chars.some((c) => inRanges(c.codePointAt(0) as number, HIDDEN))) return "hidden";
  if (chars.some((c) => inRanges(c.codePointAt(0) as number, MARKS))) return "mark";
  if (
    (chars[chars.length - 1].codePointAt(0) as number) === KATAKANA_RE &&
    !chars.slice(0, -1).some((c) => inRanges(c.codePointAt(0) as number, JAPANESE))
  ) {
    return "mark";
  }

  const { a, tokens } = claimWords(foldName(s));
  if (tokens.some((t) => t.replace(/l/g, "i").includes("verified"))) return "claim";
  if (tokens.some((t) => /emailconfirmed|checkedbyvibe|confirmedbyvibe/.test(t))) return "claim";
  const line = ` ${a.join(" ")} `;
  if (/ email confirmed | (checked|confirmed) by vibe /.test(line)) return "claim";
  if (a.length === 1 && (a[0] === "vibe" || a[0] === "connectvibe")) return "claim";
  if (VIBE_THEN_STAFF.test(line) || / official vibe /.test(line)) return "claim";
  if (STAFF_AT_VIBE_END.test(line) || STAFF_THEN_VIBE_WHOLE.test(line)) return "claim";
  // "Official" as the whole name, or at its end ("Maya Official", "Maya (Official)").
  const last = a[a.length - 1];
  const beforeLast = a[a.length - 2];
  if (last === "official") return "claim";
  if (beforeLast === "official" && ["account", "accounts", "page", "profile"].includes(last ?? "")) return "claim";
  return null;
}

/** May this name be used? */
export function isDisplayNameAllowed(raw: string): boolean {
  return displayNameProblem(raw) === null;
}

/**
 * Is this save a NEW name the rule refuses? A name already on the account
 * (`stored`) always saves again as it is, so nobody is locked out of their
 * own profile by a rule that came later.
 */
export function nameChangeRefused(next: string, stored: string | null | undefined): boolean {
  if (typeof stored === "string" && trimSpaces(next) === trimSpaces(stored)) return false;
  return displayNameProblem(next) !== null;
}
