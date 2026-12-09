"use client";

import Link from "next/link";

import { vbButton } from "@/components/ui/vibe-button";

import { useNightTheme } from "../theme";
import { FONT, palette, SERIF } from "../v2-tokens";

/**
 * "No clubs yet" (handoffs/chat-redesign/wave-2-contracts.md 11.9.2, 1.2;
 * W2-S1) — W0_EmptyClubs: the Clubs filter with `clubs: []`. The centred
 * block: the 24px/700 Fraunces line, the 14.5px/500 sentence (max-width
 * 306px, `--ink-2` — never muted for a sentence, B5 F1), the 48px gradient
 * pill `Find clubs on campus` to the Clubs tab (`/campus?tab=orgs`) and the
 * 44px underlined `Start a club` to `/campus?tab=orgs&start=1`, which opens
 * the Clubs tab with the Start a club form already open, on the phone (its
 * sheet) and on a computer (its dialog), home campus only (Dec 8, 2026; this
 * closes open point 14.14, the old dead end with no phone create screen).
 * With `All` active and no clubs the list shows threads only and no block
 * (the home decides; this draws nothing else).
 */
export function HomeEmpty() {
  const night = useNightTheme();
  const t = palette(night);
  return (
    <section
      aria-labelledby="no-clubs-heading"
      style={{
        boxSizing: "border-box",
        // Fills the list area under the filter row, as the mockup's
        // `flex-grow: 1` does (the list section is a flex column).
        flexGrow: 1,
        padding: "0 32px 36px",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        textAlign: "center",
        fontFamily: FONT,
        color: t.ink,
      }}
    >
      <h2
        id="no-clubs-heading"
        style={{
          margin: 0,
          fontFamily: SERIF,
          fontWeight: 700,
          fontSize: 24,
          lineHeight: 1.15,
          letterSpacing: "-0.4px",
          color: t.ink,
        }}
      >
        Your clubs will live here.
      </h2>
      <p
        style={{
          margin: "10px 0 0",
          maxWidth: 306,
          fontSize: 14.5,
          fontWeight: 500,
          lineHeight: 1.45,
          color: t.secondary,
          textWrap: "pretty",
        }}
      >
        Join a club to get its Board, its Lounge and a chat for every event you&#39;re going to.
      </p>
      <Link
        href="/campus?tab=orgs"
        className={vbButton({ variant: "primary" })}
        style={{ marginTop: 22 }}
      >
        Find clubs on campus
      </Link>
      <Link
        href="/campus?tab=orgs&start=1"
        className={vbButton({ variant: "quiet" })}
        style={{ marginTop: 6 }}
      >
        Start a club
      </Link>
    </section>
  );
}
