// S06: register a legally obtained teaching video/animation (deployer only; there is no browser upload).
//
//   node scripts/media-register.mjs --file <clip.webm|mp4|gif> --exercise <code|uuid> --license "<licence text>"
//        [--author "<name>"] [--source <http(s) url>] [--title "<title>"] [--user YSG]
//        (--local [--persist-to <dir>] [-c <wrangler config>] | --remote)
//
// What it does:
//  1. Checks the file: extension mp4/webm/gif, matching magic bytes (never SVG/HTML), size <= 50 MB.
//  2. Computes sha256 and uploads it to the PRIVATE bucket `gym-trace-media` as media/<sha256[0..16]>.<ext>.
//  3. Inserts an `exercise_media` row (provider local, status authorized_asset, licence/author/source, sha256,
//     size) for the account. The app only serves it to a logged-in user, with a fixed content type.
// Remote use needs R2 enabled on the account and a MEDIA binding in wrangler.jsonc (both pending, see README).
// Back up the bucket (or your original files) yourself: the JSON backup only lists path + sha256.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const BUCKET = 'gym-trace-media';
const MAX_BYTES = 50 * 1024 * 1024;
const TYPES = { mp4: 'video/mp4', webm: 'video/webm', gif: 'image/gif' };
const WRANGLER = resolve('node_modules/wrangler/bin/wrangler.js');

function args(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--local' || a === '--remote') out[a.slice(2)] = true;
    else if (a.startsWith('-')) out[a.replace(/^-+/, '')] = argv[++i];
  }
  return out;
}
const fail = (msg) => {
  console.error('media-register: ' + msg);
  process.exit(1);
};
const clean = (s, max, label) => {
  if (s === undefined) return null;
  // eslint-disable-next-line no-control-regex
  if (typeof s !== 'string' || !s.trim() || s.length > max || /[\u0000-\u001f\u007f]/.test(s)) fail(`invalid ${label}`);
  return s.trim();
};
const sql = (v) => (v === null ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replaceAll("'", "''")}'`);

function sniff(buf) {
  if (buf.length >= 12 && buf.toString('latin1', 4, 8) === 'ftyp') return 'mp4';
  if (buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return 'webm';
  if (buf.length >= 6 && /^GIF8[79]a$/.test(buf.toString('latin1', 0, 6))) return 'gif';
  return null;
}

const a = args(process.argv.slice(2));
if (!!a.local === !!a.remote) fail('pass exactly one of --local or --remote');
if (!a.file || !a.exercise) fail('--file and --exercise are required');
const license = clean(a.license, 200, '--license');
if (!license) fail('--license is required (who allows this use)');
const author = clean(a.author, 60, '--author');
const title = clean(a.title, 80, '--title');
const exercise = clean(a.exercise, 64, '--exercise');
if (!/^[a-z0-9_-]+$/i.test(exercise)) fail('--exercise must be an exercise code or uuid');
const user = clean(a.user ?? 'YSG', 40, '--user');
let source = null;
if (a.source !== undefined) {
  try {
    const u = new URL(a.source);
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || /[\s"'<>`\\]/.test(a.source)) throw new Error();
    source = u.href;
  } catch {
    fail('--source must be a clean http(s) URL');
  }
}

const file = resolve(a.file);
const ext = (file.split('.').pop() ?? '').toLowerCase();
if (!(ext in TYPES)) fail('only .mp4, .webm or .gif files are accepted');
const size = statSync(file).size;
if (size === 0 || size > MAX_BYTES) fail(`file must be 1 byte .. ${MAX_BYTES} bytes`);
const buf = readFileSync(file);
if (sniff(buf) !== ext) fail(`file content does not look like ${ext} (magic bytes)`);
const sha = createHash('sha256').update(buf).digest('hex');
const key = `media/${sha.slice(0, 16)}.${ext}`;

const where = a.local ? ['--local', ...(a['persist-to'] ? ['--persist-to', a['persist-to']] : [])] : ['--remote'];
const cfg = a.c ?? a.config;
const conf = cfg ? ['-c', cfg] : [];
const wrangler = (xs) => {
  const r = spawnSync(process.execPath, [WRANGLER, ...xs], { encoding: 'utf8' });
  if (r.status !== 0) fail(`wrangler ${xs.slice(0, 3).join(' ')} failed:\n${r.stderr || r.stdout}`);
  return r.stdout;
};

wrangler(['r2', 'object', 'put', `${BUCKET}/${key}`, '--file', file, '--content-type', TYPES[ext], ...where, ...conf]);

const id = crypto.randomUUID();
const now = Date.now();
const uid = `(SELECT id FROM users WHERE username = ${sql(user)})`;
const ex = `(SELECT id FROM exercises WHERE (code = ${sql(exercise)} OR id = ${sql(exercise)}) AND (user_id IS NULL OR user_id = ${uid}) AND archived_at IS NULL)`;
const statement = `INSERT INTO exercise_media (id, user_id, exercise_id, provider, source_url, asset_path, asset_sha256, asset_bytes, title, author, license, verification_status, verified_at, created_at, updated_at)
SELECT ${sql(id)}, ${uid}, ${ex}, 'local', ${sql(source)}, ${sql(key)}, ${sql(sha)}, ${size}, ${sql(title)}, ${sql(author)}, ${sql(license)}, 'authorized_asset', ${now}, ${now}, ${now}
WHERE ${uid} IS NOT NULL AND ${ex} IS NOT NULL RETURNING id;`;
const dir = mkdtempSync(join(tmpdir(), 'media-register-'));
try {
  const sqlFile = join(dir, 'insert.sql');
  writeFileSync(sqlFile, statement);
  const out = wrangler(['d1', 'execute', 'DB', '--file', sqlFile, '--json', '-y', ...where, ...conf]);
  const inserted = JSON.parse(out.slice(out.indexOf("[")))?.[0]?.results ?? [];
  if (inserted.length !== 1 || inserted[0].id !== id) fail(`no row inserted: user "${user}" has not logged in yet, or exercise "${exercise}" was not found/is archived (the file is uploaded; rerun after fixing)`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(JSON.stringify({ id, key, sha256: sha, bytes: size, type: TYPES[ext] }));
