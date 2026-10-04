<template>
  <BaseDialog title="📚 示例电路库" width="640px" @close="$emit('close')">
        <p class="examples-hint">选择一个经典电路一键加载，加载后可自由修改。当前画布内容将被替换。</p>
        <div class="examples-grid">
          <div
            v-for="ex in examples"
            :key="ex.id"
            class="example-card"
            @click="$emit('load', ex)"
          >
            <div class="example-icon">{{ ex.icon }}</div>
            <div class="example-info">
              <div class="example-title">
                {{ ex.name }}
                <span class="example-tag" :class="{ advanced: ex.difficulty === '进阶' }">{{ ex.difficulty }}</span>
              </div>
              <div class="example-desc">{{ ex.description }}</div>
            </div>
            <button type="button" class="ui-btn ui-btn-primary" :aria-label="`加载示例：${ex.name}`" @click.stop="$emit('load', ex)">加载</button>
          </div>
        </div>
  </BaseDialog>
</template>

<script setup>
import BaseDialog from './BaseDialog.vue'
import { EXAMPLE_CIRCUITS } from '../constants/exampleCircuits'

const examples = EXAMPLE_CIRCUITS

defineEmits(['close', 'load'])
</script>

<style scoped>
.examples-hint {
  margin: 0 0 14px 0;
  color: #888;
  font-size: 12px;
}

.examples-grid {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.example-card {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 12px 14px;
  background: #2a2a2a;
  border: 1px solid #3c3c3c;
  border-radius: 6px;
  cursor: pointer;
  transition: all 0.15s;
}

.example-card:hover {
  background: #313131;
  border-color: #0078d4;
}

.example-icon {
  font-size: 24px;
  width: 40px;
  height: 40px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #1e1e1e;
  border-radius: 6px;
  flex-shrink: 0;
}

.example-info {
  flex: 1;
  min-width: 0;
}

.example-title {
  color: #e0e0e0;
  font-size: 13px;
  font-weight: 600;
  margin-bottom: 4px;
  display: flex;
  align-items: center;
  gap: 8px;
}

.example-tag {
  font-size: 10px;
  font-weight: 500;
  color: #4ec9b0;
  background: #1a2e2a;
  border: 1px solid #2a4a3a;
  padding: 1px 6px;
  border-radius: 8px;
}

.example-tag.advanced {
  color: #dcdcaa;
  background: #2e2a1a;
  border-color: #4a432a;
}

.example-desc {
  color: #999;
  font-size: 12px;
  line-height: 1.5;
}

</style>
