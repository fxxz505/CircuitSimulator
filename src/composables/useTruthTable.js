// 真值表分析：在电路副本上用仿真引擎逐行求值，不污染原电路
//  - 变量：role='input' 的 SWITCH / BUTTON（1 位）与 DIPSW4（4 位）；CONST/电源不算变量
//  - 输出：role='output' 的显示元件的每个输入引脚
//  - 含 isMemory 元件（触发器/时钟/CPU/存储器…）或其它 role='input' 元件（键盘）时拒绝分析
//  - 列名使用 comp.label（无标签时 In0/Out0…）
import { ref, toRaw } from 'vue'
import { getComponentDef } from '../constants/componentTypes'
import { createEngine } from './useSimulation'

const MAX_VARS = 8
const VAR_TYPES = { SWITCH: 1, BUTTON: 1, DIPSW4: 4 }

function uniqueNames(names) {
  const seen = new Map()
  return names.map(n => {
    const k = seen.get(n) || 0
    seen.set(n, k + 1)
    return k === 0 ? n : `${n}#${k + 1}`
  })
}

/** 生成可独立仿真的电路快照字符串（去掉运行态字段） */
function snapshotCircuit(components, wires) {
  return JSON.stringify({ components, wires }, (k, v) =>
    (k === '_internalState' || k === 'waveformHistory' ? undefined : v))
}

/**
 * 纯函数版本：分析给定元件/连线，返回 { table, expression }
 */
export function analyzeTruthTable(components, wires) {
  const comps = components || []
  const defs = comps.map(c => getComponentDef(c.type))

  const varComps = []
  const outComps = []
  let blocking = null
  comps.forEach((c, i) => {
    const d = defs[i]
    if (!d) return
    if (d.isMemory) { blocking = blocking || c; return }
    if (d.role === 'input') {
      if (VAR_TYPES[c.type]) varComps.push(c)
      else blocking = blocking || c
    } else if (d.role === 'output' && (c.inputs || []).length > 0) outComps.push(c)
  })

  if (blocking) {
    return {
      table: {
        inputs: [], outputs: [], rows: [], isSequential: true,
        message: `此电路包含时序/有状态元件（如 ${blocking.label || blocking.type}），无法生成真值表。\n真值表仅适用于纯组合逻辑电路。`
      },
      expression: ''
    }
  }
  if (varComps.length === 0 || outComps.length === 0) return { table: null, expression: '' }

  // 变量列表：[{ compIndex, bit, name }]
  const vars = []
  varComps.forEach((c, k) => {
    const base = c.label || `In${k}`
    const n = VAR_TYPES[c.type]
    for (let b = 0; b < n; b++) vars.push({ id: c.id, bit: n > 1 ? b : -1, name: n > 1 ? `${base}[${b}]` : base })
  })
  if (vars.length > MAX_VARS) {
    return {
      table: {
        inputs: [], outputs: [], rows: [], isTooLarge: true,
        message: `输入变量过多（${vars.length}个），真值表将有 ${Math.pow(2, vars.length)} 行，超出显示范围。\n建议减少输入数量或使用更简单的电路。`
      },
      expression: ''
    }
  }

  const outs = []
  outComps.forEach((c, k) => {
    const d = getComponentDef(c.type)
    const base = c.label || `Out${k}`
    const n = c.inputs.length
    const labels = (d && d.portLabels && d.portLabels.inputs) || []
    for (let p = 0; p < n; p++) outs.push({ id: c.id, port: p, name: n > 1 ? `${base}.${labels[p] || p}` : base })
  })

  const snap = snapshotCircuit(comps, wires || [])
  const rows = []
  const total = 1 << vars.length
  for (let r = 0; r < total; r++) {
    // 每行使用全新副本：输入全部重置，避免上一行的状态（如交叉耦合门）影响结果
    const copy = JSON.parse(snap)
    const byId = new Map(copy.components.map(c => [c.id, c]))
    const inputValues = []
    vars.forEach((v, j) => {
      const bit = (r >> (vars.length - 1 - j)) & 1
      inputValues.push(bit)
      const c = byId.get(v.id)
      if (v.bit < 0) c.state = bit
      else {
        if (!Array.isArray(c.state)) c.state = [0, 0, 0, 0]
        c.state[v.bit] = bit
      }
    })
    const engine = createEngine(() => ({ components: copy.components, wires: copy.wires }))
    const { oscillation } = engine.run({ full: true })
    if (oscillation) {
      return {
        table: { inputs: [], outputs: [], rows: [], message: `输入 ${inputValues.join('')} 时电路未收敛，请检查反馈回路。` },
        expression: ''
      }
    }
    const outputValues = outs.map(o => {
      const c = byId.get(o.id)
      const pin = c.inputs[o.port]
      if (pin.signal === 'Z' || pin.signal === 'X') return pin.signal
      return pin.value === 1 ? 1 : 0
    })
    rows.push({ inputs: inputValues, outputs: outputValues })
  }

  const inNames = uniqueNames(vars.map(v => v.name))
  const outNames = uniqueNames(outs.map(o => o.name))
  return {
    table: { inputs: inNames, outputs: outNames, rows },
    expression: buildExpressions(inNames, outNames, rows)
  }
}

function buildExpressions(inNames, outNames, rows) {
  return outNames.map((outName, outIdx) => {
    if (rows.some(row => typeof row.outputs[outIdx] !== 'number')) {
      return `${outName}：含高阻 Z 或冲突 X，无法生成二值表达式`
    }
    const highRows = rows.filter(r => r.outputs[outIdx] === 1)
    if (highRows.length === 0) return `${outName} = 0`
    if (highRows.length === rows.length) return `${outName} = 1`
    const terms = highRows.map(row => {
      const lits = row.inputs.map((v, i) => (v === 1 ? inNames[i] : `!${inNames[i]}`))
      return lits.length > 1 ? `(${lits.join(' & ')})` : lits[0]
    })
    return `${outName} = ${terms.join(' | ')}`
  }).join('\n')
}

export function useTruthTable(circuit) {
  const truthTable = ref(null)
  const logicExpression = ref('')
  const inputCount = ref(0)
  const outputCount = ref(0)

  function analyzeCircuit() {
    const { table, expression } = analyzeTruthTable(
      toRaw(circuit.components.value),
      toRaw(circuit.wires.value)
    )
    truthTable.value = table
    logicExpression.value = expression
    inputCount.value = table && table.rows ? table.inputs.length : 0
    outputCount.value = table && table.rows ? table.outputs.length : 0
    return table
  }

  function simplifyExpression(expr) {
    let simplified = expr
    simplified = simplified.replace(/!(\w+) & !\1/g, '!$1')
    simplified = simplified.replace(/(\w+) & \1/g, '$1')
    return simplified
  }

  return {
    truthTable,
    logicExpression,
    inputCount,
    outputCount,
    analyzeCircuit,
    simplifyExpression
  }
}
