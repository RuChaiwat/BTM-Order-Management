import type { MetadataRoute } from 'next'

/** PWA manifest -- lets Chrome/Edge/Android show the Beautrium logo (not a generic page
 * screenshot) when "Add to Home screen" is used, and opens standalone (no browser address bar)
 * once added.
 *
 * start_url/scope are hardcoded to /handheld rather than left to default to "whichever page you
 * installed from": that default is what the Web App Manifest spec says, but iOS Safari doesn't
 * reliably honor it -- in testing, an installed icon opened '/' (which requires login) regardless
 * of having been added from /handheld (intentionally public, no login -- see middleware.ts).
 * /handheld is also the only real "Add to Home Screen" use case this app has (a shared warehouse
 * Handheld's one shortcut) -- office users sign in from a desktop browser, not a home-screen icon
 * -- so hardcoding it loses nothing and removes the iOS ambiguity entirely. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Beautrium OMS',
    short_name: 'Beautrium',
    description: 'Order Consolidation + Order Picking Productivity',
    start_url: '/handheld',
    scope: '/handheld',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#D6011B',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
  }
}
