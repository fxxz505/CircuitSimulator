// ==================== 仿真引擎黄金回归测试 ====================
// 目标：为 useSimulation.simulate() 的核心行为铺安全网。
// 任何对仿真引擎 / componentTypes 的重构，跑通本文件才允许合入。
import { describe, it, expect } from 'vitest'
import { useCircuit } from '../src/composables/useCircuit'
import { useSimulation } from '../src/composables/useSimulation'
import { EXAMPLE_CIRCUITS } from '../src/constants/exampleCircuits'

// 模拟用户拨动开关 / 常量源赋值（与 Canvas 点击、命令控制台 set 行为一致）
function setSource(comp, v) {
  comp.state = v ? 1 : 0
  comp.outputs[0].value = comp.state
}

function newBench() {
  const circuit = useCircuit()
  const sim = useSimulation(circuit)
  return { circuit, sim }
}

function getExample(id) {
  const ex = EXAMPLE_CIRCUITS.find(e => e.id === id)
  if (!ex) throw new Error('示例不存在: ' + id)
  return ex
}

describe('基本逻辑门', () => {
  const cases = [
    ['AND',  [[0,0,0],[0,1,0],[1,0,0],[1,1,1]]],
    ['OR',   [[0,0,0],[0,1,1],[1,0,1],[1,1,1]]],
    ['XOR',  [[0,0,0],[0,1,1],[1,0,1],[1,1,0]]],
    ['NAND', [[0,0,1],[0,1,1],[1,0,1],[1,1,0]]],
    ['NOR',  [[0,0,1],[0,1,0],[1,0,0],[1,1,0]]]
  ]
  for (const [type, table] of cases) {
    it(`${type} 真值表`, () => {
      const { circuit, sim } = newBench()
      const a = circuit.addComponent('SWITCH', 0, 0)
      const b = circuit.addComponent('SWITCH', 0, 100)
      const gate = circuit.addComponent(type, 200, 50)
      const led = circuit.addComponent('LED', 400, 50)
      circuit.addWire(a, 0, gate, 0)
      circuit.addWire(b, 0, gate, 1)
      circuit.addWire(gate, 0, led, 0)
      for (const [va, vb, out] of table) {
        setSource(a, va)
        setSource(b, vb)
        sim.simulate()
        expect(led.inputs[0].value, `${type}(${va},${vb})`).toBe(out)
      }
    })
  }

  it('NOT 门', () => {
    const { circuit, sim } = newBench()
    const a = circuit.addComponent('SWITCH', 0, 0)
    const not = circuit.addComponent('NOT', 200, 0)
    const led = circuit.addComponent('LED', 400, 0)
    circuit.addWire(a, 0, not, 0)
    circuit.addWire(not, 0, led, 0)
    setSource(a, 0); sim.simulate()
    expect(led.inputs[0].value).toBe(1)
    setSource(a, 1); sim.simulate()
    expect(led.inputs[0].value).toBe(0)
  })
})

describe('示例电路：半加器 / 全加器', () => {
  it('半加器示例真值表（S=A⊕B, C=A·B）', () => {
    const { circuit, sim } = newBench()
    getExample('half-adder').build(circuit)
    const [a, b] = circuit.components.value.filter(c => c.type === 'SWITCH')
    const leds = circuit.components.value.filter(c => c.type === 'LED') // [S, C]
    for (const [va, vb] of [[0,0],[0,1],[1,0],[1,1]]) {
      setSource(a, va)
      setSource(b, vb)
      sim.simulate()
      expect(leds[0].inputs[0].value, `S(${va},${vb})`).toBe(va ^ vb)
      expect(leds[1].inputs[0].value, `C(${va},${vb})`).toBe(va & vb)
    }
  })

  it('全加器示例真值表（8 种输入组合）', () => {
    const { circuit, sim } = newBench()
    getExample('full-adder').build(circuit)
    const [a, b, cin] = circuit.components.value.filter(c => c.type === 'SWITCH')
    const leds = circuit.components.value.filter(c => c.type === 'LED') // [S, Cout]
    for (let m = 0; m < 8; m++) {
      const va = (m >> 2) & 1, vb = (m >> 1) & 1, vc = m & 1
      setSource(a, va); setSource(b, vb); setSource(cin, vc)
      sim.simulate()
      const sum = va ^ vb ^ vc
      const cout = (va & vb) | (vc & (va ^ vb))
      expect(leds[0].inputs[0].value, `S(${va},${vb},${vc})`).toBe(sum)
      expect(leds[1].inputs[0].value, `Cout(${va},${vb},${vc})`).toBe(cout)
    }
  })
})

describe('时序元件', () => {
  it('DFF 上升沿采样，电平保持期间不重复触发', () => {
    const { circuit, sim } = newBench()
    const d = circuit.addComponent('SWITCH', 0, 0)
    const clk = circuit.addComponent('SWITCH', 0, 100)
    const dff = circuit.addComponent('DFF', 200, 50)
    circuit.addWire(d, 0, dff, 0)
    circuit.addWire(clk, 0, dff, 1)

    setSource(d, 1); sim.simulate()
    expect(dff.outputs[0].value).toBe(0) // 无时钟沿，Q 保持
    setSource(clk, 1); sim.simulate()
    expect(dff.outputs[0].value).toBe(1) // 上升沿采样 D=1
    expect(dff.outputs[1].value).toBe(0) // Q̄
    setSource(d, 0); sim.simulate()
    expect(dff.outputs[0].value).toBe(1) // 时钟保持高电平，不重新采样
    setSource(clk, 0); sim.simulate()
    setSource(clk, 1); sim.simulate()
    expect(dff.outputs[0].value).toBe(0) // 新的上升沿采样 D=0
  })

  it('SR 锁存器示例：置位 / 保持 / 复位', () => {
    const { circuit, sim } = newBench()
    getExample('sr-latch').build(circuit)
    const [s, r] = circuit.components.value.filter(c => c.type === 'SWITCH')
    const nors = circuit.components.value.filter(c => c.type === 'NOR') // [NOR1=Q̄, NOR2=Q]
    setSource(s, 1); sim.simulate()
    expect(nors[1].outputs[0].value, '置位后 Q=1').toBe(1)
    setSource(s, 0); sim.simulate()
    expect(nors[1].outputs[0].value, 'S 撤销后保持 Q=1').toBe(1)
    setSource(r, 1); sim.simulate()
    expect(nors[1].outputs[0].value, '复位后 Q=0').toBe(0)
    setSource(r, 0); sim.simulate()
    expect(nors[1].outputs[0].value, 'R 撤销后保持 Q=0').toBe(0)
  })

  it('COUNTER4 加计数与复位', () => {
    const { circuit, sim } = newBench()
    const up = circuit.addComponent('CONST1', 0, 0)
    const clk = circuit.addComponent('SWITCH', 0, 100)
    const rst = circuit.addComponent('SWITCH', 0, 200)
    const cnt = circuit.addComponent('COUNTER4', 200, 100)
    circuit.addWire(up, 0, cnt, 0)
    circuit.addWire(clk, 0, cnt, 1)
    circuit.addWire(rst, 0, cnt, 2)

    sim.simulate()
    for (let i = 0; i < 3; i++) {
      setSource(clk, 1); sim.simulate()
      setSource(clk, 0); sim.simulate()
    }
    expect(cnt.state, '3 个脉冲后计数为 3').toBe(3)
    expect(cnt.outputs[0].value).toBe(1) // Q0
    expect(cnt.outputs[1].value).toBe(1) // Q1
    setSource(rst, 1); sim.simulate()
    expect(cnt.state, '复位归零').toBe(0)
  })
})

describe('CLOCK 元件', () => {
  it('回归：ENABLE 悬空的孤立 CLOCK 仍应振荡（修复前会被清零冻结）', () => {
    const { circuit, sim } = newBench()
    const clk = circuit.addComponent('CLOCK', 0, 0)
    const led = circuit.addComponent('LED', 200, 0)
    circuit.addWire(clk, 0, led, 0)
    sim.simulate() // 悬空输入被清零
    const seen = new Set()
    for (let i = 0; i < 20; i++) {
      sim.stepSimulation()
      seen.add(clk.outputs[0].value)
    }
    expect(seen.has(1), '时钟应产生高电平').toBe(true)
    expect(seen.has(0), '时钟应产生低电平').toBe(true)
  })

  it('ENABLE 接低电平时时钟暂停', () => {
    const { circuit, sim } = newBench()
    const en = circuit.addComponent('SWITCH', 0, 0) // 默认 0
    const clk = circuit.addComponent('CLOCK', 200, 0)
    circuit.addWire(en, 0, clk, 0)
    sim.simulate()
    const before = clk.outputs[0].value
    for (let i = 0; i < 10; i++) sim.stepSimulation()
    expect(clk.outputs[0].value, 'en=0 时输出保持').toBe(before)
  })
})

describe('电路数据完整性', () => {
  it('回归：加载电路后 ID 计数器同步，新元件不会与旧元件撞 ID', () => {
    const { circuit } = newBench()
    // 模拟"导入了一个含 comp_5 / wire_3 的电路"
    circuit.components.value = [
      { id: 'comp_5', type: 'LED', x: 0, y: 0, inputs: [{ value: 0 }], outputs: [] }
    ]
    circuit.wires.value = [
      { id: 'wire_3', from: { componentId: 'comp_5', port: 0 }, to: { componentId: 'comp_5', port: 0 }, value: 0, points: [] }
    ]
    circuit.syncIdCounters()
    const fresh = circuit.addComponent('SWITCH', 100, 100)
    expect(fresh.id).toBe('comp_6')
    const ids = circuit.components.value.map(c => c.id)
    expect(new Set(ids).size, '不允许重复 ID').toBe(ids.length)
  })

  it('所有示例电路可构建且连线端口均有效', () => {
    for (const ex of EXAMPLE_CIRCUITS) {
      const { circuit, sim } = newBench()
      expect(() => ex.build(circuit), ex.name).not.toThrow()
      expect(circuit.components.value.length, ex.name).toBeGreaterThan(0)
      for (const w of circuit.wires.value) {
        const from = circuit.getComponentById(w.from.componentId)
        const to = circuit.getComponentById(w.to.componentId)
        expect(from, `${ex.name}: 连线源存在`).toBeTruthy()
        expect(to, `${ex.name}: 连线目标存在`).toBeTruthy()
        expect(from.outputs[w.from.port], `${ex.name}: 源端口有效`).toBeTruthy()
        expect(to.inputs[w.to.port], `${ex.name}: 目标端口有效`).toBeTruthy()
      }
      expect(() => sim.simulate(), `${ex.name} 可仿真`).not.toThrow()
    }
  })
})

describe('10x20 writable pixel display', () => {
  function createDisplayBench() {
    const { circuit, sim } = newBench()
    const display = circuit.addComponent('PIXEL_DISPLAY_10X20', 300, 0)
    const sources = Array.from({ length: 12 }, (_, index) => {
      const source = circuit.addComponent('SWITCH', 0, index * 40)
      circuit.addWire(source, 0, display, index)
      return source
    })
    return { circuit, sim, display, sources }
  }

  function drive(sources, index, value) {
    setSource(sources[index], value)
  }

  function setAddress(sources, address) {
    for (let bit = 0; bit < 8; bit++) {
      drive(sources, bit, (address >> bit) & 1)
    }
  }

  function pulseWrite(sim, sources) {
    drive(sources, 10, 0)
    sim.simulate()
    drive(sources, 10, 1)
    sim.simulate()
  }

  it('writes pixels only on a rising clock edge when WE is enabled', () => {
    const { sim, display, sources } = createDisplayBench()
    setAddress(sources, 37)
    drive(sources, 8, 1)
    drive(sources, 9, 1)

    sim.simulate()
    expect(display.state.pixels[37]).toBe(0)

    pulseWrite(sim, sources)
    expect(display.state.pixels[37]).toBe(1)

    setAddress(sources, 38)
    drive(sources, 8, 1)
    sim.simulate()
    expect(display.state.pixels[38]).toBe(0)

    drive(sources, 10, 0)
    sim.simulate()
    drive(sources, 9, 0)
    pulseWrite(sim, sources)
    expect(display.state.pixels[38]).toBe(0)
  })

  it('ignores addresses outside the 200-pixel framebuffer', () => {
    const { sim, display, sources } = createDisplayBench()
    setAddress(sources, 200)
    drive(sources, 8, 1)
    drive(sources, 9, 1)
    pulseWrite(sim, sources)

    expect(display.state.pixels).toHaveLength(200)
    expect(display.state.pixels.every(value => value === 0)).toBe(true)
  })

  it('clears all pixels through CLR and simulation reset', () => {
    const { sim, display, sources } = createDisplayBench()
    setAddress(sources, 199)
    drive(sources, 8, 1)
    drive(sources, 9, 1)
    pulseWrite(sim, sources)
    expect(display.state.pixels[199]).toBe(1)

    drive(sources, 11, 1)
    sim.simulate()
    expect(display.state.pixels.every(value => value === 0)).toBe(true)

    drive(sources, 11, 0)
    drive(sources, 10, 0)
    setAddress(sources, 0)
    pulseWrite(sim, sources)
    expect(display.state.pixels[0]).toBe(1)

    sim.resetSimulation()
    expect(display.state.pixels).toHaveLength(200)
    expect(display.state.pixels.every(value => value === 0)).toBe(true)
  })
})
