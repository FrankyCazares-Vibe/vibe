"use client";

import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";

import { ConfirmDialog, useReportedPostIds } from "@/app/campus/campus-home";
import { ReportSheet } from "@/components/safety/ReportSheet";
import { vibeRequest } from "@/lib/feedback/request";
import { toast } from "@/lib/feedback/toast";
import { clubInitials, clubMarkPaint } from "@/lib/orgs/club-color";

/**
 * A club's posts on /orgs/<handle>, with Report and Delete in each post's
 * ⋯ menu (Dec 9, 2026, cohesion 2.3: rows like the feed's, not cards in a
 * card with a "Report post" button under each).
 *
 * WHY IT IS A CLIENT FILE. The page is a server component, so a Report button
 * (state plus ReportSheet) and the `vibe:content-reported` listener can't live
 * there. The page still reads and filters the posts (service role, removed and
 * restricted authors dropped) and hands this list plain rows, dates already
 * formatted: a date formatted here would be the server's time zone in the HTML
 * and the student's after hydration.
 *
 * WHAT A REPORT DOES HERE. The post leaves this list once the report sheet has
 * closed, for this visit only. The page reads posts with the service role and
 * no report filter, so a reload brings it back; the campus feed is where
 * hiding a reported post for good matters (critic-s1 item 3, accepted).
 *
 * DELETE (S68 officer tools, C3/C5). A current owner / admin with no
 * restriction (`officerMayDelete`, decided by the server page with the same
 * rule DELETE /api/posts/[id] applies) gets "Delete post" on every post here,
 * and anyone gets it on a post they wrote. A moderator-removed post is never
 * listed, so there is none to guard against. A deleted post leaves the list
 * at once and a reload doesn't bring it back: it's gone from the database.
 */

/** This page's own phone breakpoint, copied from OrgContent.tsx (not exported
 *  there): globals.css swaps the 2-column grid for tabs at 720px, and the
 *  report shell follows the layout the student is actually looking at. */
const PHONE_QUERY = "(max-width: 720px)";

function subscribePhone(onChange: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => {};
  }
  const mq = window.matchMedia(PHONE_QUERY);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}

function isPhoneNow(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia(PHONE_QUERY).matches;
}

/** Server always renders the desktop shell; the client reads the real
 *  viewport on the first paint after hydration. */
function serverSnapshot(): boolean {
  return false;
}

/** One post as the server page hands it over. */
export type OrgPostItem = {
  id: string;
  content: string;
  media_url: string | null;
  /** The short age, "2d" or "Nov 3" (the feed's), worked out by the server page. */
  date_label: string;
  /** Every edited published post says so (founder decision). */
  edited: boolean;
  /**
   * The viewer wrote it. Nothing else about the officer reaches this list: a
   * club's post shows the club alone (Franky, Dec 7, 2026; club-voice.ts).
   */
  mine: boolean;
};

export function OrgPostsList({
  posts,
  orgId,
  orgName,
  orgLogoUrl,
  viewerId,
  officerMayDelete,
}: {
  posts: OrgPostItem[];
  /** The club's id: its one colour behind the initials (club-color.ts). */
  orgId: string;
  orgName: string;
  orgLogoUrl: string | null;
  /** The signed-in viewer; null for a signed-out visitor, who gets no Report. */
  viewerId: string | null;
  /** A current owner / admin of the club with no restriction in force. */
  officerMayDelete: boolean;
}) {
  const phone = useSyncExternalStore(subscribePhone, isPhoneNow, serverSnapshot);
  // Posts reported on this visit. Kept as a set rather than a copy of
  // `posts`, so a server refresh of the page (a join, say) can't bring one
  // back.
  const [reported, setReported] = useState<ReadonlySet<string>>(() => new Set());
  // One sheet for the whole list, outside the rows: dropping the reported row
  // can never unmount the sheet that reported it.
  const [reportFor, setReportFor] = useState<OrgPostItem | null>(null);
  // Deleted on this visit; the confirm open for a post, and whether its
  // DELETE is out. Focus goes back to the button that opened the confirm.
  const [deleted, setDeleted] = useState<ReadonlySet<string>>(() => new Set());
  const [deleteFor, setDeleteFor] = useState<OrgPostItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const deleteTriggerRef = useRef<HTMLButtonElement | null>(null);

  const closeDelete = useCallback(() => {
    setDeleteFor(null);
    deleteTriggerRef.current?.focus();
  }, []);

  const confirmDelete = useCallback(async () => {
    if (!deleteFor || deleting) return;
    const postId = deleteFor.id;
    setDeleting(true);
    const r = await vibeRequest(`/api/posts/${encodeURIComponent(postId)}`, {
      method: "DELETE",
      failure: "Couldn't delete this post.",
    });
    setDeleting(false);
    if (!r.ok) {
      // vibeRequest has said why; the post stays.
      closeDelete();
      return;
    }
    setDeleteFor(null);
    setDeleted((prev) => new Set(prev).add(postId));
    toast({ message: "Post deleted", tone: "info" });
  }, [deleteFor, deleting, closeDelete]);

  const dropReportedPost = useCallback(
    (postId: string) => setReported((prev) => new Set(prev).add(postId)),
    [],
  );
  useReportedPostIds(dropReportedPost);

  const visible = posts.filter((p) => !reported.has(p.id) && !deleted.has(p.id));

  return (
    <>
      {/* The feed's shape (Dec 9, 2026, cohesion 2.3): one post per row on a
          hairline, the club's mark in its one colour, its name, the short
          age ("2d"), the words and the photo. Report and Delete live in the
          ⋯ menu, not as a serif button under every post. */}
      <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {visible.map((p, i) => (
          <li key={p.id} style={i > 0 ? { borderTop: "1px solid var(--hairline)" } : undefined}>
            <article style={{ padding: "14px 0", display: "flex", gap: 12, minWidth: 0 }}>
              <span
                aria-hidden
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 10,
                  flexShrink: 0,
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  background: clubMarkPaint(orgId, orgLogoUrl),
                  fontFamily: "var(--font-display)",
                  fontWeight: 800,
                  fontSize: 14,
                  color: "var(--charcoal)",
                }}
              >
                {!orgLogoUrl ? clubInitials(orgName) : null}
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, minHeight: 24, minWidth: 0 }}>
                  <span style={nameStyle}>{orgName}</span>
                  <span style={ageStyle}>
                    {p.date_label ? `· ${p.date_label}` : null}
                    {p.edited ? " · Edited" : null}
                  </span>
                  <span style={{ flex: 1 }} />
                  {/* Signed out there is nobody to file a report as; on your
                      own post the route says no, so Report is off there.
                      Delete: an owner or admin on any post here, anyone on
                      their own (C5). */}
                  {viewerId ? (
                    <PostMenu
                      report={!p.mine ? () => setReportFor(p) : null}
                      remove={
                        officerMayDelete || p.mine
                          ? (trigger) => {
                              deleteTriggerRef.current = trigger;
                              setDeleteFor(p);
                            }
                          : null
                      }
                    />
                  ) : null}
                </div>
                <p style={bodyStyle}>{p.content}</p>
                {p.media_url ? (
                  <img src={p.media_url} alt={`Photo posted by ${orgName}`} style={photoStyle} />
                ) : null}
              </div>
            </article>
          </li>
        ))}
      </ul>
      {visible.length === 0 ? (
        <p style={{ margin: 0, padding: "12px 0", fontSize: 14, lineHeight: "20px", color: "var(--ink-2)" }}>
          No other posts to show.
        </p>
      ) : null}

      {reportFor ? (
        // Bottom sheet on the phone layout, centered dialog on the desktop
        // grid, the same split OrgContent makes for "Report this club".
        <ReportSheet
          variant={phone ? "sheet" : "modal"}
          target={{
            type: "post",
            id: reportFor.id,
            // No Block here: a club's post speaks as the club, and offering
            // "Block @officer" would name them (club-voice.ts). The report
            // reaches Vibe's moderators, who know who wrote it.
          }}
          onClose={() => setReportFor(null)}
        />
      ) : null}

      {deleteFor ? (
        <ConfirmDialog
          message={
            deleteFor.mine
              ? "Delete this post? This can't be undone."
              : `Delete this post from ${orgName}? This can't be undone.`
          }
          confirmLabel="Delete post"
          busyLabel="Deleting…"
          cancelLabel="Keep it"
          busy={deleting}
          onConfirm={() => void confirmDelete()}
          onCancel={closeDelete}
        />
      ) : null}
    </>
  );
}

/**
 * A post's ⋯ menu: Report post (not on your own), Delete post (yours, or
 * any post for an officer). The club ⋯ menu's pattern (OrgMenu.tsx): a 44px
 * round trigger, a menu under it, arrow keys between the rows, Escape or a
 * tap outside closes it and focus goes back to the trigger. Nothing to
 * offer, no button.
 */
function PostMenu({
  report,
  remove,
}: {
  report: (() => void) | null;
  /** Gets the trigger, so the confirm can hand focus back to it. */
  remove: ((trigger: HTMLButtonElement | null) => void) | null;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const rows = () => Array.from(wrapRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
    rows()[0]?.focus();
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      const list = rows();
      const at = list.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const step = e.key === "ArrowDown" ? 1 : -1;
        list[(at + step + list.length) % list.length]?.focus();
        return;
      }
      if (e.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!report && !remove) return null;
  return (
    <div ref={wrapRef} style={{ position: "relative", flexShrink: 0, margin: "-10px -10px -10px 0" }}>
      <button
        ref={triggerRef}
        type="button"
        aria-label="Post options"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((v) => !v)}
        className="vibe-press"
        style={triggerStyle}
      >
        <svg width="18" height="18" viewBox="0 0 16 16" aria-hidden>
          <circle cx="3.5" cy="8" r="1.4" fill="currentColor" />
          <circle cx="8" cy="8" r="1.4" fill="currentColor" />
          <circle cx="12.5" cy="8" r="1.4" fill="currentColor" />
        </svg>
      </button>
      {open ? (
        <div id={menuId} role="menu" aria-label="Post options" style={menuStyle}>
          {report ? (
            <button
              type="button"
              role="menuitem"
              style={itemStyle}
              onClick={() => {
                setOpen(false);
                report();
              }}
            >
              Report post
            </button>
          ) : null}
          {remove ? (
            <button
              type="button"
              role="menuitem"
              aria-haspopup="dialog"
              style={{ ...itemStyle, color: "var(--error-ink)" }}
              onClick={() => {
                setOpen(false);
                remove(triggerRef.current);
              }}
            >
              Delete post
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

// ── Looks: theme tokens (the page is a night island) ─────────────────────────

const nameStyle: CSSProperties = {
  minWidth: 0,
  fontSize: 14.5,
  fontWeight: 700,
  lineHeight: "20px",
  color: "var(--charcoal)",
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
};

const ageStyle: CSSProperties = {
  flexShrink: 0,
  fontSize: 13,
  lineHeight: "18px",
  color: "var(--ink-2)",
  whiteSpace: "nowrap",
};

const bodyStyle: CSSProperties = {
  margin: "2px 0 0",
  fontSize: 15,
  lineHeight: "22px",
  color: "var(--ink-body)",
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
};

const photoStyle: CSSProperties = {
  display: "block",
  width: "100%",
  height: "auto",
  marginTop: 10,
  borderRadius: 12,
  border: "1px solid var(--hairline)",
};

const triggerStyle: CSSProperties = {
  width: 44,
  height: 44,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  borderRadius: 999,
  border: "none",
  background: "transparent",
  color: "var(--ink-2)",
  cursor: "pointer",
  WebkitTapHighlightColor: "transparent",
};

const menuStyle: CSSProperties = {
  position: "absolute",
  top: "calc(100% - 4px)",
  right: 0,
  zIndex: 50,
  minWidth: 180,
  maxWidth: "calc(100vw - 32px)",
  padding: 6,
  borderRadius: 14,
  background: "var(--paper)",
  border: "1px solid var(--hairline)",
  boxShadow: "0 12px 32px rgba(0,0,0,0.28)",
  display: "flex",
  flexDirection: "column",
};

const itemStyle: CSSProperties = {
  minHeight: 44,
  padding: "0 14px",
  border: "none",
  borderRadius: 10,
  background: "transparent",
  textAlign: "left",
  fontFamily: "var(--font-body)",
  fontSize: 14,
  fontWeight: 700,
  color: "var(--charcoal)",
  cursor: "pointer",
  whiteSpace: "nowrap",
  WebkitTapHighlightColor: "transparent",
};
