// 存储器镜像文件解析/生成：.bin（原始字节）、.hex（Intel HEX 或空白分隔的十六进制文本）

/**
 * 解析 Intel HEX 文本。
 * @param {string} text
 * @returns {{ bytes: Map<number, number>, errors: string[] }}
 */
export function parseIntelHex(text) {
  const bytes = new Map()
  const errors = []
  let base = 0
  const lines = String(text).split(/\r?\n/)
  for (let ln = 0; ln < lines.length; ln++) {
    const line = lines[ln].trim()
    if (!line) continue
    if (line[0] !== ':' || line.length < 11 || !/^:[0-9A-Fa-f]+$/.test(line)) {
      errors.push(`第 ${ln + 1} 行格式错误`)
      continue
    }
    const rec = []
    for (let i = 1; i + 1 < line.length; i += 2) rec.push(parseInt(line.substr(i, 2), 16))
    const len = rec[0]
    if (rec.length !== len + 5) {
      errors.push(`第 ${ln + 1} 行长度不符`)
      continue
    }
    const sum = rec.reduce((a, b) => a + b, 0) & 0xFF
    if (sum !== 0) {
      errors.push(`第 ${ln + 1} 行校验和错误`)
      continue
    }
    const addr = (rec[1] << 8) | rec[2]
    const type = rec[3]
    if (type === 0x00) {
      for (let i = 0; i < len; i++) bytes.set(base + addr + i, rec[4 + i])
    } else if (type === 0x01) {
      break
    } else if (type === 0x02) {
      base = ((rec[4] << 8) | rec[5]) << 4
    } else if (type === 0x04) {
      base = ((rec[4] << 8) | rec[5]) << 16
    }
  }
  return { bytes, errors }
}

/**
 * 解析空白/逗号分隔的十六进制文本（允许 0x 前缀与 # / ; 注释）。
 * @param {string} text
 * @returns {{ bytes: Map<number, number>, errors: string[] }}
 */
export function parsePlainHex(text) {
  const bytes = new Map()
  const errors = []
  let addr = 0
  const body = String(text).replace(/(#|;|\/\/).*$/gm, '')
  for (const tok of body.split(/[\s,]+/)) {
    if (!tok) continue
    const t = tok.replace(/^0x/i, '')
    if (!/^[0-9A-Fa-f]{1,4}$/.test(t)) {
      errors.push(`无法识别的数值：${tok}`)
      continue
    }
    bytes.set(addr++, parseInt(t, 16))
  }
  return { bytes, errors }
}

/** 自动识别 .hex 文本格式 */
export function parseHexFile(text) {
  const first = String(text).trimStart()[0]
  return first === ':' ? parseIntelHex(text) : parsePlainHex(text)
}

/**
 * 把解析结果写入存储器数组（越界部分忽略）。
 * @param {ArrayLike<number> & { [i: number]: number }} mem
 * @param {Map<number, number>|Uint8Array} source
 * @param {{ mask?: number, clear?: boolean }} [opt]
 * @returns {{ written: number, skipped: number }}
 */
export function loadIntoMemory(mem, source, opt = {}) {
  const mask = opt.mask ?? 0xFF
  if (opt.clear) for (let i = 0; i < mem.length; i++) mem[i] = 0
  let written = 0
  let skipped = 0
  const put = (addr, v) => {
    if (addr >= 0 && addr < mem.length) { mem[addr] = v & mask; written++ } else skipped++
  }
  if (source instanceof Map) source.forEach((v, a) => put(a, v))
  else for (let i = 0; i < source.length; i++) put(i, source[i])
  return { written, skipped }
}

/**
 * 生成 Intel HEX 文本（每行 16 字节，跳过全 0 行）。
 * @param {ArrayLike<number>} mem
 */
export function toIntelHex(mem) {
  const hex2 = n => n.toString(16).toUpperCase().padStart(2, '0')
  const lines = []
  for (let addr = 0; addr < mem.length; addr += 16) {
    const chunk = []
    for (let i = addr; i < Math.min(addr + 16, mem.length); i++) chunk.push(mem[i] & 0xFF)
    if (chunk.every(b => b === 0)) continue
    const rec = [chunk.length, (addr >> 8) & 0xFF, addr & 0xFF, 0, ...chunk]
    const sum = (0x100 - (rec.reduce((a, b) => a + b, 0) & 0xFF)) & 0xFF
    lines.push(':' + rec.map(hex2).join('') + hex2(sum))
  }
  lines.push(':00000001FF')
  return lines.join('\n') + '\n'
}
