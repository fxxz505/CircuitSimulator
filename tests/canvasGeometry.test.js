// 几何与命中测试纯函数：transform / wirePath / spatialGrid / sceneIndex / hitTest
import { describe, it, expect } from 'vitest'
import { COMPONENT_TYPES } from '../src/constants/componentTypes'
import {
  getComponentMatrix, apply, invert, multiply, transformedAABB, localToWorld, worldToLocal, hasTransform
} from '../src/canvas/geometry/transform.js'
import {
  snapToGrid, distToSeg, lineIntersectsRect, lRoute, appendRoundedPath, pointAlong, closestOnPolyline, polylineAABB
} from '../src/canvas/geometry/wirePath.js'
import { getInputPortPos, getOutputPortPos, getComponentSize } from '../src/canvas/geometry/portLayout.js'
import { SpatialGrid } from '../src/canvas/scene/spatialGrid.js'
import { buildScene, isInputConnected, isOutputConnected } from '../src/canvas/scene/sceneIndex.js'
import {
  findComponentAt, findPortAt, findWireAt, findWireSegmentAt, findWirePointAt, findWireNodeAt, boxSelect, samePort, toLocal
} from '../src/canvas/scene/hitTest.js'
import { gridLines } from '../src/canvas/render/gridLayer.js'

function comp(type, id, x, y, over = {}) {
  const def = COMPONENT_TYPES[type]
  return {
    id, type, x, y, width: def.width, height: def.height,
    inputs: Array.from({ length: def.inputs }, () => ({ value: 0 })),
    outputs: Array.from({ length: def.outputs }, () => ({ value: 0 })),
    ...over
  }
}

describe('transform', () => {
  it('无变换时为平移矩阵', () => {
    const m = getComponentMatrix({ x: 10, y: 20 }, 80, 60)
    expect(apply(m, 0, 0)).toEqual({ x: 10, y: 20 })
    expect(hasTransform({ rotation: 360 })).toBe(false)
  })
  it('旋转 90° 与 canvas ctx.rotate 同向（顺时针）', () => {
    const m = getComponentMatrix({ x: 0, y: 0, rotation: 90 }, 80, 60)
    const a = apply(m, 0, 0), b = apply(m, 80, 0)
    // 局部 +x 方向旋转后指向屏幕 +y
    expect(b.x - a.x).toBeCloseTo(0)
    expect(b.y - a.y).toBeCloseTo(80)
  })
  it('逆矩阵往返', () => {
    const c = { x: 37, y: -12, rotation: 270, flippedX: true }
    const w = localToWorld(c, 80, 60, 13, 47)
    const l = worldToLocal(c, 80, 60, w.x, w.y)
    expect(l.x).toBeCloseTo(13)
    expect(l.y).toBeCloseTo(47)
    const m = getComponentMatrix(c, 80, 60)
    const id = multiply(m, invert(m))
    expect(id[0]).toBeCloseTo(1); expect(id[3]).toBeCloseTo(1); expect(id[4]).toBeCloseTo(0)
  })
  it('翻转在中心进行，包围盒不变', () => {
    const m = getComponentMatrix({ x: 100, y: 100, flippedX: true, flippedY: true }, 80, 60)
    expect(transformedAABB(m, 80, 60)).toEqual({ minX: 100, minY: 100, maxX: 180, maxY: 160 })
  })
  it('端口坐标在旋转后与绘制矩阵一致', () => {
    const c = comp('MUX4', 'm', 200, 100, { rotation: 90 })
    const size = getComponentSize(c)
    const m = getComponentMatrix(c, size.width, size.height)
    const p = getOutputPortPos(c, 0)
    const local = apply(invert(m), p.x, p.y)
    expect(local.x).toBeCloseTo(size.width)
  })
})

describe('wirePath', () => {
  it('snap / distToSeg / lRoute', () => {
    expect(snapToGrid(29, 31)).toEqual({ x: 20, y: 40 })
    expect(distToSeg(5, 5, 0, 0, 10, 0)).toBe(5)
    expect(distToSeg(-3, 4, 0, 0, 10, 0)).toBe(5)
    expect(lRoute({ x: 0, y: 0 }, { x: 100, y: 20 })).toEqual([{ x: 100, y: 0 }])
    expect(lRoute({ x: 0, y: 0 }, { x: 20, y: 100 })).toEqual([{ x: 0, y: 100 }])
    expect(lRoute({ x: 0, y: 0 }, { x: 0, y: 100 })).toEqual([])
  })
  it('线段与矩形相交', () => {
    expect(lineIntersectsRect({ x: -10, y: 5 }, { x: 20, y: 5 }, 0, 0, 10, 10)).toBe(true)
    expect(lineIntersectsRect({ x: -10, y: 50 }, { x: 20, y: 50 }, 0, 0, 10, 10)).toBe(false)
  })
  it('圆角路径、取点、最近点', () => {
    const ops = []
    const fake = { moveTo: (x, y) => ops.push(['m', x, y]), lineTo: (x, y) => ops.push(['l', x, y]), quadraticCurveTo: () => ops.push(['q']) }
    appendRoundedPath(fake, [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }])
    expect(ops[0]).toEqual(['m', 0, 0])
    expect(ops.some(o => o[0] === 'q')).toBe(true)
    expect(pointAlong([{ x: 0, y: 0 }, { x: 100, y: 0 }], 0.5)).toEqual({ x: 50, y: 0 })
    const hit = closestOnPolyline([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }], 98, 50)
    expect(hit.segmentIndex).toBe(1)
    expect(polylineAABB([{ x: 3, y: 9 }, { x: -1, y: 2 }])).toEqual({ minX: -1, minY: 2, maxX: 3, maxY: 9 })
  })
  it('主网格对齐到 100 的整数倍', () => {
    const L = gridLines(-137, 23, 500, 500)
    expect(L.majorStartX % 100).toBe(-0)
    expect(L.majorStartX).toBe(-100)
    expect(L.majorStartY).toBe(100)
  })
})

describe('spatialGrid', () => {
  it('插入与查询（含负坐标、跨格对象、去重）', () => {
    const g = new SpatialGrid(100)
    const a = { n: 'a' }, b = { n: 'b' }, c = { n: 'c' }
    g.insert(a, { minX: -50, minY: -50, maxX: -10, maxY: -10 })
    g.insert(b, { minX: 50, minY: 50, maxX: 350, maxY: 80 })
    g.insert(c, { minX: 1000, minY: 1000, maxX: 1010, maxY: 1010 })
    expect([...g.queryPoint(-20, -20)]).toEqual([a])
    expect([...g.query(0, 0, 400, 100)]).toContain(b)
    expect([...g.query(0, 0, 400, 100)].filter(x => x === b).length).toBe(1)
    expect(g.queryPoint(1005, 1005).has(c)).toBe(true)
    expect(g.queryPoint(500, 500).size).toBe(0)
  })
})

describe('sceneIndex + hitTest', () => {
  const sw = comp('SWITCH', 's', 0, 0)
  const and = comp('AND', 'a', 200, 0)
  const led = comp('LED', 'l', 400, 0, { rotation: 90 })
  const wires = [
    { id: 'w1', from: { componentId: 's', port: 0 }, to: { componentId: 'a', port: 0 }, points: [{ x: 120, y: 30 }] },
    { id: 'w2', from: { componentId: 'a', port: 0 }, to: { componentId: 'l', port: 0 }, points: [] },
    { id: 'w3', from: { componentId: 's', port: 0 }, to: { componentId: 'a', port: 1 }, points: [], startPointRef: { wireId: 'w1', pointIndex: 0 } }
  ]
  const scene = buildScene([sw, and, led], wires)

  it('索引：compById / 连接集合 / 分支', () => {
    expect(scene.compById.get('a')).toBe(and)
    expect(isInputConnected(scene, 'a', 0)).toBe(true)
    expect(isInputConnected(scene, 'a', 1)).toBe(true)
    expect(isOutputConnected(scene, 'a', 0)).toBe(true)
    expect(scene.branchAt.has('w1:0')).toBe(true)
    expect(scene.branchesOf.get('w1')).toEqual([wires[2]])
    // 分支线起点 = 源线折点
    expect(scene.wirePts.get(wires[2])[0]).toEqual({ x: 120, y: 30 })
  })

  it('findComponentAt 考虑旋转', () => {
    const size = getComponentSize(led)
    // LED 旋转 90°：世界坐标包围盒与未旋转时不同
    const bb = scene.geom.get(led).aabb
    expect(bb.maxX - bb.minX).toBeCloseTo(size.height)
    const cx = (bb.minX + bb.maxX) / 2, cy = (bb.minY + bb.maxY) / 2
    expect(findComponentAt(scene, cx, cy)).toBe(led)
    expect(findComponentAt(scene, 1000, 1000)).toBe(null)
    const lp = toLocal(scene, led, cx, cy)
    expect(lp.x).toBeCloseTo(size.width / 2, 0)
  })

  it('findPortAt 返回最近端口（旋转后坐标）', () => {
    const p = getInputPortPos(led, 0)
    const hit = findPortAt(scene, p.x + 2, p.y + 1, 10)
    expect(hit).toEqual({ component: led, portIndex: 0, isOutput: false })
    const o = getOutputPortPos(and, 0)
    expect(samePort(findPortAt(scene, o.x, o.y, 10), { component: and, portIndex: 0, isOutput: true })).toBe(true)
  })

  it('连线命中：线、段、折点、节点', () => {
    const pts = scene.wirePts.get(wires[1])
    const mid = { x: (pts[0].x + pts[pts.length - 1].x) / 2, y: (pts[0].y + pts[pts.length - 1].y) / 2 }
    expect(findWireAt(scene, mid.x, mid.y)).toBe(wires[1])
    const seg = findWireSegmentAt(scene, mid.x, mid.y)
    expect(seg.wire).toBe(wires[1])
    expect(seg.position.x % 20).toBe(0)
    expect(findWirePointAt(scene, 121, 31).pointIndex).toBe(0)
    expect(findWireNodeAt(scene, 121, 31)).toEqual({ wireId: 'w1', pointIndex: 0, x: 120, y: 30 })
  })

  it('框选', () => {
    const r = boxSelect(scene, -10, -10, 150, 100)
    expect(r.components).toContain(sw)
    expect(r.components).not.toContain(led)
    expect(r.wires).toContain(wires[0])
  })
})
