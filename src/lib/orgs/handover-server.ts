import "server-only";

import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";

import { HANDOVER_REFUSALS, type HandoverCode, type HandoverPerson, type HandoverRefusal, type HandoverView } from "@/lib/orgs/handover";
import { officerGate } from "@/lib/orgs/hidden-gate";
import { isOrgRole, type OrgRole } from "@/lib/orgs/join-state";

/**
 * The server half of the club hand-over (handover.ts has the words and the
 * shapes). `org_handovers` holds one offer per club, readable and writable by
 * the service role only, so every rule about who sees one is here and in the
 * two routes. Accepting is not here: `org_handover_accept` decides it in one
 * transaction.
 *
 * An offer also ends by itself in the database: its two people are foreign
 * keys to `org_members` (leaving, removal, an account or a club deleted), and
 * a trigger drops it when either one's role changes. A second trigger refuses
 * a new offer that isn't from the owner to an officer by then. A third takes
 * the officer's offer notice (and its queued push) with the offer, however it
 * ends, so nothing here deletes that notice by hand. Running out deletes
 * nothing: the readers filter by `expires_at`.
 */

export type HandoverRow = { id: string; org_id: string; from_user: string; to_user: string; expires_at: string };
export const HANDOVER_COLUMNS = "id, org_id, from_user, to_user, expires_at";

type DbError = { code?: string | null; message?: string | null } | null | undefined;

/** The table or the function isn't there: the migration is not in place yet. */
export function isHandoverMissing(error: DbError): boolean {
  return ["42P01", "PGRST205", "PGRST202", "42883"].includes(error?.code ?? "");
}

/** A deadlock or a serialization failure: nothing was written, the same tap works again. */
const isRetryable = (error: DbError) => error?.code === "40P01" || error?.code === "40001";

export function handoverRefusal(code: HandoverCode): NextResponse {
  const { status, words } = HANDOVER_REFUSALS[code];
  return NextResponse.json({ ok: false, code, error: words } satisfies HandoverRefusal, { status });
}

/** The answer to a database error: not there yet, try again, or failed. Logs its code only. */
export function handoverDbRefusal(where: string, error: DbError): NextResponse {
  if (isHandoverMissing(error)) return handoverRefusal("unavailable");
  console.error(`[orgs/[slug]/handover ${where}]`, error?.code || "no code");
  return handoverRefusal(isRetryable(error) ? "try_again" : "failed");
}

/**
 * The answer when the database won't store an offer: the club or one of the
 * two people changed after the route read them. `org_handovers_check_people`
 * says which in its message; a foreign key means one of them left.
 */
export function offerInsertRefusal(error: DbError): NextResponse {
  if (error?.code === "23503") return handoverRefusal("not_officer");
  const why = error?.code === "23514" ? /^org_handovers: (owner_only|club_hidden|not_officer)$/.exec(error.message ?? "") : null;
  return why ? handoverRefusal(why[1] as HandoverCode) : handoverDbRefusal("insert", error);
}

export type HandoverClub = { id: string; ownerId: string | null; hidden: boolean; role: OrgRole | null };

/**
 * The club and the caller's role in it. A hidden club answers 404 to anybody
 * outside it (officerGate), and nobody else is refused here: what an owner,
 * an officer or a member may do is each route's own question.
 */
export async function handoverClub(
  service: SupabaseClient,
  slug: string,
  viewerId: string,
): Promise<{ ok: true; club: HandoverClub } | { ok: false; response: NextResponse }> {
  const { data: org, error } = await service.from("orgs").select("id, owner_id, hidden_at").eq("handle", slug).maybeSingle();
  if (error) return { ok: false, response: handoverDbRefusal("club read", error) };
  if (!org) return { ok: false, response: handoverRefusal("not_found") };
  const { data: me, error: meErr } = await service
    .from("org_members")
    .select("role")
    .eq("org_id", org.id)
    .eq("user_id", viewerId)
    .maybeSingle();
  if (meErr) return { ok: false, response: handoverDbRefusal("role read", meErr) };
  const raw: unknown = me?.role;
  const role = isOrgRole(raw) ? raw : null;
  if (officerGate({ hidden: !!org.hidden_at, role, allowed: [] }) === "not_found") {
    return { ok: false, response: handoverRefusal("not_found") };
  }
  return { ok: true, club: { id: org.id as string, ownerId: (org.owner_id as string | null) ?? null, hidden: !!org.hidden_at, role } };
}

/** The club's offer while it can still be used, or null. An expired row counts as none. */
export async function liveOffer(
  service: SupabaseClient,
  orgId: string,
): Promise<{ ok: true; offer: HandoverRow | null } | { ok: false; error: DbError }> {
  const { data, error } = await service
    .from("org_handovers")
    .select(HANDOVER_COLUMNS)
    .eq("org_id", orgId)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();
  if (error) return { ok: false, error };
  return { ok: true, offer: (data as HandoverRow | null) ?? null };
}

/**
 * The offer as `viewerId` sees it: null unless they are one of its two
 * people. A failed read of the other person's name leaves it out, so the
 * card and its buttons still work.
 */
export async function offerViewFor(service: SupabaseClient, offer: HandoverRow | null, viewerId: string): Promise<HandoverView | null> {
  if (!offer || (offer.from_user !== viewerId && offer.to_user !== viewerId)) return null;
  const side = offer.from_user === viewerId ? "owner" : "officer";
  const otherId = side === "owner" ? offer.to_user : offer.from_user;
  const { data, error } = await service.from("users").select("name, handle").eq("id", otherId).maybeSingle();
  if (error) console.error("[orgs/[slug]/handover person read]", error.code || "no code");
  const text = (v: unknown) => (typeof v === "string" && v.trim() ? v : null);
  const person: HandoverPerson = { id: otherId, name: text(data?.name), handle: text(data?.handle) };
  return { id: offer.id, side, person, expires_at: offer.expires_at };
}

/**
 * End every offer made TO `userId` (each Otto row goes with its offer, in the
 * database): the first step of deleting their account, so they can't become a
 * club's owner between the clubs check and the delete. False when it couldn't
 * be done (the caller deletes nothing then); a table that isn't there has no
 * offers.
 */
export async function dropOffersTo(service: SupabaseClient, userId: string): Promise<boolean> {
  const { error } = await service.from("org_handovers").delete().eq("to_user", userId);
  if (error) {
    if (isHandoverMissing(error)) return true;
    console.error("[org handover drop offers]", error.code || "no code");
    return false;
  }
  return true;
}

/**
 * A club was just hidden: its offer goes, and that offer's Otto row with it
 * (in the database). Best effort, logged: a hidden club's offer can't be
 * accepted anyway, and the readers drop an offer row whose offer is gone.
 */
export async function endHandoverOfHiddenClub(service: SupabaseClient, orgId: string): Promise<void> {
  const { error } = await service.from("org_handovers").delete().eq("org_id", orgId);
  if (error && !isHandoverMissing(error)) console.error("[org handover end on hide]", error.code || "no code");
}

/**
 * When each club last changed owners (`orgs.owner_changed_at`), for the admin
 * clubs list: only clubs that ever did. Its own read, so the list still loads
 * before the column is there (an empty map then, as for any failed read).
 */
export async function ownerChangeDates(service: SupabaseClient): Promise<Map<string, string>> {
  const { data, error } = await service
    .from("orgs")
    .select("id, owner_changed_at")
    .not("owner_changed_at", "is", null)
    .order("owner_changed_at", { ascending: false })
    .limit(500);
  if (error) {
    if (error.code !== "42703") console.error("[admin owner changes]", error.code || "no code");
    return new Map();
  }
  return new Map(((data ?? []) as { id: string; owner_changed_at: string }[]).map((o) => [o.id, o.owner_changed_at]));
}
