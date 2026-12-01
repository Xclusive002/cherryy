const privateRoutePatterns: ReadonlyArray<readonly [RegExp, string]> = [
  [/^\/chat\/[^/]+/, '/chat/[match]'],
  [/^\/admin\/users\/[^/]+/, '/admin/users/[user]'],
  [/^\/admin\/reports\/[^/]+/, '/admin/reports/[report]'],
]

export function sanitizeTelemetryPath(value: string): string {
  const pathname = value.split(/[?#]/, 1)[0] || '/'
  let safePath = pathname
  for (const [pattern, replacement] of privateRoutePatterns) {
    safePath = safePath.replace(pattern, replacement)
  }
  return safePath
}

export function sanitizeTelemetryUrl(value: string, baseUrl = 'https://cherryy.invalid'): string {
  const url = new URL(value, baseUrl)
  return `${url.origin}${sanitizeTelemetryPath(url.pathname)}`
}
