"use client";

/**
 * "Invite clubs" (Dec 11, 2026, design 4.1): the clubs an invited event is
 * shown to, under "Clubs you invite". A search over the host club's campus
 * (GET /api/orgs?filter=discover, debounced 250 ms, 2 letters first), each
 * result a row with its picture, its name and Invite; the chosen clubs are
 * chips with an X. Up to 10: then the search goes and the line says so.
 *
 * Only checked clubs are offered and never the host itself: the route
 * refuses anything else (invited_unavailable), so a row that would be
 * refused isn't drawn. The host's campus comes from the officer's own club
 * list (filter=mine carries campus_id; a host without one, or not in the
 * list, falls back to the viewer's own campus, viewerCampusId). The search
 * waits for that campus and always pins it (&campus=): without it the route
 * widens a text search to the whole school, and every other campus's club
 * would be refused on save. A failed campus read is tried again on the next
 * keystroke; a failed search draws nothing (never "No clubs match").
 * The sheet keys this by the host club, so a new host starts clean.
 */
import { useEffect, useId, useState } from "react";

import { ClubDisc } from "@/components/mobile/messages/cards/card-parts";
import { palette } from "@/components/mobile/messages/v2-tokens";
import { vbButton } from "@/components/ui/vibe-button";
import { INVITED_CLUBS_MAX } from "@/lib/events/admission";
import { REQUEST_COPY } from "@/lib/events/request-copy";
import { vibeRequest } from "@/lib/feedback/request";

export type InvitedClub = { id: string; name: string; handle: string; logo_url: string | null };

type ClubRow = InvitedClub & { verified?: unknown; campus_id?: unknown };

function asClubs(raw: unknown): ClubRow[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (o): o is ClubRow =>
      !!o && typeof o === "object" && typeof (o as ClubRow).id === "string" && typeof (o as ClubRow).name === "string" && typeof (o as ClubRow).handle === "string",
  );
}

export function InvitedClubsPicker({
  night,
  hostOrgId,
  chosen,
  onChange,
}: {
  night: boolean;
  hostOrgId: string;
  chosen: InvitedClub[];
  onChange: (next: InvitedClub[]) => void;
}) {
  const t = palette(night);
  const labelId = useId();
  const inputId = useId();
  const [query, setQuery] = useState("");
  // The host's campus: an id, "loading", or "failed" (tried again on the next keystroke).
  const [campus, setCampus] = useState<string>("loading");
  const [campusTry, setCampusTry] = useState(0);
  const [results, setResults] = useState<{ q: string; rows: ClubRow[] | null } | null>(null);
  const full = chosen.length >= INVITED_CLUBS_MAX;
  const campusId = campus === "loading" || campus === "failed" ? null : campus;

  useEffect(() => {
    let live = true;
    void vibeRequest<{ orgs?: unknown; viewerCampusId?: unknown }>("/api/orgs?filter=mine", { cache: "no-store", quiet: true, failure: "Couldn't load clubs." }).then((r) => {
      if (!live) return;
      if (!r.ok) return setCampus("failed");
      const host = asClubs(r.data.orgs).find((o) => o.id === hostOrgId);
      const id = typeof host?.campus_id === "string" ? host.campus_id : typeof r.data.viewerCampusId === "string" ? r.data.viewerCampusId : null;
      setCampus(id ?? "failed");
    });
    return () => {
      live = false;
    };
  }, [hostOrgId, campusTry]);

  const q = query.trim();
  useEffect(() => {
    if (q.length < 2 || full || !campusId) return;
    let live = true;
    const timer = window.setTimeout(() => {
      void vibeRequest<{ orgs?: unknown }>(`/api/orgs?filter=discover&q=${encodeURIComponent(q)}&campus=${encodeURIComponent(campusId)}`, {
        cache: "no-store",
        quiet: true,
        failure: "Couldn't load clubs.",
      }).then((r) => {
        if (live) setResults({ q, rows: r.ok ? asClubs(r.data.orgs) : null });
      });
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [q, campusId, full]);

  const taken = new Set(chosen.map((c) => c.id));
  const shown =
    results && results.rows && results.q === q && q.length >= 2
      ? (results.rows ?? []).filter((o) => o.verified === true && o.id !== hostOrgId && !taken.has(o.id)).slice(0, 8)
      : null;

  const invite = (o: ClubRow) => {
    if (full || taken.has(o.id)) return;
    onChange([...chosen, { id: o.id, name: o.name, handle: o.handle, logo_url: typeof o.logo_url === "string" ? o.logo_url : null }]);
  };

  return (
    <div role="group" aria-labelledby={labelId} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <label id={labelId} htmlFor={full ? undefined : inputId} style={{ fontSize: 12.5, fontWeight: 700, color: t.secondary }}>
        {REQUEST_COPY.inviteLabel}
      </label>
      {chosen.length ? (
        <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexWrap: "wrap", gap: 6 }}>
          {chosen.map((c) => (
            <li key={c.id} style={{ display: "inline-flex", alignItems: "center", gap: 2, maxWidth: "100%", minHeight: 36, padding: "0 2px 0 12px", borderRadius: 999, border: `1px solid ${t.fieldBorder}`, color: t.ink, fontSize: 13.5, fontWeight: 600 }}>
              <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.name}</span>
              <button
                type="button"
                aria-label={REQUEST_COPY.removeChip(c.name)}
                onClick={() => onChange(chosen.filter((x) => x.id !== c.id))}
                style={{ flexShrink: 0, width: 44, height: 44, margin: "-4px 0", border: "none", background: "transparent", color: t.muted, fontSize: 18, lineHeight: 1, cursor: "pointer", WebkitTapHighlightColor: "transparent" }}
              >
                <span aria-hidden>×</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {full ? (
        <span style={{ fontSize: 12.5, lineHeight: "17px", color: t.muted }}>{REQUEST_COPY.inviteMax}</span>
      ) : (
        <>
          <input
            id={inputId}
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              if (campus === "failed") {
                setCampus("loading");
                setCampusTry((n) => n + 1);
              }
            }}
            placeholder={REQUEST_COPY.searchPlaceholder}
            autoComplete="off"
            enterKeyHint="search"
            // 16px keeps iOS from zooming in.
            style={{ width: "100%", boxSizing: "border-box", minHeight: 44, padding: "0 14px", borderRadius: 12, border: `1px solid ${t.fieldBorder}`, background: "transparent", color: t.ink, fontFamily: "inherit", fontSize: 16 }}
          />
          {shown && shown.length === 0 ? (
            <span role="status" style={{ fontSize: 12.5, lineHeight: "17px", color: t.muted }}>
              {REQUEST_COPY.noMatches}
            </span>
          ) : null}
          {shown && shown.length ? (
            <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column" }}>
              {shown.map((o) => (
                <li key={o.id} style={{ display: "flex", alignItems: "center", gap: 10, minHeight: 48, borderTop: `1px solid ${t.hairline}` }}>
                  <ClubDisc org={{ id: o.id, name: o.name, logo_url: typeof o.logo_url === "string" ? o.logo_url : null }} size={28} fontSize={11} />
                  <span style={{ flexGrow: 1, minWidth: 0, fontSize: 14.5, fontWeight: 600, color: t.ink, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{o.name}</span>
                  <button type="button" onClick={() => invite(o)} aria-label={`${REQUEST_COPY.inviteButton} ${o.name}`} className={vbButton({ variant: "secondary", size: "sm" })}>
                    {REQUEST_COPY.inviteButton}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )}
    </div>
  );
}
