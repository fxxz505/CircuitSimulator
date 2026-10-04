<template>
  <div class="uart-term" :style="panelStyle" role="dialog" aria-label="UART 串口终端">
    <div class="term-header" @mousedown="startDrag">
      <h3>UART 终端 <span class="comp-id">[{{ component.id }}] 端口 0x{{ hex(basePort) }}</span></h3>
      <button class="close-btn" title="关闭" @click="$emit('close')">×</button>
    </div>
    <pre ref="screenRef" class="term-screen" tabindex="0" @keydown="onKey">{{ text }}<span class="cursor">▌</span></pre>
    <div class="term-status">
      <span>已发送 {{ stats.sent }} · 已接收 {{ stats.received }} · RX FIFO {{ stats.rxPending }}</span>
      <span v-if="stats.frameError" class="err">帧错误</span>
      <span v-if="stats.overrun" class="err">溢出</span>
    </div>
    <form class="term-input" @submit.prevent="sendLine">
      <input v-model="line" placeholder="输入文本，回车发送到 RX（附加 \n）" aria-label="发送到 UART 的文本" />
      <button type="submit">发送</button>
      <button type="button" title="清空终端显示" @click="clearScreen">清屏</button>
    </form>
  </div>
</template>

<script setup>
// UART 终端：显示 comp.terminal（UART 发送出的字符），键入的字符通过 uartReceiveByte 放入 RX FIFO
import { ref, computed, watch, nextTick, onUnmounted } from 'vue'
import { uartReceiveByte, getBasePort } from '../sim/peripherals.js'

const props = defineProps({
  component: { type: Object, required: true },
  // 仿真版本号：引擎直接修改原始对象，用它触发刷新
  version: { type: Number, default: 0 }
})
const emit = defineEmits(['close', 'input'])

const line = ref('')
const screenRef = ref(null)

const text = computed(() => { void props.version; return props.component.terminal || '' })
const basePort = computed(() => { void props.version; return getBasePort(props.component, 0xA0) })
const stats = computed(() => {
  void props.version
  const s = props.component.state || {}
  return {
    sent: s.sent || 0,
    received: s.received || 0,
    rxPending: Array.isArray(s.rxFifo) ? s.rxFifo.length : 0,
    frameError: !!s.frameError,
    overrun: !!s.overrun
  }
})

function hex(v) { return (v & 0xFF).toString(16).toUpperCase().padStart(2, '0') }

function sendBytes(bytes) {
  for (const b of bytes) uartReceiveByte(props.component, b)
  emit('input', bytes)
}

function sendLine() {
  const bytes = [...line.value].map(ch => ch.charCodeAt(0) & 0xFF)
  bytes.push(10)
  sendBytes(bytes)
  line.value = ''
}

/** 终端区获得焦点时，按键直接逐字节发送 */
function onKey(e) {
  if (e.ctrlKey || e.metaKey || e.altKey) return
  let b = null
  if (e.key === 'Enter') b = 10
  else if (e.key === 'Backspace') b = 8
  else if (e.key.length === 1) b = e.key.charCodeAt(0) & 0xFF
  if (b === null) return
  e.preventDefault()
  e.stopPropagation()
  sendBytes([b])
}

function clearScreen() {
  props.component.terminal = ''
  emit('input', [])
}

watch(text, () => nextTick(() => {
  const el = screenRef.value
  if (el) el.scrollTop = el.scrollHeight
}))

// ---------- 拖动 ----------
const pos = ref({ x: 0, y: 0 })
let drag = null
const panelStyle = computed(() => ({ transform: `translate(${pos.value.x}px, ${pos.value.y}px)` }))
function startDrag(e) {
  if (e.target.closest('.close-btn')) return
  drag = { sx: e.clientX, sy: e.clientY, ox: pos.value.x, oy: pos.value.y }
  document.addEventListener('mousemove', onDrag)
  document.addEventListener('mouseup', stopDrag)
  e.preventDefault()
}
function onDrag(e) {
  if (!drag) return
  pos.value = { x: drag.ox + e.clientX - drag.sx, y: drag.oy + e.clientY - drag.sy }
}
function stopDrag() {
  drag = null
  document.removeEventListener('mousemove', onDrag)
  document.removeEventListener('mouseup', stopDrag)
}
onUnmounted(stopDrag)
</script>

<style scoped>
.uart-term {
  position: absolute;
  right: 16px;
  bottom: 16px;
  width: 420px;
  background: #1e1e1e;
  border: 1px solid #3c3c3c;
  border-radius: 8px;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.5);
  z-index: 101;
  display: flex;
  flex-direction: column;
  font-family: system-ui, -apple-system, sans-serif;
}
.term-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 8px 12px;
  background: #2a2a2a;
  border-bottom: 1px solid #3c3c3c;
  border-radius: 8px 8px 0 0;
  cursor: move;
  user-select: none;
}
.term-header h3 { margin: 0; font-size: 13px; color: #e0e0e0; font-weight: 600; }
.comp-id { font-size: 10px; color: #777; font-weight: 400; margin-left: 4px; }
.close-btn { background: none; border: none; color: #888; font-size: 18px; cursor: pointer; padding: 2px 8px; border-radius: 4px; }
.close-btn:hover { color: #fff; background: #c42b1c; }
.term-screen {
  margin: 0;
  height: 220px;
  overflow-y: auto;
  padding: 8px 10px;
  background: #0b0f0b;
  color: #6cf08a;
  font: 13px/1.35 Consolas, 'Courier New', monospace;
  white-space: pre-wrap;
  word-break: break-all;
  outline: none;
}
.term-screen:focus { box-shadow: inset 0 0 0 1px #4a9eff; }
.cursor { animation: blink 1s steps(1) infinite; color: #6cf08a; }
@keyframes blink { 50% { opacity: 0; } }
@media (prefers-reduced-motion: reduce) { .cursor { animation: none; } }
.term-status { display: flex; gap: 10px; padding: 4px 10px; font-size: 11px; color: #999; border-top: 1px solid #2d2d2d; }
.term-status .err { color: #ff6b6b; }
.term-input { display: flex; gap: 6px; padding: 8px 10px; border-top: 1px solid #2d2d2d; }
.term-input input { flex: 1; background: #2d2d2d; border: 1px solid #3c3c3c; color: #e0e0e0; border-radius: 4px; padding: 5px 8px; font: 12px Consolas, monospace; }
.term-input button { background: #0e639c; color: #fff; border: none; border-radius: 4px; padding: 5px 10px; font-size: 12px; cursor: pointer; }
.term-input button[type='button'] { background: #3c3c3c; }
.term-input button:hover { filter: brightness(1.15); }
</style>
