/**
 * recordClubLog: write one Club log line (Dec 7, 2026; migration
 * 20261207120000_club_log.sql).
 *
 * BEST-EFFORT. Call it AFTER the action has succeeded. It never throws and
 * never fails the action: a line that can't be written is logged with the tag
 * "[club-log]" (kind and reason or error code only, never ids or words) and
 * the officer's action stands. Await it if the route is about to return (a
 * Vercel function can stop once the answer is sent).
 *
 * SERVICE CLIENT ONLY. club_log has no client grants; the cookie client is
 * refused.
 *
 * COUNTS. Counted kinds (people_let_in, checkin_marked) take `count`, default
 * 1. A bulk action writes ONE row with its count; a site that acts one person
 * per call (check-in marks, one request at a time) writes a row of 1 each
 * time, and the reader folds an officer's run of them into one line
 * (fold.ts `foldRuns`, used by read.ts), so the table stays append-only.
 *
 * NEVER pass a post's or message's words: there is no slot for them, and
 * `cleanEntry` drops anything outside each kind's detail.
 */

import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { cleanEntry, type ClubLogEntry } from "./entry";
import type { ClubLogKind } from "./kinds";

const INSERT_TIMEOUT_MS = 5_000;

/** True when the line was written. */
export async function recordClubLog<K extends ClubLogKind>(
  service: SupabaseClient,
  entry: ClubLogEntry<K>,
): Promise<boolean> {
  try {
    const cleaned = cleanEntry(entry);
    if (!cleaned.ok) {
      console.error("[club-log] not recorded:", String((entry as { kind?: unknown })?.kind ?? "?"), cleaned.reason);
      return false;
    }
    const { error } = await service
      .from("club_log")
      .insert(cleaned.row)
      .abortSignal(AbortSignal.timeout(INSERT_TIMEOUT_MS));
    if (error) {
      console.error("[club-log] insert failed:", cleaned.row.kind, error.code || "no code", error.message.slice(0, 120));
      return false;
    }
    return true;
  } catch (err) {
    console.error("[club-log] insert failed:", err instanceof Error ? err.message.slice(0, 120) : "unknown");
    return false;
  }
}

/** Purge lines over a year old (the daily cron). Count, or null on failure. Never throws. */
export async function purgeOldClubLog(service: SupabaseClient): Promise<number | null> {
  try {
    const cutoff = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString();
    const { count, error } = await service
      .from("club_log")
      .delete({ count: "exact" })
      .lt("created_at", cutoff)
      .abortSignal(AbortSignal.timeout(10_000));
    if (error) {
      if (error.code === "PGRST205" || error.code === "42P01") {
        console.warn("[club-log] purge skipped: no club_log table yet");
      } else {
        console.error("[club-log] purge", error.code || "no code", error.message.slice(0, 120));
      }
      return null;
    }
    return typeof count === "number" ? count : null;
  } catch (err) {
    console.error("[club-log] purge", err instanceof Error ? err.message.slice(0, 120) : "failed");
    return null;
  }
}

export type { ClubLogEntry } from "./entry";
export type { ClubLogDetail, ClubLogKind, PageField } from "./kinds";
export { CLUB_LOG_KINDS, pageFieldsFor } from "./kinds";
