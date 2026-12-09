import type { Metadata, Viewport } from 'next'
import localFont from 'next/font/local'
import Telemetry from '../components/Telemetry'
import './globals.css'

const fraunces = localFont({
  src: [
    { path: './fonts/Fraunces-Latin.woff2', weight: '100 900', style: 'normal' },
    { path: './fonts/Fraunces-Latin-Italic.woff2', weight: '100 900', style: 'italic' },
  ],
  variable: '--font-fraunces',
  display: 'swap',
})

const instrumentSans = localFont({
  src: [
    { path: './fonts/InstrumentSans-Latin.woff2', weight: '400 700', style: 'normal' },
    { path: './fonts/InstrumentSans-Latin-Italic.woff2', weight: '400 700', style: 'italic' },
  ],
  variable: '--font-instrument-sans',
  display: 'swap',
})

const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000'

export const metadata: Metadata = {
  metadataBase: new URL(appUrl),
  applicationName: 'Cherryy',
  title: {
    default: 'Cherryy',
    template: '%s | Cherryy',
  },
  description:
    'An adults-only dating app made with Nigerians in mind, with clear intentions, city-led discovery, and privacy built in.',
  openGraph: {
    title: 'Cherryy',
    description:
      'An adults-only dating app made with Nigerians in mind, with clear intentions, city-led discovery, and privacy built in.',
    siteName: 'Cherryy',
    type: 'website',
    images: ['/opengraph-image'],
  },
  icons: { icon: '/icon.svg' },
}

export const viewport: Viewport = {
  themeColor: '#0E0B2B',
  width: 'device-width',
  initialScale: 1,
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${fraunces.variable} ${instrumentSans.variable}`}>
      <body>
        {children}
        <Telemetry />
      </body>
    </html>
  )
}
