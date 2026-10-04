// 视口：平移/缩放、屏幕⇄世界坐标换算、dpr 处理、canvas 尺寸与 getBoundingClientRect 缓存

export const MIN_ZOOM = 0.3
export const MAX_ZOOM = 3

/** 缩放级别：far 时关闭辉光/动画 */
export function zoomLevel(zoom) {
  if (zoom < 0.5) return 'far'
  if (zoom > 2) return 'close'
  return 'normal'
}

/** 以屏幕点为中心缩放（纯函数） */
export function zoomAround(vp, sx, sy, factor) {
  const z = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, vp.zoom * factor))
  const k = z / vp.zoom
  return { x: sx - (sx - vp.x) * k, y: sy - (sy - vp.y) * k, zoom: z }
}

/**
 * @param {object} viewport 响应式 viewport（x, y, zoom），来自 circuit
 */
export function createViewport(viewport) {
  let canvas = null
  let rect = { left: 0, top: 0, width: 0, height: 0 }
  let cssW = 0, cssH = 0
  let scaleX = 1, scaleY = 1
  let dpr = 1

  function attach(el) { canvas = el; refreshRect() }

  /** 刷新缓存的 canvas 屏幕矩形（ResizeObserver / resize / scroll 时调用） */
  function refreshRect() {
    if (!canvas) return
    const r = canvas.getBoundingClientRect()
    rect = { left: r.left, top: r.top, width: r.width, height: r.height }
  }

  /** 按容器尺寸调整 canvas，dpr 实时读取，像素尺寸取整；返回是否发生变化 */
  function resize(width, height) {
    if (!canvas || width <= 0 || height <= 0) return false
    dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1
    const pw = Math.max(1, Math.round(width * dpr))
    const ph = Math.max(1, Math.round(height * dpr))
    const changed = canvas.width !== pw || canvas.height !== ph || cssW !== width || cssH !== height
    if (changed) {
      canvas.width = pw
      canvas.height = ph
      canvas.style.width = width + 'px'
      canvas.style.height = height + 'px'
    }
    cssW = width
    cssH = height
    scaleX = pw / width
    scaleY = ph / height
    refreshRect()
    return changed
  }

  function dprChanged() {
    const d = (typeof window !== 'undefined' && window.devicePixelRatio) || 1
    return d !== dpr
  }

  function screenToWorld(clientX, clientY) {
    return {
      x: (clientX - rect.left - viewport.x) / viewport.zoom,
      y: (clientY - rect.top - viewport.y) / viewport.zoom
    }
  }

  function clientToCanvas(clientX, clientY) {
    return { x: clientX - rect.left, y: clientY - rect.top }
  }

  function zoomAt(clientX, clientY, factor) {
    const p = clientToCanvas(clientX, clientY)
    const v = zoomAround(viewport, p.x, p.y, factor)
    viewport.x = v.x
    viewport.y = v.y
    viewport.zoom = v.zoom
  }

  function panBy(dx, dy) {
    viewport.x += dx
    viewport.y += dy
  }

  /** 视图矩阵（世界 → 设备像素），用于 ctx.setTransform */
  function viewMatrix() {
    const z = viewport.zoom
    return [scaleX * z, 0, 0, scaleY * z, scaleX * viewport.x, scaleY * viewport.y]
  }

  function view() {
    const z = viewport.zoom
    return {
      x: viewport.x, y: viewport.y, zoom: z,
      cssW, cssH,
      pixelW: canvas ? canvas.width : 0,
      pixelH: canvas ? canvas.height : 0,
      minX: -viewport.x / z,
      minY: -viewport.y / z,
      maxX: (cssW - viewport.x) / z,
      maxY: (cssH - viewport.y) / z
    }
  }

  return { attach, refreshRect, resize, dprChanged, screenToWorld, clientToCanvas, zoomAt, panBy, viewMatrix, view,
    get rect() { return rect } }
}
