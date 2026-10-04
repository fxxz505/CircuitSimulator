// ==================== 两遍汇编器 ====================
// 语法：
//   label:                      标签（区分大小写），可与指令同行：loop: SUBI R0, 1
//   MNEMONIC op1, op2           助记符/寄存器不区分大小写
//   ; 注释   // 注释
//   .org expr                   设置汇编地址
//   .db v1, v2, "str"           每个值占一个 16 位字（0..255 或 -128..-1）
//   .dw v1, v2                  16 位字（0..0xFFFF）
//   .equ NAME, expr             符号常量（也可写作 .equ NAME expr）
// 数字：0x1F / 1Fh / 0b1010 / 十进制 / 'A' / '\n'；表达式支持 + - * / & | ^ << >> ~ 与括号
// 输出：{ ok, words, errors:[{line,message}], lineMap(addr→line), addrToLine[], lineToAddr{}, symbols, size }
import {
  INSTRUCTION_BY_ID, MNEMONIC_TABLE, ALIASES, LEGACY_HINTS, REGISTER_NAMES, PROG_SIZE, encode
} from './isa.js'

class AsmError extends Error {
  constructor(message, line) { super(message); this.line = line }
}

// ---------- 词法 ----------
function stripComment(line) {
  let inStr = null
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (inStr) {
      if (ch === '\\') { i++; continue }
      if (ch === inStr) inStr = null
      continue
    }
    if (ch === '"' || ch === "'") { inStr = ch; continue }
    if (ch === ';') return line.slice(0, i)
    if (ch === '/' && line[i + 1] === '/') return line.slice(0, i)
  }
  return line
}

// 按顶层逗号切分（尊重引号与方括号/圆括号）
function splitOperands(s) {
  const out = []
  let depth = 0, inStr = null, cur = ''
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (inStr) {
      cur += ch
      if (ch === '\\' && i + 1 < s.length) { cur += s[++i]; continue }
      if (ch === inStr) inStr = null
      continue
    }
    if (ch === '"' || ch === "'") { inStr = ch; cur += ch; continue }
    if (ch === '[' || ch === '(') depth++
    if (ch === ']' || ch === ')') depth--
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; continue }
    cur += ch
  }
  if (inStr) throw new Error('引号未闭合')
  if (cur.trim() !== '' || out.length) out.push(cur.trim())
  return out
}

const ESC = { n: 10, r: 13, t: 9, '0': 0, '\\': 92, "'": 39, '"': 34 }
function unescapeChars(body) {
  const codes = []
  for (let i = 0; i < body.length; i++) {
    let c = body[i]
    if (c === '\\') {
      const n = body[++i]
      if (!(n in ESC)) throw new Error(`未知转义字符 \\${n ?? ''}`)
      codes.push(ESC[n])
    } else {
      codes.push(c.charCodeAt(0))
    }
  }
  return codes
}

// ---------- 表达式 ----------
function tokenizeExpr(s) {
  const toks = []
  let i = 0
  while (i < s.length) {
    const ch = s[i]
    if (/\s/.test(ch)) { i++; continue }
    if (ch === "'") {
      let j = i + 1, body = ''
      while (j < s.length && s[j] !== "'") { if (s[j] === '\\') { body += s[j++] } body += s[j++] }
      if (j >= s.length) throw new Error('字符字面量未闭合')
      const codes = unescapeChars(body)
      if (codes.length !== 1) throw new Error(`字符字面量必须恰好一个字符: '${body}'`)
      toks.push({ t: 'num', v: codes[0] })
      i = j + 1
      continue
    }
    const two = s.slice(i, i + 2)
    if (two === '<<' || two === '>>') { toks.push({ t: 'op', v: two }); i += 2; continue }
    if ('+-*/&|^~()'.includes(ch)) { toks.push({ t: 'op', v: ch }); i++; continue }
    const m = /^[A-Za-z0-9_.$]+/.exec(s.slice(i))
    if (!m) throw new Error(`无法识别的字符 '${ch}'`)
    toks.push(classifyWord(m[0]))
    i += m[0].length
  }
  return toks
}

function classifyWord(w) {
  let v = null
  if (/^0x[0-9a-f]+$/i.test(w)) v = parseInt(w.slice(2), 16)
  else if (/^\$[0-9a-f]+$/i.test(w)) v = parseInt(w.slice(1), 16)
  else if (/^0b[01]+$/i.test(w)) v = parseInt(w.slice(2), 2)
  else if (/^[0-9][0-9a-f]*h$/i.test(w)) v = parseInt(w.slice(0, -1), 16)
  else if (/^[0-9]+$/.test(w)) v = parseInt(w, 10)
  else if (/^[0-9]/.test(w)) throw new Error(`非法数字: ${w}`)
  if (v !== null) return { t: 'num', v }
  return { t: 'sym', v: w }
}

function evalExpr(src, resolve) {
  const toks = tokenizeExpr(src)
  if (toks.length === 0) throw new Error('缺少数值')
  let p = 0
  const peek = () => toks[p]
  const isOp = (v) => peek() && peek().t === 'op' && peek().v === v
  const PREC = [['|'], ['^'], ['&'], ['<<', '>>'], ['+', '-'], ['*', '/']]
  function bin(level) {
    if (level >= PREC.length) return unary()
    let a = bin(level + 1)
    while (peek() && peek().t === 'op' && PREC[level].includes(peek().v)) {
      const op = toks[p++].v
      const b = bin(level + 1)
      switch (op) {
        case '|': a = a | b; break
        case '^': a = a ^ b; break
        case '&': a = a & b; break
        case '<<': a = a << b; break
        case '>>': a = a >> b; break
        case '+': a = a + b; break
        case '-': a = a - b; break
        case '*': a = a * b; break
        case '/': if (b === 0) throw new Error('除以零'); a = Math.trunc(a / b); break
      }
    }
    return a
  }
  function unary() {
    if (isOp('-')) { p++; return -unary() }
    if (isOp('+')) { p++; return unary() }
    if (isOp('~')) { p++; return ~unary() }
    return primary()
  }
  function primary() {
    const t = toks[p++]
    if (!t) throw new Error('表达式不完整')
    if (t.t === 'num') return t.v
    if (t.t === 'sym') return resolve(t.v)
    if (t.v === '(') {
      const v = bin(0)
      if (!isOp(')')) throw new Error('缺少右括号')
      p++
      return v
    }
    throw new Error(`意外的符号 '${t.v}'`)
  }
  const v = bin(0)
  if (p < toks.length) throw new Error(`多余的内容: ${toks.slice(p).map(t => t.v).join(' ')}`)
  return v
}

// ---------- 操作数 ----------
function parseReg(s) {
  const u = s.trim().toUpperCase()
  if (u === 'SP') return 7
  const m = /^R([0-9]+)$/.exec(u)
  if (m) {
    const n = parseInt(m[1], 10)
    if (n > 7) throw new Error(`未知寄存器: ${s.trim()}（只有 R0-R7）`)
    return n
  }
  return null
}

function classifyOperand(s) {
  const t = s.trim()
  if (t === '') throw new Error('缺少操作数')
  if (t.startsWith('[')) {
    if (!t.endsWith(']')) throw new Error(`方括号未闭合: ${t}`)
    const inner = t.slice(1, -1).trim()
    const reg = parseReg(inner)
    if (reg !== null) return { kind: 'ind', reg, text: t }
    return { kind: 'mem', expr: inner, text: t }
  }
  const reg = parseReg(t)
  if (reg !== null) return { kind: 'reg', reg, text: t }
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(t) && /^R[0-9]+$/i.test(t)) throw new Error(`未知寄存器: ${t}`)
  return { kind: 'expr', expr: t, text: t }
}

const IDENT = /^[A-Za-z_.][A-Za-z0-9_.]*$/
const RESERVED = new Set([...REGISTER_NAMES, 'SP'])

/**
 * 汇编源码。
 * @returns {{ok:boolean, words:number[], errors:{line:number,message:string}[], lineMap:Object, addrToLine:number[], lineToAddr:Object, symbols:Object, size:number}}
 */
export function assemble(source, opts = {}) {
  const maxSize = opts.maxSize ?? PROG_SIZE
  const lines = String(source ?? '').split(/\r?\n/)
  const errors = []
  const symbols = {}      // 标签与 .equ
  const symLine = {}
  const items = []        // 第一遍产物 { line, addr, kind:'ins'|'data', ... }
  let pc = 0

  const err = (line, message) => errors.push({ line, message })

  // ---------- 第一遍：标签地址、.equ、指令长度 ----------
  lines.forEach((raw, idx) => {
    const lineNo = idx + 1
    try {
      let text = stripComment(raw).trim()
      // 前导标签（可多个）
      for (;;) {
        const m = /^([A-Za-z_.][A-Za-z0-9_.]*)\s*:(?!:)/.exec(text)
        if (!m) break
        const name = m[1]
        if (RESERVED.has(name.toUpperCase())) throw new Error(`标签名不能是寄存器名: ${name}`)
        if (name in symbols) throw new Error(`重复定义的标签: ${name}（首次定义于第 ${symLine[name]} 行）`)
        symbols[name] = pc
        symLine[name] = lineNo
        text = text.slice(m[0].length).trim()
      }
      if (!text) return
      const sp = text.search(/\s/)
      const head = sp < 0 ? text : text.slice(0, sp)
      const rest = sp < 0 ? '' : text.slice(sp + 1).trim()
      const headU = head.toUpperCase()

      // "NAME .equ value" 形式
      if (rest && /^\.equ\b/i.test(rest) && IDENT.test(head)) {
        defineEqu(head, rest.slice(4).trim().replace(/^,/, '').trim(), lineNo)
        return
      }

      if (head.startsWith('.')) {
        switch (headU) {
          case '.ORG': {
            const v = evalNow(rest, lineNo)
            if (v < 0 || v >= maxSize) throw new Error(`.org 地址超出范围 0..${maxSize - 1}: ${v}`)
            pc = v
            return
          }
          case '.EQU': {
            const ops = splitOperands(rest)
            let name, expr
            if (ops.length === 2) { name = ops[0]; expr = ops[1] } else {
              const m = /^([A-Za-z_.][A-Za-z0-9_.]*)\s+(.+)$/.exec(rest)
              if (!m) throw new Error('.equ 语法：.equ 名称, 值')
              name = m[1]; expr = m[2]
            }
            defineEqu(name.trim(), expr, lineNo)
            return
          }
          case '.DB':
          case '.BYTE':
          case '.DW':
          case '.WORD': {
            const isWord = headU === '.DW' || headU === '.WORD'
            const ops = splitOperands(rest)
            if (ops.length === 0) throw new Error(`${head} 需要至少一个值`)
            const vals = []
            for (const o of ops) {
              if (o.startsWith('"')) {
                if (!o.endsWith('"') || o.length < 2) throw new Error(`字符串未闭合: ${o}`)
                for (const c of unescapeChars(o.slice(1, -1))) vals.push({ num: c })
              } else {
                if (o === '') throw new Error('空的数据项')
                vals.push({ expr: o })
              }
            }
            items.push({ line: lineNo, addr: pc, kind: 'data', isWord, vals })
            pc += vals.length
            return
          }
          default:
            throw new Error(`未知伪指令: ${head}`)
        }
      }

      if (headU in LEGACY_HINTS) throw new Error(LEGACY_HINTS[headU])
      if (!(headU in MNEMONIC_TABLE) && !(headU in ALIASES)) throw new Error(`未知助记符: ${head}`)
      items.push({ line: lineNo, addr: pc, kind: 'ins', mnemonic: headU, opsText: rest })
      pc += 1
    } catch (e) {
      err(lineNo, e.message)
    }
  })

  function evalNow(expr, _lineNo) {
    return evalExpr(expr, (name) => {
      if (name in symbols) return symbols[name]
      throw new Error(`未定义的符号: ${name}（.org/.equ 只能引用前面已定义的符号）`)
    })
  }
  function defineEqu(name, expr, lineNo) {
    if (!IDENT.test(name)) throw new Error(`非法符号名: ${name}`)
    if (RESERVED.has(name.toUpperCase())) throw new Error(`符号名不能是寄存器名: ${name}`)
    if (name in symbols) throw new Error(`重复定义的符号: ${name}（首次定义于第 ${symLine[name]} 行）`)
    symbols[name] = evalNow(expr, lineNo)
    symLine[name] = lineNo
  }

  // ---------- 第二遍：编码 ----------
  const words = []
  const addrToLine = []
  const lineToAddr = {}
  const resolve = (name) => {
    if (name in symbols) return symbols[name]
    throw new Error(`未定义的标签/符号: ${name}`)
  }
  const place = (addr, word, line) => {
    if (addr >= maxSize) throw new Error(`程序超出 ROM 容量（${maxSize} 字），地址 ${addr}`)
    if (addrToLine[addr] !== undefined) throw new Error(`地址 0x${addr.toString(16).toUpperCase()} 与第 ${addrToLine[addr]} 行重叠`)
    while (words.length < addr) words.push(0)
    words[addr] = word & 0xFFFF
    addrToLine[addr] = line
    if (!(line in lineToAddr)) lineToAddr[line] = addr
  }

  for (const it of items) {
    try {
      if (it.kind === 'data') {
        it.vals.forEach((v, i) => {
          const n = v.num !== undefined ? v.num : evalExpr(v.expr, resolve)
          if (it.isWord) {
            if (n < -32768 || n > 0xFFFF) throw new Error(`.dw 数值超出 16 位范围: ${n}`)
          } else if (n < -128 || n > 255) {
            throw new Error(`.db 数值超出 8 位范围: ${n}`)
          }
          place(it.addr + i, n & (it.isWord ? 0xFFFF : 0xFF), it.line)
        })
      } else {
        place(it.addr, encodeLine(it.mnemonic, it.opsText, resolve), it.line)
      }
    } catch (e) {
      err(it.line, e.message)
    }
  }

  errors.sort((a, b) => a.line - b.line)
  const lineMap = {}
  addrToLine.forEach((l, a) => { if (l !== undefined) lineMap[a] = l })
  return {
    ok: errors.length === 0,
    words: errors.length === 0 ? words : [],
    errors,
    lineMap,
    addrToLine,
    lineToAddr,
    symbols,
    size: words.length
  }
}

/** 出错时抛异常的便捷版本（模板/测试用） */
export function assembleOrThrow(source, opts) {
  const r = assemble(source, opts)
  if (!r.ok) {
    const e = new AsmError(r.errors.map(x => `第 ${x.line} 行: ${x.message}`).join('\n'), r.errors[0].line)
    e.errors = r.errors
    throw e
  }
  return r
}

/** 格式化错误列表 */
export function formatErrors(errors) {
  return errors.map(e => `第 ${e.line} 行: ${e.message}`).join('\n')
}

// ---------- 单行编码 ----------
function encodeLine(mnemonic, opsText, resolve) {
  let ops = opsText ? splitOperands(opsText).map(classifyOperand) : []
  let ids = null
  const alias = ALIASES[mnemonic]
  if (alias) {
    if (alias.append !== undefined) {
      if (ops.length !== 1) throw new Error(`${mnemonic} 需要 1 个操作数，实际 ${ops.length} 个`)
      ops = [ops[0], { kind: 'expr', expr: String(alias.append), text: String(alias.append) }]
    } else if (alias.dup) {
      if (ops.length !== 1) throw new Error(`${mnemonic} 需要 1 个操作数，实际 ${ops.length} 个`)
      ops = [ops[0], ops[0]]
    }
    ids = [INSTRUCTION_BY_ID[alias.id]]
  } else {
    ids = MNEMONIC_TABLE[mnemonic]
  }

  // ST/OUT 允许两种操作数顺序：ST [addr], Rs / OUT port, Rs
  if ((mnemonic === 'ST' || mnemonic === 'OUT') && ops.length === 2 && ops[0].kind !== 'reg' && ops[1].kind === 'reg') {
    ops = [ops[1], ops[0]]
  }

  // 选择寻址方式（LD/ST：[Rs] → MI，[expr] → M）
  let ins = ids[0]
  if (ids.length > 1) {
    const hasInd = ops.some(o => o.kind === 'ind')
    ins = ids.find(i => i.operands.includes(hasInd ? 'ind' : 'addr')) || ids[0]
  }

  const need = ins.operands.length
  if (ops.length > need) throw new Error(`${mnemonic} 操作数过多：需要 ${need} 个，实际 ${ops.length} 个（多余: ${ops.slice(need).map(o => o.text).join(', ')}）`)
  if (ops.length < need) throw new Error(`${mnemonic} 操作数不足：需要 ${need} 个（语法: ${ins.syntax}）`)

  const fields = {}
  ins.operands.forEach((kind, i) => {
    const o = ops[i]
    switch (kind) {
      case 'rd':
      case 'rs': {
        if (o.kind !== 'reg') throw new Error(`第 ${i + 1} 个操作数应为寄存器 R0-R7，实际为 "${o.text}"（语法: ${ins.syntax}）`)
        if (i === 0) fields.rd = o.reg; else fields.rs = o.reg
        break
      }
      case 'imm8': {
        if (o.kind !== 'expr') throw new Error(`第 ${i + 1} 个操作数应为立即数，实际为 "${o.text}"`)
        const v = evalExpr(o.expr, resolve)
        if (v < -128 || v > 255) throw new Error(`立即数超出 8 位范围 (-128..255): ${o.text} = ${v}`)
        fields.imm = v & 0xFF
        break
      }
      case 'addr': {
        if (o.kind !== 'mem') throw new Error(`第 ${i + 1} 个操作数应为内存地址 [addr]，实际为 "${o.text}"（端口请用 IN/OUT）`)
        const v = evalExpr(o.expr, resolve)
        if (v < 0 || v > 255) throw new Error(`数据地址超出范围 0..255: ${o.text} = ${v}`)
        fields.addr = v
        break
      }
      case 'ind': {
        if (o.kind !== 'ind') throw new Error(`第 ${i + 1} 个操作数应为 [Rs]，实际为 "${o.text}"`)
        fields.rs = o.reg
        break
      }
      case 'port': {
        if (o.kind !== 'expr') throw new Error(`第 ${i + 1} 个操作数应为端口号，实际为 "${o.text}"`)
        const v = evalExpr(o.expr, resolve)
        if (v < 0 || v > 255) throw new Error(`端口号超出范围 0..255: ${o.text} = ${v}`)
        fields.port = v
        break
      }
      case 'target': {
        if (o.kind !== 'expr') throw new Error(`跳转目标应为标签或地址，实际为 "${o.text}"`)
        const v = evalExpr(o.expr, resolve)
        if (v < 0 || v > 255) throw new Error(`跳转地址超出范围 0..255: ${o.text} = ${v}`)
        fields.addr = v
        break
      }
    }
  })
  return encode(ins.id, fields)
}
