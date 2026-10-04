// 端口布局测试：遍历所有元件类型，断言端口坐标互不重复、落在外壳边上、对齐网格
import { describe, it, expect } from 'vitest'
import { COMPONENT_TYPES } from '../src/constants/componentTypes'
import {
  getInputPortPos, getOutputPortPos, getComponentSize, getRequiredSize, getPortDirection, GRID
} from '../src/canvas/geometry/portLayout.js'

function makeComp(type, def, extraIn = 0, extraOut = 0, over = {}) {
  const nIn = (def.inputs || 0) + extraIn
  const nOut = (def.outputs || 0) + extraOut
  return {
    id: 'c1', type, x: 200, y: 100,
    width: def.width, height: def.height,
    inputs: Array.from({ length: nIn }, () => ({ value: 0 })),
    outputs: Array.from({ length: nOut }, () => ({ value: 0 })),
    ...over
  }
}

function allPorts(comp) {
  const pts = []
  for (let i = 0; i < comp.inputs.length; i++) pts.push({ ...getInputPortPos(comp, i), tag: `in${i}` })
  for (let i = 0; i < comp.outputs.length; i++) pts.push({ ...getOutputPortPos(comp, i), tag: `out${i}` })
  return pts
}

function checkComp(type, comp) {
  const { width, height } = getComponentSize(comp)
  expect(width).toBeGreaterThanOrEqual(comp.width || 0)
  expect(height).toBeGreaterThanOrEqual(comp.height || 0)
  const pts = allPorts(comp)
  const seen = new Map()
  for (const p of pts) {
    const key = `${p.x},${p.y}`
    if (seen.has(key)) throw new Error(`${type}: ${p.tag} 与 ${seen.get(key)} 重叠于 (${key})`)
    seen.set(key, p.tag)
    // 在外壳边上（未旋转时）
    const onLeft = p.x === comp.x, onRight = p.x === comp.x + width
    const onTop = p.y === comp.y, onBottom = p.y === comp.y + height
    const insideX = p.x >= comp.x && p.x <= comp.x + width
    const insideY = p.y >= comp.y && p.y <= comp.y + height
    expect((onLeft || onRight) && insideY || (onTop || onBottom) && insideX, `${type} ${p.tag} 不在外壳边上`).toBe(true)
    // 对齐网格
    expect(p.x % GRID, `${type} ${p.tag} x 未对齐网格`).toBe(0)
    expect(p.y % GRID, `${type} ${p.tag} y 未对齐网格`).toBe(0)
  }
}

const TYPES = Object.entries(COMPONENT_TYPES)

describe('portLayout：所有元件类型', () => {
  it.each(TYPES.map(([t]) => [t]))('%s 端口互不重复且位于外壳边上', (type) => {
    const def = COMPONENT_TYPES[type]
    checkComp(type, makeComp(type, def))
  })

  it.each(TYPES.map(([t]) => [t]))('%s 追加引脚后仍不重叠', (type) => {
    const def = COMPONENT_TYPES[type]
    for (const [ei, eo] of [[1, 0], [0, 1], [3, 2], [9, 5]]) {
      checkComp(type, makeComp(type, def, ei, eo))
    }
  })

  it.each(TYPES.map(([t]) => [t]))('%s 旋转/翻转后端口仍互不重复且对齐网格', (type) => {
    const def = COMPONENT_TYPES[type]
    for (const rotation of [0, 90, 180, 270]) {
      for (const flippedX of [false, true]) {
        const comp = makeComp(type, def, 0, 0, { rotation, flippedX, flippedY: rotation === 180 })
        const pts = allPorts(comp)
        const keys = new Set(pts.map(p => `${p.x},${p.y}`))
        expect(keys.size).toBe(pts.length)
        for (const p of pts) {
          expect(Math.abs(p.x % GRID)).toBe(0)
          expect(Math.abs(p.y % GRID)).toBe(0)
        }
      }
    }
  })

  it('旧存档 height 偏小时尺寸按需求扩展（防御）', () => {
    const def = COMPONENT_TYPES.SEGDISPLAY8
    const comp = makeComp('SEGDISPLAY8', def)
    const { height } = getComponentSize(comp)
    expect(height).toBeGreaterThanOrEqual((16 + 1) * GRID)
  })

  it('getRequiredSize 与约定公式一致：height = max(def.height, (max(nIn,nOut)+1)*20)', () => {
    expect(getRequiredSize('TRISTATE', 2, 1, 60, 40).height).toBe(60)
    expect(getRequiredSize('AND', 2, 1, 80, 60).height).toBe(60)
    expect(getRequiredSize('DEC4_16', 4, 16, 120, 280).height).toBe(340)
  })

  it('TRISTATE 的 A 与 EN 不再重叠', () => {
    const def = COMPONENT_TYPES.TRISTATE
    const c = makeComp('TRISTATE', def)
    const a = getInputPortPos(c, 0), en = getInputPortPos(c, 1)
    expect(a.y).not.toBe(en.y)
  })

  it('ALU4 的 CIN 在底部且不与 COUT/ZERO 重叠', () => {
    const def = COMPONENT_TYPES.ALU4
    const c = makeComp('ALU4', def)
    const { height } = getComponentSize(c)
    const cin = getInputPortPos(c, 11)
    expect(cin.y).toBe(c.y + height)
    const cout = getOutputPortPos(c, 4), zero = getOutputPortPos(c, 5)
    expect(cin.x).not.toBe(cout.x)
    expect(cin.x).not.toBe(zero.x)
  })

  it('旋转 90° 时端口方向与画布顺时针旋转一致（输出由向右变为向下）', () => {
    const def = COMPONENT_TYPES.NOT
    const c = makeComp('NOT', def, 0, 0, { rotation: 90 })
    const d = getPortDirection(c, 0, true)
    expect(d.x).toBeCloseTo(0)
    expect(d.y).toBeCloseTo(1)
    const inp = getInputPortPos(c, 0), out = getOutputPortPos(c, 0)
    expect(out.y).toBeGreaterThan(inp.y)
  })
})
