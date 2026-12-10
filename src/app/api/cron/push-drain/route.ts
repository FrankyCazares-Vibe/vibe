import { NextResponse } from "next/server";

import { cronAuthorization, drainTokenFromHeader } from "@/lib/cron/auth";
import { drainPushOutbox } from "@/lib/push/dispatch";
import { createSupabaseServiceClient, isSupabaseServiceConfigured } from "@/lib/supabase/service";

// Never cached; reads the request's Authorization header every time.
export const dynamic = "force-dynamic";
// The drain stops claiming after its own 20 s budget (dispatch.ts); this
// leaves room for the last batch's sends to answer.
export const maxDuration = 60;

const NO_STORE = { "cache-control": "no-store" };

/**
 * /api/cron/push-drain: the catch-up drain (Dec 9, 2026; plan Wave 4A,
 * notifications gap 1).
 *
 * WHY. A push goes out when a later request kicks the drain
 * (kickPushDrain: after() on the request that wrote the row, coalesced to
 * 60 s per server instance). If that function dies before the drain runs,
 * its rows wait for the next kick, and a row older than 30 minutes is
 * finished as stale and never sent. This route drains the outbox on its
 * own, with the same dispatcher and every send-time check it makes.
 *
 * WHO CALLS IT. The database, every 5 minutes, through pg_cron + pg_net,
 * only when pushes are waiting (20261210120000_event_reminders.sql: the
 * event reminder scheduler queues the rows, then calls this). vercel.json's
 * crons are daily at most, so this route is not in it. It can also be called
 * by hand with CRON_SECRET.
 *
 * TWO WAYS IN, nothing else (401 for anything else, the drain never runs):
 *  1. `Authorization: Bearer <CRON_SECRET>`, the same check as the other
 *     cron routes (src/lib/cron/auth.ts: unset or short = this way refused).
 *  2. `Authorization: Bearer <token>` where the token is exactly 64
 *     lowercase hex characters (checked here first, so junk never reaches
 *     the database) AND public.push_drain_token_ok(p_token) answers a strict
 *     true. The token is made and kept inside Postgres (Vault,
 *     'push_drain_token') and compared there; this server never holds it.
 *     An error, null or false is a 401; the log gets a code, never the token.
 * GET (how a person or Vercel calls) and POST (how pg_net does) do the same.
 *
 * COUNTS ONLY. The answer is how many rows were claimed, sent, left to retry
 * and skipped: never a person, an endpoint, a token or any message text. The
 * reasons for each skip go to the log (dispatch.ts), not the answer.
 *
 * RESPONSES
 *   200 {ok:true, claimed, sent, retry, skipped} · 401 neither way in
 *   503 no service key · 500 {ok:false, error:"drain_failed"}
 */
export async function GET(req: Request) {
  return drain(req);
}

export async function POST(req: Request) {
  return drain(req);
}

async function drain(req: Request) {
  const header = req.headers.get("authorization");
  const auth = cronAuthorization(header, process.env.CRON_SECRET);
  if (auth !== "ok" && !(await databaseTokenOk(header))) {
    if (auth === "unconfigured") {
      console.error("[cron/push-drain] CRON_SECRET is missing or shorter than 16 characters: only the database token can run the drain");
    }
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  if (!isSupabaseServiceConfigured()) {
    console.error("[cron/push-drain] no Supabase service key: the drain did not run");
    return NextResponse.json({ ok: false, error: "unavailable" }, { status: 503, headers: NO_STORE });
  }

  try {
    const summary = await drainPushOutbox();
    const skipped = Object.values(summary.skipped).reduce((sum, n) => sum + (Number.isFinite(n) ? n : 0), 0);
    return NextResponse.json(
      { ok: true, claimed: summary.claimed, sent: summary.sent, retry: summary.retry, skipped },
      { headers: NO_STORE },
    );
  } catch (err) {
    // dispatch.ts never logs message text; an error here is a code or a name.
    console.error("[cron/push-drain] failed:", err instanceof Error ? err.name : "unknown");
    return NextResponse.json({ ok: false, error: "drain_failed" }, { status: 500, headers: NO_STORE });
  }
}

/**
 * Way in 2: the database's own token. The shape is checked first (no
 * database call for anything else); then only a strict `true` from
 * push_drain_token_ok passes. Never logs or returns the token.
 */
async function databaseTokenOk(header: string | null): Promise<boolean> {
  const token = drainTokenFromHeader(header);
  if (token === null) return false;
  if (!isSupabaseServiceConfigured()) {
    console.error("[cron/push-drain] no Supabase service key: the database token could not be checked");
    return false;
  }
  try {
    const { data, error } = await createSupabaseServiceClient().rpc("push_drain_token_ok", { p_token: token });
    if (error) {
      console.error("[cron/push-drain] token check failed:", typeof error.code === "string" ? error.code : "unknown");
      return false;
    }
    return data === true;
  } catch (err) {
    console.error("[cron/push-drain] token check failed:", err instanceof Error ? err.name : "unknown");
    return false;
  }
}
