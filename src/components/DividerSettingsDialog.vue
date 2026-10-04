<template>
  <BaseDialog title="时钟分频器设置" width="340px" @close="emit('close')">
    <div class="setting-group">
      <label :for="rangeId">分频系数：{{ value }}</label>
      <input :id="rangeId" type="range" :value="value" min="1" max="256" step="1" @input="set(+$event.target.value)" @change="commit" />
      <div class="range-labels"><span>1</span><span>256</span></div>
    </div>
    <div class="setting-group">
      <label>快速选择：</label>
      <div class="preset-buttons">
        <button
          v-for="p in PRESETS"
          :key="p"
          type="button"
          class="ui-btn ui-btn-sm"
          :class="{ 'ui-btn-primary': value === p }"
          :aria-pressed="value === p"
          @click="set(p); commit()"
        >
          ÷{{ p }}
        </button>
      </div>
    </div>
    <template #footer>
      <button type="button" class="ui-btn" @click="emit('close')">关闭</button>
    </template>
  </BaseDialog>
</template>

<script setup>
import { computed } from 'vue'
import BaseDialog from './BaseDialog.vue'

const props = defineProps({
  component: { type: Object, required: true }
})
const emit = defineEmits(['close', 'update'])

const PRESETS = [2, 4, 8, 16, 32, 64, 128]
const rangeId = `divider-range-${Math.random().toString(36).slice(2, 8)}`

// 兼容 comp.props.divideBy（新数据模型）与 comp.divideBy（旧存档）
const value = computed(() => {
  const c = props.component
  return (c.props && c.props.divideBy) ?? c.divideBy ?? 2
})

function set(v) {
  const n = Math.max(1, Math.min(256, Math.round(v)))
  const c = props.component
  if (c.props && 'divideBy' in c.props) c.props.divideBy = n
  c.divideBy = n
}

function commit() {
  emit('update')
}
</script>

<style scoped>
.setting-group {
  margin-bottom: 16px;
}

.setting-group label {
  display: block;
  margin-bottom: 8px;
  font-size: 12px;
  color: #ccc;
}

.setting-group input[type="range"] {
  width: 100%;
  accent-color: #4a9eff;
}

.range-labels {
  display: flex;
  justify-content: space-between;
  font-size: 11px;
  color: #888;
}

.preset-buttons {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
</style>
