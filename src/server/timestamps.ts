function toDate(value: Date | string): Date {
  const date = value instanceof Date ? value : new Date(value)
  if (!Number.isFinite(date.getTime())) {
    throw new TypeError('A database timestamp is invalid.')
  }
  return date
}

export function toEpochSeconds(value: Date | string): number {
  return Math.floor(toDate(value).getTime() / 1000)
}

export function toIsoTimestamp(value: Date | string): string {
  return toDate(value).toISOString()
}
