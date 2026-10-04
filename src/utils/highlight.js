// 搜索关键词高亮：先按关键词切分原始文本，再逐段转义，避免先转义后匹配导致 &amp; 等实体被破坏。

export function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * 把文本切分成 { text, hit } 片段（不区分大小写）。
 * @param {string} text
 * @param {string} query
 * @returns {{ text: string, hit: boolean }[]}
 */
export function splitHighlight(text, query) {
  const src = text == null ? '' : String(text)
  const q = (query || '').trim()
  if (!q) return [{ text: src, hit: false }]
  const re = new RegExp('(' + escapeRegExp(q) + ')', 'gi')
  const parts = src.split(re)
  const out = []
  // split 带捕获组时，奇数下标是匹配项
  parts.forEach((p, i) => {
    if (p) out.push({ text: p, hit: i % 2 === 1 })
  })
  return out
}

/** 生成安全的高亮 HTML：先 split，再逐段 escape */
export function highlightHtml(text, query) {
  return splitHighlight(text, query)
    .map(s => (s.hit ? `<mark>${escapeHtml(s.text)}</mark>` : escapeHtml(s.text)))
    .join('')
}
