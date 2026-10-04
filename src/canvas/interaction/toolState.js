// 交互状态机：用单一 mode 替代原来 isDragging/isPanning/isWiring/isSelecting/draggingWirePoint 等布尔组合
//   idle        空闲（可带 editingWire：处于折点编辑状态的连线）
//   panning     中键/空白处平移
//   dragging    拖动选中元件/连线（含点击 SWITCH/BUTTON/KEYPAD 的“按下”）
//   wiring      连线中（从输出端口或连线折点出发）
//   selecting   框选
//   editingWire 拖动连线折点
// 进入新 mode 时清空上一个 mode 的数据，不会出现两个状态同时为真的组合

import { samePort } from '../scene/hitTest.js'

export const MODES = Object.freeze({
  IDLE: 'idle',
  PANNING: 'panning',
  DRAGGING: 'dragging',
  WIRING: 'wiring',
  SELECTING: 'selecting',
  EDITING_WIRE: 'editingWire'
})

export function createToolState() {
  return {
    mode: MODES.IDLE,
    data: {},
    editingWire: null, // 当前处于折点编辑状态的连线（跨 mode 保留）
    activeNode: null   // { wire, index } 最近一次按下的折点（Delete 删除它）
  }
}

const MODE_SET = new Set(Object.values(MODES))

export function setMode(st, mode, data = {}) {
  if (!MODE_SET.has(mode)) throw new Error('未知交互状态: ' + mode)
  st.mode = mode
  st.data = data
  return st
}

export function resetMode(st) {
  return setMode(st, MODES.IDLE, {})
}

export function is(st, mode) {
  return st.mode === mode
}

/** 连线起点的源（输出端口） */
export function wiringSource(start) {
  if (!start) return null
  if (start.type === 'wirePoint') {
    const w = start.wire
    return { componentId: w.from.componentId, port: w.from.port, component: null }
  }
  if (start.isOutput) return { componentId: start.component.id, port: start.portIndex, component: start.component }
  return null
}

/**
 * 评估连线目标
 * @returns {{ valid:boolean, invalid:boolean, reason?:string }}
 * 规则：目标须为输入端口；从元件输出出发时不能连回同一元件；
 *      同一源到同一输入的重复连线视为无效。一个输入允许接多根线（总线，约定 2.1）。
 */
export function evaluateWireTarget(start, target, wires = []) {
  if (!start || !target) return { valid: false, invalid: false }
  if (samePort(start, target)) return { valid: false, invalid: false }
  const src = wiringSource(start)
  if (!src) return { valid: false, invalid: true, reason: 'no-source' }
  if (target.isOutput) return { valid: false, invalid: true, reason: 'output' }
  if (start.type !== 'wirePoint' && start.component === target.component) {
    return { valid: false, invalid: true, reason: 'self' }
  }
  for (const w of wires) {
    if (w.to.componentId === target.component.id && w.to.port === target.portIndex &&
        w.from.componentId === src.componentId && w.from.port === src.port) {
      return { valid: false, invalid: true, reason: 'duplicate' }
    }
  }
  return { valid: true, invalid: false }
}
