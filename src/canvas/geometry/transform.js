// 元件局部坐标 ⇄ 世界坐标变换（渲染与命中测试共用）
// 局部坐标：以元件左上角为原点、未旋转未翻转的坐标系，范围 [0,w]×[0,h]
// 变换顺序与渲染一致：先绕元件中心翻转，再绕吸附到网格的枢轴点旋转，最后平移到 (comp.x, comp.y)
// 绕网格点旋转 90° 的整数倍可保证网格上的端口旋转后仍在网格上

import { GRID_SIZE } from '../theme.js'

/** 2×3 仿射矩阵 [a, b, c, d, e, f]，对应 x' = a*x + c*y + e, y' = b*x + d*y + f */
export const IDENTITY = Object.freeze([1, 0, 0, 1, 0, 0])

export function multiply(m1, m2) {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5]
  ]
}

export function invert(m) {
  const det = m[0] * m[3] - m[1] * m[2]
  if (!det) return [1, 0, 0, 1, 0, 0]
  const id = 1 / det
  return [
    m[3] * id,
    -m[1] * id,
    -m[2] * id,
    m[0] * id,
    (m[2] * m[5] - m[3] * m[4]) * id,
    (m[1] * m[4] - m[0] * m[5]) * id
  ]
}

export function apply(m, x, y) {
  return { x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] }
}

/** 精确的三角函数（90° 整数倍时无浮点误差） */
function trig(deg) {
  const d = ((deg % 360) + 360) % 360
  if (d === 0) return [1, 0]
  if (d === 90) return [0, 1]
  if (d === 180) return [-1, 0]
  if (d === 270) return [0, -1]
  const r = d * Math.PI / 180
  return [Math.cos(r), Math.sin(r)]
}

export function hasTransform(comp) {
  return !!((comp.rotation || 0) % 360 || comp.flippedX || comp.flippedY)
}

/** 旋转枢轴（局部坐标），吸附到网格 */
export function getPivot(w, h, grid = GRID_SIZE) {
  return { x: Math.round(w / 2 / grid) * grid, y: Math.round(h / 2 / grid) * grid }
}

/**
 * 计算元件的 局部→世界 矩阵
 * @param {object} comp 元件（x, y, rotation, flippedX, flippedY）
 * @param {number} w 元件宽（布局后尺寸）
 * @param {number} h 元件高
 */
export function getComponentMatrix(comp, w, h) {
  const x = comp.x || 0
  const y = comp.y || 0
  if (!hasTransform(comp)) return [1, 0, 0, 1, x, y]
  const fx = comp.flippedX ? -1 : 1
  const fy = comp.flippedY ? -1 : 1
  const cx = w / 2
  const cy = h / 2
  // 翻转（绕中心）：p1 = F·p + c·(1-F)
  const flip = [fx, 0, 0, fy, cx * (1 - fx), cy * (1 - fy)]
  // 旋转（绕枢轴）：p2 = P + R·(p1 - P)
  const [cos, sin] = trig(comp.rotation || 0)
  const P = getPivot(w, h)
  const rot = [cos, sin, -sin, cos, P.x - (cos * P.x - sin * P.y), P.y - (sin * P.x + cos * P.y)]
  const local = multiply(rot, flip)
  local[4] += x
  local[5] += y
  return local
}

export function localToWorld(comp, w, h, lx, ly) {
  return apply(getComponentMatrix(comp, w, h), lx, ly)
}

export function worldToLocal(comp, w, h, wx, wy) {
  return apply(invert(getComponentMatrix(comp, w, h)), wx, wy)
}

/** 变换后矩形的世界坐标包围盒 */
export function transformedAABB(m, w, h) {
  const pts = [apply(m, 0, 0), apply(m, w, 0), apply(m, 0, h), apply(m, w, h)]
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const p of pts) {
    if (p.x < minX) minX = p.x
    if (p.y < minY) minY = p.y
    if (p.x > maxX) maxX = p.x
    if (p.y > maxY) maxY = p.y
  }
  return { minX, minY, maxX, maxY }
}

/** 方向向量变换（用于端口朝向） */
export function applyDir(m, dx, dy) {
  return { x: m[0] * dx + m[2] * dy, y: m[1] * dx + m[3] * dy }
}
