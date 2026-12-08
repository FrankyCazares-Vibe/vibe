"use client";

/**
 * Club tools › Club log (Dec 7, 2026; design shots/L_Club_Log.png): which
 * officer did what with the club's voice and controls, newest first, under
 * day headers in campus time. 50 lines a page from the officer-only route
 * (GET /api/orgs/<handle>/log), with "Load more".
 *
 * Read only: nothing here can change or hide a line. No photos: each line
 * has a round disc with the officer's initials ("A former officer" and "An
 * officer" get a plain one). The route sends words, never user ids, and a
 * post's words only while the post is still there.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";

import { LoadFailed, asLoadFailure, type LoadFailure } from "@/components/feedback/LoadFailed";
import { quietStyle } from "@/components/orgs/club-tool-styles";
import { EmptyLine, ListSkeleton } from "@/components/orgs/tools/tools-ui";
import { vbButton } from "@/components/ui/vibe-button";
import { vibeRequest } from "@/lib/feedback/request";
import { toast } from "@/lib/feedback/toast";

import { actorInitials, appendLines, clockLabel, groupByDay, toLines, type LogLine } from "./log-view";

const SANS = "DM Sans, sans-serif";
const LOAD_LINE = "Couldn't load the Club log.";
const EMPTY = "Nothing yet. When an officer posts, changes an event or lets people in, it shows here.";

type LogPage = { lines?: unknown; next_cursor?: string | null };

export function ClubLogScreen({ handle }: { handle: string }) {
  const base = `/api/orgs/${encodeURIComponent(handle)}/log`;
  const [lines, setLines] = useState<LogLine[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadErr, setLoadErr] = useState<LoadFailure | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const r = await vibeRequest<LogPage>(base, { cache: "no-store", quiet: true, failure: LOAD_LINE });
      if (cancelled) return;
      if (r.ok && Array.isArray(r.data.lines)) {
        setLoadErr(null);
        setLines(toLines(r.data.lines));
        setCursor(r.data.next_cursor ?? null);
        return;
      }
      setLoadErr(asLoadFailure(r, LOAD_LINE));
    })();
    return () => {
      cancelled = true;
    };
  }, [base, reloadKey]);

  const loadMore = useCallback(async () => {
    if (!cursor || loadingMore) return;
    setLoadingMore(true);
    const r = await vibeRequest<LogPage>(`${base}?cursor=${encodeURIComponent(cursor)}`, {
      cache: "no-store",
      quiet: true,
      failure: LOAD_LINE,
    });
    if (!aliveRef.current) return;
    setLoadingMore(false);
    if (r.ok && Array.isArray(r.data.lines)) {
      const more = toLines(r.data.lines);
      setLines((prev) => appendLines(prev ?? [], more));
      setCursor(r.data.next_cursor ?? null);
      return;
    }
    const failure = asLoadFailure(r, LOAD_LINE);
    toast({ message: failure.message, tone: "error", action: failure.action });
  }, [base, cursor, loadingMore]);

  // One clock for every header on screen, taken when the lines change.
  const groups = useMemo(() => (lines ? groupByDay(lines, new Date()) : []), [lines]);

  if (lines === null) {
    if (loadErr) {
      return (
        <LoadFailed
          failure={loadErr}
          onRetry={() => {
            setLoadErr(null);
            setReloadKey((k) => k + 1);
          }}
        />
      );
    }
    return <ListSkeleton rows={5} />;
  }

  if (lines.length === 0) return <EmptyLine>{EMPTY}</EmptyLine>;

  return (
    <>
      {groups.map((g) => (
        <section key={`${g.key}-${g.lines[0]?.id}`} aria-label={g.label || undefined} style={{ marginBottom: 18 }}>
          {g.label ? <h2 style={dayStyle}>{g.label}</h2> : null}
          <ul style={listStyle}>
            {g.lines.map((l) => (
              <LogRow key={l.id} line={l} />
            ))}
          </ul>
        </section>
      ))}

      {cursor ? (
        <div style={{ display: "flex", justifyContent: "center", marginTop: 6 }}>
          <button
            type="button"
            disabled={loadingMore}
            aria-busy={loadingMore}
            onClick={() => void loadMore()}
            className={vbButton({ variant: "secondary" })}
          >
            {loadingMore ? "Loading…" : "Load more"}
          </button>
        </div>
      ) : null}
    </>
  );
}

/** One line: the disc, "<Name> <what they did>", the time, and the grey line under it. */
function LogRow({ line }: { line: LogLine }) {
  const time = clockLabel(line.at);
  return (
    <li style={rowStyle}>
      <ActorDisc label={line.actor_label} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
          <p style={lineTextStyle}>
            <strong style={{ fontWeight: 700, color: "var(--charcoal)" }}>{line.actor_label}</strong> {line.line}
          </p>
          {time ? (
            <time dateTime={line.at} style={timeStyle}>
              {time}
            </time>
          ) : null}
        </div>
        {line.sub ? (
          // A post's or Board post's words are a one-line snippet ("…"); an
          // event's was / now wraps, so the change itself is never cut off.
          SNIPPET_KINDS.has(line.kind) ? (
            <p style={snippetSubStyle} title={line.sub}>
              {line.sub}
            </p>
          ) : (
            <p style={subStyle}>{line.sub}</p>
          )
        ) : null}
      </div>
    </li>
  );
}

/** The officer's initials on a round disc; a plain disc with a person outline when there's no name to show. */
function ActorDisc({ label }: { label: string }) {
  const initials = actorInitials(label);
  return (
    <span aria-hidden style={discStyle}>
      {initials || (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <circle cx="12" cy="8" r="3.5" />
          <path d="M5 20a7 7 0 0 1 14 0" />
        </svg>
      )}
    </span>
  );
}

// ── Styles (theme tokens only, so Night and Light both follow) ──────────────

const dayStyle: CSSProperties = {
  margin: "0 2px",
  padding: "0 0 10px",
  borderBottom: "1px solid var(--hairline)",
  fontFamily: SANS,
  fontSize: 14,
  fontWeight: 700,
  color: "var(--ink-2)",
};

const listStyle: CSSProperties = { listStyle: "none", margin: 0, padding: 0 };

const rowStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 12,
  minHeight: 64,
  padding: "10px 2px",
  borderBottom: "1px solid var(--hairline)",
};

const lineTextStyle: CSSProperties = {
  flex: 1,
  minWidth: 0,
  margin: 0,
  fontFamily: SANS,
  fontSize: 15,
  lineHeight: 1.35,
  color: "var(--charcoal)",
  overflowWrap: "anywhere",
};

const timeStyle: CSSProperties = {
  flexShrink: 0,
  fontFamily: SANS,
  fontSize: 12.5,
  color: "var(--ink-muted)",
  fontVariantNumeric: "tabular-nums",
  whiteSpace: "nowrap",
};

/** The kinds whose sub-line is a snippet of words, kept to one line. */
const SNIPPET_KINDS: ReadonlySet<string> = new Set(["post_posted", "post_edited", "board_posted"]);

const subStyle: CSSProperties = {
  ...quietStyle,
  marginTop: 3,
  fontSize: 13,
  color: "var(--ink-2)",
  overflowWrap: "anywhere",
};

const snippetSubStyle: CSSProperties = {
  ...subStyle,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

const discStyle: CSSProperties = {
  width: 40,
  height: 40,
  flexShrink: 0,
  borderRadius: 999,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  background: "rgba(var(--scrim-rgb),0.08)",
  color: "var(--ink-2)",
  fontFamily: "Fraunces, serif",
  fontWeight: 800,
  fontSize: 14,
  letterSpacing: "0.02em",
};
