// CPU / 指令执行器调试控制的公共工具。执行核心见 src/sim/cpu.js。
import { isLegacyCpuState, resetCpuState as simResetCpuState } from '../sim/cpu.js'
import { findRomForCpu } from '../sim/cpuComponentDefs.js'

/** 程序存储器类型（CPU 默认使用第一个 ROM256） */
export const PROGRAM_ROM_TYPES = ['ROM256']

/**
 * 查找 CPU/执行器关联的程序 ROM：优先 comp.props.romId，缺省为电路中第一个 ROM256。
 * 与引擎取指使用同一实现（findRomForCpu）。
 * @param {object[]} components
 * @param {object} comp
 */
export function findAssociatedROM(components, comp) {
  if (!comp) return null
  return findRomForCpu(comp, components)
}

/** ROM 的数据数组（兼容 state 为数组 / TypedArray / { memory }） */
export function romData(rom) {
  if (!rom || !rom.state) return []
  if (Array.isArray(rom.state) || ArrayBuffer.isView(rom.state)) return rom.state
  if (rom.state.memory) return rom.state.memory
  return []
}

function zeroValues(obj) {
  if (!obj || typeof obj !== 'object') return
  for (const k of Object.keys(obj)) {
    const v = obj[k]
    if (typeof v === 'boolean') obj[k] = false
    else if (typeof v === 'number') obj[k] = 0
  }
}

/**
 * 复位 CPU 状态（原地修改），不修改程序 ROM、保留断点。
 * 新版状态（src/sim/cpu.js）调用 resetCpuState；无法识别的旧结构仅把数值清零（旧存档在仿真时会被 migrateCpuState 升级）。
 * @param {object} state comp.state
 */
export function resetCpuState(state) {
  if (!state || typeof state !== 'object') return
  if (!isLegacyCpuState(state)) {
    simResetCpuState(state, { running: false })
    return
  }
  if (state.registers && typeof state.registers === 'object') {
    if (Array.isArray(state.registers) || ArrayBuffer.isView(state.registers)) state.registers.fill(0)
    else zeroValues(state.registers)
  }
  if (state.flags && typeof state.flags === 'object') zeroValues(state.flags)
  state.pc = 0
  state.ir = 0
  if ('sp' in state) state.sp = 0xFF
  if (Array.isArray(state.stack) || ArrayBuffer.isView(state.stack)) state.stack.fill(0)
  if ('interruptEnable' in state) state.interruptEnable = false
  state.running = false
  if ('cyclesExecuted' in state) state.cyclesExecuted = 0
}

/** 寄存器快照（用于高亮变化的寄存器）：新版 state.regs → { R0..R7 } */
export function snapshotRegisters(state) {
  const regs = state && (state.regs || state.registers)
  if (!regs) return {}
  if (Array.isArray(regs) || ArrayBuffer.isView(regs)) {
    const out = {}
    for (let i = 0; i < regs.length; i++) out['R' + i] = regs[i]
    return out
  }
  return { ...regs }
}

/** 比较两次寄存器快照，返回发生变化的寄存器名 */
export function diffRegisters(before, after) {
  const changed = []
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (before[k] !== after[k]) changed.push(k)
  }
  return changed
}

/**
 * 切换断点。新版状态存于 comp.state.breakpoints；尚无新版状态的元件暂存 comp.breakpoints
 * （ensureCpuState 迁移时并入 state.breakpoints）。均为可 JSON 序列化的升序数组。
 * @returns {number[]} 新的断点数组
 */
export function toggleBreakpoint(comp, addr, enabled) {
  const useState = comp.state && !isLegacyCpuState(comp.state)
  let bp = useState ? comp.state.breakpoints : comp.breakpoints
  if (bp instanceof Set) bp = [...bp]
  if (!Array.isArray(bp)) bp = []
  const has = bp.includes(addr)
  const want = enabled === undefined ? !has : !!enabled
  if (want && !has) bp = [...bp, addr].sort((a, b) => a - b)
  else if (!want && has) bp = bp.filter(a => a !== addr)
  if (useState) comp.state.breakpoints = bp
  else comp.breakpoints = bp
  return bp
}
