/**
 * Requests to go to a "By request" event (Dec 11, 2026; design sections 2.4,
 * 3 and 7 B3): the officers' list, the two notices, and how the database's
 * answers become HTTP answers. The routes are thin around this file:
 *   PUT/DELETE /api/events/[id]/request          (the asker)
 *   GET        /api/events/[id]/requests         (the officers' list)
 *   POST       /api/events/[id]/requests/[user]  (Approve / Decline)
 *
 * THE DATABASE DECIDES. `event_request_ask` and `event_request_resolve`
 * (migration 20261211180000, service role only) hold every rule; this file
 * maps their one-word answers (`askAnswer`, `resolveAnswer`).
 *
 * NAMES STAY BEHIND THE OFFICER CHECK. The list's rows (who, status, when)
 * are read with the service role; the profiles with the OFFICER's own client
 * (critique 10), so an account users RLS hides (suspended, banned) drops out
 * instead of being shown. Anyone in a block pair with that officer is left
 * out, as the club's join requests are. The notice to officers names the
 * event, never the person (event-notice.ts: a club notice, actor never sent).
 *
 * Logs carry event and club ids and counts, never a person.
 *
 * No `server-only` and only `@/` paths the tests map, so
 * event-requests.test.ts loads it under `node --test`; nothing here makes a
 * client. insert-notice.ts loads on use (it pulls in the push sender).
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import { REQUEST_COPY } from "@/lib/events/request-copy";
import { OFFICER_ROLES } from "@/lib/orgs/join-state";
import { loadOrgSideIds } from "@/lib/orgs/org-blocks";
import { loadHiddenUsers } from "@/lib/safety/hidden-users";

const insertNotice: typeof import("@/lib/notify/insert-notice").insertNotice = async (notices, opts) =>
  (await import("@/lib/notify/insert-notice")).insertNotice(notices, opts);

// ── The database's answers, as HTTP ─────────────────────────────────────────

/** A refusal the routes send as `{ ok: false, error, code }`. */
export type Refusal = { status: number; code: string; message: string };

export type AskAnswer = { ok: true; request: "pending" | "approved" } | ({ ok: false } & Refusal);

const refuse = (status: number, code: string, message: string) => ({ ok: false as const, status, code, message });
const FAILED = refuse(500, "request_failed", "Request failed");

/** `event_request_ask`'s word → the PUT answer (contract 7.6). Anything unknown is a 500. */
export function askAnswer(word: unknown): AskAnswer {
  switch (word) {
    case "asked":
    case "already":
      return { ok: true, request: "pending" };
    case "approved":
      return { ok: true, request: "approved" };
    case "declined":
      return refuse(409, "request_declined", REQUEST_COPY.declinedRefusal);
    case "not_needed":
      return refuse(409, "request_not_needed", REQUEST_COPY.notNeeded);
    case "not_found":
      return refuse(404, "not_found", "Event not found");
    case "unavailable":
      return refuse(403, "event_unavailable", REQUEST_COPY.unavailable);
    case "ended":
      return refuse(409, "event_ended", REQUEST_COPY.ended);
    case "restricted":
      return refuse(403, "account_restricted", "Your account is restricted");
    case "terms_required":
      return refuse(403, "terms_required", "Accept the Terms to continue");
    default:
      return FAILED;
  }
}

export type ResolveAnswer = { ok: true; status: "approved" | "declined" } | ({ ok: false } & Refusal);

/** `event_request_resolve`'s word → the POST answer (contract 7.6). Anything unknown is a 500. */
export function resolveAnswer(word: unknown): ResolveAnswer {
  switch (word) {
    case "approved":
    case "declined":
      return { ok: true, status: word };
    case "not_found":
      return refuse(404, "request_not_found", REQUEST_COPY.requestGone);
    case "not_pending":
      return refuse(409, "request_not_pending", REQUEST_COPY.notPending);
    case "ended":
      return refuse(409, "event_ended", REQUEST_COPY.ended);
    case "unavailable":
      return refuse(409, "approve_unavailable", REQUEST_COPY.approveUnavailable);
    case "forbidden":
      return refuse(403, "officers_only", REQUEST_COPY.officersOnly);
    case "restricted":
      return refuse(403, "account_restricted", "Your account is restricted");
    default:
      return FAILED;
  }
}

/** The body's action, or null for anything else. */
export function requestAction(body: unknown): "approve" | "decline" | null {
  const a = body && typeof body === "object" ? (body as Record<string, unknown>).action : null;
  return a === "approve" || a === "decline" ? a : null;
}

/**
 * Does this person run the club now (its owner, or an owner/admin member)?
 * Asked with the service role; null when a read failed (the route answers
 * 500). Platform admins are not officers here: the list holds names.
 */
export async function runsClub(service: SupabaseClient, orgId: string, userId: string): Promise<boolean | null> {
  const [org, member] = await Promise.all([
    service.from("orgs").select("owner_id").eq("id", orgId).maybeSingle(),
    service
      .from("org_members")
      .select("user_id")
      .eq("org_id", orgId)
      .eq("user_id", userId)
      .in("role", [...OFFICER_ROLES])
      .maybeSingle(),
  ]);
  if (org.error || member.error) return null;
  const owner = (org.data as { owner_id?: unknown } | null)?.owner_id;
  return owner === userId || !!member.data;
}

// ── The officers' list ──────────────────────────────────────────────────────

export type EventRequestRow = {
  user_id: string;
  name: string | null;
  handle: string | null;
  avatar_url: string | null;
  major: string | null;
  year: string | null;
  asked_at: string;
  status: "pending" | "declined";
};

type RawRequest = { user_id?: unknown; status?: unknown; asked_at?: unknown };
type RawProfile = { id?: unknown; name?: unknown; handle?: unknown; avatar_url?: unknown; major?: unknown; year?: unknown };

const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
/** `users.year` may be text or a number; either reads as text. */
const yearText = (v: unknown): string | null => (typeof v === "number" ? String(v) : str(v));

/**
 * Rows → the two groups, oldest ask first. A row is left out when its person
 * is in `hidden` (a block pair with the officer) or has no readable profile
 * (users RLS hid them). Approved rows never come here (they are Going).
 */
export function shapeRequestRows(
  rows: readonly RawRequest[],
  profiles: readonly RawProfile[],
  hidden: ReadonlySet<string>,
): { waiting: EventRequestRow[]; declined: EventRequestRow[] } {
  const byId = new Map<string, RawProfile>();
  for (const p of profiles) if (typeof p.id === "string") byId.set(p.id, p);
  const out = { waiting: [] as EventRequestRow[], declined: [] as EventRequestRow[] };
  const seen = new Set<string>();
  for (const r of rows) {
    const id = str(r.user_id);
    const askedAt = str(r.asked_at);
    if (!id || !askedAt || seen.has(id) || hidden.has(id)) continue;
    if (r.status !== "pending" && r.status !== "declined") continue;
    const p = byId.get(id);
    if (!p) continue;
    seen.add(id);
    const row: EventRequestRow = {
      user_id: id,
      name: str(p.name),
      handle: str(p.handle),
      avatar_url: str(p.avatar_url),
      major: str(p.major),
      year: yearText(p.year),
      asked_at: askedAt,
      status: r.status,
    };
    (r.status === "pending" ? out.waiting : out.declined).push(row);
  }
  const oldestFirst = (a: EventRequestRow, b: EventRequestRow) =>
    Date.parse(a.asked_at) - Date.parse(b.asked_at) || a.user_id.localeCompare(b.user_id);
  out.waiting.sort(oldestFirst);
  out.declined.sort(oldestFirst);
  return out;
}

const ROWS_MAX = 500;
const IDS_PER_READ = 100;

/**
 * The officers' list for one event (contract 7.6, REVISED): rows with the
 * service role, profiles with the officer's own client (RLS-hidden accounts
 * drop), block pairs with that officer left out. The caller has already
 * checked that `officerId` runs the event's club. `{ ok: false }` on any
 * failed read (the route answers 500, never a partial list).
 */
export async function loadEventRequests(
  service: SupabaseClient,
  viewerClient: SupabaseClient,
  eventId: string,
  officerId: string,
): Promise<{ ok: true; waiting: EventRequestRow[]; declined: EventRequestRow[] } | { ok: false }> {
  try {
    const [rowsRes, hiddenRes] = await Promise.all([
      service
        .from("event_requests")
        .select("user_id, status, asked_at")
        .eq("event_id", eventId)
        .in("status", ["pending", "declined"])
        .order("asked_at", { ascending: true })
        .limit(ROWS_MAX),
      loadHiddenUsers(viewerClient, officerId),
    ]);
    if (rowsRes.error || !hiddenRes.ok) {
      console.error("[events requests list]", { eventId, code: rowsRes.error?.code ?? "blocks" });
      return { ok: false };
    }
    const rows = (rowsRes.data ?? []) as RawRequest[];
    const ids = [...new Set(rows.map((r) => str(r.user_id)).filter((id): id is string => !!id))];
    const profiles: RawProfile[] = [];
    for (let i = 0; i < ids.length; i += IDS_PER_READ) {
      const res = await viewerClient
        .from("users")
        .select("id, name, handle, avatar_url, major, year")
        .in("id", ids.slice(i, i + IDS_PER_READ));
      if (res.error) {
        console.error("[events requests profiles]", { eventId, code: res.error.code });
        return { ok: false };
      }
      profiles.push(...((res.data ?? []) as RawProfile[]));
    }
    return { ok: true, ...shapeRequestRows(rows, profiles, hiddenRes.hidden.blocked) };
  } catch (err) {
    console.error("[events requests list]", { eventId, error: err instanceof Error ? err.name : "unknown" });
    return { ok: false };
  }
}

// ── The two notices (design section 3) ──────────────────────────────────────

/**
 * Who hears "New requests to go" (3.1): the club's owner and officers, minus
 * the asker, anyone in a block pair with the asker, anyone restricted, and
 * anyone who already holds an UNREAD notice for this event (one row until
 * they open it, however many ask).
 */
export function planOfficerRequestNotices(input: {
  officers: readonly string[];
  askerId: string;
  blocked: ReadonlySet<string>;
  restricted: ReadonlySet<string>;
  unread: ReadonlySet<string>;
}): string[] {
  const asker = input.askerId.toLowerCase();
  const out = new Set<string>();
  for (const raw of input.officers) {
    const id = raw.toLowerCase();
    if (id === asker || input.blocked.has(id) || input.restricted.has(id) || input.unread.has(id)) continue;
    out.add(id);
  }
  return [...out];
}

type Rows = { data: unknown; error: { code?: string } | null };

/** Lower-cased ids from one column of a read; null when it failed. */
async function idsOf(read: PromiseLike<Rows>, column: string): Promise<Set<string> | null> {
  const res = await read;
  if (res.error) return null;
  const out = new Set<string>();
  for (const row of (res.data ?? []) as Record<string, unknown>[]) {
    const v = row[column];
    if (typeof v === "string") out.add(v.toLowerCase());
  }
  return out;
}

/**
 * The "New requests to go" notice, after `event_request_ask` answered
 * "asked". Best-effort: never throws; a failed read sends nothing (a missed
 * notice beats one to someone the asker blocked). The list itself is always
 * there on the tools page.
 */
export async function notifyOfficersOfEventRequest(
  service: SupabaseClient,
  input: { eventId: string; orgId: string; askerId: string; eventTitle: string | null; eventStartsAt: string | null },
): Promise<void> {
  try {
    const side = await loadOrgSideIds(service, input.orgId, input.askerId);
    if (!side.ok) {
      console.error("[events request notice] officers", { orgId: input.orgId });
      return;
    }
    if (side.ids.length === 0) return;
    const officers = side.ids;
    const nowIso = new Date().toISOString();
    const [byAsker, ofAsker, restricted, unread] = await Promise.all([
      idsOf(service.from("blocks").select("blocked_id").eq("blocker_id", input.askerId).in("blocked_id", officers), "blocked_id"),
      idsOf(service.from("blocks").select("blocker_id").eq("blocked_id", input.askerId).in("blocker_id", officers), "blocker_id"),
      idsOf(
        service
          .from("account_restrictions")
          .select("user_id")
          .in("user_id", officers)
          .is("lifted_at", null)
          .lte("starts_at", nowIso)
          .or(`ends_at.is.null,ends_at.gt.${nowIso}`),
        "user_id",
      ),
      idsOf(
        service
          .from("notifications")
          .select("user_id")
          .eq("type", "event_request")
          .eq("event_id", input.eventId)
          .is("read_at", null)
          .in("user_id", officers),
        "user_id",
      ),
    ]);
    if (!byAsker || !ofAsker || !restricted || !unread) {
      console.error("[events request notice] reads", { eventId: input.eventId });
      return;
    }
    const to = planOfficerRequestNotices({
      officers,
      askerId: input.askerId,
      blocked: new Set([...byAsker, ...ofAsker]),
      restricted,
      unread,
    });
    if (to.length === 0) return;
    const res = await insertNotice(
      to.map((userId) => ({
        userId,
        type: "event_request" as const,
        actorId: input.askerId,
        orgId: input.orgId,
        eventId: input.eventId,
        eventTitle: input.eventTitle,
        eventStartsAt: input.eventStartsAt,
      })),
      { service },
    );
    if (!res.ok) console.error("[events request notice] insert", { eventId: input.eventId, count: to.length });
  } catch (err) {
    console.error("[events request notice]", { eventId: input.eventId, error: err instanceof Error ? err.name : "unknown" });
  }
}

/**
 * "You're in" (3.2) to each approved asker, from the officer who approved
 * (or flipped the event open). Decline sends nothing. The push drain checks
 * again that each person may still go (club-kind-decision.ts). Never throws.
 */
export async function notifyApproved(
  service: SupabaseClient,
  input: {
    eventId: string;
    orgId: string;
    officerId: string;
    userIds: readonly string[];
    eventTitle: string | null;
    eventStartsAt: string | null;
  },
): Promise<{ notified: number }> {
  const officer = input.officerId.toLowerCase();
  const to = [...new Set(input.userIds.filter((id) => typeof id === "string" && id).map((id) => id.toLowerCase()))].filter(
    (id) => id !== officer,
  );
  if (to.length === 0) return { notified: 0 };
  try {
    const res = await insertNotice(
      to.map((userId) => ({
        userId,
        type: "event_request_approved" as const,
        actorId: input.officerId,
        orgId: input.orgId,
        eventId: input.eventId,
        eventTitle: input.eventTitle,
        eventStartsAt: input.eventStartsAt,
      })),
      { service },
    );
    if (!res.ok) console.error("[events approved notice]", { eventId: input.eventId, count: to.length });
    return { notified: res.ok ? res.inserted : 0 };
  } catch (err) {
    console.error("[events approved notice]", { eventId: input.eventId, error: err instanceof Error ? err.name : "unknown" });
    return { notified: 0 };
  }
}
