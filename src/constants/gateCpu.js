import { getInputPortPos, getOutputPortPos } from '../canvas/geometry/portLayout.js'

// A two-bit accumulator machine. Only ordinary components are saved; there is
// no interpreter or special tick handler behind this example.
export function buildGateCpu(circuit) {
  const part = (type, x, y, label) => {
    const c = circuit.addComponent(type, x, y)
    c.label = label
    return c
  }
  const wire = (a, b, pin, via = [], out = 0) => {
    const start = getOutputPortPos(a, out)
    const end = getInputPortPos(b, pin)
    const points = via.map(([x, y]) => ({ x, y }))
    if (points.length) {
      points.unshift({ x: points[0].x, y: start.y })
      points.push({ x: points.at(-1).x, y: end.y })
    }
    circuit.addWire(a, out, b, pin, points.filter((p, i) => !i || p.x !== points[i - 1].x || p.y !== points[i - 1].y))
  }
  circuit.addComponent('TEXT', 0, 0, '01   程序计数器 · 地址 11 停机')
  circuit.addComponent('TEXT', 440, 0, '02   指令开关 · 关 +1 / 开 −1')
  circuit.addComponent('TEXT', 880, 0, '03   累加器 · 上低位 / 下高位')
  const clk = part('CLOCK', 20, 500, 'CLK')
  clk.frequency = 2
  const pc0 = part('DFF', 220, 120, 'PC0')
  const pc1 = part('DFF', 220, 300, 'PC1')
  const next = part('XOR', 60, 300, '下一地址')
  const stop = part('AND', 240, 500, '地址 11')
  const run = part('NOT', 220, 640, '运行使能')
  const halt = part('LED', 420, 500, 'HALT')
  halt.props.color = 'green'
  const rom = part('MUX4', 640, 180, '取指')
  const carry = part('XOR', 820, 300, '进位 / 借位')
  const sum = part('XOR', 980, 300, '高位和')
  const lo = part('DFF', 1100, 120, 'ACC0')
  const hi = part('DFF', 1100, 300, 'ACC1')
  const bit0 = part('LED', 1240, 140, '位 0 · 1')
  const bit1 = part('LED', 1240, 320, '位 1 · 2')
  // PC' = PC + 1; freeze the oscillator after fetching address 11.
  wire(pc0, pc0, 0, [[360, 80], [180, 80]], 1)
  wire(pc0, next, 0, [[340, 260], [20, 260]])
  wire(pc1, next, 1, [[360, 440], [0, 440]])
  wire(next, pc1, 0)
  wire(pc0, stop, 0, [[340, 460], [180, 460]])
  wire(pc1, stop, 1, [[360, 480], [140, 480]])
  wire(stop, halt, 0)
  wire(stop, run, 0, [[340, 600], [180, 600]])
  wire(run, clk, 0, [[360, 740], [-20, 740]])
  wire(clk, pc0, 1, [[100, 580], [160, 580]])
  wire(clk, pc1, 1, [[100, 580], [200, 580]])
  wire(clk, lo, 1, [[100, 580], [760, 580], [760, 160]])
  wire(clk, hi, 1, [[100, 580], [1080, 580]])
  // Each switch stores a one-bit instruction. The fourth address never clocks.
  for (let i = 0; i < 3; i++) {
    const sw = part('SWITCH', 440, [100, 200, 340][i], `指令 ${i.toString(2).padStart(2, '0')}`)
    wire(sw, rom, i, [[580 - 20 * i, 200 + i * 20]])
  }
  wire(pc0, rom, 4, [[380, 400], [600, 400]])
  wire(pc1, rom, 5, [[400, 420], [620, 420]])
  // ACC0 always toggles. ACC1 toggles on ACC0 XOR instruction.
  wire(rom, carry, 0, [[780, 320]])
  wire(lo, lo, 0, [[1200, 80], [1080, 80]], 1)
  wire(lo, carry, 1, [[1220, 260], [800, 260]])
  wire(carry, sum, 0)
  wire(hi, sum, 1, [[1220, 440], [940, 440]])
  wire(sum, hi, 0)
  wire(lo, bit0, 0)
  wire(hi, bit1, 0)
  circuit.addComponent('TEXT', 480, 640, '默认程序：+1 → +1 → +1 → HALT\n每个上升沿执行一条，结果按模 4 循环。')
  circuit.addComponent('TEXT', 900, 640, '先重置仿真，再拨开关，点击开始。\n看右侧两灯：上灯值 1，下灯值 2。')
}
