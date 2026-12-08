"use client";

/**
 * The day and time, on the sheet under the card (R5_3): six equal day chips
 * ("Today", "Tue"…) and "Other day"; five start chips (5 to 9 PM) and "Other
 * time" (any half hour); "Ends 8 PM · 1 hour" with a minus and a plus. The
 * picked chip is ink (the palette's active chip: cream on Night, charcoal on
 * Light); gold stays the date tile's alone.
 *
 * "Other day" and "Other time" are the phone's own pickers (a date input and
 * a select laid invisibly over the pill), so they are as plain as the board
 * asks and work with every screen reader and keyboard.
 *
 * Done, on its own row at the foot, says the picker can be left (Dec 7:
 * officers didn't see the way back to the rest of the card). Escape does the
 * same, but NewEventBody handles it around the card and the picker together:
 * focus is often still on the date tile that opened the picker, outside it.
 * Done sits 16px under the Ends line's "+" so a quick run of taps on "+"
 * never lands on it.
 */
import type { CSSProperties, KeyboardEvent, ReactNode } from "react";

import { IconCalendar, IconClock } from "@/components/campus/tonight/TonightBits";
import { MinusIcon, PlusIcon } from "@/components/mobile/messages/compose/CardSheet";
import { palette } from "@/components/mobile/messages/v2-tokens";
import { vbButton } from "@/components/ui/vibe-button";
import {
  canLengthen,
  canShorten,
  dayAllowed,
  dayChips,
  dayLabel,
  endsLine,
  halfHours,
  minutesLabel,
  otherDayBounds,
  startChoices,
  type DraftWhen,
} from "@/lib/events/new-event-form";

const CHIP_LINE = "rgba(var(--scrim-rgb),0.16)";

/** Arrow keys, Home and End move through a radio group's chips and pick the one they land on. */
function rovingKeys(e: KeyboardEvent<HTMLDivElement>) {
  const keys = ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp", "Home", "End"];
  if (!keys.includes(e.key)) return;
  const radios = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]:not([aria-disabled="true"])'));
  if (!radios.length) return;
  e.preventDefault();
  const at = radios.indexOf(document.activeElement as HTMLButtonElement);
  const next =
    e.key === "Home" ? 0 : e.key === "End" ? radios.length - 1 : e.key === "ArrowRight" || e.key === "ArrowDown" ? (at + 1) % radios.length : (at - 1 + radios.length) % radios.length;
  radios[next].focus();
  radios[next].click();
}

function SectionHead({ label, other }: { label: string; other: ReactNode }) {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", minHeight: 32, fontSize: 12.5, fontWeight: 700, color: "var(--ink-2)" }}>
      <span>{label}</span>
      {other}
    </div>
  );
}

/** The "Other day" / "Other time" pill, with the native control over it. */
function OtherPill({ icon, text, picked, night, children }: { icon: ReactNode; text: string; picked: boolean; night: boolean; children: ReactNode }) {
  const t = palette(night);
  return (
    <label style={{ position: "relative", height: 44, margin: "-6px -2px -6px 0", display: "flex", alignItems: "center", cursor: "pointer" }}>
      <span
        aria-hidden="true"
        style={{
          height: 32,
          padding: "0 11px 0 9px",
          boxSizing: "border-box",
          borderRadius: 999,
          border: `1px solid ${picked ? t.activeChip.bg : CHIP_LINE}`,
          background: picked ? t.activeChip.bg : "transparent",
          color: picked ? t.activeChip.ink : t.muted,
          fontSize: 13,
          fontWeight: 600,
          display: "flex",
          alignItems: "center",
          gap: 5,
          whiteSpace: "nowrap",
        }}
      >
        {icon}
        {text}
      </span>
      {children}
    </label>
  );
}

const NATIVE_OVER: CSSProperties = { position: "absolute", inset: 0, width: "100%", height: "100%", opacity: 0, fontSize: 16, cursor: "pointer", border: "none", padding: 0, margin: 0 };

export function WhenPicker({
  id,
  night,
  nowMs,
  when,
  invalid,
  onDay,
  onStart,
  onStep,
  onDone,
}: {
  id: string;
  night: boolean;
  nowMs: number;
  when: DraftWhen;
  /** The server refused the times: the picker is named as the reason. */
  invalid?: string;
  onDay: (dayKey: string) => void;
  onStart: (min: number) => void;
  onStep: (dir: 1 | -1) => void;
  /** Done or Escape: the picker closes (the sheet stays). */
  onDone: () => void;
}) {
  const t = palette(night);
  const days = dayChips(nowMs);
  const otherDay = when.dayKey !== null && !days.some((d) => d.key === when.dayKey);
  const starts = startChoices(when.dayKey, nowMs);
  const otherTime = when.startMin !== null && !starts.some((s) => s.min === when.startMin);
  const bounds = otherDayBounds(nowMs);
  const ends = endsLine(when);

  const chip = (picked: boolean, disabled: boolean): CSSProperties => ({
    flex: "1 1 0",
    minWidth: 0,
    margin: 0,
    padding: 0,
    boxSizing: "border-box",
    border: `1px solid ${picked ? t.activeChip.bg : CHIP_LINE}`,
    background: picked ? t.activeChip.bg : "transparent",
    color: picked ? t.activeChip.ink : t.ink,
    fontFamily: "inherit",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    cursor: disabled ? "not-allowed" : "pointer",
    opacity: disabled ? 0.4 : 1,
    WebkitTapHighlightColor: "transparent",
  });
  const tabFor = (picked: boolean, i: number, anyPicked: boolean) => (picked || (!anyPicked && i === 0) ? 0 : -1);
  const dayPicked = days.some((d) => d.key === when.dayKey);
  const startPicked = starts.some((s) => s.min === when.startMin);
  const firstOpenStart = starts.findIndex((s) => !s.disabled);

  return (
    <div
      id={id}
      role="group"
      aria-label="Day and time"
      aria-describedby={invalid}
      style={{ flexShrink: 0, marginTop: 14, paddingTop: 8, borderTop: `1px solid ${t.hairline}` }}
    >
      <SectionHead
        label="Day"
        other={
          <OtherPill icon={<IconCalendar size={13} />} text={otherDay && when.dayKey ? dayLabel(when.dayKey) : "Other day"} picked={otherDay} night={night}>
            <input
              type="date"
              aria-label={otherDay && when.dayKey ? `Other day: ${dayLabel(when.dayKey)}` : "Other day"}
              min={bounds.min}
              max={bounds.max}
              value={when.dayKey ?? ""}
              onClick={(e) => {
                // Desktop browsers open the calendar only from its own icon; this opens it from anywhere on the pill.
                try {
                  (e.currentTarget as HTMLInputElement & { showPicker?: () => void }).showPicker?.();
                } catch {
                  /* not allowed here: the field still takes typing */
                }
              }}
              onChange={(e) => {
                if (dayAllowed(e.target.value, nowMs)) onDay(e.target.value);
              }}
              style={NATIVE_OVER}
            />
          </OtherPill>
        }
      />
      <div role="radiogroup" aria-label="Day" onKeyDown={rovingKeys} style={{ display: "flex", gap: 6, marginTop: 6 }}>
        {days.map((d, i) => {
          const picked = d.key === when.dayKey;
          return (
            <button
              key={d.key}
              type="button"
              role="radio"
              aria-checked={picked}
              aria-label={d.spoken}
              tabIndex={tabFor(picked, i, dayPicked)}
              onClick={() => onDay(d.key)}
              style={{ ...chip(picked, false), height: 56, borderRadius: 12, flexDirection: "column", gap: 2 }}
            >
              <span style={{ fontSize: 12, fontWeight: 700, lineHeight: "14px", color: picked ? t.activeChip.ink : t.secondary }}>{d.label}</span>
              <span style={{ fontSize: 18, fontWeight: 800, lineHeight: "21px" }}>{d.dayNumber}</span>
            </button>
          );
        })}
      </div>
      <div style={{ marginTop: 12 }}>
        <SectionHead
          label="Starts"
          other={
            <OtherPill icon={<IconClock size={13} />} text={otherTime && when.startMin !== null ? minutesLabel(when.startMin) : "Other time"} picked={otherTime} night={night}>
              <select
                aria-label={otherTime && when.startMin !== null ? `Other time: ${minutesLabel(when.startMin)}` : "Other time"}
                value={otherTime && when.startMin !== null ? String(when.startMin) : ""}
                onChange={(e) => {
                  const min = Number(e.target.value);
                  if (e.target.value !== "" && Number.isFinite(min)) onStart(min);
                }}
                style={NATIVE_OVER}
              >
                <option value="" disabled>
                  Other time
                </option>
                {halfHours(when.dayKey, nowMs).map((h) => (
                  <option key={h.min} value={h.min} disabled={h.disabled}>
                    {h.label}
                  </option>
                ))}
              </select>
            </OtherPill>
          }
        />
      </div>
      <div role="radiogroup" aria-label="Starts" onKeyDown={rovingKeys} style={{ display: "flex", gap: 6, marginTop: 6 }}>
        {starts.map((s, i) => {
          const picked = s.min === when.startMin;
          return (
            <button
              key={s.min}
              type="button"
              role="radio"
              aria-checked={picked}
              aria-disabled={s.disabled || undefined}
              tabIndex={picked || (!startPicked && i === firstOpenStart) ? 0 : -1}
              onClick={() => {
                if (!s.disabled) onStart(s.min);
              }}
              style={{ ...chip(picked, s.disabled), height: 44, borderRadius: 999, fontSize: 14.5, fontWeight: 600, whiteSpace: "nowrap" }}
            >
              {s.label}
            </button>
          );
        })}
      </div>
      {ends ? (
        <div style={{ marginTop: 8, display: "flex", alignItems: "center", gap: 2, fontSize: 14, color: t.secondary }}>
          <span aria-live="polite" style={{ flexGrow: 1 }}>
            Ends <b style={{ fontWeight: 700, color: t.ink }}>{ends.end}</b> · {ends.length}
          </span>
          <StepButton label="End 30 minutes earlier" disabled={!canShorten(when)} onPress={() => onStep(-1)}>
            <MinusIcon size={13} />
          </StepButton>
          <StepButton label="End 30 minutes later" disabled={!canLengthen(when)} onPress={() => onStep(1)} edge>
            <PlusIcon size={13} />
          </StepButton>
        </div>
      ) : null}
      <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 16 }}>
        <button type="button" onClick={onDone} className={vbButton({ variant: "secondary", size: "sm" })}>
          Done
        </button>
      </div>
    </div>
  );
}

function StepButton({ label, disabled, onPress, edge, children }: { label: string; disabled: boolean; onPress: () => void; edge?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-disabled={disabled || undefined}
      onClick={() => {
        if (!disabled) onPress();
      }}
      style={{ width: 44, height: 44, marginRight: edge ? -5 : 0, padding: 0, border: "none", background: "transparent", color: "inherit", display: "flex", alignItems: "center", justifyContent: "center", cursor: disabled ? "not-allowed" : "pointer", opacity: disabled ? 0.4 : 1, WebkitTapHighlightColor: "transparent" }}
    >
      <span style={{ width: 34, height: 34, boxSizing: "border-box", borderRadius: 999, border: `1px solid ${CHIP_LINE}`, display: "flex", alignItems: "center", justifyContent: "center", color: "var(--charcoal)" }}>{children}</span>
    </button>
  );
}
