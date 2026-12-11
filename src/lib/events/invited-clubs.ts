import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { INVITED_CLUBS_MAX } from "./admission";
import type { InvitedClubCard } from "./event-item";

/**
 * The clubs an event invites (Dec 11, 2026; "Clubs you invite", design 1.3
 * and 2.6). `event_invited_clubs` has no browser grant at all: which clubs
 * are invited never reaches a browser role directly, so every read and write
 * here is the SERVICE role, after the route checked who is asking.
 *
 * Rules the routes enforce (the table only stores the pairs): 1 to 10
 * clubs, each one checked (verified), not hidden, not the host, and on the
 * host club's campus (the Indianapolis campus is shared by IU Indy and
 * Purdue Indy, so two clubs there can always invite each other).
 *
 * Logs carry codes and counts, never a person.
 */

/** Ids per `in (...)` filter: the request line stays short. */
const IDS_PER_REQUEST = 100;

function chunks<T>(list: readonly T[], size = IDS_PER_REQUEST): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/**
 * May the host invite these clubs? `ids` were already checked as 1..10
 * uuids by validate.ts; this reads the clubs. Codes: invalid_invited (none,
 * or more than 10), invited_unavailable (a club that doesn't exist, isn't
 * checked, is hidden, is the host, or sits on another campus),
 * request_failed (a read failed).
 */
export async function checkInvitedClubs(
  service: SupabaseClient,
  input: { hostOrgId: string; ids: readonly string[] },
): Promise<{ ok: true; ids: string[] } | { ok: false; code: "invalid_invited" | "invited_unavailable" | "request_failed" }> {
  const ids = [...new Set(input.ids.map((id) => id.toLowerCase()))];
  if (ids.length < 1 || ids.length > INVITED_CLUBS_MAX) return { ok: false, code: "invalid_invited" };
  const host = input.hostOrgId.toLowerCase();
  if (ids.includes(host)) return { ok: false, code: "invited_unavailable" };
  const [hostRes, clubsRes] = await Promise.all([
    service.from("orgs").select("id,campus_id").eq("id", host).maybeSingle(),
    service.from("orgs").select("id,campus_id,verified,hidden_at").in("id", ids),
  ]);
  if (hostRes.error || clubsRes.error) {
    console.error("[events invited clubs check]", { code: (hostRes.error ?? clubsRes.error)?.code });
    return { ok: false, code: "request_failed" };
  }
  if (!hostRes.data) return { ok: false, code: "invited_unavailable" };
  const hostCampus = (hostRes.data as { campus_id?: string | null }).campus_id ?? null;
  const rows = (clubsRes.data ?? []) as { id: string; campus_id: string | null; verified: boolean | null; hidden_at: string | null }[];
  if (rows.length !== ids.length) return { ok: false, code: "invited_unavailable" };
  for (const club of rows) {
    if (club.verified !== true || club.hidden_at || !hostCampus || club.campus_id !== hostCampus) {
      return { ok: false, code: "invited_unavailable" };
    }
  }
  return { ok: true, ids };
}

/**
 * Makes the event's invite list exactly `ids` (a set: rows not in it come
 * off, missing ones go in). `removed` / `added` say what changed, so PATCH
 * knows when the list shrank (then RSVPs and requests of people now outside
 * come off). `ids` = [] clears the list (the event is no longer invited-only).
 */
export async function writeInvitedClubs(
  service: SupabaseClient,
  eventId: string,
  ids: readonly string[],
): Promise<{ ok: true; added: string[]; removed: string[] } | { ok: false }> {
  const want = [...new Set(ids.map((id) => id.toLowerCase()))];
  const have = await invitedOrgIdsOf(service, eventId);
  if (!have) return { ok: false };
  const removed = have.filter((id) => !want.includes(id));
  const added = want.filter((id) => !have.includes(id));
  if (removed.length > 0) {
    const { error } = await service.from("event_invited_clubs").delete().eq("event_id", eventId).in("org_id", removed);
    if (error) {
      console.error("[events invited clubs remove]", { eventId, code: error.code });
      return { ok: false };
    }
  }
  if (added.length > 0) {
    const { error } = await service
      .from("event_invited_clubs")
      .upsert(
        added.map((org_id) => ({ event_id: eventId, org_id })),
        { onConflict: "event_id,org_id", ignoreDuplicates: true },
      );
    if (error) {
      console.error("[events invited clubs add]", { eventId, code: error.code });
      return { ok: false };
    }
  }
  return { ok: true, added, removed };
}

/** The event's invited club ids; null when the read failed. */
export async function invitedOrgIdsOf(service: SupabaseClient, eventId: string): Promise<string[] | null> {
  const { data, error } = await service
    .from("event_invited_clubs")
    .select("org_id")
    .eq("event_id", eventId)
    .limit(INVITED_CLUBS_MAX * 10);
  if (error) {
    console.error("[events invited clubs read]", { eventId, code: error.code });
    return null;
  }
  return ((data ?? []) as { org_id?: unknown }[])
    .map((r) => r.org_id)
    .filter((id): id is string => typeof id === "string");
}

/**
 * Each event's invited clubs as {id, name, handle}, by name: for the
 * event's officers only (the route decides). Events with none are absent.
 * A failed read is logged and answers null, so the payload can say "list
 * unknown" (`invited_clubs: null`) and the composer never mistakes it for an
 * empty list (the list itself stays up).
 */
export async function loadInvitedClubs(
  service: SupabaseClient,
  eventIds: readonly string[],
): Promise<Map<string, InvitedClubCard[]> | null> {
  const out = new Map<string, InvitedClubCard[]>();
  if (eventIds.length === 0) return out;
  const pairs: { event_id: string; org_id: string }[] = [];
  for (const part of chunks(eventIds)) {
    const { data, error } = await service.from("event_invited_clubs").select("event_id,org_id").in("event_id", part);
    if (error) {
      console.error("[events invited clubs list]", { code: error.code });
      return null;
    }
    pairs.push(...((data ?? []) as { event_id: string; org_id: string }[]));
  }
  const orgIds = [...new Set(pairs.map((p) => p.org_id))];
  const cards = new Map<string, InvitedClubCard>();
  for (const part of chunks(orgIds)) {
    const { data, error } = await service.from("orgs").select("id,name,handle").in("id", part);
    if (error) {
      console.error("[events invited clubs names]", { code: error.code });
      return null;
    }
    for (const o of (data ?? []) as InvitedClubCard[]) cards.set(o.id, { id: o.id, name: o.name, handle: o.handle });
  }
  for (const p of pairs) {
    const card = cards.get(p.org_id);
    if (!card) continue;
    out.set(p.event_id, [...(out.get(p.event_id) ?? []), card]);
  }
  for (const list of out.values()) list.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

/**
 * Of `eventIds`, the ones that invite a club `userId` is a member of (any
 * role), for "Your club is invited". Null when a read failed.
 */
export async function viewerInvitedEventIds(
  service: SupabaseClient,
  userId: string,
  eventIds: readonly string[],
): Promise<Set<string> | null> {
  const out = new Set<string>();
  if (eventIds.length === 0) return out;
  const pairs: { event_id: string; org_id: string }[] = [];
  for (const part of chunks(eventIds)) {
    const { data, error } = await service.from("event_invited_clubs").select("event_id,org_id").in("event_id", part);
    if (error) {
      console.error("[events invited clubs viewer]", { code: error.code });
      return null;
    }
    pairs.push(...((data ?? []) as { event_id: string; org_id: string }[]));
  }
  if (pairs.length === 0) return out;
  const orgIds = [...new Set(pairs.map((p) => p.org_id))];
  const mine = new Set<string>();
  for (const part of chunks(orgIds)) {
    const { data, error } = await service.from("org_members").select("org_id").eq("user_id", userId).in("org_id", part);
    if (error) {
      console.error("[events invited clubs viewer membership]", { code: error.code });
      return null;
    }
    for (const r of (data ?? []) as { org_id?: unknown }[]) if (typeof r.org_id === "string") mine.add(r.org_id);
  }
  for (const p of pairs) if (mine.has(p.org_id)) out.add(p.event_id);
  return out;
}
