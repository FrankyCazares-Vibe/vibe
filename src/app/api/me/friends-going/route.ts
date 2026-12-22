import { NextResponse } from "next/server";

import { limitFor } from "@/lib/limits/budgets";
import { requireNotRestricted } from "@/lib/moderation/access";
import { tooManyRequests } from "@/lib/rate-limit";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * The "Show friends when I'm going" switch in Settings (Dec 16, 2026; SPEC
 * section 2). OFF unless the person turns it on. On: people they follow each
 * other with see their name and picture on events they mark Going (the
 * database's `event_friends_going` reads public.friends_going_prefs). Off:
 * nobody does. The same for every account.
 *
 *   GET → { ok: true, on }
 *   PUT { on: boolean } → { ok: true, on }
 *
 * The table is private (service role only), so both read and write it with
 * the service client, for the signed-in person and nobody else. No row: off.
 */

const PREFS_TOO_FAST = "Too many changes at once. Try again in a few minutes.";
const NO_STORE = { "cache-control": "no-store" } as const;

async function signedIn() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  return error || !user ? null : user;
}

export async function GET() {
  const user = await signedIn();
  if (!user) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  const { data, error } = await createSupabaseServiceClient()
    .from("friends_going_prefs")
    .select("show_going")
    .eq("user_id", user.id)
    .maybeSingle();
  if (error) {
    console.error("[friends-going.GET]", error.code, error.message);
    return NextResponse.json({ ok: false, error: "Request failed" }, { status: 500, headers: NO_STORE });
  }
  // No row: off. Only a saved true is on.
  const on = (data as { show_going?: unknown } | null)?.show_going === true;
  return NextResponse.json({ ok: true, on }, { headers: NO_STORE });
}

export async function PUT(req: Request) {
  const user = await signedIn();
  if (!user) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  const rl = await limitFor("prefs", user.id);
  if (!rl.allowed) return tooManyRequests(rl, PREFS_TOO_FAST);
  const gate = await requireNotRestricted(user.id);
  if (gate) return gate;

  let body: { on?: unknown };
  try {
    body = (await req.json()) as { on?: unknown };
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }
  if (typeof body.on !== "boolean") {
    return NextResponse.json({ ok: false, error: "on must be true or false" }, { status: 400 });
  }

  const { error } = await createSupabaseServiceClient()
    .from("friends_going_prefs")
    .upsert(
      { user_id: user.id, show_going: body.on, updated_at: new Date().toISOString() },
      { onConflict: "user_id" },
    );
  if (error) {
    console.error("[friends-going.PUT]", error.code, error.message);
    return NextResponse.json({ ok: false, error: "Request failed" }, { status: 500, headers: NO_STORE });
  }
  return NextResponse.json({ ok: true, on: body.on }, { headers: NO_STORE });
}
