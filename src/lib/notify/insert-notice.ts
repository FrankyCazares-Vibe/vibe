import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { createSupabaseServiceClient } from "@/lib/supabase/service";

import {
  isEventNoticeType,
  isReminderType,
  planNoticeRows,
  type NoticeDbRow,
  type NoticeEventFacts,
  type NoticeInput,
} from "./notice-kinds";

/**
 * Write notification rows, the one way every Dec 9, 2026 sender does it
 * (migration 20261209120000_notice_kinds.sql).
 *
 *   insertNotice(notice | notice[], { service?, kick? }) => Promise<InsertNoticeResult>
 *
 * Each notice (NoticeInput, notice-kinds.ts):
 * - `userId`: who reads it (required).
 * - `type`: any NoticeType but `connection`, and `event_update`, which only
 *   the database writes (event_update_send, with its cap and its audience).
 * - `actorId`: who did it. The column is NOT NULL. For a club notice it's the
 *   officer or admin and is NEVER shown (event-notice.ts CLUB_NOTICE_TYPES).
 *   Leave it out on an event kind and the event's creator stands in.
 * - `orgId`: required for org_role_given, org_verified, org_verify_asked,
 *   event_new, board_post and the club_handover kinds; an event kind takes its event's club.
 * - `eventId`: required for event_changed, event_new and both reminders. Its
 *   title and start are copied onto the row (the readers render from the
 *   copy) unless `eventTitle` / `eventStartsAt` are given. An event that is
 *   gone writes nothing.
 * - `postId`: required for repost. `commentId`, `messageId`: as before.
 *
 * Nobody is told about their own action (userId === actorId writes nothing),
 * except a reminder. A reminder already written for that student, event and
 * kind is skipped, not an error (the unique index).
 *
 * SERVICE ROLE ONLY: browser roles can't insert notifications (T2). Pass the
 * route's service client, or one is made.
 *
 * NEVER THROWS, LOGS NO TEXT. A failed write must not fail the action that
 * caused it. Before the migration runs, a new kind is refused by
 * notifications_type_check: `{ ok: false, reason: "schema_behind" }`.
 *
 * PUSH: the notifications trigger queues each row; `kick` (default true)
 * schedules a drain after the response, so call it from a route handler.
 * Whether a push goes out (switches, mutes, the one-a-day limit, previews)
 * is decided at send time in src/lib/push/dispatch.ts, never here.
 */

export type { NoticeInput } from "./notice-kinds";

export type InsertNoticeResult =
  | { ok: true; inserted: number; skipped: number }
  | { ok: false; reason: "schema_behind" | "failed"; inserted: number; skipped: number };

const CHUNK = 500;

export async function insertNotice(
  notices: NoticeInput | readonly NoticeInput[],
  opts: { service?: SupabaseClient; kick?: boolean } = {},
): Promise<InsertNoticeResult> {
  const list: readonly NoticeInput[] = Array.isArray(notices) ? notices : [notices as NoticeInput];
  let inserted = 0;
  let skipped = 0;
  try {
    if (list.length === 0) return { ok: true, inserted: 0, skipped: 0 };
    const service = opts.service ?? createSupabaseServiceClient();

    const events = await readEvents(service, list);
    if (events === null) return { ok: false, reason: "failed", inserted: 0, skipped: list.length };
    const plan = planNoticeRows(list, events);
    skipped = plan.skipped.length;
    if (plan.skipped.length > 0) {
      console.warn("[notify/insert-notice] skipped", plan.skipped.map((s) => s.reason));
    }

    const reminders = plan.rows.filter((r) => isReminderType(r.type));
    const others = plan.rows.filter((r) => !isReminderType(r.type));

    let failure: "schema_behind" | "failed" | null = null;
    for (let i = 0; i < others.length; i += CHUNK) {
      const chunk = others.slice(i, i + CHUNK);
      const { error } = await service.from("notifications").insert(chunk);
      if (error) {
        failure = reasonOf(error);
        console.error("[notify/insert-notice]", { code: codeOf(error), types: typesOf(chunk) });
        skipped += chunk.length;
      } else inserted += chunk.length;
    }
    // One at a time: a reminder already sent (23505) must not sink the rest.
    for (const row of reminders) {
      const { error } = await service.from("notifications").insert(row);
      if (!error) inserted += 1;
      else if (codeOf(error) === "23505") skipped += 1;
      else {
        failure = reasonOf(error);
        console.error("[notify/insert-notice]", { code: codeOf(error), types: [row.type] });
        skipped += 1;
      }
    }

    if (inserted > 0 && opts.kick !== false) {
      // Loaded on use: the push sender pulls in web-push, which a route's
      // node:test stubs shouldn't have to know about. Still inside the
      // request, so the drain's after() is scheduled as before.
      const { kickPushDrain } = await import("@/lib/push/dispatch");
      kickPushDrain();
    }
    return failure ? { ok: false, reason: failure, inserted, skipped } : { ok: true, inserted, skipped };
  } catch (e) {
    console.error("[notify/insert-notice] unexpected", codeOf(e));
    return { ok: false, reason: "failed", inserted, skipped: list.length - inserted };
  }
}

/** The events the event kinds name, in one read; null when it failed. */
async function readEvents(
  service: SupabaseClient,
  list: readonly NoticeInput[],
): Promise<Map<string, NoticeEventFacts> | null> {
  const ids = Array.from(
    new Set(
      list
        .filter((n) => isEventNoticeType(n.type) && typeof n.eventId === "string")
        .map((n) => n.eventId as string)
        .filter((id) => /^[0-9a-f-]{36}$/i.test(id)),
    ),
  );
  const out = new Map<string, NoticeEventFacts>();
  if (ids.length === 0) return out;
  const { data, error } = await service
    .from("events")
    .select("id, title, starts_at, org_id, creator_id")
    .in("id", ids);
  if (error) {
    console.error("[notify/insert-notice] events", codeOf(error));
    return null;
  }
  for (const e of (data ?? []) as NoticeEventFacts[]) out.set(e.id, e);
  return out;
}

function codeOf(e: unknown): string {
  const code = e && typeof e === "object" ? (e as { code?: unknown }).code : null;
  return typeof code === "string" ? code : "unknown";
}

/** 23514 on the type CHECK, or a missing column: the database is behind. */
function reasonOf(e: unknown): "schema_behind" | "failed" {
  const code = codeOf(e);
  const message = e && typeof e === "object" ? String((e as { message?: unknown }).message ?? "") : "";
  if (code === "23514" && message.includes("notifications_type_check")) return "schema_behind";
  if (code === "42703" || code === "PGRST204") return "schema_behind";
  return "failed";
}

function typesOf(rows: NoticeDbRow[]): string[] {
  return Array.from(new Set(rows.map((r) => r.type)));
}
