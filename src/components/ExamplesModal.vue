<template>
  <div class="examples-overlay" @click.self="$emit('close')">
    <div class="examples-dialog" role="dialog" aria-label="示例电路库">
      <div class="dialog-header">
        <h3>📚 示例电路库</h3>
        <button class="close-btn" @click="$emit('close')" aria-label="关闭">×</button>
      </div>
      <div class="dialog-body">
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
            <button class="btn-load" @click.stop="$emit('load', ex)">加载</button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { EXAMPLE_CIRCUITS } from '../constants/exampleCircuits'

const examples = EXAMPLE_CIRCUITS

defineEmits(['close', 'load'])
</script>

<style scoped>
.examples-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.5);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1000;
  animation: fadeIn 0.15s ease;
}

@keyframes fadeIn {
  from { opacity: 0; }
  to { opacity: 1; }
}

.examples-dialog {
  background: #252526;
  border: 1px solid #3c3c3c;
  border-radius: 8px;
  width: 90%;
  max-width: 640px;
  max-height: 85vh;
  display: flex;
  flex-direction: column;
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.5);
  animation: slideUp 0.2s ease;
}

@keyframes slideUp {
  from { transform: translateY(20px); opacity: 0; }
  to { transform: translateY(0); opacity: 1; }
}

.dialog-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 14px 18px;
  border-bottom: 1px solid #3c3c3c;
}

.dialog-header h3 {
  margin: 0;
  font-size: 14px;
  color: #e0e0e0;
  font-weight: 600;
}

.close-btn {
  background: none;
  border: none;
  color: #888;
  font-size: 18px;
  cursor: pointer;
  padding: 4px 8px;
  border-radius: 4px;
  transition: all 0.15s;
}

.close-btn:hover {
  color: #fff;
  background: #c42b1c;
}

.dialog-body {
  padding: 16px;
  overflow-y: auto;
}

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

.btn-load {
  background: #0078d4;
  border: none;
  color: #fff;
  padding: 6px 16px;
  border-radius: 4px;
  cursor: pointer;
  font-size: 12px;
  font-weight: 500;
  flex-shrink: 0;
  transition: background 0.15s;
}

.btn-load:hover {
  background: #1a8ae8;
}
</style>
