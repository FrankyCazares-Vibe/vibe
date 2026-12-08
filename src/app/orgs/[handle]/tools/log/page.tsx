import type { CSSProperties } from "react";
import type { Metadata } from "next";
import Link from "next/link";

import { initialsForOrg, orgMarkBackground } from "@/components/campus/tonight/org-mark";
import { quietStyle, titleStyle } from "@/components/orgs/club-tool-styles";
import type { ToolsClub } from "@/components/orgs/tools/types";

import { ToolsFailed, ToolsPage } from "../frame";
import { loadOfficerClub, toolsPath } from "../load-officer-club";
import { ClubLogScreen } from "./ClubLogScreen";

/**
 * `/orgs/<handle>/tools/log`: the Club log (Franky, Dec 7, 2026; design
 * vibe-marketing/design-boards/2026-12-06-posting, board L). Which officer
 * posted, changed an event, let people in or changed the page, for the
 * club's current owner and officers only (`loadOfficerClub`; the route
 * checks again). Nobody can edit or delete a line; lines go after a year.
 */
export const metadata: Metadata = {
  title: "Club log · Vibe",
  robots: { index: false },
};

type Props = { params: Promise<{ handle: string }> };

export default async function ClubLogPage({ params }: Props) {
  const { handle } = await params;
  const loaded = await loadOfficerClub(handle, "log");
  if (loaded.status !== "ok") return <ToolsFailed />;
  const { club } = loaded;

  return (
    <ToolsPage viewerId={loaded.userId}>
      <header style={{ marginBottom: 22 }}>
        <Link href={toolsPath(club.handle)} className="vibe-press" style={backLinkStyle}>
          <svg aria-hidden width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
            <path d="M15 18l-6-6 6-6" />
          </svg>
          <span>Club tools</span>
        </Link>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 6 }}>
          <ClubMark club={club} />
          <h1 style={{ ...titleStyle, margin: 0 }}>Club log.</h1>
        </div>
        <p style={{ ...quietStyle, marginTop: 8, fontSize: 14, color: "var(--ink-2)" }}>
          Only officers see this. Kept for a year.
          <br />
          Nothing about what members read or tap.
        </p>
      </header>
      <ClubLogScreen handle={club.handle} />
    </ToolsPage>
  );
}

/** A logo URL the page may put in CSS: the app's own path or https only. */
function safeLogo(raw: string | null): string | null {
  if (!raw) return null;
  const u = raw.trim();
  if (!((u.startsWith("/") && !u.startsWith("//")) || /^https:\/\//i.test(u))) return null;
  // JSON.stringify quotes the URL, so a ")" in it can't end the url().
  return `url(${JSON.stringify(u)})`;
}

/** The club's square mark beside the title: its logo over its colour, or its initials on it. */
function ClubMark({ club }: { club: ToolsClub }) {
  const logo = safeLogo(club.logoUrl);
  const tile = orgMarkBackground(club.id);
  return (
    <span
      aria-hidden
      style={{
        width: 32,
        height: 32,
        flexShrink: 0,
        borderRadius: 9,
        background: logo ? `${logo} center / cover no-repeat, ${tile}` : tile,
        color: "#FAF7F2",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        fontFamily: "Fraunces, serif",
        fontWeight: 800,
        fontSize: 12,
      }}
    >
      {logo ? null : initialsForOrg(club.name)}
    </span>
  );
}

const backLinkStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 2,
  minHeight: 44,
  marginLeft: -6,
  padding: "0 6px",
  color: "var(--ink-2)",
  fontFamily: "DM Sans, sans-serif",
  fontSize: 14,
  fontWeight: 600,
  textDecoration: "none",
};
