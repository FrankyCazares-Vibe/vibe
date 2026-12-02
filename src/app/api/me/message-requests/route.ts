import { NextResponse } from "next/server";

import { limitFor } from "@/lib/limits/budgets";
import { requireNotRestricted } from "@/lib/moderation/access";
import { tooManyRequests } from "@/lib/rate-limit";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * The New message requests switch in Settings (Dec 2, 2026; migration
 * 20261202110000). On unless the person turns it off. Off: people they're not
 * connected with can't start a chat with them; people they're connected with
 * still can, and chats and requests they already have stay. The database
 * holds the rule (dm_start and the chat start trigger read
 * public.message_request_prefs). The same for every account, with or
 * without the school email check.
 *
 *   GET → { ok: true, on }
 *   PUT { on: boolean } → { ok: true, on }
 *
 * The table is private (service role only), so both read and write it with
 * the service client, for the signed-in person and nobody else.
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
    .from("message_request_prefs")
    .select("requests_on")
    .eq("user_id", user.id)
    .maybeSingle();
  if (error) {
    console.error("[message-requests.GET]", error.code, error.message);
    return NextResponse.json({ ok: false, error: "Request failed" }, { status: 500, headers: NO_STORE });
  }
  // No row: on.
  const on = (data as { requests_on?: unknown } | null)?.requests_on !== false;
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
    .from("message_request_prefs")
    .upsert(
      { user_id: user.id, requests_on: body.on, updated_at: new Date().toISOString() },
      { onConflict: "user_id" },
    );
  if (error) {
    console.error("[message-requests.PUT]", error.code, error.message);
    return NextResponse.json({ ok: false, error: "Request failed" }, { status: 500, headers: NO_STORE });
  }
  return NextResponse.json({ ok: true, on: body.on }, { headers: NO_STORE });
}
