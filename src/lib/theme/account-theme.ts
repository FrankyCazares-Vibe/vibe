/**
 * The account's Light / Night / Auto pick on a new device (Dec 9, B10).
 *
 * The pick is saved twice: on the device (`localStorage.vibe_theme`, which the
 * boot script and ThemeSync read) and on the account (`otto_settings.theme`).
 * Before this, only the Settings card copied the account's pick onto a device,
 * so a new phone stayed on the default until its owner opened Settings, and
 * "Your choice ... carries to your other devices" was only true after that.
 *
 * The plan: ThemeSync asks the account once, after sign-in, when the device
 * has no pick of its own. Not wired yet: /api/me/otto/settings has no GET.
 * When it gets one, also keep a module-level "asked this tab" flag beside the
 * sessionStorage mark, so blocked storage can't ask on every navigation.
 * These are its rules, pure so node:test can load them.
 * Zero runtime imports (the theme.ts pattern): the type comes in type-only,
 * and the two path lists are spelled here.
 */

import type { ThemePref } from "./theme";

/** The read. Answers `{ ok, theme }`, theme one of the three words or null. */
export const ACCOUNT_THEME_URL = "/api/me/otto/settings";

/** sessionStorage: this tab already asked, whatever the answer. One read per tab session at most. */
export const ACCOUNT_THEME_ASKED_KEY = "vibe_theme_asked";

/**
 * Pages that never ask: the always-Night pages (NIGHT_ONLY_PATHS in theme.ts),
 * the sign-in and sign-up pages (nobody is signed in yet, or is mid-way), and
 * Settings, whose card copies the account's pick itself.
 */
const SKIP_EXACT: readonly string[] = ["/", "/waitlist", "/waitlist/confirm"];
const SKIP_PREFIX: readonly string[] = ["/auth/", "/settings"];

/** The Supabase sign-in cookie (`sb-<project>-auth-token`, or one of its `.0`/`.1` chunks). */
const SESSION_COOKIE = /(?:^|;\s*)sb-[^=;]*-auth-token(?:\.\d+)?=[^;]/;

function isPref(v: unknown): v is ThemePref {
  return v === "light" || v === "dark" || v === "system";
}

/**
 * Should this page load ask the account for its theme?
 * - Never when the device already has a pick: the device's own choice wins
 *   (it was a tap on this device, or the account's pick copied here before).
 * - Never twice in one tab session, never on the pages above, and never
 *   without the sign-in cookie (a signed-out visitor has no account to ask).
 */
export function shouldAskAccountTheme(input: {
  deviceRaw: string | null;
  pathname: string | null;
  cookie: string;
  asked: boolean;
}): boolean {
  if (isPref(input.deviceRaw)) return false;
  if (input.asked) return false;
  const path = input.pathname ?? "";
  if (!path.startsWith("/")) return false;
  if (SKIP_EXACT.includes(path)) return false;
  if (path === "/auth" || SKIP_PREFIX.some((p) => path.startsWith(p))) return false;
  return SESSION_COOKIE.test(input.cookie);
}

/**
 * The theme an answer carries, or null. Takes `{ theme }`, and the PATCH
 * answer's shape `{ settings: { theme } }` too. Anything else (a refusal, a
 * 405 from a route without the read, an account that never picked) is null,
 * and null writes nothing.
 */
export function accountThemeFrom(answer: unknown): ThemePref | null {
  if (typeof answer !== "object" || answer === null || Array.isArray(answer)) return null;
  const a = answer as Record<string, unknown>;
  if (a.ok === false) return null;
  if (isPref(a.theme)) return a.theme;
  const s = a.settings;
  if (typeof s === "object" && s !== null && !Array.isArray(s)) {
    const t = (s as Record<string, unknown>).theme;
    if (isPref(t)) return t;
  }
  return null;
}
