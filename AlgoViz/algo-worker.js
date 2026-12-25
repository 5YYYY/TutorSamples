/* AlgoViz Pyodide Web Worker：本地离线加载 Python，sys.settrace 逐行采集帧序列（学生代码零改动） */
import { loadPyodide } from './vendor/pyodide/pyodide.mjs';

let pyodide = null;
let initPromise = null;

function init() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    try {
      // 启动进度：拦截 fetch 追踪 pyodide 大资源下载字节，加权汇总为百分比上报主线程
      const bootBuckets = {
        wasm:   { loaded: 0, total: 0, fallback: 965e4, label: '运行时内核',            weight: 60 },
        stdlib: { loaded: 0, total: 0, fallback: 262e4, label: '标准库',                weight: 15 },
        lock:   { loaded: 0, total: 0, fallback: 124e3, label: '依赖清单',              weight: 2 },
        whl:    { loaded: 0, total: 0, fallback: 9e6,   label: '附加包',                weight: 21 }
      };
      function bootProgress() {
        let n = 2, detail = '';
        for (const b of Object.values(bootBuckets)) {
          const total = b.total || b.fallback;
          const frac = Math.min(1, b.loaded / total);
          n += frac * b.weight;
          if (frac < 1 && !detail) detail = b.label;
        }
        self.postMessage({ type: 'boot_progress', percent: Math.min(96, Math.round(n)), detail: detail || '加载运行时…' });
      }
      function interceptFetch() {
        const realFetch = self.fetch.bind(self);
        const kindOf = (u) => {
          const s = typeof u === 'string' ? u : (u instanceof URL ? u.href : (u && u.url) || '');
          if (!s.includes('pyodide')) return null;
          if (s.includes('pyodide.asm.wasm')) return 'wasm';
          if (s.includes('python_stdlib.zip')) return 'stdlib';
          if (s.includes('pyodide-lock.json')) return 'lock';
          if (s.includes('.whl')) return 'whl';
          return null;
        };
        self.fetch = async (input, init) => {
          const kind = kindOf(input);
          const res = await realFetch(input, init);
          if (!kind || !res.ok || !res.body) return res;
          const len = Number(res.headers.get('content-length') || 0);
          if (len > 0) bootBuckets[kind].total = len;
          const reader = res.body.getReader();
          const chunks = [];
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
            bootBuckets[kind].loaded += value.byteLength;
            bootProgress();
          }
          const headers = new Headers(res.headers);
          headers.delete('content-encoding');
          headers.delete('content-length');
          return new Response(new Blob(chunks), { status: res.status, statusText: res.statusText, headers });
        };
      }
      interceptFetch();
      const indexURL = new URL('./vendor/pyodide/', self.location.href).href;
      pyodide = await loadPyodide({ indexURL });
      self.postMessage({ type: 'ready' });
    } catch (err) {
      initPromise = null;
      self.postMessage({ type: 'init_error', error: String(err && err.message || err) });
    }
  })();
  return initPromise;
}

/* settrace 采集器：学生代码以 <user> 文件名编译，只追踪 <user> 的行事件 */
const TRACE_HELPER = `
import sys, json
from collections import deque

def _algo_safe(v, depth=0):
    if depth > 8:
        return str(v)
    if v is None or isinstance(v, (bool, int, float, str)):
        return v
    if isinstance(v, (list, tuple, deque)):
        return [_algo_safe(x, depth + 1) for x in v]
    if isinstance(v, (set, frozenset)):
        try:
            return sorted(v)
        except TypeError:
            return [_algo_safe(x, depth + 1) for x in v]
    if isinstance(v, dict):
        return {str(k): _algo_safe(x, depth + 1) for k, x in v.items()}
    return str(v)

def _algo_run(src, entry, data):
    state = {"frames": [], "prints": [], "result": None, "error": None}
    frames = state["frames"]
    LIMIT = 6000

    def snap(frame):
        loc = {}
        for k, val in list(frame.f_locals.items()):
            loc[k] = _algo_safe(val)
        return loc

    def tracer(frame, event, arg):
        if event == "call":
            if frame.f_code.co_filename != "<user>":
                return None
            frames.append({"line": frame.f_lineno, "fn": frame.f_code.co_name, "locals": snap(frame), "ev": "call", "ret": None})
            return tracer
        if event == "line":
            frames.append({"line": frame.f_lineno, "fn": frame.f_code.co_name, "locals": snap(frame), "ev": "line", "ret": None})
            if len(frames) > LIMIT:
                raise RuntimeError("步骤数超过上限（6000），请减小输入规模")
            return tracer
        if event == "return":
            frames.append({"line": frame.f_lineno, "fn": frame.f_code.co_name, "locals": snap(frame), "ev": "ret", "ret": _algo_safe(arg)})
            return tracer
        return tracer
    codeobj = compile(src, "<user>", "exec")
    ns = {"__name__": "__main__"}
    prev = sys.gettrace()
    sys.settrace(tracer)
    try:
        exec(codeobj, ns)
        fn = ns.get(entry)
        if fn is None:
            raise RuntimeError("未找到入口函数 " + entry + "，请检查代码")
        if isinstance(data, dict) and "__args__" in data:
            result = fn(*data["__args__"])
        elif data is None:
            result = fn()
        else:
            result = fn(data)
        state["result"] = _algo_safe(result)
    except Exception as exc:
        state["error"] = type(exc).__name__ + ": " + str(exc)
    finally:
        sys.settrace(prev)
    return state
`;

async function runAlgo(seq, src, entry, data) {
  await init();
  if (!pyodide) return;
  const prints = [];
  pyodide.setStdout({ batched: (s) => prints.push(s) });
  pyodide.globals.set('_src', src);
  pyodide.globals.set('_entry', entry);
  pyodide.globals.set('_data_json', JSON.stringify(data === undefined ? null : data));
  pyodide.setStdout({ batched: (s) => prints.push(s) });
  try {
    const stateJson = await pyodide.runPythonAsync(
      'import json\n_data = json.loads(_data_json)\n' + TRACE_HELPER +
      '\n_state = _algo_run(_src, _entry, _data)\njson.dumps(_state)'
    );
    const state = JSON.parse(stateJson);
    self.postMessage({
      type: 'result', seq,
      frames: state.frames, result: state.result,
      error: state.error, prints
    });
  } catch (err) {
    self.postMessage({ type: 'result', seq, frames: [], result: null, error: String(err && err.message || err), prints });
  }
}

self.onmessage = (m) => {
  const msg = m.data;
  if (msg.type === 'boot') { init(); return; }
  if (msg.type === 'run') { runAlgo(msg.seq, msg.src, msg.entry, msg.data); return; }
};
