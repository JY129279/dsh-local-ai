window.__ModuleLoader__.load({
  id: 'dsh-local-ai',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useRef, useCallback } = React;
    const PANEL_ID = 'local-ai';
    const API = '/api/local-ai/';

    async function api(path, body) {
      const opt = body === undefined
        ? { method: 'GET' }
        : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
      const r = await fetch(API + path, opt);
      const j = await r.json().catch(() => null);
      if (!r.ok) throw new Error((j && (j.error || j.message)) || ('HTTP ' + r.status));
      return j;
    }

    const CSS = `
.lai-root{--lai-bg:var(--dsw-alias-bg-base,#0e1116);--lai-card:var(--dsw-alias-bg-layer-1,#181b22);--lai-card2:var(--dsw-alias-bg-layer-2,#20242d);--lai-line:var(--dsw-alias-border-l1,rgba(127,127,127,.24));--lai-line2:var(--dsw-alias-border-l2,rgba(127,127,127,.42));--lai-text:var(--dsw-alias-label-primary,#eceef2);--lai-muted:var(--dsw-alias-label-secondary,#9aa1ad);--lai-ok:var(--dsw-alias-state-success-primary,#35c07d);--lai-warn:var(--dsw-alias-state-warn-primary,#e0a740);--lai-err:var(--dsw-alias-state-error-primary,#e5484d);--lai-accent:#4f8cff;
  box-sizing:border-box;height:100%;overflow:auto;color:var(--lai-text);background:var(--lai-bg);font:14px/1.6 var(--dsh-font-family-content,system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif)}
.lai-root *{box-sizing:border-box}
.lai-page{max-width:1060px;margin:0 auto;padding:26px 30px 64px}
.lai-head{display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;margin-bottom:18px}
.lai-brand{display:flex;align-items:center;gap:13px}
.lai-logo{width:42px;height:42px;border-radius:12px;display:flex;align-items:center;justify-content:center;border:1px solid var(--lai-line2);background:var(--lai-card);color:var(--lai-text)}
.lai-title{margin:0;font-size:21px;font-weight:650;letter-spacing:.2px}
.lai-sub{margin:2px 0 0;color:var(--lai-muted);font-size:12.5px}
.lai-pill{display:inline-flex;align-items:center;gap:7px;height:32px;padding:0 13px;border-radius:999px;border:1px solid var(--lai-line2);background:var(--lai-card);font-size:12.5px;color:var(--lai-text);white-space:nowrap}
.lai-dot{width:8px;height:8px;border-radius:50%;background:var(--lai-muted);flex:none}
.lai-dot.on{background:var(--lai-ok)}.lai-dot.load{background:var(--lai-warn)}.lai-dot.err{background:var(--lai-err)}
.lai-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;margin-bottom:16px}
.lai-stat{border:1px solid var(--lai-line);border-radius:12px;background:var(--lai-card);padding:10px 14px;min-width:0}
.lai-stat b{display:block;font-size:11px;font-weight:500;letter-spacing:.4px;color:var(--lai-muted);margin-bottom:1px}
.lai-stat span{display:block;font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lai-card{background:var(--lai-card);border:1px solid var(--lai-line);border-radius:16px;padding:18px 20px;margin-bottom:14px}
.lai-h2{margin:0 0 12px;font-size:14px;font-weight:600;color:var(--lai-text);display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.lai-h2 small{color:var(--lai-muted);font-weight:400;font-size:12px}
.lai-btn{appearance:none;height:34px;border:1px solid var(--lai-line2);background:transparent;color:var(--lai-text);border-radius:10px;padding:0 14px;font:inherit;font-size:13px;font-weight:500;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:6px;white-space:nowrap;transition:background .15s,border-color .15s,opacity .15s}
.lai-btn:hover{background:color-mix(in srgb,var(--lai-text) 8%,transparent);border-color:var(--lai-line2)}
.lai-btn:disabled{opacity:.65;cursor:default;background:transparent}
.lai-btn.primary{background:linear-gradient(180deg,#5c96ff,#3d78f0);border-color:#3d78f0;color:#fff;font-weight:600;min-width:76px}
.lai-btn.primary:hover{filter:brightness(1.07);background:linear-gradient(180deg,#5c96ff,#3d78f0)}
.lai-btn.primary:disabled{background:var(--lai-card2);border-color:var(--lai-line2);color:var(--lai-muted);opacity:1;filter:none}
.lai-btn.danger{color:var(--lai-err);border-color:color-mix(in srgb,var(--lai-err) 55%,transparent);min-width:76px}
.lai-btn.danger:hover{background:color-mix(in srgb,var(--lai-err) 12%,transparent)}
.lai-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.lai-model{display:flex;justify-content:space-between;align-items:center;gap:16px;padding:14px 16px;border:1px solid var(--lai-line);border-radius:12px;background:var(--lai-card2);margin-bottom:10px}
.lai-model:last-child{margin-bottom:0}
.lai-model.loaded{border-color:var(--lai-ok);box-shadow:inset 3px 0 0 var(--lai-ok)}
.lai-model-main{min-width:0;flex:1}
.lai-model-name{font-weight:600;font-size:14px;word-break:break-word;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.lai-model-meta{color:var(--lai-muted);font-size:12px;margin-top:3px;word-break:break-all}
.lai-tag{display:inline-block;padding:1px 7px;border-radius:6px;font-size:11px;border:1px solid var(--lai-line2);color:var(--lai-muted);font-weight:400}
.lai-tag.ok{color:var(--lai-ok);border-color:color-mix(in srgb,var(--lai-ok) 55%,transparent)}
.lai-tag.run{color:#fff;background:#2f9e68;border-color:#2f9e68}
.lai-tag.warn{color:var(--lai-warn);border-color:color-mix(in srgb,var(--lai-warn) 55%,transparent)}
.lai-tag.err{color:var(--lai-err);border-color:color-mix(in srgb,var(--lai-err) 55%,transparent)}
.lai-model-warn{font-size:12px;color:var(--lai-warn);margin-top:4px;line-height:1.5}
.lai-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:14px 16px}
.lai-field{display:flex;flex-direction:column;gap:6px;font-size:12px;color:var(--lai-muted);min-width:0}
.lai-field>span{font-weight:500}
.lai-field input,.lai-field select{width:100%;height:38px;background:var(--dsw-specific-input-major,var(--lai-card2));border:1px solid var(--lai-line2);color:var(--lai-text);border-radius:10px;padding:0 11px;font:inherit;font-size:13px;outline:none;transition:border-color .15s}
.lai-field input:focus,.lai-field select:focus{border-color:var(--lai-accent)}
.lai-field small{color:var(--lai-muted);font-size:11px;line-height:1.4}
.lai-pre{margin:0;background:var(--lai-card2);border:1px solid var(--lai-line);border-radius:12px;padding:12px 14px;max-height:280px;overflow:auto;white-space:pre-wrap;word-break:break-all;font:12px/1.6 Consolas,"Cascadia Mono",monospace;color:var(--lai-muted)}
.lai-msg{font-size:12.5px;padding:7px 12px;border-radius:9px;display:inline-block}
.lai-msg.err{color:var(--lai-err);background:color-mix(in srgb,var(--lai-err) 12%,transparent)}
.lai-msg.ok{color:var(--lai-ok);background:color-mix(in srgb,var(--lai-ok) 12%,transparent)}
.lai-dev{font:12px/1.55 Consolas,"Cascadia Mono",monospace;color:var(--lai-muted);white-space:pre-wrap;word-break:break-all;margin-top:3px}
.lai-empty{color:var(--lai-muted);font-size:13px;padding:6px 0}
.lai-presets{display:flex;gap:6px;flex-wrap:wrap}
.lai-presets button{font-size:11.5px;height:24px;padding:0 9px;border-radius:7px;border:1px solid var(--lai-line2);background:transparent;color:var(--lai-muted);cursor:pointer;font-family:inherit}
.lai-presets button:hover{color:var(--lai-text);border-color:var(--lai-accent)}
.lai-foot{color:var(--lai-muted);font-size:12px;margin-top:4px}
.lai-loading-note{display:flex;align-items:center;gap:8px;font-size:12.5px;color:var(--lai-muted);margin:0 0 8px}
.lai-loadbar{height:4px;border-radius:4px;background:color-mix(in srgb,var(--lai-accent) 16%,transparent);overflow:hidden;margin:0 0 14px}
.lai-loadbar>i{display:block;height:100%;width:36%;border-radius:4px;background:var(--lai-accent);animation:lai-indet 1.2s ease-in-out infinite}
.lai-spin{width:12px;height:12px;border-radius:50%;border:2px solid var(--lai-line2);border-top-color:var(--lai-accent);animation:lai-spin .8s linear infinite;display:inline-block;flex:none}
@keyframes lai-indet{0%{margin-left:-38%}100%{margin-left:102%}}
@keyframes lai-spin{to{transform:rotate(360deg)}}
`;

    function LocalAiIcon({ size }) {
      const s = typeof size === 'number' ? size : 20;
      return h('svg', { width: s, height: s, viewBox: '0 0 36 36', fill: 'none', 'aria-hidden': true, style: { display: 'block' } },
        h('rect', { x: 8, y: 8, width: 20, height: 20, rx: 5, stroke: 'currentColor', strokeWidth: 2 }),
        h('path', { d: 'M18 11.5l-4.5 7h4l-1 6 5-8.5h-4l.5-4.5z', fill: 'currentColor', opacity: 1 }),
        h('path', { d: 'M12 4.5v3M18 4.5v3M24 4.5v3M12 28.5v3M18 28.5v3M24 28.5v3M4.5 12h3M4.5 18h3M4.5 24h3M28.5 12h3M28.5 18h3M28.5 24h3', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', opacity: .75 }));
    }

    function fmtSize(mb) { return mb >= 1024 ? (mb / 1024).toFixed(2) + ' GB' : mb + ' MB'; }

    function pickForm(s) {
      return {
        backendId: s.backendId || 'auto',
        contextSize: s.contextSize,
        maxTokens: s.maxTokens,
        ngpuLayers: s.ngpuLayers,
        powerLimitWatts: s.powerLimitWatts,
        tempLimitC: s.tempLimitC,
        autoLoadOnRequest: !!s.autoLoadOnRequest,
        draftModelDir: s.draftModelDir || '',
      };
    }

    function LocalAiPanel() {
      const [st, setSt] = useState(null);
      const [form, setForm] = useState(null);
      const [err, setErr] = useState('');
      const [notice, setNotice] = useState('');
      const [busy, setBusy] = useState('');
      const formTouched = useRef(false);
      const alive = useRef(true);

      const refresh = useCallback(async () => {
        try {
          const s = await api('state');
          if (!alive.current) return;
          setSt(s);
          setErr('');
          if (!formTouched.current) setForm(pickForm(s.settings));
        } catch (e) {
          if (alive.current) setErr(e.message || String(e));
        }
      }, []);

      useEffect(() => {
        alive.current = true;
        refresh();
        const id = setInterval(refresh, 1200);
        return () => { alive.current = false; clearInterval(id); };
      }, [refresh]);

      const act = async (key, path, body, okText) => {
        setBusy(key); setNotice('');
        try {
          await api(path, body === undefined ? {} : body);
          if (okText) setNotice(okText);
          await refresh();
        } catch (e) { setErr(e.message || String(e)); }
        finally { setBusy(''); }
      };

      const loaded = st && st.loaded;
      const loading = st && st.loading;
      const setField = (k, v) => { formTouched.current = true; setForm((f) => ({ ...f, [k]: v })); };
      const dirty = !!(form && st && JSON.stringify(form) !== JSON.stringify(pickForm(st.settings)));

      const pill = loaded
        ? h('span', { className: 'lai-pill' }, h('i', { className: 'lai-dot on' }), '运行中 · ' + loaded.name)
        : loading
          ? h('span', { className: 'lai-pill' }, h('i', { className: 'lai-dot load' }), '加载中 · ' + loading)
          : st && st.router && st.router.listening
            ? h('span', { className: 'lai-pill' }, h('i', { className: 'lai-dot' }), '空闲 · 可自动加载')
            : h('span', { className: 'lai-pill' }, h('i', { className: 'lai-dot err' }), '路由器未监听');

      const header = h('div', { className: 'lai-head' },
        h('div', { className: 'lai-brand' },
          h('div', { className: 'lai-logo' }, h(LocalAiIcon, { size: 24 })),
          h('div', null,
            h('h1', { className: 'lai-title' }, '本地 AI'),
            h('p', { className: 'lai-sub' }, '本地推理控制台 · llama.cpp (NVIDIA CUDA / Intel Arc SYCL·Vulkan / AMD HIP·Vulkan) + Aila (Intel Arc · Level Zero)'))),
        h('div', { className: 'lai-row' },
          pill,
          h('button', { className: 'lai-btn', disabled: busy === 'rescan', onClick: () => act('rescan', 'rescan', {}, '已重新扫描') }, busy === 'rescan' ? '扫描中…' : '重新扫描')));

      const stat = (label, value) => h('div', { className: 'lai-stat', key: label },
        h('b', null, label), h('span', { title: String(value) }, String(value)));
      const statStrip = st && h('div', { className: 'lai-stats' },
        stat('当前模型', loaded ? loaded.name : loading ? '加载中 · ' + loading : '未加载'),
        stat('推理后端', loaded ? String(loaded.backend || '').toUpperCase() : (st.backends && st.backends.length ? st.backends.length + ' 个后端可用' : '未探测到')),
        stat('上下文 / 输出上限', form ? form.contextSize + ' / ' + form.maxTokens : '—'),
        stat('本地路由', '127.0.0.1:' + ((st.router && st.router.port) || 8099)));

      const loadingSecs = loading ? Math.max(0, Math.round((Date.now() - (st.loadingSince || Date.now())) / 1000)) : 0;
      const loadNote = loading ? h('div', null,
        h('div', { className: 'lai-loading-note' }, h('i', { className: 'lai-spin' }), `正在加载 ${loading} · 已等待 ${loadingSecs} 秒（首次加载约 1~2 分钟，期间可看下方日志）`),
        h('div', { className: 'lai-loadbar' }, h('i'))) : null;

      const msgRow = h('div', { className: 'lai-row', style: { marginBottom: 12 } },
        err ? h('span', { className: 'lai-msg err' }, '错误：' + err) : null,
        notice ? h('span', { className: 'lai-msg ok' }, notice) : null,
        st && st.lastError ? h('span', { className: 'lai-msg err' }, '最近错误：' + st.lastError) : null);

      const modelCard = h('div', { className: 'lai-card' },
        h('h2', { className: 'lai-h2' }, '模型', h('small', null, '共 ' + ((st && st.models.length) || 0) + ' 个模型（GGUF + Aila safetensors 目录）· 点击加载会切换当前模型')),
        st && st.models.length === 0
          ? h('div', { className: 'lai-empty' }, '没有发现模型。把 .gguf 文件或 Aila 的 safetensors 模型目录（含 config.json）放进模型目录后点「重新扫描」。')
          : (st ? st.models : []).map((m) => {
              const v = m.validation;
              const vTag = v
                ? (v.status === 'ok' ? h('span', { className: 'lai-tag ok' }, '已验证')
                  : v.status === 'warning' ? h('span', { className: 'lai-tag warn' }, '已验证 · 有警告')
                    : h('span', { className: 'lai-tag err' }, '不可用（未通过自检）'))
                : h('span', { className: 'lai-tag' }, '未自检');
              const warns = [...(m.warnings || []), ...((v && v.warnings) || [])].filter((w, i, a) => a.indexOf(w) === i);
              return h('div', { key: m.id, className: 'lai-model' + (loaded && loaded.id === m.id ? ' loaded' : '') },
                h('div', { className: 'lai-model-main' },
                  h('div', { className: 'lai-model-name' }, m.name,
                    h('span', { className: 'lai-tag' }, m.runtime === 'aila' ? 'Aila · I卡' : 'llama.cpp'),
                    (m.mmproj || m.vision) ? h('span', { className: 'lai-tag ok' }, '多模态') : h('span', { className: 'lai-tag' }, '纯文本'),
                    m.draftDir ? h('span', { className: 'lai-tag ok' }, 'DFlash2 草稿') : null,
                    vTag,
                    loaded && loaded.id === m.id ? h('span', { className: 'lai-tag run' }, '运行中') : null),
                  h('div', { className: 'lai-model-meta' }, m.id + ' · ' + fmtSize(m.sizeMB) + (m.mmproj ? ' · mmproj ' + fmtSize(m.mmprojSizeMB) : '') + (m.draftDir ? ' · draft ' + m.draftDir : '')),
                  h('div', { className: 'lai-model-meta' }, m.file),
                  m.arch ? h('div', { className: 'lai-model-meta' }, '架构 ' + m.arch + (m.trainedContext ? ' · 训练上下文 ' + m.trainedContext : '') + ' · 对话模板 ' + (m.thinkingFormat || 'openai')) : null,
                  v && v.checks && v.checks.chat ? h('div', { className: 'lai-model-meta' },
                    '自检：加载 ' + (v.checks.load && v.checks.load.ok ? '✓' : '✗') + ' · 对话 ' + (v.checks.chat.ok ? '✓' : '✗') + ' · 工具 ' + (v.checks.tools && v.checks.tools.ok ? '✓' : '✗') + ((m.mmproj || m.vision) ? ' · 视觉 ' + (v.checks.vision && v.checks.vision.ok ? '✓' : '✗') : '') + (v.testedAt ? ' · ' + new Date(v.testedAt).toLocaleString() : '')) : null,
                  warns.map((w, i) => h('div', { key: i, className: 'lai-model-warn' }, '⚠ ' + w))),
                h('div', { className: 'lai-row', style: { flexShrink: 0 } },
                  h('button', { className: 'lai-btn', disabled: !!loading || busy === 'verify:' + m.id || busy === 'load:' + m.id || busy === 'unload', onClick: () => act('verify:' + m.id, 'verify', { modelId: m.id }, '自检完成: ' + m.id) }, busy === 'verify:' + m.id ? '自检中…' : '自检'),
                  loaded && loaded.id === m.id
                    ? h('button', { className: 'lai-btn danger', disabled: busy === 'unload', onClick: () => act('unload', 'unload', {}, '已卸载') }, busy === 'unload' ? '卸载中…' : '卸载')
                    : loading === m.id
                      ? h('button', { className: 'lai-btn danger', disabled: busy === 'unload', onClick: () => act('unload', 'unload', {}, '已取消加载') }, busy === 'unload' ? '取消中…' : '取消加载')
                      : h('button', { className: 'lai-btn primary', disabled: !!loading || busy === 'load:' + m.id, onClick: () => act('load:' + m.id, 'load', { modelId: m.id }, '已开始加载 ' + m.id) },
                          busy === 'load:' + m.id ? '加载中…' : '加载')));
            }));

      const settingsCard = form && st && h('div', { className: 'lai-card' },
        h('h2', { className: 'lai-h2' }, '运行设置', h('small', null, '保存后立即生效 · 修改后端或上下文会自动重启已加载模型')),
        h('div', { className: 'lai-grid' },
          h('label', { className: 'lai-field' },
            h('span', null, '推理后端'),
            h('select', { value: form.backendId, onChange: (e) => setField('backendId', e.target.value) },
              h('option', { value: 'auto' }, '自动（按设备优先）'),
              (st.backends || []).map((b) => h('option', { key: b.dir, value: b.dir }, b.kind + ' · ' + b.dir)))),
          h('label', { className: 'lai-field' },
            h('span', null, '最大上下文 tokens'),
            h('input', { type: 'number', min: 512, max: 1048576, step: 512, value: form.contextSize, onChange: (e) => setField('contextSize', Number(e.target.value)) }),
            h('div', { className: 'lai-presets' },
              [2048, 4096, 8192, 16384, 32768, 65536].map((n) => h('button', { key: n, type: 'button', onClick: () => setField('contextSize', n) }, String(n))))),
          h('label', { className: 'lai-field' },
            h('span', null, '最大输出 tokens'),
            h('input', { type: 'number', min: 256, max: 65536, step: 256, value: form.maxTokens, onChange: (e) => setField('maxTokens', Number(e.target.value)) })),
          h('label', { className: 'lai-field' },
            h('span', null, 'GPU 层数 (-ngl)'),
            h('input', { type: 'number', min: 0, max: 999, value: form.ngpuLayers, onChange: (e) => setField('ngpuLayers', Number(e.target.value)) })),
          h('label', { className: 'lai-field' },
            h('span', null, '功耗上限 (W)'),
            h('input', { type: 'number', min: 0, max: 2000, value: form.powerLimitWatts, onChange: (e) => setField('powerLimitWatts', Number(e.target.value)) }),
            h('small', null, 'NVIDIA：nvidia-smi -pl；0 = 不改。Intel / AMD 请在驱动面板设置')),
          h('label', { className: 'lai-field' },
            h('span', null, '温度保护阈值 (°C)'),
            h('input', { type: 'number', min: 40, max: 110, value: form.tempLimitC, onChange: (e) => setField('tempLimitC', Number(e.target.value)) }),
            h('small', null, '仅 NVIDIA 可读温度时生效，超过后自动卸载模型')),
          h('label', { className: 'lai-field' },
            h('span', null, '请求自动加载'),
            h('select', { value: form.autoLoadOnRequest ? '1' : '0', onChange: (e) => setField('autoLoadOnRequest', e.target.value === '1') },
              h('option', { value: '1' }, '开启 · DSH 请求时自动切换加载'),
              h('option', { value: '0' }, '关闭 · 只在面板手动加载'))),
          h('label', { className: 'lai-field' },
            h('span', null, 'Aila DFlash2 草稿目录（留空自动匹配）'),
            h('input', { type: 'text', placeholder: '例如 E:\\AI\\models\\Qwen4-35B-A3B-Dflash2', value: form.draftModelDir, onChange: (e) => setField('draftModelDir', e.target.value) }),
            h('small', null, 'Aila 模型专用；自动匹配模型目录里的 dflash/draft 草稿目录，也可在此手动指定'))),
        h('div', { className: 'lai-row', style: { marginTop: 16 } },
          h('button', { className: 'lai-btn primary', style: { minWidth: 120 }, disabled: busy === 'save', onClick: async () => {
            setBusy('save'); setNotice('');
            try { await api('settings', form); formTouched.current = false; setNotice('设置已保存并应用'); await refresh(); }
            catch (e) { setErr(e.message || String(e)); }
            finally { setBusy(''); }
          } }, busy === 'save' ? '保存中…' : '保存并应用'),
          h('span', { className: 'lai-model-meta' }, '路由 http://127.0.0.1:' + ((st.router && st.router.port) || 8099) + '/v1 · provider: local-ai'),
          st.power && st.power.message ? h('span', { className: 'lai-model-meta' }, '· ' + st.power.message) : null,
          dirty ? h('span', { className: 'lai-msg', style: { color: 'var(--lai-warn)', background: 'transparent', padding: 0 } }, '有未保存的更改 · 加载模型使用的是已保存的设置') : null),
        h('div', { className: 'lai-foot' }, '在对话的模型选择器里选「本地 AI」，无需重启 DSH。'));

      const backendsCard = st && h('div', { className: 'lai-card' },
        h('h2', { className: 'lai-h2' }, '推理后端与设备', h('small', null, '扫描到 ' + (st.backends || []).length + ' 个推理后端（llama.cpp / Aila）')),
        (st.backends || []).length === 0
          ? h('div', { className: 'lai-empty' }, '未找到 llama-server.exe 或 AilaServer.exe。在插件配置 backendDirs 里填 llama.cpp 构建目录（cuda/sycl/hip/vulkan）或 Aila 安装目录（含 AilaServer.exe 与 aila_runtime\\AilaWorker.exe）。')
          : st.backends.map((b) => h('div', { key: b.dir, style: { marginBottom: 10 } },
              h('div', { className: 'lai-model-name' }, (b.kind === 'aila' ? 'Aila (Intel Arc) ' : b.kind + ' '), h('span', { className: 'lai-model-meta' }, b.dir)),
              h('div', { className: 'lai-dev' }, b.error ? 'error: ' + b.error : (b.devices || '（未列出设备）')))));

      const logCard = st && h('div', { className: 'lai-card' },
        h('h2', { className: 'lai-h2' }, '运行日志', h('small', null, 'llama-server / AilaServer 标准输出/错误（最近 ' + st.logs.length + ' 行）')),
        h('pre', { className: 'lai-pre' }, st.logs.slice(-80).join('\n') || '（暂无日志）'));

      const providerCard = st && h('div', { className: 'lai-card' },
        h('h2', { className: 'lai-h2' }, 'DSH 模型接入'),
        h('div', { className: 'lai-model-meta' }, 'provider: local-ai · ' + (st.provider && st.provider.synced ? '已同步到 DSH 模型列表（' + st.provider.lastSyncAt + '）' : '未同步：' + ((st.provider && st.provider.error) || '未知原因'))));

      const gpuCard = st && st.gpu && h('div', { className: 'lai-card' },
        h('h2', { className: 'lai-h2' }, 'GPU 状态'),
        h('div', { className: 'lai-model-meta' }, `${st.gpu.name} · 温度 ${st.gpu.temp}°C · 功耗 ${st.gpu.powerDraw}/${st.gpu.powerLimit} W · 显存 ${st.gpu.memUsed}/${st.gpu.memTotal} MB`));

      return h('div', { className: 'lai-root' },
        h('style', null, CSS),
        h('div', { className: 'lai-page' },
          header, statStrip, loadNote, msgRow,
          !st && !err ? h('div', { className: 'lai-empty' }, '正在读取状态…') : null,
          st ? modelCard : null,
          settingsCard, backendsCard, gpuCard, providerCard, logCard));
    }

    const plugin = {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: PANEL_ID, order: 60, label: '本地 AI',
        }, LocalAiIcon));
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main', key: PANEL_ID,
        }, LocalAiPanel));
      },
    };
    return plugin;
  },
});
