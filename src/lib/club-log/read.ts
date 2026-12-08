/**
 * Reading a club's log for its officers (Dec 7, 2026). Server only.
 *
 * WHO: the club's CURRENT owner and admins (org_members), checked here on the
 * service client. Ex-officers, members and followers get `officers_only`.
 *
 * WHAT IS READ LIVE, never copied into the log:
 *   * names: the viewer's COOKIE client reads users (RLS `user_visible`), so a
 *     restricted account reads like a deleted one, as everywhere else. Anyone
 *     in a block with the viewer, either way, is not named (tools/members drops
 *     them; a log can't drop lines, so it says "An officer" / "someone").
 *   * a post's words (post_posted, post_edited): only while the post exists in
 *     this club and wasn't removed by moderators; otherwise the GONE line.
 *   * a Board message's words (board_posted): only while it exists in one of
 *     this club's rooms and wasn't deleted or removed.
 *
 * PAGING: up to PAGE_LINES lines, newest first, keyset on (created_at, id) of
 * the oldest raw row behind the last line. Runs of counted rows are folded
 * (fold.ts), so a page reads up to RAW_LIMIT rows.
 *
 * No user id leaves this module: a line is `{id, at, actor_label, line, sub, kind}`.
 */

import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { blockedIdsFor } from "@/lib/chat/blocks";
import {
  decodeFollowCursor,
  encodeFollowCursor,
  followKeysetOrFilter,
  loadOrgRole,
} from "@/lib/orgs/following";

import { foldRuns, type RawLogRow } from "./fold";
import { isClubLogKind, POST_KINDS, TARGET_KINDS, type ClubLogKind } from "./kinds";
import { actorLabel, clubLogWords, type LiveSubject, type PersonRef } from "./words";

export const PAGE_LINES = 50;
const RAW_LIMIT = 200;
const OFFICER_ROLES = new Set(["owner", "admin"]);

export type ClubLogLine = {
  id: string;
  at: string;
  actor_label: string;
  line: string;
  sub: string | null;
  kind: ClubLogKind;
};

export type ReadResult =
  | { ok: true; lines: ClubLogLine[]; next_cursor: string | null }
  | { ok: false; code: "officers_only" | "invalid_cursor" | "request_failed" };

/** Is this person the club's owner or an admin right now? null = the read failed. */
export async function isClubOfficer(service: SupabaseClient, orgId: string, userId: string): Promise<boolean | null> {
  const res = await loadOrgRole(service, orgId, userId);
  if (!res.ok) return null;
  return res.role != null && OFFICER_ROLES.has(res.role);
}

type UserRow = { id: string; name: string | null; handle: string | null };
type PostRow = { id: string; content: string | null; removed_at: string | null };
type MessageRow = {
  id: string;
  content: string | null;
  kind: string | null;
  deleted_at: string | null;
  removed_at: string | null;
  channel_id: string;
};

/** Live words for the post and Board-message lines on this page. */
async function loadSubjects(
  service: SupabaseClient,
  orgId: string,
  postIds: string[],
  messageIds: string[],
): Promise<Map<string, LiveSubject> | null> {
  const out = new Map<string, LiveSubject>();
  const [postsRes, msgsRes] = await Promise.all([
    postIds.length === 0
      ? Promise.resolve({ data: [] as PostRow[], error: null })
      : service.from("posts").select("id, content, removed_at").eq("org_id", orgId).in("id", postIds),
    messageIds.length === 0
      ? Promise.resolve({ data: [] as MessageRow[], error: null })
      : service
          .from("messages")
          .select("id, content, kind, deleted_at, removed_at, channel_id")
          .is("thread_root_id", null)
          .in("id", messageIds),
  ]);
  if (postsRes.error || msgsRes.error) {
    console.error("[club-log] read subjects", (postsRes.error ?? msgsRes.error)?.code ?? "no code");
    return null;
  }
  for (const p of (postsRes.data ?? []) as PostRow[]) {
    if (!p.removed_at) out.set(p.id, { state: "here", text: p.content });
  }
  const msgs = (msgsRes.data ?? []) as MessageRow[];
  const channelIds = Array.from(new Set(msgs.map((m) => m.channel_id)));
  if (channelIds.length > 0) {
    // Only this club's rooms: a subject id must never surface another club's words.
    const { data: chans, error } = await service.from("channels").select("id").eq("org_id", orgId).in("id", channelIds);
    if (error) {
      console.error("[club-log] read rooms", error.code ?? "no code");
      return null;
    }
    const ours = new Set(((chans ?? []) as { id: string }[]).map((c) => c.id));
    for (const m of msgs) {
      if (ours.has(m.channel_id) && !m.deleted_at && !m.removed_at) {
        out.set(m.id, { state: "here", text: m.content, messageKind: m.kind });
      }
    }
  }
  return out;
}

/** One page of the log, for a viewer already known to be signed in. */
export async function readClubLog(args: {
  supabase: SupabaseClient;
  service: SupabaseClient;
  orgId: string;
  viewerId: string;
  cursor: string | null;
}): Promise<ReadResult> {
  const { supabase, service, orgId, viewerId } = args;
  const officer = await isClubOfficer(service, orgId, viewerId);
  if (officer === null) return { ok: false, code: "request_failed" };
  if (!officer) return { ok: false, code: "officers_only" };

  const decoded = decodeFollowCursor(args.cursor);
  if (!decoded.ok) return { ok: false, code: "invalid_cursor" };

  let query = service
    .from("club_log")
    .select("id, actor_id, kind, subject_id, target_user_id, count, detail, created_at")
    .eq("org_id", orgId);
  if (decoded.cursor) query = query.or(followKeysetOrFilter("created_at", decoded.cursor));
  const { data, error } = await query
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(RAW_LIMIT + 1);
  if (error) {
    console.error("[club-log] read", error.code ?? "no code", error.message.slice(0, 120));
    return { ok: false, code: "request_failed" };
  }

  const raw = ((data ?? []) as RawLogRow[]).filter((r) => isClubLogKind(r.kind));
  const moreRaw = raw.length > RAW_LIMIT;
  let lines = foldRuns(raw.slice(0, RAW_LIMIT));
  // The last run may carry on past this batch: leave it for the next page.
  if (moreRaw && lines.length > 1) lines = lines.slice(0, -1);
  const more = moreRaw || lines.length > PAGE_LINES;
  lines = lines.slice(0, PAGE_LINES);
  const tail = lines[lines.length - 1];
  const next_cursor = more && tail ? encodeFollowCursor(tail.last.created_at, tail.last.id) : null;

  const personIds = new Set<string>();
  const postIds: string[] = [];
  const messageIds: string[] = [];
  for (const l of lines) {
    if (l.actor_id) personIds.add(l.actor_id);
    if (l.target_user_id && TARGET_KINDS.has(l.kind as ClubLogKind)) personIds.add(l.target_user_id);
    if (l.subject_id && POST_KINDS.has(l.kind as ClubLogKind) && l.kind !== "post_deleted") postIds.push(l.subject_id);
    if (l.subject_id && l.kind === "board_posted") messageIds.push(l.subject_id);
  }

  const ids = Array.from(personIds);
  const [usersRes, blocked, subjects] = await Promise.all([
    ids.length === 0
      ? Promise.resolve({ data: [] as UserRow[], error: null })
      : supabase.from("users").select("id, name, handle").in("id", ids),
    blockedIdsFor(supabase, viewerId),
    loadSubjects(service, orgId, postIds, messageIds),
  ]);
  if (usersRes.error || !blocked || !subjects) {
    if (usersRes.error) console.error("[club-log] read names", usersRes.error.code ?? "no code");
    return { ok: false, code: "request_failed" };
  }
  const people = new Map<string, PersonRef>();
  for (const u of (usersRes.data ?? []) as UserRow[]) {
    if (!blocked.has(u.id)) people.set(u.id, { name: u.name, handle: u.handle });
  }

  const out: ClubLogLine[] = lines.map((l) => {
    const kind = l.kind as ClubLogKind;
    const wantsSubject = POST_KINDS.has(kind) || kind === "board_posted";
    const subject: LiveSubject | null = wantsSubject
      ? (l.subject_id && subjects.get(l.subject_id)) || { state: "gone" }
      : null;
    const words = clubLogWords({
      kind,
      count: l.count,
      detail: l.detail && typeof l.detail === "object" ? l.detail : {},
      target: l.target_user_id ? (people.get(l.target_user_id) ?? null) : null,
      subject,
    });
    return {
      id: l.id,
      at: l.created_at,
      actor_label: actorLabel(l.actor_id, l.actor_id ? (people.get(l.actor_id) ?? null) : null),
      line: words.line,
      sub: words.sub,
      kind,
    };
  });

  return { ok: true, lines: out, next_cursor };
}
