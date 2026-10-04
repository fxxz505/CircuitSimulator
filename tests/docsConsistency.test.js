// 说明书一致性：每个元件类型都有说明书，结构化引脚表与 portLabels 完全一致，真值表与引擎行为一致
import { describe, it, expect } from 'vitest'
import { COMPONENT_TYPES } from '../src/constants/componentTypes'
import { COMPONENT_DETAILS } from '../src/constants/componentDetails'

const TYPES = Object.keys(COMPONENT_TYPES)

/** 把含 X 的输入行展开为全部 0/1 组合 */
function expandRow(row) {
  let rows = [[]]
  for (const v of row) {
    if (v === 'X') rows = rows.flatMap(r => [[...r, 0], [...r, 1]])
    else rows = rows.map(r => [...r, v])
  }
  return rows
}

describe('元件说明书一致性', () => {
  it('每个元件类型都有说明书，且没有多余条目', () => {
    expect(TYPES.filter(t => !COMPONENT_DETAILS[t])).toEqual([])
    expect(Object.keys(COMPONENT_DETAILS).filter(t => !COMPONENT_TYPES[t])).toEqual([])
  })

  it.each(TYPES)('%s：引脚表与 portLabels 一致（数量、名称、顺序）', (type) => {
    const def = COMPONENT_TYPES[type]
    const d = COMPONENT_DETAILS[type]
    expect(d.ports.inputs.map(p => p.name)).toEqual(def.portLabels.inputs)
    expect(d.ports.outputs.map(p => p.name)).toEqual(def.portLabels.outputs)
    expect(d.ports.inputs.length).toBe(def.inputs || 0)
    expect(d.ports.outputs.length).toBe(def.outputs || 0)
    for (const p of [...d.ports.inputs, ...d.ports.outputs]) expect(p.desc).toBeTruthy()
  })

  it.each(TYPES)('%s：展示用 pins 字符串方向标记正确（ComponentDetailPanel 按“输入/输出”分列）', (type) => {
    const d = COMPONENT_DETAILS[type]
    const ins = d.pins.filter(p => p.includes('输入'))
    const outs = d.pins.filter(p => p.includes('输出'))
    // 每行恰好属于一个方向
    for (const p of d.pins) expect(p.includes('输入') !== p.includes('输出')).toBe(true)
    if (d.ports.inputs.length) expect(ins.length).toBeGreaterThan(0)
    if (d.ports.outputs.length) expect(outs.length).toBeGreaterThan(0)
    // 有真值表时逐脚列出，表头列数 = 引脚数
    if (d.truthTable.length) {
      expect(ins.map(p => p.split(':')[0])).toEqual(COMPONENT_TYPES[type].portLabels.inputs)
      expect(outs.map(p => p.split(':')[0])).toEqual(COMPONENT_TYPES[type].portLabels.outputs)
    }
  })

  it.each(TYPES)('%s：基本字段齐全，名称含中文，props 均有说明', (type) => {
    const d = COMPONENT_DETAILS[type]
    expect(d.name).toMatch(/[一-龥]/)
    expect(d.description).toMatch(/[一-龥]/)
    expect(Array.isArray(d.truthTable)).toBe(true)
    const keys = Object.keys(COMPONENT_TYPES[type].props || {})
    expect(d.config.length).toBe(keys.length)
    keys.forEach((k, i) => expect(d.config[i]).toContain(`（${k}）`))
  })

  it.each(TYPES.filter(t => COMPONENT_DETAILS[t].truthTable.length))('%s：真值表列数与引脚数一致', (type) => {
    const def = COMPONENT_TYPES[type]
    for (const row of COMPONENT_DETAILS[type].truthTable) {
      expect(Array.isArray(row.inputs)).toBe(true)
      expect(Array.isArray(row.output)).toBe(true)
      expect(row.inputs.length).toBe(def.inputs)
      expect(row.output.length).toBe(def.outputs)
    }
  })

  const COMB = TYPES.filter(t => {
    const def = COMPONENT_TYPES[t]
    return COMPONENT_DETAILS[t].truthTable.length && typeof def.evaluate === 'function' && !def.isMemory
  })
  it.each(COMB)('%s：真值表与 evaluate 结果一致', (type) => {
    const def = COMPONENT_TYPES[type]
    for (const row of COMPONENT_DETAILS[type].truthTable) {
      for (const ins of expandRow(row.inputs)) {
        expect(def.evaluate(ins, def.state, { type, props: {} }), `${type} ${ins.join('')}`).toEqual(row.output)
      }
    }
  })

  it('组合真值表覆盖了 2~4 输入逻辑门', () => {
    for (const t of ['AND3', 'AND4', 'OR3', 'OR4', 'NAND4', 'NOR4']) {
      expect(COMPONENT_DETAILS[t].truthTable.length).toBe(1 << COMPONENT_TYPES[t].inputs)
    }
  })

  // 时序元件的确定性行（全部为 0/1/↑，输出为 0/1）按 step 验证
  const SEQ = ['DFF', 'DLATCH', 'JKFF', 'TFF', 'SRFF']
  it.each(SEQ)('%s：真值表与 step 行为一致', (type) => {
    const def = COMPONENT_TYPES[type]
    const clk = def.clockPins[0]
    for (const row of COMPONENT_DETAILS[type].truthTable) {
      if (row.inputs.some(v => v === '非↑')) continue
      for (const q0 of [0, 1]) {
        for (const ins of expandRow(row.inputs.map(v => (v === '↑' ? 0 : v)))) {
          const comp = { type, props: {}, state: q0 }
          const edge = row.inputs[clk] === '↑'
          if (edge) ins[clk] = 1
          const out = def.step(comp, ins, { edge })
          const expect0 = row.output.map(v => (v === 'Qn' ? q0 : v === 'Q\u0304n' ? 1 - q0 : v))
          expect(out, `${type} ${row.inputs.join(' ')} Q0=${q0}`).toEqual(expect0)
        }
      }
    }
  })
})
