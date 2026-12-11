import type { Metadata, Viewport } from "next";
import "./globals.css";
// Page moves: the view-transition snapshots' CSS (src/lib/motion/page-transition.tsx).
import "@/lib/motion/view-transitions.css";
import { headers } from "next/headers";

import { BuildRefresh } from "@/components/build/BuildRefresh";
import { CustomCursor } from "@/components/CustomCursor";
import { ToastHost } from "@/components/feedback/ToastHost";
import { MotionRoot } from "@/lib/motion/MotionRoot";
import { NativeBridge } from "@/components/native/NativeBridge";
import { PushMomentHost } from "@/components/push/PushAsk";
import { ServiceWorkerRegistrar } from "@/components/pwa/ServiceWorkerRegistrar";
import { ActivityTouch } from "@/components/usage/ActivityTouch";
import { NONCE_HEADER } from "@/lib/security/csp";
import { GOOGLE_FONTS_HREF } from "@/lib/theme/fonts";
import { THEME_BOOT_SCRIPT, THEME_META_COLORS } from "@/lib/theme/theme";
import { FIRST_LIGHT_BOOT_SCRIPT, FIRST_LIGHT_ON_ATTR } from "@/lib/tour/first-light";
import { ThemeSync } from "@/lib/theme/ThemeSync";

const SITE_TITLE = "Vibe · Your campus. Your people. Yourself.";
const SITE_TAGLINE = "Your campus. Your people. Yourself.";

// Change it with every new icon, and only then. Browsers keep tab and Home
// Screen icons by their address, so a new address makes them fetch the new
// picture. The static pages in public/html carry the same string. (Nov 21,
// 2026: the app icon became the whole "vibe." word on cream; the files and
// their check are in scripts/gen-pwa-icons.mjs.)
const ICON_VERSION = "?v=2026-11-21";

export const metadata: Metadata = {
  // The canonical host (the apex 301s to www), so preview image URLs are
  // absolute and never go through that redirect.
  metadataBase: new URL("https://www.connectvibe.app"),
  title: SITE_TITLE,
  description: SITE_TAGLINE,
  // Link previews (iMessage, Instagram, X, LinkedIn). The picture is
  // src/app/opengraph-image.tsx + twitter-image.tsx; no `images` key here on
  // purpose, since one would override those files. No `title` or
  // `description` in either block on purpose too: Next then fills a page's
  // card from that page's own title and description (the site ones above
  // when it has none), so a link to Support or a legal page names that page.
  openGraph: {
    type: "website",
    siteName: "Vibe",
    locale: "en_US",
  },
  twitter: {
    card: "summary_large_image",
  },
  icons: {
    icon: [
      // Google Search does not use SVG. It wants a square ICO/PNG >48px
      // on a stable URL, linked from the homepage. (The version above
      // changes only with a new icon.)
      { url: `/icon.png${ICON_VERSION}`, type: "image/png", sizes: "192x192" },
      { url: `/favicon-48.png${ICON_VERSION}`, type: "image/png", sizes: "48x48" },
      { url: `/favicon.ico${ICON_VERSION}`, sizes: "48x48" },
      { url: `/vibe-icon.svg${ICON_VERSION}`, type: "image/svg+xml" },
    ],
    apple: `/apple-icon.png${ICON_VERSION}`,
  },
  // Home Screen app on iPhone. The manifest link isn't set here on purpose:
  // src/app/manifest.ts adds it by existing. No startup (splash) images in
  // v1, so iOS shows a plain screen until first paint.
  //
  // "black-translucent" since Dec 9, 2026 (plan Wave 4A, cohesion 3.5): the
  // page draws under a see-through status bar, so Night pages no longer sit
  // under an opaque cream bar ("default" painted it cream over every Night
  // page). The pages already pad for it (env(safe-area-inset-top) in the
  // phone shells and globals.css). The bar's text is white in this style
  // whatever the theme, so in Light a dark band sits under it
  // (STATUS_BAR_BAND_CSS below). CHECK ON A REAL IPHONE, both themes: earlier
  // notes reported standalone bugs with viewportFit "cover" on iOS 26/27.
  appleWebApp: { capable: true, title: "Vibe", statusBarStyle: "black-translucent" },
  // Next 16 renders `capable` as the new `mobile-web-app-capable` only. The
  // apple- name is the one iOS has always read, and Apple has always tied
  // the status-bar style to it (unverified whether iOS 26+ still does), so
  // it goes out too. Sending both is harmless.
  other: { "apple-mobile-web-app-capable": "yes" },
};

// A light/dark pair (Dec 9, 2026; cohesion 3.5): before any script runs the
// browser bars follow the phone's own setting, which is what Auto (the
// default) resolves to, so a dark phone no longer flashes cream bars. After
// mount ThemeSync paints both tags with the student's resolved theme
// (theme.ts syncThemeColorMeta), so a chosen Light or Night still wins.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: THEME_META_COLORS.light },
    { media: "(prefers-color-scheme: dark)", color: THEME_META_COLORS.dark },
  ],
};

// The white status-bar text over Light (review, Dec 10): black-translucent
// always draws the clock and battery in white, and a Light page top is cream.
// So in Light, only in the iPhone Home Screen app (standalone, and the
// iOS-only -webkit-touch-callout), a band of the bar's height in the dark ink
// token sits under it, like an opaque dark bar. Night needs none: its pages
// are dark. Safari tabs and Android report no top inset here, and Android's
// bar follows theme-color instead, so they are left alone. Above the toast
// (12000); taps go through.
const STATUS_BAR_BAND_CSS =
  "@media (display-mode: standalone){@supports (-webkit-touch-callout: none){" +
  'html[data-theme="light"] body::before{content:"";position:fixed;top:0;left:0;right:0;' +
  "height:env(safe-area-inset-top,0px);background:var(--charcoal);z-index:13000;pointer-events:none}}}";

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // The request's nonce, minted by src/proxy.ts for the browser code rule
  // (security report 2026-10-08). Reading headers() makes every page render
  // per request, and that is the point: Next stamps its own inline scripts
  // with the nonce only at render time, so a page prerendered at build time
  // would ship them nonce-less and the browser would refuse to run them.
  // Undefined only where the proxy sets no rule, and then nothing checks it.
  const nonce = (await headers()).get(NONCE_HEADER) ?? undefined;
  // First light's off switch (src/lib/tour/first-light.ts): FIRST_LIGHT=off
  // leaves the hold out (the boot script below and the mark on <html> that
  // the in-app arrival checks), so a first Campus visit shows everything.
  const firstLight = process.env.FIRST_LIGHT !== "off";

  return (
    // data-theme is the RESOLVED theme (light | dark, never "system"). The
    // server can't know the student's device, so it ships "light" and the
    // boot script below corrects the attribute before first paint; React
    // then keeps whatever the DOM says (suppressHydrationWarning), the Next
    // "preventing flash before hydration" recipe. DEFAULT_THEME_PREF is
    // "system" (Auto) since S68 wave 5, so a dark device gets Night here.
    <html lang="en" data-theme="light" {...(firstLight ? { [FIRST_LIGHT_ON_ATTR]: "" } : {})} suppressHydrationWarning>
      <head>
        {/* FIRST child of <head>: reads localStorage.vibe_theme, resolves
            "system" with matchMedia and sets data-theme. Nothing else; the
            theme-color meta below is React's (viewport.themeColor) and
            applyTheme repaints it after mount. The four static pages paste
            this same string; theme.test.ts fails per file when it drifts.
            The nonce is what lets it run under the browser code rule. */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
        {/* Second, also before the first paint: on a newcomer's first Campus
            visit it marks <html data-first-light>, so the feed and the sides
            wait for Otto to bring them in (src/lib/tour/first-light.ts). It
            only reads two localStorage keys and the address. */}
        {firstLight ? (
          <script nonce={nonce} dangerouslySetInnerHTML={{ __html: FIRST_LIGHT_BOOT_SCRIPT }} />
        ) : null}
        {/* The font stylesheet blocks the first paint. React already puts a
            preload for it at the top of <head>, which opens that connection;
            the font files come from gstatic, fetched in CORS mode, so that is
            the connection worth opening early. */}
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        {/* One link for the whole app, the same string the three static
            pages paste (src/lib/theme/fonts.ts; fonts.test.ts catches drift).
            No JetBrains Mono here since Oct 19, 2026: only the landing draws
            it, so it loads there (components/landing/soft-font.ts). */}
        <link href={GOOGLE_FONTS_HREF} rel="stylesheet" />
        {/* The Light band under the iPhone status bar (STATUS_BAR_BAND_CSS). */}
        <style dangerouslySetInnerHTML={{ __html: STATUS_BAR_BAND_CSS }} />
      </head>
      <body>
        {/* The theme after first paint: the theme-color meta, Auto following
            the phone live, other tabs and the legacy iframes. Renders
            nothing. FIRST in <body> on purpose, so its mount effect runs
            before any page's: the Settings card can then paint the account's
            theme over it on a new device, never the other way round. */}
        <ThemeSync />
        <MotionRoot>{children}</MotionRoot>
        {/* One toast for every React route; failed requests land here via
            vibeRequest (src/lib/feedback). Static pages have their own. */}
        <ToastHost />
        {/* Single cursor for the whole React app — landing, auth, every
            shelled surface. Static prototype pages have their own. */}
        <CustomCursor />
        {/* Registers /sw.js after load, on www.connectvibe.app only (or
            NEXT_PUBLIC_SW_DEV=1 locally); renders nothing. The static
            /html pages register through public/html/_sw.js instead. */}
        <ServiceWorkerRegistrar />
        {/* The App Store / Google Play apps' half of the bridge: links the
            phone opens, new-window links, the status bar, Android back.
            Renders nothing and does nothing in a browser. It decides on the
            client. This layout does read headers() now, on purpose, for the
            nonce above (every route renders per request because of it), but
            the bridge keeps deciding on the client so it needs no request. */}
        <NativeBridge />
        {/* Keeps an open tab on the newest build: when the person comes back
            to it, asks /api/version and reloads if another build is live,
            never while they are in the middle of something. Renders nothing
            and does nothing where the build has no id (local dev). */}
        <BuildRefresh />
        {/* "Vibe is open on my screen": while signed in and on screen, checks
            in with /api/me/heartbeat at most once every four minutes per tab,
            from any page. Feeds "active now" and the founders' day and week
            totals (src/lib/usage/touch.ts). Renders nothing; does nothing
            signed out or inside a frame. */}
        <ActivityTouch />
        {/* The push ask at the right moments (Dec 9, 2026): renders nothing
            until a join or a Going sends its event, then one card over the
            page (src/components/push/PushAsk.tsx). Never on a page load.
            Also the computer's ask right after onboarding (Dec 11): the
            onboarding frame sends its event and this draws it over the frame
            (src/components/push/OnboardedAsk.tsx). */}
        <PushMomentHost />
      </body>
    </html>
  );
}