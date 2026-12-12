/**
 * Login ?next= is preserved for deep links (e.g. /messages). Generic shell entry
 * points like /feed should not override getPostLoginDestination (profile vs onboarding).
 */
const LOGIN_NEXT_OVERRIDES_SMART_ROUTING = new Set(["/feed", "/campus"]);

/** After school verify email link — only these paths may be requested (open redirect guard). */
const SCHOOL_VERIFY_NEXT_ALLOWLIST = new Set([
  "/onboarding",
  "/profile",
  "/auth/school-email",
]);

/**
 * Single open-redirect gate shared by every `next`-style param.
 *
 * Accepts only a same-origin relative path: a single leading `/`, not
 * protocol-relative (`//host` or `/\host` — browsers treat a backslash as a
 * slash), no backslashes anywhere, no whitespace or control characters, and
 * the URL parser must agree it stays on the base origin.
 */
export function isSafeRelativePath(
  next: string | null | undefined,
): next is string {
  if (typeof next !== "string" || next.length === 0) return false;
  if (next[0] !== "/") return false;
  if (next[1] === "/" || next[1] === "\\") return false;
  if (next.includes("\\")) return false;
  if (/[\s\x00-\x1f\x7f]/.test(next)) return false;
  try {
    return new URL(next, "https://x.invalid").origin === "https://x.invalid";
  } catch {
    return false;
  }
}

export function sanitizeLoginNextParam(next: string | null): string | null {
  if (!isSafeRelativePath(next)) return null;
  const pathOnly = next.split("?")[0] ?? "";
  if (LOGIN_NEXT_OVERRIDES_SMART_ROUTING.has(pathOnly)) return null;
  return next;
}

/** Path only (no untrusted query) for the `next` param on /auth/verify-school links. */
export function sanitizeSchoolVerifyNextParam(next: string | null): string | null {
  if (!isSafeRelativePath(next)) return null;
  const pathOnly = next.split("?")[0] ?? "";
  if (!SCHOOL_VERIFY_NEXT_ALLOWLIST.has(pathOnly)) return null;
  return pathOnly;
}

/** The longest return address any hop carries. Longer is refused, not cut. */
export const RETURN_TO_MAX = 512;

/**
 * Paths a new person must never be sent back to: they are the sign-up path
 * itself (a loop), a one-time club link, an API answer, or the waitlist.
 * Matched on the decoded, lower-cased path, the path itself or anything under it.
 */
const RETURN_TO_REFUSED_ROOTS = ["/auth", "/onboarding", "/c", "/api", "/waitlist"];

/**
 * The stricter gate for the address a new person comes back to after sign-up
 * and onboarding (`next` on /auth/signup, /onboarding, and the finish POST's
 * `return_to`). It is `isSafeRelativePath` plus: at most RETURN_TO_MAX
 * characters, no loop back into /auth, /onboarding, /c, /api or /waitlist,
 * and not bare /campus or /feed (those get the default, with `welcome=1`).
 */
export function sanitizeReturnTo(raw: string | null | undefined): string | null {
  if (typeof raw !== "string" || raw.length > RETURN_TO_MAX) return null;
  if (!isSafeRelativePath(raw)) return null;
  let path: string;
  try {
    // The URL parser folds dot segments (`/x/../auth`); decoding catches `/%61uth`.
    path = decodeURIComponent(new URL(raw, "https://x.invalid").pathname).toLowerCase();
  } catch {
    return null;
  }
  // An encoded `//` or backslash at the start (`/%2F%2Fevil.com`) is refused
  // outright: it can only be a trick, and some hop may fold it back to `//`.
  if (/^\/[\/\\]/.test(path) || path.includes("\\")) return null;
  // Runs of slashes squeezed to one: Next answers `//c/x` with a 308 to `/c/x`,
  // so `/x/..//c/x` must be caught like `/c/x` (same as routedPath).
  path = path.replace(/\/{2,}/g, "/");
  if (path.length > 1) path = path.replace(/\/+$/, "");
  for (const root of RETURN_TO_REFUSED_ROOTS) {
    if (path === root || path.startsWith(`${root}/`)) return null;
  }
  if (LOGIN_NEXT_OVERRIDES_SMART_ROUTING.has(path)) return null;
  return raw;
}

/**
 * `path` with `next=<returnTo>` added (`?` or `&`), or `path` unchanged when
 * `returnTo` doesn't pass sanitizeReturnTo. Every new-person link is built
 * with this, so no hop can forward an unsafe value even if handed one.
 */
export function withReturnTo(path: string, returnTo: string | null | undefined): string {
  const safe = sanitizeReturnTo(returnTo);
  if (!safe) return path;
  return `${path}${path.includes("?") ? "&" : "?"}next=${encodeURIComponent(safe)}`;
}

/**
 * Which "you'll come right back" banner the login page shows for its `next`:
 * the door's check-in page, or a shared event on a club page. The words stay
 * in the page.
 */
export function loginReturnBanner(next: string | null): "checkin" | "event" | null {
  const safe = sanitizeReturnTo(next);
  if (!safe) return null;
  const url = new URL(safe, "https://x.invalid");
  if (url.pathname.startsWith("/campus/checkin/") && url.pathname.length > "/campus/checkin/".length) return "checkin";
  if (url.pathname.startsWith("/orgs/") && url.searchParams.get("event")) return "event";
  return null;
}
