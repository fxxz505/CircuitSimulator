// ==================== 内置示例电路库 ====================
// 每个示例提供 build(circuit) 函数，用 addComponent/addWire 编程式搭建，
// 保证元件初始化逻辑（端口、状态）与手动放置完全一致。
// 端口约定参见 componentTypes.js 中各元件的 portLabels。

import { buildGateCpu } from './gateCpu.js'
import { assembleOrThrow } from '../sim/assembler.js'

export const EXAMPLE_CIRCUITS = [
  {
    id: 'half-adder',
    name: '半加器',
    icon: '➕',
    difficulty: '入门',
    description: '两个一位二进制数相加：XOR 输出本位和 S，AND 输出进位 C。拨动两个开关观察结果。',
    build(circuit) {
      const a = circuit.addComponent('SWITCH', 100, 120)
      const b = circuit.addComponent('SWITCH', 100, 280)
      const xor = circuit.addComponent('XOR', 320, 120)
      const and = circuit.addComponent('AND', 320, 260)
      const ledS = circuit.addComponent('LED', 540, 120)
      const ledC = circuit.addComponent('LED', 540, 260)
      a.label = 'A'
      b.label = 'B'
      ledS.label = 'S · 本位和'
      ledC.label = 'C · 进位'
      circuit.addComponent('TEXT', 100, 20, '半加器：S = A ⊕ B（本位和），C = A · B（进位）')
      circuit.addWire(a, 0, xor, 1, [{ x: 200, y: 140 }, { x: 200, y: 160 }])
      circuit.addWire(b, 0, xor, 0, [
        { x: 180, y: 300 }, { x: 180, y: 220 }, { x: 80, y: 220 },
        { x: 80, y: 80 }, { x: 300, y: 80 }, { x: 300, y: 140 }
      ])
      circuit.addWire(a, 0, and, 0, [{ x: 200, y: 140 }, { x: 200, y: 280 }])
      circuit.addWire(b, 0, and, 1)
      circuit.addWire(xor, 0, ledS, 0)
      circuit.addWire(and, 0, ledC, 0)
    }
  },
  {
    id: 'full-adder',
    name: '全加器（门级）',
    icon: '🧮',
    difficulty: '入门',
    description: '带进位输入的一位全加器，由两个半加器 + 一个或门组成。S = A⊕B⊕Cin，Cout = AB + Cin(A⊕B)。',
    build(circuit) {
      const a = circuit.addComponent('SWITCH', 80, 80)
      const b = circuit.addComponent('SWITCH', 80, 220)
      const cin = circuit.addComponent('SWITCH', 80, 360)
      const xor1 = circuit.addComponent('XOR', 300, 100)
      const xor2 = circuit.addComponent('XOR', 520, 140)
      const and1 = circuit.addComponent('AND', 300, 260)
      const and2 = circuit.addComponent('AND', 520, 300)
      const or1 = circuit.addComponent('OR', 720, 280)
      const ledS = circuit.addComponent('LED', 740, 120)
      const ledCout = circuit.addComponent('LED', 920, 280)
      circuit.addComponent('TEXT', 80, 0, '全加器：两个半加器级联，OR 合并进位')
      circuit.addWire(a, 0, xor1, 0)
      circuit.addWire(b, 0, xor1, 1)
      circuit.addWire(xor1, 0, xor2, 0)
      circuit.addWire(cin, 0, xor2, 1)
      circuit.addWire(xor2, 0, ledS, 0)
      circuit.addWire(a, 0, and1, 0)
      circuit.addWire(b, 0, and1, 1)
      circuit.addWire(xor1, 0, and2, 0)
      circuit.addWire(cin, 0, and2, 1)
      circuit.addWire(and1, 0, or1, 0)
      circuit.addWire(and2, 0, or1, 1)
      circuit.addWire(or1, 0, ledCout, 0)
    }
  },
  {
    id: 'sr-latch',
    name: 'SR 锁存器（NOR）',
    icon: '🔒',
    difficulty: '进阶',
    description: '两个 NOR 门交叉耦合构成的基本存储单元。S=1 置位，R=1 复位，都为 0 时保持——这就是"记忆"的最小实现。',
    build(circuit) {
      const s = circuit.addComponent('SWITCH', 100, 100)
      const r = circuit.addComponent('SWITCH', 100, 320)
      const nor1 = circuit.addComponent('NOR', 360, 120)   // 输出 Q̄
      const nor2 = circuit.addComponent('NOR', 360, 300)   // 输出 Q
      const ledQb = circuit.addComponent('LED', 600, 120)
      const ledQ = circuit.addComponent('LED', 600, 300)
      circuit.addComponent('TEXT', 100, 20, 'SR 锁存器：上 NOR 输出 Q̄，下 NOR 输出 Q。S 置位 / R 复位 / 同 0 保持')
      circuit.addWire(s, 0, nor1, 0)
      circuit.addWire(nor2, 0, nor1, 1)   // Q 反馈到上 NOR
      circuit.addWire(r, 0, nor2, 1)
      circuit.addWire(nor1, 0, nor2, 0)   // Q̄ 反馈到下 NOR
      circuit.addWire(nor1, 0, ledQb, 0)
      circuit.addWire(nor2, 0, ledQ, 0)
    }
  },
  {
    id: 'dff-divider',
    name: 'D 触发器二分频',
    icon: '⏱',
    difficulty: '进阶',
    description: '把 Q̄ 接回 D 输入，每个时钟上升沿翻转一次输出——输出频率是时钟的一半。点击"开始仿真"观察两个 LED 的闪烁节奏。',
    build(circuit) {
      const clk = circuit.addComponent('CLOCK', 100, 180)
      clk.frequency = 2
      const dff = circuit.addComponent('DFF', 340, 160)
      const ledClk = circuit.addComponent('LED', 340, 340)
      const ledQ = circuit.addComponent('LED', 580, 160)
      circuit.addComponent('TEXT', 100, 60, 'D 触发器二分频：Q̄→D，每个上升沿翻转。下 LED 为原时钟，右 LED 为二分频输出')
      circuit.addWire(clk, 0, dff, 1)     // CLK
      circuit.addWire(dff, 1, dff, 0)     // Q̄ → D
      circuit.addWire(dff, 0, ledQ, 0)    // Q → LED
      circuit.addWire(clk, 0, ledClk, 0)
    }
  },
  {
    id: 'counter-display',
    name: '4 位计数器 + 数码管',
    icon: '🔢',
    difficulty: '进阶',
    description: '时钟驱动 4 位计数器 0→F 循环计数，数码管实时显示十六进制值。RST 开关拨到 1 复位归零。',
    build(circuit) {
      const up = circuit.addComponent('CONST1', 80, 100)
      const clk = circuit.addComponent('CLOCK', 80, 220)
      clk.frequency = 2
      const rst = circuit.addComponent('SWITCH', 80, 360)
      const cnt = circuit.addComponent('COUNTER4', 340, 180)
      const seg = circuit.addComponent('SEGDISPLAY1', 600, 200)
      circuit.addComponent('TEXT', 80, 20, '4 位计数器：CONST1 设为加计数，时钟每拍 +1，数码管显示 0~F。RST=1 归零')
      circuit.addWire(up, 0, cnt, 0)      // UP/DOWN = 1（加计数）
      circuit.addWire(clk, 0, cnt, 1)     // CLK
      circuit.addWire(rst, 0, cnt, 2)     // RST
      circuit.addWire(cnt, 0, seg, 0)     // Q0..Q3 → 数码管
      circuit.addWire(cnt, 1, seg, 1)
      circuit.addWire(cnt, 2, seg, 2)
      circuit.addWire(cnt, 3, seg, 3)
    }
  },
  {
    id: 'gate-cpu',
    name: '基础元件 CPU · 2 位累加器',
    icon: '⚙️',
    difficulty: '进阶',
    description: '用 D 触发器、逻辑门和选择器搭建。开关关为加一，开为减一。运行三个上升沿后停机，默认输出 3。',
    build: buildGateCpu
  },
  {
    id: 'cpu-add',
    name: 'CPU 加法与端口输出',
    icon: '🖥️',
    difficulty: '进阶',
    description: '单步三次后 R0 = 5，第四步将结果写到端口 0x90，Q0、Q2 点亮。第五步停机。复位后可重复实验。',
    build(circuit) {
      const rom = circuit.addComponent('ROM256', 60, 100)
      rom.assemblySource = 'LDI R0, 2\nLDI R1, 3\nADD R0, R1\nOUT R0, 0x90\nHALT'
      assembleOrThrow(rom.assemblySource).words.forEach((word, i) => { rom.state[i] = word })
      const cpu = circuit.addComponent('CPU', 300, 100)
      cpu.props.romId = rom.id
      const gpio = circuit.addComponent('IO_PORT', 540, 100)
      gpio.props.cpuId = cpu.id
      circuit.addComponent('TEXT', 60, 30, '2 + 3 = 5  ·  ROM → CPU → GPIO 0x90  ·  从上到下为低三位')
      for (let bit = 0; bit < 3; bit++) {
        const led = circuit.addComponent('LED', 780, 100 + bit * 90)
        led.label = `Q${bit}`
        circuit.addWire(gpio, bit, led, 0)
      }
    }
  }
]
