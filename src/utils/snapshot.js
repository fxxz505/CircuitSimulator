// 电路快照序列化：撤销历史、自动保存、文件导出共用同一份 JSON 字符串。
// - 排除运行时字段（_ 开头的缓存字段、波形历史、LCD 边沿记录等）
// - 大块存储器（ROM32K / SRAM32K 等长数组、TypedArray）编码为稀疏或 base64 格式
// - Set（如断点）序列化为数组
import { toRaw } from 'vue'

/** 不写入快照的运行时字段（任意层级）。以 `_` 开头的字段同样被排除。 */
export const RUNTIME_KEYS = new Set(['waveformHistory', 'lcdLastE'])

/** 数组长度达到该阈值时尝试做存储器编码 */
export const MEM_THRESHOLD = 1024

const MEM_TAG = '$mem'

// ---------- base64 ----------
function bytesToBase64(bytes) {
  let bin = ''
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK))
  }
  return btoa(bin)
}

function base64ToBytes(b64) {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/**
 * 把一块存储器编码成紧凑对象；元素不全是 0..65535 的整数时返回 null（保持原样）。
 * @param {ArrayLike<number>} arr
 * @param {boolean} typed 原始数据是否为 TypedArray（解码时还原为同类）
 */
export function encodeMemory(arr, typed = false) {
  const len = arr.length
  let max = 0
  let nonZero = 0
  for (let i = 0; i < len; i++) {
    const v = arr[i]
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 0xFFFF) return null
    if (v !== 0) nonZero++
    if (v > max) max = v
  }
  const w = max > 0xFF ? 16 : 8
  // 估算：稀疏格式每个非零元素约 10 个字符；base64 约 len * (w/8) * 4/3
  const sparseCost = nonZero * 10
  const b64Cost = Math.ceil(len * (w / 8) * 4 / 3)
  if (sparseCost <= b64Cost) {
    const d = []
    for (let i = 0; i < len; i++) {
      if (arr[i] !== 0) d.push(i, arr[i])
    }
    return { [MEM_TAG]: 'sparse', len, w, typed, d }
  }
  let bytes
  if (w === 8) {
    bytes = Uint8Array.from(arr)
  } else {
    bytes = new Uint8Array(len * 2)
    for (let i = 0; i < len; i++) {
      bytes[i * 2] = arr[i] & 0xFF
      bytes[i * 2 + 1] = (arr[i] >> 8) & 0xFF
    }
  }
  return { [MEM_TAG]: 'b64', len, w, typed, d: bytesToBase64(bytes) }
}

/** encodeMemory 的逆操作 */
export function decodeMemory(enc) {
  const len = Number(enc.len) || 0
  const w = enc.w === 16 ? 16 : 8
  let out
  if (enc.typed) {
    out = w === 16 ? new Uint16Array(len) : new Uint8Array(len)
  } else {
    out = new Array(len).fill(0)
  }
  if (enc[MEM_TAG] === 'sparse') {
    const d = Array.isArray(enc.d) ? enc.d : []
    for (let i = 0; i + 1 < d.length; i += 2) {
      const idx = d[i]
      if (idx >= 0 && idx < len) out[idx] = d[i + 1]
    }
  } else if (enc[MEM_TAG] === 'b64') {
    const bytes = base64ToBytes(String(enc.d || ''))
    if (w === 8) {
      for (let i = 0; i < len && i < bytes.length; i++) out[i] = bytes[i]
    } else {
      for (let i = 0; i < len && i * 2 + 1 < bytes.length; i++) out[i] = bytes[i * 2] | (bytes[i * 2 + 1] << 8)
    }
  }
  return out
}

function isMemoryEncoded(v) {
  return v !== null && typeof v === 'object' && typeof v[MEM_TAG] === 'string'
}

function replacer(key, value) {
  // 已编码对象内部的字段原样输出，避免二次编码
  if (this && typeof this === 'object' && !Array.isArray(this) && typeof this[MEM_TAG] === 'string') return value
  if (key && (key[0] === '_' || RUNTIME_KEYS.has(key))) return undefined
  if (value instanceof Set) return Array.from(value)
  if (ArrayBuffer.isView(value) && !(value instanceof DataView)) {
    return encodeMemory(value, true) || Array.from(value)
  }
  if (Array.isArray(value) && value.length >= MEM_THRESHOLD) {
    const enc = encodeMemory(toRaw(value), false)
    if (enc) return enc
  }
  return value
}

function reviver(_key, value) {
  if (isMemoryEncoded(value)) return decodeMemory(value)
  return value
}

/**
 * 序列化任意电路数据（通常是 { components, wires }）为 JSON 字符串。
 * @param {object} data
 * @returns {string}
 */
export function serializeSnapshot(data) {
  return JSON.stringify(data, replacer)
}

/**
 * 解析 serializeSnapshot 生成的字符串（兼容未编码的旧格式）。
 * @param {string} str
 */
export function parseSnapshot(str) {
  return JSON.parse(str, reviver)
}

/** 从 circuit 对象生成快照字符串 */
export function snapshotCircuit(circuit) {
  return serializeSnapshot({
    components: circuit.components.value,
    wires: circuit.wires.value
  })
}

/**
 * 恢复后补齐被排除的运行时字段（波形历史、LCD 边沿记录等），避免下游代码读到 undefined。
 * @param {object} comp
 * @param {object|null} def 元件定义
 */
export function rehydrateComponent(comp, def) {
  if (!comp || typeof comp !== 'object') return comp
  if ((comp.type === 'CLOCK' || comp.type === 'OSCILLATOR') && !Array.isArray(comp.waveformHistory)) {
    comp.waveformHistory = new Array(64).fill(0)
  }
  if (def && def.isLCD && comp.lcdLastE === undefined) {
    comp.lcdLastE = 0
  }
  return comp
}
