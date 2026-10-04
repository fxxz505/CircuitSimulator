<template>
  <div class="cpu-dbg-panel" ref="panelRef" :style="panelStyle">
    <div class="panel-header" @mousedown="startDrag">
      <h3>{{ title }} <span class="comp-id" v-if="componentId">[{{ componentId }}]</span></h3>
      <button class="close-btn" @click="$emit('close')">×</button>
    </div>
    <div class="panel-body">
      <div class="status-row">
        <div class="status-ind" :class="{ running: view.running && !view.halted, halted: view.halted }">
          {{ statusText }}
        </div>
        <div class="cycle-ind">
          <span class="cycle-lbl">周期</span>
          <span class="cycle-val">{{ view.cycles }}</span>
        </div>
        <div class="cycle-ind" :class="{ ieon: view.ie }" title="中断使能 IE">
          <span class="cycle-lbl">IE</span>
          <span class="cycle-val">{{ view.ie ? 1 : 0 }}</span>
        </div>
      </div>
      <div v-if="view.error" class="err-box">{{ view.error }}</div>

      <div class="reg-section">
        <div class="sec-title">寄存器</div>
        <div class="reg-grid">
          <div v-for="(val, i) in view.regs" :key="i" class="reg-item" :class="{ out: outputReg === i }">
            <span class="reg-n">{{ regName(i) }}</span>
            <span class="reg-h" :class="{ ch: isChanged(i) }">0x{{ formatHex2(val) }}</span>
            <span class="reg-d">{{ val }}</span>
            <span class="reg-b">{{ formatBin8(val) }}</span>
          </div>
        </div>
      </div>

      <div class="flag-pc-section">
        <div class="flags-wrap">
          <div class="sec-title">标志</div>
          <div class="flags">
            <div v-for="f in flagDefs" :key="f.k" class="f" :class="{ on: view.flags[f.k] }" :title="f.title">
              <span class="fn">{{ f.k }}</span><span class="fd">{{ f.d }}</span>
            </div>
            <div class="f halt" :class="{ on: view.halted }"><span class="fn">H</span><span class="fd">停</span></div>
          </div>
        </div>
        <div class="pcir-wrap">
          <div class="sec-title">PC/IR</div>
          <div class="pcir">
            <div class="pc"><span class="l">PC</span><span class="v">0x{{ formatHex2(view.pc) }}</span></div>
            <div class="ir"><span class="l">IR</span><span class="v">0x{{ formatHex4(view.ir) }}</span></div>
          </div>
        </div>
      </div>

      <div class="asm-section">
        <div class="asm-box" title="下一条将执行的指令">
          <span class="asm-lbl">下一条</span> {{ nextAsm }}
          <span v-if="nextSrcLine" class="asm-src">（源码第 {{ nextSrcLine }} 行）</span>
        </div>
      </div>

      <div class="ctrl-section">
        <button class="ctrl-btn run" @click="$emit('run')" :disabled="(view.running && !view.halted) || !!view.error" title="连续运行（遇断点停止）">
          <span class="ico">▶</span><span class="txt">运行</span>
        </button>
        <button class="ctrl-btn step" @click="$emit('step')" :disabled="!!view.error" title="单步执行一条指令">
          <span class="ico">⏭</span><span class="txt">单步</span>
        </button>
        <button class="ctrl-btn step" @click="$emit('step-over')" :disabled="!!view.error" title="单步跳过（CALL 整体执行）">
          <span class="ico">↷</span><span class="txt">跳过</span>
        </button>
        <button class="ctrl-btn cursor" @click="runToCursor" :disabled="cursorAddr === null || !!view.error" title="运行到选中的地址">
          <span class="ico">⇥</span><span class="txt">到光标</span>
        </button>
        <button class="ctrl-btn pause" @click="$emit('pause')" :disabled="!view.running">
          <span class="ico">⏸</span><span class="txt">暂停</span>
        </button>
        <button class="ctrl-btn reset" @click="$emit('reset')">
          <span class="ico">⏹</span><span class="txt">复位</span>
        </button>
        <button v-if="hasUart" class="ctrl-btn step" @click="$emit('open-terminal')" title="打开 UART 串口终端">
          <span class="ico">⌨</span><span class="txt">终端</span>
        </button>
      </div>

      <div class="io-section" v-if="ioLog.length > 0">
        <div class="sec-title">最近 I/O</div>
        <div class="io-list">
          <div v-for="(e, i) in ioLog" :key="i" class="io-item">
            <span class="p-n">0x{{ formatHex2(e.port) }}</span>
            <span class="p-d">{{ e.dir }}</span>
            <span class="p-v">0x{{ formatHex2(e.value) }}</span>
          </div>
        </div>
      </div>

      <div class="tabs">
        <button class="mo-btn" :class="{ act: tab === 'rom' }" @click="tab = 'rom'">程序</button>
        <button class="mo-btn" :class="{ act: tab === 'stack' }" @click="tab = 'stack'">栈 ({{ stack.length }})</button>
        <button class="mo-btn" :class="{ act: tab === 'ram' }" @click="tab = 'ram'">数据 RAM</button>
        <span class="tab-spacer"></span>
        <template v-if="tab === 'rom'">
          <button class="mo-btn" :class="{ act: memViewMode === 'asm' }" @click="memViewMode = 'asm'">ASM</button>
          <button class="mo-btn" :class="{ act: memViewMode === 'hex' }" @click="memViewMode = 'hex'">HEX</button>
        </template>
      </div>

      <div v-if="tab === 'rom'" class="mem-view" ref="memoryViewRef">
        <div class="bp-hint">点击 ○ 切换断点；点击行选为"光标"</div>
        <div v-for="row in memLines" :key="row.addr"
             class="ml"
             :class="{ cur: row.addr === view.pc, bp: bpList.includes(row.addr), sel: row.addr === cursorAddr }"
             @click="cursorAddr = row.addr">
          <span class="bp-dot" @click.stop="toggleBP(row.addr)">{{ bpList.includes(row.addr) ? '●' : '○' }}</span>
          <span class="ml-a">{{ formatHex2(row.addr) }}</span>
          <span v-if="row.label" class="ml-l">{{ row.label }}:</span>
          <template v-if="memViewMode === 'hex'">
            <span class="ml-h">0x{{ formatHex4(row.word) }}</span>
          </template>
          <template v-else>
            <span class="ml-asm">{{ row.asm }}</span>
            <span v-if="row.line" class="ml-ln">L{{ row.line }}</span>
          </template>
        </div>
      </div>

      <div v-else-if="tab === 'stack'" class="mem-view">
        <div class="ml"><span class="ml-a">SP</span><span class="ml-h">0x{{ formatHex2(view.regs[7]) }}</span></div>
        <div v-if="stack.length === 0" class="empty">栈为空</div>
        <div v-for="item in stack" :key="item.addr" class="ml" :class="{ top: item.addr === ((view.regs[7] + 1) & 0xFF) }">
          <span class="ml-a">{{ formatHex2(item.addr) }}</span>
          <span class="ml-h">0x{{ formatHex2(item.value) }}</span>
          <span class="ml-asm">{{ item.value }}{{ item.addr === ((view.regs[7] + 1) & 0xFF) ? '  ← 栈顶' : '' }}</span>
        </div>
      </div>

      <div v-else class="mem-view ram-grid">
        <div class="ram-row head">
          <span class="ram-a"></span>
          <span v-for="c in 16" :key="c" class="ram-c">{{ (c - 1).toString(16).toUpperCase() }}</span>
        </div>
        <div v-for="r in 16" :key="r" class="ram-row">
          <span class="ram-a">{{ formatHex2((r - 1) * 16) }}</span>
          <span v-for="c in 16" :key="c" class="ram-c"
                :class="{ nz: view.ram[(r - 1) * 16 + c - 1], stk: (r - 1) * 16 + c - 1 > view.regs[7], sp: (r - 1) * 16 + c - 1 === view.regs[7] }"
                :title="'0x' + formatHex2((r - 1) * 16 + c - 1) + ' = ' + view.ram[(r - 1) * 16 + c - 1]">
            {{ formatHex2(view.ram[(r - 1) * 16 + c - 1]) }}
          </span>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, ref, onUnmounted, watch, nextTick } from 'vue'
import { disassemble, REGISTER_NAMES } from '../sim/isa.js'
import { isLegacyCpuState, migrateCpuState, stackView } from '../sim/cpu.js'

const props = defineProps({
  cpuState: { type: Object, required: true },
  romData: { type: Array, default: () => [] },
  // ROM 上的源码映射 { addr: line } 与符号表 { name: addr }（由 InstructionEditor 写入 rom.sourceMap / rom.symbols）
  sourceMap: { type: Object, default: () => ({}) },
  symbols: { type: Object, default: () => ({}) },
  // 最近一次 cpuStep 结果（comp.lastStep），用于 I/O 日志
  lastStep: { type: Object, default: null },
  changedRegs: { type: Array, default: () => [] },
  componentId: { type: String, default: '' },
  title: { type: String, default: 'CPU 调试器' },
  // 被输出到引脚的寄存器下标（INSTRUCTION_EXECUTOR 用），-1 表示无
  outputReg: { type: Number, default: -1 },
  initialX: { type: Number, default: 0 },
  // 电路中有 UART 时显示"终端"按钮（emit open-terminal）
  hasUart: { type: Boolean, default: false }
})

// 事件：
//   run / step / step-over / pause / reset / close
//   run-to(addr)                         运行到光标
//   toggle-breakpoint(addr, enabled)     兼容旧 App
//   update:breakpoints(newArray)         新：App 应写入 cpuComponent.state.breakpoints 并保存
//   open-terminal                        打开 UART 终端
const emit = defineEmits(['close', 'run', 'step', 'step-over', 'run-to', 'pause', 'reset', 'toggle-breakpoint', 'update:breakpoints', 'open-terminal'])

const panelRef = ref(null)
const memoryViewRef = ref(null)
const dragPos = ref({ x: props.initialX, y: 0 })
const isDragging = ref(false)
const dragStartPos = ref({ x: 0, y: 0 })
const dragStartOffset = ref({ x: 0, y: 0 })
const memViewMode = ref('asm')
const tab = ref('rom')
const cursorAddr = ref(null)
const ioLog = ref([])

const flagDefs = [
  { k: 'Z', d: '零', title: '零标志' },
  { k: 'C', d: '进', title: '进位（减法时 = 无借位）' },
  { k: 'N', d: '负', title: '负标志（bit7）' },
  { k: 'V', d: '溢', title: '有符号溢出' }
]

// 状态统一为新版（src/sim/cpu.js）；旧存档状态由引擎在首次仿真时迁移，这里仅做防御性转换（不修改原对象）
const curState = computed(() => (isLegacyCpuState(props.cpuState) ? migrateCpuState(props.cpuState) : props.cpuState))

const view = computed(() => {
  const s = curState.value
  return {
    regs: s.regs, pc: s.pc & 0xFF, ir: s.ir || 0, flags: s.flags, halted: !!s.halted, running: !!s.running,
    ie: !!s.ie, cycles: s.cycles || 0, ram: s.ram || new Array(256).fill(0), error: s.error, breakpoints: s.breakpoints || []
  }
})

const statusText = computed(() => {
  if (view.value.error) return '错误停机'
  if (view.value.halted) return view.value.ie ? '停机（等待中断）' : '已停机'
  return view.value.running ? '运行中' : '已暂停'
})

// 断点：本地副本，与 cpuState.breakpoints 同步；变化通过 emit 交给 App 持久化
const bpList = ref([...(view.value.breakpoints || [])])
watch(() => (props.cpuState?.breakpoints || []).join(','), () => {
  bpList.value = [...(props.cpuState?.breakpoints || [])]
})

function toggleBP(addr) {
  const list = [...bpList.value]
  const idx = list.indexOf(addr)
  const enabled = idx === -1
  if (enabled) list.push(addr); else list.splice(idx, 1)
  list.sort((a, b) => a - b)
  bpList.value = list
  emit('toggle-breakpoint', addr, enabled)
  emit('update:breakpoints', list)
}

function runToCursor() {
  if (cursorAddr.value !== null) emit('run-to', cursorAddr.value)
}

// 寄存器变化高亮（内部比较快照；也兼容 App 传入的 changedRegs 名称）
const prevRegs = ref([])
const changedIdx = ref([])
watch(() => (view.value.regs || []).join(','), (nv, ov) => {
  const cur = nv.split(',').map(Number)
  const old = (ov || '').split(',').map(Number)
  changedIdx.value = cur.map((v, i) => (ov && v !== old[i] ? i : -1)).filter(i => i >= 0)
  prevRegs.value = cur
})
function isChanged(i) {
  return changedIdx.value.includes(i) || props.changedRegs.includes(REGISTER_NAMES[i])
}
function regName(i) { return i === 7 ? 'R7/SP' : REGISTER_NAMES[i] }

// I/O 日志
watch(() => props.lastStep, (st) => {
  if (!st) return
  const items = [
    ...(st.ioWrites || []).map(e => ({ ...e, dir: '→' })),
    ...(st.ioReads || []).map(e => ({ ...e, dir: '←' }))
  ]
  if (items.length) ioLog.value = [...items, ...ioLog.value].slice(0, 12)
})

const addrSymbols = computed(() => {
  const m = {}
  for (const [name, a] of Object.entries(props.symbols || {})) {
    if (Number.isInteger(a) && a >= 0 && a < 256 && m[a] === undefined && (props.sourceMap || {})[a] !== undefined) m[a] = name
  }
  return m
})

const memLines = computed(() => {
  const data = props.romData || []
  const max = Math.min(Math.max(data.length, 1), 256)
  const sm = props.sourceMap || {}
  const lines = []
  for (let i = 0; i < max; i++) {
    const word = data[i] || 0
    lines.push({ addr: i, word, asm: disassemble(word, { symbols: addrSymbols.value }), label: addrSymbols.value[i], line: sm[i] })
  }
  return lines
})

const nextAsm = computed(() => disassemble((props.romData || [])[view.value.pc] || 0, { symbols: addrSymbols.value }))
const nextSrcLine = computed(() => (props.sourceMap || {})[view.value.pc])

const stack = computed(() => stackView(curState.value))

function formatHex2(v) { return ((v || 0) & 0xFF).toString(16).toUpperCase().padStart(2, '0') }
function formatHex4(v) { return ((v || 0) & 0xFFFF).toString(16).toUpperCase().padStart(4, '0') }
function formatBin8(v) { return ((v || 0) & 0xFF).toString(2).padStart(8, '0') }

const panelStyle = computed(() => ({
  left: `${dragPos.value.x}px`,
  top: `${dragPos.value.y}px`
}))

function startDrag(e) {
  if (e.target.closest('.close-btn')) return
  isDragging.value = true
  dragStartPos.value = { x: e.clientX, y: e.clientY }
  dragStartOffset.value = { ...dragPos.value }
  document.addEventListener('mousemove', onDrag)
  document.addEventListener('mouseup', stopDrag)
  e.preventDefault()
}

function onDrag(e) {
  if (!isDragging.value) return
  dragPos.value = {
    x: dragStartOffset.value.x + e.clientX - dragStartPos.value.x,
    y: dragStartOffset.value.y + e.clientY - dragStartPos.value.y
  }
}

function stopDrag() {
  isDragging.value = false
  document.removeEventListener('mousemove', onDrag)
  document.removeEventListener('mouseup', stopDrag)
}

onUnmounted(() => {
  document.removeEventListener('mousemove', onDrag)
  document.removeEventListener('mouseup', stopDrag)
})

function getBreakpoints() { return [...bpList.value] }
defineExpose({ getBreakpoints })

watch(() => view.value.pc, () => {
  if (tab.value !== 'rom') return
  nextTick(() => {
    if (memoryViewRef.value) {
      const cur = memoryViewRef.value.querySelector('.cur')
      if (cur) cur.scrollIntoView({ block: 'nearest' })
    }
  })
})
</script>

<style scoped>
.cpu-dbg-panel {
  position: absolute;
  background: #252526;
  border: 1px solid #3c3c3c;
  border-radius: 8px;
  width: 380px;
  display: flex;
  flex-direction: column;
  box-shadow: 0 6px 20px rgba(0,0,0,0.5);
  z-index: 100;
  max-height: 88vh;
  font-family: system-ui, -apple-system, sans-serif;
}

.panel-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 10px 14px;
  border-bottom: 1px solid #3c3c3c;
  cursor: move;
  user-select: none;
  background: #2a2a2a;
  border-radius: 8px 8px 0 0;
}
.panel-header h3 { margin: 0; color: #e0e0e0; font-size: 13px; font-weight: 600; }
.comp-id { font-size: 10px; color: #666; font-weight: 400; margin-left: 4px; }
.close-btn { background: none; border: none; color: #888; font-size: 18px; cursor: pointer; padding: 4px 8px; border-radius: 4px; transition: all 0.15s; }
.close-btn:hover { color: #fff; background: #c42b1c; }

.panel-body { padding: 12px; flex: 1; overflow-y: auto; }

.sec-title {
  color: #4a9eff;
  font-size: 10px;
  text-transform: uppercase;
  letter-spacing: 0.5px;
  margin-bottom: 6px;
  font-weight: 600;
}

.status-row {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
}
.status-ind {
  flex: 1;
  padding: 6px 12px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 700;
  text-align: center;
  background: #2d2d2d;
  color: #888;
  border: 1px solid #3c3c3c;
}
.status-ind.running {
  background: #00aa4418;
  color: #4ec9b0;
  border-color: #00aa44;
}
.status-ind.halted {
  background: #ff444418;
  color: #ff6b6b;
  border-color: #ff4444;
}
.cycle-ind {
  background: #2d2d2d;
  border: 1px solid #3c3c3c;
  border-radius: 4px;
  padding: 6px 10px;
  display: flex;
  align-items: center;
  gap: 6px;
}
.cycle-lbl {
  color: #888;
  font-size: 9px;
  font-weight: 600;
  text-transform: uppercase;
}
.cycle-val {
  color: #dcdcaa;
  font-family: monospace;
  font-size: 11px;
  font-weight: 700;
}

.reg-section { margin-bottom: 12px; }
.reg-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 5px;
}
.reg-item {
  background: #2d2d2d;
  border: 1px solid #3c3c3c;
  border-radius: 4px;
  padding: 6px 8px;
  display: flex;
  align-items: center;
  gap: 6px;
  font-family: monospace;
}
.reg-n {
  color: #4a9eff;
  font-size: 11px;
  font-weight: 800;
  min-width: 22px;
}
.reg-h {
  color: #4ec9b0;
  font-size: 11px;
}
.reg-h.ch {
  color: #dcdcaa;
}
.reg-b {
  color: #666;
  font-size: 8px;
}

.flag-pc-section {
  display: flex;
  gap: 10px;
  margin-bottom: 12px;
}
.flags-wrap, .pcir-wrap {
  flex: 1;
}
.flags {
  display: flex;
  gap: 5px;
}
.f {
  flex: 1;
  background: #2d2d2d;
  border: 1px solid #3c3c3c;
  border-radius: 4px;
  padding: 6px 4px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
}
.f.on {
  background: #4ec9b015;
  border-color: #4ec9b0;
}
.f.halt.on {
  background: #ff6b6b15;
  border-color: #ff6b6b;
}
.fn {
  color: #e0e0e0;
  font-family: monospace;
  font-size: 12px;
  font-weight: 900;
  line-height: 1;
}
.fd {
  color: #888;
  font-size: 8px;
  line-height: 1;
}
.pcir {
  background: #2d2d2d;
  border: 1px solid #3c3c3c;
  border-radius: 4px;
  padding: 6px 10px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.pcir .pc, .pcir .ir {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-family: monospace;
  font-size: 11px;
}
.pcir .l {
  color: #dcdcaa;
  font-weight: 800;
}
.pcir .v {
  color: #e0e0e0;
}

.asm-section { margin-bottom: 12px; }
.asm-box {
  background: #1e1e1e;
  border: 1px solid #3c3c3c;
  border-radius: 4px;
  padding: 8px 12px;
  color: #4ec9b0;
  font-family: monospace;
  font-size: 11px;
  text-align: center;
}

.ctrl-section {
  display: grid;
  grid-template-columns: 1fr 1fr 1fr 1fr;
  gap: 5px;
  margin-bottom: 12px;
}
.ctrl-btn {
  padding: 8px 4px;
  border: none;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
  transition: all 0.15s;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
}
.ctrl-btn:disabled { opacity: 0.4; cursor: not-allowed; }
.ctrl-btn .ico { font-size: 14px; line-height: 1; }
.ctrl-btn .txt { font-size: 9px; line-height: 1; }
.ctrl-btn.run { background: #00aa44; color: #fff; }
.ctrl-btn.run:hover:not(:disabled) { background: #00cc55; }
.ctrl-btn.step { background: #0078d4; color: #fff; }
.ctrl-btn.step:hover:not(:disabled) { background: #1a8ae8; }
.ctrl-btn.pause { background: #dcdcaa; color: #000; }
.ctrl-btn.pause:hover:not(:disabled) { background: #e0e0b0; }
.ctrl-btn.reset { background: #ff6b6b; color: #fff; }
.ctrl-btn.reset:hover:not(:disabled) { background: #ff8080; }

.io-section { margin-bottom: 12px; }
.io-list {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.io-item {
  background: #2d2d2d;
  border: 1px solid #3c3c3c;
  border-radius: 4px;
  padding: 4px 8px;
  display: flex;
  align-items: center;
  gap: 5px;
  font-family: monospace;
  font-size: 10px;
}
.p-n { color: #c586c0; }
.p-d { color: #888; }
.p-v { color: #e0e0e0; }

.mem-section { }
.mem-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 6px;
}
.mem-opt { display: flex; gap: 4px; }
.mo-btn {
  padding: 3px 10px;
  border: 1px solid #3c3c3c;
  border-radius: 4px;
  background: #2d2d2d;
  color: #888;
  font-size: 10px;
  cursor: pointer;
  font-weight: 600;
  transition: all 0.15s;
}
.mo-btn.act {
  background: #0078d4;
  color: #fff;
  border-color: #0078d4;
}
.mem-view {
  background: #1e1e1e;
  border: 1px solid #3c3c3c;
  border-radius: 4px;
  padding: 6px;
  max-height: 240px;
  overflow-y: auto;
  font-family: monospace;
  font-size: 10px;
}
.ml {
  display: flex;
  gap: 6px;
  padding: 2px 4px;
  border-radius: 3px;
  align-items: center;
  border-left: 2px solid transparent;
}
.ml.cur { background: #ffffff12; }
.ml.bp { border-left-color: #ff6b6b; }
.ml-bp {
  min-width: 14px;
  cursor: pointer;
  user-select: none;
  text-align: center;
  color: #ff6b6b;
  font-size: 9px;
}
.ml-a {
  color: #dcdcaa;
  min-width: 30px;
}
.ml-h {
  color: #888;
}
.ml-asm {
  color: #4ec9b0;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.err-box {
  background: #ff444418; border: 1px solid #ff4444; color: #ff9b9b;
  border-radius: 4px; padding: 6px 8px; font-size: 11px; margin-bottom: 10px;
}
.cycle-ind.ieon { border-color: #4ec9b0; }
.reg-d { color: #888; font-size: 9px; min-width: 20px; text-align: right; }
.reg-item.out { border-color: #c586c0; }
.asm-lbl { color: #888; font-size: 9px; margin-right: 6px; }
.asm-src { color: #888; font-size: 9px; }
.ctrl-section { grid-template-columns: repeat(6, 1fr) !important; }
.ctrl-btn.cursor { background: #6a4c93; color: #fff; }
.ctrl-btn.cursor:hover:not(:disabled) { background: #7d5cad; }
.tabs { display: flex; gap: 4px; align-items: center; margin-bottom: 6px; }
.tab-spacer { flex: 1; }
.bp-hint { color: #555; font-size: 9px; margin-bottom: 4px; }
.bp-dot { min-width: 12px; cursor: pointer; color: #ff6b6b; user-select: none; }
.ml { cursor: pointer; }
.ml.sel { outline: 1px dashed #c586c0; }
.ml.cur { background: #0078d433 !important; }
.ml.top { background: #ffffff0c; }
.ml-l { color: #c586c0; }
.ml-ln { color: #555; font-size: 9px; }
.empty { color: #555; font-style: italic; padding: 4px; }
.ram-grid { font-size: 9px; }
.ram-row { display: flex; gap: 2px; }
.ram-row.head .ram-c { color: #dcdcaa; }
.ram-a { color: #dcdcaa; min-width: 18px; }
.ram-c { min-width: 15px; text-align: center; color: #555; }
.ram-c.nz { color: #4ec9b0; }
.ram-c.stk { background: #c586c022; }
.ram-c.sp { outline: 1px solid #c586c0; }
</style>
