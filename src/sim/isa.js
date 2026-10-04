// ==================== 8 位教学 CPU 指令集（唯一 ISA 表） ====================
// 编码、解码、反汇编、汇编器、执行器与文档均以本文件为准。
//
// 指令字 16 位：[15:11] 操作码 | [10:8] Rd/cond/子功能 | [7:0] 操作数
// 寄存器：R0-R7（8 位），R7 兼作栈指针 SP（复位值 0xFF，向下增长，栈位于数据 RAM）
// 标志：Z 零、C 进位（减法/比较时 C = 无借位）、N 负（bit7）、V 有符号溢出
// 地址空间：程序 ROM 256 字（PC 8 位）；数据 RAM 256 字节；I/O 端口 256 个（独立空间）
// 中断：IE=1 且 IRQ 有效时，在指令边界压栈 PC、FLAGS，清 IE，跳转到固定向量 0x02
//
// 格式：
//   R  : 00000 Rd Rs[7:5] func[4:0]      寄存器运算（func=0 且全 0 即 NOP=0x0000）
//   I  : 01000-01110 Rd imm8             立即数运算
//   M  : 10000-10011 Rd addr8            LD/ST 数据 RAM 直接地址、IN/OUT 端口
//   MI : 10100-10110 Rd Rs[7:5]          LD/ST [Rs] 间接寻址、LDP 读程序 ROM
//   B  : 11000 cond addr8 / 11100 addr8  条件跳转 Jcc / 无条件 JMP
//   S  : 11001-11011                     CALL / RET / PUSH / POP
//   X  : 11111 sub[10:8]                 HALT EI DI IRET

export const REGISTER_NAMES = ['R0', 'R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7']
export const SP_INDEX = 7
export const IRQ_VECTOR = 0x02
export const RESET_VECTOR = 0x00
export const SP_RESET = 0xFF
export const PROG_SIZE = 256
export const DATA_SIZE = 256

// FLAGS 字节布局（中断压栈 / PUSHF 用）
export const FLAG_BITS = { Z: 0, C: 1, N: 2, V: 3 }

export function packFlags(f) {
  return ((f.Z ? 1 : 0) << FLAG_BITS.Z) | ((f.C ? 1 : 0) << FLAG_BITS.C) |
    ((f.N ? 1 : 0) << FLAG_BITS.N) | ((f.V ? 1 : 0) << FLAG_BITS.V)
}
export function unpackFlags(b) {
  return {
    Z: !!((b >> FLAG_BITS.Z) & 1), C: !!((b >> FLAG_BITS.C) & 1),
    N: !!((b >> FLAG_BITS.N) & 1), V: !!((b >> FLAG_BITS.V) & 1)
  }
}

// 条件码（B 格式 [10:8]）
export const CONDITIONS = [
  { code: 0, name: 'EQ', desc: '相等 / 为零（Z=1）', test: f => f.Z },
  { code: 1, name: 'NE', desc: '不等 / 非零（Z=0）', test: f => !f.Z },
  { code: 2, name: 'CS', desc: '进位置位 / 无符号 ≥（C=1）', test: f => f.C },
  { code: 3, name: 'CC', desc: '进位清除 / 无符号 <（C=0）', test: f => !f.C },
  { code: 4, name: 'MI', desc: '负数（N=1）', test: f => f.N },
  { code: 5, name: 'PL', desc: '非负（N=0）', test: f => !f.N },
  { code: 6, name: 'VS', desc: '溢出（V=1）', test: f => f.V },
  { code: 7, name: 'VC', desc: '无溢出（V=0）', test: f => !f.V }
]

export const OP = {
  R: 0b00000,
  LDI: 0b01000, ADDI: 0b01001, SUBI: 0b01010, ANDI: 0b01011, ORI: 0b01100, XORI: 0b01101, CMPI: 0b01110,
  LD: 0b10000, ST: 0b10001, IN: 0b10010, OUT: 0b10011,
  LDX: 0b10100, STX: 0b10101, LDP: 0b10110,
  JCC: 0b11000, CALL: 0b11001, RET: 0b11010, STACK: 0b11011, JMP: 0b11100,
  X: 0b11111
}

// 标志影响记号：'*' 按结果更新，'0' 清零，'-' 不变
const ARITH = { Z: '*', C: '*', N: '*', V: '*' }
const LOGIC = { Z: '*', C: '0', N: '*', V: '0' }
const SHIFT = { Z: '*', C: '*', N: '*', V: '0' }
const NONE = { Z: '-', C: '-', N: '-', V: '-' }
const ALLRESTORE = { Z: 'r', C: 'r', N: 'r', V: 'r' }

// operands 说明：
//   rd / rs     寄存器
//   imm8        立即数 -128..255
//   addr        数据 RAM 地址 [0..255]，写作 [expr]
//   port        端口号 0..255
//   ind         间接地址 [Rs]
//   target      程序地址 0..255（标签）
const T = []
function def(o) { T.push(o); return o }

// ---- X / NOP ----
def({ id: 'NOP', mnemonic: 'NOP', format: 'X', fixed: 0x0000, operands: [], syntax: 'NOP', desc: '空操作（机器码 0x0000）', flags: NONE })
// ---- R 格式 ----
const R_OPS = [
  ['MOV', 1, ['rd', 'rs'], 'Rd ← Rs', NONE],
  ['ADD', 2, ['rd', 'rs'], 'Rd ← Rd + Rs', ARITH],
  ['ADC', 3, ['rd', 'rs'], 'Rd ← Rd + Rs + C', ARITH],
  ['SUB', 4, ['rd', 'rs'], 'Rd ← Rd − Rs（C=无借位）', ARITH],
  ['SBC', 5, ['rd', 'rs'], 'Rd ← Rd − Rs − (1−C)', ARITH],
  ['AND', 6, ['rd', 'rs'], 'Rd ← Rd & Rs', LOGIC],
  ['OR', 7, ['rd', 'rs'], 'Rd ← Rd | Rs', LOGIC],
  ['XOR', 8, ['rd', 'rs'], 'Rd ← Rd ^ Rs', LOGIC],
  ['CMP', 9, ['rd', 'rs'], '计算 Rd − Rs，只设置标志', ARITH],
  ['SHL', 10, ['rd'], '逻辑左移，C ← bit7', SHIFT],
  ['SHR', 11, ['rd'], '逻辑右移，C ← bit0', SHIFT],
  ['SAR', 12, ['rd'], '算术右移（保留符号位），C ← bit0', SHIFT],
  ['ROL', 13, ['rd'], '循环左移，bit7 → bit0 且 → C', SHIFT],
  ['ROR', 14, ['rd'], '循环右移，bit0 → bit7 且 → C', SHIFT],
  ['NOT', 15, ['rd'], 'Rd ← ~Rd', LOGIC],
  ['NEG', 16, ['rd'], 'Rd ← 0 − Rd（二进制补码取负）', ARITH]
]
for (const [m, func, ops, desc, flags] of R_OPS) {
  def({ id: m, mnemonic: m, format: 'R', opcode: OP.R, func, operands: ops,
    syntax: ops.length === 2 ? `${m} Rd, Rs` : `${m} Rd`, desc, flags })
}
// ---- I 格式 ----
const I_OPS = [
  ['LDI', 'Rd ← imm8', NONE],
  ['ADDI', 'Rd ← Rd + imm8', ARITH],
  ['SUBI', 'Rd ← Rd − imm8（C=无借位）', ARITH],
  ['ANDI', 'Rd ← Rd & imm8', LOGIC],
  ['ORI', 'Rd ← Rd | imm8', LOGIC],
  ['XORI', 'Rd ← Rd ^ imm8', LOGIC],
  ['CMPI', '计算 Rd − imm8，只设置标志', ARITH]
]
for (const [m, desc, flags] of I_OPS) {
  def({ id: m, mnemonic: m, format: 'I', opcode: OP[m], operands: ['rd', 'imm8'], syntax: `${m} Rd, imm8`, desc, flags })
}
// ---- M 格式 ----
def({ id: 'LD', mnemonic: 'LD', format: 'M', opcode: OP.LD, operands: ['rd', 'addr'], syntax: 'LD Rd, [addr]', desc: 'Rd ← RAM[addr]', flags: NONE })
def({ id: 'ST', mnemonic: 'ST', format: 'M', opcode: OP.ST, operands: ['rd', 'addr'], syntax: 'ST Rs, [addr]', desc: 'RAM[addr] ← Rs', flags: NONE })
def({ id: 'IN', mnemonic: 'IN', format: 'M', opcode: OP.IN, operands: ['rd', 'port'], syntax: 'IN Rd, port', desc: 'Rd ← I/O[port]（读端口）', flags: NONE })
def({ id: 'OUT', mnemonic: 'OUT', format: 'M', opcode: OP.OUT, operands: ['rd', 'port'], syntax: 'OUT Rs, port', desc: 'I/O[port] ← Rs（产生一次写事件）', flags: NONE })
// ---- MI 格式 ----
def({ id: 'LDX', mnemonic: 'LD', format: 'MI', opcode: OP.LDX, operands: ['rd', 'ind'], syntax: 'LD Rd, [Rs]', desc: 'Rd ← RAM[Rs]（寄存器间接）', flags: NONE })
def({ id: 'STX', mnemonic: 'ST', format: 'MI', opcode: OP.STX, operands: ['rd', 'ind'], syntax: 'ST Rd, [Rs]', desc: 'RAM[Rs] ← Rd（寄存器间接）', flags: NONE })
def({ id: 'LDP', mnemonic: 'LDP', format: 'MI', opcode: OP.LDP, operands: ['rd', 'ind'], syntax: 'LDP Rd, [Rs]', desc: 'Rd ← ROM[Rs] 低 8 位（读取 .db 常量表）', flags: NONE })
// ---- B 格式 ----
for (const c of CONDITIONS) {
  def({ id: 'J' + c.name, mnemonic: 'J' + c.name, format: 'B', opcode: OP.JCC, cond: c.code, operands: ['target'],
    syntax: `J${c.name} label`, desc: `若${c.desc}则跳转`, flags: NONE })
}
def({ id: 'JMP', mnemonic: 'JMP', format: 'B', opcode: OP.JMP, operands: ['target'], syntax: 'JMP label', desc: '无条件跳转（AL）', flags: NONE })
// ---- S 格式 ----
def({ id: 'CALL', mnemonic: 'CALL', format: 'S', opcode: OP.CALL, operands: ['target'], syntax: 'CALL label', desc: '压栈返回地址，跳转到子程序', flags: NONE })
def({ id: 'RET', mnemonic: 'RET', format: 'S', opcode: OP.RET, operands: [], syntax: 'RET', desc: '从栈弹出 PC，返回', flags: NONE })
def({ id: 'PUSH', mnemonic: 'PUSH', format: 'S', opcode: OP.STACK, low: 0, operands: ['rd'], syntax: 'PUSH Rs', desc: 'RAM[SP] ← Rs，SP ← SP−1', flags: NONE })
def({ id: 'POP', mnemonic: 'POP', format: 'S', opcode: OP.STACK, low: 1, operands: ['rd'], syntax: 'POP Rd', desc: 'SP ← SP+1，Rd ← RAM[SP]', flags: NONE })
// ---- X 格式 ----
def({ id: 'HALT', mnemonic: 'HALT', format: 'X', opcode: OP.X, sub: 0, operands: [], syntax: 'HALT', desc: '停机；IE=1 时可被中断唤醒', flags: NONE })
def({ id: 'EI', mnemonic: 'EI', format: 'X', opcode: OP.X, sub: 1, operands: [], syntax: 'EI', desc: '开中断（IE ← 1）', flags: NONE })
def({ id: 'DI', mnemonic: 'DI', format: 'X', opcode: OP.X, sub: 2, operands: [], syntax: 'DI', desc: '关中断（IE ← 0）', flags: NONE })
def({ id: 'IRET', mnemonic: 'IRET', format: 'X', opcode: OP.X, sub: 3, operands: [], syntax: 'IRET', desc: '弹出 FLAGS 与 PC，IE ← 1', flags: ALLRESTORE })

export const INSTRUCTIONS = Object.freeze(T)
export const INSTRUCTION_BY_ID = Object.freeze(Object.fromEntries(T.map(i => [i.id, i])))

// 汇编器别名：别名 → { id, 额外操作数 }
export const ALIASES = Object.freeze({
  JZ: { id: 'JEQ' }, JNZ: { id: 'JNE' },
  JC: { id: 'JCS' }, JHS: { id: 'JCS' }, JNC: { id: 'JCC' }, JLO: { id: 'JCC' },
  JAL: { id: 'JMP' },
  INC: { id: 'ADDI', append: 1, desc: 'INC Rd = ADDI Rd, 1' },
  DEC: { id: 'SUBI', append: 1, desc: 'DEC Rd = SUBI Rd, 1' },
  CLR: { id: 'XOR', dup: true, desc: 'CLR Rd = XOR Rd, Rd' }
})

// 汇编器用：助记符 → 候选指令（LD/ST 有 M 与 MI 两种寻址）
export const MNEMONIC_TABLE = (() => {
  const m = {}
  for (const i of T) (m[i.mnemonic] = m[i.mnemonic] || []).push(i)
  return Object.freeze(m)
})()

// 已废弃的旧助记符 → 提示
export const LEGACY_HINTS = Object.freeze({
  LOAD: '旧指令 LOAD 已废弃：读数据 RAM 用 LD Rd,[addr]，读端口用 IN Rd,port',
  STORE: '旧指令 STORE 已废弃：写数据 RAM 用 ST Rs,[addr]，写端口用 OUT Rs,port',
  LDI8: '旧指令 LDI8 已合并到 LDI（立即数为 8 位）',
  INT: '软件中断 INT 已移除；IRQ 引脚/外设中断固定跳转到 0x02'
})

// ---------- 编码 ----------
function chk(v, max, what) {
  if (!Number.isInteger(v) || v < 0 || v > max) throw new RangeError(`${what} 超出范围: ${v}`)
  return v
}

/** encode('ADD', {rd:1, rs:2}) → 16 位字 */
export function encode(id, f = {}) {
  const ins = INSTRUCTION_BY_ID[id]
  if (!ins) throw new Error(`未知指令: ${id}`)
  const rd = () => chk(f.rd ?? 0, 7, '寄存器')
  const rs = () => chk(f.rs ?? 0, 7, '寄存器')
  const b8 = (k) => chk((f[k] ?? 0), 255, k === 'imm' ? '立即数' : '地址')
  switch (ins.format) {
    case 'R':
      return (OP.R << 11) | (rd() << 8) | ((ins.operands.length === 2 ? rs() : 0) << 5) | ins.func
    case 'I':
      return (ins.opcode << 11) | (rd() << 8) | b8('imm')
    case 'M':
      return (ins.opcode << 11) | (rd() << 8) | b8(ins.id === 'IN' || ins.id === 'OUT' ? 'port' : 'addr')
    case 'MI':
      return (ins.opcode << 11) | (rd() << 8) | (rs() << 5)
    case 'B':
      return ins.opcode === OP.JCC
        ? (OP.JCC << 11) | (ins.cond << 8) | b8('addr')
        : (OP.JMP << 11) | b8('addr')
    case 'S':
      if (ins.id === 'CALL') return (OP.CALL << 11) | b8('addr')
      if (ins.id === 'RET') return OP.RET << 11
      return (OP.STACK << 11) | (rd() << 8) | ins.low
    case 'X':
      if (ins.id === 'NOP') return 0
      return (OP.X << 11) | (ins.sub << 8)
  }
  throw new Error('无法编码: ' + id)
}

// ---------- 解码 ----------
const R_BY_FUNC = {}
const BY_OPCODE = {}
const X_BY_SUB = {}
for (const i of T) {
  if (i.format === 'R') R_BY_FUNC[i.func] = i
  else if (i.format === 'X') { if (i.id !== 'NOP') X_BY_SUB[i.sub] = i }
  else if (i.opcode !== OP.JCC && i.opcode !== OP.STACK) BY_OPCODE[i.opcode] = i
}
const J_BY_COND = Object.fromEntries(CONDITIONS.map(c => [c.code, INSTRUCTION_BY_ID['J' + c.name]]))

/**
 * decode(word) → { ins, id, mnemonic, format, rd, rs, imm, addr, port, cond, valid, word }
 * 非法编码返回 valid=false、id='ILLEGAL'
 */
export function decode(word) {
  word &= 0xFFFF
  const op = word >> 11
  const rd = (word >> 8) & 7
  const rs = (word >> 5) & 7
  const low = word & 0xFF
  const base = { word, rd, rs, imm: low, addr: low, port: low, cond: rd, valid: true }
  let ins = null
  if (word === 0) ins = INSTRUCTION_BY_ID.NOP
  else if (op === OP.R) ins = R_BY_FUNC[word & 0x1F] || null
  else if (op === OP.JCC) ins = J_BY_COND[rd]
  else if (op === OP.STACK) ins = (low === 0) ? INSTRUCTION_BY_ID.PUSH : (low === 1 ? INSTRUCTION_BY_ID.POP : null)
  else if (op === OP.X) ins = X_BY_SUB[rd] || null
  else ins = BY_OPCODE[op] || null
  if (!ins) return { ...base, ins: null, id: 'ILLEGAL', mnemonic: '???', format: '?', valid: false }
  return { ...base, ins, id: ins.id, mnemonic: ins.mnemonic, format: ins.format }
}

const hex2 = v => '0x' + (v & 0xFF).toString(16).toUpperCase().padStart(2, '0')
const hex4 = v => '0x' + (v & 0xFFFF).toString(16).toUpperCase().padStart(4, '0')

/**
 * 反汇编一个字。opts.symbols: { addr: name } 可选，用于把跳转目标显示为标签。
 */
export function disassemble(word, opts = {}) {
  const d = decode(word)
  if (!d.valid) return `.dw ${hex4(word)}`
  const R = REGISTER_NAMES
  const sym = (a) => (opts.symbols && opts.symbols[a] != null) ? opts.symbols[a] : hex2(a)
  const ins = d.ins
  switch (ins.format) {
    case 'R': return ins.operands.length === 2 ? `${ins.mnemonic} ${R[d.rd]}, ${R[d.rs]}` : `${ins.mnemonic} ${R[d.rd]}`
    case 'I': return `${ins.mnemonic} ${R[d.rd]}, ${hex2(d.imm)}`
    case 'M':
      if (ins.id === 'IN' || ins.id === 'OUT') return `${ins.mnemonic} ${R[d.rd]}, ${hex2(d.port)}`
      return `${ins.mnemonic} ${R[d.rd]}, [${hex2(d.addr)}]`
    case 'MI': return `${ins.mnemonic} ${R[d.rd]}, [${R[d.rs]}]`
    case 'B': return `${ins.mnemonic} ${sym(d.addr)}`
    case 'S':
      if (ins.id === 'CALL') return `CALL ${sym(d.addr)}`
      if (ins.id === 'RET') return 'RET'
      return `${ins.mnemonic} ${R[d.rd]}`
    case 'X': return ins.mnemonic
  }
  return '???'
}

/** 文档用：按格式分组的指令元数据（助记符、格式、语法、说明、标志影响、编码模板） */
export function getInstructionDocs() {
  return T.map(i => ({
    id: i.id,
    mnemonic: i.mnemonic,
    format: i.format,
    syntax: i.syntax,
    desc: i.desc,
    flags: i.flags,
    flagsText: ['Z', 'C', 'N', 'V'].map(k => `${k}${i.flags[k]}`).join(' '),
    encoding: encodingTemplate(i)
  }))
}

function encodingTemplate(i) {
  const b5 = v => v.toString(2).padStart(5, '0')
  switch (i.format) {
    case 'R': return `00000 ddd sss ${i.func.toString(2).padStart(5, '0')}`
    case 'I': return `${b5(i.opcode)} ddd iiiiiiii`
    case 'M': return `${b5(i.opcode)} ddd aaaaaaaa`
    case 'MI': return `${b5(i.opcode)} ddd sss 00000`
    case 'B': return i.opcode === OP.JCC ? `11000 ${i.cond.toString(2).padStart(3, '0')} aaaaaaaa` : '11100 000 aaaaaaaa'
    case 'S':
      if (i.id === 'CALL') return '11001 000 aaaaaaaa'
      if (i.id === 'RET') return '11010 000 00000000'
      return `11011 ddd 0000000${i.low}`
    case 'X': return i.id === 'NOP' ? '00000 000 00000000' : `11111 ${i.sub.toString(2).padStart(3, '0')} 00000000`
  }
  return ''
}
