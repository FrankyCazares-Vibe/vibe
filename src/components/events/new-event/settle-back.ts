/**
 * A drag down that was told to wait (Dec 14, 2026 repair).
 *
 * vaul's drag-to-close calls `onOpenChange(false)` and leaves the drawer
 * where the finger let go: its own close is a CSS animation on
 * `data-state="closed"`, which never comes while the sheet keeps `open`. So a
 * sheet that answers a drag by asking first ("Throw this update away?") or by
 * going back a step stayed dragged down, its question below the bottom of the
 * screen and the page dimmed under nothing. The frame calls this a frame
 * after it passed the close on: a sheet still on the page goes back up, and
 * the scrim back to full, on vaul's own curve (its `resetDrawer`). A sheet
 * that did close is gone by then, and nothing happens.
 *
 * No imports: node's test runner loads it bare (new-event-sheet.test.ts).
 */

/** vaul 1.1.2's TRANSITIONS: 0.5 s on cubic-bezier(0.32, 0.72, 0, 1). */
export const VAUL_SETTLE = "0.5s cubic-bezier(0.32, 0.72, 0, 1)";

type Styled = { isConnected: boolean; style: { transform: string; transition: string; opacity: string } };

/** Puts a drawer that is still on the page back where it opened. True when it was. */
export function settleBack(drawer: Styled | null, overlay: Styled | null): boolean {
  if (!drawer?.isConnected) return false;
  drawer.style.transition = `transform ${VAUL_SETTLE}`;
  drawer.style.transform = "translate3d(0, 0, 0)";
  if (overlay?.isConnected) {
    overlay.style.transition = `opacity ${VAUL_SETTLE}`;
    overlay.style.opacity = "1";
  }
  return true;
}
