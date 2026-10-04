// 场景索引：每次场景失效时（而不是每次绘制调用时）一次性构建
// compById / wireById / 端口连接集合 / 分支集合 / 元件几何（矩阵、包围盒、端口世界坐标）/ 连线折线 / 空间索引
// 输入应为 toRaw 后的数组，避免在热路径上穿过 Vue Proxy

import { getCompDef, getPortLayout } from '../geometry/portLayout.js'
import { getComponentMatrix, invert, apply, transformedAABB } from '../geometry/transform.js'
import { polylineAABB } from '../geometry/wirePath.js'
import { SpatialGrid } from './spatialGrid.js'

export const CELL_SIZE = 100
// 元件包围盒外扩量：覆盖端口命中半径与 5px 边距
const COMP_PAD = 20

export function portKey(id, port) {
  return id + ':' + port
}

/**
 * @param {Array} components 原始元件数组
 * @param {Array} wires 原始连线数组
 * @param {object} [opts]
 * @param {(type:string)=>object} [opts.getDef]
 */
export function buildScene(components, wires, opts = {}) {
  const getDef = opts.getDef || getCompDef
  const defByType = new Map()
  const defOf = (type) => {
    let d = defByType.get(type)
    if (d === undefined) { d = getDef(type) || null; defByType.set(type, d) }
    return d
  }

  const compById = new Map()
  const compOrder = new Map()
  const geom = new Map()
  const compGrid = new SpatialGrid(CELL_SIZE)

  for (let idx = 0; idx < components.length; idx++) {
    const c = components[idx]
    if (!c) continue
    compById.set(c.id, c)
    compOrder.set(c, idx)
    const def = defOf(c.type)
    const layout = getPortLayout(c, def)
    const w = layout.width, h = layout.height
    const m = getComponentMatrix(c, w, h)
    const inv = invert(m)
    const aabb = transformedAABB(m, w, h)
    const inPos = layout.inputs.map(p => apply(m, p.x, p.y))
    const outPos = layout.outputs.map(p => apply(m, p.x, p.y))
    geom.set(c, { def, layout, w, h, m, inv, aabb, inPos, outPos })
    compGrid.insert(c, {
      minX: aabb.minX - COMP_PAD, minY: aabb.minY - COMP_PAD,
      maxX: aabb.maxX + COMP_PAD, maxY: aabb.maxY + COMP_PAD
    })
  }

  const wireById = new Map()
  const wireOrder = new Map()
  const connectedIn = new Set()
  const connectedOut = new Set()
  const branchesOf = new Map()   // 源 wireId -> 分支 wire[]
  const branchAt = new Set()     // `${wireId}:${pointIndex}`
  const inputDrivers = new Map() // 输入端口 key -> wire[]（多驱动判断）

  for (let i = 0; i < wires.length; i++) {
    const w = wires[i]
    if (!w) continue
    wireById.set(w.id, w)
    wireOrder.set(w, i)
    if (w.to) {
      const k = portKey(w.to.componentId, w.to.port)
      connectedIn.add(k)
      let arr = inputDrivers.get(k)
      if (!arr) { arr = []; inputDrivers.set(k, arr) }
      arr.push(w)
    }
    if (w.from) connectedOut.add(portKey(w.from.componentId, w.from.port))
    const ref = w.startPointRef
    if (ref && ref.wireId != null) {
      let arr = branchesOf.get(ref.wireId)
      if (!arr) { arr = []; branchesOf.set(ref.wireId, arr) }
      arr.push(w)
      branchAt.add(ref.wireId + ':' + ref.pointIndex)
    }
  }

  // 连线折线（世界坐标）
  const wirePts = new Map()
  const wireAABB = new Map()
  const wireGrid = new SpatialGrid(CELL_SIZE)

  for (const w of wires) {
    if (!w || !w.from || !w.to) continue
    const fromComp = compById.get(w.from.componentId)
    const toComp = compById.get(w.to.componentId)
    if (!fromComp || !toComp) continue
    let start = null
    const ref = w.startPointRef
    if (ref) {
      const src = wireById.get(ref.wireId)
      if (src && src.points && ref.pointIndex >= 0 && ref.pointIndex < src.points.length) {
        start = src.points[ref.pointIndex]
      }
    }
    if (!start && w.startPoint) start = w.startPoint
    if (!start) start = geom.get(fromComp).outPos[w.from.port] || { x: fromComp.x, y: fromComp.y }
    const end = geom.get(toComp).inPos[w.to.port] || { x: toComp.x, y: toComp.y }
    const pts = [start]
    if (w.points) for (const p of w.points) pts.push(p)
    pts.push(end)
    wirePts.set(w, pts)
    const bb = polylineAABB(pts)
    wireAABB.set(w, bb)
    // 每段单独登记，长折线不会污染大量格子
    for (let s = 0; s < pts.length - 1; s++) {
      const a = pts[s], b = pts[s + 1]
      wireGrid.insert(w, {
        minX: Math.min(a.x, b.x), minY: Math.min(a.y, b.y),
        maxX: Math.max(a.x, b.x), maxY: Math.max(a.y, b.y)
      })
    }
  }

  return {
    components, wires,
    defOf, compById, compOrder, geom, compGrid,
    wireById, wireOrder, connectedIn, connectedOut, branchesOf, branchAt, inputDrivers,
    wirePts, wireAABB, wireGrid,
    // 每个场景的 Path2D 缓存（场景不变时跨帧复用）
    pathCache: new Map()
  }
}

export function isInputConnected(scene, compId, port) {
  return scene.connectedIn.has(portKey(compId, port))
}
export function isOutputConnected(scene, compId, port) {
  return scene.connectedOut.has(portKey(compId, port))
}
