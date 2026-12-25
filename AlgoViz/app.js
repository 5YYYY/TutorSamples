/* AlgoViz 外壳：抽屉导航、Pyodide 加载遮罩、播放器（单步/播放/速度）、渲染器、例程输入 */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const VER = '20261225a';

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
        el.scrollIntoView({ block: 'nearest' });
      }
    } catch (e) { /* 行号越界等，忽略 */ }
  }

  /* ============ Canvas 高清适配 ============ */
  function fitCanvas() {
    const cv = $('vizCanvas');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    cv.width = 900 * dpr;
    cv.height = 460 * dpr;
    canvasCtx = cv.getContext('2d');
    canvasCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /* ============ 渲染器 ============ */
  // 取“≤ idx 的最近一个包含 key 的函数帧局部变量”；找不到时向后取首个含 key 的帧（展示初始数据）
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
    danger: '#df5d68', text: '#20263a', muted: '#737d93', line: '#d7dce8',
    soft: 'rgba(35, 137, 195, .12)'
  };
  function themeColors() {
    const dark = document.documentElement.dataset.theme === 'dark';
    return Object.assign({}, C, { text: dark ? '#edf1ff' : '#20263a', muted: dark ? '#a0acc4' : '#737d93', line: dark ? '#394660' : '#d7dce8' });
  }

  // 前一帧的局部变量（用于 diff 高亮）
  function prevLocals(env, key) {
    if (env.idx <= 0) return null;
    return nearestLocals({ frames: env.frames, idx: env.idx - 1 }, key);
  }
  // 仅向后查找（不提前泄露尚未执行到的变量值）
  function backLocals(env, key) {
    for (let i = env.idx; i >= 0; i--) {
      const loc = env.frames[i] && env.frames[i].locals;
      if (loc && key in loc) return loc;
    }
    return null;
  }
  // 元素气泡（集合/元组复用）
  function bubble(ctx, x, y, r, text, fill, textColor) {
    ctx.fillStyle = fill;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = textColor || '#fff';
    ctx.font = '700 18px Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(String(text), x, y + 6);
  }
  // 在 [x1,x2] 区间均匀摆放气泡
  function spread(ctx, elems, x1, x2, cy, fill) {
    const n = elems.length;
    for (let j = 0; j < n; j++) {
      const x = x1 + (j + 0.5) * ((x2 - x1) / Math.max(n, 1));
      const y = cy + (n > 2 ? (j % 2 ? 36 : -36) : 0);
      bubble(ctx, x, y, 26, elems[j], fill);
    }
  }
  // 通用行格：画一排值格子，colorFn(k) 返回 {fill, light}
  function rowCells(ctx, cells, y, startX, cw, ch, gap, colorFn, showIdx, muted, text) {
    ctx.textAlign = 'center';
    for (let k = 0; k < cells.length; k++) {
      const x = startX + k * (cw + gap);
      const c = colorFn(k) || {};
      ctx.fillStyle = c.fill || 'rgba(35, 137, 195, .16)';
      roundRect(ctx, x, y, cw, ch, 10);
      ctx.fill();
      ctx.fillStyle = c.light ? '#fff' : text;
      ctx.font = '700 22px Consolas, monospace';
      ctx.fillText(String(cells[k]), x + cw / 2, y + ch / 2 + 8);
      if (showIdx) {
        ctx.fillStyle = muted;
        ctx.font = '12px sans-serif';
        ctx.fillText('[' + k + ']', x + cw / 2, y + ch + 16);
      }
    }
  }

  const RENDERERS = {
    /* 冒泡排序等：柱状图（高亮比较对、已排序区） */
    bars: {
      stats(item, env) {
        const ifLine = window.ALGO_LINE_OF(item.code, 'if arr[j]');
        const swapLine = window.ALGO_LINE_OF(item.code, 'arr[j], arr[j + 1] =');
        let compares = 0, swaps = 0;
        for (let i = 0; i <= env.idx; i++) {
          const line = env.frames[i] && env.frames[i].line;
          if (line === ifLine) compares++;
          if (line === swapLine) swaps++;
        }
        return [{ label: '比较', value: compares }, { label: '交换', value: swaps }, { label: '当前帧', value: env.idx + 1 }];
      },
      draw(ctx, env) {
        const p = themeColors();
        const loc = nearestLocals(env, 'arr') || {};
        const arr = loc.arr || [];
        const n = arr.length;
        const iLoc = nearestLocals(env, 'i');
        const i = iLoc ? (typeof iLoc.i === 'number' ? iLoc.i : -1) : -1;
        const jLoc = nearestLocals(env, 'j');
        const j = jLoc ? jLoc.j : -1;
        const W = 900, H = 460, padX = 60, baseY = H - 70, topPad = 90;
        const maxV = Math.max(1, ...arr, 1);
        const bw = n ? Math.min(90, (W - padX * 2) / n - 10) : 0;
        const gap = n ? (W - padX * 2 - bw * n) / Math.max(1, n - 1) : 0;
        const startX = n ? (W - (bw * n + gap * (n - 1))) / 2 : W / 2;
        ctx.clearRect(0, 0, W, H);
        ctx.textAlign = 'center';
        for (let k = 0; k < n; k++) {
          const h = Math.max(8, (arr[k] / maxV) * (baseY - topPad));
          const x = startX + k * (bw + gap);
          const isSorted = i >= 0 && k >= n - 1 - i;
          const isPair = (k === j || k === j + 1);
          let fill = p.accent;
          if (isSorted) fill = p.success;
          if (isPair) fill = p.warning;
          ctx.fillStyle = fill;
          roundRect(ctx, x, baseY - h, bw, h, 6);
          ctx.fill();
          ctx.fillStyle = p.text;
          ctx.font = '600 16px Consolas, monospace';
          ctx.fillText(String(arr[k]), x + bw / 2, baseY - h - 8);
          ctx.fillStyle = p.muted;
          ctx.font = '12px sans-serif';
          ctx.fillText(String(k), x + bw / 2, baseY + 20);
        }
        // 底部说明
        ctx.fillStyle = p.muted;
        ctx.font = '13px sans-serif';
        ctx.textAlign = 'left';
        const msg = j >= 0
          ? '正在比较 ' + (jLoc && 'arr[' + j + '] 与 arr[' + (j + 1) + ']')
          : '运行中…';
        ctx.fillText(msg, padX, H - 24);
        // 图例
        const legend = [['#2389c3', '未排序'], ['#d58b25', '比较中'], ['#1d9b73', '已就位']];
        let lx = W - padX - 220;
        legend.forEach(([c, t]) => {
          ctx.fillStyle = c;
          roundRect(ctx, lx, H - 34, 14, 14, 4); ctx.fill();
          ctx.fillStyle = p.muted; ctx.font = '12px sans-serif';
          ctx.fillText(t, lx + 20, H - 22);
          lx += 78;
        });
        ctx.textAlign = 'center';
      }
    },
    /* 分支选择：条件梯 + 走过的路 */
    branch: {
      stats(item, env) {
        const loc = nearestLocals(env, 'grade');
        return [{ label: '结果', value: loc && loc.grade !== undefined ? loc.grade : '—' }, { label: '当前帧', value: env.idx + 1 }];
      },
      draw(ctx, env) {
        const p = themeColors();
        const W = 900, H = 460;
        ctx.clearRect(0, 0, W, H);
        ctx.textAlign = 'center';
        const loc = nearestLocals(env, 'grade');
        const scoreLoc = nearestLocals(env, 'score');
        const score = scoreLoc ? scoreLoc.score : null;
        const grade = loc ? loc.grade : null;
        const conds = ['score >= 90', 'score >= 80', 'score >= 60', 'else'];
        const grades = ['优秀', '良好', '及格', '不及格'];
        const boxW = 300, boxH = 52, startX = (W - boxW) / 2, startY = 120, gapY = 72;
        // 分数输入节点
        ctx.fillStyle = p.accent;
        roundRect(ctx, (W - 220) / 2, 36, 220, 50, 12); ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.font = '700 20px sans-serif';
        ctx.fillText('score = ' + (score === null ? '…' : score), W / 2, 68);
        // 条件梯
        let activeIdx = grade === null ? -1 : grades.indexOf(grade);
        for (let k = 0; k < conds.length; k++) {
          const y = startY + k * gapY;
          const active = k === activeIdx;
          const passed = activeIdx >= 0 && k < activeIdx;
          ctx.fillStyle = active ? p.success : (passed ? 'rgba(115, 138, 165, .18)' : 'rgba(35, 137, 195, .10)');
          roundRect(ctx, startX, y, boxW, boxH, 12); ctx.fill();
          if (active) { ctx.strokeStyle = p.success; ctx.lineWidth = 2.5; ctx.stroke(); }
          ctx.fillStyle = active ? '#fff' : (passed ? p.muted : p.text);
          ctx.font = (active ? '700 ' : '600 ') + '17px sans-serif';
          ctx.fillText(conds[k] + ' → ' + grades[k], W / 2, y + 32);
          if (k < conds.length - 1) {
            ctx.strokeStyle = activeIdx >= 0 && k < activeIdx ? p.success : p.line;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(W / 2, y + boxH);
            ctx.lineTo(W / 2, y + gapY);
            ctx.stroke();
          }
        }
        // 结果徽章
        if (grade) {
          ctx.fillStyle = p.success;
          roundRect(ctx, (W - 200) / 2, startY + 4 * gapY - 6, 200, 46, 23); ctx.fill();
          ctx.fillStyle = '#fff';
          ctx.font = '700 18px sans-serif';
          ctx.fillText('评定结果：' + grade, W / 2, startY + 4 * gapY + 24);
        }
        ctx.textAlign = 'left';
        ctx.fillStyle = p.muted;
        ctx.font = '13px sans-serif';
        ctx.fillText('条件自上而下依次判断，命中即走，其余分支跳过', 40, H - 24);
        ctx.textAlign = 'center';
      }
    },
    /* 循环累加：1..n 方块逐个点亮，total 同步增长 */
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
      draw(ctx, env) {
        const p = themeColors();
        const W = 900, H = 460;
        ctx.clearRect(0, 0, W, H);
        ctx.textAlign = 'center';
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
        const size = Math.min(64, (W - 160) / n - 10);
        const startX = (W - (size * n + 10 * (n - 1))) / 2;
        const y = 210;
        for (let k = 1; k <= n; k++) {
          const x = startX + (k - 1) * (size + 10);
          ctx.fillStyle = k < i ? p.accent : (k === i ? p.warning : 'rgba(35, 137, 195, .14)');
          roundRect(ctx, x, y, size, size, 8);
          ctx.fill();
          ctx.fillStyle = k === i ? '#fff' : p.muted;
          ctx.font = '600 15px sans-serif';
          ctx.fillText(String(k), x + size / 2, y + size / 2 + 5);
        }
        ctx.fillStyle = p.text;
        ctx.font = '700 44px Consolas, monospace';
        ctx.fillText('total = ' + total, W / 2, 120);
        ctx.fillStyle = p.muted;
        ctx.font = '14px sans-serif';
        ctx.fillText(i > 0 ? '第 ' + i + ' 步：total = total + ' + i : '等待循环开始…', W / 2, H - 40);
      }
    },
    /* 列表操作：格子视图，append/pop/insert 通过前后帧 diff 高亮 */
    listCells: {
      stats(item, env) {
        const cur = (nearestLocals(env, 'box') || {}).box || [];
        return [{ label: '长度', value: cur.length }, { label: '当前帧', value: env.idx + 1 }];
      },
      draw(ctx, env) {
        const p = themeColors();
        const W = 900, H = 460;
        ctx.clearRect(0, 0, W, H);
        ctx.textAlign = 'center';
        const cur = (nearestLocals(env, 'box') || {}).box || null;
        const prev = (prevLocals(env, 'box') || {}).box || null;
        if (!cur) {
          ctx.fillStyle = p.muted; ctx.font = '15px sans-serif';
          ctx.fillText('等待创建列表…', W / 2, 230);
          return;
        }
        const n = cur.length;
        const cw = 90, ch = 64, gap = 12;
        const totalW = Math.max(n, 1) * (cw + gap) - gap;
        const startX = Math.max(60, (W - totalW) / 2);
        const y = 210;
        let note = 'box = [' + cur.join(', ') + ']';
        if (prev && cur.length > prev.length) note = 'append 追加 → 新元素进入末尾';
        else if (prev && cur.length < prev.length) note = 'pop 弹出 → 末尾元素 ' + prev[prev.length - 1] + ' 被取出';
        else if (prev && prev.length === cur.length) {
          if (cur.some((v, k) => v !== prev[k])) note = '元素发生了移动或修改';
        } else if (!prev && n > 0) note = '初始列表：box = [' + cur.join(', ') + ']';
        ctx.fillStyle = p.text;
        ctx.font = '600 19px sans-serif';
        ctx.fillText(note, W / 2, 120);
        for (let k = 0; k < n; k++) {
          const x = startX + k * (cw + gap);
          const isNew = prev && cur.length > prev.length && k >= prev.length;
          const changed = prev && prev.length === cur.length && cur[k] !== prev[k];
          ctx.fillStyle = isNew ? p.success : (changed ? p.warning : 'rgba(35, 137, 195, .16)');
          roundRect(ctx, x, y, cw, ch, 10);
          ctx.fill();
          ctx.fillStyle = (isNew || changed) ? '#fff' : p.text;
          ctx.font = '700 22px Consolas, monospace';
          ctx.fillText(String(cur[k]), x + cw / 2, y + ch / 2 + 8);
          ctx.fillStyle = p.muted;
          ctx.font = '12px sans-serif';
          ctx.fillText('[' + k + ']', x + cw / 2, y + ch + 18);
        }
        if (prev && cur.length < prev.length) {
          const gx = startX + n * (cw + gap);
          ctx.setLineDash([6, 5]);
          ctx.strokeStyle = p.danger;
          ctx.lineWidth = 2;
          roundRect(ctx, gx, y, cw, ch, 10);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = p.danger;
          ctx.font = '700 22px Consolas, monospace';
          ctx.fillText(String(prev[prev.length - 1]), gx + cw / 2, y + ch / 2 + 8);
        }
        if (n === 0) {
          ctx.fillStyle = p.muted;
          ctx.font = '15px sans-serif';
          ctx.fillText('空列表 []', W / 2, y + ch / 2);
        }
      }
    },
    /* 元组解包：打包成对格子，再拆给 x / y */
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
      draw(ctx, env) {
        const p = themeColors();
        const W = 900, H = 460;
        ctx.clearRect(0, 0, W, H);
        ctx.textAlign = 'center';
        const t = (nearestLocals(env, 't') || {}).t || null;
        const xLoc = backLocals(env, 'x');
        const yLoc = backLocals(env, 'y');
        const cw = 92, ch = 64, gap = 14;
        const cx = W / 2, ty = 150;
        ctx.fillStyle = p.muted;
        ctx.font = '700 19px sans-serif';
        ctx.fillText('元组 t（打包 · 不可修改）', cx, ty - 42);
        const startX = cx - cw - gap / 2;
        if (t) {
          ctx.fillStyle = p.muted;
          ctx.font = '700 34px Consolas, monospace';
          ctx.fillText('(', startX - 26, ty + ch / 2 + 12);
          ctx.fillText(')', startX + cw * 2 + gap + 10, ty + ch / 2 + 12);
          t.forEach((v, k) => {
            const x = startX + k * (cw + gap);
            ctx.fillStyle = 'rgba(33, 182, 168, .18)';
            roundRect(ctx, x, ty, cw, ch, 10);
            ctx.fill();
            ctx.strokeStyle = p.accent2;
            ctx.lineWidth = 1.5;
            ctx.stroke();
            ctx.fillStyle = p.text;
            ctx.font = '700 22px Consolas, monospace';
            ctx.fillText(String(v), x + cw / 2, ty + ch / 2 + 8);
          });
        } else {
          ctx.fillStyle = p.muted;
          ctx.font = '15px sans-serif';
          ctx.fillText('等待打包…', cx, ty + ch / 2);
        }
        // 解包箭头
        const by = 320;
        if (t && (xLoc || yLoc)) {
          ctx.strokeStyle = p.accent2;
          ctx.lineWidth = 2;
          ctx.setLineDash([7, 5]);
          ctx.beginPath();
          ctx.moveTo(startX + cw / 2, ty + ch + 8);
          ctx.lineTo(cx - 110, by - 16);
          ctx.moveTo(startX + cw * 1.5 + gap, ty + ch + 8);
          ctx.lineTo(cx + 110, by - 16);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        // x / y 变量框
        [['x', xLoc, cx - 190], ['y', yLoc, cx + 60]].forEach(([nm, loc, bx]) => {
          const has = loc && nm in loc;
          ctx.fillStyle = has ? p.accent : 'rgba(35, 137, 195, .12)';
          roundRect(ctx, bx, by, 130, 62, 12);
          ctx.fill();
          ctx.fillStyle = has ? '#fff' : p.muted;
          ctx.font = '700 16px sans-serif';
          ctx.fillText(nm + ' =', bx + 24, by + 24);
          ctx.font = '700 24px Consolas, monospace';
          ctx.fillText(has ? String(loc[nm]) : '…', bx + 88, by + 42);
        });
        ctx.fillStyle = p.muted;
        ctx.font = '14px sans-serif';
        ctx.fillText('解包：x, y = t —— 一次性把元组里的值交给多个变量', cx, H - 36);
      }
    },
    /* 字典键值：卡片网格，新增绿 / 修改橙 */
    dictKv: {
      stats(item, env) {
        const cur = (nearestLocals(env, 'scores') || {}).scores || {};
        return [{ label: '键值对数', value: Object.keys(cur).length }, { label: '当前帧', value: env.idx + 1 }];
      },
      draw(ctx, env) {
        const p = themeColors();
        const W = 900, H = 460;
        ctx.clearRect(0, 0, W, H);
        ctx.textAlign = 'center';
        const cur = (nearestLocals(env, 'scores') || {}).scores || null;
        const prev = (prevLocals(env, 'scores') || {}).scores || null;
        const foundLoc = backLocals(env, 'found');
        const cx = W / 2;
        if (!cur) {
          ctx.fillStyle = p.muted;
          ctx.font = '15px sans-serif';
          ctx.fillText('等待创建字典…', W / 2, 220);
          return;
        }
        const keys = Object.keys(cur);
        const colW = 250, cardH = 78, gapX = 18, gapY = 18;
        const cols = Math.min(3, Math.max(1, keys.length));
        const rows = Math.ceil(keys.length / cols);
        const startX = (W - (cols * colW + (cols - 1) * gapX)) / 2;
        keys.forEach((k, idx) => {
          const r = Math.floor(idx / cols), c = idx % cols;
          const x = startX + c * (colW + gapX);
          const y = 140 + r * (cardH + gapY);
          const isNew = prev && !(k in prev);
          const isMod = prev && k in prev && prev[k] !== cur[k];
          ctx.fillStyle = isNew ? p.success : (isMod ? p.warning : 'rgba(35, 137, 195, .14)');
          roundRect(ctx, x, y, colW, cardH, 12);
          ctx.fill();
          ctx.fillStyle = (isNew || isMod) ? 'rgba(255, 255, 255, .85)' : p.muted;
          ctx.font = '600 14px sans-serif';
          ctx.fillText(String(k) + (isNew ? ' · 新增' : (isMod ? ' · 修改' : '')), x + colW / 2, y + 26);
          ctx.fillStyle = (isNew || isMod) ? '#fff' : p.text;
          ctx.font = '700 24px Consolas, monospace';
          ctx.fillText(String(cur[k]), x + colW / 2, y + 56);
        });
        if (foundLoc && 'found' in foundLoc) {
          ctx.fillStyle = p.accent;
          roundRect(ctx, cx - 190, H - 76, 380, 44, 22);
          ctx.fill();
          ctx.fillStyle = '#fff';
          ctx.font = '700 16px sans-serif';
          ctx.fillText('scores.get(name, 0) → ' + foundLoc.found, cx, H - 47);
        }
        ctx.textAlign = 'left';
        ctx.fillStyle = p.muted;
        ctx.font = '13px sans-serif';
        ctx.fillText('键必须唯一：对已有的键赋值就是修改，不是新增', 40, H - 14);
        ctx.textAlign = 'center';
      }
    },
    /* 集合运算：去重气泡 + Venn 交集 */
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
      draw(ctx, env) {
        const p = themeColors();
        const W = 900, H = 460;
        ctx.clearRect(0, 0, W, H);
        ctx.textAlign = 'center';
        const s = (nearestLocals(env, 's') || {}).s || null;
        if (!s) {
          ctx.fillStyle = p.muted;
          ctx.font = '15px sans-serif';
          ctx.fillText('等待创建集合…', W / 2, 220);
          return;
        }
        const otherL = nearestLocals(env, 'other');
        const common = (backLocals(env, 'common') || {}).common || null;
        if (!otherL) {
          const prev = (prevLocals(env, 's') || {}).s || null;
          ctx.fillStyle = p.text;
          ctx.font = '600 19px sans-serif';
          ctx.fillText('集合 s（自动去重 · 无序）', W / 2, 110);
          const added = prev && s.length > prev.length ? s.filter((v) => !prev.includes(v)) : [];
          const removed = prev && s.length < prev.length ? prev.filter((v) => !s.includes(v)) : [];
          const startX = Math.max(80, W / 2 - (s.length * 62) / 2);
          s.forEach((v, k) => {
            const isAdd = added.includes(v);
            bubble(ctx, startX + k * 62 + 26, 230, 27, v, isAdd ? p.success : p.accent);
          });
          removed.forEach((v, k) => {
            const gx = startX + (s.length + k) * 62 + 26;
            ctx.setLineDash([6, 5]);
            ctx.strokeStyle = p.danger;
            ctx.lineWidth = 2;
            ctx.beginPath(); ctx.arc(gx, 230, 27, 0, Math.PI * 2); ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = p.danger;
            ctx.font = '700 18px Consolas, monospace';
            ctx.fillText(String(v), gx, 236);
          });
          if (added.length) {
            ctx.fillStyle = p.success;
            ctx.font = '600 15px sans-serif';
            ctx.fillText('add 添加：' + added.join(', '), W / 2, 300);
          }
          if (removed.length) {
            ctx.fillStyle = p.danger;
            ctx.font = '600 15px sans-serif';
            ctx.fillText('discard 移除：' + removed.join(', '), W / 2, 330);
          }
        } else {
          const other = otherL.other;
          const sOnly = s.filter((v) => !other.includes(v));
          const oOnly = other.filter((v) => !s.includes(v));
          const both = (common || s.filter((v) => other.includes(v)));
          ctx.strokeStyle = p.accent;
          ctx.lineWidth = 2.5;
          ctx.beginPath(); ctx.arc(340, 240, 165, 0, Math.PI * 2); ctx.stroke();
          ctx.beginPath(); ctx.arc(560, 240, 165, 0, Math.PI * 2); ctx.stroke();
          ctx.fillStyle = 'rgba(35, 137, 195, .08)';
          ctx.beginPath(); ctx.arc(340, 240, 165, 0, Math.PI * 2); ctx.fill();
          ctx.beginPath(); ctx.arc(560, 240, 165, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = p.muted;
          ctx.font = '600 16px sans-serif';
          ctx.fillText('s（去重后）', 240, 70);
          ctx.fillText('other', 660, 70);
          spread(ctx, sOnly, 220, 360, 240, p.accent);
          spread(ctx, oOnly, 540, 680, 240, p.accent2);
          spread(ctx, both, 415, 485, 240, p.success);
          ctx.fillStyle = p.text;
          ctx.font = '600 17px sans-serif';
          ctx.fillText('common = s & other → {' + both.join(', ') + '}', W / 2, 430);
          if (both.length) {
            ctx.fillStyle = p.success;
            ctx.font = '13px sans-serif';
            ctx.fillText('中间绿色 = 两个集合共有的元素（交集）', 450, 455);
          }
        }
      }
    },
    /* 栈：竖直柱，栈顶在上方 */
    stackViz: {
      stats(item, env) {
        const cur = (nearestLocals(env, 'stack') || {}).stack || [];
        return [
          { label: '栈顶', value: cur.length ? String(cur[cur.length - 1]) : '—' },
          { label: '深度', value: cur.length },
          { label: '当前帧', value: env.idx + 1 }
        ];
      },
      draw(ctx, env) {
        const p = themeColors();
        const W = 900, H = 460;
        ctx.clearRect(0, 0, W, H);
        ctx.textAlign = 'center';
        const cur = (nearestLocals(env, 'stack') || {}).stack || null;
        const prev = (prevLocals(env, 'stack') || {}).stack || null;
        if (!cur) {
          ctx.fillStyle = p.muted; ctx.font = '15px sans-serif';
          ctx.fillText('等待创建栈…', W / 2, 230);
          return;
        }
        const atPush = env.frame && env.frame.line === window.ALGO_LINE_OF(currentItem.code, 'stack.append(op)');
        const atPop = env.frame && env.frame.line === window.ALGO_LINE_OF(currentItem.code, 'stack.pop()');
        const op = env.frame && env.frame.locals && 'op' in env.frame.locals ? env.frame.locals.op : null;
        const cw = 140, chh = 52, cx = 480, baseY = 408;
        const n = cur.length;
        // 开口容器（左、右、底三边）
        ctx.strokeStyle = p.line;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(cx - cw / 2 - 14, baseY - Math.min(n, 7) * chh - 16);
        ctx.lineTo(cx - cw / 2 - 14, baseY + 6);
        ctx.lineTo(cx + cw / 2 + 14, baseY + 6);
        ctx.lineTo(cx + cw / 2 + 14, baseY - Math.min(n, 7) * chh - 16);
        ctx.stroke();
        const from = Math.max(0, n - 7);
        for (let k = from; k < n; k++) {
          const y = baseY - (k - from + 1) * chh;
          const isTop = k === n - 1;
          let fill = 'rgba(35, 137, 195, .16)';
          if (prev && cur.length > prev.length && isTop) fill = p.success;
          else if (atPop && isTop) fill = p.danger;
          else if (atPush && isTop) fill = p.warning;
          ctx.fillStyle = fill;
          roundRect(ctx, cx - cw / 2, y, cw, chh - 4, 8);
          ctx.fill();
          ctx.fillStyle = (isTop && (fill !== 'rgba(35, 137, 195, .16)')) ? '#fff' : p.text;
          ctx.font = '700 20px Consolas, monospace';
          ctx.fillText(String(cur[k]), cx, y + chh / 2 - 4);
          if (n > 7 && k === from) {
            ctx.fillStyle = p.muted;
            ctx.font = '600 12px sans-serif';
            ctx.fillText('…', cx - cw / 2 - 10, y + chh / 2);
          }
        }
        if (n) {
          const topY = baseY - Math.min(n, 7) * chh;
          ctx.fillStyle = p.muted;
          ctx.font = '600 14px sans-serif';
          ctx.fillText('栈顶 →', cx + cw / 2 + 60, topY + chh / 2 - 8);
        }
        if (atPush && op !== null) {
          const gy = baseY - Math.min(n, 7) * chh - 8;
          ctx.setLineDash([6, 5]);
          ctx.strokeStyle = p.warning;
          ctx.lineWidth = 2;
          roundRect(ctx, cx - cw / 2, gy - chh + 4, cw, chh - 4, 8);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = p.warning;
          ctx.font = '700 20px Consolas, monospace';
          ctx.fillText(String(op), cx, gy - chh / 2 + 2);
        }
        ctx.textAlign = 'left';
        ctx.fillStyle = p.text;
        ctx.font = '600 18px sans-serif';
        const note = atPush && op !== null ? 'append(' + op + ') → 即将入栈（放到栈顶）'
          : (atPop ? 'pop() → 即将从栈顶弹出 ' + (n ? cur[n - 1] : '')
          : (n ? 'stack = [' + cur.join(', ') + ']，栈顶 = ' + cur[n - 1] : '空栈，等待操作'));
        ctx.fillText(note, 46, 110);
        ctx.fillStyle = p.muted;
        ctx.font = '13px sans-serif';
        ctx.fillText('后进先出：最后放入的元素最先被取出', 46, 136);
        ctx.fillText('绿色 = 新入栈　橙色 = 即将入栈　红色 = 即将出栈', 46, 158);
        ctx.textAlign = 'center';
      }
    },
    /* 队列：水平格子，队首在左 */
    queueViz: {
      stats(item, env) {
        const cur = (nearestLocals(env, 'queue') || {}).queue || [];
        return [
          { label: '队首', value: cur.length ? String(cur[0]) : '—' },
          { label: '长度', value: cur.length },
          { label: '当前帧', value: env.idx + 1 }
        ];
      },
      draw(ctx, env) {
        const p = themeColors();
        const W = 900, H = 460;
        ctx.clearRect(0, 0, W, H);
        ctx.textAlign = 'center';
        const cur = (nearestLocals(env, 'queue') || {}).queue || null;
        const prev = (prevLocals(env, 'queue') || {}).queue || null;
        if (!cur) {
          ctx.fillStyle = p.muted; ctx.font = '15px sans-serif';
          ctx.fillText('等待创建队列…', W / 2, 230);
          return;
        }
        const atEnq = env.frame && env.frame.line === window.ALGO_LINE_OF(currentItem.code, 'queue.append(op)');
        const atDeq = env.frame && env.frame.line === window.ALGO_LINE_OF(currentItem.code, 'queue.pop(0)');
        const op = env.frame && env.frame.locals && 'op' in env.frame.locals ? env.frame.locals.op : null;
        const cw = 88, chh = 64, gap = 12;
        const n = cur.length;
        const totalW = Math.max(n + (atEnq ? 1 : 0), 1) * (cw + gap) - gap;
        const startX = Math.max(70, (W - totalW) / 2 + (atDeq ? cw / 2 : 0));
        const y = 210;
        // 队首 / 队尾标注
        ctx.fillStyle = p.muted;
        ctx.font = '600 14px sans-serif';
        ctx.fillText('队首（出队 ←）', startX, y - 26);
        if (n) ctx.fillText('← 队尾（入队）', startX + n * (cw + gap) - gap, y - 26);
        for (let k = 0; k < n; k++) {
          const x = startX + k * (cw + gap);
          let fill = 'rgba(35, 137, 195, .16)';
          if (prev && cur.length > prev.length && k === n - 1) fill = p.success;
          else if (prev && prev.length === cur.length && cur[k] !== prev[k]) fill = p.warning;
          else if (atDeq && k === 0) fill = p.danger;
          ctx.fillStyle = fill;
          roundRect(ctx, x, y, cw, chh, 10);
          ctx.fill();
          ctx.fillStyle = fill === 'rgba(35, 137, 195, .16)' ? p.text : '#fff';
          ctx.font = '700 22px Consolas, monospace';
          ctx.fillText(String(cur[k]), x + cw / 2, y + chh / 2 + 8);
        }
        // 出队幽灵格
        if ((atDeq || (prev && cur.length < prev.length)) && (atDeq ? n : prev.length)) {
          const gx = startX - cw - gap;
          ctx.setLineDash([6, 5]);
          ctx.strokeStyle = p.danger;
          ctx.lineWidth = 2;
          roundRect(ctx, gx, y, cw, chh, 10);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = p.danger;
          ctx.font = '700 22px Consolas, monospace';
          ctx.fillText(String(atDeq ? cur[0] : prev[0]), gx + cw / 2, y + chh / 2 + 8);
        }
        // 入队预览格
        if (atEnq && op !== null) {
          const gx = startX + n * (cw + gap);
          ctx.setLineDash([6, 5]);
          ctx.strokeStyle = p.warning;
          ctx.lineWidth = 2;
          roundRect(ctx, gx, y, cw, chh, 10);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = p.warning;
          ctx.font = '700 22px Consolas, monospace';
          ctx.fillText(String(op), gx + cw / 2, y + chh / 2 + 8);
        }
        if (!n) {
          ctx.fillStyle = p.muted;
          ctx.font = '15px sans-serif';
          ctx.fillText('空队列 []', startX, y + chh / 2);
        }
        ctx.textAlign = 'left';
        ctx.fillStyle = p.text;
        ctx.font = '600 18px sans-serif';
        const note = atEnq && op !== null ? 'append(' + op + ') → 即将从队尾入队'
          : (atDeq ? 'pop(0) → 即将从队首出队 ' + (n ? cur[0] : '')
          : (n ? 'queue = [' + cur.join(', ') + ']，队首 = ' + cur[0] : '空队列，等待操作'));
        ctx.fillText(note, 46, 110);
        ctx.fillStyle = p.muted;
        ctx.font = '13px sans-serif';
        ctx.fillText('先进先出：最先进队的元素最先出队', 46, 136);
        ctx.fillText('绿色 = 新入队　橙色 = 元素左移　红色 = 即将出队', 46, 158);
        ctx.textAlign = 'center';
      }
    },
    /* 链表：节点盒子 + next 箭头 */
    linkViz: {
      stats(item, env) {
        const head = (nearestLocals(env, 'head') || {}).head || null;
        let cnt = 0, cur = head;
        while (cur && typeof cur === 'object' && 'val' in cur && cnt < 8) { cnt++; cur = cur.next; }
        return [{ label: '节点数', value: cnt }, { label: '当前帧', value: env.idx + 1 }];
      },
      draw(ctx, env) {
        const p = themeColors();
        const W = 900, H = 460;
        ctx.clearRect(0, 0, W, H);
        ctx.textAlign = 'center';
        const head = (nearestLocals(env, 'head') || {}).head || null;
        const prevHead = (prevLocals(env, 'head') || {}).head || null;
        const atIns = env.frame && env.frame.line === window.ALGO_LINE_OF(currentItem.code, 'head = {"val"');
        const v = env.frame && env.frame.locals && 'v' in env.frame.locals ? env.frame.locals.v : null;
        const vals = [];
        let node = head, guard = 0;
        while (node && typeof node === 'object' && 'val' in node && guard < 8) { vals.push(node.val); node = node.next; guard++; }
        const prevVals = [];
        node = prevHead; guard = 0;
        while (node && typeof node === 'object' && 'val' in node && guard < 8) { prevVals.push(node.val); node = node.next; guard++; }
        ctx.fillStyle = p.muted;
        ctx.font = '600 14px sans-serif';
        ctx.fillText('head', 70, 178);
        if (!vals.length) {
          ctx.fillStyle = p.muted;
          ctx.font = '15px sans-serif';
          ctx.fillText('head = None（空链表）', 500, 240);
        }
        const nodeW = 106, nodeH = 54, gap = 46, startX = 100, y = 210;
        for (let k = 0; k < vals.length; k++) {
          const x = startX + k * (nodeW + gap);
          const isNew = !prevVals.length || (vals.length > prevVals.length && k === 0);
          ctx.strokeStyle = isNew ? p.success : p.accent;
          ctx.lineWidth = 2;
          ctx.fillStyle = isNew ? 'rgba(29, 155, 115, .18)' : 'rgba(35, 137, 195, .10)';
          roundRect(ctx, x, y, nodeW, nodeH, 8);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = p.text;
          ctx.font = '700 22px Consolas, monospace';
          ctx.fillText(String(vals[k]), x + 36, y + nodeH / 2 + 8);
          // 指针格
          ctx.strokeStyle = p.line;
          ctx.strokeRect(x + 70, y + 8, nodeW - 78, nodeH - 16);
          ctx.fillStyle = p.accent2;
          ctx.beginPath();
          ctx.arc(x + 70 + (nodeW - 78) / 2, y + nodeH / 2, 4.5, 0, Math.PI * 2);
          ctx.fill();
          // next 箭头
          if (k < vals.length - 1) {
            ctx.strokeStyle = p.accent2;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(x + nodeW, y + nodeH / 2);
            ctx.lineTo(x + nodeW + gap - 10, y + nodeH / 2);
            ctx.stroke();
            ctx.fillStyle = p.accent2;
            ctx.beginPath();
            ctx.moveTo(x + nodeW + gap - 4, y + nodeH / 2);
            ctx.lineTo(x + nodeW + gap - 12, y + nodeH / 2 - 5);
            ctx.lineTo(x + nodeW + gap - 12, y + nodeH / 2 + 5);
            ctx.closePath();
            ctx.fill();
          }
        }
        if (vals.length) {
          ctx.fillStyle = p.muted;
          ctx.font = '600 14px sans-serif';
          ctx.fillText('next = None（表尾）', startX + (vals.length - 1) * (nodeW + gap) + nodeW / 2 + 20, y - 16);
          // head 指向第一个节点
          ctx.strokeStyle = p.accent;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(88, 186);
          ctx.lineTo(88, y - 14);
          ctx.stroke();
          ctx.fillStyle = p.accent;
          ctx.beginPath();
          ctx.moveTo(88, y - 8);
          ctx.lineTo(83, y - 16);
          ctx.lineTo(93, y - 16);
          ctx.closePath();
          ctx.fill();
        }
        ctx.textAlign = 'left';
        ctx.fillStyle = p.text;
        ctx.font = '600 18px sans-serif';
        const chainText = vals.length ? 'head → ' + vals.join(' → ') + ' → None' : 'head = None';
        const note = atIns && v !== null ? '新节点 {"val": ' + v + ', "next": 原head} → 头插' : chainText;
        ctx.fillText(note, 46, 110);
        ctx.fillStyle = p.muted;
        ctx.font = '13px sans-serif';
        ctx.fillText('每个节点存一个值和 next 指针；头插 = 新节点接管原来的 head', 46, 136);
        ctx.fillText('绿色 = 刚插入的节点（新表头）', 46, 158);
        ctx.textAlign = 'center';
      }
    },
    /* 堆：完全二叉树 + 数组行 */
    heapViz: {
      stats(item, env) {
        const h = (nearestLocals(env, 'h') || {}).h || [];
        return [
          { label: '堆顶', value: h.length ? String(h[0]) : '—' },
          { label: '大小', value: h.length },
          { label: '当前帧', value: env.idx + 1 }
        ];
      },
      draw(ctx, env) {
        const p = themeColors();
        const W = 900, H = 460;
        ctx.clearRect(0, 0, W, H);
        ctx.textAlign = 'center';
        const h = (nearestLocals(env, 'h') || {}).h || null;
        const prev = (prevLocals(env, 'h') || {}).h || null;
        if (!h) {
          ctx.fillStyle = p.muted; ctx.font = '15px sans-serif';
          ctx.fillText('等待创建堆…', W / 2, 230);
          return;
        }
        const atPush = env.frame && env.frame.line === window.ALGO_LINE_OF(currentItem.code, 'heappush');
        const atPop = env.frame && env.frame.line === window.ALGO_LINE_OF(currentItem.code, 'heappop');
        const op = env.frame && env.frame.locals && 'x' in env.frame.locals ? env.frame.locals.x : null;
        const n = h.length;
        const pos = [];
        for (let i = 0; i < n; i++) {
          const level = Math.floor(Math.log2(i + 1));
          const idxIn = i - ((1 << level) - 1);
          const count = 1 << level;
          const spacing = Math.min(130, 640 / count);
          pos.push({ x: 450 + (idxIn - (count - 1) / 2) * spacing, y: 178 + level * 88 });
        }
        // 边
        ctx.strokeStyle = p.line;
        ctx.lineWidth = 2;
        for (let i = 1; i < n; i++) {
          const par = (i - 1) >> 1;
          ctx.beginPath();
          ctx.moveTo(pos[par].x, pos[par].y);
          ctx.lineTo(pos[i].x, pos[i].y);
          ctx.stroke();
        }
        // 节点
        for (let i = 0; i < n; i++) {
          let fill = p.accent;
          if (prev && i >= prev.length) fill = p.success;
          else if (prev && i < prev.length && h[i] !== prev[i]) fill = p.warning;
          if (atPop && i === 0) fill = p.danger;
          bubble(ctx, pos[i].x, pos[i].y, 25, h[i], fill);
        }
        // 数组存储行
        ctx.fillStyle = p.muted;
        ctx.font = '600 13px sans-serif';
        ctx.fillText('数组存储：', 60, 64);
        for (let i = 0; i < n; i++) {
          const x = 150 + i * 44;
          ctx.fillStyle = 'rgba(35, 137, 195, .14)';
          roundRect(ctx, x, 46, 38, 32, 6);
          ctx.fill();
          ctx.fillStyle = p.text;
          ctx.font = '700 15px Consolas, monospace';
          ctx.fillText(String(h[i]), x + 19, 67);
          ctx.fillStyle = p.muted;
          ctx.font = '11px sans-serif';
          ctx.fillText(String(i), x + 19, 90);
        }
        if (atPop && n) {
          ctx.strokeStyle = p.danger;
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.arc(pos[0].x, pos[0].y, 32, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.textAlign = 'left';
        ctx.fillStyle = p.text;
        ctx.font = '600 18px sans-serif';
        const note = atPush && op !== null ? 'heappush(' + op + ') → 入堆，比父节点小就上浮'
          : (atPop ? 'heappop() → 即将取出堆顶最小值 ' + (n ? h[0] : '') + '，末尾元素补位后下沉'
          : (n ? 'h = [' + h.join(', ') + ']，堆顶（最小）= ' + h[0] : '空堆，等待入堆'));
        ctx.fillText(note, 46, 128);
        ctx.fillStyle = p.muted;
        ctx.font = '13px sans-serif';
        ctx.fillText('最小堆：每个节点 ≤ 它的孩子；绿色 = 新入堆　橙色 = 位置调整　红色 = 即将出堆', 46, 154);
        ctx.textAlign = 'center';
      }
    },
    /* 顺序查找：逐格比对 */
    linearSearch: {
      stats(item, env) {
        const iLoc = backLocals(env, 'i');
        const tgt = (backLocals(env, 'target') || {}).target;
        const found = env.frame && env.frame.line === window.ALGO_LINE_OF(item.code, 'return i');
        return [
          { label: '已比对', value: iLoc && typeof iLoc.i === 'number' ? iLoc.i + 1 : 0 },
          { label: 'target', value: tgt === undefined ? '—' : String(tgt) },
          { label: '结果', value: found && iLoc ? '下标 ' + iLoc.i : '查找中' },
          { label: '当前帧', value: env.idx + 1 }
        ];
      },
      draw(ctx, env) {
        const p = themeColors();
        const W = 900, H = 460;
        ctx.clearRect(0, 0, W, H);
        ctx.textAlign = 'center';
        const arr = (nearestLocals(env, 'arr') || {}).arr || [];
        const iLoc = backLocals(env, 'i');
        const tgt = (backLocals(env, 'target') || {}).target;
        const found = env.frame && env.frame.line === window.ALGO_LINE_OF(currentItem.code, 'return i');
        const n = arr.length;
        const cw = 84, chh = 64, gap = 12;
        const startX = (W - (n * (cw + gap) - gap)) / 2;
        const y = 220;
        // target 徽章
        ctx.fillStyle = p.accent;
        roundRect(ctx, W / 2 - 130, 70, 260, 50, 12);
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.font = '700 20px sans-serif';
        ctx.fillText('target = ' + (tgt === undefined ? '…' : tgt), W / 2, 102);
        for (let k = 0; k < n; k++) {
          const x = startX + k * (cw + gap);
          let fill = 'rgba(35, 137, 195, .16)';
          let txtColor = p.text;
          if (iLoc && typeof iLoc.i === 'number') {
            if (found && k === iLoc.i) { fill = p.success; txtColor = '#fff'; }
            else if (k < iLoc.i) fill = 'rgba(115, 138, 165, .18)';
            else if (k === iLoc.i && !found) { fill = p.warning; txtColor = '#fff'; }
          }
          ctx.fillStyle = fill;
          roundRect(ctx, x, y, cw, chh, 10);
          ctx.fill();
          ctx.fillStyle = txtColor;
          ctx.font = '700 22px Consolas, monospace';
          ctx.fillText(String(arr[k]), x + cw / 2, y + chh / 2 + 8);
          ctx.fillStyle = p.muted;
          ctx.font = '12px sans-serif';
          ctx.fillText('[' + k + ']', x + cw / 2, y + chh + 18);
          // 已比对的 ✗
          if (iLoc && typeof iLoc.i === 'number' && k < iLoc.i && !(found && k === iLoc.i)) {
            ctx.fillStyle = p.muted;
            ctx.font = '700 15px sans-serif';
            ctx.fillText('✗', x + cw - 12, y + 14);
          }
        }
        ctx.textAlign = 'left';
        ctx.fillStyle = p.text;
        ctx.font = '600 18px sans-serif';
        let note = '从下标 0 开始逐个比对…';
        if (found) note = iLoc ? '找到 ' + tgt + '！位置 = 下标 ' + iLoc.i + '，返回 ' + iLoc.i : '';
        else if (iLoc && typeof iLoc.i === 'number') note = '正在比对 arr[' + iLoc.i + '] = ' + (iLoc.i < n ? arr[iLoc.i] : '') + (iLoc.i < n && arr[iLoc.i] === tgt ? '，命中！' : '，不等于 ' + tgt + '，继续');
        else note = 'for i in range(len(arr)) → 从头开始';
        ctx.fillText(note, 46, 330);
        ctx.fillStyle = p.muted;
        ctx.font = '13px sans-serif';
        ctx.fillText('橙色 = 正在比对　灰色 ✗ = 已排除　绿色 = 命中', 46, 356);
        ctx.fillText('数据不需要有序，但最坏要找 n 次', 46, 380);
        ctx.textAlign = 'center';
      }
    },
    /* 二分查找：有序数组 + L / M / R 指针 */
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
      draw(ctx, env) {
        const p = themeColors();
        const W = 900, H = 460;
        ctx.clearRect(0, 0, W, H);
        ctx.textAlign = 'center';
        const arr = (nearestLocals(env, 'arr') || {}).arr || [];
        const tgt = (backLocals(env, 'target') || {}).target;
        const lLoc = backLocals(env, 'left');
        const rLoc = backLocals(env, 'right');
        const mLoc = backLocals(env, 'mid');
        const n = arr.length;
        const cw = 74, chh = 60, gap = 10;
        const startX = (W - (n * (cw + gap) - gap)) / 2;
        const y = 230;
        // target 徽章
        ctx.fillStyle = p.accent;
        roundRect(ctx, W / 2 - 130, 40, 260, 44, 12);
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.font = '700 19px sans-serif';
        ctx.fillText('target = ' + (tgt === undefined ? '…' : tgt), W / 2, 69);
        const left = lLoc ? lLoc.left : 0;
        const right = rLoc ? rLoc.right : n - 1;
        const mid = mLoc && 'mid' in mLoc ? mLoc.mid : null;
        const found = env.frame && env.frame.line === window.ALGO_LINE_OF(currentItem.code, 'return mid');
        for (let k = 0; k < n; k++) {
          const x = startX + k * (cw + gap);
          const inRange = k >= left && k <= right;
          let fill = inRange ? 'rgba(35, 137, 195, .18)' : 'rgba(115, 138, 165, .14)';
          let txtColor = inRange ? p.text : p.muted;
          if (found && k === mid) { fill = p.success; txtColor = '#fff'; }
          else if (k === mid && inRange) { fill = p.warning; txtColor = '#fff'; }
          ctx.fillStyle = fill;
          roundRect(ctx, x, y, cw, chh, 10);
          ctx.fill();
          ctx.fillStyle = txtColor;
          ctx.font = '700 21px Consolas, monospace';
          ctx.fillText(String(arr[k]), x + cw / 2, y + chh / 2 + 8);
          ctx.fillStyle = inRange ? p.muted : 'rgba(115, 138, 165, .6)';
          ctx.font = '12px sans-serif';
          ctx.fillText('[' + k + ']', x + cw / 2, y + chh + 18);
          if (!inRange) {
            ctx.fillStyle = 'rgba(115, 138, 165, .55)';
            ctx.font = '700 14px sans-serif';
            ctx.fillText('✗', x + cw - 10, y + 12);
          }
        }
        // L / R / M 指针
        if (lLoc) {
          const px = (i) => startX + i * (cw + gap) + cw / 2;
          ctx.font = '700 15px sans-serif';
          if (left >= 0 && left < n) {
            ctx.fillStyle = p.accent2;
            ctx.fillText('L', px(left), y - 12);
            ctx.strokeStyle = p.accent2;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(px(left), y - 8);
            ctx.lineTo(px(left), y - 2);
            ctx.stroke();
          }
          if (right >= 0 && right < n) {
            ctx.fillStyle = p.accent2;
            ctx.fillText('R', px(right), y - 12);
          }
          if (mid !== null && mid >= 0 && mid < n) {
            ctx.fillStyle = p.warning;
            ctx.font = '700 15px sans-serif';
            ctx.fillText('M', px(mid), y + chh + 38);
            ctx.strokeStyle = p.warning;
            ctx.beginPath();
            ctx.moveTo(px(mid), y + chh + 26);
            ctx.lineTo(px(mid), y + chh + 22);
            ctx.stroke();
          }
          // 区间下划线
          ctx.strokeStyle = p.accent2;
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(px(left) - cw / 2 + 6, y + chh + 10);
          ctx.lineTo(px(right) + cw / 2 - 6, y + chh + 10);
          ctx.stroke();
        }
        ctx.textAlign = 'left';
        ctx.fillStyle = p.text;
        ctx.font = '600 18px sans-serif';
        let note = 'sorted(arr) → 排好序才能二分';
        if (found) note = mid !== null ? '找到 ' + tgt + '！返回下标 ' + mid : '';
        else if (mLoc && 'mid' in mLoc) {
          const mv = mid >= 0 && mid < n ? arr[mid] : null;
          if (mv === tgt) note = 'arr[' + mid + '] = ' + mv + ' = target，命中！';
          else if (mv !== null && mv < tgt) note = 'arr[' + mid + '] = ' + mv + ' < ' + tgt + ' → 目标在右半边，left = mid + 1';
          else if (mv !== null) note = 'arr[' + mid + '] = ' + mv + ' > ' + tgt + ' → 目标在左半边，right = mid - 1';
        } else if (lLoc) note = 'while left <= right → 每轮取中间位置 mid = (left + right) // 2';
        ctx.fillText(note, 46, 348);
        ctx.fillStyle = p.muted;
        ctx.font = '13px sans-serif';
        ctx.fillText('蓝色下划线 = 当前搜索区间　橙色 M = mid　灰色 ✗ = 已排除　绿色 = 命中', 46, 374);
        ctx.fillText('每次比较淘汰一半，1000 个数据最多 10 次', 46, 398);
        ctx.textAlign = 'center';
      }
    },
    /* 选择排序：i 定位 / j 扫描 / min_idx 当前最小 */
    selectBars: {
      stats(item, env) {
        const ifLine = window.ALGO_LINE_OF(item.code, 'if arr[j] < arr[min_idx]');
        const swapLine = window.ALGO_LINE_OF(item.code, 'arr[i], arr[min_idx]');
        let compares = 0, swaps = 0;
        for (let k = 0; k <= env.idx; k++) {
          const line = env.frames[k] && env.frames[k].line;
          if (line === ifLine) compares++;
          if (line === swapLine) swaps++;
        }
        return [{ label: '比较', value: compares }, { label: '交换', value: swaps }, { label: '当前帧', value: env.idx + 1 }];
      },
      draw(ctx, env) {
        const p = themeColors();
        const W = 900, H = 460;
        ctx.clearRect(0, 0, W, H);
        const loc = nearestLocals(env, 'arr') || {};
        const arr = loc.arr || [];
        const iLoc = nearestLocals(env, 'min_idx');
        const jLoc = nearestLocals(env, 'j');
        const i = 'i' in loc ? loc.i : -1;
        const minIdx = iLoc ? iLoc.min_idx : -1;
        const j = jLoc ? jLoc.j : -1;
        const atCompare = env.frame && env.frame.line === window.ALGO_LINE_OF(currentItem.code, 'if arr[j] < arr[min_idx]');
        const atSwap = env.frame && env.frame.line === window.ALGO_LINE_OF(currentItem.code, 'arr[i], arr[min_idx]');
        const n = arr.length;
        const cw = Math.min(84, (W - 140) / n - 10), ch = 60, gap = 10;
        const startX = (W - (n * (cw + gap) - gap)) / 2;
        const y = 220;
        ctx.textAlign = 'center';
        rowCells(ctx, arr, y, startX, cw, ch, gap, (k) => {
          if (i >= 0 && k < i) return { fill: p.success, light: true };
          if (atSwap && (k === i || k === minIdx)) return { fill: p.danger, light: true };
          if (k === minIdx) return { fill: p.accent2, light: true };
          if (atCompare && k === j) return { fill: p.warning, light: true };
          if (k === i) return { fill: 'rgba(35, 137, 195, .30)' };
          return { fill: 'rgba(35, 137, 195, .14)' };
        }, true, p.muted, p.text);
        // min 标签
        if (minIdx >= 0) {
          ctx.fillStyle = p.accent2;
          ctx.font = '700 14px sans-serif';
          ctx.fillText('min', startX + minIdx * (cw + gap) + cw / 2, y + ch + 34);
        }
        if (atSwap && i >= 0) {
          ctx.strokeStyle = p.danger;
          ctx.lineWidth = 2.5;
          ctx.setLineDash([6, 5]);
          roundRect(ctx, startX + i * (cw + gap), y - 8, cw, ch + 16, 10);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        ctx.textAlign = 'left';
        ctx.fillStyle = p.text;
        ctx.font = '600 18px sans-serif';
        let note = 'n = ' + n + '，第 ' + (i + 1) + ' 轮：从 [' + (i + 1) + '..' + (n - 1) + '] 中找最小值';
        if (atCompare && j >= 0) note = 'arr[' + j + ']=' + (j < n ? arr[j] : '') + (minIdx >= 0 && j < n && arr[j] < arr[minIdx] ? ' < arr[' + minIdx + ']=' + arr[minIdx] + ' → 更新 min_idx=' + j : ' ≥ arr[' + (minIdx >= 0 ? minIdx : 0) + ']=' + (minIdx >= 0 ? arr[minIdx] : '') + ' → min 不变');
        else if (atSwap) note = '本轮最小值 ' + (minIdx >= 0 ? arr[minIdx] : '') + ' 与 arr[' + i + '] 交换 → 位置 ' + i + ' 就绪';
        ctx.fillText(note, 46, 330);
        ctx.fillStyle = p.muted;
        ctx.font = '13px sans-serif';
        ctx.fillText('绿色 = 已就位　青色 min = 当前最小　橙色 = 正在比较　红色 = 即将交换', 46, 356);
        ctx.fillText('每轮选出最小值放前面，交换次数最少（最多 n-1 次）', 46, 380);
        ctx.textAlign = 'center';
      }
    },
    /* 插入排序：key 卡片 + 后移 */
    insertBars: {
      stats(item, env) {
        const whileLine = window.ALGO_LINE_OF(item.code, 'while j >= 0');
        const shiftLine = window.ALGO_LINE_OF(item.code, 'arr[j + 1] = arr[j]');
        let compares = 0, moves = 0;
        for (let k = 0; k <= env.idx; k++) {
          const line = env.frames[k] && env.frames[k].line;
          if (line === whileLine) compares++;
          if (line === shiftLine) moves++;
        }
        return [{ label: '比较', value: compares }, { label: '移动', value: moves }, { label: '当前帧', value: env.idx + 1 }];
      },
      draw(ctx, env) {
        const p = themeColors();
        const W = 900, H = 460;
        ctx.clearRect(0, 0, W, H);
        const loc = nearestLocals(env, 'arr') || {};
        const arr = loc.arr || [];
        const iLoc = nearestLocals(env, 'i');
        const keyLoc = backLocals(env, 'key');
        const jLoc = nearestLocals(env, 'j');
        const i = 'i' in loc ? loc.i : -1;
        const key = keyLoc ? keyLoc.key : null;
        const keyStale = env.frame && env.frame.line === window.ALGO_LINE_OF(currentItem.code, 'key = arr[i]');
        const keyShown = key !== null && !keyStale;
        const j = jLoc ? jLoc.j : -1;
        const atShift = env.frame && env.frame.line === window.ALGO_LINE_OF(currentItem.code, 'arr[j + 1] = arr[j]');
        const atInsert = env.frame && env.frame.line === window.ALGO_LINE_OF(currentItem.code, 'arr[j + 1] = key');
        const atWhile = env.frame && env.frame.line === window.ALGO_LINE_OF(currentItem.code, 'while j >= 0');
        const n = arr.length;
        const cw = Math.min(84, (W - 140) / n - 10), ch = 60, gap = 10;
        const startX = (W - (n * (cw + gap) - gap)) / 2;
        const y = 230;
        ctx.textAlign = 'center';
        rowCells(ctx, arr, y, startX, cw, ch, gap, (k) => {
          if (atInsert && k === j + 1) return { fill: p.success, light: true };
          if (i >= 0 && k < i) return { fill: p.success, light: true };
          if (atShift && k === j) return { fill: p.warning, light: true };
          if (k === i) return { fill: 'rgba(35, 137, 195, .30)' };
          return { fill: 'rgba(35, 137, 195, .14)' };
        }, true, p.muted, p.text);
        // key 卡片
        if (keyShown) {
          ctx.fillStyle = p.accent;
          roundRect(ctx, W / 2 - 80, 92, 160, 46, 12);
          ctx.fill();
          ctx.fillStyle = '#fff';
          ctx.font = '700 19px sans-serif';
          ctx.fillText('key = ' + key, W / 2, 121);
          const slot = j + 1;
          if (slot >= 0 && slot < n) {
            const px = startX + slot * (cw + gap) + cw / 2;
            ctx.strokeStyle = atInsert ? p.success : p.accent;
            ctx.lineWidth = 2;
            ctx.setLineDash([5, 4]);
            ctx.beginPath();
            ctx.moveTo(W / 2, 140);
            ctx.lineTo(px, y - 12);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = atInsert ? p.success : p.accent;
            ctx.font = '700 13px sans-serif';
            ctx.fillText('插入位置 [' + slot + ']', px, y - 20);
          }
        }
        ctx.textAlign = 'left';
        ctx.fillStyle = p.text;
        ctx.font = '600 18px sans-serif';
        let note = 'n = ' + n;
        if (atWhile && j >= 0) note = j >= 0 && j < n && arr[j] > key ? 'arr[' + j + ']=' + arr[j] + ' > key=' + key + ' → 需要继续后移' : (j >= 0 ? 'arr[' + j + ']=' + arr[j] + ' ≤ key → 停，插入到 [' + (j + 1) + ']' : 'j < 0 → key 插到最前面 [0]');
        else if (atShift && j >= 0) note = 'arr[' + j + ']=' + (j < n ? arr[j] : '') + ' 后移到 [' + (j + 1) + ']，j 减 1 继续向前看';
        else if (atInsert && j >= 0) note = 'key=' + key + ' 插入 [' + (j + 1) + ']，前 ' + (i + 1) + ' 个已有序';
        else if (i >= 0) note = '新的一轮：key = arr[' + i + ']=' + (i < n ? arr[i] : '') + '，向前找插入位置';
        ctx.fillText(note, 46, 340);
        ctx.fillStyle = p.muted;
        ctx.font = '13px sans-serif';
        ctx.fillText('绿色 = 已有序　橙色 = 正在后移　青色 = 本轮 key 的原始位置', 46, 366);
        ctx.fillText('像摸扑克牌：新牌与手里已排好的牌从右往左比较', 46, 390);
        ctx.textAlign = 'center';
      }
    },
    /* 归并排序：left / right / merged 三行 */
    mergeViz: {
      stats(item, env) {
        const cmpLine = window.ALGO_LINE_OF(item.code, 'left[i] <= right[j]');
        let compares = 0;
        for (let k = 0; k <= env.idx; k++) {
          if (env.frames[k] && env.frames[k].line === cmpLine) compares++;
        }
        const merged = (backLocals(env, 'merged') || {}).merged;
        return [
          { label: '比较', value: compares },
          { label: 'merged 长度', value: merged ? merged.length : 0 },
          { label: '当前帧', value: env.idx + 1 }
        ];
      },
      draw(ctx, env) {
        const p = themeColors();
        const W = 900, H = 460;
        ctx.clearRect(0, 0, W, H);
        ctx.textAlign = 'center';
        const left = (backLocals(env, 'left') || {}).left || null;
        const right = (backLocals(env, 'right') || {}).right || null;
        const merged = (backLocals(env, 'merged') || {}).merged || null;
        const iLoc = backLocals(env, 'i');
        const jLoc = backLocals(env, 'j');
        const atCmp = env.frame && env.frame.line === window.ALGO_LINE_OF(currentItem.code, 'left[i] <= right[j]');
        const baseLine = window.ALGO_LINE_OF(currentItem.code, 'if len(arr) <= 1');
        const atBase = env.frame && env.frame.line === baseLine;
        const cw = 56, ch = 50, gap = 8;
        const rowX = (cells) => (W - (cells.length * (cw + gap) - gap)) / 2;
        const label = (t, y) => {
          ctx.fillStyle = p.muted;
          ctx.font = '600 14px sans-serif';
          ctx.textAlign = 'left';
          ctx.fillText(t, 46, y + ch / 2 + 4);
          ctx.textAlign = 'center';
        };
        let note = '';
        if (!left && !right) {
          const arr = (nearestLocals(env, 'arr') || {}).arr || [];
          const midLoc = backLocals(env, 'mid');
          rowCells(ctx, arr, 200, rowX(arr), cw, ch, gap, () => ({ fill: 'rgba(35, 137, 195, .16)' }), true, p.muted, p.text);
          if (midLoc && 'mid' in midLoc && arr.length) {
            const dx = rowX(arr) + midLoc.mid * (cw + gap) - gap / 2;
            ctx.strokeStyle = p.accent2;
            ctx.lineWidth = 2.5;
            ctx.setLineDash([6, 5]);
            ctx.beginPath();
            ctx.moveTo(dx, 190);
            ctx.lineTo(dx, 260);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = p.accent2;
            ctx.font = '600 13px sans-serif';
            ctx.fillText('mid=' + midLoc.mid + ' 拆分', dx, 278);
            note = '拆成两半：[' + arr.slice(0, midLoc.mid).join(', ') + '] 和 [' + arr.slice(midLoc.mid).join(', ') + ']';
          } else if (atBase) {
            note = '长度 ≤ 1 → 直接返回（递归出口）';
          } else {
            note = '递归拆分中…';
          }
        } else {
          const i = iLoc && 'i' in iLoc ? iLoc.i : -1;
          const j = jLoc && 'j' in jLoc ? jLoc.j : -1;
          label('left（已排好）', 120);
          rowCells(ctx, left, 120, rowX(left), cw, ch, gap, (k) => {
            if (atCmp && k === i) return { fill: p.warning, light: true };
            return { fill: 'rgba(35, 137, 195, .16)' };
          }, false, p.muted, p.text);
          label('right（已排好）', 195);
          rowCells(ctx, right, 195, rowX(right), cw, ch, gap, (k) => {
            if (atCmp && k === j) return { fill: p.warning, light: true };
            return { fill: 'rgba(33, 182, 168, .16)' };
          }, false, p.muted, p.text);
          label('merged（合并结果）', 290);
          rowCells(ctx, merged || [], 290, rowX(merged || []), cw, ch, gap, () => ({ fill: p.accent, light: true }), false, p.muted, p.text);
          if (merged) {
            const nx = rowX(merged) + merged.length * (cw + gap) - gap / 2;
            ctx.setLineDash([5, 4]);
            ctx.strokeStyle = p.muted;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(nx, 280);
            ctx.lineTo(nx, 348);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = p.muted;
            ctx.font = '12px sans-serif';
            ctx.fillText('下一个', nx, 366);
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
        ctx.textAlign = 'left';
        ctx.fillStyle = p.text;
        ctx.font = '600 18px sans-serif';
        ctx.fillText(note, 46, 408);
        ctx.fillStyle = p.muted;
        ctx.font = '13px sans-serif';
        ctx.fillText('橙色 = 正在比较的队首　青色 = right 行　蓝色 = 已合并进结果', 46, 434);
        ctx.textAlign = 'center';
      }
    },
    /* 快速排序：pivot + 左右分区桶 */
    quickViz: {
      stats(item, env) {
        const cmpLine = window.ALGO_LINE_OF(item.code, 'x < pivot');
        let compares = 0;
        for (let k = 0; k <= env.idx; k++) {
          if (env.frames[k] && env.frames[k].line === cmpLine) compares++;
        }
        const l = (backLocals(env, 'left') || {}).left;
        const r = (backLocals(env, 'right') || {}).right;
        return [
          { label: '比较', value: compares },
          { label: '左桶', value: l ? l.length : 0 },
          { label: '右桶', value: r ? r.length : 0 },
          { label: '当前帧', value: env.idx + 1 }
        ];
      },
      draw(ctx, env) {
        const p = themeColors();
        const W = 900, H = 460;
        ctx.clearRect(0, 0, W, H);
        ctx.textAlign = 'center';
        const pivotLoc = backLocals(env, 'pivot');
        const pivot = pivotLoc ? pivotLoc.pivot : null;
        const left = (backLocals(env, 'left') || {}).left || null;
        const right = (backLocals(env, 'right') || {}).right || null;
        const xLoc = backLocals(env, 'x');
        const atCmp = env.frame && env.frame.line === window.ALGO_LINE_OF(currentItem.code, 'x < pivot');
        const baseLine = window.ALGO_LINE_OF(currentItem.code, 'if len(arr) <= 1');
        const atBase = env.frame && env.frame.line === baseLine;
        const cw = 56, ch = 50, gap = 8;
        const rowX = (cells) => (W - (cells.length * (cw + gap) - gap)) / 2;
        const label = (t, y) => {
          ctx.fillStyle = p.muted;
          ctx.font = '600 14px sans-serif';
          ctx.textAlign = 'left';
          ctx.fillText(t, 46, y + ch / 2 + 4);
          ctx.textAlign = 'center';
        };
        if (pivot !== null) {
          ctx.fillStyle = p.danger;
          roundRect(ctx, W / 2 - 100, 78, 200, 46, 12);
          ctx.fill();
          ctx.fillStyle = '#fff';
          ctx.font = '700 19px sans-serif';
          ctx.fillText('pivot = ' + pivot, W / 2, 107);
        }
        let note = '';
        if (pivot === null) {
          note = atBase ? '长度 ≤ 1 → 直接返回（递归出口）' : '递归处理中…';
        } else {
          const x = xLoc && 'x' in xLoc ? xLoc.x : null;
          label('left（比 pivot 小）', 160);
          rowCells(ctx, left || [], 160, rowX(left || []), cw, ch, gap, (k) => {
            if (atCmp === false && x !== null && left && left[k] === x && k === left.length - 1) return { fill: p.accent2, light: true };
            return { fill: 'rgba(35, 137, 195, .16)' };
          }, false, p.muted, p.text);
          label('right（≥ pivot）', 245);
          rowCells(ctx, right || [], 245, rowX(right || []), cw, ch, gap, (k) => {
            if (atCmp === false && x !== null && right && right[k] === x && k === right.length - 1) return { fill: p.accent2, light: true };
            return { fill: 'rgba(33, 182, 168, .16)' };
          }, false, p.muted, p.text);
          if (atCmp && x !== null) note = x < pivot ? x + ' < pivot(' + pivot + ') → 进左桶' : x + ' ≥ pivot(' + pivot + ') → 进右桶';
          else if (left && right && pivotLoc) {
            const arr = (nearestLocals(env, 'arr') || {}).arr || [];
            if (left.length + right.length === arr.length - 1) note = '分区完成 → demo(left) + [pivot] + demo(right) 分别递归';
            else note = '遍历 arr[:-1]，逐个与基准比较后进桶';
          }
        }
        ctx.textAlign = 'left';
        ctx.fillStyle = p.text;
        ctx.font = '600 18px sans-serif';
        ctx.fillText(note, 46, 330);
        ctx.fillStyle = p.muted;
        ctx.font = '13px sans-serif';
        ctx.fillText('基准取当前数组最后一个元素；两个桶各自再递归同样流程', 46, 356);
        ctx.fillText('每一层递归都把问题规模减小，直到长度 ≤ 1', 46, 380);
        ctx.textAlign = 'center';
      }
    },
    /* 汉诺塔：三根柱子实时重放 moves */
    hanoi: {
      stats(item, env) {
        const moves = (nearestLocals(env, 'moves') || {}).moves || [];
        return [{ label: '已移动', value: moves.length }, { label: '当前帧', value: env.idx + 1 }];
      },
      draw(ctx, env) {
        const p = themeColors();
        const W = 900, H = 460;
        ctx.clearRect(0, 0, W, H);
        ctx.textAlign = 'center';
        const moves = (nearestLocals(env, 'moves') || {}).moves || null;
        if (!moves) {
          ctx.fillStyle = p.muted; ctx.font = '15px sans-serif';
          ctx.fillText('等待递归开始…', W / 2, 230);
          return;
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
        const baseY = 380, rodH = 240, dw = 40;
        ctx.strokeStyle = p.line;
        ctx.lineWidth = 3;
        for (let r = 0; r < 3; r++) {
          ctx.beginPath();
          ctx.moveTo(px[r], baseY - rodH);
          ctx.lineTo(px[r], baseY);
          ctx.lineTo(px[r] + 120, baseY);
          ctx.stroke();
          ctx.fillStyle = p.muted;
          ctx.font = '700 18px sans-serif';
          ctx.fillText(names[r], px[r] + 60, baseY + 30);
        }
        const diskColor = (d) => {
          const shades = ['#df5d68', '#d58b25', '#21b6a8', '#2389c3'];
          return shades[(d - 1) % 4];
        };
        for (let r = 0; r < 3; r++) {
          const name = names[r];
          const stack = pegs[name];
          for (let k = 0; k < stack.length; k++) {
            const d = stack[k];
            const w = 30 + d * 24;
            ctx.fillStyle = diskColor(d);
            roundRect(ctx, px[r] + 60 - w / 2, baseY - (k + 1) * 26, w, 22, 8);
            ctx.fill();
            ctx.fillStyle = '#fff';
            ctx.font = '700 13px sans-serif';
            ctx.fillText(String(d), px[r] + 60, baseY - (k + 1) * 26 + 16);
          }
        }
        if (pending && pending[0]) {
          ctx.strokeStyle = p.warning;
          ctx.lineWidth = 3;
          for (const nm of pending) {
            const r = names.indexOf(nm);
            if (r >= 0) ctx.strokeRect(px[r] + 40, baseY - rodH - 8, 140, rodH + 18);
          }
          const movingDisk = pegs[pending[0]].length ? pegs[pending[0]][pegs[pending[0]].length - 1] : '';
          ctx.fillStyle = p.warning;
          ctx.font = '700 18px sans-serif';
          ctx.fillText('即将移动 盘 ' + movingDisk + '：' + pending[0] + ' → ' + pending[1], W / 2, 92);
        } else if (moves.length) {
          ctx.fillStyle = p.text;
          ctx.font = '700 18px sans-serif';
          ctx.fillText('已完成 ' + moves.length + ' 步移动', W / 2, 92);
        } else {
          ctx.fillStyle = p.muted;
          ctx.font = '700 18px sans-serif';
          ctx.fillText('递归展开中，还没有盘移动…', W / 2, 92);
        }
        ctx.textAlign = 'left';
        ctx.fillStyle = p.muted;
        ctx.font = '13px sans-serif';
        ctx.fillText('橙框 = 本步涉及的两根柱子；每次都是把“上面 n-1 个”先挪开，再移最大盘', 46, 432);
        ctx.textAlign = 'center';
      }
    },
    /* 斐波那契调用树：按 call/ret 帧展开 */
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
      draw(ctx, env) {
        const p = themeColors();
        const W = 900, H = 460;
        ctx.clearRect(0, 0, W, H);
        ctx.textAlign = 'center';
        const nodes = [];
        const stack = [];
        for (let k = 0; k <= env.idx; k++) {
          const f = env.frames[k];
          if (!f) continue;
          if (f.ev === 'call' && f.fn === 'fib') {
            const node = { k: f.locals && f.locals.k !== undefined ? f.locals.k : '?', depth: stack.length, order: nodes.length, parent: stack.length ? stack[stack.length - 1] : null, ret: null };
            nodes.push(node);
            stack.push(node);
          } else if (f.ev === 'ret' && f.fn === 'fib' && stack.length) {
            const node = stack.pop();
            node.ret = f.ret;
          }
        }
        if (!nodes.length) {
          ctx.fillStyle = p.muted; ctx.font = '15px sans-serif';
          ctx.fillText('等待调用 fib(n)…', W / 2, 230);
          return;
        }
        // 父子连线
        ctx.strokeStyle = p.line;
        ctx.lineWidth = 2;
        for (const node of nodes) {
          if (node.parent) {
            ctx.beginPath();
            ctx.moveTo(50 + node.parent.order * 58, 90 + node.parent.depth * 74);
            ctx.lineTo(50 + node.order * 58, 90 + node.depth * 74);
            ctx.stroke();
          }
        }
        const active = new Set(stack);
        for (const node of nodes) {
          const x = 50 + node.order * 58;
          const y = 90 + node.depth * 74;
          let fill = p.accent;
          if (node.ret !== null && node.ret !== undefined) fill = p.success;
          if (active.has(node) && node.ret === null) fill = p.accent2;
          if (stack.length && node === stack[stack.length - 1]) {
            ctx.strokeStyle = p.warning;
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.arc(x, y, 27, 0, Math.PI * 2);
            ctx.stroke();
          }
          bubble(ctx, x, y, 22, node.k, fill);
          if (node.ret !== null && node.ret !== undefined) {
            ctx.fillStyle = p.muted;
            ctx.font = '700 12px sans-serif';
            ctx.fillText('→ ' + node.ret, x, y + 38);
          }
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
        ctx.textAlign = 'left';
        ctx.fillStyle = p.text;
        ctx.font = '600 17px sans-serif';
        ctx.fillText(note, 46, 24);
        ctx.fillStyle = p.muted;
        ctx.font = '13px sans-serif';
        ctx.fillText('从左到右 = 调用发生的先后顺序；向下 = 递归更深一层；绿 = 已返回　青 = 计算中　橙圈 = 栈顶', 46, 452);
        ctx.textAlign = 'center';
      }
    },
    /* 二叉树先序遍历 */
    treeWalk: {
      stats(item, env) {
        const order = (backLocals(env, 'order') || {}).order || [];
        return [{ label: '已访问', value: order.length }, { label: 'order', value: order.length ? '[' + order.join(', ') + ']' : '[]' }, { label: '当前帧', value: env.idx + 1 }];
      },
      draw(ctx, env) {
        const p = themeColors();
        const W = 900, H = 460;
        ctx.clearRect(0, 0, W, H);
        ctx.textAlign = 'center';
        const tree = (nearestLocals(env, 'tree') || {}).tree || null;
        if (!tree || typeof tree !== 'object') {
          ctx.fillStyle = p.muted; ctx.font = '15px sans-serif';
          ctx.fillText('等待建树…', W / 2, 220);
          return;
        }
        const order = (backLocals(env, 'order') || {}).order || [];
        const tLoc = backLocals(env, 't');
        const curV = tLoc && tLoc.t && typeof tLoc.t === 'object' ? tLoc.t.v : null;
        const pos = {};
        let counter = 0;
        const layout = (node, depth) => {
          if (!node || typeof node !== 'object') return;
          layout(node.l, depth + 1);
          pos[node.v] = { x: 90 + counter * 145, y: 130 + depth * 95, node };
          counter++;
          layout(node.r, depth + 1);
        };
        layout(tree, 0);
        const link = (node) => {
          if (!node || typeof node !== 'object') return;
          for (const child of [node.l, node.r]) {
            if (child && typeof child === 'object') {
              ctx.strokeStyle = p.line;
              ctx.lineWidth = 2;
              ctx.beginPath();
              ctx.moveTo(pos[node.v].x, pos[node.v].y + 24);
              ctx.lineTo(pos[child.v].x, pos[child.v].y - 24);
              ctx.stroke();
              link(child);
            }
          }
        };
        link(tree);
        const atLeft = env.frame && env.frame.line === window.ALGO_LINE_OF(currentItem.code, 'walk(t["l"])');
        const atRight = env.frame && env.frame.line === window.ALGO_LINE_OF(currentItem.code, 'walk(t["r"])');
        const atAppend = env.frame && env.frame.line === window.ALGO_LINE_OF(currentItem.code, 'order.append(t["v"])');
        const drawNode = (node) => {
          const pp = pos[node.v];
          const visited = order.includes(node.v);
          let fill = 'rgba(35, 137, 195, .16)';
          if (visited) fill = p.success;
          if (atAppend && curV === node.v) fill = p.warning;
          const isCur = curV === node.v && !atAppend;
          bubble(ctx, pp.x, pp.y, 24, node.v, fill, visited || (atAppend && curV === node.v) ? '#fff' : p.text);
          if (isCur) {
            ctx.strokeStyle = atLeft ? p.accent2 : (atRight ? p.accent2 : p.warning);
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.arc(pp.x, pp.y, 30, 0, Math.PI * 2);
            ctx.stroke();
          }
        };
        const walkDraw = (node) => {
          if (!node || typeof node !== 'object') return;
          drawNode(node);
          walkDraw(node.l);
          walkDraw(node.r);
        };
        walkDraw(tree);
        ctx.fillStyle = p.muted;
        ctx.font = '700 13px sans-serif';
        ctx.fillText('order = [' + order.join(', ') + ']', W / 2, 390);
        let note = 'walk(tree) → 先访问根，再递归左右子树';
        if (atAppend && curV !== null) note = '访问节点 ' + curV + ' → 记入 order';
        else if (atLeft) note = '先递归左子树 walk(t["l"])';
        else if (atRight) note = '再递归右子树 walk(t["r"])';
        else if (tLoc && tLoc.t === null) note = 't 是 None → 空子树，直接返回';
        ctx.fillStyle = p.text;
        ctx.font = '600 17px sans-serif';
        ctx.fillText(note, 46, 424);
        ctx.fillStyle = p.muted;
        ctx.font = '13px sans-serif';
        ctx.fillText('橙圈 = 当前所在节点　绿色 = 已访问　中序位置 = 节点横向排序', 46, 448);
        ctx.textAlign = 'center';
      }
    },
    /* BFS / DFS 迷宫：同一渲染器，读 queue 或 stack */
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
      draw(ctx, env) {
        const p = themeColors();
        const W = 900, H = 460;
        ctx.clearRect(0, 0, W, H);
        ctx.textAlign = 'center';
        const grid = (nearestLocals(env, 'grid') || {}).grid || null;
        if (!grid) {
          ctx.fillStyle = p.muted; ctx.font = '15px sans-serif';
          ctx.fillText('等待载入迷宫…', W / 2, 230);
          return;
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
        const gx = (W - cols * cs) / 2;
        const gy = (H - rows * cs) / 2 - 6;
        const isFrontier = (r, c) => frontier.some((cell) => cell[0] === r && cell[1] === c);
        const isVisited = (r, c) => visited.some((cell) => cell[0] === r && cell[1] === c);
        const inPath = (r, c) => path && path.some((cell) => cell[0] === r && cell[1] === c);
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const x = gx + c * cs, y = gy + r * cs;
            let fill = 'rgba(35, 137, 195, .10)';
            if (grid[r][c] === 1) fill = p.muted;
            if (isVisited(r, c)) fill = 'rgba(35, 137, 195, .35)';
            if (inPath(r, c)) fill = p.success;
            if (isFrontier(r, c) && !inPath(r, c)) fill = 'rgba(33, 182, 168, .30)';
            ctx.fillStyle = fill;
            roundRect(ctx, x + 2, y + 2, cs - 4, cs - 4, 6);
            ctx.fill();
            if (cur && cur[0] === r && cur[1] === c && !inPath(r, c)) {
              ctx.strokeStyle = p.warning;
              ctx.lineWidth = 3;
              ctx.stroke();
            }
            if (nxtLoc && nxtLoc.nxt && nxtLoc.nxt[0] === r && nxtLoc.nxt[1] === c) {
              ctx.strokeStyle = p.accent2;
              ctx.lineWidth = 2.5;
              ctx.setLineDash([4, 3]);
              ctx.stroke();
              ctx.setLineDash([]);
            }
            if (r === 0 && c === 0) {
              ctx.fillStyle = '#fff';
              ctx.font = '700 16px sans-serif';
              ctx.fillText('S', x + cs / 2, y + cs / 2 + 5);
            }
            if (r === rows - 1 && c === cols - 1) {
              ctx.fillStyle = grid[r][c] === 1 ? '#fff' : p.text;
              ctx.font = '700 16px sans-serif';
              ctx.fillText('E', x + cs / 2, y + cs / 2 + 5);
            }
          }
        }
        const atPop = env.frame && (env.frame.line === window.ALGO_LINE_OF(currentItem.code, 'queue.pop(0)') || env.frame.line === window.ALGO_LINE_OF(currentItem.code, 'stack.pop()'));
        const atAdd = env.frame && env.frame.line === window.ALGO_LINE_OF(currentItem.code, 'visited.add(nxt)');
        const atEnd = env.frame && env.frame.line === window.ALGO_LINE_OF(currentItem.code, 'if cur == end');
        ctx.textAlign = 'left';
        ctx.fillStyle = p.text;
        ctx.font = '600 17px sans-serif';
        let note = '从 S 出发探索所有可走的格子';
        if (atPop && cur) note = '取出 ' + (q ? '队首' : '栈顶') + ' (' + cur[0] + ', ' + cur[1] + ')';
        else if (atEnd && cur) note = '检查是否到达终点 (' + cur[0] + ', ' + cur[1] + ')';
        else if (atAdd && nxtLoc && nxtLoc.nxt) note = '(' + nxtLoc.nxt[0] + ', ' + nxtLoc.nxt[1] + ') 没走过 → 标记已探索并加入' + (q ? '队尾' : '栈顶');
        else if (found && path) note = '找到终点！沿 prev 回溯并反转 → 最短路长 ' + path.length + ' 步';
        else if (found) note = '到达终点！';
        ctx.fillText(note, 46, 26);
        ctx.fillStyle = p.muted;
        ctx.font = '13px sans-serif';
        ctx.fillText('蓝 = 已探索　青 = ' + (q ? '队列中待处理' : '栈中待回溯') + '　橙框 = 当前取出　绿 = 最终路径　深灰 = 墙', 46, H - 16);
        ctx.textAlign = 'center';
      }
    }
  };

  function drawPlaceholder(ctx, text) {
    const p = themeColors();
    ctx.clearRect(0, 0, 900, 460);
    ctx.fillStyle = p.muted;
    ctx.font = '15px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(text, 450, 230);
  }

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
    if (canvasCtx) drawPlaceholder(canvasCtx, '正在运行 Python…');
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
      if (canvasCtx) drawPlaceholder(canvasCtx, '运行出错，请检查输入');
      return;
    }
    showAlert(null);
    frames = msg.frames || [];
    frameIdx = 0;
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
  function renderFrame() {
    if (!canvasCtx || !currentItem) return;
    const renderer = RENDERERS[currentItem.renderer];
    if (!renderer) return;
    const env = { frame: frames[frameIdx] || null, frames, idx: frameIdx };
    renderer.draw(canvasCtx, env);
    // 统计
    const stats = renderer.stats ? renderer.stats(currentItem, env) : [{ label: '当前帧', value: env.idx + 1 }];
    const host = $('statChips');
    host.innerHTML = '';
    stats.forEach((s) => {
      const chip = document.createElement('span');
      chip.className = 'stat-chip';
      chip.innerHTML = s.label + ' <b>' + escapeHtml(String(s.value)) + '</b>';
      host.appendChild(chip);
    });
    // 代码行高亮
    highlightCodeLine(env.frame ? env.frame.line : null);
    updateStepBadge();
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

  /* ============ 启动 ============ */
  applyTheme();
  fitCanvas();
  window.addEventListener('resize', fitCanvas);
  buildDrawer();
  selectItem('branch');
})();
