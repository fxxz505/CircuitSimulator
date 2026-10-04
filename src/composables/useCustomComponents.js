// ==================== 自定义元件（打包 / 定义管理 / 导入导出） ====================
// 定义结构：{ id, uuid, version, name, width, height, color, label, inputs, outputs,
//            internalComponents, internalWires, inputPorts, outputPorts, isCustom: true }
//   - id：电路中 comp.type 使用的键（兼容旧的 CUSTOM_n）
//   - uuid：全局唯一标识，导入时按 uuid 去重；version：同一 uuid 的版本号
// 本模块向 componentTypes 注册 provider，componentTypes 不再 import 本模块（消除循环依赖）
import { ref } from 'vue'
import {
  COMPONENT_TYPES, CATEGORIES, registerCustomComponentProvider, cloneState
} from '../constants/componentTypes'
import { applyPortMigrations, applyPropMigrations } from '../utils/circuitFormat'

/**
 * 自定义元件定义的格式版本（与电路存档 SAVE_VERSION 对应）。
 * 缺省视为 1：内部元件/连线仍是 v1 引脚编号，加载时按 PORT_MIGRATIONS_V1_TO_V2 / PROP_MIGRATIONS_V1_TO_V2 迁移。
 * 注意：def.version 是同一 uuid 的内容版本号，与格式版本无关。
 */
export const CUSTOM_DEF_FORMAT = 2

export const customComponents = ref([])

let customComponentIdCounter = 0

function genUuid() {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  } catch (e) { /* 忽略 */ }
  const h = () => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0')
  return `${h()}${h()}-${h()}-4${h().slice(1)}-${h()}-${h()}${h()}${h()}`
}

function bumpCounterFromId(id) {
  const m = /CUSTOM_(\d+)/.exec(id || '')
  if (m) customComponentIdCounter = Math.max(customComponentIdCounter, parseInt(m[1], 10))
}

/** 端口数组补齐/截断到定义的引脚数（迁移后内部元件与新版定义一致） */
function fitPorts(arr, n) {
  const out = Array.isArray(arr) ? arr.slice(0, n) : []
  while (out.length < n) out.push({ value: 0 })
  return out.map(p => (p && typeof p === 'object' ? p : { value: 0 }))
}

/**
 * v1 → v2：内部连线/外部引脚映射按端口迁移表改写，内部元件按属性迁移表修正，内置元件端口数组对齐新定义。
 * @returns {boolean} 是否执行了迁移
 */
function migrateDefFormat(d, warn) {
  if (Number(d.defFormat) >= CUSTOM_DEF_FORMAT) return false
  applyPortMigrations({ components: [], wires: [], customDefs: [d] }, warn)
  applyPropMigrations(d.internalComponents)
  for (const ic of d.internalComponents) {
    const def = ic && COMPONENT_TYPES[ic.type]
    if (!def) continue
    if (Number.isInteger(def.inputs)) ic.inputs = fitPorts(ic.inputs, def.inputs)
    if (Number.isInteger(def.outputs)) ic.outputs = fitPorts(ic.outputs, def.outputs)
  }
  d.defFormat = CUSTOM_DEF_FORMAT
  return true
}

/**
 * 补齐旧定义缺少的 uuid / version 字段，并把旧格式（v1 引脚编号）的内部电路迁移到当前格式。
 * @param {object} d
 * @param {(msg: string) => void} [warn] 迁移提示（连线被删除等）
 */
export function upgradeDef(d, warn = msg => console.warn(msg)) {
  if (!d || typeof d !== 'object') return d
  if (!d.uuid) d.uuid = genUuid()
  if (!d.version) d.version = 1
  d.isCustom = true
  if (!Array.isArray(d.internalComponents)) d.internalComponents = []
  if (!Array.isArray(d.internalWires)) d.internalWires = []
  if (!Array.isArray(d.inputPorts)) d.inputPorts = []
  if (!Array.isArray(d.outputPorts)) d.outputPorts = []
  migrateDefFormat(d, warn)
  return d
}

function hasStorage() {
  return typeof localStorage !== 'undefined'
}

export function loadCustomComponents() {
  // 非浏览器环境（如 vitest 的 node 环境）没有 localStorage，直接跳过
  if (!hasStorage()) return
  try {
    const saved = localStorage.getItem('customComponents')
    if (saved) {
      const data = JSON.parse(saved)
      if (Array.isArray(data)) {
        const valid = data.filter(d => d && d.id)
        const needSave = valid.some(d => !(Number(d.defFormat) >= CUSTOM_DEF_FORMAT))
        customComponents.value = valid.map(d => upgradeDef(d))
        customComponents.value.forEach(c => bumpCounterFromId(c.id))
        // 旧格式定义迁移后立即写回，避免下次加载重复迁移
        if (needSave) saveCustomComponents()
      }
    }
  } catch (e) {
    console.error('加载自定义元件失败:', e)
  }
}

export function clearAllCustomComponents() {
  customComponents.value = []
  customComponentIdCounter = 0
  if (hasStorage()) localStorage.removeItem('customComponents')
}

export function saveCustomComponents() {
  if (!hasStorage()) return
  try {
    localStorage.setItem('customComponents', JSON.stringify(customComponents.value))
  } catch (e) {
    console.error('保存自定义元件失败:', e)
  }
}

// ---------- 定义查询（原 componentTypes.js 中的实现） ----------
const defCache = new WeakMap()

function findCustom(id) {
  const list = customComponents.value
  for (let i = 0; i < list.length; i++) if (list[i].id === id) return list[i]
  return null
}

function internalHasMemory(data, depth = 0) {
  if (depth > 16) return false
  return (data.internalComponents || []).some(ic => {
    const d = COMPONENT_TYPES[ic.type]
    if (d) return !!d.isMemory
    const sub = findCustom(ic.type)
    return sub ? internalHasMemory(sub, depth + 1) : false
  })
}

export function getCustomComponentDef(id) {
  const data = findCustom(id)
  if (!data) return null
  let def = defCache.get(data)
  if (def && def._inputs === data.inputs && def._outputs === data.outputs) return def
  const inLabels = (data.inputPorts || []).map((p, i) => p.label || `IN${i}`)
  const outLabels = (data.outputPorts || []).map((p, i) => p.label || `OUT${i}`)
  def = {
    type: id,
    name: data.name,
    inputs: data.inputs,
    outputs: data.outputs,
    width: data.width,
    height: data.height,
    color: data.color,
    label: data.label,
    isCustom: true,
    customData: data,
    role: 'logic',
    isMemory: internalHasMemory(data),
    clockPins: [],
    inputDefaults: {},
    props: {},
    portLabels: { inputs: inLabels, outputs: outLabels },
    // 内部输出端口来自三态器件时，外部也可能为 Z
    tristate: (data.outputPorts || []).some(p => {
      const ic = (data.internalComponents || []).find(c => c.id === p.componentId)
      const d = ic && (COMPONENT_TYPES[ic.type] || getCustomComponentDef(ic.type))
      return !!(d && d.tristate)
    }),
    _inputs: data.inputs,
    _outputs: data.outputs
  }
  defCache.set(data, def)
  return def
}

export function getAllComponentTypes() {
  const types = { ...COMPONENT_TYPES }
  customComponents.value.forEach(comp => {
    types[comp.id] = getCustomComponentDef(comp.id)
  })
  return types
}

/** 刷新"自定义"分类（按 id 'custom' 查找，原地更新） */
export function updateCategoriesWithCustom() {
  const cat = CATEGORIES.find(c => c.id === 'custom')
  if (cat) cat.components = customComponents.value.map(c => c.id)
}

registerCustomComponentProvider({
  getDef: getCustomComponentDef,
  getAll: getAllComponentTypes,
  update: updateCategoriesWithCustom
})

function defOf(type) {
  return COMPONENT_TYPES[type] || getCustomComponentDef(type)
}

// ---------- 打包 ----------
// 内部元件只保留白名单字段，状态深拷贝；不带 _internalState / waveformHistory 等运行态
const KEEP_FIELDS = ['id', 'type', 'x', 'y', 'width', 'height', 'rotation', 'flippedX', 'flippedY', 'label', 'text', 'divideBy', 'frequency', 'dutyCycle', 'phase', 'enabled', 'portConfig', 'directMode', 'portNumber', 'assemblySource']

function packComponent(c) {
  const out = {}
  for (const k of KEEP_FIELDS) if (c[k] !== undefined) out[k] = cloneState(c[k])
  if (c.props) out.props = cloneState(c.props)
  out.state = cloneState(c.state === undefined ? 0 : c.state)
  out.lastClock = 0
  const def = defOf(c.type)
  const nIn = Math.max(def ? def.inputs || 0 : 0, Array.isArray(c.inputs) ? c.inputs.length : 0)
  const nOut = Math.max(def ? def.outputs || 0 : 0, Array.isArray(c.outputs) ? c.outputs.length : 0)
  out.inputs = Array.from({ length: nIn }, () => ({ value: 0 }))
  out.outputs = Array.from({ length: nOut }, () => ({ value: 0 }))
  return out
}

/**
 * 把选中的元件打包为自定义元件。未连线的输入/输出引脚成为外部端口（按元件顺序）。
 * 支持嵌套自定义元件。空选择时抛出错误。
 */
export function createCustomComponent(name, components, wires) {
  const list = (components || []).filter(Boolean)
  if (list.length === 0) throw new Error('未选择任何元件，无法打包')
  const ids = new Set(list.map(c => c.id))
  const innerWires = (wires || []).filter(w => ids.has(w.from.componentId) && ids.has(w.to.componentId))

  let realId
  do { realId = `CUSTOM_${++customComponentIdCounter}` } while (findCustom(realId))

  const minX = Math.min(...list.map(c => c.x || 0))
  const minY = Math.min(...list.map(c => c.y || 0))
  const maxX = Math.max(...list.map(c => (c.x || 0) + (c.width || 0)))
  const maxY = Math.max(...list.map(c => (c.y || 0) + (c.height || 0)))

  const inputPorts = []
  const outputPorts = []
  const connectedIn = new Set(innerWires.map(w => `${w.to.componentId}:${w.to.port}`))
  const connectedOut = new Set(innerWires.map(w => `${w.from.componentId}:${w.from.port}`))

  list.forEach(comp => {
    const def = defOf(comp.type)
    if (!def || def.role === 'text') return
    const nIn = Math.max(def.inputs || 0, Array.isArray(comp.inputs) ? comp.inputs.length : 0)
    const nOut = Math.max(def.outputs || 0, Array.isArray(comp.outputs) ? comp.outputs.length : 0)
    const inL = (def.portLabels && def.portLabels.inputs) || []
    const outL = (def.portLabels && def.portLabels.outputs) || []
    for (let i = 0; i < nIn; i++) {
      if (!connectedIn.has(`${comp.id}:${i}`)) {
        inputPorts.push({ componentId: comp.id, port: i, label: `IN${inputPorts.length}`, pinLabel: inL[i] || '' })
      }
    }
    for (let i = 0; i < nOut; i++) {
      if (!connectedOut.has(`${comp.id}:${i}`)) {
        outputPorts.push({ componentId: comp.id, port: i, label: `OUT${outputPorts.length}`, pinLabel: outL[i] || '' })
      }
    }
  })

  const GRID_SIZE = 20
  const snap = (v) => Math.round(v / GRID_SIZE) * GRID_SIZE

  const internalWires = innerWires.map(w => ({
    from: { componentId: w.from.componentId, port: w.from.port },
    to: { componentId: w.to.componentId, port: w.to.port },
    points: (w.points || []).map(p => ({ x: snap(p.x - minX + 30), y: snap(p.y - minY + 20) }))
  }))

  const internalComponents = list.map(c => {
    const pc = packComponent(c)
    pc.x = snap((c.x || 0) - minX + 30)
    pc.y = snap((c.y || 0) - minY + 20)
    return pc
  })

  const portRows = Math.max(inputPorts.length, outputPorts.length)
  const customComp = {
    id: realId,
    uuid: genUuid(),
    version: 1,
    defFormat: CUSTOM_DEF_FORMAT,
    name: name || realId,
    width: Math.max(80, maxX - minX + 60),
    height: Math.max(maxY - minY + 40, (portRows + 1) * 20),
    color: '#9b59b6',
    label: (name && name.substring(0, 4)) || 'CUST',
    inputs: inputPorts.length,
    outputs: outputPorts.length,
    isCustom: true,
    internalComponents,
    internalWires,
    inputPorts,
    outputPorts,
    expanded: false
  }

  customComponents.value.push(customComp)
  saveCustomComponents()
  updateCategoriesWithCustom()
  return customComp
}

export function removeCustomComponent(id) {
  const idx = customComponents.value.findIndex(c => c.id === id)
  if (idx > -1) {
    customComponents.value.splice(idx, 1)
    saveCustomComponents()
    updateCategoriesWithCustom()
  }
}

// ---------- 序列化 / 导入（供电路文件嵌入定义） ----------
function collectDeps(id, out, seen) {
  if (seen.has(id)) return
  const d = findCustom(id)
  if (!d) return
  seen.add(id)
  for (const ic of d.internalComponents || []) {
    if (!COMPONENT_TYPES[ic.type]) collectDeps(ic.type, out, seen)
  }
  out.push(d) // 依赖先于使用者
}

/**
 * 序列化指定自定义元件定义（含其嵌套依赖），返回深拷贝数组，可直接写入电路文件。
 * @param {string[]} [ids] 省略则序列化全部
 */
export function serializeCustomDefs(ids) {
  const want = ids ? [...new Set(ids)] : customComponents.value.map(c => c.id)
  const out = []
  const seen = new Set()
  want.forEach(id => collectDeps(id, out, seen))
  return out.map(d => JSON.parse(JSON.stringify(d)))
}

function sameContent(a, b) {
  const strip = (d) => JSON.stringify({ c: d.internalComponents, w: d.internalWires, i: d.inputPorts, o: d.outputPorts })
  return strip(a) === strip(b)
}

/**
 * 导入定义（电路文件嵌入的定义或导出的 JSON）。按 uuid 去重：
 *  - 本机已有同 uuid：沿用本机 id；导入版本更高时更新内容
 *  - 无 uuid 的旧定义：同 id 且内容相同则复用；同 id 内容不同则分配新 id（不再覆盖本机定义）
 * @returns {{ idMap: Object<string,string>, added: string[], updated: string[] }}
 *          idMap：文件中的 id → 本机 id，调用方应据此改写电路中 comp.type
 */
export function importCustomDefs(defs) {
  const list = (Array.isArray(defs) ? defs : [defs]).filter(d => d && typeof d === 'object' && d.id)
  const idMap = {}
  const added = []
  const updated = []
  const pending = []
  for (const raw of list) {
    const d = JSON.parse(JSON.stringify(raw))
    // 先把旧格式内部电路迁移到当前格式，再做去重比较（否则与本机已迁移的同一定义内容不同）
    for (const k of ['internalComponents', 'internalWires', 'inputPorts', 'outputPorts']) if (!Array.isArray(d[k])) d[k] = []
    migrateDefFormat(d, msg => console.warn(msg))
    let target = null
    if (d.uuid) target = customComponents.value.find(c => c.uuid === d.uuid) || null
    if (target) {
      idMap[d.id] = target.id
      if ((d.version || 1) > (target.version || 1)) pending.push({ d, target })
      continue
    }
    const sameId = findCustom(d.id)
    if (sameId && !d.uuid && sameContent(sameId, d)) { idMap[d.id] = sameId.id; continue }
    let newId = d.id
    if (sameId || !/^[A-Za-z_][\w]*$/.test(newId) || COMPONENT_TYPES[newId]) {
      do { newId = `CUSTOM_${++customComponentIdCounter}` } while (findCustom(newId))
    }
    idMap[d.id] = newId
    d.id = newId
    upgradeDef(d)
    bumpCounterFromId(newId)
    pending.push({ d, target: null })
  }
  // 第二遍：改写嵌套引用的类型 id
  for (const { d, target } of pending) {
    for (const ic of d.internalComponents || []) {
      if (idMap[ic.type]) ic.type = idMap[ic.type]
    }
    if (target) {
      const keepId = target.id
      Object.keys(target).forEach(k => { delete target[k] })
      Object.assign(target, upgradeDef(d), { id: keepId })
      updated.push(keepId)
    } else {
      customComponents.value.push(d)
      added.push(d.id)
    }
  }
  if (pending.length) {
    saveCustomComponents()
    updateCategoriesWithCustom()
  }
  return { idMap, added, updated }
}

export function exportCustomComponents(components = null, filename = null) {
  const data = JSON.stringify(components || serializeCustomDefs(), null, 2)
  const blob = new Blob([data], { type: 'application/json' })
  const a = document.createElement('a')
  const url = URL.createObjectURL(blob)
  a.href = url
  a.download = filename || 'custom-components.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function exportSingleCustomComponent(component) {
  const safeName = (component.name || component.id).replace(/[<>:"/\\|?*]/g, '_')
  exportCustomComponents(serializeCustomDefs([component.id]), `${safeName}.json`)
}

export function exportSelectedCustomComponents(selectedIds) {
  const selected = customComponents.value.filter(c => selectedIds.includes(c.id))
  if (selected.length === 0) return
  selected.forEach(comp => exportSingleCustomComponent(comp))
}

export function importCustomComponents(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = (event) => {
      try {
        const data = JSON.parse(event.target.result)
        const defs = Array.isArray(data) ? data : (data && Array.isArray(data.customDefs) ? data.customDefs : (data && data.id ? [data] : []))
        if (defs.length === 0) { reject(new Error('文件格式无效')); return }
        resolve(importCustomDefs(defs))
      } catch (e) {
        reject(e)
      }
    }
    reader.onerror = reject
    reader.readAsText(file)
  })
}

/**
 * 解包辅助：返回内部元件的独立副本（state/props 深拷贝），供 Canvas 解包时使用，
 * 避免新元件与定义共享 state 引用。
 */
export function cloneInternalComponents(customData) {
  return (customData.internalComponents || []).map(ic => ({
    ...JSON.parse(JSON.stringify(ic)),
    state: cloneState(ic.state)
  }))
}

loadCustomComponents()
updateCategoriesWithCustom()
