function header(label) {
  // 电路标签可来自导入文件，避免表格软件将其当作公式。
  const text = String(label)
  const prefix = /^\s*[=+@-]/.test(text) ? "'" : ''
  return `"${prefix}${text.replaceAll('"', '""')}"`
}

export function truthTableCsv({ inputs, outputs, rows }) {
  const columns = [...inputs, ...outputs].map(header).join(',')
  const values = rows.map(row => [...row.inputs, ...row.outputs].join(','))
  return '\uFEFF' + [columns, ...values].join('\r\n') + '\r\n'
}
