// 撤销历史 + 自动保存 + 电路文件导入导出
import { ref, shallowRef, computed } from 'vue'
import { serializeCustomDefs, importCustomDefs } from './useCustomComponents'
import { serializeSnapshot, parseSnapshot } from '../utils/snapshot'
import { SAVE_VERSION, migrate } from '../utils/circuitFormat'
import { validateCircuit } from '../utils/validateCircuit'

export { SAVE_VERSION, migrate }

export const AUTOSAVE_KEY = 'dlow_autosave'
export const LEGACY_AUTOSAVE_KEYS = ['circuit_autosave_v1']
export const CORRUPT_BACKUP_KEY = 'dlow_autosave_corrupt_backup'
export const MAX_HISTORY = 50

// ==================== 撤销 / 重做 ====================

/**
 * 历史快照栈。快照是 JSON 字符串，用 shallowRef 保存，不做深度响应式。
 * @param {number} [limit]
 */
export function useHistory(limit = MAX_HISTORY) {
  const stack = shallowRef([])
  const index = ref(-1)

  const canUndo = computed(() => index.value > 0)
  const canRedo = computed(() => index.value < stack.value.length - 1)

  /** 压入新快照；与当前快照相同则忽略。返回是否压入 */
  function push(snap) {
    if (stack.value[index.value] === snap) return false
    const next = stack.value.slice(0, index.value + 1)
    next.push(snap)
    if (next.length > limit) next.splice(0, next.length - limit)
    stack.value = next
    index.value = next.length - 1
    return true
  }

  /** 后退一步，返回要恢复的快照；不能后退时返回 null */
  function undo() {
    if (!canUndo.value) return null
    index.value--
    return stack.value[index.value]
  }

  function redo() {
    if (!canRedo.value) return null
    index.value++
    return stack.value[index.value]
  }

  function current() {
    return index.value >= 0 ? stack.value[index.value] : null
  }

  function clear() {
    stack.value = []
    index.value = -1
  }

  return { stack, index, canUndo, canRedo, push, undo, redo, current, clear }
}

// ==================== 存档字符串 ====================

/**
 * 在快照字符串 `{"components":...,"wires":...}` 前拼接元数据，避免重复序列化。
 * @param {string} snap serializeSnapshot 的结果（必须是 JSON 对象）
 * @param {object} meta 额外字段（version 会被强制为当前版本）
 */
export function buildSaveString(snap, meta = {}) {
  const head = JSON.stringify({ ...meta, version: SAVE_VERSION })
  const body = snap.trim()
  if (body === '{}' || body.length < 2) return head
  return head.slice(0, -1) + ',' + body.slice(1)
}

/**
 * 解析 + 迁移 + 校验一份存档。
 * @param {string|object} raw
 * @param {{ getDef?: Function, beforeValidate?: (data: object) => void }} [options]
 *   beforeValidate 在迁移之后、校验之前调用（用于先导入嵌入的自定义元件定义）
 * @returns {{ ok: boolean, data: object|null, errors: string[], warnings: string[], migrations: string[] }}
 */
export function loadSaveData(raw, options = {}) {
  let data
  try {
    data = typeof raw === 'string' ? parseSnapshot(raw) : raw
  } catch (e) {
    return { ok: false, data: null, errors: ['JSON 解析失败：' + e.message], warnings: [], migrations: [] }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { ok: false, data: null, errors: ['电路数据不是对象'], warnings: [], migrations: [] }
  }
  const m = migrate(data)
  const extra = []
  if (typeof options.beforeValidate === 'function') {
    try {
      options.beforeValidate(m.data)
    } catch (e) {
      extra.push('导入自定义元件定义失败：' + e.message)
    }
  }
  const v = validateCircuit(m.data, options)
  return { ...v, warnings: [...m.warnings, ...extra, ...v.warnings], migrations: m.applied }
}

// ==================== 自定义元件定义（嵌入电路文件） ====================

/** 电路中用到的自定义元件类型 id */
export function collectCustomTypeIds(components, isBuiltin) {
  const ids = new Set()
  for (const c of components || []) {
    if (c && typeof c.type === 'string' && !isBuiltin(c.type)) ids.add(c.type)
  }
  return [...ids]
}

/**
 * 序列化电路用到的自定义元件定义（含嵌套依赖），写入电路文件的 customDefs 字段。
 * @param {string[]} ids
 */
export function serializeCustomDefsCompat(ids) {
  if (!ids.length) return []
  return serializeCustomDefs(ids) || []
}

/**
 * 导入电路文件中嵌入的自定义元件定义（按 uuid/内容去重，冲突时分配新 id）。
 * @returns {{ idMap: Record<string,string>, added: number }} idMap：文件中的 id → 本机 id
 */
export function importCustomDefsCompat(defs) {
  if (!Array.isArray(defs) || defs.length === 0) return { idMap: {}, added: 0 }
  const r = importCustomDefs(defs) || {}
  const idMap = r.idMap && typeof r.idMap === 'object' ? r.idMap : {}
  return { idMap, added: Array.isArray(r.added) ? r.added.length : 0 }
}

/** 按 { 旧id: 新id } 改写元件类型（自定义元件按 uuid 去重后可能改名） */
export function remapCustomTypes(data, idMap) {
  if (!idMap || typeof idMap !== 'object' || !Array.isArray(data.components)) return data
  for (const c of data.components) {
    if (c && typeof c.type === 'string' && typeof idMap[c.type] === 'string') c.type = idMap[c.type]
  }
  return data
}

// ==================== 自动保存 ====================

export function isQuotaError(e) {
  return !!e && (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e.code === 22 || e.code === 1014)
}

/**
 * 自动保存控制器：dirty 标志 + 防抖写入 + 配额错误只提示一次。
 * @param {{
 *   getSnapshot: () => string,
 *   getMeta?: () => object,
 *   isEmpty?: () => boolean,
 *   notify?: (msg: string) => void,
 *   storage?: Storage,
 *   key?: string,
 *   delay?: number
 * }} opt
 */
export function useAutosave(opt) {
  const storage = opt.storage || (typeof localStorage !== 'undefined' ? localStorage : null)
  const key = opt.key || AUTOSAVE_KEY
  const delay = opt.delay ?? 800
  const notify = opt.notify || (() => {})
  const dirty = ref(false)
  let pendingSnap = null
  let lastWritten = null
  let timer = null
  let quotaWarned = false

  /** 标记有改动；可附带已生成的快照字符串以便复用 */
  function markDirty(snap) {
    dirty.value = true
    pendingSnap = typeof snap === 'string' ? snap : null
  }

  function schedule(snap) {
    markDirty(snap)
    clearTimeout(timer)
    timer = setTimeout(flush, delay)
  }

  /**
   * 写入存储。force=false 时只有 dirty 才写。
   * @returns {boolean} 是否发生写入
   */
  function flush(force = false) {
    clearTimeout(timer)
    timer = null
    if (!storage) return false
    if (!dirty.value && !force) return false
    const snap = (!force && pendingSnap) || opt.getSnapshot()
    pendingSnap = null
    try {
      if (opt.isEmpty && opt.isEmpty()) {
        storage.removeItem(key)
        lastWritten = null
        dirty.value = false
        return true
      }
      const str = buildSaveString(snap, { savedAt: Date.now(), ...(opt.getMeta ? opt.getMeta() : {}) })
      // 内容未变化（忽略 savedAt）时跳过
      if (lastWritten === snap) {
        dirty.value = false
        return false
      }
      storage.setItem(key, str)
      lastWritten = snap
      dirty.value = false
      for (const k of LEGACY_AUTOSAVE_KEYS) storage.removeItem(k)
      return true
    } catch (e) {
      if (isQuotaError(e)) {
        if (!quotaWarned) {
          quotaWarned = true
          notify('浏览器本地存储空间已满，自动保存已暂停。请导出电路文件备份，或删除部分大容量存储器。')
        }
      } else {
        console.warn('自动保存失败:', e)
      }
      return false
    }
  }

  /** 页面关闭前：无论 dirty 与否都重新生成快照，与上次写入的内容不同才写 */
  function flushOnExit() {
    if (!storage) return
    try {
      const snap = opt.getSnapshot()
      if (snap !== lastWritten) {
        dirty.value = true
        pendingSnap = snap
        flush()
      }
    } catch (e) {
      console.warn('退出前保存失败:', e)
    }
  }

  /** 读取原始存档字符串（含旧 key） */
  function readRaw() {
    if (!storage) return null
    try {
      const raw = storage.getItem(key)
      if (raw) return raw
      for (const k of LEGACY_AUTOSAVE_KEYS) {
        const legacy = storage.getItem(k)
        if (legacy) return legacy
      }
    } catch (e) {
      console.warn('读取自动保存失败:', e)
    }
    return null
  }

  /** 恢复失败时把坏档挪到备份 key，避免下次启动再次失败 */
  function backupCorrupt(raw) {
    if (!storage) return
    try {
      storage.setItem(CORRUPT_BACKUP_KEY, raw)
    } catch (e) {
      console.warn('坏档备份失败:', e)
    }
    try {
      storage.removeItem(key)
      for (const k of LEGACY_AUTOSAVE_KEYS) storage.removeItem(k)
    } catch (e) {
      console.warn(e)
    }
  }

  /** 记录“已经与存储一致”的快照（恢复成功后调用，避免立刻重复写入） */
  function markClean(snap) {
    lastWritten = snap
    pendingSnap = null
    dirty.value = false
  }

  function clear() {
    clearTimeout(timer)
    dirty.value = false
    pendingSnap = null
    lastWritten = null
    try { storage && storage.removeItem(key) } catch (e) { console.warn(e) }
  }

  function dispose() {
    clearTimeout(timer)
  }

  return { dirty, markDirty, schedule, flush, flushOnExit, readRaw, backupCorrupt, markClean, clear, dispose }
}

export { serializeSnapshot, parseSnapshot }
