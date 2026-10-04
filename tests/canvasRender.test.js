// 渲染冒烟测试：用记录调用的假 2D 上下文跑完整渲染流程，覆盖所有元件类型（node 环境，无 DOM）
import { describe, it, expect, beforeAll } from 'vitest'
import { COMPONENT_TYPES } from '../src/constants/componentTypes'
import { buildScene } from '../src/canvas/scene/sceneIndex.js'
import { renderFrame } from '../src/canvas/render/renderer.js'
import { createTextTools } from '../src/canvas/render/primitives.js'
import { createWireFx } from '../src/canvas/wireFx.js'
import { COMPONENT_RENDERERS } from '../src/canvas/render/components/index.js'
import { getWireType } from '../src/canvas/render/wireRenderer.js'
import { seg7Lit } from '../src/canvas/render/components/displays.js'
import { resolveLedColor } from '../src/canvas/render/components/basic.js'

class FakePath2D {
  constructor() { this.ops = 0 }
  moveTo() { this.ops++ } lineTo() { this.ops++ } arc() { this.ops++ } rect() { this.ops++ }
  quadraticCurveTo() { this.ops++ } closePath() {} roundRect() { this.ops++ }
}

function makeCtx() {
  const calls = { fill: 0, stroke: 0, fillText: 0, shadowBlurSet: 0, fontSet: 0 }
  const state = { font: '10px sans-serif', textAlign: 'start', textBaseline: 'alphabetic' }
  const target = {
    calls,
    measureText: (t) => ({ width: String(t).length * 6 }),
    createLinearGradient: () => ({ addColorStop() {} }),
    fill: () => { calls.fill++ },
    stroke: () => { calls.stroke++ },
    fillText: () => { calls.fillText++ }
  }
  return new Proxy(target, {
    get(t, k) {
      if (k in t) return t[k]
      if (k in state) return state[k]
      return () => {}
    },
    set(t, k, v) {
      if (k === 'shadowBlur' && v > 0) calls.shadowBlurSet++
      if (k === 'font') calls.fontSet++
      state[k] = v
      return true
    }
  })
}

beforeAll(() => {
  if (typeof globalThis.Path2D === 'undefined') globalThis.Path2D = FakePath2D
})

function makeComp(type, i, over = {}) {
  const def = COMPONENT_TYPES[type]
  return {
    id: `c${i}`, type, x: (i % 10) * 200, y: Math.floor(i / 10) * 300,
    width: def.width, height: def.height,
    inputs: Array.from({ length: def.inputs }, (_, k) => ({ value: k % 2 })),
    outputs: Array.from({ length: def.outputs }, (_, k) => ({ value: (k + 1) % 2 })),
    state: def.state !== undefined ? JSON.parse(JSON.stringify(def.state)) : 0,
    text: def.text,
    ...over
  }
}

function makeRc(scene, ctx, over = {}) {
  return {
    ctx, t: createTextTools(ctx), scene,
    view: { x: 0, y: 0, zoom: 1, cssW: 4000, cssH: 4000, pixelW: 4000, pixelH: 4000, minX: -100, minY: -100, maxX: 4000, maxY: 4000 },
    viewMatrix: [1, 0, 0, 1, 0, 0],
    time: 1000, zoomLevel: 'normal', far: false, motion: true,
    sel: { comps: new Set(), wires: new Set() },
    hover: { comp: null, port: null, wire: null, node: null },
    probeMode: false, editingWire: null, dragNode: null, dragging: false, wiring: null, selectionRect: null,
    fx: createWireFx(), local: { segGlow: new WeakMap() }, animate: false,
    ...over
  }
}

const TYPES = Object.keys(COMPONENT_TYPES)

describe('Canvas 渲染冒烟', () => {
  it('所有元件类型（含旋转/翻转/选中/悬停）都能绘制且不抛异常', () => {
    const comps = TYPES.map((t, i) => makeComp(t, i, { rotation: (i % 4) * 90, flippedX: i % 3 === 0 }))
    // 特殊状态
    const kp = comps.find(c => c.type === 'KEYPAD_4x4')
    kp.state = { pressed: [[true, false, false, false], [false, false, false, false], [false, false, false, false], [false, false, false, true]] }
    comps.find(c => c.type === 'LCD1602').lcdBuffer = ['HELLO           ', 'WORLD           ']
    comps.find(c => c.type === 'LED').props = { color: 'green' }
    comps.find(c => c.type === 'AND').label = 'U1'
    const wires = [
      { id: 'w1', from: { componentId: 'c0', port: 0 }, to: { componentId: 'c1', port: 0 }, points: [{ x: 120, y: 200 }], value: 1, signal: '1' },
      { id: 'w2', from: { componentId: 'c0', port: 0 }, to: { componentId: 'c2', port: 1 }, points: [], value: 0, signal: 'Z' },
      { id: 'w3', from: { componentId: 'c0', port: 0 }, to: { componentId: 'c3', port: 0 }, points: [{ x: 300, y: 50 }], value: 0, signal: 'X' },
      { id: 'w4', from: { componentId: 'c0', port: 0 }, to: { componentId: 'c4', port: 0 }, points: [], value: 1, startPointRef: { wireId: 'w1', pointIndex: 0 } }
    ]
    const scene = buildScene(comps, wires)
    const ctx = makeCtx()
    const rc = makeRc(scene, ctx, {
      sel: { comps: new Set([comps[5], comps[40]]), wires: new Set([wires[0]]) },
      hover: { comp: comps[7], port: { component: comps[7], portIndex: 0, isOutput: true }, wire: wires[0], node: { wireId: 'w1', pointIndex: 0 } },
      probeMode: true,
      editingWire: wires[0],
      dragNode: { wire: wires[0], index: 0 },
      dragging: true,
      selectionRect: { x1: 0, y1: 0, x2: 100, y2: 100 },
      wiring: { from: { x: 0, y: 0 }, points: [{ x: 40, y: 0 }], end: { x: 60, y: 60 }, target: { valid: true, invalid: false, pos: { x: 60, y: 60 } } }
    })
    rc.fx.transitions.set('w1', { time: 900, toVal: 1 })
    rc.fx.histories.set('w1', [0, 1, 1, 0, 1])
    const animate = renderFrame(rc)
    expect(animate).toBe(true)
    expect(ctx.calls.fill).toBeGreaterThan(100)
    expect(ctx.calls.fillText).toBeGreaterThan(50)
    // 不再使用 shadowBlur
    expect(ctx.calls.shadowBlurSet).toBe(0)
  })

  it('远景缩放时也能绘制，且空闲（非运行、无跳变）时不请求动画', () => {
    const comps = TYPES.map((t, i) => makeComp(t, i))
    const wires = [{ id: 'w1', from: { componentId: 'c0', port: 0 }, to: { componentId: 'c1', port: 0 }, points: [], value: 1 }]
    const scene = buildScene(comps, wires)
    const ctx = makeCtx()
    const rc = makeRc(scene, ctx, { far: true, zoomLevel: 'far', motion: false })
    expect(renderFrame(rc)).toBe(false)
    const rc2 = makeRc(scene, makeCtx(), { motion: false })
    expect(renderFrame(rc2)).toBe(false)
  })

  it('视口裁剪：视口外元件不绘制', () => {
    const comps = [makeComp('AND', 0, { x: 0, y: 0 }), makeComp('AND', 1, { x: 100000, y: 100000 })]
    const scene = buildScene(comps, [])
    const ctx = makeCtx()
    const rc = makeRc(scene, ctx, { view: { x: 0, y: 0, zoom: 1, pixelW: 800, pixelH: 600, minX: -10, minY: -10, maxX: 800, maxY: 600 } })
    renderFrame(rc)
    const n1 = ctx.calls.fillText
    const ctx2 = makeCtx()
    renderFrame(makeRc(buildScene([comps[0]], []), ctx2, { view: rc.view }))
    expect(n1).toBe(ctx2.calls.fillText)
  })

  it('渲染不修改元件状态（DIP 开关、LCD、数码管）', () => {
    const dip = makeComp('DIPSW4', 0, { state: 0 })
    const lcd = makeComp('LCD1602', 1)
    lcd.inputs[1].value = 1
    lcd.lcdLastE = 0
    const seg = makeComp('SEGDISPLAY1', 2)
    const before = JSON.stringify([dip, lcd, seg])
    const scene = buildScene([dip, lcd, seg], [])
    renderFrame(makeRc(scene, makeCtx()))
    renderFrame(makeRc(scene, makeCtx(), { time: 2000 }))
    expect(JSON.stringify([dip, lcd, seg])).toBe(before)
  })

  it('注册表覆盖所有带专属图形的类型', () => {
    for (const t of ['CPU', 'ROM256', 'KEYPAD_4x4', 'LCD1602', 'SEG7CA', 'BCD7SEG', 'DIPSW4', 'ROM32K', 'SRAM32K']) {
      expect(COMPONENT_RENDERERS[t], t).toBeTruthy()
    }
  })
})

describe('连线与元件着色规则', () => {
  it('getWireType 优先使用 def.clockPins，缺省按 CLK 标签', () => {
    const comps = [makeComp('SWITCH', 0), makeComp('DFF', 1), makeComp('RING4', 2), makeComp('CLOCK', 3), makeComp('AND', 4)]
    const wires = [
      { id: 'a', from: { componentId: 'c0', port: 0 }, to: { componentId: 'c1', port: 1 } },
      { id: 'b', from: { componentId: 'c0', port: 0 }, to: { componentId: 'c2', port: 0 } },
      { id: 'c', from: { componentId: 'c0', port: 0 }, to: { componentId: 'c2', port: 1 } },
      { id: 'd', from: { componentId: 'c3', port: 0 }, to: { componentId: 'c4', port: 0 } }
    ]
    const scene = buildScene(comps, wires)
    const ringDef = scene.defOf('RING4')
    const expectRing = Array.isArray(ringDef.clockPins) ? (ringDef.clockPins.includes(0) ? 'control' : 'data') : 'control'
    expect(getWireType(scene, wires[0])).toBe('control')
    expect(getWireType(scene, wires[1])).toBe(expectRing)
    expect(getWireType(scene, wires[3])).toBe('clock')
    // 自定义 clockPins
    const scene2 = buildScene(comps, wires, { getDef: (t) => t === 'AND' ? { ...COMPONENT_TYPES.AND, clockPins: [0] } : COMPONENT_TYPES[t] })
    expect(getWireType(scene2, { from: { componentId: 'c0', port: 0 }, to: { componentId: 'c4', port: 0 } })).toBe('control')
  })

  it('SEG7CA：悬空（Z 或未接线）段熄灭，接 0 点亮', () => {
    const c = makeComp('SEG7CA', 0)
    c.inputs.forEach(p => { p.value = 0 })
    c.inputs[0].signal = 'Z'
    c.inputs[1].signal = '0'
    const scene = buildScene([c], [])
    expect(seg7Lit(c, 0, scene)).toBe(0)
    expect(seg7Lit(c, 1, scene)).toBe(1)
    // 无 signal 字段且未接线 → 熄灭
    expect(seg7Lit(c, 2, scene)).toBe(0)
  })

  it('LED 颜色读取 comp.props.color，默认红色', () => {
    expect(resolveLedColor({})).toMatch(/^#ff/i)
    expect(resolveLedColor({ props: { color: '#123456' } })).toBe('#123456')
    expect(resolveLedColor({ props: { color: 'blue' } })).not.toBe(resolveLedColor({}))
  })
})
