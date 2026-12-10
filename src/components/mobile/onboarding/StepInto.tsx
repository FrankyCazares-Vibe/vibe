"use client";

import type { CSSProperties, JSX } from "react";

import { CLUB_KINDS, isClubKind } from "@/lib/profile/club-kinds";
import { LOOKING_FOR_ONBOARDING_CHOICES } from "@/lib/profile/looking-for";

import { ONB_COPY } from "./onb-copy";
import { hereForChoices, kindsNudge, togglePick } from "./onb-into";
import { COLORS, TAG, fieldErrorStyle, h2Style, labelStyle, subIntroStyle } from "./onb-theme";
import { LOOKING_FOR_OPTIONS } from "./StepProfile";

/**
 * Onboarding step 4, "What are you into?" (Franky, Dec 9 2026). Required for
 * new accounts (the server enforces it at Finish); two chip groups, many
 * picks each, no maximum:
 *
 *   - Here for: meeting people, finding clubs, exploring. "Showing my work"
 *     isn't offered while careers are off, but a stored answer stays saved.
 *     At least one.
 *   - Clubs you'd try: the twelve club kinds (club-kinds.ts). At least one,
 *     with a gentle push toward three under the chips.
 *
 * PRIVATE. Both answers are owner-only (`users.looking_for`,
 * `users.interest_kinds`): the step says so, and nothing here shows them to
 * anyone else. For you and the Follow clubs step use the kinds to put
 * matching clubs first, on the student's own screens only.
 *
 * The values live in the parent (`OnboardingMobile`), which renders the
 * section, the Otto orb and the footer's Continue (disabled until both
 * groups have a pick; it saves through `intoStepBody`). Chips are buttons
 * with `aria-pressed`, at least 44px tall, so they work with a thumb and a
 * screen reader. Nothing is focused on step entry.
 */
export function StepInto(p: {
  lookingFor: string[];
  kinds: string[];
  error: string | null;
  onLookingFor: (next: string[]) => void;
  onKinds: (next: string[]) => void;
}): JSX.Element {
  const { lookingFor, kinds, error, onLookingFor, onKinds } = p;
  const copy = ONB_COPY.into;
  const hereFor = hereForChoices(LOOKING_FOR_OPTIONS, LOOKING_FOR_ONBOARDING_CHOICES);
  const kindCount = kinds.filter((k) => isClubKind(k)).length;
  const nudge = kindsNudge(kindCount);
  const nudgeText = nudge === "pick" ? copy.kindsPick : nudge === "more" ? copy.kindsMore : copy.kindsGood;

  return (
    <>
      <h2 style={h2Style}>{copy.title}</h2>
      <p style={subIntroStyle}>{copy.sub}</p>

      <div style={groupsStyle}>
        <div role="group" aria-labelledby="onbHereForLabel" aria-describedby="onbHereForHint">
          <p id="onbHereForLabel" style={groupLabelStyle}>
            {copy.hereFor}
            <span id="onbHereForHint" style={groupHintStyle}>{` — ${copy.hereForHint}`}</span>
          </p>
          <div style={chipWrapStyle}>
            {hereFor.map((o) => {
              const on = lookingFor.includes(o.value);
              return (
                <button
                  key={o.value}
                  type="button"
                  aria-pressed={on}
                  onClick={() => onLookingFor(togglePick(lookingFor, o.value))}
                  style={chipStyle(on)}
                >
                  <span aria-hidden="true" style={tickStyle(on)}>
                    ✓
                  </span>
                  <span style={chipLabelStyle(on)}>{o.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div role="group" aria-labelledby="onbKindsLabel" aria-describedby="onbKindsNudge">
          <p id="onbKindsLabel" style={groupLabelStyle}>
            {copy.kinds}
          </p>
          <div style={chipWrapStyle}>
            {CLUB_KINDS.map((k) => {
              const on = kinds.includes(k.id);
              return (
                <button
                  key={k.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => onKinds(togglePick(kinds, k.id))}
                  style={chipStyle(on)}
                >
                  <span aria-hidden="true" style={tickStyle(on)}>
                    ✓
                  </span>
                  <span style={chipLabelStyle(on)}>{k.label}</span>
                </button>
              );
            })}
          </div>
          <p id="onbKindsNudge" aria-live="polite" style={nudgeStyle(nudge === "good")}>
            {nudgeText}
          </p>
        </div>

        {error ? (
          <p role="alert" style={{ ...fieldErrorStyle, marginTop: 0 }}>
            {error}
          </p>
        ) : null}
      </div>
    </>
  );
}

// ── Styles ─────────────────────────────────────────────────────────────────────
// The coral tag look (`TAG`, Night's --tag-* values) for a picked chip, the
// field look for one that isn't: the same pair the campus cards use.

const groupsStyle: CSSProperties = {
  width: "100%",
  display: "flex",
  flexDirection: "column",
  gap: 22,
  textAlign: "left",
  marginTop: 4,
};

const groupLabelStyle: CSSProperties = {
  ...labelStyle,
  marginBottom: 10,
};

const groupHintStyle: CSSProperties = {
  fontWeight: 400,
  color: "rgba(255,255,255,.45)",
};

const chipWrapStyle: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  gap: 8,
};

/**
 * A chip is the same width picked or not, so the rows never re-wrap under the
 * thumb (walk R1, Dec 10: a "✓ " used to be added on pick, about 16px, and
 * the chips below jumped a row). The tick's room is in the padding, half on
 * each side, so an unpicked label sits centred; on pick the tick fades in on
 * the left and the label slides over by that half. Neither changes layout.
 */
const TICK_ROOM = 16;
const CHIP_PAD_X = 14 + TICK_ROOM / 2;

function chipStyle(on: boolean): CSSProperties {
  return {
    position: "relative",
    minHeight: 44,
    padding: `10px ${CHIP_PAD_X}px`,
    borderRadius: 999,
    background: on ? TAG.bg : COLORS.fieldBg,
    border: `1px solid ${on ? TAG.line : COLORS.fieldBorder}`,
    color: on ? TAG.ink : "rgba(255,255,255,.85)",
    fontFamily: "inherit",
    fontSize: 14,
    fontWeight: 600,
    lineHeight: 1.2,
    textAlign: "left",
    cursor: "pointer",
    transition: "background .15s, border-color .15s, color .15s",
  };
}

function tickStyle(on: boolean): CSSProperties {
  return {
    position: "absolute",
    left: 12,
    top: "50%",
    transform: "translateY(-50%)",
    opacity: on ? 1 : 0,
    transition: "opacity .15s",
    pointerEvents: "none",
  };
}

function chipLabelStyle(on: boolean): CSSProperties {
  return {
    display: "inline-block",
    transform: on ? `translateX(${TICK_ROOM / 2}px)` : "none",
    transition: "transform .15s",
  };
}

function nudgeStyle(good: boolean): CSSProperties {
  return {
    fontSize: 12,
    lineHeight: 1.45,
    marginTop: 10,
    color: good ? TAG.ink : "rgba(255,255,255,.55)",
  };
}
