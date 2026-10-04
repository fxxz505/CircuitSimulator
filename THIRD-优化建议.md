# DLOW-CircuitSimulator 优化建议

本报告基于对 `src/`、`tests/` 和构建配置的只读审查，未修改任何代码。标注"实测"的条目，已用临时探针测试复现。

---

## 〇、建议执行顺序

1. **先修正确性 Bug（第一节）**。改动小、用户能直接感知。
2. **重写仿真核心（第二节 S1–S4）**：建网表索引、改为事件驱动传播、拆出每拍阶段。这一步同时解决性能、收敛和副作用三类问题。
3. **Canvas 按需重绘、建索引、减少阴影（第三节 C1–C3）**。
4. **改造历史快照和自动保存（第四节）**。
5. **按模块拆分 Canvas.vue / App.vue，补测试、Lint 和 PR CI（第五、六节）**。

---

## 一、功能 Bug（优先修）

| # | 位置 | 问题 | 修法 |
|---|------|------|------|
| B1 | Canvas.vue:1469-1477 | `V` 翻转分支不判断 Ctrl，且无条件 `return`，导致 **Ctrl+V 粘贴永远走不到** L1503 | 条件加 `&& !e.ctrlKey && !e.metaKey`；H/R/P 等快捷键同样处理 |
| B2 | Canvas.vue:1509-1519 / App.vue:961 | Ctrl+Z/Y 派发 `window` 事件 `undo`/`redo`，但 App 没有监听，**快捷键撤销无效** | 改为 `emit('undo')`，在 App 中绑定 `@undo/@redo`；同时支持 Ctrl+Shift+Z |
| B3 | App.vue:507-534 | 撤销/重做替换 components 后，没有调用 `updateCPUAndROMRefs` / `syncIdCounters` / autosave，调试面板仍指向旧对象 | 抽出 `restoreSnapshot()`，统一完成替换、同步和保存 |
| B4 | useAssembler.js:105, 249 | 标签被解析成 `{type:'imm', value:0}`，**所有跳转都跳到地址 0**（实测 `loop: JMP loop` 得到 0x7000） | 标识符返回 `{type:'label', name}`，查不到时报错 |
| B5 | useSimulation.js:861 | `(ir >> 12) & 0xFF` 最大只有 15，CALL/RET/PUSH 等 0x10-0x1F 扩展指令全是死代码；编码本身也与 STORE 冲突 | 重新设计扩展编码，例如 `0xF` 前缀加 `[11:8]` 子操作码 |
| B6 | useSimulation.js:881, 893 | 端口号用 `& 0x7F` 截断，EXT_RAM（0x80-0x82）和 IO_PORT（0x90）不可达 | 端口号保留完整 8 位，或把外设地址移到 0x00-0x7F |
| B7 | useSimulation.js:1596-1603 | CPU 的 `io_out_*` 从不清除，每次迭代都重复生效，**TIMER 永远不触发**、EXT_RAM 地址重复自增（实测） | 改为写事件队列，处理后清空 |
| B8 | useTruthTable.js:98-109 | 每行求值前不清零输入，**真值表结果错误**（实测 AND 门得到乱序结果）；CONST0/1 被当成变量；时序元件判断不完整 | 改用 `isMemory` 判断；在电路副本上求值 |
| B9 | useSimulation.js:1292 等 4 处 | clockSpeed=1 时 `floor(1/2)=0`，时钟恒为高电平 | 抽出 `clockLevel()`，保证 freq ≥ 1 |
| B10 | useSimulation.js:726-729 | SRAM32K 的 D7 与 CLK 共用 `inputs[22]` | 补齐第 26 个引脚 |
| B11 | Canvas.vue:1228 | 连线过程中 `hoveredPort` 不更新，目标端口不高亮、没有磁吸，临时线总是红色 | 在 isWiring 分支中更新 `hoveredPort` |
| B12 | Canvas.vue:3007 起 | 元件专属图形在 `ctx.restore()` 之后才绘制，**不跟随旋转/翻转**；`findComponentAt` 也没有考虑旋转 | 统一在已应用变换的坐标系中绘制，命中测试共用同一套变换 |
| B13 | Canvas.vue:58 | 模板中 `simulation.isSimulating` 不会自动解包，状态栏一直显示"运行" | 改为 `.value` |
| B14 | Canvas.vue:2269 | 主网格线起点没有对齐到 100，平移时主网格闪烁或消失 | `Math.ceil(startX/100)*100` |
| B15 | ComponentLibrary.vue:135 | 收藏数据 `JSON.parse` 没有 try/catch，数据损坏时**整个应用白屏** | 包上 try/catch，失败时回退为 `[]` |
| B16 | useCPU.js:222 | 缺少 `function` 关键字，存在语法错误（目前未被引用） | 删除或合并到 executeOneInstruction |

---

## 二、仿真引擎（useSimulation.js）

**S1 信号传播复杂度为 O(迭代 × 连线 × 元件)【高】**
- 每根连线都通过 `components.value.find()` 在 Proxy 上线性查找元件。
- 实测：200 个门约 145ms，500 个约 733ms，2000 个约 10.9s。
- 修法：拓扑变化时一次性构建 `byId: Map`、fan-in 和 fan-out 表，仿真时只读缓存（用版本号判断失效）。

**S2 固定 10 次迭代，深层电路不收敛【高】**
- 实测 14 级 BUFFER 链要调用 2 次 simulate 才能得到正确输出。
- 环形振荡器在第 10 次迭代时停在任意状态，没有任何提示。
- 修法：改为事件驱动，维护脏元件队列，只把输出发生变化的元件的下游入队。设一个事件上限（如 50 × 元件数），超过即判定为振荡并上报。

**S3 每拍副作用写在收敛循环里【高】**
- PWM 计数器每次 simulate 加 3，SCOPE 和 CLOCKDIVIDER 的波形历史每次迭代都 push 一次。
- DLATCH、自定义元件等无条件设置 `changed = true`，迫使循环跑满 10 次。
- 修法：拆成三个阶段：组合逻辑收敛 → 每拍处理一次（边沿采样、计数、采样波形）→ 再收敛一次。

**S4 去掉热循环中的 Vue 响应式开销【中】**
- 元件对象用 `markRaw`，components 改为 `shallowRef`。
- 每拍结束时执行 `simVersion++`，调试面板依赖这个版本号刷新。
- 写引脚前先比较，值没变就不写（目前是先清零再赋值，每个引脚写两次）。

**S5 自定义元件【中】**
- 每次迭代都 `getCustomComponentDef()` 并在内层 `find()` 元件。
- 修法：为每个实例预编译内部网表，并缓存在 `comp._def` 上。

**S6 表驱动替代巨型 if 链【中】**
- 87-832 行约 40 段 `if (type===...)`，DFF/JKFF/TFF/SRFF 的输出逻辑重复 4 次，reset 逻辑又写了一遍，CPU 初始状态有 4 份互不一致的副本。
- 修法：用 `const SEQ = { DFF: { tick, out, init }, ... }` 一张表，主循环、内部仿真和复位共用。

**S7 错误检测【中】**
- DFS 中每个节点都 `wires.filter`；用 `includes('FF')` 判断时序元件，会把 CPU、REG 的反馈误报为环路。
- 多驱动检测（禁止）与仿真语义（线或）不一致。
- 修法：先构建 fan-out 表，跑一次 Tarjan SCC，时序元件用 `def.isMemory` 判断。

**S8 定时器【低】**
- `setInterval` 在单拍耗时超过间隔时会堆积回调。
- 修法：改为 rAF 加时间累加器，并用 `onScopeDispose(stopSimulation)` 清理。

---

## 三、Canvas 渲染与交互（Canvas.vue，5115 行）

**C1 空闲时也在空转，运行时每帧全量重绘【高】**
- L293-307：空闲时每 100ms 强制重绘一次；只要有一根高电平线就 60fps 全量重绘，每帧还要 `.some()` 扫描全部连线。
- 修法：
```js
let raf = 0
function invalidate(){ if(!raf) raf = requestAnimationFrame(frame) }
function frame(t){ raf = 0; if (render(t) /* 是否有动画 */) invalidate() }
watch(() => sim.tickCount.value, invalidate)
```
- 动画可以限到 30fps，缩放较远时关闭动画。

**C2 shadowBlur 使用过多【高】**
- 低电平线（2）、高电平线（15）、跳变光波（20）、端口（10），点阵最多 256 格、像素屏 200 格各自带阴影，数码管每段新建渐变。
- 修法：
  - 低电平线去掉阴影；辉光改用"粗一号的半透明描边"。
  - 点阵、像素屏的亮格合成一条 path，只 `fill()` 一次。
  - 渐变和数字字形缓存到离屏 canvas。
  - `zoomLevel==='far'` 时关闭所有辉光。

**C3 每帧 O(W·C) 甚至 O(C·P·W) 的查找【高】**
- 每根线约调用 4 次 `getComponentById`；`isInputConnected` 对每个端口扫描全部连线；`hasBranch` 对每个节点扫描全部连线。
- 修法：在 render 开头对数组 `toRaw`，一次性建好 `compById`、`connectedIn/Out: Set`、`branchAt: Set`。

**C4 mousemove【高】**
- 每次 mousemove 都无条件 `markDirty()`，并做三种线性命中测试，还调用 `getBoundingClientRect()`（会强制布局）。
- 修法：
  - 只在命中结果变化时才重绘。
  - 用 rAF 合并鼠标事件。
  - 在 ResizeObserver 中缓存 rect。
  - 缓存端口坐标。
  - 引入均匀网格空间索引（100px 一格），框选和拖放也能复用。

**C5 中低优先级**
- 网格：每条线单独 stroke，改为一条 path，或用离屏 pattern 平铺。
- 视口裁剪：跳过视口外的元件和连线。
- 每帧的对象分配：`[from,...points,to]`、`getWireStyle` 返回的新对象、`seqTypes` 数组、`getDotMatrixCharROM()` 等，改为模块级常量或缓存。
- 连线路径用 `Path2D` 构建一次后复用（目前每根线要重建 3-4 次）。
- 拖拽时原地修改坐标，不要每次 mousemove 都替换 `wire.points` 数组。
- `dpr` 只在模块顶层读取一次，换显示器后画面发糊。改为在 resize 时实时读取并取整，用 `setTransform` 一步完成变换。
- `ctx.font` 状态未变时跳过赋值；`measureText` 的结果按文本缓存。
- 渲染函数中不要修改状态：LCD 指令解析（L3881）、波形历史（L2458，按帧而不是按 tick 记录，并且泄漏）、DIP 开关初始化，都移到仿真层。
- 用 `setPointerCapture` 替代"mouseleave 当作 mouseup"。

**C6 拆分方案**
```
src/canvas/
  CanvasView.vue          模板、生命周期、事件绑定
  useViewport.js          平移/缩放、坐标换算、dpr
  useRenderLoop.js        invalidate / rAF
  scene/  sceneIndex.js  spatialGrid.js  hitTest.js
  geometry/ portLayout.js(数据表)  transform.js  wirePath.js
  interaction/ toolStateMachine.js  keyboard.js  clipboard.js  contextMenu.js
  render/ renderer.js  gridLayer.js  wireRenderer.js  overlays.js
          components/index.js  (registry: { CPU: drawCPU, ... })
```
- 用显式状态机（idle/panning/dragging/wiring/selecting/editingWire）替代现在 6 个相互组合的布尔量。B11 就是这类组合状态出错的例子。
- 端口布局的 if 链（L454-811）改成数据表，与 `componentTypes.js` 合并为单一数据源。

---

## 四、撤销/重做与自动保存

- 目前 `history = ref([])` 是深度响应式，最多保存 50 份整电路的 JSON 深拷贝，ROM32K/SRAM32K 每块包含 32768 个元素。几块存储器就可能撑满 localStorage 的 5MB 配额。
- 修法：
```js
const history = shallowRef([])   // 存 JSON 字符串，不做响应式
const snap = JSON.stringify({components, wires}, (k, v) =>
  k === '_internalState' || k === 'waveformHistory' ? undefined : v)
```
- 大块存储器改用 `Uint8Array` 加 `markRaw`，序列化时用 base64 或稀疏格式。
- 自动保存加 dirty 标志，没有改动就跳过（目前每 30 秒无条件写一次），并直接复用 saveState 生成的字符串。
- 读取存档时检查 `version` 并做迁移；遇到 `QuotaExceededError` 时提示用户一次。
- 控制台的 `set`/`wire` 命令没有调用 `saveState()`，无法撤销；`wire_${Date.now()}` 可能产生重复 id。
- 断点 `Set` 经过 JSON 序列化后会变成 `{}`。
- `URL.createObjectURL` 从未 revoke。

---

## 五、架构与包体积

- **App.vue 职责过重**：有 15 个 `show*` 布尔值、3 个内联对话框、约 140 行命令 switch。
  - 改为 `useDialogs()` 统一管理；对话框拆成独立组件；命令处理抽到 `useCommands.js`。
  - 用 `provide/inject` 共享 circuit 和 simulation，去掉 window 事件总线。App.vue:962-964 有三个监听器从来没有人派发事件。
- **懒加载**：HelpModal 一直挂载，并把 36KB 的 `componentDetails.js` 打进了主包。改为 `v-if` 加 `defineAsyncComponent`。ExamplesModal、InstructionEditor、CPU/Exec 调试面板、DotMatrix/Memory 编辑器同样处理。（目前主包压缩后 383KB，gzip 后约 115KB。）
- **循环依赖**：`componentTypes.js` 与 `useCustomComponents.js` 互相 import，`CATEGORIES` 用 `export let` 导出并被就地修改。
  - 把自定义元件相关函数移到 useCustomComponents。
  - 分类按 `id: 'custom'` 查找，不再依赖中文名。
- **导入校验**：只检查了 `components && wires` 是否存在。
  - 增加 `validateCircuit()`：检查数组类型，按白名单过滤 type，确认连线引用的元件存在。
  - viewport 只接受有限的数值。
- **全局快捷键**：弹窗打开时仍会触发 Delete、P、空格；也没有排除 SELECT 和 contentEditable。
- **公共样式**：`.dialog-header`、`.close-btn` 在 9-14 个组件中重复定义，抽一个 `BaseDialog.vue`。
- **复制文本**：全局 `user-select: none` 导致帮助文档和控制台输出无法复制。

---

## 六、工程化

- **清理**：删除 `original-index.html`、`app.html`，以及空目录 `.agents/` 和 `.codex/`。
- **Lint**：增加 ESLint（`eslint-plugin-vue`）和 Prettier，加入 `npm run lint`。
- **类型**：用 JSDoc 定义 `@typedef Component/Wire` 并启用 `// @ts-check`，或者逐步迁移到 TypeScript。
- **CI**：新建 `ci.yml`，在 `pull_request` 时运行 lint、test（含 coverage）和 build；deploy 只保留在 main 分支。
- **测试**（目前 18 个用例全部通过）：
  1. 深度大于 10 的逻辑链一次收敛；
  2. 环形振荡器能被识别并报告；
  3. 汇编器标签解析；
  4. CPU 端到端执行 LDI/ADD/JNZ/OUT；
  5. TIMER/EXT_RAM 的 I/O 写只生效一次；
  6. 真值表 AND/XOR 正确；
  7. PWM/SCOPE 每拍只采样一次；
  8. 撤销/重做往返后状态一致；
  9. `validateCircuit` 正确过滤非法输入；
  10. 性能基准：500 个门时单次 simulate 低于 5ms。
- **体验**：缺 favicon；中英文混用（元件名、日志）需要统一；README 中手动部署 gh-pages 的章节可以删除。
- **本地环境**：本地 node_modules 是在其他平台安装的，在 Linux 下缺少 rollup 原生包，需要重新执行 `npm ci`。
