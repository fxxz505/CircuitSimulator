// 电路数据校验与清洗：导入文件、恢复自动保存时使用。
// 返回清洗后的数据副本以及提示信息，不抛异常。
import { getComponentDef } from './componentDefs'

/** 自定义元件 id 允许的字符（防止注入奇怪的 key） */
export const CUSTOM_ID_RE = /^[A-Za-z0-9_-]{1,64}$/

const ZOOM_MIN = 0.1
const ZOOM_MAX = 5

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const isFiniteNum = v => typeof v === 'number' && Number.isFinite(v)
const isPortIndex = v => Number.isInteger(v) && v >= 0

function normalizePorts(arr, count) {
  const src = Array.isArray(arr) ? arr : []
  const out = []
  for (let i = 0; i < count; i++) {
    const p = src[i]
    out.push(isObj(p) ? { ...p, value: p.value ? 1 : 0 } : { value: 0 })
  }
  return out
}

/**
 * 校验并清洗电路数据。
 * @param {any} data 解析后的 JSON
 * @param {{ getDef?: (type: string) => object|null }} [options]
 *   getDef 返回元件定义（含 inputs/outputs 数量），未知类型返回 null
 * @returns {{ ok: boolean, data: object|null, errors: string[], warnings: string[] }}
 */
export function validateCircuit(data, options = {}) {
  const getDef = options.getDef || getComponentDef
  const errors = []
  const warnings = []

  if (!isObj(data)) {
    return { ok: false, data: null, errors: ['电路数据不是对象'], warnings }
  }
  if (!Array.isArray(data.components)) errors.push('components 不是数组')
  if (!Array.isArray(data.wires)) errors.push('wires 不是数组')
  if (errors.length) return { ok: false, data: null, errors, warnings }

  // ---------- 自定义元件定义 ----------
  let customDefs
  if (data.customDefs !== undefined) {
    if (!Array.isArray(data.customDefs)) {
      warnings.push('customDefs 不是数组，已忽略')
    } else {
      customDefs = data.customDefs.filter(d => {
        const ok = isObj(d) && typeof d.id === 'string' && CUSTOM_ID_RE.test(d.id)
        if (!ok) warnings.push('已忽略一个 id 非法的自定义元件定义')
        return ok
      })
    }
  }

  // ---------- 元件 ----------
  const unknownTypes = new Set()
  const ids = new Set()
  const portCount = new Map() // id -> { inputs, outputs }
  const components = []
  data.components.forEach((c, idx) => {
    if (!isObj(c)) {
      warnings.push(`第 ${idx + 1} 个元件不是对象，已移除`)
      return
    }
    if (typeof c.id !== 'string' || !c.id) {
      warnings.push(`第 ${idx + 1} 个元件缺少 id，已移除`)
      return
    }
    if (ids.has(c.id)) {
      warnings.push(`元件 id 重复：${c.id}，已移除重复项`)
      return
    }
    if (typeof c.type !== 'string' || !c.type) {
      warnings.push(`元件 ${c.id} 缺少类型，已移除`)
      return
    }
    if (c.type.startsWith('CUSTOM_') && !CUSTOM_ID_RE.test(c.type)) {
      warnings.push(`元件 ${c.id} 的自定义类型 id 非法，已移除`)
      return
    }
    const def = getDef(c.type)
    if (!def) {
      unknownTypes.add(c.type)
      return
    }
    const comp = { ...c }
    if (!isFiniteNum(comp.x)) comp.x = 0
    if (!isFiniteNum(comp.y)) comp.y = 0
    if (!isFiniteNum(comp.width) || comp.width <= 0) comp.width = def.width || 60
    if (!isFiniteNum(comp.height) || comp.height <= 0) comp.height = def.height || 40
    if (comp.props !== undefined && !isObj(comp.props)) comp.props = {}
    if (isObj(def.props)) {
      // 旧存档缺少实例属性时用 schema 默认值补齐
      const filled = { ...(comp.props || {}) }
      for (const [key, schema] of Object.entries(def.props)) {
        if (filled[key] === undefined && isObj(schema) && schema.default !== undefined) filled[key] = schema.default
      }
      comp.props = filled
    }
    if (comp.label !== undefined && typeof comp.label !== 'string') comp.label = String(comp.label)
    const nIn = Number.isInteger(def.inputs) ? def.inputs : (Array.isArray(c.inputs) ? c.inputs.length : 0)
    const nOut = Number.isInteger(def.outputs) ? def.outputs : (Array.isArray(c.outputs) ? c.outputs.length : 0)
    comp.inputs = normalizePorts(c.inputs, nIn)
    comp.outputs = normalizePorts(c.outputs, nOut)
    if (comp.breakpoints !== undefined) {
      comp.breakpoints = Array.isArray(comp.breakpoints)
        ? comp.breakpoints.filter(a => Number.isInteger(a) && a >= 0)
        : []
    }
    ids.add(comp.id)
    portCount.set(comp.id, { inputs: nIn, outputs: nOut })
    components.push(comp)
  })
  if (unknownTypes.size) {
    warnings.push(`已过滤未知类型的元件：${[...unknownTypes].join(', ')}`)
  }

  // ---------- 连线 ----------
  const wireIds = new Set()
  let dropped = 0
  const wires = []
  for (const w of data.wires) {
    if (!isObj(w) || !isObj(w.from) || !isObj(w.to)) { dropped++; continue }
    const fromPorts = portCount.get(w.from.componentId)
    const toPorts = portCount.get(w.to.componentId)
    if (!fromPorts || !toPorts) { dropped++; continue }
    if (!isPortIndex(w.from.port) || w.from.port >= fromPorts.outputs) { dropped++; continue }
    if (!isPortIndex(w.to.port) || w.to.port >= toPorts.inputs) { dropped++; continue }
    const wire = { ...w, from: { ...w.from }, to: { ...w.to }, value: w.value ? 1 : 0 }
    if (typeof wire.id !== 'string' || !wire.id || wireIds.has(wire.id)) {
      let n = wires.length + 1
      while (wireIds.has(`wire_imp_${n}`)) n++
      wire.id = `wire_imp_${n}`
    }
    wire.points = Array.isArray(w.points)
      ? w.points.filter(p => isObj(p) && isFiniteNum(p.x) && isFiniteNum(p.y)).map(p => ({ x: p.x, y: p.y }))
      : []
    if (wire.startPoint != null && !(isObj(wire.startPoint) && isFiniteNum(wire.startPoint.x) && isFiniteNum(wire.startPoint.y))) {
      wire.startPoint = null
    }
    wireIds.add(wire.id)
    wires.push(wire)
  }
  // 分支引用必须指向存在的连线
  for (const w of wires) {
    if (w.startPointRef != null) {
      if (!isObj(w.startPointRef) || !wireIds.has(w.startPointRef.wireId)) w.startPointRef = null
    }
  }
  if (dropped) warnings.push(`已移除 ${dropped} 条无效连线（引用的元件或端口不存在）`)

  // ---------- 视口 ----------
  let viewport
  if (data.viewport !== undefined) {
    const v = data.viewport
    if (isObj(v) && isFiniteNum(v.x) && isFiniteNum(v.y) && isFiniteNum(v.zoom) && v.zoom > 0) {
      viewport = { x: v.x, y: v.y, zoom: Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, v.zoom)) }
    } else {
      warnings.push('视口数据无效，已忽略')
    }
  }

  const result = { ...data, components, wires }
  if (viewport) result.viewport = viewport
  else delete result.viewport
  if (customDefs) result.customDefs = customDefs
  else delete result.customDefs
  return { ok: true, data: result, errors, warnings }
}
