"use client";

import { useCallback, useRef, useState } from "react";

import type { OttoFailedSection, OttoPayload } from "@/app/api/me/otto/route";
import { deskClubParam } from "@/components/mobile/use-otto-desk";
import { requestRefusal } from "@/components/orgs/tools/member-rules";
import { vibeRequest } from "@/lib/feedback/request";
import { toast } from "@/lib/feedback/toast";
import { deskFx } from "@/lib/motion/feedback";
import type { DeskItem, DeskModel } from "@/lib/otto/desk";
import { DESK_AS_EVENT, samePick, writeDeskAs } from "@/lib/otto/desk-as";

/**
 * The computer desk's live state (Wave 2A, Nov 10, 2026): the desk model from
 * `/api/me/otto`, which club it acts as (`?club=`), and the three things a
 * person can do on it today. Each one goes through a route that already
 * exists, and the desk is read again afterwards, so every count on it stays
 * the server's (desk.ts builds "member N" for whoever is accepted next).
 *
 * - Accept a join request: POST /api/orgs/<club>/requests/<id> (approve).
 * - Mark a reminder done: POST /api/me/otto/reminders/<id>/act.
 * - A new reminder from the ask bar: the bar saves it, then `reload`.
 *
 * Nothing here sends anything on its own.
 */

/** "me" (the officer's own desk), a club handle, or null (the server's default). */
export type DeskClubParam = string | null;

const COPY = Object.freeze({
  loadFailed: "Couldn't load your desk.",
  acceptFailed: "Couldn't accept that request.",
  accepted: "Accepted. They're a member now.",
  doneFailed: "Couldn't mark that reminder done.",
});

/**
 * Told when the pick on this device changes (detail: the new `?club=`), so a
 * side panel open beside the desk follows it (OttoSidePanel.tsx). The store
 * and its writer live in src/lib/otto/desk-as.ts (Dec 11, 2026).
 */
export { DESK_AS_EVENT };

function payloadUrl(club: DeskClubParam): string {
  return club ? `/api/me/otto?club=${encodeURIComponent(club)}` : "/api/me/otto";
}

/** ready[0] alone carries the coral `primary`, as buildDesk does, after a row leaves. */
function withPrimary(ready: DeskItem[]): DeskItem[] {
  return ready.map((item, i) => {
    const { primary: _drop, ...rest } = item;
    void _drop;
    return i === 0 && rest.verb ? { ...rest, primary: true as const } : rest;
  });
}

function withoutItem(desk: DeskModel, id: string): DeskModel {
  const drop = (list: DeskItem[]) => list.filter((i) => i.id !== id);
  return { ...desk, ready: withPrimary(drop(desk.ready)), scheduled: drop(desk.scheduled) };
}

/** `initial`: only its desk and failed reads are used (the side panel starts with neither, Wave 2B). */
export function useOttoDesk(initial: Pick<OttoPayload, "desk" | "failed">, initialClub: DeskClubParam) {
  const [desk, setDesk] = useState<DeskModel | null>(initial.desk ?? null);
  // The route's reads that failed: a pile they feed says so, not "nothing here".
  const [failed, setFailed] = useState<OttoFailedSection[]>(initial.failed ?? []);
  // Seeded from the desk the server drew, not the one asked for: a stale or
  // missing `?club=` must not make the first Accept or save re-ask the
  // server to choose again (review, Dec 11). The side panel starts with no desk.
  const [club, setClub] = useState<DeskClubParam>(() => (initial.desk ? deskClubParam(initial.desk) : initialClub));
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  // Only the newest read may land: a slow answer for the club you left must
  // not paint over the club you picked.
  const seq = useRef(0);
  // `want`: the desk asked for last (set as each read starts), so the read
  // after an Accept, Done or saved reminder asks for the newest pick, not the
  // desk the action began on. `shown`: the desk on screen, `want`'s fallback
  // when a read fails. `pending`: an Acting as pick, saved once a read lands
  // on its desk, whichever read that is (review, Dec 12).
  const want = useRef<DeskClubParam>(club);
  const shown = useRef<DeskClubParam>(club);
  const pending = useRef<string | null>(null);

  /** `quiet`: no toast on a failure (the side panel shows its own failure card, Wave 2B). */
  const load = useCallback(async (next: DeskClubParam, opts?: { quiet?: boolean }): Promise<boolean> => {
    const n = ++seq.current;
    want.current = next;
    setLoading(true);
    const quiet = opts?.quiet === true;
    const r = await vibeRequest<OttoPayload>(payloadUrl(next), { failure: COPY.loadFailed, quiet });
    if (n !== seq.current) return false;
    setLoading(false);
    const fail = (): false => {
      want.current = shown.current;
      if (samePick(pending.current, next)) pending.current = null;
      return false;
    };
    if (!r.ok) return fail();
    setFailed(r.data.failed ?? []);
    if (!r.data.desk) {
      if (!quiet) toast({ message: COPY.loadFailed, tone: "error" });
      return fail();
    }
    setDesk(r.data.desk);
    shown.current = want.current = deskClubParam(r.data.desk);
    if (pending.current && samePick(pending.current, shown.current)) {
      writeDeskAs(pending.current);
      pending.current = null;
    }
    // The desk shown, not the one asked for: a read with no `?club=` gets the
    // server's default, and the reads after Accept or Done must keep that
    // desk rather than ask the server to choose again (the phone does too).
    setClub(deskClubParam(r.data.desk));
    return true;
  }, []);

  const reload = useCallback(() => load(want.current), [load]);

  /** Drop any read on its way: its answer won't land (the desk follows a newer pick). */
  const cancel = useCallback(() => {
    seq.current += 1;
    want.current = shown.current;
    pending.current = null;
    setLoading(false);
  }, []);

  /** Forget the desk shown, so a panel reopening for another club shows "opening…", not the old one. */
  const reset = useCallback(() => {
    seq.current += 1;
    want.current = shown.current = null;
    pending.current = null;
    setDesk(null);
    setFailed([]);
    setLoading(false);
  }, []);

  /**
   * Act as a club (its handle) or as yourself ("me"); the URL keeps the pick,
   * and so does this device (DESK_AS_KEY), as on the phone: only once the
   * switched desk has loaded, so a failed read keeps the old pick.
   */
  const pickClub = useCallback(
    async (next: string) => {
      pending.current = next;
      await load(next);
    },
    [load],
  );

  // Cards whose stamp is landing (motion 1 repair): the server has said yes,
  // so the others' buttons are free again at once, while this one's own
  // clicks are ignored until it has left (its row takes no pointer while the
  // stamp lands, motion.css).
  const leaving = useRef(new Set<string>());

  const accept = useCallback(
    async (item: DeskItem) => {
      const verb = item.verb;
      if (verb?.kind !== "join_request" || busyId || leaving.current.has(item.id)) return;
      setBusyId(item.id);
      // Found now, in the click: the card the stamp lands on (motion 1).
      const fx = deskFx(item.id);
      const r = await vibeRequest(
        `/api/orgs/${encodeURIComponent(verb.orgSlug)}/requests/${encodeURIComponent(verb.requestId)}`,
        { method: "POST", json: { action: "approve" }, quiet: true, failure: COPY.acceptFailed },
      );
      if (r.ok) {
        toast({ message: COPY.accepted, tone: "info" });
        leaving.current.add(item.id);
        setBusyId(null);
        // The stamp lands and the card leaves (instant under reduced motion).
        await fx.done();
        leaving.current.delete(item.id);
        setDesk((d) => (d ? withoutItem(d, item.id) : d));
        void load(want.current);
        return;
      }
      setBusyId(null);
      // Club tools' words for each refusal; anything the club or the student
      // changed under the card reads the desk again (review L2).
      const { line, then } = requestRefusal(r.status, r.code, r.message);
      toast({ message: r.action ? r.message : line, tone: "error", action: r.action });
      if (then === "drop") setDesk((d) => (d ? withoutItem(d, item.id) : d));
      if (then !== "keep") void load(want.current);
    },
    [busyId, load],
  );

  /** A reminder's id on the desk is `reminder:<id>`. */
  const reminderDone = useCallback(
    async (item: DeskItem) => {
      const id = item.id.startsWith("reminder:") ? item.id.slice("reminder:".length) : null;
      if (!id || busyId || leaving.current.has(item.id)) return;
      setBusyId(item.id);
      const fx = deskFx(item.id);
      const r = await vibeRequest(`/api/me/otto/reminders/${encodeURIComponent(id)}/act`, {
        method: "POST",
        failure: COPY.doneFailed,
      });
      setBusyId(null);
      if (r.ok) {
        leaving.current.add(item.id);
        await fx.done();
        leaving.current.delete(item.id);
        setDesk((d) => (d ? withoutItem(d, item.id) : d));
        void load(want.current);
      }
    },
    [busyId, load],
  );

  /** After the ask bar saves: an officer's club desk holds the club's things, not their reminders. */
  const reminderSaved = useCallback(() => {
    // Still read again: the "You · N waiting" beside Acting as counts it.
    if (desk?.actingAs) toast({ message: "Reminder saved. It's on your own desk, under You.", tone: "info" });
    void load(want.current);
  }, [desk, load]);

  return { desk, failed, club, loading, busyId, load, reload, cancel, reset, pickClub, accept, reminderDone, reminderSaved };
}
