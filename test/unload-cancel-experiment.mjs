// Experiment: the UI "取消加载" button calls POST /api/local-ai/unload while a load is in
// progress. Verify that loadAbort cancels the in-flight load and kills llama-server.
import { tmpdir } from 'node:os';
import path from 'node:path';
process.env.DSH_LOCAL_AI_DATA = process.env.DSH_LOCAL_AI_DATA || path.join(tmpdir(), 'lai-unload-' + process.pid);
const { apply } = await import('../index.js');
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
  routerPort: 8097,
});
const api = (p, body) => routes.get('/api/local-ai/' + p).fetch(new Request('http://x/api/local-ai/' + p, {
  method: body !== undefined ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, body: body !== undefined ? JSON.stringify(body) : undefined,
})).then((r) => r.json());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(5000);
await api('settings', { upstreamPort: 8202, kvType: 'q8_0', contextSize: 8192, ngpuLayers: 99, autoLoadOnRequest: true });
await api('load', { modelId: 'qwen3-5-35b-a3b-apex-mini' });
await sleep(5000);
const mid = await api('state');
console.log('mid-load: loading=', mid.loading, 'procPid=', mid.loaded && mid.loaded.pid, 'logs start lines=', mid.logs.filter((l) => l.includes('[start]')).length);
const t0 = Date.now();
await api('unload', {});
let s = await api('state');
console.log('unload returned in', Date.now() - t0, 'ms -> loading=', s.loading, 'lastError=', s.lastError);
await sleep(1500);
s = await api('state');
console.log('after 1.5s: loading=', s.loading, 'loaded=', s.loaded);
console.log('cancel logs:', s.logs.filter((l) => /\[cancel\]|\[stop\]|\[exit\]/.test(l)).slice(-6).join('\n'));
globalThis.__dispose?.();
await sleep(600);
process.exit(0);
