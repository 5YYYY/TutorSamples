# AlgoViz · Python 算法可视化

面向高中信息技术教学的 Python 基础与算法可视化 Sample：学生代码零改动（`sys.settrace` 逐行采集执行帧），左侧只读代码面板高亮当前执行行，右侧画布同步可视化变量变化，支持单步 / 播放 / 变速回放。

## 运行

纯静态页面，本地起任意静态服务即可（Pyodide 运行时已内置在 `vendor/`，完全离线可用）：

```bash
cd Samples/AlgoViz
python -m http.server 8772 --bind 127.0.0.1
# 浏览器打开 http://127.0.0.1:8772/index.html
```

## 使用

1. 首次加载会显示进度遮罩（下载并初始化 Python 运行时，约 20MB，之后秒开）。
2. 左侧抽屉按「基础结构 / 查找 / 排序 / 递归 / 线性结构 / 树与图 / 竞赛进阶」分类选择知识点。
3. 「例程输入」区只允许修改数据（数组、数值等），代码逻辑不可改动；点击「应用输入并运行」重跑。
4. 播放控制：⟲ 重置 / ◀ 上一步 / ▶ 播放（空格）/ 单步（→），支持 0.5×–4× 变速，方向键可单步。

## 结构

```
AlgoViz/
├── index.html      # 页面骨架（课研 UI Lab v1.12 设计令牌）
├── algo-worker.js  # Pyodide Web Worker：fetch 进度拦截 + sys.settrace 帧采集
├── algorithms.js   # 知识点注册表（分类、展示代码、例程输入、渲染器绑定）
├── app.js          # 外壳：抽屉导航、播放器、渲染器、主题切换
└── vendor/         # pyodide（离线运行时）、code-editor（只读代码面板）
```

## 新增知识点

在 `algorithms.js` 对应分类的 `items` 中添加条目：`code`（含入口函数 `demo(data)` 的展示代码，逻辑不变）、`renderer`（画布渲染器名，在 `app.js` 的 `RENDERERS` 中实现）、`fields` + `makeData`（例程输入定义）。帧采集上限 6000 步，超出会提示减小输入规模。
