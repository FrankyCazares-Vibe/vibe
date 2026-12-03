"use client";

import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type JSX } from "react";
import { createPortal } from "react-dom";

import {
  SCHOOL_CHECK_DETAIL,
  SCHOOL_CHECK_LABEL,
  SCHOOL_CHECK_SVG,
  hasSchoolCheck,
  markColor,
} from "@/lib/profile/badge-marks";

/**
 * A person's green ring, "School email confirmed" (src/lib/profile/badge-marks.ts).
 * It draws nothing unless `confirmed` is exactly `true`: pass
 * `users.school_verified` (or the profile's own flag), never `open_access`.
 * Someone without it shows nothing, not an "unverified" word.
 *
 * It sits in its own spot beside the name, never inside it: the caller puts
 * it after the name's element, which keeps its own truncation.
 *
 * It is a button (at least 24×24): a tap or key press shows what it means.
 * - `variant="label"` (profiles): the ring and the words, and the
 *   explanation opens on its own line right under them.
 * - `variant="icon"` (lists): the ring alone, named for screen readers, and
 *   the explanation opens in a small bubble under it, drawn on <body> so a
 *   scrolling list or a glass panel can't clip it.
 *
 * `tone="night"` for a surface that is dark in both looks.
 */
export function SchoolCheck({
  confirmed,
  variant = "icon",
  tone = "auto",
  size,
}: {
  confirmed: unknown;
  variant?: "label" | "icon";
  tone?: "auto" | "night";
  size?: number;
}): JSX.Element | null {
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const noteId = useId();
  const btn = useRef<HTMLButtonElement | null>(null);
  const bubble = useRef<HTMLDivElement | null>(null);

  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    if (refocus) btn.current?.focus();
  }, []);

  // Escape closes it from anywhere; for the bubble, so do a click outside,
  // a scroll and a resize (it is placed once, as it opens).
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close(true);
    };
    document.addEventListener("keydown", onKey);
    if (variant !== "icon") return () => document.removeEventListener("keydown", onKey);
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node | null;
      if (t && (btn.current?.contains(t) || bubble.current?.contains(t))) return;
      close(false);
    };
    const onMove = () => close(false);
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("scroll", onMove, true);
    window.addEventListener("resize", onMove);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("scroll", onMove, true);
      window.removeEventListener("resize", onMove);
    };
  }, [open, variant, close]);

  if (!hasSchoolCheck({ school_verified: confirmed })) return null;

  const px = size ?? (variant === "label" ? 18 : 16);
  const color = markColor("schoolCheck", tone);
  const ring = (
    <svg width={px} height={px} viewBox={SCHOOL_CHECK_SVG.viewBox} fill="none" aria-hidden="true" focusable="false" style={{ flexShrink: 0, display: "block" }}>
      <circle
        cx={SCHOOL_CHECK_SVG.ring.cx}
        cy={SCHOOL_CHECK_SVG.ring.cy}
        r={SCHOOL_CHECK_SVG.ring.r}
        stroke="currentColor"
        strokeWidth={SCHOOL_CHECK_SVG.ring.strokeWidth}
      />
      <path
        d={SCHOOL_CHECK_SVG.check.d}
        stroke="currentColor"
        strokeWidth={SCHOOL_CHECK_SVG.check.strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );

  const toggle = () => {
    if (open) {
      setOpen(false);
      return;
    }
    if (variant === "icon" && btn.current) {
      const r = btn.current.getBoundingClientRect();
      const width = Math.min(280, window.innerWidth - 16);
      const left = Math.max(8, Math.min(r.left + r.width / 2 - width / 2, window.innerWidth - width - 8));
      setAt({ top: r.bottom + 6, left });
    }
    setOpen(true);
  };

  const note = (
    <>
      <strong style={{ fontWeight: 700 }}>{SCHOOL_CHECK_LABEL}.</strong> {SCHOOL_CHECK_DETAIL}
    </>
  );

  if (variant === "label") {
    return (
      <>
        <button
          ref={btn}
          type="button"
          className="vibe-school-check vibe-school-check--label"
          data-mark="school-check"
          aria-expanded={open}
          aria-controls={noteId}
          onClick={toggle}
          style={{ color }}
        >
          {ring}
          <span>{SCHOOL_CHECK_LABEL}</span>
        </button>
        <p id={noteId} className="vibe-school-check-note" hidden={!open}>
          {note}
        </p>
      </>
    );
  }

  const night = tone === "night";
  const bubbleStyle: CSSProperties = {
    position: "fixed",
    top: at?.top ?? 0,
    left: at?.left ?? 0,
    width: "min(280px, calc(100vw - 16px))",
    zIndex: 2147483000,
    padding: "10px 12px",
    borderRadius: 12,
    fontFamily: "DM Sans, sans-serif",
    fontSize: 12.5,
    fontWeight: 500,
    lineHeight: 1.45,
    textAlign: "left",
    whiteSpace: "normal",
    color: night ? "#F6F1EA" : "var(--charcoal)",
    background: night ? "#161515" : "var(--paper)",
    border: night ? "1px solid rgba(255,255,255,0.12)" : "1px solid var(--hairline)",
    boxShadow: "0 12px 32px rgba(0,0,0,0.28)",
  };
  return (
    <>
      <button
        ref={btn}
        type="button"
        className="vibe-school-check vibe-school-check--icon"
        data-mark="school-check"
        aria-label={SCHOOL_CHECK_LABEL}
        title={SCHOOL_CHECK_LABEL}
        aria-expanded={open}
        aria-controls={open ? noteId : undefined}
        onClick={toggle}
        style={{ color }}
      >
        {ring}
      </button>
      {open && typeof document !== "undefined"
        ? createPortal(
            <div ref={bubble} id={noteId} role="note" className="vibe-school-check-bubble" style={bubbleStyle}>
              {note}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
