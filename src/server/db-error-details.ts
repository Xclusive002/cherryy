export interface SafeDatabaseErrorDetails {
  databaseCode?: string
  databaseTable?: string
  databaseColumn?: string
  databaseConstraint?: string
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : null
}

function safeIdentifier(value: unknown): string | undefined {
  return typeof value === 'string' && /^[a-zA-Z0-9_.-]{1,80}$/.test(value) ? value : undefined
}

export function getSafeDatabaseErrorDetails(error: unknown): SafeDatabaseErrorDetails {
  const details: SafeDatabaseErrorDetails = {}
  const visited = new Set<object>()
  let current: unknown = error

  for (let depth = 0; depth < 3; depth += 1) {
    const record = asRecord(current)
    if (!record || visited.has(record)) break
    visited.add(record)

    const code = safeIdentifier(record.code)
    const table = safeIdentifier(record.table_name ?? record.table)
    const column = safeIdentifier(record.column_name ?? record.column)
    const constraint = safeIdentifier(record.constraint_name ?? record.constraint)
    if (!details.databaseCode && code) details.databaseCode = code
    if (!details.databaseTable && table) details.databaseTable = table
    if (!details.databaseColumn && column) details.databaseColumn = column
    if (!details.databaseConstraint && constraint) details.databaseConstraint = constraint
    current = record.cause
  }

  return details
}
