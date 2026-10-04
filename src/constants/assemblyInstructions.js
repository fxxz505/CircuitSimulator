// 指令集文档（由 src/sim/isa.js 自动生成，请勿在此手写编码）
import {
  INSTRUCTIONS, REGISTER_NAMES, CONDITIONS, ALIASES, IRQ_VECTOR, SP_RESET,
  getInstructionDocs, decode, disassemble
} from '../sim/isa.js'

export const REGISTERS = REGISTER_NAMES

export const FORMAT_DESCRIPTIONS = {
  R: { name: 'R 寄存器型', layout: '[15:11]=00000 [10:8]=Rd [7:5]=Rs [4:0]=子功能码' },
  I: { name: 'I 立即数型', layout: '[15:11]=操作码 [10:8]=Rd [7:0]=imm8' },
  M: { name: 'M 直接地址/端口', layout: '[15:11]=操作码 [10:8]=Rd [7:0]=addr8/port8' },
  MI: { name: 'MI 寄存器间接', layout: '[15:11]=操作码 [10:8]=Rd [7:5]=Rs' },
  B: { name: 'B 跳转', layout: '[15:11]=11000 [10:8]=cond [7:0]=addr8；JMP=11100' },
  S: { name: 'S 栈/子程序', layout: 'CALL 11001 addr8；RET 11010；PUSH/POP 11011 Rd 0/1' },
  X: { name: 'X 系统', layout: '[15:11]=11111 [10:8]=子功能（HALT EI DI IRET）；NOP=0x0000' }
}

/** 文档表：[{ id, mnemonic, format, syntax, desc, flagsText, encoding }] */
export const INSTRUCTION_DOCS = getInstructionDocs()

/** 兼容旧接口：助记符 → { format, syntax, desc } */
export const INSTRUCTION_FORMATS = Object.fromEntries(
  INSTRUCTIONS.map(i => [i.id, { format: i.syntax, syntax: i.syntax, desc: i.desc, isaFormat: i.format }])
)

export const CONDITION_DOCS = CONDITIONS.map(c => ({ name: 'J' + c.name, desc: c.desc }))
export const ALIAS_DOCS = Object.entries(ALIASES).map(([k, v]) => ({ alias: k, target: v.desc || INSTRUCTIONS.find(i => i.id === v.id)?.syntax }))

export const ISA_SUMMARY = [
  '16 位指令字；8 个 8 位寄存器 R0-R7，R7 兼作 SP（复位 0x' + SP_RESET.toString(16).toUpperCase() + '，向下增长）',
  '标志 Z(零) C(进位；减法/比较时 C=无借位) N(负) V(有符号溢出)',
  '程序 ROM 256 字；数据 RAM 256 字节（栈也在其中）；I/O 256 个独立端口（IN/OUT）',
  '中断：EI 后 IRQ 有效时在指令边界压栈 PC、FLAGS 并跳转到 0x' + IRQ_VECTOR.toString(16).padStart(2, '0') + '；IRET 返回；HALT 可被中断唤醒',
  '伪指令：.org .db .dw .equ；注释 ; 或 //；数字 0x1F / 1Fh / 0b101 / 十进制 / \'A\''
]

export { decode, disassemble }
