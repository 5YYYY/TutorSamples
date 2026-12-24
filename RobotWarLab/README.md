# 机器士兵工厂（RobotWarLab）

面向高中信息技术 Python 教学的**纯本地、零外网**组合 Sample：学生写真实 Python + pandas 代码，从 5×5 物料传送带上挑零件装配机器士兵，造出的士兵自动向敌方城堡进攻并按先后顺序单挑。代码修改经校验后热更新到运行区，战局不重置。

方案设计见 `方案.md`。

## 打开方式（需本地 HTTP 服务）

```bash
cd Samples/RobotWarLab
python -m http.server 8770 --bind 127.0.0.1
# 浏览器打开 http://127.0.0.1:8770/index.html
```

Pyodide WASM/ESM 不能经 `file://` 直接加载，需本地静态服务；**运行时零外网、零后端**，所有依赖均在 `vendor/` 内。首次加载本地 Python + pandas 约需数秒。

## 学生代码契约

```python
# 全局变量区：可自由定义，跨 cycle 保留
count = 0

def on_cycle(sheet, dataframe, cycle, collect):
    # sheet：5×5 只读表格，行 1~5、列 A~E，每 cycle 刷新
    # dataframe：25 个格子的只读明细表（序号/类型/行/列/品质），序号 0~24 从左上到右下
    # collect：每 cycle 清空的坐标列表，最多提交 3 个坐标
    v = sheet.values
    for r in range(5):
        for c in range(5):
            if len(collect) >= 3:
                return
            if v[r][c] != "":
                collect.append((r + 1, c + 1))
```

- `sheet` 与 `dataframe` 均为只读快照，修改它们**不影响传送带**（运行时会给提示），用哪个都可以。
- `dataframe` 的 `行`/`列` 为 1 基整数，`row["坐标"]` 等价于 `(row["行"], row["列"])`，可直接 `collect.append(...)`。
- 零件品质：整数 0~10，正态 μ=5 σ=3 后截断；品质越高 A/L/S 增幅越大（每偏离基准 1 档 ±品质系数，默认 1%），品质越好的 T 削弱越少。品质显示在传送带与装配台格子的右下角标。
- `collect` 只接受前 3 个 `(行, 列)` 整数坐标，超出忽略；无效坐标、空格、同 cycle 重复抓取均判定失败，画面显示 `✗`，成功显示 `✓` 并播放机器手抓取安装动画。
- 每个士兵自带 3 个槽，装满即出厂；未装满的槽位进度跨 cycle 保留。
- 物料：`A` 攻击(攻击+10) / `L` 暴击(暴击率+20%，暴击 2.0× 伤害，攻城也吃暴击) / `S` 攻速(攻击频率-1 Tick) / `N` 普通(无效果) / `T` 废料(攻击-10，暴击率-20%，频率+1 Tick) / `""` 空。

## 界面与操作

- 左侧上下两个 CodeMirror 编辑器：**测试代码区**（可编辑）经「校验」→「更新到运行区」同步到只读**运行代码区**，热更新保留战局状态；`Ctrl/⌘ + Enter` 一键校验并更新。
- 右侧 PixiJS 2D 画面：上为双方城堡与队列交战，下为 5 条滚动传送带组成的 5×5 物料传送带、机器手装配台（贴传送带）、坐标反馈槽（装配台右侧）与战况面板。
- 主题：默认亮色（沿用 `Components/classroom-ui-lab-v1.11.html` 设计令牌），顶栏「浅色模式 / 深色模式」按钮可切换暗色，页面、双编辑器与 PixiJS 场景同步切换，选择保存在 `localStorage`。
- 控制：开始/暂停、单步 cycle、1×/2×/4× 倍速、重置战局、随机种子、敌方难度旋钮（轻松/标准/困难，重置后生效）。
- 逻辑时钟以 **cycle + tick** 计时，城堡 HP 归零时结算"用时 X cycle Y tick"。

## 文件结构

```text
RobotWarLab/
├── index.html            # 页面布局与样式
├── app.js                # 主线程：PixiJS 渲染、节拍调度、双编辑器热更新
├── game.js               # 纯规则内核（无渲染/无 Python 依赖，可在 Node 下测试）
├── py-worker.js          # Web Worker：本地 Pyodide + pandas，校验/更新/执行 on_cycle
├── 方案.md               # 完整设计方案与决策记录
├── README.md
└── vendor/               # 离线资产（pixi.min.js、code-editor.bundle.min.js、pyodide/）
```

## 依赖与许可

| 依赖 | 版本 | 许可 | 用途 |
|---|---|---|---|
| PixiJS | 8.22.0 | MIT | 2D WebGL 渲染 |
| CodeMirror 6（code-editor bundle） | 6.x | MIT | 双代码编辑器 |
| Pyodide + pandas | 3.14.2 + pandas 3.0.2 | MPL-2.0 / BSD-3-Clause | 浏览器内真 Python 与表格处理 |
