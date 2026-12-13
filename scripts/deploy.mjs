// Production deploy to Cloudflare Workers (workers.dev). Usage: npm run deploy
// 1. Fresh build (React app + Worker) via Vite.
// 2. Safety: the Vite Cloudflare plugin copies the local .dev.vars next to the built Worker config. `wrangler deploy`
//    never uploads .dev.vars, but we delete it anyway and refuse to continue if any local-secret file is found in
//    the build output (static assets or Worker dir).
// 3. Apply pending D1 migrations to the remote database (already-applied ones are skipped).
// 4. Deploy the built Worker + static assets.
// Secrets are NOT handled here: set them once with `npx wrangler secret put <NAME>` (see README).
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

const WORKER_DIR = 'dist/gym_trace_app';
const ASSETS_DIR = 'dist/client';
const SECRET_FILE = /^\.dev\.vars(\..*)?$|^\.env(\..*)?$/;

const run = (args) => {
  console.log('\n$ npx ' + args.join(' '));
  const r = spawnSync('npx', args, { stdio: 'inherit', shell: true });
  if (r.status !== 0) process.exit(r.status ?? 1);
};

function findSecretFiles(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) findSecretFiles(p, out);
    else if (SECRET_FILE.test(name)) out.push(p);
  }
  return out;
}

run(['vite', 'build']);
rmSync(join(WORKER_DIR, '.dev.vars'), { force: true });
const leftovers = [...findSecretFiles(ASSETS_DIR), ...findSecretFiles(WORKER_DIR)];
if (leftovers.length) {
  console.error('Refusing to deploy: local secret files in the build output:', leftovers);
  process.exit(1);
}
console.log('Checked: no .dev.vars / .env files in', ASSETS_DIR, 'or', WORKER_DIR);
run(['wrangler', 'd1', 'migrations', 'apply', 'DB', '--remote']);
run(['wrangler', 'deploy', '-c', join(WORKER_DIR, 'wrangler.json')]);
