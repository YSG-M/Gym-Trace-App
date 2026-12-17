// Backup contract (S04). One table spec drives export, validation and restore, so they cannot drift apart.
// Rows use the database column names (snake_case) without `user_id`: the importing account owns them.
// Every later stage that adds a persistent business table or column MUST extend this file, bump
// BACKUP_SCHEMA_VERSION when the format changes, add an upgrade step in upgradeBackup() and a test.

export const BACKUP_FORMAT = 'replog-backup';
// v2 (S05): custom-exercise library fields, exercise_favorites, per-day cardio rule + its workout snapshot,
// timed exercises (workout_exercises.measure, workout_sets.duration_sec). v1 files are upgraded on import.
// v3 (S06): exercise_media (metadata + local asset path/sha256 manifest; video FILES are not in the JSON),
// creators, saved_videos, video_exercise_links. v1/v2 files are upgraded (empty media/favourites).
// v4 (body metrics, 2026-12-14): body_weights, daily_activity_overrides, settings height_cm + show_body_metrics.
// v5 (S07 + kcal removal, 2026-12-16): drops daily_activity_overrides; equipment_profiles increment_g /
// increment_level, workout_exercises.effort, settings show_progression. v4 files are upgraded on import.
// v6 (2026-12-16): exercise_hidden = built-in exercises the user archived. v5 files are upgraded (none hidden).
// v7 (2026-12-17): exercise_names = the user's own names for built-in exercises. v6 files are upgraded (none).
export const BACKUP_SCHEMA_VERSION = 7;
/** Oldest backup version this build can upgrade and import. */
export const MIN_SUPPORTED_VERSION = 1;
export const MAX_BACKUP_BYTES = 8 * 1024 * 1024;

type Kind = 'id' | 'text' | 'json' | 'int' | 'real' | 'bool' | 'date';
export type Col = {
  name: string;
  kind: Kind;
  nullable?: boolean;
  values?: readonly (string | number)[];
  min?: number;
  max?: number;
};

export type TableSpec = {
  table: string;
  cols: Col[];
  /** Custom exercises only: built-in rows (user_id NULL) are seeded by code, not backed up. */
  ownedOnly?: boolean;
};

const id = (name = 'id', nullable = false): Col => ({ name, kind: 'id', nullable });
const text = (name: string, nullable = false): Col => ({ name, kind: 'text', nullable });
const int = (name: string, nullable = false, min = 0, max?: number): Col => ({ name, kind: 'int', nullable, min, max });
const bool = (name: string): Col => ({ name, kind: 'bool' });
const oneOf = (name: string, values: readonly (string | number)[], nullable = false): Col => ({
  name,
  kind: typeof values[0] === 'number' ? 'int' : 'text',
  values,
  nullable,
});

export const CARDIO_TYPES = ['treadmill_run', 'treadmill_walk', 'cycle', 'outdoor_walk'] as const;

export const SETTINGS_COLS: Col[] = [
  text('timezone'),
  oneOf('weight_unit', ['kg']),
  oneOf('distance_unit', ['km']),
  int('cardio_target_sec', false, 1),
  text('focus_series', true),
  int('height_cm', true, 100, 250),
  bool('show_body_metrics'),
  bool('show_progression'),
  int('updated_at'),
];

/** Parent tables first: this is the insert order (delete order is the reverse). */
export const TABLES: TableSpec[] = [
  {
    table: 'equipment_profiles',
    cols: [
      id(),
      text('code'),
      text('name'),
      oneOf('kind', ['machine', 'free_weight', 'cable', 'bodyweight', 'cardio', 'accessory']),
      bool('available'),
      oneOf('scale', ['kg', 'level', 'none']),
      text('machine_no', true),
      text('seat_setting', true),
      text('handle', true),
      text('notes', true),
      int('increment_g', true, 1, 100000),
      int('increment_level', true, 1, 50),
      int('updated_at'),
    ],
  },
  {
    table: 'exercises',
    ownedOnly: true,
    cols: [
      id(),
      text('code'),
      text('name'),
      { name: 'aliases', kind: 'json' },
      { name: 'primary_muscles', kind: 'json' },
      { name: 'secondary_muscles', kind: 'json' },
      text('equipment_code', true),
      text('requires_code', true),
      oneOf('weight_mode', ['machine_display', 'dumbbell_each', 'external_total', 'bodyweight', 'assisted']),
      oneOf('default_load_multiplier', [1, 2]),
      int('archived_at', true),
      oneOf('measure', ['reps', 'duration']),
      text('name_en', true),
      { name: 'cues', kind: 'json' },
      { name: 'mistakes', kind: 'json' },
      { name: 'substitutes', kind: 'json' },
      int('rec_sets', true, 1, 10),
      int('rec_min', true, 1, 600),
      int('rec_max', true, 1, 600),
      int('rec_rest_sec', true, 0, 600),
      int('created_at', true),
    ],
  },
  {
    table: 'exercise_favorites',
    cols: [id(), id('exercise_id'), int('created_at')],
  },
  {
    table: 'exercise_hidden',
    cols: [id(), id('exercise_id'), int('hidden_at')],
  },
  {
    table: 'exercise_names',
    cols: [id(), id('exercise_id'), text('name'), int('updated_at')],
  },
  {
    table: 'plans',
    cols: [
      id(),
      text('template_code'),
      text('name'),
      int('version', false, 1),
      int('next_day_position'),
      id('last_advanced_session_id', true),
      bool('is_active'),
      int('archived_at', true),
      int('created_at'),
      int('updated_at'),
    ],
  },
  {
    table: 'plan_days',
    cols: [
      id(),
      id('plan_id'),
      oneOf('day_key', ['push', 'pull', 'legs', 'rest', 'train']),
      text('name'),
      int('position'),
      int('cardio_target_sec', true, 1),
      oneOf('cardio_type', CARDIO_TYPES, true),
    ],
  },
  {
    table: 'plan_day_exercises',
    cols: [
      id(),
      id('plan_day_id'),
      text('slot_code'),
      id('exercise_id'),
      int('position'),
      bool('enabled'),
      int('target_sets', false, 1),
      int('rep_min', false, 1),
      int('rep_max', false, 1),
      int('rest_sec'),
      oneOf('load_multiplier', [1, 2]),
    ],
  },
  {
    table: 'workout_sessions',
    cols: [
      id(),
      oneOf('kind', ['strength']),
      id('plan_id', true),
      id('plan_day_id', true),
      text('plan_name', true),
      int('plan_version', true, 1),
      text('day_key', true),
      text('day_name', true),
      bool('is_planned_day'),
      bool('is_backfill'),
      { name: 'local_date', kind: 'date' },
      text('timezone'),
      int('started_at'),
      int('ended_at', true),
      oneOf('status', ['draft', 'completed', 'discarded']),
      int('revision', false, 1),
      text('write_token', true),
      text('notes', true),
      bool('advanced_plan'),
      text('finish_request_id', true),
      int('deleted_at', true),
      int('created_at'),
      int('updated_at'),
      int('cardio_target_sec', true, 1),
      oneOf('cardio_type', CARDIO_TYPES, true),
    ],
  },
  {
    table: 'workout_exercises',
    cols: [
      id(),
      id('session_id'),
      id('exercise_id'),
      text('name'),
      { name: 'primary_muscles', kind: 'json' },
      int('target_sets', true),
      int('rep_min', true),
      int('rep_max', true),
      int('rest_sec', true),
      { name: 'equipment_snapshot', kind: 'json' },
      oneOf('weight_mode', ['machine_display', 'dumbbell_each', 'external_total', 'bodyweight', 'assisted']),
      oneOf('scale', ['kg', 'level', 'none']),
      text('comparison_key'),
      int('position'),
      bool('skipped'),
      text('notes', true),
      oneOf('measure', ['reps', 'duration']),
      oneOf('effort', ['easy', 'ok', 'hard', 'discomfort'], true),
    ],
  },
  {
    table: 'workout_sets',
    cols: [
      id(),
      id('workout_exercise_id'),
      id('session_id'),
      int('set_index'),
      text('group_id'),
      oneOf('set_type', ['warmup', 'working']),
      int('weight_g', true),
      int('level', true),
      int('assist_g', true),
      int('reps', true),
      oneOf('side', ['none', 'left', 'right']),
      oneOf('load_multiplier', [1, 2]),
      int('rir', true, 0, 10),
      oneOf('status', ['pending', 'completed', 'skipped']),
      int('completed_at', true),
      text('notes', true),
      bool('pain_flag'),
      bool('form_flag'),
      int('duration_sec', true, 0, 7200),
    ],
  },
  {
    table: 'cardio_sessions',
    cols: [
      id(),
      id('strength_session_id', true),
      oneOf('type', ['treadmill_run', 'treadmill_walk', 'cycle', 'outdoor_walk']),
      id('equipment_profile_id', true),
      text('equipment_name', true),
      text('machine_no', true),
      bool('is_backfill'),
      { name: 'local_date', kind: 'date' },
      text('timezone'),
      int('started_at', true),
      int('paused_at', true),
      int('paused_ms'),
      int('ended_at', true),
      int('target_seconds', true, 1),
      int('active_seconds'),
      int('distance_m', true),
      { name: 'incline_percent', kind: 'real', nullable: true, min: -10, max: 40 },
      int('resistance', true),
      int('avg_hr', true, 30, 250),
      int('device_kcal', true),
      int('effort', true, 1, 10),
      text('notes', true),
      oneOf('status', ['draft', 'completed', 'discarded']),
      int('revision', false, 1),
      text('write_token', true),
      text('finish_request_id', true),
      int('deleted_at', true),
      int('created_at'),
      int('updated_at'),
    ],
  },
  {
    table: 'cardio_offers',
    cols: [
      id(),
      id('strength_session_id'),
      oneOf('status', ['pending', 'skipped', 'done']),
      int('target_seconds', false, 1),
      text('cardio_type'),
      int('created_at'),
      int('updated_at'),
    ],
  },
  // ---- S06 (v3) ----
  {
    table: 'exercise_media',
    cols: [
      id(),
      id('exercise_id'),
      text('seed_code', true),
      oneOf('provider', ['link', 'youtube', 'bilibili', 'local']),
      text('source_url', true),
      text('embed_url', true),
      text('asset_path', true),
      text('asset_sha256', true),
      int('asset_bytes', true),
      text('title', true),
      text('author', true),
      text('license', true),
      text('note', true),
      oneOf('verification_status', ['provided_unverified', 'page_checked', 'authorized_asset']),
      int('verified_at', true),
      int('archived_at', true),
      int('created_at'),
      int('updated_at'),
    ],
  },
  {
    table: 'creators',
    cols: [id(), text('seed_code', true), text('name'), text('profile_url', true), text('note', true), int('created_at'), int('updated_at')],
  },
  {
    table: 'saved_videos',
    cols: [id(), id('creator_id', true), text('url'), text('title', true), { name: 'tags', kind: 'json' }, text('note', true), int('created_at'), int('updated_at')],
  },
  {
    table: 'video_exercise_links',
    cols: [id(), id('video_id'), id('exercise_id'), int('created_at')],
  },
  // ---- Body metrics (v4) ----
  {
    table: 'body_weights',
    cols: [
      id(),
      { name: 'local_date', kind: 'date' },
      int('recorded_at'),
      int('weight_g', false, 20000, 300000),
      text('note', true),
      int('deleted_at', true),
      int('created_at'),
      int('updated_at'),
    ],
  },
];

export type Row = Record<string, string | number | null>;

export type BackupFile = {
  format: typeof BACKUP_FORMAT;
  schemaVersion: number;
  exportedAt: string;
  app: string;
  /** Informational only (never trusted on import). */
  counts: Record<string, number>;
  data: { settings: Row | null } & Record<string, Row[] | Row | null>;
};
