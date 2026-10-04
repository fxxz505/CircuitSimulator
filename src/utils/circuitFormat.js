// 电路存档格式：版本号与迁移表。
// 新增迁移时只需在 MIGRATIONS 末尾追加 { from, to, description, migrate }，并把 SAVE_VERSION 加一。
//
// v1 → v2 的端口重映射表由 ENGINE/CPU 维护在 src/utils/portMigrations.js：
//   export const PORT_MIGRATIONS_V1_TO_V2 = {
//     COMP8: { outputs: { 0: 2, 2: 0 } },            // 旧下标 → 新下标（对象形式）
//     SOME:  { inputs: [0, 1, null, 2] },             // 数组形式：下标 = 旧下标，值 = 新下标
//     ...                                             // 值为 null 表示该引脚已删除，连到它的连线会被移除并提示
//   }
// 未列出的下标保持不变。该文件可能尚不存在，这里用 import.meta.glob 做“存在才导入”，
// 文件出现后无需改动本模块即可自动生效；表中某类型的条目会覆盖下面的内置默认条目。

/** 当前存档版本 */
export const SAVE_VERSION = 2

const optionalModules = import.meta.glob('./portMigrations.js', { eager: true })
const portMigrationsModule = optionalModules['./portMigrations.js'] || null

/** 内置默认（portMigrations.js 不存在或未覆盖时使用） */
export const DEFAULT_PORT_MIGRATIONS_V1_TO_V2 = Object.freeze({
  // COMP8 输出由 LT/EQ/GT 统一为 GT/EQ/LT（端口 0 与 2 互换）
  COMP8: { outputs: { 0: 2, 2: 0 } }
})

/** portMigrations.js 提供的表（不存在时为 null） */
export function getExternalPortMigrations() {
  const t = portMigrationsModule && portMigrationsModule.PORT_MIGRATIONS_V1_TO_V2
  return t && typeof t === 'object' ? t : null
}

/** portMigrations.js 提供的实例属性迁移（TYPE: (comp) => props 补丁 | null），不存在时为 null */
export function getExternalPropMigrations() {
  const t = portMigrationsModule && portMigrationsModule.PROP_MIGRATIONS_V1_TO_V2
  return t && typeof t === 'object' ? t : null
}

/**
 * 应用实例属性迁移（行为语义变化，如 CLOCKDIVIDER 分频比修正）
 * @param {object[]} components
 * @param {object|null} table
 * @returns {number} 被修改的元件数
 */
export function applyPropMigrations(components, table = getExternalPropMigrations()) {
  if (!table || !Array.isArray(components)) return 0
  let n = 0
  for (const c of components) {
    if (!c || typeof table[c.type] !== 'function') continue
    let patch = null
    try { patch = table[c.type](c) } catch { patch = null }
    if (patch && typeof patch === 'object') {
      c.props = { ...(c.props && typeof c.props === 'object' ? c.props : {}), ...patch }
      n++
    }
  }
  return n
}

/** 合并后的 v1→v2 端口迁移表 */
export function getPortMigrationTable(external = getExternalPortMigrations()) {
  return { ...DEFAULT_PORT_MIGRATIONS_V1_TO_V2, ...(external || {}) }
}

/**
 * 把映射规范化为 Map<旧下标, 新下标|null>
 * @param {Record<number, number|null>|Array<number|null>|undefined} m
 */
export function normalizePortMap(m) {
  const out = new Map()
  if (!m) return out
  if (Array.isArray(m)) {
    m.forEach((to, from) => {
      if (to === null || Number.isInteger(to)) out.set(from, to)
    })
    return out
  }
  if (typeof m === 'object') {
    for (const [k, to] of Object.entries(m)) {
      const from = Number(k)
      if (!Number.isInteger(from)) continue
      if (to === null || Number.isInteger(to)) out.set(from, to)
    }
  }
  return out
}

/** 按映射重排端口数组（null 的引脚丢弃；新下标超出原长度时用 {value:0} 补齐） */
function permutePorts(arr, map) {
  if (!Array.isArray(arr) || map.size === 0) return arr
  const copy = arr.slice()
  // 先清空所有被移走的位置，再写入目标位置（支持交换）
  for (const from of map.keys()) if (from < arr.length) copy[from] = undefined
  for (const [from, to] of map) {
    if (from >= arr.length || to === null) continue
    copy[to] = arr[from]
  }
  for (let i = 0; i < copy.length; i++) if (copy[i] === undefined) copy[i] = { value: 0 }
  return copy
}

/**
 * 端口重映射：把某类型元件的输入/输出端口下标按映射表改写（同时修正连线与端口数组）。
 * 映射到 null 的端口：连到它的连线被删除（含从被删连线分出的分支线）。
 * @param {object} data { components, wires }
 * @param {string} type 元件类型
 * @param {{ inputs?: object|Array, outputs?: object|Array }} map 旧下标 -> 新下标|null
 * @returns {{ data: object, removedWires: number }}
 */
export function remapPortsDetailed(data, type, map) {
  const comps = Array.isArray(data.components) ? data.components : []
  const wires = Array.isArray(data.wires) ? data.wires : []
  const ids = new Set(comps.filter(c => c && c.type === type).map(c => c.id))
  if (ids.size === 0) return { data, removedWires: 0 }
  const outMap = normalizePortMap(map && map.outputs)
  const inMap = normalizePortMap(map && map.inputs)
  const removed = new Set()
  for (const w of wires) {
    if (!w || !w.from || !w.to) continue
    if (ids.has(w.from.componentId) && outMap.has(w.from.port)) {
      const to = outMap.get(w.from.port)
      if (to === null) { removed.add(w.id); continue }
      w.from = { ...w.from, port: to }
    }
    if (ids.has(w.to.componentId) && inMap.has(w.to.port)) {
      const to = inMap.get(w.to.port)
      if (to === null) { removed.add(w.id); continue }
      w.to = { ...w.to, port: to }
    }
  }
  let removedWires = 0
  if (removed.size) {
    // 从被删连线分出的分支同源，也一并删除
    let grew = true
    while (grew) {
      grew = false
      for (const w of wires) {
        if (w && !removed.has(w.id) && w.startPointRef && removed.has(w.startPointRef.wireId)) {
          removed.add(w.id)
          grew = true
        }
      }
    }
    const kept = wires.filter(w => !(w && removed.has(w.id)))
    removedWires = wires.length - kept.length
    data.wires = kept
  }
  for (const c of comps) {
    if (!c || !ids.has(c.id)) continue
    c.outputs = permutePorts(c.outputs, outMap)
    c.inputs = permutePorts(c.inputs, inMap)
  }
  return { data, removedWires }
}

/** 兼容旧接口：只返回 data */
export function remapPorts(data, type, map) {
  return remapPortsDetailed(data, type, map).data
}

/** 对嵌入的自定义元件定义内部电路做同样的端口迁移 */
function migrateCustomDefPorts(def, table, warn) {
  if (!def || typeof def !== 'object') return
  const inner = { components: def.internalComponents, wires: def.internalWires }
  if (!Array.isArray(inner.components) || !Array.isArray(inner.wires)) return
  const byId = new Map(inner.components.filter(Boolean).map(c => [c.id, c]))
  for (const [type, map] of Object.entries(table)) {
    const r = remapPortsDetailed(inner, type, map)
    if (r.removedWires) warn(`自定义元件「${def.name || def.id}」内部有 ${r.removedWires} 条连线连接到 ${type} 已删除的引脚，已移除`)
    // 外部引脚映射（inputPorts/outputPorts 指向内部元件端口）
    const inMap = normalizePortMap(map && map.inputs)
    const outMap = normalizePortMap(map && map.outputs)
    const fix = (list, m, kind) => {
      if (!Array.isArray(list) || m.size === 0) return
      for (const p of list) {
        const c = p && byId.get(p.componentId)
        if (!c || c.type !== type || !m.has(p.port)) continue
        const to = m.get(p.port)
        if (to === null) warn(`自定义元件「${def.name || def.id}」的${kind}引脚引用了 ${type} 已删除的引脚，请重新打包`)
        else p.port = to
      }
    }
    fix(def.inputPorts, inMap, '输入')
    fix(def.outputPorts, outMap, '输出')
  }
  def.internalWires = inner.wires
}

/**
 * 应用 v1→v2 端口迁移表。
 * @param {object} data
 * @param {(msg: string) => void} warn
 * @param {object} [table] 默认使用 getPortMigrationTable()
 * @returns {string[]} 实际发生迁移的元件类型
 */
export function applyPortMigrations(data, warn = () => {}, table = getPortMigrationTable()) {
  const touched = []
  const comps = Array.isArray(data.components) ? data.components : []
  const present = new Set(comps.filter(Boolean).map(c => c.type))
  for (const [type, map] of Object.entries(table)) {
    if (!map || !present.has(type)) continue
    const r = remapPortsDetailed(data, type, map)
    touched.push(type)
    if (r.removedWires) warn(`${type} 的部分引脚在新版本中已删除或含义改变，已移除 ${r.removedWires} 条相关连线，请检查电路`)
  }
  if (Array.isArray(data.customDefs)) {
    for (const d of data.customDefs) migrateCustomDefPorts(d, table, warn)
  }
  return touched
}

/**
 * 迁移表（按版本顺序）。每项把 from 版本的数据原地改写为 to 版本。
 * migrate(data, ctx)：ctx.warn(msg) 记录给用户的提示
 * @type {{ from: number, to: number, description: string, migrate: (data: object, ctx: { warn: Function }) => object }[]}
 */
export const MIGRATIONS = [
  {
    from: 1,
    to: 2,
    description: 'v1→v2 引脚重映射（COMP8 输出 GT/EQ/LT 统一、元件追加/调整的引脚）与实例属性修正',
    migrate(data, ctx) {
      applyPortMigrations(data, ctx.warn)
      applyPropMigrations(data.components)
      if (Array.isArray(data.customDefs)) {
        for (const d of data.customDefs) if (d) applyPropMigrations(d.internalComponents)
      }
      return data
    }
  }
]

/** 读取存档的版本号：缺省（旧版导出文件）视为 1 */
export function getVersion(data) {
  const v = Number(data && data.version)
  return Number.isInteger(v) && v >= 1 ? v : 1
}

/**
 * 把任意版本的存档迁移到 SAVE_VERSION。
 * @param {object} data 已解析的存档对象（会被原地修改）
 * @returns {{ data: object, applied: string[], warnings: string[] }}
 */
export function migrate(data) {
  const applied = []
  const warnings = []
  if (!data || typeof data !== 'object') return { data, applied, warnings }
  let v = getVersion(data)
  if (v > SAVE_VERSION) {
    warnings.push(`存档版本 v${v} 高于当前程序支持的 v${SAVE_VERSION}，部分内容可能无法识别`)
    return { data, applied, warnings }
  }
  const ctx = { warn: msg => warnings.push(msg) }
  while (v < SAVE_VERSION) {
    const step = MIGRATIONS.find(m => m.from === v)
    if (!step) {
      warnings.push(`缺少 v${v} 的迁移规则`)
      break
    }
    data = step.migrate(data, ctx) || data
    applied.push(step.description)
    v = step.to
  }
  data.version = v
  // 存档里嵌入的自定义元件定义已与存档同版本（v1 的已在上面迁移），标记格式版本，
  // 防止 useCustomComponents 导入时按旧格式再迁移一次（例如 COMP8 输出被交换两次）
  if (v === SAVE_VERSION && Array.isArray(data.customDefs)) {
    for (const d of data.customDefs) if (d && typeof d === 'object' && !(Number(d.defFormat) >= SAVE_VERSION)) d.defFormat = SAVE_VERSION
  }
  return { data, applied, warnings }
}
