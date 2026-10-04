<template>
  <BaseDialog
    title="汇编程序编辑器"
    width="min(1000px, 90vw)"
    max-height="80vh"
    dialog-class="ie-dialog"
    body-class="ie-body"
    @close="close"
  >
      <div class="editor-body">
        <div class="editor-sidebar">
          <div class="sidebar-section">
            <h4>程序模板</h4>
            <select v-model="selectedTemplate" @change="loadTemplate" class="template-select">
              <option v-for="tpl in templates" :key="tpl.id" :value="tpl.id">{{ tpl.name }}</option>
            </select>
            <p class="template-desc">{{ currentTemplateDesc }}</p>
          </div>
          <div class="sidebar-section">
            <h4>指令参考</h4>
            <ul class="isa-summary">
              <li v-for="(s, i) in isaSummary" :key="i">{{ s }}</li>
            </ul>
            <div class="instruction-ref">
              <div v-for="instr in instructions" :key="instr.id" class="instr-item" :title="instr.desc + '\n标志: ' + instr.flagsText + '\n编码: ' + instr.encoding">
                <code>{{ instr.syntax }}</code>
                <span>{{ instr.desc }}</span>
              </div>
            </div>
          </div>
        </div>
        <div class="editor-main">
          <div class="editor-toolbar">
            <button class="btn btn-primary" @click="assemble">汇编</button>
            <button class="btn" @click="clear">清空</button>
            <span class="status-msg" :class="{ error: lastError }">{{ statusMessage }}</span>
          </div>
          <div class="code-editor-container">
            <div class="line-numbers" ref="lineNumbersRef">
              <div v-for="n in lineCount" :key="n" :class="{ 'err-line': errorLines.has(n) }" :title="errorText(n)">{{ n }}</div>
            </div>
            <textarea
              ref="codeTextarea"
              v-model="code"
              @input="onCodeChange"
              @keydown="handleKeydown"
              @scroll="syncScroll"
              class="code-editor"
              spellcheck="false"
              placeholder="在此输入汇编代码..."
            ></textarea>
          </div>
          <div v-if="errors.length" class="error-list">
            <div v-for="(e, i) in errors" :key="i" class="error-item" @click="gotoLine(e.line)">
              <span class="err-ln">第 {{ e.line }} 行</span>
              <span class="err-msg">{{ e.message }}</span>
            </div>
          </div>
          <div class="machine-code-output">
            <h4>机器码输出</h4>
            <div class="hex-display">
              <span v-for="(word, idx) in machineCode" :key="idx" class="hex-word" :title="'0x' + idx.toString(16).toUpperCase().padStart(2, '0') + ': ' + disassemble(word)">
                {{ formatHex(word) }}
              </span>
              <span v-if="machineCode.length === 0" class="empty-msg">等待汇编...</span>
            </div>
          </div>
        </div>
      </div>
    <template #footer>
      <span class="rom-info" v-if="romComponent">
        ROM: {{ romComponent.id.substring(0, 8) }}... | 已用 {{ machineCode.length }}/256 字
      </span>
      <button type="button" class="btn btn-success" @click="loadToROM" :disabled="machineCode.length === 0">
        加载到ROM
      </button>
    </template>
  </BaseDialog>
</template>

<script setup>
import { ref, computed, nextTick } from 'vue'
import BaseDialog from './BaseDialog.vue'
import { ASM_TEMPLATES, getTemplateById } from '../constants/asmTemplates'
import { INSTRUCTION_DOCS, ISA_SUMMARY } from '../constants/assemblyInstructions'
import { assemble as assembleSource } from '../sim/assembler.js'
import { disassemble } from '../sim/isa.js'

const props = defineProps({
  romComponent: Object
})

const emit = defineEmits(['close', 'load'])

const code = ref(props.romComponent?.assemblySource || '; 在此输入汇编代码\n\nstart:\n    LDI R0, 0\n    HALT\n')
const machineCode = ref([])
const lastResult = ref(null)
const errors = ref([])
const statusMessage = ref('')
const lastError = ref(false)
const selectedTemplate = ref('empty')
const currentTemplateDesc = ref('空白模板')
const codeTextarea = ref(null)
const lineNumbersRef = ref(null)

const lineCount = computed(() => code.value.split('\n').length)
const errorLines = computed(() => new Set(errors.value.map(e => e.line)))

const templates = ASM_TEMPLATES
const instructions = INSTRUCTION_DOCS
const isaSummary = ISA_SUMMARY

function errorText(n) {
  return errors.value.filter(e => e.line === n).map(e => e.message).join('\n')
}

function loadTemplate() {
  const tpl = getTemplateById(selectedTemplate.value)
  if (tpl) {
    code.value = tpl.source
    currentTemplateDesc.value = tpl.description
    resetOutput()
  }
}

function resetOutput() {
  machineCode.value = []
  lastResult.value = null
  errors.value = []
  statusMessage.value = ''
  lastError.value = false
}

function onCodeChange() {
  machineCode.value = []
  lastResult.value = null
  statusMessage.value = ''
}

function syncScroll(e) {
  if (lineNumbersRef.value) lineNumbersRef.value.scrollTop = e.target.scrollTop
}

function handleKeydown(e) {
  if (e.key === 'Tab') {
    e.preventDefault()
    const start = e.target.selectionStart
    const end = e.target.selectionEnd
    code.value = code.value.substring(0, start) + '    ' + code.value.substring(end)
    nextTick(() => {
      e.target.selectionStart = e.target.selectionEnd = start + 4
    })
  }
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
    e.preventDefault()
    assemble()
  }
}

function gotoLine(line) {
  const ta = codeTextarea.value
  if (!ta) return
  const lines = code.value.split('\n')
  let pos = 0
  for (let i = 0; i < line - 1 && i < lines.length; i++) pos += lines[i].length + 1
  ta.focus()
  ta.selectionStart = pos
  ta.selectionEnd = pos + (lines[line - 1] || '').length
  const lh = parseFloat(getComputedStyle(ta).lineHeight) || 19.5
  ta.scrollTop = Math.max(0, (line - 3) * lh)
}

function assemble() {
  const r = assembleSource(code.value)
  lastResult.value = r
  errors.value = r.errors
  if (!r.ok) {
    machineCode.value = []
    statusMessage.value = `汇编失败：${r.errors.length} 个错误（第 ${r.errors[0].line} 行：${r.errors[0].message}）`
    lastError.value = true
    return
  }
  machineCode.value = r.words
  statusMessage.value = `汇编成功！共 ${r.words.length} 字`
  lastError.value = false
}

function clear() {
  code.value = ''
  resetOutput()
}

function formatHex(word) {
  return '0x' + word.toString(16).toUpperCase().padStart(4, '0')
}

function loadToROM() {
  if (machineCode.value.length === 0 || !props.romComponent) return
  props.romComponent.assemblySource = code.value
  // 源码行映射与符号表：供调试面板高亮源码行、显示标签
  if (lastResult.value) {
    props.romComponent.sourceMap = { ...lastResult.value.lineMap }
    props.romComponent.symbols = { ...lastResult.value.symbols }
  }
  emit('load', machineCode.value, props.romComponent)
  statusMessage.value = '已加载到ROM!'
  lastError.value = false
}

function close() {
  emit('close')
}
</script>

<style scoped>
/* 外壳（遮罩/标题栏/关闭按钮/焦点管理）由 BaseDialog 提供 */
:deep(.ie-dialog) {
  height: 80vh;
}

:deep(.ie-body) {
  padding: 0;
  display: flex;
  overflow: hidden;
}

.editor-body {
  flex: 1;
  display: flex;
  overflow: hidden;
}

.editor-sidebar {
  width: 220px;
  background: #1e1e1e;
  border-right: 1px solid #3c3c3c;
  padding: 12px;
  overflow-y: auto;
}

.sidebar-section {
  margin-bottom: 20px;
}

.sidebar-section h4 {
  color: #4a9eff;
  font-size: 11px;
  margin: 0 0 8px 0;
  text-transform: uppercase;
  letter-spacing: 0.5px;
  font-weight: 600;
}

.template-select {
  width: 100%;
  background: #2d2d2d;
  border: 1px solid #3c3c3c;
  color: #e0e0e0;
  padding: 7px 8px;
  border-radius: 4px;
  margin-bottom: 8px;
  font-size: 12px;
}

.template-desc {
  color: #666;
  font-size: 11px;
  margin: 0;
}

.instruction-ref {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.instr-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 6px;
  background: #2d2d2d;
  border-radius: 4px;
  font-size: 10px;
}

.instr-item code {
  color: #4ec9b0;
  font-family: monospace;
  white-space: nowrap;
}

.instr-item span {
  color: #888;
  overflow: hidden;
  text-overflow: ellipsis;
}

.editor-main {
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.editor-toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 16px;
  border-bottom: 1px solid #3c3c3c;
}

.btn {
  padding: 7px 14px;
  border: 1px solid #3c3c3c;
  border-radius: 4px;
  background: #2d2d2d;
  color: #e0e0e0;
  cursor: pointer;
  font-size: 12px;
  transition: all 0.15s;
}

.btn:hover { background: #3c3c3c; }
.btn:disabled { opacity: 0.5; cursor: not-allowed; }

.btn-primary { background: #0078d4; border-color: #0078d4; color: #fff; }
.btn-primary:hover { background: #1a8ae8; }

.btn-success { background: #00aa44; border-color: #00aa44; color: #fff; }
.btn-success:hover { background: #00cc55; }

.status-msg {
  color: #888;
  font-size: 12px;
}

.status-msg.error { color: #ff4444; }

.code-editor-container {
  flex: 1;
  display: flex;
  background: #1e1e1e;
  overflow: hidden;
  min-height: 200px;
}

.line-numbers {
  background: #1e1e1e;
  color: #555;
  padding: 12px 8px;
  font-family: monospace;
  font-size: 13px;
  line-height: 1.5;
  text-align: right;
  user-select: none;
  border-right: 1px solid #3c3c3c;
}

.code-editor {
  flex: 1;
  background: transparent;
  color: #e0e0e0;
  border: none;
  padding: 12px;
  font-family: 'Courier New', monospace;
  font-size: 13px;
  line-height: 1.5;
  resize: none;
  outline: none;
  tab-size: 4;
}

.machine-code-output {
  background: #1e1e1e;
  border-top: 1px solid #3c3c3c;
  padding: 12px 16px;
  max-height: 120px;
  overflow-y: auto;
}

.machine-code-output h4 {
  margin: 0 0 8px 0;
  color: #4a9eff;
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.5px;
  font-weight: 600;
}

.hex-display {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  font-family: monospace;
  font-size: 12px;
}

.hex-word {
  color: #4ec9b0;
  background: #2d2d2d;
  padding: 2px 6px;
  border-radius: 3px;
}

.isa-summary {
  margin: 0 0 8px 0;
  padding-left: 14px;
  color: #888;
  font-size: 10px;
  line-height: 1.5;
}

.line-numbers .err-line {
  color: #fff;
  background: #c42b1c;
}

.line-numbers {
  overflow: hidden;
}

.error-list {
  background: #2a1515;
  border-top: 1px solid #5a2a2a;
  max-height: 110px;
  overflow-y: auto;
  padding: 6px 16px;
  font-size: 12px;
}

.error-item {
  display: flex;
  gap: 10px;
  padding: 2px 0;
  cursor: pointer;
}

.error-item:hover .err-msg { text-decoration: underline; }
.err-ln { color: #ff8a80; font-family: monospace; white-space: nowrap; }
.err-msg { color: #f0c0c0; }

.empty-msg {
  color: #555;
  font-style: italic;
}

.rom-info {
  margin-right: auto;
  align-self: center;
  color: #888;
  font-size: 11px;
  font-family: monospace;
}
</style>
