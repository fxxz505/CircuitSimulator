// 端口布局（约定 2.3）：端口固定按 20px 格距排布，不再按 height/(n+1) 均分后吸附
// - 每个端口分配到一条边（left/right/top/bottom），同一条边上的端口按下标顺序、20px 间距、居中排布
// - 元件尺寸 = max(元件现有尺寸, 需求尺寸)，并向上取整到网格，保证端口都落在网格点上
// - 通用公式：元件引脚数增加（ENGINE 追加引脚）时自动扩展，不会重叠
// 纯函数模块，不依赖 DOM/Vue，可在 node 环境下测试；ENGINE 也可以直接 import getRequiredSize

import { COMPONENT_TYPES, getCustomComponentDef } from '../../constants/componentTypes'
import { GRID_SIZE } from '../theme.js'
import { getComponentMatrix, apply, applyDir } from './transform.js'

export const GRID = GRID_SIZE

export function getCompDef(type) {
  return COMPONENT_TYPES[type] || getCustomComponentDef(type) || null
}

// ---- 特殊布局：返回端口所在边；未列出的元件：输入在左、输出在右 ----
const LEFT = 'left', RIGHT = 'right', TOP = 'top', BOTTOM = 'bottom'

const SIDE_RULES = {
  // ALU4：A/B 在左，S0-S2 在顶部，CIN 在底部；F0-F3 在右，COUT/ZERO 在底部
  ALU4: {
    input: (i) => (i < 8 ? LEFT : i < 11 ? TOP : i === 11 ? BOTTOM : LEFT),
    output: (i) => (i < 4 ? RIGHT : i < 6 ? BOTTOM : RIGHT)
  },
  // ALU8：op0-op2 在顶部
  ALU8: { input: (i) => (i >= 16 && i < 19 ? TOP : LEFT) },
  // ADDSUB4：MODE 在顶部
  ADDSUB4: { input: (i) => (i === 8 ? TOP : LEFT) },
  // SEGDISPLAY8：多于 16 个输入时分左右两列
  SEGDISPLAY8: { input: (i, n) => (n > 16 && i >= Math.ceil(n / 2) ? RIGHT : LEFT) },
  // LCD1602：输入分左右两列
  LCD1602: { input: (i, n) => (n > 6 && i >= Math.ceil(n / 2) ? RIGHT : LEFT) },
  // 分支节点：T 形 / 十字形
  TJUNCTION: { output: (i) => (i === 1 ? BOTTOM : RIGHT) },
  CROSSJUNCTION: { output: (i) => (i === 1 ? TOP : i === 2 ? BOTTOM : RIGHT) }
}

function inputSide(type, i, n) {
  const r = SIDE_RULES[type]
  return r && r.input ? r.input(i, n) : LEFT
}
function outputSide(type, i, n) {
  const r = SIDE_RULES[type]
  return r && r.output ? r.output(i, n) : RIGHT
}

function ceilGrid(v) {
  return Math.ceil(v / GRID - 1e-9) * GRID
}

/** 统计各边端口数 */
function countSides(type, nIn, nOut) {
  const c = { left: 0, right: 0, top: 0, bottom: 0 }
  for (let i = 0; i < nIn; i++) c[inputSide(type, i, nIn)]++
  for (let i = 0; i < nOut; i++) c[outputSide(type, i, nOut)]++
  return c
}

/**
 * 需求尺寸（供 ENGINE 在 addComponent 时设置 comp.width/height）
 * @returns {{width:number,height:number}}
 */
export function getRequiredSize(type, nIn, nOut, baseW = 0, baseH = 0) {
  const c = countSides(type, nIn, nOut)
  const needH = Math.max(c.left, c.right) > 0 ? (Math.max(c.left, c.right) + 1) * GRID : 0
  const needW = Math.max(c.top, c.bottom) > 0 ? (Math.max(c.top, c.bottom) + 1) * GRID : 0
  let width = Math.max(baseW || 0, needW)
  let height = Math.max(baseH || 0, needH)
  if (nIn + nOut > 0) {
    // 有端口的元件尺寸取整到网格，保证右/下边端口落在网格上、翻转后仍在网格上
    width = ceilGrid(Math.max(width, GRID * 2))
    height = ceilGrid(Math.max(height, GRID * 2))
  }
  return { width, height }
}

/** 某条边上 m 个端口的坐标（局部，沿边方向） */
function slotPositions(length, m) {
  const slots = Math.floor(length / GRID + 1e-9) - 1
  const offset = Math.max(0, Math.floor((slots - m) / 2))
  const out = new Array(m)
  for (let k = 0; k < m; k++) out[k] = GRID * (offset + k + 1)
  return out
}

const layoutCache = new Map()

/** 计算局部布局（带缓存）：{ width, height, inputs:[{x,y,side}], outputs:[...] } */
export function computeLayout(type, nIn, nOut, baseW, baseH) {
  const key = `${type}|${nIn}|${nOut}|${baseW}|${baseH}`
  let lay = layoutCache.get(key)
  if (lay) return lay
  const { width, height } = getRequiredSize(type, nIn, nOut, baseW, baseH)
  // 按边收集端口（同一边：先输入后输出，各自按下标顺序）
  const bySide = { left: [], right: [], top: [], bottom: [] }
  const inputs = new Array(nIn)
  const outputs = new Array(nOut)
  for (let i = 0; i < nIn; i++) bySide[inputSide(type, i, nIn)].push({ arr: inputs, i })
  for (let i = 0; i < nOut; i++) bySide[outputSide(type, i, nOut)].push({ arr: outputs, i })
  for (const side of [LEFT, RIGHT, TOP, BOTTOM]) {
    const list = bySide[side]
    if (!list.length) continue
    const vertical = side === LEFT || side === RIGHT
    const pos = slotPositions(vertical ? height : width, list.length)
    list.forEach((ref, k) => {
      let p
      if (side === LEFT) p = { x: 0, y: pos[k], side }
      else if (side === RIGHT) p = { x: width, y: pos[k], side }
      else if (side === TOP) p = { x: pos[k], y: 0, side }
      else p = { x: pos[k], y: height, side }
      ref.arr[ref.i] = p
    })
  }
  lay = { width, height, inputs, outputs }
  if (layoutCache.size > 5000) layoutCache.clear()
  layoutCache.set(key, lay)
  return lay
}

function portCounts(comp, def) {
  const nIn = Array.isArray(comp.inputs) ? comp.inputs.length : (def ? def.inputs || 0 : 0)
  const nOut = Array.isArray(comp.outputs) ? comp.outputs.length : (def ? def.outputs || 0 : 0)
  return [nIn, nOut]
}

/** 元件局部布局 */
export function getPortLayout(comp, def) {
  def = def || getCompDef(comp.type)
  const [nIn, nOut] = portCounts(comp, def)
  const baseW = comp.width || (def && def.width) || 60
  const baseH = comp.height || (def && def.height) || 60
  return computeLayout(comp.type, nIn, nOut, baseW, baseH)
}

/** 元件绘制/命中尺寸 = max(comp 尺寸, 需求尺寸) */
export function getComponentSize(comp, def) {
  const lay = getPortLayout(comp, def)
  return { width: lay.width, height: lay.height }
}

const ORIGIN = { x: 0, y: 0, side: LEFT }

export function getLocalInputPortPos(comp, i, def) {
  return getPortLayout(comp, def).inputs[i] || ORIGIN
}
export function getLocalOutputPortPos(comp, i, def) {
  return getPortLayout(comp, def).outputs[i] || ORIGIN
}

export function getComponentTransform(comp, def) {
  const lay = getPortLayout(comp, def)
  return getComponentMatrix(comp, lay.width, lay.height)
}

/** 输入端口世界坐标（已考虑旋转/翻转） */
export function getInputPortPos(comp, i, def) {
  const lay = getPortLayout(comp, def)
  const p = lay.inputs[i] || ORIGIN
  return apply(getComponentMatrix(comp, lay.width, lay.height), p.x, p.y)
}

/** 输出端口世界坐标（已考虑旋转/翻转） */
export function getOutputPortPos(comp, i, def) {
  const lay = getPortLayout(comp, def)
  const p = lay.outputs[i] || ORIGIN
  return apply(getComponentMatrix(comp, lay.width, lay.height), p.x, p.y)
}

const SIDE_DIR = { left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1] }

/** 端口外法向（世界坐标方向），用于连线出线方向 */
export function getPortDirection(comp, i, isOutput, def) {
  const lay = getPortLayout(comp, def)
  const p = (isOutput ? lay.outputs[i] : lay.inputs[i]) || ORIGIN
  const d = SIDE_DIR[p.side] || SIDE_DIR.left
  return applyDir(getComponentMatrix(comp, lay.width, lay.height), d[0], d[1])
}

export function getPortLabel(comp, idx, isOutput, def) {
  def = def || getCompDef(comp.type)
  const pl = def && def.portLabels
  if (pl) {
    const labels = isOutput ? pl.outputs : pl.inputs
    if (labels && labels[idx] != null && labels[idx] !== '') return String(labels[idx])
  }
  return isOutput ? `O${idx}` : `I${idx}`
}
