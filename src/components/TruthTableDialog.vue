<template>
  <BaseDialog title="真值表与逻辑表达式" width="800px" @close="emit('close')">
    <button type="button" class="ui-btn ui-btn-primary analyze-btn" @click="analyze">分析电路</button>
    <p v-if="attempted && !table" role="status">请至少添加一个开关、按钮或拨码输入，以及一个 LED 等输出元件。</p>

    <section v-if="table" class="tt-section">
      <h4>真值表
        <template v-if="table.rows.length">
          · {{ table.rows.length }} 行
          <button type="button" class="ui-btn" @click="exportCsv">导出 CSV</button>
        </template>
      </h4>
      <div v-if="table.message" class="tt-message" role="status">
        <p>{{ table.message }}</p>
      </div>
      <table v-else class="truth-table">
        <thead>
          <tr>
            <th v-for="inp in table.inputs" :key="'h-i-' + inp" scope="col">{{ inp }}</th>
            <th v-for="out in table.outputs" :key="'h-o-' + out" scope="col" class="out-col">{{ out }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, idx) in table.rows" :key="idx">
            <td v-for="(v, i) in row.inputs" :key="'i' + i">{{ v }}</td>
            <td v-for="(v, i) in row.outputs" :key="'o' + i" class="out-col">{{ v }}</td>
          </tr>
        </tbody>
      </table>
    </section>

    <section v-if="expression" class="tt-section">
      <h4>逻辑表达式</h4>
      <pre class="mono">{{ expression }}</pre>
    </section>
  </BaseDialog>
</template>

<script setup>
import { computed, ref } from 'vue'
import BaseDialog from './BaseDialog.vue'
import { downloadBlob } from '../utils/download'
import { truthTableCsv } from '../utils/truthTableCsv'

const props = defineProps({
  /** useTruthTable(circuit) 的返回值 */
  analyzer: { type: Object, required: true }
})
const emit = defineEmits(['close'])

const table = computed(() => props.analyzer.truthTable.value)
const expression = computed(() => props.analyzer.logicExpression.value)
const attempted = ref(false)

function analyze() {
  attempted.value = true
  props.analyzer.analyzeCircuit()
}

function exportCsv() {
  downloadBlob(truthTableCsv(table.value), '真值表.csv', 'text/csv;charset=utf-8')
}
</script>

<style scoped>
.analyze-btn {
  margin-bottom: 8px;
}

.tt-section {
  margin-top: 16px;
}

.tt-section h4 {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 0 0 12px;
  color: #4a9eff;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.5px;
}

.tt-message {
  background: #1a2e2a;
  border: 1px solid #2a4a3a;
  border-radius: 4px;
  padding: 14px;
}

.tt-message p {
  margin: 0;
  color: #4ec9b0;
  font-size: 13px;
  line-height: 1.6;
  white-space: pre-line;
}

.truth-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 14px;
}

.truth-table th,
.truth-table td {
  padding: 7px 12px;
  text-align: center;
  border: 1px solid #3c3c3c;
}

.truth-table th {
  background: #333;
  font-weight: 600;
  font-size: 12px;
}

.truth-table td {
  color: #ccc;
  background: #2a2a2a;
}

.truth-table .out-col {
  color: #4ec9b0;
}

.truth-table tr:hover td {
  background: #333;
}

pre {
  background: #1e1e1e;
  padding: 14px;
  border-radius: 4px;
  color: #4ec9b0;
  font-size: 13px;
  line-height: 1.6;
  overflow-x: auto;
  border: 1px solid #3c3c3c;
  user-select: text;
}
</style>
