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
.lai-root{--lai-bg:var(--dsw-alias-bg-base,#101216);--lai-card:var(--dsw-alias-bg-layer-1,#181b21);--lai-card2:var(--dsw-alias-bg-layer-2,#1f232b);--lai-border:var(--dsw-alias-border-l1,rgba(127,127,127,.22));--lai-border2:var(--dsw-alias-border-l2,rgba(127,127,127,.4));--lai-text:var(--dsw-alias-label-primary,#e8e8ea);--lai-muted:var(--dsw-alias-label-secondary,#9aa0aa);--lai-accent:var(--dsw-alias-brand-primary,#4f8cff);--lai-ok:var(--dsw-alias-state-success-primary,#3fbf7f);--lai-warn:var(--dsw-alias-state-warn-primary,#e0a740);--lai-err:var(--dsw-alias-state-error-primary,#e5484d);
  box-sizing:border-box;height:100%;overflow:auto;color:var(--lai-text);background:var(--lai-bg);font:14px/1.6 var(--dsh-font-family-content,system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif)}
.lai-root *{box-sizing:border-box}
.lai-page{max-width:1040px;margin:0 auto;padding:26px 28px 60px}
.lai-head{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;margin-bottom:18px}
.lai-title{margin:0;font-size:24px;font-weight:650;letter-spacing:.2px}
.lai-sub{margin:4px 0 0;color:var(--lai-muted);font-size:12.5px}
.lai-pill{display:inline-flex;align-items:center;gap:7px;padding:5px 12px;border-radius:999px;border:1px solid var(--lai-border);background:var(--lai-card);font-size:12.5px;color:var(--lai-text);white-space:nowrap}
.lai-dot{width:8px;height:8px;border-radius:50%;background:var(--lai-muted)}
.lai-dot.on{background:var(--lai-ok)}.lai-dot.load{background:var(--lai-warn)}.lai-dot.err{background:var(--lai-err)}
.lai-card{background:var(--lai-card);border:1px solid var(--lai-border);border-radius:14px;padding:16px 18px;margin-bottom:14px}
.lai-h2{margin:0 0 10px;font-size:14px;font-weight:600;color:var(--lai-text);display:flex;align-items:center;gap:8px}
.lai-h2 small{color:var(--lai-muted);font-weight:400;font-size:12px}
.lai-btn{appearance:none;border:1px solid var(--lai-border2);background:var(--lai-card2);color:var(--lai-text);border-radius:9px;padding:6px 13px;font:inherit;font-size:12.5px;cursor:pointer;transition:border-color .15s,background .15s}
.lai-btn:hover{border-color:var(--lai-accent)}
.lai-btn:disabled{opacity:.5;cursor:default}
.lai-btn.primary{background:var(--lai-accent);border-color:var(--lai-accent);color:#fff}
.lai-btn.primary:hover{filter:brightness(1.08)}
.lai-btn.danger{border-color:var(--lai-err);color:var(--lai-err)}
.lai-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.lai-model{display:flex;justify-content:space-between;align-items:center;gap:14px;padding:12px 14px;border:1px solid var(--lai-border);border-radius:11px;background:var(--lai-card2);margin-bottom:8px}
.lai-model.loaded{border-color:var(--lai-ok)}
.lai-model-name{font-weight:600;font-size:13.5px;word-break:break-all}
.lai-model-meta{color:var(--lai-muted);font-size:12px;margin-top:2px}
.lai-tag{display:inline-block;padding:0 6px;border-radius:5px;font-size:11px;margin-left:6px;border:1px solid var(--lai-border);color:var(--lai-muted)}
.lai-tag.ok{color:var(--lai-ok);border-color:var(--lai-ok)}
.lai-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px}
.lai-field{display:flex;flex-direction:column;gap:5px;font-size:12px;color:var(--lai-muted)}
.lai-field input,.lai-field select{background:var(--lai-card2);border:1px solid var(--lai-border2);color:var(--lai-text);border-radius:8px;padding:7px 9px;font:inherit;font-size:13px;outline:none}
.lai-field input:focus,.lai-field select:focus{border-color:var(--lai-accent)}
.lai-pre{margin:0;background:var(--lai-card2);border:1px solid var(--lai-border);border-radius:10px;padding:10px 12px;max-height:260px;overflow:auto;white-space:pre-wrap;word-break:break-all;font:12px/1.55 Consolas,"Cascadia Mono",monospace;color:var(--lai-muted)}
.lai-msg{font-size:12.5px;margin-left:6px}
.lai-msg.err{color:var(--lai-err)}.lai-msg.ok{color:var(--lai-ok)}
.lai-dev{font:12px/1.5 Consolas,monospace;color:var(--lai-muted);white-space:pre-wrap;word-break:break-all}
.lai-empty{color:var(--lai-muted);font-size:13px}
.lai-presets{display:flex;gap:6px;flex-wrap:wrap;margin-top:4px}
.lai-presets button{font-size:11.5px;padding:2px 8px;border-radius:6px;border:1px solid var(--lai-border);background:transparent;color:var(--lai-muted);cursor:pointer}
.lai-presets button:hover{color:var(--lai-text);border-color:var(--lai-accent)}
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
        const id = setInterval(refresh, 2500);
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

      const header = h('div', { className: 'lai-head' },
        h('div', null,
          h('h1', { className: 'lai-title' }, '本地 AI'),
          h('p', { className: 'lai-sub' }, 'llama.cpp 本地推理 · NVIDIA / Intel Arc / AMD · 一键加载与卸载')),
        h('div', { className: 'lai-row' },
          loaded
            ? h('span', { className: 'lai-pill' }, h('i', { className: 'lai-dot on' }), '运行中 · ' + loaded.id)
            : loading
              ? h('span', { className: 'lai-pill' }, h('i', { className: 'lai-dot load' }), '加载中 · ' + loading)
              : (st && st.router && st.router.listening
                ? h('span', { className: 'lai-pill' }, h('i', { className: 'lai-dot' }), '空闲（可自动加载）')
                : h('span', { className: 'lai-pill' }, h('i', { className: 'lai-dot err' }), '路由器未监听')),
          h('button', { className: 'lai-btn', disabled: busy === 'rescan', onClick: () => act('rescan', 'rescan', {}, '已重新扫描') }, '重新扫描')));

      const msgRow = h('div', { className: 'lai-row', style: { marginBottom: 10 } },
        err ? h('span', { className: 'lai-msg err' }, '错误：' + err) : null,
        notice ? h('span', { className: 'lai-msg ok' }, notice) : null,
        st && st.lastError ? h('span', { className: 'lai-msg err' }, '最近错误：' + st.lastError) : null);

      const modelCard = h('div', { className: 'lai-card' },
        h('h2', { className: 'lai-h2' }, '模型', h('small', null, '共 ' + ((st && st.models.length) || 0) + ' 个 GGUF；点击加载会切换当前模型')),
        st && st.models.length === 0
          ? h('div', { className: 'lai-empty' }, '没有发现模型。把 .gguf 文件放进模型目录后点「重新扫描」。')
          : (st ? st.models : []).map((m) => h('div', { key: m.id, className: 'lai-model' + (loaded && loaded.id === m.id ? ' loaded' : '') },
            h('div', { style: { minWidth: 0 } },
              h('div', { className: 'lai-model-name' }, m.name,
                m.mmproj ? h('span', { className: 'lai-tag ok' }, '多模态 mmproj') : h('span', { className: 'lai-tag' }, '纯文本')),
              h('div', { className: 'lai-model-meta' }, 'id: ' + m.id + ' · ' + fmtSize(m.sizeMB) + (m.mmproj ? ' · 视觉投影 ' + fmtSize(m.mmprojSizeMB) : '')),
              h('div', { className: 'lai-model-meta', style: { wordBreak: 'break-all' } }, m.file)),
            h('div', { className: 'lai-row', style: { flexShrink: 0 } },
              loaded && loaded.id === m.id
                ? h('button', { className: 'lai-btn danger', disabled: busy === 'unload', onClick: () => act('unload', 'unload', {}, '已卸载') }, busy === 'unload' ? '卸载中…' : '卸载')
                : h('button', { className: 'lai-btn primary', disabled: !!loading || busy === 'load:' + m.id, onClick: () => act('load:' + m.id, 'load', { modelId: m.id }, '已开始加载 ' + m.id) },
                    loading === m.id || busy === 'load:' + m.id ? '加载中…' : '加载')))));

      const settingsCard = form && st && h('div', { className: 'lai-card' },
        h('h2', { className: 'lai-h2' }, '运行设置', h('small', null, '保存后立即生效；修改后端或上下文会自动重启已加载模型')),
        h('div', { className: 'lai-grid' },
          h('label', { className: 'lai-field' }, '推理后端',
            h('select', { value: form.backendId, onChange: (e) => setField('backendId', e.target.value) },
              h('option', { value: 'auto' }, '自动（按设备优先）'),
              (st.backends || []).map((b) => h('option', { key: b.dir, value: b.dir }, b.kind + ' · ' + b.dir)))),
          h('label', { className: 'lai-field' }, '最大上下文 tokens',
            h('input', { type: 'number', min: 512, max: 262144, step: 512, value: form.contextSize, onChange: (e) => setField('contextSize', Number(e.target.value)) }),
            h('div', { className: 'lai-presets' },
              [2048, 4096, 8192, 16384, 32768, 65536].map((n) => h('button', { key: n, type: 'button', onClick: () => setField('contextSize', n) }, String(n))))),
          h('label', { className: 'lai-field' }, '最大输出 tokens',
            h('input', { type: 'number', min: 256, max: 65536, step: 256, value: form.maxTokens, onChange: (e) => setField('maxTokens', Number(e.target.value)) })),
          h('label', { className: 'lai-field' }, 'GPU 层数（-ngl）',
            h('input', { type: 'number', min: 0, max: 999, value: form.ngpuLayers, onChange: (e) => setField('ngpuLayers', Number(e.target.value)) })),
          h('label', { className: 'lai-field' }, '功耗上限 W（NVIDIA，0=不改）',
            h('input', { type: 'number', min: 0, max: 2000, value: form.powerLimitWatts, onChange: (e) => setField('powerLimitWatts', Number(e.target.value)) })),
          h('label', { className: 'lai-field' }, '温度保护阈值 °C（NVIDIA 可读时）',
            h('input', { type: 'number', min: 40, max: 110, value: form.tempLimitC, onChange: (e) => setField('tempLimitC', Number(e.target.value)) })),
          h('label', { className: 'lai-field' }, '请求自动加载',
            h('select', { value: form.autoLoadOnRequest ? '1' : '0', onChange: (e) => setField('autoLoadOnRequest', e.target.value === '1') },
              h('option', { value: '1' }, '开启：DSH 请求该模型时自动切换加载'),
              h('option', { value: '0' }, '关闭：只在面板手动加载')))),
        h('div', { className: 'lai-row', style: { marginTop: 12 } },
          h('button', { className: 'lai-btn primary', disabled: busy === 'save', onClick: async () => {
            setBusy('save'); setNotice('');
            try { await api('settings', form); formTouched.current = false; setNotice('设置已保存并应用'); await refresh(); }
            catch (e) { setErr(e.message || String(e)); }
            finally { setBusy(''); }
          } }, busy === 'save' ? '保存中…' : '保存并应用'),
          h('span', { className: 'lai-model-meta' }, '路由地址 http://127.0.0.1:' + ((st.router && st.router.port) || 8099) + '/v1 · provider: local-ai'),
          st.power && st.power.message ? h('span', { className: 'lai-model-meta' }, '· ' + st.power.message) : null));

      const backendsCard = st && h('div', { className: 'lai-card' },
        h('h2', { className: 'lai-h2' }, '推理后端与设备', h('small', null, '扫描到 ' + (st.backends || []).length + ' 个 llama.cpp 构建')),
        (st.backends || []).length === 0
          ? h('div', { className: 'lai-empty' }, '未找到 llama-server.exe。在插件配置 backendDirs 里填 llama.cpp 构建目录（cuda/sycl/hip/vulkan）。')
          : st.backends.map((b) => h('div', { key: b.dir, style: { marginBottom: 10 } },
              h('div', { className: 'lai-model-name' }, b.kind + ' ', h('span', { className: 'lai-model-meta' }, b.dir)),
              h('div', { className: 'lai-dev' }, b.error ? 'error: ' + b.error : (b.devices || '（未列出设备）')))));

      const logCard = st && h('div', { className: 'lai-card' },
        h('h2', { className: 'lai-h2' }, '运行日志', h('small', null, 'llama-server 标准输出/错误（最近 ' + st.logs.length + ' 行）')),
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
          header, msgRow,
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
