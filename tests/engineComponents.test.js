// ==================== 元件定义测试：portLabels、组合元件穷举、时序元件行为 ====================
import { describe, it, expect } from 'vitest'
import { COMPONENT_TYPES, createInitialState, defaultProps } from '../src/constants/componentTypes'
import { createCustomComponent } from '../src/composables/useCustomComponents'
import { rig, newBench } from './engineBench'

// CPU/外设由 CPU 模块负责，这里不做行为断言
const CPU_TYPES = new Set(['CPU', 'INSTRUCTION_EXECUTOR', 'ROM256', 'IO_BRIDGE', 'EXT_RAM', 'IO_PORT', 'TIMER', 'UART'])
const ALL = Object.keys(COMPONENT_TYPES)

const bits = (v, n) => Array.from({ length: n }, (_, k) => (v >> k) & 1)
const num = (a, s, n) => { let v = 0; for (let k = 0; k < n; k++) if (a[s + k]) v |= 1 << k; return v }
const norm = (o) => o.map(v => (v === 'Z' ? 'Z' : v === 'X' ? 'X' : v ? 1 : 0))

// ---------- 独立参考模型（不复用被测实现） ----------
function aluRef(A, B, op, cin, n) {
  const M = 2 ** n, H = 2 ** (n - 1)
  const sA = A >= H, sB = B >= H
  let r = 0, c = 0, v = 0
  switch (op) {
    case 0: { const s = A + B + cin; r = s % M; c = s >= M ? 1 : 0; v = sA === sB && (r >= H) !== sA ? 1 : 0; break }
    case 1: { const d = A - B - cin; r = ((d % M) + M) % M; c = d >= 0 ? 1 : 0; v = sA !== sB && (r >= H) !== sA ? 1 : 0; break }
    case 2: r = A & B; break
    case 3: r = A | B; break
    case 4: r = A ^ B; break
    case 5: r = M - 1 - A; break
    case 6: r = (A * 2 + cin) % M; c = A >= H ? 1 : 0; break
    case 7: r = Math.floor(A / 2) + cin * H; c = A % 2; break
  }
  return [...bits(r, n), c, r === 0 ? 1 : 0, r >= H ? 1 : 0, v]
}
const SEG = ['abcdef', 'bc', 'abdeg', 'abcdg', 'bcfg', 'acdfg', 'acdefg', 'abc', 'abcdefg', 'abcdfg', 'abcefg', 'cdefg', 'adef', 'bcdeg', 'adefg', 'aefg']
const segRef = (d) => [...'abcdefg'].map(ch => (SEG[d].includes(ch) ? 1 : 0))
const decRef = (n, en, a) => Array.from({ length: n }, (_, k) => (en && a === k ? 1 : 0))
const encRef = (i, n, w) => {
  for (let k = n - 1; k >= 0; k--) if (i[k]) return [...bits(k, w), 1]
  return [...bits(0, w), 0]
}
const all = (i) => i.every(Boolean) ? 1 : 0
const any = (i) => i.some(Boolean) ? 1 : 0

const REF = {
  AND: all, AND3: all, AND4: all,
  OR: any, OR3: any, OR4: any,
  NAND: i => 1 - all(i), NAND4: i => 1 - all(i),
  NOR: i => 1 - any(i), NOR4: i => 1 - any(i),
  XOR: i => i[0] ^ i[1], XNOR: i => 1 - (i[0] ^ i[1]),
  NOT: i => 1 - i[0], BUFFER: i => i[0],
  HALFADDER: i => [i[0] ^ i[1], i[0] & i[1]],
  FULLADDER: i => { const s = i[0] + i[1] + i[2]; return [s & 1, s >> 1] },
  MUX2: i => (i[3] ? i[i[2]] : 0),
  MUX4: i => (i[6] ? i[num(i, 4, 2)] : 0),
  MUX8: i => (i[11] ? i[num(i, 8, 3)] : 0),
  DEMUX2: i => [i[2] && !i[1] ? i[0] : 0, i[2] && i[1] ? i[0] : 0],
  DEMUX8: i => Array.from({ length: 8 }, (_, k) => (i[4] && num(i, 1, 3) === k ? i[0] : 0)),
  DEC24: i => decRef(4, i[2], num(i, 0, 2)),
  DEC38: i => decRef(8, i[3], num(i, 0, 3)),
  DEC4_16: i => decRef(16, i[4], num(i, 0, 4)),
  ENC42: i => encRef(i, 4, 2),
  ENC8_3: i => encRef(i, 8, 3),
  ALU4: i => aluRef(num(i, 0, 4), num(i, 4, 4), num(i, 8, 3), i[11], 4),
  ALU8: i => aluRef(num(i, 0, 8), num(i, 8, 8), num(i, 16, 3), i[19], 8),
  ADDSUB4: i => {
    const A = num(i, 0, 4), B = num(i, 4, 4)
    const sA = A >= 8, sB = B >= 8
    if (!i[8]) { const s = A + B; const r = s % 16; return [...bits(r, 4), s >= 16 ? 1 : 0, r === 0 ? 1 : 0, sA === sB && (r >= 8) !== sA ? 1 : 0] }
    const d = A - B; const r = (d + 16) % 16
    return [...bits(r, 4), d >= 0 ? 1 : 0, r === 0 ? 1 : 0, sA !== sB && (r >= 8) !== sA ? 1 : 0]
  },
  ADD8: i => {
    const A = num(i, 0, 8), B = num(i, 8, 8), s = A + B + i[16], r = s % 256
    return [...bits(r, 8), s >= 256 ? 1 : 0, (A >= 128) === (B >= 128) && (r >= 128) !== (A >= 128) ? 1 : 0]
  },
  COMP4: i => { const A = num(i, 0, 4), B = num(i, 4, 4); return [+(A > B), +(A === B), +(A < B)] },
  COMP8: i => { const A = num(i, 0, 8), B = num(i, 8, 8); return [+(A > B), +(A === B), +(A < B)] },
  SHIFT4: i => { const D = num(i, 0, 4), S = num(i, 4, 2); return bits(i[6] ? D >> S : (D << S) & 15, 4) },
  BCD7SEG: i => segRef(num(i, 0, 4)),
  TRISTATE: i => [i[1] ? i[0] : 'Z'],
  BUSSWITCH: i => (i[4] ? i.slice(0, 4) : ['Z', 'Z', 'Z', 'Z']),
  TRI_BUFFER_8: i => (i[8] ? i.slice(0, 8) : new Array(8).fill('Z')),
  BUS_TRANSCEIVER: i => {
    const o = new Array(16).fill('Z')
    if (!i[17]) return o
    for (let k = 0; k < 8; k++) { if (!i[16]) o[8 + k] = i[k]; else o[k] = i[8 + k] }
    return o
  },
  TJUNCTION: i => [i[0], i[0]],
  CROSSJUNCTION: i => [i[0], i[0], i[0]]
}
// 无输入的信号源 / 依赖 state 的组合元件：单独测试
const SOURCE_LIKE = new Set(['SWITCH', 'CONST0', 'CONST1', 'GND', 'VCC', 'PULLUP', 'PULLDOWN', 'BUTTON', 'DIPSW4',
  'KEYPAD_4x4', 'ROM164', 'ROM32K', 'CLOCK', 'OSCILLATOR'])

describe('元件定义一致性（遍历全部类型）', () => {
  it.each(ALL)('%s：portLabels 长度与端口数一致', (type) => {
    const d = COMPONENT_TYPES[type]
    expect(Array.isArray(d.portLabels.inputs)).toBe(true)
    expect(d.portLabels.inputs.length).toBe(d.inputs)
    expect(d.portLabels.outputs.length).toBe(d.outputs)
  })

  it.each(ALL.filter(t => !CPU_TYPES.has(t)))('%s：role/isMemory/clockPins/props/inputDefaults 字段齐全且合法', (type) => {
    const d = COMPONENT_TYPES[type]
    expect(['input', 'output', 'power', 'logic', 'junction', 'text']).toContain(d.role)
    expect(typeof d.isMemory).toBe('boolean')
    if (typeof d.step === 'function') expect(d.isMemory).toBe(true)
    expect(Array.isArray(d.clockPins)).toBe(true)
    d.clockPins.forEach(p => expect(p).toBeLessThan(d.inputs))
    expect(typeof d.props).toBe('object')
    Object.keys(d.inputDefaults).forEach(k => expect(Number(k)).toBeLessThan(d.inputs))
    d.optionalInputs.forEach(k => expect(k).toBeLessThan(d.inputs))
  })

  it.each(ALL.filter(t => !CPU_TYPES.has(t)))('%s：init/state 每次返回独立对象', (type) => {
    const d = COMPONENT_TYPES[type]
    const a = createInitialState(d, defaultProps(d))
    const b = createInitialState(d, defaultProps(d))
    expect(a).toEqual(b)
    if (a !== null && typeof a === 'object') expect(a).not.toBe(b)
  })

  it('全部非 CPU 组合元件都有参考模型（保证穷举覆盖所有类型）', () => {
    const missing = ALL.filter(t => {
      const d = COMPONENT_TYPES[t]
      return !CPU_TYPES.has(t) && typeof d.evaluate === 'function' && typeof d.step !== 'function' &&
        !REF[t] && !SOURCE_LIKE.has(t)
    })
    expect(missing).toEqual([])
  })
})

describe('组合元件真值穷举（直接 evaluate）', () => {
  for (const [type, ref] of Object.entries(REF)) {
    it(type, () => {
      const d = COMPONENT_TYPES[type]
      const n = d.inputs
      const cases = []
      if (n <= 17) {
        for (let v = 0; v < 2 ** n; v++) cases.push(bits(v, n))
      } else if (type === 'ALU8') {
        for (let op = 0; op < 8; op++) for (let cin = 0; cin < 2; cin++)
          for (let A = 0; A < 256; A++) for (let B = 0; B < 256; B += 17) cases.push([...bits(A, 8), ...bits(B, 8), ...bits(op, 3), cin])
        for (const [A, B] of [[0, 0], [255, 255], [127, 1], [128, 1], [128, 128], [0, 255]])
          for (let op = 0; op < 8; op++) for (let cin = 0; cin < 2; cin++) cases.push([...bits(A, 8), ...bits(B, 8), ...bits(op, 3), cin])
      } else {
        // BUS_TRANSCEIVER：DIR/EN 全组合 × A/B 多组取值
        for (let ctl = 0; ctl < 4; ctl++) for (let A = 0; A < 256; A += 5) for (const B of [0, 0x55, 0xaa, 0xff, A ^ 0x3c])
          cases.push([...bits(A, 8), ...bits(B, 8), ctl & 1, ctl >> 1])
      }
      for (const ins of cases) {
        const want = [].concat(ref(ins)).map(v => (v === 'Z' ? 'Z' : v ? 1 : 0))
        const got = norm(d.evaluate(ins, createInitialState(d), { type, props: defaultProps(d), state: createInitialState(d) }))
        if (got.join() !== want.join()) {
          throw new Error(`${type}(${ins.join('')}) 期望 ${want.join('')} 实际 ${got.join('')}`)
        }
      }
      expect(cases.length).toBeGreaterThan(0)
    })
  }

  it('ALU4/ALU8 操作码表一致（同一组数在两者上结果相同）', () => {
    const a4 = COMPONENT_TYPES.ALU4, a8 = COMPONENT_TYPES.ALU8
    for (let op = 0; op < 8; op++) for (let A = 0; A < 16; A++) for (let B = 0; B < 16; B++) {
      const r4 = a4.evaluate([...bits(A, 4), ...bits(B, 4), ...bits(op, 3), 0])
      const r8 = a8.evaluate([...bits(A, 8), ...bits(B, 8), ...bits(op, 3), 0])
      if (op === 5 || op === 6 || op === 7) continue // NOT/移位与位宽相关
      expect(num(r8, 0, 4)).toBe(num(r4, 0, 4))
    }
    // SUB：C = ¬借位
    expect(a4.evaluate([...bits(5, 4), ...bits(3, 4), 1, 0, 0, 0])[4]).toBe(1)
    expect(a4.evaluate([...bits(3, 4), ...bits(5, 4), 1, 0, 0, 0])[4]).toBe(0)
  })

  it('信号源与依赖 state 的组合元件', () => {
    const T = COMPONENT_TYPES
    expect(T.SWITCH.evaluate([], 1)).toEqual([1])
    expect(T.BUTTON.evaluate([], 0)).toEqual([0])
    expect(T.CONST0.evaluate([])).toEqual([0])
    expect(T.CONST1.evaluate([])).toEqual([1])
    expect(T.GND.evaluate([])).toEqual([0])
    expect(T.VCC.evaluate([])).toEqual([1])
    expect(T.PULLUP.weak && T.PULLDOWN.weak).toBe(true)
    expect(T.DIPSW4.evaluate([], [1, 0, 1, 1])).toEqual([1, 0, 1, 1])
    const rom = createInitialState(T.ROM164)
    for (let a = 0; a < 16; a++) expect(num(T.ROM164.evaluate(bits(a, 4), rom), 0, 4)).toBe(a)
    const r32 = createInitialState(T.ROM32K)
    r32[0x1234] = 0xa5
    expect(num(T.ROM32K.evaluate(bits(0x1234, 15), r32), 0, 8)).toBe(0xa5)
  })

  it('KEYPAD_4x4：C[c] = OR_r(R[r] && pressed[r][c])', () => {
    const d = COMPONENT_TYPES.KEYPAD_4x4
    const s = createInitialState(d)
    expect(s.pressed.length).toBe(4)
    s.pressed[1][2] = true
    s.pressed[3][0] = true
    for (let v = 0; v < 16; v++) {
      const R = bits(v, 4)
      expect(d.evaluate(R, s)).toEqual([R[3], 0, R[1], 0])
    }
  })
})

describe('时序元件行为（搭电路）', () => {
  it('DFF：上升沿采样、PRE/CLR 异步、PRE=CLR=1 时 Q=Q̄=1', () => {
    const r = rig('DFF')
    r.set(0, 1).pulse(1)
    expect(r.outs()).toEqual([1, 0])
    r.set(0, 0).run()
    expect(r.out(0)).toBe(1) // 无边沿保持
    r.pulse(1)
    expect(r.outs()).toEqual([0, 1])
    r.set(2, 1).run()
    expect(r.outs()).toEqual([1, 0])
    r.set(2, 0).set(3, 1).run()
    expect(r.outs()).toEqual([0, 1])
    r.set(2, 1).run()
    expect(r.outs()).toEqual([1, 1])
  })

  it('DFF props.edge=falling：下降沿采样', () => {
    const r = rig('DFF', { props: { edge: 'falling' } })
    r.set(0, 1).set(1, 0).run().set(1, 1).run()
    expect(r.out(0)).toBe(0)
    r.set(1, 0).run()
    expect(r.out(0)).toBe(1)
  })

  it('DLATCH：EN=1 透明，EN=0 保持', () => {
    const r = rig('DLATCH')
    r.set(1, 1).set(0, 1).run()
    expect(r.out(0)).toBe(1)
    r.set(0, 0).run()
    expect(r.out(0)).toBe(0)
    r.set(0, 1).run().set(1, 0).run().set(0, 0).run()
    expect(r.out(0)).toBe(1)
  })

  it('JKFF：置位/复位/翻转/保持', () => {
    const r = rig('JKFF')
    r.set(0, 1).set(2, 0).pulse(1)
    expect(r.out(0)).toBe(1)
    r.set(0, 0).set(2, 1).pulse(1)
    expect(r.out(0)).toBe(0)
    r.set(0, 1).set(2, 1).pulse(1)
    expect(r.out(0)).toBe(1)
    r.pulse(1)
    expect(r.out(0)).toBe(0)
    r.set(0, 0).set(2, 0).pulse(1)
    expect(r.out(0)).toBe(0)
    r.set(3, 1).run()
    expect(r.out(0)).toBe(1)
  })

  it('TFF：T=1 每沿翻转，T=0 保持', () => {
    const r = rig('TFF')
    r.set(0, 1)
    const seq = []
    for (let k = 0; k < 4; k++) { r.pulse(1); seq.push(r.out(0)) }
    expect(seq).toEqual([1, 0, 1, 0])
    r.set(0, 0).pulse(1)
    expect(r.out(0)).toBe(0)
  })

  it('SRFF：S=R=1 时 Q=Q̄=1', () => {
    const r = rig('SRFF')
    r.set(0, 1).pulse(1)
    expect(r.outs()).toEqual([1, 0])
    r.set(0, 0).pulse(1)
    expect(r.outs()).toEqual([1, 0])
    r.set(2, 1).pulse(1)
    expect(r.outs()).toEqual([0, 1])
    r.set(0, 1).set(2, 1).pulse(1)
    expect(r.outs()).toEqual([1, 1])
  })

  it('COUNTER4：UP 悬空时递增', () => {
    const r = rig('COUNTER4', { connect: [1] })
    for (let k = 1; k <= 5; k++) { r.pulse(1); expect(r.outNum(0, 4)).toBe(k) }
  })

  it('COUNTER4：UP=0 递减、RCO、LOAD 同步置数、RST 异步复位', () => {
    const r = rig('COUNTER4')
    r.set(0, 0).pulse(1)
    expect(r.outNum(0, 4)).toBe(15)
    expect(r.out(4)).toBe(0)
    r.set(0, 1).pulse(1)
    expect(r.outNum(0, 4)).toBe(0)
    r.set(0, 0).run()
    expect(r.out(4)).toBe(1) // 递减到 0 时 RCO=1
    r.set(0, 1).set(3, 1).bus(4, 4, 15).pulse(1)
    expect(r.outNum(0, 4)).toBe(15)
    expect(r.out(4)).toBe(1) // 递增到 15 时 RCO=1
    r.set(3, 0).set(2, 1).run()
    expect(r.outNum(0, 4)).toBe(0)
  })

  it('COUNTER8：计到 255 回绕并给出 RCO', () => {
    const r = rig('COUNTER8', { connect: [1, 3, 4, 5, 6, 7, 8, 9, 10, 11] })
    r.set(3, 1).bus(4, 8, 254).pulse(1)
    r.set(3, 0).pulse(1)
    expect(r.outNum(0, 8)).toBe(255)
    expect(r.out(8)).toBe(1)
    r.pulse(1)
    expect(r.outNum(0, 8)).toBe(0)
  })

  it('RING4：1→2→4→8→1，RST 回到 1', () => {
    const r = rig('RING4')
    expect(r.outNum(0, 4)).toBe(1)
    const seq = []
    for (let k = 0; k < 4; k++) { r.pulse(0); seq.push(r.outNum(0, 4)) }
    expect(seq).toEqual([2, 4, 8, 1])
    r.pulse(0).set(1, 1).run()
    expect(r.outNum(0, 4)).toBe(1)
  })

  it('REG4 / REG8：LOAD=1 时上升沿锁存', () => {
    const r4 = rig('REG4')
    r4.bus(0, 4, 5).set(5, 1).pulse(4)
    expect(r4.outNum(0, 4)).toBe(5)
    r4.bus(0, 4, 9).set(5, 0).pulse(4)
    expect(r4.outNum(0, 4)).toBe(5)
    const r8 = rig('REG8')
    r8.bus(0, 8, 0xc3).set(9, 1).pulse(8)
    expect(r8.outNum(0, 8)).toBe(0xc3)
  })

  it('RAM164：WE+CLK 写入，按地址读出', () => {
    const r = rig('RAM164')
    r.bus(0, 4, 7).bus(4, 4, 3).set(8, 1).pulse(9)
    r.set(8, 0).bus(4, 4, 4).run()
    expect(r.outNum(0, 4)).toBe(0)
    r.bus(4, 4, 3).run()
    expect(r.outNum(0, 4)).toBe(7)
  })

  it('SHIFT_REG8：LOAD 并行置数，否则左移（Q0←SER）', () => {
    const r = rig('SHIFT_REG8')
    r.set(2, 1).bus(3, 8, 0x81).pulse(1)
    expect(r.outNum(0, 8)).toBe(0x81)
    r.set(2, 0).set(0, 1).pulse(1)
    expect(r.outNum(0, 8)).toBe(0x03)
  })

  it('LATCH_8：EN=1 透明、EN=0 保持', () => {
    const r = rig('LATCH_8')
    r.set(8, 1).bus(0, 8, 0x5a).run()
    expect(r.outNum(0, 8)).toBe(0x5a)
    r.set(8, 0).bus(0, 8, 0x11).run()
    expect(r.outNum(0, 8)).toBe(0x5a)
  })

  it('SRAM32K：只由 CLK 上升沿 + WE 写入；OE=0 输出高阻', () => {
    const r = rig('SRAM32K')
    expect(COMPONENT_TYPES.SRAM32K.inputs).toBe(26)
    r.bus(0, 15, 0x1234).bus(15, 8, 0).set(24, 1).run()
    // 只翻转 D7（旧版误当作 CLK）不写入
    r.set(22, 1).run().set(22, 0).run().set(22, 1).run()
    expect(r.comp.state.memory[0x1234]).toBe(0)
    // WE=0 时 CLK 上升沿不写
    r.bus(15, 8, 0x42).set(23, 0).pulse(25)
    expect(r.comp.state.memory[0x1234]).toBe(0)
    // WE=1 + CLK 上升沿写入
    r.set(23, 1).pulse(25)
    expect(r.comp.state.memory[0x1234]).toBe(0x42)
    r.set(23, 0).run()
    expect(r.outNum(0, 8)).toBe(0x42)
    r.set(24, 0).run()
    expect(r.comp.outputs.every(o => o.signal === 'Z')).toBe(true)
  })

  it('ROM164 / ROM32K：复位不清除内容', () => {
    const { circuit, sim } = newBench()
    const rom = circuit.addComponent('ROM164', 0, 0)
    const rom32 = circuit.addComponent('ROM32K', 0, 200)
    const dff = circuit.addComponent('DFF', 0, 400)
    rom.state[3] = 9
    rom32.state[100] = 77
    dff.state = 1
    sim.resetSimulation()
    expect(rom.state[3]).toBe(9)
    expect(rom32.state[100]).toBe(77)
    expect(dff.state).toBe(0)
  })

  it('CLOCKDIVIDER：N 个输入周期对应 1 个输出周期（f/N）', () => {
    for (const N of [1, 2, 3, 4, 5, 8]) {
      const r = rig('CLOCKDIVIDER', { props: { divideBy: N } })
      let rises = 0, highs = 0, last = r.out(0)
      const cycles = N * 12
      for (let k = 0; k < cycles; k++) {
        r.set(0, 1).run()
        if (r.out(0) && !last) rises++
        last = r.out(0)
        highs += r.out(0)
        r.set(0, 0).run()
        if (r.out(0) && !last) rises++
        last = r.out(0)
      }
      expect(rises, `N=${N}`).toBe(12)
      if (N % 2 === 0 && N > 1) expect(highs).toBe(cycles / 2) // 偶数 N 占空比 50%
    }
  })

  it('PWM_GENERATOR：CLK 上升沿计数，占空比 = duty%，EN 悬空=使能', () => {
    for (const [period, duty] of [[10, 30], [8, 50], [4, 25], [10, 0], [10, 100]]) {
      const r = rig('PWM_GENERATOR', { connect: [1], props: { period, duty } })
      let high = 0
      for (let k = 0; k < period * 10; k++) { r.pulse(1); high += r.out(0) }
      expect(high, `period=${period} duty=${duty}`).toBe(Math.round(period * duty / 100) * 10)
    }
    const r = rig('PWM_GENERATOR', { props: { period: 4, duty: 50 } })
    r.set(0, 0)
    let high = 0
    for (let k = 0; k < 8; k++) { r.pulse(1); high += r.out(0) }
    expect(high).toBe(0)
  })

  it('SCHMITT：默认反相，invert=false 同相；debounce=N 需稳定 N 拍', () => {
    const r = rig('SCHMITT')
    r.set(0, 1).run()
    expect(r.out(0)).toBe(0)
    r.set(0, 0).run()
    expect(r.out(0)).toBe(1)
    const s = rig('SCHMITT', { props: { invert: false } })
    s.set(0, 1).run()
    expect(s.out(0)).toBe(1)
    const d = rig('SCHMITT', { props: { debounce: 3 } })
    expect(d.out(0)).toBe(1)
    d.set(0, 1)
    d.sim.stepSimulation(); d.sim.stepSimulation()
    expect(d.out(0)).toBe(1)
    d.sim.stepSimulation()
    expect(d.out(0)).toBe(0)
  })

  it('SCOPE：每拍采样一次（simulate 不采样），多通道可选', () => {
    const r = rig('SCOPE', { props: { channels: 2 } })
    r.set(0, 1).set(1, 0).run().run().run()
    const h = r.comp.state.history
    expect(h.length).toBe(128)
    expect(h[127]).toBe(0) // 仅 simulate 不采样
    r.sim.stepSimulation()
    expect(h[127]).toBe(1)
    expect(r.comp.state.channels[1][127]).toBe(0)
    r.set(1, 1)
    r.sim.stepSimulation()
    expect(r.comp.state.channels[1][127]).toBe(1)
    expect(r.comp.state.history.slice(-2)).toEqual([1, 1])
  })

  it('CLOCK：clockSpeed=1 时不恒为高电平；OSCILLATOR 同样振荡', () => {
    for (const type of ['CLOCK', 'OSCILLATOR']) {
      const { circuit, sim } = newBench()
      const clk = circuit.addComponent(type, 0, 0)
      const led = circuit.addComponent('LED', 200, 0)
      circuit.addWire(clk, 0, led, 0)
      sim.setClockSpeed(1)
      const seen = new Set()
      for (let k = 0; k < 6; k++) { sim.stepSimulation(); seen.add(led.inputs[0].value) }
      expect([...seen].sort(), type).toEqual([0, 1])
      expect(clk.waveformHistory.slice(-6).some(Boolean)).toBe(true)
    }
  })

  it('LCD1602：E 下降沿锁存数据/指令（引擎内处理）', () => {
    const r = rig('LCD1602')
    const write = (rs, byte) => {
      r.set(0, rs)
      for (let k = 0; k < 8; k++) r.set(2 + k, (byte >> (7 - k)) & 1) // inputs[2] 为 D7
      r.fall(1)
    }
    write(1, 0x48) // H
    write(1, 0x69) // i
    expect(r.comp.lcdBuffer[0].slice(0, 2)).toBe('Hi')
    write(0, 0xc0) // DDRAM 地址 0x40 → 第 2 行
    write(1, 0x21)
    expect(r.comp.lcdBuffer[1][0]).toBe('!')
    write(0, 0x01) // 清屏
    expect(r.comp.lcdBuffer[0].trim()).toBe('')
    expect(r.comp.lcdCursor).toEqual({ x: 0, y: 0 })
  })

  it('PIXEL_DISPLAY_10X20：WE+CLK 写像素，CLR 清屏', () => {
    const r = rig('PIXEL_DISPLAY_10X20')
    r.bus(0, 8, 5).set(8, 1).set(9, 1).pulse(10)
    expect(r.comp.state.pixels[5]).toBe(1)
    r.set(11, 1).run()
    expect(r.comp.state.pixels.some(Boolean)).toBe(false)
  })
})

describe('时序元件在自定义元件内部与顶层行为一致（单份 init/step 实现）', () => {
  const SEQ = ALL.filter(t => !CPU_TYPES.has(t) && typeof COMPONENT_TYPES[t].step === 'function' && COMPONENT_TYPES[t].outputs > 0)
  let seed = 12345
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff }

  it.each(SEQ)('%s', (type) => {
    const top = rig(type)
    const inner = newBench().circuit.addComponent(type, 0, 0)
    const def = createCustomComponent('W_' + type, [inner], [])
    const wrapped = rig(def.id)
    expect(wrapped.comp.inputs.length).toBe(top.comp.inputs.length)
    expect(wrapped.comp.outputs.length).toBe(top.comp.outputs.length)
    const clk = COMPONENT_TYPES[type].clockPins[0]
    const seen = new Set()
    for (let step = 0; step < 60; step++) {
      for (let i = 0; i < top.comp.inputs.length; i++) {
        if (i === clk) continue
        // 复位/清零类引脚少置 1，使状态有机会累积
        const v = rnd() < 0.3 ? 1 : 0
        top.set(i, v); wrapped.set(i, v)
      }
      if (clk >= 0) {
        const c = step % 2
        top.set(clk, c); wrapped.set(clk, c)
      }
      top.run(); wrapped.run()
      expect(norm(wrapped.outs()), `${type} 第 ${step} 步`).toEqual(norm(top.outs()))
      seen.add(top.outs().join(''))
    }
    expect(seen.size, `${type} 输出应有变化`).toBeGreaterThan(1)
  })
})
