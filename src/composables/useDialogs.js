// 统一管理弹窗与浮动面板的打开状态（替代 App.vue 中的一组 show* 布尔量）
import { shallowRef, reactive, computed } from 'vue'

/**
 * 模态对话框名称（同一时间最多一个）
 * @typedef {'help'|'examples'|'package'|'clockSettings'|'dividerSettings'|'instructionEditor'
 *   |'memoryEditor'|'dotMatrixEditor'|'stateViewer'|'componentDetail'
 *   |'truthTable'|'expression'|'properties'} DialogName
 */

/**
 * 非模态浮动面板（可与对话框同时打开）
 * @typedef {'cpuDebugger'|'execDebugger'|'commandConsole'|'errorPanel'} PanelName
 */

export function useDialogs() {
  /** @type {import('vue').ShallowRef<{ name: DialogName, payload: any } | null>} */
  const active = shallowRef(null)
  const panels = reactive({
    cpuDebugger: false,
    execDebugger: false,
    commandConsole: false,
    errorPanel: false
  })

  /** 打开对话框（会替换当前已打开的对话框） */
  function open(name, payload = null) {
    active.value = { name, payload }
  }

  /** 关闭对话框；传入 name 时仅当它是当前对话框才关闭 */
  function close(name) {
    if (!active.value) return
    if (name && active.value.name !== name) return
    active.value = null
  }

  function isOpen(name) {
    return !!active.value && active.value.name === name
  }

  function payloadOf(name) {
    return isOpen(name) ? active.value.payload : null
  }

  function togglePanel(name, value) {
    panels[name] = value === undefined ? !panels[name] : !!value
  }

  /** 有模态对话框打开（Canvas 此时忽略键盘快捷键） */
  const modalOpen = computed(() => active.value !== null)

  return { active, panels, open, close, isOpen, payloadOf, togglePanel, modalOpen }
}
