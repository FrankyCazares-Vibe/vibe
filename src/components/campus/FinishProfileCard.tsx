"use client";

/**
 * Finish your profile (Dec 10, 2026): a one-time card on /campus for accounts
 * made before "What are you into?" joined onboarding, so they have no club
 * kinds yet. It opens the same two chip groups onboarding asks (Here for, and
 * the kinds of clubs), and saves them through PATCH /api/me/profile. Closing
 * it hides it on this browser for good; saving hides it everywhere (the
 * server then has kinds). Settings > Account info edits the same answers
 * later with `InterestsSheet` (SettingsClient.tsx).
 *
 * Mounted by the campus home on phone (CampusMobile.tsx) and desktop
 * (campus-home.tsx). Rules and copy: finish-profile-view.ts.
 */

import { useEffect, useMemo, useState, type CSSProperties, type JSX } from "react";

import { ToolSheet } from "@/components/orgs/tools/tools-ui";
import { vbButton } from "@/components/ui/vibe-button";
import { vibeRequest } from "@/lib/feedback/request";
import { CLUB_KINDS } from "@/lib/profile/club-kinds";

import { setViewerKinds } from "./use-viewer-kinds";

import {
  answersToSave,
  FINISH_CARD_HIDDEN_KEY,
  FINISH_PROFILE_COPY as COPY,
  HERE_FOR_PICKS,
  pickerView,
  readOwnAnswers,
  shouldShowFinishCard,
  togglePick,
  type OwnAnswers,
  type PickOption,
} from "./finish-profile-view";

const SANS = "DM Sans, sans-serif";
const KIND_OPTIONS: readonly PickOption[] = CLUB_KINDS;
const KIND_IDS: readonly string[] = CLUB_KINDS.map((k) => k.id);

function closedHere(): boolean {
  try {
    return window.localStorage.getItem(FINISH_CARD_HIDDEN_KEY) === "1";
  } catch {
    return false;
  }
}

function closeHere(): void {
  try {
    window.localStorage.setItem(FINISH_CARD_HIDDEN_KEY, "1");
  } catch {
    /* private mode: the card comes back next visit, which is harmless */
  }
}

/** The owner's own answers, or null while loading or when the read failed. */
export async function loadOwnAnswers(signal?: AbortSignal): Promise<OwnAnswers | null> {
  try {
    const res = await fetch("/api/me/profile-bootstrap", { cache: "no-store", signal });
    if (!res.ok) return null;
    return readOwnAnswers(await res.json());
  } catch {
    return null;
  }
}

/**
 * `initialAnswers`: the owner's answers when the campus home already read
 * /api/me/profile-bootstrap (pass `readOwnAnswers(body)`), so the card does
 * not fetch the same route again. Left out, the card reads it once itself.
 */
export default function FinishProfileCard({
  style,
  initialAnswers,
}: { style?: CSSProperties; initialAnswers?: OwnAnswers | null } = {}): JSX.Element | null {
  const [answers, setAnswers] = useState<OwnAnswers | null>(null);
  const [hidden, setHidden] = useState(true);
  const [open, setOpen] = useState(false);
  const given = initialAnswers !== undefined;

  useEffect(() => {
    if (closedHere()) return;
    const take = (a: OwnAnswers) => {
      // An account that already has kinds never needs the card: note it here
      // so later visits skip the read. The note is cleared at sign-out
      // (ACCOUNT_KEYS in src/lib/pwa/leave-device-clean.ts), so the next
      // account on this browser is asked afresh.
      if (Array.isArray(a.kinds) && a.kinds.length > 0) closeHere();
      setAnswers(a);
      setHidden(!shouldShowFinishCard({ kinds: a.kinds, closedHere: closedHere() }));
    };
    if (given) {
      if (initialAnswers) take(initialAnswers);
      return;
    }
    const ac = new AbortController();
    void loadOwnAnswers(ac.signal).then((a) => {
      if (!a || ac.signal.aborted) return;
      take(a);
    });
    return () => ac.abort();
  }, [given, initialAnswers]);

  if (hidden || !answers) return null;

  const close = () => {
    closeHere();
    setHidden(true);
  };

  return (
    <section aria-labelledby="finish-profile-title" style={{ ...cardStyle, ...style }}>
      <button type="button" onClick={close} aria-label={COPY.cardClose} style={closeStyle}>
        <span aria-hidden="true">×</span>
      </button>
      <h2 id="finish-profile-title" style={titleStyle}>
        {COPY.cardTitle}
      </h2>
      <p style={bodyStyle}>{COPY.cardBody}</p>
      <button type="button" className={vbButton({ variant: "primary", size: "sm" })} onClick={() => setOpen(true)}>
        {COPY.cardAction}
      </button>
      {open ? (
        <InterestsSheet
          initial={answers}
          onClose={() => setOpen(false)}
          onSaved={() => {
            setOpen(false);
            close();
          }}
        />
      ) : null}
    </section>
  );
}

/**
 * The "What are you into?" sheet: Here for (at least one), and the kinds of
 * clubs (at least one, nudged toward three, no maximum). Shared with the
 * Settings row. `onSaved` gets what the server took.
 */
export function InterestsSheet({
  initial,
  onClose,
  onSaved,
}: {
  initial: OwnAnswers;
  onClose: () => void;
  onSaved: (saved: { hereFor: string[]; kinds: string[] }) => void;
}): JSX.Element {
  const [hereFor, setHereFor] = useState<string[]>(initial.hereFor);
  const [kinds, setKinds] = useState<string[]>(initial.kinds ?? []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const view = useMemo(() => pickerView(hereFor, kinds, KIND_IDS), [hereFor, kinds]);

  const save = async () => {
    if (!view.canSave || saving) return;
    setSaving(true);
    setError(null);
    const body = answersToSave({ hereFor, kinds }, { hereFor: initial.hereFor }, KIND_IDS);
    const r = await vibeRequest("/api/me/profile", {
      method: "PATCH",
      json: body,
      quiet: true,
      failure: COPY.saveFailure,
      success: COPY.saved,
    });
    setSaving(false);
    if (r.ok) {
      // For you's lists are already mounted (use-viewer-kinds.ts): hand them
      // the saved kinds (the server's echo, else what was sent) so they
      // re-rank now, not on the next reload.
      const echoed = (r.data as { interest_kinds?: unknown } | undefined)?.interest_kinds;
      const kinds = Array.isArray(echoed) ? echoed.filter((k): k is string => typeof k === "string") : body.interest_kinds;
      setViewerKinds(kinds);
      onSaved({ hereFor: body.looking_for, kinds });
    } else setError(r.message);
  };

  return (
    <ToolSheet title={COPY.sheetTitle} note={COPY.sheetNote} onClose={onClose}>
      <div style={{ padding: "0 18px" }}>
        <ChipGroup
          label={COPY.hereForLabel}
          options={HERE_FOR_PICKS}
          picked={hereFor}
          hint={view.hereForHint}
          onToggle={(id) => setHereFor((l) => togglePick(l, id))}
        />
        <ChipGroup
          label={COPY.kindsLabel}
          options={KIND_OPTIONS}
          picked={kinds}
          hint={view.kindsHint}
          onToggle={(id) => setKinds((l) => togglePick(l, id))}
        />
        {error ? (
          <p role="alert" style={{ ...hintStyle, color: "var(--error-ink)" }}>
            {error}
          </p>
        ) : null}
        <button
          type="button"
          className={vbButton({ variant: "primary", block: true })}
          disabled={!view.canSave || saving}
          aria-busy={saving}
          onClick={() => void save()}
          style={{ marginTop: 14 }}
        >
          {saving ? COPY.saving : COPY.save}
        </button>
      </div>
    </ToolSheet>
  );
}

function ChipGroup({
  label,
  options,
  picked,
  hint,
  onToggle,
}: {
  label: string;
  options: readonly PickOption[];
  picked: readonly string[];
  hint: string | null;
  onToggle: (id: string) => void;
}): JSX.Element {
  return (
    <fieldset style={{ border: "none", margin: "0 0 14px", padding: 0, minWidth: 0 }}>
      <legend style={legendStyle}>{label}</legend>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {options.map((o) => {
          const on = picked.includes(o.id);
          return (
            <button key={o.id} type="button" aria-pressed={on} onClick={() => onToggle(o.id)} style={chipStyle(on)}>
              {o.label}
            </button>
          );
        })}
      </div>
      {hint ? <p style={hintStyle}>{hint}</p> : null}
    </fieldset>
  );
}

const cardStyle: CSSProperties = {
  position: "relative",
  margin: "0 0 16px",
  padding: "16px 44px 16px 16px",
  borderRadius: 18,
  background: "var(--glass)",
  border: "1px solid var(--glass-border)",
  boxShadow: "var(--card-shadow)",
  color: "var(--charcoal)",
  fontFamily: SANS,
};

const closeStyle: CSSProperties = {
  position: "absolute",
  top: 6,
  right: 6,
  width: 36,
  height: 36,
  border: "none",
  borderRadius: 999,
  background: "transparent",
  color: "var(--ink-muted)",
  fontSize: 22,
  lineHeight: 1,
  cursor: "pointer",
};

const titleStyle: CSSProperties = {
  margin: "0 0 4px",
  fontFamily: "Fraunces, serif",
  fontSize: 18,
  fontWeight: 800,
  color: "var(--charcoal)",
};

const bodyStyle: CSSProperties = { margin: "0 0 12px", fontSize: 14, lineHeight: 1.4, color: "var(--ink-muted)" };

const legendStyle: CSSProperties = {
  padding: 0,
  margin: "0 0 8px",
  fontSize: 12,
  fontWeight: 700,
  letterSpacing: "0.06em",
  textTransform: "uppercase",
  color: "var(--ink-muted)",
};

const hintStyle: CSSProperties = { margin: "8px 0 0", fontSize: 13, color: "var(--ink-muted)" };

function chipStyle(on: boolean): CSSProperties {
  return {
    minHeight: 44,
    padding: "8px 14px",
    borderRadius: 999,
    border: `1px solid ${on ? "var(--coral)" : "var(--hairline)"}`,
    background: on ? "var(--tag-bg)" : "transparent",
    color: on ? "var(--tag-ink)" : "var(--charcoal)",
    fontFamily: SANS,
    fontSize: 14,
    fontWeight: on ? 700 : 500,
    cursor: "pointer",
    WebkitTapHighlightColor: "transparent",
  };
}
