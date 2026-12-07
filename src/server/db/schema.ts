import { sql } from 'drizzle-orm'
import {
  customType,
  check,
  date,
  doublePrecision,
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core'

export const distanceUnitEnum = pgEnum('distance_unit', ['km', 'mi'])
export const intentEnum = pgEnum('intent', ['tonight', 'this_week', 'flexible', 'ongoing_casual'])
export const visibilityEnum = pgEnum('visibility', ['everyone', 'liked_only', 'hidden'])
export const profileStatusEnum = pgEnum('profile_status', [
  'pending',
  'active',
  'inactive',
  'banned',
])
export const moderationStatusEnum = pgEnum('moderation_status', ['pending', 'approved', 'rejected'])
export const reelMediaTypeEnum = pgEnum('reel_media_type', ['photo', 'video'])
export const reelNotificationTypeEnum = pgEnum('reel_notification_type', ['like', 'comment'])
export const swipeActionEnum = pgEnum('swipe_action', ['like', 'pass', 'super'])
export const accountDeletionStatusEnum = pgEnum('account_deletion_status', [
  'queued',
  'processing',
  'failed',
  'completed',
])
export const reportReasonEnum = pgEnum('report_reason', [
  'underage',
  'harassment',
  'fake_profile',
  'scam',
  'explicit_content',
  'other',
])
export const reportStatusEnum = pgEnum('report_status', ['open', 'actioned', 'dismissed'])

const geographyPoint = customType<{ data: string; driverData: string }>({
  dataType: () => 'extensions.geography(Point,4326)',
})
const authUsers = pgSchema('auth').table('users', { id: uuid('id') })

export type DistanceUnit = (typeof distanceUnitEnum.enumValues)[number]
export type Intent = (typeof intentEnum.enumValues)[number]
export type Visibility = (typeof visibilityEnum.enumValues)[number]
export type ModerationStatus = (typeof moderationStatusEnum.enumValues)[number]
export type SwipeAction = (typeof swipeActionEnum.enumValues)[number]
export type ReportReason = (typeof reportReasonEnum.enumValues)[number]
export type ReportStatus = (typeof reportStatusEnum.enumValues)[number]

export const countries = pgTable(
  'countries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    iso2: varchar('iso2', { length: 2 }).notNull().unique(),
    name: text('name').notNull(),
    phoneCode: text('phone_code'),
    defaultDistanceUnit: distanceUnitEnum('default_distance_unit').notNull().default('km'),
    currency: varchar('currency', { length: 3 }),
  },
  (table) => [index('countries_name_idx').on(table.name)],
)

export const states = pgTable(
  'states',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    countryId: uuid('country_id')
      .notNull()
      .references(() => countries.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    code: text('code'),
    lat: doublePrecision('lat'),
    lng: doublePrecision('lng'),
  },
  (table) => [
    index('states_country_id_idx').on(table.countryId),
    index('states_country_name_idx').on(table.countryId, table.name),
  ],
)

export const cities = pgTable(
  'cities',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    stateId: uuid('state_id').references(() => states.id, { onDelete: 'set null' }),
    countryId: uuid('country_id')
      .notNull()
      .references(() => countries.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    lat: doublePrecision('lat'),
    lng: doublePrecision('lng'),
    geog: geographyPoint('geog'),
    timezone: text('timezone'),
    population: integer('population'),
  },
  (table) => [
    index('cities_state_id_idx').on(table.stateId),
    index('cities_country_id_idx').on(table.countryId),
    index('cities_state_name_idx').on(table.stateId, table.name),
    index('cities_country_name_idx').on(table.countryId, table.name),
    index('cities_geog_gist_idx').using('gist', table.geog),
  ],
)

export const profiles = pgTable(
  'profiles',
  {
    id: uuid('id')
      .primaryKey()
      .references(() => authUsers.id, { onDelete: 'cascade' }),
    publicId: uuid('public_id').notNull().defaultRandom().unique(),
    status: profileStatusEnum('status').notNull().default('pending'),
    displayName: varchar('display_name', { length: 80 }),
    dateOfBirth: date('date_of_birth'),
    emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true, mode: 'date' }),
    gender: text('gender'),
    bio: varchar('bio', { length: 500 }),
    languageCodes: text('language_codes')
      .array()
      .notNull()
      .default(sql`ARRAY[]::text[]`),
    verifiedPhotoAt: timestamp('verified_photo_at', { withTimezone: true, mode: 'date' }),
    countryCode: varchar('country_code', { length: 2 }).references(() => countries.iso2, {
      onDelete: 'restrict',
    }),
    stateId: uuid('state_id').references(() => states.id, { onDelete: 'set null' }),
    cityId: uuid('city_id').references(() => cities.id, { onDelete: 'set null' }),
    geog: geographyPoint('geog'),
    timezone: text('timezone'),
    distanceUnit: distanceUnitEnum('distance_unit').notNull().default('km'),
    onboardingStep: integer('onboarding_step').notNull().default(0),
    onboardingDoneAt: timestamp('onboarding_done_at', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    index('profiles_status_onboarding_idx').on(table.status, table.onboardingDoneAt),
    index('profiles_country_code_idx').on(table.countryCode),
    index('profiles_state_id_idx').on(table.stateId),
    index('profiles_city_id_idx').on(table.cityId),
    index('profiles_geog_gist_idx').using('gist', table.geog),
  ],
)

export const preferences = pgTable(
  'preferences',
  {
    profileId: uuid('profile_id')
      .primaryKey()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    seekingGenders: text('seeking_genders')
      .array()
      .notNull()
      .default(sql`ARRAY[]::text[]`),
    ageMin: integer('age_min').notNull().default(18),
    ageMax: integer('age_max').notNull().default(99),
    maxDistanceKm: integer('max_distance_km').notNull().default(50),
    sameCountryOnly: boolean('same_country_only').notNull().default(false),
    intent: intentEnum('intent').notNull().default('flexible'),
    intentNote: varchar('intent_note', { length: 240 }),
    availabilityMask: integer('availability_mask').notNull().default(0),
    canHost: boolean('can_host'),
    vibeTags: text('vibe_tags')
      .array()
      .notNull()
      .default(sql`ARRAY[]::text[]`),
    dealbreakers: text('dealbreakers')
      .array()
      .notNull()
      .default(sql`ARRAY[]::text[]`),
    visibility: visibilityEnum('visibility').notNull().default('everyone'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    index('preferences_visibility_intent_idx').on(table.visibility, table.intent),
    index('preferences_age_range_idx').on(table.ageMin, table.ageMax),
    index('preferences_seeking_genders_gin_idx').using('gin', table.seekingGenders),
    index('preferences_vibe_tags_gin_idx').using('gin', table.vibeTags),
    index('preferences_dealbreakers_gin_idx').using('gin', table.dealbreakers),
  ],
)

export const photos = pgTable(
  'photos',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    storageKey: text('storage_key').notNull(),
    position: integer('position').notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    moderationStatus: moderationStatusEnum('moderation_status').notNull().default('pending'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('photos_user_position_unique').on(table.userId, table.position),
    index('photos_user_id_idx').on(table.userId),
    index('photos_moderation_queue_idx').on(table.moderationStatus, table.createdAt),
  ],
)

export const reelUploads = pgTable(
  'reel_uploads',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    storageKey: text('storage_key').notNull().unique(),
    mediaType: reelMediaTypeEnum('media_type').notNull(),
    contentType: text('content_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }).notNull(),
    completedAt: timestamp('completed_at', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    index('reel_uploads_user_created_idx').on(table.userId, table.createdAt),
    index('reel_uploads_expiry_idx').on(table.expiresAt),
    check('reel_uploads_size_check', sql`${table.sizeBytes} BETWEEN 1 AND 52428800`),
  ],
)

export const reelPosts = pgTable(
  'reel_posts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    creatorId: uuid('creator_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    mediaType: reelMediaTypeEnum('media_type').notNull(),
    storageKey: text('storage_key').notNull(),
    thumbnailStorageKey: text('thumbnail_storage_key'),
    contentType: text('content_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    durationMs: integer('duration_ms'),
    caption: varchar('caption', { length: 300 }).notNull().default(''),
    contentPolicyAcceptedAt: timestamp('content_policy_accepted_at', {
      withTimezone: true,
      mode: 'date',
    })
      .notNull()
      .defaultNow(),
    moderationStatus: moderationStatusEnum('moderation_status').notNull().default('pending'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    removedAt: timestamp('removed_at', { withTimezone: true, mode: 'date' }),
  },
  (table) => [
    index('reel_posts_feed_idx').on(table.moderationStatus, table.createdAt.desc()),
    index('reel_posts_creator_created_idx').on(table.creatorId, table.createdAt.desc()),
    check('reel_posts_size_check', sql`${table.sizeBytes} BETWEEN 1 AND 52428800`),
    check(
      'reel_posts_duration_check',
      sql`(${table.mediaType} = 'photo' AND ${table.durationMs} IS NULL)
          OR (${table.mediaType} = 'video' AND ${table.durationMs} BETWEEN 1 AND 40000)`,
    ),
  ],
)

export const reelLikes = pgTable(
  'reel_likes',
  {
    postId: uuid('post_id')
      .notNull()
      .references(() => reelPosts.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.postId, table.userId] }),
    index('reel_likes_user_created_idx').on(table.userId, table.createdAt),
  ],
)

export const reelComments = pgTable(
  'reel_comments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    postId: uuid('post_id')
      .notNull()
      .references(() => reelPosts.id, { onDelete: 'cascade' }),
    authorId: uuid('author_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    body: varchar('body', { length: 500 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    removedAt: timestamp('removed_at', { withTimezone: true, mode: 'date' }),
  },
  (table) => [
    index('reel_comments_post_created_idx').on(table.postId, table.createdAt),
    index('reel_comments_author_created_idx').on(table.authorId, table.createdAt),
  ],
)

export const swipes = pgTable(
  'swipes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    actorId: uuid('actor_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    targetId: uuid('target_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    action: swipeActionEnum('action').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('swipes_actor_target_unique').on(table.actorId, table.targetId),
    index('swipes_actor_created_idx').on(table.actorId, table.createdAt),
    index('swipes_target_created_idx').on(table.targetId, table.createdAt),
  ],
)

export const matches = pgTable(
  'matches',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userA: uuid('user_a')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    userB: uuid('user_b')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    unmatchedAt: timestamp('unmatched_at', { withTimezone: true, mode: 'date' }),
  },
  (table) => [
    uniqueIndex('matches_user_pair_unique').on(table.userA, table.userB),
    index('matches_user_a_created_idx').on(table.userA, table.createdAt),
    index('matches_user_b_created_idx').on(table.userB, table.createdAt),
    check('matches_user_order_check', sql`${table.userA} < ${table.userB}`),
  ],
)

export const messages = pgTable(
  'messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    matchId: uuid('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    senderId: uuid('sender_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    body: varchar('body', { length: 2000 }).notNull(),
    clientId: uuid('client_id'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    deliveredAt: timestamp('delivered_at', { withTimezone: true, mode: 'date' }),
    readAt: timestamp('read_at', { withTimezone: true, mode: 'date' }),
  },
  (table) => [
    index('messages_match_id_idx').on(table.matchId),
    index('messages_sender_id_idx').on(table.senderId),
    index('messages_match_created_idx').on(table.matchId, table.createdAt),
    index('messages_match_read_idx').on(table.matchId, table.readAt),
    uniqueIndex('messages_sender_client_unique').on(table.matchId, table.senderId, table.clientId),
  ],
)

export const blocks = pgTable(
  'blocks',
  {
    blockerId: uuid('blocker_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    blockedId: uuid('blocked_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.blockerId, table.blockedId] }),
    index('blocks_blocked_id_idx').on(table.blockedId),
    check('blocks_not_self_check', sql`${table.blockerId} <> ${table.blockedId}`),
  ],
)

export const reports = pgTable(
  'reports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    reporterId: uuid('reporter_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    targetId: uuid('target_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    reelPostId: uuid('reel_post_id').references(() => reelPosts.id, { onDelete: 'set null' }),
    matchId: uuid('match_id').references(() => matches.id, { onDelete: 'set null' }),
    reason: reportReasonEnum('reason').notNull(),
    details: varchar('details', { length: 2000 }),
    status: reportStatusEnum('status').notNull().default('open'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true, mode: 'date' }),
  },
  (table) => [
    index('reports_reporter_id_idx').on(table.reporterId),
    index('reports_target_id_idx').on(table.targetId),
    index('reports_match_id_idx').on(table.matchId),
    index('reports_status_created_idx').on(table.status, table.createdAt),
    index('reports_underage_open_target_idx')
      .on(table.targetId)
      .where(sql`${table.status} = 'open' AND ${table.reason} = 'underage'`),
  ],
)

export const reelNotifications = pgTable(
  'reel_notifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    recipientId: uuid('recipient_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    actorId: uuid('actor_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    type: reelNotificationTypeEnum('type').notNull(),
    postId: uuid('post_id').references(() => reelPosts.id, { onDelete: 'set null' }),
    commentId: uuid('comment_id').references(() => reelComments.id, { onDelete: 'set null' }),
    readAt: timestamp('read_at', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    index('reel_notifications_recipient_created_idx').on(table.recipientId, table.createdAt.desc()),
    index('reel_notifications_unread_idx')
      .on(table.recipientId, table.createdAt.desc())
      .where(sql`${table.readAt} IS NULL`),
  ],
)

export const feedQueue = pgTable(
  'feed_queue',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    candidateId: uuid('candidate_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    score: doublePrecision('score').notNull(),
    reasons: text('reasons')
      .array()
      .notNull()
      .default(sql`ARRAY[]::text[]`),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.candidateId] }),
    index('feed_queue_candidate_id_idx').on(table.candidateId),
    index('feed_queue_user_score_idx').on(table.userId, table.score),
  ],
)

export const userSignals = pgTable('user_signals', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => profiles.id, { onDelete: 'cascade' }),
  prefVector: jsonb('pref_vector')
    .$type<Record<string, number> | number[]>()
    .notNull()
    .default(sql`'[]'::jsonb`),
  impressionsToday: integer('impressions_today').notNull().default(0),
  impressionsDay: date('impressions_day').notNull(),
  likesSentToday: integer('likes_sent_today').notNull().default(0),
  responseRate: doublePrecision('response_rate').notNull().default(0),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  decayedAt: timestamp('decayed_at', { withTimezone: true, mode: 'date' }),
})

export const accountDeletionRequests = pgTable(
  'account_deletion_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id'),
    status: accountDeletionStatusEnum('status').notNull().default('queued'),
    attempts: integer('attempts').notNull().default(0),
    requestedAt: timestamp('requested_at', { withTimezone: true, mode: 'date' })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    completedAt: timestamp('completed_at', { withTimezone: true, mode: 'date' }),
  },
  (table) => [
    index('account_deletion_status_requested_idx').on(table.status, table.requestedAt),
    uniqueIndex('account_deletion_active_user_idx')
      .on(table.userId)
      .where(sql`${table.status} IN ('queued', 'processing', 'failed')`),
  ],
)

export const cronJobState = pgTable('cron_job_state', {
  jobName: varchar('job_name', { length: 80 }).primaryKey(),
  cursorUserId: uuid('cursor_user_id').references(() => profiles.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
})

export const auditLog = pgTable(
  'audit_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    actorId: uuid('actor_id').references(() => profiles.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    targetId: uuid('target_id'),
    details: text('details').notNull().default('{}'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    index('audit_log_actor_created_idx').on(table.actorId, table.createdAt),
    index('audit_log_target_created_idx').on(table.targetId, table.createdAt),
    index('audit_log_action_created_idx').on(table.action, table.createdAt),
  ],
)

export const travelLocations = pgTable(
  'travel_locations',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    cityId: uuid('city_id')
      .notNull()
      .references(() => cities.id, { onDelete: 'cascade' }),
    countryId: uuid('country_id')
      .notNull()
      .references(() => countries.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }).notNull(),
  },
  (table) => [
    index('travel_locations_city_id_idx').on(table.cityId),
    index('travel_locations_country_id_idx').on(table.countryId),
    index('travel_locations_expires_at_idx').on(table.expiresAt),
  ],
)

export const emailVerificationTokens = pgTable(
  'email_verification_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => authUsers.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    index('email_verification_tokens_user_created_idx').on(table.userId, table.createdAt),
    index('email_verification_tokens_expires_idx').on(table.expiresAt),
  ],
)

export { check }
