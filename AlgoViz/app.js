/* AlgoViz 外壳：抽屉导航、Pyodide 加载遮罩、播放器（单步/播放/速度）、场景图元渲染器（渐入渐出/平滑移动）、主题切换 */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const VER = '20261225a';
  const ANIM_MS = 280;

  /* ============ 启动遮罩（RobotWarLab 同款：visualViewport 钉屏 + 锁滚动） ============ */
  document.documentElement.classList.add('boot-lock');
  const bootMaskEl = $('bootMask');
  if (bootMaskEl) {
    bootMaskEl.style.touchAction = 'none';
    bootMaskEl.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
    const vv = window.visualViewport;
    if (vv) {
      const fitMask = () => {
        if (!bootMaskEl.isConnected) return;
        bootMaskEl.style.width = vv.width + 'px';
        bootMaskEl.style.height = vv.height + 'px';
        bootMaskEl.style.left = vv.offsetLeft + 'px';
        bootMaskEl.style.top = vv.offsetTop + 'px';
      };
      fitMask();
      vv.addEventListener('resize', fitMask);
      vv.addEventListener('scroll', fitMask);
    }
  }
  function hideBootMask(errText) {
    const mask = bootMaskEl;
    if (!mask || mask.classList.contains('hide')) return;
    if (errText) {
      const t = $('bootText');
      if (t) { t.textContent = '运行时加载失败：' + errText; t.style.color = '#f87171'; }
      return;
    }
    mask.classList.add('hide');
    document.documentElement.classList.remove('boot-lock');
    setTimeout(() => mask.remove(), 600);
  }
  function updateBootProgress(percent, detail) {
    const fill = $('bootFill'), pct = $('bootPct'), text = $('bootText');
    if (fill) fill.style.width = Math.max(2, percent) + '%';
    if (pct) pct.textContent = percent + '%';
    if (text && detail) text.textContent = detail;
  }

  /* ============ 主题 ============ */
  let theme = 'light';
  function applyTheme() {
    document.documentElement.dataset.theme = theme;
    $('themeBtn').textContent = theme === 'light' ? '☼' : '☾';
    if (codeEditor) codeEditor.setTheme(theme);
    if (currentItem && frames.length) renderFrame();
    else if (currentItem) drawPlaceholder('正在运行 Python…');
  }
  $('themeBtn').addEventListener('click', () => { theme = theme === 'light' ? 'dark' : 'light'; applyTheme(); });

  /* ============ Worker 通信 ============ */
  const worker = new Worker('./algo-worker.js?v=' + VER, { type: 'module' });
  let reqSeq = 0;
  const pending = new Map();
  let runtimeReady = false;
  worker.onmessage = (m) => {
    const msg = m.data;
    if (msg.type === 'boot_progress') { updateBootProgress(msg.percent, msg.detail); return; }
    if (msg.type === 'ready') { runtimeReady = true; hideBootMask(); if (currentItem) runCurrent(); return; }
    if (msg.type === 'init_error') { hideBootMask(msg.error); return; }
    if (msg.type === 'result') {
      const resolve = pending.get(msg.seq);
      pending.delete(msg.seq);
      if (resolve) resolve(msg);
    }
  };
  worker.postMessage({ type: 'boot' });
  function requestRun(src, entry, data) {
    return new Promise((resolve) => {
      const s = ++reqSeq;
      pending.set(s, resolve);
      worker.postMessage({ type: 'run', seq: s, src, entry, data });
    });
  }

  /* ============ 抽屉导航（每类先展示前 3 个，"展开全部"折叠位） ============ */
  const VISIBLE_FIRST = 3;
  const drawer = $('drawer'), backdrop = $('drawerBackdrop');
  function openDrawer() { drawer.classList.add('show'); backdrop.classList.add('show'); }
  function closeDrawer() { drawer.classList.remove('show'); backdrop.classList.remove('show'); }
  $('drawerBtn').addEventListener('click', openDrawer);
  $('drawerClose').addEventListener('click', closeDrawer);
  backdrop.addEventListener('click', closeDrawer);

  function buildDrawer() {
    const body = $('drawerBody');
    body.innerHTML = '';
    for (const cat of window.ALGO_CATEGORIES) {
      const wrap = document.createElement('div');
      wrap.className = 'nav-cat';
      wrap.dataset.cat = cat.id;
      const title = document.createElement('div');
      title.className = 'nav-cat-title';
      title.textContent = (cat.icon || '') + ' ' + cat.name;
      wrap.appendChild(title);
      const items = cat.items || [];
      items.forEach((item, i) => {
        const btn = document.createElement('button');
        btn.className = 'nav-item' + (i >= VISIBLE_FIRST ? ' extra' : '');
        btn.textContent = item.name;
        btn.dataset.id = item.id;
        btn.addEventListener('click', () => { selectItem(item.id); closeDrawer(); });
        wrap.appendChild(btn);
      });
      if (cat.contest) {
        const empty = document.createElement('div');
        empty.className = 'nav-item extra nav-empty';
        empty.textContent = cat.expandNote || '内容建设中';
        wrap.appendChild(empty);
      }
      if (items.length > VISIBLE_FIRST || cat.contest) {
        const exp = document.createElement('button');
        exp.className = 'nav-expand';
        exp.innerHTML = '展开全部<span class="arrow">▾</span>';
        exp.addEventListener('click', () => wrap.classList.toggle('expanded'));
        wrap.appendChild(exp);
      }
      body.appendChild(wrap);
    }
  }
  function markActiveNav(id) {
    document.querySelectorAll('.nav-item').forEach((el) => {
      el.classList.toggle('active', el.dataset.id === id);
    });
  }

  /* ============ 播放器状态 ============ */
  let currentItem = null;
  let frames = [], frameIdx = 0;
  let playing = false, playTimer = null, speed = 1;
  let running = false;
  let codeEditor = null, lastLineEl = null, lastLineNo = null;
  let canvasCtx = null;

  /* ============ 代码面板：只读 + 当前行高亮 ============ */
  function ensureEditor(item) {
    if (!codeEditor) {
      codeEditor = window.CodeEditor.createEditor($('codeEditorHost'), {
        language: 'python', value: item.code, theme, readOnly: true
      });
    } else {
      codeEditor.setValue(item.code);
      codeEditor.setReadOnly(true);
    }
    lastLineEl = null; lastLineNo = null;
  }
  function highlightCodeLine(lineNo) {
    if (!codeEditor) return;
    if (lastLineEl && lastLineNo !== lineNo) lastLineEl.classList.remove('cur-step');
    if (!lineNo || lineNo === lastLineNo) { if (lineNo) lastLineNo = lineNo; return; }
    lastLineNo = lineNo;
    try {
      const view = codeEditor.view;
      const line = view.state.doc.line(lineNo);
      const pos = view.domAtPos(line.from);
      let el = pos.node;
      if (el.nodeType !== 1) el = el.parentElement;
      while (el && !el.classList.contains('cm-line')) el = el.parentElement;
      if (el) {
        el.classList.add('cur-step');
        lastLineEl = el;
        const sd = codeEditor.view.scrollDOM;
        const rel = el.getBoundingClientRect().top - sd.getBoundingClientRect().top;
        if (rel < 0 || rel > sd.clientHeight - 30) sd.scrollTop += rel - sd.clientHeight / 2;
      }
    } catch (e) { /* 行号越界等，忽略 */ }
  }

  /* ============ Canvas 高清适配（全画布支持拖拽平移 + 滚轮缩放） ============ */
  let surfW = 900, surfH = 460;
  let zoom = 1;           // 绝对缩放（1 = 画布逻辑像素 1:1）
  let userZoomed = false; // 用户手动缩放过
  function fitZoom() {
    return Math.max(0.15, Math.min(2.5, $('vizCanvasWrap').clientWidth / surfW));
  }
  function fitCanvas() {
    const cv = $('vizCanvas');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    cv.width = surfW * dpr;
    cv.height = surfH * dpr;
    canvasCtx = cv.getContext('2d');
    canvasCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function applyZoomSize() {
    const cv = $('vizCanvas');
    cv.style.width = surfW * zoom + 'px';
    cv.style.height = surfH * zoom + 'px';
    const badge = $('zoomBadge');
    if (badge) badge.textContent = Math.round((zoom / fitZoom()) * 100) + '%';
  }
  function resetZoom() {
    userZoomed = false;
    zoom = fitZoom();
    applyZoomSize();
  }
  function setZoom(nz, cx, cy) {
    const lo = Math.max(0.1, fitZoom() * 0.5), hi = fitZoom() * 4;
    nz = Math.max(lo, Math.min(hi, nz));
    if (Math.abs(nz - zoom) < 0.001) return;
    const wrap = $('vizCanvasWrap');
    const rect = wrap.getBoundingClientRect();
    const mx = cx - rect.left, my = cy - rect.top;
    const contentX = (wrap.scrollLeft + mx) / zoom;
    const contentY = (wrap.scrollTop + my) / zoom;
    zoom = nz;
    userZoomed = true;
    applyZoomSize();
    wrap.scrollLeft = contentX * zoom - mx;
    wrap.scrollTop = contentY * zoom - my;
  }
  function setupCanvasInteraction() {
    const wrap = $('vizCanvasWrap'), cv = $('vizCanvas');
    wrap.addEventListener('wheel', (e) => {
      e.preventDefault();
      setZoom(zoom * (e.deltaY < 0 ? 1.12 : 1 / 1.12), e.clientX, e.clientY);
    }, { passive: false });
    let drag = null;
    cv.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      drag = { x: e.clientX, y: e.clientY, sl: wrap.scrollLeft, st: wrap.scrollTop };
      wrap.classList.add('dragging');
    });
    window.addEventListener('mousemove', (e) => {
      if (!drag) return;
      wrap.scrollLeft = drag.sl - (e.clientX - drag.x);
      wrap.scrollTop = drag.st - (e.clientY - drag.y);
    });
    window.addEventListener('mouseup', () => {
      if (!drag) return;
      drag = null;
      wrap.classList.remove('dragging');
    });
    cv.addEventListener('dblclick', () => {
      resetZoom();
      const wrap2 = $('vizCanvasWrap');
      wrap2.scrollLeft = Math.max(0, (wrap2.scrollWidth - wrap2.clientWidth) / 2);
      wrap2.scrollTop = Math.max(0, (wrap2.scrollHeight - wrap2.clientHeight) / 2);
    });
  }
  function applySurface(w, h) {
    if (w === surfW && h === surfH) return;
    surfW = w; surfH = h;
    if (!userZoomed) zoom = fitZoom();
    applyZoomSize();
    fitCanvas();
  }
  function keepFocusVisible(x, y) {
    const wrap = $('vizCanvasWrap'), cv = $('vizCanvas');
    const rect = cv.getBoundingClientRect();
    if (!rect.width || wrap.scrollWidth <= wrap.clientWidth && wrap.scrollHeight <= wrap.clientHeight) return;
    const sx = rect.width / surfW, sy = rect.height / surfH;
    const px = x * sx, py = y * sy;
    const vw = wrap.clientWidth, vh = wrap.clientHeight;
    const sl = wrap.scrollLeft, st = wrap.scrollTop;
    if (px < sl + 70 || px > sl + vw - 70) wrap.scrollLeft = Math.max(0, Math.min(px - vw / 2, wrap.scrollWidth - vw));
    if (py < st + 70 || py > st + vh - 70) wrap.scrollTop = Math.max(0, Math.min(py - vh / 2, wrap.scrollHeight - vh));
  }

  /* 自适应行布局：元素多时收缩格宽与字号，保证不溢出画布 */
  function fitRow(n, margin, gap, maxW, minW) {
    const avail = 900 - margin - gap * Math.max(0, n - 1);
    const w = n ? Math.max(minW, Math.min(maxW, avail / n)) : maxW;
    const totalW = n * w + Math.max(0, n - 1) * gap;
    return { w, startX: (900 - totalW) / 2 };
  }
  function cellFont(w) {
    return w >= 58 ? '700 22px Consolas, monospace' : (w >= 44 ? '700 17px Consolas, monospace' : '700 13px Consolas, monospace');
  }

  /* ============ 取帧局部变量辅助 ============ */
  function nearestLocals(env, key) {
    for (let i = env.idx; i >= 0; i--) {
      const loc = env.frames[i] && env.frames[i].locals;
      if (loc && key in loc) return loc;
    }
    for (let i = env.idx + 1; i < env.frames.length; i++) {
      const loc = env.frames[i] && env.frames[i].locals;
      if (loc && key in loc) return loc;
    }
    return null;
  }
  function prevLocals(env, key) {
    if (env.idx <= 0) return null;
    return nearestLocals({ frames: env.frames, idx: env.idx - 1 }, key);
  }
  function backLocals(env, key) {
    for (let i = env.idx; i >= 0; i--) {
      const loc = env.frames[i] && env.frames[i].locals;
      if (loc && key in loc) return loc;
    }
    return null;
  }

  /* ============ 配色 ============ */
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  const C = {
    accent: '#2389c3', accent2: '#21b6a8', success: '#1d9b73', warning: '#d58b25',
    danger: '#df5d68', text: '#20263a', muted: '#737d93', line: '#d7dce8'
  };
  function themeColors() {
    const dark = document.documentElement.dataset.theme === 'dark';
    return Object.assign({}, C, { text: dark ? '#edf1ff' : '#20263a', muted: dark ? '#a0acc4' : '#737d93', line: dark ? '#394660' : '#d7dce8' });
  }
  function parseColor(c) {
    if (!c || typeof c !== 'string') return null;
    c = c.trim();
    if (c[0] === '#') {
      let h = c.slice(1);
      if (h.length === 3) h = h.split('').map((x) => x + x).join('');
      if (h.length !== 6) return null;
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 1];
    }
    const m = c.match(/^rgba?\(([^)]+)\)$/);
    if (!m) return null;
    const parts = m[1].split(',').map((x) => parseFloat(x.trim()));
    if (parts.length < 3) return null;
    return [parts[0], parts[1], parts[2], parts.length > 3 ? parts[3] : 1];
  }
  function lerpColor(a, b, t) {
    const ca = parseColor(a), cb = parseColor(b);
    if (!ca || !cb) return null;
    const r = Math.round(ca[0] + (cb[0] - ca[0]) * t);
    const g = Math.round(ca[1] + (cb[1] - ca[1]) * t);
    const bl = Math.round(ca[2] + (cb[2] - ca[2]) * t);
    const al = ca[3] + (cb[3] - ca[3]) * t;
    return 'rgba(' + r + ',' + g + ',' + bl + ',' + al.toFixed(3) + ')';
  }

  /* ============ 场景图元构造器 ============ */
  const R = (key, x, y, w, h, fill, o) => Object.assign({ key, type: 'rect', x, y, w, h, fill, r: 10 }, o || {});
  const Cir = (key, x, y, r, fill, text, o) => Object.assign({ key, type: 'circle', x, y, r, fill, text }, o || {});
  const Lb = (key, x, y, text, o) => Object.assign({ key, type: 'label', x, y, text, size: 14, weight: 600, align: 'center', color: '#737d93' }, o || {});
  const Ln = (key, x1, y1, x2, y2, o) => Object.assign({ key, type: 'line', x1, y1, x2, y2, color: '#d7dce8', width: 2 }, o || {});
  const Ring = (key, x, y, r, o) => Object.assign({ key, type: 'ring', x, y, r, color: '#d58b25', width: 3 }, o || {});

  /* ============ 场景绘制与动画管理 ============ */
  let scenePrev = [], sceneCur = [];
  let animStart = 0;
  let rafId = null;
  let rafFired = true;

  function easeOut(t) { return 1 - Math.pow(1 - t, 3); }

  function drawPrim(ctx, pr, alpha, ox, oy) {
    if (alpha <= 0.01) return;
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    if (pr.type === 'rect') {
      ctx.fillStyle = pr.fill;
      roundRect(ctx, pr.x + ox, pr.y + oy, pr.w, pr.h, pr.r || 10);
      ctx.fill();
      if (pr.stroke) {
        ctx.strokeStyle = pr.stroke;
        ctx.lineWidth = pr.lw || 2;
        if (pr.dashed) ctx.setLineDash([6, 5]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (pr.sub !== undefined) {
        ctx.fillStyle = pr.subColor || 'rgba(255,255,255,.85)';
        ctx.font = '600 ' + (pr.subSize || 14) + 'px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(pr.sub, pr.x + ox + pr.w / 2, pr.y + oy + (pr.subY || pr.h / 2 - 8));
      }
      if (pr.text !== undefined) {
        ctx.fillStyle = pr.textColor || (pr.light ? '#fff' : '#20263a');
        ctx.font = pr.font || '700 22px Consolas, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(String(pr.text), pr.x + ox + pr.w / 2, pr.y + oy + (pr.textY || pr.h / 2 + 8));
      }
      if (pr.idx !== undefined) {
        ctx.fillStyle = pr.idxColor || 'rgba(115,125,147,.9)';
        ctx.font = '12px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('[' + pr.idx + ']', pr.x + ox + pr.w / 2, pr.y + oy + pr.h + 16);
      }
    } else if (pr.type === 'circle') {
      ctx.fillStyle = pr.fill;
      ctx.beginPath();
      ctx.arc(pr.x + ox, pr.y + oy, pr.r, 0, Math.PI * 2);
      ctx.fill();
      if (pr.stroke) {
        ctx.strokeStyle = pr.stroke;
        ctx.lineWidth = pr.lw || 2;
        if (pr.dashed) ctx.setLineDash([6, 5]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (pr.text !== undefined) {
        ctx.fillStyle = pr.textColor || '#fff';
        ctx.font = pr.font || '700 18px Consolas, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(String(pr.text), pr.x + ox, pr.y + oy + 6);
      }
    } else if (pr.type === 'ring') {
      ctx.strokeStyle = pr.color;
      ctx.lineWidth = pr.width || 3;
      if (pr.dashed) ctx.setLineDash([6, 5]);
      ctx.beginPath();
      ctx.arc(pr.x + ox, pr.y + oy, pr.r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    } else if (pr.type === 'line') {
      ctx.strokeStyle = pr.color;
      ctx.lineWidth = pr.width || 2;
      if (pr.dashed) ctx.setLineDash([6, 5]);
      ctx.beginPath();
      ctx.moveTo(pr.x1 + ox, pr.y1 + oy);
      ctx.lineTo(pr.x2 + ox, pr.y2 + oy);
      ctx.stroke();
      ctx.setLineDash([]);
    } else if (pr.type === 'label') {
      ctx.fillStyle = pr.color;
      ctx.font = pr.weight + ' ' + pr.size + 'px ' + (pr.mono ? 'Consolas, monospace' : 'sans-serif');
      ctx.textAlign = pr.align;
      ctx.fillText(String(pr.text), pr.x + ox, pr.y + oy);
    }
    ctx.globalAlpha = 1;
  }

  function blendPrim(prev, cur, e) {
    const out = Object.assign({}, cur);
    out.x = prev.x + (cur.x - prev.x) * e;
    out.y = prev.y + (cur.y - prev.y) * e;
    if (prev.type === 'rect' && cur.type === 'rect') {
      out.w = prev.w + (cur.w - prev.w) * e;
      out.h = prev.h + (cur.h - prev.h) * e;
    }
    if (prev.type === 'line' && cur.type === 'line') {
      out.x1 = prev.x1 + (cur.x1 - prev.x1) * e;
      out.y1 = prev.y1 + (cur.y1 - prev.y1) * e;
      out.x2 = prev.x2 + (cur.x2 - prev.x2) * e;
      out.y2 = prev.y2 + (cur.y2 - prev.y2) * e;
    }
    const fc = lerpColor(prev.fill, cur.fill, e);
    if (fc) out.fill = fc;
    const sc = lerpColor(prev.stroke, cur.stroke, e);
    if (sc) out.stroke = sc;
    return out;
  }

  function paintScene(t) {
    if (!canvasCtx) return;
    const ctx = canvasCtx;
    const e = easeOut(t);
    ctx.clearRect(0, 0, surfW, surfH);
    const prevMap = new Map(scenePrev.map((p) => [p.key, p]));
    const curKeys = new Set(sceneCur.map((p) => p.key));
    for (const cur of sceneCur) {
      const prev = prevMap.get(cur.key);
      if (prev && prev.type === cur.type) {
        drawPrim(ctx, blendPrim(prev, cur, e), 1, 0, 0);
      } else {
        drawPrim(ctx, cur, e, 0, (1 - e) * 12);
      }
    }
    for (const prev of scenePrev) {
      if (!curKeys.has(prev.key)) {
        drawPrim(ctx, prev, 1 - e, 0, -e * 10);
      }
    }
  }

  function paintTick() {
    rafFired = true;
    const t = Math.min(1, (performance.now() - animStart) / ANIM_MS);
    try {
      paintScene(t);
    } catch (err) {
      try {
        // 动画帧异常时退化为直接绘制当前场景，避免 rafId 卡死导致画布冻结
        for (const cur of sceneCur) drawPrim(canvasCtx, cur, 1, 0, 0);
        if (window.__paintErrs) window.__paintErrs.push(String(err && err.message || err));
      } catch (err2) { if (window.__paintErrs) window.__paintErrs.push(String(err2 && err2.message || err2)); }
    }
    if (t < 1) rafId = requestAnimationFrame(paintTick);
    else rafId = null;
  }
  function startAnim() {
    animStart = performance.now();
    // 兜底：页面被遮挡时 rAF 会被节流暂停，若 100ms 内 rAF 未触发则同步补画终态，
    // 避免画布停留在旧帧或占位符（正常前台场景 rAF 优先触发，不会产生闪烁）
    rafFired = false;
    if (rafId === null) rafId = requestAnimationFrame(paintTick);
    setTimeout(() => {
      if (!rafFired) {
        try { paintScene(1); } catch (err) {}
        rafId = null;
      }
    }, 100);
  }

  function drawPlaceholder(text) {
    if (!canvasCtx) return;
    const p = themeColors();
    applySurface(900, 460);
    scenePrev = []; sceneCur = [];
    canvasCtx.clearRect(0, 0, 900, 460);
    canvasCtx.fillStyle = p.muted;
    canvasCtx.font = '15px sans-serif';
    canvasCtx.textAlign = 'center';
    canvasCtx.fillText(text, 450, 230);
  }

  /* ============ 渲染器（scene 返回图元数组） ============ */
  function countLine(env, needle) {
    const line = window.ALGO_LINE_OF(currentItem.code, needle);
    let n = 0;
    for (let k = 0; k <= env.idx; k++) {
      if (env.frames[k] && env.frames[k].line === line) n++;
    }
    return n;
  }
  function atLine(env, needle) {
    return env.frame && env.frame.line === window.ALGO_LINE_OF(currentItem.code, needle);
  }
  function fibNodes(env) {
    const nodes = [], stack = [];
    let maxDepth = 0;
    for (let k = 0; k <= env.idx; k++) {
      const f = env.frames[k];
      if (!f) continue;
      if (f.ev === 'call' && f.fn === 'fib') {
        const parentOrder = stack.length ? stack[stack.length - 1].order : null;
        const node = { k: f.locals && f.locals.k !== undefined ? f.locals.k : '?', depth: stack.length, order: nodes.length, parent: parentOrder, ret: null };
        nodes.push(node);
        stack.push(node);
        if (node.depth > maxDepth) maxDepth = node.depth;
      } else if (f.ev === 'ret' && f.fn === 'fib' && stack.length) {
        stack.pop().ret = f.ret;
      }
    }
    const result = { nodes, stack, maxDepth };
    if (env) env.__fib = result;
    return result;
  }
  /* fib 真树形布局：叶子占槽位，父节点居中于子树上方 */
  function fibLayout(env) {
    const { nodes, stack, maxDepth } = fibNodes(env);
    const children = {};
    for (const n of nodes) if (n.parent !== null && n.parent !== undefined) (children[n.parent] = children[n.parent] || []).push(n.order);
    const slot = {};
    let leaves = 0;
    const place = (order) => {
      const kids = children[order] || [];
      if (!kids.length) { slot[order] = leaves++; return; }
      let sum = 0;
      for (const k of kids) { place(k); sum += slot[k]; }
      slot[order] = sum / kids.length;
    };
    for (const n of nodes) if (n.parent === null || n.parent === undefined) place(n.order);
    const result = { nodes, stack, maxDepth, slot, leaves };
    if (env) env.__fibL = result;
    return result;
  }
  function rowOf(cells, y, startX, cw, ch, gap, colorFn, showIdx, p) {
    const out = [];
    for (let k = 0; k < cells.length; k++) {
      const x = startX + k * (cw + gap);
      const c = colorFn(k) || {};
      out.push(R('cell' + k, x, y, cw, ch, c.fill || 'rgba(35, 137, 195, .16)', {
        text: cells[k], light: c.light, idx: showIdx ? k : undefined, idxColor: p.muted
      }));
    }
    return out;
  }
  function legend(p, items, x, y) {
    return items.map(([color, t], i) => [
      Lb('lgc' + t, x + i * 84, y, '■', Object.assign({ color, size: 13 }, {})),
      Lb('lgt' + t, x + i * 84 + 16, y, t, { color: p.muted, size: 12, weight: 400, align: 'left' })
    ]).flat();
  }

  const RENDERERS = {
    /* 冒泡排序：柱状图，交换平滑滑动 */
    bars: {
      stats(item, env) {
        return [
          { label: '比较', value: countLine(env, 'if arr[j]') },
          { label: '交换', value: countLine(env, 'arr[j], arr[j + 1] =') },
          { label: '当前帧', value: env.idx + 1 }
        ];
      },
      scene(env) {
        const p = themeColors();
        const loc = nearestLocals(env, 'arr') || {};
        const arr = loc.arr || [];
        const i = 'i' in loc ? loc.i : -1;
        const jLoc = nearestLocals(env, 'j');
        const j = jLoc ? jLoc.j : -1;
        const n = arr.length;
        const padX = 60, baseY = 390, topPad = 90;
        const maxV = Math.max(1, ...arr, 1);
        const bg = fitRow(n, padX * 2, 6, 90, 26);
        const bw = bg.w, gap = 6, startX = bg.startX;
        const prims = [];
        for (let k = 0; k < n; k++) {
          const h = Math.max(8, (arr[k] / maxV) * (baseY - topPad));
          const x = startX + k * (bw + gap);
          const isSorted = i >= 0 && k >= n - 1 - i;
          const isPair = (k === j || k === j + 1);
          let fill = p.accent;
          if (isSorted) fill = p.success;
          if (isPair) fill = p.warning;
          prims.push(R('bar' + k, x, baseY - h, bw, h, fill, { r: 6, text: arr[k], textY: -10, textColor: p.text, font: bw >= 50 ? '600 16px Consolas, monospace' : '600 11px Consolas, monospace' }));
          if (bw >= 46) prims.push(Lb('bidx' + k, x + bw / 2, baseY + 20, k, { color: p.muted, size: 12, weight: 400 }));
        }
        prims.push(Lb('note', padX, 436, j >= 0 ? '正在比较 arr[' + j + '] 与 arr[' + (j + 1) + ']' : '运行中…', { color: p.muted, size: 13, align: 'left' }));
        legend(p, [[p.accent, '未排序'], [p.warning, '比较中'], [p.success, '已就位']], 640, 436).forEach((x) => prims.push(x));
        return prims;
      }
    },
    /* 分支选择：条件梯 */
    branch: {
      stats(item, env) {
        const loc = backLocals(env, 'grade');
        return [{ label: '结果', value: loc && loc.grade !== undefined ? loc.grade : '—' }, { label: '当前帧', value: env.idx + 1 }];
      },
      scene(env) {
        const p = themeColors();
        const grade = (backLocals(env, 'grade') || {}).grade || null;
        const score = (backLocals(env, 'score') || {}).score;
        const conds = ['score >= 90', 'score >= 80', 'score >= 60', 'else'];
        const grades = ['优秀', '良好', '及格', '不及格'];
        const boxW = 300, boxH = 52, startX = (900 - boxW) / 2, startY = 120, gapY = 72;
        const prims = [];
        prims.push(R('scorechip', 340, 36, 220, 50, p.accent, { r: 12, text: 'score = ' + (score === null || score === undefined ? '…' : score), font: '700 20px sans-serif' }));
        const activeIdx = grade === null ? -1 : grades.indexOf(grade);
        for (let k = 0; k < conds.length; k++) {
          const y = startY + k * gapY;
          const active = k === activeIdx;
          const passed = activeIdx >= 0 && k < activeIdx;
          let fill = 'rgba(35, 137, 195, .10)';
          if (passed) fill = 'rgba(115, 138, 165, .18)';
          if (active) fill = p.success;
          prims.push(R('cond' + k, startX, y, boxW, boxH, fill, {
            r: 12, stroke: active ? p.success : undefined, lw: 2.5,
            text: conds[k] + ' → ' + grades[k],
            textColor: active ? '#fff' : (passed ? p.muted : p.text),
            font: (active ? '700 ' : '600 ') + '17px sans-serif', textY: 32
          }));
          if (k < conds.length - 1) {
            prims.push(Ln('condline' + k, 450, y + boxH, 450, y + gapY, { color: activeIdx >= 0 && k < activeIdx ? p.success : p.line, width: 2 }));
          }
        }
        if (grade) {
          prims.push(R('result', 350, startY + 4 * gapY - 6, 200, 46, p.success, { r: 23, text: '评定结果：' + grade, font: '700 18px sans-serif', textY: 30 }));
        }
        prims.push(Lb('hint', 40, 436, '条件自上而下依次判断，命中即走，其余分支跳过', { color: p.muted, size: 13, align: 'left' }));
        return prims;
      }
    },
    /* 循环累加 */
    accum: {
      stats(item, env) {
        const tLoc = nearestLocals(env, 'total');
        const iLoc = nearestLocals(env, 'i');
        return [
          { label: 'i', value: iLoc && typeof iLoc.i === 'number' ? iLoc.i : '—' },
          { label: '累计和 total', value: tLoc && 'total' in tLoc ? tLoc.total : '—' },
          { label: '当前帧', value: env.idx + 1 }
        ];
      },
      scene(env) {
        const p = themeColors();
        const tLoc = nearestLocals(env, 'total');
        const iLoc = nearestLocals(env, 'i');
        const total = tLoc ? tLoc.total : 0;
        const i = iLoc && typeof iLoc.i === 'number' ? iLoc.i : 0;
        let maxI = i;
        for (const f of env.frames) {
          const loc = f && f.locals;
          if (loc && typeof loc.i === 'number' && loc.i > maxI) maxI = loc.i;
        }
        const n = Math.max(maxI, 1);
        const size = Math.min(64, (900 - 160) / n - 10);
        const startX = (900 - (size * n + 10 * (n - 1))) / 2;
        const prims = [];
        prims.push(Lb('total', 450, 120, 'total = ' + total, { color: p.text, size: 44, weight: 700, mono: true }));
        for (let k = 1; k <= n; k++) {
          const x = startX + (k - 1) * (size + 10);
          const fill = k < i ? p.accent : (k === i ? p.warning : 'rgba(35, 137, 195, .14)');
          const light = k <= i;
          prims.push(R('blk' + k, x, 210, size, size, fill, { r: 8, text: k, textColor: light ? '#fff' : p.muted, font: '600 15px sans-serif', textY: size / 2 + 5 }));
        }
        prims.push(Lb('step', 450, 420, i > 0 ? '第 ' + i + ' 步：total = total + ' + i : '等待循环开始…', { color: p.muted, size: 14 }));
        return prims;
      }
    },
    /* 列表操作：append/pop/insert 平滑移动 */
    listCells: {
      stats(item, env) {
        const cur = (nearestLocals(env, 'box') || {}).box || [];
        return [{ label: '长度', value: cur.length }, { label: '当前帧', value: env.idx + 1 }];
      },
      scene(env) {
        const p = themeColors();
        const cur = (nearestLocals(env, 'box') || {}).box || null;
        const prev = (prevLocals(env, 'box') || {}).box || null;
        if (!cur) {
          return [Lb('wait', 450, 230, '等待创建列表…', { color: p.muted, size: 15 })];
        }
        const n = cur.length;
        const lr = fitRow(n + 1, 120, 12, 90, 40);
        const cw = lr.w, ch = 64, gap = 12;
        const startX = lr.startX;
        const y = 210;
        const prims = [];
        let note = 'box = [' + cur.join(', ') + ']';
        if (prev && cur.length > prev.length) note = 'append 追加 → 新元素进入末尾';
        else if (prev && cur.length < prev.length) note = 'pop 弹出 → 末尾元素 ' + prev[prev.length - 1] + ' 被取出';
        else if (prev && prev.length === cur.length) {
          if (cur.some((v, k) => v !== prev[k])) note = '元素发生了移动或修改';
        } else if (!prev && n > 0) note = '初始列表：box = [' + cur.join(', ') + ']';
        prims.push(Lb('note', 450, 120, note, { color: p.text, size: n > 12 ? 15 : 19, weight: 600 }));
        for (let k = 0; k < n; k++) {
          const x = startX + k * (cw + gap);
          const isNew = prev && cur.length > prev.length && k >= prev.length;
          const changed = prev && prev.length === cur.length && cur[k] !== prev[k];
          prims.push(R('cell' + k, x, y, cw, ch, isNew ? p.success : (changed ? p.warning : 'rgba(35, 137, 195, .16)'), {
            text: cur[k], idx: cw >= 46 ? k : undefined, idxColor: p.muted, light: isNew || changed, font: cellFont(cw)
          }));
        }
        if (prev && cur.length < prev.length) {
          const gx = startX + n * (cw + gap);
          prims.push(R('ghost', gx, y, cw, ch, 'rgba(223, 93, 104, .12)', {
            stroke: p.danger, dashed: true, text: prev[prev.length - 1], textColor: p.danger
          }));
        }
        if (n === 0) {
          prims.push(Lb('empty', 450, y + ch / 2, '空列表 []', { color: p.muted, size: 15 }));
        }
        return prims;
      }
    },
    /* 元组解包 */
    tupleUnpack: {
      stats(item, env) {
        const xLoc = backLocals(env, 'x');
        const yLoc = backLocals(env, 'y');
        return [
          { label: 'x', value: xLoc && 'x' in xLoc ? xLoc.x : '—' },
          { label: 'y', value: yLoc && 'y' in yLoc ? yLoc.y : '—' },
          { label: '当前帧', value: env.idx + 1 }
        ];
      },
      scene(env) {
        const p = themeColors();
        const t = (nearestLocals(env, 't') || {}).t || null;
        const xLoc = backLocals(env, 'x');
        const yLoc = backLocals(env, 'y');
        const cw = 92, ch = 64, gap = 14;
        const cx = 450, ty = 150;
        const startX = cx - cw - gap / 2;
        const prims = [];
        prims.push(Lb('title', cx, ty - 42, '元组 t（打包 · 不可修改）', { color: p.muted, size: 19, weight: 700 }));
        if (t) {
          prims.push(Lb('parenL', startX - 26, ty + ch / 2 + 12, '(', { color: p.muted, size: 34, weight: 700, mono: true }));
          prims.push(Lb('parenR', startX + cw * 2 + gap + 10, ty + ch / 2 + 12, ')', { color: p.muted, size: 34, weight: 700, mono: true }));
          t.forEach((v, k) => {
            prims.push(R('tc' + k, startX + k * (cw + gap), ty, cw, ch, 'rgba(33, 182, 168, .18)', {
              stroke: p.accent2, lw: 1.5, text: v, textColor: p.text
            }));
          });
        } else {
          prims.push(Lb('wait', cx, ty + ch / 2, '等待打包…', { color: p.muted, size: 15 }));
        }
        const by = 320;
        if (t && (xLoc || yLoc)) {
          prims.push(Ln('arrow1', startX + cw / 2, ty + ch + 8, cx - 110, by - 16, { color: p.accent2, width: 2, dashed: true }));
          prims.push(Ln('arrow2', startX + cw * 1.5 + gap, ty + ch + 8, cx + 110, by - 16, { color: p.accent2, width: 2, dashed: true }));
        }
        [['x', xLoc, cx - 190], ['y', yLoc, cx + 60]].forEach(([nm, loc, bx]) => {
          const has = loc && nm in loc;
          prims.push(R('var' + nm, bx, by, 130, 62, has ? p.accent : 'rgba(35, 137, 195, .12)', {
            r: 12, text: nm + ' = ' + (has ? loc[nm] : '…'),
            textColor: has ? '#fff' : p.muted, font: '700 18px sans-serif'
          }));
        });
        prims.push(Lb('hint', cx, 424, '解包：x, y = t —— 一次性把元组里的值交给多个变量', { color: p.muted, size: 14 }));
        return prims;
      }
    },
    /* 字典键值：卡片网格 */
    dictKv: {
      stats(item, env) {
        const cur = (nearestLocals(env, 'scores') || {}).scores || {};
        return [{ label: '键值对数', value: Object.keys(cur).length }, { label: '当前帧', value: env.idx + 1 }];
      },
      scene(env) {
        const p = themeColors();
        const cur = (nearestLocals(env, 'scores') || {}).scores || null;
        const prev = (prevLocals(env, 'scores') || {}).scores || null;
        const foundLoc = backLocals(env, 'found');
        if (!cur) {
          return [Lb('wait', 450, 220, '等待创建字典…', { color: p.muted, size: 15 })];
        }
        const keys = Object.keys(cur);
        const gapX = 18;
        const cols = keys.length > 12 ? 4 : 3;
        const rows = Math.max(1, Math.ceil(keys.length / cols));
        const gapY = rows > 4 ? 8 : 16;
        const colW = Math.min(250, (820 - (cols - 1) * gapX) / cols);
        const cardH = Math.max(34, Math.min(78, (238 - (rows - 1) * gapY) / rows));
        const startX = (900 - (cols * colW + (cols - 1) * gapX)) / 2;
        const prims = [];
        keys.forEach((k, idx) => {
          const r = Math.floor(idx / cols), c = idx % cols;
          const x = startX + c * (colW + gapX);
          const y = 140 + r * (cardH + gapY);
          const isNew = prev && !(k in prev);
          const isMod = prev && k in prev && prev[k] !== cur[k];
          const fill = isNew ? p.success : (isMod ? p.warning : 'rgba(35, 137, 195, .14)');
          prims.push(R('kv:' + k, x, y, colW, cardH, fill, {
            r: 12,
            sub: k + (isNew ? ' · 新增' : (isMod ? ' · 修改' : '')),
            subColor: (isNew || isMod) ? 'rgba(255,255,255,.85)' : p.muted,
            subSize: colW >= 180 ? 14 : 12,
            text: cur[k],
            textColor: (isNew || isMod) ? '#fff' : p.text,
            font: colW >= 180 ? undefined : '700 17px Consolas, monospace',
            textY: cardH * 0.72, subY: cardH * 0.34
          }));
        });
        if (foundLoc && 'found' in foundLoc) {
          const fy = Math.min(140 + rows * (cardH + gapY) + 6, 384);
          prims.push(R('found', 260, fy, 380, 44, p.accent, { r: 22, text: 'scores.get(name, 0) → ' + foundLoc.found, font: '700 16px sans-serif', textY: 28 }));
        }
        prims.push(Lb('hint', 40, 446, '键必须唯一：对已有的键赋值就是修改，不是新增', { color: p.muted, size: 13, align: 'left' }));
        return prims;
      }
    },
    /* 集合运算：去重气泡 + Venn */
    setVenn: {
      stats(item, env) {
        const s = (nearestLocals(env, 's') || {}).s || [];
        const c = (backLocals(env, 'common') || {}).common;
        return [
          { label: 's 元素数', value: s.length },
          { label: '交集', value: c ? '{' + c.join(', ') + '}' : '—' },
          { label: '当前帧', value: env.idx + 1 }
        ];
      },
      scene(env) {
        const p = themeColors();
        const s = (nearestLocals(env, 's') || {}).s || null;
        if (!s) {
          return [Lb('wait', 450, 220, '等待创建集合…', { color: p.muted, size: 15 })];
        }
        const prims = [];
        const otherL = backLocals(env, 'other');
        const common = (backLocals(env, 'common') || {}).common || null;
        if (!otherL) {
          const prev = (prevLocals(env, 's') || {}).s || null;
          const added = prev && s.length > prev.length ? s.filter((v) => !prev.includes(v)) : [];
          const removed = prev && s.length < prev.length ? prev.filter((v) => !s.includes(v)) : [];
          prims.push(Lb('title', 450, 110, '集合 s（自动去重 · 无序）', { color: p.text, size: 19, weight: 600 }));
          const bs = s.length + (prev ? Math.abs(prev.length - s.length) : 0);
          const br = Math.max(12, Math.min(27, 380 / Math.max(bs, 1) / 2 - 3));
          const step = br * 2 + 8;
          const startX = 450 - (bs * step) / 2;
          s.forEach((v, k) => {
            prims.push(Cir('sb:' + v, startX + k * step + br, 230, br, added.includes(v) ? p.success : p.accent, v, { font: br >= 18 ? '700 18px Consolas, monospace' : '700 12px Consolas, monospace' }));
          });
          removed.forEach((v, k) => {
            const gx = startX + (s.length + k) * step + br;
            prims.push(Cir('sg:' + v, gx, 230, br, 'rgba(223, 93, 104, .10)', v, { stroke: p.danger, dashed: true, textColor: p.danger, font: br >= 18 ? '700 18px Consolas, monospace' : '700 12px Consolas, monospace' }));
          });
          if (added.length) prims.push(Lb('addnote', 450, 300, 'add 添加：' + added.join(', '), { color: p.success, size: 15, weight: 600 }));
          if (removed.length) prims.push(Lb('rmnote', 450, 330, 'discard 移除：' + removed.join(', '), { color: p.danger, size: 15, weight: 600 }));
        } else {
          const other = otherL.other;
          const sOnly = s.filter((v) => !other.includes(v));
          const oOnly = other.filter((v) => !s.includes(v));
          const both = common || s.filter((v) => other.includes(v));
          prims.push(Cir('vennL', 340, 240, 165, 'rgba(35, 137, 195, .08)', undefined, { stroke: p.accent, lw: 2.5 }));
          prims.push(Cir('vennR', 560, 240, 165, 'rgba(35, 137, 195, .08)', undefined, { stroke: p.accent, lw: 2.5 }));
          prims.push(Lb('vennLl', 240, 70, 's（去重后）', { color: p.muted, size: 16, weight: 600 }));
          prims.push(Lb('vennRl', 660, 70, 'other', { color: p.muted, size: 16, weight: 600 }));
          const spreadPrims = (elems, x1, x2, cy, fill, prefix) => {
            const n = elems.length;
            const r = Math.max(9, Math.min(26, (x2 - x1) / Math.max(n, 1) / 2 - 5));
            const vf = n > 4;
            for (let j = 0; j < n; j++) {
              const x = x1 + (j + 0.5) * ((x2 - x1) / n);
              const y = cy + (vf ? (j % 2 ? 42 : -42) : 0);
              prims.push(Cir(prefix + ':' + elems[j], x, y, r, fill, elems[j], { font: r >= 18 ? '700 18px Consolas, monospace' : '700 11px Consolas, monospace' }));
            }
          };
          spreadPrims(sOnly, 220, 360, 240, p.accent, 'so');
          spreadPrims(oOnly, 540, 680, 240, p.accent2, 'oo');
          spreadPrims(both, 415, 485, 240, p.success, 'bo');
          prims.push(Lb('formula', 450, 430, 'common = s & other → {' + both.join(', ') + '}', { color: p.text, size: 17, weight: 600 }));
          if (both.length) prims.push(Lb('vennhint', 450, 455, '中间绿色 = 两个集合共有的元素（交集）', { color: p.success, size: 13 }));
        }
        return prims;
      }
    },
    /* 栈：竖直柱 */
    stackViz: {
      stats(item, env) {
        const cur = (nearestLocals(env, 'stack') || {}).stack || [];
        return [
          { label: '栈顶', value: cur.length ? String(cur[cur.length - 1]) : '—' },
          { label: '深度', value: cur.length },
          { label: '当前帧', value: env.idx + 1 }
        ];
      },
      scene(env) {
        const p = themeColors();
        const cur = (nearestLocals(env, 'stack') || {}).stack || null;
        const prev = (prevLocals(env, 'stack') || {}).stack || null;
        if (!cur) {
          return [Lb('wait', 450, 230, '等待创建栈…', { color: p.muted, size: 15 })];
        }
        const atPush = atLine(env, 'stack.append(op)');
        const atPop = atLine(env, 'stack.pop()');
        const op = env.frame && env.frame.locals && 'op' in env.frame.locals ? env.frame.locals.op : null;
        const cw = 140, chh = 52, cx = 480, baseY = 408;
        const n = cur.length;
        const prims = [];
        const topCount = Math.min(n, 7);
        prims.push(Ln('rodL', cx - cw / 2 - 14, baseY - topCount * chh - 16, cx - cw / 2 - 14, baseY + 6, { color: p.line, width: 2.5 }));
        prims.push(Ln('rodB', cx - cw / 2 - 14, baseY + 6, cx + cw / 2 + 14, baseY + 6, { color: p.line, width: 2.5 }));
        prims.push(Ln('rodR', cx + cw / 2 + 14, baseY + 6, cx + cw / 2 + 14, baseY - topCount * chh - 16, { color: p.line, width: 2.5 }));
        const from = Math.max(0, n - 7);
        for (let k = from; k < n; k++) {
          const y = baseY - (k - from + 1) * chh;
          const isTop = k === n - 1;
          let fill = 'rgba(35, 137, 195, .16)';
          let light = false;
          if (prev && cur.length > prev.length && isTop) { fill = p.success; light = true; }
          else if (atPop && isTop) { fill = p.danger; light = true; }
          prims.push(R('sc' + k, cx - cw / 2, y, cw, chh - 4, fill, { r: 8, text: cur[k], light }));
        }
        if (n > 7) prims.push(Lb('more', cx - cw / 2 - 10, baseY - 7 * chh + chh / 2, '…', { color: p.muted, size: 12, weight: 600 }));
        if (n) {
          prims.push(Lb('toplab', cx + cw / 2 + 60, baseY - Math.min(n, 7) * chh + chh / 2 - 8, '栈顶 →', { color: p.muted, size: 14, weight: 600 }));
        }
        if (atPush && op !== null && op !== undefined) {
          const gy = baseY - Math.min(n, 7) * chh - 8;
          prims.push(R('pending', cx - cw / 2, gy - chh + 4, cw, chh - 4, 'rgba(213, 139, 37, .12)', {
            r: 8, stroke: p.warning, dashed: true, text: op, textColor: p.warning
          }));
        }
        const note = atPush && op !== null && op !== undefined ? 'append(' + op + ') → 即将入栈（放到栈顶）'
          : (atPop ? 'pop() → 即将从栈顶弹出 ' + (n ? cur[n - 1] : '')
          : (n ? 'stack = [' + cur.join(', ') + ']，栈顶 = ' + cur[n - 1] : '空栈，等待操作'));
        prims.push(Lb('note', 46, 110, note, { color: p.text, size: 18, weight: 600, align: 'left' }));
        prims.push(Lb('hint1', 46, 136, '后进先出：最后放入的元素最先被取出', { color: p.muted, size: 13, align: 'left' }));
        prims.push(Lb('hint2', 46, 158, '绿色 = 新入栈　橙色 = 即将入栈　红色 = 即将出栈', { color: p.muted, size: 13, align: 'left' }));
        return prims;
      }
    },
    /* 队列：水平格子 */
    queueViz: {
      stats(item, env) {
        const cur = (nearestLocals(env, 'queue') || {}).queue || [];
        return [
          { label: '队首', value: cur.length ? String(cur[0]) : '—' },
          { label: '长度', value: cur.length },
          { label: '当前帧', value: env.idx + 1 }
        ];
      },
      scene(env) {
        const p = themeColors();
        const cur = (nearestLocals(env, 'queue') || {}).queue || null;
        const prev = (prevLocals(env, 'queue') || {}).queue || null;
        if (!cur) {
          return [Lb('wait', 450, 230, '等待创建队列…', { color: p.muted, size: 15 })];
        }
        const atEnq = atLine(env, 'queue.append(op)');
        const atDeq = atLine(env, 'queue.pop(0)');
        const op = env.frame && env.frame.locals && 'op' in env.frame.locals ? env.frame.locals.op : null;
        const n = cur.length;
        const cw = fitRow(Math.max(n + (atEnq ? 1 : 0), 1) + (atDeq ? 1 : 0), 200, 12, 88, 38).w;
        const chh = 64, gap = 12;
        const totalW = Math.max(n + (atEnq ? 1 : 0), 1) * (cw + gap) - gap;
        const startX = Math.max(90, (900 - totalW) / 2 + (atDeq ? cw / 2 : 0));
        const y = 210;
        const prims = [];
        prims.push(Lb('flab', startX, y - 26, '队首（出队 ←）', { color: p.muted, size: 14, weight: 600 }));
        if (n) prims.push(Lb('tlab', startX + n * (cw + gap) - gap, y - 26, '← 队尾（入队）', { color: p.muted, size: 14, weight: 600 }));
        for (let k = 0; k < n; k++) {
          const x = startX + k * (cw + gap);
          let fill = 'rgba(35, 137, 195, .16)';
          let light = false;
          if (prev && cur.length > prev.length && k === n - 1) { fill = p.success; light = true; }
          else if (prev && prev.length === cur.length && cur[k] !== prev[k]) { fill = p.warning; light = true; }
          else if (atDeq && k === 0) { fill = p.danger; light = true; }
          prims.push(R('qc' + k, x, y, cw, chh, fill, { text: cur[k], light, font: cellFont(cw) }));
        }
        if ((atDeq || (prev && cur.length < prev.length)) && (atDeq ? n : prev.length)) {
          const gx = startX - cw - gap;
          prims.push(R('qghost', gx, y, cw, chh, 'rgba(223, 93, 104, .12)', {
            stroke: p.danger, dashed: true, text: atDeq ? cur[0] : prev[0], textColor: p.danger
          }));
        }
        if (atEnq && op !== null && op !== undefined) {
          const gx = startX + n * (cw + gap);
          prims.push(R('qpending', gx, y, cw, chh, 'rgba(213, 139, 37, .12)', {
            stroke: p.warning, dashed: true, text: op, textColor: p.warning
          }));
        }
        if (!n) prims.push(Lb('empty', startX, y + chh / 2, '空队列 []', { color: p.muted, size: 15 }));
        const note = atEnq && op !== null && op !== undefined ? 'append(' + op + ') → 即将从队尾入队'
          : (atDeq ? 'pop(0) → 即将从队首出队 ' + (n ? cur[0] : '')
          : (n ? 'queue = [' + cur.join(', ') + ']，队首 = ' + cur[0] : '空队列，等待操作'));
        prims.push(Lb('note', 46, 110, note, { color: p.text, size: 18, weight: 600, align: 'left' }));
        prims.push(Lb('hint1', 46, 136, '先进先出：最先进队的元素最先出队', { color: p.muted, size: 13, align: 'left' }));
        prims.push(Lb('hint2', 46, 158, '绿色 = 新入队　橙色 = 元素左移　红色 = 即将出队', { color: p.muted, size: 13, align: 'left' }));
        return prims;
      }
    },
    /* 链表：节点 + next 箭头 */
    linkViz: {
      stats(item, env) {
        const loc = nearestLocals(env, 'head') || {};
        const head = loc.head || null;
        let cnt = 0, cur = head;
        while (cur && typeof cur === 'object' && 'val' in cur && cnt < 12) { cnt++; cur = cur.next; }
        const op = loc.op || null, v = (loc.v !== undefined ? loc.v : null);
        return [
          { label: '节点数', value: cnt },
          { label: '当前操作', value: op ? op + (v !== null ? ' ' + v : '') : '—' },
          { label: '当前帧', value: env.idx + 1 }
        ];
      },
      scene(env) {
        const p = themeColors();
        const loc = nearestLocals(env, 'head') || {};
        const prevLoc = prevLocals(env, 'head') || {};
        const head = loc.head || null, prevHead = prevLoc.head || null;
        const op = loc.op || null, v = (loc.v !== undefined ? loc.v : null);
        const curNode = (loc.cur && typeof loc.cur === 'object' && 'val' in loc.cur) ? loc.cur : null;
        const prevNode = (loc.prev && typeof loc.prev === 'object' && 'val' in loc.prev) ? loc.prev : null;
        const atInsHead = atLine(env, 'head = {"val"');
        const atWalk = atLine(env, 'cur = cur["next"]');
        const atTail = atLine(env, 'cur["next"] = {"val"');
        const atDelHead = atLine(env, 'head = cur["next"]');
        const atDelMid = atLine(env, 'prev["next"] = cur["next"]');
        const atDel = atDelHead || atDelMid;
        const chain = (start, guardMax) => { const out = []; let n = start, g = 0; while (n && typeof n === 'object' && 'val' in n && g < guardMax) { out.push(n.val); n = n.next; g++; } return out; };
        const vals = chain(head, 12);
        const prevVals = chain(prevHead, 12);
        const prims = [];
        if (!vals.length && !prevVals.length) {
          prims.push(Lb('empty', 500, 240, 'head = None（空链表）', { color: p.muted, size: 15 }));
        }
        const nDraw = Math.max(vals.length, prevVals.length, 1);
        const lr = fitRow(nDraw, 140, Math.max(18, Math.min(46, 46 * (10 / Math.max(nDraw, 1)))), 106, 56);
        const nodeW = lr.w, nodeH = 54, gap = Math.max(18, Math.min(46, 46 * (10 / Math.max(nDraw, 1)))), startX = lr.startX, y = 240;
        const pw = Math.max(18, nodeW - 78);
        const posOf = (i) => startX + i * (nodeW + gap);
        // 新节点：头插=第0个；尾插挂接=最后一个
        const grew = vals.length > prevVals.length;
        const isNewIdx = grew ? (atInsHead ? 0 : vals.length - 1) : -1;
        // cur 定位：在当前链上按值找第一个匹配
        let curIdx = -1;
        if (curNode && !atDel) { curIdx = vals.indexOf(curNode.val); }
        // prev 定位
        let prevIdx = -1;
        if (prevNode) { prevIdx = vals.indexOf(prevNode.val); }
        // 幽灵节点（删除改接帧）：被删节点已不在新链，画在原位置即将淡出
        let ghostIdx = -1, ghostVal = null;
        if (atDel && curNode) { ghostIdx = prevVals.indexOf(curNode.val); ghostVal = curNode.val; }
        for (let k = 0; k < vals.length; k++) {
          const x = posOf(k);
          const isNew = k === isNewIdx;
          const isCur = k === curIdx && curNode;
          const isPrev = k === prevIdx && prevNode;
          prims.push(R('ln' + k, x, y, nodeW, nodeH, isNew ? 'rgba(29, 155, 115, .18)' : (isCur ? 'rgba(245, 159, 0, .16)' : 'rgba(35, 137, 195, .10)'), {
            stroke: isNew ? p.success : (isCur ? p.warning : p.accent), lw: isCur ? 2.5 : 2, text: vals[k],
            textColor: p.text, font: cellFont(nodeW), textY: nodeH / 2 + 8
          }));
          prims.push(R('lp' + k, x + nodeW - pw - 8, y + 8, pw, nodeH - 16, 'rgba(35, 137, 195, .06)', { r: 6, text: '●', textColor: p.accent2, font: '700 12px Consolas, monospace', textY: nodeH / 2 - 2 }));
          if (k < vals.length - 1) {
            prims.push(Ln('la' + k, x + nodeW, y + nodeH / 2, x + nodeW + gap - 10, y + nodeH / 2, { color: p.accent2, width: 2 }));
          }
        }
        if (ghostIdx >= 0) {
          const x = posOf(ghostIdx);
          prims.push(R('ghost', x, y, nodeW, nodeH, 'rgba(220, 80, 80, .14)', { stroke: '#dc5050', lw: 2, text: ghostVal, textColor: '#dc5050', font: cellFont(nodeW), textY: nodeH / 2 + 8 }));
        }
        // cur / prev 指针标签（位置随节点滑动）
        if (curIdx >= 0) {
          const cx = posOf(curIdx) + nodeW / 2;
          prims.push(Lb('curTag', cx, y - 62, 'cur ▾', { color: p.warning, size: 14, weight: 700 }));
          prims.push(Ln('curArr', cx, y - 44, cx, y - 6, { color: p.warning, width: 2 }));
        }
        if (prevIdx >= 0) {
          const px2 = posOf(prevIdx) + nodeW / 2;
          prims.push(Lb('prevTag', px2, y + nodeH + 26, '▴ prev', { color: p.accent2, size: 14, weight: 700 }));
          prims.push(Ln('prevArr', px2, y + nodeH + 8, px2, y + nodeH + 22, { color: p.accent2, width: 2 }));
        }
        if (vals.length) {
          const hx = posOf(0);
          prims.push(Lb('headlab', hx - 48, y + nodeH / 2, 'head', { color: p.muted, size: 14, weight: 600 }));
          prims.push(Ln('headarrow', hx - 26, y + nodeH / 2, hx - 6, y + nodeH / 2, { color: p.accent, width: 2 }));
          prims.push(Lb('taillab', posOf(vals.length - 1) + nodeW / 2 + 40, y + nodeH + 26, 'next = None（表尾）', { color: p.muted, size: 14, weight: 600 }));
        }
        const chainText = vals.length ? 'head → ' + vals.join(' → ') + ' → None' : 'head = None';
        let note = chainText;
        if (op === '头插' && atInsHead && v !== null) note = '新节点 {"val": ' + v + ', "next": 原head} → 头插';
        else if (op === '尾插' && atWalk) note = 'cur 沿 next 走到表尾…';
        else if (op === '尾插' && atTail && v !== null) note = '表尾接上新节点 ' + v;
        else if (op === '查找' && atWalk && v !== null) note = 'cur 逐个比对，找 val = ' + v;
        else if (op === '查找' && curNode && curNode.val === v) note = '找到 ' + v + '，cur 停在这里';
        else if (op === '删除' && atWalk && v !== null) note = 'prev 跟在 cur 后面，找 val = ' + v;
        else if (atDel) note = 'prev.next 越过 ' + ghostVal + '，节点摘除';
        else if (op === '查找' && curNode === null && v !== null) note = '走到 None，链表中没有 ' + v;
        prims.push(Lb('note', 46, 110, note, { color: p.text, size: 18, weight: 600, align: 'left' }));
        prims.push(Lb('hint1', 46, 140, '绿 = 新节点　橙 = cur 指针　红框 = 即将摘除；头插接管 head，尾插走到表尾，删除靠 prev 改接', { color: p.muted, size: 13, align: 'left' }));
        return prims;
      }
    },
    /* 双向链表：prev●|val|next● 三段节点，双色双向箭头 */
    dllViz: {
      stats(item, env) {
        const loc = nearestLocals(env, 'head') || {};
        const head = loc.head || null;
        let cnt = 0, cur = head;
        while (cur && typeof cur === 'object' && 'val' in cur && cnt < 12) { cnt++; cur = cur.next; }
        const op = loc.op || null, v = (loc.v !== undefined ? loc.v : null);
        return [
          { label: '节点数', value: cnt },
          { label: '当前操作', value: op ? op + (v !== null && v !== undefined ? ' ' + v : '') : '—' },
          { label: '当前帧', value: env.idx + 1 }
        ];
      },
      scene(env) {
        const p = themeColors();
        const loc = nearestLocals(env, 'head') || {};
        const prevLoc = prevLocals(env, 'head') || {};
        const head = loc.head || null, prevHead = prevLoc.head || null;
        const op = loc.op || null, v = (loc.v !== undefined ? loc.v : null);
        const curNode = (loc.cur && typeof loc.cur === 'object' && 'val' in loc.cur) ? loc.cur : null;
        const atInsNew = atLine(env, 'head["prev"] = node');
        const atInsHead = atLine(env, 'head = node');
        const atWalkN = atLine(env, 'cur = cur["next"]');
        const atWalkP = atLine(env, 'cur = cur["prev"]');
        const atTail = atLine(env, 'cur["next"] = {"val"');
        const atDelFixN = atLine(env, 'cur["prev"]["next"] = cur["next"]');
        const atDelFixP = atLine(env, 'cur["next"]["prev"] = cur["prev"]');
        const atDelHead = atLine(env, 'head = cur["next"]');
        const atDel = atDelFixN || atDelFixP || atDelHead;
        const chain = (start, guardMax) => { const out = []; let n = start, g = 0; while (n && typeof n === 'object' && 'val' in n && g < guardMax) { out.push(n.val); n = n.next; g++; } return out; };
        const vals = chain(head, 12);
        const prevVals = chain(prevHead, 12);
        const prims = [];
        if (!vals.length && !prevVals.length) {
          prims.push(Lb('empty', 500, 240, 'head = None（空链表）', { color: p.muted, size: 15 }));
        }
        const nDraw = Math.max(vals.length, prevVals.length, 1);
        const lr = fitRow(nDraw, 130, Math.max(14, Math.min(40, 40 * (10 / Math.max(nDraw, 1)))), 128, 60);
        const nodeW = lr.w, nodeH = 58, seg = Math.max(14, nodeW * 0.2), gap = Math.max(16, Math.min(38, 38 * (10 / Math.max(nDraw, 1)))), startX = lr.startX, y = 240;
        const posOf = (i) => startX + i * (nodeW + gap);
        const grew = vals.length > prevVals.length;
        const isNewIdx = grew ? (atInsHead || atInsNew ? 0 : vals.length - 1) : -1;
        let curIdx = -1;
        if (curNode && !atDel) { curIdx = vals.indexOf(curNode.val); }
        let ghostIdx = -1, ghostVal = null;
        if (atDel && curNode) { ghostIdx = prevVals.indexOf(curNode.val); ghostVal = curNode.val; }
        for (let k = 0; k < vals.length; k++) {
          const x = posOf(k);
          const isNew = k === isNewIdx;
          const isCur = k === curIdx;
          prims.push(R('dn' + k, x, y, nodeW, nodeH, isNew ? 'rgba(29, 155, 115, .18)' : (isCur ? 'rgba(213, 139, 37, .16)' : 'rgba(35, 137, 195, .10)'), {
            stroke: isNew ? p.success : (isCur ? p.warning : p.accent), lw: isCur ? 2.5 : 2, text: vals[k],
            textColor: p.text, font: cellFont(nodeW - seg * 2), textY: nodeH / 2 + 8
          }));
          prims.push(R('dp' + k, x + 4, y + 8, seg, nodeH - 16, 'rgba(213, 139, 37, .08)', { r: 6, text: '●', textColor: p.warning, font: '700 11px Consolas, monospace', textY: nodeH / 2 - 2 }));
          prims.push(R('dx' + k, x + nodeW - seg - 4, y + 8, seg, nodeH - 16, 'rgba(33, 182, 168, .10)', { r: 6, text: '●', textColor: p.accent2, font: '700 11px Consolas, monospace', textY: nodeH / 2 - 2 }));
          if (k < vals.length - 1) {
            const x2 = posOf(k + 1);
            prims.push(Ln('dnext' + k, x + nodeW - seg - 4 + seg / 2, y + nodeH / 2 - 10, x2 + seg / 2 + 4, y + nodeH / 2 - 10, { color: p.accent2, width: 2 }));
            prims.push(Ln('dprev' + k, x2 + seg / 2 + 4, y + nodeH / 2 + 10, x + nodeW - seg - 4 + seg / 2, y + nodeH / 2 + 10, { color: p.warning, width: 2 }));
          }
        }
        if (ghostIdx >= 0) {
          const x = posOf(ghostIdx);
          prims.push(R('ghost', x, y, nodeW, nodeH, 'rgba(220, 80, 80, .14)', { stroke: '#dc5050', lw: 2, text: ghostVal, textColor: '#dc5050', font: cellFont(nodeW - seg * 2), textY: nodeH / 2 + 8 }));
        }
        if (curIdx >= 0) {
          const cx = posOf(curIdx) + nodeW / 2;
          prims.push(Lb('curTag', cx, y - 60, 'cur ▾', { color: p.warning, size: 14, weight: 700 }));
          prims.push(Ln('curArr', cx, y - 42, cx, y - 6, { color: p.warning, width: 2 }));
        }
        if (vals.length) {
          const hx = posOf(0);
          prims.push(Lb('headlab', hx - 48, y + nodeH / 2, 'head', { color: p.muted, size: 14, weight: 600 }));
          prims.push(Ln('headarrow', hx - 26, y + nodeH / 2, hx - 6, y + nodeH / 2, { color: p.accent, width: 2 }));
        }
        const chainText = vals.length ? 'head ⇄ ' + vals.join(' ⇄ ') + ' ⇄ None' : 'head = None';
        let note = chainText;
        if (op === '头插' && (atInsNew || atInsHead) && v !== null) note = '新节点 node 接管 head，再让原 head.prev 指回它 → 双向';
        else if (op === '尾插' && atWalkN) note = 'cur 沿 next 走到表尾…';
        else if (op === '尾插' && atTail && v !== null) note = '表尾接上新节点 ' + v + '，其 prev 指回表尾';
        else if (op === '查找' && atWalkN && v !== null) note = 'cur 沿 next 逐个比对，找 val = ' + v;
        else if (op === '反遍' && atWalkP) note = '从表尾沿 prev 反向走 → 双向链表的独门本领';
        else if (op === '反遍' && curNode && head && curNode.val === (chain(head, 12)[0])) note = '反走回表头，结束';
        else if (op === '删除' && atWalkN && v !== null) note = 'cur 沿 next 找 val = ' + v + '（prev 就在 cur.prev 里）';
        else if (atDelFixN || atDelFixP) note = '双向改接：前驱.next 和 后继.prev 一起改，越过 ' + ghostVal;
        else if (atDelHead) note = '删表头：head 后移，新表头.prev = None';
        else if (op === '查找' && curNode === null && v !== null) note = '走到 None，链表中没有 ' + v;
        prims.push(Lb('note', 46, 110, note, { color: p.text, size: 18, weight: 600, align: 'left' }));
        prims.push(Lb('hint1', 46, 140, '绿 = 新节点　橙 = cur 指针　红框 = 即将摘除；青线 = next 方向　黄线 = prev 方向', { color: p.muted, size: 13, align: 'left' }));
        return prims;
      }
    },
    /* 环形缓存：圆周格子 + head/tail 指针，% cap 回绕 */
    ringViz: {
      surface() { return { w: 900, h: 500 }; },
      stats(item, env) {
        const loc = nearestLocals(env, 'buf') || {};
        const buf = loc.buf || null;
        const size = (loc.size !== undefined ? loc.size : null);
        const cap = buf ? buf.length : null;
        const op = loc.op || null;
        return [
          { label: '占用', value: cap !== null ? (size !== null ? size + ' / ' + cap : '—') : '—' },
          { label: '当前操作', value: op || '—' },
          { label: '当前帧', value: env.idx + 1 }
        ];
      },
      scene(env) {
        const p = themeColors();
        const loc = nearestLocals(env, 'buf') || {};
        const prevLoc = prevLocals(env, 'buf') || {};
        const buf = loc.buf || null;
        const prevBuf = prevLoc.buf || null;
        if (!buf) {
          return [Lb('wait', 450, 230, '等待创建环形缓存…', { color: p.muted, size: 15 })];
        }
        const head = (loc.head !== undefined ? loc.head : 0), tail = (loc.tail !== undefined ? loc.tail : 0), size = (loc.size !== undefined ? loc.size : 0);
        const op = loc.op || null, v = (loc.v !== undefined && loc.v !== null ? loc.v : null);
        const atWrite = atLine(env, 'buf[tail] = v');
        const atRead = atLine(env, 'results.append(buf[head])');
        const atWrapT = atLine(env, 'tail = (tail + 1) % cap');
        const atWrapH = atLine(env, 'head = (head + 1) % cap');
        const atFull = atLine(env, 'if size < cap');
        const cap = buf.length;
        const cx = 450, cy = 240, r0 = Math.min(150, 120 + cap * 4);
        const prims = [];
        const ptAt = (i, rad) => { const a = -Math.PI / 2 + i * 2 * Math.PI / cap; return { x: cx + rad * Math.cos(a), y: cy + rad * Math.sin(a) }; };
        const pos = (i) => ptAt(i, r0);
        const grew = prevBuf && buf.length === prevBuf.length;
        const changedIdx = atWrite ? tail : -1;
        // head→tail 之间按环序数 size 个格子为有效数据区（绿色），其余为空槽（浅蓝）
        const validIdx = new Set();
        for (let k = 0; k < size; k++) validIdx.add((head + k) % cap);
        for (let i = 0; i < cap; i++) {
          const pt = pos(i);
          let fill = 'rgba(35, 137, 195, .10)';
          let stroke = p.accent;
          if (validIdx.has(i)) { fill = 'rgba(46, 183, 109, .26)'; stroke = p.success || '#2eb76d'; }
          if (i === head && size > 0) { fill = 'rgba(33, 182, 168, .22)'; stroke = p.accent2; }
          if (i === tail) { stroke = p.warning; }
          if (i === changedIdx) { fill = 'rgba(213, 139, 37, .20)'; stroke = p.warning; }
          if (atRead && i === head) { fill = 'rgba(220, 80, 80, .18)'; stroke = '#dc5050'; }
          prims.push(Cir('rc' + i, pt.x, pt.y, Math.max(22, Math.min(30, 620 / cap / 2 + 14)), fill, buf[i] === null || buf[i] === undefined ? '' : String(buf[i]), { stroke, lw: i === head || i === tail ? 2.5 : 1.5, textColor: p.text, font: '700 18px Consolas, monospace' }));
        }
        // head 指针标签画在格子内侧（朝圆心的径向线上），tail 画在外侧；
        // 两条引线对称等长（16px），均沿各自格子的径向射线、方向指向圆心；
        // 文字与线端之间留 6px 空隙；head 与 tail 同格时靠内圈 / 外圈位置天然错开
        const hPos = ptAt(head, r0 - 61);
        const tPos = ptAt(tail, r0 + 61);
        const hFrom = ptAt(head, r0 - 48), hIn = ptAt(head, r0 - 32);
        const tEdge = ptAt(tail, r0 + 32), tTo = ptAt(tail, r0 + 48);
        prims.push(Ln('headArr', hFrom.x, hFrom.y, hIn.x, hIn.y, { color: p.accent2, width: 2.5 }));
        prims.push(Lb('headTag', hPos.x, hPos.y, 'head', { color: p.accent2, size: 14, weight: 700 }));
        prims.push(Ln('tailArr', tEdge.x, tEdge.y, tTo.x, tTo.y, { color: p.warning, width: 2.5 }));
        prims.push(Lb('tailTag', tPos.x, tPos.y, 'tail', { color: p.warning, size: 14, weight: 700 }));
        // 中心信息
        prims.push(Lb('ctr', cx, cy - 14, size + ' / ' + cap, { color: p.text, size: 22, weight: 700 }));
        prims.push(Lb('ctr2', cx, cy + 16, 'head=' + head + '　tail=' + tail, { color: p.muted, size: 14 }));
        // 说明
        let note = '环形缓存就绪';
        if (atWrite && v !== null) note = 'buf[' + tail + '] = ' + v + ' → 写入后 tail 前进';
        else if (atWrapT && size > 0 && tail === 0) note = 'tail 回绕：(' + cap + ' + 1) % ' + cap + ' = 0，绕回开头';
        else if (atWrapT) note = 'tail = (tail + 1) % ' + cap + '，取模实现回绕';
        else if (atRead) note = '读取 buf[' + head + ']' + (buf[head] !== null && buf[head] !== undefined ? '（值 ' + buf[head] + '）' : '') + ' → head 前进';
        else if (atWrapH && head === 0) note = 'head 回绕：绕回开头';
        else if (atWrapH) note = 'head = (head + 1) % ' + cap + '，取模实现回绕';
        else if (atFull && size >= cap) note = 'size = cap，缓存已满，本次写入被跳过';
        else if (op === '写入') note = '尝试写入' + (v !== null ? ' ' + v : '');
        else if (op === '读取') note = '尝试读取';
        prims.push(Lb('note', 46, 66, note, { color: p.text, size: 18, weight: 600, align: 'left' }));
        prims.push(Lb('hint1', 450, 486, '绿色格 = 有效数据（head→tail 区间）　浅蓝格 = 空槽　橙框 = tail 待写　红 = 正在读取', { color: p.muted, size: 13, align: 'center' }));
        return prims;
      }
    },
    /* ============ 竞赛进阶 ============ */
    /* LCS：dp 表格逐格填写 + 回溯路径 */
    lcsViz: {
      stats(item, env) {
        const loc = nearestLocals(env, 'dp') || {};
        const dp = loc.dp || null;
        const res = (nearestLocals(env, 'res') || {}).res || null;
        return [
          { label: 'LCS 长度', value: dp ? String(dp[dp.length - 1][dp[0].length - 1]) : '—' },
          { label: '回溯收集', value: res ? res.join('') : '—' },
          { label: '当前帧', value: env.idx + 1 }
        ];
      },
      scene(env) {
        const p = themeColors();
        const loc = nearestLocals(env, 'dp') || {};
        const dp = loc.dp || null;
        if (!dp || !dp.length) return [Lb('wait', 450, 230, '等待创建 dp 表…', { color: p.muted, size: 15 })];
        const a = loc.a || '', b = loc.b || '';
        const i = (loc.i !== undefined ? loc.i : -1), j = (loc.j !== undefined ? loc.j : -1);
        const res = (nearestLocals(env, 'res') || {}).res || null;
        const atDiag = atLine(env, 'dp[i][j] = dp[i - 1][j - 1] + 1');
        const atMax = atLine(env, 'dp[i][j] = max(dp[i - 1][j], dp[i][j - 1])');
        const atBack = atLine(env, 'res.append(a[i - 1])');
        const atUp = atLine(env, 'i -= 1');
        const atLeft = atLine(env, 'j -= 1');
        const backPhase = atBack || atUp || atLeft || (res !== null && i >= 0 && i <= a.length);
        const n = dp.length - 1, m = dp[0].length - 1;
        const cw = Math.min(62, Math.floor(740 / (m + 1))), ch = Math.min(50, Math.floor(290 / (n + 1)));
        const x0 = Math.round((900 - ((m + 1) * cw + 34)) / 2) + 34, y0 = 110;
        const prims = [];
        prims.push(R('corner', x0 - 34, y0, 30, ch, 'rgba(115, 125, 147, .12)', { r: 6, text: '', font: '700 14px Consolas, monospace' }));
        for (let jj = 0; jj <= m; jj++) {
          prims.push(R('ch' + jj, x0 + jj * cw, y0, cw, ch, 'rgba(115, 125, 147, .12)', { r: 6, text: jj === 0 ? '∅' : String(b[jj - 1]), textColor: p.muted, font: '700 15px Consolas, monospace' }));
        }
        for (let ii = 0; ii <= n; ii++) {
          const y = y0 + (ii + 1) * ch;
          prims.push(R('rh' + ii, x0 - 34, y, 30, ch, 'rgba(115, 125, 147, .12)', { r: 6, text: ii === 0 ? '∅' : String(a[ii - 1]), textColor: p.muted, font: '700 15px Consolas, monospace' }));
          for (let jj = 0; jj <= m; jj++) {
            const x = x0 + jj * cw;
            let fill = dp[ii][jj] > 0 ? 'rgba(33, 182, 168, .10)' : 'rgba(35, 137, 195, .06)';
            let stroke = null, lw = 1.2;
            const isCur = ii === i && jj === j;
            if (backPhase && isCur) { fill = 'rgba(29, 155, 115, .22)'; stroke = p.success; lw = 2.5; }
            else if (!backPhase && isCur) { fill = 'rgba(213, 139, 37, .20)'; stroke = p.warning; lw = 2.5; }
            else if (atDiag && ii === i - 1 && jj === j - 1) { fill = 'rgba(33, 182, 168, .26)'; stroke = p.accent2; lw = 2; }
            else if (atMax && ii === i - 1 && jj === j) { fill = 'rgba(33, 182, 168, .26)'; stroke = p.accent2; lw = 2; }
            else if (atMax && ii === i && jj === j - 1) { fill = 'rgba(33, 182, 168, .26)'; stroke = p.accent2; lw = 2; }
            prims.push(R('c' + ii + '_' + jj, x, y, cw, ch, fill, { r: 6, stroke, lw, text: String(dp[ii][jj]), textColor: dp[ii][jj] > 0 || isCur ? p.text : p.muted, font: '700 16px Consolas, monospace' }));
          }
        }
        let note = 'dp 表：dp[i][j] = a 前 ' + (i >= 0 ? i : 0) + ' 个与 b 前 ' + (j >= 0 ? j : 0) + ' 个的 LCS 长度';
        if (atDiag) note = 'a[' + (i - 1) + '] = b[' + (j - 1) + '] → 斜对角 +1';
        else if (atMax) note = '字符不同 → 取 上方 与 左方 的较大值';
        else if (atBack) note = '字符相等 → 收集 ' + (i > 0 ? a[i - 1] : '') + '，斜向左上走';
        else if (atUp) note = '回溯：向上走一步';
        else if (atLeft) note = '回溯：向左走一步';
        else if (res !== null && (i <= 0 || j <= 0)) note = '回溯完成：LCS = ' + res.slice().reverse().join('');
        else if (res !== null) note = '回溯中：已收集 ' + res.length + ' 个字符，走到边界即结束';
        prims.push(Lb('note', 46, 66, note, { color: p.text, size: 18, weight: 600, align: 'left' }));
        prims.push(Lb('hint1', 46, 94, '橙 = 当前填写格　青 = 取值来源格　绿 = 回溯路径；青色格 = 已填好的值', { color: p.muted, size: 13, align: 'left' }));
        return prims;
      }
    },
    /* 0/1 背包：物品×容量 dp 表格 */
    knapViz: {
      stats(item, env) {
        const loc = nearestLocals(env, 'dp') || {};
        const dp = loc.dp || null;
        return [
          { label: '最优价值', value: dp ? String(dp[dp.length - 1][dp[0].length - 1]) : '—' },
          { label: '当前帧', value: env.idx + 1 }
        ];
      },
      scene(env) {
        const p = themeColors();
        const loc = nearestLocals(env, 'dp') || {};
        const dp = loc.dp || null;
        if (!dp || !dp.length) return [Lb('wait', 450, 230, '等待创建 dp 表…', { color: p.muted, size: 15 })];
        const weights = loc.weights || [], values = loc.values || [];
        const i = (loc.i !== undefined ? loc.i : -1), w = (loc.w !== undefined ? loc.w : -1);
        const atKeep = atLine(env, 'dp[i][w] = dp[i - 1][w]');
        const atTake = atLine(env, 'take = dp[i - 1][w - weights[i - 1]] + values[i - 1]');
        const atSet = atLine(env, 'dp[i][w] = take');
        const n = dp.length - 1, cap = dp[0].length - 1;
        const cw = Math.min(56, Math.floor(760 / (cap + 1))), ch = Math.min(56, Math.floor(280 / (n + 1)));
        const x0 = Math.round((900 - ((cap + 1) * cw + 64)) / 2) + 64, y0 = 110;
        const prims = [];
        prims.push(R('corner', x0 - 64, y0, 60, ch, 'rgba(115, 125, 147, .12)', { r: 6, text: '物品', textColor: p.muted, font: '700 13px Consolas, monospace' }));
        for (let ww = 0; ww <= cap; ww++) {
          prims.push(R('ch' + ww, x0 + ww * cw, y0, cw, ch, 'rgba(115, 125, 147, .12)', { r: 6, text: String(ww), textColor: p.muted, font: '700 15px Consolas, monospace' }));
        }
        prims.push(Lb('collab', x0 + (cap + 1) * cw / 2, y0 - 14, '背包容量 →', { color: p.muted, size: 13 }));
        for (let ii = 0; ii <= n; ii++) {
          const y = y0 + (ii + 1) * ch;
          const label = ii === 0 ? '∅' : 'w' + weights[ii - 1] + ' v' + values[ii - 1];
          const rowCur = ii === i;
          prims.push(R('rh' + ii, x0 - 64, y, 60, ch, rowCur ? 'rgba(213, 139, 37, .12)' : 'rgba(115, 125, 147, .12)', { r: 6, text: label, textColor: rowCur ? p.warning : p.muted, font: '700 13px Consolas, monospace' }));
          for (let ww = 0; ww <= cap; ww++) {
            const x = x0 + ww * cw;
            let fill = dp[ii][ww] > 0 ? 'rgba(33, 182, 168, .10)' : 'rgba(35, 137, 195, .06)';
            let stroke = null, lw = 1.2;
            const isCur = ii === i && ww === w;
            if (isCur) { fill = 'rgba(213, 139, 37, .20)'; stroke = p.warning; lw = 2.5; }
            else if (atKeep && ii === i - 1 && ww === w) { fill = 'rgba(33, 182, 168, .26)'; stroke = p.accent2; lw = 2; }
            else if (atTake && ii === i - 1 && ww === w - (weights[i - 1] || 0)) { fill = 'rgba(33, 182, 168, .26)'; stroke = p.accent2; lw = 2; }
            prims.push(R('c' + ii + '_' + ww, x, y, cw, ch, fill, { r: 6, stroke, lw, text: String(dp[ii][ww]), textColor: dp[ii][ww] > 0 || isCur ? p.text : p.muted, font: '700 15px Consolas, monospace' }));
          }
        }
        let note = 'dp[i][w]：前 i 件物品、容量 w 的最大价值';
        if (atKeep) note = '不选第 ' + i + ' 件 → 直接继承上一行';
        else if (atTake) note = '尝试选第 ' + i + ' 件（重 ' + (weights[i - 1] || '?') + ' 价 ' + (values[i - 1] || '?') + '）→ 看剩余容量 w-' + (weights[i - 1] || '?');
        else if (atSet) note = '选了更划算 → dp[i][w] 更新为 take';
        else if (i > 0) note = '第 ' + i + ' 行：逐个容量填写';
        prims.push(Lb('note', 46, 66, note, { color: p.text, size: 18, weight: 600, align: 'left' }));
        prims.push(Lb('hint1', 46, 94, '橙 = 当前格　青 = 取值来源格（上一行）', { color: p.muted, size: 13, align: 'left' }));
        return prims;
      }
    },
    /* Kadane：柱状数组 + cur/best 双卡 */
    kadaneViz: {
      stats(item, env) {
        const loc = nearestLocals(env, 'best') || {};
        return [
          { label: 'cur', value: loc.cur !== undefined ? String(loc.cur) : '—' },
          { label: 'best', value: loc.best !== undefined ? String(loc.best) : '—' },
          { label: '当前帧', value: env.idx + 1 }
        ];
      },
      scene(env) {
        const p = themeColors();
        const loc = nearestLocals(env, 'best') || {};
        const nums = loc.nums || null;
        if (!nums) return [Lb('wait', 450, 230, '等待读取数列…', { color: p.muted, size: 15 })];
        const best = (loc.best !== undefined ? loc.best : null), cur = (loc.cur !== undefined ? loc.cur : null);
        const k = (loc.k !== undefined ? loc.k : -1), x = (loc.x !== undefined ? loc.x : null);
        const prevLoc = prevLocals(env, 'best') || {};
        const prevCur = (prevLoc.cur !== undefined ? prevLoc.cur : null);
        const atCur = atLine(env, 'cur = max(x, cur + x)');
        const atBest = atLine(env, 'best = max(best, cur)');
        const n = nums.length;
        const lr = fitRow(n, 120, 16, 74, 40);
        const cw = lr.w, startX = lr.startX, baseY = 240, H = 70;
        const maxAbs = Math.max(...nums.map((v) => Math.abs(v)), 1);
        const prims = [];
        for (let ii = 0; ii < n; ii++) {
          const x2 = startX + ii * (cw + 16);
          const v = nums[ii];
          const h = Math.max(12, Math.abs(v) / maxAbs * H);
          const neg = v < 0;
          let fill = neg ? 'rgba(220, 80, 80, .16)' : 'rgba(35, 137, 195, .16)';
          let stroke = null;
          const visited = k >= 0 && ii <= k;
          if (visited) fill = neg ? 'rgba(220, 80, 80, .28)' : 'rgba(35, 137, 195, .30)';
          if (ii === k) { stroke = p.warning; }
          const yTop = neg ? baseY + 6 : baseY - h;
          prims.push(R('bar' + ii, x2, yTop, cw, h, fill, { r: 5, stroke, lw: 2.5, text: String(v), textColor: ii === k ? p.text : p.muted, font: '700 14px Consolas, monospace' }));
        }
        prims.push(Ln('axis', startX - 14, baseY, startX + n * (cw + 16), baseY, { color: p.line, width: 1.5 }));
        // cur / best 卡（下移，避开负值柱子的下探范围）
        const cardY = 372;
        const curDecide = cur !== null && x !== null && cur === x;
        prims.push(R('curCard', 250, cardY, 160, 64, 'rgba(213, 139, 37, .12)', { r: 10, text: 'cur = ' + (cur !== null ? cur : '…'), textColor: p.warning, font: '700 22px Consolas, monospace', textY: 40 }));
        prims.push(Lb('curLab', 330, cardY - 16, '以当前位置结尾', { color: p.muted, size: 13 }));
        prims.push(R('bestCard', 490, cardY, 160, 64, 'rgba(29, 155, 115, .12)', { r: 10, text: 'best = ' + (best !== null ? best : '…'), textColor: p.success, font: '700 22px Consolas, monospace', textY: 40 }));
        prims.push(Lb('bestLab', 570, cardY - 16, '历史最大', { color: p.muted, size: 13 }));
        let note = 'best = cur = ' + nums[0] + '，从第 2 个元素开始扫描';
        if (atCur) note = 'cur = max(' + x + ', ' + (prevCur !== null ? prevCur : '?') + ' + ' + x + ')：接上 or 重新开始？';
        else if (atBest) note = curDecide ? 'cur == x → 前面的和是负收益，从 ' + x + ' 重新开始' : 'cur = ' + cur + ' → 接上前面的子数组' + (best !== null && cur > best ? '，刷新 best' : '');
        else if (k >= 0 && k < n - 1) note = '已扫到 nums[' + k + ']';
        prims.push(Lb('note', 46, 66, note, { color: p.text, size: 18, weight: 600, align: 'left' }));
        prims.push(Lb('hint1', 46, 94, '橙框 = 当前元素　cur 一旦变负，后面从新元素重新开始（负收益不如单开）', { color: p.muted, size: 13, align: 'left' }));
        return prims;
      }
    },
    /* KMP：next 表构建 + 双指针匹配 */
    kmpViz: {
      stats(item, env) {
        const loc = nearestLocals(env, 'nxt') || {};
        const nxt = loc.nxt || null;
        const hits = (nearestLocals(env, 'hits') || {}).hits || null;
        return [
          { label: 'next 表', value: nxt ? '[' + nxt.join(',') + ']' : '—' },
          { label: '命中位置', value: hits ? (hits.length ? hits.join(',') : '无') : '—' },
          { label: '当前帧', value: env.idx + 1 }
        ];
      },
      scene(env) {
        const p = themeColors();
        const loc = nearestLocals(env, 'nxt') || {};
        const nxt = loc.nxt || null;
        if (!nxt) return [Lb('wait', 450, 230, '等待开始…', { color: p.muted, size: 15 })];
        const s = (nearestLocals(env, 's') || {}).s || '';
        const pstr = loc.p || (nearestLocals(env, 's') || {}).p || '';
        const inMatch = 'j' in loc;
        const i = (loc.i !== undefined ? loc.i : -1);
        const k = (loc.k !== undefined ? loc.k : -1);
        const j = (loc.j !== undefined ? loc.j : -1);
        const hits = (nearestLocals(env, 'hits') || {}).hits || [];
        const atBuild = atLine(env, 'nxt[i] = k');
        const atJumpB = atLine(env, 'k = nxt[k - 1]');
        const atJumpM = atLine(env, 'j = nxt[j - 1]');
        const atHit = atLine(env, 'hits.append(i - len(p) + 1)');
        const cw = Math.min(52, Math.floor(760 / Math.max(s.length, pstr.length)));
        const prims = [];
        const drawChars = (chars, y, key, hl) => {
          const totalW = chars.length * cw;
          const sx = (900 - totalW) / 2;
          for (let ii = 0; ii < chars.length; ii++) {
            let fill = 'rgba(35, 137, 195, .10)', stroke = null, lw = 1.2, textColor = p.text;
            if (hl && hl(ii)) { fill = hl(ii).fill; stroke = hl(ii).stroke; lw = 2.5; textColor = p.text; }
            prims.push(R(key + ii, sx + ii * cw, y, cw, 46, fill, { r: 6, stroke, lw, text: chars[ii], textColor, font: '700 18px Consolas, monospace' }));
          }
          return sx;
        };
        if (!inMatch) {
          // 建表阶段
          prims.push(Lb('phlab', 450, 130, '模式串 p（构建 next 表）', { color: p.muted, size: 14 }));
          const sx = drawChars(pstr.split(''), 148, 'pc', (ii) => {
            if (ii === i) return { fill: 'rgba(213, 139, 37, .20)', stroke: p.warning };
            if (ii === k && k > 0) return { fill: 'rgba(33, 182, 168, .20)', stroke: p.accent2 };
            return null;
          });
          if (i >= 1) {
            prims.push(Lb('iTag', sx + i * cw + cw / 2, 122, 'i ▾', { color: p.warning, size: 13, weight: 700 }));
            prims.push(Ln('iArr', sx + i * cw + cw / 2, 130, sx + i * cw + cw / 2, 146, { color: p.warning, width: 2 }));
          }
          if (k >= 1) {
            prims.push(Lb('kTag', sx + k * cw + cw / 2, 218, '▴ k（前缀）', { color: p.accent2, size: 13, weight: 700 }));
            prims.push(Ln('kArr', sx + k * cw + cw / 2, 208, sx + k * cw + cw / 2, 196, { color: p.accent2, width: 2 }));
          }
          prims.push(Lb('nxlab', 450, 284, 'next 表（最长相等前后缀）', { color: p.muted, size: 14 }));
          for (let ii = 0; ii < nxt.length; ii++) {
            const filled = ii < i || atBuild;
            prims.push(R('nx' + ii, sx + ii * cw, 302, cw, 42, ii === i && atBuild ? 'rgba(213, 139, 37, .20)' : (filled ? 'rgba(33, 182, 168, .10)' : 'rgba(35, 137, 195, .06)'), { r: 6, text: ii < i || atBuild ? String(nxt[ii]) : '', textColor: p.text, font: '700 16px Consolas, monospace' }));
          }
          let note = '构建 next 表：k 指向前缀末尾，i 指向后缀末尾';
          if (atJumpB) note = 'p[i] ≠ p[k] → k 沿 next 回退（继承已匹配的前后缀）';
          else if (atBuild) note = 'next[' + i + '] = ' + nxt[i] + '：前 ' + (i + 1) + ' 个字符的最长相等前后缀';
          prims.push(Lb('note', 46, 66, note, { color: p.text, size: 18, weight: 600, align: 'left' }));
          prims.push(Lb('hint1', 46, 94, '橙 = i（后缀）　青 = k（前缀）；字符相等则 k+1，失配则 k 沿 next 跳', { color: p.muted, size: 13, align: 'left' }));
        } else {
          // 匹配阶段
          const sx = drawChars(s.split(''), 136, 'sc', (ii) => {
            if (ii === i) return { fill: 'rgba(213, 139, 37, .20)', stroke: p.warning };
            if (hits.length && ii >= hits[hits.length - 1] && ii <= i) return { fill: 'rgba(29, 155, 115, .18)', stroke: p.success };
            return null;
          });
          const off = Math.max(0, i - Math.max(j, 0));
          prims.push(Lb('plab', 450, 224, '模式串 p（对齐在 s[' + off + '] 起）', { color: p.muted, size: 14 }));
          drawChars(pstr.split(''), 246, 'pm', (ii) => {
            if (j > 0 && ii < j) return { fill: 'rgba(29, 155, 115, .20)', stroke: p.success };
            if (ii === j) return { fill: 'rgba(213, 139, 37, .20)', stroke: p.warning };
            return null;
          });
          const pmx = (900 - pstr.length * cw) / 2;
          prims.push(Ln('align', pmx, 238, pmx + pstr.length * cw, 238, { color: p.line, width: 1 }));
          // j 指针（标签放在格子下方，不嵌进元素）
          if (j >= 0) {
            prims.push(Lb('jTag', pmx + j * cw + cw / 2, 306, 'j ▴', { color: p.warning, size: 13, weight: 700 }));
            prims.push(Ln('jArr', pmx + j * cw + cw / 2, 296, pmx + j * cw + cw / 2, 294, { color: p.warning, width: 2 }));
          }
          // next 表（底部静态）
          prims.push(Lb('nxlab', 450, 344, 'next 表', { color: p.muted, size: 13 }));
          for (let ii = 0; ii < nxt.length; ii++) {
            prims.push(R('nx' + ii, pmx + ii * cw, 362, cw, 38, 'rgba(33, 182, 168, .08)', { r: 5, text: String(nxt[ii]), textColor: p.text, font: '700 14px Consolas, monospace' }));
          }
          let note = '匹配阶段：i 永不回退，失配时 j 沿 next 回退';
          if (atHit) note = 'j == len(p) → 在位置 ' + (hits[hits.length - 1]) + ' 命中！j 回退继续找';
          else if (atJumpM) note = 's[' + i + '] ≠ p[' + j + '] → j 沿 next 回退到 ' + (j > 0 ? nxt[j - 1] : 0) + '（i 不动）';
          else if (j > 0) note = '已匹配 ' + j + ' 个字符，继续比较';
          prims.push(Lb('note', 46, 66, note, { color: p.text, size: 18, weight: 600, align: 'left' }));
          prims.push(Lb('hint1', 46, 94, '绿 = 已匹配段　橙 = 当前比较位；失配时 j 沿 next 跳，i 从不回退', { color: p.muted, size: 13, align: 'left' }));
          prims.push(Lb('slab', 450, 114, '主串 s', { color: p.muted, size: 14 }));
        }
        return prims;
      }
    },
    /* 堆：二叉树 + 数组行 */
    heapViz: {
      stats(item, env) {
        const h = (nearestLocals(env, 'h') || {}).h || [];
        return [
          { label: '堆顶', value: h.length ? String(h[0]) : '—' },
          { label: '大小', value: h.length },
          { label: '当前帧', value: env.idx + 1 }
        ];
      },
      scene(env) {
        const p = themeColors();
        const h = (nearestLocals(env, 'h') || {}).h || null;
        const prev = (prevLocals(env, 'h') || {}).h || null;
        if (!h) {
          return [Lb('wait', 450, 230, '等待创建堆…', { color: p.muted, size: 15 })];
        }
        const loc = env.frame && env.frame.locals ? env.frame.locals : {};
        const atAppend = atLine(env, 'h.append(op)');
        const atParent = atLine(env, 'parent = (i - 1)');
        const atUpSwap = atLine(env, 'h[i], h[parent]');
        const atUpLoop = atLine(env, 'while i > 0');
        const atIMoveUp = atLine(env, 'i = parent');
        const atUpCmp = atLine(env, 'if h[i] < h[parent]');
        const atUpSkip = atLine(env, 'else:');
        const atSwapTop = atLine(env, 'h[0], h[-1]');
        const atPopOut = atLine(env, 'out = h.pop()');
        const atSmall = atLine(env, 'small = i');
        const atDownSwap = atLine(env, 'h[i], h[small]');
        const atDownLoop = atLine(env, 'while True');
        const atIMoveDown = atLine(env, 'i = small');
        const atDownCmpL = atLine(env, 'h[left] < h[small]');
        const atDownCmpR = atLine(env, 'h[right] < h[small]');
        const atDownBreak = atLine(env, 'if small == i');
        const inUp = atParent || atUpSwap || atUpLoop || atIMoveUp || atUpCmp || atUpSkip;
        const inDown = atSmall || atDownSwap || atDownLoop || atIMoveDown || atDownCmpL || atDownCmpR || atDownBreak;
        const n = h.length;
        const prims = [];
        // 一维数组主视图
        const row = fitRow(n, 110, 10, 64, 30);
        const cellY = 200, cellH = 56;
        for (let i = 0; i < n; i++) {
          let fill = 'rgba(35, 137, 195, .14)';
          let stroke = null, lw = null;
          if (prev && i >= prev.length) fill = 'rgba(29, 155, 115, .20)';
          if (loc.i === i && (inUp || inDown)) { stroke = p.warning; lw = 2.5; }
          if (atParent && loc.parent === i) fill = 'rgba(33, 182, 168, .22)';
          if ((atSmall || atDownSwap) && loc.small === i && loc.small !== loc.i) fill = 'rgba(33, 182, 168, .22)';
          prims.push(R('hc' + i, row.startX + i * (row.w + 10), cellY, row.w, cellH, fill, { r: 8, stroke, lw, text: String(h[i]), textColor: p.text, font: cellFont(row.w), textY: cellH / 2 + 8 }));
          if (row.w >= 28) prims.push(Lb('hi' + i, row.startX + i * (row.w + 10) + row.w / 2, cellY + cellH + 16, i, { color: p.muted, size: 11, weight: 400 }));
        }
        prims.push(Lb('hlab', 450, 150, '数组 h（一维存储，无分支）', { color: p.muted, size: 14 }));
        // 指针标签：i 在格子上方，比较目标（parent/small）在格子下方
        if (loc.i !== undefined && (inUp || inDown) && loc.i < n) {
          const xi = row.startX + loc.i * (row.w + 10) + row.w / 2;
          prims.push(Ln('iArr', xi, 176, xi, 198, { color: p.warning, width: 2 }));
          prims.push(Lb('iTag', xi, 168, 'i ▾', { color: p.warning, size: 13, weight: 700 }));
        }
        if (inUp && loc.parent !== undefined && loc.parent < n) {
          const xp = row.startX + loc.parent * (row.w + 10) + row.w / 2;
          prims.push(Lb('pTag', xp, cellY + cellH + 34, '▴ parent', { color: p.accent2, size: 12, weight: 700 }));
        }
        if (inDown && loc.small !== undefined && loc.small !== loc.i && loc.small < n) {
          const xs = row.startX + loc.small * (row.w + 10) + row.w / 2;
          prims.push(Lb('sTag', xs, cellY + cellH + 34, '▴ small', { color: p.accent2, size: 12, weight: 700 }));
        }
        // 出堆：末尾被换出的值
        if ((atSwapTop || atPopOut) && 'out' in loc) {
          const xo = 450;
          prims.push(R('outBox', xo - 70, 330, 140, 44, 'rgba(223, 93, 104, .16)', { r: 8, stroke: p.danger, lw: 2, text: '出堆 → ' + loc.out, textColor: p.danger, font: '700 16px Consolas, monospace', textY: 27 }));
        }
        let note = 'h = [' + h.join(', ') + ']';
        if (atAppend) note = 'append(' + loc.op + ') → 新元素先放到末尾（绿），再与父节点比较上浮';
        else if (atParent) note = '上浮检查：h[i] 与父节点 h[(i-1)//2] 比较，比父小就交换';
        else if (atUpSwap) note = 'h[i] < h[parent] → 交换，i 跳到父位置继续上浮';
        else if (atIMoveUp) note = 'i 跳到父位置 ' + loc.i + '，继续向上比较';
        else if (atUpLoop) note = '上浮中：i=' + loc.i + '，只要 i>0 且比父节点小就一直向上';
        else if (atUpCmp) note = '比较：h[i]=' + h[loc.i] + ' 与 h[parent]=' + h[loc.parent] + (h[loc.i] < h[loc.parent] ? ' → 更小，准备交换' : '');
        else if (atUpSkip) note = 'h[i] ≥ h[parent] → 堆性质满足，上浮结束';
        else if (atSwapTop) note = '出堆：堆顶最小值与末尾交换（红），数组长度 -1';
        else if (atPopOut) note = '最小值 ' + loc.out + ' 离开数组，末尾元素补到堆顶后下沉';
        else if (atSmall) note = '下沉：small 指向 i 与左右孩子 2i+1 / 2i+2 中最小者';
        else if (atDownSwap) note = '孩子更小 → 交换下沉，i 跳到 small 继续';
        else if (atIMoveDown) note = 'i 跳到 ' + loc.i + '，继续向下比较';
        else if (atDownCmpL) note = loc.left < n ? '比较左孩子 h[' + loc.left + ']=' + h[loc.left] + ' 与当前最小 ' + h[loc.small] : '左孩子 ' + loc.left + ' 越界，跳过';
        else if (atDownCmpR) note = loc.right < n ? '比较右孩子 h[' + loc.right + ']=' + h[loc.right] + ' 与当前最小 ' + h[loc.small] : '右孩子 ' + loc.right + ' 越界，跳过';
        else if (atDownBreak) note = 'small == i → 比孩子都小或已是叶子，下沉结束';
        else if (atDownLoop) note = '下沉中：i=' + loc.i + '，直到不小于两个孩子或成为叶子';
        prims.push(Lb('note', 46, 66, note, { color: p.text, size: 18, weight: 600, align: 'left' }));
        prims.push(Lb('hint', 46, 94, '正数 = 入堆（append + 上浮），负数 = 出堆（换顶 + 下沉）；parent=(i-1)//2，孩子=2i+1、2i+2', { color: p.muted, size: 13, align: 'left' }));
        return prims;
      }
    },
    /* 汉诺塔：盘片滑动 */
    hanoi: {
      stats(item, env) {
        const moves = (nearestLocals(env, 'moves') || {}).moves || [];
        return [{ label: '已移动', value: moves.length }, { label: '当前帧', value: env.idx + 1 }];
      },
      scene(env) {
        const p = themeColors();
        const moves = (nearestLocals(env, 'moves') || {}).moves || null;
        if (!moves) {
          return [Lb('wait', 450, 230, '等待递归开始…', { color: p.muted, size: 15 })];
        }
        const nInput = Number((document.querySelector('#inputFields input[data-key="n"]') || {}).value) || 3;
        const n = Math.max(1, Math.min(4, nInput));
        const pegs = { A: [], B: [], C: [] };
        for (let d = n; d >= 1; d--) pegs.A.push(d);
        for (const [src, dst] of moves) {
          const disk = pegs[src].pop();
          pegs[dst].push(disk);
        }
        const appendLine = window.ALGO_LINE_OF(currentItem.code, 'moves.append((src, dst))');
        const pending = env.frame && env.frame.line === appendLine && env.frame.locals
          ? [env.frame.locals.src, env.frame.locals.dst] : null;
        const names = ['A', 'B', 'C'];
        const px = [200, 450, 700];
        const baseY = 380, rodH = 240;
        const prims = [];
        for (let r = 0; r < 3; r++) {
          prims.push(Ln('rodv' + r, px[r], baseY - rodH, px[r], baseY, { color: p.line, width: 3 }));
          prims.push(Ln('rodb' + r, px[r], baseY, px[r] + 120, baseY, { color: p.line, width: 3 }));
          prims.push(Lb('rodname' + r, px[r] + 60, baseY + 30, names[r], { color: p.muted, size: 18, weight: 700 }));
        }
        const diskColor = (d) => ['#df5d68', '#d58b25', '#21b6a8', '#2389c3'][(d - 1) % 4];
        for (let r = 0; r < 3; r++) {
          const stackArr = pegs[names[r]];
          for (let k = 0; k < stackArr.length; k++) {
            const d = stackArr[k];
            const w = 30 + d * 24;
            prims.push(R('disk' + d, px[r] + 60 - w / 2, baseY - (k + 1) * 26, w, 22, diskColor(d), {
              r: 8, text: d, font: '700 13px sans-serif', textY: 16
            }));
          }
        }
        if (pending && pending[0]) {
          for (const nm of pending) {
            const r = names.indexOf(nm);
            if (r >= 0) prims.push(Ring('ring' + nm, px[r] + 70, baseY - rodH / 2, 60, { color: p.warning, width: 3 }));
          }
          const movingDisk = pegs[pending[0]].length ? pegs[pending[0]][pegs[pending[0]].length - 1] : '';
          prims.push(Lb('pnote', 450, 92, '即将移动 盘 ' + movingDisk + '：' + pending[0] + ' → ' + pending[1], { color: p.warning, size: 18, weight: 700 }));
        } else if (moves.length) {
          prims.push(Lb('pnote', 450, 92, '已完成 ' + moves.length + ' 步移动', { color: p.text, size: 18, weight: 700 }));
        } else {
          prims.push(Lb('pnote', 450, 92, '递归展开中，还没有盘移动…', { color: p.muted, size: 18, weight: 700 }));
        }
        prims.push(Lb('hint', 46, 432, '橙框 = 本步涉及的两根柱子；每次都是把“上面 n-1 个”先挪开，再移最大盘', { color: p.muted, size: 13, align: 'left' }));
        return prims;
      }
    },
    /* 斐波那契调用树：虚拟大画布 + 滚动跟随栈顶 */
    fibTree: {
      stats(item, env) {
        let calls = 0, depth = 0;
        for (let k = 0; k <= env.idx; k++) {
          const f = env.frames[k];
          if (!f) continue;
          if (f.ev === 'call' && f.fn === 'fib') { calls++; depth++; }
          if (f.ev === 'ret' && f.fn === 'fib') depth--;
        }
        return [{ label: '已调用', value: calls }, { label: '当前栈深', value: depth }, { label: '当前帧', value: env.idx + 1 }];
      },
      surface(env) {
        const { leaves, maxDepth } = fibLayout(env);
        return {
          w: Math.max(900, 90 + Math.max(leaves, 8) * 58 + 40),
          h: Math.max(460, 110 + maxDepth * 74 + 90)
        };
      },
      scene(env) {
        const p = themeColors();
        const { nodes, stack } = env.__fibL || fibLayout(env);
        const slot = env.__fibL ? env.__fibL.slot : null;
        const prims = [];
        if (!nodes.length) {
          prims.push(Lb('wait', 450, 230, '等待调用 fib(n)…', { color: p.muted, size: 15 }));
          prims.push(Lb('legend', 46, 452, '树形展开：父调用在上，两次递归向下分叉；绿 = 已返回　青 = 计算中　橙圈 = 栈顶', { color: p.muted, size: 13, align: 'left' }));
          return prims;
        }
        const nodePos = (node) => ({ x: 60 + (slot ? slot[node.order] : node.order) * 58, y: 100 + node.depth * 74 });
        for (const node of nodes) {
          if (node.parent !== null && node.parent !== undefined) {
            const a = nodePos(nodes[node.parent]), b = nodePos(node);
            prims.push(Ln('fe' + node.order, a.x, a.y, b.x, b.y, { color: p.line, width: 2 }));
          }
        }
        const active = new Set(stack);
        for (const node of nodes) {
          const { x, y } = nodePos(node);
          let fill = p.accent;
          if (node.ret !== null && node.ret !== undefined) fill = p.success;
          if (active.has(node) && node.ret === null) fill = p.accent2;
          prims.push(Cir('fn' + node.order, x, y, 22, fill, node.k));
          if (node.ret !== null && node.ret !== undefined) {
            prims.push(Lb('fr' + node.order, x, y + 38, '→ ' + node.ret, { color: p.muted, size: 12, weight: 700, mono: true }));
          }
        }
        if (stack.length) {
          const top = stack[stack.length - 1];
          const { x, y } = nodePos(top);
          prims.push(Ring('topring', x, y, 27, { color: p.warning }));
        }
        const last = env.frames[env.idx] || {};
        let note = '调用 fib(n)…';
        if (last.ev === 'call' && last.fn === 'fib') note = '调用 fib(' + (last.locals ? last.locals.k : '') + ') → 压入调用栈';
        else if (last.ev === 'ret' && last.fn === 'fib') note = 'fib 返回 ' + last.ret + ' → 出栈，结果交给上一层';
        else if (last.fn === 'fib') {
          const kk = last.locals ? last.locals.k : '';
          if (last.line === window.ALGO_LINE_OF(currentItem.code, 'return fib(k - 1) + fib(k - 2)')) note = 'fib(' + kk + ') 需要先算 fib(' + (kk - 1) + ')，再算 fib(' + (kk - 2) + ')';
          else if (last.line === window.ALGO_LINE_OF(currentItem.code, 'if k <= 2')) note = 'fib(' + kk + ')：判断是否到达递归出口 k ≤ 2';
          else if (last.line === window.ALGO_LINE_OF(currentItem.code, 'return 1')) note = 'k ≤ 2 → 到达出口，返回 1';
        }
        prims.push(Lb('note', 46, 24, note, { color: p.text, size: 17, weight: 600, align: 'left' }));
        prims.push(Lb('legend', 46, 452, '树形展开：父调用在上，两次递归向下分叉；绿 = 已返回　青 = 计算中　橙圈 = 栈顶', { color: p.muted, size: 13, align: 'left' }));
        return prims;
      },
      focus(env) {
        const { stack, nodes, slot } = env.__fibL || fibLayout(env);
        if (!nodes.length) return null;
        const top = stack.length ? stack[stack.length - 1] : nodes[nodes.length - 1];
        return { x: 60 + slot[top.order] * 58, y: 100 + top.depth * 74 };
      }
    },
    /* 二叉树先序遍历 */
    treeWalk: {
      stats(item, env) {
        const order = (backLocals(env, 'order') || {}).order || [];
        return [
          { label: '已访问', value: order.length },
          { label: 'order', value: order.length ? '[' + order.join(', ') + ']' : '[]' },
          { label: '当前帧', value: env.idx + 1 }
        ];
      },
      scene(env) {
        const p = themeColors();
        const tree = (nearestLocals(env, 'tree') || {}).tree || null;
        if (!tree || typeof tree !== 'object') {
          return [Lb('wait', 450, 220, '等待建树…', { color: p.muted, size: 15 })];
        }
        const order = (backLocals(env, 'order') || {}).order || [];
        const tLoc = backLocals(env, 't');
        const curV = tLoc && tLoc.t && typeof tLoc.t === 'object' ? tLoc.t.v : null;
        const pos = {};
        let counter = 0;
        let totalNodes = 0;
        (function cnt(node) { if (node && typeof node === 'object') { totalNodes++; cnt(node.l); cnt(node.r); } })(tree);
        const tSpacing = Math.min(145, (760 - 48) / Math.max(1, totalNodes - 1));
        const nodeR = totalNodes > 6 ? 19 : 24;
        const layout = (node, depth) => {
          if (!node || typeof node !== 'object') return;
          layout(node.l, depth + 1);
          pos[node.v] = { x: 90 + counter * tSpacing, y: 96 + depth * 78, node };
          counter++;
          layout(node.r, depth + 1);
        };
        layout(tree, 0);
        const prims = [];
        const link = (node) => {
          if (!node || typeof node !== 'object') return;
          for (const child of [node.l, node.r]) {
            if (child && typeof child === 'object') {
              prims.push(Ln('te' + node.v + '-' + child.v, pos[node.v].x, pos[node.v].y + nodeR, pos[child.v].x, pos[child.v].y - nodeR, { color: p.line, width: 2 }));
              link(child);
            }
          }
        };
        link(tree);
        const atLeft = atLine(env, 'walk(t["l"])');
        const atRight = atLine(env, 'walk(t["r"])');
        const atAppend = atLine(env, 'order.append(t["v"])');
        const drawNd = (node) => {
          const pp = pos[node.v];
          const visited = order.includes(node.v);
          let fill = 'rgba(35, 137, 195, .16)';
          let light = false;
          if (visited) { fill = p.success; light = true; }
          if (atAppend && curV === node.v) { fill = p.warning; light = true; }
          prims.push(Cir('tn' + node.v, pp.x, pp.y, nodeR, fill, node.v, { textColor: light ? '#fff' : p.text }));
          if (curV === node.v && !atAppend) {
            prims.push(Ring('tring', pp.x, pp.y, nodeR + 6, { color: atLeft || atRight ? p.accent2 : p.warning }));
          }
        };
        const walkDraw = (node) => {
          if (!node || typeof node !== 'object') return;
          drawNd(node);
          walkDraw(node.l);
          walkDraw(node.r);
        };
        walkDraw(tree);
        prims.push(Lb('orderlab', 450, 390, 'order = [' + order.join(', ') + ']', { color: p.muted, size: 13, weight: 700, mono: true }));
        const ord = currentItem.order || 'pre';
        const ordName = ord === 'pre' ? '前序' : (ord === 'in' ? '中序' : '后序');
        const ordSeq = ord === 'pre' ? '根 → 左 → 右' : (ord === 'in' ? '左 → 根 → 右' : '左 → 右 → 根');
        let note = 'walk(tree)：' + ordName + '遍历，顺序 ' + ordSeq;
        if (atAppend && curV !== null && curV !== undefined) {
          note = ord === 'pre' ? '一进来就访问根 ' + curV + ' → 记入 order（根 → 左 → 右）'
            : (ord === 'in' ? '左子树全部记完 → 轮到根 ' + curV + ' → 记入 order（左 → 根 → 右）'
              : '左右子树都记完 → 轮到根 ' + curV + ' → 记入 order（左 → 右 → 根）');
        } else if (atLeft) {
          note = ord === 'in' || ord === 'post' ? '先递归左子树 walk(t["l"])（左边的先记）' : '访问完根，先递归左子树 walk(t["l"])';
        } else if (atRight) {
          note = ord === 'post' ? '再递归右子树 walk(t["r"])（两个子树都完才轮到根）'
            : (ord === 'in' ? '根已记入，再递归右子树 walk(t["r"])' : '左子树递归完，再递归右子树 walk(t["r"])');
        } else if (tLoc && tLoc.t === null) note = 't 是 None → 空子树，直接返回';
        prims.push(Lb('note', 46, 424, note, { color: p.text, size: 17, weight: 600, align: 'left' }));
        prims.push(Lb('hint', 46, 448, '橙圈 = 当前所在节点　绿色 = 已记入 order　三个例子的区别只在 order.append 那行的位置' + (ord === 'in' ? '　提示：二叉搜索树中序遍历恰好有序' : ''), { color: p.muted, size: 13, align: 'left' }));
        return prims;
      }
    },
    /* BFS / DFS 迷宫 */
    mazeSearch: {
      stats(item, env) {
        const visited = (nearestLocals(env, 'visited') || {}).visited || [];
        const q = (nearestLocals(env, 'queue') || {}).queue;
        const s = (nearestLocals(env, 'stack') || {}).stack;
        const frontier = q || s || [];
        return [
          { label: '已探索', value: visited.length },
          { label: q ? '队列长度' : '栈深度', value: frontier.length },
          { label: '当前帧', value: env.idx + 1 }
        ];
      },
      scene(env) {
        const p = themeColors();
        const grid = (nearestLocals(env, 'grid') || {}).grid || null;
        if (!grid) {
          return [Lb('wait', 450, 230, '等待载入迷宫…', { color: p.muted, size: 15 })];
        }
        const visited = (nearestLocals(env, 'visited') || {}).visited || [];
        const q = (nearestLocals(env, 'queue') || {}).queue;
        const s = (nearestLocals(env, 'stack') || {}).stack;
        const frontier = q || s || [];
        const curLoc = backLocals(env, 'cur');
        const cur = curLoc && curLoc.cur ? curLoc.cur : null;
        const foundLoc = backLocals(env, 'found');
        const found = foundLoc ? foundLoc.found === true : false;
        const path = (backLocals(env, 'path') || {}).path || null;
        const nxtLoc = backLocals(env, 'nxt');
        const rows = grid.length, cols = grid[0].length;
        const cs = Math.min(62, 720 / Math.max(rows, cols));
        const gx = (900 - cols * cs) / 2;
        const gy = (460 - rows * cs) / 2 - 6;
        const isFrontier = (r, c) => frontier.some((cell) => cell[0] === r && cell[1] === c);
        const isVisited = (r, c) => visited.some((cell) => cell[0] === r && cell[1] === c);
        const inPath = (r, c) => path && path.some((cell) => cell[0] === r && cell[1] === c);
        const prims = [];
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const x = gx + c * cs, y = gy + r * cs;
            let fill = 'rgba(35, 137, 195, .10)';
            if (grid[r][c] === 1) fill = p.muted;
            if (isVisited(r, c)) fill = 'rgba(35, 137, 195, .35)';
            if (inPath(r, c)) fill = p.success;
            if (isFrontier(r, c) && !inPath(r, c)) fill = 'rgba(33, 182, 168, .30)';
            const prim = R('mc' + r + '_' + c, x + 2, y + 2, cs - 4, cs - 4, fill, { r: 6 });
            if (r === 0 && c === 0) prim.text = 'S';
            if (r === rows - 1 && c === cols - 1) prim.text = 'E';
            if (prim.text) { prim.textColor = '#fff'; prim.font = '700 16px sans-serif'; prim.textY = cs / 2 + 2; }
            prims.push(prim);
          }
        }
        if (cur && !inPath(cur[0], cur[1])) {
          prims.push(Ring('curring', gx + cur[1] * cs + cs / 2, gy + cur[0] * cs + cs / 2, cs / 2 - 2, { color: p.warning }));
        }
        if (nxtLoc && nxtLoc.nxt) {
          prims.push(Ring('nxtring', gx + nxtLoc.nxt[1] * cs + cs / 2, gy + nxtLoc.nxt[0] * cs + cs / 2, cs / 2 - 2, { color: p.accent2, width: 2.5, dashed: true }));
        }
        const atPop = atLine(env, 'queue.pop(0)') || atLine(env, 'stack.pop()');
        const atAdd = atLine(env, 'visited.add(nxt)');
        const atEnd = atLine(env, 'if cur == end');
        let note = '从 S 出发探索所有可走的格子';
        if (atPop && cur) note = '取出 ' + (q ? '队首' : '栈顶') + ' (' + cur[0] + ', ' + cur[1] + ')';
        else if (atEnd && cur) note = '检查是否到达终点 (' + cur[0] + ', ' + cur[1] + ')';
        else if (atAdd && nxtLoc && nxtLoc.nxt) note = '(' + nxtLoc.nxt[0] + ', ' + nxtLoc.nxt[1] + ') 没走过 → 标记已探索并加入' + (q ? '队尾' : '栈顶');
        else if (found && path) note = '找到终点！沿 prev 回溯并反转 → 最短路长 ' + path.length + ' 步';
        else if (found) note = '到达终点！';
        prims.push(Lb('note', 46, 26, note, { color: p.text, size: 17, weight: 600, align: 'left' }));
        prims.push(Lb('legend', 46, 448, '蓝 = 已探索　青 = ' + (q ? '队列中待处理' : '栈中待回溯') + '　橙框 = 当前取出　绿 = 最终路径　深灰 = 墙', { color: p.muted, size: 13, align: 'left' }));
        return prims;
      }
    },
    /* Dijkstra / A*：带数值的寻路 */
    mazeSearchW: {
      stats(item, env) {
        const mode = item.mode || 'dijkstra';
        if (mode === 'astar') {
          const open = (backLocals(env, 'open_') || {}).open_;
          const gLoc = (backLocals(env, 'g') || {}).g;
          const ge = gLoc ? Object.keys(gLoc).length : 0;
          return [
            { label: '开放列表', value: open ? open.length : '—' },
            { label: '已发现格子', value: gLoc ? ge : '—' },
            { label: '当前帧', value: env.idx + 1 }
          ];
        }
        const done = (backLocals(env, 'done') || {}).done;
        const dist = (backLocals(env, 'dist') || {}).dist;
        return [
          { label: '已确定', value: done ? done.length : '—' },
          { label: '已触及格子', value: dist ? Object.keys(dist).filter((k) => dist[k] < 999).length : '—' },
          { label: '当前帧', value: env.idx + 1 }
        ];
      },
      scene(env) {
        const p = themeColors();
        const mode = currentItem.mode || 'dijkstra';
        const grid = (nearestLocals(env, 'grid') || {}).grid || null;
        if (!grid) {
          return [Lb('wait', 450, 230, '等待载入迷宫…', { color: p.muted, size: 15 })];
        }
        const rows = grid.length, cols = grid[0].length;
        const end = [rows - 1, cols - 1];
        const mh = (r, c) => Math.abs(r - end[0]) + Math.abs(c - end[1]);
        const key = (r, c) => '(' + r + ', ' + c + ')';
        // 用 backLocals（只向回搜索）：初始化阶段 dist/g 尚未定义时就显示空白，随代码逐格填充
        const dist = mode === 'dijkstra' ? ((backLocals(env, 'dist') || {}).dist || null) : null;
        const gmap = mode === 'astar' ? ((backLocals(env, 'g') || {}).g || null) : null;
        const val = mode === 'dijkstra' ? dist : gmap;
        const done = mode === 'dijkstra' ? ((backLocals(env, 'done') || {}).done || null) : null;
        const openS = mode === 'astar' ? ((backLocals(env, 'open_') || {}).open_ || null) : null;
        const prevM = (nearestLocals(env, 'prev') || {}).prev || null;
        const path = (backLocals(env, 'path') || {}).path || null;
        const curLoc = backLocals(env, 'cur');
        const cur = curLoc && curLoc.cur ? curLoc.cur : null;
        const cs = Math.min(64, 380 / Math.max(rows, cols));
        const gx = (900 - cols * cs) / 2 - 40;
        const gy = (460 - rows * cs) / 2 + 14;
        const isDone = (r, c) => done && done.some((cell) => cell[0] === r && cell[1] === c);
        const isOpen = (r, c) => openS && openS.some((cell) => cell[0] === r && cell[1] === c);
        const inPath = (r, c) => path && path.some((cell) => cell[0] === r && cell[1] === c);
        const prims = [];
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const x = gx + c * cs, y = gy + r * cs;
            let fill = 'rgba(35, 137, 195, .10)';
            let text = '';
            if (grid[r][c] === 1) fill = p.muted;
            else {
              const v = val ? val[key(r, c)] : undefined;
              const filled = val && v !== undefined;
              const touched = filled && v < 999;
              if (mode === 'dijkstra') {
                if (touched) fill = isDone(r, c) ? 'rgba(35, 137, 195, .40)' : 'rgba(33, 182, 168, .30)';
              } else {
                if (touched) fill = isOpen(r, c) ? 'rgba(33, 182, 168, .30)' : 'rgba(35, 137, 195, .40)';
              }
              text = filled ? (touched ? String(v) : '∞') : '';
            }
            if (inPath(r, c)) fill = p.success;
            const prim = R('mc' + r + '_' + c, x + 2, y + 2, cs - 4, cs - 4, fill, { r: 6, text, textColor: '#fff', font: '700 15px Consolas, monospace', textY: cs / 2 + 3 });
            if (r === 0 && c === 0 && !text) prim.text = 'S';
            if (r === end[0] && c === end[1] && !text) prim.text = 'E';
            if (prim.text && prim.text.length === 1) { prim.textColor = '#fff'; prim.font = '700 16px sans-serif'; }
            prims.push(prim);
          }
        }
        if (cur && !inPath(cur[0], cur[1])) {
          prims.push(Ring('curring', gx + cur[1] * cs + cs / 2, gy + cur[0] * cs + cs / 2, cs / 2 - 2, { color: p.warning, width: 2.5 }));
        }
        const atInit = atLine(env, 'dist[(r, c)] = 999') || atLine(env, 'g = {start: 0}');
        const atStart = atLine(env, 'dist[start] = 0');
        const atScan = atLine(env, 'if cell not in done') || atLine(env, 'if f < best');
        const atPick = atLine(env, 'if cur is None or cur == end') || atLine(env, 'if cur == end');
        const atDone = atLine(env, 'done.add(cur)') || atLine(env, 'open_.discard(cur)');
        const atRelax = atLine(env, 'dist[nxt] = new') || atLine(env, 'g[nxt] = new');
        const atLoop = atLine(env, 'while True') || atLine(env, 'while open_');
        let note = mode === 'dijkstra' ? '初始化 dist 表：逐格填入 ∞' : '初始化：起点 g = 0';
        if (atInit) note = mode === 'dijkstra' ? '初始化 dist 表：逐格填入 ∞（999 代替），还没走到的格子都当作无穷远' : '起点 g = 0，加入开放列表';
        else if (atStart) note = '起点 dist = 0，准备开始';
        else if (atScan) note = mode === 'dijkstra' ? '正在扫描未确定的格子，找 dist 最小的…' : '正在开放列表中逐个算 f = g + h，挑最小的…';
        else if (atPick && cur) note = cur[0] === end[0] && cur[1] === end[1] ? '选出终点 → 结束，回溯 prev 得最短路' : (mode === 'dijkstra' ? '选出未确定中 dist 最小的 ' + cur : '选出 f 最小的 ' + cur);
        else if (atDone && cur) note = mode === 'dijkstra' ? cur + ' 的 dist 已确定（蓝色），开始看邻居' : cur + ' 移出开放列表（蓝色），开始看邻居';
        else if (atRelax && cur) note = '松弛成功：邻居的 dist/g 更新为更小的值，并记下 prev';
        else if (atLoop) note = mode === 'dijkstra' ? '新一轮：从未确定的格子里全局挑 dist 最小' : '新一轮：从开放列表里挑 f = g + h 最小';
        else if (path) note = '完成！最短路长 ' + path.length + ' 步：' + path.map((c) => '(' + c[0] + ',' + c[1] + ')').join('→');
        prims.push(Lb('note', 46, 26, note, { color: p.text, size: 17, weight: 600, align: 'left' }));
        const legend = mode === 'dijkstra'
          ? '深蓝 = dist 已确定　青 = 已触及待定　格内数字 = dist　绿 = 最短路　橙框 = 当前处理'
          : '青 = 开放列表（待挑 f 最小）　深蓝 = 已处理　格内数字 = g（真实步数）　绿 = 最短路　橙框 = 当前处理';
        prims.push(Lb('legend', 46, 448, legend, { color: p.muted, size: 13, align: 'left' }));
        prims.push(Lb('hint2', 46, 52, mode === 'dijkstra' ? '每轮全局挑最小的 → 慢但稳；A* 用启发函数 h 提前朝终点方向找' : 'h = |行差| + |列差|（曼哈顿距离），f = g + h；h 只估算不走墙', { color: p.muted, size: 13, align: 'left' }));
        return prims;
      }
    },
    /* 顺序查找 */
    linearSearch: {
      stats(item, env) {
        const iLoc = backLocals(env, 'i');
        const tgt = (backLocals(env, 'target') || {}).target;
        const found = atLine(env, 'return i');
        return [
          { label: '已比对', value: iLoc && typeof iLoc.i === 'number' ? iLoc.i + 1 : 0 },
          { label: 'target', value: tgt === undefined ? '—' : String(tgt) },
          { label: '结果', value: found && iLoc ? '下标 ' + iLoc.i : '查找中' },
          { label: '当前帧', value: env.idx + 1 }
        ];
      },
      scene(env) {
        const p = themeColors();
        const arr = (nearestLocals(env, 'arr') || {}).arr || [];
        const iLoc = backLocals(env, 'i');
        const tgt = (backLocals(env, 'target') || {}).target;
        const found = atLine(env, 'return i');
        const n = arr.length;
        const lr = fitRow(n, 120, 12, 84, 38);
        const cw = lr.w, chh = 64, gap = 12;
        const startX = lr.startX;
        const y = 220;
        const prims = [];
        prims.push(R('target', 320, 70, 260, 50, p.accent, { r: 12, text: 'target = ' + (tgt === undefined ? '…' : tgt), font: '700 20px sans-serif', textY: 32 }));
        for (let k = 0; k < n; k++) {
          let fill = 'rgba(35, 137, 195, .16)';
          let light = false;
          if (iLoc && typeof iLoc.i === 'number') {
            if (found && k === iLoc.i) { fill = p.success; light = true; }
            else if (k < iLoc.i) fill = 'rgba(115, 138, 165, .18)';
            else if (k === iLoc.i && !found) { fill = p.warning; light = true; }
          }
          prims.push(R('lc' + k, startX + k * (cw + gap), y, cw, chh, fill, { text: arr[k], light, idx: cw >= 46 ? k : undefined, idxColor: p.muted, font: cellFont(cw) }));
          if (cw >= 46 && iLoc && typeof iLoc.i === 'number' && k < iLoc.i && !(found && k === iLoc.i)) {
            prims.push(Lb('x' + k, startX + k * (cw + gap) + cw - 12, y + 14, '✗', { color: p.muted, size: 15, weight: 700 }));
          }
        }
        let note = 'for i in range(len(arr)) → 从头开始';
        if (found) note = iLoc ? '找到 ' + tgt + '！位置 = 下标 ' + iLoc.i + '，返回 ' + iLoc.i : '';
        else if (iLoc && typeof iLoc.i === 'number') note = '正在比对 arr[' + iLoc.i + '] = ' + (iLoc.i < n ? arr[iLoc.i] : '') + (iLoc.i < n && arr[iLoc.i] === tgt ? '，命中！' : '，不等于 ' + tgt + '，继续');
        prims.push(Lb('note', 46, 330, note, { color: p.text, size: 18, weight: 600, align: 'left' }));
        prims.push(Lb('hint1', 46, 356, '橙色 = 正在比对　灰色 ✗ = 已排除　绿色 = 命中', { color: p.muted, size: 13, align: 'left' }));
        prims.push(Lb('hint2', 46, 380, '数据不需要有序，但最坏要找 n 次', { color: p.muted, size: 13, align: 'left' }));
        return prims;
      }
    },
    /* 二分查找：L / M / R 指针滑动 */
    binarySearch: {
      stats(item, env) {
        const lLoc = backLocals(env, 'left');
        const rLoc = backLocals(env, 'right');
        const mLoc = backLocals(env, 'mid');
        return [
          { label: '区间', value: lLoc ? '[' + lLoc.left + ', ' + (rLoc ? rLoc.right : '—') + ']' : '—' },
          { label: 'mid', value: mLoc && 'mid' in mLoc ? String(mLoc.mid) : '—' },
          { label: '当前帧', value: env.idx + 1 }
        ];
      },
      scene(env) {
        const p = themeColors();
        const arr = (nearestLocals(env, 'arr') || {}).arr || [];
        const tgt = (backLocals(env, 'target') || {}).target;
        const lLoc = backLocals(env, 'left');
        const rLoc = backLocals(env, 'right');
        const mLoc = backLocals(env, 'mid');
        const n = arr.length;
        const br = fitRow(n, 120, 10, 74, 34);
        const cw = br.w, chh = 60, gap = 10;
        const startX = br.startX;
        const y = 230;
        const prims = [];
        prims.push(R('target', 320, 40, 260, 44, p.accent, { r: 12, text: 'target = ' + (tgt === undefined ? '…' : tgt), font: '700 19px sans-serif', textY: 29 }));
        const left = lLoc ? lLoc.left : 0;
        const right = rLoc ? rLoc.right : n - 1;
        const mid = mLoc && 'mid' in mLoc ? mLoc.mid : null;
        const found = atLine(env, 'return mid');
        const px = (i) => startX + i * (cw + gap) + cw / 2;
        for (let k = 0; k < n; k++) {
          const inRange = k >= left && k <= right;
          let fill = inRange ? 'rgba(35, 137, 195, .18)' : 'rgba(115, 138, 165, .14)';
          let light = false;
          if (found && k === mid) { fill = p.success; light = true; }
          else if (k === mid && inRange) { fill = p.warning; light = true; }
          prims.push(R('bc' + k, startX + k * (cw + gap), y, cw, chh, fill, {
            text: arr[k], light, idx: cw >= 44 ? k : undefined,
            idxColor: inRange ? p.muted : 'rgba(115, 138, 165, .6)', font: cellFont(cw)
          }));
          if (!inRange && cw >= 44) {
            prims.push(Lb('bx' + k, startX + k * (cw + gap) + cw - 10, y + 12, '✗', { color: 'rgba(115, 138, 165, .55)', size: 14, weight: 700 }));
          }
        }
        if (lLoc) {
          if (left >= 0 && left < n) {
            prims.push(Lb('Lp', px(left), y - 12, 'L', { color: p.accent2, size: 15, weight: 700 }));
          }
          if (right >= 0 && right < n) {
            prims.push(Lb('Rp', px(right), y - 12, 'R', { color: p.accent2, size: 15, weight: 700 }));
          }
          if (mid !== null && mid >= 0 && mid < n) {
            prims.push(Lb('Mp', px(mid), y + chh + 38, 'M', { color: p.warning, size: 15, weight: 700 }));
            prims.push(Ln('mline', px(mid), y + chh + 26, px(mid), y + chh + 22, { color: p.warning, width: 2 }));
          }
          if (right >= left && left < n && right >= 0) {
            prims.push(Ln('range', px(left) - cw / 2 + 6, y + chh + 10, px(right) + cw / 2 - 6, y + chh + 10, { color: p.accent2, width: 3 }));
          }
        }
        let note = 'sorted(arr) → 排好序才能二分';
        if (found) note = mid !== null ? '找到 ' + tgt + '！返回下标 ' + mid : '';
        else if (mLoc && 'mid' in mLoc) {
          const mv = mid >= 0 && mid < n ? arr[mid] : null;
          if (mv === tgt) note = 'arr[' + mid + '] = ' + mv + ' = target，命中！';
          else if (mv !== null && mv < tgt) note = 'arr[' + mid + '] = ' + mv + ' < ' + tgt + ' → 目标在右半边，left = mid + 1';
          else if (mv !== null) note = 'arr[' + mid + '] = ' + mv + ' > ' + tgt + ' → 目标在左半边，right = mid - 1';
        } else if (lLoc) note = 'while left <= right → 每轮取中间位置 mid = (left + right) // 2';
        prims.push(Lb('note', 46, 348, note, { color: p.text, size: 18, weight: 600, align: 'left' }));
        prims.push(Lb('hint1', 46, 374, '蓝色下划线 = 当前搜索区间　橙色 M = mid　灰色 ✗ = 已排除　绿色 = 命中', { color: p.muted, size: 13, align: 'left' }));
        prims.push(Lb('hint2', 46, 398, '每次比较淘汰一半，1000 个数据最多 10 次', { color: p.muted, size: 13, align: 'left' }));
        return prims;
      }
    },
    /* 选择排序 */
    selectBars: {
      stats(item, env) {
        return [
          { label: '比较', value: countLine(env, 'if arr[j] < arr[min_idx]') },
          { label: '交换', value: countLine(env, 'arr[i], arr[min_idx]') },
          { label: '当前帧', value: env.idx + 1 }
        ];
      },
      scene(env) {
        const p = themeColors();
        const loc = nearestLocals(env, 'arr') || {};
        const arr = loc.arr || [];
        const i = 'i' in loc ? loc.i : -1;
        const minIdx = (nearestLocals(env, 'min_idx') || {}).min_idx !== undefined ? (nearestLocals(env, 'min_idx') || {}).min_idx : -1;
        const jLoc = nearestLocals(env, 'j');
        const j = jLoc ? jLoc.j : -1;
        const atCompare = atLine(env, 'if arr[j] < arr[min_idx]');
        const atSwap = atLine(env, 'arr[i], arr[min_idx]');
        const n = arr.length;
        const sr = fitRow(n, 140, 10, 84, 36), ch = 60, gap = 10;
        const cw = sr.w;
        const startX = sr.startX;
        const y = 220;
        const prims = [];
        for (let k = 0; k < n; k++) {
          let fill = 'rgba(35, 137, 195, .14)';
          let light = false;
          if (i >= 0 && k < i) { fill = p.success; light = true; }
          if (atSwap && (k === i || k === minIdx)) { fill = p.danger; light = true; }
          else if (k === minIdx) { fill = p.accent2; light = true; }
          else if (atCompare && k === j) { fill = p.warning; light = true; }
          if (k === i && fill === 'rgba(35, 137, 195, .14)') fill = 'rgba(35, 137, 195, .30)';
          prims.push(R('sb' + k, startX + k * (cw + gap), y, cw, ch, fill, { text: arr[k], light, idx: k, idxColor: p.muted }));
        }
        if (minIdx >= 0) {
          prims.push(Lb('minlab', startX + minIdx * (cw + gap) + cw / 2, y + ch + 34, 'min', { color: p.accent2, size: 14, weight: 700 }));
        }
        if (atSwap && i >= 0) {
          prims.push(R('swapring', startX + i * (cw + gap), y - 8, cw, ch + 16, 'rgba(0,0,0,0)', { stroke: p.danger, lw: 2.5, dashed: true, r: 10 }));
        }
        let note = 'n = ' + n + '，第 ' + (i + 1) + ' 轮：从 [' + (i + 1) + '..' + (n - 1) + '] 中找最小值';
        if (atCompare && j >= 0) note = 'arr[' + j + ']=' + (j < n ? arr[j] : '') + (minIdx >= 0 && j < n && arr[j] < arr[minIdx] ? ' < arr[' + minIdx + ']=' + arr[minIdx] + ' → 更新 min_idx=' + j : ' ≥ arr[' + (minIdx >= 0 ? minIdx : 0) + ']=' + (minIdx >= 0 ? arr[minIdx] : '') + ' → min 不变');
        else if (atSwap) note = '本轮最小值 ' + (minIdx >= 0 ? arr[minIdx] : '') + ' 与 arr[' + i + '] 交换 → 位置 ' + i + ' 就绪';
        prims.push(Lb('note', 46, 330, note, { color: p.text, size: 18, weight: 600, align: 'left' }));
        prims.push(Lb('hint1', 46, 356, '绿色 = 已就位　青色 min = 当前最小　橙色 = 正在比较　红色 = 即将交换', { color: p.muted, size: 13, align: 'left' }));
        prims.push(Lb('hint2', 46, 380, '每轮选出最小值放前面，交换次数最少（最多 n-1 次）', { color: p.muted, size: 13, align: 'left' }));
        return prims;
      }
    },
    /* 插入排序：key 卡片滑入 */
    insertBars: {
      stats(item, env) {
        return [
          { label: '比较', value: countLine(env, 'while j >= 0') },
          { label: '移动', value: countLine(env, 'arr[j + 1] = arr[j]') },
          { label: '当前帧', value: env.idx + 1 }
        ];
      },
      scene(env) {
        const p = themeColors();
        const loc = nearestLocals(env, 'arr') || {};
        const arr = loc.arr || [];
        const i = 'i' in loc ? loc.i : -1;
        const keyLoc = backLocals(env, 'key');
        const key = keyLoc ? keyLoc.key : null;
        const jLoc = nearestLocals(env, 'j');
        const j = jLoc ? jLoc.j : -1;
        const atShift = atLine(env, 'arr[j + 1] = arr[j]');
        const atInsert = atLine(env, 'arr[j + 1] = key');
        const atWhile = atLine(env, 'while j >= 0');
        const keyStale = atLine(env, 'key = arr[i]');
        const keyShown = key !== null && key !== undefined && !keyStale;
        const n = arr.length;
        const sr = fitRow(n, 140, 10, 84, 36), ch = 60, gap = 10;
        const cw = sr.w;
        const startX = sr.startX;
        const y = 230;
        const prims = [];
        for (let k = 0; k < n; k++) {
          let fill = 'rgba(35, 137, 195, .14)';
          let light = false;
          if (atInsert && k === j + 1) { fill = p.success; light = true; }
          else if (i >= 0 && k < i) { fill = p.success; light = true; }
          else if (atShift && k === j) { fill = p.warning; light = true; }
          if (k === i && fill === 'rgba(35, 137, 195, .14)') fill = 'rgba(35, 137, 195, .30)';
          prims.push(R('ic' + k, startX + k * (cw + gap), y, cw, ch, fill, { text: arr[k], light, idx: k, idxColor: p.muted }));
        }
        if (keyShown) {
          prims.push(R('keycard', 370, 92, 160, 46, p.accent, { r: 12, text: 'key = ' + key, font: '700 19px sans-serif', textY: 29 }));
          const slot = j + 1;
          if (slot >= 0 && slot < n) {
            const px = startX + slot * (cw + gap) + cw / 2;
            prims.push(Ln('keyarrow', 450, 140, px, y - 12, { color: atInsert ? p.success : p.accent, width: 2, dashed: true }));
            prims.push(Lb('slotlab', px, y - 20, '插入位置 [' + slot + ']', { color: atInsert ? p.success : p.accent, size: 13, weight: 700 }));
          }
        }
        let note = 'n = ' + n;
        if (atWhile && j >= 0) note = j >= 0 && j < n && arr[j] > key ? 'arr[' + j + ']=' + arr[j] + ' > key=' + key + ' → 需要继续后移' : (j >= 0 ? 'arr[' + j + ']=' + arr[j] + ' ≤ key → 停，插入到 [' + (j + 1) + ']' : 'j < 0 → key 插到最前面 [0]');
        else if (atShift && j >= 0) note = 'arr[' + j + ']=' + (j < n ? arr[j] : '') + ' 后移到 [' + (j + 1) + ']，j 减 1 继续向前看';
        else if (atInsert && j >= 0) note = 'key=' + key + ' 插入 [' + (j + 1) + ']，前 ' + (i + 1) + ' 个已有序';
        else if (i >= 0) note = '新的一轮：key = arr[' + i + ']=' + (i < n ? arr[i] : '') + '，向前找插入位置';
        prims.push(Lb('note', 46, 340, note, { color: p.text, size: 18, weight: 600, align: 'left' }));
        prims.push(Lb('hint1', 46, 366, '绿色 = 已有序　橙色 = 正在后移　青色 = 本轮 key 的原始位置', { color: p.muted, size: 13, align: 'left' }));
        prims.push(Lb('hint2', 46, 390, '像摸扑克牌：新牌与手里已排好的牌从右往左比较', { color: p.muted, size: 13, align: 'left' }));
        return prims;
      }
    },
    /* 归并排序：三行 */
    mergeViz: {
      stats(item, env) {
        const merged = (backLocals(env, 'merged') || {}).merged;
        return [
          { label: '比较', value: countLine(env, 'left[i] <= right[j]') },
          { label: 'merged 长度', value: merged ? merged.length : 0 },
          { label: '当前帧', value: env.idx + 1 }
        ];
      },
      scene(env) {
        const p = themeColors();
        const left = (backLocals(env, 'left') || {}).left || null;
        const right = (backLocals(env, 'right') || {}).right || null;
        const merged = (backLocals(env, 'merged') || {}).merged || null;
        const iLoc = backLocals(env, 'i');
        const jLoc = backLocals(env, 'j');
        const atCmp = atLine(env, 'left[i] <= right[j]');
        const atBase = atLine(env, 'if len(arr) <= 1');
        const ch = 50, gap = 8;
        const rowFit = (cells) => fitRow(cells.length, 160, gap, 56, 26);
        const prims = [];
        const rowLabel = (t, y) => prims.push(Lb('rl' + y, 46, y + ch / 2 + 4, t, { color: p.muted, size: 14, weight: 600, align: 'left' }));
        let note = '';
        if (!left && !right) {
          const arr = (nearestLocals(env, 'arr') || {}).arr || [];
          const midLoc = backLocals(env, 'mid');
          const rw = rowFit(arr).w;
          for (let k = 0; k < arr.length; k++) {
            prims.push(R('mc' + k, rowFit(arr).startX + k * (rw + gap), 200, rw, ch, 'rgba(35, 137, 195, .16)', { text: arr[k], idx: rw >= 44 ? k : undefined, idxColor: p.muted, font: cellFont(rw) }));
          }
          if (midLoc && 'mid' in midLoc && arr.length) {
            const dx = rowFit(arr).startX + midLoc.mid * (rw + gap) - gap / 2;
            prims.push(Ln('split', dx, 190, dx, 260, { color: p.accent2, width: 2.5, dashed: true }));
            prims.push(Lb('splitlab', dx, 278, 'mid=' + midLoc.mid + ' 拆分', { color: p.accent2, size: 13, weight: 600 }));
            note = '拆成两半：[' + arr.slice(0, midLoc.mid).join(', ') + '] 和 [' + arr.slice(midLoc.mid).join(', ') + ']';
          } else if (atBase) {
            note = '长度 ≤ 1 → 直接返回（递归出口）';
          } else {
            note = '递归拆分中…';
          }
        } else {
          const i = iLoc && 'i' in iLoc ? iLoc.i : -1;
          const j = jLoc && 'j' in jLoc ? jLoc.j : -1;
          rowLabel('left（已排好）', 120);
          for (let k = 0; k < left.length; k++) {
            const rf = rowFit(left);
            prims.push(R('ml' + k, rf.startX + k * (rf.w + gap), 120, rf.w, ch, atCmp && k === i ? p.warning : 'rgba(35, 137, 195, .16)', { text: left[k], light: atCmp && k === i, font: cellFont(rf.w) }));
          }
          rowLabel('right（已排好）', 195);
          for (let k = 0; k < right.length; k++) {
            const rf = rowFit(right);
            prims.push(R('mr' + k, rf.startX + k * (rf.w + gap), 195, rf.w, ch, atCmp && k === j ? p.warning : 'rgba(33, 182, 168, .16)', { text: right[k], light: atCmp && k === j, font: cellFont(rf.w) }));
          }
          rowLabel('merged（合并结果）', 290);
          for (let k = 0; k < (merged || []).length; k++) {
            const rf = rowFit(merged);
            prims.push(R('mm' + k, rf.startX + k * (rf.w + gap), 290, rf.w, ch, p.accent, { text: merged[k], light: true, font: cellFont(rf.w) }));
          }
          if (merged) {
            const rf = rowFit(merged);
            const nx = rf.startX + merged.length * (rf.w + gap) - gap / 2;
            prims.push(Ln('nextslot', nx, 280, nx, 348, { color: p.muted, width: 2, dashed: true }));
            prims.push(Lb('nextlab', nx, 366, '下一个', { color: p.muted, size: 12 }));
          }
          if (atCmp && i >= 0 && j >= 0) {
            const lv = i < left.length ? left[i] : null;
            const rv = j < right.length ? right[j] : null;
            note = lv !== null && rv !== null ? 'left[' + i + ']=' + lv + (lv <= rv ? ' ≤ ' : ' > ') + 'right[' + j + ']=' + rv + (lv <= rv ? ' → 取左' : ' → 取右') : '';
          } else if (merged && left && merged.length === left.length + right.length) {
            note = '两边都取完了 → 本层合并完成，返回给上一层';
          } else {
            note = '把两边较小的队首依次追加到 merged';
          }
        }
        prims.push(Lb('note', 46, 408, note, { color: p.text, size: 18, weight: 600, align: 'left' }));
        prims.push(Lb('hint', 46, 434, '橙色 = 正在比较的队首　青色 = right 行　蓝色 = 已合并进结果', { color: p.muted, size: 13, align: 'left' }));
        return prims;
      }
    },
    /* 快速排序：pivot + 左右桶 */
    quickViz: {
      stats(item, env) {
        const l = (backLocals(env, 'left') || {}).left;
        const r = (backLocals(env, 'right') || {}).right;
        return [
          { label: '比较', value: countLine(env, 'x < pivot') },
          { label: '左桶', value: l ? l.length : 0 },
          { label: '右桶', value: r ? r.length : 0 },
          { label: '当前帧', value: env.idx + 1 }
        ];
      },
      scene(env) {
        const p = themeColors();
        const pivotLoc = backLocals(env, 'pivot');
        const pivot = pivotLoc ? pivotLoc.pivot : null;
        const left = (backLocals(env, 'left') || {}).left || null;
        const right = (backLocals(env, 'right') || {}).right || null;
        const xLoc = backLocals(env, 'x');
        const atCmp = atLine(env, 'x < pivot');
        const atBase = atLine(env, 'if len(arr) <= 1');
        const ch = 50, gap = 8;
        const rowFit = (cells) => fitRow(cells.length, 160, gap, 56, 26);
        const prims = [];
        const rowLabel = (t, y) => prims.push(Lb('ql' + y, 46, y + ch / 2 + 4, t, { color: p.muted, size: 14, weight: 600, align: 'left' }));
        let note = '';
        if (pivot !== null && pivot !== undefined) {
          prims.push(R('pivotchip', 350, 78, 200, 46, p.danger, { r: 12, text: 'pivot = ' + pivot, font: '700 19px sans-serif', textY: 29 }));
        }
        if (pivot === null || pivot === undefined) {
          note = atBase ? '长度 ≤ 1 → 直接返回（递归出口）' : '递归处理中…';
        } else {
          const x = xLoc && 'x' in xLoc ? xLoc.x : null;
          rowLabel('left（比 pivot 小）', 160);
          for (let k = 0; k < (left || []).length; k++) {
            const rf = rowFit(left);
            prims.push(R('ql' + k, rf.startX + k * (rf.w + gap), 160, rf.w, ch, 'rgba(35, 137, 195, .16)', { text: left[k], font: cellFont(rf.w) }));
          }
          rowLabel('right（≥ pivot）', 245);
          for (let k = 0; k < (right || []).length; k++) {
            const rf = rowFit(right);
            prims.push(R('qr' + k, rf.startX + k * (rf.w + gap), 245, rf.w, ch, 'rgba(33, 182, 168, .16)', { text: right[k], font: cellFont(rf.w) }));
          }
          if (atCmp && x !== null && x !== undefined) note = x < pivot ? x + ' < pivot(' + pivot + ') → 进左桶' : x + ' ≥ pivot(' + pivot + ') → 进右桶';
          else if (left && right) {
            const arr = (nearestLocals(env, 'arr') || {}).arr || [];
            if (left.length + right.length === arr.length - 1) note = '分区完成 → demo(left) + [pivot] + demo(right) 分别递归';
            else note = '遍历 arr[:-1]，逐个与基准比较后进桶';
          }
        }
        prims.push(Lb('note', 46, 330, note, { color: p.text, size: 18, weight: 600, align: 'left' }));
        prims.push(Lb('hint1', 46, 356, '基准取当前数组最后一个元素；两个桶各自再递归同样流程', { color: p.muted, size: 13, align: 'left' }));
        prims.push(Lb('hint2', 46, 380, '每一层递归都把问题规模减小，直到长度 ≤ 1', { color: p.muted, size: 13, align: 'left' }));
        return prims;
      }
    }
  };

  /* ============ 选中知识点 & 运行 ============ */
  function selectItem(id) {
    let found = null;
    for (const cat of window.ALGO_CATEGORIES) {
      for (const it of cat.items || []) if (it.id === id) { found = { item: it, cat }; break; }
      if (found) break;
    }
    if (!found) return;
    stopPlay();
    currentItem = found.item;
    markActiveNav(id);
    $('itemTitle').textContent = found.item.name;
    $('itemCat').textContent = found.cat.name;
    $('itemDesc').textContent = found.item.desc || '';
    ensureEditor(found.item);
    buildInputs(found.item);
    frames = []; frameIdx = 0;
    updateStepBadge();
    $('statChips').innerHTML = '';
    $('errAlert').classList.add('hidden');
    $('console').textContent = '（运行中…）';
    scenePrev = []; sceneCur = [];
    drawPlaceholder('正在运行 Python…');
    renderVarPanel();
    runCurrent();
  }

  async function runCurrent() {
    if (!currentItem || !runtimeReady || running) return;
    running = true;
    stopPlay();
    let data;
    try {
      data = collectData(currentItem);
    } catch (e) {
      showAlert(String(e.message || e));
      running = false;
      return;
    }
    showAlert(null);
    const msg = await requestRun(currentItem.code, currentItem.entry, data);
    running = false;
    const con = $('console');
    if (msg.error) {
      showAlert(msg.error);
      con.innerHTML = '<span class="err">运行出错：' + escapeHtml(msg.error) + '</span>';
      frames = []; frameIdx = 0;
      updateStepBadge();
      drawPlaceholder('运行出错，请检查输入');
      return;
    }
    showAlert(null);
    frames = msg.frames || [];
    frameIdx = 0;
    resetZoom();
    con.textContent = '';
    (msg.prints || []).forEach((line) => { con.textContent += line + '\n'; });
    con.innerHTML += '<span class="ok">返回值：' + escapeHtml(JSON.stringify(msg.result)) + '</span>';
    con.innerHTML += '\n共 ' + frames.length + ' 帧（代码执行 ' + frames.length + ' 步）';
    updateStepBadge();
    renderFrame();
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }
  function showAlert(text) {
    const el = $('errAlert');
    if (!text) { el.classList.add('hidden'); el.textContent = ''; return; }
    el.textContent = '⚠ ' + text;
    el.classList.remove('hidden');
  }

  /* ============ 帧播放 ============ */
  function updateStepBadge() {
    $('stepBadge').textContent = '帧 ' + frameIdx + ' / ' + frames.length;
    $('prevBtn').disabled = frames.length === 0 || frameIdx <= 0;
    $('nextBtn').disabled = frames.length === 0 || frameIdx >= frames.length - 1;
    $('playBtn').disabled = frames.length === 0;
    $('resetBtn').disabled = frames.length === 0;
  }
  /* ============ 变量监控面板（纯前端渲染 frames[idx].locals） ============ */
  const varState = { expanded: {} };
  // 函数/模块对象不参与变量展示（worker 序列化形如 "<function demo.<.fib at 0x...>"）
  const varSkipVal = (v) => typeof v === 'string' && /^<(function|module|method|builtin|generator|bound)/.test(v);

  function varIsComplex(v) {
    return v !== null && typeof v === 'object' && ((Array.isArray(v) && v.length) || (!Array.isArray(v) && Object.keys(v).length));
  }
  function varSummarize(v, maxLen) {
    maxLen = maxLen || 110;
    if (v === null) return 'None';
    if (typeof v === 'boolean') return String(v);
    if (typeof v === 'number') return String(v);
    if (typeof v === 'string') return v.length > maxLen ? '"' + v.slice(0, maxLen) + '…"' : '"' + v + '"';
    if (Array.isArray(v)) {
      if (!v.length) return '[]';
      const head = v.slice(0, 4).map((x) => varSummarize(x, 24)).join(', ');
      return v.length > 4 ? '[' + head + ', …] (len ' + v.length + ')' : '[' + head + ']';
    }
    const keys = Object.keys(v);
    if (!keys.length) return '{}';
    const head = keys.slice(0, 3).map((k) => k + ': ' + varSummarize(v[k], 18)).join(', ');
    return keys.length > 3 ? '{' + head + ', …} (len ' + keys.length + ')' : '{' + head + '}';
  }
  function varDeepEq(a, b) {
    try { return JSON.stringify(a) === JSON.stringify(b); } catch (err) { return false; }
  }
  function varBuildRow(name, val, diffCls, path) {
    const wrap = document.createElement('div');
    const row = document.createElement('div');
    row.className = 'var-row' + (diffCls ? ' ' + diffCls : '');
    const complex = varIsComplex(val);
    const expanded = !!varState.expanded[path];
    const caret = document.createElement('span');
    caret.className = 'caret';
    caret.textContent = complex ? (expanded ? '▾' : '▸') : '';
    row.appendChild(caret);
    const nm = document.createElement('span');
    nm.className = 'vname';
    nm.textContent = name;
    row.appendChild(nm);
    const sep = document.createElement('span');
    sep.className = 'vsep';
    sep.textContent = '=';
    row.appendChild(sep);
    const vv = document.createElement('span');
    vv.className = 'vval ' + (complex ? 'vt-ref' : (typeof val === 'number' ? 'vt-num' : (typeof val === 'boolean' ? 'vt-kw' : (val === null ? 'vt-kw' : (typeof val === 'string' ? 'vt-str' : 'vt-ref')))));
    vv.textContent = complex && expanded ? JSON.stringify(val) : varSummarize(val);
    row.appendChild(vv);
    if (complex) {
      const toggle = () => { varState.expanded[path] = !expanded; renderVarPanel(); };
      caret.addEventListener('click', toggle);
      vv.style.cursor = 'pointer';
      vv.title = '点击展开 / 折叠';
      vv.addEventListener('click', toggle);
      const kidsWrap = document.createElement('div');
      kidsWrap.className = 'var-kids';
      kidsWrap.style.display = expanded ? 'block' : 'none';
      const entries = (Array.isArray(val) ? val.map((x, i) => [String(i), x]) : Object.entries(val))
        .filter(([k, v2]) => !varSkipVal(v2));
      entries.forEach(([k, v2]) => kidsWrap.appendChild(varBuildRow(k, v2, '', path + '/' + k)));
      wrap.appendChild(row);
      wrap.appendChild(kidsWrap);
    } else {
      wrap.appendChild(row);
    }
    return wrap;
  }
  function renderVarPanel() {
    const badge = $('varFrameBadge');
    const empty = $('varEmpty');
    const host = $('varTree');
    if (!badge || !host) return;
    const frame = frames[frameIdx] || null;
    if (!frame || !frame.locals) {
      badge.textContent = '帧 —';
      if (empty) empty.style.display = 'block';
      host.innerHTML = '';
      return;
    }
    badge.textContent = '帧 ' + (frameIdx + 1);
    if (empty) empty.style.display = 'none';
    const cur = frame.locals;
    const prevLoc = frameIdx > 0 && frames[frameIdx - 1] && frames[frameIdx - 1].locals ? frames[frameIdx - 1].locals : null;
    // 过滤 Pyodide 模块级噪音（__name__ / __builtins__ 等 dunder 键）
    const isDunder = (k) => /^__.*__$/.test(k);
    const added = new Set(), changed = new Set(), removedKeys = [];
    if (prevLoc) {
      for (const k of Object.keys(cur)) {
        if (isDunder(k)) continue;
        if (!(k in prevLoc)) added.add(k);
        else if (!varDeepEq(cur[k], prevLoc[k])) changed.add(k);
      }
      for (const k of Object.keys(prevLoc)) if (!(k in cur) && !isDunder(k)) removedKeys.push(k);
    } else {
      for (const k of Object.keys(cur)) if (!isDunder(k)) added.add(k);
    }
    host.innerHTML = '';
    for (const k of Object.keys(cur)) {
      if (isDunder(k) || varSkipVal(cur[k])) continue;
      host.appendChild(varBuildRow(k, cur[k], added.has(k) ? 'v-add' : (changed.has(k) ? 'v-mod' : ''), k));
    }
    for (const k of removedKeys) {
      if (prevLoc && k in prevLoc && !varSkipVal(prevLoc[k])) host.appendChild(varBuildRow(k, prevLoc[k], 'v-del', '__gone__' + k));
    }
  }
  $('varToggle').addEventListener('click', () => {
    const p = $('varPanel');
    p.classList.toggle('collapsed');
    $('varToggle').textContent = p.classList.contains('collapsed') ? '▸' : '▾';
  });

  function renderFrame() {
    if (!canvasCtx || !currentItem) return;
    const renderer = RENDERERS[currentItem.renderer];
    if (!renderer || !renderer.scene) return;
    const env = { frame: frames[frameIdx] || null, frames, idx: frameIdx };
    let sw = 900, sh = 460;
    if (renderer.surface) {
      try { const s = renderer.surface(env); if (s) { sw = Math.max(900, s.w || 900); sh = Math.max(460, s.h || 460); } } catch (err) {}
    }
    applySurface(sw, sh);
    scenePrev = sceneCur;
    let prims;
    try {
      prims = renderer.scene(env) || [];
    } catch (err) {
      prims = [Lb('err', 450, 230, '渲染出错：' + (err && err.message ? err.message : err), { color: '#df5d68', size: 15 })];
    }
    sceneCur = prims;
    // 统计
    let stats = [];
    try {
      stats = renderer.stats ? renderer.stats(currentItem, env) : [{ label: '当前帧', value: env.idx + 1 }];
    } catch (err) { stats = []; }
    const host = $('statChips');
    host.innerHTML = '';
    stats.forEach((s) => {
      const chip = document.createElement('span');
      chip.className = 'stat-chip';
      chip.innerHTML = s.label + ' <b>' + escapeHtml(String(s.value)) + '</b>';
      host.appendChild(chip);
    });
    highlightCodeLine(env.frame ? env.frame.line : null);
    updateStepBadge();
    renderVarPanel();
    startAnim();
    if (renderer.focus) {
      try { const pt = renderer.focus(env); if (pt) keepFocusVisible(pt.x, pt.y); } catch (err) {}
    }
  }
  function stepForward() {
    if (frameIdx >= frames.length - 1) { stopPlay(); return; }
    frameIdx++;
    renderFrame();
    if (frameIdx >= frames.length - 1) stopPlay();
  }
  function stepBack() {
    if (frameIdx <= 0) return;
    stopPlay();
    frameIdx--;
    renderFrame();
  }
  function startPlay() {
    if (frames.length === 0 || playing) return;
    if (frameIdx >= frames.length - 1) frameIdx = 0;
    playing = true;
    $('playBtn').textContent = '⏸ 暂停';
    playTimer = setInterval(stepForward, 640 / speed);
  }
  function stopPlay() {
    playing = false;
    if (playTimer) { clearInterval(playTimer); playTimer = null; }
    const pb = $('playBtn');
    if (pb) pb.textContent = '▶ 播放';
  }

  /* ============ 控制条事件 ============ */
  $('resetBtn').addEventListener('click', () => { stopPlay(); frameIdx = 0; renderFrame(); });
  $('prevBtn').addEventListener('click', stepBack);
  $('nextBtn').addEventListener('click', () => { stopPlay(); stepForward(); });
  $('playBtn').addEventListener('click', () => { playing ? stopPlay() : startPlay(); });
  $('runBtn').addEventListener('click', runCurrent);
  $('speedSeg').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-speed]');
    if (!btn) return;
    speed = Number(btn.dataset.speed) || 1;
    document.querySelectorAll('#speedSeg button').forEach((b) => b.classList.toggle('active', b === btn));
    if (playing) { stopPlay(); startPlay(); }
  });
  document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    if (e.key === 'ArrowLeft') stepBack();
    else if (e.key === 'ArrowRight') { stopPlay(); stepForward(); }
    else if (e.key === ' ') { e.preventDefault(); playing ? stopPlay() : startPlay(); }
  });

  /* ============ 例程输入 ============ */
  function parseField(field, raw) {
    if (field.type === 'number') {
      const n = Number(raw);
      if (!Number.isFinite(n)) throw new Error(field.label + ' 应为数字');
      return n;
    }
    if (field.type === 'numlist') {
      const parts = String(raw).split(/[,，\s]+/).filter(Boolean);
      const nums = parts.map((x) => Number(x));
      if (nums.some((x) => !Number.isFinite(x))) throw new Error(field.label + ' 请用逗号分隔数字');
      if (field.minLen && nums.length < field.minLen) throw new Error(field.label + ' 至少 ' + field.minLen + ' 个元素');
      if (field.maxLen && nums.length > field.maxLen) throw new Error(field.label + ' 至多 ' + field.maxLen + ' 元素');
      return nums;
    }
    if (field.type === 'oplist') {
      const parts = String(raw).split(/[,，;；\n]+/).map((s) => s.trim()).filter(Boolean);
      const ALIAS = { 头插: '头插', 头: '头插', 尾插: '尾插', 尾: '尾插', 查找: '查找', 查: '查找', 搜索: '查找', 删除: '删除', 删: '删除', 移除: '删除', 反遍: '反遍', 反: '反遍', 回走: '反遍', 写入: '写入', 写: '写入', 读取: '读取', 读: '读取', 取出: '读取' };
      const ops = parts.map((seg) => {
        const m = seg.match(/^([\u4e00-\u9fa5]+)(?:\s*[:：]?\s*(-?\d+))?$/);
        if (!m || !(m[1] in ALIAS)) throw new Error(field.label + ' 每项形如“头插 3 / 查找 7 / 读取”（带值或不带值）');
        return [ALIAS[m[1]], m[2] !== undefined ? Number(m[2]) : null];
      });
      if (field.minLen && ops.length < field.minLen) throw new Error(field.label + ' 至少 ' + field.minLen + ' 个操作');
      if (field.maxLen && ops.length > field.maxLen) throw new Error(field.label + ' 至多 ' + field.maxLen + ' 个操作');
      return ops;
    }
    if (field.type === 'grid') {
      const rows = String(raw).split(/[;；\n]+/).map((s) => s.trim()).filter(Boolean)
        .map((r) => r.split(/[\s,，]+/).filter(Boolean).map(Number));
      if (rows.length < 3 || rows.length > 8) throw new Error(field.label + ' 行数需在 3~8');
      const w = rows[0].length;
      if (rows.some((r) => r.length !== w)) throw new Error(field.label + ' 每行格数必须一致');
      if (rows.some((r) => r.some((x) => x !== 0 && x !== 1))) throw new Error(field.label + ' 只能填 0 或 1');
      return rows;
    }
    return String(raw);
  }
  function buildInputs(item) {
    const host = $('inputFields');
    host.innerHTML = '';
    (item.fields || []).forEach((f) => {
      const row = document.createElement('div');
      row.className = 'field-row';
      const label = document.createElement('label');
      label.textContent = f.label;
      const input = document.createElement('input');
      input.type = 'text';
      input.value = f.value;
      input.dataset.key = f.key;
      row.appendChild(label); row.appendChild(input);
      host.appendChild(row);
    });
  }
  function collectData(item) {
    const values = {};
    (item.fields || []).forEach((f) => {
      const input = document.querySelector('#inputFields input[data-key="' + f.key + '"]');
      values[f.key] = parseField(f, input ? input.value : f.value);
    });
    return item.makeData(values);
  }

  /* ============ 启动 ============ */
  applyTheme();
  fitCanvas();
  setupCanvasInteraction();
  window.addEventListener('resize', () => {
    fitCanvas();
    if (!userZoomed) { zoom = fitZoom(); applyZoomSize(); }
  });
  buildDrawer();
  selectItem('branch');
})();
