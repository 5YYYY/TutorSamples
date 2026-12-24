/* RobotWarLab 纯规则内核：无渲染、无 Python 依赖，可在浏览器与 Node 下运行。 */
(function (root) {
  'use strict';

  // 全部平衡性参数集中在此，便于后续实测调整
  const CONFIG = {
    cycleTicks: 20,
    castleHp: 10000,
    soldierHp: 100,
    beltRows: 5,
    beltCols: 5,
    slotsPerSoldier: 3,
    maxCollect: 3,
    unitSpan: 28,
    moveSpeed: 8,            // 每 tick 固定移动像素，双方一致
    fieldWidth: 940,
    fieldHeight: 470,
    playerCastleX: 72,
    enemyCastleX: 868,
    castleHalfW: 34,
    playerSpawnX: 132,
    enemySpawnX: 808,
    partWeights: { '': 0.55, A: 0.10, L: 0.10, S: 0.10, N: 0.10, T: 0.05 },
    beltTargetParts: 12,        // 传送带目标存量（25 格容量）：库存低于此值时首行生成概率自适应提高，避免被掏空；高于此值时回到基准概率
    // 敌方难度旋钮接口
    enemySpawnIntervalCycles: 3,
    enemyPower: 1,
    // 战力线性公式
    atkBase: 5, atkPerA: 10,
    critBase: 0.2, critPerL: 0.2, critMul: 2.0,
    atkIntervalBase: 6, atkIntervalPerS: 1, atkIntervalMin: 2,
    castleDamageMul: 10,         // 攻城伤害倍率（三个难度一致）：攻城伤害 = A × 系数
    // 零件品质：整数 0~10，正态 μ/σ 后截断；品质系数 = 每偏离基准 1 档的增幅百分比
    qualityMu: 5, qualitySigma: 3, qualityCoeff: 0.01
  };

  function makeRng(seed) {
    let s = (seed >>> 0) || 0x9e3779b9;
    return function () {
      s ^= s << 13; s >>>= 0;
      s ^= s >>> 17;
      s ^= s << 5; s >>>= 0;
      return s / 4294967296;
    };
  }

  function randomPart(rng, weights) {
    const r = rng();
    let acc = 0;
    for (const k of Object.keys(weights)) {
      acc += weights[k];
      if (r < acc) return k;
    }
    return '';
  }

  // 品质：正态 μ ± σ 后四舍五入并截断到 0~10 整数（Box-Muller，复用同一 rng 保证可复现）
  function rollQuality(rng, cfg) {
    const u1 = Math.max(rng(), 1e-12), u2 = rng();
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    const raw = cfg.qualityMu + cfg.qualitySigma * z;
    return Math.max(0, Math.min(10, Math.round(raw)));
  }

  // 品质倍率：好零件增幅 = 标准 × (1 + (q-μ)×系数)；废料削减 = 标准 × (1 - (q-μ)×系数)
  function qualityMul(q, cfg, isTrash) {
    const m = (q - cfg.qualityMu) * cfg.qualityCoeff;
    return isTrash ? 1 - m : 1 + m;
  }

  function statsOf(a, l, s, cfg) {
    const atk = Math.max(1, cfg.atkBase + cfg.atkPerA * a);
    const crit = Math.min(1, cfg.critBase + cfg.critPerL * l);
    const speed = Math.max(0, s);
    const interval = Math.max(cfg.atkIntervalMin, cfg.atkIntervalBase - cfg.atkIntervalPerS * speed);
    return { atk, crit, speed, interval, damage: atk };
  }

  // 按零件列表（{code,q}）累加三维计数（浮点），再算士兵属性——装配台预览与出兵共用
  function statsOfParts(cells, cfg) {
    let a = 0, l = 0, s = 0;
    for (const cell of cells || []) {
      if (!cell || !cell.code) continue;
      if (cell.code === 'A') a += qualityMul(cell.q, cfg, false);
      else if (cell.code === 'L') l += qualityMul(cell.q, cfg, false);
      else if (cell.code === 'S') s += qualityMul(cell.q, cfg, false);
      else if (cell.code === 'T') { const cut = qualityMul(cell.q, cfg, true); a -= cut; l -= cut; s -= cut; }
    }
    return statsOf(a, l, s, cfg);
  }

  function createGame(overrides) {
    const cfg = Object.assign({}, CONFIG, overrides || {});
    const state = {
      cfg,
      rng: makeRng(cfg.seed),
      cycle: 1,
      tickInCycle: 0,
      castleHp: { player: cfg.castleHp, enemy: cfg.castleHp },
      belt: [],
      assembly: { parts: [], a: 0, l: 0, s: 0 },
      playerArmy: [],
      enemyArmy: [],
      nextSoldierId: 1,
      over: false,
      winner: null,
      stats: { built: 0, enemyBuilt: 0, kills: 0, losses: 0, collected: 0, failed: 0 },
      lastCollect: []
    };

    reset();

    function genRow() {
      const stock = state.belt.reduce((n, row) => n + row.filter(cell => cell.code).length, 0);
      const boost = Math.max(0, Math.min(0.45, (cfg.beltTargetParts - stock) * 0.02));
      const emptyP = Math.max(0.08, Math.min(cfg.partWeights[''], cfg.partWeights[''] - boost));
      const nonEmptySum = 1 - cfg.partWeights[''];
      const scale = (1 - emptyP) / nonEmptySum;
      const weights = { '': emptyP };
      for (const k of Object.keys(cfg.partWeights)) {
        if (k !== '') weights[k] = cfg.partWeights[k] * scale;
      }
      const row = [];
      for (let c = 0; c < cfg.beltCols; c++) {
        const code = randomPart(state.rng, weights);
        row.push({ code, q: code ? rollQuality(state.rng, cfg) : 0 });
      }
      return row;
    }

    function reset(seed) {
      if (seed !== undefined) cfg.seed = seed;
      state.rng = makeRng(cfg.seed);
      state.cycle = 1;
      state.tickInCycle = 0;
      state.castleHp = { player: cfg.castleHp, enemy: cfg.castleHp };
      state.belt = [];
      for (let r = 0; r < cfg.beltRows; r++) state.belt.push(genRow());
      state.assembly = { parts: [], a: 0, l: 0, s: 0 };
      state.playerArmy = [];
      state.enemyArmy = [];
      state.nextSoldierId = 1;
      state.over = false;
      state.winner = null;
      state.stats = { built: 0, enemyBuilt: 0, kills: 0, losses: 0, collected: 0, failed: 0 };
      state.lastCollect = [];
      return state;
    }

    function spawnSoldier(side, a, l, s) {
      const st = statsOf(a, l, s, cfg);
      const soldier = {
        id: state.nextSoldierId++,
        side,
        x: side === 'player' ? cfg.playerSpawnX : cfg.enemySpawnX,
        hp: cfg.soldierHp,
        maxHp: cfg.soldierHp,
        a, l, s,
        atk: st.atk, crit: st.crit, speed: st.speed, interval: st.interval, damage: st.damage,
        cd: 0,
        target: null
      };
      if (side === 'player') {
        state.playerArmy.push(soldier);
        state.stats.built++;
      } else {
        state.enemyArmy.push(soldier);
        state.stats.enemyBuilt++;
      }
      return soldier;
    }

    function installPart(cell) {
      const a = state.assembly;
      a.parts.push({ code: cell.code, q: cell.q });
      if (cell.code === 'A') a.a += qualityMul(cell.q, cfg, false);
      else if (cell.code === 'L') a.l += qualityMul(cell.q, cfg, false);
      else if (cell.code === 'S') a.s += qualityMul(cell.q, cfg, false);
      else if (cell.code === 'T') { const cut = qualityMul(cell.q, cfg, true); a.a -= cut; a.l -= cut; a.s -= cut; }
      if (a.parts.length >= cfg.slotsPerSoldier) {
        const soldier = spawnSoldier('player', a.a, a.l, a.s);
        state.assembly = { parts: [], a: 0, l: 0, s: 0 };
        return soldier;
      }
      return null;
    }

    function applyCollect(collect) {
      const list = Array.isArray(collect) ? collect.slice(0, cfg.maxCollect) : [];
      const slots = [];
      const taken = new Set();
      for (let i = 0; i < list.length; i++) {
        const item = list[i];
        const r = item && Number.isInteger(item[0]) ? item[0] : null;
        const c = item && Number.isInteger(item[1]) ? item[1] : null;
        const key = r + ',' + c;
        let ok = false;
        let reason = '';
        let code = '';
        if (r === null || c === null) {
          reason = '坐标格式错误';
        } else if (r < 1 || r > cfg.beltRows || c < 1 || c > cfg.beltCols) {
          reason = '超出 1~5 范围';
        } else if (taken.has(key)) {
          reason = '同一 cycle 重复抓取';
        } else {
          const cell = state.belt[r - 1][c - 1];
          code = cell.code;
          if (!code) reason = '该格为空';
          else ok = true;
        }
        if (ok) {
          const cell = state.belt[r - 1][c - 1];
          taken.add(key);
          state.belt[r - 1][c - 1] = { code: '', q: 0 };
          state.stats.collected++;
          const spawned = installPart(cell);
          slots.push({ ok: true, r, c, code: cell.code, q: cell.q, spawnedId: spawned ? spawned.id : null });
        } else {
          state.stats.failed++;
          slots.push({ ok: false, r, c, reason });
        }
      }
      state.lastCollect = slots;
      return slots;
    }

    function enemySpawnIfDue() {
      // 第 1 cycle 必出兵，此后每 interval 个 cycle 出兵一次
      if (!((state.cycle - 1) % cfg.enemySpawnIntervalCycles === 0)) return null;
      const p = cfg.enemyPower; // 支持小数：敌兵零件随机上限 floor(rand × 2 × p)
      const a = Math.floor(state.rng() * 2 * p);
      const l = Math.floor(state.rng() * 2 * p);
      const s = Math.floor(state.rng() * 2 * p);
      return spawnSoldier('enemy', a, l, s);
    }

    function isContact(s, foe, dir) {
      // 真贴脸：两士兵中心距 ≤ unitSpan（近战不分迎面/背面，远处不误判）
      return Math.abs(foe.x - s.x) <= cfg.unitSpan + 0.001;
    }

    function attackPhase() {
      const strikes = [];
      const pairs = [
        { army: state.playerArmy, foeArmy: state.enemyArmy, dir: 1, castle: 'enemy', castleEdge: cfg.enemyCastleX - cfg.castleHalfW },
        { army: state.enemyArmy, foeArmy: state.playerArmy, dir: -1, castle: 'player', castleEdge: cfg.playerCastleX + cfg.castleHalfW }
      ];
      for (const pair of pairs) {
        const s = pair.army[0];
        if (!s) continue;
        const foe = pair.foeArmy[0];
        let target = null;
        if (s.target === 'castle') {
          target = 'castle';
        } else if (foe && isContact(s, foe, pair.dir)) {
          target = foe;
        } else if (pair.dir > 0 ? s.x + cfg.unitSpan / 2 >= pair.castleEdge - 1
                               : s.x - cfg.unitSpan / 2 <= pair.castleEdge + 1) {
          s.target = 'castle';
          target = 'castle';
        }
        if (!target) continue;
        s.cd += 1;
        if (s.cd < s.interval) continue;
        s.cd = 0;
        let dmg;
        let crit = false;
        crit = state.rng() < s.crit; // 攻城与对兵都掷暴击：暴击收益覆盖全部输出场景
        if (target === 'castle') {
          dmg = s.atk * cfg.castleDamageMul * (crit ? cfg.critMul : 1);
        } else {
          dmg = Math.max(1, Math.round(s.damage * (crit ? cfg.critMul : 1)));
        }
        strikes.push({ attacker: s, target, dmg, side: s.side, crit });
      }
      // 同时结算：允许同 tick 互杀
      for (const st of strikes) {
        if (st.target === 'castle') {
          state.castleHp[st.side === 'player' ? 'enemy' : 'player'] =
            Math.max(0, state.castleHp[st.side === 'player' ? 'enemy' : 'player'] - st.dmg);
        } else {
          st.target.hp = Math.max(0, st.target.hp - st.dmg);
        }
      }
      return strikes;
    }

    function cleanupDead() {
      const deaths = [];
      for (const side of ['player', 'enemy']) {
        const key = side === 'player' ? 'playerArmy' : 'enemyArmy';
        const alive = [];
        for (const s of state[key]) {
          if (s.hp <= 0) {
            deaths.push(s);
            if (side === 'player') state.stats.losses++;
            else state.stats.kills++;
          } else alive.push(s);
        }
        state[key] = alive;
      }
      return deaths;
    }

    function moveArmy(army, foeArmy, dir) {
      const castleEdge = dir > 0 ? cfg.enemyCastleX - cfg.castleHalfW - cfg.unitSpan / 2
                                 : cfg.playerCastleX + cfg.castleHalfW + cfg.unitSpan / 2;
      for (let i = 0; i < army.length; i++) {
        const s = army[i];
        if (s.target === 'castle') continue;
        const want = s.x + dir * cfg.moveSpeed;
        let limit = want;
        if (i === 0) {
          const foe = foeArmy[0];
          if (foe && isContact(s, foe, dir)) limit = s.x;
          else limit = dir > 0 ? Math.min(want, castleEdge) : Math.max(want, castleEdge);
        } else {
          const ahead = army[i - 1];
          limit = dir > 0 ? Math.min(want, ahead.x - cfg.unitSpan)
                          : Math.max(want, ahead.x + cfg.unitSpan);
        }
        s.x = limit;
      }
    }

    function checkVictory() {
      if (state.over) return;
      if (state.castleHp.enemy <= 0) {
        state.over = true; state.winner = 'player';
      } else if (state.castleHp.player <= 0) {
        state.over = true; state.winner = 'enemy';
      }
    }

    function stepTick() {
      if (state.over) return { strikes: [], deaths: [] };
      const strikes = attackPhase();
      const deaths = cleanupDead();
      if (!state.over) {
        moveArmy(state.playerArmy, state.enemyArmy, 1);
        moveArmy(state.enemyArmy, state.playerArmy, -1);
      }
      state.tickInCycle++;
      if (state.tickInCycle >= cfg.cycleTicks) {
        state.tickInCycle = 0;
        state.cycle++;
      }
      checkVictory();
      return { strikes, deaths };
    }

    function shiftBelt() {
      for (let r = cfg.beltRows - 1; r >= 1; r--) {
        state.belt[r] = state.belt[r - 1].slice();
      }
      state.belt[0] = genRow();
    }

    function startCycle(collect) {
      // 1) 学生函数已在本 cycle 起点被调用，此处处理 collect（安装在本 cycle 环节内完成）
      const slots = applyCollect(collect);
      // 2) 敌方按难度出兵
      const enemySpawned = enemySpawnIfDue();
      return { slots, enemySpawned };
    }

    function finishCycle() {
      shiftBelt();
    }

    function beltMatrix() {
      // 深拷贝的格子对象矩阵（{code,q}），供渲染与快照使用
      return state.belt.map(row => row.map(cell => ({ code: cell.code, q: cell.q })));
    }

    function sheetMatrix() {
      // 5×5 类型字符串矩阵：即学生侧 sheet 的数据源
      return state.belt.map(row => row.map(cell => cell.code));
    }

    function qualityMatrix() {
      // 5×5 品质数字矩阵（空格为 0）：与 sheetMatrix 一一对应
      return state.belt.map(row => row.map(cell => cell.q));
    }

    function elapsed() {
      return { cycle: state.cycle, tick: state.tickInCycle };
    }

    const api = {
      CONFIG: cfg, // 当前局生效配置（含难度覆盖），供 UI 动态读取
      createGame,
      statsOf,
      statsOfParts,
      qualityMul,
      rollQuality,
      makeRng,
      // 实例方法
      state,
      reset,
      spawnSoldier,
      installPart,
      applyCollect,
      enemySpawnIfDue,
      stepTick,
      shiftBelt,
      startCycle,
      finishCycle,
      beltMatrix,
      sheetMatrix,
      qualityMatrix,
      elapsed
    };
    return api;
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { CONFIG, createGame, statsOf, statsOfParts, qualityMul, rollQuality, makeRng };
  root.RobotWarGame = { CONFIG, createGame, statsOf, statsOfParts, qualityMul, rollQuality, makeRng };
})(typeof window !== 'undefined' ? window : globalThis);
