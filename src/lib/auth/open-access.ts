/**
 * Join first, verify later (Franky, Dec 1, 2026). An account may use Vibe when
 * it has the school email check OR `open_access`, which the server sets when
 * the account is made (POST /api/auth/start). The database has the same rule
 * in can_publish_now() and can_view_org_channel()
 * (20261201100000_join_first.sql).
 *
 * This is only "may use Vibe". The badge, and anything else that says
 * "verified", still reads `school_verified`, which only an emailed code sets.
 */
export type AccessFlags = { school_verified?: unknown; open_access?: unknown };

export function hasVibeAccess(row: AccessFlags | null | undefined): boolean {
  return row?.school_verified === true || row?.open_access === true;
}

/** The same rule as a PostgREST filter, for `.or(...)` on public.users. */
export const VIBE_ACCESS_FILTER = "school_verified.eq.true,open_access.eq.true";
