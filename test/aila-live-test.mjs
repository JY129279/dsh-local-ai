// Real Aila end-to-end test (Intel Arc): loads a small Aila-verified model through the
// plugin's router on isolated ports, runs the full self-test (load/chat/tools) and a
// streaming chat request, then unloads. Usage: node test/aila-live-test.mjs [modelId]
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dataDir = mkdtempSync(path.join(tmpdir(), 'dsh-local-ai-aila-live-'));
process.env.DSH_LOCAL_AI_DATA = dataDir;
const ROUTER = 8095, UPSTREAM = 8255;
writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({
  loadTimeoutSec: 300, contextSize: 8192, maxTokens: 2048, kvType: 'q8_0', autoLoadOnRequest: false,
  modelDirs: ['E:\\AI\\models'], backendDirs: ['D:\\Aila-v0.4.3-win64\\Aila-v0.4.3-win64'],
  routerPort: ROUTER, upstreamPort: UPSTREAM,
}));

const { apply } = await import('../index.js');
const routes = new Map();
const providerEdits = [];
const ctx = {
  get(name) {
    if (name === 'configEditor') return {
      entries: () => [{ options: { id: 'local-ai-provider' } }],
      editRow: async (entry, change) => { providerEdits.push(change({ provider: 'local-ai', models: [] }, {})); },
    };
    if (name === 'credentials') return { describe: async () => ({ configured: true }), set: async () => {} };
    return undefined;
  },
  inject(deps, cb) { cb({ connection: { fetch: { register: (r) => { routes.set(r.path, r); return () => routes.delete(r.path); } } } }); },
  effect(fn) { globalThis.__dispose = fn(); },
};
apply(ctx, {});
const api = (p, body) => routes.get('/api/local-ai/' + p).fetch(new Request('http://x/api/local-ai/' + p, {
  method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
})).then((r) => r.json());
await new Promise((r) => setTimeout(r, 5000));

let st = await api('state');
console.log('backends:', st.backends.map((b) => b.kind).join(', '));
const wantId = process.argv[2] || '';
const target = wantId
  ? st.models.find((m) => m.id === wantId)
  : (st.models.find((m) => m.runtime === 'aila' && /qwen3/i.test(m.id)) || st.models.find((m) => m.runtime === 'aila'));
if (!target) { console.log('NO AILA MODEL FOUND; models=', st.models.map((m) => m.id)); process.exit(2); }
console.log('target:', target.id, JSON.stringify({ runtime: target.runtime, vision: target.vision, sizeMB: target.sizeMB, arch: target.arch }));

const t0 = Date.now();
const v = await api('verify', { modelId: target.id });
console.log('verify took', ((Date.now() - t0) / 1000).toFixed(1) + 's');
console.log('verify status:', v.ok, JSON.stringify(v.validation?.checks || v.error, null, 2));
st = await api('state');
console.log('loaded:', JSON.stringify(st.loaded));

// streaming chat through the plugin router (same path DSH uses)
const t1 = Date.now();
const r = await fetch(`http://127.0.0.1:${ROUTER}/v1/chat/completions`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ model: target.id, messages: [{ role: 'user', content: '用一句话回答：1+1等于几？' }], stream: true, max_tokens: 32, temperature: 0.1, enable_thinking: false }),
});
console.log('stream status', r.status, 'after', ((Date.now() - t1) / 1000).toFixed(1) + 's');
let text = '';
if (r.ok && r.body) {
  const rd = r.body.getReader(); const dec = new TextDecoder(); let buf = '';
  for (;;) {
    const { done, value } = await rd.read(); if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line.startsWith('data:')) continue;
      const d = line.slice(5).trim();
      if (d === '[DONE]') continue;
      try { const j = JSON.parse(d); const c = j.choices?.[0]?.delta?.content; if (c) text += c; } catch { /* ignore */ }
    }
  }
} else { console.log('stream body:', await r.text()); }
console.log('stream reply:', JSON.stringify(text));

// non-streaming via upstream too (what verify uses)
const tt = await fetch(`http://127.0.0.1:${ROUTER}/v1/chat/completions`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ model: target.id, messages: [{ role: 'user', content: '只回复一个字：好' }], stream: false, max_tokens: 16, temperature: 0.1, enable_thinking: false }),
});
console.log('non-stream status', tt.status, JSON.stringify((await tt.json())?.choices?.[0]?.message?.content));

st = await api('state');
console.log('provider models:', providerEdits.at(-1)?.models?.map((m) => m.id).join(', '));
console.log('logs tail:', st.logs.slice(-6).join(' / ').slice(0, 600));
const checks = {
  loaded: !!st.loaded && st.loaded.backend === 'aila',
  chatOk: !!v.validation?.checks?.chat?.ok,
  toolsOk: !!v.validation?.checks?.tools?.ok,
  visionChecked: target.vision ? !!v.validation?.checks?.vision?.ok : true,
  streamReply: text.length > 0,
  providerHasModel: (providerEdits.at(-1)?.models || []).some((m) => m.id === target.id),
};
await api('unload', {});
st = await api('state');
checks.unloaded = !st.loaded;
console.log('checks:', JSON.stringify(checks));
try { globalThis.__dispose(); } catch {}
await new Promise((r) => setTimeout(r, 800));
try { rmSync(dataDir, { recursive: true, force: true }); } catch {}
const failed = Object.entries(checks).filter(([, x]) => !x).map(([k]) => k);
console.log(failed.length ? 'FAILED: ' + failed.join(', ') : 'ALL PASS');
process.exit(failed.length ? 1 : 0);
