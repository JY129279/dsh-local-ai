// Host e2e test with a mocked DSH context: scans models/backends, applies settings,
// loads a model through the router (auto-load on request), runs a text + vision completion,
// and checks provider-row syncing. Usage: node test/host-e2e.mjs [modelId] [imagePath]
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// never touch the user's plugin-data during tests
process.env.DSH_LOCAL_AI_DATA = process.env.DSH_LOCAL_AI_DATA || path.join(tmpdir(), 'dsh-local-ai-test-' + process.pid);
const { apply } = await import('../index.js');

const modelId = process.argv[2] || 'qwen3-vl-8b-instruct-q4-k-m';
const imagePath = process.argv[3] || '';

const routes = new Map();
let providerEdits = [];
const fakeCredentials = { store: new Map(), configured: new Set() };
const ctx = {
  get(name) {
    if (name === 'configEditor') return {
      entries: () => [{ options: { id: 'local-ai-provider' } }],
      editRow: async (entry, change) => { const next = change({ provider: 'local-ai', models: [] }, {}); providerEdits.push(next); },
    };
    if (name === 'credentials') return {
      describe: async (ref) => ({ configured: fakeCredentials.configured.has(ref) || fakeCredentials.store.has(ref) }),
      set: async (ref, value) => { fakeCredentials.store.set(ref, value); },
    };
    return undefined;
  },
  inject(deps, cb) {
    cb({ connection: { fetch: { register: (r) => { routes.set(r.path, r); return () => routes.delete(r.path); } } } });
  },
  effect(fn) { globalThis.__dispose = fn(); },
};
apply(ctx, {
  modelDirs: ['E:\\AI\\models', 'E:\\AI\\gguf'],
  backendDirs: ['E:\\AI\\IntelLlama\\builds\\sycl', 'E:\\AI\\IntelLlama\\builds\\vulkan'],
  runtimeDllDir: 'E:\\ollama-intel-2.3.0b20250923-win',
  routerPort: 8098,
});
const api = (p, body) => routes.get('/api/local-ai/' + p).fetch(new Request('http://x/api/local-ai/' + p, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })).then((r) => r.json());
await new Promise((r) => setTimeout(r, 6000));
let st = await api('state');
console.log('models:', st.models.map((m) => m.id + (m.mmproj ? ' [mmproj]' : '')).join(', '));
console.log('backends:', st.backends.map((b) => b.kind + ' ' + (b.devices || '').split('\n').filter(Boolean).slice(0, 2).join(' / ')).join(' | '));
console.log('provider edits at start:', providerEdits.length, '| credential set:', [...fakeCredentials.store.keys()].join(','));

st = await api('settings', { contextSize: 8192, maxTokens: 2048, ngpuLayers: 99, autoLoadOnRequest: true, modelDirs: ['E:\\AI\\models', 'E:\\AI\\gguf'], backendDirs: ['E:\\AI\\IntelLlama\\builds\\sycl', 'E:\\AI\\IntelLlama\\builds\\vulkan'] });
console.log('settings saved; provider edits now:', providerEdits.length, 'models in provider row:', providerEdits.at(-1)?.models?.map((m) => m.id).join(', '));

const t0 = Date.now();
const chatBody = { model: modelId, messages: [{ role: 'user', content: '用一句话回答：1+1等于几？' }], stream: true, max_tokens: 64, chat_template_kwargs: { enable_thinking: false } };
const r = await fetch('http://127.0.0.1:8098/v1/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(chatBody) });
console.log('chat status', r.status, 'after', ((Date.now() - t0) / 1000).toFixed(1) + 's');
let text = '';
if (r.ok) {
  const rd = r.body.getReader(); const dec = new TextDecoder(); let buf = '';
  while (true) { const { done, value } = await rd.read(); if (done) break; buf += dec.decode(value, { stream: true }); let i; while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!line.startsWith('data:')) continue; const d = line.slice(5).trim(); if (d === '[DONE]') continue; try { const j = JSON.parse(d); const c = j.choices?.[0]?.delta?.content; if (c) text += c; } catch {} } }
}
console.log('reply:', JSON.stringify(text));
console.log('state after chat: loaded=', (await api('state')).loaded?.id, 'loading=', (await api('state')).loading);

if (imagePath) {
  const data = readFileSync(imagePath).toString('base64');
  const vis = { model: modelId, messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,' + data } }, { type: 'text', text: '这张图左上角的标题是什么？只回答标题。' }] }], max_tokens: 48, stream: false, chat_template_kwargs: { enable_thinking: false } };
  const t1 = Date.now();
  const rv = await fetch('http://127.0.0.1:8098/v1/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(vis) });
  console.log('vision status', rv.status, 'after', ((Date.now() - t1) / 1000).toFixed(1) + 's');
  if (rv.ok) { const jv = await rv.json(); console.log('vision reply:', JSON.stringify(jv.choices?.[0]?.message?.content)); } else { console.log(await rv.text()); }
}

st = await api('state');
console.log('final: loaded=', st.loaded?.id, '| logs tail:', st.logs.slice(-4).join(' / ').slice(0, 300));
await api('unload', {});
const s2 = await api('state');
console.log('after unload loaded=', s2.loaded);
if (typeof globalThis.__dispose === 'function') { try { globalThis.__dispose(); } catch {} }
await new Promise((r) => setTimeout(r, 800));
process.exit(0);
