// 连线视觉效果的本地状态（不写到 wire 对象上）：
// - transitions：信号跳变时间（每次仿真结束 / simVersion 变化时检测）
// - histories：每个时钟拍记录一次的值历史（探针迷你波形），按 tick 记录而不是按帧
// 已删除连线的条目会被清理，避免泄漏

export const HISTORY_LEN = 32

export function createWireFx() {
  const transitions = new Map() // wireId -> { time, toVal }
  const histories = new Map()   // wireId -> number[]
  const lastValues = new Map()  // wireId -> 上次检测到的值

  function valueOf(w) {
    if (w.signal === 'Z' || w.signal === 'X') return w.signal
    return w.value ? 1 : 0
  }

  /** 检测跳变；返回本次新增的跳变数量 */
  function detectTransitions(wires, now) {
    let n = 0
    for (const w of wires) {
      const v = valueOf(w)
      const prev = lastValues.get(w.id)
      if (prev !== undefined && prev !== v) {
        transitions.set(w.id, { time: now, toVal: v })
        n++
      }
      lastValues.set(w.id, v)
    }
    return n
  }

  /** 每个时钟拍调用一次 */
  function recordTick(wires) {
    for (const w of wires) {
      let h = histories.get(w.id)
      if (!h) { h = []; histories.set(w.id, h) }
      h.push(w.value ? 1 : 0)
      if (h.length > HISTORY_LEN) h.splice(0, h.length - HISTORY_LEN)
    }
  }

  /** 清理已删除连线 */
  function prune(liveIds) {
    for (const m of [transitions, histories, lastValues]) {
      for (const id of m.keys()) if (!liveIds.has(id)) m.delete(id)
    }
  }

  function clear() {
    transitions.clear()
    histories.clear()
    lastValues.clear()
  }

  return { transitions, histories, lastValues, detectTransitions, recordTick, prune, clear }
}
