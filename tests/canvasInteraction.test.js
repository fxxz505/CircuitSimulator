// 交互逻辑测试：快捷键解析、状态机、剪贴板、折点增删、解包、指针控制器（假依赖，无 DOM）
import { describe, it, expect, vi } from 'vitest'
import { toRaw } from 'vue'
import { useCircuit } from '../src/composables/useCircuit'
import { resolveShortcut, shouldIgnoreKeyEvent } from '../src/canvas/interaction/keyboard.js'
import { createToolState, setMode, MODES, evaluateWireTarget } from '../src/canvas/interaction/toolState.js'
import { copySelection, pasteClipboard } from '../src/canvas/interaction/clipboard.js'
import { insertWirePoint, deleteWirePoint, unpackageComponent } from '../src/canvas/interaction/contextMenu.js'
import { createPointerController, ensureKeypadState, DBLCLICK_EMITS } from '../src/canvas/interaction/pointer.js'
import { buildScene } from '../src/canvas/scene/sceneIndex.js'
import { getInputPortPos, getOutputPortPos } from '../src/canvas/geometry/portLayout.js'
import { keypadCellAt } from '../src/canvas/render/components/displays.js'

const key = (k, mods = {}) => ({ key: k, ...mods })

describe('快捷键', () => {
  it('Ctrl+V 粘贴，V 垂直翻转（B1）', () => {
    expect(resolveShortcut(key('v', { ctrlKey: true }))).toBe('paste')
    expect(resolveShortcut(key('V', { metaKey: true }))).toBe('paste')
    expect(resolveShortcut(key('v'))).toBe('flipY')
    expect(resolveShortcut(key('V'))).toBe('flipY')
  })
  it('字母快捷键排除 Ctrl/Meta/Alt', () => {
    for (const k of ['h', 'r', 'p', 's']) {
      expect(resolveShortcut(key(k, { ctrlKey: true }))).toBe(null)
      expect(resolveShortcut(key(k, { altKey: true }))).toBe(null)
    }
    expect(resolveShortcut(key('r'))).toBe('rotate')
    expect(resolveShortcut(key('h'))).toBe('flipX')
    expect(resolveShortcut(key('p'))).toBe('toggleProbe')
    expect(resolveShortcut(key('s'))).toBe('step')
  })
  it('撤销/重做（含 Ctrl+Shift+Z）', () => {
    expect(resolveShortcut(key('z', { ctrlKey: true }))).toBe('undo')
    expect(resolveShortcut(key('Z', { ctrlKey: true, shiftKey: true }))).toBe('redo')
    expect(resolveShortcut(key('y', { ctrlKey: true }))).toBe('redo')
    expect(resolveShortcut(key('c', { ctrlKey: true }))).toBe('copy')
    expect(resolveShortcut(key('Delete'))).toBe('delete')
    expect(resolveShortcut(key('Escape'))).toBe('cancel')
    expect(resolveShortcut({ key: ' ', code: 'Space' })).toBe('toggleSim')
  })
  it('弹窗打开 / 输入控件 / SELECT / contentEditable 时忽略', () => {
    expect(shouldIgnoreKeyEvent({ target: { tagName: 'DIV' } }, true)).toBe(true)
    expect(shouldIgnoreKeyEvent({ target: { tagName: 'SELECT' } })).toBe(true)
    expect(shouldIgnoreKeyEvent({ target: { tagName: 'INPUT' } })).toBe(true)
    expect(shouldIgnoreKeyEvent({ target: { tagName: 'DIV', isContentEditable: true } })).toBe(true)
    expect(shouldIgnoreKeyEvent({ target: { tagName: 'BODY' } })).toBe(false)
  })
})

describe('状态机', () => {
  it('进入新状态时清空旧数据', () => {
    const st = createToolState()
    setMode(st, MODES.WIRING, { start: 1 })
    setMode(st, MODES.SELECTING, { x1: 0 })
    expect(st.mode).toBe('selecting')
    expect(st.data.start).toBeUndefined()
    expect(() => setMode(st, 'bogus')).toThrow()
  })
  it('evaluateWireTarget：输出→输入有效；输出→输出/自身/重复无效；允许多根线接同一输入', () => {
    const a = { id: 'a' }, b = { id: 'b' }, c = { id: 'c' }
    const start = { component: a, portIndex: 0, isOutput: true }
    expect(evaluateWireTarget(start, { component: b, portIndex: 0, isOutput: false }, []).valid).toBe(true)
    expect(evaluateWireTarget(start, { component: b, portIndex: 0, isOutput: true }, []).invalid).toBe(true)
    expect(evaluateWireTarget(start, { component: a, portIndex: 0, isOutput: false }, []).invalid).toBe(true)
    const wires = [{ from: { componentId: 'a', port: 0 }, to: { componentId: 'b', port: 0 } }]
    expect(evaluateWireTarget(start, { component: b, portIndex: 0, isOutput: false }, wires).reason).toBe('duplicate')
    const start2 = { component: c, portIndex: 0, isOutput: true }
    expect(evaluateWireTarget(start2, { component: b, portIndex: 0, isOutput: false }, wires).valid).toBe(true)
    // 从连线折点出发
    const wp = { type: 'wirePoint', wire: { id: 'w', from: { componentId: 'c', port: 0 } }, pointIndex: 0, position: { x: 0, y: 0 } }
    expect(evaluateWireTarget(wp, { component: a, portIndex: 1, isOutput: false }, wires).valid).toBe(true)
  })
})

describe('剪贴板', () => {
  it('复制粘贴：使用 circuit 生成的 id，连线重建，连续粘贴递增偏移', () => {
    const circuit = useCircuit()
    const s = circuit.addComponent('SWITCH', 0, 0)
    const g = circuit.addComponent('NOT', 100, 0)
    circuit.addWire(s, 0, g, 0, [{ x: 80, y: 20 }])
    s.label = 'IN_A'
    circuit.selection.components.push(s, g)
    const clip = copySelection(circuit)
    expect(clip.components.length).toBe(2)
    expect(clip.wires.length).toBe(1)
    const r1 = pasteClipboard(circuit, clip)
    expect(r1.components.length).toBe(2)
    expect(r1.wires.length).toBe(1)
    const ids = circuit.components.value.map(c => c.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(r1.components[0].x).toBe(40)
    expect(r1.components[0].label).toBe('IN_A')
    expect(r1.components[0].inputs).not.toBe(s.inputs)
    const r2 = pasteClipboard(circuit, clip)
    expect(r2.components[0].x).toBe(80)
    expect(circuit.selection.components.length).toBe(2)
    expect(copySelection({ selection: { components: [], wires: [] }, wires: { value: [] } })).toBe(null)
  })
})

describe('折点与解包', () => {
  it('插入/删除折点时维护分支引用', () => {
    const src = { id: 'w1', points: [{ x: 0, y: 0 }, { x: 10, y: 0 }] }
    const br = { id: 'w2', startPointRef: { wireId: 'w1', pointIndex: 1 } }
    const br0 = { id: 'w3', startPointRef: { wireId: 'w1', pointIndex: 0 } }
    const wires = [src, br, br0]
    insertWirePoint(wires, src, 1, { x: 5, y: 0 })
    expect(br.startPointRef.pointIndex).toBe(2)
    expect(br0.startPointRef.pointIndex).toBe(0)
    deleteWirePoint(wires, src, 0)
    expect(br0.startPointRef).toBe(null)
    expect(br0.startPoint).toEqual({ x: 0, y: 0 })
    expect(br.startPointRef.pointIndex).toBe(1)
    expect(deleteWirePoint(wires, src, 99)).toBe(false)
  })

  it('解包使用 circuit 生成的 id，state 深拷贝', () => {
    const circuit = useCircuit()
    const internalState = [1, 0, 1, 0]
    const def = {
      isCustom: true,
      customData: {
        internalComponents: [
          { id: 'comp_1', type: 'DIPSW4', x: 30, y: 20, state: internalState },
          { id: 'comp_2', type: 'LED', x: 200, y: 20 }
        ],
        internalWires: [{ from: { componentId: 'comp_1', port: 0 }, to: { componentId: 'comp_2', port: 0 }, points: [] }],
        inputPorts: [], outputPorts: []
      }
    }
    circuit.addComponent('AND', 0, 0)
    const host = { id: 'host', type: 'CUSTOM_1', x: 100, y: 100, inputs: [], outputs: [] }
    circuit.components.value.push(host)
    expect(unpackageComponent(circuit, host, def)).toBe(true)
    const ids = circuit.components.value.map(c => c.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).not.toContain('host')
    const dip = circuit.components.value.find(c => c.type === 'DIPSW4')
    expect(dip.state).toEqual([1, 0, 1, 0])
    dip.state[0] = 0
    expect(internalState[0]).toBe(1)
    expect(circuit.wires.value.length).toBe(1)
  })
})

function makeHarness() {
  const circuit = useCircuit()
  const tool = createToolState()
  const hover = { comp: null, port: null, wire: null, node: null }
  let scene = null
  const d = {
    circuit, tool, hover,
    vp: { screenToWorld: (x, y) => ({ x, y }), panBy: vi.fn(), zoomAt: vi.fn() },
    // 与 Canvas.vue 一致：场景基于 toRaw 后的数组
    getScene: () => (scene = buildScene(toRaw(circuit.components.value), toRaw(circuit.wires.value))),
    invalidate: vi.fn(),
    setCursor: vi.fn(),
    saveHistory: vi.fn(),
    simulate: vi.fn(),
    emit: vi.fn(),
    getDef: (t) => buildScene([], []).defOf(t),
    probeMode: () => false,
    hideContextMenu: vi.fn(),
    openTextEditor: vi.fn()
  }
  const pc = createPointerController(d)
  return { circuit, tool, hover, d, pc, get scene() { return scene } }
}

const ev = (x, y, over = {}) => ({ clientX: x, clientY: y, button: 0, timeStamp: 0, ...over })

describe('指针控制器', () => {
  it('BUTTON：按下输出 1，抬起输出 0（约定 2.4）', () => {
    const h = makeHarness()
    const b = h.circuit.addComponent('BUTTON', 0, 0)
    h.pc.onDown(ev(30, 30))
    expect(b.state).toBe(1)
    expect(b.outputs[0].value).toBe(1)
    expect(h.tool.mode).toBe(MODES.DRAGGING)
    h.pc.onUp(ev(30, 30, { timeStamp: 50 }))
    expect(b.state).toBe(0)
    expect(b.outputs[0].value).toBe(0)
    expect(h.d.simulate).toHaveBeenCalledTimes(2)
    expect(h.tool.mode).toBe(MODES.IDLE)
  })

  it('KEYPAD_4x4：点击按键按下/抬起修改 state.pressed[r][c]，旧结构自动重建', () => {
    const h = makeHarness()
    const k = h.circuit.addComponent('KEYPAD_4x4', 0, 0)
    k.state = { pressed: -1, scanRow: 0, keyMap: 0 }
    const sc = h.d.getScene()
    const g = sc.geom.get(k)
    // 找到第 1 行第 2 列按键中心
    let target = null
    for (let y = 0; y < g.h && !target; y += 2) {
      for (let x = 0; x < g.w; x += 2) {
        const c = keypadCellAt(g.w, g.h, x, y)
        if (c && c.r === 1 && c.c === 2) { target = { x: x + 6, y: y + 6 }; break }
      }
    }
    h.pc.onDown(ev(target.x, target.y))
    expect(k.state.pressed[1][2]).toBe(true)
    expect(k.state.pressed.flat().filter(Boolean).length).toBe(1)
    h.pc.onUp(ev(target.x, target.y, { timeStamp: 30 }))
    expect(k.state.pressed[1][2]).toBe(false)
    expect(ensureKeypadState({ state: 0 }).pressed.length).toBe(4)
  })

  it('SWITCH 单击切换；拖动移动元件并保存历史（原地修改坐标）', () => {
    const h = makeHarness()
    const s = h.circuit.addComponent('SWITCH', 0, 0)
    h.pc.onDown(ev(30, 30))
    h.pc.onUp(ev(31, 30, { timeStamp: 100 }))
    expect(s.state).toBe(1)
    const arr = h.circuit.components.value
    h.pc.onDown(ev(30, 30, { timeStamp: 1000 }))
    h.pc.onMove(ev(72, 51))
    expect(s.x).toBe(40)
    expect(s.y).toBe(20)
    h.pc.onUp(ev(72, 51, { timeStamp: 1500 }))
    expect(h.d.saveHistory).toHaveBeenCalled()
    expect(h.circuit.components.value).toBe(arr)
    expect(s.state).toBe(1)
  })

  it('连线：移动时更新 hoveredPort 与磁吸目标（B11），点击输入端口建立连线', () => {
    const h = makeHarness()
    const a = h.circuit.addComponent('SWITCH', 0, 0)
    const n = h.circuit.addComponent('NOT', 200, 100)
    h.d.getScene()
    const o = getOutputPortPos(a, 0)
    const i = getInputPortPos(n, 0)
    h.pc.onDown(ev(o.x, o.y))
    expect(h.tool.mode).toBe(MODES.WIRING)
    h.pc.onMove(ev(i.x + 3, i.y - 2))
    expect(h.hover.port).toEqual({ component: n, portIndex: 0, isOutput: false })
    expect(h.tool.data.target.valid).toBe(true)
    expect(h.tool.data.target.pos).toEqual(i)
    h.pc.onDown(ev(i.x + 3, i.y - 2))
    expect(h.circuit.wires.value.length).toBe(1)
    const w = h.circuit.wires.value[0]
    expect(w.from.componentId).toBe(a.id)
    expect(w.to.componentId).toBe(n.id)
    expect(w.points.length).toBe(1) // L 型折点被保存
    expect(h.tool.mode).toBe(MODES.IDLE)
    expect(h.d.saveHistory).toHaveBeenCalled()
  })

  it('框选', () => {
    const h = makeHarness()
    const a = h.circuit.addComponent('AND', 100, 100)
    h.circuit.addComponent('AND', 600, 600)
    h.pc.onDown(ev(50, 50))
    expect(h.tool.mode).toBe(MODES.SELECTING)
    h.pc.onMove(ev(300, 300))
    h.pc.onUp(ev(300, 300))
    expect(h.circuit.selection.components).toEqual([a])
  })

  it('双击 ROM32K/SRAM32K 打开存储器编辑器', () => {
    expect(DBLCLICK_EMITS.ROM32K).toBe('open-memory-editor')
    expect(DBLCLICK_EMITS.SRAM32K).toBe('open-memory-editor')
    const h = makeHarness()
    const r = h.circuit.addComponent('ROM32K', 0, 0)
    h.pc.onDblClick(ev(60, 60))
    expect(h.d.emit).toHaveBeenCalledWith('open-memory-editor', r)
  })

  it('DIPSW4：点击行切换对应位', () => {
    const h = makeHarness()
    const d = h.circuit.addComponent('DIPSW4', 0, 0)
    const p = getOutputPortPos(d, 2)
    h.pc.onDown(ev(50, p.y))
    h.pc.onUp(ev(50, p.y, { timeStamp: 10 }))
    expect(d.state[2]).toBe(1)
    expect(d.outputs[2].value).toBe(1)
  })
})
