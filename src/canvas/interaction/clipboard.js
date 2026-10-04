// 复制/粘贴（内部剪贴板）。只依赖 circuit 的公开 API（addComponent/addWire/selection），可在 node 中测试

const SKIP_KEYS = new Set(['id', '_originalId', 'inputs', 'outputs', '_btnTimer'])

function clone(v) {
  return v === undefined ? undefined : JSON.parse(JSON.stringify(v))
}

/** 复制选中元件及两端都在选中集合内的连线 */
export function copySelection(circuit) {
  const comps = circuit.selection.components
  if (!comps.length) return null
  const ids = new Set(comps.map(c => c.id))
  const components = comps.map(c => {
    const data = {}
    for (const k of Object.keys(c)) if (!SKIP_KEYS.has(k) && typeof c[k] !== 'function') data[k] = clone(c[k])
    data._srcId = c.id
    data._nIn = c.inputs ? c.inputs.length : 0
    data._nOut = c.outputs ? c.outputs.length : 0
    return data
  })
  // 选中集合之外，凡是两端都在复制范围内的连线也一起复制
  const wireSet = new Set(circuit.selection.wires)
  for (const w of circuit.wires.value) if (ids.has(w.from.componentId) && ids.has(w.to.componentId)) wireSet.add(w)
  const wires = []
  for (const w of wireSet) {
    if (!ids.has(w.from.componentId) || !ids.has(w.to.componentId)) continue
    wires.push({
      from: { componentId: w.from.componentId, port: w.from.port },
      to: { componentId: w.to.componentId, port: w.to.port },
      points: clone(w.points || [])
    })
  }
  return { components, wires, pasteCount: 0 }
}

/**
 * 粘贴：用 circuit.addComponent 生成新 id（不自造 id），连线用 circuit.addWire
 * 连续粘贴时每次额外偏移，避免叠在一起
 * @returns {{components:Array, wires:Array}} 新建对象
 */
export function pasteClipboard(circuit, clip, step = 40) {
  if (!clip || !clip.components || !clip.components.length) return { components: [], wires: [] }
  clip.pasteCount = (clip.pasteCount || 0) + 1
  const off = step * clip.pasteCount
  const idMap = new Map()
  const newComps = []
  for (const data of clip.components) {
    const nc = circuit.addComponent(data.type, data.x + off, data.y + off)
    if (!nc) continue
    for (const k of Object.keys(data)) {
      if (k === '_srcId' || k === '_nIn' || k === '_nOut' || k === 'x' || k === 'y') continue
      nc[k] = clone(data[k])
    }
    nc.x = data.x + off
    nc.y = data.y + off
    // 端口数与源元件一致（引擎可能追加了引脚）
    if (Array.isArray(nc.inputs)) while (nc.inputs.length < data._nIn) nc.inputs.push({ value: 0 })
    if (Array.isArray(nc.outputs)) while (nc.outputs.length < data._nOut) nc.outputs.push({ value: 0 })
    idMap.set(data._srcId, nc)
    newComps.push(nc)
  }
  const newWires = []
  for (const w of clip.wires) {
    const f = idMap.get(w.from.componentId), t = idMap.get(w.to.componentId)
    if (!f || !t) continue
    const pts = (w.points || []).map(p => ({ x: p.x + off, y: p.y + off }))
    const nw = circuit.addWire(f, w.from.port, t, w.to.port, pts)
    if (nw) newWires.push(nw)
  }
  circuit.clearSelection()
  for (const c of newComps) circuit.selection.components.push(c)
  for (const w of newWires) circuit.selection.wires.push(w)
  return { components: newComps, wires: newWires }
}
