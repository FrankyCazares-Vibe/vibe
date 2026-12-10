"use client";

import { motion } from "motion/react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { ImageCropperModal } from "@/components/ImageCropperModal";
import { ClubKindPicker } from "@/components/orgs/StartClubForm";
import { useNightTheme } from "@/components/mobile/messages/theme";
import { FONT as SHEET_FONT, SERIF as SHEET_SERIF, palette } from "@/components/mobile/messages/v2-tokens";
import { vbButton } from "@/components/ui/vibe-button";
import { useHideTabBar } from "@/lib/chat/use-hide-tabbar";
import { vibeRequest } from "@/lib/feedback/request";
import { toast } from "@/lib/feedback/toast";
import { SPRING_SNAPPY, SPRING_SOFT } from "@/lib/motion/springs";
import { backdropFor, pickerBackdrops } from "@/lib/orgs/backdrops";
import {
  AUDIENCE_HELP,
  OFFICER_FOLLOW_HELP,
  WHO_CAN_JOIN_OPTIONS,
  openToOptions,
} from "@/lib/orgs/join-copy";
import type { JoinPolicy, OrgAudience } from "@/lib/orgs/join-state";
import {
  MEETING_DAY_NAMES,
  MEETING_PLACE_MAX,
  normalizeMeetingPlace,
  startMinToTimeInput,
  timeInputToStartMin,
} from "@/lib/orgs/meeting-schedule";
import { MEETING_TIME_MAX, normalizeMeetingTime } from "@/lib/orgs/meeting-time";
import { CLUB_KINDS_ERROR_COPY, CLUB_KINDS_MIN, clubKindsOf } from "@/lib/profile/club-kinds";

import { AboutHeading, LookSection, NameField, useBackdropPreview } from "./club-page/LookSection";
import { editPageBody, lookStatus, nameProblem, openingBackdrop } from "./club-page/look-section";
import { usePhone } from "./club-page/use-phone";

type Link = { label: string; url: string };

/** The club's campus, for the "Open to" option that names a shared campus. */
type OpenToCampus = { name: string; shared: boolean } | null;

const MAX_DESC = 400;
const MAX_PHILANTHROPY = 500;

const inputStyle: React.CSSProperties = {
  width: "100%",
  padding: "10px 12px",
  borderRadius: 10,
  // Tokens: the Edit page is a night island, so they read dark there.
  border: "1px solid rgba(var(--scrim-rgb),0.14)",
  background: "rgba(var(--scrim-rgb),0.04)",
  color: "var(--charcoal)",
  fontFamily: "var(--font-body)",
  fontSize: 14,
  outline: "none",
};

/**
 * The meeting's day select and time input: the shared look at 16px (so a
 * phone doesn't zoom into it) and 44px tall, with the dark native picker.
 */
const scheduleControlStyle: React.CSSProperties = {
  ...inputStyle,
  fontSize: 16,
  minHeight: 44,
  colorScheme: "dark",
};

// ─── Edit page (photo, cover, description, when you meet, links, …) ──────

/** The fields the word filter can name, as the officer sees them. */
const BLOCKED_FIELD: Record<string, string> = {
  description: "The description",
  meeting_time: "When you meet",
  meeting_place: "Where you meet",
  links: "A link's name",
  philanthropy: "Philanthropy",
  name: "The name",
};

/** Refusals whose own sentence is the clearest thing to show. */
const OWN_WORDS = new Set([
  "invalid_description",
  "meeting_time_invalid",
  "meeting_schedule_invalid",
  "meeting_place_invalid",
  "invalid_join_policy",
  "invalid_audience",
  "audience_excludes_owner",
  "org_hidden",
]);

/** The background refusals (PATCH /api/orgs/[slug]), shown under the picker. */
const BACKDROP_REFUSED: Record<string, string> = {
  // A key the database can't hold yet (before migration 20261026100000).
  backdrop_not_ready: "That background can't be saved yet. Pick another one for now.",
  invalid_backdrop: "That background can't be saved. Pick another one.",
};

/**
 * The club page's Edit page (wave 2; the officer bar's "Edit details",
 * renamed). Since Oct 22, 2026 it opens on Look (LookSection.tsx: photo,
 * cover, the background picker), then About, with the club's name first.
 * "Change photo" and "Change cover" hand over to UploadAssetModal through
 * `onChangeAsset`; the opener keeps this dialog (concealed) when something
 * here was typed or picked, so the draft survives the picture. A hidden
 * club gets neither: the officer bar never offered them there. The page
 * behind shows the picked background until Edit page closes; only Save
 * keeps it.
 */
export function EditPageModal({
  orgId,
  orgHandle,
  hidden,
  openToCampus,
  initialName,
  initialBackdrop,
  logoUrl,
  bannerUrl,
  initialJoinPolicy,
  initialAudience,
  initialDescription,
  initialLinks,
  initialPhilanthropy,
  initialMeetingTime,
  meetingTimeReady,
  initialMeetingDay = null,
  initialMeetingStart = null,
  initialMeetingPlace = "",
  meetingScheduleReady = false,
  initialKinds,
  onChangeAsset,
  concealed = false,
  onClose,
}: {
  /** The club's id, for Look's initials tile in the club's own colour (club-color.ts). */
  orgId?: string;
  orgHandle: string;
  hidden: boolean;
  openToCampus: OpenToCampus;
  initialName: string;
  /** The stored `orgs.backdrop_preset` ("cream" and unknown keys open on the default). */
  initialBackdrop: string;
  /** The page's own picture addresses, for Look's thumbnails and the phone's preview. */
  logoUrl: string | null;
  bannerUrl: string | null;
  initialJoinPolicy: JoinPolicy;
  initialAudience: OrgAudience;
  initialDescription: string;
  initialLinks: Link[];
  initialPhilanthropy: string;
  initialMeetingTime: string;
  /** False when the database has no meeting_time yet: the field stays out. */
  meetingTimeReady: boolean;
  /** The weekly meeting as fields (the Clubs tab, Dec 8 2026): day 0..6, start in minutes, place. */
  initialMeetingDay?: number | null;
  initialMeetingStart?: number | null;
  initialMeetingPlace?: string;
  /** False when the database has no schedule columns yet (20261208100000): those fields stay out. */
  meetingScheduleReady?: boolean;
  /**
   * The club's stored `orgs.tags` (Dec 10, 2026): its kinds are read from it
   * (old non-kind tags never show and are kept by the server).
   */
  initialKinds?: readonly string[] | null;
  onChangeAsset?: (kind: "logo" | "banner", dirty: boolean) => void;
  concealed?: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const phone = usePhone();
  const offered = pickerBackdrops();
  // Fixed for this opening: Save sends a background only when another was picked.
  const [opening] = useState(() =>
    openingBackdrop(initialBackdrop, offered, backdropFor(initialBackdrop).key),
  );
  const [backdrop, setBackdrop] = useState<string>(opening);
  const [backdropErr, setBackdropErr] = useState<string | null>(null);
  const keepPreview = useBackdropPreview(backdropFor(backdrop).css);
  const [name, setName] = useState(initialName);
  const [nameErr, setNameErr] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement | null>(null);
  const [description, setDescription] = useState(initialDescription);
  // The club's kinds: 1 or 2 of the fixed list. Sent only when changed, so
  // a club that never picked can still save the rest.
  const [openingKinds] = useState<string[]>(() => clubKindsOf(initialKinds));
  const [kinds, setKinds] = useState<string[]>(openingKinds);
  const [kindsErr, setKindsErr] = useState<string | null>(null);
  const kindsRef = useRef<HTMLDivElement | null>(null);
  const kindsChanged = kinds.join(",") !== openingKinds.join(",");
  const [meetingTime, setMeetingTime] = useState(initialMeetingTime);
  const [links, setLinks] = useState<Link[]>(initialLinks);
  const [philanthropy, setPhilanthropy] = useState(initialPhilanthropy);
  const [joinPolicy, setJoinPolicy] = useState<JoinPolicy>(initialJoinPolicy);
  const [audience, setAudience] = useState<OrgAudience>(initialAudience);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [meetingBad, setMeetingBad] = useState(false);
  const meetingCountId = useId();
  // The weekly meeting as fields: the day (null = none), the start as the
  // time input holds it ("19:00", "" = none) and the place.
  const initialStartText = startMinToTimeInput(initialMeetingStart);
  const [meetingDay, setMeetingDay] = useState<number | null>(initialMeetingDay);
  const [meetingStart, setMeetingStart] = useState(initialStartText);
  const [meetingPlace, setMeetingPlace] = useState(initialMeetingPlace);
  const [placeBad, setPlaceBad] = useState(false);
  const [startBad, setStartBad] = useState(false);
  const placeCountId = useId();
  const placeLength = [...meetingPlace].length;
  const placeOver = placeLength > MEETING_PLACE_MAX;

  // Code points, as the database's char_length counts them.
  const meetingLength = [...meetingTime].length;
  const meetingOver = meetingLength > MEETING_TIME_MAX;

  const backdropChanged = backdrop !== opening;
  // Trimmed, as Save sends it: a stray space is no change to keep.
  const otherChanges =
    name.trim() !== initialName.trim() ||
    description !== initialDescription ||
    meetingTime !== initialMeetingTime ||
    meetingDay !== initialMeetingDay ||
    meetingStart !== initialStartText ||
    meetingPlace !== initialMeetingPlace ||
    philanthropy !== initialPhilanthropy ||
    joinPolicy !== initialJoinPolicy ||
    audience !== initialAudience ||
    kindsChanged ||
    JSON.stringify(links) !== JSON.stringify(initialLinks);
  const dirty = backdropChanged || otherChanges;
  const status = lookStatus({
    from: backdropChanged ? backdropFor(opening).label : null,
    to: backdropChanged ? backdropFor(backdrop).label : null,
    otherChanges,
  });

  const save = async () => {
    setErr(null);
    setMeetingBad(false);
    setPlaceBad(false);
    setStartBad(false);
    setNameErr(null);
    setBackdropErr(null);
    setKindsErr(null);
    if (kindsChanged && kinds.length < CLUB_KINDS_MIN) {
      setKindsErr(CLUB_KINDS_ERROR_COPY.kinds_required);
      kindsRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
      return;
    }
    // Judged only when changed, as the route judges it: an old name never
    // stands in the way of saving the rest.
    const badName = name.trim() !== initialName.trim() ? nameProblem(name) : null;
    if (badName) {
      setNameErr(badName);
      nameRef.current?.focus();
      return;
    }
    // When it meets goes only when changed, so a database without the
    // column never sees it (the route answers 503 to a body that carries
    // it there). What else goes, and why, is look-section.ts `editPageBody`.
    let meeting: { value: string; initial: string } | null = null;
    if (meetingTimeReady) {
      const next = normalizeMeetingTime(meetingTime);
      if (!next.ok) {
        setErr(next.message);
        setMeetingBad(true);
        return;
      }
      meeting = { value: next.value, initial: initialMeetingTime };
    }
    // The day, start and place go each only when changed, the same way.
    // No day means no start time (the database's own rule), so clearing the
    // day clears the time with it.
    let schedule: Parameters<typeof editPageBody>[0]["meetingSchedule"] = null;
    if (meetingScheduleReady) {
      const startMin = meetingDay === null ? null : timeInputToStartMin(meetingStart);
      if (startMin === undefined) {
        setErr("Pick a start time, or leave it empty.");
        setStartBad(true);
        return;
      }
      const place = normalizeMeetingPlace(meetingPlace);
      if (!place.ok) {
        setErr(place.message);
        setPlaceBad(true);
        return;
      }
      schedule = {
        value: { day: meetingDay, startMin, place: place.value },
        initial: { day: initialMeetingDay, startMin: initialMeetingStart, place: initialMeetingPlace },
      };
    }
    const body = editPageBody({
      hidden,
      name,
      initialName,
      backdrop,
      openingBackdrop: opening,
      description,
      philanthropy,
      links,
      joinPolicy,
      initialJoinPolicy,
      audience,
      initialAudience,
      meetingTime: meeting,
      meetingSchedule: schedule,
    });
    const json = kindsChanged ? { ...body, kinds } : body;

    setBusy(true);
    const r = await vibeRequest(`/api/orgs/${encodeURIComponent(orgHandle)}`, {
      method: "PATCH",
      json,
      quiet: true,
      failure: "Couldn't save the page.",
    });
    setBusy(false);
    if (!r.ok) {
      const blocked = r.code === "content_blocked" && r.field ? BLOCKED_FIELD[r.field] : undefined;
      // The name and the background answer beside their own field.
      if ((r.code === "content_blocked" && r.field === "name") || r.code === "invalid_name") {
        setNameErr(
          r.code === "invalid_name"
            ? "A club's name is 2 to 50 characters."
            : "The name includes words that aren't allowed on Vibe. Edit it and try again.",
        );
        nameRef.current?.focus();
      } else if (r.code && Object.hasOwn(CLUB_KINDS_ERROR_COPY, r.code)) {
        setKindsErr(CLUB_KINDS_ERROR_COPY[r.code as keyof typeof CLUB_KINDS_ERROR_COPY]);
        kindsRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
      } else if (r.code && BACKDROP_REFUSED[r.code]) {
        setBackdropErr(BACKDROP_REFUSED[r.code]);
      } else if (r.code === "meeting_time_unavailable") {
        setErr("When you meet can't be saved yet. Try again later.");
        setMeetingBad(true);
      } else if (r.code === "meeting_schedule_unavailable") {
        setErr("When and where you meet can't be saved yet. Try again later.");
      } else if (blocked) {
        setErr(`${blocked} includes words that aren't allowed on Vibe. Edit it and try again.`);
        if (r.field === "meeting_time") setMeetingBad(true);
        if (r.field === "meeting_place") setPlaceBad(true);
      } else if (r.code && OWN_WORDS.has(r.code) && r.error) {
        setErr(r.error);
        if (r.code === "meeting_time_invalid") setMeetingBad(true);
        if (r.code === "meeting_place_invalid") setPlaceBad(true);
        if (r.code === "meeting_schedule_invalid") setStartBad(true);
      } else {
        setErr(r.message);
      }
      // Signed out, Terms, a restriction: the fix is a page, so the toast
      // carries the button the inline line can't.
      if (r.action) toast({ message: r.message, tone: "error", action: r.action });
      return;
    }
    // The page keeps the new background; the refreshed page paints it too.
    keepPreview();
    router.refresh();
    onClose();
  };

  const footer = (
    <>
      {err ? <ErrorBanner text={err} /> : null}
      <div className="vibe-edit-actions">
        <span className="vibe-edit-status" data-dirty={dirty ? "" : undefined}>
          {status}
        </span>
        <button type="button" className={vbButton({ variant: "secondary", className: "vibe-edit-cancel" })} onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className={vbButton({ variant: "primary", className: "vibe-edit-save" })}
          onClick={() => void save()}
          disabled={busy}
          aria-busy={busy}
        >
          {busy ? "Saving…" : "Save"}
        </button>
      </div>
    </>
  );

  return (
    <ModalShell
      title="Edit page"
      onClose={onClose}
      concealed={concealed}
      layout="edit"
      eyebrow={initialName}
      tint={backdropFor(backdrop).css}
      footer={footer}
    >
      <LookSection
        orgId={orgId}
        phone={phone}
        name={name}
        handle={orgHandle}
        description={description}
        logoUrl={logoUrl}
        bannerUrl={bannerUrl}
        offered={offered}
        value={backdrop}
        onChange={(key) => {
          setBackdrop(key);
          setBackdropErr(null);
        }}
        onChangeAsset={!hidden && onChangeAsset ? (kind) => onChangeAsset(kind, dirty) : undefined}
        error={backdropErr}
      />

      <AboutHeading phone={phone} />
      <NameField
        value={name}
        onChange={(next) => {
          setName(next);
          setNameErr(null);
        }}
        error={nameErr}
        inputRef={nameRef}
      />

      <FieldLabel>Description</FieldLabel>
      <textarea
        value={description}
        maxLength={MAX_DESC}
        rows={3}
        onChange={(e) => setDescription(e.target.value)}
        placeholder="What's the club about?"
        aria-label="Description"
        style={{ ...inputStyle, resize: "vertical", minHeight: 70 }}
      />
      <Hint>{`${description.length} / ${MAX_DESC}`}</Hint>

      <FieldLabel id="org-edit-kinds">Kind of club</FieldLabel>
      <div ref={kindsRef}>
        <ClubKindPicker
          labelledBy="org-edit-kinds"
          value={kinds}
          onChange={(next) => {
            setKinds(next);
            setKindsErr(null);
          }}
          error={kindsErr}
        />
      </div>

      {meetingScheduleReady ? (
        <>
          <FieldLabel>When you meet</FieldLabel>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <select
              value={meetingDay === null ? "" : String(meetingDay)}
              onChange={(e) => {
                const next = e.target.value === "" ? null : Number(e.target.value);
                setMeetingDay(next);
                // No day, no time: the time goes with it.
                if (next === null) setMeetingStart("");
                setStartBad(false);
              }}
              aria-label="Day"
              style={scheduleControlStyle}
            >
              <option value="">—</option>
              {MEETING_DAY_NAMES.map((day, i) => (
                <option key={day} value={String(i)}>{`${day}s`}</option>
              ))}
            </select>
            <input
              type="time"
              value={meetingStart}
              step={300}
              disabled={meetingDay === null}
              onChange={(e) => {
                setMeetingStart(e.target.value);
                setStartBad(false);
              }}
              aria-label="Start time"
              aria-invalid={startBad ? true : undefined}
              style={{
                ...scheduleControlStyle,
                ...(meetingDay === null ? { opacity: 0.5 } : null),
                ...(startBad ? { border: "1px solid var(--error-ink)" } : null),
              }}
            />
          </div>
          <Hint>{meetingDay === null ? "Pick a day first, then the time." : "Every week, campus time."}</Hint>

          <FieldLabel>Where you meet</FieldLabel>
          <input
            type="text"
            value={meetingPlace}
            // Room for a pasted line to show as over; the save says so.
            maxLength={MEETING_PLACE_MAX * 2}
            onChange={(e) => {
              setMeetingPlace(e.target.value);
              setPlaceBad(false);
            }}
            placeholder="the Lantern Room"
            aria-label="Where you meet"
            aria-describedby={placeCountId}
            aria-invalid={placeOver || placeBad ? true : undefined}
            enterKeyHint="done"
            style={{
              ...scheduleControlStyle,
              ...(placeOver || placeBad ? { border: "1px solid var(--error-ink)" } : null),
            }}
          />
          <div
            id={placeCountId}
            style={{ fontSize: 12, color: placeOver ? "var(--error-ink)" : "var(--ink-muted)" }}
          >
            {`${placeLength} / ${MEETING_PLACE_MAX}`}
            {placeOver ? ` · Keep it to ${MEETING_PLACE_MAX} characters.` : " · Everyone sees it on the club page."}
          </div>
        </>
      ) : null}

      {meetingTimeReady ? (
        <>
          <FieldLabel>{meetingScheduleReady ? "Anything else? (optional)" : "When you meet"}</FieldLabel>
          <input
            type="text"
            value={meetingTime}
            // Room for a pasted line to show as over; the save says so.
            maxLength={MEETING_TIME_MAX * 2}
            onChange={(e) => {
              setMeetingTime(e.target.value);
              setMeetingBad(false);
            }}
            placeholder={
              meetingScheduleReady ? "Every other week, bring a laptop" : "Thursdays · 7 PM, the Lantern Room"
            }
            aria-label={meetingScheduleReady ? "Anything else about meetings" : "When you meet"}
            aria-describedby={meetingCountId}
            aria-invalid={meetingOver || meetingBad ? true : undefined}
            enterKeyHint="done"
            style={{
              ...inputStyle,
              ...(meetingOver || meetingBad ? { border: "1px solid var(--error-ink)" } : null),
            }}
          />
          <div
            id={meetingCountId}
            style={{ fontSize: 12, color: meetingOver ? "var(--error-ink)" : "var(--ink-muted)" }}
          >
            {`${meetingLength} / ${MEETING_TIME_MAX}`}
            {meetingOver ? " · Keep it to 60 characters." : " · Everyone sees it on the club page."}
          </div>
        </>
      ) : null}

      <FieldLabel>Links</FieldLabel>
      <Hint>Up to 10 — Instagram, GroupMe, website, application form, etc.</Hint>
      <LinksEditor value={links} onChange={setLinks} />

      <FieldLabel>Philanthropy</FieldLabel>
      <textarea
        value={philanthropy}
        maxLength={MAX_PHILANTHROPY}
        rows={3}
        onChange={(e) => setPhilanthropy(e.target.value)}
        placeholder="Annual fundraiser supporting Riley Children's Hospital — $40k raised in 2025."
        aria-label="Philanthropy"
        style={{ ...inputStyle, resize: "vertical", minHeight: 70 }}
      />
      <Hint>{`${philanthropy.length} / ${MAX_PHILANTHROPY}`}</Hint>

      {!hidden ? (
        <>
          <FieldLabel id="org-edit-who-can-join">Who can join</FieldLabel>
          <ChoiceGroup
            labelledBy="org-edit-who-can-join"
            value={joinPolicy}
            onChange={setJoinPolicy}
            options={WHO_CAN_JOIN_OPTIONS}
          />

          <FieldLabel id="org-edit-open-to">Open to</FieldLabel>
          <ChoiceGroup
            labelledBy="org-edit-open-to"
            value={audience}
            onChange={setAudience}
            options={openToOptions(openToCampus)}
          />
          <Hint>{AUDIENCE_HELP}</Hint>
          <Hint>{OFFICER_FOLLOW_HELP}</Hint>
        </>
      ) : null}
    </ModalShell>
  );
}

// ─── Banner / Logo upload ────────────────────────────────────────────────

/**
 * Exported for the setup list (/orgs/<h>/setup, the club's view wave 1),
 * which opens the logo and then the cover with it. `onSaved`, when given,
 * runs instead of `onClose` after a successful save, so the caller can go
 * on to the next picture.
 */
export function UploadAssetModal({
  orgHandle,
  kind,
  onClose,
  onSaved,
}: {
  orgHandle: string;
  kind: "banner" | "logo";
  onClose: () => void;
  onSaved?: () => void;
}) {
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const onPickFile = (f: File | null) => {
    setErr(null);
    // Hand off to the cropper before staging — confirmed crop becomes the
    // upload payload, cancel returns to the empty-file state.
    setPendingFile(f);
  };

  const onCroppedConfirm = (blob: Blob) => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    const cropped = new File(
      [blob],
      `${kind}-cropped.jpg`,
      { type: blob.type || "image/jpeg" },
    );
    setFile(cropped);
    setPreviewUrl(URL.createObjectURL(cropped));
    setPendingFile(null);
  };

  const upload = async () => {
    if (!file) return;
    setBusy(true);
    setErr(null);
    try {
      // 1) Sign a put URL for this org and asset kind.
      const signRes = await fetch(`/api/orgs/${orgHandle}/upload-url`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind,
          contentType: file.type,
          sizeBytes: file.size,
        }),
      });
      const signData = await signRes.json();
      if (!signData?.ok) {
        setErr(signData?.error || "Couldn't start the upload. Try again.");
        return;
      }

      // 2) PUT the file directly to R2, with the exact Content-Type the link
      //    was signed for (the route's `contentType`, else the one declared).
      const putRes = await fetch(signData.uploadUrl, {
        method: "PUT",
        headers: { "content-type": signData.contentType ?? file.type },
        body: file,
      });
      if (!putRes.ok) {
        setErr("Couldn't upload that picture. Try again.");
        return;
      }

      // 3) PATCH the org row with the new object key.
      const patchKey = kind === "banner" ? "banner_url" : "logo_url";
      const patchRes = await fetch(`/api/orgs/${orgHandle}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ [patchKey]: signData.objectKey }),
      });
      const patchData = await patchRes.json();
      if (!patchData?.ok) {
        setErr(patchData?.error || "Couldn't save the picture. Try again.");
        return;
      }

      router.refresh();
      if (onSaved) onSaved();
      else onClose();
    } catch (e) {
      console.error("[orgs admin] upload", e);
      setErr("No connection. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const isBanner = kind === "banner";
  const sizeHint = isBanner ? "10MB max · drag to position, scroll to zoom" : "5MB max · square crop";
  // Banner crops at 3:1 (Twitter banner shape). Output is 2400×800 so
  // banners stay sharp on retina + wider viewports — display container is
  // ≤1100px so 2x scale needs ≥2200, plus headroom for future wider layouts.
  const cropAspect = isBanner ? 3 : 1;
  const cropOutputMax = isBanner ? 2400 : 1024;
  const cropTitle = isBanner ? "Adjust cover" : "Adjust photo";

  return (
    <ModalShell
      title={isBanner ? "Change cover" : "Change photo"}
      onClose={onClose}
    >
      <div
        style={{
          height: isBanner ? 160 : 120,
          width: "100%",
          borderRadius: 14,
          background: previewUrl
            ? `url(${previewUrl}) center/cover`
            : "rgba(var(--scrim-rgb),0.05)",
          border: "1px dashed rgba(var(--scrim-rgb),0.2)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          color: "var(--ink-muted)",
          fontSize: 13,
          marginBottom: 10,
        }}
      >
        {!previewUrl ? "Your picture shows here." : null}
      </div>

      <label className={vbButton({ variant: "secondary" })}>
        {file ? "Change file" : "Pick a file"}
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          onChange={(e) => onPickFile(e.target.files?.[0] ?? null)}
          style={{ display: "none" }}
        />
      </label>
      <Hint>{sizeHint}</Hint>

      {err ? <ErrorBanner text={err} /> : null}

      <ModalFooter>
        <button type="button" onClick={onClose} className={vbButton({ variant: "secondary" })}>
          Cancel
        </button>
        <button
          type="button"
          onClick={upload}
          disabled={busy || !file}
          aria-busy={busy}
          className={vbButton({ variant: "primary" })}
        >
          {busy ? "Uploading…" : "Save"}
        </button>
      </ModalFooter>
      {pendingFile ? (
        <ImageCropperModal
          src={pendingFile}
          aspect={cropAspect}
          shape="rect"
          outputMaxSize={cropOutputMax}
          title={cropTitle}
          onCancel={() => setPendingFile(null)}
          onConfirm={onCroppedConfirm}
        />
      ) : null}
    </ModalShell>
  );
}

// ─── Shared modal scaffolding ────────────────────────────────────────────

/**
 * The officer dialogs' frame. A portal on <body> (wave 2): the club page now
 * opens these from the cover and the header row, and a `position: fixed`
 * dialog inside a transformed or blurred box would be pinned to that box
 * instead of the screen. Out there it is outside `.vibe-tabbar-page`, so it
 * hides the phone's tab bar itself (useHideTabBar). The Edit layout carries
 * `vibe-night-island` so theme tokens inside it read as Night, like the page
 * (and `vb-night`, so the shared buttons do too); the dialog layout follows
 * the look, as the card sheets do.
 *
 * Escape closes it when it is the top dialog (the cropper over it handles
 * its own). Focus moves into the panel and goes back where it was on close,
 * one tick late so a closing vaul sheet's own focus return lands first.
 * `concealed` keeps it mounted but out of sight (and its draft intact) while
 * another dialog opens over it.
 *
 * `layout="edit"` is Edit page's own frame (Oct 22, 2026, the Look boards):
 * on a computer a tall panel on the right with the page left in sight, so
 * the page can repaint as a background is picked; on a phone a sheet from
 * the bottom. Its header and `footer` stay put while the middle scrolls,
 * and `tint` washes the top of the panel in the picked background. It
 * arrives on springs.ts's springs (transform and opacity; with reduce motion
 * only the fade). Its classes are globals.css "The Edit page's Look section".
 */
function ModalShell({
  title,
  onClose,
  children,
  concealed = false,
  layout = "dialog",
  eyebrow,
  footer,
  tint,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  concealed?: boolean;
  layout?: "dialog" | "edit";
  /** Edit layout only: the small line over the title (the club's name). */
  eyebrow?: string;
  /** Edit layout only: the row under the scrolling middle. */
  footer?: React.ReactNode;
  /** Edit layout only: the background (CSS) that washes the panel's top. */
  tint?: string;
}) {
  useHideTabBar();
  const phone = usePhone();
  const night = useNightTheme();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  const closeRef = useRef(onClose);
  const concealedRef = useRef(concealed);
  useEffect(() => {
    closeRef.current = onClose;
    concealedRef.current = concealed;
  });

  useEffect(() => {
    let previous: HTMLElement | null = null;
    const t = window.setTimeout(() => {
      const active = document.activeElement as HTMLElement | null;
      if (active && active !== document.body && !panelRef.current?.contains(active)) previous = active;
      if (!concealedRef.current) panelRef.current?.focus({ preventScroll: true });
    }, 0);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || concealedRef.current) return;
      const open = document.querySelectorAll('[aria-modal="true"]');
      if (open[open.length - 1] !== rootRef.current) return;
      e.preventDefault();
      closeRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener("keydown", onKey);
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);

  // Back from under another dialog: focus comes back to this one.
  const wasConcealed = useRef(concealed);
  useEffect(() => {
    if (wasConcealed.current && !concealed) panelRef.current?.focus({ preventScroll: true });
    wasConcealed.current = concealed;
  }, [concealed]);

  // Only ever opened by a tap, so there is no server render to match.
  if (typeof document === "undefined") return null;

  if (layout === "edit") {
    return createPortal(
      <div
        ref={rootRef}
        className="vibe-night-island vb-night vibe-edit-root"
        onClick={(e) => {
          // A portal still bubbles React events to the page that opened it.
          e.stopPropagation();
          onClose();
        }}
        role="dialog"
        aria-modal={concealed ? undefined : "true"}
        aria-labelledby={titleId}
        style={concealed ? { display: "none" } : undefined}
      >
        <motion.div
          ref={panelRef}
          tabIndex={-1}
          className="vibe-edit-panel"
          onClick={(e) => e.stopPropagation()}
          // A phone's sheet rises from the bottom edge; a computer's panel
          // comes in a little from the right. Opacity quickly, so it is solid
          // early; with reduce motion on, the fade is what's left.
          initial={phone ? { y: "100%", opacity: 0 } : { x: 32, opacity: 0 }}
          animate={phone ? { y: "0%", opacity: 1 } : { x: 0, opacity: 1 }}
          transition={{ x: SPRING_SOFT, y: SPRING_SOFT, opacity: SPRING_SNAPPY }}
        >
          {tint ? <span aria-hidden className="vibe-edit-tint" style={{ background: tint }} /> : null}
          <div className="vibe-edit-head">
            <div style={{ flex: 1, minWidth: 0 }}>
              {eyebrow ? <div className="vibe-edit-eyebrow">{eyebrow}</div> : null}
              <h2 id={titleId} className="vibe-edit-title">
                {title}
              </h2>
            </div>
            <button type="button" className="vibe-edit-close vibe-press" onClick={onClose} aria-label="Close">
              <svg aria-hidden width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>
          <div className="vibe-edit-body">{children}</div>
          {footer ? <div className="vibe-edit-foot">{footer}</div> : null}
        </motion.div>
      </div>,
      document.body,
    );
  }

  // The dialog layout (Change cover / Change photo): the card sheet's look
  // (Dec 9, 2026; it was the old purple glass), following Light or Night as
  // the New event sheet does. A phone gets a sheet from the bottom on
  // `var(--paper)` (radius 28, the 40×5 handle, the 25px title, a 44px X); a
  // computer a centred card on DesktopDialog's numbers.
  const t = palette(night);
  return createPortal(
    <div
      ref={rootRef}
      className={night ? "vibe-night-island" : undefined}
      onClick={(e) => {
        // A portal still bubbles React events to the page that opened it.
        e.stopPropagation();
        onClose();
      }}
      role="dialog"
      aria-modal={concealed ? undefined : "true"}
      aria-labelledby={titleId}
      style={{
        position: "fixed",
        inset: 0,
        background: t.scrim,
        display: concealed ? "none" : "flex",
        alignItems: phone ? "flex-end" : "center",
        justifyContent: "center",
        zIndex: 1000,
        padding: phone ? 0 : 24,
      }}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        style={{
          width: phone ? "100%" : "min(520px, 100%)",
          maxHeight: phone ? "92dvh" : "min(86vh, 760px)",
          overflowY: "auto",
          boxSizing: "border-box",
          padding: phone ? "8px 16px calc(16px + env(safe-area-inset-bottom, 0px))" : "14px 20px 20px",
          color: t.ink,
          fontFamily: SHEET_FONT,
          background: t.surface,
          ...(phone
            ? {
                borderTopLeftRadius: 28,
                borderTopRightRadius: 28,
                borderTop: `1px solid ${t.fieldBorder}`,
                boxShadow: night ? "0 -18px 44px rgba(0,0,0,0.6)" : "0 -18px 44px rgba(20,20,22,0.18)",
              }
            : { borderRadius: 20, border: `1px solid ${t.fieldBorder}`, boxShadow: "var(--card-shadow), 0 24px 64px rgba(0,0,0,0.28)" }),
          display: "flex",
          flexDirection: "column",
          gap: 8,
          outline: "none",
        }}
      >
        {phone ? (
          <div aria-hidden style={{ alignSelf: "center", width: 40, height: 5, borderRadius: 999, background: "rgba(var(--scrim-rgb),0.24)", marginBottom: 2 }} />
        ) : null}
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
          <h2
            id={titleId}
            style={{
              flex: 1,
              minWidth: 0,
              margin: 0,
              fontFamily: SHEET_SERIF,
              ...(phone
                ? { fontWeight: 800, fontSize: 25, lineHeight: 1.05, letterSpacing: -0.5, fontVariationSettings: "'SOFT' 100" }
                : { fontWeight: 700, fontSize: 18, lineHeight: "24px", letterSpacing: "-0.2px" }),
            }}
          >
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="vibe-press"
            style={{
              width: 44,
              height: 44,
              marginRight: -6,
              flexShrink: 0,
              boxSizing: "border-box",
              display: "grid",
              placeItems: "center",
              padding: 0,
              borderRadius: 999,
              border: "1px solid rgba(var(--scrim-rgb),0.10)",
              background: "rgba(var(--scrim-rgb),0.04)",
              color: t.secondary,
              cursor: "pointer",
            }}
          >
            <svg aria-hidden width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

function ModalFooter({ children }: { children: React.ReactNode }) {
  return (
    <div
      style={{
        display: "flex",
        gap: 8,
        justifyContent: "flex-end",
        marginTop: 8,
      }}
    >
      {children}
    </div>
  );
}

function FieldLabel({ id, children }: { id?: string; children: React.ReactNode }) {
  return (
    <div
      id={id}
      style={{
        fontSize: 11,
        fontWeight: 700,
        letterSpacing: "0.12em",
        textTransform: "uppercase",
        color: "var(--ink-muted)",
        marginTop: 6,
      }}
    >
      {children}
    </div>
  );
}

function Hint({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ fontSize: 12, lineHeight: "16px", color: "var(--ink-muted)" }}>
      {children}
    </div>
  );
}

/**
 * A segmented single choice: one pill per option, label plus an optional
 * sub. A radiogroup, so a screen reader hears which one is picked.
 */
function ChoiceGroup<V extends string>({
  labelledBy,
  value,
  onChange,
  options,
}: {
  labelledBy: string;
  value: V;
  onChange: (next: V) => void;
  options: readonly { value: V; label: string; sub?: string }[];
}) {
  return (
    <div
      role="radiogroup"
      aria-labelledby={labelledBy}
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
        gap: 6,
      }}
    >
      {options.map((o) => {
        const selected = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(o.value)}
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "flex-start",
              justifyContent: "center",
              gap: 2,
              minHeight: 44,
              padding: "8px 12px",
              borderRadius: 10,
              textAlign: "left",
              fontFamily: "var(--font-body)",
              cursor: "pointer",
              color: "var(--charcoal)",
              // The app's picked chip (the coral tag tokens), not a gradient of its own.
              border: selected ? "1px solid var(--coral)" : "1px solid rgba(var(--scrim-rgb),0.14)",
              background: selected ? "var(--tag-bg)" : "rgba(var(--scrim-rgb),0.04)",
            }}
          >
            <span style={{ fontSize: 14, fontWeight: 700, lineHeight: 1.3 }}>{o.label}</span>
            {o.sub ? (
              <span style={{ fontSize: 12, lineHeight: 1.35, color: "var(--ink-2)" }}>
                {o.sub}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

function ErrorBanner({ text }: { text: string }) {
  return (
    <div
      role="alert"
      style={{
        padding: "8px 12px",
        borderRadius: 10,
        background: "rgba(232,77,77,0.12)",
        border: "1px solid rgba(232,77,77,0.35)",
        color: "var(--error-ink)",
        fontSize: 13,
        fontWeight: 600,
      }}
    >
      {text}
    </div>
  );
}

function LinksEditor({
  value,
  onChange,
}: {
  value: Link[];
  onChange: (v: Link[]) => void;
}) {
  const [draftLabel, setDraftLabel] = useState("");
  const [draftUrl, setDraftUrl] = useState("");
  const max = 10;

  const add = () => {
    const label = draftLabel.trim().slice(0, 60);
    let url = draftUrl.trim();
    if (!label || !url) return;
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    onChange([...value, { label, url }].slice(0, max));
    setDraftLabel("");
    setDraftUrl("");
  };

  const remove = (idx: number) => {
    onChange(value.filter((_, i) => i !== idx));
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      {value.map((l, idx) => (
        <div
          key={`${l.url}-${idx}`}
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            padding: "2px 2px 2px 12px",
            borderRadius: 12,
            background: "rgba(var(--scrim-rgb),0.04)",
            border: "1px solid var(--hairline)",
          }}
        >
          <span
            style={{
              flexShrink: 0,
              fontSize: 13,
              fontWeight: 600,
              minWidth: 90,
            }}
          >
            {l.label}
          </span>
          <span
            style={{
              flex: 1,
              fontSize: 12,
              color: "var(--ink-2)",
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {l.url}
          </span>
          <button
            type="button"
            onClick={() => remove(idx)}
            aria-label={`Remove ${l.label}`}
            // A 44px quiet button (it was a 22px "×", under the tap size).
            className="vibe-press"
            style={{
              width: 44,
              height: 44,
              display: "grid",
              placeItems: "center",
              padding: 0,
              borderRadius: 999,
              border: "none",
              background: "transparent",
              color: "var(--ink-2)",
              cursor: "pointer",
              flexShrink: 0,
            }}
          >
            <svg aria-hidden width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
      ))}
      {value.length < max ? (
        <div style={{ display: "flex", gap: 6 }}>
          <input
            type="text"
            placeholder="Label"
            maxLength={60}
            value={draftLabel}
            onChange={(e) => setDraftLabel(e.target.value)}
            style={{ ...inputStyle, flex: "0 0 36%" }}
          />
          <input
            type="text"
            placeholder="https://…"
            maxLength={400}
            value={draftUrl}
            onChange={(e) => setDraftUrl(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                add();
              }
            }}
            style={{ ...inputStyle, flex: 1 }}
          />
          <button
            type="button"
            onClick={add}
            disabled={!draftLabel.trim() || !draftUrl.trim()}
            className={vbButton({ variant: "secondary", size: "sm" })}
            style={{ flexShrink: 0 }}
          >
            Add
          </button>
        </div>
      ) : null}
    </div>
  );
}
