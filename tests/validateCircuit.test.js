import { describe, it, expect } from 'vitest'
import { validateCircuit, CUSTOM_ID_RE } from '../src/utils/validateCircuit'

const DEFS = {
  SWITCH: { name: '开关', inputs: 0, outputs: 1, width: 60, height: 40 },
  AND: { name: '与门', inputs: 2, outputs: 1, width: 60, height: 40 },
  LED: { name: 'LED', inputs: 1, outputs: 0, width: 40, height: 40, props: { color: { type: 'color', label: '颜色', default: '#ff0000' } } },
  CUSTOM_1: { name: '自定义', inputs: 1, outputs: 1, width: 80, height: 60 }
}
const getDef = t => DEFS[t] || null

const comp = (id, type, extra = {}) => ({ id, type, x: 0, y: 0, width: 60, height: 40, inputs: [], outputs: [], ...extra })
const wire = (id, from, fp, to, tp, extra = {}) => ({ id, from: { componentId: from, port: fp }, to: { componentId: to, port: tp }, value: 0, points: [], ...extra })

describe('validateCircuit', () => {
  it('拒绝非对象与非数组字段', () => {
    expect(validateCircuit(null).ok).toBe(false)
    expect(validateCircuit([]).ok).toBe(false)
    expect(validateCircuit({ components: {}, wires: [] }).ok).toBe(false)
    const r = validateCircuit({ components: [], wires: 'x' })
    expect(r.ok).toBe(false)
    expect(r.errors.join()).toContain('wires')
  })

  it('接受合法的空电路', () => {
    const r = validateCircuit({ components: [], wires: [] }, { getDef })
    expect(r.ok).toBe(true)
    expect(r.data.components).toEqual([])
    expect(r.warnings).toEqual([])
  })

  it('过滤未知类型并提示', () => {
    const r = validateCircuit({
      components: [comp('a', 'AND'), comp('b', 'NOPE'), comp('c', 'ALSO_NOPE')],
      wires: []
    }, { getDef })
    expect(r.ok).toBe(true)
    expect(r.data.components.map(c => c.id)).toEqual(['a'])
    expect(r.warnings.some(w => w.includes('NOPE') && w.includes('ALSO_NOPE'))).toBe(true)
  })

  it('移除缺 id、重复 id、非对象的元件', () => {
    const r = validateCircuit({
      components: [comp('a', 'AND'), comp('a', 'AND'), { type: 'AND' }, 42],
      wires: []
    }, { getDef })
    expect(r.data.components).toHaveLength(1)
    expect(r.warnings.length).toBeGreaterThanOrEqual(3)
  })

  it('按定义补齐/截断端口数组并规范化端口值', () => {
    const r = validateCircuit({
      components: [comp('a', 'AND', { inputs: [{ value: 5 }], outputs: [{ value: 1 }, { value: 1 }, { value: 0 }] })],
      wires: []
    }, { getDef })
    const a = r.data.components[0]
    expect(a.inputs).toEqual([{ value: 1 }, { value: 0 }])
    expect(a.outputs).toHaveLength(1)
  })

  it('移除引用不存在元件或越界端口的连线', () => {
    const r = validateCircuit({
      components: [comp('s', 'SWITCH'), comp('g', 'AND')],
      wires: [
        wire('w1', 's', 0, 'g', 0), // 合法
        wire('w2', 's', 0, 'zzz', 0), // 目标不存在
        wire('w3', 's', 1, 'g', 0), // SWITCH 只有 1 个输出
        wire('w4', 's', 0, 'g', 2), // AND 只有 2 个输入
        wire('w5', 's', -1, 'g', 1), // 负下标
        wire('w6', 's', 0.5, 'g', 1), // 非整数
        { id: 'w7' } // 结构不完整
      ]
    }, { getDef })
    expect(r.data.wires.map(w => w.id)).toEqual(['w1'])
    expect(r.warnings.some(w => w.includes('6 条'))).toBe(true)
  })

  it('连线 id 缺失或重复时重新分配；无效中间点被过滤；悬空分支引用被清除', () => {
    const r = validateCircuit({
      components: [comp('s', 'SWITCH'), comp('g', 'AND')],
      wires: [
        wire('w1', 's', 0, 'g', 0, { points: [{ x: 1, y: 2 }, { x: 'a', y: 0 }, null] }),
        wire('w1', 's', 0, 'g', 1, { startPointRef: { wireId: 'gone', pointIndex: 0 } })
      ]
    }, { getDef })
    const [a, b] = r.data.wires
    expect(a.points).toEqual([{ x: 1, y: 2 }])
    expect(b.id).not.toBe('w1')
    expect(b.startPointRef).toBeNull()
  })

  it('viewport 只接受有限数值，缩放被限制', () => {
    const base = { components: [], wires: [] }
    expect(validateCircuit({ ...base, viewport: { x: 10, y: 20, zoom: 2 } }, { getDef }).data.viewport).toEqual({ x: 10, y: 20, zoom: 2 })
    expect(validateCircuit({ ...base, viewport: { x: 0, y: 0, zoom: 1000 } }, { getDef }).data.viewport.zoom).toBe(5)
    for (const bad of [{ x: NaN, y: 0, zoom: 1 }, { x: 0, y: Infinity, zoom: 1 }, { x: 0, y: 0, zoom: 0 }, { x: '1', y: 0, zoom: 1 }, 'abc']) {
      const r = validateCircuit({ ...base, viewport: bad }, { getDef })
      expect(r.data.viewport).toBeUndefined()
      expect(r.warnings.join()).toContain('视口')
    }
  })

  it('非有限坐标回退为 0，宽高缺失时取定义值', () => {
    const r = validateCircuit({ components: [{ id: 'a', type: 'AND', x: Infinity, y: 'q' }], wires: [] }, { getDef })
    const a = r.data.components[0]
    expect([a.x, a.y, a.width, a.height]).toEqual([0, 0, 60, 40])
  })

  it('用 schema 默认值补齐 comp.props，并保留已有值', () => {
    const r = validateCircuit({
      components: [comp('l1', 'LED'), comp('l2', 'LED', { props: { color: '#00ff00' } }), comp('l3', 'LED', { props: 'bad' })],
      wires: []
    }, { getDef })
    expect(r.data.components.map(c => c.props.color)).toEqual(['#ff0000', '#00ff00', '#ff0000'])
  })

  it('校验自定义元件 id', () => {
    expect(CUSTOM_ID_RE.test('CUSTOM_12')).toBe(true)
    expect(CUSTOM_ID_RE.test('CUSTOM_<script>')).toBe(false)
    const r = validateCircuit({
      components: [comp('c1', 'CUSTOM_1'), comp('c2', 'CUSTOM_../../x')],
      wires: [],
      customDefs: [{ id: 'CUSTOM_1', name: 'ok' }, { id: '__proto__ x' }, null, { name: 'no id' }]
    }, { getDef })
    expect(r.data.components.map(c => c.id)).toEqual(['c1'])
    expect(r.data.customDefs.map(d => d.id)).toEqual(['CUSTOM_1'])
    expect(r.warnings.length).toBeGreaterThanOrEqual(4)
  })

  it('断点只保留非负整数', () => {
    const r = validateCircuit({ components: [comp('a', 'AND', { breakpoints: [1, -1, 'x', 3.5, 7] })], wires: [] }, { getDef })
    expect(r.data.components[0].breakpoints).toEqual([1, 7])
  })

  it('不修改输入对象', () => {
    const input = { components: [comp('a', 'AND', { inputs: [{ value: 3 }] })], wires: [] }
    const before = JSON.stringify(input)
    validateCircuit(input, { getDef })
    expect(JSON.stringify(input)).toBe(before)
  })

  it('默认使用内置元件表（AND / SWITCH 合法，未知类型被过滤）', () => {
    const r = validateCircuit({
      components: [comp('s', 'SWITCH'), comp('g', 'AND'), comp('x', 'NOT_A_REAL_TYPE')],
      wires: [wire('w1', 's', 0, 'g', 0)]
    })
    expect(r.data.components.map(c => c.id)).toEqual(['s', 'g'])
    expect(r.data.wires).toHaveLength(1)
  })
})

describe('validateCircuit 边界', () => {
  it('端口下标必须是非负整数：字符串、负数、小数、NaN、越界都被移除', () => {
    const comps = [comp('s', 'SWITCH'), comp('g', 'AND')]
    const bad = [['0', 0], [0, '1'], [-1, 0], [0, 1.5], [NaN, 0], [0, 2], [1, 0], [null, 0]]
    const r = validateCircuit({
      components: comps,
      wires: [wire('ok', 's', 0, 'g', 1), ...bad.map(([fp, tp], i) => wire('b' + i, 's', fp, 'g', tp))]
    }, { getDef })
    expect(r.data.wires.map(w => w.id)).toEqual(['ok'])
    expect(r.warnings.join()).toContain(`${bad.length} 条无效连线`)
  })

  it('连线缺 from/to、为 null 或数组时被移除；from 指向输入端元件也按端口数判断', () => {
    const r = validateCircuit({
      components: [comp('s', 'SWITCH'), comp('l', 'LED')],
      wires: [null, [], { id: 'x' }, { id: 'y', from: { componentId: 's', port: 0 } }, wire('rev', 'l', 0, 's', 0), wire('w', 's', 0, 'l', 0)]
    }, { getDef })
    expect(r.data.wires.map(w => w.id)).toEqual(['w'])
  })

  it('元件数组中的 null / 原始值 / 空 id / 非字符串类型被移除，不抛异常', () => {
    const r = validateCircuit({
      components: [null, 42, 'x', comp('', 'AND'), { id: 'n', type: 7 }, comp('ok', 'AND')],
      wires: []
    }, { getDef })
    expect(r.ok).toBe(true)
    expect(r.data.components.map(c => c.id)).toEqual(['ok'])
    expect(r.warnings.length).toBeGreaterThanOrEqual(5)
  })

  it('label 转为字符串；props 非对象时重置并补默认值；宽高为 0 或负数时取定义值', () => {
    const r = validateCircuit({
      components: [comp('l', 'LED', { label: 123, props: 'red', width: 0, height: -5 })],
      wires: []
    }, { getDef })
    const c = r.data.components[0]
    expect(c.label).toBe('123')
    expect(c.props).toEqual({ color: '#ff0000' })
    expect([c.width, c.height]).toEqual([40, 40])
  })

  it('customDefs 不是数组时给出警告并删除；id 含路径/脚本字符的定义被过滤', () => {
    const r1 = validateCircuit({ components: [], wires: [], customDefs: { a: 1 } }, { getDef })
    expect(r1.data.customDefs).toBeUndefined()
    expect(r1.warnings.join()).toContain('customDefs')
    const r2 = validateCircuit({ components: [], wires: [], customDefs: [{ id: '../x' }, { id: 'CUSTOM_2' }, null] }, { getDef })
    expect(r2.data.customDefs.map(d => d.id)).toEqual(['CUSTOM_2'])
  })

  it('viewport：zoom 为 0/负数/字符串时忽略；缩放下限为 0.1', () => {
    const base = { components: [], wires: [] }
    for (const zoom of [0, -1, '2']) {
      expect(validateCircuit({ ...base, viewport: { x: 0, y: 0, zoom } }, { getDef }).data.viewport).toBeUndefined()
    }
    expect(validateCircuit({ ...base, viewport: { x: 0, y: 0, zoom: 0.001 } }, { getDef }).data.viewport.zoom).toBe(0.1)
  })

  it('大量连线时重新分配的 id 互不冲突（含已占用的 wire_imp_N）', () => {
    const wires = [wire('wire_imp_2', 's', 0, 'g', 0)]
    for (let i = 0; i < 5; i++) wires.push(wire(undefined, 's', 0, 'g', 1))
    const r = validateCircuit({ components: [comp('s', 'SWITCH'), comp('g', 'AND')], wires }, { getDef })
    const ids = r.data.wires.map(w => w.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).toContain('wire_imp_2')
  })

  it('同一输入允许多根连线（总线语义），不会被当作无效连线移除', () => {
    const r = validateCircuit({
      components: [comp('a', 'SWITCH'), comp('b', 'SWITCH'), comp('l', 'LED')],
      wires: [wire('w1', 'a', 0, 'l', 0), wire('w2', 'b', 0, 'l', 0)]
    }, { getDef })
    expect(r.data.wires).toHaveLength(2)
  })
})
