import { uiFont } from '../canvas/theme.js'

const padding = 10
const lineHeight = 24
let context
const cache = new Map()

// Both the bounding box and the renderer use world pixels, independent of zoom.
export function layoutText(text = '', width = 400) {
  const key = `${width}:${text}`
  if (cache.has(key)) return cache.get(key)
  if (!context && typeof document !== 'undefined') {
    context = document.createElement('canvas').getContext('2d')
    if (context) context.font = uiFont(15)
  }
  const lines = []
  for (const paragraph of (text || '').replace(/\r\n?/g, '\n').split('\n')) {
    let line = ''
    let used = 0
    for (const ch of paragraph) {
      const advance = context ? context.measureText(ch).width : 15
      if (line && used + advance > width - 2 * padding) {
        lines.push(line)
        line = ''
        used = 0
      }
      line += ch
      used += advance
    }
    lines.push(line)
  }
  const result = { lines, padding, lineHeight, height: 2 * padding + lines.length * lineHeight }
  if (cache.size >= 128) cache.clear()
  cache.set(key, result)
  return result
}

export function calculateTextHeight(text, width) {
  return layoutText(text, width).height
}

/**
 * 防抖函数
 * @param {Function} fn - 要执行的函数
 * @param {number} delay - 延迟毫秒数
 * @returns {Function} 防抖后的函数
 */
export function debounce(fn, delay = 200) {
  let timer = null
  return function (...args) {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => fn.apply(this, args), delay)
  }
}

/**
 * 节流函数
 * @param {Function} fn - 要执行的函数
 * @param {number} interval - 间隔毫秒数
 * @returns {Function} 节流后的函数
 */
export function throttle(fn, interval = 100) {
  let lastTime = 0
  return function (...args) {
    const now = Date.now()
    if (now - lastTime >= interval) {
      lastTime = now
      fn.apply(this, args)
    }
  }
}

/**
 * 生成唯一 ID
 * @param {string} prefix - ID 前缀
 * @returns {string} 唯一 ID
 */
export function generateId(prefix = 'id') {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`
}

/**
 * 格式化十六进制
 * @param {number} v - 数值
 * @param {number} len - 长度
 * @returns {string} 格式化后的十六进制字符串
 */
export function formatHex(v, len = 2) {
  return (v || 0).toString(16).toUpperCase().padStart(len, '0')
}
