import { NextResponse } from "next/server";

import { stripeKeyLivemode } from "@/lib/billing/config";
import { billingCustomerForUser } from "@/lib/billing/customers";
import {
  getStripe,
  isStripeResourceMissing,
  logBillingError,
} from "@/lib/billing/stripe";
import { limitFor } from "@/lib/limits/budgets";
import type { OwnedClub } from "@/lib/orgs/delete-club";
import { purgeUserUploads, type PurgeResult } from "@/lib/profile/storage-purge";
import { tooManyRequests } from "@/lib/rate-limit";
import {
  createSupabaseServiceClient,
  isSupabaseServiceConfigured,
} from "@/lib/supabase/service";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { forgetAllowlistAddress, forgetWaitlistForUser } from "@/lib/waitlist/store";

type DeleteBody = { confirm_handle?: unknown };

/**
 * Permanent account deletion. Required for legal compliance with .edu
 * email hosting + lets users exercise the right-to-be-forgotten.
 *
 * Flow:
 *   1. Verify the signed-in user, then count one try against the
 *      `bigDelete` budget (src/lib/limits/budgets.ts, shared with deleting a
 *      club) before anything is read. It lets through when the limiter
 *      can't count: nobody should be kept from leaving by a hiccup.
 *   2. Require `confirm_handle` to match the user's actual handle — guards
 *      against accidental double-clicks and confused-deputy attacks (a
 *      malicious site can't trigger this without knowing the handle).
 *   2b. Clubs (Dec 9, B6 + B7), read before anything is removed: the only
 *      owner of a club that has other members gets 409
 *      `owns_club_with_members` ("Hand it to one of its officers first, in
 *      Club settings."), because orgs.owner_id is ON DELETE SET NULL and the
 *      club would be left with nobody to run it. Every refusal here is read
 *      first, so a refused delete changes nothing (Dec 14); then offers to
 *      hand THEM a club are ended, the clubs are read again right before
 *      step 3, and once more right before step 5, so a club taken over on
 *      another screen meanwhile never loses its only owner (that last
 *      refusal says what was already removed). A club with nobody else in it is
 *      deleted with the account (after step 3, before step 4), through the
 *      club's own delete (src/lib/orgs/delete-club.ts), so B7 applies: an
 *      event of it that hasn't ended with people going gets 409
 *      `upcoming_event_has_people` until it is cancelled. A club moderators
 *      hid stays as it is. And (Dec 10) an event the account made, in any
 *      club, that hasn't ended and has other people going gets 409
 *      `made_event_has_people`: events.creator_id is ON DELETE CASCADE, so
 *      it would vanish with no notice (worded "Cancel it first" only for a
 *      current officer of a club that isn't frozen). A suspended or banned owner gets the same two
 *      refusals, worded to send them to the help address, since they can't
 *      cancel an event or hand a club over (isRestricted below).
 *   3. Stop Vibe+ billing (Stripe v1): if we ever made this account a Stripe
 *      customer, delete that customer, which cancels every subscription at
 *      once with no refund. This comes before anything is removed so a
 *      deleted account can never go on being charged: if Stripe can't
 *      confirm it, we return 503 and delete nothing. A customer that is
 *      already gone counts as done, and a test-mode customer the key can't
 *      reach is skipped (it can't charge real money). See
 *      stopVibePlusBilling below.
 *   4. Purge every object the user uploaded (S53 A4): `profiles/<uid>/**`
 *      (avatar, banner, posts/, posters/, logos/), the private
 *      `resumes/<uid>/**` (originals + redacted/ derivatives), R2
 *      `clips/<uid>/*` and every R2 `messages/<channelId>/<file>` object
 *      referenced by the user's own `messages.media_url` rows (inline chat
 *      uploads live under the channel, so they are looked up by row, not
 *      by prefix — and they must be looked up BEFORE step 5 cascades the
 *      rows away). Deleting the auth user only cascades DB rows, so
 *      without this step the files would stay readable forever. If the
 *      purge throws we return 500 and DO NOT delete the account — the
 *      purge is idempotent, so the user simply retries.
 *   5. Delete the auth user via the service role. The `users` row +
 *      everything that references it (posts, connections, reactions,
 *      messages, terms_acceptances, …) cascade via the existing FK
 *      constraints. If THIS step fails the files are already gone; the
 *      500 says so and asks the user to retry (the purge then finds
 *      nothing and the deletion proceeds).
 *   6. Sign the cookie session out so the next request goes to /login.
 *
 * Response: `{ ok: true, purged: { profiles, resumes, clips, messageMedia } }`
 * with the object counts removed from each location.
 */
/**
 * Whether the account is suspended or banned right now, read only when a club
 * refusal (B6, B7) is about to be sent. It changes the words, never the
 * answer: a restricted owner can't cancel an event or hand a club over, so
 * their line points to the help address (src/lib/orgs/delete-club.ts,
 * RESTRICTED_HELP_EMAIL). A failed read gives the usual line; the refusal
 * stands either way. Loaded here, not at the top, for the same reason as the
 * clubs helper below.
 */
async function isRestricted(userId: string): Promise<boolean> {
  try {
    const { getActiveRestriction } = await import("@/lib/moderation/access");
    const found = await getActiveRestriction(userId);
    return found.ok && found.restriction !== null;
  } catch (e) {
    console.error("[me.DELETE restriction read]", e instanceof Error ? e.message : "failed");
    return false;
  }
}

export async function DELETE(req: Request) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error: authErr,
  } = await supabase.auth.getUser();
  if (authErr || !user) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  const rl = await limitFor("bigDelete", user.id);
  if (!rl.allowed) return tooManyRequests(rl, "Too many tries. Try again in a few minutes.");

  let body: DeleteBody;
  try {
    body = (await req.json()) as DeleteBody;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }

  const confirm =
    typeof body.confirm_handle === "string" ? body.confirm_handle.trim().toLowerCase() : "";
  if (!confirm) {
    return NextResponse.json(
      { ok: false, error: "Type your handle to confirm" },
      { status: 400 },
    );
  }

  const { data: row, error: lookupErr } = await supabase
    .from("users")
    .select("handle")
    .eq("id", user.id)
    .maybeSingle();
  if (lookupErr) {
    console.error("[me.DELETE lookup]", lookupErr);
    return NextResponse.json({ ok: false, error: "Request failed" }, { status: 500 });
  }
  const actualHandle = String(row?.handle ?? "").trim().toLowerCase();
  if (!actualHandle || confirm !== actualHandle) {
    return NextResponse.json(
      { ok: false, error: "Handle confirmation didn't match" },
      { status: 400 },
    );
  }

  if (!isSupabaseServiceConfigured()) {
    console.error("[me.DELETE] missing SUPABASE_SERVICE_ROLE_KEY");
    return NextResponse.json(
      { ok: false, error: "Account deletion not configured" },
      { status: 500 },
    );
  }

  // Service role required: reading every club the account owns, deleting a
  // club and deleting an auth user are all admin-scope.
  const admin = createSupabaseServiceClient();

  // B6 (Dec 9): the clubs this account owns, sorted before anything is
  // removed, so a refusal deletes nothing. Loaded here, not at the top: only
  // a confirmed delete needs it, and the limiter test loads this route with a
  // fixed set of stand-ins.
  const clubs = await import("@/lib/orgs/delete-club");
  const ownsClubs = async (keep: readonly OwnedClub[], already = "") => {
    // A hidden club can't change hands in Club settings either.
    const byHand = (await isRestricted(user.id)) || keep.some((c) => c.hidden);
    const line = clubs.ownerRefusalLine(keep.map((c) => c.name), { byHand });
    return NextResponse.json(
      { ok: false, code: "owns_club_with_members", error: already ? `${line} ${already}` : line },
      { status: 409 },
    );
  };
  // Every refusal of the clubs, in one read-only pass: the clubs the account
  // owns (B6), the alone clubs' events (B7), and the events it made.
  const checkClubs = async () => {
    const owned = await clubs.planOwnedClubs(admin, user.id);
    if (!owned.ok) {
      return NextResponse.json({ ok: false, error: CLUBS_NOT_CHECKED }, { status: 500 });
    }
    if (owned.keep.length > 0) return ownsClubs(owned.keep);
    // B7 for each club that goes with the account: an event that hasn't ended
    // with people going is cancelled first, so they hear about it.
    for (const club of owned.remove) {
      const upcoming = await clubs.upcomingEventHasPeople(admin, club.id, user.id);
      if (!upcoming.ok) {
        return NextResponse.json({ ok: false, error: CLUBS_NOT_CHECKED }, { status: 500 });
      }
      if (upcoming.blocked) {
        const restricted = await isRestricted(user.id);
        return NextResponse.json(
          {
            ok: false,
            code: "upcoming_event_has_people",
            error: clubs.accountUpcomingEventLine(club.name, { restricted }),
          },
          { status: 409 },
        );
      }
    }

    // Dec 10: an event this account MADE (in any club) that hasn't ended, with
    // other people going or maybe, refuses too. events.creator_id is ON DELETE
    // CASCADE, so the event and its RSVPs would vanish with no notice to
    // anyone; cancelling it (DELETE /api/events/[id]) is what tells them.
    const made = await madeEventWithPeople(admin, user.id);
    if (!made.ok) {
      return NextResponse.json({ ok: false, error: CLUBS_NOT_CHECKED }, { status: 500 });
    }
    if (made.blocked) {
      // Only a current owner or admin of a club that isn't frozen can cancel
      // (DELETE /api/events/[id]); anyone else is sent to the help address,
      // as a suspended or banned person is.
      const canCancel = (await officerOfLiveClub(admin, made.orgId, user.id)) && !(await isRestricted(user.id));
      return NextResponse.json(
        {
          ok: false,
          code: "made_event_has_people",
          error: madeEventLine(clubs.sayableName(made.title), clubs.RESTRICTED_HELP_EMAIL, { canCancel }),
        },
        { status: 409 },
      );
    }
    return owned;
  };
  // A refused delete changes nothing, an offer to them included, so every
  // refusal is read before the offers end (Dec 14).
  const before = await checkClubs();
  if (before instanceof NextResponse) return before;
  // Offers to make this account a club's owner end next: one accepted after
  // the read below would leave that club with nobody to run it. Then the
  // clubs are read again, right before billing: one taken over in between
  // refuses here, before anything is removed.
  const { dropOffersTo } = await import("@/lib/orgs/handover-server");
  if (!(await dropOffersTo(admin, user.id))) {
    return NextResponse.json({ ok: false, error: CLUBS_NOT_CHECKED }, { status: 500 });
  }
  const owned = await checkClubs();
  if (owned instanceof NextResponse) return owned;

  const billingStop = await stopVibePlusBilling(user.id);
  if (billingStop instanceof NextResponse) return billingStop;
  const vibePlusClosed = billingStop;

  // The clubs with nobody else in them go first, through the club's own
  // delete (src/lib/orgs/delete-club.ts: B7 again, the cascade, the club's
  // files). A failure keeps the account; the clubs already deleted stay
  // deleted and a retry finds fewer. A club moderators hid (`owned.frozen`)
  // is under review and stays as it is.
  for (const club of owned.remove) {
    const done = await clubs.deleteClubAndFiles(admin, club.id, user.id);
    // Not theirs any more, or already gone: nothing of it is left to delete.
    if (done.ok || done.reason === "not_owner") continue;
    if (done.reason === "upcoming_event") {
      const restricted = await isRestricted(user.id);
      return NextResponse.json(
        {
          ok: false,
          code: "upcoming_event_has_people",
          error: clubs.accountUpcomingEventLine(club.name, { restricted }),
        },
        { status: 409 },
      );
    }
    return NextResponse.json(
      {
        ok: false,
        error: vibePlusClosed
          ? "Your Vibe+ subscription is canceled, but we couldn't delete your club, so your account is still here. Please try again."
          : "Couldn't delete your club, so your account is still here. Please try again.",
      },
      { status: 500 },
    );
  }

  // Files first, account second: once the auth user is gone we have no
  // handle on the uploads any more, so a purge failure must abort here.
  let purged: PurgeResult;
  try {
    purged = await purgeUserUploads(user.id);
  } catch (e) {
    console.error("[me.DELETE purgeUserUploads]", e);
    return NextResponse.json(
      {
        ok: false,
        // Once a Vibe+ subscription is closed or a club deleted, "nothing was
        // deleted" would be false: say what did happen.
        error: vibePlusClosed
          ? "Your Vibe+ subscription is canceled, but we couldn't remove your uploaded files, so your account is still here. Please try again."
          : owned.remove.length > 0
            ? "Couldn't remove your uploaded files, so your account is still here. Please try again."
            : "Couldn't remove your uploaded files. Nothing was deleted — please try again.",
      },
      { status: 500 },
    );
  }

  // The public.users row + all FK-cascaded content (posts, connections,
  // reactions, reposts, channel memberships, etc.) drop with the auth user.

  // The account's waitlist entry (school address, name, answers) goes too:
  // the row its access code redeemed, and any entry under its sign-in or
  // school address. The database trigger waitlist_forget_user deletes the
  // redeemed row anyway; this also forgets the send-log addresses, whose key
  // only the server holds. And its sign-in address comes off the no-code
  // sign-up list. Best effort: neither blocks the deletion.
  let schoolEmail: string | null = null;
  try {
    const { data: own } = await admin.from("users").select("school_email").eq("id", user.id).maybeSingle();
    schoolEmail = typeof own?.school_email === "string" ? own.school_email : null;
  } catch (e) {
    console.error("[me.DELETE school address]", e instanceof Error ? e.message : "failed");
  }
  try {
    await forgetWaitlistForUser(admin, user.id, [user.email, schoolEmail]);
  } catch (e) {
    console.error("[me.DELETE waitlist]", e instanceof Error ? e.message : "failed");
  }
  try {
    await forgetAllowlistAddress(admin, user.email);
  } catch (e) {
    console.error("[me.DELETE allowlist]", e instanceof Error ? e.message : "failed");
  }
  // The clubs once more, right before the account goes: billing and the files
  // took seconds. A club with other people in it keeps the account; one with
  // nobody else (or a read that failed) is the retry's to delete.
  const again = await clubs.planOwnedClubs(admin, user.id);
  if (again.ok && again.keep.length > 0) {
    // Too late to say "nothing was deleted": say what already went.
    return ownsClubs(again.keep, alreadyRemovedLine(vibePlusClosed, owned.remove.length > 0));
  }
  if (!again.ok || again.remove.length > 0) {
    return NextResponse.json({ ok: false, error: ACCOUNT_NOT_DELETED, purged }, { status: 500 });
  }
  const { error: deleteErr } = await admin.auth.admin.deleteUser(user.id);
  if (deleteErr) {
    console.error("[me.DELETE auth.admin.deleteUser]", { purged, error: deleteErr });
    return NextResponse.json({ ok: false, error: ACCOUNT_NOT_DELETED, purged }, { status: 500 });
  }

  await supabase.auth.signOut();

  return NextResponse.json({ ok: true, purged });
}

const ACCOUNT_NOT_DELETED =
  "Your uploaded files were removed, but the account itself couldn't be deleted. Please try again — the retry will finish the deletion.";

/** What a late refusal (a club taken over while the files went) already removed. */
function alreadyRemovedLine(vibePlusClosed: boolean, clubsDeleted: boolean): string {
  return [
    vibePlusClosed ? "Your Vibe+ subscription is canceled." : "",
    clubsDeleted ? "Your clubs with nobody else in them were deleted." : "",
    "Your uploaded files were already removed.",
  ]
    .filter(Boolean)
    .join(" ");
}

const CLUBS_NOT_CHECKED = "Couldn't check your clubs, so nothing was deleted. Please try again.";

/** Event ids per `in (...)` filter, as delete-club.ts reads them. */
const EVENT_IDS_PER_READ = 100;

/**
 * Does `userId` own (events.creator_id) an event that hasn't ended with
 * someone else going or maybe? The RSVP statuses and the "not ended" rule
 * are the cancel notice's own (src/lib/events/cancel-notice.ts), as the
 * club delete's B7 uses them. The first such event's title comes back for
 * the line. A read error is `{ ok: false }`: nothing may be deleted then.
 * Reads ids and a title only, never who is going.
 */
async function madeEventWithPeople(
  admin: ReturnType<typeof createSupabaseServiceClient>,
  userId: string,
  nowMs: number = Date.now(),
): Promise<
  { ok: false } | { ok: true; blocked: false } | { ok: true; blocked: true; title: unknown; orgId: string | null }
> {
  const notice = await import("@/lib/events/cancel-notice");
  const { data: events, error } = await admin
    .from("events")
    .select("id, org_id, title, ends_at")
    .eq("creator_id", userId)
    .gt("ends_at", new Date(nowMs).toISOString())
    // A hidden event (call 14) can't be cancelled any more, so it never
    // holds up deleting the account (critique 7).
    .is("deleted_at", null);
  if (error) {
    console.error("[me.DELETE made events read]", { code: error.code });
    return { ok: false };
  }
  const live = ((events ?? []) as { id?: unknown; org_id?: unknown; title?: unknown; ends_at?: unknown }[]).filter(
    (e) => typeof e.id === "string" && typeof e.ends_at === "string" && notice.cancelSendsNotices(e.ends_at, nowMs),
  );
  for (let i = 0; i < live.length; i += EVENT_IDS_PER_READ) {
    const slice = live.slice(i, i + EVENT_IDS_PER_READ);
    const { data: rows, error: rsvpErr } = await admin
      .from("rsvps")
      .select("event_id, user_id, status")
      .in("event_id", slice.map((e) => e.id as string))
      .in("status", [...notice.NOTIFIED_RSVP_STATUSES])
      .neq("user_id", userId)
      .limit(1);
    if (rsvpErr) {
      console.error("[me.DELETE made events rsvps read]", { code: rsvpErr.code });
      return { ok: false };
    }
    const found = (rows ?? []) as { event_id?: unknown; user_id?: unknown; status?: unknown }[];
    if (notice.cancelRecipientIds(found, userId).length > 0) {
      const hit = slice.find((e) => e.id === found[0]?.event_id);
      const orgId = typeof hit?.org_id === "string" ? hit.org_id : null;
      return { ok: true, blocked: true, title: hit?.title ?? null, orgId };
    }
  }
  return { ok: true, blocked: false };
}

/**
 * Can `userId` cancel an event of `orgId` right now? The cancel route's own
 * rule (src/app/api/events/[id]/route.ts): an owner or admin of the club, and
 * the club not hidden by moderators. An event with no club, or a failed read,
 * answers no, so the refusal points to the help address, which always works.
 * Reads one role and one flag, never anyone else's rows.
 */
async function officerOfLiveClub(
  admin: ReturnType<typeof createSupabaseServiceClient>,
  orgId: string | null,
  userId: string,
): Promise<boolean> {
  if (!orgId) return false;
  const [roleRes, orgRes] = await Promise.all([
    admin.from("org_members").select("role").eq("org_id", orgId).eq("user_id", userId).maybeSingle(),
    admin.from("orgs").select("hidden_at").eq("id", orgId).maybeSingle(),
  ]);
  if (roleRes.error || orgRes.error) {
    console.error("[me.DELETE made event club read]", { code: (roleRes.error ?? orgRes.error)?.code });
    return false;
  }
  const role = (roleRes.data as { role?: unknown } | null)?.role;
  const org = orgRes.data as { hidden_at?: unknown } | null;
  return (role === "owner" || role === "admin") && !!org && !org.hidden_at;
}

/**
 * The 409 for an event the account made that people are going to. Names the
 * event when its title can sit in a sentence the delete screens show as
 * written (delete-club.ts `sayableName`, 160 characters at most). Someone who
 * can't cancel it (not an officer of the club any more, a frozen club, or a
 * suspended or banned account) is sent to the help address instead, as the
 * club refusals do.
 */
function madeEventLine(title: string | null, helpEmail: string, opts: { canCancel: boolean }): string {
  const tail = opts.canCancel
    ? "Cancel it first, so they hear about it."
    : `To cancel it and delete your account, email ${helpEmail}.`;
  const plain = `You made an upcoming event people are going to. ${tail}`;
  if (!title) return plain;
  const named = `You made ${title}, an upcoming event people are going to. ${tail}`;
  return named.length <= 160 ? named : plain;
}

const BILLING_NOT_CLOSED =
  "We couldn't close your Vibe+ subscription, so your account wasn't deleted. Try again in a few minutes.";

/**
 * Step 3: make sure a deleted account can't go on being charged. Returns the
 * 503 to send, or whether a Stripe customer is now closed (true) or there was
 * nothing to close (false) when deletion may go ahead.
 *
 * `customers.del` cancels every subscription the customer has, immediately
 * and with no refund, and Stripe keeps its own records of past payments.
 *
 * Fails CLOSED, with two known exceptions:
 *   - Production runs this before the billing tables exist: the helper
 *     reports a missing billing_customers table as "no customer", and an
 *     account that never checked out has nothing to stop.
 *   - A TEST-mode customer the key can't reach (no key, or the live key once
 *     it is in): test customers only ever pay with test cards, so no real
 *     money can move. Stripe keeps it in the sandbox and our row goes with
 *     the account. Refusing here would block the deletion for good.
 * Every other doubt keeps the account:
 *   - the lookup failed → we don't know whether they pay;
 *   - a LIVE customer with no key or a non-live key → the delete would come
 *     back "no such customer" and a live subscription would keep charging a
 *     deleted account;
 *   - any Stripe failure other than "already gone" in the matching mode.
 * The SettingsClient delete screen shows `error`, so the student reads the
 * sentence and can retry.
 */
async function stopVibePlusBilling(userId: string): Promise<NextResponse | boolean> {
  const notClosed = () =>
    NextResponse.json({ ok: false, error: BILLING_NOT_CLOSED }, { status: 503 });

  let customer: Awaited<ReturnType<typeof billingCustomerForUser>>;
  try {
    customer = await billingCustomerForUser(userId);
  } catch (e) {
    logBillingError("me.DELETE: customer lookup", {}, e);
    return notClosed();
  }
  if (!customer) return false;

  const stripe = getStripe();
  const keyLivemode = stripeKeyLivemode();
  if (!stripe || customer.livemode !== keyLivemode) {
    if (!customer.livemode) return false;
    console.error("[me.DELETE billing] no live Stripe key for this live customer", {
      customerLivemode: customer.livemode,
      keyLivemode,
    });
    return notClosed();
  }

  try {
    await stripe.customers.del(customer.customerId);
  } catch (e) {
    // Deleted earlier (a retry after a later step failed, or by hand in the
    // Dashboard): its subscriptions went with it.
    if (isStripeResourceMissing(e)) return true;
    logBillingError("me.DELETE: customers.del", {}, e);
    return notClosed();
  }
  return true;
}
