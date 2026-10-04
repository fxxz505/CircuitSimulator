// ==================== CPU 外设（端口映射，写事件驱动） ====================
// 每个外设导出：
//   init(props) -> state                    新建状态（JSON 可序列化）
//   ports(comp) -> number[] | null          占用的端口号（完整 8 位）；null 表示监听全部端口（IO_BRIDGE）
//   onIoWrite(comp, port, value) -> bool    CPU 执行 OUT 时调用一次（= 一个写事件）；返回是否处理
//   onIoRead(comp, port) -> number|undefined CPU 执行 IN 时调用（可能有副作用，如读清）
//   tick(comp, inputs, ctx) -> outputs      每次仿真调用；inputs 为该元件输入引脚值数组（0/1）。
//                                           ctx.tick=false 表示本次 simulate 未推进时钟拍（只做电平/边沿相关的更新，
//                                           不按拍计数），缺省视为推进了一拍
//   irq(comp) -> bool                       中断请求电平
// 端口基址从 comp.props.basePort 读取；兼容旧存档的 comp.portConfig / comp.portNumber。
//
// 引擎每拍推荐顺序：① 各 CPU cpuStep（bus 路由到外设 onIoWrite/onIoRead）② 各外设 tick → 写输出引脚。

const bit = (v, i) => (v >> i) & 1
const toBits = (v, n) => Array.from({ length: n }, (_, i) => bit(v, i))
const fromBits = (arr, start, n) => {
  let v = 0
  for (let i = 0; i < n; i++) if (arr[start + i]) v |= 1 << i
  return v
}
const rising = (st, key, level) => {
  const prev = st[key] || 0
  st[key] = level ? 1 : 0
  return !prev && level
}

/** 读取端口基址：props.basePort > 旧 portConfig > 旧 portNumber > 默认值 */
export function getBasePort(comp, dflt) {
  const p = comp?.props?.basePort
  if (Number.isInteger(p)) return p & 0xFF
  const pc = comp?.portConfig
  if (pc) {
    const cand = pc.basePort ?? pc.addressPort ?? pc.statusPort ?? pc.portNumber ?? pc.dataPort
    if (Number.isInteger(cand)) return cand & 0xFF
  }
  if (Number.isInteger(comp?.portNumber)) return comp.portNumber & 0xFF
  return dflt
}

function propOf(comp, key, dflt) {
  const v = comp?.props?.[key]
  return v === undefined || v === null || v === '' ? dflt : v
}

function ensure(comp, mod) {
  if (!comp.state || typeof comp.state !== 'object' || comp.state._kind !== mod.kind) {
    comp.state = mod.init(comp.props || {})
  }
  return comp.state
}

// =====================================================================
// TIMER  端口：base+0 STATUS、base+1 PRELOAD、base+2 CMD
//   STATUS 读：bit0 IF（到期中断标志，读后清零）、bit1 RUNNING；写任意值：清 IF
//   PRELOAD 写：装载值（0 表示 256）；读：当前计数值
//   CMD 写：bit0 START（装载 preload 并启动）、bit1 STOP、bit2 PERIODIC（1=周期自动重装，0=单次）、
//          bit[6:4] 预分频 2^n（0..7 → 1..128 拍计一次）、bit7 清 IF；读：最近一次 CMD 值
//   引脚：输入 CLK（props.clockSource='pin' 时按其上升沿计数，否则每拍计数）；输出 IRQ、OUT（每次到期翻转）
// =====================================================================
export const TIMER = {
  kind: 'TIMER',
  defaultBase: 0x20,
  init() {
    return { _kind: 'TIMER', counter: 0, preload: 0, cmd: 0, running: false, periodic: false, prescale: 0, prescaleCnt: 0, interruptFlag: 0, out: 0, expiries: 0, lastClk: 0 }
  },
  ports(comp) { const b = getBasePort(comp, 0x20); return [b, (b + 1) & 0xFF, (b + 2) & 0xFF] },
  onIoWrite(comp, port, value) {
    const st = ensure(comp, TIMER)
    const b = getBasePort(comp, 0x20)
    const off = (port - b) & 0xFF
    if (off === 0) { st.interruptFlag = 0; return true }
    if (off === 1) { st.preload = value & 0xFF; return true }
    if (off === 2) {
      st.cmd = value & 0xFF
      if (value & 0x80) st.interruptFlag = 0
      st.periodic = !!(value & 0x04)
      st.prescale = (value >> 4) & 7
      if (value & 0x02) st.running = false
      if (value & 0x01) {
        st.counter = st.preload || 256
        st.prescaleCnt = 0
        st.running = true
      }
      return true
    }
    return false
  },
  onIoRead(comp, port) {
    const st = ensure(comp, TIMER)
    const off = (port - getBasePort(comp, 0x20)) & 0xFF
    if (off === 0) {
      const v = (st.interruptFlag ? 1 : 0) | (st.running ? 2 : 0)
      st.interruptFlag = 0 // 读清
      return v
    }
    if (off === 1) return st.counter & 0xFF
    if (off === 2) return st.cmd
    return undefined
  },
  tick(comp, inputs = [], ctx = {}) {
    const st = ensure(comp, TIMER)
    const usePin = propOf(comp, 'clockSource', 'tick') === 'pin'
    const edge = rising(st, 'lastClk', inputs[0] ? 1 : 0)
    if (st.running && (usePin ? edge : ctx.tick !== false)) {
      st.prescaleCnt++
      if (st.prescaleCnt >= (1 << st.prescale)) {
        st.prescaleCnt = 0
        st.counter--
        if (st.counter <= 0) {
          st.interruptFlag = 1
          st.out ^= 1
          st.expiries++
          if (st.periodic) st.counter = st.preload || 256
          else { st.counter = 0; st.running = false }
        }
      }
    }
    return [st.interruptFlag ? 1 : 0, st.out]
  },
  irq(comp) { return !!ensure(comp, TIMER).interruptFlag }
}

// =====================================================================
// EXT_RAM 256×8  端口：base+0 ADDR、base+1 DATA、base+2 CTRL
//   ADDR 读写地址寄存器；DATA 写：mem[addr]←v，读：v←mem[addr]（CTRL.bit1 自增时，每次读/写后 addr+1，仅一次）
//   CTRL 写：bit1 AUTOINC、bit2 清空 RAM（一次性动作）；读：CTRL 值
//   引脚（直连）：输入 A0-A7, WE, CLK, DIN0-DIN7（DIN 为新增，追加在末尾）；CLK 上升沿且 WE=1 时 mem[A]←DIN
//               输出 D0-D7 = mem[A]
// =====================================================================
export const EXT_RAM = {
  kind: 'EXT_RAM',
  defaultBase: 0x80,
  init() {
    return { _kind: 'EXT_RAM', memory: new Array(256).fill(0), addressReg: 0, controlReg: 0, lastClk: 0, writes: 0, reads: 0 }
  },
  ports(comp) { const b = getBasePort(comp, 0x80); return [b, (b + 1) & 0xFF, (b + 2) & 0xFF] },
  onIoWrite(comp, port, value) {
    const st = ensure(comp, EXT_RAM)
    const off = (port - getBasePort(comp, 0x80)) & 0xFF
    if (off === 0) { st.addressReg = value & 0xFF; return true }
    if (off === 1) {
      st.memory[st.addressReg] = value & 0xFF
      st.writes++
      if (st.controlReg & 0x02) st.addressReg = (st.addressReg + 1) & 0xFF
      return true
    }
    if (off === 2) {
      if (value & 0x04) st.memory.fill(0)
      st.controlReg = value & 0x03
      return true
    }
    return false
  },
  onIoRead(comp, port) {
    const st = ensure(comp, EXT_RAM)
    const off = (port - getBasePort(comp, 0x80)) & 0xFF
    if (off === 0) return st.addressReg
    if (off === 1) {
      const v = st.memory[st.addressReg] & 0xFF
      st.reads++
      if (st.controlReg & 0x02) st.addressReg = (st.addressReg + 1) & 0xFF
      return v
    }
    if (off === 2) return st.controlReg
    return undefined
  },
  tick(comp, inputs = []) {
    const st = ensure(comp, EXT_RAM)
    const a = fromBits(inputs, 0, 8)
    const we = inputs[8] ? 1 : 0
    if (rising(st, 'lastClk', inputs[9] ? 1 : 0) && we) {
      st.memory[a] = fromBits(inputs, 10, 8)
    }
    return toBits(st.memory[a] & 0xFF, 8)
  },
  irq() { return false }
}

// =====================================================================
// IO_PORT 8 位 GPIO  端口：base+0 DATA、base+1 DDR、base+2 PIN
//   DATA 写：OUT 寄存器；读：(PIN & ~DDR) | (OUT & DDR)
//   DDR  读写方向寄存器（1=输出），复位值取 props.ddrReset（默认 0xFF，全部输出，兼容旧用法）
//   PIN  只读：输入引脚 D0-D7 的电平
//   引脚：输入 D0-D7（外部输入）；输出 Q0-Q7 = OUT & DDR
// =====================================================================
export const IO_PORT = {
  kind: 'IO_PORT',
  defaultBase: 0x90,
  init(props = {}) {
    const ddr = Number.isInteger(props.ddrReset) ? props.ddrReset & 0xFF : 0xFF
    return { _kind: 'IO_PORT', outputReg: 0, ddr, inputReg: 0 }
  },
  ports(comp) { const b = getBasePort(comp, 0x90); return [b, (b + 1) & 0xFF, (b + 2) & 0xFF] },
  onIoWrite(comp, port, value) {
    const st = ensure(comp, IO_PORT)
    const off = (port - getBasePort(comp, 0x90)) & 0xFF
    if (off === 0) { st.outputReg = value & 0xFF; return true }
    if (off === 1) { st.ddr = value & 0xFF; return true }
    return off === 2 // PIN 只读，写入忽略
  },
  onIoRead(comp, port) {
    const st = ensure(comp, IO_PORT)
    const off = (port - getBasePort(comp, 0x90)) & 0xFF
    if (off === 0) return ((st.inputReg & ~st.ddr) | (st.outputReg & st.ddr)) & 0xFF
    if (off === 1) return st.ddr
    if (off === 2) return st.inputReg
    return undefined
  },
  tick(comp, inputs = []) {
    const st = ensure(comp, IO_PORT)
    st.inputReg = fromBits(inputs, 0, 8)
    return toBits(st.outputReg & st.ddr, 8)
  },
  irq() { return false }
}

// =====================================================================
// UART 8N1  端口：base+0 DATA、base+1 STATUS/CTRL
//   DATA 写：压入 TX FIFO；读：弹出 RX FIFO（空时 0）
//   STATUS 读：bit0 RX_READY、bit1 TX_READY(TX FIFO 未满)、bit2 TX_BUSY、bit3 帧错误、bit4 溢出
//   CTRL 写：bit0 RXIE（收到数据产生 IRQ）、bit1 TXIE（发送完毕空闲时 IRQ）、bit7 清错误标志
//   帧：起始位 0、8 数据位 LSB first、停止位 1；每位持续 props.baudDiv 拍（默认 4）
//   引脚：输入 CLK（clockSource='pin' 时作波特率时钟）、RST、RX；输出 TX、RX_READY、IRQ、TX_BUSY
//   comp.terminal：已发送字符的文本缓冲（UI 终端显示）
// =====================================================================
const FIFO_DEPTH = 16
const TERMINAL_MAX = 4096

export const UART = {
  kind: 'UART',
  defaultBase: 0xA0,
  init() {
    return {
      _kind: 'UART',
      txFifo: [], rxFifo: [],
      txShift: null, txBitIdx: 0, txBitCnt: 0, txLevel: 1,
      rxState: 'idle', rxCnt: 0, rxBitIdx: 0, rxShift: 0, lastRx: 1,
      ctrl: 0, frameError: false, overrun: false,
      lastClk: 0, sent: 0, received: 0
    }
  },
  ports(comp) { const b = getBasePort(comp, 0xA0); return [b, (b + 1) & 0xFF] },
  onIoWrite(comp, port, value) {
    const st = ensure(comp, UART)
    const off = (port - getBasePort(comp, 0xA0)) & 0xFF
    if (off === 0) {
      if (st.txFifo.length >= FIFO_DEPTH) st.overrun = true
      else st.txFifo.push(value & 0xFF)
      return true
    }
    if (off === 1) {
      st.ctrl = value & 0x03
      if (value & 0x80) { st.frameError = false; st.overrun = false }
      return true
    }
    return false
  },
  onIoRead(comp, port) {
    const st = ensure(comp, UART)
    const off = (port - getBasePort(comp, 0xA0)) & 0xFF
    if (off === 0) return st.rxFifo.length ? st.rxFifo.shift() : 0
    if (off === 1) {
      return (st.rxFifo.length ? 1 : 0) | (st.txFifo.length < FIFO_DEPTH ? 2 : 0) |
        ((st.txShift !== null || st.txFifo.length) ? 4 : 0) | (st.frameError ? 8 : 0) | (st.overrun ? 16 : 0)
    }
    return undefined
  },
  tick(comp, inputs = [], ctx = {}) {
    const st = ensure(comp, UART)
    const div = Math.max(1, propOf(comp, 'baudDiv', 4) | 0)
    if (inputs[1]) { // RST
      Object.assign(st, UART.init(comp.props || {}))
      return [1, 0, 0, 0]
    }
    const usePin = propOf(comp, 'clockSource', 'tick') === 'pin'
    const edge = rising(st, 'lastClk', inputs[0] ? 1 : 0)
    const rx = inputs[2] === undefined ? 1 : (inputs[2] ? 1 : 0)
    if (usePin ? edge : ctx.tick !== false) {
      uartTxTick(comp, st, div)
      uartRxTick(st, div, rx)
    }
    const busy = st.txShift !== null || st.txFifo.length > 0
    return [st.txLevel, st.rxFifo.length ? 1 : 0, UART.irq(comp) ? 1 : 0, busy ? 1 : 0]
  },
  irq(comp) {
    const st = ensure(comp, UART)
    return !!((st.ctrl & 1) && st.rxFifo.length) || !!((st.ctrl & 2) && st.txShift === null && st.txFifo.length === 0)
  }
}

function uartTxTick(comp, st, div) {
  if (st.txShift === null) {
    if (!st.txFifo.length) { st.txLevel = 1; return }
    const byte = st.txFifo.shift()
    // 帧位序列：起始 0、D0..D7、停止 1
    st.txShift = [0, ...toBits(byte, 8), 1]
    st.txByte = byte
    st.txBitIdx = 0
    st.txBitCnt = 0
  }
  st.txLevel = st.txShift[st.txBitIdx]
  st.txBitCnt++
  if (st.txBitCnt >= div) {
    st.txBitCnt = 0
    st.txBitIdx++
    if (st.txBitIdx >= st.txShift.length) {
      st.txShift = null
      st.sent++
      appendTerminal(comp, st.txByte)
    }
  }
}

function uartRxTick(st, div, rx) {
  const half = Math.floor((div - 1) / 2)
  if (st.rxState === 'idle') {
    if (st.lastRx === 1 && rx === 0) { st.rxState = 'start'; st.rxCnt = 0 }
  } else {
    st.rxCnt++
  }
  // 采样点：起始位在其第 half 拍（位中点）确认，此后每 div 拍采样一次
  if (st.rxState === 'start' && st.rxCnt >= half) {
    if (rx === 0) { st.rxState = 'data'; st.rxCnt = 0; st.rxBitIdx = 0; st.rxShift = 0 } else st.rxState = 'idle'
  } else if (st.rxState === 'data' && st.rxCnt >= div) {
    st.rxCnt = 0
    if (rx) st.rxShift |= 1 << st.rxBitIdx
    st.rxBitIdx++
    if (st.rxBitIdx >= 8) st.rxState = 'stop'
  } else if (st.rxState === 'stop' && st.rxCnt >= div) {
    if (rx !== 1) st.frameError = true
    else if (st.rxFifo.length >= FIFO_DEPTH) st.overrun = true
    else { st.rxFifo.push(st.rxShift & 0xFF); st.received++ }
    st.rxState = 'idle'
  }
  st.lastRx = rx
}

function appendTerminal(comp, byte) {
  let t = comp.terminal || ''
  if (byte === 8) t = t.slice(0, -1) // 退格
  else if (byte === 13) { /* 忽略 CR */ } else t += String.fromCharCode(byte)
  if (t.length > TERMINAL_MAX) t = t.slice(t.length - TERMINAL_MAX)
  comp.terminal = t
}

/** 终端键盘输入：直接把字节放入 RX FIFO（不经过波形），供 UI 使用 */
export function uartReceiveByte(comp, byte) {
  const st = ensure(comp, UART)
  if (st.rxFifo.length >= FIFO_DEPTH) { st.overrun = true; return false }
  st.rxFifo.push(byte & 0xFF)
  st.received++
  return true
}

// =====================================================================
// IO_BRIDGE → I/O 地址译码锁存器（不再是装饰品）
//   监听所属 CPU 的全部 OUT 写事件；当 (port & mask) == (basePort & mask) 时：
//     CS 输出一拍高脉冲、A0-A3 = 端口号低 4 位、D0-D7 锁存写入数据。
//   props：basePort（默认 0x00）、mask（默认 0xF0，即译码 16 个端口 0x00-0x0F）
//   引脚：输入 CLK、RST；输出 CS, A0-A3（旧 5 个输出的位置保持）, D0-D7（新增，追加在末尾）
//   读：不响应 IN（不占用读端口）。state.writeCount 为真实写事件次数。
// =====================================================================
export const IO_BRIDGE = {
  kind: 'IO_BRIDGE',
  defaultBase: 0x00,
  init() {
    return { _kind: 'IO_BRIDGE', writeCount: 0, lastPort: 0, lastData: 0, pendingCs: false, cs: 0, log: [] }
  },
  ports() { return null }, // 监听全部端口
  matches(comp, port) {
    const base = getBasePort(comp, 0x00)
    const mask = propOf(comp, 'mask', 0xF0) & 0xFF
    return (port & mask) === (base & mask)
  },
  onIoWrite(comp, port, value) {
    if (!IO_BRIDGE.matches(comp, port)) return false
    const st = ensure(comp, IO_BRIDGE)
    st.writeCount++
    st.lastPort = port & 0xFF
    st.lastData = value & 0xFF
    st.pendingCs = true
    st.log.push({ port: port & 0xFF, value: value & 0xFF })
    if (st.log.length > 16) st.log.shift()
    return false // 仅译码/监听，不阻止其他外设处理同一端口
  },
  onIoRead() { return undefined },
  tick(comp, inputs = [], ctx = {}) {
    const st = ensure(comp, IO_BRIDGE)
    if (inputs[1]) Object.assign(st, IO_BRIDGE.init())
    // CS：写事件后的第一次调用拉高；保持到下一个时钟拍（未推进拍的 simulate 不清除）
    if (st.pendingCs) { st.cs = 1; st.pendingCs = false } else if (ctx.tick !== false) st.cs = 0
    return [st.cs, ...toBits(st.lastPort, 4), ...toBits(st.lastData, 8)]
  },
  irq() { return false }
}

export const PERIPHERALS = { TIMER, EXT_RAM, IO_PORT, UART, IO_BRIDGE }

export function isPeripheral(type) { return type in PERIPHERALS }

/** 外设是否挂在给定 CPU 上：props.cpuId 为空表示挂在所有 CPU（单 CPU 场景） */
export function belongsToCpu(comp, cpuComp) {
  const id = comp?.props?.cpuId
  return !id || !cpuComp || id === cpuComp.id
}

/**
 * 为某个 CPU 构造 I/O 路由（每个 CPU 一个，互不共享）。
 * @param {object[]} comps 电路中的元件（会过滤出外设）
 * @param {object} opts { cpu: CPU 元件（用于 cpuId 过滤）, extIrq: () => bool（CPU 的 IRQ 引脚）}
 * @returns {{ ioRead, ioWrite, irq, peripherals }}
 */
export function createIoBus(comps, opts = {}) {
  const list = (comps || []).filter(c => c && PERIPHERALS[c.type] && belongsToCpu(c, opts.cpu))
  return {
    peripherals: list,
    ioWrite(port, value) {
      port &= 0xFF
      for (const c of list) {
        const mod = PERIPHERALS[c.type]
        const ports = mod.ports(c)
        if (ports === null || ports.includes(port)) mod.onIoWrite(c, port, value & 0xFF)
      }
    },
    ioRead(port) {
      port &= 0xFF
      for (const c of list) {
        const mod = PERIPHERALS[c.type]
        const ports = mod.ports(c)
        if (ports && ports.includes(port)) {
          const v = mod.onIoRead(c, port)
          if (v !== undefined) return v & 0xFF
        }
      }
      return 0 // 未映射端口读为 0
    },
    irq() {
      if (opts.extIrq && opts.extIrq()) return true
      return list.some(c => PERIPHERALS[c.type].irq(c))
    }
  }
}

/** 推进一个外设一拍：返回输出引脚值数组（ctx.tick=false 表示未推进时钟拍） */
export function tickPeripheral(comp, inputs, ctx) {
  const mod = PERIPHERALS[comp.type]
  return mod ? mod.tick(comp, inputs || [], ctx || {}) : []
}

/**
 * 旧存档兼容：把 comp.portConfig / comp.portNumber 中的端口号迁移到 comp.props.basePort（只执行一次）。
 * 迁移后删除旧字段，避免与新属性面板冲突。返回是否做了迁移。
 */
export function migratePeripheralProps(comp) {
  if (!comp || !PERIPHERALS[comp.type]) return false
  const pc = comp.portConfig
  const legacyNum = Object.getOwnPropertyDescriptor(comp, 'portNumber')
  if (!pc && !(legacyNum && 'value' in legacyNum)) return false
  let cand
  if (pc && typeof pc === 'object') cand = pc.basePort ?? pc.addressPort ?? pc.statusPort ?? pc.portNumber ?? pc.dataPort
  if (!Number.isInteger(cand) && legacyNum && Number.isInteger(legacyNum.value)) cand = legacyNum.value
  if (!comp.props || typeof comp.props !== 'object') comp.props = {}
  if (Number.isInteger(cand)) comp.props.basePort = cand & 0xFF
  delete comp.portConfig
  if (legacyNum && 'value' in legacyNum) delete comp.portNumber
  delete comp.directMode
  return true
}

/** 复位外设运行时状态 */
export function resetPeripheral(comp) {
  const mod = PERIPHERALS[comp.type]
  if (!mod) return
  comp.state = mod.init(comp.props || {})
  if (comp.type === 'UART') comp.terminal = ''
}
