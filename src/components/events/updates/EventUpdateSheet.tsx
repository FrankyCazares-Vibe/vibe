"use client";

/**
 * Send an update (Dec 14, 2026;
 * handoffs/2026-12-14-event-updates-and-handover/SPEC.md, part A): an owner
 * or officer writes one short text to everyone who said Going. It goes out
 * as the club, nobody can reply, and an event gets 3. Opened from the event's
 * "···" and from Who's going.
 *
 * The New event sheet's frame on a phone, DesktopDialog on a computer. "Next"
 * asks once, in the sheet, and Send sends. Who it reaches, how many are left
 * and what was sent all come from GET /api/events/[id]/updates: the count on
 * the card is never used (the sender is left out of the real one).
 *
 * The update's id is made with the sheet and kept through every failure, so
 * trying again after a lost answer is the same update and nobody hears twice.
 * If the words were changed in between and the first ones had gone out, the
 * server says so (already_sent): the list is read again, the new words stay,
 * and only then do they get an id of their own.
 */
import { useCallback, useEffect, useId, useRef, useState } from "react";

import { useCampusNow } from "@/components/campus/tonight/use-campus-now";
import { DesktopDialog } from "@/components/desktop/messages/DesktopDialog";
import { NewEventFrame } from "@/components/events/new-event/NewEventFrame";
import { FieldError } from "@/components/events/new-event/SheetParts";
import { asLoadFailure, LoadFailed, type LoadFailure } from "@/components/feedback/LoadFailed";
import { useNightTheme } from "@/components/mobile/messages/theme";
import { FONT, palette } from "@/components/mobile/messages/v2-tokens";
import { vbButton } from "@/components/ui/vibe-button";
import { useLayerHistory } from "@/lib/chat/use-layer-history";
import {
  cleanEventUpdateBody,
  EVENT_UPDATE_LIMIT,
  EVENT_UPDATE_MAX,
  eventUpdateLength,
  type EventUpdate,
  type EventUpdateRemoveResponse,
  type EventUpdateSendInput,
  type EventUpdateSendResponse,
  type EventUpdatesResponse,
} from "@/lib/events/event-updates";
import type { ToastAction } from "@/lib/feedback/failure-copy";
import { vibeRequest } from "@/lib/feedback/request";
import { toast } from "@/lib/feedback/toast";
import { useIsMobile } from "@/lib/use-is-mobile";

import {
  confirmTitle,
  goesToLine,
  leftLine,
  newUpdateId,
  sendFailureLine,
  sentToast,
  speakerLine,
  UPDATE_COPY,
} from "./update-copy";
import { InSheetAsk, SentUpdates, UpdateCard, type UpdateClub } from "./UpdateParts";

export type { UpdateClub } from "./UpdateParts";

type Loaded = { updates: EventUpdate[]; reach: number; left: number; limit: number };

/** The one question up at a time: sending, throwing the words away, or removing a sent one. */
type Asking = { kind: "send" } | { kind: "discard" } | { kind: "remove"; id: string } | null;

export function EventUpdateSheet({ eventId, club, onClose }: { eventId: string; club: UpdateClub; onClose: () => void }) {
  const night = useNightTheme();
  const phone = useIsMobile();
  const now = useCampusNow(60_000);
  const t = palette(night);
  const errId = useId();
  const [updateId, setUpdateId] = useState(newUpdateId);

  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadErr, setLoadErr] = useState<LoadFailure | null>(null);
  const [text, setText] = useState("");
  const [asking, setAsking] = useState<Asking>(null);
  const [busy, setBusy] = useState(false);
  // Synchronous twin of `busy`: a second tap before the re-render sends nothing.
  const busyRef = useRef(false);
  // A try whose answer never came may have gone out: from then on the sheet
  // can't say nothing was sent.
  const [maybeSent, setMaybeSent] = useState(false);
  const [failure, setFailure] = useState<{ message: string; action?: ToastAction } | null>(null);
  const fieldRef = useRef<HTMLTextAreaElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);

  // The state is set in the answer's callback, never in an effect's own turn.
  const aliveRef = useRef(true);
  const load = useCallback(() => {
    void vibeRequest<EventUpdatesResponse>(`/api/events/${encodeURIComponent(eventId)}/updates`, {
      cache: "no-store",
      quiet: true,
      failure: UPDATE_COPY.loadFailed,
    }).then((r) => {
      if (!aliveRef.current) return;
      // Only the club's officers get the numbers; without them there is nothing to send with.
      if (!r.ok || typeof r.data.reach !== "number" || typeof r.data.left !== "number") {
        setLoadErr(asLoadFailure(r, UPDATE_COPY.loadFailed));
        return;
      }
      setLoadErr(null);
      setLoaded({
        updates: Array.isArray(r.data.updates) ? r.data.updates : [],
        reach: r.data.reach,
        left: r.data.left,
        limit: r.data.limit ?? EVENT_UPDATE_LIMIT,
      });
    });
  }, [eventId]);
  useEffect(() => {
    aliveRef.current = true;
    load();
    return () => {
      aliveRef.current = false;
    };
  }, [load]);

  const canWrite = loaded !== null && loaded.left > 0 && loaded.reach > 0;
  const words = cleanEventUpdateBody(text);
  const tooLong = eventUpdateLength(text) > EVENT_UPDATE_MAX;
  const ready = canWrite && words.length > 0 && !tooLong;
  const dirty = canWrite && words.length > 0;

  // What opened the sheet, so closing hands focus back to it on a phone (the
  // computer's dialog does its own), as the New post sheet does.
  const [opener] = useState<HTMLElement | null>(() =>
    typeof document !== "undefined" && document.activeElement instanceof HTMLElement && document.activeElement !== document.body
      ? document.activeElement
      : null,
  );
  const returnFocus = () => {
    if (opener?.isConnected) opener.focus({ preventScroll: true });
  };

  const focusField = (toEnd = false) =>
    window.setTimeout(() => {
      const el = fieldRef.current;
      el?.focus({ preventScroll: true });
      if (toEnd) el?.setSelectionRange(el.value.length, el.value.length);
    }, 0);
  // Back from a question to the words. The throw-away question took the field
  // off the sheet, so its cursor goes to the end; otherwise it is where it was.
  const keepEditing = () => {
    if (busyRef.current) return;
    setAsking(null);
    focusField(asking?.kind === "discard");
  };

  // Every way out: the X, the scrim, a drag, Escape. Back is the same, below.
  const requestClose = () => {
    if (busyRef.current) return;
    if (asking?.kind === "remove") setAsking(null);
    else if (asking) keepEditing();
    else if (dirty) setAsking({ kind: "discard" });
    else onClose();
  };
  useLayerHistory(true, onClose, () => {
    if (busyRef.current) return false;
    if (asking || dirty) {
      requestClose();
      return false;
    }
    return true;
  });

  const send = async () => {
    if (busyRef.current || !ready) return;
    busyRef.current = true;
    setBusy(true);
    const json: EventUpdateSendInput = { id: updateId, body: words };
    const r = await vibeRequest<EventUpdateSendResponse>(`/api/events/${encodeURIComponent(eventId)}/updates`, {
      method: "POST",
      json,
      quiet: true,
      failure: UPDATE_COPY.sendFailed,
    });
    busyRef.current = false;
    if (r.ok) {
      toast({ message: sentToast(r.data.reached), tone: "info" });
      onClose();
      return;
    }
    setBusy(false);
    setAsking(null);
    // Another officer sent the last one, or everyone left: the sheet's own
    // line says so once the list is read again.
    if (r.code === "limit" || r.code === "nobody") {
      setLoaded((prev) => (prev ? { ...prev, ...(r.code === "limit" ? { left: 0 } : { reach: 0 }) } : prev));
      load();
      return;
    }
    if (r.status === 0 || r.status >= 500) setMaybeSent(true);
    if (r.code === "already_sent") {
      setMaybeSent(true);
      setUpdateId(newUpdateId());
      load();
    }
    setFailure({ message: sendFailureLine(r.code, r.message), action: r.action });
    focusField();
  };

  const remove = async (id: string) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    const r = await vibeRequest<EventUpdateRemoveResponse>(
      `/api/events/${encodeURIComponent(eventId)}/updates/${encodeURIComponent(id)}`,
      { method: "DELETE", failure: UPDATE_COPY.removeFailed },
    );
    busyRef.current = false;
    setBusy(false);
    setAsking(null);
    if (!r.ok) {
      // Gone already (another officer, or the event itself): read it again.
      if (r.status === 404) load();
      return;
    }
    setLoaded((prev) => (prev ? { ...prev, updates: prev.updates.filter((u) => u.id !== id) } : prev));
    // Its button went with it: focus stays in the sheet.
    bodyRef.current?.focus({ preventScroll: true });
  };

  const left = loaded ? leftLine(loaded.left, loaded.limit) : null;
  const line = { margin: 0, fontSize: 14, lineHeight: "20px", color: t.secondary } as const;
  const small = { margin: "10px 0 0", fontSize: 12.5, lineHeight: "17px", textAlign: "center", color: t.muted, overflowWrap: "anywhere" } as const;
  const problem = tooLong ? { message: UPDATE_COPY.tooLong } : failure;

  // The key, or the question in its place.
  const keys =
    !canWrite || asking?.kind === "discard" ? null : asking?.kind === "send" ? (
      <InSheetAsk
        night={night}
        phone={phone}
        title={confirmTitle(loaded.reach)}
        body={UPDATE_COPY.confirmLine}
        keepLabel={UPDATE_COPY.keepEditing}
        doLabel={UPDATE_COPY.send}
        busyLabel={UPDATE_COPY.sending}
        busy={busy}
        doVariant="primary"
        onKeep={keepEditing}
        onDo={() => void send()}
      />
    ) : (
      <div style={{ width: "100%", fontFamily: FONT }}>
        <button
          type="button"
          aria-disabled={!ready || undefined}
          onClick={() => {
            if (!ready || busyRef.current) return;
            setFailure(null);
            setAsking({ kind: "send" });
          }}
          // Off: the line key at the app's off strength; ready: the ink key (New post's rule).
          className={vbButton({ variant: ready ? "primary" : "secondary", block: true })}
        >
          {UPDATE_COPY.next}
        </button>
        <p style={small}>{speakerLine(club.name)}</p>
        {left ? <p style={{ ...small, marginTop: 4 }}>{left}</p> : null}
      </div>
    );

  const main = loadErr && !loaded ? (
    <div style={{ marginTop: 14 }}>
      <LoadFailed
        failure={loadErr}
        tone={night ? "dark" : "light"}
        onRetry={() => {
          setLoadErr(null);
          load();
        }}
      />
    </div>
  ) : !loaded ? (
    <div role="status" aria-label="Loading" style={{ marginTop: 14, height: 150, borderRadius: 16, background: "rgba(var(--scrim-rgb),0.05)" }} />
  ) : asking?.kind === "discard" ? (
    <div style={{ padding: "14px 0 4px" }}>
      <InSheetAsk
        night={night}
        phone={phone}
        title={UPDATE_COPY.discardTitle}
        body={maybeSent ? undefined : UPDATE_COPY.discardBody}
        keepLabel={UPDATE_COPY.keepEditing}
        doLabel={UPDATE_COPY.discard}
        doVariant="danger"
        onKeep={keepEditing}
        onDo={onClose}
      />
    </div>
  ) : (
    <>
      {canWrite ? (
        <>
          <p style={line}>{goesToLine(loaded.reach)}</p>
          <UpdateCard
            night={night}
            phone={phone}
            club={club}
            text={text}
            onText={(v) => {
              setText(v);
              setFailure(null);
            }}
            fieldRef={fieldRef}
            disabled={asking?.kind === "send"}
            describedBy={problem ? errId : undefined}
          />
          {problem ? (
            <FieldError id={errId} night={night}>
              {problem.message}
              {problem.action ? (
                <a href={problem.action.href} style={{ marginLeft: 6, color: "inherit" }}>
                  {problem.action.label}
                </a>
              ) : null}
            </FieldError>
          ) : null}
        </>
      ) : (
        <p style={line}>{loaded.left > 0 ? UPDATE_COPY.nobody : UPDATE_COPY.limit}</p>
      )}
      {phone && keys ? <div style={{ marginTop: 14 }}>{keys}</div> : null}
      <SentUpdates
        night={night}
        phone={phone}
        updates={loaded.updates}
        nowMs={now}
        asking={asking?.kind === "remove" ? asking.id : null}
        removing={busy}
        locked={busy || asking !== null}
        onAsk={(id) => setAsking({ kind: "remove", id })}
        onKeep={() => {
          if (!busyRef.current) setAsking(null);
        }}
        onRemove={(id) => void remove(id)}
      />
    </>
  );

  const body = (
    <div
      ref={bodyRef}
      tabIndex={-1}
      // Held back from a build refresh while there is something typed or on its way.
      data-holds-reload={dirty || busy || undefined}
      style={{ outline: "none", paddingTop: phone ? 4 : 0, fontFamily: FONT, color: t.ink }}
    >
      {main}
    </div>
  );

  // Both frames portal to <body>; the wrapper keeps pointer moves and clicks
  // from bubbling (through the portal, in React's tree) to the event card
  // behind (EventRequestsSheet's reason). On a phone the key sits in the body,
  // above what was sent, so two long updates never push it out of reach.
  return (
    <div style={{ display: "contents" }} onPointerMove={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
      {phone ? (
        <NewEventFrame title={UPDATE_COPY.title} night={night} phone busy={busy} onRequestClose={requestClose} onReturnFocus={returnFocus} footer={null}>
          {body}
        </NewEventFrame>
      ) : (
        <DesktopDialog title={UPDATE_COPY.title} onClose={requestClose} width={480} busy={busy} ownsHistory={false} footer={keys ?? undefined}>
          {body}
        </DesktopDialog>
      )}
    </div>
  );
}
