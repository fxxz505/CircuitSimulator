<template>
  <!-- 指令执行器 = CPU 的"寄存器输出"变体，共用同一调试面板 -->
  <CPUDbgPanel
    title="指令执行器调试器"
    :cpu-state="execState"
    :rom-data="romData"
    :source-map="sourceMap"
    :symbols="symbols"
    :last-step="lastStep"
    :changed-regs="changedRegs"
    :component-id="componentId"
    :output-reg="outputReg"
    :initial-x="340"
    :has-uart="hasUart"
    @close="$emit('close')"
    @run="$emit('run')"
    @step="$emit('step')"
    @step-over="$emit('step-over')"
    @run-to="a => $emit('run-to', a)"
    @pause="$emit('pause')"
    @reset="$emit('reset')"
    @toggle-breakpoint="(a, en) => $emit('toggle-breakpoint', a, en)"
    @update:breakpoints="list => $emit('update:breakpoints', list)"
    @open-terminal="$emit('open-terminal')"
  />
</template>

<script setup>
import CPUDbgPanel from './CPUDbgPanel.vue'

defineProps({
  execState: { type: Object, required: true },
  romData: { type: Array, default: () => [] },
  sourceMap: { type: Object, default: () => ({}) },
  symbols: { type: Object, default: () => ({}) },
  lastStep: { type: Object, default: null },
  changedRegs: { type: Array, default: () => [] },
  componentId: { type: String, default: '' },
  // 输出到 Q0-Q7 的寄存器下标（props.showReg，默认 R0）
  outputReg: { type: Number, default: 0 },
  hasUart: { type: Boolean, default: false }
})

defineEmits(['close', 'run', 'step', 'step-over', 'run-to', 'pause', 'reset', 'toggle-breakpoint', 'update:breakpoints', 'open-terminal'])
</script>
