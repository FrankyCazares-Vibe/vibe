import { NextResponse } from "next/server";

import { cronAuthorization } from "@/lib/cron/auth";
import { drainPushOutbox } from "@/lib/push/dispatch";
import { isSupabaseServiceConfigured } from "@/lib/supabase/service";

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
 * WHO CALLS IT. Nothing yet on a schedule: vercel.json's crons are daily at
 * most, and a daily catch-up would only find stale rows. The reminder
 * scheduler (Wave 5, pg_cron + pg_net) calls it when rows are queued. It
 * can also be called by hand with the secret.
 *
 * ONLY WITH THE SECRET. `Authorization: Bearer <CRON_SECRET>`, the same check
 * as the other cron routes (src/lib/cron/auth.ts: unset or short = every call
 * refused). GET (how Vercel Cron calls) and POST (how pg_net will) do the
 * same thing.
 *
 * COUNTS ONLY. The answer is how many rows were claimed, sent, left to retry
 * and skipped: never a person, an endpoint, a token or any message text. The
 * reasons for each skip go to the log (dispatch.ts), not the answer.
 *
 * RESPONSES
 *   200 {ok:true, claimed, sent, retry, skipped} · 401 no secret or wrong one
 *   503 no service key · 500 {ok:false, error:"drain_failed"}
 */
export async function GET(req: Request) {
  return drain(req);
}

export async function POST(req: Request) {
  return drain(req);
}

async function drain(req: Request) {
  const auth = cronAuthorization(req.headers.get("authorization"), process.env.CRON_SECRET);
  if (auth !== "ok") {
    if (auth === "unconfigured") {
      console.error("[cron/push-drain] CRON_SECRET is missing or shorter than 16 characters: the drain did not run");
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
