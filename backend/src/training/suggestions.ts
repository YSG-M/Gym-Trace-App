// S07: loads the reference workouts for a draft and applies the pure rules in progression.ts.
// Computed on read for drafts only; nothing is stored.
import type { Env } from '../env';
import type { Measure, Scale, WeightMode } from './catalog';
import { suggest, type Effort, type Increment, type RefSet, type Reference, type Suggestion, type Target } from './progression';

export type DraftExercise = Target & { id: string; comparisonKey: string; equipmentCode: string | null };

type RefRow = {
  k: string;
  sid: string;
  d: string;
  we_id: string;
  target_sets: number | null;
  rep_min: number | null;
  rep_max: number | null;
  weight_mode: WeightMode;
  scale: Scale;
  measure: Measure;
  effort: Effort | null;
  set_index: number | null;
  group_id: string | null;
  side: RefSet['side'] | null;
  status: RefSet['status'] | null;
  weight_g: number | null;
  level: number | null;
  load_multiplier: number | null;
  reps: number | null;
};

/** Suggestion per draft workout-exercise id. Exercises without a usable reference are left out. */
export async function suggestionsFor(env: Env, userId: string, draftId: string, exercises: DraftExercise[]): Promise<Record<string, Suggestion>> {
  const keys = [...new Set(exercises.map((e) => e.comparisonKey))];
  if (keys.length === 0) return {};
  // Reference = the latest finished workout that did this comparison key (not skipped), with ALL its
  // working sets (pending/skipped too, so missing target sets are visible to the rules).
  const [refs, equipment] = await env.DB.batch([
    env.DB.prepare(
      `WITH latest AS (
         SELECT we.comparison_key AS k, we.id AS we_id, s.id AS sid, s.local_date AS d,
                ROW_NUMBER() OVER (PARTITION BY we.comparison_key ORDER BY s.local_date DESC, s.started_at DESC, s.id DESC, we.position) AS rn
         FROM workout_exercises we JOIN workout_sessions s ON s.id = we.session_id
         WHERE s.user_id = ?1 AND s.status = 'completed' AND s.deleted_at IS NULL AND s.id <> ?2 AND we.skipped = 0
           AND we.comparison_key IN (SELECT value FROM json_each(?3))
       )
       SELECT l.k, l.sid, l.d, l.we_id, we.target_sets, we.rep_min, we.rep_max, we.weight_mode, we.scale, we.measure, we.effort,
              ws.set_index, ws.group_id, ws.side, ws.status, ws.weight_g, ws.level, ws.load_multiplier, ws.reps
       FROM latest l JOIN workout_exercises we ON we.id = l.we_id
       LEFT JOIN workout_sets ws ON ws.workout_exercise_id = we.id AND ws.set_type = 'working'
       WHERE l.rn = 1
       ORDER BY l.k, ws.set_index, ws.side`,
    ).bind(userId, draftId, JSON.stringify(keys)),
    env.DB.prepare('SELECT code, increment_g, increment_level FROM equipment_profiles WHERE user_id = ?').bind(userId),
  ]);

  const byKey = new Map<string, Reference>();
  for (const r of refs.results as RefRow[]) {
    const ref =
      byKey.get(r.k) ??
      byKey
        .set(r.k, {
          sessionId: r.sid,
          localDate: r.d,
          targetSets: r.target_sets,
          repMin: r.rep_min,
          repMax: r.rep_max,
          weightMode: r.weight_mode,
          scale: r.scale,
          measure: r.measure,
          effort: r.effort,
          sets: [],
        })
        .get(r.k)!;
    if (r.set_index !== null && r.group_id !== null && r.side !== null && r.status !== null) {
      ref.sets.push({ setIndex: r.set_index, groupId: r.group_id, side: r.side, status: r.status, weightG: r.weight_g, level: r.level, loadMultiplier: r.load_multiplier ?? 1, reps: r.reps });
    }
  }
  const increments = new Map(
    (equipment.results as { code: string; increment_g: number | null; increment_level: number | null }[]).map((e): [string, Increment] => [
      e.code,
      { incrementG: e.increment_g, incrementLevel: e.increment_level },
    ]),
  );

  const out: Record<string, Suggestion> = {};
  for (const e of exercises) {
    const ref = byKey.get(e.comparisonKey);
    if (!ref) continue;
    const inc = (e.equipmentCode && increments.get(e.equipmentCode)) || { incrementG: null, incrementLevel: null };
    const s = suggest(e, ref, inc);
    if (s) out[e.id] = s;
  }
  return out;
}

// ---- Setting: show suggestions and the effort check (user_settings.show_progression) ----------------
export async function getProgressionSetting(env: Env, userId: string): Promise<{ enabled: boolean }> {
  const r = await env.DB.prepare('SELECT show_progression FROM user_settings WHERE user_id = ?').bind(userId).first<{ show_progression: number }>();
  return { enabled: r ? r.show_progression === 1 : true };
}

export async function setProgressionSetting(env: Env, userId: string, enabled: boolean, now: number): Promise<{ enabled: boolean }> {
  await env.DB.prepare(
    `INSERT INTO user_settings (user_id, timezone, show_progression, updated_at) VALUES (?1, ?2, ?3, ?4)
     ON CONFLICT(user_id) DO UPDATE SET show_progression = ?3, updated_at = ?4`,
  )
    .bind(userId, env.APP_TIMEZONE || 'Asia/Singapore', enabled ? 1 : 0, now)
    .run();
  return { enabled };
}
