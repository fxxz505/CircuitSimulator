<template>
  <BaseDialog :title="`属性 — ${defName}`" width="420px" @close="emit('close')">
    <form class="prop-form" @submit.prevent="apply">
      <div class="form-row">
        <label :for="fid('label')">实例标签</label>
        <input
          :id="fid('label')"
          v-model="draft.label"
          class="form-input"
          type="text"
          maxlength="32"
          placeholder="（可选）显示在画布与真值表中"
          autofocus
        />
      </div>
      <div class="form-row readonly">
        <label>元件 ID</label>
        <span class="mono">{{ component.id }}</span>
      </div>

      <p v-if="fields.length === 0" class="prop-empty">该元件没有可配置的属性。</p>

      <div v-for="f in fields" :key="f.key" class="form-row">
        <label :for="fid(f.key)">{{ f.label }}</label>

        <input
          v-if="f.type === 'int'"
          :id="fid(f.key)"
          v-model.number="draft.props[f.key]"
          class="form-input"
          type="number"
          step="1"
          :min="f.min"
          :max="f.max"
        />
        <input
          v-else-if="f.type === 'bool'"
          :id="fid(f.key)"
          v-model="draft.props[f.key]"
          type="checkbox"
          class="prop-check"
        />
        <select
          v-else-if="f.type === 'enum'"
          :id="fid(f.key)"
          v-model="draft.props[f.key]"
          class="form-input"
        >
          <option v-for="opt in f.options" :key="String(opt.value)" :value="opt.value">{{ opt.label }}</option>
        </select>
        <input
          v-else-if="f.type === 'color'"
          :id="fid(f.key)"
          v-model="draft.props[f.key]"
          type="color"
          class="prop-color"
        />
        <input
          v-else
          :id="fid(f.key)"
          v-model="draft.props[f.key]"
          class="form-input"
          type="text"
        />
        <span v-if="f.type === 'int' && (f.min !== undefined || f.max !== undefined)" class="prop-range">
          {{ f.min ?? '' }}–{{ f.max ?? '' }}
        </span>
      </div>

      <p v-if="error" class="prop-error" role="alert">{{ error }}</p>
    </form>
    <template #footer>
      <button type="button" class="ui-btn" :disabled="fields.length === 0" @click="resetDefaults">恢复默认</button>
      <button type="button" class="ui-btn" @click="emit('close')">取消</button>
      <button type="button" class="ui-btn ui-btn-primary" @click="apply">应用</button>
    </template>
  </BaseDialog>
</template>

<script setup>
import { computed, reactive, ref } from 'vue'
import BaseDialog from './BaseDialog.vue'

const props = defineProps({
  component: { type: Object, required: true },
  /** 元件定义（含 props schema，见约定 2.2） */
  def: { type: Object, default: null }
})
const emit = defineEmits(['close', 'apply'])

const uid = Math.random().toString(36).slice(2, 8)
const fid = key => `prop-${uid}-${key}`
const error = ref('')

const defName = computed(() => (props.def && props.def.name) || props.component.type)

/** 规范化 schema：options 允许是字符串数组或 { value, label } 数组 */
const fields = computed(() => {
  const schema = props.def && props.def.props
  if (!schema || typeof schema !== 'object') return []
  return Object.entries(schema).map(([key, s]) => {
    const type = ['int', 'bool', 'enum', 'color', 'string'].includes(s.type) ? s.type : 'string'
    const options = Array.isArray(s.options)
      ? s.options.map(o => (o !== null && typeof o === 'object' ? { value: o.value, label: o.label ?? String(o.value) } : { value: o, label: String(o) }))
      : []
    return { key, type, label: s.label || key, default: s.default, min: s.min, max: s.max, options }
  })
})

function initialValue(f) {
  const cur = props.component.props ? props.component.props[f.key] : undefined
  return cur !== undefined ? cur : f.default
}

const draft = reactive({
  label: props.component.label || '',
  props: Object.fromEntries(fields.value.map(f => [f.key, initialValue(f)]))
})

function resetDefaults() {
  for (const f of fields.value) draft.props[f.key] = f.default
}

function validate() {
  for (const f of fields.value) {
    const v = draft.props[f.key]
    if (f.type === 'int') {
      if (!Number.isInteger(v)) return `“${f.label}”必须是整数`
      if (f.min !== undefined && v < f.min) return `“${f.label}”不能小于 ${f.min}`
      if (f.max !== undefined && v > f.max) return `“${f.label}”不能大于 ${f.max}`
    }
    if (f.type === 'enum' && f.options.length && !f.options.some(o => o.value === v)) {
      return `“${f.label}”的取值无效`
    }
  }
  return ''
}

function apply() {
  error.value = validate()
  if (error.value) return
  const comp = props.component
  const label = draft.label.trim()
  if (label) comp.label = label
  else delete comp.label
  if (fields.value.length) {
    comp.props = { ...(comp.props || {}), ...draft.props }
  }
  emit('apply', comp)
  emit('close')
}
</script>

<style scoped>
.prop-form .form-row > label {
  flex-basis: 120px;
}

.readonly span {
  color: #888;
  font-size: 12px;
}

.prop-check {
  width: 16px;
  height: 16px;
  accent-color: #0078d4;
}

.prop-color {
  width: 48px;
  height: 26px;
  border: 1px solid #3c3c3c;
  background: #1e1e1e;
  border-radius: 4px;
  padding: 1px;
}

.prop-range {
  font-size: 11px;
  color: #777;
  white-space: nowrap;
}

.prop-empty {
  color: #888;
  font-size: 12px;
  margin: 8px 0;
}

.prop-error {
  color: #ff6b6b;
  font-size: 12px;
  margin-top: 8px;
}
</style>
