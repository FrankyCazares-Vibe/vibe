/**
 * Attendance per member (Dec 16, 2026; design call c): the words and the
 * reading of GET /api/orgs/[slug]/attendance. A count is the club's own
 * events this term (Aug 1 or Jan 1, term.ts) that the person checked in at.
 *
 * Officers see a line on each member's row; a member sees their own number
 * on the club page, and nothing at 0. Pure, no imports, so `node --test`
 * loads it (attendance-words.test.ts).
 */

/** One row of the route: a person and how many of the club's events they came to. */
export type AttendanceRow = { user_id: string; came: number };

/** The route's answer, read safely. */
export type Attendance = {
  sinceLabel: string | null;
  rows: AttendanceRow[];
  /** The viewer's own number, or null when the answer had none for them. */
  mine: number | null;
};

const isCount = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0;

/** A count from the database (an int, or a numeric string), else null. */
export function asCount(value: unknown): number | null {
  const n = typeof value === "string" && /^\d{1,9}$/.test(value.trim()) ? Number(value.trim()) : value;
  return isCount(n) ? n : null;
}

/**
 * Rows from the database function: kept only when the id is a string and
 * the count a whole number, one row per person (the first wins).
 */
export function cleanAttendanceRows(data: unknown): AttendanceRow[] {
  if (!Array.isArray(data)) return [];
  const seen = new Set<string>();
  const out: AttendanceRow[] = [];
  for (const raw of data) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const id = typeof r.user_id === "string" && r.user_id.length > 0 ? r.user_id : null;
    const came = asCount(r.came);
    if (!id || came === null || seen.has(id)) continue;
    seen.add(id);
    out.push({ user_id: id, came });
  }
  return out;
}

/** The route's JSON, read by a screen. Anything unexpected reads as no rows. */
export function readAttendance(json: unknown): Attendance {
  const body = json && typeof json === "object" ? (json as Record<string, unknown>) : {};
  const rows = cleanAttendanceRows(body.rows);
  const mine = asCount(body.mine);
  return {
    sinceLabel: typeof body.since_label === "string" ? body.since_label : null,
    rows,
    mine,
  };
}

/**
 * The officers' view: each member's number, keyed by id, for the club's
 * owner and officers only (a club of one officer still sees their own row).
 * Anyone else, or an answer with no rows, gets null: nothing on the list.
 */
export function officerAttendance(rows: AttendanceRow[], viewerRole: string | null | undefined): Map<string, number> | null {
  if (viewerRole !== "owner" && viewerRole !== "admin") return null;
  if (rows.length === 0) return null;
  return new Map(rows.map((r) => [r.user_id, r.came]));
}

/** The line on a member's row: "Came to 3 events this term", "Came to 1 event this term", "None yet this term". */
export function memberAttendanceLine(came: number): string {
  if (!isCount(came) || came === 0) return "None yet this term";
  return came === 1 ? "Came to 1 event this term" : `Came to ${came} events this term`;
}

/** The member's own line on the club page; null at 0 (and for anything not a count), so nothing shows. */
export function myAttendanceLine(came: number | null | undefined): string | null {
  if (!isCount(came) || came === 0) return null;
  return came === 1 ? "You've come to 1 of our events this term" : `You've come to ${came} of our events this term`;
}
