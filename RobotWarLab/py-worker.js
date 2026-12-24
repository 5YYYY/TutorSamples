/* RobotWarLab Pyodide Web Worker：本地离线加载 Python + pandas，执行学生的 on_cycle */
import { loadPyodide } from './vendor/pyodide/pyodide.mjs';

let pyodide = null;
let userNS = null;
let activeCode = '';
let activeVersion = 0;

const BOOTSTRAP = `
import json
import numpy as np
import pandas as pd

def _rw_make_df(matrix):
    return pd.DataFrame(matrix, index=range(1, 6), columns=['A', 'B', 'C', 'D', 'E'], dtype=object).fillna("")

def _rw_make_detail(matrix, qmatrix):
    rows = []
    idx = 0
    for r in range(5):
        for c in range(5):
            rows.append((idx, matrix[r][c], r + 1, c + 1, int(qmatrix[r][c])))
            idx += 1
    return pd.DataFrame(rows, columns=['序号', '类型', '行', '列', '品质'])

def _rw_extract_collect(collect, max_n):
    out = []
    for item in list(collect)[:max_n]:
        if isinstance(item, (list, tuple)) and len(item) == 2:
            r, c = item
            # 接受 Python int 与 numpy 整数（如 row["行"]），统一转成 Python int
            if isinstance(r, (int, np.integer)) and isinstance(c, (int, np.integer)) \\
                    and not isinstance(r, bool) and not isinstance(c, bool):
                out.append([int(r), int(c)])
                continue
        out.append(None)
    return out

def _rw_check_df(df):
    return df.index.tolist() == [1, 2, 3, 4, 5] and df.columns.tolist() == ['A', 'B', 'C', 'D', 'E']

def _rw_check_detail(df):
    return df.columns.tolist() == ['序号', '类型', '行', '列', '品质'] and df.index.tolist() == list(range(25))

def _rw_validate(code):
    ns = {'__name__': '__main__'}
    exec(compile(code, '<student>', 'exec'), ns)
    fn = ns.get('on_cycle')
    if not callable(fn):
        return json.dumps({'ok': False, 'error': '必须定义 on_cycle(sheet, dataframe, cycle, collect) 函数', 'line': 0})
    warning = ''
    matrix = [
        ['A', '', 'L', '', 'N'],
        ['', 'S', '', 'T', ''],
        ['L', '', '', 'A', ''],
        ['', 'N', 'S', '', ''],
        ['A', '', '', 'L', '']
    ]
    qmatrix = [
        [7, 0, 3, 0, 9],
        [0, 6, 0, 2, 0],
        [8, 0, 0, 5, 0],
        [0, 4, 7, 0, 0],
        [6, 0, 0, 8, 0]
    ]
    for c in range(1, 4):
        sheet = _rw_make_df(matrix)
        detail = _rw_make_detail(matrix, qmatrix)
        before_s, before_d = sheet.copy(deep=True), detail.copy(deep=True)
        collect = []
        fn(sheet, detail, c, collect)
        if (not _rw_check_df(sheet) or not _rw_check_detail(detail)) and not warning:
            warning = '检测到修改 sheet/dataframe 的索引或列名；两者都是只读快照，请只通过 collect 提交坐标'
        elif (not sheet.equals(before_s) or not detail.equals(before_d)) and not warning:
            warning = '检测到修改 sheet/dataframe；两者是只读快照，修改不会影响传送带，请通过 collect.append((行, 列)) 拿取'
        items = _rw_extract_collect(collect, 3)
        for it in items:
            if it is None:
                return json.dumps({'ok': False, 'error': 'collect 只能提交 (行, 列) 形式的整数坐标，例如 collect.append((2, 3))', 'line': 0})
        for it in items:
            if it is not None:
                r, c0 = it
                if 1 <= r <= 5 and 1 <= c0 <= 5:
                    matrix[r - 1][c0 - 1] = ''
    return json.dumps({'ok': True, 'warning': warning})

def _rw_update(code):
    global _rw_ns
    ns = {'__name__': '__main__'}
    exec(compile(code, '<student>', 'exec'), ns)
    if not callable(ns.get('on_cycle')):
        raise ValueError('必须定义 on_cycle(sheet, dataframe, cycle, collect) 函数')
    _rw_ns = ns

def _rw_run_cycle(matrix, qmatrix, cycle, max_n):
    sheet = _rw_make_df(matrix)
    detail = _rw_make_detail(matrix, qmatrix)
    before_s, before_d = sheet.copy(deep=True), detail.copy(deep=True)
    collect = []
    _rw_ns['sheet'] = sheet
    _rw_ns['dataframe'] = detail
    _rw_ns['cycle'] = cycle
    _rw_ns['collect'] = collect
    _rw_ns['on_cycle'](sheet, detail, cycle, collect)
    return json.dumps({
        'collect': _rw_extract_collect(collect, max_n),
        'mutated': (not sheet.equals(before_s)) or (not detail.equals(before_d)) or (not _rw_check_df(sheet)) or (not _rw_check_detail(detail))
    })
`;

function extractLine(errText) {
  const re = /File "<student>", line (\d+)/g;
  let m, last = 0;
  while ((m = re.exec(errText || '')) !== null) last = Number(m[1]);
  return last;
}

function friendlyError(errText) {
  const t = errText || '';
  if (/SyntaxError/.test(t)) return '语法错误：请检查缩进、冒号、括号或引号';
  if (/NameError/.test(t)) return '名称错误：使用了未定义的变量或函数名';
  if (/KeyError/.test(t)) return '键错误：sheet/dataframe 中不存在该行/列或列名，请检查拼写';
  if (/TypeError/.test(t)) return '类型错误：检查变量类型，collect 应提交 (行, 列) 整数坐标';
  if (/IndentationError/.test(t)) return '缩进错误：Python 用缩进表示代码块';
  return '运行时错误';
}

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
        whl:    { loaded: 0, total: 0, fallback: 9e6,   label: '数据包（pandas/numpy 等）', weight: 21 }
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
      pyodide.setStdout({ batched: (s) => self.postMessage({ type: 'stdout', text: s }) });
      pyodide.setStderr({ batched: (s) => self.postMessage({ type: 'stderr', text: s }) });
      await pyodide.loadPackage('pandas');
      pyodide.runPython(BOOTSTRAP);
      const ver = pyodide.runPython('import sys; sys.version.split()[0]');
      self.postMessage({ type: 'ready', version: ver });
    } catch (err) {
      self.postMessage({ type: 'init_error', error: String(err && err.message || err) });
    }
  })();
  return initPromise;
}

self.onmessage = async (e) => {
  const msg = e.data || {};
  if (msg.type === 'init') {
    await init();
    return;
  }
  if (!pyodide) {
    self.postMessage({ type: msg.type + '_result', id: msg.id, ok: false, error: 'Python 运行时尚未就绪' });
    return;
  }
  try {
    if (msg.type === 'validate') {
      pyodide.globals.set('_rw_code', msg.code);
      const raw = pyodide.runPython('_rw_validate(_rw_code)');
      const res = JSON.parse(raw);
      self.postMessage({ type: 'validate_result', id: msg.id, ...res });
    } else if (msg.type === 'update') {
      pyodide.globals.set('_rw_code', msg.code);
      pyodide.runPython('_rw_update(_rw_code)');
      activeCode = msg.code;
      activeVersion++;
      self.postMessage({ type: 'update_result', id: msg.id, ok: true, version: activeVersion });
    } else if (msg.type === 'run_cycle') {
      pyodide.globals.set('_rw_matrix', JSON.stringify(msg.matrix));
      pyodide.globals.set('_rw_qmatrix', JSON.stringify(msg.qmatrix || msg.matrix.map(row => row.map(() => 0))));
      const raw = pyodide.runPython('_rw_run_cycle(json.loads(_rw_matrix), json.loads(_rw_qmatrix), ' + Number(msg.cycle) + ', ' + Number(msg.maxCollect) + ')');
      self.postMessage({ type: 'cycle_result', id: msg.id, ok: true, result: JSON.parse(raw) });
    } else if (msg.type === 'get_active') {
      self.postMessage({ type: 'active_result', id: msg.id, code: activeCode, version: activeVersion });
    }
  } catch (err) {
    const text = String(err && err.message || err);
    self.postMessage({
      type: msg.type + '_result',
      id: msg.id,
      ok: false,
      error: friendlyError(text) + '\n' + text,
      line: extractLine(text)
    });
  }
};

init();
