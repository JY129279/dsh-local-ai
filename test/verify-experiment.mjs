// Experiment: run the plugin's per-model self-test (POST /api/local-ai/verify) with a mocked ctx.
// Usage: node test/verify-experiment.mjs <modelId>
import { tmpdir } from 'node:os';
import path from 'node:path';
process.env.DSH_LOCAL_AI_DATA = process.env.DSH_LOCAL_AI_DATA || path.join(tmpdir(), 'lai-verify-' + process.pid);
const { apply } = await import('../index.js');
const modelId = process.argv[2] || 'qwen3-vl-8b-instruct-q4-k-m';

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
  routerPort: 8096,
});
const api = (p, body) => routes.get('/api/local-ai/' + p).fetch(new Request('http://x/api/local-ai/' + p, {
  method: body !== undefined ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, body: body !== undefined ? JSON.stringify(body) : undefined,
})).then((r) => r.json());
await new Promise((r) => setTimeout(r, 5000));
await api('settings', { upstreamPort: 8202, kvType: 'q8_0', contextSize: 8192, ngpuLayers: 99, autoLoadOnRequest: false });
const t0 = Date.now();
const res = await api('verify', { modelId });
console.log('elapsed', ((Date.now() - t0) / 1000).toFixed(1) + 's', 'ok=', res.ok);
console.log(JSON.stringify(res.validation || res, null, 2));
const st = await api('state');
console.log('LOGTAIL:', st.logs.slice(-6).join('\n'));
globalThis.__dispose?.();
await new Promise((r) => setTimeout(r, 500));
process.exit(0);
