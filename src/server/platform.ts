import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { Redis } from '@upstash/redis'
import postgres, { type Sql } from 'postgres'
import sharp from 'sharp'
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import * as schema from './db/legacy-schema'
import { getServerEnv } from '../env'

export interface SqlResult<T = unknown> {
  results: T[]
  success: true
  meta: { changes: number }
}

export interface SqlStatement {
  bind(...values: postgres.ParameterOrJSON<never>[]): SqlStatement
  first<T = Record<string, unknown>>(): Promise<T | null>
  all<T = Record<string, unknown>>(): Promise<SqlResult<T>>
  run(): Promise<SqlResult>
}

export interface Database {
  prepare(query: string): SqlStatement
  batch<T extends SqlStatement[]>(statements: [...T]): Promise<{ [K in keyof T]: SqlResult }>
}

type PgExecutor = Pick<Sql, 'unsafe'>

function postgresPlaceholders(query: string): string {
  let index = 0
  let inSingleQuote = false
  let inDoubleQuote = false
  let output = ''
  for (let cursor = 0; cursor < query.length; cursor += 1) {
    const character = query[cursor]
    if (character === "'" && !inDoubleQuote) {
      if (inSingleQuote && query[cursor + 1] === "'") {
        output += "''"
        cursor += 1
        continue
      }
      inSingleQuote = !inSingleQuote
    } else if (character === '"' && !inSingleQuote) {
      inDoubleQuote = !inDoubleQuote
    } else if (character === '?' && !inSingleQuote && !inDoubleQuote) {
      index += 1
      output += `$${index}`
      continue
    }
    output += character
  }
  return output
}

class PostgresStatement implements SqlStatement {
  private values: postgres.ParameterOrJSON<never>[] = []

  constructor(
    private readonly executor: PgExecutor,
    private readonly query: string,
  ) {}

  bind(...values: postgres.ParameterOrJSON<never>[]): SqlStatement {
    this.values = values
    return this
  }

  async first<T>(): Promise<T | null> {
    const rows = await this.executor.unsafe<T[]>(postgresPlaceholders(this.query), this.values)
    return rows[0] ?? null
  }

  async all<T>(): Promise<SqlResult<T>> {
    const rows = await this.executor.unsafe<T[]>(postgresPlaceholders(this.query), this.values)
    return { results: rows, success: true, meta: { changes: rows.count } }
  }

  async run(): Promise<SqlResult> {
    const rows = await this.executor.unsafe(postgresPlaceholders(this.query), this.values)
    return { results: [], success: true, meta: { changes: rows.count } }
  }

  async executeOn(executor: PgExecutor): Promise<SqlResult> {
    const rows = await executor.unsafe(postgresPlaceholders(this.query), this.values)
    return { results: [...rows], success: true, meta: { changes: rows.count } }
  }
}

export class PostgresDatabase implements Database {
  constructor(private readonly client: Sql) {}

  prepare(query: string): SqlStatement {
    return new PostgresStatement(this.client, query)
  }

  async batch<T extends SqlStatement[]>(
    statements: [...T],
  ): Promise<{ [K in keyof T]: SqlResult }> {
    return this.client.begin(async (transaction) => {
      const results: SqlResult[] = []
      for (const statement of statements) {
        if (!(statement instanceof PostgresStatement)) {
          throw new Error('The database batch contains a statement from an unsupported driver.')
        }
        results.push(await statement.executeOn(transaction))
      }
      return results as { [K in keyof T]: SqlResult }
    })
  }
}

interface StoredObject {
  body: ReadableStream<Uint8Array>
  httpMetadata?: { contentType?: string; cacheControl?: string }
  arrayBuffer(): Promise<ArrayBuffer>
}

interface StorageListOptions {
  prefix?: string
  cursor?: string
  limit?: number
}

interface StorageListResult {
  objects: Array<{ key: string }>
  truncated: boolean
  cursor?: string
}

export interface ObjectStorage {
  get(key: string): Promise<StoredObject | null>
  put(
    key: string,
    value: ArrayBuffer | ArrayBufferView | Blob | string,
    options?: { httpMetadata?: { contentType?: string; cacheControl?: string } },
  ): Promise<void>
  delete(keys: string | string[]): Promise<void>
  list(options?: StorageListOptions): Promise<StorageListResult>
}

function toUint8Array(value: ArrayBuffer | ArrayBufferView | Blob | string): Promise<Uint8Array> {
  if (typeof value === 'string') return Promise.resolve(new TextEncoder().encode(value))
  if (value instanceof Blob) return value.arrayBuffer().then((buffer) => new Uint8Array(buffer))
  if (value instanceof ArrayBuffer) return Promise.resolve(new Uint8Array(value))
  return Promise.resolve(new Uint8Array(value.buffer, value.byteOffset, value.byteLength))
}

class SupabaseBucketAdapter implements ObjectStorage {
  constructor(
    private readonly client: SupabaseClient,
    private readonly bucket: string,
  ) {}

  async get(key: string): Promise<StoredObject | null> {
    const { data, error } = await this.client.storage.from(this.bucket).download(key)
    if (error) {
      if (error.message.toLowerCase().includes('not found')) return null
      throw new Error(`Private media download failed: ${error.message}`)
    }
    const bytes = new Uint8Array(await data.arrayBuffer())
    return {
      body: new Blob([bytes.slice().buffer]).stream(),
      arrayBuffer: () => Promise.resolve(bytes.slice().buffer),
    }
  }

  async put(
    key: string,
    value: ArrayBuffer | ArrayBufferView | Blob | string,
    options?: { httpMetadata?: { contentType?: string; cacheControl?: string } },
  ): Promise<void> {
    const body = await toUint8Array(value)
    const { error } = await this.client.storage.from(this.bucket).upload(key, body, {
      upsert: true,
      contentType: options?.httpMetadata?.contentType,
      cacheControl: options?.httpMetadata?.cacheControl,
    })
    if (error) throw new Error(`Private media upload failed: ${error.message}`)
  }

  async delete(keys: string | string[]): Promise<void> {
    const { error } = await this.client.storage
      .from(this.bucket)
      .remove(typeof keys === 'string' ? [keys] : keys)
    if (error) throw new Error(`Private media deletion failed: ${error.message}`)
  }

  async list(options: StorageListOptions = {}): Promise<StorageListResult> {
    const limit = options.limit ?? 1000
    const offset = Number(options.cursor ?? 0)
    if (!Number.isSafeInteger(offset) || offset < 0) {
      throw new Error('The media listing cursor is invalid.')
    }
    const prefix = options.prefix ?? ''
    const allKeys: string[] = []
    const visit = async (path: string): Promise<void> => {
      let page = 0
      while (true) {
        const { data, error } = await this.client.storage.from(this.bucket).list(path, {
          limit: 1000,
          offset: page * 1000,
          sortBy: { column: 'name', order: 'asc' },
        })
        if (error) throw new Error(`Private media listing failed: ${error.message}`)
        for (const entry of data ?? []) {
          const key = path ? `${path}/${entry.name}` : entry.name
          if (entry.id === null) await visit(key)
          else if (key.startsWith(prefix)) allKeys.push(key)
        }
        if ((data?.length ?? 0) < 1000) return
        page += 1
      }
    }
    await visit('')
    allKeys.sort()
    const objects = allKeys.slice(offset, offset + limit).map((key) => ({ key }))
    const truncated = offset + objects.length < allKeys.length
    return {
      objects,
      truncated,
      cursor: truncated ? String(offset + objects.length) : undefined,
    }
  }
}

export interface CacheStore {
  get(key: string): Promise<string | null>
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>
  delete(key: string): Promise<void>
}

class RedisKvAdapter implements CacheStore {
  constructor(private readonly redis: Redis) {}

  async get(key: string): Promise<string | null> {
    return this.redis.get<string>(key)
  }

  async put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void> {
    const ttl = options?.expirationTtl
    if (ttl) await this.redis.set(key, value, { ex: ttl })
    else await this.redis.set(key, value)
  }

  async delete(key: string): Promise<void> {
    await this.redis.del(key)
  }
}

export interface Queue {
  send(body: unknown): Promise<void>
}

class SupabaseQueueAdapter implements Queue {
  constructor(private readonly client: Sql) {}

  async send(body: unknown): Promise<void> {
    await this.client`select pgmq.send('cherry_jobs', ${JSON.stringify(body)}::jsonb)`
  }
}

export interface RealtimeRoom {
  fetch(request: RequestInfo | URL, init?: RequestInit): Promise<Response>
}

export interface RealtimeRoomProvider {
  forMatch(matchId: string): RealtimeRoom
}

class RealtimeRoomAdapter implements RealtimeRoom {
  constructor(
    private readonly supabase: SupabaseClient,
    private readonly matchId: string,
  ) {}

  async fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const request = new Request(input, init)
    const path = new URL(request.url).pathname
    if (path === '/_internal/presence') {
      return Response.json({ users: [] })
    }
    const event =
      path === '/_internal/close'
        ? 'conversation_closed'
        : path === '/_internal/read'
          ? 'read_receipt'
          : path === '/_internal/purge'
            ? 'conversation_purged'
            : null
    if (!event) return new Response('Not found', { status: 404 })
    const payload = await request.json().catch(() => ({}))
    const channel = this.supabase.channel(`match:${this.matchId}`, {
      config: { private: true },
    })
    try {
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Realtime channel timed out.')), 5000)
        channel.subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            clearTimeout(timeout)
            resolve()
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            clearTimeout(timeout)
            reject(new Error(`Realtime channel failed: ${status}`))
          }
        })
      })
      const result = await channel.send({ type: 'broadcast', event, payload })
      if (result !== 'ok') throw new Error(`Realtime broadcast failed: ${result}`)
      return Response.json({ ok: true })
    } finally {
      await this.supabase.removeChannel(channel)
    }
  }
}

class SupabaseRealtimeRooms implements RealtimeRoomProvider {
  constructor(private readonly supabase: SupabaseClient) {}

  forMatch(matchId: string): RealtimeRoom {
    return new RealtimeRoomAdapter(this.supabase, matchId)
  }
}

export interface ImageMetadata {
  width: number
  height: number
  format: string
}

export class ImageProcessor {
  async info(bytes: Uint8Array): Promise<ImageMetadata> {
    const metadata = await sharp(bytes, { limitInputPixels: 40_000_000 }).metadata()
    if (!metadata.width || !metadata.height || !metadata.format) {
      throw new Error('The image metadata is incomplete.')
    }
    return {
      width: metadata.width,
      height: metadata.height,
      format: metadata.format === 'jpeg' ? 'image/jpeg' : `image/${metadata.format}`,
    }
  }

  async normalize(
    bytes: Uint8Array,
    options: { width: number; height: number; fit: 'inside' | 'cover'; quality: number },
  ): Promise<Uint8Array> {
    const result = await sharp(bytes, { limitInputPixels: 40_000_000 })
      .rotate()
      .resize(options.width, options.height, {
        fit: options.fit,
        withoutEnlargement: options.fit === 'inside',
      })
      .webp({ quality: options.quality })
      .toBuffer()
    return new Uint8Array(result)
  }
}

export interface Env {
  DB: Database
  PG: Sql
  DRIZZLE: PostgresJsDatabase<typeof schema>
  STORAGE: ObjectStorage
  IMAGES: ImageProcessor
  CACHE: CacheStore
  REALTIME: RealtimeRoomProvider
  CHERRY_JOBS: Queue
  SUPABASE: SupabaseClient
  GOOGLE_CLIENT_ID?: string
  GOOGLE_CLIENT_SECRET?: string
  SESSION_SECRET?: string
  APP_URL?: string
  ADMIN_EMAILS?: string
  RESEND_API_KEY?: string
  EMAIL_FROM?: string
  TURNSTILE_SECRET?: string
  TURNSTILE_SITE_KEY?: string
  BLOCKED_COUNTRIES?: string
  BLOCKED_COUNTRY_NOTICES?: string
  CRON_SECRET?: string
}

let runtime: Env | undefined
let pgClient: Sql | undefined

export function getEnv(): Env {
  if (runtime) return runtime

  const config = getServerEnv()
  pgClient ??= postgres(config.DATABASE_URL, { max: 1, prepare: false })
  const supabase = createClient(config.NEXT_PUBLIC_SUPABASE_URL, config.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const redis = new Redis({
    url: config.UPSTASH_REDIS_REST_URL,
    token: config.UPSTASH_REDIS_REST_TOKEN,
  })
  runtime = {
    DB: new PostgresDatabase(pgClient),
    PG: pgClient,
    DRIZZLE: drizzle(pgClient, { schema }),
    STORAGE: new SupabaseBucketAdapter(supabase, 'cherry-media'),
    IMAGES: new ImageProcessor(),
    CACHE: new RedisKvAdapter(redis),
    REALTIME: new SupabaseRealtimeRooms(supabase),
    CHERRY_JOBS: new SupabaseQueueAdapter(pgClient),
    SUPABASE: supabase,
    GOOGLE_CLIENT_ID: config.GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: config.GOOGLE_CLIENT_SECRET,
    SESSION_SECRET: config.SESSION_SECRET,
    APP_URL: config.NEXT_PUBLIC_APP_URL,
    ADMIN_EMAILS: config.ADMIN_EMAILS,
    RESEND_API_KEY: config.RESEND_API_KEY,
    EMAIL_FROM: config.EMAIL_FROM,
    TURNSTILE_SECRET: config.TURNSTILE_SECRET,
    TURNSTILE_SITE_KEY: config.NEXT_PUBLIC_TURNSTILE_SITE_KEY,
    BLOCKED_COUNTRIES: config.BLOCKED_COUNTRIES,
    BLOCKED_COUNTRY_NOTICES: config.BLOCKED_COUNTRY_NOTICES,
    CRON_SECRET: config.CRON_SECRET,
  }
  return runtime
}

export function resetRuntimeForTests(): void {
  runtime = undefined
  pgClient = undefined
}
