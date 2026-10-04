// 显示类元件绘制：数码管、点阵、像素屏、LCD、总线显示、HEX/ASCII、LED 条、示波器、键盘
// 局部坐标系绘制；不修改元件状态（辉光过渡等本地状态存放在 rc.local 的 WeakMap 中）

import { roundRect, addRoundRect, readBits, cachedLinearGradient, hexToRgba } from '../primitives.js'
import { resolveLedColor } from './basic.js'
import { uiFont } from '../../theme.js'
import { getPortLabel } from '../../geometry/portLayout.js'
import { isInputConnected } from '../../scene/sceneIndex.js'

export const SEGMENTS = {
  0: [1, 1, 1, 1, 1, 1, 0],
  1: [0, 1, 1, 0, 0, 0, 0],
  2: [1, 1, 0, 1, 1, 0, 1],
  3: [1, 1, 1, 1, 0, 0, 1],
  4: [0, 1, 1, 0, 0, 1, 1],
  5: [1, 0, 1, 1, 0, 1, 1],
  6: [1, 0, 1, 1, 1, 1, 1],
  7: [1, 1, 1, 0, 0, 0, 0],
  8: [1, 1, 1, 1, 1, 1, 1],
  9: [1, 1, 1, 1, 0, 1, 1],
  A: [1, 1, 1, 0, 1, 1, 1],
  B: [0, 0, 1, 1, 1, 1, 1],
  C: [1, 0, 0, 1, 1, 1, 0],
  D: [0, 1, 1, 1, 1, 0, 1],
  E: [1, 0, 0, 1, 1, 1, 1],
  F: [1, 0, 0, 0, 1, 1, 1]
}

export function nibbleSegments(v) {
  if (v < 10) return SEGMENTS[v] || SEGMENTS[0]
  if (v < 16) return SEGMENTS['ABCDEF'[v - 10]]
  return SEGMENTS[0]
}

/** 数码管值变化后的点亮过渡（0..1），状态保存在画布本地 WeakMap，不写元件 */
export function segPowerOnGlow(rc, comp, value) {
  const map = rc.local.segGlow
  const now = rc.time
  const st = map.get(comp)
  if (!st) { map.set(comp, { lastValue: value, changeTime: now - 1000 }); return 0 }
  if (st.lastValue !== value) { st.lastValue = value; st.changeTime = now }
  const elapsed = now - st.changeTime
  if (elapsed < 300) { rc.animate = true; return 1 - elapsed / 300 }
  return 0
}

function segPath(p, sx, sy, w, h) {
  p.moveTo(sx + 3, sy)
  p.lineTo(sx + w - 3, sy)
  p.lineTo(sx + w, sy + h / 2)
  p.lineTo(sx + w - 3, sy + h)
  p.lineTo(sx + 3, sy + h)
  p.lineTo(sx, sy + h / 2)
  p.closePath()
}
function vsegPath(p, sx, sy, w, h) {
  p.moveTo(sx, sy + 3)
  p.lineTo(sx + w / 2, sy)
  p.lineTo(sx + w, sy + 3)
  p.lineTo(sx + w, sy + h - 3)
  p.lineTo(sx + w / 2, sy + h)
  p.lineTo(sx, sy + h - 3)
  p.closePath()
}

/** 单个七段数字（亮段合并为一条 path 一次填充，无 shadowBlur） */
export function drawSegDigit(ctx, rc, x, y, segments, dp, color, glowBoost = 0) {
  const sw = 18, sh = 8, gap = 3, dw = 32, dh = 56
  ctx.fillStyle = '#0a0a0a'
  roundRect(ctx, x - 1, y - 1, dw + 2, dh + 2, 4)
  ctx.fill()
  ctx.fillStyle = '#121212'
  roundRect(ctx, x, y, dw, dh, 3)
  ctx.fill()
  const geo = [
    [0, x + 7, y + 2, sw, sh],
    [1, x + dw - sh + 1, y + 7, sh, sw],
    [1, x + dw - sh + 1, y + dh / 2 + gap / 2, sh, sw],
    [0, x + 7, y + dh - sh - 2, sw, sh],
    [1, x - 1, y + dh / 2 + gap / 2, sh, sw],
    [1, x - 1, y + 7, sh, sw],
    [0, x + 7, y + dh / 2 - sh / 2, sw, sh]
  ]
  ctx.beginPath()
  for (let i = 0; i < 7; i++) if (!segments[i]) { const g = geo[i]; (g[0] ? vsegPath : segPath)(ctx, g[1], g[2], g[3], g[4]) }
  ctx.fillStyle = '#222222'
  ctx.fill()
  ctx.beginPath()
  let any = false
  for (let i = 0; i < 7; i++) if (segments[i]) { any = true; const g = geo[i]; (g[0] ? vsegPath : segPath)(ctx, g[1], g[2], g[3], g[4]) }
  if (dp) { any = true; ctx.moveTo(x + dw - 1, y + dh - 8); ctx.arc(x + dw - 5, y + dh - 8, 4, 0, Math.PI * 2) }
  if (any) {
    ctx.fillStyle = color
    ctx.fill()
    if (!rc.far) {
      // 辉光：半透明粗描边代替 shadowBlur
      ctx.strokeStyle = glowBoost > 0 ? `rgba(255,220,180,${(0.25 + glowBoost * 0.5).toFixed(2)})` : 'rgba(255,120,60,0.25)'
      ctx.lineWidth = 2 + glowBoost * 3
      ctx.stroke()
    }
  }
}

function panel(ctx, b, fill = '#0f0f0f', stroke = '#333333') {
  ctx.fillStyle = fill
  roundRect(ctx, 4, 4, b.w - 8, b.h - 8, 8)
  ctx.fill()
  ctx.strokeStyle = stroke
  ctx.lineWidth = 2
  ctx.stroke()
}

export function drawSegDisplay8(ctx, comp, b, rc) {
  panel(ctx, b)
  const n = Math.min(8, Math.floor(comp.inputs.length / 4))
  const spacing = 38
  const startX = Math.max(8, (b.w - spacing * n) / 2 + 3)
  const startY = Math.max(12, (b.h - 56) / 2)
  let total = 0
  for (let i = 0; i < n; i++) {
    const v = readBits(comp, i * 4, 4)
    total = total * 16 + v
    drawSegDigit(ctx, rc, startX + i * spacing, startY, nibbleSegments(v), false, '#ff4500', 0)
  }
  const glow = segPowerOnGlow(rc, comp, total)
  if (glow > 0) {
    ctx.fillStyle = `rgba(255, 69, 0, ${(glow * 0.08).toFixed(3)})`
    roundRect(ctx, 4, 4, b.w - 8, b.h - 8, 8)
    ctx.fill()
  }
}

export function drawSegDisplay1(ctx, comp, b, rc) {
  panel(ctx, b)
  const v = readBits(comp, 0, 4)
  const glow = segPowerOnGlow(rc, comp, v)
  drawSegDigit(ctx, rc, (b.w - 32) / 2, Math.max(8, (b.h - 56) / 2), nibbleSegments(v), false, '#ff4500', glow)
}

/** 七段数码管（共阴/共阳）：悬空（Z）段熄灭；引擎未提供 signal 时用“未接线”判断 */
export function seg7Lit(comp, i, scene) {
  const inp = comp.inputs[i]
  if (!inp) return 0
  if (inp.signal === 'Z' || inp.signal === 'X') return 0
  if (inp.signal === undefined && scene && !isInputConnected(scene, comp.id, i)) return 0
  const v = inp.value ? 1 : 0
  return comp.type === 'SEG7CA' ? 1 - v : v
}

export function drawSeg7(ctx, comp, b, rc) {
  const isCA = comp.type === 'SEG7CA'
  const seg = []
  let segValue = 0
  for (let i = 0; i < 7; i++) {
    const lit = seg7Lit(comp, i, rc.scene)
    seg.push(lit)
    if (lit) segValue |= (1 << i)
  }
  const dp = comp.inputs.length > 7 ? seg7Lit(comp, 7, rc.scene) : 0
  panel(ctx, b)
  ctx.fillStyle = isCA ? '#88ccff' : '#ff8844'
  rc.t.font('10px monospace')
  rc.t.text(isCA ? 'CA' : 'CC', b.w / 2, b.h - 12, 'center', 'top')
  const glow = segPowerOnGlow(rc, comp, segValue)
  drawSegDigit(ctx, rc, (b.w - 32) / 2, Math.max(8, (b.h - 70) / 2), seg, dp, '#ff4500', glow)
}

export function drawHexDisplay(ctx, comp, b, rc) {
  panel(ctx, b)
  const value = readBits(comp, 0, Math.min(8, comp.inputs.length))
  const spacing = 38
  const startX = (b.w - spacing * 2) / 2 + 3
  const startY = (b.h - 56) / 2
  const glow = segPowerOnGlow(rc, comp, value)
  drawSegDigit(ctx, rc, startX, startY, nibbleSegments((value >> 4) & 0xF), false, '#ff4500', glow)
  drawSegDigit(ctx, rc, startX + spacing, startY, nibbleSegments(value & 0xF), false, '#ff4500', glow)
  ctx.fillStyle = '#666'
  rc.t.font('9px monospace')
  rc.t.text('HEX', b.w / 2, b.h - 4, 'center', 'bottom')
}

export function drawAsciiDisplay(ctx, comp, b, rc) {
  panel(ctx, b)
  const value = readBits(comp, 0, Math.min(7, comp.inputs.length))
  const ch = value >= 32 && value <= 126 ? String.fromCharCode(value) : ' '
  ctx.fillStyle = '#00ff00'
  rc.t.font('bold 28px "Courier New", monospace')
  rc.t.text(ch, b.w / 2, b.h / 2)
  ctx.fillStyle = '#666'
  rc.t.font('9px monospace')
  rc.t.text('ASCII ' + value, b.w / 2, b.h - 4, 'center', 'bottom')
}

export function drawBusDisplay(ctx, comp, b, rc) {
  const w = b.def.busWidth || comp.inputs.length
  const value = readBits(comp, 0, w)
  const cx = b.w / 2, cy = b.h / 2
  ctx.fillStyle = '#0a0a1a'
  roundRect(ctx, 6, 8, b.w - 12, b.h - 16, 4)
  ctx.fill()
  ctx.strokeStyle = '#00ccff'
  ctx.lineWidth = 1
  ctx.stroke()
  ctx.fillStyle = '#00ccff'
  rc.t.font('bold 18px monospace')
  rc.t.text('0x' + value.toString(16).toUpperCase().padStart(Math.ceil(w / 4), '0'), cx, cy - 6)
  ctx.fillStyle = '#888'
  rc.t.font('10px monospace')
  rc.t.text(value.toString(2).padStart(w, '0'), cx, cy + 10)
  ctx.fillStyle = '#fff'
  rc.t.font(uiFont(9))
  rc.t.text(b.def.label, 8, 2, 'left', 'top')
}

// ---- 点阵字模（模块级常量，只构建一次） ----
const CHAR_PATTERNS = {
  ' ': ['     ', '     ', '     ', '     ', '     ', '     ', '     '],
  '!': ['  X  ', '  X  ', '  X  ', '  X  ', '  X  ', '     ', '  X  '],
  '?': [' XXX ', 'X   X', '    X', '   X ', '  X  ', '     ', '  X  '],
  '-': ['     ', '     ', '     ', 'XXXXX', '     ', '     ', '     '],
  '+': ['     ', '  X  ', '  X  ', 'XXXXX', '  X  ', '  X  ', '     '],
  '=': ['     ', '     ', 'XXXXX', '     ', '     ', 'XXXXX', '     '],
  '*': ['     ', ' X X ', '  X  ', 'XXXXX', '  X  ', ' X X ', '     '],
  '.': ['     ', '     ', '     ', '     ', '     ', '     ', '  X  '],
  ':': ['     ', '     ', '  X  ', '     ', '     ', '  X  ', '     '],
  '(': ['   X ', '  X  ', '  X  ', '  X  ', '  X  ', '  X  ', '   X '],
  ')': [' X   ', '  X  ', '  X  ', '  X  ', '  X  ', '  X  ', ' X   '],
  '0': [' XXX ', 'X   X', 'X  XX', 'X X X', 'XX  X', 'X   X', ' XXX '],
  '1': ['  X  ', ' XX  ', '  X  ', '  X  ', '  X  ', '  X  ', ' XXX '],
  '2': [' XXX ', 'X   X', '    X', '   X ', '  X  ', ' X   ', 'XXXXX'],
  '3': [' XXX ', 'X   X', '    X', '  XX ', '    X', 'X   X', ' XXX '],
  '4': ['   X ', '  XX ', ' X X ', 'X  X ', 'XXXXX', '   X ', '   X '],
  '5': ['XXXXX', 'X    ', 'XXXX ', '    X', '    X', 'X   X', ' XXX '],
  '6': [' XXX ', 'X   X', 'X    ', 'XXXX ', 'X   X', 'X   X', ' XXX '],
  '7': ['XXXXX', '    X', '   X ', '  X  ', ' X   ', ' X   ', ' X   '],
  '8': [' XXX ', 'X   X', 'X   X', ' XXX ', 'X   X', 'X   X', ' XXX '],
  '9': [' XXX ', 'X   X', 'X   X', ' XXXX', '    X', 'X   X', ' XXX '],
  'A': [' XXX ', 'X   X', 'X   X', 'XXXXX', 'X   X', 'X   X', 'X   X'],
  'B': ['XXXX ', 'X   X', 'X   X', 'XXXX ', 'X   X', 'X   X', 'XXXX '],
  'C': [' XXX ', 'X   X', 'X    ', 'X    ', 'X    ', 'X   X', ' XXX '],
  'D': ['XXXX ', 'X   X', 'X   X', 'X   X', 'X   X', 'X   X', 'XXXX '],
  'E': ['XXXXX', 'X    ', 'X    ', 'XXXX ', 'X    ', 'X    ', 'XXXXX'],
  'F': ['XXXXX', 'X    ', 'X    ', 'XXXX ', 'X    ', 'X    ', 'X    '],
  'G': [' XXX ', 'X   X', 'X    ', 'X  XX', 'X   X', 'X   X', ' XXX '],
  'H': ['X   X', 'X   X', 'X   X', 'XXXXX', 'X   X', 'X   X', 'X   X'],
  'I': [' XXX ', '  X  ', '  X  ', '  X  ', '  X  ', '  X  ', ' XXX '],
  'J': ['  XXX', '    X', '    X', '    X', '    X', 'X   X', ' XXX '],
  'K': ['X   X', 'X  X ', 'X X  ', 'XX   ', 'X X  ', 'X  X ', 'X   X'],
  'L': ['X    ', 'X    ', 'X    ', 'X    ', 'X    ', 'X    ', 'XXXXX'],
  'M': ['X   X', 'XX XX', 'X X X', 'X   X', 'X   X', 'X   X', 'X   X'],
  'N': ['X   X', 'X   X', 'XX  X', 'X X X', 'X  XX', 'X   X', 'X   X'],
  'O': [' XXX ', 'X   X', 'X   X', 'X   X', 'X   X', 'X   X', ' XXX '],
  'P': ['XXXX ', 'X   X', 'X   X', 'XXXX ', 'X    ', 'X    ', 'X    '],
  'Q': [' XXX ', 'X   X', 'X   X', 'X   X', 'X X X', 'X  X ', ' XX X'],
  'R': ['XXXX ', 'X   X', 'X   X', 'XXXX ', 'X X  ', 'X  X ', 'X   X'],
  'S': [' XXXX', 'X    ', 'X    ', ' XXX ', '    X', '    X', 'XXXX '],
  'T': ['XXXXX', '  X  ', '  X  ', '  X  ', '  X  ', '  X  ', '  X  '],
  'U': ['X   X', 'X   X', 'X   X', 'X   X', 'X   X', 'X   X', ' XXX '],
  'V': ['X   X', 'X   X', 'X   X', 'X   X', 'X   X', ' X X ', '  X  '],
  'W': ['X   X', 'X   X', 'X   X', 'X   X', 'X X X', 'XX XX', 'X   X'],
  'X': ['X   X', 'X   X', ' X X ', '  X  ', ' X X ', 'X   X', 'X   X'],
  'Y': ['X   X', 'X   X', ' X X ', '  X  ', '  X  ', '  X  ', '  X  '],
  'Z': ['XXXXX', '    X', '   X ', '  X  ', ' X   ', 'X    ', 'XXXXX']
}
const CHAR_ORDER = [' ', '!', '(', ')', '*', '+', '-', '.', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', ':', '=',
  '?', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S',
  'T', 'U', 'V', 'W', 'X', 'Y', 'Z']

function glyphRows(glyph) {
  const rows = new Array(16).fill(0)
  for (let r = 0; r < glyph.length; r++) {
    let v = 0
    for (let c = 0; c < 5; c++) if (glyph[r][c] === 'X') v |= (1 << (15 - (5 + c)))
    rows[r] = v
  }
  return rows
}
export const DOTMATRIX_ROM = Object.freeze(CHAR_ORDER.map(ch => Object.freeze(glyphRows(CHAR_PATTERNS[ch]))))
const EMPTY16 = Object.freeze(new Array(16).fill(0))

export function drawDotMatrix16(ctx, comp, b, rc) {
  const pad = 8
  const gw = b.w - pad * 2, gh = b.h - pad * 2 - 20
  const cw = gw / 16, ch = gh / 16
  panel(ctx, b, '#0a0a0a')
  const address = readBits(comp, 0, Math.min(4, comp.inputs.length))
  const rom = comp.charROM || DOTMATRIX_ROM
  const data = rom[address] || EMPTY16
  const on = new Path2D()
  const off = new Path2D()
  for (let r = 0; r < 16; r++) {
    const row = data[r] || 0
    for (let c = 0; c < 16; c++) {
      const x = pad + c * cw + 1, y = pad + r * ch + 1
      if ((row >> (15 - c)) & 1) addRoundRect(on, x, y, cw - 2, ch - 2, 2)
      else off.rect(x, y, cw - 2, ch - 2)
    }
  }
  ctx.fillStyle = '#1a1a1a'
  ctx.fill(off)
  ctx.fillStyle = '#00ff88'
  ctx.fill(on)
  if (!rc.far) {
    ctx.strokeStyle = 'rgba(0,255,136,0.3)'
    ctx.lineWidth = 2
    ctx.stroke(on)
  }
  ctx.fillStyle = '#666'
  rc.t.font('10px monospace')
  rc.t.text(`ADDR:${address}`, b.w / 2, b.h - 6, 'center', 'alphabetic')
}

export function drawPixelDisplay(ctx, comp, b, rc) {
  const cols = 10, rows = 20, pad = 10, footer = 20
  const gw = b.w - pad * 2, gh = b.h - pad * 2 - footer
  const cw = gw / cols, ch = gh / rows
  const pixels = comp.state && Array.isArray(comp.state.pixels) ? comp.state.pixels : []
  ctx.fillStyle = '#07110f'
  roundRect(ctx, 4, 4, b.w - 8, b.h - 8, 6)
  ctx.fill()
  ctx.strokeStyle = '#24584b'
  ctx.lineWidth = 2
  ctx.stroke()
  const on = new Path2D()
  const off = new Path2D()
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = pad + c * cw + 1, y = pad + r * ch + 1
      if (pixels[r * cols + c]) addRoundRect(on, x, y, cw - 2, ch - 2, 2)
      else off.rect(x, y, cw - 2, ch - 2)
    }
  }
  ctx.fillStyle = '#11231e'
  ctx.fill(off)
  ctx.fillStyle = '#43e59f'
  ctx.fill(on)
  if (!rc.far) {
    ctx.strokeStyle = 'rgba(67,229,159,0.3)'
    ctx.lineWidth = 2
    ctx.stroke(on)
  }
  ctx.fillStyle = '#6fae9b'
  rc.t.font('10px monospace')
  rc.t.text('10 x 20 FRAMEBUFFER', b.w / 2, b.h - 10)
}

const LCD_EMPTY = '                '
/** LCD1602：只渲染 comp.lcdBuffer（指令解析由仿真引擎负责） */
export function drawLCD1602(ctx, comp, b, rc) {
  const lw = Math.min(300, b.w - 20), lh = 70
  const x = (b.w - lw) / 2, y = Math.max(10, (b.h - lh) / 2)
  ctx.fillStyle = '#1a1a1a'
  roundRect(ctx, x - 4, y - 4, lw + 8, lh + 8, 10)
  ctx.fill()
  ctx.strokeStyle = '#444444'
  ctx.lineWidth = 3
  ctx.stroke()
  ctx.fillStyle = cachedLinearGradient(ctx, 'lcd', x, y, x, y + lh, [[0, '#002200'], [1, '#001500']])
  roundRect(ctx, x, y, lw, lh, 6)
  ctx.fill()
  const cell = new Path2D()
  for (let row = 0; row < 2; row++) for (let col = 0; col < 16; col++) cell.rect(x + 10 + col * 18, y + 12 + row * 30, 12, 22)
  ctx.fillStyle = 'rgba(0,51,0,0.19)'
  ctx.fill(cell)
  const buf = comp.lcdBuffer
  if (buf) {
    ctx.fillStyle = '#00cc00'
    rc.t.font('bold 18px "Courier New", monospace')
    for (let row = 0; row < 2; row++) {
      const line = buf[row] || LCD_EMPTY
      for (let col = 0; col < 16 && col < line.length; col++) {
        const c = line[col]
        if (c && c !== ' ') rc.t.text(c, x + 11 + col * 18, y + 14 + row * 30, 'left', 'top')
      }
    }
  }
}

export function drawBCD7Seg(ctx, comp, b, rc) {
  ctx.fillStyle = '#fff'
  rc.t.font(uiFont(11, true))
  rc.t.text('BCD', b.w / 2, b.h / 2 - 8)
  rc.t.text('7SEG', b.w / 2, b.h / 2 + 8)
  // 引脚文字使用布局后的端口坐标，与端口精确对齐
  ctx.fillStyle = '#888'
  rc.t.font('10px monospace')
  const lay = b.layout
  for (let i = 0; i < lay.inputs.length; i++) {
    const p = lay.inputs[i]
    if (p.side === 'left') rc.t.text(getPortLabel(comp, i, false, b.def), 10, p.y, 'left', 'middle')
  }
  for (let i = 0; i < lay.outputs.length; i++) {
    const p = lay.outputs[i]
    if (p.side === 'right') rc.t.text(getPortLabel(comp, i, true, b.def), b.w - 10, p.y, 'right', 'middle')
  }
}

export function drawLedBar(ctx, comp, b, rc) {
  const n = comp.inputs.length
  const lay = b.layout
  const cx = b.w / 2 + 6
  // 颜色属性与 LED 一致：颜色名（red/green/…）或 #RRGGBB
  const color = resolveLedColor(comp)
  const on = new Path2D(), off = new Path2D()
  for (let i = 0; i < n; i++) {
    const p = lay.inputs[i]
    const cy = p ? p.y : (b.h / (n + 1)) * (i + 1)
    const r = Math.min(8, b.w / 5)
    const path = comp.inputs[i].value ? on : off
    path.moveTo(cx + r, cy)
    path.arc(cx, cy, r, 0, Math.PI * 2)
  }
  ctx.fillStyle = '#333333'
  ctx.fill(off)
  ctx.fillStyle = color
  ctx.fill(on)
  if (!rc.far) {
    ctx.strokeStyle = hexToRgba(color, 0.3)
    ctx.lineWidth = 3
    ctx.stroke(on)
  }
  ctx.fillStyle = '#888'
  rc.t.font('10px monospace')
  for (let i = 0; i < n; i++) {
    const p = lay.inputs[i]
    if (p) rc.t.text(getPortLabel(comp, i, false, b.def), 10, p.y, 'left', 'middle')
  }
}

// ---- 示波器（多通道） ----
export const SCOPE_COLORS = ['#00ff00', '#ffd400', '#00d0ff', '#ff5ad1']
const SCOPE_SAMPLES = 128

/**
 * 示波器要显示的各通道采样（与引擎 SCOPE.tick 一致）：
 * 通道数 = props.channels（1-4，缺省 1）；通道 0 = state.history（兼容旧存档），通道 k = state.channels[k]。
 * 缺少的通道（旧存档/尚未采样）返回空数组。
 * @returns {number[][]}
 */
export function scopeTraces(comp) {
  const raw = Math.floor(Number(comp && comp.props && comp.props.channels) || 1)
  const n = Math.min(4, Math.max(1, raw))
  const st = comp && comp.state && typeof comp.state === 'object' ? comp.state : {}
  const chans = Array.isArray(st.channels) ? st.channels : []
  const out = []
  for (let k = 0; k < n; k++) {
    const h = k === 0 ? (Array.isArray(st.history) ? st.history : chans[0]) : chans[k]
    out.push(Array.isArray(h) ? h : [])
  }
  return out
}

export function drawScope(ctx, comp, b, rc) {
  const px = 4, py = 4, pw = b.w - 8, ph = b.h - 8
  ctx.fillStyle = '#000000'
  roundRect(ctx, px, py, pw, ph, 4)
  ctx.fill()
  ctx.strokeStyle = '#333333'
  ctx.lineWidth = 1
  ctx.stroke()
  const traces = scopeTraces(comp)
  const n = traces.length
  const ix = px + 4, iy = py + 14, iw = pw - 8, ih = ph - 18
  const laneH = ih / n
  // 每条通道一个泳道：中线网格 + 方波轨迹
  ctx.strokeStyle = '#0a330a'
  ctx.beginPath()
  for (let k = 0; k < n; k++) {
    const mid = iy + laneH * (k + 0.5)
    ctx.moveTo(ix, mid)
    ctx.lineTo(ix + iw, mid)
    if (k > 0) { ctx.moveTo(ix, iy + laneH * k); ctx.lineTo(ix + iw, iy + laneH * k) }
  }
  ctx.stroke()
  const pad = Math.min(4, laneH / 6)
  ctx.lineWidth = n > 2 ? 1 : 1.5
  for (let k = 0; k < n; k++) {
    const hist = traces[k]
    if (hist.length < 2) continue
    const m = Math.min(hist.length, SCOPE_SAMPLES)
    const top = iy + laneH * k + pad, bot = iy + laneH * (k + 1) - pad
    ctx.strokeStyle = SCOPE_COLORS[k % SCOPE_COLORS.length]
    ctx.beginPath()
    let prevY = 0
    for (let i = 0; i < m; i++) {
      const x = ix + (i / (SCOPE_SAMPLES - 1)) * iw
      const y = hist[hist.length - m + i] ? top : bot
      if (i === 0) ctx.moveTo(x, y)
      else { if (y !== prevY) ctx.lineTo(x, prevY); ctx.lineTo(x, y) }
      prevY = y
    }
    ctx.stroke()
  }
  ctx.fillStyle = SCOPE_COLORS[0]
  rc.t.font('10px monospace')
  rc.t.text('SCOPE', 8, 6, 'left', 'top')
  if (n > 1 && !rc.far) {
    rc.t.font('9px monospace')
    for (let k = 0; k < n; k++) {
      ctx.fillStyle = SCOPE_COLORS[k % SCOPE_COLORS.length]
      rc.t.text(`CH${k}`, ix + iw - 2, iy + laneH * k + 2, 'right', 'top')
    }
  }
}

// ---- 4x4 键盘 ----
export const KEYPAD_LABELS = [
  ['1', '2', '3', 'A'],
  ['4', '5', '6', 'B'],
  ['7', '8', '9', 'C'],
  ['*', '0', '#', 'D']
]
const KEYPAD_PAD = 20

/** 局部坐标 → 按键 {r,c}，未命中返回 null（绘制与点击共用） */
export function keypadCellAt(w, h, lx, ly) {
  const gw = w - KEYPAD_PAD * 2, gh = h - KEYPAD_PAD * 2
  const cw = gw / 4, ch = gh / 4
  const c = Math.floor((lx - KEYPAD_PAD) / cw)
  const r = Math.floor((ly - KEYPAD_PAD) / ch)
  if (r < 0 || r > 3 || c < 0 || c > 3) return null
  return { r, c }
}

export function isKeyPressed(comp, r, c) {
  const p = comp.state && comp.state.pressed
  return Array.isArray(p) && Array.isArray(p[r]) ? !!p[r][c] : false
}

export function drawKeypad4x4(ctx, comp, b, rc) {
  const gw = b.w - KEYPAD_PAD * 2, gh = b.h - KEYPAD_PAD * 2
  const cw = gw / 4, ch = gh / 4
  rc.t.font('bold 12px monospace')
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      const bx = KEYPAD_PAD + c * cw, by = KEYPAD_PAD + r * ch
      const down = isKeyPressed(comp, r, c)
      ctx.fillStyle = down ? '#ffaa00' : '#3a3a3a'
      roundRect(ctx, bx + 3, by + 3, cw - 6, ch - 6, 6)
      ctx.fill()
      ctx.strokeStyle = down ? '#fff' : '#666'
      ctx.lineWidth = 1
      ctx.stroke()
      ctx.fillStyle = down ? '#000' : '#fff'
      rc.t.text(KEYPAD_LABELS[r][c], bx + cw / 2, by + ch / 2)
    }
  }
}
