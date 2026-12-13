import { cloudflare } from '@cloudflare/vite-plugin';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

// Static files that belong to the app shell besides the bundle (all in frontend/public).
const SHELL_FILES = ['/', '/manifest.webmanifest', '/favicon.svg', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/maskable-512.png', '/icons/apple-touch-icon-180.png'];

/** S04: emits /sw.js for the client build with the precache list and a version derived from the hashed files. */
function serviceWorker(): Plugin {
  return {
    name: 'replog-service-worker',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      if (this.environment?.name !== 'client') return;
      const files = Object.values(bundle)
        .filter((f) => (f.type === 'chunk' ? f.isEntry || !f.isDynamicEntry : /\.css$/.test(f.fileName)))
        .map((f) => '/' + f.fileName)
        .sort();
      const template = readFileSync(here('./frontend/sw-template.js'), 'utf8');
      const icons = SHELL_FILES.filter((f) => f.startsWith('/icons/')).map((f) => readFileSync(here('./frontend/public' + f)));
      const version = createHash('sha256').update(files.join('|')).update(template).update(Buffer.concat(icons)).digest('hex').slice(0, 12);
      const precache = [...SHELL_FILES, ...files];
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: template.replace('__VERSION__', version).replace('__PRECACHE__', JSON.stringify(precache)),
      });
    },
  };
}

// One dev server: Vite serves the React app, the Cloudflare plugin runs the Worker (/api/v1) in workerd, same origin.
export default defineConfig({
  root: here('./frontend'),
  plugins: [
    react(),
    // Keep local data in the repo-root .wrangler/state (same place as `wrangler d1 migrations apply --local`).
    cloudflare({ configPath: here('./wrangler.jsonc'), persistState: { path: here('./.wrangler/state') } }),
    serviceWorker(),
  ],
  build: { outDir: here('./dist'), emptyOutDir: true },
  server: { port: 5173, strictPort: true },
});
