// 键盘快捷键解析（纯函数）：事件 → 动作名
// 字母快捷键一律排除 Ctrl/Meta/Alt 组合（修复 Ctrl+V 被“垂直翻转”拦截）

/** 是否应忽略该键盘事件：弹窗打开、焦点在输入控件/可编辑区域 */
export function shouldIgnoreKeyEvent(e, modalOpen = false) {
  if (modalOpen) return true
  const t = e && e.target
  if (!t) return false
  const tag = t.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (t.isContentEditable || t.contentEditable === 'true') return true
  return false
}

/**
 * @param {KeyboardEvent} e
 * @returns {string|null} 动作：cancel | toggleProbe | rotate | flipX | flipY | step | toggleSim |
 *   copy | paste | undo | redo | delete
 */
export function resolveShortcut(e) {
  const key = typeof e.key === 'string' ? e.key : ''
  const k = key.length === 1 ? key.toLowerCase() : key
  const mod = !!(e.ctrlKey || e.metaKey)
  const anyMod = mod || !!e.altKey

  if (k === 'Escape') return 'cancel'

  if (mod && !e.altKey) {
    if (k === 'c') return 'copy'
    if (k === 'v') return 'paste'
    if (k === 'z') return e.shiftKey ? 'redo' : 'undo'
    if (k === 'y') return 'redo'
    return null
  }
  if (anyMod) return null

  if (k === 'Delete' || k === 'Backspace') return 'delete'
  if (k === ' ' || e.code === 'Space') return 'toggleSim'
  switch (k) {
    case 'p': return 'toggleProbe'
    case 'r': return 'rotate'
    case 'h': return 'flipX'
    case 'v': return 'flipY'
    case 's': return 'step'
    default: return null
  }
}

/** 需要 preventDefault 的动作 */
export const PREVENT_DEFAULT_ACTIONS = new Set(['copy', 'paste', 'undo', 'redo', 'toggleSim'])
