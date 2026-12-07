"use client";

/**
 * The New event sheet's cover photo (moved from campus-home.tsx's old form,
 * Oct 23, 2026 rules unchanged): pick → crop 16:9 → sign a PUT for the
 * club's events folder → send the bytes straight to storage → keep the key
 * for the save. The sheet's key waits while an upload runs.
 *
 * `coverKey` is what a save sends: `undefined` keeps an edited event's
 * stored photo (never re-sent), null is none, a string is a new upload's
 * key. Every blob: URL made here is revoked when it's replaced, dropped, or
 * the sheet closes. `seq` is bumped by every upload and by Remove, so a slow
 * upload that lands after a newer choice is dropped.
 */
import { useEffect, useRef, useState } from "react";

import { vibeRequest } from "@/lib/feedback/request";
import { toast } from "@/lib/feedback/toast";

/** Only the event's own picture route (GET /api/events sends it), never another host. */
function storedCoverUrl(value: unknown): string | null {
  return typeof value === "string" && value.startsWith("/api/events/") ? value : null;
}

export type EventCover = {
  coverKey: string | null | undefined;
  /** What to show: the stored picture route, a new upload's blob: URL, or the one uploading now. */
  preview: string | null;
  uploading: boolean;
  error: string | null;
  /** The photo waiting in the cropper; null when it's closed. */
  pending: File | null;
  pick: (file: File) => void;
  cancelPick: () => void;
  failPick: (message: string) => void;
  upload: (blob: Blob) => Promise<void>;
  remove: () => void;
  /** The club changed under a new upload: drop it and say why. */
  dropForOtherClub: () => void;
  /** What an edit sends for the cover, or undefined when it didn't change. */
  change: string | null | undefined;
};

export function useEventCover(args: { handle: string | null | undefined; storedUrl: unknown; editing: boolean; onTouched?: () => void }): EventCover {
  const { handle, editing, onTouched } = args;
  const stored = storedCoverUrl(args.storedUrl);
  const [coverKey, setCoverKey] = useState<string | null | undefined>(editing ? undefined : null);
  const [coverLocal, setCoverLocal] = useState<string | null>(null);
  const [coverDraft, setCoverDraft] = useState<string | null>(null);
  const blobs = useRef(new Set<string>());
  const [pending, setPending] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    const all = blobs.current;
    return () => {
      for (const url of all) URL.revokeObjectURL(url);
      all.clear();
    };
  }, []);

  const dropBlob = (url: string | null) => {
    if (!url || !blobs.current.delete(url)) return;
    URL.revokeObjectURL(url);
  };

  const upload = async (blob: Blob) => {
    setPending(null);
    if (!handle) return;
    const mine = ++seq.current;
    const file = new File([blob], "event-cover.jpg", { type: blob.type || "image/jpeg" });
    const draft = URL.createObjectURL(file);
    blobs.current.add(draft);
    setCoverDraft(draft);
    setError(null);
    onTouched?.();
    setUploading(true);
    const failed = (line: string) => {
      dropBlob(draft);
      if (mine !== seq.current) return;
      setCoverDraft(null);
      setUploading(false);
      setError(line);
    };
    const sign = await vibeRequest<{ uploadUrl?: string; objectKey?: string; contentType?: string }>(
      `/api/orgs/${encodeURIComponent(handle)}/upload-url`,
      { method: "POST", json: { kind: "event-cover", contentType: file.type, sizeBytes: file.size }, quiet: true, failure: "Couldn't upload the photo." },
    );
    if (!sign.ok) {
      // The route's 400s say what's wrong ("File too large (max 10MB)").
      const line = sign.status === 400 && sign.error?.trim() ? sign.error.trim() : sign.message;
      failed(/[.!?]$/.test(line) ? line : `${line}.`);
      // Signed out, Terms, a restriction: the toast carries the way out.
      if (sign.action && mine === seq.current) toast({ message: sign.message, tone: "error", action: sign.action });
      return;
    }
    const objectKey = sign.data.objectKey;
    if (typeof sign.data.uploadUrl !== "string" || typeof objectKey !== "string") {
      failed("Couldn't upload the photo.");
      return;
    }
    let put: Response | null = null;
    try {
      // The exact type the link was signed for, else the file's own.
      put = await fetch(sign.data.uploadUrl, {
        method: "PUT",
        headers: { "content-type": sign.data.contentType ?? file.type },
        body: file,
      });
    } catch (e) {
      console.error("[events] cover upload", e);
    }
    if (!put?.ok) {
      failed("Couldn't upload the photo. Try again.");
      return;
    }
    if (mine !== seq.current) {
      dropBlob(draft);
      return;
    }
    dropBlob(coverLocal);
    setCoverLocal(draft);
    setCoverDraft(null);
    setCoverKey(objectKey);
    setUploading(false);
  };

  // None on a new event; on an edit, null takes the stored one off (an
  // upload nobody saved just goes unused).
  const remove = () => {
    seq.current += 1;
    dropBlob(coverDraft);
    dropBlob(coverLocal);
    setCoverDraft(null);
    setCoverLocal(null);
    setUploading(false);
    setError(null);
    onTouched?.();
    setCoverKey(null);
  };

  const preview = uploading ? coverDraft : typeof coverKey === "string" ? coverLocal : coverKey === undefined ? stored : null;
  // A new key, or null to take a stored one off (adding then removing on an edit sends nothing).
  const change = coverKey !== undefined && (coverKey !== null || !!stored) ? coverKey : undefined;

  return {
    coverKey,
    preview,
    uploading,
    error,
    pending,
    pick: (f) => {
      setError(null);
      setPending(f);
    },
    cancelPick: () => setPending(null),
    failPick: (message) => {
      setPending(null);
      setError(message);
    },
    upload,
    remove,
    dropForOtherClub: () => {
      if (typeof coverKey !== "string" && !uploading) return;
      remove();
      setError("The cover photo was for the other club. Add it again for this one.");
    },
    change,
  };
}
