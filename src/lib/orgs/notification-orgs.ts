import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { orgAssetProxyUrl } from "@/lib/org-asset-url";

/**
 * The club an `org_invite` / `org_request_approved` / `event_cancelled` /
 * `org_join_request` notification is about, resolved for the two
 * notification readers (`/api/me/notifications`, which feeds both Otto
 * panels, and `/api/me/otto`, the phone Otto tab).
 *
 * SERVICE ROLE, ON PURPOSE. M1c (`20260916103000_org_join_policy_invites.sql`,
 * the A4 contract paragraph) kept `orgs_select` narrow, so a student invited to
 * a private or invite-only club can't read that club's row under their own
 * client. An `orgs!notifications_org_id_fkey` embed in either reader would come
 * back null for exactly the students the invite is for. So the readers select
 * the bare `org_id` and this joins the club in TypeScript, returning only the
 * three fields a notification row renders: never `hidden_at`, owner or tags.
 *
 * A club that was hidden or deleted after the notification was sent drops the
 * row (plan Q6): tapping it would only reach a 404. A failed read keeps every
 * row with `org: null`, so the panels fall back to "a club" instead of losing
 * an invite. Nothing here throws.
 *
 * A cancelled-event notice (S68, src/lib/push/event-notice.ts) renders from
 * the club, so it needs the club too, and follows the same rule: a club that
 * is admin-hidden or gone drops the notice. A club the student can't see
 * because of its audience or join policy still resolves (service role), so
 * the student who RSVP'd still reads its name.
 *
 * A join-request notice (`org_join_request`, Oct 22, 2026: "<name> asked to
 * join <club>", sent to each owner and officer, migration 20261024100000)
 * needs its club for the name and for the tap, which opens Club tools > Join
 * requests. Same rule again: a club that's hidden or gone drops it (a hidden
 * club takes no new members, and the join route refuses it anyway).
 *
 * The Dec 9, 2026 club kinds (an officer role, a verify and a verify
 * request, an event added or changed, a Board post, the two reminders) follow
 * the same rule: a hidden or deleted club drops them. A reminder or a change
 * for an event no club runs has no `org_id` and keeps `org: null`.
 *
 * The two request kinds (Dec 11, 2026: "New requests to go to <event>" to the
 * officers, "<Club> approved your request to go to <event>" to the asker)
 * follow it too: a hidden or deleted club drops them.
 *
 * The event update and the hand-over kinds (Dec 14, 2026) follow it too.
 * And, given the viewer, an offer to take over a club drops once that offer
 * no longer stands (withoutClosedOffers below).
 *
 * Only the club types are looked at. Any signed-in user can insert a
 * `mention` row for someone else, `org_id` included, so a drop keyed on
 * `org_id` alone would let them point rows at a hidden club and silently
 * empty that person's panel. Every other type gets `org: null` and is never
 * dropped, whatever its `org_id` says.
 */

export type NotificationOrg = {
  handle: string;
  name: string;
  logo_url: string | null;
};

type OrgRow = {
  id: string;
  handle: string;
  name: string;
  logo_url: string | null;
  hidden_at: string | null;
};

const CLUB_TYPES = new Set([
  "org_invite",
  "org_request_approved",
  "event_cancelled",
  "org_join_request",
  // Dec 9, 2026 (migration 20261209120000; words in src/lib/notify/notice-kinds.ts).
  "org_role_given",
  "org_verified",
  "org_verify_asked",
  "event_changed",
  "event_new",
  "board_post",
  "event_reminder_day",
  "event_reminder_hour",
  // Dec 11, 2026 (migration 20261211180000): a request to go (to officers;
  // the tap opens Club tools > Requests) and an approved one (to the asker).
  "event_request",
  "event_request_approved",
  // Dec 14, 2026: an update to the people going, and handing a club over.
  "event_update",
  "club_handover_offer",
  "club_handover_done",
  "club_handover_declined",
]);

function isClubRow(r: { type?: string }): boolean {
  return typeof r.type === "string" && CLUB_TYPES.has(r.type);
}

export async function attachNotificationOrgs<T extends { type?: string; org_id?: string | null }>(
  service: SupabaseClient,
  rawRows: T[],
  viewerId?: string,
): Promise<Array<T & { org: NotificationOrg | null }>> {
  const rows = viewerId ? await withoutClosedOffers(service, rawRows, viewerId) : rawRows;
  const withoutOrg = () => rows.map((r) => ({ ...r, org: null }));

  const ids = Array.from(
    new Set(
      rows
        .filter(isClubRow)
        .map((r) => r.org_id)
        .filter((id): id is string => typeof id === "string" && id !== ""),
    ),
  );
  if (ids.length === 0) return withoutOrg();

  let orgs: OrgRow[];
  try {
    const { data, error } = await service
      .from("orgs")
      .select("id, handle, name, logo_url, hidden_at")
      .in("id", ids);
    if (error) {
      console.error("[orgs/notification-orgs]", error);
      return withoutOrg();
    }
    orgs = (data ?? []) as OrgRow[];
  } catch (e) {
    console.error("[orgs/notification-orgs]", e);
    return withoutOrg();
  }

  const byId = new Map<string, NotificationOrg>();
  for (const o of orgs) {
    // A hidden club stays out of the map, so its rows drop with the deleted ones.
    if (o.hidden_at != null) continue;
    byId.set(o.id, {
      handle: o.handle,
      name: o.name,
      logo_url: orgAssetProxyUrl(o.handle, o.logo_url, "logo"),
    });
  }

  const out: Array<T & { org: NotificationOrg | null }> = [];
  for (const r of rows) {
    if (!isClubRow(r) || !r.org_id) {
      out.push({ ...r, org: null });
      continue;
    }
    const org = byId.get(r.org_id);
    if (!org) continue;
    out.push({ ...r, org });
  }
  return out;
}

const OFFER = "club_handover_offer";

/**
 * An offer notice ("{Club} wants you to be its owner") shows only while the
 * offer to `viewerId` stands, as its push does (src/lib/push/dispatch.ts,
 * liveOffersFor). One that ran out, or ended when either person was demoted,
 * removed or left (the offer row cascades), leads nowhere, so it drops here.
 * A failed read keeps the rows: the tap still opens Club settings.
 */
async function withoutClosedOffers<T extends { type?: string; org_id?: string | null }>(
  service: SupabaseClient,
  rows: T[],
  viewerId: string,
): Promise<T[]> {
  const ids = Array.from(new Set(rows.filter((r) => r.type === OFFER && r.org_id).map((r) => r.org_id as string)));
  if (ids.length === 0) return rows;
  try {
    const { data, error } = await service
      .from("org_handovers")
      .select("org_id")
      .eq("to_user", viewerId)
      .in("org_id", ids)
      .gt("expires_at", new Date().toISOString());
    if (error) {
      console.error("[orgs/notification-orgs offers]", error.code || "no code");
      return rows;
    }
    const live = new Set(((data ?? []) as { org_id: string }[]).map((o) => o.org_id));
    return rows.filter((r) => r.type !== OFFER || (r.org_id != null && live.has(r.org_id)));
  } catch (e) {
    console.error("[orgs/notification-orgs offers]", e instanceof Error ? e.message : "failed");
    return rows;
  }
}
