// 命令控制台的命令解析与执行
import { COMPONENT_TYPES } from '../constants/componentTypes'

const HELP_TEXT = [
  '可用命令：',
  '  help              显示帮助',
  '  list              列出所有元件',
  '  types             列出所有元件类型',
  '  get <id>          查看元件状态/输出',
  '  set <id> <值> [位]  设置开关/按键状态 (0/1)；DIPSW4 可指定位 1-4',
  '  run               开始仿真',
  '  pause             暂停仿真',
  '  step              单步执行',
  '  reset             复位仿真',
  '  clock <hz>        设置时钟频率',
  '  probe <id>        探测元件输出值',
  '  wire <源id> <源端口> <目标id> <目标端口>  连线',
  '  count             统计元件/连线数',
  '  clear             清屏（在控制台内输入）'
].join('\n')

/**
 * @param {{
 *   circuit: ReturnType<typeof import('./useCircuit').useCircuit>,
 *   simulation: ReturnType<typeof import('./useSimulation').useSimulation>,
 *   saveState: () => void,
 *   getDef?: (type: string) => object|null
 * }} deps
 */
export function useCommands({ circuit, simulation, saveState, getDef }) {
  const defOf = getDef || (type => COMPONENT_TYPES[type] || null)

  function findCompById(idStr) {
    if (!idStr) return null
    const lower = idStr.toLowerCase()
    const comps = circuit.components.value
    return comps.find(c => c.id === idStr) ||
      comps.find(c => c.id && c.id.toLowerCase().startsWith(lower)) ||
      null
  }

  function cmdGet(id) {
    if (!id) return '用法：get <id>'
    const comp = findCompById(id)
    if (!comp) return `未找到元件：${id}`
    const def = defOf(comp.type) || {}
    const ins = comp.inputs.map(i => i.value).join(',')
    const outs = comp.outputs.map(o => o.value).join(',')
    let info = `类型：${comp.type}（${def.name || '?'}）\n`
    if (comp.label) info += `标签：${comp.label}\n`
    info += `位置：(${comp.x}, ${comp.y})\n`
    info += `输入：[${ins}]\n`
    info += `输出：[${outs}]`
    if (comp.state !== undefined) {
      let s
      if (Array.isArray(comp.state)) {
        s = comp.state.length > 32 ? `[${comp.state.slice(0, 32).join(',')}, …共 ${comp.state.length} 项]` : `[${comp.state.join(',')}]`
      } else if (comp.state && typeof comp.state === 'object') {
        try { s = JSON.stringify(comp.state).slice(0, 300) } catch { s = '[对象]' }
      } else {
        s = comp.state
      }
      info += `\n状态：${s}`
    }
    return info
  }

  function cmdSet(parts) {
    if (!parts[1] || parts[2] === undefined) return '用法：set <id> <值>'
    const comp = findCompById(parts[1])
    if (!comp) return `未找到元件：${parts[1]}`
    const val = parseInt(parts[2], 10)
    if (Number.isNaN(val)) return `无效的值：${parts[2]}`
    const def = defOf(comp.type)
    if (!def) return `未知类型：${comp.type}`
    if (comp.type === 'DIPSW4') {
      const idx = parts[3] !== undefined ? parseInt(parts[3], 10) - 1 : -1
      if (!Array.isArray(comp.state)) comp.state = [0, 0, 0, 0]
      if (idx >= 0 && idx < 4) {
        comp.state[idx] = val ? 1 : 0
      } else {
        for (let i = 0; i < 4; i++) comp.state[i] = (val >> i) & 1
      }
      comp.state.forEach((v, i) => { if (comp.outputs[i]) comp.outputs[i].value = v })
      simulation.simulate()
      saveState()
      return `DIPSW4 状态：[${comp.state.join(',')}]`
    }
    if (def.isInput && comp.outputs[0] !== undefined) {
      comp.state = val ? 1 : 0
      comp.outputs[0].value = comp.state
      simulation.simulate()
      saveState()
      return `${comp.type} 已设置为 ${comp.state}`
    }
    return `${comp.type} 不支持 set 操作`
  }

  function cmdWire(parts) {
    if (parts.length < 5) return '用法：wire <源id> <源端口> <目标id> <目标端口>'
    const fromComp = findCompById(parts[1])
    const toComp = findCompById(parts[3])
    if (!fromComp) return `未找到源元件：${parts[1]}`
    if (!toComp) return `未找到目标元件：${parts[3]}`
    const fp = parseInt(parts[2], 10)
    const tp = parseInt(parts[4], 10)
    if (!Number.isInteger(fp) || !fromComp.outputs[fp]) return `源端口 ${parts[2]} 不存在`
    if (!Number.isInteger(tp) || !toComp.inputs[tp]) return `目标端口 ${parts[4]} 不存在`
    const dup = circuit.wires.value.some(w =>
      w.from.componentId === fromComp.id && w.from.port === fp &&
      w.to.componentId === toComp.id && w.to.port === tp)
    if (dup) return '该连线已存在'
    // 使用 circuit 的 id 计数器，避免 wire_${Date.now()} 产生重复 id
    circuit.addWire(fromComp, fp, toComp, tp)
    simulation.simulate()
    saveState()
    return `已连接 ${fromComp.id}:${fp} → ${toComp.id}:${tp}`
  }

  /**
   * 执行一条命令，返回输出文本。
   * @param {string} cmd
   * @returns {string}
   */
  function handleCommand(cmd) {
    const parts = String(cmd).trim().split(/\s+/)
    const op = (parts[0] || '').toLowerCase()
    switch (op) {
      case '':
        return ''
      case 'help':
        return HELP_TEXT
      case 'list': {
        const comps = circuit.components.value
        if (comps.length === 0) return '电路中没有元件'
        return comps.map((c, i) => {
          const id = c.id || `#${i}`
          const def = defOf(c.type)
          const name = def ? def.name : c.type
          const label = c.label ? ` “${c.label}”` : ''
          return `${id}  ${c.type}（${name}）${label}  @(${c.x},${c.y})`
        }).join('\n')
      }
      case 'types':
        return Object.keys(COMPONENT_TYPES).join(', ')
      case 'count':
        return `元件：${circuit.components.value.length}  连线：${circuit.wires.value.length}`
      case 'get':
        return cmdGet(parts[1])
      case 'set':
        return cmdSet(parts)
      case 'run':
        simulation.startSimulation()
        return '仿真已开始'
      case 'pause':
        simulation.stopSimulation()
        return '仿真已暂停'
      case 'step':
        simulation.stepSimulation()
        return '已执行单步'
      case 'reset':
        simulation.resetSimulation()
        return '仿真已复位'
      case 'clock': {
        const hz = parseInt(parts[1], 10)
        if (Number.isNaN(hz)) return '用法：clock <hz>'
        simulation.setClockSpeed(hz)
        return `时钟频率：${simulation.clockSpeed.value} Hz`
      }
      case 'probe': {
        if (!parts[1]) return '用法：probe <id>'
        const comp = findCompById(parts[1])
        if (!comp) return `未找到元件：${parts[1]}`
        const outs = comp.outputs.map((o, i) => `out[${i}]=${o.signal && o.signal !== '0' && o.signal !== '1' ? o.signal : o.value}`)
        return `${comp.type} 输出：${outs.join('  ')}`
      }
      case 'wire':
        return cmdWire(parts)
      default:
        return `未知命令：${op}。输入 help 查看帮助。`
    }
  }

  return { handleCommand, findCompById }
}
