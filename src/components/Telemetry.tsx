'use client'

import { Analytics, type BeforeSendEvent as AnalyticsEvent } from '@vercel/analytics/next'
import { SpeedInsights } from '@vercel/speed-insights/next'
import { sanitizeTelemetryPath, sanitizeTelemetryUrl } from '../shared/telemetry'

type SpeedBeforeSend = NonNullable<Parameters<typeof SpeedInsights>[0]['beforeSend']>
type SpeedEvent = Parameters<SpeedBeforeSend>[0]

function sanitizeAnalyticsEvent(event: AnalyticsEvent): AnalyticsEvent {
  return { ...event, url: sanitizeTelemetryUrl(event.url, window.location.origin) }
}

function sanitizeSpeedEvent(event: SpeedEvent): SpeedEvent {
  return {
    ...event,
    url: sanitizeTelemetryUrl(event.url, window.location.origin),
    ...(event.route ? { route: sanitizeTelemetryPath(event.route) } : {}),
  }
}

export default function Telemetry() {
  return (
    <>
      <Analytics beforeSend={sanitizeAnalyticsEvent} />
      <SpeedInsights beforeSend={sanitizeSpeedEvent} />
    </>
  )
}
