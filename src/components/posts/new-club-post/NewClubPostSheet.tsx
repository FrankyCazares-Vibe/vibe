"use client";

/**
 * New post, a club's post on its page ("one sheet", Dec 7, 2026; boards K1
 * and round 5's shell in vibe-marketing/design-boards/2026-12-06-posting).
 * The New event sheet's frame, palette and card: the title, the card as the
 * post will look on the club's page (words typed on it, a photo on it once
 * picked), the ink key and the one line under it.
 *
 * Night is decided the way NewEventSheet decides it (the app's theme), for
 * every door, so the two sheets always match. Opened from the club page's
 * "+" (PlusSheet, also from Campus's "Post as.") and Up next's "Post a
 * thank-you" (`initialText`, a starter the officer edits).
 *
 * Posting is what the old dialog did: the photo goes up only on Post (sign
 * a PUT, kind "post-image", send the bytes to storage), then the club's
 * posts route, with friendly lines when either fails. On success: onPosted,
 * a page refresh, close. No toast.
 */
import { useRouter } from "next/navigation";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import { FieldError } from "@/components/events/new-event/SheetParts";
import { NewEventFrame } from "@/components/events/new-event/NewEventFrame";
import { ImageCropperModal } from "@/components/ImageCropperModal";
import { useNightTheme } from "@/components/mobile/messages/theme";
import { palette } from "@/components/mobile/messages/v2-tokens";
import { vbButton } from "@/components/ui/vibe-button";
import { useLayerHistory } from "@/lib/chat/use-layer-history";
import { useIsMobile } from "@/lib/use-is-mobile";

import { ClubPostCard, type PostClub } from "./ClubPostCard";
import { DiscardPostAsk } from "./DiscardPostAsk";
import { canPostClubPost, clubPostDirty, clubPostSpeakerLine, photoProblem } from "./new-club-post";
import { sendClubPost } from "./send-club-post";

export type { PostClub } from "./ClubPostCard";

export function NewClubPostSheet({
  club,
  onClose,
  onPosted,
  initialText,
}: {
  club: PostClub;
  onClose: () => void;
  /** After the route says it posted, before the sheet closes (Campus reads its feed again). */
  onPosted?: () => void;
  /** Words the sheet opens with (Up next's thank-you starter). */
  initialText?: string;
}) {
  const router = useRouter();
  const night = useNightTheme();
  const phone = useIsMobile();
  const t = palette(night);
  const errId = useId();

  const [startText] = useState(() => initialText ?? "");
  const [text, setText] = useState(startText);
  const [photo, setPhoto] = useState<{ file: File; url: string } | null>(null);
  const [pending, setPending] = useState<File | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  // The preview's blob: URL goes when it's replaced, removed, or the sheet closes.
  const photoUrlRef = useRef<string | null>(null);
  useEffect(() => {
    photoUrlRef.current = photo?.url ?? null;
  }, [photo]);
  useEffect(() => () => {
    if (photoUrlRef.current) URL.revokeObjectURL(photoUrlRef.current);
  }, []);
  const replacePhoto = (next: { file: File; url: string } | null) => {
    if (photo) URL.revokeObjectURL(photo.url);
    setPhoto(next);
  };

  const ready = canPostClubPost({ text, hasPhoto: !!photo, busy });
  const dirty = clubPostDirty({ text, initialText: startText, hasPhoto: !!photo });

  // What opened the sheet (it mounts on that tap), so closing hands focus
  // back to it, as the New event sheet does. Not while the phone's drawer
  // only steps aside for the cropper.
  const [opener] = useState<HTMLElement | null>(() =>
    typeof document !== "undefined" && document.activeElement instanceof HTMLElement && document.activeElement !== document.body
      ? document.activeElement
      : null,
  );
  const steppingAside = phone && !!pending;
  const steppingAsideRef = useRef(false);
  useLayoutEffect(() => {
    steppingAsideRef.current = steppingAside;
  }, [steppingAside]);
  const returnFocus = () => {
    if (steppingAsideRef.current) return;
    if (opener && opener.isConnected) opener.focus({ preventScroll: true });
  };

  // Every way out: the X, the scrim, a drag, Escape. Back is the same, below.
  const requestClose = () => {
    if (busy) return;
    if (pending) setPending(null);
    else if (asking) setAsking(false);
    else if (dirty) setAsking(true);
    else onClose();
  };
  useLayerHistory(true, onClose, () => {
    if (busy) return false;
    if (pending || asking || dirty) {
      requestClose();
      return false;
    }
    return true;
  });

  const pickPhoto = (f: File) => {
    const problem = photoProblem(f);
    setFailure(problem);
    if (!problem) setPending(f);
  };

  const submit = async () => {
    if (!ready) return;
    setBusy(true);
    setFailure(null);
    const r = await sendClubPost({ handle: club.handle, text, photo: photo?.file ?? null });
    setBusy(false);
    if (!r.ok) {
      setFailure(r.message);
      return;
    }
    onPosted?.();
    router.refresh();
    onClose();
  };

  const body = asking ? (
    <DiscardPostAsk night={night} onKeep={() => setAsking(false)} onDiscard={onClose} />
  ) : (
    <>
      <ClubPostCard
        night={night}
        phone={phone}
        club={club}
        text={text}
        onText={(v) => {
          setText(v);
          setFailure(null);
        }}
        photoUrl={photo?.url ?? null}
        onPickPhoto={pickPhoto}
        onRemovePhoto={() => {
          replacePhoto(null);
          setFailure(null);
        }}
        busy={busy}
        describedBy={failure ? errId : undefined}
      />
      {failure ? (
        <FieldError id={errId} night={night}>
          {failure}
        </FieldError>
      ) : null}
    </>
  );

  const footer = asking ? null : (
    <>
      <button
        type="button"
        aria-disabled={(!ready && !busy) || undefined}
        aria-busy={busy || undefined}
        onClick={() => {
          if (ready) void submit();
        }}
        // Off: the line key at the app's off strength; ready: the ink key (New event's rule).
        className={vbButton({ variant: ready || busy ? "primary" : "secondary", block: true })}
      >
        {busy ? "Posting…" : "Post"}
      </button>
      <p style={{ margin: "10px 0 0", fontSize: 12.5, lineHeight: "17px", textAlign: "center", color: t.muted }}>{clubPostSpeakerLine(club.name)}</p>
    </>
  );

  // The old dialog's shapes: a post photo isn't held to the event cover's 16:9.
  const cropper = pending ? (
    <ImageCropperModal
      src={pending}
      aspectChoices={[
        { label: "Square 1:1", value: 1 },
        { label: "Portrait 4:5", value: 4 / 5 },
        { label: "Landscape 16:9", value: 16 / 9 },
      ]}
      outputMaxSize={1600}
      title="Adjust photo"
      onCancel={() => setPending(null)}
      onConfirm={(blob) => {
        const file = new File([blob], "post-cropped.jpg", { type: blob.type || "image/jpeg" });
        replacePhoto({ file, url: URL.createObjectURL(file) });
        setPending(null);
      }}
      onError={(message) => {
        setPending(null);
        setFailure(message);
      }}
    />
  ) : null;

  // Phone: the drawer steps aside while the cropper is up and comes back when
  // it closes (New event's way: a vaul drawer can't switch `modal` once mounted).
  if (phone && cropper) return cropper;

  return (
    <NewEventFrame title="New post." night={night} phone={phone} busy={busy} onRequestClose={requestClose} onReturnFocus={returnFocus} footer={footer}>
      {body}
      {cropper}
    </NewEventFrame>
  );
}
