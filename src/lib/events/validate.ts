/**
 * What an event's text and times must be, for a new event (POST /api/events)
 * and an edit (PATCH /api/events/[id]) alike (S68 officer tools, B1). One
 * function so the two can never drift: same trimming, same order of
 * refusals, same codes and sentences as POST always sent.
 *
 * Pure: no `@/` import, no server-only module, so
 * `node --test --experimental-strip-types` can load it (validate.test.ts).
 *
 * AN EDIT CHECKS ONLY WHAT CHANGED, in two places:
 *  - the word filter runs `checkChangedText`: a title stored before the list
 *    grew doesn't block fixing the room (src/lib/moderation/text-filter.ts
 *    explains why every edit surface does this);
 *  - a kept start may be in the past (an event under way can still be
 *    fixed); a moved start may not. And an edited event must still end in the
 *    future: ending it early would drop it from every list with no notice to
 *    the people who RSVP'd, which is what Cancel is for.
 *
 * WHO CAN SEE IT (Oct 22, 2026, "Members only" events; handoffs/
 * 2026-10-22-club-tools-arc/PLAN-2.md, batch E1): `visibility` is
 * "everyone" or "members", an enum, never a text field, so it skips the
 * word filter and the length caps. Left out of a create it is "everyone"
 * (the column's default, and what every client before this sent); left out
 * of an edit it keeps the stored value. Anything else is a 400
 * `invalid_visibility`, checked last so POST's old refusals keep their order.
 * The database's events_visibility_check holds the same two words
 * (20261025100000).
 *
 * ITS ICON (Oct 23, 2026, club view wave 3, batch B4: handoffs/
 * 2026-10-23-club-view-wave-3/PLAN.md): `icon` is one of the twelve keys of
 * event-icons.ts, or null for none (the calendar). An enum like
 * `visibility`: no word filter, no length cap. Left out of a create it is
 * null; left out of an edit it keeps the stored value; a sent null takes it
 * off. Anything else (a name, a cased or unknown key, "", a number) is a
 * 400 `invalid_icon`, checked after `visibility`. The database's
 * events_icon_check holds the same twelve (20261027100000).
 *
 * ITS COVER PHOTO (Oct 23, 2026, event covers, batch B1: handoffs/
 * 2026-10-23-club-view-wave-3/COVERS-PLAN.md): `cover_key` is the storage
 * key upload-url handed back (kind "event-cover"), or null for none. Left
 * out of a create it is null; left out of an edit it keeps the stored key; a
 * sent null takes it off. A key that is not a cover uploaded for THIS club's
 * events (`isEventCoverKey`: `orgs/<org_id>/events/<uuid>.<ext>`), or any
 * other value ("", a URL, a number), is a 400 `invalid_cover`, checked
 * after `icon`, last of all. An edit that sends the stored key back unchanged
 * isn't checked again (the word filter's rule). Whether moderators took the
 * picture down is the routes' question (checkRemovedPicture reads the
 * moderation log, which this pure file can't); the database's
 * events_check_cover_key holds the folder rule too (20261028100000).
 *
 * CLUBS YOU INVITE AND BY REQUEST (Dec 11, 2026; design 1.1, 2.3): a third
 * `visibility`, "invited" (the host club's members and the members of the
 * clubs it invites), and a second setting, `admission`: "open" (Going, as
 * before) or "request" (people outside the club tap Ask to go). Both are
 * enums read like `visibility`: left out of a create they are "open" and no
 * list; left out of an edit they keep the stored value (the route passes the
 * stored invite list as `invited_org_ids`). Checked LAST of all, after the
 * cover, so every older refusal keeps its place:
 *  - `admission` not exactly "open" or "request" -> 400 invalid_admission;
 *  - "members" + "request" -> 400 invalid_admission (members never ask; the
 *    database's events_modes_shape CHECK says the same);
 *  - an event with no club may be neither "invited" (invalid_visibility) nor
 *    "request" (invalid_admission);
 *  - "invited" needs `invited_org_ids`: an array of 1 to 10 club ids
 *    (uuids, lower-cased, repeats dropped), else 400 invalid_invited. Any
 *    other visibility stores no list (whatever was sent). Whether each club
 *    may be invited (checked, not hidden, not the host, the host's campus)
 *    is the routes' question (invited-clubs.ts reads the database).
 */

import { checkChangedText } from "../moderation/text-filter";
import { eventAdmissionOf, INVITED_CLUBS_MAX, type EventAdmission } from "./admission";
import { isEventCoverKey } from "./event-cover-url";
import { eventIconOf, isEventIcon, type EventIconKey } from "./event-icons";
import { REQUEST_COPY } from "./request-copy";
import {
  EVENT_MAX_DESCRIPTION,
  EVENT_MAX_LOCATION,
  EVENT_MAX_TITLE,
  eventTimesProblem,
} from "./manage";

/** The fields POST accepts and PATCH may change, by their JSON names. */
export const EVENT_TEXT_FIELDS = ["title", "description", "location"] as const;
export type EventTextField = (typeof EVENT_TEXT_FIELDS)[number];

/** Who can see an event: `events.visibility`'s three values (events_visibility_check, 20261211180000). */
export const EVENT_VISIBILITIES = ["everyone", "members", "invited"] as const;
export type EventVisibility = (typeof EVENT_VISIBILITIES)[number];

/**
 * A stored or sent `visibility`, read safely for a payload: only an exact
 * "members" is members-only and an exact "invited" is invited clubs;
 * anything else (missing, null, junk) reads as "everyone", the column's
 * default, so a missing field never puts a "Members only" chip on a public
 * event. Reads only, for chips: a WRITE is checked by `checkEventFields`,
 * which refuses junk instead of guessing, and a "who may see or take part"
 * question asks `eventIsClosed` (admission.ts), which fails closed.
 */
export function eventVisibilityOf(value: unknown): EventVisibility {
  return value === "members" ? "members" : value === "invited" ? "invited" : "everyone";
}

/** A sent or stored club id list, lower-cased and de-duplicated; null when it isn't a list of uuids. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function invitedIdsOf(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const out: string[] = [];
  for (const v of value) {
    if (typeof v !== "string" || !UUID_RE.test(v.trim())) return null;
    const id = v.trim().toLowerCase();
    if (!out.includes(id)) out.push(id);
  }
  return out;
}

/** The stored event an edit starts from. Omit it for a new event. */
export type StoredEventFields = {
  title: string;
  description: string;
  location: string;
  starts_at: string;
  ends_at: string;
  /** Optional so a row read before the column existed still types; read by `eventVisibilityOf`. */
  visibility?: string | null;
  /** Optional for the same reason (Oct 23, 2026); read by `eventIconOf` (junk = none). */
  icon?: string | null;
  /** Optional for the same reason (Oct 23, 2026, event covers); read by `storedCoverKey`. */
  cover_key?: string | null;
  /** Optional (Dec 11, 2026, By request); read by `eventAdmissionOf` (junk = open). */
  admission?: string | null;
  /** The stored invite list (event_invited_clubs), loaded by the route; not an events column. */
  invited_org_ids?: readonly string[] | null;
};

/** A stored `cover_key` as a key or null: anything but a non-empty string reads as none. */
export function storedCoverKey(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

/** Trimmed request values; times are still the raw strings. */
export type EventFields = {
  title: string;
  description: string;
  location: string;
  startsAt: string;
  endsAt: string;
  /** Trimmed when a string was sent; "" for a non-string (refused); the stored or default value when left out. */
  visibility: string;
  /** null = none (sent null, or left out with none stored); else as `visibility` reads: trimmed, "" refused. */
  icon: string | null;
  /** The cover's storage key, read as `icon` is: null = none, else trimmed ("" and junk refused). */
  coverKey: string | null;
  /** Read as `visibility` is (Dec 11, 2026): "open" when left out of a create. */
  admission: string;
  /** The sent list as it came (checked by `checkEventFields`), the stored one when left out, else []. */
  invitedOrgIds: unknown;
};

/** What the database row gets. Times are ISO strings in UTC. */
export type ValidEventFields = {
  title: string;
  description: string;
  location: string;
  starts_at: string;
  ends_at: string;
  visibility: EventVisibility;
  icon: EventIconKey | null;
  /** Oct 23, 2026: a cover of this club's events (`isEventCoverKey`), or null. */
  cover_key: string | null;
  /** Dec 11, 2026: "open" or "request". */
  admission: EventAdmission;
  /**
   * Dec 11, 2026: the invited clubs (1..10 ids) when `visibility` is
   * "invited", else []. NOT an events column: the routes take it out before
   * writing the row and keep it in event_invited_clubs.
   */
  invited_org_ids: string[];
};

export type EventFieldsProblem =
  | { kind: "invalid"; status: 400; code: string; error: string }
  | { kind: "content_blocked"; status: 422; field: EventTextField };

function asTrimmed(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Reads the ten fields from a parsed JSON object. For an edit, a field the
 * body leaves out keeps its stored value; a field that is present but isn't a
 * string reads as "" (as POST always has), so `{"title": 5}` is "Title is
 * required", not a silent no-op. Two exceptions (Oct 23, 2026): a sent
 * `"icon": null` is "no icon" and a sent `"cover_key": null` is "no cover
 * photo", the ways to take one off.
 */
export function readEventFields(
  body: Record<string, unknown>,
  stored?: StoredEventFields,
): EventFields {
  const pick = (key: keyof StoredEventFields): string =>
    stored && body[key] === undefined ? asTrimmed(stored[key]) : asTrimmed(body[key]);
  return {
    title: pick("title"),
    description: pick("description"),
    location: pick("location"),
    startsAt: pick("starts_at"),
    endsAt: pick("ends_at"),
    visibility:
      body.visibility === undefined
        ? stored
          ? eventVisibilityOf(stored.visibility)
          : "everyone"
        : asTrimmed(body.visibility),
    icon:
      body.icon === undefined
        ? stored
          ? eventIconOf(stored.icon)
          : null
        : body.icon === null
          ? null
          : asTrimmed(body.icon),
    coverKey:
      body.cover_key === undefined
        ? stored
          ? storedCoverKey(stored.cover_key)
          : null
        : body.cover_key === null
          ? null
          : asTrimmed(body.cover_key),
    admission:
      body.admission === undefined
        ? stored
          ? eventAdmissionOf(stored.admission)
          : "open"
        : asTrimmed(body.admission),
    invitedOrgIds:
      body.invited_org_ids === undefined ? (stored ? [...(stored.invited_org_ids ?? [])] : []) : body.invited_org_ids,
  };
}

/**
 * The whole check, in POST's order: title required, the three length caps
 * (the database CHECKs' numbers, see manage.ts), the word filter (title,
 * description, location), the times, who can see it (Oct 22, 2026), its
 * icon, then its cover photo (Oct 23, 2026). `stored` present = an edit.
 * `orgId` is the event's club (POST: the body's `org_id`; PATCH: the stored
 * event's): a cover must sit in that club's events folder, so left out (or
 * null) every new cover key is refused.
 */
export function checkEventFields(
  fields: EventFields,
  nowMs: number,
  stored?: StoredEventFields,
  orgId?: string | null,
): { ok: true; value: ValidEventFields } | { ok: false; problem: EventFieldsProblem } {
  const invalid = (code: string, error: string) =>
    ({ ok: false, problem: { kind: "invalid", status: 400, code, error } }) as const;
  const { title, description, location } = fields;

  if (!title) return invalid("title_required", "Title is required");
  if (title.length > EVENT_MAX_TITLE) {
    return invalid("title_too_long", `Title exceeds ${EVENT_MAX_TITLE} characters`);
  }
  if (description.length > EVENT_MAX_DESCRIPTION) {
    return invalid("description_too_long", `Description exceeds ${EVENT_MAX_DESCRIPTION} characters`);
  }
  if (location.length > EVENT_MAX_LOCATION) {
    return invalid("location_too_long", `Location exceeds ${EVENT_MAX_LOCATION} characters`);
  }

  // `field` names the input for the composer to point at. The matched word
  // is never part of the answer (text-filter.ts).
  for (const field of EVENT_TEXT_FIELDS) {
    if (!checkChangedText(fields[field], stored ? stored[field] : undefined).ok) {
      return { ok: false, problem: { kind: "content_blocked", status: 422, field } };
    }
  }

  const start = Date.parse(fields.startsAt);
  const end = Date.parse(fields.endsAt);
  const keptStart = !!stored && Number.isFinite(start) && start === Date.parse(stored.starts_at);
  const times = eventTimesProblem(start, end, nowMs, { allowPastStart: keptStart });
  if (times) return invalid(times.code, times.error);
  if (stored && end <= nowMs) return invalid("invalid_times", "End time is in the past");

  // Last, so every refusal above keeps its place (see the header).
  const visibility = (EVENT_VISIBILITIES as readonly string[]).includes(fields.visibility)
    ? (fields.visibility as EventVisibility)
    : null;
  if (!visibility) {
    return invalid("invalid_visibility", "Choose who can see it: Everyone, Members only or Clubs you invite");
  }
  // After visibility, for the same reason (Oct 23, 2026).
  const icon = fields.icon === null ? null : isEventIcon(fields.icon) ? fields.icon : undefined;
  if (icon === undefined) {
    return invalid("invalid_icon", "Choose one of the event icons, or none");
  }
  // Then the cover, last of all (Oct 23, 2026). A key sent back as it is
  // stored is kept without a second look, like unchanged text.
  const coverKey = fields.coverKey;
  const keptCover = !!stored && coverKey !== null && coverKey === storedCoverKey(stored.cover_key);
  if (coverKey !== null && !keptCover && !isEventCoverKey(coverKey, orgId)) {
    return invalid("invalid_cover", "That cover photo can't be used. Add it again, or remove it.");
  }

  // By request and invited clubs (Dec 11, 2026), last of all (see the header).
  const admission = (["open", "request"] as const).find((a) => a === fields.admission);
  if (!admission) return invalid("invalid_admission", "Choose whether people need to ask to go.");
  const hasClub = typeof orgId === "string" && orgId !== "";
  if (visibility === "members" && admission === "request") {
    return invalid("invalid_admission", REQUEST_COPY.invalidAdmission);
  }
  if (!hasClub && visibility === "invited") {
    return invalid("invalid_visibility", "Only a club's event can be shown to clubs it invites.");
  }
  if (!hasClub && admission === "request") return invalid("invalid_admission", REQUEST_COPY.invalidAdmission);
  let invitedOrgIds: string[] = [];
  if (visibility === "invited") {
    const ids = invitedIdsOf(fields.invitedOrgIds);
    if (!ids || ids.length < 1 || ids.length > INVITED_CLUBS_MAX) {
      return invalid("invalid_invited", REQUEST_COPY.invalidInvited);
    }
    invitedOrgIds = ids;
  }

  return {
    ok: true,
    value: {
      title,
      description,
      location,
      starts_at: new Date(start).toISOString(),
      ends_at: new Date(end).toISOString(),
      visibility,
      icon,
      cover_key: coverKey,
      admission,
      invited_org_ids: invitedOrgIds,
    },
  };
}
