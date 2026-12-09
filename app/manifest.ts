import type { MetadataRoute } from 'next'

/** PWA manifest -- lets Chrome/Edge/Android show the Beautrium logo (not a generic page
 * screenshot) when "Add to Home screen" is used, e.g. on a warehouse Handheld, and opens
 * standalone (no browser address bar) once added.
 *
 * start_url is deliberately omitted: this one manifest is shared by every page, and a fixed
 * start_url ('/') would send an installed shortcut there regardless of which page it was actually
 * installed from -- breaking exactly the case this exists for, since /handheld is intentionally
 * public (no login, see middleware.ts) but '/' is not. Per the Web App Manifest spec, an absent
 * start_url defaults to the URL of the page the manifest was linked from, so installing from
 * /handheld opens /handheld (no login), installing from any other page opens that page (login
 * gate applies as normal). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Beautrium OMS',
    short_name: 'Beautrium',
    description: 'Order Consolidation + Order Picking Productivity',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#D6011B',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
  }
}
