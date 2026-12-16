<template>
  <div class="canvas-container" ref="containerRef">
    <canvas
      ref="canvasRef"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerCancel"
      @pointerleave="onPointerLeave"
      @wheel.prevent="onWheel"
      @dragover.prevent
      @drop.prevent="onDrop"
      @contextmenu.prevent="onContextMenu"
      @dblclick="onDblClick"
    ></canvas>

    <div v-if="showContextMenu" class="context-menu" :style="contextMenuStyle" @click="hideContextMenu">
      <div v-if="contextMenuTarget?.type === 'custom'" class="menu-item menu-item-green" @mousedown="onUnpackage">
        <span class="menu-icon">🔓</span> 解除打包
      </div>
      <template v-if="contextMenuTarget?.type === 'component' || contextMenuTarget?.type === 'custom'">
        <div class="menu-item menu-item-blue" @mousedown="onOpenProperties">
          <span class="menu-icon">⚙</span> 属性…
        </div>
        <div class="menu-item" @mousedown="rotateContextComp(90)">
          <span class="menu-icon">🔄</span> 旋转 90° <span class="menu-hint">R</span>
        </div>
        <div class="menu-item" @mousedown="flipContextComp('X')">
          <span class="menu-icon">↔</span> 水平翻转 <span class="menu-hint">H</span>
        </div>
        <div class="menu-item" @mousedown="flipContextComp('Y')">
          <span class="menu-icon">↕</span> 垂直翻转 <span class="menu-hint">V</span>
        </div>
        <div class="menu-item menu-item-blue" @mousedown="onCopyContextComp">
          <span class="menu-icon">📋</span> 复制 <span class="menu-hint">Ctrl+C</span>
        </div>
        <div class="menu-item menu-item-blue" @mousedown="onShowComponentDetail">
          <span class="menu-icon">📖</span> 查看详情
        </div>
        <div class="menu-item menu-item-red" @mousedown="onDeleteContextComp">
          <span class="menu-icon">🗑️</span> 删除 <span class="menu-hint">Del</span>
        </div>
      </template>
      <div v-if="contextMenuTarget?.type === 'wirePoint' || contextMenuTarget?.type === 'wireSegment'" class="menu-item menu-item-green" @mousedown="onStartBranch">
        <span class="menu-icon">🌿</span> 从此处分支
      </div>
      <div v-if="contextMenuTarget?.type === 'wireSegment'" class="menu-item menu-item-blue" @mousedown="onAddWirePoint">
        <span class="menu-icon">➕</span> 添加节点
      </div>
      <div v-if="contextMenuTarget?.type === 'wirePoint'" class="menu-item menu-item-red" @mousedown="onDeleteWirePoint">
        <span class="menu-icon">🗑️</span> 删除节点
      </div>
    </div>

    <div v-if="editingText" class="text-editor" :style="textEditorStyle">
      <textarea ref="textAreaRef" v-model="editingText.text" @blur="saveTextEdit" @keydown.enter="saveTextEdit" @keydown.esc="cancelTextEdit"></textarea>
    </div>

    <div class="status-bar">
      <div class="status-item">
        <span class="status-label">仿真:</span>
        <span class="status-value">{{ isRunning ? '运行' : '暂停' }}</span>
      </div>
      <div class="status-item">
        <span class="status-label">组件:</span>
        <span class="status-value">{{ circuit.components.value.length }}</span>
      </div>
      <div class="status-item">
        <span class="status-label">连线:</span>
        <span class="status-value">{{ circuit.wires.value.length }}</span>
      </div>
      <div class="status-item">
        <span class="status-label">缩放:</span>
        <span class="status-value">{{ Math.round(circuit.viewport.zoom * 100) }}%</span>
      </div>
      <div class="status-item">
        <span class="status-label">网格:</span>
        <span class="status-value">{{ GRID_SIZE }}px</span>
      </div>
      <div v-if="isOscillating" class="status-item osc-active" role="alert" title="组合逻辑反馈环无法收敛，打开“电路诊断”查看详情">
        <span class="status-label">∿ 检测到振荡</span>
      </div>
      <div v-if="probeMode" class="status-item probe-active">
        <span class="status-label">🔍 探针模式</span>
        <span class="status-value">按 P 退出</span>
      </div>
      <div v-if="circuit.selection.components.length > 0" class="status-item">
        <span class="status-label">已选:</span>
        <span class="status-value">{{ circuit.selection.components.length }} 组件</span>
      </div>
    </div>
  </div>
</template>

<script setup>
// 画布组件：只保留模板、生命周期、事件绑定与模块组合
// 几何/命中/渲染/交互逻辑见 src/canvas/**
import { ref, computed, nextTick, onMounted, onUnmounted, watch, toRaw, unref, reactive, isReactive } from 'vue'
import { calculateTextHeight } from '../utils/textUtils'
import { GRID_SIZE } from '../canvas/theme.js'
import { getCompDef } from '../canvas/geometry/portLayout.js'
import { snapToGrid } from '../canvas/geometry/wirePath.js'
import { buildScene } from '../canvas/scene/sceneIndex.js'
import { createViewport, zoomLevel } from '../canvas/useViewport.js'
import { createRenderLoop } from '../canvas/useRenderLoop.js'
import { createTextTools } from '../canvas/render/primitives.js'
import { renderFrame } from '../canvas/render/renderer.js'
import { createWireFx } from '../canvas/wireFx.js'
import { createToolState, MODES, resetMode } from '../canvas/interaction/toolState.js'
import { createPointerController } from '../canvas/interaction/pointer.js'
import { resolveShortcut, shouldIgnoreKeyEvent, PREVENT_DEFAULT_ACTIONS } from '../canvas/interaction/keyboard.js'
import { copySelection as copyToClipboard, pasteClipboard } from '../canvas/interaction/clipboard.js'
import {
  resolveContextTarget, insertWirePoint, deleteWirePoint, unpackageComponent
} from '../canvas/interaction/contextMenu.js'

const props = defineProps({
  circuit: { type: Object, required: true },
  simulation: { type: Object, required: true },
  history: Array,
  historyIndex: Number,
  /** App 有弹窗打开时为 true，此时忽略键盘快捷键 */
  modalOpen: { type: Boolean, default: false }
})

const emit = defineEmits([
  'component-added', 'open-clock-settings', 'open-cpu-debugger', 'open-exec-debugger',
  'open-instruction-editor', 'open-io-config', 'open-divider-settings', 'open-memory-editor',
  'open-dotmatrix-editor', 'open-state-viewer', 'open-component-detail',
  // 新增（替代 window 事件总线）
  'save-history', 'undo', 'redo', 'open-properties',
  'open-uart-terminal'
])

// ---------- 模板状态 ----------
const canvasRef = ref(null)
const containerRef = ref(null)
const textAreaRef = ref(null)
const editingText = ref(null)
const showContextMenu = ref(false)
const contextMenuTarget = ref(null)
const contextMenuStyle = ref({})
const probeMode = ref(false)
const isRunning = computed(() => !!unref(props.simulation.isSimulating))
const isOscillating = computed(() => !!unref(props.simulation.oscillation))

// ---------- 非响应式交互状态（鼠标移动相关不使用 ref） ----------
const tool = createToolState()
const hover = { comp: null, port: null, wire: null, node: null }
const local = { segGlow: new WeakMap() }
const fx = createWireFx()
let clipboard = null
let ctx2d = null
let textTools = null
let cursor = ''
let pendingMove = null
let resizeObserver = null
const hasSimVersion = () => props.simulation.simVersion !== undefined

const vp = createViewport(props.circuit.viewport)

// ---------- 场景索引（每次失效后重建一次，热路径不再 find/some/filter） ----------
let scene = null
let sceneDirty = true
function getScene() {
  if (sceneDirty || !scene) {
    scene = buildScene(toRaw(props.circuit.components.value), toRaw(props.circuit.wires.value))
    sceneDirty = false
  }
  return scene
}

// ---------- 渲染循环 ----------
const loop = createRenderLoop({
  beforeFrame() {
    flushMove()
  },
  render(t) {
    if (!canvasRef.value) return false
    if (vp.dprChanged()) resizeCanvas()
    if (!ctx2d) {
      ctx2d = canvasRef.value.getContext('2d')
      textTools = createTextTools(ctx2d)
    }
    const s = getScene()
    const view = vp.view()
    const level = zoomLevel(view.zoom)
    const far = level === 'far'
    const sel = props.circuit.selection
    const rc = {
      ctx: ctx2d,
      t: textTools,
      scene: s,
      view,
      viewMatrix: vp.viewMatrix(),
      time: t,
      zoomLevel: level,
      far,
      motion: isRunning.value && !far,
      sel: { comps: new Set(toRaw(sel.components)), wires: new Set(toRaw(sel.wires)) },
      hover,
      probeMode: probeMode.value,
      editingWire: tool.editingWire,
      dragNode: tool.mode === MODES.EDITING_WIRE ? { wire: tool.data.wire, index: tool.data.index } : null,
      dragging: tool.mode === MODES.DRAGGING && !!tool.data.moved,
      wiring: null,
      selectionRect: tool.mode === MODES.SELECTING ? tool.data : null,
      fx,
      local,
      animate: false
    }
    if (tool.mode === MODES.WIRING) {
      const st = tool.data.start
      let from
      if (st.type === 'wirePoint') from = st.position
      else {
        const g = s.geom.get(toRaw(st.component))
        from = g ? g.outPos[st.portIndex] : { x: 0, y: 0 }
      }
      rc.wiring = { from, points: tool.data.points, end: tool.data.end, target: tool.data.target }
    }
    return renderFrame(rc)
  }
})

/** 请求重绘；sceneChanged=true 表示几何/拓扑可能变化，需要重建场景索引 */
function invalidate(sceneChanged = true) {
  if (sceneChanged) sceneDirty = true
  loop.invalidate()
}

function resizeCanvas() {
  const el = containerRef.value
  if (!el || !canvasRef.value) return
  vp.resize(el.clientWidth, el.clientHeight)
  invalidate(false)
}

function setCursor(c) {
  if (c !== cursor && canvasRef.value) {
    cursor = c
    canvasRef.value.style.cursor = c
  }
}

function saveHistory() {
  emit('save-history')
}

/** 引擎缺少 simVersion 时，画布自己检测跳变 */
function afterSimulate() {
  if (!hasSimVersion()) fx.detectTransitions(getScene().wires, performance.now())
  invalidate(true)
}

function simulate() {
  props.simulation.simulate()
  afterSimulate()
}

/** 交互修改状态时走响应式代理，保证其它面板（StateViewer 等）能感知 */
function live(obj) {
  if (!obj || typeof obj !== 'object' || isReactive(obj)) return obj
  return reactive(obj)
}

const pointer = createPointerController({
  circuit: props.circuit,
  tool,
  hover,
  vp,
  getScene,
  invalidate,
  setCursor,
  saveHistory,
  simulate,
  live,
  emit,
  getDef: getCompDef,
  probeMode: () => probeMode.value,
  hideContextMenu,
  openTextEditor
})

// ---------- 指针事件 ----------
function onPointerDown(e) {
  if (canvasRef.value && e.pointerId !== undefined && canvasRef.value.setPointerCapture) {
    try { canvasRef.value.setPointerCapture(e.pointerId) } catch { /* 忽略 */ }
  }
  flushMove()
  pointer.onDown(e)
}

function onPointerMove(e) {
  // rAF 合并：每帧只处理最后一次移动
  pendingMove = { clientX: e.clientX, clientY: e.clientY, timeStamp: e.timeStamp, buttons: e.buttons }
  loop.requestFrame()
}

function flushMove() {
  if (pendingMove) {
    const e = pendingMove
    pendingMove = null
    pointer.onMove(e)
  }
}

function onPointerUp(e) {
  flushMove()
  pointer.onUp(e)
  if (canvasRef.value && e.pointerId !== undefined && canvasRef.value.hasPointerCapture?.(e.pointerId)) {
    try { canvasRef.value.releasePointerCapture(e.pointerId) } catch { /* 忽略 */ }
  }
}

function onPointerCancel(e) {
  pendingMove = null
  pointer.onCancel(e)
}

function onPointerLeave() {
  if (tool.mode !== MODES.IDLE) return
  if (hover.comp || hover.port || hover.node || hover.wire) {
    hover.comp = hover.port = hover.node = hover.wire = null
    invalidate(false)
  }
}

function onWheel(e) {
  pointer.onWheel(e)
}

function onDrop(e) {
  pointer.onDrop(e)
}

function onDblClick(e) {
  pointer.onDblClick(e)
}

// ---------- 键盘 ----------
function onKeyDown(e) {
  if (shouldIgnoreKeyEvent(e, props.modalOpen) || editingText.value) return
  const action = resolveShortcut(e)
  if (!action) return
  if (PREVENT_DEFAULT_ACTIONS.has(action)) e.preventDefault()
  const sel = props.circuit.selection
  switch (action) {
    case 'cancel':
      if (tool.mode === MODES.WIRING) pointer.cancelWiring()
      tool.editingWire = null
      tool.activeNode = null
      probeMode.value = false
      hover.wire = null
      hideContextMenu()
      invalidate(false)
      break
    case 'toggleProbe':
      probeMode.value = !probeMode.value
      hover.wire = null
      invalidate(false)
      break
    case 'rotate':
      if (sel.components.length) {
        sel.components.forEach(c => { c.rotation = ((c.rotation || 0) + 90) % 360 })
        saveHistory()
        invalidate(true)
      }
      break
    case 'flipX':
    case 'flipY':
      if (sel.components.length) {
        const key = action === 'flipX' ? 'flippedX' : 'flippedY'
        sel.components.forEach(c => { c[key] = !c[key] })
        saveHistory()
        invalidate(true)
      }
      break
    case 'step':
      props.simulation.stepSimulation()
      afterSimulate()
      break
    case 'toggleSim':
      if (isRunning.value) props.simulation.stopSimulation()
      else props.simulation.startSimulation()
      invalidate(false)
      break
    case 'copy':
      copySelection()
      break
    case 'paste':
      pasteSelection()
      break
    case 'undo':
      emit('undo')
      break
    case 'redo':
      emit('redo')
      break
    case 'delete': {
      const node = tool.activeNode
      if (tool.editingWire && node && node.wire === tool.editingWire) {
        if (deleteWirePoint(props.circuit.wires.value, node.wire, node.index)) {
          tool.activeNode = null
          saveHistory()
          invalidate(true)
        }
        break
      }
      if (sel.components.length || sel.wires.length) {
        props.circuit.deleteSelected()
        tool.editingWire = null
        tool.activeNode = null
        saveHistory()
        simulate()
      }
      break
    }
  }
}

// ---------- 剪贴板 ----------
function copySelection() {
  const c = copyToClipboard(props.circuit)
  if (c) clipboard = c
}

function pasteSelection() {
  if (!clipboard) return
  const res = pasteClipboard(props.circuit, clipboard)
  if (!res.components.length) return
  saveHistory()
  simulate()
}

// ---------- 右键菜单 ----------
function onContextMenu(e) {
  if (tool.mode === MODES.WIRING) {
    pointer.cancelWiring()
    return
  }
  hideContextMenu()
  const pos = vp.screenToWorld(e.clientX, e.clientY)
  const target = resolveContextTarget(getScene(), pos.x, pos.y, getCompDef)
  if (!target) return
  contextMenuTarget.value = target
  contextMenuStyle.value = { left: `${e.clientX}px`, top: `${e.clientY}px` }
  showContextMenu.value = true
}

function hideContextMenu() {
  if (showContextMenu.value) showContextMenu.value = false
  if (contextMenuTarget.value) contextMenuTarget.value = null
}

function targetComp() {
  return contextMenuTarget.value?.component || null
}

function onOpenProperties(e) {
  e?.stopPropagation?.()
  const comp = targetComp()
  if (comp) emit('open-properties', comp)
  hideContextMenu()
}

function rotateContextComp(deg) {
  const comp = targetComp()
  if (!comp) return
  comp.rotation = ((comp.rotation || 0) + deg) % 360
  saveHistory()
  invalidate(true)
  hideContextMenu()
}

function flipContextComp(axis) {
  const comp = targetComp()
  if (!comp) return
  if (axis === 'X') comp.flippedX = !comp.flippedX
  else comp.flippedY = !comp.flippedY
  saveHistory()
  invalidate(true)
  hideContextMenu()
}

function onCopyContextComp() {
  const comp = targetComp()
  if (!comp) return
  props.circuit.clearSelection()
  props.circuit.selection.components.push(comp)
  copySelection()
  hideContextMenu()
  invalidate(false)
}

function onDeleteContextComp() {
  const comp = targetComp()
  if (!comp) return
  props.circuit.clearSelection()
  props.circuit.selection.components.push(comp)
  props.circuit.deleteSelected()
  saveHistory()
  simulate()
  hideContextMenu()
}

function onShowComponentDetail(e) {
  e?.stopPropagation?.()
  const comp = targetComp()
  if (comp && contextMenuTarget.value.type === 'component') emit('open-component-detail', comp)
  hideContextMenu()
}

function onUnpackage(e) {
  e?.stopPropagation?.()
  const t = contextMenuTarget.value
  if (!t || t.type !== 'custom') return
  const ok = unpackageComponent(props.circuit, t.component, getCompDef(t.component.type))
  hideContextMenu()
  if (ok) {
    saveHistory()
    emit('component-added')
    simulate()
  }
}

function onStartBranch(e) {
  e?.stopPropagation?.()
  const t = contextMenuTarget.value
  if (!t) return
  let start = t
  if (t.type === 'wireSegment') {
    insertWirePoint(props.circuit.wires.value, t.wire, t.segmentIndex, t.position)
    start = { type: 'wirePoint', wire: t.wire, pointIndex: t.segmentIndex, position: { ...t.position } }
    saveHistory()
    invalidate(true)
  } else if (t.type !== 'wirePoint') {
    return
  }
  hideContextMenu()
  pointer.startWiring(start, start.position)
}

function onDeleteWirePoint(e) {
  e?.stopPropagation?.()
  const t = contextMenuTarget.value
  if (t && t.type === 'wirePoint' && deleteWirePoint(props.circuit.wires.value, t.wire, t.pointIndex)) {
    saveHistory()
    invalidate(true)
  }
  hideContextMenu()
}

function onAddWirePoint(e) {
  e?.stopPropagation?.()
  const t = contextMenuTarget.value
  if (t && t.type === 'wireSegment') {
    insertWirePoint(props.circuit.wires.value, t.wire, t.segmentIndex, snapToGrid(t.position.x, t.position.y))
    saveHistory()
    invalidate(true)
  }
  hideContextMenu()
}

// ---------- 文本编辑 ----------
const textEditorStyle = computed(() => {
  const comp = editingText.value?.component
  if (!comp) return {}
  const v = props.circuit.viewport
  return {
    left: `${comp.x * v.zoom + v.x}px`,
    top: `${comp.y * v.zoom + v.y}px`,
    width: `${comp.width * v.zoom}px`,
    height: `${comp.height * v.zoom}px`,
    fontSize: `${15 * v.zoom}px`
  }
})

function openTextEditor(comp) {
  editingText.value = { component: comp, text: comp.text || '' }
  nextTick(() => textAreaRef.value?.focus())
}

function saveTextEdit() {
  if (!editingText.value) return
  const comp = editingText.value.component
  comp.text = editingText.value.text
  comp.height = calculateTextHeight(comp.text, comp.width)
  editingText.value = null
  saveHistory()
  invalidate(true)
}

function cancelTextEdit() {
  editingText.value = null
}

// ---------- 响应式失效源 ----------
watch(() => unref(props.simulation.simVersion), () => {
  fx.detectTransitions(getScene().wires, performance.now())
  invalidate(true)
})

watch(() => unref(props.simulation.tickCount), () => {
  const s = getScene()
  if (!hasSimVersion()) fx.detectTransitions(s.wires, performance.now())
  fx.recordTick(s.wires)
  if (fx.histories.size > s.wireById.size) fx.prune(s.wireById)
  invalidate(false)
})

watch(
  () => [props.circuit.components.value, props.circuit.components.value.length,
    props.circuit.wires.value, props.circuit.wires.value.length],
  () => {
    invalidate(true)
    // 删除连线后清理本地效果状态
    nextTick(() => fx.prune(getScene().wireById))
  }
)

watch(() => [props.circuit.viewport.x, props.circuit.viewport.y, props.circuit.viewport.zoom], () => invalidate(false))

watch(
  () => [props.circuit.selection.components, props.circuit.selection.components.length,
    props.circuit.selection.wires, props.circuit.selection.wires.length],
  () => invalidate(false)
)

watch(isRunning, () => invalidate(false))

// ---------- 生命周期 ----------
function onWindowLayout() {
  vp.refreshRect()
}

onMounted(() => {
  vp.attach(canvasRef.value)
  resizeCanvas()
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('resize', resizeCanvas)
  window.addEventListener('scroll', onWindowLayout, true)
  if (containerRef.value && typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => resizeCanvas())
    resizeObserver.observe(containerRef.value)
  }
  setCursor('crosshair')
  invalidate(true)
})

onUnmounted(() => {
  loop.stop()
  window.removeEventListener('keydown', onKeyDown)
  window.removeEventListener('resize', resizeCanvas)
  window.removeEventListener('scroll', onWindowLayout, true)
  if (resizeObserver) {
    resizeObserver.disconnect()
    resizeObserver = null
  }
  // 结束未完成的按下操作，并清理旧版本遗留在元件上的按钮定时器
  if (tool.mode === MODES.DRAGGING && tool.data.press && !tool.data.press.released) {
    const p = tool.data.press
    p.released = true
    if (p.kind === 'button') { p.comp.state = 0; if (p.comp.outputs[0]) p.comp.outputs[0].value = 0 }
    else if (p.kind === 'key' && p.comp.state?.pressed) p.comp.state.pressed[p.r][p.c] = false
  }
  resetMode(tool)
  for (const c of props.circuit.components.value) {
    if (c && c._btnTimer) { clearTimeout(c._btnTimer); delete c._btnTimer }
  }
  fx.clear()
})

function fitExample() {
  const parts = props.circuit.components.value
  const canvas = canvasRef.value
  if (!parts.length || !canvas) return
  const left = Math.min(...parts.map(c => c.x)) - 40
  const top = Math.min(...parts.map(c => c.y)) - 40
  const width = Math.max(...parts.map(c => c.x + c.width)) + 40 - left
  const height = Math.max(...parts.map(c => c.y + c.height)) + 60 - top
  const zoom = Math.min(1.4, canvas.clientWidth / width, canvas.clientHeight / height)
  if (zoom > 0) Object.assign(props.circuit.viewport, {
    zoom, x: (canvas.clientWidth - width * zoom) / 2 - left * zoom,
    y: (canvas.clientHeight - height * zoom) / 2 - top * zoom
  })
}

defineExpose({
  fitExample,
  /** 外部修改了元件属性（如属性面板）后可调用以重绘 */
  invalidate: () => invalidate(true)
})
</script>

<style scoped>
.canvas-container {
  flex: 1;
  position: relative;
  overflow: hidden;
  background: #1e1e1e;
}

canvas {
  display: block;
  cursor: crosshair;
}

.status-bar {
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  height: 28px;
  background: #0078d4;
  display: flex;
  align-items: center;
  padding: 0 15px;
  font-size: 12px;
  gap: 25px;
}

.status-item {
  display: flex;
  align-items: center;
  gap: 5px;
}

.status-label {
  color: #ffffff80;
}

.status-value {
  color: #fff;
  font-weight: 500;
}

.status-item.probe-active {
  background: #ffaa0020;
  padding: 2px 8px;
  border-radius: 4px;
}

.status-item.probe-active .status-label {
  color: #ffaa00;
  font-weight: 600;
}

.status-item.osc-active {
  background: #d4380d;
  padding: 2px 8px;
  border-radius: 4px;
}

.status-item.osc-active .status-label {
  color: #fff;
  font-weight: 600;
}

.text-editor {
  position: absolute;
  z-index: 100;
}

.text-editor textarea {
  width: 100%;
  height: 100%;
  border: 3px solid #0078d4;
  border-radius: 12px;
  padding: 15px;
  font-size: 15px;
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  background: #1e1e1e;
  color: #ffffff;
  resize: none;
  outline: none;
  box-sizing: border-box;
  line-height: 1.6;
}

.text-editor textarea:focus {
  border-color: #0099ff;
  box-shadow: 0 0 0 4px rgba(0, 120, 212, 0.4);
}

.context-menu {
  position: fixed;
  z-index: 1000;
  background: #2d2d2d;
  border: 1px solid #404040;
  border-radius: 8px;
  padding: 4px 0;
  min-width: 160px;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.4);
}

.menu-item {
  padding: 10px 16px;
  cursor: pointer;
  color: #fff;
  font-size: 14px;
  transition: background 0.15s, border-left-color 0.15s;
  border-left: 3px solid transparent;
  display: flex;
  align-items: center;
  gap: 8px;
}

.menu-icon {
  font-size: 14px;
  flex-shrink: 0;
}

.menu-hint {
  margin-left: auto;
  font-size: 10px;
  color: #666;
  background: #2a2a2a;
  padding: 1px 5px;
  border-radius: 3px;
}

/* V37: 右键菜单图标着色 */
.menu-item-green { border-left-color: #00aa00; }
.menu-item-green:hover { background: rgba(0, 170, 0, 0.15); }
.menu-item-blue { border-left-color: #0078d4; }
.menu-item-blue:hover { background: rgba(0, 120, 212, 0.15); }
.menu-item-red { border-left-color: #d4380d; }
.menu-item-red:hover { background: rgba(212, 56, 13, 0.15); }

.menu-item:hover {
  background: #3d3d3d;
}
</style>
