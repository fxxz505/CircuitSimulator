// 右键菜单相关逻辑：目标解析、连线折点增删（维护分支引用）、自定义组件解包

import { findComponentAt, findWirePointAt, findWireSegmentAt } from '../scene/hitTest.js'

/** 解析右键目标：元件 > 连线折点 > 连线段 */
export function resolveContextTarget(scene, x, y, getDef) {
  const comp = findComponentAt(scene, x, y)
  if (comp) {
    const def = getDef(comp.type)
    return { type: def && def.isCustom ? 'custom' : 'component', component: comp }
  }
  const wp = findWirePointAt(scene, x, y)
  if (wp) return wp
  const seg = findWireSegmentAt(scene, x, y)
  if (seg) return seg
  return null
}

/** 在 wire.points[index] 处插入折点，并更新指向该连线后续折点的分支引用 */
export function insertWirePoint(wires, wire, index, pt) {
  if (!wire.points) wire.points = []
  for (const w of wires) {
    if (w.startPointRef && w.startPointRef.wireId === wire.id && w.startPointRef.pointIndex >= index) {
      w.startPointRef.pointIndex++
    }
  }
  wire.points.splice(index, 0, { x: pt.x, y: pt.y })
}

/** 删除折点；以该折点为起点的分支冻结起点坐标并清空引用 */
export function deleteWirePoint(wires, wire, index) {
  if (!wire.points || index < 0 || index >= wire.points.length) return false
  const pt = wire.points[index]
  for (const w of wires) {
    const ref = w.startPointRef
    if (!ref || ref.wireId !== wire.id) continue
    if (ref.pointIndex === index) {
      w.startPoint = { x: pt.x, y: pt.y }
      w.startPointRef = null
    } else if (ref.pointIndex > index) {
      ref.pointIndex--
    }
  }
  wire.points.splice(index, 1)
  return true
}

function clone(v) {
  return v === undefined ? undefined : JSON.parse(JSON.stringify(v))
}

/**
 * 解包自定义组件：内部元件用 circuit.addComponent 创建（id 由 circuit 生成，避免冲突），
 * state/props/label/text 深拷贝，不与组件定义共享引用
 * @returns {boolean}
 */
export function unpackageComponent(circuit, comp, def) {
  if (!def || !def.isCustom || !def.customData) return false
  const data = def.customData
  const ox = comp.x - 30
  const oy = comp.y - 20
  const idMap = new Map()
  for (const ic of data.internalComponents || []) {
    const nc = circuit.addComponent(ic.type, ic.x + ox, ic.y + oy)
    if (!nc) continue
    if (ic.state !== undefined) nc.state = clone(ic.state)
    if (ic.text !== undefined) nc.text = ic.text
    if (ic.props !== undefined) nc.props = clone(ic.props)
    if (ic.label !== undefined) nc.label = ic.label
    if (ic.rotation) nc.rotation = ic.rotation
    if (ic.flippedX) nc.flippedX = ic.flippedX
    if (ic.flippedY) nc.flippedY = ic.flippedY
    idMap.set(ic.id, nc)
  }
  for (const w of data.internalWires || []) {
    const f = idMap.get(w.from.componentId), t = idMap.get(w.to.componentId)
    if (!f || !t) continue
    circuit.addWire(f, w.from.port, t, w.to.port, (w.points || []).map(p => ({ x: p.x + ox, y: p.y + oy })))
  }
  // 保留对外端口当前值
  ;(data.inputPorts || []).forEach((port, i) => {
    const t = idMap.get(port.componentId)
    if (t && comp.inputs[i] && t.inputs[port.port]) t.inputs[port.port].value = comp.inputs[i].value
  })
  ;(data.outputPorts || []).forEach((port, i) => {
    const f = idMap.get(port.componentId)
    if (f && comp.outputs[i] && f.outputs[port.port]) f.outputs[port.port].value = comp.outputs[i].value
  })
  circuit.removeComponent(comp)
  return true
}
