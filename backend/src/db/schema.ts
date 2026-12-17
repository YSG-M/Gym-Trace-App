import { sql } from 'drizzle-orm';
import { check, index, integer, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

// All timestamps are UTC epoch milliseconds.

/** Single-account table (one row, created idempotently from APP_USERNAME). */
export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  username: text('username').notNull().unique(),
  // Unused while the password lives in the APP_PASSWORD secret; kept for a future multi-user mode.
  passwordHash: text('password_hash'),
  createdAt: integer('created_at').notNull(),
});

export const userSettings = sqliteTable('user_settings', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id),
  timezone: text('timezone').notNull().default('Asia/Singapore'),
  weightUnit: text('weight_unit', { enum: ['kg'] }).notNull().default('kg'),
  distanceUnit: text('distance_unit', { enum: ['km'] }).notNull().default('km'),
  // S02: default cardio target after push/pull days (seconds). The row may not exist: readers default to 1800.
  cardioTargetSec: integer('cardio_target_sec').notNull().default(1800),
  // S03: the one strength series (analytics series key) the home page shows a trend for. null = none chosen.
  focusSeries: text('focus_series'),
  // Body metrics (2026-12-14): profile height (null = not entered) and whether body cards are shown.
  heightCm: integer('height_cm'),
  showBodyMetrics: integer('show_body_metrics', { mode: 'boolean' }).notNull().default(true),
  // S07 (2026-12-16): show load suggestions and the per-exercise effort check.
  showProgression: integer('show_progression', { mode: 'boolean' }).notNull().default(true),
  updatedAt: integer('updated_at').notNull(),
});

/** Opaque sessions: only SHA-256(token) is stored. */
export const authSessions = sqliteTable(
  'auth_sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    tokenHash: text('token_hash').notNull().unique(),
    // HMAC(SESSION_SECRET, credentials): a password change invalidates every older session.
    credentialFp: text('credential_fp').notNull(),
    createdAt: integer('created_at').notNull(),
    expiresAt: integer('expires_at').notNull(),
    revokedAt: integer('revoked_at'),
  },
  (t) => [index('auth_sessions_user_idx').on(t.userId)],
);

/** Failed login attempts for the sliding-window rate limit. Keys are HMACs, never raw IPs. */
export const loginFailures = sqliteTable(
  'login_failures',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    ipKey: text('ip_key').notNull(),
    subjectKey: text('subject_key').notNull(),
    attemptedAt: integer('attempted_at').notNull(),
  },
  (t) => [
    index('login_failures_ip_idx').on(t.ipKey, t.attemptedAt),
    index('login_failures_subject_idx').on(t.subjectKey, t.attemptedAt),
  ],
);

// ---------------------------------------------------------------------------
// S01: equipment, exercises, plans, strength workouts.
// Weights are integer grams, durations integer seconds. null means "not entered", never 0.

/** Per-user equipment and capabilities. Unconfirmed capabilities start with available = 0. */
export const equipmentProfiles = sqliteTable(
  'equipment_profiles',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    code: text('code').notNull(),
    name: text('name').notNull(),
    kind: text('kind', { enum: ['machine', 'free_weight', 'cable', 'bodyweight', 'cardio', 'accessory'] }).notNull(),
    available: integer('available', { mode: 'boolean' }).notNull(),
    // 'kg' only when the user confirmed the stack is labelled in kg; otherwise numbers are levels (档位).
    scale: text('scale', { enum: ['kg', 'level', 'none'] }).notNull().default('none'),
    machineNo: text('machine_no'),
    seatSetting: text('seat_setting'),
    handle: text('handle'),
    notes: text('notes'),
    // S07: smallest load step for suggestions. null = unknown, so no increase is suggested.
    incrementG: integer('increment_g'), // grams; per dumbbell for dumbbell_each loads
    incrementLevel: integer('increment_level'), // stack levels, used when the scale is 'level'
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [uniqueIndex('equipment_user_code_uq').on(t.userId, t.code)],
);

/** Exercise catalogue. Built-ins have fixed UUIDs and user_id NULL. */
export const exercises = sqliteTable('exercises', {
  id: text('id').primaryKey(),
  userId: text('user_id').references(() => users.id),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  aliases: text('aliases').notNull().default('[]'), // JSON string[]
  primaryMuscles: text('primary_muscles').notNull().default('[]'), // JSON string[]
  secondaryMuscles: text('secondary_muscles').notNull().default('[]'), // JSON string[]
  equipmentCode: text('equipment_code'), // null = no equipment needed
  requiresCode: text('requires_code'), // extra capability (e.g. adjustable_bench), null = none
  weightMode: text('weight_mode', { enum: ['machine_display', 'dumbbell_each', 'external_total', 'bodyweight', 'assisted'] }).notNull(),
  defaultLoadMultiplier: integer('default_load_multiplier').notNull().default(1),
  archivedAt: integer('archived_at'),
  // S05. For built-ins the text metadata (English name, cues, mistakes, substitutes, recommendations) comes from
  // backend/src/training/library.ts; these columns hold it for custom exercises.
  measure: text('measure', { enum: ['reps', 'duration'] }).notNull().default('reps'), // duration = timed sets (seconds)
  nameEn: text('name_en'),
  cues: text('cues').notNull().default('[]'), // JSON string[]
  mistakes: text('mistakes').notNull().default('[]'), // JSON string[]
  substitutes: text('substitutes').notNull().default('[]'), // JSON exercise codes
  recSets: integer('rec_sets'),
  recMin: integer('rec_min'), // reps, or seconds for timed exercises
  recMax: integer('rec_max'),
  recRestSec: integer('rec_rest_sec'),
  createdAt: integer('created_at'),
});

/** S05: starred exercises (one row per user and exercise). */
export const exerciseFavorites = sqliteTable(
  'exercise_favorites',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    exerciseId: text('exercise_id')
      .notNull()
      .references(() => exercises.id),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [uniqueIndex('exercise_favorites_uq').on(t.userId, t.exerciseId)],
);

/** Built-in exercises a user archived (built-ins are shared rows, so their archive state is per user here). */
export const exerciseHidden = sqliteTable(
  'exercise_hidden',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    exerciseId: text('exercise_id')
      .notNull()
      .references(() => exercises.id),
    hiddenAt: integer('hidden_at').notNull(),
  },
  (t) => [uniqueIndex('exercise_hidden_uq').on(t.userId, t.exerciseId)],
);

/** The user's own name for a built-in exercise (shared row, so per user here); absent = the built-in name. */
export const exerciseNames = sqliteTable(
  'exercise_names',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    exerciseId: text('exercise_id')
      .notNull()
      .references(() => exercises.id),
    name: text('name').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [uniqueIndex('exercise_names_uq').on(t.userId, t.exerciseId)],
);

export const plans = sqliteTable(
  'plans',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    templateCode: text('template_code').notNull(),
    name: text('name').notNull(),
    version: integer('version').notNull().default(1),
    nextDayPosition: integer('next_day_position').notNull().default(0),
    // The workout that advanced the pointer last: lets finish() set advanced_plan exactly, inside one batch.
    lastAdvancedSessionId: text('last_advanced_session_id'),
    isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
    archivedAt: integer('archived_at'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [uniqueIndex('plans_user_template_uq').on(t.userId, t.templateCode)],
);

export const planDays = sqliteTable(
  'plan_days',
  {
    id: text('id').primaryKey(),
    planId: text('plan_id')
      .notNull()
      .references(() => plans.id),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    // 'train' = any other training day (S05 templates and custom plans).
    dayKey: text('day_key', { enum: ['push', 'pull', 'legs', 'rest', 'train'] }).notNull(),
    name: text('name').notNull(),
    position: integer('position').notNull(),
    // S05: post-strength cardio suggestion for this day. null = no automatic suggestion.
    cardioTargetSec: integer('cardio_target_sec'),
    cardioType: text('cardio_type'),
  },
  (t) => [uniqueIndex('plan_days_plan_pos_uq').on(t.planId, t.position)],
);

export const planDayExercises = sqliteTable(
  'plan_day_exercises',
  {
    id: text('id').primaryKey(),
    planDayId: text('plan_day_id')
      .notNull()
      .references(() => planDays.id),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    slotCode: text('slot_code').notNull(), // which built-in slot (defines allowed replacements)
    exerciseId: text('exercise_id')
      .notNull()
      .references(() => exercises.id),
    position: integer('position').notNull(),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    targetSets: integer('target_sets').notNull(),
    repMin: integer('rep_min').notNull(),
    repMax: integer('rep_max').notNull(),
    restSec: integer('rest_sec').notNull(),
    loadMultiplier: integer('load_multiplier').notNull().default(1),
  },
  (t) => [index('plan_day_exercises_day_idx').on(t.planDayId, t.position)],
);

export const workoutSessions = sqliteTable(
  'workout_sessions',
  {
    id: text('id').primaryKey(), // client UUID (idempotent start)
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    kind: text('kind', { enum: ['strength'] }).notNull().default('strength'),
    planId: text('plan_id').references(() => plans.id),
    planDayId: text('plan_day_id').references(() => planDays.id),
    planName: text('plan_name'),
    planVersion: integer('plan_version'),
    dayKey: text('day_key'),
    dayName: text('day_name'),
    // true when started as the plan's current due day (only these may advance the plan).
    isPlannedDay: integer('is_planned_day', { mode: 'boolean' }).notNull().default(false),
    isBackfill: integer('is_backfill', { mode: 'boolean' }).notNull().default(false),
    localDate: text('local_date').notNull(), // YYYY-MM-DD in timezone
    timezone: text('timezone').notNull(),
    startedAt: integer('started_at').notNull(),
    endedAt: integer('ended_at'),
    status: text('status', { enum: ['draft', 'completed', 'discarded'] }).notNull(),
    revision: integer('revision').notNull().default(1),
    writeToken: text('write_token'),
    notes: text('notes'),
    advancedPlan: integer('advanced_plan', { mode: 'boolean' }).notNull().default(false),
    finishRequestId: text('finish_request_id'),
    deletedAt: integer('deleted_at'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    // S05: snapshot of the plan day's cardio rule at start (null = no suggestion). Never read from the live template.
    cardioTargetSec: integer('cardio_target_sec'),
    cardioType: text('cardio_type'),
  },
  (t) => [
    index('workout_sessions_user_date_idx').on(t.userId, t.localDate, t.startedAt),
    // At most one live strength draft per user.
    uniqueIndex('workout_sessions_one_draft_uq')
      .on(t.userId)
      .where(sql`status = 'draft' AND deleted_at IS NULL`),
  ],
);

/** Exercise rows in a workout: a snapshot of name, targets and equipment at start. */
export const workoutExercises = sqliteTable(
  'workout_exercises',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => workoutSessions.id),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    exerciseId: text('exercise_id')
      .notNull()
      .references(() => exercises.id),
    name: text('name').notNull(),
    primaryMuscles: text('primary_muscles').notNull(),
    targetSets: integer('target_sets'),
    repMin: integer('rep_min'),
    repMax: integer('rep_max'),
    restSec: integer('rest_sec'),
    equipmentSnapshot: text('equipment_snapshot').notNull(), // JSON
    weightMode: text('weight_mode').notNull(),
    scale: text('scale').notNull(), // kg | level | none, copied from equipment
    comparisonKey: text('comparison_key').notNull(),
    position: integer('position').notNull(),
    skipped: integer('skipped', { mode: 'boolean' }).notNull().default(false),
    notes: text('notes'),
    // S05 snapshot: 'duration' rows record seconds per set (rep_min/rep_max then hold target seconds).
    measure: text('measure', { enum: ['reps', 'duration'] }).notNull().default('reps'),
    // S07: one-tap effort check after the exercise's last set. null = not given.
    effort: text('effort', { enum: ['easy', 'ok', 'hard', 'discomfort'] }),
  },
  (t) => [
    index('workout_exercises_session_idx').on(t.sessionId, t.position),
    index('workout_exercises_cmp_idx').on(t.userId, t.comparisonKey),
    // S03: per-exercise history lookups.
    index('workout_exercises_user_exercise_idx').on(t.userId, t.exerciseId),
  ],
);

export const workoutSets = sqliteTable(
  'workout_sets',
  {
    id: text('id').primaryKey(),
    workoutExerciseId: text('workout_exercise_id')
      .notNull()
      .references(() => workoutExercises.id),
    sessionId: text('session_id')
      .notNull()
      .references(() => workoutSessions.id),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    setIndex: integer('set_index').notNull(),
    groupId: text('group_id').notNull(), // left/right halves of one unilateral set share it
    setType: text('set_type', { enum: ['warmup', 'working'] }).notNull(),
    weightG: integer('weight_g'), // external load in grams (per dumbbell for dumbbell_each)
    level: integer('level'), // machine stack level when the scale is not confirmed as kg
    assistG: integer('assist_g'), // assistance in grams, never a negative weight
    reps: integer('reps'),
    side: text('side', { enum: ['none', 'left', 'right'] }).notNull().default('none'),
    loadMultiplier: integer('load_multiplier').notNull().default(1),
    rir: integer('rir'),
    status: text('status', { enum: ['pending', 'completed', 'skipped'] }).notNull(),
    completedAt: integer('completed_at'),
    notes: text('notes'),
    painFlag: integer('pain_flag', { mode: 'boolean' }).notNull().default(false),
    formFlag: integer('form_flag', { mode: 'boolean' }).notNull().default(false),
    // S05: seconds held, for timed exercises only (validated >= 0 in the API; reps stay null there).
    durationSec: integer('duration_sec'),
  },
  (t) => [
    index('workout_sets_exercise_idx').on(t.workoutExerciseId, t.setIndex),
    index('workout_sets_session_idx').on(t.sessionId),
    check('workout_sets_nonneg', sql`(weight_g IS NULL OR weight_g >= 0) AND (level IS NULL OR level >= 0) AND (assist_g IS NULL OR assist_g >= 0) AND (reps IS NULL OR reps >= 0) AND (rir IS NULL OR (rir >= 0 AND rir <= 10)) AND load_multiplier IN (1, 2)`),
  ],
);

// ---------------------------------------------------------------------------
// S02: cardio. Independent of strength sessions, optionally linked to one completed strength session.
// Distances are integer metres, durations integer seconds, timer timestamps UTC epoch ms. null = not entered.

export const cardioSessions = sqliteTable(
  'cardio_sessions',
  {
    id: text('id').primaryKey(), // client UUID (idempotent start)
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    // Only a completed strength session of the same user; cleared when that session is deleted.
    strengthSessionId: text('strength_session_id').references(() => workoutSessions.id),
    type: text('type', { enum: ['treadmill_run', 'treadmill_walk', 'cycle', 'outdoor_walk'] }).notNull(),
    equipmentProfileId: text('equipment_profile_id').references(() => equipmentProfiles.id),
    equipmentName: text('equipment_name'), // snapshot
    machineNo: text('machine_no'),
    isBackfill: integer('is_backfill', { mode: 'boolean' }).notNull().default(false),
    localDate: text('local_date').notNull(), // local date the cardio actually started
    timezone: text('timezone').notNull(),
    // Timer: active = (ended_at ?? paused_at ?? now) - started_at - paused_ms. Never counts ticks.
    startedAt: integer('started_at'),
    pausedAt: integer('paused_at'),
    pausedMs: integer('paused_ms').notNull().default(0),
    endedAt: integer('ended_at'),
    targetSeconds: integer('target_seconds'),
    activeSeconds: integer('active_seconds').notNull().default(0),
    distanceM: integer('distance_m'),
    inclinePercent: real('incline_percent'), // treadmill only; may be negative (decline)
    resistance: integer('resistance'), // bike level, not comparable across machines
    avgHr: integer('avg_hr'),
    deviceKcal: integer('device_kcal'), // as shown by the machine / typed by the user; never computed
    effort: integer('effort'), // RPE 1–10
    notes: text('notes'),
    status: text('status', { enum: ['draft', 'completed', 'discarded'] }).notNull(),
    revision: integer('revision').notNull().default(1),
    writeToken: text('write_token'),
    finishRequestId: text('finish_request_id'),
    deletedAt: integer('deleted_at'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    index('cardio_sessions_user_date_idx').on(t.userId, t.localDate, t.startedAt),
    index('cardio_sessions_strength_idx').on(t.strengthSessionId),
    // At most one live cardio draft per user (prevents two timers).
    uniqueIndex('cardio_sessions_one_draft_uq')
      .on(t.userId)
      .where(sql`status = 'draft' AND deleted_at IS NULL`),
    check(
      'cardio_sessions_ranges',
      sql`active_seconds >= 0 AND paused_ms >= 0 AND (target_seconds IS NULL OR target_seconds > 0) AND (distance_m IS NULL OR distance_m >= 0) AND (incline_percent IS NULL OR (incline_percent >= -10 AND incline_percent <= 40)) AND (resistance IS NULL OR resistance >= 0) AND (avg_hr IS NULL OR (avg_hr >= 30 AND avg_hr <= 250)) AND (device_kcal IS NULL OR device_kcal >= 0) AND (effort IS NULL OR (effort >= 1 AND effort <= 10))`,
    ),
  ],
);

/** Post-strength cardio suggestion: at most one per eligible (push/pull) strength session. */
export const cardioOffers = sqliteTable('cardio_offers', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id),
  strengthSessionId: text('strength_session_id')
    .notNull()
    .unique()
    .references(() => workoutSessions.id),
  status: text('status', { enum: ['pending', 'skipped', 'done'] }).notNull(),
  targetSeconds: integer('target_seconds').notNull(), // snapshot of the setting at finish
  cardioType: text('cardio_type').notNull(), // snapshot of the suggested type
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

// ---------------------------------------------------------------------------
// S04: backup / restore.

/** Restore generation per user. Every full restore bumps `epoch`; writes from an older epoch get 409.
 *  `lock_until` (UTC ms) blocks business writes while a restore runs. */
export const dataState = sqliteTable('data_state', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id),
  epoch: integer('epoch').notNull().default(1),
  lockUntil: integer('lock_until'),
  updatedAt: integer('updated_at').notNull(),
});

/** Short-lived server copy of the data as it was right before a restore (downloadable, pruned). */
export const restorePoints = sqliteTable(
  'restore_points',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    schemaVersion: integer('schema_version').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    createdAt: integer('created_at').notNull(),
    expiresAt: integer('expires_at').notNull(),
  },
  (t) => [index('restore_points_user_idx').on(t.userId, t.createdAt)],
);

/** The restore point's JSON text, split into chunks below the D1 row size limit. */
export const restorePointChunks = sqliteTable(
  'restore_point_chunks',
  {
    pointId: text('point_id')
      .notNull()
      .references(() => restorePoints.id),
    seq: integer('seq').notNull(),
    data: text('data').notNull(),
  },
  (t) => [uniqueIndex('restore_point_chunks_uq').on(t.pointId, t.seq)],
);

// ---- S06: teaching media + creator favourites -------------------------------------------------
// Media sources are facts with separate states: a link that opens is not a verified/licensed video.
//   pending (derived: no media) | provided_unverified (user gave a link) | page_checked (page seen, video not
//   verified) | authorized_asset (deployer-registered private file with licence). Embed URLs are derived by
//   the server from an allowlist; never taken from the client. No server-side fetching of user URLs.

/** Teaching media of an exercise: external link, allowlisted embed, or a private local asset (R2 key). */
export const exerciseMedia = sqliteTable(
  'exercise_media',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    exerciseId: text('exercise_id')
      .notNull()
      .references(() => exercises.id),
    // Built-in preset rows carry a code so they are seeded once per user (unique), never resurrected.
    seedCode: text('seed_code'),
    provider: text('provider', { enum: ['link', 'youtube', 'bilibili', 'local'] }).notNull(),
    sourceUrl: text('source_url'),
    embedUrl: text('embed_url'),
    assetPath: text('asset_path'),
    assetSha256: text('asset_sha256'),
    assetBytes: integer('asset_bytes'),
    title: text('title'),
    author: text('author'),
    license: text('license'),
    note: text('note'),
    verificationStatus: text('verification_status', { enum: ['provided_unverified', 'page_checked', 'authorized_asset'] }).notNull(),
    verifiedAt: integer('verified_at'),
    archivedAt: integer('archived_at'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    index('exercise_media_ex_idx').on(t.userId, t.exerciseId),
    uniqueIndex('exercise_media_seed_uq').on(t.userId, t.seedCode),
    check(
      'exercise_media_shape',
      sql`(provider = 'local' AND asset_path IS NOT NULL AND verification_status = 'authorized_asset') OR (provider <> 'local' AND source_url IS NOT NULL AND asset_path IS NULL AND verification_status <> 'authorized_asset')`,
    ),
  ],
);

/** Bloggers the user follows. Two presets (equal standing); names/links are editable, nothing is invented. */
export const creators = sqliteTable(
  'creators',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    seedCode: text('seed_code'),
    name: text('name').notNull(),
    profileUrl: text('profile_url'),
    note: text('note'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [uniqueIndex('creators_seed_uq').on(t.userId, t.seedCode)],
);

/** A video link the user saved by hand (opened on the original site), with tags and notes. */
export const savedVideos = sqliteTable(
  'saved_videos',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    creatorId: text('creator_id').references(() => creators.id),
    url: text('url').notNull(),
    title: text('title'),
    tags: text('tags').notNull().default('[]'),
    note: text('note'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [index('saved_videos_user_idx').on(t.userId, t.createdAt)],
);

/** Which exercises a saved video shows (user-chosen). */
export const videoExerciseLinks = sqliteTable(
  'video_exercise_links',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    videoId: text('video_id')
      .notNull()
      .references(() => savedVideos.id, { onDelete: 'cascade' }),
    exerciseId: text('exercise_id')
      .notNull()
      .references(() => exercises.id),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [uniqueIndex('video_exercise_links_uq').on(t.videoId, t.exerciseId), index('video_exercise_links_ex_idx').on(t.userId, t.exerciseId)],
);

// ---- Body metrics (2026-12-14, Docs/features/body-metrics.md) ----------------------------
/** Weight log. Several entries per day are allowed; the day's value is the last one (recorded_at, id). */
export const bodyWeights = sqliteTable(
  'body_weights',
  {
    id: text('id').primaryKey(), // client UUID (idempotent create)
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    localDate: text('local_date').notNull(),
    recordedAt: integer('recorded_at').notNull(),
    weightG: integer('weight_g').notNull(), // integer grams
    note: text('note'),
    deletedAt: integer('deleted_at'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    index('body_weights_user_date_idx').on(t.userId, t.localDate, t.recordedAt),
    check('body_weights_range', sql`weight_g >= 20000 AND weight_g <= 300000`),
  ],
);
