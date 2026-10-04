// 叠加层：框选矩形、拖拽对齐参考线、端口悬停标签、元件实例标签（comp.label）

import { UI_COLORS, uiFont } from '../theme.js'
import { getPortLabel, getPortDirection } from '../geometry/portLayout.js'

export function drawSelectionBox(rc, rect) {
  const ctx = rc.ctx
  const x = Math.min(rect.x1, rect.x2), y = Math.min(rect.y1, rect.y2)
  const w = Math.abs(rect.x2 - rect.x1), h = Math.abs(rect.y2 - rect.y1)
  ctx.fillStyle = 'rgba(0, 120, 212, 0.1)'
  ctx.fillRect(x, y, w, h)
  ctx.strokeStyle = UI_COLORS.selection
  ctx.lineWidth = 1
  ctx.setLineDash([5, 5])
  ctx.strokeRect(x, y, w, h)
  ctx.setLineDash([])
}

/** 对齐参考线：选中元件与视口内其它元件的边/中心对齐时绘制虚线 */
export function drawAlignmentGuides(rc, selected, candidates) {
  if (!selected.length) return
  const ctx = rc.ctx
  const scene = rc.scene
  const threshold = 6
  const selSet = new Set(selected)
  ctx.strokeStyle = UI_COLORS.guide
  ctx.lineWidth = 1
  ctx.setLineDash([4, 4])
  ctx.beginPath()
  for (const sel of selected) {
    const sg = scene.geom.get(sel)
    if (!sg) continue
    const s = sg.aabb
    const sx = [(s.minX + s.maxX) / 2, s.minX, s.maxX, s.minX, s.maxX]
    const sy = [(s.minY + s.maxY) / 2, s.minY, s.maxY, s.minY, s.maxY]
    for (const other of candidates) {
      if (selSet.has(other)) continue
      const og = scene.geom.get(other)
      if (!og) continue
      const o = og.aabb
      const ox = [(o.minX + o.maxX) / 2, o.minX, o.maxX, o.maxX, o.minX]
      const oy = [(o.minY + o.maxY) / 2, o.minY, o.maxY, o.maxY, o.minY]
      for (let k = 0; k < 5; k++) {
        if (Math.abs(sx[k] - ox[k]) < threshold) {
          ctx.moveTo(ox[k], Math.min(s.minY, o.minY) - 10)
          ctx.lineTo(ox[k], Math.max(s.maxY, o.maxY) + 10)
          break
        }
      }
      for (let k = 0; k < 5; k++) {
        if (Math.abs(sy[k] - oy[k]) < threshold) {
          ctx.moveTo(Math.min(s.minX, o.minX) - 10, oy[k])
          ctx.lineTo(Math.max(s.maxX, o.maxX) + 10, oy[k])
          break
        }
      }
    }
  }
  ctx.stroke()
  ctx.setLineDash([])
}

/** 悬停端口标签（世界坐标，文字不随元件旋转） */
export function drawHoverPortLabel(rc) {
  const hp = rc.hover.port
  if (!hp) return
  const g = rc.scene.geom.get(hp.component)
  if (!g) return
  const pos = hp.isOutput ? g.outPos[hp.portIndex] : g.inPos[hp.portIndex]
  if (!pos) return
  const d = getPortDirection(hp.component, hp.portIndex, hp.isOutput, g.def)
  const label = getPortLabel(hp.component, hp.portIndex, hp.isOutput, g.def)
  const ctx = rc.ctx
  rc.t.font('10px Consolas, monospace')
  ctx.fillStyle = '#4a9eff'
  const align = d.x < -0.5 ? 'right' : d.x > 0.5 ? 'left' : 'center'
  const base = d.y < -0.5 ? 'bottom' : d.y > 0.5 ? 'top' : 'middle'
  rc.t.text(label, pos.x + d.x * 14, pos.y + d.y * 14, align, base)
}

/** 元件实例标签 comp.label（显示在元件上方） */
export function drawInstanceLabel(rc, comp) {
  const label = comp.label
  if (label == null || label === '') return
  const g = rc.scene.geom.get(comp)
  if (!g) return
  const ctx = rc.ctx
  rc.t.font(uiFont(12, true))
  ctx.fillStyle = '#ffd866'
  rc.t.text(String(label), (g.aabb.minX + g.aabb.maxX) / 2, g.aabb.minY - 6, 'center', 'bottom')
}
