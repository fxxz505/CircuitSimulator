// ==================== CPU 生态元件定义（供 ENGINE / Phase 2 合并进 componentTypes.js） ====================
// 引脚表是唯一来源：portLabels / 仿真 / 画布 / 文档统一使用这里的顺序。
// 兼容规则：旧引脚下标保持不变，新增引脚追加在末尾；例外见各定义的 migration 说明。
import { createCpuState, cpuStep, cpuRun, cpuRunTo, cpuStepOver, resetCpuState, isLegacyCpuState, migrateCpuState } from './cpu.js'
import { PERIPHERALS, createIoBus } from './peripherals.js'

const range = (p, n) => Array.from({ length: n }, (_, i) => `${p}${i}`)
const hgt = (base, nIn, nOut) => Math.max(base, (Math.max(nIn, nOut) + 1) * 20)

// 引脚下标常量（引擎/画布使用）
export const CPU_PIN = {
  in: { CLK: 0, RST: 1, IRQ: 2, RUN: 3 },
  out: { Z: 0, C: 1, HALT: 2, RUN: 3, N: 4, V: 5 }
}
export const EXEC_PIN = {
  in: { CLK: 0, RST: 1, IRQ: 2, RUN: 3 },
  out: { Q0: 0, Z: 8, C: 9, HALT: 10, RUN: 11 }
}

const CPU_PROPS = {
  romId: { type: 'string', label: '程序 ROM（元件 id，留空=第一个 ROM256）', default: '' },
  autoRun: { type: 'bool', label: '复位后自动运行', default: true },
  clockSource: { type: 'enum', label: '时钟来源', default: 'auto', options: ['auto', 'pin', 'tick'] }
}
const periphProps = (base, extra = {}) => ({
  basePort: { type: 'int', label: '端口基址', default: base, min: 0, max: 255 },
  cpuId: { type: 'string', label: '所属 CPU（元件 id，留空=全部）', default: '' },
  ...extra
})

// ---------------------------------------------------------------------------
// CPU 实例的时钟/引脚协议（引擎每拍对每个 CPU 调用一次 step）
//   RST=1          ：复位（寄存器、PC、SP、IE、数据 RAM），保留断点；autoRun 时复位后即运行
//   RUN 上升沿      ：开始运行（若因 HALT 停机则继续执行下一条）
//   时钟           ：clockSource='pin' 按 CLK 上升沿执行一条；'tick' 每个仿真拍执行一条；
//                   'auto'（默认）CLK 已连线时按 CLK，否则按仿真拍
//                   （ctx.tick=false 表示本次 simulate 没有推进时钟拍：只响应 CLK/RST/RUN 引脚，不按拍执行）
//   IRQ            ：电平有效，与挂在该 CPU 上的外设 IRQ 相或
// ---------------------------------------------------------------------------

/** 查找 CPU 绑定的 ROM：props.romId 优先，否则电路中第一个 ROM256 */
export function findRomForCpu(cpuComp, components) {
  const list = components || []
  const id = cpuComp?.props?.romId
  if (id) {
    const r = list.find(c => c.id === id && c.type === 'ROM256')
    if (r) return r
  }
  return list.find(c => c.type === 'ROM256') || null
}

/** 确保实例持有新版 CPU 状态（旧存档自动迁移） */
export function ensureCpuState(comp) {
  if (isLegacyCpuState(comp.state)) {
    const legacyBp = Array.isArray(comp.breakpoints) ? comp.breakpoints : null
    comp.state = migrateCpuState(comp.state)
    if (legacyBp && !comp.state.breakpoints.length) comp.state.breakpoints = [...legacyBp]
    if (comp.props?.autoRun !== false) comp.state.running = true
  }
  return comp.state
}

/** 为一个 CPU 构造独立的 bus（程序取自绑定 ROM，I/O 路由到挂在该 CPU 上的外设） */
export function makeCpuBus(cpuComp, components, extIrq) {
  const rom = findRomForCpu(cpuComp, components)
  const io = createIoBus(components, { cpu: cpuComp, extIrq })
  return {
    readProg: (a) => (rom && Array.isArray(rom.state) ? (rom.state[a & 0xFF] || 0) : 0),
    ioRead: io.ioRead,
    ioWrite: io.ioWrite,
    irq: io.irq,
    rom
  }
}

function regToDisplay(comp) {
  const sel = comp?.props?.showReg || 'R0'
  const idx = Math.max(0, Math.min(7, parseInt(String(sel).replace(/\D/g, ''), 10) || 0))
  return idx
}

/** 由状态计算输出引脚值 */
export function cpuOutputs(comp) {
  const st = comp.state
  const f = st.flags
  const run = st.running && !st.halted ? 1 : 0
  if (comp.type === 'INSTRUCTION_EXECUTOR') {
    const v = st.regs[regToDisplay(comp)] & 0xFF
    return [...Array.from({ length: 8 }, (_, i) => (v >> i) & 1), f.Z ? 1 : 0, f.C ? 1 : 0, st.halted ? 1 : 0, run]
  }
  return [f.Z ? 1 : 0, f.C ? 1 : 0, st.halted ? 1 : 0, run, f.N ? 1 : 0, f.V ? 1 : 0]
}

/**
 * CPU / INSTRUCTION_EXECUTOR 每拍步进（时序元件 step 接口）。
 * @param comp    元件实例
 * @param inputs  输入引脚值数组 [CLK, RST, IRQ, RUN]
 * @param ctx     { components: 全部元件数组, clkConnected?: bool, tick?: bool（默认 true） }
 * @returns 输出引脚值数组；本拍执行结果存于 comp.lastStep（{executed, ioWrites, breakpointHit, ...}）
 */
export function stepCpuComponent(comp, inputs = [], ctx = {}) {
  const st = ensureCpuState(comp)
  const p = comp.props || {}
  const [clk, rst, irqPin, run] = [0, 1, 2, 3].map(i => (inputs[i] ? 1 : 0))
  const pins = comp._cpuPins || (comp._cpuPins = { lastClk: 0, lastRun: 0 })
  const clkEdge = clk && !pins.lastClk
  const runEdge = run && !pins.lastRun
  pins.lastClk = clk
  pins.lastRun = run
  comp.lastStep = null

  if (rst) {
    resetCpuState(st, { running: p.autoRun !== false })
    return cpuOutputs(comp)
  }
  if (runEdge) {
    st.running = true
    if (st.halted && !st.error) st.halted = false
  }
  const src = p.clockSource || 'auto'
  const clkConnected = ctx.clkConnected ?? (comp.inputs?.[0]?.signal ? comp.inputs[0].signal !== 'Z' : false)
  const usePin = src === 'pin' || (src === 'auto' && clkConnected)
  const doStep = usePin ? clkEdge : ctx.tick !== false
  if (doStep && st.running) {
    const bus = makeCpuBus(comp, ctx.components || [], () => !!irqPin)
    comp.lastStep = cpuStep(st, bus)
  }
  return cpuOutputs(comp)
}

/** CPU 的 IRQ 引脚电平（调试器单步时使用） */
function irqPinOf(comp) {
  return () => !!(comp.inputs && comp.inputs[CPU_PIN.in.IRQ] && comp.inputs[CPU_PIN.in.IRQ].value)
}

/** 调试器单步：经过外设路由（IN 读到当前值），忽略 running 标志 */
export function debugStepCpu(comp, components, extIrq) {
  const st = ensureCpuState(comp)
  const bus = makeCpuBus(comp, components || [], extIrq || irqPinOf(comp))
  comp.lastStep = cpuStep(st, bus)
  return comp.lastStep
}

/**
 * 调试器连续执行（单步跳过 / 运行到光标）。
 * @param opts { mode: 'over'|'runTo', addr?, maxSteps?, onStep?(result) }  onStep 用于在每条指令后推进外设
 * @returns { steps, reason }
 */
export function debugRunCpu(comp, components, opts = {}) {
  const st = ensureCpuState(comp)
  const bus = makeCpuBus(comp, components || [], opts.extIrq || irqPinOf(comp))
  const runOpts = { maxSteps: opts.maxSteps ?? 10000, onStep: (r) => { comp.lastStep = r; if (opts.onStep) opts.onStep(r) } }
  if (opts.mode === 'over') return cpuStepOver(st, bus, runOpts)
  if (opts.mode === 'runTo') return cpuRunTo(st, bus, opts.addr ?? 0, runOpts)
  return cpuRun(st, bus, runOpts)
}

/** 复位 CPU 元件：寄存器/PC/SP/IE/数据 RAM 复位，保留断点；ROM 不受影响 */
export function resetCpuComponent(comp) {
  const st = ensureCpuState(comp)
  resetCpuState(st, { running: comp.props?.autoRun !== false })
  comp._cpuPins = { lastClk: 0, lastRun: 0 }
  comp.lastStep = null
  if (comp.ioOutputs) delete comp.ioOutputs
  return st
}

function cpuInit(props = {}) {
  return createCpuState({ running: props.autoRun !== false })
}

// ---------------------------------------------------------------------------
// 元件定义
// ---------------------------------------------------------------------------
export const CPU_COMPONENT_DEFS = {
  CPU: {
    name: '8位CPU',
    inputs: 4,
    outputs: 6,
    width: 160,
    height: hgt(200, 4, 6),
    color: '#663399',
    label: 'CPU',
    role: 'logic',
    isCPU: true,
    isMemory: true,
    external: true, // 输出由引擎 CPU/外设阶段写入
    clockPins: [0],
    inputDefaults: {},
    portLabels: { inputs: ['CLK', 'RST', 'IRQ', 'RUN'], outputs: ['Z', 'C', 'HALT', 'RUN', 'N', 'V'] },
    props: { ...CPU_PROPS },
    init: cpuInit,
    step: stepCpuComponent,
    // 迁移：输入 [2] 旧标签 INT（旧仿真当 STEP 用）现为 IRQ，新增 [3] RUN；旧 [2] 的连线迁移到 [3] RUN（见 portMigrations.js）。
    //       输出顺序沿用旧仿真实际行为 Z,C,HALT,RUN（旧 portLabels IO_WR/ADDR/DATA/HALT 是错的），新增 N,V。
    migration: 'state 由 ensureCpuState 自动迁移；comp.breakpoints 并入 state.breakpoints；comp.ioOutputs 废弃'
  },
  INSTRUCTION_EXECUTOR: {
    // 定位：CPU 的"寄存器显示"变体——同一执行核心，额外把所选寄存器（默认 R0）输出到 Q0-Q7
    name: '指令执行器（CPU+寄存器输出）',
    inputs: 4,
    outputs: 12,
    width: 140,
    height: hgt(240, 4, 12),
    color: '#663399',
    label: 'EXEC',
    role: 'logic',
    isCPU: true,
    isInstructionExecutor: true,
    isMemory: true,
    external: true,
    clockPins: [0],
    portLabels: { inputs: ['CLK', 'RST', 'IRQ', 'RUN'], outputs: [...range('Q', 8), 'Z', 'C', 'HALT', 'RUN'] },
    props: {
      ...CPU_PROPS,
      showReg: { type: 'enum', label: '输出寄存器', default: 'R0', options: ['R0', 'R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7'] }
    },
    init: cpuInit,
    step: stepCpuComponent,
    // 迁移例外：旧定义 16 输入(D0-D15，从未被使用)/20 输出(无标签) → 4 输入/12 输出。
    // 旧仿真把 inputs[0..2] 当 CLK/RST/STEP，下标 0/1 语义不变；连到 >=4 的输入、>=12 的输出的旧连线需在存档迁移中删除。
    migration: 'inputs 16→4, outputs 20→12：删除指向已移除引脚的连线'
  },
  ROM256: {
    name: '256x16 程序ROM',
    inputs: 8,
    outputs: 16,
    width: 120,
    height: hgt(180, 8, 16),
    color: '#663399',
    label: 'PROM',
    role: 'logic',
    isMemory: true,
    isProgramROM: true,
    isROM: true,
    preserveOnReset: true, // 复位不清空程序
    keepStateOnReset: true, // 引擎 resetSimulation 使用的字段名
    portLabels: { inputs: range('A', 8), outputs: range('D', 16) },
    props: {},
    // 组合读：D = ROM[A]；CPU 取指走 bus.readProg，不经过引脚；ROM 对 CPU 只读（ST/STX 写的是 CPU 内置数据 RAM）
    init: () => new Array(256).fill(0),
    evaluate: (i, s) => {
      let a = 0
      for (let k = 0; k < 8; k++) if (i[k]) a |= 1 << k
      const w = (Array.isArray(s) ? s[a] : 0) || 0
      return Array.from({ length: 16 }, (_, k) => (w >> k) & 1)
    }
  },
  IO_BRIDGE: {
    name: 'I/O 地址译码锁存器',
    inputs: 2,
    outputs: 13,
    width: 150,
    height: hgt(160, 2, 13),
    color: '#996633',
    label: 'IODEC',
    role: 'logic',
    isIOBridge: true,
    isMemory: true,
    external: true,
    peripheral: 'IO_BRIDGE',
    clockPins: [0],
    portLabels: { inputs: ['CLK', 'RST'], outputs: ['CS', ...range('A', 4), ...range('D', 8)] },
    props: periphProps(0x00, { mask: { type: 'int', label: '译码掩码', default: 0xF0, min: 0, max: 255 } }),
    init: () => PERIPHERALS.IO_BRIDGE.init(),
    // 旧 5 个输出位置不变（旧仿真为 ACT,P0-P3，现为 CS,A0-A3），新增 D0-D7
    migration: 'outputs 5→13（追加 D0-D7）；state 自动重建'
  },
  EXT_RAM: {
    name: '256x8 外部RAM',
    inputs: 18,
    outputs: 8,
    width: 140,
    height: hgt(200, 18, 8),
    color: '#996633',
    label: 'EXT_RAM',
    role: 'logic',
    isMemory: true,
    isExtRam: true,
    external: true,
    peripheral: 'EXT_RAM',
    clockPins: [9],
    portLabels: { inputs: [...range('A', 8), 'WE', 'CLK', ...range('DIN', 8)], outputs: range('D', 8) },
    props: periphProps(0x80),
    init: (p) => PERIPHERALS.EXT_RAM.init(p),
    migration: 'inputs 10→18（追加 DIN0-DIN7）；portConfig.addressPort 作为 basePort 兼容读取'
  },
  IO_PORT: {
    name: '通用I/O端口（GPIO）',
    inputs: 8,
    outputs: 8,
    width: 100,
    height: hgt(200, 8, 8),
    color: '#996633',
    label: 'GPIO',
    role: 'logic',
    isMemory: true,
    isIoPort: true,
    external: true,
    peripheral: 'IO_PORT',
    portLabels: { inputs: range('D', 8), outputs: range('Q', 8) },
    props: periphProps(0x90, { ddrReset: { type: 'int', label: 'DDR 复位值（1=输出）', default: 0xFF, min: 0, max: 255 } }),
    init: (p) => PERIPHERALS.IO_PORT.init(p),
    migration: '引脚不变；portConfig.portNumber 作为 basePort 兼容读取'
  },
  TIMER: {
    name: '定时器',
    inputs: 1,
    outputs: 2,
    width: 100,
    height: hgt(80, 1, 2),
    color: '#996633',
    label: 'TIMER',
    role: 'logic',
    isMemory: true,
    isTimer: true,
    external: true,
    peripheral: 'TIMER',
    clockPins: [0],
    portLabels: { inputs: ['CLK'], outputs: ['IRQ', 'OUT'] },
    props: periphProps(0x20, { clockSource: { type: 'enum', label: '计数时钟', default: 'tick', options: ['tick', 'pin'] } }),
    init: (p) => PERIPHERALS.TIMER.init(p),
    migration: 'outputs 1→2（追加 OUT）；portConfig.statusPort 作为 basePort 兼容读取'
  },
  UART: {
    name: 'UART串口（8N1）',
    inputs: 3,
    outputs: 4,
    width: 120,
    height: hgt(120, 3, 4),
    color: '#996633',
    label: 'UART',
    role: 'logic',
    isMemory: true,
    isUart: true,
    external: true,
    peripheral: 'UART',
    clockPins: [0],
    inputDefaults: { 2: 1 }, // RX 悬空 = 空闲高电平
    portLabels: { inputs: ['CLK', 'RST', 'RX'], outputs: ['TX', 'RX_READY', 'IRQ', 'TX_BUSY'] },
    props: periphProps(0xA0, {
      baudDiv: { type: 'int', label: '每位拍数（波特率分频）', default: 4, min: 1, max: 255 },
      clockSource: { type: 'enum', label: '波特率时钟', default: 'tick', options: ['tick', 'pin'] }
    }),
    init: (p) => PERIPHERALS.UART.init(p),
    // 迁移：输入 [0] 旧标签 TX_DATA → CLK，[1] 旧标签 CLK → RST（旧仿真 [0]=CLK，[1]=TX_DATA 一位数据无意义），[2] RX 不变；
    //       旧 [1]/[2] 的连线在存档迁移中删除（语义不符，见 portMigrations.js）；输出 [0] TX、[1] RX_READY 不变，追加 IRQ、TX_BUSY
    migration: 'inputs 标签改为 CLK,RST,RX；outputs 2→4'
  }
}

export const CPU_TYPES = ['CPU', 'INSTRUCTION_EXECUTOR']
export const PERIPHERAL_TYPES = Object.keys(PERIPHERALS)
