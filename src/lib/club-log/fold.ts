/**
 * One line with a count (Dec 7, 2026). Sites that act one person per call
 * (check-in marks, letting one request in) write a row of 1 each time, and
 * the table never changes a row. So the READER folds an officer's run of the
 * same counted action into one line: consecutive rows (newest first) with the
 * same kind, the same actor and the same subject, each within FOLD_GAP_MS of
 * the one before it. The line takes the newest row's id and time and the sum
 * of the counts. PURE.
 */

import { COUNTED_KINDS, isClubLogKind } from "./kinds";

export const FOLD_GAP_MS = 30 * 60 * 1000;

export type RawLogRow = {
  id: string;
  actor_id: string | null;
  kind: string;
  subject_id: string | null;
  target_user_id: string | null;
  count: number | null;
  detail: Record<string, unknown>;
  created_at: string;
};

export type FoldedLine = RawLogRow & {
  /** The oldest raw row folded into this line: the paging cursor if it is last. */
  last: { id: string; created_at: string };
};

function foldsInto(run: FoldedLine, prevAt: string, row: RawLogRow): boolean {
  if (!isClubLogKind(row.kind) || !COUNTED_KINDS.has(row.kind)) return false;
  if (row.kind !== run.kind || row.actor_id !== run.actor_id || row.subject_id !== run.subject_id) return false;
  const gap = Date.parse(prevAt) - Date.parse(row.created_at);
  return Number.isFinite(gap) && gap >= 0 && gap <= FOLD_GAP_MS;
}

/** Fold `rows` (ordered created_at desc, id desc). */
export function foldRuns(rows: readonly RawLogRow[]): FoldedLine[] {
  const out: FoldedLine[] = [];
  for (const row of rows) {
    const run = out[out.length - 1];
    if (run && foldsInto(run, run.last.created_at, row)) {
      run.count = (run.count ?? 1) + (row.count ?? 1);
      run.last = { id: row.id, created_at: row.created_at };
      continue;
    }
    out.push({ ...row, last: { id: row.id, created_at: row.created_at } });
  }
  return out;
}
