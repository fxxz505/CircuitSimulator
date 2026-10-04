// ==================== 存档 v1 → v2 引脚迁移表（机器可读） ====================
// 由 ENGINE 对比修复前（v1）与修复后（v2）的 componentTypes.js 生成。只列引脚有变化的类型。
// 结构：TYPE: { oldInputs, newInputs, oldOutputs, newOutputs,
//               inputs:  { 旧下标: 新下标 | null },   // null = 该旧引脚的连线应丢弃
//               outputs: { 旧下标: 新下标 | null } }
// 旧下标全部列出（含不变的恒等映射）；新增引脚追加在末尾，旧存档补齐为悬空即可。
// CPU 生态条目见表末尾；ROM256 / IO_PORT 引脚未变，不在表中。
// 仅修改了 portLabels（标签）而下标不变的类型不在此表：TRISTATE、BUSSWITCH、SHIFT_REG8、ALU8 标签、各门/显示器补全标签。

export const PORT_MIGRATIONS_V1_TO_V2 = {
  DFF: { oldInputs: 2, newInputs: 4, oldOutputs: 2, newOutputs: 2, inputs: { 0: 0, 1: 1 }, outputs: { 0: 0, 1: 1 } },
  DLATCH: { oldInputs: 2, newInputs: 4, oldOutputs: 2, newOutputs: 2, inputs: { 0: 0, 1: 1 }, outputs: { 0: 0, 1: 1 } },
  MUX2: { oldInputs: 3, newInputs: 4, oldOutputs: 1, newOutputs: 1, inputs: { 0: 0, 1: 1, 2: 2 }, outputs: { 0: 0 } },
  MUX4: { oldInputs: 6, newInputs: 7, oldOutputs: 1, newOutputs: 1, inputs: { 0: 0, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5 }, outputs: { 0: 0 } },
  DEMUX2: { oldInputs: 2, newInputs: 3, oldOutputs: 2, newOutputs: 2, inputs: { 0: 0, 1: 1 }, outputs: { 0: 0, 1: 1 } },
  JKFF: { oldInputs: 3, newInputs: 5, oldOutputs: 2, newOutputs: 2, inputs: { 0: 0, 1: 1, 2: 2 }, outputs: { 0: 0, 1: 1 } },
  TFF: { oldInputs: 2, newInputs: 4, oldOutputs: 2, newOutputs: 2, inputs: { 0: 0, 1: 1 }, outputs: { 0: 0, 1: 1 } },
  SRFF: { oldInputs: 3, newInputs: 5, oldOutputs: 2, newOutputs: 2, inputs: { 0: 0, 1: 1, 2: 2 }, outputs: { 0: 0, 1: 1 } },
  DEC38: { oldInputs: 3, newInputs: 4, oldOutputs: 8, newOutputs: 8, inputs: { 0: 0, 1: 1, 2: 2 }, outputs: { 0: 0, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7 } },
  DEC24: { oldInputs: 2, newInputs: 3, oldOutputs: 4, newOutputs: 4, inputs: { 0: 0, 1: 1 }, outputs: { 0: 0, 1: 1, 2: 2, 3: 3 } },
  COUNTER4: { oldInputs: 3, newInputs: 8, oldOutputs: 4, newOutputs: 5, inputs: { 0: 0, 1: 1, 2: 2 }, outputs: { 0: 0, 1: 1, 2: 2, 3: 3 } },
  ALU4: { oldInputs: 12, newInputs: 12, oldOutputs: 6, newOutputs: 8, inputs: { 0: 0, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8, 9: 9, 10: 10, 11: 11 }, outputs: { 0: 0, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5 } },
  ADDSUB4: { oldInputs: 9, newInputs: 9, oldOutputs: 5, newOutputs: 7, inputs: { 0: 0, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8 }, outputs: { 0: 0, 1: 1, 2: 2, 3: 3, 4: 4 } },
  COUNTER8: { oldInputs: 3, newInputs: 12, oldOutputs: 8, newOutputs: 9, inputs: { 0: 0, 1: 1, 2: 2 }, outputs: { 0: 0, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7 } },
  // 追加 CIN 输入与 N/V 输出
  ALU8: { oldInputs: 19, newInputs: 20, oldOutputs: 10, newOutputs: 12, inputs: { 0: 0, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8, 9: 9, 10: 10, 11: 11, 12: 12, 13: 13, 14: 14, 15: 15, 16: 16, 17: 17, 18: 18 }, outputs: { 0: 0, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8, 9: 9 } },
  ADD8: { oldInputs: 17, newInputs: 17, oldOutputs: 9, newOutputs: 10, inputs: { 0: 0, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8, 9: 9, 10: 10, 11: 11, 12: 12, 13: 13, 14: 14, 15: 15, 16: 16 }, outputs: { 0: 0, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8 } },
  // 输出由 LT/EQ/GT 改为 GT/EQ/LT（0↔2 互换）
  COMP8: { oldInputs: 16, newInputs: 16, oldOutputs: 3, newOutputs: 3, inputs: { 0: 0, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8, 9: 9, 10: 10, 11: 11, 12: 12, 13: 13, 14: 14, 15: 15 }, outputs: { 0: 2, 1: 1, 2: 0 } },
  MUX8: { oldInputs: 11, newInputs: 12, oldOutputs: 1, newOutputs: 1, inputs: { 0: 0, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8, 9: 9, 10: 10 }, outputs: { 0: 0 } },
  DEMUX8: { oldInputs: 4, newInputs: 5, oldOutputs: 8, newOutputs: 8, inputs: { 0: 0, 1: 1, 2: 2, 3: 3 }, outputs: { 0: 0, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7 } },
  DEC4_16: { oldInputs: 4, newInputs: 5, oldOutputs: 16, newOutputs: 16, inputs: { 0: 0, 1: 1, 2: 2, 3: 3 }, outputs: { 0: 0, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8, 9: 9, 10: 10, 11: 11, 12: 12, 13: 13, 14: 14, 15: 15 } },
  ENC8_3: { oldInputs: 8, newInputs: 8, oldOutputs: 3, newOutputs: 4, inputs: { 0: 0, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7 }, outputs: { 0: 0, 1: 1, 2: 2 } },
  // 追加 IN1-IN3（多通道）
  SCOPE: { oldInputs: 1, newInputs: 4, oldOutputs: 0, newOutputs: 0, inputs: { 0: 0 }, outputs: {} },
  // 旧版 25 输入且误把 D7(#22) 当 CLK；新版 #23 WE、#24 OE、#25 CLK 追加，旧连线下标不变
  SRAM32K: { oldInputs: 25, newInputs: 26, oldOutputs: 8, newOutputs: 8, inputs: { 0: 0, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8, 9: 9, 10: 10, 11: 11, 12: 12, 13: 13, 14: 14, 15: 15, 16: 16, 17: 17, 18: 18, 19: 19, 20: 20, 21: 21, 22: 22, 23: 23, 24: 24 }, outputs: { 0: 0, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7 } },
  // 旧 #0 DUTY 实际未使用，新 #0 为 EN（悬空=使能），迁移时丢弃旧 #0 连线以保持原行为
  PWM_GENERATOR: { oldInputs: 2, newInputs: 2, oldOutputs: 1, newOutputs: 1, inputs: { 0: null, 1: 1 }, outputs: { 0: 0 } },

  // ---------- CPU / 外设（对照 /tmp/old 的 componentTypes.js 与 useSimulation.js 核实） ----------
  // CPU：旧仿真 inputs[0]=CLK、[1]=RST、[2]=STEP（标签误写为 INT；STEP=1 时 CLK 上升沿执行一条）。
  //      新版 [2]=IRQ（电平中断）、[3]=RUN（上升沿开始运行）。旧 STEP 是"允许执行"控制，与 RUN 语义最接近，
  //      若映射到 IRQ 会在 STEP 常高时反复触发中断，故 2→3（RUN）。
  //      输出：旧仿真实际写 Z/C/HALT/RUN（旧标签 IO_WR/ADDR/DATA/HALT 有误），新版下标 0-3 相同，追加 N/V。
  CPU: { oldInputs: 3, newInputs: 4, oldOutputs: 4, newOutputs: 6, inputs: { 0: 0, 1: 1, 2: 3 }, outputs: { 0: 0, 1: 1, 2: 2, 3: 3 } },
  // INSTRUCTION_EXECUTOR：旧 16 输入（标签 D0-D15，仿真只用 [0]=CLK、[1]=RST、[2]=STEP），20 输出（仿真从未驱动）。
  //      新 CLK/RST/IRQ/RUN + Q0-Q7/Z/C/HALT/RUN。STEP 同 CPU 映射到 RUN；旧 [3]（D3，无语义）与 >=4 的输入丢弃。
  //      旧输出恒为 0、没有语义，0-11 保留连线（用户接 LED 等观察用途可直接看到新输出），>=12 丢弃。
  INSTRUCTION_EXECUTOR: {
    oldInputs: 16, newInputs: 4, oldOutputs: 20, newOutputs: 12,
    inputs: { 0: 0, 1: 1, 2: 3, 3: null, 4: null, 5: null, 6: null, 7: null, 8: null, 9: null, 10: null, 11: null, 12: null, 13: null, 14: null, 15: null },
    outputs: { 0: 0, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8, 9: 9, 10: 10, 11: 11, 12: null, 13: null, 14: null, 15: null, 16: null, 17: null, 18: null, 19: null }
  },
  // IO_BRIDGE：旧输出 ACT,P0-P3 → 新 CS,A0-A3（位置不变），追加 D0-D7
  IO_BRIDGE: { oldInputs: 2, newInputs: 2, oldOutputs: 5, newOutputs: 13, inputs: { 0: 0, 1: 1 }, outputs: { 0: 0, 1: 1, 2: 2, 3: 3, 4: 4 } },
  // EXT_RAM：A0-A7/WE/CLK 不变，追加 DIN0-DIN7
  EXT_RAM: { oldInputs: 10, newInputs: 18, oldOutputs: 8, newOutputs: 8, inputs: { 0: 0, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8, 9: 9 }, outputs: { 0: 0, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7 } },
  // TIMER：IRQ 不变，追加 OUT
  TIMER: { oldInputs: 1, newInputs: 1, oldOutputs: 1, newOutputs: 2, inputs: { 0: 0 }, outputs: { 0: 0 } },
  // UART：旧仿真 inputs[0]=CLK、[1]=TX_DATA（单 bit）、[2]=TX_START（旧标签 TX_DATA/CLK/RX 有误）。
  //      新版 CLK/RST/RX：[0] 语义一致保留；[1] TX_DATA→RST 会导致误复位，[2] TX_START→RX 会被当作起始位，均丢弃。
  //      输出 TX/RX_READY 不变，追加 IRQ/TX_BUSY。
  UART: { oldInputs: 3, newInputs: 3, oldOutputs: 2, newOutputs: 4, inputs: { 0: 0, 1: null, 2: null }, outputs: { 0: 0, 1: 1 } },
}

/**
 * 实例属性迁移（行为语义变化）：返回需要写入 comp.props 的补丁，无需迁移返回 null。
 *  - CLOCKDIVIDER：v1 实际分频比为 f/(2N)，v2 修正为 f/N。为保持旧电路行为，N 加倍。
 */
export const PROP_MIGRATIONS_V1_TO_V2 = {
  CLOCKDIVIDER(comp) {
    const old = comp && comp.props && comp.props.divideBy !== undefined ? comp.props.divideBy : comp && comp.divideBy
    const n = Math.max(1, Math.floor(Number(old) || 2))
    return { divideBy: Math.min(256, n * 2) }
  },
  /** SCHMITT：v1 实现为同相直通，v2 默认反相（74HC14）。旧电路设 invert=false 保持行为 */
  SCHMITT() {
    return { invert: false }
  }
}

/**
 * 查询旧引脚在 v2 中的下标。
 * @param {string} type 元件类型
 * @param {'inputs'|'outputs'} dir
 * @param {number} oldIndex
 * @returns {number|null} 新下标；null 表示应丢弃该连线；类型未列出时原样返回
 */
export function migratePortIndex(type, dir, oldIndex) {
  const m = PORT_MIGRATIONS_V1_TO_V2[type]
  if (!m || !m[dir]) return oldIndex
  const map = m[dir]
  return Object.prototype.hasOwnProperty.call(map, oldIndex) ? map[oldIndex] : oldIndex
}
