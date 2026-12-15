/**
 * The notices for handing a club to one of its officers (Dec 14, 2026;
 * handoffs/2026-12-14-event-updates-and-handover/SPEC.md, section B).
 *
 *   offer    → the officer asked: "{Club} wants you to be its owner"
 *   done     → the old owner:     "{Club} has a new owner"
 *   declined → the owner:         "Your officer said no to taking over {Club}"
 *
 * They name the club, never a person: `actorId` fills a NOT NULL column and is
 * never sent or shown (event-notice.ts). However an offer ends (called off,
 * declined, accepted, a role change, leaving, the club hidden or deleted, an
 * account deleted), the database takes the offer's notice with it
 * (org_handovers_drop_offer_notice, 20261215100000); its queued push goes with
 * it. Running out deletes nothing; the readers filter by `expires_at`.
 *
 * Neither function throws, and neither fails the action that called it: the
 * hand-over already happened (or didn't) in the database. Logs carry the club
 * and the kind, never a person.
 *
 * No `server-only`, so handover-notices.test.ts loads it under `node --test`;
 * nothing here makes a client. insert-notice.ts loads on use (it pulls in the
 * push sender).
 */

import type { SupabaseClient } from "@supabase/supabase-js";

const TYPE_OF = {
  offer: "club_handover_offer",
  done: "club_handover_done",
  declined: "club_handover_declined",
} as const;

export type HandoverNoticeKind = keyof typeof TYPE_OF;

const errorName = (err: unknown) => (err instanceof Error ? err.name : "unknown");

/**
 * Tell the other side. A new offer first clears any offer notice the club
 * still has: the database took each one with its offer, but a notice written
 * just after its offer ended (a role change while the route ran) has no offer
 * left to take it. Call it from a route handler: it schedules the push after
 * the response.
 */
export async function sendHandoverNotice(
  service: SupabaseClient,
  input: { kind: HandoverNoticeKind; orgId: string; toUserId: string; actorId: string },
): Promise<void> {
  try {
    if (input.kind === "offer") await dropHandoverOffer(service, { orgId: input.orgId });
    const { insertNotice } = await import("@/lib/notify/insert-notice");
    const res = await insertNotice(
      { userId: input.toUserId, type: TYPE_OF[input.kind], actorId: input.actorId, orgId: input.orgId },
      { service },
    );
    if (!res.ok) console.error("[orgs handover notice]", { orgId: input.orgId, kind: input.kind, reason: res.reason });
  } catch (err) {
    console.error("[orgs handover notice]", { orgId: input.orgId, kind: input.kind, error: errorName(err) });
  }
}

/**
 * Take away the club's offer notice, read or not: every one, or one person's
 * with `userId`. The routes don't call it when an offer ends (the database
 * does that); sendHandoverNotice uses it to sweep a stray one first.
 */
export async function dropHandoverOffer(
  service: SupabaseClient,
  input: { orgId: string; userId?: string | null },
): Promise<void> {
  try {
    let query = service.from("notifications").delete().eq("type", TYPE_OF.offer).eq("org_id", input.orgId);
    if (input.userId) query = query.eq("user_id", input.userId);
    const { error } = await query;
    if (error) console.error("[orgs handover notice] drop", { orgId: input.orgId, code: error.code });
  } catch (err) {
    console.error("[orgs handover notice] drop", { orgId: input.orgId, error: errorName(err) });
  }
}
