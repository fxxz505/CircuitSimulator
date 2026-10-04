// ==================== 电路错误检测 ====================
// 与仿真引擎语义一致（fix-contract.md 2.1）：
//  - 一个输入允许接多个驱动：三态（def.tristate）/弱驱动（def.weak，上拉/下拉）并联允许；
//    两个及以上强驱动并联才报"驱动冲突"；强驱动 + 三态并联给出警告（三态使能时会冲突）
//  - 组合环路：先构建 fanout 表，Tarjan SCC 一次求出所有强连通分量；进入 isMemory 元件的边断开
//    （DFF/REG/计数器/CPU 等的反馈不算环路）。在电路副本上试运行引擎：振荡→错误，稳定（如 SR 锁存器）→警告
//  - 按 role 判定：role='input'/'power' 是信号源（不检查输出未连），role='output' 显示器不检查空闲输入，
//    带 inputDefaults / optionalInputs 的引脚允许悬空
// 导出：useErrorDetection(circuit) → { errors, warnings, detectErrors, quickCheckWireConflict }
//       analyzeCircuitErrors(components, wires) 纯函数版本（测试用）
import { ref, toRaw } from 'vue'
import { getComponentDef } from '../constants/componentTypes'
import { createEngine } from './useSimulation'

const nameOf = (c) => (c && (c.label || c.type)) || '?'

function pinName(def, dir, idx) {
  const l = def && def.portLabels && def.portLabels[dir] && def.portLabels[dir][idx]
  return l ? `${idx}(${l})` : `${idx}`
}

function driverKind(def) {
  if (!def) return 'strong'
  if (def.weak) return 'weak'
  if (def.tristate) return 'tristate'
  return 'strong'
}

/** 构建网表：byId、每个输入的驱动列表、元件级 fanout 邻接表、无效连线 */
function buildNet(components, wires) {
  const byId = new Map()
  const defs = new Map()
  for (const c of components) {
    byId.set(c.id, c)
    defs.set(c.id, getComponentDef(c.type))
  }
  const drivers = new Map() // `${id}:${port}` → [{ comp, port, def }]
  const adj = new Map() // id → Set(id)（组合边，进入 isMemory 元件的边断开）
  const outUsed = new Set() // `${id}:${port}`
  const invalid = []
  for (const c of components) adj.set(c.id, new Set())
  for (const w of wires) {
    if (!w || !w.from || !w.to) continue
    const a = byId.get(w.from.componentId)
    const b = byId.get(w.to.componentId)
    if (!a || !b) { invalid.push({ wire: w, comp: a || b, reason: 'missing' }); continue }
    const da = defs.get(a.id), db = defs.get(b.id)
    const nOut = Math.max(da ? da.outputs || 0 : 0, Array.isArray(a.outputs) ? a.outputs.length : 0)
    const nIn = Math.max(db ? db.inputs || 0 : 0, Array.isArray(b.inputs) ? b.inputs.length : 0)
    if (!(w.from.port >= 0 && w.from.port < nOut)) { invalid.push({ wire: w, comp: a, reason: 'from' }); continue }
    if (!(w.to.port >= 0 && w.to.port < nIn)) { invalid.push({ wire: w, comp: b, reason: 'to' }); continue }
    const key = `${b.id}:${w.to.port}`
    let list = drivers.get(key)
    if (!list) drivers.set(key, (list = []))
    if (!list.some(d => d.comp === a && d.port === w.from.port)) list.push({ comp: a, port: w.from.port, def: da })
    outUsed.add(`${a.id}:${w.from.port}`)
    if (!(db && db.isMemory)) adj.get(a.id).add(b.id)
  }
  return { byId, defs, drivers, adj, outUsed, invalid }
}

/** Tarjan 强连通分量（迭代实现，避免深递归爆栈）；返回含环的分量（大小>1 或自环） */
export function findCombinationalLoops(ids, adj) {
  let index = 0
  const idx = new Map(), low = new Map(), onStack = new Set()
  const stack = []
  const result = []
  for (const root of ids) {
    if (idx.has(root)) continue
    const work = [{ v: root, it: null }]
    while (work.length) {
      const frame = work[work.length - 1]
      const v = frame.v
      if (frame.it === null) {
        idx.set(v, index); low.set(v, index); index++
        stack.push(v); onStack.add(v)
        frame.it = (adj.get(v) || new Set()).values()
      }
      let pushed = false
      for (let n = frame.it.next(); !n.done; n = frame.it.next()) {
        const w = n.value
        if (!idx.has(w)) { work.push({ v: w, it: null }); pushed = true; break }
        if (onStack.has(w)) low.set(v, Math.min(low.get(v), idx.get(w)))
      }
      if (pushed) continue
      work.pop()
      if (work.length) {
        const p = work[work.length - 1].v
        low.set(p, Math.min(low.get(p), low.get(v)))
      }
      if (low.get(v) === idx.get(v)) {
        const scc = []
        let w
        do { w = stack.pop(); onStack.delete(w); scc.push(w) } while (w !== v)
        if (scc.length > 1 || (adj.get(v) && adj.get(v).has(v))) result.push(scc.reverse())
      }
    }
  }
  return result
}

/** 在电路副本上试运行一次引擎，判断是否振荡（不修改原电路） */
function oscillatesOnCopy(components, wires) {
  try {
    const copy = JSON.parse(JSON.stringify({ components, wires }, (k, v) =>
      (k === '_internalState' || k === 'waveformHistory' ? undefined : v)))
    const engine = createEngine(() => ({ components: copy.components, wires: copy.wires }))
    engine.run({ full: true })
    return engine.isOscillating()
  } catch (e) {
    return false
  }
}

/**
 * 纯函数版本：分析元件/连线，返回 { errors, warnings }
 * 每条记录：{ type, severity, component, components?, message, suggestion }
 */
export function analyzeCircuitErrors(components, wires) {
  const comps = (components || []).filter(Boolean)
  const ws = wires || []
  const errors = []
  const warnings = []
  const net = buildNet(comps, ws)

  // 1) 无效连线（端点不存在或下标越界，例如输出接到输出）
  for (const iv of net.invalid) {
    const w = iv.wire
    errors.push({
      type: 'invalid_wire',
      severity: 'error',
      component: iv.comp || null,
      wire: w,
      message: iv.reason === 'missing'
        ? '连线端点的元件不存在'
        : `连线引脚无效：${nameOf(iv.comp)} 的${iv.reason === 'to' ? '输入' : '输出'}引脚 ${iv.reason === 'to' ? w.to.port : w.from.port} 不存在`,
      suggestion: '删除这条连线后重新连接（输出只能接到输入）'
    })
  }

  // 2) 多驱动
  for (const [key, list] of net.drivers) {
    if (list.length < 2) continue
    const [id, portStr] = [key.slice(0, key.lastIndexOf(':')), key.slice(key.lastIndexOf(':') + 1)]
    const comp = net.byId.get(id)
    const def = net.defs.get(id)
    const port = Number(portStr)
    const strong = list.filter(d => driverKind(d.def) === 'strong')
    const tri = list.filter(d => driverKind(d.def) === 'tristate')
    const weak = list.filter(d => driverKind(d.def) === 'weak')
    const where = `${nameOf(comp)} 的输入引脚 ${pinName(def, 'inputs', port)}`
    if (strong.length >= 2) {
      errors.push({
        type: 'output_short',
        severity: 'error',
        component: comp,
        components: strong.map(d => d.comp),
        message: `驱动冲突：${where} 被 ${strong.length} 个强驱动输出（${strong.map(d => nameOf(d.comp)).join('、')}）同时驱动`,
        suggestion: '普通输出不能并联；共享总线请改用三态缓冲器（TRISTATE/TRI_BUFFER_8）或加逻辑门合并'
      })
    } else if (strong.length === 1 && tri.length > 0) {
      warnings.push({
        type: 'strong_tristate_mix',
        severity: 'warning',
        component: comp,
        components: list.map(d => d.comp),
        message: `${where} 同时接了普通输出 ${nameOf(strong[0].comp)} 和三态输出，三态使能时会产生冲突（X）`,
        suggestion: '总线上的所有驱动都应为三态输出，用上拉/下拉提供空闲电平'
      })
    } else if (strong.length === 0 && tri.length === 0 && weak.length > 1) {
      const vals = new Set(weak.map(d => (d.def && d.def.evaluate ? d.def.evaluate([], 0)[0] : 0)))
      if (vals.size > 1) {
        warnings.push({
          type: 'weak_conflict',
          severity: 'warning',
          component: comp,
          message: `${where} 同时接了上拉和下拉，空闲电平不确定`,
          suggestion: '只保留一个上拉或下拉'
        })
      }
    }
  }

  // 3) 运行时总线冲突：当前信号为 X 的输入
  for (const c of comps) {
    const def = net.defs.get(c.id)
    ;(c.inputs || []).forEach((p, i) => {
      if (p && p.signal === 'X') {
        errors.push({
          type: 'bus_conflict',
          severity: 'error',
          component: c,
          message: `总线冲突：${nameOf(c)} 的输入引脚 ${pinName(def, 'inputs', i)} 上多个驱动同时输出不同电平（X）`,
          suggestion: '同一时刻只允许一个三态驱动使能'
        })
      }
    })
  }

  // 4) 组合环路（Tarjan SCC）
  const loops = findCombinationalLoops(comps.map(c => c.id), net.adj)
  if (loops.length) {
    const osc = oscillatesOnCopy(comps, ws)
    for (const scc of loops) {
      const lc = scc.map(id => net.byId.get(id)).filter(Boolean)
      const rec = {
        type: 'feedback_loop',
        severity: osc ? 'error' : 'warning',
        component: lc[0],
        components: lc,
        oscillating: osc,
        message: `${osc ? '组合逻辑环路振荡' : '检测到组合逻辑环路'}：${lc.map(nameOf).join(' → ')}`,
        suggestion: osc
          ? '环路无法收敛（如奇数个反相器成环），请在反馈路径中加入触发器或寄存器'
          : '若是有意的锁存结构（如 SR 锁存器）可忽略；否则请在反馈路径中加入触发器'
      }
      ;(osc ? errors : warnings).push(rec)
    }
  }

  // 5) 悬空输入（只检查 role='logic'/'junction' 元件的必需输入）
  for (const c of comps) {
    const def = net.defs.get(c.id)
    if (!def) continue
    const role = def.role || 'logic'
    if (role !== 'logic' && role !== 'junction') continue
    const n = Math.max(def.inputs || 0, (c.inputs || []).length)
    const optional = new Set(def.optionalInputs || [])
    const defaults = def.inputDefaults || {}
    const floating = []
    for (let i = 0; i < n; i++) {
      if (net.drivers.has(`${c.id}:${i}`)) continue
      if (optional.has(i) || defaults[i] !== undefined) continue
      floating.push(pinName(def, 'inputs', i))
    }
    if (floating.length) {
      warnings.push({
        type: 'floating_input',
        severity: 'warning',
        component: c,
        message: `${nameOf(c)} 的输入引脚 ${floating.join('、')} 悬空（按低电平处理）`,
        suggestion: '请连接到开关、常量或上一级输出；需要固定电平时可用 CONST0/CONST1 或上拉/下拉'
      })
    }
  }

  // 6) 输出全部未连接（只检查 role='logic' 元件；信号源/电源/显示器不检查）
  for (const c of comps) {
    const def = net.defs.get(c.id)
    if (!def || (def.role || 'logic') !== 'logic') continue
    const n = Math.max(def.outputs || 0, (c.outputs || []).length)
    if (n === 0) continue
    let any = false
    for (let j = 0; j < n && !any; j++) if (net.outUsed.has(`${c.id}:${j}`)) any = true
    if (!any) {
      warnings.push({
        type: 'unconnected_output',
        severity: 'warning',
        component: c,
        message: `${nameOf(c)} 的输出没有连接到任何元件`,
        suggestion: '将输出连接到后续电路或 LED 观察结果'
      })
    }
  }

  return { errors, warnings }
}

/**
 * 连线前快速检查（与引擎多驱动语义一致）
 * @returns {{ valid: boolean, reason: string, warning?: string }}
 */
export function quickCheckWireConflict(fromComp, fromPort, toComp, toPort, wires, lookup) {
  const wiresList = wires && wires.value ? wires.value : (Array.isArray(wires) ? wires : [])
  const getComp = typeof lookup === 'function' ? lookup : null
  if (!fromComp || !toComp) return { valid: false, reason: '连线端点无效' }
  const fromDef = getComponentDef(fromComp.type)
  const toDef = getComponentDef(toComp.type)
  const nOut = Math.max(fromDef ? fromDef.outputs || 0 : 0, (fromComp.outputs || []).length)
  const nIn = Math.max(toDef ? toDef.inputs || 0 : 0, (toComp.inputs || []).length)
  if (!(fromPort >= 0 && fromPort < nOut)) return { valid: false, reason: '起点不是有效的输出引脚' }
  if (!(toPort >= 0 && toPort < nIn)) return { valid: false, reason: '终点不是有效的输入引脚' }
  const existing = wiresList.filter(w => w && w.to && w.to.componentId === toComp.id && w.to.port === toPort)
  if (existing.some(w => w.from && w.from.componentId === fromComp.id && w.from.port === fromPort)) {
    return { valid: false, reason: '这两个引脚之间已有连线' }
  }
  if (existing.length === 0) return { valid: true, reason: '' }
  const newKind = driverKind(fromDef)
  let strong = newKind === 'strong' ? 1 : 0
  let tri = newKind === 'tristate' ? 1 : 0
  for (const w of existing) {
    const src = getComp ? getComp(w.from.componentId) : null
    const k = src ? driverKind(getComponentDef(src.type)) : (w.from && w.from.weak ? 'weak' : 'strong')
    if (k === 'strong') strong++
    else if (k === 'tristate') tri++
  }
  if (strong >= 2) return { valid: false, reason: '该输入已被普通输出驱动，两个普通输出并联会冲突（请使用三态缓冲器）' }
  if (strong === 1 && tri > 0) return { valid: true, reason: '', warning: '普通输出与三态输出并联，三态使能时会冲突' }
  return { valid: true, reason: '' }
}

export function useErrorDetection(circuit) {
  const errors = ref([])
  const warnings = ref([])

  function detectErrors() {
    const res = analyzeCircuitErrors(toRaw(circuit.components.value) || [], toRaw(circuit.wires.value) || [])
    errors.value = res.errors
    warnings.value = res.warnings
    return { errors: [...res.errors], warnings: [...res.warnings] }
  }

  function quickCheck(fromComp, fromPort, toComp, toPort, wires) {
    const lookup = circuit.getComponentById ? (id) => circuit.getComponentById(id) : null
    return quickCheckWireConflict(fromComp, fromPort, toComp, toPort, wires || circuit.wires, lookup)
  }

  return {
    errors,
    warnings,
    detectErrors,
    quickCheckWireConflict: quickCheck
  }
}
