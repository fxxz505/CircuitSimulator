// 文件下载 / 读取的小工具

/**
 * 以文件形式下载文本或二进制数据。createObjectURL 产生的 URL 会在点击后释放。
 * @param {BlobPart} content
 * @param {string} filename
 * @param {string} [mime]
 */
export function downloadBlob(content, filename, mime = 'application/json') {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.style.display = 'none'
  document.body.appendChild(a)
  a.click()
  a.remove()
  // 部分浏览器在 click 后异步开始下载，稍后再释放
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/**
 * 打开文件选择框，返回用户选择的文件（取消时 resolve(null)）。
 * @param {string} accept
 * @returns {Promise<File|null>}
 */
export function pickFile(accept) {
  return new Promise(resolve => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.onchange = () => resolve(input.files && input.files[0] ? input.files[0] : null)
    input.click()
  })
}

/** 读取文件为文本 */
export function readFileAsText(file) {
  if (typeof file.text === 'function') return file.text()
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result))
    r.onerror = () => reject(r.error)
    r.readAsText(file)
  })
}

/** 读取文件为字节数组 */
export async function readFileAsBytes(file) {
  if (typeof file.arrayBuffer === 'function') return new Uint8Array(await file.arrayBuffer())
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(new Uint8Array(r.result))
    r.onerror = () => reject(r.error)
    r.readAsArrayBuffer(file)
  })
}
