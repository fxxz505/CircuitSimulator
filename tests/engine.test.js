// ==================== 仿真引擎测试：收敛、振荡、四值信号、自定义元件、真值表、错误检测、示例、性能 ====================
import { describe, it, expect } from 'vitest'
import { createCustomComponent, getCustomComponentDef, serializeCustomDefs, importCustomDefs } from '../src/composables/useCustomComponents'
import { analyzeTruthTable } from '../src/composables/useTruthTable'
import { analyzeCircuitErrors, quickCheckWireConflict } from '../src/composables/useErrorDetection'
import { EXAMPLE_CIRCUITS } from '../src/constants/exampleCircuits'
import { COMPONENT_TYPES } from '../src/constants/componentTypes'
import { PORT_MIGRATIONS_V1_TO_V2, migratePortIndex } from '../src/utils/portMigrations'
import { newBench, rig } from './engineBench'

describe('事件驱动收敛', () => {
  it('深度 40 的 NOT/BUFFER 链一次 simulate 收敛', () => {
    const { circuit, sim } = newBench()
    const sw = circuit.addComponent('SWITCH', 0, 0)
    let prev = sw
    let inverts = 0
    for (let k = 0; k < 40; k++) {
      const t = k % 3 === 0 ? 'NOT' : 'BUFFER'
      if (t === 'NOT') inverts++
      const g = circuit.addComponent(t, 100 + k * 80, 0)
      circuit.addWire(prev, 0, g, 0)
      prev = g
    }
    const led = circuit.addComponent('LED', 4000, 0)
    circuit.addWire(prev, 0, led, 0)
    for (const v of [0, 1, 0, 1]) {
      sw.state = v
      sim.simulate()
      expect(led.inputs[0].value).toBe(v ^ (inverts & 1))
      expect(sim.oscillation.value).toBe(false)
    }
  })

  it('环形振荡器（3 个 NOT 成环）被检测为振荡，不抛异常', () => {
    const { circuit, sim } = newBench()
    const g = [0, 1, 2].map(k => circuit.addComponent('NOT', k * 100, 0))
    circuit.addWire(g[0], 0, g[1], 0)
    circuit.addWire(g[1], 0, g[2], 0)
    circuit.addWire(g[2], 0, g[0], 0)
    expect(() => sim.simulate()).not.toThrow()
    expect(sim.oscillation.value).toBe(true)
  })

  it('SR 锁存器（交叉耦合 NOR）稳定、不判为振荡', () => {
    const ex = EXAMPLE_CIRCUITS.find(e => e.id === 'sr-latch')
    const { circuit, sim } = newBench()
    ex.build(circuit)
    sim.simulate()
    expect(sim.oscillation.value).toBe(false)
  })

  it('simVersion 每次 simulate +1，tickCount 每拍 +1', () => {
    const { circuit, sim } = newBench()
    circuit.addComponent('AND', 0, 0)
    const v0 = sim.simVersion.value
    sim.simulate(); sim.simulate()
    expect(sim.simVersion.value).toBe(v0 + 2)
    sim.stepSimulation(); sim.stepSimulation()
    expect(sim.tickCount.value).toBe(2)
  })

  it('同一时钟沿上的 DFF 移位链不会"穿透"', () => {
    const { circuit, sim } = newBench()
    const d = circuit.addComponent('SWITCH', 0, 0)
    const clk = circuit.addComponent('SWITCH', 0, 100)
    const ff = [0, 1, 2].map(k => circuit.addComponent('DFF', 200 + k * 150, 0))
    circuit.addWire(d, 0, ff[0], 0)
    circuit.addWire(ff[0], 0, ff[1], 0)
    circuit.addWire(ff[1], 0, ff[2], 0)
    ff.forEach(f => circuit.addWire(clk, 0, f, 1))
    d.state = 1
    sim.simulate()
    clk.state = 1
    sim.simulate()
    expect(ff.map(f => f.outputs[0].value)).toEqual([1, 0, 0])
    clk.state = 0; sim.simulate(); clk.state = 1; sim.simulate()
    expect(ff.map(f => f.outputs[0].value)).toEqual([1, 1, 0])
  })

  it('运行循环：start/stop 不堆积（stop 后不再推进）', async () => {
    const { circuit, sim } = newBench()
    circuit.addComponent('CLOCK', 0, 0)
    sim.setClockSpeed(60)
    sim.startSimulation()
    await new Promise(r => setTimeout(r, 120))
    sim.stopSimulation()
    const t = sim.tickCount.value
    expect(t).toBeGreaterThan(0)
    await new Promise(r => setTimeout(r, 80))
    expect(sim.tickCount.value).toBe(t)
  })
})

describe('四值信号：三态总线、上拉、冲突', () => {
  function busBench(withPullup = true) {
    const { circuit, sim } = newBench()
    const sw = [0, 1, 2, 3].map(k => circuit.addComponent('SWITCH', 0, k * 80)) // D1 EN1 D2 EN2
    const t1 = circuit.addComponent('TRISTATE', 200, 0)
    const t2 = circuit.addComponent('TRISTATE', 200, 160)
    const pu = circuit.addComponent('PULLUP', 200, 320)
    const led = circuit.addComponent('LED', 400, 100)
    circuit.addWire(sw[0], 0, t1, 0); circuit.addWire(sw[1], 0, t1, 1)
    circuit.addWire(sw[2], 0, t2, 0); circuit.addWire(sw[3], 0, t2, 1)
    circuit.addWire(t1, 0, led, 0)
    circuit.addWire(t2, 0, led, 0)
    if (withPullup) circuit.addWire(pu, 0, led, 0)
    const set = (d1, e1, d2, e2) => { [d1, e1, d2, e2].forEach((v, k) => { sw[k].state = v }); sim.simulate() }
    return { circuit, sim, led, t1, set }
  }

  it('真值表保留高阻与冲突，不把它们当作低电平生成表达式', () => {
    const { circuit } = busBench(false)
    const { table, expression } = analyzeTruthTable(circuit.components.value, circuit.wires.value)
    expect(table.rows[0].outputs).toEqual(['Z'])
    expect(table.rows[7].outputs).toEqual(['X'])
    expect(table.rows[15].outputs).toEqual([1])
    expect(expression).toContain('无法生成二值表达式')
  })

  it('全部三态为 Z 时取上拉值', () => {
    const b = busBench()
    b.set(0, 0, 0, 0)
    expect(b.t1.outputs[0].signal).toBe('Z')
    expect(b.led.inputs[0].signal).toBe('1')
    expect(b.led.inputs[0].value).toBe(1)
  })

  it('一个三态使能时强驱动优先于上拉', () => {
    const b = busBench()
    b.set(0, 1, 1, 0)
    expect(b.led.inputs[0].value).toBe(0)
    b.set(0, 0, 1, 1)
    expect(b.led.inputs[0].value).toBe(1)
  })

  it('两个强驱动输出不同电平时为 X（value 读作 0）', () => {
    const b = busBench()
    b.set(1, 1, 0, 1)
    expect(b.led.inputs[0].signal).toBe('X')
    expect(b.led.inputs[0].value).toBe(0)
    b.set(1, 1, 1, 1)
    expect(b.led.inputs[0].signal).toBe('1')
  })

  it('悬空输入为 Z；PULLDOWN 弱驱动可被强驱动覆盖', () => {
    const { circuit, sim } = newBench()
    const led = circuit.addComponent('LED', 0, 0)
    const sw = circuit.addComponent('SWITCH', 0, 0)
    const pd = circuit.addComponent('PULLDOWN', 0, 100)
    sim.simulate()
    expect(led.inputs[0].signal).toBe('Z')
    circuit.addWire(pd, 0, led, 0)
    circuit.addWire(sw, 0, led, 0)
    sw.state = 1
    sim.simulate()
    expect(led.inputs[0].value).toBe(1)
    expect(pd.outputs[0].weak).toBe(true)
  })
})

describe('多实例 state 不共享', () => {
  it.each(['SCOPE', 'KEYPAD_4x4', 'RAM164', 'DIPSW4', 'SRAM32K', 'CLOCKDIVIDER', 'PIXEL_DISPLAY_10X20'])('%s', (type) => {
    const { circuit } = newBench()
    const a = circuit.addComponent(type, 0, 0)
    const b = circuit.addComponent(type, 0, 300)
    expect(a.state).toEqual(b.state)
    expect(a.state).not.toBe(b.state)
  })

  it('两个 RAM164 写入互不影响', () => {
    const { circuit, sim } = newBench()
    const r1 = rig('RAM164', { bench: { circuit, sim } })
    const r2 = rig('RAM164', { bench: { circuit, sim } })
    r1.bus(0, 4, 9).bus(4, 4, 1).set(8, 1).pulse(9)
    expect(r1.comp.state[1]).toBe(9)
    expect(r2.comp.state[1]).toBe(0)
  })
})

describe('自定义元件', () => {
  it('打包空选择报错', () => {
    expect(() => createCustomComponent('空', [], [])).toThrow()
  })

  it('含 DFF 的自定义元件可用，且带 uuid/version', () => {
    const src = newBench().circuit
    const dff = src.addComponent('DFF', 0, 0)
    const not = src.addComponent('NOT', 200, 0)
    src.addWire(dff, 0, not, 0)
    const def = createCustomComponent('DNOT', [dff, not], src.wires.value)
    expect(def.uuid).toBeTruthy()
    expect(def.version).toBe(1)
    expect(getCustomComponentDef(def.id).isMemory).toBe(true)
    // 端口：DFF 的 D/CLK/PRE/CLR，输出 Q̄ 与 NOT
    const r = rig(def.id)
    expect(r.comp.inputs.length).toBe(4)
    expect(r.comp.outputs.length).toBe(2)
    r.set(0, 1).pulse(1)
    expect(r.outs()).toEqual([0, 0]) // Q̄=0，NOT(Q)=0
    r.set(0, 0).pulse(1)
    expect(r.outs()).toEqual([1, 1])
    // 打包时深拷贝：修改原元件不影响定义
    dff.state = 1
    expect(def.internalComponents[0].state).toBe(0)
    expect(def.internalComponents[0].inputs).not.toBe(dff.inputs)
  })

  it('嵌套自定义元件（内部再含 DFF 的自定义元件）', () => {
    const b1 = newBench().circuit
    const dff = b1.addComponent('DFF', 0, 0)
    const inner = createCustomComponent('INNER', [dff], [])
    const b2 = newBench().circuit
    const ic = b2.addComponent(inner.id, 0, 0)
    const not = b2.addComponent('NOT', 300, 0)
    b2.addWire(ic, 0, not, 0)
    const outer = createCustomComponent('OUTER', [ic, not], b2.wires.value)
    expect(outer.inputs).toBe(4)
    expect(outer.outputs).toBe(2) // INNER 的 Q̄ + NOT
    const r = rig(outer.id)
    r.set(0, 1).pulse(1)
    expect(r.outs()).toEqual([0, 0])
    r.set(0, 0).pulse(1)
    expect(r.outs()).toEqual([1, 1])
    // 两个实例内部状态独立
    const r2 = rig(outer.id, { bench: { circuit: r.circuit, sim: r.sim } })
    r2.run()
    expect(r2.outs()).toEqual([1, 1])
    r2.set(0, 1).pulse(1)
    expect(r2.outs()).toEqual([0, 0])
    expect(r.outs()).toEqual([1, 1])
  })

  it('serializeCustomDefs 带出嵌套依赖；importCustomDefs 按 uuid 去重', () => {
    const b1 = newBench().circuit
    const inner = createCustomComponent('I2', [b1.addComponent('AND', 0, 0)], [])
    const b2 = newBench().circuit
    const outer = createCustomComponent('O2', [b2.addComponent(inner.id, 0, 0)], [])
    const defs = serializeCustomDefs([outer.id])
    expect(defs.map(d => d.id)).toEqual([inner.id, outer.id])
    const res = importCustomDefs(defs)
    expect(res.added).toEqual([])
    expect(res.idMap[outer.id]).toBe(outer.id)
  })
})

describe('真值表', () => {
  function gateCircuit(type, withConst = false) {
    const { circuit } = newBench()
    const a = circuit.addComponent('SWITCH', 0, 0); a.label = 'A'
    const b = circuit.addComponent(withConst ? 'CONST1' : 'SWITCH', 0, 100); b.label = 'B'
    const g = circuit.addComponent(type, 200, 0)
    const led = circuit.addComponent('LED', 400, 0); led.label = 'Y'
    circuit.addWire(a, 0, g, 0)
    circuit.addWire(b, 0, g, 1)
    circuit.addWire(g, 0, led, 0)
    return { circuit, a, led }
  }

  it('AND / XOR 真值表，列名使用 comp.label', () => {
    for (const [type, col] of [['AND', [0, 0, 0, 1]], ['XOR', [0, 1, 1, 0]]]) {
      const { circuit } = gateCircuit(type)
      const { table } = analyzeTruthTable(circuit.components.value, circuit.wires.value)
      expect(table.inputs).toEqual(['A', 'B'])
      expect(table.outputs).toEqual(['Y'])
      expect(table.rows.map(r => r.outputs[0])).toEqual(col)
    }
  })

  it('CONST 不当作变量；分析不污染原电路', () => {
    const { circuit, a, led } = gateCircuit('AND', true)
    a.state = 1
    led.inputs[0].value = 0
    const { table } = analyzeTruthTable(circuit.components.value, circuit.wires.value)
    expect(table.inputs).toEqual(['A'])
    expect(table.rows.map(r => r.outputs[0])).toEqual([0, 1])
    expect(a.state).toBe(1)
    expect(led.inputs[0].value).toBe(0)
  })

  it('含 isMemory 元件时拒绝分析', () => {
    const { circuit } = newBench()
    circuit.addComponent('SWITCH', 0, 0)
    circuit.addComponent('DFF', 100, 0)
    circuit.addComponent('LED', 200, 0)
    const { table } = analyzeTruthTable(circuit.components.value, circuit.wires.value)
    expect(table.isSequential).toBe(true)
  })
})

describe('错误检测', () => {
  const types = (list) => list.map(e => e.type)

  it('组合环路（环形振荡器）报错误', () => {
    const { circuit } = newBench()
    const g = [0, 1, 2].map(k => circuit.addComponent('NOT', k * 100, 0))
    circuit.addWire(g[0], 0, g[1], 0); circuit.addWire(g[1], 0, g[2], 0); circuit.addWire(g[2], 0, g[0], 0)
    const r = analyzeCircuitErrors(circuit.components.value, circuit.wires.value)
    const loop = r.errors.find(e => e.type === 'feedback_loop')
    expect(loop).toBeTruthy()
    expect(loop.components.length).toBe(3)
  })

  it('稳定的组合环路（SR 锁存器）报警告', () => {
    const { circuit } = newBench()
    EXAMPLE_CIRCUITS.find(e => e.id === 'sr-latch').build(circuit)
    const r = analyzeCircuitErrors(circuit.components.value, circuit.wires.value)
    expect(types(r.errors)).not.toContain('feedback_loop')
    expect(types(r.warnings)).toContain('feedback_loop')
  })

  it('DFF / REG4 反馈不报环路', () => {
    const { circuit } = newBench()
    const dff = circuit.addComponent('DFF', 0, 0)
    circuit.addWire(dff, 1, dff, 0)
    const reg = circuit.addComponent('REG4', 0, 300)
    const not = circuit.addComponent('NOT', 200, 300)
    circuit.addWire(reg, 0, not, 0)
    circuit.addWire(not, 0, reg, 0)
    const r = analyzeCircuitErrors(circuit.components.value, circuit.wires.value)
    expect(types([...r.errors, ...r.warnings])).not.toContain('feedback_loop')
  })

  it('三态并联 + 上拉不报冲突；强驱动并联报冲突', () => {
    const { circuit } = newBench()
    const t1 = circuit.addComponent('TRISTATE', 0, 0)
    const t2 = circuit.addComponent('TRISTATE', 0, 100)
    const pu = circuit.addComponent('PULLUP', 0, 200)
    const led = circuit.addComponent('LED', 200, 0)
    ;[t1, t2, pu].forEach(c => circuit.addWire(c, 0, led, 0))
    let r = analyzeCircuitErrors(circuit.components.value, circuit.wires.value)
    expect(types(r.errors)).not.toContain('output_short')
    expect(types(r.warnings)).not.toContain('strong_tristate_mix')
    const s1 = circuit.addComponent('SWITCH', 0, 300)
    const s2 = circuit.addComponent('SWITCH', 0, 400)
    const led2 = circuit.addComponent('LED', 200, 300)
    circuit.addWire(s1, 0, led2, 0)
    circuit.addWire(s2, 0, led2, 0)
    r = analyzeCircuitErrors(circuit.components.value, circuit.wires.value)
    expect(r.errors.filter(e => e.type === 'output_short').length).toBe(1)
  })

  it('信号源/电源/显示器不误报', () => {
    const { circuit } = newBench()
    for (const t of ['BUTTON', 'DIPSW4', 'VCC', 'GND', 'PULLUP', 'SWITCH', 'CONST1', 'KEYPAD_4x4', 'LED', 'SEG7CC', 'LCD1602', 'TEXT']) {
      circuit.addComponent(t, 0, 0)
    }
    const r = analyzeCircuitErrors(circuit.components.value, circuit.wires.value)
    expect(r.errors).toEqual([])
    expect(r.warnings).toEqual([])
  })

  it('逻辑元件必需输入悬空报警告，可选引脚（PRE/CLR、EN 默认值）不报', () => {
    const { circuit } = newBench()
    const sw = circuit.addComponent('SWITCH', 0, 0)
    const dff = circuit.addComponent('DFF', 100, 0)
    const mux = circuit.addComponent('MUX2', 100, 200)
    const led = circuit.addComponent('LED', 300, 0)
    circuit.addWire(sw, 0, dff, 0); circuit.addWire(sw, 0, dff, 1)
    circuit.addWire(dff, 0, led, 0)
    ;[0, 1, 2].forEach(i => circuit.addWire(sw, 0, mux, i))
    circuit.addWire(mux, 0, led, 0)
    const r = analyzeCircuitErrors(circuit.components.value, circuit.wires.value)
    expect(types(r.warnings)).not.toContain('floating_input')
    const and = circuit.addComponent('AND', 0, 400)
    circuit.addWire(sw, 0, and, 0)
    const r2 = analyzeCircuitErrors(circuit.components.value, circuit.wires.value)
    const f = r2.warnings.filter(w => w.type === 'floating_input')
    expect(f.length).toBe(1)
    expect(f[0].component.id).toBe(and.id)
  })

  it('无效连线（输出接输出）报错', () => {
    const { circuit } = newBench()
    const a = circuit.addComponent('SWITCH', 0, 0)
    const led = circuit.addComponent('LED', 100, 0)
    circuit.wires.value.push({ id: 'w_bad', from: { componentId: a.id, port: 0 }, to: { componentId: led.id, port: 5 }, value: 0 })
    const r = analyzeCircuitErrors(circuit.components.value, circuit.wires.value)
    expect(types(r.errors)).toContain('invalid_wire')
  })

  it('quickCheckWireConflict 与新语义一致', () => {
    const { circuit } = newBench()
    const s1 = circuit.addComponent('SWITCH', 0, 0)
    const s2 = circuit.addComponent('SWITCH', 0, 100)
    const t1 = circuit.addComponent('TRISTATE', 0, 200)
    const t2 = circuit.addComponent('TRISTATE', 0, 300)
    const led = circuit.addComponent('LED', 200, 0)
    const led2 = circuit.addComponent('LED', 200, 200)
    const look = (id) => circuit.getComponentById(id)
    circuit.addWire(s1, 0, led, 0)
    expect(quickCheckWireConflict(s2, 0, led, 0, circuit.wires, look).valid).toBe(false)
    expect(quickCheckWireConflict(s1, 0, led, 0, circuit.wires, look).valid).toBe(false) // 重复连线
    circuit.addWire(t1, 0, led2, 0)
    expect(quickCheckWireConflict(t2, 0, led2, 0, circuit.wires, look).valid).toBe(true)
    expect(quickCheckWireConflict(s1, 0, led2, 9, circuit.wires, look).valid).toBe(false)
  })
})

describe('示例电路在新引脚下仍正确', () => {
  it('CPU 示例在第四步才写入端口，复位后可重复执行', () => {
    const { circuit, sim } = newBench()
    EXAMPLE_CIRCUITS.find(e => e.id === 'cpu-add').build(circuit)
    const cpu = circuit.components.value.find(c => c.type === 'CPU')
    const lights = () => circuit.components.value.filter(c => c.type === 'LED').map(c => c.inputs[0].value)
    for (let round = 0; round < 2; round++) {
      sim.resetSimulation()
      for (let i = 0; i < 3; i++) sim.stepSimulation()
      expect(cpu.state.regs[0]).toBe(5)
      expect(lights()).toEqual([0, 0, 0])
      sim.stepSimulation()
      expect(lights()).toEqual([1, 0, 1])
      sim.stepSimulation()
      expect(cpu.state.halted).toBe(true)
    }
  })
  const build = (id) => {
    const { circuit, sim } = newBench()
    EXAMPLE_CIRCUITS.find(e => e.id === id).build(circuit)
    const of = (t) => circuit.components.value.filter(c => c.type === t)
    return { circuit, sim, of }
  }

  it('每个示例都能加载并 simulate，无错误', () => {
    for (const ex of EXAMPLE_CIRCUITS) {
      const { circuit, sim } = build(ex.id)
      expect(() => sim.simulate()).not.toThrow()
      const r = analyzeCircuitErrors(circuit.components.value, circuit.wires.value)
      expect(r.errors, ex.id).toEqual([])
    }
  })

  it('half-adder', () => {
    const { sim, of } = build('half-adder')
    const [a, b] = of('SWITCH'), [s, c] = of('LED')
    for (let v = 0; v < 4; v++) {
      a.state = v & 1; b.state = v >> 1
      sim.simulate()
      expect([s.inputs[0].value, c.inputs[0].value]).toEqual([(v & 1) ^ (v >> 1), (v & 1) & (v >> 1)])
    }
  })

  it('full-adder', () => {
    const { sim, of } = build('full-adder')
    const [a, b, cin] = of('SWITCH'), [s, cout] = of('LED')
    for (let v = 0; v < 8; v++) {
      a.state = v & 1; b.state = (v >> 1) & 1; cin.state = v >> 2
      sim.simulate()
      const sum = (v & 1) + ((v >> 1) & 1) + (v >> 2)
      expect([s.inputs[0].value, cout.inputs[0].value]).toEqual([sum & 1, sum >> 1])
    }
  })

  it('sr-latch', () => {
    const { sim, of } = build('sr-latch')
    const [s, r] = of('SWITCH'), [qb, q] = of('LED')
    s.state = 1; sim.simulate()
    expect([q.inputs[0].value, qb.inputs[0].value]).toEqual([1, 0])
    s.state = 0; sim.simulate()
    expect(q.inputs[0].value).toBe(1)
    r.state = 1; sim.simulate()
    expect([q.inputs[0].value, qb.inputs[0].value]).toEqual([0, 1])
    r.state = 0; sim.simulate()
    expect(q.inputs[0].value).toBe(0)
  })

  it('dff-divider：每个时钟上升沿 Q 翻转一次', () => {
    const { sim, of } = build('dff-divider')
    const [ledClk, ledQ] = of('LED')
    sim.simulate()
    let lastC = ledClk.inputs[0].value, lastQ = ledQ.inputs[0].value, rises = 0, toggles = 0
    for (let k = 0; k < 60; k++) {
      sim.stepSimulation()
      const c = ledClk.inputs[0].value, q = ledQ.inputs[0].value
      if (c && !lastC) rises++
      if (q !== lastQ) toggles++
      lastC = c; lastQ = q
    }
    expect(rises).toBeGreaterThan(5)
    expect(toggles).toBe(rises)
  })

  it('counter-display：数码管显示值 = 时钟上升沿数 mod 16', () => {
    const { sim, of } = build('counter-display')
    const [clk] = of('CLOCK'), [seg] = of('SEGDISPLAY1')
    sim.simulate()
    let last = clk.outputs[0].value, rises = 0
    for (let k = 0; k < 120; k++) {
      sim.stepSimulation()
      const c = clk.outputs[0].value
      if (c && !last) rises++
      last = c
      const v = seg.inputs.reduce((acc, p, i) => acc | (p.value << i), 0)
      expect(v).toBe(rises % 16)
    }
    expect(rises).toBeGreaterThan(16)
  })
})

describe('存档迁移表', () => {
  it('PORT_MIGRATIONS_V1_TO_V2 的新下标都在新端口范围内', () => {
    for (const [type, m] of Object.entries(PORT_MIGRATIONS_V1_TO_V2)) {
      const d = COMPONENT_TYPES[type]
      if (!d) continue
      if (m.newInputs !== undefined) expect(m.newInputs, type).toBe(d.inputs)
      if (m.newOutputs !== undefined) expect(m.newOutputs, type).toBe(d.outputs)
      for (const v of Object.values(m.inputs || {})) if (v !== null) expect(v).toBeLessThan(d.inputs)
      for (const v of Object.values(m.outputs || {})) if (v !== null) expect(v).toBeLessThan(d.outputs)
    }
    expect(migratePortIndex('COMP8', 'outputs', 0)).toBe(2)
    expect(migratePortIndex('PWM_GENERATOR', 'inputs', 0)).toBe(null)
    expect(migratePortIndex('AND', 'inputs', 1)).toBe(1)
  })
})

describe('性能', () => {
  it('500 门电路单次 simulate < 20ms', () => {
    const { circuit, sim } = newBench()
    const sws = Array.from({ length: 16 }, (_, k) => circuit.addComponent('SWITCH', 0, k * 60))
    const pool = sws.map(c => c)
    const kinds = ['AND', 'OR', 'XOR', 'NAND', 'NOR', 'XNOR']
    let seed = 7
    const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n }
    for (let k = 0; k < 500; k++) {
      const g = circuit.addComponent(kinds[k % kinds.length], 100 + (k % 50) * 100, Math.floor(k / 50) * 100)
      // 只连向更早的元件，避免环路；偏向最近的元件以形成深层结构
      const a = pool[Math.max(0, pool.length - 1 - rnd(20))]
      const b = pool[rnd(pool.length)]
      circuit.addWire(a, 0, g, 0)
      circuit.addWire(b, 0, g, 1)
      pool.push(g)
    }
    const t0 = performance.now()
    sim.simulate() // 首次：含网表构建
    const tBuild = performance.now() - t0
    let worst = 0, total = 0
    const N = 20
    for (let k = 0; k < N; k++) {
      sws[k % 16].state ^= 1
      const t = performance.now()
      sim.simulate()
      const dt = performance.now() - t
      worst = Math.max(worst, dt)
      total += dt
    }
    console.log(`[性能] 500 门：首次（含网表构建）${tBuild.toFixed(2)}ms，平均 ${(total / N).toFixed(2)}ms，最差 ${worst.toFixed(2)}ms`)
    expect(sim.oscillation.value).toBe(false)
    expect(total / N).toBeLessThan(20)
  })
})
