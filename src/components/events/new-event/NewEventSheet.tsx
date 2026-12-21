"use client";

/**
 * New event (round 5, "New event, one card", Dec 7, 2026; boards R5_1 to
 * R5_3 and R5_5 in vibe-marketing/design-boards/2026-12-06-posting). The
 * sheet holds one thing: the event card exactly as members will see it.
 * The title is typed on the card; each empty line is a quiet row ("Add a
 * time", "Add a place", "Add details"); the tile and the time row open the
 * day and time on the sheet. Then "Post one again" (a club that has posted
 * before), More (picture, who can see it, By request), the key and one line.
 *
 * Edit is the same sheet ("Edit event.", "Save changes"), sending only what
 * changed. Post again (Dec 16, 2026, launch call 9) is the same sheet too
 * ("Post again."): a new event filled from `copyOf`, dated the same weekday
 * and time one week on, posted like any other (its picture by event id,
 * `copy_cover_from`, since the browser never holds a cover's key). The
 * server's rules stay the truth: a refusal's sentence goes under the part of
 * the card it is about (eventFormFailure).
 *
 * Words never used here: the old form's "Create", "on behalf of", "verified
 * org", "attendees". The sheet says what's true: nobody is told when an
 * event is posted, so it promises no notice.
 */
import { useEffect, useState } from "react";

import { useCampusNow } from "@/components/campus/tonight/use-campus-now";
import { eventVisibility, type EventVisibility } from "@/components/events/members-only";
import { eventAdmissionOf, type EventAdmission } from "@/lib/events/admission";
import { useNightTheme } from "@/components/mobile/messages/theme";
import { shareClubEvent } from "@/app/orgs/[handle]/club-page/share-event";
import { eventShareWhen } from "@/app/orgs/[handle]/club-page/up-next-steps";
import { useLayerHistory } from "@/lib/chat/use-layer-history";
import {
  DEFAULT_LENGTH_MIN,
  EMPTY_WHEN,
  admissionFor,
  admissionHint,
  againRows,
  audienceHint,
  audienceNarrows,
  canPost,
  copyAgain,
  editChanges,
  eventFormFailure,
  inviteListOk,
  nextWeekSameTime,
  recentPlaces,
  sortedIds,
  whenFromEvent,
  whenToInstants,
  type DraftWhen,
  type EventFormField,
  type EventFormValues,
  type RecentEvent,
} from "@/lib/events/new-event-form";
import { vibeRequest } from "@/lib/feedback/request";
import { toast } from "@/lib/feedback/toast";
import { useIsMobile } from "@/lib/use-is-mobile";

import { InvitedClubsPicker, type InvitedClub } from "./InvitedClubsPicker";
import { NewEventBody } from "./NewEventBody";
import type { NewEventSheetProps } from "./types";
import { useEventCover } from "./use-event-cover";

export function NewEventSheet(props: NewEventSheetProps) {
  const { eligibleOrgs, onClose, editing, copyOf } = props;
  // Edit and Post again both start from a saved event.
  const source = editing ?? copyOf;
  const night = useNightTheme();
  const phone = useIsMobile();
  const nowMs = useCampusNow();

  // Edit mode starts from the event; its stored instants are kept until the
  // officer touches the day or time, so an untouched start is never re-sent.
  // Post again starts one week on (nextWeekSameTime: campus days, at least
  // 30 minutes ahead; no day when that wall time doesn't exist).
  const [initial] = useState(() => ({
    title: source?.title ?? "",
    description: source?.description ?? "",
    location: source?.location ?? "",
    when: editing
      ? whenFromEvent(editing.starts_at, editing.ends_at)
      : copyOf
        ? nextWeekSameTime(copyOf.starts_at, copyOf.ends_at, nowMs || Date.now())
        : EMPTY_WHEN,
    // An edit or a copy keeps the event's own choice; a new event starts at Everyone, open.
    visibility: eventVisibility(source),
    admission: eventAdmissionOf(source?.admission),
    // Officers' rows carry the invite list (GET /api/events, PATCH); not an
    // array means it couldn't be read (inviteListUnknown, below).
    invited: (Array.isArray(source?.invited_clubs) ? source.invited_clubs : []).map((c): InvitedClub => ({ id: c.id, name: c.name, handle: c.handle, logo_url: null })),
    startMs: editing ? Date.parse(editing.starts_at) : null,
    endMs: editing ? Date.parse(editing.ends_at) : null,
  }));
  const [title, setTitle] = useState(initial.title);
  const [description, setDescription] = useState(initial.description);
  const [location, setLocation] = useState(initial.location);
  const [when, setWhen] = useState<DraftWhen>(initial.when);
  const [whenTouched, setWhenTouched] = useState(false);
  const [visibility, setVisibility] = useState<EventVisibility>(initial.visibility);
  const [admission, setAdmission] = useState<EventAdmission>(initial.admission);
  const [invited, setInvited] = useState<InvitedClub[]>(initial.invited);
  const [orgId, setOrgId] = useState<string>(source?.org_id ?? eligibleOrgs[0]?.id ?? "");
  // A copy with no day (the March gap, or past the picker's last day) opens on the picker.
  const [pickerOpen, setPickerOpen] = useState(() => !!copyOf && initial.when.dayKey === null);
  const [placeOpen, setPlaceOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  // More starts open on an edit or a copy that has a picture, isn't for everyone, or is By request.
  const [moreOpen, setMoreOpen] = useState(
    () => !!source && (!!source.cover_url || initial.visibility !== "everyone" || initial.admission === "request"),
  );
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ message: string; field: EventFormField | null } | null>(null);
  const [recent, setRecent] = useState<RecentEvent[]>([]);

  // Post again's club is the source's, passed as the one eligible club; it is
  // the fallback when the source row came without its club card.
  const copyClub = copyOf && !copyOf.org ? (eligibleOrgs.find((o) => o.id === copyOf.org_id) ?? null) : null;
  const picked = copyClub ?? (source ? null : (eligibleOrgs.find((o) => o.id === orgId) ?? eligibleOrgs[0] ?? null));
  // Edit and Post again: the event's own club, fixed.
  const club = source?.org
    ? { id: source.org.id, name: source.org.name, handle: source.org.handle, logo_url: source.org.logo_url, verified: source.org.verified }
    : picked
      ? { id: picked.id, name: picked.name, handle: picked.handle, logo_url: picked.logo_url ?? null, verified: picked.verified }
      : null;

  const clearField = (f: EventFormField) => setFailure((cur) => (cur && cur.field === f ? null : cur));
  // A copy starts like an edit: the source's picture shows, kept until the
  // officer removes or replaces it (coverKey undefined = keep).
  const cover = useEventCover({ handle: club?.handle, storedUrl: source?.cover_url, editing: !!source, onTouched: () => clearField("cover") });
  // Post again sends the source's id for its picture, only while it is still the one shown.
  const copyCover = !!copyOf && cover.coverKey === undefined && !cover.uploading && !!cover.preview;

  // "Post one again" and the last places: the club's own recent events,
  // read quietly (nothing shows while loading or on a failure). Not on an edit.
  useEffect(() => {
    if (editing || !orgId) return;
    let live = true;
    void vibeRequest<{ events?: RecentEvent[] }>(`/api/events/recent?org_id=${encodeURIComponent(orgId)}`, {
      cache: "no-store",
      quiet: true,
      failure: "Couldn't load the club's events.",
    }).then((r) => {
      if (live) setRecent(r.ok && Array.isArray(r.data.events) ? r.data.events : []);
    });
    return () => {
      live = false;
    };
  }, [editing, orgId]);

  const instants = editing && !whenTouched ? { startMs: initial.startMs, endMs: initial.endMs } : whenToInstants(when);
  const values: EventFormValues = {
    title,
    description,
    location,
    startMs: instants?.startMs ?? null,
    endMs: instants?.endMs ?? null,
    visibility,
    admission: admissionFor(visibility, admission),
    invitedOrgIds: invited.map((c) => c.id),
  };
  const initialValues: EventFormValues = { ...initial, invitedOrgIds: initial.invited.map((c) => c.id) };
  // An invited event whose stored list couldn't be read: the picker isn't drawn
  // and the list is never sent, so a save can't replace clubs it never saw.
  const inviteListUnknown = !!editing && initial.visibility === "invited" && !Array.isArray(editing.invited_clubs);
  const changes: Record<string, string | string[] | null> = editing
    ? { ...editChanges(initialValues, values), ...(cover.change !== undefined ? { cover_key: cover.change } : {}) }
    : {};
  if (inviteListUnknown) delete changes.invited_org_ids;
  // "Clubs you invite" needs a club before the key turns on (design 4.1), but
  // only when this edit chose it or touched the list: a title change on an
  // invited event whose clubs are all gone still saves.
  const inviteTouched = sortedIds(values.invitedOrgIds).join() !== sortedIds(initialValues.invitedOrgIds).join();
  const inviteChecked = visibility === "invited" && (!editing || initial.visibility !== "invited" || inviteTouched);
  const inviteOk = !inviteChecked || inviteListOk(visibility, values.invitedOrgIds ?? []);
  // A copy is dirty once the officer changed anything it was filled with:
  // closing an untouched copy just closes (nothing of theirs is lost).
  const copyTouched =
    title !== initial.title ||
    description !== initial.description ||
    location !== initial.location ||
    whenTouched ||
    visibility !== initial.visibility ||
    admission !== initial.admission ||
    inviteTouched ||
    cover.coverKey !== undefined ||
    cover.uploading;
  const dirty = editing
    ? Object.keys(changes).length > 0 || cover.uploading
    : copyOf
      ? copyTouched
      : !!(title.trim() || description.trim() || location.trim()) ||
      when.dayKey !== null ||
      when.startMin !== null ||
      when.lengthMin !== DEFAULT_LENGTH_MIN ||
      visibility !== "everyone" ||
      admission !== "open" ||
      cover.coverKey != null ||
      cover.uploading;
  // An upload in flight holds the key: its key isn't known yet.
  const ready = !busy && !cover.uploading && !!club && canPost(title, when) && (!editing || dirty) && inviteOk;

  const changeWhen = (next: DraftWhen) => {
    setWhen(next);
    setWhenTouched(true);
    clearField("times");
  };

  // Every way out: the X, the scrim, a drag, Escape. Back is the same, below.
  const requestClose = () => {
    if (busy) return;
    if (cover.pending) cover.cancelPick();
    else if (asking) setAsking(false);
    else if (dirty) setAsking(true);
    else onClose();
  };
  useLayerHistory(true, onClose, () => {
    if (busy) return false;
    if (cover.pending || asking || dirty) {
      requestClose();
      return false;
    }
    return true;
  });

  const submit = async () => {
    if (!ready || !club) return;
    setFailure(null);
    if (!instants || instants.startMs === null || instants.endMs === null) {
      setFailure({ message: "Pick a day and a time.", field: "times" });
      setPickerOpen(true);
      return;
    }
    setBusy(true);
    const r = editing
      ? await vibeRequest<{ event?: unknown }>(`/api/events/${encodeURIComponent(editing.id)}`, {
          method: "PATCH",
          json: changes,
          quiet: true,
          failure: "Couldn't save your changes.",
        })
      : await vibeRequest<{ event?: { id?: unknown; title?: unknown; starts_at?: unknown; location?: unknown } }>("/api/events", {
          method: "POST",
          json: {
            title: title.trim(),
            description: description.trim(),
            location: location.trim(),
            starts_at: new Date(instants.startMs).toISOString(),
            ends_at: new Date(instants.endMs).toISOString(),
            org_id: orgId,
            visibility,
            admission: values.admission,
            // Only for "Clubs you invite": the route stores the pairs after the event.
            ...(visibility === "invited" ? { invited_org_ids: sortedIds(values.invitedOrgIds) } : {}),
            // Only with a photo: none is the column's default.
            ...(typeof cover.coverKey === "string" ? { cover_key: cover.coverKey } : {}),
            // Post again: the source's picture, by event id (the server checks the club and copies the key).
            ...(copyCover && copyOf ? { copy_cover_from: copyOf.id } : {}),
          },
          quiet: true,
          failure: "Couldn't post the event.",
        });
    setBusy(false);
    if (!r.ok) {
      const next = eventFormFailure(r);
      setFailure(next);
      if (next.field === "times") setPickerOpen(true);
      if (next.field === "location") setPlaceOpen(true);
      if (next.field === "description") setDetailsOpen(true);
      if (next.field === "cover" || next.field === "audience") setMoreOpen(true);
      // Signed out, Terms, a restriction: the fix is a page, so the toast carries the button the line can't.
      if (r.action) toast({ message: r.message, tone: "error", action: r.action });
      return;
    }
    if (props.editing) {
      const next = r.data.event;
      props.onSaved(next && typeof next === "object" ? (next as typeof props.editing) : null);
      return;
    }
    // One button only (the toast holds one): Share, the club's link to the event.
    const ev = (r.data as { event?: { id?: unknown } | null }).event;
    const id = typeof ev?.id === "string" ? ev.id : null;
    const handle = club.handle;
    toast({
      message: "Posted. It's in Events.",
      tone: "info",
      button: id
        ? {
            label: "Share",
            onPress: () =>
              void shareClubEvent({ handle, eventId: id, title: title.trim(), when: eventShareWhen(new Date(instants.startMs as number).toISOString()), place: location.trim() }),
          }
        : undefined,
    });
    props.onCreated();
  };

  return (
    <NewEventBody
      night={night}
      phone={phone}
      nowMs={nowMs}
      editing={!!editing}
      copying={!!copyOf}
      club={club}
      orgs={source ? [] : eligibleOrgs}
      orgId={orgId}
      onOrg={(id) => {
        if (id === orgId) return;
        // A new picture lives in the club's own folder: another club drops it, and says so.
        cover.dropForOtherClub();
        setRecent([]);
        // Invites belong to the old host's campus (and might name the new host).
        setInvited([]);
        setOrgId(id);
      }}
      title={title}
      onTitle={(v) => {
        setTitle(v);
        clearField("title");
      }}
      description={description}
      onDescription={(v) => {
        setDescription(v);
        clearField("description");
      }}
      location={location}
      onLocation={(v) => {
        setLocation(v);
        clearField("location");
      }}
      when={when}
      onWhen={changeWhen}
      onAgain={(row) => {
        const copy = copyAgain(row.source);
        setTitle(copy.title);
        setLocation(copy.location);
        // The day stays empty on purpose; the picker opens on it.
        changeWhen({ ...copy.when, dayKey: null });
        setPickerOpen(true);
      }}
      againRows={source || title.trim() ? [] : againRows(recent)}
      places={recentPlaces(recent)}
      pickerOpen={pickerOpen}
      setPickerOpen={setPickerOpen}
      placeOpen={placeOpen}
      setPlaceOpen={setPlaceOpen}
      detailsOpen={detailsOpen}
      setDetailsOpen={setDetailsOpen}
      moreOpen={moreOpen}
      setMoreOpen={setMoreOpen}
      cover={club ? cover : null}
      audience={{
        visibility,
        onVisibility: (v) => {
          setVisibility(v);
          clearField("audience");
        },
        hint: audienceHint({ visibility, clubName: club?.name, narrowing: !!editing && audienceNarrows(initialValues, values) }),
        byRequest: values.admission === "request",
        onByRequest: (on) => {
          setAdmission(on ? "request" : "open");
          clearField("audience");
        },
        byRequestHint: admissionHint({ visibility, admission: values.admission ?? "open", initial: editing ? initial.admission : null, clubName: club?.name }),
        picker: club && !inviteListUnknown ? (
          <InvitedClubsPicker
            key={club.id}
            night={night}
            hostOrgId={club.id}
            chosen={invited}
            onChange={(next) => {
              setInvited(next);
              clearField("audience");
            }}
          />
        ) : null,
      }}
      inviteMissing={inviteChecked && invited.length === 0}
      canBeMembersOnly={!editing || !!editing.org_id}
      asking={asking}
      onKeep={() => setAsking(false)}
      onDiscard={onClose}
      busy={busy}
      ready={ready}
      failure={failure}
      onSubmit={() => void submit()}
      onRequestClose={requestClose}
    />
  );
}
