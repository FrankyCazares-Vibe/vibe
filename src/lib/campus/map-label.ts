/**
 * Map bubble labels (pure): which words a major's bubble shows, at what size,
 * and where the name breaks. Moved out of MapMobile.tsx so it can be tested
 * on its own (map-label.test.ts).
 */
/**
 * A bubble label (N4, Dec 10, 2026; was R13): never under LABEL_MIN_PX, and a
 * word is never split across lines. The name is drawn at 10px (up to 11px
 * on a big bubble) and may shrink to 9.5px to stay whole on at most two
 * lines, each inside the circle at its own height. When it can't,
 * long words get a short form ("Mechanical Engineering" → "Mech. Eng."); when
 * even that won't fit, the bubble shows only its count (the button's
 * aria-label and the sheet still carry the full name). Widths come from a
 * table of DM Sans 800 letters, so the server and the phone agree.
 */
export const LABEL_MIN_PX = 9.5;
const LABEL_MAX_PX = 11;
const LABEL_STEP_PX = 0.25;
/** The label's letter-spacing, -0.01em, added after every letter. */
const LABEL_TRACKING_EM = -0.01;
/** A little room for what the table can't see (rounding, kerning). */
const LABEL_FIT_SLACK = 0.98;
/** DM Sans 800 advance widths in thousandths of an em, " " (32) to "~" (126), measured in Chrome Dec 10, 2026. */
const DM_SANS_800 = [
  233, 315, 375, 861, 606, 913, 786, 201, 408, 408, 517, 582, 252, 579, 257, 431, 706, 369, 577, 605, 655, 622, 634, 537,
  634, 634, 260, 284, 582, 582, 582, 541, 1050, 713, 642, 740, 709, 585, 558, 779, 718, 277, 545, 660, 562, 890, 734, 784,
  617, 784, 634, 606, 601, 687, 710, 1023, 677, 641, 582, 384, 431, 384, 682, 731, 237, 590, 657, 611, 657, 605, 374, 600,
  623, 277, 278, 585, 271, 946, 622, 612, 657, 657, 413, 534, 437, 621, 569, 826, 578, 609, 493, 475, 277, 475, 582,
];
/** Anything outside the table (an accented letter, an emoji) counts as wide. */
const WIDE_CHAR_EM = 0.8;

/** The width of `text` in ems at the label's weight and tracking. */
export function labelEm(text: string): number {
  let em = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    em += (code >= 32 && code <= 126 ? DM_SANS_800[code - 32] / 1000 : WIDE_CHAR_EM) + LABEL_TRACKING_EM;
  }
  return em;
}

/** "Pre-Physical" → ["Pre-", "Physical"]: a line may break after a hyphen. (No lookbehind: older iOS Safari can't parse it.) */
function hyphenParts(word: string): string[] {
  return word.split("-").map((part, i, all) => (i < all.length - 1 ? `${part}-` : part)).filter(Boolean);
}

/** A piece the line may break after: a word, or the part of one up to a hyphen. */
type LabelPiece = { text: string; spaceBefore: boolean };

function labelPieces(text: string): LabelPiece[] {
  const pieces: LabelPiece[] = [];
  for (const word of text.split(/\s+/).filter(Boolean)) {
    hyphenParts(word).forEach((part, i) => pieces.push({ text: part, spaceBefore: i === 0 && pieces.length > 0 }));
  }
  return pieces;
}

/** Pieces joined into one line's words: a space before a word, none after a hyphen. */
function joinPieces(pieces: LabelPiece[]): string {
  return pieces.map((p, i) => (i > 0 && p.spaceBefore ? " " : "") + p.text).join("");
}

/** The count under the name: its 10px line and the 2px gap above it. */
const COUNT_LINE_PX = 15;
/** The ring and a hair of air inside the circle. */
const BUBBLE_INSET_PX = 3;

/**
 * How wide line `index` of an `n`-line name may be inside a bubble of radius
 * `r`: the circle's chord at that line's top (the name and the count sit as
 * one block in the middle, so the first line is where the circle is
 * narrowest).
 */
export function lineRoom(r: number, px: number, n: number, index: number): number {
  const lineHeight = px * 1.1;
  const top = (n * lineHeight + COUNT_LINE_PX) / 2 - index * lineHeight - px * 0.15;
  const inner = r - BUBBLE_INSET_PX;
  const d = Math.max(0, top);
  return d >= inner ? 0 : 2 * Math.sqrt(inner * inner - d * d);
}

/**
 * `text` at `px` as the lines to draw: one line if it fits, else two, broken
 * at the word (or hyphen) that leaves the most room. Each line must sit inside
 * the circle at its own height and inside the button's content box `width`.
 * Breaks are chosen against the circle, not the box, so a name that fits whole
 * on two lines is never shortened. Null when neither fits.
 */
export function labelLayout(text: string, px: number, width: number, r: number): string[] | null {
  const pieces = labelPieces(text);
  if (pieces.length === 0) return null;
  const share = (line: string, n: number, i: number) => (labelEm(line) * px) / Math.min(width, lineRoom(r, px, n, i) * LABEL_FIT_SLACK);
  const one = joinPieces(pieces);
  if (share(one, 1, 0) <= 1) return [one];
  let best: string[] | null = null;
  let bestShare = Infinity;
  for (let k = 1; k < pieces.length; k++) {
    const top = joinPieces(pieces.slice(0, k));
    const bottom = joinPieces(pieces.slice(k));
    const worst = Math.max(share(top, 2, 0), share(bottom, 2, 1));
    if (worst <= 1 && worst < bestShare) {
      best = [top, bottom];
      bestShare = worst;
    }
  }
  return best;
}

/** Short forms for words that are long in major names (the rest are cut by rule). */
const SHORT_WORDS: Record<string, string> = {
  accounting: "Acct.", administration: "Admin.", biochemistry: "Biochem.", biology: "Bio.",
  biotechnology: "Biotech.", chemistry: "Chem.", communication: "Comm.", communications: "Comm.",
  computer: "Comp.", computing: "Comp.", cybersecurity: "Cyber.", development: "Dev.",
  economics: "Econ.", education: "Ed.", engineering: "Eng.", entrepreneurship: "Entrep.",
  environmental: "Env.", informatics: "Info.", information: "Info.", international: "Intl.",
  management: "Mgmt.", mechanical: "Mech.", mathematics: "Math", neuroscience: "Neuro.",
  political: "Poli.", psychology: "Psych.", science: "Sci.", sciences: "Sci.",
  astronomy: "Astron.", astrophysics: "Astrophys.", department: "Dept.", studies: "Stud.",
  biophysics: "Biophys.", microbiology: "Microbio.", photography: "Photo.",
  sustainability: "Sustain.", technology: "Tech.",
  business: "Bus.", contemporary: "Contemp.", cytotechnology: "Cytotech.", finance: "Fin.",
  multidisciplinary: "Multidisc.", telecommunications: "Telecom.",
};

const VOWEL = /[aeiouy]/i;

/** Words that are never shortened: their short form is too hard to read ("Undec.", "Mktg."). */
const KEEP_WHOLE = new Set(["undecided", "marketing"]);

/**
 * One word's short form, keeping any brackets or trailing hyphen:
 * "Exploratory" → "Explor.". Words of six letters or fewer stay, and so do
 * the KEEP_WHOLE words. A last resort: bubbleLabelFit only asks for one
 * when the whole word can't fit at 9.5px.
 */
export function shortWord(word: string): string {
  const m = /^([^A-Za-z]*)([A-Za-z]+)([^A-Za-z]*)$/.exec(word);
  if (!m) return word;
  const [, lead, core, rest] = m;
  if (core.length <= 6 || KEEP_WHOLE.has(core.toLowerCase())) return word;
  const tail = rest.replace(/^\./, "");
  const known = SHORT_WORDS[core.toLowerCase()];
  if (known) return lead + known + tail;
  // Cut after a consonant that a vowel follows, 5 or 6 letters in, so the
  // form keeps a whole syllable ("Kines.", "Psych.", "Explor."); failing
  // that, 4 letters in; failing that, after the last consonant by the sixth.
  let cut = 0;
  for (const i of [5, 6, 4]) {
    if (!cut && !VOWEL.test(core[i - 1]) && VOWEL.test(core[i])) cut = i;
  }
  for (let i = 6; i >= 3 && !cut; i--) {
    if (!VOWEL.test(core[i - 1])) cut = i;
  }
  return `${lead}${core.slice(0, cut || 4)}.${tail}`;
}

/** The largest size from `max` down to LABEL_MIN_PX at which `text` fits, with its lines; or null. */
function fitSize(text: string, max: number, width: number, r: number): { px: number; lines: string[] } | null {
  for (let px = max; px >= LABEL_MIN_PX - 1e-9; px -= LABEL_STEP_PX) {
    const lines = labelLayout(text, px, width, r);
    if (lines) return { px: Math.round(px * 100) / 100, lines };
  }
  return null;
}

/** `text` is the label's words (full or short form); `lines` is how it is drawn, one block per line. */
export type BubbleLabel = { text: string | null; lines: string[]; width: number; fontSize: number };

/** The label for a bubble of radius `r` whose ring is `border` px (2 with a signal, else 1). */
export function bubbleLabelFit(name: string, r: number, border = 1): BubbleLabel {
  // The button's content box: its padding (4) and ring on each side.
  const width = r * 2 - 8 - border * 2;
  const max = Math.max(10, Math.min(LABEL_MAX_PX, r * 0.22));
  const full = name.trim().replace(/\s+/g, " ");
  const fullFit = full ? fitSize(full, max, width, r) : null;
  if (fullFit) return { text: full, lines: fullFit.lines, width, fontSize: fullFit.px };
  // Shorten the widest long word, then the next, until the name fits;
  // "and" becomes "&" as soon as anything is shortened.
  const words = full
    .split(" ")
    .filter(Boolean)
    .map((w) => (w.toLowerCase() === "and" ? [{ text: "&", short: true }] : hyphenParts(w).map((text) => ({ text, short: false }))));
  for (;;) {
    let widest: { text: string; short: boolean } | null = null;
    for (const part of words.flat()) {
      if (!part.short && shortWord(part.text) !== part.text && (!widest || labelEm(part.text) > labelEm(widest.text))) widest = part;
    }
    if (!widest) return { text: null, lines: [], width, fontSize: max };
    widest.text = shortWord(widest.text);
    widest.short = true;
    const text = words.map((w) => w.map((part) => part.text).join("")).join(" ");
    const fit = fitSize(text, max, width, r);
    if (fit) return { text, lines: fit.lines, width, fontSize: fit.px };
  }
}

