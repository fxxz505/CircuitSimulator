<template>
  <BaseDialog title="逻辑表达式转电路" width="560px" @close="emit('close')">
    <label class="expr-label" :for="inputId">输入布尔表达式：</label>
    <textarea
      :id="inputId"
      v-model="expression"
      class="form-input mono expr-input"
      placeholder="例如：(A & B) | (!A & C)"
      rows="3"
      autofocus
      @keydown.ctrl.enter.prevent="submit"
    ></textarea>
    <div class="expr-hint">支持运算符：&amp;（与）、|（或）、!（非）、括号；Ctrl+Enter 生成</div>
    <p v-if="error" class="expr-error" role="alert">{{ error }}</p>
    <template #footer>
      <button type="button" class="ui-btn" @click="emit('close')">取消</button>
      <button type="button" class="ui-btn ui-btn-primary" :disabled="!expression.trim()" @click="submit">生成电路</button>
    </template>
  </BaseDialog>
</template>

<script setup>
import { ref } from 'vue'
import BaseDialog from './BaseDialog.vue'

const props = defineProps({
  /** (expr: string) => void，失败时抛出错误 */
  generate: { type: Function, required: true }
})
const emit = defineEmits(['close', 'generated'])

const inputId = `expr-input-${Math.random().toString(36).slice(2, 8)}`
const expression = ref('')
const error = ref('')

function submit() {
  const expr = expression.value.trim()
  if (!expr) return
  error.value = ''
  try {
    props.generate(expr)
    emit('generated')
  } catch (e) {
    error.value = '表达式解析错误：' + e.message
  }
}
</script>

<style scoped>
.expr-label {
  display: block;
  margin-bottom: 8px;
  color: #ccc;
  font-size: 12px;
}

.expr-input {
  width: 100%;
  color: #4ec9b0;
  font-size: 13px;
  padding: 10px;
  resize: vertical;
}

.expr-hint {
  margin-top: 8px;
  color: #888;
  font-size: 11px;
}

.expr-error {
  margin-top: 10px;
  color: #ff6b6b;
  font-size: 12px;
}
</style>
