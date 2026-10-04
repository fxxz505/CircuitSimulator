import { ref, reactive } from 'vue'
import {
  getComponentDef, defaultProps, createInitialState, normalizeComponent, computeComponentHeight, ensureLcd
} from '../constants/componentTypes'
// 引入自定义元件模块以注册 provider（getComponentDef 才能解析 CUSTOM_n）
import '../composables/useCustomComponents'
import { calculateTextHeight } from '../utils/textUtils'

export function useCircuit() {
  const components = ref([])
  const wires = ref([])
  const selection = reactive({
    components: [],
    wires: []
  })
  const viewport = reactive({
    x: 300,
    y: 300,
    zoom: 1
  })
  /** 拓扑版本号：增删元件/连线时 +1，仿真引擎据此重建网表 */
  const topologyVersion = ref(0)
  function bumpTopology() {
    topologyVersion.value++
  }

  let componentIdCounter = 0
  let wireIdCounter = 0

  function addComponent(type, x, y, text = null) {
    const def = getComponentDef(type)
    if (!def) return null

    const props = defaultProps(def)
    const comp = {
      id: `comp_${++componentIdCounter}`,
      type,
      x,
      y,
      width: def.width,
      height: computeComponentHeight(type, def),
      inputs: [],
      outputs: [],
      props,
      state: createInitialState(def, props),
      lastClock: 0,
      text: text !== null ? text : def.text,
      expanded: false
    }

    if (def.isLCD) ensureLcd(comp)

    if (type === 'TEXT') {
      comp.height = calculateTextHeight(comp.text, comp.width)
    }
    if (type === 'DOTMATRIX16') comp.charROM = null
    if (type === 'CLOCK' || type === 'OSCILLATOR' || type === 'CLOCKDIVIDER') {
      comp.waveformHistory = new Array(64).fill(0)
    }
    if (type === 'ROM256') {
      comp.assemblySource = ''
    }
    if (type === 'ROM32K') comp.assemblySource = ''
    // CPU/外设不再创建 ioOutputs / portConfig / directMode 旧字段：端口基址等存于 comp.props（见 src/sim/peripherals.js），
    // 旧存档中的这些字段由引擎在复位/首拍时经 migratePeripheralProps 迁移到 props 后删除
    for (let i = 0; i < (def.inputs || 0); i++) comp.inputs.push({ value: 0 })
    for (let i = 0; i < (def.outputs || 0); i++) comp.outputs.push({ value: 0 })
    if (def.isInput && comp.outputs[0] && typeof comp.state === 'number') {
      comp.outputs[0].value = comp.state ? 1 : 0
    }
    // 安装旧字段访问器（comp.frequency / comp.divideBy … 读写 comp.props）
    normalizeComponent(comp, def)

    components.value.push(comp)
    bumpTopology()
    return comp
  }

  function removeComponent(comp) {
    wires.value = wires.value.filter(w =>
      w.from.componentId !== comp.id && w.to.componentId !== comp.id
    )
    const idx = components.value.indexOf(comp)
    if (idx > -1) {
      components.value.splice(idx, 1)
    }
    bumpTopology()
  }

  function addWire(fromComp, fromPort, toComp, toPort, points = [], startPoint = null, startPointRef = null) {
    const wire = {
      id: `wire_${++wireIdCounter}`,
      from: { componentId: fromComp.id, port: fromPort },
      to: { componentId: toComp.id, port: toPort },
      value: 0,
      points: points,
      startPoint: startPoint,
      startPointRef: startPointRef
    }
    wires.value.push(wire)
    bumpTopology()
    return wire
  }

  function removeWire(wire) {
    const idx = wires.value.indexOf(wire)
    if (idx > -1) {
      wires.value.splice(idx, 1)
    }
    for (const w of wires.value) {
      if (w.startPointRef && w.startPointRef.wireId === wire.id) {
        // 冻结分支起点坐标，仅清空引用，避免视觉跳变回组件端口
        if (wire.points && w.startPointRef.pointIndex >= 0 && w.startPointRef.pointIndex < wire.points.length) {
          const pt = wire.points[w.startPointRef.pointIndex]
          w.startPoint = { x: pt.x, y: pt.y }
        }
        w.startPointRef = null
      }
    }
    // 输入引脚的值由仿真引擎在下次 simulate 时按剩余驱动重新求解
    bumpTopology()
  }

  function clearSelection() {
    selection.components = []
    selection.wires = []
  }

  function deleteSelected() {
    selection.wires.forEach(w => removeWire(w))
    selection.components.forEach(c => removeComponent(c))
    clearSelection()
  }

  function getComponentById(id) {
    return components.value.find(c => c.id === id)
  }

  // 导入/恢复电路后同步 ID 计数器，避免新元件与已有元件 ID 冲突
  function syncIdCounters() {
    let maxComp = 0
    let maxWire = 0
    components.value.forEach(c => {
      const m = /^comp_(\d+)$/.exec(c.id || '')
      if (m) maxComp = Math.max(maxComp, parseInt(m[1], 10))
    })
    wires.value.forEach(w => {
      const m = /^wire_(\d+)$/.exec(w.id || '')
      if (m) maxWire = Math.max(maxWire, parseInt(m[1], 10))
    })
    componentIdCounter = Math.max(componentIdCounter, maxComp)
    wireIdCounter = Math.max(wireIdCounter, maxWire)
    bumpTopology()
  }

  function reset() {
    components.value = []
    wires.value = []
    clearSelection()
    bumpTopology()
  }

  return {
    components,
    wires,
    selection,
    viewport,
    topologyVersion,
    bumpTopology,
    addComponent,
    removeComponent,
    addWire,
    removeWire,
    clearSelection,
    deleteSelected,
    getComponentById,
    syncIdCounters,
    reset
  }
}
