// 画布核对表补充测试：旋转/翻转命中、空间索引边界、快捷键映射、双击属性面板、LED_BAR8 颜色（node 环境，无 DOM）
import { describe, it, expect, vi, beforeAll } from 'vitest'
import { toRaw } from 'vue'
import { COMPONENT_TYPES } from '../src/constants/componentTypes'
import { getComponentMatrix, apply, invert } from '../src/canvas/geometry/transform.js'
import { getPortLayout } from '../src/canvas/geometry/portLayout.js'
import { SpatialGrid } from '../src/canvas/scene/spatialGrid.js'
import { buildScene } from '../src/canvas/scene/sceneIndex.js'
import { findComponentAt, findPortAt, boxSelect, visibleSets } from '../src/canvas/scene/hitTest.js'
import { resolveShortcut, shouldIgnoreKeyEvent, PREVENT_DEFAULT_ACTIONS } from '../src/canvas/interaction/keyboard.js'
import { createToolState } from '../src/canvas/interaction/toolState.js'
import { createPointerController, DBLCLICK_EMITS } from '../src/canvas/interaction/pointer.js'
import { drawLedBar } from '../src/canvas/render/components/displays.js'
import { resolveLedColor } from '../src/canvas/render/components/basic.js'
import { createTextTools } from '../src/canvas/render/primitives.js'
import { LED_COLORS } from '../src/canvas/theme.js'
import { useCircuit } from '../src/composables/useCircuit'

function comp(type, id, x, y, over = {}) {
  const def = COMPONENT_TYPES[type]
  return {
    id, type, x, y, width: def.width, height: def.height,
    inputs: Array.from({ length: def.inputs }, () => ({ value: 0 })),
    outputs: Array.from({ length: def.outputs }, () => ({ value: 0 })),
    ...over
  }
}

const TRANSFORMS = []
for (const rotation of [0, 90, 180, 270]) {
  for (const flippedX of [false, true]) {
    for (const flippedY of [false, true]) TRANSFORMS.push({ rotation, flippedX, flippedY })
  }
}

describe('命中测试与渲染共用变换（B12）', () => {
  it('旋转 90°：原矩形内但旋转后矩形外的点不命中，反之命中', () => {
    // SCOPE 200×120，绕吸附枢轴 (100,60) 旋转
    const s = comp('SCOPE', 's', 0, 0, { rotation: 90 })
    const scene = buildScene([s], [])
    const g = scene.geom.get(s)
    expect(g.aabb.maxX - g.aabb.minX).toBeCloseTo(g.h)
    expect(g.aabb.maxY - g.aabb.minY).toBeCloseTo(g.w)
    // 原始矩形右上角附近：旋转后已不在元件内
    expect(findComponentAt(scene, g.w - 10, 10)).toBe(null)
    // 旋转后矩形下方伸出的部分：命中
    const cx = (g.aabb.minX + g.aabb.maxX) / 2
    expect(findComponentAt(scene, cx, g.aabb.maxY - 10)).toBe(s)
  })

  it('所有旋转/翻转组合：每个端口都能被 findPortAt 精确命中，且与局部坐标×矩阵一致', () => {
    for (const t of TRANSFORMS) {
      const c = comp('JKFF', 'j', 100, 100, t)
      const scene = buildScene([c], [])
      const g = scene.geom.get(c)
      const layout = getPortLayout(c, COMPONENT_TYPES.JKFF)
      const m = getComponentMatrix(c, g.w, g.h)
      const seen = new Set()
      layout.inputs.forEach((p, i) => {
        const w = apply(m, p.x, p.y)
        expect(g.inPos[i].x).toBeCloseTo(w.x)
        expect(g.inPos[i].y).toBeCloseTo(w.y)
        expect(findPortAt(scene, w.x + 1, w.y - 1, 8)).toEqual({ component: c, portIndex: i, isOutput: false })
        seen.add(`${Math.round(w.x)},${Math.round(w.y)}`)
      })
      layout.outputs.forEach((p, i) => {
        const w = apply(m, p.x, p.y)
        expect(findPortAt(scene, w.x, w.y, 8)).toEqual({ component: c, portIndex: i, isOutput: true })
        seen.add(`${Math.round(w.x)},${Math.round(w.y)}`)
      })
      // 端口变换后互不重叠，且仍落在 20px 网格上
      expect(seen.size).toBe(layout.inputs.length + layout.outputs.length)
      for (const k of seen) for (const v of k.split(',')) expect(Number(v) % 20).toBe(0)
      // 元件中心总能命中；逆矩阵把中心映回局部中心
      const center = apply(m, g.w / 2, g.h / 2)
      expect(findComponentAt(scene, center.x, center.y)).toBe(c)
      const back = apply(invert(m), center.x, center.y)
      expect(back.x).toBeCloseTo(g.w / 2)
      expect(back.y).toBeCloseTo(g.h / 2)
    }
  })

  it('重叠元件取数组中靠后的（最上层）', () => {
    const a = comp('AND', 'a', 0, 0)
    const b = comp('AND', 'b', 20, 0)
    const scene = buildScene([a, b], [])
    expect(findComponentAt(scene, 40, 30)).toBe(b)
    expect(findComponentAt(buildScene([b, a], []), 40, 30)).toBe(a)
  })

  it('框选按旋转后的包围盒判断', () => {
    const s = comp('SCOPE', 's', 0, 0, { rotation: 90 })
    const scene = buildScene([s], [])
    const g = scene.geom.get(s)
    expect(boxSelect(scene, g.aabb.minX - 5, g.aabb.maxY - 5, g.aabb.minX + 5, g.aabb.maxY + 5).components).toEqual([s])
    expect(boxSelect(scene, g.w - 15, 0, g.w - 5, 10).components).toEqual([])
  })
})

describe('空间索引边界', () => {
  it('超大对象进入 oversized 列表，任何查询都返回', () => {
    const g = new SpatialGrid(100)
    g.insert('huge', { minX: -1e6, minY: -1e6, maxX: 1e6, maxY: 1e6 })
    g.insert('small', { minX: 0, minY: 0, maxX: 10, maxY: 10 })
    expect(g.size).toBe(2)
    expect([...g.queryPoint(5e5, 5e5)]).toEqual(['huge'])
    expect(g.queryPoint(5, 5).has('small')).toBe(true)
  })

  it('极大范围查询返回全部对象（缩放很远时）', () => {
    const g = new SpatialGrid(100)
    for (let i = 0; i < 50; i++) g.insert(i, { minX: i * 1000, minY: 0, maxX: i * 1000 + 10, maxY: 10 })
    expect(g.query(-1e7, -1e7, 1e7, 1e7).size).toBe(50)
  })

  it('格子边界：恰好落在格线上的点能查到两侧对象；半径查询', () => {
    const g = new SpatialGrid(100)
    g.insert('L', { minX: 50, minY: 50, maxX: 99, maxY: 99 })
    g.insert('R', { minX: 100, minY: 50, maxX: 150, maxY: 99 })
    expect(g.queryPoint(100, 60).has('R')).toBe(true)
    expect(g.queryPoint(100, 60, 2).has('L')).toBe(true)
    expect(g.queryPoint(300, 300, 10).size).toBe(0)
  })

  it('视口裁剪：只返回视口附近的元件与连线', () => {
    const a = comp('AND', 'a', 0, 0)
    const b = comp('AND', 'b', 5000, 5000)
    const scene = buildScene([a, b], [{ id: 'w', from: { componentId: 'a', port: 0 }, to: { componentId: 'b', port: 0 }, points: [] }])
    const v = visibleSets(scene, -100, -100, 500, 500)
    expect(v.comps.has(a)).toBe(true)
    expect(v.comps.has(b)).toBe(false)
    expect(v.wires.size).toBe(1)
  })
})

describe('快捷键映射', () => {
  const k = (key, mods = {}) => ({ key, ...mods })
  it('Ctrl/Meta 组合：C/V/Z/Shift+Z/Y；大小写一致', () => {
    expect(resolveShortcut(k('C', { ctrlKey: true }))).toBe('copy')
    expect(resolveShortcut(k('v', { metaKey: true }))).toBe('paste')
    expect(resolveShortcut(k('z', { metaKey: true }))).toBe('undo')
    expect(resolveShortcut(k('z', { metaKey: true, shiftKey: true }))).toBe('redo')
    expect(resolveShortcut(k('Z', { ctrlKey: true, shiftKey: true }))).toBe('redo')
    expect(resolveShortcut(k('Y', { ctrlKey: true }))).toBe('redo')
  })
  it('Ctrl+Alt 组合与未知 Ctrl 组合不触发任何动作（避免与系统/输入法快捷键冲突）', () => {
    expect(resolveShortcut(k('v', { ctrlKey: true, altKey: true }))).toBe(null)
    expect(resolveShortcut(k('s', { ctrlKey: true }))).toBe(null)
    expect(resolveShortcut(k('Delete', { ctrlKey: true }))).toBe(null)
    expect(resolveShortcut(k(' ', { altKey: true, code: 'Space' }))).toBe(null)
  })
  it('无修饰键：Backspace 删除，空格（key 或 code）切换仿真，其它键忽略', () => {
    expect(resolveShortcut(k('Backspace'))).toBe('delete')
    expect(resolveShortcut({ key: 'Spacebar', code: 'Space' })).toBe('toggleSim')
    expect(resolveShortcut(k('x'))).toBe(null)
    expect(resolveShortcut(k('Shift'))).toBe(null)
    expect(resolveShortcut({})).toBe(null)
  })
  it('需要 preventDefault 的动作（粘贴/撤销/空格等），翻转/旋转不阻止默认行为', () => {
    for (const a of ['copy', 'paste', 'undo', 'redo', 'toggleSim']) expect(PREVENT_DEFAULT_ACTIONS.has(a)).toBe(true)
    expect(PREVENT_DEFAULT_ACTIONS.has('flipY')).toBe(false)
  })
  it('modalOpen 屏蔽所有快捷键（含 Ctrl+V/Ctrl+Z）；无 target 时不屏蔽；TEXTAREA 屏蔽', () => {
    expect(shouldIgnoreKeyEvent(k('v', { ctrlKey: true, target: { tagName: 'CANVAS' } }), true)).toBe(true)
    expect(shouldIgnoreKeyEvent(k('z', { ctrlKey: true }), true)).toBe(true)
    expect(shouldIgnoreKeyEvent(k('z', { ctrlKey: true }), false)).toBe(false)
    expect(shouldIgnoreKeyEvent({ key: 'a', target: { tagName: 'TEXTAREA' } })).toBe(true)
    expect(shouldIgnoreKeyEvent({ key: 'a', target: { tagName: 'DIV', contentEditable: 'true' } })).toBe(true)
  })
})

function makeHarness() {
  const circuit = useCircuit()
  const d = {
    circuit,
    tool: createToolState(),
    hover: { comp: null, port: null, wire: null, node: null },
    vp: { screenToWorld: (x, y) => ({ x, y }), panBy: vi.fn(), zoomAt: vi.fn() },
    getScene: () => buildScene(toRaw(circuit.components.value), toRaw(circuit.wires.value)),
    invalidate: vi.fn(), setCursor: vi.fn(), saveHistory: vi.fn(), simulate: vi.fn(), emit: vi.fn(),
    getDef: (t) => COMPONENT_TYPES[t],
    probeMode: () => false, hideContextMenu: vi.fn(), openTextEditor: vi.fn()
  }
  return { circuit, d, pc: createPointerController(d) }
}

describe('双击打开属性面板（1.7）', () => {
  it('LED（有 props、无专用面板）双击发出 open-properties', () => {
    const h = makeHarness()
    const led = h.circuit.addComponent('LED', 0, 0)
    h.pc.onDblClick({ clientX: 30, clientY: 30 })
    expect(h.d.emit).toHaveBeenCalledWith('open-properties', led)
  })
  it('有专用面板的元件仍打开专用面板；没有 props 的元件不发事件', () => {
    const h = makeHarness()
    const clk = h.circuit.addComponent('CLOCK', 0, 0)
    h.pc.onDblClick({ clientX: 30, clientY: 30 })
    expect(h.d.emit).toHaveBeenCalledWith(DBLCLICK_EMITS.CLOCK, clk)
    const plain = Object.keys(COMPONENT_TYPES).find(t => {
      const def = COMPONENT_TYPES[t]
      return !DBLCLICK_EMITS[t] && t !== 'TEXT' && !def.isCustom && (!def.props || !Object.keys(def.props).length)
    })
    expect(plain).toBeTruthy()
    const h2 = makeHarness()
    h2.circuit.addComponent(plain, 0, 0)
    h2.pc.onDblClick({ clientX: 25, clientY: 25 })
    expect(h2.d.emit).not.toHaveBeenCalled()
  })
})

describe('LED_BAR8 颜色属性', () => {
  beforeAll(() => {
    if (typeof globalThis.Path2D === 'undefined') {
      globalThis.Path2D = class { moveTo() {} arc() {} lineTo() {} rect() {} closePath() {} }
    }
  })
  function recordFills(c) {
    const fills = []
    const state = {}
    const ctx = new Proxy({
      fill: () => { fills.push(state.fillStyle) },
      measureText: (t) => ({ width: String(t).length * 6 })
    }, {
      get(t, key) { return key in t ? t[key] : key in state ? state[key] : () => {} },
      set(_t, key, v) { state[key] = v; return true }
    })
    const def = COMPONENT_TYPES.LED_BAR8
    const layout = getPortLayout(c, def)
    drawLedBar(ctx, c, { w: layout.width, h: layout.height, def, layout }, { far: false, t: createTextTools(ctx) })
    return fills
  }
  it('颜色名（enum 默认值）被解析为对应颜色，而不是一律红色', () => {
    const c = comp('LED_BAR8', 'b', 0, 0, { props: { color: 'green' } })
    c.inputs[0].value = 1
    expect(recordFills(c)).toContain(LED_COLORS.green)
    expect(resolveLedColor(c)).toBe(LED_COLORS.green)
  })
  it('#RRGGBB 直接使用；缺省红色', () => {
    const c = comp('LED_BAR8', 'b', 0, 0, { props: { color: '#123456' } })
    c.inputs[3].value = 1
    expect(recordFills(c)).toContain('#123456')
    const d = comp('LED_BAR8', 'b2', 0, 0)
    d.inputs[0].value = 1
    expect(recordFills(d)).toContain(LED_COLORS.red)
  })
})
