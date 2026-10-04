import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { reactive, markRaw } from 'vue'
import {
  serializeSnapshot, parseSnapshot, encodeMemory, decodeMemory, MEM_THRESHOLD, snapshotCircuit
} from '../src/utils/snapshot'
import { migrate, MIGRATIONS, SAVE_VERSION, remapPorts, getVersion } from '../src/utils/circuitFormat'
import {
  applyPortMigrations, getPortMigrationTable, normalizePortMap, remapPortsDetailed, DEFAULT_PORT_MIGRATIONS_V1_TO_V2,
  applyPropMigrations, getExternalPortMigrations
} from '../src/utils/circuitFormat'
import {
  useHistory, useAutosave, buildSaveString, loadSaveData, remapCustomTypes, collectCustomTypeIds,
  AUTOSAVE_KEY, CORRUPT_BACKUP_KEY, LEGACY_AUTOSAVE_KEYS
} from '../src/composables/usePersistence'
import { useCircuit } from '../src/composables/useCircuit'
import { parseHexFile, loadIntoMemory, toIntelHex } from '../src/utils/memoryFile'
import { splitHighlight, highlightHtml } from '../src/utils/highlight'
import { useCommands } from '../src/composables/useCommands'
import { useDialogs } from '../src/composables/useDialogs'
import { toggleBreakpoint, resetCpuState, findAssociatedROM } from '../src/utils/cpuControl'

function memStorage() {
  const m = new Map()
  return {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: vi.fn((k, v) => { m.set(k, String(v)) }),
    removeItem: k => { m.delete(k) },
    _map: m
  }
}

const getDef = t => ({
  SWITCH: { inputs: 0, outputs: 1 },
  LED: { inputs: 1, outputs: 0 },
  COMP8: { inputs: 16, outputs: 3 },
  ROM32K: { inputs: 16, outputs: 8 }
}[t] || null)

describe('快照序列化', () => {
  it('往返后数据一致', () => {
    const data = {
      components: [{ id: 'comp_1', type: 'SWITCH', x: 10, y: 20, inputs: [], outputs: [{ value: 1 }], state: 1, label: '开关 A', props: { a: 1 } }],
      wires: [{ id: 'wire_1', from: { componentId: 'comp_1', port: 0 }, to: { componentId: 'comp_2', port: 0 }, value: 1, points: [{ x: 1, y: 2 }] }]
    }
    expect(parseSnapshot(serializeSnapshot(data))).toEqual(data)
  })

  it('排除运行时字段（_ 前缀、waveformHistory、lcdLastE）', () => {
    const data = { components: [{ id: 'a', _internalState: { big: 1 }, _btnTimer: 3, waveformHistory: [1, 0], lcdLastE: 1, lcdBuffer: ['x', 'y'], nested: { _cache: 1, keep: 2 } }], wires: [] }
    const out = parseSnapshot(serializeSnapshot(data))
    const c = out.components[0]
    expect(c._internalState).toBeUndefined()
    expect(c._btnTimer).toBeUndefined()
    expect(c.waveformHistory).toBeUndefined()
    expect(c.lcdLastE).toBeUndefined()
    expect(c.lcdBuffer).toEqual(['x', 'y'])
    expect(c.nested).toEqual({ keep: 2 })
  })

  it('Set 断点序列化为数组（不再变成 {}）', () => {
    const data = { components: [{ id: 'cpu', breakpoints: new Set([3, 1]) }], wires: [] }
    expect(parseSnapshot(serializeSnapshot(data)).components[0].breakpoints).toEqual([3, 1])
  })

  it('32K 稀疏存储器被压缩编码，并能完整还原', () => {
    const mem = new Array(32768).fill(0)
    mem[0] = 0x12; mem[100] = 0xFF; mem[32767] = 7
    const str = serializeSnapshot({ components: [{ id: 'r', type: 'ROM32K', state: mem }], wires: [] })
    expect(str.length).toBeLessThan(500)
    expect(str).toContain('"$mem":"sparse"')
    const back = parseSnapshot(str).components[0].state
    expect(Array.isArray(back)).toBe(true)
    expect(back).toHaveLength(32768)
    expect(back).toEqual(mem)
  })

  it('稠密存储器使用 base64，体积远小于普通 JSON', () => {
    const mem = Array.from({ length: 32768 }, (_, i) => (i * 7 + 3) & 0xFF)
    const str = serializeSnapshot({ components: [{ id: 'r', state: { memory: mem, addressReg: 5 } }], wires: [] })
    expect(str).toContain('"$mem":"b64"')
    expect(str.length).toBeLessThan(JSON.stringify(mem).length / 2)
    const st = parseSnapshot(str).components[0].state
    expect(st.memory).toEqual(mem)
    expect(st.addressReg).toBe(5)
  })

  it('TypedArray（含 markRaw）往返后仍为同类 TypedArray；16 位数据也能还原', () => {
    const u8 = markRaw(new Uint8Array(4096))
    u8[10] = 200
    const u16 = new Uint16Array(2048).map((_, i) => i * 31)
    const out = parseSnapshot(serializeSnapshot({ a: u8, b: u16 }))
    expect(out.a).toBeInstanceOf(Uint8Array)
    expect(out.a[10]).toBe(200)
    expect(out.b).toBeInstanceOf(Uint16Array)
    expect(Array.from(out.b)).toEqual(Array.from(u16))
  })

  it('非整数/超范围的长数组保持原样，短数组不编码', () => {
    const mixed = new Array(MEM_THRESHOLD).fill(0.5)
    expect(encodeMemory(mixed)).toBeNull()
    expect(serializeSnapshot({ m: mixed })).not.toContain('$mem')
    expect(serializeSnapshot({ m: new Array(16).fill(1) })).toBe(JSON.stringify({ m: new Array(16).fill(1) }))
  })

  it('decodeMemory 忽略越界下标', () => {
    expect(decodeMemory({ $mem: 'sparse', len: 4, w: 8, d: [1, 9, 99, 5] })).toEqual([0, 9, 0, 0])
  })

  it('从 reactive 电路生成快照', () => {
    const circuit = useCircuit()
    const a = circuit.addComponent('SWITCH', 0, 0)
    const b = circuit.addComponent('LED', 100, 0)
    circuit.addWire(a, 0, b, 0)
    const snap = parseSnapshot(snapshotCircuit(circuit))
    expect(snap.components).toHaveLength(2)
    expect(snap.wires[0].from.componentId).toBe(a.id)
  })
})

describe('存档迁移', () => {
  it('缺省版本视为 v1，迁移到当前版本', () => {
    expect(getVersion({})).toBe(1)
    expect(SAVE_VERSION).toBe(2)
    const { data, applied } = migrate({ components: [], wires: [] })
    expect(data.version).toBe(SAVE_VERSION)
    expect(applied).toHaveLength(1)
  })

  it('迁移表首尾相接，可扩展', () => {
    expect(MIGRATIONS[0].from).toBe(1)
    for (let i = 1; i < MIGRATIONS.length; i++) expect(MIGRATIONS[i].from).toBe(MIGRATIONS[i - 1].to)
    expect(MIGRATIONS[MIGRATIONS.length - 1].to).toBe(SAVE_VERSION)
  })

  it('v1 → v2：COMP8 输出端口 0 与 2 互换，其他元件不受影响', () => {
    const v1 = {
      components: [
        { id: 'c', type: 'COMP8', outputs: [{ value: 1 }, { value: 0 }, { value: 0 }] },
        { id: 'x', type: 'AND', outputs: [{ value: 0 }] }
      ],
      wires: [
        { id: 'w0', from: { componentId: 'c', port: 0 }, to: { componentId: 'l0', port: 0 } },
        { id: 'w1', from: { componentId: 'c', port: 1 }, to: { componentId: 'l1', port: 0 } },
        { id: 'w2', from: { componentId: 'c', port: 2 }, to: { componentId: 'l2', port: 0 } },
        { id: 'w3', from: { componentId: 'x', port: 0 }, to: { componentId: 'c', port: 2 } }
      ]
    }
    const { data } = migrate(v1)
    const port = id => data.wires.find(w => w.id === id).from.port
    expect([port('w0'), port('w1'), port('w2'), port('w3')]).toEqual([2, 1, 0, 0])
    expect(data.wires.find(w => w.id === 'w3').to.port).toBe(2) // 输入端不动
    expect(data.components[0].outputs.map(o => o.value)).toEqual([0, 0, 1])
  })

  it('v2 存档不再迁移', () => {
    const v2 = { version: 2, components: [{ id: 'c', type: 'COMP8' }], wires: [{ id: 'w', from: { componentId: 'c', port: 0 }, to: { componentId: 'l', port: 0 } }] }
    const { data, applied } = migrate(v2)
    expect(applied).toEqual([])
    expect(data.wires[0].from.port).toBe(0)
  })

  it('更高版本给出警告且不修改', () => {
    const { warnings, data } = migrate({ version: 99, components: [], wires: [] })
    expect(warnings[0]).toContain('v99')
    expect(data.version).toBe(99)
  })

  it('remapPorts 支持输入端口映射', () => {
    const d = { components: [{ id: 'a', type: 'T', inputs: [{ value: 1 }, { value: 0 }] }], wires: [{ from: { componentId: 'z', port: 0 }, to: { componentId: 'a', port: 0 } }] }
    remapPorts(d, 'T', { inputs: { 0: 1, 1: 0 } })
    expect(d.wires[0].to.port).toBe(1)
    expect(d.components[0].inputs.map(i => i.value)).toEqual([0, 1])
  })
})

describe('存档字符串与加载', () => {
  it('buildSaveString 复用快照并带版本号/元数据', () => {
    const snap = serializeSnapshot({ components: [], wires: [] })
    const obj = JSON.parse(buildSaveString(snap, { savedAt: 5, viewport: { x: 1, y: 2, zoom: 1 } }))
    expect(obj).toEqual({ savedAt: 5, viewport: { x: 1, y: 2, zoom: 1 }, version: SAVE_VERSION, components: [], wires: [] })
  })

  it('loadSaveData：解析 + 迁移 + 校验；嵌入的稀疏内存被还原', () => {
    const mem = new Array(32768).fill(0); mem[5] = 9
    const snap = serializeSnapshot({ components: [{ id: 'r', type: 'ROM32K', state: mem }], wires: [] })
    const r = loadSaveData(buildSaveString(snap, {}), { getDef })
    expect(r.ok).toBe(true)
    expect(r.migrations).toEqual([])
    expect(r.data.components[0].state[5]).toBe(9)
  })

  it('loadSaveData：坏 JSON 返回错误而不抛异常', () => {
    const r = loadSaveData('{oops', { getDef })
    expect(r.ok).toBe(false)
    expect(r.errors[0]).toContain('JSON')
  })

  it('loadSaveData：beforeValidate 在校验前调用（用于导入自定义元件）', () => {
    const seen = []
    const r = loadSaveData({ components: [{ id: 'a', type: 'CUSTOM_9' }], wires: [], customDefs: [{ id: 'CUSTOM_9' }] }, {
      getDef: t => (t === 'CUSTOM_9' && seen.length ? { inputs: 0, outputs: 0 } : null),
      beforeValidate: d => seen.push(d.customDefs.length)
    })
    expect(seen).toEqual([1])
    expect(r.data.components).toHaveLength(1)
  })

  it('remapCustomTypes / collectCustomTypeIds', () => {
    const d = { components: [{ type: 'CUSTOM_1' }, { type: 'AND' }, { type: 'CUSTOM_1' }] }
    expect(collectCustomTypeIds(d.components, t => t === 'AND')).toEqual(['CUSTOM_1'])
    remapCustomTypes(d, { CUSTOM_1: 'CUSTOM_5' })
    expect(d.components.map(c => c.type)).toEqual(['CUSTOM_5', 'AND', 'CUSTOM_5'])
  })
})

describe('撤销历史', () => {
  it('push / undo / redo 往返，重复快照忽略，超出上限丢弃最旧', () => {
    const h = useHistory(3)
    expect(h.push('a')).toBe(true)
    expect(h.push('a')).toBe(false)
    h.push('b'); h.push('c')
    expect(h.undo()).toBe('b')
    expect(h.undo()).toBe('a')
    expect(h.undo()).toBeNull()
    expect(h.redo()).toBe('b')
    h.push('d') // 丢弃 redo 分支
    expect(h.canRedo.value).toBe(false)
    h.push('e')
    expect(h.stack.value).toEqual(['b', 'd', 'e'])
    expect(h.current()).toBe('e')
  })

  it('电路快照撤销往返后状态一致', () => {
    const circuit = useCircuit()
    const h = useHistory()
    h.push(snapshotCircuit(circuit))
    circuit.addComponent('SWITCH', 0, 0)
    const one = snapshotCircuit(circuit)
    h.push(one)
    circuit.addComponent('LED', 50, 0)
    h.push(snapshotCircuit(circuit))
    const restored = parseSnapshot(h.undo())
    circuit.components.value = restored.components
    circuit.wires.value = restored.wires
    expect(snapshotCircuit(circuit)).toBe(one)
  })
})

describe('自动保存', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('没有改动不写入；有改动时防抖写入并复用快照', () => {
    const storage = memStorage()
    const getSnapshot = vi.fn(() => '{"components":[1],"wires":[]}')
    const a = useAutosave({ storage, getSnapshot, delay: 100 })
    expect(a.flush()).toBe(false)
    expect(storage.setItem).not.toHaveBeenCalled()
    a.schedule('{"components":[2],"wires":[]}')
    vi.advanceTimersByTime(150)
    expect(storage.setItem).toHaveBeenCalledTimes(1)
    expect(getSnapshot).not.toHaveBeenCalled()
    const saved = JSON.parse(storage.getItem(AUTOSAVE_KEY))
    expect(saved.version).toBe(SAVE_VERSION)
    expect(saved.components).toEqual([2])
    // 相同内容不重复写
    a.schedule('{"components":[2],"wires":[]}')
    vi.advanceTimersByTime(150)
    expect(storage.setItem).toHaveBeenCalledTimes(1)
    expect(a.dirty.value).toBe(false)
  })

  it('flushOnExit 只在内容变化时写入', () => {
    const storage = memStorage()
    let snap = '{"components":[1],"wires":[]}'
    const a = useAutosave({ storage, getSnapshot: () => snap })
    a.markClean(snap)
    a.flushOnExit()
    expect(storage.setItem).not.toHaveBeenCalled()
    snap = '{"components":[3],"wires":[]}'
    a.flushOnExit()
    expect(storage.setItem).toHaveBeenCalledTimes(1)
  })

  it('QuotaExceededError 只提示一次', () => {
    const storage = memStorage()
    storage.setItem = vi.fn(() => { const e = new Error('full'); e.name = 'QuotaExceededError'; throw e })
    const notify = vi.fn()
    const a = useAutosave({ storage, getSnapshot: () => '{}', notify })
    a.markDirty('{"components":[1],"wires":[]}'); a.flush()
    a.markDirty('{"components":[2],"wires":[]}'); a.flush()
    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify.mock.calls[0][0]).toContain('存储空间已满')
  })

  it('空电路时删除存档；读取支持旧 key；坏档备份', () => {
    const storage = memStorage()
    storage._map.set(LEGACY_AUTOSAVE_KEYS[0], 'legacy')
    const a = useAutosave({ storage, getSnapshot: () => '{}', isEmpty: () => true })
    expect(a.readRaw()).toBe('legacy')
    a.backupCorrupt('broken')
    expect(storage.getItem(CORRUPT_BACKUP_KEY)).toBe('broken')
    expect(a.readRaw()).toBeNull()
    storage._map.set(AUTOSAVE_KEY, 'x')
    a.markDirty(); a.flush()
    expect(storage.getItem(AUTOSAVE_KEY)).toBeNull()
  })
})

describe('存储器镜像文件', () => {
  it('Intel HEX 往返', () => {
    const mem = new Array(64).fill(0)
    mem[0] = 0x3E; mem[17] = 0xAA; mem[63] = 1
    const text = toIntelHex(mem)
    expect(text.trim().split('\n').pop()).toBe(':00000001FF')
    const { bytes, errors } = parseHexFile(text)
    expect(errors).toEqual([])
    const out = new Array(64).fill(0)
    loadIntoMemory(out, bytes)
    expect(out).toEqual(mem)
  })

  it('Intel HEX 校验和错误被报告', () => {
    const { errors } = parseHexFile(':0100000001FF\n:00000001FF')
    expect(errors[0]).toContain('校验和')
  })

  it('纯文本十六进制（含注释）与越界统计', () => {
    const { bytes } = parseHexFile('# 程序\n0x01 02, ff ; 注释\n10')
    const mem = new Array(3).fill(0)
    const r = loadIntoMemory(mem, bytes, { mask: 0xF })
    expect(mem).toEqual([1, 2, 0xF])
    expect(r).toEqual({ written: 3, skipped: 1 })
  })
})

describe('其它 APP 工具', () => {
  it('搜索高亮先切分再转义', () => {
    expect(splitHighlight('A & B and', 'and')).toEqual([{ text: 'A & B ', hit: false }, { text: 'and', hit: true }])
    expect(highlightHtml('<b>&amp;</b>', 'amp')).toBe('&lt;b&gt;&amp;<mark>amp</mark>;&lt;/b&gt;')
    expect(highlightHtml('x.y', '.')).toBe('x<mark>.</mark>y')
  })

  it('命令控制台：wire 使用电路 id 计数器并记录历史，set 记录历史', () => {
    const circuit = useCircuit()
    const a = circuit.addComponent('SWITCH', 0, 0)
    const b = circuit.addComponent('LED', 0, 0)
    const sim = { simulate: vi.fn(), clockSpeed: { value: 1 } }
    const saveState = vi.fn()
    const { handleCommand } = useCommands({ circuit, simulation: sim, saveState })
    expect(handleCommand(`wire ${a.id} 0 ${b.id} 0`)).toContain('已连接')
    expect(handleCommand(`wire ${a.id} 0 ${b.id} 0`)).toContain('已存在')
    expect(circuit.wires.value[0].id).toMatch(/^wire_\d+$/)
    expect(handleCommand(`set ${a.id} 1`)).toContain('已设置为 1')
    expect(saveState).toHaveBeenCalledTimes(2)
    expect(handleCommand('foo')).toContain('未知命令')
  })

  it('useDialogs：同一时间只有一个模态框', () => {
    const d = useDialogs()
    expect(d.modalOpen.value).toBe(false)
    d.open('help')
    d.open('properties', { id: 'x' })
    expect(d.isOpen('help')).toBe(false)
    expect(d.payloadOf('properties')).toEqual({ id: 'x' })
    d.close('help')
    expect(d.modalOpen.value).toBe(true)
    d.close()
    expect(d.modalOpen.value).toBe(false)
    d.togglePanel('commandConsole')
    expect(d.panels.commandConsole).toBe(true)
  })

  it('断点数组切换、CPU 复位（SP/栈/IE）、ROM 关联', () => {
    const comp = reactive({ breakpoints: new Set([4]) })
    toggleBreakpoint(comp, 2, true)
    toggleBreakpoint(comp, 4, false)
    expect(comp.breakpoints).toEqual([2])
    const st = { registers: { R0: 5, R1: 1 }, pc: 9, ir: 3, sp: 0x10, stack: [1, 2], flags: { ZERO: true }, interruptEnable: true, running: true, cyclesExecuted: 7 }
    resetCpuState(st)
    expect(st).toEqual({ registers: { R0: 0, R1: 0 }, pc: 0, ir: 0, sp: 0xFF, stack: [0, 0], flags: { ZERO: false }, interruptEnable: false, running: false, cyclesExecuted: 0 })
    const comps = [{ id: 'r1', type: 'ROM256' }, { id: 'r2', type: 'ROM256' }]
    expect(findAssociatedROM(comps, { props: { romId: 'r2' } }).id).toBe('r2')
    expect(findAssociatedROM(comps, { props: {} }).id).toBe('r1')
    expect(findAssociatedROM(comps, { props: { romId: 'missing' } }).id).toBe('r1')
  })
})

describe('v1→v2 端口迁移表（PORT_MIGRATIONS_V1_TO_V2）', () => {
  const wire = (id, f, fp, t, tp, extra = {}) => ({ id, from: { componentId: f, port: fp }, to: { componentId: t, port: tp }, points: [], ...extra })

  it('映射支持对象与数组两种写法，非法值被忽略', () => {
    expect([...normalizePortMap({ 0: 2, 2: 0, x: 1, 3: 'a' })]).toEqual([[0, 2], [2, 0]])
    expect([...normalizePortMap([1, 0, null])]).toEqual([[0, 1], [1, 0], [2, null]])
    expect(normalizePortMap(undefined).size).toBe(0)
  })

  it('外部表与内置默认合并，外部条目覆盖同类型默认条目（避免 COMP8 被交换两次）', () => {
    expect(getPortMigrationTable(null)).toEqual({ ...DEFAULT_PORT_MIGRATIONS_V1_TO_V2 })
    const t = getPortMigrationTable({ COMP8: { outputs: {} }, X: { inputs: { 0: 1 } } })
    expect(t.COMP8).toEqual({ outputs: {} })
    expect(t.X).toEqual({ inputs: { 0: 1 } })
  })

  it('映射为 null 的引脚：相关连线（含其分支）被删除并给出提示；其余连线按表重映射', () => {
    const data = {
      components: [
        { id: 'e', type: 'EXEC', inputs: [{ value: 1 }, { value: 0 }, { value: 0 }], outputs: [{ value: 1 }, { value: 0 }] },
        { id: 's', type: 'SWITCH', outputs: [{ value: 0 }] },
        { id: 'l', type: 'LED', inputs: [{ value: 0 }] }
      ],
      wires: [
        wire('w0', 's', 0, 'e', 0),
        wire('w1', 's', 0, 'e', 1),
        wire('w2', 'e', 0, 'l', 0, { points: [{ x: 1, y: 1 }] }),
        wire('w3', 'e', 0, 'l', 0, { startPointRef: { wireId: 'w2', pointIndex: 0 } }),
        wire('w4', 'e', 1, 'l', 0)
      ]
    }
    const warnings = []
    const table = { EXEC: { inputs: [2, null], outputs: { 0: null, 1: 0 } } }
    const touched = applyPortMigrations(data, m => warnings.push(m), table)
    expect(touched).toEqual(['EXEC'])
    expect(data.wires.map(w => w.id)).toEqual(['w0', 'w4'])
    expect(data.wires[0].to.port).toBe(2)
    expect(data.wires[1].from.port).toBe(0)
    expect(warnings.length).toBe(1)
    expect(warnings[0]).toContain('EXEC')
    expect(warnings[0]).toContain('3')
    // 端口数组随之重排：旧输入 0 → 新输入 2，旧输入 1 被删除
    expect(data.components[0].inputs.map(p => p.value)).toEqual([0, 0, 1])
    expect(data.components[0].outputs.map(p => p.value)).toEqual([0, 0])
  })

  it('新下标超出旧端口数组长度时补齐（元件追加引脚）', () => {
    const d = { components: [{ id: 'a', type: 'T', inputs: [{ value: 1 }] }], wires: [wire('w', 'z', 0, 'a', 0)] }
    const r = remapPortsDetailed(d, 'T', { inputs: { 0: 3 } })
    expect(r.removedWires).toBe(0)
    expect(d.wires[0].to.port).toBe(3)
    expect(d.components[0].inputs.map(p => p.value)).toEqual([0, 0, 0, 1])
  })

  it('嵌入的自定义元件定义：内部连线与外部引脚映射同样迁移', () => {
    const data = {
      components: [],
      wires: [],
      customDefs: [{
        id: 'CUSTOM_1', name: '比较器封装',
        internalComponents: [{ id: 'k', type: 'COMP8', x: 0, y: 0 }, { id: 'l', type: 'LED', x: 0, y: 0 }],
        internalWires: [wire('iw', 'k', 0, 'l', 0)],
        inputPorts: [],
        outputPorts: [{ componentId: 'k', port: 2, label: 'OUT0' }]
      }]
    }
    applyPortMigrations(data, () => {}, getPortMigrationTable(null))
    expect(data.customDefs[0].internalWires[0].from.port).toBe(2)
    expect(data.customDefs[0].outputPorts[0].port).toBe(0)
  })

  it('migrate() 汇总迁移警告；v1 存档经 loadSaveData 后版本为 2 且 COMP8 已迁移', () => {
    const v1 = JSON.stringify({
      components: [
        { id: 'c', type: 'COMP8', inputs: [], outputs: [{ value: 0 }, { value: 0 }, { value: 0 }] },
        { id: 'l', type: 'LED', inputs: [{ value: 0 }] }
      ],
      wires: [wire('w', 'c', 0, 'l', 0)]
    })
    const r = loadSaveData(v1, { getDef })
    expect(r.ok).toBe(true)
    expect(r.data.version).toBe(SAVE_VERSION)
    expect(r.migrations.length).toBe(1)
    // 外部表若覆盖了 COMP8，以外部表为准；否则使用内置交换
    const expected = getPortMigrationTable().COMP8 && normalizePortMap(getPortMigrationTable().COMP8.outputs).get(0)
    expect(r.data.wires[0].from.port).toBe(expected === undefined || expected === null ? 0 : expected)
  })
})

describe('实例属性迁移（PROP_MIGRATIONS_V1_TO_V2）', () => {
  it('按类型返回的补丁合并进 comp.props；函数抛异常或返回 null 时跳过', () => {
    const comps = [
      { id: 'a', type: 'DIV', props: { divideBy: 3, keep: 1 } },
      { id: 'b', type: 'DIV' },
      { id: 'c', type: 'BAD' },
      { id: 'd', type: 'NONE' }
    ]
    const n = applyPropMigrations(comps, {
      DIV: c => ({ divideBy: ((c.props && c.props.divideBy) || 2) * 2 }),
      BAD: () => { throw new Error('x') },
      NONE: () => null
    })
    expect(n).toBe(2)
    expect(comps[0].props).toEqual({ divideBy: 6, keep: 1 })
    expect(comps[1].props).toEqual({ divideBy: 4 })
    expect(comps[2].props).toBeUndefined()
    expect(applyPropMigrations(comps, null)).toBe(0)
  })

  it('portMigrations.js 存在时自动生效：表中每个条目的映射都是合法下标或 null', () => {
    const ext = getExternalPortMigrations()
    if (!ext) return // 文件尚未创建时，迁移只使用内置默认
    for (const [type, m] of Object.entries(ext)) {
      for (const dir of ['inputs', 'outputs']) {
        for (const [, to] of normalizePortMap(m[dir])) {
          expect(to === null || (Number.isInteger(to) && to >= 0), `${type}.${dir}`).toBe(true)
        }
      }
    }
    expect(getPortMigrationTable().COMP8).toBe(ext.COMP8 || DEFAULT_PORT_MIGRATIONS_V1_TO_V2.COMP8)
  })
})

describe('自动保存 dirty 标志', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('markDirty 后 flush 写入一次并清除 dirty；再次 flush 不写；force 强制重新生成快照', () => {
    const storage = memStorage()
    let n = 0
    const getSnapshot = vi.fn(() => `{"components":[${++n}],"wires":[]}`)
    const a = useAutosave({ storage, getSnapshot })
    expect(a.dirty.value).toBe(false)
    a.markDirty()
    expect(a.dirty.value).toBe(true)
    expect(a.flush()).toBe(true)
    expect(a.dirty.value).toBe(false)
    expect(a.flush()).toBe(false)
    expect(storage.setItem).toHaveBeenCalledTimes(1)
    expect(a.flush(true)).toBe(true)
    expect(getSnapshot).toHaveBeenCalledTimes(2)
  })

  it('schedule 多次调用只在防抖结束后写一次（使用最后一份快照）', () => {
    const storage = memStorage()
    const a = useAutosave({ storage, getSnapshot: () => '{}', delay: 200 })
    a.schedule('{"components":[1],"wires":[]}')
    vi.advanceTimersByTime(100)
    a.schedule('{"components":[2],"wires":[]}')
    vi.advanceTimersByTime(100)
    expect(storage.setItem).not.toHaveBeenCalled()
    vi.advanceTimersByTime(150)
    expect(storage.setItem).toHaveBeenCalledTimes(1)
    expect(JSON.parse(storage.getItem(AUTOSAVE_KEY)).components).toEqual([2])
  })

  it('clear 后不再写入旧快照', () => {
    const storage = memStorage()
    const a = useAutosave({ storage, getSnapshot: () => '{}', delay: 50 })
    a.schedule('{"components":[1],"wires":[]}')
    a.clear()
    vi.advanceTimersByTime(100)
    expect(storage.setItem).not.toHaveBeenCalled()
    expect(a.dirty.value).toBe(false)
  })
})

describe('稀疏存储器经完整存档链路往返', () => {
  it('ROM32K 只有少量非零单元时，存档体积小且 loadSaveData 后完整还原', () => {
    const mem = new Array(32768).fill(0)
    mem[0] = 0x12; mem[0x7FFF] = 0xAB; mem[1234] = 7
    const snap = serializeSnapshot({ components: [{ id: 'r', type: 'ROM32K', state: mem, inputs: [], outputs: [] }], wires: [] })
    const str = buildSaveString(snap, { savedAt: 1 })
    expect(str.length).toBeLessThan(600)
    const r = loadSaveData(str, { getDef })
    expect(r.ok).toBe(true)
    const st = r.data.components[0].state
    expect(st.length).toBe(32768)
    expect([st[0], st[1234], st[0x7FFF], st[1]]).toEqual([0x12, 7, 0xAB, 0])
  })
})
