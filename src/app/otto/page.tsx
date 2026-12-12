import { redirect } from "next/navigation";

import type { OttoPayload } from "@/app/api/me/otto/route";
import { enforceCampusAccess } from "@/lib/auth/campus-access";
import { isPhoneRequest } from "@/lib/device-hint";
import { ottoDeskOn } from "@/lib/otto/desk-flag";
import { headers } from "next/headers";

import { OttoOffline, OttoSwitch } from "./OttoSwitch";

export const metadata = {
  title: "otto · vibe",
  description: "your campus compass.",
};

/**
 * /otto — Otto's Room.
 *
 * Server entry: auth-gates the page (campus-access redirects on its own),
 * fetches the composed payload from /api/me/otto in the same request, then
 * hands it to the client component. Doing the fetch here means the page is
 * already populated on first paint (no skeleton flash).
 */
export default async function OttoPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await enforceCampusAccess("/otto");
  // Otto's desk (Wave 2A): on unless OTTO_DESK=off (desk-flag.ts). `?club=`
  // picks the club an officer's desk acts as; it is passed on to the read
  // below, which checks it (a handle's characters, or "me").
  const desk = ottoDeskOn();
  const clubRaw = (await searchParams).club;
  const club = desk && typeof clubRaw === "string" ? clubRaw.trim().slice(0, 64) : "";

  const h = await headers();
  const proto = h.get("x-forwarded-proto") ?? "http";
  const host = h.get("host");
  if (!host) {
    redirect("/auth/login?next=%2Fotto");
  }
  const cookie = h.get("cookie") ?? "";

  // Same-origin fetch with the user's cookies — Supabase auth flows through.
  // We don't cache because the payload is per-user and changes constantly.
  const query = club ? `?club=${encodeURIComponent(club)}` : "";
  // A read that throws (the network, or a body that isn't JSON) is the same
  // "otto's offline" as a refusal, not a 500 page (Dec 11, 2026).
  let payload: OttoPayload | null = null;
  try {
    const res = await fetch(`${proto}://${host}/api/me/otto${query}`, {
      headers: { cookie },
      cache: "no-store",
    });
    if (res.ok) payload = (await res.json()) as OttoPayload;
  } catch {
    payload = null;
  }

  if (!payload) {
    // The shell and its one line, from OttoSwitch.tsx: this file must not
    // import the desktop shell itself (see OttoOffline for why).
    return <OttoOffline />;
  }

  // No Suspense boundary here (motion 1 repair, Nov 12, 2026). OttoPageClient
  // reads useSearchParams, which needs one only on a statically prerendered
  // route; this one is dynamic (it reads headers and searchParams above), so
  // the hook simply works. A boundary here broke the move into Otto: its
  // `next/dynamic` screens suspend inside it while their code arrives, and a
  // fresh boundary shows its fallback (nothing: the whole screen, menu and
  // tab bar included, went blank for ~300 ms) instead of holding the page
  // you came from, and the page move never ran. Without it the router keeps
  // the old page up until Otto is ready, then glides over.
  //
  // `firstGuessPhone` is the server's guess at the screen this device needs
  // (src/lib/device-hint.ts), from the headers already read above. OttoSwitch
  // builds that screen here and the browser fetches only that one.
  return <OttoSwitch initial={payload} firstGuessPhone={isPhoneRequest(h)} desk={desk} />;
}
