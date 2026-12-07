import { randomUUID } from "node:crypto";

import { NextResponse } from "next/server";

import {
  ORG_ASSET_KEY_PREFIX,
  isR2Configured,
  signOrgAssetPutUrl,
} from "@/lib/r2";
import { EVENT_COVER_SUBDIR } from "@/lib/events/event-cover-url";
import { requireCanPublish } from "@/lib/moderation/access";
import { officerGate } from "@/lib/orgs/hidden-gate";
import { SETTINGS_ROLES, isOrgRole } from "@/lib/orgs/join-state";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

type Params = { params: Promise<{ slug: string }> };
type Body = {
  kind?: unknown;
  contentType?: unknown;
  sizeBytes?: unknown;
};

const IMAGE_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};
const VIDEO_TYPES: Record<string, string> = {
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
};
// An event's cover photo (Oct 23, 2026): pictures only, and no gif (a still
// cover; the cropper sends a JPEG). The extensions are EVENT_COVER_EXTENSIONS
// (src/lib/events/event-cover-url.ts), the only ones a cover key may end in.
const COVER_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

const LIMITS = {
  banner: 10 * 1024 * 1024, // 10MB
  logo: 5 * 1024 * 1024, // 5MB
  "post-image": 15 * 1024 * 1024, // 15MB
  "post-video": 200 * 1024 * 1024, // 200MB
  "event-cover": 10 * 1024 * 1024, // 10MB, a banner's (Oct 23, 2026)
} as const;
type Kind = keyof typeof LIMITS;

const VALID_KINDS = new Set<Kind>(["banner", "logo", "post-image", "post-video", "event-cover"]);

/**
 * POST /api/orgs/[slug]/upload-url
 * Body: { kind: 'banner' | 'logo' | 'post-image' | 'post-video' | 'event-cover',
 *         contentType: string, sizeBytes: number }
 *
 * Returns: { uploadUrl, objectKey, contentType }
 *
 * `sizeBytes` is bound into the signature (Content-Length is a signed
 * header), so clients must PUT exactly the bytes they declared or R2 403s.
 * `contentType` is the normalized type the link was signed for; the client
 * sends that exact string as the PUT's Content-Type.
 *
 * Gate: requireCanPublish (rate limits, wave 1), the gate of both saves that
 * use these keys: the settings PATCH (banner, logo) and the club post route.
 * Terms alone let a suspended or unverified officer mint paid-for uploads
 * neither save would take.
 *
 * Permissions: owner / admin only. We check role directly here and via the
 * service client (RLS isn't sufficient since signed URLs aren't a row).
 * A non-member asking about a HIDDEN club gets 404, never 403 (S67 sec wave
 * 2, hidden-club Low).
 *
 * EVENT COVERS (Oct 23, 2026; club view wave 3, event covers, batch B1:
 * handoffs/2026-10-23-club-view-wave-3/COVERS-PLAN.md): kind "event-cover"
 * signs a jpg, png or webp of up to 10MB at `orgs/<org_id>/events/<uuid>.<ext>`,
 * the only key POST and PATCH /api/events take as `cover_key`. Only where
 * those routes would take it: a VERIFIED club (403 "Only a checked club can
 * post events.") that moderators haven't hidden (its officers: 403; a
 * stranger already got the 404 above). Same gate, roles and limiter as the
 * other kinds.
 */
export async function POST(req: Request, { params }: Params) {
  if (!isR2Configured()) {
    return NextResponse.json(
      { ok: false, error: "Storage not configured" },
      { status: 503 },
    );
  }

  const { slug } = await params;
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  // failLocal: when the limiter's database call fails, this server counts on
  // its own instead of letting every upload through (rate limits, wave 1).
  const rl = await rateLimit(`upload:org-upload-url:${user.id}`, {
    limit: 20,
    windowSec: 600,
    failLocal: true,
  });
  if (!rl.allowed) return tooManyRequests(rl);

  const gate = await requireCanPublish(user.id);
  if (gate) return gate;

  const service = createSupabaseServiceClient();
  const { data: org } = await service
    .from("orgs")
    .select("id, hidden_at, verified")
    .eq("handle", slug)
    .maybeSingle();
  if (!org) {
    return NextResponse.json({ ok: false, error: "Not found" }, { status: 404 });
  }

  const { data: viewer } = await service
    .from("org_members")
    .select("role")
    .eq("org_id", org.id)
    .eq("user_id", user.id)
    .maybeSingle();
  const rawRole: unknown = viewer?.role;
  const officer = officerGate({
    hidden: !!org.hidden_at,
    role: isOrgRole(rawRole) ? rawRole : null,
    allowed: SETTINGS_ROLES,
  });
  if (officer === "not_found") {
    return NextResponse.json({ ok: false, error: "Not found" }, { status: 404 });
  }
  if (officer === "forbidden") {
    return NextResponse.json({ ok: false, error: "Admin only" }, { status: 403 });
  }

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }

  const kind = typeof body.kind === "string" ? (body.kind as Kind) : null;
  if (!kind || !VALID_KINDS.has(kind)) {
    return NextResponse.json(
      {
        ok: false,
        error: "kind must be banner, logo, post-image, post-video, or event-cover",
      },
      { status: 400 },
    );
  }

  const contentType =
    typeof body.contentType === "string"
      ? body.contentType.split(";")[0].trim().toLowerCase()
      : "";
  // A cover goes where an event can (see the header): a verified club that
  // isn't hidden. Before the type, so an officer of such a club hears why.
  if (kind === "event-cover") {
    if (!org.verified) {
      return NextResponse.json(
        { ok: false, error: "Only a checked club can post events." },
        { status: 403 },
      );
    }
    if (org.hidden_at) {
      return NextResponse.json(
        { ok: false, error: "You can't change this club's events right now." },
        { status: 403 },
      );
    }
  }

  const acceptingVideo = kind === "post-video";
  const acceptingCover = kind === "event-cover";
  const ext = acceptingVideo
    ? VIDEO_TYPES[contentType]
    : acceptingCover
      ? COVER_TYPES[contentType]
      : IMAGE_TYPES[contentType];
  if (!ext) {
    return NextResponse.json(
      {
        ok: false,
        error: acceptingVideo
          ? "Unsupported video type (mp4, mov, webm only)"
          : acceptingCover
            ? "Unsupported image type (jpg, png, webp only)"
            : "Unsupported image type (jpg, png, webp, gif only)",
      },
      { status: 400 },
    );
  }

  const sizeBytes = typeof body.sizeBytes === "number" ? body.sizeBytes : -1;
  const limit = LIMITS[kind];
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0) {
    return NextResponse.json({ ok: false, error: "Invalid file size" }, { status: 400 });
  }
  if (sizeBytes > limit) {
    return NextResponse.json(
      {
        ok: false,
        error: `File too large (max ${Math.round(limit / 1024 / 1024)}MB)`,
      },
      { status: 400 },
    );
  }

  // Folder convention: orgs/<org_id>/<bucket>/<uuid>.<ext>
  // banner / logo replace the previous file logically (stale assets remain
  // in storage and can be GC'd later — out of scope for v1). An event cover
  // that is replaced or removed, or whose event goes, is deleted by
  // /api/events/[id] (Oct 23, 2026); one uploaded and never saved stays.
  const subdir =
    kind === "banner"
      ? "banner"
      : kind === "logo"
        ? "logo"
        : kind === "event-cover"
          ? EVENT_COVER_SUBDIR
          : "posts";
  const objectKey = `${ORG_ASSET_KEY_PREFIX}${org.id}/${subdir}/${randomUUID()}.${ext}`;

  try {
    const uploadUrl = await signOrgAssetPutUrl(objectKey, {
      contentType,
      contentLength: sizeBytes,
    });
    return NextResponse.json({ ok: true, uploadUrl, objectKey, contentType });
  } catch (err) {
    console.error("[orgs/[slug]/upload-url POST]", err);
    const message = err instanceof Error ? err.message : "Could not sign upload URL";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
