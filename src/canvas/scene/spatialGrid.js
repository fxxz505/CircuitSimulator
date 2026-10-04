// 均匀网格空间索引（默认 100px 一格），用于命中测试、框选与视口裁剪

export class SpatialGrid {
  constructor(cellSize = 100) {
    this.cell = cellSize
    this.cells = new Map()
    this.size = 0
  }

  _key(cx, cy) {
    // 两个 int 组合成一个数字键（支持负坐标）
    return (cx + 32768) * 65536 + (cy + 32768)
  }

  /** 插入一个对象，aabb = {minX,minY,maxX,maxY} */
  insert(item, aabb) {
    const c = this.cell
    const x0 = Math.floor(aabb.minX / c), x1 = Math.floor(aabb.maxX / c)
    const y0 = Math.floor(aabb.minY / c), y1 = Math.floor(aabb.maxY / c)
    // 极端大的对象（例如异常坐标）只登记有限格数，避免爆内存
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 4096) {
      if (!this.oversized) this.oversized = []
      this.oversized.push(item)
      this.size++
      return
    }
    for (let cx = x0; cx <= x1; cx++) {
      for (let cy = y0; cy <= y1; cy++) {
        const k = this._key(cx, cy)
        let arr = this.cells.get(k)
        if (!arr) { arr = []; this.cells.set(k, arr) }
        arr.push(item)
      }
    }
    this.size++
  }

  /** 查询与矩形相交的格子中的对象（去重；不保证精确相交，调用方需精确判断） */
  query(minX, minY, maxX, maxY) {
    const c = this.cell
    const x0 = Math.floor(minX / c), x1 = Math.floor(maxX / c)
    const y0 = Math.floor(minY / c), y1 = Math.floor(maxY / c)
    const out = new Set()
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 20000) {
      // 查询范围极大（缩放很远）：直接返回全部
      for (const arr of this.cells.values()) for (const it of arr) out.add(it)
    } else {
      for (let cx = x0; cx <= x1; cx++) {
        for (let cy = y0; cy <= y1; cy++) {
          const arr = this.cells.get(this._key(cx, cy))
          if (arr) for (const it of arr) out.add(it)
        }
      }
    }
    if (this.oversized) for (const it of this.oversized) out.add(it)
    return out
  }

  queryPoint(x, y, r = 0) {
    return this.query(x - r, y - r, x + r, y + r)
  }
}
