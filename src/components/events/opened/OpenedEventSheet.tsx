"use client";

/**
 * The opened event (round 5, "New event, one card", Dec 7, 2026; board R5_4
 * in vibe-marketing/design-boards/2026-12-06-posting). A tap on an Events
 * card, or a /campus?tab=events&event=<id> link, opens it.
 *
 * "Event." and "···" and X; the same face as the card, with no card around
 * it (the sheet is the card); Going and Interested; the counts and the chat
 * line; then the quiet buttons Add to calendar · Share · The club. "···"
 * holds Report, and for officers Edit, Requests (a By request event), Who's
 * going and Cancel (Delete once it has ended). A By request event (Dec 11,
 * 2026) shows its chips under the face, the asker's one key in place of the
 * pair, and officers a "3 asking to go" line under the counts. What the club
 * sent about it (EventUpdatesBlock, Dec 14, 2026) sits right under the keys,
 * for people Going and the club's officers.
 *
 * Phone: a vaul bottom sheet on CardSheet's numbers (as the New event sheet's
 * frame). Computer: the app's DesktopDialog. The sheet follows the phone's
 * look (useNightTheme), not the page under it, as the New event sheet does.
 *
 * PRESENTATIONAL as far as writes go: the Events card holds the RSVP, the
 * dialogs and every write (the updates block reads its own list). A "···"
 * pick calls the card, which closes this sheet before it opens the next layer (two vaul roots swapping in one
 * commit break vaul's shared body lock; SharePostSheet.tsx).
 */
import { useId, useState } from "react";
import { Drawer } from "vaul";

import { DesktopDialog } from "@/components/desktop/messages/DesktopDialog";
import { CloseX } from "@/components/mobile/messages/compose/CardSheet";
import { vaulContentStyle, vaulHandleStyle, vaulOverlayStyle } from "@/components/mobile/messages/sheet-styles";
import { useNightTheme } from "@/components/mobile/messages/theme";
import { FONT, palette, SERIF } from "@/components/mobile/messages/v2-tokens";
import { useHideTabBar } from "@/lib/chat/use-hide-tabbar";
import { useLayerHistory } from "@/lib/chat/use-layer-history";
import { useIsMobile } from "@/lib/use-is-mobile";

import { EventFace, type EventFaceProps } from "../card/EventFace";
import { FriendsGoingForEvent } from "../FriendsGoing";
import { EventModeChips } from "../EventModeChips";
import { EventUpdatesBlock, type EventUpdatesProps } from "../updates/EventUpdatesBlock";
import { AskingLine, CIRCLE_BUTTON, DotsGlyph, FactsLine, MenuList, QUIET_BUTTON, QuietRow, RsvpKeys, type OpenedMenuItem, type OpenedRsvp } from "./OpenedParts";
import { OPENED_COPY } from "./opened-words";

export type { OpenedMenuItem, OpenedRsvp } from "./OpenedParts";

export type OpenedFace = Omit<EventFaceProps, "night" | "bare" | "footer" | "onClick" | "onTitlePress" | "style" | "detailsLines" | "ariaLabel" | "onTile">;

export type OpenedEventSheetProps = {
  face: OpenedFace;
  /** Null once the event has ended (a Past events link): no keys to answer with. */
  rsvp: OpenedRsvp | null;
  /** "14 going · 6 interested." (countsLine), or null. */
  counts: string | null;
  /** The club's members join the event chat with an answer: they get the line. */
  chatLine: boolean;
  /** Null: no Add to calendar (it has ended). */
  calendarHref: string | null;
  onShare: (() => void) | null;
  clubHref: string | null;
  menu: OpenedMenuItem[];
  onClose: () => void;
  /** "By request", "Invited clubs", "Your club is invited" (EventModeChips' `eventModeChipWords`). */
  modes?: readonly string[];
  /** Officers of a By request event: "3 asking to go", opening the Requests sheet. */
  asking?: { words: string; pending: number; onOpen: () => void } | null;
  /** The club's updates about it; null for an event with no club. The block reads them itself. */
  updates?: EventUpdatesProps | null;
  /** Friends going (Dec 16, 2026, SPEC section 2): the event whose friends
   *  Going to show under the counts, or null/omitted for none (an ended
   *  event). The id, not a drawn line, so the line takes this sheet's own
   *  look, which can differ from the card's forced Night on the club page. */
  friendsGoingFor?: string | null;
};

export function OpenedEventSheet(props: OpenedEventSheetProps) {
  const { face, rsvp, counts, chatLine, calendarHref, onShare, clubHref, menu, onClose, modes, asking, updates } = props;
  const night = useNightTheme();
  const phone = useIsMobile();
  const t = palette(night);
  const menuId = useId();
  const [menuOpen, setMenuOpen] = useState(false);
  useHideTabBar();
  // Back closes the phone sheet (the dialog keeps its own entry on a computer).
  useLayerHistory(phone, onClose);

  const moreButton = menu.length ? (
    <button
      type="button"
      aria-label={OPENED_COPY.more}
      aria-expanded={menuOpen}
      aria-controls={menuOpen ? menuId : undefined}
      onClick={() => setMenuOpen((o) => !o)}
      style={phone ? CIRCLE_BUTTON : { ...QUIET_BUTTON, minWidth: 44 }}
    >
      <DotsGlyph />
    </button>
  ) : null;
  const menuList = menuOpen && menu.length ? <MenuList id={menuId} night={night} items={menu} focusFirst /> : null;

  const body = (
    <>
      <EventFace night={night} bare {...face} ariaLabel={typeof face.title === "string" ? face.title : undefined} style={{ marginTop: phone ? 16 : 0 }} />
      {modes?.length ? <EventModeChips words={modes} style={{ marginTop: 4 }} /> : null}
      {rsvp ? <RsvpKeys night={night} rsvp={rsvp} /> : null}
      {updates ? <EventUpdatesBlock night={night} {...updates} /> : null}
      <FactsLine
        night={night}
        counts={counts}
        chatLine={chatLine}
        friendsGoing={props.friendsGoingFor ? <FriendsGoingForEvent eventId={props.friendsGoingFor} variant="line" night={night} /> : null}
      />
      {asking ? <AskingLine night={night} words={asking.words} pending={asking.pending} onOpen={asking.onOpen} /> : null}
      <QuietRow night={night} calendarHref={calendarHref} onShare={onShare} clubHref={clubHref} more={phone ? null : moreButton} />
      {phone ? null : menuList}
    </>
  );

  if (!phone) {
    return (
      <DesktopDialog title={OPENED_COPY.title} onClose={onClose} width={460}>
        <div className={night ? "vibe-night-island" : undefined} style={{ display: "flex", flexDirection: "column", color: t.ink, fontFamily: FONT }}>
          {body}
        </div>
      </DesktopDialog>
    );
  }

  return (
    <Drawer.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Drawer.Portal>
        <Drawer.Overlay style={{ ...vaulOverlayStyle, zIndex: 1210, background: t.scrim }} />
        <Drawer.Content
          className={night ? "vibe-night-island" : undefined}
          style={{
            ...vaulContentStyle,
            zIndex: 1211,
            background: t.surface,
            borderTopLeftRadius: 28,
            borderTopRightRadius: 28,
            borderTop: `1px solid ${t.fieldBorder}`,
            boxShadow: night ? "0 -18px 44px rgba(0,0,0,0.6)" : "0 -18px 44px rgba(20,20,22,0.18)",
            maxHeight: "92dvh",
            display: "flex",
            flexDirection: "column",
            fontFamily: FONT,
            color: t.ink,
          }}
          aria-modal="true"
          aria-describedby={undefined}
          onCloseAutoFocus={(e) => e.preventDefault()}
        >
          <Drawer.Handle style={{ ...vaulHandleStyle, margin: "8px auto 7px", width: 40, height: 5, background: "rgba(var(--scrim-rgb),0.24)" }} />
          <div style={{ minHeight: 0, overflowY: "auto", WebkitOverflowScrolling: "touch", boxSizing: "border-box", padding: "0 16px 16px", display: "flex", flexDirection: "column" }}>
            <header style={{ flexShrink: 0, display: "flex", alignItems: "center", gap: 8 }}>
              <Drawer.Title style={{ flexGrow: 1, minWidth: 0, margin: 0, fontFamily: SERIF, fontWeight: 800, fontSize: 25, fontVariationSettings: "'SOFT' 100", lineHeight: 1.05, letterSpacing: -0.5 }}>
                {OPENED_COPY.title}
              </Drawer.Title>
              {moreButton}
              <button type="button" aria-label="Close" onClick={onClose} style={{ ...CIRCLE_BUTTON, marginRight: -6 }}>
                <CloseX size={18} />
              </button>
            </header>
            {menuList}
            {body}
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
