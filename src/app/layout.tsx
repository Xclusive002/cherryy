import type { Metadata, Viewport } from 'next'
import { Fraunces, Instrument_Sans } from 'next/font/google'
import Telemetry from '../components/Telemetry'
import './globals.css'

const fraunces = Fraunces({
  variable: '--font-fraunces',
  subsets: ['latin'],
  style: ['normal', 'italic'],
  axes: ['SOFT', 'WONK'],
  display: 'swap',
})

const instrumentSans = Instrument_Sans({
  variable: '--font-instrument-sans',
  subsets: ['latin'],
  style: ['normal', 'italic'],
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
