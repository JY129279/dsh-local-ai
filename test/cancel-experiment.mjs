// Experiment: abort a chat request while the model is loading -> load must be cancelled,
// llama-server must be killed and `loading` must clear. Also checks two concurrent requests
// for the same model share one load (coalescing).
import { tmpdir } from 'node:os';
import path from 'node:path';
process.env.DSH_LOCAL_AI_DATA = process.env.DSH_LOCAL_AI_DATA || path.join(tmpdir(), 'lai-cancel-' + process.pid);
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
const health = async () => (await fetch('http://127.0.0.1:8097/health')).json();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(5000);
await api('settings', { upstreamPort: 8202, kvType: 'q8_0', contextSize: 8192, ngpuLayers: 99, autoLoadOnRequest: true });

// --- 1. abort while loading (35B, slow load) ---
const ac = new AbortController();
const req = fetch('http://127.0.0.1:8097/v1/chat/completions', {
  method: 'POST', headers: { 'content-type': 'application/json' }, signal: ac.signal,
  body: JSON.stringify({ model: 'qwen3-5-35b-a3b-apex-mini', messages: [{ role: 'user', content: 'hi' }], max_tokens: 4, stream: false }),
}).catch((e) => ({ aborted: String(e.name || e.message) }));
await sleep(6000);
console.log('before abort:', JSON.stringify(await health()));
ac.abort();
await sleep(4000);
console.log('after abort :', JSON.stringify(await health()));
await req;
const s1 = await api('state');
console.log('lastError:', s1.lastError, '| cancel log:', s1.logs.filter((l) => l.includes('[cancel]')).slice(-2).join(' / '));

// --- 2. coalescing: two concurrent requests for the small model ---
const before = (await api('state')).logs.filter((l) => l.includes('[start]')).length;
const body = JSON.stringify({ model: 'qwen3-vl-8b-instruct-q4-k-m', messages: [{ role: 'user', content: '只回复：好' }], max_tokens: 8, stream: false });
const [r1, r2] = await Promise.all([
  fetch('http://127.0.0.1:8097/v1/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json' }, body }),
  fetch('http://127.0.0.1:8097/v1/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json' }, body }),
]);
console.log('coalesce statuses:', r1.status, r2.status);
console.log('r1:', (await r1.text()).slice(0, 160));
console.log('r2:', (await r2.text()).slice(0, 160));
const s2 = await api('state');
const starts = s2.logs.filter((l) => l.includes('[start]'));
console.log('starts total:', starts.length, '(before', before + ')');
console.log('loaded:', JSON.stringify(s2.loaded));
console.log('LOGTAIL:\n' + s2.logs.slice(-10).join('\n').slice(-1400));
globalThis.__dispose?.();
await sleep(600);
process.exit(0);
