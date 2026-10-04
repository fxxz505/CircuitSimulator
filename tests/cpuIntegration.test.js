// ==================== CPU 集成端到端测试（useCircuit + useSimulation + src/sim） ====================
import { describe, it, expect } from 'vitest'
import { useCircuit } from '../src/composables/useCircuit'
import { useSimulation } from '../src/composables/useSimulation'
import { assembleOrThrow } from '../src/sim/assembler.js'
import { uartReceiveByte } from '../src/sim/peripherals.js'
import { CPU_COMPONENT_DEFS } from '../src/sim/cpuComponentDefs.js'
import { COMPONENT_TYPES } from '../src/constants/componentTypes'
import { ASM_TEMPLATES } from '../src/constants/asmTemplates.js'
import { createCpuDebugAdapter } from '../src/utils/cpuDebugAdapter'

function bench() {
  const circuit = useCircuit()
  const sim = useSimulation(circuit)
  return { circuit, sim }
}

/** 汇编并烧录到 ROM（写入 state 数组，与 App.loadToROM 一致） */
function burn(rom, src) {
  const words = assembleOrThrow(src).words
  rom.state.fill(0)
  words.forEach((w, i) => { rom.state[i] = w })
  return words
}

function ticks(sim, n) { for (let i = 0; i < n; i++) sim.stepSimulation() }

function runUntil(sim, cond, max = 2000) {
  for (let i = 0; i < max; i++) {
    if (cond()) return i
    sim.stepSimulation()
  }
  return cond() ? max : -1
}

function setSwitch(sw, v) {
  sw.state = v ? 1 : 0
  sw.outputs[0].value = sw.state
}

/** CPU + ROM（ROM 先放，CPU 绑定它） */
function cpuWithRom(circuit, src, x = 0) {
  const rom = circuit.addComponent('ROM256', x, 0)
  const cpu = circuit.addComponent('CPU', x + 200, 0)
  cpu.props.romId = rom.id
  if (src) burn(rom, src)
  return { rom, cpu }
}

describe('元件定义合并', () => {
  it('componentTypes 中的 CPU 生态条目来自 cpuComponentDefs，引脚与新定义一致', () => {
    for (const t of Object.keys(CPU_COMPONENT_DEFS)) {
      const a = COMPONENT_TYPES[t], b = CPU_COMPONENT_DEFS[t]
      expect(a.inputs, t).toBe(b.inputs)
      expect(a.outputs, t).toBe(b.outputs)
      expect(a.portLabels, t).toEqual(b.portLabels)
      expect(a.portLabels.inputs.length, t).toBe(a.inputs)
      expect(a.portLabels.outputs.length, t).toBe(a.outputs)
      expect(a.isMemory, t).toBe(true)
    }
    expect(COMPONENT_TYPES.ROM256.keepStateOnReset).toBe(true)
    expect(COMPONENT_TYPES.CPU.external).toBe(true)
    expect(COMPONENT_TYPES.UART.external).toBe(true)
  })

  it('新建元件：props 默认值、引脚数', () => {
    const { circuit } = bench()
    const cpu = circuit.addComponent('CPU', 0, 0)
    expect(cpu.inputs.length).toBe(4)
    expect(cpu.outputs.length).toBe(6)
    expect(cpu.props.autoRun).toBe(true)
    expect(cpu.state.version).toBe(2)
    const ex = circuit.addComponent('INSTRUCTION_EXECUTOR', 0, 0)
    expect([ex.inputs.length, ex.outputs.length]).toEqual([4, 12])
    const u = circuit.addComponent('UART', 0, 0)
    expect([u.inputs.length, u.outputs.length]).toEqual([3, 4])
    expect(u.props.basePort).toBe(0xA0)
  })
})

describe('CPU + ROM + GPIO 端到端', () => {
  const SUM = `
    LDI R0, 0
    LDI R1, 5
loop:
    ADD R0, R1
    DEC R1
    JNE loop
    OUT R0, 0x90
    HALT
`
  it('累加 1..5 = 15，OUT 到 GPIO 点亮 Q0-Q3 的 LED；每拍只执行一条指令', () => {
    const { circuit, sim } = bench()
    const { cpu } = cpuWithRom(circuit, SUM)
    const gpio = circuit.addComponent('IO_PORT', 400, 0)
    const leds = Array.from({ length: 8 }, (_, i) => {
      const l = circuit.addComponent('LED', 600, i * 60)
      circuit.addWire(gpio, i, l, 0)
      return l
    })
    const halt = circuit.addComponent('LED', 400, 300)
    circuit.addWire(cpu, 2, halt, 0) // HALT 输出
    sim.resetSimulation()
    expect(cpu.state.cycles).toBe(0)
    sim.stepSimulation()
    expect(cpu.state.cycles).toBe(1)
    sim.simulate() // 未推进时钟拍的 simulate 不执行指令
    sim.simulate()
    expect(cpu.state.cycles).toBe(1)
    const n = runUntil(sim, () => cpu.state.halted, 100)
    expect(n).toBeGreaterThan(0)
    expect(cpu.state.regs[0]).toBe(15)
    expect(cpu.state.cycles).toBe(sim.tickCount.value) // 1 拍 1 条
    expect(leds.map(l => l.inputs[0].value)).toEqual([1, 1, 1, 1, 0, 0, 0, 0])
    expect(halt.inputs[0].value).toBe(1)
    expect(gpio.state.outputReg).toBe(15)
  })

  it('CLK 接线后按 CLK 上升沿执行（手动开关），写事件只生效一次', () => {
    const { circuit, sim } = bench()
    const { cpu } = cpuWithRom(circuit, `
    LDI R0, 0x02
    OUT R0, 0x82      ; EXT_RAM 自增模式
    LDI R1, 7
    OUT R1, 0x81      ; 写 mem[0]=7，地址自增到 1
    HALT
`)
    const ram = circuit.addComponent('EXT_RAM', 400, 0)
    const clk = circuit.addComponent('SWITCH', 0, 300)
    circuit.addWire(clk, 0, cpu, 0)
    sim.resetSimulation()
    ticks(sim, 5) // 时钟拍不驱动已接 CLK 的 CPU
    expect(cpu.state.cycles).toBe(0)
    for (let i = 0; i < 4; i++) {
      setSwitch(clk, 1); sim.simulate()
      setSwitch(clk, 0); sim.simulate()
    }
    expect(cpu.state.cycles).toBe(4)
    expect(ram.state.memory[0]).toBe(7)
    expect(ram.state.addressReg).toBe(1)
    // 重复 simulate / 时钟拍不会重放写事件
    for (let i = 0; i < 5; i++) sim.simulate()
    ticks(sim, 5)
    expect(ram.state.writes).toBe(1)
    expect(ram.state.addressReg).toBe(1)
  })
})

describe('中断', () => {
  it('TIMER 周期中断（经 cpuId 总线）触发 ISR，计数输出到 GPIO', () => {
    const { circuit, sim } = bench()
    const tpl = ASM_TEMPLATES.find(t => t.id === 'timer_irq')
    const { cpu } = cpuWithRom(circuit, tpl.source)
    const timer = circuit.addComponent('TIMER', 400, 0)
    const gpio = circuit.addComponent('IO_PORT', 400, 200)
    sim.resetSimulation()
    ticks(sim, 200)
    expect(cpu.state.irqCount).toBeGreaterThanOrEqual(10)
    expect(gpio.state.outputReg).toBe(cpu.state.ram[0x10])
    expect(gpio.state.outputReg).toBeGreaterThanOrEqual(10)
    expect(timer.state.expiries).toBeGreaterThanOrEqual(cpu.state.irqCount)
  })

  it('IRQ 引脚：开关拉高 CPU 的 IRQ 输入进入 ISR（向量 0x02）', () => {
    const { circuit, sim } = bench()
    const { cpu } = cpuWithRom(circuit, `
.org 0x00
    JMP main
.org 0x02
    LDI R1, 0x55
    OUT R1, 0x90
    HALT
main:
    EI
idle:
    JMP idle
`)
    const gpio = circuit.addComponent('IO_PORT', 400, 0)
    const sw = circuit.addComponent('SWITCH', 0, 300)
    circuit.addWire(sw, 0, cpu, 2)
    sim.resetSimulation()
    ticks(sim, 10)
    expect(gpio.state.outputReg).toBe(0)
    setSwitch(sw, 1)
    ticks(sim, 4)
    expect(cpu.state.irqCount).toBe(1)
    expect(gpio.state.outputReg).toBe(0x55)
  })

  it('TIMER 的 IRQ 输出引脚可连线到其它元件（OUT 每次到期翻转）', () => {
    const { circuit, sim } = bench()
    const timer = circuit.addComponent('TIMER', 0, 0)
    const led = circuit.addComponent('LED', 200, 0)
    const out = circuit.addComponent('LED', 200, 100)
    circuit.addWire(timer, 0, led, 0)
    circuit.addWire(timer, 1, out, 0)
    const { cpu } = cpuWithRom(circuit, `
    LDI R0, 3
    OUT R0, 0x21
    LDI R0, 0x01
    OUT R0, 0x22
    HALT
`, 400)
    sim.resetSimulation()
    ticks(sim, 4)
    expect(cpu.state.halted).toBe(false)
    ticks(sim, 6)
    expect(led.inputs[0].value).toBe(1)
    expect(out.inputs[0].value).toBe(1)
  })
})

describe('EXT_RAM', () => {
  it('端口模式写读（自增只发生一次），直连模式 CLK/WE/DIN 写入', () => {
    const { circuit, sim } = bench()
    const { cpu } = cpuWithRom(circuit, `
    LDI R0, 0x02
    OUT R0, 0x82
    LDI R0, 5
    OUT R0, 0x80
    LDI R1, 0xAA
    OUT R1, 0x81
    LDI R1, 0xBB
    OUT R1, 0x81
    LDI R0, 5
    OUT R0, 0x80
    IN R2, 0x81
    IN R3, 0x81
    IN R4, 0x80
    HALT
`)
    const ram = circuit.addComponent('EXT_RAM', 400, 0)
    sim.resetSimulation()
    runUntil(sim, () => cpu.state.halted, 100)
    expect(ram.state.memory[5]).toBe(0xAA)
    expect(ram.state.memory[6]).toBe(0xBB)
    expect(cpu.state.regs[2]).toBe(0xAA)
    expect(cpu.state.regs[3]).toBe(0xBB)
    expect(cpu.state.regs[4]).toBe(7)
    expect(ram.state.writes).toBe(2)

    // 直连：A 悬空 = 0，WE=1，DIN0=1，CLK 上升沿写入 mem[0]=1，D0 输出 1
    const we = circuit.addComponent('SWITCH', 0, 400)
    const clk = circuit.addComponent('SWITCH', 0, 460)
    const din = circuit.addComponent('SWITCH', 0, 520)
    const led = circuit.addComponent('LED', 600, 0)
    circuit.addWire(we, 0, ram, 8)
    circuit.addWire(clk, 0, ram, 9)
    circuit.addWire(din, 0, ram, 10)
    circuit.addWire(ram, 0, led, 0)
    setSwitch(we, 1); setSwitch(din, 1)
    sim.simulate()
    expect(led.inputs[0].value).toBe(0)
    setSwitch(clk, 1); sim.simulate()
    expect(ram.state.memory[0]).toBe(1)
    expect(led.inputs[0].value).toBe(1)
  })
})

describe('UART', () => {
  it('TX：uart_hello 模板 8N1 帧送到 terminal，TX 引脚接另一 UART 的 RX 收到相同字节', () => {
    const { circuit, sim } = bench()
    const tpl = ASM_TEMPLATES.find(t => t.id === 'uart_hello')
    const { cpu } = cpuWithRom(circuit, tpl.source)
    const u = circuit.addComponent('UART', 400, 0)
    const rx = circuit.addComponent('UART', 400, 200)
    rx.props.basePort = 0xB0
    rx.props.cpuId = 'nobody' // 不挂在 CPU 上
    circuit.addWire(u, 0, rx, 2)
    sim.resetSimulation()
    const n = runUntil(sim, () => u.terminal === 'Hello!\n', 2000)
    expect(n).toBeGreaterThan(0)
    expect(cpu.state.halted).toBe(true)
    ticks(sim, 20)
    expect(rx.state.rxFifo.map(b => String.fromCharCode(b)).join('')).toBe('Hello!\n')
  })

  it('RX 回环：TX 接自己的 RX，CPU 读回发出的字节；终端输入 uartReceiveByte 被回显', () => {
    const { circuit, sim } = bench()
    const { cpu } = cpuWithRom(circuit, `
.equ U_DATA, 0xA0
.equ U_STAT, 0xA1
    LDI R0, 0x41
    OUT R0, U_DATA
wait:
    IN R2, U_STAT
    ANDI R2, 0x01
    JEQ wait
    IN R1, U_DATA
    OUT R1, 0x90
echo:
    IN R2, U_STAT
    ANDI R2, 0x01
    JEQ echo
    IN R0, U_DATA
    OUT R0, U_DATA
    JMP echo
`)
    const u = circuit.addComponent('UART', 400, 0)
    const gpio = circuit.addComponent('IO_PORT', 400, 200)
    circuit.addWire(u, 0, u, 2) // TX → RX
    sim.resetSimulation()
    expect(runUntil(sim, () => gpio.state.outputReg === 0x41, 400)).toBeGreaterThan(0)
    expect(cpu.state.regs[1]).toBe(0x41)
    expect(u.terminal).toBe('A')
    // 回环线路上的回显会再次收到同一字节；断开回环后只用终端输入
    circuit.wires.value = circuit.wires.value.filter(w => !(w.from.componentId === u.id && w.to.componentId === u.id))
    ticks(sim, 200)
    u.terminal = ''
    u.state.rxFifo.length = 0
    uartReceiveByte(u, 'x'.charCodeAt(0))
    expect(runUntil(sim, () => u.terminal === 'x', 200)).toBeGreaterThan(0)
  })
})

describe('多 CPU 与复位', () => {
  it('两个 CPU 各自绑定 ROM，外设按 cpuId 归属，互不串扰', () => {
    const { circuit, sim } = bench()
    const a = cpuWithRom(circuit, 'LDI R0, 0x11\nOUT R0, 0x90\nHALT', 0)
    const b = cpuWithRom(circuit, 'LDI R0, 0x22\nOUT R0, 0x90\nHALT', 600)
    const ga = circuit.addComponent('IO_PORT', 300, 300)
    const gb = circuit.addComponent('IO_PORT', 900, 300)
    ga.props.cpuId = a.cpu.id
    gb.props.cpuId = b.cpu.id
    sim.resetSimulation()
    ticks(sim, 5)
    expect(a.cpu.state.regs[0]).toBe(0x11)
    expect(b.cpu.state.regs[0]).toBe(0x22)
    expect(ga.state.outputReg).toBe(0x11)
    expect(gb.state.outputReg).toBe(0x22)
  })

  it('复位：ROM 内容保留、CPU 寄存器/PC 清零、断点保留，ST 不会写坏 ROM', () => {
    const { circuit, sim } = bench()
    const { rom, cpu } = cpuWithRom(circuit, `
    LDI R0, 0x99
    ST R0, [0x00]
    ST R0, [0x01]
    HALT
`)
    const before = [...rom.state]
    cpu.state.breakpoints = [0x10]
    sim.resetSimulation()
    runUntil(sim, () => cpu.state.halted, 20)
    expect(cpu.state.ram[0]).toBe(0x99)
    expect(rom.state).toEqual(before)
    sim.resetSimulation()
    expect(rom.state).toEqual(before)
    expect(cpu.state.pc).toBe(0)
    expect(cpu.state.regs[0]).toBe(0)
    expect(cpu.state.ram[0]).toBe(0)
    expect(cpu.state.halted).toBe(false)
    expect(cpu.state.breakpoints).toEqual([0x10])
    runUntil(sim, () => cpu.state.halted, 20)
    expect(cpu.state.regs[0]).toBe(0x99)
  })

  it('RST 引脚复位并在 autoRun 下重新运行', () => {
    const { circuit, sim } = bench()
    const { cpu } = cpuWithRom(circuit, 'LDI R0, 1\nHALT')
    const rst = circuit.addComponent('SWITCH', 0, 300)
    circuit.addWire(rst, 0, cpu, 1)
    sim.resetSimulation()
    ticks(sim, 3)
    expect(cpu.state.halted).toBe(true)
    setSwitch(rst, 1); sim.simulate()
    expect(cpu.state.halted).toBe(false)
    expect(cpu.state.pc).toBe(0)
    setSwitch(rst, 0)
    ticks(sim, 3)
    expect(cpu.state.halted).toBe(true)
  })
})

describe('调试器', () => {
  const PROG = `
    LDI R0, 1
    CALL sub
    LDI R2, 3
    HALT
sub:
    LDI R1, 2
    RET
`
  it('断点命中后暂停（running=false），继续运行后到 HALT', () => {
    const { circuit, sim } = bench()
    const { cpu } = cpuWithRom(circuit, PROG)
    sim.resetSimulation()
    cpu.state.breakpoints = [2]
    ticks(sim, 20)
    expect(cpu.state.pc).toBe(2)
    expect(cpu.state.running).toBe(false)
    expect(cpu.state.regs[1]).toBe(2)
    const dbg = createCpuDebugAdapter({ circuit, simulation: sim })
    dbg.run(cpu)
    ticks(sim, 5)
    expect(cpu.state.halted).toBe(true)
    expect(cpu.state.regs[2]).toBe(3)
  })

  it('单步 / 单步跳过 / 运行到 / 断点设置 / 复位', () => {
    const { circuit, sim } = bench()
    const { cpu } = cpuWithRom(circuit, PROG)
    cpu.props.autoRun = false
    sim.resetSimulation()
    ticks(sim, 5)
    expect(cpu.state.cycles).toBe(0) // autoRun=false：不自动运行
    const dbg = createCpuDebugAdapter({ circuit, simulation: sim })
    expect(dbg.step(cpu)).toEqual(expect.arrayContaining(['R0', 'PC']))
    expect(cpu.state.pc).toBe(1)
    dbg.stepOver(cpu) // CALL sub 整体执行
    expect(cpu.state.pc).toBe(2)
    expect(cpu.state.regs[1]).toBe(2)
    expect(dbg.runTo(cpu, 3)).toBe('until')
    expect(cpu.state.regs[2]).toBe(3)
    dbg.setBreakpoints(cpu, [5, 1, 5, 300, -1])
    expect(cpu.state.breakpoints).toEqual([1, 5])
    dbg.toggleBreakpoint(cpu, 5)
    expect(dbg.getBreakpoints(cpu)).toEqual([1])
    dbg.reset(cpu)
    expect(cpu.state.pc).toBe(0)
    expect(cpu.state.regs).toEqual([0, 0, 0, 0, 0, 0, 0, 0xFF])
    expect(cpu.state.breakpoints).toEqual([1])
  })

  it('调试单步经过外设：IN 读到 GPIO 引脚当前值，OUT 驱动输出', () => {
    const { circuit, sim } = bench()
    const { cpu } = cpuWithRom(circuit, 'IN R0, 0x92\nOUT R0, 0x90\nHALT')
    cpu.props.autoRun = false
    const gpio = circuit.addComponent('IO_PORT', 400, 0)
    const sw = circuit.addComponent('SWITCH', 0, 300)
    const led = circuit.addComponent('LED', 600, 0)
    circuit.addWire(sw, 0, gpio, 3)
    circuit.addWire(gpio, 3, led, 0)
    sim.resetSimulation()
    setSwitch(sw, 1)
    sim.simulate()
    sim.debugStepCpu(cpu)
    expect(cpu.state.regs[0]).toBe(0x08)
    sim.debugStepCpu(cpu)
    expect(led.inputs[0].value).toBe(1)
  })
})

describe('INSTRUCTION_EXECUTOR', () => {
  it('Q0-Q7 输出所选寄存器（默认 R0），与 CPU 共用执行核心', () => {
    const { circuit, sim } = bench()
    const rom = circuit.addComponent('ROM256', 0, 0)
    const ex = circuit.addComponent('INSTRUCTION_EXECUTOR', 200, 0)
    ex.props.romId = rom.id
    burn(rom, 'LDI R0, 0xA5\nLDI R3, 0x0F\nHALT')
    sim.resetSimulation()
    ticks(sim, 4)
    expect(ex.outputs.slice(0, 8).map(o => o.value)).toEqual([1, 0, 1, 0, 0, 1, 0, 1])
    expect(ex.outputs[10].value).toBe(1) // HALT
    ex.props.showReg = 'R3'
    sim.simulate()
    expect(ex.outputs.slice(0, 8).map(o => o.value)).toEqual([1, 1, 1, 1, 0, 0, 0, 0])
  })
})

describe('旧存档迁移', () => {
  it('旧 4 寄存器 CPU 状态、comp.breakpoints、ioOutputs 自动升级；外设 portConfig 迁移为 props.basePort', () => {
    const { circuit, sim } = bench()
    const { cpu } = cpuWithRom(circuit, 'LDI R1, 9\nOUT R1, 0x40\nHALT')
    cpu.state = {
      registers: { R0: 5, R1: 0, R2: 7, R3: 0 }, pc: 0, ir: 0, sp: 0xFF, stack: [],
      flags: { ZERO: false, CARRY: false, HALT: false, INT: false }, running: false, cyclesExecuted: 3
    }
    cpu.breakpoints = [7]
    cpu.ioOutputs = { io_out_5: 1 }
    const gpio = circuit.addComponent('IO_PORT', 400, 0)
    gpio.portConfig = { portNumber: 0x40 }
    gpio.directMode = false
    sim.simulate()
    expect(cpu.state.version).toBe(2)
    expect(cpu.state.regs.slice(0, 4)).toEqual([5, 0, 7, 0])
    expect(cpu.state.breakpoints).toEqual([7])
    expect(cpu.ioOutputs).toBeUndefined()
    expect(gpio.props.basePort).toBe(0x40)
    expect(gpio.portConfig).toBeUndefined()
    ticks(sim, 4)
    expect(gpio.state.outputReg).toBe(9)
  })

  it('旧 INSTRUCTION_EXECUTOR（16 入 / 20 出）存档可仿真，不越界', () => {
    const { circuit, sim } = bench()
    const rom = circuit.addComponent('ROM256', 0, 0)
    burn(rom, 'LDI R0, 3\nHALT')
    const ex = circuit.addComponent('INSTRUCTION_EXECUTOR', 200, 0)
    while (ex.inputs.length < 16) ex.inputs.push({ value: 0 })
    while (ex.outputs.length < 20) ex.outputs.push({ value: 0 })
    ex.state = { registers: { R0: 0, R1: 0, R2: 0, R3: 0 }, pc: 0, flags: {}, running: true }
    sim.invalidateNetlist()
    sim.resetSimulation()
    ticks(sim, 3)
    expect(ex.state.regs[0]).toBe(3)
    expect(ex.outputs[0].value).toBe(1)
    expect(ex.outputs[1].value).toBe(1)
  })
})
