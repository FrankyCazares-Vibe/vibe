/**
 * Turns what a route hands `recordClubLog` into the row the database takes,
 * or a reason it can't (Dec 7, 2026). PURE: only type imports and ./kinds,
 * so node:test loads it.
 *
 * It keeps `detail` to the keys each kind is allowed (kinds.ts), cuts titles
 * to a safe length, and refuses a line that would say nothing (an event change
 * with neither time nor place, a page change with no field). It never copies
 * anything it wasn't given a slot for, so a caller can't put a post's words in
 * the log by passing them along.
 */

import {
  COUNTED_KINDS,
  isClubLogKind,
  PAGE_FIELDS,
  type ClubLogDetail,
  type ClubLogKind,
  type EventWhen,
  type PageField,
} from "./kinds";

/** What a site records. `orgId` and `actorId` are required. */
export type ClubLogEntry<K extends ClubLogKind = ClubLogKind> = {
  orgId: string;
  actorId: string;
  kind: K;
  /** The post, event or Board message the line is about. */
  subjectId?: string | null;
  /** The person it was done to (officer_made, title_changed, member_removed, follower_removed). */
  targetUserId?: string | null;
  /** For counted kinds: how many in this one action. Defaults to 1. */
  count?: number | null;
  detail?: ClubLogDetail[K];
};

export type ClubLogRow = {
  org_id: string;
  actor_id: string;
  kind: ClubLogKind;
  subject_id: string | null;
  target_user_id: string | null;
  count: number | null;
  detail: Record<string, unknown>;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuidLike = (v: unknown): v is string => typeof v === "string" && UUID_RE.test(v);

/** Event titles are capped well under the database's 2000-byte detail limit. */
export const TITLE_MAX = 140;
/** A member's club title (org_members_title_check allows 32). */
const MEMBER_TITLE_MAX = 32;

function cleanText(v: unknown, max: number): string | undefined {
  if (typeof v !== "string") return undefined;
  const flat = v.replace(/\s+/g, " ").trim();
  if (!flat) return undefined;
  return flat.length > max ? flat.slice(0, max) : flat;
}

function cleanIso(v: unknown): string | null {
  if (typeof v !== "string" || !v) return null;
  return Number.isNaN(Date.parse(v)) ? null : v;
}

function cleanWhen(v: unknown): EventWhen | null {
  if (!v || typeof v !== "object") return null;
  const w = v as Record<string, unknown>;
  return { starts_at: cleanIso(w.starts_at), ends_at: cleanIso(w.ends_at) };
}

function cleanPlace(v: unknown): string | null {
  return cleanText(v, TITLE_MAX) ?? null;
}

/** The allowed detail for this kind, or null when the line would say nothing. */
function cleanDetail(kind: ClubLogKind, raw: unknown): Record<string, unknown> | null {
  const d = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const title = cleanText(d.title, TITLE_MAX);
  switch (kind) {
    case "event_posted":
    case "checkin_started":
    case "checkin_marked":
    case "event_update_sent":
    case "event_update_removed":
      return title ? { title } : {};
    case "event_cancelled":
      return { ...(title ? { title } : {}), ...(d.ended === true ? { ended: true } : {}) };
    case "event_changed": {
      const out: Record<string, unknown> = title ? { title } : {};
      const t = d.time as { was?: unknown; now?: unknown } | undefined;
      const was = cleanWhen(t?.was);
      const now = cleanWhen(t?.now);
      if (was && now && (was.starts_at !== now.starts_at || was.ends_at !== now.ends_at)) {
        out.time = { was, now };
      }
      const p = d.place as { was?: unknown; now?: unknown } | undefined;
      if (p && typeof p === "object") {
        const pw = cleanPlace(p.was);
        const pn = cleanPlace(p.now);
        if (pw !== pn) out.place = { was: pw, now: pn };
      }
      return out.time || out.place ? out : null;
    }
    case "officer_made": {
      const t = cleanText(d.title, MEMBER_TITLE_MAX);
      return t ? { title: t } : {};
    }
    case "title_changed":
      return { title: cleanText(d.title, MEMBER_TITLE_MAX) ?? null };
    case "page_changed": {
      const given = Array.isArray(d.fields) ? (d.fields as unknown[]) : [];
      const fields = PAGE_FIELDS.filter((f) => given.includes(f)) as PageField[];
      return fields.length > 0 ? { fields } : null;
    }
    default:
      return {};
  }
}

export type CleanResult = { ok: true; row: ClubLogRow } | { ok: false; reason: string };

/** Validate and shape one entry. Never throws. */
export function cleanEntry(entry: unknown): CleanResult {
  if (!entry || typeof entry !== "object") return { ok: false, reason: "not_an_entry" };
  const e = entry as Record<string, unknown>;
  if (!isClubLogKind(e.kind)) return { ok: false, reason: "bad_kind" };
  const kind = e.kind;
  if (!isUuidLike(e.orgId)) return { ok: false, reason: "bad_org" };
  if (!isUuidLike(e.actorId)) return { ok: false, reason: "bad_actor" };
  const subject = e.subjectId ?? null;
  if (subject !== null && !isUuidLike(subject)) return { ok: false, reason: "bad_subject" };
  const target = e.targetUserId ?? null;
  if (target !== null && !isUuidLike(target)) return { ok: false, reason: "bad_target" };

  let count: number | null = null;
  if (COUNTED_KINDS.has(kind)) {
    const c = e.count ?? 1;
    if (typeof c !== "number" || !Number.isInteger(c) || c < 1) return { ok: false, reason: "bad_count" };
    count = c;
  }

  const detail = cleanDetail(kind, e.detail);
  if (!detail) return { ok: false, reason: "empty_detail" };

  return {
    ok: true,
    row: {
      org_id: e.orgId,
      actor_id: e.actorId,
      kind,
      subject_id: subject as string | null,
      target_user_id: target as string | null,
      count,
      detail,
    },
  };
}
