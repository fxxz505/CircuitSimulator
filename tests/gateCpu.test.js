import { expect, it } from 'vitest'
import { EXAMPLE_CIRCUITS } from '../src/constants/exampleCircuits'
import { newBench } from './engineBench'
import { layoutText } from '../src/utils/textUtils'

it('preserves blank lines and sizes notes to every wrapped row', () => {
  const note = layoutText('半加器\n\n进位', 50)
  expect(note.lines).toEqual(['半加', '器', '', '进位'])
  expect(note.height).toBe(116)
})

it('executes all eight programs, holds at HALT and resets', () => {
  const { circuit, sim } = newBench()
  EXAMPLE_CIRCUITS.find(e => e.id === 'gate-cpu').build(circuit)
  const parts = circuit.components.value
  const get = name => parts.find(c => c.label === name)
  const switches = parts.filter(c => c.type === 'SWITCH')
  const value = prefix => get(prefix + '0').state + 2 * get(prefix + '1').state
  for (let program = 0; program < 8; program++) {
    sim.resetSimulation()
    switches.forEach((sw, i) => { sw.state = (program >> i) & 1 })
    sim.simulate()
    let pc = 0, acc = 0, last = 0
    for (let t = 0; t < 25; t++) {
      sim.stepSimulation()
      const clock = get('CLK').state
      if (clock && !last) {
        acc = (acc + ((program >> pc) & 1 ? 3 : 1)) % 4
        pc++
      }
      last = clock
      expect([value('PC'), value('ACC'), get('HALT').inputs[0].value], `program ${program}, t ${t}`).toEqual([pc, acc, Number(pc === 3)])
    }
    expect(pc).toBe(3)
  }
})
