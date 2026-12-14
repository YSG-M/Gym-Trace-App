import type { Env } from '../env';
import { BOM, checkRange, csvNum, csvText } from '../backup/service';

/** Weight log as CSV (same cell rules as the strength/cardio exports). */
export async function weightCsv(env: Env, userId: string, from?: string, to?: string): Promise<string> {
  checkRange(from, to);
  const r = await env.DB.prepare(
    `SELECT id, local_date, weight_g, note FROM body_weights
      WHERE user_id = ?1 AND deleted_at IS NULL AND (?2 IS NULL OR local_date >= ?2) AND (?3 IS NULL OR local_date <= ?3)
      ORDER BY local_date, recorded_at, id`,
  )
    .bind(userId, from ?? null, to ?? null)
    .all<{ id: string; local_date: string; weight_g: number; note: string | null }>();
  const lines = [['日期', '体重(kg)', '备注', '记录ID'].map(csvText).join(',')];
  for (const x of r.results) lines.push([csvText(x.local_date), csvNum(x.weight_g / 1000, 1), csvText(x.note), csvText(x.id)].join(','));
  return BOM + lines.join('\r\n') + '\r\n';
}
