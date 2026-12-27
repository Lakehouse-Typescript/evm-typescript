import { test } from 'node:test'
import assert from 'node:assert/strict'
import { disassemble } from '../dist/opcodes.js'

test('disassembly reports byte offsets and only the supplied PUSH operands', () => {
  const code = '602a5f5260205ff3'
  const expected = [
    [0, 'PUSH1', '0x2a'],
    [2, 'PUSH0', '0x'],
    [3, 'MSTORE', '0x'],
    [4, 'PUSH1', '0x20'],
    [6, 'PUSH0', '0x'],
    [7, 'RETURN', '0x'],
  ]
  for (const input of [code, Buffer.from(code, 'hex')]) {
    assert.deepEqual(
      disassemble(input).map(({ pc, name, immediate }) => [pc, name, immediate]),
      expected,
    )
  }
  assert.deepEqual(disassemble('01fe6100'), [
    { pc: 0, opcode: 1, name: 'ADD', immediate: '0x' },
    { pc: 1, opcode: 254, name: 'INVALID', immediate: '0x' },
    { pc: 2, opcode: 97, name: 'PUSH2', immediate: '0x00' },
  ])
})
