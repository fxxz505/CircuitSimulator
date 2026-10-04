// CPU / 指令执行器调试器适配层：App 只调用这里的统一接口。
// 执行核心统一为 src/sim（cpu.js + cpuComponentDefs.js），由仿真引擎 useSimulation 暴露：
//   simulation.debugStepCpu(comp) / debugStepOver(comp) / debugRunTo(comp, addr) / resetCPU(comp)
// 旧存档的 4 寄存器状态在首次访问时由 ensureCpuState（内部调用 migrateCpuState）自动升级，不再有"旧版状态"分支。
import { ensureCpuState } from '../sim/cpuComponentDefs.js'
import { snapshotRegisters, diffRegisters } from './cpuControl'

/** 规范化断点数组：去重、过滤非法地址、升序 */
export function normalizeBreakpoints(list) {
  return [...new Set((list || []).filter(a => Number.isInteger(a) && a >= 0 && a <= 0xFF))].sort((a, b) => a - b)
}

/**
 * @param {{ circuit: object, simulation: object }} deps
 */
export function createCpuDebugAdapter({ simulation }) {
  function ready(comp) {
    if (!comp) return false
    ensureCpuState(comp)
    return true
  }

  /** 在操作前后比较寄存器，返回变化的寄存器名（R0..R7、PC） */
  function tracked(comp, fn) {
    const before = snapshotRegisters(comp.state)
    const pcBefore = comp.state.pc
    const r = fn()
    const changed = diffRegisters(before, snapshotRegisters(comp.state))
    if (comp.state.pc !== pcBefore) changed.push('PC')
    return { changed, result: r }
  }

  /** 单步执行一条指令（经过外设路由），返回变化的寄存器名 */
  function step(comp) {
    if (!ready(comp)) return []
    return tracked(comp, () => simulation.debugStepCpu(comp)).changed
  }

  /** 单步跳过（CALL 整体执行到返回） */
  function stepOver(comp) {
    if (!ready(comp)) return []
    return tracked(comp, () => simulation.debugStepOver(comp)).changed
  }

  /** 运行到指定地址；返回停止原因 'until'|'halt'|'breakpoint'|'error'|'max' */
  function runTo(comp, addr) {
    if (!ready(comp)) return 'none'
    const r = simulation.debugRunTo(comp, addr)
    return (r && r.reason) || 'done'
  }

  function run(comp) {
    if (!ready(comp)) return
    comp.state.running = true
    if (comp.state.halted && !comp.state.error) comp.state.halted = false
    simulation.simulate()
  }

  function pause(comp) {
    if (!ready(comp)) return
    comp.state.running = false
    simulation.simulate()
  }

  /** 复位：寄存器、PC、SP、IE、标志、数据 RAM；保留断点，不改 ROM */
  function reset(comp) {
    if (!ready(comp)) return
    simulation.resetCPU(comp)
  }

  /** 断点统一存于 comp.state.breakpoints（随电路保存） */
  function getBreakpoints(comp) {
    if (!ready(comp)) return []
    return comp.state.breakpoints || []
  }

  function setBreakpoints(comp, list) {
    if (!ready(comp)) return
    comp.state.breakpoints = normalizeBreakpoints(list)
    if (comp.breakpoints !== undefined) delete comp.breakpoints // 旧字段
  }

  function toggleBreakpoint(comp, addr, enabled) {
    if (!ready(comp)) return
    const cur = getBreakpoints(comp)
    const has = cur.includes(addr)
    const want = enabled === undefined ? !has : !!enabled
    if (want !== has) setBreakpoints(comp, want ? [...cur, addr] : cur.filter(a => a !== addr))
  }

  return { step, stepOver, runTo, run, pause, reset, getBreakpoints, setBreakpoints, toggleBreakpoint }
}
