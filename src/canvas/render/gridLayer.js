// 背景网格：次网格/主网格/坐标轴各合并为一条 path，单次 stroke
// 主网格起点对齐到 100 的整数倍（修复平移时主网格闪烁/消失）

import { GRID_SIZE, UI_COLORS } from '../theme.js'

/** 计算网格线坐标（纯函数，便于测试） */
export function gridLines(minX, minY, maxX, maxY, grid = GRID_SIZE, major = GRID_SIZE * 5) {
  const startX = Math.floor(minX / grid) * grid
  const startY = Math.floor(minY / grid) * grid
  const majorStartX = Math.ceil(minX / major) * major
  const majorStartY = Math.ceil(minY / major) * major
  return { startX, startY, endX: maxX, endY: maxY, majorStartX, majorStartY, grid, major }
}

export function drawGrid(rc) {
  const ctx = rc.ctx
  const v = rc.view
  const L = gridLines(v.minX, v.minY, v.maxX, v.maxY)
  // 缩放很远时次网格过密，只画主网格
  const drawMinor = v.zoom >= 0.45
  if (drawMinor) {
    ctx.beginPath()
    for (let x = L.startX; x <= L.endX; x += L.grid) { ctx.moveTo(x, L.startY); ctx.lineTo(x, L.endY) }
    for (let y = L.startY; y <= L.endY; y += L.grid) { ctx.moveTo(L.startX, y); ctx.lineTo(L.endX, y) }
    ctx.strokeStyle = UI_COLORS.gridMinor
    ctx.lineWidth = 1
    ctx.stroke()
  }
  ctx.beginPath()
  for (let x = L.majorStartX; x <= L.endX; x += L.major) { ctx.moveTo(x, L.startY); ctx.lineTo(x, L.endY) }
  for (let y = L.majorStartY; y <= L.endY; y += L.major) { ctx.moveTo(L.startX, y); ctx.lineTo(L.endX, y) }
  ctx.strokeStyle = UI_COLORS.gridMajor
  ctx.lineWidth = 2
  ctx.stroke()
  ctx.beginPath()
  ctx.moveTo(L.startX, 0)
  ctx.lineTo(L.endX, 0)
  ctx.moveTo(0, L.startY)
  ctx.lineTo(0, L.endY)
  ctx.strokeStyle = UI_COLORS.gridAxis
  ctx.lineWidth = 2
  ctx.stroke()
}
