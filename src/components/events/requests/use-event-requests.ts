"use client";

/**
 * One event's requests to go, for its officers (By request events, Dec 11,
 * 2026; design 4.3): who is waiting and who wasn't approved, read from the
 * officer-only route (GET /api/events/<id>/requests: the rows from the
 * service role after a manager check, the names through the officer's own
 * client, block pairs left out), and Approve / Decline on each
 * (POST /api/events/<id>/requests/<userId>).
 *
 * The pure helpers at the top (how a row moves after an answer, which
 * refusals read the list again, the line under a name, which events go on
 * the tools page) are tested in `use-event-requests.test.ts`.
 */
import { useCallback, useEffect, useRef, useState } from "react";

import { asLoadFailure, type LoadFailure } from "@/components/feedback/LoadFailed";
import { REQUEST_COPY } from "@/lib/events/request-copy";
import { vibeRequest } from "@/lib/feedback/request";
import { toast } from "@/lib/feedback/toast";

/** A row of GET /api/events/<id>/requests (the route's `EventRequestRow`). */
export type EventRequestPerson = {
  user_id: string;
  name: string | null;
  handle: string | null;
  avatar_url: string | null;
  major: string | null;
  /** The route sends text ("2"); a number is read the same way. */
  year: number | string | null;
  asked_at: string;
  status: string;
};

export type EventRequestLists = { waiting: EventRequestPerson[]; declined: EventRequestPerson[] };

export type RequestAnswer = "approve" | "decline";

/** Oldest ask first, the way the route sends them; a bad date goes last. */
function byAskedAt(a: EventRequestPerson, b: EventRequestPerson): number {
  const ta = Date.parse(a.asked_at);
  const tb = Date.parse(b.asked_at);
  return (Number.isFinite(ta) ? ta : Infinity) - (Number.isFinite(tb) ? tb : Infinity);
}

/**
 * The lists after an answer the route took: an approved person leaves both
 * lists (they're Going now); a declined one moves from Waiting to Not
 * approved, where an officer can still approve them later.
 */
export function applyAnswer(lists: EventRequestLists, userId: string, action: RequestAnswer): EventRequestLists {
  const waiting = lists.waiting.filter((r) => r.user_id !== userId);
  const declined = lists.declined.filter((r) => r.user_id !== userId);
  if (action === "approve") return { waiting, declined };
  const row = lists.waiting.find((r) => r.user_id === userId);
  if (!row) return { waiting, declined };
  return { waiting, declined: [...declined, { ...row, status: "declined" }].sort(byAskedAt) };
}

/**
 * After a refused answer: a 404 or 409 means the list on screen is out of
 * date (someone else answered, they left, the event ended), so it is read
 * again. Anything else (a network fall, a 429, a 500) keeps the rows.
 */
export function answerRefusalThen(status: number): "reload" | "keep" {
  return status === 404 || status === 409 ? "reload" : "keep";
}

/** "Biology · Year 2", the attendee list's line; "" when neither is known. */
export function requestPersonSub(row: Pick<EventRequestPerson, "major" | "year">): string {
  const raw = row.year;
  const n =
    typeof raw === "number" ? raw : typeof raw === "string" && /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : NaN;
  const y = Number.isFinite(n) && n > 0 ? n : null;
  // A number past 10 is a class year, said as it is (AttendeeList's rule).
  const year = y === null ? null : y <= 10 ? `Year ${y}` : String(y);
  const major = typeof row.major === "string" && row.major.trim() ? row.major.trim() : null;
  return [major, year].filter(Boolean).join(" · ");
}

/** An event row of GET /api/events?org_id= as the tools page reads it (officer rows carry the count). */
export type RequestEventRow = { id: string; title: string; starts_at: string; ends_at?: string | null; pending_requests?: number | null };

/** The events with someone waiting, soonest first: the tools page's "Asking to go" blocks. */
export function eventsWithWaitingAsks<T extends RequestEventRow>(events: readonly T[]): T[] {
  return events
    .filter((e) => typeof e.pending_requests === "number" && e.pending_requests > 0)
    .slice()
    .sort((a, b) => (Date.parse(a.starts_at) || 0) - (Date.parse(b.starts_at) || 0));
}

/** Reads one event's lists and answers them. `onWaiting` hears every change to the Waiting count. */
export function useEventRequests(eventId: string, onWaiting?: (waiting: number) => void) {
  const [lists, setLists] = useState<EventRequestLists | null>(null);
  const [loadErr, setLoadErr] = useState<LoadFailure | null>(null);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [reloadKey, setReloadKey] = useState(0);
  const loadedRef = useRef(false);
  const onWaitingRef = useRef(onWaiting);
  useEffect(() => {
    onWaitingRef.current = onWaiting;
  }, [onWaiting]);
  const base = `/api/events/${encodeURIComponent(eventId)}/requests`;

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const r = await vibeRequest<{ waiting?: EventRequestPerson[]; declined?: EventRequestPerson[] }>(base, {
        cache: "no-store",
        quiet: true,
        failure: REQUEST_COPY.loadFailed,
      });
      if (cancelled) return;
      if (r.ok && Array.isArray(r.data.waiting)) {
        loadedRef.current = true;
        setLoadErr(null);
        setLists({ waiting: r.data.waiting, declined: Array.isArray(r.data.declined) ? r.data.declined : [] });
        return;
      }
      const failure = asLoadFailure(r, REQUEST_COPY.loadFailed);
      // A re-read after an answer keeps the rows on screen and toasts.
      if (loadedRef.current) toast({ message: failure.message, tone: "error", action: failure.action });
      else setLoadErr(failure);
    })();
    return () => {
      cancelled = true;
    };
  }, [base, reloadKey]);

  const waitingCount = lists ? lists.waiting.length : null;
  useEffect(() => {
    if (waitingCount !== null) onWaitingRef.current?.(waitingCount);
  }, [waitingCount]);

  const reload = useCallback(() => {
    setLoadErr(null);
    setReloadKey((k) => k + 1);
  }, []);

  const answer = async (row: EventRequestPerson, action: RequestAnswer) => {
    if (busy.has(row.user_id)) return;
    setBusy((prev) => new Set(prev).add(row.user_id));
    const r = await vibeRequest<{ status?: string }>(`${base}/${encodeURIComponent(row.user_id)}`, {
      method: "POST",
      json: { action },
      quiet: true,
      failure: REQUEST_COPY.answerFailed,
    });
    setBusy((prev) => {
      const next = new Set(prev);
      next.delete(row.user_id);
      return next;
    });
    if (r.ok) {
      setLists((prev) => (prev ? applyAnswer(prev, row.user_id, action) : prev));
      const who = row.name || (row.handle ? `@${row.handle}` : "Someone");
      toast({ message: action === "approve" ? REQUEST_COPY.approvedToast(who) : REQUEST_COPY.declinedToast, tone: "info" });
      return;
    }
    toast({ message: r.message, tone: "error", action: r.action });
    if (answerRefusalThen(r.status) === "reload") reload();
  };

  return { lists, loadErr, busy, reload, answer };
}
