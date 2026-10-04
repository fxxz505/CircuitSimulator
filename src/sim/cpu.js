// ==================== 8 位 CPU 执行核心（纯函数式，不依赖 Vue） ====================
// 指令集见 ./isa.js。状态对象可 JSON 序列化（随电路文件保存）。
//
// bus 接口（每个 CPU 独立一个 bus）：
//   readProg(addr) -> 16 位指令字（必需）
//   readData(addr) / writeData(addr, v)   可选，缺省使用 state.ram（内置 256B 数据 RAM）
//   ioRead(port) -> 0..255                可选，缺省返回 0
//   ioWrite(port, v)                      可选；每次 OUT 恰好调用一次（= 一个写事件）
//   irq() -> bool                         可选；电平有效，IE=1 时在指令边界响应
import {
  decode, packFlags, unpackFlags, CONDITIONS, SP_INDEX, SP_RESET, IRQ_VECTOR, RESET_VECTOR, OP
} from './isa.js'

export const CPU_STATE_VERSION = 2

export function createCpuState(opts = {}) {
  const regs = new Array(8).fill(0)
  regs[SP_INDEX] = SP_RESET
  return {
    version: CPU_STATE_VERSION,
    regs,
    pc: RESET_VECTOR,
    ir: 0,
    flags: { Z: false, C: false, N: false, V: false },
    ie: false,
    halted: false,
    running: opts.running ?? false,
    cycles: 0,
    ram: new Array(256).fill(0),
    breakpoints: Array.isArray(opts.breakpoints) ? [...opts.breakpoints] : [],
    error: null,
    lastPc: 0,
    irqCount: 0
  }
}

/** 复位：寄存器/PC/SP/IE/RAM 清零，保留断点（可选保留 RAM） */
export function resetCpuState(state, opts = {}) {
  const fresh = createCpuState({ breakpoints: state?.breakpoints, running: opts.running })
  if (opts.keepRam && state?.ram) fresh.ram = [...state.ram]
  if (state) {
    for (const k of Object.keys(state)) delete state[k]
    Object.assign(state, fresh)
    return state
  }
  return fresh
}

/** 判断是否旧版（4 寄存器）状态 */
export function isLegacyCpuState(s) {
  return !s || typeof s !== 'object' || s.version !== CPU_STATE_VERSION || !Array.isArray(s.regs)
}

/** 旧版状态迁移：保留 R0-R3、PC、断点，其余复位 */
export function migrateCpuState(old) {
  if (!isLegacyCpuState(old)) return old
  const s = createCpuState({ breakpoints: Array.isArray(old?.breakpoints) ? old.breakpoints : [] })
  if (old && old.registers) {
    ;['R0', 'R1', 'R2', 'R3'].forEach((r, i) => { s.regs[i] = (old.registers[r] || 0) & 0xFF })
  }
  if (old && Number.isInteger(old.pc)) s.pc = old.pc & 0xFF
  return s
}

// ---------- 断点（数组存储，可 JSON 序列化） ----------
export function toggleBreakpoint(state, addr) {
  addr &= 0xFF
  const bp = state.breakpoints || (state.breakpoints = [])
  const i = bp.indexOf(addr)
  if (i >= 0) bp.splice(i, 1)
  else { bp.push(addr); bp.sort((a, b) => a - b) }
  return i < 0
}
export function hasBreakpoint(state, addr) {
  return Array.isArray(state.breakpoints) && state.breakpoints.includes(addr)
}

// ---------- 内部工具 ----------
function setZN(f, r) { f.Z = (r & 0xFF) === 0; f.N = (r & 0x80) !== 0 }

function add8(f, a, b, cin) {
  const r = a + b + cin
  const res = r & 0xFF
  f.C = r > 0xFF
  f.V = ((~(a ^ b) & (a ^ res)) & 0x80) !== 0
  setZN(f, res)
  return res
}
// 减法：C = 无借位（a >= b + borrow）
function sub8(f, a, b, borrow) {
  const r = a - b - borrow
  const res = r & 0xFF
  f.C = r >= 0
  f.V = (((a ^ b) & (a ^ res)) & 0x80) !== 0
  setZN(f, res)
  return res
}
function logic(f, res) { res &= 0xFF; f.C = false; f.V = false; setZN(f, res); return res }

function push(state, bus, v) {
  const sp = state.regs[SP_INDEX]
  writeRam(state, bus, sp, v & 0xFF)
  if (sp === 0) { state.error = '栈溢出（SP 从 0x00 回绕）'; state.halted = true }
  state.regs[SP_INDEX] = (sp - 1) & 0xFF
}
function pop(state, bus) {
  const sp = state.regs[SP_INDEX]
  if (sp === 0xFF) { state.error = '栈下溢（SP 已为 0xFF 时出栈）'; state.halted = true }
  const nsp = (sp + 1) & 0xFF
  state.regs[SP_INDEX] = nsp
  return readRam(state, bus, nsp) & 0xFF
}
function readRam(state, bus, a) {
  return bus.readData ? (bus.readData(a & 0xFF) & 0xFF) : (state.ram[a & 0xFF] & 0xFF)
}
function writeRam(state, bus, a, v) {
  if (bus.writeData) bus.writeData(a & 0xFF, v & 0xFF)
  else state.ram[a & 0xFF] = v & 0xFF
}

/** 进入中断：压栈 PC 与 FLAGS，清 IE，跳转 0x02 */
function enterInterrupt(state, bus) {
  push(state, bus, state.pc)
  push(state, bus, packFlags(state.flags))
  state.ie = false
  state.halted = state.error ? true : false
  state.pc = IRQ_VECTOR
  state.irqCount = (state.irqCount || 0) + 1
}

/**
 * 执行一步（一条指令，或响应一次中断）。
 * 返回 { executed, interrupted, halted, breakpointHit, ioWrites:[{port,value}], ioReads:[{port,value}], pc, error }
 * 断点检查在执行后针对新 PC：命中时 state.running=false，breakpointHit=true。
 */
export function cpuStep(state, bus) {
  const out = { executed: false, interrupted: false, halted: false, breakpointHit: false, ioWrites: [], ioReads: [], pc: state.pc, error: null }
  if (state.error) { state.halted = true; out.halted = true; out.error = state.error; return out }

  // 1. 指令边界：检查中断（HALT 状态下也可唤醒）
  const irq = typeof bus.irq === 'function' ? !!bus.irq() : false
  if (state.ie && irq) {
    enterInterrupt(state, bus)
    out.interrupted = true
    out.executed = true
    state.cycles++
    return finish(state, out)
  }
  if (state.halted) { out.halted = true; return out }

  // 2. 取指
  const pc = state.pc & 0xFF
  state.lastPc = pc
  const word = (bus.readProg(pc) ?? 0) & 0xFFFF
  state.ir = word
  state.pc = (pc + 1) & 0xFF
  const d = decode(word)
  const r = state.regs
  const f = state.flags
  out.executed = true
  state.cycles++

  if (!d.valid) {
    state.error = `非法指令 0x${word.toString(16).toUpperCase().padStart(4, '0')} @0x${pc.toString(16).toUpperCase().padStart(2, '0')}`
    state.halted = true
    return finish(state, out)
  }

  const rd = d.rd, rs = d.rs
  switch (d.id) {
    case 'NOP': break
    case 'MOV': r[rd] = r[rs]; break
    case 'ADD': r[rd] = add8(f, r[rd], r[rs], 0); break
    case 'ADC': r[rd] = add8(f, r[rd], r[rs], f.C ? 1 : 0); break
    case 'SUB': r[rd] = sub8(f, r[rd], r[rs], 0); break
    case 'SBC': r[rd] = sub8(f, r[rd], r[rs], f.C ? 0 : 1); break
    case 'AND': r[rd] = logic(f, r[rd] & r[rs]); break
    case 'OR': r[rd] = logic(f, r[rd] | r[rs]); break
    case 'XOR': r[rd] = logic(f, r[rd] ^ r[rs]); break
    case 'CMP': sub8(f, r[rd], r[rs], 0); break
    case 'SHL': { const v = r[rd]; f.C = (v & 0x80) !== 0; r[rd] = (v << 1) & 0xFF; f.V = false; setZN(f, r[rd]); break }
    case 'SHR': { const v = r[rd]; f.C = (v & 1) !== 0; r[rd] = v >> 1; f.V = false; setZN(f, r[rd]); break }
    case 'SAR': { const v = r[rd]; f.C = (v & 1) !== 0; r[rd] = ((v >> 1) | (v & 0x80)) & 0xFF; f.V = false; setZN(f, r[rd]); break }
    case 'ROL': { const v = r[rd]; const b7 = (v >> 7) & 1; f.C = !!b7; r[rd] = ((v << 1) | b7) & 0xFF; f.V = false; setZN(f, r[rd]); break }
    case 'ROR': { const v = r[rd]; const b0 = v & 1; f.C = !!b0; r[rd] = ((v >> 1) | (b0 << 7)) & 0xFF; f.V = false; setZN(f, r[rd]); break }
    case 'NOT': r[rd] = logic(f, ~r[rd]); break
    case 'NEG': r[rd] = sub8(f, 0, r[rd], 0); break

    case 'LDI': r[rd] = d.imm; break
    case 'ADDI': r[rd] = add8(f, r[rd], d.imm, 0); break
    case 'SUBI': r[rd] = sub8(f, r[rd], d.imm, 0); break
    case 'ANDI': r[rd] = logic(f, r[rd] & d.imm); break
    case 'ORI': r[rd] = logic(f, r[rd] | d.imm); break
    case 'XORI': r[rd] = logic(f, r[rd] ^ d.imm); break
    case 'CMPI': sub8(f, r[rd], d.imm, 0); break

    case 'LD': r[rd] = readRam(state, bus, d.addr); break
    case 'ST': writeRam(state, bus, d.addr, r[rd]); break
    case 'LDX': r[rd] = readRam(state, bus, r[rs]); break
    case 'STX': writeRam(state, bus, r[rs], r[rd]); break
    case 'LDP': r[rd] = (bus.readProg(r[rs] & 0xFF) ?? 0) & 0xFF; break
    case 'IN': {
      const v = (bus.ioRead ? bus.ioRead(d.port) : 0) & 0xFF
      r[rd] = v
      out.ioReads.push({ port: d.port, value: v })
      break
    }
    case 'OUT': {
      const v = r[rd] & 0xFF
      out.ioWrites.push({ port: d.port, value: v })
      if (bus.ioWrite) bus.ioWrite(d.port, v)
      break
    }

    case 'JMP': state.pc = d.addr; break
    case 'CALL': push(state, bus, state.pc); state.pc = d.addr; break
    case 'RET': state.pc = pop(state, bus); break
    case 'PUSH': push(state, bus, r[rd]); break
    case 'POP': r[rd] = pop(state, bus); break

    case 'HALT': state.halted = true; break
    case 'EI': state.ie = true; break
    case 'DI': state.ie = false; break
    case 'IRET': {
      const fl = pop(state, bus)
      Object.assign(f, unpackFlags(fl))
      state.pc = pop(state, bus)
      state.ie = true
      break
    }
    default:
      if (d.ins && d.ins.opcode === OP.JCC) {
        if (CONDITIONS[d.cond].test(f)) state.pc = d.addr
      }
  }
  return finish(state, out)
}

function finish(state, out) {
  out.pc = state.pc
  out.halted = !!state.halted
  out.error = state.error
  if (state.error) state.running = false
  if (!state.halted && hasBreakpoint(state, state.pc)) {
    out.breakpointHit = true
    state.running = false
  }
  return out
}

/**
 * 连续执行，直到停机 / 断点 / 到达 untilPc / 超过 maxSteps。
 * 返回 { steps, reason: 'halt'|'breakpoint'|'until'|'max'|'error', ioWrites }
 * opts.onStep(result) 可在每步后回调（例如推进外设时钟）。
 */
export function cpuRun(state, bus, opts = {}) {
  const max = opts.maxSteps ?? 10000
  const ioWrites = []
  let steps = 0
  while (steps < max) {
    const res = cpuStep(state, bus)
    steps++
    ioWrites.push(...res.ioWrites)
    if (opts.onStep) opts.onStep(res)
    if (res.error) return { steps, reason: 'error', ioWrites }
    if (opts.untilPc != null && state.pc === opts.untilPc && !res.halted) return { steps, reason: 'until', ioWrites }
    if (res.breakpointHit && !opts.ignoreBreakpoints) return { steps, reason: 'breakpoint', ioWrites }
    if (res.halted && !(state.ie && opts.waitIrq)) return { steps, reason: 'halt', ioWrites }
  }
  return { steps, reason: 'max', ioWrites }
}

/** 运行到光标：执行直到 PC == addr（或停机/断点/步数上限） */
export function cpuRunTo(state, bus, addr, opts = {}) {
  return cpuRun(state, bus, { ...opts, untilPc: addr & 0xFF })
}

/** 单步跳过：若当前指令是 CALL，则运行到其返回地址；否则等同单步 */
export function cpuStepOver(state, bus, opts = {}) {
  const word = (bus.readProg(state.pc & 0xFF) ?? 0) & 0xFFFF
  if ((word >> 11) === OP.CALL) {
    return cpuRunTo(state, bus, (state.pc + 1) & 0xFF, opts)
  }
  const res = cpuStep(state, bus)
  return { steps: 1, reason: res.halted ? 'halt' : 'step', ioWrites: res.ioWrites }
}

/** 由 ROM 数组构造最简 bus（无外设）；常用于调试器与测试 */
export function makeSimpleBus(rom, extra = {}) {
  return { readProg: a => (rom && rom[a & 0xFF]) || 0, ...extra }
}

/** 调试视图：栈内容（从 SP+1 到 0xFF） */
export function stackView(state) {
  const sp = state.regs[SP_INDEX]
  const items = []
  for (let a = 0xFF; a > sp; a--) items.push({ addr: a, value: state.ram[a] & 0xFF })
  return items
}
