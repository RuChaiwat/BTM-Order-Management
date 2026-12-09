import type { MetadataRoute } from 'next'

/** PWA manifest -- lets Chrome/Edge/Android show the Beautrium logo (not a generic page
 * screenshot) when "Add to Home screen" is used, e.g. on a warehouse Handheld, and opens
 * standalone (no browser address bar) once added. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Beautrium OMS',
    short_name: 'Beautrium',
    description: 'Order Consolidation + Order Picking Productivity',
    start_url: '/',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#D6011B',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
  }
}
