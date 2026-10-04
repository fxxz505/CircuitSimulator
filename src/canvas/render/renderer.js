// 渲染主流程：网格 → 总线束 → 连线 → 临时连线 → 元件 → 折点 → 叠加层
// 渲染函数只读场景，不修改元件/连线状态；返回值表示是否仍有动画需要下一帧

import { drawGrid } from './gridLayer.js'
import { drawWire, drawWireNodes, drawTempWire, drawBusBundles } from './wireRenderer.js'
import { drawComponent } from './components/index.js'
import { drawSelectionBox, drawAlignmentGuides, drawHoverPortLabel, drawInstanceLabel } from './overlays.js'
import { visibleSets } from '../scene/hitTest.js'

/** 视口外扩量（世界坐标），避免边缘元件的外部文字/波形条被裁掉 */
const CULL_MARGIN = 60

/**
 * @param {object} rc 渲染上下文（由 Canvas 每帧组装）
 * @returns {boolean} 是否需要继续动画
 */
export function renderFrame(rc) {
  const ctx = rc.ctx
  const v = rc.view
  rc.animate = false
  rc.animPhase = rc.time * 0.06

  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, v.pixelW, v.pixelH)
  const m = rc.viewMatrix
  ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5])
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  rc.t.resetFont()

  drawGrid(rc)

  const scene = rc.scene
  const vis = visibleSets(scene, v.minX - CULL_MARGIN, v.minY - CULL_MARGIN, v.maxX + CULL_MARGIN, v.maxY + CULL_MARGIN)
  // 选中/编辑中的连线即使在视口外也参与（选中状态动画一致）
  drawBusBundles(rc)
  for (const w of scene.wires) if (vis.wires.has(w)) drawWire(rc, w)
  if (rc.wiring) drawTempWire(rc)

  const comps = scene.components
  for (let i = 0; i < comps.length; i++) {
    const c = comps[i]
    if (vis.comps.has(c)) drawComponent(rc, c)
  }
  for (const w of scene.wires) if (vis.wires.has(w)) drawWireNodes(rc, w)

  for (let i = 0; i < comps.length; i++) {
    const c = comps[i]
    if (c.label && vis.comps.has(c)) drawInstanceLabel(rc, c)
  }
  if (rc.selectionRect) drawSelectionBox(rc, rc.selectionRect)
  if (rc.dragging && rc.sel.comps.size) drawAlignmentGuides(rc, [...rc.sel.comps], vis.comps)
  drawHoverPortLabel(rc)
  return rc.animate
}
