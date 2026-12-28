/* AlgoViz 知识点注册表：展示代码（只读）、渲染器名、例程输入字段、说明。
   约定：每个知识点定义入口函数 demo(data)，代码逻辑零改动（由 sys.settrace 采集帧）。 */
(function (root) {
  'use strict';

  const CATEGORIES = [
    {
      id: 'basics', name: '基础结构', icon: '🧱', items: [
        {
          id: 'branch', name: '分支选择', entry: 'demo', renderer: 'branch',
          desc: 'if / elif / else：条件为真走哪条路，一目了然',
          code: `def demo(score):
    # 分支选择：判断成绩等级
    if score >= 90:
        grade = "优秀"
    elif score >= 80:
        grade = "良好"
    elif score >= 60:
        grade = "及格"
    else:
        grade = "不及格"
    return grade`,
          fields: [
            { key: 'score', label: '成绩 score', type: 'number', value: 86, min: 0, max: 100 }
          ],
          makeData(v) { return v.score; }
        },
        {
          id: 'loop', name: '循环累加', entry: 'demo', renderer: 'accum',
          desc: 'for 循环：i 一步步走，total 一步步长',
          code: `def demo(n):
    # 循环求和：1+2+…+n
    total = 0
    for i in range(1, n + 1):
        total = total + i
    return total`,
          fields: [
            { key: 'n', label: '累加到 n', type: 'number', value: 5, min: 1, max: 20 }
          ],
          makeData(v) { return v.n; }
        },
        {
          id: 'list', name: '列表操作', entry: 'demo', renderer: 'listCells',
          desc: 'append 追加、pop 弹出、insert 插入，格子随代码变化',
          code: `def demo(nums):
    # 列表操作：追加、弹出与插入
    box = []
    for x in nums:
        box.append(x)
    top = box.pop()
    box.insert(0, top)
    return box`,
          fields: [
            { key: 'nums', label: '输入数字', type: 'numlist', value: '3, 7, 4, 8', minLen: 2, maxLen: 10 }
          ],
          makeData(v) { return v.nums; }
        },
        {
          id: 'tuple', name: '元组解包', entry: 'demo', renderer: 'tupleUnpack',
          desc: '元组打包后一次性解包给多个变量，且不可修改',
          code: `def demo(point):
    # 元组：打包与解包
    t = (point[0], point[1])
    x, y = t
    return x + y`,
          fields: [
            { key: 'point', label: '坐标 (x, y)', type: 'numlist', value: '3, 4', minLen: 2, maxLen: 2 }
          ],
          makeData(v) { return v.point; }
        },
        {
          id: 'dict', name: '字典键值', entry: 'demo', renderer: 'dictKv',
          desc: '键值对的增、改、查，键必须唯一',
          code: `def demo(name):
    # 字典操作：增、改、查
    scores = {"语文": 90}
    scores["数学"] = 95
    scores[name] = 88
    scores["语文"] = 92
    found = scores.get(name, 0)
    return scores`,
          fields: [
            { key: 'name', label: '科目名 name', type: 'text', value: '英语' }
          ],
          makeData(v) { return String(v.name); }
        },
        {
          id: 'set', name: '集合运算', entry: 'demo', renderer: 'setVenn',
          desc: '自动去重，add / discard，两个集合求交集',
          code: `def demo(items):
    # 集合：去重与交集
    s = set(items)
    s.add(9)
    s.discard(1)
    other = {2, 3, 7}
    common = s & other
    return common`,
          fields: [
            { key: 'items', label: '输入数字（可重复）', type: 'numlist', value: '1, 2, 2, 3, 5', minLen: 1, maxLen: 10 }
          ],
          makeData(v) { return v.items; }
        }
      ]
    },
    {
      id: 'search', name: '查找', icon: '🔍', items: [
        {
          id: 'linearSearch', name: '顺序查找', entry: 'demo', renderer: 'linearSearch',
          desc: '从头到尾逐个比对，最朴素的查找',
          code: `def demo(arr, target):
    # 顺序查找：逐个比对
    for i in range(len(arr)):
        if arr[i] == target:
            return i
    return -1`,
          fields: [
            { key: 'arr', label: '数据（任意顺序）', type: 'numlist', value: '7, 2, 9, 4, 5, 1, 8', minLen: 2, maxLen: 12 },
            { key: 'target', label: '要找的数 target', type: 'number', value: 5 }
          ],
          makeData(v) { return { __args__: [v.arr, v.target] }; }
        },
        {
          id: 'binarySearch', name: '二分查找', entry: 'demo', renderer: 'binarySearch',
          desc: '有序数组每次砍掉一半，log₂ 步锁定目标',
          code: `def demo(arr, target):
    # 二分查找：必须先有序
    arr = sorted(arr)
    left, right = 0, len(arr) - 1
    while left <= right:
        mid = (left + right) // 2
        if arr[mid] == target:
            return mid
        elif arr[mid] < target:
            left = mid + 1
        else:
            right = mid - 1
    return -1`,
          fields: [
            { key: 'arr', label: '数据（将自动排序）', type: 'numlist', value: '7, 2, 9, 4, 5, 1, 8', minLen: 2, maxLen: 12 },
            { key: 'target', label: '要找的数 target', type: 'number', value: 5 }
          ],
          makeData(v) { return { __args__: [v.arr, v.target] }; }
        }
      ], expandNote: null
    },
    {
      id: 'sort', name: '排序', icon: '📊', items: [
        {
          id: 'bubble', name: '冒泡排序', entry: 'demo', renderer: 'bars',
          desc: '相邻两两比较，大数往后“冒”',
          code: `def demo(arr):
    # 冒泡排序：相邻两两比较，大数往后冒
    n = len(arr)
    for i in range(n - 1):
        for j in range(n - 1 - i):
            if arr[j] > arr[j + 1]:
                arr[j], arr[j + 1] = arr[j + 1], arr[j]
    return arr`,
          fields: [
            { key: 'arr', label: '待排数组', type: 'numlist', value: '5, 3, 8, 1, 9, 2, 7', minLen: 2, maxLen: 16 }
          ],
          makeData(v) {
            return v.arr.map((x) => (typeof x === 'number' ? x : parseInt(x, 10)));
          }
        },
        {
          id: 'selectSort', name: '选择排序', entry: 'demo', renderer: 'selectBars',
          desc: '每轮从剩下里选出最小值，放到前面',
          code: `def demo(arr):
    # 选择排序：每轮选出最小值放到前面
    n = len(arr)
    for i in range(n - 1):
        min_idx = i
        for j in range(i + 1, n):
            if arr[j] < arr[min_idx]:
                min_idx = j
        arr[i], arr[min_idx] = arr[min_idx], arr[i]
    return arr`,
          fields: [
            { key: 'arr', label: '待排数组', type: 'numlist', value: '5, 3, 8, 1, 9, 2, 7', minLen: 2, maxLen: 12 }
          ],
          makeData(v) { return v.arr; }
        },
        {
          id: 'insertSort', name: '插入排序', entry: 'demo', renderer: 'insertBars',
          desc: '像摸扑克牌：把新牌插进已排好的部分',
          code: `def demo(arr):
    # 插入排序：把 key 插进前面已排好的部分
    for i in range(1, len(arr)):
        key = arr[i]
        j = i - 1
        while j >= 0 and arr[j] > key:
            arr[j + 1] = arr[j]
            j = j - 1
        arr[j + 1] = key
    return arr`,
          fields: [
            { key: 'arr', label: '待排数组', type: 'numlist', value: '5, 3, 8, 1, 9, 2, 7', minLen: 2, maxLen: 12 }
          ],
          makeData(v) { return v.arr; }
        },
        {
          id: 'mergeSort', name: '归并排序', entry: 'demo', renderer: 'mergeViz',
          desc: '拆成两半分别排好，再按序合并（递归）',
          code: `def demo(arr):
    # 归并排序：拆成两半，分别排好再合并
    if len(arr) <= 1:
        return arr
    mid = len(arr) // 2
    left = demo(arr[:mid])
    right = demo(arr[mid:])
    merged = []
    i = j = 0
    while i < len(left) and j < len(right):
        if left[i] <= right[j]:
            merged.append(left[i])
            i = i + 1
        else:
            merged.append(right[j])
            j = j + 1
    while i < len(left):
        merged.append(left[i])
        i = i + 1
    while j < len(right):
        merged.append(right[j])
        j = j + 1
    return merged`,
          fields: [
            { key: 'arr', label: '待排数组', type: 'numlist', value: '5, 2, 8, 1, 9, 3', minLen: 2, maxLen: 8 }
          ],
          makeData(v) { return v.arr; }
        },
        {
          id: 'quickSort', name: '快速排序', entry: 'demo', renderer: 'quickViz',
          desc: '选基准分区：小的进左桶，大的进右桶（递归）',
          code: `def demo(arr):
    # 快速排序：以最后一个元素为基准分区
    if len(arr) <= 1:
        return arr
    pivot = arr[-1]
    left = []
    right = []
    for x in arr[:-1]:
        if x < pivot:
            left.append(x)
        else:
            right.append(x)
    return demo(left) + [pivot] + demo(right)`,
          fields: [
            { key: 'arr', label: '待排数组', type: 'numlist', value: '5, 2, 8, 1, 9, 3, 7', minLen: 2, maxLen: 10 }
          ],
          makeData(v) { return v.arr; }
        }
      ]
    },
    {
      id: 'recursion', name: '递归', icon: '🌀', items: [
        {
          id: 'hanoi', name: '汉诺塔', entry: 'demo', renderer: 'hanoi',
          desc: '递归经典：n 个盘从 A 借 B 移到 C',
          code: `def demo(n):
    # 汉诺塔：把 n 个盘从 A 移到 C
    moves = []
    def hanoi(k, src, aux, dst):
        if k == 0:
            return
        hanoi(k - 1, src, dst, aux)
        moves.append((src, dst))
        hanoi(k - 1, aux, src, dst)
    hanoi(n, "A", "B", "C")
    return moves`,
          fields: [
            { key: 'n', label: '盘数 n', type: 'number', value: 3, min: 1, max: 4 }
          ],
          makeData(v) { return v.n; }
        },
        {
          id: 'fib', name: '斐波那契调用树', entry: 'demo', renderer: 'fibTree',
          desc: 'fib(5) 的全部 15 次调用，看递归怎么展开',
          code: `def demo(n):
    # 斐波那契：递归调用 fib(n)
    def fib(k):
        if k <= 2:
            return 1
        return fib(k - 1) + fib(k - 2)
    return fib(n)`,
          fields: [
            { key: 'n', label: 'n', type: 'number', value: 5, min: 2, max: 5 }
          ],
          makeData(v) { return v.n; }
        },
        {
          id: 'treePre', name: '二叉树遍历（前序）', entry: 'demo', renderer: 'treeWalk', order: 'pre',
          desc: '前序遍历：根 → 左子树 → 右子树',
          code: `def demo():
    # 二叉树：前序遍历（根 → 左 → 右）
    tree = {"v": 5, "l": {"v": 3, "l": {"v": 2, "l": {"v": 1, "l": None, "r": None}, "r": None},
                          "r": {"v": 4, "l": None, "r": None}},
            "r": {"v": 8, "l": {"v": 7, "l": {"v": 6, "l": None, "r": None}, "r": None},
                  "r": {"v": 9, "l": None, "r": None}}}
    order = []
    def walk(t):
        if t is None:
            return
        order.append(t["v"])
        walk(t["l"])
        walk(t["r"])
    walk(tree)
    return order`,
          fields: [],
          makeData() { return null; }
        },
        {
          id: 'treeIn', name: '二叉树遍历（中序）', entry: 'demo', renderer: 'treeWalk', order: 'in',
          desc: '中序遍历：左子树 → 根 → 右子树',
          code: `def demo():
    # 二叉树：中序遍历（左 → 根 → 右）
    tree = {"v": 5, "l": {"v": 3, "l": {"v": 2, "l": {"v": 1, "l": None, "r": None}, "r": None},
                          "r": {"v": 4, "l": None, "r": None}},
            "r": {"v": 8, "l": {"v": 7, "l": {"v": 6, "l": None, "r": None}, "r": None},
                  "r": {"v": 9, "l": None, "r": None}}}
    order = []
    def walk(t):
        if t is None:
            return
        walk(t["l"])
        order.append(t["v"])
        walk(t["r"])
    walk(tree)
    return order`,
          fields: [],
          makeData() { return null; }
        },
        {
          id: 'treePost', name: '二叉树遍历（后序）', entry: 'demo', renderer: 'treeWalk', order: 'post',
          desc: '后序遍历：左子树 → 右子树 → 根',
          code: `def demo():
    # 二叉树：后序遍历（左 → 右 → 根）
    tree = {"v": 5, "l": {"v": 3, "l": {"v": 2, "l": {"v": 1, "l": None, "r": None}, "r": None},
                          "r": {"v": 4, "l": None, "r": None}},
            "r": {"v": 8, "l": {"v": 7, "l": {"v": 6, "l": None, "r": None}, "r": None},
                  "r": {"v": 9, "l": None, "r": None}}}
    order = []
    def walk(t):
        if t is None:
            return
        walk(t["l"])
        walk(t["r"])
        order.append(t["v"])
    walk(tree)
    return order`,
          fields: [],
          makeData() { return null; }
        }
      ], expandNote: null
    },
    {
      id: 'struct', name: '线性结构', icon: '🔗', items: [
        {
          id: 'stack', name: '栈', entry: 'demo', renderer: 'stackViz',
          desc: '后进先出：append 入栈、pop 从栈顶弹出',
          code: `def demo(ops):
    # 栈：后进先出 LIFO
    stack = []
    for op in ops:
        if op > 0:
            stack.append(op)
        elif stack:
            stack.pop()
    return stack`,
          fields: [
            { key: 'ops', label: '操作序列（正=入栈，负=出栈）', type: 'numlist', value: '1, 2, -1, 3, 4, -1', minLen: 1, maxLen: 14 }
          ],
          makeData(v) { return v.ops; }
        },
        {
          id: 'heap', name: '堆', entry: 'demo', renderer: 'heapViz',
          desc: '一维数组上的最小堆（等价于 heapq）：入堆上浮、出堆下沉，堆顶永远最小',
          code: `def demo(ops):
    # 最小堆：正数=入堆，负数=出堆（等价于 heapq.heappush / heappop）
    h = []
    for op in ops:
        if op > 0:
            h.append(op)
            i = len(h) - 1
            while i > 0:
                parent = (i - 1) // 2
                if h[i] < h[parent]:
                    h[i], h[parent] = h[parent], h[i]
                    i = parent
                else:
                    break
        elif h:
            h[0], h[-1] = h[-1], h[0]
            out = h.pop()
            i = 0
            while True:
                small = i
                left = 2 * i + 1
                right = 2 * i + 2
                if left < len(h) and h[left] < h[small]:
                    small = left
                if right < len(h) and h[right] < h[small]:
                    small = right
                if small == i:
                    break
                h[i], h[small] = h[small], h[i]
                i = small
    return h`,
          fields: [
            { key: 'ops', label: '操作序列（正=入堆，负=出堆）', type: 'numlist', value: '5, 3, 8, 1, 9, 2, -1, 4, -1', minLen: 1, maxLen: 14 }
          ],
          makeData(v) { return v.ops; }
        },
        {
          id: 'queue', name: '队列', entry: 'demo', renderer: 'queueViz',
          desc: '先进先出：队尾入队、队首出队',
          code: `def demo(ops):
    # 队列：先进先出 FIFO
    queue = []
    for op in ops:
        if op > 0:
            queue.append(op)
        elif queue:
            queue.pop(0)
    return queue`,
          fields: [
            { key: 'ops', label: '操作序列（正=入队，负=出队）', type: 'numlist', value: '1, 2, 3, -1, 4', minLen: 1, maxLen: 14 }
          ],
          makeData(v) { return v.ops; }
        },
        {
          id: 'linklist', name: '链表', entry: 'demo', renderer: 'linkViz',
          desc: '节点 + next 指针：头插、尾插、查找、删除全流程，看 cur/prev 指针怎么走',
          code: `def demo(ops):
    # 链表：节点 + next 指针
    head = None
    for op, v in ops:
        if op == "头插":
            head = {"val": v, "next": head}
        elif op == "尾插":
            if head is None:
                head = {"val": v, "next": None}
            else:
                cur = head
                while cur["next"] is not None:
                    cur = cur["next"]
                cur["next"] = {"val": v, "next": None}
        elif op == "查找":
            cur = head
            while cur is not None and cur["val"] != v:
                cur = cur["next"]
        elif op == "删除":
            prev, cur = None, head
            while cur is not None and cur["val"] != v:
                prev, cur = cur, cur["next"]
            if cur is not None:
                if prev is None:
                    head = cur["next"]
                else:
                    prev["next"] = cur["next"]
    return head`,
          fields: [
            { key: 'ops', label: '操作序列（头插/尾插/查找/删除 + 值）', type: 'oplist', value: '头插 3, 头插 7, 尾插 4, 查找 7, 尾插 9, 删除 3, 查找 5', minLen: 1, maxLen: 12 }
          ],
          makeData(v) { return v.ops; }
        },
        {
          id: 'dll', name: '双向链表', entry: 'demo', renderer: 'dllViz',
          desc: '节点带 prev 和 next：正走反走都行，删除直接改 prev 指针',
          code: `def demo(ops):
    # 双向链表：节点有 prev 和 next 两个指针
    head = None
    for op, v in ops:
        if op == "头插":
            node = {"val": v, "prev": None, "next": head}
            if head is not None:
                head["prev"] = node
            head = node
        elif op == "尾插":
            if head is None:
                head = {"val": v, "prev": None, "next": None}
            else:
                cur = head
                while cur["next"] is not None:
                    cur = cur["next"]
                cur["next"] = {"val": v, "prev": cur, "next": None}
        elif op == "查找":
            cur = head
            while cur is not None and cur["val"] != v:
                cur = cur["next"]
        elif op == "反遍":
            if head is not None:
                cur = head
                while cur["next"] is not None:
                    cur = cur["next"]
                while cur is not None:
                    cur = cur["prev"]
        elif op == "删除":
            cur = head
            while cur is not None and cur["val"] != v:
                cur = cur["next"]
            if cur is not None:
                if cur["prev"] is None:
                    head = cur["next"]
                else:
                    cur["prev"]["next"] = cur["next"]
                if cur["next"] is not None:
                    cur["next"]["prev"] = cur["prev"]
    return head`,
          fields: [
            { key: 'ops', label: '操作序列（头插/尾插/查找/反遍/删除 + 值）', type: 'oplist', value: '头插 3, 头插 7, 尾插 4, 尾插 9, 查找 4, 反遍, 删除 7, 查找 5', minLen: 1, maxLen: 12 }
          ],
          makeData(v) { return v.ops; }
        },
        {
          id: 'ringbuf', name: '环形缓存', entry: 'demo', renderer: 'ringViz',
          desc: '固定容量数组 + head/tail 指针，% cap 取模回绕，满了拒绝写入',
          code: `def demo(ops, cap):
    # 环形缓存：head 读指针，tail 写指针，% cap 回绕
    buf = [None] * cap
    head, tail, size = 0, 0, 0
    results = []
    for op, v in ops:
        if op == "写入":
            if size < cap:
                buf[tail] = v
                tail = (tail + 1) % cap
                size += 1
        elif op == "读取":
            if size > 0:
                results.append(buf[head])
                head = (head + 1) % cap
                size -= 1
    return results`,
          fields: [
            { key: 'cap', label: '容量 cap', type: 'number', value: '8' },
            { key: 'ops', label: '操作序列（写入 + 值 / 读取）', type: 'oplist', value: '写入 1, 写入 2, 写入 3, 读取, 读取, 写入 4, 写入 5, 写入 6, 写入 7, 读取, 写入 8, 写入 9', minLen: 1, maxLen: 20 }
          ],
          makeData(v) { return { __args__: [v.ops, v.cap] }; }
        }
      ], expandNote: null
    },
    {
      id: 'tree', name: '树与图', icon: '🌳', items: [
        {
          id: 'mazeBfs', name: 'BFS 迷宫寻路', entry: 'demo', renderer: 'mazeSearch',
          desc: '广度优先：队列逐层扩散，找最短路',
          code: `def demo(grid):
    # BFS：从左上角走到右下角，一层层扩散
    rows, cols = len(grid), len(grid[0])
    start, end = (0, 0), (rows - 1, cols - 1)
    queue = [start]
    visited = {start}
    prev = {}
    found = False
    while queue and not found:
        cur = queue.pop(0)
        if cur == end:
            found = True
            break
        r, c = cur
        for d in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            nxt = (r + d[0], c + d[1])
            if 0 <= nxt[0] < rows and 0 <= nxt[1] < cols and grid[nxt[0]][nxt[1]] == 0 and nxt not in visited:
                visited.add(nxt)
                prev[nxt] = cur
                queue.append(nxt)
    path = []
    node = end
    while node in prev:
        path.append(node)
        node = prev[node]
    return path`,
          fields: [
            { key: 'grid', label: '迷宫（0 通路 1 墙，行用 ; 分隔）', type: 'grid', value: '0 0 1 0 0; 0 1 0 1 0; 0 0 0 1 0; 0 1 0 0 0; 0 0 0 1 0' }
          ],
          makeData(v) { return v.grid; }
        },
        {
          id: 'mazeDfs', name: 'DFS 迷宫探路', entry: 'demo', renderer: 'mazeSearch',
          desc: '深度优先：栈一条路走到底再回头',
          code: `def demo(grid):
    # DFS：从左上角出发探路
    rows, cols = len(grid), len(grid[0])
    start, end = (0, 0), (rows - 1, cols - 1)
    stack = [start]
    visited = {start}
    prev = {}
    found = False
    while stack and not found:
        cur = stack.pop()
        if cur == end:
            found = True
            break
        r, c = cur
        for d in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            nxt = (r + d[0], c + d[1])
            if 0 <= nxt[0] < rows and 0 <= nxt[1] < cols and grid[nxt[0]][nxt[1]] == 0 and nxt not in visited:
                visited.add(nxt)
                prev[nxt] = cur
                stack.append(nxt)
    path = []
    node = end
    while node in prev:
        path.append(node)
        node = prev[node]
    if found:
        path.append(start)
        path.reverse()
    return path`,
          fields: [
            { key: 'grid', label: '迷宫（0 通路 1 墙，行用 ; 分隔）', type: 'grid', value: '0 0 1 0 0; 0 1 0 1 0; 0 0 0 1 0; 0 1 0 0 0; 0 0 0 1 0' }
          ],
          makeData(v) { return v.grid; }
        },
        {
          id: 'mazeDijkstra', name: 'Dijkstra 最短路', entry: 'demo', renderer: 'mazeSearchW', mode: 'dijkstra',
          desc: '每次从未确定的格子挑 dist 最小的，逐格松弛，dist 表越填越准',
          code: `def demo(grid):
    # Dijkstra：dist=999 当作还没走到（相当于 ∞）
    rows, cols = len(grid), len(grid[0])
    start, end = (0, 0), (rows - 1, cols - 1)
    dist = {}
    prev = {}
    done = set()
    for r in range(rows):
        for c in range(cols):
            dist[(r, c)] = 999
    dist[start] = 0
    while True:
        cur = None
        best = 999
        for cell in dist:
            if cell not in done and dist[cell] < best:
                best = dist[cell]
                cur = cell
        if cur is None or cur == end:
            break
        done.add(cur)
        r, c = cur
        for d in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            nxt = (r + d[0], c + d[1])
            if 0 <= nxt[0] < rows and 0 <= nxt[1] < cols and grid[nxt[0]][nxt[1]] == 0 and nxt not in done:
                new = dist[cur] + 1
                if new < dist[nxt]:
                    dist[nxt] = new
                    prev[nxt] = cur
    path = []
    node = end
    while node in prev:
        path.append(node)
        node = prev[node]
    path.append(start)
    path.reverse()
    return path`,
          fields: [
            { key: 'grid', label: '迷宫（0 通路 1 墙，行用 ; 分隔）', type: 'grid', value: '0 0 1 0 0; 0 1 0 1 0; 0 0 0 1 0; 0 1 0 0 0; 0 0 0 1 0' }
          ],
          makeData(v) { return v.grid; }
        },
        {
          id: 'mazeAstar', name: 'A* 寻路', entry: 'demo', renderer: 'mazeSearchW', mode: 'astar',
          desc: 'f = g + h（曼哈顿距离）：开放列表总挑 f 最小的，有方向感地扩散',
          code: `def demo(grid):
    # A*：g=起点到当前的真实步数，h=到终点的曼哈顿距离
    rows, cols = len(grid), len(grid[0])
    start, end = (0, 0), (rows - 1, cols - 1)
    g = {start: 0}
    open_ = {start}
    prev = {}
    while open_:
        cur = None
        best = 999
        for cell in open_:
            f = g[cell] + abs(cell[0] - end[0]) + abs(cell[1] - end[1])
            if f < best:
                best = f
                cur = cell
        if cur == end:
            break
        open_.discard(cur)
        r, c = cur
        for d in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            nxt = (r + d[0], c + d[1])
            if 0 <= nxt[0] < rows and 0 <= nxt[1] < cols and grid[nxt[0]][nxt[1]] == 0:
                new = g[cur] + 1
                if nxt not in g or new < g[nxt]:
                    g[nxt] = new
                    prev[nxt] = cur
                    open_.add(nxt)
    path = []
    node = end
    while node in prev:
        path.append(node)
        node = prev[node]
    path.append(start)
    path.reverse()
    return path`,
          fields: [
            { key: 'grid', label: '迷宫（0 通路 1 墙，行用 ; 分隔）', type: 'grid', value: '0 0 1 0 0; 0 1 0 1 0; 0 0 0 1 0; 0 1 0 0 0; 0 0 0 1 0' }
          ],
          makeData(v) { return v.grid; }
        }
      ], expandNote: null
    },
    {
      id: 'contest', name: '竞赛进阶', icon: '🏆', contest: true,
      items: [
        {
          id: 'lcs', name: '最长公共子序列 LCS', entry: 'demo', renderer: 'lcsViz',
          desc: 'DP 逐格填表：字符相等取斜对角 +1，否则取左/上的较大值，最后回溯找出 LCS',
          code: `def demo(a, b):
    # LCS：dp[i][j] = a 前 i 个与 b 前 j 个的 LCS 长度
    n, m = len(a), len(b)
    dp = [[0] * (m + 1) for _ in range(n + 1)]
    for i in range(1, n + 1):
        for j in range(1, m + 1):
            if a[i - 1] == b[j - 1]:
                dp[i][j] = dp[i - 1][j - 1] + 1
            else:
                dp[i][j] = max(dp[i - 1][j], dp[i][j - 1])
    # 回溯找出一个 LCS
    res = []
    i, j = n, m
    while i > 0 and j > 0:
        if a[i - 1] == b[j - 1]:
            res.append(a[i - 1])
            i -= 1
            j -= 1
        elif dp[i - 1][j] >= dp[i][j - 1]:
            i -= 1
        else:
            j -= 1
    res.reverse()
    return "".join(res)`,
          fields: [
            { key: 'a', label: '字符串 a', type: 'text', value: 'ABCBDAB' },
            { key: 'b', label: '字符串 b', type: 'text', value: 'BDCABA' }
          ],
          makeData(v) { return { __args__: [v.a, v.b] }; }
        },
        {
          id: 'knap01', name: '0/1 背包', entry: 'demo', renderer: 'knapViz',
          desc: 'DP 逐格填表：每件物品“不选”继承上一行，“选”看剩余容量，取较大值',
          code: `def demo(weights, values, cap):
    # 0/1 背包：dp[i][w] = 前 i 件物品、容量 w 的最大价值
    n = len(weights)
    dp = [[0] * (cap + 1) for _ in range(n + 1)]
    for i in range(1, n + 1):
        for w in range(cap + 1):
            dp[i][w] = dp[i - 1][w]
            if w >= weights[i - 1]:
                take = dp[i - 1][w - weights[i - 1]] + values[i - 1]
                if take > dp[i][w]:
                    dp[i][w] = take
    return dp[n][cap]`,
          fields: [
            { key: 'weights', label: '物品重量', type: 'numlist', value: '2, 3, 4, 5', minLen: 1, maxLen: 8 },
            { key: 'values', label: '物品价值', type: 'numlist', value: '3, 4, 5, 6', minLen: 1, maxLen: 8 },
            { key: 'cap', label: '背包容量', type: 'number', value: '8' }
          ],
          makeData(v) { return { __args__: [v.weights, v.values, v.cap] }; }
        },
        {
          id: 'kadane', name: 'Kadane 最大子数组', entry: 'demo', renderer: 'kadaneViz',
          desc: '一维扫一遍：cur 要么接上前面的，要么从当前元素重新开始，best 记录历史最大',
          code: `def demo(nums):
    # Kadane：cur = 以当前位置结尾的最大子数组和
    best = cur = nums[0]
    for k in range(1, len(nums)):
        x = nums[k]
        cur = max(x, cur + x)
        best = max(best, cur)
    return best`,
          fields: [
            { key: 'nums', label: '数列（可含负数）', type: 'numlist', value: '-2, 1, -3, 4, -1, 2, 1, -5, 4', minLen: 2, maxLen: 12 }
          ],
          makeData(v) { return v.nums; }
        },
        {
          id: 'kmp', name: 'KMP 字符串匹配', entry: 'demo', renderer: 'kmpViz',
          desc: '先建 next 表（最长相等前后缀），匹配时失配沿 next 回退、主串指针永不回退',
          code: `def demo(s, p):
    # KMP：next[i] = p[0..i] 的最长相等前后缀长度
    nxt = [0] * len(p)
    k = 0
    for i in range(1, len(p)):
        while k > 0 and p[i] != p[k]:
            k = nxt[k - 1]
        if p[i] == p[k]:
            k += 1
        nxt[i] = k
    # 匹配：失配时 j 沿 next 回退，i 永不回退
    j = 0
    hits = []
    for i in range(len(s)):
        while j > 0 and s[i] != p[j]:
            j = nxt[j - 1]
        if s[i] == p[j]:
            j += 1
        if j == len(p):
            hits.append(i - len(p) + 1)
            j = nxt[j - 1]
    return hits`,
          fields: [
            { key: 's', label: '主串 s', type: 'text', value: 'ABABABABCABAB' },
            { key: 'p', label: '模式串 p', type: 'text', value: 'ABABC' }
          ],
          makeData(v) { return { __args__: [v.s, v.p] }; }
        }
      ], expandNote: '信息学竞赛方向，内容建设中'
    }
  ];

  /* 渲染器与统计的行号标注辅助：从展示代码文本中按关键行定位（代码只读，行号稳定） */
  function lineOf(code, needle) {
    const lines = code.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].includes(needle)) return i + 1;
    }
    return -1;
  }

  root.ALGO_CATEGORIES = CATEGORIES;
  root.ALGO_LINE_OF = lineOf;
})(typeof window !== 'undefined' ? window : globalThis);
