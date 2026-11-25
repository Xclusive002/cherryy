export interface Env {
  DB: D1Database
  MEDIA: R2Bucket
  IMAGES: ImagesBinding
  CACHE: KVNamespace
  CHAT_ROOM: DurableObjectNamespace
  CHERRY_JOBS: Queue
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
}
