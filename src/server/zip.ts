export interface ExportZipEntry {
  name: string
  data: Uint8Array
}

const encoder = new TextEncoder()

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of data) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
    }
  }
  return (crc ^ 0xffffffff) >>> 0
}

function u16(value: number): Uint8Array {
  const bytes = new Uint8Array(2)
  new DataView(bytes.buffer).setUint16(0, value, true)
  return bytes
}

function u32(value: number): Uint8Array {
  const bytes = new Uint8Array(4)
  new DataView(bytes.buffer).setUint32(0, value, true)
  return bytes
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const length = parts.reduce((total, part) => total + part.length, 0)
  const output = new Uint8Array(length)
  let offset = 0
  for (const part of parts) {
    output.set(part, offset)
    offset += part.length
  }
  return output
}

export function createZip(entries: readonly ExportZipEntry[]): Uint8Array {
  if (entries.length > 100) throw new Error('An export archive cannot contain more than 100 files.')
  const localRecords: Uint8Array[] = []
  const centralRecords: Uint8Array[] = []
  let localOffset = 0

  for (const entry of entries) {
    const filename = encoder.encode(entry.name)
    if (filename.length > 255) throw new Error('An export file name is too long.')
    const checksum = crc32(entry.data)
    const localHeader = concat([
      u32(0x04034b50),
      u16(20),
      u16(0x0800),
      u16(0),
      u16(0),
      u16(0),
      u32(checksum),
      u32(entry.data.length),
      u32(entry.data.length),
      u16(filename.length),
      u16(0),
      filename,
    ])
    const localRecord = concat([localHeader, entry.data])
    localRecords.push(localRecord)
    centralRecords.push(
      concat([
        u32(0x02014b50),
        u16(20),
        u16(20),
        u16(0x0800),
        u16(0),
        u16(0),
        u16(0),
        u32(checksum),
        u32(entry.data.length),
        u32(entry.data.length),
        u16(filename.length),
        u16(0),
        u16(0),
        u16(0),
        u16(0),
        u32(0),
        u32(localOffset),
        filename,
      ]),
    )
    localOffset += localRecord.length
  }

  const centralDirectory = concat(centralRecords)
  const end = concat([
    u32(0x06054b50),
    u16(0),
    u16(0),
    u16(entries.length),
    u16(entries.length),
    u32(centralDirectory.length),
    u32(localOffset),
    u16(0),
  ])
  return concat([...localRecords, centralDirectory, end])
}
