# TutorSamples

高中信息技术互动教学示例集合，由 GitHub Pages 发布：**https://5YYYY.github.io/TutorSamples/**

## 目录

| 示例 | 说明 |
| --- | --- |
| [`RobotWarLab/`](https://5yyyy.github.io/TutorSamples/RobotWarLab/) | 机器士兵工厂：pandas 拣选规划 → 机器士兵对战推城堡 |
| [`WebPythonVisualization/`](https://5yyyy.github.io/TutorSamples/WebPythonVisualization/) | WebPythonTutor：浏览器内直接运行 Python 的可视化教学 |

## 本地预览

两个示例均依赖 Pyodide（WASM），需通过本地静态服务打开（不能 `file://`）：

```bash
python -m http.server 8770
```

然后访问 `http://127.0.0.1:8770/`。
