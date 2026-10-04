// 连线绘制：Path2D 缓存、按信号着色（0/1/Z/X）、无 shadowBlur 的辉光、节点、临时连线、总线束

import { WIRE_COLORS } from '../theme.js'
import { appendRoundedPath, pointAlong, snapToGrid, lRoute } from '../geometry/wirePath.js'
import { roundRect } from './primitives.js'

const STYLE_CLOCK = Object.freeze({ color: WIRE_COLORS.clock, width: 4 })
const STYLE_CONTROL = Object.freeze({ color: WIRE_COLORS.control, width: 5 })
const STYLE_BUS = Object.freeze({ color: WIRE_COLORS.bus, width: 8 })
const STYLE_DATA = Object.freeze({ color: WIRE_COLORS.high, width: 5 })

// 旧逻辑回退：这些时序元件的第 2 个输入通常为 CLK
const LEGACY_SEQ = new Set(['DFF', 'DLATCH', 'JKFF', 'TFF', 'SRFF', 'COUNTER4', 'RING4', 'REG4', 'RAM164', 'CLOCKDIVIDER'])

/**
 * 连线类型：clock（来自时钟源）/ control（接到时钟输入）/ data
 * 时钟输入优先读 def.clockPins；缺省时按 portLabels 中名为 CLK 的引脚；再回退旧规则（port 1）
 */
export function getWireType(scene, wire) {
  const fromComp = scene.compById.get(wire.from.componentId)
  if (!fromComp) return 'data'
  if (fromComp.type === 'CLOCK' || fromComp.type === 'OSCILLATOR') return 'clock'
  const toComp = scene.compById.get(wire.to.componentId)
  if (!toComp) return 'data'
  const def = scene.defOf(toComp.type)
  if (!def) return 'data'
  if (Array.isArray(def.clockPins)) return def.clockPins.includes(wire.to.port) ? 'control' : 'data'
  const labels = def.portLabels && def.portLabels.inputs
  if (labels && labels.length) return /^CLK$/i.test(String(labels[wire.to.port] || '')) ? 'control' : 'data'
  if (LEGACY_SEQ.has(toComp.type) && wire.to.port === 1) return 'control'
  return 'data'
}

export function getWireStyle(scene, wire) {
  switch (getWireType(scene, wire)) {
    case 'clock': return STYLE_CLOCK
    case 'control': return STYLE_CONTROL
    case 'bus': return STYLE_BUS
    default: return STYLE_DATA
  }
}

/** 连线 Path2D（按场景缓存，场景重建时自动失效） */
export function getWirePath(scene, wire) {
  let p = scene.pathCache.get(wire)
  if (!p) {
    const pts = scene.wirePts.get(wire)
    if (!pts) return null
    p = typeof Path2D !== 'undefined' ? new Path2D() : null
    if (!p) return null
    appendRoundedPath(p, pts)
    scene.pathCache.set(wire, p)
  }
  return p
}

function setLine(ctx, color, width) {
  ctx.strokeStyle = color
  ctx.lineWidth = width
}

export function drawWire(rc, wire) {
  const ctx = rc.ctx
  const scene = rc.scene
  const pts = scene.wirePts.get(wire)
  if (!pts) return
  const path = getWirePath(scene, wire)
  if (!path) return
  const val = wire.value
  const sig = wire.signal
  const isSelected = rc.sel.wires.has(wire)
  const isHovered = rc.probeMode && rc.hover.wire === wire
  const style = getWireStyle(scene, wire)
  const isBranch = !!wire.startPointRef
  const widthAdj = isBranch ? -0.5 : 0
  const motion = rc.motion

  if (isSelected) {
    setLine(ctx, WIRE_COLORS.selected, 4 + style.width)
    ctx.setLineDash([10, 6])
    ctx.lineDashOffset = motion ? -rc.animPhase * 0.5 : 0
    if (motion) rc.animate = true
    ctx.stroke(path)
    ctx.setLineDash([])
    ctx.lineDashOffset = 0
  }
  if (isHovered) {
    setLine(ctx, WIRE_COLORS.hovered, 14)
    ctx.stroke(path)
  }

  const baseWidth = isSelected ? style.width + 3 + widthAdj : (isHovered ? style.width + 2 + widthAdj : style.width + widthAdj)

  if (sig === 'Z') {
    // 高阻：灰色虚线
    setLine(ctx, WIRE_COLORS.zState, Math.max(2, baseWidth - 1))
    ctx.setLineDash([6, 6])
    ctx.stroke(path)
    ctx.setLineDash([])
  } else if (sig === 'X') {
    // 冲突：红色（运行时闪烁）
    let alpha = 1
    if (motion) { alpha = 0.55 + 0.45 * Math.sin(rc.time / 150); rc.animate = true }
    ctx.globalAlpha = alpha
    setLine(ctx, WIRE_COLORS.xState, baseWidth + 1)
    ctx.stroke(path)
    ctx.globalAlpha = 1
  } else if (val) {
    const color = isBranch ? WIRE_COLORS.branch : style.color
    if (!rc.far) {
      // 辉光：粗一号的半透明描边
      ctx.globalAlpha = motion ? 0.3 + 0.12 * Math.sin(rc.time / 1000) : 0.35
      setLine(ctx, color, style.width + 6)
      ctx.stroke(path)
      ctx.globalAlpha = 1
    }
    setLine(ctx, color, baseWidth)
    ctx.stroke(path)
    if (motion) {
      // 信号流动（仅仿真运行且不处于远景时）
      setLine(ctx, WIRE_COLORS.highFlow, 3)
      ctx.setLineDash([6, 14])
      ctx.lineDashOffset = -rc.animPhase * 0.8
      ctx.stroke(path)
      ctx.setLineDash([])
      ctx.lineDashOffset = 0
      rc.animate = true
    }
  } else {
    setLine(ctx, WIRE_COLORS.low, baseWidth)
    ctx.stroke(path)
  }

  // 跳变光波（有限时长动画）
  const tr = rc.fx.transitions.get(wire.id)
  if (tr && !rc.far) {
    const elapsed = rc.time - tr.time
    if (elapsed >= 0 && elapsed < 300) {
      const progress = elapsed / 300
      const p = pointAlong(pts, progress)
      const r = 8 * (1 - progress * 0.5)
      ctx.fillStyle = `rgba(255,255,255,${(0.25 * (1 - progress)).toFixed(3)})`
      ctx.beginPath()
      ctx.arc(p.x, p.y, r + 5, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = `rgba(255,255,255,${(0.8 * (1 - progress)).toFixed(3)})`
      ctx.beginPath()
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2)
      ctx.fill()
      rc.animate = true
    } else if (elapsed >= 300) {
      rc.fx.transitions.delete(wire.id)
    } else {
      rc.animate = true
    }
  }

  if (isHovered) drawProbeInfo(rc, wire, pts)
}

function drawProbeInfo(rc, wire, pts) {
  const ctx = rc.ctx
  const mid = pts[Math.floor(pts.length / 2)]
  const val = wire.value
  const hist = rc.fx.histories.get(wire.id)
  if (hist && hist.length > 2) {
    const ww = 80, wh = 20, wx = mid.x - ww / 2, wy = mid.y + 12
    ctx.fillStyle = WIRE_COLORS.labelBg
    roundRect(ctx, wx, wy, ww, wh, 3)
    ctx.fill()
    setLine(ctx, '#444', 1)
    ctx.stroke()
    setLine(ctx, val ? WIRE_COLORS.high : '#666', 1.5)
    ctx.beginPath()
    for (let i = 0; i < hist.length; i++) {
      const px = wx + (i / (hist.length - 1)) * ww
      const py = wy + wh - 4 - (hist[i] ? 1 : 0) * (wh - 8)
      if (i === 0) ctx.moveTo(px, py)
      else ctx.lineTo(px, py)
    }
    ctx.stroke()
  }
  const sig = wire.signal
  const text = sig === 'Z' || sig === 'X' ? sig : (val ? '1' : '0')
  const color = sig === 'X' ? WIRE_COLORS.xState : sig === 'Z' ? WIRE_COLORS.zState : (val ? WIRE_COLORS.high : WIRE_COLORS.lowGlow)
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.arc(mid.x, mid.y - 12, 6, 0, Math.PI * 2)
  ctx.fill()
  rc.t.font('bold 11px Consolas, monospace')
  const bw = rc.t.measure(text) + 8, bh = 16
  const bx = mid.x - bw / 2, by = mid.y - 12 - bh - 4
  ctx.fillStyle = 'rgba(0, 0, 0, 0.85)'
  roundRect(ctx, bx, by, bw, bh, 4)
  ctx.fill()
  setLine(ctx, color, 1.5)
  ctx.stroke()
  ctx.fillStyle = color
  rc.t.text(text, mid.x, by + bh / 2)
}

/** 连线折点（第二遍绘制，盖在元件之上） */
export function drawWireNodes(rc, wire) {
  const pts = wire.points
  if (!pts || !pts.length) return
  const ctx = rc.ctx
  const scene = rc.scene
  const isEditing = rc.editingWire === wire
  const isSelected = rc.sel.wires.has(wire)
  const hn = rc.hover.node
  const dn = rc.dragNode
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]
    if (dn && dn.wire === wire && dn.index === i) {
      ctx.fillStyle = WIRE_COLORS.nodeDrag
      ctx.beginPath()
      ctx.arc(p.x, p.y, 8, 0, Math.PI * 2)
      ctx.fill()
      setLine(ctx, '#fff', 2)
      ctx.stroke()
    } else if (scene.branchAt.has(wire.id + ':' + i)) {
      setLine(ctx, 'rgba(0,120,212,0.38)', 1.5)
      ctx.beginPath()
      ctx.arc(p.x, p.y, 9, 0, Math.PI * 2)
      ctx.stroke()
      ctx.fillStyle = WIRE_COLORS.nodeBranch
      ctx.beginPath()
      ctx.arc(p.x, p.y, 5, 0, Math.PI * 2)
      ctx.fill()
      setLine(ctx, '#fff', 1.5)
      ctx.stroke()
    } else if (isEditing || isSelected) {
      ctx.fillStyle = WIRE_COLORS.nodeEdit
      ctx.beginPath()
      ctx.arc(p.x, p.y, 8, 0, Math.PI * 2)
      ctx.fill()
      setLine(ctx, isEditing ? WIRE_COLORS.nodeBranch : '#888', isEditing ? 3 : 2)
      ctx.stroke()
    } else if (hn && hn.wireId === wire.id && hn.pointIndex === i) {
      ctx.fillStyle = WIRE_COLORS.nodeBranch
      ctx.beginPath()
      ctx.arc(p.x, p.y, 7, 0, Math.PI * 2)
      ctx.fill()
      setLine(ctx, '#fff', 2)
      ctx.stroke()
    } else if (!rc.far) {
      ctx.fillStyle = WIRE_COLORS.nodeNormal
      ctx.beginPath()
      ctx.arc(p.x, p.y, 3, 0, Math.PI * 2)
      ctx.fill()
    }
  }
}

/**
 * 临时连线
 * rc.wiring = { from:{x,y}, points:[], end:{x,y}, target:{valid,invalid,pos} }
 */
export function drawTempWire(rc) {
  const ctx = rc.ctx
  const w = rc.wiring
  if (!w) return
  const from = w.from
  // 起点呼吸圈
  const s = Math.sin(rc.time / 400)
  rc.animate = true
  setLine(ctx, `rgba(0, 120, 212, ${Math.max(0, 0.4 - 0.3 * s).toFixed(3)})`, 2)
  ctx.setLineDash([3, 3])
  ctx.beginPath()
  ctx.arc(from.x, from.y, 14 + 8 * s, 0, Math.PI * 2)
  ctx.stroke()
  ctx.setLineDash([])

  const t = w.target || {}
  let end = w.end
  if (t.valid && t.pos) end = t.pos // 磁吸
  let points = [from, ...w.points, end]
  if (w.points.length === 0) points = [from, ...lRoute(from, end), end]

  const color = t.valid ? WIRE_COLORS.valid : t.invalid ? WIRE_COLORS.invalid : WIRE_COLORS.temp
  const snapped = snapToGrid(end.x, end.y)
  if (snapped.x !== end.x || snapped.y !== end.y) {
    setLine(ctx, 'rgba(0, 120, 212, 0.3)', 1)
    ctx.beginPath()
    ctx.moveTo(snapped.x - 4, snapped.y)
    ctx.lineTo(snapped.x + 4, snapped.y)
    ctx.moveTo(snapped.x, snapped.y - 4)
    ctx.lineTo(snapped.x, snapped.y + 4)
    ctx.stroke()
  }
  setLine(ctx, color, t.valid ? 6 : 5)
  ctx.setLineDash(t.valid ? [] : [8, 6])
  ctx.beginPath()
  appendRoundedPath(ctx, points)
  ctx.stroke()
  ctx.setLineDash([])
  ctx.fillStyle = color
  for (let i = 1; i < points.length - 1; i++) {
    ctx.beginPath()
    ctx.arc(points[i].x, points[i].y, 5, 0, Math.PI * 2)
    ctx.fill()
    setLine(ctx, '#fff', 1)
    ctx.stroke()
  }
  if (t.valid && t.pos) {
    setLine(ctx, WIRE_COLORS.valid, 2)
    ctx.setLineDash([4, 4])
    ctx.lineDashOffset = -rc.animPhase * 0.5
    ctx.beginPath()
    ctx.arc(t.pos.x, t.pos.y, 16, 0, Math.PI * 2)
    ctx.stroke()
    ctx.setLineDash([])
    ctx.lineDashOffset = 0
  } else if (t.invalid && t.pos) {
    setLine(ctx, WIRE_COLORS.invalid, 3)
    ctx.beginPath()
    ctx.arc(t.pos.x, t.pos.y, 12, 0, Math.PI * 2)
    ctx.moveTo(t.pos.x - 8, t.pos.y - 8)
    ctx.lineTo(t.pos.x + 8, t.pos.y + 8)
    ctx.stroke()
  }
}

/** 总线束：同源同目标的 4+ 根连线绘制半透明包围框（分组结果缓存在场景上） */
export function drawBusBundles(rc) {
  const scene = rc.scene
  if (scene.wires.length < 4) return
  if (!scene.bundles) {
    const groups = new Map()
    for (const w of scene.wires) {
      if (!scene.wirePts.has(w)) continue
      const key = w.from.componentId + '->' + w.to.componentId
      let g = groups.get(key)
      if (!g) { g = []; groups.set(key, g) }
      g.push(w)
    }
    const boxes = []
    for (const g of groups.values()) {
      if (g.length < 4) continue
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
      for (const w of g) {
        const bb = scene.wireAABB.get(w)
        if (bb.minX < minX) minX = bb.minX
        if (bb.minY < minY) minY = bb.minY
        if (bb.maxX > maxX) maxX = bb.maxX
        if (bb.maxY > maxY) maxY = bb.maxY
      }
      boxes.push({ minX, minY, maxX, maxY })
    }
    scene.bundles = boxes
  }
  if (!scene.bundles.length) return
  const ctx = rc.ctx
  const v = rc.view
  const pad = 8
  ctx.fillStyle = 'rgba(170, 0, 255, 0.06)'
  setLine(ctx, 'rgba(170, 0, 255, 0.3)', 1)
  ctx.setLineDash([4, 4])
  for (const bb of scene.bundles) {
    if (bb.maxX < v.minX || bb.minX > v.maxX || bb.maxY < v.minY || bb.minY > v.maxY) continue
    roundRect(ctx, bb.minX - pad, bb.minY - pad, bb.maxX - bb.minX + pad * 2, bb.maxY - bb.minY + pad * 2, 6)
    ctx.fill()
    ctx.stroke()
  }
  ctx.setLineDash([])
}
