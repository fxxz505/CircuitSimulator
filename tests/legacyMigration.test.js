// 旧版（v1）数据迁移收尾：CPU/外设引脚迁移表、自定义元件定义（localStorage / 导入文件）迁移、
// 可选输入、新建元件不再带旧字段、示波器多通道渲染数据
import { describe, it, expect, afterEach } from 'vitest'
import { PORT_MIGRATIONS_V1_TO_V2, migratePortIndex } from '../src/utils/portMigrations'
import { migrate, SAVE_VERSION } from '../src/utils/circuitFormat'
import { COMPONENT_TYPES } from '../src/constants/componentTypes'
import {
  upgradeDef, importCustomDefs, loadCustomComponents, customComponents, getCustomComponentDef, CUSTOM_DEF_FORMAT
} from '../src/composables/useCustomComponents'
import { analyzeCircuitErrors } from '../src/composables/useErrorDetection'
import { scopeTraces } from '../src/canvas/render/components/displays.js'
import { newBench } from './engineBench'

const wire = (id, f, fp, t, tp) => ({ id, from: { componentId: f, port: fp }, to: { componentId: t, port: tp }, points: [] })
const ports = n => Array.from({ length: n }, () => ({ value: 0 }))

// 旧版（/tmp/old 修复前）引脚数，迁移表必须完整列出全部旧下标
const OLD_PINS = {
  CPU: [3, 4], INSTRUCTION_EXECUTOR: [16, 20], IO_BRIDGE: [2, 5], EXT_RAM: [10, 8], TIMER: [1, 1], UART: [3, 2]
}

describe('CPU / 外设迁移表', () => {
  it.each(Object.keys(OLD_PINS))('%s：旧/新引脚数正确，旧下标全部列出，新下标在范围内', (type) => {
    const m = PORT_MIGRATIONS_V1_TO_V2[type]
    const d = COMPONENT_TYPES[type]
    expect(m, type).toBeTruthy()
    expect([m.oldInputs, m.oldOutputs]).toEqual(OLD_PINS[type])
    expect(m.newInputs).toBe(d.inputs)
    expect(m.newOutputs).toBe(d.outputs)
    expect(Object.keys(m.inputs).map(Number)).toEqual(Array.from({ length: m.oldInputs }, (_, i) => i))
    expect(Object.keys(m.outputs).map(Number)).toEqual(Array.from({ length: m.oldOutputs }, (_, i) => i))
    for (const v of Object.values(m.inputs)) if (v !== null) expect(v).toBeLessThan(d.inputs)
    for (const v of Object.values(m.outputs)) if (v !== null) expect(v).toBeLessThan(d.outputs)
  })

  it('CPU：CLK/RST 不变，旧 STEP → RUN，输出 Z/C/HALT/RUN 不变', () => {
    expect([0, 1, 2].map(i => migratePortIndex('CPU', 'inputs', i))).toEqual([0, 1, 3])
    expect([0, 1, 2, 3].map(i => migratePortIndex('CPU', 'outputs', i))).toEqual([0, 1, 2, 3])
    expect(COMPONENT_TYPES.CPU.portLabels.inputs[3]).toBe('RUN')
  })

  it('INSTRUCTION_EXECUTOR：输入 >=3 / 输出 >=12 丢弃', () => {
    expect(migratePortIndex('INSTRUCTION_EXECUTOR', 'inputs', 2)).toBe(3)
    for (let i = 3; i < 16; i++) expect(migratePortIndex('INSTRUCTION_EXECUTOR', 'inputs', i)).toBe(null)
    expect(migratePortIndex('INSTRUCTION_EXECUTOR', 'outputs', 11)).toBe(11)
    for (let i = 12; i < 20; i++) expect(migratePortIndex('INSTRUCTION_EXECUTOR', 'outputs', i)).toBe(null)
  })

  it('UART：旧 TX_DATA / TX_START 与新 RST / RX 语义不符，丢弃', () => {
    expect([0, 1, 2].map(i => migratePortIndex('UART', 'inputs', i))).toEqual([0, null, null])
    expect(COMPONENT_TYPES.UART.portLabels.inputs).toEqual(['CLK', 'RST', 'RX'])
  })

  it('v1 存档经 migrate()：CPU STEP 连线改接 RUN，EXEC/UART 失效连线被删除并提示', () => {
    const data = {
      components: [
        { id: 's', type: 'SWITCH', inputs: [], outputs: ports(1) },
        { id: 'cpu', type: 'CPU', inputs: ports(3), outputs: ports(4) },
        { id: 'ex', type: 'INSTRUCTION_EXECUTOR', inputs: ports(16), outputs: ports(20) },
        { id: 'u', type: 'UART', inputs: ports(3), outputs: ports(2) },
        { id: 'l', type: 'LED', inputs: ports(1), outputs: [] }
      ],
      wires: [
        wire('w1', 's', 0, 'cpu', 2),
        wire('w2', 's', 0, 'ex', 7),
        wire('w3', 'ex', 15, 'l', 0),
        wire('w4', 's', 0, 'u', 1),
        wire('w5', 's', 0, 'u', 0),
        wire('w6', 'cpu', 3, 'l', 0)
      ]
    }
    const r = migrate(data)
    expect(r.data.version).toBe(SAVE_VERSION)
    expect(data.wires.map(w => w.id)).toEqual(['w1', 'w5', 'w6'])
    expect(data.wires[0].to.port).toBe(3)
    expect(data.wires[2].from.port).toBe(3)
    expect(r.warnings.some(w => w.includes('INSTRUCTION_EXECUTOR'))).toBe(true)
    expect(r.warnings.some(w => w.includes('UART'))).toBe(true)
  })
})

describe('自定义元件定义迁移（localStorage / 导入文件）', () => {
  const oldDef = (id = 'CUSTOM_901') => ({
    id, name: '旧封装', inputs: 1, outputs: 2,
    internalComponents: [
      { id: 'k', type: 'COMP8', x: 0, y: 0, inputs: ports(16), outputs: ports(3) },
      { id: 'd', type: 'DFF', x: 0, y: 0, inputs: ports(2), outputs: ports(2) },
      { id: 'v', type: 'CLOCKDIVIDER', x: 0, y: 0, divideBy: 3, inputs: ports(2), outputs: ports(1) },
      { id: 'c', type: 'CPU', x: 0, y: 0, inputs: ports(3), outputs: ports(4) }
    ],
    internalWires: [wire('a', 'k', 0, 'd', 0), wire('b', 'd', 0, 'c', 2)],
    inputPorts: [{ componentId: 'd', port: 1, label: 'IN0' }],
    outputPorts: [{ componentId: 'k', port: 2, label: 'OUT0' }, { componentId: 'c', port: 0, label: 'OUT1' }]
  })

  afterEach(() => { delete globalThis.localStorage })

  it('upgradeDef 对旧定义应用端口/属性迁移，端口数组对齐新定义，且只迁移一次', () => {
    const d = upgradeDef(oldDef(), () => {})
    expect(d.defFormat).toBe(CUSTOM_DEF_FORMAT)
    expect(d.internalWires[0].from.port).toBe(2) // COMP8 输出 0↔2
    expect(d.internalWires[1].to.port).toBe(3) // CPU STEP → RUN
    expect(d.outputPorts[0].port).toBe(0)
    const byId = Object.fromEntries(d.internalComponents.map(c => [c.id, c]))
    expect(byId.v.props.divideBy).toBe(6) // CLOCKDIVIDER f/(2N) → f/N
    expect(byId.d.inputs.length).toBe(COMPONENT_TYPES.DFF.inputs)
    expect(byId.c.inputs.length).toBe(4)
    expect(byId.c.outputs.length).toBe(6)
    const snap = JSON.stringify(d)
    upgradeDef(d, () => {})
    expect(JSON.stringify(d)).toBe(snap)
  })

  it('loadCustomComponents：localStorage 中的旧定义被迁移并写回', () => {
    const store = new Map([['customComponents', JSON.stringify([oldDef('CUSTOM_902')])]])
    globalThis.localStorage = {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => { store.set(k, String(v)) },
      removeItem: k => { store.delete(k) }
    }
    const before = customComponents.value
    try {
      loadCustomComponents()
      const d = customComponents.value.find(c => c.id === 'CUSTOM_902')
      expect(d.defFormat).toBe(CUSTOM_DEF_FORMAT)
      expect(d.internalWires[0].from.port).toBe(2)
      const saved = JSON.parse(store.get('customComponents'))
      expect(saved[0].defFormat).toBe(CUSTOM_DEF_FORMAT)
      expect(saved[0].internalWires[0].from.port).toBe(2)
    } finally {
      customComponents.value = before
    }
  })

  it('importCustomDefs：旧导出文件的定义导入时迁移；v2 存档嵌入的定义不重复迁移', () => {
    const r1 = importCustomDefs([oldDef('CUSTOM_903')])
    const d1 = getCustomComponentDef(r1.idMap.CUSTOM_903)
    expect(d1).toBeTruthy()
    const def1 = customComponents.value.find(c => c.id === r1.idMap.CUSTOM_903)
    expect(def1.internalWires[0].from.port).toBe(2)

    // v1 存档：migrate() 迁移嵌入定义并标记格式，随后导入不再交换 COMP8
    const save = { components: [], wires: [], customDefs: [oldDef('CUSTOM_904')] }
    migrate(save)
    expect(save.customDefs[0].defFormat).toBe(SAVE_VERSION)
    const r2 = importCustomDefs(save.customDefs)
    const def2 = customComponents.value.find(c => c.id === r2.idMap.CUSTOM_904)
    expect(def2.internalWires[0].from.port).toBe(2)
  })
})

describe('可选输入与新建元件字段', () => {
  it('单独放置的 CPU / EXEC / 外设 / ROM256 不报悬空输入', () => {
    const { circuit } = newBench()
    for (const t of ['CPU', 'INSTRUCTION_EXECUTOR', 'ROM256', 'IO_BRIDGE', 'EXT_RAM', 'IO_PORT', 'TIMER', 'UART']) {
      circuit.addComponent(t, 0, 0)
    }
    const r = analyzeCircuitErrors(circuit.components.value, circuit.wires.value)
    expect(r.warnings.filter(w => w.type === 'floating_input')).toEqual([])
  })

  it('optionalInputs 下标都在输入范围内', () => {
    for (const [type, d] of Object.entries(COMPONENT_TYPES)) {
      for (const k of d.optionalInputs || []) expect(k, type).toBeLessThan(d.inputs)
    }
  })

  it('addComponent 不再创建 ioOutputs / portConfig / directMode，端口基址在 props', () => {
    const { circuit } = newBench()
    for (const t of ['CPU', 'INSTRUCTION_EXECUTOR', 'EXT_RAM', 'IO_PORT', 'TIMER']) {
      const c = circuit.addComponent(t, 0, 0)
      expect(c.ioOutputs, t).toBeUndefined()
      expect(c.portConfig, t).toBeUndefined()
      expect(c.directMode, t).toBeUndefined()
    }
    expect(circuit.addComponent('EXT_RAM', 0, 0).props.basePort).toBe(0x80)
  })
})

describe('示波器多通道渲染数据', () => {
  it('按 props.channels 取 state.history / state.channels，缺失通道为空', () => {
    const h0 = [0, 1], h1 = [1, 1], h2 = [0, 0]
    expect(scopeTraces({ state: { history: h0 } })).toEqual([h0])
    expect(scopeTraces({ props: { channels: 3 }, state: { history: h0, channels: [h0, h1, h2] } })).toEqual([h0, h1, h2])
    expect(scopeTraces({ props: { channels: 4 }, state: { history: h0, channels: [h0, h1] } })).toEqual([h0, h1, [], []])
    expect(scopeTraces({ props: { channels: 9 }, state: 0 }).length).toBe(4)
  })
})
