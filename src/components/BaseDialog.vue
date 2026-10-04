<template>
  <div class="base-dialog-overlay" @mousedown.self="onOverlay">
    <div
      ref="dialogRef"
      class="base-dialog"
      :class="dialogClass"
      :style="dialogStyle"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      tabindex="-1"
      @keydown="onKeydown"
    >
      <header class="base-dialog-header">
        <h3 :id="titleId" class="base-dialog-title">
          <slot name="title">{{ title }}</slot>
        </h3>
        <div class="base-dialog-header-extra">
          <slot name="header-extra" />
        </div>
        <button type="button" class="base-dialog-close" aria-label="关闭" title="关闭 (Esc)" @click="emit('close')">×</button>
      </header>
      <div class="base-dialog-body" :class="bodyClass">
        <slot />
      </div>
      <footer v-if="$slots.footer" class="base-dialog-footer">
        <slot name="footer" />
      </footer>
    </div>
  </div>
</template>

<script>
// 打开中的对话框栈：Esc 只关闭最上层的对话框
const openStack = []
let uid = 0
</script>

<script setup>
import { ref, computed, onMounted, onBeforeUnmount, nextTick } from 'vue'

const props = defineProps({
  title: { type: String, default: '' },
  /** 对话框宽度（CSS 值） */
  width: { type: String, default: '560px' },
  maxHeight: { type: String, default: '85vh' },
  dialogClass: { type: [String, Array, Object], default: '' },
  bodyClass: { type: [String, Array, Object], default: '' },
  /** 点击遮罩是否关闭 */
  closeOnOverlay: { type: Boolean, default: true }
})

const emit = defineEmits(['close'])

const dialogRef = ref(null)
const id = ++uid
const titleId = `base-dialog-title-${id}`
let previouslyFocused = null

const dialogStyle = computed(() => ({ width: props.width, maxHeight: props.maxHeight }))

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

function focusables() {
  if (!dialogRef.value) return []
  return Array.from(dialogRef.value.querySelectorAll(FOCUSABLE)).filter(el => el.offsetParent !== null || el === document.activeElement)
}

function onOverlay() {
  if (props.closeOnOverlay) emit('close')
}

function isTop() {
  return openStack[openStack.length - 1] === id
}

function onDocKeydown(e) {
  if (e.key === 'Escape' && isTop()) {
    e.stopPropagation()
    emit('close')
  }
}

// 焦点限制在对话框内
function onKeydown(e) {
  if (e.key !== 'Tab') return
  const list = focusables()
  if (list.length === 0) {
    e.preventDefault()
    dialogRef.value && dialogRef.value.focus()
    return
  }
  const first = list[0]
  const last = list[list.length - 1]
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault()
    last.focus()
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault()
    first.focus()
  }
}

onMounted(() => {
  openStack.push(id)
  previouslyFocused = document.activeElement
  document.addEventListener('keydown', onDocKeydown)
  nextTick(() => {
    if (!dialogRef.value) return
    // 优先聚焦带 autofocus 的元素，其次对话框本身（避免误触第一个按钮）
    const auto = dialogRef.value.querySelector('[autofocus]')
    if (auto) auto.focus()
    else dialogRef.value.focus()
  })
})

onBeforeUnmount(() => {
  document.removeEventListener('keydown', onDocKeydown)
  const idx = openStack.indexOf(id)
  if (idx !== -1) openStack.splice(idx, 1)
  if (previouslyFocused && typeof previouslyFocused.focus === 'function' && document.contains(previouslyFocused)) {
    previouslyFocused.focus()
  }
})
</script>

<style scoped>
.base-dialog-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.5);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1000;
  animation: base-dialog-fade 0.15s ease;
}

.base-dialog {
  background: #252526;
  border: 1px solid #3c3c3c;
  border-radius: 8px;
  max-width: 94vw;
  display: flex;
  flex-direction: column;
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.5);
  color: #e0e0e0;
  animation: base-dialog-slide 0.2s ease;
  outline: none;
  overflow: hidden;
}

.base-dialog-header {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 16px;
  background: #2a2a2a;
  border-bottom: 1px solid #3c3c3c;
  flex-shrink: 0;
}

.base-dialog-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: #e0e0e0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.base-dialog-header-extra {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.base-dialog-close {
  background: none;
  border: none;
  color: #888;
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
  padding: 4px 8px;
  border-radius: 4px;
  transition: all 0.15s;
}

.base-dialog-close:hover,
.base-dialog-close:focus-visible {
  color: #fff;
  background: #c42b1c;
  outline: none;
}

.base-dialog-body {
  padding: 16px;
  overflow: auto;
  flex: 1;
  min-height: 0;
}

.base-dialog-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 12px 16px;
  background: #2a2a2a;
  border-top: 1px solid #3c3c3c;
  flex-shrink: 0;
}

@keyframes base-dialog-fade {
  from { opacity: 0; }
  to { opacity: 1; }
}

@keyframes base-dialog-slide {
  from { transform: translateY(20px); opacity: 0; }
  to { transform: translateY(0); opacity: 1; }
}
</style>
