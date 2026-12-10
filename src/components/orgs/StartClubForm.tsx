"use client";

/**
 * Start a club (Clubs tab, direction D, Dec 8, 2026). The one form that
 * makes a club, on the phone and on a computer. It used to be the desktop
 * Campus page's "Create an org" dialog (a centred night-glass card that ran
 * off a phone screen); now it is one body in two frames, the New event
 * sheet's precedent:
 *  - `variant="sheet"`: the phone's bottom sheet (vaul, 92dvh, scrolls);
 *  - `variant="modal"`: the computer's centred dialog (DesktopDialog).
 * Both follow Light and Night from the theme tokens.
 *
 * What it sends is unchanged: POST /api/orgs with name, handle,
 * description, join_policy, audience and backdrop_preset. The server's
 * refusals are shown as it words them (a 429 carries no sentence, so it
 * gets its own). On success the cached club lists are forgotten (clubs I
 * run, clubs I'm in), the host hears `onCreated` with the new club's row,
 * then the person goes to the club's page, where its setup lives.
 *
 * Words never used here: "org", "Create", "Publish". The server makes a
 * Lounge, a Board and an Officers chat for every new club, so the line
 * under the title says that (the old "#general + #announcements" line was
 * from before the rooms).
 */
import { useRouter, useSearchParams } from "next/navigation";
import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";

import { useViewerCampus } from "@/app/campus/campus-home";
import { NewEventFrame } from "@/components/events/new-event/NewEventFrame";
import { useNightTheme } from "@/components/mobile/messages/theme";
import { palette } from "@/components/mobile/messages/v2-tokens";
import { vbButton } from "@/components/ui/vibe-button";
import { clearLayersInto, useLayerHistory } from "@/lib/chat/use-layer-history";
import { toast } from "@/lib/feedback/toast";
import { isSharedCampus } from "@/lib/iu/campuses";
import { DEFAULT_BACKDROP, pickerBackdrops, type BackdropKey } from "@/lib/orgs/backdrops";
import { markClubsYouRunStale } from "@/lib/orgs/club-switch";
import { clearClubsInCache } from "@/lib/orgs/clubs-in";
import { AUDIENCE_HELP, OFFICER_FOLLOW_HELP, openToOptions, WHO_CAN_JOIN_OPTIONS } from "@/lib/orgs/join-copy";
import type { JoinPolicy, OrgAudience } from "@/lib/orgs/join-state";
import { CONFIRM_BUTTON, confirmEmailHref, confirmToRunWords } from "@/lib/orgs/officer-school-email";
import { CLUB_KINDS, CLUB_KINDS_ERROR_COPY, CLUB_KINDS_MAX, CLUB_KINDS_MIN } from "@/lib/profile/club-kinds";

import { officerEmailRefused, selfRefusalLine, startClubBody } from "./officer-email-ui";
import { useViewerSchoolEmail } from "./use-viewer-school-email";

/** The words of the form, in one place. */
export const START_CLUB_COPY = {
  title: "Start a club",
  rooms: "It comes with a Lounge, a Board and an Officers chat.",
  name: "Name",
  namePlaceholder: "Kelley Investment Club",
  handle: "Handle",
  handleHint: "Lowercase letters, numbers, - and _. It's in the club's link.",
  handlePlaceholder: "kelley-invest",
  description: "Description",
  descriptionHint: "Shown on the club's page.",
  descriptionPlaceholder: "What's the club about?",
  whoCanJoin: "Who can join",
  openTo: "Open to",
  backdropHint: "Officers can change it later.",
  submit: "Start the club",
  busy: "Starting…",
  tooMany: "Too many tries. Try again in a minute.",
  failed: "Couldn't start the club. Try again.",
  offline: "Couldn't reach Vibe. Check your connection and try again.",
  started: "Your club is started.",
  kinds: "What kind of club is it?",
  kindsHint: "Pick 1 or 2. Everyone sees them on the club's page.",
  kindsFull: "That's 2. Tap one to take it off.",
  /** While the account's school email is read, before the form or the confirm prompt shows. */
  checking: "One moment…",
} as const;

/** The new club's row as POST /api/orgs answers it (201 `{ ok, org }`). */
export type StartedClub = { id: string; handle: string; name: string } & Record<string, unknown>;

export type StartClubFormProps = {
  /** "sheet" on a phone, "modal" on a computer. */
  variant: "modal" | "sheet";
  onClose: () => void;
  /** After the club is made; the form then goes to the club's page. */
  onCreated?: (club: StartedClub) => void;
};

/**
 * `/campus?tab=orgs&start=1` (Messages' "Start a club"): true when the page
 * arrived asking for the form, read once. The `start` param is then taken
 * off the address (replaceState, before the form's own history entry is
 * pushed: a layout effect in the host runs before the form's passive one),
 * so Back from the new club's page, or a reload, doesn't open it again.
 */
export function useStartClubLink(): boolean {
  const params = useSearchParams();
  const [asked] = useState(() => params.get("tab") === "orgs" && params.get("start") === "1");
  useLayoutEffect(() => {
    if (!asked) return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has("start")) return;
    url.searchParams.delete("start");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  }, [asked]);
  return asked;
}

/** The handle a name suggests, until the handle field is touched. */
function handleFromName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 31);
}

export function StartClubForm({ variant, onClose, onCreated }: StartClubFormProps) {
  const night = useNightTheme();
  const t = palette(night);
  const router = useRouter();
  const formId = useId();
  const [name, setName] = useState("");
  const [handle, setHandle] = useState("");
  const [handleTouched, setHandleTouched] = useState(false);
  const [description, setDescription] = useState("");
  const [joinPolicy, setJoinPolicy] = useState<JoinPolicy>("open");
  const [audience, setAudience] = useState<OrgAudience>("both");
  const [backdrop, setBackdrop] = useState<BackdropKey>(DEFAULT_BACKDROP);
  const [kinds, setKinds] = useState<string[]>([]);
  const [kindsErr, setKindsErr] = useState<string | null>(null);
  const kindsRef = useRef<HTMLDivElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  // D8 (Franky, Dec 6, 2026; built Dec 10): running a club needs a confirmed
  // school email. An account the read says is unconfirmed gets the confirm
  // prompt instead of the form, so nobody fills it in to be told no at the
  // end. The POST is still the boundary: its refusal (403
  // `school_email_required`) puts the same words and button in the footer.
  const schoolEmail = useViewerSchoolEmail();
  const body = startClubBody(schoolEmail);
  const [confirmLine, setConfirmLine] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // The POST stamps the creator's own campus, so "Open to" names it. It also
  // refuses (400 `audience_excludes_owner`) an audience that would lock the
  // creator out of their own club, so the other university's option is
  // disabled here, only on a KNOWN university (a null system is also what a
  // failed /api/campuses read looks like; the server's 400 says it then).
  const { system, campus } = useViewerCampus();
  const openToCampus = campus ? { name: campus.name, shared: isSharedCampus(campus) } : null;
  const openToChoices = openToOptions(openToCampus).map((o) => ({
    value: o.value,
    label: o.label,
    disabled: o.value !== "both" && system !== null && o.value !== system,
  }));

  // What had focus when the form opened (the tile, the row, the link): the
  // phone drawer hands focus back to it on close, as the New event sheet does.
  const [opener] = useState<HTMLElement | null>(() =>
    typeof document !== "undefined" && document.activeElement instanceof HTMLElement && document.activeElement !== document.body
      ? document.activeElement
      : null,
  );
  const returnFocus = () => {
    if (opener && opener.isConnected) opener.focus({ preventScroll: true });
  };

  const requestClose = () => {
    if (!busy) onClose();
  };
  // Back closes the form (one history entry; the frames don't take their own).
  useLayerHistory(true, onClose, () => !busy);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setConfirmLine(null);
    setKindsErr(null);
    // Required here: the server says so too (`kinds_required`).
    if (kinds.length < CLUB_KINDS_MIN) {
      setKindsErr(CLUB_KINDS_ERROR_COPY.kinds_required);
      kindsRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/orgs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          handle: handle.trim().toLowerCase(),
          description: description.trim(),
          join_policy: joinPolicy,
          audience,
          backdrop_preset: backdrop,
          kinds,
        }),
      });
      // A 429 from the rate limiter carries no `code` (and may not be JSON).
      if (res.status === 429) {
        setError(START_CLUB_COPY.tooMany);
        return;
      }
      const data = (await res.json().catch(() => null)) as { ok?: boolean; code?: unknown; error?: unknown; org?: StartedClub } | null;
      if (officerEmailRefused(res.status, typeof data?.code === "string" ? data.code : null)) {
        setConfirmLine(selfRefusalLine(typeof data?.error === "string" ? data.error : null));
        return;
      }
      if (typeof data?.code === "string" && Object.hasOwn(CLUB_KINDS_ERROR_COPY, data.code)) {
        setKindsErr(CLUB_KINDS_ERROR_COPY[data.code as keyof typeof CLUB_KINDS_ERROR_COPY]);
        kindsRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
        return;
      }
      if (!data?.ok || !data.org || typeof data.org.handle !== "string") {
        setError(typeof data?.error === "string" && data.error ? data.error : START_CLUB_COPY.failed);
        return;
      }
      const club = data.org;
      // The new club is one I run (I'm its owner): the cached list of clubs
      // I run (two minutes, kept across pages) would leave it out of the
      // switch, Post as, Plus and "Your clubs" until it ran out. Mark it
      // stale so the readers on screen ask again. The clubs-in list (plain
      // members only) never holds a club I own; it is cleared too only so
      // the next page starts both lists fresh.
      clearClubsInCache();
      markClubsYouRunStale();
      const href = `/orgs/${encodeURIComponent(club.handle)}`;
      toast({ message: START_CLUB_COPY.started, tone: "info" });
      // The form's own history entry becomes the club's page (replace), so
      // closing the form never steps Back over the navigation, and Back
      // from the club lands on the Campus page. Done before the host hears
      // of it: its close would otherwise take the entry off a tick later.
      clearLayersInto((mode) => (mode === "replace" ? router.replace(href) : router.push(href)));
      onCreated?.(club);
      onClose();
    } catch (err) {
      console.error("[start-club] POST /api/orgs", err);
      setError(START_CLUB_COPY.offline);
    } finally {
      setBusy(false);
    }
  };

  // The confirm page, then back to this form (`start=1` opens it again).
  const confirmHref = confirmEmailHref("/campus?tab=orgs&start=1");
  const goConfirm = (e: React.MouseEvent<HTMLAnchorElement>) => {
    // A plain click: the form's own history entry becomes the confirm page,
    // as a started club's page does. Modified clicks open a tab as usual.
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    clearLayersInto((mode) => (mode === "replace" ? router.replace(confirmHref) : router.push(confirmHref)));
    onClose();
  };

  const sheet = variant === "sheet";
  // The confirm page takes the place of "Start the club": up front for an
  // unconfirmed account, or after the POST said so.
  const askConfirm = body === "confirm" || confirmLine !== null;
  const footer = (
    <>
      {confirmLine ? (
        <div role="alert" style={{ margin: "0 0 10px", fontSize: 13, lineHeight: "18px", fontWeight: 600, color: t.ink }}>
          {confirmLine}
        </div>
      ) : null}
      {error ? (
        <div role="alert" style={{ margin: "0 0 10px", fontSize: 13, lineHeight: "18px", fontWeight: 600, color: t.coralText }}>
          {error}
        </div>
      ) : null}
      {askConfirm ? (
        <a href={confirmHref} onClick={goConfirm} className={vbButton({ variant: "primary", block: true })}>
          {CONFIRM_BUTTON}
        </a>
      ) : (
        <button
          type="submit"
          form={formId}
          disabled={busy || body !== "form"}
          aria-busy={busy || undefined}
          className={vbButton({ variant: "primary", block: true })}
        >
          {busy ? START_CLUB_COPY.busy : START_CLUB_COPY.submit}
        </button>
      )}
    </>
  );

  return (
    <NewEventFrame
      title={START_CLUB_COPY.title}
      night={night}
      phone={sheet}
      busy={busy}
      onRequestClose={requestClose}
      onReturnFocus={returnFocus}
      footer={footer}
    >
      <style>{START_CLUB_CSS}</style>
      {body === "checking" ? (
        <p aria-live="polite" style={{ margin: 0, minHeight: 120, fontSize: 14, lineHeight: "20px", color: t.muted }}>
          {START_CLUB_COPY.checking}
        </p>
      ) : body === "confirm" ? (
        <p style={{ margin: 0, fontSize: 15, lineHeight: "22px", color: t.ink }}>{confirmToRunWords()}</p>
      ) : (
        <form
          id={formId}
          onSubmit={(e) => void submit(e)}
          style={{ display: "flex", flexDirection: "column", gap: 16, paddingTop: sheet ? 4 : 0 }}
        >
          <p style={{ margin: 0, fontSize: 14, lineHeight: "20px", color: t.secondary }}>{START_CLUB_COPY.rooms}</p>

          <FieldBox label={START_CLUB_COPY.name} night={night}>
            <input
              className="sc-input"
              type="text"
              required
              minLength={2}
              maxLength={50}
              value={name}
              onChange={(e) => {
                const next = e.target.value;
                setName(next);
                if (!handleTouched) setHandle(handleFromName(next));
              }}
              placeholder={START_CLUB_COPY.namePlaceholder}
              style={fieldInputStyle(night)}
            />
          </FieldBox>

          <FieldBox label={START_CLUB_COPY.handle} hint={START_CLUB_COPY.handleHint} night={night}>
            <input
              className="sc-input"
              type="text"
              required
              minLength={3}
              maxLength={31}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={handle}
              onChange={(e) => {
                setHandleTouched(true);
                setHandle(e.target.value.toLowerCase());
              }}
              placeholder={START_CLUB_COPY.handlePlaceholder}
              style={fieldInputStyle(night)}
            />
          </FieldBox>

          <FieldBox label={START_CLUB_COPY.description} hint={START_CLUB_COPY.descriptionHint} night={night}>
            <textarea
              className="sc-input"
              rows={3}
              maxLength={400}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={START_CLUB_COPY.descriptionPlaceholder}
              style={{ ...fieldInputStyle(night), resize: "vertical", minHeight: 88, padding: "10px 14px", lineHeight: "22px" }}
            />
          </FieldBox>

          <div ref={kindsRef}>
            <ClubKindPicker
              value={kinds}
              onChange={(next) => {
                setKinds(next);
                setKindsErr(null);
              }}
              error={kindsErr}
            />
          </div>

          <ChoiceGroup
            label={START_CLUB_COPY.whoCanJoin}
            night={night}
            stacked={sheet}
            options={WHO_CAN_JOIN_OPTIONS}
            value={joinPolicy}
            onChange={(v) => setJoinPolicy(v as JoinPolicy)}
          />

          <ChoiceGroup
            label={START_CLUB_COPY.openTo}
            hint={AUDIENCE_HELP}
            night={night}
            stacked={sheet}
            options={openToChoices}
            value={audience}
            onChange={(v) => setAudience(v as OrgAudience)}
          />
          <p style={{ margin: "-8px 0 0", fontSize: 12.5, lineHeight: "17px", color: t.muted }}>{OFFICER_FOLLOW_HELP}</p>

          <BackdropPicker night={night} stacked={sheet} value={backdrop} onChange={setBackdrop} hint={START_CLUB_COPY.backdropHint} />
        </form>
      )}
    </NewEventFrame>
  );
}

// ---------- the form's pieces ----------

/** The ink focus ring of the shared buttons, on the fields, the options and the swatches. */
const START_CLUB_CSS = `
.sc-input:focus-visible, .sc-option:focus-visible, .sc-swatch:focus-visible {
  outline: 2px solid rgb(var(--btn-ink-rgb));
  outline-offset: 2px;
}
.sc-input:focus:not(:focus-visible), .sc-option:focus:not(:focus-visible), .sc-swatch:focus:not(:focus-visible) { outline: none; }
.sc-input::placeholder { color: var(--ink-muted); opacity: 1; }
`;

const CAPTION: CSSProperties = { fontSize: 12.5, fontWeight: 700, lineHeight: "16px" };

/** A text field: 44px tall, 16px type (no zoom on a phone), the theme's ink and edge. */
function fieldInputStyle(night: boolean): CSSProperties {
  const t = palette(night);
  return {
    width: "100%",
    boxSizing: "border-box",
    minHeight: 44,
    padding: "0 14px",
    borderRadius: 12,
    border: `1px solid ${t.fieldBorder}`,
    background: "rgba(var(--scrim-rgb), 0.03)",
    color: t.ink,
    fontFamily: "inherit",
    fontSize: 16,
  };
}

/** Caption, field, hint. A `<label>`, so a tap on the caption focuses the field. */
function FieldBox({ label, hint, night, children }: { label: string; hint?: string; night: boolean; children: ReactNode }) {
  const t = palette(night);
  return (
    <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <span style={{ ...CAPTION, color: t.secondary }}>{label}</span>
      {children}
      {hint ? <span style={{ fontSize: 12.5, lineHeight: "17px", color: t.muted }}>{hint}</span> : null}
    </label>
  );
}

/**
 * A radio group of tiles. Not a `<label>` (a click on a label clicks the
 * first button inside it). One tab stop (the picked option, or the first one
 * that can be picked); arrows, Home and End move the choice and the focus.
 */
function ChoiceGroup({
  label,
  hint,
  night,
  stacked,
  options,
  value,
  onChange,
}: {
  label: string;
  hint?: string;
  night: boolean;
  stacked: boolean;
  options: ReadonlyArray<{ value: string; label: string; sub?: string; disabled?: boolean }>;
  value: string;
  onChange: (v: string) => void;
}) {
  const t = palette(night);
  const refs = useRef(new Map<string, HTMLButtonElement | null>());
  const pickable = options.filter((o) => !o.disabled);
  const stop = pickable.some((o) => o.value === value) ? value : (pickable[0]?.value ?? null);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (pickable.length === 0) return;
    const at = Math.max(0, pickable.findIndex((o) => o.value === stop));
    let to: number;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") to = (at + 1) % pickable.length;
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") to = (at - 1 + pickable.length) % pickable.length;
    else if (e.key === "Home") to = 0;
    else if (e.key === "End") to = pickable.length - 1;
    else return;
    e.preventDefault();
    const next = pickable[to];
    if (!next) return;
    onChange(next.value);
    refs.current.get(next.value)?.focus();
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <span aria-hidden="true" style={{ ...CAPTION, color: t.secondary }}>
        {label}
      </span>
      <div
        role="radiogroup"
        aria-label={label}
        onKeyDown={onKeyDown}
        style={{ display: "grid", gridTemplateColumns: stacked ? "1fr" : "repeat(auto-fit, minmax(132px, 1fr))", gap: 8 }}
      >
        {options.map((o) => {
          const on = o.value === value;
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={on}
              disabled={o.disabled}
              tabIndex={o.value === stop ? 0 : -1}
              ref={(el) => {
                refs.current.set(o.value, el);
              }}
              onClick={() => {
                if (!o.disabled) onChange(o.value);
              }}
              className="sc-option"
              style={{
                minHeight: 44,
                boxSizing: "border-box",
                padding: "8px 12px",
                borderRadius: 12,
                border: on ? `1.5px solid ${t.ink}` : `1px solid ${t.fieldBorder}`,
                background: on ? "rgba(var(--scrim-rgb), 0.06)" : "transparent",
                color: t.ink,
                fontFamily: "inherit",
                textAlign: "left",
                cursor: o.disabled ? "not-allowed" : "pointer",
                opacity: o.disabled ? 0.45 : 1,
              }}
            >
              <span style={{ display: "block", fontSize: 14, fontWeight: 700, lineHeight: "19px" }}>{o.label}</span>
              {o.sub ? <span style={{ display: "block", marginTop: 2, fontSize: 12.5, lineHeight: "17px", color: t.muted }}>{o.sub}</span> : null}
            </button>
          );
        })}
      </div>
      {hint ? <span style={{ fontSize: 12.5, lineHeight: "17px", color: t.muted }}>{hint}</span> : null}
    </div>
  );
}

/** The club's backdrop: one swatch per picker backdrop, each a 44px target. Not a `<label>`, for the reason above. */
function BackdropPicker({
  night,
  stacked,
  value,
  hint,
  onChange,
}: {
  night: boolean;
  stacked: boolean;
  value: BackdropKey;
  hint: string;
  onChange: (key: BackdropKey) => void;
}) {
  const t = palette(night);
  return (
    <div role="group" aria-label="Backdrop" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <span aria-hidden="true" style={{ ...CAPTION, color: t.secondary }}>
        Backdrop
      </span>
      <div style={{ display: "grid", gridTemplateColumns: stacked ? "repeat(5, 1fr)" : "repeat(auto-fit, minmax(36px, 1fr))", gap: 6 }}>
        {/* The shared list (Oct 22, 2026): only what the database takes today. */}
        {pickerBackdrops().map((preset) => {
          const on = preset.key === value;
          return (
            <button
              key={preset.key}
              type="button"
              title={preset.label}
              aria-label={preset.label}
              aria-pressed={on}
              onClick={() => onChange(preset.key)}
              className="sc-swatch"
              style={{
                height: 44,
                minWidth: 0,
                boxSizing: "border-box",
                borderRadius: 10,
                background: preset.css,
                border: on ? `2px solid ${t.ink}` : "1px solid rgba(var(--scrim-rgb), 0.14)",
                padding: 0,
                cursor: "pointer",
              }}
            />
          );
        })}
      </div>
      <span style={{ fontSize: 12.5, lineHeight: "17px", color: t.muted }}>{hint}</span>
    </div>
  );
}

/**
 * A kind chip's padding, the StepInto.tsx rule: the ✓'s room is in the
 * padding, half on each side, so an unpicked label sits centred and a pick
 * never grows the chip. On pick the label slides right by that half
 * (a transform, no layout change) and the ✓ shows in the left padding.
 */
const KIND_TICK_ROOM = 8;
const KIND_CHIP_PAD_X = 14 + KIND_TICK_ROOM / 2;

/** The ✓ of a picked kind, out of the flow, in the chip's left padding. */
const kindCheckStyle: CSSProperties = {
  position: "absolute",
  left: 6,
  top: "50%",
  transform: "translateY(-50%)",
  fontSize: 11,
  lineHeight: 1,
  fontWeight: 700,
};

/** A kind's label: centred unpicked, slid over by half the ✓'s room on pick. */
function kindLabelStyle(on: boolean): CSSProperties {
  return { display: "inline-block", transform: on ? `translateX(${KIND_TICK_ROOM / 2}px)` : "none" };
}

/**
 * The club's kinds (Dec 10, 2026): 1 or 2 of the fixed list, the same ids
 * students pick at "What are you into?". Public on the club's page. Shared
 * with the club page's Edit page (admin-actions.tsx), so it is drawn in the
 * theme tokens only. Toggle chips (`aria-pressed`); with 2 picked the
 * others say so instead of taking a third.
 */
export function ClubKindPicker({
  value,
  onChange,
  error,
  labelledBy,
}: {
  value: readonly string[];
  onChange: (next: string[]) => void;
  error?: string | null;
  /** A host's own caption (the Edit page's FieldLabel); then this one is left out. */
  labelledBy?: string;
}) {
  const ownLabelId = useId();
  const labelId = labelledBy ?? ownLabelId;
  const hintId = useId();
  const full = value.length >= CLUB_KINDS_MAX;
  return (
    <div role="group" aria-labelledby={labelId} aria-describedby={hintId} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      {labelledBy ? null : (
        <span id={labelId} style={{ ...CAPTION, color: "var(--ink-2)" }}>
          {START_CLUB_COPY.kinds}
        </span>
      )}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {CLUB_KINDS.map((k) => {
          const on = value.includes(k.id);
          const blocked = !on && full;
          return (
            <button
              key={k.id}
              type="button"
              aria-pressed={on}
              aria-disabled={blocked || undefined}
              onClick={() => {
                if (on) onChange(value.filter((v) => v !== k.id));
                else if (!blocked) onChange([...value, k.id]);
              }}
              className="sc-option sc-kind"
              // A pick never changes the chip's width (Dec 10, 2026, walk
              // R21: the row used to jump a line). One weight, one border
              // width (the heavier stroke is an inset shadow), and the ✓
              // sits in the left padding every chip already has.
              style={{
                position: "relative",
                minHeight: 44,
                boxSizing: "border-box",
                padding: `0 ${KIND_CHIP_PAD_X}px`,
                borderRadius: 999,
                border: `1px solid ${on ? "var(--charcoal)" : "var(--hairline)"}`,
                boxShadow: on ? "inset 0 0 0 0.5px var(--charcoal)" : "none",
                background: on ? "rgba(var(--scrim-rgb), 0.08)" : "transparent",
                color: "var(--charcoal)",
                fontFamily: "inherit",
                fontSize: 14,
                fontWeight: 600,
                cursor: blocked ? "not-allowed" : "pointer",
                opacity: blocked ? 0.45 : 1,
              }}
            >
              {on ? (
                <span aria-hidden="true" style={kindCheckStyle}>
                  ✓
                </span>
              ) : null}
              <span style={kindLabelStyle(on)}>{k.label}</span>
            </button>
          );
        })}
      </div>
      <span id={hintId} role={error ? "alert" : undefined} style={{ fontSize: 12.5, lineHeight: "17px", color: error ? "var(--error-ink)" : "var(--ink-muted)", fontWeight: error ? 600 : 400 }}>
        {error ?? (full ? START_CLUB_COPY.kindsFull : START_CLUB_COPY.kindsHint)}
      </span>
    </div>
  );
}
