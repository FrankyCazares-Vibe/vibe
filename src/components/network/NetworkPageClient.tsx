"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { VIBE_BLOOM_HOST_NETWORK, VibeBloom } from "@/components/bloom/VibeBloom";
import { asLoadFailure, LoadFailed, type LoadFailure } from "@/components/feedback/LoadFailed";
import { vbButton } from "@/components/ui/vibe-button";
import { vibeRequest } from "@/lib/feedback/request";

import { CrossGlyph, SearchGlyph } from "./glyphs";
import { EmptyOrbit, OrbitMark } from "./orbit-mark";
import { UserCard, type UserCardProps } from "./UserCard";

import "./network.css";

declare global {
  interface Window {
    OttoTour?: {
      start: (
        steps: Array<{
          selector: string;
          title: string;
          body: string;
          endLabel?: string;
          nextLabel?: string;
          onShow?: () => void;
        }>,
        options?: {
          onDone?: () => void;
          onSkip?: () => void;
        },
      ) => void;
      isRunning: () => boolean;
    };
  }
}

const OTTO_TOUR_SCRIPT = "/html/_otto-tour.js";
function loadOttoTourScript(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (window.OttoTour) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${OTTO_TOUR_SCRIPT}"]`,
    );
    if (existing) {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener("error", () => reject(), { once: true });
      return;
    }
    const s = document.createElement("script");
    s.src = OTTO_TOUR_SCRIPT;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("otto tour failed to load"));
    document.head.appendChild(s);
  });
}

function stripWelcomeParam() {
  if (typeof window === "undefined") return;
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has("welcome")) return;
    url.searchParams.delete("welcome");
    window.history.replaceState({}, "", url.pathname + url.search + url.hash);
  } catch {
    /* never block render on param strip */
  }
}

type Tab = "connections" | "following" | "followers" | "suggestions";

type ListUser = {
  id: string;
  name: string | null;
  handle: string | null;
  avatar_url: string | null;
  banner_url: string | null;
  banner_gradient: string | null;
  major: string | null;
  year: number | null;
  mutual_count: number;
  follow_state: UserCardProps["follow_state"];
};

type SuggestionUser = ListUser & {
  shared_org_count: number;
  same_major: boolean;
  reason: string;
};

type Counts = {
  followers: number;
  following: number;
  connections: number;
};

const TAB_ORDER: Tab[] = ["connections", "following", "followers", "suggestions"];
const TAB_LABEL: Record<Tab, string> = {
  connections: "Connections",
  following: "Following",
  followers: "Followers",
  suggestions: "Suggestions",
};

const PAGE_SIZE = 20;

// What a failed first page says, per list (empty-states design §1). A
// search inside a tab fails with that tab's line.
const LOAD_FAILURE: Record<Tab, string> = {
  connections: "Couldn't load your connections.",
  following: "Couldn't load who you follow.",
  followers: "Couldn't load your followers.",
  suggestions: "Couldn't load suggestions.",
};

export function NetworkPageClient() {
  const [tab, setTab] = useState<Tab>("connections");
  const [counts, setCounts] = useState<Counts | null>(null);

  // Cached per-tab state. Suggestions has its own pool that doesn't paginate
  // the same way, so we treat it specially below.
  const [users, setUsers] = useState<ListUser[]>([]);
  const [suggestions, setSuggestions] = useState<SuggestionUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [tabTotal, setTabTotal] = useState(0);
  const [query, setQuery] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [suggestionFilter, setSuggestionFilter] = useState<
    "all" | "orgs" | "mutuals" | "major"
  >("all");

  // Debounce query — server hit per keystroke would be wasteful.
  useEffect(() => {
    const id = window.setTimeout(() => setDebouncedQ(query.trim()), 220);
    return () => window.clearTimeout(id);
  }, [query]);

  // Network tour: the last of its three parts (Campus, the profile, here;
  // TOUR_ORDER in src/lib/tour/campus-tour-steps.ts), started by the profile
  // part's hand-on (the pending flag) or ?welcome=1.
  useEffect(() => {
    if (typeof window === "undefined") return;
    // Desktop-only. Mobile network tour is wired in `useMobileTour` and
    // targets `#otto-mobile-tour-network-tabs` + the Otto tab in the
    // bottom bar. Skip here so the engine doesn't fall back to a
    // centered bubble with desktop-targeted selectors that don't exist.
    if (window.matchMedia("(max-width: 899px)").matches) return;
    const params = new URLSearchParams(window.location.search);
    const fromUrl = params.get("welcome") === "1";
    let fromPending = false;
    try { fromPending = localStorage.getItem("vibe_tour_pending") === "network"; } catch {}
    if (!fromUrl && !fromPending) return;
    const seenKey = "vibe_network_tour_seen_v1";
    if (localStorage.getItem(seenKey) === "1") {
      stripWelcomeParam();
      try { localStorage.removeItem("vibe_tour_pending"); } catch {}
      return;
    }
    let cancelled = false;
    loadOttoTourScript().then(() => {
      if (cancelled) return;
      window.OttoTour?.start(
        [
          {
            selector: "#network-tabs",
            title: "Your <span class=\"accent\">people</span>, sorted.",
            body: "Your connections, who you follow, your followers, and people you may know from your clubs.",
          },
          {
            // The last part of the tour (Dec 3): Otto was met on Campus, so
            // this one shows where Settings lives.
            selector: '#vibe-left-nav a[href="/settings"]',
            title: "Your <span class=\"accent\">settings</span>.",
            body: "Light or Night, notifications, your school email, and this tour again, any time.",
            endLabel: "Got it",
          },
        ],
        {
          onDone: () => {
            try {
              localStorage.setItem(seenKey, "1");
              localStorage.removeItem("vibe_tour_pending");
            } catch {}
            stripWelcomeParam();
          },
          onSkip: () => {
            try {
              localStorage.setItem(seenKey, "1");
              localStorage.removeItem("vibe_tour_pending");
            } catch {}
            stripWelcomeParam();
          },
        },
      );
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Counts refetched after follow toggles + on first mount.
  const refreshCounts = useCallback(async () => {
    try {
      const res = await fetch("/api/me/connections-summary", {
        cache: "no-store",
      });
      const data = await res.json();
      if (res.ok && data?.ok && data.counts) setCounts(data.counts as Counts);
    } catch {
      /* keep prior counts on error */
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/me/connections-summary", {
          cache: "no-store",
        });
        const data = await res.json();
        if (cancelled) return;
        if (res.ok && data?.ok && data.counts) {
          setCounts(data.counts as Counts);
        }
      } catch {
        /* keep prior counts on error */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // A failed first page. LoadFailed renders in the list's place, never the
  // empty copy ("No followers yet") a failed read used to show. Retry bumps
  // retryTick, which reruns the fetch below for the same tab and search.
  const [loadErr, setLoadErr] = useState<LoadFailure | null>(null);
  const [retryTick, setRetryTick] = useState(0);

  // Fetch the current tab's first page when tab/query changes, or on Retry.
  // All setState calls live inside the async IIFE — the synchronous effect
  // body only bumps a sequence number used to discard stale responses.
  // Each run loads a different list (or retries a failed one), so the
  // skeleton shows until it lands and a failure is LoadFailed, not a toast.
  const requestSeq = useRef(0);
  useEffect(() => {
    const seq = ++requestSeq.current;
    (async () => {
      setLoading(true);
      setLoadErr(null);
      setUsers([]);
      setSuggestions([]);
      setHasMore(false);

      // vibeRequest never throws. A 2xx without the array is a failure
      // too, never an empty list.
      const failure = LOAD_FAILURE[tab];
      if (tab === "suggestions") {
        const r = await vibeRequest<{ suggestions?: SuggestionUser[] }>(
          `/api/me/suggested-connections?limit=${PAGE_SIZE}`,
          { cache: "no-store", quiet: true, failure },
        );
        if (seq !== requestSeq.current) return;
        if (r.ok && Array.isArray(r.data.suggestions)) {
          setSuggestions(r.data.suggestions);
          setTabTotal(r.data.suggestions.length);
        } else {
          setLoadErr(asLoadFailure(r, failure));
          setTabTotal(0);
        }
        setLoading(false);
        return;
      }

      const params = new URLSearchParams({
        limit: String(PAGE_SIZE),
        offset: "0",
      });
      if (debouncedQ.length > 0) params.set("q", debouncedQ);
      const r = await vibeRequest<{
        users?: ListUser[];
        total?: number;
        has_more?: boolean;
      }>(`/api/me/${tab}?${params.toString()}`, {
        cache: "no-store",
        quiet: true,
        failure,
      });
      if (seq !== requestSeq.current) return;
      if (r.ok && Array.isArray(r.data.users)) {
        setUsers(r.data.users);
        setTabTotal(r.data.total ?? r.data.users.length);
        setHasMore(Boolean(r.data.has_more));
      } else {
        setLoadErr(asLoadFailure(r, failure));
        setTabTotal(0);
      }
      setLoading(false);
    })();
  }, [tab, debouncedQ, retryTick]);

  const loadMore = async () => {
    if (loading || !hasMore || tab === "suggestions") return;
    // Same stale-response guard as the first-page fetch: a tab switch or a
    // new search mid-request must not append this page to the new list.
    const seq = requestSeq.current;
    setLoading(true);
    const params = new URLSearchParams({
      limit: String(PAGE_SIZE),
      offset: String(users.length),
    });
    if (debouncedQ.length > 0) params.set("q", debouncedQ);
    // vibeRequest never throws: an HTML 500 page used to make res.json()
    // reject unhandled. A failure toasts and the button comes back.
    const r = await vibeRequest<{ users?: ListUser[]; has_more?: boolean }>(
      `/api/me/${tab}?${params.toString()}`,
      { cache: "no-store", failure: "Couldn't load more people." },
    );
    if (seq !== requestSeq.current) return;
    if (r.ok && Array.isArray(r.data.users)) {
      const more = r.data.users;
      setUsers((prev) => [...prev, ...more]);
      setHasMore(Boolean(r.data.has_more));
    }
    setLoading(false);
  };

  // After a follow/unfollow inside a card, splice the new state in place so
  // the UI doesn't need a full refetch. Counts get a background refresh.
  const onCardStateChange = useCallback(
    (id: string, next: UserCardProps["follow_state"]) => {
      setUsers((prev) =>
        prev.map((u) => (u.id === id ? { ...u, follow_state: next } : u)),
      );
      setSuggestions((prev) =>
        prev.map((u) => (u.id === id ? { ...u, follow_state: next } : u)),
      );
      void refreshCounts();
    },
    [refreshCounts],
  );

  const filteredSuggestions = useMemo(() => {
    let pool = suggestions;
    const q = debouncedQ.toLowerCase();
    if (q.length > 0) {
      pool = pool.filter((u) => {
        const name = (u.name ?? "").toLowerCase();
        const handle = (u.handle ?? "").toLowerCase();
        return name.includes(q) || handle.includes(q);
      });
    }
    if (suggestionFilter === "orgs")
      pool = pool.filter((u) => u.shared_org_count > 0);
    else if (suggestionFilter === "mutuals")
      pool = pool.filter((u) => u.mutual_count > 0);
    else if (suggestionFilter === "major")
      pool = pool.filter((u) => u.same_major);
    return pool;
  }, [suggestions, debouncedQ, suggestionFilter]);

  const ring = tab === "suggestions" ? null : tab;

  return (
    <main
      className={`vibe-network-main vnet ${VIBE_BLOOM_HOST_NETWORK}`}
      style={{
        // The page's wash comes from the host class (`--network-backdrop`),
        // or from the drifting <VibeBloom> layer when motion is allowed
        // (components/bloom/VibeBloom.tsx). Everything on it is a token, so
        // Night and Light come from the same rules (network.css).
        color: "var(--charcoal)",
        borderRight: "1px solid var(--hairline)",
        padding: "36px 40px 80px",
        minWidth: 0,
      }}
    >
      <VibeBloom variant="network" column />
      <div style={{ position: "relative", maxWidth: 860 }}>
        <header className="vnet-head">
          <div>
            <h1 className="vnet-title">
              Your people<span className="vnet-dot">.</span>
            </h1>
            <p className="vnet-sub">
              Who you follow, who follows you, and people you may know from your clubs, your major and the
              people you both follow.
            </p>
          </div>
          <OrbitMark counts={counts} active={ring} />
        </header>

        <div id="network-tabs">
          <NetworkTabs tab={tab} counts={counts} suggestionsCount={suggestions.length} onSelect={setTab} />
        </div>

        <div className="vnet-tools">
          <SearchBar
            query={query}
            onChange={setQuery}
            placeholder={tab === "suggestions" ? "Search suggestions" : `Search ${TAB_LABEL[tab].toLowerCase()}`}
          />
          {tab === "suggestions" ? (
            <SuggestionFilters value={suggestionFilter} onChange={setSuggestionFilter} />
          ) : null}
        </div>

        <div role="tabpanel" aria-label={TAB_LABEL[tab]}>
          {tab === "suggestions" ? (
            <SuggestionsList
              loading={loading}
              loadErr={loadErr}
              onRetry={() => setRetryTick((n) => n + 1)}
              users={filteredSuggestions}
              isFiltered={debouncedQ.length > 0 || suggestionFilter !== "all"}
              onStateChange={onCardStateChange}
            />
          ) : (
            <ListBody
              tab={tab}
              loading={loading}
              loadErr={loadErr}
              onRetry={() => setRetryTick((n) => n + 1)}
              users={users}
              tabTotal={tabTotal}
              hasMore={hasMore}
              onLoadMore={loadMore}
              onStateChange={onCardStateChange}
              isFiltered={debouncedQ.length > 0}
            />
          )}
        </div>
      </div>
    </main>
  );
}

function NetworkTabs({
  tab,
  counts,
  suggestionsCount,
  onSelect,
}: {
  tab: Tab;
  counts: Counts | null;
  suggestionsCount: number;
  onSelect: (t: Tab) => void;
}) {
  const countFor = (t: Tab): number | null => {
    if (t === "suggestions") return suggestionsCount > 0 ? suggestionsCount : null;
    if (!counts) return null;
    return counts[t];
  };

  return (
    <div role="tablist" aria-label="People" className="vnet-tabs">
      {TAB_ORDER.map((t) => {
        const count = countFor(t);
        return (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            type="button"
            onClick={() => onSelect(t)}
            className="vnet-tab"
          >
            {TAB_LABEL[t]}
            {count !== null ? <span className="vnet-count">{count}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

function SearchBar({
  query,
  onChange,
  placeholder,
}: {
  query: string;
  onChange: (v: string) => void;
  placeholder: string;
}) {
  return (
    <div className="vnet-search">
      <SearchGlyph />
      <input
        type="search"
        value={query}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
      />
      {query ? (
        <button type="button" className="vnet-clear" aria-label="Clear search" onClick={() => onChange("")}>
          <CrossGlyph />
        </button>
      ) : null}
    </div>
  );
}

function SuggestionFilters({
  value,
  onChange,
}: {
  value: "all" | "orgs" | "mutuals" | "major";
  onChange: (v: "all" | "orgs" | "mutuals" | "major") => void;
}) {
  const opts: Array<{ id: "all" | "orgs" | "mutuals" | "major"; label: string }> = [
    { id: "all", label: "Everyone" },
    { id: "orgs", label: "From your clubs" },
    { id: "mutuals", label: "You both follow" },
    { id: "major", label: "Your major" },
  ];
  return (
    <div className="vnet-filters" role="group" aria-label="Show">
      {opts.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={value === o.id}
          onClick={() => onChange(o.id)}
          className="vnet-filter"
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function ListBody({
  tab,
  loading,
  loadErr,
  onRetry,
  users,
  tabTotal,
  hasMore,
  onLoadMore,
  onStateChange,
  isFiltered,
}: {
  tab: Tab;
  loading: boolean;
  loadErr: LoadFailure | null;
  onRetry: () => void;
  users: ListUser[];
  tabTotal: number;
  hasMore: boolean;
  onLoadMore: () => void;
  onStateChange: (id: string, next: UserCardProps["follow_state"]) => void;
  isFiltered: boolean;
}) {
  // A failed first page is never "No followers yet" or "Nothing matches
  // that search." (empty-states design §1).
  if (loadErr) return <LoadFailed failure={loadErr} onRetry={onRetry} />;
  if (loading && users.length === 0) return <SkeletonList />;
  if (users.length === 0) return <EmptyState tab={tab} isFiltered={isFiltered} />;
  const left = Math.max(0, tabTotal - users.length);
  return (
    <>
      <ul className="vnet-list">
        {users.map((u) => (
          <li key={u.id}>
            <UserCard {...u} onStateChange={(next) => onStateChange(u.id, next)} />
          </li>
        ))}
      </ul>
      {hasMore ? (
        <div className="vnet-more">
          <button
            type="button"
            onClick={onLoadMore}
            disabled={loading}
            aria-busy={loading}
            className={vbButton({ variant: "secondary" })}
          >
            {loading ? "Loading…" : left > 0 ? `Show ${left} more` : "Show more"}
          </button>
        </div>
      ) : null}
    </>
  );
}

function SuggestionsList({
  loading,
  loadErr,
  onRetry,
  users,
  isFiltered,
  onStateChange,
}: {
  loading: boolean;
  loadErr: LoadFailure | null;
  onRetry: () => void;
  users: SuggestionUser[];
  isFiltered: boolean;
  onStateChange: (id: string, next: UserCardProps["follow_state"]) => void;
}) {
  // A failed load is never "Nothing to suggest yet".
  if (loadErr) return <LoadFailed failure={loadErr} onRetry={onRetry} />;
  if (loading && users.length === 0) return <SkeletonList />;
  if (users.length === 0) return <EmptyState tab="suggestions" isFiltered={isFiltered} />;
  return (
    <ul className="vnet-list">
      {users.map((u) => (
        <li key={u.id}>
          <UserCard {...u} reason={u.reason} onStateChange={(next) => onStateChange(u.id, next)} />
        </li>
      ))}
    </ul>
  );
}

function SkeletonList() {
  return (
    <div aria-hidden>
      {[0, 1, 2, 3, 4].map((i) => (
        <div key={i} className="vnet-skel">
          <i />
          <span>
            <i style={{ width: `${46 - i * 4}%`, height: 13 }} />
            <i style={{ width: `${68 - i * 5}%`, height: 10 }} />
          </span>
        </div>
      ))}
    </div>
  );
}

// What an empty list says: what the list is, how it fills, and one way to
// start. Plain words, each true of the app today.
const EMPTY: Record<Tab, { title: string; body: string; cta: { href: string; label: string } }> = {
  connections: {
    title: "No connections yet.",
    body: "A connection is someone you follow who follows you back. Your clubs are the easiest place to start.",
    cta: { href: "/campus?tab=orgs", label: "Find your clubs" },
  },
  following: {
    title: "You're not following anyone yet.",
    body: "Follow the people you want to keep up with. Your clubs' members and the Suggestions tab are good places to look.",
    cta: { href: "/campus?tab=orgs", label: "Browse clubs" },
  },
  followers: {
    title: "No followers yet.",
    body: "People find you through your clubs, your posts and the events you go to.",
    cta: { href: "/campus?tab=feed", label: "Open Campus" },
  },
  suggestions: {
    title: "No one to suggest yet.",
    body: "Suggestions come from your clubs, your major and the people you both follow. Join a club or two and look again.",
    cta: { href: "/campus?tab=orgs", label: "Find clubs to join" },
  },
};

function EmptyState({ tab, isFiltered }: { tab: Tab; isFiltered: boolean }) {
  if (isFiltered) {
    return (
      <div className="vnet-empty vnet-empty--small">
        <p>No one matches that.</p>
      </div>
    );
  }
  const c = EMPTY[tab];
  return (
    <div className="vnet-empty">
      <EmptyOrbit />
      <h2 className="vnet-empty-title">{c.title}</h2>
      <p>{c.body}</p>
      <Link href={c.cta.href} className={vbButton({ variant: "primary" })}>
        {c.cta.label}
      </Link>
    </div>
  );
}
