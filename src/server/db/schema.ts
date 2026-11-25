import { sql } from 'drizzle-orm'
import {
  check,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  unique,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core'

export type UserStatus = 'pending' | 'active' | 'paused' | 'banned' | 'deleted'
export type DistanceUnit = 'km' | 'mi'
export type Intent = 'tonight' | 'this_week' | 'flexible' | 'ongoing_casual'
export type Visibility = 'everyone' | 'liked_only' | 'hidden'
export type ModerationStatus = 'pending' | 'approved' | 'rejected'
export type SwipeAction = 'like' | 'pass' | 'super'
export type ReportReason =
  'underage' | 'harassment' | 'fake_profile' | 'scam' | 'explicit_content' | 'other'
export type ReportStatus = 'open' | 'actioned' | 'dismissed'

export const users = sqliteTable(
  'users',
  {
    id: text('id').primaryKey(),
    googleSub: text('google_sub').notNull().unique(),
    email: text('email').notNull(),
    emailVerified: integer('email_verified', { mode: 'boolean' }).notNull().default(false),
    createdAt: integer('created_at').notNull(),
    lastActiveAt: integer('last_active_at').notNull(),
    status: text('status').$type<UserStatus>().notNull().default('pending'),
    isAdmin: integer('is_admin', { mode: 'boolean' }).notNull().default(false),
    safetyHoldAt: integer('safety_hold_at'),
    discoveryPausedAt: integer('discovery_paused_at'),
  },
  (table) => [
    check(
      'users_status_check',
      sql`${table.status} in ('pending','active','paused','banned','deleted')`,
    ),
    index('users_status_last_active_idx').on(table.status, table.lastActiveAt),
  ],
)

export const accountSettings = sqliteTable(
  'account_settings',
  {
    userId: text('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    pauseChatAllowed: integer('pause_chat_allowed', { mode: 'boolean' }).notNull().default(true),
    notifyNewMatches: integer('notify_new_matches', { mode: 'boolean' }).notNull().default(true),
    notifyNewMessages: integer('notify_new_messages', { mode: 'boolean' }).notNull().default(true),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    check('account_settings_pause_chat_check', sql`${table.pauseChatAllowed} in (0,1)`),
    check('account_settings_matches_check', sql`${table.notifyNewMatches} in (0,1)`),
    check('account_settings_messages_check', sql`${table.notifyNewMessages} in (0,1)`),
  ],
)

export const accountJobs = sqliteTable(
  'account_jobs',
  {
    id: text('id').primaryKey(),
    userId: text('user_id'),
    type: text('type').notNull(),
    status: text('status').notNull().default('queued'),
    createdAt: integer('created_at').notNull(),
    completedAt: integer('completed_at'),
    error: text('error'),
  },
  (table) => [
    check('account_jobs_type_check', sql`${table.type} in ('export','delete')`),
    check(
      'account_jobs_status_check',
      sql`${table.status} in ('queued','processing','completed','failed','cancelled')`,
    ),
    index('account_jobs_user_created_idx').on(table.userId, table.createdAt),
    index('account_jobs_status_created_idx').on(table.status, table.createdAt),
  ],
)

export const accountExports = sqliteTable(
  'account_exports',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    objectKey: text('object_key').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    createdAt: integer('created_at').notNull(),
    expiresAt: integer('expires_at').notNull(),
  },
  (table) => [
    index('account_exports_user_idx').on(table.userId),
    index('account_exports_expiry_idx').on(table.expiresAt),
  ],
)

export const sessions = sqliteTable(
  'sessions',
  {
    idHash: text('id_hash').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: integer('expires_at').notNull(),
    createdAt: integer('created_at').notNull(),
    userAgentHash: text('user_agent_hash'),
  },
  (table) => [
    index('sessions_user_id_idx').on(table.userId),
    index('sessions_user_expires_idx').on(table.userId, table.expiresAt),
  ],
)

export const countries = sqliteTable(
  'countries',
  {
    id: text('id').primaryKey(),
    iso2: text('iso2').notNull().unique(),
    name: text('name').notNull(),
    phoneCode: text('phone_code'),
    defaultDistanceUnit: text('default_distance_unit')
      .$type<DistanceUnit>()
      .notNull()
      .default('km'),
    currency: text('currency'),
  },
  (table) => [
    check('countries_distance_unit_check', sql`${table.defaultDistanceUnit} in ('km','mi')`),
  ],
)

export const states = sqliteTable(
  'states',
  {
    id: text('id').primaryKey(),
    countryId: text('country_id')
      .notNull()
      .references(() => countries.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    code: text('code'),
    lat: real('lat'),
    lng: real('lng'),
  },
  (table) => [index('states_country_name_idx').on(table.countryId, table.name)],
)

export const cities = sqliteTable(
  'cities',
  {
    id: text('id').primaryKey(),
    stateId: text('state_id').references(() => states.id, { onDelete: 'cascade' }),
    countryId: text('country_id')
      .notNull()
      .references(() => countries.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    lat: real('lat'),
    lng: real('lng'),
    timezone: text('timezone'),
    population: integer('population'),
  },
  (table) => [
    index('cities_country_name_idx').on(table.countryId, table.name),
    index('cities_state_name_idx').on(table.stateId, table.name),
    index('cities_lat_lng_idx').on(table.lat, table.lng),
  ],
)

export const travelLocations = sqliteTable(
  'travel_locations',
  {
    userId: text('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    cityId: text('city_id')
      .notNull()
      .references(() => cities.id, { onDelete: 'cascade' }),
    countryId: text('country_id')
      .notNull()
      .references(() => countries.id, { onDelete: 'cascade' }),
    createdAt: integer('created_at').notNull(),
    expiresAt: integer('expires_at').notNull(),
  },
  (table) => [
    index('travel_locations_city_idx').on(table.cityId),
    index('travel_locations_country_idx').on(table.countryId),
    index('travel_locations_expires_idx').on(table.expiresAt),
  ],
)

export const profiles = sqliteTable(
  'profiles',
  {
    userId: text('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    displayName: text('display_name').notNull(),
    dob: text('dob').notNull(),
    gender: text('gender').notNull(),
    bio: text('bio'),
    languageCodes: text('language_codes').notNull().default('[]'),
    verifiedPhotoAt: integer('verified_photo_at'),
    countryCode: text('country_code').notNull(),
    stateId: text('state_id').references(() => states.id, { onDelete: 'set null' }),
    cityId: text('city_id').references(() => cities.id, { onDelete: 'set null' }),
    latCoarse: real('lat_coarse'),
    lngCoarse: real('lng_coarse'),
    geohash6: text('geohash6'),
    timezone: text('timezone'),
    distanceUnit: text('distance_unit').$type<DistanceUnit>().notNull().default('km'),
    onboardingStep: integer('onboarding_step').notNull().default(0),
    onboardingDoneAt: integer('onboarding_done_at'),
  },
  (table) => [
    check('profiles_distance_unit_check', sql`${table.distanceUnit} in ('km','mi')`),
    index('profiles_country_state_city_idx').on(table.countryCode, table.stateId, table.cityId),
    index('profiles_geohash6_idx').on(table.geohash6),
    index('profiles_lat_lng_idx').on(table.latCoarse, table.lngCoarse),
    index('profiles_state_id_idx').on(table.stateId),
    index('profiles_city_id_idx').on(table.cityId),
  ],
)

export const onboardingDrafts = sqliteTable(
  'onboarding_drafts',
  {
    userId: text('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    currentStep: text('current_step').notNull().default('dob'),
    draftJson: text('draft_json').notNull().default('{}'),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [index('onboarding_drafts_step_idx').on(table.currentStep, table.updatedAt)],
)

export const preferences = sqliteTable(
  'preferences',
  {
    userId: text('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    seekingGenders: text('seeking_genders').notNull().default('[]'),
    ageMin: integer('age_min').notNull().default(18),
    ageMax: integer('age_max').notNull().default(99),
    maxDistanceKm: integer('max_distance_km').notNull().default(50),
    sameCountryOnly: integer('same_country_only', { mode: 'boolean' }).notNull().default(false),
    intent: text('intent').$type<Intent>().notNull().default('flexible'),
    intentNote: text('intent_note'),
    availabilityMask: integer('availability_mask').notNull().default(0),
    canHost: integer('can_host', { mode: 'boolean' }),
    vibeTags: text('vibe_tags').notNull().default('[]'),
    dealbreakers: text('dealbreakers').notNull().default('[]'),
    visibility: text('visibility').$type<Visibility>().notNull().default('everyone'),
  },
  (table) => [
    check(
      'preferences_intent_check',
      sql`${table.intent} in ('tonight','this_week','flexible','ongoing_casual')`,
    ),
    check(
      'preferences_visibility_check',
      sql`${table.visibility} in ('everyone','liked_only','hidden')`,
    ),
    check(
      'preferences_age_check',
      sql`${table.ageMin} >= 18 and ${table.ageMax} >= ${table.ageMin}`,
    ),
    check(
      'preferences_mask_check',
      sql`${table.availabilityMask} >= 0 and ${table.availabilityMask} <= 268435455`,
    ),
    index('preferences_visibility_intent_idx').on(table.visibility, table.intent),
  ],
)

export const photos = sqliteTable(
  'photos',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    r2Key: text('r2_key').notNull(),
    position: integer('position').notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    moderationStatus: text('moderation_status')
      .$type<ModerationStatus>()
      .notNull()
      .default('pending'),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    check(
      'photos_moderation_check',
      sql`${table.moderationStatus} in ('pending','approved','rejected')`,
    ),
    uniqueIndex('photos_user_position_unique').on(table.userId, table.position),
    index('photos_user_moderation_idx').on(table.userId, table.moderationStatus),
  ],
)

export const swipes = sqliteTable(
  'swipes',
  {
    id: text('id').primaryKey(),
    actorId: text('actor_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    targetId: text('target_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    action: text('action').$type<SwipeAction>().notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    check('swipes_action_check', sql`${table.action} in ('like','pass','super')`),
    unique('swipes_actor_target_unique').on(table.actorId, table.targetId),
    index('swipes_actor_created_idx').on(table.actorId, table.createdAt),
    index('swipes_target_created_idx').on(table.targetId, table.createdAt),
  ],
)

export const matches = sqliteTable(
  'matches',
  {
    id: text('id').primaryKey(),
    userA: text('user_a')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    userB: text('user_b')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: integer('created_at').notNull(),
    unmatchedAt: integer('unmatched_at'),
  },
  (table) => [
    check('matches_order_check', sql`${table.userA} < ${table.userB}`),
    unique('matches_user_pair_unique').on(table.userA, table.userB),
    index('matches_user_b_idx').on(table.userB),
  ],
)

export const messages = sqliteTable(
  'messages',
  {
    id: text('id').primaryKey(),
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    senderId: text('sender_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    body: text('body').notNull(),
    clientId: text('client_id'),
    createdAt: integer('created_at').notNull(),
    deliveredAt: integer('delivered_at'),
    readAt: integer('read_at'),
  },
  (table) => [
    index('messages_match_created_idx').on(table.matchId, table.createdAt),
    index('messages_match_read_idx').on(table.matchId, table.readAt),
    index('messages_sender_idx').on(table.senderId),
    uniqueIndex('messages_sender_client_unique').on(table.matchId, table.senderId, table.clientId),
  ],
)

export const blocks = sqliteTable(
  'blocks',
  {
    blockerId: text('blocker_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    blockedId: text('blocked_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.blockerId, table.blockedId] }),
    check('blocks_not_self_check', sql`${table.blockerId} != ${table.blockedId}`),
    index('blocks_blocked_idx').on(table.blockedId),
  ],
)

export const reports = sqliteTable(
  'reports',
  {
    id: text('id').primaryKey(),
    reporterId: text('reporter_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    targetId: text('target_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    matchId: text('match_id').references(() => matches.id, { onDelete: 'set null' }),
    reason: text('reason').$type<ReportReason>().notNull(),
    details: text('details'),
    status: text('status').$type<ReportStatus>().notNull().default('open'),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    check(
      'reports_reason_check',
      sql`${table.reason} in ('underage','harassment','fake_profile','scam','explicit_content','other')`,
    ),
    check('reports_status_check', sql`${table.status} in ('open','actioned','dismissed')`),
    index('reports_status_created_idx').on(table.status, table.createdAt),
    index('reports_target_idx').on(table.targetId),
    index('reports_reporter_idx').on(table.reporterId),
    index('reports_match_idx').on(table.matchId),
  ],
)

export const adminActions = sqliteTable(
  'admin_actions',
  {
    id: text('id').primaryKey(),
    actorId: text('actor_id'),
    action: text('action').notNull(),
    targetUserId: text('target_user_id').references(() => users.id, { onDelete: 'set null' }),
    reportId: text('report_id').references(() => reports.id, { onDelete: 'set null' }),
    photoId: text('photo_id').references(() => photos.id, { onDelete: 'set null' }),
    details: text('details').notNull().default('{}'),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    index('admin_actions_actor_created_idx').on(table.actorId, table.createdAt),
    index('admin_actions_target_created_idx').on(table.targetUserId, table.createdAt),
    index('admin_actions_report_idx').on(table.reportId),
    index('admin_actions_photo_idx').on(table.photoId),
  ],
)

export const feedQueue = sqliteTable(
  'feed_queue',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    candidateId: text('candidate_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    score: real('score').notNull(),
    reasons: text('reasons').notNull().default('[]'),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.candidateId] }),
    index('feed_queue_user_score_idx').on(table.userId, table.score),
    index('feed_queue_candidate_idx').on(table.candidateId),
  ],
)

export const userSignals = sqliteTable('user_signals', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  prefVector: text('pref_vector').notNull().default('[]'),
  impressionsToday: integer('impressions_today').notNull().default(0),
  impressionsDay: text('impressions_day').notNull(),
  likesSentToday: integer('likes_sent_today').notNull().default(0),
  responseRate: real('response_rate').notNull().default(0),
  updatedAt: integer('updated_at').notNull(),
})
