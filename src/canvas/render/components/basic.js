// 基础元件绘制：输入源、LED、时钟、常量、文本、电源、按钮、拨码开关、分支节点
// 所有函数在元件局部坐标系中绘制（原点为元件左上角，已应用旋转/翻转），b = { w, h, def }

import { roundRect, hexToRgba } from '../primitives.js'
import { uiFont, monoFont, LED_COLORS } from '../../theme.js'
import { getPortLabel } from '../../geometry/portLayout.js'

export function drawSwitch(ctx, comp, b) {
  ctx.fillStyle = comp.state ? '#00ff00' : '#444'
  ctx.beginPath()
  ctx.arc(b.w / 2, b.h / 2 - 5, 14, 0, Math.PI * 2)
  ctx.fill()
}

/** LED 颜色：comp.props.color（颜色名或 #RRGGBB），缺省红色 */
export function resolveLedColor(comp) {
  const c = comp.props && comp.props.color
  if (typeof c === 'string' && c) {
    if (c[0] === '#') return c
    if (LED_COLORS[c]) return LED_COLORS[c]
  }
  return LED_COLORS.red
}

export function drawLED(ctx, comp, b, rc) {
  const cx = b.w / 2, cy = b.h / 2 - 5
  const color = resolveLedColor(comp)
  const inp = comp.inputs[0]
  const activeLow = !!(comp.props && comp.props.activeLow)
  const raw = inp ? inp.value : 0
  // 低电平点亮时，悬空（Z）/冲突（X）不点亮
  const floating = inp && (inp.signal === 'Z' || inp.signal === 'X')
  const on = activeLow ? (!raw && !floating) : !!raw
  ctx.fillStyle = on ? color : hexToRgba(color, 0.22)
  ctx.beginPath()
  ctx.arc(cx, cy, 16, 0, Math.PI * 2)
  ctx.fill()
  if (on && !rc.far) {
    ctx.fillStyle = hexToRgba(color, 0.25)
    ctx.beginPath()
    ctx.arc(cx, cy, 24, 0, Math.PI * 2)
    ctx.fill()
  }
}

export function drawClock(ctx, comp, b, rc) {
  const cx = b.w / 2, cy = b.h / 2 - 5
  const high = !!comp.state
  const baseColor = b.def.color || '#cc6699'
  if (high && !rc.far) {
    // 呼吸环（仅仿真运行时动画）
    const t = rc.motion ? rc.time / 350 : 0
    if (rc.motion) rc.animate = true
    const breathR = 18 + 4 * Math.sin(t)
    const alpha = 0.25 + 0.15 * Math.sin(t)
    ctx.strokeStyle = hexToRgba(baseColor, Math.max(0, alpha).toFixed(2))
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.arc(cx, cy, breathR, 0, Math.PI * 2)
    ctx.stroke()
  }
  ctx.fillStyle = high ? baseColor : '#3a2230'
  ctx.beginPath()
  ctx.arc(cx, cy, 12, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = high ? '#fff' : '#888'
  rc.t.font('bold 9px monospace')
  rc.t.text('CLK', cx, cy)
  ctx.fillStyle = '#ccc'
  rc.t.font('9px monospace')
  rc.t.text(`${comp.frequency || 1}Hz`, cx, cy + 19)
}

export function drawOscillator(ctx, comp, b) {
  const cx = b.w / 2, cy = b.h / 2
  const col = comp.state ? '#00ff88' : '#225533'
  ctx.strokeStyle = col
  ctx.lineWidth = 2
  ctx.beginPath()
  const sw = 8
  ctx.moveTo(cx - sw * 2, cy + 5)
  ctx.lineTo(cx - sw * 2, cy - 5)
  ctx.lineTo(cx - sw, cy - 5)
  ctx.lineTo(cx - sw, cy + 5)
  ctx.lineTo(cx, cy + 5)
  ctx.lineTo(cx, cy - 5)
  ctx.lineTo(cx + sw, cy - 5)
  ctx.lineTo(cx + sw, cy + 5)
  ctx.lineTo(cx + sw * 2, cy + 5)
  ctx.stroke()
  ctx.fillStyle = col
  ctx.beginPath()
  ctx.arc(cx + sw * 2 + 6, cy, 3, 0, Math.PI * 2)
  ctx.fill()
}

export function drawConst0(ctx, comp, b, rc) {
  ctx.fillStyle = '#666666'
  rc.t.font(uiFont(26, true))
  rc.t.text('0', b.w / 2, b.h / 2)
}

export function drawConst1(ctx, comp, b, rc) {
  ctx.fillStyle = '#00ff00'
  rc.t.font(uiFont(26, true))
  rc.t.text('1', b.w / 2, b.h / 2)
}

export function drawText(ctx, comp, b, rc) {
  ctx.fillStyle = '#ffffff'
  rc.t.font(uiFont(15))
  const text = comp.text || b.def.text || ''
  const maxCharsPerLine = 30
  const lineHeight = 24
  let y = 10
  let line = ''
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '\n' || line.length >= maxCharsPerLine) {
      if (line.length > 0) {
        rc.t.text(line, 10, y, 'left', 'top')
        y += lineHeight
      }
      line = ch === '\n' ? '' : ch
    } else {
      line += ch
    }
  }
  if (line.length > 0) rc.t.text(line, 10, y, 'left', 'top')
}

export function drawPowerSource(ctx, comp, b, rc) {
  const cx = b.w / 2, cy = b.h / 2
  ctx.fillStyle = b.def.color
  ctx.beginPath()
  ctx.arc(cx, cy, 14, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = '#000'
  ctx.lineWidth = 1.5
  ctx.stroke()
  ctx.fillStyle = '#fff'
  rc.t.font(uiFont(12, true))
  let sym
  if (comp.type === 'GND') sym = '⏚'
  else if (comp.type === 'PULLDOWN') sym = 'PD'
  else if (comp.type === 'VCC') sym = '+5'
  else sym = 'PU'
  rc.t.text(sym, cx, cy)
  const out = comp.outputs[0]
  ctx.fillStyle = out && out.value ? '#0f0' : '#666'
  rc.t.font('10px monospace')
  rc.t.text(out ? String(out.value) : '?', cx, b.h - 4)
}

export function drawButton(ctx, comp, b, rc) {
  const cx = b.w / 2, cy = b.h / 2
  const pressed = !!comp.state
  ctx.fillStyle = '#2a2a2a'
  roundRect(ctx, 8, 8, b.w - 16, b.h - 16, 6)
  ctx.fill()
  ctx.fillStyle = pressed ? '#ffaa00' : '#555'
  ctx.beginPath()
  ctx.arc(cx, cy, pressed ? 14 : 12, 0, Math.PI * 2)
  ctx.fill()
  if (pressed) {
    ctx.strokeStyle = 'rgba(255,255,255,0.4)'
    ctx.lineWidth = 2
    ctx.stroke()
    ctx.fillStyle = 'rgba(255,255,255,0.27)'
    ctx.beginPath()
    ctx.arc(cx - 3, cy - 3, 5, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.fillStyle = '#fff'
  rc.t.font(uiFont(9))
  rc.t.text('BTN', cx, b.h - 6)
}

const ZERO4 = Object.freeze([0, 0, 0, 0])

/** DIP 开关每一行的几何（与端口位置对齐），点击命中与绘制共用 */
export function dipRows(comp, b, layout) {
  const n = comp.outputs.length
  const rows = []
  for (let i = 0; i < n; i++) {
    const p = layout.outputs[i]
    const cy = p ? p.y : (b.h / (n + 1)) * (i + 1)
    rows.push({ i, cy, y0: cy - 9, y1: cy + 9, x0: 26, x1: b.w - 14 })
  }
  return rows
}

export function drawDipSwitch(ctx, comp, b, rc) {
  // 渲染只读 state；state 不是数组时按全 0 显示（初始化由引擎/useCircuit 负责）
  const st = Array.isArray(comp.state) ? comp.state : ZERO4
  const rows = dipRows(comp, b, b.layout)
  rc.t.font('10px monospace')
  for (const r of rows) {
    const on = !!st[r.i]
    ctx.fillStyle = '#1a1a1a'
    roundRect(ctx, 30, r.y0 + 1, b.w - 50, 16, 4)
    ctx.fill()
    ctx.fillStyle = on ? '#4a9eff' : '#666'
    roundRect(ctx, on ? b.w - 38 : 32, r.y0 + 3, 16, 12, 3)
    ctx.fill()
    // 编号与端口标签一致（portLabels，缺省 O0..O3）
    ctx.fillStyle = '#888'
    rc.t.text(getPortLabel(comp, r.i, true, b.def), 27, r.cy, 'right', 'middle')
  }
  ctx.fillStyle = '#fff'
  rc.t.font(uiFont(9))
  rc.t.text('DIP' + comp.outputs.length, b.w - 6, 2, 'right', 'top')
}

export function drawJunction(ctx, comp, b, rc) {
  const isT = comp.type === 'TJUNCTION'
  const cx = b.w / 2, cy = b.h / 2
  ctx.fillStyle = isT ? '#ffaa00' : '#00aaff'
  ctx.beginPath()
  ctx.arc(cx, cy, 8, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#fff'
  rc.t.font('bold 9px monospace')
  rc.t.text(isT ? 'T' : 'X', cx, cy)
}

export { monoFont }
