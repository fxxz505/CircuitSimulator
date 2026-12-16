import { expect, it } from 'vitest'
import { truthTableCsv } from '../src/utils/truthTableCsv'

it('保留中文、引号和输入输出列顺序，防止公式标签被执行', () => {
  const csv = truthTableCsv({
    inputs: ['输入,"A"', ' =1+2'],
    outputs: ['和', '进位'],
    rows: [
      { inputs: [0, 1], outputs: [1, 0] },
      { inputs: [1, 1], outputs: [0, 1] }
    ]
  })
  expect(csv).toBe(`\uFEFF"输入,""A""","' =1+2","和","进位"\r\n0,1,1,0\r\n1,1,0,1\r\n`)
})
