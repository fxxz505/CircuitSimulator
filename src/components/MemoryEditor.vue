<template>
  <BaseDialog :title="title" :width="wordBits === 4 && size <= 16 ? '460px' : '720px'" @close="emit('close')">
    <template #header-extra>
      <span class="mem-info">{{ size }} × {{ wordBits }} 位 · {{ isROM ? '只读存储器（仿真中只读）' : '随机存取存储器' }}</span>
    </template>

    <div class="mem-toolbar">
      <template v-if="pageCount > 1">
        <button type="button" class="ui-btn ui-btn-sm" :disabled="page === 0" aria-label="上一页" @click="setPage(page - 1)">‹</button>
        <label class="page-label">
          页
          <input
            class="form-input page-input"
            type="number"
            :min="1"
            :max="pageCount"
            :value="page + 1"
            aria-label="页码"
            @change="setPage(+$event.target.value - 1)"
          />
          / {{ pageCount }}
        </label>
        <button type="button" class="ui-btn ui-btn-sm" :disabled="page >= pageCount - 1" aria-label="下一页" @click="setPage(page + 1)">›</button>
        <label class="goto-label">
          跳转地址
          <input
            v-model="gotoText"
            class="form-input mono goto-input"
            type="text"
            placeholder="如 7F00"
            aria-label="跳转到地址（十六进制）"
            @keydown.enter.prevent="gotoAddr"
          />
        </label>
        <button type="button" class="ui-btn ui-btn-sm" @click="gotoAddr">跳转</button>
      </template>
      <span class="spacer"></span>
      <span class="mem-stat">非零单元：{{ nonZeroCount }}</span>
    </div>

    <div class="hex-grid mono" :style="{ '--cols': cols }" role="grid" :aria-label="title">
      <div class="hex-head" role="row">
        <span class="addr" role="columnheader">地址</span>
        <span v-for="c in cols" :key="'h' + c" class="cell-head" role="columnheader">{{ (c - 1).toString(16).toUpperCase() }}</span>
        <span v-if="wordBits === 8" class="ascii-head" role="columnheader">ASCII</span>
      </div>
      <div v-for="row in rows" :key="row.base" class="hex-row" role="row">
        <span class="addr">{{ fmtAddr(row.base) }}</span>
        <input
          v-for="cell in row.cells"
          :key="cell.addr"
          class="cell"
          :class="{ nz: cell.value !== 0 }"
          type="text"
          :value="fmtHex(cell.value)"
          :maxlength="hexDigits"
          :aria-label="`地址 ${fmtAddr(cell.addr)}`"
          spellcheck="false"
          @focus="$event.target.select()"
          @change="onCellInput(cell.addr, $event)"
        />
        <span v-if="wordBits === 8" class="ascii">{{ row.ascii }}</span>
      </div>
    </div>

    <p v-if="message" class="mem-message" :class="{ error: messageIsError }" role="status">{{ message }}</p>

    <template #footer>
      <button type="button" class="ui-btn" @click="importFile">导入 .bin/.hex</button>
      <button type="button" class="ui-btn" @click="exportBin">导出 .bin</button>
      <button type="button" class="ui-btn" @click="exportHex">导出 .hex</button>
      <span class="spacer"></span>
      <button type="button" class="ui-btn" @click="fillSequential">顺序填充</button>
      <button type="button" class="ui-btn ui-btn-warning" @click="clearAll">清空</button>
      <button type="button" class="ui-btn ui-btn-primary" @click="emit('close')">关闭</button>
    </template>
  </BaseDialog>
</template>

<script setup>
import { ref, computed } from 'vue'
import BaseDialog from './BaseDialog.vue'
import { parseHexFile, loadIntoMemory, toIntelHex } from '../utils/memoryFile'
import { downloadBlob, pickFile, readFileAsBytes, readFileAsText } from '../utils/download'

const props = defineProps({
  component: { type: Object, required: true }
})
const emit = defineEmits(['close', 'change'])

/** 每种存储器的容量/位宽；未列出的类型按 state 推断 */
const MEMORY_SPECS = {
  ROM164: { size: 16, bits: 4, rom: true, name: 'ROM 16×4' },
  RAM164: { size: 16, bits: 4, rom: false, name: 'RAM 16×4' },
  ROM256: { size: 256, bits: 8, rom: true, name: 'ROM 256×8' },
  EXT_RAM: { size: 256, bits: 8, rom: false, name: '外部 RAM 256×8' },
  ROM32K: { size: 32768, bits: 8, rom: true, name: 'ROM 32K×8' },
  SRAM32K: { size: 32768, bits: 8, rom: false, name: 'SRAM 32K×8' }
}

const PAGE_SIZE = 256 // 每页 256 个单元（16 行 × 16 列），32K 共 128 页，避免一次渲染 32768 个节点

const page = ref(0)
const gotoText = ref('')
const message = ref('')
const messageIsError = ref(false)
// 存储器可能是 markRaw 的 TypedArray（非响应式），用版本号强制刷新视图
const version = ref(0)

const spec = computed(() => MEMORY_SPECS[props.component.type] || null)

/** 实际的存储数组（数组 / TypedArray / state.memory） */
function memory() {
  const st = props.component.state
  if (!st) return null
  if (Array.isArray(st) || ArrayBuffer.isView(st)) return st
  if (st.memory && (Array.isArray(st.memory) || ArrayBuffer.isView(st.memory))) return st.memory
  return null
}

const size = computed(() => {
  void version.value
  const mem = memory()
  return spec.value ? Math.min(spec.value.size, mem ? mem.length : spec.value.size) : (mem ? mem.length : 0)
})
const wordBits = computed(() => (spec.value ? spec.value.bits : 8))
const mask = computed(() => (wordBits.value === 4 ? 0xF : 0xFF))
const hexDigits = computed(() => (wordBits.value === 4 ? 1 : 2))
const isROM = computed(() => (spec.value ? spec.value.rom : props.component.type.startsWith('ROM')))
const cols = computed(() => (size.value <= 16 ? Math.max(1, size.value) : 16))
const pageCount = computed(() => Math.max(1, Math.ceil(size.value / PAGE_SIZE)))
const addrDigits = computed(() => Math.max(1, (size.value - 1).toString(16).length))

const title = computed(() => {
  const name = spec.value ? spec.value.name : props.component.type
  const label = props.component.label ? `「${props.component.label}」` : ''
  return `${name} 数据编辑器${label}`
})

const rows = computed(() => {
  void version.value
  const mem = memory()
  if (!mem) return []
  const start = page.value * PAGE_SIZE
  const end = Math.min(size.value, start + PAGE_SIZE)
  const out = []
  for (let base = start; base < end; base += cols.value) {
    const cells = []
    let ascii = ''
    for (let a = base; a < Math.min(base + cols.value, end); a++) {
      const v = (mem[a] || 0) & mask.value
      cells.push({ addr: a, value: v })
      ascii += v >= 0x20 && v < 0x7F ? String.fromCharCode(v) : '.'
    }
    out.push({ base, cells, ascii })
  }
  return out
})

const nonZeroCount = computed(() => {
  void version.value
  const mem = memory()
  if (!mem) return 0
  let n = 0
  for (let i = 0; i < size.value; i++) if (mem[i]) n++
  return n
})

function fmtAddr(a) {
  return a.toString(16).toUpperCase().padStart(addrDigits.value, '0')
}

function fmtHex(v) {
  return (v & mask.value).toString(16).toUpperCase().padStart(hexDigits.value, '0')
}

function setPage(p) {
  if (!Number.isFinite(p)) return
  page.value = Math.max(0, Math.min(pageCount.value - 1, Math.floor(p)))
}

function notify(msg, isError = false) {
  message.value = msg
  messageIsError.value = isError
}

function gotoAddr() {
  const a = parseInt(gotoText.value.replace(/^0x/i, ''), 16)
  if (Number.isNaN(a) || a < 0 || a >= size.value) {
    notify(`地址超出范围（0–${fmtAddr(size.value - 1)}）`, true)
    return
  }
  setPage(Math.floor(a / PAGE_SIZE))
  notify('')
}

function changed() {
  version.value++
  emit('change', props.component)
}

function onCellInput(addr, event) {
  const mem = memory()
  if (!mem) return
  const num = parseInt(event.target.value.trim(), 16)
  if (!Number.isNaN(num)) {
    const v = Math.max(0, Math.min(mask.value, num))
    if (mem[addr] !== v) {
      mem[addr] = v
      changed()
    }
  }
  event.target.value = fmtHex(mem[addr] || 0)
}

function fillSequential() {
  const mem = memory()
  if (!mem) return
  for (let i = 0; i < size.value; i++) mem[i] = i & mask.value
  changed()
}

function clearAll() {
  const mem = memory()
  if (!mem) return
  if (size.value > 256 && !confirm(`确定清空全部 ${size.value} 个单元吗？`)) return
  for (let i = 0; i < size.value; i++) mem[i] = 0
  changed()
}

async function importFile() {
  const file = await pickFile('.bin,.hex,.ihx,.txt')
  if (!file) return
  const mem = memory()
  if (!mem) return
  try {
    let result
    let errors = []
    if (/\.bin$/i.test(file.name)) {
      const bytes = await readFileAsBytes(file)
      result = loadIntoMemory(mem, bytes, { mask: mask.value, clear: true })
    } else {
      const parsed = parseHexFile(await readFileAsText(file))
      errors = parsed.errors
      result = loadIntoMemory(mem, parsed.bytes, { mask: mask.value, clear: true })
    }
    changed()
    let msg = `已从 ${file.name} 导入 ${result.written} 个单元`
    if (result.skipped) msg += `，${result.skipped} 个超出容量已忽略`
    if (errors.length) msg += `；${errors.length} 处格式问题（${errors[0]}${errors.length > 1 ? ' 等' : ''}）`
    notify(msg, errors.length > 0)
  } catch (e) {
    notify('导入失败：' + e.message, true)
  }
}

function baseName() {
  return (props.component.label || props.component.type || 'memory').replace(/[<>:"/\\|?*\s]/g, '_')
}

function exportBin() {
  const mem = memory()
  if (!mem) return
  const bytes = new Uint8Array(size.value)
  for (let i = 0; i < size.value; i++) bytes[i] = (mem[i] || 0) & mask.value
  downloadBlob(bytes, `${baseName()}.bin`, 'application/octet-stream')
}

function exportHex() {
  const mem = memory()
  if (!mem) return
  const arr = Array.from({ length: size.value }, (_, i) => (mem[i] || 0) & mask.value)
  downloadBlob(toIntelHex(arr), `${baseName()}.hex`, 'text/plain')
}
</script>

<style scoped>
.mem-info {
  color: #888;
  font-size: 12px;
}

.mem-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
  font-size: 12px;
  color: #aaa;
  flex-wrap: wrap;
}

.page-label,
.goto-label {
  display: flex;
  align-items: center;
  gap: 4px;
}

.page-input {
  width: 64px;
  flex: none;
}

.goto-input {
  width: 80px;
  flex: none;
}

.spacer {
  flex: 1;
}

.hex-grid {
  font-size: 12px;
  user-select: text;
}

.hex-head,
.hex-row {
  display: grid;
  grid-template-columns: 60px repeat(var(--cols), minmax(26px, 1fr)) auto;
  align-items: center;
  gap: 2px;
}

.hex-head {
  position: sticky;
  top: -16px;
  background: #333;
  color: #888;
  padding: 4px 6px;
  border-radius: 4px 4px 0 0;
  font-weight: bold;
  z-index: 1;
}

.hex-row {
  padding: 1px 6px;
  border-bottom: 1px solid #2d2d2d;
}

.hex-row:hover {
  background: #2d2d2d;
}

.addr {
  color: #888;
}

.cell-head {
  text-align: center;
}

.cell {
  width: 100%;
  background: transparent;
  border: 1px solid transparent;
  color: #777;
  font: inherit;
  text-align: center;
  padding: 2px 0;
  border-radius: 3px;
}

.cell.nz {
  color: #ff6b6b;
}

.cell:hover {
  border-color: #3c3c3c;
}

.cell:focus {
  outline: none;
  border-color: #0078d4;
  background: #1e1e1e;
  color: #fff;
}

.ascii,
.ascii-head {
  padding-left: 10px;
  color: #dcdcaa;
  white-space: pre;
}

.mem-message {
  margin-top: 10px;
  font-size: 12px;
  color: #4ec9b0;
}

.mem-message.error {
  color: #ffb86c;
}
</style>
