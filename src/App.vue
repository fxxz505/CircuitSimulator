<template>
  <div class="app">
    <Toolbar
      :is-simulating="simulation.isSimulating.value"
      :clock-speed="simulation.clockSpeed.value"
      :has-selection="hasSelection"
      :can-undo="history.canUndo.value"
      :can-redo="history.canRedo.value"
      :cpu-debug-open="dialogs.panels.cpuDebugger"
      :console-open="dialogs.panels.commandConsole"
      @toggle-simulation="toggleSimulation"
      @step-simulation="simulation.stepSimulation"
      @reset-simulation="simulation.resetSimulation"
      @new-circuit="newCircuit"
      @save-circuit="saveCircuit"
      @load-circuit="loadCircuit"
      @undo="undo"
      @redo="redo"
      @zoom-in="zoomIn"
      @zoom-out="zoomOut"
      @show-help="dialogs.open('help')"
      @package-component="dialogs.open('package')"
      @toggle-cpu-debug="toggleCpuDebugger"
      @update:clock-speed="simulation.setClockSpeed($event)"
      @show-truth-table="truthTableAnalyzer.truthTable.value = null; truthTableAnalyzer.logicExpression.value = ''; dialogs.open('truthTable')"
      @show-expression-to-circuit="dialogs.open('expression')"
      @show-error-detection="dialogs.togglePanel('errorPanel', true)"
      @toggle-command-console="dialogs.togglePanel('commandConsole')"
      @show-examples="dialogs.open('examples')"
    />

    <div class="main-container">
      <ComponentLibrary :categories="CATEGORIES" />

      <div class="canvas-with-panels">
        <Canvas
          ref="canvasRef"
          :circuit="circuit"
          :simulation="simulation"
          :modal-open="dialogs.modalOpen.value"
          @component-added="onComponentAdded"
          @save-history="saveState"
          @undo="undo"
          @redo="redo"
          @open-clock-settings="comp => dialogs.open('clockSettings', comp)"
          @open-divider-settings="comp => dialogs.open('dividerSettings', comp)"
          @open-instruction-editor="comp => dialogs.open('instructionEditor', comp)"
          @open-memory-editor="comp => dialogs.open('memoryEditor', comp)"
          @open-dotmatrix-editor="comp => dialogs.open('dotMatrixEditor', comp)"
          @open-state-viewer="comp => dialogs.open('stateViewer', comp)"
          @open-io-config="comp => dialogs.open('properties', comp)"
          @open-component-detail="comp => dialogs.open('componentDetail', comp)"
          @open-properties="comp => dialogs.open('properties', comp)"
          @open-cpu-debugger="openCpuDebugger"
          @open-exec-debugger="openExecDebugger"
          @open-uart-terminal="openUartTerminal"
        />

        <!-- CPU 调试器面板（非模态） -->
        <CPUDbgPanel
          v-if="dialogs.panels.cpuDebugger && cpuComponent && cpuComponent.state"
          :cpu-state="cpuView"
          :rom-data="cpuRom.data"
          :source-map="cpuRom.sourceMap"
          :symbols="cpuRom.symbols"
          :last-step="cpuLastStep"
          :changed-regs="changedRegisters"
          :component-id="cpuComponent.id || ''"
          :has-uart="!!uartFor(cpuComponent)"
          @open-terminal="openUartTerminal(uartFor(cpuComponent))"
          @close="dialogs.togglePanel('cpuDebugger', false)"
          @run="debugRun(cpuComponent)"
          @step="debugStep(cpuComponent)"
          @step-over="debugStepOver(cpuComponent)"
          @run-to="addr => debugRunTo(cpuComponent, addr)"
          @pause="debugPause(cpuComponent)"
          @reset="debugReset(cpuComponent)"
          @update:breakpoints="list => debugSetBreakpoints(cpuComponent, list)"
        />

        <!-- 指令执行器调试器面板（非模态） -->
        <ExecDbgPanel
          v-if="dialogs.panels.execDebugger && execComponent && execComponent.state"
          :exec-state="execView"
          :rom-data="execRom.data"
          :source-map="execRom.sourceMap"
          :symbols="execRom.symbols"
          :last-step="execLastStep"
          :changed-regs="changedRegisters"
          :component-id="execComponent.id || ''"
          :output-reg="execOutputReg"
          :has-uart="!!uartFor(execComponent)"
          @open-terminal="openUartTerminal(uartFor(execComponent))"
          @close="dialogs.togglePanel('execDebugger', false)"
          @run="debugRun(execComponent)"
          @step="debugStep(execComponent)"
          @step-over="debugStepOver(execComponent)"
          @run-to="addr => debugRunTo(execComponent, addr)"
          @pause="debugPause(execComponent)"
          @reset="debugReset(execComponent)"
          @update:breakpoints="list => debugSetBreakpoints(execComponent, list)"
        />

        <!-- UART 串口终端（非模态） -->
        <UartTerminal
          v-if="uartComponent"
          :component="uartComponent"
          :version="simulation.simVersion.value"
          @input="simulation.simulate()"
          @close="uartComponentId = null"
        />
      </div>
    </div>

    <!-- ==================== 模态对话框（同一时间最多一个，按需加载） ==================== -->
    <HelpModal v-if="dialogs.isOpen('help')" @close="dialogs.close()" />

    <ExamplesModal v-if="dialogs.isOpen('examples')" @close="dialogs.close()" @load="loadExample" />

    <PackageModal
      v-if="dialogs.isOpen('package')"
      :selected-components="circuit.selection.components"
      :selected-wires="circuit.selection.wires"
      @close="dialogs.close()"
      @create="onPackageCreate"
    />

    <ClockSettingsDialog
      v-if="dialogs.isOpen('clockSettings')"
      :clock-component="dialogs.active.value.payload"
      :clock-speed="simulation.clockSpeed.value"
      @close="dialogs.close()"
      @update="simulation.simulate()"
      @commit="commitChange"
    />

    <DividerSettingsDialog
      v-if="dialogs.isOpen('dividerSettings')"
      :component="dialogs.active.value.payload"
      @close="dialogs.close()"
      @update="commitChange"
    />

    <InstructionEditor
      v-if="dialogs.isOpen('instructionEditor')"
      :rom-component="dialogs.active.value.payload"
      @close="dialogs.close()"
      @load="loadToROM"
    />

    <MemoryEditor
      v-if="dialogs.isOpen('memoryEditor')"
      :component="dialogs.active.value.payload"
      @close="dialogs.close()"
      @change="commitChange"
    />

    <DotMatrixEditor
      v-if="dialogs.isOpen('dotMatrixEditor')"
      :component="dialogs.active.value.payload"
      @close="dialogs.close()"
      @change="commitChange"
    />

    <StateViewer
      v-if="dialogs.isOpen('stateViewer')"
      :component="dialogs.active.value.payload"
      @close="dialogs.close()"
    />

    <ComponentDetailPanel
      v-if="dialogs.isOpen('componentDetail')"
      :selected-component="dialogs.active.value.payload"
      @close="dialogs.close()"
    />

    <PropertyPanel
      v-if="dialogs.isOpen('properties')"
      :component="dialogs.active.value.payload"
      :def="getComponentDef(dialogs.active.value.payload.type)"
      @close="dialogs.close()"
      @apply="commitChange"
    />

    <TruthTableDialog
      v-if="dialogs.isOpen('truthTable')"
      :analyzer="truthTableAnalyzer"
      @close="dialogs.close()"
    />

    <ExpressionDialog
      v-if="dialogs.isOpen('expression')"
      :generate="generateFromExpression"
      @close="dialogs.close()"
      @generated="dialogs.close()"
    />

    <!-- ==================== 非模态面板 ==================== -->
    <ErrorPanel
      v-if="dialogs.panels.errorPanel"
      :error-detector="errorDetector"
      @close="dialogs.togglePanel('errorPanel', false)"
    />

    <CommandConsole
      v-if="dialogs.panels.commandConsole"
      :command-handler="handleCommand"
      @close="dialogs.togglePanel('commandConsole', false)"
    />

    <!-- 全局轻提示 -->
    <transition name="toast-fade">
      <div v-if="toastMessage" class="app-toast" :class="{ warn: toastWarn }" role="status" aria-live="polite">{{ toastMessage }}</div>
    </transition>
  </div>
</template>

<script setup>
import { ref, computed, provide, defineAsyncComponent, watch, onMounted, onBeforeUnmount, toRaw } from 'vue'
import { CATEGORIES } from './constants/componentTypes'
import { useCircuit } from './composables/useCircuit'
import { useSimulation } from './composables/useSimulation'
import { useTruthTable } from './composables/useTruthTable'
import { useErrorDetection } from './composables/useErrorDetection'
import { generateCircuitFromExpression } from './composables/useExpressionToCircuit'
import { createCustomComponent } from './composables/useCustomComponents'
import { useDialogs } from './composables/useDialogs'
import { useCommands } from './composables/useCommands'
import {
  useHistory, useAutosave, loadSaveData, buildSaveString, collectCustomTypeIds,
  serializeCustomDefsCompat, importCustomDefsCompat, remapCustomTypes, CORRUPT_BACKUP_KEY
} from './composables/usePersistence'
import { snapshotCircuit, parseSnapshot, rehydrateComponent } from './utils/snapshot'
import { getComponentDef, isBuiltinType, refreshCustomCategory } from './utils/componentDefs'
import { findAssociatedROM, romData } from './utils/cpuControl'
import { ensureCpuState, CPU_TYPES } from './sim/cpuComponentDefs.js'
import { createCpuDebugAdapter } from './utils/cpuDebugAdapter'
import { downloadBlob, pickFile, readFileAsText } from './utils/download'
import { calculateTextHeight } from './utils/textUtils'
import Toolbar from './components/Toolbar.vue'
import ComponentLibrary from './components/ComponentLibrary.vue'
import Canvas from './components/Canvas.vue'

// 低频使用的对话框 / 面板按需加载，减小主包体积（componentDetails.js 等随之拆出）
const lazy = loader => defineAsyncComponent(loader)
const HelpModal = lazy(() => import('./components/HelpModal.vue'))
const ExamplesModal = lazy(() => import('./components/ExamplesModal.vue'))
const PackageModal = lazy(() => import('./components/PackageModal.vue'))
const CPUDbgPanel = lazy(() => import('./components/CPUDbgPanel.vue'))
const ExecDbgPanel = lazy(() => import('./components/ExecDbgPanel.vue'))
const ClockSettingsDialog = lazy(() => import('./components/ClockSettingsDialog.vue'))
const DividerSettingsDialog = lazy(() => import('./components/DividerSettingsDialog.vue'))
const InstructionEditor = lazy(() => import('./components/InstructionEditor.vue'))
const MemoryEditor = lazy(() => import('./components/MemoryEditor.vue'))
const DotMatrixEditor = lazy(() => import('./components/DotMatrixEditor.vue'))
const StateViewer = lazy(() => import('./components/StateViewer.vue'))
const ComponentDetailPanel = lazy(() => import('./components/ComponentDetailPanel.vue'))
const PropertyPanel = lazy(() => import('./components/PropertyPanel.vue'))
const TruthTableDialog = lazy(() => import('./components/TruthTableDialog.vue'))
const ExpressionDialog = lazy(() => import('./components/ExpressionDialog.vue'))
const ErrorPanel = lazy(() => import('./components/ErrorPanel.vue'))
const CommandConsole = lazy(() => import('./components/CommandConsole.vue'))
const UartTerminal = lazy(() => import('./components/UartTerminal.vue'))

const circuit = useCircuit()
const simulation = useSimulation(circuit)
const truthTableAnalyzer = useTruthTable(circuit)
const errorDetector = useErrorDetection(circuit)
const dialogs = useDialogs()
const history = useHistory()
const cpuDebug = createCpuDebugAdapter({ circuit, simulation })
const canvasRef = ref(null)

provide('circuit', circuit)
provide('simulation', simulation)
provide('dialogs', dialogs)

// ==================== 轻提示 ====================
const toastMessage = ref('')
const toastWarn = ref(false)
let toastTimer = null

function showToast(msg, { warn = false, duration = 3500 } = {}) {
  toastMessage.value = msg
  toastWarn.value = warn
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toastMessage.value = '' }, duration)
}

// ==================== 撤销历史与自动保存 ====================
const autosave = useAutosave({
  getSnapshot: () => snapshotCircuit(circuit),
  getMeta: () => ({ viewport: { x: circuit.viewport.x, y: circuit.viewport.y, zoom: circuit.viewport.zoom } }),
  isEmpty: () => circuit.components.value.length === 0,
  notify: msg => showToast(msg, { warn: true, duration: 8000 })
})

/** 记录一次可撤销的改动（同时安排自动保存，复用同一份快照字符串） */
function saveState() {
  const snap = snapshotCircuit(circuit)
  if (history.push(snap)) autosave.schedule(snap)
}

/** 在已有元件上修改属性后：重新仿真并记录历史 */
function commitChange() {
  simulation.simulate()
  saveState()
}

/** 用快照替换当前电路：替换 → 同步 id 计数器 → 刷新 CPU/ROM 引用 → 仿真 → 自动保存 */
function restoreSnapshot(snap) {
  const data = parseSnapshot(snap)
  const comps = Array.isArray(data.components) ? data.components : []
  comps.forEach(c => rehydrateComponent(c, getComponentDef(c.type)))
  circuit.components.value = comps
  circuit.wires.value = Array.isArray(data.wires) ? data.wires : []
  circuit.clearSelection()
  circuit.syncIdCounters()
  updateCPUAndROMRefs()
  simulation.simulate()
  autosave.schedule(snap)
}

function undo() {
  const snap = history.undo()
  if (snap !== null) restoreSnapshot(snap)
}

function redo() {
  const snap = history.redo()
  if (snap !== null) restoreSnapshot(snap)
}

// Canvas 通过 emit 发出 undo/redo/save-history（已去掉 window 事件总线），模板中直接绑定

/** 清空历史并以当前电路作为第一条快照 */
function resetHistory() {
  history.clear()
  saveState()
}

// ==================== 电路数据加载（文件 / 自动保存 / 示例） ====================

/**
 * 解析、迁移、导入嵌入的自定义元件、校验，并应用到画布。
 * @returns {{ ok: boolean, warnings: string[], errors: string[], data?: object }}
 */
function loadCircuitData(raw) {
  const result = loadSaveData(raw, {
    getDef: getComponentDef,
    beforeValidate(data) {
      if (Array.isArray(data.customDefs) && data.customDefs.length) {
        const { idMap } = importCustomDefsCompat(data.customDefs)
        remapCustomTypes(data, idMap)
        refreshCustomCategory()
      }
    }
  })
  if (!result.ok) return result
  applyCircuitData(result.data)
  return result
}

function applyCircuitData(data) {
  circuit.reset()
  data.components.forEach(comp => {
    rehydrateComponent(comp, getComponentDef(comp.type))
    if (comp.type === 'TEXT') comp.height = calculateTextHeight(comp.text, comp.width)
  })
  circuit.components.value = data.components
  circuit.wires.value = data.wires
  if (data.viewport) Object.assign(circuit.viewport, data.viewport)
  circuit.syncIdCounters()
  updateCPUAndROMRefs()
  simulation.simulate()
  resetHistory()
}

function reportLoad(result, okMsg) {
  const parts = [okMsg]
  if (result.migrations && result.migrations.length) parts.push(`已升级旧版存档：${result.migrations.join('；')}`)
  if (result.warnings && result.warnings.length) parts.push(result.warnings.join('；'))
  showToast(parts.join('。'), { warn: result.warnings && result.warnings.length > 0, duration: result.warnings && result.warnings.length ? 8000 : 3500 })
}

function restoreAutosave() {
  const raw = autosave.readRaw()
  if (!raw) return false
  let result
  try {
    result = loadCircuitData(raw)
  } catch (e) {
    result = { ok: false, errors: [e.message], warnings: [] }
  }
  if (!result.ok) {
    // 恢复失败：保留坏档备份，回退为空电路
    autosave.backupCorrupt(raw)
    circuit.reset()
    resetHistory()
    showToast(`上次自动保存的数据已损坏（${result.errors.join('；')}），已备份到本地存储键 ${CORRUPT_BACKUP_KEY}，并以空电路启动。`, { warn: true, duration: 10000 })
    return true
  }
  if (circuit.components.value.length === 0) return false
  autosave.markClean(snapshotCircuit(circuit))
  const when = result.data && result.data.savedAt ? new Date(result.data.savedAt).toLocaleString() : ''
  reportLoad(result, '已恢复上次自动保存的电路' + (when ? `（${when}）` : ''))
  return true
}

function loadExample(example) {
  if (circuit.components.value.length > 0 &&
      !confirm(`加载示例「${example.name}」将替换当前电路，继续？`)) {
    return
  }
  simulation.stopSimulation()
  circuit.reset()
  try {
    example.build(circuit)
    canvasRef.value?.fitExample()
  } catch (e) {
    alert('示例加载失败：' + e.message)
    circuit.reset()
    return
  }
  circuit.syncIdCounters()
  updateCPUAndROMRefs()
  simulation.simulate()
  resetHistory()
  dialogs.close('examples')
  showToast('已加载示例：' + example.name)
}

// ==================== 文件操作 ====================
function newCircuit() {
  if (!confirm('确定要新建电路吗？当前进度将丢失。')) return
  circuit.reset()
  autosave.clear()
  updateCPUAndROMRefs()
  simulation.simulate()
  resetHistory()
}

function saveCircuit() {
  const snap = history.current() || snapshotCircuit(circuit)
  const ids = collectCustomTypeIds(circuit.components.value, isBuiltinType)
  const meta = {
    app: 'DLOW-CircuitSimulator',
    savedAt: Date.now(),
    viewport: { x: circuit.viewport.x, y: circuit.viewport.y, zoom: circuit.viewport.zoom }
  }
  if (ids.length) meta.customDefs = serializeCustomDefsCompat(ids)
  downloadBlob(buildSaveString(snap, meta), 'circuit.json', 'application/json')
}

async function loadCircuit() {
  const file = await pickFile('.json,application/json')
  if (!file) return
  try {
    const text = await readFileAsText(file)
    const result = loadCircuitData(text)
    if (!result.ok) {
      alert('无效的电路文件：' + result.errors.join('；'))
      return
    }
    reportLoad(result, `已导入 ${file.name}`)
  } catch (err) {
    alert('导入失败：' + err.message)
  }
}

// ==================== 视图 / 仿真 ====================
const hasSelection = computed(() => circuit.selection.components.length > 0)

function toggleSimulation() {
  if (simulation.isSimulating.value) simulation.stopSimulation()
  else simulation.startSimulation()
}

function zoomIn() {
  circuit.viewport.zoom = Math.min(3, circuit.viewport.zoom * 1.2)
}

function zoomOut() {
  circuit.viewport.zoom = Math.max(0.3, circuit.viewport.zoom / 1.2)
}

function onComponentAdded() {
  updateCPUAndROMRefs()
  simulation.simulate()
  saveState()
}

function onPackageCreate({ name, components, wires }) {
  createCustomComponent(name, components, wires)
  refreshCustomCategory()
  dialogs.close('package')
  circuit.clearSelection()
}

function generateFromExpression(expr) {
  generateCircuitFromExpression(expr, circuit)
  circuit.syncIdCounters()
  simulation.simulate()
  saveState()
}

/** 汇编结果写入 ROM（写入长度以 ROM 容量为准，不改动 ROM 以外的数据） */
function loadToROM(machineCode, romComp) {
  const mem = romData(romComp)
  if (!mem || !mem.length) return
  mem.fill(0)
  for (let i = 0; i < machineCode.length && i < mem.length; i++) mem[i] = machineCode[i]
  // 新程序从地址 0 开始：复位绑定到该 ROM 的 CPU/执行器（保留断点）
  const comps = circuit.components.value
  for (const c of comps) {
    if (CPU_TYPES.includes(c.type) && findAssociatedROM(comps, c) === romComp) simulation.resetCPU(c)
  }
  commitChange()
}

// ==================== CPU / 指令执行器调试 ====================
const cpuComponentId = ref(null)
const execComponentId = ref(null)
const uartComponentId = ref(null)
const changedRegisters = ref([])
let changedTimer = null

// 按 id 查找，撤销/重做替换对象后依然指向正确的元件
const cpuComponent = computed(() => circuit.components.value.find(c => c.id === cpuComponentId.value) || null)
const execComponent = computed(() => circuit.components.value.find(c => c.id === execComponentId.value) || null)
const uartComponent = computed(() => circuit.components.value.find(c => c.id === uartComponentId.value && c.type === 'UART') || null)

/**
 * 调试面板用的状态快照：引擎直接修改原始对象（不触发响应式），
 * 这里依赖 simVersion，每次仿真后生成新快照让面板刷新。旧存档状态先迁移为新版。
 */
function cpuSnapshot(comp) {
  void simulation.simVersion.value
  if (!comp || !comp.state) return null
  const raw = toRaw(comp)
  const s = ensureCpuState(raw)
  return { ...s, regs: [...s.regs], flags: { ...s.flags }, ram: [...s.ram], breakpoints: [...(s.breakpoints || [])] }
}
const cpuView = computed(() => cpuSnapshot(cpuComponent.value))
const execView = computed(() => cpuSnapshot(execComponent.value))
const cpuLastStep = computed(() => { void simulation.simVersion.value; return (cpuComponent.value && toRaw(cpuComponent.value).lastStep) || null })
const execLastStep = computed(() => { void simulation.simVersion.value; return (execComponent.value && toRaw(execComponent.value).lastStep) || null })

/** CPU 对应的 UART：props.cpuId 指向它，或未指定归属（挂在所有 CPU 上） */
function uartFor(cpu) {
  if (!cpu) return null
  return circuit.components.value.find(c => c.type === 'UART' && (!c.props || !c.props.cpuId || c.props.cpuId === cpu.id)) || null
}

function openUartTerminal(comp) {
  if (comp && comp.type === 'UART') uartComponentId.value = comp.id
}

function romInfo(comp) {
  const rom = comp ? findAssociatedROM(circuit.components.value, comp) : null
  const data = romData(rom)
  return {
    data: Array.isArray(data) ? data : Array.from(data),
    sourceMap: (rom && rom.sourceMap) || {},
    symbols: (rom && rom.symbols) || {}
  }
}
const cpuRom = computed(() => romInfo(cpuComponent.value))
const execRom = computed(() => romInfo(execComponent.value))
const execOutputReg = computed(() => {
  const sel = execComponent.value && execComponent.value.props && execComponent.value.props.showReg
  const n = parseInt(String(sel || 'R0').replace(/\D/g, ''), 10)
  return Number.isInteger(n) ? n : 0
})

/** 电路变化后刷新调试目标：原目标仍存在则保留，否则取第一个 */
function updateCPUAndROMRefs() {
  const comps = circuit.components.value
  if (!comps.some(c => c.id === cpuComponentId.value)) {
    const cpu = comps.find(c => c.type === 'CPU')
    cpuComponentId.value = cpu ? cpu.id : null
  }
  if (!comps.some(c => c.id === execComponentId.value)) {
    const ex = comps.find(c => c.type === 'INSTRUCTION_EXECUTOR')
    execComponentId.value = ex ? ex.id : null
  }
}

function openCpuDebugger(comp) {
  if (comp) cpuComponentId.value = comp.id
  dialogs.togglePanel('cpuDebugger', true)
}

function openExecDebugger(comp) {
  if (comp) execComponentId.value = comp.id
  dialogs.togglePanel('execDebugger', true)
}

function toggleCpuDebugger() {
  if (!dialogs.panels.cpuDebugger) updateCPUAndROMRefs()
  if (!dialogs.panels.cpuDebugger && !cpuComponent.value) {
    showToast('电路中没有 CPU 元件', { warn: true })
    return
  }
  dialogs.togglePanel('cpuDebugger')
}

function flashChanged(list) {
  changedRegisters.value = list
  clearTimeout(changedTimer)
  changedTimer = setTimeout(() => { changedRegisters.value = [] }, 500)
}

function debugStep(comp) { flashChanged(cpuDebug.step(comp)) }
function debugStepOver(comp) { flashChanged(cpuDebug.stepOver(comp)) }
function debugRunTo(comp, addr) {
  const reason = cpuDebug.runTo(comp, addr)
  if (reason === 'max') showToast('已执行 10000 条指令仍未到达目标地址', { warn: true })
}
function debugRun(comp) { cpuDebug.run(comp) }
function debugPause(comp) { cpuDebug.pause(comp) }
function debugReset(comp) {
  cpuDebug.reset(comp)
  flashChanged([])
}
function debugSetBreakpoints(comp, list) {
  cpuDebug.setBreakpoints(comp, list)
  saveState()
}

// ==================== 命令控制台 ====================
const { handleCommand } = useCommands({ circuit, simulation, saveState, getDef: getComponentDef })

// ==================== 生命周期 ====================
// 仿真运行时的状态变化（拨动开关、计数器等）不经过 saveState，定时检查内容是否变化再写入
let runtimeChanged = false
const simVersionSource = () => (simulation.simVersion ? simulation.simVersion.value : simulation.tickCount.value)
watch(simVersionSource, () => { runtimeChanged = true })
let autosaveInterval = null

function onBeforeUnload() {
  autosave.flushOnExit()
}

onMounted(() => {
  window.addEventListener('beforeunload', onBeforeUnload)
  if (!restoreAutosave()) {
    resetHistory()
    autosave.markClean(history.current())
  }
  autosaveInterval = setInterval(() => {
    if (autosave.dirty.value) {
      autosave.flush()
    } else if (runtimeChanged) {
      runtimeChanged = false
      autosave.flushOnExit()
    }
  }, 30000)
})

onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', onBeforeUnload)
  clearInterval(autosaveInterval)
  clearTimeout(toastTimer)
  clearTimeout(changedTimer)
  autosave.dispose()
})
</script>

<style scoped>
.app {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
}

.main-container {
  flex: 1;
  display: flex;
  overflow: hidden;
}

.canvas-with-panels {
  flex: 1;
  display: flex;
  position: relative;
  overflow: hidden;
}

.app-toast {
  position: fixed;
  bottom: 28px;
  left: 50%;
  transform: translateX(-50%);
  max-width: min(720px, 90vw);
  background: #1a2e2a;
  border: 1px solid #2a4a3a;
  color: #4ec9b0;
  font-size: 13px;
  line-height: 1.5;
  padding: 10px 20px;
  border-radius: 6px;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4);
  z-index: 2000;
  pointer-events: none;
}

.app-toast.warn {
  background: #3a2a1a;
  border-color: #5a4a2a;
  color: #f0b060;
}

.toast-fade-enter-active,
.toast-fade-leave-active {
  transition: opacity 0.25s ease, transform 0.25s ease;
}

.toast-fade-enter-from,
.toast-fade-leave-to {
  opacity: 0;
  transform: translateX(-50%) translateY(10px);
}
</style>
