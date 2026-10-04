// 按需渲染循环 / 连线效果状态 / 视口换算
import { describe, it, expect } from 'vitest'
import { createRenderLoop } from '../src/canvas/useRenderLoop.js'
import { createWireFx, HISTORY_LEN } from '../src/canvas/wireFx.js'
import { zoomAround, zoomLevel, MIN_ZOOM, MAX_ZOOM } from '../src/canvas/useViewport.js'

function fakeRaf() {
  let id = 0
  const q = new Map()
  return {
    raf: (cb) => { q.set(++id, cb); return id },
    caf: (h) => q.delete(h),
    get size() { return q.size },
    run(t) { const cbs = [...q.values()]; q.clear(); cbs.forEach(cb => cb(t)) }
  }
}

describe('createRenderLoop', () => {
  it('空闲时零 rAF；invalidate 才绘制一次', () => {
    const r = fakeRaf()
    let n = 0
    const loop = createRenderLoop({ render: () => { n++; return false }, raf: r.raf, caf: r.caf })
    expect(r.size).toBe(0)
    loop.invalidate(); loop.invalidate()
    expect(r.size).toBe(1)
    r.run(0)
    expect(n).toBe(1)
    expect(r.size).toBe(0)
  })

  it('有动画时持续 rAF，但限制到约 30fps', () => {
    const r = fakeRaf()
    let n = 0
    const loop = createRenderLoop({ render: () => { n++; return true }, raf: r.raf, caf: r.caf })
    loop.invalidate()
    for (let t = 0; t <= 1000; t += 1000 / 60) r.run(t)
    expect(n).toBeGreaterThanOrEqual(28)
    expect(n).toBeLessThanOrEqual(32)
    loop.stop()
    expect(r.size).toBe(0)
  })

  it('动画结束后停止；beforeFrame 每帧调用', () => {
    const r = fakeRaf()
    let frames = 3, pre = 0
    const loop = createRenderLoop({ render: () => --frames > 0, beforeFrame: () => { pre++ }, raf: r.raf, caf: r.caf, animFrameMs: 0 })
    loop.invalidate()
    for (let t = 0; t < 10; t++) r.run(t * 16)
    expect(frames).toBe(0)
    expect(r.size).toBe(0)
    expect(pre).toBe(3)
    loop.requestFrame()
    r.run(500)
    expect(pre).toBe(4)
  })
})

describe('wireFx', () => {
  it('检测跳变、按拍记录历史并限长、清理已删除连线', () => {
    const fx = createWireFx()
    const w = { id: 'w1', value: 0 }
    const z = { id: 'w2', value: 0, signal: 'Z' }
    fx.detectTransitions([w, z], 0)
    expect(fx.transitions.size).toBe(0)
    w.value = 1
    z.signal = '1'; z.value = 1
    expect(fx.detectTransitions([w, z], 100)).toBe(2)
    expect(fx.transitions.get('w1').time).toBe(100)
    for (let i = 0; i < 50; i++) fx.recordTick([w])
    expect(fx.histories.get('w1').length).toBe(HISTORY_LEN)
    fx.prune(new Map([['w2', z]]))
    expect(fx.histories.has('w1')).toBe(false)
    expect(fx.transitions.has('w1')).toBe(false)
  })
})

describe('viewport', () => {
  it('以鼠标点为中心缩放，鼠标下的世界坐标不变', () => {
    const vp = { x: 100, y: 50, zoom: 1 }
    const sx = 400, sy = 300
    const before = { x: (sx - vp.x) / vp.zoom, y: (sy - vp.y) / vp.zoom }
    const v = zoomAround(vp, sx, sy, 1.5)
    const after = { x: (sx - v.x) / v.zoom, y: (sy - v.y) / v.zoom }
    expect(after.x).toBeCloseTo(before.x)
    expect(after.y).toBeCloseTo(before.y)
    expect(zoomAround({ x: 0, y: 0, zoom: 1 }, 0, 0, 100).zoom).toBe(MAX_ZOOM)
    expect(zoomAround({ x: 0, y: 0, zoom: 1 }, 0, 0, 0.001).zoom).toBe(MIN_ZOOM)
    expect(zoomLevel(0.4)).toBe('far')
    expect(zoomLevel(1)).toBe('normal')
  })
})
