"use client";

/**
 * Club tools › Join requests (the club's view, wave 2, C10): everyone
 * waiting to get in, oldest first, from the officer-only route
 * (GET /api/orgs/[slug]/requests). Each: photo, name, @handle, their note,
 * "Removed before", and why they can't be let in when they can't. Approve
 * is the row's line pill (a key per row would be too many; Dec 2, 2026, the
 * shared buttons), Deny its quiet words. A row leaves the list once it's
 * answered.
 *
 * Requests to go (By request events, Dec 11, 2026; design 4.4): the screen
 * is "Requests." now, in two groups. "Join requests" is the list above,
 * words and code unchanged. "Asking to go" has one block per upcoming
 * event with someone waiting (the officer rows of GET /api/events?org_id=
 * carry `pending_requests`): the event's title and day, then that event's
 * own list (EventRequestsList, the same rows as its Requests sheet). It
 * isn't drawn when no event has anyone waiting.
 */
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";

import { EventRequestsList } from "@/components/events/requests/EventRequestsList";
import { eventsWithWaitingAsks, type RequestEventRow } from "@/components/events/requests/use-event-requests";
import { LoadFailed, asLoadFailure, type LoadFailure } from "@/components/feedback/LoadFailed";
import { eyebrowStyle, lineStyle, quietStyle } from "@/components/orgs/club-tool-styles";
import { vbButton } from "@/components/ui/vibe-button";
import { REQUEST_COPY } from "@/lib/events/request-copy";
import { vibeRequest } from "@/lib/feedback/request";
import { toast } from "@/lib/feedback/toast";

import { ineligibleLine, requestRefusal } from "./member-rules";
import { EmptyLine, ListSkeleton, PersonLine, cardStyle, chipStyle, rowItemStyle } from "./tools-ui";
import type { RequestRow, ToolsClub } from "./types";

const LOAD_LINE = "Couldn't load join requests.";

/** Both groups: the club's join requests, then its events' requests to go. */
export function RequestsScreen({ club }: { club: ToolsClub }) {
  return (
    <>
      <section style={{ margin: "0 0 22px" }}>
        <h2 style={groupHeadingStyle}>{REQUEST_COPY.toolsJoinGroup}</h2>
        <JoinRequestsList club={club} />
      </section>
      <EventAsksGroup club={club} />
    </>
  );
}

/** "Asking to go": a block per upcoming event with someone waiting; nothing when there's none. */
function EventAsksGroup({ club }: { club: ToolsClub }) {
  const [events, setEvents] = useState<RequestEventRow[] | null>(null);
  const [loadErr, setLoadErr] = useState<LoadFailure | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const url = `/api/events?org_id=${encodeURIComponent(club.id)}&limit=200`;

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const r = await vibeRequest<{ events?: RequestEventRow[] }>(url, {
        cache: "no-store",
        quiet: true,
        failure: REQUEST_COPY.loadFailed,
      });
      if (cancelled) return;
      if (r.ok && Array.isArray(r.data.events)) {
        setLoadErr(null);
        setEvents(eventsWithWaitingAsks(r.data.events));
      } else {
        setLoadErr(asLoadFailure(r, REQUEST_COPY.loadFailed));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [url, reloadKey]);

  // Still reading, or nobody waiting on any event: the group isn't drawn.
  if (!loadErr && (events === null || events.length === 0)) return null;

  return (
    <section style={{ margin: "0 0 22px" }}>
      <h2 style={groupHeadingStyle}>{REQUEST_COPY.toolsAskGroup}</h2>
      {loadErr ? (
        <LoadFailed
          failure={loadErr}
          onRetry={() => {
            setLoadErr(null);
            setReloadKey((k) => k + 1);
          }}
        />
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          {(events ?? []).map((ev) => (
            <div key={ev.id}>
              <h3 style={eventHeadingStyle}>
                {ev.title}
                <span style={{ fontWeight: 500, color: "var(--ink-2)" }}>{eventDay(ev.starts_at)}</span>
              </h3>
              <EventRequestsList eventId={ev.id} headingLevel={4} />
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/** " · Fri, Oct 17", in the viewer's time like the event cards; "" for a bad date. */
function eventDay(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  return ` · ${d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })}`;
}

const groupHeadingStyle: CSSProperties = { ...eyebrowStyle, margin: "0 0 8px 2px" };

const eventHeadingStyle: CSSProperties = {
  margin: "0 0 8px 2px",
  fontSize: 14,
  lineHeight: "20px",
  fontWeight: 700,
  color: "var(--charcoal)",
  overflowWrap: "anywhere",
};

/** The join requests list (unchanged): approve or deny each one. */
function JoinRequestsList({ club }: { club: ToolsClub }) {
  const [rows, setRows] = useState<RequestRow[] | null>(null);
  const [loadErr, setLoadErr] = useState<LoadFailure | null>(null);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [reloadKey, setReloadKey] = useState(0);
  const loadedRef = useRef(false);
  const base = `/api/orgs/${encodeURIComponent(club.handle)}/requests`;

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const r = await vibeRequest<{ requests?: RequestRow[] }>(base, { cache: "no-store", quiet: true, failure: LOAD_LINE });
      if (cancelled) return;
      if (r.ok && Array.isArray(r.data.requests)) {
        loadedRef.current = true;
        setLoadErr(null);
        setRows(r.data.requests);
        return;
      }
      const failure = asLoadFailure(r, LOAD_LINE);
      // A re-read after an answer keeps the rows on screen and toasts.
      if (loadedRef.current) toast({ message: failure.message, tone: "error", action: failure.action });
      else setLoadErr(failure);
    })();
    return () => {
      cancelled = true;
    };
  }, [base, reloadKey]);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);
  const drop = (id: string) => setRows((prev) => (prev ? prev.filter((x) => x.id !== id) : prev));
  const setRowBusy = (id: string, on: boolean) =>
    setBusy((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const act = async (row: RequestRow, action: "approve" | "deny") => {
    if (busy.has(row.id)) return;
    setRowBusy(row.id, true);
    const r = await vibeRequest(`${base}/${encodeURIComponent(row.id)}`, {
      method: "POST",
      json: { action },
      quiet: true,
      failure: action === "approve" ? "Couldn't approve this request." : "Couldn't deny this request.",
    });
    setRowBusy(row.id, false);
    if (r.ok) {
      drop(row.id);
      if (action === "approve") toast({ message: `${row.name || "They"} joined ${club.name}.`, tone: "info" });
      return;
    }
    // A Sign in or See details refusal keeps its own line and button.
    const { line, then } = requestRefusal(r.status, r.code, r.message);
    toast({ message: r.action ? r.message : line, tone: "error", action: r.action });
    if (then === "drop") drop(row.id);
    else if (then === "reload") reload();
  };

  if (rows === null) {
    if (loadErr) {
      return (
        <LoadFailed
          failure={loadErr}
          onRetry={() => {
            setLoadErr(null);
            reload();
          }}
        />
      );
    }
    return <ListSkeleton rows={3} />;
  }
  if (rows.length === 0) return <EmptyLine>No requests right now.</EmptyLine>;

  return (
    <>
    {/* The approve route refuses every approve on a hidden club (409
        org_hidden): Approve isn't offered there, Deny still is (review F1). */}
    {club.hidden ? (
      <p style={{ ...quietStyle, margin: "0 0 10px" }}>
        This club is hidden, so nobody new can join it. You can still deny requests.
      </p>
    ) : null}
    <ul style={cardStyle}>
      {rows.map((row) => {
        const isBusy = busy.has(row.id);
        const canApprove = !club.hidden && row.eligible !== false && row.can_approve !== false;
        return (
          <li key={row.id} style={{ ...rowItemStyle, padding: "12px 14px" }}>
            <PersonLine
              name={row.name}
              handle={row.handle}
              avatarUrl={row.avatar_url}
              end={row.removed_before ? <span style={chipStyle}>Removed before</span> : null}
            />
            {row.message ? (
              <p style={{ ...lineStyle, margin: "8px 0 0 52px", overflowWrap: "anywhere" }}>
                &ldquo;{row.message}&rdquo;
              </p>
            ) : null}
            {row.eligible === false ? (
              <p style={{ ...quietStyle, margin: "6px 0 0 52px" }}>{ineligibleLine(row.ineligible_reason)}</p>
            ) : null}
            <div style={{ display: "flex", gap: 8, margin: "10px 0 0 52px" }}>
              {canApprove ? (
                <button
                  type="button"
                  disabled={isBusy}
                  aria-busy={isBusy}
                  aria-label={`Approve ${row.name || row.handle || "this request"}`}
                  onClick={() => void act(row, "approve")}
                  className={vbButton({ variant: "secondary", size: "sm" })}
                >
                  Approve
                </button>
              ) : null}
              <button
                type="button"
                disabled={isBusy}
                aria-busy={isBusy}
                aria-label={`Deny ${row.name || row.handle || "this request"}`}
                onClick={() => void act(row, "deny")}
                className={vbButton({ variant: "quiet", size: "sm" })}
              >
                Deny
              </button>
            </div>
          </li>
        );
      })}
    </ul>
    </>
  );
}
