// ==================== 元件定义（单一数据源） ====================
// 字段约定（见 fix-contract.md 2.2）：
//   inputs/outputs      端口数；新增引脚一律追加到末尾（兼容旧存档）
//   portLabels          { inputs: [...], outputs: [...] }，长度必须与端口数一致（有测试断言）
//   inputDefaults       { [index]: 0|1 } 输入悬空（Z）时读到的值
//   optionalInputs      [index...] 允许悬空的输入（错误检测不报悬空），见文件末尾 OPTIONAL_INPUTS
//   role                'input' | 'output' | 'power' | 'logic' | 'junction' | 'text'
//   isMemory            时序/有状态元件为 true（真值表、环路检测据此判断）
//   clockPins           时钟输入下标（Canvas 着色；引擎对 clockPins[0] 做边沿检测）
//   props               实例可配置属性 schema；实例值存 comp.props[key]
//   tristate / weak     输出可能为高阻 / 输出为弱驱动（上拉/下拉）
//   evaluate(ins, state, comp, sig)   组合求值，返回输出数组；'Z' 表示该位高阻
//   init(props)         返回新的初始状态对象（每个实例独立）
//   step(comp, ins, ctx)              时序元件统一实现：异步部分 + ctx.edge 时的同步部分，返回输出数组
//   preTick / tick(comp, ins, ctx)    每个时钟拍各调用一次（收敛前 / 收敛后），用于时钟源、波形采样、去抖
//   external            输出由 CPU/外设阶段（tickCpuAndPeripherals）直接写入
//   keepStateOnReset    复位时保留内容（ROM）
//
// 本文件不依赖 useCustomComponents（避免循环依赖）；自定义元件通过 registerCustomComponentProvider 注入。
import { CPU_COMPONENT_DEFS } from '../sim/cpuComponentDefs.js'

// ---------- 工具函数 ----------
const R = (p, n, s = 0) => Array.from({ length: n }, (_, i) => `${p}${i + s}`)
/** 从 ins[start..start+n) 读出 n 位无符号数（低位在前） */
export function bitsToNum(ins, start, n) {
  let v = 0
  for (let i = 0; i < n; i++) if (ins[start + i]) v |= 1 << i
  return v
}
/** 数值拆成 n 位数组（低位在前） */
export function numToBits(v, n) {
  const a = new Array(n)
  for (let i = 0; i < n; i++) a[i] = (v >> i) & 1
  return a
}
const Zs = (n) => new Array(n).fill('Z')
const zeros = (n) => new Array(n).fill(0)
const q2 = (s) => (s ? [1, 0] : [0, 1])
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

/** 读取实例属性：comp.props[key] → 定义默认值 */
export function getProp(comp, key, def) {
  const p = comp && comp.props
  if (p && p[key] !== undefined) return p[key]
  const d = def || COMPONENT_TYPES[comp && comp.type]
  return d && d.props && d.props[key] ? d.props[key].default : undefined
}

/** 按 props schema 生成默认属性对象 */
export function defaultProps(def) {
  const out = {}
  if (def && def.props) for (const k of Object.keys(def.props)) out[k] = def.props[k].default
  return out
}

/** 深拷贝（优先 structuredClone） */
export function cloneState(v) {
  if (v === null || typeof v !== 'object') return v
  try {
    if (typeof structuredClone === 'function') return structuredClone(v)
  } catch (e) { /* 含不可克隆字段时回退 JSON */ }
  return JSON.parse(JSON.stringify(v))
}

/** 创建实例初始状态：优先 def.init(props)，否则深拷贝 def.state */
export function createInitialState(def, props) {
  if (!def) return 0
  if (typeof def.init === 'function') return def.init(props || defaultProps(def))
  if (def.state !== undefined) return cloneState(def.state)
  return 0
}

// ---------- 时钟 ----------
/** 时钟周期（单位：仿真拍）。频率上限 clockSpeed/2，保证周期 ≥ 2（有高有低） */
export function computeClockPeriod(frequency, clockSpeed) {
  const cs = Math.max(1, Number(clockSpeed) || 1)
  const maxF = Math.max(1, Math.floor(cs / 2))
  const f = Math.min(Math.max(Number(frequency) || 1, 0.01), maxF)
  return Math.max(2, Math.round(cs / f))
}

/** 某个拍上时钟元件的电平（CLOCK / OSCILLATOR 共用） */
export function clockLevel(comp, tick, clockSpeed) {
  const def = COMPONENT_TYPES[comp.type]
  const period = computeClockPeriod(getProp(comp, 'frequency', def), clockSpeed)
  const duty = Math.min(99, Math.max(1, Number(getProp(comp, 'dutyCycle', def)) || 50))
  const phase = Number(getProp(comp, 'phase', def)) || 0
  const offset = Math.round((phase / 360) * period)
  const pos = (((tick + offset) % period) + period) % period
  const high = Math.min(period - 1, Math.max(1, Math.round((period * duty) / 100)))
  return pos < high ? 1 : 0
}

function pushWave(comp, v, len = 64) {
  if (!Array.isArray(comp.waveformHistory)) comp.waveformHistory = new Array(len).fill(0)
  comp.waveformHistory.push(v ? 1 : 0)
  while (comp.waveformHistory.length > len) comp.waveformHistory.shift()
}

// ---------- 示波器 ----------
const SCOPE_LEN = 128
function scopeChannels(props) {
  const n = Math.floor(Number(props && props.channels) || 1)
  return Math.min(4, Math.max(1, n))
}
function scopeInit(n) {
  const history = new Array(SCOPE_LEN).fill(0)
  const channels = [history]
  for (let k = 1; k < n; k++) channels.push(new Array(SCOPE_LEN).fill(0))
  return { history, channels }
}

// ---------- 公共 props ----------
const EDGE_PROP = { edge: { type: 'enum', label: '触发沿', default: 'rising', options: ['rising', 'falling'] } }
const CLOCK_PROPS = (f) => ({
  frequency: { type: 'int', label: '频率(Hz)', default: f, min: 1, max: 30 },
  dutyCycle: { type: 'int', label: '占空比(%)', default: 50, min: 10, max: 90 },
  phase: { type: 'int', label: '相位(度)', default: 0, min: 0, max: 359 },
  enabled: { type: 'bool', label: '启用', default: true }
})
const COLOR_OPTIONS = ['red', 'green', 'blue', 'yellow', 'white']

// ---------- 触发器公共逻辑（PRE/CLR 高电平有效，悬空无效） ----------
function ffAsync(c, i, preIdx, clrIdx) {
  const pre = i[preIdx], clr = i[clrIdx]
  if (pre && clr) return 'both'
  if (pre) { c.state = 1; return 'set' }
  if (clr) { c.state = 0; return 'clr' }
  return null
}

// ---------- 计数器 ----------
function counterStep(n) {
  const max = (1 << n) - 1
  return (c, i, ctx) => {
    let s = (typeof c.state === 'number' ? c.state : 0) & max
    if (i[2]) s = 0 // RST 异步复位
    else if (ctx.edge) {
      if (i[3]) s = bitsToNum(i, 4, n) // LOAD 同步置数
      else s = i[0] ? (s + 1) & max : (s - 1) & max
    }
    c.state = s
    const rco = i[0] ? (s === max ? 1 : 0) : (s === 0 ? 1 : 0)
    const out = numToBits(s, n)
    out.push(rco)
    return out
  }
}

// ---------- ALU（统一操作码与进位约定） ----------
// 操作码：0=ADD 1=SUB 2=AND 3=OR 4=XOR 5=NOT 6=SHL 7=SHR
// 进位：ADD 时 C=进位；SUB 时 R=A-B-CIN（CIN 为借位输入，悬空=0），C=¬借位（无借位时为 1，与 6502/ARM 相同）
//       多片级联减法时，低位 COUT 需经 NOT 后接高位 CIN
// SHL：CIN 移入最低位，C=移出的最高位；SHR：CIN 移入最高位，C=移出的最低位；逻辑运算 C=0
export function aluCompute(A, B, op, cin, n) {
  const mask = (1 << n) - 1
  const sign = 1 << (n - 1)
  let r = 0, c = 0, v = 0
  switch (op & 7) {
    case 0: { const t = A + B + cin; r = t & mask; c = t > mask ? 1 : 0; v = (~(A ^ B) & (A ^ r) & sign) ? 1 : 0; break }
    case 1: { const t = A - B - cin; r = t & mask; c = t >= 0 ? 1 : 0; v = ((A ^ B) & (A ^ r) & sign) ? 1 : 0; break }
    case 2: r = A & B; break
    case 3: r = A | B; break
    case 4: r = A ^ B; break
    case 5: r = ~A & mask; break
    case 6: r = ((A << 1) | (cin ? 1 : 0)) & mask; c = A & sign ? 1 : 0; break
    case 7: r = (A >> 1) | (cin ? sign : 0); c = A & 1; break
  }
  return { r, c, z: r === 0 ? 1 : 0, n: r & sign ? 1 : 0, v }
}

// ---------- LCD1602 指令处理（HD44780 子集，E 下降沿锁存） ----------
const LCD_BLANK = '                '
export function ensureLcd(comp) {
  if (!Array.isArray(comp.lcdBuffer) || comp.lcdBuffer.length !== 2) comp.lcdBuffer = [LCD_BLANK, LCD_BLANK]
  if (!comp.lcdCursor) comp.lcdCursor = { x: 0, y: 0 }
  if (comp.lcdLastE === undefined) comp.lcdLastE = 0
  if (!comp.lcdState) comp.lcdState = { displayOn: true, cursorOn: false, blink: false, increment: true }
}
export function lcdReset(comp) {
  comp.lcdBuffer = [LCD_BLANK, LCD_BLANK]
  comp.lcdCursor = { x: 0, y: 0 }
  comp.lcdLastE = 0
  comp.lcdState = { displayOn: true, cursorOn: false, blink: false, increment: true }
}
function lcdMove(comp, dir) {
  const cur = comp.lcdCursor
  cur.x += dir
  if (cur.x >= 16) { cur.x = 0; cur.y = 1 - cur.y }
  else if (cur.x < 0) { cur.x = 15; cur.y = 1 - cur.y }
}
/** 处理一次写入：rs=0 指令，rs=1 数据 */
export function lcdWrite(comp, rs, data) {
  ensureLcd(comp)
  const st = comp.lcdState
  const cur = comp.lcdCursor
  if (rs) {
    const ch = String.fromCharCode(data >= 32 && data <= 126 ? data : 32)
    if (cur.y >= 0 && cur.y < 2 && cur.x >= 0 && cur.x < 16) {
      const line = comp.lcdBuffer[cur.y]
      comp.lcdBuffer[cur.y] = line.substring(0, cur.x) + ch + line.substring(cur.x + 1)
    }
    lcdMove(comp, st.increment ? 1 : -1)
    return
  }
  if (data & 0x80) { // 设置 DDRAM 地址：0x00-0x0F 第 1 行，0x40-0x4F 第 2 行
    const addr = data & 0x7f
    cur.y = addr >= 0x40 ? 1 : 0
    cur.x = Math.min(15, addr & 0x3f)
  } else if (data & 0x40) {
    // CGRAM 地址：暂不支持自定义字符
  } else if (data & 0x20) {
    // 功能设置（数据位宽/行数/字体）：固定 8 位、2 行
  } else if (data & 0x10) { // 光标/显示移位：S/C=0 时移动光标
    if (!(data & 0x08)) lcdMove(comp, data & 0x04 ? 1 : -1)
  } else if (data & 0x08) { // 显示开关
    st.displayOn = !!(data & 0x04)
    st.cursorOn = !!(data & 0x02)
    st.blink = !!(data & 0x01)
  } else if (data & 0x04) { // 输入模式
    st.increment = !!(data & 0x02)
  } else if (data & 0x02) { // 归位
    cur.x = 0; cur.y = 0
  } else if (data === 0x01) { // 清屏
    comp.lcdBuffer = [LCD_BLANK, LCD_BLANK]
    cur.x = 0; cur.y = 0
    st.increment = true
  }
}

const GATE = { width: 80, height: 60, color: '#4a9eff', role: 'logic' }
const gate = (name, label, n, fn, extra = {}) => ({
  ...GATE,
  name,
  label,
  inputs: n,
  outputs: 1,
  height: n <= 2 ? 60 : (n === 3 ? 80 : 100),
  portLabels: { inputs: ['A', 'B', 'C', 'D'].slice(0, n), outputs: ['Y'] },
  evaluate: fn,
  ...extra
})

export const COMPONENT_TYPES = {
  AND: gate('AND', 'AND', 2, (i) => [i[0] & i[1]]),
  AND3: gate('AND3', 'AND3', 3, (i) => [i[0] & i[1] & i[2]]),
  OR: gate('OR', 'OR', 2, (i) => [i[0] | i[1]]),
  OR3: gate('OR3', 'OR3', 3, (i) => [i[0] | i[1] | i[2]]),
  NOT: { ...GATE, name: 'NOT', inputs: 1, outputs: 1, width: 60, height: 40, label: 'NOT', portLabels: { inputs: ['A'], outputs: ['Y'] }, evaluate: (i) => [i[0] ? 0 : 1] },
  BUFFER: { ...GATE, name: 'BUFFER', inputs: 1, outputs: 1, width: 60, height: 40, label: 'BUF', portLabels: { inputs: ['A'], outputs: ['Y'] }, evaluate: (i) => [i[0] ? 1 : 0] },
  NAND: gate('NAND', 'NAND', 2, (i) => [1 - (i[0] & i[1])]),
  NOR: gate('NOR', 'NOR', 2, (i) => [1 - (i[0] | i[1])]),
  XOR: gate('XOR', 'XOR', 2, (i) => [i[0] ^ i[1]]),
  XNOR: gate('XNOR', 'XNOR', 2, (i) => [1 - (i[0] ^ i[1])]),

  SWITCH: {
    name: '开关', inputs: 0, outputs: 1, width: 60, height: 60, color: '#99cc33', label: 'SW',
    role: 'input', isInput: true, state: 0, isToggle: true,
    portLabels: { inputs: [], outputs: ['OUT'] },
    evaluate: (i, s) => [s ? 1 : 0]
  },
  CONST0: {
    name: '常量0', inputs: 0, outputs: 1, width: 60, height: 40, color: '#666666', label: '0',
    role: 'power', isInput: true, state: 0, isConstant: true,
    portLabels: { inputs: [], outputs: ['OUT'] },
    evaluate: () => [0]
  },
  CONST1: {
    name: '常量1', inputs: 0, outputs: 1, width: 60, height: 40, color: '#00ff00', label: '1',
    role: 'power', isInput: true, state: 1, isConstant: true,
    portLabels: { inputs: [], outputs: ['OUT'] },
    evaluate: () => [1]
  },
  LED: {
    name: 'LED', inputs: 1, outputs: 0, width: 60, height: 60, color: '#3399cc', label: 'LED',
    role: 'output', isOutput: true,
    portLabels: { inputs: ['IN'], outputs: [] },
    props: {
      color: { type: 'enum', label: '颜色', default: 'red', options: COLOR_OPTIONS },
      activeLow: { type: 'bool', label: '低电平点亮', default: false }
    }
  },

  CLOCK: {
    name: '时钟', inputs: 1, outputs: 1, width: 60, height: 60, color: '#cc6699', label: 'CLK',
    role: 'input', isInput: true, isMemory: true, state: 0,
    inputDefaults: { 0: 1 }, // EN 悬空 = 使能
    props: CLOCK_PROPS(1),
    legacyProps: ['frequency', 'dutyCycle', 'phase', 'enabled'],
    portLabels: { inputs: ['EN'], outputs: ['CLK'] },
    init: () => 0,
    evaluate: (i, s) => [s ? 1 : 0],
    preTick(c, i, ctx) {
      if (getProp(c, 'enabled') === false || !i[0]) return
      c.state = clockLevel(c, ctx.tickCount, ctx.clockSpeed)
    },
    tick(c) { pushWave(c, c.state) }
  },
  DFF: {
    name: 'D触发器', inputs: 4, outputs: 2, width: 80, height: 100, color: '#33cc99', label: 'DFF',
    role: 'logic', isMemory: true, state: 0, lastClock: 0, clockPins: [1],
    props: { ...EDGE_PROP },
    portLabels: { inputs: ['D', 'CLK', 'PRE', 'CLR'], outputs: ['Q', 'Q̄'] },
    init: () => 0,
    step(c, i, ctx) {
      const a = ffAsync(c, i, 2, 3)
      if (a === 'both') return [1, 1]
      if (!a && ctx.edge) c.state = i[0] ? 1 : 0
      return q2(c.state)
    }
  },
  DLATCH: {
    name: 'D锁存器', inputs: 4, outputs: 2, width: 80, height: 100, color: '#33cc99', label: 'DLAT',
    role: 'logic', isMemory: true, state: 0, isLatch: true,
    portLabels: { inputs: ['D', 'EN', 'PRE', 'CLR'], outputs: ['Q', 'Q̄'] },
    init: () => 0,
    step(c, i) {
      const a = ffAsync(c, i, 2, 3)
      if (a === 'both') return [1, 1]
      if (!a && i[1]) c.state = i[0] ? 1 : 0
      return q2(c.state)
    }
  },
  HALFADDER: {
    name: '半加器', inputs: 2, outputs: 2, width: 80, height: 60, color: '#ff9933', label: 'HA', role: 'logic',
    portLabels: { inputs: ['A', 'B'], outputs: ['S', 'C'] },
    evaluate: (i) => [i[0] ^ i[1], i[0] & i[1]]
  },
  FULLADDER: {
    name: '全加器', inputs: 3, outputs: 2, width: 80, height: 80, color: '#ff9933', label: 'FA', role: 'logic',
    portLabels: { inputs: ['A', 'B', 'CIN'], outputs: ['S', 'COUT'] },
    evaluate: (i) => [i[0] ^ i[1] ^ i[2], (i[0] & i[1]) | (i[2] & (i[0] ^ i[1]))]
  },
  MUX2: {
    name: '2选1多路器', inputs: 4, outputs: 1, width: 80, height: 100, color: '#ff9933', label: 'MUX2', role: 'logic',
    inputDefaults: { 3: 1 },
    portLabels: { inputs: ['I0', 'I1', 'S', 'EN'], outputs: ['Y'] },
    evaluate: (i) => [i[3] ? (i[2] ? i[1] : i[0]) : 0]
  },
  MUX4: {
    name: '4选1多路器', inputs: 7, outputs: 1, width: 90, height: 160, color: '#ff9933', label: 'MUX4', role: 'logic',
    inputDefaults: { 6: 1 },
    portLabels: { inputs: ['D0', 'D1', 'D2', 'D3', 'S0', 'S1', 'EN'], outputs: ['Y'] },
    evaluate: (i) => [i[6] ? i[bitsToNum(i, 4, 2)] : 0]
  },
  DEMUX2: {
    name: '1转2解复用器', inputs: 3, outputs: 2, width: 80, height: 80, color: '#ff9933', label: 'DMUX2', role: 'logic',
    inputDefaults: { 2: 1 },
    portLabels: { inputs: ['D', 'S', 'EN'], outputs: ['Y0', 'Y1'] },
    evaluate: (i) => {
      if (!i[2]) return [0, 0]
      return [i[1] ? 0 : i[0], i[1] ? i[0] : 0]
    }
  },
  // ==================== 触发器类 ====================
  JKFF: {
    name: 'JK触发器', inputs: 5, outputs: 2, width: 80, height: 120, color: '#33cc99', label: 'JKFF',
    role: 'logic', isMemory: true, state: 0, lastClock: 0, clockPins: [1],
    props: { ...EDGE_PROP },
    portLabels: { inputs: ['J', 'CLK', 'K', 'PRE', 'CLR'], outputs: ['Q', 'Q̄'] },
    init: () => 0,
    step(c, i, ctx) {
      const a = ffAsync(c, i, 3, 4)
      if (a === 'both') return [1, 1]
      if (!a && ctx.edge) {
        const j = i[0], k = i[2]
        if (j && !k) c.state = 1
        else if (!j && k) c.state = 0
        else if (j && k) c.state = c.state ? 0 : 1
      }
      return q2(c.state)
    }
  },
  TFF: {
    name: 'T触发器', inputs: 4, outputs: 2, width: 80, height: 100, color: '#33cc99', label: 'TFF',
    role: 'logic', isMemory: true, state: 0, lastClock: 0, clockPins: [1],
    props: { ...EDGE_PROP },
    portLabels: { inputs: ['T', 'CLK', 'PRE', 'CLR'], outputs: ['Q', 'Q̄'] },
    init: () => 0,
    step(c, i, ctx) {
      const a = ffAsync(c, i, 2, 3)
      if (a === 'both') return [1, 1]
      if (!a && ctx.edge && i[0]) c.state = c.state ? 0 : 1
      return q2(c.state)
    }
  },
  SRFF: {
    // state: 0 / 1 / 2（2 = S=R=1 禁止态，Q 与 Q̄ 同为 1，与真实器件一致）
    name: 'SR触发器', inputs: 5, outputs: 2, width: 80, height: 120, color: '#33cc99', label: 'SRFF',
    role: 'logic', isMemory: true, state: 0, lastClock: 0, clockPins: [1],
    props: { ...EDGE_PROP },
    portLabels: { inputs: ['S', 'CLK', 'R', 'PRE', 'CLR'], outputs: ['Q', 'Q̄'] },
    init: () => 0,
    step(c, i, ctx) {
      const a = ffAsync(c, i, 3, 4)
      if (a === 'both') return [1, 1]
      if (!a && ctx.edge) {
        const s = i[0], r = i[2]
        if (s && r) c.state = 2
        else if (s) c.state = 1
        else if (r) c.state = 0
      }
      if (c.state === 2) return [1, 1]
      return q2(c.state)
    }
  },

  // ==================== 译码编码类 ====================
  DEC38: {
    name: '3-to-8译码器', inputs: 4, outputs: 8, width: 80, height: 180, color: '#cc9933', label: 'DEC38', role: 'logic',
    inputDefaults: { 3: 1 },
    portLabels: { inputs: ['A0', 'A1', 'A2', 'EN'], outputs: R('Y', 8) },
    evaluate: (i) => {
      const o = zeros(8)
      if (i[3]) o[bitsToNum(i, 0, 3)] = 1
      return o
    }
  },
  DEC24: {
    name: '2-to-4译码器', inputs: 3, outputs: 4, width: 80, height: 100, color: '#cc9933', label: 'DEC24', role: 'logic',
    inputDefaults: { 2: 1 },
    portLabels: { inputs: ['A0', 'A1', 'EN'], outputs: R('Y', 4) },
    evaluate: (i) => {
      const o = zeros(4)
      if (i[2]) o[bitsToNum(i, 0, 2)] = 1
      return o
    }
  },
  ENC42: {
    name: '4-to-2优先编码器', inputs: 4, outputs: 3, width: 80, height: 100, color: '#cc9933', label: 'ENC42', role: 'logic',
    portLabels: { inputs: ['I0', 'I1', 'I2', 'I3'], outputs: ['A0', 'A1', 'VALID'] },
    evaluate: (i) => {
      for (let k = 3; k >= 0; k--) if (i[k]) return [k & 1, (k >> 1) & 1, 1]
      return [0, 0, 0]
    }
  },

  // ==================== 计数器类 ====================
  COUNTER4: {
    name: '4位计数器', inputs: 8, outputs: 5, width: 80, height: 180, color: '#00cccc', label: 'CNT4',
    role: 'logic', isMemory: true, state: 0, lastClock: 0, clockPins: [1],
    inputDefaults: { 0: 1 }, // UP/DOWN 悬空 = 递增
    portLabels: { inputs: ['UP/DOWN', 'CLK', 'RST', 'LOAD', 'D0', 'D1', 'D2', 'D3'], outputs: ['Q0', 'Q1', 'Q2', 'Q3', 'RCO'] },
    init: () => 0,
    step: counterStep(4)
  },
  RING4: {
    name: '环形计数器', inputs: 2, outputs: 4, width: 80, height: 100, color: '#00cccc', label: 'RING',
    role: 'logic', isMemory: true, state: 1, lastClock: 0, clockPins: [0],
    portLabels: { inputs: ['CLK', 'RST'], outputs: ['Q0', 'Q1', 'Q2', 'Q3'] },
    init: () => 1,
    step(c, i, ctx) {
      let s = typeof c.state === 'number' ? c.state & 0xf : 1
      if (i[1]) s = 1
      else if (ctx.edge) s = ((s << 1) | (s >> 3)) & 0xf
      c.state = s
      return numToBits(s, 4)
    }
  },

  // ==================== 运算器类 ====================
  ALU4: {
    name: '4位ALU', inputs: 12, outputs: 8, width: 100, height: 180, color: '#ff9933', label: 'ALU4', role: 'logic',
    portLabels: { inputs: ['A0', 'A1', 'A2', 'A3', 'B0', 'B1', 'B2', 'B3', 'S0', 'S1', 'S2', 'CIN'], outputs: ['F0', 'F1', 'F2', 'F3', 'COUT', 'ZERO', 'N', 'V'] },
    evaluate: (i) => {
      const r = aluCompute(bitsToNum(i, 0, 4), bitsToNum(i, 4, 4), bitsToNum(i, 8, 3), i[11] ? 1 : 0, 4)
      return [...numToBits(r.r, 4), r.c, r.z, r.n, r.v]
    }
  },
  ADDSUB4: {
    name: '4位加减法器', inputs: 9, outputs: 7, width: 90, height: 160, color: '#ff9933', label: '+/-4', role: 'logic',
    portLabels: { inputs: ['A0', 'A1', 'A2', 'A3', 'B0', 'B1', 'B2', 'B3', 'MODE'], outputs: ['S0', 'S1', 'S2', 'S3', 'COUT', 'ZERO', 'OV'] },
    evaluate: (i) => {
      // MODE=0 加法；MODE=1 补码减法（COUT = ¬借位）
      const A = bitsToNum(i, 0, 4), B = bitsToNum(i, 4, 4)
      const sub = i[8] ? 1 : 0
      const Bx = sub ? (~B) & 0xf : B
      const t = A + Bx + sub
      const r = t & 0xf
      const ov = (~(A ^ Bx) & (A ^ r) & 0x8) ? 1 : 0
      return [...numToBits(r, 4), (t >> 4) & 1, r === 0 ? 1 : 0, ov]
    }
  },
  COMP4: {
    name: '4位比较器', inputs: 8, outputs: 3, width: 80, height: 180, color: '#ff9933', label: 'CMP4', role: 'logic',
    portLabels: { inputs: ['A0', 'A1', 'A2', 'A3', 'B0', 'B1', 'B2', 'B3'], outputs: ['GT', 'EQ', 'LT'] },
    evaluate: (i) => {
      const A = bitsToNum(i, 0, 4), B = bitsToNum(i, 4, 4)
      return [A > B ? 1 : 0, A === B ? 1 : 0, A < B ? 1 : 0]
    }
  },
  SHIFT4: {
    name: '4位移位器', inputs: 7, outputs: 4, width: 80, height: 160, color: '#ff9933', label: 'SHFT', role: 'logic',
    portLabels: { inputs: ['D0', 'D1', 'D2', 'D3', 'S0', 'S1', 'DIR'], outputs: ['Q0', 'Q1', 'Q2', 'Q3'] },
    evaluate: (i) => {
      const D = bitsToNum(i, 0, 4), S = bitsToNum(i, 4, 2)
      return numToBits(i[6] ? D >> S : (D << S) & 0xf, 4)
    }
  },

  // ==================== 存储器类 ====================
  REG4: {
    name: '4位寄存器', inputs: 6, outputs: 4, width: 80, height: 140, color: '#9966cc', label: 'REG4',
    role: 'logic', isMemory: true, state: 0, lastClock: 0, clockPins: [4],
    portLabels: { inputs: ['D0', 'D1', 'D2', 'D3', 'CLK', 'LOAD'], outputs: ['Q0', 'Q1', 'Q2', 'Q3'] },
    init: () => 0,
    step(c, i, ctx) {
      if (typeof c.state !== 'number') c.state = 0
      if (ctx.edge && i[5]) c.state = bitsToNum(i, 0, 4)
      return numToBits(c.state, 4)
    }
  },
  RAM164: {
    name: '16x4 RAM', inputs: 10, outputs: 4, width: 100, height: 220, color: '#9966cc', label: 'RAM16',
    role: 'logic', isMemory: true, lastClock: 0, clockPins: [9],
    portLabels: { inputs: ['D0', 'D1', 'D2', 'D3', 'A0', 'A1', 'A2', 'A3', 'WE', 'CLK'], outputs: ['Q0', 'Q1', 'Q2', 'Q3'] },
    init: () => new Array(16).fill(0),
    step(c, i, ctx) {
      if (!Array.isArray(c.state)) c.state = new Array(16).fill(0)
      const addr = bitsToNum(i, 4, 4)
      if (ctx.edge && i[8]) c.state[addr] = bitsToNum(i, 0, 4)
      return numToBits(c.state[addr] || 0, 4)
    }
  },
  ROM164: {
    name: '16x4 ROM', inputs: 4, outputs: 4, width: 100, height: 140, color: '#9966cc', label: 'ROM16',
    role: 'logic', isMemory: true, isROM: true, keepStateOnReset: true,
    portLabels: { inputs: ['A0', 'A1', 'A2', 'A3'], outputs: ['Q0', 'Q1', 'Q2', 'Q3'] },
    init: () => [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    evaluate: (i, s) => numToBits((Array.isArray(s) ? s[bitsToNum(i, 0, 4)] : 0) || 0, 4)
  },

  // ==================== 总线类 ====================
  TRISTATE: {
    name: '三态缓冲器', inputs: 2, outputs: 1, width: 60, height: 60, color: '#6699aa', label: 'TRI',
    role: 'logic', tristate: true,
    portLabels: { inputs: ['D', 'EN'], outputs: ['Y'] },
    evaluate: (i) => [i[1] ? i[0] : 'Z']
  },
  BUSSWITCH: {
    name: '总线开关', inputs: 5, outputs: 4, width: 80, height: 120, color: '#6699aa', label: 'BUS',
    role: 'logic', tristate: true,
    portLabels: { inputs: ['D0', 'D1', 'D2', 'D3', 'EN'], outputs: ['Y0', 'Y1', 'Y2', 'Y3'] },
    evaluate: (i) => (i[4] ? [i[0], i[1], i[2], i[3]] : Zs(4))
  },

  // ==================== 其他 ====================
  TEXT: {
    name: '文本说明', inputs: 0, outputs: 0, width: 400, height: 120, color: '#666666', label: '',
    role: 'text', isText: true, text: '在这里输入说明文字',
    portLabels: { inputs: [], outputs: [] }
  },
  SEGDISPLAY8: {
    name: '8位数码管', inputs: 32, outputs: 0, width: 320, height: 80, color: '#3399cc', label: '8SEG',
    role: 'output', isOutput: true, isSegDisplay: true,
    portLabels: { inputs: Array.from({ length: 32 }, (_, k) => `D${k >> 2}_${k & 3}`), outputs: [] }
  },
  SEGDISPLAY1: {
    name: '1位数码管', inputs: 4, outputs: 0, width: 60, height: 100, color: '#3399cc', label: 'SEG',
    role: 'output', isOutput: true, isSegDisplay1: true,
    portLabels: { inputs: ['D0', 'D1', 'D2', 'D3'], outputs: [] }
  },
  DOTMATRIX16: {
    name: '16x16点阵屏', inputs: 4, outputs: 0, width: 160, height: 180, color: '#3399cc', label: 'DOT',
    role: 'output', isOutput: true, isDotMatrix: true, charROM: null,
    portLabels: { inputs: ['A0', 'A1', 'A2', 'A3'], outputs: [] }
  },
  PIXEL_DISPLAY_10X20: {
    name: '10x20可写像素屏', inputs: 12, outputs: 0, width: 180, height: 340, color: '#20b486', label: 'PIXEL',
    role: 'output', isOutput: true, isPixelDisplay: true, isMemory: true, clockPins: [10],
    portLabels: { inputs: ['A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'DATA', 'WE', 'CLK', 'CLR'], outputs: [] },
    init: () => ({ pixels: new Array(200).fill(0) }),
    step(c, i, ctx) {
      if (!isObj(c.state) || !Array.isArray(c.state.pixels)) c.state = { pixels: new Array(200).fill(0) }
      if (i[11]) {
        if (c.state.pixels.some(Boolean)) c.state.pixels.fill(0)
      } else if (ctx.edge && i[9]) {
        const addr = bitsToNum(i, 0, 8)
        if (addr < 200) c.state.pixels[addr] = i[8] ? 1 : 0
      }
      return []
    }
  },
  LCD1602: {
    // 引脚顺序保持旧存档兼容：RS、E、D7…D0（inputs[2] 为最高位）
    name: '1602液晶屏', inputs: 10, outputs: 0, width: 320, height: 120, color: '#3399cc', label: 'LCD',
    role: 'output', isOutput: true, isLCD: true, isMemory: true, clockPins: [1], defaultEdge: 'falling',
    lcdBuffer: [LCD_BLANK, LCD_BLANK],
    portLabels: { inputs: ['RS', 'E', 'D7', 'D6', 'D5', 'D4', 'D3', 'D2', 'D1', 'D0'], outputs: [] },
    init: () => 0,
    step(c, i, ctx) {
      ensureLcd(c)
      if (ctx.edge) { // E 下降沿锁存
        let data = 0
        for (let k = 0; k < 8; k++) data = (data << 1) | (i[2 + k] ? 1 : 0)
        lcdWrite(c, i[0], data)
      }
      c.lcdLastE = i[1] ? 1 : 0
      return []
    }
  },

  // ==================== 时钟相关 ====================
  CLOCKDIVIDER: {
    // 分频比 f/N：每 N 个输入周期输出 1 个周期（偶数 N 占空比 50%；N=1 直通）
    name: '时钟分频器', inputs: 2, outputs: 1, width: 80, height: 80, color: '#cc6699', label: 'DIV',
    role: 'logic', isMemory: true, lastClock: 0, clockPins: [0],
    props: { divideBy: { type: 'int', label: '分频系数 N', default: 2, min: 1, max: 256 } },
    legacyProps: ['divideBy'],
    portLabels: { inputs: ['CLK', 'RST'], outputs: ['OUT'] },
    init: () => ({ output: 0, counter: 0 }),
    step(c, i, ctx) {
      if (!isObj(c.state)) c.state = { output: 0, counter: 0 }
      const st = c.state
      const N = Math.max(1, Math.floor(Number(getProp(c, 'divideBy')) || 1))
      if (i[1]) { st.counter = 0; st.output = 0 }
      else if (N === 1) st.output = i[0] ? 1 : 0
      else if (ctx.edge) {
        st.counter = ((st.counter || 0) + 1) % N
        st.output = st.counter >= 1 && st.counter <= N / 2 ? 1 : 0
      }
      return [st.output]
    },
    tick(c) { pushWave(c, isObj(c.state) ? c.state.output : 0) }
  },

  // ==================== 分支节点（已不推荐使用，保留兼容旧文件） ====================
  TJUNCTION: {
    name: 'T型分支', inputs: 1, outputs: 2, width: 30, height: 30, color: '#888888', label: '●',
    role: 'junction', isJunction: true,
    portLabels: { inputs: ['IN'], outputs: ['O0', 'O1'] },
    evaluate: (i, s, c, sig) => { const v = sig && sig[0] === 'Z' ? 'Z' : i[0]; return [v, v] }
  },
  CROSSJUNCTION: {
    name: '十字分支', inputs: 1, outputs: 3, width: 30, height: 30, color: '#888888', label: '●',
    role: 'junction', isJunction: true,
    portLabels: { inputs: ['IN'], outputs: ['O0', 'O1', 'O2'] },
    evaluate: (i, s, c, sig) => { const v = sig && sig[0] === 'Z' ? 'Z' : i[0]; return [v, v, v] }
  },

  // ==================== CPU和编程（定义来源：src/sim/cpuComponentDefs.js，此处只做合并） ====================
  CPU: { ...CPU_COMPONENT_DEFS.CPU },
  ROM256: { ...CPU_COMPONENT_DEFS.ROM256, assemblySource: '' },
  INSTRUCTION_EXECUTOR: { ...CPU_COMPONENT_DEFS.INSTRUCTION_EXECUTOR },

  // === I/O 外设（端口映射，写事件驱动；见 src/sim/peripherals.js） ===
  IO_BRIDGE: { ...CPU_COMPONENT_DEFS.IO_BRIDGE },
  EXT_RAM: { ...CPU_COMPONENT_DEFS.EXT_RAM },
  IO_PORT: { ...CPU_COMPONENT_DEFS.IO_PORT },
  TIMER: { ...CPU_COMPONENT_DEFS.TIMER },

  // ==================== 扩展电源元件 ====================
  GND: {
    name: '接地', inputs: 0, outputs: 1, width: 60, height: 40, color: '#2e8b57', label: 'GND',
    role: 'power', isInput: true, state: 0, isConstant: true, isPower: true,
    portLabels: { inputs: [], outputs: ['OUT'] },
    evaluate: () => [0]
  },
  VCC: {
    name: '电源(5V)', inputs: 0, outputs: 1, width: 60, height: 40, color: '#ff3333', label: 'VCC',
    role: 'power', isInput: true, state: 1, isConstant: true, isPower: true,
    portLabels: { inputs: [], outputs: ['OUT'] },
    evaluate: () => [1]
  },
  PULLUP: {
    // 弱驱动：网络上有强驱动时让位
    name: '上拉电阻', inputs: 0, outputs: 1, width: 60, height: 40, color: '#cc7a33', label: 'PU',
    role: 'power', isInput: true, state: 1, isConstant: true, isPower: true, isPullResistor: true, weak: true,
    portLabels: { inputs: [], outputs: ['OUT'] },
    evaluate: () => [1]
  },
  PULLDOWN: {
    name: '下拉电阻', inputs: 0, outputs: 1, width: 60, height: 40, color: '#3377aa', label: 'PD',
    role: 'power', isInput: true, state: 0, isConstant: true, isPower: true, isPullResistor: true, weak: true,
    portLabels: { inputs: [], outputs: ['OUT'] },
    evaluate: () => [0]
  },

  // ==================== 4输入逻辑门 ====================
  AND4: gate('4输入与门', 'AND4', 4, (i) => [i[0] & i[1] & i[2] & i[3]]),
  OR4: gate('4输入或门', 'OR4', 4, (i) => [i[0] | i[1] | i[2] | i[3]]),
  NAND4: gate('4输入与非门', 'NAND4', 4, (i) => [1 - (i[0] & i[1] & i[2] & i[3])]),
  NOR4: gate('4输入或非门', 'NOR4', 4, (i) => [1 - (i[0] | i[1] | i[2] | i[3])]),

  // ==================== 扩展输入元件 ====================
  BUTTON: {
    // 按下=1、抬起=0：comp.state 由 Canvas 在 mousedown/mouseup 时设置，引擎只读
    name: '按键(瞬时)', inputs: 0, outputs: 1, width: 60, height: 60, color: '#99cc33', label: 'BTN',
    role: 'input', isInput: true, state: 0, isButton: true,
    portLabels: { inputs: [], outputs: ['OUT'] },
    evaluate: (i, s) => [s ? 1 : 0]
  },
  DIPSW4: {
    name: '4位拨码开关', inputs: 0, outputs: 4, width: 100, height: 100, color: '#99cc33', label: 'DIP4',
    role: 'input', isInput: true, isDipSwitch: true,
    portLabels: { inputs: [], outputs: ['SW1', 'SW2', 'SW3', 'SW4'] },
    init: () => [0, 0, 0, 0],
    evaluate: (i, s) => (Array.isArray(s) ? [s[0] ? 1 : 0, s[1] ? 1 : 0, s[2] ? 1 : 0, s[3] ? 1 : 0] : [0, 0, 0, 0])
  },

  // ==================== 总线显示元件 ====================
  BUS4: {
    name: '4位总线显示', inputs: 4, outputs: 0, width: 100, height: 100, color: '#6699aa', label: 'BUS4',
    role: 'output', isOutput: true, isBusDisplay: true, busWidth: 4,
    portLabels: { inputs: R('D', 4), outputs: [] }
  },
  BUS8: {
    name: '8位总线显示', inputs: 8, outputs: 0, width: 120, height: 180, color: '#6699aa', label: 'BUS8',
    role: 'output', isOutput: true, isBusDisplay: true, busWidth: 8,
    portLabels: { inputs: R('D', 8), outputs: [] }
  },

  // ==================== BCD译码与七段显示 ====================
  BCD7SEG: {
    name: 'BCD-七段译码器', inputs: 4, outputs: 7, width: 80, height: 160, color: '#cc9933', label: 'BCD7', role: 'logic',
    portLabels: { inputs: R('D', 4), outputs: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] },
    evaluate: (i) => SEG_TABLE[bitsToNum(i, 0, 4)].slice()
  },
  SEG7CC: {
    name: '七段数码管(共阴)', inputs: 7, outputs: 0, width: 80, height: 160, color: '#3399cc', label: '7CC',
    role: 'output', isOutput: true, isSegDisplay7: true, segType: 'CC',
    portLabels: { inputs: ['a', 'b', 'c', 'd', 'e', 'f', 'g'], outputs: [] }
  },
  SEG7CA: {
    name: '七段数码管(共阳)', inputs: 7, outputs: 0, width: 80, height: 160, color: '#3399cc', label: '7CA',
    role: 'output', isOutput: true, isSegDisplay7: true, segType: 'CA',
    portLabels: { inputs: ['a', 'b', 'c', 'd', 'e', 'f', 'g'], outputs: [] }
  },

  // ==================== 8位系列元件 ====================
  REG8: {
    name: '8位寄存器', inputs: 10, outputs: 8, width: 140, height: 220, color: '#9966cc', label: 'REG8',
    role: 'logic', isMemory: true, state: 0, lastClock: 0, clockPins: [8],
    portLabels: { inputs: [...R('D', 8), 'CLK', 'LOAD'], outputs: R('Q', 8) },
    init: () => 0,
    step(c, i, ctx) {
      if (typeof c.state !== 'number') c.state = 0
      if (ctx.edge && i[9]) c.state = bitsToNum(i, 0, 8)
      return numToBits(c.state, 8)
    }
  },
  SHIFT_REG8: {
    // 每个上升沿：LOAD=1 并行置入 D0-D7；否则左移一位（Q0←SER，Q7 移出）
    name: '8位移位寄存器', inputs: 11, outputs: 8, width: 140, height: 240, color: '#9966cc', label: 'SREG8',
    role: 'logic', isMemory: true, state: 0, lastClock: 0, clockPins: [1],
    portLabels: { inputs: ['SER', 'CLK', 'LOAD', ...R('D', 8)], outputs: R('Q', 8) },
    init: () => 0,
    step(c, i, ctx) {
      if (typeof c.state !== 'number') c.state = 0
      if (ctx.edge) c.state = i[2] ? bitsToNum(i, 3, 8) : ((c.state << 1) | (i[0] ? 1 : 0)) & 0xff
      return numToBits(c.state, 8)
    }
  },
  COUNTER8: {
    name: '8位计数器', inputs: 12, outputs: 9, width: 140, height: 260, color: '#00cccc', label: 'CNT8',
    role: 'logic', isMemory: true, state: 0, lastClock: 0, clockPins: [1],
    inputDefaults: { 0: 1 },
    portLabels: { inputs: ['UP/DOWN', 'CLK', 'RST', 'LOAD', ...R('D', 8)], outputs: [...R('Q', 8), 'RCO'] },
    init: () => 0,
    step: counterStep(8)
  },
  ALU8: {
    name: '8位ALU', inputs: 20, outputs: 12, width: 160, height: 280, color: '#ff9933', label: 'ALU8', role: 'logic',
    isMemory: false,
    // 操作码/进位约定与 ALU4 相同（见 aluCompute）；引脚名与 ALU4 统一为 S0-S2 / COUT / ZERO
    portLabels: { inputs: [...R('A', 8), ...R('B', 8), 'S0', 'S1', 'S2', 'CIN'], outputs: [...R('F', 8), 'COUT', 'ZERO', 'N', 'V'] },
    evaluate: (i) => {
      const r = aluCompute(bitsToNum(i, 0, 8), bitsToNum(i, 8, 8), bitsToNum(i, 16, 3), i[19] ? 1 : 0, 8)
      return [...numToBits(r.r, 8), r.c, r.z, r.n, r.v]
    }
  },
  ADD8: {
    name: '8位加法器', inputs: 17, outputs: 10, width: 140, height: 220, color: '#ff9933', label: 'ADD8', role: 'logic',
    portLabels: { inputs: [...R('A', 8), ...R('B', 8), 'CIN'], outputs: [...R('S', 8), 'COUT', 'OV'] },
    evaluate: (i) => {
      const A = bitsToNum(i, 0, 8), B = bitsToNum(i, 8, 8)
      const t = A + B + (i[16] ? 1 : 0)
      const r = t & 0xff
      return [...numToBits(r, 8), t > 255 ? 1 : 0, (~(A ^ B) & (A ^ r) & 0x80) ? 1 : 0]
    }
  },
  COMP8: {
    // 输出顺序统一为 GT/EQ/LT（与 COMP4 一致；旧存档 0↔2 需迁移）
    name: '8位比较器', inputs: 16, outputs: 3, width: 140, height: 220, color: '#ff9933', label: 'CMP8', role: 'logic',
    portLabels: { inputs: [...R('A', 8), ...R('B', 8)], outputs: ['GT', 'EQ', 'LT'] },
    evaluate: (i) => {
      const A = bitsToNum(i, 0, 8), B = bitsToNum(i, 8, 8)
      return [A > B ? 1 : 0, A === B ? 1 : 0, A < B ? 1 : 0]
    }
  },
  MUX8: {
    name: '8选1选择器', inputs: 12, outputs: 1, width: 120, height: 260, color: '#ff9933', label: 'MUX8', role: 'logic',
    inputDefaults: { 11: 1 },
    portLabels: { inputs: [...R('D', 8), 'S0', 'S1', 'S2', 'EN'], outputs: ['Y'] },
    evaluate: (i) => [i[11] ? i[bitsToNum(i, 8, 3)] : 0]
  },
  DEMUX8: {
    name: '1转8分配器', inputs: 5, outputs: 8, width: 120, height: 200, color: '#ff9933', label: 'DMX8', role: 'logic',
    inputDefaults: { 4: 1 },
    portLabels: { inputs: ['D', 'S0', 'S1', 'S2', 'EN'], outputs: R('Y', 8) },
    evaluate: (i) => {
      const o = zeros(8)
      if (i[4]) o[bitsToNum(i, 1, 3)] = i[0]
      return o
    }
  },
  DEC4_16: {
    name: '4-16译码器', inputs: 5, outputs: 16, width: 120, height: 340, color: '#cc9933', label: 'DEC16', role: 'logic',
    inputDefaults: { 4: 1 },
    portLabels: { inputs: ['A0', 'A1', 'A2', 'A3', 'EN'], outputs: R('Y', 16) },
    evaluate: (i) => {
      const o = zeros(16)
      if (i[4]) o[bitsToNum(i, 0, 4)] = 1
      return o
    }
  },
  ENC8_3: {
    name: '8-3优先编码器', inputs: 8, outputs: 4, width: 120, height: 200, color: '#cc9933', label: 'ENC83', role: 'logic',
    portLabels: { inputs: R('I', 8), outputs: ['A0', 'A1', 'A2', 'VALID'] },
    evaluate: (i) => {
      for (let k = 7; k >= 0; k--) if (i[k]) return [k & 1, (k >> 1) & 1, (k >> 2) & 1, 1]
      return [0, 0, 0, 0]
    }
  },

  // ==================== 接口元件 ====================
  SCHMITT: {
    // 反相施密特触发器（74HC14）：Y = ¬A；debounce>0 时输入需稳定 N 个时钟拍才翻转（去抖）
    // invert=false 为同相（v1 旧存档迁移时设为 false 以保持原行为）
    name: '施密特触发器', inputs: 1, outputs: 1, width: 70, height: 50, color: '#4a9eff', label: 'SCH',
    role: 'logic', isMemory: true,
    props: {
      debounce: { type: 'int', label: '去抖拍数', default: 0, min: 0, max: 64 },
      invert: { type: 'bool', label: '反相输出', default: true }
    },
    portLabels: { inputs: ['A'], outputs: ['Y'] },
    init: () => ({ level: 0, count: 0 }),
    step(c, i) {
      if (!isObj(c.state)) c.state = { level: c.state ? 1 : 0, count: 0 }
      if (!(Number(getProp(c, 'debounce')) > 0)) { c.state.level = i[0] ? 1 : 0; c.state.count = 0 }
      const lv = c.state.level ? 1 : 0
      return [getProp(c, 'invert') === false ? lv : 1 - lv]
    },
    tick(c, i) {
      const n = Number(getProp(c, 'debounce')) || 0
      if (n <= 0 || !isObj(c.state)) return
      const v = i[0] ? 1 : 0
      if (v !== c.state.level) {
        c.state.count = (c.state.count || 0) + 1
        if (c.state.count >= n) { c.state.level = v; c.state.count = 0 }
      } else c.state.count = 0
    }
  },
  OSCILLATOR: {
    name: '独立振荡器', inputs: 0, outputs: 1, width: 80, height: 60, color: '#cc6699', label: 'OSC',
    role: 'input', isInput: true, isMemory: true, state: 0,
    props: CLOCK_PROPS(2),
    legacyProps: ['frequency', 'dutyCycle', 'phase', 'enabled'],
    portLabels: { inputs: [], outputs: ['OUT'] },
    init: () => 0,
    evaluate: (i, s) => [s ? 1 : 0],
    preTick(c, i, ctx) {
      if (getProp(c, 'enabled') === false) return
      c.state = clockLevel(c, ctx.tickCount, ctx.clockSpeed)
    },
    tick(c) { pushWave(c, c.state) }
  },
  TRI_BUFFER_8: {
    name: '8位三态缓冲器', inputs: 9, outputs: 8, width: 100, height: 200, color: '#6699aa', label: '3BUF8',
    role: 'logic', tristate: true,
    portLabels: { inputs: [...R('D', 8), 'EN'], outputs: R('Q', 8) },
    evaluate: (i) => (i[8] ? i.slice(0, 8) : Zs(8))
  },
  BUS_TRANSCEIVER: {
    // DIR=0：A→B（XB 输出 A，XA 高阻）；DIR=1：B→A；EN=0 全部高阻
    name: '8位总线收发器', inputs: 18, outputs: 16, width: 140, height: 380, color: '#6699aa', label: 'XCVR',
    role: 'logic', tristate: true,
    portLabels: { inputs: [...R('A', 8), ...R('B', 8), 'DIR', 'EN'], outputs: [...R('XA', 8), ...R('XB', 8)] },
    evaluate: (i) => {
      const o = Zs(16)
      if (!i[17]) return o
      if (!i[16]) for (let k = 0; k < 8; k++) o[k + 8] = i[k]
      else for (let k = 0; k < 8; k++) o[k] = i[k + 8]
      return o
    }
  },
  LATCH_8: {
    name: '8位透明锁存器', inputs: 9, outputs: 8, width: 140, height: 200, color: '#9966cc', label: 'LAT8',
    role: 'logic', isMemory: true, state: 0,
    portLabels: { inputs: [...R('D', 8), 'EN'], outputs: R('Q', 8) },
    init: () => 0,
    step(c, i) {
      if (typeof c.state !== 'number') c.state = 0
      if (i[8]) c.state = bitsToNum(i, 0, 8)
      return numToBits(c.state, 8)
    }
  },

  // ==================== 显示交互元件 ====================
  HEXDISPLAY: {
    name: '双十六进制显示', inputs: 8, outputs: 0, width: 100, height: 180, color: '#3399cc', label: 'HEX',
    role: 'output', isOutput: true, isHexDisplay: true,
    portLabels: { inputs: R('D', 8), outputs: [] }
  },
  ASCII_DISPLAY: {
    name: 'ASCII字符显示', inputs: 7, outputs: 0, width: 80, height: 160, color: '#3399cc', label: 'ASCII',
    role: 'output', isOutput: true, isAsciiDisplay: true,
    portLabels: { inputs: R('D', 7), outputs: [] }
  },
  LED_BAR8: {
    name: '8路LED条', inputs: 8, outputs: 0, width: 60, height: 200, color: '#3399cc', label: 'BAR8',
    role: 'output', isOutput: true, isLedBar: true,
    props: { color: { type: 'enum', label: '颜色', default: 'red', options: COLOR_OPTIONS } },
    portLabels: { inputs: R('D', 8), outputs: [] }
  },
  SCOPE: {
    // 每个时钟拍采样一次（引擎 tick 阶段）。多通道：props.channels（1-4）决定采样/显示的通道数，
    // 引脚 IN/IN1/IN2/IN3 固定存在（IN1-IN3 为第二轮追加）。
    // state.history = 通道 0 历史（兼容旧渲染）；state.channels[k] = 通道 k 历史（k < channels）
    name: '示波器', inputs: 4, outputs: 0, width: 200, height: 120, color: '#3399cc', label: 'SCOPE',
    role: 'output', isOutput: true, isScope: true,
    props: { channels: { type: 'int', label: '通道数', default: 1, min: 1, max: 4 } },
    portLabels: { inputs: ['IN', 'IN1', 'IN2', 'IN3'], outputs: [] },
    init: (p) => scopeInit(scopeChannels(p)),
    tick(c, i) {
      const n = scopeChannels(c.props)
      if (!isObj(c.state) || !Array.isArray(c.state.history)) c.state = scopeInit(n)
      const st = c.state
      if (!Array.isArray(st.channels)) st.channels = []
      while (st.channels.length < n) st.channels.push(new Array(SCOPE_LEN).fill(0))
      if (st.channels.length > n) st.channels.length = n
      st.channels[0] = st.history
      for (let k = 0; k < n; k++) {
        const h = k === 0 ? st.history : st.channels[k]
        h.push(i[k] ? 1 : 0)
        while (h.length > SCOPE_LEN) h.shift()
      }
    }
  },
  KEYPAD_4x4: {
    // state.pressed[r][c]：Canvas 按下/抬起时修改；列输出 C[c] = OR_r(R[r] && pressed[r][c])
    name: '4x4矩阵键盘', inputs: 4, outputs: 4, width: 140, height: 140, color: '#99cc33', label: 'KEY',
    role: 'input', isInput: true, isKeypad: true,
    portLabels: { inputs: ['R0', 'R1', 'R2', 'R3'], outputs: ['C0', 'C1', 'C2', 'C3'] },
    init: () => ({ pressed: [0, 1, 2, 3].map(() => [false, false, false, false]) }),
    evaluate: (i, s) => {
      const o = [0, 0, 0, 0]
      const p = s && Array.isArray(s.pressed) ? s.pressed : null
      if (!p) return o
      for (let r = 0; r < 4; r++) {
        if (!i[r] || !Array.isArray(p[r])) continue
        for (let c = 0; c < 4; c++) if (p[r][c]) o[c] = 1
      }
      return o
    }
  },

  // ==================== 高级元件 ====================
  ROM32K: {
    name: '32KB ROM', inputs: 15, outputs: 8, width: 140, height: 320, color: '#9966cc', label: 'ROM32K',
    role: 'logic', isMemory: true, isROM: true, keepStateOnReset: true, assemblySource: '',
    portLabels: { inputs: R('A', 15), outputs: R('D', 8) },
    init: () => new Array(32768).fill(0),
    evaluate: (i, s) => numToBits((s && s[bitsToNum(i, 0, 15)]) || 0, 8)
  },
  SRAM32K: {
    // 引脚：A0-A14, D0-D7, WE, OE, CLK（CLK 为新增第 26 脚；旧版误用 D7 作 CLK）。OE=0 时输出高阻
    name: '32KB SRAM', inputs: 26, outputs: 8, width: 160, height: 540, color: '#9966cc', label: 'SRAM',
    role: 'logic', isMemory: true, tristate: true, lastClock: 0, clockPins: [25],
    inputDefaults: { 24: 1 }, // OE 悬空 = 输出使能
    portLabels: { inputs: [...R('A', 15), ...R('D', 8), 'WE', 'OE', 'CLK'], outputs: R('Q', 8) },
    init: () => ({ memory: new Array(32768).fill(0), addressReg: 0, dataReg: 0 }),
    step(c, i, ctx) {
      if (!isObj(c.state) || !Array.isArray(c.state.memory)) c.state = { memory: new Array(32768).fill(0), addressReg: 0, dataReg: 0 }
      const st = c.state
      const addr = bitsToNum(i, 0, 15)
      st.addressReg = addr
      if (ctx.edge && i[23]) { st.dataReg = bitsToNum(i, 15, 8); st.memory[addr] = st.dataReg }
      if (!i[24]) return Zs(8)
      return numToBits(st.memory[addr] || 0, 8)
    }
  },
  UART: { ...CPU_COMPONENT_DEFS.UART },
  PWM_GENERATOR: {
    // CLK 上升沿计数：周期 period 个时钟沿，高电平 round(period*duty/100) 个；EN 悬空=使能
    name: 'PWM发生器', inputs: 2, outputs: 1, width: 100, height: 80, color: '#cc6699', label: 'PWM',
    role: 'logic', isMemory: true, lastClock: 0, clockPins: [1],
    inputDefaults: { 0: 1 },
    props: {
      period: { type: 'int', label: '周期(时钟沿数)', default: 10, min: 2, max: 1024 },
      duty: { type: 'int', label: '占空比(%)', default: 50, min: 0, max: 100 }
    },
    legacyProps: [['dutyCycle', 'duty']],
    portLabels: { inputs: ['EN', 'CLK'], outputs: ['OUT'] },
    init: () => ({ counter: 0, output: 0 }),
    step(c, i, ctx) {
      if (!isObj(c.state)) c.state = { counter: 0, output: 0 }
      const st = c.state
      const P = Math.max(2, Math.floor(Number(getProp(c, 'period')) || 2))
      const duty = Math.min(100, Math.max(0, Number(getProp(c, 'duty')) || 0))
      if (ctx.edge) st.counter = ((st.counter || 0) + 1) % P
      const high = Math.round((P * duty) / 100)
      st.output = i[0] && st.counter < high ? 1 : 0
      return [st.output]
    }
  }
}

// 七段码表 [a,b,c,d,e,f,g]，共阴高电平点亮（0-9、A-F）
const SEG_TABLE = [
  [1, 1, 1, 1, 1, 1, 0], [0, 1, 1, 0, 0, 0, 0], [1, 1, 0, 1, 1, 0, 1], [1, 1, 1, 1, 0, 0, 1],
  [0, 1, 1, 0, 0, 1, 1], [1, 0, 1, 1, 0, 1, 1], [1, 0, 1, 1, 1, 1, 1], [1, 1, 1, 0, 0, 0, 0],
  [1, 1, 1, 1, 1, 1, 1], [1, 1, 1, 1, 0, 1, 1], [1, 1, 1, 0, 1, 1, 1], [0, 0, 1, 1, 1, 1, 1],
  [1, 0, 0, 1, 1, 1, 0], [0, 1, 1, 1, 1, 0, 1], [1, 0, 0, 1, 1, 1, 1], [1, 0, 0, 0, 1, 1, 1]
]

// 可选输入：悬空时按 0 处理即为预期行为（异步置位/清零、置数、进位输入等），错误检测不报"悬空"
// （带 inputDefaults 的引脚同样视为可选）
const span = (a, b) => Array.from({ length: b - a + 1 }, (_, k) => a + k)
const OPTIONAL_INPUTS = {
  DFF: [2, 3], DLATCH: [2, 3], TFF: [2, 3], JKFF: [3, 4], SRFF: [3, 4],
  COUNTER4: span(2, 7), COUNTER8: span(2, 11), RING4: [1], CLOCKDIVIDER: [1],
  ALU4: [11], ALU8: [19], ADD8: [16], SHIFT_REG8: [0, ...span(2, 10)],
  PIXEL_DISPLAY_10X20: [11], SCOPE: [1, 2, 3],
  // CPU / EXEC：CLK 悬空时（clockSource=auto）按仿真拍执行；RST/IRQ/RUN 为可选控制（autoRun 默认复位后即运行）
  CPU: [0, 1, 2, 3], INSTRUCTION_EXECUTOR: [0, 1, 2, 3],
  // 程序 ROM 由 CPU 经内部总线取指，地址引脚通常不接
  ROM256: span(0, 7),
  // 外设主要经 CPU 的 IN/OUT 访问：引脚模式（EXT_RAM 直连读写、GPIO 输入、外部时钟）均为可选
  IO_BRIDGE: [0, 1], EXT_RAM: span(0, 17), IO_PORT: span(0, 7), TIMER: [0], UART: [0, 1],
  // 双向收发器：按 DIR 只有一侧作输入，另一侧悬空是正常的
  BUS_TRANSCEIVER: span(0, 15)
}

// 补全通用字段：role 默认 logic；isMemory 默认 false；clockPins/inputDefaults 默认空
for (const [type, def] of Object.entries(COMPONENT_TYPES)) {
  def.type = type
  if (!def.optionalInputs) def.optionalInputs = OPTIONAL_INPUTS[type] || []
  if (!def.role) def.role = 'logic'
  if (def.isMemory === undefined) def.isMemory = false
  if (!def.clockPins) def.clockPins = []
  if (!def.inputDefaults) def.inputDefaults = {}
  if (!def.props) def.props = {}
  if (!def.portLabels) def.portLabels = { inputs: R('I', def.inputs), outputs: R('O', def.outputs) }
}

// ---------- 元件尺寸（约定 2.3） ----------
// 端口固定 20px 格距；左右两侧端口数取较大者。少数元件把部分引脚放在顶/底边或分两列（与 Canvas portLayout 一致）
const GRID = 20
function sideCounts(type, nIn, nOut) {
  let left = nIn, right = nOut
  if (type === 'SEGDISPLAY8' && nIn > 16) { left = Math.ceil(nIn / 2); right = nIn - left + nOut }
  else if (type === 'LCD1602' && nIn > 6) { left = Math.ceil(nIn / 2); right = nIn - left + nOut }
  else if (type === 'ALU4') { left = 8 + Math.max(0, nIn - 12); right = 4 + Math.max(0, nOut - 6) }
  else if (type === 'ALU8') { left = nIn - 3 }
  else if (type === 'ADDSUB4') { left = nIn - 1 }
  return { left, right }
}
export function computeComponentHeight(type, def, nIn, nOut) {
  if (!def) return 60
  const a = nIn !== undefined ? nIn : def.inputs || 0
  const b = nOut !== undefined ? nOut : def.outputs || 0
  if (def.isText) return def.height
  const { left, right } = sideCounts(type, a, b)
  const n = Math.max(left, right)
  return Math.max(def.height || 0, n > 0 ? (n + 1) * GRID : 0)
}

// ---------- 分类（带 id；自定义分类按 id 'custom' 查找） ----------
export const CATEGORIES = [
  { id: 'gates', name: '逻辑门', icon: '🔌', components: ['AND', 'AND3', 'AND4', 'OR', 'OR3', 'OR4', 'NOT', 'BUFFER', 'NAND', 'NAND4', 'NOR', 'NOR4', 'XOR', 'XNOR', 'SCHMITT'] },
  { id: 'io', name: '输入输出', icon: '🎮', components: ['SWITCH', 'BUTTON', 'DIPSW4', 'CONST0', 'CONST1', 'LED', 'SEGDISPLAY1', 'SEGDISPLAY8', 'SEG7CC', 'SEG7CA', 'DOTMATRIX16', 'PIXEL_DISPLAY_10X20', 'LCD1602', 'HEXDISPLAY', 'ASCII_DISPLAY', 'LED_BAR8', 'SCOPE', 'KEYPAD_4x4'] },
  { id: 'power', name: '电源', icon: '⚡', components: ['GND', 'VCC', 'PULLUP', 'PULLDOWN'] },
  { id: 'flipflops', name: '触发器', icon: '🔄', components: ['DFF', 'DLATCH', 'JKFF', 'TFF', 'SRFF'] },
  { id: 'codec', name: '译码编码', icon: '🔢', components: ['DEC38', 'DEC24', 'ENC42', 'BCD7SEG', 'DEC4_16', 'ENC8_3'] },
  { id: 'counters', name: '计数器', icon: '⏱️', components: ['COUNTER4', 'RING4', 'COUNTER8'] },
  { id: 'arith', name: '运算器', icon: '🧮', components: ['HALFADDER', 'FULLADDER', 'MUX2', 'MUX4', 'DEMUX2', 'ALU4', 'ADDSUB4', 'COMP4', 'SHIFT4', 'ALU8', 'ADD8', 'COMP8', 'MUX8', 'DEMUX8'] },
  { id: 'memory', name: '存储器', icon: '💾', components: ['REG4', 'RAM164', 'ROM164', 'REG8', 'SHIFT_REG8', 'LATCH_8', 'ROM32K', 'SRAM32K'] },
  { id: 'bus', name: '总线', icon: '🔗', components: ['TRISTATE', 'BUSSWITCH', 'BUS4', 'BUS8', 'TRI_BUFFER_8', 'BUS_TRANSCEIVER'] },
  { id: 'clock', name: '时钟控制', icon: '⏰', components: ['CLOCK', 'CLOCKDIVIDER', 'OSCILLATOR', 'PWM_GENERATOR'] },
  { id: 'junction', name: '分支节点', icon: '●', components: ['TJUNCTION', 'CROSSJUNCTION'] },
  { id: 'cpu', name: 'CPU与编程', icon: '🖥️', components: ['CPU', 'ROM256', 'INSTRUCTION_EXECUTOR'] },
  { id: 'iodev', name: 'I/O设备', icon: '🔌', components: ['IO_BRIDGE', 'EXT_RAM', 'IO_PORT', 'TIMER', 'UART'] },
  { id: 'other', name: '其他', icon: '📝', components: ['TEXT'] },
  { id: 'custom', name: '自定义', icon: '🧩', components: [] }
]

// ---------- 自定义元件注入（由 useCustomComponents 注册，避免循环依赖） ----------
const customProvider = { getDef: null, getAll: null, update: null }
export function registerCustomComponentProvider(p) {
  Object.assign(customProvider, p)
}
/** 兼容导出：实现位于 useCustomComponents.js */
export function getCustomComponentDef(id) {
  return customProvider.getDef ? customProvider.getDef(id) : null
}
/** 兼容导出：实现位于 useCustomComponents.js */
export function getAllComponentTypes() {
  return customProvider.getAll ? customProvider.getAll() : { ...COMPONENT_TYPES }
}
/** 兼容导出：实现位于 useCustomComponents.js */
export function updateCategoriesWithCustom() {
  if (customProvider.update) customProvider.update()
}
/** 内置或自定义元件定义 */
export function getComponentDef(type) {
  return COMPONENT_TYPES[type] || getCustomComponentDef(type) || null
}

// ---------- 实例规范化（旧存档兼容） ----------
/**
 * 补齐端口数组（旧存档缺少新追加的引脚）、填充 comp.props 默认值、迁移旧字段（frequency/divideBy…）
 * 并为旧字段安装访问器（读写都落到 comp.props），返回 comp。
 */
export function normalizeComponent(comp, def) {
  def = def || getComponentDef(comp.type)
  if (!def) return comp
  if (!Array.isArray(comp.inputs)) comp.inputs = []
  if (!Array.isArray(comp.outputs)) comp.outputs = []
  while (comp.inputs.length < (def.inputs || 0)) comp.inputs.push({ value: 0 })
  while (comp.outputs.length < (def.outputs || 0)) comp.outputs.push({ value: 0 })
  const schema = def.props || {}
  const keys = Object.keys(schema)
  if (keys.length || comp.props) {
    if (!comp.props || typeof comp.props !== 'object') comp.props = {}
    const legacy = def.legacyProps || []
    for (const entry of legacy) {
      const [field, key] = Array.isArray(entry) ? entry : [entry, entry]
      const d = Object.getOwnPropertyDescriptor(comp, field)
      if (d && 'value' in d) {
        if (d.value !== undefined && comp.props[key] === undefined) comp.props[key] = d.value
        delete comp[field]
      }
      if (!Object.getOwnPropertyDescriptor(comp, field)) {
        Object.defineProperty(comp, field, {
          configurable: true,
          enumerable: false,
          get() { return this.props ? this.props[key] : undefined },
          set(v) { if (!this.props) this.props = {}; this.props[key] = v }
        })
      }
    }
    for (const k of keys) if (comp.props[k] === undefined) comp.props[k] = schema[k].default
  }
  if (comp.state === undefined) comp.state = createInitialState(def, comp.props)
  return comp
}
