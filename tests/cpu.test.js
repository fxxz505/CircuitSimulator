// ==================== CPU / ISA / 汇编器 / 外设 测试 ====================
import { describe, it, expect } from 'vitest'
import {
  INSTRUCTIONS, INSTRUCTION_BY_ID, encode, decode, disassemble, getInstructionDocs, OP
} from '../src/sim/isa.js'
import {
  createCpuState, cpuStep, cpuRun, cpuRunTo, cpuStepOver, toggleBreakpoint, migrateCpuState, stackView, makeSimpleBus
} from '../src/sim/cpu.js'
import { assemble, assembleOrThrow } from '../src/sim/assembler.js'
import { TIMER, EXT_RAM, UART, createIoBus, tickPeripheral, getBasePort } from '../src/sim/peripherals.js'
import { CPU_COMPONENT_DEFS, stepCpuComponent, findRomForCpu, makeCpuBus } from '../src/sim/cpuComponentDefs.js'
import { ASM_TEMPLATES } from '../src/constants/asmTemplates.js'
import { INSTRUCTION_DOCS, INSTRUCTION_FORMATS } from '../src/constants/assemblyInstructions.js'

// ---------- 工具 ----------
function asm(src) { return assembleOrThrow(src).words }

/** 运行纯 CPU 程序（无外设）直到停机 */
function runProg(src, { maxSteps = 5000, init } = {}) {
  const words = asm(src)
  const s = createCpuState({ running: true })
  if (init) init(s)
  const bus = makeSimpleBus(words)
  const r = cpuRun(s, bus, { maxSteps })
  return { s, r, words }
}

/** 单条指令测试：设置寄存器/标志 → 执行一条 → 返回状态 */
function exec1(src, regs = {}, flags = {}) {
  const words = asm(src)
  const s = createCpuState()
  Object.entries(regs).forEach(([k, v]) => { s.regs[+k.slice(1)] = v })
  Object.assign(s.flags, flags)
  cpuStep(s, makeSimpleBus(words))
  return s
}

/** 小型系统：CPU + 外设，按拍推进（每拍：CPU 一条指令 → 外设 tick） */
function makeSystem(src, comps = [], pinInputs = {}) {
  const words = asm(src)
  const s = createCpuState({ running: true })
  comps.forEach(c => { c.props = c.props || {} })
  const io = createIoBus(comps)
  const bus = { readProg: a => words[a] || 0, ioRead: io.ioRead, ioWrite: io.ioWrite, irq: io.irq }
  const outs = new Map()
  const writes = []
  function tick(n = 1) {
    for (let k = 0; k < n; k++) {
      const res = cpuStep(s, bus)
      writes.push(...res.ioWrites)
      for (const c of comps) {
        const inp = typeof pinInputs[c.id] === 'function' ? pinInputs[c.id](outs) : (pinInputs[c.id] || [])
        outs.set(c.id, tickPeripheral(c, inp))
      }
    }
  }
  return { s, words, tick, outs, writes, bus }
}

const flagsOf = s => ({ Z: s.flags.Z, C: s.flags.C, N: s.flags.N, V: s.flags.V })

// =====================================================================
describe('ISA 编码表', () => {
  it('NOP 的机器码为 0x0000，0x0000 解码为 NOP', () => {
    expect(encode('NOP')).toBe(0)
    expect(decode(0).id).toBe('NOP')
    expect(disassemble(0)).toBe('NOP')
  })

  it('所有指令编码/解码往返一致', () => {
    for (const ins of INSTRUCTIONS) {
      const samples = []
      for (const rd of [0, 3, 7]) for (const rs of [0, 5, 7]) for (const v of [0, 0x5A, 0xFF]) {
        samples.push({ rd, rs, imm: v, addr: v, port: v })
      }
      for (const f of samples) {
        const w = encode(ins.id, f)
        expect(w).toBeGreaterThanOrEqual(0)
        expect(w).toBeLessThanOrEqual(0xFFFF)
        const d = decode(w)
        expect(d.id, `${ins.id} ${JSON.stringify(f)} → 0x${w.toString(16)}`).toBe(ins.id)
        if (ins.operands.includes('rd')) expect(d.rd).toBe(f.rd)
        if (ins.operands.includes('rs') || ins.operands.includes('ind')) expect(d.rs).toBe(f.rs)
        if (ins.operands.includes('imm8')) expect(d.imm).toBe(f.imm)
        if (ins.operands.some(o => o === 'addr' || o === 'target' || o === 'port')) expect(d.addr).toBe(f.addr)
        // 反汇编再汇编得到相同机器码
        const re = assemble(disassemble(w))
        expect(re.ok, disassemble(w) + ' ' + JSON.stringify(re.errors)).toBe(true)
        expect(re.words[0]).toBe(w)
      }
    }
  })

  it('不同指令的编码互不冲突', () => {
    const seen = new Map()
    for (const ins of INSTRUCTIONS) {
      const w = encode(ins.id, { rd: 1, rs: 2, imm: 3, addr: 3, port: 3 })
      expect(seen.has(w), `${ins.id} 与 ${seen.get(w)} 冲突`).toBe(false)
      seen.set(w, ins.id)
    }
  })

  it('非法编码解码为 ILLEGAL，执行时停机并报错', () => {
    const bad = (OP.R << 11) | 0x1F // 子功能 31 未定义
    expect(decode(bad).valid).toBe(false)
    const s = createCpuState()
    const r = cpuStep(s, makeSimpleBus([bad]))
    expect(r.halted).toBe(true)
    expect(s.error).toMatch(/非法指令/)
  })

  it('encode 对越界字段抛错', () => {
    expect(() => encode('LDI', { rd: 8, imm: 1 })).toThrow()
    expect(() => encode('LDI', { rd: 0, imm: 256 })).toThrow()
  })

  it('文档元数据与 ISA 表一致', () => {
    const docs = getInstructionDocs()
    expect(docs.length).toBe(INSTRUCTIONS.length)
    expect(INSTRUCTION_DOCS.length).toBe(INSTRUCTIONS.length)
    for (const d of docs) {
      expect(d.syntax && d.desc && d.encoding).toBeTruthy()
      expect(d.encoding.replace(/\s/g, '').length).toBe(16)
      expect(INSTRUCTION_FORMATS[d.id]).toBeTruthy()
    }
    // 必须包含的指令
    for (const m of ['NOP', 'HALT', 'EI', 'DI', 'IRET', 'CALL', 'RET', 'PUSH', 'POP', 'JEQ', 'JNE', 'JCS', 'JCC', 'JMI', 'JPL', 'JVS', 'JVC', 'JMP',
      'LD', 'ST', 'LDX', 'STX', 'IN', 'OUT', 'ADC', 'SBC', 'XOR', 'SAR', 'ROL', 'ROR', 'NEG', 'MOV', 'LDI', 'CMPI']) {
      expect(INSTRUCTION_BY_ID[m], m).toBeTruthy()
    }
  })
})

// =====================================================================
describe('指令语义与标志', () => {
  const cases = [
    // [源码, 初始寄存器, 初始标志, 期望 Rd(寄存器名,值), 期望标志(部分)]
    ['ADD R0, R1', { R0: 0x10, R1: 0x20 }, {}, ['R0', 0x30], { Z: false, C: false, N: false, V: false }],
    ['ADD R0, R1', { R0: 0xFF, R1: 0x01 }, {}, ['R0', 0x00], { Z: true, C: true, V: false }],
    ['ADD R0, R1', { R0: 0x7F, R1: 0x01 }, {}, ['R0', 0x80], { N: true, V: true, C: false }],
    ['ADC R0, R1', { R0: 0x10, R1: 0x20 }, { C: true }, ['R0', 0x31], { C: false }],
    ['ADC R0, R1', { R0: 0xFF, R1: 0x00 }, { C: true }, ['R0', 0x00], { Z: true, C: true }],
    ['SUB R0, R1', { R0: 5, R1: 3 }, {}, ['R0', 2], { C: true, Z: false }],          // 无借位 C=1
    ['SUB R0, R1', { R0: 3, R1: 5 }, {}, ['R0', 0xFE], { C: false, N: true }],       // 借位 C=0
    ['SUB R0, R1', { R0: 0x80, R1: 0x01 }, {}, ['R0', 0x7F], { V: true, N: false }],
    ['SBC R0, R1', { R0: 5, R1: 3 }, { C: false }, ['R0', 1], { C: true }],
    ['SBC R0, R1', { R0: 5, R1: 3 }, { C: true }, ['R0', 2], { C: true }],
    ['SBC R0, R1', { R0: 0, R1: 0 }, { C: false }, ['R0', 0xFF], { C: false, N: true }],
    ['AND R0, R1', { R0: 0xF0, R1: 0x3C }, { C: true, V: true }, ['R0', 0x30], { C: false, V: false }],
    ['OR R0, R1', { R0: 0xF0, R1: 0x0F }, { C: true }, ['R0', 0xFF], { C: false, N: true }],
    ['XOR R0, R1', { R0: 0xAA, R1: 0xAA }, {}, ['R0', 0], { Z: true }],
    ['MOV R3, R5', { R5: 0x42 }, { Z: true }, ['R3', 0x42], { Z: true }],             // MOV 不改标志
    ['SHL R0', { R0: 0x81 }, {}, ['R0', 0x02], { C: true }],
    ['SHR R0', { R0: 0x81 }, {}, ['R0', 0x40], { C: true }],
    ['SAR R0', { R0: 0x82 }, {}, ['R0', 0xC1], { C: false, N: true }],
    ['ROL R0', { R0: 0x81 }, {}, ['R0', 0x03], { C: true }],
    ['ROR R0', { R0: 0x01 }, {}, ['R0', 0x80], { C: true, N: true }],
    ['NOT R0', { R0: 0x0F }, {}, ['R0', 0xF0], { N: true, C: false }],
    ['NEG R0', { R0: 0x01 }, {}, ['R0', 0xFF], { N: true, C: false }],
    ['NEG R0', { R0: 0x00 }, {}, ['R0', 0x00], { Z: true, C: true }],
    ['NEG R0', { R0: 0x80 }, {}, ['R0', 0x80], { V: true }],
    ['LDI R2, 0xAB', {}, {}, ['R2', 0xAB], {}],
    ['LDI R2, -1', {}, {}, ['R2', 0xFF], {}],
    ['ADDI R1, 200', { R1: 100 }, {}, ['R1', 44], { C: true }],
    ['SUBI R1, 1', { R1: 1 }, {}, ['R1', 0], { Z: true, C: true }],
    ['ANDI R1, 0x0F', { R1: 0xAB }, {}, ['R1', 0x0B], {}],
    ['ORI R1, 0x80', { R1: 0x01 }, {}, ['R1', 0x81], { N: true }],
    ['XORI R1, 0xFF', { R1: 0x0F }, {}, ['R1', 0xF0], {}],
    ['INC R6', { R6: 0xFF }, {}, ['R6', 0], { Z: true, C: true }],
    ['DEC R6', { R6: 0 }, {}, ['R6', 0xFF], { C: false, N: true }],
    ['CLR R4', { R4: 0x55 }, {}, ['R4', 0], { Z: true }]
  ]
  for (const [src, regs, flags, [rn, rv], ef] of cases) {
    it(`${src} ${JSON.stringify(regs)} ${JSON.stringify(flags)}`, () => {
      const s = exec1(src, regs, flags)
      expect(s.regs[+rn.slice(1)]).toBe(rv)
      for (const [k, v] of Object.entries(ef)) expect(s.flags[k], k).toBe(v)
    })
  }

  it('CMP / CMPI 只改标志，不改寄存器', () => {
    let s = exec1('CMP R0, R1', { R0: 5, R1: 5 })
    expect(s.regs[0]).toBe(5)
    expect(flagsOf(s)).toMatchObject({ Z: true, C: true })
    s = exec1('CMPI R0, 10', { R0: 5 })
    expect(s.regs[0]).toBe(5)
    expect(flagsOf(s)).toMatchObject({ Z: false, C: false, N: true })
  })

  it('条件跳转按标志判断', () => {
    const conds = {
      JEQ: [{ Z: true }, { Z: false }], JNE: [{ Z: false }, { Z: true }],
      JCS: [{ C: true }, { C: false }], JCC: [{ C: false }, { C: true }],
      JMI: [{ N: true }, { N: false }], JPL: [{ N: false }, { N: true }],
      JVS: [{ V: true }, { V: false }], JVC: [{ V: false }, { V: true }]
    }
    for (const [m, [taken, not]] of Object.entries(conds)) {
      expect(exec1(`${m} 0x40`, {}, taken).pc, m + ' taken').toBe(0x40)
      expect(exec1(`${m} 0x40`, {}, not).pc, m + ' not taken').toBe(1)
    }
    expect(exec1('JMP 0x33').pc).toBe(0x33)
  })

  it('CMP + JEQ 实现"相等则跳转"', () => {
    const { s } = runProg(`
      LDI R0, 7
      LDI R1, 7
      CMP R0, R1
      JEQ eq
      LDI R2, 1
      HALT
    eq: LDI R2, 2
      HALT`)
    expect(s.regs[2]).toBe(2)
  })

  it('LD/ST 直接地址读写数据 RAM（不碰 ROM），结果 8 位', () => {
    const { s, words } = runProg(`
      LDI R0, 0xAB
      ST R0, [0x80]
      LD R1, [0x80]
      ST R1, [0xFF - 1]
      HALT`)
    expect(s.ram[0x80]).toBe(0xAB)
    expect(s.regs[1]).toBe(0xAB)
    expect(s.ram[0xFE]).toBe(0xAB)
    expect(words[0]).toBe(encode('LDI', { rd: 0, imm: 0xAB })) // ROM 不被改写
  })

  it('LD/ST [Rs] 寄存器间接寻址', () => {
    const { s } = runProg(`
      LDI R1, 0x30
      LDI R0, 0x5A
      ST R0, [R1]
      INC R1
      LDI R0, 0x6B
      ST R0, [R1]
      LDI R2, 0x30
      LD R3, [R2]
      INC R2
      LD R4, [R2]
      HALT`)
    expect(s.ram[0x30]).toBe(0x5A)
    expect(s.ram[0x31]).toBe(0x6B)
    expect(s.regs[3]).toBe(0x5A)
    expect(s.regs[4]).toBe(0x6B)
  })

  it('LDP 读取 ROM 中的 .db 数据', () => {
    const { s } = runProg(`
      LDI R1, tbl
      LDP R0, [R1]
      HALT
    tbl: .db 0x9C`)
    expect(s.regs[0]).toBe(0x9C)
  })

  it('PUSH/POP/CALL/RET 使用数据 RAM 中的栈，SP=R7 从 0xFF 向下增长', () => {
    const words = asm(`
      LDI R0, 0x11
      PUSH R0
      CALL sub
      POP R1
      HALT
    sub:
      RET`)
    const s = createCpuState()
    const bus = makeSimpleBus(words)
    cpuStep(s, bus); cpuStep(s, bus) // LDI, PUSH
    expect(s.regs[7]).toBe(0xFE)
    expect(s.ram[0xFF]).toBe(0x11)
    cpuStep(s, bus) // CALL
    expect(s.regs[7]).toBe(0xFD)
    expect(s.ram[0xFE]).toBe(3) // 返回地址
    expect(stackView(s).map(x => x.value)).toEqual([0x11, 3])
    cpuStep(s, bus) // RET
    expect(s.pc).toBe(3)
    cpuStep(s, bus) // POP
    expect(s.regs[1]).toBe(0x11)
    expect(s.regs[7]).toBe(0xFF)
  })

  it('栈下溢检测', () => {
    const { s, r } = runProg('POP R0\nHALT')
    expect(r.reason).toBe('error')
    expect(s.error).toMatch(/下溢/)
  })

  it('IN/OUT 端口号完整 8 位，每次 OUT 恰好一次写事件', () => {
    const writes = []
    const words = asm(`
      LDI R0, 0x5A
      OUT R0, 0xA0
      OUT R0, 0xFF
      IN R1, 0x90
      HALT`)
    const s = createCpuState()
    const bus = { readProg: a => words[a] || 0, ioWrite: (p, v) => writes.push([p, v]), ioRead: p => (p === 0x90 ? 0x77 : 0) }
    const r = cpuRun(s, bus)
    expect(r.ioWrites).toEqual([{ port: 0xA0, value: 0x5A }, { port: 0xFF, value: 0x5A }])
    expect(writes).toEqual([[0xA0, 0x5A], [0xFF, 0x5A]])
    expect(s.regs[1]).toBe(0x77)
  })

  it('HALT 停机后不再执行', () => {
    const { s } = runProg('HALT\nLDI R0, 1')
    expect(s.halted).toBe(true)
    const r = cpuStep(s, makeSimpleBus(asm('HALT\nLDI R0, 1')))
    expect(r.executed).toBe(false)
    expect(s.regs[0]).toBe(0)
  })
})

// =====================================================================
describe('中断', () => {
  const ISR_PROG = `
  .org 0
      JMP main
  .org 2
  isr:
      INC R5
      IRET
  main:
      LDI R0, 0x80
      ADDI R0, 0x80     ; 置 Z=1 C=1，测试 FLAGS 保存/恢复
      EI
  spin:
      JMP spin`

  it('IE=1 且 IRQ 有效：在指令边界压栈 PC/FLAGS，跳转 0x02，IRET 恢复', () => {
    const words = asm(ISR_PROG)
    const s = createCpuState()
    let line = false
    const bus = { readProg: a => words[a] || 0, irq: () => line }
    for (let i = 0; i < 5; i++) cpuStep(s, bus) // JMP main, LDI, ADDI, EI, JMP spin
    expect(s.ie).toBe(true)
    expect(s.flags.Z && s.flags.C).toBe(true)
    const pcBefore = s.pc
    line = true
    const r = cpuStep(s, bus)
    expect(r.interrupted).toBe(true)
    expect(s.pc).toBe(0x02)
    expect(s.ie).toBe(false)
    expect(s.ram[0xFF]).toBe(pcBefore)
    expect(s.ram[0xFE] & 0b11).toBe(0b11) // Z、C 已保存
    line = false
    cpuStep(s, bus) // INC R5（清 Z/C）
    expect(s.flags.Z).toBe(false)
    cpuStep(s, bus) // IRET
    expect(s.pc).toBe(pcBefore)
    expect(s.ie).toBe(true)
    expect(s.flags.Z && s.flags.C).toBe(true)
    expect(s.regs[7]).toBe(0xFF)
    expect(s.regs[5]).toBe(1)
  })

  it('IE=0 时忽略 IRQ', () => {
    const words = asm('NOP\nNOP\nNOP')
    const s = createCpuState()
    cpuStep(s, { readProg: a => words[a] || 0, irq: () => true })
    expect(s.pc).toBe(1)
  })

  it('HALT 可被中断唤醒', () => {
    const words = asm(`
      JMP main
    .org 2
      LDI R3, 0x77
      IRET
    main:
      EI
      HALT
      LDI R4, 0x44
      HALT`)
    const s = createCpuState()
    let line = false
    const bus = { readProg: a => words[a] || 0, irq: () => line }
    for (let i = 0; i < 5; i++) cpuStep(s, bus)
    expect(s.halted).toBe(true)
    line = true
    cpuStep(s, bus)
    line = false
    expect(s.halted).toBe(false)
    expect(s.pc).toBe(2)
    cpuRun(s, bus)
    expect(s.regs[3]).toBe(0x77)
    expect(s.regs[4]).toBe(0x44)
  })

  it('TIMER 触发 IRQ → ISR → IRET（timer_irq 模板）', () => {
    const timer = { id: 't', type: 'TIMER', props: {} }
    const gpio = { id: 'g', type: 'IO_PORT', props: {} }
    const sys = makeSystem(ASM_TEMPLATES.find(t => t.id === 'timer_irq').source, [timer, gpio])
    sys.tick(200)
    let guard = 0
    while (!sys.s.halted && guard++ < 20) sys.tick(1) // 等 ISR 返回到 HALT 等待
    expect(sys.s.halted).toBe(true)
    const count = sys.s.ram[0x10]
    expect(count).toBeGreaterThanOrEqual(15)
    expect(count).toBeLessThanOrEqual(20)
    expect(timer.state.expiries).toBeGreaterThanOrEqual(count)
    expect(gpio.state.outputReg).toBe(count)
    expect(sys.s.regs[7]).toBe(0xFF) // 栈平衡
    // GPIO 输出引脚 = OUT & DDR
    expect(sys.outs.get('g')).toEqual(Array.from({ length: 8 }, (_, i) => (count >> i) & 1))
  })
})

// =====================================================================
describe('汇编器', () => {
  it('标签（区分大小写、同行 label: instr）正确解析为地址', () => {
    const r = assemble(`
start: LDI R0, 3
Loop:  DEC R0
       JNE Loop
       JMP start
loop:  HALT`)
    expect(r.ok).toBe(true)
    expect(r.symbols).toMatchObject({ start: 0, Loop: 1, loop: 4 })
    expect(decode(r.words[2]).addr).toBe(1)
    expect(decode(r.words[3]).addr).toBe(0)
    expect(r.words[3]).not.toBe(r.words[2])
  })

  it('loop: JMP loop 不再被编码成跳到 0', () => {
    const r = assemble('NOP\nloop: JMP loop')
    expect(decode(r.words[1]).addr).toBe(1)
  })

  it('.org / .db / .dw / .equ', () => {
    const r = assemble(`
.equ BASE, 0x20
.equ N 3
LIMIT .equ BASE + N * 2
  LDI R0, LIMIT
.org 0x10
data: .db 1, -1, 'A', "hi", '\\n'
.dw 0x1234
  LDI R1, data`)
    expect(r.ok, JSON.stringify(r.errors)).toBe(true)
    expect(decode(r.words[0]).imm).toBe(0x26)
    expect(r.words.slice(0x10, 0x16)).toEqual([1, 0xFF, 65, 104, 105, 10])
    expect(r.words[0x16]).toBe(0x1234)
    expect(decode(r.words[0x17]).imm).toBe(0x10)
    expect(r.words.slice(1, 0x10).every(w => w === 0)).toBe(true) // 空洞填 NOP
  })

  it('数字格式：十六进制/二进制/十进制/字符/h 后缀/表达式', () => {
    const r = assemble("LDI R0, 0x1F\nLDI R1, 0b101\nLDI R2, 99\nLDI R3, 'z'\nLDI R4, 0Fh\nLDI R5, (1 << 4) | 3\nLDI R6, ~0 & 0xFF")
    expect(r.ok, JSON.stringify(r.errors)).toBe(true)
    expect(r.words.map(w => decode(w).imm)).toEqual([0x1F, 5, 99, 122, 15, 0x13, 0xFF])
  })

  it('注释 ; 与 //，大小写不敏感的助记符和寄存器', () => {
    const r = assemble('ldi r0, 1 ; 注释\n  add R0, r0 // 注释\n// 整行注释\nhalt')
    expect(r.ok).toBe(true)
    expect(r.words.length).toBe(3)
  })

  it('源码行映射（addr → line, line → addr）', () => {
    const r = assemble('; c\n\nLDI R0, 1\nlbl:\n  HALT')
    expect(r.lineMap).toEqual({ 0: 3, 1: 5 })
    expect(r.addrToLine[1]).toBe(5)
    expect(r.lineToAddr[3]).toBe(0)
  })

  const errCases = [
    ['LDI R0, 256', 1, /立即数超出/],
    ['LDI R0, -129', 1, /立即数超出/],
    ['NOP\nSUB R1, R1, R2', 2, /操作数过多/],
    ['ADD R0', 1, /操作数不足/],
    ['MOV R8, R0', 1, /未知寄存器/],
    ['FOO R0', 1, /未知助记符/],
    ['NOP\n\nJMP nowhere', 3, /未定义/],
    ['a: NOP\na: NOP', 2, /重复/],
    ['LD R0, 0x10', 1, /内存地址/],
    ['LD R0, [0x100]', 1, /超出范围/],
    ['OUT R0, 300', 1, /端口号超出/],
    ['.org 0x200', 1, /超出范围/],
    ['.db 300', 1, /8 位/],
    ['.bogus 1', 1, /未知伪指令/],
    ['LOAD R0, [1]', 1, /已废弃/],
    ['ADD R0, 5', 1, /寄存器/],
    ['LDI R0, R1', 1, /立即数/],
    ['.org 0xFF\nNOP\nNOP', 3, /容量/],
    ['.org 1\nNOP\n.org 1\nHALT', 4, /重叠/]
  ]
  for (const [src, line, re] of errCases) {
    it(`报错: ${src.replace(/\n/g, ' ⏎ ')}`, () => {
      const r = assemble(src)
      expect(r.ok).toBe(false)
      expect(r.words).toEqual([])
      expect(r.errors[0].line).toBe(line)
      expect(r.errors[0].message).toMatch(re)
    })
  }

  it('一次汇编报告多个错误（各带行号）', () => {
    const r = assemble('FOO\nLDI R0, 999\nJMP x')
    expect(r.errors.map(e => e.line)).toEqual([1, 2, 3])
  })

  it('ST/OUT 接受两种操作数顺序', () => {
    expect(asm('ST [0x10], R2')[0]).toBe(asm('ST R2, [0x10]')[0])
    expect(asm('OUT 0x90, R2')[0]).toBe(asm('OUT R2, 0x90')[0])
  })
})

// =====================================================================
describe('内置模板端到端', () => {
  it('每个模板都能汇编通过', () => {
    for (const t of ASM_TEMPLATES) {
      const r = assemble(t.source)
      expect(r.ok, `${t.id}: ${JSON.stringify(r.errors)}`).toBe(true)
    }
  })

  it('led_blink：GPIO 交替输出 1/0', () => {
    const gpio = { id: 'g', type: 'IO_PORT' }
    const sys = makeSystem(ASM_TEMPLATES.find(t => t.id === 'led_blink').source, [gpio])
    sys.tick(200)
    const vals = sys.writes.filter(w => w.port === 0x90).map(w => w.value)
    expect(vals.length).toBeGreaterThanOrEqual(6)
    vals.forEach((v, i) => expect(v).toBe(i % 2 === 0 ? 1 : 0))
  })

  it('counter：输出 0..9 后归零', () => {
    const sys = makeSystem(ASM_TEMPLATES.find(t => t.id === 'counter').source, [{ id: 'g', type: 'IO_PORT' }])
    sys.tick(100)
    const vals = sys.writes.map(w => w.value).slice(0, 12)
    expect(vals).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0, 1])
  })

  it('memory_copy：RAM[0x40..0x47] = 表', () => {
    const { s } = runProg(ASM_TEMPLATES.find(t => t.id === 'memory_copy').source)
    expect(s.halted).toBe(true)
    expect(s.ram.slice(0x40, 0x48)).toEqual([0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88])
  })

  it('calculator：13 × 11 = 143', () => {
    const { s } = runProg(ASM_TEMPLATES.find(t => t.id === 'calculator').source)
    expect(s.regs[2]).toBe(143)
    expect(s.ram[0]).toBe(143)
  })

  it('fibonacci：RAM[0x10..] = 1 1 2 … 233', () => {
    const { s } = runProg(ASM_TEMPLATES.find(t => t.id === 'fibonacci').source)
    expect(s.ram.slice(0x10, 0x1D)).toEqual([1, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89, 144, 233])
    expect(s.ram[0x1D]).toBe(0)
  })

  it('stack_demo：和为 55，R4 与 SP 恢复', () => {
    const { s } = runProg(ASM_TEMPLATES.find(t => t.id === 'stack_demo').source)
    expect(s.ram[0]).toBe(55)
    expect(s.regs[4]).toBe(0xAA)
    expect(s.regs[0]).toBe(10)
    expect(s.regs[7]).toBe(0xFF)
  })

  it('ext_ram_rw：外部 RAM 0..15，读回和为 120', () => {
    const ram = { id: 'r', type: 'EXT_RAM' }
    const sys = makeSystem(ASM_TEMPLATES.find(t => t.id === 'ext_ram_rw').source, [ram])
    sys.tick(400)
    expect(sys.s.halted).toBe(true)
    expect(ram.state.memory.slice(0, 17)).toEqual([...Array(16).keys(), 0])
    expect(sys.s.ram[0]).toBe(120)
    expect(ram.state.writes).toBe(16)
  })

  it('uart_hello：终端收到 "Hello!\\n"，TX 引脚为 8N1 波形', () => {
    const uart = { id: 'u', type: 'UART', props: { baudDiv: 2 } }
    const sys = makeSystem(ASM_TEMPLATES.find(t => t.id === 'uart_hello').source, [uart])
    sys.tick(400)
    expect(uart.terminal).toBe('Hello!\n')
    expect(uart.state.sent).toBe(7)
  })

  it('io_port_demo：输入高 4 位镜像到输出低 4 位', () => {
    const gpio = { id: 'g', type: 'IO_PORT' }
    const pinVal = 0xA0
    const sys = makeSystem(ASM_TEMPLATES.find(t => t.id === 'io_port_demo').source, [gpio],
      { g: Array.from({ length: 8 }, (_, i) => (pinVal >> i) & 1) })
    sys.tick(40)
    expect(gpio.state.ddr).toBe(0x0F)
    expect(gpio.state.outputReg).toBe(0x0A)
    expect(sys.outs.get('g')).toEqual([0, 1, 0, 1, 0, 0, 0, 0])
  })

  it('empty：直接停机', () => {
    const { s } = runProg(ASM_TEMPLATES.find(t => t.id === 'empty').source)
    expect(s.halted).toBe(true)
  })
})

// =====================================================================
describe('外设', () => {
  it('端口号从 comp.props 读取，兼容旧 portConfig/portNumber', () => {
    expect(getBasePort({ props: { basePort: 0x40 } }, 0x20)).toBe(0x40)
    expect(getBasePort({ portConfig: { addressPort: 0x84 } }, 0x80)).toBe(0x84)
    expect(getBasePort({ portNumber: 0x91 }, 0x90)).toBe(0x91)
    expect(getBasePort({}, 0xA0)).toBe(0xA0)
    const g = { type: 'IO_PORT', props: { basePort: 0xC0 } }
    const io = createIoBus([g])
    io.ioWrite(0xC0, 0x33)
    expect(g.state.outputReg).toBe(0x33)
    io.ioWrite(0x90, 0x44)
    expect(g.state.outputReg).toBe(0x33)
  })

  it('TIMER：只在写 CMD 时装载 preload，单次模式到 0 置 IF 并停止，STATUS 读清', () => {
    const t = { type: 'TIMER', props: {} }
    TIMER.onIoWrite(t, 0x21, 3)
    for (let i = 0; i < 5; i++) tickPeripheral(t, [])
    expect(t.state.running).toBe(false) // 尚未启动
    TIMER.onIoWrite(t, 0x22, 0x01)
    expect(tickPeripheral(t, [])[0]).toBe(0)
    expect(tickPeripheral(t, [])[0]).toBe(0)
    expect(tickPeripheral(t, [])[0]).toBe(1) // 第 3 拍到期
    expect(TIMER.irq(t)).toBe(true)
    expect(t.state.running).toBe(false)
    expect(TIMER.onIoRead(t, 0x20) & 1).toBe(1)
    expect(TIMER.irq(t)).toBe(false) // 读清
    expect(TIMER.onIoRead(t, 0x20) & 1).toBe(0)
  })

  it('TIMER：周期模式自动重装，预分频', () => {
    const t = { type: 'TIMER', props: {} }
    TIMER.onIoWrite(t, 0x21, 2)
    TIMER.onIoWrite(t, 0x22, 0x01 | 0x04 | (1 << 4)) // 周期 + 预分频 2
    let fires = 0
    for (let i = 0; i < 16; i++) {
      tickPeripheral(t, [])
      if (t.state.interruptFlag) { fires++; TIMER.onIoWrite(t, 0x20, 0) }
    }
    expect(fires).toBe(4) // 每 2×2=4 拍一次
    expect(t.state.running).toBe(true)
  })

  it('TIMER：clockSource=pin 时按 CLK 上升沿计数', () => {
    const t = { type: 'TIMER', props: { clockSource: 'pin' } }
    TIMER.onIoWrite(t, 0x21, 2)
    TIMER.onIoWrite(t, 0x22, 1)
    tickPeripheral(t, [0]); tickPeripheral(t, [0]); tickPeripheral(t, [0])
    expect(t.state.counter).toBe(2)
    tickPeripheral(t, [1]); tickPeripheral(t, [1]); tickPeripheral(t, [0]); tickPeripheral(t, [1])
    expect(t.state.interruptFlag).toBe(1)
  })

  it('EXT_RAM：自增模式下每次写/读只自增一次', () => {
    const r = { type: 'EXT_RAM', props: {} }
    const io = createIoBus([r])
    io.ioWrite(0x82, 0x02)
    io.ioWrite(0x80, 0x10)
    io.ioWrite(0x81, 0xAA)
    expect(r.state.addressReg).toBe(0x11)
    io.ioWrite(0x81, 0xBB)
    expect(r.state.addressReg).toBe(0x12)
    for (let i = 0; i < 10; i++) tickPeripheral(r, []) // 时钟拍不影响地址
    expect(r.state.addressReg).toBe(0x12)
    io.ioWrite(0x80, 0x10)
    expect(io.ioRead(0x81)).toBe(0xAA)
    expect(io.ioRead(0x81)).toBe(0xBB)
    expect(io.ioRead(0x80)).toBe(0x12)
    expect(r.state.memory[0x10]).toBe(0xAA)
    expect(r.state.memory[0x11]).toBe(0xBB)
    expect(r.state.memory[0x12]).toBe(0)
  })

  it('EXT_RAM：CTRL bit2 清空；直连模式 DIN 引脚写入', () => {
    const r = { type: 'EXT_RAM', props: {} }
    EXT_RAM.onIoWrite(r, 0x81, 0x55)
    EXT_RAM.onIoWrite(r, 0x82, 0x04)
    expect(r.state.memory[0]).toBe(0)
    const pins = (a, we, clk, din) => [...Array.from({ length: 8 }, (_, i) => (a >> i) & 1), we, clk, ...Array.from({ length: 8 }, (_, i) => (din >> i) & 1)]
    tickPeripheral(r, pins(5, 1, 0, 0x3C))
    expect(r.state.memory[5]).toBe(0)
    const out = tickPeripheral(r, pins(5, 1, 1, 0x3C))
    expect(r.state.memory[5]).toBe(0x3C)
    expect(out).toEqual([0, 0, 1, 1, 1, 1, 0, 0])
    tickPeripheral(r, pins(5, 0, 0, 0xFF)); tickPeripheral(r, pins(5, 0, 1, 0xFF)) // WE=0 不写
    expect(r.state.memory[5]).toBe(0x3C)
  })

  it('IO_PORT GPIO：DDR/OUT/IN，Q = OUT & DDR，DATA 读回混合值', () => {
    const g = { type: 'IO_PORT', props: { ddrReset: 0 } }
    const io = createIoBus([g])
    io.ioWrite(0x90, 0xFF)
    expect(tickPeripheral(g, [1, 0, 1, 0, 1, 0, 1, 0])).toEqual([0, 0, 0, 0, 0, 0, 0, 0]) // 全输入
    io.ioWrite(0x91, 0xF0)
    const out = tickPeripheral(g, [1, 0, 1, 0, 1, 0, 1, 0])
    expect(out).toEqual([0, 0, 0, 0, 1, 1, 1, 1])
    expect(io.ioRead(0x92)).toBe(0x55)
    expect(io.ioRead(0x90)).toBe(0xF5) // 高 4 位来自 OUT，低 4 位来自引脚
    expect(io.ioRead(0x91)).toBe(0xF0)
  })

  it('UART：8N1 帧波形（起始 0、LSB first、停止 1），0x00 也完整发送', () => {
    const u = { type: 'UART', props: { baudDiv: 3 } }
    UART.onIoWrite(u, 0xA0, 0x53) // 0101 0011
    UART.onIoWrite(u, 0xA0, 0x00)
    const tx = []
    for (let i = 0; i < 70; i++) tx.push(tickPeripheral(u, [0, 0, 1])[0])
    const bitsOf = (start) => Array.from({ length: 10 }, (_, k) => tx[start + k * 3 + 1])
    expect(bitsOf(0)).toEqual([0, 1, 1, 0, 0, 1, 0, 1, 0, 1])
    // 每位持续 3 拍
    expect(tx.slice(0, 3)).toEqual([0, 0, 0])
    expect(tx.slice(3, 6)).toEqual([1, 1, 1])
    expect(bitsOf(30)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 1])
    expect(tx.slice(60)).toEqual(new Array(10).fill(1)) // 空闲高
    expect(u.terminal).toBe('S\u0000')
    expect(u.state.sent).toBe(2)
  })

  it('UART：TX→RX 回环收到相同字节，STATUS/IRQ 正确', () => {
    const a = { id: 'a', type: 'UART', props: { baudDiv: 4 } }
    const b = { id: 'b', type: 'UART', props: { baudDiv: 4, basePort: 0xB0 } }
    const io = createIoBus([a, b])
    io.ioWrite(0xB1, 0x01) // b: RXIE
    const msg = [0x00, 0xFF, 0x41, 0x96]
    msg.forEach(v => io.ioWrite(0xA0, v))
    let aTx = 1
    for (let i = 0; i < 4 * 10 * 4 + 20; i++) {
      const oa = tickPeripheral(a, [0, 0, 1])
      tickPeripheral(b, [0, 0, aTx])
      aTx = oa[0]
    }
    expect(io.ioRead(0xB1) & 1).toBe(1)
    expect(io.irq()).toBe(true)
    const got = []
    while (io.ioRead(0xB1) & 1) got.push(io.ioRead(0xB0))
    expect(got).toEqual(msg)
    expect(b.state.frameError).toBe(false)
    expect(io.irq()).toBe(false)
  })

  it('UART：停止位为 0 时置帧错误', () => {
    const u = { type: 'UART', props: { baudDiv: 2 } }
    const frame = [0, 1, 0, 1, 0, 1, 0, 1, 0, 0] // 停止位错误
    tickPeripheral(u, [0, 0, 1])
    for (const b of frame) { tickPeripheral(u, [0, 0, b]); tickPeripheral(u, [0, 0, b]) }
    for (let i = 0; i < 4; i++) tickPeripheral(u, [0, 0, 1])
    expect(u.state.frameError).toBe(true)
    expect(UART.onIoRead(u, 0xA1) & 8).toBe(8)
  })

  it('IO_BRIDGE：地址译码，CS 每次写事件脉冲一拍，锁存端口与数据', () => {
    const br = { type: 'IO_BRIDGE', props: { basePort: 0x40, mask: 0xF0 } }
    const io = createIoBus([br])
    io.ioWrite(0x43, 0x5A)
    const o1 = tickPeripheral(br, [0, 0])
    expect(o1[0]).toBe(1)
    expect(o1.slice(1, 5)).toEqual([1, 1, 0, 0])
    expect(o1.slice(5)).toEqual([0, 1, 0, 1, 1, 0, 1, 0])
    expect(tickPeripheral(br, [0, 0])[0]).toBe(0) // 只脉冲一拍
    io.ioWrite(0x90, 1) // 不在译码范围
    expect(tickPeripheral(br, [0, 0])[0]).toBe(0)
    expect(br.state.writeCount).toBe(1)
    expect(CPU_COMPONENT_DEFS.IO_BRIDGE.outputs).toBe(o1.length)
  })
})

// =====================================================================
describe('调试：断点 / 运行到光标 / 单步跳过', () => {
  const SRC = `
    LDI R0, 0
loop:
    INC R0
    CMPI R0, 5
    JNE loop
    CALL sub
    HALT
sub:
    LDI R1, 9
    RET`

  it('断点用数组存储、可 JSON 序列化，cpuStep 命中时停止运行', () => {
    const words = asm(SRC)
    const s = createCpuState({ running: true })
    expect(toggleBreakpoint(s, 1)).toBe(true)
    expect(JSON.parse(JSON.stringify(s)).breakpoints).toEqual([1])
    const r = cpuRun(s, makeSimpleBus(words))
    expect(r.reason).toBe('breakpoint')
    expect(s.pc).toBe(1)
    expect(s.running).toBe(false)
    // 再跑一次：第二次循环命中
    const r2 = cpuRun(s, makeSimpleBus(words))
    expect(r2.reason).toBe('breakpoint')
    expect(s.regs[0]).toBe(1)
    toggleBreakpoint(s, 1)
    expect(s.breakpoints).toEqual([])
    expect(cpuRun(s, makeSimpleBus(words)).reason).toBe('halt')
    expect(s.regs[0]).toBe(5)
  })

  it('运行到光标', () => {
    const words = asm(SRC)
    const s = createCpuState()
    const r = cpuRunTo(s, makeSimpleBus(words), 5)
    expect(r.reason).toBe('until')
    expect(s.regs[0]).toBe(5)
  })

  it('单步跳过 CALL', () => {
    const words = asm(SRC)
    const s = createCpuState()
    cpuRunTo(s, makeSimpleBus(words), 4)
    const r = cpuStepOver(s, makeSimpleBus(words))
    expect(r.reason).toBe('until')
    expect(s.pc).toBe(5)
    expect(s.regs[1]).toBe(9)
  })

  it('旧版 CPU 状态迁移', () => {
    const s = migrateCpuState({ registers: { R0: 1, R1: 2, R2: 3, R3: 300 }, pc: 7, flags: { ZERO: true } })
    expect(s.regs.slice(0, 4)).toEqual([1, 2, 3, 300 & 0xFF])
    expect(s.pc).toBe(7)
    expect(s.regs[7]).toBe(0xFF)
  })
})

// =====================================================================
describe('CPU 元件定义（cpuComponentDefs）', () => {
  it('portLabels 数量与 inputs/outputs 一致', () => {
    for (const [type, d] of Object.entries(CPU_COMPONENT_DEFS)) {
      expect(d.portLabels.inputs.length, type).toBe(d.inputs)
      expect(d.portLabels.outputs.length, type).toBe(d.outputs)
      expect(d.isMemory, type).toBe(true)
      expect(d.height).toBeGreaterThanOrEqual((Math.max(d.inputs, d.outputs) + 1) * 20)
    }
    expect(CPU_COMPONENT_DEFS.CPU.portLabels.inputs).toEqual(['CLK', 'RST', 'IRQ', 'RUN'])
    expect(CPU_COMPONENT_DEFS.CPU.portLabels.outputs).toEqual(['Z', 'C', 'HALT', 'RUN', 'N', 'V'])
  })

  function bench(src, extra = []) {
    const rom = { id: 'rom1', type: 'ROM256', state: new Array(256).fill(0) }
    asm(src).forEach((w, i) => { rom.state[i] = w })
    const cpu = { id: 'cpu1', type: 'CPU', props: { autoRun: true, clockSource: 'tick' } }
    return { rom, cpu, comps: [cpu, rom, ...extra] }
  }

  it('stepCpuComponent：每拍一条指令，输出 Z/C/HALT/RUN/N/V，RST 复位', () => {
    const { cpu, comps } = bench('LDI R0, 0x80\nORI R0, 0\nHALT')
    let out = stepCpuComponent(cpu, [0, 0, 0, 0], { components: comps })
    expect(cpu.state.regs[0]).toBe(0x80)
    out = stepCpuComponent(cpu, [0, 0, 0, 0], { components: comps })
    expect(out).toEqual([0, 0, 0, 1, 1, 0])
    out = stepCpuComponent(cpu, [0, 0, 0, 0], { components: comps })
    expect(out[2]).toBe(1)
    expect(out[3]).toBe(0)
    out = stepCpuComponent(cpu, [0, 1, 0, 0], { components: comps })
    expect(cpu.state.pc).toBe(0)
    expect(out[2]).toBe(0)
  })

  it('clockSource=pin：只在 CLK 上升沿执行', () => {
    const { cpu, comps } = bench('INC R0\nINC R0\nINC R0')
    cpu.props.clockSource = 'pin'
    for (const clk of [0, 1, 1, 0, 1, 0, 0]) stepCpuComponent(cpu, [clk, 0, 0, 0], { components: comps })
    expect(cpu.state.regs[0]).toBe(2)
  })

  it('CPU 绑定 ROM：props.romId 优先，空时用第一个 ROM256', () => {
    const r1 = { id: 'a', type: 'ROM256', state: [1] }
    const r2 = { id: 'b', type: 'ROM256', state: [2] }
    expect(findRomForCpu({ props: {} }, [r1, r2])).toBe(r1)
    expect(findRomForCpu({ props: { romId: 'b' } }, [r1, r2])).toBe(r2)
    expect(findRomForCpu({ props: { romId: 'zz' } }, [r1, r2])).toBe(r1)
  })

  it('多 CPU 不共享 I/O 总线（外设 props.cpuId 归属）', () => {
    const g1 = { id: 'g1', type: 'IO_PORT', props: { cpuId: 'c1' } }
    const g2 = { id: 'g2', type: 'IO_PORT', props: { cpuId: 'c2' } }
    const c1 = { id: 'c1', type: 'CPU', props: {} }
    const c2 = { id: 'c2', type: 'CPU', props: {} }
    makeCpuBus(c1, [g1, g2]).ioWrite(0x90, 0x11)
    makeCpuBus(c2, [g1, g2]).ioWrite(0x90, 0x22)
    expect(g1.state.outputReg).toBe(0x11)
    expect(g2.state.outputReg).toBe(0x22)
  })

  it('外部 IRQ 引脚触发中断', () => {
    const { cpu, comps } = bench('JMP main\n.org 2\nINC R6\nIRET\nmain: EI\nspin: JMP spin')
    for (let i = 0; i < 3; i++) stepCpuComponent(cpu, [0, 0, 0, 0], { components: comps })
    stepCpuComponent(cpu, [0, 0, 1, 0], { components: comps })
    expect(cpu.state.pc).toBe(2)
    stepCpuComponent(cpu, [0, 0, 0, 0], { components: comps })
    stepCpuComponent(cpu, [0, 0, 0, 0], { components: comps })
    expect(cpu.state.regs[6]).toBe(1)
  })

  it('INSTRUCTION_EXECUTOR：Q0-Q7 输出 R0', () => {
    const rom = { id: 'r', type: 'ROM256', state: asm('LDI R0, 0xA5\nHALT') }
    const ex = { id: 'e', type: 'INSTRUCTION_EXECUTOR', props: { clockSource: 'tick' } }
    const out = stepCpuComponent(ex, [0, 0, 0, 0], { components: [ex, rom] })
    expect(out.length).toBe(CPU_COMPONENT_DEFS.INSTRUCTION_EXECUTOR.outputs)
    expect(out.slice(0, 8)).toEqual([1, 0, 1, 0, 0, 1, 0, 1])
  })

  it('旧存档 CPU 状态（含 Set 外的数组断点）自动迁移', () => {
    const { cpu, comps } = bench('INC R0\nHALT')
    cpu.state = { registers: { R0: 3, R1: 0, R2: 0, R3: 0 }, pc: 0, flags: { ZERO: false } }
    cpu.breakpoints = [1]
    stepCpuComponent(cpu, [0, 0, 0, 0], { components: comps })
    expect(cpu.state.regs[0]).toBe(4)
    expect(cpu.state.breakpoints).toEqual([1])
    expect(cpu.lastStep.breakpointHit).toBe(true)
  })
})
