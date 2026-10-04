// 按需渲染循环：invalidate() 才绘制；只有存在动画时才持续 rAF，且动画限 30fps；空闲时零 rAF
// raf/caf 可注入（单测使用假时钟）

import { ANIM_FRAME_MS } from './theme.js'

/**
 * @param {object} opts
 * @param {(t:number)=>boolean} opts.render 绘制一帧，返回是否仍有动画
 * @param {(t:number)=>void} [opts.beforeFrame] 每个 rAF 开头调用（处理合并后的鼠标事件等）
 * @param {number} [opts.animFrameMs] 动画帧间隔
 * @param {Function} [opts.raf]
 * @param {Function} [opts.caf]
 */
export function createRenderLoop(opts) {
  const raf = opts.raf || ((cb) => requestAnimationFrame(cb))
  const caf = opts.caf || ((id) => cancelAnimationFrame(id))
  const animMs = opts.animFrameMs != null ? opts.animFrameMs : ANIM_FRAME_MS
  let handle = 0
  let dirty = false
  let animating = false
  let last = -Infinity
  let stopped = false
  let frames = 0

  function schedule() {
    if (!handle && !stopped) handle = raf(frame)
  }

  function frame(t) {
    handle = 0
    if (stopped) return
    if (opts.beforeFrame) opts.beforeFrame(t)
    if (!dirty && !animating) return
    if (!dirty && t - last < animMs - 1) { schedule(); return }
    dirty = false
    last = t
    frames++
    animating = !!opts.render(t)
    if (animating || dirty) schedule()
  }

  return {
    /** 标记需要重绘 */
    invalidate() { dirty = true; schedule() },
    /** 只请求一个 rAF（用于合并输入事件），不强制重绘 */
    requestFrame() { schedule() },
    stop() { stopped = true; if (handle) caf(handle); handle = 0 },
    start() { stopped = false; dirty = true; schedule() },
    get pending() { return !!handle },
    get animating() { return animating },
    get frames() { return frames }
  }
}
