// 指针交互控制器：mousedown/move/up、滚轮、拖放、双击
// 所有状态转换都经过 toolState（显式状态机），命中测试走场景空间索引

import { MODES, setMode, resetMode, evaluateWireTarget } from './toolState.js'
import {
  findComponentAt, findPortAt, findWireAt, findWireNodeAt, findPointIndexOnWire,
  boxSelect, samePort, toLocal
} from '../scene/hitTest.js'
import { snapToGrid, lRoute, closestOnPolyline } from '../geometry/wirePath.js'
import { insertWirePoint } from './contextMenu.js'
import { keypadCellAt } from '../render/components/displays.js'
import { dipRows } from '../render/components/basic.js'
import { GRID_SIZE } from '../theme.js'

const CLICK_DIST = 5
const CLICK_TIME = 300
const DBL_WIRE_TIME = 300

/** 双击打开的面板（emit 名） */
export const DBLCLICK_EMITS = {
  CLOCK: 'open-clock-settings',
  OSCILLATOR: 'open-clock-settings',
  CLOCKDIVIDER: 'open-divider-settings',
  CPU: 'open-cpu-debugger',
  INSTRUCTION_EXECUTOR: 'open-exec-debugger',
  ROM256: 'open-instruction-editor',
  ROM164: 'open-memory-editor',
  RAM164: 'open-memory-editor',
  EXT_RAM: 'open-memory-editor',
  ROM32K: 'open-memory-editor',
  SRAM32K: 'open-memory-editor',
  DOTMATRIX16: 'open-dotmatrix-editor',
  COUNTER4: 'open-state-viewer',
  RING4: 'open-state-viewer',
  SHIFT4: 'open-state-viewer',
  REG4: 'open-state-viewer',
  LCD1602: 'open-state-viewer',
  SEGDISPLAY8: 'open-state-viewer',
  SEGDISPLAY1: 'open-state-viewer',
  IO_PORT: 'open-io-config',
  TIMER: 'open-io-config',
  IO_BRIDGE: 'open-io-config',
  UART: 'open-uart-terminal'
}

/** 确保 KEYPAD_4x4 的 state 为约定结构 { pressed: bool[4][4] }（旧结构则重建） */
export function ensureKeypadState(comp) {
  const s = comp.state
  const ok = s && typeof s === 'object' && Array.isArray(s.pressed) && s.pressed.length === 4 &&
    s.pressed.every(r => Array.isArray(r) && r.length === 4)
  if (!ok) {
    comp.state = { pressed: [0, 1, 2, 3].map(() => [false, false, false, false]) }
  }
  return comp.state
}

/**
 * @param {object} d 依赖
 */
export function createPointerController(d) {
  const { circuit, tool, hover } = d
  // 命中测试返回原始对象；修改状态时经由响应式代理，保证其它面板能感知
  const live = d.live || ((o) => o)
  let lastClient = { x: 0, y: 0 }
  let lastWireClick = { time: 0, x: 0, y: 0 }

  const sel = () => circuit.selection

  function portRadius() {
    return Math.max(8, 18 / circuit.viewport.zoom)
  }

  function selectWireWithSource(scene, wire) {
    const s = sel()
    if (!s.wires.includes(wire)) s.wires.push(wire)
    const ref = wire.startPointRef
    if (ref) {
      const src = scene.wireById.get(ref.wireId)
      if (src && !s.wires.includes(src)) s.wires.push(src)
    }
  }

  function selectWireWithBranches(scene, wire) {
    const s = sel()
    if (!s.wires.includes(wire)) s.wires.push(wire)
    for (const b of scene.branchesOf.get(wire.id) || []) if (!s.wires.includes(b)) s.wires.push(b)
  }

  function snapshotOrigins() {
    const s = sel()
    return {
      comps: s.components.map(c => ({ c: live(c), x: c.x, y: c.y })),
      wires: s.wires.map(w => ({ w, pts: (w.points || []).map(p => ({ x: p.x, y: p.y })) }))
    }
  }

  // ---------- 按下类元件 ----------
  function pressButton(raw, on) {
    const comp = live(raw)
    comp.state = on ? 1 : 0
    if (comp.outputs[0]) comp.outputs[0].value = comp.state
    d.simulate()
  }

  function pressKey(raw, r, c, on) {
    const st = ensureKeypadState(live(raw))
    st.pressed[r][c] = !!on
    d.simulate()
  }

  function startPress(scene, comp, pos) {
    if (comp.type === 'BUTTON') {
      pressButton(comp, true)
      return { kind: 'button', comp }
    }
    if (comp.type === 'KEYPAD_4x4') {
      const g = scene.geom.get(comp)
      const lp = toLocal(scene, comp, pos.x, pos.y)
      const cell = keypadCellAt(g.w, g.h, lp.x, lp.y)
      if (cell) {
        pressKey(comp, cell.r, cell.c, true)
        return { kind: 'key', comp, r: cell.r, c: cell.c }
      }
    }
    return null
  }

  function releasePress(press) {
    if (!press || press.released) return
    press.released = true
    if (press.kind === 'button') pressButton(press.comp, false)
    else if (press.kind === 'key') pressKey(press.comp, press.r, press.c, false)
  }

  function clickToggle(scene, raw, pos) {
    const comp = live(raw)
    if (comp.type === 'SWITCH') {
      comp.state = comp.state ? 0 : 1
      if (comp.outputs[0]) comp.outputs[0].value = comp.state
      d.simulate()
      return true
    }
    if (comp.type === 'DIPSW4') {
      const g = scene.geom.get(raw)
      const lp = toLocal(scene, raw, pos.x, pos.y)
      const rows = dipRows(comp, { w: g.w, h: g.h }, g.layout)
      const row = rows.find(r => lp.y >= r.y0 && lp.y <= r.y1 && lp.x >= r.x0 - 12 && lp.x <= r.x1)
      if (row) {
        const n = comp.outputs.length
        if (!Array.isArray(comp.state)) comp.state = Array.from({ length: n }, () => 0)
        comp.state[row.i] = comp.state[row.i] ? 0 : 1
        if (comp.outputs[row.i]) comp.outputs[row.i].value = comp.state[row.i]
        d.simulate()
        return true
      }
    }
    return false
  }

  // ---------- 连线 ----------
  function wireStartPos(scene, start) {
    if (start.type === 'wirePoint') return start.position
    const g = scene.geom.get(start.component)
    return (g && g.outPos[start.portIndex]) || { x: start.component.x, y: start.component.y }
  }

  function updateWiringPreview(scene, pos) {
    const data = tool.data
    data.end = snapToGrid(pos.x, pos.y)
    const hp = findPortAt(scene, pos.x, pos.y, portRadius())
    hover.port = hp
    let target = null
    if (hp && !samePort(hp, data.start)) {
      const ev = evaluateWireTarget(data.start, hp, scene.wires)
      const g = scene.geom.get(hp.component)
      const tp = hp.isOutput ? g.outPos[hp.portIndex] : g.inPos[hp.portIndex]
      target = { valid: ev.valid, invalid: ev.invalid, pos: tp }
    }
    data.target = target
  }

  function finishWire(scene, endPort) {
    const data = tool.data
    const start = data.start
    const ev = evaluateWireTarget(start, endPort, scene.wires)
    if (ev.valid) {
      let fromComp, fromPort, startPoint = null, startPointRef = null
      if (start.type === 'wirePoint') {
        const src = start.wire
        fromComp = scene.compById.get(src.from.componentId)
        fromPort = src.from.port
        startPoint = { x: start.position.x, y: start.position.y }
        startPointRef = { wireId: src.id, pointIndex: start.pointIndex }
      } else {
        fromComp = start.component
        fromPort = start.portIndex
      }
      if (fromComp) {
        let pts = data.points.slice()
        if (!pts.length) {
          const from = wireStartPos(scene, start)
          const g = scene.geom.get(endPort.component)
          pts = lRoute(from, g.inPos[endPort.portIndex])
        }
        circuit.addWire(fromComp, fromPort, endPort.component, endPort.portIndex, pts, startPoint, startPointRef)
        d.saveHistory()
        d.simulate()
      }
    }
    cancelWiring()
  }

  function startWiring(start, pos) {
    setMode(tool, MODES.WIRING, { start, points: [], end: snapToGrid(pos.x, pos.y), target: null })
    tool.editingWire = null
    d.invalidate(false)
  }

  function cancelWiring() {
    if (tool.mode === MODES.WIRING) resetMode(tool)
    tool.editingWire = null
    hover.port = null
    d.invalidate(false)
  }

  // ---------- 事件 ----------
  function onDown(e) {
    d.hideContextMenu()
    const pos = d.vp.screenToWorld(e.clientX, e.clientY)
    lastClient = { x: e.clientX, y: e.clientY }

    if (e.button === 1) {
      setMode(tool, MODES.PANNING, {})
      d.setCursor('grabbing')
      return
    }
    if (e.button !== 0) return
    const scene = d.getScene()

    // 连线中：点端口完成，点空白添加折点
    if (tool.mode === MODES.WIRING) {
      const endPort = findPortAt(scene, pos.x, pos.y, portRadius())
      if (endPort && !samePort(endPort, tool.data.start)) {
        finishWire(scene, endPort)
      } else if (!endPort) {
        tool.data.points.push(snapToGrid(pos.x, pos.y))
        d.invalidate(false)
      }
      return
    }

    // 折点拖动：编辑中的连线或选中连线上的折点
    const cand = tool.editingWire ? [tool.editingWire, ...sel().wires] : sel().wires
    for (const w of cand) {
      const idx = findPointIndexOnWire(w, pos.x, pos.y)
      if (idx >= 0) {
        tool.editingWire = w
        tool.activeNode = { wire: w, index: idx }
        setMode(tool, MODES.EDITING_WIRE, { wire: w, index: idx, moved: false })
        d.invalidate(false)
        return
      }
    }

    const comp = findComponentAt(scene, pos.x, pos.y)
    const wire = findWireAt(scene, pos.x, pos.y)
    // 点击编辑中连线以外的位置：退出折点编辑后按普通点击处理
    if (tool.editingWire && wire !== tool.editingWire) {
      tool.editingWire = null
      tool.activeNode = null
    }

    // 从输出端口开始连线
    const port = findPortAt(scene, pos.x, pos.y, portRadius())
    if (port && port.isOutput && !tool.editingWire) {
      startWiring(port, pos)
      return
    }

    const s = sel()
    if (comp && !tool.editingWire) {
      if (!e.ctrlKey && !e.metaKey && !s.components.includes(comp)) circuit.clearSelection()
      if (!s.components.includes(comp)) s.components.push(comp)
      const press = startPress(scene, comp, pos)
      setMode(tool, MODES.DRAGGING, {
        startPos: pos, startTime: e.timeStamp || 0, comp, origins: snapshotOrigins(),
        dx: 0, dy: 0, press
      })
      d.setCursor('grabbing')
      d.invalidate(false)
      return
    }

    const onSelectedWire = wire && s.wires.includes(wire)
    if (onSelectedWire && !tool.editingWire && !comp) {
      // 双击判定（快速两次点击）优先于拖动
      const now = e.timeStamp || 0
      if (now - lastWireClick.time < DBL_WIRE_TIME && Math.abs(pos.x - lastWireClick.x) < 10 && Math.abs(pos.y - lastWireClick.y) < 10) {
        tool.editingWire = wire
        circuit.clearSelection()
        selectWireWithSource(scene, wire)
        selectWireWithBranches(scene, wire)
        lastWireClick = { time: 0, x: 0, y: 0 }
        d.invalidate(false)
        return
      }
      lastWireClick = { time: now, x: pos.x, y: pos.y }
      setMode(tool, MODES.DRAGGING, { startPos: pos, startTime: now, comp: null, origins: snapshotOrigins(), dx: 0, dy: 0, press: null })
      d.setCursor('grabbing')
      d.invalidate(false)
      return
    }

    if (wire && !comp) {
      const now = e.timeStamp || 0
      if (now - lastWireClick.time < DBL_WIRE_TIME && Math.abs(pos.x - lastWireClick.x) < 10 && Math.abs(pos.y - lastWireClick.y) < 10) {
        tool.editingWire = tool.editingWire === wire ? null : wire
        if (tool.editingWire) {
          circuit.clearSelection()
          selectWireWithSource(scene, wire)
          selectWireWithBranches(scene, wire)
        }
        lastWireClick = { time: 0, x: 0, y: 0 }
      } else {
        if (!e.ctrlKey && !e.metaKey) {
          circuit.clearSelection()
          tool.editingWire = null
        }
        selectWireWithSource(scene, wire)
        selectWireWithBranches(scene, wire)
        if (tool.editingWire !== wire) tool.editingWire = null
        lastWireClick = { time: now, x: pos.x, y: pos.y }
      }
      d.invalidate(false)
      return
    }

    // 空白处：框选
    if (!e.ctrlKey && !e.metaKey) circuit.clearSelection()
    tool.editingWire = null
    tool.activeNode = null
    setMode(tool, MODES.SELECTING, { x1: pos.x, y1: pos.y, x2: pos.x, y2: pos.y })
    d.invalidate(false)
  }

  /** 处理一次（已由 rAF 合并的）鼠标移动 */
  function onMove(e) {
    const pos = d.vp.screenToWorld(e.clientX, e.clientY)
    const scene = d.getScene()
    switch (tool.mode) {
      case MODES.PANNING: {
        d.vp.panBy(e.clientX - lastClient.x, e.clientY - lastClient.y)
        lastClient = { x: e.clientX, y: e.clientY }
        d.invalidate(false)
        return
      }
      case MODES.EDITING_WIRE: {
        const { wire, index } = tool.data
        const p = wire.points && wire.points[index]
        if (!p) return
        const s = snapToGrid(pos.x, pos.y)
        if (p.x !== s.x || p.y !== s.y) {
          p.x = s.x // 原地修改，不替换数组/对象
          p.y = s.y
          tool.data.moved = true
          d.invalidate(true)
        }
        return
      }
      case MODES.WIRING: {
        updateWiringPreview(scene, pos)
        d.invalidate(false)
        return
      }
      case MODES.SELECTING: {
        tool.data.x2 = pos.x
        tool.data.y2 = pos.y
        d.invalidate(false)
        return
      }
      case MODES.DRAGGING: {
        const data = tool.data
        const rawX = pos.x - data.startPos.x, rawY = pos.y - data.startPos.y
        if (data.press && Math.hypot(rawX, rawY) > CLICK_DIST) releasePress(data.press)
        const dx = Math.round(rawX / GRID_SIZE) * GRID_SIZE
        const dy = Math.round(rawY / GRID_SIZE) * GRID_SIZE
        if (dx === data.dx && dy === data.dy) return
        data.dx = dx
        data.dy = dy
        for (const o of data.origins.comps) { o.c.x = o.x + dx; o.c.y = o.y + dy }
        for (const o of data.origins.wires) {
          const pts = o.w.points
          if (!pts || pts.length !== o.pts.length) continue
          for (let i = 0; i < pts.length; i++) { pts[i].x = o.pts[i].x + dx; pts[i].y = o.pts[i].y + dy }
        }
        data.moved = true
        d.invalidate(true)
        return
      }
      default:
        updateHover(scene, pos)
    }
  }

  function updateHover(scene, pos) {
    if (d.probeMode()) {
      const w = findWireAt(scene, pos.x, pos.y)
      if (w !== hover.wire) { hover.wire = w; d.invalidate(false) }
      return
    }
    const port = findPortAt(scene, pos.x, pos.y, portRadius())
    const comp = findComponentAt(scene, pos.x, pos.y)
    const node = findWireNodeAt(scene, pos.x, pos.y)
    const nodeChanged = (node && node.wireId) !== (hover.node && hover.node.wireId) ||
      (node && node.pointIndex) !== (hover.node && hover.node.pointIndex)
    const changed = !samePort(port, hover.port) || comp !== hover.comp || nodeChanged
    hover.port = port
    hover.comp = comp
    hover.node = node
    d.setCursor(port || node ? 'pointer' : comp ? 'move' : 'crosshair')
    if (changed) d.invalidate(false)
  }

  function onUp(e) {
    const pos = d.vp.screenToWorld(e.clientX, e.clientY)
    const scene = d.getScene()
    switch (tool.mode) {
      case MODES.EDITING_WIRE: {
        const moved = tool.data.moved
        resetMode(tool)
        if (moved) d.saveHistory()
        d.invalidate(true)
        return
      }
      case MODES.PANNING: {
        resetMode(tool)
        d.setCursor('crosshair')
        d.invalidate(false)
        return
      }
      case MODES.SELECTING: {
        const r = tool.data
        resetMode(tool)
        const minX = Math.min(r.x1, r.x2), maxX = Math.max(r.x1, r.x2)
        const minY = Math.min(r.y1, r.y2), maxY = Math.max(r.y1, r.y2)
        if (maxX - minX > CLICK_DIST && maxY - minY > CLICK_DIST) {
          const res = boxSelect(scene, minX, minY, maxX, maxY)
          const s = sel()
          for (const c of res.components) if (!s.components.includes(c)) s.components.push(c)
          for (const w of res.wires) selectWireWithSource(scene, w)
        }
        d.invalidate(false)
        return
      }
      case MODES.DRAGGING: {
        const data = tool.data
        resetMode(tool)
        const dist = Math.hypot(pos.x - data.startPos.x, pos.y - data.startPos.y)
        const dt = (e.timeStamp || 0) - data.startTime
        const wasPress = data.press && !data.press.released
        if (data.press) releasePress(data.press)
        if (!wasPress && dist < CLICK_DIST && dt < CLICK_TIME && data.comp) {
          clickToggle(scene, data.comp, pos)
        } else if (data.moved) {
          d.saveHistory()
          d.simulate()
        }
        d.setCursor('crosshair')
        d.invalidate(true)
        return
      }
      default:
    }
  }

  /** 指针被取消/丢失捕获：结束当前拖动类操作（连线保持） */
  function onCancel(e) {
    if (tool.mode === MODES.WIRING || tool.mode === MODES.IDLE) return
    onUp(e)
  }

  function onWheel(e) {
    const factor = e.deltaY > 0 ? 0.95 : 1.05
    d.vp.zoomAt(e.clientX, e.clientY, factor)
    d.invalidate(false)
  }

  function onDrop(e) {
    const type = e.dataTransfer && e.dataTransfer.getData('componentType')
    if (!type) return
    const def = d.getDef(type)
    if (!def) return
    const pos = d.vp.screenToWorld(e.clientX, e.clientY)
    const w = def.width || 60, h = def.height || 60
    let p = snapToGrid(pos.x - w / 2, pos.y - h / 2)
    const scene = d.getScene()
    for (let attempt = 0; attempt < 30; attempt++) {
      let overlap = false
      for (const c of scene.compGrid.query(p.x, p.y, p.x + w, p.y + h)) {
        const bb = scene.geom.get(c).aabb
        if (p.x < bb.maxX && p.x + w > bb.minX && p.y < bb.maxY && p.y + h > bb.minY) { overlap = true; break }
      }
      if (!overlap) break
      p = snapToGrid(p.x + 20, p.y + 20)
    }
    circuit.addComponent(type, p.x, p.y)
    d.saveHistory()
    d.emit('component-added')
    d.invalidate(true)
  }

  function onDblClick(e) {
    const pos = d.vp.screenToWorld(e.clientX, e.clientY)
    const scene = d.getScene()
    const comp = findComponentAt(scene, pos.x, pos.y)
    if (comp) {
      const def = d.getDef(comp.type)
      if (def && def.isCustom) {
        comp.expanded = !comp.expanded
        d.invalidate(true)
        return
      }
      const ev = DBLCLICK_EMITS[comp.type]
      if (ev) { d.emit(ev, comp); return }
      if (comp.type === 'TEXT') { d.openTextEditor(comp); return }
      // 没有专用面板但有实例属性（LED 颜色等）的元件：双击打开属性面板
      if (def && def.props && Object.keys(def.props).length) d.emit('open-properties', comp)
      return
    }
    if (tool.mode === MODES.WIRING) return
    const wire = findWireAt(scene, pos.x, pos.y)
    if (!wire) return
    const pts = scene.wirePts.get(wire)
    if (!pts) return
    const hit = closestOnPolyline(pts, pos.x, pos.y)
    if (!hit) return
    insertWirePoint(circuit.wires.value, wire, hit.segmentIndex, snapToGrid(hit.x, hit.y))
    tool.editingWire = wire
    d.saveHistory()
    d.invalidate(true)
  }

  return { onDown, onMove, onUp, onCancel, onWheel, onDrop, onDblClick, cancelWiring, startWiring, selectWireWithSource }
}
