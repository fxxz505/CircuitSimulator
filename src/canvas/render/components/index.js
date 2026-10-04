// 元件绘制注册表：drawComponent 按类型查表，替代原来 30+ 个 if 分支
// 每个元件在“已应用旋转/翻转”的局部坐标系中绘制外壳、内容和端口；端口悬停标签在世界坐标绘制（见 overlays）

import * as basic from './basic.js'
import * as disp from './displays.js'
import * as cpu from './cpu.js'
import { roundRect, hexToRgba } from '../primitives.js'
import { WIRE_COLORS, UI_COLORS, uiFont } from '../../theme.js'
import { getPortLayout } from '../../geometry/portLayout.js'
import { multiply } from '../../geometry/transform.js'
import { portKey } from '../../scene/sceneIndex.js'

/**
 * 注册表项：
 * - draw(ctx, comp, b, rc)  元件专属内容
 * - shell: { fill, stroke, radius } 外壳配色（false 表示不画外壳）
 * - hideLabel: 不在中心绘制 def.label
 * - waveform: 在下方绘制波形历史条
 * - noPinNumbers: 不绘制引脚编号（元件自己画了引脚名）
 */
export const COMPONENT_RENDERERS = {
  SWITCH: { draw: basic.drawSwitch, hideLabel: true },
  LED: { draw: basic.drawLED, hideLabel: true },
  CLOCK: { draw: basic.drawClock, hideLabel: true, waveform: true },
  OSCILLATOR: { draw: basic.drawOscillator, hideLabel: true, waveform: true },
  CONST0: { draw: basic.drawConst0, hideLabel: true },
  CONST1: { draw: basic.drawConst1, hideLabel: true },
  TEXT: { draw: basic.drawText, hideLabel: true },
  GND: { draw: basic.drawPowerSource, hideLabel: true },
  VCC: { draw: basic.drawPowerSource, hideLabel: true },
  PULLUP: { draw: basic.drawPowerSource, hideLabel: true },
  PULLDOWN: { draw: basic.drawPowerSource, hideLabel: true },
  BUTTON: { draw: basic.drawButton, hideLabel: true },
  DIPSW4: { draw: basic.drawDipSwitch, hideLabel: true, noPinNumbers: true },
  TJUNCTION: { draw: basic.drawJunction, hideLabel: true, shell: { fill: '#1a1a1a', stroke: '#666', radius: 6 } },
  CROSSJUNCTION: { draw: basic.drawJunction, hideLabel: true, shell: { fill: '#1a1a1a', stroke: '#666', radius: 6 } },

  SEGDISPLAY8: { draw: disp.drawSegDisplay8, hideLabel: true },
  SEGDISPLAY1: { draw: disp.drawSegDisplay1, hideLabel: true },
  DOTMATRIX16: { draw: disp.drawDotMatrix16, hideLabel: true },
  PIXEL_DISPLAY_10X20: { draw: disp.drawPixelDisplay, hideLabel: true },
  LCD1602: { draw: disp.drawLCD1602, hideLabel: true },
  BUS4: { draw: disp.drawBusDisplay, hideLabel: true },
  BUS8: { draw: disp.drawBusDisplay, hideLabel: true },
  BCD7SEG: { draw: disp.drawBCD7Seg, hideLabel: true, noPinNumbers: true },
  SEG7CC: { draw: disp.drawSeg7, hideLabel: true },
  SEG7CA: { draw: disp.drawSeg7, hideLabel: true },
  HEXDISPLAY: { draw: disp.drawHexDisplay, hideLabel: true },
  ASCII_DISPLAY: { draw: disp.drawAsciiDisplay, hideLabel: true },
  LED_BAR8: { draw: disp.drawLedBar, hideLabel: true, noPinNumbers: true },
  SCOPE: { draw: disp.drawScope, hideLabel: true },
  KEYPAD_4x4: { draw: disp.drawKeypad4x4, hideLabel: true },

  CPU: { draw: cpu.drawCPU, hideLabel: true, noPinNumbers: true, shell: { fill: '#1a1a3a', stroke: '#6644cc' } },
  INSTRUCTION_EXECUTOR: { draw: cpu.drawInstructionExecutor, hideLabel: true, noPinNumbers: true, shell: { fill: '#2a1a0a', stroke: '#cc6633' } },
  ROM256: { draw: cpu.drawROM256, hideLabel: true, shell: { fill: '#1a2a1a', stroke: '#44aa44' } },
  ROM32K: { draw: cpu.drawMemory32K, hideLabel: true, noPinNumbers: true },
  SRAM32K: { draw: cpu.drawMemory32K, hideLabel: true, noPinNumbers: true },
  CLOCKDIVIDER: { draw: cpu.drawClockDivider, hideLabel: true, waveform: true, noPinNumbers: true, shell: { fill: '#2a1a2a', stroke: '#aa44aa', radius: 8 } },
  IO_BRIDGE: { draw: cpu.drawIOBridge, hideLabel: true, noPinNumbers: true, shell: { fill: '#2a1a0a', stroke: '#e67e22' } },
  EXT_RAM: { draw: cpu.drawExtRam, hideLabel: true, noPinNumbers: true },
  IO_PORT: { draw: cpu.drawIoPort, hideLabel: true, noPinNumbers: true },
  TIMER: { draw: cpu.drawTimer, hideLabel: true, noPinNumbers: true }
}

const DEFAULT_ENTRY = {}

/** 双击可配置的元件（悬停时显示齿轮提示） */
export const CONFIGURABLE_TYPES = new Set([
  'CLOCK', 'OSCILLATOR', 'CLOCKDIVIDER',
  'CPU', 'INSTRUCTION_EXECUTOR', 'ROM256',
  'ROM164', 'RAM164', 'EXT_RAM', 'ROM32K', 'SRAM32K',
  'DOTMATRIX16',
  'COUNTER4', 'RING4', 'SHIFT4', 'REG4',
  'LCD1602', 'SEGDISPLAY8', 'SEGDISPLAY1',
  'IO_PORT', 'TIMER', 'IO_BRIDGE',
  'TEXT'
])

function shouldHideLabel(entry, def) {
  return !!(entry.hideLabel || def.isSegDisplay || def.isSegDisplay1 || def.isSegDisplay7 || def.isBusDisplay ||
    def.isDotMatrix || def.isPixelDisplay || def.isLCD || def.isText || def.isConstant)
}

const SIDE_DIR = { left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1] }

function drawPorts(ctx, comp, b, rc, entry) {
  const scene = rc.scene
  const hp = rc.hover.port
  const showDetails = !rc.far
  const lay = b.layout
  for (let pass = 0; pass < 2; pass++) {
    const isOut = pass === 1
    const list = isOut ? lay.outputs : lay.inputs
    const pins = isOut ? comp.outputs : comp.inputs
    const connSet = isOut ? scene.connectedOut : scene.connectedIn
    const multi = pins.length > 1 && showDetails && !entry.noPinNumbers
    for (let i = 0; i < list.length; i++) {
      const p = list[i]
      const pin = pins[i]
      if (!p || !pin) continue
      const val = pin.value
      const sig = pin.signal
      const hovered = !!hp && hp.component === comp && hp.portIndex === i && !!hp.isOutput === isOut
      const connected = connSet.has(portKey(comp.id, i))
      const sz = hovered ? (isOut ? 9 : 10) : 7
      const d = SIDE_DIR[p.side] || SIDE_DIR.left
      if (hovered) {
        ctx.fillStyle = 'rgba(0,120,212,0.25)'
        ctx.beginPath()
        ctx.arc(p.x, p.y, 14, 0, Math.PI * 2)
        ctx.fill()
      } else if (connected && val && showDetails) {
        // 高电平辉光：半透明外圈代替 shadowBlur
        ctx.fillStyle = 'rgba(0,255,0,0.18)'
        ctx.beginPath()
        ctx.arc(p.x, p.y, sz + 4, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.fillStyle = sig === 'X' ? WIRE_COLORS.xState : val ? WIRE_COLORS.portHigh : (connected ? WIRE_COLORS.portLow : WIRE_COLORS.portUnconnected)
      ctx.globalAlpha = connected ? 1 : 0.5
      ctx.beginPath()
      if (isOut) ctx.arc(p.x, p.y, sz, 0, Math.PI * 2)
      else ctx.rect(p.x - sz, p.y - sz, sz * 2, sz * 2)
      ctx.fill()
      ctx.strokeStyle = hovered ? WIRE_COLORS.portHover : '#888'
      ctx.lineWidth = hovered ? 3 : 2
      if (!connected) ctx.setLineDash([3, 2])
      ctx.stroke()
      if (!connected) ctx.setLineDash([])
      ctx.globalAlpha = 1
      if (showDetails) {
        // 方向标记（指向外侧）
        const px = -d[1], py = d[0]
        ctx.fillStyle = '#333'
        ctx.beginPath()
        ctx.moveTo(p.x + d[0] * (sz + 3), p.y + d[1] * (sz + 3))
        ctx.lineTo(p.x + d[0] * sz + px * 3, p.y + d[1] * sz + py * 3)
        ctx.lineTo(p.x + d[0] * sz - px * 3, p.y + d[1] * sz - py * 3)
        ctx.closePath()
        ctx.fill()
      }
      if (multi) {
        ctx.fillStyle = '#888'
        rc.t.font('8px Consolas, monospace')
        const tx = p.x - d[0] * (sz + 3), ty = p.y - d[1] * (sz + 3)
        const align = d[0] < 0 ? 'left' : d[0] > 0 ? 'right' : 'center'
        const base = d[1] < 0 ? 'top' : d[1] > 0 ? 'bottom' : 'middle'
        rc.t.text(String(i + 1), tx, ty, align, base)
      }
    }
  }
}

function drawBrackets(ctx, comp, b) {
  const lay = b.layout
  const groups = [[lay.inputs, 'left', -14, -1], [lay.outputs, 'right', b.w + 14, 1]]
  ctx.strokeStyle = '#888'
  ctx.lineWidth = 1.5
  for (const [list, side, x, dir] of groups) {
    let n = 0, minY = Infinity, maxY = -Infinity
    for (const p of list) {
      if (p && p.side === side) { n++; if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y }
    }
    if (n < 4) continue
    ctx.beginPath()
    ctx.moveTo(x, minY - 4)
    ctx.lineTo(x + 4 * dir, minY - 4)
    ctx.lineTo(x + 4 * dir, maxY + 4)
    ctx.lineTo(x, maxY + 4)
    ctx.stroke()
  }
}

function drawCustomExpanded(ctx, comp, b, rc, isSelected) {
  const def = b.def
  ctx.fillStyle = '#252525'
  ctx.strokeStyle = isSelected ? UI_COLORS.selection : def.color
  ctx.lineWidth = isSelected ? 4 : 2
  roundRect(ctx, 0, 0, b.w, b.h, 10)
  ctx.fill()
  ctx.stroke()
  const data = def.customData
  if (!data) return
  const byId = new Map()
  for (const ic of data.internalComponents || []) byId.set(ic.id, ic)
  ctx.strokeStyle = '#666'
  ctx.lineWidth = 2
  ctx.beginPath()
  for (const w of data.internalWires || []) {
    const f = byId.get(w.from.componentId), t = byId.get(w.to.componentId)
    if (!f || !t) continue
    const fl = getPortLayout(f).outputs[w.from.port] || { x: 0, y: 0 }
    const tl = getPortLayout(t).inputs[w.to.port] || { x: 0, y: 0 }
    ctx.moveTo(f.x + fl.x, f.y + fl.y)
    for (const p of w.points || []) ctx.lineTo(p.x, p.y)
    ctx.lineTo(t.x + tl.x, t.y + tl.y)
  }
  ctx.stroke()
  rc.t.font(uiFont(11, true))
  for (const ic of data.internalComponents || []) {
    const icDef = rc.scene.defOf(ic.type)
    if (!icDef) continue
    const s = getPortLayout(ic, icDef)
    ctx.fillStyle = '#2d2d2d'
    ctx.strokeStyle = icDef.color
    ctx.lineWidth = 2
    roundRect(ctx, ic.x, ic.y, s.width, s.height, 8)
    ctx.fill()
    ctx.stroke()
    if (!icDef.isText && !icDef.isConstant) {
      ctx.fillStyle = '#888'
      rc.t.text(icDef.label || ic.type, ic.x + s.width / 2, ic.y + s.height / 2)
    }
  }
}

/**
 * 绘制单个元件（外壳 + 专属图形 + 端口），全部在局部坐标系中完成
 * 调用前 ctx 处于视图变换；调用后恢复到视图变换
 */
export function drawComponent(rc, comp) {
  const ctx = rc.ctx
  const g = rc.scene.geom.get(comp)
  if (!g || !g.def) return
  const def = g.def
  const m = multiply(rc.viewMatrix, g.m)
  ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5])
  const b = { w: g.w, h: g.h, def, layout: g.layout }
  const entry = COMPONENT_RENDERERS[comp.type] || DEFAULT_ENTRY
  const isSelected = rc.sel.comps.has(comp)
  const hovered = rc.hover.comp === comp

  if (def.isCustom && comp.expanded) {
    drawCustomExpanded(ctx, comp, b, rc, isSelected)
  } else if (entry.shell !== false) {
    const sh = entry.shell || {}
    const r = sh.radius != null ? sh.radius : 10
    roundRect(ctx, 0, 0, b.w, b.h, r)
    ctx.fillStyle = sh.fill || UI_COLORS.shellFill
    ctx.fill()
    if (isSelected && !rc.far) {
      // 选中辉光：半透明粗描边代替 shadowBlur
      ctx.strokeStyle = 'rgba(0,120,212,0.35)'
      ctx.lineWidth = 10
      ctx.stroke()
    }
    ctx.strokeStyle = isSelected ? UI_COLORS.selection : (sh.stroke || def.color || '#888')
    ctx.lineWidth = isSelected ? 4 : 2
    ctx.stroke()
    if (hovered && !isSelected) {
      ctx.strokeStyle = 'rgba(74,158,255,0.6)'
      ctx.lineWidth = 2
      roundRect(ctx, -2, -2, b.w + 4, b.h + 4, r + 2)
      ctx.stroke()
    }
    if (!shouldHideLabel(entry, def)) {
      ctx.fillStyle = '#fff'
      rc.t.font(uiFont(14, true))
      rc.t.text(def.label || comp.type, b.w / 2, b.h / 2)
    }
    if (def.isCustom) {
      ctx.fillStyle = '#666'
      rc.t.font(uiFont(12))
      rc.t.text('双击展开', b.w - 10, b.h - 10, 'right', 'bottom')
    }
    if (entry.draw) entry.draw(ctx, comp, b, rc)
    if (hovered && CONFIGURABLE_TYPES.has(comp.type)) {
      ctx.fillStyle = 'rgba(0, 120, 212, 0.85)'
      ctx.beginPath()
      ctx.arc(b.w - 14, 4, 8, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#fff'
      rc.t.font(uiFont(11, true))
      rc.t.text('⚙', b.w - 14, 5)
    }
  }

  if (entry.waveform && !rc.far) cpu.drawWaveformHistory(ctx, comp, b, rc)
  cpu.drawSequentialState(ctx, comp, b, rc)
  drawPorts(ctx, comp, b, rc, entry)
  if (!rc.far) drawBrackets(ctx, comp, b)

  const v = rc.viewMatrix
  ctx.setTransform(v[0], v[1], v[2], v[3], v[4], v[5])
}

export { hexToRgba }
