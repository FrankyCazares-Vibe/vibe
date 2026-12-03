import { NextResponse } from "next/server";

import { clubLinkQuestionPath } from "@/lib/club-links/redeem";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * GET /api/club-links/waiting: where the page after a sign-in should go for
 * the club-link part only (src/lib/auth/post-login.ts asks it once each
 * sign-in, when the account has finished setting up and no page was asked
 * for). While this account's sign-up still has its club link's question
 * open, that is the question page; otherwise null, and the usual page.
 *
 * 200 { ok: true, next: "/c/welcome" | null }. 401 signed out.
 *
 * It only answers with a path: never the link, the club or who holds what.
 * Nothing is made or joined here (the person still has to tap).
 */
export async function GET() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ ok: false, error: "Sign in first." }, { status: 401 });
  }
  const next = await clubLinkQuestionPath(createSupabaseServiceClient(), user.id);
  return NextResponse.json({ ok: true, next }, { headers: { "cache-control": "no-store" } });
}
