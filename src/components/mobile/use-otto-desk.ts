"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import type { OttoFailedSection, OttoPayload } from "@/app/api/me/otto/route";
import { requestRefusal } from "@/components/orgs/tools/member-rules";
import { vibeRequest } from "@/lib/feedback/request";
import { toast } from "@/lib/feedback/toast";
import { deskFx } from "@/lib/motion/feedback";
import { readSwitchedClub, sameHandle } from "@/lib/orgs/club-switch";
import type { DeskItem, DeskModel } from "@/lib/otto/desk";
import { DESK_AS_KEY, keepDeskInUrl, readDeskAs, samePick, useDeskAs, writeDeskAs } from "@/lib/otto/desk-as";

import type { SavedReminder } from "./ReminderBar";

/**
 * The phone desk's state (Nov 10, 2026, the Otto build's Wave 2A): the model
 * from /api/me/otto, which club it acts as, and the three things the desk
 * can do today (Accept a join request through the existing approve route,
 * mark a reminder done, save a reminder). After each one the desk is read
 * again, so its counts, its one coral button and Otto's line stay true.
 *
 * ACTING AS. `?club=<handle>` (or "me", an officer's own desk). The desk
 * follows the pick on this phone (desk-as.ts), which the chip here and the
 * Profile switch both write, so the latest choice wins (Dec 11, 2026); with
 * no pick yet, the phone's club switch (club-switch.ts), else the server's
 * default. Picking here never changes the Profile tab.
 */

/** Kept for older imports; the store lives in src/lib/otto/desk-as.ts. */
export { DESK_AS_KEY };

/** The `?club=` for a desk: its club's handle, "me" for an officer's own desk, null for a student. */
export function deskClubParam(desk: DeskModel | null): string | null {
  if (!desk) return null;
  if (desk.actingAs) return desk.actingAs.handle;
  return desk.clubs.length > 0 ? "me" : null;
}

/** ready[0] alone carries the coral `primary`, as buildDesk does, after a row leaves. */
function withPrimary(ready: DeskItem[]): DeskItem[] {
  return ready.map((item, i) => {
    const { primary: _drop, ...rest } = item;
    void _drop;
    return i === 0 && rest.verb ? { ...rest, primary: true as const } : rest;
  });
}

function without(desk: DeskModel | null, id: string): DeskModel | null {
  if (!desk) return desk;
  return {
    ...desk,
    ready: withPrimary(desk.ready.filter((i) => i.id !== id)),
    scheduled: desk.scheduled.filter((i) => i.id !== id),
  };
}

export function useOttoDesk(initial: OttoPayload) {
  const [desk, setDesk] = useState<DeskModel | null>(initial.desk ?? null);
  const [failed, setFailed] = useState<OttoFailedSection[]>(initial.failed ?? []);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const seq = useRef(0);
  // `want`: the desk asked for last, set as each read starts, so the read
  // after an Accept, Done or saved reminder asks for the newest pick, not the
  // desk the action began on. `shown`: the desk on screen, which `want` falls
  // back to when a read fails. `pending`: a chip pick, saved on this phone
  // once a read lands on its desk, whichever read that is (review, Dec 12).
  const want = useRef<string | null>(deskClubParam(initial.desk ?? null));
  const shown = useRef<string | null>(deskClubParam(initial.desk ?? null));
  const pending = useRef<string | null>(null);

  /** Reads the desk for `club`; `quiet` keeps a failed background read from toasting. */
  const load = useCallback(async (club: string | null, quiet: boolean): Promise<boolean> => {
    const my = ++seq.current;
    want.current = club;
    setLoading(true);
    const url = club ? `/api/me/otto?club=${encodeURIComponent(club)}` : "/api/me/otto";
    const r = await vibeRequest<OttoPayload>(url, { method: "GET", cache: "no-store", quiet, failure: "Couldn't load your desk." });
    if (my !== seq.current) return false;
    setLoading(false);
    const fail = (): false => {
      want.current = shown.current;
      if (samePick(pending.current, club)) pending.current = null;
      return false;
    };
    if (!r.ok) return fail();
    setFailed(r.data.failed ?? []);
    if (!r.data.desk) {
      if (!quiet) toast({ message: "Couldn't load your desk.", tone: "error" });
      return fail();
    }
    setDesk(r.data.desk);
    shown.current = want.current = deskClubParam(r.data.desk);
    keepDeskInUrl(shown.current);
    if (pending.current && samePick(pending.current, shown.current)) {
      writeDeskAs(pending.current);
      pending.current = null;
    }
    return true;
  }, []);

  // Not quiet while a chip pick rides on the read (it replaced the chip's own
  // read, after a stamp): a failure still says so (review, Dec 12).
  const refresh = useCallback(() => load(want.current, !(pending.current && samePick(pending.current, want.current))), [load]);
  const retry = useCallback(() => load(want.current, false), [load]);

  /**
   * Act as `handle`, or as you with null. The pick is remembered on this
   * phone only once that desk has loaded; a failed read keeps the old desk
   * and the old pick (walk fix, Nov 11). Picked while a card's stamp lands,
   * the read after it asks for this desk and saves the pick (review, Dec 12).
   */
  const actAs = useCallback(
    (handle: string | null) => {
      const v = handle ?? "me";
      pending.current = v;
      void load(v, false);
    },
    [load],
  );

  // The pick on this phone (desk-as.ts), live: the chip here and the Profile
  // switch both write it, so Otto follows whichever was chosen last. With no
  // pick yet, the Profile switch as it stands. The pick wins over the
  // address: the Otto tab's link already carries it (so the server drew that
  // desk), and the address only follows the desk (keepDeskInUrl), so an old
  // `?club=` (Back, a bookmark, a first render as a computer) never outranks
  // the person's latest choice (review, Dec 12).
  const pick = useDeskAs();
  const clubs = desk?.clubs ?? initial.desk?.clubs ?? null;
  const followed = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!clubs || clubs.length === 0) return;
    // Read the store itself, not `pick`: while hydrating, `pick` is the
    // server's null for one commit. `pick` only re-runs this.
    void pick;
    const live = readDeskAs();
    const switchedHandle = live ? null : (readSwitchedClub()?.handle ?? null);
    const source = live ?? (switchedHandle ? `switch:${switchedHandle}` : null);
    if (followed.current === source) return;
    followed.current = source;
    const known = (h: string | null | undefined) => !!h && clubs.some((c) => sameHandle(c.handle, h));
    const target = live === "me" || known(live) ? live : known(switchedHandle) ? switchedHandle : null;
    // `want` is the desk asked for last (set before its read lands), so two
    // quick picks never leave the first one's answer on screen.
    if (!target || samePick(target, want.current)) return;
    // A chip pick still on its way gives way to this newer choice.
    if (!samePick(pending.current, target)) pending.current = null;
    want.current = target;
    // A tick later, so the read starts outside the effect's own render pass.
    // Not cancelled when the desk re-renders: `followed` has already moved on,
    // so a cancelled read would never be asked again (load keeps only the newest).
    window.setTimeout(() => void load(target, true), 0);
  }, [pick, clubs, load]);

  // The address names the desk the server drew (each read after keeps it, in
  // load), so a reload or Back opens on it. A failed read leaves it alone.
  useEffect(() => {
    if (initial.desk) keepDeskInUrl(deskClubParam(initial.desk));
  }, [initial.desk]);

  // Cards whose stamp is landing (motion 1 repair): the server has said yes,
  // so the others' buttons are free again at once, while this one's own taps
  // are ignored until it has left (its row takes no pointer while the stamp
  // lands, motion.css).
  const leaving = useRef(new Set<string>());

  const accept = useCallback(
    async (item: DeskItem) => {
      const v = item.verb;
      if (!v || v.kind !== "join_request" || busyId || leaving.current.has(item.id)) return;
      setBusyId(item.id);
      // Found now, in the tap: the card the stamp lands on (motion 1).
      const fx = deskFx(item.id);
      const url = `/api/orgs/${encodeURIComponent(v.orgSlug)}/requests/${encodeURIComponent(v.requestId)}`;
      const r = await vibeRequest(url, {
        method: "POST",
        json: { action: "approve" },
        quiet: true,
        failure: "Couldn't accept this request.",
      });
      if (r.ok) {
        const club = desk?.actingAs?.name;
        toast({ message: club ? `Accepted. They're a member of ${club} now.` : "Accepted.", tone: "info" });
        leaving.current.add(item.id);
        setBusyId(null);
        // The stamp lands and the card leaves (instant under reduced motion).
        await fx.done();
        leaving.current.delete(item.id);
        setDesk((d) => without(d, item.id));
        void refresh();
        return;
      }
      setBusyId(null);
      const { line, then } = requestRefusal(r.status, r.code, r.message);
      toast({ message: r.action ? r.message : line, tone: "error", action: r.action });
      if (then === "drop") setDesk((d) => without(d, item.id));
      if (then !== "keep") void refresh();
    },
    [busyId, desk, refresh],
  );

  const reminderDone = useCallback(
    async (item: DeskItem) => {
      if (busyId || leaving.current.has(item.id)) return;
      const id = item.id.replace(/^reminder:/, "");
      setBusyId(item.id);
      // Found now, in the tap (motion 1). The stamp lands only once the
      // server has said yes, as on the computer (repair: it used to play
      // while the request ran, then the row came back on a failure).
      const fx = deskFx(item.id);
      const r = await vibeRequest(`/api/me/otto/reminders/${encodeURIComponent(id)}/act`, {
        method: "POST",
        failure: "Couldn't mark that reminder done.",
      });
      if (r.ok) {
        leaving.current.add(item.id);
        setBusyId(null);
        await fx.done();
        leaving.current.delete(item.id);
        setDesk((d) => without(d, item.id));
      } else {
        setBusyId(null);
      }
      void refresh();
    },
    [busyId, refresh],
  );

  const reminderSaved = useCallback(
    (saved: SavedReminder) => {
      // An officer's club desk holds the club's things; reminders are their own.
      // Still read again: the "You · N waiting" beside the chip counts it.
      if (desk?.actingAs) {
        toast({ message: "Reminder saved. It's on your own desk, under You.", tone: "info" });
      } else {
        toast({ message: saved.remind_at ? "Reminder saved to Scheduled." : "Reminder saved to Ready for you.", tone: "info" });
      }
      void refresh();
    },
    [desk, refresh],
  );

  return { desk, failed, loading, busyId, actAs, retry, accept, reminderDone, reminderSaved };
}
