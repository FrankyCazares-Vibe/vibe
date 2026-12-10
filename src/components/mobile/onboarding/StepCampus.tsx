"use client";

import { useEffect, useRef, useState, type CSSProperties, type JSX, type RefObject } from "react";

import { JunkHelp } from "@/components/auth/JunkHelp";
import { vbButton } from "@/components/ui/vibe-button";
import { offersCodeBox } from "@/lib/auth/school-code-life";
import { vibeRequest } from "@/lib/feedback/request";
import { toast } from "@/lib/feedback/toast";
import {
  SYSTEM_LABEL,
  campusPickerSub,
  isSchoolSystem,
  listedCampusesForSystem,
  type SchoolSystem,
} from "@/lib/iu/campuses";
import {
  PURDUE_EMAIL_RE,
  clearPurdueWait,
  keepPurdueCode,
  readPurdueWait,
  startPurdueWait,
} from "@/lib/onboarding/purdue-wait";

import { ONB_COPY } from "./onb-copy";
import {
  COLORS,
  fieldErrorStyle,
  h2Style,
  hintBelowStyle,
  inputStyle,
  labelStyle,
  subIntroStyle,
  TAG,
} from "./onb-theme";

/**
 * Onboarding step 2, "which campus is yours?" (wave plan
 * `handoffs/2026-09-16-wave-plan-follow-onboarding-edit.md` §9 B12 item 8).
 *
 * THE CHOICES FOLLOW THE UNIVERSITY THE SCHOOL EMAIL PROVED (ac014a3). Cards
 * come from `listedCampusesForSystem(system)` (Dec 9: only Indianapolis and
 * Bloomington exist in the app for now), so an IU student picks Indianapolis
 * or Bloomington, and a Purdue student has Indianapolis only. With one
 * choice it is shown already chosen (the boot's `preselectId` is that campus,
 * and an empty pick is filled here too), with no "from your school email"
 * tag, since the email didn't pick it. Otherwise nothing is picked here: the
 * parent starts the pick empty unless the student already confirmed one.
 * There is no campus list in this file.
 *
 * A student with no university on record sees one line and no cards; the
 * parent lets them continue without a campus.
 *
 * PURDUE STUDENT WITH AN IU EMAIL (open question Q8). While an IU student has
 * Indianapolis picked, a link opens an inline panel that sends a code to their
 * @purdue.edu address, verifies it, then re-reads `/api/campuses` so the parent
 * can swap the university without a reload. In replay the panel opens and
 * checks the domain, but Send and Verify send nothing. Agents never submit it
 * on production: it sends a real email. While it waits for the code it shows
 * "Check Junk first" (JunkHelp) above the code box, and the address and digits
 * stay in this tab, so a reload brings them back (purdue-wait.ts). Sending
 * again never cancels one of these codes, so nothing here says it does. After
 * a send that failed, "I already have a code" opens the box for someone whose
 * earlier email came (offersCodeBox). There's no screen for the code after
 * setup, so both lines say to finish here before Continue.
 *
 * The root is a fragment from the `h2` down; the parent renders the section,
 * the Otto orb and the footer's Continue (which saves the pick). The local
 * strings below are mirrored verbatim by `public/html/onboarding.html` (B13).
 */

/** Identical to the step route's `system_missing` line (`onboarding-step/route.ts`). */
export const SYSTEM_MISSING_COPY =
  "We couldn't match your school email to a university yet. Try again later.";
export const SWITCH_SEND_FAILED = "Couldn't send the code.";
export const SWITCH_VERIFY_FAILED = "Couldn't verify that code.";
export const CAMPUSES_LOAD_FAILED = "Couldn't load your campuses.";

export function StepCampus(p: {
  /** The account, for what this tab keeps. Not used in replay. */
  userId?: string;
  system: SchoolSystem | null;
  campusId: string;
  preselectId: string | null;
  error: string | null;
  replay: boolean;
  /**
   * Something is saving (the campus, or the Purdue panel's Send / Verify). The
   * cards hold still meanwhile, so a tap can't swap the pick under a save or
   * close the panel before its answer arrives.
   */
  busy: boolean;
  groupRef: RefObject<HTMLDivElement | null>;
  onPick: (id: string) => void;
  onBusy: (busy: boolean) => void;
  onSystemChanged: (next: { system: SchoolSystem; currentCampusId: string | null }) => void;
}): JSX.Element {
  const { system, campusId, preselectId, error, replay, busy, groupRef, onPick } = p;
  const copy = ONB_COPY.campus;
  const choices = listedCampusesForSystem(system);
  // One choice (a Purdue student: Indianapolis): show it already chosen.
  const onlyId = choices.length === 1 ? choices[0].id : null;
  useEffect(() => {
    if (onlyId && campusId === "" && !busy) onPick(onlyId);
  }, [onlyId, campusId, busy, onPick]);

  if (system === null) {
    return (
      <>
        <h2 style={h2Style}>{copy.title}</h2>
        <p role="status" style={subIntroStyle}>
          {SYSTEM_MISSING_COPY}
        </p>
      </>
    );
  }

  const label = SYSTEM_LABEL[system];
  const note = (onlyId ? copy.noteSingle : copy.note).replace(/\{system\}/g, () => label);
  const showPurdueLink = system === "iu" && campusId === "indianapolis";

  return (
    <>
      <h2 style={h2Style}>{copy.title}</h2>
      <p style={subIntroStyle}>{system === "purdue" ? copy.ottoPurdue : copy.ottoIu}</p>

      <div style={groupWrapStyle}>
        <div
          ref={groupRef}
          role="radiogroup"
          aria-label={copy.title}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "onbCampusError" : "onbCampusNote"}
          style={campusListStyle}
        >
          {choices.map((c) => {
            const selected = campusId === c.id;
            return (
              <label key={c.id} style={campusCardStyle(selected)}>
                <input
                  type="radio"
                  name="onb-campus"
                  value={c.id}
                  checked={selected}
                  disabled={busy}
                  onChange={() => onPick(c.id)}
                  style={campusRadioStyle}
                />
                <span style={campusTextStyle}>
                  <span style={campusTitleRowStyle}>
                    <span style={campusTitleStyle}>{c.shortName}</span>
                    {c.id === preselectId && !onlyId && <span style={campusTagStyle}>{copy.fromEmailTag}</span>}
                    {!c.isOpen && <span style={campusSoonStyle}>{copy.notOpen}</span>}
                  </span>
                  <span style={campusSubStyle}>{campusPickerSub(c, system)}</span>
                </span>
              </label>
            );
          })}
        </div>
        {error && (
          <p id="onbCampusError" role="alert" style={fieldErrorStyle}>
            {error}
          </p>
        )}
        <p id="onbCampusNote" style={hintBelowStyle}>
          {note}
        </p>
        {showPurdueLink && (
          <PurdueSwitch
            userId={replay ? undefined : p.userId}
            replay={replay}
            onBusy={p.onBusy}
            onSystemChanged={p.onSystemChanged}
          />
        )}
      </div>
    </>
  );
}

/**
 * The @purdue.edu switch: a text link, then an inline panel (email → code).
 * Each request is wrapped in `onBusy(true/false)` so the parent's header and
 * footer hold still while it runs.
 */
function PurdueSwitch(p: {
  userId: string | undefined;
  replay: boolean;
  onBusy: (busy: boolean) => void;
  onSystemChanged: (next: { system: SchoolSystem; currentCampusId: string | null }) => void;
}): JSX.Element {
  const { userId, replay, onBusy, onSystemChanged } = p;
  const copy = ONB_COPY.campus;
  // The phone tree only ever renders in the browser (OnboardingSwitch), so
  // this can read the tab's storage as it mounts.
  const [kept] = useState(() => readPurdueWait(userId));
  const [open, setOpen] = useState(kept !== null);
  const [email, setEmail] = useState(kept?.email ?? "");
  const [code, setCode] = useState(kept?.code ?? "");
  const [sent, setSent] = useState(kept !== null);
  const [haveCode, setHaveCode] = useState(kept?.haveCode ?? false);
  // A send of this address failed, and an earlier code may still work.
  const [offerCode, setOfferCode] = useState(false);
  // That button goes once the box opens, so the cursor goes to the box. Only
  // on the tap: a reload that brings the box back doesn't open the keyboard.
  const codeBox = useRef<HTMLInputElement>(null);
  const [focusCode, setFocusCode] = useState(false);
  useEffect(() => {
    if (focusCode) codeBox.current?.focus();
  }, [focusCode]);
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [panelError, setPanelError] = useState<string | null>(null);

  const close = () => {
    clearPurdueWait(userId);
    setOpen(false);
    setEmail("");
    setCode("");
    setSent(false);
    setHaveCode(false);
    setOfferCode(false);
    setFocusCode(false);
    setPanelError(null);
  };

  /** "I already have a code": opens the box for the address just tried. Sends nothing. */
  const openWithCode = () => {
    startPurdueWait(userId, email.trim(), true);
    setOfferCode(false);
    setPanelError(null);
    setHaveCode(true);
    setSent(true);
    setFocusCode(true);
  };

  /** After a verified code: read the university back and hand it to the parent. */
  const reread = async () => {
    clearPurdueWait(userId);
    const r = await vibeRequest<{ system?: unknown; currentCampusId?: unknown }>("/api/campuses", {
      cache: "no-store",
      quiet: true,
      failure: CAMPUSES_LOAD_FAILED,
    });
    if (r.ok && isSchoolSystem(r.data.system)) {
      onSystemChanged({
        system: r.data.system,
        currentCampusId: typeof r.data.currentCampusId === "string" ? r.data.currentCampusId : null,
      });
      toast({ message: copy.switchDone, tone: "info" });
      close();
      return true;
    }
    // The school is verified, but this page can't see it yet: reload, and the
    // new boot carries the new university (the pagehide flush keeps the draft).
    toast({ message: copy.switchDone, tone: "info" });
    window.location.reload();
    return false;
  };

  const send = async () => {
    if (sending || verifying) return;
    const schoolEmail = email.trim();
    if (!PURDUE_EMAIL_RE.test(schoolEmail)) {
      setPanelError(copy.switchWrongDomain);
      return;
    }
    setPanelError(null);
    setOfferCode(false);
    if (replay) {
      setSent(true);
      return;
    }
    setSending(true);
    onBusy(true);
    const r = await vibeRequest<{ alreadyVerified?: unknown }>("/api/auth/school-email/request", {
      method: "POST",
      json: { schoolEmail },
      quiet: true,
      failure: SWITCH_SEND_FAILED,
    });
    if (r.ok && r.data.alreadyVerified === true) {
      await reread();
      setSending(false);
      onBusy(false);
      return;
    }
    setSending(false);
    onBusy(false);
    if (!r.ok) {
      // A 429 carries its own line in `error` ("No new email was sent…").
      setPanelError(r.error ?? r.message);
      setOfferCode(offersCodeBox(r.status));
      return;
    }
    startPurdueWait(userId, schoolEmail);
    setSent(true);
  };

  const verify = async () => {
    if (sending || verifying || code.length !== 8) return;
    setPanelError(null);
    if (replay) {
      toast({ message: copy.switchDone, tone: "info" });
      close();
      return;
    }
    setVerifying(true);
    onBusy(true);
    const r = await vibeRequest("/api/auth/school-email/confirm-code", {
      method: "POST",
      json: { schoolEmail: email.trim(), code },
      quiet: true,
      failure: SWITCH_VERIFY_FAILED,
    });
    if (r.ok) await reread();
    setVerifying(false);
    onBusy(false);
    if (!r.ok) setPanelError(r.error ?? r.message);
  };

  if (!open) {
    return (
      <button type="button" style={switchLinkStyle} onClick={() => setOpen(true)}>
        {copy.purdueLink}
      </button>
    );
  }

  const working = sending || verifying;
  return (
    <div style={panelStyle}>
      <label htmlFor="onbPurdueEmail" style={labelStyle}>
        {copy.switchLabel}
      </label>
      <input
        id="onbPurdueEmail"
        type="email"
        value={email}
        onChange={(e) => {
          setEmail(e.target.value);
          setOfferCode(false);
        }}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        placeholder={copy.switchPlaceholder}
        disabled={working || sent}
        style={inputStyle}
      />
      {!sent && (
        <button type="button" className={panelPrimary} style={{ marginTop: 4 }} disabled={working} aria-busy={sending} onClick={() => void send()}>
          {sending ? copy.switchSending : copy.switchSend}
        </button>
      )}
      {sent && (
        <>
          <p role="status" style={hintBelowStyle}>
            {haveCode ? copy.switchHaveCodeNote : copy.switchSent}
          </p>
          {/* Profile setup is dark in both looks, so the help is too. */}
          <div className="vibe-night-island">
            <JunkHelp email={email} />
          </div>
          <label htmlFor="onbPurdueCode" style={labelStyle}>
            {copy.switchCodeLabel}
          </label>
          <input
            ref={codeBox}
            id="onbPurdueCode"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            value={code}
            onChange={(e) => {
              const digits = e.target.value.replace(/\D/g, "").slice(0, 8);
              setCode(digits);
              keepPurdueCode(userId, digits);
            }}
            maxLength={8}
            disabled={working}
            style={inputStyle}
          />
          <button
            type="button"
            className={panelPrimary}
            style={{ marginTop: 4 }}
            disabled={working || code.length !== 8}
            aria-busy={verifying}
            onClick={() => void verify()}
          >
            {verifying ? copy.switchVerifying : copy.switchVerify}
          </button>
        </>
      )}
      {panelError && (
        <p role="alert" style={fieldErrorStyle}>
          {panelError}
        </p>
      )}
      {offerCode && !sent && (
        <button type="button" style={haveCodeStyle} disabled={working} onClick={openWithCode}>
          {copy.switchHaveCode}
        </button>
      )}
      <button type="button" className={panelQuiet} disabled={working} onClick={close}>
        {copy.switchCancel}
      </button>
    </div>
  );
}

// ── Styles ─────────────────────────────────────────────────────────────────────

const groupWrapStyle: CSSProperties = {
  width: "100%",
  textAlign: "left",
  marginTop: 4,
};

// One radio card per campus the student may call home: title = short name,
// sub-line = the shared-community copy ("IU Indianapolis · one community with
// Purdue Indianapolis (formerly IUPUI)") or the full name. Cards clear 44 px
// so they're a comfortable tap, and the whole card is the label.
const campusListStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 8,
};
function campusCardStyle(selected: boolean): CSSProperties {
  return {
    display: "flex",
    alignItems: "flex-start",
    gap: 12,
    minHeight: 56,
    padding: "12px 14px",
    borderRadius: 12,
    background: selected ? "rgba(255,92,53,.12)" : COLORS.fieldBg,
    border: `1px solid ${selected ? "rgba(255,92,53,.45)" : COLORS.fieldBorder}`,
    color: "white",
    cursor: "pointer",
    transition: "background .15s, border-color .15s",
  };
}
const campusRadioStyle: CSSProperties = {
  accentColor: COLORS.accent,
  width: 18,
  height: 18,
  marginTop: 2,
  flexShrink: 0,
};
const campusTextStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 3,
  minWidth: 0,
};
const campusTitleRowStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: 6,
};
const campusTitleStyle: CSSProperties = {
  fontSize: 15,
  fontWeight: 600,
};
const campusSubStyle: CSSProperties = {
  fontSize: 12,
  lineHeight: 1.4,
  color: "rgba(255,255,255,.55)",
};
const campusPillBase: CSSProperties = {
  fontSize: 10,
  fontWeight: 700,
  letterSpacing: "0.04em",
  textTransform: "uppercase",
  borderRadius: 999,
  padding: "2px 7px",
  whiteSpace: "nowrap",
};
/** The coral tag look (Dec 9): `TAG` in onb-theme.ts, shared with StepClubs. */
const campusTagStyle: CSSProperties = {
  ...campusPillBase,
  color: TAG.ink,
  background: TAG.bg,
  border: `1px solid ${TAG.line}`,
};
const campusSoonStyle: CSSProperties = {
  ...campusPillBase,
  color: "rgba(255,255,255,.55)",
  background: "rgba(255,255,255,.06)",
  border: `1px solid ${COLORS.faintBorder}`,
};

// ── Purdue switch ─────────────────────────────────────────────────────────
// The way in is a sentence-long link (a question and its answer), so it keeps
// the link look, and so does its twin "I already have a code" (purdue-wait.test.ts
// pins that button's markup). The panel's buttons are the shared set (Dec 2, 2026).
const switchLinkStyle: CSSProperties = {
  display: "block",
  width: "100%",
  background: "transparent",
  fontFamily: "inherit",
  fontWeight: 500,
  fontSize: 14,
  border: "none",
  textAlign: "center",
  minHeight: 44,
  marginTop: 10,
  padding: "10px 4px",
  color: TAG.ink,
  textDecoration: "underline",
  textUnderlineOffset: 3,
  lineHeight: 1.4,
};
const panelStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 8,
  marginTop: 14,
  padding: 14,
  borderRadius: 14,
  background: "rgba(255,255,255,.03)",
  border: `1px solid ${COLORS.fieldBorder}`,
};
const haveCodeStyle: CSSProperties = {
  ...switchLinkStyle,
  marginTop: 0,
};
const panelPrimary = vbButton({ variant: "primary", block: true });
const panelQuiet = vbButton({ variant: "quiet", size: "sm", block: true });
