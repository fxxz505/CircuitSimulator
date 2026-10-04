// 绘图基础工具：圆角矩形、颜色转换、字体去重、measureText 缓存、渐变缓存

export function roundRect(ctx, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2))
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + w - r, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + r)
  ctx.lineTo(x + w, y + h - r)
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
  ctx.lineTo(x + r, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - r)
  ctx.lineTo(x, y + r)
  ctx.quadraticCurveTo(x, y, x + r, y)
  ctx.closePath()
}

/** 追加圆角矩形子路径（不 beginPath，用于批量 fill） */
export function addRoundRect(path, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2))
  path.moveTo(x + r, y)
  path.lineTo(x + w - r, y)
  path.quadraticCurveTo(x + w, y, x + w, y + r)
  path.lineTo(x + w, y + h - r)
  path.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
  path.lineTo(x + r, y + h)
  path.quadraticCurveTo(x, y + h, x, y + h - r)
  path.lineTo(x, y + r)
  path.quadraticCurveTo(x, y, x + r, y)
  path.closePath()
}

const rgbaCache = new Map()
/** #RRGGBB → rgba()（带缓存） */
export function hexToRgba(hex, alpha) {
  const key = hex + '|' + alpha
  let s = rgbaCache.get(key)
  if (s) return s
  if (!hex || typeof hex !== 'string' || hex[0] !== '#') {
    s = `rgba(0,0,0,${alpha})`
  } else {
    let h = hex.slice(1)
    if (h.length === 3) h = h.split('').map(c => c + c).join('')
    const r = parseInt(h.slice(0, 2), 16) || 0
    const g = parseInt(h.slice(2, 4), 16) || 0
    const b = parseInt(h.slice(4, 6), 16) || 0
    s = `rgba(${r}, ${g}, ${b}, ${alpha})`
  }
  if (rgbaCache.size > 2000) rgbaCache.clear()
  rgbaCache.set(key, s)
  return s
}

/**
 * 文本工具：ctx.font 去重（同一帧内渲染器不使用 save/restore 改字体，可安全缓存）
 * 以及 measureText 结果缓存
 */
export function createTextTools(ctx) {
  let current = null
  const measureCache = new Map()
  return {
    font(f) {
      if (current !== f) { ctx.font = f; current = f }
    },
    /** 外部直接改了 ctx.font 或 restore 之后调用 */
    resetFont() { current = null },
    measure(text) {
      const key = current + '\u0000' + text
      let w = measureCache.get(key)
      if (w === undefined) {
        w = ctx.measureText(text).width
        if (measureCache.size > 4000) measureCache.clear()
        measureCache.set(key, w)
      }
      return w
    },
    text(str, x, y, align = 'center', baseline = 'middle') {
      if (ctx.textAlign !== align) ctx.textAlign = align
      if (ctx.textBaseline !== baseline) ctx.textBaseline = baseline
      ctx.fillText(str, x, y)
    }
  }
}

// 渐变缓存：元件在局部坐标中绘制，同一类型的渐变可以跨实例复用
const gradientCaches = new WeakMap()
export function cachedLinearGradient(ctx, key, x0, y0, x1, y1, stops) {
  let m = gradientCaches.get(ctx)
  if (!m) { m = new Map(); gradientCaches.set(ctx, m) }
  const k = `${key}|${x0},${y0},${x1},${y1}`
  let g = m.get(k)
  if (!g) {
    g = ctx.createLinearGradient(x0, y0, x1, y1)
    for (const [o, c] of stops) g.addColorStop(o, c)
    if (m.size > 500) m.clear()
    m.set(k, g)
  }
  return g
}

export function fmtHex(v, pad = 2) {
  return (v || 0).toString(16).toUpperCase().padStart(pad, '0')
}

/** 读取若干输入组成的数值（LSB 在前） */
export function readBits(comp, start, count) {
  let v = 0
  for (let i = 0; i < count; i++) {
    const p = comp.inputs[start + i]
    if (p && p.value) v |= (1 << i)
  }
  return v
}
