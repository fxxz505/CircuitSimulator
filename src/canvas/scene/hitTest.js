// 命中测试：全部基于场景索引 + 空间网格，考虑元件旋转/翻转（纯函数）

import { apply } from '../geometry/transform.js'
import { distToSeg, projectParam, snapToGrid, polylineIntersectsRect } from '../geometry/wirePath.js'

/** 世界坐标点 → 元件局部坐标 */
export function toLocal(scene, comp, x, y) {
  const g = scene.geom.get(comp)
  if (!g) return { x, y }
  return apply(g.inv, x, y)
}

/** 最上层（数组靠后）的、包含该点的元件；margin 为外扩容差 */
export function findComponentAt(scene, x, y, margin = 5) {
  let best = null
  let bestOrder = -1
  for (const c of scene.compGrid.queryPoint(x, y, margin)) {
    const g = scene.geom.get(c)
    if (!g) continue
    const p = apply(g.inv, x, y)
    if (p.x >= -margin && p.x <= g.w + margin && p.y >= -margin && p.y <= g.h + margin) {
      const o = scene.compOrder.get(c)
      if (o > bestOrder) { bestOrder = o; best = c }
    }
  }
  return best
}

/** 距离最近的端口 { component, portIndex, isOutput } */
export function findPortAt(scene, x, y, radius) {
  let best = null
  let bestDist = Infinity
  for (const c of scene.compGrid.queryPoint(x, y, radius)) {
    const g = scene.geom.get(c)
    if (!g) continue
    for (let i = 0; i < g.inPos.length; i++) {
      const p = g.inPos[i]
      const d = Math.hypot(x - p.x, y - p.y)
      if (d < radius && d < bestDist) { bestDist = d; best = { component: c, portIndex: i, isOutput: false } }
    }
    for (let i = 0; i < g.outPos.length; i++) {
      const p = g.outPos[i]
      const d = Math.hypot(x - p.x, y - p.y)
      if (d < radius && d < bestDist) { bestDist = d; best = { component: c, portIndex: i, isOutput: true } }
    }
  }
  return best
}

export function samePort(a, b) {
  if (!a || !b) return a === b
  return a.component === b.component && a.portIndex === b.portIndex && !!a.isOutput === !!b.isOutput
}

function wireCandidates(scene, x, y, r) {
  const arr = [...scene.wireGrid.queryPoint(x, y, r)]
  // 保持与数组顺序一致（与旧实现“第一个命中”的语义相同）
  arr.sort((a, b) => scene.wireOrder.get(a) - scene.wireOrder.get(b))
  return arr
}

/** 命中连线（任一段距离 < tol） */
export function findWireAt(scene, x, y, tol = 12) {
  for (const w of wireCandidates(scene, x, y, tol)) {
    const pts = scene.wirePts.get(w)
    if (!pts) continue
    for (let i = 0; i < pts.length - 1; i++) {
      if (distToSeg(x, y, pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y) < tol) return w
    }
  }
  return null
}

/** 命中连线段：返回吸附到网格的投影点 */
export function findWireSegmentAt(scene, x, y, tol = 12) {
  for (const w of wireCandidates(scene, x, y, tol)) {
    const pts = scene.wirePts.get(w)
    if (!pts) continue
    for (let i = 0; i < pts.length - 1; i++) {
      const p1 = pts[i], p2 = pts[i + 1]
      const d = distToSeg(x, y, p1.x, p1.y, p2.x, p2.y)
      if (d < tol) {
        const t = projectParam(x, y, p1.x, p1.y, p2.x, p2.y)
        return {
          type: 'wireSegment',
          wire: w,
          segmentIndex: i,
          position: snapToGrid(p1.x + t * (p2.x - p1.x), p1.y + t * (p2.y - p1.y)),
          dist: d
        }
      }
    }
  }
  return null
}

/** 命中连线中间折点（不含端点） */
export function findWirePointAt(scene, x, y, tol = 15) {
  for (const w of wireCandidates(scene, x, y, tol)) {
    const pts = w.points
    if (!pts) continue
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i]
      if (Math.hypot(x - p.x, y - p.y) < tol) {
        return { type: 'wirePoint', wire: w, pointIndex: i, position: { x: p.x, y: p.y } }
      }
    }
  }
  return null
}

/** 指定连线上命中的折点下标，-1 表示未命中 */
export function findPointIndexOnWire(wire, x, y, tol = 15) {
  const pts = wire.points || []
  for (let i = 0; i < pts.length; i++) {
    if (Math.hypot(x - pts[i].x, y - pts[i].y) < tol) return i
  }
  return -1
}

/** 节点悬停检测 { wireId, pointIndex, x, y } */
export function findWireNodeAt(scene, x, y, tol = 8) {
  const hit = findWirePointAt(scene, x, y, tol)
  if (!hit) return null
  return { wireId: hit.wire.id, pointIndex: hit.pointIndex, x: hit.position.x, y: hit.position.y }
}

/** 框选：返回与矩形相交的元件与连线 */
export function boxSelect(scene, minX, minY, maxX, maxY) {
  const components = []
  for (const c of scene.compGrid.query(minX, minY, maxX, maxY)) {
    const bb = scene.geom.get(c).aabb
    if (bb.maxX >= minX && bb.minX <= maxX && bb.maxY >= minY && bb.minY <= maxY) components.push(c)
  }
  components.sort((a, b) => scene.compOrder.get(a) - scene.compOrder.get(b))
  const wires = []
  for (const w of scene.wireGrid.query(minX, minY, maxX, maxY)) {
    const pts = scene.wirePts.get(w)
    if (pts && polylineIntersectsRect(pts, minX, minY, maxX, maxY)) wires.push(w)
  }
  wires.sort((a, b) => scene.wireOrder.get(a) - scene.wireOrder.get(b))
  return { components, wires }
}

/** 视口内可见对象（视口裁剪） */
export function visibleSets(scene, minX, minY, maxX, maxY) {
  return {
    comps: scene.compGrid.query(minX, minY, maxX, maxY),
    wires: scene.wireGrid.query(minX, minY, maxX, maxY)
  }
}
