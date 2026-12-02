import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Old @usernames wait 90 days before someone else can take them (Dec 2026,
 * the same for everyone). The database keeps the holds in a private table,
 * `public.username_holds` (migration 20261202120000_safety_rules.sql), and
 * makes them itself:
 *   - when an account changes its username after setup, the old one is held
 *     for that account;
 *   - when an account is deleted, its username is held for nobody.
 * A banned account keeps its username, so nobody can take it either; once
 * that account is deleted, the 90 days start.
 *
 * The person a username is held for can take it back at any time. Automatic
 * `u` + 32 hex usernames are never held. A held username reads as "Taken",
 * exactly like one in use: the hold's date and owner are never shown.
 *
 * The database refuses a held username on every path (unique_violation,
 * 23505), so these helpers are for a clean answer before the write, not the
 * only lock. Service role only: the table has no grant for any browser role.
 */

/** How long a username is held. The database's own number is the same. */
export const HANDLE_HOLD_DAYS = 90;

export type HandleAvailability = "available" | "taken" | "failed";

/**
 * Is `handle` held for someone other than `userId` right now? `userId` null
 * (a sign-up, with no account yet) means held for anyone. "failed" when the
 * table couldn't be read: callers refuse rather than guess.
 */
export async function handleHeldForSomeoneElse(
  service: SupabaseClient,
  handle: string,
  userId: string | null,
): Promise<boolean | "failed"> {
  const { data, error } = await service
    .from("username_holds")
    .select("user_id")
    .eq("handle", handle)
    .gt("held_until", new Date().toISOString())
    .maybeSingle();
  if (error) {
    console.error("[handle-hold] read", error.code ?? "");
    return "failed";
  }
  if (!data) return false;
  const holder = (data as { user_id: string | null }).user_id;
  return holder === null || holder !== userId;
}

/**
 * May `userId` (null for a sign-up) take `handle`: nobody else has it and it
 * isn't held for someone else? The format and reserved rules are
 * `validateHandle`'s; this is only the database side.
 *
 * FOR POST /api/auth/start: call `handleAvailability(admin, handle, null)` in
 * place of its own users.handle read, and answer "taken" with its
 * username_taken refusal.
 */
export async function handleAvailability(
  service: SupabaseClient,
  handle: string,
  userId: string | null,
): Promise<HandleAvailability> {
  const [owner, held] = await Promise.all([
    service.from("users").select("id").eq("handle", handle).limit(1),
    handleHeldForSomeoneElse(service, handle, userId),
  ]);
  if (owner.error) {
    console.error("[handle-hold] owner read", owner.error.code ?? "");
    return "failed";
  }
  if (held === "failed") return "failed";
  const ownerId = (owner.data ?? [])[0]?.id as string | undefined;
  if (ownerId && ownerId !== userId) return "taken";
  if (held) return "taken";
  return "available";
}

/** Is this write error the database refusing a taken or held username? */
export function isHandleTakenError(error: { code?: string | null; message?: string | null } | null | undefined): boolean {
  if (!error) return false;
  return error.code === "23505" || /duplicate key|unique constraint|username_held/i.test(error.message ?? "");
}

/** The purge gives up after this, so it can't hold the cron to its maxDuration. */
const PURGE_TIMEOUT_MS = 10_000;

/**
 * For the daily purge (GET /api/cron/waitlist-purge): deletes the holds whose
 * 90 days are over (held_until before now), and only those. Answers how many
 * went, or null when it failed or the table isn't there yet (before
 * 20261202120000 is applied). Never throws, and never reads a username: the
 * answer is a count.
 */
export async function purgeExpiredHandleHolds(service: SupabaseClient): Promise<number | null> {
  try {
    const { count, error } = await service
      .from("username_holds")
      .delete({ count: "exact" })
      .lt("held_until", new Date().toISOString())
      .abortSignal(AbortSignal.timeout(PURGE_TIMEOUT_MS));
    if (error) {
      if (error.code === "PGRST205" || error.code === "42P01") {
        console.warn("[handle-hold] purge skipped: no holds table yet");
      } else {
        console.error("[handle-hold] purge", error.code || "no code", error.message.slice(0, 120));
      }
      return null;
    }
    return typeof count === "number" ? count : null;
  } catch (err) {
    console.error("[handle-hold] purge", err instanceof Error ? err.message.slice(0, 120) : "failed");
    return null;
  }
}
