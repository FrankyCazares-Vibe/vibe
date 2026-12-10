"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

import {
  ACCOUNT_THEME_ASKED_KEY,
  ACCOUNT_THEME_URL,
  accountThemeFrom,
  shouldAskAccountTheme,
} from "@/lib/theme/account-theme";
import {
  applyTheme,
  currentTheme,
  isThemePref,
  readThemePref,
  syncThemeColorMeta,
  THEME_STORAGE_KEY,
  watchSystemTheme,
} from "@/lib/theme/theme";

/**
 * This tab already asked the account (B10). Beside the sessionStorage mark,
 * so a tab whose storage is blocked still asks once, not on every navigation.
 */
let askedThisTab = false;

/** The device's raw `vibe_theme`, or null when missing or unreadable. */
function deviceThemeRaw(): string | null {
  try {
    return window.localStorage.getItem(THEME_STORAGE_KEY);
  } catch {
    return null;
  }
}

/**
 * B10: a signed-in device with no pick of its own takes the account's pick
 * (account-theme.ts has the rules). The pick is copied onto the device, as
 * the Settings card copies it, so the next load paints it before first paint
 * and other tabs follow through the `storage` event. Asked once per tab
 * session at most; any failure leaves the device on its default, quietly.
 */
function askAccountTheme(pathname: string | null): void {
  let asked = askedThisTab;
  try {
    asked = asked || window.sessionStorage.getItem(ACCOUNT_THEME_ASKED_KEY) === "1";
  } catch {
    // Blocked storage: the module flag alone keeps it to one ask.
  }
  if (!shouldAskAccountTheme({ deviceRaw: deviceThemeRaw(), pathname, cookie: document.cookie, asked })) return;
  askedThisTab = true;
  try {
    window.sessionStorage.setItem(ACCOUNT_THEME_ASKED_KEY, "1");
  } catch {
    // As above.
  }
  void fetch(ACCOUNT_THEME_URL, { credentials: "same-origin", cache: "no-store" })
    .then((res) => res.json().catch(() => null))
    .then((answer: unknown) => {
      const theme = accountThemeFrom(answer);
      // A tap on this device while the read was out wins: its own choice.
      if (!theme || isThemePref(deviceThemeRaw())) return;
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, theme);
      } catch {
        // Can't keep it: this page still shows it.
      }
      applyTheme(theme);
    })
    .catch(() => {
      // Offline or refused: the device keeps its default.
    });
}

/**
 * The React pages' half of the theme after first paint (S67 wave 3, C4).
 * The boot script in layout.tsx sets `data-theme` before paint but leaves
 * `meta[name=theme-color]` alone (React rendered it from viewport.themeColor,
 * cream), so without this a hard load in Night kept cream browser chrome and
 * a cream Android status bar over a near-black page. Renders nothing.
 *
 * - On mount: `applyTheme(readThemePref())` (attribute, meta, event).
 * - Auto follows an OS flip live, like the legacy pages' `_persistence.js`
 *   does, so /messages never shows a Light shell around a Night iframe.
 * - A `storage` event on `vibe_theme` (another tab, the legacy iframes)
 *   repaints this document too.
 * - Next renders the viewport meta per route, so a navigation can put a
 *   fresh cream one in <head>: the head watcher and the pathname effect
 *   repaint it from the attribute. They only touch the meta and never
 *   re-read the preference, so they can't undo a Settings tap.
 * - The landing ("/") is always Night: syncThemeColorMeta paints its meta
 *   dark in either theme (NIGHT_ONLY_PATHS in theme.ts).
 * - B10 (Dec 10): a signed-in device with no pick of its own asks the
 *   account once per tab session (GET /api/me/otto/settings) and takes its
 *   pick; a device that has its own choice never asks. The rules are in
 *   src/lib/theme/account-theme.ts. Checked on every navigation, so the
 *   soft navigation out of sign-in asks too.
 */
export function ThemeSync(): null {
  const pathname = usePathname();

  useEffect(() => {
    applyTheme(readThemePref());

    // Read the key at flip time, not at mount: Settings may have changed it.
    const stopSystem = watchSystemTheme(() => {
      if (readThemePref() === "system") applyTheme("system");
    });

    // `key` is null when another document cleared localStorage outright.
    const onStorage = (event: StorageEvent) => {
      if (event.key === THEME_STORAGE_KEY || event.key === null) applyTheme(readThemePref());
    };
    window.addEventListener("storage", onStorage);

    // syncThemeColorMeta writes only a meta that differs, so its own write
    // lands here once and stops.
    const headWatch = new MutationObserver(() => syncThemeColorMeta(currentTheme()));
    headWatch.observe(document.head, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["content"],
    });

    return () => {
      stopSystem();
      window.removeEventListener("storage", onStorage);
      headWatch.disconnect();
    };
  }, []);

  // And on every soft navigation. The head watcher already sees a swapped
  // meta; this is the cheap, obvious second net (one querySelectorAll).
  useEffect(() => {
    syncThemeColorMeta(currentTheme());
    askAccountTheme(pathname);
  }, [pathname]);

  return null;
}
