// Experiment: load a model through the plugin's own routes with a mocked DSH ctx,
// using a temp data dir. Usage: node test/load-experiment.mjs <modelId> '<settingsJson>'
import { tmpdir } from 'node:os';
import path from 'node:path';
process.env.DSH_LOCAL_AI_DATA = process.env.DSH_LOCAL_AI_DATA || path.join(tmpdir(), 'lai-exp-' + process.pid);
const { apply } = await import('../index.js');
const modelId = process.argv[2] || 'qwen3-5-35b-a3b-apex-mini';
const overrides = JSON.parse(process.argv[3] || '{}');

const routes = new Map();
const ctx = {
  get: () => undefined,
  inject(deps, cb) { cb({ connection: { fetch: { register: (r) => { routes.set(r.path, r); return () => routes.delete(r.path); } } } }); },
  effect(fn) { globalThis.__dispose = fn(); },
};
apply(ctx, {
  modelDirs: ['E:\\AI\\models', 'E:\\AI\\gguf'],
  backendDirs: ['E:\\AI\\IntelLlama\\builds\\sycl', 'E:\\AI\\IntelLlama\\builds\\vulkan'],
  runtimeDllDir: 'E:\\ollama-intel-2.3.0b20250923-win',
  routerPort: 8098,
});
const api = (p, body) => routes.get('/api/local-ai/' + p).fetch(new Request('http://x/api/local-ai/' + p, {
  method: body !== undefined ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, body: body !== undefined ? JSON.stringify(body) : undefined,
})).then((r) => r.json());
await new Promise((r) => setTimeout(r, 5000));
if (Object.keys(overrides).length) await api('settings', overrides);
await api('load', { modelId });
const t0 = Date.now();
let last = '';
for (let i = 0; i < 120; i++) {
  await new Promise((r) => setTimeout(r, 2000));
  const s = await api('state');
  const line = JSON.stringify({ loaded: s.loaded && s.loaded.id, loading: s.loading, lastError: s.lastError });
  if (line !== last) { console.log(((Date.now() - t0) / 1000).toFixed(0) + 's', line, 'procs-ok'); last = line; }
  if (s.loaded) { console.log('LOADED', s.loaded.id, 'ctx', s.loaded.contextSize, 'backend', s.loaded.backend); break; }
  if (!s.loading && !s.loaded && s.lastError) { console.log('FAILED:', s.lastError); console.log(s.logs.slice(-6).join('\n')); break; }
}
const s = await api('state');
console.log('LOGTAIL:', s.logs.slice(-8).join('\n').slice(-1500));
globalThis.__dispose?.();
await new Promise((r) => setTimeout(r, 500));
process.exit(0);
