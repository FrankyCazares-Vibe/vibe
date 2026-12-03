"use client";

/**
 * Settings → "Messages": the New message requests switch (Dec 2, 2026).
 * On unless the person turns it off. Off: people they're not connected with
 * can't start a chat with them; people they're connected with still can, and
 * chats and requests they already have stay. Saved on the server
 * (/api/me/message-requests); the database holds the rule. The same for every
 * account, with or without the school email check.
 *
 * `cardStyle` and `title` are SettingsClient's own chrome, passed in the way
 * NotificationsCard takes them. Theme tokens only, so Night mode follows.
 */
import { useEffect, useState } from "react";

import { asLoadFailure, LoadFailed, type LoadFailure } from "@/components/feedback/LoadFailed";
import { vibeRequest } from "@/lib/feedback/request";
import { MESSAGE_REQUESTS_SWITCH } from "@/lib/messages/requests";

const LOAD_LINE = "Couldn't load your message settings.";

export function MessageRequestsCard({ cardStyle, title }: { cardStyle: React.CSSProperties; title: React.ReactNode }) {
  // null while the first read is out.
  const [on, setOn] = useState<boolean | null>(null);
  const [loadErr, setLoadErr] = useState<LoadFailure | null>(null);
  const [loadKey, setLoadKey] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const r = await vibeRequest<{ on?: boolean }>("/api/me/message-requests", {
        cache: "no-store",
        quiet: true,
        failure: LOAD_LINE,
      });
      if (cancelled) return;
      if (r.ok && typeof r.data.on === "boolean") {
        setLoadErr(null);
        setOn(r.data.on);
        return;
      }
      setLoadErr(asLoadFailure(r, LOAD_LINE));
    })();
    return () => {
      cancelled = true;
    };
  }, [loadKey]);

  // The switch moves at once; a refusal puts it back, and the toast says why.
  const toggle = async () => {
    if (on === null || busy) return;
    const next = !on;
    setOn(next);
    setBusy(true);
    const r = await vibeRequest<{ on?: boolean }>("/api/me/message-requests", {
      method: "PUT",
      json: { on: next },
      failure: "Couldn't save that.",
    });
    setBusy(false);
    if (!r.ok) setOn(!next);
  };

  return (
    <section style={{ ...cardStyle, padding: 22, marginBottom: 16 }} aria-labelledby="msg-requests-title">
      <div id="msg-requests-title">{title}</div>
      <style>{SWITCH_CSS}</style>
      {on === null && loadErr ? (
        <LoadFailed
          failure={loadErr}
          onRetry={() => {
            setLoadErr(null);
            setLoadKey((k) => k + 1);
          }}
        />
      ) : (
        <div style={{ display: "flex", alignItems: "center", gap: 12, minHeight: 48 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div id="msg-requests-label" style={LABEL}>
              {MESSAGE_REQUESTS_SWITCH.label}
            </div>
            <div id="msg-requests-hint" style={HINT}>
              {MESSAGE_REQUESTS_SWITCH.help}
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={on === true}
            aria-labelledby="msg-requests-label"
            aria-describedby="msg-requests-hint"
            aria-disabled={on === null || busy || undefined}
            aria-busy={on === null || busy || undefined}
            onClick={on === null || busy ? undefined : () => void toggle()}
            className="vibe-mr-switch"
            style={{
              appearance: "none",
              border: "none",
              background: "transparent",
              padding: 0,
              margin: "0 -4px 0 0",
              width: 52,
              height: 44,
              flexShrink: 0,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: on === null || busy ? "wait" : "pointer",
              WebkitTapHighlightColor: "transparent",
            }}
          >
            <span
              aria-hidden
              className="vibe-mr-track"
              style={{
                position: "relative",
                width: 44,
                height: 26,
                borderRadius: 999,
                background: on ? "#FF5C35" : "rgba(var(--scrim-rgb),0.28)",
                opacity: on === null || busy ? 0.6 : 1,
              }}
            >
              <span
                className="vibe-mr-thumb"
                style={{
                  position: "absolute",
                  top: 3,
                  left: 3,
                  width: 20,
                  height: 20,
                  borderRadius: 999,
                  background: "#FFFFFF",
                  boxShadow: "0 1px 3px rgba(28,28,30,0.28)",
                  transform: on ? "translateX(18px)" : "none",
                }}
              />
            </span>
          </button>
        </div>
      )}
    </section>
  );
}

const SWITCH_CSS = `
.vibe-mr-switch { outline: none; }
.vibe-mr-switch:focus-visible .vibe-mr-track { outline: 2px solid #FF5C35; outline-offset: 3px; }
@media (prefers-reduced-motion: no-preference) {
  .vibe-mr-thumb { transition: transform 160ms ease; }
}
`;

const LABEL: React.CSSProperties = {
  fontFamily: "DM Sans, sans-serif",
  fontSize: 14,
  fontWeight: 700,
  color: "var(--charcoal)",
  lineHeight: 1.3,
};

const HINT: React.CSSProperties = {
  fontFamily: "DM Sans, sans-serif",
  fontSize: 12.5,
  color: "var(--ink-muted)",
  lineHeight: 1.4,
  marginTop: 2,
};
