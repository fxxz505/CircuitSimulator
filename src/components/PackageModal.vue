<template>
  <BaseDialog title="📦 打包为自定义元器件" width="400px" @close="$emit('close')">
    <div class="form-group">
      <label :for="nameId">元器件名称</label>
      <input
        :id="nameId"
        v-model="componentName"
        type="text"
        placeholder="输入元器件名称"
        class="form-input name-input"
        maxlength="32"
        autofocus
        @keydown.enter.prevent="onCreate"
      />
    </div>

    <div class="info-box">
      <div class="info-item">
        <span class="info-label">选中元器件：</span>
        <span class="info-value">{{ selectedComponents.length }} 个</span>
      </div>
      <div class="info-item">
        <span class="info-label">输入端口：</span>
        <span class="info-value">{{ inputCount }} 个</span>
      </div>
      <div class="info-item">
        <span class="info-label">输出端口：</span>
        <span class="info-value">{{ outputCount }} 个</span>
      </div>
    </div>

    <div v-if="selectedComponents.length === 0" class="warning" role="alert">
      ⚠️ 请先在画布上选择要打包的元器件
    </div>

    <template #footer>
      <button type="button" class="ui-btn" @click="$emit('close')">取消</button>
      <button type="button" class="ui-btn ui-btn-primary" :disabled="!canCreate" @click="onCreate">创建</button>
    </template>
  </BaseDialog>
</template>

<script setup>
import { computed, ref } from 'vue'
import BaseDialog from './BaseDialog.vue'
import { COMPONENT_TYPES } from '../constants/componentTypes'

const props = defineProps({
  selectedComponents: {
    type: Array,
    default: () => []
  },
  selectedWires: {
    type: Array,
    default: () => []
  }
})

const emit = defineEmits(['close', 'create'])

const nameId = `pkg-name-${Math.random().toString(36).slice(2, 8)}`
const componentName = ref('')

/** 统计未在选区内连线的端口数（与 createCustomComponent 的规则一致） */
function countFree(kind) {
  let count = 0
  for (const comp of props.selectedComponents) {
    const def = COMPONENT_TYPES[comp.type]
    if (!def) continue
    const n = kind === 'in' ? def.inputs : def.outputs
    for (let i = 0; i < n; i++) {
      const hasWire = props.selectedWires.some(w => kind === 'in'
        ? w.to.componentId === comp.id && w.to.port === i
        : w.from.componentId === comp.id && w.from.port === i)
      if (!hasWire) count++
    }
  }
  return count
}

const inputCount = computed(() => countFree('in'))
const outputCount = computed(() => countFree('out'))

const canCreate = computed(() => props.selectedComponents.length > 0 && componentName.value.trim().length > 0)

function onCreate() {
  if (!canCreate.value) return
  emit('create', {
    name: componentName.value.trim(),
    components: props.selectedComponents,
    wires: props.selectedWires
  })
  componentName.value = ''
}
</script>

<style scoped>
.form-group {
  margin-bottom: 16px;
}

.form-group label {
  display: block;
  font-size: 12px;
  color: #ccc;
  margin-bottom: 8px;
}

.name-input {
  width: 100%;
  font-size: 13px;
  padding: 7px 12px;
}

.info-box {
  background: #2d2d2d;
  border: 1px solid #3c3c3c;
  border-radius: 4px;
  padding: 12px;
  margin-bottom: 16px;
}

.info-item {
  display: flex;
  justify-content: space-between;
  padding: 5px 0;
  font-size: 12px;
}

.info-label {
  color: #888;
}

.info-value {
  color: #e0e0e0;
  font-weight: 600;
}

.warning {
  background: #3a2a1a;
  border: 1px solid #5a4a2a;
  border-radius: 4px;
  padding: 10px;
  color: #e0a040;
  font-size: 12px;
}
</style>
