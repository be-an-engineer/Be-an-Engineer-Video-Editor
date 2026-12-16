import { defineConfig, type Plugin } from 'vite';
import { createHash } from 'node:crypto';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

// Service worker with a precache list of this build, so the installed app
// (Dock icon) opens even when the local server isn't running. Files over 5 MB
// (the Whisper runtime) are cached the first time they're used instead.
const SW = (version: string, assets: string[], base: string) => `
const CACHE = 'bee-${version}';
const ASSETS = ${JSON.stringify(assets)};
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('bee-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  if (req.mode === 'navigate') {
    // Network first so a rebuilt editor shows up; cached copy when the server is down.
    e.respondWith(
      fetch(req)
        .then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put('${base}', copy)); return r; })
        .catch(() => caches.match('${base}')),
    );
    return;
  }
  e.respondWith(
    caches.match(req).then((hit) => hit || fetch(req).then((r) => {
      if (r.ok && url.pathname.startsWith('${base}assets/')) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return r;
    })),
  );
});
`;

function serviceWorker(base: string): Plugin {
  return {
    name: 'bee-service-worker',
    apply: 'build',
    generateBundle(_, bundle) {
      const files = Object.values(bundle)
        .filter((f) => !f.fileName.endsWith('.map') && (f.type === 'chunk' ? f.code.length : typeof f.source === 'string' ? f.source.length : f.source.byteLength) < 5_000_000)
        .map((f) => `${base}${f.fileName}`)
        .filter((f) => f !== `${base}index.html`);
      const assets = [base, ...files, ...['manifest.webmanifest', 'logo.svg', 'icon-192.png', 'icon-512.png'].map((f) => base + f)];
      const version = createHash('sha1').update(files.sort().join('|')).digest('hex').slice(0, 10);
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: SW(version, assets, base) });
    },
  };
}

// BASE_PATH: where the editor is served. '/' locally and in the Mac app;
// '/<repo>/' on GitHub Pages (set by the deploy workflow).
const base = process.env.BASE_PATH || '/';

// Port 5274: the older capcut_app in ~/Be an Engineer already uses 8765.
export default defineConfig({
  base,
  plugins: [react(), tailwindcss(), serviceWorker(base)],
  // Shown in the Agent tab so the MCP registration command can be copied as-is.
  // BEE_BRIDGE_PATH overrides it for builds made elsewhere (CI), where this
  // machine's path would mean nothing to the person installing the app.
  define: { __BRIDGE_PATH__: JSON.stringify(process.env.BEE_BRIDGE_PATH || fileURLToPath(new URL('./bridge/server.mjs', import.meta.url))) },
  server: { port: 5274, strictPort: true },
  preview: { port: 5274, strictPort: true },
  worker: { format: 'es' },
  // onnxruntime-web ships its own wasm loader; pre-bundling breaks its asset paths.
  optimizeDeps: { exclude: ['@huggingface/transformers'] },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
} as any);
