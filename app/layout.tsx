import type { Metadata, Viewport } from 'next'
import { Noto_Sans_Thai } from 'next/font/google'
import './globals.css'

const notoSansThai = Noto_Sans_Thai({
  subsets: ['thai', 'latin'],
  weight: ['400', '500', '700'],
  variable: '--font-noto-sans-thai',
  display: 'swap',
})

export const metadata: Metadata = {
  title: 'Beautrium OMS',
  description: 'Order Consolidation + Order Picking Productivity',
  // Older/more reliably-supported iOS mechanism (pre-dates and sits alongside manifest.ts's
  // "display: standalone") for an installed icon to open full-screen without Safari's own chrome.
  appleWebApp: {
    capable: true,
    title: 'Beautrium',
    statusBarStyle: 'black-translucent',
  },
}

// Colors the browser's own chrome (Android Chrome's address/status bar, iOS Safari's top bar)
// with the brand red -- matches manifest.ts's theme_color for the installed/standalone case.
export const viewport: Viewport = {
  themeColor: '#D6011B',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={notoSansThai.variable}>
      <body>{children}</body>
    </html>
  )
}
