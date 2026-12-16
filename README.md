# DLOW-CircuitSimulator

> 基于 Vue 3 + Canvas 2D 的数字电路设计与实时仿真平台，内置 90+ 元器件、8 位 CPU 调试器、汇编指令编辑器与真值表分析工具，支持图灵完备的电路构建。

一个类似《Turing Complete》与《Logisim》的网页版数字电路仿真器，纯前端实现，无需后端服务，开箱即用。

🌐 **在线演示**: https://fxxz505.github.io/CircuitSimulator/

## 功能特性

### 电路设计与仿真
- **实时仿真** — 事件驱动的信号传播（一次收敛任意深度的组合逻辑），连续仿真与单步执行，时钟频率 1–60 Hz 可调
- **四值信号** — 0 / 1 / Z（高阻）/ X（多驱动冲突），三态总线与上拉/下拉；Z 显示为灰色虚线、X 显示为红色
- **振荡检测** — 组合逻辑反馈环无法收敛时停止传播，并在状态栏与"电路诊断"面板提示"检测到振荡"
- **交互式布线** — 拖拽连线、直角布线、分支节点、中间节点编辑；连线时目标端口高亮并磁吸
- **探针模式** — 悬停任意连线即时显示信号值（0/1/Z/X）与按时钟拍记录的迷你波形
- **错误检测** — 检测输入悬空、反馈环路、多驱动冲突等问题
- **属性面板** — 右键"属性…"或双击元件，按元件定义自动生成表单（实例标签、颜色、有效电平等）
- **撤销/重做** — 历史栈，支持 Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z
- **自动保存** — 只在有改动时写入浏览器本地；存档带版本号并自动迁移旧版本；存储空间不足时提示；恢复失败时备份坏档
- **示例电路库** — 内置半加器、全加器、SR 锁存器、D 触发器二分频、计数器数码管等经典电路，一键加载上手
- **复制/粘贴** — Ctrl+C / Ctrl+V 复制元器件与连线
- **自定义组件** — 将选中电路打包为自定义组件；导出电路文件时自动嵌入所用的自定义组件定义，导入时按 uuid 去重

### 分析工具
- **真值表分析** — 枚举最多 8 个输入位，支持 CSV 导出。高阻 Z 和冲突 X 保留在表中，仅对二值输出生成积之和表达式。
- **表达式转电路** — 输入布尔表达式（如 `A·B + C`）自动生成对应电路
- **元器件说明书** — 内置帮助系统，覆盖所有元器件的引脚、真值表、公式与使用示例，支持关键词搜索

### CPU 与编程
- **8 位 CPU 调试器** — 内置 CPU 面板，支持断点、单步、跳过调用、运行到地址、寄存器与标志查看
- **指令执行器** — 独立的指令执行调试面板
- **汇编编辑器** — 支持标签、`.org/.db/.dw/.equ`，出错时标出行号；ROM 烧录、指令模板
- **存储器编辑器** — RAM / ROM（含 ROM32K / SRAM32K 分页浏览）可视化编辑，支持导入/导出 .bin / Intel HEX
- **点阵编辑器** — 16×16 点阵图案编辑

### 视觉与交互
- **暗色主题** — 全局统一的深色 UI
- **元器件悬停反馈** — 蓝色高亮边框 + 可配置组件齿轮提示
- **选中辉光** — 选中元器件以半透明描边发光（不使用 shadowBlur，远景缩放时自动关闭辉光与动画）
- **拖拽对齐参考线** — 拖动时与其它元器件左/右/上/下/中心对齐显示橙色虚线
- **端口标签** — 悬停端口显示引脚名，多引脚侧显示编号
- **分支节点悬停** — 连线节点悬停高亮，便于编辑
- **数码管上电过渡** — 数码管值变化时辉光衰减动画
- **CLOCK 呼吸动画** — 时钟高电平脉动呼吸环

## 元器件库（90+）

| 分类 | 元器件 |
|------|--------|
| **逻辑门** | AND / AND3 / AND4 / OR / OR3 / OR4 / NOT / BUFFER / NAND / NAND4 / NOR / NOR4 / XOR / XNOR / SCHMITT |
| **输入输出** | SWITCH / BUTTON / DIPSW4 / CONST0 / CONST1 / LED / SEGDISPLAY1 / SEGDISPLAY8 / SEG7CC / SEG7CA / DOTMATRIX16 / LCD1602 / HEXDISPLAY / ASCII_DISPLAY / LED_BAR8 / SCOPE / KEYPAD_4x4 |
| **游戏显示屏** | PIXEL_DISPLAY_10X20（10×20 可写帧缓冲；A0-A7 / DATA / WE / CLK / CLR） |
| **电源** | GND / VCC / PULLUP / PULLDOWN |
| **触发器** | DFF / DLATCH / JKFF / TFF / SRFF |
| **译码编码** | DEC38 / DEC24 / ENC42 / BCD7SEG / DEC4_16 / ENC8_3 |
| **计数器** | COUNTER4 / RING4 / COUNTER8 |
| **运算器** | HALFADDER / FULLADDER / MUX2 / MUX4 / DEMUX2 / ALU4 / ADDSUB4 / COMP4 / SHIFT4 / ALU8 / ADD8 / COMP8 / MUX8 / DEMUX8 |
| **存储器** | REG4 / RAM164 / ROM164 / REG8 / SHIFT_REG8 / LATCH_8 / ROM32K / SRAM32K |
| **总线** | TRISTATE / BUSSWITCH / BUS4 / BUS8 / TRI_BUFFER_8 / BUS_TRANSCEIVER |
| **时钟控制** | CLOCK / CLOCKDIVIDER / OSCILLATOR / PWM_GENERATOR |
| **分支节点** | TJUNCTION / CROSSJUNCTION |
| **CPU 与编程** | CPU / ROM256 / INSTRUCTION_EXECUTOR |
| **I/O 设备** | IO_BRIDGE / EXT_RAM / IO_PORT / TIMER / UART |
| **其他** | TEXT |

## 技术栈

- **Vue 3** + Composition API（组合式函数 `useCircuit` / `useSimulation` / `usePersistence` / `useDialogs` / `useCommands`，`provide/inject` 共享电路与仿真对象）
- **Vite 6** 构建，低频对话框按需加载（`defineAsyncComponent`）
- **Canvas 2D** 渲染：按需重绘（空闲时不占用 rAF，动画限 30fps）、均匀网格空间索引、视口裁剪、Path2D 缓存、随 devicePixelRatio 动态调整；元件图形与命中测试共用同一套旋转/翻转矩阵
- **Vitest** 单元测试（node 环境），**ESLint 9** + `eslint-plugin-vue`
- **GitHub Actions**：PR / push 运行 lint、测试（含覆盖率）与构建；`main` 分支自动部署 GitHub Pages
- 纯前端实现，零后端依赖

## 快速开始

```bash
npm ci                # 安装依赖（按 package-lock.json）
npm run dev           # 启动开发服务器（默认 http://localhost:3000）
npm run build         # 构建生产版本到 dist/
npm run preview       # 预览构建结果

npm test              # 运行全部单元测试（vitest run）
npm run test:watch    # 监听模式
npm run coverage      # 测试 + 覆盖率报告
npm run lint          # ESLint 检查（src 与 tests，要求 0 error）
npm run lint:fix      # 自动修复可修复的问题
```

## 项目结构

```
src/
├── App.vue                      # 应用外壳：工具栏、画布、对话框/面板的组合与事件绑定
├── components/                  # Vue 组件
│   ├── Canvas.vue               # 画布外壳（模板、生命周期、事件绑定），逻辑见 src/canvas/
│   ├── BaseDialog.vue           # 对话框公共外壳（遮罩、标题栏、Esc、焦点管理、role=dialog）
│   ├── PropertyPanel.vue        # 实例属性面板（按元件定义的 props 自动生成表单）
│   ├── MemoryEditor.vue         # 存储器编辑器（分页、.bin/.hex 导入导出）
│   ├── InstructionEditor.vue    # 汇编编辑器
│   ├── CPUDbgPanel.vue / ExecDbgPanel.vue  # CPU / 指令执行器调试面板
│   ├── Toolbar.vue / ComponentLibrary.vue / HelpModal.vue / ErrorPanel.vue / CommandConsole.vue …
├── canvas/                      # 画布模块（纯函数为主，可在 node 下测试）
│   ├── useViewport.js           # 平移/缩放、坐标换算、dpr
│   ├── useRenderLoop.js         # 按需渲染循环（invalidate / rAF）
│   ├── geometry/                # portLayout（端口布局）、transform（旋转/翻转矩阵）、wirePath
│   ├── scene/                   # sceneIndex（每次失效重建一次的索引）、spatialGrid、hitTest
│   ├── interaction/             # toolState（交互状态机）、pointer、keyboard、clipboard、contextMenu
│   └── render/                  # renderer、gridLayer、wireRenderer、overlays、components/（按类型注册的绘制函数）
├── composables/
│   ├── useCircuit.js            # 电路数据（元器件/连线/选择）
│   ├── useSimulation.js         # 仿真引擎（事件驱动、四值信号、振荡检测、每拍阶段）
│   ├── usePersistence.js        # 撤销历史（JSON 字符串快照）、自动保存、存档加载
│   ├── useDialogs.js            # 对话框/面板状态
│   ├── useCommands.js           # 命令控制台
│   ├── useTruthTable.js / useErrorDetection.js / useExpressionToCircuit.js / useCustomComponents.js
├── sim/                         # CPU：isa.js（唯一 ISA 表）、cpu.js、assembler.js、peripherals.js
├── constants/                   # componentTypes（元件定义）、componentDetails（说明书）、汇编模板等
└── utils/                       # snapshot（快照序列化/稀疏内存）、circuitFormat（版本与迁移）、
                                 # validateCircuit、memoryFile、download、highlight …
tests/                           # vitest 单元测试
```

## 快捷键

| 快捷键 | 功能 |
|--------|------|
| `Ctrl+C` | 复制选中组件 |
| `Ctrl+V` | 粘贴组件 |
| `Ctrl+Z` | 撤销 |
| `Ctrl+Y` / `Ctrl+Shift+Z` | 重做 |
| `Delete` | 删除选中 |
| `Space` | 开始/暂停仿真 |
| `R` | 旋转组件 |
| `H` | 水平翻转 |
| `V` | 垂直翻转 |
| `S` | 单步执行 |
| `P` | 探针模式 |
| `Escape` | 取消当前操作 |
| 鼠标滚轮 | 缩放画布 |
| 中键拖动 | 平移画布 |
| 双击元器件 | 打开配置（时钟/CPU/存储器等）；其余带属性的元件打开属性面板 |
| 右键元器件 | 上下文菜单（属性/旋转/翻转/复制/详情/删除） |

> 有对话框打开、或焦点在输入框/下拉框中时，画布快捷键不生效。

## 核心能力

### 仿真引擎
拓扑变化时构建一次网表索引，仿真时用脏元件队列做事件驱动传播，只重新计算输入发生变化的元件；超过事件上限判定为振荡并上报。每个时钟拍按"组合逻辑收敛 → 边沿采样/计数/波形采样（每拍一次）→ 再收敛"三个阶段执行。信号为 0/1/Z/X 四值，支持三态输出与弱驱动（上拉/下拉）。

### 布线系统
支持直角布线与任意中间节点，连线根据信号类型自动着色（时钟线 / 接到时钟引脚的控制线 / 数据线，时钟引脚取自元件定义的 `clockPins`），高电平流动动画直观展示信号流向。可从任意连线折点引出分支；同一输入允许接多根线（总线），冲突时显示为 X。

### CPU 与编程
内置 8 位教学 CPU（ISA 以 `src/sim/isa.js` 单一表为准），可编写汇编代码并通过汇编器烧录到 ROM。调试器支持断点设置、单步执行、寄存器与内存监视，可用于教学演示从逻辑门到处理器的完整构建过程。

### 元器件扩展
通过自定义组件功能，可将任意子电路封装为可复用的黑盒元件，自动生成引脚并出现在元器件库的"自定义"分类中，支持导出为 JSON 与他人分享。

## 示例电路

### 半加器（Half Adder）
计算两个 1 位二进制数的和与进位。

```
A ──┬──→ XOR ──→ S  （和）
    │
    └──→ AND ──→ C  （进位）
B ──┘
```

**所需元器件**：XOR × 1、AND × 1、SWITCH × 2、LED × 2

### 全加器（Full Adder）
计算三个 1 位二进制数（含进位输入）的和与进位。

```
         ┌──→ XOR ──┐
A ──┬────┘          ├──→ XOR ──→ S  （和）
    │               │
B ──┼──→ XOR ───────┘
    │
    └──→ AND ──┐
              ├──→ OR ──→ Cout （进位）
Cin ──→ AND ──┘
```

**所需元器件**：XOR × 2、AND × 2、OR × 1、SWITCH × 3、LED × 2

### SR 锁存器
最基础的 1 位存储元件，使用两个 NOR 门交叉连接。

```
S ──→ NOR ──→ Q
       ↑│
       └┘  （交叉反馈）
       ┌│
       ↓└
R ──→ NOR ──→ Q̄
```

**所需元器件**：NOR × 2、SWITCH × 2、LED × 2

### 4 位计数器
使用 COUNTER4 元器件，时钟驱动递增计数，4 个 LED 显示计数值。

**所需元器件**：CLOCK × 1、COUNTER4 × 1、LED × 4

## CPU 指令集

指令集定义、编码、反汇编与文档都由 `src/sim/isa.js` 生成，完整列表见应用内"汇编程序编辑器"左侧的指令参考。要点：

- 16 位指令字；8 个 8 位寄存器 R0–R7，R7 兼作栈指针 SP（复位 0xFF，向下增长）
- 标志 Z（零）、C（进位；减法/比较时 C = 无借位）、N（负）、V（有符号溢出）
- 程序 ROM 256 字；数据 RAM 256 字节（栈也在其中）；256 个独立 I/O 端口（IN / OUT）
- 寄存器/立即数运算、LD/ST 直接与间接寻址、条件跳转 Jcc、CALL/RET/PUSH/POP
- 中断：EI 后 IRQ 有效时在指令边界压栈 PC、FLAGS 并跳转到 0x02；IRET 返回
- 伪指令 `.org` `.db` `.dw` `.equ`；注释 `;` 或 `//`；标签解析出错时报告行号

## 快速上手

1. **启动** — `npm run dev` 打开浏览器访问显示的地址
2. **放置元器件** — 从左侧元器件库拖拽元器件到画布
3. **连线** — 点击元器件端口开始连线，单击空白添加拐点，点击另一端口完成
4. **配置** — 双击 CLOCK 可设置频率，双击 CPU 可打开调试器
5. **仿真** — 点击工具栏 ▶ 开始仿真，观察 LED/数码管等输出
6. **保存** — 点击 💾 导出电路 JSON 文件，📂 可导入已保存的电路

## 持续集成与部署

- `.github/workflows/ci.yml`：每个 Pull Request 与 push 执行 `npm ci` → `npm run lint` → `npm run coverage` → `npm run build`
- `.github/workflows/deploy.yml`：仅 `main` 分支构建并发布到 GitHub Pages（仓库 **Settings → Pages → Source** 选择 **GitHub Actions**）

> `vite.config.js` 中 `base` 需与仓库名一致（如 `'/CircuitSimulator/'`），否则资源路径会 404。

## 开发指南

### 添加新元器件

1. **定义元器件类型** — 在 [src/constants/componentTypes.js](file:///d:/DLOW/DM/THIRD/src/constants/componentTypes.js) 中添加：

```javascript
MYGATE: {
  name: '我的门',
  inputs: 2,
  outputs: 1,
  width: 80,
  height: 60,
  color: '#4a9eff',
  label: 'MY',
  portLabels: { inputs: ['A', 'B'], outputs: ['Y'] },
  evaluate: (inputs) => [inputs[0] & inputs[1]]
}
```

2. **添加元器件详情** — 在 [src/constants/componentDetails.js](file:///d:/DLOW/DM/THIRD/src/constants/componentDetails.js) 中添加帮助信息：

```javascript
MYGATE: {
  name: '我的门 (My Gate)',
  description: '自定义逻辑门描述。',
  truthTable: [
    { inputs: [0, 0], output: [0] },
    { inputs: [1, 1], output: [1] }
  ],
  expression: 'Y = A · B',
  example: '使用示例说明。',
  pins: ['A: 输入A', 'B: 输入B', 'Y: 输出']
}
```

3. **添加绘制逻辑** — 在 [src/components/Canvas.vue](file:///d:/DLOW/DM/THIRD/src/components/Canvas.vue) 的 `drawComponent` 函数中添加 `case 'MYGATE':` 分支。

4. **添加分类** — 在 `componentTypes.js` 的 `CATEGORIES` 中将 `MYGATE` 加入对应分类数组。

### 添加新汇编指令

在 `src/sim/isa.js` 的指令表中添加条目（编码、操作数格式、说明），汇编器、反汇编、执行器与指令参考文档都从这张表生成；然后在 `src/sim/cpu.js` 中实现执行语义，并在 `tests/cpu.test.js` 中补充用例。

## 常见问题

**Q: 元器件无法连线？**
从输出端口（圆形）出发，点击输入端口（方形）完成；目标端口高亮为绿色表示可以连接，红色表示不允许（输出→输出、连回自身或重复连线）。

**Q: 时序电路不工作？**
检查 CLOCK 是否已连接到时序元件的 CLK 引脚，且仿真已启动（▶ 按钮）。CLOCK 频率可在双击后配置。

**Q: CPU 程序不执行？**
1. 确认汇编代码已通过汇编器烧录到 ROM
2. 核对 CPU 绑定的 ROM256（未指定时默认使用第一个 ROM256）。内部总线取指无需手动接线。可先加载“CPU 加法与端口输出”示例，按 S 单步五次，观察 Q0 和 Q2 点亮。
3. 在 CPU 调试器中检查 PC 是否在前进

**Q: 导入电路失败？**
导入时会校验文件并自动迁移旧版本存档（引脚调整的元件会重映射连线；已删除引脚上的连线会被移除并提示）。未知类型的元器件和无效连线会被过滤并给出提示。

**Q: 部署后页面空白？**
检查 `vite.config.js` 的 `base` 路径是否与仓库名匹配。例如仓库名为 `CircuitSimulator`，则 `base: '/CircuitSimulator/'`。

**Q: 如何贡献代码？**
Fork 仓库 → 创建分支 → 提交更改 → 发起 Pull Request。欢迎新增元器件、修复 Bug 或改进文档。

## License

MIT
