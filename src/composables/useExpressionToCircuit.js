// 积之和（SOP）表达式 → 门级电路
// 语法：项之间用 | 或 or 连接；项内用 & / and / * 连接；! ¬ ~ 前缀取反。例如 "A & !B | C"
export function parseExpression(expr) {
  expr = String(expr || '').trim()

  const orTerms = expr.split(/\s*\|\s*|\s+\bor\b\s+/i).filter(t => t.trim() !== '')

  const andTermsList = orTerms.map(term => {
    term = term.trim().replace(/^\(|\)$/g, '')
    const andParts = term.split(/\s*&\s*|\s+\band\b\s+|\s*\*\s*/i).filter(p => p.trim() !== '')
    return andParts.map(part => {
      part = part.trim()
      if (part.startsWith('!') || part.startsWith('¬') || part.startsWith('~')) {
        return { type: 'not', variable: part.substring(1).trim() }
      }
      return { type: 'var', variable: part }
    })
  }).filter(t => t.length > 0)

  return { type: 'expression', terms: andTermsList }
}

export function generateCircuitFromExpression(expression, circuit) {
  const parsed = parseExpression(expression)
  if (parsed.terms.length === 0) return null

  const variables = new Set()
  parsed.terms.forEach(term => term.forEach(lit => variables.add(lit.variable)))
  const sortedVars = [...variables].sort()

  const switches = {}
  sortedVars.forEach((v, i) => {
    const sw = circuit.addComponent('SWITCH', -300, -200 + i * 80)
    sw.label = v // 实例标签：真值表列名使用
    switches[v] = sw
  })

  // 每个变量的反相器只建一个
  const inverters = {}
  function literalSource(lit, y) {
    const sw = switches[lit.variable]
    if (lit.type === 'var') return { comp: sw, port: 0 }
    if (!inverters[lit.variable]) {
      const notGate = circuit.addComponent('NOT', -160, y)
      circuit.addWire(sw, 0, notGate, 0)
      inverters[lit.variable] = notGate
    }
    return { comp: inverters[lit.variable], port: 0 }
  }

  // 1) 每个乘积项：AND 链
  const termOutputs = parsed.terms.map((term, termIdx) => {
    const termY = -200 + termIdx * 100
    let acc = null
    term.forEach((lit, litIdx) => {
      const src = literalSource(lit, termY + litIdx * 40)
      if (!acc) { acc = src; return }
      const andGate = circuit.addComponent('AND', -20 + litIdx * 100, termY)
      circuit.addWire(acc.comp, acc.port, andGate, 0)
      circuit.addWire(src.comp, src.port, andGate, 1)
      acc = { comp: andGate, port: 0 }
    })
    return acc
  })

  // 2) 各项：OR 链合并为一个输出
  let out = termOutputs[0]
  for (let i = 1; i < termOutputs.length; i++) {
    const orGate = circuit.addComponent('OR', 360 + i * 100, -200 + i * 60)
    circuit.addWire(out.comp, out.port, orGate, 0)
    circuit.addWire(termOutputs[i].comp, termOutputs[i].port, orGate, 1)
    out = { comp: orGate, port: 0 }
  }
  const led = circuit.addComponent('LED', 400 + termOutputs.length * 100, -200)
  led.label = 'F'
  circuit.addWire(out.comp, out.port, led, 0)

  const yPos = -200 + Math.max(sortedVars.length, parsed.terms.length) * 100 + 40
  const textComp = circuit.addComponent('TEXT', -200, yPos, `逻辑表达式: F = ${expression}`)
  if (textComp) {
    textComp.width = 400
    textComp.height = 60
  }
  return led
}
