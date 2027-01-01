/**
 * dsh-local-ai — Host half.
 *
 * Runs a tiny OpenAI-compatible router on 127.0.0.1:<routerPort> that fronts one
 * llama-server process at a time. Chat requests for any registered GGUF model
 * auto-load that model (swapping the previous one out). Pages and routes expose
 * state, load/unload, settings, backend scan and logs.
 */
import { createServer, request as httpRequest } from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { promises as fsp, existsSync, mkdirSync, readFileSync, readdirSync, watch, writeFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { readGgufMeta } from './lib/gguf.js';
import { buildProfile } from './lib/adapt.js';

const PLUGIN = 'dsh-local-ai';
const DATA_DIR = process.env.DSH_LOCAL_AI_DATA || path.join(os.homedir(), '.dsh', 'plugin-data', PLUGIN);
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
const LOG_FILE = path.join(DATA_DIR, 'llama-server.log');
const API = '/api/local-ai';
const KIND_ORDER = ['cuda', 'sycl', 'hip', 'vulkan', 'cpu'];
const AILA_KINDS = ['aila'];

const DEFAULTS = {
  backendId: 'auto',
  contextSize: 8192,
  maxTokens: 4096,
  ngpuLayers: 99,
  kvType: 'q8_0',
  flashAttn: true,
  threads: 0,
  parallel: 1,
  powerLimitWatts: 0,
  tempLimitC: 88,
  routerPort: 8099,
  upstreamPort: 8201,
  autoLoadOnRequest: true,
  loadTimeoutSec: 600,
  modelDirs: [],
  backendDirs: [],
  runtimeDllDir: '',
  draftModelDir: '',
};

function jsonResponse(status, obj) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nowIso = () => new Date().toISOString();
const slug = (file) => {
  let base = path.basename(String(file));
  // only strip real weight-file extensions: a model directory such as
  // "Qwen3-0.6B-BNB-NF4" must keep its ".6B" part (path.extname would eat it).
  if (/\.(gguf|safetensors|bin|pt)$/i.test(base)) base = base.replace(/\.[^.]+$/, '');
  let s = base.toLowerCase();
  s = s.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return s || 'model';
};

export function apply(ctx, config = {}) {
  const home = os.homedir();
  const defaults = { ...DEFAULTS };
  if (Array.isArray(config.modelDirs) && config.modelDirs.length) defaults.modelDirs = config.modelDirs.slice();
  if (Array.isArray(config.backendDirs) && config.backendDirs.length) defaults.backendDirs = config.backendDirs.slice();
  if (typeof config.runtimeDllDir === 'string') defaults.runtimeDllDir = config.runtimeDllDir;
  if (Number.isFinite(config.routerPort)) defaults.routerPort = config.routerPort;
  if (!defaults.modelDirs.length) defaults.modelDirs = [path.join(DATA_DIR, 'models')];

  mkdirSync(DATA_DIR, { recursive: true });
  let settings = { ...defaults };
  try {
    const saved = JSON.parse(readFileSync(SETTINGS_FILE, 'utf8'));
    settings = { ...settings, ...saved };
    // arrays from bundle config stay authoritative when saved ones are empty
    if (!Array.isArray(settings.modelDirs) || !settings.modelDirs.length) settings.modelDirs = defaults.modelDirs;
    if (!Array.isArray(settings.backendDirs) || !settings.backendDirs.length) settings.backendDirs = defaults.backendDirs;
  } catch { /* first run */ }
  const VALIDATION_FILE = path.join(DATA_DIR, 'validations.json');
  let validations = {};
  try { validations = JSON.parse(readFileSync(VALIDATION_FILE, 'utf8')) || {}; } catch { /* first run */ }
  const saveValidations = () => { try { writeFileSync(VALIDATION_FILE, JSON.stringify(validations, null, 2), 'utf8'); } catch { /* ignore */ } };

  /** @type {{kind:string,dir:string,exe:string,devices:string,error?:string}[]} */
  let backends = [];
  /** @type {{id:string,name:string,file:string,sizeMB:number,mmproj:string|null,mmprojSizeMB:number,dir:string}[]} */
  let models = [];
  /** @type {{id:string,pid:number,startedAt:string}|null} */
  let loaded = null;
  let proc = null;
  let loading = null; // model id currently loading
  let loadingSince = null;
  let logs = [];
  let lastError = '';
  let powerStatus = { applied: null, message: '未设置显卡功耗上限', time: null };
  let gpu = null; // latest nvidia-smi sample
  let providerState = { synced: false, lastSyncAt: null, error: '' };
  let lastProviderPayload = '';
  let router = null;
  let routerListening = false;
  let disposed = false;
  let loadAbort = false;
  let pendingLoadWaiters = 0;
  const loadCooldown = new Map(); // modelId -> timestamp until which auto-load is refused
  let loadChain = Promise.resolve();
  let scanLock = Promise.resolve();
  const routeDisposers = [];

  const strip = (s) => String(s ?? '').replace(/\x1b\[[0-9;]*m/g, '');
  function log(line) {
    const text = strip(line).replace(/\r/g, '').trimEnd();
    if (!text) return;
    for (const part of text.split('\n')) {
      logs.push(part.length > 400 ? part.slice(0, 400) + '…' : part);
    }
    if (logs.length > 600) logs.splice(0, logs.length - 600);
    try { writeFileSync(LOG_FILE, logs.join('\n') + '\n', 'utf8'); } catch { /* best effort */ }
  }
  const saveSettings = () => { try { writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2), 'utf8'); } catch (e) { lastError = 'settings save failed: ' + e.message; } };

  /**
   * Callbacks created inside apply() inherit the loader's HMR AsyncLocalStorage context, so
   * configEditor.editRow() called from them is rejected with "HMR transactions cannot be
   * nested". claim the store for the duration of fn so the editor can open its own transaction.
   */
  function hmrEscape(fn) {
    try {
      const hmr = ctx.get('hmr');
      if (hmr && hmr.executing && typeof hmr.executing.exit === 'function') return hmr.executing.exit(fn);
    } catch { /* fall through */ }
    return fn();
  }

  // ---------------------------------------------------------------- backends
  const envFor = (backend) => {
    const parts = [backend.dir];
    if (backend.kind === 'aila') {
      const rt = path.join(backend.dir, 'aila_runtime');
      if (existsSync(rt)) parts.push(rt);
      parts.push(process.env.PATH || '');
      return { ...process.env, PATH: parts.join(path.delimiter) };
    }
    if (backend.kind === 'sycl' && settings.runtimeDllDir && existsSync(settings.runtimeDllDir)) parts.push(settings.runtimeDllDir);
    parts.push(process.env.PATH || '');
    const env = { ...process.env, PATH: parts.join(path.delimiter) };
    if (backend.kind === 'sycl') {
      env.ONEAPI_DEVICE_SELECTOR = env.ONEAPI_DEVICE_SELECTOR || 'level_zero:0';
      env.ZES_ENABLE_SYSMAN = '1';
      env.SYCL_CACHE_PERSISTENT = '1';
      env.SYCL_CACHE_DIR = env.SYCL_CACHE_DIR || path.join(DATA_DIR, 'sycl-cache');
    }
    return env;
  };

  function classifyDir(dir) {
    let names;
    try { names = readdirSync(dir); } catch { return null; }
    const lower = names.map((n) => n.toLowerCase());
    // Aila (Intel Arc · Level Zero) inference engine: AilaServer.exe + aria worker.
    if (lower.includes('ailaserver.exe')) {
      const exe = path.join(dir, names[lower.indexOf('ailaserver.exe')]);
      const workerCandidates = [
        path.join(dir, 'aila_runtime', 'AilaWorker.exe'),
        path.join(dir, 'AilaWorker.exe'),
      ];
      const worker = workerCandidates.find((p) => existsSync(p)) || '';
      return { kind: 'aila', dir, exe, worker };
    }
    if (!lower.includes('llama-server.exe')) return null;
    let kind = 'cpu';
    if (lower.some((n) => n.startsWith('ggml-cuda') || n.startsWith('cublas'))) kind = 'cuda';
    else if (lower.includes('ggml-sycl.dll')) kind = 'sycl';
    else if (lower.some((n) => n.startsWith('ggml-hip') || n.startsWith('ggml-rocm'))) kind = 'hip';
    else if (lower.includes('ggml-vulkan.dll')) kind = 'vulkan';
    return { kind, dir, exe: path.join(dir, names[lower.indexOf('llama-server.exe')]) };
  }

  function probeDevices(backend) {
    if (backend.kind === 'aila') {
      const parts = ['Aila'];
      const ver = (() => { try { return execFileSyncQuiet(backend.exe, ['--help']); } catch { return ''; } })();
      const m = /Aila-(v[0-9.]+)/i.exec(backend.dir) || /Aila-(v[0-9.]+)/i.exec(ver);
      if (m) parts.push(m[1]);
      parts.push(backend.worker ? 'AilaWorker 已就绪' : '缺少 AilaWorker.exe');
      parts.push('Intel Arc / Level Zero（Aurex ESIMD XMX 内核）');
      backend.devices = parts.join(' · ');
      if (!backend.worker) backend.error = '未找到 aila_runtime/AilaWorker.exe，无法启动 Aila';
      return;
    }
    try {
      const r = spawnSync(backend.exe, ['--list-devices'], { cwd: backend.dir, env: envFor(backend), timeout: 15000, encoding: 'utf8' });
      const text = strip((r.stdout || '') + '\n' + (r.stderr || ''));
      backend.devices = text.split('\n').filter((l) => l.trim()).slice(0, 14).join('\n');
      if (r.error) backend.error = String(r.error.message || r.error);
    } catch (e) { backend.error = e.message; }
  }

  function execFileSyncQuiet(exe, args) {
    try {
      const r = spawnSync(exe, args, { cwd: path.dirname(exe), timeout: 8000, encoding: 'utf8', windowsHide: true });
      return strip((r.stdout || '') + (r.stderr || ''));
    } catch { return ''; }
  }

  async function scanBackends() {
    const dirs = [...new Set(settings.backendDirs.filter(Boolean).map((d) => path.resolve(d)))];
    const found = [];
    for (const dir of dirs) {
      const b = classifyDir(dir);
      if (b) { probeDevices(b); found.push(b); } else log(`[scan] 跳过不是 llama.cpp 后端的目录: ${dir}`);
    }
    backends = found;
  }

  function chooseBackend(forModel) {
    const order = forModel && forModel.runtime === 'aila' ? AILA_KINDS : KIND_ORDER;
    if (settings.backendId && settings.backendId !== 'auto') {
      const b = backends.find((x) => order.includes(x.kind) && (x.dir === settings.backendId || x.kind === settings.backendId));
      if (b) return b;
    }
    for (const kind of order) {
      const b = backends.find((x) => x.kind === kind);
      if (b) return b;
    }
    return null;
  }

  // ---------------------------------------------------------------- models
  const isDraftName = (s) => /dflash|draft/i.test(s);
  function ailaVision(cfg, arch, dirName) {
    const tc = cfg?.text_config || cfg || {};
    if (cfg?.vision_config || tc.vision_config) return true;
    const mods = cfg?.modalities || cfg?.modality || tc.modalities;
    if (Array.isArray(mods) && mods.some((x) => /image|vision/i.test(String(x)))) return true;
    if (/vision|(^|[^a-z])vl([^a-z]|$)|qwen4/i.test(String(arch))) return true;
    return /vision|[-_.]vl[-_.]|qwen4/i.test(dirName);
  }
  function ailaFamily(arch, dirName) {
    const s = `${arch} ${dirName}`.toLowerCase();
    if (/qwen4/.test(s)) return 'qwen4exp';
    if (/qwen3[._]?5/.test(s)) return 'qwen35';
    if (/qwen3/.test(s)) return 'qwen3';
    if (/muse/.test(s)) return 'muse_glimmer';
    if (/mistral|nemochonk/.test(s)) return 'mistral_large5';
    if (/dory/.test(s)) return 'dory2';
    if (/diffusion/.test(s)) return 'diffusion_gemma';
    return 'generic';
  }
  /** Inspect a directory as an Aila checkpoint (HF/ModelScope safetensors layout). */
  async function inspectAilaDir(full, depth0) {
    let names;
    try { names = await fsp.readdir(full, { withFileTypes: true }); } catch { return null; }
    const fileNames = names.filter((d) => d.isFile()).map((d) => d.name);
    if (!fileNames.includes('config.json')) return null;
    if (fileNames.includes('adapter_config.json')) return null; // LoRA adapter, not a runnable model
    const stfs = names.filter((d) => d.isFile() && /\.safetensors$/i.test(d.name));
    if (!stfs.length) return null;
    let cfg;
    try { cfg = JSON.parse(await fsp.readFile(path.join(full, 'config.json'), 'utf8')); } catch { return null; }
    const arch = String(cfg?.architectures?.[0] || cfg?.model_type || '').toLowerCase();
    const dirName = path.basename(full);
    const draft = isDraftName(dirName) || /dflash|draft/i.test(arch);
    let bytes = 0;
    for (const f of stfs) { try { bytes += (await fsp.stat(path.join(full, f.name))).size; } catch { /* ignore */ } }
    const tc = cfg?.text_config || cfg || {};
    const context = Number(tc.max_position_embeddings || cfg?.max_position_embeddings || tc.max_context_len || 0) || null;
    return {
      draft, dir: full, name: dirName, depth0,
      sizeMB: Math.round(bytes / 1048576), arch,
      family: ailaFamily(arch, dirName),
      vision: ailaVision(cfg, arch, dirName),
      trainedContext: context,
    };
  }
  async function scanModels() {
    const roots = settings.modelDirs.filter((d) => d && existsSync(d));
    const found = [];
    const ailaMain = [];
    const ailaDrafts = [];
    const seen = new Set();
    async function walk(dir, depth) {
      let names;
      try { names = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
      for (const de of names) {
        const full = path.join(dir, de.name);
        if (de.isDirectory()) {
          const aila = await inspectAilaDir(full, depth);
          if (aila) {
            if (aila.draft) { if (aila.sizeMB >= 10) ailaDrafts.push(aila); }
            else if (aila.sizeMB >= 50) ailaMain.push(aila);
            continue; // model dir contents are never GGUF model dirs
          }
          if (depth < 2) await walk(full, depth + 1);
          continue;
        }
        if (!/\.gguf$/i.test(de.name) || /mmproj/i.test(de.name)) continue;
        let st;
        try { st = await fsp.stat(full); } catch { continue; }
        if (st.size < 20 * 1024 * 1024) continue; // skip tiny metadata files
        if (seen.has(full)) continue;
        seen.add(full);
        found.push({ file: full, name: de.name, dir, sizeMB: Math.round(st.size / 1048576) });
      }
    }
    for (const r of roots) await walk(r, 0);
    models = [];
    const used = new Set();
    const uniqueId = (rawName) => {
      let id = slug(rawName);
      while (used.has(id)) id += '-2';
      used.add(id);
      return id;
    };
    // Aila checkpoint models (safetensors dirs)
    const draftTokens = (s) => new Set(String(s).toLowerCase().replace(/[-_.]+/g, ' ').split(/\s+/)
      .filter((t) => t.length > 1 && !/^(dflash2?|draft|model|instruct|bnb|nf4|mlx|4bit|4|agent|q2|q4|v\d+)$/.test(t)));
    for (const a of ailaMain) {
      const id = uniqueId(a.name);
      let draftDir = null;
      if (settings.draftModelDir && existsSync(settings.draftModelDir)) {
        draftDir = settings.draftModelDir;
      } else {
        const mt = draftTokens(a.name);
        let best = null, bestScore = 0;
        for (const d of ailaDrafts) {
          let score = 0;
          for (const t of draftTokens(d.name)) if (mt.has(t)) score++;
          if (score > bestScore) { bestScore = score; best = d; }
        }
        if (best) draftDir = best.dir;
      }
      models.push({
        id, name: a.name, file: a.dir, dir: a.dir, sizeMB: a.sizeMB, mmproj: null, mmprojSizeMB: 0,
        runtime: 'aila', vision: a.vision, draftDir,
        arch: a.arch, family: a.family, thinkingFormat: 'openai', trainedContext: a.trainedContext,
        warnings: backends.some((b) => b.kind === 'aila') ? [] : ['未检测到 Aila 后端（AilaServer.exe），加载前请配置 backendDirs'],
      });
    }
    for (const m of found) {
      const id = uniqueId(m.name);
      // projector: same directory, its "mmproj" subdirectory, or the parent's "mmproj" subdirectory;
      // prefer the candidate whose name shares the most tokens with the model file name.
      let mmproj = null, mmprojSizeMB = 0;
      try {
        const lookDirs = [m.dir, path.join(m.dir, 'mmproj'), path.join(path.dirname(m.dir), 'mmproj')];
        const seenDirs = new Set();
        const cands = [];
        for (const d of lookDirs) {
          if (seenDirs.has(d) || !existsSync(d)) continue;
          seenDirs.add(d);
          let sib;
          try { sib = await fsp.readdir(d, { withFileTypes: true }); } catch { continue; }
          for (const f of sib) {
            if (f.isFile() && /mmproj/i.test(f.name) && /\.gguf$/i.test(f.name)) cands.push(path.join(d, f.name));
          }
        }
        if (cands.length) {
          const tokens = (s) => new Set(s.toLowerCase().replace(/\.gguf$/i, '').split(/[^a-z0-9.]+/).filter((t) => t.length > 2 && !/^(mmproj|model|instruct|f16|f32|bf16|q4|q8|gguf|vl|it)$/.test(t)));
          const mt = tokens(m.name);
          let best = cands[0], bestScore = -1;
          for (const c of cands) {
            const ct = tokens(path.basename(c));
            let score = 0;
            for (const t of ct) if (mt.has(t)) score++;
            if (score > bestScore) { bestScore = score; best = c; }
          }
          const st = await fsp.stat(best);
          mmproj = best;
          mmprojSizeMB = Math.round(st.size / 1048576);
        }
      } catch { /* none */ }
      let meta;
      try { meta = await readGgufMeta(m.file); } catch (e) { meta = { ok: false, error: e.message }; }
      const profile = buildProfile(meta, !!mmproj);
      models.push({
        id, name: m.name.replace(/\.gguf$/i, ''), file: m.file, sizeMB: m.sizeMB, mmproj, mmprojSizeMB, dir: m.dir,
        runtime: 'llama', vision: !!mmproj, draftDir: null,
        arch: profile.arch || '', family: profile.family, thinkingFormat: profile.thinkingFormat,
        trainedContext: profile.maxContext || null, warnings: profile.warnings,
      });
    }
    models.sort((a, b) => a.name.localeCompare(b.name));
  }

  // ---------------------------------------------------------------- llama-server
  function ailaKvType() {
    const k = String(settings.kvType || '').toLowerCase();
    if (k === 'bf16' || k === 'f16') return 'bf16';
    if (k === 'int8') return 'int8';
    return 'auto';
  }
  function buildArgs(m, opts = {}) {
    if (m.runtime === 'aila') {
      const a = ['--model', m.file, '--model-id', m.id, '--host', '127.0.0.1', '--port', String(settings.upstreamPort)];
      a.push('--context', String(Math.max(32, Math.min(1048576, Number(settings.contextSize) || 4096))));
      a.push('--kv-type', ailaKvType());
      if (Number(settings.threads) > 0) a.push('--cpu-threads', String(Math.min(18, Number(settings.threads))));
      if (m.family === 'qwen4exp') a.push('--ple-host-ram');
      const draft = (settings.draftModelDir && existsSync(settings.draftModelDir)) ? settings.draftModelDir : m.draftDir;
      if (draft) a.push('--dflash2-model', draft, '--dflash2-quant', 'nf4');
      a.push('--mtp=auto', '--no-webui', '--log-level', 'info');
      return a;
    }
    const kv = opts.kvType || settings.kvType;
    const ngl = opts.ngpuLayers ?? settings.ngpuLayers;
    const a = ['-m', m.file, '--host', '127.0.0.1', '--port', String(settings.upstreamPort)];
    if (m.mmproj) a.push('--mmproj', m.mmproj);
    if (opts.mmprojOffload === false) a.push('--no-mmproj-offload');
    a.push('-ngl', String(ngl));
    a.push('-c', String(settings.contextSize));
    a.push('-b', '1024', '-ub', '256');
    a.push('-fa', settings.flashAttn ? 'on' : 'off');
    a.push('-ctk', kv, '-ctv', kv);
    if (settings.threads > 0) a.push('-t', String(settings.threads));
    if (settings.parallel > 1) a.push('--parallel', String(settings.parallel));
    a.push('--jinja', '--metrics', '--alias', m.id);
    a.push('--temp', '0.7', '--top-k', '40', '--top-p', '0.95', '--min-p', '0.05', '--repeat-penalty', '1.1');
    return a;
  }

  function httpGetJson(port, pathname, timeout = 2000) {
    return new Promise((resolve) => {
      const req = httpRequest({ host: '127.0.0.1', port, path: pathname, method: 'GET', timeout }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
      });
      req.on('error', () => resolve(null));
      req.on('timeout', () => { req.destroy(); resolve(null); });
      req.end();
    });
  }

  async function waitHealthy(timeoutSec) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutSec * 1000) {
      if (loadAbort) throw new Error('加载已取消');
      if (disposed) throw new Error('plugin disposed');
      if (!proc || proc.exitCode !== null) throw new Error('推理服务进程提前退出: ' + (lastError || '见日志'));
      const r = await httpGetJson(settings.upstreamPort, '/health', 1500);
      if (r && r.status === 200) {
        try {
          const j = JSON.parse(r.body);
          const st = String(j?.status ?? '').toLowerCase();
          if (j && (st === '' || st === 'ok' || st === 'ready' || st === 'degraded' || st === 'no slot available')) return;
        } catch { return; }
      }
      await sleep(400);
    }
    throw new Error(`等待推理服务就绪超时 (${timeoutSec}s)`);
  }

  async function stopLlama(reason = '') {
    const p = proc;
    proc = null;
    loaded = null;
    if (p && p.exitCode === null) {
      log(`[stop] 卸载模型 ${reason || '(用户操作)'} pid=${p.pid}`);
      try { spawnSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { try { p.kill('SIGKILL'); } catch { /* ignore */ } }
      await sleep(400);
    }
  }

  function startLlama(m, backend, opts = {}) {
    const args = buildArgs(m, opts);
    lastError = '';
    if (backend.kind === 'aila' && backend.worker) {
      const mi = args.indexOf('--model');
      if (mi >= 0) args.splice(mi + 2, 0, '--worker', backend.worker);
      else args.push('--worker', backend.worker);
    }
    log(`[start] ${path.basename(backend.exe)} (${backend.kind}) ${args.join(' ')}`);
    const p = spawn(backend.exe, args, { cwd: backend.dir, env: envFor(backend), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    proc = p;
    p.stdout.on('data', (d) => log(d.toString('utf8')));
    p.stderr.on('data', (d) => log(d.toString('utf8')));
    p.on('exit', (code, signal) => {
      log(`[exit] ${path.basename(backend.exe)} 退出 code=${code} signal=${signal || ''}`);
      if (proc === p) { proc = null; loaded = null; }
      if (code !== 0 && code !== null && !loadAbort) lastError = `${path.basename(backend.exe)} 退出码 ${code}`;
    });
    p.on('error', (e) => { lastError = 'spawn failed: ' + e.message; log('[error] ' + e.message); });
    return p;
  }

  async function loadModel(modelId) {
    const m = models.find((x) => x.id === modelId);
    if (!m) throw new Error('未找到模型: ' + modelId);
    if (loaded && loaded.id === modelId && proc && proc.exitCode === null) return;
    const backend = chooseBackend(m);
    if (!backend) throw new Error(m.runtime === 'aila'
      ? '没有可用的 Aila 后端（需要含 AilaServer.exe 与 aila_runtime/AilaWorker.exe 的目录），请在设置里配置后端目录'
      : '没有可用的 llama.cpp 后端，请在设置里配置后端目录');
    await stopLlama('切换模型');
    loading = modelId;
    loadingSince = Date.now();
    loadAbort = false;
    // Attempt list: the user's settings first, then progressively more conservative
    // combinations. The 35B Qwen3.5 model crashes in ggml_sycl_op_mul_mat with q4_0 KV
    // on this SYCL build, so q8_0 is the first fallback for any q4_0 request.
    // Small standard-attention models (e.g. Qwen3-VL-8B) need q4_0 KV to fit a very large
    // context, while the 35B MoE crashes in SYCL with q4_0 KV and needs q8_0.
    const attempts = [];
    if (m.runtime === 'aila') {
      attempts.push({});
    } else {
      const preferQ4 = settings.kvType === 'q8_0' && Number(settings.contextSize) > 65536 && (Number(m.sizeMB) || 0) < 9000;
      attempts.push({ kvType: preferQ4 ? 'q4_0' : settings.kvType, ngpuLayers: settings.ngpuLayers, mmprojOffload: true });
      if (settings.kvType !== 'q8_0' || preferQ4) attempts.push({ kvType: 'q8_0', ngpuLayers: settings.ngpuLayers, mmprojOffload: true });
      attempts.push({ kvType: 'q8_0', ngpuLayers: Math.max(1, Math.min(Number(settings.ngpuLayers) || 99, 20)), mmprojOffload: false });
    }
    let lastErr = null;
    try {
      for (let i = 0; i < attempts.length; i++) {
        const att = attempts[i];
        if (loadAbort) throw new Error('加载已取消');
        try {
          startLlama(m, backend, att);
          await waitHealthy(settings.loadTimeoutSec);
          if (loadAbort) throw new Error('加载已取消');
          const draft = (settings.draftModelDir && existsSync(settings.draftModelDir)) ? settings.draftModelDir : m.draftDir || null;
          loaded = m.runtime === 'aila'
            ? { id: m.id, name: m.name, pid: proc.pid, backend: backend.kind, runtime: 'aila', startedAt: nowIso(), contextSize: Number(settings.contextSize), kvType: ailaKvType(), draftDir: draft }
            : { id: m.id, name: m.name, pid: proc.pid, backend: backend.kind, runtime: 'llama', startedAt: nowIso(), contextSize: settings.contextSize, kvType: att.kvType, ngpuLayers: att.ngpuLayers };
          log(`[ready] ${m.id} 已在 ${settings.upstreamPort} 就绪（${m.runtime === 'aila' ? 'Aila kv=' + ailaKvType() + (draft ? ' + DFlash2' : '') : 'kv=' + att.kvType + ', ngl=' + att.ngpuLayers}${i > 0 ? '，回退参数' : ''}）`);
          lastErr = null;
          break;
        } catch (e) {
          lastErr = e;
          if (loadAbort) break;
          log(`[retry] 第 ${i + 1} 次加载失败: ${e.message}${i + 1 < attempts.length ? '，尝试更保守的参数' : ''}`);
          await stopLlama('加载失败重试');
        }
      }
      if (lastErr) throw lastErr;
    } catch (e) {
      if (loadAbort) {
        await stopLlama('请求已停止，取消加载');
        lastError = '加载已取消（对话已停止）';
        loadCooldown.set(modelId, Date.now() + 60000);
        log('[cancel] 加载已取消: ' + modelId);
      }
      throw e;
    } finally {
      loading = null;
      loadingSince = null;
      loadAbort = false;
    }
  }

  function runSerial(fn) {
    const next = loadChain.then(fn, fn);
    loadChain = next.catch(() => {});
    return next;
  }
  // Coalesce concurrent waits for the same model: retries from a client must join the
  // in-flight load instead of queueing another loadModel (which would kill and restart
  // llama-server and keep it loading forever).
  let inflightLoad = null;
  function ensureLoaded(modelId) {
    if (loaded && loaded.id === modelId && proc && proc.exitCode === null) return Promise.resolve();
    if (inflightLoad && inflightLoad.id === modelId) return inflightLoad.promise;
    if (inflightLoad) loadAbort = true; // switching to a different model: cancel the current load
    const entry = { id: modelId, promise: null };
    entry.promise = runSerial(() => loadModel(modelId)).finally(() => {
      if (inflightLoad === entry) inflightLoad = null;
    });
    inflightLoad = entry;
    return entry.promise;
  }
  const unloadModel = () => { loadAbort = true; return runSerial(async () => { await stopLlama('手动卸载'); }); };

  // ---------------------------------------------------------------- model self-test
  const TEST_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAACLSURBVHhe7dAhAQBADIDAJVn/UN9l76kA4gySebtnNgw2DWCwaQCDTQMYbBrAYNMABpsGMNg0gMGmAQw2DWCwaQCDTQMYbBrAYNMABpsGMNg0gMGmAQw2DWCwaQCDTQMYbBrAYNMABpsGMNg0gMGmAQw2DWCwaQCDTQMYbBrAYNMABpsGMNg0gMHmA+xncfBUukEyAAAAAElFTkSuQmCC';

  function postUpstream(payload, timeoutMs = 180000) {
    return new Promise((resolve) => {
      const t0 = Date.now();
      const data = Buffer.from(JSON.stringify(payload), 'utf8');
      const req = httpRequest({ host: '127.0.0.1', port: settings.upstreamPort, path: '/v1/chat/completions', method: 'POST', headers: { 'content-type': 'application/json', 'content-length': data.length } }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          let j = null;
          try { j = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* ignore */ }
          resolve({ ...(j || {}), _ms: Date.now() - t0, _status: res.statusCode, _error: j ? undefined : Buffer.concat(chunks).toString('utf8').slice(0, 200) });
        });
      });
      req.on('error', (e) => resolve({ _error: e.message, _ms: Date.now() - t0 }));
      req.on('timeout', () => { req.destroy(); resolve({ _error: 'timeout', _ms: Date.now() - t0 }); });
      req.setTimeout(timeoutMs);
      req.end(data);
    });
  }

  async function verifyModel(modelId) {
    const m = models.find((x) => x.id === modelId);
    if (!m) throw new Error('未找到模型: ' + modelId);
    return runSerial(async () => {
      const result = { status: 'ok', checks: {}, warnings: [...(m.warnings || [])], testedAt: nowIso(), arch: m.arch || '', thinkingFormat: m.thinkingFormat || 'openai' };
      try {
        await loadModel(modelId);
        result.checks.load = { ok: true };
      } catch (e) {
        result.status = 'failed';
        result.checks.load = { ok: false, error: e.message };
        result.warnings.push('模型加载失败：' + e.message);
        validations[modelId] = result; saveValidations();
        log(`[verify] ${modelId}: failed（加载失败）`);
        return result;
      }
      const talk = (content) => [{ role: 'user', content }];
      const kw = m.runtime === 'aila' ? { enable_thinking: false } : { chat_template_kwargs: { enable_thinking: false } };
      // 1) plain chat
      const chat = await postUpstream({ model: modelId, messages: talk('只回复一个字：好'), max_tokens: 24, temperature: 0.1, stream: false, ...kw });
      const chatText = String(chat?.choices?.[0]?.message?.content || '').trim();
      result.checks.chat = { ok: !!chatText, ms: chat?._ms, text: chatText.slice(0, 40), error: chat?._error || (chat?._status && chat._status !== 200 ? 'HTTP ' + chat._status : undefined) };
      if (!result.checks.chat.ok) {
        result.status = 'failed';
        result.warnings.push('对话自检失败：模型没有返回正文（可能是对话模板/思考模式问题）');
      }
      // 2) tool calling
      if (result.status !== 'failed') {
        const tool = await postUpstream({
          model: modelId, messages: talk('请调用 get_weather 工具查一下北京现在的天气。'),
          tools: [{ type: 'function', function: { name: 'get_weather', description: 'Get the current weather of a city.', parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] } } }],
          tool_choice: 'auto', max_tokens: 128, temperature: 0.1, stream: false, ...kw,
        });
        const tc = tool?.choices?.[0]?.message?.tool_calls;
        result.checks.tools = { ok: Array.isArray(tc) && tc.length > 0, ms: tool?._ms };
        if (!result.checks.tools.ok) {
          if (result.status === 'ok') result.status = 'warning';
          result.warnings.push('工具调用自检未通过：模型没有返回 tool_calls（DSH 的工具/技能可能不可用，普通对话不受影响）');
        }
        // 3) vision
        if (m.mmproj || m.vision) {
          const vis = await postUpstream({
            model: modelId,
            messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,' + TEST_PNG } }, { type: 'text', text: '这张图主要是什么颜色？只回答颜色。' }] }],
            max_tokens: 24, temperature: 0.1, stream: false, ...kw,
          });
          const vt = String(vis?.choices?.[0]?.message?.content || '').trim();
          result.checks.vision = { ok: !!vt, ms: vis?._ms, text: vt.slice(0, 40), error: vis?._error };
          if (!result.checks.vision.ok) {
            if (result.status === 'ok') result.status = 'warning';
            result.warnings.push('视觉自检未通过：带图请求没有返回内容（视觉权重/模板可能不匹配）');
          }
        }
      }
      validations[modelId] = result; saveValidations();
      log(`[verify] ${modelId}: ${result.status}（chat=${result.checks.chat?.ok} tools=${result.checks.tools?.ok}${(m.mmproj || m.vision) ? ' vision=' + result.checks.vision?.ok : ''}）`);
      return result;
    });
  }

  // ---------------------------------------------------------------- router
  function readBody(req, limit = 200 * 1024 * 1024) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      req.on('data', (c) => { size += c.length; if (size > limit) { reject(new Error('body too large')); req.destroy(); } else chunks.push(c); });
      req.on('end', () => resolve(Buffer.concat(chunks)));
      req.on('error', reject);
    });
  }

  function proxyToUpstream(req, res, body, method) {
    const headers = { ...req.headers, host: `127.0.0.1:${settings.upstreamPort}` };
    if (body) headers['content-length'] = String(body.length);
    delete headers['accept-encoding'];
    return new Promise((resolve) => {
      const up = httpRequest({ host: '127.0.0.1', port: settings.upstreamPort, path: req.url, method, headers }, (ur) => {
        try { res.writeHead(ur.statusCode || 502, ur.headers); } catch { /* ignore */ }
        ur.pipe(res);
        ur.on('end', resolve);
        ur.on('error', resolve);
      });
      up.on('error', (e) => {
        try { res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ error: { message: 'llama-server 上游错误: ' + e.message, type: 'router_error' } })); } catch { /* ignore */ }
        resolve();
      });
      if (body) up.write(body);
      up.end();
    });
  }

  function fallbackModelsJson() {
    return JSON.stringify({ object: 'list', data: models.map((m) => ({ id: m.id, object: 'model', owned_by: 'local', created: 0 })) });
  }

  async function handleRouter(req, res) {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    try {
      if (req.method === 'OPTIONS') { res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,OPTIONS' }); res.end(); return; }
      if (pathname === '/health') {
        const ok = !!(loaded && proc && proc.exitCode === null);
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ status: ok ? 'ok' : 'idle', loaded, loading, models: models.map((m) => m.id) }));
        return;
      }
      if (pathname === '/v1/models' && req.method === 'GET') {
        if (loaded && proc && proc.exitCode === null) return void await proxyToUpstream(req, res, null, 'GET');
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        res.end(fallbackModelsJson());
        return;
      }
      const body = req.method === 'GET' || req.method === 'HEAD' ? null : await readBody(req);
      let modelId = null;
      if (body && body.length && pathname.startsWith('/v1/')) {
        try { const j = JSON.parse(body.toString('utf8')); modelId = typeof j.model === 'string' ? j.model : null; } catch { /* not json */ }
      }
      if (modelId && pathname !== '/v1/models') {
        if (!models.some((m) => m.id === modelId)) {
          res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: { message: `模型 "${modelId}" 未注册。已注册: ${models.map((m) => m.id).join(', ')}`, type: 'model_not_found' } }));
          return;
        }
        if (settings.autoLoadOnRequest && (!loaded || loaded.id !== modelId || !proc || proc.exitCode !== null)) {
          if (validations[modelId]?.status === 'failed') {
            res.writeHead(503, { 'content-type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ error: { message: `模型 ${modelId} 未通过自检（${(validations[modelId].warnings || []).slice(-1)[0] || '见本地 AI 面板'}），已拒绝自动加载`, type: 'model_incompatible' } }));
            return;
          }
          const until = loadCooldown.get(modelId) || 0;
          if (Date.now() < until) {
            res.writeHead(503, { 'content-type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ error: { message: `模型 ${modelId} 的加载被用户停止，稍后再试或手动加载`, type: 'load_cancelled' } }));
            return;
          }
          pendingLoadWaiters++;
          let settled = false;
          const leave = (aborted) => {
            if (settled) return;
            settled = true;
            pendingLoadWaiters = Math.max(0, pendingLoadWaiters - 1);
            if (aborted && loading && pendingLoadWaiters === 0) {
              loadAbort = true;
              log('[cancel] 客户端已停止请求，取消加载 ' + loading);
            }
          };
          res.on('close', () => leave(!res.writableEnded));
          try { await ensureLoaded(modelId); } finally { leave(false); }
          if (res.destroyed) return;
          if (!validations[modelId]) {
            verifyModel(modelId).then((v) => { if (v.status === 'failed') syncProvider(); }).catch((e) => log('[verify] ' + e.message));
          }
        } else if (!loaded || loaded.id !== modelId || !proc || proc.exitCode !== null) {
          res.writeHead(503, { 'content-type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: { message: `模型 ${modelId} 未加载；请先在本地 AI 面板加载，或开启自动加载`, type: 'model_not_loaded' } }));
          return;
        }
      } else if (!loaded || !proc || proc.exitCode !== null) {
        res.writeHead(503, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: { message: '没有加载任何本地模型', type: 'model_not_loaded' } }));
        return;
      }
      await proxyToUpstream(req, res, body, req.method);
    } catch (e) {
      lastError = e.message;
      log('[error] ' + e.message);
      try { res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ error: { message: e.message, type: 'router_error' } })); } catch { /* ignore */ }
    }
  }

  function startRouter() {
    router = createServer((req, res) => { handleRouter(req, res).catch(() => {}); });
    router.on('error', (e) => { lastError = 'router listen failed: ' + e.message; log('[error] ' + lastError); });
    router.listen(settings.routerPort, '127.0.0.1', () => { routerListening = true; log(`[router] listening http://127.0.0.1:${settings.routerPort}`); });
  }

  // ---------------------------------------------------------------- gpu / power
  function hasNvidia() { return spawnSync('nvidia-smi', ['--query-gpu=name', '--format=csv,noheader'], { timeout: 4000, encoding: 'utf8' }).status === 0; }

  function sampleGpu() {
    if (!hasNvidia()) { gpu = null; return; }
    try {
      const r = spawnSync('nvidia-smi', ['--query-gpu=name,temperature.gpu,power.draw,power.limit,memory.used,memory.total', '--format=csv,noheader,nounits'], { timeout: 4000, encoding: 'utf8' });
      if (r.status === 0) {
        const [name, temp, draw, limit, memUsed, memTotal] = (r.stdout || '').trim().split('\n')[0].split(',').map((s) => s.trim());
        gpu = { name, temp: Number(temp), powerDraw: Number(draw), powerLimit: Number(limit), memUsed: Number(memUsed), memTotal: Number(memTotal) };
      }
    } catch { /* ignore */ }
  }

  function applyPowerLimit() {
    const w = Number(settings.powerLimitWatts) || 0;
    if (w <= 0) { powerStatus = { applied: false, message: '未设置显卡功耗上限', time: nowIso() }; return; }
    if (hasNvidia()) {
      const r = spawnSync('nvidia-smi', ['-pl', String(w)], { timeout: 6000, encoding: 'utf8' });
      const out = strip((r.stdout || '') + (r.stderr || '')).trim();
      powerStatus = { applied: r.status === 0, message: r.status === 0 ? `NVIDIA 功耗上限已设为 ${w} W` : `设置失败（需管理员）: ${out}`, time: nowIso() };
      log('[power] ' + powerStatus.message);
    } else {
      powerStatus = { applied: false, message: '未找到 nvidia-smi；Intel/AMD 请在驱动面板限制功耗，本插件不运行压测，使用保守的上下文与批大小', time: nowIso() };
      log('[power] ' + powerStatus.message);
    }
  }

  let monitorTimer = null;
  let watchTimer = null;
  const watchers = [];

  function scheduleAutoSync(reason) {
    if (watchTimer) clearTimeout(watchTimer);
    watchTimer = setTimeout(() => {
      watchTimer = null;
      rescan(true).then(() => log(`[auto] ${reason}，已重新扫描并同步 DSH 模型列表`)).catch((e) => log('[auto] ' + e.message));
    }, 1200);
  }

  function watchModelDirs() {
    for (const dir of settings.modelDirs || []) {
      if (!dir || !existsSync(dir)) continue;
      try {
        const w = watch(dir, { recursive: true, persistent: false }, () => scheduleAutoSync(`模型目录有变化 (${dir})`));
        w.on('error', () => {});
        watchers.push(w);
      } catch (e) { log('[watch] ' + dir + ': ' + e.message); }
    }
  }

  function monitor() {
    if (!gpu) sampleGpu();
    if (gpu && gpu.temp > settings.tempLimitC && loaded) {
      log(`[safety] GPU ${gpu.temp}°C 超过阈值 ${settings.tempLimitC}°C，自动卸载 ${loaded.id}`);
      lastError = `GPU 温度 ${gpu.temp}°C 超过阈值，已自动卸载`;
      unloadModel().catch(() => {});
    }
  }

  // ---------------------------------------------------------------- DSH provider sync
  function providerModels() {
    const cap = Number(settings.contextSize) || 8192;
    return models.filter((m) => validations[m.id]?.status !== 'failed').map((m) => ({
      id: m.id,
      name: `${m.name}${(m.mmproj || m.vision) ? ' · 多模态' : ''}（本地·${m.runtime === 'aila' ? 'Aila' : 'llama.cpp'}）`,
      contextWindow: Math.max(512, Math.min(cap, Number(m.trainedContext) || cap)),
      maxTokens: Number(settings.maxTokens) || 4096,
      input: (m.mmproj || m.vision) ? ['text', 'image'] : ['text'],
      reasoningEfforts: false,
      compat: {
        supportsStore: false,
        supportsDeveloperRole: false,
        supportsReasoningEffort: false,
        maxTokensField: 'max_tokens',
        thinkingFormat: m.thinkingFormat || 'openai',
      },
    }));
  }

  async function ensureCredential() {
    try {
      const credentials = ctx.get('credentials');
      if (!credentials) return;
      const ref = 'LOCAL_AI_API_KEY'; // credentialRef() only brands the string
      const info = await credentials.describe(ref);
      if (!info || !info.configured) await credentials.set(ref, 'local-no-key');
    } catch (e) { log('[credential] ' + e.message); }
  }

  function findProviderEntry() {
    try {
      const editor = ctx.get('configEditor');
      if (!editor) return null;
      return editor.entries().find((e) => e?.options?.id === 'local-ai-provider') || null;
    } catch { return null; }
  }

  async function syncProvider(force = false) {
    try {
      const list = providerModels();
      if (!list.length) { providerState = { synced: false, lastSyncAt: null, error: '模型目录里没有发现 GGUF 或 Aila 模型目录' }; return; }
      const editor = ctx.get('configEditor');
      const entry = findProviderEntry();
      if (!editor || !entry) { providerState = { synced: false, lastSyncAt: null, error: 'profile 中没有 local-ai-provider 行（可能被手动删除）' }; return; }
      const cfg = {
        displayName: '本地 AI（llama.cpp / Aila）',
        models: list,
        defaultContextWindow: Number(settings.contextSize) || 8192,
        defaultMaxTokens: Number(settings.maxTokens) || 4096,
        baseURL: `http://127.0.0.1:${settings.routerPort}/v1`,
      };
      const payloadKey = JSON.stringify(cfg);
      if (!force && providerState.synced && payloadKey === lastProviderPayload) return;
      await ensureCredential();
      await hmrEscape(() => editor.editRow(entry, (current) => ({ ...current, ...cfg })));
      lastProviderPayload = payloadKey;
      providerState = { synced: true, lastSyncAt: nowIso(), error: '' };
      log(`[provider] 已同步 ${list.length} 个模型到 DSH（${list.map((m) => m.id).join(', ')}）`);
    } catch (e) {
      providerState = { synced: false, lastSyncAt: nowIso(), error: e.message };
      log('[provider] ' + e.message);
    }
  }

  async function rescan(sync = true) {
    scanLock = scanLock.then(async () => {
      await scanBackends();
      await scanModels();
      if (sync) await syncProvider();
    }, async () => { await scanBackends(); await scanModels(); if (sync) await syncProvider(); });
    await scanLock;
  }

  // ---------------------------------------------------------------- state / routes
  function state() {
    return {
      ok: true,
      settings,
      backends: backends.map((b) => ({ kind: b.kind, dir: b.dir, devices: b.devices || '', error: b.error || '' })),
      models: models.map((m) => ({ ...m, validation: validations[m.id] || null })),
      loaded,
      loading,
      loadingSince,
      gpu,
      power: powerStatus,
      provider: providerState,
      lastError,
      router: { port: settings.routerPort, listening: routerListening },
      logs: logs.slice(-120),
    };
  }

  ctx.inject(['connection'], (c) => {
    const routes = [
      { path: `${API}/state`, methods: ['GET'], requestBody: 'buffered', fetch: async () => jsonResponse(200, state()) },
      { path: `${API}/logs`, methods: ['GET'], requestBody: 'buffered', fetch: async () => jsonResponse(200, { logs: logs.slice(-300) }) },
      { path: `${API}/rescan`, methods: ['POST'], requestBody: 'buffered', fetch: async () => { await rescan(); return jsonResponse(200, state()); } },
      { path: `${API}/unload`, methods: ['POST'], requestBody: 'buffered', fetch: async () => { await unloadModel(); return jsonResponse(200, state()); } },
      { path: `${API}/load`, methods: ['POST'], requestBody: 'buffered', fetch: async (request) => {
        let body = {};
        try { body = await request.json(); } catch { /* ignore */ }
        const id = body && typeof body.modelId === 'string' ? body.modelId : '';
        if (!id) return jsonResponse(400, { error: 'missing modelId' });
        if (!models.some((m) => m.id === id)) return jsonResponse(404, { error: 'unknown model: ' + id });
        loadCooldown.delete(id);
        ensureLoaded(id)
          .then(() => { if (!validations[id]) verifyModel(id).catch((e) => log('[verify] ' + e.message)); })
          .catch((e) => { lastError = e.message; log('[error] ' + e.message); });
        return jsonResponse(200, { accepted: true, modelId: id });
      } },
      { path: `${API}/verify`, methods: ['POST'], requestBody: 'buffered', fetch: async (request) => {
        let body = {};
        try { body = await request.json(); } catch { /* ignore */ }
        const id = body && typeof body.modelId === 'string' ? body.modelId : '';
        if (!id) return jsonResponse(400, { error: 'missing modelId' });
        if (!models.some((m) => m.id === id)) return jsonResponse(404, { error: 'unknown model: ' + id });
        try {
          const validation = await verifyModel(id);
          await syncProvider();
          return jsonResponse(200, { ok: true, modelId: id, validation, state: state() });
        } catch (e) {
          return jsonResponse(500, { ok: false, error: e.message });
        }
      } },
      { path: `${API}/settings`, methods: ['POST'], requestBody: 'buffered', fetch: async (request) => {
        let body = {};
        try { body = await request.json(); } catch { return jsonResponse(400, { error: 'bad json' }); }
        const keys = ['backendId', 'contextSize', 'maxTokens', 'ngpuLayers', 'kvType', 'flashAttn', 'threads', 'parallel', 'powerLimitWatts', 'tempLimitC', 'autoLoadOnRequest', 'modelDirs', 'backendDirs', 'runtimeDllDir', 'draftModelDir'];
        const before = JSON.stringify(settings);
        for (const k of keys) if (body && Object.prototype.hasOwnProperty.call(body, k)) settings[k] = body[k];
        settings.contextSize = Math.max(512, Math.min(262144, Number(settings.contextSize) || 8192));
        settings.maxTokens = Math.max(256, Math.min(65536, Number(settings.maxTokens) || 4096));
        settings.ngpuLayers = Number(settings.ngpuLayers) || 0;
        settings.threads = Number(settings.threads) || 0;
        settings.parallel = Number(settings.parallel) || 1;
        settings.powerLimitWatts = Number(settings.powerLimitWatts) || 0;
        settings.tempLimitC = Number(settings.tempLimitC) || 88;
        saveSettings();
        applyPowerLimit();
        const changed = before !== JSON.stringify(settings);
        if (changed) {
          await rescan();
          await syncProvider();
          const needReload = loaded && ['backendId', 'contextSize', 'ngpuLayers', 'kvType', 'flashAttn', 'threads', 'parallel', 'draftModelDir'].some((k) => JSON.parse(before)[k] !== settings[k]);
          if (needReload) ensureLoaded(loaded.id).catch((e) => { lastError = e.message; });
        }
        return jsonResponse(200, state());
      } },
    ];
    for (const r of routes) {
      try { const d = c.connection.fetch.register(r); if (typeof d === 'function') routeDisposers.push(d); } catch (e) { log('[route] ' + e.message); }
    }
  });

  // ---------------------------------------------------------------- lifecycle
  ctx.effect(() => {
    startRouter();
    ensureCredential().catch((e) => log('[credential] ' + e.message));
    // Scan models/backends, then sync the provider row through hmrEscape so the DSH model
    // list is up to date as soon as the plugin loads, without any manual action.
    rescan(false).then(() => syncProvider()).catch((e) => log('[startup] ' + e.message));
    watchModelDirs();
    applyPowerLimit();
    monitorTimer = setInterval(monitor, 8000);
    if (monitorTimer.unref) monitorTimer.unref();
    log('[plugin] dsh-local-ai host 已启动');
    return () => {
      disposed = true;
      if (monitorTimer) clearInterval(monitorTimer);
      if (watchTimer) clearTimeout(watchTimer);
      for (const w of watchers) { try { w.close(); } catch { /* ignore */ } }
      for (const d of routeDisposers) { try { d && d(); } catch { /* ignore */ } }
      try { router && router.close(); } catch { /* ignore */ }
      try { if (proc && proc.exitCode === null) spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* ignore */ }
      proc = null;
      loaded = null;
    };
  });
}

// touch 07:33:04

// hmr 07:36:54

// hmr 07:40:31

// cancel-on-abort 08:12:16

// coalesce-load 08:13:48

// cooldown 08:14:59

// stop-now 08:17:11

// fallback-kv + coalesce + cancel 00:22:23

// adapt-verify 00:49:53

// context-131072 + per-model kv 01:04:24
