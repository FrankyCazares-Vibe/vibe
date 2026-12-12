"use client";

import "./kit/sky.css";
import "./kit/desk.css";
import "./otto-desk-computer.css";

import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";

import type { OttoPayload } from "@/app/api/me/otto/route";
import { deskClubParam } from "@/components/mobile/use-otto-desk";
import { vbButton } from "@/components/ui/vibe-button";
import { readSwitchedClub, sameHandle } from "@/lib/orgs/club-switch";
import { keepDeskInUrl, readDeskAs, useDeskAs } from "@/lib/otto/desk-as";
import { ottoTourSteps } from "@/lib/tour/campus-tour-steps";
import { useDesktopTourPart } from "@/lib/tour/use-desktop-tour";

import { OttoSky } from "./desk/OttoSky";
import { OttoDeskActingAs } from "./OttoDeskActingAs";
import { OttoDeskAsk } from "./OttoDeskAsk";
import { OttoDeskColumns } from "./OttoDeskColumns";
import { OttoMetrics } from "./OttoMetrics";
import { OttoPageLegacy } from "./OttoPageLegacy";
import { OttoSettings } from "./OttoSettings";
import { useOttoDesk } from "./use-otto-desk";
import { arriveFrom, travel, usePillGlide } from "./otto-motion";

/**
 * `/otto` on a computer: Otto's desk (Wave 2A, Nov 10, 2026; board D3).
 * A band of his sky with soft hills on top, then paper in three columns:
 * Ready for you | Scheduled + Otto saw | Done this week + Earlier, the
 * reminder box under the first two, and "Acting as" for people who run a
 * club. Nothing dims the page. Tabs Desk | Stats | Settings; `?tab=stats`
 * still opens Stats (the side panel links to it) and `?club=` keeps the club.
 *
 * `desk={false}` (OTTO_DESK=off, src/lib/otto/desk-flag.ts) draws today's
 * page unchanged (OttoPageLegacy.tsx).
 */

type Props = { initial: OttoPayload; desk?: boolean };
type Tab = "desk" | "stats" | "settings";

const TABS: { id: Tab; label: string }[] = [
  { id: "desk", label: "Desk" },
  { id: "stats", label: "Stats" },
  { id: "settings", label: "Settings" },
];

const TAB_ORDER: readonly Tab[] = TABS.map((t) => t.id);
const tabId = (t: Tab) => `odc-tab-${t}`;
const panelId = (t: Tab) => `odc-panel-${t}`;

function tabOf(raw: string | null): Tab {
  return raw === "stats" || raw === "settings" ? raw : "desk";
}

export function OttoPageClient({ initial, desk: deskOn = true }: Props) {
  if (!deskOn) return <OttoPageLegacy initial={initial} />;
  return <OttoDeskPage initial={initial} />;
}

function OttoDeskPage({ initial }: { initial: OttoPayload }) {
  const searchParams = useSearchParams();
  const urlClub = searchParams.get("club");
  const [tab, setTab] = useState<Tab>(tabOf(searchParams.get("tab")));
  const d = useOttoDesk(initial, urlClub);
  // Otto's tour, its last part on a computer (Dec 3, 2026): what needs you,
  // what's coming up and new, then Stats and Settings.
  useDesktopTourPart("otto", ottoTourSteps);
  const { desk, load } = d;

  const setActiveTab = useCallback((next: Tab) => {
    setTab(next);
    try {
      const url = new URL(window.location.href);
      if (next === "desk") url.searchParams.delete("tab");
      else url.searchParams.set("tab", next);
      window.history.replaceState(window.history.state, "", url.toString());
    } catch {
      /* no window */
    }
  }, []);

  // The tabs pattern: one Tab stop, arrows and Home/End move between tabs.
  const tabRefs = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({});
  const onTabKey = useCallback(
    (e: KeyboardEvent<HTMLButtonElement>) => {
      const i = TABS.findIndex((t) => t.id === tab);
      const to =
        e.key === "ArrowRight" ? (i + 1) % TABS.length
        : e.key === "ArrowLeft" ? (i - 1 + TABS.length) % TABS.length
        : e.key === "Home" ? 0
        : e.key === "End" ? TABS.length - 1
        : -1;
      if (to < 0) return;
      e.preventDefault();
      const next = TABS[to].id;
      setActiveTab(next);
      tabRefs.current[next]?.focus();
    },
    [tab, setActiveTab],
  );

  // Motion 1 (Nov 12): the ink pill glides to the tab picked, and the new
  // tab's content fades in from the side it travels from (otto-motion.ts).
  const pill = usePillGlide(tab);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const shownTab = useRef(tab);
  useLayoutEffect(() => {
    const from = shownTab.current;
    shownTab.current = tab;
    if (from !== tab) arriveFrom(panelRef.current, travel(TAB_ORDER, from, tab));
  }, [tab]);

  // The pick on this device (desk-as.ts), live: Acting as here, the phone's
  // Profile switch and the side panel all share it, and the latest choice
  // wins (Dec 11, 2026). With no pick yet, the club this browser last
  // switched to (club-switch.ts). The pick wins over the address: links to
  // /otto carry it, and the address only follows the desk (review, Dec 12).
  const pick = useDeskAs();
  const followed = useRef<string | null | undefined>(undefined);
  const { cancel } = d;
  useEffect(() => {
    if (!desk || desk.clubs.length === 0) return;
    // The store itself, not `pick` (the server's null while hydrating).
    void pick;
    const live = readDeskAs();
    const switchedHandle = live ? null : (readSwitchedClub()?.handle ?? null);
    const source = live ?? (switchedHandle ? `switch:${switchedHandle}` : null);
    if (followed.current === source) return;
    followed.current = source;
    const runs = (h: string | null) => !!h && desk.clubs.some((c) => sameHandle(c.handle, h));
    const target = live === "me" || runs(live) ? live : runs(switchedHandle) ? switchedHandle : null;
    if (!target) return;
    const now = deskClubParam(desk);
    // Already on screen: drop any read still on its way for an earlier pick
    // (two quick picks from another tab), so its answer can't land over this.
    if (target === now || (target !== "me" && sameHandle(target, now))) return cancel();
    void load(target);
  }, [pick, desk, load, cancel]);

  // The address names the desk on screen, however it got there (a pick here,
  // one followed from elsewhere, the server's default), so a reload, Back
  // and the side panel beside it agree with it.
  useEffect(() => {
    if (desk) keepDeskInUrl(deskClubParam(desk));
  }, [desk]);

  return (
    <div className="odc-page">
      <main className="odc-main" aria-busy={d.loading || undefined}>
        <h1 className="odc-sr">Otto</h1>
        <OttoSky
          variant="band"
          say={desk ? desk.say : "couldn't load your desk. try again in a sec."}
        />
        <div className="odc-bar">
          <div className="odc-tabs" role="tablist" aria-label="Otto">
            {TABS.map((t) => (
              <button
                key={t.id}
                ref={(el) => {
                  tabRefs.current[t.id] = el;
                }}
                id={tabId(t.id)}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                aria-controls={panelId(t.id)}
                tabIndex={tab === t.id ? 0 : -1}
                className={tab === t.id ? "odc-tab on" : "odc-tab"}
                onClick={() => setActiveTab(t.id)}
                onKeyDown={onTabKey}
              >
                {tab === t.id ? <span ref={pill} className="odc-tab-pill" aria-hidden="true" /> : null}
                <span className="odc-tab-tx">{t.label}</span>
              </button>
            ))}
          </div>
          {/* Stats counts the acting club's posts too, so the switch stays there. */}
          {desk && tab !== "settings" ? (
            <OttoDeskActingAs desk={desk} busy={d.loading} onPick={(c) => void d.pickClub(c)} />
          ) : null}
        </div>

        <div ref={panelRef} id={panelId(tab)} role="tabpanel" aria-labelledby={tabId(tab)}>
        {tab === "stats" ? (
          <div className="odc-wide">
            <OttoMetrics key={desk?.actingAs?.handle ?? "me"} club={desk?.actingAs ?? null} />
          </div>
        ) : tab === "settings" ? (
          <div className="odc-wide">
            <OttoSettings settings={initial.settings} />
          </div>
        ) : desk ? (
          <OttoDeskColumns
            desk={desk}
            failed={d.failed}
            busyId={d.busyId}
            onAccept={(item) => void d.accept(item)}
            onReminderDone={(item) => void d.reminderDone(item)}
            ask={<OttoDeskAsk className="odc-ask" onSaved={d.reminderSaved} />}
          />
        ) : (
          <div className="tx-host dk-card dk-fail odc-fail" role="alert">
            <i className="tx tx-paper" aria-hidden="true" />
            <p>
              <b>Your desk didn&rsquo;t load.</b> Everything on it is still where it was.
            </p>
            <div className="dk-fail-go">
              <button type="button" className={vbButton({ variant: "secondary" })} disabled={d.loading} aria-busy={d.loading || undefined} onClick={() => void d.reload()}>
                Try again
              </button>
            </div>
          </div>
        )}
        </div>
      </main>
    </div>
  );
}
