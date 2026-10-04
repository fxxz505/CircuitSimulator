// ==================== 元器件说明书 ====================
// 数据来源约定：
//   引脚表：每个条目的 in/out 按 componentTypes.js 中 portLabels 的顺序逐一列出（测试 tests/docsConsistency.test.js 断言一致）。
//           条目元素为 [名称, 说明] 或 group(名称数组, 说明)（一组连续引脚，展示时合并为 "D0~D7" 一行）。
//   导出字段：
//     ports   { inputs: [{ name, desc }], outputs: [{ name, desc }] }  结构化引脚表（与 portLabels 一一对应）
//     pins    展示用字符串数组（"名称: 输入 — 说明" / "名称: 输出 — 说明"），HelpModal / ComponentDetailPanel 使用
//     config  可配置属性说明（由元件 props schema 自动生成 + 本文件的补充说明）
//     truthTable  [{ inputs: [...], output: [...] }]，列顺序 = 全部输入引脚 / 全部输出引脚；
//                 记号：X 任意、↑ 时钟有效沿、Qn 保持原值、Z 高阻
//   纯组合门的真值表与时序图由 evaluate 自动生成，保证与引擎一致。
import { COMPONENT_TYPES } from './componentTypes.js'
import { getInstructionDocs, ALIASES, IRQ_VECTOR } from '../sim/isa.js'

const QB = 'Q̄' // Q̄（与 portLabels 相同的组合字符）
const QN = 'Qn'
const QBN = 'Q̄n'

// ---------- 工具 ----------
const range = (p, n, s = 0) => Array.from({ length: n }, (_, i) => `${p}${i + s}`)
/** 一组连续引脚：names 为引脚名数组 */
const group = (names, desc) => ({ names, desc })
const seq = (p, n, desc, s = 0) => group(range(p, n, s), desc)
const hex = (v) => '0x' + Number(v).toString(16).toUpperCase().padStart(2, '0')
const basePort = (t) => COMPONENT_TYPES[t]?.props?.basePort?.default ?? 0

function expandPins(list) {
  const out = []
  for (const it of list || []) {
    if (Array.isArray(it)) out.push({ name: it[0], desc: it[1] })
    else {
      const n = it.names.length
      it.names.forEach((name, i) => out.push({ name, desc: n > 1 ? `${it.desc}（第 ${i} 位）` : it.desc }))
    }
  }
  return out
}
/** 展示行；expand=true 时组也逐脚展开（有真值表时需要，使表头列数与引脚数一致） */
function pinLines(list, dir, expand) {
  if (expand) return expandPins(list).map(p => `${p.name}: ${dir} — ${p.desc}`)
  return (list || []).map(it => {
    if (Array.isArray(it)) return `${it[0]}: ${dir} — ${it[1]}`
    const label = it.names.length > 1 ? `${it.names[0]}~${it.names[it.names.length - 1]}` : it.names[0]
    return `${label}: ${dir} — ${it.desc}`
  })
}

/** 组合元件：按 evaluate 穷举生成真值表（输入列 A 为最高位，逐行递增） */
function genTable(type) {
  const def = COMPONENT_TYPES[type]
  const n = def.inputs
  const rows = []
  for (let v = 0; v < (1 << n); v++) {
    const ins = Array.from({ length: n }, (_, k) => (v >> (n - 1 - k)) & 1)
    rows.push({ inputs: ins, output: def.evaluate(ins, def.state, { type, props: {} }).slice() })
  }
  return rows
}

const W = (bits) => bits.map(b => (b ? '‾‾' : '__')).join('')
const vlen = (s) => s.replace(/[\u0300-\u036f]/g, '').length // 组合附加符号不占宽度
function pad(name, len) { return name + ':' + ' '.repeat(len + 1 - vlen(name)) }

/** 组合元件时序图：输入按二进制计数，输出由 evaluate 计算 */
function genTiming(type) {
  const def = COMPONENT_TYPES[type]
  const n = def.inputs
  const steps = 1 << n
  const ins = def.portLabels.inputs, outs = def.portLabels.outputs
  const len = Math.max(...ins.map(vlen), ...outs.map(vlen))
  const cols = Array.from({ length: steps }, (_, v) => Array.from({ length: n }, (_, k) => (v >> (n - 1 - k)) & 1))
  const res = cols.map(c => def.evaluate(c, def.state, { type, props: {} }))
  const lines = ins.map((name, k) => pad(name, len) + W(cols.map(c => c[k])))
  outs.forEach((name, j) => lines.push(pad(name, len) + W(res.map(r => (r[j] ? 1 : 0)))))
  return lines.join('\n')
}

/** 时序元件时序图：CLK 每步翻转一次，按 step 实际模拟（上升沿触发） */
function genSeqTiming(type, names, data) {
  const def = COMPONENT_TYPES[type]
  const comp = { type, props: {}, state: def.init ? def.init({}) : 0 }
  const clkIdx = def.clockPins[0]
  const steps = data[0].length
  const outs = def.portLabels.outputs
  const res = []
  let last = 0
  for (let t = 0; t < steps; t++) {
    const ins = new Array(def.inputs).fill(0)
    names.forEach((nm, k) => { ins[def.portLabels.inputs.indexOf(nm)] = data[k][t] })
    const clk = ins[clkIdx]
    res.push(def.step(comp, ins, { edge: !last && !!clk }))
    last = clk
  }
  const len = Math.max(...names.map(vlen), ...outs.map(vlen))
  const lines = names.map((nm, k) => pad(nm, len) + W(data[k]))
  outs.forEach((nm, j) => lines.push(pad(nm, len) + W(res.map(r => r[j]))))
  return lines.join('\n')
}
const CLK8 = [0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1]

const EDGE_NOTE = 'rising=上升沿 ↑ 触发，falling=下降沿 ↓ 触发'
const ASYNC_NOTE = 'PRE/CLR 为高电平有效的异步置位/清零（悬空=无效），优先于时钟；PRE=CLR=1 时 Q 与 Q̄ 同为 1（禁止态）。'

// =====================================================================
// 原始条目
// =====================================================================
const RAW = {
  // ==================== 基本逻辑门 ====================
  AND: {
    name: '与门 (AND Gate)',
    description: '当所有输入都为高电平(1)时，输出为高电平(1)，否则输出为低电平(0)。输入悬空按 0 处理。',
    expression: 'Y = A · B',
    example: '用于检测多个条件是否同时满足。例如：只有当两个开关都打开时，LED才亮起。',
    in: [['A', '输入A'], ['B', '输入B']],
    out: [['Y', '与运算结果']],
    gen: true
  },
  OR: {
    name: '或门 (OR Gate)',
    description: '当任一输入为高电平(1)时，输出为高电平(1)，否则输出为低电平(0)。',
    expression: 'Y = A + B',
    example: '用于检测多个条件中是否有任意一个满足。例如：任一开关打开时，LED亮起。',
    in: [['A', '输入A'], ['B', '输入B']],
    out: [['Y', '或运算结果']],
    gen: true
  },
  NOT: {
    name: '非门 (NOT Gate / Inverter)',
    description: '输出为输入的反相值。输入为1时输出0，输入为0时输出1。',
    expression: 'Y = ¬A',
    example: '用于信号反相。例如：开关关闭时LED亮起，开关打开时LED熄灭。',
    in: [['A', '被反相的信号']],
    out: [['Y', 'A 的反相']],
    gen: true
  },
  NAND: {
    name: '与非门 (NAND Gate)',
    description: '与门的反相输出。当所有输入都为1时输出0，否则输出1。是功能完备的门，可以构建任何逻辑电路。',
    expression: 'Y = ¬(A · B)',
    example: 'NAND门是通用门，可以用它构建AND、OR、NOT等所有其他逻辑门。',
    in: [['A', '输入A'], ['B', '输入B']],
    out: [['Y', '与非结果']],
    gen: true
  },
  NOR: {
    name: '或非门 (NOR Gate)',
    description: '或门的反相输出。当所有输入都为0时输出1，否则输出0。也是功能完备的门。',
    expression: 'Y = ¬(A + B)',
    example: 'NOR门也是通用门，常用于SR锁存器等存储电路的构建。',
    in: [['A', '输入A'], ['B', '输入B']],
    out: [['Y', '或非结果']],
    gen: true
  },
  XOR: {
    name: '异或门 (XOR Gate)',
    description: '当两个输入不同时输出1，相同时输出0。常用于比较器和加法器。',
    expression: 'Y = A ⊕ B',
    example: '用于半加器的和位计算、奇偶校验、数据比较等场景。',
    in: [['A', '输入A'], ['B', '输入B']],
    out: [['Y', '异或结果']],
    gen: true
  },
  XNOR: {
    name: '同或门 (XNOR Gate)',
    description: '当两个输入相同时输出1，不同时输出0。是XOR的反相。',
    expression: 'Y = ¬(A ⊕ B)',
    example: '用于相等检测、奇偶校验等场景。',
    in: [['A', '输入A'], ['B', '输入B']],
    out: [['Y', '同或结果']],
    gen: true
  },
  AND3: {
    name: '3输入与门 (3-Input AND Gate)',
    description: '三个输入全部为1时输出1，否则输出0。常用于多条件同时判断。',
    expression: 'Y = A · B · C',
    example: '用于3条件同时满足的逻辑判断。',
    in: [['A', '输入A'], ['B', '输入B'], ['C', '输入C']],
    out: [['Y', '与运算结果']],
    gen: true
  },
  AND4: {
    name: '4输入与门 (4-Input AND Gate)',
    description: '四个输入全部为1时输出1，否则输出0。',
    expression: 'Y = A · B · C · D',
    example: '用于4位地址译码或多条件判断。',
    in: [['A', '输入A'], ['B', '输入B'], ['C', '输入C'], ['D', '输入D']],
    out: [['Y', '与运算结果']],
    gen: true
  },
  OR3: {
    name: '3输入或门 (3-Input OR Gate)',
    description: '三个输入中任一为1即输出1。',
    expression: 'Y = A + B + C',
    example: '用于多源中断请求合并。',
    in: [['A', '输入A'], ['B', '输入B'], ['C', '输入C']],
    out: [['Y', '或运算结果']],
    gen: true
  },
  OR4: {
    name: '4输入或门 (4-Input OR Gate)',
    description: '四个输入中任一为1即输出1。',
    expression: 'Y = A + B + C + D',
    example: '用于4源中断合并、错误检测等。',
    in: [['A', '输入A'], ['B', '输入B'], ['C', '输入C'], ['D', '输入D']],
    out: [['Y', '或运算结果']],
    gen: true
  },
  NAND4: {
    name: '4输入与非门 (4-Input NAND Gate)',
    description: '4输入与门的反相：四个输入全为1时输出0，否则输出1。',
    expression: 'Y = ¬(A · B · C · D)',
    example: '用于构建任意逻辑函数、低电平有效的地址译码。',
    in: [['A', '输入A'], ['B', '输入B'], ['C', '输入C'], ['D', '输入D']],
    out: [['Y', '与非结果']],
    gen: true
  },
  NOR4: {
    name: '4输入或非门 (4-Input NOR Gate)',
    description: '4输入或门的反相：四个输入全为0时输出1，否则输出0。',
    expression: 'Y = ¬(A + B + C + D)',
    example: '用于全零检测、低电平有效片选。',
    in: [['A', '输入A'], ['B', '输入B'], ['C', '输入C'], ['D', '输入D']],
    out: [['Y', '或非结果']],
    gen: true
  },
  BUFFER: {
    name: '缓冲器 (Buffer)',
    description: '输出等于输入，用于信号整形或隔离（仿真中不改变逻辑值）。',
    expression: 'Y = A',
    example: '用于增加扇出、隔离前后级。',
    in: [['A', '被缓冲的信号']],
    out: [['Y', '等于 A']],
    gen: true
  },
  SCHMITT: {
    name: '施密特触发器 (Schmitt Trigger)',
    description: '默认为反相施密特触发器（同 74HC14）：Y = ¬A。属性 invert=false 时改为同相输出（v1 旧存档迁移后保持同相）。' +
      '属性 debounce=N（>0）时具有去抖功能：输入必须连续稳定 N 个时钟拍才会翻转，短于 N 拍的毛刺被滤除；debounce=0 时立即跟随输入。',
    expression: 'invert=true: Y = ¬A_稳定；invert=false: Y = A_稳定（A 连续 debounce 拍不变才更新）',
    example: '用于机械按键去抖、慢边沿整形。',
    in: [['A', '待整形的信号']],
    out: [['Y', '整形结果（默认为 A 的反相）']],
    truthTable: [
      { inputs: [0], output: [1] },
      { inputs: [1], output: [0] }
    ],
    propNotes: { debounce: '0=不去抖；N>0 时输入需稳定 N 个时钟拍才翻转', invert: 'true=反相（默认），false=同相' }
  },

  // ==================== 输入输出 ====================
  SWITCH: {
    name: '开关 (Toggle Switch)',
    description: '手动控制的输入源，点击可切换0/1状态。用于模拟外部输入信号。',
    expression: 'OUT = 开关状态',
    timingDiagram: 'SW:  __‾‾‾‾____‾‾‾‾\n     （每次点击翻转一次）',
    example: '作为电路的输入信号源，模拟按钮、传感器等外部输入。',
    in: [],
    out: [['OUT', '开关状态 0/1']]
  },
  BUTTON: {
    name: '按键 (Momentary Button)',
    description: '瞬时按键：鼠标按住时输出1，松开后自动恢复为0。',
    expression: '按下 = 1，松开 = 0',
    example: '用于复位脉冲、单步时钟、用户输入。',
    in: [],
    out: [['OUT', '按下时为 1']]
  },
  DIPSW4: {
    name: '4位拨码开关 (4-Bit DIP Switch)',
    description: '4个独立拨码开关，点击每一位可单独切换0/1。',
    expression: 'SWk = 第 k 位开关状态',
    example: '用于地址设置、4 位数据输入。',
    in: [],
    out: [['SW1', '第 1 位开关'], ['SW2', '第 2 位开关'], ['SW3', '第 3 位开关'], ['SW4', '第 4 位开关']]
  },
  CONST0: {
    name: '常量0 (Constant 0)',
    description: '持续以强驱动输出低电平0。',
    expression: 'OUT = 0',
    example: '用于把输入固定为 0、禁用信号。',
    in: [],
    out: [['OUT', '恒为 0']]
  },
  CONST1: {
    name: '常量1 (Constant 1)',
    description: '持续以强驱动输出高电平1。',
    expression: 'OUT = 1',
    example: '用于使能信号、把输入固定为 1。',
    in: [],
    out: [['OUT', '恒为 1']]
  },
  LED: {
    name: 'LED指示灯',
    description: '输出显示组件：默认输入为1时点亮、为0或悬空时熄灭。属性 activeLow=true 时改为低电平点亮（悬空仍熄灭）；color 设置发光颜色。',
    expression: 'activeLow=false: 亮 = IN；activeLow=true: 亮 = ¬IN（悬空不亮）',
    example: '用于显示电路输出状态，是最常用的调试和观察工具。',
    in: [['IN', '驱动信号']],
    out: [],
    propNotes: { color: '发光颜色', activeLow: '低电平点亮（模拟 LED 接 VCC、由引脚灌电流）' }
  },
  SEGDISPLAY1: {
    name: '1位数码管 (1-Digit Display)',
    description: '4位二进制输入直接显示为1位十六进制数字（0~9、A~F），内置译码。',
    expression: '显示 = HEX(D3 D2 D1 D0)',
    example: '用于计数器、寄存器的数值显示。',
    in: [seq('D', 4, '数值位，D0 为最低位')],
    out: []
  },
  SEGDISPLAY8: {
    name: '8位数码管 (8-Digit Display)',
    description: '8 位十六进制数码管，共 32 个输入：Dk_0~Dk_3 为第 k 位数字（k=0 为最左边一位）的 4 位二进制值，Dk_0 为最低位。',
    expression: '第 k 位显示 = HEX(Dk_3 Dk_2 Dk_1 Dk_0)',
    example: '用于多位数值、地址、计时显示。',
    in: Array.from({ length: 8 }, (_, k) => group(range(`D${k}_`, 4), `第 ${k} 位数字（${k === 0 ? '最左' : '从左数第 ' + (k + 1) + ' 位'}），Dk_0 为最低位`)),
    out: []
  },
  SEG7CC: {
    name: '七段数码管 共阴 (Common Cathode)',
    description: '共阴七段数码管：段输入为高电平(1)时点亮；悬空或冲突的段熄灭。段顺序 a~g 见标准七段图（a 顶、b 右上、c 右下、d 底、e 左下、f 左上、g 中）。',
    expression: '段亮 = 段输入 = 1',
    example: '配合 BCD7SEG 译码器显示数字。',
    in: [['a', '顶段'], ['b', '右上段'], ['c', '右下段'], ['d', '底段'], ['e', '左下段'], ['f', '左上段'], ['g', '中段']],
    out: []
  },
  SEG7CA: {
    name: '七段数码管 共阳 (Common Anode)',
    description: '共阳七段数码管：段输入为低电平(0)时点亮；悬空或冲突的段熄灭。',
    expression: '段亮 = 段输入 = 0（且已接线）',
    example: '配合低电平有效的译码器（或在 BCD7SEG 后接非门）显示数字。',
    in: [['a', '顶段'], ['b', '右上段'], ['c', '右下段'], ['d', '底段'], ['e', '左下段'], ['f', '左上段'], ['g', '中段']],
    out: []
  },
  DOTMATRIX16: {
    name: '16×16点阵屏 (16×16 Dot Matrix)',
    description: '16×16 LED 点阵，A0~A3 选择 16 个字模之一显示。默认字模依次为 空格 ! ( ) * + - . 0 1 2 3 4 5 6 7；双击可打开点阵编辑器自定义字模（保存在元件中）。',
    expression: '显示 = 字模[A3 A2 A1 A0]',
    example: '用于汉字、图形、动画帧显示。',
    in: [seq('A', 4, '字模地址，A0 为最低位')],
    out: []
  },
  PIXEL_DISPLAY_10X20: {
    name: '10×20可写像素屏 (Pixel Display)',
    description: '单色 200 像素帧缓冲屏（宽 10、高 20），适合游戏和动态图形。地址 0~199 按从左到右、从上到下排列（地址 = 行×10 + 列），地址 ≥200 的写入被忽略。',
    expression: 'CLK↑ 且 WE=1：像素[A] ← DATA；CLR=1：异步清屏（电平有效，优先于写入）',
    example: '用于俄罗斯方块、贪吃蛇或简易图形终端。',
    in: [seq('A', 8, '像素地址，A0 为最低位'), ['DATA', '要写入的像素值（1=亮）'], ['WE', '写使能'], ['CLK', '写时钟（上升沿）'], ['CLR', '异步清屏（高电平有效，可悬空）']],
    out: []
  },
  LCD1602: {
    name: '1602液晶屏 (LCD 1602)',
    description: '2 行×16 字符液晶屏，实现 HD44780 指令子集（8 位并行接口）。E 下降沿锁存 D7~D0：RS=0 写指令，RS=1 写字符数据（ASCII 32~126，其余显示为空格），写字符后光标按输入模式自动移动，行末自动换到另一行。' +
      '支持的指令：0x01 清屏、0x02 归位、0x04~0x07 输入模式（I/D 位决定光标右移/左移）、0x08~0x0F 显示开关/光标/闪烁、0x10~0x1F 光标左右移（S/C=0）、0x80|addr 设置 DDRAM 地址（0x00~0x0F 第 1 行，0x40~0x4F 第 2 行）；功能设置(0x20~0x3F)与 CGRAM 指令被接受但忽略。' +
      '注意引脚顺序为 RS、E、D7…D0（D7 在前，兼容旧存档）。',
    expression: 'E↓：RS=0 → 执行指令(D)；RS=1 → 在光标处写字符(D)',
    example: '由 CPU 通过 GPIO 或 IO_BRIDGE 驱动，显示文本信息。',
    in: [['RS', '寄存器选择：0=指令，1=数据'], ['E', '使能，下降沿锁存'], ['D7', '数据位 7（最高位）'], ['D6', '数据位 6'], ['D5', '数据位 5'], ['D4', '数据位 4'], ['D3', '数据位 3'], ['D2', '数据位 2'], ['D1', '数据位 1'], ['D0', '数据位 0（最低位）']],
    out: []
  },
  HEXDISPLAY: {
    name: '双十六进制显示 (Dual Hex Display)',
    description: '8位输入显示为两位十六进制数(00~FF)，左边一位为 D7~D4，右边一位为 D3~D0。',
    expression: '显示 = HEX(D7..D0)',
    example: '用于观察 8 位总线数据。',
    in: [seq('D', 8, '数值位，D0 为最低位')],
    out: []
  },
  ASCII_DISPLAY: {
    name: 'ASCII字符显示 (ASCII Display)',
    description: '7位输入显示对应 ASCII 字符（32~126 为可显示字符，其余显示为空白），下方同时显示数值。',
    expression: '显示 = ASCII(D6..D0)',
    example: '用于字符调试显示。',
    in: [seq('D', 7, '字符码位，D0 为最低位')],
    out: []
  },
  LED_BAR8: {
    name: '8路LED条 (8-Bar LED Array)',
    description: '8 个竖直排列的 LED，Dk=1 时第 k 个 LED 点亮；color 属性设置颜色。',
    expression: 'LEDk 亮 = Dk',
    example: '用于电平指示、并行数据可视化。',
    in: [seq('D', 8, 'LED 驱动')],
    out: [],
    propNotes: { color: '发光颜色' }
  },
  SCOPE: {
    name: '示波器 (Oscilloscope)',
    description: '1~4 通道逻辑示波器：每个时钟拍对各通道采样一次，记录最近 128 个采样点。通道数由属性 channels 决定（1~4），IN 为通道 1，IN1~IN3 为通道 2~4；未启用通道的引脚不采样，可悬空。',
    expression: '通道 k 显示 = 最近 128 拍的输入 k',
    example: '用于观察时钟、分频、PWM、UART 波形。',
    in: [['IN', '通道 1'], ['IN1', '通道 2（channels≥2 时采样）'], ['IN2', '通道 3（channels≥3 时采样）'], ['IN3', '通道 4（channels=4 时采样）']],
    out: [],
    propNotes: { channels: '启用的通道数' }
  },
  KEYPAD_4x4: {
    name: '4x4矩阵键盘 (4x4 Matrix Keypad)',
    description: '4×4 矩阵键盘，按键布局：第 0 行 1 2 3 A、第 1 行 4 5 6 B、第 2 行 7 8 9 C、第 3 行 * 0 # D。采用行扫描：某行输入 Rr=1 且该行第 c 列按键被按下时，列输出 Cc=1（多行同时有效时按列相或）。用鼠标按住按键即为按下。',
    expression: 'Cc = OR_r( Rr · 按下[r][c] )',
    example: '由计数器或 CPU 依次驱动 R0~R3，读取 C0~C3 得到按键坐标，用于计算器、密码锁。',
    in: [['R0', '第 0 行扫描'], ['R1', '第 1 行扫描'], ['R2', '第 2 行扫描'], ['R3', '第 3 行扫描']],
    out: [['C0', '第 0 列'], ['C1', '第 1 列'], ['C2', '第 2 列'], ['C3', '第 3 列']]
  },

  // ==================== 电源 ====================
  GND: {
    name: '接地 (Ground)',
    description: '电路参考地，持续以强驱动输出0。',
    expression: 'OUT = 0',
    example: '为电路提供 0 电平。',
    in: [],
    out: [['OUT', '恒为 0']]
  },
  VCC: {
    name: '电源 (VCC, 5V)',
    description: '电源正极，持续以强驱动输出1（高电平）。',
    expression: 'OUT = 1',
    example: '为电路提供电源/使能信号。',
    in: [],
    out: [['OUT', '恒为 1']]
  },
  PULLUP: {
    name: '上拉电阻 (Pull-Up Resistor)',
    description: '弱驱动输出1：同一网络上没有强驱动（全部高阻/悬空）时网络为1；有任何强驱动（门输出、使能的三态门等）时让位于强驱动。多个弱驱动取值冲突时为 X。',
    expression: '网络 = 强驱动值（若有），否则 1',
    example: '与三态门/总线配合，避免总线空闲时悬空；按键默认高电平。',
    in: [],
    out: [['OUT', '弱 1']]
  },
  PULLDOWN: {
    name: '下拉电阻 (Pull-Down Resistor)',
    description: '弱驱动输出0：同一网络上没有强驱动时网络为0；有强驱动时让位于强驱动。',
    expression: '网络 = 强驱动值（若有），否则 0',
    example: '与三态门/总线配合；按键默认低电平。',
    in: [],
    out: [['OUT', '弱 0']]
  },

  // ==================== 触发器 ====================
  DFF: {
    name: 'D触发器 (D Flip-Flop)',
    description: '在时钟有效沿（默认上升沿，属性 edge 可改为下降沿）把 D 的值存入 Q，其余时间保持。' + ASYNC_NOTE,
    expression: 'CLK↑: Q(n+1) = D；否则 Q(n+1) = Q(n)',
    truthTable: [
      { inputs: ['X', 'X', 1, 0], output: [1, 0] },
      { inputs: ['X', 'X', 0, 1], output: [0, 1] },
      { inputs: ['X', 'X', 1, 1], output: [1, 1] },
      { inputs: [0, '↑', 0, 0], output: [0, 1] },
      { inputs: [1, '↑', 0, 0], output: [1, 0] },
      { inputs: ['X', '非↑', 0, 0], output: [QN, QBN] }
    ],
    timing: () => genSeqTiming('DFF', ['CLK', 'D'], [CLK8, [0, 0, 1, 1, 1, 1, 0, 0, 0, 1, 1, 0, 0, 0, 1, 1]]),
    example: '用于构建寄存器、计数器、状态机等时序电路。',
    in: [['D', '数据'], ['CLK', '时钟'], ['PRE', '异步置 1（高有效，可悬空）'], ['CLR', '异步清 0（高有效，可悬空）']],
    out: [['Q', '状态'], [QB, '状态取反']],
    propNotes: { edge: EDGE_NOTE }
  },
  DLATCH: {
    name: 'D锁存器 (D Latch)',
    description: '电平敏感：EN=1 时 Q 透明地跟随 D，EN=0 时保持。' + ASYNC_NOTE,
    expression: 'EN=1: Q = D；EN=0: Q 保持',
    truthTable: [
      { inputs: ['X', 'X', 1, 0], output: [1, 0] },
      { inputs: ['X', 'X', 0, 1], output: [0, 1] },
      { inputs: ['X', 'X', 1, 1], output: [1, 1] },
      { inputs: [0, 1, 0, 0], output: [0, 1] },
      { inputs: [1, 1, 0, 0], output: [1, 0] },
      { inputs: ['X', 0, 0, 0], output: [QN, QBN] }
    ],
    example: '用于地址锁存、透明锁存设计。',
    in: [['D', '数据'], ['EN', '使能（1=透明）'], ['PRE', '异步置 1（高有效，可悬空）'], ['CLR', '异步清 0（高有效，可悬空）']],
    out: [['Q', '状态'], [QB, '状态取反']]
  },
  JKFF: {
    name: 'JK触发器 (JK Flip-Flop)',
    description: '时钟有效沿（默认上升沿）触发：J=K=0 保持，J=1/K=0 置1，J=0/K=1 置0，J=K=1 翻转。' + ASYNC_NOTE,
    expression: 'CLK↑: Q(n+1) = J·Q̄(n) + K̄·Q(n)',
    truthTable: [
      { inputs: ['X', 'X', 'X', 1, 0], output: [1, 0] },
      { inputs: ['X', 'X', 'X', 0, 1], output: [0, 1] },
      { inputs: ['X', 'X', 'X', 1, 1], output: [1, 1] },
      { inputs: [0, '↑', 0, 0, 0], output: [QN, QBN] },
      { inputs: [0, '↑', 1, 0, 0], output: [0, 1] },
      { inputs: [1, '↑', 0, 0, 0], output: [1, 0] },
      { inputs: [1, '↑', 1, 0, 0], output: [QBN, QN] },
      { inputs: ['X', '非↑', 'X', 0, 0], output: [QN, QBN] }
    ],
    example: '用于构建计数器、状态机。',
    in: [['J', '置位控制'], ['CLK', '时钟'], ['K', '复位控制'], ['PRE', '异步置 1（高有效，可悬空）'], ['CLR', '异步清 0（高有效，可悬空）']],
    out: [['Q', '状态'], [QB, '状态取反']],
    propNotes: { edge: EDGE_NOTE }
  },
  TFF: {
    name: 'T触发器 (T Flip-Flop)',
    description: '时钟有效沿（默认上升沿）触发：T=1 时翻转，T=0 时保持。' + ASYNC_NOTE,
    expression: 'CLK↑: Q(n+1) = T ⊕ Q(n)',
    truthTable: [
      { inputs: ['X', 'X', 1, 0], output: [1, 0] },
      { inputs: ['X', 'X', 0, 1], output: [0, 1] },
      { inputs: ['X', 'X', 1, 1], output: [1, 1] },
      { inputs: [0, '↑', 0, 0], output: [QN, QBN] },
      { inputs: [1, '↑', 0, 0], output: [QBN, QN] },
      { inputs: ['X', '非↑', 0, 0], output: [QN, QBN] }
    ],
    timing: () => genSeqTiming('TFF', ['CLK', 'T'], [CLK8, [1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 1, 1, 1, 1]]),
    example: 'T 接 1 即为二分频器；级联可构成异步二进制计数器。',
    in: [['T', '翻转控制'], ['CLK', '时钟'], ['PRE', '异步置 1（高有效，可悬空）'], ['CLR', '异步清 0（高有效，可悬空）']],
    out: [['Q', '状态'], [QB, '状态取反']],
    propNotes: { edge: EDGE_NOTE }
  },
  SRFF: {
    name: 'SR触发器 (SR Flip-Flop)',
    description: '时钟有效沿（默认上升沿）触发：S=1 置1，R=1 置0，S=R=0 保持；S=R=1 为禁止态，Q 与 Q̄ 同为 1，直到下一次有效的置位/复位。' + ASYNC_NOTE,
    expression: 'CLK↑: Q(n+1) = S + R̄·Q(n)（约束 S·R = 0）',
    truthTable: [
      { inputs: ['X', 'X', 'X', 1, 0], output: [1, 0] },
      { inputs: ['X', 'X', 'X', 0, 1], output: [0, 1] },
      { inputs: ['X', 'X', 'X', 1, 1], output: [1, 1] },
      { inputs: [0, '↑', 0, 0, 0], output: [QN, QBN] },
      { inputs: [0, '↑', 1, 0, 0], output: [0, 1] },
      { inputs: [1, '↑', 0, 0, 0], output: [1, 0] },
      { inputs: [1, '↑', 1, 0, 0], output: [1, 1] },
      { inputs: ['X', '非↑', 'X', 0, 0], output: [QN, QBN] }
    ],
    example: '用于基本存储、控制电路。',
    in: [['S', '置位'], ['CLK', '时钟'], ['R', '复位'], ['PRE', '异步置 1（高有效，可悬空）'], ['CLR', '异步清 0（高有效，可悬空）']],
    out: [['Q', '状态'], [QB, '状态取反']],
    propNotes: { edge: EDGE_NOTE }
  },

  // ==================== 译码编码 ====================
  DEC38: {
    name: '3-8译码器 (3-to-8 Decoder)',
    description: 'EN=1 时把 3 位输入 A 译为 8 路高电平有效的独热输出（Y[A]=1，其余为0）；EN=0 时全部输出 0。EN 悬空视为 1。',
    expression: 'Yi = EN · (A == i)',
    truthTable: [
      { inputs: ['X', 'X', 'X', 0], output: [0, 0, 0, 0, 0, 0, 0, 0] },
      ...Array.from({ length: 8 }, (_, a) => ({ inputs: [a & 1, (a >> 1) & 1, (a >> 2) & 1, 1], output: Array.from({ length: 8 }, (_, k) => (k === a ? 1 : 0)) }))
    ],
    example: '用于地址译码、外设片选。',
    in: [['A0', '地址位 0（最低位）'], ['A1', '地址位 1'], ['A2', '地址位 2'], ['EN', '使能（悬空=1）']],
    out: [seq('Y', 8, '译码结果，高电平有效')]
  },
  DEC24: {
    name: '2-4译码器 (2-to-4 Decoder)',
    description: 'EN=1 时把 2 位输入译为 4 路独热输出（高电平有效）；EN=0 时全部为 0。EN 悬空视为 1。',
    expression: 'Yi = EN · (A == i)',
    truthTable: [
      { inputs: ['X', 'X', 0], output: [0, 0, 0, 0] },
      { inputs: [0, 0, 1], output: [1, 0, 0, 0] },
      { inputs: [1, 0, 1], output: [0, 1, 0, 0] },
      { inputs: [0, 1, 1], output: [0, 0, 1, 0] },
      { inputs: [1, 1, 1], output: [0, 0, 0, 1] }
    ],
    example: '用于简化地址译码。',
    in: [['A0', '地址位 0（最低位）'], ['A1', '地址位 1'], ['EN', '使能（悬空=1）']],
    out: [['Y0', '译码结果 0'], ['Y1', '译码结果 1'], ['Y2', '译码结果 2'], ['Y3', '译码结果 3']]
  },
  DEC4_16: {
    name: '4-16译码器 (4-to-16 Decoder)',
    description: 'EN=1 时把 4 位输入译为 16 路独热输出（高电平有效）；EN=0 时全部为 0。EN 悬空视为 1。',
    expression: 'Yi = EN · (A == i)',
    example: '用于地址译码、外设片选。',
    in: [['A0', '地址位 0（最低位）'], ['A1', '地址位 1'], ['A2', '地址位 2'], ['A3', '地址位 3'], ['EN', '使能（悬空=1）']],
    out: [seq('Y', 16, '译码结果，高电平有效')]
  },
  ENC42: {
    name: '4-2优先编码器 (4-to-2 Priority Encoder)',
    description: '4 路输入按优先级 I3 > I2 > I1 > I0 编码为 2 位二进制 A1A0；有任一输入为 1 时 VALID=1，全 0 时 A=00、VALID=0。',
    expression: 'A = 最高的有效输入编号；VALID = I0+I1+I2+I3',
    truthTable: [
      { inputs: [0, 0, 0, 0], output: [0, 0, 0] },
      { inputs: [1, 0, 0, 0], output: [0, 0, 1] },
      { inputs: ['X', 1, 0, 0], output: [1, 0, 1] },
      { inputs: ['X', 'X', 1, 0], output: [0, 1, 1] },
      { inputs: ['X', 'X', 'X', 1], output: [1, 1, 1] }
    ],
    example: '用于中断优先级仲裁。',
    in: [['I0', '请求 0（最低优先级）'], ['I1', '请求 1'], ['I2', '请求 2'], ['I3', '请求 3（最高优先级）']],
    out: [['A0', '编码位 0'], ['A1', '编码位 1'], ['VALID', '有效标志（有请求时为 1）']]
  },
  ENC8_3: {
    name: '8-3优先编码器 (8-to-3 Priority Encoder)',
    description: '8 路输入按优先级 I7 最高、I0 最低编码为 3 位二进制 A2A1A0；有任一输入为 1 时 VALID=1，全 0 时 A=000、VALID=0（可用 VALID 区分“无请求”与“I0 请求”）。',
    expression: 'A = 最高的有效输入编号；VALID = OR(I0..I7)',
    truthTable: [
      { inputs: [0, 0, 0, 0, 0, 0, 0, 0], output: [0, 0, 0, 0] },
      ...Array.from({ length: 8 }, (_, k) => ({
        inputs: Array.from({ length: 8 }, (_, j) => (j < k ? 'X' : j === k ? 1 : 0)),
        output: [k & 1, (k >> 1) & 1, (k >> 2) & 1, 1]
      }))
    ],
    example: '用于中断优先级仲裁、键盘编码。',
    in: [seq('I', 8, '请求输入，I7 优先级最高')],
    out: [['A0', '编码位 0'], ['A1', '编码位 1'], ['A2', '编码位 2'], ['VALID', '有效标志（有请求时为 1）']]
  },
  BCD7SEG: {
    name: 'BCD-七段译码器 (BCD to 7-Segment)',
    description: '把 4 位二进制值（D0 为最低位）译为共阴七段码 [a,b,c,d,e,f,g]（高电平点亮），支持 0~9 与 A~F（b、d 为小写字形）。',
    expression: '[a..g] = 段码表[D3 D2 D1 D0]',
    example: '驱动 SEG7CC 共阴数码管显示 0~F。',
    in: [['D0', '数值位 0（最低位）'], ['D1', '数值位 1'], ['D2', '数值位 2'], ['D3', '数值位 3（最高位）']],
    out: [['a', '顶段'], ['b', '右上段'], ['c', '右下段'], ['d', '底段'], ['e', '左下段'], ['f', '左上段'], ['g', '中段']],
    // 列顺序为 D0..D3（与引脚一致），按数值 0..15 排列
    truthTable: Array.from({ length: 16 }, (_, v) => {
      const ins = [v & 1, (v >> 1) & 1, (v >> 2) & 1, (v >> 3) & 1]
      return { inputs: ins, output: COMPONENT_TYPES.BCD7SEG.evaluate(ins) }
    })
  },

  // ==================== 计数器 ====================
  COUNTER4: {
    name: '4位计数器 (4-Bit Counter)',
    description: '4 位同步可逆计数器（模 16）。CLK 上升沿：LOAD=1 时同步置数 Q←D，否则 UP/DOWN=1 递增、=0 递减（UP/DOWN 悬空=1，即默认递增）。RST=1 时异步清零（优先级最高）。' +
      'RCO 为进位/借位输出：递增时 Q=15 为 1，递减时 Q=0 为 1，可接下一级的使能或时钟实现级联。',
    expression: 'RST=1: Q=0；CLK↑: LOAD ? Q←D : Q←(Q±1) mod 16；RCO = UP ? (Q==15) : (Q==0)',
    example: '用于计时、地址生成、频率分频。',
    in: [['UP/DOWN', '计数方向：1=加，0=减（悬空=加）'], ['CLK', '时钟（上升沿）'], ['RST', '异步清零（高有效，可悬空）'], ['LOAD', '同步置数（高有效，可悬空）'], seq('D', 4, '置数数据')],
    out: [seq('Q', 4, '计数值，Q0 为最低位'), ['RCO', '进位/借位（计满/计空时为 1）']]
  },
  COUNTER8: {
    name: '8位计数器 (8-Bit Counter)',
    description: '8 位同步可逆计数器（模 256），行为同 COUNTER4：RST 异步清零；CLK 上升沿 LOAD=1 置数，否则 UP/DOWN=1（悬空）递增、0 递减；RCO 递增时 Q=255、递减时 Q=0 为 1。',
    expression: 'RST=1: Q=0；CLK↑: LOAD ? Q←D : Q←(Q±1) mod 256；RCO = UP ? (Q==255) : (Q==0)',
    example: '用于地址生成、频率分频、事件计数。',
    in: [['UP/DOWN', '计数方向：1=加，0=减（悬空=加）'], ['CLK', '时钟（上升沿）'], ['RST', '异步清零（高有效，可悬空）'], ['LOAD', '同步置数（高有效，可悬空）'], seq('D', 8, '置数数据')],
    out: [seq('Q', 8, '计数值，Q0 为最低位'), ['RCO', '进位/借位（计满/计空时为 1）']]
  },
  RING4: {
    name: '4位环形计数器 (4-Bit Ring Counter)',
    description: '独热码环形计数器，初始/复位值 Q0=1。每个 CLK 上升沿循环左移一位：Q0→Q1→Q2→Q3→Q0。RST=1 时异步回到 Q0=1。',
    expression: '状态循环 (Q3..Q0)：0001 → 0010 → 0100 → 1000 → 0001',
    example: '用于节拍发生器、one-hot 状态机、键盘行扫描。',
    in: [['CLK', '时钟（上升沿）'], ['RST', '异步复位到 Q0=1（可悬空）']],
    out: [seq('Q', 4, '独热状态')]
  },

  // ==================== 运算器 ====================
  HALFADDER: {
    name: '半加器 (Half Adder)',
    description: '计算两个1位二进制数的和。S为和位，C为进位。',
    expression: 'S = A ⊕ B，C = A · B',
    example: '是构建多位加法器的基本单元。',
    in: [['A', '加数A'], ['B', '加数B']],
    out: [['S', '和'], ['C', '进位']],
    gen: true
  },
  FULLADDER: {
    name: '全加器 (Full Adder)',
    description: '计算三个1位二进制数（两个加数和一个进位）的和。',
    expression: 'S = A ⊕ B ⊕ CIN，COUT = A·B + CIN·(A ⊕ B)',
    example: '级联多个全加器（低位 COUT 接高位 CIN）可以构建多位行波进位加法器。',
    in: [['A', '加数A'], ['B', '加数B'], ['CIN', '低位进位']],
    out: [['S', '和'], ['COUT', '向高位的进位']],
    gen: true
  },
  MUX2: {
    name: '2选1多路选择器 (2-to-1 Multiplexer)',
    description: 'EN=1 时根据选择信号 S 输出 I0（S=0）或 I1（S=1）；EN=0 时输出 0。EN 悬空视为 1。',
    expression: 'Y = EN · (S̄·I0 + S·I1)',
    truthTable: [
      { inputs: ['X', 'X', 'X', 0], output: [0] },
      { inputs: [0, 'X', 0, 1], output: [0] },
      { inputs: [1, 'X', 0, 1], output: [1] },
      { inputs: ['X', 0, 1, 1], output: [0] },
      { inputs: ['X', 1, 1, 1], output: [1] }
    ],
    example: '用于数据选择、总线切换、条件信号路由。',
    in: [['I0', '数据 0（S=0 时选中）'], ['I1', '数据 1（S=1 时选中）'], ['S', '选择'], ['EN', '使能（悬空=1）']],
    out: [['Y', '选中的数据']]
  },
  MUX4: {
    name: '4选1多路选择器 (4-to-1 MUX)',
    description: 'EN=1 时根据 S1S0 从 D0~D3 中选择一路输出；EN=0 时输出 0。EN 悬空视为 1。',
    expression: 'Y = EN · D[S1 S0]',
    truthTable: [
      { inputs: ['X', 'X', 'X', 'X', 'X', 'X', 0], output: [0] },
      ...[0, 1, 2, 3].flatMap(s => [0, 1].map(v => ({
        inputs: [0, 1, 2, 3].map(k => (k === s ? v : 'X')).concat([s & 1, (s >> 1) & 1, 1]),
        output: [v]
      })))
    ],
    example: '用于数据总线选择、ALU 操作数选择。',
    in: [seq('D', 4, '数据'), ['S0', '选择位 0'], ['S1', '选择位 1'], ['EN', '使能（悬空=1）']],
    out: [['Y', '选中的数据']]
  },
  MUX8: {
    name: '8选1多路选择器 (8-to-1 Multiplexer)',
    description: 'EN=1 时根据 S2S1S0 从 D0~D7 中选择一路输出；EN=0 时输出 0。EN 悬空视为 1。',
    expression: 'Y = EN · D[S2 S1 S0]',
    example: '用于数据选择、用 MUX 实现任意 3 变量逻辑函数。',
    in: [seq('D', 8, '数据'), ['S0', '选择位 0'], ['S1', '选择位 1'], ['S2', '选择位 2'], ['EN', '使能（悬空=1）']],
    out: [['Y', '选中的数据']]
  },
  DEMUX2: {
    name: '1转2解复用器 (1-to-2 DEMUX)',
    description: 'EN=1 时把数据 D 送到 S 选中的那一路（S=0→Y0，S=1→Y1），另一路为 0；EN=0 时两路都为 0。EN 悬空视为 1。',
    expression: 'Y0 = EN·S̄·D，Y1 = EN·S·D',
    truthTable: [
      { inputs: ['X', 'X', 0], output: [0, 0] },
      { inputs: [0, 0, 1], output: [0, 0] },
      { inputs: [1, 0, 1], output: [1, 0] },
      { inputs: [0, 1, 1], output: [0, 0] },
      { inputs: [1, 1, 1], output: [0, 1] }
    ],
    example: '用于数据路由。',
    in: [['D', '数据'], ['S', '选择'], ['EN', '使能（悬空=1）']],
    out: [['Y0', 'S=0 时等于 D'], ['Y1', 'S=1 时等于 D']]
  },
  DEMUX8: {
    name: '1转8多路分配器 (1-to-8 Demultiplexer)',
    description: 'EN=1 时把数据 D 送到 S2S1S0 选中的 Y 引脚，其余为 0；EN=0 时全部为 0。EN 悬空视为 1。',
    expression: 'Y[S] = EN · D，其余为 0',
    example: '用于数据路由、带数据的地址译码。',
    in: [['D', '数据'], ['S0', '选择位 0'], ['S1', '选择位 1'], ['S2', '选择位 2'], ['EN', '使能（悬空=1）']],
    out: [seq('Y', 8, '分配结果')]
  },
  ALU4: {
    name: '4位ALU (4-Bit ALU)',
    description: '4 位算术逻辑单元，S2S1S0 选择 8 种运算（与 ALU8 统一）：0=ADD 1=SUB 2=AND 3=OR 4=XOR 5=NOT 6=SHL 7=SHR。' +
      '进位约定：ADD 时 F=A+B+CIN，COUT=进位；SUB 时 F=A−B−CIN（CIN 为借位输入，悬空=0），COUT=¬借位（无借位时为 1，同 6502/ARM）；' +
      '多片级联做减法时，低位片的 COUT 需经非门后接高位片的 CIN。SHL：CIN 移入最低位，COUT=移出的最高位；SHR：CIN 移入最高位，COUT=移出的最低位；逻辑运算 COUT=0。' +
      'ZERO=结果为 0；N=结果最高位（符号）；V=有符号溢出（仅 ADD/SUB 有效，其余为 0）。',
    expression: 'S: 0=A+B+CIN 1=A−B−CIN 2=A&B 3=A|B 4=A^B 5=~A 6=(A<<1)|CIN 7=(A>>1)|(CIN<<3)',
    example: 'CPU 数据通路的核心运算部件；两片级联可组成 8 位 ALU。',
    in: [seq('A', 4, '操作数 A'), seq('B', 4, '操作数 B'), ['S0', '操作码位 0'], ['S1', '操作码位 1'], ['S2', '操作码位 2'], ['CIN', '进位/借位/移入位（可悬空=0）']],
    out: [seq('F', 4, '运算结果'), ['COUT', '进位（SUB 时为 ¬借位）'], ['ZERO', '零标志'], ['N', '负标志（结果最高位）'], ['V', '有符号溢出']]
  },
  ALU8: {
    name: '8位ALU (8-Bit ALU)',
    description: '8 位算术逻辑单元，操作码与进位约定同 ALU4：0=ADD 1=SUB 2=AND 3=OR 4=XOR 5=NOT 6=SHL 7=SHR；SUB 时 COUT=¬借位，级联减法时低位 COUT 经非门接高位 CIN。ZERO/N/V 为零、负、有符号溢出标志。',
    expression: 'S: 0=A+B+CIN 1=A−B−CIN 2=A&B 3=A|B 4=A^B 5=~A 6=(A<<1)|CIN 7=(A>>1)|(CIN<<7)',
    example: '8 位 CPU 数据通路的核心运算部件。',
    in: [seq('A', 8, '操作数 A'), seq('B', 8, '操作数 B'), ['S0', '操作码位 0'], ['S1', '操作码位 1'], ['S2', '操作码位 2'], ['CIN', '进位/借位/移入位（可悬空=0）']],
    out: [seq('F', 8, '运算结果'), ['COUT', '进位（SUB 时为 ¬借位）'], ['ZERO', '零标志'], ['N', '负标志（结果最高位）'], ['V', '有符号溢出']]
  },
  ADDSUB4: {
    name: '4位加减法器 (4-Bit Add/Sub)',
    description: 'MODE=0 做加法 S=A+B；MODE=1 做补码减法 S=A−B（内部为 A+¬B+1），此时 COUT=¬借位（A≥B 时为 1）。ZERO=结果为 0，OV=有符号溢出。',
    expression: 'MODE=0: S=A+B；MODE=1: S=A+¬B+1 = A−B',
    example: '用于简单 ALU 的算术部分、补码运算教学。',
    in: [seq('A', 4, '操作数 A'), seq('B', 4, '操作数 B'), ['MODE', '0=加，1=减']],
    out: [seq('S', 4, '结果'), ['COUT', '进位（减法时为 ¬借位）'], ['ZERO', '零标志'], ['OV', '有符号溢出']]
  },
  ADD8: {
    name: '8位加法器 (8-Bit Adder)',
    description: '8 位带进位加法器：S=A+B+CIN，COUT 为第 8 位进位，OV 为有符号溢出。',
    expression: '{COUT, S} = A + B + CIN',
    example: '用于 8 位加法、地址计算；两片级联（COUT→CIN）可做 16 位加法。',
    in: [seq('A', 8, '加数 A'), seq('B', 8, '加数 B'), ['CIN', '低位进位（可悬空=0）']],
    out: [seq('S', 8, '和'), ['COUT', '进位'], ['OV', '有符号溢出']]
  },
  COMP4: {
    name: '4位比较器 (4-Bit Comparator)',
    description: '按无符号数比较两个 4 位数，输出 GT(A>B)、EQ(A=B)、LT(A<B)，三者恰有一个为 1。',
    expression: 'GT = A>B，EQ = A=B，LT = A<B',
    example: '用于条件判断、排序。',
    in: [seq('A', 4, '数 A'), seq('B', 4, '数 B')],
    out: [['GT', 'A>B'], ['EQ', 'A=B'], ['LT', 'A<B']]
  },
  COMP8: {
    name: '8位比较器 (8-Bit Comparator)',
    description: '按无符号数比较两个 8 位数，输出顺序与 COMP4 统一为 GT、EQ、LT（旧版顺序为 LT/EQ/GT，旧存档会自动迁移）。',
    expression: 'GT = A>B，EQ = A=B，LT = A<B',
    example: '用于条件判断、数值比较。',
    in: [seq('A', 8, '数 A'), seq('B', 8, '数 B')],
    out: [['GT', 'A>B'], ['EQ', 'A=B'], ['LT', 'A<B']]
  },
  SHIFT4: {
    name: '4位移位器 (4-Bit Shifter)',
    description: '组合逻辑移位器：DIR=0 左移、DIR=1 逻辑右移，移位量 S1S0 = 0~3，空出的位补 0，移出的位丢弃。',
    expression: 'DIR=0: Q = (D << S) & 0xF；DIR=1: Q = D >> S',
    example: '用于快速乘除 2 的幂。',
    in: [seq('D', 4, '数据'), ['S0', '移位量位 0'], ['S1', '移位量位 1'], ['DIR', '方向：0=左移，1=右移']],
    out: [seq('Q', 4, '移位结果')]
  },

  // ==================== 存储器 ====================
  REG4: {
    name: '4位寄存器 (4-Bit Register)',
    description: 'CLK 上升沿且 LOAD=1 时把 D0~D3 存入，否则保持。',
    expression: 'CLK↑ 且 LOAD=1: Q ← D',
    example: '用于数据暂存、流水线。',
    in: [seq('D', 4, '数据'), ['CLK', '时钟（上升沿）'], ['LOAD', '加载使能']],
    out: [seq('Q', 4, '寄存的数据')]
  },
  REG8: {
    name: '8位寄存器 (8-Bit Register)',
    description: '8 位并行寄存器：CLK 上升沿且 LOAD=1 时锁存 D0~D7，否则保持。',
    expression: 'CLK↑ 且 LOAD=1: Q ← D',
    example: '用于 8 位数据暂存、累加器、流水线级。',
    in: [seq('D', 8, '数据'), ['CLK', '时钟（上升沿）'], ['LOAD', '加载使能']],
    out: [seq('Q', 8, '寄存的数据')]
  },
  SHIFT_REG8: {
    name: '8位移位寄存器 (8-Bit Shift Register)',
    description: '8 位同步移位寄存器，所有操作都在 CLK 上升沿发生：LOAD=1 时并行置入 D0~D7；LOAD=0 时左移一位（Q0←SER，原 Q7 移出丢弃）。',
    expression: 'CLK↑: LOAD ? Q←D : Q←{Q6..Q0, SER}',
    example: '用于串并转换、延时线、LED 流水灯。',
    in: [['SER', '串行数据（移入 Q0，可悬空）'], ['CLK', '时钟（上升沿）'], ['LOAD', '并行加载（可悬空）'], seq('D', 8, '并行数据')],
    out: [seq('Q', 8, '寄存的数据')]
  },
  LATCH_8: {
    name: '8位透明锁存器 (8-Bit Transparent Latch)',
    description: '8 位电平触发锁存器：EN=1 时 Q 透明地跟随 D，EN=0 时保持最后的值。',
    expression: 'EN=1: Q = D；EN=0: Q 保持',
    example: '用于地址锁存、I/O 输出锁存。',
    in: [seq('D', 8, '数据'), ['EN', '使能（1=透明）']],
    out: [seq('Q', 8, '锁存的数据')]
  },
  RAM164: {
    name: '16×4 随机存储器 (RAM)',
    description: '16 字×4 位读写存储器。CLK 上升沿且 WE=1 时把 D 写入 mem[A]；输出 Q 始终为 mem[A]（组合读）。可在存储器编辑器中查看/修改内容。',
    expression: 'CLK↑ 且 WE=1: mem[A] ← D；Q = mem[A]',
    example: '用于小型数据存储、寄存器堆。',
    in: [seq('D', 4, '写入数据'), seq('A', 4, '地址'), ['WE', '写使能'], ['CLK', '写时钟（上升沿）']],
    out: [seq('Q', 4, '读出数据')]
  },
  ROM164: {
    name: '16×4 只读存储器 (ROM)',
    description: '16 字×4 位只读存储器，默认内容为 mem[i]=i，可在存储器编辑器中修改；复位仿真不会清除内容。',
    expression: 'Q = mem[A]',
    example: '用于查表、固定码本、微程序。',
    in: [seq('A', 4, '地址')],
    out: [seq('Q', 4, '读出数据')]
  },
  ROM32K: {
    name: '32KB只读存储器 (32K×8 ROM)',
    description: '32K×8 位只读存储器，15 位地址，组合读出；内容可在存储器编辑器中修改，复位不清除。',
    expression: 'D = mem[A14..A0]',
    example: '用于程序存储、固件、大型查表。',
    in: [seq('A', 15, '地址')],
    out: [seq('D', 8, '读出数据')]
  },
  SRAM32K: {
    name: '32KB静态存储器 (32K×8 SRAM)',
    description: '32K×8 位静态 RAM，共 26 个输入引脚：A0~A14 地址、D0~D7 写入数据、WE、OE、CLK（第 26 脚，旧版误用 D7 作时钟）。CLK 上升沿且 WE=1 时 mem[A]←D；OE=1（悬空即为 1）时 Q 输出 mem[A]，OE=0 时 Q 为高阻 Z，可直接挂在共享总线上。',
    expression: 'CLK↑ 且 WE=1: mem[A] ← D；OE=1: Q = mem[A]，OE=0: Q = Z',
    example: '用于数据存储、显存、缓存。',
    in: [seq('A', 15, '地址'), seq('D', 8, '写入数据'), ['WE', '写使能'], ['OE', '读出使能（悬空=1，为 0 时 Q 高阻）'], ['CLK', '写时钟（上升沿）']],
    out: [seq('Q', 8, '读出数据（OE=0 时高阻）')]
  },

  // ==================== 总线 ====================
  TRISTATE: {
    name: '三态缓冲器 (Tri-State Buffer)',
    description: 'EN=1 时 Y=D；EN=0 时 Y 为高阻 Z（不驱动网络）。多个三态门可接到同一网络，同一时刻只应有一个使能；若两个强驱动取值不同，网络为冲突 X。',
    expression: 'EN=1: Y = D；EN=0: Y = Z',
    truthTable: [
      { inputs: ['X', 0], output: ['Z'] },
      { inputs: [0, 1], output: [0] },
      { inputs: [1, 1], output: [1] }
    ],
    example: '用于总线共享、多路驱动；配合 PULLUP/PULLDOWN 定义总线空闲电平。',
    in: [['D', '数据'], ['EN', '使能']],
    out: [['Y', '数据或高阻 Z']]
  },
  BUSSWITCH: {
    name: '总线开关 (Bus Switch)',
    description: '4 位三态总线开关：EN=1 时 Y=D，EN=0 时 Y0~Y3 全部为高阻 Z。',
    expression: 'EN=1: Y = D；EN=0: Y = Z',
    example: '用于总线隔离、多个 4 位源分时驱动同一总线。',
    in: [seq('D', 4, '数据'), ['EN', '使能']],
    out: [seq('Y', 4, '数据或高阻 Z')]
  },
  TRI_BUFFER_8: {
    name: '8位三态缓冲器 (8-Bit Tri-State Buffer)',
    description: '8 位三态缓冲器：EN=1 时 Q=D，EN=0 时 Q0~Q7 全部为高阻 Z。',
    expression: 'EN=1: Q = D；EN=0: Q = Z',
    example: '用于把寄存器/存储器挂到共享 8 位总线上。',
    in: [seq('D', 8, '数据'), ['EN', '使能']],
    out: [seq('Q', 8, '数据或高阻 Z')]
  },
  BUS_TRANSCEIVER: {
    name: '8位总线收发器 (8-Bit Bus Transceiver)',
    description: '双向总线收发器（类似 74HC245），由于仿真中引脚是单向的，每一侧分为输入引脚（A/B）和三态驱动引脚（XA/XB）：' +
      'EN=1 且 DIR=0 时 A→B，XB 输出 A，XA 高阻；EN=1 且 DIR=1 时 B→A，XA 输出 B，XB 高阻；EN=0 时 XA、XB 全部高阻。把 A 与 XA 接到同一网络、B 与 XB 接到同一网络即可得到双向总线。',
    expression: 'EN=0: XA=XB=Z；DIR=0: XB=A, XA=Z；DIR=1: XA=B, XB=Z',
    example: '用于双向数据总线驱动、CPU 与外设互联。',
    in: [seq('A', 8, 'A 侧数据'), seq('B', 8, 'B 侧数据'), ['DIR', '方向：0=A→B，1=B→A'], ['EN', '使能']],
    out: [seq('XA', 8, 'A 侧驱动（DIR=1 时等于 B）'), seq('XB', 8, 'B 侧驱动（DIR=0 时等于 A）')]
  },
  BUS4: {
    name: '4位总线显示 (4-Bit Bus Display)',
    description: '以十六进制显示 4 位输入的数值（D0 为最低位）。',
    expression: '显示 = 0x(D3..D0)',
    example: '用于观察 4 位总线数据。',
    in: [seq('D', 4, '数值位')],
    out: []
  },
  BUS8: {
    name: '8位总线显示 (8-Bit Bus Display)',
    description: '以十六进制显示 8 位输入的数值（D0 为最低位）。',
    expression: '显示 = 0x(D7..D0)',
    example: '用于观察 8 位数据总线。',
    in: [seq('D', 8, '数值位')],
    out: []
  },

  // ==================== 时钟控制 ====================
  CLOCK: {
    name: '时钟信号发生器 (Clock)',
    description: '产生周期性方波。频率单位为“每秒仿真速度下的 Hz”，实际周期 = round(仿真速度/频率) 个仿真拍（至少 2 拍，频率上限为仿真速度的一半）；可配置占空比、相位和启用。' +
      'EN 输入悬空视为 1；EN=0 时时钟停在当前电平。',
    expression: '周期 T = round(clockSpeed / frequency) 拍，高电平 ≈ T × dutyCycle%',
    timingDiagram: 'CLK: __‾‾__‾‾__‾‾__‾‾（占空比 50%）',
    example: '为触发器、计数器、CPU 等时序元件提供时钟。双击可打开时钟设置。',
    in: [['EN', '时钟使能（悬空=1）']],
    out: [['CLK', '方波']],
    propNotes: { frequency: '时钟频率', dutyCycle: '高电平占比', phase: '相位偏移（多时钟错相使用）', enabled: '关闭后停止翻转' }
  },
  OSCILLATOR: {
    name: '独立振荡器 (Oscillator)',
    description: '与 CLOCK 相同的方波发生器（默认 2Hz），但没有 EN 输入，只能通过属性 enabled 启停。',
    expression: '周期 T = round(clockSpeed / frequency) 拍',
    example: '为电路提供第二个独立时钟源。',
    in: [],
    out: [['OUT', '方波']],
    propNotes: { frequency: '振荡频率', dutyCycle: '高电平占比', phase: '相位偏移', enabled: '关闭后停止翻转' }
  },
  CLOCKDIVIDER: {
    name: '时钟分频器 (Clock Divider)',
    description: '把输入时钟 N 分频（f_out = f_in / N，N 由属性 divideBy 设置，默认 2）：每 N 个 CLK 上升沿输出 1 个周期，N 为偶数时占空比 50%，N 为奇数时高电平占 ⌊N/2⌋ 个输入周期；N=1 时直通。RST=1 时计数清零、输出 0。',
    expression: 'f_out = f_in / N',
    timing: () => genSeqTiming('CLOCKDIVIDER', ['CLK'], [CLK8]),
    example: '用于降低时钟频率、产生节拍。双击可设置分频系数。',
    in: [['CLK', '被分频的时钟（上升沿计数）'], ['RST', '复位（可悬空）']],
    out: [['OUT', '分频后的时钟']],
    propNotes: { divideBy: '分频系数 N' }
  },
  PWM_GENERATOR: {
    name: 'PWM发生器 (PWM Generator)',
    description: '对 CLK 上升沿计数产生 PWM：一个周期为 period 个时钟沿，其中前 round(period × duty / 100) 个时钟沿输出高电平。EN=0 时输出 0（EN 悬空=1）。',
    expression: 'OUT = EN · (计数值 < round(period × duty%))，计数值 = CLK↑ 次数 mod period',
    example: '用于 LED 调光、电机调速、简易 D/A 转换（配合示波器观察）。',
    in: [['EN', '使能（悬空=1）'], ['CLK', '计数时钟（上升沿）']],
    out: [['OUT', 'PWM 波形']],
    propNotes: { period: '每个 PWM 周期包含的时钟沿数', duty: '高电平占比（0~100）' }
  },

  // ==================== 分支节点 ====================
  TJUNCTION: {
    name: 'T型分支节点 (T-Junction)',
    description: '1 入 2 出的分支节点，把输入原样复制到两个输出（输入高阻时输出也为高阻）。已不推荐使用：同一输出可直接连多根线，保留仅为兼容旧文件。',
    expression: 'O0 = O1 = IN',
    example: '旧电路中用于一根线分叉到两路。',
    in: [['IN', '被分叉的信号']],
    out: [['O0', '分支 0'], ['O1', '分支 1']]
  },
  CROSSJUNCTION: {
    name: '十字分支节点 (Cross Junction)',
    description: '1 入 3 出的分支节点，把输入原样复制到三个输出（输入高阻时输出也为高阻）。已不推荐使用，保留仅为兼容旧文件。',
    expression: 'O0 = O1 = O2 = IN',
    example: '旧电路中用于一根线分叉到三路。',
    in: [['IN', '被分叉的信号']],
    out: [['O0', '分支 0'], ['O1', '分支 1'], ['O2', '分支 2']]
  },

  // ==================== CPU 与编程 ====================
  CPU: {
    name: '8位CPU (8-Bit CPU)',
    description: '8 位教学 CPU：8 个 8 位寄存器 R0~R7（R7 兼作栈指针 SP，复位 0xFF），标志 Z/C/N/V（减法/比较时 C=无借位），16 位指令字，程序取自绑定的 ROM256（属性 romId，留空=电路中第一个 ROM256），内置 256 字节数据 RAM（栈也在其中），256 个独立 I/O 端口。' +
      `RST=1 复位寄存器/PC/SP/IE/数据 RAM（保留断点），autoRun=true 时复位后自动运行；RUN 上升沿开始运行或从 HALT 继续；IRQ 为电平有效中断请求，与挂在本 CPU 上的外设 IRQ 相或，IE=1 时在指令边界压栈 PC、FLAGS 并跳转到 ${hex(IRQ_VECTOR)}。` +
      '时钟来源 clockSource：pin=每个 CLK 上升沿执行一条指令；tick=每个仿真拍执行一条；auto（默认）=CLK 已连线时按 CLK，否则按仿真拍。' +
      'I/O 外设通过端口映射挂接：props.cpuId 为空的外设挂在所有 CPU 上。',
    expression: '', // 由下方根据 ISA 自动生成
    example: `双击 CPU 打开调试器，双击 ROM256 编写汇编程序。默认端口：TIMER ${hex(basePort('TIMER'))}~${hex(basePort('TIMER') + 2)}、EXT_RAM ${hex(basePort('EXT_RAM'))}~${hex(basePort('EXT_RAM') + 2)}、IO_PORT ${hex(basePort('IO_PORT'))}~${hex(basePort('IO_PORT') + 2)}、UART ${hex(basePort('UART'))}~${hex(basePort('UART') + 1)}、IO_BRIDGE 译码 ${hex(basePort('IO_BRIDGE'))}~${hex(basePort('IO_BRIDGE') + 15)}。例：LDI R0, 'A' / OUT R0, ${hex(basePort('UART'))} 向串口发送字符。`,
    in: [['CLK', '时钟（clockSource=pin/auto 时使用）'], ['RST', '复位（高有效）'], ['IRQ', '外部中断请求（电平有效）'], ['RUN', '运行（上升沿开始/继续）']],
    out: [['Z', '零标志'], ['C', '进位标志（减法为无借位）'], ['HALT', '已停机'], ['RUN', '正在运行（运行且未停机）'], ['N', '负标志'], ['V', '溢出标志']],
    propNotes: { romId: '绑定的程序 ROM', autoRun: '复位/加载后自动开始运行', clockSource: 'auto=CLK 已连线时按 CLK 否则按仿真拍；pin=按 CLK 上升沿；tick=每拍一条' }
  },
  INSTRUCTION_EXECUTOR: {
    name: '指令执行器 (Instruction Executor)',
    description: 'CPU 的“寄存器显示”变体：与 CPU 共用同一执行核心、ISA、引脚协议和外设总线，额外把属性 showReg 选定的寄存器（默认 R0）输出到 Q0~Q7，便于直接接 LED/数码管观察运算结果。没有 N/V 引脚。',
    expression: 'Q = 所选寄存器的值；Z/C/HALT/RUN 同 CPU',
    example: '运行程序时把 Q0~Q7 接到 HEXDISPLAY，直观观察累加、计数结果。双击打开调试器。',
    in: [['CLK', '时钟（clockSource=pin/auto 时使用）'], ['RST', '复位（高有效）'], ['IRQ', '外部中断请求（电平有效）'], ['RUN', '运行（上升沿开始/继续）']],
    out: [seq('Q', 8, '所选寄存器的值'), ['Z', '零标志'], ['C', '进位标志'], ['HALT', '已停机'], ['RUN', '正在运行']],
    propNotes: { romId: '绑定的程序 ROM', autoRun: '复位/加载后自动开始运行', clockSource: '同 CPU', showReg: '输出到 Q0~Q7 的寄存器' }
  },
  ROM256: {
    name: '256×16程序ROM (Program ROM)',
    description: '256 字×16 位程序存储器，由汇编器烧录（双击编辑汇编源码）。CPU 取指直接读取 ROM 内容、不经过引脚；引脚为组合读：D = ROM[A]，可用于观察或作通用查表 ROM。CPU 不能写 ROM（ST/STX 写的是 CPU 内置数据 RAM），LDP 指令可读取 ROM 低 8 位常量。复位不清除程序。',
    expression: 'D15..D0 = ROM[A7..A0]',
    example: '存放 CPU 执行的程序与 .db 常量表。',
    in: [seq('A', 8, '地址')],
    out: [seq('D', 16, '指令字')]
  },

  // ==================== I/O 外设 ====================
  IO_BRIDGE: {
    name: 'I/O地址译码锁存器 (I/O Decoder)',
    description: `监听所属 CPU 的全部 OUT 写事件：当 (端口 & mask) == (basePort & mask) 时，CS 输出一个时钟拍的高脉冲，A0~A3 给出端口号低 4 位，D0~D7 锁存写入的数据（保持到下一次匹配的写入）。默认 basePort=${hex(basePort('IO_BRIDGE'))}、mask=0xF0，即译码端口 0x00~0x0F。` +
      '只译码不拦截：同一端口上的其它外设照常处理。不响应 IN（读这些端口得 0）。RST=1 清除锁存内容。CLK 引脚目前不参与译码（CS 按仿真拍清除），可悬空。',
    expression: '匹配写 OUT Rs, port：CS=1（1 拍），A = port & 0x0F，D = Rs',
    example: 'CPU 通过 OUT 驱动 LCD1602：D0~D7 接数据线，用 A0 作 RS、CS 产生 E 脉冲。',
    in: [['CLK', '保留（当前不参与译码）'], ['RST', '清除锁存（高有效）']],
    out: [['CS', '片选脉冲'], seq('A', 4, '端口号低 4 位'), seq('D', 8, '锁存的写入数据')],
    propNotes: { basePort: '译码基址', mask: '参与比较的地址位（1=比较）', cpuId: '只监听指定 CPU' }
  },
  EXT_RAM: {
    name: '256×8外部RAM (External RAM)',
    description: `256 字节外部 RAM，可同时用两种方式访问同一块存储：① CPU 端口：base+0 ADDR（地址寄存器，读写）、base+1 DATA（写 mem[ADDR]←值；读 值←mem[ADDR]）、base+2 CTRL（bit1 自增：每次读/写 DATA 后 ADDR+1；写 bit2=1 清空 RAM），默认 base=${hex(basePort('EXT_RAM'))}；` +
      '② 引脚直连：CLK 上升沿且 WE=1 时 mem[A]←DIN，输出 D0~D7 始终为 mem[A]。',
    expression: `端口 ${hex(basePort('EXT_RAM'))}=ADDR ${hex(basePort('EXT_RAM') + 1)}=DATA ${hex(basePort('EXT_RAM') + 2)}=CTRL；引脚 CLK↑&WE: mem[A]←DIN，D = mem[A]`,
    example: 'CPU 扩展数据存储器；或作为纯硬件的 256×8 RAM 使用。',
    in: [seq('A', 8, '引脚地址'), ['WE', '引脚写使能'], ['CLK', '引脚写时钟（上升沿）'], seq('DIN', 8, '引脚写入数据')],
    out: [seq('D', 8, 'mem[A] 读出数据')],
    propNotes: { basePort: '端口基址（占用 base~base+2）', cpuId: '只挂在指定 CPU 上' }
  },
  IO_PORT: {
    name: '通用I/O端口 (GPIO Port)',
    description: `8 位 GPIO，默认 base=${hex(basePort('IO_PORT'))}：base+0 DATA（写：输出寄存器 OUT；读：(PIN & ~DDR) | (OUT & DDR)）、base+1 DDR（方向寄存器，1=该位为输出，复位值由 ddrReset 决定，默认 0xFF 全部为输出）、base+2 PIN（只读，D0~D7 引脚电平）。` +
      '引脚：D0~D7 为外部输入，Q0~Q7 = OUT & DDR（被设为输入的位输出 0）。',
    expression: `端口 ${hex(basePort('IO_PORT'))}=DATA ${hex(basePort('IO_PORT') + 1)}=DDR ${hex(basePort('IO_PORT') + 2)}=PIN；Q = OUT & DDR`,
    example: 'Q0~Q7 接 LED_BAR8 显示，D0~D7 接 DIPSW/按键读入。',
    in: [seq('D', 8, '外部引脚电平（CPU 经 PIN/DATA 读取）')],
    out: [seq('Q', 8, 'OUT & DDR')],
    propNotes: { basePort: '端口基址（占用 base~base+2）', cpuId: '只挂在指定 CPU 上', ddrReset: '方向寄存器复位值' }
  },
  TIMER: {
    name: '定时器 (Timer)',
    description: `可编程 8 位定时器，默认 base=${hex(basePort('TIMER'))}：base+0 STATUS（读：bit0 IF 到期标志（读后清零）、bit1 RUNNING；写任意值清 IF）、base+1 PRELOAD（写：装载值，0 表示 256；读：当前计数值）、` +
      'base+2 CMD（bit0 START 装载并启动、bit1 STOP、bit2 PERIODIC 周期自动重装、bit[6:4] 预分频 2^n、bit7 清 IF）。运行时每个计数时钟（clockSource=tick 为每仿真拍，pin 为 CLK 上升沿）经预分频后减 1，减到 0 时置 IF（IRQ 输出 1，向 CPU 请求中断）并翻转 OUT。',
    expression: `端口 ${hex(basePort('TIMER'))}=STATUS ${hex(basePort('TIMER') + 1)}=PRELOAD ${hex(basePort('TIMER') + 2)}=CMD；到期周期 = PRELOAD × 2^预分频 个计数时钟`,
    example: '周期性中断、计时；OUT 引脚可直接输出方波。',
    in: [['CLK', '计数时钟（clockSource=pin 时使用）']],
    out: [['IRQ', '中断请求（IF）'], ['OUT', '每次到期翻转']],
    propNotes: { basePort: '端口基址（占用 base~base+2）', cpuId: '只挂在指定 CPU 上', clockSource: 'tick=每仿真拍计数；pin=CLK 上升沿计数' }
  },
  UART: {
    name: 'UART串口 (UART 8N1)',
    description: `8N1 异步串口（起始位 0、8 数据位低位先发、停止位 1），每位持续 baudDiv 个波特率时钟（clockSource=tick 为仿真拍，pin 为 CLK 上升沿），收发各有 16 字节 FIFO。默认 base=${hex(basePort('UART'))}：` +
      'base+0 DATA（写：压入发送 FIFO；读：取出接收 FIFO，空时为 0）、base+1 STATUS/CTRL（读：bit0 RX_READY、bit1 TX_READY(FIFO 未满)、bit2 TX_BUSY、bit3 帧错误、bit4 溢出；写：bit0 RXIE 收到数据时中断、bit1 TXIE 发送完毕时中断、bit7 清错误标志）。' +
      '已发送的字符同时显示在 UART 终端面板中，终端键入的字符直接进入接收 FIFO。RST=1 清空 FIFO 与状态。',
    expression: `端口 ${hex(basePort('UART'))}=DATA ${hex(basePort('UART') + 1)}=STATUS/CTRL；TX 帧 = 0, D0..D7, 1`,
    example: '把两个 UART 的 TX/RX 交叉相连实现通信；或用终端与 CPU 程序交互。',
    in: [['CLK', '波特率时钟（clockSource=pin 时使用）'], ['RST', '复位（高有效）'], ['RX', '串行接收（悬空=1 空闲）']],
    out: [['TX', '串行发送（空闲为 1）'], ['RX_READY', '接收 FIFO 非空'], ['IRQ', '中断请求'], ['TX_BUSY', '正在发送或 FIFO 非空']],
    propNotes: { basePort: '端口基址（占用 base~base+1）', cpuId: '只挂在指定 CPU 上', baudDiv: '每个数据位持续的时钟数', clockSource: 'tick=仿真拍；pin=CLK 上升沿' }
  },

  // ==================== 其他 ====================
  TEXT: {
    name: '文本说明 (Text Annotation)',
    description: '电路图上的文本注释，不参与仿真。双击可编辑文字。',
    expression: '',
    example: '用于电路图标注、说明。',
    in: [],
    out: []
  }
}

// CPU 指令集摘要（来自 src/sim/isa.js，保持同步）
{
  const docs = getInstructionDocs()
  const names = [...new Set(docs.map(d => d.id))]
  const alias = Object.keys(ALIASES || {})
  RAW.CPU.expression = `指令集（${names.length} 条）：${names.join(' ')}` + (alias.length ? `；别名：${alias.join(' ')}` : '')
  RAW.INSTRUCTION_EXECUTOR.expression = RAW.CPU.expression + '；' + RAW.INSTRUCTION_EXECUTOR.expression
}

// ---------- 可配置属性说明 ----------
function configLines(type, notes = {}) {
  const schema = COMPONENT_TYPES[type]?.props || {}
  return Object.entries(schema).map(([key, s]) => {
    let t = `${s.label || key}（${key}）：默认 ${JSON.stringify(s.default)}`
    if (s.type === 'int' && (s.min !== undefined || s.max !== undefined)) t += `，范围 ${s.min ?? ''}~${s.max ?? ''}`
    if (s.type === 'enum' && Array.isArray(s.options)) t += `，可选 ${s.options.join(' / ')}`
    if (notes[key]) t += `。${notes[key]}`
    return t
  })
}

function build() {
  const out = {}
  for (const [type, r] of Object.entries(RAW)) {
    const def = COMPONENT_TYPES[type]
    let truthTable = r.truthTable || []
    let timingDiagram = r.timingDiagram || ''
    if (r.gen && def) {
      truthTable = genTable(type)
      if (!timingDiagram) timingDiagram = genTiming(type)
    }
    if (r.timing && def) timingDiagram = r.timing()
    out[type] = {
      name: r.name,
      description: r.description,
      truthTable,
      expression: r.expression || '',
      timingDiagram,
      example: r.example || '',
      pins: [...pinLines(r.in, '输入', truthTable.length > 0), ...pinLines(r.out, '输出', truthTable.length > 0)],
      ports: { inputs: expandPins(r.in), outputs: expandPins(r.out) },
      config: configLines(type, r.propNotes)
    }
  }
  return out
}

export const COMPONENT_DETAILS = build()
