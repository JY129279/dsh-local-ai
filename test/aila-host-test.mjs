// Aila integration test with a mocked DSH context: detects AilaServer.exe, scans an
// Aila safetensors model directory, auto-pairs a DFlash2 draft directory, builds the
// AilaServer launch arguments and reports a graceful failure for a fake checkpoint.
// Usage: node test/aila-host-test.mjs
import { mkdtempSync, mkdirSync, writeFileSync, openSync, ftruncateSync, closeSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dataDir = mkdtempSync(path.join(tmpdir(), 'dsh-local-ai-aila-'));
process.env.DSH_LOCAL_AI_DATA = dataDir;

const AILA_DIR = 'D:\\Aila-v0.4.3-win64\\Aila-v0.4.3-win64';
if (!existsSync(path.join(AILA_DIR, 'AilaServer.exe'))) {
  console.log('SKIP: AilaServer.exe not found at', AILA_DIR);
  process.exit(0);
}

// Fake Aila checkpoint + draft in a temp model tree (sizes just above the scanner thresholds).
const modelsRoot = path.join(dataDir, 'models');
const mainDir = path.join(modelsRoot, 'Qwen4-35B-A3B-BNB-NF4');
const draftDir = path.join(modelsRoot, 'Qwen4-35B-A3B-Dflash2-Agent');
for (const [dir, mb] of [[mainDir, 60], [draftDir, 12]]) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'config.json'), JSON.stringify({
    architectures: [dir === mainDir ? 'Qwen4ExpForConditionalGeneration' : 'DFlash2ForCausalLM'],
    model_type: dir === mainDir ? 'qwen4exp' : 'dflash2',
    vision_config: dir === mainDir ? { hidden_size: 1024 } : undefined,
    text_config: { max_position_embeddings: 262144, num_hidden_layers: dir === mainDir ? 40 : 5 },
  }));
  const fd = openSync(path.join(dir, 'model.safetensors'), 'w');
  ftruncateSync(fd, mb * 1048576);
  closeSync(fd);
}
// Saved settings: short load timeout so the fake model failure returns quickly.
writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({
  loadTimeoutSec: 6, contextSize: 262144, kvType: 'auto', autoLoadOnRequest: false,
  modelDirs: [modelsRoot], backendDirs: [AILA_DIR], routerPort: 8097, upstreamPort: 8297,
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
const ailaBackend = st.backends.find((b) => b.kind === 'aila');
console.log('backends:', st.backends.map((b) => b.kind).join(', '));
console.log('aila backend:', ailaBackend ? ailaBackend.devices : '(missing)');
const m = st.models.find((x) => x.id === 'qwen4-35b-a3b-bnb-nf4');
console.log('model:', m && JSON.stringify({ id: m.id, runtime: m.runtime, vision: m.vision, sizeMB: m.sizeMB, trainedContext: m.trainedContext, draftDir: m.draftDir }));
console.log('provider models:', providerEdits.at(-1)?.models?.map((x) => x.id + ':' + x.input.join('+')).join(', '));

const loaded = await api('load', { modelId: 'qwen4-35b-a3b-bnb-nf4' });
console.log('load accepted:', loaded.accepted);
await new Promise((r) => setTimeout(r, 16000));
st = await api('state');
const startLine = st.logs.find((l) => l.startsWith('[start]')) || '';
console.log('start line:', startLine);
const checks = {
  backendDetected: !!ailaBackend,
  workerDetected: /AilaWorker 已就绪/.test(ailaBackend?.devices || ''),
  modelScanned: !!m && m.runtime === 'aila' && m.vision === true,
  draftPaired: /Qwen4-35B-A3B-Dflash2-Agent$/.test(m?.draftDir || ''),
  contextPassed: /--context 262144/.test(startLine),
  pleHostRam: /--ple-host-ram/.test(startLine),
  draftFlag: /--dflash2-model /.test(startLine),
  workerFlag: /--worker .*AilaWorker\.exe/.test(startLine),
  modelValueBeforeWorker: /--model \S+ --worker \S*AilaWorker\.exe/.test(startLine),
  providerVision: (() => {
    const pm = (providerEdits.at(-1)?.models || []).find((x) => x.id === 'qwen4-35b-a3b-bnb-nf4');
    return !!pm && pm.input.includes('text') && pm.input.includes('image');
  })(),
  gracefulFailure: !st.loaded && !!st.lastError,
};
console.log('checks:', JSON.stringify(checks, null, 2));
console.log('lastError:', st.lastError);
try { globalThis.__dispose(); } catch {}
await new Promise((r) => setTimeout(r, 800));
try { rmSync(dataDir, { recursive: true, force: true }); } catch {}
const failed = Object.entries(checks).filter(([, v]) => !v).map(([k]) => k);
console.log(failed.length ? 'FAILED: ' + failed.join(', ') : 'ALL PASS');
process.exit(failed.length ? 1 : 0);
