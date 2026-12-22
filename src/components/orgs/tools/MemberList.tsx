"use client";

/**
 * The rows of the Members and Officers pages: photo, name, @handle and
 * title, the role chip for the owner and officers. A row someone may act on
 * is a button that opens their choices; anyone else's is a plain row, so a
 * tap never opens an empty sheet. For the officers, when the club's
 * attendance read came back, each member's row gets one more line: how many
 * of the club's events this term they came to (Dec 16, 2026; design call c).
 */
import type { CSSProperties, JSX } from "react";

import { busyStyle } from "@/components/orgs/club-tool-styles";
import { memberAttendanceLine } from "@/lib/orgs/attendance-words";

import { roleWord, type MemberAction } from "./member-rules";
import { Chevron, PersonLine, cardStyle, chipStyle, personRowStyle, rowItemStyle } from "./tools-ui";
import type { MemberAttendance, MemberRow } from "./types";

export function MemberList({
  rows,
  selfId,
  actionsFor,
  busyId,
  onOpen,
  attendance = null,
}: {
  rows: MemberRow[];
  selfId: string;
  actionsFor: (m: MemberRow) => MemberAction[];
  busyId: string | null;
  onOpen: (m: MemberRow) => void;
  /** Officers only: each member's "Came to N events this term" (design call c). */
  attendance?: MemberAttendance;
}): JSX.Element {
  return (
    <ul style={cardStyle}>
      {rows.map((m) => {
        const you = m.user_id === selfId;
        const chips = (
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
            {you ? <span style={{ ...chipStyle, background: "transparent", color: "var(--ink-muted)", padding: 0 }}>You</span> : null}
            {m.role === "owner" || m.role === "admin" ? <span style={chipStyle}>{roleWord(m.role)}</span> : null}
          </span>
        );
        const person = (
          <PersonLine name={m.name} handle={m.handle} avatarUrl={m.avatar_url} sub={m.title ?? undefined} end={chips} />
        );
        // Attendance (design call c): its own line under the name, so the
        // title and @handle keep their room on a 375px phone.
        // A member the count left out (a restricted account, or someone who
        // joined after the read) gets no line rather than a wrong "None yet".
        const came = attendance?.get(m.user_id);
        const cameLine = came === undefined ? null : memberAttendanceLine(came);
        const line = cameLine ? (
          <span style={{ display: "flex", flexDirection: "column", flex: 1, minWidth: 0 }}>
            {person}
            <span style={attendanceStyle}>{cameLine}</span>
          </span>
        ) : (
          person
        );
        const actionable = actionsFor(m).length > 0;
        return (
          <li key={m.user_id} style={rowItemStyle}>
            {actionable ? (
              <button
                type="button"
                className="vibe-press"
                disabled={busyId === m.user_id}
                aria-haspopup="dialog"
                aria-label={`${m.name || m.handle || "Member"}${m.title ? `, ${m.title}` : ""}, ${roleWord(m.role)}${cameLine ? `. ${cameLine}` : ""}. Options`}
                onClick={() => onOpen(m)}
                style={{ ...personRowStyle, ...busyStyle(busyId === m.user_id) }}
              >
                {line}
                <Chevron />
              </button>
            ) : (
              <div style={{ ...personRowStyle, cursor: "default" }}>{line}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

const attendanceStyle: CSSProperties = {
  display: "block",
  // Under the name: the photo (40) and the gap (12).
  paddingLeft: 52,
  marginTop: 2,
  fontSize: 12.5,
  lineHeight: "17px",
  color: "var(--ink-muted)",
  textAlign: "left",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};
