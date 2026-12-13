// Operations backup of the D1 database (S04). Admin-only: the dump contains every table, including session
// hashes and rate-limit keys, so keep it outside the repository on another disk or drive.
//
//   node scripts/d1-backup.mjs                 # remote D1 → $BACKUP_DIR (default ../gym-trace-backups)
//   node scripts/d1-backup.mjs --local         # local dev D1 instead (--config <wrangler.json> to read another config / its local state)
//   node scripts/d1-backup.mjs --keep 7        # keep the newest N dumps (default 7), older ones are deleted
//   node scripts/d1-backup.mjs --verify <file> # load a dump into an isolated local D1 and print row counts
//
// Daily schedule (example only, nothing is installed automatically):
//   Windows Task Scheduler: action `node scripts\d1-backup.mjs`, start in the project folder, daily 03:30.
//   cron: 30 3 * * *  cd /path/to/Gym-Trace-App && node scripts/d1-backup.mjs >> ../gym-trace-backups/backup.log 2>&1
// Point-in-time restore of the remote database is also possible with D1 Time Travel (see README).
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const value = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const DIR = resolve(process.env.BACKUP_DIR ?? '../gym-trace-backups');

/** Splits SQL text into statements on `;` outside quoted strings / identifiers. */
function splitSql(text) {
  const out = [];
  let start = 0;
  let quote = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === quote) {
        if (text[i + 1] === quote) i++; // escaped '' or ""
        else quote = null;
      }
    } else if (ch === "'" || ch === '"' || ch === '`') quote = ch;
    else if (ch === ';') {
      const s = text.slice(start, i + 1).trim();
      if (s) out.push(s);
      start = i + 1;
    }
  }
  const rest = text.slice(start).trim();
  if (rest) out.push(rest);
  return out;
}

/** `wrangler d1 export` writes tables alphabetically, so rows can reference tables created later
 *  ("no such table" on import). Restore-ready order: pragmas, every CREATE TABLE, then everything else. */
function restoreOrder(text) {
  const stmts = splitSql(text);
  const isPragma = (s) => /^PRAGMA\b/i.test(s);
  const isTable = (s) => /^CREATE TABLE\b/i.test(s);
  return [...stmts.filter(isPragma), ...stmts.filter(isTable), ...stmts.filter((s) => !isPragma(s) && !isTable(s))].join('\n') + '\n';
}

const npx = (list, capture = false) => {
  const r = spawnSync('npx', list, { stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit', shell: true, encoding: 'utf8' });
  if (r.status !== 0) process.exit(r.status ?? 1);
  return r.stdout ?? '';
};

if (flag('--verify')) {
  const file = resolve(value('--verify'));
  const persist = '.wrangler/verify';
  rmSync(persist, { recursive: true, force: true });
  npx(['wrangler', 'd1', 'execute', 'DB', '--local', '--persist-to', persist, '--file', JSON.stringify(file), '--yes']);
  const tables = ['users', 'workout_sessions', 'workout_sets', 'cardio_sessions', 'plans', 'equipment_profiles', 'data_state'];
  const sql = 'SELECT ' + tables.map((t) => `(SELECT COUNT(*) FROM ${t}) AS ${t}`).join(', ') + ', (SELECT COUNT(*) FROM pragma_foreign_key_check) AS fk_errors';
  console.log(npx(['wrangler', 'd1', 'execute', 'DB', '--local', '--persist-to', persist, '--json', '--command', JSON.stringify(sql)], true));
  rmSync(persist, { recursive: true, force: true });
  process.exit(0);
}

mkdirSync(DIR, { recursive: true });
const where = flag('--local') ? 'local' : 'remote';
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const out = join(DIR, `gym-trace-app-${where}-${stamp}.sql`);
const config = args.includes('--config') ? ['-c', JSON.stringify(value('--config'))] : [];
npx(['wrangler', 'd1', 'export', 'DB', `--${where}`, ...config, '--output', JSON.stringify(out)]);
writeFileSync(out, restoreOrder(readFileSync(out, 'utf8')));
console.log('Backup written:', out, `(${statSync(out).size} bytes)`);

const keep = Number(value('--keep', '7'));
const mine = readdirSync(DIR)
  .filter((f) => f.startsWith(`gym-trace-app-${where}-`) && f.endsWith('.sql'))
  .sort()
  .reverse();
for (const f of mine.slice(keep)) {
  rmSync(join(DIR, f));
  console.log('Removed old backup:', f);
}
