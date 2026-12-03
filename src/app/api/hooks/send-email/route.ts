import { NextResponse } from "next/server";

import { answerSendEmailHook } from "@/lib/auth/send-email-hook";

// The signature check needs the exact bytes and node:crypto. Never cached.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Supabase stops waiting after 5 seconds, and Resend's part has its own limit.
export const maxDuration = 10;

/**
 * POST /api/hooks/send-email: Supabase's Send Email Hook, OFF unless it's
 * turned on in the Supabase dashboard (Authentication > Hooks). Only the Auth
 * server can use it: every request needs its signature, and without
 * SEND_EMAIL_HOOK_SECRET nothing happens at all.
 *
 * src/lib/auth/send-email-hook.ts has the rules, the reasons and every log
 * line. This file adds nothing, so nothing about a request can slip out here.
 *
 *   200 {}  every email was accepted, or this type has none
 *   400 · 401 · 413  not an event this code can use
 *   500  Resend didn't accept every email · 503  not set up
 *
 * None of them has a retry-after header: with one, Supabase would try a 503
 * again at once. No session is involved: src/proxy.ts finds no cookie and
 * passes the request on unchanged.
 */
export async function POST(req: Request) {
  const { status, body } = await answerSendEmailHook(req, process.env);
  return NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
}
