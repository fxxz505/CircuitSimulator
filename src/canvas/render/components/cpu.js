// CPU / 存储器 / I/O 外设 / 时序元件的绘制（局部坐标）
// 外壳由注册表统一绘制（各类型通过 shell 选项指定配色），这里只画内容，避免外壳重复绘制

import { roundRect, fmtHex } from '../primitives.js'
import { uiFont } from '../../theme.js'
import { getPortLabel } from '../../geometry/portLayout.js'
import { disassemble, REGISTER_NAMES, SP_INDEX } from '../../../sim/isa.js'
import { isLegacyCpuState, migrateCpuState } from '../../../sim/cpu.js'
import { getBasePort } from '../../../sim/peripherals.js'

/** 在元件内侧、与端口对齐的位置绘制引脚名（左/右两侧） */
export function drawPinLabels(ctx, comp, b, rc, opt = {}) {
  const inColor = opt.inColor || '#aaccff'
  const outColor = opt.outColor || '#ffccaa'
  const inset = opt.inset != null ? opt.inset : 8
  rc.t.font(opt.font || uiFont(10))
  const lay = b.layout
  ctx.fillStyle = inColor
  for (let i = 0; i < lay.inputs.length; i++) {
    const p = lay.inputs[i]
    const s = getPortLabel(comp, i, false, b.def)
    if (p.side === 'left') rc.t.text(s, inset, p.y, 'left', 'middle')
    else if (p.side === 'right') rc.t.text(s, b.w - inset, p.y, 'right', 'middle')
    else if (p.side === 'top') rc.t.text(s, p.x, inset, 'center', 'top')
    else rc.t.text(s, p.x, b.h - inset, 'center', 'bottom')
  }
  ctx.fillStyle = outColor
  for (let i = 0; i < lay.outputs.length; i++) {
    const p = lay.outputs[i]
    const s = getPortLabel(comp, i, true, b.def)
    if (p.side === 'right') rc.t.text(s, b.w - inset, p.y, 'right', 'middle')
    else if (p.side === 'left') rc.t.text(s, inset, p.y, 'left', 'middle')
    else if (p.side === 'top') rc.t.text(s, p.x, inset, 'center', 'top')
    else rc.t.text(s, p.x, b.h - inset, 'center', 'bottom')
  }
}

/** 画布上的简短反汇编（与调试器同源：src/sim/isa.js） */
export function decodeAsmShort(instruction) {
  return disassemble((instruction || 0) & 0xFFFF)
}

/** 新版 CPU 状态（src/sim/cpu.js）；旧存档状态在首次仿真时迁移，这里防御性地按只读方式转换 */
function cpuStateOf(comp) {
  const s = comp.state
  if (!s || typeof s !== 'object') return null
  return isLegacyCpuState(s) ? migrateCpuState(s) : s
}

function drawCpuCore(ctx, comp, b, rc, title, accent) {
  const s = cpuStateOf(comp)
  const running = !!(s && s.running && !s.halted)
  if (running) {
    ctx.fillStyle = 'rgba(0,255,0,0.06)'
    roundRect(ctx, 0, 0, b.w, b.h, 10)
    ctx.fill()
  } else if (s && (s.halted || s.error)) {
    ctx.fillStyle = 'rgba(255,0,0,0.06)'
    roundRect(ctx, 0, 0, b.w, b.h, 10)
    ctx.fill()
  }
  ctx.fillStyle = '#ffffff'
  rc.t.font(uiFont(10, true))
  rc.t.text(title, b.w / 2, 12)
  if (rc.far) return
  drawPinLabels(ctx, comp, b, rc, { inset: 6, font: uiFont(9) })
  if (!s) return
  // 寄存器 R0-R7（R7 兼作 SP），在两侧引脚标签之间居中显示
  const startY = 32
  rc.t.font(uiFont(10))
  for (let i = 0; i < REGISTER_NAMES.length; i++) {
    const ry = startY + i * 14
    if (ry > b.h - 52) break
    ctx.fillStyle = accent
    rc.t.text(i === SP_INDEX ? 'SP' : REGISTER_NAMES[i], b.w / 2 - 26, ry, 'left', 'middle')
    ctx.fillStyle = '#00ff00'
    rc.t.text(fmtHex(s.regs[i] || 0), b.w / 2 + 26, ry, 'right', 'middle')
  }
  // 标志 Z/C/N/V + IE
  const f = s.flags || {}
  rc.t.font(uiFont(8))
  const items = [['Z', f.Z], ['C', f.C], ['N', f.N], ['V', f.V], ['IE', s.ie]]
  let x = b.w / 2 - 28
  for (const [n, v] of items) {
    ctx.fillStyle = v ? '#00ff00' : '#555'
    rc.t.text(n, x, b.h - 38, 'center', 'middle')
    x += n.length > 1 ? 16 : 12
  }
  // 当前指令（上一条已取指的 IR）与 PC
  ctx.fillStyle = s.error ? '#ff6b6b' : '#aaa'
  rc.t.text(s.error ? '错误停机' : decodeAsmShort(s.ir), b.w / 2, b.h - 24)
  ctx.fillStyle = '#ffaa00'
  rc.t.font(uiFont(8, true))
  rc.t.text('PC=' + fmtHex(s.pc & 0xFF), b.w / 2, b.h - 11)
  ctx.fillStyle = running ? '#00ff00' : (s.halted ? '#ff4444' : '#555')
  ctx.beginPath()
  ctx.arc(b.w - 12, 12, 3, 0, Math.PI * 2)
  ctx.fill()
}

export function drawCPU(ctx, comp, b, rc) {
  drawCpuCore(ctx, comp, b, rc, 'CPU', '#00ffff')
}

export function drawInstructionExecutor(ctx, comp, b, rc) {
  drawCpuCore(ctx, comp, b, rc, 'EXEC', '#ffaa00')
}

export function drawROM256(ctx, comp, b, rc) {
  ctx.fillStyle = '#fff'
  rc.t.font(uiFont(14, true))
  rc.t.text('ROM 256', b.w / 2, 20)
  ctx.fillStyle = '#888'
  rc.t.font('10px monospace')
  rc.t.text('ADDR', 8, b.h / 2 - 10, 'left', 'middle')
  rc.t.text('DATA', b.w - 8, b.h / 2 - 10, 'right', 'middle')
  ctx.fillStyle = '#666'
  rc.t.font('9px monospace')
  rc.t.text('256×16bit', b.w / 2, b.h - 12)
}

export function drawMemory32K(ctx, comp, b, rc) {
  ctx.fillStyle = '#fff'
  rc.t.font(uiFont(12, true))
  rc.t.text(comp.type === 'ROM32K' ? 'ROM 32K' : 'SRAM 32K', b.w / 2, 18)
  if (!rc.far) drawPinLabels(ctx, comp, b, rc, { inset: 6, font: uiFont(8) })
  ctx.fillStyle = '#666'
  rc.t.font('9px monospace')
  rc.t.text('双击编辑', b.w / 2, b.h - 12)
}

export function drawClockDivider(ctx, comp, b, rc) {
  const divideBy = (comp.props && comp.props.divideBy) || comp.divideBy || 2
  ctx.fillStyle = '#fff'
  rc.t.font(uiFont(11, true))
  rc.t.text('÷' + divideBy, b.w / 2, b.h / 2)
  drawPinLabels(ctx, comp, b, rc, { inColor: '#aaa', outColor: '#aaa', inset: 6 })
  const out = comp.state && comp.state.output
  ctx.fillStyle = out ? '#00ff00' : '#555'
  ctx.beginPath()
  ctx.arc(b.w - 10, 10, 4, 0, Math.PI * 2)
  ctx.fill()
}

export function drawIOBridge(ctx, comp, b, rc) {
  ctx.fillStyle = '#ffffff'
  rc.t.font(uiFont(10, true))
  rc.t.text('IODEC', b.w / 2, 12)
  drawPinLabels(ctx, comp, b, rc)
  const s = comp.state
  if (!s || rc.far) return
  const mask = (comp.props && Number.isInteger(comp.props.mask)) ? comp.props.mask : 0xF0
  ctx.fillStyle = '#ffaa00'
  rc.t.font(uiFont(9))
  rc.t.text(`0x${fmtHex(getBasePort(comp, 0) & mask)}/${fmtHex(mask)}`, b.w / 2, 30)
  rc.t.text(`写入: ${s.writeCount || 0}`, b.w / 2, 44)
  const log = Array.isArray(s.log) ? s.log.slice(-3) : []
  let yy = 60
  rc.t.font(uiFont(7))
  for (const e of log) {
    ctx.fillStyle = '#88ffff'
    rc.t.text(`0x${fmtHex(e.port)}`, b.w / 2 - 14, yy, 'right', 'middle')
    ctx.fillStyle = '#00ff00'
    rc.t.text(`=0x${fmtHex(e.value)}`, b.w / 2 - 10, yy, 'left', 'middle')
    yy += 12
  }
  ctx.fillStyle = s.cs ? '#00ff00' : '#555'
  ctx.beginPath()
  ctx.arc(b.w - 12, 12, 3, 0, Math.PI * 2)
  ctx.fill()
}

function infoLine(ctx, rc, text, y) {
  ctx.fillStyle = '#999'
  rc.t.font('10px monospace')
  rc.t.text(text, 0, y, 'left', 'top')
}

export function drawExtRam(ctx, comp, b, rc) {
  ctx.fillStyle = '#ffffff'
  rc.t.font(uiFont(10, true))
  rc.t.text('RAM', b.w / 2, 12)
  drawPinLabels(ctx, comp, b, rc)
  if (rc.far) return
  const s = comp.state || {}
  const addr = s.addressReg || 0
  const data = Array.isArray(s.memory) ? (s.memory[addr] || 0) : 0
  const ctrl = s.controlReg || 0
  infoLine(ctx, rc, `@0x${fmtHex(getBasePort(comp, 0x80))} ADDR:0x${fmtHex(addr)} DATA:0x${fmtHex(data)} CTRL:0x${fmtHex(ctrl)}`, b.h + 4)
  if (Array.isArray(s.memory)) {
    infoLine(ctx, rc, `MEM:[${s.memory.slice(0, 8).map(v => fmtHex(v)).join(' ')}]`, b.h + 16)
  }
}

export function drawIoPort(ctx, comp, b, rc) {
  ctx.fillStyle = '#ffffff'
  rc.t.font(uiFont(10, true))
  rc.t.text('I/O', b.w / 2, 12)
  drawPinLabels(ctx, comp, b, rc, { inColor: '#aaffcc' })
  if (rc.far) return
  const s = comp.state || {}
  const outVal = s.outputReg ?? 0
  const inVal = s.inputReg ?? 0
  const ddr = s.ddr ?? 0xFF
  infoLine(ctx, rc, `@0x${fmtHex(getBasePort(comp, 0x90))} OUT:0x${fmtHex(outVal)} DDR:0x${fmtHex(ddr)} IN:0x${fmtHex(inVal)}`, b.h + 4)
}

export function drawTimer(ctx, comp, b, rc) {
  ctx.fillStyle = '#ffffff'
  rc.t.font(uiFont(11, true))
  rc.t.text('TIMER', b.w / 2, b.h / 2)
  drawPinLabels(ctx, comp, b, rc, { inColor: '#aaa', outColor: '#aaa', font: uiFont(9) })
  if (rc.far) return
  const s = comp.state || {}
  const run = s.running ? 1 : 0
  const intr = s.interruptFlag ? 1 : 0
  const mode = s.periodic ? '周期' : '单次'
  infoLine(ctx, rc, `@0x${fmtHex(getBasePort(comp, 0x20))} CNT:${s.counter || 0} PRE:${s.preload || 0} ${mode} RUN:${run} IF:${intr}`, b.h + 4)
}

/** 波形历史条（CLOCK / OSCILLATOR / CLOCKDIVIDER），绘制在元件下方 */
export function drawWaveformHistory(ctx, comp, b, _rc) {
  const w = b.w, h = 20, y = b.h + 2
  ctx.fillStyle = '#000000'
  roundRect(ctx, 0, y, w, h, 3)
  ctx.fill()
  ctx.strokeStyle = '#333333'
  ctx.lineWidth = 1
  ctx.stroke()
  ctx.strokeStyle = '#1a3a1a'
  ctx.beginPath()
  ctx.moveTo(0, y + h / 2)
  ctx.lineTo(w, y + h / 2)
  ctx.stroke()
  const hist = comp.waveformHistory || []
  if (hist.length > 1) {
    const n = Math.min(hist.length, 64)
    ctx.strokeStyle = '#00ff00'
    ctx.lineWidth = 1.5
    ctx.beginPath()
    for (let i = 0; i < n; i++) {
      const x = 2 + (i / 63) * (w - 4)
      const yy = hist[hist.length - n + i] ? y + 4 : y + h - 4
      if (i === 0) ctx.moveTo(x, yy)
      else ctx.lineTo(x, yy)
    }
    ctx.stroke()
  }
}

const Q_TYPES = new Set(['DFF', 'DLATCH', 'JKFF', 'TFF', 'SRFF', 'SCHMITT'])
const HEX_TYPES = new Set(['COUNTER4', 'RING4', 'REG4', 'COUNTER8', 'REG8', 'SHIFT_REG8', 'LATCH_8'])

/** 时序元件状态文本（右上角小标签） */
export function sequentialStateText(comp) {
  const t = comp.type
  const s = comp.state
  if (Q_TYPES.has(t)) {
    const q = typeof s === 'object' && s !== null ? (s.q ?? s.Q ?? 0) : (s ?? 0)
    return `Q=${q}`
  }
  if (HEX_TYPES.has(t)) {
    const v = typeof s === 'number' ? s : (s && typeof s.value === 'number' ? s.value : (s && typeof s.count === 'number' ? s.count : 0))
    return `0x${fmtHex(v)}`
  }
  if (t === 'RAM164' || t === 'ROM164') {
    const mem = Array.isArray(s) ? s : (s && Array.isArray(s.memory) ? s.memory : null)
    return mem ? `[${mem.slice(0, 4).map(v => (v || 0).toString(16).toUpperCase()).join(' ')}...]` : ''
  }
  if (t === 'SRAM32K' || t === 'EXT_RAM') {
    const mem = s && s.memory
    return mem && mem.length != null ? `[${mem.length}B]` : ''
  }
  if (t === 'UART') return `TX:${(s?.txFifo?.length || 0) + (s?.txShift ? 1 : 0)} RX:${s?.rxFifo?.length || 0}`
  if (t === 'PWM_GENERATOR') return `D:${s?.output ?? 0}`
  return ''
}

export function drawSequentialState(ctx, comp, b, rc) {
  if (rc.far) return
  const text = sequentialStateText(comp)
  if (!text) return
  rc.t.font('9px Consolas, "Courier New", monospace')
  const pad = 4
  const lw = rc.t.measure(text) + pad * 2
  const lx = b.w - lw - 2, ly = 2
  ctx.fillStyle = 'rgba(0, 0, 0, 0.75)'
  roundRect(ctx, lx, ly, lw, 12, 3)
  ctx.fill()
  ctx.fillStyle = '#00ff88'
  rc.t.text(text, lx + lw - pad, ly + 1, 'right', 'top')
}
