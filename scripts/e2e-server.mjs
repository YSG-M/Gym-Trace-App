// Starts an isolated server for Playwright: fresh D1 in .wrangler/e2e (never .wrangler/state),
// migrations applied from scratch, built app served by `wrangler dev` with test-only fixture secrets.
// S06: the e2e Worker also gets a LOCAL simulated private media bucket (binding MEDIA, bucket gym-trace-media)
// through a sibling config file; the production config (wrangler.jsonc / dist wrangler.json) stays without R2.
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';

const PERSIST = '.wrangler/e2e';
const PORT = process.env.E2E_PORT ?? '8788';
// Test fixtures only (not real credentials). The password is shared with tests/e2e via E2E_PASSWORD.
const PASSWORD = process.env.E2E_PASSWORD ?? 'e2e-fixture-password';
const SECRET = 'e2e-fixture-session-secret-0123456789abcdef';
export const E2E_CONFIG = 'dist/gym_trace_app/wrangler.e2e.json';

const run = (args) => {
  const r = spawnSync('npx', args, { stdio: 'inherit', shell: true });
  if (r.status !== 0) process.exit(r.status ?? 1);
};

rmSync(PERSIST, { recursive: true, force: true });
run(['vite', 'build']);
const cfg = JSON.parse(readFileSync('dist/gym_trace_app/wrangler.json', 'utf8'));
cfg.r2_buckets = [{ binding: 'MEDIA', bucket_name: 'gym-trace-media' }];
writeFileSync(E2E_CONFIG, JSON.stringify(cfg));
run(['wrangler', 'd1', 'migrations', 'apply', 'DB', '--local', '--persist-to', PERSIST]);
const child = spawn(
  'npx',
  [
    'wrangler', 'dev', '-c', E2E_CONFIG, '--persist-to', PERSIST, '--port', PORT,
    '--var', 'APP_ENV:development', '--var', `APP_PASSWORD:${PASSWORD}`, '--var', `SESSION_SECRET:${SECRET}`,
  ],
  { stdio: 'inherit', shell: true },
);
const stop = () => child.kill();
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
child.on('exit', (code) => process.exit(code ?? 0));
