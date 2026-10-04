// 连线几何：路径构造、点到线段距离、矩形相交、L 型路由（纯函数）

import { GRID_SIZE } from '../theme.js'

export function snapToGrid(x, y, grid = GRID_SIZE) {
  return { x: Math.round(x / grid) * grid, y: Math.round(y / grid) * grid }
}

/** 点在线段上的投影参数 t∈[0,1] */
export function projectParam(px, py, x1, y1, x2, y2) {
  const C = x2 - x1, D = y2 - y1
  const lenSq = C * C + D * D
  if (lenSq === 0) return 0
  const t = ((px - x1) * C + (py - y1) * D) / lenSq
  return t < 0 ? 0 : t > 1 ? 1 : t
}

export function distToSeg(px, py, x1, y1, x2, y2) {
  const t = projectParam(px, py, x1, y1, x2, y2)
  const xx = x1 + t * (x2 - x1)
  const yy = y1 + t * (y2 - y1)
  return Math.hypot(px - xx, py - yy)
}

export function pointInRect(px, py, minX, minY, maxX, maxY) {
  return px >= minX && px <= maxX && py >= minY && py <= maxY
}

export function lineIntersectsLine(a1, a2, b1, b2) {
  const denom = (b2.y - b1.y) * (a2.x - a1.x) - (b2.x - b1.x) * (a2.y - a1.y)
  if (Math.abs(denom) < 1e-5) return false
  const ua = ((b2.x - b1.x) * (a1.y - b1.y) - (b2.y - b1.y) * (a1.x - b1.x)) / denom
  const ub = ((a2.x - a1.x) * (a1.y - b1.y) - (a2.y - a1.y) * (a1.x - b1.x)) / denom
  return ua >= 0 && ua <= 1 && ub >= 0 && ub <= 1
}

export function lineIntersectsRect(p1, p2, minX, minY, maxX, maxY) {
  if (pointInRect(p1.x, p1.y, minX, minY, maxX, maxY)) return true
  if (pointInRect(p2.x, p2.y, minX, minY, maxX, maxY)) return true
  const tl = { x: minX, y: minY }, tr = { x: maxX, y: minY }
  const br = { x: maxX, y: maxY }, bl = { x: minX, y: maxY }
  return lineIntersectsLine(p1, p2, tl, tr) || lineIntersectsLine(p1, p2, tr, br) ||
    lineIntersectsLine(p1, p2, br, bl) || lineIntersectsLine(p1, p2, bl, tl)
}

export function polylineIntersectsRect(points, minX, minY, maxX, maxY) {
  for (let i = 0; i < points.length - 1; i++) {
    if (lineIntersectsRect(points[i], points[i + 1], minX, minY, maxX, maxY)) return true
  }
  return false
}

/** 折线包围盒 */
export function polylineAABB(points) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const p of points) {
    if (p.x < minX) minX = p.x
    if (p.y < minY) minY = p.y
    if (p.x > maxX) maxX = p.x
    if (p.y > maxY) maxY = p.y
  }
  return { minX, minY, maxX, maxY }
}

/**
 * 无手动折点时的 L 型路由：返回中间折点数组（可能为空）
 * 横向距离更大时先水平后垂直，否则先垂直后水平
 */
export function lRoute(from, to) {
  if (from.x === to.x || from.y === to.y) return []
  const dx = Math.abs(to.x - from.x)
  const dy = Math.abs(to.y - from.y)
  return dx > dy ? [{ x: to.x, y: from.y }] : [{ x: from.x, y: to.y }]
}

/**
 * 在 path（Path2D 或 CanvasRenderingContext2D）上追加带圆角折弯的路径
 * 不调用 beginPath，调用方负责
 */
export function appendRoundedPath(path, points, radius = 12) {
  if (points.length < 2) return
  path.moveTo(points[0].x, points[0].y)
  if (points.length === 2 || radius <= 0) {
    for (let i = 1; i < points.length; i++) path.lineTo(points[i].x, points[i].y)
    return
  }
  for (let i = 1; i < points.length - 1; i++) {
    const p0 = points[i - 1], p1 = points[i], p2 = points[i + 1]
    const dx1 = p1.x - p0.x, dy1 = p1.y - p0.y
    const dx2 = p2.x - p1.x, dy2 = p2.y - p1.y
    const len1 = Math.hypot(dx1, dy1)
    const len2 = Math.hypot(dx2, dy2)
    if (len1 === 0 || len2 === 0) { path.lineTo(p1.x, p1.y); continue }
    const r = Math.min(radius, len1 / 2, len2 / 2)
    path.lineTo(p1.x - (dx1 / len1) * r, p1.y - (dy1 / len1) * r)
    path.quadraticCurveTo(p1.x, p1.y, p1.x + (dx2 / len2) * r, p1.y + (dy2 / len2) * r)
  }
  const last = points[points.length - 1]
  path.lineTo(last.x, last.y)
}

/** 折线总长与按比例取点（跳变光波） */
export function pointAlong(points, progress) {
  let total = 0
  const lens = []
  for (let i = 0; i < points.length - 1; i++) {
    const l = Math.hypot(points[i + 1].x - points[i].x, points[i + 1].y - points[i].y)
    lens.push(l)
    total += l
  }
  const target = total * progress
  let acc = 0
  for (let i = 0; i < lens.length; i++) {
    if (acc + lens[i] >= target && lens[i] > 0) {
      const t = (target - acc) / lens[i]
      return {
        x: points[i].x + (points[i + 1].x - points[i].x) * t,
        y: points[i].y + (points[i + 1].y - points[i].y) * t
      }
    }
    acc += lens[i]
  }
  return { x: points[points.length - 1].x, y: points[points.length - 1].y }
}

/** 线段上最近点（未吸附） */
export function closestOnPolyline(points, x, y) {
  let best = null
  for (let i = 0; i < points.length - 1; i++) {
    const p1 = points[i], p2 = points[i + 1]
    const d = distToSeg(x, y, p1.x, p1.y, p2.x, p2.y)
    if (!best || d < best.dist) {
      const t = projectParam(x, y, p1.x, p1.y, p2.x, p2.y)
      best = { dist: d, segmentIndex: i, x: p1.x + t * (p2.x - p1.x), y: p1.y + t * (p2.y - p1.y) }
    }
  }
  return best
}
