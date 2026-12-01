import type { Metadata, Viewport } from 'next'
import { Fraunces, Instrument_Sans } from 'next/font/google'
import { Analytics, type BeforeSendEvent as AnalyticsEvent } from '@vercel/analytics/next'
import { SpeedInsights } from '@vercel/speed-insights/next'
import { sanitizeTelemetryUrl } from '../shared/telemetry'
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

type SpeedBeforeSend = NonNullable<Parameters<typeof SpeedInsights>[0]['beforeSend']>
type SpeedEvent = Parameters<SpeedBeforeSend>[0]

function sanitizeAnalyticsEvent(event: AnalyticsEvent): AnalyticsEvent {
  return { ...event, url: sanitizeTelemetryUrl(event.url) }
}

function sanitizeSpeedEvent(event: SpeedEvent): SpeedEvent {
  const url = sanitizeTelemetryUrl(event.url)
  return {
    ...event,
    url,
    ...(event.route ? { route: sanitizeTelemetryUrl(event.route) } : {}),
  }
}

export const metadata: Metadata = {
  metadataBase: new URL(appUrl),
  applicationName: 'Cherryy',
  title: {
    default: 'Cherryy',
    template: '%s | Cherryy',
  },
  description: 'Meet adults who are clear about what they want.',
  openGraph: {
    title: 'Cherryy',
    description: 'Meet adults who are clear about what they want.',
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
        <Analytics beforeSend={sanitizeAnalyticsEvent} />
        <SpeedInsights beforeSend={sanitizeSpeedEvent} />
      </body>
    </html>
  )
}
