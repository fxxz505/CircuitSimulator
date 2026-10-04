// ==================== 仿真引擎 ====================
// 结构（见 fix-contract.md 2.1 / 2.4）：
//   1) 网表缓存：拓扑变化（元件/连线数组、端点、topologyVersion）时重建 byId、每个输入的驱动列表、fanout；
//      热循环只访问 toRaw 后的原始对象，不使用 Array.find
//   2) 事件驱动收敛：FIFO 事件队列，只有输出真正变化时才把下游入队；超过事件上限判定为振荡（不抛异常）
//      时序元件在时钟输入变化的瞬间快照其它输入，保证同一时钟沿上的寄存器链不会"穿透"
//   3) 三阶段：收敛 → 每拍阶段（时钟源/波形采样/去抖/CPU 与外设，每拍只执行一次）→ 再收敛
//   4) 四值信号：'0' '1' 'Z'(高阻/无驱动) 'X'(强驱动冲突)；PULLUP/PULLDOWN 为弱驱动；悬空输入取 inputDefaults
//   5) 自定义元件：每个实例持有一份内部电路副本，递归复用本引擎（支持嵌套与全部时序元件）
import { ref, toRaw, getCurrentScope, onScopeDispose } from 'vue'
import {
  COMPONENT_TYPES, normalizeComponent, createInitialState, lcdReset,
  computeClockPeriod, clockLevel
} from '../constants/componentTypes'
import { getCustomComponentDef } from './useCustomComponents'
import {
  CPU_TYPES, stepCpuComponent, debugStepCpu as debugStepCpuCore, debugRunCpu, resetCpuComponent
} from '../sim/cpuComponentDefs.js'
import { isPeripheral, belongsToCpu, tickPeripheral, resetPeripheral, migratePeripheralProps } from '../sim/peripherals.js'

export { computeClockPeriod, clockLevel }

export const SIGNALS = ['0', '1', 'Z', 'X']
const S0 = 0, S1 = 1, SZ = 2, SX = 3
const K_NONE = 0, K_COMB = 1, K_SEQ = 2, K_EXT = 3, K_CUSTOM = 4
const MAX_CUSTOM_DEPTH = 16

// 自定义元件内部的"外部输入端口"虚拟源：state 为 0/1/'Z'/'X'
const PIN_IN_DEF = { type: '__PIN_IN', inputs: 0, outputs: 1, role: 'input', inputDefaults: {}, clockPins: [], evaluate: (i, s) => [s] }

function lookupDef(type) {
  if (type === '__PIN_IN') return PIN_IN_DEF
  return COMPONENT_TYPES[type] || getCustomComponentDef(type) || null
}

function codeOf(v) {
  if (v === 1 || v === true) return S1
  if (v === 'Z') return SZ
  if (v === 'X') return SX
  return S0
}
function codeFromPin(p) {
  if (!p) return S0
  if (p.signal === 'Z') return SZ
  if (p.signal === 'X') return SX
  return p.value === 1 ? S1 : S0
}
function valueOfCode(c) {
  return c === S1 ? 1 : c === SZ ? 'Z' : c === SX ? 'X' : 0
}

function setHidden(obj, key, val) {
  const d = Object.getOwnPropertyDescriptor(obj, key)
  if (d && !d.enumerable && d.writable) obj[key] = val
  else Object.defineProperty(obj, key, { value: val, writable: true, configurable: true, enumerable: false })
}

const templateCache = new WeakMap()
function getTemplate(data) {
  let t = templateCache.get(data)
  if (!t) {
    t = JSON.stringify(data.internalComponents || [], (k, v) => (k === '_internalState' || k === 'waveformHistory' ? undefined : v))
    templateCache.set(data, t)
  }
  return t
}

/**
 * 创建一个仿真引擎实例。
 * @param {() => {components: any[], wires: any[]}} getSource  返回原始（非响应式）数组
 * @param {object} opts
 *   ctx                  共享上下文 { tickCount, clockSpeed }
 *   depth                自定义元件嵌套深度
 *   getTopologyVersion   () => number，显式拓扑版本号
 *   tickCpuAndPeripherals (components, isTick) => void，仅顶层引擎传入（isTick：本轮是否推进了时钟拍）
 *   eventLimit           事件上限（默认 50×元件数+1000）
 */
export function createEngine(getSource, opts = {}) {
  const ctx = opts.ctx || { tickCount: 0, clockSpeed: 5 }
  const depth = opts.depth || 0
  const getTopo = opts.getTopologyVersion || (() => 0)
  let net = null
  let oscillation = false
  let queue = []
  let head = 0
  const stats = { events: 0, rebuilds: 0, lastMs: 0 }
  const stepCtx = { edge: false, rising: false, falling: false, tickCount: 0, clockSpeed: 5 }

  function kindOf(def) {
    if (!def) return K_NONE
    if (def.isCustom) return depth >= MAX_CUSTOM_DEPTH ? K_NONE : K_CUSTOM
    if (def.external) return K_EXT
    if (typeof def.step === 'function') return K_SEQ
    if (typeof def.evaluate === 'function') return K_COMB
    return K_NONE
  }

  // ---------- 网表 ----------
  function needsRebuild(comps, wires) {
    if (!net) return true
    if (net.comps !== comps || net.wires !== wires) return true
    if (comps.length !== net.entries.length || wires.length !== net.wObj.length) return true
    if (getTopo() !== net.topo) return true
    const entries = net.entries
    for (let i = 0; i < comps.length; i++) {
      const c = comps[i], e = entries[i]
      if (c !== e.comp || c.id !== e.id || c.type !== e.type || c.inputs !== e.inputsRef || c.outputs !== e.outputsRef ||
          c.inputs.length !== e.nIn || c.outputs.length !== e.nOut) return true
      if (e.kind === K_CUSTOM && lookupDef(c.type) !== e.def) return true
    }
    for (let i = 0; i < wires.length; i++) {
      const w = wires[i]
      if (w !== net.wObj[i] || !w.from || !w.to || w.from.componentId !== net.wf[i] || w.from.port !== net.wfp[i] ||
          w.to.componentId !== net.wt[i] || w.to.port !== net.wtp[i]) return true
    }
    return false
  }

  function build(comps, wires) {
    stats.rebuilds++
    const entries = new Array(comps.length)
    const byId = new Map()
    const preTicks = [], ticks = [], customs = [], externals = []
    for (let ci = 0; ci < comps.length; ci++) {
      const comp = comps[ci]
      const def = lookupDef(comp.type)
      if (def && def !== PIN_IN_DEF) normalizeComponent(comp, def)
      if (!Array.isArray(comp.inputs)) comp.inputs = []
      if (!Array.isArray(comp.outputs)) comp.outputs = []
      const nIn = comp.inputs.length, nOut = comp.outputs.length
      const kind = kindOf(def)
      const inDef = new Array(nIn)
      const dmap = (def && def.inputDefaults) || {}
      for (let i = 0; i < nIn; i++) inDef[i] = dmap[i] ? 1 : 0
      const outSig = new Array(nOut)
      for (let j = 0; j < nOut; j++) outSig[j] = codeFromPin(comp.outputs[j])
      const e = {
        ci, comp, def, kind, id: comp.id, type: comp.type, nIn, nOut,
        inputsRef: comp.inputs, outputsRef: comp.outputs,
        inVal: new Array(nIn).fill(0), inSig: new Array(nIn).fill(SZ), inDef,
        inDrivers: Array.from({ length: nIn }, () => []),
        inWires: Array.from({ length: nIn }, () => []),
        fanout: Array.from({ length: nOut }, () => []),
        outSig,
        weak: !!(def && def.weak),
        clockPin: def && def.clockPins && def.clockPins.length ? def.clockPins[0] : -1,
        wantSig: !!(def && typeof def.evaluate === 'function' && def.evaluate.length >= 4),
        snap: null,
        inQ: false
      }
      entries[ci] = e
      if (comp.id !== undefined) byId.set(comp.id, e)
      if (def && typeof def.preTick === 'function') preTicks.push(e)
      if (def && typeof def.tick === 'function') ticks.push(e)
      if (kind === K_CUSTOM) customs.push(e)
      if (kind === K_EXT) externals.push(e)
    }
    const nW = wires.length
    const wObj = new Array(nW), wf = new Array(nW), wfp = new Array(nW), wt = new Array(nW), wtp = new Array(nW)
    for (let wi = 0; wi < nW; wi++) {
      const w = wires[wi]
      wObj[wi] = w
      wf[wi] = w && w.from ? w.from.componentId : undefined
      wfp[wi] = w && w.from ? w.from.port : undefined
      wt[wi] = w && w.to ? w.to.componentId : undefined
      wtp[wi] = w && w.to ? w.to.port : undefined
      const a = byId.get(wf[wi]), b = byId.get(wt[wi])
      const op = wfp[wi], ip = wtp[wi]
      if (!a || !b || !(op >= 0 && op < a.nOut) || !(ip >= 0 && ip < b.nIn)) {
        if (w) { w.value = 0; w.signal = 'Z' }
        continue
      }
      b.inWires[ip].push(w)
      const drv = b.inDrivers[ip]
      let dup = false
      for (let k = 0; k < drv.length; k++) if (drv[k].e === a && drv[k].p === op) { dup = true; break }
      if (!dup) {
        drv.push({ e: a, p: op })
        a.fanout[op].push(b, ip)
      }
    }
    net = { comps, wires, entries, byId, preTicks, ticks, customs, externals, wObj, wf, wfp, wt, wtp, topo: getTopo() }
    for (let ci = 0; ci < entries.length; ci++) {
      const e = entries[ci]
      for (let p = 0; p < e.nIn; p++) resolvePin(e, p, true)
    }
  }

  // ---------- 信号求解 ----------
  function resolveCode(drv) {
    if (drv.length === 0) return SZ
    if (drv.length === 1) return drv[0].e.outSig[drv[0].p]
    let strong = -1, weak = -1, conflict = false, weakConflict = false
    for (let k = 0; k < drv.length; k++) {
      const d = drv[k]
      const s = d.e.outSig[d.p]
      if (s === SZ) continue
      if (s === SX) { conflict = true; continue }
      if (d.e.weak) {
        if (weak === -1) weak = s
        else if (weak !== s) weakConflict = true
      } else if (strong === -1) strong = s
      else if (strong !== s) conflict = true
    }
    if (conflict) return SX
    if (strong !== -1) return strong
    if (weak !== -1) return weakConflict ? SX : weak
    return SZ
  }

  /** 重新求解输入引脚；变化时写回 input/wire，返回是否变化 */
  function resolvePin(e, pin, force) {
    const code = resolveCode(e.inDrivers[pin])
    const val = code === S1 ? 1 : code === SZ ? e.inDef[pin] : 0
    if (!force && code === e.inSig[pin] && val === e.inVal[pin]) return false
    if (!force && pin === e.clockPin && e.kind === K_SEQ && e.snap === null) e.snap = e.inVal.slice()
    e.inSig[pin] = code
    e.inVal[pin] = val
    const p = e.comp.inputs[pin]
    if (p) { p.value = val; p.signal = SIGNALS[code] }
    const ws = e.inWires[pin]
    for (let k = 0; k < ws.length; k++) { ws[k].value = code === S1 ? 1 : 0; ws[k].signal = SIGNALS[code] }
    return true
  }

  function enqueue(e) {
    if (!e.inQ) { e.inQ = true; queue.push(e) }
  }

  function propagate(e, j) {
    const fo = e.fanout[j]
    for (let k = 0; k < fo.length; k += 2) {
      const t = fo[k]
      if (resolvePin(t, fo[k + 1], false)) enqueue(t)
    }
  }

  // ---------- 元件求值 ----------
  function evalSeq(e) {
    const comp = e.comp, def = e.def
    let ins = e.inVal
    const snap = e.snap
    if (snap) {
      ins = snap
      ins[e.clockPin] = e.inVal[e.clockPin]
      e.snap = null
    }
    let edge = false, rising = false, falling = false
    if (e.clockPin >= 0) {
      const cur = e.inVal[e.clockPin]
      const last = comp.lastClock
      if (last !== undefined && last !== null) {
        const l = last ? 1 : 0
        rising = l === 0 && cur === 1
        falling = l === 1 && cur === 0
        const mode = (comp.props && comp.props.edge) || def.defaultEdge || 'rising'
        edge = mode === 'falling' ? falling : rising
      }
      comp.lastClock = cur
    }
    stepCtx.edge = edge
    stepCtx.rising = rising
    stepCtx.falling = falling
    stepCtx.tickCount = ctx.tickCount
    stepCtx.clockSpeed = ctx.clockSpeed
    const out = def.step(comp, ins, stepCtx)
    if (snap) {
      for (let k = 0; k < e.nIn; k++) {
        if (k !== e.clockPin && snap[k] !== e.inVal[k]) { enqueue(e); break }
      }
    }
    return out
  }

  function getCustomInst(e) {
    const comp = e.comp, def = e.def
    let st = comp._internalState
    if (!st || st.data !== def.customData || !st.engine) {
      const data = def.customData
      const comps = JSON.parse(getTemplate(data))
      const wires = (data.internalWires || []).map(w => ({ from: { ...w.from }, to: { ...w.to }, value: 0 }))
      const pins = (data.inputPorts || []).map((p, i) => {
        const pc = { id: `__pin_${i}`, type: '__PIN_IN', inputs: [], outputs: [{ value: 0 }], state: 'Z' }
        comps.push(pc)
        wires.push({ from: { componentId: pc.id, port: 0 }, to: { componentId: p.componentId, port: p.port }, value: 0 })
        return pc
      })
      const engine = createEngine(() => ({ components: comps, wires }), { ctx, depth: depth + 1 })
      st = { data, comps, wires, pins, engine, started: false }
      setHidden(comp, '_internalState', st)
    }
    return st
  }

  function evalCustom(e) {
    const inst = getCustomInst(e)
    const dirty = []
    for (let i = 0; i < inst.pins.length; i++) {
      const code = i < e.nIn ? e.inSig[i] : SZ
      const v = code === SZ ? 'Z' : code === SX ? 'X' : e.inVal[i]
      if (inst.pins[i].state !== v) { inst.pins[i].state = v; dirty.push(inst.pins[i]) }
    }
    if (!inst.started) { inst.engine.run({ full: true }); inst.started = true }
    else if (dirty.length) inst.engine.run({ full: false, dirty })
    if (inst.engine.isOscillating()) oscillation = true
    const ports = inst.data.outputPorts || []
    const out = new Array(e.nOut)
    for (let j = 0; j < e.nOut; j++) {
      const p = ports[j]
      out[j] = p ? valueOfCode(inst.engine.getOutputCode(p.componentId, p.port)) : 0
    }
    return out
  }

  function evalEntry(e) {
    switch (e.kind) {
      case K_COMB: {
        const comp = e.comp
        if (e.wantSig) {
          const sig = new Array(e.nIn)
          for (let k = 0; k < e.nIn; k++) sig[k] = SIGNALS[e.inSig[k]]
          return e.def.evaluate(e.inVal, comp.state, comp, sig)
        }
        return e.def.evaluate(e.inVal, comp.state, comp)
      }
      case K_SEQ: return evalSeq(e)
      case K_CUSTOM: return evalCustom(e)
      default: return null
    }
  }

  function applyOutputs(e, outs) {
    const outputs = e.comp.outputs
    if (e.kind === K_EXT) {
      // CPU/外设：输出由 tickCpuAndPeripherals 直接写入，这里只同步信号并传播（不改写 value）
      for (let j = 0; j < e.nOut; j++) {
        const code = codeFromPin(outputs[j])
        if (code !== e.outSig[j]) { e.outSig[j] = code; propagate(e, j) }
      }
      return
    }
    if (!outs) return
    for (let j = 0; j < e.nOut; j++) {
      const code = codeOf(outs[j])
      const p = outputs[j]
      const val = code === S1 ? 1 : 0
      if (code !== e.outSig[j]) {
        e.outSig[j] = code
        p.value = val
        p.signal = SIGNALS[code]
        if (e.weak) p.weak = true
        propagate(e, j)
      } else if (p.value !== val || p.signal !== SIGNALS[code]) {
        p.value = val
        p.signal = SIGNALS[code]
        if (e.weak) p.weak = true
      }
    }
  }

  function converge(list) {
    queue = []
    head = 0
    for (let i = 0; i < list.length; i++) enqueue(list[i])
    const limit = opts.eventLimit || (50 * Math.max(net.entries.length, 20) + 1000)
    let events = 0
    while (head < queue.length) {
      const e = queue[head++]
      e.inQ = false
      if (head > 8192 && head * 2 > queue.length) { queue = queue.slice(head); head = 0 }
      if (++events > limit) {
        oscillation = true
        for (let k = head; k < queue.length; k++) queue[k].inQ = false
        break
      }
      applyOutputs(e, evalEntry(e))
    }
    queue = []
    head = 0
    stats.events += events
  }

  /**
   * 运行一轮：
   *   full  全部元件参与首轮求值（顶层每次 simulate 都是 full，保证外部直接修改 state 也能生效）
   *   dirty 非 full 时参与首轮的元件对象数组
   *   tick  本轮推进了一个时钟拍：执行 preTick（时钟源）与 tick（采样/去抖），并推进嵌套自定义元件
   *   cpu   执行 CPU/外设阶段（仅顶层）
   */
  function run({ full = true, dirty = null, tick = false, cpu = false } = {}) {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now()
    const src = getSource() || {}
    const comps = src.components || []
    const wires = src.wires || []
    if (needsRebuild(comps, wires)) { build(comps, wires); full = true }
    oscillation = false
    stats.events = 0
    const entries = net.entries
    if (tick) {
      for (const e of net.preTicks) {
        e.def.preTick(e.comp, e.inVal, ctx)
      }
    }
    let first
    if (full || tick) first = entries
    else {
      first = []
      if (dirty) for (const c of dirty) { const e = net.byId.get(c.id); if (e) first.push(e) }
    }
    converge(first)
    const second = []
    if (tick) {
      for (const e of net.ticks) { e.def.tick(e.comp, e.inVal, ctx); second.push(e) }
      for (const e of net.customs) {
        const inst = getCustomInst(e)
        inst.engine.run({ full: !inst.started, tick: true })
        inst.started = true
        if (inst.engine.isOscillating()) oscillation = true
        second.push(e)
      }
    }
    if (cpu && opts.tickCpuAndPeripherals && net.externals.length) {
      opts.tickCpuAndPeripherals(comps, tick)
      for (const e of net.externals) second.push(e)
    }
    if (second.length) converge(second)
    const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now()
    stats.lastMs = t1 - t0
    return { oscillation, events: stats.events }
  }

  function getOutputCode(id, port) {
    const e = net && net.byId.get(id)
    if (!e || port < 0 || port >= e.nOut) return S0
    return e.outSig[port]
  }

  return {
    run,
    invalidate() { net = null },
    isOscillating: () => oscillation,
    getOutputCode,
    /** 调试/错误检测用：返回当前网表（只读） */
    getNetlist: () => net,
    stats
  }
}

/** 清除自定义元件运行态（复位/加载后重新初始化） */
function resetInternal(comp) {
  if (Object.getOwnPropertyDescriptor(comp, '_internalState')) setHidden(comp, '_internalState', null)
}

export function useSimulation(circuit) {
  const isSimulating = ref(false)
  const tickCount = ref(0)
  const clockSpeed = ref(5)
  /** 每次 simulate 结束 +1，供 Canvas/面板按需重绘 */
  const simVersion = ref(0)
  /** 最近一次 simulate 是否检测到振荡（组合环路不收敛） */
  const oscillation = ref(false)
  const ctx = { tickCount: 0, clockSpeed: 5 }

  const rawComponents = () => toRaw(circuit.components.value) || []
  const rawWires = () => toRaw(circuit.wires.value) || []

  const engine = createEngine(
    () => ({ components: rawComponents(), wires: rawWires() }),
    {
      ctx,
      getTopologyVersion: () => (circuit.topologyVersion ? circuit.topologyVersion.value : 0),
      tickCpuAndPeripherals: (comps, isTick) => tickCpuAndPeripherals(comps, isTick)
    }
  )

  function setClockSpeed(speed) {
    clockSpeed.value = Math.max(1, Math.min(60, Number(speed) || 1))
    ctx.clockSpeed = clockSpeed.value
  }

  function finish(r) {
    oscillation.value = !!r.oscillation
    simVersion.value++
  }

  /** 组合收敛 + CPU/外设阶段 + 再收敛（不推进时钟拍） */
  function simulate() {
    ctx.clockSpeed = clockSpeed.value
    ctx.tickCount = tickCount.value
    finish(engine.run({ full: true, cpu: true }))
  }

  /** 推进一个时钟拍：时钟源 → 收敛 → 每拍阶段 → 再收敛 */
  function advanceTick() {
    tickCount.value++
    ctx.clockSpeed = clockSpeed.value
    ctx.tickCount = tickCount.value
    finish(engine.run({ full: true, tick: true, cpu: true }))
  }

  // ---------- 运行循环：setTimeout 链 + 时间累加器（不会堆积回调） ----------
  let timer = null
  let lastTime = 0
  let acc = 0
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())
  const MAX_CATCH_UP = 4

  function loop() {
    timer = null
    if (!isSimulating.value) return
    const t = now()
    acc += t - lastTime
    lastTime = t
    const interval = 1000 / clockSpeed.value
    let n = 0
    while (acc >= interval && n < MAX_CATCH_UP) {
      advanceTick()
      acc -= interval
      n++
    }
    if (acc > interval * MAX_CATCH_UP) acc = 0 // 落后太多时丢弃积压，避免雪崩
    timer = setTimeout(loop, Math.max(0, interval - acc))
  }

  function startSimulation() {
    if (isSimulating.value) return
    isSimulating.value = true
    lastTime = now()
    acc = 0
    timer = setTimeout(loop, 1000 / clockSpeed.value)
  }

  function stopSimulation() {
    isSimulating.value = false
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
  }

  function stepSimulation() {
    advanceTick()
  }

  if (getCurrentScope()) onScopeDispose(stopSimulation)

  /** 强制下次 simulate 重建网表（外部原地修改了连线端点等情况） */
  function invalidateNetlist() {
    engine.invalidate()
  }

  function resetSimulation() {
    tickCount.value = 0
    ctx.tickCount = 0
    for (const c of rawComponents()) {
      const def = lookupDef(c.type)
      if (!def) continue
      if (def.isCustom) resetInternal(c)
      else if (CPU_TYPES.includes(c.type)) resetCpuComponent(c) // 保留断点；ROM 不动
      else if (isPeripheral(c.type)) resetPeripheral(c) // UART 同时清空终端
      else if (!def.keepStateOnReset && (typeof def.init === 'function' || def.state !== undefined)) {
        c.state = createInitialState(def, c.props)
      }
      c.lastClock = 0
      if (c.type === 'CLOCK' || c.type === 'OSCILLATOR' || c.type === 'CLOCKDIVIDER' || Array.isArray(c.waveformHistory)) {
        c.waveformHistory = new Array(64).fill(0)
      }
      if (def.isLCD) lcdReset(c)
      if (c.type === 'DOTMATRIX16' && c.charROM) c.charROM = null
      if (c.type === 'BUTTON' && c._btnTimer) { clearTimeout(c._btnTimer); c._btnTimer = null }
      if (Array.isArray(c.inputs)) c.inputs.forEach(i => { i.value = 0; delete i.signal })
      if (Array.isArray(c.outputs)) c.outputs.forEach(o => { o.value = 0; delete o.signal })
    }
    engine.invalidate()
    simulate()
  }
  // ==================== CPU 与外设阶段（src/sim 接入） ====================
  // 每次 simulate 调用一次（不在收敛循环内）：
  //   ① 每个 CPU/EXEC 调 stepCpuComponent：'tick'/'auto 未接 CLK' 时只在推进时钟拍时执行一条指令；
  //      CLK 已接线时按 CLK 上升沿执行一条。OUT 写事件经各 CPU 独立的 bus 立即送达外设（只生效一次）。
  //   ② 每个外设 tickPeripheral(comp, 输入引脚, { tick })：按拍计数的逻辑只在推进时钟拍时运行。
  //   输出直接写 comp.outputs，随后由引擎的第二次收敛传播出去。
  //   IRQ：外设 irq() 通过 cpuId 归属的 bus 送到 CPU；也可把 TIMER/UART 的 IRQ 引脚连线到 CPU 的 IRQ 引脚。
  function pinValues(comp, n) {
    const ins = comp.inputs || []
    const out = new Array(n)
    for (let i = 0; i < n; i++) out[i] = ins[i] && ins[i].value ? 1 : 0
    return out
  }

  function writeOutputs(comp, vals) {
    if (!vals) return
    const outs = comp.outputs || []
    const n = Math.min(outs.length, vals.length)
    for (let j = 0; j < n; j++) {
      const v = vals[j] ? 1 : 0
      outs[j].value = v
      outs[j].signal = v ? '1' : '0'
    }
  }

  function tickCpuAndPeripherals(comps, isTick = false) {
    const cpus = []
    const periphs = []
    for (const c of comps) {
      if (CPU_TYPES.includes(c.type)) cpus.push(c)
      else if (isPeripheral(c.type)) {
        if (c.portConfig || Object.prototype.hasOwnProperty.call(c, 'portNumber')) migratePeripheralProps(c)
        periphs.push(c)
      }
    }
    if (!cpus.length && !periphs.length) return
    for (const c of cpus) {
      if (c.ioOutputs) delete c.ioOutputs // 旧存档字段，已废弃
      writeOutputs(c, stepCpuComponent(c, pinValues(c, 4), { components: comps, tick: isTick }))
    }
    for (const p of periphs) {
      writeOutputs(p, tickPeripheral(p, pinValues(p, (p.inputs || []).length), { tick: isTick }))
    }
  }

  // ---------- 调试接口（App / cpuDebugAdapter 使用） ----------
  /** 推进挂在该 CPU 上的外设一拍（调试器连续执行时，每条指令之后调用） */
  function tickPeripheralsOf(cpuComp, comps) {
    for (const p of comps) {
      if (!isPeripheral(p.type) || !belongsToCpu(p, cpuComp)) continue
      writeOutputs(p, tickPeripheral(p, pinValues(p, (p.inputs || []).length), { tick: true }))
    }
  }

  /** 调试器单步：执行一条指令（忽略 running 标志，IN 读到外设当前值），然后刷新电路 */
  function debugStepCpu(comp) {
    const comps = rawComponents()
    const raw = toRaw(comp)
    const r = debugStepCpuCore(raw, comps)
    tickPeripheralsOf(raw, comps)
    simulate()
    return r
  }

  function debugRun(comp, mode, addr) {
    const comps = rawComponents()
    const raw = toRaw(comp)
    const r = debugRunCpu(raw, comps, { mode, addr, maxSteps: 10000, onStep: () => tickPeripheralsOf(raw, comps) })
    simulate()
    return r
  }

  /** 单步跳过：CALL 整体执行到返回地址 */
  function debugStepOver(comp) { return debugRun(comp, 'over') }

  /** 运行到指定地址（或停机/断点/1 万条上限） */
  function debugRunTo(comp, addr) { return debugRun(comp, 'runTo', addr) }

  /** 复位单个 CPU：寄存器/PC/SP/IE/数据 RAM，保留断点与 ROM */
  function resetCPU(comp) {
    resetCpuComponent(toRaw(comp))
    simulate()
  }

  /** 兼容旧接口：stepCPU(comp) / stepInstructionExecutor(comp)（ROM 通过 props.romId 查找） */
  function stepCPU(comp) { return debugStepCpu(comp) }
  const stepInstructionExecutor = stepCPU

  return {
    isSimulating,
    tickCount,
    clockSpeed,
    simVersion,
    oscillation,
    setClockSpeed,
    simulate,
    startSimulation,
    stopSimulation,
    stepSimulation,
    resetSimulation,
    invalidateNetlist,
    stepCPU,
    stepInstructionExecutor,
    debugStepCpu,
    debugStepOver,
    debugRunTo,
    resetCPU,
    engine
  }
}
