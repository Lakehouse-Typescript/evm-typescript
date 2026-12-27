import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { address } from '../dist/index.js'

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url))
function run(args, input) {
  return spawnSync(process.execPath, [cli, ...args], { input, encoding: 'utf8' })
}
test('CLI separates JSON output from per-instruction trace', () => {
  const result = run(['run', '-', '--trace'], '0x602a5f5260205ff3\n')
  assert.equal(result.status, 0, result.stderr)
  assert.equal(BigInt(JSON.parse(result.stdout).output), 42n)
  const steps = result.stderr
    .trim()
    .split('\n')
    .map((s) => JSON.parse(s))
  assert.deepEqual(
    steps.map((s) => s.name),
    ['PUSH1', 'PUSH0', 'MSTORE', 'PUSH1', 'PUSH0', 'RETURN'],
  )
  assert.deepEqual(steps[2].stack, ['0x2a', '0x0'])
})
test('CLI reads accounts and block context and dumps state', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'evm-ts-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const state = join(dir, 'alloc.json'),
    block = join(dir, 'block.json')
  writeFileSync(state, JSON.stringify({ 1234: { code: '435f5500', balance: '0x100' } }))
  writeFileSync(block, JSON.stringify({ number: 42 }))
  const result = run(['call', '1234', '--state', state, '--block', block, '--dump'])
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(JSON.parse(result.stdout).accounts[address('1234')].storage, { 0: '0x2a' })
})
test('CLI disassembles and reports invalid arguments and EVM failures distinctly', () => {
  assert.equal(run(['disasm', '615b005f']).stdout, '0000  PUSH2 0x5b00\n0003  PUSH0\n')
  assert.equal(run(['run', 'fe']).status, 1)
  assert.equal(run(['run', '5f5ffd']).status, 1)
  assert.equal(run(['run', 'bad']).status, 2)
  assert.equal(run(['tx', '00', '--gas', '42']).status, 2)
})
