// 引擎测试公共工具：用 useCircuit + useSimulation 搭电路，开关驱动输入引脚
import { useCircuit } from '../src/composables/useCircuit'
import { useSimulation } from '../src/composables/useSimulation'

export function newBench() {
  const circuit = useCircuit()
  const sim = useSimulation(circuit)
  return { circuit, sim }
}

/**
 * 被测元件 + 每个输入一个开关。
 * @param {string} type
 * @param {{ props?: object, connect?: number[], bench?: object }} opts connect 省略=全部输入接开关
 */
export function rig(type, opts = {}) {
  const { circuit, sim } = opts.bench || newBench()
  const comp = circuit.addComponent(type, 400, 0)
  if (!comp) throw new Error('未知类型 ' + type)
  if (opts.props) Object.assign(comp.props, opts.props)
  const sws = []
  for (let i = 0; i < comp.inputs.length; i++) {
    if (opts.connect && !opts.connect.includes(i)) { sws.push(null); continue }
    const s = circuit.addComponent('SWITCH', 0, i * 60)
    circuit.addWire(s, 0, comp, i)
    sws.push(s)
  }
  const r = {
    circuit, sim, comp, sws,
    set(i, v) {
      if (!sws[i]) throw new Error(`${type} 输入 ${i} 未接开关`)
      sws[i].state = v ? 1 : 0
      return r
    },
    bus(start, n, val) {
      for (let k = 0; k < n; k++) r.set(start + k, (val >> k) & 1)
      return r
    },
    run() { sim.simulate(); return r },
    out(j) { return comp.outputs[j].value },
    sig(j) { return comp.outputs[j].signal },
    outs() { return comp.outputs.map(o => o.value) },
    outNum(start, n) {
      let v = 0
      for (let k = 0; k < n; k++) if (comp.outputs[start + k].value) v |= 1 << k
      return v
    },
    /** 时钟上升沿（结束时 CLK=1） */
    pulse(clk) { r.set(clk, 0).run(); r.set(clk, 1).run(); return r },
    /** 时钟下降沿（结束时 CLK=0） */
    fall(clk) { r.set(clk, 1).run(); r.set(clk, 0).run(); return r }
  }
  sim.simulate()
  return r
}

/** 与 Canvas 行为一致地设置开关 */
export function setSwitch(sw, v) {
  sw.state = v ? 1 : 0
}
