/* RobotWarLab 主线程：UI、PixiJS 渲染、节拍调度、热更新 */
(function () {
  'use strict';

  const DEFAULT_CODE = `# =========================
# 全局变量区：学生可自由定义（跨 cycle 保留）
# =========================
count = 0

# =========================
# 固定函数：函数名和参数不可修改
# 每个 cycle 最开始自动调用一次
# sheet：5x5 只读表格（行 1~5、列 A~E，与画面传送带一一对应）
# dataframe：25 个格子的明细表（序号/类型/行/列/品质，从左上到右下排列）
# cycle：当前周期数；collect：本 cycle 的坐标列表，最多提交 3 个
# =========================
def on_cycle(sheet, dataframe, cycle, collect):
    global count
    count += 1

    # 默认示例：用 sheet.values 把表格当作 5×5 嵌套列表读取（下标 0~4，第 1 行第 A 列是 values[0][0]）
    # 试着改进它：用 dataframe 按类型和品质挑零件、避开 N 和 T，按战况搭配三维属性！
    v = sheet.values
    for r in range(5):
        for c in range(5):
            if len(collect) >= 3:
                return
            if v[r][c] != "":
                collect.append((r + 1, c + 1))
`;

  const $ = (id) => document.getElementById(id);
  const statusEl = $('status');
  const codeMsg = $('codeMsg');
  const consoleEl = $('console');
  const clockEl = $('clock');
  const overlay = $('overlay');
  const PART_COLORS = { A: 0xdf5d68, L: 0x2389c3, S: 0x1d9b73, N: 0x94a3b8, T: 0xa16207 };
  const PART_NAMES = { A: '攻击', L: '暴击', S: '攻速', N: '普通', T: '废料' };
  // 与 classroom-ui-lab-v1.11.html 的双主题令牌对应
  const PALETTES = {
    light: {
      sky: 0xeaf2fb, ground: 0xd5e2f0, gridLine: 0xcbd9ea,
      factory: 0xf7f8fc, divider: 0x2389c3,
      beltCell: 0xffffff, beltLine: 0xd7dce8, coord: 0x737d93,
      beltBand: 0x64748b, beltStripe: 0xdbe4f0,
      slot: 0xffffff, slotLine: 0xd7dce8,
      asmBoard: 0xffffff, asmSlot: 0xf7f8fc, asmLine: 0xd7dce8,
      text: 0x20263a, muted: 0x737d93, subtle: 0x9aa3b5,
      playerCastle: 0x1c6da0, enemyCastle: 0xc94e59,
      playerLabel: 0x1c6da0, enemyLabel: 0xc94e59,
      playerBody: 0x2389c3, playerEdge: 0x9dd4f0,
      enemyBody: 0xdf5d68, enemyEdge: 0xf7b7bd,
      arm: 0x73859c, armJoint: 0x475569, hpBg: 0xe6e9f1,
      hpPlayer: 0x1d9b73, hpEnemy: 0xd58b25, slotEmpty: 0x9aa3b5,
      ok: 0x1d9b73, fail: 0xdf5d68
    },
    dark: {
      sky: 0x0e1b33, ground: 0x1b2b45, gridLine: 0x243858,
      factory: 0x0b1426, divider: 0x2389c3,
      beltCell: 0x16233d, beltLine: 0x334c73, coord: 0x94a7c4,
      beltBand: 0x060d18, beltStripe: 0x3a5578,
      slot: 0x16233d, slotLine: 0x3b5378,
      asmBoard: 0x14223a, asmSlot: 0x0c1628, asmLine: 0x334c73,
      text: 0xedf1ff, muted: 0xa0acc4, subtle: 0x74819c,
      playerCastle: 0x1e3a8a, enemyCastle: 0x7f1d1d,
      playerLabel: 0x93c5fd, enemyLabel: 0xfca5a5,
      playerBody: 0x2563eb, playerEdge: 0x93c5fd,
      enemyBody: 0xdc2626, enemyEdge: 0xfca5a5,
      arm: 0x94a3b8, armJoint: 0x64748b, hpBg: 0x1e293b,
      hpPlayer: 0x22c55e, hpEnemy: 0xf59e0b, slotEmpty: 0x475569,
      ok: 0x4ade80, fail: 0xf87171
    }
  };
  const DIFFICULTIES = {
    // 简单：N 为主、ALS 少、L 更少、废料极少，库存充足 → 默认代码 80 cycle 内取胜
    easy: {
      enemySpawnIntervalCycles: 5, enemyPower: 0.9,
      partWeights: { '': 0.15, A: 0.14, L: 0.08, S: 0.14, N: 0.45, T: 0.04 },
      beltTargetParts: 18
    },
    // 标准：库存与简单相当，N 变少、L 增多 → 默认代码约 8 成胜率、200 cycle 内磨赢
    normal: {
      enemySpawnIntervalCycles: 3, enemyPower: 1.1,
      partWeights: { '': 0.12, A: 0.16, L: 0.20, S: 0.16, N: 0.28, T: 0.08 },
      beltTargetParts: 18
    },
    // 困难：ALS 与 L 全面增多但敌兵又快又强 → 默认代码必败，优化1 约七成胜率
    hard: {
      enemySpawnIntervalCycles: 2, enemyPower: 1.8,
      partWeights: { '': 0.10, A: 0.22, L: 0.25, S: 0.20, N: 0.15, T: 0.08 },
      beltTargetParts: 18
    },
    // 极难：好零件收缩、废料增多、敌兵少而精 → 优化1 约五成，优化2 以上 68~74%
    extreme: {
      enemySpawnIntervalCycles: 3, enemyPower: 2.05,
      partWeights: { '': 0.12, A: 0.16, L: 0.18, S: 0.16, N: 0.20, T: 0.18 },
      beltTargetParts: 13
    }
  };
  const TICK_MS = 110;  // 1 tick 时长：1× 速度为原始节奏的一半（20 tick ≈ 2200ms / cycle）
  const SLOT_MS = 660;  // 单槽抓取动画时长：3 槽共 1980ms，须小于一个 cycle 的战斗时长（20 tick ≈ 2200ms），否则 cycle 交界处战斗要空等动画
  const MAX_VISIBLE_PER_SIDE = 26; // 每边渲染上限；超过出生点的排队士兵隐藏，城堡顶以机器人徽标 ×N 计数

  let worker = null;
  let reqSeq = 0;
  let pending = new Map();
  let ready = false;
  let activeCode = '';
  let activeVersion = 0;
  let dfWarnShown = false;

  let testEditor, runEditor;
  let game = null;
  let pixi = null;
  let ui = null;

  let mode = 'idle';        // idle | anim | ticks | over
  let paused = false;
  let stepOnce = false;
  let speed = 1;
  let animSlots = [];
  let animIndex = 0;
  let animTimer = 0;
  let slotStarted = false;  // 当前坐标是否已经开始过抓取动画（防止重复启动）
  let armAnim = null;
  let animBelt = null;    // 本 cycle 抓取动画期间的传送带快照，零件被抓走时才清空对应格
  let liveSheet = null, liveQual = null; // 本 cycle 开始时（学生代码调用前）的传送带快照，供实时数据表显示
  let visualAsm = [];     // 装配台动画期间的可见槽位，随机器手逐个落地填充
  let asmJustBuilt = null; // 本 cycle 动画期间刚出厂的士兵 id
  let pendingCycle = null;    // 已取回、等待机器手动画放完后应用的学生代码结果
  let awaitingCycle = false;  // 本 cycle 战斗已结束、学生代码在跑，期间不推进战斗
  let nextStepPause = false;  // 单步模式：cycle 与动画都结束后再暂停
  let beltShift = { t: 1 };   // 传送带行下移过渡：t<1 时零件从上一行位置平滑滑入（t≥1 为静止）
  let beltStripeOffset = 0;   // 传送带条纹相位：仅在行下移过渡期间随零件同步滚动，静止时停住
  let lastBeltEase = 1;       // 上一帧的过渡插值，用于计算本帧条纹滚动增量
  let lastRenderTs = 0;
  let tickAccum = 0;
  let sparks = [];
  let cycleInFlight = false;
  let feedbackSlots = [null, null, null];
  let currentTheme = 'light';
  let pal = PALETTES.light;
  let disposed = false;   // 页面卸载后置位，防止残留回调触碰已销毁的 DOM

  function setStatus(text, cls) {
    $('statusText').textContent = text;
    statusEl.className = 'status' + (cls ? ' ' + cls : '');
  }
  // 启动遮罩：Python 运行时就绪后淡出；出错则停留在遮罩上显示原因
  // 移动端兼容：部分手机浏览器 fixed 元素挂在被内容撑大的布局视口上，导致遮罩偏移/可拖动。
  // 用 visualViewport 把遮罩强制钉在用户实际看到的区域，并锁定文档滚动。
  const bootMaskEl = document.getElementById('bootMask');
  if (bootMaskEl) {
    document.documentElement.classList.add('boot-lock');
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
    const mask = document.getElementById('bootMask');
    if (!mask || mask.classList.contains('hide')) return;
    if (errText) {
      const t = document.getElementById('bootText');
      if (t) { t.textContent = '运行时加载失败：' + errText; t.style.color = '#f87171'; }
      return;
    }
    const fill = document.getElementById('bootFill');
    const pct = document.getElementById('bootPct');
    if (fill) fill.style.width = '100%';
    if (pct) pct.textContent = '100%';
    mask.classList.add('hide');
    document.documentElement.classList.remove('boot-lock');
    setTimeout(() => mask.remove(), 600);
  }
  // 加载进度：worker 拦截 fetch 上报的字节进度
  function updateBootProgress(percent, detail) {
    const fill = document.getElementById('bootFill');
    const pct = document.getElementById('bootPct');
    const text = document.getElementById('bootText');
    if (fill) fill.style.width = Math.max(2, percent) + '%';
    if (pct) pct.textContent = percent + '%';
    if (text && detail) text.textContent = detail;
  }
  function setCodeMsg(text, cls) {
    codeMsg.textContent = text || '';
    codeMsg.className = 'msg' + (cls ? ' ' + cls : '');
  }
  function log(text, kind) {
    const line = document.createElement('div');
    line.textContent = text;
    if (kind === 'err') line.style.color = '#f87171';
    else if (kind === 'warn') line.style.color = '#fbbf24';
    consoleEl.appendChild(line);
    while (consoleEl.childNodes.length > 120) consoleEl.removeChild(consoleEl.firstChild);
    consoleEl.scrollTop = consoleEl.scrollHeight;
  }

  /* ---------- Worker 管理 ---------- */
  function startWorker() {
    if (worker) { worker.terminate(); worker = null; }
    for (const item of pending.values()) clearTimeout(item.timer);
    pending = new Map();
    cycleInFlight = false;
    ready = false;
    worker = new Worker('./py-worker.js?v=20261224e', { type: 'module' });
    worker.onmessage = (e) => {
      const m = e.data || {};
      if (m.type === 'stdout') { log(m.text); return; }
      if (m.type === 'stderr') { log('[stderr] ' + m.text, 'err'); return; }
      if (m.type === 'boot_progress') { updateBootProgress(m.percent, m.detail); return; }
      if (m.type === 'ready') {
        ready = true;
        hideBootMask();
        setStatus(`本地 Python ${m.version} · pandas 就绪`, 'ok');
        log(`本地 Python ${m.version} + pandas 已就绪（零外网）`);
        if (game && mode !== 'over') {
          $('startBtn').disabled = false;
          $('stepBtn').disabled = false;
        }
        if (activeCode) {
          request('update', { code: activeCode }).then((r) => {
            if (r.ok) updateRunEditor(activeCode, r.version);
          });
        } else if (testEditor) {
          updateCode();
        }
        return;
      }
      if (m.type === 'init_error') {
        hideBootMask(m.error);
        setStatus('Python 加载失败：' + m.error, 'err');
        log('Python 加载失败：' + m.error, 'err');
        return;
      }
      const entry = pending.get(m.id);
      if (entry) {
        clearTimeout(entry.timer);
        pending.delete(m.id);
        entry.resolve(m);
      }
    };
    worker.onerror = (err) => {
      setStatus('Worker 异常：' + err.message, 'err');
    };
  }

  function request(type, payload, timeoutMs) {
    return new Promise((resolve, reject) => {
      const id = ++reqSeq;
      const timer = setTimeout(() => {
        pending.delete(id);
        log(`执行超时（>${((timeoutMs || 5000) / 1000)}s），疑似死循环：正在重启 Python 运行时`, 'warn');
        setStatus('检测到疑似死循环，已重启 Python', 'err');
        const code = activeCode;
        startWorker();
        if (code) {
          setTimeout(() => request('update', { code }).then((r) => {
            if (r.ok) setStatus('Python 已恢复', 'ok');
          }), 100);
        }
        reject(new Error('执行超时，疑似死循环'));
      }, timeoutMs || 5000);
      pending.set(id, { resolve, reject, timer });
      worker.postMessage(Object.assign({ type, id }, payload || {}));
    });
  }

  /* ---------- 编辑器与热更新 ---------- */
  function updateRunEditor(code, version) {
    runEditor.setValue(code);
    $('codeVersion').textContent = 'v' + version;
  }

  async function validateCode() {
    if (!ready) { setCodeMsg('Python 运行时尚未就绪', 'err'); return null; }
    const code = testEditor.getValue();
    try {
      const res = await request('validate', { code });
      if (res.ok) {
        testEditor.setDiagnostics([]);
        setCodeMsg(res.warning ? '校验通过（提示：' + res.warning + '）' : '校验通过，可以更新到运行区', res.warning ? 'warn' : '');
        return res;
      }
      if (res.line) testEditor.setDiagnostics([{ line: res.line, severity: 'error', message: res.error }]);
      setCodeMsg((res.line ? '第 ' + res.line + ' 行：' : '') + res.error, 'err');
      return res;
    } catch (err) {
      setCodeMsg(err.message, 'err');
      return null;
    }
  }

  async function updateCode() {
    const v = await validateCode();
    if (!v || !v.ok) return;
    try {
      const res = await request('update', { code: testEditor.getValue() });
      if (res.ok) {
        activeCode = testEditor.getValue();
        activeVersion = res.version;
        updateRunEditor(activeCode, activeVersion);
        setCodeMsg(`已热更新到运行区 v${activeVersion}（战局状态保留）`, '');
        log(`[热更新] 运行代码更新至 v${activeVersion}`);
      } else {
        setCodeMsg(res.error, 'err');
      }
    } catch (err) {
      setCodeMsg(err.message, 'err');
    }
  }

  /* ---------- Pixi 场景构建 ---------- */
  function mkText(text, x, y, size, color, bold, anchorX) {
    const t = new PIXI.Text({
      text: String(text),
      style: { fontFamily: 'Microsoft YaHei, Consolas, sans-serif', fontSize: size, fill: color, fontWeight: bold ? 'bold' : 'normal' }
    });
    t.x = x; t.y = y;
    if (anchorX !== undefined) t.anchor.set(anchorX, 0);
    return t;
  }

  const BELT = { x: 28, y: 306, cell: 32 };
  const SLOT = { x: 394, y: 320, w: 148, h: 38, gap: 52 };
  const ASM = { x: 222, y: 350, cell: 42, gap: 48 };
  const ARM_BASE = { x: 196, y: 308 };
  const GROUND_Y = 244;
  const SOLDIER_Y = 218;

  function buildScene() {
    const app = pixi;
    app.stage.removeChildren();
    const p = pal;
    const bg = new PIXI.Graphics();
    // 战场背景
    bg.rect(0, 0, 940, 256).fill(p.sky);
    bg.rect(0, 190, 940, 66).fill(p.ground);
    bg.rect(0, GROUND_Y, 940, 12).fill(p.gridLine);
    for (let x = 0; x < 940; x += 47) bg.moveTo(x, 190).lineTo(x + 20, GROUND_Y).stroke({ width: 1, color: p.gridLine });
    // 工厂区背景
    bg.rect(0, 256, 940, 234).fill(p.factory);
    bg.rect(0, 256, 940, 3).fill(p.divider);
    app.stage.addChild(bg);

    // 5 条向下滚动的传送带（画在格子层之下；顶部与格子齐平，底部露 12px 滚动边缘，
    // 顶端空间留给列号刻度）
    const beltBand = new PIXI.Graphics();
    app.stage.addChild(beltBand);

    const labels = new PIXI.Container();
    labels.addChild(mkText('我方城堡', 72, 90, 13, p.playerLabel, true, 0.5));
    labels.addChild(mkText('敌方城堡', 868, 90, 13, p.enemyLabel, true, 0.5));
    labels.addChild(mkText('物料传送带 5×5', 28, 260, 11, p.text, true));
    labels.addChild(mkText('坐标反馈（前3个）', 394, 260, 11, p.text, true));
    labels.addChild(mkText('机器手装配台', 204, 260, 11, p.text, true));
    labels.addChild(mkText('战况 / 图例', 792, 260, 11, p.text, true));

    // 传送带坐标刻度与 5×5 格子
    const grid = new PIXI.Graphics();
    for (let r = 0; r < 5; r++) {
      for (let c = 0; c < 5; c++) {
        grid.rect(BELT.x + c * BELT.cell + 1, BELT.y + r * BELT.cell + 1, BELT.cell - 4, BELT.cell - 4)
          .fill({ color: p.beltCell, alpha: 0.3 }).stroke({ width: 1, color: p.beltLine, alpha: 0.4 });
      }
    }
    for (let c = 1; c <= 5; c++) {
      labels.addChild(mkText('ABCDE'[c - 1], BELT.x + (c - 1) * BELT.cell + BELT.cell / 2 - 1, 278, 10, p.coord, true, 0.5));
    }
    for (let r = 1; r <= 5; r++) {
      labels.addChild(mkText(r, 18, BELT.y + (r - 1) * BELT.cell + 8, 11, p.coord, true));
    }
    // 反馈槽
    for (let i = 0; i < 3; i++) {
      grid.roundRect(SLOT.x, SLOT.y + i * SLOT.gap, SLOT.w, SLOT.h, 5).fill(p.slot).stroke({ width: 1, color: p.slotLine });
    }
    // 装配台底座与 3 槽（与传送带底部对齐）
    grid.roundRect(204, 298, 174, 168, 6).fill(p.asmBoard).stroke({ width: 1, color: p.asmLine });
    for (let i = 0; i < 3; i++) {
      grid.roundRect(ASM.x + i * ASM.gap, ASM.y, ASM.cell, ASM.cell, 5).fill(p.asmSlot).stroke({ width: 2, color: p.asmLine });
    }
    grid.roundRect(792, 298, 140, 168, 6).fill(p.asmBoard).stroke({ width: 1, color: p.asmLine });
    grid.circle(ARM_BASE.x, ARM_BASE.y, 8).fill(p.arm);
    app.stage.addChild(grid);
    app.stage.addChild(labels);

    // 城堡静态外形
    const castles = new PIXI.Graphics();
    for (const side of ['player', 'enemy']) {
      const cx = side === 'player' ? 72 : 868;
      const col = side === 'player' ? p.playerBody : p.enemyBody;
      castles.rect(cx - 34, 146, 68, GROUND_Y - 146).fill(side === 'player' ? p.playerCastle : p.enemyCastle)
        .stroke({ width: 2, color: col });
      for (let i = 0; i < 4; i++) {
        castles.rect(cx - 34 + i * 18, 136, 12, 12).fill(col);
      }
      castles.rect(cx - 9, 205, 18, 39).fill(p.hpBg).stroke({ width: 1, color: p.coord });
    }
    app.stage.addChild(castles);

    const dyn = new PIXI.Graphics();
    app.stage.addChild(dyn);

    // 动态文本对象池
    const textLayer = new PIXI.Container();
    app.stage.addChild(textLayer);
    const t = {};
    t.playerHp = mkText('', 72, 120, 12, p.playerLabel, true, 0.5);
    t.enemyHp = mkText('', 868, 120, 12, p.enemyLabel, true, 0.5);
    t.beltCells = [];
    t.beltQ = [];
    for (let r = 0; r < 5; r++) {
      t.beltCells[r] = [];
      t.beltQ[r] = [];
      for (let c = 0; c < 5; c++) {
        const bc = mkText('', BELT.x + c * BELT.cell + BELT.cell / 2 - 1, BELT.y + r * BELT.cell + 7, 15, p.text, true, 0.5);
        t.beltCells[r][c] = bc;
        textLayer.addChild(bc);
        const bq = mkText('', BELT.x + c * BELT.cell + BELT.cell - 8, BELT.y + r * BELT.cell + BELT.cell - 14, 9, 0x0b1120, true, 0.5);
        t.beltQ[r][c] = bq;
        textLayer.addChild(bq);
      }
    }
    t.slotTexts = [];
    for (let i = 0; i < 3; i++) {
      const st = mkText('', SLOT.x + 8, SLOT.y + i * SLOT.gap + 11, 12, p.muted, true);
      t.slotTexts.push(st); textLayer.addChild(st);
    }
    t.asmTexts = [];
    t.asmQ = [];
    for (let i = 0; i < 3; i++) {
      const at = mkText('', ASM.x + i * ASM.gap + ASM.cell / 2, ASM.y + 12, 15, p.subtle, true, 0.5);
      t.asmTexts.push(at); textLayer.addChild(at);
      const aq = mkText('', ASM.x + i * ASM.gap + ASM.cell - 7, ASM.y + ASM.cell - 14, 9, 0x0b1120, true, 0.5);
      t.asmQ.push(aq); textLayer.addChild(aq);
    }
    t.asmStats = mkText('', SLOT.x + 6, SLOT.y + 2 * SLOT.gap + SLOT.h + 8, 12, p.playerBody, true);
    t.infoLines = [];
    for (let i = 0; i < 8; i++) {
      const il = mkText('', 802, 310 + i * 19, 11.5, i === 0 ? p.divider : p.text, i === 0);
      t.infoLines.push(il); textLayer.addChild(il);
    }
    textLayer.addChild(t.playerHp, t.enemyHp, t.asmStats);
    // 城堡顶隐藏排队士兵计数（×N 文本，徽标图形在 render 动态绘制）
    t.hideCount = {
      player: mkText('', 86, 60, 12, p.playerLabel, true, 0),
      enemy: mkText('', 882, 60, 12, p.enemyLabel, true, 0)
    };
    textLayer.addChild(t.hideCount.player, t.hideCount.enemy);

    // 士兵显示池
    const soldiers = [];
    for (let i = 0; i < MAX_VISIBLE_PER_SIDE * 2; i++) {
      const c = new PIXI.Container();
      const g = new PIXI.Graphics();
      const label = mkText('', 0, 0, 10, p.text, true, 0.5);
      c.addChild(g, label);
      c.visible = false;
      textLayer.addChild(c);
      soldiers.push({ c, g, label });
    }

    ui = { dyn, t, soldiers, castles, beltBand };
  }

  // 5 条向下滚动的传送带条纹：相位由零件下移过渡驱动（只在传送带行下移时滚动）
  function drawBeltBand() {
    const g = ui.beltBand;
    if (!g) return;
    g.clear();
    const p = pal;
    const period = 12, stripeH = 5;
    const offset = beltStripeOffset % period;
    const y0 = BELT.y - 12, bandH = 5 * BELT.cell + 24;
    for (let c = 0; c < 5; c++) {
      const x = BELT.x + c * BELT.cell;
      g.roundRect(x, y0, BELT.cell - 2, bandH, 5).fill(p.beltBand);
      for (let y = y0 + 4 + offset - period; y < y0 + bandH - 4; y += period) {
        if (y + stripeH < y0 + 4 || y > y0 + bandH - 8) continue;
        g.rect(x + 3, y, BELT.cell - 8, stripeH).fill({ color: p.beltStripe, alpha: 0.9 });
      }
    }
  }

  function drawCastleBars(g) {
    for (const side of ['player', 'enemy']) {
      const cx = side === 'player' ? 72 : 868;
      const ratio = game.state.castleHp[side] / game.CONFIG.castleHp;
      g.rect(cx - 36, 110, 72, 7).fill(pal.hpBg);
      g.rect(cx - 36, 110, 72 * Math.max(0, ratio), 7).fill(side === 'player' ? pal.playerBody : pal.enemyBody);
    }
    ui.t.playerHp.text = 'HP ' + game.state.castleHp.player;
    ui.t.enemyHp.text = 'HP ' + game.state.castleHp.enemy;
  }

  const TYPE_COLORS = { A: '#df5d68', L: '#2389c3', S: '#1d9b73', N: '#94a3b8', T: '#a16207' };
  let liveInit = false, liveLastTs = 0;
  // 实时数据表：折叠组展开时每 200ms 同步一次 sheet 与 dataframe
  function ensureLiveTables() {
    if (liveInit) return;
    const sheetT = document.getElementById('sheetTable');
    const dfT = document.getElementById('dfTable');
    if (!sheetT || !dfT) return;
    let sh = '<colgroup><col style="width:12%">' + '<col style="width:17.6%">'.repeat(5) + '</colgroup>';
    sh += '<tr><th></th>' + ['A', 'B', 'C', 'D', 'E'].map(c => '<th>' + c + '</th>').join('') + '</tr>';
    for (let r = 1; r <= 5; r++) sh += '<tr><th>' + r + '</th>' + '<td></td>'.repeat(5) + '</tr>';
    sheetT.innerHTML = sh;
    let dh = '<colgroup><col style="width:16%"><col style="width:24%"><col style="width:16%"><col style="width:16%"><col style="width:28%"></colgroup>';
    dh += '<tr><th>序号</th><th>类型</th><th>行</th><th>列</th><th>品质</th></tr>';
    for (let i = 0; i < 25; i++) dh += '<tr><td>' + i + '</td><td></td><td></td><td></td><td></td></tr>';
    dfT.innerHTML = dh;
    liveInit = true;
  }
  function updateLiveTables(nowTs) {
    const det = document.getElementById('liveTables');
    if (!det || !det.open || !game) return;
    if (nowTs - liveLastTs < 200) return;
    liveLastTs = nowTs;
    ensureLiveTables();
    // 数据源：cycle 开始快照；机器手抓走零件时在 beginCollectAnim 里同步清格
    let sheet = liveSheet || game.sheetMatrix();
    let qual = liveQual || game.qualityMatrix();
    const sCells = document.getElementById('sheetTable').querySelectorAll('td');
    for (let r = 0; r < 5; r++) {
      for (let c = 0; c < 5; c++) {
        const td = sCells[r * 5 + c];
        const code = sheet[r][c];
        if (!code) { td.textContent = ''; td.style.color = ''; continue; }
        td.textContent = code + '·' + qual[r][c];
        td.style.color = TYPE_COLORS[code] || '';
      }
    }
    const rows = document.getElementById('dfTable').rows;
    for (let i = 0; i < 25; i++) {
      const r = Math.floor(i / 5), c = i % 5;
      const cells = rows[i + 1].cells;
      const code = sheet[r][c];
      cells[1].textContent = code;
      cells[1].style.color = code ? TYPE_COLORS[code] || '' : '';
      cells[2].textContent = r + 1;
      cells[3].textContent = c + 1;
      cells[4].textContent = qual[r][c];
    }
  }  function render() {
    if (!ui || !game || disposed) return;
    // 传送带下移过渡推进（随逻辑倍速缩放，保持与战斗节奏一致）
    const nowTs = performance.now();
    const rdt = Math.min(nowTs - lastRenderTs, 150);
    lastRenderTs = nowTs;
    if (beltShift.t < 1) beltShift.t = Math.min(1, beltShift.t + rdt * speed / 360);
    const ease = 1 - Math.pow(1 - beltShift.t, 3);
    // 条纹滚动增量 = 零件本帧下移距离：只在行下移过渡期间滚动，静止时停住
    const easeDelta = ease - lastBeltEase;
    if (easeDelta > 0) beltStripeOffset += easeDelta * BELT.cell;
    lastBeltEase = ease;
    const g = ui.dyn;
    updateLiveTables(nowTs);
    const t = ui.t;
    g.clear();
    drawBeltBand();
    drawCastleBars(g);

    // 传送带内容（动画期间显示学生代码看到的同一份快照，抓取落地时逐格清空）
    // 行下移过渡：零件从上一行位置平滑滑入，首行淡入
    const belt = mode === 'anim' && animBelt ? animBelt : game.beltMatrix();
    const shiftDy = -BELT.cell * (1 - ease);
    for (let r = 0; r < 5; r++) {
      for (let c = 0; c < 5; c++) {
        const cellData = belt[r][c] || { code: '', q: 0 };
        const ch = cellData.code;
        const col = PART_COLORS[ch] || 0xffffff;
        const cell = t.beltCells[r][c];
        cell.text = ch;
        cell.style.fill = ch ? (ch === 'T' ? 0xffffff : 0x0b1120) : pal.subtle;
        cell.y = BELT.y + r * BELT.cell + 7 + shiftDy;
        // 品质角标：右下角小数字，空格隐藏
        const qBadge = t.beltQ[r][c];
        qBadge.text = ch ? String(cellData.q) : '';
        qBadge.y = BELT.y + r * BELT.cell + BELT.cell - 14 + shiftDy;
        const a = r === 0 ? Math.max(0.12, ease) : 1;
        cell.alpha = a;
        qBadge.alpha = a;
        if (ch) g.roundRect(BELT.x + c * BELT.cell + 2, BELT.y + r * BELT.cell + 2 + shiftDy, BELT.cell - 6, BELT.cell - 6, 3).fill({ color: col, alpha: a });
      }
    }

    // 3 个坐标反馈槽
    for (let i = 0; i < 3; i++) {
      const s = feedbackSlots[i];
      if (!s) { t.slotTexts[i].text = `槽 ${i + 1}：等待`; t.slotTexts[i].style.fill = pal.subtle; continue; }
      if (s.ok) {
        t.slotTexts[i].text = `✓ (${s.r}, ${'ABCDE'[s.c - 1]}) ${s.code} 品${s.q !== undefined ? s.q : '?'} ${PART_NAMES[s.code]}`;
        t.slotTexts[i].style.fill = pal.ok;
        g.roundRect(SLOT.x + 1, SLOT.y + i * SLOT.gap + 1, 3, SLOT.h - 2, 2).fill(pal.ok);
      } else {
        t.slotTexts[i].text = `✗ ${s.r !== null ? '(' + s.r + ', ' + (s.c !== null ? 'ABCDE'[s.c - 1] : '?') + ')' : '无'} ${s.reason || ''}`;
        t.slotTexts[i].style.fill = pal.fail;
        g.roundRect(SLOT.x + 1, SLOT.y + i * SLOT.gap + 1, 3, SLOT.h - 2, 2).fill(pal.fail);
      }
    }

    // 装配台 3 槽（动画期间按机器手落地进度逐个填充；零件带品质角标）
    const asmParts = mode === 'anim' ? visualAsm : game.state.assembly.parts;
    for (let i = 0; i < 3; i++) {
      const part = asmParts[i] || null;
      const ch = part ? part.code : '';
      t.asmTexts[i].text = ch || '·';
      t.asmTexts[i].style.fill = ch ? (ch === 'T' ? 0xffffff : 0x0b1120) : pal.slotEmpty;
      t.asmQ[i].text = ch ? String(part.q) : '';
      if (ch) g.roundRect(ASM.x + i * ASM.gap + 3, ASM.y + 3, ASM.cell - 6, ASM.cell - 6, 4).fill(PART_COLORS[ch]);
    }
    const st = game.statsOfParts(asmParts, game.CONFIG);
    t.asmStats.text = asmJustBuilt
      ? `士兵 #${asmJustBuilt} 已出厂！`
      : `预览 A${st.atk} 暴击${Math.round(st.crit * 100)}% 间隔${st.interval}t`;

    // 右侧战况信息
    const e = game.elapsed();
    t.infoLines[0].text = `装配进度 ${asmParts.length} / 3`;
    t.infoLines[1].text = `我方士兵 ${game.state.playerArmy.length} 名`;
    t.infoLines[2].text = `敌方士兵 ${game.state.enemyArmy.length} 名`;
    t.infoLines[3].text = `累计造兵 ${game.state.stats.built}`;
    t.infoLines[4].text = `击杀 ${game.state.stats.kills} / 阵亡 ${game.state.stats.losses}`;
    t.infoLines[5].text = `逻辑用时 ${e.cycle}c ${e.tick}t`;
    t.infoLines[6].text = `暴击=${Math.round(game.CONFIG.critBase * 100)}%+${Math.round(game.CONFIG.critPerL * 100)}%L ×${game.CONFIG.critMul}`;
    t.infoLines[7].text = `间隔=max(${game.CONFIG.atkIntervalMin},${game.CONFIG.atkIntervalBase}-${game.CONFIG.atkIntervalPerS}S)`;

    // 士兵（渲染整条队列；超过出生点的多余士兵隐藏，由城堡顶徽标 ×N 计数）
    let idx = 0;
    for (const side of ['player', 'enemy']) {
      const startIdx = idx;
      const army = game.state[side === 'player' ? 'playerArmy' : 'enemyArmy'];
      const spawnX = side === 'player' ? game.CONFIG.playerSpawnX : game.CONFIG.enemySpawnX;
      const shown = army.slice(0, MAX_VISIBLE_PER_SIDE);
      for (let i = 0; i < shown.length && idx < ui.soldiers.length; i++) {
        const s = shown[i];
        // 隐藏阈值=城堡外沿（而非出生点）：城门口作战/排队的士兵要可见，只藏城堡身后与画面外的
        const beyondSpawn = side === 'player' ? s.x < game.CONFIG.playerCastleX - game.CONFIG.castleHalfW
                                              : s.x > game.CONFIG.enemyCastleX + game.CONFIG.castleHalfW;
        if (beyondSpawn || s.x < -20 || s.x > 960) continue; // 排到出生点之后（画面外）的不显示
        const slot = ui.soldiers[idx++];
        slot.c.visible = true;
        slot.c.x = s.x;
        slot.c.y = SOLDIER_Y;
        slot.g.clear();
        const body = side === 'player' ? pal.playerBody : pal.enemyBody;
        const edge = side === 'player' ? pal.playerEdge : pal.enemyEdge;
        slot.g.roundRect(-11, -28, 22, 26, 4).fill(body).stroke({ width: 1.5, color: edge });
        slot.g.rect(-4, -22, 8, 4).fill(pal.hpBg);
        slot.g.rect(-9, -2, 6, 5).fill(pal.armJoint);
        slot.g.rect(3, -2, 6, 5).fill(pal.armJoint);
        slot.g.rect(-13, -34, 26, 4).fill(pal.hpBg);
        slot.g.rect(-13, -34, 26 * Math.max(0, s.hp / s.maxHp), 4).fill(side === 'player' ? pal.hpPlayer : pal.hpEnemy);
        slot.label.text = i < 9 ? String(i + 1) : '';
        slot.label.y = -45;
        slot.label.style.fill = edge;
      }
      // 城堡顶：隐藏排队士兵徽标（小机器人 × N）
      const rendered = idx - startIdx;
      const hidden = Math.max(0, army.length - rendered);
      const cx = side === 'player' ? 72 : 868;
      const badgeBody = side === 'player' ? pal.playerBody : pal.enemyBody;
      const badgeText = t.hideCount[side];
      if (hidden > 0) {
        g.roundRect(cx - 11, 58, 22, 16, 3).fill(badgeBody);
        g.rect(cx - 6, 63, 4, 3).fill(0xffffff);
        g.rect(cx + 2, 63, 4, 3).fill(0xffffff);
        g.moveTo(cx, 58).lineTo(cx, 53).stroke({ width: 2, color: pal.armJoint });
        g.circle(cx, 51, 2).fill(pal.armJoint);
        badgeText.visible = true;
        badgeText.text = '×' + hidden;
      } else {
        badgeText.visible = false;
      }
    }
    for (; idx < ui.soldiers.length; idx++) ui.soldiers[idx].c.visible = false;

    // 机器手
    if (armAnim) {
      const p = Math.min(1, armAnim.t / armAnim.dur);
      const tipX = armAnim.from.x + (armAnim.to.x - armAnim.from.x) * p;
      const tipY = armAnim.from.y + (armAnim.to.y - armAnim.from.y) * p;
      g.moveTo(ARM_BASE.x, ARM_BASE.y).lineTo(tipX, tipY).stroke({ width: 5, color: pal.arm });
      g.moveTo(ARM_BASE.x, ARM_BASE.y).lineTo((ARM_BASE.x + tipX) / 2, (ARM_BASE.y + tipY) / 2 - 18)
        .lineTo(tipX, tipY).stroke({ width: 2, color: pal.armJoint });
      g.roundRect(tipX - 7, tipY - 7, 14, 14, 2)
        .fill(armAnim.color || PART_COLORS.N).stroke({ width: 2, color: pal.slot });
    } else {
      g.moveTo(ARM_BASE.x, ARM_BASE.y).lineTo(ARM_BASE.x - 26, ARM_BASE.y + 22).stroke({ width: 4, color: pal.armJoint });
    }

    // 打击火花
    for (let i = sparks.length - 1; i >= 0; i--) {
      const sp = sparks[i];
      sp.life -= 1;
      if (sp.life <= 0) { sparks.splice(i, 1); continue; }
      g.circle(sp.x, sp.y, (sp.big ? 3 : 2) + sp.life * 0.5).fill(sp.color);
    }
    clockEl.textContent = `cycle ${e.cycle}`;
  }

  /* ---------- 战斗节拍 ---------- */
  function addSparks(ev) {
    for (const st of ev.strikes) {
      const x = st.target === 'castle' ? (st.side === 'player' ? 868 - 34 : 72 + 34) : st.target.x;
      // 暴击：金色大火花；普通：橙色小火花
      sparks.push({ x, y: SOLDIER_Y - 16, life: st.crit ? 9 : 5, color: st.crit ? 0xffd24a : 0xd58b25, big: st.crit });
    }
    for (const d of ev.deaths) {
      sparks.push({ x: d.x, y: SOLDIER_Y - 16, life: 8, color: d.side === 'player' ? pal.playerBody : pal.fail, big: false });
    }
  }

  function finishGame() {
    mode = 'over';
    paused = false;
    nextStepPause = false; awaitingCycle = false; pendingCycle = null;
    beltShift = { t: 1 };
    $('resultTitle').textContent = game.state.winner === 'player' ? '我方胜利！' : '敌方攻破城堡';
    $('resultTitle').style.color = game.state.winner === 'player' ? 'var(--success)' : 'var(--danger)';
    const e = game.elapsed();
    $('resultClock').textContent = `用时 ${e.cycle} cycle ${e.tick} tick`;
    $('resultStats').textContent =
      `造兵 ${game.state.stats.built} · 击杀 ${game.state.stats.kills} · 阵亡 ${game.state.stats.losses} · 代码 v${activeVersion}`;
    overlay.classList.add('show');
    $('startBtn').disabled = true;
    $('stepBtn').disabled = true;
    syncBattleControls(false);
  }

  async function requestCycle() {
    if (mode === 'over' || cycleInFlight || !ready || awaitingCycle) return;
    cycleInFlight = true;
    awaitingCycle = true; // 本 cycle 战斗已结束，等待学生代码结果期间不推进 tick
    try {
      liveSheet = game.sheetMatrix();
      liveQual = game.qualityMatrix();
      const res = await request('run_cycle', {
        matrix: liveSheet,
        qmatrix: liveQual,
        cycle: game.state.cycle,
        maxCollect: game.CONFIG.maxCollect
      }, 5000);
      if (!res.ok) {
        log('[学生代码异常] ' + res.error, 'err');
        setStatus('学生代码运行异常，见输出区', 'err');
        pendingCycle = { err: true };
      } else {
        if (res.result.mutated && !dfWarnShown) {
          dfWarnShown = true;
          log('[提示] 检测到修改 df；df 是只读快照，修改不会影响传送带，请通过 collect.append((行, 列)) 拿取', 'warn');
        }
        pendingCycle = { err: false, result: res.result };
      }
    } catch (err) {
      log('[调度] ' + err.message, 'warn');
      pendingCycle = { err: true };
    } finally {
      cycleInFlight = false;
    }
    tryApplyCycle(); // 结果已到：动画若已放完立即应用，否则暂存到动画结束后
  }

  function tryApplyCycle() {
    if (!pendingCycle || cycleInFlight) return;
    // 机器手动画尚未放完时暂存等待，避免截断演出
    if (mode === 'anim' && animIndex < animSlots.length) return;
    const p = pendingCycle;
    pendingCycle = null;
    awaitingCycle = false;
    if (p.err) {
      mode = 'idle';
      paused = true;
      $('startBtn').textContent = '开始战斗';
      return;
    }
    const preAsm = game.state.assembly.parts.slice();
    animBelt = game.beltMatrix();
    beltShift = { t: 0 }; // 触发行下移过渡动画
    const { slots } = game.startCycle(p.result.collect);
    feedbackSlots = [null, null, null];
    animSlots = slots;
    animIndex = 0;
    animTimer = 0;
    slotStarted = false;
    armAnim = null;
    visualAsm = preAsm.slice();
    asmJustBuilt = null;
    if (slots.length === 0) {
      animBelt = null;
      visualAsm = game.state.assembly.parts.slice();
      mode = 'ticks';
      tickAccum = 0;
    } else {
      mode = 'anim';
      tickAccum = 0;
    }
    if (nextStepPause) { // 单步：跑完 cycle 与动画后暂停
      nextStepPause = false;
      paused = true;
      $('startBtn').textContent = '继续';
      mode = 'idle';
    }
  }

  function beginCollectAnim(i) {
    slotStarted = true;
    const slot = animSlots[i];
    if (!slot) { feedbackSlots[i] = null; return; }
    feedbackSlots[i] = slot;
    if (slot.ok) {
      // 装配台满 3：逻辑层 installPart 满槽即出兵并清空装配台，
      // 视觉同步轮转——机器手开始抓下一个零件时，装配台立刻清空换新机器人
      if (visualAsm.length >= 3) {
        visualAsm = [];
        asmJustBuilt = null;
      }
      // 机器手开始抓取时零件立即离开传送带（视觉上被抓住），落地时才出现在装配台
      if (animBelt && slot.r >= 1 && slot.r <= 5 && slot.c >= 1 && slot.c <= 5) {
        animBelt[slot.r - 1][slot.c - 1] = { code: '', q: 0 };
      }
      // 实时数据表与画面同步：机器手抓走零件的瞬间清空表格对应格（保持消失到下一 cycle 快照）
      if (liveSheet && slot.r >= 1 && slot.r <= 5 && slot.c >= 1 && slot.c <= 5) {
        liveSheet[slot.r - 1][slot.c - 1] = '';
        liveQual[slot.r - 1][slot.c - 1] = 0;
      }
      const from = { x: BELT.x + (slot.c - 1) * BELT.cell + BELT.cell / 2, y: BELT.y + (slot.r - 1) * BELT.cell + BELT.cell / 2 };
      const targetSlot = Math.min(2, visualAsm.length);
      const to = { x: ASM.x + targetSlot * ASM.gap + ASM.cell / 2, y: ASM.y + ASM.cell / 2 };
      armAnim = { from, to, r: slot.r, c: slot.c, code: slot.code, q: slot.q, t: 0, dur: SLOT_MS * 0.65, color: PART_COLORS[slot.code] };
    } else {
      armAnim = null;
    }
  }

  function finishArmAnim() {
    // 零件落地：装配台对应槽位填入零件（传送带格已在抓取开始时清空）
    if (visualAsm.length < 3) visualAsm.push({ code: armAnim.code, q: armAnim.q });
    if (visualAsm.length >= 3 && asmJustBuilt === null) {
      const built = animSlots.find(s => s.ok && s.spawnedId);
      if (built) asmJustBuilt = built.spawnedId;
    }
    armAnim = null;
  }

  function tickFrame(dtMs) {
    if (disposed || mode === 'idle' || mode === 'over' || paused) return;
    const scaled = dtMs * speed;
    if (mode === 'anim') {
      // 装配动画与战斗 tick 并行：上方的战斗画面保持连续运行
      animTimer += scaled;
      if (!slotStarted && animTimer >= SLOT_MS * 0.15 && animIndex < animSlots.length && !armAnim) {
        beginCollectAnim(animIndex);
      }
      if (armAnim) {
        armAnim.t += scaled;
        if (armAnim.t >= armAnim.dur) finishArmAnim();
      }
      // 机器手落地（或该槽无效无抓取动作）后才进入下一槽：
      // 防止大帧/高速档下 animTimer 跨槽覆盖未完成的抓取动画，导致零件提前填充
      if (animTimer >= SLOT_MS && !armAnim) {
        animTimer -= SLOT_MS;
        slotStarted = false;
        animIndex++;
        if (animIndex >= animSlots.length) {
          animBelt = null;
          visualAsm = game.state.assembly.parts.slice();
          asmJustBuilt = null;
          tryApplyCycle(); // 动画放完：学生代码结果若已预取到，立即无缝衔接下一 cycle
        }
      }
      advanceTicks(scaled);
      return;
    }
    if (mode === 'ticks') advanceTicks(scaled);
  }

  function advanceTicks(scaled) {
    // 本 cycle 战斗已结束（学生代码预取中）或单步等待时不再推进
    if (awaitingCycle || nextStepPause) return;
    tickAccum += scaled;
    while (tickAccum >= TICK_MS) {
      tickAccum -= TICK_MS;
      const ev = game.stepTick();
      addSparks(ev);
      if (game.state.over) { finishGame(); return; }
      if (game.state.tickInCycle === 0) {
        game.finishCycle();
        tickAccum = 0;
        if (stepOnce) {
          stepOnce = false;
          nextStepPause = true;
        }
        requestCycle(); // 立即预取下一 cycle 的学生代码，把 Pyodide 耗时藏进机器手动画
        return;
      }
    }
  }

  /* ---------- 重置与控制 ---------- */
  // 底部规则信息条：从当前局 CONFIG 动态读取，难度切换时自动更新
  function updateRuleBar() {
    const c = game.CONFIG;
    const w = c.partWeights;
    const pct = (v) => Math.round(v * 100) + '%';
    $('ruleBar').innerHTML =
      `<span class="meta-pill">1 Cycle = <b>20 Tick</b></span>` +
      `<span class="meta-pill">攻城系数 = <b>${c.castleDamageMul}</b></span>` +
      `<span class="meta-pill">EnemyPower = <b>${c.enemyPower}</b></span>` +
      `<span class="meta-pill">士兵 = <b>${c.soldierHp} HP</b></span>` +
      `<span class="meta-pill">品质系数 = <b>${(c.qualityCoeff * 100).toFixed(1)}%</b></span>` +
      `<span class="meta-pill">零件概率 <b>A ${pct(w.A)}</b> · <b>L ${pct(w.L)}</b> · <b>S ${pct(w.S)}</b> · <b>N ${pct(w.N)}</b> · <b>T ${pct(w.T)}</b> · 空 <b>${pct(w[''])}</b></span>`;
  }

  function resetGame(autoStart) {
    const seed = Number($('seedInput').value) || 2026;
    const diff = DIFFICULTIES[$('difficulty').value] || DIFFICULTIES.normal;
    game = RobotWarGame.createGame(Object.assign({ seed }, diff));
    feedbackSlots = [null, null, null];
    animSlots = []; animIndex = 0; animTimer = 0; slotStarted = false; armAnim = null;
    animBelt = null; visualAsm = []; asmJustBuilt = null;
    liveSheet = null; liveQual = null;
    tickAccum = 0; sparks = []; cycleInFlight = false; dfWarnShown = false;
    nextStepPause = false; awaitingCycle = false; pendingCycle = null;
    beltShift = { t: 1 };
    overlay.classList.remove('show');
    mode = autoStart ? 'anim' : 'idle';
    paused = !autoStart;
    stepOnce = false;
    $('startBtn').disabled = !ready;
    $('stepBtn').disabled = !ready;
    $('startBtn').textContent = autoStart ? '暂停' : '开始战斗';
    syncBattleControls(!!autoStart);
    updateRuleBar();
    render();
    if (autoStart) requestCycle();
  }

  // 战斗进行中：可「结束战斗」、难度锁定；结束/重置后恢复
  function syncBattleControls(inBattle) {
    $('endBtn').disabled = !inBattle;
    $('difficulty').disabled = !!inBattle;
  }

  function applyTheme(theme) {
    currentTheme = theme === 'dark' ? 'dark' : 'light';
    pal = PALETTES[currentTheme];
    document.documentElement.dataset.theme = currentTheme;
    $('themeText').textContent = currentTheme === 'light' ? '浅色模式' : '深色模式';
    $('themeIcon').textContent = currentTheme === 'light' ? '☼' : '☾';
    if (testEditor) testEditor.setTheme(currentTheme);
    if (runEditor) runEditor.setTheme(currentTheme);
    if (pixi) { buildScene(); render(); }
    try { localStorage.setItem('robotwarlab-theme', currentTheme); } catch (e) { /* 忽略隐私模式限制 */ }
  }

  async function initEditors() {
    testEditor = CodeEditor.createEditor($('testEditor'), { language: 'python', value: DEFAULT_CODE, theme: currentTheme });
    runEditor = CodeEditor.createEditor($('runEditor'), { language: 'python', value: '', theme: currentTheme, readOnly: true });
    $('validateBtn').addEventListener('click', validateCode);
    $('updateBtn').addEventListener('click', updateCode);
    $('resetCodeBtn').addEventListener('click', () => {
      testEditor.setValue(DEFAULT_CODE);
      testEditor.setDiagnostics([]);
      setCodeMsg('已恢复默认代码（需点击「更新到运行区」生效）', 'warn');
    });
    testEditor.view.dom.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); updateCode(); }
    });
  }

  async function init() {
    let saved = null;
    try { saved = localStorage.getItem('robotwarlab-theme'); } catch (e) { /* 忽略 */ }
    applyTheme(saved || 'light');
    $('themeToggle').addEventListener('click', () => {
      applyTheme(currentTheme === 'light' ? 'dark' : 'light');
    });
    await initEditors();
    startWorker();
    const app = new PIXI.Application();
    await app.init({ width: 940, height: 490, backgroundColor: pal.factory, antialias: true, resolution: Math.min(window.devicePixelRatio || 1, 2) });
    $('stage').appendChild(app.canvas);
    // 移动端：Pixi EventSystem 会写 touch-action:none 禁掉画布上的页面滚动，改为允许纵向滑动
    app.canvas.style.touchAction = 'pan-y';
    // 清晰度关键：让渲染缓冲区精确匹配显示区域的物理像素（CSS 宽 × DPR），
    // 消除非整数缩放导致的发虚；逻辑尺寸保持 940×490，节奏与布局不受影响
    const fitResolution = () => {
      const cssW = app.canvas.clientWidth || 940;
      const dpr = window.devicePixelRatio || 1;
      const res = Math.max(1, Math.min((cssW * dpr) / 940, 3));
      if (Math.abs(app.renderer.resolution - res) > 0.01) {
        app.renderer.resolution = res;
        app.renderer.resize(940, 490);
      }
    };
    fitResolution();
    window.addEventListener('resize', fitResolution);
    pixi = app;
    buildScene();
    resetGame(false);

    $('startBtn').addEventListener('click', () => {
      if (mode === 'over') return;
      if (mode === 'idle' || paused) {
        paused = false;
        if (mode === 'idle') {
          mode = 'anim';
          requestCycle();
        }
        $('startBtn').textContent = '暂停';
        syncBattleControls(true);
        setStatus('战斗中 · 逻辑时钟运行中', 'ok');
      } else {
        paused = true;
        $('startBtn').textContent = '继续';
        setStatus('已暂停', '');
      }
    });
    $('stepBtn').addEventListener('click', () => {
      if (!ready || mode === 'over') return;
      paused = false;
      stepOnce = true;
      if (mode === 'idle') { mode = 'anim'; requestCycle(); syncBattleControls(true); }
      $('startBtn').textContent = '暂停';
    });
    $('speedBtn').addEventListener('click', () => {
      const speeds = [1, 2, 4, 8, 16, 32, 64];
      speed = speeds[(speeds.indexOf(speed) + 1) % speeds.length] || 1;
      $('speedBtn').textContent = speed + '×';
    });
    $('endBtn').addEventListener('click', () => {
      if (mode === 'idle') return;
      resetGame(false);
      setStatus('战斗已结束 · 可修改难度或调整代码，点击「开始战斗」重新开局', '');
    });
    $('resetBtn').addEventListener('click', () => {
      resetGame(false);
      setStatus('战局已重置 · 默认暂停，点击「开始战斗」开局', '');
    });
    $('againBtn').addEventListener('click', () => {
      resetGame(false);
      setStatus('新战局已就绪 · 默认暂停，点击「开始战斗」开局', '');
    });
    $('difficulty').addEventListener('change', () => {
      // 立即按新难度重置战局，保证切换后的第一把就是新难度
      resetGame(false);
      setStatus('难度已切换 · 战局已按新难度重置，点击「开始战斗」开局', '');
    });

    // 逻辑节拍独立于渲染帧：后台标签页 rAF 被节流时仍可按真实时间推进
    let lastFrameMs = performance.now();
    const loopId = setInterval(() => {
      const now = performance.now();
      const dt = Math.min(now - lastFrameMs, 250);
      lastFrameMs = now;
      tickFrame(dt);
      render();
    }, 40);
    app.ticker.add(() => render());

    // 页面卸载时彻底清理，避免残留回调在 DOM 已销毁后访问空引用
    window.addEventListener('pagehide', () => {
      if (disposed) return;
      disposed = true;
      clearInterval(loopId);
      try { if (worker) worker.terminate(); } catch (e) { /* ignore */ }
      try { if (testEditor) testEditor.destroy(); } catch (e) { /* ignore */ }
      try { if (runEditor) runEditor.destroy(); } catch (e) { /* ignore */ }
      try { if (pixi) pixi.destroy(true, { children: true, texture: true }); } catch (e) { /* ignore */ }
    });
  }

  window.__rwDebug = () => ({
    mode, paused, stepOnce, speed, ready, cycleInFlight, activeVersion,
    animSlots: animSlots.map(s => s.ok ? (s.r + ',' + s.c + ':' + s.code) : '✗'), animIndex, animTimer, tickAccum,
    visualAsm: visualAsm.slice(), armAnim: armAnim ? { r: armAnim.r, c: armAnim.c, code: armAnim.code } : null,
    cycle: game && game.state.cycle, tick: game && game.state.tickInCycle,
    playerArmy: game && game.state.playerArmy.length, enemyArmy: game && game.state.enemyArmy.length,
    belt: game && game.beltMatrix(), uiReady: !!ui,
    lastCollect: game && game.state.lastCollect,
    stats: game && game.state.stats,
    clock: clockEl.textContent
  });

  init();
})();





